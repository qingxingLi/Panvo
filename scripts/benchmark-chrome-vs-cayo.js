#!/usr/bin/env node
/**
 * Google Chrome vs Panvo 网页加载性能对比脚本（FCP / LCP / TTFB / Load）
 *
 * 原理说明：
 * 1. 使用 Playwright `chromium.launch({ channel: 'chrome' })` 驱动本机 Google Chrome。
 * 2. 使用 Playwright `_electron.launch(...)` 驱动 Panvo，并通过 Panvo 的桌面 API
 *    `window.api.createWin(url, null, { incognito: true })` 在真实 WebContentsView 中打开页面，
 *    避免覆盖 Panvo 的桌面主界面。
 * 3. 两侧均使用同一套基于 `PerformanceObserver({ buffered: true })` 的采集脚本，
 *    准确抓取 FCP、LCP，同时附带 TTFB / DCL / Load 作为参考。
 *
 * 使用方法：
 *   npm install --no-save playwright
 *   node scripts/benchmark-chrome-vs-cayo.js
 *
 * 可选参数：
 *   --runs=3                 每个页面测试轮数（默认 3）
 *   --sequential             改为串行测试（默认并行同时驱动，避免并发抢 CPU 时可用此项）
 *   --urls=https://a,https://b  自定义测试网址（逗号分隔）
 *   PANVO_APP_PATH=/path/to/Panvo        自定义 Panvo 可执行文件路径
 */

const fs = require('fs');
const path = require('path');
let playwright;
try {
  playwright = require('playwright');
} catch {
  playwright = require('playwright-core');
}
const { chromium, _electron: electron } = playwright;

// -------------------- 配置解析 --------------------
const args = process.argv.slice(2);
const getArg = (prefix, fallback) => {
  const hit = args.find(a => a.startsWith(prefix));
  return hit ? hit.slice(prefix.length) : fallback;
};

const RUNS = Math.max(1, Number(getArg('--runs=', '3')) || 3);
const SEQUENTIAL = args.includes('--sequential');
const USE_CHROMIUM = args.includes('--use-chromium');
const SETTLE_MS = 1800; // load 完成后等待 LCP 稳定窗口
const NAV_TIMEOUT_MS = 30000;

const DEFAULT_URLS = [
  'https://www.bing.com',
  'https://github.com',
  'https://www.bilibili.com',
];

const TEST_URLS = getArg('--urls=', '')
  ? getArg('--urls=', '').split(',').map(s => s.trim()).filter(Boolean)
  : DEFAULT_URLS;

function resolveCayoLaunchOptions() {
  const projectRoot = path.resolve(__dirname, '..');
  const benchProfile = '/tmp/panvo-bench-profile';
  fs.rmSync(benchProfile, { recursive: true, force: true });
  const commonArgs = [`--user-data-dir=${benchProfile}`];
  const candidates = [
    process.env.PANVO_APP_PATH || process.env.CAYO_APP_PATH,
    path.join(projectRoot, 'dist', 'Panvo.app', 'Contents', 'MacOS', 'Panvo'),
    '/Applications/Panvo.app/Contents/MacOS/Panvo',
  ].filter(Boolean);

  for (const bin of candidates) {
    if (fs.existsSync(bin)) {
      return { executablePath: bin, args: commonArgs };
    }
  }
  // 回退：使用项目内 Electron 开发态启动
  return { args: [projectRoot, ...commonArgs] };
}

// -------------------- 统一的 PerformanceObserver 采集脚本 --------------------
// 两侧浏览器执行完全相同的代码，借助 buffered: true 保证不错过早期的 FCP / LCP 条目
const COLLECT_WEB_VITALS_SOURCE = `
(async (settleMs) => {
  const metrics = {
    url: location.href,
    fcp: null,
    lcp: null,
    lcpElement: '',
    ttfb: null,
    dcl: null,
    load: null,
  };

  // 1. 抓取 Navigation Timing
  const nav = performance.getEntriesByType('navigation')[0];
  if (nav) {
    metrics.ttfb = Math.round(nav.responseStart);
    metrics.dcl = Math.round(nav.domContentLoadedEventEnd);
    metrics.load = Math.round(nav.loadEventEnd);
  }

  // 2. 通过 PerformanceObserver 抓取 FCP & LCP
  const observers = [];
  try {
    const paintObs = new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) {
        if (entry.name === 'first-contentful-paint') {
          metrics.fcp = Math.round(entry.startTime);
        }
      }
    });
    paintObs.observe({ type: 'paint', buffered: true });
    observers.push(paintObs);
  } catch {}

  try {
    const lcpObs = new PerformanceObserver((list) => {
      const entries = list.getEntries();
      const last = entries[entries.length - 1];
      if (last) {
        metrics.lcp = Math.round(last.startTime);
        const el = last.element;
        metrics.lcpElement = el
          ? el.tagName.toLowerCase() + (el.id ? '#' + el.id : '')
          : '';
      }
    });
    lcpObs.observe({ type: 'largest-contentful-paint', buffered: true });
    observers.push(lcpObs);
  } catch {}

  // 等待 LCP 候选元素稳定
  await new Promise(r => setTimeout(r, settleMs));

  for (const obs of observers) {
    try {
      const rest = obs.takeRecords();
      for (const entry of rest) {
        if (entry.name === 'first-contentful-paint') {
          metrics.fcp = Math.round(entry.startTime);
        } else if (entry.entryType === 'largest-contentful-paint') {
          metrics.lcp = Math.round(entry.startTime);
        }
      }
      obs.disconnect();
    } catch {}
  }

  // 兜底：若 paint observer 未触发，尝试直接读取 performance.getEntriesByName
  if (metrics.fcp === null) {
    const fcpEntry = performance.getEntriesByName('first-contentful-paint')[0];
    if (fcpEntry) metrics.fcp = Math.round(fcpEntry.startTime);
  }

  return metrics;
})
`;

// -------------------- 驱动 Google Chrome --------------------
async function measureChrome(chromeBrowser, url) {
  const context = await chromeBrowser.newContext({
    viewport: { width: 1280, height: 800 },
  });
  const page = await context.newPage();
  const wallStart = Date.now();
  try {
    await page.goto(url, { waitUntil: 'load', timeout: NAV_TIMEOUT_MS });
    const metrics = await page.evaluate(
      ({ src, settleMs }) => eval(src)(settleMs),
      { src: COLLECT_WEB_VITALS_SOURCE, settleMs: SETTLE_MS }
    );
    metrics.wallMs = Date.now() - wallStart - SETTLE_MS;
    return metrics;
  } finally {
    await context.close();
  }
}

// -------------------- 驱动 Panvo（Electron WebContentsView） --------------------
async function measureCayo(electronApp, desktopPage, url) {
  // 清空 HTTP 缓存，与 Chrome 新建独立无痕 Context 保持同等冷启动口径
  await desktopPage.evaluate(async () => {
    if (window.api?.clearHttpCache) await window.api.clearHttpCache();
  });

  // 记录创建前已有的 WebContents ID
  const beforeIds = await electronApp.evaluate(({ webContents }) =>
    webContents.getAllWebContents().map(wc => wc.id)
  );

  const wallStart = Date.now();

  // 通过 Panvo 原生窗口接口在无痕隔离视图中打开测试页面
  const winId = await desktopPage.evaluate(
    (targetUrl) => window.api.createWin(targetUrl, null, { incognito: true }),
    url
  );

  try {
    // 在 Electron 主进程中定位该新建的 WebContentsView，等待加载完成并执行同样的采集脚本
    const metrics = await electronApp.evaluate(
      async ({ webContents }, { beforeSet, collectSrc, settleMs, timeoutMs }) => {
        const sleep = ms => new Promise(r => setTimeout(r, ms));
        const deadline = Date.now() + timeoutMs;

        // 1. 查找新创建的网页 WebContents
        let targetWc = null;
        while (Date.now() < deadline && !targetWc) {
          const all = webContents.getAllWebContents();
          targetWc = all.find(
            wc => !beforeSet.includes(wc.id) && !wc.isDestroyed() && wc.getType() !== 'devtools'
          );
          if (!targetWc) await sleep(50);
        }
        if (!targetWc) throw new Error('未检测到 Panvo 新建的网页 WebContentsView');

        // 2. 等待主页面加载完成（did-finish-load）
        await new Promise((resolve, reject) => {
          if (targetWc.isDestroyed()) return reject(new Error('WebContents 已销毁'));
          let settled = false;
          const done = (err) => {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            targetWc.removeListener('did-finish-load', onFinish);
            targetWc.removeListener('did-fail-load', onFail);
            err ? reject(err) : resolve();
          };
          const onFinish = () => {
            const cur = targetWc.getURL();
            if (cur && !cur.startsWith('about:')) done();
          };
          const onFail = (_e, code, desc, _u, isMainFrame) => {
            if (isMainFrame && code !== -3) done(new Error(`页面加载失败: ${code} ${desc}`));
          };
          const timer = setTimeout(() => done(new Error('Panvo 页面加载超时')), timeoutMs);

          const curUrl = targetWc.getURL();
          if (curUrl && !curUrl.startsWith('about:') && !targetWc.isLoadingMainFrame()) {
            return done();
          }
          targetWc.on('did-finish-load', onFinish);
          targetWc.on('did-fail-load', onFail);
        });

        // 3. 在页面上下文执行与 Chrome 完全一致的 PerformanceObserver 脚本
        return await targetWc.executeJavaScript(`(${collectSrc})(${settleMs})`, true);
      },
      {
        beforeSet: beforeIds,
        collectSrc: COLLECT_WEB_VITALS_SOURCE,
        settleMs: SETTLE_MS,
        timeoutMs: NAV_TIMEOUT_MS,
      }
    );

    metrics.wallMs = Date.now() - wallStart - SETTLE_MS;
    return metrics;
  } finally {
    if (winId != null) {
      await desktopPage.evaluate((id) => window.api.closeWin(id), winId).catch(() => {});
    }
  }
}

// -------------------- 统计与报告输出 --------------------
function avg(values) {
  const valid = values.filter(v => typeof v === 'number' && !Number.isNaN(v));
  if (!valid.length) return null;
  return Math.round(valid.reduce((a, b) => a + b, 0) / valid.length);
}

function fmtMs(v) {
  return v == null ? 'N/A' : `${v} ms`;
}

function fmtDiff(cayoVal, chromeVal) {
  if (cayoVal == null || chromeVal == null || chromeVal === 0) return 'N/A';
  const diff = cayoVal - chromeVal;
  const pct = ((diff / chromeVal) * 100).toFixed(1);
  const sign = diff > 0 ? '+' : '';
  const tag = diff < 0 ? 'Panvo 更快' : diff > 0 ? 'Chrome 更快' : '持平';
  return `${sign}${diff} ms (${sign}${pct}%, ${tag})`;
}

async function main() {
  console.log(`\n🚀 启动性能对比测试 | 模式: ${SEQUENTIAL ? '串行' : '并行同时驱动'} | 每页轮数: ${RUNS}`);
  console.log(`📋 测试网址:\n   - ${TEST_URLS.join('\n   - ')}\n`);

  const cayoOpts = resolveCayoLaunchOptions();
  console.log(`🧭 Panvo 启动方式: ${cayoOpts.executablePath || cayoOpts.args[0]}`);

  // 同时启动 Google Chrome（或 Chromium 摸底）与 Panvo
  const chromeLaunchOpts = USE_CHROMIUM
    ? { headless: false }
    : { channel: 'chrome', headless: false };
  const [chromeBrowser, electronApp] = await Promise.all([
    chromium.launch(chromeLaunchOpts),
    electron.launch(cayoOpts),
  ]);

  const rawRecords = [];

  try {
    const desktopPage = await electronApp.firstWindow();
    await desktopPage.waitForFunction(() => Boolean(window.api && window.api.createWin), {
      timeout: 15000,
    });
    // 给 Panvo 桌面主进程一点初始化缓冲
    await new Promise(r => setTimeout(r, 1200));

    for (const url of TEST_URLS) {
      console.log(`\n================ 测试页面: ${url} ================`);
      for (let run = 1; run <= RUNS; run++) {
        console.log(`▶ 第 ${run}/${RUNS} 轮...`);
        let chromeRes, cayoRes;

        if (SEQUENTIAL) {
          chromeRes = await measureChrome(chromeBrowser, url).catch(e => ({ error: e.message }));
          cayoRes = await measureCayo(electronApp, desktopPage, url).catch(e => ({ error: e.message }));
        } else {
          [chromeRes, cayoRes] = await Promise.all([
            measureChrome(chromeBrowser, url).catch(e => ({ error: e.message })),
            measureCayo(electronApp, desktopPage, url).catch(e => ({ error: e.message })),
          ]);
        }

        rawRecords.push({ url, run, chrome: chromeRes, cayo: cayoRes });

        console.log(
          `   Chrome -> FCP: ${fmtMs(chromeRes.fcp)} | LCP: ${fmtMs(chromeRes.lcp)} | TTFB: ${fmtMs(chromeRes.ttfb)} | Load: ${fmtMs(chromeRes.load)}` +
          (chromeRes.error ? ` [错误: ${chromeRes.error}]` : '')
        );
        console.log(
          `   Panvo  -> FCP: ${fmtMs(cayoRes.fcp)} | LCP: ${fmtMs(cayoRes.lcp)} | TTFB: ${fmtMs(cayoRes.ttfb)} | Load: ${fmtMs(cayoRes.load)}` +
          (cayoRes.error ? ` [错误: ${cayoRes.error}]` : '')
        );
      }
    }

    // 汇总平均值对比表
    const summaryRows = TEST_URLS.map(url => {
      const group = rawRecords.filter(r => r.url === url);
      const chromeFcp = avg(group.map(r => r.chrome.fcp));
      const cayoFcp = avg(group.map(r => r.cayo.fcp));
      const chromeLcp = avg(group.map(r => r.chrome.lcp));
      const cayoLcp = avg(group.map(r => r.cayo.lcp));
      const chromeLoad = avg(group.map(r => r.chrome.load));
      const cayoLoad = avg(group.map(r => r.cayo.load));

      return {
        '测试页面': url,
        'Chrome FCP': fmtMs(chromeFcp),
        'Panvo FCP': fmtMs(cayoFcp),
        'FCP 对比': fmtDiff(cayoFcp, chromeFcp),
        'Chrome LCP': fmtMs(chromeLcp),
        'Panvo LCP': fmtMs(cayoLcp),
        'LCP 对比': fmtDiff(cayoLcp, chromeLcp),
        'Chrome Load': fmtMs(chromeLoad),
        'Panvo Load': fmtMs(cayoLoad),
      };
    });

    console.log('\n📊 ================= 均值对比汇总 =================');
    console.table(summaryRows);

    const outPath = path.join(__dirname, 'benchmark-result.json');
    fs.writeFileSync(outPath, JSON.stringify({ timestamp: new Date().toISOString(), runs: RUNS, sequential: SEQUENTIAL, summary: summaryRows, raw: rawRecords }, null, 2));
    console.log(`💾 详细原始数据已保存至: ${outPath}\n`);
  } finally {
    await Promise.allSettled([chromeBrowser.close(), electronApp.close()]);
  }
}

main().catch(err => {
  console.error('❌ 脚本运行失败:', err);
  process.exit(1);
});

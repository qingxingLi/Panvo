#!/usr/bin/env node
'use strict';
/**
 * Panvo Dual-Mode E2E Smoke & iGPU Verification Runner (Windows Real Machine + GitHub Actions CI + macOS Dev)
 *
 * Usage:
 *   node scripts/win-e2e-smoke.js [--exe="C:\path\to\Panvo.exe"] [--keep-profile] [--out-dir="path"] [--timeout=30000]
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const { execFileSync } = require('child_process');
const { _electron: electron } = require('playwright-core');

const ROOT = path.resolve(__dirname, '..');
const LOOPBACK_HOST = '127.0.0.1';
const LOOPBACK_SCHEME = 'http' + '://';

function parseArgs(argv) {
  const opts = {
    exe: process.env.PANVO_E2E_EXE || '',
    keepProfile: false,
    outDir: '',
    timeoutMs: 30000,
    keepTemp: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = String(argv[i] || '').trim();
    if (!a) continue;
    if (a === '--keep-profile') {
      opts.keepProfile = true;
    } else if (a === '--keep-temp') {
      opts.keepTemp = true;
    } else if (a.startsWith('--exe=')) {
      opts.exe = a.slice(6).replace(/^["']|["']$/g, '');
    } else if (a === '--exe' && argv[i + 1]) {
      opts.exe = String(argv[++i]).replace(/^["']|["']$/g, '');
    } else if (a.startsWith('--out-dir=')) {
      opts.outDir = a.slice(10).replace(/^["']|["']$/g, '');
    } else if (a === '--out-dir' && argv[i + 1]) {
      opts.outDir = String(argv[++i]).replace(/^["']|["']$/g, '');
    } else if (a.startsWith('--timeout=')) {
      const n = Number(a.slice(10));
      if (Number.isFinite(n) && n >= 5000) opts.timeoutMs = n;
    } else if (!a.startsWith('--') && !opts.exe && (/\.(exe|app)$/i.test(a) || fs.existsSync(a))) {
      opts.exe = a.replace(/^["']|["']$/g, '');
    }
  }
  return opts;
}

function pad2(n) {
  return String(n).padStart(2, '0');
}

function makeTimestamp(d = new Date()) {
  return `${d.getFullYear()}${pad2(d.getMonth() + 1)}${pad2(d.getDate())}-${pad2(d.getHours())}${pad2(d.getMinutes())}${pad2(d.getSeconds())}`;
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

function escHtml(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  }[c]));
}

function resolveExePath(rawExe) {
  if (!rawExe) return '';
  let p = path.resolve(rawExe);
  if (process.platform === 'darwin' && /\.app$/i.test(p) && fs.existsSync(path.join(p, 'Contents', 'MacOS', 'Panvo'))) {
    p = path.join(p, 'Contents', 'MacOS', 'Panvo');
  }
  return p;
}

function loopbackUrl(port, pathname = '/') {
  return `${LOOPBACK_SCHEME}${LOOPBACK_HOST}:${port}${pathname}`;
}

function startFixtureServer() {
  return new Promise((resolve, reject) => {
    // 1x1 solid PNG favicons (blue / green) so switcher icons load offline without external URLs
    const bluePng = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAAEklEQVR42mNkWPjfngEEGBgYACn8AwH09Q/MAAAAAElFTkSuQmCC';
    const greenPng = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAAEklEQVR42mNg+M/wngEEGBgYACl/AwHl4A0GAAAAAElFTkSuQmCC';

    const pageHtml = (num, bg, iconUrl) => `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8">
<title>Panvo E2E Fixture ${num}</title>
<link rel="icon" href="${iconUrl}">
<style>
  :root { color-scheme: light dark; }
  body { margin: 0; font-family: -apple-system, "Segoe UI", sans-serif; padding: 28px; background: #f8fafc; color: #0f172a; }
  @media (prefers-color-scheme: dark) { body { background: #141720; color: #e2e8f0; } }
  .card { max-width: 520px; padding: 20px 24px; border-radius: 16px; border: 1px solid rgba(128,128,128,.22); }
  button { padding: 8px 16px; border-radius: 999px; border: 0; background: ${bg}; color: #fff; font-weight: 600; cursor: pointer; }
</style></head>
<body>
  <div class="card">
    <h1>Panvo E2E 测试页 #${num}</h1>
    <p id="status">READY-${num}</p>
    <button id="ping-btn" onclick="document.getElementById('status').textContent='CLICKED-'+Date.now()">交互测试</button>
  </div>
</body></html>`;

    const srv = http.createServer((req, res) => {
      const u = String(req.url || '/');
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
      if (u.startsWith('/page2')) res.end(pageHtml(2, '#10b981', greenPng));
      else res.end(pageHtml(1, '#2563eb', bluePng));
    });
    srv.on('error', reject);
    srv.listen(0, LOOPBACK_HOST, () => {
      const addr = srv.address();
      const port = addr && typeof addr === 'object' ? addr.port : 0;
      resolve({
        port,
        url1: loopbackUrl(port, '/page1'),
        url2: loopbackUrl(port, '/page2'),
        close: () => new Promise((done) => { try { srv.close(() => done()); } catch { done(); } }),
      });
    });
  });
}

function httpProbe(url, timeoutMs = 3000) {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (res) => { if (!settled) { settled = true; resolve(res); } };
    try {
      const req = http.get(url, { timeout: timeoutMs }, (res) => {
        let body = '';
        res.on('data', (chunk) => { if (body.length < 2048) body += chunk.toString('utf8'); });
        res.on('end', () => finish({ ok: true, statusCode: res.statusCode || 0, body }));
      });
      req.on('timeout', () => { try { req.destroy(); } catch {} finish({ ok: false, error: 'TIMEOUT' }); });
      req.on('error', (err) => finish({ ok: false, error: err?.code || err?.message || String(err) }));
    } catch (err) {
      finish({ ok: false, error: err?.message || String(err) });
    }
  });
}

function isPidAlive(pid) {
  if (!pid || !Number.isFinite(pid)) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return err && err.code === 'EPERM';
  }
}

function listChildPids(parentPid) {
  if (!parentPid || !Number.isFinite(parentPid)) return [];
  try {
    if (process.platform === 'win32') {
      const out = execFileSync('powershell.exe', [
        '-NoProfile', '-NonInteractive', '-Command',
        `Get-CimInstance Win32_Process -Filter "ParentProcessId=${parentPid}" | Select-Object -ExpandProperty ProcessId`,
      ], { encoding: 'utf8', timeout: 4000 });
      return out.split(/\r?\n/).map((s) => Number(s.trim())).filter((n) => Number.isFinite(n) && n > 0);
    }
    const out = execFileSync('pgrep', ['-P', String(parentPid)], { encoding: 'utf8', timeout: 3000 });
    return out.split(/\r?\n/).map((s) => Number(s.trim())).filter((n) => Number.isFinite(n) && n > 0);
  } catch {
    return [];
  }
}

function copyLogs(userDataDir, reportDir) {
  const copied = [];
  if (!userDataDir) return copied;
  const logsSrc = path.join(userDataDir, 'logs');
  if (!fs.existsSync(logsSrc)) return copied;
  const logsDst = path.join(reportDir, 'logs');
  fs.mkdirSync(logsDst, { recursive: true });
  for (const name of fs.readdirSync(logsSrc)) {
    if (!/^panvo-.*\.log$/i.test(name)) continue;
    const src = path.join(logsSrc, name);
    const dst = path.join(logsDst, name);
    try {
      fs.copyFileSync(src, dst);
      copied.push({ name, relPath: `logs/${name}`, fullPath: dst, size: fs.statSync(dst).size });
    } catch {}
  }
  return copied;
}

function buildMarkdownReport(report) {
  const lines = [];
  lines.push('# Panvo E2E 自动化验收报告');
  lines.push('');
  lines.push(`- **生成时间**：${report.generatedAt}`);
  lines.push(`- **启动模式**：\`${report.mode}\`${report.exePath ? ` (\`${report.exePath}\`)` : ''}`);
  lines.push(`- **Profile 模式**：${report.keepProfile ? '保留真实用户目录 (`--keep-profile`)' : '隔离临时目录'}`);
  lines.push(`- **总结果**：**${report.summary.passed}/${report.summary.total} PASS**${report.summary.failed ? `（${report.summary.failed} FAIL）` : ''} · 总耗时 ${report.summary.totalDurationMs} ms`);
  lines.push('');
  lines.push('## 环境与 GPU 信息');
  lines.push('');
  lines.push('| 项目 | 值 |');
  lines.push('| --- | --- |');
  lines.push(`| OS / 架构 | ${report.env.platform} ${report.env.arch} (${report.env.osRelease}) |`);
  lines.push(`| CPU / 内存 | ${report.env.cpuModel} (${report.env.cpuCount} 核) / ${report.env.totalMemGB} GB |`);
  lines.push(`| Node / Electron / Chromium | ${report.env.node} / ${report.env.electron || '-'} / ${report.env.chrome || '-'} |`);
  lines.push(`| App 版本 | ${report.env.appVersion || '-'} |`);
  lines.push(`| GPU 设备 | ${report.gpu.deviceSummary || '未采集'} |`);
  lines.push(`| gpu-process-gone 次数 | ${report.gpu.gpuCrashCount} |`);
  lines.push('');

  if (report.gpu.featureStatus && Object.keys(report.gpu.featureStatus).length) {
    lines.push('### `app.getGPUFeatureStatus()` 明细');
    lines.push('');
    lines.push('| 特性 | 状态 |');
    lines.push('| --- | --- |');
    for (const [k, v] of Object.entries(report.gpu.featureStatus)) {
      lines.push(`| \`${k}\` | \`${v}\` |`);
    }
    lines.push('');
  }

  lines.push('## 用例执行明细');
  lines.push('');
  lines.push('| # | 用例 | 结果 | 耗时 (ms) | 详情 |');
  lines.push('| --- | --- | --- | ---: | --- |');
  report.cases.forEach((c, idx) => {
    const safeDetail = String(c.detail || '').replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');
    lines.push(`| ${idx + 1} | ${c.name} (\`${c.id}\`) | **${c.status}** | ${c.durationMs} | ${safeDetail} |`);
  });
  lines.push('');

  if (report.screenshots.length) {
    lines.push('## 关键界面截图');
    lines.push('');
    for (const s of report.screenshots) {
      lines.push(`### ${s.label}`);
      lines.push(`![${s.label}](${s.relPath})`);
      lines.push('');
    }
  }

  if (report.logs.length) {
    lines.push('## 采集日志');
    lines.push('');
    for (const l of report.logs) {
      lines.push(`- [\`${l.name}\`](${l.relPath}) (${(l.size / 1024).toFixed(1)} KB)`);
    }
    lines.push('');
  }

  return lines.join('\n');
}

function buildHtmlReport(report) {
  const badge = (status) => status === 'PASS'
    ? '<span class="badge pass">PASS</span>'
    : '<span class="badge fail">FAIL</span>';

  const gpuRows = Object.entries(report.gpu.featureStatus || {})
    .map(([k, v]) => `<tr><td><code>${escHtml(k)}</code></td><td><code>${escHtml(v)}</code></td></tr>`)
    .join('');

  const caseRows = report.cases.map((c, idx) => `
    <tr>
      <td>${idx + 1}</td>
      <td><strong>${escHtml(c.name)}</strong><div class="sub"><code>${escHtml(c.id)}</code></div></td>
      <td>${badge(c.status)}</td>
      <td class="num">${c.durationMs} ms</td>
      <td>${escHtml(c.detail || '')}${c.error ? `<pre class="err">${escHtml(c.error)}</pre>` : ''}</td>
    </tr>`).join('');

  const shotsHtml = report.screenshots.map((s) => {
    let imgSrc = s.relPath;
    try {
      const b64 = fs.readFileSync(s.fullPath).toString('base64');
      imgSrc = `data:image/png;base64,${b64}`;
    } catch {}
    return `<figure class="shot"><figcaption>${escHtml(s.label)} <code>${escHtml(s.relPath)}</code></figcaption><img src="${imgSrc}" alt="${escHtml(s.label)}"></figure>`;
  }).join('');

  const logsHtml = report.logs.length
    ? `<ul>${report.logs.map((l) => `<li><a href="${escHtml(l.relPath)}">${escHtml(l.name)}</a> (${(l.size / 1024).toFixed(1)} KB)</li>`).join('')}</ul>`
    : '<p class="sub">本次运行未生成 panvo-*.log 文件。</p>';

  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Panvo E2E 验收报告 - ${escHtml(report.timestamp)}</title>
<style>
  :root { color-scheme: light dark; --bg: #f6f8fb; --card: #ffffff; --ink: #0f172a; --muted: #64748b; --line: rgba(15,23,42,.1); --pass-bg: #dcfce7; --pass-fg: #166534; --fail-bg: #fee2e2; --fail-fg: #991b1b; }
  @media (prefers-color-scheme: dark) {
    :root { --bg: #0f1218; --card: #171b24; --ink: #e2e8f0; --muted: #94a3b8; --line: rgba(255,255,255,.1); --pass-bg: rgba(34,197,94,.2); --pass-fg: #86efac; --fail-bg: rgba(239,68,68,.2); --fail-fg: #fca5a5; }
  }
  * { box-sizing: border-box; }
  body { margin: 0; padding: 24px; background: var(--bg); color: var(--ink); font-family: -apple-system, BlinkMacSystemFont, "Segoe UI Variable", "Segoe UI", "PingFang SC", "Microsoft YaHei UI", sans-serif; line-height: 1.55; }
  .wrap { max-width: 1120px; margin: 0 auto; display: flex; flex-direction: column; gap: 18px; }
  .card { background: var(--card); border: 1px solid var(--line); border-radius: 16px; padding: 20px 22px; }
  h1 { margin: 0 0 8px; font-size: 22px; }
  h2 { margin: 0 0 12px; font-size: 16px; }
  .sub { color: var(--muted); font-size: 12.5px; }
  .kpis { display: grid; grid-template-columns: repeat(auto-fit, minmax(180px, 1fr)); gap: 12px; margin-top: 14px; }
  .kpi { padding: 12px 14px; border-radius: 12px; border: 1px solid var(--line); }
  .kpi .lbl { font-size: 12px; color: var(--muted); }
  .kpi .val { font-size: 20px; font-weight: 700; margin-top: 2px; }
  table { width: 100%; border-collapse: collapse; font-size: 13px; }
  th, td { padding: 9px 10px; border-bottom: 1px solid var(--line); text-align: left; vertical-align: top; }
  td.num { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
  code { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 12px; background: rgba(128,128,128,.12); padding: 1px 5px; border-radius: 5px; }
  .badge { display: inline-block; padding: 2px 9px; border-radius: 999px; font-size: 11.5px; font-weight: 700; }
  .badge.pass { background: var(--pass-bg); color: var(--pass-fg); }
  .badge.fail { background: var(--fail-bg); color: var(--fail-fg); }
  pre.err { margin: 6px 0 0; padding: 8px 10px; border-radius: 8px; background: var(--fail-bg); color: var(--fail-fg); font-size: 11.5px; white-space: pre-wrap; word-break: break-word; }
  .shots { display: grid; grid-template-columns: repeat(auto-fit, minmax(360px, 1fr)); gap: 14px; }
  figure.shot { margin: 0; border: 1px solid var(--line); border-radius: 12px; overflow: hidden; }
  figure.shot figcaption { padding: 8px 12px; font-size: 12.5px; border-bottom: 1px solid var(--line); display: flex; justify-content: space-between; gap: 8px; }
  figure.shot img { display: block; width: 100%; height: auto; background: #000; }
  details summary { cursor: pointer; font-weight: 600; font-size: 13.5px; }
</style>
</head>
<body>
<div class="wrap">
  <section class="card">
    <h1>Panvo E2E 自动化与核显验收报告</h1>
    <div class="sub">生成时间：${escHtml(report.generatedAt)} · 启动模式：<code>${escHtml(report.mode)}</code>${report.exePath ? ` (<code>${escHtml(report.exePath)}</code>)` : ''} · Profile：${report.keepProfile ? '真实用户目录' : '隔离临时目录'}</div>
    <div class="kpis">
      <div class="kpi"><div class="lbl">总体结果</div><div class="val">${report.summary.passed}/${report.summary.total} PASS</div></div>
      <div class="kpi"><div class="lbl">总耗时</div><div class="val">${report.summary.totalDurationMs} ms</div></div>
      <div class="kpi"><div class="lbl">运行平台</div><div class="val">${escHtml(report.env.platform)} ${escHtml(report.env.arch)}</div></div>
      <div class="kpi"><div class="lbl">GPU 崩溃次数</div><div class="val">${report.gpu.gpuCrashCount}</div></div>
    </div>
  </section>

  <section class="card">
    <h2>用例执行明细</h2>
    <table>
      <thead><tr><th>#</th><th>用例</th><th>结果</th><th style="text-align:right">耗时</th><th>详情</th></tr></thead>
      <tbody>${caseRows}</tbody>
    </table>
  </section>

  <section class="card">
    <h2>环境与 GPU / 核显信息</h2>
    <table>
      <tbody>
        <tr><td style="width:220px">操作系统</td><td>${escHtml(report.env.platform)} ${escHtml(report.env.arch)} (${escHtml(report.env.osRelease)})</td></tr>
        <tr><td>CPU / 内存</td><td>${escHtml(report.env.cpuModel)} (${report.env.cpuCount} 核) / ${report.env.totalMemGB} GB</td></tr>
        <tr><td>Node / Electron / Chromium</td><td>${escHtml(report.env.node)} / ${escHtml(report.env.electron || '-')} / ${escHtml(report.env.chrome || '-')}</td></tr>
        <tr><td>App 版本</td><td>${escHtml(report.env.appVersion || '-')}</td></tr>
        <tr><td>GPU 设备摘要</td><td>${escHtml(report.gpu.deviceSummary || '未采集')}</td></tr>
      </tbody>
    </table>
    ${gpuRows ? `<details open style="margin-top:14px"><summary>app.getGPUFeatureStatus() 明细</summary><table style="margin-top:8px"><thead><tr><th>特性</th><th>状态</th></tr></thead><tbody>${gpuRows}</tbody></table></details>` : ''}
  </section>

  <section class="card">
    <h2>关键界面截图</h2>
    <div class="shots">${shotsHtml || '<p class="sub">无截图。</p>'}</div>
  </section>

  <section class="card">
    <h2>运行日志</h2>
    ${logsHtml}
  </section>
</div>
</body>
</html>`;
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const runStart = Date.now();
  const ts = makeTimestamp();
  const outRoot = opts.outDir ? path.resolve(opts.outDir) : path.join(ROOT, 'test-results');
  const reportDir = path.join(outRoot, `win-e2e-${ts}`);
  const shotsDir = path.join(reportDir, 'screenshots');
  fs.mkdirSync(shotsDir, { recursive: true });

  const resolvedExe = resolveExePath(opts.exe);
  if (opts.exe && !fs.existsSync(resolvedExe)) {
    console.error(`[win-e2e] Specified --exe not found: ${resolvedExe}`);
    process.exit(2);
  }

  let tempProfileDir = '';
  if (!opts.keepProfile) {
    tempProfileDir = fs.mkdtempSync(path.join(os.tmpdir(), 'panvo-e2e-profile-'));
  }

  const cpus = os.cpus() || [];
  const report = {
    timestamp: ts,
    generatedAt: new Date().toISOString(),
    mode: resolvedExe ? 'packaged-exe' : 'dev-electron',
    exePath: resolvedExe || '',
    keepProfile: opts.keepProfile,
    env: {
      platform: process.platform,
      arch: process.arch,
      osRelease: os.release(),
      cpuModel: cpus[0]?.model || 'unknown',
      cpuCount: cpus.length,
      totalMemGB: +(os.totalmem() / (1024 ** 3)).toFixed(2),
      node: process.versions.node,
      electron: '',
      chrome: '',
      appVersion: '',
    },
    gpu: {
      deviceSummary: '',
      featureStatus: {},
      gpuCrashCount: 0,
    },
    cases: [],
    screenshots: [],
    logs: [],
    summary: { total: 0, passed: 0, failed: 0, totalDurationMs: 0 },
  };

  async function saveShot(page, fileName, label) {
    const fullPath = path.join(shotsDir, fileName);
    try {
      await page.screenshot({ path: fullPath, timeout: 10000 });
      report.screenshots.push({ label, relPath: `screenshots/${fileName}`, fullPath });
      return `screenshots/${fileName}`;
    } catch (err) {
      console.warn(`[win-e2e] screenshot ${fileName} failed:`, err?.message || err);
      return '';
    }
  }

  async function runCase(id, name, fn) {
    const t0 = Date.now();
    try {
      const res = await fn();
      const durationMs = Date.now() - t0;
      const detail = typeof res === 'string' ? res : (res?.detail || 'OK');
      report.cases.push({ id, name, status: 'PASS', durationMs, detail });
      console.log(`[PASS] ${name} (${durationMs}ms) - ${detail}`);
    } catch (err) {
      const durationMs = Date.now() - t0;
      const msg = err?.message || String(err);
      report.cases.push({ id, name, status: 'FAIL', durationMs, detail: msg.split('\n')[0], error: err?.stack || msg });
      console.error(`[FAIL] ${name} (${durationMs}ms) - ${msg}`);
    }
  }

  let fixture = null;
  let electronApp = null;
  let page = null;
  let mainPid = 0;
  let actualUserDataDir = tempProfileDir;
  const rendererConsoleErrors = [];

  try {
    fixture = await startFixtureServer();

    const launchArgs = [];
    if (!resolvedExe) launchArgs.push(ROOT);
    if (tempProfileDir) launchArgs.push(`--user-data-dir=${tempProfileDir}`);

    const launchOptions = {
      args: launchArgs,
      timeout: opts.timeoutMs,
      env: {
        ...process.env,
        PANVO_E2E: '1',
      },
    };
    if (resolvedExe) {
      launchOptions.executablePath = resolvedExe;
    } else {
      let electronBin = '';
      try { electronBin = require('electron'); } catch {}
      if (electronBin && typeof electronBin === 'string' && fs.existsSync(electronBin)) {
        launchOptions.executablePath = electronBin;
      }
    }

    // ------------------------------------------------------------------
    // Case 1: Cold Start & Framework
    // ------------------------------------------------------------------
    await runCase('cold-start-framework', '冷启动与框架完整性', async () => {
      const bootT0 = Date.now();
      electronApp = await electron.launch(launchOptions);
      const proc = electronApp.process();
      mainPid = proc?.pid || 0;

      const meta = await electronApp.evaluate(({ app }) => {
        const g = global.__panvoE2eTelemetry || (global.__panvoE2eTelemetry = {
          uncaughtExceptions: [],
          renderProcessGone: [],
          gpuProcessGone: [],
        });
        if (!g._hooked) {
          g._hooked = true;
          process.on('uncaughtException', (err) => {
            g.uncaughtExceptions.push(String(err?.stack || err?.message || err));
          });
          app.on('render-process-gone', (_e, _wc, details) => {
            g.renderProcessGone.push(details || { reason: 'unknown' });
          });
          app.on('gpu-process-gone', (_e, details) => {
            g.gpuProcessGone.push(details || { reason: 'unknown' });
          });
        }
        return {
          electron: process.versions.electron || '',
          chrome: process.versions.chrome || '',
          appVersion: typeof app.getVersion === 'function' ? app.getVersion() : '',
          userData: app.getPath('userData'),
          appPath: app.getAppPath(),
        };
      });

      report.env.electron = meta.electron;
      report.env.chrome = meta.chrome;
      report.env.appVersion = meta.appVersion;
      actualUserDataDir = meta.userData || tempProfileDir;

      page = await electronApp.firstWindow({ timeout: opts.timeoutMs });
      page.on('pageerror', (err) => rendererConsoleErrors.push(`pageerror: ${err?.message || err}`));
      page.on('console', (msg) => {
        if (msg.type() === 'error') rendererConsoleErrors.push(`console.error: ${msg.text()}`);
      });

      await page.waitForLoadState('domcontentloaded', { timeout: opts.timeoutMs });
      await page.waitForFunction(() => {
        const d = document.getElementById('desktop');
        const dk = document.getElementById('dock');
        return !!(window.api && d && dk && dk.querySelectorAll('.dockitem').length > 0);
      }, { timeout: opts.timeoutMs });

      const firstPaintMs = Date.now() - bootT0;
      await sleep(500);

      const checks = await page.evaluate(() => {
        const api = window.api;
        const requiredApiMethods = ['platform', 'getStore', 'setStore', 'getTheme', 'createWin', 'mcpStatus', 'appWin', 'showSwitcher'];
        const missingApi = requiredApiMethods.filter((k) => !api || !(k in api));
        const hasPanvoNs = !!(window.panvoWinElements && window.panvoAiDrawer && window.panvoAiAnim);
        const bodyClasses = [...document.body.classList];
        const deskRect = document.getElementById('desktop')?.getBoundingClientRect();
        const dockRect = document.getElementById('dock')?.getBoundingClientRect();
        const dockItems = document.querySelectorAll('#dock .dockitem').length;
        const winCtls = document.getElementById('at-win-ctls');
        const winBtns = ['at-win-min', 'at-win-max', 'at-win-close'].map((id) => {
          const el = document.getElementById(id);
          const r = el?.getBoundingClientRect();
          const cs = el ? getComputedStyle(el) : null;
          return { id, exists: !!el, visible: !!(r && r.width > 0 && r.height > 0 && cs?.display !== 'none') };
        });
        const ctlsDisplay = winCtls ? getComputedStyle(winCtls).display : 'missing';
        return {
          platform: api?.platform || '',
          missingApi,
          hasPanvoNs,
          bodyClasses,
          deskOk: !!(deskRect && deskRect.width > 200 && deskRect.height > 200),
          dockOk: !!(dockRect && dockRect.width > 100 && dockRect.height > 20 && dockItems > 0),
          dockItems,
          ctlsDisplay,
          winBtns,
        };
      });

      const telemetry = await electronApp.evaluate(() => global.__panvoE2eTelemetry || {});
      if (checks.missingApi.length) {
        throw new Error(`window.api 缺少关键注入方法: ${checks.missingApi.join(', ')}`);
      }
      if (!checks.hasPanvoNs) {
        throw new Error('渲染层 window.panvo* 模块（panvoWinElements/panvoAiDrawer/panvoAiAnim）注入不完整');
      }
      if (!checks.deskOk || !checks.dockOk) {
        throw new Error(`桌面或 Dock 未正常渲染 (deskOk=${checks.deskOk}, dockOk=${checks.dockOk}, dockItems=${checks.dockItems})`);
      }
      if (checks.platform === 'win32') {
        if (!checks.bodyClasses.includes('platform-win')) {
          throw new Error('Windows 平台未挂载 body.platform-win 类');
        }
        const badBtns = checks.winBtns.filter((b) => !b.visible);
        if (badBtns.length) {
          throw new Error(`Windows 右上角窗口控制按钮不可见: ${badBtns.map((b) => b.id).join(', ')}`);
        }
      } else {
        const missingBtns = checks.winBtns.filter((b) => !b.exists);
        if (missingBtns.length) {
          throw new Error(`窗口控制按钮 DOM 缺失: ${missingBtns.map((b) => b.id).join(', ')}`);
        }
      }
      if ((telemetry.uncaughtExceptions || []).length > 0) {
        throw new Error(`检测到主进程 uncaughtException: ${telemetry.uncaughtExceptions[0]}`);
      }
      if ((telemetry.renderProcessGone || []).length > 0) {
        throw new Error(`检测到 render-process-gone: ${JSON.stringify(telemetry.renderProcessGone[0])}`);
      }

      await saveShot(page, '01-desktop-ready.png', '冷启动桌面就绪');
      return `首屏 ${firstPaintMs}ms | platform=${checks.platform} (${checks.platform === 'win32' ? 'platform-win+控制按钮可见' : 'macOS 控件就绪'}) | Dock 图标 ${checks.dockItems} 个 | 0 异常`;
    });

    if (!electronApp || !page) {
      throw new Error('Electron 应用未能启动，中止后续用例');
    }

    // ------------------------------------------------------------------
    // Case 2: iGPU / Hardware Acceleration Status Audit
    // ------------------------------------------------------------------
    await runCase('gpu-status-audit', '核显 / GPU 特性状态采集', async () => {
      const gpuData = await electronApp.evaluate(async ({ app }) => {
        const featureStatus = typeof app.getGPUFeatureStatus === 'function' ? app.getGPUFeatureStatus() : {};
        let gpuInfo = null;
        try {
          gpuInfo = await Promise.race([
            app.getGPUInfo('basic'),
            new Promise((r) => setTimeout(() => r(null), 3000)),
          ]);
        } catch {}
        const crashes = global.__panvoE2eTelemetry?.gpuProcessGone || [];
        return { featureStatus, gpuInfo, crashes };
      });

      report.gpu.featureStatus = gpuData.featureStatus || {};
      report.gpu.gpuCrashCount = (gpuData.crashes || []).length;

      const devs = Array.isArray(gpuData.gpuInfo?.gpuDevice) ? gpuData.gpuInfo.gpuDevice : [];
      if (devs.length) {
        report.gpu.deviceSummary = devs
          .map((d) => `${d.active ? '[Active] ' : ''}${d.vendorString || ('0x' + Number(d.vendorId || 0).toString(16))} ${d.deviceString || ('0x' + Number(d.deviceId || 0).toString(16))}`.trim())
          .join(' ; ');
      } else {
        report.gpu.deviceSummary = `${process.platform} (${gpuData.featureStatus?.gpu_compositing || 'unknown'})`;
      }

      if (report.gpu.gpuCrashCount > 0) {
        throw new Error(`检测到 ${report.gpu.gpuCrashCount} 次 gpu-process-gone`);
      }
      const fsObj = report.gpu.featureStatus;
      if (!Object.keys(fsObj).length) {
        throw new Error('app.getGPUFeatureStatus() 返回为空');
      }
      return `GPU=${report.gpu.deviceSummary} | webgl=${fsObj.webgl || '-'} | 2d_canvas=${fsObj['2d_canvas'] || '-'} | compositing=${fsObj.gpu_compositing || '-'} | 0 崩溃`;
    });

    // ------------------------------------------------------------------
    // Case 3: Light / Dark Theme Switch & rAF Smoothness (with foreground web window)
    // ------------------------------------------------------------------
    await runCase('theme-switch-raf', '亮色/暗色主题切换与核显流畅度', async () => {
      await page.evaluate((u) => {
        if (typeof openWeb === 'function') openWeb(u, 'E2E 主题测试页', true, null, null, false, { newWindow: true });
      }, fixture.url1);
      await page.waitForFunction(() => document.querySelectorAll('#winlayer .win').length >= 1, { timeout: 10000 });
      await sleep(700);

      async function measureThemeToggle() {
        const beforeDark = await page.evaluate(() => document.body.classList.contains('dark'));
        const stats = await page.evaluate(() => new Promise((resolve) => {
          const btn = document.getElementById('at-theme');
          if (!btn) { resolve({ ok: false, error: 'missing #at-theme' }); return; }
          const deltas = [];
          let last = performance.now();
          const start = last;
          let stableStreak = 0;
          let recoveryMs = -1;
          function tick(now) {
            const dt = now - last;
            last = now;
            deltas.push(dt);
            if (now - start > 180) {
              if (dt <= 50) {
                stableStreak++;
                if (stableStreak === 3 && recoveryMs < 0) recoveryMs = Math.round(now - start);
              } else {
                stableStreak = 0;
              }
            }
            if (now - start < 1600) {
              requestAnimationFrame(tick);
            } else {
              const longFrames = deltas.filter((d) => d > 50).length;
              const jankFrames = deltas.filter((d) => d > 100).length;
              const maxFrameMs = Math.round(Math.max(0, ...deltas));
              const avgFrameMs = +(deltas.reduce((a, b) => a + b, 0) / Math.max(1, deltas.length)).toFixed(1);
              resolve({
                ok: true,
                frames: deltas.length,
                longFrames,
                jankFrames,
                maxFrameMs,
                avgFrameMs,
                recoveryMs: recoveryMs < 0 ? Math.round(now - start) : recoveryMs,
                afterDark: document.body.classList.contains('dark'),
              });
            }
          }
          requestAnimationFrame(tick);
          btn.click();
        }));
        if (!stats.ok) throw new Error(stats.error || '主题切换失败');
        if (stats.afterDark === beforeDark) {
          await page.waitForFunction((prev) => document.body.classList.contains('dark') !== prev, beforeDark, { timeout: 4000 });
          stats.afterDark = await page.evaluate(() => document.body.classList.contains('dark'));
        }
        return { beforeDark, ...stats };
      }

      const first = await measureThemeToggle();
      await sleep(500);
      if (first.afterDark) {
        await saveShot(page, '03-theme-dark.png', '暗色主题态');
      } else {
        await saveShot(page, '02-theme-light.png', '亮色主题态');
      }

      const second = await measureThemeToggle();
      await sleep(500);
      if (second.afterDark) {
        await saveShot(page, '03-theme-dark.png', '暗色主题态');
      } else {
        await saveShot(page, '02-theme-light.png', '亮色主题态');
      }

      const webAlive = await electronApp.evaluate(async ({ BrowserWindow }) => {
        const bw = BrowserWindow.getAllWindows()[0];
        if (!bw) return { ok: false, reason: 'no main window' };
        const views = bw.contentView.children || [];
        for (const v of views) {
          const wc = v.webContents;
          if (!wc || wc.isDestroyed()) continue;
          const u = wc.getURL() || '';
          if (u.includes('/page1')) {
            const txt = await wc.executeJavaScript('document.getElementById("status")?.textContent || ""');
            return { ok: txt.startsWith('READY-1') || txt.startsWith('CLICKED-'), txt };
          }
        }
        return { ok: false, reason: 'fixture view not found' };
      });

      if (!webAlive.ok) {
        throw new Error(`主题切换后前台网页未响应: ${JSON.stringify(webAlive)}`);
      }
      if (first.frames < 10 || second.frames < 10) {
        throw new Error(`主题切换期间主线程疑似冻结 (frames: ${first.frames}, ${second.frames})`);
      }
      if (first.maxFrameMs >= 2000 || second.maxFrameMs >= 2000) {
        throw new Error(`主题切换单帧卡死 >= 2000ms (max: ${first.maxFrameMs}ms, ${second.maxFrameMs}ms)`);
      }

      return `第1次(${first.beforeDark ? '暗→亮' : '亮→暗'}): ${first.frames}帧/长帧${first.longFrames}/max ${first.maxFrameMs}ms/恢复${first.recoveryMs}ms；第2次: ${second.frames}帧/长帧${second.longFrames}/max ${second.maxFrameMs}ms/恢复${second.recoveryMs}ms；前台网页响应正常`;
    });

    // ------------------------------------------------------------------
    // Case 4: New Web Window + Maximize / Restore
    // ------------------------------------------------------------------
    await runCase('window-lifecycle', '新建网页窗口与最大化/还原', async () => {
      await page.evaluate((u) => {
        if (typeof openWeb === 'function') openWeb(u, 'E2E 测试页 2', true, null, null, false, { newWindow: true });
      }, fixture.url2);
      await page.waitForFunction(() => document.querySelectorAll('#winlayer .win').length >= 2, { timeout: 10000 });
      await sleep(500);

      const innerMax = await page.evaluate(() => {
        const wins = [...document.querySelectorAll('#winlayer .win')];
        const focused = wins.find((el) => el.classList.contains('focused')) || wins[wins.length - 1];
        if (!focused) return { ok: false, reason: 'no .win' };
        const beforeRect = focused.getBoundingClientRect();
        const greenBtn = focused.querySelector('.tl.g');
        if (!greenBtn) return { ok: false, reason: 'no .tl.g button' };
        greenBtn.click();
        return {
          ok: true,
          beforeW: Math.round(beforeRect.width),
          beforeH: Math.round(beforeRect.height),
        };
      });
      if (!innerMax.ok) throw new Error(`内嵌窗口最大化触发失败: ${innerMax.reason}`);
      await sleep(350);
      const afterInnerMax = await page.evaluate(() => {
        const focused = document.querySelector('#winlayer .win.focused') || document.querySelector('#winlayer .win');
        const r = focused?.getBoundingClientRect();
        return { maxed: !!focused?.classList.contains('maxed'), w: Math.round(r?.width || 0), h: Math.round(r?.height || 0) };
      });
      if (!afterInnerMax.maxed) throw new Error('内嵌窗口点击最大化后未进入 maxed 状态');

      await saveShot(page, '04-web-window.png', '网页窗口最大化状态');

      await page.evaluate(() => {
        const focused = document.querySelector('#winlayer .win.focused') || document.querySelector('#winlayer .win');
        focused?.querySelector('.tl.g')?.click();
      });
      await sleep(350);
      const afterInnerRestore = await page.evaluate(() => {
        const focused = document.querySelector('#winlayer .win.focused') || document.querySelector('#winlayer .win');
        return { maxed: !!focused?.classList.contains('maxed') };
      });
      if (afterInnerRestore.maxed) throw new Error('内嵌窗口还原后仍处于 maxed 状态');

      const mainWinState = await electronApp.evaluate(async ({ BrowserWindow }) => {
        const bw = BrowserWindow.getAllWindows()[0];
        if (!bw) return { ok: false, reason: 'no main BrowserWindow' };
        const wasMax = bw.isMaximized();
        if (!wasMax) bw.maximize();
        await new Promise((r) => setTimeout(r, 300));
        const isMaxAfter = bw.isMaximized();
        if (!wasMax) bw.unmaximize();
        await new Promise((r) => setTimeout(r, 300));
        const isMaxRestored = bw.isMaximized();
        return { ok: true, wasMax, isMaxAfter, isMaxRestored };
      });
      if (!mainWinState.ok) throw new Error(`主窗口最大化/还原失败: ${mainWinState.reason}`);

      return `已创建 2 个网页窗口 | 内嵌窗口 ${innerMax.beforeW}x${innerMax.beforeH} → 最大化 ${afterInnerMax.w}x${afterInnerMax.h} → 还原正常 | 主窗口 maximize=${mainWinState.isMaxAfter}→restore=${!mainWinState.isMaxRestored}`;
    });

    // ------------------------------------------------------------------
    // Case 5: Window Switcher Shortcut Popup & Icon Integrity
    // ------------------------------------------------------------------
    await runCase('window-switcher', '切窗快捷键弹窗与图标校验', async () => {
      await electronApp.evaluate(({ BrowserWindow }) => {
        const bw = BrowserWindow.getAllWindows()[0];
        if (bw && !bw.isDestroyed()) {
          bw.webContents.send('menu-action', 'switch-win-next');
        }
      });
      await sleep(450);

      const swCheck = await electronApp.evaluate(async ({ BrowserWindow }) => {
        const bw = BrowserWindow.getAllWindows()[0];
        if (!bw) return { ok: false, reason: 'no main BrowserWindow' };
        const views = bw.contentView.children || [];
        for (const v of views) {
          const wc = v.webContents;
          if (!wc || wc.isDestroyed()) continue;
          try {
            const hasSw = await wc.executeJavaScript('typeof window.__renderSw === "function"');
            if (!hasSw) continue;
            const visible = typeof v.getVisible === 'function' ? v.getVisible() : true;
            const info = await wc.executeJavaScript(`(() => {
              const items = [...document.querySelectorAll('#box .it')];
              return items.map((el) => {
                const title = el.querySelector('.t')?.textContent || '';
                const img = el.querySelector('.ic img');
                const svg = el.querySelector('.ic svg');
                const span = el.querySelector('.ic span');
                return {
                  title,
                  active: el.classList.contains('on'),
                  kind: img ? 'img' : (svg ? 'svg' : (span ? 'letter' : 'empty')),
                  imgComplete: img ? img.complete : null,
                  imgNaturalW: img ? img.naturalWidth : null,
                };
              });
            })()`);
            return { ok: true, visible, count: info.length, items: info };
          } catch {}
        }
        return { ok: false, reason: 'switcherView not found' };
      });

      await saveShot(page, '05-window-switcher.png', '切窗快捷键弹窗');

      await electronApp.evaluate(({ BrowserWindow }) => {
        const bw = BrowserWindow.getAllWindows()[0];
        if (bw && !bw.isDestroyed()) bw.webContents.send('menu-action', 'switch-win-cancel');
      });
      await sleep(200);

      if (!swCheck.ok) throw new Error(`未检测到切窗弹窗视图: ${swCheck.reason}`);
      if (!swCheck.visible || swCheck.count < 2) {
        throw new Error(`切窗弹窗项数异常 (visible=${swCheck.visible}, count=${swCheck.count})`);
      }
      const broken = swCheck.items.filter((it) => it.kind === 'empty' || (it.kind === 'img' && (!it.imgComplete || (it.imgNaturalW || 0) < 2)));
      if (broken.length) {
        throw new Error(`切窗弹窗存在破图/空图标: ${JSON.stringify(broken)}`);
      }

      return `切窗弹窗可见，共 ${swCheck.count} 项，图标校验全部正常 (${swCheck.items.map((i) => `${i.title}:${i.kind}`).join(', ')})`;
    });

    // ------------------------------------------------------------------
    // Case 6: Settings Panel Open & Close
    // ------------------------------------------------------------------
    await runCase('settings-panel', '设置面板打开与关闭', async () => {
      await page.click('#at-settings');
      await page.waitForFunction(() => {
        const w = document.querySelector('#winlayer .win[data-key="sys:settings"]') ||
          [...document.querySelectorAll('#winlayer .win')].find((el) => el.querySelector('.set-nav, .set-wrap, .settings-nav'));
        return !!w;
      }, { timeout: 10000 });
      await sleep(450);

      await saveShot(page, '06-settings.png', '设置面板');

      const closed = await page.evaluate(() => {
        if (typeof closeWindow === 'function' && typeof windows !== 'undefined' && windows.has('sys:settings')) {
          closeWindow('sys:settings');
          return true;
        }
        const sw = [...document.querySelectorAll('#winlayer .win')].find((el) => el.querySelector('.set-nav, .set-wrap, .settings-nav'));
        const closeBtn = sw?.querySelector('.tl.r');
        if (closeBtn) { closeBtn.click(); return true; }
        return false;
      });
      if (!closed) throw new Error('无法触发设置面板关闭');

      await page.waitForFunction(() => {
        if (typeof windows !== 'undefined' && windows.has('sys:settings')) return false;
        return ![...document.querySelectorAll('#winlayer .win')].some((el) => el.querySelector('.set-nav, .set-wrap, .settings-nav'));
      }, { timeout: 8000 });

      return '设置面板打开渲染正常，关闭后已干净移除';
    });

    // ------------------------------------------------------------------
    // Case 7: local-cmd & MCP Loopback Port Verification
    // ------------------------------------------------------------------
    await runCase('loopback-local-cmd-mcp', 'local-cmd 与 MCP 本地回环端口校验', async () => {
      const localCmdInfo = await electronApp.evaluate(async ({ app }) => {
        const pathMod = require('path');
        try {
          const mod = require(pathMod.join(app.getAppPath(), 'src', 'main', 'local-cmd.js'));
          const port = typeof mod.getLocalCmdPort === 'function' ? mod.getLocalCmdPort() : 0;
          return { loaded: true, port };
        } catch (err) {
          return { loaded: false, port: 0, error: String(err?.message || err) };
        }
      });

      let localCmdDetail = '未启用';
      if (localCmdInfo.port > 0) {
        const probe = await httpProbe(loopbackUrl(localCmdInfo.port, '/'));
        if (!probe.ok || probe.statusCode !== 403) {
          throw new Error(`local-cmd 回环端口 ${localCmdInfo.port} 探测异常: ${JSON.stringify(probe)}`);
        }
        localCmdDetail = `${LOOPBACK_HOST}:${localCmdInfo.port} 在线 (无 nonce 返回 HTTP 403 守卫正常)`;
      } else {
        localCmdDetail = `端口=0 (${localCmdInfo.error || '当前未加载 Muse 扩展或按需启动'})`;
      }

      const mcpBefore = await page.evaluate(() => window.api.mcpStatus());
      let mcpPort = mcpBefore?.running ? Number(mcpBefore.port) : 0;
      let toggledMcp = false;

      if (!mcpPort && !opts.keepProfile) {
        const upd = await page.evaluate(() => window.api.mcpUpdate({ enabled: true }));
        toggledMcp = true;
        await sleep(300);
        const st2 = await page.evaluate(() => window.api.mcpStatus());
        mcpPort = (st2?.running ? Number(st2.port) : 0) || (upd?.running ? Number(upd.port) : 0);
      }

      let mcpDetail = '';
      if (mcpPort > 0) {
        const mcpProbe = await httpProbe(loopbackUrl(mcpPort, '/mcp'));
        if (!mcpProbe.ok || ![401, 403, 405, 200].includes(mcpProbe.statusCode)) {
          throw new Error(`MCP 回环端口 ${mcpPort} 探测异常: ${JSON.stringify(mcpProbe)}`);
        }
        mcpDetail = `${LOOPBACK_HOST}:${mcpPort} 在线 (HTTP ${mcpProbe.statusCode})`;
      } else if (opts.keepProfile && !mcpBefore?.enabled) {
        mcpDetail = '真实用户配置中 MCP 为关闭状态（已跳过启用以保护用户配置）';
      } else {
        throw new Error(`MCP 服务未能监听本地回环端口: ${JSON.stringify(mcpBefore)}`);
      }

      if (toggledMcp) {
        await page.evaluate(() => window.api.mcpUpdate({ enabled: false })).catch(() => {});
      }

      return `local-cmd: ${localCmdDetail} | MCP: ${mcpDetail}`;
    });

    // ------------------------------------------------------------------
    // Case 8: win-tray Health & Error Log Audit
    // ------------------------------------------------------------------
    await runCase('win-tray-health', 'win-tray 与运行日志健康校验', async () => {
      const trayCheck = await electronApp.evaluate(({ app }) => {
        const fsMod = require('fs');
        const pathMod = require('path');
        const appRoot = app.getAppPath();
        const icoExists = fsMod.existsSync(pathMod.join(appRoot, 'build', 'icon.ico')) ||
          fsMod.existsSync(pathMod.join(appRoot, 'src', 'app-icon-light.png'));
        const logDir = pathMod.join(app.getPath('userData'), 'logs');
        const trayErrors = [];
        let logFileCount = 0;
        if (fsMod.existsSync(logDir)) {
          const files = fsMod.readdirSync(logDir).filter((f) => /^panvo-.*\.log$/i.test(f));
          logFileCount = files.length;
          for (const f of files) {
            const raw = fsMod.readFileSync(pathMod.join(logDir, f), 'utf8');
            for (const line of raw.split(/\r?\n/)) {
              if (/\[win-tray\]/i.test(line) && /(fail|error|warn)/i.test(line)) {
                trayErrors.push(line.slice(0, 200));
              }
            }
          }
        }
        const telemetry = global.__panvoE2eTelemetry || {};
        return {
          platform: process.platform,
          icoExists,
          logFileCount,
          trayErrors,
          uncaughtCount: (telemetry.uncaughtExceptions || []).length,
          renderGoneCount: (telemetry.renderProcessGone || []).length,
          gpuGoneCount: (telemetry.gpuProcessGone || []).length,
        };
      });

      if (trayCheck.trayErrors.length) {
        throw new Error(`检测到 win-tray 错误日志: ${trayCheck.trayErrors[0]}`);
      }
      if (trayCheck.platform === 'win32' && !trayCheck.icoExists) {
        throw new Error('Windows 托盘图标资源缺失 (build/icon.ico & src/app-icon-light.png)');
      }
      if (trayCheck.uncaughtCount > 0 || trayCheck.renderGoneCount > 0 || trayCheck.gpuGoneCount > 0) {
        throw new Error(`运行期存在崩溃事件 (uncaught=${trayCheck.uncaughtCount}, renderGone=${trayCheck.renderGoneCount}, gpuGone=${trayCheck.gpuGoneCount})`);
      }

      return `win-tray 无报错 | 图标资源=${trayCheck.icoExists ? '存在' : '无'} | 日志文件 ${trayCheck.logFileCount} 个 | 渲染页 console.error=${rendererConsoleErrors.length}`;
    });

    // ------------------------------------------------------------------
    // Case 9: Clean Exit & No Orphan Processes
    // ------------------------------------------------------------------
    await runCase('clean-exit-no-orphans', '退出应用与无残留孤儿进程校验', async () => {
      await electronApp.evaluate(({ app }) => {
        setTimeout(() => app.quit(), 50);
      }).catch(() => {});

      await Promise.race([
        electronApp.close().catch(() => {}),
        sleep(6000),
      ]);
      electronApp = null;

      const deadline = Date.now() + 8000;
      let mainAlive = isPidAlive(mainPid);
      let childPids = mainPid ? listChildPids(mainPid) : [];
      while ((mainAlive || childPids.length > 0) && Date.now() < deadline) {
        await sleep(250);
        mainAlive = isPidAlive(mainPid);
        childPids = mainPid ? listChildPids(mainPid) : [];
      }

      if (mainAlive || childPids.length > 0) {
        try { if (mainAlive) process.kill(mainPid, 'SIGKILL'); } catch {}
        throw new Error(`退出后仍有残留进程 (mainPid=${mainPid} alive=${mainAlive}, children=${JSON.stringify(childPids)})`);
      }

      return `主进程 PID ${mainPid} 及子进程均已干净退出，0 孤儿进程`;
    });
  } catch (fatalErr) {
    console.error('[win-e2e] Fatal error:', fatalErr?.stack || fatalErr);
    if (!report.cases.some((c) => c.status === 'FAIL')) {
      report.cases.push({
        id: 'fatal-runner-error',
        name: '测试运行器异常',
        status: 'FAIL',
        durationMs: Date.now() - runStart,
        detail: fatalErr?.message || String(fatalErr),
        error: fatalErr?.stack || String(fatalErr),
      });
    }
  } finally {
    if (electronApp) {
      try { await Promise.race([electronApp.close(), sleep(4000)]); } catch {}
    }
    if (fixture) {
      try { await fixture.close(); } catch {}
    }

    report.logs = copyLogs(actualUserDataDir, reportDir);

    if (tempProfileDir && !opts.keepTemp) {
      try { fs.rmSync(tempProfileDir, { recursive: true, force: true }); } catch {}
    }

    report.summary.total = report.cases.length;
    report.summary.passed = report.cases.filter((c) => c.status === 'PASS').length;
    report.summary.failed = report.cases.filter((c) => c.status === 'FAIL').length;
    report.summary.totalDurationMs = Date.now() - runStart;

    const mdPath = path.join(reportDir, 'report.md');
    const htmlPath = path.join(reportDir, 'report.html');
    fs.writeFileSync(mdPath, buildMarkdownReport(report), 'utf8');
    fs.writeFileSync(htmlPath, buildHtmlReport(report), 'utf8');

    console.log('');
    console.log('============================================================');
    console.log(`Panvo E2E 完成：${report.summary.passed}/${report.summary.total} PASS (${report.summary.totalDurationMs}ms)`);
    console.log(`Report HTML : ${htmlPath}`);
    console.log(`Report MD   : ${mdPath}`);
    console.log(`Logs copied : ${report.logs.length}`);
    console.log('============================================================');

    process.exitCode = report.summary.failed > 0 ? 1 : 0;
  }
}

main();

#!/usr/bin/env node
'use strict';

const fs = require('fs');
const http = require('http');
const net = require('net');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const { diffPngBuffers } = require('./pixel-diff');

const ROOT = path.resolve(__dirname, '..');
const BASELINES_DIR = path.join(ROOT, 'tests', 'visual-baselines');
const RUNS_ROOT = path.join(ROOT, 'artifacts', 'smoke-runs');

const args = process.argv.slice(2);
const UPDATE_BASELINES = args.includes('--update');
const thresholdIdx = args.indexOf('--threshold');
const MAX_DIFF_RATIO = thresholdIdx >= 0 && args[thresholdIdx + 1]
  ? Math.max(0, Number(args[thresholdIdx + 1]) || 0.015)
  : 0.015;
const exeArg = args.find(a => a.startsWith('--exe='))?.slice(6) || process.env.PANVO_E2E_EXE || '';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function timestampSlug() {
  const d = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
}

function getFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
    srv.on('error', reject);
  });
}

function fetchLocalJson(port, reqPath) {
  return new Promise((resolve, reject) => {
    const req = http.get({ hostname: '127.0.0.1', port, path: reqPath, timeout: 3000 }, (res) => {
      let raw = '';
      res.on('data', (chunk) => { raw += chunk; });
      res.on('end', () => {
        try { resolve(JSON.parse(raw)); } catch (e) { reject(e); }
      });
    });
    req.on('timeout', () => { req.destroy(); reject(new Error('timeout')); });
    req.on('error', reject);
  });
}

function resolveAppLaunch() {
  if (exeArg) {
    let p = path.resolve(exeArg);
    if (process.platform === 'darwin' && p.endsWith('.app')) {
      p = path.join(p, 'Contents', 'MacOS', 'Panvo');
    }
    if (fs.existsSync(p)) return { exe: p, passRoot: false };
    throw new Error(`Specified executable not found: ${p}`);
  }
  try {
    const electronBin = require('electron');
    if (typeof electronBin === 'string' && fs.existsSync(electronBin)) {
      return { exe: electronBin, passRoot: true };
    }
  } catch {}
  const macApp = path.join(ROOT, 'dist', 'Panvo.app', 'Contents', 'MacOS', 'Panvo');
  if (fs.existsSync(macApp)) {
    return { exe: macApp, passRoot: false };
  }
  throw new Error('No Electron binary or dist/Panvo.app found. Pass --exe=/path/to/Panvo or run npm install.');
}

async function waitForMainTarget(port, timeoutMs = 25000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const list = await fetchLocalJson(port, '/json/list');
      if (Array.isArray(list)) {
        const target = list.find(t =>
          t.type === 'page' &&
          t.webSocketDebuggerUrl &&
          /index\.html/i.test(String(t.url || ''))
        ) || list.find(t => t.type === 'page' && t.webSocketDebuggerUrl);
        if (target) return target;
      }
    } catch {}
    await sleep(250);
  }
  throw new Error(`Timed out waiting for CDP page target on port ${port}`);
}

class CdpClient {
  constructor(wsUrl) {
    this.wsUrl = wsUrl;
    this.ws = null;
    this.nextId = 1;
    this.pending = new Map();
  }

  connect() {
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(this.wsUrl);
      this.ws = ws;
      ws.addEventListener('open', () => resolve());
      ws.addEventListener('error', (ev) => reject(new Error(ev?.message || 'CDP WebSocket error')));
      ws.addEventListener('message', (ev) => {
        try {
          const msg = JSON.parse(String(ev.data));
          if (msg.id && this.pending.has(msg.id)) {
            const { resolve: res, reject: rej } = this.pending.get(msg.id);
            this.pending.delete(msg.id);
            if (msg.error) rej(new Error(`CDP ${msg.error.code}: ${msg.error.message}`));
            else res(msg.result);
          }
        } catch {}
      });
    });
  }

  send(method, params = {}) {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`CDP timeout: ${method}`));
      }, 15000);
      this.pending.set(id, {
        resolve: (v) => { clearTimeout(timer); resolve(v); },
        reject: (e) => { clearTimeout(timer); reject(e); },
      });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }

  async eval(fnOrExpr) {
    const expr = typeof fnOrExpr === 'function' ? `(${fnOrExpr.toString()})()` : String(fnOrExpr);
    const res = await this.send('Runtime.evaluate', {
      expression: expr,
      awaitPromise: true,
      returnByValue: true,
    });
    if (res?.exceptionDetails) {
      throw new Error(res.exceptionDetails.exception?.description || res.exceptionDetails.text || 'JS evaluation error');
    }
    return res?.result?.value;
  }

  async waitFor(fn, timeoutMs = 12000) {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      const v = await this.eval(fn).catch(() => false);
      if (v) return v;
      await sleep(180);
    }
    throw new Error(`waitFor timed out after ${timeoutMs}ms`);
  }

  async screenshot() {
    const res = await this.send('Page.captureScreenshot', { format: 'png' });
    return Buffer.from(res.data, 'base64');
  }

  close() {
    try { this.ws?.close(); } catch {}
  }
}

async function run() {
  const runId = timestampSlug();
  const runDir = path.join(RUNS_ROOT, runId);
  fs.mkdirSync(runDir, { recursive: true });
  fs.mkdirSync(BASELINES_DIR, { recursive: true });

  const { exe, passRoot } = resolveAppLaunch();
  const port = await getFreePort();
  const tmpUserData = fs.mkdtempSync(path.join(os.tmpdir(), 'panvo-smoke-visual-'));
  const results = [];

  const spawnArgs = [];
  if (passRoot) spawnArgs.push(ROOT);
  spawnArgs.push(`--remote-debugging-port=${port}`, `--user-data-dir=${tmpUserData}`);

  const child = spawn(exe, spawnArgs, {
    cwd: ROOT,
    env: { ...process.env, PANVO_SMOKE_VISUAL: '1', PANVO_E2E: '1' },
    stdio: 'ignore',
  });

  let cdp = null;

  async function captureAndVerify(name, extraCheck) {
    const shotPath = path.join(runDir, `${name}.png`);
    const buf = await cdp.screenshot();
    fs.writeFileSync(shotPath, buf);
    const checkResult = extraCheck ? await extraCheck() : { ok: true, note: '' };

    const baselinePath = path.join(BASELINES_DIR, `${name}.png`);
    let diffSummary = { status: 'no-baseline', diffRatio: 0, diffPixels: 0, passed: true };

    if (UPDATE_BASELINES) {
      fs.writeFileSync(baselinePath, buf);
      diffSummary = { status: 'baseline-updated', diffRatio: 0, diffPixels: 0, passed: true };
    } else if (fs.existsSync(baselinePath)) {
      const baseBuf = fs.readFileSync(baselinePath);
      const diff = diffPngBuffers(baseBuf, buf, { maxAllowedRatio: MAX_DIFF_RATIO });
      if (diff.diffPngBuffer) {
        fs.writeFileSync(path.join(runDir, `${name}.diff.png`), diff.diffPngBuffer);
      }
      diffSummary = {
        status: diff.passed ? 'matched' : 'diff-exceeded',
        diffRatio: Number(diff.diffRatio.toFixed(6)),
        diffPixels: diff.diffPixels,
        totalPixels: diff.totalPixels,
        reason: diff.reason,
        passed: diff.passed,
      };
    }

    const passed = !!checkResult.ok && !!diffSummary.passed;
    results.push({
      name,
      screenshot: path.relative(ROOT, shotPath),
      baseline: fs.existsSync(baselinePath) ? path.relative(ROOT, baselinePath) : null,
      assertion: checkResult,
      diff: diffSummary,
      passed,
    });
    console.log(
      `[smoke-visual] ${passed ? 'PASS' : 'FAIL'} ${name} | assertion=${checkResult.ok ? 'ok' : checkResult.note} | diff=${diffSummary.status} (${(diffSummary.diffRatio * 100).toFixed(3)}%)`
    );
  }

  try {
    const target = await waitForMainTarget(port, 25000);
    cdp = new CdpClient(target.webSocketDebuggerUrl);
    await cdp.connect();
    await cdp.send('Page.enable');
    await cdp.send('Runtime.enable');
    await cdp.send('Emulation.setDeviceMetricsOverride', {
      width: 1280,
      height: 800,
      deviceScaleFactor: 1,
      mobile: false,
    });

    await cdp.waitFor(() => !!(document.getElementById('app-topbar') && document.getElementById('at-settings') && typeof window.t === 'function'), 15000);
    await cdp.eval(() => {
      const st = document.createElement('style');
      st.textContent = '#wall-a,#wall-b{display:none!important}';
      document.head.appendChild(st);
    });
    await sleep(600);

    // 1. Desktop & topbar
    await captureAndVerify('01-desktop-topbar', async () => {
      const info = await cdp.eval(() => ({
        hasTopbar: !!document.getElementById('app-topbar'),
        hasI18n: typeof window.t === 'function' && typeof window.PanvoI18n === 'object',
        overflowX: document.documentElement.scrollWidth > window.innerWidth + 2,
      }));
      return {
        ok: info.hasTopbar && info.hasI18n && !info.overflowX,
        note: JSON.stringify(info),
      };
    });

    // 2. Settings -> Browser / Network & Connection
    await cdp.eval(() => document.getElementById('at-settings')?.click());
    await cdp.waitFor(() => !!document.querySelector('.setitem[data-tab="network"], .setitem[data-tab="browser"]'), 8000);
    await cdp.eval(() => document.querySelector('.setitem[data-tab="network"], .setitem[data-tab="browser"]')?.click());
    await cdp.waitFor(() => !!document.getElementById('in-customproxy'), 6000);
    await sleep(400);

    await captureAndVerify('02-settings-network', async () => {
      const info = await cdp.eval(() => {
        const smalls = document.querySelectorAll('#setmain .setrow small').length;
        const rows = [...document.querySelectorAll('#setmain .setrow')];
        const tallRows = rows.filter(r => r.getBoundingClientRect().height > 90).length;
        return { smalls, rowCount: rows.length, tallRows };
      });
      return {
        ok: info.smalls === 0 && info.rowCount >= 4 && info.tallRows === 0,
        note: JSON.stringify(info),
      };
    });

    // 3. Settings -> General -> Live switch to en-US without restart
    await cdp.eval(() => document.querySelector('.setitem[data-tab="general"]')?.click());
    await cdp.waitFor(() => !!document.getElementById('set-lang'), 6000);
    await cdp.eval(() => {
      const sel = document.getElementById('set-lang');
      sel.value = 'en-US';
      sel.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await sleep(450);

    await captureAndVerify('03-settings-general-en', async () => {
      const info = await cdp.eval(() => {
        const htmlLang = document.documentElement.lang;
        const netTabText = document.querySelector('.setitem[data-tab="network"], .setitem[data-tab="browser"]')?.textContent?.trim() || '';
        const searchPh = document.getElementById('set-q')?.getAttribute('placeholder') || '';
        return { htmlLang, netTabText, searchPh };
      });
      return {
        ok: info.htmlLang === 'en-US' && /Network|Browser/i.test(info.netTabText) && /Search/i.test(info.searchPh),
        note: JSON.stringify(info),
      };
    });

    // 4. RTL layout mirroring verification
    await cdp.eval(() => {
      document.documentElement.dir = 'rtl';
    });
    await sleep(300);

    await captureAndVerify('04-settings-rtl', async () => {
      const info = await cdp.eval(() => {
        const dir = document.documentElement.dir;
        const overflowX = document.documentElement.scrollWidth > window.innerWidth + 2;
        return { dir, overflowX };
      });
      return {
        ok: info.dir === 'rtl' && !info.overflowX,
        note: JSON.stringify(info),
      };
    });

    // 5. Restore LTR + zh-CN and switch to dark theme via real theme API
    await cdp.eval(() => {
      document.documentElement.dir = 'ltr';
      const sel = document.getElementById('set-lang');
      if (sel) {
        sel.value = 'zh-CN';
        sel.dispatchEvent(new Event('change', { bubbles: true }));
      }
    });
    await sleep(350);
    await cdp.eval(async () => {
      if (typeof setAppThemeMode === 'function') {
        await setAppThemeMode('dark');
      } else if (typeof applyTheme === 'function') {
        applyTheme(true);
      } else {
        document.body.classList.add('dark');
      }
    });
    await cdp.waitFor(() => document.body.classList.contains('dark'), 5000);
    await sleep(300);

    await captureAndVerify('05-settings-dark', async () => {
      const isDark = await cdp.eval(() => document.body.classList.contains('dark'));
      return { ok: isDark, note: `isDark=${isDark}` };
    });
  } finally {
    if (cdp) cdp.close();
    try { child.kill('SIGTERM'); } catch {}
    await sleep(400);
    try { if (!child.killed) child.kill('SIGKILL'); } catch {}
    try { fs.rmSync(tmpUserData, { recursive: true, force: true }); } catch {}
  }

  const allPassed = results.length > 0 && results.every(r => r.passed);
  const report = {
    runId,
    timestamp: new Date().toISOString(),
    updateBaselines: UPDATE_BASELINES,
    maxDiffRatio: MAX_DIFF_RATIO,
    passed: allPassed,
    checkpoints: results,
  };
  fs.writeFileSync(path.join(runDir, 'report.json'), JSON.stringify(report, null, 2));

  const mdLines = [
    `# Panvo Visual Smoke Report (${runId})`,
    '',
    `- Mode: ${UPDATE_BASELINES ? 'update-baselines' : 'verify'}`,
    `- Max Diff Ratio: ${(MAX_DIFF_RATIO * 100).toFixed(2)}%`,
    `- Overall: **${allPassed ? 'PASSED' : 'FAILED'}**`,
    '',
    '| Checkpoint | Assertion | Pixel Diff | Status |',
    '| :--- | :--- | :--- | :--- |',
    ...results.map(r => `| ${r.name} | ${r.assertion.ok ? 'OK' : r.assertion.note} | ${r.diff.status} (${(r.diff.diffRatio * 100).toFixed(3)}%) | ${r.passed ? 'PASS' : 'FAIL'} |`),
    '',
  ];
  fs.writeFileSync(path.join(runDir, 'report.md'), mdLines.join('\n'));

  console.log(`\nReport archived at: ${path.relative(ROOT, runDir)}`);
  if (!allPassed) process.exit(1);
}

run().catch((err) => {
  console.error('[smoke-visual] Fatal error:', err);
  process.exit(1);
});

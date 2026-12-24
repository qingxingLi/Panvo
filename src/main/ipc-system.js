'use strict';
const { app, ipcMain, shell, screen, dialog, nativeTheme } = require('electron');
const path = require('path');
const fs = require('fs');
const os = require('os');
const dns = require('dns');
const { execFile } = require('child_process');
const logger = require('./logger');
const { formatDisplayVersion, parseGitHubRepo } = require('./updater');

function registerSystemIpc(ctx) {
  const ipCache = new Map();
  ipcMain.handle('host:ip', async (e, rawUrl) => {
    try {
      const u = new URL(String(rawUrl || ''));
      const host = u.hostname;
      if (!host) return null;
      if (/^(\d{1,3}\.){3}\d{1,3}$/.test(host) || host.includes(':')) {
        return { host, ip: host, family: host.includes(':') ? 6 : 4, protocol: u.protocol.replace(':', '').toUpperCase() };
      }
      const cached = ipCache.get(host);
      if (cached && Date.now() - cached.at < 5 * 60e3) {
        return { ...cached.data, protocol: u.protocol.replace(':', '').toUpperCase() };
      }
      const res = await Promise.race([
        dns.promises.lookup(host, { family: 0 }),
        new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), 3000)),
      ]);
      const data = { host, ip: res.address, family: res.family };
      if (ipCache.size >= 200) ipCache.delete(ipCache.keys().next().value);
      ipCache.set(host, { at: Date.now(), data });
      return { ...data, protocol: u.protocol.replace(':', '').toUpperCase() };
    } catch {
      return null;
    }
  });
  function readCurrentReleaseNotes(version, lang = 'zh-CN') {
    const isEn = String(lang || '').toLowerCase().startsWith('en');
    const files = isEn ? ['CHANGELOG.md', 'CHANGELOG.zh-CN.md'] : ['CHANGELOG.zh-CN.md', 'CHANGELOG.md'];
    const escaped = String(version || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const re = new RegExp(`(?:^|\\n)## \\[${escaped}\\][^\\n]*\\n([\\s\\S]*?)(?=\\n## \\[|$)`);
    for (const file of files) {
      try {
        const clPath = path.join(__dirname, '../../', file);
        if (!fs.existsSync(clPath)) continue;
        const raw = fs.readFileSync(clPath, 'utf8').replace(/\r\n?/g, '\n');
        const m = raw.match(re);
        if (m && m[1].trim()) return m[1].trim();
      } catch {}
    }
    return '';
  }
  let _cachedI18nBundle = null;
  function loadLocaleCatalogs() {
    if (_cachedI18nBundle) return _cachedI18nBundle;
    const localesDir = path.join(__dirname, '../locales');
    const catalogs = {};
    try {
      const files = fs.readdirSync(localesDir).filter(f => f.endsWith('.json'));
      for (const file of files) {
        const code = file.replace(/\.json$/i, '');
        try {
          catalogs[code] = JSON.parse(fs.readFileSync(path.join(localesDir, file), 'utf8'));
        } catch {}
      }
    } catch {}
    _cachedI18nBundle = catalogs;
    return catalogs;
  }
  function getSystemLocales() {
    const out = [];
    try {
      if (typeof app.getPreferredSystemLanguages === 'function') {
        const prefs = app.getPreferredSystemLanguages();
        if (Array.isArray(prefs)) out.push(...prefs);
      }
    } catch {}
    try {
      const loc = typeof app.getLocale === 'function' ? app.getLocale() : '';
      if (loc) out.push(loc);
    } catch {}
    const envLoc = String(process.env.LC_ALL || process.env.LANG || '').split('.')[0].replace('_', '-');
    if (envLoc) out.push(envLoc);
    return [...new Set(out.filter(Boolean))];
  }
  ipcMain.on('i18n:get-bundle-sync', (e) => {
    e.returnValue = {
      catalogs: loadLocaleCatalogs(),
      osLocales: getSystemLocales(),
    };
  });
  ipcMain.handle('app-info', () => {
    const version = app.getVersion() || ctx.pkgMeta.version || '1.0.0';
    const defaultRepo = parseGitHubRepo(ctx.pkgMeta.repository);
    const repo = ctx.appUpdater ? ctx.appUpdater.getEffectiveRepo() : (parseGitHubRepo(ctx.store?.settings?.updateRepo) || defaultRepo);
    const lang = ctx.store?.settings?.language || 'system';
    const osLocales = getSystemLocales();
    return {
      electron: process.versions.electron,
      chrome: process.versions.chrome,
      node: process.versions.node,
      version,
      displayVersion: formatDisplayVersion(version),
      platform: process.platform,
      arch: process.arch,
      osRelease: os.release(),
      osLocale: osLocales[0] || '',
      osLocales,
      defaultRepo,
      repo,
      currentReleaseNotes: readCurrentReleaseNotes(version, lang === 'system' ? (osLocales[0] || 'zh-CN') : lang),
    };
  });
  ipcMain.handle('app:check-update', async (e, opts) => {
    ctx.assertMainSender(e);
    if (!ctx.appUpdater) return { status: 'error', error: '更新服务尚未初始化' };
    return ctx.appUpdater.checkForUpdates({
      manual: opts?.manual !== false,
      repoOverride: typeof opts?.repo === 'string' ? opts.repo : '',
    });
  });
  ipcMain.handle('app:update-state', e => {
    ctx.assertMainSender(e);
    return ctx.appUpdater ? ctx.appUpdater.getState() : { status: 'idle' };
  });
  ipcMain.handle('app:skip-update', (e, ver) => {
    ctx.assertMainSender(e);
    if (ctx.store && ctx.store.settings) {
      ctx.store.settings.skippedUpdateVersion = String(ver || '').trim();
      ctx.saveStore();
    }
    return { ok: true, skipped: ctx.store?.settings?.skippedUpdateVersion || '' };
  });
  ipcMain.handle('app:open-external', async (e, rawUrl) => {
    ctx.assertMainSender(e);
    const u = String(rawUrl || '').trim();
    if (!/^https?:\/\//i.test(u)) return { ok: false, error: 'Invalid URL' };
    await shell.openExternal(u);
    return { ok: true };
  });
  ipcMain.handle('app:relaunch', (e) => {
    ctx.assertMainSender(e);
    try { ctx.saveStore?.(); } catch {}
    app.relaunch();
    app.exit(0);
    return { ok: true };
  });
  ipcMain.handle('sys:log-stats', e => {
    ctx.assertMainSender(e);
    return logger.getLogStats();
  });
  ipcMain.handle('sys:export-logs', async e => {
    ctx.assertMainSender(e);
    const version = app.getVersion() || ctx.pkgMeta.version || '1.0.0';
    return logger.exportDiagnosticsToFile({
      dialog,
      win: ctx.win,
      app,
      appInfo: {
        name: 'Panvo',
        version,
        displayVersion: formatDisplayVersion(version),
        electron: process.versions.electron,
        chrome: process.versions.chrome,
      },
      settings: ctx.store?.settings || {},
      runtime: {
        openWindowCount: ctx.wins.size,
        extensionCount: Array.isArray(ctx.store?.chromeExtensions) ? ctx.store.chromeExtensions.length : 0,
        bookmarkCount: Array.isArray(ctx.store?.bookmarks) ? ctx.store.bookmarks.length : 0,
        updateState: ctx.appUpdater ? ctx.appUpdater.getState() : null,
      },
    });
  });
  ipcMain.handle('sys:open-logs-dir', async e => {
    ctx.assertMainSender(e);
    const dir = logger.getLogDir();
    if (!dir) return { ok: false };
    await shell.openPath(dir);
    return { ok: true, dir };
  });
  ipcMain.handle('sys:clear-logs', e => {
    ctx.assertMainSender(e);
    return logger.clearLogs();
  });
  ipcMain.on('sys:renderer-error', (e, payload) => {
    try { ctx.assertMainSender(e); } catch { return; }
    logger.recordRendererError(payload);
  });
  ipcMain.on('app:win', (e, act) => {
    if (!ctx.win || ctx.win.isDestroyed()) return;
    if (act === 'close') ctx.win.close();
    else if (act === 'min') ctx.win.minimize();
    else if (act === 'max') ctx.win.isMaximized() ? ctx.win.unmaximize() : ctx.win.maximize();
  });
  ipcMain.on('app:hard-reload', () => {
    if (!ctx.win || ctx.win.isDestroyed()) return;
    ctx.closePopView();
    ctx.closeFindView();
    ctx.htmlFsId = null;
    ctx.viewsHidden = false;
    for (const id of [...ctx.wins.keys()]) ctx.closeWin(id);
    ctx.win.webContents.reloadIgnoringCache();
  });
  let resizeLocked = false, unlockTimer = null;
  ipcMain.on('app:lock-resize', (e, locked) => {
    if (!ctx.win || ctx.win.isDestroyed()) return;
    clearTimeout(unlockTimer);
    if (locked) {
      resizeLocked = true;
      ctx.win.setMaximizable(false);
      ctx.win.setResizable(false);
    } else {
      unlockTimer = setTimeout(() => {
        if (!ctx.win || ctx.win.isDestroyed()) return;
        resizeLocked = false;
        ctx.win.setMaximizable(true);
        ctx.win.setResizable(true);
      }, 350);
    }
  });
  let appDragState = null;
  ipcMain.on('app:drag', (e, phase) => {
    if (!ctx.win || ctx.win.isDestroyed()) return;
    if (phase === 'start') {
      const p = screen.getCursorScreenPoint();
      const b = ctx.win.getBounds();
      appDragState = { px: p.x, py: p.y, wx: b.x, wy: b.y, w: b.width, h: b.height };
    } else if (phase === 'move' && appDragState) {
      const p = screen.getCursorScreenPoint();
      const nx = Math.round(appDragState.wx + (p.x - appDragState.px));
      const ny = Math.round(appDragState.wy + (p.y - appDragState.py));
      if (process.platform === 'win32') {
        ctx.win.setBounds({ x: nx, y: ny, width: appDragState.w, height: appDragState.h }, false);
      } else {
        ctx.win.setPosition(nx, ny, false);
      }
    } else if (phase === 'end') {
      appDragState = null;
    }
  });

  let prevCpu = null, battCache = { at: 0, pct: null, charging: false };
  function readCpuPct() {
    const cpus = os.cpus();
    let idle = 0, total = 0;
    for (const c of cpus) {
      idle += c.times.idle;
      total += c.times.user + c.times.nice + c.times.sys + c.times.idle + c.times.irq;
    }
    if (!prevCpu) { prevCpu = { idle, total }; return 12; }
    const dIdle = idle - prevCpu.idle, dTot = total - prevCpu.total;
    prevCpu = { idle, total };
    if (dTot <= 0) return 0;
    return Math.max(0, Math.min(100, Math.round((1 - dIdle / dTot) * 100)));
  }
  let _battPending = null;
  function readBattery() {
    if (process.platform !== 'darwin' && process.platform !== 'win32') return Promise.resolve({ pct: null, charging: false });
    if (Date.now() - battCache.at < 60e3) return Promise.resolve({ pct: battCache.pct, charging: battCache.charging });
    if (_battPending) return _battPending;
    if (process.platform === 'win32') {
      _battPending = new Promise(resolve => {
        execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', 'Get-CimInstance Win32_Battery | Select-Object -First 1 EstimatedChargeRemaining,BatteryStatus | ConvertTo-Json -Compress'], { timeout: 2500, windowsHide: true }, (err, out) => {
          _battPending = null;
          if (err || !String(out || '').trim()) {
            battCache = { at: Date.now(), pct: err ? battCache.pct : null, charging: err ? battCache.charging : false };
            resolve({ pct: battCache.pct, charging: battCache.charging });
            return;
          }
          try {
            const raw = JSON.parse(String(out).trim());
            const item = Array.isArray(raw) ? raw[0] : raw;
            const pct = Number.isFinite(Number(item?.EstimatedChargeRemaining)) ? Math.min(100, Math.max(0, Number(item.EstimatedChargeRemaining))) : null;
            const st = Number(item?.BatteryStatus);
            const charging = [2, 6, 7, 8, 9].includes(st);
            battCache = { at: Date.now(), pct, charging };
            resolve({ pct, charging });
          } catch {
            battCache.at = Date.now();
            resolve({ pct: battCache.pct, charging: battCache.charging });
          }
        });
      });
      return _battPending;
    }
    _battPending = new Promise(resolve => {
      execFile('pmset', ['-g', 'batt'], { timeout: 1500 }, (err, out) => {
        _battPending = null;
        if (err) { battCache.at = Date.now(); resolve({ pct: battCache.pct, charging: battCache.charging }); return; }
        const s = String(out || '');
        const m = s.match(/(\d{1,3})%/);
        const pct = m ? Math.min(100, +m[1]) : null;
        const charging = /charging|AC Power/i.test(s) && !/discharging/i.test(s);
        battCache = { at: Date.now(), pct, charging };
        resolve({ pct, charging });
      });
    });
    return _battPending;
  }
  let memCache = { at: 0, used: null, cached: 0 };
  let _memPending = null;
  function readMacMemoryStats(totalMem) {
    if (process.platform !== 'darwin') return Promise.resolve({ used: Math.max(0, totalMem - os.freemem()), cached: 0 });
    if (memCache.used !== null && Date.now() - memCache.at < 10e3) return Promise.resolve({ used: memCache.used, cached: memCache.cached });
    if (_memPending) return _memPending;
    _memPending = new Promise(resolve => {
      execFile('/usr/bin/vm_stat', [], { timeout: 1500 }, (err, out) => {
        _memPending = null;
        if (err) { resolve({ used: Math.max(0, totalMem - os.freemem()), cached: 0 }); return; }
        const s = String(out || '');
        const psM = s.match(/page size of\s+(\d+)\s+bytes/i);
        const pageSize = psM ? parseInt(psM[1], 10) : 16384;
        const grab = (label) => {
          const m = s.match(new RegExp(`${label}:\\s+(\\d+)`, 'i'));
          return m ? parseInt(m[1], 10) : 0;
        };
        const anon = grab('Anonymous pages');
        const purgeable = grab('Pages purgeable');
        const wired = grab('Pages wired down');
        const compressed = grab('Pages occupied by compressor');
        const fileBacked = grab('File-backed pages');
        const used = Math.min(totalMem, (Math.max(0, anon - purgeable) + wired + compressed) * pageSize);
        const cached = (fileBacked + purgeable) * pageSize;
        if (used > 0) {
          memCache = { at: Date.now(), used, cached };
          resolve({ used, cached });
        } else {
          resolve({ used: Math.max(0, totalMem - os.freemem()), cached: 0 });
        }
      });
    });
    return _memPending;
  }
  let diskCache = { at: 0, pct: 0, usedGB: 0, totalGB: 0, freeGB: 0 };
  let _diskPending = null;
  function readDiskStats() {
    if (Date.now() - diskCache.at < 60e3 && diskCache.totalGB > 0) return Promise.resolve(diskCache);
    if (typeof fs.statfsSync === 'function') {
      try {
        const target = process.platform === 'win32' ? ((process.env.SystemDrive || 'C:') + '\\') : '/';
        const st = fs.statfsSync(target);
        const totalBytes = Number(st.blocks) * Number(st.bsize);
        const availBytes = Number(st.bavail) * Number(st.bsize);
        if (totalBytes > 0) {
          const usedBytes = Math.max(0, totalBytes - availBytes);
          diskCache = {
            at: Date.now(),
            pct: Math.round((usedBytes / totalBytes) * 100),
            usedGB: Math.round(usedBytes / 1073741824),
            totalGB: Math.round(totalBytes / 1073741824),
            freeGB: Math.round(availBytes / 1073741824),
          };
          return Promise.resolve(diskCache);
        }
      } catch {}
    }
    if (process.platform === 'win32') return Promise.resolve(diskCache);
    if (_diskPending) return _diskPending;
    _diskPending = new Promise(resolve => {
      execFile('/bin/df', ['-k', '/'], { timeout: 1500 }, (err, out) => {
        _diskPending = null;
        if (err) { resolve(diskCache); return; }
        const lines = String(out || '').trim().split('\n');
        const cols = (lines[lines.length - 1] || '').trim().split(/\s+/);
        const totalKB = parseInt(cols[1], 10) || 0;
        const availKB = parseInt(cols[3], 10) || 0;
        if (totalKB > 0) {
          const usedKB = Math.max(0, totalKB - availKB);
          diskCache = {
            at: Date.now(),
            pct: Math.round((usedKB / totalKB) * 100),
            usedGB: Math.round(usedKB / 1048576),
            totalGB: Math.round(totalKB / 1048576),
            freeGB: Math.round(availKB / 1048576),
          };
        }
        resolve(diskCache);
      });
    });
    return _diskPending;
  }
  let prevNet = null, netCache = { at: 0, rxKB: 0, txKB: 0 };
  let _netPending = null;
  function readNetStats() {
    if (process.platform !== 'darwin' && process.platform !== 'win32') return Promise.resolve(netCache);
    if (Date.now() - netCache.at < 8000) return Promise.resolve(netCache);
    if (_netPending) return _netPending;
    if (process.platform === 'win32') {
      _netPending = new Promise(resolve => {
        execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', '(Get-NetAdapterStatistics | Measure-Object -Property ReceivedBytes,SentBytes -Sum) | Select-Object Property,Sum | ConvertTo-Json -Compress'], { timeout: 2500, windowsHide: true }, (err, out) => {
          _netPending = null;
          if (err || !String(out || '').trim()) { netCache.at = Date.now(); resolve(netCache); return; }
          try {
            const parsed = JSON.parse(String(out).trim());
            const list = Array.isArray(parsed) ? parsed : [parsed];
            let rx = 0, tx = 0;
            for (const row of list) {
              if (row?.Property === 'ReceivedBytes') rx = Number(row.Sum) || 0;
              if (row?.Property === 'SentBytes') tx = Number(row.Sum) || 0;
            }
            const now = Date.now();
            if (prevNet && now > prevNet.at) {
              const dt = (now - prevNet.at) / 1000;
              netCache = {
                at: now,
                rxKB: Math.max(0, Math.round((rx - prevNet.rx) / 1024 / dt)),
                txKB: Math.max(0, Math.round((tx - prevNet.tx) / 1024 / dt)),
              };
            } else {
              netCache = { at: now, rxKB: 0, txKB: 0 };
            }
            prevNet = { at: now, rx, tx };
            resolve(netCache);
          } catch { netCache.at = Date.now(); resolve(netCache); }
        });
      });
      return _netPending;
    }
    _netPending = new Promise(resolve => {
      execFile('/usr/sbin/netstat', ['-ibn'], { timeout: 1500 }, (err, out) => {
        _netPending = null;
        if (err) { netCache.at = Date.now(); resolve(netCache); return; }
        let rx = 0, tx = 0;
        for (const line of String(out || '').split('\n')) {
          if (!/^en\d+\s/.test(line) || !line.includes('<Link#')) continue;
          const c = line.trim().split(/\s+/);
          const ib = parseInt(c[6], 10), ob = parseInt(c[9], 10);
          if (Number.isFinite(ib)) rx += ib;
          if (Number.isFinite(ob)) tx += ob;
        }
        const now = Date.now();
        if (prevNet && now > prevNet.at) {
          const dt = (now - prevNet.at) / 1000;
          netCache = {
            at: now,
            rxKB: Math.max(0, Math.round((rx - prevNet.rx) / 1024 / dt)),
            txKB: Math.max(0, Math.round((tx - prevNet.tx) / 1024 / dt)),
          };
        } else {
          netCache = { at: now, rxKB: 0, txKB: 0 };
        }
        prevNet = { at: now, rx, tx };
        resolve(netCache);
      });
    });
    return _netPending;
  }
  function getLocalIp() {
    const ifaces = os.networkInterfaces();
    for (const name of Object.keys(ifaces)) {
      for (const ni of ifaces[name] || []) {
        if (ni.family === 'IPv4' && !ni.internal) return ni.address;
      }
    }
    return '127.0.0.1';
  }
  ipcMain.handle('sys:stats', async () => {
    const cpu = readCpuPct();
    const totalMem = os.totalmem();
    const [mem, batt, disk, net] = await Promise.all([
      readMacMemoryStats(totalMem),
      readBattery(),
      readDiskStats(),
      readNetStats(),
    ]);
    const memPct = Math.round((mem.used / Math.max(1, totalMem)) * 100);
    const cpus = os.cpus();
    const rawModel = (cpus[0]?.model || '').replace(/\s+/g, ' ').trim();
    const chip = rawModel.replace(/\(R\)|\(TM\)|CPU.*/gi, '').trim().slice(0, 18) || process.arch;
    const loads = os.loadavg().map(v => +v.toFixed(1));
    return {
      cpu,
      chip,
      load1: loads[0],
      load5: loads[1],
      load15: loads[2],
      memPct,
      memUsedGB: +(mem.used / 1073741824).toFixed(1),
      memCachedGB: +(mem.cached / 1073741824).toFixed(1),
      memTotalGB: Math.round(totalMem / 1073741824),
      diskPct: disk.pct,
      diskUsedGB: disk.usedGB,
      diskTotalGB: disk.totalGB,
      diskFreeGB: disk.freeGB,
      netRxKB: net.rxKB,
      netTxKB: net.txKB,
      localIp: getLocalIp(),
      battPct: batt.pct,
      charging: batt.charging,
      uptimeMin: Math.floor(os.uptime() / 60),
      cores: cpus.length,
      arch: process.arch,
    };
  });
}

module.exports = { registerSystemIpc };

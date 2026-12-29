'use strict';
const { app, ipcMain, session, shell, clipboard, dialog, nativeTheme, net, safeStorage, systemPreferences } = require('electron');
const path = require('path');
const fs = require('fs');
const os = require('os');
const { execFile } = require('child_process');
const { rootDomainOf } = require('../shared/site-key');
const { decodeHtmlEntities, escapeHtmlAttr, parseNetscapeBookmarksHtml } = require('./bookmarks-io');
const { extractMetaFromHtml } = require('../shared/site-classifier');

const SRC_DIR = path.join(__dirname, '..');

function registerSettingsIpc(ctx, { fetchBuf }) {
  ipcMain.handle('clipboard:read-text', (e) => {
    ctx.assertMainSender(e);
    try { return (clipboard.readText() || '').trim(); } catch { return ''; }
  });
  ipcMain.handle('privacy:auth-system', async (e, reason) => {
    ctx.assertMainSender(e);
    if (process.platform !== 'darwin') return { ok: false, unsupported: true, error: '当前系统不支持本机生物识别验证' };
    try {
      if (systemPreferences.canPromptTouchID && systemPreferences.canPromptTouchID()) {
        await systemPreferences.promptTouchID(reason || '验证机主身份以重置隐私空间密码');
        return { ok: true, method: 'touchid' };
      }
    } catch (err) {
      const msg = String(err?.message || '');
      if (/cancel/i.test(msg)) return { ok: false, canceled: true };
    }
    return new Promise(resolve => {
      execFile('/usr/bin/osascript', ['-e', 'do shell script "true" with administrator privileges with prompt "Panvo 需要验证您的 macOS 系统密码以重置隐私空间密码。"'], (err) => {
        if (!err) resolve({ ok: true, method: 'password' });
        else resolve({ ok: false, canceled: /cancel|-128/i.test(String(err.message || '')), error: '身份验证未通过' });
      });
    });
  });
  const MAC_PRIVACY_PANES = {
    localNetwork: 'x-apple.systempreferences:com.apple.preference.security?Privacy_LocalNetwork',
    networkProxy: 'x-apple.systempreferences:com.apple.Network-Settings.extension',
    calendar: 'x-apple.systempreferences:com.apple.preference.security?Privacy_Calendars',
    camera: 'x-apple.systempreferences:com.apple.preference.security?Privacy_Camera',
    microphone: 'x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone',
    screen: 'x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture',
    files: 'x-apple.systempreferences:com.apple.preference.security?Privacy_FilesAndFolders',
    notifications: 'x-apple.systempreferences:com.apple.Notifications-Settings.extension',
    accessibility: 'x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility',
  };
  const WIN_PRIVACY_PANES = {
    localNetwork: 'ms-settings:network',
    networkProxy: 'ms-settings:network-proxy',
    calendar: 'ms-settings:privacy-calendar',
    camera: 'ms-settings:privacy-webcam',
    microphone: 'ms-settings:privacy-microphone',
    files: 'ms-settings:privacy-broadfilesystemaccess',
    notifications: 'ms-settings:notifications',
  };
  function probeLocalNetworkPerm() {
    return new Promise(resolve => {
      if (process.platform !== 'darwin') return resolve('unsupported');
      let gw = '';
      try {
        const ifaces = os.networkInterfaces();
        for (const list of Object.values(ifaces)) {
          for (const it of list || []) {
            if (it.family === 'IPv4' && !it.internal && /^(192\.168\.|10\.|172\.(1[6-9]|2\d|3[01])\.)/.test(it.address)) {
              const p = it.address.split('.');
              gw = `${p[0]}.${p[1]}.${p[2]}.1`;
              break;
            }
          }
          if (gw) break;
        }
      } catch {}
      if (!gw) return resolve('system');
      const netMod = require('net');
      const sock = new netMod.Socket();
      let done = false;
      const fin = st => { if (done) return; done = true; try { sock.destroy(); } catch {} resolve(st); };
      sock.setTimeout(650);
      sock.once('connect', () => fin('granted'));
      sock.once('timeout', () => fin('granted'));
      sock.once('error', err => {
        const c = err?.code || '';
        if (c === 'EHOSTUNREACH' || c === 'ENETUNREACH' || c === 'EPERM' || c === 'EACCES') fin('denied');
        else fin('granted'); // ECONNREFUSED 说明内核已放行局域网通信，只是目标 80 端口未监听
      });
      try { sock.connect(80, gw); } catch { fin('system'); }
    });
  }
  function probeCalendarPerm() {
    return new Promise(resolve => {
      if (process.platform !== 'darwin') return resolve('unsupported');
      if (ctx.getCalCache?.()?.data?.ok) return resolve('granted');
      execFile('/usr/bin/osascript', ['-l', 'JavaScript', '-e', "ObjC.import('EventKit'); String($.EKEventStore.authorizationStatusForEntityType(0));"], { timeout: 1500 }, (err, out) => {
        if (err) return resolve('system');
        const code = parseInt(String(out || '').trim(), 10);
        if (code === 3 || code === 4) resolve('granted');
        else if (code === 1 || code === 2) resolve('denied');
        else if (code === 0) resolve('not-determined');
        else resolve('system');
      });
    });
  }
  ipcMain.handle('sys:perms:status', async () => {
    if (process.platform === 'win32') {
      return {
        platform: process.platform,
        camera: 'system',
        microphone: 'system',
        screen: 'unsupported',
        touchId: 'unsupported',
        localNetwork: 'system',
        calendar: 'system',
        notifications: 'system',
        files: 'system',
        accessibility: 'unsupported',
      };
    }
    const media = k => {
      if (!ctx.isMac || !systemPreferences.getMediaAccessStatus) return 'unsupported';
      try { return systemPreferences.getMediaAccessStatus(k) || 'not-determined'; } catch { return 'unknown'; }
    };
    let touchId = 'unsupported';
    if (ctx.isMac && systemPreferences.canPromptTouchID) {
      try { touchId = systemPreferences.canPromptTouchID() ? 'available' : 'unavailable'; } catch { touchId = 'unavailable'; }
    }
    const [localNetwork, calendar] = await Promise.all([probeLocalNetworkPerm(), probeCalendarPerm()]);
    return {
      platform: process.platform,
      camera: media('camera'),
      microphone: media('microphone'),
      screen: media('screen'),
      touchId,
      localNetwork,
      calendar,
      notifications: ctx.isMac ? 'system' : 'unsupported',
      files: ctx.isMac ? 'system' : 'unsupported',
      accessibility: ctx.isMac && ctx.macDragGuard?.checkAccessibility ? (ctx.macDragGuard.checkAccessibility(false) ? 'granted' : 'denied') : 'unsupported',
    };
  });
  ipcMain.handle('sys:perms:request', async (e, kind) => {
    if (process.platform === 'win32') {
      const uri = WIN_PRIVACY_PANES[kind];
      if (uri) {
        await shell.openExternal(uri).catch(() => {});
        return { ok: true, opened: true };
      }
      return { ok: false, unsupported: true };
    }
    if (!ctx.isMac) return { ok: false, unsupported: true };
    if (kind === 'camera' || kind === 'microphone') {
      const cur = systemPreferences.getMediaAccessStatus?.(kind);
      if (cur === 'not-determined' && systemPreferences.askForMediaAccess) {
        try {
          const granted = await systemPreferences.askForMediaAccess(kind);
          return { ok: true, status: granted ? 'granted' : 'denied' };
        } catch {}
      }
      await shell.openExternal(MAC_PRIVACY_PANES[kind]).catch(() => {});
      return { ok: true, opened: true, status: systemPreferences.getMediaAccessStatus?.(kind) || 'unknown' };
    }
    if (kind === 'touchId') {
      if (systemPreferences.canPromptTouchID?.()) {
        try {
          await systemPreferences.promptTouchID('验证 Panvo 的 Touch ID 系统认证');
          return { ok: true, status: 'verified' };
        } catch (err) {
          return { ok: false, canceled: /cancel/i.test(String(err?.message || '')) };
        }
      }
      return { ok: false, status: 'unavailable' };
    }
    const uri = MAC_PRIVACY_PANES[kind];
    if (uri) {
      await shell.openExternal(uri).catch(() => {});
      return { ok: true, opened: true };
    }
    return { ok: false };
  });
  ipcMain.handle('sys:open-data-dir', async (e) => {
    ctx.assertMainSender(e);
    try { await shell.openPath(app.getPath('userData')); return { ok: true, path: app.getPath('userData') }; }
    catch (err) { return { ok: false, error: String(err?.message || err) }; }
  });
  ipcMain.handle('sys:clear-cache', async (e) => {
    ctx.assertMainSender(e);
    try { await session.fromPartition(ctx.PARTITION).clearCache(); return { ok: true }; }
    catch (e) { return { ok: false, error: String(e?.message || e) }; }
  });
  async function dirSizeBytes(dir, maxDepth = 3) {
    let total = 0;
    try {
      const entries = await fs.promises.readdir(dir, { withFileTypes: true });
      const jobs = entries.map(async ent => {
        const full = path.join(dir, ent.name);
        try {
          if (ent.isFile()) return (await fs.promises.stat(full)).size;
          if (ent.isDirectory() && maxDepth > 0) return await dirSizeBytes(full, maxDepth - 1);
        } catch {}
        return 0;
      });
      const sizes = await Promise.all(jobs);
      for (const s of sizes) total += s;
    } catch {}
    return total;
  }
  ipcMain.handle('sys:site-data:list', async () => {
    const ses = session.fromPartition(ctx.PARTITION);
    const partDir = path.join(app.getPath('userData'), 'Partitions', 'main');
    const [cacheBytes, lsBytes, idbBytes, swBytes, cookies] = await Promise.all([
      dirSizeBytes(path.join(partDir, 'Cache'), 2),
      dirSizeBytes(path.join(partDir, 'Local Storage'), 2),
      dirSizeBytes(path.join(partDir, 'IndexedDB'), 2),
      dirSizeBytes(path.join(partDir, 'Service Worker'), 2),
      ses.cookies.get({}).catch(() => []),
    ]);
    const storageBytes = lsBytes + idbBytes + swBytes;
    const byHost = new Map();
    for (const c of cookies) {
      const raw = String(c.domain || '').replace(/^\./, '').toLowerCase();
      if (!raw) continue;
      const key = rootDomainOf('https://' + raw) || raw;
      if (!byHost.has(key)) byHost.set(key, { domain: key, cookies: 0, bytes: 0 });
      const g = byHost.get(key);
      g.cookies += 1;
      g.bytes += (c.name?.length || 0) + (c.value?.length || 0) + 64;
    }
    const sites = [...byHost.values()].sort((a, b) => b.bytes - a.bytes || b.cookies - a.cookies).slice(0, 80);
    return { totalCookies: cookies.length, cacheBytes, storageBytes, sites };
  });
  ipcMain.handle('sys:site-data:clear', async (e, opts = {}) => {
    ctx.assertMainSender(e);
    const ses = session.fromPartition(ctx.PARTITION);
    try {
      if (opts.domain) {
        const dom = String(opts.domain).toLowerCase();
        const cookies = await ses.cookies.get({}).catch(() => []);
        for (const c of cookies) {
          const cd = String(c.domain || '').replace(/^\./, '').toLowerCase();
          if (cd === dom || cd.endsWith('.' + dom)) {
            const scheme = c.secure ? 'https' : 'http';
            await ses.cookies.remove(`${scheme}://${cd}${c.path || '/'}`, c.name).catch(() => {});
          }
        }
        await ses.clearStorageData({ origin: 'https://' + dom }).catch(() => {});
        await ses.clearStorageData({ origin: 'http://' + dom }).catch(() => {});
        return { ok: true };
      }
      if (opts.cache) await ses.clearCache().catch(() => {});
      const storages = [];
      if (opts.cookies) storages.push('cookies');
      if (opts.storage) storages.push('localstorage', 'indexdb', 'websql', 'serviceworkers', 'cachestorage');
      if (storages.length) await ses.clearStorageData({ storages }).catch(() => {});
      if (opts.history) { ctx.store.history = []; ctx.saveStore(); }
      return { ok: true };
    } catch (err) {
      return { ok: false, error: String(err?.message || err) };
    }
  });
  ipcMain.handle('sys:pick-download-dir', async () => {
    const r = await dialog.showOpenDialog(ctx.win, { title: '选择默认下载保存目录', properties: ['openDirectory', 'createDirectory'] });
    if (r.canceled || !r.filePaths[0]) return { ok: false, canceled: true };
    ctx.store.settings.downloadDir = r.filePaths[0];
    ctx.saveStore();
    return { ok: true, dir: r.filePaths[0] };
  });
  ipcMain.handle('sys:open-download-dir', async () => {
    const dir = (ctx.store.settings.downloadDir && fs.existsSync(ctx.store.settings.downloadDir)) ? ctx.store.settings.downloadDir : app.getPath('downloads');
    await shell.openPath(dir).catch(() => {});
    return { ok: true, dir };
  });
  ipcMain.handle('pwd:list', (e) => { ctx.assertMainSender(e); return ctx.publicPwdMetaList(); });
  ipcMain.handle('pwd:reveal', async (e, id) => {
    ctx.assertMainSender(e);
    const hit = (ctx.store?.passwords || []).find(x => x && x.id === id);
    if (!hit) return { ok: false, error: '未找到该密码记录' };
    if (ctx.isMac && systemPreferences?.canPromptTouchID?.()) {
      try {
        await systemPreferences.promptTouchID('查看或复制已保存的网站密码');
      } catch {
        return { ok: false, canceled: true };
      }
    }
    return { ok: true, password: ctx.decPwd(hit) };
  });
  ipcMain.handle('pwd:save', (e, item) => { ctx.assertMainSender(e); return ctx.upsertPassword(item || {}); });
  ipcMain.handle('pwd:keychain-find', async (e, host) => { ctx.assertMainSender(e); return ctx.findInMacKeychain(host); });
  ipcMain.handle('pwd:delete', (e, id) => {
    ctx.assertMainSender(e);
    const target = (ctx.store.passwords || []).find(x => x.id === id);
    if (target && target.keychain) ctx.deleteMacKeychain(target.host, target.username);
    ctx.store.passwords = (ctx.store.passwords || []).filter(x => x.id !== id);
    ctx.saveStore();
    return { ok: true, list: ctx.publicPwdMetaList() };
  });
  ipcMain.handle('sys:default-browser:status', () => ({
    isDefault: app.isDefaultProtocolClient('http') || app.isDefaultProtocolClient('https'),
  }));
  ipcMain.handle('sys:default-browser:set', async () => {
    try {
      const a = app.setAsDefaultProtocolClient('http');
      const b = app.setAsDefaultProtocolClient('https');
      const isDefault = app.isDefaultProtocolClient('http') || app.isDefaultProtocolClient('https');
      if (process.platform === 'win32' && !isDefault) {
        await shell.openExternal('ms-settings:defaultapps').catch(() => {});
        return { ok: true, openedSettings: true, isDefault: false };
      }
      return { ok: a || b, isDefault };
    } catch (err) {
      return { ok: false, error: String(err?.message || err) };
    }
  });
  ipcMain.handle('sys:drain-external-urls', () => {
    ctx.rendererExternalUrlReady = true;
    const list = ctx.pendingExternalUrls.slice();
    ctx.pendingExternalUrls = [];
    return list;
  });
  ipcMain.handle('site:pref:delete', (e, siteKey) => {
    if (siteKey && ctx.store?.sitePrefs?.[siteKey]) {
      delete ctx.store.sitePrefs[siteKey];
      ctx.saveStore();
    }
    return ctx.store.sitePrefs || {};
  });
  ipcMain.handle('site:pref:clear-all', () => {
    ctx.store.sitePrefs = {};
    ctx.saveStore();
    return {};
  });
  // Bookmark HTML helpers imported from ./main/bookmarks-io
  ipcMain.handle('bookmarks:import-html', async () => {
    try {
      const r = await dialog.showOpenDialog(ctx.win, {
        title: '导入 HTML 书签',
        properties: ['openFile'],
        filters: [{ name: 'HTML 书签文件', extensions: ['html', 'htm'] }],
      });
      if (r.canceled || !r.filePaths?.length) return { ok: false, canceled: true };
      const fp = r.filePaths[0];
      const html = fs.readFileSync(fp, 'utf8');
      const parsed = parseNetscapeBookmarksHtml(html);
      return { ok: true, items: parsed.items, folders: parsed.folders, fileName: path.basename(fp) };
    } catch (err) {
      return { ok: false, error: err.message };
    }
  });
  ipcMain.handle('bookmarks:export-html', async (e, payload) => {
    try {
      const d = new Date();
      const stamp = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;
      const r = await dialog.showSaveDialog(ctx.win, {
        title: '导出为 HTML 书签',
        defaultPath: `Panvo-Bookmarks-${stamp}.html`,
        filters: [{ name: 'HTML 书签文件', extensions: ['html'] }],
      });
      if (r.canceled || !r.filePath) return { ok: false, canceled: true };
      const nowSec = Math.floor(Date.now() / 1000);
      const groups = Array.isArray(payload?.groups) ? payload.groups : [];
      let count = 0;
      const lines = [
        '<!DOCTYPE NETSCAPE-Bookmark-file-1>',
        '<!-- This is an automatically generated file by Panvo. -->',
        '<META HTTP-EQUIV="Content-Type" CONTENT="text/html; charset=UTF-8">',
        '<TITLE>Panvo Bookmarks</TITLE>',
        '<H1>Panvo 书签</H1>',
        '<DL><p>',
      ];
      for (const g of groups) {
        const list = Array.isArray(g.items) ? g.items : [];
        if (!list.length) continue;
        lines.push(`    <DT><H3 ADD_DATE="${nowSec}" LAST_MODIFIED="${nowSec}">${escapeHtmlAttr(g.name || '其他')}</H3>`);
        lines.push('    <DL><p>');
        for (const it of list) {
          if (!it || !it.url) continue;
          count++;
          lines.push(`        <DT><A HREF="${escapeHtmlAttr(it.url)}" ADD_DATE="${nowSec}">${escapeHtmlAttr(it.title || it.url)}</A>`);
        }
        lines.push('    </DL><p>');
      }
      lines.push('</DL><p>');
      fs.writeFileSync(r.filePath, lines.join('\n') + '\n', 'utf8');
      return { ok: true, filePath: r.filePath, count };
    } catch (err) {
      return { ok: false, error: err.message };
    }
  });
  ipcMain.handle('theme:get', () => ({ mode: nativeTheme.themeSource, dark: nativeTheme.shouldUseDarkColors }));


  ipcMain.handle('store:get', (e) => { ctx.assertMainSender(e); return { ...ctx.store, passwords: [] }; });

  const STORE_SET_WHITELIST = new Set([
    'bookmarks', 'dockPins', 'trash', 'widgets', 'todos', 'gridLayout',
    'desktopFolders', 'workspaceGroups', 'searchHistory', 'profiles',
    'history', 'lastSessionWindows', 'notifySites',
  ]);
  ipcMain.handle('store:set', (e, patch) => {
    ctx.assertMainSender(e);
    const prevGext = { ...ctx.DEFAULT_SITE_PREF.extensions, ...(ctx.store?.settings?.globalExtDefaults || {}) };
    const prevSettings = ctx.store.settings || {};
    if (patch && typeof patch === 'object') {
      const { settings: patchSettings, ...restPatch } = patch;
      for (const [k, v] of Object.entries(restPatch)) {
        if (STORE_SET_WHITELIST.has(k)) ctx.store[k] = v;
      }
      if (patchSettings && typeof patchSettings === 'object') {
        const { mcp: _ignoreMcp, ...safeSettings } = patchSettings;
        ctx.store.settings = Object.assign({}, prevSettings, safeSettings);
        if (!('storeFeedUrl' in safeSettings) && prevSettings.storeFeedUrl) {
          ctx.store.settings.storeFeedUrl = prevSettings.storeFeedUrl;
        }
        if (prevSettings.mcp) ctx.store.settings.mcp = prevSettings.mcp;
      }
    }
    const nextGext = { ...ctx.DEFAULT_SITE_PREF.extensions, ...(ctx.store?.settings?.globalExtDefaults || {}) };
    const changedExtKeys = Object.keys(nextGext).filter(k => !!prevGext[k] !== !!nextGext[k]);
    if (changedExtKeys.length) {
      for (const p of Object.values(ctx.store.sitePrefs || {})) {
        if (p && p.extensions) {
          for (const k of changedExtKeys) delete p.extensions[k];
        }
      }
    }
    ctx.saveStore();
    if (patch && patch.settings && patch.settings.theme) { ctx.applyNativeTheme(); ctx.syncAgentUiPrefs?.(); }
    if (patch && patch.settings && ('smartProxy' in patch.settings || 'customProxy' in patch.settings)) ctx.applyProxyRules();
    if (patch && patch.settings && ('secureDnsMode' in patch.settings || 'secureDnsCustomUrl' in patch.settings)) ctx.applySecureDns?.();
    if (patch && patch.settings && 'shortcuts' in patch.settings) ctx.buildMenu();
    if (patch && patch.settings && ('fontSize' in patch.settings || 'fontFamily' in patch.settings)) ctx.broadcastWebTypography();
    if (patch && patch.settings && 'language' in patch.settings) { ctx.applyWebLanguage(); ctx.buildMenu(); ctx.rebuildWinTrayMenu?.(); ctx.syncMuseLanguage?.(); ctx.syncAgentUiPrefs?.(); }
    if (patch && patch.settings && 'winCloseAction' in patch.settings) ctx.rebuildWinTrayMenu?.();
    if (patch && patch.settings && 'macThreeFingerSwipe' in patch.settings) {
      try { ctx.macDragGuard?.setMtSwipeState?.(!!ctx.win?.isFocused?.(), (ctx.store.settings.macThreeFingerSwipe || 'switch-window') !== 'off'); } catch {}
    }
    if (patch && ((patch.settings && 'notifications' in patch.settings) || 'notifySites' in patch)) ctx.broadcastBadges(true);
    if (changedExtKeys.length) {
      for (const t of ctx.wins.values()) ctx.applySiteExtensions(t);
      ctx.sendState();
    }
    return { ...ctx.store, passwords: [] };
  });
  ipcMain.handle('proxy:status', () => ctx.applyProxyRules());
  ipcMain.handle('proxy:refresh', () => ctx.applyProxyRules());
  let _catalogCache = null;
  function mergedStoreCatalog() {
    const basePath = path.join(SRC_DIR, 'store.json');
    const remotePath = path.join(app.getPath('userData'), 'store-remote.json');
    let baseMtime = 0, remoteMtime = 0;
    try { baseMtime = fs.statSync(basePath).mtimeMs; } catch {}
    try { remoteMtime = fs.statSync(remotePath).mtimeMs; } catch {}
    const custom = Array.isArray(ctx.store?.customSites) ? ctx.store.customSites : [];
    if (!_catalogCache || _catalogCache.baseMtime !== baseMtime || _catalogCache.remoteMtime !== remoteMtime || _catalogCache.customRef !== custom || _catalogCache.customLen !== custom.length) {
      let base = [];
      try { base = JSON.parse(fs.readFileSync(basePath, 'utf8')).sites || []; } catch {}
      let remote = [];
      try {
        if (remoteMtime) {
          const parsed = JSON.parse(fs.readFileSync(remotePath, 'utf8'));
          remote = Array.isArray(parsed) ? parsed : (parsed.sites || []);
        }
      } catch {}
      const map = new Map();
      const norm = u => String(u || '').trim().replace(/\/+$/, '').toLowerCase();
      const put = (s, tag) => {
        if (!s || !s.url || !s.name) return;
        const k = norm(s.url);
        if (!k) return;
        map.set(k, {
          name: String(s.name).trim(),
          url: String(s.url).trim(),
          categoryName: String(s.categoryName || s.category || '其他').trim(),
          description: String(s.description || '').trim(),
          vpn: !!s.vpn,
          custom: tag === 'custom',
        });
      };
      base.forEach(s => put(s, 'base'));
      remote.forEach(s => put(s, 'remote'));
      custom.forEach(s => put(s, 'custom'));
      _catalogCache = {
        baseMtime,
        remoteMtime,
        customRef: custom,
        customLen: custom.length,
        sites: [...map.values()],
        remoteCount: remote.length,
      };
    }
    return {
      sites: _catalogCache.sites,
      health: ctx.store?.siteHealth || {},
      customCount: custom.length,
      remoteCount: _catalogCache.remoteCount,
      feedUrl: ctx.store?.settings?.storeFeedUrl || '',
      hideDeadSites: !!ctx.store?.settings?.hideDeadSites,
    };
  }
  async function probeUrlHealth(rawUrl) {
    const t0 = Date.now();
    const PROBE_HEADERS = {
      'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/136.0.0.0 Safari/537.36',
      'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
      'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.8',
    };
    const tryFetch = async (method, timeoutMs) => {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), timeoutMs);
      try {
        const res = await net.fetch(rawUrl, { method, redirect: 'follow', headers: PROBE_HEADERS, signal: ctrl.signal });
        clearTimeout(timer);
        const srv = (res.headers.get('server') || '').toLowerCase();
        const hasWaf = /safeline|cloudflare|aliyun|waf|tengine/i.test(srv)
          || !!res.headers.get('cf-mitigated')
          || !!res.headers.get('x-safeline-status')
          || [...res.headers.keys()].some(k => /safeline/i.test(k));
        return { code: res.status, hasWaf };
      } catch {
        clearTimeout(timer);
        return { code: 0, hasWaf: false };
      }
    };
    let r = await tryFetch('HEAD', 4500);
    if (!r.code || r.code === 405 || r.code === 400 || r.code === 403 || r.code === 468 || r.code === 501) {
      const g = await tryFetch('GET', 5500);
      if (g.code) r = g;
    }
    const ms = Date.now() - t0;
    const code = r.code;
    const wafAliveCodes = new Set([401, 403, 405, 406, 407, 418, 429, 468]);
    const ok = code > 0 && (code < 400 || wafAliveCodes.has(code) || (r.hasWaf && code !== 404 && code !== 410));
    return { status: ok ? 'ok' : 'dead', code, ms, at: Date.now() };
  }
  let healthChecking = false;
  ipcMain.handle('store-data', () => mergedStoreCatalog());
  ipcMain.handle('site:fetch-meta', async (e, rawUrl) => {
    ctx.assertMainSender(e);
    const s = String(rawUrl || '').trim();
    if (!/^https?:\/\//i.test(s)) return { ok: false };
    try {
      const buf = await fetchBuf(s, 3500);
      if (!buf || !buf.length) return { ok: false };
      const html = buf.toString('utf8', 0, Math.min(buf.length, 262144));
      return { ok: true, meta: extractMetaFromHtml(html) };
    } catch {
      return { ok: false };
    }
  });
  ipcMain.handle('store:check-health', async (e, urls) => {
    if (healthChecking) return { ok: false, error: '正在检测中，请稍候' };
    const list = [...new Set((Array.isArray(urls) ? urls : []).filter(Boolean))];
    if (!list.length) return { ok: true, checked: 0, health: ctx.store.siteHealth || {} };
    healthChecking = true;
    ctx.store.siteHealth = ctx.store.siteHealth || {};
    let idx = 0, done = 0;
    const total = list.length;
    const worker = async () => {
      while (idx < total) {
        const u = list[idx++];
        const res = await probeUrlHealth(u);
        ctx.store.siteHealth[u] = res;
        done++;
        if (ctx.win && !ctx.win.isDestroyed()) {
          ctx.win.webContents.send('store:health-progress', { done, total, url: u, result: res });
        }
      }
    };
    try {
      await Promise.all(Array.from({ length: Math.min(16, total) }, worker));
      ctx.saveStore();
      return { ok: true, checked: done, health: ctx.store.siteHealth };
    } finally {
      healthChecking = false;
    }
  });
  ipcMain.handle('store:clear-health', () => {
    ctx.store.siteHealth = {};
    ctx.saveStore();
    return { ok: true };
  });
  ipcMain.handle('store:remove-site', (e, url) => {
    ctx.store.customSites = (ctx.store.customSites || []).filter(s => s.url !== url);
    ctx.saveStore();
    return { ok: true, catalog: mergedStoreCatalog() };
  });
  function parseWebStackYaml(txt) {
    const out = [];
    let curCat = '推荐', curItem = null;
    const flush = () => {
      if (curItem && curItem.name && curItem.url) {
        let u = curItem.url.trim();
        if (/^https?:\/\//i.test(u)) {
          out.push({ name: curItem.name.trim(), url: u, categoryName: curCat || '推荐', description: (curItem.description || '').trim(), vpn: false });
        }
      }
      curItem = null;
    };
    const cleanVal = s => String(s || '').trim().replace(/^["']|["']$/g, '').trim();
    for (const rawLine of String(txt || '').split(/\r?\n/)) {
      const line = rawLine.replace(/\t/g, '  ');
      const mTax = line.match(/^\s*-?\s*(?:taxonomy|term)\s*:\s*(.+)$/);
      if (mTax) { flush(); curCat = cleanVal(mTax[1]) || '推荐'; continue; }
      const mTitle = line.match(/^\s*-\s*title\s*:\s*(.+)$/);
      if (mTitle) { flush(); curItem = { name: cleanVal(mTitle[1]), url: '', description: '' }; continue; }
      if (!curItem) continue;
      const mUrl = line.match(/^\s*url\s*:\s*(.+)$/);
      if (mUrl) { curItem.url = cleanVal(mUrl[1]); continue; }
      const mDesc = line.match(/^\s*description\s*:\s*(.+)$/);
      if (mDesc) { curItem.description = cleanVal(mDesc[1]); continue; }
    }
    flush();
    return out;
  }
  function parseRemoteCatalogText(text) {
    const trimmed = String(text || '').trim();
    if (!trimmed) return [];
    if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
      try {
        const parsed = JSON.parse(trimmed);
        const out = [];
        const walk = (node, cat) => {
          if (!node) return;
          if (Array.isArray(node)) { node.forEach(x => walk(x, cat)); return; }
          if (typeof node !== 'object') return;
          const nextCat = (typeof node.categoryName === 'string' && node.categoryName)
            || (typeof node.category === 'string' && node.category)
            || (typeof node.taxonomy === 'string' && node.taxonomy)
            || ((node.nav || node.children || node.links || node.items || node.sites) && (node.title || node.name))
            || cat;
          if (node.url && (node.name || node.title)) {
            let u = String(node.url).trim();
            if (!/^https?:\/\//i.test(u) && /^[\w.-]+\.[a-z]{2,}/i.test(u)) u = 'https://' + u;
            if (/^https?:\/\//i.test(u)) {
              out.push({
                name: String(node.name || node.title).trim(),
                url: u,
                categoryName: String(nextCat || '其他').trim(),
                description: String(node.description || node.desc || '').trim(),
                vpn: !!node.vpn,
              });
            }
          }
          for (const k of ['sites', 'nav', 'children', 'links', 'items', 'list', 'categories', 'data']) {
            if (Array.isArray(node[k])) walk(node[k], nextCat);
          }
        };
        walk(parsed, '精选');
        if (out.length) return out;
      } catch {}
    }
    return parseWebStackYaml(trimmed);
  }
  ipcMain.handle('store:sync-remote', async (e, feedUrl) => {
    const raw = String(feedUrl || '').trim();
    ctx.store.settings.storeFeedUrl = raw;
    ctx.saveStore();
    if (!raw) {
      try { fs.unlinkSync(path.join(app.getPath('userData'), 'store-remote.json')); } catch {}
      return { ok: true, added: 0, catalog: mergedStoreCatalog(), msg: '已清空远程源，恢复内置目录' };
    }
    if (!/^https?:\/\//i.test(raw)) return { ok: false, error: '订阅源必须以 http:// 或 https:// 开头' };
    let buf = await fetchBuf(raw, 10000);
    if (!buf && /raw\.githubusercontent\.com\/[^/]+\/[^/]+\/main\//.test(raw)) {
      buf = await fetchBuf(raw.replace('/main/', '/master/'), 10000);
    }
    if (!buf) return { ok: false, error: '无法拉取远程目录，请检查网络或代理设置' };
    const arr = parseRemoteCatalogText(buf.toString('utf8'));
    if (!arr.length) return { ok: false, error: '未从远程目录解析到有效网站（支持 JSON 与 WebStack YAML）' };
    fs.writeFileSync(path.join(app.getPath('userData'), 'store-remote.json'), JSON.stringify({ updatedAt: Date.now(), sites: arr }, null, 1));
    return { ok: true, added: arr.length, catalog: mergedStoreCatalog(), msg: `已同步上游目录 ${arr.length} 个网站` };
  });
  ipcMain.handle('store:export-json', async () => {
    const r = await dialog.showSaveDialog(ctx.win, {
      title: '导出 Panvo 商店目录 JSON',
      defaultPath: 'panvo-webstore.json',
      filters: [{ name: 'JSON', extensions: ['json'] }],
    });
    if (r.canceled || !r.filePath) return { ok: false, canceled: true };
    const cat = mergedStoreCatalog();
    fs.writeFileSync(r.filePath, JSON.stringify({ exportedAt: Date.now(), sites: cat.sites }, null, 2));
    return { ok: true, count: cat.sites.length };
  });
  ipcMain.handle('store:import-json', async () => {
    const r = await dialog.showOpenDialog(ctx.win, {
      title: '导入网站目录 JSON',
      properties: ['openFile'],
      filters: [{ name: 'JSON', extensions: ['json'] }],
    });
    if (r.canceled || !r.filePaths?.[0]) return { ok: false, canceled: true };
    try {
      const parsed = JSON.parse(fs.readFileSync(r.filePaths[0], 'utf8'));
      const arr = (Array.isArray(parsed) ? parsed : (parsed.sites || [])).filter(s => s && s.name && s.url);
      if (!arr.length) return { ok: false, error: '文件中没有有效网站条目' };
      const cur = new Map((ctx.store.customSites || []).map(s => [s.url, s]));
      arr.forEach(s => {
        let u = String(s.url).trim();
        if (!/^https?:\/\//i.test(u)) u = 'https://' + u;
        cur.set(u, { name: String(s.name).trim(), url: u, categoryName: String(s.categoryName || s.category || '其他').trim(), description: String(s.description || '').trim(), vpn: !!s.vpn });
      });
      ctx.store.customSites = [...cur.values()];
      ctx.saveStore();
      return { ok: true, count: arr.length, catalog: mergedStoreCatalog() };
    } catch (err) {
      return { ok: false, error: '解析 JSON 失败：' + err.message };
    }
  });
}

module.exports = { registerSettingsIpc };

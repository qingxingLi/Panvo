// Panvo main process
const { app, BrowserWindow, WebContentsView, ipcMain, session, Menu, MenuItem, shell, clipboard, screen, nativeImage, nativeTheme, dialog, ShareMenu, net, systemPreferences, Notification, safeStorage, components, powerMonitor } = require('electron');
let ElectronChromeExtensions = null;
try { ({ ElectronChromeExtensions } = require('electron-chrome-extensions')); } catch (e) { console.warn('[ext] electron-chrome-extensions unavailable:', e.message); }
const path = require('path');
const fs = require('fs');
const os = require('os');
const dns = require('dns');
const crypto = require('crypto');
const { pathToFileURL } = require('url');
const { execFile } = require('child_process');
const { createMcpManager, AI_PARTITION } = require('./main/mcp');
const { initAiAlertsOverlay } = require('./main/ai-alerts-overlay');
const { isLocalCmdUrl, isLocalCmdLoopbackUrl, getLocalCmdRedirectUrl, startLocalCmdServer, stopLocalCmdServer } = require('./main/local-cmd');
const { normalizeInputWith, sanitizePopHtml } = require('./main/utils');
const {
  evaluateTabSleepTick,
  evaluateEventDrivenSleep,
  getStandbySleepDelayMs,
  getMinimizedTabSleepDelayMs,
} = require('./main/tab-sleep');
const { normHostOf, rootDomainOf, resolveSiteKey } = require('./shared/site-key');
const { decodeHtmlEntities, escapeHtmlAttr, parseNetscapeBookmarksHtml, buildProxyPacScriptWith } = require('./main/bookmarks-io');
const logger = require('./main/logger');
const { createUpdater, formatDisplayVersion, parseGitHubRepo } = require('./main/updater');
const pkgMeta = (() => { try { return require('../package.json'); } catch { return { version: '1.0.0', repository: '' }; } })();

app.setName('Panvo');
// Do not call app.setAppUserModelId('com.panvo.browser') on Windows without a matching
// Start Menu shortcut AUMID: Windows 11 taskbar resolves custom AUMIDs via shortcut/registry
// and falls back to a blank document icon when unregistered. Leaving AUMID unset lets Windows
// use Panvo.exe's embedded rcedit icon cleanly for both NSIS installer and Portable ZIP builds.
app.commandLine.appendSwitch('disable-blink-features', 'WebAuthentication,AutomationControlled');

const isMac = process.platform === 'darwin';
if (isMac && systemPreferences && typeof systemPreferences.setUserDefault === 'function') {
  try { systemPreferences.setUserDefault('NSDisabledDictationMenuItem', 'boolean', true); } catch {}
  try { systemPreferences.setUserDefault('NSDisabledCharacterPaletteMenuItem', 'boolean', true); } catch {}
}
const PARTITION = 'persist:main';
function assertMainSender(e) {
  if (!ctx.win || ctx.win.isDestroyed() || !e || e.sender !== ctx.win.webContents) {
    throw new Error('Forbidden IPC sender');
  }
}
function sendMain(ch, ...args) {
  try {
    if (ctx.win && !ctx.win.isDestroyed() && ctx.win.webContents && !ctx.win.webContents.isDestroyed()) {
      ctx.win.webContents.send(ch, ...args);
    }
  } catch {}
}
const wins = new Map(); // id -> {view,url,title,favicon,loading,canBack,canFwd,zoom,visible}
const pendingExternalUrls = [];
function normalizeExternalUrl(raw) {
  if (!raw || typeof raw !== 'string') return '';
  let u = raw.trim();
  if ((u.startsWith('"') && u.endsWith('"')) || (u.startsWith("'") && u.endsWith("'"))) {
    u = u.slice(1, -1).trim();
  }
  if (/^https?:\/\//i.test(u) || /^file:\/\//i.test(u)) return u;
  if (/\.(?:html?|xhtml|mhtml|svg|pdf)$/i.test(u) && fs.existsSync(u)) return pathToFileURL(path.resolve(u)).href;
  return '';
}
function registerWindowsHtmlOpenWith() {
  if (process.platform !== 'win32') return;
  const exePath = process.execPath;
  if (!exePath || path.basename(exePath).toLowerCase() !== 'panvo.exe') return;
  const cmdVal = `"${exePath}" "%1"`;
  const iconVal = `"${exePath}",0`;
  const regArgsList = [
    ['add', 'HKCU\\Software\\Classes\\Applications\\Panvo.exe\\shell\\open\\command', '/ve', '/t', 'REG_SZ', '/d', cmdVal, '/f'],
    ['add', 'HKCU\\Software\\Classes\\Applications\\Panvo.exe', '/v', 'FriendlyAppName', '/t', 'REG_SZ', '/d', 'Panvo', '/f'],
    ['add', 'HKCU\\Software\\Classes\\Applications\\Panvo.exe\\SupportedTypes', '/v', '.html', '/t', 'REG_SZ', '/d', '', '/f'],
    ['add', 'HKCU\\Software\\Classes\\Applications\\Panvo.exe\\SupportedTypes', '/v', '.htm', '/t', 'REG_SZ', '/d', '', '/f'],
    ['add', 'HKCU\\Software\\Classes\\Applications\\Panvo.exe\\SupportedTypes', '/v', '.xhtml', '/t', 'REG_SZ', '/d', '', '/f'],
    ['add', 'HKCU\\Software\\Classes\\Applications\\Panvo.exe\\SupportedTypes', '/v', '.svg', '/t', 'REG_SZ', '/d', '', '/f'],
    ['add', 'HKCU\\Software\\Classes\\Applications\\Panvo.exe\\SupportedTypes', '/v', '.pdf', '/t', 'REG_SZ', '/d', '', '/f'],
    ['add', 'HKCU\\Software\\Classes\\PanvoHTML', '/ve', '/t', 'REG_SZ', '/d', 'Panvo HTML Document', '/f'],
    ['add', 'HKCU\\Software\\Classes\\PanvoHTML\\DefaultIcon', '/ve', '/t', 'REG_SZ', '/d', iconVal, '/f'],
    ['add', 'HKCU\\Software\\Classes\\PanvoHTML\\shell\\open\\command', '/ve', '/t', 'REG_SZ', '/d', cmdVal, '/f'],
    ['add', 'HKCU\\Software\\Classes\\.html\\OpenWithProgids', '/v', 'PanvoHTML', '/t', 'REG_NONE', '/f'],
    ['add', 'HKCU\\Software\\Classes\\.htm\\OpenWithProgids', '/v', 'PanvoHTML', '/t', 'REG_NONE', '/f'],
  ];
  for (const args of regArgsList) {
    try {
      const child = require('child_process').execFile('reg.exe', args, { windowsHide: true }, () => {});
      child.unref?.();
    } catch {}
  }
}
function handleExternalUrl(raw) {
  const u = normalizeExternalUrl(raw);
  if (!u) return;
  if (!app.isReady()) {
    pendingExternalUrls.push(u);
    return;
  }
  if (ctx.showMainFromTray) {
    ctx.showMainFromTray();
  } else {
    if (!ctx.win || ctx.win.isDestroyed()) ctx.createWindow();
    if (ctx.win && !ctx.win.isDestroyed()) {
      if (ctx.win.isMinimized()) ctx.win.restore();
      ctx.win.show();
      ctx.win.focus();
    }
  }
  if (process.platform === 'darwin') app.focus({ steal: true });
  if (ctx.rendererExternalUrlReady && ctx.win && !ctx.win.isDestroyed()) {
    ctx.win.webContents.send('open-window', u);
  } else {
    ctx.pendingExternalUrls.push(u);
  }
}
const _isSmokeIsolated = process.env.PANVO_SMOKE_VISUAL === '1' || process.env.PANVO_E2E === '1';
const _udArg = process.argv.find(a => typeof a === 'string' && a.startsWith('--user-data-dir='));
if (_udArg) {
  const _udPath = _udArg.slice('--user-data-dir='.length).trim();
  if (_udPath) {
    try { app.setPath('userData', _udPath); } catch {}
  }
}
const gotSingleLock = _isSmokeIsolated ? true : app.requestSingleInstanceLock();
if (!gotSingleLock) {
  app.quit();
} else {
  app.on('second-instance', (_e, argv) => {
    let runtimeCtx = null;
    try { runtimeCtx = ctx; } catch { return; }
    if (!runtimeCtx) return;
    if (runtimeCtx.showMainFromTray) {
      runtimeCtx.showMainFromTray();
    } else if (runtimeCtx.win && !runtimeCtx.win.isDestroyed()) {
      if (runtimeCtx.win.isMinimized()) runtimeCtx.win.restore();
      runtimeCtx.win.show();
      runtimeCtx.win.focus();
    } else if (typeof runtimeCtx.createWindow === 'function') {
      runtimeCtx.createWindow();
    }
    if (Array.isArray(argv)) {
      for (const arg of argv.slice(1)) {
        const u = normalizeExternalUrl(arg);
        if (u) handleExternalUrl(u);
      }
    }
  });
}
app.on('open-url', (event, url) => {
  event.preventDefault();
  handleExternalUrl(url);
});
app.on('open-file', (event, filePath) => {
  const u = normalizeExternalUrl(filePath);
  if (!u) return;
  event.preventDefault();
  handleExternalUrl(u);
});
for (const arg of process.argv.slice(1)) {
  const u = normalizeExternalUrl(arg);
  if (u) pendingExternalUrls.push(u);
}
function execInAllFrames(wc, js) {
  if (!wc || wc.isDestroyed()) return;
  const frames = wc.mainFrame?.framesInSubtree;
  if (Array.isArray(frames) && frames.length) {
    for (const f of frames) {
      try { f.executeJavaScript(js).catch(() => {}); } catch {}
    }
    return;
  }
  wc.executeJavaScript(js).catch(() => {});
}

function markHtmlFsElInView(t) {
  const wc = t?.view?.webContents;
  if (!wc || wc.isDestroyed()) return;
  const js = `(() => {
    try {
      clearTimeout(window.__panvoWebFsTimer);
      try { window.__panvoWebFsAnim?.cancel?.(); } catch {}
      window.__panvoWebFsAnim = null;
      document.getElementById('__panvo_webfs_bg')?.remove();
      document.getElementById('__panvo_webfs_style')?.remove();
      document.querySelectorAll('[data-panvo-webfs]').forEach(n => n.removeAttribute('data-panvo-webfs'));
      document.querySelectorAll('[data-panvo-webfs-anc]').forEach(n => n.removeAttribute('data-panvo-webfs-anc'));
      const el = document.fullscreenElement || document.webkitFullscreenElement || [...document.querySelectorAll('video')].find(v => v.webkitDisplayingFullscreen) || null;
      if (el) window.__panvoLastFsEl = el;
    } catch {}
  })()`;
  execInAllFrames(wc, js);
}

function holdWebFsInView(t, holdMs = 320) {
  const wc = t?.view?.webContents;
  if (!wc || wc.isDestroyed()) return;
  const ms = Math.max(180, Math.min(1200, Number(holdMs) || 320));
  const js = `(() => {
    try {
      const el = document.fullscreenElement || document.webkitFullscreenElement || window.__panvoLastFsEl;
      if (!el || !el.isConnected) return;
      clearTimeout(window.__panvoWebFsTimer);
      try { window.__panvoWebFsAnim?.cancel?.(); } catch {}
      window.__panvoWebFsAnim = null;
      let st = document.getElementById('__panvo_webfs_style');
      if (!st) {
        st = document.createElement('style');
        st.id = '__panvo_webfs_style';
        st.textContent = \`
          #__panvo_webfs_bg{position:fixed!important;inset:0!important;z-index:2147483645!important;background:#000!important;pointer-events:none!important}
          [data-panvo-webfs="1"]{position:fixed!important;inset:0!important;width:100vw!important;height:100vh!important;max-width:100vw!important;max-height:100vh!important;min-width:100vw!important;min-height:100vh!important;margin:0!important;padding:0!important;z-index:2147483647!important;background:#000!important;transform-origin:0 0!important;overflow:hidden!important}
          [data-panvo-webfs="1"] video{width:100%!important;height:100%!important;object-fit:contain!important}
          [data-panvo-webfs-anc="1"]{transform:none!important;contain:none!important;overflow:visible!important;filter:none!important;perspective:none!important;z-index:2147483647!important}
        \`;
        (document.head || document.documentElement).appendChild(st);
      }
      let bg = document.getElementById('__panvo_webfs_bg');
      if (!bg) {
        bg = document.createElement('div');
        bg.id = '__panvo_webfs_bg';
        (document.body || document.documentElement).appendChild(bg);
      }
      const tagAncestors = () => {
        el.setAttribute('data-panvo-webfs', '1');
        let p = el.parentElement;
        while (p && p !== document.documentElement) {
          p.setAttribute('data-panvo-webfs-anc', '1');
          p = p.parentElement;
        }
      };
      const cleanup = () => {
        window.__panvoWebFsAnim = null;
        document.querySelectorAll('[data-panvo-webfs]').forEach(n => n.removeAttribute('data-panvo-webfs'));
        document.querySelectorAll('[data-panvo-webfs-anc]').forEach(n => n.removeAttribute('data-panvo-webfs-anc'));
        document.getElementById('__panvo_webfs_bg')?.remove();
        document.getElementById('__panvo_webfs_style')?.remove();
      };
      tagAncestors();
      window.__panvoWebFsTimer = setTimeout(() => {
        try {
          if (!el.isConnected) { cleanup(); return; }
          const vw = Math.max(1, window.innerWidth), vh = Math.max(1, window.innerHeight);
          document.querySelectorAll('[data-panvo-webfs]').forEach(n => n.removeAttribute('data-panvo-webfs'));
          document.querySelectorAll('[data-panvo-webfs-anc]').forEach(n => n.removeAttribute('data-panvo-webfs-anc'));
          const toR = el.getBoundingClientRect();
          const toRadius = getComputedStyle(el).borderRadius || '0px';
          const canAnim = typeof el.animate === 'function'
            && toR.width > 60 && toR.height > 40
            && (Math.abs(vw - toR.width) > 12 || Math.abs(vh - toR.height) > 12);
          if (!canAnim) { cleanup(); return; }
          tagAncestors();
          const sx = Math.max(0.05, toR.width / vw);
          const sy = Math.max(0.05, toR.height / vh);
          const dx = Math.round(toR.left);
          const dy = Math.round(toR.top);
          const bgEl = document.getElementById('__panvo_webfs_bg');
          if (bgEl && typeof bgEl.animate === 'function') {
            bgEl.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 340, easing: 'cubic-bezier(0.22, 1, 0.36, 1)', fill: 'forwards' });
          }
          const anim = el.animate([
            { transform: 'translate3d(0,0,0) scale(1,1)', borderRadius: '0px' },
            { transform: \`translate3d(\${dx}px,\${dy}px,0) scale(\${sx.toFixed(4)},\${sy.toFixed(4)})\`, borderRadius: toRadius }
          ], { duration: 380, easing: 'cubic-bezier(0.22, 1, 0.36, 1)', fill: 'forwards' });
          window.__panvoWebFsAnim = anim;
          let finished = false;
          const done = () => {
            if (finished) return;
            finished = true;
            try { anim.cancel(); } catch {}
            cleanup();
          };
          anim.onfinish = done;
          anim.oncancel = done;
          setTimeout(done, 440);
        } catch { cleanup(); }
      }, ${ms});
    } catch {}
  })()`;
  execInAllFrames(wc, js);
}

function exitHtmlFsInView(t) {
  const wc = t?.view?.webContents;
  if (!wc || wc.isDestroyed()) return;
  const js = `(() => {
    try {
      if (document.fullscreenElement && document.exitFullscreen) {
        document.exitFullscreen().catch(() => {});
      } else if (document.webkitFullscreenElement && document.webkitExitFullscreen) {
        document.webkitExitFullscreen();
      }
      document.querySelectorAll('video').forEach(v => {
        try { if (v.webkitDisplayingFullscreen && v.webkitExitFullscreen) v.webkitExitFullscreen(); } catch {}
      });
    } catch {}
  })()`;
  execInAllFrames(wc, js);
}

try {
  const appData = app.getPath('appData');
  const newDir = app.getPath('userData');
  if (!fs.existsSync(path.join(newDir, 'data.json'))) {
    for (const legacyName of ['Cayo Browser', 'cayo-browser', 'Perch Browser', 'perch-browser', 'WebOS']) {
      const oldDir = path.join(appData, legacyName);
      if (oldDir !== newDir && fs.existsSync(path.join(oldDir, 'data.json'))) {
        fs.cpSync(oldDir, newDir, { recursive: true });
        break;
      }
    }
  }
} catch (e) { console.error('data migrate', e); }
let rawStartupCfg = null;
try {
  rawStartupCfg = JSON.parse(fs.readFileSync(path.join(app.getPath('userData'), 'data.json'), 'utf8'));
} catch {}
const startupMemorySaver = Boolean(rawStartupCfg?.settings?.memorySaverMode);

app.commandLine.appendSwitch('enable-features', 'OverscrollHistoryNavigation,ParallelDownloading');
// Avoid keeping an extra idle spare renderer process alive on desktop standby;
// on Windows also disable SkiaGraphite (Dawn) to cut ~300-400 MB gpu-process bloat
// while leaving tile memory uncapped so window open/close animations never white-tile.
// When Memory Saver Mode is enabled, also disable BackForwardCache & Prerender2 to cut per-tab RAM.
const disabledFeatures = ['SpareRendererForSitePerProcess'];
if (process.platform === 'win32') disabledFeatures.push('SkiaGraphite');
if (startupMemorySaver) disabledFeatures.push('BackForwardCache', 'Prerender2');
app.commandLine.appendSwitch('disable-features', disabledFeatures.join(','));
app.commandLine.appendSwitch('process-per-site');
app.commandLine.appendSwitch('js-flags', '--expose-gc');
// Disable QUIC/HTTP3 to avoid ERR_QUIC_PROTOCOL_ERROR and UDP handshake stalls on proxied/VM networks
app.commandLine.appendSwitch('disable-quic');
const diskCacheMb = startupMemorySaver ? 96 : (process.platform === 'win32' ? 128 : 256);
app.commandLine.appendSwitch('disk-cache-size', String(diskCacheMb * 1024 * 1024));
if (process.platform !== 'win32') app.commandLine.appendSwitch('enable-gpu-rasterization');
if (process.platform !== 'win32') app.commandLine.appendSwitch('enable-zero-copy');
// Require user activation before media with audio can auto-play
app.commandLine.appendSwitch('autoplay-policy', 'document-user-activation-required');
const { normalizePanvoLocale, KNOWN_CWS_PUBLIC_KEYS, injectManifestKeyIfMissing } = require('./main/cws-crx');
let startupLang = 'zh-CN';
const detectOsLocale = () => {
  try {
    const pref = typeof app.getPreferredSystemLanguages === 'function' ? app.getPreferredSystemLanguages() : [];
    if (Array.isArray(pref) && pref[0]) return String(pref[0]).trim();
  } catch {}
  try {
    const loc = typeof app.getLocale === 'function' ? app.getLocale() : '';
    if (loc) return String(loc).trim();
  } catch {}
  return String(process.env.LC_ALL || process.env.LANG || '').trim();
};
try {
  const explicitLang = String(rawStartupCfg?.settings?.language || '').trim();
  if (explicitLang && explicitLang.toLowerCase() !== 'system') {
    startupLang = normalizePanvoLocale(explicitLang, '');
  } else {
    startupLang = normalizePanvoLocale('system', detectOsLocale());
  }
} catch {
  startupLang = normalizePanvoLocale('system', detectOsLocale());
}
process.env.PANVO_UI_LANG = startupLang;
app.commandLine.appendSwitch('lang', startupLang);
// Configurable host fallbacks for known regional redirect loops (ERR_TOO_MANY_REDIRECTS)
const REDIRECT_LOOP_HOST_FALLBACKS = Object.freeze({
  'www.bing.com': 'cn.bing.com',
  'cn.bing.com': 'www.bing.com',
});

const dataFile = () => path.join(app.getPath('userData'), 'data.json');
const VIDEO_SITES = new Set([
  'bilibili.com', 'youtube.com', 'douyin.com', 'youku.com', 'iqiyi.com', 'v.qq.com',
  'mgtv.com', 'twitch.tv', 'tiktok.com', 'vimeo.com', 'netflix.com', 'ixigua.com',
  'acfun.cn', 'huya.com', 'douyu.com', 'kuaishou.com', 'sohu.com',
]);
const MOBILE_UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Mobile/15E148 Safari/604.1';

let sendStateTimer = null;
function sendState() {
  if (!ctx.win || ctx.win.isDestroyed()) return;
  if (sendStateTimer) return;
  sendStateTimer = setTimeout(() => {
    sendStateTimer = null;
    if (!ctx.win || ctx.win.isDestroyed()) return;
    ctx.win.webContents.send('wins', {
      wins: [...wins.entries()].filter(([, t]) => !t?.hiddenGateway && !t?._musePendingBlank).map(([id, t]) => ({
        id, url: t.url, title: t.title, favicon: t.favicon, themeColor: t.themeColor || '', loading: t.loading,
        canBack: t.canBack, canFwd: t.canFwd, zoom: t.zoom, effectiveZoom: t.effectiveZoom || t.zoom,
        muted: t.muted, audible: !!t.audible, sleeping: !!t.sleeping, siteKey: t.siteKey, autoMode: t.autoMode || 'desktop', profileId: t.profileId || '', aiManaged: !!t.aiManaged,
        pref: { ...ctx.getWinSitePref(t), incognito: !!t.incognito },
      })),
      focusedId: ctx.focusedId,
    });
  }, 16);
}


// ---- Shared runtime context & 8 focused main-process modules ----
const { initStore } = require('./main/store');
const { initCertTrust } = require('./main/cert-trust');
const { initBadges } = require('./main/badges');
const { initPasswords } = require('./main/passwords');
const { initDownloads } = require('./main/downloads');
const { initSessions } = require('./main/sessions');
const { initWindows } = require('./main/windows');
const { initWinTray } = require('./main/win-tray');
const { initMuseAssistant } = require('./main/muse-assistant');
const { initPanvoAgent } = require('./main/panvo-agent');
const { initIpc } = require('./main/ipc');

const ctx = {
  // Mutable shared state
  win: null,
  isQuitting: false,
  store: null,
  DESKTOP_UA: '',
  nextId: 1,
  focusedId: null,
  viewsHidden: false,
  htmlFsId: null,
  winWasFullScreenBeforeHtmlFs: false,
  pendingExternalUrls,
  rendererExternalUrlReady: false,
  chromeExts: null,
  mcpManager: null,
  appUpdater: null,
  pwdPromptView: null,
  _lastSyncedThemeDark: null,
  hudReady: false,
  hudView: null,
  hudVisible: false,
  hudMode: '',
  linkPreviewOwnerId: null,
  edgeTarget: null,
  edgeView: null,
  extPopupMeta: null,
  findTargetId: null,
  findView: null,
  lastSwBoundsKey: '',
  lastSwSig: '',
  popLoadedDark: null,
  popOpenState: null,
  popView: null,
  switcherReady: false,
  switcherView: null,
  switcherVisible: false,
  switcherArmed: false,
  lastWinOrderKey: '',
  // Core singletons & helpers
  isMac,
  PARTITION,
  wins,
  VIDEO_SITES,
  MOBILE_UA,
  REDIRECT_LOOP_HOST_FALLBACKS,
  pkgMeta,
  dataFile,
  assertMainSender,
  sendMain,
  sendState,
  exitHtmlFsInView,
  markHtmlFsElInView,
  holdWebFsInView,
};

initStore(ctx);
initCertTrust(ctx);
initBadges(ctx);
initPasswords(ctx);
initDownloads(ctx);
initSessions(ctx);
initWindows(ctx);
initWinTray(ctx);
initMuseAssistant(ctx);
initPanvoAgent(ctx);
initIpc(ctx);

app.whenReady().then(async () => {
  if (isMac && systemPreferences && typeof systemPreferences.setUserDefault === 'function') {
    try { systemPreferences.setUserDefault('NSDisabledDictationMenuItem', 'boolean', true); } catch {}
  }
  if (components && typeof components.whenReady === 'function') {
    components.whenReady().catch(() => {});
  }
  ctx.loadStore();
  ctx.store.uncleanExit = ctx.store.cleanExit === false;
  ctx.store.cleanExit = false;
  try { ctx.saveStore?.(); } catch {}
  logger.initLogger(app.getPath('userData'));
  process.on('uncaughtException', err => logger.error('process', 'Uncaught exception', err));
  process.on('unhandledRejection', reason => logger.error('process', 'Unhandled rejection', reason));
  app.on('render-process-gone', (e, wc, details) => logger.error('renderer', 'Render process gone', details));
  app.on('web-contents-created', (_ev, wc) => {
    if (!wc || typeof wc.on !== 'function') return;
    wc.on('preload-error', (_pe, preloadPath, err) => {
      const url = (() => { try { return wc.getURL?.() || ''; } catch { return ''; } })();
      logger.error('ext', 'preload-error', { url, preloadPath, error: String(err?.stack || err?.message || err) });
    });
  });
  ctx.installLanCertTrust(session.defaultSession);
  ctx.installLanCertTrust(session.fromPartition(PARTITION));
  ctx.applyNativeTheme();
  ctx.applySecureDns?.();
  const applyProxyPromise = ctx.applyProxyRules();
  nativeTheme.on('updated', () => {
    const dark = nativeTheme.shouldUseDarkColors;
    ctx.syncDockIcon(dark);
    ctx.syncViewsBackground(dark);
    ctx.syncMuseTheme?.(dark);
    ctx.syncAgentUiPrefs?.();
    if (ctx._lastSyncedThemeDark !== dark) {
      ctx._lastSyncedThemeDark = dark;
      ctx.syncAllTabsTheme(dark);
    }
    if (ctx.win && !ctx.win.isDestroyed()) {
      ctx.win.setBackgroundColor(dark ? '#111216' : '#e8ecf2');
      sendMain('theme-changed', { mode: nativeTheme.themeSource, dark });
    }
  });
  ctx.buildMenu();
  const ses = session.fromPartition(PARTITION);
  ctx.DESKTOP_UA = ses.getUserAgent().replace(/\s*Electron\/[^\s]+/g, '').replace(/\s*(?:panvo|(?:perch|cayo)-browser)\/[^\s]+/gi, '');
  ses.setUserAgent(ctx.DESKTOP_UA);
  const isGatewayTabUrl = (raw) => isLocalCmdUrl(raw) || isLocalCmdLoopbackUrl(raw);
  const revealExtTab = (tab, forceReveal = true) => {
    if (!tab || tab.isDestroyed?.()) return false;
    if (ctx.cmdChannelView?.webContents && ctx.cmdChannelView.webContents === tab) return false;
    try {
      const tabUrl = tab.getURL?.() || '';
      if (isGatewayTabUrl(tabUrl)) return false;
    } catch {}
    for (const [wid, tw] of wins.entries()) {
      const wc = tw?.view?.webContents;
      if (wc && !wc.isDestroyed() && wc === tab) {
        if (tw._addingToExt || tw.hiddenGateway || tw._musePendingBlank) return false;
        if (isGatewayTabUrl(tw.url) || isGatewayTabUrl(wc.getURL?.())) return false;
        if (tw.aiManaged) return true;
        tw.extBackground = false;
        ctx.focusedId = wid;
        if (ctx.win && !ctx.win.isDestroyed()) {
          if (forceReveal) {
            if (ctx.win.isMinimized()) ctx.win.restore();
            if (!ctx.win.isVisible()) ctx.win.show();
            ctx.win.focus();
          }
          if (ctx.win.webContents && !ctx.win.webContents.isDestroyed()) {
            const payload = forceReveal
              ? { id: wid, reveal: true, url: tw.url || wc.getURL() || 'about:blank', title: tw.title || wc.getTitle() || '新窗口' }
              : wid;
            ctx.win.webContents.send('win-focused', payload);
          }
        }
        return true;
      }
    }
    return false;
  };
  ctx.revealExtTab = revealExtTab;
  const openExtensionTab = async (details = {}) => {
    const u = details?.url || 'about:blank';
    if (isGatewayTabUrl(u)) {
      await startLocalCmdServer(ctx).catch(() => {});
      const cv = ctx.ensureCmdChannelView?.();
      const cwc = cv?.webContents;
      if (cv && cwc && !cwc.isDestroyed()) {
        try { cv.setVisible(false); } catch {}
        const target = getLocalCmdRedirectUrl(u) || u;
        cwc.loadURL(target).catch(() => {});
        return [cwc, ctx.win];
      }
    }
    const isBg = details?.active === false;
    const tabAlloc = ctx.resolveExtensionTabContainer
      ? ctx.resolveExtensionTabContainer(details)
      : null;
    const fromMuse = Boolean(tabAlloc?.isMuse);
    const profId = tabAlloc?.profId || undefined;
    const isAiTab = Boolean(tabAlloc?.isAiTab && profId);
    const aiPart = isAiTab ? tabAlloc.aiPart : undefined;
    const deferMuseBlankReveal = (fromMuse || isAiTab) && (!u || u === 'about:blank');
    const newId = ctx.createWin(u, undefined, undefined, undefined, profId, {
      aiManaged: isAiTab,
      partition: aiPart,
      extBackground: isBg || deferMuseBlankReveal,
      musePendingBlank: deferMuseBlankReveal,
      museWantReveal: deferMuseBlankReveal && !isBg,
      museWantAiWindow: isAiTab,
    });
    const nt = wins.get(newId);
    if (isAiTab && nt) {
      nt.aiOwnerClientId = tabAlloc.ownerClientId || (fromMuse ? 'muse' : '');
      nt.aiOwnerClientName = tabAlloc.ownerClientName || (fromMuse ? 'Muse' : 'AI 助理');
      nt.aiOwnerColor = tabAlloc.ownerColor || '#af52de';
    }
    if (isAiTab && !deferMuseBlankReveal) {
      ctx.promoteMuseAiWindow?.(newId, u);
    } else if (!isBg && !deferMuseBlankReveal && nt?.view?.webContents) {
      setTimeout(() => { ctx.closeUnpinnedExtPopup?.(); }, 40);
      revealExtTab(nt.view.webContents, true);
    }
    return [nt.view.webContents, ctx.win];
  };
  ctx.promoteMuseAiWindow = (winId, targetUrl) => {
    const t = wins.get(winId);
    if (!t || t._closed || t.hiddenGateway) return false;
    const profId = t.profileId || ctx.getMuseProfileId?.() || 'muse';
    const profObj = (ctx.store?.profiles || []).find(p => p && p.id === profId) || null;
    const part = profObj?.partition || ('persist:cayo_prof_' + profId);
    const defaultLocSetting = ctx.store?.settings?.mcp?.defaultWindowLocation || 'desktop';
    const isPip = defaultLocSetting !== 'normal';
    const loc = defaultLocSetting === 'drawer' ? 'drawer' : 'desktop';
    t.aiManaged = true;
    t.aiPip = isPip;
    t.humanTakeover = false;
    t.aiOwnerClientId = t.aiOwnerClientId || profObj?.ownerClientId || (profId === 'muse' ? 'muse' : profId);
    t.aiOwnerClientName = t.aiOwnerClientName || profObj?.name || (profId === 'muse' ? 'Muse' : 'AI 助理');
    t.aiOwnerColor = t.aiOwnerColor || profObj?.color || '#af52de';
    t.aiPartition = part;
    try { ctx.mcpManager?.windowSurface?.initAiWindowSurface?.(t); } catch {}
    if (ctx.win && !ctx.win.isDestroyed() && ctx.win.webContents && !ctx.win.webContents.isDestroyed()) {
      ctx.win.webContents.send('mcp-event', {
        type: 'ai-window-opened',
        winId,
        url: targetUrl || t.url || 'about:blank',
        title: t.title || targetUrl || 'AI 协同窗口',
        ownerClientName: t.aiOwnerClientName,
        ownerColor: t.aiOwnerColor,
        pip: isPip,
        location: loc,
        mode: isPip ? 'pip' : 'normal',
      });
    }
    return true;
  };
  ctx.openExtensionUrlTab = async (url, opts = {}) => {
    const [wc, win] = await openExtensionTab({
      url,
      active: opts.active !== false,
      extensionId: opts.extId || opts.extensionId || '',
      sender: opts.sender,
    });
    if (!wc || wc.isDestroyed?.() || !Number.isInteger(wc.id) || wc.id <= 0) {
      throw new Error('Failed to create extension tab with a real webContents.id');
    }
    if (ctx.chromeExts && win && !win.isDestroyed?.()) {
      try {
        if (!ctx.chromeExts.ctx?.store?.getTabById?.(wc.id)) ctx.chromeExts.addTab(wc, win);
      } catch {}
    }
    return {
      id: wc.id,
      url: String(url || ''),
      active: opts.active !== false,
      windowId: win?.id ?? 1,
    };
  };
  ctx.ensureIsolatedAiBlankTab = (extId) => {
    const id = String(extId || '').trim();
    if (!id || !ctx.win || ctx.win.isDestroyed()) return null;
    const tabAlloc = ctx.resolveExtensionTabContainer?.({ url: 'about:blank', extensionId: id }) || null;
    if (!tabAlloc?.isAiTab || !tabAlloc.profId) return null;
    const wantPid = String(tabAlloc.profId || '').trim();
    const wantOwner = String(tabAlloc.ownerClientId || '').trim().toLowerCase();
    for (const [winId, entry] of wins.entries()) {
      if (!entry || entry.sleeping || !entry.aiManaged) continue;
      const wc = entry.view?.webContents;
      if (!wc || wc.isDestroyed()) continue;
      const matchPid = wantPid && entry.profileId === wantPid;
      const matchOwner = wantOwner && String(entry.aiOwnerClientId || '').toLowerCase() === wantOwner;
      if (matchPid || matchOwner) return { winId, entry, wc };
    }
    const newId = ctx.createWin('about:blank', undefined, undefined, undefined, tabAlloc.profId, {
      aiManaged: true,
      partition: tabAlloc.aiPart,
      extBackground: true,
      musePendingBlank: true,
      museWantReveal: true,
      museWantAiWindow: true,
    });
    const nt = wins.get(newId);
    const nwc = nt?.view?.webContents;
    if (!nt || !nwc || nwc.isDestroyed()) return null;
    nt.aiOwnerClientId = tabAlloc.ownerClientId || ('ext_' + id.toLowerCase().slice(0, 12));
    nt.aiOwnerClientName = tabAlloc.ownerClientName || 'AI 助理';
    nt.aiOwnerColor = tabAlloc.ownerColor || '#af52de';
    if (ctx.chromeExts) {
      try {
        if (!ctx.chromeExts.ctx?.store?.getTabById?.(nwc.id)) ctx.chromeExts.addTab(nwc, ctx.win);
      } catch {}
    }
    return { winId: newId, entry: nt, wc: nwc };
  };

  if (ElectronChromeExtensions) {
    try {
      ctx.chromeExts = new ElectronChromeExtensions({
        session: ses,
        createTab: openExtensionTab,
        createWindow: async (details = {}) => {
          const rawUrls = Array.isArray(details?.url)
            ? details.url
            : (details?.url ? [details.url] : []);
          const list = rawUrls.filter(Boolean);
          if (list.length > 0) {
            for (let i = 0; i < list.length; i++) {
              await openExtensionTab({ url: list[i], active: i === 0 && details?.focused !== false });
            }
          } else {
            await openExtensionTab({ url: 'about:blank', active: details?.focused !== false });
          }
          return ctx.win;
        },
        selectTab: tab => {
          revealExtTab(tab, true);
        },
        removeTab: tab => {
          if (!tab) return;
          if (ctx.cmdChannelView?.webContents && ctx.cmdChannelView.webContents === tab) return;
          for (const [wid, tw] of wins.entries()) {
            if (!tw || tw.sleeping) continue;
            const wc = tw?.view?.webContents;
            if (wc === tab) {
              ctx.closeWin(wid);
              if (ctx.win && !ctx.win.isDestroyed() && ctx.win.webContents && !ctx.win.webContents.isDestroyed()) {
                ctx.win.webContents.send('close-window', wid);
              }
              break;
            }
          }
        },
      });
      ctx.getExtActionStateSnapshot = () => {
        const ba = ctx.chromeExts?.api?.browserAction;
        if (!ba || !ba.actionMap) return { byWin: {}, global: {} };
        const extIds = Array.from(ba.actionMap.keys());
        const globalMap = {};
        for (const extId of extIds) {
          const vs = ba.getVisualState?.(extId, null);
          if (vs && (vs.text || vs.color || vs.textColor || vs.icon || vs.title)) {
            globalMap[extId] = vs;
          }
        }
        const byWin = {};
        for (const [wid, entry] of wins.entries()) {
          const wc = entry?.view?.webContents;
          if (!wc || wc.isDestroyed()) continue;
          const tabId = wc.id;
          const winMap = {};
          for (const extId of extIds) {
            const vs = ba.getVisualState?.(extId, tabId);
            if (vs && (vs.text || vs.color || vs.textColor || vs.icon || vs.title)) {
              winMap[extId] = vs;
            }
          }
          if (Object.keys(winMap).length) byWin[wid] = winMap;
        }
        return { byWin, global: globalMap };
      };
      let extActionPushTimer = null;
      ctx.pushExtActionState = () => {
        if (extActionPushTimer) return;
        extActionPushTimer = setTimeout(() => {
          extActionPushTimer = null;
          if (!ctx.win || ctx.win.isDestroyed() || !ctx.win.webContents || ctx.win.webContents.isDestroyed()) return;
          try {
            ctx.win.webContents.send('ext-action-state', ctx.getExtActionStateSnapshot());
          } catch {}
        }, 40);
      };
      if (typeof ctx.chromeExts.on === 'function') {
        ctx.chromeExts.on('browser-action-updated', () => ctx.pushExtActionState());
      }
      const router = ctx.chromeExts?.ctx?.router;
      const tabsApi = ctx.chromeExts?.api?.tabs;
      const windowsApi = ctx.chromeExts?.api?.windows;
      if (router && typeof router.handle === 'function' && tabsApi) {
        const origTabsUpdate = tabsApi.update.bind(tabsApi);
        router.handle('tabs.update', async (event, arg1, arg2) => {
          const res = await origTabsUpdate(event, arg1, arg2);
          const tabId = typeof arg1 === 'number' ? arg1 : undefined;
          const props = (typeof arg1 === 'object' ? arg1 : arg2) || {};
          const tab = tabId != null
            ? ctx.chromeExts.ctx?.store?.getTabById?.(tabId)
            : ctx.chromeExts.ctx?.store?.getActiveTabOfCurrentWindow?.();
          const tabLiveUrl = (() => { try { return tab?.getURL?.() || ''; } catch { return ''; } })();
          const isGwUrl = Boolean((props && props.url && isGatewayTabUrl(props.url)) || isGatewayTabUrl(tabLiveUrl));
          if (isGwUrl && tab) {
            ctx.markTabHiddenGateway?.(tab);
          } else if (props && props.active === true && tab) {
            revealExtTab(tab, true);
          }
          return res;
        });
      }
      if (router && typeof router.handle === 'function' && windowsApi) {
        const origWinUpdate = windowsApi.update.bind(windowsApi);
        router.handle('windows.update', async (event, windowId, props = {}) => {
          const res = await origWinUpdate(event, windowId, props);
          if (props && props.focused === true && ctx.win && !ctx.win.isDestroyed()) {
            if (ctx.win.isMinimized()) ctx.win.restore();
            if (!ctx.win.isVisible()) ctx.win.show();
            ctx.win.focus();
          }
          return res;
        });
      }
      const notifApi = ctx.chromeExts.api?.notifications;
      if (router && typeof router.handle === 'function' && notifApi && typeof notifApi.create === 'function') {
        const origNotifCreate = notifApi.create.bind(notifApi);
        router.handle('notifications.create', async (event, notificationId, options) => {
          const res = await origNotifCreate(event, notificationId, options);
          try {
            const extId = event?.extension?.id || '';
            if (extId) ctx.onAiExtNotification?.(extId, options);
          } catch {}
          return res;
        });
      }
    } catch (err) {
      console.error('[ext] init ElectronChromeExtensions failed:', err);
    }
  }
  ctx.installSessionHandlers(ses);
  ctx.createWindow();
  initAiAlertsOverlay(ctx);
  ctx.mcpManager = createMcpManager({
    app, wins, getMainWin: () => ctx.win, getStore: () => ctx.store, saveStore: ctx.saveStore,
    createWin: ctx.createWin, closeWin: ctx.closeWin, normalizeInput: ctx.normalizeInput, sendState,
    raiseSystemOverlays: ctx.raiseSystemOverlays,
    syncAiHudPill: (...a) => ctx.syncAiHudPill?.(...a),
    destroyAiHudPill: (...a) => ctx.destroyAiHudPill?.(...a),
    hasFocusedExtPopup: () => !!ctx.hasFocusedExtPopup?.(),
    hasActiveAiRun: () => Boolean(ctx.panvoAgent?.hasActiveRuns?.()),
    hasActiveDownloadForWc: (wcId) => Boolean(ctx.hasActiveDownloadForWc?.(wcId)),
    onAiAlertEvent: (payload) => {
      const handled = ctx.aiAlertOverlay?.handleMcpEvent?.(payload);
      try { ctx.panvoAgent?.handleMcpApprovalEvent?.(payload); } catch {}
      return handled;
    },
  });
  ctx.mcpManager.start().catch(err => console.warn('[mcp] start failed:', err?.message || err));
  (async () => {
    const extApi = ses.extensions || ses;
    let loadedAnyExt = false;
    const isMuseExtDir = (dir) => {
      if (/muse[-_]?panvo/i.test(String(dir || ''))) return true;
      try {
        const m = JSON.parse(fs.readFileSync(path.join(dir, 'manifest.json'), 'utf8'));
        const nm = String(m?.name || '');
        return /\bmuse\b/i.test(nm) && /panvo/i.test(nm);
      } catch {
        return false;
      }
    };
    ctx.isMuseExtDir = isMuseExtDir;
    const mv3CompatPreload = path.join(__dirname, 'mv3-compat-preload.js');
    if (typeof ses.registerPreloadScript === 'function' && fs.existsSync(mv3CompatPreload)) {
      try {
        ses.registerPreloadScript({ type: 'service-worker', filePath: mv3CompatPreload });
        ses.registerPreloadScript({ type: 'frame', filePath: mv3CompatPreload });
      } catch (err) {
        console.warn('[ext] registerPreloadScript mv3-compat failed:', err?.message || err);
      }
    }
    startLocalCmdServer(ctx).catch(() => {});
    try { ctx.preconnectForUrl?.(ses, 'https' + '://muse.ai'); } catch {}
    try { ctx.preconnectForUrl?.(ses, 'https' + '://www.muse.ai'); } catch {}
    try { ctx.preconnectForUrl?.(ses, 'https' + '://hatch.ecto1.ai'); } catch {}
    if (extApi && extApi.loadExtension) {
      for (const rawDir of ctx.store.chromeExtensions || []) {
        const dir = ctx.findManifestDir(rawDir) || rawDir;
        if (!dir || !fs.existsSync(dir)) continue;
        if (ctx.isDisabledExtPath?.(dir)) continue;
        const cwsMatch = path.basename(dir).match(/^cws-([a-p]{32})$/i);
        if (cwsMatch) {
          const knownKey = KNOWN_CWS_PUBLIC_KEYS[cwsMatch[1].toLowerCase()];
          if (knownKey) injectManifestKeyIfMissing(dir, knownKey);
        }
        try {
          await extApi.loadExtension(dir, { allowFileAccess: true });
          loadedAnyExt = true;
        } catch (err) {
          console.warn('[ext] loadExtension failed:', dir, err?.message || err);
        }
      }
      if (loadedAnyExt) {
        try { ctx.refreshNetAdBlockSessions?.(); } catch {}
      }
      try { ctx.syncGlobalExtShortcuts?.(); } catch {}
    }
    // Wait briefly for proxy rules (with loopback DIRECT bypass) before creating cmdChannelView
    // so the initial Gateway load never stalls in-flight across a proxy reconfiguration.
    await Promise.race([applyProxyPromise.catch(() => {}), new Promise(r => setTimeout(r, 150))]);
    if (ctx.findMuseExtension?.()) {
      try { ctx.ensureCmdChannelView?.(); } catch {}
      try { ctx.preconnectForUrl?.(ses, 'https' + '://muse.ai'); } catch {}
      try { ctx.preconnectForUrl?.(ses, 'https' + '://www.muse.ai'); } catch {}
      try { ctx.preconnectForUrl?.(ses, 'https' + '://hatch.ecto1.ai'); } catch {}
      try { ctx.preconnectForUrl?.(ses, 'https' + '://auth.meta.com'); } catch {}
      try { ctx.preconnectForUrl?.(ses, 'https' + '://www.facebook.com'); } catch {}
      try { await ctx.ensureOneTimeLoginReset?.(); } catch {}
      try { await ctx.syncMuseConfiguredFromSession?.(); } catch {}
      // Give the MV3 Service Worker brief time to register listeners before opening panel/index.html.
      if (loadedAnyExt) {
        await new Promise(r => setTimeout(r, 60));
      }
      const museCfg = ctx.getMuseConfig?.();
      const museExtObj = ctx.findMuseExtension?.();
      const museSpDisabled = museExtObj && ctx.store?.extSidePanelEnabled && Object.prototype.hasOwnProperty.call(ctx.store.extSidePanelEnabled, museExtObj.id)
        ? ctx.store.extSidePanelEnabled[museExtObj.id] === false
        : false;
      const museAsstEnabled = typeof ctx.isMuseAssistantEnabled === 'function'
        ? ctx.isMuseAssistantEnabled(museCfg, museExtObj?.id || '')
        : (museCfg?.enabled !== false && Boolean(museCfg?.configured));
      if (museAsstEnabled && !museSpDisabled && museCfg?.prewarmOnStartup !== false) {
        try { ctx.prewarmMuseDrawer?.(); } catch {}
      }
    }
    try { ctx.prewarmAiAssistants?.(); } catch {}
    try { ctx.rebuildWinTrayMenu?.(); } catch {}
  })();
  setTimeout(() => {
    ctx.appUpdater = createUpdater({
      currentVersion: app.getVersion() || pkgMeta.version || '1.0.0',
      defaultRepo: pkgMeta.repository,
      fetchImpl: (url, init) => net.fetch(url, init),
      logger,
      getStore: () => ctx.store,
      onUpdateAvailable: info => sendMain('app:update-available', info),
    });
    ctx.appUpdater.startAutoSchedule();
  }, 200);
  setTimeout(() => { ctx.syncBgMonitors(); ctx.pollGmailUnread(); ctx.pollGithubUnread(); ctx.pollOpenBilibiliUnread(); }, 3500).unref?.();
  setInterval(() => { ctx.pollGmailUnread(); ctx.pollGithubUnread(); }, 45000).unref?.();
  setInterval(() => ctx.pollOpenBilibiliUnread(), 25000).unref?.();
  let standbySleepTimer = null;
  let winTrimTimer = null;
  let winTrimInFlight = false;
  let lastWinTrimAt = 0;
  const hiddenTabSleepTimers = new Map();
  function runMainStandbyGc() {
    try { if (typeof global.gc === 'function') global.gc(); } catch {}
  }
  function cancelWindowsWorkingSetTrim() {
    if (winTrimTimer) { clearTimeout(winTrimTimer); winTrimTimer = null; }
  }
  function scheduleWindowsWorkingSetTrim(delayMs = 500, opts = {}) {
    if (process.platform !== 'win32') return;
    const allowForegroundIdle = Boolean(opts?.allowForegroundIdle);
    cancelWindowsWorkingSetTrim();
    winTrimTimer = setTimeout(() => {
      winTrimTimer = null;
      if (winTrimInFlight) return;
      if (!ctx.win || ctx.win.isDestroyed()) return;
      const isHidden = !ctx.win.isVisible() || ctx.win.isMinimized();
      if (!isHidden) {
        if (!allowForegroundIdle) return;
        const idleSec = (() => { try { return Number(powerMonitor?.getSystemIdleTime?.()) || 0; } catch { return 0; } })();
        if (idleSec < 55) return;
      }
      const now = Date.now();
      if (now - lastWinTrimAt < 60000) return;
      let pids = [];
      try {
        pids = (app.getAppMetrics?.() || [])
          .map(m => Number(m?.pid))
          .filter(p => Number.isInteger(p) && p > 0);
      } catch {}
      if (!pids.includes(process.pid)) pids.push(process.pid);
      pids = [...new Set(pids)];
      if (!pids.length) return;
      winTrimInFlight = true;
      lastWinTrimAt = now;
      const psScript = [
        `Add-Type -TypeDefinition 'using System; using System.Runtime.InteropServices; public class PanvoMemTrim { [DllImport("kernel32.dll")] public static extern IntPtr OpenProcess(uint a, bool i, int p); [DllImport("kernel32.dll")] public static extern bool CloseHandle(IntPtr h); [DllImport("psapi.dll")] public static extern bool EmptyWorkingSet(IntPtr h); }' -ErrorAction SilentlyContinue;`,
        `foreach ($id in @(${pids.join(',')})) { $h = [PanvoMemTrim]::OpenProcess(0x0500, $false, $id); if ($h -ne [IntPtr]::Zero) { [void][PanvoMemTrim]::EmptyWorkingSet($h); [void][PanvoMemTrim]::CloseHandle($h) } }`,
      ].join(' ');
      try {
        const child = execFile(
          'powershell.exe',
          ['-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-Command', psScript],
          { windowsHide: true, timeout: 5000 },
          () => { winTrimInFlight = false; },
        );
        child.unref?.();
      } catch {
        winTrimInFlight = false;
      }
    }, Math.max(100, Number(delayMs) || 500));
    winTrimTimer.unref?.();
  }
  const lastPidTrimAt = new Map();
  let pidTrimInFlight = false;
  function trimWindowsProcessPids(rawPids, opts = {}) {
    if (process.platform !== 'win32' || pidTrimInFlight) return false;
    const minIntervalMs = Math.max(10000, Number(opts.minIntervalMs) || 30000);
    const now = Date.now();
    const pids = [...new Set((rawPids || []).map(Number).filter(p => Number.isInteger(p) && p > 0 && p !== process.pid))]
      .filter(p => now - (lastPidTrimAt.get(p) || 0) >= minIntervalMs);
    if (!pids.length) return false;
    // Never trim a PID currently backing a visible tab (e.g. when --process-per-site shares a process)
    const visiblePids = new Set();
    try {
      for (const w of wins.values()) {
        if (!w || w._closed || !w.visible) continue;
        const wc = w.view?.webContents;
        if (wc && !wc.isDestroyed?.()) {
          const vp = Number(wc.getOSProcessId?.());
          if (vp > 0) visiblePids.add(vp);
        }
      }
    } catch {}
    const safePids = pids.filter(p => !visiblePids.has(p));
    if (!safePids.length) return false;
    pidTrimInFlight = true;
    for (const p of safePids) lastPidTrimAt.set(p, now);
    if (lastPidTrimAt.size > 200) {
      for (const [k, ts] of lastPidTrimAt) {
        if (now - ts > 600000) lastPidTrimAt.delete(k);
      }
    }
    const psScript = [
      `Add-Type -TypeDefinition 'using System; using System.Runtime.InteropServices; public class PanvoMemTrim { [DllImport("kernel32.dll")] public static extern IntPtr OpenProcess(uint a, bool i, int p); [DllImport("kernel32.dll")] public static extern bool CloseHandle(IntPtr h); [DllImport("psapi.dll")] public static extern bool EmptyWorkingSet(IntPtr h); }' -ErrorAction SilentlyContinue;`,
      `foreach ($id in @(${safePids.join(',')})) { $h = [PanvoMemTrim]::OpenProcess(0x0500, $false, $id); if ($h -ne [IntPtr]::Zero) { [void][PanvoMemTrim]::EmptyWorkingSet($h); [void][PanvoMemTrim]::CloseHandle($h) } }`,
    ].join(' ');
    try {
      const child = execFile(
        'powershell.exe',
        ['-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-Command', psScript],
        { windowsHide: true, timeout: 5000 },
        () => { pidTrimInFlight = false; },
      );
      child.unref?.();
      return true;
    } catch {
      pidTrimInFlight = false;
      return false;
    }
  }
  ctx.trimWindowsProcessPids = trimWindowsProcessPids;
  function applySleepPlanIds(ids, throttleIds = []) {
    for (const id of throttleIds) {
      const t = wins.get(id);
      if (t?.view && !t.view.webContents.isDestroyed()) {
        try { t.view.webContents.setBackgroundThrottling(true); } catch {}
      }
    }
    let slept = 0;
    for (const id of ids) {
      if (typeof ctx.sleepWin === 'function') {
        if (ctx.sleepWin(id)) slept++;
      } else {
        const t = wins.get(id);
        if (t?.view && !t.view.webContents.isDestroyed()) {
          t.sleepingUrl = t.url;
          t.sleepingTitle = t.title || '';
          t.sleepingFavicon = t.favicon || '';
          t.sleeping = true;
          try { t.view.webContents.setBackgroundThrottling(true); } catch {}
          try { t.view.webContents.loadURL('about:blank'); } catch {}
          slept++;
        }
      }
    }
    if (slept > 0) {
      sendState();
      const isHidden = !ctx.win || ctx.win.isDestroyed() || !ctx.win.isVisible() || ctx.win.isMinimized();
      setTimeout(() => {
        runMainStandbyGc();
        sendMain('app-standby-purge');
        scheduleWindowsWorkingSetTrim(500, { allowForegroundIdle: !isHidden });
      }, 600).unref?.();
    }
    return slept;
  }
  ctx.runEventDrivenTabSleep = (trigger, opts = {}) => {
    const mainWindowHidden = Boolean(!ctx.win || ctx.win.isDestroyed() || !ctx.win.isVisible() || ctx.win.isMinimized());
    const plan = evaluateEventDrivenSleep({
      trigger,
      entries: wins.entries(),
      focusedId: ctx.focusedId,
      settings: ctx.store?.settings,
      siteKeyOf: ctx.siteKeyOf,
      hasActiveDownloadForWc: ctx.hasActiveDownloadForWc,
      mainWindowHidden,
      now: Date.now(),
      targetId: opts.targetId ?? null,
    });
    return applySleepPlanIds(plan.toSleepIds, plan.toThrottleIds);
  };
  ctx.cancelStandbyTabSleep = () => {
    if (standbySleepTimer) { clearTimeout(standbySleepTimer); standbySleepTimer = null; }
    cancelWindowsWorkingSetTrim();
  };
  ctx.scheduleStandbyTabSleep = (delayMs) => {
    ctx.cancelStandbyTabSleep();
    const waitMs = Math.max(1000, Number(delayMs) || getStandbySleepDelayMs(ctx.store?.settings));
    standbySleepTimer = setTimeout(() => {
      standbySleepTimer = null;
      if (!ctx.win || ctx.win.isDestroyed()) return;
      const isStandby = !ctx.win.isVisible() || ctx.win.isMinimized();
      if (!isStandby) return;
      ctx.runEventDrivenTabSleep('standby');
      sendMain('app-standby', true);
      setTimeout(() => {
        if (!ctx.win || ctx.win.isDestroyed()) return;
        if (!ctx.win.isVisible() || ctx.win.isMinimized()) {
          sendMain('app-standby-purge');
          runMainStandbyGc();
          scheduleWindowsWorkingSetTrim(450);
        }
      }, 180).unref?.();
    }, waitMs);
    standbySleepTimer.unref?.();
  };
  ctx.cancelHiddenTabSleep = (id) => {
    const tm = hiddenTabSleepTimers.get(id);
    if (tm) { clearTimeout(tm); hiddenTabSleepTimers.delete(id); }
  };
  ctx.scheduleHiddenTabSleep = (id, delayMs) => {
    if (id == null) return;
    ctx.cancelHiddenTabSleep(id);
    const waitMs = Math.max(1000, Number(delayMs) || getMinimizedTabSleepDelayMs(ctx.store?.settings));
    const tm = setTimeout(() => {
      hiddenTabSleepTimers.delete(id);
      ctx.runEventDrivenTabSleep('window-hidden', { targetId: id });
    }, waitMs);
    tm.unref?.();
    hiddenTabSleepTimers.set(id, tm);
  };
  if (powerMonitor && typeof powerMonitor.on === 'function') {
    powerMonitor.on('lock-screen', () => ctx.runEventDrivenTabSleep?.('lock-screen'));
    powerMonitor.on('suspend', () => ctx.runEventDrivenTabSleep?.('suspend'));
  }
  let fgIdleTrimmed = false;
  setInterval(() => {
    const now = Date.now();
    const mainWindowHidden = Boolean(!ctx.win || ctx.win.isDestroyed() || !ctx.win.isVisible() || ctx.win.isMinimized());
    const systemIdleMs = (() => {
      try { return Math.max(0, (Number(powerMonitor?.getSystemIdleTime?.()) || 0) * 1000); } catch { return 0; }
    })();
    const plan = evaluateTabSleepTick({
      entries: wins.entries(),
      focusedId: ctx.focusedId,
      settings: ctx.store?.settings,
      siteKeyOf: ctx.siteKeyOf,
      hasActiveDownloadForWc: ctx.hasActiveDownloadForWc,
      mainWindowHidden,
      systemIdleMs,
      now,
    });
    if (plan.foregroundIdleStage1) {
      if (!fgIdleTrimmed) {
        fgIdleTrimmed = true;
        runMainStandbyGc();
        sendMain('app-standby-purge');
        scheduleWindowsWorkingSetTrim(400, { allowForegroundIdle: true });
      }
    } else if (systemIdleMs < 15000) {
      fgIdleTrimmed = false;
    }
    for (const id of plan.touchAudibleIds) {
      const t = wins.get(id);
      if (t) {
        t.audible = true;
        t.lastAudibleAt = now;
      }
    }
    for (const id of plan.touchActiveIds) {
      const t = wins.get(id);
      if (t) t.lastActiveAt = now;
    }
    for (const id of plan.toUnthrottleIds) {
      const t = wins.get(id);
      if (t?.view && !t.view.webContents.isDestroyed()) {
        try { t.view.webContents.setBackgroundThrottling(false); } catch {}
      }
    }
    applySleepPlanIds(plan.toSleepIds, plan.toThrottleIds);
  }, 25000).unref?.();
  app.on('before-quit', () => {
    ctx.isQuitting = true;
    ctx.cancelStandbyTabSleep?.();
    for (const tm of hiddenTabSleepTimers.values()) clearTimeout(tm);
    hiddenTabSleepTimers.clear();
    try { ctx.panvoAgent?.stopAll?.(); } catch {}
    try { ctx.unregisterExtGlobalShortcuts?.(); } catch {}
    try { ctx.destroyWinTray?.(); } catch {}
    try { ctx.teardownCmdChannelView?.(); } catch {}
    try { ctx.mcpManager?.snapshotActiveAiWindows?.(); } catch {}
    try { ctx.mcpManager?.windowSurface?.destroyHostWindow?.(); } catch {}
    if (ctx.store) { ctx.store.cleanExit = true; ctx.store.uncleanExit = false; }
    ctx.flushStoreSave();
    if (ctx.appUpdater) ctx.appUpdater.stopAutoSchedule();
    for (const sk of [...ctx.bgMonitors.keys()]) ctx.stopBgMonitor(sk);
    try { stopLocalCmdServer(); } catch {}
    if (ctx.mcpManager) ctx.mcpManager.stop().catch(() => {});
    logger.info('lifecycle', 'Panvo quitting');
  });
  ipcMain.handle('sys:open-local-file', (_e, rawPath) => {
    const u = normalizeExternalUrl(String(rawPath || ''));
    if (!u) return { ok: false };
    handleExternalUrl(u);
    return { ok: true, url: u };
  });
  registerWindowsHtmlOpenWith();
  app.on('activate', () => {
    if (!ctx.win || ctx.win.isDestroyed()) {
      ctx.createWindow();
    } else {
      if (ctx.win.isMinimized()) ctx.win.restore();
      ctx.win.show();
      ctx.win.focus();
    }
  });
});
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });

// crypto imported at top of file

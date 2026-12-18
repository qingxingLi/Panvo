// Panvo main process
const { app, BrowserWindow, WebContentsView, ipcMain, session, Menu, MenuItem, shell, clipboard, screen, nativeImage, nativeTheme, dialog, ShareMenu, net, systemPreferences, Notification, safeStorage, components } = require('electron');
let ElectronChromeExtensions = null;
try { ({ ElectronChromeExtensions } = require('electron-chrome-extensions')); } catch (e) { console.warn('[ext] electron-chrome-extensions unavailable:', e.message); }
let chromeExts = null;
const path = require('path');
const fs = require('fs');
const os = require('os');
const dns = require('dns');
const crypto = require('crypto');
const { execFile } = require('child_process');
const { createMcpManager, AI_PARTITION } = require('./main/mcp');
const { normalizeInputWith, sanitizePopHtml } = require('./main/utils');
const { normHostOf, rootDomainOf, resolveSiteKey } = require('./shared/site-key');
const { decodeHtmlEntities, escapeHtmlAttr, parseNetscapeBookmarksHtml, buildProxyPacScriptWith } = require('./main/bookmarks-io');
const logger = require('./main/logger');
const { createUpdater, formatDisplayVersion, parseGitHubRepo } = require('./main/updater');
const pkgMeta = (() => { try { return require('../package.json'); } catch { return { version: '1.0.0', repository: '' }; } })();
let mcpManager = null;
let appUpdater = null;

app.setName('Panvo');
app.commandLine.appendSwitch('disable-blink-features', 'WebAuthentication');

const isMac = process.platform === 'darwin';
const PARTITION = 'persist:main';
let win = null;
function assertMainSender(e) {
  if (!win || win.isDestroyed() || !e || e.sender !== win.webContents) {
    throw new Error('Forbidden IPC sender');
  }
}
function sendMain(ch, ...args) {
  try {
    if (win && !win.isDestroyed() && win.webContents && !win.webContents.isDestroyed()) {
      win.webContents.send(ch, ...args);
    }
  } catch {}
}
const wins = new Map(); // id -> {view,url,title,favicon,loading,canBack,canFwd,zoom,visible}
let nextId = 1, focusedId = null, viewsHidden = false, htmlFsId = null, winWasFullScreenBeforeHtmlFs = false;
let pendingExternalUrls = [], rendererExternalUrlReady = false;
function normalizeExternalUrl(raw) {
  if (!raw || typeof raw !== 'string') return '';
  const u = raw.trim();
  if (/^https?:\/\//i.test(u) || /^file:\/\//i.test(u)) return u;
  if (/\.html?$/i.test(u) && fs.existsSync(u)) return 'file://' + encodeURI(path.resolve(u));
  return '';
}
function handleExternalUrl(raw) {
  const u = normalizeExternalUrl(raw);
  if (!u) return;
  if (app.isReady()) {
    if (!win || win.isDestroyed()) createWindow();
    if (win && !win.isDestroyed()) {
      if (win.isMinimized()) win.restore();
      win.show();
      win.focus();
    }
    if (process.platform === 'darwin') app.focus({ steal: true });
  }
  if (rendererExternalUrlReady && win && !win.isDestroyed()) {
    win.webContents.send('open-window', u);
  } else {
    pendingExternalUrls.push(u);
  }
}
const gotSingleLock = app.requestSingleInstanceLock();
if (!gotSingleLock) {
  app.quit();
} else {
  app.on('second-instance', (_e, argv) => {
    if (win && !win.isDestroyed()) {
      if (win.isMinimized()) win.restore();
      win.show();
      win.focus();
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
function exitHtmlFsInView(t) {
  const wc = t?.view?.webContents;
  if (!wc || wc.isDestroyed()) return;
  wc.executeJavaScript(`(() => {
    try {
      if (document.fullscreenElement && document.exitFullscreen) {
        document.exitFullscreen().catch(() => {});
      } else if (document.webkitFullscreenElement && document.webkitExitFullscreen) {
        document.webkitExitFullscreen();
      }
    } catch {}
  })()`).catch(() => {});
}
let store = null;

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
app.commandLine.appendSwitch('enable-features', 'OverscrollHistoryNavigation,ParallelDownloading');
app.commandLine.appendSwitch('enable-quic');
app.commandLine.appendSwitch('disk-cache-size', String(384 * 1024 * 1024));
app.commandLine.appendSwitch('enable-gpu-rasterization');
app.commandLine.appendSwitch('enable-zero-copy');
// Require user activation before media with audio can auto-play
app.commandLine.appendSwitch('autoplay-policy', 'document-user-activation-required');
app.commandLine.appendSwitch('lang', 'zh-CN');
// Configurable host fallbacks for known regional redirect loops (ERR_TOO_MANY_REDIRECTS)
const REDIRECT_LOOP_HOST_FALLBACKS = Object.freeze({
  'www.bing.com': 'cn.bing.com',
});

const dataFile = () => path.join(app.getPath('userData'), 'data.json');
const VIDEO_SITES = new Set([
  'bilibili.com', 'youtube.com', 'douyin.com', 'youku.com', 'iqiyi.com', 'v.qq.com',
  'mgtv.com', 'twitch.tv', 'tiktok.com', 'vimeo.com', 'netflix.com', 'ixigua.com',
  'acfun.cn', 'huya.com', 'douyu.com', 'kuaishou.com', 'sohu.com',
]);
const MOBILE_UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Mobile/15E148 Safari/604.1';
let DESKTOP_UA = '';
const DEFAULT_SITE_PREF = {
  zoom: 1,
  autoFit: true,
  rememberLastUrl: false,
  lastUrl: '',
  muted: false,
  browseMode: 'desktop', // 'desktop' | 'mobile' | 'reader'
  incognito: false,
  proxyMode: 'auto', // 'auto' | 'direct' | 'proxy'
  width: 1160,
  height: 720,
  extensions: { adBlock: true, allowCopy: false, darkAdapt: false, videoBoost: false, pageTranslate: false },
};
let knownSubdomainApps = null;
let multiProductRoots = null;
function ensureSubdomainCatalog() {
  if (knownSubdomainApps && multiProductRoots) return;
  knownSubdomainApps = new Set();
  const rootSubMap = new Map();
  const addHost = (h) => {
    if (!h) return;
    const root = rootDomainOf('https://' + h);
    if (!root || h === root) return;
    knownSubdomainApps.add(h);
    if (!rootSubMap.has(root)) rootSubMap.set(root, new Set());
    rootSubMap.get(root).add(h);
  };
  try {
    const sites = JSON.parse(fs.readFileSync(path.join(__dirname, 'store.json'), 'utf8')).sites || [];
    for (const s of sites) if (s && s.url) addHost(normHostOf(s.url));
  } catch {}
  try {
    if (typeof DASH_MAP === 'object' && DASH_MAP) {
      for (const k of Object.keys(DASH_MAP)) addHost(k.toLowerCase().replace(/^www\./, ''));
    }
  } catch {}
  multiProductRoots = new Set();
  for (const [r, set] of rootSubMap.entries()) {
    if (set.size >= 2) multiProductRoots.add(r);
  }
}
function siteKeyOf(rawUrl) {
  ensureSubdomainCatalog();
  return resolveSiteKey(rawUrl, {
    hasBookmarkHost: h => (store?.bookmarks || []).some(b => normHostOf(b?.url) === h),
    knownSubdomainApps,
    multiProductRoots,
  });
}
function getSitePref(siteKey) {
  const saved = (siteKey && store?.sitePrefs?.[siteKey]) || {};
  const defaultMuted = saved.muted !== undefined ? !!saved.muted : VIDEO_SITES.has(siteKey);
  const defMode = store?.settings?.defaultBrowseMode || DEFAULT_SITE_PREF.browseMode;
  const defExt = { ...DEFAULT_SITE_PREF.extensions, ...(store?.settings?.globalExtDefaults || {}) };
  return {
    ...DEFAULT_SITE_PREF,
    browseMode: defMode,
    ...saved,
    muted: defaultMuted,
    extensions: { ...defExt, ...(saved.extensions || {}) },
  };
}
function patchSitePref(siteKey, patch) {
  if (!siteKey || !store) return DEFAULT_SITE_PREF;
  store.sitePrefs = store.sitePrefs || {};
  const rawSaved = store.sitePrefs[siteKey] || {};
  const nextSaved = { ...rawSaved, ...patch };
  if (patch.extensions) {
    nextSaved.extensions = { ...(rawSaved.extensions || {}), ...patch.extensions };
  } else if (rawSaved.extensions) {
    nextSaved.extensions = { ...rawSaved.extensions };
  }
  store.sitePrefs[siteKey] = nextSaved;
  saveStore();
  return getSitePref(siteKey);
}
function loadStore() {
  try { store = JSON.parse(fs.readFileSync(dataFile(), 'utf8')); } catch { store = null; }
  if (!store) store = { bookmarks: defaultBookmarks(), history: [], downloads: [], settings: { search: 'bing', theme: 'system', bingIdx: 0, dockSize: 54, permissionsAllow: true, iconStyle: 'adaptive', weatherCity: '' }, dockPins: [], trash: [], sitePrefs: {}, chromeExtensions: [], widgets: null, todos: [], gridLayout: {} };
  store.trash = store.trash || []; store.dockPins = store.dockPins || [];
  store.downloads = Array.isArray(store.downloads) ? store.downloads : [];
  store.downloads.forEach(d => {
    if (d && (d.state === 'progressing' || d.state === 'paused')) {
      d.state = 'interrupted'; d.paused = false; d.canResume = false; d.speed = 0;
    }
  });
  store.sitePrefs = store.sitePrefs || {}; store.chromeExtensions = store.chromeExtensions || []; store.pinnedExtensions = Array.isArray(store.pinnedExtensions) ? store.pinnedExtensions : [];
  store.todos = store.todos || [];
  store.badgeBgSites = store.badgeBgSites || {};
  store.siteBadges = store.siteBadges || {};
  store.notifySites = store.notifySites && typeof store.notifySites === 'object' ? store.notifySites : {};
  for (const [k, v] of Object.entries(store.siteBadges)) {
    if (v && (v.count > 0 || v.dot)) siteBadges.set(k, { count: Number(v.count) || 0, dot: !!v.dot });
  }
  store.gridLayout = store.gridLayout || {};
  store.desktopFolders = Array.isArray(store.desktopFolders) ? store.desktopFolders : [];
  store.customSites = Array.isArray(store.customSites) ? store.customSites : [];
  scrubPrivateHistory(false);
  store.siteHealth = store.siteHealth && typeof store.siteHealth === 'object' ? store.siteHealth : {};
  store.settings = Object.assign({ search: 'bing', theme: 'system', bingIdx: 0, dockSize: 48, permissionsAllow: true, sitePermRules: { camera: 'ask', microphone: 'ask', geolocation: 'ask', notifications: 'allow', clipboard: 'ask', mediaKeySystem: 'allow' }, notifications: { enabled: true, dnd: false, style: 'banner', sound: true, preview: 'always', badge: true, unreadFallback: true, cooldownSec: 12 }, passwordSave: true, passwordAutofill: true, passwordKeychainSync: true, downloadDir: '', downloadAsk: false, language: 'zh-CN', fontFamily: 'system', fontSize: 16, globalExtDefaults: { adBlock: true, allowCopy: false, darkAdapt: false, videoBoost: false }, extPinGlobalDefault: true, tabSleepEnabled: true, tabSleepMinutes: 30, tabSleepWhitelist: 'music.163.com, y.qq.com, qq.com, bilibili.com, qiye.163.com, 163.com, 126.com, yeah.net, exmail.qq.com, mail.google.com, outlook.live.com, outlook.office.com, mail.139.com', perfPreconnect: true, hwAccel: true, startupBehavior: 'blank', startupWorkspaceId: '', defaultBrowseMode: 'desktop', autoMobileWidth: 560, iconStyle: 'adaptive', weatherCity: '', smartProxy: true, customProxy: '', storeFeedUrl: '', hideDeadSites: false, weatherFields: { hiLo: true, feels: true, humidity: true, wind: false, uv: false, visibility: false }, customEngines: [], autoCheckUpdates: true, updateRepo: '', skippedUpdateVersion: '' }, store.settings);
  store.passwords = Array.isArray(store.passwords) ? store.passwords : [];
  store.passwordNeverHosts = Array.isArray(store.passwordNeverHosts) ? store.passwordNeverHosts : [];
  if (safeStorage.isEncryptionAvailable()) {
    let pwdMigrated = false;
    store.passwords.forEach(p => {
      if (p && !p.enc && p.password) {
        try { p.enc = safeStorage.encryptString(String(p.password)).toString('base64'); delete p.password; pwdMigrated = true; } catch {}
      }
    });
    if (pwdMigrated) saveStore();
  }
  store.lastSessionWindows = Array.isArray(store.lastSessionWindows) ? store.lastSessionWindows : [];
  if (!Array.isArray(store.profiles) || !store.profiles.length) {
    store.profiles = [
      { id: 'work', name: '工作号', color: '#007aff' },
      { id: 'personal', name: '个人号', color: '#34c759' },
    ];
  }
  store.settings.sitePermRules = Object.assign({ camera: 'ask', microphone: 'ask', geolocation: 'ask', notifications: 'allow', clipboard: 'ask', mediaKeySystem: 'allow' }, store.settings.sitePermRules || {});
  store.settings.notifications = Object.assign({ enabled: true, dnd: false, style: 'banner', sound: true, preview: 'always', badge: true, unreadFallback: true, cooldownSec: 12 }, store.settings.notifications || {});
  store.settings.globalExtDefaults = Object.assign({ adBlock: true, allowCopy: false, darkAdapt: false, videoBoost: false, pageTranslate: false }, store.settings.globalExtDefaults || {});
  store.settings.weatherFields = Object.assign({ hiLo: true, feels: true, humidity: true, wind: false, uv: false, visibility: false }, store.settings.weatherFields || {});
  store.settings.mcp = Object.assign({ enabled: true, port: 19527, token: '' }, store.settings.mcp || {});
  store.settings.customEngines = Array.isArray(store.settings.customEngines) ? store.settings.customEngines : [];
  if (!['system', 'light', 'dark'].includes(store.settings.theme)) store.settings.theme = 'system';
  (store.bookmarks || []).forEach(b => { if (b.url === 'https://www.bing.com' || b.url === 'https://www.bing.com/') b.url = 'https://cn.bing.com'; });
  Object.values(store.sitePrefs || {}).forEach(p => { if (p && String(p.lastUrl || '').startsWith('data:')) p.lastUrl = ''; });
  if (!store._migRemLastOff) {
    Object.values(store.sitePrefs || {}).forEach(p => { if (p) p.rememberLastUrl = false; });
    store._migRemLastOff = true;
    saveStore();
  }
  if (!store._migSleepMail) {
    const cur = String(store.settings.tabSleepWhitelist || '').split(/[,，\s]+/).map(x => x.trim().toLowerCase()).filter(Boolean);
    const mailDefaults = ['qiye.163.com', '163.com', '126.com', 'yeah.net', 'exmail.qq.com', 'mail.google.com', 'outlook.live.com', 'outlook.office.com', 'mail.139.com'];
    for (const d of mailDefaults) { if (!cur.includes(d)) cur.push(d); }
    store.settings.tabSleepWhitelist = cur.join(', ');
    store._migSleepMail = true;
    saveStore();
  }
  if (!store._migClipboardAsk) {
    if (store.settings?.sitePermRules?.clipboard === 'allow') {
      store.settings.sitePermRules.clipboard = 'ask';
    }
    store._migClipboardAsk = true;
    saveStore();
  }
  return store;
}
let saveStoreTimer = null;
let _storeDirty = false;
let _storeWriteChain = Promise.resolve();
let _storeWriteGen = 0;
let _storePendingAsync = 0;
function saveStore(flushSync = false) {
  if (saveStoreTimer) { clearTimeout(saveStoreTimer); saveStoreTimer = null; }
  _storeDirty = false;
  let json;
  try { json = JSON.stringify(store, null, 1); } catch (e) { console.error(e); return; }
  const gen = ++_storeWriteGen;
  const file = dataFile();
  const tmp = `${file}.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2, 6)}.tmp`;
  if (flushSync) {
    try {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(tmp, json);
      fs.renameSync(tmp, file);
    } catch (e) { console.error(e); }
    return;
  }
  _storePendingAsync++;
  _storeWriteChain = _storeWriteChain.then(async () => {
    try {
      if (gen !== _storeWriteGen) return;
      await fs.promises.mkdir(path.dirname(file), { recursive: true });
      await fs.promises.writeFile(tmp, json);
      if (gen !== _storeWriteGen) {
        await fs.promises.unlink(tmp).catch(() => {});
        return;
      }
      await fs.promises.rename(tmp, file);
    } catch (e) { console.error(e); }
    finally { _storePendingAsync = Math.max(0, _storePendingAsync - 1); }
  });
}
function saveStoreSoon(delay = 800) {
  _storeDirty = true;
  if (saveStoreTimer) clearTimeout(saveStoreTimer);
  saveStoreTimer = setTimeout(() => { saveStoreTimer = null; saveStore(false); }, delay);
}
function flushStoreSave() { if (saveStoreTimer || _storeDirty || _storePendingAsync > 0) saveStore(true); }
function defaultBookmarks() {
  return [['DeepSeek','https://chat.deepseek.com'],['必应','https://cn.bing.com'],['哔哩哔哩','https://www.bilibili.com'],
    ['GitHub','https://github.com'],['知乎','https://www.zhihu.com'],['淘宝','https://www.taobao.com'],
    ['京东','https://www.jd.com']]
    .map(([title, url], i) => ({ id: 'd' + i, title, url, onDesktop: true, addedAt: Date.now() }));
}
function isPrivateLanHost(hostname) {
  const h = String(hostname || '').toLowerCase().replace(/^\[|\]$/g, '');
  if (!h) return false;
  if (h === 'localhost' || h === '::1' || h.endsWith('.local') || h.endsWith('.lan') || h.endsWith('.home') || h.endsWith('.internal')) return true;
  if (/^(127\.|10\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.)/.test(h)) return true;
  return false;
}
const lanCertPromptPending = new Map();
function isLanCertTrusted(host, cert) {
  const fp = cert?.fingerprint;
  if (!host || !fp) return false;
  const map = store?.trustedLanCerts;
  return !!(map && map[`${String(host).toLowerCase()}|${fp}`]);
}
function installLanCertTrust(ses) {
  if (!ses || ses._lanCertTrusted) return;
  ses._lanCertTrusted = true;
  ses.setCertificateVerifyProc((req, cb) => {
    if (isPrivateLanHost(req.hostname) && isLanCertTrusted(req.hostname, req.certificate)) return cb(0);
    cb(-3);
  });
}
app.on('certificate-error', (event, webContents, url, error, certificate, callback) => {
  try {
    const u = new URL(url);
    const host = String(u.hostname || '').toLowerCase();
    const fp = certificate?.fingerprint || '';
    if (isPrivateLanHost(host) && fp) {
      if (isLanCertTrusted(host, certificate)) {
        event.preventDefault();
        callback(true);
        return;
      }
      event.preventDefault();
      const key = `${host}|${fp}`;
      if (lanCertPromptPending.has(key)) {
        lanCertPromptPending.get(key).then(ok => callback(ok));
        return;
      }
      const p = (win && !win.isDestroyed()
        ? dialog.showMessageBox(win, {
            type: 'warning',
            buttons: ['取消', '信任此证书'],
            defaultId: 0,
            cancelId: 0,
            title: '局域网证书验证提示',
            message: `网站 ${host} 使用了未受信任的自签名证书 (${error})`,
            detail: `证书指纹：${fp}\n仅在确认该设备属于您的可信局域网环境时选择继续。`,
          })
        : Promise.resolve({ response: 0 })
      ).then(r => {
        const ok = r.response === 1;
        if (ok) {
          store.trustedLanCerts = store.trustedLanCerts || {};
          store.trustedLanCerts[key] = { host, fp, at: Date.now() };
          saveStoreSoon();
        }
        lanCertPromptPending.delete(key);
        return ok;
      }).catch(() => { lanCertPromptPending.delete(key); return false; });
      lanCertPromptPending.set(key, p);
      p.then(ok => callback(ok));
      return;
    }
  } catch {}
  callback(false);
});
const BUILTIN_SEARCH_URLS = {
  bing: 'https://cn.bing.com/search?q={q}',
  google: 'https://www.google.com/search?q={q}',
  baidu: 'https://www.baidu.com/s?wd={q}',
  sogou: 'https://www.sogou.com/web?query={q}',
  zhihu: 'https://www.zhihu.com/search?type=content&q={q}',
  bili: 'https://search.bilibili.com/all?keyword={q}',
  github: 'https://github.com/search?q={q}',
  xhs: 'https://www.xiaohongshu.com/search_result?keyword={q}',
  ddg: 'https://duckduckgo.com/?q={q}',
  perplexity: 'https://www.perplexity.ai/search?q={q}',
  metaso: 'https://metaso.cn/?q={q}',
};
function normalizeInput(text) {
  return normalizeInputWith(text, store?.settings?.search || 'bing', store?.settings?.customEngines || [], BUILTIN_SEARCH_URLS);
}
let sendStateTimer = null;
function sendState() {
  if (!win || win.isDestroyed()) return;
  if (sendStateTimer) return;
  sendStateTimer = setTimeout(() => {
    sendStateTimer = null;
    if (!win || win.isDestroyed()) return;
    win.webContents.send('wins', {
      wins: [...wins.entries()].map(([id, t]) => ({
        id, url: t.url, title: t.title, favicon: t.favicon, loading: t.loading,
        canBack: t.canBack, canFwd: t.canFwd, zoom: t.zoom, effectiveZoom: t.effectiveZoom || t.zoom,
        muted: t.muted, audible: !!t.audible, sleeping: !!t.sleeping, siteKey: t.siteKey, autoMode: t.autoMode || 'desktop', profileId: t.profileId || '', aiManaged: !!t.aiManaged,
        pref: { ...getSitePref(t.siteKey), incognito: !!t.incognito },
      })),
      focusedId,
    });
  }, 16);
}
const GMAIL_HOST = ['mail', 'google', 'com'].join('.');
const GITHUB_HOST = ['github', 'com'].join('.');
const siteBadges = new Map(); // siteKey -> { count: number, dot: boolean }
const bgMonitors = new Map(); // siteKey -> { view, url, siteKey, title, badgeCount, badgeDot, appBadge, notifyCount }
let gmailPolledCount = null;
let gmailFeedSeeded = false;
let githubPolledCount = null;
let githubFeedSeeded = false;
const githubSeenIds = new Set();
const gmailSeenIds = new Set();
let lastBadgeSig = '';
const lastNotifyAt = new Map();
const prevKnownBadgeCount = new Map();
const prevKnownBadgeDot = new Map();
const activeOsNotifications = new Set();
const DEFAULT_NOTIFY_CFG = { enabled: true, dnd: false, style: 'banner', sound: true, preview: 'always', badge: true, unreadFallback: true, cooldownSec: 12 };
function getNotifyCfg() {
  return Object.assign({}, DEFAULT_NOTIFY_CFG, store?.settings?.notifications || {});
}
function getEffectiveSiteNotify(siteKey) {
  const g = getNotifyCfg();
  const s = siteKey && store?.notifySites ? store.notifySites[siteKey] : null;
  const enabled = g.enabled && (!s || s.enabled !== false);
  const style = (s && s.style && s.style !== 'inherit') ? s.style : g.style;
  const sound = (s && typeof s.sound === 'boolean') ? s.sound : !!g.sound;
  const badge = !!g.badge && (s && typeof s.badge === 'boolean' ? s.badge : true);
  const preview = (s && s.preview && s.preview !== 'inherit') ? s.preview : g.preview;
  return { enabled, dnd: !!g.dnd, style, sound, badge, preview, unreadFallback: !!g.unreadFallback, cooldownSec: Math.max(0, Number(g.cooldownSec) || 0), custom: !!s };
}
function resolveSiteMeta(siteKey, fallbackUrl, fallbackTitle) {
  const s = siteKey && store?.notifySites ? store.notifySites[siteKey] : null;
  const bm = (store?.bookmarks || []).find(b => siteKeyOf(b?.url) === siteKey);
  const bg = store?.badgeBgSites?.[siteKey];
  const url = fallbackUrl || s?.url || bm?.url || bg?.url || (siteKey ? ('https://' + siteKey) : '');
  const title = fallbackTitle || s?.title || bm?.title || bg?.title || siteKey || 'Panvo';
  return { url, title };
}
function getCachedSiteIconImage(siteKey, url) {
  try {
    const host = normHostOf(url) || String(siteKey || '').split('/')[0];
    if (!host) return null;
    const dir = iconCacheDir();
    const key = crypto.createHash('sha1').update(host).digest('hex').slice(0, 16);
    const metaFile = path.join(dir, key + '.json');
    if (!fs.existsSync(metaFile)) return null;
    const meta = JSON.parse(fs.readFileSync(metaFile, 'utf8'));
    if (!meta?.file || /\.svg$/i.test(meta.file)) return null;
    const fp = path.join(dir, meta.file);
    if (!fs.existsSync(fp)) return null;
    const img = nativeImage.createFromPath(fp);
    return img && !img.isEmpty() ? img : null;
  } catch { return null; }
}
function decodeXmlEntities(str) {
  return String(str || '')
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .replace(/\s+/g, ' ').trim();
}
function dispatchSiteNotification(opts = {}) {
  const siteKey = opts.siteKey || siteKeyOf(opts.url) || '';
  const eff = getEffectiveSiteNotify(siteKey);
  const bypass = !!opts.bypassCooldown;
  if (!bypass) {
    if (!eff.enabled) return { ok: false, suppressed: true, reason: 'disabled' };
    if (eff.dnd) return { ok: false, suppressed: true, reason: 'dnd' };
    if (eff.style === 'none') return { ok: false, suppressed: true, reason: 'style-none' };
    const cdMs = eff.cooldownSec * 1000;
    if (cdMs > 0 && siteKey) {
      const prevAt = lastNotifyAt.get(siteKey) || 0;
      if (Date.now() - prevAt < cdMs) return { ok: false, suppressed: true, reason: 'cooldown' };
    }
  } else if (eff.style === 'none') {
    return { ok: false, suppressed: true, reason: 'style-none' };
  }
  if (siteKey && !bypass) lastNotifyAt.set(siteKey, Date.now());
  const meta = resolveSiteMeta(siteKey, opts.url, opts.siteTitle);
  const siteLabel = String(meta.title || siteKey || 'Panvo').trim();
  const rawTitle = String(opts.title || '').trim();
  const rawBody = String(opts.body || '').replace(/\s+/g, ' ').trim();
  const title = (rawTitle || siteLabel).slice(0, 96);
  const subtitle = (rawTitle && rawTitle.toLowerCase() !== siteLabel.toLowerCase()) ? siteLabel.slice(0, 64) : '';
  const winFocused = !!(win && !win.isDestroyed() && win.isFocused());
  let displayBody = rawBody;
  if (eff.preview === 'never') displayBody = '您有一条新消息（已隐藏预览）';
  else if (eff.preview === 'whenActive' && !winFocused) displayBody = '您有一条新消息（窗口未激活时已隐藏预览）';
  else if (!displayBody) displayBody = '来自 ' + siteLabel + ' 的新消息';
  displayBody = displayBody.slice(0, 180);
  const isSilent = opts.silent === true || !eff.sound;
  const onActivate = () => {
    try {
      if (win && !win.isDestroyed()) {
        if (win.isMinimized()) win.restore();
        win.show();
        win.focus();
        if (meta.url) win.webContents.send('notify:focus-site', { siteKey, url: meta.url, title: siteLabel });
      }
    } catch {}
  };
  let osSent = false;
  try {
    if (Notification && Notification.isSupported()) {
      const nOpts = {
        title,
        subtitle: subtitle || undefined,
        body: displayBody,
        silent: isSilent,
        timeoutType: eff.style === 'alert' ? 'never' : 'default',
      };
      const ic = getCachedSiteIconImage(siteKey, meta.url);
      if (ic) nOpts.icon = ic;
      const n = new Notification(nOpts);
      activeOsNotifications.add(n);
      n.on('click', () => { onActivate(); activeOsNotifications.delete(n); });
      n.on('close', () => { activeOsNotifications.delete(n); });
      n.show();
      osSent = true;
    }
  } catch (e) { console.warn('[notify] OS notification failed:', e.message); }
  if (eff.style === 'alert' && win && !win.isDestroyed()) {
    win.webContents.send('notify:inapp-alert', {
      id: 'al-' + Date.now() + '-' + Math.random().toString(36).slice(2, 7),
      siteKey,
      url: meta.url,
      siteTitle: siteLabel,
      title,
      subtitle,
      body: displayBody,
      sticky: true,
      ts: Date.now(),
    });
  }
  return { ok: osSent || eff.style === 'alert', style: eff.style, silent: isSilent, preview: eff.preview, osSent };
}
function parseUnreadFromTitle(rawTitle) {
  const title = String(rawTitle || '').trim();
  if (!title) return { count: 0, dot: false };
  const reList = [
    /^\s*[(\[【]\s*(\d{1,4})\+?\s*[)\]】]/,
    /(?:收件箱|Inbox|未读|Unread|消息|Messages|Mail|邮件|通知|Notifications)\s*[(\[【]\s*(\d{1,4})\+?\s*[)\]】]/i,
    /(\d{1,4})\s*(?:封未读|条未读|条新消息|个未读|unread)/i,
    /[(\[【]\s*(\d{1,3})\+?\s*[)\]】]/,
  ];
  for (const re of reList) {
    const m = title.match(re);
    if (m) {
      const n = parseInt(m[1], 10);
      if (n > 0 && !(n >= 1900 && n <= 2099)) return { count: Math.min(999, n), dot: false };
    }
  }
  if (/^[•●*]\s+/.test(title)) return { count: 0, dot: true };
  return { count: 0, dot: false };
}
const BADGE_HOOK_JS = String.raw`((__NONCE__) => {
  if (window.__panvoBadgeHooked) return;
  window.__panvoBadgeHooked = true;
  const emit = (payload) => {
    try { console.debug('__PANVO_BADGE__:' + __NONCE__ + ':' + JSON.stringify(payload)); } catch {}
  };
  try {
    const origSet = navigator.setAppBadge ? navigator.setAppBadge.bind(navigator) : null;
    const origClr = navigator.clearAppBadge ? navigator.clearAppBadge.bind(navigator) : null;
    navigator.setAppBadge = function(n) {
      if (n === undefined || n === null) emit({ appBadge: -1 });
      else emit({ appBadge: Math.max(0, Math.min(999, Number(n) || 0)) });
      return origSet ? origSet(n) : Promise.resolve();
    };
    navigator.clearAppBadge = function() {
      emit({ appBadge: 0 });
      return origClr ? origClr() : Promise.resolve();
    };
  } catch {}
  try {
    const OrigNotif = window.Notification;
    if (OrigNotif && !OrigNotif.__panvoWrapped) {
      const WrappedNotif = function(title, opts) {
        const o = opts && typeof opts === 'object' ? opts : {};
        emit({
          notify: {
            title: String(title || '').slice(0, 120),
            body: String(o.body || '').slice(0, 240),
            tag: String(o.tag || '').slice(0, 80),
            silent: !!o.silent,
          }
        });
        const shim = Object.create(WrappedNotif.prototype);
        shim.title = String(title || '');
        shim.body = String(o.body || '');
        shim.tag = String(o.tag || '');
        shim.icon = String(o.icon || '');
        shim.data = o.data ?? null;
        shim.silent = !!o.silent;
        shim.onclick = null; shim.onclose = null; shim.onerror = null; shim.onshow = null;
        shim.close = () => { try { if (typeof shim.onclose === 'function') shim.onclose(new Event('close')); } catch {} };
        shim.addEventListener = () => {};
        shim.removeEventListener = () => {};
        shim.dispatchEvent = () => true;
        setTimeout(() => { try { if (typeof shim.onshow === 'function') shim.onshow(new Event('show')); } catch {} }, 0);
        return shim;
      };
      WrappedNotif.prototype = OrigNotif.prototype;
      Object.defineProperty(WrappedNotif, 'permission', { get: () => OrigNotif.permission });
      if (OrigNotif.requestPermission) WrappedNotif.requestPermission = OrigNotif.requestPermission.bind(OrigNotif);
      WrappedNotif.__panvoWrapped = true;
      window.Notification = WrappedNotif;
    }
  } catch {}
  try {
    const hn = (location.hostname || '').toLowerCase();
    const isDouyin = hn === 'douyin.com' || hn.endsWith('.douyin.com');
    const isBili = hn === 'bilibili.com' || hn.endsWith('.bilibili.com');
    if (isDouyin || isBili) {
      let lastSig = '';
      const scanDomBadge = () => {
        if (document.hidden) return;
        let count = 0, dot = false;
        if (isDouyin) {
          const headerRoot = document.querySelector('#douyin-header, header, [data-e2e="douyin-header"]');
          if (!headerRoot) return;
          const candSet = new Set();
          if (headerRoot) {
            headerRoot.querySelectorAll('[data-e2e*="im"],[data-e2e*="notice"],[data-e2e*="message"],[aria-label*="私信"],[aria-label*="通知"],[aria-label*="消息"]').forEach(el => candSet.add(el));
            headerRoot.querySelectorAll('a,button,div,span,p,li').forEach(el => {
              if (el.children.length > 2) return;
              const txt = (el.getAttribute('aria-label') || el.textContent || '').trim();
              if (!txt || txt.length > 16 || !/^(私信|通知|消息)$/.test(txt.replace(/\d+\+?/g, '').trim())) return;
              let box = el;
              for (let k = 0; k < 3 && box.parentElement; k++) {
                const pr = box.parentElement.getBoundingClientRect();
                if (pr.width > 0 && pr.width <= 140 && pr.height > 0 && pr.height <= 96) box = box.parentElement;
                else break;
              }
              candSet.add(box);
            });
          }
          candSet.forEach(scope => {
            scope.querySelectorAll('span,div,sup,i,em,p').forEach(b => {
              if (b.children.length > 0) return;
              const r = b.getBoundingClientRect();
              if (r.width === 0 || r.height === 0 || r.width > 64 || r.height > 44) return;
              const bt = (b.textContent || '').trim();
              if (/^\d{1,3}\+?$/.test(bt)) {
                const n = Math.min(999, parseInt(bt, 10) || 0);
                if (n > 0) count = Math.max(count, n);
              } else if (!bt) {
                const cs = getComputedStyle(b);
                const w = parseFloat(cs.width) || 0, h = parseFloat(cs.height) || 0;
                const m = (cs.backgroundColor || '').match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/);
                if (w >= 4 && w <= 16 && h >= 4 && h <= 16 && m && +m[1] >= 170 && +m[2] <= 115 && +m[3] <= 135) dot = true;
              }
            });
          });
        } else if (isBili) {
          const links = document.querySelectorAll('a[href*="message.bilibili.com"],.header-entry-mini');
          links.forEach(el => {
            const nums = el.querySelectorAll('.num,.red-num,.bili-badge,[class*="num"]');
            nums.forEach(nEl => {
              const bt = (nEl.textContent || '').trim();
              if (/^\d{1,3}\+?$/.test(bt)) {
                const n = Math.min(999, parseInt(bt, 10) || 0);
                if (n > 0) count = Math.max(count, n);
              }
            });
          });
        }
        const sig = count + ':' + (dot ? 1 : 0);
        if (sig !== lastSig) { lastSig = sig; emit({ domBadge: count, domDot: dot }); }
      };
      const runIdleScan = () => {
        if (document.hidden) return;
        if (typeof requestIdleCallback === 'function') requestIdleCallback(scanDomBadge, { timeout: 1500 });
        else scanDomBadge();
      };
      setInterval(runIdleScan, 5000);
      setTimeout(runIdleScan, 3500);
    }
  } catch {}
})`;
function getBadgesPayload() {
  const badges = {};
  for (const [k, v] of siteBadges.entries()) {
    if (v && (v.count > 0 || v.dot) && getEffectiveSiteNotify(k).badge) {
      badges[k] = { count: v.count || 0, dot: !!v.dot };
    }
  }
  return { badges, bgSites: store?.badgeBgSites || {}, notifySites: store?.notifySites || {} };
}
function broadcastBadges(force = false) {
  if (!win || win.isDestroyed()) return;
  const payload = getBadgesPayload();
  const sig = JSON.stringify(payload);
  if (!force && sig === lastBadgeSig) return;
  lastBadgeSig = sig;
  win.webContents.send('badges-updated', payload);
}
function persistSiteBadge(siteKey, val) {
  if (!store) return;
  store.siteBadges = store.siteBadges || {};
  const prev = store.siteBadges[siteKey];
  if (val && (val.count > 0 || val.dot)) {
    if (!prev || prev.count !== val.count || !!prev.dot !== !!val.dot) {
      store.siteBadges[siteKey] = { count: val.count || 0, dot: !!val.dot };
      saveStore();
    }
  } else if (prev) {
    delete store.siteBadges[siteKey];
    saveStore();
  }
}
function recomputeSiteBadge(siteKey) {
  if (!siteKey) return;
  let bestCount = 0, hasDot = false, hasLiveSource = false, isSiteFocused = false;
  for (const t of wins.values()) {
    if (t.incognito || t.siteKey !== siteKey) continue;
    hasLiveSource = true;
    if (t.id === focusedId && win && !win.isDestroyed() && win.isFocused()) isSiteFocused = true;
    if (typeof t.appBadge === 'number' && t.appBadge > 0) bestCount = Math.max(bestCount, t.appBadge);
    else if (t.appBadge === -1) hasDot = true;
    if (t.badgeCount > 0) bestCount = Math.max(bestCount, t.badgeCount);
    if (t.domBadge > 0) bestCount = Math.max(bestCount, t.domBadge);
    if (t.apiBadge > 0) bestCount = Math.max(bestCount, t.apiBadge);
    if (t.badgeDot || t.domDot) hasDot = true;
    if (t.notifyCount > 0) bestCount = Math.max(bestCount, t.notifyCount);
  }
  if (siteKey === GITHUB_HOST && typeof githubPolledCount === 'number') {
    hasLiveSource = true;
    bestCount = Math.max(bestCount, githubPolledCount);
  }
  if (!hasLiveSource) {
    const bg = bgMonitors.get(siteKey);
    if (bg && bg._loaded) {
      hasLiveSource = true;
      if (typeof bg.appBadge === 'number' && bg.appBadge > 0) bestCount = Math.max(bestCount, bg.appBadge);
      else if (bg.appBadge === -1) hasDot = true;
      if (bg.badgeCount > 0) bestCount = Math.max(bestCount, bg.badgeCount);
      if (bg.domBadge > 0) bestCount = Math.max(bestCount, bg.domBadge);
      if (bg.badgeDot || bg.domDot) hasDot = true;
      if (bg.notifyCount > 0) bestCount = Math.max(bestCount, bg.notifyCount);
    } else if (siteKey === GMAIL_HOST && typeof gmailPolledCount === 'number') {
      hasLiveSource = true;
      bestCount = Math.max(bestCount, gmailPolledCount);
    } else if (siteKey === GITHUB_HOST && typeof githubPolledCount === 'number') {
      hasLiveSource = true;
      bestCount = Math.max(bestCount, githubPolledCount);
    } else {
      const cached = store?.siteBadges?.[siteKey];
      if (cached && (cached.count > 0 || cached.dot)) {
        siteBadges.set(siteKey, { count: Number(cached.count) || 0, dot: !!cached.dot });
      }
      broadcastBadges();
      return;
    }
  }
  const hadPrev = prevKnownBadgeCount.has(siteKey);
  const prevCount = hadPrev ? prevKnownBadgeCount.get(siteKey) : bestCount;
  const prevDot = prevKnownBadgeDot.has(siteKey) ? prevKnownBadgeDot.get(siteKey) : hasDot;
  prevKnownBadgeCount.set(siteKey, bestCount);
  prevKnownBadgeDot.set(siteKey, hasDot);
  const countUp = hadPrev && bestCount > prevCount;
  const dotUp = hadPrev && !prevDot && hasDot && bestCount === 0;
  if ((countUp || dotUp) && !isSiteFocused) {
    const eff = getEffectiveSiteNotify(siteKey);
    if (eff.unreadFallback) {
      const delta = countUp ? (bestCount - prevCount) : 1;
      dispatchSiteNotification({
        siteKey,
        title: resolveSiteMeta(siteKey).title,
        body: countUp ? ('新增 ' + delta + ' 条未读消息（当前共 ' + bestCount + ' 条）') : '收到新的未读消息提醒',
        source: 'unread-delta',
      });
    }
  }
  if (bestCount > 0 || hasDot) {
    const val = { count: bestCount, dot: bestCount === 0 && hasDot };
    siteBadges.set(siteKey, val);
    persistSiteBadge(siteKey, val);
  } else {
    siteBadges.delete(siteKey);
    persistSiteBadge(siteKey, null);
  }
  broadcastBadges();
}
function attachBadgeHooks(wc, targetObj, getSiteKey, isFocusedFn) {
  const hookNonce = crypto.randomBytes(8).toString('hex');
  const pwdPrefix = `__PANVO_PWD__:${hookNonce}:`;
  const badgePrefix = `__PANVO_BADGE__:${hookNonce}:`;
  try {
    const skInit = getSiteKey();
    if (skInit && (skInit.includes('douyin.com') || skInit.includes('bilibili.com') || bgMonitors.has(skInit))) {
      wc.setBackgroundThrottling(false);
    }
  } catch {}
  wc.on('dom-ready', () => {
    if ('_loaded' in targetObj) targetObj._loaded = true;
    wc.executeJavaScript(`(${BADGE_HOOK_JS})(${JSON.stringify(hookNonce)});`).catch(() => {});
    if (store?.settings?.passwordSave !== false && !targetObj.incognito && !targetObj.aiManaged) {
      wc.executeJavaScript(`(${PWD_CAPTURE_JS})(${JSON.stringify(hookNonce)});`).catch(() => {});
    }
    const parsed = parseUnreadFromTitle(wc.getTitle());
    targetObj.badgeCount = parsed.count;
    targetObj.badgeDot = parsed.dot;
    recomputeSiteBadge(getSiteKey());
  });
  wc.on('console-message', (ev, level, msg) => {
    const text = typeof ev === 'object' && ev && typeof ev.message === 'string' ? ev.message : String(msg || '');
    if (text.startsWith(pwdPrefix)) {
      if (store?.settings?.passwordSave === false || targetObj.incognito || targetObj.aiManaged) return;
      try { handleCapturedPassword(JSON.parse(text.slice(pwdPrefix.length)), wc); } catch {}
      return;
    }
    if (!text.startsWith(badgePrefix)) return;
    try {
      const d = JSON.parse(text.slice(badgePrefix.length));
      const sk = getSiteKey();
      if ('_loaded' in targetObj) targetObj._loaded = true;
      if (typeof d.appBadge === 'number') targetObj.appBadge = d.appBadge;
      if (typeof d.domBadge === 'number') targetObj.domBadge = d.domBadge;
      if (typeof d.domDot === 'boolean') targetObj.domDot = d.domDot;
      if (d.notify) {
        const focused = isFocusedFn() && !!(win && !win.isDestroyed() && win.isFocused());
        if (!focused) targetObj.notifyCount = Math.min(99, (targetObj.notifyCount || 0) + 1);
        const payload = typeof d.notify === 'object' ? d.notify : { title: '', body: '' };
        let curUrl = targetObj.url || '';
        try { if (!wc.isDestroyed()) curUrl = wc.getURL() || curUrl; } catch {}
        dispatchSiteNotification({
          siteKey: sk,
          url: curUrl,
          siteTitle: targetObj.title || '',
          title: payload.title,
          body: payload.body,
          tag: payload.tag,
          silent: !!payload.silent,
          source: 'web-notification',
        });
      }
      recomputeSiteBadge(sk);
    } catch {}
  });
}

function encPwd(raw) {
  const s = String(raw || '');
  if (safeStorage.isEncryptionAvailable()) {
    try { return { enc: safeStorage.encryptString(s).toString('base64') }; } catch {}
  }
  return null;
}
function decPwd(item) {
  if (!item) return '';
  if (item.enc && safeStorage.isEncryptionAvailable()) {
    try { return safeStorage.decryptString(Buffer.from(item.enc, 'base64')); } catch {}
  }
  return String(item.password || '');
}
function publicPwdList() {
  return (store?.passwords || []).map(p => ({
    id: p.id, host: p.host, username: p.username, password: decPwd(p), updatedAt: p.updatedAt, keychain: !!p.keychain,
  })).filter(p => p.host && p.username && p.password);
}
function publicPwdMetaList() {
  return (store?.passwords || [])
    .filter(p => p && p.host && p.username && (p.enc || p.password))
    .map(p => ({ id: p.id, host: p.host, username: p.username, updatedAt: p.updatedAt, keychain: !!p.keychain }));
}
function quoteSecArg(s) {
  return '"' + String(s || '').replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/[\r\n]/g, '') + '"';
}
function syncMacKeychain(host, username, password) {
  if (!isMac || store?.settings?.passwordKeychainSync === false) return;
  if (!host || !username || !password) return;
  const child = execFile('/usr/bin/security', ['-i'], { timeout: 4000 }, () => {});
  if (child && child.stdin) {
    const line = `add-internet-password -U -a ${quoteSecArg(username)} -s ${quoteSecArg(host)} -r htps -l ${quoteSecArg('Panvo (' + host + ')')} -w ${quoteSecArg(password)}\n`;
    try { child.stdin.end(line); } catch {}
  }
}
function deleteMacKeychain(host, username) {
  if (!isMac || !host || !username) return;
  execFile('/usr/bin/security', ['delete-internet-password', '-a', String(username), '-s', String(host)], { timeout: 4000 }, () => {});
}
function findInMacKeychain(rawHost) {
  return new Promise(resolve => {
    if (!isMac) return resolve({ ok: false, error: '仅 macOS 支持系统钥匙串' });
    const host = String(rawHost || '').trim().replace(/^https?:\/\//i, '').replace(/\/.*$/, '').toLowerCase();
    if (!host) return resolve({ ok: false, error: '请输入网站域名' });
    const rd = rootDomainOf('https://' + host);
    const candidates = rd && rd !== host ? [host, rd] : [host];
    const tryOne = idx => {
      if (idx >= candidates.length) return resolve({ ok: false, error: '系统钥匙串中未找到该网站的密码' });
      const h = candidates[idx];
      execFile('/usr/bin/security', ['find-internet-password', '-s', h, '-g'], { timeout: 15000 }, (err, stdout, stderr) => {
        const out = String(stdout || '') + '\n' + String(stderr || '');
        const um = out.match(/"acct"<blob>="([^"]*)"/);
        const pm = out.match(/password:\s*"([^"]*)"/);
        if (!err && pm && pm[1]) {
          return resolve({ ok: true, host: h, username: um ? um[1] : '', password: pm[1] });
        }
        tryOne(idx + 1);
      });
    };
    tryOne(0);
  });
}
function upsertPassword({ host, username, password, syncKeychain = true }) {
  if (!host || !username || !password) return { ok: false };
  const normHost = String(host).trim().replace(/^https?:\/\//i, '').replace(/\/.*$/, '').toLowerCase();
  const list = Array.isArray(store.passwords) ? store.passwords : (store.passwords = []);
  const idx = list.findIndex(x => x.host === normHost && x.username === username);
  const encObj = encPwd(password);
  if (!encObj) return { ok: false, error: '系统加密存储不可用，已拒绝明文保存密码' };
  const useKc = isMac && store?.settings?.passwordKeychainSync !== false && syncKeychain !== false;
  if (idx >= 0) {
    delete list[idx].password; delete list[idx].enc;
    Object.assign(list[idx], encObj, { updatedAt: Date.now(), keychain: useKc || !!list[idx].keychain });
  } else {
    list.unshift({ id: 'pw' + Date.now() + Math.floor(Math.random() * 99), host: normHost, username, ...encObj, updatedAt: Date.now(), keychain: useKc });
  }
  const rd = rootDomainOf('https://' + normHost);
  if (Array.isArray(store.passwordNeverHosts)) {
    store.passwordNeverHosts = store.passwordNeverHosts.filter(h => h !== normHost && (!rd || h !== rd));
  }
  if (useKc) syncMacKeychain(normHost, username, password);
  saveStore();
  try { win?.webContents.send('pwd-updated'); } catch {}
  return { ok: true, list: publicPwdMetaList() };
}
const PWD_CAPTURE_JS = [
  '((__NONCE__) => {',
  '  if (window.__panvoPwdHook) return; window.__panvoPwdHook = true;',
  '  const UK = "__panvo_pw_u";',
  '  let lastSent = "", memPwd = "";',
  '  const isUserField = el => {',
  '    if (!el || el.tagName !== "INPUT" || el.disabled) return false;',
  '    const t = (el.type || "text").toLowerCase();',
  '    if (!["text", "email", "tel"].includes(t)) return false;',
  '    const sig = ((el.name || "") + " " + (el.id || "") + " " + (el.autocomplete || "") + " " + (el.placeholder || "")).toLowerCase();',
  '    if (/search|otp|code|captcha|verify|pin/.test(sig)) return false;',
  '    return true;',
  '  };',
  '  const rememberInputs = () => {',
  '    try {',
  '      const pw = [...document.querySelectorAll("input[type=\\"password\\"]:not([disabled])")].find(x => x.value);',
  '      if (pw && pw.value) memPwd = pw.value;',
  '      const uEl = [...document.querySelectorAll("input")].filter(isUserField).find(x => x.value && x.value.trim());',
  '      if (uEl && uEl.value.trim()) sessionStorage.setItem(UK, JSON.stringify({ v: uEl.value.trim(), t: Date.now() }));',
  '    } catch {}',
  '  };',
  '  const findCreds = (prefForm) => {',
  '    const scope = prefForm || document;',
  '    const pws = [...scope.querySelectorAll("input[type=\\"password\\"]:not([disabled])")].filter(x => x.value);',
  '    const pw = pws[0] || [...document.querySelectorAll("input[type=\\"password\\"]:not([disabled])")].find(x => x.value);',
  '    let password = pw ? pw.value : "";',
  '    let username = "";',
  '    if (pw) {',
  '      const form = pw.closest("form") || scope;',
  '      const all = [...form.querySelectorAll("input:not([type=\\"hidden\\"]):not([type=\\"submit\\"]):not([type=\\"button\\"]):not([type=\\"checkbox\\"]):not([type=\\"radio\\"])")];',
  '      const idx = all.indexOf(pw);',
  '      const cand = (idx > 0 ? all.slice(0, idx).reverse() : all.slice().reverse()).find(el => isUserField(el) && el.value && el.value.trim());',
  '      if (cand) username = cand.value.trim();',
  '    }',
  '    if (!username) {',
  '      const anyU = [...document.querySelectorAll("input")].find(el => isUserField(el) && el.value && el.value.trim());',
  '      if (anyU) username = anyU.value.trim();',
  '    }',
  '    if (!username) {',
  '      try { const raw = sessionStorage.getItem(UK); if (raw) { const o = JSON.parse(raw); if (o && o.v && Date.now() - o.t < 300000) username = o.v; } } catch {}',
  '    }',
  '    if (!password) password = memPwd || "";',
  '    if (!username || !password || username === password) return null;',
  '    return { host: location.hostname, url: location.href, username, password };',
  '  };',
  '  const emitCreds = (prefForm) => {',
  '    const c = findCreds(prefForm);',
  '    if (!c) return;',
  '    const sig = c.host + "|" + c.username + "|" + c.password;',
  '    if (sig === lastSent) return;',
  '    lastSent = sig;',
  '    memPwd = "";',
  '    console.debug("__PANVO_PWD__:" + __NONCE__ + ":" + JSON.stringify(c));',
  '  };',
  '  document.addEventListener("input", rememberInputs, true);',
  '  document.addEventListener("change", rememberInputs, true);',
  '  document.addEventListener("submit", e => emitCreds(e.target), true);',
  '  document.addEventListener("click", e => {',
  '    const btn = e.target && e.target.closest ? e.target.closest("button,[type=\\"submit\\"],[role=\\"button\\"],input[type=\\"button\\"]") : null;',
  '    if (btn) { rememberInputs(); setTimeout(() => emitCreds(btn.closest("form")), 40); }',
  '  }, true);',
  '  document.addEventListener("keydown", e => {',
  '    if (e.key === "Enter" && e.target && e.target.tagName === "INPUT") { rememberInputs(); setTimeout(() => emitCreds(e.target.closest("form")), 40); }',
  '  }, true);',
  '  window.addEventListener("pagehide", () => emitCreds(null));',
  '})'
].join('\n');
function handleCapturedPassword(d, wc) {
  if (!d || !d.host || !d.username || !d.password) return;
  const host = String(d.host).trim().toLowerCase();
  if (wc && !wc.isDestroyed()) {
    try {
      const actualHost = new URL(wc.getURL()).hostname.toLowerCase();
      if (actualHost && actualHost !== host) return;
    } catch { return; }
  }
  const rd = rootDomainOf('https://' + host);
  const never = store.passwordNeverHosts || [];
  if (never.includes(host) || (rd && never.includes(rd))) return;
  const list = publicPwdList();
  const sameSite = list.filter(p => p.host === host || (rd && rootDomainOf('https://' + p.host) === rd));
  const exact = sameSite.find(p => p.username === d.username);
  if (exact && exact.password === d.password) return;
  showPwdPrompt({ mode: exact ? 'update' : 'save', host, username: d.username, password: d.password });
}
function stopBgMonitor(siteKey) {
  const bg = bgMonitors.get(siteKey);
  if (!bg) return;
  bgMonitors.delete(siteKey);
  try { if (win && !win.isDestroyed() && bg.view) win.contentView.removeChildView(bg.view); } catch {}
  try {
    if (bg.view?.webContents && !bg.view.webContents.isDestroyed()) {
      bg.view.webContents.removeAllListeners();
      bg.view.webContents.close();
    }
  } catch {}
  bg.view = null;
}
function startBgMonitor(siteKey, url) {
  if (!siteKey || !url || bgMonitors.has(siteKey) || !win || win.isDestroyed()) return;
  const view = new WebContentsView({ webPreferences: { partition: PARTITION, contextIsolation: true, nodeIntegration: false, sandbox: true, backgroundThrottling: false } });
  view.setVisible(false);
  view.setBounds({ x: -2000, y: -2000, width: 1024, height: 700 });
  win.contentView.addChildView(view);
  const wc = view.webContents;
  try { wc.setAudioMuted(true); } catch {}
  const bg = { view, url, siteKey, title: '', badgeCount: 0, badgeDot: false, appBadge: null, notifyCount: 0, _loaded: false };
  bgMonitors.set(siteKey, bg);
  attachBadgeHooks(wc, bg, () => bg.siteKey, () => false);
  wc.on('did-finish-load', () => { bg._loaded = true; recomputeSiteBadge(bg.siteKey); });
  wc.on('page-title-updated', (e, title) => {
    bg._loaded = true;
    bg.title = title;
    const parsed = parseUnreadFromTitle(title);
    bg.badgeCount = parsed.count;
    bg.badgeDot = parsed.dot;
    recomputeSiteBadge(bg.siteKey);
  });
  wc.loadURL(normalizeInput(url)).catch(() => {});
}
function syncBgMonitors() {
  const wanted = store?.badgeBgSites || {};
  const openKeys = new Set([...wins.values()].filter(t => !t.incognito && t.siteKey).map(t => t.siteKey));
  for (const sk of [...bgMonitors.keys()]) {
    if (!wanted[sk] || openKeys.has(sk)) stopBgMonitor(sk);
  }
  for (const [sk, info] of Object.entries(wanted)) {
    if (!openKeys.has(sk) && info?.url) startBgMonitor(sk, info.url);
  }
}
async function pollGmailUnread() {
  const hasGmailBm = (store?.bookmarks || []).some(b => normHostOf(b?.url) === GMAIL_HOST) || !!store?.notifySites?.[GMAIL_HOST];
  if (!hasGmailBm) { if (gmailPolledCount) { gmailPolledCount = 0; recomputeSiteBadge(GMAIL_HOST); } return; }
  const openGmail = [...wins.values()].some(t => !t.incognito && t.siteKey === GMAIL_HOST);
  if (openGmail || bgMonitors.has(GMAIL_HOST)) return;
  try {
    const ses = session.fromPartition(PARTITION);
    const fetcher = typeof ses.fetch === 'function' ? ses.fetch.bind(ses) : null;
    if (!fetcher) return;
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 8000);
    const res = await fetcher('https://' + GMAIL_HOST + '/mail/feed/atom', { signal: ctrl.signal, redirect: 'follow' });
    clearTimeout(timer);
    if (!res.ok) return;
    const xml = await res.text();
    const entries = [];
    const entryRe = /<entry>([\s\S]*?)<\/entry>/gi;
    let em;
    while ((em = entryRe.exec(xml)) !== null) {
      const block = em[1];
      const idM = block.match(/<id>([\s\S]*?)<\/id>/i);
      const titleM = block.match(/<title>([\s\S]*?)<\/title>/i);
      const sumM = block.match(/<summary>([\s\S]*?)<\/summary>/i);
      const authM = block.match(/<author>[\s\S]*?<name>([\s\S]*?)<\/name>[\s\S]*?<\/author>/i);
      const eid = decodeXmlEntities(idM?.[1] || '');
      if (eid) entries.push({ id: eid, title: decodeXmlEntities(titleM?.[1] || '新邮件'), summary: decodeXmlEntities(sumM?.[1] || ''), author: decodeXmlEntities(authM?.[1] || '') });
    }
    if (!gmailFeedSeeded) {
      entries.forEach(it => gmailSeenIds.add(it.id));
      gmailFeedSeeded = true;
    } else {
      const fresh = entries.filter(it => !gmailSeenIds.has(it.id));
      fresh.forEach(it => gmailSeenIds.add(it.id));
      if (gmailSeenIds.size > 200) {
        const keep = [...gmailSeenIds].slice(-120);
        gmailSeenIds.clear(); keep.forEach(k => gmailSeenIds.add(k));
      }
      fresh.slice(0, 2).forEach((it, idx) => {
        dispatchSiteNotification({
          siteKey: GMAIL_HOST,
          url: 'https://' + GMAIL_HOST,
          siteTitle: 'Gmail',
          title: it.author ? (it.author + ' · ' + it.title) : it.title,
          body: it.summary || '您收到一封新邮件',
          source: 'gmail-atom',
          bypassCooldown: idx > 0,
        });
      });
    }
    const m = xml.match(/<fullcount>(\d+)<\/fullcount>/i);
    if (m) {
      const n = Math.min(999, parseInt(m[1], 10) || 0);
      if (n !== gmailPolledCount) { gmailPolledCount = n; recomputeSiteBadge(GMAIL_HOST); }
    }
  } catch {}
}
const BILI_HOST = ['bilibili', 'com'].join('.');
const BILI_API_HOST = ['api', 'bilibili', 'com'].join('.');
const BILI_VC_HOST = ['api', 'vc', 'bilibili', 'com'].join('.');
let biliPrevCounts = null;
async function pollOpenBilibiliUnread() {
  const biliWins = [...wins.values()].filter(t => !t.incognito && !t.sleeping && (t.siteKey === BILI_HOST || String(t.siteKey || '').endsWith('.' + BILI_HOST)));
  if (!biliWins.length) { biliPrevCounts = null; return; }
  try {
    const ses = session.fromPartition(PARTITION);
    const fetcher = typeof ses.fetch === 'function' ? ses.fetch.bind(ses) : null;
    if (!fetcher) return;
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 7000);
    const [r1, r2] = await Promise.all([
      fetcher('https://' + BILI_API_HOST + '/x/msgfeed/unread', { signal: ctrl.signal }).then(r => r.ok ? r.json() : null).catch(() => null),
      fetcher('https://' + BILI_VC_HOST + '/session_svr/v1/session_svr/single_unread', { signal: ctrl.signal }).then(r => r.ok ? r.json() : null).catch(() => null),
    ]);
    clearTimeout(timer);
    const d1 = r1?.code === 0 ? (r1.data || {}) : null;
    const d2 = r2?.code === 0 ? (r2.data || {}) : null;
    if (!d1 && !d2) return;
    const dm = (Number(d2?.unfollow_unread) || 0) + (Number(d2?.follow_unread) || 0);
    const replyAt = (Number(d1?.reply) || 0) + (Number(d1?.at) || 0) + (Number(d1?.sys_msg) || 0);
    const likeCnt = Number(d1?.like) || 0;
    const total = Math.min(999, dm + replyAt + likeCnt);
    const anyFocused = biliWins.some(t => t.id === focusedId && win && !win.isDestroyed() && win.isFocused());
    if (biliPrevCounts && !anyFocused) {
      const newDm = dm - biliPrevCounts.dm;
      const newReply = replyAt - biliPrevCounts.replyAt;
      if (newDm > 0 || newReply > 0) {
        const parts = [];
        if (newDm > 0) parts.push(newDm + ' 条新私信');
        if (newReply > 0) parts.push(newReply + ' 条回复/@提醒');
        dispatchSiteNotification({
          siteKey: biliWins[0].siteKey,
          url: biliWins[0].url || ('https://www.' + BILI_HOST),
          siteTitle: '哔哩哔哩',
          title: '哔哩哔哩 · 新消息提醒',
          body: '收到 ' + parts.join('、') + '（当前共 ' + total + ' 条未读）',
          source: 'bili-open-poll',
        });
      }
    }
    biliPrevCounts = { dm, replyAt, total };
    const keys = new Set();
    biliWins.forEach(t => { t.apiBadge = total; if (t.siteKey) keys.add(t.siteKey); });
    keys.forEach(sk => recomputeSiteBadge(sk));
  } catch {}
}
async function pollGithubUnread() {
  const hasGh = (store?.bookmarks || []).some(b => normHostOf(b?.url) === GITHUB_HOST) || !!store?.notifySites?.[GITHUB_HOST] || [...wins.values()].some(t => !t.incognito && t.siteKey === GITHUB_HOST);
  if (!hasGh) { if (githubPolledCount) { githubPolledCount = 0; recomputeSiteBadge(GITHUB_HOST); } return; }
  try {
    const ses = session.fromPartition(PARTITION);
    const fetcher = typeof ses.fetch === 'function' ? ses.fetch.bind(ses) : null;
    if (!fetcher) return;
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 9000);
    const res = await fetcher('https://' + GITHUB_HOST + '/notifications?query=is%3Aunread', { signal: ctrl.signal, redirect: 'follow' });
    clearTimeout(timer);
    if (!res.ok) return;
    if (String(res.url || '').includes('/login')) return;
    const html = await res.text();
    if (!html || (/Sign in to GitHub/i.test(html) && !/notifications-list/i.test(html))) return;
    const items = [];
    const itemRe = /<li[^>]*data-notification-id="(\d+)"[^>]*>([\s\S]*?)<\/li>/gi;
    let m;
    while ((m = itemRe.exec(html)) !== null) {
      const nid = m[1];
      const block = m[2];
      const hrefM = block.match(/<a[^>]*class="[^"]*notification-list-item-link[^"]*"[^>]*href="([^"]+)"/i) || block.match(/href="(\/[^"\s]+\/(?:issues|pull|discussions|releases|commit)\/[^"\s]+)"/i);
      const rawHref = hrefM ? decodeXmlEntities(hrefM[1]) : '/notifications';
      const itemUrl = rawHref.startsWith('http') ? rawHref : ('https://' + GITHUB_HOST + rawHref);
      const repoM = rawHref.match(/^\/([^/]+\/[^/]+)\//);
      const repo = repoM ? repoM[1] : '';
      const titleM = block.match(/<(?:p|span)[^>]*class="[^"]*markdown-title[^"]*"[^>]*>([\s\S]*?)<\/(?:p|span)>/i);
      const rawTitle = titleM ? titleM[1].replace(/<[^>]+>/g, ' ') : '';
      const title = decodeXmlEntities(rawTitle) || '您有一条新的 GitHub 通知';
      items.push({ id: nid, url: itemUrl, repo, title });
    }
    let unreadCount = items.length;
    const cntM = html.match(/Inbox[\s\S]{0,240}?<span[^>]*class="[^"]*Counter[^"]*"[^>]*>\s*(\d+)\+?\s*<\/span>/i) || html.match(/aria-label="(\d+) unread notification/i);
    if (cntM) unreadCount = Math.max(unreadCount, Math.min(999, parseInt(cntM[1], 10) || 0));
    if (/All caught up|No unread notifications/i.test(html) && !items.length) unreadCount = 0;
    const anyGhFocused = [...wins.values()].some(t => !t.incognito && t.siteKey === GITHUB_HOST && t.id === focusedId && win && !win.isDestroyed() && win.isFocused());
    if (!githubFeedSeeded) {
      items.forEach(it => githubSeenIds.add(it.id));
      githubFeedSeeded = true;
    } else if (!anyGhFocused) {
      const fresh = items.filter(it => !githubSeenIds.has(it.id));
      fresh.forEach(it => githubSeenIds.add(it.id));
      if (githubSeenIds.size > 300) {
        const keep = [...githubSeenIds].slice(-180);
        githubSeenIds.clear(); keep.forEach(k => githubSeenIds.add(k));
      }
      fresh.slice(0, 2).forEach((it, idx) => {
        dispatchSiteNotification({
          siteKey: GITHUB_HOST,
          url: it.url,
          siteTitle: 'GitHub',
          title: it.repo ? ('GitHub · ' + it.repo) : 'GitHub 新通知',
          body: it.title,
          source: 'github-poll',
          bypassCooldown: idx > 0,
        });
      });
    } else {
      items.forEach(it => githubSeenIds.add(it.id));
    }
    if (unreadCount !== githubPolledCount) {
      githubPolledCount = unreadCount;
      recomputeSiteBadge(GITHUB_HOST);
    }
  } catch {}
}
function isMobileActive(t, pref) {
  const p = pref || getSitePref(t?.siteKey);
  return p.browseMode === 'mobile' || (p.browseMode === 'auto' && t?.autoMode === 'mobile');
}
function applyInstantFit(t, availW) {
  if (!t || !t.view || t.view.webContents.isDestroyed() || availW < 200) return;
  if (t.aiManaged) return;
  const pref = getSitePref(t.siteKey);
  if (!pref.autoFit) return;
  const baseZoom = Math.min(2.5, Math.max(0.5, Number(pref.zoom) || 1));
  if (isMobileActive(t, pref) && t.isMobileViewport) {
    if (Math.abs((t.effectiveZoom || t.zoom || 1) - baseZoom) >= 0.015) {
      t.effectiveZoom = baseZoom;
      try { t.view.webContents.setZoomFactor(baseZoom); } catch {}
    }
    return;
  }
  if (!t.naturalContentW) return;
  const neededW = t.naturalContentW * baseZoom;
  const targetZoom = neededW > availW + 12
    ? Math.max(0.58, Math.min(baseZoom, +((availW - 4) / t.naturalContentW).toFixed(2)))
    : baseZoom;
  if (Math.abs((t.effectiveZoom || t.zoom || 1) - targetZoom) >= 0.015) {
    t.effectiveZoom = targetZoom;
    try { t.view.webContents.setZoomFactor(targetZoom); } catch {}
  }
}
async function applyAutoFit(t) {
  if (!t || !t.view || t.view.webContents.isDestroyed()) return;
  const wc = t.view.webContents;
  if (t.aiManaged) {
    try { wc.setZoomFactor(t.aiPip ? 0.36 : 1); } catch {}
    return;
  }
  const pref = getSitePref(t.siteKey);
  const baseZoom = Math.min(2.5, Math.max(0.5, Number(pref.zoom) || 1));
  if (!pref.autoFit || !t.bounds || t.bounds.width < 200) {
    t.effectiveZoom = baseZoom;
    try { wc.setZoomFactor(baseZoom); } catch {}
    sendState();
    return;
  }
  try {
    const curZoom = wc.getZoomFactor() || 1;
    const m = await wc.executeJavaScript(`(() => {
      const vw = window.innerWidth || 0;
      const de = document.documentElement, bd = document.body;
      const vpMeta = document.querySelector('meta[name="viewport"]')?.getAttribute('content') || '';
      const hasMobileVp = /width\\s*=\\s*device-width/i.test(vpMeta);
      let sw = Math.max(de ? de.scrollWidth : 0, bd ? bd.scrollWidth : 0);
      const sels = 'body > *, #app > *, #i_cecream > *, header, nav, main, [class*="header"], [class*="layout"], [class*="container"], [class*="wrapper"]';
      const nodes = document.querySelectorAll(sels);
      const cap = Math.min(nodes.length, 60);
      for (let i = 0; i < cap; i++) {
        const el = nodes[i];
        const r = el.getBoundingClientRect();
        if (r.width < 200 || r.height < 20) continue;
        const st = getComputedStyle(el);
        if (st.position === 'fixed' && r.width <= vw) continue;
        let clipped = false, p = el.parentElement;
        while (p && p !== de && p !== bd) {
          const ox = getComputedStyle(p).overflowX;
          if (ox === 'hidden' || ox === 'clip' || ox === 'auto' || ox === 'scroll') { clipped = true; break; }
          p = p.parentElement;
        }
        if (clipped) continue;
        const mw = parseFloat(st.minWidth) || 0;
        sw = Math.max(sw, Math.ceil(r.right), Math.ceil(mw));
      }
      return { vw, sw, hasMobileVp };
    })()`).catch(() => null);
    if (m && m.vw > 200) {
      t.isMobileViewport = !!m.hasMobileVp;
      if (isMobileActive(t, pref) && m.hasMobileVp) {
        t.naturalContentW = 0;
        if (Math.abs(curZoom - baseZoom) >= 0.02) {
          t.effectiveZoom = baseZoom;
          wc.setZoomFactor(baseZoom);
        }
        sendState();
        return;
      }
      const naturalContentW = Math.round(m.sw * curZoom);
      t.naturalContentW = naturalContentW;
      t._lastFitW = t.bounds.width;
      const availW = t.bounds.width;
      const neededW = naturalContentW * baseZoom;
      if (neededW > availW + 12) {
        const nextZoom = Math.max(0.58, Math.min(baseZoom, +((availW - 4) / naturalContentW).toFixed(2)));
        if (Math.abs(nextZoom - curZoom) >= 0.03) {
          t.effectiveZoom = nextZoom;
          wc.setZoomFactor(nextZoom);
        }
      } else if (Math.abs(curZoom - baseZoom) >= 0.03) {
        t.effectiveZoom = baseZoom;
        wc.setZoomFactor(baseZoom);
      }
    }
    sendState();
  } catch {}
}
async function applySiteExtensions(t) {
  if (!t || !t.view || t.view.webContents.isDestroyed()) return;
  const wc = t.view.webContents;
  const pref = getSitePref(t.siteKey);
  const ext = pref.extensions || {};
  for (const key of t.cssKeys || []) { try { await wc.removeInsertedCSS(key); } catch {} }
  t.cssKeys = [];
  const injectCSS = async css => { try { const k = await wc.insertCSS(css); if (k) t.cssKeys.push(k); } catch {} };
  await injectCSS('::-webkit-scrollbar{width:8px;height:8px}::-webkit-scrollbar-thumb{background:rgba(128,128,128,.35);border-radius:99px}');
  await applyWebTypographyToWC(wc);
  if (store?.settings?.passwordAutofill !== false && !t.incognito && !t.aiManaged && t.url && /^(https:\/\/|http:\/\/(localhost|127\.0\.0\.1)(:|\/|$))/i.test(t.url)) {
    let curHost = '';
    try { curHost = new URL(t.url).hostname.toLowerCase(); } catch {}
    const cred = curHost && publicPwdList().find(p => String(p.host || '').toLowerCase() === curHost);
    if (cred && cred.username && cred.password) {
      const uJson = JSON.stringify(cred.username), pJson = JSON.stringify(cred.password);
      wc.executeJavaScript(`(() => {
        const tryFill = () => {
          const pw = document.querySelector('input[type="password"]:not([disabled])');
          if (!pw || pw.value) return false;
          const form = pw.closest('form') || document;
          const inputs = [...form.querySelectorAll('input:not([type="hidden"]):not([type="submit"]):not([type="button"]):not([type="checkbox"]):not([type="radio"])')];
          const idx = inputs.indexOf(pw);
          const userIn = inputs.slice(0, idx).reverse().find(el => /text|email|tel/i.test(el.type || 'text') && !el.disabled);
          const setVal = (el, val) => {
            const desc = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value');
            desc?.set?.call(el, val);
            el.dispatchEvent(new Event('input', { bubbles: true }));
            el.dispatchEvent(new Event('change', { bubbles: true }));
          };
          if (userIn && !userIn.value) setVal(userIn, ${uJson});
          setVal(pw, ${pJson});
          return true;
        };
        if (!tryFill()) setTimeout(tryFill, 450);
      })()`).catch(() => {});
    }
  }
  if (ext.adBlock) {
    await injectCSS('[id*="ad-banner"],[class*="ad-banner"],[class*="google-auto-placed"],ins.adsbygoogle,[data-ad-slot]{display:none!important}');
  }
  if (ext.allowCopy) {
    await injectCSS('*{user-select:text!important;-webkit-user-select:text!important}');
    wc.executeJavaScript('document.oncopy=null;document.oncontextmenu=null;document.onselectstart=null;').catch(() => {});
  }
  const dark = nativeTheme.shouldUseDarkColors;
  if (ext.darkAdapt && dark) {
    await injectCSS(':root{color-scheme:dark!important}html{filter:invert(.92) hue-rotate(180deg)!important;background:#111!important}img,video,picture,canvas,svg,iframe{filter:invert(1) hue-rotate(180deg)!important}');
    wc.executeJavaScript("document.documentElement?.removeAttribute('data-panvo-video-dark')").catch(() => {});
  } else if (VIDEO_SITES.has(t.siteKey)) {
    if (dark) {
      await injectCSS('html[data-panvo-video-dark="1"]{filter:invert(.92) hue-rotate(180deg)!important;background:#111!important;color-scheme:dark!important}html[data-panvo-video-dark="1"] img,html[data-panvo-video-dark="1"] video,html[data-panvo-video-dark="1"] picture,html[data-panvo-video-dark="1"] canvas,html[data-panvo-video-dark="1"] svg,html[data-panvo-video-dark="1"] iframe{filter:invert(1) hue-rotate(180deg)!important}');
    }
    const isYt = t.siteKey === 'youtube.com';
    wc.executeJavaScript(`(() => {
      const root = document.documentElement;
      if (!root) return;
      const dark = ${dark ? 'true' : 'false'};
      root.style.colorScheme = dark ? 'dark' : 'light';
      ${isYt ? "if (dark) root.setAttribute('dark', ''); else root.removeAttribute('dark');" : ''}
      if (!dark) { root.removeAttribute('data-panvo-video-dark'); return; }
      const lum = el => {
        if (!el) return null;
        const bg = getComputedStyle(el).backgroundColor;
        const m = bg && bg.match(/rgba?\\((\\d+),\\s*(\\d+),\\s*(\\d+)(?:,\\s*([\\d.]+))?\\)/);
        if (!m || (m[4] !== undefined && parseFloat(m[4]) < 0.1)) return null;
        return (0.299 * +m[1] + 0.587 * +m[2] + 0.114 * +m[3]) / 255;
      };
      const l = lum(document.body) ?? lum(root);
      if (l === null || l > 0.55) root.setAttribute('data-panvo-video-dark', '1');
      else root.removeAttribute('data-panvo-video-dark');
    })()`).catch(() => {});
  } else {
    wc.executeJavaScript("document.documentElement?.removeAttribute('data-panvo-video-dark')").catch(() => {});
  }
  if (ext.videoBoost) {
    wc.executeJavaScript(`(() => {
      if (window.__perchVideoBoost) return; window.__perchVideoBoost = true;
      document.addEventListener('keydown', e => {
        if (e.target && /INPUT|TEXTAREA/.test(e.target.tagName)) return;
        const v = document.querySelector('video'); if (!v) return;
        if (e.key === ']') v.playbackRate = Math.min(4, +(v.playbackRate + 0.25).toFixed(2));
        if (e.key === '[') v.playbackRate = Math.max(0.25, +(v.playbackRate - 0.25).toFixed(2));
        if (e.key === 'p' && e.altKey && document.pictureInPictureEnabled) {
          document.pictureInPictureElement ? document.exitPictureInPicture() : v.requestPictureInPicture().catch(()=>{});
        }
      });
    })()`).catch(() => {});
  }
  if (ext.pageTranslate) {
    await injectCSS('.panvo-tr-line{display:block!important;margin-top:4px!important;padding-left:8px!important;border-left:2px solid rgba(14,165,233,.48)!important;font-size:.94em!important;line-height:1.55!important;opacity:.88!important;font-weight:400!important;}');
    const targetLang = store?.settings?.language === 'en' ? 'en' : (store?.settings?.language === 'zh-TW' ? 'zh-TW' : 'zh-CN');
    wc.executeJavaScript(`(() => {
      if (window.__panvoPageTr?.active) return;
      const TARGET = ${JSON.stringify(targetLang)};
      const isTargetChinese = TARGET.startsWith('zh');
      const SKIP_TAGS = new Set(['SCRIPT','STYLE','NOSCRIPT','CODE','PRE','KBD','SAMP','TEXTAREA','INPUT','SELECT','OPTION','SVG','MATH','CANVAS','AUDIO','VIDEO','IFRAME']);
      const SEL = 'p,h1,h2,h3,h4,h5,h6,li,blockquote,td,th,figcaption,dt,dd,summary';
      const needsTranslate = txt => {
        const s = String(txt || '').trim();
        if (s.length < 3 || s.length > 1500) return false;
        if (/^[\d\s\p{P}\p{S}]+$/u.test(s)) return false;
        const cjk = (s.match(/[\u4e00-\u9fff]/g) || []).length;
        if (isTargetChinese && cjk / s.length > 0.35) return false;
        if (!isTargetChinese && cjk === 0 && /^[\x00-\x7F]+$/.test(s)) return false;
        return true;
      };
      const canTranslateEl = el => {
        if (!el || el.nodeType !== 1 || el.dataset.panvoTr) return false;
        if (SKIP_TAGS.has(el.tagName)) return false;
        if (el.closest('[translate="no"],.notranslate,code,pre,nav,header,footer,aside[role="navigation"],.panvo-tr-line')) return false;
        if (el.querySelector(SEL)) return false;
        const txt = (el.innerText || '').trim();
        return needsTranslate(txt);
      };
      let queue = [], flushing = false, active = true;
      const flush = async () => {
        if (flushing || !active || !queue.length || !window.__panvoTr?.batch) return;
        flushing = true;
        try {
          while (queue.length && active) {
            const batch = [];
            let chars = 0;
            while (queue.length && batch.length < 12 && chars < 1400) {
              const el = queue.shift();
              if (!el || !el.isConnected || el.dataset.panvoTr === 'done') continue;
              const txt = (el.innerText || '').trim();
              if (!needsTranslate(txt)) { el.dataset.panvoTr = 'skip'; continue; }
              batch.push({ el, txt });
              chars += txt.length;
            }
            if (!batch.length) continue;
            const res = await window.__panvoTr.batch(batch.map(b => b.txt), TARGET).catch(() => null);
            if (!active || !res || !Array.isArray(res.items)) continue;
            batch.forEach((b, idx) => {
              const tr = String(res.items[idx] || '').trim();
              if (!tr || tr.toLowerCase() === b.txt.toLowerCase()) { b.el.dataset.panvoTr = 'skip'; return; }
              b.el.dataset.panvoTr = 'done';
              const old = b.el.querySelector(':scope > .panvo-tr-line');
              if (old) old.remove();
              const span = document.createElement('span');
              span.className = 'panvo-tr-line';
              span.setAttribute('translate', 'no');
              span.textContent = tr;
              b.el.appendChild(span);
            });
          }
        } finally { flushing = false; }
      };
      const io = new IntersectionObserver(entries => {
        if (!active) return;
        let added = false;
        for (const en of entries) {
          if (!en.isIntersecting) continue;
          io.unobserve(en.target);
          if (en.target.dataset.panvoTr === 'queued') {
            queue.push(en.target); added = true;
          }
        }
        if (added) flush();
      }, { rootMargin: '220px 0px' });
      const scan = (root = document.body) => {
        if (!root || !active) return;
        const list = root.querySelectorAll ? root.querySelectorAll(SEL) : [];
        for (const el of list) {
          if (canTranslateEl(el)) {
            el.dataset.panvoTr = 'queued';
            io.observe(el);
          }
        }
      };
      let mutTimer = null;
      const mo = new MutationObserver(() => {
        if (!active) return;
        clearTimeout(mutTimer);
        mutTimer = setTimeout(() => scan(document.body), 500);
      });
      if (document.body) { scan(document.body); mo.observe(document.body, { childList: true, subtree: true }); }
      window.__panvoPageTr = {
        active: true,
        destroy() {
          active = false; this.active = false; queue = [];
          try { io.disconnect(); mo.disconnect(); clearTimeout(mutTimer); } catch {}
          document.querySelectorAll('.panvo-tr-line').forEach(n => n.remove());
          document.querySelectorAll('[data-panvo-tr]').forEach(n => delete n.dataset.panvoTr);
        },
      };
    })()`).catch(() => {});
  } else {
    wc.executeJavaScript('try { window.__panvoPageTr?.destroy?.(); } catch {}').catch(() => {});
  }
}
const _trCache = new Map();
async function translateTextsViaFreeApi(texts, targetLang = 'zh-CN') {
  const tl = ['zh-CN', 'zh-TW', 'en', 'ja', 'ko'].includes(targetLang) ? targetLang : 'zh-CN';
  const out = new Array(texts.length).fill('');
  const missingIdx = [];
  const missingTexts = [];
  for (let i = 0; i < texts.length; i++) {
    const raw = String(texts[i] || '').trim().slice(0, 1600);
    if (!raw) continue;
    const ck = tl + '|' + raw;
    if (_trCache.has(ck)) out[i] = _trCache.get(ck);
    else { missingIdx.push(i); missingTexts.push(raw); }
  }
  if (!missingTexts.length) return out;
  const SEP = '\n⟪P⟫\n';
  const joined = missingTexts.join(SEP);
  let translated = null;
  try {
    const u = 'https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto&tl=' + encodeURIComponent(tl) + '&dt=t&q=' + encodeURIComponent(joined);
    const resp = await net.fetch(u, { signal: AbortSignal.timeout(7000) });
    if (resp.ok) {
      const data = await resp.json();
      if (Array.isArray(data?.[0])) {
        translated = data[0].map(seg => (Array.isArray(seg) && seg[0]) ? seg[0] : '').join('');
      }
    }
  } catch {}
  if (translated) {
    const parts = translated.split(/\s*⟪\s*P\s*⟫\s*/);
    if (parts.length === missingTexts.length) {
      parts.forEach((p, k) => {
        const val = String(p || '').trim();
        out[missingIdx[k]] = val;
        if (val) {
          if (_trCache.size >= 1500) _trCache.delete(_trCache.keys().next().value);
          _trCache.set(tl + '|' + missingTexts[k], val);
        }
      });
      return out;
    }
  }
  // Fallback: translate individually if delimiter split mismatched
  for (let k = 0; k < missingTexts.length; k++) {
    try {
      const u = 'https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto&tl=' + encodeURIComponent(tl) + '&dt=t&q=' + encodeURIComponent(missingTexts[k]);
      const resp = await net.fetch(u, { signal: AbortSignal.timeout(5000) });
      if (!resp.ok) continue;
      const data = await resp.json();
      const val = Array.isArray(data?.[0]) ? data[0].map(seg => (Array.isArray(seg) && seg[0]) ? seg[0] : '').join('').trim() : '';
      if (val) {
        out[missingIdx[k]] = val;
        if (_trCache.size >= 1500) _trCache.delete(_trCache.keys().next().value);
        _trCache.set(tl + '|' + missingTexts[k], val);
      }
    } catch {}
  }
  return out;
}
ipcMain.handle('panvo:translate-batch', async (e, payload) => {
  const senderId = e?.sender?.id;
  let allowed = false;
  for (const t of wins.values()) {
    if (t && t.wcId === senderId) {
      const pref = getSitePref(t.siteKey);
      allowed = !!pref?.extensions?.pageTranslate;
      break;
    }
  }
  if (!allowed) return { ok: false, items: [] };
  const texts = Array.isArray(payload?.texts) ? payload.texts.slice(0, 16) : [];
  if (!texts.length) return { ok: true, items: [] };
  const items = await translateTextsViaFreeApi(texts, payload?.tl || 'zh-CN');
  return { ok: true, items };
});
function createWin(url, siteKeyHint, reuseId, forceIncognito, profileId, opts) {
  const id = reuseId || nextId++;
  const initialKey = siteKeyHint || siteKeyOf(url);
  const pref = getSitePref(initialKey);
  const isAi = !!opts?.aiManaged;
  const isIncog = !isAi && (!!forceIncognito || !!pref.incognito || pref.browseMode === 'incognito');
  const profId = (!isAi && !isIncog && profileId && profileId !== 'default') ? String(profileId).replace(/[^a-zA-Z0-9_-]/g, '') : '';
  // Keep legacy persist:cayo_prof_* and AI_PARTITION (persist:cayo_ai_agent) names unchanged for backward compatibility (avoiding session/cookie loss)
  const part = isAi ? (opts?.partition || AI_PARTITION) : (isIncog ? ('incognito-' + id + '-' + Date.now()) : (profId ? ('persist:cayo_prof_' + profId) : PARTITION));
  const view = new WebContentsView({ webPreferences: { partition: part, contextIsolation: true, nodeIntegration: false, sandbox: true, preload: path.join(__dirname, 'web-preload.js') } });
  installSessionHandlers(view.webContents.session);
  installLanCertTrust(view.webContents.session);
  installNetAdBlock(view.webContents.session);
  if (part !== PARTITION) applyProxyToSession(view.webContents.session);
  const wc = view.webContents;
  const t = {
    view, wcId: wc.id, url: '', title: isAi ? 'AI 协同窗口' : '新窗口', favicon: '', loading: false, canBack: false, canFwd: false,
    zoom: pref.zoom || 1, effectiveZoom: pref.zoom || 1, muted: !!pref.muted, audible: false,
    incognito: isIncog, profileId: profId, aiManaged: isAi, lastActiveAt: Date.now(), sleeping: false, sleepingUrl: '',
    siteKey: initialKey, visible: false, bounds: null, cssKeys: [], fitTimer: null,
  };
  wins.set(id, t);
  winsByWcId.set(wc.id, t);
  view.setBorderRadius(12); // 与渲染层内嵌网页卡片圆角（12px）严格同心对齐
  try { view.setBackgroundColor(nativeTheme.shouldUseDarkColors ? '#18191d' : '#ffffff'); } catch {}
  win.contentView.addChildView(view);
  view.setVisible(false);
  if (opts?.initialBounds && opts.initialBounds.width >= 200 && opts.initialBounds.height >= 160) {
    const ib = {
      x: Math.round(opts.initialBounds.x || 0),
      y: Math.round(opts.initialBounds.y || 0),
      width: Math.round(opts.initialBounds.width),
      height: Math.round(opts.initialBounds.height),
    };
    try { view.setBounds(ib); t.bounds = ib; } catch {}
  }
  if (t.muted) wc.setAudioMuted(true);
  const autoTh = Math.min(720, Math.max(460, Number(store?.settings?.autoMobileWidth) || 560));
  if (pref.browseMode === 'mobile' || (pref.browseMode === 'auto' && (pref.width || 1160) <= autoTh)) {
    t.autoMode = 'mobile';
    wc.setUserAgent(MOBILE_UA, getAcceptLanguages());
  } else {
    t.autoMode = 'desktop';
    if (DESKTOP_UA) wc.setUserAgent(DESKTOP_UA, getAcceptLanguages());
  }
  if (store?.settings?.perfPreconnect !== false) preconnectForUrl(wc.session, url);
  try { wc.setBackgroundThrottling(false); } catch {}
  const sync = () => {
    const raw = wc.getURL();
    t.url = raw.startsWith('data:text/html') && t.failedUrl ? t.failedUrl : raw;
    if (!raw.startsWith('data:text/html')) t.failedUrl = '';
    t.title = wc.getTitle() || t.url || '新窗口';
    if (t.title.startsWith('data:text/html')) t.title = '无法打开此网页';
    t.canBack = wc.navigationHistory.canGoBack(); t.canFwd = wc.navigationHistory.canGoForward();
    if (wc.isCurrentlyAudible) t.audible = wc.isCurrentlyAudible();
    const k = siteKeyOf(t.url);
    if (k && (!t.siteKey || (t._allowCrossNavUntil && Date.now() < t._allowCrossNavUntil))) {
      t.siteKey = k;
      const p0 = getSitePref(k);
      if (p0.muted && !t.muted) { t.muted = true; wc.setAudioMuted(true); }
    }
    if (!t.incognito && !t.aiManaged && t.siteKey && t.url && !t.url.startsWith('about:')) {
      const p = getSitePref(t.siteKey);
      if (p.rememberLastUrl) patchSitePref(t.siteKey, { lastUrl: t.url });
    }
    sendState();
  };
  wc.on('audio-state-changed', (e, audible) => {
    t.audible = !!audible;
    if (t.audible) { try { wc.setBackgroundThrottling(false); } catch {} }
    sendState();
  });
  wc.on('did-start-loading', () => {
    t.loading = true;
    try { wc.setBackgroundThrottling(false); } catch {}
    sendState();
  });
  wc.on('did-stop-loading', () => {
    t.loading = false;
    if (!t.aiManaged && !t.audible) { try { wc.setBackgroundThrottling(true); } catch {} }
    sync();
  });
  wc.on('did-finish-load', () => {
    applySiteExtensions(t);
    if (getSitePref(t.siteKey).browseMode === 'reader') applyReaderMode(t, true);
    clearTimeout(t.fitTimer);
    t.fitTimer = setTimeout(() => applyAutoFit(t), 200);
    clearTimeout(t.fitTimer2);
    t.fitTimer2 = setTimeout(() => applyAutoFit(t), 1100);
  });
  wc.on('did-navigate', (e, u) => { t.naturalContentW = 0; t._lastFitW = 0; t.isMobileViewport = false; sync(); if (!t.incognito && !t.aiManaged) addHistory(u, wc.getTitle()); });
  wc.on('did-navigate-in-page', () => {
    sync();
    if (!t.naturalContentW || !t.bounds || t._lastFitW !== t.bounds.width) {
      clearTimeout(t.fitTimer);
      t.fitTimer = setTimeout(() => applyAutoFit(t), 300);
    }
  });
  attachBadgeHooks(wc, t, () => t.siteKey, () => focusedId === id && win && !win.isDestroyed() && win.isFocused());
  wc.on('page-title-updated', (e, title) => {
    t.title = title;
    if (!t.incognito) {
      const parsed = parseUnreadFromTitle(title);
      t.badgeCount = parsed.count;
      t.badgeDot = parsed.dot;
      recomputeSiteBadge(t.siteKey);
      const h = store.history.find(x => x.url === wc.getURL()); if (h && title) { h.title = title; saveStoreSoon(); }
    }
    sendState();
  });
  wc.on('page-favicon-updated', (e, f) => {
    const score = u => { const m = String(u).match(/(\d{2,4})x\1|sz=(\d+)|size=(\d+)/); return m ? +(m[1]||m[2]||m[3]) : (/apple-touch/.test(u) ? 180 : /\.svg/.test(u) ? 512 : 32); };
    const sorted = [...(f||[])].sort((a,b)=>score(b)-score(a));
    t.favicon = sorted[0] || ''; sendState();
    if (sorted.length) cachePageFavicon(wc.getURL(), sorted).catch(() => {});
  });
  wc.on('did-fail-load', async (e, code, desc, failedUrl, isMainFrame) => {
    if (!isMainFrame || code === -3 || !failedUrl || failedUrl.startsWith('data:')) return;
    if (code === -107 && /^https:\/\//i.test(failedUrl) && !t._httpFallbackTried && store?.settings?.lanHttpFallback === true) {
      try {
        if (isPrivateLanHost(new URL(failedUrl).hostname)) {
          t._httpFallbackTried = true;
          setTimeout(() => { t._httpFallbackTried = false; }, 10000);
          wc.loadURL(failedUrl.replace(/^https:\/\//i, 'http://')).catch(() => {});
          return;
        }
      } catch {}
    }
    if (code === -310 && !t._redirectHealed) {
      t._redirectHealed = true;
      setTimeout(() => { t._redirectHealed = false; }, 10000);
      try {
        const u = new URL(failedUrl);
        const dom = rootDomainOf(failedUrl) || u.hostname;
        const ses = wc.session;
        const cks = await ses.cookies.get({ domain: dom }).catch(() => []);
        for (const c of cks) {
          const proto = c.secure ? 'https://' : 'http://';
          const host = (c.domain || dom).replace(/^\./, '');
          await ses.cookies.remove(proto + host + (c.path || '/'), c.name).catch(() => {});
        }
        const fallbackHost = REDIRECT_LOOP_HOST_FALLBACKS[u.hostname];
        const retryUrl = fallbackHost ? failedUrl.replace('://' + u.hostname, '://' + fallbackHost) : failedUrl;
        wc.loadURL(retryUrl).catch(() => {});
        return;
      } catch {}
    }
    t.loading = false; t.failedUrl = failedUrl; sendState();
    const dark = nativeTheme.shouldUseDarkColors;
    let isLanFail = false;
    try { isLanFail = isPrivateLanHost(new URL(failedUrl).hostname); } catch {}
    const reason = code === -106 ? '当前设备似乎未连接互联网'
      : code === -105 ? '无法解析该网站域名'
      : (code === -109 && isLanFail) ? 'macOS 拦截了本地网络访问（ERR_ADDRESS_UNREACHABLE）：请打开「系统设置 → 隐私与安全性 → 本地网络」允许 Panvo，再点击重新加载'
      : code === -310 ? '重定向次数过多（建议刷新或切换域名）'
      : code === -118 || code === -7 ? '连接超时，部分海外站点可能需要代理' : '无法连接到该网站（' + desc + '）';
    const escH = s => String(s || '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
    const html = `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>无法打开此网页</title><style>
      *{box-sizing:border-box;margin:0;font-family:-apple-system,"SF Pro Display","PingFang SC",sans-serif}
      body{height:100vh;display:flex;align-items:center;justify-content:center;padding:24px;
        background:${dark ? '#16171b' : '#f5f6f9'};color:${dark ? '#f5f5f7' : '#1d1d1f'}}
      .box{max-width:400px;width:100%;text-align:center;padding:34px 28px;border-radius:26px;
        background:${dark ? 'rgba(38,40,48,.9)' : 'rgba(255,255,255,.92)'};
        border:1px solid ${dark ? 'rgba(255,255,255,.12)' : 'rgba(0,0,0,.08)'};
        box-shadow:0 20px 50px rgba(0,0,0,${dark ? '.42' : '.08'})}
      .ic{width:52px;height:52px;border-radius:16px;margin:0 auto 16px;display:flex;align-items:center;justify-content:center;
        background:${dark ? 'rgba(255,255,255,.08)' : 'rgba(0,0,0,.05)'}}
      h3{font-size:17px;font-weight:600;margin-bottom:8px}
      p{font-size:13px;opacity:.62;line-height:1.55;margin-bottom:8px;word-break:break-all}
      .u{font-size:11.5px;opacity:.45;margin-bottom:22px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
      .acts{display:flex;gap:10px;justify-content:center;flex-wrap:wrap}
      a{display:inline-flex;align-items:center;justify-content:center;padding:9px 22px;border-radius:999px;font-size:13.5px;font-weight:600;
        text-decoration:none;background:${dark ? '#f5f5f7' : '#1d1d1f'};color:${dark ? '#111' : '#fff'}}
      a.sec{background:${dark ? 'rgba(255,255,255,.12)' : 'rgba(0,0,0,.07)'};color:${dark ? '#f5f5f7' : '#1d1d1f'}}
      a:hover{opacity:.88}
    </style></head><body><div class="box">
      <div class="ic"><svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20h.01"/><path d="M8.5 16.429a5 5 0 0 1 7 0"/><path d="M5 12.859a10 10 0 0 1 5.17-2.69"/><path d="M19 12.859a10 10 0 0 0-2.007-1.523"/><path d="M2 8.82a15 15 0 0 1 4.177-2.643"/><path d="M22 8.82a15 15 0 0 0-11.288-3.764"/><path d="m2 2 20 20"/></svg></div>
      <h3>无法打开此网页</h3>
      <p>${escH(reason)}</p>
      <div class="u">${escH(failedUrl)}</div>
      <div class="acts"><a href="${escH(failedUrl)}">重新加载</a>${(code === -109 && isLanFail) ? '<a class="sec" href="panvo-sys://open-local-network">前往系统设置</a>' : ''}</div>
    </div></body></html>`;
    wc.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(html)).catch(() => {});
  });
  const isCrossSiteAuthOrPay = (u) => {
    try {
      const parsed = new URL(u);
      const h = parsed.hostname.toLowerCase();
      const p = parsed.pathname.toLowerCase();
      if (/^(?:accounts?|login|auth|passport|sso|oauth\d*|signup)\./i.test(h)) return true;
      if (/^(accounts\.google\.com|appleid\.apple\.com|login\.microsoftonline\.com|login\.live\.com|account\.live\.com|signup\.live\.com|open\.weixin\.qq\.com|graph\.qq\.com|passport\.weibo\.com|api\.weibo\.com|qr\.alipay\.com|excashier\.alipay\.com|pay\.weixin\.qq\.com|wx\.tenpay\.com|checkout\.stripe\.com|www\.paypal\.com)$/.test(h)) return true;
      if (/(?:^|\/)(?:oauth2?|authorize|sso|saml|cas|gsi\/select|signin\/oauth|auth\/callback)(?:\/|$)/i.test(p)) return true;
    } catch {}
    return false;
  };
  let lastCrossNavKey = '', lastCrossNavAt = 0;
  const handleCrossSiteNav = (e, navUrl, isMainFrame = true) => {
    if (t.aiManaged) return false;
    if (!isMainFrame || !navUrl || !/^https?:/i.test(navUrl)) return false;
    if (t._allowCrossNavUntil && Date.now() < t._allowCrossNavUntil) return false;
    if (!t.siteKey || t.url === 'about:blank' || String(t.url || '').startsWith('data:')) return false;
    const curRoot = rootDomainOf(t.url || ('https://' + t.siteKey));
    const nextRoot = rootDomainOf(navUrl);
    if (curRoot && nextRoot && curRoot === nextRoot) return false;
    const targetKey = siteKeyOf(navUrl);
    if (targetKey && targetKey !== t.siteKey && !isCrossSiteAuthOrPay(navUrl)) {
      e.preventDefault();
      const now = Date.now();
      if (lastCrossNavKey === targetKey && now - lastCrossNavAt < 800) return true;
      lastCrossNavKey = targetKey;
      lastCrossNavAt = now;
      const histLen = wc.navigationHistory?.length?.() ?? 0;
      const canCloseTempTab = !t.url || histLen <= 1;
      if (win && !win.isDestroyed()) {
        win.webContents.send('open-window', {
          url: navUrl,
          fromId: id,
          closeFromId: canCloseTempTab ? id : undefined,
        });
      }
      return true;
    }
    return false;
  };
  wc.on('will-navigate', (e, navUrl) => {
    if (navUrl === 'panvo-sys://open-local-network') {
      e.preventDefault();
      shell.openExternal('x-apple.systempreferences:com.apple.preference.security?Privacy_LocalNetwork').catch(() => {});
      return;
    }
    handleCrossSiteNav(e, navUrl, true);
  });
  wc.on('will-redirect', (e, navUrl, isInPlace, isMainFrame) => {
    handleCrossSiteNav(e, navUrl, isMainFrame !== false);
  });
  wc.on('found-in-page', (e, res) => {
    if (findView && findTargetId === id && res) {
      const txt = res.matches ? `${res.activeMatchOrdinal} / ${res.matches}` : '0 / 0';
      findView.webContents.executeJavaScript(`(() => { const c = document.getElementById('cnt'); if (c) c.textContent = ${JSON.stringify(txt)}; })()`).catch(() => {});
    }
  });
  wc.on('enter-html-full-screen', () => {
    if (htmlFsId !== id) winWasFullScreenBeforeHtmlFs = !!(win && !win.isDestroyed() && win.isFullScreen());
    htmlFsId = id;
    closePopView();
    closeFindView();
    if (edgeView) edgeView.setVisible(false);
    for (const [wid, item] of wins.entries()) {
      if (wid !== id && item.visible) { item.view.setVisible(false); item.visible = false; }
    }
    t.view.setBorderRadius(0);
    win.contentView.addChildView(t.view);
    if (!t.visible) { t.view.setVisible(true); t.visible = true; }
    const applyFullBounds = () => {
      if (htmlFsId !== id || !win || win.isDestroyed()) return;
      const cb = win.getContentBounds();
      const nb = { x: 0, y: 0, width: cb.width, height: cb.height };
      if (!t.bounds || t.bounds.x !== nb.x || t.bounds.y !== nb.y || t.bounds.width !== nb.width || t.bounds.height !== nb.height) {
        t.view.setBounds(nb);
        t.bounds = nb;
      }
      if (!t.visible) { t.view.setVisible(true); t.visible = true; }
    };
    applyFullBounds();
    setTimeout(applyFullBounds, 120);
    setTimeout(applyFullBounds, 450);
    win?.webContents.send('html-fullscreen', { id, full: true });
  });
  wc.on('leave-html-full-screen', () => {
    if (htmlFsId === id) htmlFsId = null;
    lastWinOrderKey = '';
    t.view.setBorderRadius(12);
    t.bounds = null;
    win?.webContents.send('html-fullscreen', { id, full: false });
    if (win && !win.isDestroyed() && win.isFullScreen() && !winWasFullScreenBeforeHtmlFs) {
      winWasFullScreenBeforeHtmlFs = false;
      win.setFullScreen(false);
    } else {
      winWasFullScreenBeforeHtmlFs = false;
    }
    setTimeout(() => win?.webContents.send('relayout'), 120);
    setTimeout(() => win?.webContents.send('relayout'), 450);
    setTimeout(() => win?.webContents.send('relayout'), 800);
  });
  wc.on('render-process-gone', (e, details) => {
    if (details?.reason && details.reason !== 'clean-exit') {
      console.error('[render-process-gone]', id, details.reason, t.url);
      if (t.url && !t.url.startsWith('data:')) {
        setTimeout(() => { try { if (!wc.isDestroyed()) wc.reload(); } catch {} }, 120);
      }
    }
  });
  const isAuthUrl = (u) => {
    const raw = String(u || '').trim();
    if (!raw) return false;
    try {
      const parsed = new URL(raw);
      const h = parsed.hostname.toLowerCase();
      const p = parsed.pathname.toLowerCase();
      if (/^(accounts\.google\.com|appleid\.apple\.com|login\.microsoftonline\.com|login\.live\.com|login\.microsoft\.com|account\.live\.com|open\.weixin\.qq\.com|graph\.qq\.com|oauth\.|sso\.|passport\.|auth\.)/.test(h)) return true;
      if ((h === 'github.com' && p.startsWith('/login/oauth')) || (h === 'api.weibo.com' && p.startsWith('/oauth2'))) return true;
      if (/\/(?:fd\/auth|secure\/passport|oauth2?|authorize|gsi\/select|signin\/oauth|auth\/callback|sso\/callback|login\/callback)(?:\/|$|\.)/i.test(p)) return true;
    } catch {}
    return false;
  };
  const hasPopupFeatures = (features) => !!(features && /(?:width|height|popup|left|top)\s*=/i.test(features));
  const isAuthPopup = (u, disposition, features) => {
    if (hasPopupFeatures(features)) return true;
    const raw = String(u || '').trim();
    if (!raw || raw === 'about:blank') return true;
    if (isAuthUrl(raw)) return true;
    if (isCrossSiteAuthOrPay(raw)) return true;
    return false;
  };
  let pendingPopupMeta = null;
  wc.setWindowOpenHandler(({ url: u, disposition, features }) => {
    if (u && u.startsWith('javascript:')) return { action: 'deny' };
    if (t.aiManaged) {
      if (u && /^https?:/i.test(u)) wc.loadURL(u).catch(() => {});
      return { action: 'deny' };
    }
    if (isAuthPopup(u, disposition, features)) {
      const raw = String(u || '').trim();
      const withFeatures = hasPopupFeatures(features);
      const initialBlank = (!raw || raw === 'about:blank') && !withFeatures;
      pendingPopupMeta = { initialBlank, hasFeatures: withFeatures };
      const wm = String(features || '').match(/(?:^|,)\s*width\s*=\s*(\d+)/i);
      const hm = String(features || '').match(/(?:^|,)\s*height\s*=\s*(\d+)/i);
      const pw = wm ? Math.max(360, Math.min(960, +wm[1])) : 520;
      const ph = hm ? Math.max(420, Math.min(900, +hm[1])) : 680;
      const parentIsFs = !!(process.platform === 'darwin' && win && !win.isDestroyed() && win.isFullScreen());
      return {
        action: 'allow',
        overrideBrowserWindowOptions: {
          parent: (!parentIsFs && win && !win.isDestroyed()) ? win : undefined,
          width: pw,
          height: ph,
          center: true,
          show: !initialBlank,
          modal: false,
          fullscreen: false,
          simpleFullscreen: false,
          fullscreenable: false,
          maximizable: false,
          minimizable: !parentIsFs,
          alwaysOnTop: parentIsFs,
          autoHideMenuBar: true,
          backgroundColor: nativeTheme.shouldUseDarkColors ? '#18191d' : '#ffffff',
          webPreferences: {
            partition: part,
            contextIsolation: true,
            nodeIntegration: false,
            sandbox: true,
          },
        },
      };
    }
    if (u) win.webContents.send('open-window', { url: u, fromId: id });
    return { action: 'deny' };
  });
  wc.on('did-create-window', (childWin) => {
    const meta = pendingPopupMeta;
    pendingPopupMeta = null;
    let showTimer = null;
    let redirectedToTab = false;
    try {
      childWin.setMenuBarVisibility(false);
      if (process.platform === 'darwin') {
        childWin.setFullScreenable(false);
        if (win && !win.isDestroyed() && win.isFullScreen()) {
          childWin.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true, skipTransformProcessType: true });
          childWin.setAlwaysOnTop(true, 'floating');
          childWin.center();
        }
        try { app.dock?.show(); } catch {}
      }
      if (DESKTOP_UA) childWin.webContents.setUserAgent(DESKTOP_UA);
      if (meta?.initialBlank && !meta.hasFeatures) {
        showTimer = setTimeout(() => {
          showTimer = null;
          if (!childWin.isDestroyed() && !redirectedToTab) childWin.show();
        }, 280);
        const handleBlankNav = (e, navUrl) => {
          const target = String(navUrl || '').trim();
          if (!target || target === 'about:blank' || target.startsWith('javascript:')) return;
          if (showTimer) { clearTimeout(showTimer); showTimer = null; }
          if (/^https?:/i.test(target) && !isAuthUrl(target) && !isCrossSiteAuthOrPay(target)) {
            redirectedToTab = true;
            try { e?.preventDefault?.(); } catch {}
            if (win && !win.isDestroyed()) win.webContents.send('open-window', { url: target, fromId: id });
            if (!childWin.isDestroyed()) childWin.destroy();
            return;
          }
          if (!childWin.isDestroyed() && !childWin.isVisible()) childWin.show();
        };
        childWin.webContents.on('will-navigate', handleBlankNav);
        childWin.webContents.on('did-navigate', handleBlankNav);
      }
      childWin.webContents.setWindowOpenHandler(({ url: cu }) => {
        if (cu && !cu.startsWith('javascript:') && cu !== 'about:blank' && win && !win.isDestroyed()) {
          win.webContents.send('open-window', { url: cu, fromId: id });
        }
        return { action: 'deny' };
      });
      childWin.on('closed', () => {
        if (showTimer) { clearTimeout(showTimer); showTimer = null; }
        if (redirectedToTab) return;
        try {
          if (process.platform === 'darwin') {
            try { app.dock?.show(); } catch {}
            try { app.focus({ steal: true }); } catch {}
          }
          if (win && !win.isDestroyed()) {
            if (!win.isVisible()) win.show();
            win.focus();
            sendMain('relayout');
          }
          if (!wc.isDestroyed()) wc.focus();
        } catch {}
      });
    } catch {}
  });
  wc.on('context-menu', (e, p) => contextMenu(id, wc, p));
  wc.on('before-input-event', (e, input) => handleShortcut(e, input, id));
  wc.on('close', () => {
    if (t._closed || !wins.has(id)) return;
    closeWin(id);
    if (win && !win.isDestroyed() && win.webContents && !win.webContents.isDestroyed()) {
      win.webContents.send('close-window', id);
    }
  });
  t._isAuthTemp = isAuthUrl(url) && wins.size > 1;
  wc.on('did-start-navigation', (e, navUrl, isInPlace, isMainFrame) => {
    if (isMainFrame) clearTimeout(t._authCloseTimer);
  });
  wc.on('did-finish-load', () => {
    if (!t._isAuthTemp || t._closed || t.aiManaged || wins.size <= 1) return;
    clearTimeout(t._authCloseTimer);
    t._authCloseTimer = setTimeout(async () => {
      if (t._closed || !wins.has(id) || wc.isDestroyed() || wc.isLoading() || wins.size <= 1) return;
      try {
        const curUrl = wc.getURL() || '';
        const curTitle = (wc.getTitle() || '').trim();
        if (curUrl && curUrl !== 'about:blank' && !isAuthUrl(curUrl) && !/\/auth\/|oauth|signin|login|passport/i.test(curUrl)) {
          t._isAuthTemp = false;
          return;
        }
        const isBlankTemp = await wc.executeJavaScript(`(() => {
          const text = (document.body?.innerText || '').trim();
          const inputs = document.querySelectorAll('input:not([type="hidden"]),textarea,select,button,[role="button"],a[href]').length;
          const frames = document.querySelectorAll('iframe,webview').length;
          const imgs = document.querySelectorAll('img,canvas,video,svg').length;
          return { textLen: text.length, inputs, frames, imgs };
        })()`).catch(() => null);
        if (!isBlankTemp) return;
        const looksEmpty = isBlankTemp.textLen === 0 && isBlankTemp.inputs === 0 && isBlankTemp.frames === 0 && isBlankTemp.imgs === 0;
        const looksContinue = /^(继续|Continue|正在重定向|Redirecting|登录成功|Signed in|Closing|Close)$/i.test(curTitle) && isBlankTemp.inputs === 0 && isBlankTemp.textLen <= 24;
        if (looksEmpty || looksContinue || curUrl === 'about:blank') {
          closeWin(id);
          if (win && !win.isDestroyed() && win.webContents && !win.webContents.isDestroyed()) {
            win.webContents.send('close-window', id);
          }
        }
      } catch {}
    }, 2600);
  });
  const isCursorInAiBounds = () => {
    try {
      if (!win || win.isDestroyed() || !t.bounds) return false;
      const cb = win.getContentBounds(), p = screen.getCursorScreenPoint();
      const rx = p.x - cb.x, ry = p.y - cb.y;
      return rx >= t.bounds.x && rx <= t.bounds.x + t.bounds.width && ry >= t.bounds.y && ry <= t.bounds.y + t.bounds.height;
    } catch { return false; }
  };
  wc.on('input-event', (_e, ev) => {
    if (ev?.type === 'mouseDown' && t.visible && !t._closed) {
      t._lastMouseDownAt = Date.now();
      if (t.aiManaged && t.aiPip) {
        if (isCursorInAiBounds()) win.webContents.send('win-focused', id);
      } else {
        closePopView();
        if (focusedId !== id) win.webContents.send('win-focused', id);
      }
    }
  });
  wc.on('focus', () => {
    if (!t.visible || t._closed) return;
    if (t.aiManaged && t.aiPip && !isCursorInAiBounds()) return;
    const recentClick = Date.now() - (t._lastMouseDownAt || 0) < 400;
    if (focusedId !== id && !recentClick) return;
    if (recentClick) closePopView();
    if (chromeExts && !t.incognito && !t.aiManaged && !String(t.url || '').startsWith('chrome-extension://')) {
      try { chromeExts.selectTab(wc); } catch {}
    }
    win.webContents.send('win-focused', id);
  });
  if (!isAi) focusedId = id;
  const isExtPage = String(url || '').startsWith('chrome-extension://');
  if (chromeExts && !isIncog && !isAi && !isExtPage && win && !win.isDestroyed()) {
    try { chromeExts.addTab(wc, win); chromeExts.selectTab(wc); } catch (err) { console.warn('[ext] addTab:', err.message); }
  }
  if (!isIncog && initialKey && bgMonitors.has(initialKey)) stopBgMonitor(initialKey);
  wc.loadURL(normalizeInput(url || 'about:blank')).catch(() => {});
  sendState();
  return id;
}
function closeWin(id) {
  const t = wins.get(id); if (!t) return;
  clearTimeout(t.autoModeTimer); clearTimeout(t.fitTimer); clearTimeout(t.fitTimer2); clearTimeout(t._authCloseTimer);
  t._closed = true;
  const closedKey = t.siteKey;
  wins.delete(id);
  mediaClock.delete(id);
  if (t.wcId) winsByWcId.delete(t.wcId);
  if (htmlFsId === id) {
    htmlFsId = null;
    lastWinOrderKey = '';
    sendMain('html-fullscreen', { id, full: false });
    sendMain('relayout');
  }
  if (findTargetId === id) closeFindView();
  if (popOpenState) closePopView();
  try { mcpManager?.onWindowClosed?.(id); } catch {}
  try { if (win && !win.isDestroyed() && t.view) win.contentView.removeChildView(t.view); } catch {}
  try {
    if (t.view?.webContents && !t.view.webContents.isDestroyed()) {
      t.view.webContents.removeAllListeners();
      t.view.webContents.close();
    }
  } catch {}
  t.view = null;
  if (focusedId === id) focusedId = wins.size ? [...wins.keys()][wins.size - 1] : null;
  if (closedKey && win && !win.isDestroyed()) {
    syncBgMonitors();
    recomputeSiteBadge(closedKey);
    if (closedKey === GMAIL_HOST) setTimeout(() => pollGmailUnread(), 1200);
    if (closedKey === GITHUB_HOST) setTimeout(() => pollGithubUnread(), 1200);
  }
  sendState();
}
function isPrivateSiteUrl(rawUrl) {
  if (!rawUrl || !store || !Array.isArray(store.bookmarks)) return false;
  const privBms = store.bookmarks.filter(b => b && b.private && b.url);
  if (!privBms.length) return false;
  const norm = u => {
    try {
      const p = new URL(String(u || ''));
      return (p.hostname.toLowerCase().replace(/^www\./, '') + p.pathname.replace(/\/+$/, '')).toLowerCase();
    } catch { return String(u || '').trim().toLowerCase().replace(/\/+$/, ''); }
  };
  const hostOf = u => { try { return new URL(String(u || '')).hostname.toLowerCase().replace(/^www\./, ''); } catch { return ''; } };
  const uNorm = norm(rawUrl), uHost = hostOf(rawUrl);
  return privBms.some(b => {
    if (uNorm && norm(b.url) === uNorm) return true;
    const bh = hostOf(b.url);
    return !!(uHost && bh && (uHost === bh || uHost.endsWith('.' + bh)));
  });
}
function scrubPrivateHistory(persist = true) {
  if (!store || !Array.isArray(store.history) || !store.history.length) return;
  const before = store.history.length;
  store.history = store.history.filter(h => !isPrivateSiteUrl(h && h.url));
  if (persist && store.history.length !== before) saveStore();
}
function addHistory(url, title) {
  if (!url || !/^https?:\/\//i.test(url) || isPrivateSiteUrl(url)) return;
  store.history = store.history.filter(h => h.url !== url);
  store.history.unshift({ url, title: title || url, time: Date.now() });
  store.history = store.history.slice(0, 500); saveStoreSoon();
}
function contextMenu(id, wc, p) {
  const items = [];
  if (p.linkURL) items.push(
    { label: '在新窗口打开链接', click: () => win.webContents.send('open-window', p.linkURL) },
    { label: '复制链接地址', click: () => clipboard.writeText(p.linkURL) }, { type: 'separator' });
  if (p.mediaType === 'image' && p.srcURL) items.push(
    { label: '在新窗口打开图片', click: () => win.webContents.send('open-window', p.srcURL) },
    { label: '图片另存为…', click: () => wc.downloadURL(p.srcURL) }, { type: 'separator' });
  if (p.isEditable) items.push({ role: 'undo', label: '撤销' }, { role: 'redo', label: '重做' }, { type: 'separator' },
    { role: 'cut', label: '剪切' }, { role: 'copy', label: '复制' }, { role: 'paste', label: '粘贴' }, { role: 'selectAll', label: '全选' });
  else if (p.selectionText) items.push({ role: 'copy', label: '复制' },
    { label: '搜索“' + p.selectionText.slice(0, 20) + '”', click: () => win.webContents.send('open-window', p.selectionText) });
  items.push({ type: 'separator' },
    { label: '后退', enabled: wc.navigationHistory.canGoBack(), click: () => wc.navigationHistory.goBack() },
    { label: '前进', enabled: wc.navigationHistory.canGoForward(), click: () => wc.navigationHistory.goForward() },
    { label: '重新加载', click: () => wc.reload() },
    { label: '检查元素', click: () => wc.inspectElement(p.x, p.y) });
  const menu = Menu.buildFromTemplate(items);
  if (chromeExts) {
    try {
      const extItems = chromeExts.getContextMenuItems(wc, p);
      if (Array.isArray(extItems) && extItems.length) {
        menu.append(new MenuItem({ type: 'separator' }));
        extItems.forEach(mi => menu.append(mi));
      }
    } catch {}
  }
  menu.popup({ window: win });
}
const DEFAULT_SHORTCUTS = {
  'cmd-palette': 'CmdOrCtrl+K',
  'focus-address': 'CmdOrCtrl+L',
  'new-window': 'CmdOrCtrl+N',
  'close-window': 'CmdOrCtrl+W',
  'close-all-windows': 'Shift+CmdOrCtrl+W',
  'switch-window': 'Alt+Tab',
  'back': 'CmdOrCtrl+[',
  'forward': 'CmdOrCtrl+]',
  'reload': 'CmdOrCtrl+R',
  'hard-reload': 'Shift+CmdOrCtrl+R',
  'toggle-focus-mode': 'Shift+CmdOrCtrl+F',
  'star-current': 'CmdOrCtrl+D',
  'reopen-tab': 'Shift+CmdOrCtrl+T',
  'find': 'CmdOrCtrl+F',
};
function getShortcut(id) {
  return (store?.settings?.shortcuts && store.settings.shortcuts[id]) || DEFAULT_SHORTCUTS[id] || '';
}
function matchAccelerator(input, accel) {
  if (!accel) return false;
  const parts = String(accel).split('+').map(p => p.trim()).filter(Boolean);
  if (!parts.length) return false;
  const keyPart = parts.pop().toLowerCase();
  const mods = new Set(parts.map(m => m.toLowerCase()));
  const wantCmd = mods.has('cmdorctrl') || mods.has('cmd') || mods.has('command') || mods.has('meta');
  const wantCtrl = mods.has('ctrl') || mods.has('control');
  const wantShift = mods.has('shift');
  const wantAlt = mods.has('alt') || mods.has('option');
  const isMac = process.platform === 'darwin';
  const hasCmd = isMac ? !!input.meta : !!input.control;
  const hasCtrl = isMac ? !!input.control : false;
  if (wantCmd !== hasCmd || wantCtrl !== hasCtrl || wantShift !== !!input.shift || wantAlt !== !!input.alt) return false;
  const ik = (input.key || '').toLowerCase();
  return ik === keyPart || (keyPart === 'space' && ik === ' ');
}
function handleShortcut(e, input, id) {
  if (input.type === 'keyUp') {
    if (switcherVisible && (input.key === 'Alt' || input.key === 'Meta' || input.key === 'Control')) {
      win?.webContents?.send('menu-action', 'switch-win-commit');
    }
    return;
  }
  if (input.type !== 'keyDown') return;
  const k = (input.key || '').toLowerCase(), wc = wins.get(id)?.view.webContents;
  const act = fn => { e.preventDefault(); fn(); };
  if (switcherVisible && k === 'escape') return act(() => win.webContents.send('menu-action', 'switch-win-cancel'));
  if (switcherVisible && k === 'arrowright') return act(() => win.webContents.send('menu-action', 'switch-win-next'));
  if (switcherVisible && k === 'arrowleft') return act(() => win.webContents.send('menu-action', 'switch-win-prev'));
  const swAccel = getShortcut('switch-window');
  const mod = process.platform === 'darwin' ? input.meta : input.control;
  if (matchAccelerator(input, swAccel) || (swAccel && matchAccelerator({ ...input, shift: false }, swAccel) && input.shift) || (mod && (k === '`' || k === '~'))) {
    switcherVisible = true;
    return act(() => win.webContents.send('menu-action', input.shift ? 'switch-win-prev' : 'switch-win-next'));
  }
  if (input.control && input.alt && ['arrowleft', 'arrowright', 'arrowup', 'arrowdown'].includes(k)) {
    const map = { arrowleft: 'tile-left', arrowright: 'tile-right', arrowup: 'tile-fill', arrowdown: 'tile-restore' };
    return act(() => win.webContents.send('menu-action', map[k]));
  }
  if (matchAccelerator(input, getShortcut('reopen-tab'))) return act(() => win.webContents.send('menu-action', 'reopen-tab'));
  if (matchAccelerator(input, getShortcut('toggle-focus-mode'))) return act(() => win.webContents.send('menu-action', 'toggle-focus-mode'));
  if (matchAccelerator(input, getShortcut('cmd-palette'))) return act(() => win.webContents.send('menu-action', 'cmd-palette'));
  if (matchAccelerator(input, getShortcut('focus-address'))) return act(() => win.webContents.send('focus-address', id));
  if (matchAccelerator(input, getShortcut('star-current'))) return act(() => win.webContents.send('star-current', id));
  if (matchAccelerator(input, getShortcut('hard-reload'))) return act(() => wc?.reloadIgnoringCache());
  if (matchAccelerator(input, getShortcut('back'))) return act(() => wc?.navigationHistory.goBack());
  if (matchAccelerator(input, getShortcut('forward'))) return act(() => wc?.navigationHistory.goForward());
  if (!mod) return;
  if (/^[1-9]$/.test(k) && !input.shift && !input.alt) return act(() => win.webContents.send('menu-action', 'focus-win-' + k));
  if (k === 'p' && !input.shift && !input.alt) act(() => win.webContents.send('menu-action', 'print'));
}
function setZoom(id, delta, reset, absolute) {
  const t = wins.get(id); if (!t) return;
  t.zoom = reset ? 1 : (typeof absolute === 'number' ? Math.min(2.5, Math.max(0.5, +absolute.toFixed(2))) : Math.min(2.5, Math.max(0.5, +(t.zoom + delta).toFixed(2))));
  t.effectiveZoom = t.zoom;
  t.view.webContents.setZoomFactor(t.zoom);
  if (t.siteKey) patchSitePref(t.siteKey, { zoom: t.zoom, autoFit: reset ? true : false });
  if (reset) applyAutoFit(t);
  else sendState();
}
function createWindow() {
  win = new BrowserWindow({
    width: 1440, height: 900, minWidth: 900, minHeight: 600,
    title: 'Panvo',
    titleBarStyle: process.platform === 'darwin' ? 'hidden' : 'default',
    trafficLightPosition: { x: 14, y: 10 }, // macOS 原生红绿灯 + 透明沉浸顶栏
    roundedCorners: true,
    hasShadow: true,
    fullscreenable: true,
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#111216' : '#e8ecf2',
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: true },
  });
  win.webContents.on('will-navigate', (ev, navUrl) => {
    try {
      const u = new URL(navUrl);
      if (u.protocol !== 'file:' || !decodeURIComponent(u.pathname).startsWith(__dirname)) ev.preventDefault();
    } catch { ev.preventDefault(); }
  });
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  if (process.platform === 'darwin') {
    try {
      const dragGuard = require(path.join(__dirname, 'native', 'perch_mac_drag_guard.node'));
      dragGuard.install(win.getNativeWindowHandle(), 32);
    } catch (e) { console.error('[perch_mac_drag_guard]', e.message); }
  }
  win.on('resize', () => {
    if (htmlFsId && wins.has(htmlFsId)) {
      const t = wins.get(htmlFsId);
      const cb = win.getContentBounds();
      t.view.setBounds({ x: 0, y: 0, width: cb.width, height: cb.height });
      t.bounds = { x: 0, y: 0, width: cb.width, height: cb.height };
    }
  });
  win.on('enter-full-screen', () => {
    if (htmlFsId && wins.has(htmlFsId)) {
      const t = wins.get(htmlFsId);
      const cb = win.getContentBounds();
      t.view.setBounds({ x: 0, y: 0, width: cb.width, height: cb.height });
      t.bounds = { x: 0, y: 0, width: cb.width, height: cb.height };
      if (!t.visible) { t.view.setVisible(true); t.visible = true; }
    }
  });
  win.on('leave-full-screen', () => {
    winWasFullScreenBeforeHtmlFs = false;
    let targetFt = focusedId ? wins.get(focusedId) : null;
    if (htmlFsId) {
      const oldFsId = htmlFsId;
      htmlFsId = null;
      const ft = wins.get(oldFsId);
      if (ft) targetFt = ft;
      if (ft && ft.view && !ft.view.webContents.isDestroyed()) {
        ft.view.setBorderRadius(12);
        ft.bounds = null;
      }
      win?.webContents.send('html-fullscreen', { id: oldFsId, full: false });
    }
    exitHtmlFsInView(targetFt);
    lastWinOrderKey = '';
    setTimeout(() => sendMain('relayout'), 60);
    setTimeout(() => sendMain('relayout'), 260);
  });
  rendererExternalUrlReady = false;
  win.on('blur', () => {
    if (edgeGuideTimer) { clearInterval(edgeGuideTimer); edgeGuideTimer = null; }
    try { edgeView?.setVisible(false); } catch {}
    edgeDir = null;
  });
  win.on('focus', () => { if (edgeView && !edgeGuideTimer) startEdgeGuideLoop(); });
  win.on('closed', () => {
    rendererExternalUrlReady = false;
    if (edgeGuideTimer) { clearInterval(edgeGuideTimer); edgeGuideTimer = null; }
    flushStoreSave();
    for (const id of [...wins.keys()]) closeWin(id);
    for (const v of [edgeView, findView, popView, pwdPromptView, extPopupView, switcherView, dockTipView]) {
      try { if (v?.webContents && !v.webContents.isDestroyed()) v.webContents.close(); } catch {}
    }
    edgeView = null; findView = null; popView = null; pwdPromptView = null; extPopupView = null; switcherView = null; dockTipView = null;
    switcherReady = false; dockTipReady = false; switcherVisible = false; popOpenState = null; extPopupMeta = null;
    lastSwBoundsKey = ''; lastSwSig = '';
    dockTipVisible = false; lastDockTipBounds = ''; lastDockTipText = ''; lastDockTipDark = null;
    popLoadedDark = null; lastWinOrderKey = '';
  });
  win.loadFile(path.join(__dirname, 'index.html'));
  win.webContents.once('did-finish-load', () => { setTimeout(() => { if (win && !win.isDestroyed()) { ensureSwitcherView(); ensureDockTipView(); } }, 300); });
  win.webContents.on('before-input-event', (e, input) => {
    if (input.type === 'keyUp') {
      if (switcherVisible && (input.key === 'Alt' || input.key === 'Meta' || input.key === 'Control')) {
        win.webContents.send('menu-action', 'switch-win-commit');
      }
      return;
    }
    if (input.type !== 'keyDown') return;
    const k = (input.key || '').toLowerCase();
    if (switcherVisible && k === 'escape') { e.preventDefault(); win.webContents.send('menu-action', 'switch-win-cancel'); return; }
    if (switcherVisible && k === 'arrowright') { e.preventDefault(); win.webContents.send('menu-action', 'switch-win-next'); return; }
    if (switcherVisible && k === 'arrowleft') { e.preventDefault(); win.webContents.send('menu-action', 'switch-win-prev'); return; }
    const swAccel = getShortcut('switch-window');
    const mod = process.platform === 'darwin' ? input.meta : input.control;
    if (matchAccelerator(input, swAccel) || (swAccel && matchAccelerator({ ...input, shift: false }, swAccel) && input.shift) || (mod && (k === '`' || k === '~'))) {
      e.preventDefault();
      switcherVisible = true;
      win.webContents.send('menu-action', input.shift ? 'switch-win-prev' : 'switch-win-next');
    }
  });
  win.on('swipe', (e, dir) => {
    const wc = wins.get(focusedId)?.view.webContents; if (!wc) return;
    if (dir === 'right') wc.navigationHistory.goBack();
    if (dir === 'left') wc.navigationHistory.goForward();
  });
  startEdgeGuide();
  ensureSwitcherView();
  initPopView();
  initPwdPromptView();
  initFindView();
}

let findView = null, findTargetId = null;
function initFindView() {
  findView = new WebContentsView({ webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true } });
  findView.setBackgroundColor('#00000000');
  findView.setBorderRadius(99);
  win.contentView.addChildView(findView);
  findView.setVisible(false);
  findView.webContents.on('will-navigate', (e, url) => {
    e.preventDefault();
    if (!url.startsWith('perch-find://')) return;
    const u = new URL(url);
    const act = u.hostname, q = u.searchParams.get('q') || '';
    const wc = findTargetId && wins.get(findTargetId)?.view.webContents;
    if (act === 'close') { closeFindView(); return; }
    if (!wc || wc.isDestroyed()) return;
    if (act === 'query') {
      if (!q) { wc.stopFindInPage('clearSelection'); findView.webContents.executeJavaScript('document.getElementById("cnt").textContent=""').catch(()=>{}); }
      else wc.findInPage(q);
    } else if (act === 'next' && q) wc.findInPage(q, { findNext: true, forward: true });
    else if (act === 'prev' && q) wc.findInPage(q, { findNext: true, forward: false });
  });
}
function closeFindView() {
  if (findTargetId) {
    const wc = wins.get(findTargetId)?.view.webContents;
    if (wc && !wc.isDestroyed()) wc.stopFindInPage('clearSelection');
  }
  findTargetId = null;
  if (findView) findView.setVisible(false);
}
function findHTML(dark) {
  return 'data:text/html;charset=utf-8,' + encodeURIComponent(`<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><style>
    *{box-sizing:border-box;margin:0;font-family:-apple-system,"SF Pro Display","PingFang SC",sans-serif}
    html,body{width:100%;height:100%;background:transparent;overflow:hidden}
    .bar{width:100%;height:100%;display:flex;align-items:center;gap:4px;padding:0 8px 0 12px;border-radius:999px;
      background:${dark ? 'rgba(38,40,48,.96)' : 'rgba(255,255,255,.96)'};
      border:1px solid ${dark ? 'rgba(255,255,255,.16)' : 'rgba(0,0,0,.11)'};
      color:${dark ? '#f5f5f7' : '#111114'};animation:in .2s cubic-bezier(.22,1.25,.36,1)}
    @keyframes in{from{opacity:0;transform:translateY(-6px) scale(.94)}to{opacity:1;transform:none}}
    input{flex:1;min-width:80px;background:transparent;border:0;outline:0;color:inherit;font-size:13px}
    #cnt{font-size:11.5px;opacity:.55;font-variant-numeric:tabular-nums;white-space:nowrap;padding:0 4px}
    button{width:24px;height:24px;border-radius:50%;border:0;background:transparent;color:inherit;cursor:pointer;display:flex;align-items:center;justify-content:center;opacity:.75}
    button:hover{background:${dark ? 'rgba(255,255,255,.12)' : 'rgba(0,0,0,.07)'};opacity:1}
  </style></head><body><div class="bar">
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" style="opacity:.55;flex:none"><circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/></svg>
    <input id="q" placeholder="页内查找…" autofocus>
    <span id="cnt"></span>
    <button id="prev" title="上一个"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="m18 15-6-6-6 6"/></svg></button>
    <button id="next" title="下一个"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="m6 9 6 6 6-6"/></svg></button>
    <button id="cls" title="关闭 (Esc)"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M18 6 6 18M6 6l12 12"/></svg></button>
  </div><script>
    const q=document.getElementById('q');
    const go=(a)=>{location.href='perch-find://'+a+'?q='+encodeURIComponent(q.value)};
    q.addEventListener('input',()=>go('query'));
    q.addEventListener('keydown',e=>{if(e.key==='Enter')go(e.shiftKey?'prev':'next');if(e.key==='Escape')go('close')});
    document.getElementById('prev').onclick=()=>go('prev');
    document.getElementById('next').onclick=()=>go('next');
    document.getElementById('cls').onclick=()=>go('close');
    setTimeout(()=>q.focus(),30);
  </script></body></html>`);
}

let popView = null, popOpenState = null, popLoadedDark = null;
function initPopView() {
  popView = new WebContentsView({ webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true } });
  popView.setBackgroundColor('#00000000');
  popView.setBorderRadius(18);
  win.contentView.addChildView(popView);
  popView.setVisible(false);
  popView.webContents.on('will-navigate', (e, url) => {
    e.preventDefault();
    if (!url.startsWith('perch-pop://')) return;
    const u = new URL(url);
    const act = u.hostname;
    const wid = Number(u.searchParams.get('id') || 0);
    const k = u.searchParams.get('k') || '';
    const v = u.searchParams.get('v') || '';
    win?.webContents.send('pop-action', { act, id: wid, k, v });
  });
}
function closePopView() {
  closeExtPopupView();
  if (!popOpenState) return;
  popOpenState = null;
  if (popView) popView.setVisible(false);
  win?.webContents.send('pop-closed');
}
let extPopupView = null, extPopupMeta = null;
function closeExtPopupView() {
  extPopupMeta = null;
  if (extPopupView) {
    try { if (win && !win.isDestroyed()) win.contentView.removeChildView(extPopupView); } catch {}
    try { extPopupView.webContents.destroy(); } catch {}
    extPopupView = null;
  }
}
function openExtPopupView({ winId, extId, url, anchor }) {
  if (!win || win.isDestroyed() || !url) return false;
  if (extPopupMeta && extPopupMeta.extId === extId && extPopupMeta.winId === winId) {
    closeExtPopupView();
    return true;
  }
  closeExtPopupView();
  const t = winId ? wins.get(winId) : (focusedId ? wins.get(focusedId) : null);
  const wc = t?.view?.webContents;
  const tabId = wc && !wc.isDestroyed() ? wc.id : -1;
  if (chromeExts && wc && !wc.isDestroyed() && !t.incognito) {
    try {
      if (chromeExts.ctx?.store) {
        chromeExts.ctx.store.addWindow(win);
        chromeExts.ctx.store.lastFocusedWindowId = win.id;
      }
      if (!chromeExts.ctx?.store?.getTabById?.(wc.id)) chromeExts.addTab(wc, win);
      chromeExts.selectTab(wc);
      chromeExts.api?.tabs?.createTabDetails?.(wc);
    } catch {}
  }
  let targetUrl = String(url);
  if (tabId >= 0) {
    try {
      const u = new URL(targetUrl);
      if (!u.searchParams.has('tabId')) u.searchParams.set('tabId', String(tabId));
      targetUrl = u.toString();
    } catch {}
  }
  let extPreload = undefined;
  try {
    extPreload = require.resolve('electron-chrome-extensions/preload');
    if (!fs.existsSync(extPreload)) extPreload = undefined;
  } catch {}
  const view = new WebContentsView({
    webPreferences: { partition: PARTITION, contextIsolation: true, nodeIntegration: false, sandbox: true, ...(extPreload ? { preload: extPreload } : {}) },
  });
  extPopupView = view;
  extPopupMeta = { extId, winId, anchor };
  view.setBorderRadius(14);
  try { view.setBackgroundColor(nativeTheme.shouldUseDarkColors ? '#1e2028' : '#ffffff'); } catch {}
  const cb = win.getContentBounds();
  const initW = 380, initH = 480;
  const ax = anchor && typeof anchor.x === 'number' ? anchor.x + (anchor.width || 28) : (cb.width - 18);
  const ay = anchor && typeof anchor.y === 'number' ? anchor.y + (anchor.height || 28) + 8 : 52;
  let curW = 0, curH = 0, shown = false;
  const place = (w, h, force = false) => {
    if (extPopupView !== view || !win || win.isDestroyed()) return;
    const b = win.getContentBounds();
    const pw = Math.max(300, Math.min(540, Math.round(w || initW), b.width - 24));
    const ph = Math.max(180, Math.min(600, Math.round(h || initH), b.height - ay - 16));
    if (!force && curW && Math.abs(pw - curW) <= 8 && Math.abs(ph - curH) <= 8) return;
    curW = pw; curH = ph;
    const px = Math.max(12, Math.min(b.width - pw - 12, Math.round(ax - pw)));
    const py = Math.max(40, Math.min(b.height - ph - 12, Math.round(ay)));
    view.setBounds({ x: px, y: py, width: pw, height: ph });
  };
  const reveal = () => {
    if (shown || extPopupView !== view || !win || win.isDestroyed()) return;
    if (!curW) place(initW, initH, true);
    shown = true;
    view.setVisible(true);
  };
  win.contentView.addChildView(view);
  view.setVisible(false);
  place(initW, initH, true);
  const pwc = view.webContents;
  pwc.setWindowOpenHandler(({ url: cu }) => {
    if (cu && !cu.startsWith('javascript:') && cu !== 'about:blank' && win && !win.isDestroyed()) {
      win.webContents.send('open-window', { url: cu });
    }
    return { action: 'deny' };
  });
  pwc.on('before-input-event', (ev, input) => {
    if (input.type === 'keyDown' && input.key === 'Escape') { ev.preventDefault(); closeExtPopupView(); }
  });
  const fitSize = (force = false) => {
    if (extPopupView !== view || pwc.isDestroyed()) return;
    pwc.executeJavaScript(`(() => {
      const de = document.documentElement, bd = document.body;
      const w = Math.max(de?.scrollWidth || 0, bd?.scrollWidth || 0, bd?.offsetWidth || 0);
      const h = Math.max(de?.scrollHeight || 0, bd?.scrollHeight || 0, bd?.offsetHeight || 0);
      return { w, h };
    })()`).then(sz => {
      if (sz && sz.w > 120 && sz.h > 80) place(sz.w + 2, sz.h + 2, force);
      reveal();
    }).catch(() => reveal());
  };
  const fallbackTimer = setTimeout(reveal, 180);
  pwc.on('did-finish-load', () => {
    clearTimeout(fallbackTimer);
    setTimeout(() => fitSize(true), 24);
    setTimeout(() => fitSize(false), 240);
  });
  pwc.loadURL(targetUrl).catch(() => reveal());
  return true;
}

let pwdPromptView = null, pwdPromptData = null, pwdPromptTimer = null;
function initPwdPromptView() {
  pwdPromptView = new WebContentsView({ webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true } });
  pwdPromptView.setBackgroundColor('#00000000');
  pwdPromptView.setBorderRadius(18);
  win.contentView.addChildView(pwdPromptView);
  pwdPromptView.setVisible(false);
  pwdPromptView.webContents.on('will-navigate', (e, url) => {
    e.preventDefault();
    if (!url.startsWith('panvo-pwd://')) return;
    const act = new URL(url).hostname;
    const cur = pwdPromptData;
    closePwdPrompt();
    if (!cur) return;
    if (act === 'save') {
      upsertPassword({ host: cur.host, username: cur.username, password: cur.password, syncKeychain: true });
    } else if (act === 'never') {
      const rd = rootDomainOf('https://' + cur.host) || cur.host;
      store.passwordNeverHosts = Array.isArray(store.passwordNeverHosts) ? store.passwordNeverHosts : [];
      if (!store.passwordNeverHosts.includes(rd)) store.passwordNeverHosts.push(rd);
      saveStore();
    }
  });
  win.on('resize', () => { if (pwdPromptData && pwdPromptView) positionPwdPrompt(); });
}
function positionPwdPrompt() {
  if (!win || win.isDestroyed() || !pwdPromptView) return;
  const b = win.getContentBounds();
  const pw = 342, ph = 164;
  pwdPromptView.setBounds({ x: Math.max(12, b.width - pw - 16), y: 46, width: pw, height: ph });
}
function closePwdPrompt() {
  clearTimeout(pwdPromptTimer); pwdPromptTimer = null;
  pwdPromptData = null;
  if (pwdPromptView) pwdPromptView.setVisible(false);
}
function showPwdPrompt(data) {
  if (!win || win.isDestroyed() || !pwdPromptView || !data) return;
  pwdPromptData = data;
  const dark = nativeTheme.shouldUseDarkColors;
  const isUpdate = data.mode === 'update';
  const escH = s => String(s || '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const kcTip = isMac && store?.settings?.passwordKeychainSync !== false ? '并同步到系统钥匙串' : '加密保存在本机';
  const html = 'data:text/html;charset=utf-8,' + encodeURIComponent(`<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><style>
    *{box-sizing:border-box;margin:0;font-family:-apple-system,"SF Pro Display","PingFang SC",sans-serif;-webkit-user-select:none}
    html,body{width:100%;height:100%;background:transparent;overflow:hidden}
    .card{width:100%;height:100%;border-radius:18px;padding:14px 16px;display:flex;flex-direction:column;justify-content:space-between;
      background:${dark ? 'rgba(34,36,44,.97)' : 'rgba(252,252,254,.98)'};
      border:1px solid ${dark ? 'rgba(255,255,255,.16)' : 'rgba(20,24,40,.13)'};
      color:${dark ? '#f5f5f7' : '#111114'};
      box-shadow:${dark ? '0 14px 36px rgba(0,0,0,.48),inset 0 1px 0 rgba(255,255,255,.14)' : '0 14px 36px rgba(20,24,40,.16),inset 0 1px 0 #fff'};
      animation:in .22s cubic-bezier(.22,1.2,.36,1)}
    @keyframes in{from{opacity:0;transform:translateY(-8px) scale(.97)}to{opacity:1;transform:none}}
    .top{display:flex;align-items:flex-start;gap:10px}
    .ico{width:34px;height:34px;border-radius:10px;flex:none;display:flex;align-items:center;justify-content:center;
      background:linear-gradient(180deg,#0a84ff,#0066d6);color:#fff;box-shadow:0 4px 12px rgba(0,122,255,.32)}
    .tit{font-size:13.5px;font-weight:700;line-height:1.3}
    .sub{font-size:11.5px;opacity:.62;margin-top:2px}
    .cred{margin:8px 0;padding:7px 10px;border-radius:10px;font-size:12px;display:flex;align-items:center;justify-content:space-between;gap:8px;
      background:${dark ? 'rgba(255,255,255,.07)' : 'rgba(0,0,0,.045)'}}
    .cred span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-weight:500}
    .acts{display:flex;align-items:center;justify-content:flex-end;gap:7px}
    .btn{border:0;border-radius:9px;padding:6px 12px;font-size:12px;font-weight:600;cursor:pointer;text-decoration:none;display:inline-flex;align-items:center}
    .btn.ghost{background:${dark ? 'rgba(255,255,255,.1)' : 'rgba(0,0,0,.06)'};color:inherit}
    .btn.ghost:hover{background:${dark ? 'rgba(255,255,255,.16)' : 'rgba(0,0,0,.1)'}}
    .btn.pri{background:#007aff;color:#fff}.btn.pri:hover{background:#0066d6}
  </style></head><body><div class="card">
    <div class="top">
      <div class="ico"><svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><circle cx="7.5" cy="15.5" r="5.5"/><path d="m21 2-9.6 9.6"/><path d="m15.5 7.5 3 3L22 7l-3-3"/></svg></div>
      <div style="min-width:0;flex:1"><div class="tit">${isUpdate ? '要更新已保存的密码吗？' : '要保存此网站的密码吗？'}</div><div class="sub">${escH(data.host)} · ${kcTip}</div></div>
    </div>
    <div class="cred"><span>${escH(data.username)}</span><span style="opacity:.55;letter-spacing:1px">••••••••</span></div>
    <div class="acts">
      <a class="btn ghost" href="panvo-pwd://never">永不提示</a>
      <a class="btn ghost" href="panvo-pwd://dismiss">暂不</a>
      <a class="btn pri" href="panvo-pwd://save">${isUpdate ? '更新密码' : '保存密码'}</a>
    </div>
  </div></body></html>`);
  try { win.contentView.addChildView(pwdPromptView); } catch {}
  positionPwdPrompt();
  pwdPromptView.setVisible(true);
  pwdPromptView.webContents.loadURL(html).catch(() => {});
  clearTimeout(pwdPromptTimer);
  pwdPromptTimer = setTimeout(() => closePwdPrompt(), 25000);
}
function popHTML(bodyHtml, dark) {
  const nonce = crypto.randomBytes(8).toString('hex');
  return 'data:text/html;charset=utf-8,' + encodeURIComponent(`<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'nonce-${nonce}'; style-src 'unsafe-inline'; img-src data: https: http:; font-src data:;"><style>
    *{box-sizing:border-box;margin:0;font-family:-apple-system,"SF Pro Display","PingFang SC",sans-serif;-webkit-user-select:none}
    html,body{width:100%;height:100%;background:transparent;overflow:hidden;overscroll-behavior:none;padding:0;margin:0}
    .card{width:100%;height:100%;border-radius:18px;padding:13px 14px;overflow-y:auto;overscroll-behavior:none;
      background:${dark ? 'rgba(34,36,44,.97)' : 'rgba(252,252,254,.97)'};
      border:1px solid ${dark ? 'rgba(255,255,255,.15)' : 'rgba(20,24,40,.12)'};
      color:${dark ? '#f5f5f7' : '#111114'};
      box-shadow:${dark ? 'inset 0 1px 0 rgba(255,255,255,.14)' : 'inset 0 1px 0 #fff'};
      animation:in .2s cubic-bezier(.22,1.2,.36,1)}
    .card::-webkit-scrollbar{width:4px} .card::-webkit-scrollbar-thumb{background:rgba(128,128,128,.35);border-radius:99px}
    @keyframes in{from{opacity:0;transform:translateY(-4px) scale(.98)}to{opacity:1;transform:none}}
    .hd{display:flex;align-items:center;justify-content:space-between;margin-bottom:9px;padding:0 2px}
    .hd b{font-size:13.5px} .hd span{font-size:11.5px;opacity:.56;max-width:155px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
    .row{display:flex;align-items:center;justify-content:space-between;gap:10px;padding:7px 6px;border-radius:11px;font-size:13px;text-decoration:none;color:inherit;transition:background .14s}
    .row.act{cursor:pointer} .row.act:hover{background:${dark ? 'rgba(255,255,255,.09)' : 'rgba(0,0,0,.055)'}}
    .row .rl{display:flex;align-items:center;gap:9px;min-width:0;flex:1}
    .row .ic{width:16px;height:16px;flex:none;display:inline-flex;align-items:center;justify-content:center;opacity:.82}
    .row small{display:block;font-size:11.5px;opacity:.56;margin-top:1px}
    .div{height:1px;background:${dark ? 'rgba(255,255,255,.11)' : 'rgba(0,0,0,.08)'};margin:6px 2px}
    .zbox{display:flex;align-items:center;gap:6px;padding:2px 2px 6px}
    .zpill-in{flex:1;min-width:0;text-align:center;font-size:13px;font-weight:600;font-variant-numeric:tabular-nums;padding:6px 8px;border-radius:999px;
      border:1px solid transparent;outline:0;background:${dark ? 'rgba(255,255,255,.1)' : 'rgba(0,0,0,.055)'};color:inherit;
      -webkit-user-select:text;transition:background .15s,border-color .15s}
    .zpill-in:hover{background:${dark ? 'rgba(255,255,255,.15)' : 'rgba(0,0,0,.09)'}}
    .zpill-in:focus{background:${dark ? 'rgba(255,255,255,.18)' : '#fff'};border-color:${dark ? 'rgba(255,255,255,.28)' : 'rgba(0,0,0,.22)'}}
    .zpresets{display:flex;gap:4px;padding:0 2px 8px}
    .zpresets a{flex:1;text-align:center;font-size:11.5px;font-weight:500;font-variant-numeric:tabular-nums;padding:4px 0;border-radius:999px;
      text-decoration:none;color:inherit;opacity:.7;background:${dark ? 'rgba(255,255,255,.06)' : 'rgba(0,0,0,.04)'};transition:background .14s,opacity .14s}
    .zpresets a:hover,.zpresets a.on{opacity:1;background:${dark ? 'rgba(255,255,255,.16)' : 'rgba(0,0,0,.09)'};font-weight:600}
    .zstep{width:30px;height:30px;border-radius:999px;border:1px solid ${dark ? 'rgba(255,255,255,.16)' : 'rgba(0,0,0,.09)'};
      background:${dark ? 'rgba(255,255,255,.12)' : 'rgba(255,255,255,.85)'};color:inherit;text-decoration:none;
      display:flex;align-items:center;justify-content:center;font-size:16px;font-weight:500}
    .zstep:hover{transform:scale(1.06)}
    .seg{display:flex;gap:3px;padding:3px;border-radius:999px;background:${dark ? 'rgba(255,255,255,.09)' : 'rgba(0,0,0,.055)'};margin:2px 0 4px}
    .seg a{flex:1;display:flex;align-items:center;justify-content:center;gap:4px;padding:5px 0;border-radius:999px;font-size:12px;font-weight:500;
      text-decoration:none;color:inherit;opacity:.68;transition:background .16s,opacity .16s}
    .seg a.on{background:${dark ? 'rgba(255,255,255,.2)' : '#fff'};opacity:1;font-weight:600;box-shadow:0 2px 6px rgba(0,0,0,.14)}
    .sw{position:relative;width:46px;height:24px;border-radius:999px;flex:none;display:block;
      background:${dark ? 'linear-gradient(180deg,rgba(255,255,255,.16),rgba(255,255,255,.11))' : 'linear-gradient(180deg,rgba(120,128,144,.26),rgba(120,128,144,.18))'};
      border:1px solid ${dark ? 'rgba(255,255,255,.14)' : 'rgba(0,0,0,.08)'};
      box-shadow:inset 0 1.5px 3px rgba(0,0,0,${dark ? '.32' : '.12'});transition:background .22s,border-color .22s,box-shadow .22s}
    .sw.on{background:${dark ? 'linear-gradient(180deg,rgba(48,209,88,.92),rgba(34,197,94,.96))' : 'linear-gradient(180deg,rgba(52,211,102,.96),rgba(38,192,86,.98))'};
      border-color:${dark ? 'rgba(74,222,128,.4)' : 'rgba(34,197,94,.45)'};
      box-shadow:inset 0 1.5px 3px rgba(0,0,0,.14),0 3px 10px rgba(48,209,88,.34)}
    .sw i{position:absolute;top:2px;left:2px;width:24px;height:18px;border-radius:999px;
      background:linear-gradient(180deg,#ffffff 0%,#f5f7fb 100%);
      box-shadow:0 2px 5px rgba(0,0,0,.22),inset 0 1px 0 #fff;transition:transform .24s cubic-bezier(.22,1.28,.36,1)}
    .sw.on i{transform:translateX(16px)}
    .ic-pill{width:22px;height:22px;border-radius:6px;display:inline-flex;align-items:center;justify-content:center;color:#fff;flex:none;box-shadow:0 1px 3px rgba(0,0,0,.14)}
    .btn{display:flex;align-items:center;justify-content:center;gap:6px;width:100%;padding:7px 12px;border-radius:999px;font-size:12.5px;font-weight:600;text-decoration:none;
      background:${dark ? 'rgba(255,255,255,.12)' : 'rgba(0,0,0,.06)'};color:inherit;border:1px solid ${dark ? 'rgba(255,255,255,.14)' : 'rgba(0,0,0,.07)'}}
    .btn:hover{background:${dark ? 'rgba(255,255,255,.18)' : 'rgba(0,0,0,.1)'}}
    .danger{color:#ff453a}
  </style></head><body><div class="card" id="card">${bodyHtml}</div><script nonce="${nonce}">
    document.addEventListener('focusin', e => {
      const inp = e.target.closest?.('.zpill-in');
      if (!inp) return;
      inp.value = inp.value.replace(/%/g, '').trim();
      setTimeout(() => inp.select(), 0);
    });
    function commitZoom(inp) {
      const raw = parseFloat(String(inp.value || '').replace(/[^0-9.]/g, ''));
      if (!isNaN(raw) && raw >= 50 && raw <= 250) {
        const pct = Math.round(raw);
        inp.value = pct + '%';
        location.href = 'perch-pop://zoom?id=' + inp.dataset.id + '&k=set&v=' + pct;
      } else {
        inp.value = (inp.dataset.cur || '100') + '%';
      }
    }
    document.addEventListener('keydown', e => {
      const inp = e.target.closest?.('.zpill-in');
      if (!inp) return;
      if (e.key === 'Enter') { e.preventDefault(); commitZoom(inp); inp.blur(); }
      if (e.key === 'Escape') { inp.value = (inp.dataset.cur || '100') + '%'; inp.blur(); }
    });
    document.addEventListener('focusout', e => {
      const inp = e.target.closest?.('.zpill-in');
      if (inp) commitZoom(inp);
    });
  </script></body></html>`);
}
async function resizePopToContent(b) {
  if (!popView || !popOpenState) return;
  try {
    const sh = await popView.webContents.executeJavaScript('(() => { const c = document.getElementById("card"); if (!c) return 0; c.style.height = "auto"; const h = Math.ceil(c.scrollHeight); c.style.height = "100%"; return h; })()').catch(() => 0);
    if (sh > 60 && popOpenState) {
      const cb = win.getContentBounds();
      const maxH = Math.max(180, cb.height - Math.round(b.y) - 12);
      const nh = Math.min(maxH, sh + 2);
      popView.setBounds({ x: Math.round(b.x), y: Math.round(b.y), width: Math.round(b.width), height: nh });
    }
  } catch {}
}
async function applyReaderMode(t, enable) {
  if (!t || !t.view || t.view.webContents.isDestroyed()) return;
  const wc = t.view.webContents;
  if (!enable) {
    wc.executeJavaScript('document.getElementById("__perch_reader")?.remove();document.documentElement.style.overflow="";').catch(() => {});
    return;
  }
  const dark = nativeTheme.shouldUseDarkColors;
  wc.executeJavaScript(`(() => {
    document.getElementById('__perch_reader')?.remove();
    const title = (document.querySelector('h1')?.innerText || document.title || '').trim();
    const cand = document.querySelector('article, main, [role="main"], .article, .post-content, #content') || document.body;
    const blocks = [...cand.querySelectorAll('h1,h2,h3,p,blockquote,pre,li,img')].filter(el => {
      if (el.tagName === 'IMG') return el.naturalWidth > 220 && el.naturalHeight > 120;
      const tx = (el.innerText || '').trim();
      return tx.length > 18;
    }).slice(0, 120);
    const wrap = document.createElement('div');
    wrap.id = '__perch_reader';
    wrap.style.cssText = 'position:fixed;inset:0;z-index:2147483647;overflow-y:auto;padding:56px 24px 96px;'
      + 'background:${dark ? '#16171b' : '#fbfaf8'};color:${dark ? '#ececef' : '#1d1d1f'};'
      + 'font-family:-apple-system,"SF Pro Text","PingFang SC",serif;line-height:1.85;font-size:17px;';
    const inner = document.createElement('div');
    inner.style.cssText = 'max-width:720px;margin:0 auto;';
    const h = document.createElement('h1');
    h.textContent = title;
    h.style.cssText = 'font-size:28px;line-height:1.35;margin:0 0 24px;font-weight:700;letter-spacing:-.01em;';
    inner.appendChild(h);
    if (!blocks.length) {
      const p = document.createElement('p');
      p.textContent = (document.body?.innerText || '').slice(0, 6000);
      p.style.whiteSpace = 'pre-wrap';
      inner.appendChild(p);
    } else {
      for (const b of blocks) {
        if (b.tagName === 'IMG') {
          const im = document.createElement('img'); im.src = b.src;
          im.style.cssText = 'max-width:100%;border-radius:12px;margin:18px 0;display:block;';
          inner.appendChild(im);
        } else {
          const el = document.createElement(b.tagName === 'LI' ? 'p' : b.tagName);
          el.textContent = b.innerText.trim();
          el.style.margin = '0 0 14px';
          inner.appendChild(el);
        }
      }
    }
    wrap.appendChild(inner);
    document.documentElement.appendChild(wrap);
    document.documentElement.style.overflow = 'hidden';
  })()`).catch(() => {});
}

let edgeView = null, edgeTarget = null, edgeDir = null;
function edgeHTML(dir) {
  const d = dir === 'back' ? 'm15 18-6-6 6-6' : 'm9 18 6-6-6-6'; // Lucide chevron
  return 'data:text/html;charset=utf-8,' + encodeURIComponent(`<!doctype html><style>
    html,body{margin:0;width:100%;height:100%;background:transparent;overflow:hidden;display:flex;align-items:center;justify-content:center}
    a{display:flex;align-items:center;justify-content:center;width:42px;height:42px;border-radius:50%;
      background:linear-gradient(180deg,rgba(255,255,255,.94),rgba(246,247,250,.88));
      border:1px solid rgba(0,0,0,.1);
      box-shadow:0 2px 8px rgba(0,0,0,.1),0 1px 2px rgba(0,0,0,.06),inset 0 1px 0 rgba(255,255,255,.95);
      transition:transform .22s cubic-bezier(.34,1.56,.64,1),box-shadow .2s ease;
      animation:in .28s cubic-bezier(.22,1.28,.36,1)}
    a:hover{transform:scale(1.06);box-shadow:0 4px 10px rgba(0,0,0,.14),0 1px 3px rgba(0,0,0,.08),inset 0 1px 0 #fff}
    a:active{transform:scale(.92);transition-duration:.08s}
    svg{width:20px;height:20px;fill:none;stroke:#1d1d1f;stroke-width:2.2;stroke-linecap:round;stroke-linejoin:round}
    @keyframes in{from{opacity:0;transform:scale(.6) translateX(${dir === 'back' ? '-10px' : '10px'})}to{opacity:1;transform:none}}
    </style><a href="perch://${dir}"><svg viewBox="0 0 24 24"><path d="${d}"/></svg></a>`);
}
let edgeGuideTimer = null;
function startEdgeGuide() {
  if (!win || win.isDestroyed()) return;
  if (!edgeView) {
    edgeView = new WebContentsView({ webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true, backgroundThrottling: false } });
    edgeView.setBackgroundColor('#00000000');
    win.contentView.addChildView(edgeView);
    edgeView.setVisible(false);
    edgeView.webContents.on('will-navigate', (e, url) => {
      e.preventDefault();
      if (!edgeTarget) return;
      const t = wins.get(edgeTarget.id);
      if (!t || !t.view || t.view.webContents.isDestroyed()) return;
      t._allowCrossNavUntil = Date.now() + 2500;
      if (url === 'perch://back') t.view.webContents.navigationHistory.goBack();
      else if (url === 'perch://fwd') t.view.webContents.navigationHistory.goForward();
    });
  }
  startEdgeGuideLoop();
}
function startEdgeGuideLoop() {
  if (edgeGuideTimer) return;
  edgeGuideTimer = setInterval(() => {
    if (!win || win.isDestroyed() || !edgeView || !edgeTarget || !win.isFocused()) {
      edgeView.setVisible(false); edgeDir = null; return;
    }
    const t = wins.get(edgeTarget.id);
    if (!t) { edgeView.setVisible(false); return; }
    const cb = win.getContentBounds(), p = screen.getCursorScreenPoint();
    const r = edgeTarget.rect;
    const x = p.x - cb.x, y = p.y - cb.y;
    if (edgeTarget.focusMode && edgeTarget.winRect && !htmlFsId) {
      const wr = edgeTarget.winRect;
      const inX = x >= wr.x && x <= wr.x + wr.width;
      const nearTop = inX && y >= wr.y - 4 && y <= wr.y + 18;
      const inBar = inX && y >= wr.y - 4 && y <= wr.y + 60;
      if (nearTop && !edgeTarget._revealed) {
        if (!edgeTarget._topHoverAt) edgeTarget._topHoverAt = Date.now();
        if (Date.now() - edgeTarget._topHoverAt >= 420) {
          edgeTarget._revealed = true;
          win.webContents.send('focus-reveal', { id: edgeTarget.id, show: true });
        }
      } else if (!nearTop && !edgeTarget._revealed) {
        edgeTarget._topHoverAt = 0;
      } else if (!inBar && edgeTarget._revealed && !popOpenState) {
        edgeTarget._topHoverAt = 0;
        edgeTarget._revealed = false;
        win.webContents.send('focus-reveal', { id: edgeTarget.id, show: false });
      }
    }
    const inY = y > r.y + 30 && y < r.y + r.height - 30;
    let dir = null;
    if (inY && x >= r.x && x < r.x + 30 && t.canBack) dir = 'back';
    if (inY && x <= r.x + r.width && x > r.x + r.width - 30 && t.canFwd) dir = 'fwd';
    if (!dir && edgeDir) {
      const b = edgeView.getBounds();
      const cx = b.x + b.width / 2, cy = b.y + b.height / 2;
      if (Math.hypot(x - cx, y - cy) <= 26) dir = edgeDir;
    }
    if (!dir) { if (edgeDir) { edgeDir = null; edgeView.setVisible(false); } return; }
    if (dir !== edgeDir) {
      edgeDir = dir;
      edgeView.webContents.loadURL(edgeHTML(dir)).catch(() => {});
      edgeView.setBounds({ x: Math.round(dir === 'back' ? r.x : r.x + r.width - 72),
        y: Math.round(r.y + r.height / 2 - 36), width: 72, height: 72 });
      win.contentView.addChildView(edgeView); // 保持在网页视图之上
      edgeView.setVisible(true);
    }
  }, 70);
}
function buildMenu() {
  const act = a => () => win?.webContents.send('menu-action', a);
  const lang = store?.settings?.language || 'zh-CN';
  const M = lang === 'en-US' ? {
    about:'About Panvo', settings:'Settings…', hide:'Hide Panvo', hideOthers:'Hide Others', unhide:'Show All', quit:'Quit Panvo',
    file:'File', newWin:'New Window', reopen:'Reopen Closed Tab', closeWin:'Close Window / Tab',
    edit:'Edit', undo:'Undo', redo:'Redo', cut:'Cut', copy:'Copy', paste:'Paste', selectAll:'Select All', find:'Find in Page',
    view:'View', reload:'Reload', hardReload:'Hard Reload (Ignore Cache)', focus:'Focus Mode', cmd:'Search / Command Palette',
    actual:'Actual Size', zoomIn:'Zoom In', zoomOut:'Zoom Out', launchpad:'Launchpad', store:'Web Store',
    window:'Window', nextWin:'Next Window', min:'Minimize', fill:'Fill', left:'Tile Left Half', right:'Tile Right Half',
    history:'History', downloads:'Downloads', front:'Bring All to Front',
  } : lang === 'zh-TW' ? {
    about:'關於 Panvo', settings:'設定…', hide:'隱藏 Panvo', hideOthers:'隱藏其他', unhide:'顯示全部', quit:'結束 Panvo',
    file:'檔案', newWin:'新增視窗', reopen:'重新開啟關閉的分頁', closeWin:'關閉視窗 / 分頁',
    edit:'編輯', undo:'還原', redo:'重做', cut:'剪下', copy:'拷貝', paste:'貼上', selectAll:'全選', find:'頁內尋找',
    view:'檢視', reload:'重新載入', hardReload:'強制重新整理（忽略快取）', focus:'專注模式', cmd:'聚焦搜尋 / 指令面板',
    actual:'實際大小', zoomIn:'放大', zoomOut:'縮小', launchpad:'啟動台', store:'網頁商店',
    window:'視窗', nextWin:'切換下一個視窗', min:'最小化', fill:'填滿', left:'左半分割', right:'右半分割',
    history:'歷史記錄', downloads:'下載', front:'將所有視窗移至最前',
  } : {
    about:'关于 Panvo', settings:'设置…', hide:'隐藏 Panvo', hideOthers:'隐藏其他', unhide:'全部显示', quit:'退出 Panvo',
    file:'文件', newWin:'新建窗口', reopen:'重新打开关闭的标签', closeWin:'关闭窗口 / 标签', closeAllWin:'关闭所有窗口',
    edit:'编辑', undo:'撤销', redo:'重做', cut:'剪切', copy:'复制', paste:'粘贴', selectAll:'全选', find:'页内查找',
    view:'视图', reload:'重新加载', hardReload:'强制刷新（忽略缓存）', focus:'专注模式', cmd:'聚焦搜索 / 命令面板',
    actual:'实际大小', zoomIn:'放大', zoomOut:'缩小', launchpad:'启动台', store:'网页商店',
    window:'窗口', nextWin:'切换下一个窗口', min:'最小化', fill:'填充', left:'左半屏平铺', right:'右半屏平铺',
    history:'历史记录', downloads:'下载', front:'前置全部窗口',
  };
  const tpl = [
    { label: 'Panvo', submenu: [
      { label: M.about, click: act('about') },
      { type: 'separator' },
      { label: M.settings, accelerator: 'CmdOrCtrl+,', click: act('settings') },
      { type: 'separator' },
      { role: 'hide', label: M.hide },
      { role: 'hideOthers', label: M.hideOthers },
      { role: 'unhide', label: M.unhide },
      { type: 'separator' },
      { role: 'quit', label: M.quit },
    ]},
    { label: M.file, submenu: [
      { label: M.newWin, accelerator: getShortcut('new-window'), click: act('new-window') },
      { label: M.reopen, accelerator: getShortcut('reopen-tab'), click: act('reopen-tab') },
      { label: M.closeWin, accelerator: getShortcut('close-window'), click: act('close-window') },
      { label: M.closeAllWin || 'Close All Windows', accelerator: getShortcut('close-all-windows'), click: act('close-all-windows') },
    ]},
    { label: M.edit, submenu: [
      { role: 'undo', label: M.undo }, { role: 'redo', label: M.redo },
      { type: 'separator' },
      { role: 'cut', label: M.cut }, { role: 'copy', label: M.copy },
      { role: 'paste', label: M.paste }, { role: 'selectAll', label: M.selectAll },
      { type: 'separator' },
      { label: M.find, accelerator: getShortcut('find'), click: act('find') },
    ]},
    { label: M.view, submenu: [
      { label: M.reload, accelerator: getShortcut('reload'), click: act('reload') },
      { label: M.hardReload, accelerator: getShortcut('hard-reload'), click: () => { const t = wins.get(focusedId); t?.view?.webContents?.reloadIgnoringCache(); } },
      { type: 'separator' },
      { label: M.focus, accelerator: getShortcut('toggle-focus-mode'), click: act('toggle-focus-mode') },
      { label: M.cmd, accelerator: getShortcut('cmd-palette'), click: act('cmd-palette') },
      { type: 'separator' },
      { label: M.actual, accelerator: 'CmdOrCtrl+0', click: act('zoom-reset') },
      { label: M.zoomIn, accelerator: 'CmdOrCtrl+=', click: act('zoom-in') },
      { label: M.zoomOut, accelerator: 'CmdOrCtrl+-', click: act('zoom-out') },
      { type: 'separator' },
      { label: M.launchpad, click: act('launchpad') },
      { label: M.store, click: act('store') },
    ]},
    { label: M.window, submenu: [
      { label: M.nextWin, click: act('switch-win-next') },
      { label: M.min, accelerator: 'CmdOrCtrl+M', click: act('minimize') },
      { type: 'separator' },
      { label: M.fill, click: act('tile-fill') },
      { label: M.left, click: act('tile-left') },
      { label: M.right, click: act('tile-right') },
      { type: 'separator' },
      { label: M.history, click: act('history') },
      { label: M.downloads, click: act('downloads') },
      { type: 'separator' },
      { role: 'front', label: M.front },
    ]},
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(tpl));
}
function syncViewsBackground(dark) {
  const bg = dark ? '#18191d' : '#ffffff';
  for (const t of wins.values()) {
    try { if (t.view && !t.view.webContents.isDestroyed()) t.view.setBackgroundColor(bg); } catch {}
  }
}
let _lastSyncedThemeDark = null;
function syncAllTabsTheme() {
  for (const t of wins.values()) {
    if (!t || t._closed || t.sleeping || !t.view || t.view.webContents.isDestroyed()) continue;
    applySiteExtensions(t);
  }
}
function syncDockIcon(dark) {
  if (!isMac || !app.dock || typeof app.dock.setIcon !== 'function') return;
  try {
    const p = path.join(__dirname, dark ? 'app-icon-dark.png' : 'app-icon-light.png');
    if (fs.existsSync(p)) {
      const img = nativeImage.createFromPath(p);
      if (img && !img.isEmpty()) app.dock.setIcon(img);
    }
  } catch {}
}
function applyNativeTheme() {
  const mode = store?.settings?.theme || 'system';
  nativeTheme.themeSource = ['system', 'light', 'dark'].includes(mode) ? mode : 'system';
  const dark = nativeTheme.shouldUseDarkColors;
  syncDockIcon(dark);
  syncViewsBackground(dark);
  if (_lastSyncedThemeDark !== dark) {
    _lastSyncedThemeDark = dark;
    syncAllTabsTheme(dark);
  }
  if (win && !win.isDestroyed()) {
    win.setBackgroundColor(dark ? '#111216' : '#e8ecf2');
    sendMain('theme-changed', { mode: nativeTheme.themeSource, dark });
  }
}
const installedSessionHandlers = new WeakSet();
const pendingPermPrompts = new Map();
const activeDownloads = new Map(); // id -> Electron.DownloadItem
function pushDownloads() {
  if (win && !win.isDestroyed()) win.webContents.send('downloads', store.downloads);
}
function installSessionHandlers(ses) {
  if (!ses || installedSessionHandlers.has(ses)) return;
  installedSessionHandlers.add(ses);
  if (!DESKTOP_UA) {
    DESKTOP_UA = ses.getUserAgent().replace(/\s*Electron\/[^\s]+/g, '').replace(/\s*(?:perch|cayo)-browser\/[^\s]+/gi, '').replace(/\s*panvo\/[^\s]+/gi, '');
  }
  if (DESKTOP_UA && ses.getUserAgent() !== DESKTOP_UA) {
    try { ses.setUserAgent(DESKTOP_UA); } catch {}
  }
  const resolvePermRule = (permission, details) => {
    const rules = store.settings.sitePermRules || {};
    const fallback = store.settings.permissionsAllow !== false ? 'ask' : 'deny';
    if (permission === 'media') {
      const mts = Array.isArray(details?.mediaTypes) ? details.mediaTypes : [];
      if (mts.includes('video') && !mts.includes('audio')) return rules.camera || fallback;
      if (mts.includes('audio') && !mts.includes('video')) return rules.microphone || fallback;
      const c = rules.camera || fallback, m = rules.microphone || fallback;
      if (c === 'deny' || m === 'deny') return 'deny';
      if (c === 'ask' || m === 'ask') return 'ask';
      return 'allow';
    }
    if (permission === 'geolocation') return rules.geolocation || fallback;
    if (permission === 'notifications') return rules.notifications || fallback;
    if (permission === 'clipboard-read' || permission === 'clipboard-sanitized-write') return rules.clipboard || fallback;
    if (permission === 'mediaKeySystem' || permission === 'midi' || permission === 'midiSysex') return rules.mediaKeySystem || fallback;
    return fallback;
  };
  const permNames = { media: '摄像头 / 麦克风', geolocation: '地理位置', notifications: '桌面通知', 'clipboard-read': '读取剪贴板', 'clipboard-sanitized-write': '写入剪贴板', mediaKeySystem: '受保护媒体播放' };
  ses.setPermissionRequestHandler(async (wc, permission, callback, details) => {
    const rule = resolvePermRule(permission, details);
    if (rule === 'allow') return callback(true);
    if (rule === 'deny') return callback(false);
    let host = '当前网站', originKey = 'unknown';
    try {
      const u = new URL(details?.requestingUrl || wc.getURL());
      host = u.hostname || host;
      originKey = (u.origin && u.origin !== 'null') ? u.origin : host;
    } catch {}
    const decKey = `${originKey}|${permission}`;
    store.sitePermDecisions = store.sitePermDecisions || {};
    if (store.sitePermDecisions[decKey] === 'allow') return callback(true);
    if (store.sitePermDecisions[decKey] === 'deny') return callback(false);
    if (pendingPermPrompts.has(decKey)) {
      const ok = await pendingPermPrompts.get(decKey);
      return callback(!!ok);
    }
    const label = permNames[permission] || permission;
    const p = dialog.showMessageBox(win, {
      type: 'question',
      title: '网站权限请求',
      message: `${host} 请求使用「${label}」权限`,
      detail: '选择后将记住该网站的权限决定，可在「设置 → 隐私与安全 → 网页权限策略」中调整。',
      buttons: ['始终允许', '仅本次允许', '拒绝'],
      defaultId: 2,
      cancelId: 2,
    }).then(r => {
      if (r.response === 0) { store.sitePermDecisions[decKey] = 'allow'; saveStore(); return true; }
      if (r.response === 1) return true;
      store.sitePermDecisions[decKey] = 'deny'; saveStore();
      return false;
    }).catch(() => false).finally(() => pendingPermPrompts.delete(decKey));
    pendingPermPrompts.set(decKey, p);
    callback(await p);
  });
  ses.setPermissionCheckHandler((wc, permission, origin, details) => {
    const rule = resolvePermRule(permission, details);
    if (rule === 'deny') return false;
    try {
      const raw = origin || wc?.getURL() || '';
      let originKey = '';
      try { const u = new URL(raw); originKey = (u.origin && u.origin !== 'null') ? u.origin : u.hostname; } catch {}
      const dec = originKey ? store?.sitePermDecisions?.[`${originKey}|${permission}`] : undefined;
      if (dec === 'deny') return false;
      if (dec === 'allow') return true;
      if (rule === 'ask' && permission === 'clipboard-read') return false;
    } catch {}
    return true;
  });
  if (ses.setDevicePermissionHandler) ses.setDevicePermissionHandler(() => false);
  ses.on('will-download', (e, item, wc) => {
    const customDir = store.settings.downloadDir;
    if (!store.settings.downloadAsk && customDir && fs.existsSync(customDir)) {
      const base = item.getFilename() || 'download';
      const ext = path.extname(base), stem = path.basename(base, ext);
      let target = path.join(customDir, base), n = 1;
      while (fs.existsSync(target) && n < 999) { target = path.join(customDir, `${stem} (${n++})${ext}`); }
      item.setSavePath(target);
    }
    const isIncog = !ses.isPersistent() || [...wins.values()].some(w => w.incognito && w.view?.webContents === wc);
    if (isIncog) return;
    const id = Date.now() + '-' + Math.random().toString(36).slice(2, 6);
    const rec = {
      id,
      name: item.getFilename() || '未命名文件',
      url: item.getURL(),
      state: 'progressing',
      paused: false,
      canResume: false,
      received: 0,
      total: item.getTotalBytes(),
      speed: 0,
      path: item.getSavePath() || '',
      time: Date.now(),
    };
    activeDownloads.set(id, item);
    store.downloads.unshift(rec);
    saveStore();
    pushDownloads();
    let lastBytes = 0, lastTs = Date.now(), lastPush = 0;
    item.on('updated', (ev, state) => {
      const now = Date.now();
      const recv = item.getReceivedBytes();
      const dt = (now - lastTs) / 1000;
      const isPaused = item.isPaused();
      const prevState = rec.state;
      const prevPaused = rec.paused;
      rec.received = recv;
      rec.total = item.getTotalBytes() || rec.total;
      rec.paused = isPaused;
      rec.canResume = item.canResume();
      rec.path = item.getSavePath() || rec.path;
      rec.state = isPaused ? 'paused' : (state === 'interrupted' ? 'interrupted' : 'progressing');
      if (isPaused || state === 'interrupted') {
        rec.speed = 0;
        lastBytes = recv;
        lastTs = now;
      } else if (dt >= 0.35) {
        const inst = Math.max(0, (recv - lastBytes) / dt);
        rec.speed = rec.speed > 0 ? Math.round(rec.speed * 0.6 + inst * 0.4) : Math.round(inst);
        lastBytes = recv;
        lastTs = now;
      }
      if (rec.state !== prevState || rec.paused !== prevPaused || now - lastPush >= 220) {
        lastPush = now;
        pushDownloads();
      }
    });
    item.once('done', (ev, state) => {
      activeDownloads.delete(id);
      rec.state = state;
      rec.paused = false;
      rec.canResume = false;
      rec.speed = 0;
      rec.path = item.getSavePath() || rec.path;
      rec.received = item.getReceivedBytes();
      rec.total = item.getTotalBytes() || rec.total;
      saveStore();
      pushDownloads();
    });
  });
}
app.whenReady().then(async () => {
  if (components && typeof components.whenReady === 'function') {
    await Promise.race([
      components.whenReady().catch(() => {}),
      new Promise(r => setTimeout(r, 4000)),
    ]);
  }
  loadStore();
  logger.initLogger(app.getPath('userData'));
  process.on('uncaughtException', err => logger.error('process', 'Uncaught exception', err));
  process.on('unhandledRejection', reason => logger.error('process', 'Unhandled rejection', reason));
  app.on('render-process-gone', (e, wc, details) => logger.error('renderer', 'Render process gone', details));
  installLanCertTrust(session.defaultSession);
  installLanCertTrust(session.fromPartition(PARTITION));
  applyNativeTheme();
  applyProxyRules();
  nativeTheme.on('updated', () => {
    const dark = nativeTheme.shouldUseDarkColors;
    syncDockIcon(dark);
    syncViewsBackground(dark);
    if (_lastSyncedThemeDark !== dark) {
      _lastSyncedThemeDark = dark;
      syncAllTabsTheme(dark);
    }
    if (win && !win.isDestroyed()) {
      win.setBackgroundColor(dark ? '#111216' : '#e8ecf2');
      sendMain('theme-changed', { mode: nativeTheme.themeSource, dark });
    }
  });
  buildMenu();
  const ses = session.fromPartition(PARTITION);
  DESKTOP_UA = ses.getUserAgent().replace(/\s*Electron\/[^\s]+/g, '').replace(/\s*(?:perch|cayo)-browser\/[^\s]+/gi, '').replace(/\s*panvo\/[^\s]+/gi, '');
  ses.setUserAgent(DESKTOP_UA);
  if (ElectronChromeExtensions) {
    try {
      chromeExts = new ElectronChromeExtensions({
        session: ses,
        createTab: async details => {
          const u = details?.url || 'about:blank';
          const newId = createWin(u);
          const nt = wins.get(newId);
          return [nt.view.webContents, win];
        },
        selectTab: tab => {
          if (!tab) return;
          for (const [wid, tw] of wins.entries()) {
            const wc = tw?.view?.webContents;
            if (wc && !wc.isDestroyed() && wc === tab) {
              focusedId = wid;
              if (win && !win.isDestroyed() && win.webContents && !win.webContents.isDestroyed()) {
                win.webContents.send('win-focused', wid);
              }
              break;
            }
          }
        },
        removeTab: tab => {
          if (!tab) return;
          for (const [wid, tw] of wins.entries()) {
            const wc = tw?.view?.webContents;
            if (wc === tab) {
              closeWin(wid);
              if (win && !win.isDestroyed() && win.webContents && !win.webContents.isDestroyed()) {
                win.webContents.send('close-window', wid);
              }
              break;
            }
          }
        },
      });
    } catch (err) {
      console.error('[ext] init ElectronChromeExtensions failed:', err);
    }
  }
  (async () => {
    const extApi = ses.extensions || ses;
    if (extApi && extApi.loadExtension) {
      for (const rawDir of store.chromeExtensions || []) {
        const dir = findManifestDir(rawDir) || rawDir;
        if (dir && fs.existsSync(dir)) {
          try { await extApi.loadExtension(dir, { allowFileAccess: true }); }
          catch (err) { console.warn('[ext] loadExtension failed:', dir, err?.message || err); }
        }
      }
    }
  })();
  installSessionHandlers(ses);
  createWindow();
  mcpManager = createMcpManager({
    app, wins, getMainWin: () => win, getStore: () => store, saveStore,
    createWin, closeWin, normalizeInput, sendState,
  });
  mcpManager.start().catch(err => console.warn('[mcp] start failed:', err?.message || err));
  appUpdater = createUpdater({
    currentVersion: app.getVersion() || pkgMeta.version || '1.0.0',
    defaultRepo: pkgMeta.repository,
    fetchImpl: (url, init) => net.fetch(url, init),
    logger,
    getStore: () => store,
    onUpdateAvailable: info => sendMain('app:update-available', info),
  });
  appUpdater.startAutoSchedule();
  setTimeout(() => { syncBgMonitors(); pollGmailUnread(); pollGithubUnread(); pollOpenBilibiliUnread(); }, 3500);
  setInterval(() => { pollGmailUnread(); pollGithubUnread(); }, 45000);
  setInterval(() => pollOpenBilibiliUnread(), 25000);
  const deviceMemGB = os.totalmem() / (1024 ** 3);
  const perfTier = deviceMemGB <= 9
    ? { maxActive: 4, pressureIdleMs: 90000, memCeilingMB: 1800, gpuCeilingMB: 650 }
    : deviceMemGB <= 18
      ? { maxActive: 6, pressureIdleMs: 120000, memCeilingMB: 3000, gpuCeilingMB: 850 }
      : { maxActive: 10, pressureIdleMs: 300000, memCeilingMB: 5200, gpuCeilingMB: 1200 };
  setInterval(() => {
    if (store?.settings?.tabSleepEnabled === false) return;
    const now = Date.now();
    const mins = Math.max(5, Number(store.settings.tabSleepMinutes) || 30);
    const cutoff = now - mins * 60000;
    let totalMemMB = 0, gpuMemMB = 0;
    try {
      for (const m of app.getAppMetrics()) {
        const kb = (m.memory && (m.memory.workingSetSize || m.memory.privateBytes)) || 0;
        const mb = kb / 1024;
        totalMemMB += mb;
        if (m.type === 'GPU') gpuMemMB += mb;
      }
    } catch {}
    const underPressure = totalMemMB > perfTier.memCeilingMB || gpuMemMB > perfTier.gpuCeilingMB;
    const wl = String(store.settings.tabSleepWhitelist || '').split(/[,，\s]+/).map(x => x.trim().toLowerCase()).filter(Boolean);
    const activeEntries = [];
    for (const [id, t] of wins.entries()) {
      if (t.view && !t.view.webContents.isDestroyed()) {
        try {
          if (!t.visible && id !== focusedId && !t.audible && !t.aiManaged) {
            t.view.webContents.setBackgroundThrottling(true);
          }
        } catch {}
      }
      if (!t.sleeping && !t.aiManaged && t.url && !t.url.startsWith('about:') && !t.url.startsWith('data:')) {
        activeEntries.push([id, t]);
      }
    }
    const overLimit = activeEntries.length > perfTier.maxActive;
    const pressureCutoff = (overLimit || underPressure) ? (now - (underPressure ? Math.min(perfTier.pressureIdleMs, 60000) : perfTier.pressureIdleMs)) : 0;
    const candidates = activeEntries
      .filter(([id, t]) => id !== focusedId && !t.audible)
      .sort((a, b) => (a[1].lastActiveAt || 0) - (b[1].lastActiveAt || 0));
    let sleptThisTick = 0;
    for (const [id, t] of candidates) {
      const effCutoff = (!t.visible && pressureCutoff) ? Math.max(cutoff, pressureCutoff) : cutoff;
      const forceTrim = underPressure && !t.visible && sleptThisTick < 2 && (now - (t.lastActiveAt || 0) > 45000);
      if ((t.lastActiveAt || 0) > effCutoff && !forceTrim) continue;
      const host = siteKeyOf(t.url);
      if (wl.some(w => host === w || host.endsWith('.' + w) || t.url.toLowerCase().includes(w))) continue;
      if (t.view && !t.view.webContents.isDestroyed()) {
        t.sleepingUrl = t.url;
        t.sleeping = true;
        try { t.view.webContents.loadURL('about:blank'); } catch {}
        sleptThisTick++;
      }
    }
    if (sleptThisTick > 0) sendState();
  }, 25000);
  app.on('before-quit', () => {
    flushStoreSave();
    if (appUpdater) appUpdater.stopAutoSchedule();
    for (const sk of [...bgMonitors.keys()]) stopBgMonitor(sk);
    if (mcpManager) mcpManager.stop().catch(() => {});
    logger.info('lifecycle', 'Panvo quitting');
  });
  app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
});
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });

// crypto imported at top of file
const { pathToFileURL } = require('url');
const ICON_UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36';
const DASH_CDN = 'https://cdn.jsdelivr.net/gh/homarr-labs/dashboard-icons';
const DASH_MAP = { 'youtu.be':'youtube','twitter.com':'x','t.me':'telegram','mail.google.com':'gmail',
  'drive.google.com':'google-drive','calendar.google.com':'google-calendar','music.youtube.com':'youtube-music',
  'gemini.google.com':'google-gemini','chat.deepseek.com':'deepseek','claude.ai':'claude-ai',
  'chat.openai.com':'chatgpt','bing.com':'microsoft-bing','cn.bing.com':'microsoft-bing',
  'douyin.com':'tiktok','mi.com':'xiaomi-global','vmall.com':'huawei','huggingface.co':'hugging-face',
  'kimi.com':'kimi-ai','vuejs.org':'vue-js','react.dev':'reactjs','tailwindcss.com':'tailwind',
  'typescriptlang.org':'typescript','brew.sh':'homebrew','store.steampowered.com':'steam',
  'epicgames.com':'epic-games','npmjs.com':'npm','developer.mozilla.org':'firefox',
  'addons.mozilla.org':'firefox','outlook.live.com':'microsoft-outlook','learn.microsoft.com':'microsoft',
  'marketplace.visualstudio.com':'visual-studio-code','wise.com':'wise-moneytransfer',
  '7-zip.org':'7zip','audacityteam.org':'audacity','feishu.cn':'lark' };
const iconMem = new Map(); // host -> Promise<result|null>
function dashNameFor(host) {
  const h = host.toLowerCase().replace(/^www\./, '');
  if (DASH_MAP[h]) return DASH_MAP[h];
  const p = h.split('.'), cc = new Set(['com.cn','net.cn','org.cn','co.uk','com.tw','com.hk','co.jp']);
  let apex = '';
  if (p.length === 2) apex = p[0];
  else if (p.length === 3 && cc.has(p[1] + '.' + p[2])) apex = p[0];
  else return null;
  return /^[a-z0-9][a-z0-9-]*$/.test(apex) ? apex : null;
}
async function fetchBuf(url, timeout = 5500) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeout);
  try {
    const fetcher = (app.isReady() && net && typeof net.fetch === 'function') ? net.fetch.bind(net) : fetch;
    const r = await fetcher(url, { signal: ctrl.signal, redirect: 'follow', headers: { 'user-agent': ICON_UA } });
    if (!r.ok) return null;
    const buf = Buffer.from(await r.arrayBuffer());
    return buf.length >= 60 && buf.length <= 3 * 1024 * 1024 ? buf : null;
  } catch { return null; } finally { clearTimeout(t); }
}
function imageSize(buf) {
  try {
    if (buf.length > 24 && buf.readUInt32BE(0) === 0x89504e47)
      return { w: buf.readUInt32BE(16), h: buf.readUInt32BE(20), kind: 'png' };
    if (buf.length > 10 && buf.toString('ascii', 0, 6).startsWith('GIF'))
      return { w: buf.readUInt16LE(6), h: buf.readUInt16LE(8), kind: 'gif' };
    if (buf.length > 30 && buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') {
      const fmt = buf.toString('ascii', 12, 16);
      if (fmt === 'VP8X') return { w: buf.readUIntLE(24, 3) + 1, h: buf.readUIntLE(27, 3) + 1, kind: 'webp' };
      if (fmt === 'VP8L') { const b = buf.readUInt32LE(21); return { w: (b & 0x3fff) + 1, h: ((b >> 14) & 0x3fff) + 1, kind: 'webp' }; }
      if (fmt === 'VP8 ') return { w: buf.readUInt16LE(26) & 0x3fff, h: buf.readUInt16LE(28) & 0x3fff, kind: 'webp' };
    }
    if (buf.length > 6 && buf.readUInt16LE(0) === 0 && buf.readUInt16LE(2) === 1) { // ICO：取最大条目
      const n = buf.readUInt16LE(4); let best = null;
      for (let i = 0; i < n && 6 + i * 16 + 16 <= buf.length; i++) {
        const w = buf[6 + i * 16] || 256, h = buf[7 + i * 16] || 256;
        if (!best || w * h > best.w * best.h) best = { w, h, kind: 'ico' };
      }
      return best;
    }
    if (buf[0] === 0xff && buf[1] === 0xd8) { // JPEG SOF
      let i = 2;
      while (i + 9 < buf.length) {
        if (buf[i] !== 0xff) { i++; continue; }
        const m = buf[i + 1], len = buf.readUInt16BE(i + 2);
        if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc)
          return { w: buf.readUInt16BE(i + 7), h: buf.readUInt16BE(i + 5), kind: 'jpg' };
        i += 2 + len;
      }
    }
    const head = buf.toString('utf8', 0, Math.min(buf.length, 4096));
    if (/^\s*<(?:!doctype|html)\b/i.test(head)) return null;
    if (/<svg[\s>]/i.test(head)) {
      const vb = head.match(/viewBox\s*=\s*["']\s*[\d.]+\s+[\d.]+\s+([\d.]+)\s+([\d.]+)/i);
      if (vb) return { w: +vb[1], h: +vb[2], kind: 'svg' };
      const wm = head.match(/<svg[^>]*\swidth\s*=\s*["']?([\d.]+)/i), hm = head.match(/<svg[^>]*\sheight\s*=\s*["']?([\d.]+)/i);
      return { w: wm ? +wm[1] : 512, h: hm ? +hm[1] : 512, kind: 'svg' };
    }
  } catch {}
  return null;
}
function iconCacheDir() {
  const d = path.join(app.getPath('userData'), 'icon-cache');
  fs.mkdirSync(d, { recursive: true }); return d;
}
async function siteIconCandidates(pageUrl) {
  const out = [];
  let origin, host;
  try { const u = new URL(pageUrl); origin = u.origin; host = u.hostname; } catch { return out; }
  const common = ['apple-touch-icon.png','android-chrome-512x512.png','android-chrome-192x192.png',
    'favicon-192x192.png','favicon-180x180.png','apple-touch-icon-precomposed.png'];
  for (const f of common) out.push({ href: `${origin}/${f}`, area: /512/.test(f) ? 512*512 : /192/.test(f) ? 192*192 : 180*180 });
  const htmlBuf = await fetchBuf(pageUrl, 4000);
  if (htmlBuf) {
    const html = htmlBuf.toString('utf8', 0, 512 * 1024);
    for (const tag of html.match(/<link[^>]+>/gi) || []) {
      if (!/rel\s*=\s*["'][^"']*(icon|apple-touch)[^"']*["']/i.test(tag)) continue;
      const href = (tag.match(/href\s*=\s*["']([^"']+)["']/i) || [])[1];
      if (!href) continue;
      const sizes = (tag.match(/sizes\s*=\s*["']([^"']+)["']/i) || [])[1] || '';
      let area = /apple-touch/i.test(tag) ? 180 * 180 : /\.svg/i.test(href) ? 512 * 512 : 0;
      for (const m of sizes.matchAll(/(\d+)x(\d+)/g)) area = Math.max(area, +m[1] * +m[2]);
      try { out.push({ href: new URL(href, pageUrl).href, area }); } catch {}
    }
    const manHref = (html.match(/<link[^>]+rel\s*=\s*["']manifest["'][^>]*>/i) || [])[0];
    const manUrl = manHref && (manHref.match(/href\s*=\s*["']([^"']+)["']/i) || [])[1];
    for (const cand of [manUrl, '/manifest.json', '/manifest.webmanifest'].filter(Boolean)) {
      try {
        const mBuf = await fetchBuf(new URL(cand, pageUrl).href, 3000);
        if (!mBuf) continue;
        const man = JSON.parse(mBuf.toString('utf8'));
        for (const ic of man.icons || []) {
          let area = 192 * 192;
          for (const m of String(ic.sizes || '').matchAll(/(\d+)x(\d+)/g)) area = Math.max(area, +m[1] * +m[2]);
          if (/any/i.test(ic.sizes || '')) area = 512 * 512;
          out.push({ href: new URL(ic.src, pageUrl).href, area });
        }
        break;
      } catch {}
    }
  }
  if (!USE_SITE_NATIVE_ICONS_ONLY) {
    out.push({ href: `https://t1.gstatic.cn/faviconV2?client=SOCIAL&type=FAVICON&fallback_opts=TYPE,SIZE,URL&url=${encodeURIComponent(pageUrl)}&size=256`, area: 128 * 128 });
    out.push({ href: `https://www.google.com/s2/favicons?domain=${host}&sz=256`, area: 96 * 96 });
  }
  out.push({ href: `${origin}/favicon.ico`, area: 32 * 32 });
  return out.sort((a, b) => b.area - a.area);
}
const iconVisualCache = new Map();
function rgbToHsl(r, g, b) {
  r /= 255; g /= 255; b /= 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b), l = (max + min) / 2;
  if (max === min) return [0, 0, l];
  const d = max - min, s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h = 0;
  if (max === r) h = (g - b) / d + (g < b ? 6 : 0);
  else if (max === g) h = (b - r) / d + 2;
  else h = (r - g) / d + 4;
  return [Math.round(h * 60) % 360, s, l];
}
const NAMED_RGB = {
  white: [255, 255, 255], black: [0, 0, 0], red: [239, 68, 68], blue: [59, 130, 246],
  green: [34, 197, 94], orange: [249, 115, 22], yellow: [234, 179, 8], purple: [168, 85, 247],
  pink: [236, 72, 153], cyan: [6, 182, 212], teal: [20, 184, 166], indigo: [99, 102, 241],
  navy: [30, 58, 138], gray: [107, 114, 128], grey: [107, 114, 128], gold: [234, 179, 8],
  crimson: [220, 38, 38], coral: [249, 115, 22], lime: [132, 204, 22], violet: [139, 92, 246],
};
function parseColorStr(str) {
  const s = String(str || '').trim().toLowerCase();
  if (!s || s === 'none' || s === 'transparent' || s.startsWith('url(') || s === 'currentcolor') return null;
  if (NAMED_RGB[s]) return NAMED_RGB[s];
  let m = s.match(/^#([0-9a-f]{3})$/);
  if (m) return [parseInt(m[1][0] + m[1][0], 16), parseInt(m[1][1] + m[1][1], 16), parseInt(m[1][2] + m[1][2], 16)];
  m = s.match(/^#([0-9a-f]{6})/);
  if (m) return [parseInt(m[1].slice(0, 2), 16), parseInt(m[1].slice(2, 4), 16), parseInt(m[1].slice(4, 6), 16)];
  m = s.match(/^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/);
  if (m) return [+m[1], +m[2], +m[3]];
  return null;
}
function analyzeSvgVisual(filePath) {
  try {
    const txt = fs.readFileSync(filePath, 'utf8').slice(0, 65536);
    const colors = [];
    const re = /(?:fill|stop-color|stroke)\s*[:=]\s*["']?([^"';)}\s]+)/gi;
    let m;
    while ((m = re.exec(txt)) !== null) {
      const rgb = parseColorStr(m[1]);
      if (rgb) colors.push(rgb);
    }
    const shapeTags = txt.match(/<(?:path|circle|ellipse|polygon|rect)\b[^>]*>/gi) || [];
    const hasImplicitBlack = !/<svg[^>]+fill\s*=/i.test(txt) && shapeTags.some(t => !/(?:fill\s*[:=])/i.test(t));
    const hasBgRect = /<rect[^>]+(?:width\s*=\s*["']100%["']|width\s*=\s*["']512["'][^>]+height\s*=\s*["']512["'])/i.test(txt);
    if (!colors.length) return { mode: 'contain', surface: 'light', hue: null, pad: 15 };
    let nonWhite = hasImplicitBlack ? 1 : 0, bestHue = null, bestSat = 0, lumSum = 0;
    for (const [r, g, b] of colors) {
      const [h, s, l] = rgbToHsl(r, g, b);
      lumSum += l;
      if (l < 0.92 || s > 0.12) nonWhite++;
      if (s > 0.22 && l > 0.14 && l < 0.86 && s > bestSat) { bestSat = s; bestHue = h; }
    }
    const avgLum = lumSum / colors.length;
    if (nonWhite === 0 && avgLum > 0.9) return { mode: 'contain', surface: 'dark', hue: null, pad: 15 };
    if (hasBgRect && bestSat > 0.2) return { mode: 'cover', surface: 'full', hue: bestHue, pad: 0 };
    if (bestHue !== null) return { mode: 'contain', surface: 'tinted', hue: bestHue, pad: 14 };
    return { mode: 'contain', surface: 'light', hue: null, pad: 15 };
  } catch {
    return { mode: 'contain', surface: 'light', hue: null, pad: 14 };
  }
}
function autoCropCardIcon(buf, size) {
  if (!buf || !size || size.kind === 'svg') return { buf, size };
  try {
    const img = nativeImage.createFromBuffer(buf);
    if (img.isEmpty()) return { buf, size };
    const orig = img.getSize();
    if (!orig.width || !orig.height || orig.width < 24 || orig.height < 24) return { buf, size };
    const S = 48;
    const bmp = img.resize({ width: S, height: S, quality: 'good' }).toBitmap();
    if (!bmp || bmp.length < S * S * 4) return { buf, size };
    const px = (x, y) => {
      const i = (y * S + x) * 4;
      return [bmp[i + 2], bmp[i + 1], bmp[i], bmp[i + 3]]; // r,g,b,a
    };
    const isNearWhite = (r, g, b, a) => a < 40 || (r > 238 && g > 238 && b > 238);
    const corners = [px(0, 0), px(S - 1, 0), px(0, S - 1), px(S - 1, S - 1)];
    const outerLightOrTrans = corners.every(([r, g, b, a]) => isNearWhite(r, g, b, a));
    if (!outerLightOrTrans) return { buf, size };

    let minX = S, maxX = -1, minY = S, maxY = -1;
    for (let y = 0; y < S; y++) {
      for (let x = 0; x < S; x++) {
        const [r, g, b, a] = px(x, y);
        if (!isNearWhite(r, g, b, a)) {
          if (x < minX) minX = x; if (x > maxX) maxX = x;
          if (y < minY) minY = y; if (y > maxY) maxY = y;
        }
      }
    }
    const bw = maxX - minX + 1, bh = maxY - minY + 1;
    if (bw < S * 0.52 || bh < S * 0.52) return { buf, size };
    const ratio = bw / Math.max(1, bh);
    if (ratio < 0.78 || ratio > 1.28) return { buf, size };

    const insetX = Math.max(2, Math.round(bw * 0.14));
    const insetY = Math.max(2, Math.round(bh * 0.14));
    const samples = [];
    for (let k = 0; k < 5; k++) {
      const t = 0.25 + k * 0.125;
      const sx = Math.min(S - 1, Math.max(0, Math.round(minX + bw * t)));
      const sy = Math.min(S - 1, Math.max(0, Math.round(minY + bh * t)));
      samples.push(px(sx, Math.min(S - 1, minY + insetY)));
      samples.push(px(sx, Math.max(0, maxY - insetY)));
      samples.push(px(Math.min(S - 1, minX + insetX), sy));
      samples.push(px(Math.max(0, maxX - insetX), sy));
    }
    const solidHits = samples.filter(([r, g, b, a]) => a > 210 && !(r > 235 && g > 235 && b > 235)).length;
    if (solidHits / samples.length < 0.75) return { buf, size };

    const shave = Math.max(1, Math.round(Math.min(bw, bh) * 0.035));
    const cx0 = Math.max(0, Math.floor(((minX + shave) / S) * orig.width));
    const cy0 = Math.max(0, Math.floor(((minY + shave) / S) * orig.height));
    const cx1 = Math.min(orig.width, Math.ceil(((maxX + 1 - shave) / S) * orig.width));
    const cy1 = Math.min(orig.height, Math.ceil(((maxY + 1 - shave) / S) * orig.height));
    const cw = cx1 - cx0, ch = cy1 - cy0;
    if (cw < 20 || ch < 20) return { buf, size };
    const cropped = img.crop({ x: cx0, y: cy0, width: cw, height: ch });
    if (cropped.isEmpty()) return { buf, size };
    const pngBuf = cropped.toPNG();
    return { buf: pngBuf, size: { w: cw, h: ch, kind: 'png' } };
  } catch {
    return { buf, size };
  }
}

function analyzeRasterVisual(filePath, fallbackMode) {
  try {
    const img = nativeImage.createFromPath(filePath);
    if (img.isEmpty()) return { mode: fallbackMode || 'contain', surface: 'light', hue: null, pad: 10 };
    const S = 24;
    const bmp = img.resize({ width: S, height: S, quality: 'good' }).toBitmap();
    if (!bmp || bmp.length < S * S * 4) return { mode: fallbackMode || 'contain', surface: 'light', hue: null, pad: 10 };
    let edgeTotal = 0, edgeOpaque = 0, edgeWhite = 0, edgeR = 0, edgeG = 0, edgeB = 0;
    let sideTotal = 0, sideColored = 0, sideR = 0, sideG = 0, sideB = 0;
    let opqCount = 0, lumSum = 0, hueCos = 0, hueSin = 0, satWeight = 0;
    let minX = S, maxX = -1, minY = S, maxY = -1;
    for (let y = 0; y < S; y++) {
      for (let x = 0; x < S; x++) {
        const i = (y * S + x) * 4;
        const b = bmp[i], g = bmp[i + 1], r = bmp[i + 2], a = bmp[i + 3];
        const isEdge = x <= 1 || x >= S - 2 || y <= 1 || y >= S - 2;
        if (isEdge) {
          edgeTotal++;
          if (a > 215) {
            edgeOpaque++;
            edgeR += r; edgeG += g; edgeB += b;
            if (r > 236 && g > 236 && b > 236) edgeWhite++;
          }
        }
        const isMidSide = ((y === 1 || y === S - 2) && x >= 6 && x <= S - 7) ||
                          ((x === 1 || x === S - 2) && y >= 6 && y <= S - 7);
        if (isMidSide) {
          sideTotal++;
          if (a > 210 && !(r > 236 && g > 236 && b > 236)) {
            sideColored++;
            sideR += r; sideG += g; sideB += b;
          }
        }
        if (a > 40) {
          if (x < minX) minX = x; if (x > maxX) maxX = x;
          if (y < minY) minY = y; if (y > maxY) maxY = y;
          const [h, s, l] = rgbToHsl(r, g, b);
          opqCount++; lumSum += l;
          if (s > 0.2 && l > 0.12 && l < 0.88) {
            const w = s * (1 - Math.abs(l - 0.5) * 1.4);
            hueCos += Math.cos(h * Math.PI / 180) * w;
            hueSin += Math.sin(h * Math.PI / 180) * w;
            satWeight += w;
          }
        }
      }
    }
    const domHue = satWeight > 0.8 ? (Math.round(Math.atan2(hueSin, hueCos) * 180 / Math.PI) + 360) % 360 : null;
    const edgeOpqRatio = edgeOpaque / Math.max(1, edgeTotal);
    const edgeWhiteRatio = edgeWhite / Math.max(1, edgeOpaque);
    if (edgeOpqRatio > 0.72 && edgeWhiteRatio <= 0.72) {
      const er = Math.round(edgeR / edgeOpaque), eg = Math.round(edgeG / edgeOpaque), eb = Math.round(edgeB / edgeOpaque);
      return { mode: 'cover', surface: 'full', hue: domHue, pad: 0, bg: `rgb(${er},${eg},${eb})` };
    }
    if (sideColored / Math.max(1, sideTotal) >= 0.78) {
      const er = Math.round(sideR / sideColored), eg = Math.round(sideG / sideColored), eb = Math.round(sideB / sideColored);
      return { mode: 'cover', surface: 'full', hue: domHue, pad: 0, bg: `rgb(${er},${eg},${eb})` };
    }
    if (edgeOpqRatio > 0.72 && edgeWhiteRatio > 0.72) {
      return { mode: 'contain', surface: 'light', hue: domHue, pad: 6 };
    }
    const avgLum = lumSum / Math.max(1, opqCount);
    const fillSpan = maxX >= minX ? Math.max(maxX - minX + 1, maxY - minY + 1) / S : 1;
    const pad = fillSpan > 0.88 ? 11 : fillSpan > 0.72 ? 8 : 4;
    if (avgLum > 0.84 && satWeight < 1.2) return { mode: 'contain', surface: 'dark', hue: null, pad };
    if (domHue !== null) return { mode: 'contain', surface: 'tinted', hue: domHue, pad };
    return { mode: 'contain', surface: 'light', hue: null, pad };
  } catch {
    return { mode: fallbackMode || 'contain', surface: 'light', hue: null, pad: 10 };
  }
}
function analyzeIconVisual(filePath, fallbackMode) {
  if (iconVisualCache.has(filePath)) return iconVisualCache.get(filePath);
  const res = /\.svg$/i.test(filePath) ? analyzeSvgVisual(filePath) : analyzeRasterVisual(filePath, fallbackMode);
  if (iconVisualCache.size >= 400) iconVisualCache.delete(iconVisualCache.keys().next().value);
  iconVisualCache.set(filePath, res);
  return res;
}

const USE_SITE_NATIVE_ICONS_ONLY = false; // 默认优先使用高清内置/矢量图标，同时支持右键单站自由更换为网站原生或自定义图标
const ICON_CACHE_VER = 9;
let bundledManifest = null;
function customIconDir() {
  const d = path.join(app.getPath('userData'), 'custom-icons');
  fs.mkdirSync(d, { recursive: true });
  return d;
}
function getCustomIcon(host) {
  try {
    const dir = customIconDir();
    const tries = [...new Set([host, host.replace(/^www\./, '')].filter(Boolean))];
    for (const h of tries) {
      const key = crypto.createHash('sha1').update(h).digest('hex').slice(0, 16);
      const metaFile = path.join(dir, key + '.json');
      if (!fs.existsSync(metaFile)) continue;
      const meta = JSON.parse(fs.readFileSync(metaFile, 'utf8'));
      const fp = meta.file ? path.join(dir, meta.file) : '';
      if (!fp || !fs.existsSync(fp)) continue;
      const vis = analyzeIconVisual(fp, meta.mode);
      return { src: pathToFileURL(fp).href + '?t=' + (meta.at || 0), mode: vis.mode, surface: vis.surface, hue: vis.hue, pad: vis.pad, bg: vis.bg || null, w: meta.w, h: meta.h, source: 'user-custom' };
    }
    return null;
  } catch { return null; }
}
function saveCustomIconBuffer(host, rawBuf, rawSize, sourceLabel = 'user-custom') {
  const { buf, size } = autoCropCardIcon(rawBuf, rawSize);
  const dir = customIconDir();
  const key = crypto.createHash('sha1').update(host).digest('hex').slice(0, 16);
  const ext = size.kind === 'jpg' ? 'jpg' : size.kind;
  const file = `${key}.${ext}`;
  const fp = path.join(dir, file);
  const metaFile = path.join(dir, key + '.json');
  fs.writeFileSync(fp, buf);
  const aspect = size.w / Math.max(1, size.h);
  const fallbackMode = size.kind !== 'svg' && aspect > 0.82 && aspect < 1.22 && size.w >= 128 ? 'cover' : 'contain';
  iconVisualCache.delete(fp);
  const vis = analyzeIconVisual(fp, fallbackMode);
  const at = Date.now();
  fs.writeFileSync(metaFile, JSON.stringify({ at, file, mode: vis.mode, w: size.w, h: size.h, source: sourceLabel }));
  iconMem.delete(host);
  if (win && !win.isDestroyed()) win.webContents.send('icon:updated', host);
  return { ok: true, icon: { src: pathToFileURL(fp).href + '?t=' + at, mode: vis.mode, surface: vis.surface, hue: vis.hue, pad: vis.pad, bg: vis.bg || null, w: size.w, h: size.h, source: 'user-custom' } };
}
function clearCustomIcon(host) {
  try {
    const dir = customIconDir();
    const key = crypto.createHash('sha1').update(host).digest('hex').slice(0, 16);
    const metaFile = path.join(dir, key + '.json');
    if (fs.existsSync(metaFile)) {
      const meta = JSON.parse(fs.readFileSync(metaFile, 'utf8'));
      if (meta.file) { try { fs.unlinkSync(path.join(dir, meta.file)); } catch {} }
      try { fs.unlinkSync(metaFile); } catch {}
    }
  } catch {}
  iconMem.delete(host);
  if (win && !win.isDestroyed()) win.webContents.send('icon:updated', host);
  return { ok: true };
}
function bundledIcon(host, allowFallback = false) {
  if (USE_SITE_NATIVE_ICONS_ONLY && !allowFallback) return null;
  if (!bundledManifest) {
    try { bundledManifest = JSON.parse(fs.readFileSync(path.join(__dirname, 'icons', 'manifest.json'), 'utf8')); }
    catch { bundledManifest = {}; }
  }
  const bare = host.replace(/^www\./, '');
  const root = rootDomainOf('https://' + host);
  const m = bundledManifest[host] || bundledManifest[bare] || (allowFallback && root && bundledManifest[root]);
  if (!m) return null;
  const file = path.join(__dirname, 'icons', m.file);
  if (!fs.existsSync(file)) return null;
  if (m.source === 'curated-brand') {
    return { src: pathToFileURL(file).href, mode: 'cover', surface: 'full', hue: null, pad: 0, bg: null, w: m.w, h: m.h, source: 'bundled:curated-brand' };
  }
  const vis = analyzeIconVisual(file, m.mode);
  return { src: pathToFileURL(file).href, mode: vis.mode, surface: vis.surface, hue: vis.hue, pad: vis.pad, bg: vis.bg || null, w: m.w, h: m.h, source: 'bundled:' + m.source };
}
function iconKeyForUrl(pageUrl) {
  try {
    const u = new URL(pageUrl);
    const h = u.hostname.toLowerCase();
    if (!h) return '';
    const p = u.port;
    if (p && !((u.protocol === 'http:' && p === '80') || (u.protocol === 'https:' && p === '443'))) return `${h}:${p}`;
    return h;
  } catch { return ''; }
}
async function resolveIcon(pageUrl) {
  let host;
  try { host = new URL(pageUrl).hostname.toLowerCase(); } catch { return null; }
  if (!host || host === 'localhost') return null;
  const cacheKey = iconKeyForUrl(pageUrl) || host;
  const custom = getCustomIcon(cacheKey) || (cacheKey === host ? null : getCustomIcon(host));
  if (custom) return custom;
  const bundled = cacheKey === host ? bundledIcon(host) : null;
  if (bundled) return bundled;
  if (iconMem.has(cacheKey)) return iconMem.get(cacheKey);
  const job = (async () => {
    const dir = iconCacheDir();
    const key = crypto.createHash('sha1').update(cacheKey).digest('hex').slice(0, 16);
    const metaFile = path.join(dir, key + '.json');
    try {
      const meta = JSON.parse(fs.readFileSync(metaFile, 'utf8'));
      const age = Date.now() - meta.at;
      const fp = meta.file ? path.join(dir, meta.file) : '';
      if (meta.v === ICON_CACHE_VER && meta.file && age < 30 * 864e5 && fs.existsSync(fp)) {
        const vis = analyzeIconVisual(fp, meta.mode);
        return { src: pathToFileURL(fp).href, mode: vis.mode, surface: vis.surface, hue: vis.hue, pad: vis.pad, bg: vis.bg || null, w: meta.w, h: meta.h, source: meta.source };
      }
      if (!meta.file && meta.v === ICON_CACHE_VER && age < 864e5) return null;
    } catch {}
    const save = (rawBuf, rawSize, source) => {
      const { buf, size } = autoCropCardIcon(rawBuf, rawSize);
      const ext = size.kind === 'jpg' ? 'jpg' : size.kind;
      const file = `${key}.${ext}`;
      const fp = path.join(dir, file);
      fs.writeFileSync(fp, buf);
      const aspect = size.w / Math.max(1, size.h);
      const fallbackMode = size.kind !== 'svg' && aspect > 0.82 && aspect < 1.22 && size.w >= 128 ? 'cover' : 'contain';
      iconVisualCache.delete(fp);
      const vis = analyzeIconVisual(fp, fallbackMode);
      fs.writeFileSync(metaFile, JSON.stringify({ v: ICON_CACHE_VER, at: Date.now(), file, mode: vis.mode, w: size.w, h: size.h, source }));
      return { src: pathToFileURL(fp).href, mode: vis.mode, surface: vis.surface, hue: vis.hue, pad: vis.pad, bg: vis.bg || null, w: size.w, h: size.h, source };
    };
    const accept = async (url, source, minSide) => {
      const buf = await fetchBuf(url, 4000);
      if (!buf) return null;
      const size = imageSize(buf);
      if (!size) return null;
      if (size.kind !== 'svg' && Math.min(size.w, size.h) < minSide) return null; // 小图不放大
      return save(buf, size, source);
    };
    const cands = (await siteIconCandidates(pageUrl).catch(() => [])).slice(0, 16);
    const tries = cands.map(cand => (async () => {
      const buf = await fetchBuf(cand.href, 3500);
      if (!buf) return null;
      const size = imageSize(buf);
      if (!size || (size.kind !== 'svg' && Math.min(size.w, size.h) < 16)) return null;
      const side = size.kind === 'svg' ? 512 : Math.min(size.w, size.h);
      return { buf, size, side };
    })());
    let fallbackHit = null;
    for (const t of tries) {
      const hit = await t;
      if (!hit) continue;
      if (hit.side >= 96) return save(hit.buf, hit.size, 'site');
      if (!fallbackHit || hit.side > fallbackHit.side) fallbackHit = hit;
    }
    const name = dashNameFor(host);
    if (name) {
      const svg = await accept(`${DASH_CDN}/svg/${name}.svg`, 'dashboard-svg', 0);
      if (svg) return svg;
      const png = await accept(`${DASH_CDN}/png/${name}.png`, 'dashboard-png', 96);
      if (png) return png;
    }
    const hdFallbacks = [
      `https://t1.gstatic.cn/faviconV2?client=SOCIAL&type=FAVICON&fallback_opts=TYPE,SIZE,URL&url=${encodeURIComponent(pageUrl)}&size=256`,
      `https://www.google.com/s2/favicons?domain=${host}&sz=256`,
    ];
    for (const u of hdFallbacks) {
      const hd = await accept(u, 'hd-fallback', 96);
      if (hd) return hd;
    }
    const bundledFallback = bundledIcon(host, true);
    if (bundledFallback) return bundledFallback;
    if (fallbackHit) return save(fallbackHit.buf, fallbackHit.size, 'site-sd');
    try { fs.writeFileSync(metaFile, JSON.stringify({ v: ICON_CACHE_VER, at: Date.now(), file: null })); } catch {}
    return null;
  })();
  if (iconMem.size >= 400) iconMem.delete(iconMem.keys().next().value);
  iconMem.set(cacheKey, job);
  job.catch(() => iconMem.delete(cacheKey));
  return job;
}
async function cachePageFavicon(pageUrl, favUrls) {
  let host;
  try { host = new URL(pageUrl).hostname.toLowerCase(); } catch { return; }
  const cacheKey = iconKeyForUrl(pageUrl) || host;
  if (!host || host === 'localhost' || getCustomIcon(cacheKey) || (cacheKey === host && bundledIcon(host))) return;
  const dir = iconCacheDir();
  const key = crypto.createHash('sha1').update(cacheKey).digest('hex').slice(0, 16);
  const metaFile = path.join(dir, key + '.json');
  try {
    const meta = JSON.parse(fs.readFileSync(metaFile, 'utf8'));
    if (meta.v === ICON_CACHE_VER && meta.file && fs.existsSync(path.join(dir, meta.file))) return;
  } catch {}
  for (const rawUrl of (favUrls || []).slice(0, 4)) {
    let buf = null;
    const sUrl = String(rawUrl || '');
    if (sUrl.startsWith('data:image/')) {
      const mb = sUrl.match(/^data:image\/[^;]+;base64,(.+)$/i);
      if (mb) buf = Buffer.from(mb[1], 'base64');
      else {
        const comma = sUrl.indexOf(',');
        if (comma > 0) { try { buf = Buffer.from(decodeURIComponent(sUrl.slice(comma + 1)), 'utf8'); } catch {} }
      }
    } else {
      buf = await fetchBuf(sUrl, 5000);
    }
    if (!buf) continue;
    const rawSize = imageSize(buf);
    if (!rawSize || (rawSize.kind !== 'svg' && Math.min(rawSize.w, rawSize.h) < 16)) continue;
    const cropped = autoCropCardIcon(buf, rawSize);
    const size = cropped.size;
    const ext = size.kind === 'jpg' ? 'jpg' : size.kind;
    const file = `${key}.${ext}`;
    const fp = path.join(dir, file);
    fs.writeFileSync(fp, cropped.buf);
    const aspect = size.w / Math.max(1, size.h);
    const fallbackMode = size.kind !== 'svg' && aspect > 0.82 && aspect < 1.22 && size.w >= 128 ? 'cover' : 'contain';
    const vis = analyzeIconVisual(fp, fallbackMode);
    fs.writeFileSync(metaFile, JSON.stringify({ v: ICON_CACHE_VER, at: Date.now(), file, mode: vis.mode, w: size.w, h: size.h, source: 'page-live' }));
    iconMem.delete(cacheKey);
    iconVisualCache.delete(fp);
    if (win && !win.isDestroyed()) win.webContents.send('icon:updated', cacheKey);
    return;
  }
}
ipcMain.handle('icon:resolve', (e, url) => resolveIcon(String(url || '')).catch(() => null));
ipcMain.handle('icon:candidates', async (e, pageUrl) => {
  let host;
  try { host = new URL(String(pageUrl || '')).hostname.toLowerCase(); } catch { return []; }
  if (!host) return [];
  const items = [];
  const seen = new Set();
  const pushBuf = (buf, size, label, detail, kindTag) => {
    const hash = crypto.createHash('sha1').update(buf).digest('hex').slice(0, 12);
    if (seen.has(hash)) return;
    seen.add(hash);
    const mime = size.kind === 'svg' ? 'image/svg+xml' : size.kind === 'jpg' ? 'image/jpeg' : size.kind === 'webp' ? 'image/webp' : size.kind === 'ico' ? 'image/x-icon' : 'image/png';
    const dataUrl = `data:${mime};base64,${buf.toString('base64')}`;
    items.push({ id: hash, label, detail, dataUrl, kindTag, w: size.w, h: size.h });
  };
  const b = bundledIcon(host, true);
  if (b && b.src) {
    try {
      const fp = new URL(b.src).pathname;
      const buf = fs.readFileSync(decodeURIComponent(fp));
      const sz = imageSize(buf) || { w: b.w || 512, h: b.h || 512, kind: /\.svg$/i.test(fp) ? 'svg' : 'png' };
      pushBuf(buf, sz, '内置高清', sz.kind === 'svg' ? 'SVG 矢量' : `${sz.w}×${sz.h}`, 'bundled');
    } catch {}
  }
  const dname = dashNameFor(host);
  if (dname) {
    const dbuf = await fetchBuf(`${DASH_CDN}/svg/${dname}.svg`, 3000);
    if (dbuf) {
      const sz = imageSize(dbuf);
      if (sz) pushBuf(dbuf, sz, '开源矢量库', 'SVG 矢量', 'dashboard');
    }
  }
  const cands = (await siteIconCandidates(String(pageUrl || '')).catch(() => [])).slice(0, 10);
  const fetched = await Promise.all(cands.map(async cand => {
    const buf = await fetchBuf(cand.href, 3500);
    if (!buf) return null;
    const sz = imageSize(buf);
    if (!sz || (sz.kind !== 'svg' && Math.min(sz.w, sz.h) < 16)) return null;
    const isProxy = /gstatic\.|favicon\.im|google\.com\/s2/.test(cand.href);
    return { buf, sz, label: isProxy ? '网络高清源' : '网站原生', detail: sz.kind === 'svg' ? 'SVG 矢量' : `${sz.w}×${sz.h}`, kindTag: isProxy ? 'remote' : 'site' };
  }));
  for (const hit of fetched) {
    if (hit) pushBuf(hit.buf, hit.sz, hit.label, hit.detail, hit.kindTag);
  }
  return items;
});
ipcMain.handle('icon:set-custom', async (e, pageUrl, payload) => {
  let host;
  try { host = new URL(String(pageUrl || '')).hostname.toLowerCase(); } catch { return { ok: false, error: '无效网址' }; }
  if (!host) return { ok: false, error: '无效域名' };
  if (!payload || payload.kind === 'reset') return clearCustomIcon(host);
  if (payload.kind === 'file') {
    const r = await dialog.showOpenDialog(win, {
      title: '选择自定义图标图片',
      properties: ['openFile'],
      filters: [{ name: '图片文件', extensions: ['png', 'jpg', 'jpeg', 'svg', 'webp', 'ico'] }],
    });
    if (r.canceled || !r.filePaths?.[0]) return { ok: false, canceled: true };
    try {
      const buf = fs.readFileSync(r.filePaths[0]);
      const sz = imageSize(buf);
      if (!sz) return { ok: false, error: '无法识别该图片格式' };
      return saveCustomIconBuffer(host, buf, sz, 'user-file');
    } catch (err) { return { ok: false, error: err.message }; }
  }
  if (payload.kind === 'dataUrl') {
    const s = String(payload.dataUrl || '');
    const m = s.match(/^data:image\/[^;]+;base64,(.+)$/i);
    if (!m) return { ok: false, error: '无效图标数据' };
    const buf = Buffer.from(m[1], 'base64');
    const sz = imageSize(buf);
    if (!sz) return { ok: false, error: '无法解析图标' };
    return saveCustomIconBuffer(host, buf, sz, 'user-picked');
  }
  if (payload.kind === 'url') {
    const raw = String(payload.url || '').trim();
    if (!/^https?:\/\//i.test(raw)) return { ok: false, error: '请输入以 http:// 或 https:// 开头的图片链接' };
    const buf = await fetchBuf(raw, 6000);
    if (!buf) return { ok: false, error: '图片下载失败' };
    const sz = imageSize(buf);
    if (!sz) return { ok: false, error: '链接不是有效的图片文件' };
    return saveCustomIconBuffer(host, buf, sz, 'user-url');
  }
  return { ok: false, error: '不支持的操作' };
});

let bingListCache = null;
let bingListAt = 0;
function wallpaperCacheDir() {
  const d = path.join(app.getPath('userData'), 'wallpaper-cache');
  fs.mkdirSync(d, { recursive: true });
  return d;
}
async function fetchBingList(force = false) {
  if (!force && bingListCache && Date.now() - bingListAt < 3 * 3600e3) return bingListCache;
  const urls = [
    'https://cn.bing.com/HPImageArchive.aspx?format=js&idx=0&n=8&mkt=zh-CN',
    'https://www.bing.com/HPImageArchive.aspx?format=js&idx=0&n=8&mkt=en-US',
  ];
  for (const api of urls) {
    const buf = await fetchBuf(api, 7000);
    if (!buf) continue;
    try {
      const data = JSON.parse(buf.toString('utf8'));
      const imgs = (data.images || []).filter(x => x.url).map(x => {
        const base = api.startsWith('https://cn.') ? 'https://cn.bing.com' : 'https://www.bing.com';
        const uhdPath = x.urlbase ? `${x.urlbase}_UHD.jpg` : x.url;
        return {
          id: x.startdate || x.hsh || String(Math.random()),
          url: new URL(uhdPath, base).href,
          fallbackUrl: new URL(x.url, base).href,
          title: x.title || (x.copyright || '').split('(')[0].trim() || '必应每日壁纸',
          copyright: x.copyright || '',
          date: x.startdate || '',
        };
      });
      if (imgs.length) {
        bingListCache = imgs;
        bingListAt = Date.now();
        try { fs.writeFileSync(path.join(wallpaperCacheDir(), 'meta.json'), JSON.stringify(imgs, null, 1)); } catch {}
        return imgs;
      }
    } catch {}
  }
  try {
    const saved = JSON.parse(fs.readFileSync(path.join(wallpaperCacheDir(), 'meta.json'), 'utf8'));
    if (Array.isArray(saved) && saved.length) { bingListCache = saved; return saved; }
  } catch {}
  return [];
}
async function getBingWallpaper(idx = 0, force = false) {
  const list = await fetchBingList(force);
  const dir = wallpaperCacheDir();
  if (!list.length) {
    try {
      const jpgs = fs.readdirSync(dir).filter(f => f.endsWith('.jpg')).sort().reverse();
      if (jpgs.length) return { src: pathToFileURL(path.join(dir, jpgs[0])).href, title: '必应壁纸（离线缓存）', copyright: '', idx: 0, total: 1 };
    } catch {}
    return null;
  }
  const safeIdx = ((Number(idx) || 0) % list.length + list.length) % list.length;
  const item = list[safeIdx];
  const file = path.join(dir, `bing-${item.id.replace(/[^a-z0-9_-]/gi, '')}.jpg`);
  if (!fs.existsSync(file)) {
    const buf = (await fetchBuf(item.url, 12000)) || (await fetchBuf(item.fallbackUrl, 12000));
    if (buf) fs.writeFileSync(file, buf);
  }
  const src = fs.existsSync(file) ? pathToFileURL(file).href : item.fallbackUrl;
  return { src, title: item.title, copyright: item.copyright, date: item.date, idx: safeIdx, total: list.length };
}
let weatherMem = null;
function weatherCacheFile() { return path.join(app.getPath('userData'), 'weather-cache.json'); }
function weatherKindFromCode(code) {
  const c = Number(code) || 113;
  if (c === 113) return 'sun';
  if ([116, 119, 122, 143, 248, 260].includes(c)) return 'cloud';
  if ([179, 182, 227, 230, 323, 326, 329, 332, 335, 338, 368, 371, 392, 395].includes(c)) return 'snow';
  return 'rain';
}
async function fetchWeather(cityInput, force = false) {
  const city = String(cityInput !== undefined ? cityInput : (store?.settings?.weatherCity || '')).trim();
  const cacheKey = city || '__auto__';
  if (!force && weatherMem && weatherMem.key === cacheKey && weatherMem.data?.hourly && Date.now() - weatherMem.at < 30 * 60e3) {
    return weatherMem.data;
  }
  if (!force) {
    try {
      const disk = JSON.parse(fs.readFileSync(weatherCacheFile(), 'utf8'));
      if (disk && disk.key === cacheKey && disk.data?.hourly && Date.now() - disk.at < 30 * 60e3) {
        weatherMem = disk; return disk.data;
      }
    } catch {}
  }
  const target = city ? encodeURIComponent(city) : '';
  const urls = [
    `https://wttr.in/${target}?format=j1&lang=zh-cn`,
    `https://wttr.in/${target || 'Beijing'}?format=j1&lang=zh-cn`,
  ];
  for (const url of urls) {
    const buf = await fetchBuf(url, 8000);
    if (!buf) continue;
    try {
      const d = JSON.parse(buf.toString('utf8'));
      const cur = d.current_condition?.[0];
      const day = d.weather?.[0];
      const area = d.nearest_area?.[0];
      if (!cur) continue;
      const areaName = city || area?.areaName?.[0]?.value || area?.region?.[0]?.value || '当前城市';
      const desc = cur.lang_zh?.[0]?.value || cur['lang_zh-cn']?.[0]?.value || cur.weatherDesc?.[0]?.value || '晴';
      const hourly = (day?.hourly || []).slice(0, 8).map(h => {
        const hr = Math.floor(Number(h.time || 0) / 100);
        return {
          hour: String(hr).padStart(2, '0') + '时',
          temp: Number(h.tempC ?? cur.temp_C ?? 20),
          kind: weatherKindFromCode(h.weatherCode),
        };
      });
      const dayLabels = ['今天', '明天', '后天'];
      const days = (d.weather || []).slice(0, 3).map((wday, idx) => ({
        label: dayLabels[idx] || (wday.date || '').slice(5),
        high: Number(wday.maxtempC ?? 22),
        low: Number(wday.mintempC ?? 14),
        kind: weatherKindFromCode(wday.hourly?.[4]?.weatherCode || wday.hourly?.[0]?.weatherCode || cur.weatherCode),
      }));
      const data = {
        city: areaName,
        temp: Number(cur.temp_C ?? 20),
        feels: Number(cur.FeelsLikeC ?? cur.temp_C ?? 20),
        humidity: Number(cur.humidity ?? 50),
        wind: Number(cur.windspeedKmph ?? 0),
        uv: Number(cur.uvIndex ?? 0),
        visibility: Number(cur.visibility ?? 10),
        desc: String(desc).trim(),
        high: Number(day?.maxtempC ?? cur.temp_C ?? 22),
        low: Number(day?.mintempC ?? cur.temp_C ?? 14),
        kind: weatherKindFromCode(cur.weatherCode),
        hourly,
        days,
        updatedAt: Date.now(),
      };
      weatherMem = { key: cacheKey, at: Date.now(), data };
      try { fs.writeFileSync(weatherCacheFile(), JSON.stringify(weatherMem)); } catch {}
      return data;
    } catch {}
  }
  try {
    const disk = JSON.parse(fs.readFileSync(weatherCacheFile(), 'utf8'));
    if (disk?.data && disk.key === cacheKey) return disk.data;
  } catch {}
  return { city: city || '未连接网络', temp: '--', feels: '--', humidity: '--', wind: '--', uv: '--', visibility: '--', desc: '点击刷新获取天气', high: '--', low: '--', kind: 'cloud', updatedAt: Date.now() };
}
let calCache = null;
function fetchSystemCalendarToday(force = false) {
  if (!force && calCache && Date.now() - calCache.at < 10 * 60e3) return Promise.resolve(calCache.data);
  if (process.platform !== 'darwin') return Promise.resolve({ ok: false, events: [], reason: 'unsupported' });
  const jxa = `
    const app = Application('Calendar');
    const now = new Date();
    const s = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0);
    const e = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 0, 0, 0);
    const out = [];
    const cals = app.calendars();
    for (let i = 0; i < cals.length; i++) {
      const cal = cals[i];
      let cname = '';
      try { cname = cal.name(); } catch {}
      let evs = [];
      try {
        evs = cal.events.whose({ _and: [{ startDate: { _greaterThanEquals: s } }, { startDate: { _lessThan: e } }] })();
      } catch { continue; }
      for (let j = 0; j < evs.length; j++) {
        try {
          const ev = evs[j];
          const sd = ev.startDate();
          const allDay = !!ev.alldayEvent();
          const hh = String(sd.getHours()).padStart(2, '0');
          const mm = String(sd.getMinutes()).padStart(2, '0');
          out.push({
            title: String(ev.summary() || '日程'),
            time: allDay ? '全天' : (hh + ':' + mm),
            ts: allDay ? 0 : sd.getTime(),
            calendar: cname,
            allDay,
          });
        } catch {}
      }
    }
    out.sort((a, b) => a.ts - b.ts);
    JSON.stringify(out.slice(0, 12));
  `;
  return new Promise(resolve => {
    execFile('osascript', ['-l', 'JavaScript', '-e', jxa], { timeout: 4500 }, (err, stdout) => {
      if (err) {
        const res = { ok: false, events: [], reason: String(err.message || '') };
        calCache = { at: Date.now(), data: res };
        resolve(res);
        return;
      }
      try {
        const events = JSON.parse(String(stdout || '[]').trim() || '[]');
        const res = { ok: true, events: Array.isArray(events) ? events : [] };
        calCache = { at: Date.now(), data: res };
        resolve(res);
      } catch {
        resolve({ ok: false, events: [] });
      }
    });
  });
}
ipcMain.handle('calendar:today', (e, force) => fetchSystemCalendarToday(!!force).catch(() => ({ ok: false, events: [] })));
const MEDIA_ADAPTERS = [
  {
    match: '5sing.kugou.com', name: '5sing',
    title: ['.p_name a', '.song_name', '.jp-title', 'h1'],
    artist: ['.p_singer a', '.singer_name', '.user_name'],
    art: ['.p_img img', '.song_img img', '.user_pic img'],
    play: ['.w_play_btn', '.jp-play', '.jp-pause', '.play_btn'],
    playingSel: ['.w_play_pause', '.jp-state-playing', '.play_btn.pause'],
    prev: ['.w_prev', '.jp-previous', '.prev_btn'],
    next: ['.w_next', '.jp-next', '.next_btn'],
    time: ['.w_time', '.jp-current-time'],
    lyric: ['.lrc_box .on', '.lyric .cur'],
  },
  {
    match: '163.com', name: '网易云音乐',
    title: ['.m-playbar .fc1', '.m-playbar .name'],
    artist: ['.m-playbar .by a', '.m-playbar .by'],
    art: ['.m-playbar .head img'],
    play: ['.m-playbar .ply'],
    playingSel: ['.m-playbar .ply.pas'],
    prev: ['.m-playbar .prv'],
    next: ['.m-playbar .nxt'],
    time: ['.m-playbar .time'],
    bar: ['.m-playbar .m-pbar .barbg'],
    lyric: ['.m-playbar .listlyric .z-sel'],
  },
  {
    match: 'qq.com', name: 'QQ音乐',
    title: ['.player_music__info a:first-child', '.player_music__info a', '.songlist__item--playing .songlist__songname_txt a', '.song_name', '.song_info__name a'],
    artist: ['.player_music__info .singer_name', '.songlist__item--playing .songlist__artist a', '.singer_name', '.song_info__singer a'],
    art: ['.song_info__pic', '.player_music__pic img', 'img[src*="T002R"]', 'img[src*="photo_new"]'],
    play: ['.btn_big_play', '[class*="btn_big_play"]'],
    playingSel: ['.btn_big_play--pause', '[class*="btn_big_play--pause"]'],
    prev: ['.btn_big_prev', '[class*="btn_big_prev"]'],
    next: ['.btn_big_next', '[class*="btn_big_next"]'],
    time: ['.player_music__time', '[class*="player_music__time"]'],
    bar: ['.player_progress__inner', '.player_progress', '[class*="player_progress"]'],
    lyric: ['.song_info__lyric_inner .on', '.qrc_ctn .on', '.lyric__item--active', '[class*="lyric"] .on'],
  },
  {
    match: 'kugou.com', name: '酷狗音乐',
    title: ['#songName', '.songName', '.audioName', '.song_name'],
    artist: ['#singerName', '.singerName a', '.singerName', '.singer_name'],
    art: ['#albumImg', '.albumImg img', '.song_img img', 'img[src*="stdmusic"]'],
    play: ['#toggle', '.icon-playbar-play', '.icon-playbar-pause', '.btn_play', '.btn_pause'],
    playingSel: ['#toggle.icon-playbar-pause', '.icon-playbar-pause', '.btn_pause'],
    prev: ['#prev', '.icon-playbar-prev', '.btn_prev'],
    next: ['#next', '.icon-playbar-next', '.btn_next'],
    time: ['.change-time', '.time', '.play_time'],
    bar: ['#bar', '.bar', '.progress_bar'],
    lyric: ['.jspPane .playOver', '.displayNone .playOver', '.lrc_item.active', '.playOver'],
  },
  {
    match: 'kuwo.cn', name: '酷我音乐',
    title: ['.song_name', '.control_info .name', '.songName'],
    artist: ['.artist', '.control_info .artist', '.singer'],
    art: ['.song_img', '.control_img img', '.album_img img', 'img[src*="kuwo"]'],
    play: ['.play_btn', '.icon-bar_icon_play_', '.icon-bar_icon_pause_', '.play'],
    playingSel: ['.icon-bar_icon_pause_', '.play_btn.playing', '.pause'],
    prev: ['.prev_btn', '.icon-bar_icon_pre_', '.prev'],
    next: ['.next_btn', '.icon-bar_icon_next_', '.next'],
    time: ['.time_current', '.time'],
    bar: ['.progress_bar', '.process'],
    lyric: ['.lrcItem.active', '.lyric .active'],
  },
  {
    match: 'migu.cn', name: '咪咕音乐',
    title: ['.song-name', '.player-song-name', '.title-name'],
    artist: ['.singer-name', '.player-singer-name', '.artist-name'],
    art: ['.song-pic img', '.player-cover img', '.cover img'],
    play: ['.play-btn', '.btn-play', '.icon-play', '.icon-pause'],
    playingSel: ['.play-btn.playing', '.btn-pause', '.icon-pause'],
    prev: ['.prev-btn', '.btn-prev', '.icon-prev'],
    next: ['.next-btn', '.btn-next', '.icon-next'],
    time: ['.player-time', '.time'],
    bar: ['.progress-bar', '.player-progress'],
    lyric: ['.lyric-item.active', '.lrc-active'],
  },
  {
    match: 'taihe.com', name: '千千音乐',
    title: ['.song-title', '.music-name', '.title a'],
    artist: ['.author', '.artist a', '.singer'],
    art: ['.album-pic img', '.cover img', '.pic img'],
    play: ['.play-btn', '.btn-play', '.icon-play', '.icon-pause'],
    playingSel: ['.play-btn.pause', '.playing', '.icon-pause'],
    prev: ['.prev-btn', '.btn-prev'],
    next: ['.next-btn', '.btn-next'],
    time: ['.time', '.play-time'],
    bar: ['.progress-bar', '.bar'],
    lyric: ['.lrc-item.on', '.lyric .active'],
  },
  {
    match: 'ximalaya.com', name: '喜马拉雅',
    title: ['.track-title', '.title-text', '.sound-title', 'h1.title'],
    artist: ['.anchor-name', '.album-title', '.user-name'],
    art: ['.track-cover img', '.cover-img img', '.album-cover img', 'img[src*="xmcdn"]'],
    play: ['.play-btn', '.xm-player-play', '[class*="playBtn"]', '[class*="play-btn"]'],
    playingSel: ['.play-btn.playing', '[class*="pause"]', '.is-playing'],
    prev: ['.prev-btn', '[class*="prev"]'],
    next: ['.next-btn', '[class*="next"]'],
    time: ['.time-info', '[class*="time"]'],
    bar: ['.progress-bar', '[class*="progress"]'],
    lyric: [],
  },
  {
    match: 'lizhi.fm', name: '荔枝',
    title: ['.voice-title', '.audio-name', '.player-title', 'h1'],
    artist: ['.radio-name', '.user-name', '.author'],
    art: ['.voice-cover img', '.player-cover img', '.cover img'],
    play: ['.play-btn', '.js-play', '.btn-play'],
    playingSel: ['.play-btn.pause', '.playing', '.is-play'],
    prev: ['.prev-btn', '.js-prev'],
    next: ['.next-btn', '.js-next'],
    time: ['.time', '.audio-time'],
    bar: ['.progress', '.bar'],
    lyric: [],
  },
  {
    match: 'qingting.fm', name: '蜻蜓FM',
    title: ['.program-name', '.title', '.channel-name', 'h1'],
    artist: ['.channel-title', '.podcaster', '.author'],
    art: ['.cover img', '.thumb img', 'img[src*="qingting"]'],
    play: ['.play-btn', '[class*="play"]', '.btn-play'],
    playingSel: ['[class*="pause"]', '.playing'],
    prev: ['.prev-btn', '[class*="prev"]'],
    next: ['.next-btn', '[class*="next"]'],
    time: ['.time', '[class*="time"]'],
    bar: ['.progress', '[class*="progress"]'],
    lyric: [],
  },
  {
    match: 'spotify.com', name: 'Spotify',
    title: ['[data-testid="context-item-link"]', '[data-testid="nowplaying-track-link"]'],
    artist: ['[data-testid="context-item-info-subtitles"] a', '[data-testid="context-item-info-artist"]'],
    art: ['[data-testid="cover-art-image"]', '[data-testid="now-playing-widget"] img'],
    play: ['[data-testid="control-button-playpause"]'],
    playingAttr: { sel: '[data-testid="control-button-playpause"]', attr: 'aria-label', re: 'pause|暂停' },
    prev: ['[data-testid="control-button-skip-back"]'],
    next: ['[data-testid="control-button-skip-forward"]'],
    time: ['[data-testid="playback-position"]'],
    durSel: ['[data-testid="playback-duration"]'],
    bar: ['[data-testid="playback-progressbar"]'],
    lyric: ['[data-testid="fullscreen-lyric"]'],
  },
  {
    match: 'music.apple.com', name: 'Apple Music',
    title: ['.lcd-meta-line__fragment', '.song-name', '[data-testid="lcd-song-name"]'],
    artist: ['.lcd-meta__secondary .lcd-meta-line__fragment', '[data-testid="lcd-artist-name"]'],
    art: ['.artwork-component img', 'amp-lcd img', 'picture img'],
    play: ['[aria-label="Play"]', '[aria-label="Pause"]', '[aria-label="播放"]', '[aria-label="暂停"]', '.playback-play__play', '.playback-play__pause'],
    playingSel: ['[aria-label="Pause"]', '[aria-label="暂停"]', '.playback-play__pause'],
    prev: ['[aria-label="Previous"]', '[aria-label="上一首"]', '.playback-play__previous'],
    next: ['[aria-label="Next"]', '[aria-label="下一首"]', '.playback-play__next'],
    time: ['.lcd-progress__time--elapsed'],
    durSel: ['.lcd-progress__time--remaining'],
    bar: ['.lcd-progress__slider', 'input[type="range"]'],
    lyric: ['.lyrics-line.is-active', '.lyric-line.active'],
  },
  {
    match: 'changba.com', name: '唱吧',
    title: ['.title', '.work-title', '.song-name', 'h1'],
    artist: ['.uname', '.author', '.user-name'],
    art: ['.poster img', '.cover img', '.user-head img'],
    play: ['.play-btn', '.btn-play', '.audio-play'],
    playingSel: ['.play-btn.pause', '.playing'],
    prev: ['.prev-btn'],
    next: ['.next-btn'],
    time: ['.time', '.cur-time'],
    bar: ['.progress-bar', '.progress'],
    lyric: ['.lrc .cur', '.lyric .active'],
  },
];
function buildMediaProbeJS() {
  return `(() => {
    try {
      const ADAPTERS = ${JSON.stringify(MEDIA_ADAPTERS)};
      const qDeep = (sel, root = document) => {
        if (!sel || !root) return null;
        try { const hit = root.querySelector(sel); if (hit) return hit; } catch {}
        const all = root.querySelectorAll ? root.querySelectorAll('*') : [];
        for (let i = 0; i < all.length && i < 240; i++) {
          if (all[i].shadowRoot) { const hit = qDeep(sel, all[i].shadowRoot); if (hit) return hit; }
        }
        return null;
      };
      const firstEl = sels => { for (const s of (sels || [])) { const el = qDeep(s); if (el) return el; } return null; };
      const firstText = sels => { const el = firstEl(sels); return el ? (el.textContent || '').trim() : ''; };
      const parseTime = str => {
        const m = String(str || '').match(/(\\d{1,2}):(\\d{2})/);
        return m ? (+m[1]) * 60 + (+m[2]) : 0;
      };
      const getImgSrc = sels => {
        const el = firstEl(sels);
        if (!el) return '';
        let src = el.currentSrc || el.src || el.getAttribute?.('data-src') || '';
        if (!src) {
          const bg = getComputedStyle(el).backgroundImage || '';
          const m = bg.match(/url\\(["']?([^"')]+)["']?\\)/);
          if (m) src = m[1];
        }
        if (src && src.startsWith('//')) src = 'https:' + src;
        return src;
      };
      const ms = navigator.mediaSession;
      const md = ms && ms.metadata;
      const list = [...document.querySelectorAll('video, audio')];
      const m = list.find(x => !x.paused && x.readyState >= 2) || list.find(x => x.duration > 0) || list[0] || null;
      const host = location.hostname.replace(/^www\\./, '');
      const ad = ADAPTERS.find(a => host.includes(a.match));
      let playing = m ? !m.paused : (ms && ms.playbackState === 'playing');
      let cur = (m && Number.isFinite(m.currentTime)) ? m.currentTime : 0;
      let dur = (m && Number.isFinite(m.duration) && m.duration > 0) ? m.duration : 0;
      let title = (md && md.title) || '';
      let artist = (md && md.artist) || '';
      let artwork = (md && md.artwork && md.artwork.length) ? md.artwork[md.artwork.length - 1].src : '';
      let domLyric = '', domPrev = '', domNext = '', domNext2 = '';
      if (ad) {
        if (ad.playingAttr) {
          const pe = qDeep(ad.playingAttr.sel);
          if (pe) playing = new RegExp(ad.playingAttr.re, 'i').test(pe.getAttribute(ad.playingAttr.attr) || '');
        } else if (ad.playingSel?.length) {
          const pe = firstEl(ad.play);
          if (pe) playing = !!firstEl(ad.playingSel);
        }
        if (!title) title = firstText(ad.title);
        if (!artist) artist = firstText(ad.artist);
        if (!artwork) artwork = getImgSrc(ad.art);
        if (!dur && ad.time?.length) {
          const tStr = firstText(ad.time);
          if (tStr.includes('/')) {
            const parts = tStr.split('/');
            cur = parseTime(parts[0]); dur = parseTime(parts[1]);
          } else if (ad.durSel?.length) {
            cur = parseTime(tStr); dur = parseTime(firstText(ad.durSel));
          }
        }
        const lEl = firstEl(ad.lyric);
        if (lEl) {
          domLyric = (lEl.textContent || '').trim();
          const sib = (el, dir) => {
            let curEl = el;
            for (let k = 0; k < 4; k++) {
              curEl = dir < 0 ? curEl?.previousElementSibling : curEl?.nextElementSibling;
              if (!curEl) return '';
              const txt = (curEl.textContent || '').trim();
              if (txt) return txt;
            }
            return '';
          };
          domPrev = sib(lEl, -1);
          const n1 = lEl.nextElementSibling;
          domNext = sib(lEl, 1);
          if (n1) domNext2 = sib(n1, 1);
        }
      }
      if (!title && m) title = document.title || '';
      if (!m && !title) return null;
      return { title: title || document.title || host, artist: artist || (ad ? ad.name : host), siteName: ad ? ad.name : host, artwork, playing: !!playing, currentTime: cur, duration: dur, host, domLyric, domPrev, domNext, domNext2 };
    } catch { return null; }
  })()`;
}
const MEDIA_PROBE_JS = buildMediaProbeJS();
const lyricCache = new Map(); // key -> Promise<{lines:Array<{t,text}>, cover?:string}>
function parseLrc(lrc) {
  const out = [];
  for (const line of String(lrc || '').split(/\r?\n/)) {
    const matches = [...line.matchAll(/\[(\d{1,2}):(\d{2})(?:\.(\d{1,3}))?\]/g)];
    if (!matches.length) continue;
    const text = line.replace(/\[[^\]]+\]/g, '').trim();
    if (!text) continue;
    for (const m of matches) {
      const t = (+m[1]) * 60 + (+m[2]) + (m[3] ? Number('0.' + m[3]) : 0);
      out.push({ t, text });
    }
  }
  return out.sort((a, b) => a.t - b.t);
}
async function fetchLyricsForTrack(title, artist) {
  const cleanTitle = String(title || '').replace(/\s*[-–—(（\[【].*$/, '').trim() || String(title || '').trim();
  const cleanArtist = String(artist || '').split(/[\/,&、]/)[0].trim();
  if (!cleanTitle) return { lines: [], cover: '' };
  const key = (cleanTitle + '|' + cleanArtist).toLowerCase();
  if (lyricCache.has(key)) return lyricCache.get(key);
  const job = (async () => {
    let lines = [], cover = '';
    try {
      const s = encodeURIComponent(cleanTitle + (cleanArtist && !cleanArtist.includes('.') ? ' ' + cleanArtist : ''));
      const sbuf = await fetchBuf(`https://music.163.com/api/search/get/web?s=${s}&type=1&limit=3`, 4500);
      if (sbuf) {
        const sd = JSON.parse(sbuf.toString('utf8'));
        const song = sd?.result?.songs?.[0];
        if (song?.album?.picUrl) cover = String(song.album.picUrl).replace(/^http:/, 'https:');
        if (song?.id) {
          const lbuf = await fetchBuf(`https://music.163.com/api/song/lyric?id=${song.id}&lv=1&tv=-1`, 4500);
          if (lbuf) {
            const ld = JSON.parse(lbuf.toString('utf8'));
            const parsed = parseLrc(ld?.lrc?.lyric || '');
            if (parsed.length) lines = parsed;
          }
        }
      }
    } catch {}
    if (!lines.length) {
      try {
        const q = encodeURIComponent(cleanTitle + (cleanArtist && !cleanArtist.includes('.') ? ' ' + cleanArtist : ''));
        const buf = await fetchBuf(`https://lrclib.net/api/search?q=${q}`, 4500);
        if (buf) {
          const arr = JSON.parse(buf.toString('utf8'));
          if (Array.isArray(arr) && arr.length) {
            const hit = arr.find(x => x.syncedLyrics) || arr[0];
            if (hit?.syncedLyrics) {
              const parsed = parseLrc(hit.syncedLyrics);
              if (parsed.length) lines = parsed;
            } else if (hit?.plainLyrics) {
              lines = hit.plainLyrics.split(/\r?\n/).map(s => s.trim()).filter(Boolean).slice(0, 40).map((text, i) => ({ t: i * 4, text }));
            }
          }
        }
      } catch {}
    }
    return { lines, cover };
  })();
  if (lyricCache.size >= 200) lyricCache.delete(lyricCache.keys().next().value);
  lyricCache.set(key, job);
  return job;
}
function getLyricSlice(lines, curSec, r) {
  if (r?.domLyric && (r.domPrev || r.domNext)) {
    return { prev: r.domPrev || '', cur: r.domLyric, next: r.domNext || '', next2: r.domNext2 || '' };
  }
  if (Array.isArray(lines) && lines.length) {
    let idx = 0;
    for (let i = 0; i < lines.length; i++) {
      if (lines[i].t <= curSec + 0.35) idx = i; else break;
    }
    return {
      prev: idx > 0 ? lines[idx - 1].text : '',
      cur: lines[idx]?.text || '',
      next: idx + 1 < lines.length ? lines[idx + 1].text : '',
      next2: idx + 2 < lines.length ? lines[idx + 2].text : '',
    };
  }
  if (r?.domLyric) return { prev: '', cur: r.domLyric, next: '', next2: '' };
  return { prev: '', cur: '', next: '', next2: '' };
}
let lastMediaWinId = null;
let _lastSilentMediaProbeAt = 0;
const mediaClock = new Map(); // winId -> { trackKey, baseCur, baseTs, lastDomCur }
ipcMain.handle('media:state', async () => {
  const candidates = [...wins.entries()].filter(([, t]) => t && !t.view.webContents.isDestroyed() && t.url && !t.url.startsWith('about:'));
  if (!candidates.length) return { active: false };
  const isAud = t => !!(t.audible || t.view.webContents.isCurrentlyAudible?.());
  const hasAudible = candidates.some(([, t]) => isAud(t));
  const hasLastMedia = !!(lastMediaWinId && candidates.some(([id]) => id === lastMediaWinId));
  if (!hasAudible && !hasLastMedia) {
    const now = Date.now();
    if (now - _lastSilentMediaProbeAt < 2500) return { active: false };
    _lastSilentMediaProbeAt = now;
  }
  candidates.sort(([idA, a], [idB, b]) => {
    const audA = isAud(a);
    const audB = isAud(b);
    const score = (id, aud) => (aud ? 100 : 0) + (id === lastMediaWinId ? 40 : 0) + (id === focusedId ? 10 : 0);
    return score(idB, audB) - score(idA, audA);
  });
  const probeList = candidates.filter(([id, t]) => isAud(t) || id === lastMediaWinId || (!hasAudible && id === focusedId)).slice(0, 3);
  if (!probeList.length) return { active: false };
  let fallback = null;
  for (const [id, t] of probeList) {
    try {
      let r = await t.view.webContents.executeJavaScript(MEDIA_PROBE_JS, true);
      const liveAudible = !!(t.view.webContents.isCurrentlyAudible?.() || t.audible);
      if (!r) {
        if (!liveAudible) continue;
        const cleanTitle = String(t.title || '').replace(/\s*[-–—|·]\s*(?:QQ音乐|网易云音乐|酷狗音乐|酷我音乐|Spotify|YouTube).*$/i, '').trim() || t.siteKey || '正在播放';
        r = {
          title: cleanTitle,
          artist: '',
          art: '',
          playing: true,
          currentTime: 0,
          duration: 0,
          site: t.siteKey || '',
          lyric: '',
          source: 'audible-fallback',
        };
      }
      const isPlaying = !!(r.playing || liveAudible);
      const key = (String(r.title || '').replace(/\s*[-–—(（\[【].*$/, '').trim() + '|' + String(r.artist || '').split(/[\/,&、]/)[0].trim()).toLowerCase();
      if (!lyricCache.has(key)) fetchLyricsForTrack(r.title, r.artist).catch(() => {});
      let lrcPack = { lines: [], cover: '' };
      try {
        const p = lyricCache.get(key);
        if (p) lrcPack = await Promise.race([p, new Promise(res => setTimeout(() => res({ lines: [], cover: '' }), 40))]);
      } catch {}
      const now = Date.now();
      let ck = mediaClock.get(id);
      const rawCur = Number(r.currentTime) || 0;
      const dur = Number(r.duration) || 0;
      let effectiveCur = rawCur, domStale = false;
      if (!ck || ck.trackKey !== key) {
        ck = { trackKey: key, baseCur: rawCur, baseTs: now, lastDomCur: rawCur };
        mediaClock.set(id, ck);
      } else if (rawCur !== ck.lastDomCur) {
        ck.baseCur = rawCur; ck.baseTs = now; ck.lastDomCur = rawCur;
      } else if (isPlaying) {
        const elapsed = (now - ck.baseTs) / 1000;
        if (!t.visible || elapsed > 1.4) {
          domStale = true;
          effectiveCur = dur > 0 ? Math.min(dur, ck.baseCur + elapsed) : (ck.baseCur + elapsed);
        }
      } else {
        ck.baseCur = rawCur; ck.baseTs = now;
      }
      const lyric = getLyricSlice(lrcPack.lines, effectiveCur, domStale ? null : r);
      const art = r.artwork || lrcPack.cover || t.favicon || '';
      const item = {
        active: true, winId: id, site: r.siteName || t.siteKey || r.host,
        title: r.title, artist: r.artist, artwork: art,
        playing: isPlaying, currentTime: effectiveCur, duration: dur,
        muted: !!t.muted, url: t.url, lyric,
      };
      if (item.playing) { lastMediaWinId = id; return item; }
      if (!fallback) fallback = item;
    } catch {}
  }
  if (fallback) { lastMediaWinId = fallback.winId; return fallback; }
  return { active: false };
});
ipcMain.handle('media:control', async (e, winId, cmd, val) => {
  const t = wins.get(winId);
  if (!t || t.view.webContents.isDestroyed()) return { ok: false };
  const wc = t.view.webContents;
  if (cmd === 'mute') {
    t.muted = !t.muted;
    wc.setAudioMuted(t.muted);
    sendState();
    return { ok: true, muted: t.muted };
  }
  const host = (() => { try { return new URL(t.url || '').hostname.replace(/^www\./, ''); } catch { return ''; } })();
  const ad = MEDIA_ADAPTERS.find(a => host.includes(a.match));
  const qDeepDef = `const qDeep=(s,r=document)=>{if(!s||!r)return null;try{const h=r.querySelector(s);if(h)return h}catch{}const a=r.querySelectorAll?r.querySelectorAll('*'):[];for(let i=0;i<a.length&&i<240;i++){if(a[i].shadowRoot){const h=qDeep(s,a[i].shadowRoot);if(h)return h}}return null};`;
  if (cmd === 'seek' && typeof val === 'number') {
    const barSels = ad?.bar || [];
    const timeSels = ad?.time || [];
    await wc.executeJavaScript(`(() => {
      ${qDeepDef}
      const m = [...document.querySelectorAll('video,audio')].find(x => x.duration > 0);
      if (m) { m.currentTime = ${Number(val)}; return; }
      const bar = (${JSON.stringify(barSels)}).map(s => qDeep(s)).find(Boolean);
      const tmEl = (${JSON.stringify(timeSels)}).map(s => qDeep(s)).find(Boolean);
      if (bar && tmEl) {
        const parts = (tmEl.textContent || '').split('/');
        const mm = String(parts[1] || parts[0] || '').match(/(\\d{1,2}):(\\d{2})/);
        const dur = mm ? (+mm[1]) * 60 + (+mm[2]) : 0;
        if (dur > 0) {
          const r = bar.getBoundingClientRect();
          const x = r.left + r.width * Math.max(0, Math.min(1, ${Number(val)} / dur));
          const y = r.top + r.height / 2;
          bar.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, clientX: x, clientY: y }));
          bar.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: x, clientY: y }));
          window.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, clientX: x, clientY: y }));
        }
      }
    })()`, true).catch(() => {});
    return { ok: true };
  }
  if (cmd === 'toggle') {
    const playSels = [...(ad?.play || []), '.bpx-player-ctrl-play', '.ytp-play-button', '#play-pause-button', '[aria-label*="播放"]', '[aria-label*="暂停"]', '[aria-label*="Play" i]', '[aria-label*="Pause" i]'];
    await wc.executeJavaScript(`(() => {
      ${qDeepDef}
      for (const s of ${JSON.stringify(playSels)}) {
        const btn = qDeep(s);
        if (btn) { btn.click(); return; }
      }
      const m = [...document.querySelectorAll('video,audio')].find(x => !x.paused) || document.querySelector('video,audio');
      if (m) { m.paused ? m.play().catch(()=>{}) : m.pause(); }
    })()`, true).catch(() => {});
    return { ok: true };
  }
  if (cmd === 'prev' || cmd === 'next') {
    const sels = cmd === 'prev'
      ? [...(ad?.prev || []), '.previous-button', '.ytp-prev-button', '[aria-label*="上一"]', '[title*="上一"]', '[aria-label*="Previous" i]']
      : [...(ad?.next || []), '.next-button', '.ytp-next-button', '.bpx-player-ctrl-next', '[aria-label*="下一"]', '[title*="下一"]', '[aria-label*="Next" i]'];
    await wc.executeJavaScript(`(() => {
      ${qDeepDef}
      for (const s of ${JSON.stringify(sels)}) {
        const el = qDeep(s);
        if (el) { el.click(); return true; }
      }
      return false;
    })()`, true).catch(() => {});
    return { ok: true };
  }
  return { ok: false };
});
ipcMain.handle('weather:get', (e, city, force) => fetchWeather(city, !!force).catch(() => null));
ipcMain.handle('wallpaper:bing', (e, idx, force) => getBingWallpaper(idx, !!force).catch(() => null));
ipcMain.handle('wallpaper:pick-local', async () => {
  try {
    const r = await dialog.showOpenDialog(win, {
      title: '选择本地桌面壁纸',
      properties: ['openFile'],
      filters: [{ name: '图片', extensions: ['jpg', 'jpeg', 'png', 'webp', 'heic', 'bmp'] }],
    });
    if (r.canceled || !r.filePaths?.length) return { ok: false, canceled: true };
    const srcPath = r.filePaths[0];
    const ext = (path.extname(srcPath) || '.jpg').toLowerCase();
    const dir = wallpaperCacheDir();
    const dest = path.join(dir, 'custom-wallpaper' + ext);
    fs.copyFileSync(srcPath, dest);
    return { ok: true, src: 'file://' + encodeURI(dest).replace(/#/g, '%23') + '?t=' + Date.now(), name: path.basename(srcPath) };
  } catch (err) {
    return { ok: false, error: err.message };
  }
});
ipcMain.handle('clipboard:read-text', () => {
  try { return (clipboard.readText() || '').trim(); } catch { return ''; }
});
ipcMain.handle('privacy:auth-system', async (e, reason) => {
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
  calendar: 'x-apple.systempreferences:com.apple.preference.security?Privacy_Calendars',
  camera: 'x-apple.systempreferences:com.apple.preference.security?Privacy_Camera',
  microphone: 'x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone',
  screen: 'x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture',
  files: 'x-apple.systempreferences:com.apple.preference.security?Privacy_FilesAndFolders',
  notifications: 'x-apple.systempreferences:com.apple.Notifications-Settings.extension',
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
    if (calCache?.data?.ok) return resolve('granted');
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
  const isMac = process.platform === 'darwin';
  const media = k => {
    if (!isMac || !systemPreferences.getMediaAccessStatus) return 'unsupported';
    try { return systemPreferences.getMediaAccessStatus(k) || 'not-determined'; } catch { return 'unknown'; }
  };
  let touchId = 'unsupported';
  if (isMac && systemPreferences.canPromptTouchID) {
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
    notifications: isMac ? 'system' : 'unsupported',
    files: isMac ? 'system' : 'unsupported',
  };
});
ipcMain.handle('sys:perms:request', async (e, kind) => {
  const isMac = process.platform === 'darwin';
  if (!isMac) return { ok: false, unsupported: true };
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
ipcMain.handle('sys:open-data-dir', async () => {
  try { await shell.openPath(app.getPath('userData')); return { ok: true, path: app.getPath('userData') }; }
  catch (e) { return { ok: false, error: String(e?.message || e) }; }
});
ipcMain.handle('sys:clear-cache', async () => {
  try { await session.fromPartition(PARTITION).clearCache(); return { ok: true }; }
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
  const ses = session.fromPartition(PARTITION);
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
  const ses = session.fromPartition(PARTITION);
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
    if (opts.history) { store.history = []; saveStore(); }
    return { ok: true };
  } catch (err) {
    return { ok: false, error: String(err?.message || err) };
  }
});
ipcMain.handle('sys:pick-download-dir', async () => {
  const r = await dialog.showOpenDialog(win, { title: '选择默认下载保存目录', properties: ['openDirectory', 'createDirectory'] });
  if (r.canceled || !r.filePaths[0]) return { ok: false, canceled: true };
  store.settings.downloadDir = r.filePaths[0];
  saveStore();
  return { ok: true, dir: r.filePaths[0] };
});
ipcMain.handle('sys:open-download-dir', async () => {
  const dir = (store.settings.downloadDir && fs.existsSync(store.settings.downloadDir)) ? store.settings.downloadDir : app.getPath('downloads');
  await shell.openPath(dir).catch(() => {});
  return { ok: true, dir };
});
ipcMain.handle('sys:default-download-dir', () => app.getPath('downloads'));
ipcMain.handle('pwd:list', (e) => { assertMainSender(e); return publicPwdMetaList(); });
ipcMain.handle('pwd:reveal', async (e, id) => {
  assertMainSender(e);
  const hit = (store?.passwords || []).find(x => x && x.id === id);
  if (!hit) return { ok: false, error: '未找到该密码记录' };
  if (isMac && systemPreferences?.canPromptTouchID?.()) {
    try {
      await systemPreferences.promptTouchID('查看或复制已保存的网站密码');
    } catch {
      return { ok: false, canceled: true };
    }
  }
  return { ok: true, password: decPwd(hit) };
});
ipcMain.handle('pwd:info', (e) => { assertMainSender(e); return { safeStorage: safeStorage.isEncryptionAvailable(), isMac }; });
ipcMain.handle('pwd:save', (e, item) => { assertMainSender(e); return upsertPassword(item || {}); });
ipcMain.handle('pwd:keychain-find', async (e, host) => { assertMainSender(e); return findInMacKeychain(host); });
ipcMain.handle('pwd:delete', (e, id) => {
  assertMainSender(e);
  const target = (store.passwords || []).find(x => x.id === id);
  if (target && target.keychain) deleteMacKeychain(target.host, target.username);
  store.passwords = (store.passwords || []).filter(x => x.id !== id);
  saveStore();
  return { ok: true, list: publicPwdMetaList() };
});
ipcMain.handle('sys:default-browser:status', () => ({
  isDefault: app.isDefaultProtocolClient('http') || app.isDefaultProtocolClient('https'),
}));
ipcMain.handle('sys:default-browser:set', () => {
  try {
    const a = app.setAsDefaultProtocolClient('http');
    const b = app.setAsDefaultProtocolClient('https');
    return { ok: a || b, isDefault: app.isDefaultProtocolClient('http') || app.isDefaultProtocolClient('https') };
  } catch (err) {
    return { ok: false, error: String(err?.message || err) };
  }
});
ipcMain.handle('sys:drain-external-urls', () => {
  rendererExternalUrlReady = true;
  const list = pendingExternalUrls.slice();
  pendingExternalUrls = [];
  return list;
});
ipcMain.handle('site:pref:delete', (e, siteKey) => {
  if (siteKey && store?.sitePrefs?.[siteKey]) {
    delete store.sitePrefs[siteKey];
    saveStore();
  }
  return store.sitePrefs || {};
});
ipcMain.handle('site:pref:clear-all', () => {
  store.sitePrefs = {};
  saveStore();
  return {};
});
// Bookmark HTML helpers imported from ./main/bookmarks-io
ipcMain.handle('bookmarks:import-html', async () => {
  try {
    const r = await dialog.showOpenDialog(win, {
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
    const r = await dialog.showSaveDialog(win, {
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

const winsByWcId = new Map();
const CN_DIRECT_DOMAINS = [
  'douyinpic.com', 'douyinvod.com', 'douyinstatic.com', 'douyincdn.com', 'douyinliving.com',
  'bytescm.com', 'bytegoofy.com', 'bytetcc.com', 'bytexservice.com', 'zijieapi.com', 'volcengine.com',
  'bilivideo.cn', 'sinaimg.cn',
  'cn', 'kugou.com', 'qq.com', 'gtimg.com', '163.com', '126.com', '163yun.com',
  'bilibili.com', 'bilivideo.com', 'hdslb.com', 'biliapi.net',
  'baidu.com', 'bdstatic.com', 'bdimg.com', 'baidustatic.com', 'bcebos.com', 'bceimg.com',
  'taobao.com', 'taobaocdn.com', 'tbcache.com', 'tmall.com', 'alicdn.com', 'aliyun.com', 'aliyuncs.com',
  'alibaba.com', '1688.com', 'alibabagroup.com', 'alipay.com', 'alipayobjects.com', 'cainiao.com',
  'ele.me', 'amap.com', 'fliggy.com', 'etao.com', 'mmstat.com', 'alilog.com', 'alimama.com', 'tanx.com',
  'dingtalk.com', 'dingtalkapps.com', 'youku.com', 'ucweb.com',
  'jd.com', '360buy.com', '360buyimg.com', 'jcloudcs.com', 'jdcloud.com', 'jdstatic.com',
  'jcloudstatic.com', 'jdfw1.com', 'jdwl.com', 'jdpay.com', 'jdl.com', 'yiyaojd.com', 'jingxi.com', 'jd.hk',
  'zhihu.com', 'zhimg.com', 'douyin.com', 'byteimg.com', 'bytedance.com', 'bytecdntp.com', 'bytetos.com',
  'volces.com', 'snssdk.com', 'pstatp.com', 'toutiao.com', 'ixigua.com',
  'iqiyi.com', 'mgtv.com', 'jianguoyun.com', 'feishu.cn', 'tencent.com', 'qcloud.com', 'myqcloud.com',
  'weibo.com', 'weibocdn.com', 'xiaohongshu.com', 'xhscdn.com', 'kuwo.cn', 'migu.cn',
  'ctrip.com', 'meituan.com', 'meituan.net', 'dianping.com', 'dpfile.com',
  'pinduoduo.com', 'pddpic.com', 'yangkeduo.com', 'smzdm.com', 'csdn.net', 'juejin.cn',
  'oschina.net', 'gitee.com', 'douban.com', 'kuaishou.com', 'kwcdn.com', 'huya.com', 'douyu.com', 'acfun.cn',
  'sohu.com', 'sina.com', 'deepseek.com', 'kimi.com', 'doubao.com',
  'cdnhwc1.com', 'cdnhwc2.com', 'ksyun.com', 'qiniucdn.com', 'clouddn.com', 'qnssl.com', 'upaiyun.com',
];
const AD_TRACKER_HOSTS = new Set([
  'doubleclick.net', 'googlesyndication.com', 'googleadservices.com', 'google-analytics.com',
  'googletagmanager.com', 'hm.baidu.com', 'cpro.baidustatic.com', 'pos.baidu.com', 'eclick.baidu.com',
  'cnzz.com', '51.la', 'umeng.com', 'mediav.com', 'criteo.com', 'taboola.com', 'outbrain.com',
  'scorecardresearch.com', 'hotjar.com', 'clarity.ms', 'adsrvr.org', 'adnxs.com', 'pubmatic.com',
  'rubiconproject.com', 'openx.net', 'casalemedia.com', 'sharethrough.com', 'quantserve.com',
]);
const SITE_PRECONNECT_CDNS = {
  'jd.com': ['https://img10.360buyimg.com', 'https://img11.360buyimg.com', 'https://img14.360buyimg.com', 'https://misc.360buyimg.com', 'https://api.m.jd.com'],
  'taobao.com': ['https://g.alicdn.com', 'https://gw.alicdn.com', 'https://img.alicdn.com', 'https://h5api.m.taobao.com'],
  'tmall.com': ['https://g.alicdn.com', 'https://gw.alicdn.com', 'https://img.alicdn.com'],
  'bilibili.com': ['https://i0.hdslb.com', 'https://s1.hdslb.com', 'https://api.bilibili.com'],
};
const AD_TRACKER_PATTERNS = [...AD_TRACKER_HOSTS].flatMap(h => ['*' + '://' + h + '/*', '*' + '://*.' + h + '/*']);
const recentPreconnects = new Map();
function preconnectForUrl(ses, rawUrl) {
  if (!ses || !rawUrl || !/^https?:\/\//i.test(rawUrl)) return;
  try {
    const u = new URL(rawUrl);
    const now = Date.now();
    const key = u.origin;
    if ((recentPreconnects.get(key) || 0) + 25000 > now) return;
    recentPreconnects.set(key, now);
    if (recentPreconnects.size > 120) {
      for (const [k, ts] of recentPreconnects) { if (now - ts > 60000) recentPreconnects.delete(k); }
    }
    ses.preconnect({ url: u.origin, numSockets: 4 });
    const rd = rootDomainOf(rawUrl);
    const cdns = SITE_PRECONNECT_CDNS[rd];
    if (cdns) cdns.forEach(c => { try { ses.preconnect({ url: c, numSockets: 2 }); } catch {} });
  } catch {}
}
function extractFastHost(rawUrl) {
  const s = String(rawUrl || '');
  const idx = s.indexOf('://');
  if (idx < 0) return '';
  const start = idx + 3;
  let end = s.indexOf('/', start);
  if (end < 0) end = s.length;
  const q = s.indexOf('?', start);
  if (q >= 0 && q < end) end = q;
  const colon = s.indexOf(':', start);
  if (colon >= 0 && colon < end) end = colon;
  return s.slice(start, end).toLowerCase();
}
const installedAdBlockSessions = new WeakMap();
function refreshNetAdBlockSessions() {
  try { installNetAdBlock(session.fromPartition(PARTITION)); } catch {}
  for (const t of wins.values()) {
    const ws = t?.view?.webContents && !t.view.webContents.isDestroyed() ? t.view.webContents.session : null;
    if (ws) installNetAdBlock(ws);
  }
}
function installNetAdBlock(ses) {
  if (!ses) return;
  const hasExtWebReqNow = !!(chromeExts && Array.isArray(store?.chromeExtensions) && store.chromeExtensions.length > 0);
  const mode = hasExtWebReqNow ? 'ext' : 'adonly';
  if (installedAdBlockSessions.get(ses) === mode) return;
  installedAdBlockSessions.set(ses, mode);
  try {
    const hasExtWebReq = !!(chromeExts && Array.isArray(store?.chromeExtensions) && store.chromeExtensions.length > 0);
    const filter = hasExtWebReq ? { urls: ['http' + '://*/*', 'https' + '://*/*'] } : { urls: AD_TRACKER_PATTERNS };
    ses.webRequest.onBeforeRequest(filter, (details, cb) => {
      if (hasExtWebReq) { try { chromeExts?.api?.webRequest?.emitEvent?.('onBeforeRequest', details); } catch {} }
      if (details.resourceType === 'mainFrame') return cb({});
      let hit = !hasExtWebReq;
      if (!hit) {
        let p = extractFastHost(details.url);
        while (p) {
          if (AD_TRACKER_HOSTS.has(p)) { hit = true; break; }
          const dot = p.indexOf('.');
          p = dot > 0 ? p.slice(dot + 1) : '';
        }
      }
      if (hit) {
        const t = details.webContentsId ? winsByWcId.get(details.webContentsId) : null;
        const enabled = t ? (getSitePref(t.siteKey).extensions?.adBlock !== false) : true;
        if (enabled) return cb({ cancel: true });
      }
      cb({});
    });
  } catch {}
}
let cachedSysProxy = { detected: false, http: '', socks: '', summary: '未检测到系统代理' };
function detectSystemProxy() {
  return new Promise(resolve => {
    if (process.platform !== 'darwin') {
      cachedSysProxy = { detected: false, http: '', socks: '', summary: '仅 macOS 自动检测' };
      resolve(cachedSysProxy);
      return;
    }
    execFile('/usr/sbin/scutil', ['--proxy'], { timeout: 1500 }, (err, out) => {
      if (err) { resolve(cachedSysProxy); return; }
      const s = String(out || '');
      const getVal = k => (s.match(new RegExp(`\\b${k}\\s*:\\s*([^\\r\\n]+)`)) || [])[1]?.trim() || '';
      let http = '', socks = '';
      if (getVal('HTTPEnable') === '1' && getVal('HTTPProxy') && getVal('HTTPPort')) {
        http = `${getVal('HTTPProxy')}:${getVal('HTTPPort')}`;
      } else if (getVal('HTTPSEnable') === '1' && getVal('HTTPSProxy') && getVal('HTTPSPort')) {
        http = `${getVal('HTTPSProxy')}:${getVal('HTTPSPort')}`;
      }
      if (getVal('SOCKSEnable') === '1' && getVal('SOCKSProxy') && getVal('SOCKSPort')) {
        socks = `${getVal('SOCKSProxy')}:${getVal('SOCKSPort')}`;
      }
      const detected = !!(http || socks);
      const summary = detected
        ? [http ? `HTTP ${http}` : '', socks ? `SOCKS5 ${socks}` : ''].filter(Boolean).join(' / ')
        : '未检测到系统 HTTP/SOCKS 代理（直连或 TUN 模式）';
      cachedSysProxy = { detected, http, socks, summary };
      resolve(cachedSysProxy);
    });
  });
}
function parseCustomProxy(raw) {
  const t = String(raw || '').trim();
  if (!t) return '';
  if (/^socks5?:\/\//i.test(t)) return 'SOCKS5 ' + t.replace(/^socks5?:\/\//i, '').replace(/\/.*$/, '');
  if (/^https?:\/\//i.test(t)) return 'PROXY ' + t.replace(/^https?:\/\//i, '').replace(/\/.*$/, '');
  return 'PROXY ' + t.replace(/\/.*$/, '');
}
function buildProxyPacScript(proxyStr) {
  return buildProxyPacScriptWith(proxyStr, store?.sitePrefs || {}, store?.settings?.smartProxy !== false, CN_DIRECT_DOMAINS);
}
let lastProxyConfig = null;
async function applyProxyToSession(ses) {
  if (!ses || !lastProxyConfig) return;
  try { await ses.setProxy(lastProxyConfig); } catch {}
}
async function applyProxyRules() {
  try {
    const sys = await detectSystemProxy();
    const custom = parseCustomProxy(store?.settings?.customProxy);
    const proxyParts = [];
    if (custom) proxyParts.push(custom);
    else {
      if (sys.http) proxyParts.push('PROXY ' + sys.http);
      if (sys.socks) proxyParts.push('SOCKS5 ' + sys.socks);
    }
    const ses = session.fromPartition(PARTITION);
    if (!proxyParts.length) {
      lastProxyConfig = { mode: 'system' };
      await ses.setProxy(lastProxyConfig);
      for (const t of wins.values()) {
        const ws = t?.view?.webContents && !t.view.webContents.isDestroyed() ? t.view.webContents.session : null;
        if (ws && ws !== ses) await applyProxyToSession(ws);
      }
      return { ...sys, effectiveProxy: '', smartProxy: store?.settings?.smartProxy !== false, customProxy: store?.settings?.customProxy || '' };
    }
    const proxyStr = proxyParts.join('; ');
    const pac = buildProxyPacScript(proxyStr);
    const pacUrl = 'data:application/x-ns-proxy-autoconfig;base64,' + Buffer.from(pac, 'utf8').toString('base64');
    lastProxyConfig = { mode: 'pac_script', pacScript: pacUrl };
    await ses.setProxy(lastProxyConfig);
    for (const t of wins.values()) {
      const ws = t?.view?.webContents && !t.view.webContents.isDestroyed() ? t.view.webContents.session : null;
      if (ws && ws !== ses) await applyProxyToSession(ws);
    }
    return { ...sys, effectiveProxy: proxyStr, smartProxy: store?.settings?.smartProxy !== false, customProxy: store?.settings?.customProxy || '' };
  } catch (e) {
    console.error('[proxy]', e);
    return { ...cachedSysProxy, effectiveProxy: '', smartProxy: store?.settings?.smartProxy !== false, customProxy: store?.settings?.customProxy || '' };
  }
}

ipcMain.handle('store:get', (e) => { assertMainSender(e); return { ...store, passwords: [] }; });
const typoCssKeyMap = new WeakMap();
function getAcceptLanguages() {
  const lang = store?.settings?.language || 'zh-CN';
  if (lang === 'zh-TW') return 'zh-TW,zh-HK;q=0.9,zh;q=0.8,en;q=0.7';
  if (lang === 'en-US') return 'en-US,en;q=0.9';
  return 'zh-CN,zh;q=0.9,en;q=0.8';
}
function applyWebLanguage() {
  const al = getAcceptLanguages();
  try { session.defaultSession.setUserAgent(session.defaultSession.getUserAgent(), al); } catch {}
  try {
    const ps = session.fromPartition(PARTITION);
    ps.setUserAgent(ps.getUserAgent(), al);
  } catch {}
  for (const t of wins.values()) {
    const wc = t?.view?.webContents;
    if (wc && !wc.isDestroyed()) {
      try { wc.setUserAgent(wc.getUserAgent(), al); } catch {}
      try { wc.session.setUserAgent(wc.session.getUserAgent(), al); } catch {}
    }
  }
}
async function applyWebTypographyToWC(wc) {
  if (!wc || wc.isDestroyed()) return;
  const prevKey = typoCssKeyMap.get(wc);
  if (prevKey) {
    typoCssKeyMap.delete(wc);
    try { await wc.removeInsertedCSS(prevKey); } catch {}
  }
  const ff = store?.settings?.fontFamily;
  const fsPx = Number(store?.settings?.fontSize) || 16;
  const rules = [];
  if (ff && ff !== 'system') {
    rules.push(`html,body,p,div:not([class*="icon"]):not([class*="Icon"]):not(.iconfont),span:not([class*="icon"]):not([class*="Icon"]):not(.iconfont),a,li,td,th,h1,h2,h3,h4,h5,h6,article,section,main,input,textarea,button,select{font-family:${ff}!important}`);
  }
  if (fsPx !== 16 && fsPx >= 12 && fsPx <= 24) {
    rules.push(`html{font-size:${fsPx}px!important}body{font-size:${fsPx}px!important}p,li,td,th,dd,dt,blockquote,article,section p,input,textarea,select{font-size:${fsPx}px!important}`);
  }
  const css = rules.join('');
  if (!css) return;
  try {
    const key = await wc.insertCSS(css, { cssOrigin: 'user' });
    if (key) typoCssKeyMap.set(wc, key);
  } catch {}
}
function broadcastWebTypography() {
  for (const t of wins.values()) {
    const wc = t?.view?.webContents;
    if (wc && !wc.isDestroyed()) applyWebTypographyToWC(wc);
  }
}
const STORE_SET_WHITELIST = new Set([
  'bookmarks', 'dockPins', 'trash', 'widgets', 'todos', 'gridLayout',
  'desktopFolders', 'workspaceGroups', 'searchHistory', 'profiles',
  'history', 'lastSessionWindows', 'notifySites',
]);
ipcMain.handle('store:set', (e, patch) => {
  assertMainSender(e);
  const prevGext = { ...DEFAULT_SITE_PREF.extensions, ...(store?.settings?.globalExtDefaults || {}) };
  const prevSettings = store.settings || {};
  if (patch && typeof patch === 'object') {
    const { settings: patchSettings, ...restPatch } = patch;
    for (const [k, v] of Object.entries(restPatch)) {
      if (STORE_SET_WHITELIST.has(k)) store[k] = v;
    }
    if (patchSettings && typeof patchSettings === 'object') {
      const { mcp: _ignoreMcp, ...safeSettings } = patchSettings;
      store.settings = Object.assign({}, prevSettings, safeSettings);
      if (!('storeFeedUrl' in safeSettings) && prevSettings.storeFeedUrl) {
        store.settings.storeFeedUrl = prevSettings.storeFeedUrl;
      }
      if (prevSettings.mcp) store.settings.mcp = prevSettings.mcp;
    }
  }
  const nextGext = { ...DEFAULT_SITE_PREF.extensions, ...(store?.settings?.globalExtDefaults || {}) };
  const changedExtKeys = Object.keys(nextGext).filter(k => !!prevGext[k] !== !!nextGext[k]);
  if (changedExtKeys.length) {
    for (const p of Object.values(store.sitePrefs || {})) {
      if (p && p.extensions) {
        for (const k of changedExtKeys) delete p.extensions[k];
      }
    }
  }
  saveStore();
  if (patch && patch.settings && patch.settings.theme) applyNativeTheme();
  if (patch && patch.settings && ('smartProxy' in patch.settings || 'customProxy' in patch.settings)) applyProxyRules();
  if (patch && patch.settings && 'shortcuts' in patch.settings) buildMenu();
  if (patch && patch.settings && ('fontSize' in patch.settings || 'fontFamily' in patch.settings)) broadcastWebTypography();
  if (patch && patch.settings && 'language' in patch.settings) { applyWebLanguage(); buildMenu(); }
  if (patch && ((patch.settings && 'notifications' in patch.settings) || 'notifySites' in patch)) broadcastBadges(true);
  if (changedExtKeys.length) {
    for (const t of wins.values()) applySiteExtensions(t);
    sendState();
  }
  return { ...store, passwords: [] };
});
ipcMain.handle('proxy:status', () => applyProxyRules());
ipcMain.handle('proxy:refresh', () => applyProxyRules());
let _catalogCache = null;
function mergedStoreCatalog() {
  const basePath = path.join(__dirname, 'store.json');
  const remotePath = path.join(app.getPath('userData'), 'store-remote.json');
  let baseMtime = 0, remoteMtime = 0;
  try { baseMtime = fs.statSync(basePath).mtimeMs; } catch {}
  try { remoteMtime = fs.statSync(remotePath).mtimeMs; } catch {}
  const custom = Array.isArray(store?.customSites) ? store.customSites : [];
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
    health: store?.siteHealth || {},
    customCount: custom.length,
    remoteCount: _catalogCache.remoteCount,
    feedUrl: store?.settings?.storeFeedUrl || '',
    hideDeadSites: !!store?.settings?.hideDeadSites,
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
ipcMain.handle('store:check-health', async (e, urls) => {
  if (healthChecking) return { ok: false, error: '正在检测中，请稍候' };
  const list = [...new Set((Array.isArray(urls) ? urls : []).filter(Boolean))];
  if (!list.length) return { ok: true, checked: 0, health: store.siteHealth || {} };
  healthChecking = true;
  store.siteHealth = store.siteHealth || {};
  let idx = 0, done = 0;
  const total = list.length;
  const worker = async () => {
    while (idx < total) {
      const u = list[idx++];
      const res = await probeUrlHealth(u);
      store.siteHealth[u] = res;
      done++;
      if (win && !win.isDestroyed()) {
        win.webContents.send('store:health-progress', { done, total, url: u, result: res });
      }
    }
  };
  try {
    await Promise.all(Array.from({ length: Math.min(16, total) }, worker));
    saveStore();
    return { ok: true, checked: done, health: store.siteHealth };
  } finally {
    healthChecking = false;
  }
});
ipcMain.handle('store:clear-health', () => {
  store.siteHealth = {};
  saveStore();
  return { ok: true };
});
ipcMain.handle('store:add-site', (e, site) => {
  const name = String(site?.name || '').trim();
  let url = String(site?.url || '').trim();
  if (!name || !url) return { ok: false, error: '请填写网站名称和网址' };
  if (!/^https?:\/\//i.test(url)) url = 'https://' + url;
  try { new URL(url); } catch { return { ok: false, error: '网址格式不正确' }; }
  const entry = {
    name,
    url,
    categoryName: String(site?.categoryName || '其他').trim() || '其他',
    description: String(site?.description || '').trim(),
    vpn: !!site?.vpn,
  };
  store.customSites = (store.customSites || []).filter(s => s.url !== url);
  store.customSites.unshift(entry);
  saveStore();
  return { ok: true, catalog: mergedStoreCatalog() };
});
ipcMain.handle('store:remove-site', (e, url) => {
  store.customSites = (store.customSites || []).filter(s => s.url !== url);
  saveStore();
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
  store.settings.storeFeedUrl = raw;
  saveStore();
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
  const r = await dialog.showSaveDialog(win, {
    title: '导出网页商店目录 JSON',
    defaultPath: 'panvo-webstore.json',
    filters: [{ name: 'JSON', extensions: ['json'] }],
  });
  if (r.canceled || !r.filePath) return { ok: false, canceled: true };
  const cat = mergedStoreCatalog();
  fs.writeFileSync(r.filePath, JSON.stringify({ exportedAt: Date.now(), sites: cat.sites }, null, 2));
  return { ok: true, count: cat.sites.length };
});
ipcMain.handle('store:import-json', async () => {
  const r = await dialog.showOpenDialog(win, {
    title: '导入网站目录 JSON',
    properties: ['openFile'],
    filters: [{ name: 'JSON', extensions: ['json'] }],
  });
  if (r.canceled || !r.filePaths?.[0]) return { ok: false, canceled: true };
  try {
    const parsed = JSON.parse(fs.readFileSync(r.filePaths[0], 'utf8'));
    const arr = (Array.isArray(parsed) ? parsed : (parsed.sites || [])).filter(s => s && s.name && s.url);
    if (!arr.length) return { ok: false, error: '文件中没有有效网站条目' };
    const cur = new Map((store.customSites || []).map(s => [s.url, s]));
    arr.forEach(s => {
      let u = String(s.url).trim();
      if (!/^https?:\/\//i.test(u)) u = 'https://' + u;
      cur.set(u, { name: String(s.name).trim(), url: u, categoryName: String(s.categoryName || s.category || '其他').trim(), description: String(s.description || '').trim(), vpn: !!s.vpn });
    });
    store.customSites = [...cur.values()];
    saveStore();
    return { ok: true, count: arr.length, catalog: mergedStoreCatalog() };
  } catch (err) {
    return { ok: false, error: '解析 JSON 失败：' + err.message };
  }
});
ipcMain.handle('win:create', (e, url, siteKeyHint, opts) => createWin(url, siteKeyHint, undefined, !!opts?.incognito, opts?.profileId || '', opts?.initialBounds ? { initialBounds: opts.initialBounds } : undefined));
ipcMain.on('net:preconnect', (e, url) => {
  if (store?.settings?.perfPreconnect === false || !url) return;
  try { preconnectForUrl(session.fromPartition(PARTITION), url); } catch {}
});
ipcMain.handle('profile:clear', async (e, id) => {
  assertMainSender(e);
  const cleanId = String(id || '').replace(/[^a-zA-Z0-9_-]/g, '');
  if (!cleanId) return { ok: false };
  try {
    // Keep legacy persist:cayo_prof_* partition prefix for backward compatibility
    await session.fromPartition('persist:cayo_prof_' + cleanId).clearStorageData();
    return { ok: true };
  } catch (err) { return { ok: false, error: err?.message || '清理失败' }; }
});
ipcMain.handle('mcp:status', (e) => { assertMainSender(e); return mcpManager ? mcpManager.getStatus() : { enabled: false, running: false, aiWindows: [], pendingTakeovers: [] }; });
ipcMain.handle('mcp:update', (e, patch) => { assertMainSender(e); return mcpManager ? mcpManager.updateConfig(patch) : { enabled: false, running: false }; });
ipcMain.handle('mcp:regen-token', (e) => { assertMainSender(e); return mcpManager ? mcpManager.regenerateToken() : { enabled: false, running: false }; });
ipcMain.handle('mcp:clear-data', (e) => { assertMainSender(e); return mcpManager ? mcpManager.clearAiContainerData() : { ok: false }; });
ipcMain.handle('mcp:takeover-done', (e, id, note) => { assertMainSender(e); return mcpManager ? mcpManager.resolveTakeover(id, note) : { ok: false }; });
ipcMain.handle('mcp:focus-win', (e, winId) => {
  if (win && !win.isDestroyed()) win.webContents.send('mcp-event', { type: 'ai-window-focus', winId: Number(winId) });
  return { ok: true };
});
ipcMain.handle('mcp:close-win', (e, winId) => {
  const id = Number(winId);
  const t = wins.get(id);
  if (t && t.aiManaged) {
    closeWin(id);
    if (win && !win.isDestroyed()) win.webContents.send('mcp-event', { type: 'ai-window-closed', winId: id });
    return { ok: true };
  }
  return { ok: false };
});
ipcMain.handle('mcp:set-mode', (e, winId, mode) => {
  if (!mcpManager) return { ok: false };
  try { return mcpManager.setAiWindowMode(winId, mode, true); } catch (err) { return { ok: false, error: String(err?.message || err) }; }
});
ipcMain.on('win:close', (e, id) => closeWin(id));
ipcMain.handle('win:hide-now', (e, ids, detach = false) => {
  const list = Array.isArray(ids) ? ids : [ids];
  for (const id of list) {
    const t = wins.get(id);
    if (t && t.view && !t._closed) {
      try {
        if (detach) t._closing = true;
        t.view.setVisible(false);
        t.visible = false;
        if (detach && win && !win.isDestroyed()) {
          try { win.contentView.removeChildView(t.view); } catch {}
        }
        if (t.view.webContents && !t.view.webContents.isDestroyed()) {
          t.view.webContents.setBackgroundThrottling(true);
        }
      } catch {}
    }
  }
  return true;
});
ipcMain.on('win:focus', (e, id) => {
  const t = wins.get(id);
  if (t && (t._closed || t._closing)) return;
  focusedId = id;
  if (t) {
    t.lastActiveAt = Date.now();
    if (t.sleeping && t.sleepingUrl && t.view && !t.view.webContents.isDestroyed()) {
      const wakeUrl = t.sleepingUrl;
      t.sleeping = false;
      t.sleepingUrl = '';
      t.view.webContents.loadURL(wakeUrl).catch(() => {});
    }
    if (chromeExts && !t.incognito && !String(t.url || '').startsWith('chrome-extension://') && t.view && !t.view.webContents.isDestroyed()) {
      try { chromeExts.selectTab(t.view.webContents); } catch {}
    }
    t.view?.webContents?.focus();
    if (t.notifyCount) { t.notifyCount = 0; recomputeSiteBadge(t.siteKey); }
  }
  sendState();
});
ipcMain.handle('badges:get', () => getBadgesPayload());
ipcMain.handle('badges:toggle-bg', (e, url, title) => {
  const sk = siteKeyOf(url);
  if (!sk) return { ok: false };
  store.badgeBgSites = store.badgeBgSites || {};
  let enabled = false;
  if (store.badgeBgSites[sk]) {
    delete store.badgeBgSites[sk];
    stopBgMonitor(sk);
  } else {
    store.badgeBgSites[sk] = { url, title: title || sk, addedAt: Date.now() };
    enabled = true;
    syncBgMonitors();
  }
  saveStore();
  recomputeSiteBadge(sk);
  broadcastBadges(true);
  return { ok: true, enabled, siteKey: sk, ...getBadgesPayload() };
});
ipcMain.handle('notify:set-site', (e, siteKey, patch) => {
  const sk = String(siteKey || '').trim() || siteKeyOf(patch?.url || '');
  if (!sk) return { ok: false };
  store.notifySites = store.notifySites || {};
  const prev = store.notifySites[sk] || { url: patch?.url || ('https://' + sk), title: patch?.title || sk, enabled: true, style: 'inherit', sound: 'inherit', badge: 'inherit', preview: 'inherit' };
  const next = Object.assign({}, prev, patch || {}, { updatedAt: Date.now() });
  if ('bgMonitor' in next) {
    const wantBg = !!next.bgMonitor;
    delete next.bgMonitor;
    store.badgeBgSites = store.badgeBgSites || {};
    if (wantBg) store.badgeBgSites[sk] = { url: next.url || ('https://' + sk), title: next.title || sk, addedAt: Date.now() };
    else { delete store.badgeBgSites[sk]; stopBgMonitor(sk); }
    syncBgMonitors();
  }
  store.notifySites[sk] = next;
  saveStore();
  recomputeSiteBadge(sk);
  broadcastBadges(true);
  return { ok: true, siteKey: sk, site: next, ...getBadgesPayload() };
});
ipcMain.handle('notify:remove-site', (e, siteKey) => {
  const sk = String(siteKey || '').trim();
  if (!sk) return { ok: false };
  if (store?.notifySites?.[sk]) delete store.notifySites[sk];
  if (store?.badgeBgSites?.[sk]) { delete store.badgeBgSites[sk]; stopBgMonitor(sk); }
  saveStore();
  recomputeSiteBadge(sk);
  broadcastBadges(true);
  return { ok: true, siteKey: sk, ...getBadgesPayload() };
});
ipcMain.handle('notify:test', (e, opts) => {
  const o = opts && typeof opts === 'object' ? opts : {};
  const sk = o.siteKey || siteKeyOf(o.url || '') || '';
  return dispatchSiteNotification({
    siteKey: sk,
    url: o.url || '',
    siteTitle: o.siteTitle || 'Panvo',
    title: o.title || (sk ? (resolveSiteMeta(sk, o.url, o.siteTitle).title + ' · 测试通知') : 'Panvo · 测试通知'),
    body: o.body || '这是一条实时通知测试消息，点击可直接跳转到对应网站窗口。',
    bypassCooldown: true,
    source: 'test',
  });
});
ipcMain.handle('notify:clear-badge', (e, siteKey) => {
  const sk = String(siteKey || '').trim();
  if (!sk) return { ok: false };
  siteBadges.delete(sk);
  if (store?.siteBadges?.[sk]) delete store.siteBadges[sk];
  for (const t of wins.values()) { if (t.siteKey === sk) { t.notifyCount = 0; t.badgeCount = 0; t.badgeDot = false; t.appBadge = 0; } }
  const bg = bgMonitors.get(sk); if (bg) { bg.notifyCount = 0; bg.badgeCount = 0; bg.badgeDot = false; bg.appBadge = 0; }
  prevKnownBadgeCount.set(sk, 0);
  saveStore();
  broadcastBadges(true);
  return { ok: true, ...getBadgesPayload() };
});
function resolveAutoBrowseMode(t, width) {
  const w = Number(width) || 1160;
  const th = Math.min(720, Math.max(460, Number(store?.settings?.autoMobileWidth) || 560));
  if (w <= th) return 'mobile';
  if (w >= th + 60) return 'desktop';
  return t?.autoMode || (w <= th + 20 ? 'mobile' : 'desktop');
}
function syncAutoBrowseMode(t, width, allowReload = true) {
  if (!t || t._closed || !t.view || !t.view.webContents || t.view.webContents.isDestroyed()) return;
  const pref = getSitePref(t.siteKey);
  if (pref.browseMode !== 'auto') return;
  const target = resolveAutoBrowseMode(t, width);
  const changed = t.autoMode !== target;
  t.autoMode = target;
  const wc = t.view.webContents;
  applyReaderMode(t, false);
  const wantUA = target === 'mobile' ? MOBILE_UA : DESKTOP_UA;
  let reloaded = false;
  if (wantUA && wc.getUserAgent() !== wantUA) {
    t.naturalContentW = 0;
    const baseZoom = Math.min(2.5, Math.max(0.5, Number(pref.zoom) || 1));
    t.effectiveZoom = baseZoom;
    try { wc.setZoomFactor(baseZoom); } catch {}
    wc.setUserAgent(wantUA);
    if (allowReload && t.url && !t.url.startsWith('about:')) { wc.reload(); reloaded = true; }
  }
  if (changed) sendState();
  return reloaded;
}
ipcMain.on('win:pre-adapt', (e, id, b, opts = {}) => {
  if (htmlFsId && !wins.has(htmlFsId)) htmlFsId = null;
  if (htmlFsId || !b) return;
  const t = wins.get(id);
  if (!t || t._closed || t._closing || !t.view || !t.view.webContents || t.view.webContents.isDestroyed()) return;
  const nb = { x: Math.round(b.x), y: Math.round(b.y), width: Math.max(0, Math.round(b.width)), height: Math.max(0, Math.round(b.height)) };
  if (nb.width < 120 || nb.height < 80) return;
  const ob = t.bounds;
  const widthChanged = !ob || ob.width !== nb.width;
  const pref = getSitePref(t.siteKey);
  if (widthChanged) applyInstantFit(t, nb.width);
  if (!ob || ob.x !== nb.x || ob.y !== nb.y || ob.width !== nb.width || ob.height !== nb.height) {
    t.view.setBounds(nb);
    t.bounds = nb;
  }
  let reloaded = false;
  if (pref.browseMode === 'auto' && opts.allowReload !== false) {
    clearTimeout(t.autoModeTimer);
    reloaded = !!syncAutoBrowseMode(t, nb.width, true);
  }
  if (pref.autoFit && !reloaded) {
    clearTimeout(t.fitTimer);
    t.fitTimer = setTimeout(() => applyAutoFit(t), opts.immediate ? 60 : 140);
  }
  t.preAdaptedW = nb.width;
  t.preAdaptedAt = Date.now();
});
ipcMain.on('win:bounds', (e, id, b) => {
  if (htmlFsId && !wins.has(htmlFsId)) htmlFsId = null;
  if (htmlFsId) return; // 视频全屏播放期间由主进程独占全屏 bounds，不被渲染层覆盖
  const t = wins.get(id);
  if (!t || t._closed || t._closing || !t.view || !t.view.webContents || t.view.webContents.isDestroyed()) return;
  if (!b || viewsHidden) {
    if (t.visible) {
      t.view.setVisible(false);
      t.visible = false;
      if (!t.audible && !t.aiManaged) {
        try { t.view.webContents.setBackgroundThrottling(true); } catch {}
      }
    }
    return;
  }
  const nb = { x: Math.round(b.x), y: Math.round(b.y), width: Math.max(0, Math.round(b.width)), height: Math.max(0, Math.round(b.height)) };
  const ob = t.bounds;
  const widthChanged = !ob || ob.width !== nb.width;
  const recentlyPreAdapted = !!(t.preAdaptedAt && (Date.now() - t.preAdaptedAt < 650) && Math.abs((t.preAdaptedW || 0) - nb.width) <= 4);
  if (widthChanged) {
    applyInstantFit(t, nb.width);
  }
  const wasHidden = !t.visible;
  if (wasHidden) {
    t.view.setVisible(true);
    t.visible = true;
    try { t.view.webContents.setBackgroundThrottling(false); } catch {}
  }
  if (wasHidden || !ob || ob.x !== nb.x || ob.y !== nb.y || ob.width !== nb.width || ob.height !== nb.height) {
    t.view.setBounds(nb);
    t.bounds = nb;
  }
  if (widthChanged && !recentlyPreAdapted && nb.width > 0 && getSitePref(t.siteKey).browseMode === 'auto') {
    clearTimeout(t.autoModeTimer);
    t.autoModeTimer = setTimeout(() => syncAutoBrowseMode(t, nb.width, true), 220);
  }
  if (widthChanged && !recentlyPreAdapted && getSitePref(t.siteKey).autoFit) {
    clearTimeout(t.fitTimer);
    t.fitTimer = setTimeout(() => applyAutoFit(t), 380);
  }
});
ipcMain.on('views:hidden', (e, hidden) => {
  viewsHidden = !!hidden;
  if (viewsHidden) for (const t of wins.values()) { if (t.visible) { t.view.setVisible(false); t.visible = false; } }
  else sendMain('relayout');
});
ipcMain.on('win:navigate', (e, id, text) => {
  const t = wins.get(id); if (!t || !t.view?.webContents || t.view.webContents.isDestroyed()) return;
  t._allowCrossNavUntil = Date.now() + 2500;
  const u = normalizeInput(text);
  const k = siteKeyOf(u);
  if (k) t.siteKey = k;
  t.view.webContents.loadURL(u).catch(() => {});
});
ipcMain.on('win:back', (e, id) => {
  const t = wins.get(id); if (!t || !t.view?.webContents || t.view.webContents.isDestroyed()) return;
  t._allowCrossNavUntil = Date.now() + 2500;
  t.view.webContents.navigationHistory.goBack();
});
ipcMain.on('win:fwd', (e, id) => {
  const t = wins.get(id); if (!t || !t.view?.webContents || t.view.webContents.isDestroyed()) return;
  t._allowCrossNavUntil = Date.now() + 2500;
  t.view.webContents.navigationHistory.goForward();
});
ipcMain.on('win:reload', (e, id) => { const wc = wins.get(id)?.view?.webContents; if (wc && !wc.isDestroyed()) wc.reload(); });
ipcMain.on('win:stop', (e, id) => { const wc = wins.get(id)?.view?.webContents; if (wc && !wc.isDestroyed()) wc.stop(); });
ipcMain.on('win:mute', (e, id, muted) => {
  const t = wins.get(id); if (!t || !t.view?.webContents || t.view.webContents.isDestroyed()) return;
  t.muted = muted !== undefined ? !!muted : !t.muted;
  t.view.webContents.setAudioMuted(t.muted);
  sendState();
});
ipcMain.on('win:zoom', (e, id, d, abs) => setZoom(id, d, d === 0 && abs === undefined, abs));
ipcMain.handle('site:pref:set', (e, id, patch) => {
  const t = wins.get(id);
  const key = (t && t.siteKey) || siteKeyOf(t?.url);
  if (!key) return null;
  const next = patchSitePref(key, patch);
  if (t && t.view?.webContents && !t.view.webContents.isDestroyed()) {
    if (patch.muted !== undefined) { t.muted = !!next.muted; t.view.webContents.setAudioMuted(t.muted); }
    if (patch.zoom !== undefined) { t.zoom = next.zoom; t.effectiveZoom = next.zoom; t.view.webContents.setZoomFactor(t.zoom); }
    if (patch.autoFit !== undefined) applyAutoFit(t);
    if (patch.extensions) applySiteExtensions(t);
    if (patch.proxyMode !== undefined) {
      applyProxyRules().then(() => {
        if (t.view && !t.view.webContents.isDestroyed()) t.view.webContents.reload();
      });
    }
    if (patch.incognito !== undefined) {
      const wantIncog = !!next.incognito;
      if (wantIncog !== !!t.incognito) {
        const curUrl = t.url || 'about:blank';
        const oldBounds = t.bounds, wasVisible = t.visible, oldView = t.view, oldKey = t.siteKey;
        if (oldView?.webContents) winsByWcId.delete(oldView.webContents.id);
        try { win.contentView.removeChildView(oldView); oldView.webContents.destroy(); } catch {}
        createWin(curUrl, oldKey, id);
        const nt = wins.get(id);
        if (nt && oldBounds) {
          nt.bounds = oldBounds;
          nt.view.setBounds(oldBounds);
          nt.visible = wasVisible;
          if (wasVisible && !viewsHidden) nt.view.setVisible(true);
        }
        if (popOpenState && popView && win && !win.isDestroyed()) {
          try { win.contentView.addChildView(popView); popView.setVisible(true); } catch {}
        }
        sendState();
        return next;
      }
    }
    if (patch.browseMode !== undefined) {
      const wc = t.view.webContents;
      if (next.browseMode === 'reader') {
        applyReaderMode(t, true);
      } else if (next.browseMode === 'auto') {
        syncAutoBrowseMode(t, t.bounds?.width || 1160, true);
      } else {
        applyReaderMode(t, false);
        const wantUA = next.browseMode === 'mobile' ? MOBILE_UA : DESKTOP_UA;
        if (wantUA && wc.getUserAgent() !== wantUA) {
          t.naturalContentW = 0;
          const baseZoom = Math.min(2.5, Math.max(0.5, Number(next.zoom) || 1));
          t.effectiveZoom = baseZoom;
          try { wc.setZoomFactor(baseZoom); } catch {}
          wc.setUserAgent(wantUA);
          wc.reload();
        }
      }
    }
    sendState();
  }
  return next;
});
ipcMain.handle('win:action', async (e, id, act) => {
  const t = wins.get(id);
  if (!t || t.view.webContents.isDestroyed()) return { ok: false };
  const wc = t.view.webContents;
  const safeName = (t.title || 'page').replace(/[\\/:*?"<>|]/g, '_').slice(0, 60);
  if (act === 'print') {
    wc.print({ silent: false, printBackground: true });
    return { ok: true };
  }
  if (act === 'pdf') {
    const r = await dialog.showSaveDialog(win, { title: '另存为 PDF', defaultPath: safeName + '.pdf', filters: [{ name: 'PDF', extensions: ['pdf'] }] });
    if (r.canceled || !r.filePath) return { ok: false };
    try {
      const pdf = await wc.printToPDF({ printBackground: true, pageSize: 'A4' });
      fs.writeFileSync(r.filePath, pdf);
      shell.showItemInFolder(r.filePath);
      return { ok: true, msg: 'PDF 已保存' };
    } catch (err) { return { ok: false, error: err.message }; }
  }
  if (act === 'html') {
    const r = await dialog.showSaveDialog(win, { title: '保存 HTML 网页', defaultPath: safeName + '.html', filters: [{ name: 'HTML', extensions: ['html'] }] });
    if (r.canceled || !r.filePath) return { ok: false };
    try {
      await wc.savePage(r.filePath, 'HTMLComplete');
      shell.showItemInFolder(r.filePath);
      return { ok: true, msg: '网页已保存' };
    } catch (err) { return { ok: false, error: err.message }; }
  }
  if (act === 'share') {
    try {
      if (process.platform === 'darwin' && ShareMenu) {
        new ShareMenu({ urls: [t.url], texts: [t.title || t.url] }).popup({ window: win });
        return { ok: true };
      }
    } catch {}
    clipboard.writeText(t.url || '');
    return { ok: true, msg: '链接已复制' };
  }
  if (act === 'cast') {
    const hit = await wc.executeJavaScript(`(() => {
      const v = document.querySelector('video');
      if (v && v.webkitShowPlaybackTargetPicker) { v.webkitShowPlaybackTargetPicker(); return 'airplay'; }
      if (v && document.pictureInPictureEnabled) { v.requestPictureInPicture().catch(()=>{}); return 'pip'; }
      return 'none';
    })()`).catch(() => 'none');
    return { ok: true, msg: hit === 'airplay' ? '已打开隔空播放选择' : hit === 'pip' ? '已开启画中画（可在 macOS 控制中心投屏）' : '请在 macOS 顶部控制中心选择「屏幕镜像」投屏' };
  }
  return { ok: false };
});
ipcMain.handle('site:pref:reset', (e, id) => {
  const t = wins.get(id);
  const key = (t && t.siteKey) || siteKeyOf(t?.url);
  if (key && store.sitePrefs) { delete store.sitePrefs[key]; saveStore(); }
  if (t) {
    t.zoom = 1; t.effectiveZoom = 1; t.muted = false;
    t.view.webContents.setAudioMuted(false);
    t.view.webContents.setZoomFactor(1);
    applySiteExtensions(t);
    applyAutoFit(t);
    sendState();
  }
  return getSitePref(key);
});
ipcMain.on('win:devtools', (e, id) => {
  const wc = wins.get(id)?.view?.webContents;
  if (wc && !wc.isDestroyed()) wc.isDevToolsOpened() ? wc.closeDevTools() : wc.openDevTools({ mode: 'detach' });
});
function resolveExtDisplayName(x) {
  const raw = String(x?.name || x?.manifest?.name || '').trim();
  const m = raw.match(/^__MSG_(.+)__$/);
  if (!m || !x?.path) return raw || path.basename(x?.path || '扩展');
  const key = m[1];
  const defLoc = x?.manifest?.default_locale || 'en';
  const locales = ['zh_CN', 'zh-CN', 'zh', defLoc, 'en', 'en_US'];
  for (const loc of locales) {
    if (!loc) continue;
    const f = path.join(x.path, '_locales', loc, 'messages.json');
    if (!fs.existsSync(f)) continue;
    try {
      const dict = JSON.parse(fs.readFileSync(f, 'utf8'));
      const hit = dict[key] || dict[Object.keys(dict).find(k => k.toLowerCase() === key.toLowerCase())];
      if (hit?.message) return String(hit.message).trim();
    } catch {}
  }
  return raw;
}
function resolveExtIconDataUrl(x) {
  if (!x?.path) return '';
  const m = x.manifest || {};
  const pick = (obj) => {
    if (!obj) return '';
    if (typeof obj === 'string') return obj;
    const keys = Object.keys(obj).map(Number).filter(n => !isNaN(n)).sort((a, b) => Math.abs(a - 32) - Math.abs(b - 32));
    return keys.length ? obj[String(keys[0])] : Object.values(obj)[0] || '';
  };
  const rel = pick(m.action?.default_icon) || pick(m.browser_action?.default_icon) || pick(m.icons);
  if (!rel) return '';
  const full = path.join(x.path, String(rel).replace(/^\/+/, ''));
  if (!fs.existsSync(full)) return '';
  try {
    const ext = path.extname(full).toLowerCase();
    const mime = ext === '.svg' ? 'image/svg+xml' : ext === '.jpg' || ext === '.jpeg' ? 'image/jpeg' : ext === '.webp' ? 'image/webp' : 'image/png';
    return `data:${mime};base64,${fs.readFileSync(full).toString('base64')}`;
  } catch { return ''; }
}
function getEffectivePinnedExts(siteKey) {
  const sitePins = siteKey && store?.sitePrefs?.[siteKey]?.pinnedExtensions;
  if (Array.isArray(sitePins)) return sitePins;
  if (store?.settings?.extPinGlobalDefault !== false) return Array.isArray(store?.pinnedExtensions) ? store.pinnedExtensions : [];
  return [];
}
ipcMain.handle('ext:list', async (e, siteKey) => {
  const ses = session.fromPartition(PARTITION);
  DESKTOP_UA = ses.getUserAgent().replace(/\s*Electron\/[^\s]+/g, '').replace(/\s*(?:perch|cayo)-browser\/[^\s]+/gi, '').replace(/\s*panvo\/[^\s]+/gi, '');
  ses.setUserAgent(DESKTOP_UA, getAcceptLanguages());
  const extApi = ses.extensions || ses;
  if (extApi && extApi.getAllExtensions && extApi.loadExtension) {
    const loadedPaths = new Set(extApi.getAllExtensions().map(x => path.resolve(x.path || '')));
    for (const rawDir of store.chromeExtensions || []) {
      const dir = findManifestDir(rawDir) || rawDir;
      if (dir && fs.existsSync(dir) && !loadedPaths.has(path.resolve(dir))) {
        try { await extApi.loadExtension(dir, { allowFileAccess: true }); loadedPaths.add(path.resolve(dir)); } catch {}
      }
    }
  }
  const pinnedSet = new Set(getEffectivePinnedExts(siteKey));
  const globalSet = new Set(store.pinnedExtensions || []);
  const loaded = extApi && extApi.getAllExtensions ? extApi.getAllExtensions().map(x => {
    const m = x.manifest || {};
    const rawPopup = m.action?.default_popup || m.browser_action?.default_popup || m.page_action?.default_popup || '';
    const rawOpts = m.options_ui?.page || m.options_page || '';
    const toUrl = p => p ? `chrome-extension://${x.id}/${String(p).replace(/^\/+/, '')}` : '';
    return {
      id: x.id,
      name: resolveExtDisplayName(x),
      version: x.version,
      path: x.path,
      icon: resolveExtIconDataUrl(x),
      pinned: pinnedSet.has(x.id),
      globalPinned: globalSet.has(x.id),
      popupUrl: toUrl(rawPopup),
      optionsUrl: toUrl(rawOpts),
    };
  }) : [];
  return loaded;
});
ipcMain.handle('ext:toggle-pin', (e, extId, siteKey) => {
  if (!extId) return { ok: false, pinned: false };
  if (siteKey) {
    const cur = getEffectivePinnedExts(siteKey).slice();
    const idx = cur.indexOf(extId);
    let pinned = false;
    if (idx >= 0) { cur.splice(idx, 1); pinned = false; }
    else { cur.push(extId); pinned = true; }
    patchSitePref(siteKey, { pinnedExtensions: cur });
    return { ok: true, pinned, siteKey, pinnedExtensions: cur };
  }
  store.pinnedExtensions = Array.isArray(store.pinnedExtensions) ? store.pinnedExtensions : [];
  const idx = store.pinnedExtensions.indexOf(extId);
  let pinned = false;
  if (idx >= 0) { store.pinnedExtensions.splice(idx, 1); pinned = false; }
  else { store.pinnedExtensions.push(extId); pinned = true; }
  saveStore();
  return { ok: true, pinned, pinnedExtensions: store.pinnedExtensions };
});
ipcMain.handle('ext:set-site-pins', (e, siteKey, extIds) => {
  if (!siteKey) return { ok: false };
  store.sitePrefs = store.sitePrefs || {};
  if (extIds === null) {
    if (store.sitePrefs[siteKey]) {
      delete store.sitePrefs[siteKey].pinnedExtensions;
      saveStore();
    }
    return { ok: true, pinnedExtensions: null };
  }
  const list = Array.isArray(extIds) ? [...new Set(extIds.filter(Boolean))] : [];
  patchSitePref(siteKey, { pinnedExtensions: list });
  return { ok: true, pinnedExtensions: list };
});
ipcMain.handle('ext:open-popup', async (e, opts = {}) => {
  const ok = openExtPopupView(opts || {});
  return { ok, nativePopup: ok };
});
ipcMain.on('ext:close-popup', () => closeExtPopupView());
ipcMain.handle('ext:load-dir', async () => {
  const r = await dialog.showOpenDialog(win, { title: '选择解压后的 Chrome 扩展目录（含 manifest.json）', properties: ['openDirectory'] });
  if (r.canceled || !r.filePaths[0]) return { ok: false };
  const dir = findManifestDir(r.filePaths[0]) || r.filePaths[0];
  try {
    const ses = session.fromPartition(PARTITION);
    DESKTOP_UA = ses.getUserAgent().replace(/\s*Electron\/[^\s]+/g, '').replace(/\s*(?:perch|cayo)-browser\/[^\s]+/gi, '').replace(/\s*panvo\/[^\s]+/gi, '');
    ses.setUserAgent(DESKTOP_UA, getAcceptLanguages());
    const extApi = ses.extensions || ses;
    if (!extApi || !extApi.loadExtension) return { ok: false, error: '当前内核不支持扩展加载' };
    const ext = await extApi.loadExtension(dir, { allowFileAccess: true });
    if (!store.chromeExtensions.includes(dir)) { store.chromeExtensions.push(dir); saveStore(); }
    refreshNetAdBlockSessions();
    return { ok: true, name: resolveExtDisplayName(ext), id: ext.id };
  } catch (err) {
    return { ok: false, error: err.message || '加载失败' };
  }
});
ipcMain.handle('ext:remove', async (e, id, extPath) => {
  try {
    const ses = session.fromPartition(PARTITION);
    const extApi = ses.extensions || ses;
    if (extApi && extApi.removeExtension && id) extApi.removeExtension(id);
    if (extPath) store.chromeExtensions = (store.chromeExtensions || []).filter(p => p !== extPath);
    if (id) {
      store.pinnedExtensions = (store.pinnedExtensions || []).filter(x => x !== id);
      for (const pref of Object.values(store.sitePrefs || {})) {
        if (Array.isArray(pref?.pinnedExtensions)) {
          pref.pinnedExtensions = pref.pinnedExtensions.filter(x => x !== id);
        }
      }
      if (extPopupMeta && extPopupMeta.extId === id) closeExtPopupView();
    }
    saveStore();
    refreshNetAdBlockSessions();
    return { ok: true, pinnedExtensions: store.pinnedExtensions };
  } catch (err) {
    return { ok: false, error: err.message || '移除失败' };
  }
});
const OPEN_EXTENSIONS_CATALOG = [
  { id: 'ubol', name: 'uBlock Origin Lite', repo: 'uBlockOrigin/uBOL-home', tag: '广告拦截', icon: 'shield', color: '#e11d48', desc: '轻量级 MV3 开源广告与追踪器拦截器，低内存高性能', assetRe: 'chromium.*\\.zip$', home: 'https://github.com/uBlockOrigin/uBOL-home' },
  { id: 'darkreader', name: 'Dark Reader', repo: 'darkreader/darkreader', tag: '深色护眼', icon: 'moon', color: '#6366f1', desc: '为任意网站实时生成舒适的暗黑护眼阅读主题', assetRe: 'darkreader-chrome\\.zip$', home: 'https://github.com/darkreader/darkreader' },
  { id: 'violentmonkey', name: 'Violentmonkey（暴力猴）', repo: 'violentmonkey/violentmonkey', tag: '用户脚本', icon: 'code-2', color: '#8b5cf6', desc: '开源用户脚本管理器，兼容 GreasyFork 海量增强脚本', assetRe: 'violentmonkey-webext-.*\\.zip$', home: 'https://github.com/violentmonkey/violentmonkey' },
  { id: 'singlefile', name: 'SingleFile', repo: 'gildas-lormeau/SingleFile', tag: '离线保存', icon: 'file-down', color: '#0ea5e9', desc: '一键将完整网页（含图片样式）保存为单个离线 HTML 文件', assetRe: '(chrome|chromium|singlefile).*\\.zip$', home: 'https://github.com/gildas-lormeau/SingleFile' },
  { id: 'privacybadger', name: 'Privacy Badger', repo: 'EFForg/privacybadger', tag: '隐私保护', icon: 'lock', color: '#f59e0b', desc: 'EFF 出品智能反追踪插件，自动识别并拦截隐形跟踪器', assetRe: 'chrome.*\\.zip$', home: 'https://github.com/EFForg/privacybadger' },
  { id: 'bitwarden', name: 'Bitwarden 密码库', repo: 'bitwarden/clients', tag: '密码管理', icon: 'shield', color: '#2563eb', desc: '知名开源跨平台密码管理器，端到端加密自动填充', assetRe: 'dist-chrome-.*\\.zip$', home: 'https://github.com/bitwarden/clients' },
  { id: 'vimium', name: 'Vimium', repo: 'philc/vimium', tag: '键盘效率', icon: 'sliders-horizontal', color: '#10b981', desc: '黑客级全键盘快捷键浏览网页，双手不离键盘', assetRe: 'vimium.*\\.zip$', home: 'https://github.com/philc/vimium' },
  { id: 'vuedevtools', name: 'Vue.js DevTools', repo: 'vuejs/devtools', tag: '开发调试', icon: 'code-2', color: '#16a34a', desc: 'Vue 官方开源开发者工具，实时检查组件树与状态', assetRe: 'chrome.*\\.zip$', home: 'https://github.com/vuejs/devtools' },
];
function findManifestDir(rootDir, depth = 3) {
  if (!fs.existsSync(rootDir)) return '';
  if (fs.existsSync(path.join(rootDir, 'manifest.json'))) return rootDir;
  if (depth <= 0) return '';
  try {
    for (const ent of fs.readdirSync(rootDir, { withFileTypes: true })) {
      if (ent.isDirectory() && !ent.name.startsWith('__MACOSX') && !ent.name.startsWith('.')) {
        const hit = findManifestDir(path.join(rootDir, ent.name), depth - 1);
        if (hit) return hit;
      }
    }
  } catch {}
  return '';
}
function unzipArchive(zipPath, destDir) {
  return new Promise((resolve, reject) => {
    execFile('/usr/bin/unzip', ['-Z1', zipPath], { timeout: 15000, maxBuffer: 8 * 1024 * 1024 }, (listErr, stdout) => {
      if (listErr || !stdout) return reject(new Error('无法校验压缩包内容'));
      const entries = String(stdout).split(/\r?\n/).filter(Boolean);
      for (const entry of entries) {
        if (entry.startsWith('/') || entry.startsWith('\\') || /(^|[\/\\])\.\.([\/\\]|$)/.test(entry)) {
          return reject(new Error('压缩包包含不安全路径: ' + entry.slice(0, 80)));
        }
      }
      fs.rmSync(destDir, { recursive: true, force: true });
      fs.mkdirSync(destDir, { recursive: true });
      execFile('/usr/bin/ditto', ['-xk', zipPath, destDir], { timeout: 30000 }, err => {
        if (!err) return resolve();
        execFile('/usr/bin/unzip', ['-o', '-q', zipPath, '-d', destDir], { timeout: 30000 }, err2 => {
          if (!err2) resolve(); else reject(err2);
        });
      });
    });
  });
}
const EXT_CACHE_FILE = () => path.join(app.getPath('userData'), 'ext-catalog-cache.json');
function readExtCache() {
  try {
    const raw = JSON.parse(fs.readFileSync(EXT_CACHE_FILE(), 'utf8'));
    if (raw && Array.isArray(raw.items)) return raw;
  } catch {}
  return { updatedAt: 0, items: [] };
}
function inferExtTag(topics, desc) {
  const s = ((topics || []).join(' ') + ' ' + (desc || '')).toLowerCase();
  if (/adblock|privacy|track|cookie|security/.test(s)) return '隐私与拦截';
  if (/dark|theme|reader|font|style/.test(s)) return '外观与阅读';
  if (/dev|react|vue|json|debug|github|code/.test(s)) return '开发调试';
  if (/video|youtube|music|media|audio/.test(s)) return '影音增强';
  if (/translate|dict|ai|gpt|llm|chat/.test(s)) return 'AI 与翻译';
  if (/tab|bookmark|vim|keyboard|note|save|download/.test(s)) return '效率工具';
  if (/password|vault|auth|2fa/.test(s)) return '密码安全';
  return '开源扩展';
}
const EXT_PALETTE = ['#0ea5e9', '#6366f1', '#10b981', '#f59e0b', '#ec4899', '#8b5cf6', '#14b8a6', '#3b82f6'];
async function syncUpstreamExtCatalog(force = false) {
  const cached = readExtCache();
  if (!force && cached.items.length >= 20 && Date.now() - (cached.updatedAt || 0) < 24 * 3600e3) {
    return { ok: true, cached: true, updatedAt: cached.updatedAt, count: cached.items.length };
  }
  try {
    const ses = session.fromPartition(PARTITION);
    const url = 'https://api.github.com/search/repositories?q=topic:chrome-extension+stars:>600+archived:false&sort=stars&order=desc&per_page=100';
    const res = await net.fetch(url, {
      session: ses,
      headers: { 'Accept': 'application/vnd.github+json', 'User-Agent': 'Panvo/1.0' },
    });
    if (!res.ok) throw new Error(`GitHub API HTTP ${res.status}`);
    const data = await res.json();
    const seen = new Set(OPEN_EXTENSIONS_CATALOG.map(x => x.repo.toLowerCase()));
    const items = [];
    for (const r of (data.items || [])) {
      const repo = String(r.full_name || '');
      if (!repo || seen.has(repo.toLowerCase())) continue;
      seen.add(repo.toLowerCase());
      const slug = repo.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 42);
      const tag = inferExtTag(r.topics, r.description);
      items.push({
        id: 'gh-' + slug,
        name: r.name || repo.split('/')[1],
        repo,
        tag,
        icon: tag === '隐私与拦截' ? 'shield' : tag === '开发调试' ? 'code-2' : tag === '外观与阅读' ? 'moon' : 'puzzle',
        color: EXT_PALETTE[items.length % EXT_PALETTE.length],
        desc: String(r.description || 'GitHub 开源 Chromium 浏览器扩展').slice(0, 120),
        stars: Number(r.stargazers_count) || 0,
        assetRe: '(chrome|chromium|mv3|webext).*\\.zip$',
        home: r.html_url || ('https://github.com/' + repo),
        upstream: true,
      });
    }
    const payload = { updatedAt: Date.now(), items };
    fs.writeFileSync(EXT_CACHE_FILE(), JSON.stringify(payload));
    return { ok: true, updatedAt: payload.updatedAt, count: items.length };
  } catch (err) {
    return { ok: false, error: err?.message || '上游拉取失败', count: cached.items.length };
  }
}
function getMergedExtCatalog() {
  const cached = readExtCache();
  return [...OPEN_EXTENSIONS_CATALOG, ...(cached.items || [])];
}
ipcMain.handle('ext:catalog', () => {
  const ses = session.fromPartition(PARTITION);
  const extApi = ses.extensions || ses;
  const loaded = extApi && extApi.getAllExtensions ? extApi.getAllExtensions() : [];
  const extRoot = path.join(app.getPath('userData'), 'extensions');
  const cached = readExtCache();
  const merged = getMergedExtCatalog();
  if (!cached.items.length || Date.now() - (cached.updatedAt || 0) >= 24 * 3600e3) {
    syncUpstreamExtCatalog(false).catch(() => {});
  }
  return merged.map(item => {
    const dirPrefix = path.join(extRoot, item.id);
    const hit = loaded.find(x => (x.path && x.path.startsWith(dirPrefix)) || (x.name && x.name.toLowerCase().includes(item.name.split('（')[0].toLowerCase())));
    return { ...item, installed: !!hit, loadedId: hit?.id || '', loadedPath: hit?.path || '', version: hit?.version || '' };
  });
});
ipcMain.handle('ext:sync-upstream', () => syncUpstreamExtCatalog(true));
ipcMain.handle('ext:install-github', async (e, catId) => {
  const item = getMergedExtCatalog().find(x => x.id === catId);
  if (!item) return { ok: false, error: '未找到该插件配置' };
  try {
    const ses = session.fromPartition(PARTITION);
    const apiRes = await net.fetch(`https://api.github.com/repos/${item.repo}/releases/latest`, {
      session: ses,
      headers: { 'Accept': 'application/vnd.github+json', 'User-Agent': 'Panvo/1.0' },
    });
    if (!apiRes.ok) throw new Error(`GitHub API HTTP ${apiRes.status}`);
    const rel = await apiRes.json();
    const assets = Array.isArray(rel.assets) ? rel.assets : [];
    const re = new RegExp(item.assetRe, 'i');
    let asset = assets.find(a => re.test(a.name || ''));
    if (!asset) asset = assets.find(a => /chrome|chromium/i.test(a.name || '') && /\.(zip|crx)$/i.test(a.name || ''));
    if (!asset) asset = assets.find(a => /\.(zip|crx)$/i.test(a.name || '') && !/firefox|safari|edge|source/i.test(a.name || ''));
    if (!asset || !asset.browser_download_url) {
      return { ok: false, needManual: true, url: rel.html_url || `${item.home}/releases`, error: '该版本未提供直接的 Chrome 安装包，已可前往 GitHub Releases 手动下载' };
    }
    const dlRes = await net.fetch(asset.browser_download_url, { session: ses, headers: { 'User-Agent': 'Panvo/1.0' } });
    if (!dlRes.ok) throw new Error(`下载失败 HTTP ${dlRes.status}`);
    const rawBuf = Buffer.from(await dlRes.arrayBuffer());
    const extRoot = path.join(app.getPath('userData'), 'extensions');
    fs.mkdirSync(extRoot, { recursive: true });
    const rawPath = path.join(extRoot, item.id + '.pkg');
    const zipPath = path.join(extRoot, item.id + '.zip');
    const destDir = path.join(extRoot, item.id);
    fs.writeFileSync(rawPath, rawBuf);
    try {
      const zipBuf = extractZipBufferFromPackage(rawPath);
      fs.writeFileSync(zipPath, zipBuf);
      await unzipArchive(zipPath, destDir);
    } finally {
      try { fs.unlinkSync(rawPath); } catch {}
      try { fs.unlinkSync(zipPath); } catch {}
    }
    const manifestDir = findManifestDir(destDir);
    if (!manifestDir) throw new Error('压缩包中未找到 manifest.json');
    const extApi = ses.extensions || ses;
    const ext = await extApi.loadExtension(manifestDir, { allowFileAccess: true });
    if (!store.chromeExtensions.includes(manifestDir)) { store.chromeExtensions.push(manifestDir); saveStore(); }
    refreshNetAdBlockSessions();
    return { ok: true, id: ext.id, name: ext.name || item.name, version: ext.version || rel.tag_name || '', path: manifestDir };
  } catch (err) {
    return { ok: false, error: err?.message || '安装失败（请检查网络或代理设置）', url: `${item.home}/releases` };
  }
});
function extractZipBufferFromPackage(filePath) {
  const buf = fs.readFileSync(filePath);
  if (buf.length >= 16 && buf.slice(0, 4).toString('ascii') === 'Cr24') {
    const ver = buf.readUInt32LE(4);
    let offset = -1;
    if (ver === 2) {
      const pubLen = buf.readUInt32LE(8);
      const sigLen = buf.readUInt32LE(12);
      offset = 16 + pubLen + sigLen;
    } else if (ver === 3) {
      const headerLen = buf.readUInt32LE(8);
      offset = 12 + headerLen;
    }
    if (offset > 0 && offset < buf.length && buf[offset] === 0x50 && buf[offset + 1] === 0x4b) {
      return buf.subarray(offset);
    }
    const pk = buf.indexOf(Buffer.from([0x50, 0x4b, 0x03, 0x04]));
    if (pk >= 0) return buf.subarray(pk);
    throw new Error('无效的 CRX 扩展包格式');
  }
  return buf;
}
ipcMain.handle('ext:install-zip', async () => {
  const r = await dialog.showOpenDialog(win, {
    title: '选择 Chrome 扩展安装包（.zip / .crx）',
    properties: ['openFile'],
    filters: [{ name: 'Chrome 扩展包 (.zip, .crx)', extensions: ['zip', 'crx'] }],
  });
  if (r.canceled || !r.filePaths[0]) return { ok: false, canceled: true };
  try {
    const srcPath = r.filePaths[0];
    const stem = path.basename(srcPath, path.extname(srcPath)).replace(/[^a-zA-Z0-9_-]/g, '_') + '_' + Date.now().toString(36);
    const extRoot = path.join(app.getPath('userData'), 'extensions');
    fs.mkdirSync(extRoot, { recursive: true });
    const destDir = path.join(extRoot, stem);
    const tmpZip = path.join(extRoot, stem + '.zip');
    const zipBuf = extractZipBufferFromPackage(srcPath);
    fs.writeFileSync(tmpZip, zipBuf);
    try {
      await unzipArchive(tmpZip, destDir);
    } finally {
      try { fs.unlinkSync(tmpZip); } catch {}
    }
    const manifestDir = findManifestDir(destDir);
    if (!manifestDir) throw new Error('扩展包中未找到 manifest.json');
    const ses = session.fromPartition(PARTITION);
    const extApi = ses.extensions || ses;
    const ext = await extApi.loadExtension(manifestDir, { allowFileAccess: true });
    if (!store.chromeExtensions.includes(manifestDir)) { store.chromeExtensions.push(manifestDir); saveStore(); }
    refreshNetAdBlockSessions();
    return { ok: true, id: ext.id, name: ext.name, version: ext.version || '' };
  } catch (err) {
    return { ok: false, error: err?.message || '解压或加载失败' };
  }
});
ipcMain.on('find', (e, id, text, opts) => { const wc = wins.get(id)?.view.webContents; if (!wc) return; if (!text) wc.stopFindInPage('clearSelection'); else wc.findInPage(text, opts || {}); });
ipcMain.on('copy-text', (e, t) => clipboard.writeText(String(t || '')));
let switcherView = null, switcherReady = false, switcherVisible = false, lastSwSig = '', lastSwBoundsKey = '';
const swIconDataCache = new Map();
function fileUrlToDataUrl(raw) {
  if (!raw || !String(raw).startsWith('file://')) return raw || '';
  if (swIconDataCache.has(raw)) return swIconDataCache.get(raw);
  try {
    const fp = decodeURIComponent(new URL(raw).pathname);
    if (!fs.existsSync(fp)) return '';
    const buf = fs.readFileSync(fp);
    const ext = path.extname(fp).toLowerCase();
    const mime = ext === '.svg' ? 'image/svg+xml' : ext === '.ico' ? 'image/x-icon' : ext === '.webp' ? 'image/webp' : ext === '.jpg' || ext === '.jpeg' ? 'image/jpeg' : 'image/png';
    const durl = `data:${mime};base64,${buf.toString('base64')}`;
    if (swIconDataCache.size >= 100) swIconDataCache.delete(swIconDataCache.keys().next().value);
    swIconDataCache.set(raw, durl);
    return durl;
  } catch { return ''; }
}
function ensureSwitcherView() {
  if (switcherView) return switcherView;
  switcherView = new WebContentsView({ webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true, backgroundThrottling: false } });
  switcherView.setBackgroundColor('#00000000');
  if (switcherView.setBorderRadius) switcherView.setBorderRadius(22);
  win.contentView.addChildView(switcherView);
  switcherView.setVisible(false);
  switcherView.webContents.on('before-input-event', (e, input) => {
    if (input.type === 'keyUp' && (input.key === 'Alt' || input.key === 'Meta' || input.key === 'Control')) {
      win?.webContents?.send('menu-action', 'switch-win-commit');
    }
  });
  switcherView.webContents.on('will-navigate', (e, url) => {
    e.preventDefault();
    if (url.startsWith('panvo-sw://pick?idx=')) {
      const idx = parseInt(url.slice('panvo-sw://pick?idx='.length), 10);
      if (!Number.isNaN(idx)) win?.webContents?.send('menu-action', 'switch-win-pick-' + idx);
    }
  });
  const html = `<!doctype html><html><head><meta charset="utf-8"><style>
    *{box-sizing:border-box;margin:0;font-family:-apple-system,"SF Pro Display","PingFang SC",sans-serif;user-select:none}
    html,body{width:100%;height:100%;overflow:hidden;background:transparent}
    #box{width:100%;height:100%;padding:12px 14px;border-radius:22px;display:flex;align-items:center;justify-content:safe center;gap:10px;
      overflow-x:auto;overflow-y:hidden;scrollbar-width:none;
      background:linear-gradient(180deg,rgba(255,255,255,.94),rgba(240,244,252,.9));
      border:1px solid rgba(0,0,0,.1);box-shadow:inset 0 1px 0 #fff}
    #box::-webkit-scrollbar{display:none}
    body.dark #box{background:linear-gradient(180deg,rgba(42,45,56,.94),rgba(24,26,34,.92));
      border-color:rgba(255,255,255,.16);box-shadow:inset 0 1px 0 rgba(255,255,255,.14)}
    .it{width:92px;flex:none;display:flex;flex-direction:column;align-items:center;gap:6px;padding:9px 6px 7px;border-radius:15px;
      text-decoration:none;border:2px solid transparent;cursor:pointer;transition:background .06s,border-color .06s}
    .it.on{background:rgba(0,122,255,.15);border-color:#007aff}
    body.dark .it.on{background:rgba(10,132,255,.26);border-color:#3898ff}
    .ic{width:50px;height:50px;border-radius:13px;overflow:hidden;display:flex;align-items:center;justify-content:center;
      font-size:21px;font-weight:700;color:#fff;box-shadow:0 4px 12px rgba(0,0,0,.16);position:relative;flex:none}
    .ic svg{width:100%;height:100%;display:block}
    .ic img{width:100%;height:100%;object-fit:contain;background:#fff;padding:5px}
    .ic img.cov{object-fit:cover;padding:0;background:transparent}
    .t{width:100%;text-align:center;font-size:12px;font-weight:500;color:#1d1d1f;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
    body.dark .t{color:#f5f5f7}
    .it.on .t{font-weight:700;color:#007aff}
    body.dark .it.on .t{color:#7dd3fc}
  </style></head><body><div id="box"></div><script>
    function ensureSwVisible(idx){
      var box = document.getElementById('box');
      if (!box) return;
      var el = box.querySelectorAll('.it')[idx];
      if (!el) return;
      if (box.scrollWidth <= box.clientWidth) { box.scrollLeft = 0; return; }
      var target = el.offsetLeft - (box.clientWidth - el.offsetWidth) / 2;
      box.scrollLeft = Math.max(0, Math.min(box.scrollWidth - box.clientWidth, target));
    }
    window.__setSwIdx = function(idx){
      var els = document.getElementById('box').querySelectorAll('.it');
      for (var j = 0; j < els.length; j++) els[j].classList.toggle('on', j === idx);
      ensureSwVisible(idx);
    };
    document.getElementById('box').addEventListener('wheel', function(e){
      if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) { this.scrollLeft += e.deltaY; e.preventDefault(); }
    }, { passive: false });
    function esc(s){return String(s==null?'':s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;').replace(/'/g,'&#39;');}
    function safeSvg(raw){return typeof raw==='string'&&/^\\s*<svg\\b/i.test(raw)?raw.replace(/<script\\b[\\s\\S]*?<\\/script>/gi,'').replace(/\\son[a-z]+\\s*=\\s*(?:"[^"]*"|'[^']*'|[^\\s>]+)/gi,'').replace(/javascript:/gi,''):'';}
    function safeBg(raw){var s=String(raw||'');return /[;{}<>]|url\\s*\\(/i.test(s)?'#4f46e5':s;}
    window.__renderSw = function(data){
      document.body.classList.toggle('dark', !!data.dark);
      var box = document.getElementById('box');
      if (box.dataset.sig !== data.sig) {
        box.dataset.sig = data.sig;
        var fallbackBg = 'linear-gradient(135deg,#38bdf8,#0284c7)';
        box.innerHTML = data.items.map(function(it, i){
          var icUrl = typeof it.icon === 'string' && /^(data:image\\/|https?:\\/\\/)/i.test(it.icon) ? esc(it.icon) : '';
          var svgHtml = it.svg ? safeSvg(it.svg) : '';
          var ic = svgHtml ? svgHtml : (icUrl ? '<img class="' + (it.cover ? 'cov' : '') + '" src="' + icUrl + '" data-lt="' + esc(it.letter) + '">' : '<span>' + esc(it.letter) + '</span>');
          return '<a class="it' + (i === data.idx ? ' on' : '') + '" href="panvo-sw://pick?idx=' + i + '">'
            + '<div class="ic" style="background:' + esc(safeBg(icUrl || svgHtml ? it.bg : fallbackBg)) + '">' + ic + '</div>'
            + '<div class="t">' + esc(it.title) + '</div></a>';
        }).join('');
        var imgs = box.querySelectorAll('.ic img');
        for (var k = 0; k < imgs.length; k++) {
          var fallbackImg = function(){
            var p = this.parentElement;
            if (p) p.style.background = fallbackBg;
            var sp = document.createElement('span');
            sp.textContent = this.dataset.lt || 'W';
            this.replaceWith(sp);
          };
          imgs[k].addEventListener('error', fallbackImg);
          imgs[k].addEventListener('load', function(){
            if (this.naturalWidth < 2 || this.naturalHeight < 2) fallbackImg.call(this);
          });
        }
        ensureSwVisible(data.idx);
      } else {
        window.__setSwIdx(data.idx);
      }
    };
  </script></body></html>`;
  switcherView.webContents.once('did-finish-load', () => { switcherReady = true; });
  switcherView.webContents.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(html)).catch(() => {});
  return switcherView;
}
ipcMain.on('switcher:show', (e, payload) => {
  if (!win || win.isDestroyed() || !payload) return;
  if (payload.idxOnly) {
    if (switcherView && switcherReady) {
      switcherView.webContents.executeJavaScript(`window.__setSwIdx && window.__setSwIdx(${payload.idx | 0})`).catch(() => {});
    }
    return;
  }
  if (!Array.isArray(payload.items) || !payload.items.length) return;
  const sv = ensureSwitcherView();
  const cb = win.getContentBounds();
  const count = payload.items.length;
  const w = Math.min(cb.width - 48, Math.max(220, count * 102 + 28));
  const h = 114;
  const x = Math.round((cb.width - w) / 2);
  const y = Math.round((cb.height - h) / 2);
  const bKey = `${x},${y},${w},${h}`;
  if (bKey !== lastSwBoundsKey) {
    lastSwBoundsKey = bKey;
    sv.setBounds({ x, y, width: w, height: h });
  }
  const sameSig = switcherReady && payload.sig === lastSwSig;
  if (!sameSig) {
    lastSwSig = payload.sig;
    const items = payload.items.map(it => ({ ...it, icon: fileUrlToDataUrl(it.icon) }));
    const fixedPayload = { ...payload, items };
    const run = () => sv.webContents.executeJavaScript(`window.__renderSw && window.__renderSw(${JSON.stringify(fixedPayload)})`).catch(() => {});
    if (switcherReady) run();
    else sv.webContents.once('did-finish-load', run);
  } else {
    sv.webContents.executeJavaScript(`window.__setSwIdx && window.__setSwIdx(${payload.idx | 0})`).catch(() => {});
  }
  if (!switcherVisible) win.contentView.addChildView(sv);
  sv.setVisible(true);
  switcherVisible = true;
});
ipcMain.on('switcher:hide', () => {
  switcherVisible = false;
  if (switcherView) switcherView.setVisible(false);
});
let dockTipView = null, dockTipReady = false, dockTipVisible = false, lastDockTipText = '', lastDockTipDark = null, lastDockTipBounds = '';
function ensureDockTipView() {
  if (!win || win.isDestroyed()) return null;
  if (dockTipView) return dockTipView;
  dockTipView = new WebContentsView({ webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true, backgroundThrottling: false } });
  dockTipView.setBackgroundColor('#00000000');
  win.contentView.addChildView(dockTipView);
  dockTipView.setVisible(false);
  const html = `<!doctype html><html><head><meta charset="utf-8"><style>
    *{box-sizing:border-box;margin:0;padding:0;user-select:none}
    html,body{width:100%;height:100%;overflow:hidden;background:transparent;display:flex;align-items:flex-end;justify-content:center;padding-bottom:8px;font-family:-apple-system,BlinkMacSystemFont,"SF Pro Text","PingFang SC",sans-serif}
    #tip{position:relative;max-width:calc(100% - 16px);padding:5px 12px;border-radius:8px;font-size:12px;font-weight:500;line-height:1.3;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;
      background:rgba(255,255,255,.94);color:#1d1d1f;border:1px solid rgba(0,0,0,.1);box-shadow:0 6px 18px rgba(0,0,0,.16)}
    #tip::after{content:"";position:absolute;top:100%;left:50%;transform:translateX(-50%);border:5px solid transparent;border-top-color:rgba(255,255,255,.94);filter:drop-shadow(0 1px 0 rgba(0,0,0,.08))}
    body.dark #tip{background:rgba(36,38,46,.95);color:#f5f5f7;border-color:rgba(255,255,255,.16);box-shadow:0 8px 22px rgba(0,0,0,.42)}
    body.dark #tip::after{border-top-color:rgba(36,38,46,.95);filter:drop-shadow(0 1px 0 rgba(255,255,255,.14))}
  </style></head><body><div id="tip"></div><script>
    window.__setDockTip = (text, dark) => {
      document.body.classList.toggle('dark', !!dark);
      const el = document.getElementById('tip');
      if (el) el.textContent = String(text || '');
    };
  </script></body></html>`;
  dockTipView.webContents.once('did-finish-load', () => { dockTipReady = true; });
  dockTipView.webContents.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(html)).catch(() => {});
  return dockTipView;
}
function estimateDockTipWidth(text) {
  let w = 0;
  for (const ch of String(text || '')) {
    const code = ch.charCodeAt(0);
    w += code > 255 ? 12.6 : (/[A-ZMW@]/.test(ch) ? 8.6 : 7.2);
  }
  return Math.max(56, Math.min(300, Math.ceil(w) + 46));
}
ipcMain.on('dock-tip:show', (e, payload) => {
  if (!win || win.isDestroyed() || !payload || !payload.text) return;
  const tv = ensureDockTipView();
  if (!tv) return;
  const text = String(payload.text).trim();
  if (!text) return;
  const dark = payload.dark !== undefined ? !!payload.dark : nativeTheme.shouldUseDarkColors;
  const cb = win.getContentBounds();
  const w = estimateDockTipWidth(text);
  const h = 44;
  const cx = Number(payload.cx) || cb.width / 2;
  const bottomY = Number(payload.bottomY) || (cb.height - 76);
  const x = Math.round(Math.max(8, Math.min(cb.width - w - 8, cx - w / 2)));
  const y = Math.round(Math.max(36, bottomY - h));
  const bKey = `${x},${y},${w},${h}`;
  if (bKey !== lastDockTipBounds) {
    lastDockTipBounds = bKey;
    tv.setBounds({ x, y, width: w, height: h });
  }
  if (text !== lastDockTipText || dark !== lastDockTipDark) {
    lastDockTipText = text;
    lastDockTipDark = dark;
    const run = () => tv.webContents.executeJavaScript(`window.__setDockTip && window.__setDockTip(${JSON.stringify(text)}, ${dark ? 'true' : 'false'})`).catch(() => {});
    if (dockTipReady) run();
    else tv.webContents.once('did-finish-load', run);
  }
  if (!dockTipVisible) {
    win.contentView.addChildView(tv);
    tv.setVisible(true);
    dockTipVisible = true;
  }
});
ipcMain.on('dock-tip:hide', () => {
  dockTipVisible = false;
  if (dockTipView) dockTipView.setVisible(false);
});
ipcMain.on('edge:target', (e, t) => {
  const same = edgeTarget && t && edgeTarget.id === t.id;
  const prevRevealed = same ? !!edgeTarget._revealed : false;
  const prevHoverAt = same ? (edgeTarget._topHoverAt || 0) : 0;
  edgeTarget = t ? { ...t, _revealed: t.revealed !== undefined ? !!t.revealed : prevRevealed, _topHoverAt: prevHoverAt } : null;
});
function isAllowedLocalOpenPath(filePath) {
  if (typeof filePath !== 'string' || !path.isAbsolute(filePath) || !fs.existsSync(filePath)) return false;
  try {
    const resolved = fs.realpathSync(path.resolve(filePath));
    if ((store.downloads || []).some(d => d?.path && path.resolve(d.path) === path.resolve(filePath))) return true;
    const allowedRoots = ['downloads', 'desktop', 'documents', 'userData'].map(k => {
      try { return fs.realpathSync(app.getPath(k)); } catch { return ''; }
    }).filter(Boolean);
    return allowedRoots.some(root => resolved === root || resolved.startsWith(root + path.sep));
  } catch { return false; }
}
ipcMain.on('show-file', (e, p) => { if (isAllowedLocalOpenPath(p)) shell.showItemInFolder(p); });
ipcMain.handle('download:pause', (e, id) => {
  const item = activeDownloads.get(String(id));
  const rec = (store.downloads || []).find(d => String(d.id) === String(id));
  if (item && !item.isPaused()) {
    try { item.pause(); } catch {}
    if (rec) { rec.paused = true; rec.canResume = item.canResume(); rec.state = 'paused'; rec.speed = 0; }
    pushDownloads();
    return { ok: true };
  }
  return { ok: false };
});
ipcMain.handle('download:resume', (e, id) => {
  const key = String(id);
  const item = activeDownloads.get(key);
  const rec = (store.downloads || []).find(d => String(d.id) === key);
  if (item) {
    try {
      if (item.canResume()) {
        item.resume();
        if (rec) { rec.paused = false; rec.state = 'progressing'; }
        pushDownloads();
        return { ok: true, mode: 'resumed' };
      }
    } catch {}
  }
  if (rec && rec.url && /^https?:\/\//i.test(rec.url)) {
    try {
      const ses = session.fromPartition(PARTITION);
      ses.downloadURL(rec.url);
      return { ok: true, mode: 'restarted' };
    } catch (err) {
      return { ok: false, error: err?.message || String(err) };
    }
  }
  return { ok: false };
});
ipcMain.handle('download:cancel', (e, id) => {
  const key = String(id);
  const item = activeDownloads.get(key);
  const rec = (store.downloads || []).find(d => String(d.id) === key);
  if (item) {
    try { item.cancel(); } catch {}
    activeDownloads.delete(key);
  }
  if (rec) {
    rec.state = 'cancelled';
    rec.paused = false;
    rec.canResume = false;
    rec.speed = 0;
    saveStore();
    pushDownloads();
  }
  return { ok: true };
});
ipcMain.handle('download:open', async (e, filePath) => {
  if (!isAllowedLocalOpenPath(filePath)) return { ok: false, error: '文件不存在、已被移动或不在允许的目录中' };
  const err = await shell.openPath(filePath);
  return err ? { ok: false, error: err } : { ok: true };
});
ipcMain.handle('download:remove', async (e, id, deleteFile = false) => {
  assertMainSender(e);
  const key = String(id);
  const item = activeDownloads.get(key);
  if (item) {
    try { item.cancel(); } catch {}
    activeDownloads.delete(key);
  }
  const rec = (store.downloads || []).find(d => String(d.id) === key);
  let fileDeleted = false;
  if (deleteFile && rec?.path && fs.existsSync(rec.path)) {
    try {
      await shell.trashItem(rec.path);
      fileDeleted = true;
    } catch (err) {
      return { ok: false, error: '移至废纸篓失败：' + (err?.message || String(err)) };
    }
  }
  store.downloads = (store.downloads || []).filter(d => String(d.id) !== key);
  saveStore();
  pushDownloads();
  return { ok: true, fileDeleted };
});
ipcMain.handle('download:clear', () => {
  store.downloads = (store.downloads || []).filter(d => activeDownloads.has(String(d.id)));
  saveStore();
  pushDownloads();
  return { ok: true };
});
let lastWinOrderKey = '';
let lastWinOrderIds = [];
ipcMain.on('win:order', (e, ids) => {
  if (htmlFsId && !wins.has(htmlFsId)) htmlFsId = null;
  if (htmlFsId) return;
  const list = Array.isArray(ids) ? ids : [];
  const key = list.join(',');
  if (key === lastWinOrderKey) return;
  if (!win || win.isDestroyed()) return;
  const raiseOverlays = () => {
    if (edgeView) win.contentView.addChildView(edgeView);
    if (findView) win.contentView.addChildView(findView);
    if (popView) win.contentView.addChildView(popView);
    if (switcherView) win.contentView.addChildView(switcherView);
    if (dockTipView) win.contentView.addChildView(dockTipView);
  };
  const topId = list[list.length - 1];
  const isSingleRaise =
    !!lastWinOrderKey &&
    list.length > 0 &&
    list.length === lastWinOrderIds.length &&
    topId !== lastWinOrderIds[lastWinOrderIds.length - 1] &&
    lastWinOrderIds.filter(x => x !== topId).every((x, i) => x === list[i]);
  lastWinOrderKey = key;
  lastWinOrderIds = list.slice();
  if (isSingleRaise) {
    const t = wins.get(topId);
    if (t && t.view && !t._closed && !t._closing) win.contentView.addChildView(t.view);
    raiseOverlays();
    return;
  }
  for (const id of list) {
    const t = wins.get(id);
    if (t && t.view && t.visible && !t._closed && !t._closing) win.contentView.addChildView(t.view);
  }
  raiseOverlays();
});
ipcMain.on('find:open', (e, id, bounds) => {
  if (!findView || !id) return;
  findTargetId = id;
  const dark = nativeTheme.shouldUseDarkColors;
  const b = bounds || { x: 200, y: 60, width: 300, height: 38 };
  findView.setBounds({ x: Math.round(b.x), y: Math.round(b.y), width: Math.round(b.width), height: Math.round(b.height) });
  win.contentView.addChildView(findView);
  findView.webContents.once('did-finish-load', () => {
    if (findTargetId === id) { findView.setVisible(true); findView.webContents.focus(); }
  });
  findView.webContents.loadURL(findHTML(dark)).catch(() => {});
});
ipcMain.on('find:close', () => closeFindView());
// sanitizePopHtml imported from ./main/utils
ipcMain.on('pop:open', async (e, payload) => {
  if (!popView || !payload) return;
  const dark = nativeTheme.shouldUseDarkColors;
  const b = payload.bounds || { x: 100, y: 80, width: 316, height: 240 };
  const html = sanitizePopHtml(payload.html);
  const wasOpen = !!popOpenState && popLoadedDark === dark;
  popOpenState = payload;
  if (wasOpen) {
    try { win.contentView.addChildView(popView); popView.setVisible(true); } catch {}
    await popView.webContents.executeJavaScript(`(() => { const c = document.getElementById('card'); if (c) c.innerHTML = ${JSON.stringify(html)}; })()`).catch(() => {});
    resizePopToContent(b);
    return;
  }
  popLoadedDark = dark;
  popView.setBounds({ x: Math.round(b.x), y: Math.round(b.y), width: Math.round(b.width), height: Math.round(b.height) });
  win.contentView.addChildView(popView);
  popView.webContents.once('did-finish-load', () => {
    if (popOpenState) { popView.setVisible(true); resizePopToContent(b); }
  });
  popView.webContents.loadURL(popHTML(html, dark)).catch(() => {});
});
ipcMain.on('pop:close', () => closePopView());
let _captureActive = 0;
const _captureMax = 2;
ipcMain.handle('win:capture', async (e, id, fast) => {
  const t = wins.get(id); if (!t || !t.visible || t.view.webContents.isDestroyed()) return '';
  if (fast && _captureActive >= _captureMax) return '';
  _captureActive++;
  try {
    let img = await t.view.webContents.capturePage();
    if (img.isEmpty()) return '';
    if (fast) {
      const sz = img.getSize();
      if (sz.width > 960) img = img.resize({ width: 960, quality: 'good' });
    }
    const buf = img.toJPEG(fast ? 62 : 88);
    return 'data:image/jpeg;base64,' + buf.toString('base64');
  } catch { return ''; }
  finally { _captureActive = Math.max(0, _captureActive - 1); }
});
const menuIconCache = new Map();
function buildMenuIcon(dataUrl) {
  if (!dataUrl || typeof dataUrl !== 'string') return undefined;
  if (menuIconCache.has(dataUrl)) return menuIconCache.get(dataUrl);
  try {
    const m = dataUrl.match(/^data:image\/png;base64,(.+)$/);
    if (!m) return undefined;
    const buf = Buffer.from(m[1], 'base64');
    const img = nativeImage.createEmpty();
    img.addRepresentation({ scaleFactor: 2.0, buffer: buf });
    img.setTemplateImage(true);
    if (!img.isEmpty()) {
      if (menuIconCache.size >= 100) menuIconCache.delete(menuIconCache.keys().next().value);
      menuIconCache.set(dataUrl, img);
      return img;
    }
  } catch {}
  return undefined;
}
ipcMain.handle('native-menu', (e, items, pos) => new Promise(resolve => {
  let done = false;
  const build = arr => (arr || []).map((it, i) => {
    if (it === '-') return { type: 'separator' };
    const icon = buildMenuIcon(it.icon);
    if (Array.isArray(it.submenu)) {
      const item = { label: it.label, submenu: build(it.submenu) };
      if (icon) item.icon = icon;
      return item;
    }
    const ret = it.idx !== undefined ? it.idx : i;
    const item = { label: it.label, enabled: it.enabled !== false, click: () => { done = true; resolve(ret); } };
    if (icon) item.icon = icon;
    return item;
  });
  const popupOpts = { window: win, callback: () => { if (!done) resolve(-1); } };
  if (pos && typeof pos.x === 'number' && typeof pos.y === 'number') {
    popupOpts.x = Math.round(pos.x + 2);
    popupOpts.y = Math.round(pos.y + 2);
  }
  Menu.buildFromTemplate(build(items)).popup(popupOpts);
}));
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
ipcMain.handle('app-info', () => {
  const version = app.getVersion() || pkgMeta.version || '1.0.0';
  const defaultRepo = parseGitHubRepo(pkgMeta.repository);
  const repo = appUpdater ? appUpdater.getEffectiveRepo() : (parseGitHubRepo(store?.settings?.updateRepo) || defaultRepo);
  return {
    electron: process.versions.electron,
    chrome: process.versions.chrome,
    node: process.versions.node,
    version,
    displayVersion: formatDisplayVersion(version),
    platform: process.platform,
    arch: process.arch,
    osRelease: os.release(),
    defaultRepo,
    repo,
  };
});
ipcMain.handle('app:check-update', async (e, opts) => {
  assertMainSender(e);
  if (!appUpdater) return { status: 'error', error: '更新服务尚未初始化' };
  return appUpdater.checkForUpdates({
    manual: opts?.manual !== false,
    repoOverride: typeof opts?.repo === 'string' ? opts.repo : '',
  });
});
ipcMain.handle('app:update-state', e => {
  assertMainSender(e);
  return appUpdater ? appUpdater.getState() : { status: 'idle' };
});
ipcMain.handle('app:skip-update', (e, ver) => {
  assertMainSender(e);
  if (store && store.settings) {
    store.settings.skippedUpdateVersion = String(ver || '').trim();
    saveStore();
  }
  return { ok: true, skipped: store?.settings?.skippedUpdateVersion || '' };
});
ipcMain.handle('app:open-external', async (e, rawUrl) => {
  assertMainSender(e);
  const u = String(rawUrl || '').trim();
  if (!/^https?:\/\//i.test(u)) return { ok: false, error: 'Invalid URL' };
  await shell.openExternal(u);
  return { ok: true };
});
ipcMain.handle('sys:log-stats', e => {
  assertMainSender(e);
  return logger.getLogStats();
});
ipcMain.handle('sys:export-logs', async e => {
  assertMainSender(e);
  const version = app.getVersion() || pkgMeta.version || '1.0.0';
  return logger.exportDiagnosticsToFile({
    dialog,
    win,
    app,
    appInfo: {
      name: 'Panvo',
      version,
      displayVersion: formatDisplayVersion(version),
      electron: process.versions.electron,
      chrome: process.versions.chrome,
    },
    settings: store?.settings || {},
    runtime: {
      openWindowCount: wins.size,
      extensionCount: Array.isArray(store?.chromeExtensions) ? store.chromeExtensions.length : 0,
      bookmarkCount: Array.isArray(store?.bookmarks) ? store.bookmarks.length : 0,
      updateState: appUpdater ? appUpdater.getState() : null,
    },
  });
});
ipcMain.handle('sys:open-logs-dir', async e => {
  assertMainSender(e);
  const dir = logger.getLogDir();
  if (!dir) return { ok: false };
  await shell.openPath(dir);
  return { ok: true, dir };
});
ipcMain.handle('sys:clear-logs', e => {
  assertMainSender(e);
  return logger.clearLogs();
});
ipcMain.on('sys:renderer-error', (e, payload) => {
  try { assertMainSender(e); } catch { return; }
  logger.recordRendererError(payload);
});
ipcMain.on('app:win', (e, act) => {
  if (!win || win.isDestroyed()) return;
  if (act === 'close') win.close();
  else if (act === 'min') win.minimize();
  else if (act === 'max') win.isMaximized() ? win.unmaximize() : win.maximize();
});
ipcMain.on('app:hard-reload', () => {
  if (!win || win.isDestroyed()) return;
  closePopView();
  closeFindView();
  htmlFsId = null;
  viewsHidden = false;
  for (const id of [...wins.keys()]) closeWin(id);
  win.webContents.reloadIgnoringCache();
});
let resizeLocked = false, unlockTimer = null;
ipcMain.on('app:lock-resize', (e, locked) => {
  if (!win || win.isDestroyed()) return;
  clearTimeout(unlockTimer);
  if (locked) {
    resizeLocked = true;
    win.setMaximizable(false);
    win.setResizable(false);
  } else {
    unlockTimer = setTimeout(() => {
      if (!win || win.isDestroyed()) return;
      resizeLocked = false;
      win.setMaximizable(true);
      win.setResizable(true);
    }, 350);
  }
});
let appDragState = null;
ipcMain.on('app:drag', (e, phase) => {
  if (!win || win.isDestroyed()) return;
  if (phase === 'start') {
    const p = screen.getCursorScreenPoint();
    const [wx, wy] = win.getPosition();
    appDragState = { px: p.x, py: p.y, wx, wy };
  } else if (phase === 'move' && appDragState) {
    const p = screen.getCursorScreenPoint();
    win.setPosition(Math.round(appDragState.wx + (p.x - appDragState.px)), Math.round(appDragState.wy + (p.y - appDragState.py)), false);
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
  if (process.platform !== 'darwin') return Promise.resolve({ pct: null, charging: false });
  if (Date.now() - battCache.at < 60e3) return Promise.resolve({ pct: battCache.pct, charging: battCache.charging });
  if (_battPending) return _battPending;
  _battPending = new Promise(resolve => {
    execFile('pmset', ['-g', 'batt'], { timeout: 1500 }, (err, out) => {
      _battPending = null;
      if (err) { resolve({ pct: battCache.pct, charging: battCache.charging }); return; }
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
  if (process.platform !== 'darwin') return Promise.resolve(netCache);
  if (Date.now() - netCache.at < 8000) return Promise.resolve(netCache);
  if (_netPending) return _netPending;
  _netPending = new Promise(resolve => {
    execFile('/usr/sbin/netstat', ['-ibn'], { timeout: 1500 }, (err, out) => {
      _netPending = null;
      if (err) { resolve(netCache); return; }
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

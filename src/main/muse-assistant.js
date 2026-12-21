'use strict';

const { BrowserWindow, ipcMain, session } = require('electron');

const MUSE_LOGIN_RESET_EPOCH = 1;
const MUSE_PRIMARY_DOMAIN = ['muse', 'ai'].join('.');
const MUSE_DOMAINS = [
  MUSE_PRIMARY_DOMAIN,
  ['museai', 'com'].join('.'),
  ['ecto1', 'ai'].join('.'),
];
const MUSE_ORIGIN = 'https://' + MUSE_PRIMARY_DOMAIN;

const MUSE_PROFILE_ID = 'muse';
const MUSE_PROFILE_PARTITION = 'persist:cayo_prof_muse';

const DEFAULT_MUSE_PERMS = {
  readPage: 'allow',
  interact: 'ask',
  navigate: 'allow',
  capture: 'allow',
  intercept: 'deny',
};

const DEFAULT_MUSE_CONFIG = {
  configured: false,
  enabled: true,
  loginResetEpoch: 0,
  useIsolatedContainer: true,
  prewarmOnStartup: true,
  shortcut: 'Alt+Shift+M',
  defaultSize: 'compact',
  minimizeOnBlankClick: true,
  hideInnerStatusBar: true,
  orbPos: null,
  drawerPos: null,
  cachedAvatar: '',
  permissions: { ...DEFAULT_MUSE_PERMS },
};

const VALID_PERM_MODES = new Set(['allow', 'ask', 'deny']);
const VALID_SIZES = new Set(['compact', 'standard']);

const PERM_META = {
  readPage: { label: '读取页面内容与执行读取脚本', toolName: 'browser_eval' },
  interact: { label: '模拟点击与键盘输入', toolName: 'browser_click' },
  navigate: { label: '页面跳转与刷新', toolName: 'browser_navigate' },
  capture: { label: '截图与网络读取', toolName: 'browser_screenshot' },
  intercept: { label: '网络请求拦截', toolName: 'browser_eval' },
};

function normalizePermissions(raw) {
  const out = { ...DEFAULT_MUSE_PERMS };
  if (raw && typeof raw === 'object') {
    for (const key of Object.keys(DEFAULT_MUSE_PERMS)) {
      if (VALID_PERM_MODES.has(raw[key])) out[key] = raw[key];
    }
  }
  return out;
}

function normalizeMuseConfig(raw) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const shortcut = typeof src.shortcut === 'string' && src.shortcut.trim()
    ? src.shortcut.trim()
    : DEFAULT_MUSE_CONFIG.shortcut;
  const normPos = (p) => (p && typeof p === 'object' && Number.isFinite(Number(p.x)) && Number.isFinite(Number(p.y))
    ? { x: Math.round(Number(p.x)), y: Math.round(Number(p.y)) }
    : null);
  const orbPos = normPos(src.orbPos);
  const drawerPos = normPos(src.drawerPos);
  return {
    configured: !!src.configured,
    enabled: src.enabled !== undefined ? !!src.enabled : DEFAULT_MUSE_CONFIG.enabled,
    loginResetEpoch: Number.isFinite(Number(src.loginResetEpoch)) ? Number(src.loginResetEpoch) : 0,
    useIsolatedContainer: src.useIsolatedContainer !== undefined ? !!src.useIsolatedContainer : DEFAULT_MUSE_CONFIG.useIsolatedContainer,
    prewarmOnStartup: src.prewarmOnStartup !== undefined ? !!src.prewarmOnStartup : DEFAULT_MUSE_CONFIG.prewarmOnStartup,
    shortcut,
    defaultSize: VALID_SIZES.has(src.defaultSize) ? src.defaultSize : DEFAULT_MUSE_CONFIG.defaultSize,
    minimizeOnBlankClick: src.minimizeOnBlankClick !== undefined ? !!src.minimizeOnBlankClick : DEFAULT_MUSE_CONFIG.minimizeOnBlankClick,
    hideInnerStatusBar: src.hideInnerStatusBar !== undefined ? !!src.hideInnerStatusBar : DEFAULT_MUSE_CONFIG.hideInnerStatusBar,
    orbPos,
    drawerPos,
    cachedAvatar: (typeof src.cachedAvatar === 'string' && src.cachedAvatar.startsWith('data:image/') && src.cachedAvatar.length < 300000) ? src.cachedAvatar : '',
    permissions: normalizePermissions(src.permissions),
  };
}

const SAFE_READ_CDP_METHODS = new Set([
  'DOM.enable', 'DOM.disable', 'DOM.getDocument', 'DOM.querySelector', 'DOM.querySelectorAll',
  'DOM.describeNode', 'DOM.getBoxModel', 'DOM.getOuterHTML', 'DOM.getAttributes', 'DOM.resolveNode',
  'DOM.getContentQuads', 'DOM.getFrameOwner', 'DOM.requestChildNodes', 'DOM.getFlattenedDocument',
  'Accessibility.enable', 'Accessibility.disable', 'Accessibility.getFullAXTree',
  'Accessibility.getPartialAXTree', 'Accessibility.getRootAXNode', 'Accessibility.getChildAXNodes',
  'Page.enable', 'Page.disable', 'Page.getFrameTree', 'Page.getLayoutMetrics',
  'Page.getNavigationHistory', 'Page.stopScreencast', 'Page.screencastFrameAck',
  'Runtime.enable', 'Runtime.disable', 'Runtime.releaseObject', 'Runtime.releaseObjectGroup',
  'CSS.enable', 'CSS.disable', 'CSS.getComputedStyleForNode', 'CSS.getMatchedStylesForNode',
  'Fetch.disable', 'Network.disable',
]);

function mapCdpToMusePerm(method) {
  const m = String(method || '').trim();
  if (!m) return 'interact';
  if (
    m.startsWith('Fetch.')
    || m.startsWith('WebAuthn.')
    || m === 'Network.setBypassServiceWorker'
    || m === 'Network.setExtraHTTPHeaders'
    || m === 'Network.setCookie'
    || m === 'Network.setCookies'
    || m === 'Network.deleteCookies'
    || m === 'Network.clearBrowserCookies'
    || m === 'Storage.clearCookies'
    || m === 'Storage.setCookies'
  ) {
    return m === 'Fetch.disable' ? 'readPage' : 'intercept';
  }
  if (
    m === 'Page.navigate'
    || m === 'Page.reload'
    || m === 'Page.navigateToHistoryEntry'
    || m === 'Page.historyNavigate'
  ) {
    return 'navigate';
  }
  if (
    m === 'Page.captureScreenshot'
    || m === 'Page.captureSnapshot'
    || m === 'Page.startScreencast'
    || (m.startsWith('Network.') && m !== 'Network.disable')
  ) {
    return 'capture';
  }
  if (SAFE_READ_CDP_METHODS.has(m)) {
    return 'readPage';
  }
  // Default-deny/ask for script evaluation, file input injection, storage, input, and unknown mutating CDP methods
  return 'interact';
}

function initMuseAssistant(ctx) {
  let loginWin = null;
  let loginPollTimer = null;
  let postLoginWatchTimer = null;

  function stopLoginWatch() {
    if (loginPollTimer) { clearInterval(loginPollTimer); loginPollTimer = null; }
  }
  function stopPostLoginWatch() {
    if (postLoginWatchTimer) { clearInterval(postLoginWatchTimer); postLoginWatchTimer = null; }
  }
  function startPostLoginWatch() {
    stopPostLoginWatch();
    if (getMuseConfig().configured) return;
    const startedAt = Date.now();
    const maxMs = 10 * 60 * 1000;
    let checking = false;
    postLoginWatchTimer = setInterval(async () => {
      if (checking) return;
      if (getMuseConfig().configured || Date.now() - startedAt > maxMs) {
        stopPostLoginWatch();
        return;
      }
      checking = true;
      try {
        const signedIn = await ctx.isMuseDrawerSignedIn?.();
        if (signedIn && !getMuseConfig().configured) {
          stopPostLoginWatch();
          markMuseConfiguredIfNeeded();
          try { ctx.openMuseDrawer?.(); } catch {}
          const db = ctx.getMuseDrawerBounds?.();
          ctx.sendMain?.('muse-setup-event', {
            step: 'logged-in',
            drawerWidth: db?.width || ctx.getMuseDrawerWidth?.() || 0,
            drawerRightOffset: db?.rightOffset || 0,
            drawerY: Number(db?.y) || 0,
          });
        }
      } catch {} finally {
        checking = false;
      }
    }, 1500);
  }

  function closeLoginWindow() {
    stopLoginWatch();
    if (loginWin && !loginWin.isDestroyed()) {
      try { loginWin.close(); } catch {}
    }
    loginWin = null;
  }

  function getMuseConfig() {
    const raw = ctx.store?.settings?.museAssistant;
    return normalizeMuseConfig(raw);
  }

  function ensureMuseProfile() {
    if (!ctx.store) return MUSE_PROFILE_ID;
    if (!Array.isArray(ctx.store.profiles)) ctx.store.profiles = [];
    if (!ctx.store.profiles.some(p => p && p.id === MUSE_PROFILE_ID)) {
      ctx.store.profiles.push({ id: MUSE_PROFILE_ID, name: 'Muse 助理', color: '#af52de' });
      try { ctx.saveStoreSoon?.(); } catch {}
    }
    return MUSE_PROFILE_ID;
  }

  function getMuseProfileId() {
    const cfg = getMuseConfig();
    if (cfg.useIsolatedContainer === false) return '';
    return ensureMuseProfile();
  }

  function updateMuseConfig(patch = {}) {
    if (!ctx.store.settings || typeof ctx.store.settings !== 'object') {
      ctx.store.settings = {};
    }
    const cur = getMuseConfig();
    const nextRaw = {
      ...cur,
      ...(patch && typeof patch === 'object' ? patch : {}),
      permissions: {
        ...cur.permissions,
        ...(patch && patch.permissions && typeof patch.permissions === 'object' ? patch.permissions : {}),
      },
    };
    const next = normalizeMuseConfig(nextRaw);
    ctx.store.settings.museAssistant = next;
    try { ctx.saveStore?.(); } catch {}
    try { ctx.applyMuseUiConfig?.(next); } catch {}
    return next;
  }

  function markMuseConfiguredIfNeeded() {
    const cur = getMuseConfig();
    if (cur.configured && cur.loginResetEpoch >= MUSE_LOGIN_RESET_EPOCH) return cur;
    return updateMuseConfig({
      configured: true,
      loginResetEpoch: Math.max(cur.loginResetEpoch || 0, MUSE_LOGIN_RESET_EPOCH),
    });
  }

  async function syncMuseConfiguredFromSession() {
    if (getMuseConfig().configured) return true;
    let signedIn = false;
    try {
      signedIn = Boolean(await ctx.isMuseDrawerSignedIn?.());
    } catch {}
    if (!signedIn) {
      try {
        signedIn = await hasMuseAuthSession();
      } catch {}
    }
    if (signedIn) {
      markMuseConfiguredIfNeeded();
      return true;
    }
    return false;
  }

  async function clearMuseLoginData() {
    closeLoginWindow();
    try { ctx.closeExtPopupView?.(); } catch {}
    const ses = session.fromPartition(ctx.PARTITION);
    if (ses) {
      try {
        const allCookies = await ses.cookies.get({});
        for (const c of allCookies) {
          const dom = String(c.domain || '').replace(/^\./, '').toLowerCase();
          if (MUSE_DOMAINS.some(d => dom === d || dom.endsWith('.' + d))) {
            const proto = c.secure ? 'https://' : 'http://';
            const url = `${proto}${dom}${c.path || '/'}`;
            try { await ses.cookies.remove(url, c.name); } catch {}
          }
        }
      } catch {}
      const webOrigins = [];
      for (const d of MUSE_DOMAINS) {
        webOrigins.push('https://' + d, 'https://www.' + d, 'https://app.' + d, 'https://production.' + d, 'https://hatch.' + d);
      }
      await Promise.allSettled(webOrigins.map(origin => ses.clearStorageData({
        origin,
        storages: ['cookies', 'localstorage', 'indexdb', 'websql', 'serviceworkers', 'cachestorage'],
      })));
      const hit = ctx.findMuseExtension?.();
      if (hit?.id) {
        try {
          await ses.clearStorageData({
            origin: `chrome-extension://${hit.id}`,
            storages: ['cookies', 'localstorage', 'indexdb', 'cachestorage'],
          });
        } catch {}
      }
      try { await ses.cookies.flushStore(); } catch {}
      if (hit?.path && ses.extensions) {
        try { ses.extensions.removeExtension(hit.id); } catch {}
        try { await ses.extensions.loadExtension(hit.path, { allowFileAccess: true }); } catch {}
      }
    }
    return true;
  }

  async function ensureOneTimeLoginReset() {
    const cfg = getMuseConfig();
    if (cfg.loginResetEpoch >= MUSE_LOGIN_RESET_EPOCH) return false;
    await clearMuseLoginData();
    updateMuseConfig({ configured: false, loginResetEpoch: MUSE_LOGIN_RESET_EPOCH });
    return true;
  }

  async function hasMuseAuthSession() {
    try {
      const ses = session.fromPartition(ctx.PARTITION);
      if (!ses) {
        ctx._museAllowSubFrame = false;
        return false;
      }
      const allCookies = await ses.cookies.get({});
      const ok = allCookies.some(c => {
        const dom = String(c.domain || '').replace(/^\./, '').toLowerCase();
        const name = String(c.name || '').toLowerCase();
        const val = String(c.value || '').trim();
        const isMuseDom = MUSE_DOMAINS.some(d => dom === d || dom.endsWith('.' + d));
        if (!isMuseDom || val.length < 8) return false;
        if (/^(hatch_sess|hatch_native_auth_device)$/i.test(name)) return true;
        if (/(csrf|xsrf|anon|anonymous|guest|visitor|device|telemetry|analytics|consent|pref|__cf)/i.test(name)) return false;
        return /(token|session|sess|auth|sid|uid|clerk|supabase|__session|access|refresh)/i.test(name);
      });
      ctx._museAllowSubFrame = ok;
      if (ok && !getMuseConfig().configured) {
        markMuseConfiguredIfNeeded();
      }
      return ok;
    } catch {
      return false;
    }
  }

  async function reopenFreshMuseDrawer(delayMs = 240, onOpened = null) {
    try {
      const ses = session.fromPartition(ctx.PARTITION);
      if (ses?.cookies?.flushStore) await ses.cookies.flushStore();
    } catch {}
    try { ctx.closeExtPopupView?.(); } catch {}
    return new Promise((resolve) => {
      setTimeout(() => {
        try { ctx.openMuseDrawer?.(); } catch {}
        try { ctx.syncMuseLanguage?.(); } catch {}
        try { onOpened?.(); } catch {}
        resolve();
      }, delayMs);
    });
  }

  function startMuseLoginFlow() {
    if (loginWin && !loginWin.isDestroyed()) {
      try { loginWin.focus(); } catch {}
      return { ok: true, reused: true };
    }
    let completed = false;
    const w = new BrowserWindow({
      width: 520,
      height: 680,
      minWidth: 420,
      minHeight: 540,
      parent: ctx.win && !ctx.win.isDestroyed() ? ctx.win : undefined,
      title: 'Muse',
      autoHideMenuBar: true,
      backgroundColor: '#ffffff',
      webPreferences: {
        partition: ctx.PARTITION,
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
      },
    });
    loginWin = w;
    if (ctx.DESKTOP_UA) {
      try { w.webContents.setUserAgent(ctx.DESKTOP_UA, ctx.getAcceptLanguages?.()); } catch {}
    }
    w.webContents.setWindowOpenHandler(({ url: popupUrl }) => {
      if (popupUrl && popupUrl.startsWith('javascript:')) return { action: 'deny' };
      return {
        action: 'allow',
        overrideBrowserWindowOptions: {
          parent: !w.isDestroyed() ? w : undefined,
          width: 480,
          height: 640,
          center: true,
          autoHideMenuBar: true,
          backgroundColor: '#ffffff',
          webPreferences: {
            partition: ctx.PARTITION,
            contextIsolation: true,
            nodeIntegration: false,
            sandbox: true,
          },
        },
      };
    });
    w.webContents.on('did-create-window', (childWin) => {
      if (ctx.DESKTOP_UA && childWin && !childWin.isDestroyed()) {
        try { childWin.webContents.setUserAgent(ctx.DESKTOP_UA, ctx.getAcceptLanguages?.()); } catch {}
      }
    });

    const completeLogin = () => {
      if (completed) return;
      completed = true;
      markMuseConfiguredIfNeeded();
      closeLoginWindow();
      reopenFreshMuseDrawer(260, () => {
        const db = ctx.getMuseDrawerBounds?.();
        ctx.sendMain?.('muse-setup-event', { step: 'logged-in', drawerWidth: db?.width || ctx.getMuseDrawerWidth?.() || 0, drawerRightOffset: db?.rightOffset || 0, drawerY: Number(db?.y) || 0 });
      });
    };

    const checkSignedIn = async () => {
      if (completed || !loginWin || loginWin.isDestroyed()) return;
      const url = String(loginWin.webContents.getURL() || '');
      const onAuthPage = /\/(login|signin|sign-in|auth|oauth|sso|register|signup)(\/|\?|$)/i.test(url);
      if (onAuthPage) return;
      let host = '';
      try { host = new URL(url).hostname.toLowerCase(); } catch {}
      const onMuse = !!host && MUSE_DOMAINS.some(d => host === d || host.endsWith('.' + d));
      if (!onMuse) return;
      const hasCookie = await hasMuseAuthSession();
      if (hasCookie) {
        try {
          const looksSignedIn = await loginWin.webContents.executeJavaScript(`(() => {
            if (document.querySelector('input[type="password"]')) return false;
            const txt = (document.body?.innerText || '').trim().slice(0, 1500);
            if (/(\\b(sign in|log in|continue with google|continue with apple)\\b|立即登录|账号登录|扫码登录|继续使用)/i.test(txt)) return false;
            const composers = [...document.querySelectorAll('textarea,[contenteditable="true"]')];
            const hasComposer = composers.some(el => {
              if (el.closest('form,[class*="login" i],[class*="auth" i],[class*="signin" i]')) return false;
              const r = el.getBoundingClientRect();
              return r.width > 40 && r.height > 18;
            });
            if (hasComposer) return true;
            if (txt.length < 40) return false;
            return true;
          })()`).catch(() => false);
          if (looksSignedIn) completeLogin();
        } catch {}
      }
    };

    w.webContents.on('did-navigate', () => { setTimeout(checkSignedIn, 600); });
    w.webContents.on('did-navigate-in-page', () => { setTimeout(checkSignedIn, 600); });
    w.on('closed', () => {
      stopLoginWatch();
      loginWin = null;
      if (!completed) {
        ctx.sendMain?.('muse-setup-event', { step: 'login-closed' });
      }
    });

    stopLoginWatch();
    loginPollTimer = setInterval(checkSignedIn, 1500);
    w.loadURL(MUSE_ORIGIN).catch(() => {});
    return { ok: true };
  }

  async function checkMuseCdpPermission({
    method,
    winId = null,
    summary = '',
    clientId = 'ext_bridge',
    clientName = 'Muse (扩展桥接)',
  } = {}) {
    const cfg = getMuseConfig();
    const permKey = mapCdpToMusePerm(method);
    const mode = cfg.permissions[permKey] || DEFAULT_MUSE_PERMS[permKey] || 'ask';
    const meta = PERM_META[permKey] || { label: permKey, toolName: 'browser_eval' };

    if (mode === 'allow') {
      return { allowed: true, permKey, mode };
    }
    if (mode === 'deny') {
      return {
        allowed: false,
        permKey,
        mode,
        reason: `MUSE_PERMISSION_DENIED: 「${meta.label}」已在 设置 → 隐私与安全 → AI 权限管理 中设为拒绝`,
      };
    }

    if (typeof ctx.mcpManager?.requestBridgeApproval === 'function') {
      const res = await ctx.mcpManager.requestBridgeApproval({
        clientId,
        clientName,
        winId,
        toolName: meta.toolName,
        label: `Muse · ${meta.label}`,
        summary: summary || `Muse 请求执行 ${method}`,
        onAllowAlways: () => updateMuseConfig({ permissions: { [permKey]: 'allow' } }),
      });
      return { ...res, permKey, mode };
    }
    if (typeof ctx.mcpManager?.checkBridgePermission === 'function') {
      const res = await ctx.mcpManager.checkBridgePermission({
        clientId,
        clientName,
        winId,
        toolName: meta.toolName,
        summary: summary || `Muse 请求执行 ${method}`,
      });
      return { ...res, permKey, mode };
    }
    return { allowed: true, permKey, mode };
  }

  function getMuseStatus() {
    const hit = ctx.findMuseExtension?.() || null;
    return {
      installed: !!hit,
      id: hit?.id || '',
      name: hit?.name || 'Muse',
      version: hit?.version || '',
      path: hit?.path || '',
      config: getMuseConfig(),
      platform: process.platform,
    };
  }

  async function runMuseAction(action) {
    const act = String(action || '').trim();
    if (act === 'openDrawer') {
      if (getMuseConfig().enabled === false) {
        updateMuseConfig({ enabled: true });
      }
      if (typeof ctx.openMuseDrawer === 'function') {
        ctx.openMuseDrawer();
      } else {
        ctx.toggleExtDrawer?.({ forceOpen: true, allowWhenDisabled: true });
      }
      ctx.syncMuseLanguage?.();
      if (!getMuseConfig().configured) {
        const synced = await syncMuseConfiguredFromSession();
        if (!synced && !getMuseConfig().configured) startPostLoginWatch();
      }
      const db = ctx.getMuseDrawerBounds?.();
      return { ok: true, drawerWidth: db?.width || ctx.getMuseDrawerWidth?.() || 0, drawerRightOffset: db?.rightOffset || 0, drawerY: Number(db?.y) || 0, status: getMuseStatus() };
    }
    if (act === 'openLogin') {
      return { ok: true, url: MUSE_ORIGIN };
    }
    if (act === 'startSetupLogin') {
      if (getMuseConfig().enabled === false) {
        updateMuseConfig({ enabled: true });
      }
      if (typeof ctx.openMuseDrawer === 'function') {
        ctx.openMuseDrawer();
      } else {
        ctx.toggleExtDrawer?.({ forceOpen: true, allowWhenDisabled: true });
      }
      ctx.syncMuseLanguage?.();
      if (!getMuseConfig().configured) startPostLoginWatch();
      const db = ctx.getMuseDrawerBounds?.();
      const drawerWidth = db?.width || ctx.getMuseDrawerWidth?.() || 0;
      const drawerRightOffset = db?.rightOffset || 0;
      const drawerY = Number(db?.y) || 0;
      return { ok: true, drawerWidth, drawerRightOffset, drawerY, status: getMuseStatus() };
    }
    if (act === 'finishLoginManual') {
      closeLoginWindow();
      stopPostLoginWatch();
      await reopenFreshMuseDrawer(180);
      await syncMuseConfiguredFromSession();
      const db = ctx.getMuseDrawerBounds?.();
      ctx.sendMain?.('muse-setup-event', { step: 'logged-in', drawerWidth: db?.width || ctx.getMuseDrawerWidth?.() || 0, drawerRightOffset: db?.rightOffset || 0, drawerY: Number(db?.y) || 0 });
      return { ok: true };
    }
    if (act === 'verifyDemo') {
      const hit = ctx.findMuseExtension?.();
      if (!hit) return { ok: false, installed: false, error: 'extension_missing' };
      try { ctx.openMuseDrawer?.(); } catch {}
      try { ctx.syncMuseLanguage?.(); } catch {}
      const signedIn = await hasMuseAuthSession();
      return {
        ok: true,
        installed: true,
        version: hit.version || '',
        signedIn,
      };
    }
    if (act === 'completeSetup') {
      stopPostLoginWatch();
      updateMuseConfig({ configured: true, enabled: true, loginResetEpoch: MUSE_LOGIN_RESET_EPOCH });
      try { ctx.syncMuseLanguage?.(); } catch {}
      ctx.sendMain?.('muse-setup-event', { step: 'completed' });
      return { ok: true, status: getMuseStatus() };
    }
    if (act === 'logoutAndReset') {
      stopPostLoginWatch();
      await clearMuseLoginData();
      updateMuseConfig({ configured: false, drawerPos: null, cachedAvatar: '', loginResetEpoch: MUSE_LOGIN_RESET_EPOCH });
      ctx.sendMain?.('muse-setup-event', { step: 'reset' });
      return { ok: true, status: getMuseStatus() };
    }
    if (act === 'reloadExtension') {
      const hit = ctx.findMuseExtension?.();
      if (!hit || !hit.path) {
        return { ok: false, error: '未检测到已安装的 Muse 扩展' };
      }
      try { ctx.closeExtPopupView?.(); } catch {}
      try {
        const ses = session.fromPartition(ctx.PARTITION);
        if (ses?.extensions) {
          try { ses.extensions.removeExtension(hit.id); } catch {}
          await ses.extensions.loadExtension(hit.path, { allowFileAccess: true });
        }
        const cfg = getMuseConfig();
        if (cfg.enabled !== false && cfg.prewarmOnStartup !== false) {
          setTimeout(() => { try { ctx.prewarmMuseDrawer?.(); } catch {} }, 450);
        }
        return { ok: true, status: getMuseStatus() };
      } catch (e) {
        return { ok: false, error: String(e?.message || e) };
      }
    }
    if (act === 'resetPermissions') {
      const config = updateMuseConfig({ permissions: { ...DEFAULT_MUSE_PERMS } });
      return { ok: true, config };
    }
    return { ok: false, error: `未知操作: ${act}` };
  }

  ipcMain.handle('muse:status', async e => {
    ctx.assertMainSender?.(e);
    if (!getMuseConfig().configured) {
      await syncMuseConfiguredFromSession();
    }
    return getMuseStatus();
  });
  ipcMain.handle('muse:update', (e, patch) => {
    ctx.assertMainSender?.(e);
    return updateMuseConfig(patch);
  });
  ipcMain.handle('muse:action', async (e, action, payload) => {
    ctx.assertMainSender?.(e);
    return await runMuseAction(action, payload);
  });

  Object.assign(ctx, {
    DEFAULT_MUSE_CONFIG,
    DEFAULT_MUSE_PERMS,
    MUSE_LOGIN_RESET_EPOCH,
    MUSE_PROFILE_ID,
    MUSE_PROFILE_PARTITION,
    getMuseConfig,
    ensureMuseProfile,
    getMuseProfileId,
    updateMuseConfig,
    markMuseConfiguredIfNeeded,
    syncMuseConfiguredFromSession,
    clearMuseLoginData,
    hasMuseAuthSession,
    ensureOneTimeLoginReset,
    mapCdpToMusePerm,
    checkMuseCdpPermission,
    getMuseStatus,
    runMuseAction,
  });
}

module.exports = {
  DEFAULT_MUSE_CONFIG,
  DEFAULT_MUSE_PERMS,
  MUSE_LOGIN_RESET_EPOCH,
  MUSE_PROFILE_ID,
  MUSE_PROFILE_PARTITION,
  mapCdpToMusePerm,
  normalizeMuseConfig,
  initMuseAssistant,
};

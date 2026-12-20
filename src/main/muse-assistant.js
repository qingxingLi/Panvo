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
    permissions: normalizePermissions(src.permissions),
  };
}

function mapCdpToMusePerm(method) {
  const m = String(method || '').trim();
  if (!m) return 'readPage';
  if (m.startsWith('Fetch.') || m.startsWith('WebAuthn.') || m === 'Network.setBypassServiceWorker') return 'intercept';
  if (m.startsWith('Input.') || m === 'Runtime.getProperties') return 'interact';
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
    || m.startsWith('Network.')
  ) {
    return 'capture';
  }
  return 'readPage';
}

function initMuseAssistant(ctx) {
  let loginWin = null;
  let loginPollTimer = null;

  function stopLoginWatch() {
    if (loginPollTimer) { clearInterval(loginPollTimer); loginPollTimer = null; }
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
      const origins = [];
      for (const d of MUSE_DOMAINS) {
        origins.push('https://' + d, 'https://www.' + d, 'https://app.' + d);
      }
      const hit = ctx.findMuseExtension?.();
      if (hit?.id) origins.push(`chrome-extension://${hit.id}`);
      for (const origin of origins) {
        try {
          await ses.clearStorageData({
            origin,
            storages: ['cookies', 'localstorage', 'indexdb', 'websql', 'serviceworkers', 'cachestorage'],
          });
        } catch {}
      }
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
      if (!ses) return false;
      const allCookies = await ses.cookies.get({});
      return allCookies.some(c => {
        const dom = String(c.domain || '').replace(/^\./, '').toLowerCase();
        const name = String(c.name || '').toLowerCase();
        const isMuseDom = MUSE_DOMAINS.some(d => dom === d || dom.endsWith('.' + d));
        if (!isMuseDom) return false;
        return /(token|session|auth|sid|uid|clerk|supabase|__session|muse)/i.test(name);
      });
    } catch {
      return false;
    }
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

    const completeLogin = () => {
      if (completed) return;
      completed = true;
      closeLoginWindow();
      setTimeout(() => {
        try { ctx.openMuseDrawer?.(); } catch {}
        try { ctx.syncMuseLanguage?.(); } catch {}
        ctx.sendMain?.('muse-setup-event', { step: 'logged-in' });
      }, 220);
    };

    const checkSignedIn = async () => {
      if (completed || !loginWin || loginWin.isDestroyed()) return;
      const url = String(loginWin.webContents.getURL() || '');
      const onAuthPage = /\/(login|signin|sign-in|auth|oauth|sso|register|signup)(\/|\?|$)/i.test(url);
      if (onAuthPage) return;
      const onMuse = MUSE_DOMAINS.some(d => url.includes(d));
      if (!onMuse) return;
      const hasCookie = await hasMuseAuthSession();
      if (hasCookie) {
        try {
          const looksSignedIn = await loginWin.webContents.executeJavaScript(`(() => {
            const txt = (document.body?.innerText || '').slice(0, 1200);
            if (/\\b(sign in|log in|continue with google)\\b/i.test(txt) && !document.querySelector('textarea,[contenteditable=\"true\"]')) return false;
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
        reason: `MUSE_PERMISSION_DENIED: 「${meta.label}」已在 设置 → AI 协同 → AI 助理 中设为拒绝`,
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
      return { ok: true, status: getMuseStatus() };
    }
    if (act === 'openLogin') {
      return { ok: true, url: MUSE_ORIGIN };
    }
    if (act === 'startSetupLogin') {
      return startMuseLoginFlow();
    }
    if (act === 'finishLoginManual') {
      closeLoginWindow();
      try { ctx.openMuseDrawer?.(); } catch {}
      try { ctx.syncMuseLanguage?.(); } catch {}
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
      updateMuseConfig({ configured: true, enabled: true, loginResetEpoch: MUSE_LOGIN_RESET_EPOCH });
      try { ctx.syncMuseLanguage?.(); } catch {}
      return { ok: true, status: getMuseStatus() };
    }
    if (act === 'logoutAndReset') {
      await clearMuseLoginData();
      updateMuseConfig({ configured: false, loginResetEpoch: MUSE_LOGIN_RESET_EPOCH });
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
        if (cfg.configured && cfg.enabled !== false) {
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

  ipcMain.handle('muse:status', e => {
    ctx.assertMainSender?.(e);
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
    clearMuseLoginData,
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

'use strict';

const { BrowserWindow, ipcMain, session } = require('electron');
const { readExtIconDataUrl } = require('./muse-side-panel-ui');
const { getSidePanelPathFromManifest } = require('./cws-crx');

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
const AI_CONTAINER_COLORS = ['#af52de', '#007aff', '#34c759', '#ff9500', '#ff2d55', '#5856d6', '#32ade6', '#ff3b30'];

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
  extensionId: '',
  profileId: '',
  assistants: [],
  loginResetEpoch: 0,
  useIsolatedContainer: true,
  prewarmOnStartup: false,
  shortcut: 'Alt+Shift+M',
  defaultSize: 'compact',
  minimizeOnBlankClick: true,
  hideInnerStatusBar: true,
  orbPos: null,
  drawerPos: null,
  cachedAvatar: '',
  permissions: { ...DEFAULT_MUSE_PERMS },
  permissionsByProfile: {},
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

function normalizePermissionsByProfile(rawMap) {
  const out = {};
  if (rawMap && typeof rawMap === 'object' && !Array.isArray(rawMap)) {
    for (const [pid, perms] of Object.entries(rawMap)) {
      const k = String(pid || '').trim();
      if (k && perms && typeof perms === 'object') {
        out[k] = normalizePermissions(perms);
      }
    }
  }
  return out;
}

function normalizeAssistantsList(rawList, legacyExtId, legacyProfileId, legacyUseIso, legacySrc = {}) {
  const seen = new Set();
  const out = [];
  const normPos = (p) => (p && typeof p === 'object' && Number.isFinite(Number(p.x)) && Number.isFinite(Number(p.y))
    ? { x: Math.round(Number(p.x)), y: Math.round(Number(p.y)) }
    : null);
  const normAv = (v) => (typeof v === 'string' && v.startsWith('data:image/') && v.length < 300000 ? v : '');
  if (Array.isArray(rawList)) {
    for (const item of rawList) {
      if (!item || typeof item !== 'object') continue;
      const extId = String(item.extensionId || '').trim();
      if (!extId || seen.has(extId)) continue;
      seen.add(extId);
      out.push({
        extensionId: extId,
        name: typeof item.name === 'string' ? item.name.trim() : '',
        profileId: typeof item.profileId === 'string' ? item.profileId.trim() : '',
        useIsolatedContainer: item.useIsolatedContainer !== false,
        enabled: item.enabled !== false,
        defaultSize: VALID_SIZES.has(item.defaultSize) ? item.defaultSize : (VALID_SIZES.has(legacySrc.defaultSize) ? legacySrc.defaultSize : 'compact'),
        minimizeOnBlankClick: item.minimizeOnBlankClick !== undefined ? !!item.minimizeOnBlankClick : (legacySrc.minimizeOnBlankClick !== undefined ? !!legacySrc.minimizeOnBlankClick : true),
        keepAlive: item.keepAlive !== undefined ? !!item.keepAlive : true,
        prewarmOnStartup: item.prewarmOnStartup !== undefined ? !!item.prewarmOnStartup : (legacySrc.prewarmOnStartup !== undefined ? !!legacySrc.prewarmOnStartup : false),
        hideInnerStatusBar: item.hideInnerStatusBar !== undefined ? !!item.hideInnerStatusBar : (legacySrc.hideInnerStatusBar !== undefined ? !!legacySrc.hideInnerStatusBar : true),
        avatar: normAv(item.avatar),
        orbPos: normPos(item.orbPos),
        drawerPos: normPos(item.drawerPos),
        addedAt: Number.isFinite(Number(item.addedAt)) ? Number(item.addedAt) : 0,
      });
    }
    return out;
  }
  if (legacyExtId) {
    out.push({
      extensionId: legacyExtId,
      name: '',
      profileId: legacyProfileId || '',
      useIsolatedContainer: legacyUseIso !== false,
      enabled: true,
      defaultSize: VALID_SIZES.has(legacySrc.defaultSize) ? legacySrc.defaultSize : 'compact',
      minimizeOnBlankClick: legacySrc.minimizeOnBlankClick !== undefined ? !!legacySrc.minimizeOnBlankClick : true,
      keepAlive: true,
      prewarmOnStartup: legacySrc.prewarmOnStartup !== undefined ? !!legacySrc.prewarmOnStartup : false,
      hideInnerStatusBar: legacySrc.hideInnerStatusBar !== undefined ? !!legacySrc.hideInnerStatusBar : true,
      avatar: '',
      orbPos: null,
      drawerPos: null,
      addedAt: 0,
    });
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
  const legacyExtId = typeof src.extensionId === 'string' ? src.extensionId.trim() : '';
  const legacyProfileId = typeof src.profileId === 'string' ? src.profileId.trim() : '';
  const legacyUseIso = src.useIsolatedContainer !== undefined ? !!src.useIsolatedContainer : DEFAULT_MUSE_CONFIG.useIsolatedContainer;
  const assistants = normalizeAssistantsList(src.assistants, legacyExtId, legacyProfileId, legacyUseIso, src);
  const primary = assistants.find(a => a.enabled !== false) || assistants[0] || null;
  const extensionId = primary?.extensionId || legacyExtId;
  const profileId = primary?.profileId || legacyProfileId;
  return {
    configured: Boolean(src.configured || assistants.length > 0),
    enabled: src.enabled !== undefined ? !!src.enabled : DEFAULT_MUSE_CONFIG.enabled,
    extensionId,
    profileId,
    assistants,
    loginResetEpoch: Number.isFinite(Number(src.loginResetEpoch)) ? Number(src.loginResetEpoch) : 0,
    useIsolatedContainer: legacyUseIso,
    prewarmOnStartup: src.prewarmOnStartup !== undefined ? !!src.prewarmOnStartup : DEFAULT_MUSE_CONFIG.prewarmOnStartup,
    shortcut,
    defaultSize: VALID_SIZES.has(src.defaultSize) ? src.defaultSize : DEFAULT_MUSE_CONFIG.defaultSize,
    minimizeOnBlankClick: src.minimizeOnBlankClick !== undefined ? !!src.minimizeOnBlankClick : DEFAULT_MUSE_CONFIG.minimizeOnBlankClick,
    hideInnerStatusBar: src.hideInnerStatusBar !== undefined ? !!src.hideInnerStatusBar : DEFAULT_MUSE_CONFIG.hideInnerStatusBar,
    orbPos,
    drawerPos,
    cachedAvatar: (typeof src.cachedAvatar === 'string' && src.cachedAvatar.startsWith('data:image/') && src.cachedAvatar.length < 300000) ? src.cachedAvatar : '',
    permissions: normalizePermissions(src.permissions),
    permissionsByProfile: normalizePermissionsByProfile(src.permissionsByProfile),
  };
}

function isMuseAssistantEnabled(cfg, museExtId = '') {
  const c = cfg && typeof cfg === 'object' ? cfg : {};
  if (c.enabled === false) return false;
  const list = Array.isArray(c.assistants) ? c.assistants : [];
  if (list.length > 0) {
    const wantId = String(museExtId || '').trim();
    if (!wantId) return false;
    const hit = list.find(a => a && a.extensionId === wantId);
    return Boolean(hit && hit.enabled !== false);
  }
  return Boolean(c.configured);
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
  let signingInActive = false;

  function stopLoginWatch() {
    if (loginPollTimer) { clearInterval(loginPollTimer); loginPollTimer = null; }
  }
  function stopPostLoginWatch() {
    if (postLoginWatchTimer) { clearInterval(postLoginWatchTimer); postLoginWatchTimer = null; }
  }
  function computeAuthState(installed, cfg) {
    if (!installed) return 'not_installed';
    if (cfg.configured) return 'ready';
    return signingInActive ? 'signing_in' : 'signed_out';
  }
  function onMuseAuthVerified() {
    const wasConfigured = getMuseConfig().configured;
    const wasSigningIn = signingInActive;
    signingInActive = false;
    stopPostLoginWatch();
    closeLoginWindow();
    try { ctx.stopMuseShellLoginPoll?.(); } catch {}
    updateMuseConfig({ configured: true, enabled: true, loginResetEpoch: MUSE_LOGIN_RESET_EPOCH });
    try { ctx.openMuseDrawer?.(); } catch {}
    try { ctx.syncMuseLanguage?.(); } catch {}
    if (!wasConfigured || wasSigningIn) {
      const db = ctx.getMuseDrawerBounds?.();
      ctx.sendMain?.('muse-setup-event', {
        step: 'completed',
        authState: 'ready',
        status: getMuseStatus(),
        drawerWidth: db?.width || ctx.getMuseDrawerWidth?.() || 0,
        drawerRightOffset: db?.rightOffset || 0,
        drawerY: Number(db?.y) || 0,
      });
    }
    return getMuseStatus();
  }
  function onMuseWebTabLoaded(wc) {
    if (!wc || wc.isDestroyed()) return;
    if (getMuseConfig().configured && !signingInActive) return;
    const u = String(wc.getURL?.() || '');
    if (/\/(login|signin|sign-in|auth|oauth|sso|register|signup)(\/|\?|$)/i.test(u)) return;
    Promise.resolve(ctx.triggerMuseAuthSync?.()).catch(() => false).then(() => {
      setTimeout(async () => {
        if (getMuseConfig().configured && !signingInActive) return;
        try {
          const signedIn = Boolean(await ctx.isMuseDrawerSignedIn?.());
          if (signedIn) onMuseAuthVerified();
        } catch {}
      }, 900);
    });
  }
  function startPostLoginWatch() {
    stopPostLoginWatch();
    if (getMuseConfig().configured) return;
    const startedAt = Date.now();
    const maxMs = 10 * 60 * 1000;
    let checking = false;
    let lastSyncAt = 0;
    let webSignedInSince = 0;
    let didFallbackReload = false;
    postLoginWatchTimer = setInterval(async () => {
      if (checking) return;
      if (getMuseConfig().configured || Date.now() - startedAt > maxMs) {
        if (Date.now() - startedAt > maxMs) signingInActive = false;
        stopPostLoginWatch();
        return;
      }
      checking = true;
      try {
        const drawerSignedIn = Boolean(await ctx.isMuseDrawerSignedIn?.());
        if (drawerSignedIn) {
          onMuseAuthVerified();
          return;
        }
        const webSignedIn = Boolean(await ctx.isMuseWebWindowSignedIn?.());
        if (webSignedIn) {
          const now = Date.now();
          if (!webSignedInSince) webSignedInSince = now;
          if (now - lastSyncAt > 2200) {
            lastSyncAt = now;
            await ctx.triggerMuseAuthSync?.();
          }
          if (!didFallbackReload && now - webSignedInSince > 4500) {
            didFallbackReload = true;
            await reopenFreshMuseDrawer(180);
          }
        } else {
          webSignedInSince = 0;
        }
      } catch {} finally {
        checking = false;
      }
    }, 1000);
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

  function resolveInstalledExtById(extId) {
    const id = String(extId || '').trim();
    if (!id) return null;
    try {
      const ses = session.fromPartition(ctx.PARTITION);
      const exts = typeof ses?.extensions?.getAllExtensions === 'function'
        ? ses.extensions.getAllExtensions()
        : (typeof ses?.getAllExtensions === 'function' ? ses.getAllExtensions() : []);
      const hit = (exts || []).find(e => e && e.id === id);
      if (!hit) return null;
      const m = hit.manifest || {};
      const spPath = getSidePanelPathFromManifest(m, hit.path) || m.sidebar_action?.default_panel || '';
      const popPath = m.action?.default_popup || m.browser_action?.default_popup || '';
      const isMuse = typeof ctx.isMuseExtension === 'function'
        ? !!ctx.isMuseExtension(hit)
        : /muse/i.test(String(hit.name || ''));
      return {
        id: hit.id,
        name: hit.name || m.name || hit.id,
        version: hit.version || m.version || '',
        path: hit.path || '',
        icon: readExtIconDataUrl(hit),
        hasSidePanel: !!spPath,
        sidePanelUrl: spPath ? `chrome-extension://${hit.id}/${String(spPath).replace(/^\/+/, '')}` : '',
        popupUrl: popPath ? `chrome-extension://${hit.id}/${String(popPath).replace(/^\/+/, '')}` : '',
        isMuse,
      };
    } catch {
      return null;
    }
  }

  function resolveAssistantExtension(extIdOrNull = '') {
    const wantId = String(extIdOrNull || '').trim();
    if (wantId) return resolveInstalledExtById(wantId);
    const cfg = getMuseConfig();
    const list = Array.isArray(cfg.assistants) ? cfg.assistants : [];
    const picked = list.find(a => a && a.enabled !== false && a.extensionId) || list[0] || null;
    if (picked?.extensionId) return resolveInstalledExtById(picked.extensionId);
    if (cfg.extensionId) return resolveInstalledExtById(cfg.extensionId);
    if (cfg.configured) {
      const muse = ctx.findMuseExtension?.() || null;
      if (muse) return { ...muse, hasSidePanel: true, isMuse: true };
    }
    return null;
  }

  function ensureMuseProfile() {
    if (!ctx.store) return MUSE_PROFILE_ID;
    if (!Array.isArray(ctx.store.profiles)) ctx.store.profiles = [];
    if (!ctx.store.profiles.some(p => p && p.id === MUSE_PROFILE_ID)) {
      ctx.store.profiles.push({
        id: MUSE_PROFILE_ID,
        name: 'AI 助理',
        color: AI_CONTAINER_COLORS[0],
        kind: 'ai',
        avatar: 'preset:ai',
        partition: MUSE_PROFILE_PARTITION,
        ownerClientId: 'muse',
      });
      try { ctx.saveStore?.(); } catch {}
    }
    return MUSE_PROFILE_ID;
  }

  function ensureAssistantProfile(ext) {
    if (!ext || ext.isMuse) return ensureMuseProfile();
    const pid = 'ai_ext_' + String(ext.id).toLowerCase().slice(0, 12);
    if (!ctx.store) return pid;
    if (!Array.isArray(ctx.store.profiles)) ctx.store.profiles = [];
    if (!ctx.store.profiles.some(p => p && p.id === pid)) {
      const aiCount = ctx.store.profiles.filter(p => p && (p.kind === 'ai' || p.id === MUSE_PROFILE_ID)).length;
      const color = AI_CONTAINER_COLORS[aiCount % AI_CONTAINER_COLORS.length];
      const baseName = String(ext.name || 'AI 插件').trim().slice(0, 18) || 'AI 插件';
      ctx.store.profiles.push({
        id: pid,
        name: `${baseName} 助理`,
        color,
        kind: 'ai',
        avatar: 'preset:ai',
        partition: 'persist:cayo_prof_' + pid,
        ownerClientId: 'ext_' + String(ext.id).toLowerCase().slice(0, 12),
      });
      try { ctx.saveStore?.(); } catch {}
    }
    return pid;
  }

  function resolveAssistantContext(extIdOrNull = '') {
    const cfg = getMuseConfig();
    const list = Array.isArray(cfg.assistants) ? cfg.assistants : [];
    const wantId = String(extIdOrNull || '').trim();
    const entry = wantId
      ? (list.find(a => a && a.extensionId === wantId) || null)
      : (list.find(a => a && a.enabled !== false && a.extensionId) || list[0] || null);
    const ext = resolveInstalledExtById(wantId || entry?.extensionId || cfg.extensionId || '')
      || (!wantId && cfg.configured ? (ctx.findMuseExtension?.() ? { ...ctx.findMuseExtension(), hasSidePanel: true, isMuse: true } : null) : null);
    const useIso = entry ? (entry.useIsolatedContainer !== false) : (cfg.useIsolatedContainer !== false);
    let profileId = '';
    if (useIso) {
      if (ext) {
        profileId = ensureAssistantProfile(ext);
      } else if (entry?.profileId && ctx.store?.profiles?.some(p => p && p.id === entry.profileId)) {
        profileId = entry.profileId;
      } else if (cfg.profileId && ctx.store?.profiles?.some(p => p && p.id === cfg.profileId)) {
        profileId = cfg.profileId;
      } else {
        profileId = ensureMuseProfile();
      }
    }
    const profObj = profileId ? (ctx.store?.profiles || []).find(p => p && p.id === profileId) : null;
    return {
      extensionId: ext?.id || entry?.extensionId || wantId || cfg.extensionId || '',
      name: ext?.name || entry?.name || profObj?.name || 'AI 助理',
      isMuse: Boolean(ext?.isMuse),
      profileId,
      partition: profObj?.partition || (profileId ? ('persist:cayo_prof_' + profileId) : ''),
      ownerClientId: profObj?.ownerClientId || (ext && !ext.isMuse ? ('ext_' + String(ext.id).toLowerCase().slice(0, 12)) : 'muse'),
      color: profObj?.color || AI_CONTAINER_COLORS[0],
      useIsolatedContainer: useIso,
      enabled: entry ? (entry.enabled !== false) : (cfg.enabled !== false),
      ext,
    };
  }

  const AI_LOGIN_EXEMPT_RE = /(?:^|\.)(?:muse\.ai|museai\.com|ecto1\.ai|meta\.com|facebook\.com|instagram\.com)$/i;
  function extractExtIdFromUrl(rawUrl) {
    const m = String(rawUrl || '').trim().match(/^chrome-extension:\/\/([a-z0-9_-]{8,64})(?:\/|$)/i);
    return m ? m[1].toLowerCase() : '';
  }
  function resolveExtensionTabContainer(details = {}) {
    const u = String(details?.url || 'about:blank');
    const isExtPage = u.startsWith('chrome-extension://');
    const museExt = ctx.findMuseExtension?.() || null;
    const museId = String(museExt?.id || '').toLowerCase();
    let callerExtId = String(details?.extension?.id || details?.extensionId || '').trim().toLowerCase();
    if (!callerExtId) {
      try {
        const openerWc = details?.openerTab;
        const senderWc = details?.sender;
        const candidateUrls = [
          openerWc && !openerWc.isDestroyed?.() ? openerWc.getURL?.() : '',
          senderWc && !senderWc.isDestroyed?.() ? (senderWc.getURL?.() || senderWc.scope || '') : '',
          ctx.extPopupView && !ctx.extPopupView.webContents?.isDestroyed?.() ? ctx.extPopupView.webContents.getURL?.() : '',
        ];
        for (const cu of candidateUrls) {
          const extracted = extractExtIdFromUrl(cu);
          if (extracted) { callerExtId = extracted; break; }
        }
      } catch {}
    }
    if (!callerExtId && typeof ctx.getActiveAiSlotExtId === 'function') {
      callerExtId = String(ctx.getActiveAiSlotExtId() || '').trim().toLowerCase();
    }
    let installedExt = callerExtId ? resolveInstalledExtById(callerExtId) : null;
    if (!installedExt && callerExtId && museExt && museId === callerExtId) {
      installedExt = { ...museExt, isMuse: true };
    }
    if (!installedExt && callerExtId && typeof ctx.getAllExtensions === 'function') {
      const raw = (ctx.getAllExtensions() || []).find(e => e && String(e.id || '').toLowerCase() === callerExtId);
      if (raw) {
        installedExt = {
          id: raw.id,
          name: raw.name || raw.manifest?.name || raw.id,
          isMuse: Boolean(museId && museId === callerExtId),
        };
      }
    }
    if (!installedExt) {
      return {
        fromExtension: false,
        extensionId: '',
        isMuse: false,
        isAiTab: false,
        profId: undefined,
        aiPart: undefined,
        ownerClientId: '',
        ownerClientName: '',
        ownerColor: '',
      };
    }
    const isMuse = Boolean(installedExt.isMuse || (museId && String(installedExt.id || '').toLowerCase() === museId));
    const isIsolatedAi = isMuse || (typeof ctx.isIsolatedAiExtension === 'function' ? Boolean(ctx.isIsolatedAiExtension(installedExt.id)) : true);
    let targetHost = '';
    try { targetHost = new URL(u).hostname.toLowerCase(); } catch {}
    const isLoginExempt = Boolean(targetHost && AI_LOGIN_EXEMPT_RE.test(targetHost));
    if (isExtPage || isLoginExempt || !isIsolatedAi) {
      return {
        fromExtension: true,
        extensionId: installedExt.id,
        isMuse,
        isAiTab: false,
        profId: undefined,
        aiPart: undefined,
        ownerClientId: '',
        ownerClientName: '',
        ownerColor: '',
      };
    }
    const asstCtx = resolveAssistantContext(installedExt.id);
    const profId = asstCtx.useIsolatedContainer ? (asstCtx.profileId || undefined) : undefined;
    const isAiTab = Boolean(profId);
    const aiPart = isAiTab ? (asstCtx.partition || ('persist:cayo_prof_' + profId)) : undefined;
    return {
      fromExtension: true,
      extensionId: installedExt.id,
      isMuse,
      isAiTab,
      profId,
      aiPart,
      ownerClientId: isAiTab ? (asstCtx.ownerClientId || (isMuse ? 'muse' : ('ext_' + String(installedExt.id).toLowerCase().slice(0, 12)))) : '',
      ownerClientName: isAiTab ? (asstCtx.name || installedExt.name || (isMuse ? 'Muse' : 'AI 助理')) : '',
      ownerColor: isAiTab ? (asstCtx.color || AI_CONTAINER_COLORS[0]) : '',
    };
  }

  function getMuseProfileId(extIdOrNull = '') {
    const ctxInfo = resolveAssistantContext(extIdOrNull);
    return ctxInfo.useIsolatedContainer ? ctxInfo.profileId : '';
  }

  function updateMuseConfig(patch = {}) {
    if (!ctx.store.settings || typeof ctx.store.settings !== 'object') {
      ctx.store.settings = {};
    }
    const cur = getMuseConfig();
    const p = patch && typeof patch === 'object' ? patch : {};
    const nextByProfile = { ...(cur.permissionsByProfile || {}) };
    if (p.permissionsByProfile && typeof p.permissionsByProfile === 'object' && !Array.isArray(p.permissionsByProfile)) {
      for (const [pid, perms] of Object.entries(p.permissionsByProfile)) {
        const k = String(pid || '').trim();
        if (k && perms && typeof perms === 'object') {
          nextByProfile[k] = normalizePermissions({ ...(nextByProfile[k] || cur.permissions), ...perms });
        }
      }
    }
    let nextTopPerms = { ...cur.permissions };
    const scopedPid = typeof p.profileId === 'string' && p.permissions ? p.profileId.trim() : '';
    if (p.resetPermissionsProfileId) {
      const rpid = String(p.resetPermissionsProfileId).trim();
      if (rpid) {
        nextByProfile[rpid] = { ...DEFAULT_MUSE_PERMS };
        if (!cur.profileId || cur.profileId === rpid) nextTopPerms = { ...DEFAULT_MUSE_PERMS };
      }
    }
    if (scopedPid && p.permissions && typeof p.permissions === 'object') {
      nextByProfile[scopedPid] = normalizePermissions({ ...(nextByProfile[scopedPid] || cur.permissions), ...p.permissions });
      if (!cur.profileId || cur.profileId === scopedPid) {
        nextTopPerms = { ...nextTopPerms, ...p.permissions };
      }
    } else if (p.permissions && typeof p.permissions === 'object') {
      nextTopPerms = { ...cur.permissions, ...p.permissions };
    }
    const cleanPatch = { ...p };
    if (scopedPid) delete cleanPatch.profileId;
    delete cleanPatch.resetPermissionsProfileId;
    const nextRaw = {
      ...cur,
      ...cleanPatch,
      permissions: nextTopPerms,
      permissionsByProfile: nextByProfile,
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

  async function isMuseSignedIn() {
    let signedIn = false;
    try {
      signedIn = Boolean(await ctx.isMuseDrawerSignedIn?.());
    } catch {}
    if (!signedIn && typeof ctx.isMuseWebWindowSignedIn === 'function') {
      try {
        signedIn = Boolean(await ctx.isMuseWebWindowSignedIn());
      } catch {}
    } else if (!signedIn) {
      try {
        signedIn = await hasMuseAuthSession();
      } catch {}
    }
    return signedIn;
  }

  async function syncMuseConfiguredFromSession() {
    if (getMuseConfig().configured) return true;
    const signedIn = await isMuseSignedIn();
    if (signedIn) {
      markMuseConfiguredIfNeeded();
      return true;
    }
    return false;
  }

  async function clearMuseLoginData() {
    closeLoginWindow();
    ctx._museAllowSubFrame = false;
    // 1) Close any open Muse web windows so in-memory SPAs cannot keep refreshing cookies or fake signed-in DOM
    if (ctx.wins && typeof ctx.wins.values === 'function') {
      for (const tab of [...ctx.wins.values()]) {
        try {
          const u = String(tab?.view?.webContents?.getURL?.() || tab?.url || '');
          let host = '';
          try { host = new URL(u).hostname.toLowerCase(); } catch {}
          if (host && MUSE_DOMAINS.some(d => host === d || host.endsWith('.' + d))) {
            ctx.closeWin?.(tab.id);
          }
        } catch {}
      }
    }
    // 2) Clear chrome.storage.local & session inside live Muse drawer (wipes panvo-shim __panvo_sess__:muse.pairing)
    try {
      const pwc = ctx.extPopupView?.webContents;
      if (pwc && !pwc.isDestroyed()) {
        await pwc.executeJavaScript(`(async () => {
          try { await chrome?.storage?.session?.clear?.(); } catch {}
          try { await chrome?.storage?.local?.clear?.(); } catch {}
        })()`).catch(() => {});
      }
    } catch {}
    try { ctx.closeExtPopupView?.(); } catch {}
    const ses = session.fromPartition(ctx.PARTITION);
    if (ses) {
      const originSet = new Set();
      for (const d of MUSE_DOMAINS) {
        originSet.add('https://' + d);
        originSet.add('https://www.' + d);
        originSet.add('https://app.' + d);
        originSet.add('https://chat.' + d);
        originSet.add('https://auth.' + d);
        originSet.add('https://accounts.' + d);
        originSet.add('https://production.' + d);
        originSet.add('https://hatch.' + d);
      }
      try {
        const allCookies = await ses.cookies.get({});
        for (const c of allCookies) {
          const dom = String(c.domain || '').replace(/^\./, '').toLowerCase();
          if (MUSE_DOMAINS.some(d => dom === d || dom.endsWith('.' + d))) {
            const proto = c.secure ? 'https://' : 'http://';
            originSet.add(`${proto}${dom}`);
            const url = `${proto}${dom}${c.path || '/'}`;
            try { await ses.cookies.remove(url, c.name); } catch {}
          }
        }
      } catch {}
      await Promise.allSettled([...originSet].map(origin => ses.clearStorageData({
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
        if (/^(hatch_sess|__session)$/i.test(name)) return true;
        if (/(csrf|xsrf|anon|anonymous|guest|visitor|device|telemetry|analytics|consent|pref|__cf|state|nonce|verifier|pkce|oauth|login|signin)/i.test(name)) return false;
        return /(hatch_sess|__session|access_token|refresh_token|id_token|supabase.*auth)/i.test(name);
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

  const sessionCrossContainerAllows = new Set();

  async function checkMuseCdpPermission({
    method,
    toolName = '',
    winId = null,
    summary = '',
    clientId = 'ext_bridge',
    clientName = 'AI 插件助理 (扩展桥接)',
    forceAsk = false,
    crossContainerOwner = '',
    profileId = '',
    extensionId = '',
  } = {}) {
    const cfg = getMuseConfig();
    const asstCtx = resolveAssistantContext(extensionId || '');
    const activePid = String(profileId || asstCtx?.profileId || '').trim();
    const perms = (activePid && cfg.permissionsByProfile && cfg.permissionsByProfile[activePid]) || cfg.permissions;
    const permKey = mapCdpToMusePerm(method);
    const meta = PERM_META[permKey] || { label: permKey, toolName: 'browser_eval' };
    const effectiveToolName = String(toolName || meta.toolName || '').trim();
    const museMode = perms[permKey] || DEFAULT_MUSE_PERMS[permKey] || 'ask';
    const mcpMode = (effectiveToolName && typeof ctx.mcpManager?.getEffectiveToolPermission === 'function')
      ? ctx.mcpManager.getEffectiveToolPermission(effectiveToolName, activePid)
      : 'allow';
    const rank = { allow: 0, ask: 1, deny: 2 };
    const stricterMode = (rank[mcpMode] || 0) > (rank[museMode] || 0) ? mcpMode : museMode;
    const crossAllowKey = (forceAsk && winId != null)
      ? `${clientId || 'ext_bridge'}|${activePid || 'default'}|${winId}`
      : '';
    const crossAlreadyAllowed = !!(crossAllowKey && sessionCrossContainerAllows.has(crossAllowKey));
    const effectiveForceAsk = forceAsk && !crossAlreadyAllowed;
    const mode = effectiveForceAsk ? 'ask' : stricterMode;
    const assistantName = asstCtx?.name || 'AI 助理';

    if (!effectiveForceAsk && mode === 'allow') {
      return { allowed: true, permKey, mode: crossAlreadyAllowed ? 'allow_session' : mode };
    }
    if (!effectiveForceAsk && mode === 'deny') {
      return {
        allowed: false,
        permKey,
        mode,
        reason: `MUSE_PERMISSION_DENIED: 「${meta.label}」已在 设置 → 隐私与安全 → 多账号隔离容器 → AI 权限管理 中设为拒绝`,
      };
    }

    if (!effectiveForceAsk && mode === 'ask' && (crossAlreadyAllowed || ctx.mcpManager?.hasSessionToolAllow?.(clientId, activePid, effectiveToolName))) {
      return { allowed: true, permKey, mode: 'allow_session' };
    }

    const label = effectiveForceAsk
      ? `${assistantName} · 跨容器操作 (${crossContainerOwner || '其他 AI'})`
      : `${assistantName} · ${meta.label}`;
    const promptSummary = summary || (effectiveForceAsk
      ? `${assistantName} 请求跨容器操作「${crossContainerOwner || '其他 AI'}」的窗口 #${winId} (${method})`
      : `${assistantName} 请求执行 ${method}`);

    if (typeof ctx.mcpManager?.requestBridgeApproval === 'function') {
      const res = await ctx.mcpManager.requestBridgeApproval({
        clientId,
        clientName,
        winId,
        profileId: activePid,
        toolName: effectiveToolName,
        label,
        summary: promptSummary,
        ...(crossAllowKey ? { onAllowAlways: () => { sessionCrossContainerAllows.add(crossAllowKey); } } : {}),
      });
      return { ...res, permKey, mode };
    }
    if (effectiveForceAsk) {
      return {
        allowed: false,
        permKey,
        mode: 'ask',
        reason: `FORBIDDEN_CROSS_CONTAINER: 跨容器操作「${crossContainerOwner || '其他 AI'}」窗口需要用户弹窗确认`,
      };
    }
    if (typeof ctx.mcpManager?.checkBridgePermission === 'function') {
      const res = await ctx.mcpManager.checkBridgePermission({
        clientId,
        clientName,
        winId,
        toolName: meta.toolName,
        summary: promptSummary,
        profileId: activePid,
      });
      return { ...res, permKey, mode };
    }
    return { allowed: true, permKey, mode };
  }

  function getMuseStatus() {
    const cfg = getMuseConfig();
    const profiles = Array.isArray(ctx.store?.profiles) ? ctx.store.profiles : [];
    const assistants = (Array.isArray(cfg.assistants) ? cfg.assistants : []).map((item) => {
      const live = resolveInstalledExtById(item.extensionId);
      const useIso = item.useIsolatedContainer !== false;
      const pid = useIso ? (item.profileId || (live ? ensureAssistantProfile(live) : '')) : '';
      const profObj = pid ? profiles.find(p => p && p.id === pid) : null;
      return {
        extensionId: item.extensionId,
        installed: Boolean(live),
        name: live?.name || item.name || item.extensionId,
        version: live?.version || '',
        icon: live?.icon || '',
        avatar: item.avatar || '',
        hasSidePanel: Boolean(live?.hasSidePanel),
        isMuse: Boolean(live?.isMuse),
        profileId: pid,
        profileName: profObj?.name || '',
        profileColor: profObj?.color || AI_CONTAINER_COLORS[0],
        useIsolatedContainer: useIso,
        enabled: item.enabled !== false,
        defaultSize: item.defaultSize || 'compact',
        minimizeOnBlankClick: item.minimizeOnBlankClick !== false,
        keepAlive: item.keepAlive !== false,
        prewarmOnStartup: item.prewarmOnStartup !== false,
        hideInnerStatusBar: item.hideInnerStatusBar !== false,
      };
    });
    const ext = resolveAssistantExtension();
    const isMuse = Boolean(ext?.isMuse);
    const configured = Boolean((cfg.configured && ext) || assistants.some(a => a.installed));
    const activeProfileId = cfg.useIsolatedContainer === false ? '' : (cfg.profileId || (ext ? ensureAssistantProfile(ext) : ''));
    const profObj = activeProfileId ? profiles.find(p => p && p.id === activeProfileId) : null;
    const authInstalled = Boolean(ext || assistants.length > 0 || (!cfg.extensionId && ctx.findMuseExtension?.()));
    const authState = computeAuthState(authInstalled, { ...cfg, configured });
    return {
      installed: !!ext,
      id: ext?.id || '',
      name: ext?.name || '',
      version: ext?.version || '',
      path: ext?.path || '',
      hasSidePanel: !!ext?.hasSidePanel,
      isMuse,
      profileId: activeProfileId,
      profileName: profObj?.name || '',
      authState,
      assistants,
      permissionsByProfile: cfg.permissionsByProfile || {},
      profiles: Array.isArray(ctx.store?.profiles) ? ctx.store.profiles : [],
      config: { ...cfg, configured },
      platform: process.platform,
    };
  }

  async function runMuseAction(action, payload = {}) {
    const act = String(action || '').trim();
    if (act === 'configureExtension' || act === 'addAssistant') {
      const ext = resolveInstalledExtById(payload?.extensionId);
      if (!ext) return { ok: false, error: '未找到所选扩展，请先安装或启用该扩展' };
      const useIso = payload?.useIsolatedContainer !== undefined ? !!payload.useIsolatedContainer : true;
      const profileId = useIso ? ensureAssistantProfile(ext) : '';
      if (ext.hasSidePanel && ctx.store) {
        if (!ctx.store.extSidePanelEnabled || typeof ctx.store.extSidePanelEnabled !== 'object') {
          ctx.store.extSidePanelEnabled = {};
        }
        ctx.store.extSidePanelEnabled[ext.id] = true;
        try { ctx.saveStore?.(); } catch {}
      }
      try { const { startLocalCmdServer } = require('./local-cmd'); startLocalCmdServer(ctx).catch(() => {}); } catch {}
      const cur = getMuseConfig();
      const list = Array.isArray(cur.assistants) ? cur.assistants.map(a => ({ ...a })) : [];
      const idx = list.findIndex(a => a.extensionId === ext.id);
      const entry = {
        extensionId: ext.id,
        name: ext.name,
        profileId,
        useIsolatedContainer: useIso,
        enabled: true,
        addedAt: idx >= 0 ? (list[idx].addedAt || Date.now()) : Date.now(),
      };
      if (idx >= 0) list[idx] = entry;
      else list.push(entry);
      if (ext.isMuse) {
        updateMuseConfig({ assistants: list, extensionId: list[0]?.extensionId || ext.id, profileId: list[0]?.profileId || profileId, useIsolatedContainer: useIso, enabled: true, configured: true });
        const signed = await hasMuseAuthSession().catch(() => false);
        if (signed) {
          const status = onMuseAuthVerified();
          return { ok: true, configured: true, status };
        }
        return { ok: true, configured: true, needsLogin: true, status: getMuseStatus() };
      }
      updateMuseConfig({ configured: true, enabled: true, assistants: list, extensionId: list[0]?.extensionId || ext.id, profileId: list[0]?.profileId || profileId, useIsolatedContainer: useIso });
      const status = getMuseStatus();
      ctx.sendMain?.('muse-setup-event', { step: 'configured', authState: status.authState, status });
      return { ok: true, configured: true, status };
    }
    if (act === 'updateAssistantConfig') {
      const targetId = String(payload?.extensionId || '').trim();
      if (!targetId) return { ok: false, error: '缺少扩展 ID' };
      const cur = getMuseConfig();
      const ext = resolveInstalledExtById(targetId);
      let updatedEntry = null;
      const nextList = (Array.isArray(cur.assistants) ? cur.assistants : []).map(a => {
        if (!a || a.extensionId !== targetId) return a;
        const next = { ...a };
        if (payload.defaultSize === 'compact' || payload.defaultSize === 'standard') next.defaultSize = payload.defaultSize;
        if (payload.minimizeOnBlankClick !== undefined) next.minimizeOnBlankClick = !!payload.minimizeOnBlankClick;
        if (payload.keepAlive !== undefined) next.keepAlive = !!payload.keepAlive;
        if (payload.prewarmOnStartup !== undefined) next.prewarmOnStartup = !!payload.prewarmOnStartup;
        if (payload.hideInnerStatusBar !== undefined) next.hideInnerStatusBar = !!payload.hideInnerStatusBar;
        if (payload.enabled !== undefined) next.enabled = !!payload.enabled;
        if (payload.useIsolatedContainer !== undefined) {
          next.useIsolatedContainer = !!payload.useIsolatedContainer;
          next.profileId = next.useIsolatedContainer ? (a.profileId || (ext ? ensureAssistantProfile(ext) : '')) : '';
        }
        if (payload.avatar !== undefined) {
          next.avatar = (typeof payload.avatar === 'string' && payload.avatar.startsWith('data:image/') && payload.avatar.length < 300000) ? payload.avatar : '';
        }
        if (payload.orbPos !== undefined) next.orbPos = payload.orbPos;
        if (payload.drawerPos !== undefined) next.drawerPos = payload.drawerPos;
        updatedEntry = next;
        return next;
      });
      const topPatch = { assistants: nextList };
      if (ext?.isMuse && updatedEntry) {
        topPatch.defaultSize = updatedEntry.defaultSize;
        topPatch.minimizeOnBlankClick = updatedEntry.minimizeOnBlankClick;
        topPatch.prewarmOnStartup = updatedEntry.prewarmOnStartup;
        topPatch.hideInnerStatusBar = updatedEntry.hideInnerStatusBar;
      }
      updateMuseConfig(topPatch);
      if (updatedEntry) {
        try { ctx.applyAssistantUiConfig?.(targetId, updatedEntry); } catch {}
      }
      return { ok: true, status: getMuseStatus() };
    }
    if (act === 'removeAssistant') {
      const targetId = String(payload?.extensionId || '').trim();
      if (!targetId) return { ok: false, error: '缺少扩展 ID' };
      const cur = getMuseConfig();
      const nextList = (Array.isArray(cur.assistants) ? cur.assistants : []).filter(a => a && a.extensionId !== targetId);
      const primary = nextList.find(a => a.enabled !== false) || nextList[0] || null;
      try { ctx.closeAiAssistantSlot?.(targetId); } catch {}
      try {
        const museExt = ctx.findMuseExtension?.();
        if (museExt && museExt.id === targetId) ctx.closeExtPopupView?.();
      } catch {}
      updateMuseConfig({
        assistants: nextList,
        configured: nextList.length > 0,
        extensionId: primary?.extensionId || '',
        profileId: primary?.profileId || '',
      });
      const status = getMuseStatus();
      return { ok: true, status };
    }
    if (act === 'toggleAssistant') {
      const targetId = String(payload?.extensionId || '').trim();
      if (!targetId) return { ok: false, error: '缺少扩展 ID' };
      const cur = getMuseConfig();
      let nextEntry = null;
      const nextList = (Array.isArray(cur.assistants) ? cur.assistants : []).map(a => {
        if (!a || a.extensionId !== targetId) return a;
        const nextEnabled = payload?.enabled !== undefined ? !!payload.enabled : (a.enabled === false);
        nextEntry = { ...a, enabled: nextEnabled };
        return nextEntry;
      });
      updateMuseConfig({ assistants: nextList });
      if (nextEntry) {
        try { ctx.applyAssistantUiConfig?.(targetId, nextEntry); } catch {}
      }
      return { ok: true, status: getMuseStatus() };
    }
    if (act === 'toggleAssistantIso') {
      const targetId = String(payload?.extensionId || '').trim();
      if (!targetId) return { ok: false, error: '缺少扩展 ID' };
      const cur = getMuseConfig();
      const ext = resolveInstalledExtById(targetId);
      const nextList = (Array.isArray(cur.assistants) ? cur.assistants : []).map(a => {
        if (!a || a.extensionId !== targetId) return a;
        const nextIso = payload?.useIsolatedContainer !== undefined ? !!payload.useIsolatedContainer : (a.useIsolatedContainer === false);
        const nextPid = nextIso ? (a.profileId || (ext ? ensureAssistantProfile(ext) : '')) : '';
        return { ...a, useIsolatedContainer: nextIso, profileId: nextPid };
      });
      updateMuseConfig({ assistants: nextList });
      return { ok: true, status: getMuseStatus() };
    }
    if (act === 'openDrawer') {
      const cfg = getMuseConfig();
      if (cfg.enabled === false) {
        updateMuseConfig({ enabled: true });
      }
      const ext = resolveAssistantExtension(payload?.extensionId || '');
      const entry = (cfg.assistants || []).find(a => a && a.extensionId === ext?.id) || null;
      if (ext && !ext.isMuse) {
        try { const { startLocalCmdServer } = require('./local-cmd'); startLocalCmdServer(ctx).catch(() => {}); } catch {}
        if (typeof ctx.openAiAssistantSlot === 'function') {
          const openRes = ctx.openAiAssistantSlot(ext, entry);
          if (openRes && openRes.ok === false) {
            return { ok: false, error: openRes.error || '无法打开该助理窗口', status: getMuseStatus() };
          }
        } else if (ext.hasSidePanel) {
          ctx.openExtSidePanel?.(ext.id, { forceOpen: true, url: ext.sidePanelUrl, name: ext.name });
        } else if (ext.popupUrl) {
          ctx.openExtPopupView?.({ winId: null, extId: ext.id, url: ext.popupUrl, pinned: true, useCmdChannel: false, isSidePanel: true, name: ext.name });
        } else {
          return { ok: false, error: '该扩展未提供侧边栏或弹窗页面', status: getMuseStatus() };
        }
        return { ok: true, status: getMuseStatus() };
      }
      if (typeof ctx.openMuseDrawer === 'function') {
        ctx.openMuseDrawer();
      } else {
        ctx.toggleExtDrawer?.({ forceOpen: true, allowWhenDisabled: true });
      }
      ctx.syncMuseLanguage?.();
      if (!getMuseConfig().configured) {
        const synced = await syncMuseConfiguredFromSession();
        if (synced) {
          onMuseAuthVerified();
        } else {
          startPostLoginWatch();
        }
      }
      const db = ctx.getMuseDrawerBounds?.();
      return { ok: true, drawerWidth: db?.width || ctx.getMuseDrawerWidth?.() || 0, drawerRightOffset: db?.rightOffset || 0, drawerY: Number(db?.y) || 0, status: getMuseStatus() };
    }
    if (act === 'openLogin' || act === 'reopenLoginPage') {
      if (ctx.win && !ctx.win.isDestroyed()) {
        ctx.win.webContents.send('open-window', { url: MUSE_ORIGIN, profileId: '', forceNew: true });
      }
      if (!getMuseConfig().configured) {
        signingInActive = true;
        startPostLoginWatch();
      }
      return { ok: true, url: MUSE_ORIGIN, status: getMuseStatus() };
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
      const alreadyDrawer = Boolean(await ctx.isMuseDrawerSignedIn?.().catch?.(() => false));
      if (alreadyDrawer) {
        const status = onMuseAuthVerified();
        return { ok: true, alreadySignedIn: true, status };
      }
      signingInActive = true;
      const alreadyWeb = typeof ctx.isMuseWebWindowSignedIn === 'function'
        ? Boolean(await ctx.isMuseWebWindowSignedIn().catch(() => false))
        : false;
      if (alreadyWeb) {
        await ctx.triggerMuseAuthSync?.();
      } else if (ctx.win && !ctx.win.isDestroyed()) {
        ctx.win.webContents.send('open-window', { url: MUSE_ORIGIN, profileId: '', forceNew: true });
      }
      startPostLoginWatch();
      const st = getMuseStatus();
      ctx.sendMain?.('muse-setup-event', { step: 'signing-in', authState: st.authState, status: st });
      const db = ctx.getMuseDrawerBounds?.();
      return { ok: true, drawerWidth: db?.width || ctx.getMuseDrawerWidth?.() || 0, drawerRightOffset: db?.rightOffset || 0, drawerY: Number(db?.y) || 0, status: st };
    }
    if (act === 'cancelSetupLogin') {
      signingInActive = false;
      stopPostLoginWatch();
      closeLoginWindow();
      const st = getMuseStatus();
      ctx.sendMain?.('muse-setup-event', { step: 'cancelled', authState: st.authState, status: st });
      return { ok: true, status: st };
    }
    if (act === 'finishLoginManual') {
      const hadLoginWin = !!(loginWin && !loginWin.isDestroyed());
      const drawerSignedIn = Boolean(await ctx.isMuseDrawerSignedIn?.().catch?.(() => false));
      const webSignedIn = drawerSignedIn
        ? true
        : (typeof ctx.isMuseWebWindowSignedIn === 'function'
          ? Boolean(await ctx.isMuseWebWindowSignedIn().catch(() => false))
          : await hasMuseAuthSession());
      const signedIn = drawerSignedIn || webSignedIn;
      if (!signedIn) {
        if (typeof ctx.openMuseDrawer === 'function') {
          try { ctx.openMuseDrawer(); } catch {}
        } else {
          try { ctx.toggleExtDrawer?.({ forceOpen: true, allowWhenDisabled: true }); } catch {}
        }
        if (!getMuseConfig().configured) startPostLoginWatch();
        return { ok: false, signedIn: false, error: 'not_signed_in', status: getMuseStatus() };
      }
      if (hadLoginWin || !drawerSignedIn) {
        await reopenFreshMuseDrawer(180);
      }
      const status = onMuseAuthVerified();
      return { ok: true, signedIn: true, status };
    }
    if (act === 'verifyDemo') {
      const hit = ctx.findMuseExtension?.();
      if (!hit) return { ok: false, installed: false, error: 'extension_missing' };
      try { ctx.openMuseDrawer?.(); } catch {}
      try { ctx.syncMuseLanguage?.(); } catch {}
      const signedIn = await isMuseSignedIn();
      return {
        ok: true,
        installed: true,
        version: hit.version || '',
        signedIn,
      };
    }
    if (act === 'completeSetup') {
      const signedIn = await isMuseSignedIn();
      if (!signedIn) {
        if (typeof ctx.openMuseDrawer === 'function') {
          try { ctx.openMuseDrawer(); } catch {}
        } else {
          try { ctx.toggleExtDrawer?.({ forceOpen: true, allowWhenDisabled: true }); } catch {}
        }
        if (!getMuseConfig().configured) startPostLoginWatch();
        return { ok: false, signedIn: false, error: 'not_signed_in', status: getMuseStatus() };
      }
      const status = onMuseAuthVerified();
      return { ok: true, signedIn: true, status };
    }
    if (act === 'logoutAndReset' || act === 'resetConfig') {
      const prevExt = resolveAssistantExtension();
      signingInActive = false;
      stopPostLoginWatch();
      try { ctx.stopMuseShellLoginPoll?.(); } catch {}
      if (!prevExt || prevExt.isMuse) {
        await clearMuseLoginData();
      }
      updateMuseConfig({ configured: false, assistants: [], extensionId: '', profileId: '', drawerPos: null, cachedAvatar: '', loginResetEpoch: MUSE_LOGIN_RESET_EPOCH });
      const st = getMuseStatus();
      ctx.sendMain?.('muse-setup-event', { step: 'reset', authState: st.authState, status: st });
      return { ok: true, status: st };
    }
    if (act === 'reloadExtension') {
      const hit = resolveAssistantExtension(payload?.extensionId || '');
      if (!hit || !hit.path) {
        return { ok: false, error: '未检测到已配置的 AI 插件扩展' };
      }
      try { ctx.closeExtPopupView?.(); } catch {}
      try {
        const ses = session.fromPartition(ctx.PARTITION);
        if (ses?.extensions) {
          try { ses.extensions.removeExtension(hit.id); } catch {}
          await ses.extensions.loadExtension(hit.path, { allowFileAccess: true });
        }
        const cfg = getMuseConfig();
        if (hit.isMuse && cfg.enabled !== false && cfg.prewarmOnStartup !== false) {
          setTimeout(() => { try { ctx.prewarmMuseDrawer?.(); } catch {} }, 120);
        }
        return { ok: true, status: getMuseStatus() };
      } catch (e) {
        return { ok: false, error: String(e?.message || e) };
      }
    }
    if (act === 'feedCurrentPage') {
      const targetId = String(payload?.extensionId || '').trim();
      const focusEntry = ctx.focusedId ? ctx.wins?.get?.(ctx.focusedId) : null;
      const fwc = focusEntry?.view?.webContents;
      if (!fwc || fwc.isDestroyed()) {
        return { ok: false, error: '当前没有可分享的活动网页' };
      }
      const pageUrl = String(fwc.getURL?.() || focusEntry.url || '');
      if (!/^https?:\/\//i.test(pageUrl)) {
        return { ok: false, error: '仅支持将 http/https 网页内容单次分享给 AI 助理' };
      }
      const pageTitle = String(fwc.getTitle?.() || focusEntry.title || pageUrl);
      let pageText = '';
      try {
        pageText = String(await fwc.executeJavaScript('String(document.body?.innerText || "").slice(0, 12000)', true) || '');
      } catch {}
      const snapshot = { url: pageUrl, title: pageTitle, text: pageText, singleShot: true };
      const ext = resolveAssistantExtension(targetId);
      if (ext?.isMuse && typeof ctx.sendContextToMuse === 'function') {
        ctx.sendContextToMuse(snapshot);
      }
      ctx.sendMain?.('ai-assistant-page-fed', { extensionId: ext?.id || targetId, ...snapshot });
      return { ok: true, snapshot };
    }
    if (act === 'resetPermissions') {
      const pid = String(payload?.profileId || '').trim();
      const config = updateMuseConfig(pid ? { resetPermissionsProfileId: pid } : { permissions: { ...DEFAULT_MUSE_PERMS } });
      return { ok: true, config, status: getMuseStatus() };
    }
    return { ok: false, error: `未知操作: ${act}` };
  }

  ipcMain.handle('muse:status', async e => {
    ctx.assertMainSender?.(e);
    const cfg = getMuseConfig();
    const curExt = resolveAssistantExtension();
    if (!cfg.extensionId || curExt?.isMuse) {
      if (typeof ctx.getMuseExtensionAuthStatus === 'function') {
        const extAuth = await ctx.getMuseExtensionAuthStatus().catch(() => null);
        if (extAuth?.available) {
          if (extAuth.signedIn && !getMuseConfig().configured) {
            markMuseConfiguredIfNeeded();
          } else if (extAuth.state === 'signedOut' && getMuseConfig().configured) {
            signingInActive = false;
            updateMuseConfig({ configured: false });
          }
          return getMuseStatus();
        }
      }
      if (!getMuseConfig().configured) {
        await syncMuseConfiguredFromSession();
      }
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
    isMuseAssistantEnabled: (cfgOverride, museExtId) => isMuseAssistantEnabled(
      cfgOverride || getMuseConfig(),
      museExtId !== undefined ? museExtId : (ctx.findMuseExtension?.()?.id || '')
    ),
    resolveAssistantExtension,
    resolveAssistantContext,
    resolveExtensionTabContainer,
    ensureMuseProfile,
    ensureAssistantProfile,
    getMuseProfileId,
    updateMuseConfig,
    markMuseConfiguredIfNeeded,
    syncMuseConfiguredFromSession,
    onMuseAuthVerified,
    onMuseWebTabLoaded,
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
  isMuseAssistantEnabled,
  initMuseAssistant,
};

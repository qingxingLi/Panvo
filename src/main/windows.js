'use strict';
const { app, BrowserWindow, WebContentsView, webFrameMain, session, Menu, MenuItem, shell, clipboard, screen, nativeImage, nativeTheme, ShareMenu, Notification, globalShortcut, dialog } = require('electron');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const { fileURLToPath, pathToFileURL } = require('url');
const { AI_PARTITION } = require('./mcp');
const { sanitizePopHtml } = require('./utils');
const { normHostOf, rootDomainOf } = require('../shared/site-key');
const { CMD_HOST, getLocalCmdBootTag, getLocalCmdBootAt, getLocalCmdPort, isLocalCmdUrl, isLocalCmdLoopbackUrl, getLocalCmdRedirectUrl, startLocalCmdServer } = require('./local-cmd');
const { showMuseHud, showMuseTakeoverHud, hideMuseHud, flashMuseHudHint, syncAiPipWheelGuard, forceReleaseCdpInputIgnore, isCdpInputActive, syncMuseHudOnLoad, refreshAllMuseHuds, clearMuseHudTimer, getMuseAvatarDataUrl, resolveAvatarByKey } = require('./muse-hud');
const logger = require('./logger');
const { initWinFit } = require('./win-fit');
const { initMuseDrawer, createMuseUnreadTracker, diffMuseAppendedMessages } = require('./muse-drawer');
const { shouldDetachDebuggerForUrl, isAuthUrl, isCrossSiteAuthOrPay } = require('./anti-bot');
const { AUDIO_THROTTLE_GRACE_MS, isTabAudioProtected } = require('./tab-sleep');
const { resolveDefaultFontSize } = require('./sessions');
const { createWinModWatch } = require('./win-mod-watch');
const { initHudOverlay, formatLinkPreviewUrl, estimateLinkPreviewWidth } = require('./hud-overlay');
const { initAiHudPill } = require('./ai-hud-pill');
const { normalizeHexColor, themeColorPrefKey, describeLoadError, buildErrorPageHtml, classifyWindowOpen, resolveWinWindowIcon } = require('./win-error-pages');
const { initMuseAlert } = require('./win-muse-alert');
const { initThemeSweep } = require('./win-theme-sweep');
const { initFindPop } = require('./win-find-pop');
const { initEdgeGuide } = require('./win-edge-guide');
const { initWinOverlays } = require('./win-overlays');
const { initWinMenu } = require('./win-menu');
const { initSwitcher } = require('./win-switcher');

const SRC_DIR = path.join(__dirname, '..');
const CONNECT_TIMEOUT_MS = 15000;


function initWindows(ctx) {
  const winsByWcId = new Map();
  initWinFit(ctx);
  initMuseDrawer(ctx);
  const { isMobileActive, calcAiPipZoom, applyInstantFit, applyAutoFit, applySiteExtensions, applyReaderMode, resolveAutoBrowseMode, syncAutoBrowseMode } = ctx;
  const { closeExtPopupView, dismissExtPopupView, openExtPopupView, findMuseExtension, ensureCmdChannelView, teardownCmdChannelView, recreateCmdChannelView, isMuseGatewayLocked, prewarmMuseDrawer, toggleExtDrawer, openMuseDrawer, getMuseExtensionAuthStatus, triggerMuseAuthSync, isMuseDrawerSignedIn, isMuseWebWindowSignedIn, stopMuseShellLoginPoll, getMuseDrawerWidth, getMuseDrawerBounds, setMuseOrbActivity, syncMuseLanguage, applyMuseUiConfig, sendContextToMuse } = ctx;
  let htmlFsEnteredAt = 0;
  let htmlFsWatchTimer = null;
  let htmlFsWatchChecking = false;
  const _overlayIdleTimers = new Map();
  function cancelOverlayRecycle(key) {
    const tm = _overlayIdleTimers.get(key);
    if (tm) { clearTimeout(tm); _overlayIdleTimers.delete(key); }
  }
  function disposeOverlayView(key, resetFlags) {
    cancelOverlayRecycle(key);
    const v = ctx[key];
    ctx[key] = null;
    if (resetFlags) resetFlags();
    if (!v) return;
    try { ctx.win?.contentView?.removeChildView?.(v); } catch {}
    try {
      if (v.webContents && !v.webContents.isDestroyed()) v.webContents.close?.();
    } catch (err) {
      logger.warn('pop', 'resizePopToContent failed', { error: String(err?.message || err).slice(0, 160) });
    }
  }
  function scheduleOverlayRecycle(key, delayMs, isStillHidden, resetFlags) {
    if (process.platform !== 'win32') return;
    cancelOverlayRecycle(key);
    if (!ctx[key]) return;
    const tm = setTimeout(() => {
      _overlayIdleTimers.delete(key);
      if (isStillHidden && !isStillHidden()) return;
      disposeOverlayView(key, resetFlags);
    }, delayMs);
    tm.unref?.();
    _overlayIdleTimers.set(key, tm);
  }
  ctx.cancelOverlayRecycle = cancelOverlayRecycle;
  ctx.scheduleOverlayRecycle = scheduleOverlayRecycle;
  function enterIdleStandby() {
    try {
      if (ctx.win && !ctx.win.isDestroyed() && ctx.win.webContents && !ctx.win.webContents.isDestroyed()) {
        ctx.win.webContents.setBackgroundThrottling?.(true);
      }
    } catch {}
    if (!ctx.ctxMenuOpen) disposeOverlayView('ctxMenuView', () => { ctx.ctxMenuReady = false; });
    if (!ctx.aiDrawerOpen) disposeOverlayView('aiDrawerView', () => { ctx.aiDrawerReady = false; });
    if (!ctx.resizeVeilOpen) disposeOverlayView('resizeVeilView', () => { ctx.resizeVeilReady = false; });
    if (!ctx.findTargetId) disposeOverlayView('findView');
    if (!ctx.popOpenState) disposeOverlayView('popView');
    if (!ctx.themeSweepVisible) disposeOverlayView('themeSweepView', () => { ctx.themeSweepReady = false; });
    if (!ctx.switcherVisible && !ctx.switcherArmed) disposeOverlayView('switcherView', () => { ctx.switcherReady = false; });
    if (!ctx.museAlertVisible) disposeOverlayView('museAlertView', () => { ctx.museAlertReady = false; });
    disposeOverlayView('pwdPromptView');
    if (!ctx.hudVisible) {
      try { disposeHudOverlay?.(); } catch {}
    }
    try { ctx.recycleIdleAgentPanel?.(true); } catch {}
    try { ctx.recycleAgentOrbForStandby?.(); } catch {}
    // Hide child WebContentsViews during tray/minimize standby so Chromium's compositor
    // evicts their GPU frames/SwapChains without destroying or reloading the pages.
    for (const t of ctx.wins.values()) {
      if (!t || t._closed || t.sleeping || t.aiManaged || !t.visible) continue;
      if (t.view && !t.view.webContents.isDestroyed()) {
        t._hiddenByStandby = true;
        try { t.view.setVisible(false); } catch {}
      }
    }
    try { ctx.scheduleStandbyTabSleep?.(); } catch {}
  }
  function exitIdleStandby() {
    try { ctx.cancelStandbyTabSleep?.(); } catch {}
    try { ctx.sendMain?.('app-standby', false); } catch {}
    try {
      if (ctx.win && !ctx.win.isDestroyed() && ctx.win.webContents && !ctx.win.webContents.isDestroyed()) {
        ctx.win.webContents.setBackgroundThrottling?.(false);
      }
    } catch {}
    let wokeAny = false;
    for (const [id, t] of ctx.wins.entries()) {
      if (!t || t._closed || !t._hiddenByStandby) continue;
      t._hiddenByStandby = false;
      if (t.sleeping) {
        wakeWin(id);
        wokeAny = true;
      } else if (t.visible && t.view && !t.view.webContents.isDestroyed()) {
        try { t.view.setVisible(true); } catch {}
        try { t.view.webContents.setBackgroundThrottling(false); } catch {}
      }
    }
    try { ctx.syncAgentOrb?.(); } catch {}
    if (process.platform === 'win32' && ctx.win && !ctx.win.isDestroyed() && !ctx.resizeVeilView) {
      setTimeout(() => {
        if (ctx.win && !ctx.win.isDestroyed() && !ctx.resizeVeilView) ensureResizeVeilView();
      }, 600).unref?.();
    }
    try {
      const ft = ctx.focusedId ? ctx.wins.get(ctx.focusedId) : null;
      if (ft && ft.sleeping && !ft._closed) {
        wakeWin(ctx.focusedId);
        wokeAny = true;
      }
      if (wokeAny) setTimeout(() => ctx.sendMain?.('relayout'), 30);
    } catch {}
  }
  ctx.enterIdleStandby = enterIdleStandby;
  ctx.exitIdleStandby = exitIdleStandby;
  initHudOverlay(ctx);
  initAiHudPill(ctx);
  const { ensureHudView, hideLinkPreview, updateLinkPreview, syncHudTheme, disposeHudOverlay } = ctx;
  const warnErr = (scope, action) => (err) => {
    logger.warn(scope, action, { error: String(err?.message || err || '').slice(0, 160) });
  };
  function cancelBgThrottle(t) {
    if (t && t._bgThrottleTimer) {
      clearTimeout(t._bgThrottleTimer);
      t._bgThrottleTimer = null;
    }
  }
  function scheduleBgThrottle(t, delayMs = 3000) {
    if (!t || t._closed || t.aiManaged || t.visible) return;
    cancelBgThrottle(t);
    const wait = Math.max(0, Number(delayMs) || 0);
    t._bgThrottleTimer = setTimeout(() => {
      t._bgThrottleTimer = null;
      if (!t || t._closed || t.visible || t.aiManaged || t.sleeping) return;
      if (isTabAudioProtected(t, Date.now(), AUDIO_THROTTLE_GRACE_MS)) return;
      const wc = t.view?.webContents;
      if (wc && !wc.isDestroyed()) {
        try { wc.setBackgroundThrottling(true); } catch {}
        if (process.platform === 'win32') {
          try {
            const pid = Number(wc.getOSProcessId?.());
            if (pid > 0) ctx.trimWindowsProcessPids?.([pid]);
          } catch {}
        }
      }
    }, wait);
    t._bgThrottleTimer?.unref?.();
  }
  let htmlFsPollTimer = null;
  let htmlFsFocusTimers = [];
  function clearHtmlFsTimers() {
    if (htmlFsPollTimer) { clearInterval(htmlFsPollTimer); htmlFsPollTimer = null; }
    if (htmlFsWatchTimer) { clearInterval(htmlFsWatchTimer); htmlFsWatchTimer = null; }
    if (htmlFsFocusTimers.length) {
      htmlFsFocusTimers.forEach(t => clearTimeout(t));
      htmlFsFocusTimers = [];
    }
    htmlFsWatchChecking = false;
  }
  function focusHtmlFsView(id) {
    if (!id || ctx.htmlFsId !== id || !ctx.win || ctx.win.isDestroyed()) return;
    const item = ctx.wins.get(id);
    const targetWc = item?.view?.webContents;
    if (!targetWc || targetWc.isDestroyed()) return;
    try { if (!ctx.win.isFocused()) ctx.win.focus(); } catch {}
    try { targetWc.focus(); } catch {}
  }
  function checkHtmlFsAlive(id, forceExitIfStillFs = false) {
    if (!id || ctx.htmlFsId !== id) return;
    if (!forceExitIfStillFs && htmlFsWatchChecking) return;
    const t = ctx.wins.get(id);
    const wc = t?.view?.webContents;
    if (!t || !wc || wc.isDestroyed()) { exitHtmlFullscreen(id, { reason: 'missing-view' }); return; }
    if (forceExitIfStillFs) {
      exitHtmlFullscreen(id, { exitDom: true, reason: 'force-exit' });
      return;
    }
    htmlFsWatchChecking = true;
    wc.executeJavaScript('Boolean(document.fullscreenElement || document.webkitFullscreenElement)')
      .then(inDomFs => {
        htmlFsWatchChecking = false;
        if (ctx.htmlFsId !== id) return;
        if (!inDomFs && Date.now() - htmlFsEnteredAt > 600) {
          exitHtmlFullscreen(id, { reason: 'dom-fs-ended' });
        }
      })
      .catch(() => { htmlFsWatchChecking = false; });
  }
  function startHtmlFsWatch(id) {
    if (htmlFsWatchTimer) { clearInterval(htmlFsWatchTimer); htmlFsWatchTimer = null; }
    htmlFsWatchTimer = setInterval(() => {
      if (ctx.htmlFsId !== id) { clearHtmlFsTimers(); return; }
      checkHtmlFsAlive(id, false);
    }, 300);
  }
  function exitHtmlFullscreen(id, opts = {}) {
    const targetId = id || ctx.htmlFsId;
    if (!targetId) return;
    const wasActive = ctx.htmlFsId === targetId;
    if (!wasActive && opts.reason === 'leave-html-full-screen') {
      ctx.sendMain('html-fullscreen', { id: targetId, full: false, leavingWinFs: false });
      ctx.sendMain('relayout');
      return;
    }
    if (wasActive || !id) {
      ctx.htmlFsId = null;
      clearHtmlFsTimers();
      try { ctx.macDragGuard?.setHtmlFsAutoResize?.(false); } catch {}
    }
    ctx.lastWinOrderKey = '';
    ctx.viewsHidden = false;
    const leavingWinFs = !opts.fromLeaveWinFs && ctx.win && !ctx.win.isDestroyed() && ctx.win.isFullScreen() && !ctx.winWasFullScreenBeforeHtmlFs;
    ctx.winWasFullScreenBeforeHtmlFs = false;
    const t = ctx.wins.get(targetId);
    const rawPre = (t && t._preFsBounds && t._preFsBounds.width >= 100 && t._preFsBounds.height >= 80)
      ? { ...t._preFsBounds }
      : null;
    const preBounds = (leavingWinFs && t?._lastWindowedBounds && t._lastWindowedBounds.width >= 100 && t._lastWindowedBounds.height >= 80)
      ? { ...t._lastWindowedBounds }
      : rawPre;
    if (t && t.view && !t.view.webContents.isDestroyed()) {
      t._htmlFsExitNoReloadUntil = Date.now() + 1800;
      if (preBounds) {
        t.preAdaptedW = preBounds.width;
        t.preAdaptedAt = Date.now();
      }
      // Step 1: Switch exiting video into temporary in-page web-fullscreen so it covers surrounding page reflow/loading,
      // then automatically release back to the embedded player box once settled.
      ctx.holdWebFsInView?.(t, leavingWinFs ? 480 : 340);
      if (t._preFsZoom && Number.isFinite(t._preFsZoom) && Math.abs((t.view.webContents.getZoomFactor() || 1) - t._preFsZoom) >= 0.01) {
        try { t.view.webContents.setZoomFactor(t._preFsZoom); } catch {}
      }
      t._preFsZoom = null;
      try { t.view.setBorderRadius(12); t._borderRadius = 12; } catch {}
      if (preBounds) {
        try { t.view.setBounds(preBounds); } catch {}
      }
      t._preFsBounds = null;
      t.bounds = preBounds ? { ...preBounds } : null;
      if (opts.exitDom) ctx.exitHtmlFsInView(t);
    }
    try {
      ctx.win?.setBackgroundColor?.(nativeTheme.shouldUseDarkColors ? '#111216' : '#e8ecf2');
    } catch {}
    syncMacTrafficLights();
    ctx.sendMain('html-fullscreen', { id: targetId, full: false, leavingWinFs: !!leavingWinFs });
    if (leavingWinFs) {
      ctx.win.setFullScreen(false);
      // Defer relayout until OS fullscreen-exit settles so background windows/Dock don't flicker mid-transition.
      setTimeout(() => ctx.sendMain('relayout'), 380);
    } else {
      ctx.sendMain('relayout');
      setTimeout(() => ctx.sendMain('relayout'), 260);
    }
  }


  function createWin(url, siteKeyHint, reuseId, forceIncognito, profileId, opts) {
    const id = reuseId || ctx.nextId++;
    const initialKey = siteKeyHint || ctx.siteKeyOf(url);
    const isAi = !!opts?.aiManaged;
    const pref = isAi ? ctx.getAiDefaultSitePref() : ctx.getSitePref(initialKey);
    const isIncog = !isAi && (!!forceIncognito || !!pref.incognito || pref.browseMode === 'incognito');
    const profId = (!isIncog && profileId && profileId !== 'default') ? String(profileId).replace(/[^a-zA-Z0-9_-]/g, '') : '';
    const profObj = profId ? (ctx.store?.profiles || []).find(p => p && p.id === profId) : null;
    const profPart = profObj?.partition || (profId ? ('persist:cayo_prof_' + profId) : '');
    // Keep legacy persist:cayo_prof_* and AI_PARTITION (persist:cayo_ai_agent) names unchanged for backward compatibility (avoiding session/cookie loss)
    const part = isAi ? (opts?.partition || profPart || AI_PARTITION) : (isIncog ? ('incognito-' + id + '-' + Date.now()) : (profPart || ctx.PARTITION));
    const isExtUrl = String(url || '').startsWith('chrome-extension://');
    const initHiddenGateway = !!opts?.hiddenGateway || isLocalCmdUrl(url) || isLocalCmdLoopbackUrl(url);
    const savedThemeColor = (!isAi && !isIncog && initialKey) ? normalizeHexColor(pref[themeColorPrefKey()]) : '';
    const initZoom = isAi ? 1 : (pref.zoom || 1);
    if (opts?.lazySleep && !isAi && !initHiddenGateway && !isExtUrl && /^https?:\/\//i.test(String(url || ''))) {
      const lazyUrl = String(url || '');
      const lazyTitle = String(opts?.title || '').trim() || lazyUrl;
      const lazyBounds = (opts?.initialBounds && opts.initialBounds.width >= 200 && opts.initialBounds.height >= 160)
        ? {
            x: Math.round(opts.initialBounds.x || 0),
            y: Math.round(opts.initialBounds.y || 0),
            width: Math.round(opts.initialBounds.width),
            height: Math.round(opts.initialBounds.height),
          }
        : null;
      const t = {
        id, view: null, wcId: 0, url: lazyUrl, title: lazyTitle, favicon: '', loading: false, canBack: false, canFwd: false,
        themeColor: savedThemeColor, _metaThemeColor: '', _sampledBgColor: '',
        zoom: initZoom, effectiveZoom: initZoom, autoFit: pref.autoFit !== false,
        aiNormalZoom: 1, aiAutoFit: true, pipContentW: 0,
        muted: !!pref.muted, audible: false, lastAudibleAt: 0,
        incognito: isIncog, profileId: profId, aiManaged: false, lastActiveAt: Date.now(),
        sleeping: true, sleepingUrl: lazyUrl, sleepingTitle: lazyTitle, sleepingFavicon: '', sleepingBounds: lazyBounds,
        siteKey: initialKey, visible: false, bounds: lazyBounds, cssKeys: [], fitTimer: null,
        hiddenGateway: false, _musePendingBlank: false, _museWantReveal: false, _museWantAiWindow: false,
      };
      ctx.wins.set(id, t);
      ctx.sendState();
      return id;
    }
    const winPreload = isExtUrl ? undefined : path.join(SRC_DIR, 'web-preload.js');
    const initDefaultFontSize = resolveDefaultFontSize(ctx.store?.settings);
    const view = new WebContentsView({ webPreferences: { partition: part, contextIsolation: true, nodeIntegration: false, sandbox: true, zoomMode: 'isolated', defaultFontSize: initDefaultFontSize, ...(winPreload ? { preload: winPreload } : {}) } });
    ctx.installSessionHandlers(view.webContents.session);
    ctx.installLanCertTrust(view.webContents.session);
    ctx.installNetAdBlock(view.webContents.session);
    if (part !== ctx.PARTITION) ctx.applyProxyToSession(view.webContents.session);
    const wc = view.webContents;
    wc._panvoInitDefaultFontSize = initDefaultFontSize;
    try { if (typeof wc.setZoomMode === 'function') wc.setZoomMode('isolated'); } catch {}
    const t = {
      id, view, wcId: wc.id, url: String(url || ''), title: isAi ? 'AI 协同窗口' : '新窗口', favicon: '', loading: false, canBack: false, canFwd: false,
      themeColor: savedThemeColor, _metaThemeColor: '', _sampledBgColor: '',
      zoom: initZoom, effectiveZoom: initZoom, autoFit: isAi ? true : (pref.autoFit !== false),
      aiNormalZoom: 1, aiAutoFit: true, pipContentW: 0,
      muted: isAi ? false : !!pref.muted, audible: false, lastAudibleAt: 0,
      incognito: isIncog, profileId: profId, aiManaged: isAi, lastActiveAt: Date.now(), sleeping: false, sleepingUrl: '', sleepingTitle: '', sleepingFavicon: '',
      siteKey: initialKey, visible: false, bounds: null, cssKeys: [], fitTimer: null,
      hiddenGateway: initHiddenGateway, _musePendingBlank: !!opts?.musePendingBlank, _museWantReveal: !!opts?.museWantReveal, _museWantAiWindow: !!opts?.museWantAiWindow,
    };
    ctx.wins.set(id, t);
    winsByWcId.set(wc.id, t);
    if (!isAi && !initHiddenGateway) {
      setTimeout(() => { try { ctx.runEventDrivenTabSleep?.('overflow'); } catch {} }, 0).unref?.();
    }
    if (isAi && profId && profId === (ctx.getMuseProfileId?.() || 'muse')) {
      t._museHudState = { actionKey: 'open', detail: '' };
      t._museHudActiveUntil = Date.now() + 8000;
    }
    view.setBorderRadius(12); // 与渲染层内嵌网页卡片圆角（12px）严格同心对齐
    const initNativeBg = savedThemeColor || (nativeTheme.shouldUseDarkColors ? '#18191d' : '#ffffff');
    t._lastNativeBg = initNativeBg;
    try { view.setBackgroundColor(initNativeBg); } catch {}
    view.setVisible(false);
    preserveFocusAcrossOverlayOp(() => {
      try { ctx.win.contentView.addChildView(view, 0); } catch { ctx.win.contentView.addChildView(view); }
      ctx.lastWinOrderKey = '';
      raiseSystemOverlays();
    }, wc);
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
    const autoTh = Math.min(720, Math.max(460, Number(ctx.store?.settings?.autoMobileWidth) || 560));
    if (!isAi && (pref.browseMode === 'mobile' || (pref.browseMode === 'auto' && (pref.width || 1160) <= autoTh))) {
      t.autoMode = 'mobile';
      wc.setUserAgent(ctx.MOBILE_UA, ctx.getAcceptLanguages());
    } else {
      t.autoMode = 'desktop';
      if (ctx.DESKTOP_UA) wc.setUserAgent(ctx.DESKTOP_UA, ctx.getAcceptLanguages());
    }
    if (ctx.store?.settings?.perfPreconnect !== false) ctx.preconnectForUrl(wc.session, url);
    try { wc.setBackgroundThrottling(false); } catch {}
    const sync = () => {
      const raw = wc.getURL();
      if (t.sleeping && (!raw || raw === 'about:blank')) {
        if (t.sleepingUrl) t.url = t.sleepingUrl;
        if (t.sleepingTitle) t.title = t.sleepingTitle;
        if (t.sleepingFavicon) t.favicon = t.sleepingFavicon;
        t.loading = false;
        ctx.sendState();
        return;
      }
      t.url = raw.startsWith('data:text/html') && t.failedUrl ? t.failedUrl : raw;
      if (!raw.startsWith('data:text/html')) t.failedUrl = '';
      t.title = wc.getTitle() || t.url || '新窗口';
      if (t.title.startsWith('data:text/html')) t.title = '无法打开此网页';
      t.canBack = wc.navigationHistory.canGoBack(); t.canFwd = wc.navigationHistory.canGoForward();
      if (wc.isCurrentlyAudible) {
        const liveAudible = !!wc.isCurrentlyAudible();
        t.audible = liveAudible;
        if (liveAudible) {
          const now = Date.now();
          t.lastAudibleAt = now;
          t.lastActiveAt = now;
        }
      }
      const k = ctx.siteKeyOf(t.url);
      if (k && (!t.siteKey || (t._allowCrossNavUntil && Date.now() < t._allowCrossNavUntil))) {
        t.siteKey = k;
        if (!t.aiManaged) {
          const p0 = ctx.getSitePref(k);
          if (p0.muted && !t.muted) { t.muted = true; wc.setAudioMuted(true); }
        }
      }
      if (!t.incognito && !t.aiManaged && t.siteKey && t.url && !t.url.startsWith('about:')) {
        const p = ctx.getSitePref(t.siteKey);
        if (p.rememberLastUrl) ctx.patchSitePref(t.siteKey, { lastUrl: t.url });
      }
      ctx.sendState();
    };
    wc.on('audio-state-changed', (e, audible) => {
      const now = Date.now();
      t.audible = !!audible;
      t.lastAudibleAt = now;
      t.lastActiveAt = now;
      if (t.audible) { try { wc.setBackgroundThrottling(false); } catch {} }
      ctx.sendState();
    });
    wc.on('did-start-loading', () => {
      if (t.sleeping) return;
      t.loading = true;
      if (!t._hiddenByStandby) {
        try { wc.setBackgroundThrottling(false); } catch {}
      }
      ctx.sendState();
    });
    const clearLoadWatch = () => {
      if (t._loadWatchTimer) { clearTimeout(t._loadWatchTimer); t._loadWatchTimer = null; }
    };
    const showLoadErrorPage = (failedUrl, errOpts = {}) => {
      if (!failedUrl || String(failedUrl).startsWith('data:')) return;
      clearLoadWatch();
      t.loading = false;
      t.failedUrl = failedUrl;
      ctx.sendState();
      const gen = t._navGen || 0;
      let isLan = false;
      try { isLan = ctx.isPrivateLanHost(new URL(failedUrl).hostname); } catch {}
      const html = buildErrorPageHtml({
        failedUrl,
        code: errOpts.code,
        desc: errOpts.desc,
        httpStatus: errOpts.httpStatus,
        httpStatusText: errOpts.httpStatusText,
        dark: nativeTheme.shouldUseDarkColors,
        isLan,
      });
      setImmediate(() => {
        if (t._closed || wc.isDestroyed() || (t._navGen || 0) !== gen) return;
        wc.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(html)).catch(warnErr('nav', 'errorPage loadURL failed'));
      });
    };
    // Raise listener ceiling on tab WebContents so concurrent executeJavaScript / waitForPageLoad
    // listeners on did-stop-loading do not trigger MaxListenersExceededWarning.
    if (typeof wc.setMaxListeners === 'function') {
      try { wc.setMaxListeners(30); } catch {}
    }
    wc.on('did-stop-loading', () => {
      clearLoadWatch();
      t.loading = false;
      if ((!t.visible || t._hiddenByStandby) && !t.aiManaged && !isTabAudioProtected(t, Date.now(), AUDIO_THROTTLE_GRACE_MS)) {
        if (process.platform === 'win32') scheduleBgThrottle(t, 3000);
        else { try { wc.setBackgroundThrottling(true); } catch {} }
      } else if (t.aiManaged && t.aiInHost) {
        if (t.aiPip && t.aiLocation !== 'drawer') {
          try { ctx.mcpManager?.windowSurface?.schedulePipPreview?.(id, 180); } catch {}
        }
        const wakeCount = ctx.mcpManager?.windowSurface?.getWakeCount?.(id) || 0;
        if (wakeCount === 0 && !t.humanTakeover && !isTabAudioProtected(t, Date.now(), AUDIO_THROTTLE_GRACE_MS)) {
          try { wc.setBackgroundThrottling(true); } catch {}
        }
      }
      sync();
    });
    wc.on('dom-ready', () => {
      if (!t._navDomReadyAt) t._navDomReadyAt = Date.now();
      if (t.aiManaged) {
        syncMuseHudOnLoad(ctx, t);
        syncAiPipWheelGuard(t);
      }
      samplePageBgColor(t);
    });
    wc.on('did-frame-finish-load', () => {
      if (t.aiManaged) syncAiPipWheelGuard(t);
    });
    const applyPageTint = (tab, forceClear = false) => {
      if (!tab || tab._closed || tab.sleeping) return;
      const rawUrl = String(tab.url || '');
      const skip = !rawUrl || /^(?:about|data|chrome-extension|javascript):/i.test(rawUrl);
      const candidate = skip ? '' : (tab._sampledBgColor || tab._metaThemeColor || '');
      if (!skip && !candidate && !forceClear && tab.themeColor) return;
      const next = candidate;
      if (next === (tab.themeColor || '')) return;
      tab.themeColor = next;
      if (next && !tab.incognito && !tab.aiManaged && tab.siteKey) {
        const pk = themeColorPrefKey();
        const curPref = ctx.getSitePref(tab.siteKey);
        if (curPref?.[pk] !== next) ctx.patchSitePref(tab.siteKey, { [pk]: next });
      }
      const bg = next || (nativeTheme.shouldUseDarkColors ? '#18191d' : '#ffffff');
      if (tab._lastNativeBg !== bg) {
        tab._lastNativeBg = bg;
        try {
          if (tab.view && !tab.view.webContents.isDestroyed()) tab.view.setBackgroundColor(bg);
        } catch {}
      }
      ctx.sendState();
    };
    const samplePageBgColor = (tab) => {
      if (!tab || tab._closed || tab.sleeping || !tab.view || wc.isDestroyed()) return;
      const curUrl = (() => { try { return wc.getURL() || ''; } catch { return ''; } })();
      if (!curUrl || /^(?:about|data|chrome-extension|javascript):/i.test(curUrl)) {
        tab._sampledBgColor = '';
        tab._metaThemeColor = '';
        applyPageTint(tab);
        return;
      }
      const gen = tab._navGen || 0;
      wc.executeJavaScript(`(() => {
        const parse = (el) => {
          if (!el) return '';
          const c = getComputedStyle(el).backgroundColor || '';
          if (!c || c === 'transparent' || c === 'rgba(0, 0, 0, 0)') return '';
          return c;
        };
        const bg = parse(document.body) || parse(document.documentElement);
        if (bg) return { bg, meta: '' };
        const m = document.querySelector('meta[name="theme-color"]');
        return { bg: '', meta: m ? (m.getAttribute('content') || '') : '' };
      })()`, true).then((res) => {
        if (tab._closed || tab.sleeping || wc.isDestroyed() || (tab._navGen || 0) !== gen || !res) return;
        const nextSampled = normalizeHexColor(res.bg);
        if (nextSampled) {
          tab._sampledBgColor = nextSampled;
        } else if (res.meta) {
          const nextMeta = normalizeHexColor(res.meta);
          if (nextMeta && !tab._metaThemeColor) tab._metaThemeColor = nextMeta;
        }
        applyPageTint(tab);
      }).catch(() => {});
    };
    t._samplePageBgColor = () => samplePageBgColor(t);
    wc.on('did-change-theme-color', (_e, color) => {
      if (t._closed || t.sleeping) return;
      t._metaThemeColor = normalizeHexColor(color);
      applyPageTint(t);
    });
    wc.on('did-finish-load', () => {
      clearLoadWatch();
      if (t.loading) {
        t.loading = false;
        ctx.sendState();
      }
      if (!t.aiManaged && t._navStartedAt) {
        const finishMs = Date.now() - t._navStartedAt;
        if (finishMs >= 2500) {
          const domReadyMs = t._navDomReadyAt ? Math.max(0, t._navDomReadyAt - t._navStartedAt) : 0;
          const loadUrl = (() => { try { return wc.getURL() || ''; } catch { return ''; } })();
          try { logger.info('perf', 'slow-load', { url: loadUrl.slice(0, 120), domReadyMs, finishMs, httpStatus: t._lastHttpStatus || 0 }); } catch {}
        }
        t._navStartedAt = 0;
      }
      applySiteExtensions(t);
      if (t._restoreScrollOnce && (t._restoreScrollOnce.x > 0 || t._restoreScrollOnce.y > 0)) {
        const sc = t._restoreScrollOnce;
        t._restoreScrollOnce = null;
        const rx = Math.max(0, Math.round(sc.x || 0));
        const ry = Math.max(0, Math.round(sc.y || 0));
        const restoreJs = `(() => { try { window.scrollTo(${rx}, ${ry}); } catch {} })()`;
        wc.executeJavaScript(restoreJs).catch(() => {});
        setTimeout(() => {
          if (!wc.isDestroyed()) wc.executeJavaScript(restoreJs).catch(() => {});
        }, 250).unref?.();
      }
      syncMuseHudOnLoad(ctx, t);
      syncAiPipWheelGuard(t);
      if (t.aiManaged && t.aiInHost && t.aiPip && t.aiLocation !== 'drawer') {
        try { ctx.mcpManager?.windowSurface?.schedulePipPreview?.(id, 120); } catch {}
      }
      samplePageBgColor(t);
      clearTimeout(t._bgSampleTimer);
      t._bgSampleTimer = setTimeout(() => samplePageBgColor(t), 350);
      if (!t.aiManaged && !t.incognito && ctx.isMuseHostUrl?.(wc.getURL())) {
        try { ctx.onMuseWebTabLoaded?.(wc); } catch {}
      }
      if (ctx.getWinSitePref(t).browseMode === 'reader') applyReaderMode(t, true);
      clearTimeout(t.fitTimer);
      t.fitTimer = setTimeout(() => applyAutoFit(t), 200);
      clearTimeout(t.fitTimer2);
      t.fitTimer2 = setTimeout(() => applyAutoFit(t), 1100);
      if (!t.aiManaged && t._lastHttpStatus >= 400) {
        const curUrl = wc.getURL() || '';
        const status = t._lastHttpStatus;
        const statusText = t._lastHttpStatusText || '';
        const gen = t._navGen || 0;
        clearTimeout(t._httpErrTimer);
        if (/^https?:/i.test(curUrl)) {
          t._httpErrTimer = setTimeout(() => {
            if (t._closed || wc.isDestroyed() || (t._navGen || 0) !== gen) return;
            wc.executeJavaScript(`(() => {
              const textLen = (document.body?.innerText || '').trim().length;
              const imgs = document.querySelectorAll('img,canvas,video,svg').length;
              const frames = document.querySelectorAll('iframe,webview').length;
              const inputs = document.querySelectorAll('input:not([type="hidden"]),textarea,select,button,a[href]').length;
              const hasSpaRoot = !!document.querySelector('#app,#root,#__next,#__nuxt,[data-reactroot]') && document.querySelectorAll('script[src],script[type="module"]').length > 0;
              return { textLen, imgs, frames, inputs, hasSpaRoot };
            })()`).then(info => {
              if (t._closed || wc.isDestroyed() || (t._navGen || 0) !== gen) return;
              if (info && !info.hasSpaRoot && info.textLen === 0 && info.imgs === 0 && info.frames === 0 && info.inputs === 0) {
                showLoadErrorPage(curUrl, { httpStatus: status, httpStatusText: statusText });
              }
            }).catch(() => {});
          }, 900);
        }
      }
    });
    wc.on('did-navigate', (e, u, httpResponseCode, httpStatusText) => {
      clearLoadWatch();
      if (ctx.linkPreviewOwnerId === id) hideLinkPreview(true, id);
      t._navCommitted = true;
      t._lastHttpStatus = Number(httpResponseCode) || 0;
      t._lastHttpStatusText = String(httpStatusText || '');
      t._metaThemeColor = '';
      t._sampledBgColor = '';
      const isSpecialNav = !u || /^(?:about|data|chrome-extension|javascript):/i.test(String(u));
      const navSiteKey = isSpecialNav ? '' : ctx.siteKeyOf(u);
      if (isSpecialNav || (navSiteKey && t.siteKey && navSiteKey !== t.siteKey)) {
        applyPageTint(t, true);
      }
      t.naturalContentW = 0; t.pipContentW = 0; t._lastFitW = 0; t._fitResetCount = 0; t.isMobileViewport = false;
      if (isLocalCmdUrl(u) || isLocalCmdLoopbackUrl(u)) {
        markTabHiddenGateway(id);
      } else if (t._musePendingBlank && u && u !== 'about:blank' && !String(u).startsWith('javascript:')) {
        t._musePendingBlank = false;
        if (t._museWantAiWindow && !t.hiddenGateway) {
          t._museWantAiWindow = false;
          t._museWantReveal = false;
          ctx.promoteMuseAiWindow?.(id, u);
        } else if (t._museWantReveal && !t.hiddenGateway) {
          t._museWantReveal = false;
          setTimeout(() => { ctx.closeUnpinnedExtPopup?.(); }, 40);
          ctx.revealExtTab?.(wc, true);
        }
      }
      sync();
      if (t.aiManaged) {
        syncMuseHudOnLoad(ctx, t);
        syncAiPipWheelGuard(t);
      }
      if (!t.incognito && !t.hiddenGateway && !(t.sleeping && (!u || u === 'about:blank'))) ctx.addHistory(u, wc.getTitle(), { aiManaged: !!t.aiManaged, aiClientName: t.aiOwnerClientName || '', profileId: t.profileId || '' });
    });
    wc.on('update-target-url', (_e, targetUrl) => {
      updateLinkPreview(id, targetUrl);
    });
    wc.on('did-navigate-in-page', () => {
      sync();
      if (t.aiManaged && t.aiInHost && t.aiPip && t.aiLocation !== 'drawer') {
        try { ctx.mcpManager?.windowSurface?.schedulePipPreview?.(id, 220); } catch {}
      }
      clearTimeout(t._bgSampleTimer2);
      t._bgSampleTimer2 = setTimeout(() => samplePageBgColor(t), 220);
      if (!t.naturalContentW || !t.bounds || t._lastFitW !== t.bounds.width) {
        clearTimeout(t.fitTimer);
        t.fitTimer = setTimeout(() => applyAutoFit(t), 300);
      }
    });
    if (!t.aiManaged) ctx.attachBadgeHooks(wc, t, () => t.siteKey, () => ctx.focusedId === id && ctx.win && !ctx.win.isDestroyed() && ctx.win.isFocused());
    wc.on('page-title-updated', (e, title) => {
      if (t.sleeping && (!title || title === 'about:blank')) return;
      t.title = title;
      if (t.aiManaged && t.aiInHost && t.aiPip && t.aiLocation !== 'drawer') {
        try { ctx.mcpManager?.windowSurface?.schedulePipPreview?.(id, 300); } catch {}
      }
      if (!t.incognito) {
        if (!t.aiManaged) {
          const parsed = ctx.parseUnreadFromTitle(title);
          t.badgeCount = parsed.count;
          t.badgeDot = parsed.dot;
          ctx.recomputeSiteBadge(t.siteKey);
        }
        const h = ctx.store.history.find(x => x.url === wc.getURL()); if (h && title) { h.title = title; ctx.saveStoreSoon(); }
      }
      ctx.sendState();
    });
    wc.on('page-favicon-updated', (e, f) => {
      if (t.sleeping) return;
      const score = u => { const m = String(u).match(/(\d{2,4})x\1|sz=(\d+)|size=(\d+)/); return m ? +(m[1]||m[2]||m[3]) : (/apple-touch/.test(u) ? 180 : /\.svg/.test(u) ? 512 : 32); };
      const sorted = [...(f||[])].sort((a,b)=>score(b)-score(a));
      t.favicon = sorted[0] || ''; ctx.sendState();
      if (sorted.length) ctx.cachePageFavicon(wc.getURL(), sorted).catch(() => {});
    });
    wc.on('did-fail-load', async (e, code, desc, failedUrl, isMainFrame) => {
      if (!isMainFrame || code === -3 || !failedUrl || failedUrl.startsWith('data:')) return;
      clearLoadWatch();
      const fallbackHttp = !t.aiManaged ? ctx.consumeHttpsFirstFallback?.(failedUrl) : '';
      if (fallbackHttp) {
        wc.loadURL(fallbackHttp).catch(() => {});
        return;
      }
      if (code === -107 && /^https:\/\//i.test(failedUrl) && !t._httpFallbackTried && ctx.store?.settings?.lanHttpFallback === true) {
        try {
          if (ctx.isPrivateLanHost(new URL(failedUrl).hostname)) {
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
          const fallbackHost = ctx.REDIRECT_LOOP_HOST_FALLBACKS[u.hostname];
          let retryUrl = fallbackHost ? failedUrl.replace('://' + u.hostname, '://' + fallbackHost) : failedUrl;
          if (fallbackHost && u.pathname === '/' && u.searchParams.has('q')) {
            const nu = new URL(retryUrl);
            nu.pathname = '/search';
            retryUrl = nu.href;
          }
          wc.loadURL(retryUrl).catch(() => {});
          return;
        } catch {}
      }
      showLoadErrorPage(failedUrl, { code, desc });
    });
    const isMetaMuseSsoHost = (u) => {
      try {
        const h = new URL(u).hostname.toLowerCase();
        return /(?:^|\.)(?:muse\.ai|museai\.com|ecto1\.ai|meta\.com|facebook\.com|instagram\.com)$/i.test(h);
      } catch { return false; }
    };
    let lastCrossNavKey = '', lastCrossNavAt = 0;
    const handleCrossSiteNav = (e, navUrl, isMainFrame = true, isRedirect = false) => {
      if (isRedirect && isMetaMuseSsoHost(t.url || ('https://' + (t.siteKey || ''))) && isMetaMuseSsoHost(navUrl)) return false;
      if (isLocalCmdUrl(navUrl) || isLocalCmdLoopbackUrl(navUrl)) return false;
      if (t.aiManaged) return false;
      if (!isMainFrame || !navUrl || !/^https?:/i.test(navUrl)) return false;
      if (t._allowCrossNavUntil && Date.now() < t._allowCrossNavUntil) return false;
      const liveUrl = (() => { try { return wc.getURL() || ''; } catch { return ''; } })();
      if (!t.siteKey || t.url === 'about:blank' || String(t.url || '').startsWith('data:') || liveUrl.startsWith('data:') || (t.failedUrl && navUrl === t.failedUrl)) return false;
      const curRoot = rootDomainOf(t.url || ('https://' + t.siteKey));
      const nextRoot = rootDomainOf(navUrl);
      if (curRoot && nextRoot && curRoot === nextRoot) return false;
      const targetKey = ctx.siteKeyOf(navUrl);
      if (targetKey && targetKey !== t.siteKey && !isCrossSiteAuthOrPay(navUrl)) {
        e.preventDefault();
        const now = Date.now();
        if (lastCrossNavKey === targetKey && now - lastCrossNavAt < 800) return true;
        lastCrossNavKey = targetKey;
        lastCrossNavAt = now;
        const histLen = wc.navigationHistory?.length?.() ?? 0;
        const canCloseTempTab = !t.url || histLen <= 1;
        if (ctx.win && !ctx.win.isDestroyed()) {
          ctx.win.webContents.send('open-window', {
            url: navUrl,
            fromId: id,
            closeFromId: canCloseTempTab ? id : undefined,
          });
        }
        return true;
      }
      return false;
    };
    const handleMuseHudAction = (hudAct, hudNonce, meta = null) => {
      if (!t._museHudNonce || !hudNonce || hudNonce !== t._museHudNonce) return;
      if (hudAct === 'takeover') {
        if (t.humanTakeover) {
          Promise.resolve(forceReleaseCdpInputIgnore(wc)).finally(() => {
            try { if (wc && !wc.isDestroyed() && wc.debugger?.isAttached?.()) wc.debugger.detach(); } catch {}
          });
          showMuseTakeoverHud(ctx, t);
          return;
        }
        t.humanTakeover = true;
        syncAiPipWheelGuard(t);
        Promise.resolve(forceReleaseCdpInputIgnore(wc)).finally(() => {
          try { if (wc && !wc.isDestroyed() && wc.debugger?.isAttached?.()) wc.debugger.detach(); } catch {}
        });
        if (t.aiManaged && t.aiPip) {
          try { ctx.mcpManager?.setAiWindowMode?.(id, 'normal', true); } catch {}
        }
        try { t.view?.setBorderRadius?.(12); } catch {}
        showMuseTakeoverHud(ctx, t);
        ctx.focusedId = id;
        if (ctx.win && !ctx.win.isDestroyed()) {
          ctx.win.webContents.send('win-focused', id);
          ctx.win.webContents.send('mcp-event', { type: 'ai-window-mode', winId: id, mode: 'normal' });
          ctx.win.webContents.send('mcp-event', { type: 'ai-takeover-state', winId: id, active: true });
        }
        return;
      }
      if (hudAct === 'resume') {
        t.humanTakeover = false;
        t.aiReturnLocation = null;
        const userNote = String(meta?.note || '').trim().slice(0, 1000);
        let res = null;
        try {
          res = ctx.mcpManager?.resolveTakeoverByWinId?.(
            id,
            userNote || 'User completed manual action.',
            'completed',
            { keepExpanded: true }
          );
        } catch {}
        try { ctx.aiAlertOverlay?.dismissForWin?.(id); } catch {}
        // Notify Panvo AI whenever manual takeover finishes (with or without a note) so it knows
        // the user handed control back and can resume handling the window.
        if (!res?.ok && (!t.aiOwnerClientId || t.aiOwnerClientId === 'panvo_agent')) {
          try {
            ctx.panvoAgent?.notifyManualTakeoverCompleted?.({
              winId: id,
              title: t.title || '',
              url: t.url || '',
              note: userNote,
            });
          } catch {}
        }
        if (ctx.win && !ctx.win.isDestroyed()) {
          if (!res?.ok) {
            ctx.win.webContents.send('mcp-event', { type: 'takeover-resolved', id: '', winId: id, status: 'completed' });
          }
          ctx.win.webContents.send('mcp-event', { type: 'ai-takeover-state', winId: id, active: false });
        }
        // Keep expanded AI window in place after handback (do not auto-minimize to PiP/drawer)
        if (t.aiManaged && !t.aiPip && t.aiLocation !== 'drawer') {
          showMuseHud(ctx, t, { actionKey: 'default', watchOnly: true, holdMs: 0 });
        } else {
          hideMuseHud(ctx, t);
        }
        syncAiPipWheelGuard(t);
        try { t.view?.setBorderRadius?.(t.aiPip ? 11 : 12); } catch {}
      }
    };
    t._triggerHudAction = (act, meta = null) => {
      if (!t._museHudNonce) t._museHudNonce = crypto.randomBytes(16).toString('hex');
      handleMuseHudAction(String(act || ''), t._museHudNonce, meta);
      return { ok: true };
    };

    wc.on('console-message', (ev, _level, legacyMsg) => {
      const text = (ev && typeof ev === 'object' && typeof ev.message === 'string') ? ev.message : String(legacyMsg || '');
      if (!text.startsWith('__PANVO_HUD_ACT__:')) return;
      const parts = text.slice('__PANVO_HUD_ACT__:'.length).split(':');
      if (parts.length >= 2) handleMuseHudAction(parts[0], parts[1]);
    });
    wc.on('will-navigate', (e, navUrl) => {
      if (isLocalCmdUrl(navUrl) || isLocalCmdLoopbackUrl(navUrl)) {
        markTabHiddenGateway(id);
        return;
      }
      if (navUrl === 'panvo-sys://open-local-network') {
        e.preventDefault();
        if (process.platform === 'win32') {
          shell.openExternal('windowsdefender://network/').catch(() => shell.openExternal('ms-settings:network').catch(() => {}));
        } else {
          shell.openExternal('x-apple.systempreferences:com.apple.preference.security?Privacy_LocalNetwork').catch(() => {});
        }
        return;
      }
      if (navUrl === 'panvo-sys://open-proxy-settings') {
        e.preventDefault();
        ctx.sendMain('menu-action', 'settings-network');
        return;
      }
      if (!t.aiManaged && /^http:\/\//i.test(String(navUrl || ''))) {
        const upgraded = ctx.maybeUpgradeHttpsFirst?.(navUrl);
        if (upgraded && upgraded !== navUrl) {
          e.preventDefault();
          wc.loadURL(upgraded).catch(() => {});
          return;
        }
      }
      handleCrossSiteNav(e, navUrl, true);
    });
    wc.on('will-redirect', (e, navUrl, isInPlace, isMainFrame) => {
      if (isMainFrame !== false && (isLocalCmdUrl(navUrl) || isLocalCmdLoopbackUrl(navUrl))) {
        markTabHiddenGateway(id);
        return;
      }
      handleCrossSiteNav(e, navUrl, isMainFrame !== false, true);
    });
    wc.on('found-in-page', (e, res) => {
      if (ctx.findView && ctx.findTargetId === id && res) {
        const txt = res.matches ? `${res.activeMatchOrdinal} / ${res.matches}` : '0 / 0';
        ctx.findView.webContents.executeJavaScript(`(() => { const c = document.getElementById('cnt'); if (c) c.textContent = ${JSON.stringify(txt)}; })()`).catch(() => {});
      }
    });
    wc.on('enter-html-full-screen', () => {
      clearHtmlFsTimers();
      clearTimeout(t.fitTimer); t.fitTimer = null;
      clearTimeout(t.fitTimer2); t.fitTimer2 = null;
      clearTimeout(t.autoModeTimer); t.autoModeTimer = null;
      if (ctx.htmlFsId !== id) ctx.winWasFullScreenBeforeHtmlFs = !!(ctx.win && !ctx.win.isDestroyed() && ctx.win.isFullScreen());
      if (!t._preFsBounds && t.bounds && t.bounds.width >= 100 && t.bounds.height >= 80) {
        t._preFsBounds = { ...t.bounds };
      }
      ctx.htmlFsId = id;
      htmlFsEnteredAt = Date.now();
      ctx.viewsHidden = false;
      closePopView();
      closeCtxMenuView();
      closeAiDrawerView(false);
      hideResizeVeilView(true);
      closeFindView();
      stopThemeSweep();
      hideLinkPreview(true);
      ctx.destroyAllAiHudPills?.({ keepState: true });
      if (ctx.edgeView) ctx.edgeView.setVisible(false);
      ctx.markHtmlFsElInView?.(t);
      try { ctx.win?.setBackgroundColor?.('#000000'); } catch {}
      syncMacTrafficLights();
      for (const [wid, item] of ctx.wins.entries()) {
        if (wid !== id && item.visible) { item.view.setVisible(false); item.visible = false; }
      }
      if (!t._preFsZoom) {
        try { t._preFsZoom = wc.getZoomFactor() || 1; } catch { t._preFsZoom = 1; }
      }
      if (Math.abs((wc.getZoomFactor() || 1) - 1) >= 0.01) {
        try { wc.setZoomFactor(1); } catch {}
      }
      t.view.setBorderRadius(0);
      t._borderRadius = 0;
      ctx.win.contentView.addChildView(t.view);
      if (!t.visible) { t.view.setVisible(true); t.visible = true; }
      const applyFullBounds = () => {
        if (ctx.htmlFsId !== id || !ctx.win || ctx.win.isDestroyed()) return;
        const cvb = ctx.win.contentView?.getBounds?.() || ctx.win.getContentBounds();
        const nb = { x: 0, y: 0, width: Math.max(1, Math.round(cvb.width)), height: Math.max(1, Math.round(cvb.height)) };
        if (!t.bounds || t.bounds.x !== nb.x || t.bounds.y !== nb.y || t.bounds.width !== nb.width || t.bounds.height !== nb.height) {
          t.view.setBounds(nb);
          t.bounds = nb;
        }
        if (!t.visible) { t.view.setVisible(true); t.visible = true; }
      };
      applyFullBounds();
      focusHtmlFsView(id);
      htmlFsFocusTimers.push(setTimeout(() => focusHtmlFsView(id), 120));
      htmlFsFocusTimers.push(setTimeout(() => focusHtmlFsView(id), 320));
      try { ctx.macDragGuard?.setHtmlFsAutoResize?.(true); } catch {}
      // Track macOS/Windows fullscreen transition frame-by-frame (16ms) so t.view never lags behind contentView's expanding height.
      let pollTicks = 0;
      htmlFsPollTimer = setInterval(() => {
        pollTicks++;
        if (ctx.htmlFsId !== id || !ctx.win || ctx.win.isDestroyed() || pollTicks > 60) {
          if (htmlFsPollTimer) { clearInterval(htmlFsPollTimer); htmlFsPollTimer = null; }
          return;
        }
        applyFullBounds();
      }, 16);
      startHtmlFsWatch(id);
      ctx.sendMain('html-fullscreen', { id, full: true });
    });
    wc.on('leave-html-full-screen', () => {
      exitHtmlFullscreen(id, { reason: 'leave-html-full-screen' });
    });
    wc.on('render-process-gone', (e, details) => {
      if (details?.reason && details.reason !== 'clean-exit') {
        console.error('[render-process-gone]', id, details.reason, t.url);
        if (t.url && !t.url.startsWith('data:')) {
          const now = Date.now();
          t._crashTimes = (t._crashTimes || []).filter(ts => now - ts < 15000);
          t._crashTimes.push(now);
          if (t._crashTimes.length <= 2) {
            const delay = t._crashTimes.length === 1 ? 400 : 1200;
            setTimeout(() => { try { if (!t._closed && !wc.isDestroyed()) wc.reload(); } catch {} }, delay);
          } else {
            const dark = nativeTheme.shouldUseDarkColors;
            const failedUrl = t.url;
            t.loading = false; t.failedUrl = failedUrl; ctx.sendState();
            const escH = s => String(s || '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
            const html = `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>页面渲染异常</title><style>*{box-sizing:border-box;margin:0;font-family:-apple-system,"SF Pro Display","Segoe UI Variable","Segoe UI","PingFang SC","Microsoft YaHei UI","Microsoft YaHei",sans-serif}body{height:100vh;display:flex;align-items:center;justify-content:center;padding:24px;background:${dark ? '#16171b' : '#f5f6f9'};color:${dark ? '#f5f5f7' : '#1d1d1f'}}.box{max-width:400px;width:100%;text-align:center;padding:32px 26px;border-radius:24px;background:${dark ? 'rgba(38,40,48,.92)' : 'rgba(255,255,255,.94)'};border:1px solid ${dark ? 'rgba(255,255,255,.12)' : 'rgba(0,0,0,.08)'}}h3{font-size:17px;font-weight:600;margin-bottom:8px}p{font-size:13px;opacity:.65;line-height:1.55;margin-bottom:18px}a{display:inline-flex;align-items:center;justify-content:center;padding:9px 22px;border-radius:999px;font-size:13.5px;font-weight:600;text-decoration:none;background:${dark ? '#f5f5f7' : '#1d1d1f'};color:${dark ? '#111' : '#fff'}}</style></head><body><div class="box"><h3>页面渲染进程异常</h3><p>该网页连续崩溃已暂停自动刷新（${escH(details.reason)}），请点击下方按钮手动重新加载。</p><a href="${escH(failedUrl)}">重新加载</a></div></body></html>`;
            wc.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(html)).catch(warnErr('renderer', 'crashPage loadURL failed'));
          }
        }
      }
    });
    let pendingPopupMeta = null;
    wc.setWindowOpenHandler(({ url: u, disposition, features }) => {
      if (isLocalCmdUrl(u) || isLocalCmdLoopbackUrl(u)) {
        startLocalCmdServer(ctx).catch(() => {});
        const cv = ensureCmdChannelView();
        const cwc = cv?.webContents;
        if (cv && cwc && !cwc.isDestroyed()) {
          try { cv.setVisible(false); } catch {}
          const target = getLocalCmdRedirectUrl(u) || u;
          cwc.loadURL(target).catch(() => {});
        }
        return { action: 'deny' };
      }
      const decision = classifyWindowOpen(u, disposition, features, {
        aiManaged: t.aiManaged,
        isAuthUrl,
        isCrossSiteAuthOrPay,
      });
      if (decision.mode === 'deny') return { action: 'deny' };
      if (decision.mode === 'ai-inplace') {
        if (u && /^https?:/i.test(u)) wc.loadURL(u).catch(() => {});
        return { action: 'deny' };
      }
      if (decision.mode === 'popup') {
        pendingPopupMeta = { initialBlank: !!decision.initialBlank, hasFeatures: !!decision.hasFeatures };
        const wm = String(features || '').match(/(?:^|,)\s*width\s*=\s*(\d+)/i);
        const hm = String(features || '').match(/(?:^|,)\s*height\s*=\s*(\d+)/i);
        const pw = wm ? Math.max(360, Math.min(960, +wm[1])) : 520;
        const ph = hm ? Math.max(420, Math.min(900, +hm[1])) : 680;
        const parentIsFs = !!(process.platform === 'darwin' && ctx.win && !ctx.win.isDestroyed() && ctx.win.isFullScreen());
        return {
          action: 'allow',
          overrideBrowserWindowOptions: {
            parent: (!parentIsFs && ctx.win && !ctx.win.isDestroyed()) ? ctx.win : undefined,
            width: pw,
            height: ph,
            center: true,
            show: !decision.initialBlank,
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
              preload: path.join(SRC_DIR, 'web-preload.js'),
              contextIsolation: true,
              nodeIntegration: false,
              sandbox: true,
            },
          },
        };
      }
      if (u && ctx.win && !ctx.win.isDestroyed()) {
        const payload = decision.background ? { url: u, fromId: id, noFocus: true } : { url: u, fromId: id };
        ctx.win.webContents.send('open-window', payload);
      }
      return { action: 'deny' };
    });
    wc.on('did-create-window', (childWin) => {
      const meta = pendingPopupMeta;
      pendingPopupMeta = null;
      let showTimer = null;
      let popupLoadTimer = null;
      let popupNavGen = 0;
      let popupCommitted = false;
      let redirectedToTab = false;
      const clearPopupWatch = () => {
        if (popupLoadTimer) { clearTimeout(popupLoadTimer); popupLoadTimer = null; }
      };
      const showPopupError = (failedUrl, errOpts = {}) => {
        if (!failedUrl || String(failedUrl).startsWith('data:') || childWin.isDestroyed()) return;
        clearPopupWatch();
        if (showTimer) { clearTimeout(showTimer); showTimer = null; }
        if (!childWin.isVisible()) childWin.show();
        const gen = popupNavGen;
        let isLan = false;
        try { isLan = ctx.isPrivateLanHost(new URL(failedUrl).hostname); } catch {}
        const html = buildErrorPageHtml({
          failedUrl,
          code: errOpts.code,
          desc: errOpts.desc,
          httpStatus: errOpts.httpStatus,
          httpStatusText: errOpts.httpStatusText,
          dark: nativeTheme.shouldUseDarkColors,
          isLan,
        });
        setImmediate(() => {
          if (childWin.isDestroyed() || childWin.webContents.isDestroyed() || popupNavGen !== gen) return;
          childWin.webContents.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(html)).catch(() => {});
        });
      };
      try {
        childWin.setMenuBarVisibility(false);
        if (process.platform === 'darwin') {
          childWin.setFullScreenable(false);
          if (ctx.win && !ctx.win.isDestroyed() && ctx.win.isFullScreen()) {
            childWin.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true, skipTransformProcessType: true });
            childWin.setAlwaysOnTop(true, 'floating');
            childWin.center();
          }
          try { app.dock?.show(); } catch {}
        }
        if (ctx.DESKTOP_UA) childWin.webContents.setUserAgent(ctx.DESKTOP_UA, ctx.getAcceptLanguages());
        const cwc = childWin.webContents;
        cwc.on('before-input-event', (e, input) => {
          if (input.type === 'keyUp') {
            if ((ctx.switcherArmed || ctx.switcherVisible) && isSwitcherCommitKeyUp(input)) {
              stopSwitcherModWatch();
              ctx.switcherArmed = false;
              ctx.win?.webContents?.send('menu-action', 'switch-win-commit');
            }
            return;
          }
          if (input.type !== 'keyDown') return;
          const k = (input.key || '').toLowerCase();
          if ((ctx.switcherArmed || ctx.switcherVisible) && k === 'escape') { e.preventDefault(); stopSwitcherModWatch(); ctx.switcherArmed = false; ctx.win?.webContents?.send('menu-action', 'switch-win-cancel'); return; }
          if ((ctx.switcherArmed || ctx.switcherVisible) && (k === 'enter' || k === ' ')) { e.preventDefault(); stopSwitcherModWatch(); ctx.switcherArmed = false; ctx.win?.webContents?.send('menu-action', 'switch-win-commit'); return; }
          if ((ctx.switcherArmed || ctx.switcherVisible) && k === 'arrowright') { e.preventDefault(); ctx.win?.webContents?.send('menu-action', 'switch-win-next'); return; }
          if ((ctx.switcherArmed || ctx.switcherVisible) && k === 'arrowleft') { e.preventDefault(); ctx.win?.webContents?.send('menu-action', 'switch-win-prev'); return; }
          const swAccel = getShortcut('switch-window');
          if (matchAccelerator(input, swAccel) || (swAccel && matchAccelerator({ ...input, shift: false }, swAccel) && input.shift) || isBackquoteSwitch(input, k)) {
            e.preventDefault();
            ctx.switcherArmed = true;
            startSwitcherModWatch();
            if (ctx.win && !ctx.win.isDestroyed()) {
              try { ctx.win.focus(); } catch {}
              ctx.win.webContents.send('menu-action', input.shift ? 'switch-win-prev' : 'switch-win-next');
            }
          }
        });
        cwc.on('will-navigate', (e, navUrl) => {
          if (navUrl === 'panvo-sys://open-local-network') {
            e.preventDefault();
            if (process.platform === 'win32') {
              shell.openExternal('windowsdefender://network/').catch(() => shell.openExternal('ms-settings:network').catch(() => {}));
            } else {
              shell.openExternal('x-apple.systempreferences:com.apple.preference.security?Privacy_LocalNetwork').catch(() => {});
            }
            return;
          }
          if (navUrl === 'panvo-sys://open-proxy-settings') {
            e.preventDefault();
            ctx.sendMain('menu-action', 'settings-network');
            if (ctx.win && !ctx.win.isDestroyed()) ctx.win.focus();
            return;
          }
        });
        cwc.on('did-start-navigation', (e, navUrl, isInPlace, isMainFrame) => {
          if (shouldDetachDebuggerForUrl(navUrl)) {
            try { if (cwc.debugger?.isAttached?.()) cwc.debugger.detach(); } catch {}
          }
          if (!isMainFrame || isInPlace) return;
          clearPopupWatch();
          if (navUrl && /^https?:/i.test(navUrl)) {
            popupNavGen++;
            popupCommitted = false;
            const gen = popupNavGen;
            popupLoadTimer = setTimeout(() => {
              popupLoadTimer = null;
              if (childWin.isDestroyed() || cwc.isDestroyed() || popupNavGen !== gen || popupCommitted) return;
              if (!cwc.isLoading()) return;
              try { cwc.stop(); } catch {}
              showPopupError(navUrl, { code: -118, desc: 'ERR_CONNECTION_TIMED_OUT' });
            }, CONNECT_TIMEOUT_MS);
          }
        });
        cwc.on('did-navigate', () => { clearPopupWatch(); popupCommitted = true; });
        cwc.on('did-finish-load', () => { clearPopupWatch(); });
        cwc.on('did-stop-loading', () => { clearPopupWatch(); });
        cwc.on('did-fail-load', (e, code, desc, failedUrl, isMainFrame) => {
          if (!isMainFrame || code === -3 || !failedUrl || failedUrl.startsWith('data:')) return;
          showPopupError(failedUrl, { code, desc });
        });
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
              if (ctx.win && !ctx.win.isDestroyed()) ctx.win.webContents.send('open-window', { url: target, fromId: id });
              if (!childWin.isDestroyed()) childWin.destroy();
              return;
            }
            if (!childWin.isDestroyed() && !childWin.isVisible()) childWin.show();
          };
          cwc.on('will-navigate', handleBlankNav);
          cwc.on('did-navigate', handleBlankNav);
        }
        cwc.setWindowOpenHandler(({ url: cu, disposition: cDisp }) => {
          if (cu && !cu.startsWith('javascript:') && cu !== 'about:blank' && ctx.win && !ctx.win.isDestroyed()) {
            const payload = String(cDisp || '').trim().toLowerCase() === 'background-tab'
              ? { url: cu, fromId: id, noFocus: true }
              : { url: cu, fromId: id };
            ctx.win.webContents.send('open-window', payload);
          }
          return { action: 'deny' };
        });
        childWin.on('closed', () => {
          if (showTimer) { clearTimeout(showTimer); showTimer = null; }
          clearPopupWatch();
          if (redirectedToTab) return;
          try {
            if (process.platform === 'darwin') {
              try { app.dock?.show(); } catch {}
              try { app.focus({ steal: true }); } catch {}
            }
            if (ctx.win && !ctx.win.isDestroyed()) {
              if (!ctx.win.isVisible()) ctx.win.show();
              ctx.win.focus();
              ctx.sendMain('relayout');
            }
            if (!wc.isDestroyed()) wc.focus();
          } catch {}
        });
      } catch {}
    });
    wc.on('context-menu', (e, p) => contextMenu(id, wc, p));
    wc.on('devtools-opened', () => {
      const dtWc = wc.devToolsWebContents;
      if (!dtWc || dtWc.isDestroyed() || customDevToolsWc.has(dtWc)) return;
      setTimeout(() => syncDevToolsExtensions(wc), 450);
    });
    wc.on('before-input-event', (e, input) => {
      if (process.platform === 'darwin' && t.aiManaged && input.type === 'keyDown') {
        const dk = String(input.key || '').toLowerCase();
        const dc = String(input.code || '').toLowerCase();
        if (dk === 'f5' || dk === 'dictation' || dc === 'f5') {
          e.preventDefault();
          return;
        }
      }
      // Never route AI synthetic CDP keystrokes through Panvo host shortcuts.
      if (t.aiManaged && isCdpInputActive(wc)) return;
      handleShortcut(e, input, id);
      if (!e.defaultPrevented && t.aiManaged && !t.humanTakeover && !isCdpInputActive(wc)) {
        if (!t.aiPip && input.type === 'keyDown') {
          const k = String(input.key || '').toLowerCase();
          if (k === 'escape' && !input.meta && !input.control && !input.alt && !input.shift && t._museHudNonce) {
            e.preventDefault();
            handleMuseHudAction('takeover', t._museHudNonce);
            return;
          }
          if (!['shift', 'control', 'alt', 'meta', 'capslock'].includes(k)) {
            flashMuseHudHint(wc);
          }
        }
        e.preventDefault();
      }
    });
    wc.on('close', () => {
      if (t._closed || !ctx.wins.has(id)) return;
      closeWin(id);
      if (ctx.win && !ctx.win.isDestroyed() && ctx.win.webContents && !ctx.win.webContents.isDestroyed()) {
        ctx.win.webContents.send('close-window', id);
      }
    });
    t._isAuthTemp = isAuthUrl(url) && ctx.wins.size > 1;
    wc.on('did-start-navigation', (e, navUrl, isInPlace, isMainFrame) => {
      if (isMainFrame && (isLocalCmdUrl(navUrl) || isLocalCmdLoopbackUrl(navUrl))) {
        markTabHiddenGateway(id);
      }
      if (t.aiManaged && shouldDetachDebuggerForUrl(navUrl)) {
        try { if (wc.debugger?.isAttached?.()) wc.debugger.detach(); } catch {}
      }
      if (isMainFrame) clearTimeout(t._authCloseTimer);
      if (!isMainFrame || isInPlace) return;
      clearLoadWatch();
      if (navUrl && /^https?:/i.test(navUrl)) {
        t._navGen = (t._navGen || 0) + 1;
        t._navCommitted = false;
        t._navStartedAt = Date.now();
        t._navDomReadyAt = 0;
        t._lastHttpStatus = 0;
        t._lastHttpStatusText = '';
        if (!t.aiManaged) {
          const gen = t._navGen;
          t._loadWatchTimer = setTimeout(() => {
            t._loadWatchTimer = null;
            if (t._closed || wc.isDestroyed() || t._navGen !== gen || t._navCommitted) return;
            if (!wc.isLoading()) return;
            try { wc.stop(); } catch {}
            showLoadErrorPage(navUrl, { code: -118, desc: 'ERR_CONNECTION_TIMED_OUT' });
          }, CONNECT_TIMEOUT_MS);
        }
      }
    });
    wc.on('did-finish-load', () => {
      if (!t._isAuthTemp || t._closed || t.aiManaged || ctx.wins.size <= 1) return;
      clearTimeout(t._authCloseTimer);
      t._authCloseTimer = setTimeout(async () => {
        if (t._closed || !ctx.wins.has(id) || wc.isDestroyed() || wc.isLoading() || ctx.wins.size <= 1) return;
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
            if (ctx.win && !ctx.win.isDestroyed() && ctx.win.webContents && !ctx.win.webContents.isDestroyed()) {
              ctx.win.webContents.send('close-window', id);
            }
          }
        } catch {}
      }, 2600);
    });
    let lastMouseDownEv = null;
    const isCursorInAiBounds = () => {
      try {
        if (!ctx.win || ctx.win.isDestroyed() || !t.bounds) return false;
        const cb = ctx.win.getContentBounds(), p = screen.getCursorScreenPoint();
        const rx = p.x - cb.x, ry = p.y - cb.y;
        const pad = process.platform === 'win32' ? 16 : 4;
        if (rx >= t.bounds.x - pad && rx <= t.bounds.x + t.bounds.width + pad && ry >= t.bounds.y - pad && ry <= t.bounds.y + t.bounds.height + pad) {
          return true;
        }
        // Fallback for Windows fractional DPI scaling where getCursorScreenPoint/getContentBounds may drift from view DIP bounds
        const ev = lastMouseDownEv;
        if (ev && Number.isFinite(ev.x) && Number.isFinite(ev.y)) {
          return ev.x >= 0 && ev.y >= 0 && ev.x <= t.bounds.width + pad && ev.y <= t.bounds.height + pad;
        }
        return false;
      } catch { return false; }
    };
    wc.on('input-event', (_e, ev) => {
      if (t.visible && !t._closed && (ev?.type === 'mouseDown' || ev?.type === 'keyDown' || ev?.type === 'mouseWheel')) {
        t.lastActiveAt = Date.now();
      }
      if (ev?.type === 'mouseDown' && t.visible && !t._closed) {
        if (isCdpInputActive(wc)) return;
        lastMouseDownEv = ev;
        t._lastMouseDownAt = Date.now();
        ctx.dismissAgentPanelIfOutside?.();
        if (t.aiManaged && (t.aiPip || t.aiLocation === 'drawer')) {
          if (t.aiPip && t.aiLocation !== 'drawer' && isCursorInAiBounds()) {
            closePopView();
            wc.executeJavaScript('window.getSelection?.()?.removeAllRanges?.();document.activeElement?.blur?.()').catch(() => {});
            ctx.win.webContents.send('mcp-event', { type: 'ai-pip-clicked', winId: id });
          }
          return;
        }
        closePopView();
        if (ctx.focusedId !== id) ctx.win.webContents.send('win-focused', id);
      }
    });
    wc.on('focus', () => {
      if (t._closed || t._closing || t.hiddenGateway) return;
      if (t.aiManaged && (t.aiPip || t.aiLocation === 'drawer')) {
        if (!t.humanTakeover && !isCdpInputActive(wc) && isMainWindowForeground()) {
          setImmediate(() => {
            try {
              if (!t.aiManaged || t.humanTakeover || isCdpInputActive(wc) || wc.isDestroyed() || !wc.isFocused?.()) return;
              if (!isMainWindowForeground()) return;
              restoreUserFocusTarget(null, wc);
            } catch {}
          });
        }
        return;
      }
      if (!t.visible) return;
      if (ctx.edgeTarget && !isEdgeGuideRunning()) startEdgeGuideLoop();
      const now = Date.now();
      if (now - (t._hiddenAt || 0) < 350) return;
      if (now - (t._focusFromRendererAt || 0) < 500) return;
      const recentClick = now - (t._lastMouseDownAt || 0) < 400;
      if (ctx.focusedId !== id && !recentClick) return;
      ctx._lastUserFocusWc = wc;
      if (recentClick) closePopView();
      if (ctx.chromeExts && !isMuseGatewayLocked() && !t.incognito && !t.aiManaged && !String(t.url || '').startsWith('chrome-extension://')) {
        try { ctx.chromeExts.selectTab(wc); } catch {}
      }
      ctx.win.webContents.send('win-focused', id);
    });
    t.extBackground = !!opts?.extBackground || t.hiddenGateway;
    if (!isAi && !t.extBackground && !t.hiddenGateway) ctx.focusedId = id;
    const isExtPage = String(url || '').startsWith('chrome-extension://');
    if (ctx.chromeExts && !isIncog && !isAi && !isExtPage && ctx.win && !ctx.win.isDestroyed()) {
      t._addingToExt = true;
      try {
        ctx.chromeExts.addTab(wc, ctx.win);
        if (!t.extBackground && !isMuseGatewayLocked()) ctx.chromeExts.selectTab(wc);
      } catch (err) {
        console.warn('[ext] addTab:', err.message);
      } finally {
        t._addingToExt = false;
      }
      ctx.ensureMuseGatewayAttachedIfOpen?.();
    }
    if (!isIncog && !isAi && initialKey && ctx.bgMonitors.has(initialKey)) ctx.stopBgMonitor(initialKey);
    if (!opts?.deferLoad) {
      const initTarget = ctx.normalizeInput(url || 'about:blank');
      const finalTarget = isAi ? initTarget : (ctx.maybeUpgradeHttpsFirst?.(initTarget) || initTarget);
      wc.loadURL(finalTarget).catch(() => {});
    }
    ctx.sendState();
    return id;
  }
  function finalizeSleepWin(id, expectedGen) {
    const t = ctx.wins.get(id);
    if (!t || t._closed || t.sleeping || t.aiManaged || t.hiddenGateway) return false;
    if (expectedGen != null && t._sleepGen !== expectedGen) return false;
    const sleepUrl = t.url || t.sleepingUrl || '';
    if (!sleepUrl || sleepUrl.startsWith('about:') || sleepUrl.startsWith('data:')) return false;
    clearTimeout(t.autoModeTimer); clearTimeout(t.fitTimer); clearTimeout(t.fitTimer2);
    clearTimeout(t._loadWatchTimer); clearTimeout(t._bgSampleTimer); clearTimeout(t._bgSampleTimer2);
    cancelBgThrottle(t);
    ctx.cancelHiddenTabSleep?.(id);
    t.sleepingUrl = sleepUrl;
    t.sleepingTitle = t.title || t.sleepingTitle || '';
    t.sleepingFavicon = t.favicon || t.sleepingFavicon || '';
    t.sleepingBounds = t.bounds ? { ...t.bounds } : (t.sleepingBounds || null);
    t.sleeping = true;
    t.visible = false;
    t.loading = false;
    const oldView = t.view;
    const oldWc = oldView?.webContents || null;
    t.view = null;
    if (t.wcId) {
      winsByWcId.delete(t.wcId);
      t.wcId = 0;
    }
    try {
      if (ctx.win && !ctx.win.isDestroyed() && oldView) ctx.win.contentView.removeChildView(oldView);
    } catch {}
    try {
      if (oldWc && !oldWc.isDestroyed()) {
        oldWc.removeAllListeners();
        oldWc.close();
      }
    } catch {}
    ctx.sendState();
    return true;
  }

  function sleepWin(id) {
    const t = ctx.wins.get(id);
    if (!t || t._closed || t.sleeping || t.aiManaged || t.hiddenGateway) return false;
    const sleepUrl = t.url || t.sleepingUrl || '';
    if (!sleepUrl || sleepUrl.startsWith('about:') || sleepUrl.startsWith('data:')) return false;
    const gen = (t._sleepGen = (t._sleepGen || 0) + 1);
    const oldWc = t.view?.webContents || null;
    if (oldWc && !oldWc.isDestroyed()) {
      const skipGpuCapture = Boolean(t._hiddenByStandby || !ctx.win || ctx.win.isDestroyed() || !ctx.win.isVisible() || ctx.win.isMinimized());
      const snapP = (!skipGpuCapture && typeof oldWc.capturePage === 'function')
        ? Promise.race([oldWc.capturePage().catch(() => null), new Promise(r => setTimeout(() => r(null), 250))])
        : Promise.resolve(null);
      const scrollP = typeof oldWc.executeJavaScript === 'function'
        ? Promise.race([
            oldWc.executeJavaScript('({x:Math.round(window.scrollX||0),y:Math.round(window.scrollY||0)})').catch(() => null),
            new Promise(r => setTimeout(() => r(null), 150)),
          ])
        : Promise.resolve(null);
      Promise.all([snapP, scrollP]).then(([img, scrollPos]) => {
        const cur = ctx.wins.get(id);
        if (!cur || cur._closed || cur.sleeping || cur._sleepGen !== gen) return;
        if (scrollPos && typeof scrollPos === 'object') {
          cur.sleepingScroll = { x: Math.max(0, Number(scrollPos.x) || 0), y: Math.max(0, Number(scrollPos.y) || 0) };
        }
        try {
          if (img && typeof img.isEmpty === 'function' && !img.isEmpty()) {
            const sz = typeof img.getSize === 'function' ? img.getSize() : null;
            const outImg = (sz && sz.width > 960 && typeof img.resize === 'function')
              ? img.resize({ width: 960, quality: 'good' })
              : img;
            const buf = typeof outImg.toJPEG === 'function' ? outImg.toJPEG(72) : null;
            if (buf && buf.length > 0) {
              ctx.sendMain?.('win-sleep-snapshot', { id, dataUrl: 'data:image/jpeg;base64,' + buf.toString('base64') });
            }
          }
        } catch {}
        finalizeSleepWin(id, gen);
      }).catch(() => {
        finalizeSleepWin(id, gen);
      });
      return true;
    }
    return finalizeSleepWin(id, gen);
  }

  function wakeWin(id, targetUrl = '') {
    const t = ctx.wins.get(id);
    if (!t || t._closed) return null;
    t._sleepGen = (t._sleepGen || 0) + 1;
    if (!t.sleeping && t.view && t.view.webContents && !t.view.webContents.isDestroyed()) return t;
    const wakeUrl = String(targetUrl || t.sleepingUrl || t.url || '').trim() || 'about:blank';
    const savedScroll = (!targetUrl && t.sleepingScroll && (t.sleepingScroll.x > 0 || t.sleepingScroll.y > 0))
      ? { x: t.sleepingScroll.x, y: t.sleepingScroll.y }
      : null;
    if (t.view && t.view.webContents && !t.view.webContents.isDestroyed()) {
      t.sleeping = false;
      t.sleepingUrl = '';
      t.sleepingTitle = '';
      t.sleepingFavicon = '';
      t.sleepingScroll = null;
      if (savedScroll) t._restoreScrollOnce = savedScroll;
      t.lastActiveAt = Date.now();
      try { t.view.webContents.setBackgroundThrottling(false); } catch {}
      t.view.webContents.loadURL(wakeUrl).catch(() => {});
      return t;
    }
    const savedBounds = t.bounds || t.sleepingBounds || null;
    const savedTitle = t.sleepingTitle || t.title || '';
    const savedFavicon = t.sleepingFavicon || t.favicon || '';
    const savedMuted = !!t.muted;
    createWin(wakeUrl, t.siteKey, id, t.incognito, t.profileId, {
      ...(savedBounds ? { initialBounds: savedBounds } : {}),
    });
    const nt = ctx.wins.get(id);
    if (nt) {
      if (savedTitle && (!nt.title || nt.title === '新窗口')) nt.title = savedTitle;
      if (savedFavicon && !nt.favicon) nt.favicon = savedFavicon;
      if (savedScroll) nt._restoreScrollOnce = savedScroll;
      if (savedMuted) {
        nt.muted = true;
        try { nt.view?.webContents?.setAudioMuted?.(true); } catch {}
      }
      nt.lastActiveAt = Date.now();
    }
    return nt || null;
  }

  function reloadWinContents(id, ignoreCache = false) {
    const t = ctx.wins.get(id);
    if (!t || t._closed) return;
    if (t.sleeping) {
      wakeWin(id);
      return;
    }
    const wc = t?.view?.webContents;
    if (!wc || wc.isDestroyed()) return;
    const raw = wc.getURL() || '';
    if (raw.startsWith('data:text/html') && t.failedUrl) {
      t._allowCrossNavUntil = Date.now() + 2500;
      wc.loadURL(t.failedUrl).catch(() => {});
      return;
    }
    if (ignoreCache) wc.reloadIgnoringCache();
    else wc.reload();
  }
  function markTabHiddenGateway(idOrWc) {
    let id = null;
    let t = null;
    if (typeof idOrWc === 'number') {
      id = idOrWc;
      t = ctx.wins.get(id);
    } else if (idOrWc && typeof idOrWc === 'object') {
      for (const [wid, tw] of ctx.wins.entries()) {
        if (tw?.view?.webContents === idOrWc) { id = wid; t = tw; break; }
      }
    }
    if (!t || t._closed) return false;
    const wasExposed = !t.hiddenGateway;
    t.hiddenGateway = true;
    t.extBackground = true;
    t._musePendingBlank = false;
    t._museWantReveal = false;
    if (t.view && !t.view.webContents?.isDestroyed?.()) {
      try { t.view.setVisible(false); } catch {}
    }
    t.visible = false;
    if (ctx.focusedId === id) {
      const fallback = [...ctx.wins.entries()].reverse().find(([wid, tw]) => wid !== id && !tw?._closed && !tw?.hiddenGateway);
      ctx.focusedId = fallback ? fallback[0] : null;
    }
    if (wasExposed && ctx.win && !ctx.win.isDestroyed() && ctx.win.webContents && !ctx.win.webContents.isDestroyed()) {
      t._detachingGatewayCard = true;
      clearTimeout(t._detachGatewayTimer);
      t._detachGatewayTimer = setTimeout(() => { t._detachingGatewayCard = false; }, 1500);
      ctx.win.webContents.send('close-window', id);
    }
    ctx.sendState();
    return true;
  }
  function closeWin(id) {
    const t = ctx.wins.get(id); if (!t) return;
    ctx.cancelHiddenTabSleep?.(id);
    clearTimeout(t.autoModeTimer); clearTimeout(t.fitTimer); clearTimeout(t.fitTimer2); clearTimeout(t._authCloseTimer); clearTimeout(t._aiZoomFallbackTimer); clearTimeout(t._aiPipZoomTimer); clearTimeout(t._loadWatchTimer); clearTimeout(t._detachGatewayTimer); clearTimeout(t._bgSampleTimer); clearTimeout(t._bgSampleTimer2);
    clearMuseHudTimer(t);
    ctx.destroyAiHudPill?.(id, { clearState: true });
    t._closed = true;
    const closedKey = t.siteKey;
    ctx.wins.delete(id);
    ctx.mediaClock.delete(id);
    if (t.wcId) winsByWcId.delete(t.wcId);
    if (ctx.htmlFsId === id) {
      exitHtmlFullscreen(id, { reason: 'close-win' });
    }
    if (ctx.linkPreviewOwnerId === id) hideLinkPreview(true, id);
    if (ctx.findTargetId === id) closeFindView();
    if (ctx.popOpenState) closePopView();
    if (ctx.extPopupMeta && !ctx.extPopupMeta.pinned && String(ctx.extPopupMeta.winId) === String(id)) {
      ctx.closeUnpinnedExtPopup?.();
    }
    const closingView = t.view;
    try { ctx.mcpManager?.onWindowClosed?.(id, closingView); } catch {}
    const viewWc = closingView?.webContents || null;
    preserveFocusAcrossOverlayOp(() => {
      try { if (ctx.win && !ctx.win.isDestroyed() && closingView) ctx.win.contentView.removeChildView(closingView); } catch {}
      try {
        const hw = ctx.mcpManager?.windowSurface?.getHostWindow?.();
        if (hw && !hw.isDestroyed?.() && closingView) hw.contentView?.removeChildView?.(closingView);
      } catch {}
      try {
        if (viewWc && !viewWc.isDestroyed()) {
          viewWc.removeAllListeners();
          viewWc.close();
        }
      } catch {}
    }, viewWc);
    t.view = null;
    if (ctx.focusedId === id) ctx.focusedId = ctx.wins.size ? [...ctx.wins.keys()][ctx.wins.size - 1] : null;
    if (!t.aiManaged && closedKey && ctx.win && !ctx.win.isDestroyed()) {
      ctx.syncBgMonitors();
      ctx.recomputeSiteBadge(closedKey);
      if (closedKey === ctx.GMAIL_HOST) setTimeout(() => ctx.pollGmailUnread(), 1200);
      if (closedKey === ctx.GITHUB_HOST) setTimeout(() => ctx.pollGithubUnread(), 1200);
    }
    ctx.sendState();
  }

  const devToolsWinByWc = new WeakMap();
  const syncedDevToolsWc = new WeakSet();
  const customDevToolsWc = new WeakSet();
  function buildDevToolsExtensionInfos(targetSes) {
    const out = [];
    const seen = new Set();
    const collect = (sesObj) => {
      if (!sesObj) return;
      const extApi = sesObj.extensions || sesObj;
      const list = typeof extApi?.getAllExtensions === 'function' ? extApi.getAllExtensions() : [];
      for (const ext of list) {
        const rawPage = ext?.manifest?.devtools_page;
        if (!ext?.id || !rawPage || seen.has(ext.id)) continue;
        seen.add(ext.id);
        const cleanPage = String(rawPage).replace(/^(?:\.\/|\/)+/, '');
        out.push({
          startPage: `chrome-extension://${ext.id}/${cleanPage}`,
          name: String(ext.name || ext.manifest?.name || ext.id),
          exposeExperimentalAPIs: false,
          hostsPolicy: { runtimeAllowedHosts: ['<all_urls>'], runtimeBlockedHosts: [] },
        });
      }
    };
    try { collect(targetSes); } catch {}
    if (!out.length && targetSes?.isPersistent?.()) {
      try { collect(session.fromPartition(ctx.PARTITION)); } catch {}
    }
    return out;
  }
  function syncDevToolsExtensions(wc) {
    if (!wc || wc.isDestroyed()) return;
    const dtWc = wc.devToolsWebContents;
    if (!dtWc || dtWc.isDestroyed() || syncedDevToolsWc.has(dtWc)) return;
    const extInfos = buildDevToolsExtensionInfos(wc.session);
    if (!extInfos.length) return;
    syncedDevToolsWc.add(dtWc);
    const payloadJson = JSON.stringify(extInfos);
    const injectScript = `(() => {
      if (window.__panvoDtExtSyncRunning) return;
      window.__panvoDtExtSyncRunning = true;
      const infos = ${payloadJson};
      let tries = 0;
      const run = () => {
        if (!window.DevToolsAPI || typeof window.DevToolsAPI.addExtensions !== 'function') {
          if (++tries < 20) setTimeout(run, 150);
          return;
        }
        window.__panvoAddedDtExtPages = window.__panvoAddedDtExtPages || new Set();
        const existingSrcs = new Set(Array.from(document.querySelectorAll('iframe')).map(f => String(f.src || '')));
        const missing = infos.filter(info => {
          if (!info || !info.startPage) return false;
          if (window.__panvoAddedDtExtPages.has(info.startPage)) return false;
          const prefix = info.startPage.split('/').slice(0, 3).join('/') + '/';
          for (const src of existingSrcs) {
            if (src === info.startPage || src.startsWith(prefix)) {
              window.__panvoAddedDtExtPages.add(info.startPage);
              return false;
            }
          }
          window.__panvoAddedDtExtPages.add(info.startPage);
          return true;
        });
        if (missing.length) {
          try { window.DevToolsAPI.addExtensions(missing); } catch {}
        }
      };
      setTimeout(run, 150);
    })()`;
    try { dtWc.executeJavaScript(injectScript).catch(() => {}); } catch {}
  }
  function openDevToolsForWebContents(wc, opts = {}) {
    if (!wc || wc.isDestroyed()) return false;
    const existingWin = devToolsWinByWc.get(wc);
    if (opts.toggle && wc.isDevToolsOpened()) {
      try { wc.closeDevTools(); } catch {}
      if (existingWin && !existingWin.isDestroyed()) {
        try { existingWin.close(); } catch {}
      }
      devToolsWinByWc.delete(wc);
      return true;
    }
    if (wc.isDevToolsOpened()) {
      if (existingWin && !existingWin.isDestroyed()) {
        try { existingWin.show(); existingWin.focus(); } catch {}
      }
      if (opts.inspectPoint) {
        try { wc.inspectElement(opts.inspectPoint.x, opts.inspectPoint.y); } catch {}
      }
      return true;
    }
    const targetSes = wc.session || session.fromPartition(ctx.PARTITION);
    const pageTitle = String(wc.getTitle?.() || wc.getURL?.() || 'Panvo').slice(0, 60);
    const dtWin = new BrowserWindow({
      width: 1080,
      height: 740,
      minWidth: 520,
      minHeight: 360,
      title: `DevTools - ${pageTitle}`,
      autoHideMenuBar: true,
      webPreferences: {
        session: targetSes,
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
      },
    });
    try { dtWin.setMenuBarVisibility(false); } catch {}
    devToolsWinByWc.set(wc, dtWin);
    const dtWc = dtWin.webContents;
    customDevToolsWc.add(dtWc);
    dtWc.once('did-finish-load', () => {
      setTimeout(() => syncDevToolsExtensions(wc), 450);
    });
    dtWin.on('closed', () => {
      if (devToolsWinByWc.get(wc) === dtWin) devToolsWinByWc.delete(wc);
      if (!wc.isDestroyed() && wc.isDevToolsOpened()) {
        try { wc.closeDevTools(); } catch {}
      }
    });
    wc.once('destroyed', () => {
      if (devToolsWinByWc.get(wc) === dtWin) devToolsWinByWc.delete(wc);
      if (!dtWin.isDestroyed()) {
        try { dtWin.destroy(); } catch {}
      }
    });
    wc.setDevToolsWebContents(dtWc);
    wc.openDevTools({ mode: 'detach', activate: true });
    if (opts.inspectPoint) {
      setTimeout(() => {
        if (!wc.isDestroyed()) {
          try { wc.inspectElement(opts.inspectPoint.x, opts.inspectPoint.y); } catch {}
        }
      }, 90);
    }
    return true;
  }
  function contextMenu(id, wc, p) {
    const items = [];
    if (p.linkURL) items.push(
      { label: '在新窗口打开链接', click: () => ctx.win.webContents.send('open-window', { url: p.linkURL, fromId: id }) },
      { label: '在后台打开链接', click: () => ctx.win.webContents.send('open-window', { url: p.linkURL, fromId: id, noFocus: true }) },
      { label: '复制链接地址', click: () => { clipboard.writeText(p.linkURL); showCopyToast('link'); } }, { type: 'separator' });
    if (p.mediaType === 'image' && p.srcURL) items.push(
      { label: '在新窗口打开图片', click: () => ctx.win.webContents.send('open-window', p.srcURL) },
      { label: '图片另存为…', click: () => wc.downloadURL(p.srcURL) }, { type: 'separator' });
    if (p.isEditable) items.push({ role: 'undo', label: '撤销' }, { role: 'redo', label: '重做' }, { type: 'separator' },
      { role: 'cut', label: '剪切' }, { label: '复制', click: () => { wc.copy(); showCopyToast('default'); } }, { role: 'paste', label: '粘贴' }, { role: 'selectAll', label: '全选' });
    else if (p.selectionText) items.push({ label: '复制', click: () => { wc.copy(); showCopyToast('default'); } },
      { label: '搜索“' + p.selectionText.slice(0, 20) + '”', click: () => ctx.win.webContents.send('open-window', p.selectionText) });
    const museExt = findMuseExtension();
    if (museExt) {
      if (p.selectionText) {
        items.push({ label: '发送选中内容到 Muse', click: () => sendContextToMuse({ winId: id, selectionText: p.selectionText }) });
      }
      items.push({ label: '发送当前页面到 Muse', click: () => sendContextToMuse({ winId: id }) });
    }
    items.push({ type: 'separator' },
      { label: '后退', enabled: wc.navigationHistory.canGoBack(), click: () => wc.navigationHistory.goBack() },
      { label: '前进', enabled: wc.navigationHistory.canGoForward(), click: () => wc.navigationHistory.goForward() },
      { label: '重新加载', click: () => reloadWinContents(id, false) },
      { label: '检查元素', click: () => openDevToolsForWebContents(wc, { inspectPoint: { x: p.x, y: p.y } }) });
    const menu = Menu.buildFromTemplate(items);
    if (ctx.chromeExts && typeof ctx.chromeExts.getContextMenuItems === 'function') {
      try {
        try { ctx.chromeExts.api?.tabs?.createTabDetails?.(wc); } catch {}
        const extItems = ctx.chromeExts.getContextMenuItems(wc, p);
        if (Array.isArray(extItems) && extItems.length) {
          menu.append(new MenuItem({ type: 'separator' }));
          for (const mi of extItems) {
            try { menu.append(mi); } catch {}
          }
        }
      } catch (err) {
        console.warn('[ext] getContextMenuItems failed:', err?.message || err);
      }
    }
    menu.popup({ window: ctx.win });
  }
  const isWinPlatform = process.platform === 'win32';
  const DEFAULT_SHORTCUTS = {
    'cmd-palette': 'CmdOrCtrl+K',
    'focus-address': 'CmdOrCtrl+L',
    'new-window': 'CmdOrCtrl+N',
    'close-window': 'CmdOrCtrl+W',
    'close-all-windows': 'Shift+CmdOrCtrl+W',
    'switch-window': isWinPlatform ? 'CmdOrCtrl+Tab' : 'Alt+Tab',
    'back': isWinPlatform ? 'Alt+ArrowLeft' : 'CmdOrCtrl+[',
    'forward': isWinPlatform ? 'Alt+ArrowRight' : 'CmdOrCtrl+]',
    'reload': 'CmdOrCtrl+R',
    'hard-reload': 'Shift+CmdOrCtrl+R',
    'toggle-focus-mode': 'Shift+CmdOrCtrl+F',
    'star-current': 'CmdOrCtrl+D',
    'reopen-tab': 'Shift+CmdOrCtrl+T',
    'find': 'CmdOrCtrl+F',
  };
  function getShortcut(id) {
    return (ctx.store?.settings?.shortcuts && ctx.store.settings.shortcuts[id]) || DEFAULT_SHORTCUTS[id] || '';
  }
  const CODE_TO_KEY = { Backquote: '`', BracketLeft: '[', BracketRight: ']', Minus: '-', Equal: '=', Comma: ',', Period: '.', Slash: '/', Backslash: '\\', Semicolon: ';', Quote: "'", Tab: 'tab', Space: 'space' };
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
    const wantCtrlMod = ctx.isMac ? wantCtrl : (wantCmd || wantCtrl);
    const wantMetaMod = ctx.isMac ? wantCmd : false;
    if (wantMetaMod !== !!input.meta || wantCtrlMod !== !!input.control || wantShift !== !!input.shift || wantAlt !== !!input.alt) return false;
    const ik = (input.key || '').toLowerCase();
    if (ik === keyPart || (keyPart === 'space' && ik === ' ')) return true;
    const ic = String(input.code || '');
    if (!ic) return false;
    if (CODE_TO_KEY[ic] === keyPart) return true;
    if (/^Key[A-Z]$/.test(ic) && ic.slice(3).toLowerCase() === keyPart) return true;
    if (/^Digit[0-9]$/.test(ic) && ic.slice(5) === keyPart) return true;
    return false;
  }
  function isMuseDrawerShortcut(input) {
    void input;
    return false;
  }
  let switcherModTimer = null;
  const winModWatch = createWinModWatch({
    onRelease() {
      if (!ctx.switcherArmed && !ctx.switcherVisible) return;
      if (!ctx.win || ctx.win.isDestroyed()) return;
      ctx.switcherArmed = false;
      ctx.win.webContents.send('menu-action', 'switch-win-commit');
    },
  });
  const winSwRegisteredAccels = new Set();
  function unregisterWinSwGlobal() {
    if (!winSwRegisteredAccels.size) return;
    for (const acc of winSwRegisteredAccels) {
      try { globalShortcut.unregister(acc); } catch {}
    }
    winSwRegisteredAccels.clear();
  }
  function triggerSwitcherStep(dir) {
    if (!ctx.win || ctx.win.isDestroyed()) return;
    ctx.switcherArmed = true;
    startSwitcherModWatch();
    ctx.win.webContents.send('menu-action', dir === 'prev' ? 'switch-win-prev' : 'switch-win-next');
  }
  function syncWinSwGlobal() {
    if (process.platform !== 'win32') return;
    unregisterWinSwGlobal();
    if (!ctx.win || ctx.win.isDestroyed() || !ctx.win.isFocused()) return;
    const raw = String(getShortcut('switch-window') || '').trim();
    if (!raw || /^alt+tab$/i.test(raw)) return;
    try {
      if (globalShortcut.register(raw, () => triggerSwitcherStep('next'))) {
        winSwRegisteredAccels.add(raw);
      }
      if (!/shift/i.test(raw)) {
        const rev = 'Shift+' + raw;
        if (globalShortcut.register(rev, () => triggerSwitcherStep('prev'))) {
          winSwRegisteredAccels.add(rev);
        }
      }
    } catch (err) {
      logger.warn('pop', 'resizePopToContent failed', { error: String(err?.message || err).slice(0, 160) });
    }
  }
  function stopSwitcherModWatch() {
    if (switcherModTimer) { clearInterval(switcherModTimer); switcherModTimer = null; }
    winModWatch.disarm();
  }
  function startSwitcherModWatch() {
    if (process.platform === 'win32') {
      winModWatch.arm();
      return;
    }
    if (!ctx.macDragGuard || typeof ctx.macDragGuard.getModifierFlags !== 'function') return;
    if (switcherModTimer) return;
    switcherModTimer = setInterval(() => {
      if (!ctx.switcherArmed && !ctx.switcherVisible) { stopSwitcherModWatch(); return; }
      if (!ctx.win || ctx.win.isDestroyed()) { stopSwitcherModWatch(); return; }
      try {
        const f = ctx.macDragGuard.getModifierFlags();
        if (f && !f.alt && !f.meta && !f.control) {
          stopSwitcherModWatch();
          ctx.switcherArmed = false;
          ctx.win.webContents.send('menu-action', 'switch-win-commit');
        }
      } catch { stopSwitcherModWatch(); }
    }, 16);
  }
  function isSwitcherCommitKeyUp(input) {
    if (input.type !== 'keyUp') return false;
    const k = String(input.key || '').toLowerCase();
    if (k === 'alt' || k === 'altgraph' || k === 'meta' || k === 'control') return true;
    return !input.alt && !input.meta && !input.control;
  }
  function isBackquoteSwitch(input, k) {
    const mod = process.platform === 'darwin' ? input.meta : input.control;
    return !!(mod && !input.alt && (k === '`' || k === '~' || input.code === 'Backquote'));
  }
  function handleShortcut(e, input, id) {
    if (input.type === 'keyUp') {
      if ((ctx.switcherArmed || ctx.switcherVisible) && isSwitcherCommitKeyUp(input)) {
        stopSwitcherModWatch();
        ctx.switcherArmed = false;
        ctx.win?.webContents?.send('menu-action', 'switch-win-commit');
      }
      return;
    }
    if (input.type !== 'keyDown') return;
    const k = (input.key || '').toLowerCase(), wc = ctx.wins.get(id)?.view.webContents;
    const act = fn => { e.preventDefault(); fn(); };
    if ((ctx.switcherArmed || ctx.switcherVisible) && k === 'escape') return act(() => { stopSwitcherModWatch(); ctx.switcherArmed = false; ctx.win.webContents.send('menu-action', 'switch-win-cancel'); });
    if (ctx.htmlFsId && k === 'escape' && !input.shift && !input.alt && !input.meta && !input.control) {
      return act(() => exitHtmlFullscreen(ctx.htmlFsId, { exitDom: true, reason: 'escape-key' }));
    }
    if (!ctx.htmlFsId && ctx.edgeTarget?.fullscreen && ctx.edgeTarget.id === id && k === 'escape' && !input.shift && !input.alt && !input.meta && !input.control) {
      return act(() => ctx.win.webContents.send('menu-action', 'exit-fullscreen'));
    }
    if (!ctx.htmlFsId && ctx.edgeTarget?.focusMode && ctx.edgeTarget.id === id && k === 'escape' && !input.shift && !input.alt && !input.meta && !input.control) {
      return act(() => ctx.win.webContents.send('menu-action', 'exit-focus-mode'));
    }
    if (k === 'f11' && !input.shift && !input.alt && !input.meta && !input.control) {
      return act(() => ctx.win.webContents.send('menu-action', 'toggle-fullscreen'));
    }
    if ((ctx.switcherArmed || ctx.switcherVisible) && (k === 'enter' || k === ' ')) return act(() => { stopSwitcherModWatch(); ctx.switcherArmed = false; ctx.win.webContents.send('menu-action', 'switch-win-commit'); });
    if ((ctx.switcherArmed || ctx.switcherVisible) && k === 'arrowright') return act(() => ctx.win.webContents.send('menu-action', 'switch-win-next'));
    if ((ctx.switcherArmed || ctx.switcherVisible) && k === 'arrowleft') return act(() => ctx.win.webContents.send('menu-action', 'switch-win-prev'));
    const swAccel = getShortcut('switch-window');
    const mod = process.platform === 'darwin' ? input.meta : input.control;
    if (mod && !input.shift && !input.alt && k === 'c') {
      const tab = ctx.wins.get(id);
      if (!tab?.aiManaged || tab.humanTakeover) {
        showCopyToast('default', { deferMs: 40 });
      }
      return;
    }
    if (matchAccelerator(input, swAccel) || (swAccel && matchAccelerator({ ...input, shift: false }, swAccel) && input.shift) || isBackquoteSwitch(input, k)) {
      if (winSwRegisteredAccels.has(swAccel) && !isBackquoteSwitch(input, k)) return act(() => {});
      ctx.switcherArmed = true;
      startSwitcherModWatch();
      return act(() => ctx.win.webContents.send('menu-action', input.shift ? 'switch-win-prev' : 'switch-win-next'));
    }
    if (input.control && input.alt && ['arrowleft', 'arrowright', 'arrowup', 'arrowdown'].includes(k)) {
      const map = { arrowleft: 'tile-left', arrowright: 'tile-right', arrowup: 'tile-fill', arrowdown: 'tile-restore' };
      return act(() => ctx.win.webContents.send('menu-action', map[k]));
    }
    if (isMuseDrawerShortcut(input)) return act(() => toggleExtDrawer());
    if (ctx.handleExtInAppShortcut?.(input, id)) return act(() => {});
    if (matchAccelerator(input, getShortcut('reopen-tab'))) return act(() => ctx.win.webContents.send('menu-action', 'reopen-tab'));
    if (matchAccelerator(input, getShortcut('toggle-focus-mode'))) return act(() => ctx.win.webContents.send('menu-action', 'toggle-focus-mode'));
    if (matchAccelerator(input, getShortcut('cmd-palette'))) return act(() => ctx.win.webContents.send('menu-action', 'cmd-palette'));
    if (matchAccelerator(input, getShortcut('focus-address'))) return act(() => ctx.win.webContents.send('focus-address', id));
    if (matchAccelerator(input, getShortcut('star-current'))) return act(() => ctx.win.webContents.send('star-current', id));
    if (matchAccelerator(input, getShortcut('hard-reload'))) return act(() => reloadWinContents(id, true));
    if (matchAccelerator(input, getShortcut('back'))) return act(() => wc?.navigationHistory.goBack());
    if (matchAccelerator(input, getShortcut('forward'))) return act(() => wc?.navigationHistory.goForward());
    if (k === 'f12' && !input.shift && !input.alt && !input.meta && !input.control) {
      return act(() => openDevToolsForWebContents(wc, { toggle: true }));
    }
    if (!mod) return;
    if (k === 'i' && (process.platform === 'darwin' ? (input.alt && !input.shift) : (input.shift && !input.alt))) {
      return act(() => openDevToolsForWebContents(wc, { toggle: true }));
    }
    if (/^[1-9]$/.test(k) && !input.shift && !input.alt) return act(() => ctx.win.webContents.send('menu-action', 'focus-win-' + k));
    if (k === 'p' && !input.shift && !input.alt) act(() => ctx.win.webContents.send('menu-action', 'print'));
  }
  function setZoom(id, delta, reset, absolute) {
    const t = ctx.wins.get(id); if (!t || !t.view?.webContents || t.view.webContents.isDestroyed()) return;
    if (t.aiManaged && t.aiPip) return;
    const baseCur = t.aiManaged ? (Number(t.aiNormalZoom) || 1) : (Number(t.zoom) || 1);
    const nextZoom = reset ? 1 : (typeof absolute === 'number' ? Math.min(2.5, Math.max(0.5, +absolute.toFixed(2))) : Math.min(2.5, Math.max(0.5, +(baseCur + delta).toFixed(2))));
    if (t.aiManaged) {
      t.aiNormalZoom = nextZoom;
      t.aiAutoFit = !!reset;
      t.zoom = nextZoom;
      t.effectiveZoom = nextZoom;
      t.view.webContents.setZoomFactor(nextZoom);
      if (reset) applyAutoFit(t);
      else ctx.sendState();
      return;
    }
    t.zoom = nextZoom;
    t.autoFit = !!reset;
    t.effectiveZoom = nextZoom;
    t.view.webContents.setZoomFactor(nextZoom);
    if (t.siteKey) ctx.patchSitePref(t.siteKey, { zoom: nextZoom, autoFit: !!reset });
    if (reset) applyAutoFit(t);
    else ctx.sendState();
  }
  function createWindow() {
    const isWin = process.platform === 'win32';
    const isMac = process.platform === 'darwin';
    const winIcon = isWin ? resolveWinWindowIcon(nativeImage) : undefined;
    ctx.win = new BrowserWindow({
      width: 1440, height: 900, minWidth: 900, minHeight: 600,
      title: 'Panvo',
      titleBarStyle: (isMac || isWin) ? 'hidden' : 'default',
      autoHideMenuBar: !isMac,
      ...(isMac ? { trafficLightPosition: { x: 14, y: 10 } } : {}),
      ...(isWin && winIcon ? { icon: winIcon } : {}),
      roundedCorners: true,
      hasShadow: true,
      fullscreenable: true,
      backgroundColor: nativeTheme.shouldUseDarkColors ? '#111216' : '#e8ecf2',
      webPreferences: { preload: path.join(SRC_DIR, 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: true, backgroundThrottling: false },
    });
    if (isWin) {
      try { ctx.win.setMenuBarVisibility(false); } catch {}
      if (winIcon) { try { ctx.win.setIcon(winIcon); } catch {} }
    }
    ctx.win.webContents.on('will-navigate', (ev, navUrl) => {
      try {
        const u = new URL(navUrl);
        if (u.protocol !== 'file:') { ev.preventDefault(); return; }
        const fp = path.resolve(fileURLToPath(u));
        const root = path.resolve(SRC_DIR);
        const ok = isWin
          ? fp.toLowerCase().startsWith(root.toLowerCase())
          : fp.startsWith(root);
        if (!ok) {
          ev.preventDefault();
          if (/\.(?:html?|xhtml|mhtml|svg|pdf|txt|md|json|xml|png|jpe?g|webp|gif)$/i.test(fp) && fs.existsSync(fp)) {
            if (ctx.win && !ctx.win.isDestroyed()) {
              ctx.win.webContents.send('open-window', u.href);
            }
          }
        }
      } catch { ev.preventDefault(); }
    });
    ctx.win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    let lastThreeFingerSwipeAt = 0;
    const handleThreeFingerSwipe = (dir, source) => {
      if (process.platform !== 'darwin') return;
      if (dir !== 'left' && dir !== 'right') return;
      const now = Date.now();
      if (now - lastThreeFingerSwipeAt < 300) return;
      lastThreeFingerSwipeAt = now;
      const mode = ctx.store?.settings?.macThreeFingerSwipe || 'switch-window';
      try { logger.info('gesture', 'swipe', { dir, source, mode }); } catch {}
      if (mode === 'off') return;
      if (mode === 'history') {
        const wc = ctx.wins.get(ctx.focusedId)?.view?.webContents;
        if (!wc || wc.isDestroyed()) return;
        if (dir === 'right' && wc.navigationHistory.canGoBack()) wc.navigationHistory.goBack();
        if (dir === 'left' && wc.navigationHistory.canGoForward()) wc.navigationHistory.goForward();
        return;
      }
      if (!ctx.win || ctx.win.isDestroyed()) return;
      if (dir === 'right') ctx.win.webContents.send('menu-action', 'switch-win-step-prev');
      else if (dir === 'left') ctx.win.webContents.send('menu-action', 'switch-win-step-next');
    };
    ctx._handleThreeFingerSwipe = handleThreeFingerSwipe;
    if (process.platform === 'darwin') {
      const bindMacTextCursor = (wc) => {
        if (!wc || wc.isDestroyed?.() || wc._panvoTextCursorBound) return;
        wc._panvoTextCursorBound = true;
        wc.on('cursor-changed', (_e, type) => {
          const isText = type === 'text' || type === 'vertical-text';
          ctx._macTextCursor = isText;
          try { ctx.macDragGuard?.setMtTextCursor?.(isText); } catch {}
        });
      };
      bindMacTextCursor(ctx.win.webContents);
      if (!ctx._macCursorWatcherBound) {
        ctx._macCursorWatcherBound = true;
        app.on('web-contents-created', (_e, wc) => bindMacTextCursor(wc));
      }
      try {
        const dragGuard = require(path.join(SRC_DIR, 'native', 'perch_mac_drag_guard.node'));
        ctx.macDragGuard = dragGuard;
        dragGuard.install(ctx.win.getNativeWindowHandle(), 32);
        if (typeof dragGuard.installSwipeMonitor === 'function') {
          const ok = dragGuard.installSwipeMonitor((dir) => {
            if (ctx._macTextCursor) return;
            handleThreeFingerSwipe(dir, 'native');
          });
          try { logger.info('gesture', 'native-swipe-monitor', { ok: !!ok }); } catch {}
        }
        if (typeof dragGuard.installMtSwipeMonitor === 'function') {
          const initMode = ctx.store?.settings?.macThreeFingerSwipe || 'switch-window';
          let mtIgnoredForText = false;
          const mtRes = dragGuard.installMtSwipeMonitor((ev) => {
            if (!ev || !ev.phase || !ctx.win || ctx.win.isDestroyed()) return;
            const mode = ctx.store?.settings?.macThreeFingerSwipe || 'switch-window';
            if (mode === 'off') return;
            if (ev.phase === 'start' && ctx._macTextCursor) {
              mtIgnoredForText = true;
              return;
            }
            if (mtIgnoredForText) {
              if (ev.phase === 'commit' || ev.phase === 'cancel') mtIgnoredForText = false;
              return;
            }
            const step = Number(ev.step) || 0;
            if (ev.phase === 'start' || ev.phase === 'commit' || ev.phase === 'cancel') {
              try { logger.info('gesture', 'mt-swipe', { phase: ev.phase, step, mode }); } catch {}
            }
            if (mode === 'history') {
              if (ev.phase === 'start') handleThreeFingerSwipe(step > 0 ? 'right' : 'left', 'mt');
              return;
            }
            ctx.win.webContents.send('menu-action', `switch-drag:${ev.phase}:${step}`);
          });
          dragGuard.setMtSwipeState?.(ctx.win.isFocused(), initMode !== 'off');
          dragGuard.setMtTextCursor?.(!!ctx._macTextCursor);
          try { logger.info('gesture', 'mt-swipe-monitor', mtRes || {}); } catch {}
        }
      } catch (e) { console.error('[perch_mac_drag_guard]', e.message); }
    }
    let _lastWillResizeSentAt = 0;
    let _winResizeActive = false;
    ctx.win.on('will-resize', (_e, newBounds) => {
      if (ctx.htmlFsId || !ctx.win || ctx.win.isDestroyed()) return;
      const now = Date.now();
      if (!_winResizeActive || now - _lastWillResizeSentAt >= 48) {
        _winResizeActive = true;
        _lastWillResizeSentAt = now;
        try {
          ctx.win.webContents.send('app-resize-state', {
            resizing: true,
            width: Math.max(1, Math.round(newBounds?.width || 0)),
            height: Math.max(1, Math.round(newBounds?.height || 0)),
          });
        } catch {}
      }
    });
    ctx.win.on('resized', () => {
      if (!_winResizeActive) return;
      _winResizeActive = false;
      if (ctx.htmlFsId || !ctx.win || ctx.win.isDestroyed()) return;
      try {
        const cb = ctx.win.getContentBounds();
        ctx.win.webContents.send('app-resize-state', {
          resizing: false,
          width: Math.max(1, Math.round(cb?.width || 0)),
          height: Math.max(1, Math.round(cb?.height || 0)),
        });
      } catch {}
    });
    ctx.win.on('resize', () => {
      ctx.repositionMuseViews?.();
      if (ctx.museAlertVisible) positionMuseAlertView();
      ctx.aiAlertOverlay?.positionView?.();
      if ((ctx.aiDrawerOpen && ctx.aiDrawerView && !ctx.aiDrawerView.webContents.isDestroyed())
        || (ctx.ctxMenuOpen && ctx.ctxMenuView && !ctx.ctxMenuView.webContents.isDestroyed())) {
        const cb = ctx.win.getContentBounds();
        const full = { x: 0, y: 0, width: Math.max(1, Math.round(cb.width)), height: Math.max(1, Math.round(cb.height)) };
        if (ctx.aiDrawerOpen && ctx.aiDrawerView && !ctx.aiDrawerView.webContents.isDestroyed()) {
          try { ctx.aiDrawerView.setBounds(full); } catch {}
        }
        if (ctx.ctxMenuOpen && ctx.ctxMenuView && !ctx.ctxMenuView.webContents.isDestroyed()) {
          try { ctx.ctxMenuView.setBounds(full); } catch {}
        }
      }
      if (ctx.themeSweepVisible && ctx.themeSweepView && !ctx.themeSweepView.webContents.isDestroyed()) {
        const cb = ctx.win.getContentBounds();
        try { ctx.themeSweepView.setBounds({ x: 0, y: 0, width: Math.max(1, Math.round(cb.width)), height: Math.max(1, Math.round(cb.height)) }); } catch {}
      }
      if (ctx.htmlFsId && ctx.wins.has(ctx.htmlFsId)) {
        if (!ctx.win.isFullScreen() && Date.now() - htmlFsEnteredAt > 600) {
          checkHtmlFsAlive(ctx.htmlFsId, false);
          return;
        }
        const t = ctx.wins.get(ctx.htmlFsId);
        const cvb = ctx.win.contentView?.getBounds?.() || ctx.win.getContentBounds();
        const nb = { x: 0, y: 0, width: Math.max(1, Math.round(cvb.width)), height: Math.max(1, Math.round(cvb.height)) };
        t.view.setBounds(nb);
        t.bounds = nb;
      }
    });
    ctx.win.on('enter-full-screen', () => {
      syncMacTrafficLights();
      if (htmlFsPollTimer) { clearInterval(htmlFsPollTimer); htmlFsPollTimer = null; }
      if (ctx.htmlFsId && ctx.wins.has(ctx.htmlFsId)) {
        const t = ctx.wins.get(ctx.htmlFsId);
        const cvb = ctx.win.contentView?.getBounds?.() || ctx.win.getContentBounds();
        const nb = { x: 0, y: 0, width: Math.max(1, Math.round(cvb.width)), height: Math.max(1, Math.round(cvb.height)) };
        t.view.setBounds(nb);
        t.bounds = nb;
        if (!t.visible) { t.view.setVisible(true); t.visible = true; }
        focusHtmlFsView(ctx.htmlFsId);
      }
    });
    ctx.win.on('leave-full-screen', () => {
      if (ctx.htmlFsId) {
        exitHtmlFullscreen(ctx.htmlFsId, { fromLeaveWinFs: true, exitDom: true });
        return;
      }
      try {
        ctx.win?.setBackgroundColor?.(nativeTheme.shouldUseDarkColors ? '#111216' : '#e8ecf2');
      } catch {}
      syncMacTrafficLights();
      ctx.winWasFullScreenBeforeHtmlFs = false;
      const targetFt = ctx.focusedId ? ctx.wins.get(ctx.focusedId) : null;
      ctx.exitHtmlFsInView(targetFt);
      ctx.sendMain('html-fullscreen', { id: ctx.focusedId || 0, full: false, leavingWinFs: false });
      ctx.lastWinOrderKey = '';
      setTimeout(() => ctx.sendMain('relayout'), 60);
      setTimeout(() => ctx.sendMain('relayout'), 260);
    });
    ctx.rendererExternalUrlReady = false;
    ctx.win.on('blur', () => {
      ctx._macTextCursor = false;
      try { ctx.macDragGuard?.setMtTextCursor?.(false); } catch {}
      try { ctx.macDragGuard?.setMtSwipeState?.(false, (ctx.store?.settings?.macThreeFingerSwipe || 'switch-window') !== 'off'); } catch {}
      unregisterWinSwGlobal();
      ctx.stopExtDrags?.();
      hideLinkPreview(true);
      closeCtxMenuView();
      closeAiDrawerView(false);
      try { ctx.edgeView?.setVisible(false); } catch {}
      clearEdgeDir();
      setTimeout(() => {
        if (!isMainWinOrChildFocused()) {
          stopEdgeGuideLoop();
          if (ctx.edgeTarget?._revealed) {
            ctx.edgeTarget._revealed = false;
            ctx.edgeTarget._topHoverAt = 0;
            ctx.edgeTarget._topLeaveAt = 0;
            try { ctx.win?.webContents?.send('focus-reveal', { id: ctx.edgeTarget.id, show: false }); } catch {}
          }
        }
      }, 60);
      if (ctx.switcherArmed || ctx.switcherVisible) {
        stopSwitcherModWatch();
        ctx.switcherArmed = false;
        ctx.switcherVisible = false;
        try { ctx.switcherView?.setVisible(false); } catch {}
        if (ctx.win && !ctx.win.isDestroyed() && ctx.win.webContents && !ctx.win.webContents.isDestroyed()) {
          ctx.win.webContents.send('menu-action', 'switch-win-cancel');
        }
      }
    });
    ctx.win.on('focus', () => {
      try { ctx.macDragGuard?.setMtSwipeState?.(true, (ctx.store?.settings?.macThreeFingerSwipe || 'switch-window') !== 'off'); } catch {}
      syncWinSwGlobal();
      if (ctx.edgeTarget && !isEdgeGuideRunning()) startEdgeGuideLoop();
    });
    ctx.win.on('minimize', () => enterIdleStandby());
    ctx.win.on('hide', () => enterIdleStandby());
    ctx.win.on('restore', () => exitIdleStandby());
    ctx.win.on('show', () => exitIdleStandby());
    ctx.win.on('close', (ev) => {
      ctx.handleWinClose?.(ev);
    });
    if (process.platform === 'win32') {
      ctx.ensureWinTray?.();
      setTimeout(() => {
        if (ctx.win && !ctx.win.isDestroyed() && !ctx.resizeVeilView) ensureResizeVeilView();
      }, 1500).unref?.();
    }
    if (process.platform === 'win32') syncWinSwGlobal();
    app.once?.('will-quit', () => {
      try { ctx.macDragGuard?.uninstallMtSwipeMonitor?.(); } catch {}
      unregisterWinSwGlobal();
      winModWatch.dispose();
    });
    ctx.win.on('closed', () => {
      try { ctx.macDragGuard?.uninstallMtSwipeMonitor?.(); } catch {}
      try { ctx.macDragGuard?.uninstallSwipeMonitor?.(); } catch {}
      unregisterWinSwGlobal();
      winModWatch.dispose();
      ctx.rendererExternalUrlReady = false;
      clearHtmlFsTimers();
      stopSwitcherModWatch();
      for (const tm of _overlayIdleTimers.values()) clearTimeout(tm);
      _overlayIdleTimers.clear();
      ctx.resetMuseViewsOnMainClosed?.();
      stopEdgeGuideLoop();
      ctx.flushStoreSave();
      try { teardownCmdChannelView(); } catch {}
      for (const id of [...ctx.wins.keys()]) closeWin(id);
      try { ctx.mcpManager?.windowSurface?.destroyHostWindow?.(); } catch {}
      ctx.destroyAllAiHudPills?.({ clearState: true });
      disposeHudOverlay();
      if (ctx.museAlertTimer) { clearTimeout(ctx.museAlertTimer); ctx.museAlertTimer = null; }
      if (ctx.museAlertHideTimer) { clearTimeout(ctx.museAlertHideTimer); ctx.museAlertHideTimer = null; }
      if (ctx.museAlertNextTimer) { clearTimeout(ctx.museAlertNextTimer); ctx.museAlertNextTimer = null; }
      ctx.museAlertQueue = [];
      if (ctx.themeSweepTimer) { clearTimeout(ctx.themeSweepTimer); ctx.themeSweepTimer = null; }
      ctx.aiAlertOverlay?.reset?.();
      for (const v of [ctx.edgeView, ctx.findView, ctx.popView, ctx.ctxMenuView, ctx.aiDrawerView, ctx.resizeVeilView, ctx.pwdPromptView, ctx.switcherView, ctx.museAlertView, ctx.aiAlertView, ctx.themeSweepView]) {
        try { if (v?.webContents && !v.webContents.isDestroyed()) v.webContents.close(); } catch {}
      }
      ctx.edgeView = null; ctx.findView = null; ctx.popView = null; ctx.ctxMenuView = null; ctx.aiDrawerView = null; ctx.resizeVeilView = null; ctx.pwdPromptView = null; ctx.switcherView = null; ctx.museAlertView = null; ctx.aiAlertView = null; ctx.themeSweepView = null;
      ctx.ctxMenuReady = false; ctx.ctxMenuOpen = false; ctx.aiDrawerReady = false; ctx.aiDrawerOpen = false; ctx.resizeVeilReady = false; ctx.resizeVeilOpen = false;
      ctx.switcherReady = false; ctx.museAlertReady = false; ctx.themeSweepReady = false; ctx.switcherVisible = false; ctx.switcherArmed = false; ctx.popOpenState = null; ctx.extPopupMeta = null;
      ctx.lastSwBoundsKey = ''; ctx.lastSwSig = '';
      ctx.museAlertVisible = false; ctx.lastMuseAlertPayload = null;
      ctx.themeSweepVisible = false;
      ctx.popLoadedDark = null; ctx.lastWinOrderKey = '';
    });
    ctx.win.loadFile(path.join(SRC_DIR, 'index.html'));
    ctx.win.webContents.once('did-finish-load', () => {
      setTimeout(() => {
        if (!ctx.win || ctx.win.isDestroyed()) return;
        if (process.platform !== 'win32') {
          initPopView();
          initFindView();
          ctx.initPwdPromptView();
        }
      }, 140);
      setTimeout(() => {
        if (!ctx.win || ctx.win.isDestroyed()) return;
        if (process.platform !== 'win32') {
          startEdgeGuide();
          ensureSwitcherView();
          ensureHudView();
          ensureThemeSweepView();
        }
      }, 420);
    });
    ctx.win.webContents.on('input-event', (_e, ev) => {
      if (ev?.type === 'mouseDown') ctx.dismissAgentPanelIfOutside?.();
    });
    ctx.win.webContents.on('before-input-event', (e, input) => {
      if (input.type === 'keyUp') {
        if ((ctx.switcherArmed || ctx.switcherVisible) && isSwitcherCommitKeyUp(input)) {
          stopSwitcherModWatch();
          ctx.switcherArmed = false;
          ctx.win.webContents.send('menu-action', 'switch-win-commit');
        }
        return;
      }
      if (input.type !== 'keyDown') return;
      const k = (input.key || '').toLowerCase();
      if (ctx.htmlFsId && k === 'escape' && !input.shift && !input.alt && !input.meta && !input.control) { e.preventDefault(); exitHtmlFullscreen(ctx.htmlFsId, { exitDom: true, reason: 'escape-key' }); return; }
      if (ctx.htmlFsId && (k === ' ' || input.code === 'Space') && !input.shift && !input.alt && !input.meta && !input.control) {
        e.preventDefault();
        focusHtmlFsView(ctx.htmlFsId);
        const fsWc = ctx.wins.get(ctx.htmlFsId)?.view?.webContents;
        if (fsWc && !fsWc.isDestroyed()) {
          try {
            fsWc.sendInputEvent({ type: 'keyDown', keyCode: 'Space' });
            fsWc.sendInputEvent({ type: 'keyUp', keyCode: 'Space' });
          } catch {}
        }
        return;
      }
      if (k === 'f11' && !input.shift && !input.alt && !input.meta && !input.control) { e.preventDefault(); ctx.win.webContents.send('menu-action', 'toggle-fullscreen'); return; }
      const modKey = process.platform === 'darwin' ? input.meta : input.control;
      if (modKey && !input.shift && !input.alt && k === 'c') {
        showCopyToast('default', { deferMs: 40 });
      }
      if (isMuseDrawerShortcut(input)) { e.preventDefault(); toggleExtDrawer(); return; }
      if (ctx.handleExtInAppShortcut?.(input, ctx.focusedId)) { e.preventDefault(); return; }
      if ((ctx.switcherArmed || ctx.switcherVisible) && k === 'escape') { e.preventDefault(); stopSwitcherModWatch(); ctx.switcherArmed = false; ctx.win.webContents.send('menu-action', 'switch-win-cancel'); return; }
      if ((ctx.switcherArmed || ctx.switcherVisible) && (k === 'enter' || k === ' ')) { e.preventDefault(); stopSwitcherModWatch(); ctx.switcherArmed = false; ctx.win.webContents.send('menu-action', 'switch-win-commit'); return; }
      if ((ctx.switcherArmed || ctx.switcherVisible) && k === 'arrowright') { e.preventDefault(); ctx.win.webContents.send('menu-action', 'switch-win-next'); return; }
      if ((ctx.switcherArmed || ctx.switcherVisible) && k === 'arrowleft') { e.preventDefault(); ctx.win.webContents.send('menu-action', 'switch-win-prev'); return; }
      const swAccel = getShortcut('switch-window');
      if (matchAccelerator(input, swAccel) || (swAccel && matchAccelerator({ ...input, shift: false }, swAccel) && input.shift) || isBackquoteSwitch(input, k)) {
        e.preventDefault();
        if (winSwRegisteredAccels.has(swAccel) && !isBackquoteSwitch(input, k)) return;
        ctx.switcherArmed = true;
        startSwitcherModWatch();
        ctx.win.webContents.send('menu-action', input.shift ? 'switch-win-prev' : 'switch-win-next');
      }
    });
    ctx.win.on('swipe', (e, dir) => {
      handleThreeFingerSwipe(dir, 'electron');
    });
  }


  function isMainWindowForeground() {
    if (!ctx.win || ctx.win.isDestroyed()) return false;
    if (typeof ctx.win.isFocused === 'function') return !!ctx.win.isFocused();
    return true;
  }

  const nonFocusableOverlayWcs = new WeakSet();
  function registerNonFocusableOverlayWc(wc) {
    if (wc && typeof wc === 'object') nonFocusableOverlayWcs.add(wc);
  }
  function isNonFocusableAlertWc(wc) {
    if (!wc) return false;
    if (nonFocusableOverlayWcs.has(wc)) return true;
    if (ctx.museAlertView?.webContents === wc) return true;
    if (ctx.aiAlertView?.webContents === wc) return true;
    if (ctx.hudView?.webContents === wc) return true;
    if (ctx.edgeView?.webContents === wc) return true;
    if (ctx.cmdChannelView?.webContents === wc) return true;
    return false;
  }
  function bounceFocusFromNonFocusableWc(wc) {
    if (!wc || wc.isDestroyed?.()) return;
    setImmediate(() => {
      try {
        if (!wc || wc.isDestroyed?.() || !wc.isFocused?.()) return;
        restoreUserFocusTarget(null, wc);
      } catch {}
    });
  }

  function captureActiveUserFocusWc(excludeWc = null) {
    try {
      if (!isMainWindowForeground()) return null;
      const agentWc = ctx.getAgentPanelWebContents?.();
      if (agentWc && agentWc !== excludeWc && !agentWc.isDestroyed() && agentWc.isFocused?.()) {
        ctx._lastUserFocusWc = agentWc;
        return agentWc;
      }
      for (const mv of (ctx.getMuseOverlayViews?.() || [])) {
        const mwc = mv?.webContents;
        if (!mwc || mwc === excludeWc || mwc.isDestroyed() || isNonFocusableAlertWc(mwc)) continue;
        if (typeof mv.getVisible === 'function' && !mv.getVisible()) continue;
        if (mwc.isFocused?.()) {
          ctx._lastUserFocusWc = mwc;
          return mwc;
        }
      }
      for (const [, tab] of ctx.wins.entries()) {
        const twc = tab?.view?.webContents;
        if (!twc || twc === excludeWc || twc.isDestroyed() || tab._closed) continue;
        if (tab.aiManaged && (tab.aiPip || tab.aiLocation === 'drawer') && !tab.humanTakeover) continue;
        if (twc.isFocused?.()) {
          ctx._lastUserFocusWc = twc;
          return twc;
        }
      }
      const mwc = ctx.win?.webContents;
      if (mwc && mwc !== excludeWc && !mwc.isDestroyed() && mwc.isFocused?.()) {
        ctx._lastUserFocusWc = mwc;
        return mwc;
      }
      return null;
    } catch {
      return null;
    }
  }

  function restoreUserFocusTarget(prevWc = null, excludeWc = null) {
    try {
      if (!isMainWindowForeground()) return;
      if (ctx.hasFocusedExtPopup?.()) return;
      let target = prevWc;
      if (!target || target === excludeWc || isNonFocusableAlertWc(target) || target.isDestroyed?.()) {
        const cached = ctx._lastUserFocusWc;
        if (cached && cached !== excludeWc && !isNonFocusableAlertWc(cached) && !cached.isDestroyed?.()) {
          target = cached;
        } else {
          const ft = ctx.focusedId ? ctx.wins.get(ctx.focusedId) : null;
          const fwc = ft && !ft._closed && ft.visible && !ft.aiManaged ? ft.view?.webContents : null;
          target = (fwc && !fwc.isDestroyed()) ? fwc : ctx.win?.webContents;
        }
      }
      if (!target || target === excludeWc || target.isDestroyed?.()) return;
      if (typeof target.isFocused === 'function' && target.isFocused()) return;
      target.focus();
    } catch {}
  }

  function preserveFocusAcrossOverlayOp(fn, excludeWc = null) {
    const prevWc = captureActiveUserFocusWc(excludeWc);
    const res = fn();
    if (prevWc && isMainWindowForeground()) {
      const checkAndRestore = () => {
        try {
          if (!isMainWindowForeground() || prevWc.isDestroyed?.()) return;
          if (typeof prevWc.isFocused === 'function' && !prevWc.isFocused()) {
            prevWc.focus();
          }
        } catch {}
      };
      checkAndRestore();
      setImmediate(checkAndRestore);
    }
    return res;
  }

  async function withOverlayFocusPreservedAsync(fn, excludeWc = null) {
    const prevWc = captureActiveUserFocusWc(excludeWc);
    try {
      return await fn();
    } finally {
      if (prevWc && isMainWindowForeground()) {
        const checkAndRestore = () => {
          try {
            if (!isMainWindowForeground() || prevWc.isDestroyed?.()) return;
            if (typeof prevWc.isFocused === 'function' && !prevWc.isFocused()) {
              prevWc.focus();
            }
          } catch {}
        };
        checkAndRestore();
        setImmediate(checkAndRestore);
      }
    }
  }

  function raiseSystemOverlays() {
    if (!ctx.win || ctx.win.isDestroyed()) return;
    const overlays = [ctx.resizeVeilView, ...(ctx.getAiHudPillViews?.() || []), ctx.edgeView, ctx.findView, ctx.popView, ctx.aiDrawerView, ctx.ctxMenuView, ctx.pwdPromptView, ...(ctx.getMuseOverlayViews?.() || []), ...(ctx.getAgentOverlayViews?.() || []), ctx.switcherView, ctx.hudView, ctx.museAlertView, ctx.aiAlertView, ctx.themeSweepView].filter(Boolean);
    if (!overlays.length) return;
    const overlaySet = new Set(overlays);
    const children = ctx.win.contentView.children || [];
    let highestNonOverlay = -1;
    for (let i = 0; i < children.length; i++) {
      if (!overlaySet.has(children[i])) highestNonOverlay = i;
    }
    let prevIdx = highestNonOverlay;
    let alreadyOrdered = true;
    for (const v of overlays) {
      const idx = children.indexOf(v);
      if (idx <= prevIdx) { alreadyOrdered = false; break; }
      prevIdx = idx;
    }
    if (alreadyOrdered) return;
    const hadExtFocus = !!ctx.hasFocusedExtPopup?.();
    // Never disturb already-mounted interactive overlays (Muse drawer, AI assistant panel)
    // that are already above all webpage views, so macOS IME/NSResponder is never reset.
    const protectedSet = new Set([
      ...(ctx.getMuseOverlayViews?.() || []),
      ...(ctx.getAgentOverlayViews?.() || []),
    ]);
    const hasProtectedAbove = [...protectedSet].some(v => {
      const i = children.indexOf(v);
      return i > highestNonOverlay;
    });
    preserveFocusAcrossOverlayOp(() => {
      if (hasProtectedAbove) {
        let insertPos = highestNonOverlay + 1;
        for (const v of overlays) {
          if (protectedSet.has(v) && children.indexOf(v) > highestNonOverlay) continue;
          if (typeof v.getVisible === 'function' && !v.getVisible() && children.indexOf(v) > highestNonOverlay) continue;
          const curIdx = children.indexOf(v);
          if (curIdx > highestNonOverlay) continue;
          const targetIdx = (curIdx >= 0 && curIdx < insertPos) ? Math.max(0, insertPos - 1) : insertPos;
          try { ctx.win.contentView.addChildView(v, targetIdx); } catch { try { ctx.win.contentView.addChildView(v); } catch {} }
          if (curIdx < 0) insertPos++;
        }
        return;
      }
      for (const v of overlays) {
        if (typeof v.getVisible === 'function' && !v.getVisible()) continue;
        try { ctx.win.contentView.addChildView(v); } catch {}
      }
    });
    if (hadExtFocus && !hasProtectedAbove) ctx.focusExtPopupIfAlive?.();
  }




  let _lastCopyToastAt = 0;
  let _pendingCopyToastT = null;
  function cancelPendingCopyToast() {
    if (_pendingCopyToastT) { clearTimeout(_pendingCopyToastT); _pendingCopyToastT = null; }
  }
  function showCopyToast(kind = 'default', opts = {}) {
    if (!ctx.win || ctx.win.isDestroyed()) return;
    const now = Date.now();
    if (!opts.force && now - _lastCopyToastAt < 350) return;
    cancelPendingCopyToast();
    const fire = () => {
      _pendingCopyToastT = null;
      _lastCopyToastAt = Date.now();
      const lang = ctx.store?.settings?.language || 'zh-CN';
      const text = kind === 'link'
        ? (lang === 'en-US' ? 'Link copied' : lang === 'zh-TW' ? '連結已複製' : '链接已复制')
        : (lang === 'en-US' ? 'Copied' : lang === 'zh-TW' ? '已複製' : '已复制');
      ctx.showToastHud?.({ text, durationMs: 1600 });
    };
    if (opts.deferMs > 0) {
      _pendingCopyToastT = setTimeout(fire, opts.deferMs);
    } else {
      fire();
    }
  }

  function syncMacTrafficLights() {
    if (process.platform !== 'darwin' || !ctx.win || ctx.win.isDestroyed()) return;
    if (typeof ctx.win.setWindowButtonVisibility !== 'function') return;
    const osFs = Boolean(ctx.win.isFullScreen?.());
    // In macOS native fullscreen, keep native traffic lights enabled so the system dropdown menu bar can still exit fullscreen.
    const shouldShow = osFs ? true : (!ctx._winFsActive && !ctx.htmlFsId);
    if (ctx._macWindowButtonsVisible === shouldShow) return;
    ctx._macWindowButtonsVisible = shouldShow;
    try { ctx.win.setWindowButtonVisibility(shouldShow); } catch {}
  }
  function setWinFullscreenActive(active) {
    ctx._winFsActive = !!active;
    syncMacTrafficLights();
  }

  function syncViewsBackground(dark) {
    const fallbackBg = dark ? '#18191d' : '#ffffff';
    for (const t of ctx.wins.values()) {
      const bg = t.themeColor || fallbackBg;
      if (t._lastNativeBg === bg) continue;
      t._lastNativeBg = bg;
      try { if (t.view && !t.view.webContents.isDestroyed()) t.view.setBackgroundColor(bg); } catch {}
    }
  }
  function syncAllTabsTheme(dark, opts = {}) {
    for (const t of ctx.wins.values()) {
      if (!t || t._closed || t.sleeping || !t.view || t.view.webContents.isDestroyed()) continue;
      applySiteExtensions(t, opts);
      if (typeof t._samplePageBgColor === 'function') {
        clearTimeout(t._bgSampleTimer);
        t._bgSampleTimer = setTimeout(() => t._samplePageBgColor(), 40);
        clearTimeout(t._bgSampleTimer2);
        t._bgSampleTimer2 = setTimeout(() => t._samplePageBgColor(), 220);
      }
    }
  }
  function syncDockIcon(dark) {
    if (!ctx.isMac || !app.dock || typeof app.dock.setIcon !== 'function') return;
    try {
      const p = path.join(SRC_DIR, dark ? 'app-icon-dark.png' : 'app-icon-light.png');
      if (fs.existsSync(p)) {
        const img = nativeImage.createFromPath(p);
        if (img && !img.isEmpty()) app.dock.setIcon(img);
      }
    } catch (err) {
      logger.warn('pop', 'resizePopToContent failed', { error: String(err?.message || err).slice(0, 160) });
    }
  }
  function applyNativeTheme() {
    const mode = ctx.store?.settings?.theme || 'system';
    nativeTheme.themeSource = ['system', 'light', 'dark'].includes(mode) ? mode : 'system';
    const dark = nativeTheme.shouldUseDarkColors;
    syncDockIcon(dark);
    syncViewsBackground(dark);
    ctx.syncMuseTheme?.(dark);
    ctx.aiAlertOverlay?.syncTheme?.();
    syncHudTheme(dark);
    if (ctx._lastSyncedThemeDark !== dark) {
      const animateSweep = ctx._lastSyncedThemeDark !== undefined;
      ctx._lastSyncedThemeDark = dark;
      syncAllTabsTheme(dark, { animateSweep });
    }
    if (ctx.win && !ctx.win.isDestroyed()) {
      ctx.win.setBackgroundColor(dark ? '#111216' : '#e8ecf2');
      ctx.sendMain('theme-changed', { mode: nativeTheme.themeSource, dark });
    }
  }




  const { initFindView, closeFindView, findHTML, initPopView, closePopView, popHTML, resizePopToContent } = initFindPop(ctx, {
    WebContentsView,
    scheduleOverlayRecycle,
  });

  const { edgeHTML, clearWinTopEdgeTimers, handleWinTopHover, ensureEdgeView, startEdgeGuide, stopEdgeGuideLoop, startEdgeGuideLoop, isEdgeGuideRunning, clearEdgeDir } = initEdgeGuide(ctx, {
    WebContentsView,
    screen,
    warnErr,
  });

  const { ctxMenuHTML, closeCtxMenuView, ensureCtxMenuView, openCtxMenuView, aiDrawerHTML, closeAiDrawerView, ensureAiDrawerView, syncAiDrawerView, resizeVeilHTML, ensureResizeVeilView, hideResizeVeilView, notifyResizeVeilViewport, showResizeVeilView } = initWinOverlays(ctx, {
    WebContentsView,
    nativeTheme,
    SRC_DIR,
    cancelOverlayRecycle,
    scheduleOverlayRecycle,
    raiseSystemOverlays,
    warnErr,
  });

  const { buildMenu } = initWinMenu(ctx, {
    Menu,
    dialog,
    getShortcut,
    reloadWinContents,
    toggleExtDrawer,
    syncWinSwGlobal,
  });

  const { fileUrlToDataUrl, ensureSwitcherView } = initSwitcher(ctx, {
    WebContentsView,
    stopSwitcherModWatch,
    startSwitcherModWatch,
    isSwitcherCommitKeyUp,
    getShortcut,
    matchAccelerator,
    isBackquoteSwitch,
    winSwRegisteredAccels,
    warnErr,
  });

    const { positionMuseAlertView, ensureMuseAlertView, showMuseAlertOverlay, hideMuseAlertOverlay } = initMuseAlert(ctx, {
    WebContentsView,
    nativeTheme,
    preserveFocusAcrossOverlayOp,
    raiseSystemOverlays,
    registerNonFocusableOverlayWc,
    bounceFocusFromNonFocusableWc,
    restoreUserFocusTarget,
    warnErr,
  });



  const { ensureThemeSweepView, stopThemeSweep, playThemeSweep } = initThemeSweep(ctx, {
    WebContentsView,
    cancelOverlayRecycle,
    scheduleOverlayRecycle,
    raiseSystemOverlays,
    warnErr,
  });

  Object.assign(ctx, { winsByWcId, cancelBgThrottle, scheduleBgThrottle, cancelOverlayRecycle, scheduleOverlayRecycle, startEdgeGuideLoop, handleWinTopHover, setWinFullscreenActive, openCtxMenuView, closeCtxMenuView, syncAiDrawerView, closeAiDrawerView, showResizeVeilView, hideResizeVeilView, notifyResizeVeilViewport, showCopyToast, cancelPendingCopyToast, isMobileActive, calcAiPipZoom, applyInstantFit, applyAutoFit, applySiteExtensions, createWin, sleepWin, wakeWin, markTabHiddenGateway, closeWin, reloadWinContents, setZoom, createWindow, openDevToolsForWebContents, syncDevToolsExtensions, buildDevToolsExtensionInfos, initFindView, closeFindView, findHTML, initPopView, closePopView, popHTML, resizePopToContent, closeExtPopupView, dismissExtPopupView, openExtPopupView, findMuseExtension, ensureCmdChannelView, teardownCmdChannelView, recreateCmdChannelView, isMuseGatewayLocked, prewarmMuseDrawer, toggleExtDrawer, openMuseDrawer, getMuseExtensionAuthStatus, triggerMuseAuthSync, isMuseDrawerSignedIn, isMuseWebWindowSignedIn, stopMuseShellLoginPoll, getMuseDrawerWidth, getMuseDrawerBounds, setMuseOrbActivity, syncMuseLanguage, applyMuseUiConfig, sendContextToMuse, raiseSystemOverlays, preserveFocusAcrossOverlayOp, withOverlayFocusPreservedAsync, restoreUserFocusTarget, captureActiveUserFocusWc, registerNonFocusableOverlayWc, bounceFocusFromNonFocusableWc, applyReaderMode, startEdgeGuide, buildMenu, syncViewsBackground, syncAllTabsTheme, syncDockIcon, applyNativeTheme, resolveAutoBrowseMode, syncAutoBrowseMode, fileUrlToDataUrl, ensureSwitcherView, ensureMuseAlertView, showMuseAlertOverlay, hideMuseAlertOverlay, stopSwitcherModWatch, ensureThemeSweepView, playThemeSweep, stopThemeSweep, matchAccelerator });
}

module.exports = { initWindows, resolveWinWindowIcon, CONNECT_TIMEOUT_MS, describeLoadError, buildErrorPageHtml, classifyWindowOpen, formatLinkPreviewUrl, estimateLinkPreviewWidth, shouldDetachDebuggerForUrl, isAuthUrl, isCrossSiteAuthOrPay, createMuseUnreadTracker, diffMuseAppendedMessages };

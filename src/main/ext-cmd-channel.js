'use strict';
const logger = require('./logger');

/**
 * 通用隐藏 Gateway 命令通道（供任意 MV3 扩展复用）
 * 通过共享 state 读取当前侧边栏弹窗视图状态，不强依赖特定扩展。
 */
function initExtCmdChannel(ctx, state) {
  const { BrowserWindow } = require('electron');
  const {
    CMD_HOST,
    isLocalCmdUrl,
    isLocalCmdLoopbackUrl,
    getLocalCmdRedirectUrl,
    startLocalCmdServer,
  } = require('./local-cmd');
  function isMuseGatewayLocked() {
    return Boolean(
      state.extPopupView && !state.extPopupView.webContents.isDestroyed()
      && !state.extPopupMinimized
      && !state.extPopupPrewarmed
      && ctx.extPopupMeta?.useCmdChannel
      && ctx.cmdChannelView?.webContents && !ctx.cmdChannelView.webContents.isDestroyed()
    );
  }

  function ensureCmdChannelView() {
    if (ctx.cmdChannelView && ctx.cmdChannelView.webContents && !ctx.cmdChannelView.webContents.isDestroyed()) {
      return ctx.cmdChannelView;
    }
    if (!ctx.win || ctx.win.isDestroyed()) return null;
    // Host hidden Gateway in a separate non-focusable, hidden BrowserWindow so Chromium
    // navigations / CDP commands on cmd-channel can NEVER steal NSWindow firstResponder
    // or fire blur on user tabs inside ctx.win.
    const view = new BrowserWindow({
      title: '',
      show: false,
      focusable: false,
      skipTaskbar: true,
      hiddenInMissionControl: true,
      excludedFromShownWindowsMenu: true,
      width: 800,
      height: 600,
      webPreferences: {
        partition: ctx.PARTITION,
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
      },
    });
    view._panvoInternalHidden = true;
    try { if (typeof view.setHiddenInMissionControl === 'function') view.setHiddenInMissionControl(true); } catch {}
    ctx.cmdChannelView = view;
    const cwc = view.webContents;
    try { cwc.setMaxListeners?.(30); } catch {}
    ctx.installSessionHandlers(cwc.session);
    ctx.installLanCertTrust(cwc.session);
    ctx.installNetAdBlock(cwc.session);
    try { cwc.setBackgroundThrottling(false); } catch {}
    ctx.registerNonFocusableOverlayWc?.(cwc);
    cwc.on('focus', () => { ctx.bounceFocusFromNonFocusableWc?.(cwc); });
    cwc.on('will-navigate', (ev, navUrl) => {
      if (isLocalCmdUrl(navUrl) || isLocalCmdLoopbackUrl(navUrl)) return;
      ev.preventDefault();
    });
    cwc.setWindowOpenHandler(({ url: cu }) => {
      if (isLocalCmdUrl(cu) || isLocalCmdLoopbackUrl(cu)) {
        const target = getLocalCmdRedirectUrl(cu) || cu;
        if (!cwc.isDestroyed()) cwc.loadURL(target).catch(() => {});
        return { action: 'deny' };
      }
      if (cu && /^https?:/i.test(cu) && ctx.win && !ctx.win.isDestroyed()) {
        ctx.win.webContents.send('open-window', { url: cu });
      }
      return { action: 'deny' };
    });
    cwc.once('destroyed', () => {
      if (ctx.cmdChannelView === view) ctx.cmdChannelView = null;
    });
    if (ctx.chromeExts && ctx.win && !ctx.win.isDestroyed()) {
      try {
        if (ctx.chromeExts.ctx?.store) {
          ctx.chromeExts.ctx.store.addWindow(ctx.win);
          ctx.chromeExts.ctx.store.lastFocusedWindowId = ctx.win.id;
          ctx.chromeExts.ctx.store.windowDetailsCache?.delete?.(ctx.win.id);
        }
        if (!ctx.chromeExts.ctx?.store?.getTabById?.(cwc.id)) ctx.chromeExts.addTab(cwc, ctx.win);
        ctx.chromeExts.api?.tabs?.createTabDetails?.(cwc);
      } catch (err) { console.warn('[cmd-channel] addTab:', err?.message || err); }
    }
    let cmdFailRetries = 0;
    let cmdStallRetries = 0;
    let cmdLoadWatchTimer = null;
    const clearCmdLoadWatch = () => {
      if (cmdLoadWatchTimer) { clearTimeout(cmdLoadWatchTimer); cmdLoadWatchTimer = null; }
    };
    const getCmdHomeUrl = () => getLocalCmdRedirectUrl('https' + '://' + CMD_HOST + '/') || ('https' + '://' + CMD_HOST + '/');
    const loadCmdHome = (forceReload = false) => {
      if (ctx.cmdChannelView !== view || cwc.isDestroyed()) return;
      const u = cwc.getURL() || '';
      if (!forceReload && (isLocalCmdUrl(u) || isLocalCmdLoopbackUrl(u))) return;
      const target = getCmdHomeUrl();
      cwc._cmdLoadStartedAt = Date.now();
      clearCmdLoadWatch();
      cmdLoadWatchTimer = setTimeout(() => {
        cmdLoadWatchTimer = null;
        if (ctx.cmdChannelView !== view || cwc.isDestroyed()) return;
        const curU = cwc.getURL() || '';
        if (isLocalCmdUrl(curU) || isLocalCmdLoopbackUrl(curU)) return;
        cmdStallRetries++;
        logger.warn('cmd-channel', 'load-stalled', { tabId: cwc.id, url: curU, target, isLoading: cwc.isLoading(), stallRetries: cmdStallRetries });
        try { cwc.stop(); } catch {}
        if (cmdStallRetries <= 2) {
          startLocalCmdServer(ctx).then(() => loadCmdHome(true)).catch(() => loadCmdHome(true));
        } else {
          recreateCmdChannelView();
        }
      }, 1500);
      cwc.loadURL(target).catch((err) => {
        logger.warn('cmd-channel', 'loadURL-error', { tabId: cwc.id, target, error: String(err?.message || err).slice(0, 140) });
      });
    };
    cwc.once('destroyed', clearCmdLoadWatch);
    cwc.on('did-finish-load', () => {
      if (ctx.cmdChannelView !== view || cwc.isDestroyed()) return;
      const cur = cwc.getURL() || '';
      if (!isLocalCmdUrl(cur) && !isLocalCmdLoopbackUrl(cur)) return;
      clearCmdLoadWatch();
      cmdFailRetries = 0;
      cmdStallRetries = 0;
      logger.info('cmd-channel', 'ready', { tabId: cwc.id, url: cur });
      if (ctx.chromeExts && ctx.win && !ctx.win.isDestroyed()) {
        try {
          if (ctx.chromeExts.ctx?.store) {
            ctx.chromeExts.ctx.store.addWindow(ctx.win);
            ctx.chromeExts.ctx.store.lastFocusedWindowId = ctx.win.id;
            ctx.chromeExts.ctx.store.windowDetailsCache?.delete?.(ctx.win.id);
          }
          if (!ctx.chromeExts.ctx?.store?.getTabById?.(cwc.id)) ctx.chromeExts.addTab(cwc, ctx.win);
          ctx.chromeExts.api?.tabs?.createTabDetails?.(cwc);
        } catch {}
      }
      if (state.extPopupView && ctx.extPopupMeta?.useCmdChannel && !cwc.debugger?.isAttached?.()) {
        try { state.extPopupView._ensureGatewayAttached?.(); } catch {}
      }
    });
    cwc.on('did-fail-load', (_ev, code, desc, failedUrl, isMainFrame) => {
      if (!isMainFrame || code === -3) return;
      clearCmdLoadWatch();
      logger.warn('cmd-channel', 'did-fail-load', { code, desc, url: failedUrl, retries: cmdFailRetries });
      if (cmdFailRetries >= 4) return;
      cmdFailRetries++;
      const delay = cmdFailRetries * 500;
      setTimeout(() => startLocalCmdServer(ctx).then(() => loadCmdHome(true)).catch(() => loadCmdHome(true)), delay);
    });
    cwc.on('render-process-gone', (_ev, details) => {
      if (ctx.cmdChannelView !== view || cwc.isDestroyed()) return;
      clearCmdLoadWatch();
      logger.warn('[cmd-channel] render-process-gone:', details?.reason || 'unknown');
      setTimeout(() => {
        if (ctx.cmdChannelView !== view || cwc.isDestroyed()) return;
        startLocalCmdServer(ctx)
          .then(() => loadCmdHome(true))
          .catch(() => loadCmdHome(true));
      }, 300);
    });
    startLocalCmdServer(ctx).then(() => loadCmdHome(false)).catch(() => loadCmdHome(false));
    return view;
  }

  function teardownCmdChannelView() {
    if (state.extPopupView && !state.extPopupView.webContents.isDestroyed() && ctx.extPopupMeta?.useCmdChannel) {
      try { state.extPopupView._dismissGatewayChipsForQuit?.(); } catch {}
    }
    const old = ctx.cmdChannelView;
    if (!old) return;
    ctx.cmdChannelView = null;
    const owc = old.webContents;
    try {
      if (owc && !owc.isDestroyed() && owc.debugger?.isAttached?.()) {
        owc.debugger.detach();
      }
    } catch {}
    try {
      if (ctx.chromeExts && owc && !owc.isDestroyed()) {
        ctx.chromeExts.removeTab?.(owc);
        if (ctx.win && !ctx.win.isDestroyed()) {
          ctx.chromeExts.ctx?.store?.windowDetailsCache?.delete?.(ctx.win.id);
        }
      }
    } catch {}
    try {
      if (typeof old.isDestroyed === 'function') {
        if (!old.isDestroyed()) old.destroy();
      } else {
        if (ctx.win && !ctx.win.isDestroyed()) ctx.win.contentView.removeChildView(old);
        if (owc && !owc.isDestroyed()) {
          owc.removeAllListeners();
          owc.close();
        }
      }
    } catch {}
  }

  function recreateCmdChannelView() {
    const old = ctx.cmdChannelView;
    if (old) {
      ctx.cmdChannelView = null;
      const owc = old.webContents;
      try {
        if (ctx.chromeExts && owc && !owc.isDestroyed()) {
          ctx.chromeExts.removeTab?.(owc);
          if (ctx.win && !ctx.win.isDestroyed()) {
            ctx.chromeExts.ctx?.store?.windowDetailsCache?.delete?.(ctx.win.id);
          }
        }
      } catch {}
      try {
        if (owc && !owc.isDestroyed() && owc.debugger?.isAttached?.()) owc.debugger.detach();
      } catch {}
      try {
        if (typeof old.isDestroyed === 'function') {
          if (!old.isDestroyed()) old.destroy();
        } else {
          if (ctx.win && !ctx.win.isDestroyed()) ctx.win.contentView.removeChildView(old);
          if (owc && !owc.isDestroyed()) {
            owc.removeAllListeners();
            owc.close();
          }
        }
      } catch {}
    }
    return ensureCmdChannelView();
  }

  function ensureMuseGatewayAttachedIfOpen() {
    if (state.extPopupView && !state.extPopupMinimized && ctx.extPopupMeta?.useCmdChannel) {
      try { state.extPopupView._ensureGatewayAttached?.(); } catch {}
    }
  }

  return {
    isMuseGatewayLocked,
    ensureCmdChannelView,
    teardownCmdChannelView,
    recreateCmdChannelView,
    ensureMuseGatewayAttachedIfOpen,
  };
}

module.exports = { initExtCmdChannel };

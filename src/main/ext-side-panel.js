'use strict';
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const { refreshAllMuseHuds } = require('./muse-hud');
const { getSidePanelPathFromManifest } = require('./cws-crx');
const {
  getSidePanelShellStrings,
  buildSidePanelShellHTML,
  buildExtPopupFrameHTML,
  resolveExtDisplayName,
  isMuseExtensionObj: isMuseExtObj,
  listSidePanelExtensionsFromSession,
  buildLocalMcpConfigJson: buildLocalMcpConfigJsonForCtx,
  SIDE_PANEL_FULLBLEED_CSS,
  SIDE_PANEL_DE_INERT_JS,
} = require('./muse-side-panel-ui');
const logger = require('./logger');

/**
 * 通用侧边栏小窗宿主（支持任意声明了 side_panel 的 Chrome 扩展）
 * 通过 state.hooks 与可选增强层（Muse Orb / Gateway 通道）解耦协作。
 */
function initExtSidePanel(ctx, state) {
  const { app, WebContentsView, webFrameMain, session, Menu, MenuItem, shell, clipboard, screen, nativeImage, nativeTheme } = require('electron');
  const { CMD_HOST, getLocalCmdBootTag, getLocalCmdBootAt, getLocalCmdPort, isLocalCmdUrl, isLocalCmdLoopbackUrl, getLocalCmdRedirectUrl, startLocalCmdServer } = require('./local-cmd');
  const POPUP_FRAME_PAD_X = 16;
  const POPUP_FRAME_PAD_TOP = 10;
  const POPUP_FRAME_PAD_BOTTOM = 24;
  const POPUP_HEADER_H = 34;
  const UNIFIED_POPUP_W = 360;
  const UNIFIED_POPUP_H = 500;
  const POPUP_ADAPT_CSS = 'html,body{margin-left:auto!important;margin-right:auto!important;max-width:100vw!important;overflow-x:hidden!important;box-sizing:border-box!important}body{overflow-y:auto!important}*{scrollbar-width:thin;scrollbar-color:rgba(128,128,128,.28) transparent}::-webkit-scrollbar{width:5px;height:5px}::-webkit-scrollbar-track{background:transparent}::-webkit-scrollbar-thumb{background:rgba(128,128,128,.28);border-radius:999px}::-webkit-scrollbar-thumb:hover{background:rgba(128,128,128,.48)}::-webkit-scrollbar-corner{background:transparent}';
  const SHELL_BOTTOM_ROUND_CSS = 'html{clip-path:inset(0 round 0 0 15px 15px)!important;border-radius:0 0 15px 15px!important;overflow:hidden!important}';
  let popupCloseTimer = null;
  let popupCloseToken = 0;
  function resolveExtById(extId) {
    if (!extId) return null;
    try {
      const ses = session.fromPartition(ctx.PARTITION);
      const extApi = ses?.extensions || ses;
      if (extApi && typeof extApi.getExtension === 'function') {
        const direct = extApi.getExtension(extId);
        if (direct) return direct;
      }
      const all = extApi && typeof extApi.getAllExtensions === 'function' ? extApi.getAllExtensions() : [];
      return all.find(x => x && x.id === extId) || null;
    } catch {
      return null;
    }
  }
  function resolveExtOpenTabUrl(extId, fallbackUrl) {
    const ext = resolveExtById(extId);
    const m = ext?.manifest || {};
    const rawOpts = m.options_ui?.page || m.options_page || '';
    if (rawOpts && ext?.id) {
      return `chrome-extension://${ext.id}/${String(rawOpts).replace(/^(?:\.\/|\/)+/, '')}`;
    }
    return String(fallbackUrl || '');
  }
  function openUrlFromPopup(targetUrl, isMuseFlag = false) {
    const u = String(targetUrl || '').trim();
    if (!u || u === 'about:blank' || u.startsWith('javascript:')) return false;
    if (isLocalCmdUrl(u) || isLocalCmdLoopbackUrl(u)) {
      startLocalCmdServer(ctx).then(() => {
        const cv = state.hooks.ensureCmdChannelView?.();
        const targetWc = cv?.webContents;
        if (cv && targetWc && !targetWc.isDestroyed()) {
          try { cv.setVisible(false); } catch {}
          targetWc.loadURL(getLocalCmdRedirectUrl(u) || u).catch((err) => logger.warn('ext-side-panel', 'cmd redirect loadURL failed', { error: String(err?.message || err).slice(0, 160) }));
        }
      }).catch(() => {});
      return true;
    }
    if (!ctx.win || ctx.win.isDestroyed()) return false;
    ctx.win.webContents.send('open-window', isMuseFlag ? { url: u, profileId: '', forceNew: true } : { url: u, forceNew: true });
    if (!state.extPopupPinned) {
      const curView = state.extPopupView;
      try { curView?.setVisible(false); } catch {}
      try { state.extPopupFrameView?.setVisible(false); } catch {}
      setTimeout(() => { if (state.extPopupView === curView && !state.extPopupPinned) closeExtPopupView(); }, 80);
    }
    return true;
  }
  function ensureExtPopupFrameView(title = '') {
    const lang = ctx.store?.settings?.language || 'zh-CN';
    const safeTitle = String(title || '').trim();
    if (state.extPopupFrameView?.webContents && !state.extPopupFrameView.webContents.isDestroyed()) {
      if (safeTitle) {
        state.extPopupFrameView.webContents.executeJavaScript(`window.__setPopupMeta?.(${JSON.stringify(safeTitle)})`).catch(() => {});
      }
      return state.extPopupFrameView;
    }
    if (!ctx.win || ctx.win.isDestroyed()) return null;
    const view = new WebContentsView({
      webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true },
    });
    state.extPopupFrameView = view;
    try { view.setBackgroundColor('#00000000'); } catch {}
    view.setBorderRadius(0);
    view.setVisible(false);
    ctx.win.contentView.addChildView(view);
    const fwc = view.webContents;
    fwc.on('will-navigate', (ev, navUrl) => {
      const target = String(navUrl || '');
      if (target.startsWith('panvo-ext://close')) {
        ev.preventDefault();
        closeExtPopupView({ animate: true });
      } else if (target.startsWith('panvo-ext://reload')) {
        ev.preventDefault();
        if (state.extPopupView && !state.extPopupView.webContents.isDestroyed()) {
          try { state.extPopupView.webContents.reload(); } catch {}
        }
      } else if (target.startsWith('panvo-ext://open-tab')) {
        ev.preventDefault();
        const extId = ctx.extPopupMeta?.extId || '';
        const curPopupUrl = state.extPopupView && !state.extPopupView.webContents.isDestroyed()
          ? (state.extPopupView.webContents.getURL?.() || '')
          : '';
        const openUrl = resolveExtOpenTabUrl(extId, curPopupUrl);
        if (openUrl) openUrlFromPopup(openUrl, false);
        else closeExtPopupView({ animate: true });
      }
    });
    fwc.on('before-input-event', (ev, input) => {
      if (input.type === 'keyDown' && input.key === 'Escape' && !state.extPopupPinned) {
        ev.preventDefault();
        closeExtPopupView({ animate: true });
      }
    });
    fwc.once('destroyed', () => {
      if (state.extPopupFrameView === view) state.extPopupFrameView = null;
    });
    fwc.loadURL(buildExtPopupFrameHTML({
      dark: nativeTheme.shouldUseDarkColors,
      title: safeTitle,
      lang,
      padTop: POPUP_FRAME_PAD_TOP,
      padX: POPUP_FRAME_PAD_X,
      padBottom: POPUP_FRAME_PAD_BOTTOM,
      radius: 16,
      headerHeight: POPUP_HEADER_H,
    })).catch(() => {});
    return view;
  }
  function resolveNormalPopupTarget(winId) {
    const isUsable = (entry) => Boolean(
      entry && !entry.sleeping && !entry.aiManaged
      && entry.view?.webContents && !entry.view.webContents.isDestroyed()
    );
    const getUrl = (entry) => {
      try { return String(entry?.view?.webContents?.getURL?.() || entry?.url || ''); }
      catch { return String(entry?.url || ''); }
    };
    const isHttp = (u) => /^https?:\/\//i.test(String(u || ''));
    const lookupById = (id) => {
      if (id == null || id === '' || !ctx.wins) return null;
      if (ctx.wins.has(id)) return { winId: id, entry: ctx.wins.get(id) };
      if (typeof id === 'string' && /^\d+$/.test(id)) {
        const num = Number(id);
        if (ctx.wins.has(num)) return { winId: num, entry: ctx.wins.get(num) };
      }
      return null;
    };
    const primary = [lookupById(winId), lookupById(ctx.focusedId)].filter(Boolean);
    for (const cand of primary) {
      if (isUsable(cand.entry) && isHttp(getUrl(cand.entry))) return cand;
    }
    if (ctx.wins) {
      const visibleHttp = [];
      const allHttp = [];
      for (const [id, entry] of ctx.wins.entries()) {
        if (!isUsable(entry) || !isHttp(getUrl(entry))) continue;
        const item = { winId: id, entry };
        allHttp.push(item);
        if (!entry.minimized && !entry.incognito) visibleHttp.push(item);
      }
      const pool = visibleHttp.length ? visibleHttp : allHttp;
      if (pool.length) {
        pool.sort((a, b) => (Number(b.entry.lastActiveAt || b.entry.z) || 0) - (Number(a.entry.lastActiveAt || a.entry.z) || 0));
        return pool[0];
      }
    }
    for (const cand of primary) {
      if (isUsable(cand.entry)) return cand;
    }
    return null;
  }
  function resolveNormalPopupTargetTab(winId) {
    return resolveNormalPopupTarget(winId)?.entry || null;
  }
  function syncChromeExtsActiveTab(targetWc, targetTabEntry, allowIncognito = false) {
    if (!ctx.chromeExts || !ctx.win || ctx.win.isDestroyed() || !targetWc || targetWc.isDestroyed()) return false;
    if (!allowIncognito && targetTabEntry?.incognito) return false;
    try {
      const store = ctx.chromeExts.ctx?.store;
      if (store) {
        store.addWindow(ctx.win);
        store.lastFocusedWindowId = ctx.win.id;
        store.windowDetailsCache?.delete?.(ctx.win.id);
      }
      const sameSession = !ctx.chromeExts.ctx?.session || targetWc.session === ctx.chromeExts.ctx.session;
      if (sameSession) {
        if (!store?.getTabById?.(targetWc.id)) {
          ctx.chromeExts.addTab(targetWc, ctx.win);
        } else if (store?.tabToWindow && store.tabToWindow.get?.(targetWc) !== ctx.win) {
          store.tabToWindow.set(targetWc, ctx.win);
        }
        ctx.chromeExts.selectTab(targetWc);
      } else if (store) {
        if (!store.tabs?.has?.(targetWc)) {
          store.addTab(targetWc, ctx.win);
        } else {
          store.tabToWindow?.set?.(targetWc, ctx.win);
          store.addWindow(ctx.win);
        }
        store.setActiveTab?.(targetWc);
        ctx.chromeExts.api?.tabs?.onActivated?.(targetWc.id);
      }
      if (store) {
        store.tabToWindow?.set?.(targetWc, ctx.win);
        store.windowToActiveTab?.set?.(ctx.win, targetWc);
        store.lastFocusedWindowId = ctx.win.id;
      }
      const details = ctx.chromeExts.api?.tabs?.createTabDetails?.(targetWc);
      if (details && store?.tabDetailsCache) {
        store.tabDetailsCache.forEach((info, id) => {
          if (info) info.active = (id === targetWc.id);
        });
        details.active = true;
        details.windowId = ctx.win.id;
        store.tabDetailsCache.set(targetWc.id, details);
      }
      return true;
    } catch {
      return false;
    }
  }
  function applyMuseZoom() {
    if (state.extPopupView?.webContents && !state.extPopupView.webContents.isDestroyed()) {
      try { state.extPopupView.webContents.setZoomFactor(state.extDrawerCompact ? 0.86 : 1.0); } catch {}
    }
  }
  function loadSavedExtDrawerPos() {
    if (state.extDrawerPos) return state.extDrawerPos;
    try {
      const p = ctx.getMuseConfig?.().drawerPos;
      if (p && Number.isFinite(Number(p.x)) && Number.isFinite(Number(p.y))) {
        state.extDrawerPos = { x: Math.round(Number(p.x)), y: Math.round(Number(p.y)) };
      }
    } catch {}
    return state.extDrawerPos;
  }
  function saveExtDrawerPos(pos) {
    if (!pos || !Number.isFinite(Number(pos.x)) || !Number.isFinite(Number(pos.y))) return;
    const nextPos = { x: Math.round(Number(pos.x)), y: Math.round(Number(pos.y)) };
    state.extDrawerPos = nextPos;
    try {
      if (ctx.store) {
        if (!ctx.store.settings || typeof ctx.store.settings !== 'object') ctx.store.settings = {};
        const cur = ctx.getMuseConfig?.() || {};
        ctx.store.settings.museAssistant = { ...cur, drawerPos: nextPos };
        ctx.saveStoreSoon?.();
      }
    } catch {}
  }
  function stopExtDrawerDrag() {
    const hadDrag = Boolean(state.extDragOrigin);
    if (state.extDragTimer) { clearInterval(state.extDragTimer); state.extDragTimer = null; }
    state.extDragOrigin = null;
    state.extDragPointerDown = false;
    if (hadDrag && state.extDrawerPos) saveExtDrawerPos(state.extDrawerPos);
    if (hadDrag && state.extShellView && !state.extShellView.webContents.isDestroyed()) {
      ctx.bounceFocusFromNonFocusableWc?.(state.extShellView.webContents);
    }
  }
  function getExtShellLogicalBounds() {
    if (!state.extShellView || state.extShellView.webContents.isDestroyed()) return null;
    const raw = state.extShellView.getBounds();
    if (!raw || raw.width <= state.MUSE_SHELL_PAD_X * 2) return null;
    return {
      x: raw.x + state.MUSE_SHELL_PAD_X,
      y: raw.y + state.MUSE_SHELL_PAD_TOP,
      width: raw.width - state.MUSE_SHELL_PAD_X * 2,
      height: raw.height - state.MUSE_SHELL_PAD_TOP - state.MUSE_SHELL_PAD_BOTTOM,
    };
  }
  function startExtDrawerDrag() {
    state.hooks.cancelExtMorph?.();
    stopExtDrawerDrag();
    if (!ctx.win || ctx.win.isDestroyed() || !state.extShellView || state.extShellView.webContents.isDestroyed()) return;
    const pt0 = screen.getCursorScreenPoint();
    const cur = getExtShellLogicalBounds() || state.extShellView.getBounds();
    const pw = cur.width || state.extDrawerSize.width || 328;
    const ph = cur.height || state.extDrawerSize.height || 480;
    state.extDragOrigin = { sx: pt0.x, sy: pt0.y, x: cur.x, y: cur.y, pw, ph };
    state.extDragTimer = setInterval(() => {
      if (!state.extDragOrigin || !ctx.win || ctx.win.isDestroyed() || !state.extShellView || state.extShellView.webContents.isDestroyed()) {
        stopExtDrawerDrag();
        return;
      }
      const pt = screen.getCursorScreenPoint();
      const b = ctx.win.getContentBounds();
      const maxX = Math.max(8, b.width - state.extDragOrigin.pw - 8);
      const maxY = Math.max(36, b.height - state.extDragOrigin.ph - 8);
      const nx = Math.max(8, Math.min(maxX, Math.round(state.extDragOrigin.x + (pt.x - state.extDragOrigin.sx))));
      const ny = Math.max(36, Math.min(maxY, Math.round(state.extDragOrigin.y + (pt.y - state.extDragOrigin.sy))));
      if (!state.extDrawerPos || state.extDrawerPos.x !== nx || state.extDrawerPos.y !== ny) {
        state.extDrawerPos = { x: nx, y: ny };
        layoutMuseViews(nx, ny, state.extDragOrigin.pw, state.extDragOrigin.ph);
      }
    }, 16);
  }
  function formatMuseAccelBadge(accel) {
    const raw = String(accel || 'Alt+Shift+M');
    if (!ctx.isMac) {
      return raw.replace(/CmdOrCtrl\+|Cmd\+|Command\+|Control\+|Ctrl\+/gi, 'Ctrl+');
    }
    return raw
      .replace(/CmdOrCtrl\+|Cmd\+|Command\+/gi, '⌘')
      .replace(/Control\+|Ctrl\+/gi, '⌃')
      .replace(/Alt\+|Option\+/gi, '⌥')
      .replace(/Shift\+/gi, '⇧');
  }
  function museShellHTML(dark) {
    return buildSidePanelShellHTML({
      dark,
      lang: ctx.store?.settings?.language || 'zh-CN',
      shortcut: ctx.getMuseConfig?.().shortcut || 'Alt+Shift+M',
      padTop: state.MUSE_SHELL_PAD_TOP,
      padX: state.MUSE_SHELL_PAD_X,
      padBottom: state.MUSE_SHELL_PAD_BOTTOM,
    });
  }
  function ensureExtShellView() {
    if (state.extShellView?.webContents && !state.extShellView.webContents.isDestroyed()) {
      return state.extShellView;
    }
    if (!ctx.win || ctx.win.isDestroyed()) return null;
    const view = new WebContentsView({
      webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true },
    });
    state.extShellView = view;
    try { view.setBackgroundColor('#00000000'); } catch {}
    view.setBorderRadius(0);
    const swc = view.webContents;
    ctx.registerNonFocusableOverlayWc?.(swc);
    swc.on('before-input-event', (_ev, input) => {
      if (input?.type === 'mouseDown') state.extDragPointerDown = true;
      else if (input?.type === 'mouseUp') state.extDragPointerDown = false;
    });
    swc.on('focus', () => {
      if (state.extDragOrigin || state.extDragPointerDown) return;
      setTimeout(() => {
        if (state.extDragOrigin || state.extDragPointerDown || swc.isDestroyed()) return;
        ctx.bounceFocusFromNonFocusableWc?.(swc);
      }, 80);
    });
    const mountShell = () => {
      view.setVisible(false);
      ctx.win.contentView.addChildView(view);
    };
    if (ctx.preserveFocusAcrossOverlayOp) ctx.preserveFocusAcrossOverlayOp(mountShell, swc);
    else mountShell();
    swc.on('will-navigate', (ev, navUrl) => {
      const target = String(navUrl || '');
      if (target.startsWith('panvo-ext://close')) {
        ev.preventDefault();
        const mCfg = ctx.getMuseConfig?.() || {};
        const activeExtId = ctx.extPopupMeta?.extId || '';
        const asstEntry = activeExtId && Array.isArray(mCfg.assistants)
          ? mCfg.assistants.find(a => a && a.extensionId === activeExtId)
          : null;
        const keepAliveAsst = asstEntry ? (asstEntry.keepAlive !== false) : true;
        if (state.extShellGuideMode || !keepAliveAsst) {
          closeExtPopupView();
        } else {
          minimizeExtPopupView();
        }
      } else if (target.startsWith('panvo-ext://minimize')) {
        ev.preventDefault();
        if (state.extShellGuideMode) closeExtPopupView();
        else minimizeExtPopupView();
      } else if (target.startsWith('panvo-ext://toggle-size')) {
        ev.preventDefault();
        state.extDrawerCompact = !state.extDrawerCompact;
        applyMuseZoom();
        positionExtDrawer();
      } else if (target.startsWith('panvo-ext://switch-ext')) {
        ev.preventDefault();
        try {
          const u = new URL(target);
          const nextId = String(u.searchParams.get('id') || '').trim();
          if (nextId) openExtSidePanel(nextId, { forceOpen: true });
        } catch {}
      } else if (target.startsWith('panvo-ext://open-store-ai')) {
        ev.preventDefault();
        try {
          ctx.sendMain?.('muse-setup-event', { type: 'open-ext-store-category', category: 'ai' });
        } catch {}
        if (state.extShellGuideMode) closeExtPopupView();
      } else if (target.startsWith('panvo-ext://copy-mcp')) {
        ev.preventDefault();
        try {
          clipboard.writeText(buildLocalMcpConfigJson());
          ctx.sendMain?.('muse-setup-event', { type: 'mcp-config-copied' });
        } catch {}
      } else if (target.startsWith('panvo-ext://drag-start')) {
        ev.preventDefault();
        startExtDrawerDrag();
      } else if (target.startsWith('panvo-ext://drag-end')) {
        ev.preventDefault();
        stopExtDrawerDrag();
      } else if (target.startsWith('panvo-ext://signin')) {
        ev.preventDefault();
        const loginUrl = 'https://' + ['muse', 'ai'].join('.');
        if (ctx.win && !ctx.win.isDestroyed()) {
          ctx.win.webContents.send('open-window', { url: loginUrl, profileId: '', forceNew: true });
        }
        state.hooks.startMuseShellLoginPoll?.();
      } else if (target.startsWith('panvo-ext://reload')) {
        ev.preventDefault();
        if (ctx.extPopupMeta && !ctx.extPopupMeta.isMuse && state.extPopupView && !state.extPopupView.webContents.isDestroyed()) {
          setMuseShellState('loading');
          try { state.extPopupView.webContents.reload(); } catch {}
          return;
        }
        setMuseShellState('loading');
        Promise.resolve(ctx.hasMuseAuthSession?.()).catch(() => false).then(signedIn => {
          if (signedIn) {
            ctx._museAllowSubFrame = true;
            state.hooks.stopMuseShellLoginPoll?.();
            const ext = findMuseExtension();
            if (ext) {
              closeExtPopupView();
              openExtPopupView({ winId: null, extId: ext.id, url: ext.url, pinned: true, useCmdChannel: true, isSidePanel: true, name: ext.name });
            }
          } else {
            ctx._museAllowSubFrame = false;
            setMuseShellState('login');
          }
        });
      }
    });
    swc.on('before-input-event', (ev, input) => {
      if (ctx.isMuseDrawerShortcut?.(input)) { ev.preventDefault(); toggleExtDrawer(); return; }
      if (input.type === 'keyDown' && input.key === 'Escape' && (!state.extPopupPinned || state.extShellGuideMode)) { ev.preventDefault(); closeExtPopupView(); }
    });
    swc.once('destroyed', () => {
      stopExtDrawerDrag();
      state.hooks.stopMuseShellLoginPoll?.();
      if (state.extShellView === view) state.extShellView = null;
    });
    swc.once('did-finish-load', () => {
      if (state.extShellPendingMode) setMuseShellState(state.extShellPendingMode);
      if (state.extShellPendingHeader) {
        const h = state.extShellPendingHeader;
        view.webContents.executeJavaScript(
          `window.__setShellHeader?.(${JSON.stringify(h.title)}, ${JSON.stringify(h.items)}, ${JSON.stringify(h.activeId)})`
        ).catch(() => {});
      }
    });
    swc.loadURL(museShellHTML(nativeTheme.shouldUseDarkColors)).catch((err) => logger.warn('ext-side-panel', 'museShellHTML loadURL failed', { error: String(err?.message || err).slice(0, 160) }));
    state.hooks.ensureExtMorphView?.();
    return view;
  }
  function setMuseShellState(mode) {
    const normalized = (mode === 'login' || mode === 'guide' || mode === 'ready') ? mode : 'loading';
    state.extShellPendingMode = normalized;
    if (state.extShellView?.webContents && !state.extShellView.webContents.isDestroyed()) {
      state.extShellView.webContents.executeJavaScript(`window.__setMuseShellState?.(${JSON.stringify(state.extShellPendingMode)})`).catch(() => {});
    }
  }
  function syncExtShellHeader(title, activeId) {
    const t = getSidePanelShellStrings(ctx.store?.settings?.language);
    const items = listSidePanelExtensions().map(x => ({ id: x.id, name: x.name }));
    const header = { title: String(title || t.titleDefault).trim() || t.titleDefault, items, activeId: String(activeId || '') };
    state.extShellPendingHeader = header;
    if (state.extShellView?.webContents && !state.extShellView.webContents.isDestroyed()) {
      state.extShellView.webContents.executeJavaScript(
        `window.__setShellHeader?.(${JSON.stringify(header.title)}, ${JSON.stringify(header.items)}, ${JSON.stringify(header.activeId)})`
      ).catch(() => {});
    }
  }
  function layoutMuseViews(px, py, pw, ph) {
    state.extDrawerSize = { width: pw, height: ph };
    if (state.extShellView && !state.extShellView.webContents.isDestroyed()) {
      state.extShellView.setBounds({
        x: px - state.MUSE_SHELL_PAD_X,
        y: py - state.MUSE_SHELL_PAD_TOP,
        width: pw + state.MUSE_SHELL_PAD_X * 2,
        height: ph + state.MUSE_SHELL_PAD_TOP + state.MUSE_SHELL_PAD_BOTTOM,
      });
      if (state.extPopupView && !state.extPopupView.webContents.isDestroyed()) {
        state.extPopupView.setBounds({
          x: px + 1,
          y: py + state.MUSE_SHELL_HEADER_H + 1,
          width: Math.max(200, pw - 2),
          height: Math.max(200, ph - state.MUSE_SHELL_HEADER_H - 2),
        });
      }
    } else if (state.extPopupView && !state.extPopupView.webContents.isDestroyed()) {
      state.extPopupView.setBounds({ x: px, y: py, width: pw, height: ph });
    }
  }
  function isMuseExtIdOrUrl(extId, url) {
    const idStr = String(extId || '');
    const urlStr = String(url || '');
    if (/muse/i.test(idStr) || idStr.toLowerCase() === state.MUSE_CWS_ID || new RegExp(state.MUSE_CWS_ID, 'i').test(urlStr)) return true;
    const museExt = findMuseExtension();
    return Boolean(museExt && museExt.id === idStr);
  }
  function findMuseExtension() {
    try {
      const ses = session.fromPartition(ctx.PARTITION);
      const extApi = ses.extensions || ses;
      const list = extApi && extApi.getAllExtensions ? extApi.getAllExtensions() : [];
      const hit = list.find(x => isMuseExtObj(x, state.MUSE_CWS_ID));
      if (!hit) return null;
      const m = hit.manifest || {};
      const rel = getSidePanelPathFromManifest(m) || m.action?.default_popup || '';
      if (!rel) return null;
      return {
        id: hit.id,
        name: resolveExtDisplayName(hit, 'Muse') || 'Muse',
        version: m.version || hit.version || '',
        path: hit.path || '',
        url: `chrome-extension://${hit.id}/${String(rel).replace(/^\/+/, '')}`,
        isMuse: true,
      };
    } catch { return null; }
  }
  function isSidePanelExtEnabled(extId, isMuse) {
    const enabledMap = ctx.store?.extSidePanelEnabled && typeof ctx.store.extSidePanelEnabled === 'object'
      ? ctx.store.extSidePanelEnabled
      : {};
    if (Object.prototype.hasOwnProperty.call(enabledMap, extId) && enabledMap[extId] === false) {
      return false;
    }
    const mCfg = ctx.getMuseConfig?.() || {};
    const assistants = Array.isArray(mCfg.assistants) ? mCfg.assistants : [];
    const asstHit = assistants.find(a => a && a.extensionId === extId);
    if (asstHit) {
      return mCfg.enabled !== false && asstHit.enabled !== false;
    }
    if (isMuse) {
      if (mCfg.enabled === false) return false;
      if (assistants.length > 0) return enabledMap[extId] === true;
      if (Object.prototype.hasOwnProperty.call(enabledMap, extId)) return Boolean(enabledMap[extId]);
      return true;
    }
    return enabledMap[extId] === true;
  }
  function listSidePanelExtensions() {
    try {
      const all = listSidePanelExtensionsFromSession(session.fromPartition(ctx.PARTITION), state.MUSE_CWS_ID);
      return all.filter((item) => isSidePanelExtEnabled(item.id, item.isMuse));
    } catch { return []; }
  }
  function onExtSidePanelToggleChanged(extId, enabled) {
    const id = String(extId || '').trim();
    if (!id) return;
    if (enabled) {
      state.lastSidePanelExtId = id;
    } else if (state.lastSidePanelExtId === id) {
      state.lastSidePanelExtId = '';
    }
    if (!enabled) {
      try { ctx.closeAiAssistantSlot?.(id); } catch {}
      if (state.extPopupView && (ctx.extPopupMeta?.isSidePanel || ctx.extPopupMeta?.isMuse) && ctx.extPopupMeta?.extId === id) {
        closeExtPopupView();
        return;
      }
    }
    if (state.extShellView?.webContents && !state.extShellView.webContents.isDestroyed()) {
      const activeId = ctx.extPopupMeta?.extId || state.extShellPendingHeader?.activeId || '';
      const activeTitle = ctx.extPopupMeta?.name || state.extShellPendingHeader?.title || '';
      syncExtShellHeader(activeTitle, activeId);
    }
  }
  function buildLocalMcpConfigJson() {
    return buildLocalMcpConfigJsonForCtx(ctx);
  }
  function openEmptySidePanelGuide() {
    if (!ctx.win || ctx.win.isDestroyed()) return { ok: false, error: '主窗口不可用' };
    closeExtPopupView();
    const shell = ensureExtShellView();
    if (!shell) return { ok: false, error: '侧边栏宿主创建失败' };
    state.extShellGuideMode = true;
    state.extPopupPinned = true;
    state.extPopupMinimized = false;
    state.extPopupPrewarmed = false;
    state.activeSidePanelMeta = null;
    const t = getSidePanelShellStrings(ctx.store?.settings?.language);
    syncExtShellHeader(t.guideHeaderTitle, '');
    setMuseShellState('guide');
    positionExtDrawer();
    shell.setVisible(true);
    try { ctx.win.contentView.addChildView(shell); } catch {}
    try { shell.webContents.focus(); } catch {}
    return { ok: true, open: true, guide: true };
  }
  function openExtSidePanel(extId, opts = {}) {
    if (!ctx.win || ctx.win.isDestroyed()) return { ok: false, error: '主窗口不可用' };
    const all = listSidePanelExtensions();
    const targetId = String(extId || '').trim();
    let hit = targetId ? all.find(x => x.id === targetId) : null;
    if (!hit && targetId && opts.url) {
      const isMuse = isMuseExtIdOrUrl(targetId, opts.url);
      hit = {
        id: targetId,
        name: String(opts.name || (isMuse ? 'Muse' : '扩展侧边栏')).trim() || '扩展侧边栏',
        url: String(opts.url),
        isMuse,
      };
    }
    if (!hit && !targetId) {
      if (state.lastSidePanelExtId) hit = all.find(x => x.id === state.lastSidePanelExtId) || null;
      if (!hit) hit = all[0] || null;
    }
    if (!hit) {
      return openEmptySidePanelGuide();
    }
    if (hit.isMuse) {
      state.lastSidePanelExtId = hit.id;
      return toggleExtDrawer({ ...opts, extId: hit.id, url: hit.url, forceOpen: opts.forceOpen !== false, allowWhenDisabled: true });
    }
    state.lastSidePanelExtId = hit.id;
    const mCfg = ctx.getMuseConfig?.() || {};
    const asstEntry = Array.isArray(mCfg.assistants)
      ? mCfg.assistants.find(a => a && a.extensionId === hit.id && a.enabled !== false)
      : null;
    if (typeof ctx.openAiAssistantSlot === 'function') {
      startLocalCmdServer(ctx).catch(() => {});
      const liveExt = ctx.resolveAssistantExtension?.(hit.id) || {
        id: hit.id,
        name: opts.name || hit.name,
        sidePanelUrl: opts.url || hit.url,
        isMuse: false,
      };
      return ctx.openAiAssistantSlot(liveExt, asstEntry, { toggle: !opts.forceOpen });
    }
    if (state.extPopupView && ctx.extPopupMeta?.extId === hit.id && !opts.forceOpen && !state.extPopupMinimized) {
      return minimizeExtPopupView();
    }
    const ok = openExtPopupView({
      winId: opts.winId || null,
      extId: hit.id,
      url: opts.url || hit.url,
      pinned: true,
      useCmdChannel: false,
      isSidePanel: true,
      name: opts.name || hit.name,
    });
    return { ok, open: ok, extId: hit.id, name: opts.name || hit.name, pinned: ok, minimized: false };
  }
  function getExtDrawerBounds(b) {
    const defaultPy = 42;
    const pw = state.extDrawerCompact
      ? Math.max(300, Math.min(332, Math.round(b.width * 0.23), b.width - 24))
      : Math.max(360, Math.min(410, Math.round(b.width * 0.30), b.width - 24));
    const ph = state.extDrawerCompact
      ? Math.max(380, Math.min(490, Math.round(b.height * 0.58), b.height - defaultPy - 24))
      : Math.max(460, Math.min(640, Math.round(b.height * 0.80), b.height - defaultPy - 24));
    const maxX = Math.max(8, b.width - pw - 8);
    const maxY = Math.max(36, b.height - ph - 8);
    const saved = loadSavedExtDrawerPos();
    let px;
    let py;
    if (saved) {
      px = Math.max(8, Math.min(maxX, saved.x));
      py = Math.max(36, Math.min(maxY, saved.y));
    } else if (!ctx.getMuseConfig?.().configured) {
      px = Math.max(8, b.width - pw - 12);
      py = Math.max(36, Math.min(maxY, defaultPy));
    } else {
      const orb = state.hooks.getExtAvatarBounds?.(b);
      const gap = 10;
      const leftX = orb.x - pw - gap;
      const rightX = orb.x + orb.width + gap;
      const preferLeft = (orb.x + orb.width / 2) >= b.width / 2;
      if (preferLeft && leftX >= 8) {
        px = leftX;
        py = Math.max(36, Math.min(maxY, orb.y));
      } else if (!preferLeft && rightX <= maxX) {
        px = rightX;
        py = Math.max(36, Math.min(maxY, orb.y));
      } else if (leftX >= 8) {
        px = leftX;
        py = Math.max(36, Math.min(maxY, orb.y));
      } else if (rightX <= maxX) {
        px = rightX;
        py = Math.max(36, Math.min(maxY, orb.y));
      } else {
        px = Math.max(8, Math.min(maxX, orb.x));
        const belowY = orb.y + orb.height + gap;
        const aboveY = orb.y - ph - gap;
        if (belowY <= maxY) py = belowY;
        else if (aboveY >= 36) py = aboveY;
        else py = Math.max(36, Math.min(maxY, orb.y));
      }
    }
    return { x: px, y: py, width: pw, height: ph };
  }
  function positionExtDrawer() {
    if ((!state.extPopupView && !(state.extShellGuideMode && state.extShellView)) || !ctx.win || ctx.win.isDestroyed()) return;
    const b = ctx.win.getContentBounds();
    const rect = getExtDrawerBounds(b);
    if (state.extPopupPrewarmed) {
      // Keep prewarmed Muse off-screen (clipped outside window) with full logical size
      // so Chromium renders BeginMainFrame/rAF inside the cross-origin muse.ai iframe.
      try {
        state.extPopupView.setBounds({
          x: -20000,
          y: -20000,
          width: Math.max(200, rect.width - 2),
          height: Math.max(200, rect.height - state.MUSE_SHELL_HEADER_H - 1),
        });
      } catch {}
      return;
    }
    if (state.extDrawerPos) state.extDrawerPos = { x: rect.x, y: rect.y };
    layoutMuseViews(rect.x, rect.y, rect.width, rect.height);
  }
  function minimizeExtPopupView() {
    stopExtDrawerDrag();
    if (!state.extPopupView) return { ok: false, minimized: false };
    const viewRef = state.extPopupView;
    const isMuseActive = Boolean(ctx.extPopupMeta?.isMuse);
    const wasMinimized = state.extPopupMinimized;
    const b = ctx.win && !ctx.win.isDestroyed() ? ctx.win.getContentBounds() : null;
    let fromRect = null;
    if (b && !wasMinimized) {
      try {
        const live = getExtShellLogicalBounds();
        if (live && live.width > 120 && live.height > 120) fromRect = live;
      } catch {}
      if (!fromRect) fromRect = getExtDrawerBounds(b);
      saveExtDrawerPos({ x: fromRect.x, y: fromRect.y });
    }
    const toRect = b ? state.hooks.getExtAvatarBounds?.(b) : null;
    const focusUnderlying = () => {
      try {
        if (typeof ctx.restoreUserFocusTarget === 'function') {
          ctx.restoreUserFocusTarget(null, viewRef?.webContents);
          return;
        }
        const ft = ctx.focusedId ? ctx.wins.get(ctx.focusedId) : null;
        const fwc = ft?.view?.webContents;
        if (fwc && !fwc.isDestroyed()) fwc.focus();
        else if (ctx.win && !ctx.win.isDestroyed()) ctx.win.webContents.focus();
      } catch {}
    };
    state.extPopupMinimized = true;
    state.extPopupPinned = true;
    if (ctx.extPopupMeta) ctx.extPopupMeta.pinned = true;
    if (!isMuseActive) {
      state.extOrbName = String(ctx.extPopupMeta?.name || '侧边栏').trim() || '侧边栏';
      state.extOrbActivity = '';
    }
    const av = state.hooks.ensureExtAvatarView?.();
    if (av) {
      const prepAv = () => {
        state.hooks.updateExtAvatarImage?.();
        if (!isMuseActive) state.hooks.pushMuseOrbStatus?.();
        state.hooks.positionExtAvatar?.();
        try { ctx.win.contentView.addChildView(av); } catch {}
      };
      if (ctx.preserveFocusAcrossOverlayOp) ctx.preserveFocusAcrossOverlayOp(prepAv, av.webContents);
      else prepAv();
    }
    const commitMinimize = () => {
      if (!state.extPopupMinimized || state.extPopupView !== viewRef) return;
      try { viewRef.setVisible(false); } catch {}
      try { state.extShellView?.setVisible(false); } catch {}
      if (av && !av.webContents.isDestroyed()) {
        const showAv = () => {
          state.hooks.positionExtAvatar?.();
          try { ctx.win.contentView.addChildView(av); } catch {}
          try { av.setVisible(true); } catch {}
        };
        if (ctx.preserveFocusAcrossOverlayOp) ctx.preserveFocusAcrossOverlayOp(showAv, av.webContents);
        else showAv();
      }
      focusUnderlying();
    };
    const avatarRace = (!wasMinimized && isMuseActive)
      ? Promise.race([state.hooks.captureMuseAvatar?.(viewRef, { allowPageCrop: true }).catch(() => ''), new Promise(r => setTimeout(() => r(''), 220))])
      : Promise.resolve('');
    if (!wasMinimized && fromRect && toRect && state.extMorphReady) {
      Promise.all([state.hooks.captureMuseSnapshotQuick?.(viewRef, 45), avatarRace]).then(([snap]) => {
        if (!state.extPopupMinimized || state.extPopupView !== viewRef) return;
        try { viewRef.setVisible(false); } catch {}
        try { state.extShellView?.setVisible(false); } catch {}
        try { av?.setVisible(false); } catch {}
        state.hooks.runMuseMorph?.({ dir: 'close', from: fromRect, to: toRect, snapshotSrc: snap, onCommit: commitMinimize });
      }).catch(() => {
        try { viewRef.setVisible(false); } catch {}
        try { state.extShellView?.setVisible(false); } catch {}
        commitMinimize();
      });
    } else if (!wasMinimized && isMuseActive && !state.extAvatarUrl) {
      avatarRace.finally(() => {
        if (!state.extPopupMinimized || state.extPopupView !== viewRef) return;
        try { viewRef.setVisible(false); } catch {}
        try { state.extShellView?.setVisible(false); } catch {}
        commitMinimize();
      });
    } else {
      try { viewRef.setVisible(false); } catch {}
      try { state.extShellView?.setVisible(false); } catch {}
      commitMinimize();
    }
    if (isMuseActive) {
      if (!wasMinimized) state.hooks.beginMuseMinimizeTracking?.({ prewarm: false });
      state.hooks.startMuseOrbPoll?.(viewRef);
      if (wasMinimized) state.hooks.captureMuseAvatar?.(viewRef).catch(() => {});
    }
    return { ok: true, open: false, pinned: true, minimized: true };
  }
  function dismissExtPopupView() {
    if (state.extShellGuideMode) { closeExtPopupView(); return; }
    if (!state.extPopupView || state.extPopupMinimized) return;
    if (state.extPopupPinned) {
      if (ctx.getMuseConfig?.().minimizeOnBlankClick === false) return;
      minimizeExtPopupView();
    } else {
      closeExtPopupView({ animate: true });
    }
  }
  function toggleExtDrawer(opts = {}) {
    if (state.extShellGuideMode && !opts.forceOpen && !opts.extId && !opts.url) {
      closeExtPopupView();
      return { ok: true, open: false, guide: false };
    }
    if (opts.extId && !opts.url) {
      return openExtSidePanel(opts.extId, opts);
    }
    const mCfg = ctx.getMuseConfig?.() || {};
    const enabledAssistants = Array.isArray(mCfg.assistants) ? mCfg.assistants.filter(a => a && a.enabled !== false && a.extensionId) : [];
    const primaryAsstId = enabledAssistants[0]?.extensionId || mCfg.extensionId || '';
    const museDisabled = !opts.url && !opts.allowWhenDisabled && mCfg.enabled === false;
    let ext = opts.url ? { id: opts.extId || 'drawer', url: opts.url, name: opts.name || '侧边栏', isMuse: isMuseExtIdOrUrl(opts.extId, opts.url) } : null;
    if (!ext) {
      if (museDisabled && (mCfg.configured || enabledAssistants.length > 0) && primaryAsstId) {
        return { ok: false, disabled: true, error: 'AI 插件助理已在设置中关闭' };
      }
      const allSp = listSidePanelExtensions().filter(x => !museDisabled || !x.isMuse);
      const configuredSp = primaryAsstId ? allSp.find(x => x.id === primaryAsstId) : null;
      const picked = configuredSp || (state.lastSidePanelExtId && allSp.find(x => x.id === state.lastSidePanelExtId)) || allSp[0] || null;
      if (picked) {
        if (!picked.isMuse) {
          return openExtSidePanel(picked.id, opts);
        }
        ext = picked;
      } else {
        if (museDisabled && findMuseExtension()) {
          return { ok: false, disabled: true, error: 'AI 插件助理已在设置中关闭' };
        }
        return openEmptySidePanelGuide();
      }
    }
    if (!ext.isMuse) {
      return openExtSidePanel(ext.id, { ...opts, url: ext.url, name: ext.name });
    }
    const useCmdChannel = !opts.winId;
    if (useCmdChannel) state.hooks.ensureCmdChannelView?.();
    if (state.extPopupView && (!ctx.extPopupMeta || ctx.extPopupMeta.extId === ext.id)) {
      if (state.extPopupMinimized || state.extPopupPrewarmed || opts.forceOpen) {
        const wasHidden = state.extPopupMinimized || state.extPopupPrewarmed;
        const b = ctx.win && !ctx.win.isDestroyed() ? ctx.win.getContentBounds() : null;
        let fromRect = null;
        if (b && wasHidden) {
          try {
            const liveAv = state.extAvatarView && !state.extAvatarView.webContents.isDestroyed() ? state.extAvatarView.getBounds() : null;
            if (liveAv && liveAv.width > 40 && liveAv.height > 24) fromRect = liveAv;
          } catch {}
          if (!fromRect) fromRect = state.hooks.getExtAvatarBounds?.(b);
        }
        state.extPopupPrewarmed = false;
        state.extPopupMinimized = false;
        state.extPopupPinned = true;
        if (ctx.extPopupMeta) ctx.extPopupMeta.pinned = true;
        syncExtShellHeader(ext.name || 'Muse', ext.id);
        state.hooks.stopMuseOrbPoll?.();
        state.hooks.clearMuseUnread?.();
        try { state.extAvatarView?.setVisible(false); } catch {}
        const toRect = b ? getExtDrawerBounds(b) : null;
        positionExtDrawer();
        // Keep Gateway locked as active extension tab for Muse; only fall back to underlying web page when not using Gateway
        const cwcRestore = useCmdChannel ? ctx.cmdChannelView?.webContents : null;
        if (useCmdChannel && ctx.chromeExts && cwcRestore && !cwcRestore.isDestroyed()) {
          try { ctx.chromeExts.selectTab(cwcRestore); } catch {}
        } else {
          const ft = ctx.focusedId ? ctx.wins.get(ctx.focusedId) : null;
          const fwc = ft?.view?.webContents;
          if (ctx.chromeExts && fwc && !fwc.isDestroyed() && !ft.incognito && !ft.aiManaged) {
            try { ctx.chromeExts.selectTab(fwc); } catch {}
          }
        }
        const viewRef = state.extPopupView;
        if (useCmdChannel && viewRef && !viewRef.webContents.isDestroyed()) {
          try { viewRef._ensureAttached?.(); } catch {}
        }
        const commitOpen = () => {
          if (state.extPopupMinimized || state.extPopupView !== viewRef) return;
          if (state.extShellView && !state.extShellView.webContents.isDestroyed()) {
            state.extShellView.setVisible(true);
            try { ctx.win.contentView.addChildView(state.extShellView); } catch {}
          }
          if (state.extPopupView && !state.extPopupView.webContents.isDestroyed()) {
            if (!useCmdChannel || state.extPopupContentReady) {
              state.extPopupView.setVisible(true);
              try { ctx.win.contentView.addChildView(state.extPopupView); } catch {}
              try { state.extPopupView.webContents.focus(); } catch {}
            }
            try { if (useCmdChannel) state.extPopupView._ensureAttached?.(); } catch {}
          }
        };
        if (wasHidden && fromRect && toRect && state.extMorphReady) {
          state.hooks.runMuseMorph?.({ dir: 'open', from: fromRect, to: toRect, snapshotSrc: state.extLastSnapshotUrl, onCommit: commitOpen });
        } else {
          commitOpen();
        }
        return { ok: true, open: true, pinned: true, minimized: false };
      }
      return minimizeExtPopupView();
    }
    const ok = openExtPopupView({
      winId: opts.winId || null,
      extId: ext.id,
      url: ext.url,
      pinned: true,
      useCmdChannel,
      isSidePanel: true,
      name: ext.name || 'Muse',
    });
    return { ok, open: ok, pinned: ok, minimized: false };
  }
  function finalizeCloseExtPopupView() {
    if (popupCloseTimer) { clearTimeout(popupCloseTimer); popupCloseTimer = null; }
    popupCloseToken++;
    stopExtDrawerDrag();
    state.hooks.stopExtAvatarDrag?.(false);
    state.hooks.stopMuseOrbPoll?.();
    state.hooks.clearMuseUnread?.();
    state.hooks.cancelExtMorph?.();
    state.extShellGuideMode = false;
    state.activeSidePanelMeta = null;
    state.extPopupPinned = false;
    state.extPopupMinimized = false;
    state.extPopupPrewarmed = false;
    const hadMeta = Boolean(ctx.extPopupMeta);
    ctx.extPopupMeta = null;
    if (hadMeta) {
      try { ctx.sendMain?.('ext-popup-state', { open: false, winId: null, pinned: false }); } catch {}
    }
    if (state.extPopupView) {
      try { if (ctx.win && !ctx.win.isDestroyed()) ctx.win.contentView.removeChildView(state.extPopupView); } catch {}
      try { state.extPopupView.webContents.destroy(); } catch {}
      state.extPopupView = null;
      ctx.extPopupView = null;
    }
    if (state.extPopupFrameView) {
      try { if (ctx.win && !ctx.win.isDestroyed()) ctx.win.contentView.removeChildView(state.extPopupFrameView); } catch {}
      try { state.extPopupFrameView.webContents.destroy(); } catch {}
      state.extPopupFrameView = null;
    }
    if (state.extShellView) {
      try { if (ctx.win && !ctx.win.isDestroyed()) ctx.win.contentView.removeChildView(state.extShellView); } catch {}
      try { state.extShellView.webContents.destroy(); } catch {}
      state.extShellView = null;
    }
    if (state.extAvatarView) {
      try { if (ctx.win && !ctx.win.isDestroyed()) ctx.win.contentView.removeChildView(state.extAvatarView); } catch {}
      try { state.extAvatarView.webContents.destroy(); } catch {}
      state.extAvatarView = null;
    }
  }
  function closeExtPopupView(opts = {}) {
    if (opts && opts.animate && !state.extPopupPinned && state.extPopupFrameView && !state.extPopupFrameView.webContents.isDestroyed()) {
      if (popupCloseTimer) { clearTimeout(popupCloseTimer); popupCloseTimer = null; }
      const token = ++popupCloseToken;
      if (state.extPopupView && !state.extPopupView.webContents.isDestroyed()) {
        try { state.extPopupView.setVisible(false); } catch {}
      }
      state.extPopupFrameView.webContents.executeJavaScript('window.__animatePopupClose?.()').catch(() => {});
      popupCloseTimer = setTimeout(() => {
        if (token === popupCloseToken) finalizeCloseExtPopupView();
      }, 150);
      return;
    }
    finalizeCloseExtPopupView();
  }
  function openExtPopupView({ winId, extId, url, anchor, pinned, useCmdChannel, prewarm, isSidePanel, name }) {
    if (!ctx.win || ctx.win.isDestroyed() || (!url && !extId)) return false;
    const isMuse = isMuseExtIdOrUrl(extId, url);
    const museHostShellAllowed = isMuse && (Boolean(pinned) || Boolean(useCmdChannel) || isSidePanelExtEnabled(extId, true));
    const useHostShell = Boolean(isSidePanel) || museHostShellAllowed;
    const isMuseShell = isMuse && useHostShell;
    const bindCmdChannel = isMuseShell && (useCmdChannel || !winId);
    const earlyTargetHit = (!useHostShell && !bindCmdChannel) ? resolveNormalPopupTarget(winId) : null;
    const earlyWc = earlyTargetHit?.entry?.view?.webContents;
    const earlyTabId = earlyWc && !earlyWc.isDestroyed() ? earlyWc.id : -1;
    let effectiveUrl = String(url || '').trim();
    if (!useHostShell && extId) {
      const baApi = ctx.chromeExts?.api?.browserAction;
      const act = baApi?.actionMap?.get?.(extId);
      let hasDynamicPopup = false;
      let dynamicVal;
      if (act) {
        if (earlyTabId >= 0 && act.tabs && act.tabs[earlyTabId] && Object.prototype.hasOwnProperty.call(act.tabs[earlyTabId], 'popup')) {
          hasDynamicPopup = true;
          dynamicVal = act.tabs[earlyTabId].popup;
        } else if (Object.prototype.hasOwnProperty.call(act, 'popup')) {
          hasDynamicPopup = true;
          dynamicVal = act.popup;
        }
      }
      if (hasDynamicPopup) {
        if (!dynamicVal) {
          const extObj = resolveExtById(extId);
          const extManifest = extObj?.manifest || null;
          const hasManifestPopup = Boolean(extManifest?.action?.default_popup || extManifest?.browser_action?.default_popup || extManifest?.page_action?.default_popup);
          const spPath = String(extManifest?.side_panel?.default_path || '').replace(/^\/+/, '');
          const isSidePanelFallback = !hasManifestPopup && Boolean(spPath) && effectiveUrl.endsWith('/' + spPath);
          if (!isSidePanelFallback) {
            effectiveUrl = '';
          }
        } else if (typeof baApi?.getPopupUrl === 'function') {
          effectiveUrl = baApi.getPopupUrl(extId, earlyTabId) || '';
        }
      }
    }
    if (!useHostShell && !effectiveUrl) {
      if (earlyWc && !earlyWc.isDestroyed()) {
        syncChromeExtsActiveTab(earlyWc, earlyTargetHit?.entry || null, false);
      }
      closeUnpinnedExtPopup();
      const router = ctx.chromeExts?.ctx?.router;
      if (router && typeof router.sendEvent === 'function' && extId) {
        let tabDetails = null;
        if (earlyWc && !earlyWc.isDestroyed()) {
          tabDetails = ctx.chromeExts?.api?.tabs?.createTabDetails?.(earlyWc)
            || ctx.chromeExts?.ctx?.store?.tabDetailsCache?.get?.(earlyWc.id)
            || {
              id: earlyWc.id,
              url: earlyWc.getURL?.() || earlyTargetHit?.entry?.url || '',
              title: earlyWc.getTitle?.() || earlyTargetHit?.entry?.title || '',
              active: true,
              windowId: ctx.win.id || 1,
            };
        }
        try {
          router.sendEvent(extId, 'browserAction.onClicked', tabDetails);
        } catch {}
        return { ok: true, dispatchedAction: true, tabId: earlyTabId };
      }
      return false;
    }
    if (ctx.extPopupMeta && ctx.extPopupMeta.extId === extId && !pinned && ctx.extPopupMeta.winId === winId) {
      closeExtPopupView();
      return true;
    }
    if (pinned && state.extPopupView && ctx.extPopupMeta?.extId === extId) {
      state.extPopupPrewarmed = false;
      state.extPopupPinned = true;
      state.extPopupMinimized = false;
      if (ctx.extPopupMeta) ctx.extPopupMeta.pinned = true;
      if (ctx.extPopupMeta?.isMuse || ctx.extPopupMeta?.isSidePanel) {
        syncExtShellHeader(name || ctx.extPopupMeta?.name || '侧边栏', extId);
      }
      state.hooks.stopMuseOrbPoll?.();
      state.hooks.clearMuseUnread?.();
      try { state.extAvatarView?.setVisible(false); } catch {}
      positionExtDrawer();
      if (ctx.extPopupMeta?.useCmdChannel) {
        const cwcRestore = state.hooks.ensureCmdChannelView?.()?.webContents;
        if (ctx.chromeExts && cwcRestore && !cwcRestore.isDestroyed()) {
          try { ctx.chromeExts.selectTab(cwcRestore); } catch {}
        }
      }
      if (state.extShellView) {
        state.extShellView.setVisible(true);
        try { ctx.win.contentView.addChildView(state.extShellView); } catch {}
      }
      state.extPopupView.setVisible(true);
      try { ctx.win.contentView.addChildView(state.extPopupView); } catch {}
      try { if (ctx.extPopupMeta?.useCmdChannel) state.extPopupView._ensureAttached?.(); } catch {}
      return true;
    }
    closeExtPopupView();
    const matchedExt = resolveExtById(extId);
    const extDisplayTitle = matchedExt ? resolveExtDisplayName(matchedExt) : '';
    const resolvedName = String(name || extDisplayTitle || (isMuse ? 'Muse' : (useHostShell ? '扩展侧边栏' : '扩展'))).trim() || '扩展';
    if (useHostShell) state.extDrawerCompact = ctx.getMuseConfig?.().defaultSize !== 'standard';
    const cmdView = bindCmdChannel ? state.hooks.ensureCmdChannelView?.() : null;
    const targetHit = bindCmdChannel ? null : (earlyTargetHit || resolveNormalPopupTarget(winId));
    const t = targetHit?.entry || null;
    const resolvedWinId = targetHit?.winId ?? winId ?? null;
    const wc = bindCmdChannel ? cmdView?.webContents : t?.view?.webContents;
    const tabId = wc && !wc.isDestroyed() ? wc.id : -1;
    if (wc && !wc.isDestroyed()) {
      syncChromeExtsActiveTab(wc, t, bindCmdChannel);
    }
    let targetUrl = String(effectiveUrl || url || '');
    if (tabId >= 0 || isMuse) {
      try {
        const u = new URL(targetUrl);
        if (tabId >= 0 && !u.searchParams.has('tabId')) u.searchParams.set('tabId', String(tabId));
        if (isMuse && !u.searchParams.has('panvoBootAt')) u.searchParams.set('panvoBootAt', String(getLocalCmdBootAt()));
        targetUrl = u.toString();
      } catch {}
    }
    // Session preloads (electron-chrome-extensions + mv3-compat-preload) already inject into every
    // chrome-extension:// frame in deterministic order; passing webPreferences.preload here too would
    // re-run electron-chrome-extensions AFTER mv3-compat-preload and overwrite our compat wrappers.
    const view = new WebContentsView({
      webPreferences: { partition: ctx.PARTITION, contextIsolation: true, nodeIntegration: false, sandbox: true, zoomMode: 'isolated' },
    });
    try { view.webContents?.setZoomMode?.('isolated'); } catch {}
    if (useHostShell) {
      ensureExtShellView();
      syncExtShellHeader(resolvedName, extId);
    } else {
      ensureExtPopupFrameView(resolvedName);
    }
    state.extPopupView = view;
    ctx.extPopupView = view;
    state.extPopupPinned = Boolean(pinned);
    state.extPopupPrewarmed = Boolean(prewarm);
    state.extPopupMinimized = Boolean(prewarm);
    state.extPopupContentReady = false;
    ctx.extPopupMeta = {
      extId,
      winId: resolvedWinId,
      anchor,
      pinned: state.extPopupPinned,
      useCmdChannel: bindCmdChannel,
      isMuse: isMuseShell,
      isSidePanel: Boolean(isSidePanel),
      name: resolvedName,
    };
    if (!state.extPopupPinned && !useHostShell) {
      try { ctx.sendMain?.('ext-popup-state', { open: true, winId: resolvedWinId, pinned: false }); } catch {}
    }
    state.activeSidePanelMeta = useHostShell ? { extId, name: resolvedName, isMuse: isMuseShell, url: targetUrl } : null;
    view.setBorderRadius(14);
    try { view.setBackgroundColor(useHostShell ? '#00000000' : (nativeTheme.shouldUseDarkColors ? '#1e2028' : '#ffffff')); } catch {}
    const cb = ctx.win.getContentBounds();
    const initW = useHostShell ? (state.extDrawerCompact ? 328 : 390) : UNIFIED_POPUP_W;
    const initH = useHostShell ? (state.extDrawerCompact ? 480 : 580) : UNIFIED_POPUP_H;
    const ax = anchor && typeof anchor.x === 'number' ? anchor.x + (anchor.width || 28) : (cb.width - 12);
    const ay = anchor && typeof anchor.y === 'number' ? anchor.y + (anchor.height || 28) + 6 : 44;
    let curX = -1, curY = -1, curW = 0, curH = 0, shown = false;
    let currentZoom = -1;
    let contentScale = 1;
    let targetContentH = UNIFIED_POPUP_H;
    let contentMeasured = false;
    let liveFollowBounds = null;
    const getTargetWinBounds = () => {
      if (liveFollowBounds && Number(liveFollowBounds.width) >= 160 && Number(liveFollowBounds.height) >= 120) {
        return liveFollowBounds;
      }
      const live = resolveNormalPopupTargetTab(ctx.extPopupMeta?.winId ?? resolvedWinId) || t;
      const tb = live?.bounds;
      if (tb && Number(tb.width) >= 160 && Number(tb.height) >= 120) return tb;
      return null;
    };
    const place = (w, h, force = false, fromFollow = false) => {
      if (state.extPopupView !== view || !ctx.win || ctx.win.isDestroyed()) return;
      if (state.extPopupPinned) { positionExtDrawer(); return; }
      const b = ctx.win.getContentBounds();
      let pw, ph, px, py;
      if (useHostShell) {
        pw = Math.max(300, Math.min(state.extDrawerCompact ? 332 : 430, Math.round(w || initW), b.width - 20));
        const maxH = Math.min(state.extDrawerCompact ? 490 : 640, Math.round(b.height * (state.extDrawerCompact ? 0.58 : 0.80)), b.height - ay - 16);
        ph = Math.max(380, Math.min(maxH, Math.round(h || initH)));
        if (!force && curW && Math.abs(pw - curW) <= 8 && Math.abs(ph - curH) <= 8) return;
        curW = pw; curH = ph;
        px = Math.max(8, b.width - pw - 8);
        py = Math.max(40, Math.min(b.height - ph - 12, Math.round(ay)));
        layoutMuseViews(px, py, pw, ph);
        return;
      }
      // Unified Panvo popup window (fixed width UNIFIED_POPUP_W, height matched within [300, UNIFIED_POPUP_H]),
      // with isolated zoom scaling content to fill width cleanly and shrinking proportionally if host window is small.
      const tb = getTargetWinBounds();
      const headerH = POPUP_HEADER_H;
      const reqH = Math.max(280, Math.min(UNIFIED_POPUP_H, Math.round(targetContentH || UNIFIED_POPUP_H)));
      const availW = tb
        ? Math.min(UNIFIED_POPUP_W, Math.max(200, Math.round(tb.width - 16)), Math.max(200, b.width - 16))
        : Math.min(UNIFIED_POPUP_W, Math.max(220, b.width - 20));
      const availTotalH = tb
        ? Math.min(reqH + headerH, Math.max(160, Math.round(tb.height - 16)), Math.max(160, b.height - 48))
        : Math.min(reqH + headerH, Math.max(200, b.height - ay - 16));
      const availContentH = Math.max(120, availTotalH - headerH);
      const fitScale = Math.max(0.62, Math.min(1, availW / UNIFIED_POPUP_W, availContentH / reqH));
      pw = Math.max(Math.min(200, availW), Math.min(availW, Math.round(UNIFIED_POPUP_W * fitScale)));
      ph = Math.max(Math.min(120, availContentH), Math.min(availContentH, Math.round(reqH * fitScale)));
      const totalH = ph + headerH;
      if (tb) {
        const winLeft = Math.max(8, Math.round(tb.x + 8));
        const winRightMax = Math.min(b.width - pw - 8, Math.round(tb.x + tb.width - pw - 8));
        px = winRightMax >= winLeft
          ? winRightMax
          : Math.max(8, Math.min(b.width - pw - 8, winLeft));
        const winTop = Math.max(36, Math.round(tb.y + 6));
        const winBottomMax = Math.min(b.height - totalH - 8, Math.round(tb.y + tb.height - totalH - 8));
        py = winBottomMax >= winTop
          ? winTop
          : Math.max(36, Math.min(b.height - totalH - 8, winBottomMax));
      } else {
        px = Math.max(12, Math.min(b.width - pw - 12, Math.round(ax - pw)));
        py = Math.max(40, Math.min(b.height - totalH - 12, Math.round(ay)));
      }
      const effectiveZoom = Math.max(0.55, Math.min(1.32, Number((contentScale * fitScale).toFixed(3))));
      const zoomChanged = Math.abs(effectiveZoom - currentZoom) >= 0.01;
      const sizeUnchanged = curW === pw && curH === ph;
      if (!force && !zoomChanged && curW && curX === px && curY === py && sizeUnchanged) return;
      curX = px; curY = py; curW = pw; curH = ph;
      if (zoomChanged && !view.webContents.isDestroyed()) {
        currentZoom = effectiveZoom;
        try { view.webContents.setZoomFactor(effectiveZoom); } catch {}
      }
      if (state.extPopupFrameView && !state.extPopupFrameView.webContents.isDestroyed()) {
        state.extPopupFrameView.setBounds({
          x: px - 1 - POPUP_FRAME_PAD_X,
          y: py - 1 - POPUP_FRAME_PAD_TOP,
          width: pw + 2 + POPUP_FRAME_PAD_X * 2,
          height: totalH + 2 + POPUP_FRAME_PAD_TOP + POPUP_FRAME_PAD_BOTTOM,
        });
      }
      view.setBounds({ x: px, y: py + headerH, width: pw, height: ph });
    };
    if (!useHostShell) {
      view._repositionNormalPopup = () => place(UNIFIED_POPUP_W, UNIFIED_POPUP_H, true, true);
      view._followNormalPopupBounds = (rect) => {
        if (rect && Number(rect.width) >= 160 && Number(rect.height) >= 120) {
          liveFollowBounds = {
            x: Math.round(Number(rect.x) || 0),
            y: Math.round(Number(rect.y) || 0),
            width: Math.round(Number(rect.width) || 0),
            height: Math.round(Number(rect.height) || 0),
          };
          place(UNIFIED_POPUP_W, UNIFIED_POPUP_H, false, true);
        }
      };
    }
    const reveal = () => {
      if (state.extPopupPrewarmed || state.extPopupMinimized || shown || state.extPopupView !== view || !ctx.win || ctx.win.isDestroyed()) return;
      if (!curW) place(initW, initH, true);
      shown = true;
      if (!bindCmdChannel && wc && !wc.isDestroyed()) {
        syncChromeExtsActiveTab(wc, t, false);
      }
      try { state.extAvatarView?.setVisible(false); } catch {}
      if (useHostShell && state.extShellView && !state.extShellView.webContents.isDestroyed()) {
        setMuseShellState('ready');
        state.extShellView.setVisible(true);
        try { ctx.win.contentView.addChildView(state.extShellView); } catch {}
      } else if (!useHostShell && state.extPopupFrameView && !state.extPopupFrameView.webContents.isDestroyed()) {
        state.extPopupFrameView.setVisible(true);
        try { ctx.win.contentView.addChildView(state.extPopupFrameView); } catch {}
        state.extPopupFrameView.webContents.executeJavaScript('window.__animatePopupOpen?.()').catch(() => {});
      }
      view.setVisible(true);
      try { ctx.win.contentView.addChildView(view); } catch {}
      try { view.webContents.focus(); } catch {}
    };
    const pwc = view.webContents;
    pwc.on('focus', () => {
      if (state.extPopupMinimized || state.extPopupPrewarmed) {
        ctx.bounceFocusFromNonFocusableWc?.(pwc);
      }
    });
    if (isMuse) { try { pwc.setBackgroundThrottling(false); } catch {} }
    if (useHostShell && state.extShellView && !state.extShellView.webContents.isDestroyed()) {
      state.extShellView.setVisible(false);
    }
    const mountInitialView = () => {
      ctx.win.contentView.addChildView(view);
      place(initW, initH, true);
      if (isMuse && prewarm) {
        // Off-screen visible prewarm keeps Chromium's compositor active for the cross-origin muse.ai iframe
        // so panel.ready and Gateway attachment complete in the background before the user opens Muse.
        view.setVisible(true);
      } else {
        view.setVisible(false);
      }
    };
    if (prewarm && ctx.preserveFocusAcrossOverlayOp) ctx.preserveFocusAcrossOverlayOp(mountInitialView, pwc);
    else mountInitialView();
    const museOrbAllowed = typeof ctx.isMuseAssistantEnabled === 'function'
      ? ctx.isMuseAssistantEnabled(ctx.getMuseConfig?.(), extId)
      : Boolean(ctx.getMuseConfig?.().configured);
    if (isMuse && prewarm && museOrbAllowed) {
      const av = state.hooks.ensureExtAvatarView?.();
      if (av) {
        const mountAv = () => {
          state.hooks.updateExtAvatarImage?.();
          state.hooks.positionExtAvatar?.();
          try { ctx.win.contentView.addChildView(av); } catch {}
          try { av.setVisible(true); } catch {}
        };
        if (ctx.preserveFocusAcrossOverlayOp) ctx.preserveFocusAcrossOverlayOp(mountAv, av.webContents);
        else mountAv();
      }
      state.hooks.beginMuseMinimizeTracking?.({ prewarm: true });
      state.hooks.startMuseOrbPoll?.(view);
      // Pre-create hidden museAlertView during startup prewarm so its first WebContentsView
      // creation never happens lazily while the user is typing in another tab.
      try { ctx.ensureMuseAlertView?.(); } catch {}
    }
    const isMuseFrameUrl = u => /^https?:\/\/([^/]+\.)?(muse\.ai|museai\.com)(\/|$)/i.test(String(u || ''));
    const isCmdChannelReadyUrl = u => isLocalCmdUrl(u) || isLocalCmdLoopbackUrl(u);
    const ensureCmdChannelReady = () => {
      if (!isMuse || !bindCmdChannel) return -1;
      const cv = state.hooks.ensureCmdChannelView?.();
      const cwc = cv?.webContents;
      if (!cwc || cwc.isDestroyed()) return -1;
      if (ctx.chromeExts && ctx.win && !ctx.win.isDestroyed()) {
        try {
          if (ctx.chromeExts.ctx?.store) {
            ctx.chromeExts.ctx.store.addWindow(ctx.win);
            ctx.chromeExts.ctx.store.lastFocusedWindowId = ctx.win.id;
            ctx.chromeExts.ctx.store.windowDetailsCache?.delete?.(ctx.win.id);
          }
          if (!ctx.chromeExts.ctx?.store?.getTabById?.(cwc.id)) ctx.chromeExts.addTab(cwc, ctx.win);
          ctx.chromeExts.selectTab(cwc);
          ctx.chromeExts.api?.tabs?.createTabDetails?.(cwc);
        } catch {}
      }
      const curUrl = cwc.getURL() || '';
      const loadStalled = cwc.isLoading() && !isCmdChannelReadyUrl(curUrl) && cwc._cmdLoadStartedAt && (Date.now() - cwc._cmdLoadStartedAt > 1800);
      if (loadStalled) {
        try { cwc.stop(); } catch {}
      }
      if ((!cwc.isLoading() || loadStalled) && !isCmdChannelReadyUrl(curUrl)) {
        startLocalCmdServer(ctx).then(() => {
          if (cwc.isDestroyed()) return;
          const nowUrl = cwc.getURL() || '';
          if (isCmdChannelReadyUrl(nowUrl)) return;
          const directHome = getLocalCmdRedirectUrl('https' + '://' + CMD_HOST + '/') || ('https' + '://' + CMD_HOST + '/');
          cwc._cmdLoadStartedAt = Date.now();
          cwc.loadURL(directHome).catch(() => {});
        }).catch(() => {});
      }
      return cwc.id;
    };
    const isMusePanelReady = async () => {
      if (state.extPopupView !== view || pwc.isDestroyed()) return false;
      return pwc.executeJavaScript(`document.querySelector('.panel-chat')?.getAttribute('data-ready') === 'true'`).catch(() => false);
    };
    const getMuseBridgeState = async () => {
      if (state.extPopupView !== view || pwc.isDestroyed()) return null;
      return pwc.executeJavaScript(`(async () => {
        try {
          if (!chrome?.storage?.session?.get) return null;
          const res = await chrome.storage.session.get('muse.status');
          const st = res && res['muse.status'];
          if (!st) return null;
          return {
            browserCore: st.browserCore?.state || null,
            conn: st.connection?.state || null,
            connError: st.connection?.lastError || null,
            welcomed: Boolean(st.node?.welcomed),
            registered: Boolean(st.node?.registered),
            nodeError: st.node?.lastError || null,
            connGen: st.node?.connectionGeneration ?? null,
            activeTasks: Number(st.node?.activeTasks) || 0,
            workingTabs: Number(st.node?.workingTabs) || 0,
            tabTasks: st.node?.tabTasks || {},
          };
        } catch { return null; }
      })()`).catch(() => null);
    };
    // Require a live registered cloud bridge (conn==='connected' && welcomed && registered)
    // before minting a tab.grant; attaching before registration produces an unreachable chip
    // where Muse reports the tab is attached in UI but cannot be controlled from the cloud VM.
    const isMuseBridgeReadyForGrant = (bs) => Boolean(
      bs
      && bs.welcomed
      && bs.registered
      && bs.conn === 'connected'
    );
    const settlePrewarmVisibilityAfterAttach = () => {
      if (!isMuse || !state.extPopupPrewarmed || !state.extPopupMinimized || state.extPopupView !== view) return;
      setTimeout(() => {
        if (state.extPopupView === view && state.extPopupPrewarmed && state.extPopupMinimized) {
          try { view.setVisible(false); } catch {}
        }
      }, 400);
    };
    const museBootAt = Date.now();
    let everAttached = false;
    let boundInThisSession = false;
    let coldStartStaleDismissed = false;
    let lastStaleDismissAt = 0;
    let composerWaitStartAt = 0;
    let intentInFlight = false;
    let lastIntentFiredAt = 0;
    let nextIntentAllowedAt = 0;
    let lastIntentTabId = -1;
    let intentAttemptsOnSameTab = 0;
    let lastCmdRotateAt = 0;
    let staleDismissInFlight = false;
    let lastBridgeWakeAt = 0;
    let bridgeRecoverCount = 0;
    let settingUpSince = 0;
    let wasRegistered = false;
    let lastIntentBlockSig = '';
    let lastWatchErrAt = 0;
    const logIntentBlocked = (reason, extra = {}) => {
      const sig = `${reason}|${extra.liveTabId ?? ''}|${extra.cwcUrl || ''}`;
      if (sig === lastIntentBlockSig) return;
      lastIntentBlockSig = sig;
      logger.info('muse-gw', 'intentBlocked', { reason, elapsedMs: Date.now() - museBootAt, ...extra });
    };
    const recoverMuseBridgeIfNeeded = async (bs) => {
      if (!bs || bs.registered) {
        settingUpSince = 0;
        return;
      }
      const now = Date.now();
      if (bs.conn === 'settingUp') {
        if (!settingUpSince) settingUpSince = now;
        if (now - settingUpSince < 10000) return;
      } else {
        settingUpSince = 0;
        if (bs.conn !== 'idle' && bs.conn !== 'error' && bs.conn !== 'unpaired') return;
      }
      if (state.extPopupView !== view || pwc.isDestroyed()) return;
      const minGapMs = bs.conn === 'settingUp' ? 8000 : ((bs.conn === 'error' && bridgeRecoverCount === 0) ? 1200 : 4000);
      if (now - lastBridgeWakeAt < minGapMs) return;
      lastBridgeWakeAt = now;
      bridgeRecoverCount++;
      logger.info('muse-gw', 'bridgeRecover', { conn: bs.conn, connError: bs.connError || null, nodeError: bs.nodeError || null, elapsedMs: now - museBootAt });
      await pwc.executeJavaScript(`(() => {
        try {
          if (typeof chrome !== 'undefined' && chrome.runtime) {
            if (!window.__panvoMuseUiPort && typeof chrome.runtime.connect === 'function') {
              const p = chrome.runtime.connect({ name: 'muse-ui' });
              window.__panvoMuseUiPort = p;
              p.onDisconnect?.addListener?.(() => {
                if (window.__panvoMuseUiPort === p) window.__panvoMuseUiPort = null;
              });
            }
            if (typeof chrome.runtime.sendMessage === 'function') {
              chrome.runtime.sendMessage({ type: 'connect' }, () => { void chrome.runtime?.lastError; });
            }
          }
        } catch {}
      })()`).catch(() => {});
    };
    const clearStaleGatewayChipIfNeeded = async ({ allowUntagged = false, rotateChannel = true, hasActiveMuseTask = false, recentRealCmd = false } = {}) => {
      if (staleDismissInFlight || hasActiveMuseTask || recentRealCmd) return { dismissed: 0, rotated: false };
      if (state.extPopupView !== view || pwc.isDestroyed()) return { dismissed: 0, rotated: false };
      const now = Date.now();
      if (now - lastStaleDismissAt < 1500) return { dismissed: 0, rotated: false };
      staleDismissInFlight = true;
      try {
        lastStaleDismissAt = now;
        if (allowUntagged) coldStartStaleDismissed = true;
        const dis = await dismissStaleGatewayChips({ allowUntagged });
        if (!dis || dis.dismissed <= 0) return { dismissed: 0, rotated: false };
        let rotated = false;
        const cwcLive = ctx.cmdChannelView?.webContents;
        const canRotate = rotateChannel && !(
          cwcLive && !cwcLive.isDestroyed() && (
            cwcLive.debugger?.isAttached?.()
            || hasActiveMuseTask
            || recentRealCmd
          )
        );
        if (canRotate) {
          // Electron restarts recycle the same low webContents.id (e.g. tabId=5);
          // proactively rotate in parallel with chip unmount so the first panelIntent never collides.
          lastCmdRotateAt = Date.now();
          rotated = true;
          state.hooks.recreateCmdChannelView?.();
          const freshId = ensureCmdChannelReady();
          if (freshId >= 0) {
            lastIntentTabId = freshId;
            intentAttemptsOnSameTab = 0;
          }
        }
        logger.info('muse-gw', 'dismissedStaleChip', { ...dis, rotated, elapsedMs: Date.now() - museBootAt });
        await new Promise(res => setTimeout(res, 40));
        return { dismissed: dis.dismissed, rotated };
      } finally {
        staleDismissInFlight = false;
      }
    };
    const isMuseCmdAttached = async (bridgeStateHint = null) => {
      if (state.extPopupView !== view || pwc.isDestroyed()) return true;
      const frames = (pwc.mainFrame?.framesInSubtree || pwc.mainFrame?.frames || []).filter(f => {
        try { return !f.isDestroyed() && isMuseFrameUrl(f.url); } catch { return false; }
      });
      if (!frames.length) {
        view._lastMuseAttachDiag = { attached: false, reason: 'no_frame', url: '' };
        return false;
      }
      const curBootTag = getLocalCmdBootTag ? String(getLocalCmdBootTag() || '') : '';
      const curPort = getLocalCmdPort ? Number(getLocalCmdPort() || 0) : 0;
      const allowUnverifiedStale = !boundInThisSession && !coldStartStaleDismissed;
      for (const f of frames) {
        const res = await f.executeJavaScript(`(() => {
          const loopback = ['127','0','0','1'].join('.');
          const cmdHost = 'cmd.' + 'panvo.local';
          const bootTag = ${JSON.stringify(curBootTag ? `[${curBootTag}]` : '')};
          const curPortHost = ${JSON.stringify(curPort ? `127.0.0.1:${curPort}` : '')};
          const allowUnverifiedStale = ${allowUnverifiedStale ? 'true' : 'false'};
          const isCmdText = s => /Panvo Local Command|MCP Gateway/i.test(s) || s.includes(cmdHost) || s.includes(loopback);
          const isPromptText = s => /让\\s*Muse\\s*控制|Allow\\s+Muse/i.test(s);
          const isTaskRunningText = s => /浏览器\\s*·\\s*(即将开始|正在|运行中|处理中|执行中)|正在启动浏览器|Browser\\s*·\\s*(Starting|Running|Working)|Starting\\s+browser/i.test(s);
          const classifyCmd = (s) => {
            if (!isCmdText(s)) return 'none';
            if ((bootTag && s.includes(bootTag)) || (curPortHost && s.includes(curPortHost))) return 'current';
            const tm = s.match(/\\[([0-9a-f]{6})\\]/i);
            if (tm && bootTag && ('[' + tm[1].toLowerCase() + ']') !== bootTag.toLowerCase()) return 'stale_explicit';
            const pm = s.match(/127\\.0\\.0\\.1:(\\d{2,5})/);
            if (pm && curPortHost && ('127.0.0.1:' + pm[1]) !== curPortHost) return 'stale_explicit';
            return 'untagged';
          };
          const inp = document.querySelector('textarea, [contenteditable="true"], [role="textbox"]');
          if (!inp) return { attached: false, reason: 'no_input', url: location.href };
          let composer = inp.parentElement;
          for (let i = 0; i < 6 && composer && composer.parentElement && composer.parentElement !== document.body; i++) {
            const pr = composer.parentElement.getBoundingClientRect();
            if (pr.height > 260) break;
            composer = composer.parentElement;
          }
          if (!composer) return { attached: false, reason: 'no_composer', url: location.href };
          const getCardMetaText = (el) => {
            if (!el) return '';
            const parts = [
              el.innerText || '',
              el.textContent || '',
              el.getAttribute?.('title') || '',
              el.getAttribute?.('aria-label') || '',
            ];
            for (const sub of el.querySelectorAll?.('[title],[aria-label]') || []) {
              const t = sub.getAttribute('title');
              const a = sub.getAttribute('aria-label');
              if (t) parts.push(t);
              if (a) parts.push(a);
            }
            return parts.join(' ').trim();
          };
          const chips = [...composer.querySelectorAll('[data-panvo-tab-chip="1"]')];
          let untaggedChipText = '';
          let staleChipText = '';
          for (const el of chips) {
            const ct = getCardMetaText(el);
            if (!ct || isPromptText(ct)) continue;
            const kind = classifyCmd(ct);
            if (kind === 'current') {
              return { attached: true, reason: 'chip_current', url: location.href, txt: ct.slice(0, 120) };
            }
            if (kind === 'stale_explicit') staleChipText = ct;
            else if (kind === 'untagged') untaggedChipText = ct;
          }
          if (staleChipText) {
            return { attached: false, reason: 'stale_chip', staleKind: 'explicit', url: location.href, txt: staleChipText.slice(0, 120) };
          }
          if (untaggedChipText) {
            if (allowUnverifiedStale) {
              return { attached: false, reason: 'stale_chip', staleKind: 'cold_start_unverified', url: location.href, txt: untaggedChipText.slice(0, 120) };
            }
            return { attached: true, reason: 'chip', url: location.href, txt: untaggedChipText.slice(0, 120) };
          }
          const txt = (composer.innerText || '').trim();
          if (isPromptText(txt)) return { attached: false, reason: 'prompt_banner', url: location.href, txt: txt.slice(0, 120) };
          if (isTaskRunningText(txt)) return { attached: true, reason: 'task_running', url: location.href, txt: txt.slice(0, 120) };
          const txtKind = classifyCmd(txt);
          if (txtKind === 'current') return { attached: true, reason: 'composer_txt_current', url: location.href, txt: txt.slice(0, 120) };
          if (txtKind === 'stale_explicit') return { attached: false, reason: 'stale_chip', staleKind: 'explicit', url: location.href, txt: txt.slice(0, 120) };
          if (txtKind === 'untagged') {
            if (allowUnverifiedStale) {
              return { attached: false, reason: 'stale_chip', staleKind: 'cold_start_unverified', url: location.href, txt: txt.slice(0, 120) };
            }
            return { attached: true, reason: 'composer_txt', url: location.href, txt: txt.slice(0, 120) };
          }
          return { attached: false, reason: 'not_found', url: location.href, txt: txt.slice(0, 120) };
        })()`).catch(() => ({ attached: false, reason: 'eval_err' }));
        if (res && res.attached) {
          if (res.reason === 'chip_current' || res.reason === 'composer_txt_current') {
            boundInThisSession = true;
          }
          view._lastMuseAttachDiag = res;
          return true;
        }
        view._lastMuseAttachDiag = res;
      }
      const cwcLive = ctx.cmdChannelView?.webContents;
      const diagReason = view._lastMuseAttachDiag?.reason || '';
      const hasActiveTaskOrCmd = Boolean(
        (bridgeStateHint && (bridgeStateHint.activeTasks > 0 || bridgeStateHint.workingTabs > 0))
        || (Date.now() - (ctx._lastLocalCmdAt || 0) < 15000)
      );
      if (diagReason !== 'prompt_banner' && diagReason !== 'no_input' && diagReason !== 'stale_chip' && cwcLive && !cwcLive.isDestroyed() && cwcLive.debugger?.isAttached?.() && hasActiveTaskOrCmd) {
        view._lastMuseAttachDiag = { attached: true, reason: 'cdp_attached', url: cwcLive.getURL() || '' };
        return true;
      }
      return false;
    };
    const dismissStaleGatewayChips = async ({ allowUntagged = false, dismissAll = false } = {}) => {
      if (state.extPopupView !== view || pwc.isDestroyed()) return { dismissed: 0 };
      const frames = (pwc.mainFrame?.framesInSubtree || pwc.mainFrame?.frames || []).filter(f => {
        try { return !f.isDestroyed() && isMuseFrameUrl(f.url); } catch { return false; }
      });
      const curBootTag = getLocalCmdBootTag ? String(getLocalCmdBootTag() || '') : '';
      const curPort = getLocalCmdPort ? Number(getLocalCmdPort() || 0) : 0;
      let totalDismissed = 0;
      const details = [];
      for (const f of frames) {
        const r = await f.executeJavaScript(`(() => {
          const loopback = ['127','0','0','1'].join('.');
          const cmdHost = 'cmd.' + 'panvo.local';
          const bootTag = ${JSON.stringify(curBootTag ? `[${curBootTag}]` : '')};
          const curPortHost = ${JSON.stringify(curPort ? `127.0.0.1:${curPort}` : '')};
          const allowUntagged = ${allowUntagged ? 'true' : 'false'};
          const dismissAll = ${dismissAll ? 'true' : 'false'};
          const isCmdText = s => /Panvo Local Command|MCP Gateway/i.test(s) || s.includes(cmdHost) || s.includes(loopback);
          const isPromptText = s => /让\\s*Muse\\s*控制|Allow\\s+Muse/i.test(s);
          const isTaskRunningText = s => /浏览器\\s*·\\s*(即将开始|正在|运行中|处理中|执行中)|正在启动浏览器|Browser\\s*·\\s*(Starting|Running|Working)|Starting\\s+browser/i.test(s);
          const hasInput = n => Boolean(n && n.querySelector && n.querySelector('textarea, input, [contenteditable="true"], [role="textbox"], form'));
          const shouldDismissText = (s) => {
            if (!isCmdText(s) || isPromptText(s) || isTaskRunningText(s)) return false;
            if (dismissAll) return true;
            if ((bootTag && s.includes(bootTag)) || (curPortHost && s.includes(curPortHost))) return false;
            const tm = s.match(/\\[([0-9a-f]{6})\\]/i);
            if (tm && bootTag && ('[' + tm[1].toLowerCase() + ']') !== bootTag.toLowerCase()) return true;
            const pm = s.match(/127\\.0\\.0\\.1:(\\d{2,5})/);
            if (pm && curPortHost && ('127.0.0.1:' + pm[1]) !== curPortHost) return true;
            return allowUntagged;
          };
          const closeRe = /close|remove|dismiss|detach|关闭|移除|取消|断开|×|✕|✖/i;
          const pickCloseBtn = (card) => {
            const btns = [...card.querySelectorAll('button, [role="button"]')].filter(b => !b.disabled);
            if (!btns.length) return null;
            const labeled = btns.find(b => closeRe.test(
              (b.getAttribute('aria-label') || '') + ' ' + (b.getAttribute('title') || '') + ' ' + (b.innerText || b.textContent || '')
            ));
            if (labeled) return labeled;
            if (btns.length === 1) return btns[0];
            const svgBtn = btns.slice().reverse().find(b => Boolean(b.querySelector('svg')));
            return svgBtn || btns[btns.length - 1];
          };
          const getCardMetaText = (el) => {
            if (!el) return '';
            const parts = [
              el.innerText || '',
              el.textContent || '',
              el.getAttribute?.('title') || '',
              el.getAttribute?.('aria-label') || '',
            ];
            for (const sub of el.querySelectorAll?.('[title],[aria-label]') || []) {
              const t = sub.getAttribute('title');
              const a = sub.getAttribute('aria-label');
              if (t) parts.push(t);
              if (a) parts.push(a);
            }
            return parts.join(' ').trim();
          };
          const cards = new Set();
          for (const el of document.querySelectorAll('[data-panvo-tab-chip="1"]')) {
            if (!hasInput(el) && shouldDismissText(getCardMetaText(el))) {
              cards.add(el);
            }
          }
          const inp = document.querySelector('textarea, [contenteditable="true"], [role="textbox"]');
          let composer = inp ? inp.parentElement : null;
          for (let i = 0; i < 6 && composer && composer.parentElement && composer.parentElement !== document.body; i++) {
            const pr = composer.parentElement.getBoundingClientRect();
            if (pr.height > 260) break;
            composer = composer.parentElement;
          }
          const scanRoots = [];
          if (composer) scanRoots.push(composer);
          for (const bar of document.querySelectorAll('header, [role="toolbar"], [role="banner"], [data-panvo-status-bar="1"]')) {
            if (!scanRoots.includes(bar)) scanRoots.push(bar);
          }
          const vh = window.innerHeight || 600;
          const collectFromRoot = (root, requireEdgeBand) => {
            const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
            let node;
            while ((node = walker.nextNode())) {
              if (node.parentElement?.closest('textarea, input, [contenteditable="true"], [role="textbox"]')) continue;
              const txt = (node.nodeValue || '').trim();
              if (!txt || !isCmdText(txt)) continue;
              let el = node.parentElement;
              for (let i = 0; i < 6 && el && el !== root && el !== document.body; i++) {
                if (hasInput(el)) break;
                const full = getCardMetaText(el);
                const rect = el.getBoundingClientRect();
                const inEdgeBand = !requireEdgeBand || rect.top < 120 || rect.bottom > vh - 320;
                const sizeOk = el.dataset?.panvoTabChip === '1' || (inEdgeBand && rect.height >= 16 && rect.height <= 96 && rect.width >= 60);
                if (sizeOk && el.querySelector('button, [role="button"]') && shouldDismissText(full)) {
                  cards.add(el);
                  break;
                }
                el = el.parentElement;
              }
            }
          };
          for (const root of scanRoots) collectFromRoot(root, false);
          if (!cards.size && document.body) collectFromRoot(document.body, true);
          let dismissed = 0;
          const clicked = [];
          for (const card of cards) {
            const btn = pickCloseBtn(card);
            if (!btn) continue;
            try {
              if (card.dataset && card.dataset.panvoTabChip === '1') delete card.dataset.panvoTabChip;
              btn.click();
              dismissed++;
              clicked.push(String(card.innerText || card.textContent || '').trim().slice(0, 80));
            } catch {}
          }
          return { dismissed, clicked };
        })()`).catch(() => ({ dismissed: 0, clicked: [] }));
        if (r && r.dismissed > 0) {
          totalDismissed += r.dismissed;
          details.push(...(r.clicked || []));
        }
      }
      return { dismissed: totalDismissed, clicked: details };
    };
    view._dismissGatewayChipsForQuit = () => {
      try {
        dismissStaleGatewayChips({ allowUntagged: true, dismissAll: true }).catch(() => {});
        if (!pwc.isDestroyed()) {
          // Preserve muse.pairing so next cold start skips HTTP re-pairing; clear ephemeral per-process session keys.
          pwc.executeJavaScript(`try { chrome?.storage?.session?.remove?.(['muse.status', 'muse.panelIntent', 'muse.tabGrants']); } catch {}`).catch(() => {});
        }
      } catch {}
    };
    const waitForCmdChannelUrlReady = (cwc, timeoutMs = 2500) => {
      if (!cwc || cwc.isDestroyed()) return Promise.resolve(false);
      const cur = cwc.getURL() || '';
      if (!cwc.isLoading() && isCmdChannelReadyUrl(cur)) return Promise.resolve(true);
      return new Promise((resolve) => {
        let settled = false;
        let timer = null;
        const finish = () => {
          if (settled) return;
          settled = true;
          if (timer) { clearTimeout(timer); timer = null; }
          try { cwc.removeListener('did-finish-load', onFinishLoad); } catch {}
          try { cwc.removeListener('destroyed', onDestroyed); } catch {}
          if (cwc.isDestroyed()) return resolve(false);
          resolve(isCmdChannelReadyUrl(cwc.getURL() || ''));
        };
        const onFinishLoad = () => setTimeout(finish, 20);
        const onDestroyed = () => finish();
        cwc.once('did-finish-load', onFinishLoad);
        cwc.once('destroyed', onDestroyed);
        timer = setTimeout(finish, timeoutMs);
      });
    };
    const isComposerReadyForIntent = () => {
      const reason = view._lastMuseAttachDiag?.reason || '';
      if (reason === 'no_frame') return false;
      if (reason === 'no_input') {
        if (!composerWaitStartAt) composerWaitStartAt = Date.now();
        return Date.now() - composerWaitStartAt >= 8000;
      }
      composerWaitStartAt = 0;
      return true;
    };
    const fireMusePanelIntent = async (force = false, bridgeStateHint = null) => {
      if (!isMuse || !bindCmdChannel || intentInFlight) return false;
      if (state.extPopupView !== view || pwc.isDestroyed()) return false;
      intentInFlight = true;
      try {
        let liveTabId = ensureCmdChannelReady();
        if (liveTabId < 0) {
          logIntentBlocked('no_cmd_channel', { liveTabId });
          return false;
        }
        const bridgeState = bridgeStateHint || await getMuseBridgeState();
        if (!isMuseBridgeReadyForGrant(bridgeState)) {
          return false;
        }
        if (!force && await isMuseCmdAttached(bridgeState)) {
          everAttached = true;
          intentAttemptsOnSameTab = 0;
          return true;
        }
        // Muse 仅允许每个 tabId 归属单个对话；新建对话若沿用已被旧对话持有的 cwc.id，
        // panel-DtN64NyU 会走 panel.reply_to_task 或 grants.mint 返回 { refused: 'owned' }。
        // 检测到旧 tabId 已被占用或同 tabId 重试未挂上时，轮换为全新 tabId 的 Gateway 通道页。
        // 但若通道页当前正在被 CDP 调试、正在加载、有活跃任务或 15 秒内刚执行过真实本地指令，
        // 仅禁止销毁重建（绝不阻断正常的 muse.panelIntent 挂载，避免冷启动丢通道页）。
        const now = Date.now();
        const cwcLive = ctx.cmdChannelView?.webContents;
        const hasActiveMuseTask = Boolean(bridgeState.activeTasks > 0 || bridgeState.workingTabs > 0);
        const recentRealCmd = Boolean(ctx._lastLocalCmdAt && (now - ctx._lastLocalCmdAt < 15000));
        const isActivelyRunningCdp = Boolean(
          cwcLive && !cwcLive.isDestroyed()
          && cwcLive.debugger?.isAttached?.()
          && (hasActiveMuseTask || recentRealCmd)
        );
        if (isActivelyRunningCdp) {
          return true;
        }
        const cwcLiveUrl = cwcLive && !cwcLive.isDestroyed() ? (cwcLive.getURL() || '') : '';
        const cmdBusyForRotate = Boolean(
          cwcLive && !cwcLive.isDestroyed() && (
            cwcLive.debugger?.isAttached?.()
            || (cwcLive.isLoading() && isCmdChannelReadyUrl(cwcLiveUrl))
            || hasActiveMuseTask
            || recentRealCmd
          )
        );
        const diag = view._lastMuseAttachDiag || {};
        const diagReason = diag.reason || '';
        // 冷启动后若 Muse 聊天中残留了上一次进程未退出的旧 Gateway 标签页，先自动关闭该旧标签页并并行轮换新 tabId 再挂载
        const needColdStartStaleSweep = !boundInThisSession && !coldStartStaleDismissed;
        const needExplicitStaleDismiss = diagReason === 'stale_chip' && now - lastStaleDismissAt >= 1500;
        let rotated = false;
        if ((needColdStartStaleSweep || needExplicitStaleDismiss) && !hasActiveMuseTask && !recentRealCmd) {
          const allowUntagged = needColdStartStaleSweep || diag.staleKind === 'cold_start_unverified';
          const dis = await clearStaleGatewayChipIfNeeded({
            allowUntagged,
            rotateChannel: !cmdBusyForRotate,
            hasActiveMuseTask,
            recentRealCmd,
          });
          if (state.extPopupView !== view || pwc.isDestroyed()) return false;
          if (dis.rotated) {
            rotated = true;
            liveTabId = ensureCmdChannelReady();
            if (liveTabId < 0) return false;
          }
        }
        const tabOwnedByPrevThread = Boolean(bridgeState.tabTasks && bridgeState.tabTasks[liveTabId] != null);
        const minAttemptsBeforeRotate = everAttached ? 2 : 1;
        const minRotateCooldownMs = everAttached ? 8000 : 2500;
        const staleSameTab = Boolean(bridgeState.registered) && diagReason !== 'no_input' && diagReason !== 'no_frame' && lastIntentTabId === liveTabId && intentAttemptsOnSameTab >= minAttemptsBeforeRotate;
        if (!rotated && !cmdBusyForRotate && (tabOwnedByPrevThread || staleSameTab) && now - lastCmdRotateAt >= minRotateCooldownMs) {
          lastCmdRotateAt = now;
          rotated = true;
          state.hooks.recreateCmdChannelView?.();
          liveTabId = ensureCmdChannelReady();
          if (liveTabId < 0) {
            logIntentBlocked('no_cmd_channel_after_rotate', { liveTabId });
            return false;
          }
          lastIntentTabId = liveTabId;
          intentAttemptsOnSameTab = 0;
        }
        const cwc = ctx.cmdChannelView?.webContents;
        if (!cwc || cwc.isDestroyed() || cwc.id !== liveTabId) {
          logIntentBlocked('cwc_mismatch', { liveTabId, cwcId: cwc && !cwc.isDestroyed() ? cwc.id : -1 });
          return false;
        }
        const readyOk = await waitForCmdChannelUrlReady(cwc, 2500);
        if (state.extPopupView !== view || pwc.isDestroyed()) return false;
        const cwcNow = ctx.cmdChannelView?.webContents;
        const cwcNowUrl = cwcNow && !cwcNow.isDestroyed() ? (cwcNow.getURL() || '') : '';
        if (!readyOk || !cwcNow || cwcNow.isDestroyed() || cwcNow.id !== liveTabId || !isCmdChannelReadyUrl(cwcNowUrl)) {
          logIntentBlocked('cmd_url_not_ready', {
            liveTabId,
            cwcId: cwcNow && !cwcNow.isDestroyed() ? cwcNow.id : -1,
            cwcUrl: cwcNowUrl.slice(0, 120),
            isLoading: Boolean(cwcNow && !cwcNow.isDestroyed() && cwcNow.isLoading()),
            readyOk,
          });
          ensureCmdChannelReady();
          return false;
        }
        lastIntentBlockSig = '';
        if (ctx.chromeExts && ctx.win && !ctx.win.isDestroyed()) {
          try {
            if (ctx.chromeExts.ctx?.store) {
              ctx.chromeExts.ctx.store.addWindow(ctx.win);
              ctx.chromeExts.ctx.store.lastFocusedWindowId = ctx.win.id;
              ctx.chromeExts.ctx.store.windowDetailsCache?.delete?.(ctx.win.id);
            }
            if (!ctx.chromeExts.ctx?.store?.getTabById?.(cwcNow.id)) ctx.chromeExts.addTab(cwcNow, ctx.win);
            ctx.chromeExts.selectTab(cwcNow);
            ctx.chromeExts.api?.tabs?.createTabDetails?.(cwcNow);
          } catch {}
        }
        let intentTimeout = null;
        const r = await Promise.race([
          pwc.executeJavaScript(`(async () => {
            try {
              if (!chrome?.windows?.getCurrent || !chrome?.storage?.session) return { ok: false, err: 'no_api' };
              const w = await chrome.windows.getCurrent();
              if (!w || w.id == null) return { ok: false, err: 'no_win' };
              const tab = await chrome.tabs.get(${Number(liveTabId)}).catch(e => ({ err: String(e) }));
              if (!tab || tab.err || tab.id == null || tab.id < 0 || !/^https?:\\/\\//i.test(String(tab.url || ''))) {
                return { ok: false, err: 'tab_not_ready', tabId: ${Number(liveTabId)}, tabUrl: tab?.url || tab?.err || null };
              }
              await chrome.storage.session.set({
                'muse.panelIntent': { windowId: w.id, tabId: ${Number(liveTabId)}, trigger: 'strip', ts: Date.now() }
              });
              await new Promise(res => setTimeout(res, 25));
              const remain = (await chrome.storage.session.get('muse.panelIntent'))?.['muse.panelIntent'] || null;
              return {
                ok: true,
                winId: w.id,
                tabId: ${Number(liveTabId)},
                tabUrl: tab.url,
                consumedByPanel: remain == null,
                rotated: ${rotated ? 'true' : 'false'},
                tabOwnedByPrevThread: ${tabOwnedByPrevThread ? 'true' : 'false'},
              };
            } catch (e) { return { ok: false, err: String(e) }; }
          })()`).catch(e => ({ ok: false, err: String(e) })),
          new Promise(resolve => {
            intentTimeout = setTimeout(() => resolve({ ok: false, err: 'intent_js_timeout', tabId: liveTabId }), 4000);
            intentTimeout.unref?.();
          }),
        ]).finally(() => { if (intentTimeout) { clearTimeout(intentTimeout); intentTimeout = null; } });
        if (r && r.ok) {
          const sentNow = Date.now();
          lastIntentFiredAt = sentNow;
          if (r.consumedByPanel) {
            boundInThisSession = true;
            if (lastIntentTabId !== liveTabId) {
              lastIntentTabId = liveTabId;
              intentAttemptsOnSameTab = 1;
            } else {
              intentAttemptsOnSameTab++;
            }
            nextIntentAllowedAt = sentNow + (everAttached ? 1500 : 350);
          } else {
            // Panel listener not ready yet — retry quickly without burning an attempt or falsely marking bound
            nextIntentAllowedAt = sentNow + 300;
          }
          if (intentAttemptsOnSameTab <= 2 || rotated || !r.consumedByPanel) {
            logger.info('muse-gw', 'sendIntentResult', { ...r, elapsedMs: sentNow - museBootAt });
          }
          return true;
        }
        logger.info('muse-gw', 'sendIntentSkipped', r);
        return false;
      } finally {
        intentInFlight = false;
      }
    };
    let attachWatchTimer = null;
    let gatewayGuardTimer = null;
    let gatewayGuardBusy = false;
    const gatewayRecheckTimers = new Set();
    const stopAttachWatch = () => {
      if (attachWatchTimer) { clearInterval(attachWatchTimer); attachWatchTimer = null; }
    };
    const stopAllGatewayWatchers = () => {
      stopAttachWatch();
      if (gatewayGuardTimer) { clearInterval(gatewayGuardTimer); gatewayGuardTimer = null; }
      for (const tm of gatewayRecheckTimers) clearTimeout(tm);
      gatewayRecheckTimers.clear();
    };
    let lastGwLogSig = '';
    const checkAndReattachGateway = async (minCooldownMs = 1500) => {
      if (!isMuse || !bindCmdChannel || gatewayGuardBusy) return;
      if (state.extPopupView !== view || pwc.isDestroyed()) return;
      gatewayGuardBusy = true;
      try {
        const ready = await isMusePanelReady();
        if (!ready) {
          if (lastGwLogSig !== 'not_ready') {
            lastGwLogSig = 'not_ready';
            logger.info('muse-gw', 'panel not ready (data-ready != true)');
          }
          return;
        }
        const bs = await getMuseBridgeState();
        const attached = await isMuseCmdAttached(bs);
        const diagSig = `${attached}|${view._lastMuseAttachDiag?.reason || ''}|${view._lastMuseAttachDiag?.url || ''}|${bs?.browserCore || ''}|${bs?.conn || ''}|${bs?.connError || ''}|${bs?.registered ? 1 : 0}`;
        if (diagSig !== lastGwLogSig) {
          lastGwLogSig = diagSig;
          logger.info('muse-gw', 'state', { attached, browserCore: bs?.browserCore, conn: bs?.conn, connError: bs?.connError, nodeError: bs?.nodeError, welcomed: bs?.welcomed, registered: bs?.registered, activeTasks: bs?.activeTasks, tabTasks: bs?.tabTasks, elapsedMs: Date.now() - museBootAt, ...(view._lastMuseAttachDiag || {}) });
        }
        await recoverMuseBridgeIfNeeded(bs);
        if (bs?.registered && !wasRegistered) {
          wasRegistered = true;
          nextIntentAllowedAt = 0;
          lastIntentFiredAt = 0;
        }
        if (attached) {
          if (isMuseBridgeReadyForGrant(bs)) {
            if (!everAttached) {
              logger.info('muse-gw', 'attached', { elapsedMs: Date.now() - museBootAt, reason: view._lastMuseAttachDiag?.reason || '' });
            }
            everAttached = true;
            intentAttemptsOnSameTab = 0;
            settlePrewarmVisibilityAfterAttach();
          }
          return;
        }
        // 即使桥接尚未完成就绪，一旦发现上一次进程残留的旧芯片立即并行清理并准备好全新 tabId
        if (view._lastMuseAttachDiag?.reason === 'stale_chip') {
          const allowUntagged = view._lastMuseAttachDiag?.staleKind === 'cold_start_unverified';
          await clearStaleGatewayChipIfNeeded({ allowUntagged, rotateChannel: true });
        }
        if (!isMuseBridgeReadyForGrant(bs)) return;
        if (!isComposerReadyForIntent()) return;
        const nowTs = Date.now();
        const effectiveCooldown = everAttached ? minCooldownMs : Math.min(minCooldownMs, 350);
        if (nowTs >= nextIntentAllowedAt && nowTs - lastIntentFiredAt >= effectiveCooldown) {
          await fireMusePanelIntent(true, bs);
        }
      } catch (err) {
        const errNow = Date.now();
        if (errNow - lastWatchErrAt > 5000) {
          lastWatchErrAt = errNow;
          logger.warn('muse-gw', 'guardError', { error: String(err?.message || err).slice(0, 160) });
        }
      } finally {
        gatewayGuardBusy = false;
      }
    };
    const startGatewayGuard = () => {
      if (!isMuse || !bindCmdChannel || gatewayGuardTimer) return;
      let guardTickCount = 0;
      gatewayGuardTimer = setInterval(() => {
        if (state.extPopupView !== view || pwc.isDestroyed()) {
          stopAllGatewayWatchers();
          return;
        }
        guardTickCount++;
        if (state.extPopupMinimized) {
          // Cold-start prewarm keeps checking rapidly until Gateway attaches once, then stays idle (0% CPU).
          if (everAttached) return;
          checkAndReattachGateway(350);
          return;
        }
        if (!everAttached || guardTickCount % 2 === 0) {
          checkAndReattachGateway(everAttached ? 1800 : 350);
        }
      }, 600);
    };
    const startMuseAttachWatch = () => {
      if (!isMuse || !bindCmdChannel) return;
      stopAttachWatch();
      startGatewayGuard();
      let attempts = 0;
      let bridgeReadyAt = 0;
      let watchTickBusy = false;
      const runWatchTick = async () => {
        if (watchTickBusy) return;
        watchTickBusy = true;
        try {
          attempts++;
          if (attempts === 1) ensureCmdChannelReady();
          if (state.extPopupView !== view || pwc.isDestroyed() || attempts > 360) {
            stopAttachWatch();
            return;
          }
          const ready = await isMusePanelReady();
          if (!ready) return;
          const bs = await getMuseBridgeState();
          const attached = await isMuseCmdAttached(bs);
          await recoverMuseBridgeIfNeeded(bs);
          if (bs?.registered && !wasRegistered) {
            wasRegistered = true;
            nextIntentAllowedAt = 0;
            lastIntentFiredAt = 0;
          }
          if (attached) {
            if (isMuseBridgeReadyForGrant(bs)) {
              if (!everAttached) {
                logger.info('muse-gw', 'attached', { elapsedMs: Date.now() - museBootAt, reason: view._lastMuseAttachDiag?.reason || '' });
              }
              everAttached = true;
              intentAttemptsOnSameTab = 0;
              settlePrewarmVisibilityAfterAttach();
              stopAttachWatch();
            }
            return;
          }
          // 发现上次进程残留的旧芯片立即清理并轮换新 tabId，不等 SW 握手完成后再清
          if (view._lastMuseAttachDiag?.reason === 'stale_chip') {
            const allowUntagged = view._lastMuseAttachDiag?.staleKind === 'cold_start_unverified';
            await clearStaleGatewayChipIfNeeded({ allowUntagged, rotateChannel: true });
          }
          if (!isMuseBridgeReadyForGrant(bs)) return;
          if (!isComposerReadyForIntent()) return;
          const now = Date.now();
          if (!bridgeReadyAt) bridgeReadyAt = now;
          const retryCooldown = everAttached ? 1500 : 350;
          if (!lastIntentFiredAt || (now >= nextIntentAllowedAt && now - lastIntentFiredAt >= retryCooldown)) {
            await fireMusePanelIntent(true, bs);
          }
          if (now - bridgeReadyAt > 20000) stopAttachWatch();
        } catch (err) {
          const errNow = Date.now();
          if (errNow - lastWatchErrAt > 5000) {
            lastWatchErrAt = errNow;
            logger.warn('muse-gw', 'watchError', { error: String(err?.message || err).slice(0, 160) });
          }
        } finally {
          watchTickBusy = false;
        }
      };
      runWatchTick();
      attachWatchTimer = setInterval(runWatchTick, 100);
    };
    let lastInputCheckAt = 0;
    view._ensureAttached = () => startMuseAttachWatch();
    view._ensureGatewayAttached = () => {
      if (!isMuse || !bindCmdChannel || state.extPopupView !== view || pwc.isDestroyed()) return;
      startGatewayGuard();
      for (const delay of [350, 1100]) {
        const tm = setTimeout(() => {
          gatewayRecheckTimers.delete(tm);
          checkAndReattachGateway(1200);
        }, delay);
        gatewayRecheckTimers.add(tm);
      }
    };
    view._checkGatewayOnInput = () => {
      const now = Date.now();
      if (now - lastInputCheckAt < 1200) return;
      lastInputCheckAt = now;
      checkAndReattachGateway(1200);
    };
    pwc.once('destroyed', stopAllGatewayWatchers);
    let museSubFrameFailedAt = 0;
    if (isMuseShell) {
      pwc.on('did-frame-finish-load', (_ev, isMainFrame, frameProcessId, frameRoutingId) => {
        if (isMainFrame) return;
        try {
          const frame = webFrameMain.fromId(frameProcessId, frameRoutingId);
          if (!frame || frame.isDestroyed()) return;
          if (!isMuseFrameUrl(frame.url)) return;
          if (Date.now() - museSubFrameFailedAt < 1500) return;
          frame.executeJavaScript(`(() => {
            const txt = (document.body?.innerText || '').trim();
            return txt.length > 0 || Boolean(document.querySelector('textarea, [contenteditable="true"], [role="textbox"]'));
          })()`).then(hasRealFrame => {
            if (!hasRealFrame || state.extPopupView !== view || pwc.isDestroyed()) return;
            if (Date.now() - museSubFrameFailedAt < 1500) return;
            state.extPopupContentReady = true;
            if (!museContentLogged) {
              museContentLogged = true;
              logger.info(`[muse-timing] frame-ready +${Date.now() - museBootAt}ms prewarm=${!!prewarm}`);
            }
            reveal();
            if (!ctx.getMuseConfig?.().configured) {
              setTimeout(() => {
                if (state.extPopupView === view && !ctx.getMuseConfig?.().configured) {
                  ctx.syncMuseConfiguredFromSession?.().catch?.(() => {});
                }
              }, 1200);
            }
          }).catch(() => {});
          const tryCaptureAvatar = () => {
            if (state.extPopupView !== view) return;
            state.hooks.captureMuseAvatar?.(view, { allowPageCrop: !state.extPopupMinimized }).catch(() => {});
          };
          setTimeout(tryCaptureAvatar, 900);
          setTimeout(tryCaptureAvatar, 2600);
          setTimeout(tryCaptureAvatar, 5500);
          startMuseAttachWatch();
          const initHideStatusBar = ctx.getMuseConfig?.().hideInnerStatusBar !== false;
          frame.executeJavaScript(`(() => {
            window.__panvoHideStatusBar = ${initHideStatusBar ? 'true' : 'false'};
            if (window.__panvoHideTabChip) {
              window.__panvoSetHideStatusBar?.(window.__panvoHideStatusBar);
              return;
            }
            window.__panvoHideTabChip = true;
            const st = document.createElement('style');
            st.id = '__panvo_hide_tab_css';
            st.textContent = '[data-panvo-tab-chip="1"],[data-panvo-status-bar="1"]{display:none!important;}';
            (document.head || document.documentElement).appendChild(st);
            const loopback = ['127','0','0','1'].join('.');
            const cmdHost = 'cmd.' + 'panvo.local';
            const isCmdText = s => /Panvo Local Command|MCP Gateway/i.test(s) || s.includes(cmdHost) || s.includes(loopback);
            const isPromptText = s => /让\\s*Muse\\s*控制|Allow\\s+Muse/i.test(s);
            const isStatusBarText = s => /Muse\\s*正在\\s*\\d*\\s*个标签页|Muse\\s*可以使用这个浏览器|Muse\\s+can\\s+use\\s+this\\s+browser|Muse\\s+is\\s+running\\s+in/i.test(s);
            const hasInput = n => Boolean(n.querySelector('textarea, input, [contenteditable="true"], [role="textbox"], form'));
            const getComposerRoot = () => {
              const inp = document.querySelector('textarea, [contenteditable="true"], [role="textbox"]');
              if (!inp) return null;
              let cur = inp.parentElement;
              for (let i = 0; i < 6 && cur && cur.parentElement && cur.parentElement !== document.body; i++) {
                const pr = cur.parentElement.getBoundingClientRect();
                if (pr.height > 260) break;
                cur = cur.parentElement;
              }
              return cur;
            };
            const hideChips = () => {
              const root = getComposerRoot();
              if (!root) return;
              root.querySelectorAll('[data-panvo-tab-chip="1"]').forEach(el => {
                if (!isCmdText(el.innerText || el.textContent || '')) delete el.dataset.panvoTabChip;
              });
              const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
              let node;
              while ((node = walker.nextNode())) {
                if (node.parentElement?.closest('textarea, input, [contenteditable="true"], [role="textbox"]')) continue;
                const txt = (node.nodeValue || '').trim();
                if (!txt || !isCmdText(txt)) continue;
                let el = node.parentElement;
                let card = null;
                for (let i = 0; i < 6 && el && el !== root && el !== document.body; i++) {
                  if (hasInput(el)) break;
                  const rect = el.getBoundingClientRect();
                  if (rect.height >= 24 && rect.height <= 76 && rect.width >= 100 && el.querySelector('button') && !isPromptText(el.innerText || '')) {
                    card = el;
                    break;
                  }
                  el = el.parentElement;
                }
                if (card && card.dataset.panvoTabChip !== '1') {
                  card.dataset.panvoTabChip = '1';
                }
              }
            };
            const hideStatusBar = () => {
              if (!window.__panvoHideStatusBar) {
                document.querySelectorAll('[data-panvo-status-bar="1"]').forEach(n => delete n.dataset.panvoStatusBar);
                return;
              }
              const walker = document.createTreeWalker(document.body || document.documentElement, NodeFilter.SHOW_TEXT);
              let node;
              while ((node = walker.nextNode())) {
                const txt = (node.nodeValue || '').trim();
                if (!txt || !isStatusBarText(txt)) continue;
                let el = node.parentElement;
                let bar = null;
                for (let i = 0; i < 5 && el && el !== document.body; i++) {
                  if (hasInput(el)) break;
                  const r = el.getBoundingClientRect();
                  if (r.top >= -4 && r.top < 80 && r.height >= 24 && r.height <= 64 && r.width >= 160) {
                    bar = el;
                  }
                  el = el.parentElement;
                }
                if (bar && bar.dataset.panvoStatusBar !== '1') {
                  bar.dataset.panvoStatusBar = '1';
                }
              }
            };
            window.__panvoSetHideStatusBar = flag => {
              window.__panvoHideStatusBar = !!flag;
              hideStatusBar();
            };
            hideChips();
            hideStatusBar();
            let tm = null;
            const mo = new MutationObserver(() => {
              clearTimeout(tm);
              tm = setTimeout(() => { hideChips(); hideStatusBar(); }, 60);
            });
            mo.observe(document.body || document.documentElement, { childList: true, subtree: true });
          })()`).catch(() => {});
        } catch {}
      });
    }
    pwc.on('did-fail-load', (_e, code, desc, failedUrl, isMainFrame) => {
      console.warn('[ext-popup] did-fail-load:', extId, code, desc, failedUrl, 'main:', isMainFrame);
      if (isMuse && !isMainFrame && isMuseFrameUrl(failedUrl) && (code !== -3 || ctx._museAllowSubFrame === false)) {
        museSubFrameFailedAt = Date.now();
        if (code === -27 && !pwc.isDestroyed()) {
          pwc.executeJavaScript(`(async () => {
            try {
              const s = chrome?.storage?.session;
              if (!s) return false;
              const res = await s.get('muse.status');
              const cur = res?.['muse.status'] || {
                browserCore: { state: 'loading' },
                connection: { state: 'unpaired', origin: null, vmId: null, defaultVm: false, lastError: null },
                identity: null,
                node: { nodeId: null, welcomed: false, registered: false, connectionGeneration: null, activeTasks: 0, workingTabs: 0, tabTasks: {}, blockedTabs: {}, blockedPolicyRevision: 0, blocklistVersion: null, lastError: null },
              };
              const st = cur?.connection?.state;
              if (st === 'unpaired' || st === 'settingUp' || !st) {
                await s.set({
                  'muse.status': {
                    ...cur,
                    connection: { ...cur.connection, state: 'signedOut', origin: 'https://' + ['muse', 'ai'].join('.'), vmId: null, lastError: null },
                    identity: null,
                  },
                });
                return true;
              }
              return false;
            } catch { return false; }
          })()`).then(() => {
            if (state.extPopupView !== view || pwc.isDestroyed()) return;
            setTimeout(() => {
              if (state.extPopupView !== view || pwc.isDestroyed()) return;
              fitSize(false);
            }, 60);
          }).catch(() => {});
          return;
        }
        setTimeout(() => {
          if (state.extPopupView !== view || pwc.isDestroyed()) return;
          fitSize(false);
        }, 60);
      }
    });
    pwc.on('console-message', (_e, level, msg, line, srcId) => {
      if (level >= 2) console.warn('[ext-popup][console]', extId, msg, `${srcId}:${line}`);
    });
    pwc.on('render-process-gone', (_e, details) => {
      console.warn('[ext-popup] render-process-gone:', extId, details?.reason);
    });
    const popupOriginPath = (() => {
      try {
        const pu = new URL(targetUrl);
        return `${pu.origin}${pu.pathname}`;
      } catch {
        return '';
      }
    })();
    pwc.on('will-navigate', (ev, navUrl) => {
      const target = String(navUrl || '');
      if (target.startsWith('panvo-ext://close')) {
        ev.preventDefault();
        if (useHostShell) {
          const mCfg = ctx.getMuseConfig?.() || {};
          const asstEntry = extId && Array.isArray(mCfg.assistants)
            ? mCfg.assistants.find(a => a && a.extensionId === extId)
            : null;
          if (!asstEntry || asstEntry.keepAlive !== false) minimizeExtPopupView();
          else closeExtPopupView();
        } else {
          closeExtPopupView();
        }
      } else if (target.startsWith('panvo-ext://minimize')) {
        ev.preventDefault();
        minimizeExtPopupView();
      } else if (target.startsWith('panvo-ext://avatar-drag-start')) {
        ev.preventDefault();
        state.hooks.startExtAvatarDrag?.();
      } else if (target.startsWith('panvo-ext://avatar-drag-end')) {
        ev.preventDefault();
        state.hooks.stopExtAvatarDrag?.(true);
      } else if (!isMuse && /^https?:\/\//i.test(target)) {
        ev.preventDefault();
        openUrlFromPopup(target, false);
      } else if (!isMuse && target.startsWith('chrome-extension://')) {
        let nextOriginPath = '';
        try {
          const nu = new URL(target);
          nextOriginPath = `${nu.origin}${nu.pathname}`;
        } catch {}
        if (popupOriginPath && nextOriginPath && nextOriginPath !== popupOriginPath) {
          ev.preventDefault();
          openUrlFromPopup(target, false);
        }
      }
    });
    pwc.setWindowOpenHandler(({ url: cu }) => {
      const target = String(cu || '').trim();
      if (isLocalCmdUrl(target) || isLocalCmdLoopbackUrl(target)) {
        startLocalCmdServer(ctx).then(() => {
          const cv = state.hooks.ensureCmdChannelView?.();
          const targetWc = cv?.webContents;
          if (cv && targetWc && !targetWc.isDestroyed()) {
            try { cv.setVisible(false); } catch {}
            targetWc.loadURL(getLocalCmdRedirectUrl(target) || target).catch(() => {});
          }
        }).catch(() => {});
        return { action: 'deny' };
      }
      if (!target || target === 'about:blank') {
        return {
          action: 'allow',
          overrideBrowserWindowOptions: {
            show: false,
            width: 800,
            height: 600,
            webPreferences: { partition: ctx.PARTITION, contextIsolation: true, nodeIntegration: false, sandbox: true },
          },
        };
      }
      if (!target.startsWith('javascript:') && ctx.win && !ctx.win.isDestroyed()) {
        openUrlFromPopup(target, isMuse);
        if (isMuseShell) {
          Promise.resolve(state.hooks.isMuseDrawerSignedIn?.()).catch(() => false).then(signedIn => {
            if (!signedIn && state.extPopupView === view) state.hooks.startMuseShellLoginPoll?.();
          });
        }
      }
      return { action: 'deny' };
    });
    pwc.on('did-create-window', (childWin) => {
      if (!childWin || childWin.isDestroyed?.()) return;
      let redirected = false;
      const cleanupTimer = setTimeout(() => {
        if (!childWin.isDestroyed?.()) {
          try { childWin.destroy(); } catch {}
        }
      }, 1500);
      const forwardUrl = (ev, navUrl) => {
        const u = String(navUrl || '').trim();
        if (!u || u === 'about:blank' || u.startsWith('javascript:')) return;
        if (redirected) return;
        redirected = true;
        clearTimeout(cleanupTimer);
        try { ev?.preventDefault?.(); } catch {}
        openUrlFromPopup(u, isMuse);
        if (!childWin.isDestroyed?.()) {
          try { childWin.destroy(); } catch {}
        }
      };
      try {
        const cwc = childWin.webContents;
        cwc?.on?.('will-navigate', forwardUrl);
        cwc?.on?.('will-redirect', forwardUrl);
        cwc?.on?.('did-start-navigation', (ev, navUrl, _isInPlace, isMainFrame) => {
          if (isMainFrame) forwardUrl(ev, navUrl);
        });
        cwc?.on?.('did-navigate', forwardUrl);
        childWin.once?.('closed', () => clearTimeout(cleanupTimer));
      } catch {
        clearTimeout(cleanupTimer);
      }
    });
    pwc.on('close', () => {
      if (state.extPopupView !== view) return;
      try { view.setVisible(false); } catch {}
      try { state.extPopupFrameView?.setVisible(false); } catch {}
      // Defer webContents.destroy() briefly so concurrent chrome.runtime.openOptionsPage / tabs.create IPC settles first
      setTimeout(() => {
        if (state.extPopupView === view) closeExtPopupView();
      }, 350);
    });
    pwc.on('before-input-event', (ev, input) => {
      if (ctx.isMuseDrawerShortcut?.(input)) {
        ev.preventDefault(); toggleExtDrawer(); return;
      }
      if (input.type === 'keyDown' && input.key === 'Escape' && !state.extPopupPinned) { ev.preventDefault(); closeExtPopupView({ animate: true }); return; }
      if (isMuse && bindCmdChannel && (input.type === 'mouseDown' || input.type === 'keyDown')) {
        view._checkGatewayOnInput?.();
      }
    });
    let museCssInjected = false;
    let museContentLogged = false;
    const applyMuseShellCss = () => {
      if (!isMuseShell || museCssInjected || pwc.isDestroyed()) return;
      museCssInjected = true;
      const hideBar = ctx.getMuseConfig?.().hideInnerStatusBar !== false;
      pwc.insertCSS('html,body{padding:0!important;margin:0!important;background:transparent!important;overflow:hidden!important}#panvo-muse-shell{border:0!important;border-radius:0 0 15px 15px!important;box-shadow:none!important;background:transparent!important;overflow:hidden!important}#panvo-muse-bar{display:none!important}html.__panvo_hide_panel_bar header.panel-bar{display:none!important}.panel:not(:has(.panel-chat)) .welcome{display:flex!important;pointer-events:auto!important}').catch(() => {});
      pwc.executeJavaScript(`document.documentElement.classList.toggle('__panvo_hide_panel_bar', ${hideBar ? 'true' : 'false'})`).catch(() => {});
    };
    const fitSize = (force = false) => {
      if (state.extPopupView !== view || pwc.isDestroyed()) return;
      if (!useHostShell) {
        place(UNIFIED_POPUP_W, UNIFIED_POPUP_H, force, false);
        state.extPopupContentReady = true;
        reveal();
        return;
      }
      pwc.executeJavaScript(`(() => {
        const de = document.documentElement, bd = document.body;
        const isVis = (el) => el && getComputedStyle(el).display !== 'none' && getComputedStyle(el).visibility !== 'hidden' && el.getBoundingClientRect().height > 20;
        const hasFullFrame = Boolean(document.querySelector('iframe.panel-frame, .panel-chat, .panel'));
        const hasWelcome = Boolean(isVis(document.querySelector('.welcome')));
        const hasNotice = Boolean(isVis(document.querySelector('.panel-body > .panel-stage')));
        const hasUnauthStage = Boolean(de?.classList?.contains('__panvo_muse_unauth') && isVis(document.querySelector('.panel-chat > .panel-stage')));
        const hasReadyChat = Boolean(document.querySelector('.panel-chat')?.getAttribute('data-ready') === 'true');
        const hasButton = Boolean(isVis(document.querySelector('.panel-body button, .welcome button')));
        const rootTextLen = (document.getElementById('root')?.innerText || '').trim().length;
        const hasContent = Boolean(hasReadyChat || hasWelcome || hasNotice || hasUnauthStage || hasButton || rootTextLen > 0);
        const w = Math.max(de?.scrollWidth || 0, bd?.scrollWidth || 0, bd?.offsetWidth || 0);
        const h = Math.max(de?.scrollHeight || 0, bd?.scrollHeight || 0, bd?.offsetHeight || 0);
        return { w, h, hasFullFrame, hasContent, hasWelcome, hasNotice, hasReadyChat, rootTextLen };
      })()`).then(sz => {
        if (sz?.hasFullFrame) {
          place(Math.max(initW, sz.w || 0), Math.max(initH, sz.h || 0), force);
        } else if (sz && sz.w > 120 && sz.h > 80) {
          place(sz.w + 2, sz.h + 2, force);
        }
        if (sz?.hasContent) {
          state.extPopupContentReady = true;
          if (isMuseShell && sz.hasWelcome) state.hooks.startMuseShellLoginPoll?.();
          if (isMuseShell && !museContentLogged) {
            museContentLogged = true;
            logger.info(`[muse-timing] content-ready +${Date.now() - museBootAt}ms welcome=${!!sz.hasWelcome} notice=${!!sz.hasNotice} chat=${!!sz.hasReadyChat} textLen=${sz.rootTextLen || 0} prewarm=${!!prewarm}`);
          }
        }
        if (!isMuseShell || sz?.hasContent || sz?.hasFullFrame) reveal();
      }).catch(() => { if (!isMuseShell) reveal(); });
    };
    const fallbackTimer = setTimeout(() => {
      state.extPopupContentReady = true;
      reveal();
    }, isMuseShell ? 1200 : 300);
    pwc.once('destroyed', () => {
      clearTimeout(fallbackTimer);
      if (state.extPopupView === view) closeExtPopupView();
    });
    const applyNormalPopupAdaptCss = () => {
      if (useHostShell || state.extPopupView !== view || pwc.isDestroyed()) return;
      pwc.insertCSS?.(POPUP_ADAPT_CSS)?.catch?.(() => {});
      if (currentZoom > 0) {
        try { pwc.setZoomFactor(currentZoom); } catch {}
      }
    };
    const matchNormalPopupToWindowOnce = () => {
      if (useHostShell || contentMeasured || state.extPopupView !== view || pwc.isDestroyed()) return;
      if (typeof pwc.executeJavaScript !== 'function') return;
      pwc.executeJavaScript(`(() => {
        try {
          const de = document.documentElement, bd = document.body;
          if (!bd) return null;
          const isVis = (el) => {
            if (!el || el.nodeType !== 1) return false;
            if (/^(SCRIPT|STYLE|LINK|META|TEMPLATE|NOSCRIPT)$/i.test(el.tagName)) return false;
            const cs = getComputedStyle(el);
            if (cs.display === 'none' || cs.visibility === 'hidden' || cs.opacity === '0') return false;
            const r = el.getBoundingClientRect();
            return r.width > 10 && r.height > 10;
          };
          const mount = document.getElementById('mount') || document.getElementById('root') || document.getElementById('app');
          const kids = [...bd.children].filter(isVis);
          const rootEl = (mount && isVis(mount)) ? mount : (kids.length === 1 ? kids[0] : bd);
          const rr = rootEl.getBoundingClientRect();
          const bdr = bd.getBoundingClientRect();
          const contentW = Math.round(Math.max(rr.width || 0, Math.min(bdr.width || 0, window.innerWidth || 0)));
          const contentH = Math.round(Math.max(rr.height || 0, rootEl.scrollHeight || 0));
          const hasText = ((bd.innerText || '').trim().length > 0) || Boolean(bd.querySelector('button,input,select,a,svg,img'));
          return { contentW, contentH, vw: Math.round(window.innerWidth || 0), hasText };
        } catch {
          return null;
        }
      })()`).then((m) => {
        if (!m || !m.hasText || state.extPopupView !== view || pwc.isDestroyed()) return;
        const cw = Number(m.contentW) || 0;
        const ch = Number(m.contentH) || 0;
        if (cw < 160 || ch < 80) return;
        contentMeasured = true;
        // Scale fixed-width popups (e.g., 316px Immersive Translate) to fill the 360px Panvo popup cleanly
        if (cw >= 180 && cw <= 560 && Math.abs(cw - UNIFIED_POPUP_W) > 6) {
          contentScale = Math.max(0.75, Math.min(1.28, UNIFIED_POPUP_W / cw));
        } else {
          contentScale = 1;
        }
        const scaledH = Math.ceil(ch * contentScale) + 4;
        targetContentH = Math.max(300, Math.min(UNIFIED_POPUP_H, scaledH));
        place(UNIFIED_POPUP_W, targetContentH, true, false);
      }).catch(() => {});
    };
    if (!useHostShell) {
      pwc.on('dom-ready', () => {
        applyNormalPopupAdaptCss();
      });
    }
    let museRevealPoll = null;
    const stopMuseRevealPoll = () => { if (museRevealPoll) { clearInterval(museRevealPoll); museRevealPoll = null; } };
    if (isMuseShell) {
      logger.info(`[muse-timing] start prewarm=${!!prewarm} url=${targetUrl}`);
      pwc.once('dom-ready', () => {
        logger.info(`[muse-timing] dom-ready +${Date.now() - museBootAt}ms prewarm=${!!prewarm}`);
        applyMuseShellCss();
        applyMuseZoom();
        fitSize(false);
      });
      pwc.once('destroyed', stopMuseRevealPoll);
      museRevealPoll = setInterval(() => {
        if (shown || (state.extPopupPrewarmed && state.extPopupContentReady) || state.extPopupView !== view || pwc.isDestroyed()) { stopMuseRevealPoll(); return; }
        fitSize(false);
      }, 90);
    }
    let museBlankRetries = 0;
    let museBlankRetryTimer = null;
    pwc.once('destroyed', () => {
      if (museBlankRetryTimer) { clearTimeout(museBlankRetryTimer); museBlankRetryTimer = null; }
    });
    pwc.on('did-finish-load', () => {
      if (!useHostShell) {
        applyNormalPopupAdaptCss();
        setTimeout(() => matchNormalPopupToWindowOnce(), 120);
        setTimeout(() => matchNormalPopupToWindowOnce(), 480);
      }
      if (isMuseShell) {
        logger.info(`[muse-timing] did-finish-load +${Date.now() - museBootAt}ms prewarm=${!!prewarm}`);
        applyMuseZoom();
        applyMuseShellCss();
        startMuseAttachWatch();
        syncMuseLanguage();
        if (ctx._museAllowSubFrame === false) {
          pwc.executeJavaScript(`document.documentElement.classList.add('__panvo_muse_unauth')`).catch(() => {});
          setTimeout(() => {
            if (state.extPopupView !== view || pwc.isDestroyed()) return;
            fitSize(false);
          }, 40);
        }
        if (museBlankRetries < 1) {
          if (museBlankRetryTimer) clearTimeout(museBlankRetryTimer);
          museBlankRetryTimer = setTimeout(() => {
            museBlankRetryTimer = null;
            if (state.extPopupView !== view || pwc.isDestroyed() || pwc.isLoading()) return;
            pwc.executeJavaScript(`(() => {
              const root = document.getElementById('root');
              if (!root) return false;
              if (root.querySelector('iframe.panel-frame, .panel-chat')) return false;
              const welcome = root.querySelector('.welcome');
              if (welcome && getComputedStyle(welcome).display !== 'none' && welcome.getBoundingClientRect().height > 20) return false;
              const txt = (root.innerText || '').trim();
              return txt.length === 0;
            })()`).then(isBlank => {
              if (isBlank && state.extPopupView === view && !pwc.isDestroyed() && !pwc.isLoading() && museBlankRetries < 1) {
                museBlankRetries++;
                try { pwc.reload(); } catch {}
              }
            }).catch(() => {});
          }, 12000);
        }
      }
      setTimeout(() => fitSize(true), 40);
      setTimeout(() => fitSize(false), 320);
    });
    if (isMuseShell) {
      if (!prewarm && state.extShellView && !state.extShellView.webContents.isDestroyed()) {
        state.extShellView.setVisible(true);
        try { ctx.win.contentView.addChildView(state.extShellView); } catch {}
      }
      ctx._museAllowSubFrame = true;
      setMuseShellState('loading');
      const slowCheckTimer = setTimeout(() => {
        if (state.extPopupView !== view || pwc.isDestroyed() || museContentLogged) return;
        pwc.executeJavaScript(`(() => {
          const root = document.getElementById('root');
          const fr = document.querySelector('iframe.panel-frame');
          const chat = document.querySelector('.panel-chat');
          return {
            url: location.href,
            hasRoot: Boolean(root),
            rootLen: (root?.innerText || '').trim().length,
            hasChat: Boolean(chat),
            ready: chat?.getAttribute('data-ready') || '',
            hasFrame: Boolean(fr),
            frameSrc: fr?.getAttribute('src') || '',
          };
        })()`).then(diag => {
          logger.info(`[muse-timing] slow-check +${Date.now() - museBootAt}ms ${JSON.stringify(diag)}`);
        }).catch(() => {});
        if (!shown && state.extShellView?.webContents && !state.extShellView.webContents.isDestroyed()) {
          const slowMsg = getSidePanelShellStrings(ctx.store?.settings?.language).slowTimeoutHint;
          state.extShellView.webContents.executeJavaScript(`window.__setMuseLoadingSlow?.(true, ${JSON.stringify(slowMsg)})`).catch(() => {});
        }
      }, 5000);
      pwc.once('destroyed', () => clearTimeout(slowCheckTimer));
      if (bindCmdChannel) ensureCmdChannelReady();
      pwc.loadURL(targetUrl).catch(() => { clearTimeout(slowCheckTimer); reveal(); });
    } else {
      if (useHostShell) {
        const applySidePanelHostAdapt = () => {
          if (pwc.isDestroyed()) return;
          pwc.insertCSS(SIDE_PANEL_FULLBLEED_CSS + SHELL_BOTTOM_ROUND_CSS).catch(() => {});
          pwc.executeJavaScript(SIDE_PANEL_DE_INERT_JS).catch(() => {});
        };
        pwc.on('dom-ready', applySidePanelHostAdapt);
        pwc.on('did-finish-load', applySidePanelHostAdapt);
        pwc.on('did-frame-finish-load', applySidePanelHostAdapt);
        if (state.extShellView && !state.extShellView.webContents.isDestroyed()) {
          setMuseShellState('loading');
          state.extShellView.setVisible(true);
          try { ctx.win.contentView.addChildView(state.extShellView); } catch {}
        }
      } else if (!bindCmdChannel && wc && !wc.isDestroyed()) {
        pwc.once('dom-ready', () => {
          if (state.extPopupView === view && !wc.isDestroyed()) {
            syncChromeExtsActiveTab(wc, t, false);
          }
        });
      }
      pwc.loadURL(targetUrl).catch(() => reveal());
    }
    return true;
  }


  function syncMuseLanguage(langOverride) {
    const lang = String(langOverride || ctx.store?.settings?.language || 'zh-CN');
    const t = getSidePanelShellStrings(lang);
    if (state.extShellView?.webContents && !state.extShellView.webContents.isDestroyed()) {
      state.extShellView.webContents.executeJavaScript(`window.__setShellLang?.(${JSON.stringify(t)})`).catch(() => {});
    }
    if (state.extPopupFrameView?.webContents && !state.extPopupFrameView.webContents.isDestroyed()) {
      state.extPopupFrameView.webContents.executeJavaScript(`window.__setPopupLang?.(${JSON.stringify(t)})`).catch(() => {});
    }
    if (state.extPopupView?.webContents && !state.extPopupView.webContents.isDestroyed()) {
      state.extPopupView.webContents.executeJavaScript(`try { chrome?.storage?.local?.set?.({ 'panvo.lang': ${JSON.stringify(lang)} }); } catch {}`).catch(() => {});
    }
    refreshAllMuseHuds(ctx, lang);
  }
  function openMuseDrawer() {
    return toggleExtDrawer({ forceOpen: true, allowWhenDisabled: true });
  }
  function getMuseDrawerWidth() {
    const b = ctx.win && !ctx.win.isDestroyed() ? ctx.win.getContentBounds() : { width: 1280 };
    const w = Math.max(480, Number(b?.width) || 1280);
    return state.extDrawerCompact
      ? Math.max(300, Math.min(332, Math.round(w * 0.23), w - 24))
      : Math.max(360, Math.min(410, Math.round(w * 0.30), w - 24));
  }
  function getMuseDrawerBounds() {
    const b = ctx.win && !ctx.win.isDestroyed() ? ctx.win.getContentBounds() : { width: 1280, height: 800 };
    let rect = null;
    if (state.extShellView && !state.extShellView.webContents.isDestroyed() && state.extPopupView && !state.extPopupMinimized) {
      try {
        const live = getExtShellLogicalBounds();
        if (live && live.width > 120) rect = live;
      } catch {}
    }
    if (!rect) rect = getExtDrawerBounds(b);
    return {
      x: rect.x,
      y: rect.y,
      width: rect.width,
      height: rect.height,
      rightOffset: Math.max(0, b.width - rect.x),
    };
  }
  function applyMuseUiConfig(cfg = {}) {
    const museExt = findMuseExtension();
    const museActive = typeof ctx.isMuseAssistantEnabled === 'function'
      ? ctx.isMuseAssistantEnabled(cfg, museExt?.id || '')
      : Boolean(cfg.enabled !== false && cfg.configured);
    if (cfg.enabled === false || !museActive) {
      if (cfg.enabled === false || (state.extPopupView && (ctx.extPopupMeta?.isMuse || state.extPopupPrewarmed))) {
        closeExtPopupView();
      }
    } else if (museExt && !state.extPopupView) {
      try { state.hooks.prewarmMuseDrawer?.(); } catch {}
    }
    state.extDrawerCompact = cfg.defaultSize !== 'standard';
    const isHostShellActive = Boolean(state.extPopupPinned || ctx.extPopupMeta?.isMuse || ctx.extPopupMeta?.isSidePanel);
    if (isHostShellActive && state.extPopupView && !state.extPopupMinimized && !state.extPopupView.webContents.isDestroyed()) {
      try { applyMuseZoom(); } catch {}
      try { positionExtDrawer(); } catch {}
    }
    if (state.extShellView && !state.extShellView.webContents.isDestroyed()) {
      const badge = formatMuseAccelBadge(cfg.shortcut || 'Alt+Shift+M');
      state.extShellView.webContents.executeJavaScript(`window.__setMuseShortcut?.(${JSON.stringify(badge)})`).catch(() => {});
    }
    if (ctx.extPopupMeta?.isMuse && state.extPopupView && !state.extPopupView.webContents.isDestroyed()) {
      try {
        const flag = cfg.hideInnerStatusBar !== false ? 'true' : 'false';
        state.extPopupView.webContents.executeJavaScript(`document.documentElement.classList.toggle('__panvo_hide_panel_bar', ${flag})`).catch(() => {});
        const frames = state.extPopupView.webContents.mainFrame?.framesInSubtree || [];
        for (const f of frames) {
          if (f && !f.isDestroyed() && state.MUSE_HOST_RE.test(String(f.url || ''))) {
            f.executeJavaScript(`window.__panvoSetHideStatusBar?.(${flag})`).catch(() => {});
          }
        }
      } catch {}
    }
    if (state.extAvatarView && !state.extAvatarView.webContents.isDestroyed()) state.hooks.updateExtAvatarImage?.();
    try { ctx.buildMenu?.(); } catch {}
  }

  function getMuseOverlayViews() {
    return [state.extShellView, state.extPopupFrameView, state.extPopupView, state.extAvatarView].filter(Boolean);
  }
  function hasFocusedExtPopup() {
    return !!(state.extPopupView && !state.extPopupMinimized && !state.extPopupPrewarmed && !state.extPopupView.webContents.isDestroyed() && state.extPopupView.webContents.isFocused());
  }
  function focusExtPopupIfAlive() {
    if (state.extPopupView && !state.extPopupMinimized && !state.extPopupPrewarmed && !state.extPopupView.webContents.isDestroyed()) {
      try { state.extPopupView.webContents.focus(); } catch {}
    }
  }
  function repositionMuseViews() {
    if ((state.extPopupPinned && state.extPopupView && !state.extPopupMinimized) || (state.extShellGuideMode && state.extShellView)) positionExtDrawer();
    if (!state.extPopupPinned && state.extPopupView && !state.extPopupMinimized && typeof state.extPopupView._repositionNormalPopup === 'function') {
      state.extPopupView._repositionNormalPopup();
    }
    if (state.extPopupMinimized) state.hooks.positionExtAvatar?.();
  }
  function followExtPopupBounds(winId, rect) {
    if (state.extPopupPinned || !state.extPopupView || state.extPopupMinimized) return;
    if (!ctx.extPopupMeta || String(ctx.extPopupMeta.winId) !== String(winId)) return;
    if (typeof state.extPopupView._followNormalPopupBounds === 'function') {
      state.extPopupView._followNormalPopupBounds(rect);
    }
  }
  function resetMuseViewsOnMainClosed() {
    stopExtDrawerDrag();
    state.hooks.stopExtAvatarDrag?.(false);
    state.hooks.cancelExtMorph?.();
    state.hooks.stopMuseOrbPoll?.({ teardownObserver: false });
    state.extDrawerPos = null;
    state.extShellGuideMode = false;
    state.activeSidePanelMeta = null;
    state.extPopupMinimized = false;
    state.extPopupPrewarmed = false;
    for (const v of [state.extShellView, state.extPopupFrameView, state.extPopupView, state.extAvatarView, state.extMorphView, ctx.cmdChannelView]) {
      if (!v) continue;
      if (typeof v.isDestroyed === 'function') {
        try { if (!v.isDestroyed()) v.destroy(); } catch {}
      } else if (v.webContents && !v.webContents.isDestroyed()) {
        try { v.webContents.destroy(); } catch {}
      }
    }
    state.extShellView = null;
    state.extPopupFrameView = null;
    state.extPopupView = null;
    state.extAvatarView = null;
    state.extMorphView = null;
    state.extMorphReady = false;
    ctx.extPopupView = null;
    ctx.cmdChannelView = null;
  }
  function closeUnpinnedExtPopup() {
    if (!state.extPopupPinned) closeExtPopupView({ animate: true });
  }
  function syncMuseTheme(dark) {
    if (state.extShellView?.webContents && !state.extShellView.webContents.isDestroyed()) {
      state.extShellView.webContents.executeJavaScript(`document.body.classList.toggle('dark', ${dark ? 'true' : 'false'})`).catch(() => {});
    }
    if (state.extPopupFrameView?.webContents && !state.extPopupFrameView.webContents.isDestroyed()) {
      state.extPopupFrameView.webContents.executeJavaScript(`document.body.classList.toggle('dark', ${dark ? 'true' : 'false'})`).catch(() => {});
    }
    if (state.extPopupView && !state.extPopupView.webContents.isDestroyed() && !ctx.extPopupMeta?.isMuse && !ctx.extPopupMeta?.isSidePanel) {
      try { state.extPopupView.setBackgroundColor(dark ? '#1e2028' : '#ffffff'); } catch {}
    }
    if (state.extAvatarView?.webContents && !state.extAvatarView.webContents.isDestroyed()) {
      state.extAvatarView.webContents.executeJavaScript(`document.body.classList.toggle('dark', ${dark ? 'true' : 'false'})`).catch(() => {});
    }
  }

  function syncActiveTabForExt(winId = null, extId = '', opts = {}) {
    const id = String(extId || '').trim();
    if (id && typeof ctx.isIsolatedAiExtension === 'function' && ctx.isIsolatedAiExtension(id)) {
      const asstCtx = ctx.resolveAssistantContext?.(id) || null;
      const wantPid = String(asstCtx?.profileId || '').trim();
      const wantOwner = String(asstCtx?.ownerClientId || '').trim().toLowerCase();
      let best = null;
      for (const [, entry] of (ctx.wins?.entries?.() || [])) {
        if (!entry || entry.sleeping || !entry.aiManaged) continue;
        const wc = entry.view?.webContents;
        if (!wc || wc.isDestroyed()) continue;
        const matchPid = wantPid && entry.profileId === wantPid;
        const matchOwner = wantOwner && String(entry.aiOwnerClientId || '').toLowerCase() === wantOwner;
        if (!matchPid && !matchOwner) continue;
        if (!best || (Number(entry.lastActiveAt) || 0) > (Number(best.lastActiveAt) || 0)) {
          best = entry;
        }
      }
      if (!best && opts?.allowProvision !== false && typeof ctx.ensureIsolatedAiBlankTab === 'function') {
        const created = ctx.ensureIsolatedAiBlankTab(id);
        if (created?.entry) best = created.entry;
      }
      const bwc = best?.view?.webContents;
      if (!bwc || bwc.isDestroyed()) return { tabId: -1, wc: null, entry: null };
      syncChromeExtsActiveTab(bwc, best, false);
      return { tabId: bwc.id, wc: bwc, entry: best };
    }
    const targetHit = resolveNormalPopupTarget(winId);
    const entry = targetHit?.entry || null;
    const wc = entry?.view?.webContents;
    if (!wc || wc.isDestroyed()) return { tabId: -1, wc: null, entry: null };
    syncChromeExtsActiveTab(wc, entry, false);
    return { tabId: wc.id, wc, entry };
  }

  return {
    closeExtPopupView,
    dismissExtPopupView,
    openExtPopupView,
    openExtSidePanel,
    syncActiveTabForExt,
    listSidePanelExtensions,
    onExtSidePanelToggleChanged,
    findMuseExtension,
    toggleExtDrawer,
    openMuseDrawer,
    setMuseShellState,
    syncExtShellHeader,
    getExtDrawerBounds,
    positionExtDrawer,
    getMuseDrawerWidth,
    getMuseDrawerBounds,
    syncMuseLanguage,
    applyMuseUiConfig,
    getMuseOverlayViews,
    hasFocusedExtPopup,
    focusExtPopupIfAlive,
    stopExtDrawerDrag,
    repositionMuseViews,
    followExtPopupBounds,
    resetMuseViewsOnMainClosed,
    closeUnpinnedExtPopup,
    syncMuseTheme,
  };
}

module.exports = { initExtSidePanel };

'use strict';

// Unified Window Surface & Container Abstraction for Panvo.
// Manages AI window placement ('desktop' | 'drawer', extensible to future canvas/element containers),
// off-main-window hidden host surface for PiP/drawer AI windows (always 1280x800 @ zoom=1.0),
// throttled PiP preview frame pushing, viewport-preserving sleep/wake fallback,
// per-window wake reference counting (screenshot race guard),
// and multi-monitor desktop bounds clamping on restore.

let electronBrowserWindow = null;
try {
  const electron = require('electron');
  if (electron && typeof electron.BrowserWindow === 'function') {
    electronBrowserWindow = electron.BrowserWindow;
  }
} catch {}

const VALID_LOCATIONS = new Set(['desktop', 'drawer']);
const DEFAULT_LOGICAL_BOUNDS = Object.freeze({ x: 0, y: 0, width: 1280, height: 800 });
const crypto = require('crypto');
const PIP_PREVIEW_MAX_W = 520;
const PIP_PREVIEW_JPEG_QUALITY = 72;
const MIN_PIP_W = 220;
const MIN_PIP_H = 140;
const TOPBAR_MARGIN = 48;
const DOCK_MARGIN = 88;
const EDGE_MARGIN = 12;

function normalizeLocation(loc, fallback = 'desktop') {
  const s = String(loc || '').trim().toLowerCase();
  return VALID_LOCATIONS.has(s) ? s : fallback;
}

function isValidBounds(b) {
  return !!(
    b &&
    typeof b === 'object' &&
    Number.isFinite(Number(b.width)) &&
    Number.isFinite(Number(b.height)) &&
    Number(b.width) >= 120 &&
    Number(b.height) >= 80
  );
}

function isNormalLogicalBounds(b) {
  return !!(isValidBounds(b) && Number(b.width) >= 600 && Number(b.height) >= 400);
}

function isPipDesktopBounds(b) {
  return !!(isValidBounds(b) && Number(b.width) < 500 && Number(b.height) < 460);
}

function clampDesktopBounds(bounds, viewport) {
  if (!bounds || typeof bounds !== 'object') return null;
  const vpW = Math.max(400, Math.round(Number(viewport?.width) || 1440));
  const vpH = Math.max(320, Math.round(Number(viewport?.height) || 900));
  const availW = Math.max(MIN_PIP_W, vpW - EDGE_MARGIN * 2);
  const availH = Math.max(MIN_PIP_H, vpH - TOPBAR_MARGIN - DOCK_MARGIN);

  const rawW = Math.round(Number(bounds.width) || 340);
  const rawH = Math.round(Number(bounds.height) || 240);
  const width = Math.max(MIN_PIP_W, Math.min(availW, 420, rawW));
  const height = Math.max(MIN_PIP_H, Math.min(availH, 480, rawH));

  const minX = EDGE_MARGIN;
  const maxX = Math.max(minX, vpW - width - EDGE_MARGIN);
  const minY = TOPBAR_MARGIN;
  const maxY = Math.max(minY, vpH - height - DOCK_MARGIN);

  const rawX = Number.isFinite(Number(bounds.x)) ? Math.round(Number(bounds.x)) : maxX;
  const rawY = Number.isFinite(Number(bounds.y)) ? Math.round(Number(bounds.y)) : minY;

  return {
    x: Math.max(minX, Math.min(maxX, rawX)),
    y: Math.max(minY, Math.min(maxY, rawY)),
    width,
    height,
  };
}

function createWindowSurface(deps) {
  const {
    wins,
    getMainWin,
    getConfig,
    saveStore,
    emitToRenderer,
    raiseSystemOverlays,
    hasFocusedExtPopup,
    sendState,
    hasPendingTakeover,
    resolveTakeoverByWinId,
    logger,
  } = deps;

  const BrowserWindowCtor = deps.BrowserWindow !== undefined ? deps.BrowserWindow : electronBrowserWindow;
  const wakeLocks = new Map(); // winId -> active silent wake ref-count
  const resolvingTakeover = new Set();
  const previewTimers = new Map(); // winId -> debounce timer
  const previewInFlight = new Set(); // winId currently capturing preview
  const lastPreviewHash = new Map(); // winId -> sha1 hash of last emitted preview
  let hostWin = null;

  function getViewportSize() {
    try {
      const mw = getMainWin?.();
      if (mw && !mw.isDestroyed() && typeof mw.getContentBounds === 'function') {
        const cb = mw.getContentBounds();
        if (cb && cb.width > 0 && cb.height > 0) return { width: cb.width, height: cb.height };
      }
    } catch {}
    return { width: 1440, height: 900 };
  }

  function getWakeCount(winId) {
    return wakeLocks.get(Number(winId)) || 0;
  }

  function isHostAvailable() {
    return typeof BrowserWindowCtor === 'function';
  }

  function getHostWindow() {
    if (hostWin && !hostWin.isDestroyed?.()) return hostWin;
    hostWin = null;
    return null;
  }

  function ensureHostWindow() {
    const existing = getHostWindow();
    if (existing) return existing;
    if (!isHostAvailable()) return null;
    try {
      const win = new BrowserWindowCtor({
        width: DEFAULT_LOGICAL_BOUNDS.width,
        height: DEFAULT_LOGICAL_BOUNDS.height,
        x: 0,
        y: 0,
        title: '',
        show: false,
        frame: false,
        transparent: true,
        hasShadow: false,
        focusable: false,
        skipTaskbar: true,
        hiddenInMissionControl: true,
        excludedFromShownWindowsMenu: true,
        resizable: false,
        movable: false,
        minimizable: false,
        maximizable: false,
        closable: false,
        acceptFirstMouse: false,
        enableLargerThanScreen: true,
        webPreferences: {
          backgroundThrottling: false,
        },
      });
      win._panvoAiHost = true;
      win._panvoInternalHidden = true;
      try { if (typeof win.setOpacity === 'function') win.setOpacity(0); } catch {}
      try { if (typeof win.setIgnoreMouseEvents === 'function') win.setIgnoreMouseEvents(true); } catch {}
      try { if (typeof win.setFocusable === 'function') win.setFocusable(false); } catch {}
      try { if (typeof win.setSkipTaskbar === 'function') win.setSkipTaskbar(true); } catch {}
      try { if (typeof win.setHiddenInMissionControl === 'function') win.setHiddenInMissionControl(true); } catch {}
      try {
        if (typeof win.showInactive === 'function') win.showInactive();
        else if (typeof win.show === 'function') win.show();
      } catch {}
      try {
        if (typeof win.on === 'function') {
          win.on('closed', () => {
            if (hostWin === win) hostWin = null;
          });
        }
      } catch {}
      hostWin = win;
      return hostWin;
    } catch (err) {
      logger?.warn?.('mcp', 'Failed to create hidden AI host window, falling back to main window', {
        error: String(err?.message || err),
      });
      return null;
    }
  }

  function destroyHostWindow() {
    for (const timer of previewTimers.values()) clearTimeout(timer);
    previewTimers.clear();
    previewInFlight.clear();
    lastPreviewHash.clear();
    const hw = getHostWindow();
    hostWin = null;
    if (!hw) return;
    try {
      for (const [, t] of wins.entries()) {
        if (t && t.aiInHost) {
          try { if (t.view) hw.contentView?.removeChildView?.(t.view); } catch {}
          t.aiInHost = false;
        }
      }
    } catch {}
    try {
      if (typeof hw.destroy === 'function') hw.destroy();
      else if (typeof hw.close === 'function') hw.close();
    } catch {}
  }

  function shouldUseHost(t) {
    return !!(t && t.aiManaged && !t._closed && (t.aiLocation === 'drawer' || t.aiPip !== false));
  }

  function resolveNormalLogicalBounds(t) {
    if (isNormalLogicalBounds(t?.aiLogicalBounds)) {
      return {
        x: 0,
        y: 0,
        width: Math.round(t.aiLogicalBounds.width),
        height: Math.round(t.aiLogicalBounds.height),
      };
    }
    if (isNormalLogicalBounds(t?.bounds)) {
      return {
        x: 0,
        y: 0,
        width: Math.round(t.bounds.width),
        height: Math.round(t.bounds.height),
      };
    }
    return { ...DEFAULT_LOGICAL_BOUNDS };
  }

  function setViewThrottling(t, shouldThrottle) {
    const wc = t?.view?.webContents;
    if (!wc || wc.isDestroyed?.()) return;
    try {
      if (typeof wc.setBackgroundThrottling === 'function') wc.setBackgroundThrottling(!!shouldThrottle);
    } catch {}
  }

  function shouldThrottleHostedView(t) {
    if (!t || t._closed || !t.aiInHost) return false;
    if (t.loading || t.humanTakeover || t.audible) return false;
    return getWakeCount(t.id) === 0;
  }

  function ensureNormalZoom(t) {
    const wc = t?.view?.webContents;
    if (!wc || wc.isDestroyed?.()) return false;
    const expectedZoom = Math.min(2.5, Math.max(0.5, Number(t.aiNormalZoom) || 1));
    t.zoom = expectedZoom;
    t.effectiveZoom = expectedZoom;
    try {
      const curZoom = typeof wc.getZoomFactor === 'function' ? (Number(wc.getZoomFactor()) || 1) : 1;
      if (Math.abs(curZoom - expectedZoom) >= 0.01 && typeof wc.setZoomFactor === 'function') {
        wc.setZoomFactor(expectedZoom);
        return true;
      }
    } catch {}
    return false;
  }

  function mountToHost(t) {
    if (!t || t._closed || !t.view) return false;
    const hw = ensureHostWindow();
    if (!hw || !hw.contentView || typeof hw.contentView.addChildView !== 'function') return false;
    clearTimeout(t._aiPipZoomTimer);
    clearTimeout(t._aiZoomFallbackTimer);
    clearTimeout(t.fitTimer);
    clearTimeout(t.fitTimer2);
    clearTimeout(t.autoModeTimer);

    const logical = resolveNormalLogicalBounds(t);
    t.aiLogicalBounds = { ...logical };

    const mw = getMainWin?.();
    if (mw && !mw.isDestroyed?.() && mw.contentView && typeof mw.contentView.removeChildView === 'function') {
      try { mw.contentView.removeChildView(t.view); } catch {}
    }
    try { hw.contentView.addChildView(t.view); } catch {}
    try {
      if (typeof t.view.setBounds === 'function') {
        t.view.setBounds({ x: 0, y: 0, width: logical.width, height: logical.height });
      }
    } catch {}
    try {
      if (typeof t.view.setVisible === 'function') t.view.setVisible(true);
    } catch {}

    t.bounds = { x: 0, y: 0, width: logical.width, height: logical.height };
    t.aiInHost = true;
    t.visible = true;
    ensureNormalZoom(t);
    setViewThrottling(t, shouldThrottleHostedView(t));
    return true;
  }

  function unmountFromHost(t, opts = {}) {
    if (!t || !t.view) return false;
    const wasInHost = !!t.aiInHost;
    const hw = getHostWindow();
    if (hw && hw.contentView && typeof hw.contentView.removeChildView === 'function') {
      try { hw.contentView.removeChildView(t.view); } catch {}
    }
    t.aiInHost = false;
    lastPreviewHash.delete(Number(t.id));
    if (!t._closed) setViewThrottling(t, false);
    if (!opts.skipAddToMain && !t._closed) {
      const mw = getMainWin?.();
      if (mw && !mw.isDestroyed?.() && mw.contentView && typeof mw.contentView.addChildView === 'function') {
        try {
          if (opts.silent) mw.contentView.addChildView(t.view, 0);
          else mw.contentView.addChildView(t.view);
        } catch {
          try { mw.contentView.addChildView(t.view); } catch {}
        }
      }
    }
    return wasInHost;
  }

  async function capturePipPreview(winId, opts = {}) {
    const id = Number(winId);
    const t = wins.get(id);
    if (!t || t._closed || !t.aiManaged || !t.aiInHost || !t.aiPip || t.aiLocation === 'drawer') return false;
    const wc = t.view?.webContents;
    if (!wc || wc.isDestroyed?.() || typeof wc.capturePage !== 'function') return false;
    if (previewInFlight.has(id)) return false;
    previewInFlight.add(id);
    try {
      let img = await wc.capturePage();
      if (!img || (typeof img.isEmpty === 'function' && img.isEmpty())) return false;
      const sz = typeof img.getSize === 'function' ? img.getSize() : { width: 0, height: 0 };
      if (!sz || sz.width <= 0 || sz.height <= 0) return false;
      if (sz.width > PIP_PREVIEW_MAX_W && typeof img.resize === 'function') {
        img = img.resize({ width: PIP_PREVIEW_MAX_W, quality: 'good' });
      }
      const buf = typeof img.toJPEG === 'function'
        ? img.toJPEG(PIP_PREVIEW_JPEG_QUALITY)
        : (typeof img.toPNG === 'function' ? img.toPNG() : null);
      if (!buf || !buf.length) return false;
      const cur = wins.get(id);
      if (!cur || cur._closed || !cur.aiInHost || !cur.aiPip || cur.aiLocation === 'drawer') return false;
      const hash = crypto.createHash('sha1').update(buf).digest('hex');
      if (!opts.force && lastPreviewHash.get(id) === hash) return false;
      lastPreviewHash.set(id, hash);
      const mime = typeof img.toJPEG === 'function' ? 'image/jpeg' : 'image/png';
      const dataUrl = `data:${mime};base64,${buf.toString('base64')}`;
      emitToRenderer?.({
        type: 'ai-pip-frame',
        winId: id,
        dataUrl,
      });
      return true;
    } catch {
      return false;
    } finally {
      previewInFlight.delete(id);
    }
  }

  function schedulePipPreview(winId, delayMs = 120) {
    const id = Number(winId);
    const t = wins.get(id);
    if (!t || t._closed || !t.aiManaged || !t.aiInHost || !t.aiPip || t.aiLocation === 'drawer') return;
    const prev = previewTimers.get(id);
    if (prev) clearTimeout(prev);
    const timer = setTimeout(() => {
      previewTimers.delete(id);
      capturePipPreview(id).catch(() => {});
    }, Math.max(0, Number(delayMs) || 0));
    if (timer.unref) timer.unref();
    previewTimers.set(id, timer);
  }

  function syncHostPlacement(t, opts = {}) {
    if (!t || !t.aiManaged || t._closed) return false;
    if (shouldUseHost(t)) {
      const mounted = mountToHost(t);
      if (mounted) {
        if (t.aiLocation === 'drawer') {
          t.aiRendering = false;
        } else {
          t.aiRendering = true;
          schedulePipPreview(t.id, 80);
        }
        return true;
      }
      return false;
    }
    if (t.aiInHost) {
      unmountFromHost(t, opts);
    }
    return false;
  }

  function ensureLogicalBounds(t) {
    if (!t || !t.view) return;
    if (t.aiInHost) {
      const logical = resolveNormalLogicalBounds(t);
      t.aiLogicalBounds = { ...logical };
      if (!t.bounds || t.bounds.width !== logical.width || t.bounds.height !== logical.height) {
        t.bounds = { x: 0, y: 0, width: logical.width, height: logical.height };
        try {
          if (typeof t.view.setBounds === 'function') t.view.setBounds(t.bounds);
        } catch {}
      }
      ensureNormalZoom(t);
      return;
    }
    if (t.aiLocation === 'drawer') {
      if (isNormalLogicalBounds(t.bounds)) {
        t.aiLogicalBounds = {
          x: Math.round(t.bounds.x || 0),
          y: Math.round(t.bounds.y || 0),
          width: Math.round(t.bounds.width),
          height: Math.round(t.bounds.height),
        };
      } else {
        const fallback = isNormalLogicalBounds(t.aiLogicalBounds)
          ? t.aiLogicalBounds
          : { ...DEFAULT_LOGICAL_BOUNDS };
        t.aiLogicalBounds = { ...fallback };
        t.bounds = { ...fallback };
        try {
          if (typeof t.view.setBounds === 'function') t.view.setBounds(fallback);
        } catch {}
      }
      ensureNormalZoom(t);
      return;
    }
    if (isValidBounds(t.bounds)) {
      t.aiLogicalBounds = {
        x: Math.round(t.bounds.x || 0),
        y: Math.round(t.bounds.y || 0),
        width: Math.round(t.bounds.width),
        height: Math.round(t.bounds.height),
      };
      return;
    }
    const fallback = isValidBounds(t.aiLogicalBounds)
      ? t.aiLogicalBounds
      : { ...DEFAULT_LOGICAL_BOUNDS };
    t.aiLogicalBounds = { ...fallback };
    t.bounds = { ...fallback };
    try {
      if (typeof t.view.setBounds === 'function') t.view.setBounds(fallback);
    } catch {}
  }

  // Put an AI window into drawer state.
  // When hidden host window is available, the view stays mounted in the 1280x800@1.0x host
  // with active compositor rendering (zero screenshot failures & accurate hit-testing), while
  // t.aiRendering remains false to represent its non-desktop drawer UI state.
  // Falls back to setVisible(false) with logical bounds preserved when host is unavailable (e.g. unit tests).
  function applySleep(t) {
    if (!t || t._closed || !t.view) return;
    clearTimeout(t._aiPipZoomTimer);
    clearTimeout(t._aiZoomFallbackTimer);
    clearTimeout(t.fitTimer);
    clearTimeout(t.fitTimer2);
    clearTimeout(t.autoModeTimer);
    const wc = t.view.webContents;
    const wasFocused = !!(wc && !wc.isDestroyed() && typeof wc.isFocused === 'function' && wc.isFocused());
    if (mountToHost(t)) {
      t.aiRendering = false;
      lastPreviewHash.delete(Number(t.id));
    } else {
      ensureLogicalBounds(t);
      try {
        if (typeof t.view.setVisible === 'function') t.view.setVisible(false);
      } catch {}
      t.visible = false;
      t.aiRendering = false;
    }
    if (wasFocused && !hasFocusedExtPopup?.()) {
      try {
        const mw = getMainWin?.();
        const mwFocused = !!(mw && !mw.isDestroyed() && (typeof mw.isFocused !== 'function' || mw.isFocused()));
        if (mwFocused && mw.webContents && !mw.webContents.isDestroyed()) {
          mw.webContents.focus();
        }
      } catch {}
    }
  }

  function applyWake(t, opts = {}) {
    if (!t || t._closed || !t.view) return;
    // Desktop PiP windows stay mounted in the hidden host at 1280x800@1.0x and push preview frames
    // to the renderer card instead of shrinking the real WebContentsView to a tiny PiP card.
    if (t.aiLocation !== 'drawer' && t.aiPip !== false && !opts.forceMainWindow && mountToHost(t)) {
      t.aiRendering = true;
      lastPreviewHash.delete(Number(t.id));
      schedulePipPreview(t.id, 60);
      try { raiseSystemOverlays?.(); } catch {}
      return;
    }
    if (t.aiInHost) {
      unmountFromHost(t, { silent: !!opts.silent, skipAddToMain: true });
    }
    ensureLogicalBounds(t);
    const wc = t.view.webContents;
    if (wc && !wc.isDestroyed()) {
      try {
        if (typeof wc.setBackgroundThrottling === 'function') wc.setBackgroundThrottling(false);
      } catch {}
    }
    const doWake = () => {
      const mw = getMainWin?.();
      if (mw && !mw.isDestroyed() && mw.contentView && typeof mw.contentView.addChildView === 'function') {
        try {
          if (opts.silent) mw.contentView.addChildView(t.view, 0);
          else mw.contentView.addChildView(t.view);
        } catch {
          try { mw.contentView.addChildView(t.view); } catch {}
        }
      }
      try {
        if (typeof t.view.setVisible === 'function') t.view.setVisible(true);
      } catch {}
      t.visible = true;
      try { raiseSystemOverlays?.(); } catch {}
      t.aiRendering = true;
    };
    if (opts.silent && typeof deps.preserveFocusAcrossOverlayOp === 'function') {
      deps.preserveFocusAcrossOverlayOp(doWake, wc);
    } else {
      doWake();
    }
  }

  function initAiWindowSurface(t, opts = {}) {
    if (!t) return 'desktop';
    const cfg = getConfig ? getConfig() : {};
    const defaultLoc = normalizeLocation(cfg.defaultWindowLocation, 'desktop');
    const loc = normalizeLocation(opts.location, defaultLoc);
    t.aiLocation = loc;
    if (opts.desktopBounds && isPipDesktopBounds(opts.desktopBounds)) {
      t.aiDesktopBounds = clampDesktopBounds(opts.desktopBounds, getViewportSize());
    }
    if (loc === 'drawer') {
      applySleep(t);
    } else if (t.aiPip !== false && mountToHost(t)) {
      t.aiRendering = true;
      schedulePipPreview(t.id, 120);
    } else {
      t.aiRendering = true;
    }
    return loc;
  }

  function setLocation(winId, targetLocation, opts = {}) {
    const id = Number(winId);
    const t = wins.get(id);
    if (!t || !t.aiManaged || t._closed) {
      return { ok: false, error: `AI window ${winId} not found.` };
    }
    const loc = normalizeLocation(targetLocation, '');
    if (!loc) {
      return { ok: false, error: `Invalid location "${targetLocation}". Expected "desktop" or "drawer".` };
    }

    const prevLocation = t.aiLocation || 'desktop';
    const isTemporary = !!opts.temporary;
    if (opts.desktopBounds === null) {
      t.aiDesktopBounds = null;
    } else if (!isTemporary && t.aiPip !== false && opts.desktopBounds && isValidBounds(opts.desktopBounds)) {
      t.aiDesktopBounds = {
        x: Math.round(Number(opts.desktopBounds.x) || 0),
        y: Math.round(Number(opts.desktopBounds.y) || 0),
        width: Math.round(Number(opts.desktopBounds.width)),
        height: Math.round(Number(opts.desktopBounds.height)),
      };
    }

    if (loc === 'desktop') {
      if (isTemporary) {
        if (prevLocation === 'drawer' || t.aiReturnLocation === 'drawer') {
          t.aiReturnLocation = 'drawer';
        }
      } else {
        t.aiReturnLocation = null;
      }
    } else {
      t.aiReturnLocation = null;
    }

    t.aiLocation = loc;
    let clampedBounds = null;
    if (loc === 'drawer') {
      t.aiPip = true;
      if (!hasPendingTakeover?.(id)) {
        t.humanTakeover = false;
      }
      // Only sleep immediately if no silent wake lock (e.g. screenshot) is active.
      if (getWakeCount(id) === 0) {
        applySleep(t);
      }
      try { raiseSystemOverlays?.(); } catch {}
    } else {
      clampedBounds = t.aiDesktopBounds ? clampDesktopBounds(t.aiDesktopBounds, getViewportSize()) : null;
      if (clampedBounds) t.aiDesktopBounds = clampedBounds;
      const keepSilent = !opts.fromRenderer && !t.humanTakeover && t.aiPip !== false;
      applyWake(t, { silent: keepSilent });
    }

    if (opts.emit !== false) {
      emitToRenderer?.({
        type: 'ai-window-location',
        winId: id,
        location: loc,
        prevLocation,
        returnLocation: t.aiReturnLocation || null,
        rendering: !!t.aiRendering,
        desktopBounds: clampedBounds || t.aiDesktopBounds || null,
        fromRenderer: !!opts.fromRenderer,
      });
    }
    sendState?.();
    return {
      ok: true,
      winId: id,
      location: loc,
      prevLocation,
      returnLocation: t.aiReturnLocation || null,
      rendering: !!t.aiRendering,
      desktopBounds: clampedBounds || t.aiDesktopBounds || null,
    };
  }

  function batchSetLocation(winIds, targetLocation, opts = {}) {
    const loc = normalizeLocation(targetLocation, '');
    if (!loc) return { ok: false, error: `Invalid location "${targetLocation}".`, results: [] };
    const ids = Array.isArray(winIds) ? winIds : [];
    const results = [];
    for (const rawId of ids) {
      const r = setLocation(rawId, loc, opts);
      results.push(r);
    }
    return { ok: true, location: loc, results };
  }

  // Per-window ref-counted silent wake wrapper for drawer-state screenshots & interactions.
  // When the view is already mounted in the hidden 1280x800@1.0x host window, it is actively
  // compositing with zero flicker and zero reparenting needed.
  async function withSilentWake(winId, fn) {
    const id = Number(winId);
    const t = wins.get(id);
    if (!t || !t.aiManaged || t._closed) {
      throw new Error(`AI window ${winId} not found.`);
    }
    const t0 = Date.now();
    if (t.aiInHost) {
      const prevCount = getWakeCount(id);
      wakeLocks.set(id, prevCount + 1);
      setViewThrottling(t, false);
      try {
        ensureLogicalBounds(t);
        const zoomAdjusted = ensureNormalZoom(t);
        const wc = t.view?.webContents;
        if (zoomAdjusted && wc && !wc.isDestroyed() && typeof wc.executeJavaScript === 'function') {
          await Promise.race([
            wc.executeJavaScript('new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))', true).catch(() => {}),
            new Promise(r => setTimeout(r, 120)),
          ]);
        }
        const wakeMs = Date.now() - t0;
        const result = await fn({ wakeMs, wasSleeping: false, inHost: true });
        return { result, wakeMs, wasSleeping: false, inHost: true };
      } finally {
        const curCount = Math.max(0, getWakeCount(id) - 1);
        if (curCount === 0) wakeLocks.delete(id);
        else wakeLocks.set(id, curCount);
        const cur = wins.get(id);
        if (cur && shouldThrottleHostedView(cur)) setViewThrottling(cur, true);
      }
    }
    const wasDrawerSleeping = (t.aiLocation === 'drawer') && !t.aiRendering;
    const prevCount = getWakeCount(id);
    wakeLocks.set(id, prevCount + 1);

    try {
      if (wasDrawerSleeping) {
        ensureLogicalBounds(t);
        applyWake(t, { silent: true, forceMainWindow: true });
        const wc = t.view?.webContents;
        if (wc && !wc.isDestroyed() && typeof wc.executeJavaScript === 'function') {
          await Promise.race([
            wc.executeJavaScript('new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))', true).catch(() => {}),
            new Promise(r => setTimeout(r, 160)),
          ]);
        }
      }
      const wakeMs = Date.now() - t0;
      const result = await fn({ wakeMs, wasSleeping: wasDrawerSleeping });
      return { result, wakeMs, wasSleeping: wasDrawerSleeping };
    } finally {
      const curCount = Math.max(0, getWakeCount(id) - 1);
      if (curCount === 0) wakeLocks.delete(id);
      else wakeLocks.set(id, curCount);

      // Re-check live state: ONLY return to sleep if STILL in drawer, no other wake lock active,
      // not closed, and not under human takeover.
      const cur = wins.get(id);
      if (cur && !cur._closed && cur.aiLocation === 'drawer' && curCount === 0 && !cur.humanTakeover) {
        applySleep(cur);
      }
      const totalMs = Date.now() - t0;
      if (wasDrawerSleeping) {
        logger?.debug?.('mcp', 'Drawer window silent wake completed', {
          winId: id,
          totalMs,
          finalLocation: cur?.aiLocation || 'closed',
          finalRendering: !!cur?.aiRendering,
        });
      }
    }
  }

  function snapshotActiveAiWindows(logicalUrlOf) {
    if (!getConfig || !saveStore) return [];
    const cfg = getConfig();
    const list = [];
    for (const [, t] of wins.entries()) {
      if (!t || !t.aiManaged || t._closed) continue;
      const wc = t.view?.webContents && !t.view.webContents.isDestroyed() ? t.view.webContents : null;
      const url = typeof logicalUrlOf === 'function' ? logicalUrlOf(t, wc) : (t.url || 'about:blank');
      const isBlank = !url || url === 'about:blank';
      if (isBlank && !t.aiAlias) continue;
      const title = (wc && typeof wc.getTitle === 'function' && wc.getTitle()) || t.title || '';
      const desktopBounds = isValidBounds(t.aiDesktopBounds) ? { ...t.aiDesktopBounds } : null;
      list.push({
        alias: t.aiAlias || '',
        url,
        title,
        mode: t.aiPip ? 'pip' : 'normal',
        location: normalizeLocation(t.aiLocation, 'desktop'),
        desktopBounds,
        clientId: t.aiOwnerClientId || 'default',
        clientName: t.aiOwnerClientName || '主令牌',
        partition: t.aiPartition || 'persist:cayo_ai_agent',
        profileId: t.profileId || '',
        savedAt: Date.now(),
      });
    }
    cfg.activeAiWindows = list.slice(0, 20);
    saveStore();
    return cfg.activeAiWindows;
  }

  function getRestorableActiveWindows(viewportOverride = null) {
    if (!getConfig) return [];
    const cfg = getConfig();
    const raw = Array.isArray(cfg.activeAiWindows) ? cfg.activeAiWindows : [];
    const vp = viewportOverride || getViewportSize();
    return raw.map(item => ({
      ...item,
      location: normalizeLocation(item?.location, 'desktop'),
      desktopBounds: isPipDesktopBounds(item?.desktopBounds) ? clampDesktopBounds(item.desktopBounds, vp) : null,
    }));
  }

  function onWindowClosed(winId, closedView = null) {
    const id = Number(winId);
    wakeLocks.delete(id);
    const timer = previewTimers.get(id);
    if (timer) {
      clearTimeout(timer);
      previewTimers.delete(id);
    }
    previewInFlight.delete(id);
    lastPreviewHash.delete(id);
    const t = wins.get(id);
    if (t && t.aiInHost) {
      unmountFromHost(t, { skipAddToMain: true });
    } else if (closedView) {
      const hw = getHostWindow();
      if (hw && hw.contentView && typeof hw.contentView.removeChildView === 'function') {
        try { hw.contentView.removeChildView(closedView); } catch {}
      }
    }
  }

  return {
    normalizeLocation,
    clampDesktopBounds,
    getWakeCount,
    getHostWindow,
    ensureHostWindow,
    destroyHostWindow,
    mountToHost,
    unmountFromHost,
    syncHostPlacement,
    schedulePipPreview,
    capturePipPreview,
    initAiWindowSurface,
    applySleep,
    applyWake,
    setLocation,
    batchSetLocation,
    withSilentWake,
    snapshotActiveAiWindows,
    getRestorableActiveWindows,
    onWindowClosed,
  };
}

module.exports = {
  createWindowSurface,
  normalizeLocation,
  clampDesktopBounds,
  DEFAULT_LOGICAL_BOUNDS,
};

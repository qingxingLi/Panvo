'use strict';

// Unified Window Surface & Container Abstraction for Panvo.
// Manages AI window placement ('desktop' | 'drawer', extensible to future canvas/element containers),
// viewport-preserving sleep/wake, per-window wake reference counting (screenshot race guard),
// and multi-monitor desktop bounds clamping on restore.

const VALID_LOCATIONS = new Set(['desktop', 'drawer']);
const DEFAULT_LOGICAL_BOUNDS = Object.freeze({ x: 0, y: 0, width: 1280, height: 800 });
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

function clampDesktopBounds(bounds, viewport) {
  if (!bounds || typeof bounds !== 'object') return null;
  const vpW = Math.max(400, Math.round(Number(viewport?.width) || 1440));
  const vpH = Math.max(320, Math.round(Number(viewport?.height) || 900));
  const availW = Math.max(MIN_PIP_W, vpW - EDGE_MARGIN * 2);
  const availH = Math.max(MIN_PIP_H, vpH - TOPBAR_MARGIN - DOCK_MARGIN);

  const rawW = Math.round(Number(bounds.width) || 340);
  const rawH = Math.round(Number(bounds.height) || 240);
  const width = Math.max(MIN_PIP_W, Math.min(availW, rawW));
  const height = Math.max(MIN_PIP_H, Math.min(availH, rawH));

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

  const wakeLocks = new Map(); // winId -> active silent wake ref-count
  const resolvingTakeover = new Set();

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

  function ensureLogicalBounds(t) {
    if (!t || !t.view) return;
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
      const wc = t.view.webContents;
      if (wc && !wc.isDestroyed()) {
        const expectedZoom = Math.min(2.5, Math.max(0.5, Number(t.aiNormalZoom) || 1));
        t.zoom = expectedZoom;
        t.effectiveZoom = expectedZoom;
        try {
          const curZoom = typeof wc.getZoomFactor === 'function' ? wc.getZoomFactor() : 1;
          if (Math.abs(curZoom - expectedZoom) >= 0.01 && typeof wc.setZoomFactor === 'function') {
            wc.setZoomFactor(expectedZoom);
          }
        } catch {}
      }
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

  // Put an AI window into non-rendering drawer sleep state.
  // CRITICAL: Never shrink bounds to 0x0 and never force setBackgroundThrottling(true),
  // so CDP getBoundingClientRect, browser_click, browser_scroll, and browser_wait stay reliable.
  function applySleep(t) {
    if (!t || t._closed || !t.view) return;
    clearTimeout(t._aiPipZoomTimer);
    clearTimeout(t._aiZoomFallbackTimer);
    clearTimeout(t.fitTimer);
    clearTimeout(t.fitTimer2);
    clearTimeout(t.autoModeTimer);
    ensureLogicalBounds(t);
    const wc = t.view.webContents;
    const wasFocused = !!(wc && !wc.isDestroyed() && typeof wc.isFocused === 'function' && wc.isFocused());
    try {
      if (typeof t.view.setVisible === 'function') t.view.setVisible(false);
    } catch {}
    t.visible = false;
    t.aiRendering = false;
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
    if (opts.desktopBounds && isValidBounds(opts.desktopBounds)) {
      t.aiDesktopBounds = clampDesktopBounds(opts.desktopBounds, getViewportSize());
    }
    if (loc === 'drawer') {
      applySleep(t);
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

  // Per-window ref-counted silent wake wrapper for drawer-state screenshots.
  // Prevents race conditions if the user drags the window to desktop or triggers takeover mid-screenshot.
  async function withSilentWake(winId, fn) {
    const id = Number(winId);
    const t = wins.get(id);
    if (!t || !t.aiManaged || t._closed) {
      throw new Error(`AI window ${winId} not found.`);
    }
    const t0 = Date.now();
    const wasDrawerSleeping = (t.aiLocation === 'drawer') && !t.aiRendering;
    const prevCount = getWakeCount(id);
    wakeLocks.set(id, prevCount + 1);

    try {
      if (wasDrawerSleeping) {
        ensureLogicalBounds(t);
        applyWake(t, { silent: true });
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
      desktopBounds: item?.desktopBounds ? clampDesktopBounds(item.desktopBounds, vp) : null,
    }));
  }

  function onWindowClosed(winId) {
    wakeLocks.delete(Number(winId));
  }

  return {
    normalizeLocation,
    clampDesktopBounds,
    getWakeCount,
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

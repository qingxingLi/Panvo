'use strict';
const { WebContentsView, screen, nativeTheme } = require('electron');
const logger = require('./logger');

function formatLinkPreviewUrl(rawUrl, maxLen = 320) {
  const raw = String(rawUrl || '').trim();
  if (!raw) return '';
  let display = raw;
  if (/^https?:\/\//i.test(raw)) {
    try { display = decodeURI(raw); } catch {}
  }
  display = display.replace(/[\r\n\t]+/g, ' ').trim();
  const limit = Math.max(32, Number(maxLen) || 320);
  if (display.length > limit) display = display.slice(0, limit - 1) + '…';
  return display;
}

function estimateLinkPreviewWidth(text, maxW = 520) {
  let w = 0;
  for (const ch of String(text || '')) {
    const code = ch.charCodeAt(0);
    w += code > 255 ? 11.8 : (/[A-ZMW@]/.test(ch) ? 7.8 : 6.5);
  }
  const cap = Math.max(120, Math.floor(Number(maxW) || 520));
  return Math.max(96, Math.min(cap, Math.ceil(w) + 26));
}

function estimateDockTipWidth(text) {
  let w = 0;
  for (const ch of String(text || '')) {
    const code = ch.charCodeAt(0);
    w += code > 255 ? 12.6 : (/[A-ZMW@]/.test(ch) ? 8.6 : 7.2);
  }
  return Math.max(56, Math.min(300, Math.ceil(w) + 46));
}

function estimateToastWidth(text) {
  let w = 0;
  for (const ch of String(text || '')) {
    const code = ch.charCodeAt(0);
    w += code > 255 ? 14.2 : (/[A-ZMW@]/.test(ch) ? 9.5 : 8.0);
  }
  return Math.max(108, Math.min(540, Math.ceil(w) + 84));
}

const HUD_HTML = `<!doctype html><html><head><meta charset="utf-8"><style>
  *{box-sizing:border-box;margin:0;padding:0;user-select:none}
  html,body{width:100%;height:100%;overflow:hidden;background:transparent;pointer-events:none;font-family:-apple-system,BlinkMacSystemFont,"SF Pro Text","Segoe UI Variable","Segoe UI","PingFang SC","Microsoft YaHei UI","Microsoft YaHei",sans-serif}
  #lp,#tip,#t{display:none}
  body[data-mode="linkPreview"] #lp{display:flex;width:100%;height:100%;align-items:center;padding:0 9px;border-radius:7px;font-size:11.5px;font-weight:500;line-height:1;
    background:rgba(255,255,255,.94);color:#2c2c2e;border:1px solid rgba(0,0,0,.1);box-shadow:0 3px 10px rgba(0,0,0,.12)}
  #lp span{display:block;width:100%;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
  body.dark[data-mode="linkPreview"] #lp{background:rgba(34,36,44,.95);color:#e5e5ea;border-color:rgba(255,255,255,.15);box-shadow:0 4px 14px rgba(0,0,0,.38)}

  body[data-mode="dockTip"]{display:flex;align-items:flex-end;justify-content:center;padding-bottom:8px}
  body[data-mode="dockTip"] #tip{display:block;position:relative;max-width:calc(100% - 16px);padding:5px 12px;border-radius:8px;font-size:12px;font-weight:500;line-height:1.3;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;
    background:rgba(255,255,255,.94);color:#1d1d1f;border:1px solid rgba(0,0,0,.1);box-shadow:0 6px 18px rgba(0,0,0,.16)}
  #tip::after{content:"";position:absolute;top:100%;left:50%;transform:translateX(-50%);border:5px solid transparent;border-top-color:rgba(255,255,255,.94);filter:drop-shadow(0 1px 0 rgba(0,0,0,.08))}
  body.dark[data-mode="dockTip"] #tip{background:rgba(36,38,46,.95);color:#f5f5f7;border-color:rgba(255,255,255,.16);box-shadow:0 8px 22px rgba(0,0,0,.42)}
  body.dark #tip::after{border-top-color:rgba(36,38,46,.95);filter:drop-shadow(0 1px 0 rgba(255,255,255,.14))}

  body[data-mode="toast"]{display:flex;align-items:center;justify-content:center}
  body[data-mode="toast"] #t{display:block;max-width:calc(100% - 28px);padding:10px 22px;border-radius:999px;font-size:13.5px;font-weight:500;line-height:1.3;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;
    background:linear-gradient(180deg,rgba(255,255,255,.94),rgba(242,245,250,.90));color:#1d1d1f;border:1px solid rgba(20,24,40,.11);
    box-shadow:0 12px 30px rgba(24,30,52,.18),0 3px 10px rgba(24,30,52,.08),inset 0 1px 0 rgba(255,255,255,.98);
    opacity:0;transform:translateY(10px) scale(.94);transition:opacity .2s ease,transform .32s cubic-bezier(.22,1.32,.36,1)}
  body[data-mode="toast"] #t.show{opacity:1;transform:translateY(0) scale(1)}
  body.dark[data-mode="toast"] #t{background:linear-gradient(180deg,rgba(46,48,58,.94),rgba(30,32,40,.92));color:#f5f5f7;border-color:rgba(255,255,255,.16);
    box-shadow:0 14px 36px rgba(0,0,0,.48),inset 0 1px 0 rgba(255,255,255,.2)}
</style></head><body><div id="lp"><span id="lp-txt"></span></div><div id="tip"></div><div id="t"></div><script>
  window.__setHud = (payload) => {
    const p = payload || {};
    const mode = String(p.mode || '');
    document.body.dataset.mode = mode;
    document.body.classList.toggle('dark', !!p.dark);
    const tEl = document.getElementById('t');
    if (mode === 'linkPreview') {
      if (tEl) tEl.classList.remove('show');
      const el = document.getElementById('lp-txt');
      if (el) el.textContent = String(p.text || '');
    } else if (mode === 'dockTip') {
      if (tEl) tEl.classList.remove('show');
      const el = document.getElementById('tip');
      if (el) el.textContent = String(p.text || '');
    } else if (mode === 'toast') {
      if (!tEl) return;
      if (typeof p.text === 'string') tEl.textContent = p.text;
      if (p.show) { tEl.classList.remove('show'); void tEl.offsetWidth; tEl.classList.add('show'); }
      else tEl.classList.remove('show');
    } else if (tEl) {
      tEl.classList.remove('show');
    }
  };
  window.__setHudDark = (dark) => {
    document.body.classList.toggle('dark', !!dark);
  };
</script></body></html>`;

function initHudOverlay(ctx) {
  const slots = { toast: null, dockTip: null, linkPreview: null };
  let toastTimer = null;
  let toastHideTimer = null;
  let linkPreviewHideTimer = null;
  let pendingRender = null;
  let lastBoundsKey = '';
  let lastRenderSig = '';
  let lastAppliedDark = null;

  function resetHudRenderState() {
    ctx.hudReady = false;
    ctx.hudVisible = false;
    ctx.hudMode = '';
    pendingRender = null;
    lastBoundsKey = '';
    lastRenderSig = '';
    lastAppliedDark = null;
  }

  function pushRenderToView(hv, payload) {
    if (!hv || hv.webContents.isDestroyed()) return;
    lastAppliedDark = !!payload.dark;
    hv.webContents.executeJavaScript(`window.__setHud && window.__setHud(${JSON.stringify(payload)})`).catch(() => {});
  }

  function ensureHudView() {
    if (!ctx.win || ctx.win.isDestroyed()) return null;
    ctx.cancelOverlayRecycle?.('hudView');
    if (ctx.hudView && !ctx.hudView.webContents.isDestroyed()) return ctx.hudView;
    ctx.hudReady = false;
    lastBoundsKey = '';
    lastRenderSig = '';
    lastAppliedDark = null;
    const hv = new WebContentsView({ webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true, backgroundThrottling: false } });
    hv.setBackgroundColor('#00000000');
    ctx.hudView = hv;
    ctx.registerNonFocusableOverlayWc?.(hv.webContents);
    hv.webContents.on('focus', () => { ctx.bounceFocusFromNonFocusableWc?.(hv.webContents); });
    const mountHud = () => {
      hv.setVisible(false);
      ctx.win.contentView.addChildView(hv);
      ctx.raiseSystemOverlays?.();
    };
    if (ctx.preserveFocusAcrossOverlayOp) ctx.preserveFocusAcrossOverlayOp(mountHud, hv.webContents);
    else mountHud();
    hv.webContents.once('did-finish-load', () => {
      if (ctx.hudView !== hv || hv.webContents.isDestroyed()) return;
      ctx.hudReady = true;
      if (pendingRender) {
        const next = pendingRender;
        pendingRender = null;
        pushRenderToView(hv, next);
      }
    });
    hv.webContents.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(HUD_HTML)).catch((err) => {
      logger.warn('overlay', 'hudView loadURL failed', { error: String(err?.message || err || '').slice(0, 160) });
    });
    return hv;
  }

  function pickActiveSlot() {
    if (slots.toast) return { mode: 'toast', ...slots.toast };
    if (slots.dockTip) return { mode: 'dockTip', ...slots.dockTip };
    if (slots.linkPreview) return { mode: 'linkPreview', ...slots.linkPreview };
    return null;
  }

  function syncHudView({ forceAnimateToast = false } = {}) {
    const active = pickActiveSlot();
    if (!active) {
      pendingRender = null;
      ctx.hudMode = '';
      if (ctx.hudVisible) {
        ctx.hudVisible = false;
        try { ctx.hudView?.setVisible(false); } catch {}
      }
      ctx.scheduleOverlayRecycle?.('hudView', 20000, () => !ctx.hudVisible, resetHudRenderState);
      return;
    }
    const hv = ensureHudView();
    if (!hv || hv.webContents.isDestroyed()) return;
    const { x, y, width, height } = active.bounds;
    const bKey = `${x},${y},${width},${height}`;
    if (bKey !== lastBoundsKey) {
      lastBoundsKey = bKey;
      try { hv.setBounds({ x, y, width, height }); } catch {}
    }
    const payload = { mode: active.mode, text: active.text, dark: !!active.dark, show: true };
    const sig = `${payload.mode}|${payload.dark ? 1 : 0}|${payload.text}`;
    if (sig !== lastRenderSig || (active.mode === 'toast' && forceAnimateToast)) {
      lastRenderSig = sig;
      if (ctx.hudReady) {
        pendingRender = null;
        pushRenderToView(hv, payload);
      } else {
        pendingRender = payload;
      }
    }
    const wasVisible = !!ctx.hudVisible;
    const modeChanged = ctx.hudMode !== active.mode;
    ctx.hudMode = active.mode;
    if (!wasVisible) {
      ctx.hudVisible = true;
      const showHud = () => { try { hv.setVisible(true); } catch {} };
      if (ctx.preserveFocusAcrossOverlayOp) ctx.preserveFocusAcrossOverlayOp(showHud, hv.webContents);
      else showHud();
    }
    if (!wasVisible || modeChanged) ctx.raiseSystemOverlays?.();
  }

  function showToastHud(payload) {
    if (!ctx.win || ctx.win.isDestroyed() || !payload) return;
    const text = String(payload.text || '').trim();
    if (!text) return;
    if (toastTimer) { clearTimeout(toastTimer); toastTimer = null; }
    if (toastHideTimer) { clearTimeout(toastHideTimer); toastHideTimer = null; }
    const dark = payload.dark !== undefined ? !!payload.dark : nativeTheme.shouldUseDarkColors;
    const durationMs = Math.max(800, Math.min(8000, Number(payload.durationMs) || 2200));
    const cb = ctx.win.getContentBounds();
    const w = Math.min(Math.max(120, cb.width - 24), estimateToastWidth(text));
    const h = 68;
    const x = Math.round(Math.max(12, (cb.width - w) / 2));
    const y = Math.round(Math.max(40, cb.height - 118 - h / 2 - 12));
    slots.toast = { text, dark, bounds: { x, y, width: w, height: h } };
    syncHudView({ forceAnimateToast: true });
    toastTimer = setTimeout(() => {
      toastTimer = null;
      slots.toast = null;
      if (slots.dockTip || slots.linkPreview) {
        syncHudView();
        return;
      }
      if (ctx.hudView && !ctx.hudView.webContents.isDestroyed() && ctx.hudReady) {
        pushRenderToView(ctx.hudView, { mode: 'toast', text: null, dark, show: false });
      }
      toastHideTimer = setTimeout(() => {
        toastHideTimer = null;
        if (!slots.toast && !slots.dockTip && !slots.linkPreview) {
          lastRenderSig = '';
          syncHudView();
        }
      }, 240);
      toastHideTimer?.unref?.();
    }, durationMs);
    toastTimer?.unref?.();
  }

  function showDockTipHud(payload) {
    if (!ctx.win || ctx.win.isDestroyed() || !payload || !payload.text) return;
    const text = String(payload.text).trim();
    if (!text) return;
    const dark = payload.dark !== undefined ? !!payload.dark : nativeTheme.shouldUseDarkColors;
    const cb = ctx.win.getContentBounds();
    const w = estimateDockTipWidth(text);
    const h = 44;
    const cx = Number(payload.cx) || cb.width / 2;
    const bottomY = Number(payload.bottomY) || (cb.height - 76);
    const x = Math.round(Math.max(8, Math.min(cb.width - w - 8, cx - w / 2)));
    const y = Math.round(Math.max(36, bottomY - h));
    slots.dockTip = { text, dark, bounds: { x, y, width: w, height: h } };
    if (!slots.toast) {
      if (toastHideTimer) { clearTimeout(toastHideTimer); toastHideTimer = null; }
      syncHudView();
    }
  }

  function hideDockTipHud() {
    slots.dockTip = null;
    if (!slots.toast && !toastHideTimer) syncHudView();
  }

  function hideLinkPreview(immediate = true, ownerId = null) {
    if (ownerId !== null && ctx.linkPreviewOwnerId !== ownerId) return;
    if (linkPreviewHideTimer) { clearTimeout(linkPreviewHideTimer); linkPreviewHideTimer = null; }
    if (!immediate) {
      linkPreviewHideTimer = setTimeout(() => {
        linkPreviewHideTimer = null;
        hideLinkPreview(true, ownerId);
      }, 60);
      linkPreviewHideTimer?.unref?.();
      return;
    }
    ctx.linkPreviewOwnerId = null;
    slots.linkPreview = null;
    if (!slots.toast && !toastHideTimer) syncHudView();
  }

  function updateLinkPreview(id, rawUrl) {
    const t = ctx.wins?.get(id);
    const display = formatLinkPreviewUrl(rawUrl);
    if (!display) {
      if (ctx.linkPreviewOwnerId === id) hideLinkPreview(false, id);
      return;
    }
    if (!t || t._closed || t._closing || !t.visible || !t.bounds || !ctx.win || ctx.win.isDestroyed()) {
      if (ctx.linkPreviewOwnerId === id) hideLinkPreview(true, id);
      return;
    }
    if (t.aiManaged && (t.aiPip || t.aiLocation === 'drawer')) return;
    if (ctx.viewsHidden || !ctx.win.isFocused() || ctx.popOpenState || ctx.switcherVisible) {
      hideLinkPreview(true);
      return;
    }
    if (linkPreviewHideTimer) { clearTimeout(linkPreviewHideTimer); linkPreviewHideTimer = null; }
    const b = t.bounds;
    if (b.width < 160 || b.height < 80) { hideLinkPreview(true); return; }
    const cb = ctx.win.getContentBounds();
    const padX = 8, padY = 6, h = 26;
    const maxW = Math.min(520, Math.max(140, Math.floor(b.width * 0.58)));
    const w = Math.min(Math.max(80, b.width - padX * 2), estimateLinkPreviewWidth(display, maxW));
    let x = b.x + padX;
    const y = Math.max(b.y + 4, b.y + b.height - h - padY);
    try {
      const p = screen.getCursorScreenPoint();
      const rx = p.x - cb.x, ry = p.y - cb.y;
      if (rx >= x - 12 && rx <= x + w + 16 && ry >= y - 14 && ry <= b.y + b.height + 6) {
        const altX = b.x + b.width - w - padX;
        if (altX > x + 24) x = altX;
      }
    } catch {}
    const cx = Math.round(Math.max(4, Math.min(cb.width - w - 4, x)));
    const cy = Math.round(Math.max(4, Math.min(cb.height - h - 4, y)));
    const cw = Math.round(Math.max(80, Math.min(cb.width - 8, w)));
    const dark = nativeTheme.shouldUseDarkColors;
    ctx.linkPreviewOwnerId = id;
    slots.linkPreview = { ownerId: id, text: display, dark, bounds: { x: cx, y: cy, width: cw, height: h } };
    if (!slots.toast && !slots.dockTip) {
      if (toastHideTimer) { clearTimeout(toastHideTimer); toastHideTimer = null; }
      syncHudView();
    }
  }

  function syncHudTheme(dark) {
    const isDark = !!dark;
    if (slots.linkPreview) slots.linkPreview.dark = isDark;
    if (ctx.hudMode === 'linkPreview' && ctx.hudView && ctx.hudReady && !ctx.hudView.webContents.isDestroyed() && lastAppliedDark !== isDark) {
      lastAppliedDark = isDark;
      lastRenderSig = `linkPreview|${isDark ? 1 : 0}|${slots.linkPreview?.text || ''}`;
      ctx.hudView.webContents.executeJavaScript(`window.__setHudDark && window.__setHudDark(${isDark ? 'true' : 'false'})`).catch(() => {});
    } else if (pendingRender && pendingRender.mode === 'linkPreview') {
      pendingRender.dark = isDark;
    }
  }

  function disposeHudOverlay() {
    if (toastTimer) { clearTimeout(toastTimer); toastTimer = null; }
    if (toastHideTimer) { clearTimeout(toastHideTimer); toastHideTimer = null; }
    if (linkPreviewHideTimer) { clearTimeout(linkPreviewHideTimer); linkPreviewHideTimer = null; }
    slots.toast = null;
    slots.dockTip = null;
    slots.linkPreview = null;
    ctx.linkPreviewOwnerId = null;
    ctx.cancelOverlayRecycle?.('hudView');
    const hv = ctx.hudView;
    ctx.hudView = null;
    if (hv) {
      try { ctx.win?.contentView?.removeChildView?.(hv); } catch {}
      try { if (hv.webContents && !hv.webContents.isDestroyed()) hv.webContents.close(); } catch {}
    }
    resetHudRenderState();
  }

  Object.assign(ctx, {
    ensureHudView,
    showToastHud,
    showDockTipHud,
    hideDockTipHud,
    updateLinkPreview,
    hideLinkPreview,
    syncHudTheme,
    disposeHudOverlay,
    estimateDockTipWidth,
    estimateToastWidth,
  });
}

module.exports = {
  initHudOverlay,
  formatLinkPreviewUrl,
  estimateLinkPreviewWidth,
  estimateDockTipWidth,
  estimateToastWidth,
};

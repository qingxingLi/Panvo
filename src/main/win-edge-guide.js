'use strict';
const { WebContentsView: DefaultWebContentsView, screen: defaultScreen } = require('electron');

function initEdgeGuide(ctx, deps = {}) {
  const {
    WebContentsView: injectedWebContentsView,
    screen: injectedScreen,
    warnErr,
  } = deps;
  const ViewCtor = injectedWebContentsView || DefaultWebContentsView;
  const screenRef = injectedScreen || defaultScreen;

  let edgeDir = null;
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
  let winTopRevealTimer = null;
  let winTopHideTimer = null;
  function clearWinTopEdgeTimers() {
    if (winTopRevealTimer) { clearTimeout(winTopRevealTimer); winTopRevealTimer = null; }
    if (winTopHideTimer) { clearTimeout(winTopHideTimer); winTopHideTimer = null; }
  }
  function handleWinTopHover(targetId, payload) {
    if (process.platform !== 'win32' || ctx.htmlFsId || !payload) { clearWinTopEdgeTimers(); return; }
    const et = ctx.edgeTarget;
    if (!et || et.id !== targetId || !et.focusMode || !ctx.win || ctx.win.isDestroyed()) {
      clearWinTopEdgeTimers();
      return;
    }
    const t = ctx.wins.get(targetId);
    const wrY = Number(et.winRect?.y) || 0;
    const barIsOpen = Boolean((t?.bounds?.y || 0) > wrY + 12);
    const y = Number(payload.y);
    if (!barIsOpen) {
      if (winTopHideTimer) { clearTimeout(winTopHideTimer); winTopHideTimer = null; }
      if (payload.inTop) {
        if (!winTopRevealTimer) {
          winTopRevealTimer = setTimeout(() => {
            winTopRevealTimer = null;
            const cur = ctx.edgeTarget;
            if (!cur || cur.id !== targetId || !cur.focusMode || ctx.htmlFsId) return;
            cur._revealed = true;
            cur._topLeaveAt = 0;
            try { ctx.win?.webContents?.send('focus-reveal', { id: cur.id, show: true }); } catch {}
          }, 65);
        }
      } else if (winTopRevealTimer) {
        clearTimeout(winTopRevealTimer);
        winTopRevealTimer = null;
      }
    } else {
      if (winTopRevealTimer) { clearTimeout(winTopRevealTimer); winTopRevealTimer = null; }
      if (Number.isFinite(y) && y >= 10 && !ctx.popOpenState) {
        if (!winTopHideTimer) {
          winTopHideTimer = setTimeout(() => {
            winTopHideTimer = null;
            const cur = ctx.edgeTarget;
            if (!cur || cur.id !== targetId || ctx.popOpenState) return;
            cur._revealed = false;
            cur._topHoverAt = 0;
            cur._topLeaveAt = 0;
            try { ctx.win?.webContents?.send('focus-reveal', { id: cur.id, show: false }); } catch {}
          }, 150);
        }
      } else if (winTopHideTimer) {
        clearTimeout(winTopHideTimer);
        winTopHideTimer = null;
      }
    }
  }
  function ensureEdgeView() {
    if (!ctx.win || ctx.win.isDestroyed()) return null;
    if (!ctx.edgeView) {
      ctx.edgeView = new ViewCtor({ webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true } });
      ctx.edgeView.setBackgroundColor('#00000000');
      ctx.win.contentView.addChildView(ctx.edgeView);
      ctx.edgeView.setVisible(false);
      ctx.edgeView.webContents.on('will-navigate', (e, url) => {
        e.preventDefault();
        if (!ctx.edgeTarget) return;
        const t = ctx.wins.get(ctx.edgeTarget.id);
        if (!t || !t.view || t.view.webContents.isDestroyed()) return;
        t._allowCrossNavUntil = Date.now() + 2500;
        if (url === 'perch://back') t.view.webContents.navigationHistory.goBack();
        else if (url === 'perch://fwd') t.view.webContents.navigationHistory.goForward();
      });
    }
    return ctx.edgeView;
  }
  function startEdgeGuide() {
    if (!ctx.win || ctx.win.isDestroyed()) return;
    ensureEdgeView();
    startEdgeGuideLoop();
  }
  function stopEdgeGuideLoop() {
    clearWinTopEdgeTimers();
    if (edgeGuideTimer) {
      clearInterval(edgeGuideTimer);
      edgeGuideTimer = null;
    }
  }

  function isMainWinOrChildFocused() {
    if (!ctx.win || ctx.win.isDestroyed()) return false;
    if (ctx.win.isFocused()) return true;
    try { if (ctx.win.webContents?.isFocused?.()) return true; } catch {}
    for (const item of ctx.wins.values()) {
      try {
        if (item.visible && item.view?.webContents && !item.view.webContents.isDestroyed() && item.view.webContents.isFocused()) return true;
      } catch {}
    }
    return false;
  }
  let _lastEdgePx = NaN, _lastEdgePy = NaN;
  function startEdgeGuideLoop() {
    if (edgeGuideTimer) return;
    if (!ctx.win || ctx.win.isDestroyed() || !ctx.edgeTarget) return;
    const tickMs = process.platform === 'win32' ? 60 : 50;
    edgeGuideTimer = setInterval(() => {
      if (!ctx.win || ctx.win.isDestroyed() || !ctx.edgeTarget) {
        try { ctx.edgeView?.setVisible(false); } catch {}
        edgeDir = null;
        _lastEdgePx = NaN;
        _lastEdgePy = NaN;
        stopEdgeGuideLoop();
        return;
      }
      if (!isMainWinOrChildFocused()) {
        if (edgeDir) { try { ctx.edgeView?.setVisible(false); } catch {} edgeDir = null; }
        return;
      }
      const t = ctx.wins.get(ctx.edgeTarget.id);
      if (!t) {
        try { ctx.edgeView?.setVisible(false); } catch {}
        edgeDir = null;
        return;
      }
      const needFocusTop = Boolean(ctx.edgeTarget.focusMode && ctx.edgeTarget.winRect && !ctx.htmlFsId);
      const needNavEdge = Boolean(t.canBack || t.canFwd);
      if (!needFocusTop && !needNavEdge) {
        if (edgeDir) { try { ctx.edgeView?.setVisible(false); } catch {} edgeDir = null; }
        return;
      }
      const p = screenRef.getCursorScreenPoint();
      if (!needFocusTop && p.x === _lastEdgePx && p.y === _lastEdgePy) return;
      _lastEdgePx = p.x;
      _lastEdgePy = p.y;
      const cb = ctx.win.getContentBounds();
      const r = ctx.edgeTarget.rect;
      const x = p.x - cb.x, y = p.y - cb.y;
      if (needFocusTop) {
        const wr = ctx.edgeTarget.winRect;
        const isWin = process.platform === 'win32';
        if (isWin) {
          // On Windows, top-edge reveal/hide is driven by exact local input-event coordinates (handleWinTopEdgeMove)
          // to avoid getContentBounds() DWM/DPI offsets; here we only auto-hide if cursor leaves the OS window entirely.
          if (ctx.edgeTarget._revealed && !ctx.popOpenState) {
            const wb = ctx.win.getBounds();
            const inOsWin = p.x >= wb.x && p.x <= wb.x + wb.width && p.y >= wb.y && p.y <= wb.y + wb.height;
            const now = Date.now();
            if (inOsWin) {
              ctx.edgeTarget._topLeaveAt = 0;
            } else {
              if (!ctx.edgeTarget._topLeaveAt) ctx.edgeTarget._topLeaveAt = now;
              if (now - ctx.edgeTarget._topLeaveAt >= 160) {
                ctx.edgeTarget._topHoverAt = 0;
                ctx.edgeTarget._topLeaveAt = 0;
                ctx.edgeTarget._revealed = false;
                clearWinTopEdgeTimers();
                ctx.win.webContents.send('focus-reveal', { id: ctx.edgeTarget.id, show: false });
              }
            }
          }
        } else {
          const winPadX = 4;
          const dwellMs = 70;
          const leaveGraceMs = 160;
          const inX = x >= wr.x - winPadX && x <= wr.x + wr.width + winPadX;
          // macOS: cursor moves out above the top edge of the current window.
          const outAboveTop = inX && y <= wr.y + 1 && y >= wr.y - 16;
          const inBar = inX && y >= wr.y - 16 && y <= wr.y + 52;
          const now = Date.now();
          if (outAboveTop && !ctx.edgeTarget._revealed) {
            ctx.edgeTarget._topLeaveAt = 0;
            if (!ctx.edgeTarget._topHoverAt) ctx.edgeTarget._topHoverAt = now;
            if (now - ctx.edgeTarget._topHoverAt >= dwellMs) {
              ctx.edgeTarget._revealed = true;
              ctx.win.webContents.send('focus-reveal', { id: ctx.edgeTarget.id, show: true });
            }
          } else if (!outAboveTop && !ctx.edgeTarget._revealed) {
            ctx.edgeTarget._topHoverAt = 0;
          } else if (ctx.edgeTarget._revealed) {
            if (inBar || ctx.popOpenState) {
              ctx.edgeTarget._topLeaveAt = 0;
            } else {
              if (!ctx.edgeTarget._topLeaveAt) ctx.edgeTarget._topLeaveAt = now;
              if (now - ctx.edgeTarget._topLeaveAt >= leaveGraceMs) {
                ctx.edgeTarget._topHoverAt = 0;
                ctx.edgeTarget._topLeaveAt = 0;
                ctx.edgeTarget._revealed = false;
                ctx.win.webContents.send('focus-reveal', { id: ctx.edgeTarget.id, show: false });
              }
            }
          }
        }
      }
      const inY = y > r.y + 30 && y < r.y + r.height - 30;
      let dir = null;
      if (inY && x >= r.x && x < r.x + 30 && t.canBack) dir = 'back';
      if (inY && x <= r.x + r.width && x > r.x + r.width - 30 && t.canFwd) dir = 'fwd';
      if (!dir && edgeDir && ctx.edgeView) {
        const b = ctx.edgeView.getBounds();
        const cx = b.x + b.width / 2, cy = b.y + b.height / 2;
        if (Math.hypot(x - cx, y - cy) <= 26) dir = edgeDir;
      }
      if (!dir) { if (edgeDir) { edgeDir = null; try { ctx.edgeView?.setVisible(false); } catch {} } return; }
      if (dir !== edgeDir) {
        const ev = ensureEdgeView();
        if (!ev) return;
        edgeDir = dir;
        ev.webContents.loadURL(edgeHTML(dir)).catch(warnErr('edge', 'loadURL failed'));
        ev.setBounds({ x: Math.round(dir === 'back' ? r.x : r.x + r.width - 72),
          y: Math.round(r.y + r.height / 2 - 36), width: 72, height: 72 });
        ctx.win.contentView.addChildView(ev); // 保持在网页视图之上
        ev.setVisible(true);
      }
    }, tickMs);
  }

  function isEdgeGuideRunning() {
    return Boolean(edgeGuideTimer);
  }
  function clearEdgeDir() {
    edgeDir = null;
  }

  return {
    edgeHTML,
    clearWinTopEdgeTimers,
    handleWinTopHover,
    ensureEdgeView,
    startEdgeGuide,
    stopEdgeGuideLoop,
    startEdgeGuideLoop,
    isEdgeGuideRunning,
    clearEdgeDir,
  };
}

module.exports = { initEdgeGuide };

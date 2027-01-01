'use strict';
const { WebContentsView, nativeTheme } = require('electron');
const logger = require('./logger');

function initMuseAlert(ctx, deps = {}) {
  const {
    WebContentsView: injectedWebContentsView,
    nativeTheme: injectedNativeTheme,
    preserveFocusAcrossOverlayOp,
    raiseSystemOverlays,
    registerNonFocusableOverlayWc,
    bounceFocusFromNonFocusableWc,
    restoreUserFocusTarget,
    warnErr,
  } = deps;
  const ViewCtor = injectedWebContentsView || WebContentsView;
  const themeRef = injectedNativeTheme || nativeTheme;

// macOS-style notification banner geometry:
// Outer WebContentsView canvas includes generous transparent padding so drop shadow fades naturally
// with zero rectangular clipping edge. Never apply setBorderRadius on the outer WebContentsView.
const MUSE_ALERT_CARD_W = 332;
const MUSE_ALERT_CARD_H = 74;
const MUSE_ALERT_PAD_X = 22;
const MUSE_ALERT_PAD_TOP = 14;
const MUSE_ALERT_PAD_BOTTOM = 28;
const MUSE_ALERT_W = MUSE_ALERT_CARD_W + MUSE_ALERT_PAD_X * 2;
const MUSE_ALERT_H = MUSE_ALERT_CARD_H + MUSE_ALERT_PAD_TOP + MUSE_ALERT_PAD_BOTTOM;
const MUSE_ALERT_MIN_SHOW_MS = 1400;
const MUSE_ALERT_AUTO_HIDE_MS = 8500;

function positionMuseAlertView() {
  if (!ctx.win || ctx.win.isDestroyed() || !ctx.museAlertView) return;
  try {
    const [cw] = ctx.win.getContentSize();
    const w = Math.min(MUSE_ALERT_W, Math.max(260, cw - 8));
    // Align visible card right edge to 14px from window right edge, card top to 40px from window top
    const x = Math.max(0, Math.round(cw - w + (MUSE_ALERT_PAD_X - 14)));
    const y = Math.max(0, 40 - MUSE_ALERT_PAD_TOP);
    ctx.museAlertView.setBounds({ x, y, width: w, height: MUSE_ALERT_H });
  } catch (err) {
    logger.warn('pop', 'resizePopToContent failed', { error: String(err?.message || err).slice(0, 160) });
  }
}
function pushMuseAlertToDom(payload) {
  if (!ctx.museAlertView || !ctx.museAlertView.webContents || ctx.museAlertView.webContents.isDestroyed()) return;
  const dark = !!themeRef.shouldUseDarkColors;
  const js = `window.__pushMuseAlert&&window.__pushMuseAlert(${JSON.stringify(payload || null)},${dark ? 'true' : 'false'})`;
  ctx.museAlertView.webContents.executeJavaScript(js, true).catch(() => {});
}
function scheduleMuseAlertAutoHide(delayMs = MUSE_ALERT_AUTO_HIDE_MS) {
  if (ctx.museAlertTimer) { clearTimeout(ctx.museAlertTimer); ctx.museAlertTimer = null; }
  if (!ctx.museAlertVisible || ctx.museAlertHover) return;
  ctx.museAlertTimer = setTimeout(() => {
    ctx.museAlertTimer = null;
    if (ctx.museAlertHover) return;
    if (Array.isArray(ctx.museAlertQueue) && ctx.museAlertQueue.length > 0) {
      drainMuseAlertQueue();
    } else {
      hideMuseAlertOverlay({ immediate: false });
    }
  }, delayMs);
}
function drainMuseAlertQueue() {
  if (ctx.museAlertNextTimer) { clearTimeout(ctx.museAlertNextTimer); ctx.museAlertNextTimer = null; }
  if (!Array.isArray(ctx.museAlertQueue) || ctx.museAlertQueue.length === 0) return;
  const next = ctx.museAlertQueue.shift();
  if (!next) return;
  presentMuseAlertNow(next);
  if (ctx.museAlertQueue.length > 0) {
    ctx.museAlertNextTimer = setTimeout(() => {
      ctx.museAlertNextTimer = null;
      drainMuseAlertQueue();
    }, MUSE_ALERT_MIN_SHOW_MS);
  }
}
function presentMuseAlertNow(payload) {
  if (!ctx.win || ctx.win.isDestroyed() || !payload) return false;
  if (ctx.aiAlertOverlay && typeof ctx.aiAlertOverlay.pushNotice === 'function') {
    if (ctx.museAlertView) {
      try { ctx.museAlertView.setVisible(false); } catch {}
    }
    ctx.museAlertVisible = false;
    ctx.lastMuseAlertPayload = payload;
    ctx.museAlertShownAt = Date.now();
    return ctx.aiAlertOverlay.pushNotice(payload);
  }
  const v = ensureMuseAlertView();
  if (!v) return false;
  if (ctx.museAlertHideTimer) { clearTimeout(ctx.museAlertHideTimer); ctx.museAlertHideTimer = null; }
  ctx.museAlertGen = (ctx.museAlertGen || 0) + 1;
  ctx.lastMuseAlertPayload = payload;
  ctx.museAlertShownAt = Date.now();
  ctx.museAlertVisible = true;
  preserveFocusAcrossOverlayOp(() => {
    positionMuseAlertView();
    raiseSystemOverlays();
    try { v.setVisible(true); } catch {}
  }, v.webContents);
  if (ctx.museAlertReady) pushMuseAlertToDom(payload);
  scheduleMuseAlertAutoHide();
  return true;
}
function hideMuseAlertOverlay({ immediate = true } = {}) {
  if (ctx.museAlertTimer) { clearTimeout(ctx.museAlertTimer); ctx.museAlertTimer = null; }
  if (ctx.museAlertNextTimer) { clearTimeout(ctx.museAlertNextTimer); ctx.museAlertNextTimer = null; }
  if (ctx.museAlertHideTimer) { clearTimeout(ctx.museAlertHideTimer); ctx.museAlertHideTimer = null; }
  ctx.museAlertQueue = [];
  ctx.museAlertHover = false;
  ctx.museAlertVisible = false;
  ctx.lastMuseAlertPayload = null;
  ctx.museAlertGen = (ctx.museAlertGen || 0) + 1;
  try { ctx.aiAlertOverlay?.dismissNotices?.(); } catch {}
  const gen = ctx.museAlertGen;
  if (!ctx.museAlertView) return;
  try {
    if (ctx.museAlertView.webContents && !ctx.museAlertView.webContents.isDestroyed()) {
      ctx.museAlertView.webContents.executeJavaScript('window.__clearMuseAlert&&window.__clearMuseAlert()', true).catch(() => {});
    }
    if (immediate) {
      ctx.museAlertView.setVisible(false);
    } else {
      ctx.museAlertHideTimer = setTimeout(() => {
        ctx.museAlertHideTimer = null;
        if (ctx.museAlertGen !== gen || ctx.museAlertVisible) return;
        try { ctx.museAlertView?.setVisible(false); } catch {}
      }, 230);
    }
  } catch (err) {
    logger.warn('pop', 'resizePopToContent failed', { error: String(err?.message || err).slice(0, 160) });
  }
}
function ensureMuseAlertView() {
  if (!ctx.win || ctx.win.isDestroyed()) return null;
  if (ctx.museAlertView && ctx.museAlertView.webContents && !ctx.museAlertView.webContents.isDestroyed()) return ctx.museAlertView;
  ctx.museAlertView = new ViewCtor({ webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true } });
  ctx.museAlertView.setBackgroundColor('#00000000');
  const alertWc = ctx.museAlertView.webContents;
  registerNonFocusableOverlayWc(alertWc);
  alertWc.on('focus', () => { bounceFocusFromNonFocusableWc(alertWc); });
  preserveFocusAcrossOverlayOp(() => {
    try { ctx.museAlertView.setBounds({ x: 0, y: 0, width: 1, height: 1 }); } catch {}
    ctx.museAlertView.setVisible(false);
    ctx.win.contentView.addChildView(ctx.museAlertView);
  }, alertWc);
  ctx.museAlertReady = false;
  ctx.museAlertQueue = [];
  ctx.museAlertHover = false;
  const isWinAlert = process.platform === 'win32';
  const html = `<!doctype html><html><head><meta charset="utf-8"><style>
    *{box-sizing:border-box;margin:0;padding:0;user-select:none}
    html,body{width:100%;height:100%;overflow:hidden;background:transparent;font-family:-apple-system,BlinkMacSystemFont,"SF Pro Text","Segoe UI Variable","Segoe UI","PingFang SC","Microsoft YaHei UI","Microsoft YaHei",sans-serif}
    #stage{position:relative;width:100%;height:100%;padding:${MUSE_ALERT_PAD_TOP}px ${MUSE_ALERT_PAD_X}px ${MUSE_ALERT_PAD_BOTTOM}px;pointer-events:none}
    .card{position:absolute;left:${MUSE_ALERT_PAD_X}px;right:${MUSE_ALERT_PAD_X}px;top:${MUSE_ALERT_PAD_TOP}px;height:${MUSE_ALERT_CARD_H}px;
      pointer-events:auto;cursor:pointer;display:flex;align-items:center;gap:11px;padding:10px 14px;border-radius:18px;
      background:${isWinAlert ? 'rgba(248,249,253,.96)' : 'rgba(246,247,251,.78)'};
      ${isWinAlert ? '' : 'backdrop-filter:blur(34px) saturate(1.9);-webkit-backdrop-filter:blur(34px) saturate(1.9);'}
      border:0.5px solid rgba(255,255,255,.72);
      box-shadow:0 6px 16px rgba(0,0,0,.13),0 1px 4px rgba(0,0,0,.06),0 0 0 0.5px rgba(0,0,0,.06),inset 0 0.5px 0 rgba(255,255,255,.92);
      opacity:0;transform:translate3d(42px,0,0) scale(.96);
      transition:transform .28s cubic-bezier(.22,1,.36,1),opacity .2s ease}
    .card.show{opacity:1;transform:translate3d(0,0,0) scale(1)}
    .card.exit{opacity:0;transform:translate3d(38px,0,0) scale(.95);pointer-events:none;
      transition:transform .19s cubic-bezier(.4,0,1,1),opacity .16s ease}
    .card:active{transform:translate3d(0,0,0) scale(.985)}
    body.dark .card{background:${isWinAlert ? 'rgba(34,36,44,.96)' : 'rgba(36,38,46,.80)'};
      border-color:rgba(255,255,255,.18);
      box-shadow:0 8px 18px rgba(0,0,0,.40),0 2px 6px rgba(0,0,0,.24),0 0 0 0.5px rgba(0,0,0,.35),inset 0 0.5px 0 rgba(255,255,255,.16)}
    .close-x{position:absolute;top:-6px;left:-6px;width:20px;height:20px;border-radius:50%;border:0.5px solid rgba(0,0,0,.10);
      background:rgba(248,249,252,.94);color:rgba(29,29,31,.68);font-size:12px;line-height:1;display:flex;align-items:center;justify-content:center;
      cursor:pointer;opacity:0;transform:scale(.85);transition:opacity .15s ease,transform .15s ease;box-shadow:0 2px 6px rgba(0,0,0,.16)}
    .card:hover .close-x{opacity:1;transform:scale(1)}
    .close-x:hover{background:#fff;color:#1d1d1f}
    body.dark .close-x{background:rgba(52,54,64,.96);color:rgba(245,245,247,.78);border-color:rgba(255,255,255,.16)}
    body.dark .close-x:hover{background:rgba(68,70,82,1);color:#fff}
    .ic{width:38px;height:38px;border-radius:11px;overflow:hidden;flex:none;display:flex;align-items:center;justify-content:center;
      background:linear-gradient(135deg,#06b6d4,#6366f1);color:#fff;font-weight:700;font-size:15px;
      box-shadow:0 2px 8px rgba(0,0,0,.14)}
    .ic img{width:100%;height:100%;object-fit:cover;display:block}
    .txt{flex:1;min-width:0;display:flex;flex-direction:column;gap:2.5px}
    .head{display:flex;align-items:center;justify-content:space-between;gap:6px}
    .name-wrap{display:flex;align-items:center;gap:6px;min-width:0}
    .name{font-weight:600;color:#1d1d1f;font-size:13px;line-height:1.2;letter-spacing:-0.01em}
    body.dark .name{color:#f5f5f7}
    .pill{font-size:10px;font-weight:600;padding:1px 6px;border-radius:999px;background:rgba(0,0,0,.065);color:rgba(29,29,31,.72);white-space:nowrap}
    body.dark .pill{background:rgba(255,255,255,.12);color:rgba(245,245,247,.82)}
    .time{font-size:11px;color:rgba(29,29,31,.46);flex:none}
    body.dark .time{color:rgba(245,245,247,.50)}
    .body{font-size:12.5px;line-height:1.36;color:rgba(29,29,31,.88);display:-webkit-box;-webkit-line-clamp:2;overflow:hidden;-webkit-box-orient:vertical;word-break:break-word}
    body.dark .body{color:rgba(245,245,247,.88)}
  </style></head><body><div id="stage"></div><script>
    const stage = document.getElementById('stage');
    let swapTimer = null;
    function dismissExisting() {
      const oldCards = stage.querySelectorAll('.card:not(.exit)');
      oldCards.forEach(old => {
        old.classList.remove('show');
        old.classList.add('exit');
        setTimeout(() => { try { old.remove(); } catch {} }, 210);
      });
      return oldCards.length > 0;
    }
    function mountCard(d) {
      const card = document.createElement('div');
      card.className = 'card';
      const closeBtn = document.createElement('button');
      closeBtn.type = 'button';
      closeBtn.className = 'close-x';
      closeBtn.textContent = '×';
      const srcType = d.source === 'agent' ? 'agent' : 'muse';
      const emitEvt = (act) => {
        try { console.debug('__PANVO_MUSE_ALERT__:' + JSON.stringify({ act, source: srcType })); } catch {}
      };
      closeBtn.addEventListener('click', e => {
        e.stopPropagation();
        emitEvt('close');
      });
      const ic = document.createElement('div');
      ic.className = 'ic';
      const senderName = String(d.senderName || (srcType === 'agent' ? 'Panvo' : 'Muse'));
      if (typeof d.avatarSrc === 'string' && d.avatarSrc.startsWith('data:image/')) {
        const img = document.createElement('img');
        img.src = d.avatarSrc;
        img.alt = senderName;
        ic.appendChild(img);
      } else {
        ic.textContent = String(d.fallbackChar || senderName.slice(0, 1).toUpperCase() || 'M');
      }
      const txt = document.createElement('div');
      txt.className = 'txt';
      const head = document.createElement('div');
      head.className = 'head';
      const nw = document.createElement('span');
      nw.className = 'name-wrap';
      const name = document.createElement('span');
      name.className = 'name';
      name.textContent = senderName;
      const pill = document.createElement('span');
      pill.className = 'pill';
      const n = Number.isFinite(Number(d.unreadCount)) ? Math.max(0, Math.floor(Number(d.unreadCount))) : 0;
      pill.textContent = d.reason === 'error' ? '任务异常' : (d.reason === 'task_done' ? '任务完成' : (n > 1 ? Math.min(999, n) + ' 条未读' : (n === 1 ? '1 条未读' : '新消息')));
      nw.appendChild(name);
      nw.appendChild(pill);
      const tm = document.createElement('span');
      tm.className = 'time';
      tm.textContent = '刚刚';
      head.appendChild(nw);
      head.appendChild(tm);
      const body = document.createElement('div');
      body.className = 'body';
      body.textContent = String(d.body || '收到新消息');
      txt.appendChild(head);
      txt.appendChild(body);
      card.appendChild(closeBtn);
      card.appendChild(ic);
      card.appendChild(txt);
      card.addEventListener('click', () => emitEvt('open'));
      card.addEventListener('mouseenter', () => emitEvt('hover-in'));
      card.addEventListener('mouseleave', () => emitEvt('hover-out'));
      stage.appendChild(card);
      requestAnimationFrame(() => requestAnimationFrame(() => card.classList.add('show')));
    }
    window.__pushMuseAlert = (d, dark) => {
      document.body.classList.toggle('dark', !!dark);
      if (swapTimer) { clearTimeout(swapTimer); swapTimer = null; }
      const hadOld = dismissExisting();
      if (!d) return;
      if (hadOld) {
        swapTimer = setTimeout(() => { swapTimer = null; mountCard(d); }, 85);
      } else {
        mountCard(d);
      }
    };
    window.__clearMuseAlert = () => {
      if (swapTimer) { clearTimeout(swapTimer); swapTimer = null; }
      dismissExisting();
    };
  </script></body></html>`;
  const awc = ctx.museAlertView.webContents;
  awc.on('focus', () => {
    // Notification toast has no text input; immediately bounce focus back so typing is never interrupted.
    setImmediate(() => {
      try {
        if (!awc.isDestroyed() && awc.isFocused?.()) restoreUserFocusTarget(null, awc);
      } catch {}
    });
  });
  const dispatchMuseAlertAction = (act, source = 'muse') => {
    if (act === 'close') {
      hideMuseAlertOverlay({ immediate: false });
    } else if (act === 'open') {
      hideMuseAlertOverlay({ immediate: true });
      if (source === 'agent') {
        try { ctx.openAgentPanel?.(); } catch {}
      } else {
        try { ctx.toggleExtDrawer?.({ forceOpen: true }); } catch {}
      }
    } else if (act === 'hover-in') {
      ctx.museAlertHover = true;
      if (ctx.museAlertTimer) { clearTimeout(ctx.museAlertTimer); ctx.museAlertTimer = null; }
    } else if (act === 'hover-out') {
      ctx.museAlertHover = false;
      scheduleMuseAlertAutoHide(4500);
    }
  };
  awc.on('console-message', (e, _lvl, legacyMsg) => {
    const msg = typeof legacyMsg === 'string' ? legacyMsg : String(e?.message || '');
    if (!msg.startsWith('__PANVO_MUSE_ALERT__:')) return;
    try {
      const parsed = JSON.parse(msg.slice('__PANVO_MUSE_ALERT__:'.length));
      dispatchMuseAlertAction(parsed.act, parsed.source || 'muse');
    } catch {}
  });
  awc.on('will-navigate', (e, url) => {
    e.preventDefault();
    const src = ctx.lastMuseAlertPayload?.source === 'agent' ? 'agent' : 'muse';
    if (url === 'panvo-muse-alert://close') dispatchMuseAlertAction('close', src);
    else if (url === 'panvo-muse-alert://open') dispatchMuseAlertAction('open', src);
    else if (url === 'panvo-muse-alert://hover-in') dispatchMuseAlertAction('hover-in', src);
    else if (url === 'panvo-muse-alert://hover-out') dispatchMuseAlertAction('hover-out', src);
  });
  awc.once('did-finish-load', () => {
    ctx.museAlertReady = true;
    if (ctx.museAlertVisible && ctx.lastMuseAlertPayload) pushMuseAlertToDom(ctx.lastMuseAlertPayload);
  });
  awc.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(html)).catch(warnErr('overlay', 'museAlertView loadURL failed'));
  return ctx.museAlertView;
}
function showMuseAlertOverlay(payload) {
  if (!ctx.win || ctx.win.isDestroyed() || !payload) return { ok: false };
  ensureMuseAlertView();
  if (!Array.isArray(ctx.museAlertQueue)) ctx.museAlertQueue = [];
  const now = Date.now();
  const elapsed = ctx.museAlertVisible ? (now - (ctx.museAlertShownAt || 0)) : Infinity;
  if (ctx.museAlertVisible && (elapsed < MUSE_ALERT_MIN_SHOW_MS || ctx.museAlertQueue.length > 0)) {
    ctx.museAlertQueue.push(payload);
    if (ctx.museAlertQueue.length > 6) ctx.museAlertQueue.splice(0, ctx.museAlertQueue.length - 6);
    if (!ctx.museAlertNextTimer) {
      const waitMs = Math.max(120, MUSE_ALERT_MIN_SHOW_MS - elapsed);
      ctx.museAlertNextTimer = setTimeout(() => {
        ctx.museAlertNextTimer = null;
        drainMuseAlertQueue();
      }, waitMs);
    }
    return { ok: true, queued: true };
  }
  const ok = presentMuseAlertNow(payload);
  return { ok };
}

  return {
    positionMuseAlertView,
    ensureMuseAlertView,
    showMuseAlertOverlay,
    hideMuseAlertOverlay,
  };
}

module.exports = { initMuseAlert };

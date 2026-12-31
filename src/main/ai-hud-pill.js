'use strict';
const { WebContentsView } = require('electron');
const logger = require('./logger');

const PAD_X = 16;
const PAD_TOP = 6;
const PAD_BOTTOM = 16;
const PILL_H = 40;
const NOTE_GAP = 8;
const NOTE_H = 38;
const VIEW_H = PAD_TOP + PILL_H + PAD_BOTTOM;
const TAKEOVER_VIEW_H = PAD_TOP + PILL_H + NOTE_GAP + NOTE_H + PAD_BOTTOM;

function estimatePillWidth(state) {
  const title = String(state?.title || '');
  const sub = String(state?.sub || '');
  const btnText = String(state?.btnText || '');
  const measure = (txt, cjk, latin) => {
    let w = 0;
    for (const ch of txt) w += ch.charCodeAt(0) > 255 ? cjk : latin;
    return w;
  };
  const titleW = measure(title, 14, 8.2);
  const subW = state?.mode === 'takeover' ? 0 : Math.min(240, measure(sub, 13.2, 7.6));
  const btnW = Math.max(48, measure(btnText, 13.2, 7.8) + (state?.mode === 'takeover' ? 42 : 24));
  // avatar(26) + gaps(24) + padding(14) + title + sub + btn + buffer(16)
  const pillW = Math.max(168, Math.ceil(26 + 24 + 14 + titleW + (subW ? subW + 8 : 0) + btnW + 16));
  // In takeover mode reserve enough horizontal room for the below-pill expanding note input + send button.
  return state?.mode === 'takeover' ? Math.max(pillW, 384) : pillW;
}

function isAiHudPillEligible(ctx, winId, state) {
  const id = Number(winId);
  if (!Number.isFinite(id)) return false;
  if (!ctx?.win || ctx.win.isDestroyed?.()) return false;
  const t = ctx.wins?.get?.(id);
  if (!t || t._closed || t._closing) return false;
  if (!t.aiManaged) return false;
  if (t.aiPip || t.aiLocation === 'drawer' || t.minimized) return false;
  if (!t.visible) return false;
  if (ctx.viewsHidden) return false;
  if (ctx.htmlFsId === id) return false;
  if (!t.bounds || t.bounds.width < 320 || t.bounds.height < 200) return false;
  if (!state || !state.active) return false;
  return true;
}

function computeAiHudPillBounds(tBounds, state, measuredPillW) {
  const bw = Number(tBounds?.width) || 0;
  const bx = Number(tBounds?.x) || 0;
  const by = Number(tBounds?.y) || 0;
  const isTakeover = state?.mode === 'takeover';
  const maxViewW = Math.max(180, Math.min(640, Math.floor(bw - 16)));
  const maxPillW = Math.max(148, maxViewW - PAD_X * 2);
  const estW = estimatePillWidth(state);
  const desiredPillW = isTakeover
    ? Math.max(estW, measuredPillW && measuredPillW > 60 ? measuredPillW : 0)
    : (measuredPillW && measuredPillW > 60 ? measuredPillW : estW);
  const pillW = Math.min(maxPillW, Math.max(148, Math.ceil(desiredPillW)));
  const viewW = Math.min(maxViewW, pillW + PAD_X * 2);
  const x = Math.round(bx + (bw - viewW) / 2);
  const y = Math.round(by + 8 - PAD_TOP);
  return { x, y, width: viewW, height: isTakeover ? TAKEOVER_VIEW_H : VIEW_H };
}

const PILL_HTML = `<!doctype html><html><head><meta charset="utf-8"><style>
  * { box-sizing: border-box; margin: 0; padding: 0; user-select: none; -webkit-user-select: none; }
  html, body {
    width: 100%;
    height: 100%;
    overflow: hidden;
    background: transparent;
    font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", "Segoe UI Variable", "Segoe UI", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif;
    -webkit-font-smoothing: antialiased;
  }
  body {
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: flex-start;
    padding: ${PAD_TOP}px ${PAD_X}px ${PAD_BOTTOM}px;
    pointer-events: none;
  }
  #hud-stack {
    display: flex;
    flex-direction: column;
    align-items: center;
    max-width: 100%;
    pointer-events: none;
  }
  #pill {
    pointer-events: auto;
    height: ${PILL_H}px;
    max-width: 100%;
    display: inline-flex;
    align-items: center;
    gap: 8px;
    padding: 0 7px 0 7px;
    border-radius: 20px;
    background: #0b0b0c;
    color: #ffffff;
    border: 1px solid rgba(255, 255, 255, 0.14);
    box-shadow: 0 8px 20px rgba(0, 0, 0, 0.32);
    white-space: nowrap;
    --accent: #0074e8;
  }
  #avatar {
    width: 26px;
    height: 26px;
    border-radius: 50%;
    object-fit: cover;
    object-position: center top;
    background: rgba(255, 255, 255, 0.14);
    flex: 0 0 26px;
    display: none;
  }
  #avatar-fb {
    width: 26px;
    height: 26px;
    border-radius: 50%;
    background: var(--accent);
    color: #ffffff;
    font-size: 12px;
    font-weight: 700;
    display: flex;
    align-items: center;
    justify-content: center;
    flex: 0 0 26px;
  }
  #title {
    font-size: 13.5px;
    font-weight: 600;
    color: #ffffff;
    letter-spacing: -0.01em;
    line-height: 1;
    flex: 0 0 auto;
  }
  #sub {
    font-size: 13px;
    font-weight: 400;
    color: #ffffffa8;
    max-width: 240px;
    overflow: hidden;
    text-overflow: ellipsis;
    line-height: 1.2;
    min-width: 0;
  }
  #pill[data-mode="operating"] #sub {
    background: linear-gradient(90deg, #ffffff88 0%, #ffffff88 35%, #ffffff 50%, #ffffff88 65%, #ffffff88 100%);
    background-size: 220% 100%;
    -webkit-background-clip: text;
    background-clip: text;
    color: transparent;
    animation: panvoPillSheen 2.4s linear infinite;
  }
  @keyframes panvoPillSheen {
    0% { background-position: 100% 0; }
    100% { background-position: -100% 0; }
  }
  #btn {
    appearance: none;
    border: 0;
    outline: 0;
    cursor: pointer;
    font-family: inherit;
    font-size: 13px;
    font-weight: 600;
    color: #ffffff;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 5px;
    margin-left: 2px;
    flex: 0 0 auto;
    height: 26px;
    padding: 0 11px;
    border-radius: 999px;
    background: rgba(255, 255, 255, 0.14);
    transition: filter 120ms ease, transform 80ms ease, background 120ms ease;
  }
  #btn:hover { filter: brightness(1.14); }
  #btn:active { transform: scale(0.97); }
  #pill[data-mode="takeover"] #btn {
    height: 28px;
    padding: 0 14px 0 11px;
    background: #233378;
  }
  #pill[data-mode="takeover"] #sub {
    display: none !important;
  }
  #note-row {
    display: none;
    align-items: center;
    justify-content: center;
    margin-top: ${NOTE_GAP}px;
    max-width: 100%;
    pointer-events: none;
  }
  #hud-stack[data-mode="takeover"] #note-row {
    display: flex;
  }
  #note-bar {
    pointer-events: auto;
    display: flex;
    align-items: center;
    width: 214px;
    max-width: 100%;
    height: 32px;
    padding: 0 12px;
    border-radius: 999px;
    background: rgba(14, 15, 18, 0.84);
    backdrop-filter: blur(20px) saturate(1.7);
    -webkit-backdrop-filter: blur(20px) saturate(1.7);
    border: 1px solid rgba(255, 255, 255, 0.16);
    box-shadow: 0 6px 18px rgba(0, 0, 0, 0.24), inset 0 1px 0 rgba(255, 255, 255, 0.1);
    transform: scale(1);
    transition: width 260ms cubic-bezier(0.22, 1.18, 0.36, 1),
      height 220ms cubic-bezier(0.22, 1, 0.36, 1),
      transform 240ms cubic-bezier(0.22, 1.24, 0.36, 1),
      border-color 180ms ease,
      background 180ms ease,
      box-shadow 220ms ease;
  }
  #note-row.active #note-bar {
    width: 266px;
    height: 35px;
    transform: scale(1.02);
    background: rgba(12, 13, 17, 0.94);
    border-color: rgba(56, 189, 248, 0.68);
    box-shadow: 0 10px 26px rgba(0, 0, 0, 0.36), 0 0 0 2.5px rgba(56, 189, 248, 0.16), inset 0 1px 0 rgba(255, 255, 255, 0.14);
  }
  #note-in {
    appearance: none;
    border: 0;
    outline: none;
    background: transparent;
    user-select: text;
    -webkit-user-select: text;
    width: 100%;
    height: 100%;
    color: #ffffff;
    font-family: inherit;
    font-size: 12.5px;
    line-height: 1;
  }
  #note-in::placeholder {
    color: rgba(255, 255, 255, 0.52);
  }
  #note-send {
    appearance: none;
    border: 0;
    outline: 0;
    cursor: pointer;
    font-family: inherit;
    font-size: 12.5px;
    font-weight: 600;
    color: #ffffff;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 4px;
    flex: 0 0 auto;
    height: 35px;
    max-width: 0;
    padding: 0;
    margin-left: 0;
    border-radius: 999px;
    overflow: hidden;
    white-space: nowrap;
    background: linear-gradient(180deg, #1b88ff, #0070e6);
    box-shadow: 0 6px 16px rgba(0, 116, 232, 0.36), inset 0 1px 0 rgba(255, 255, 255, 0.28);
    opacity: 0;
    transform: scale(0.68) translateX(-10px);
    pointer-events: none;
    transition: max-width 260ms cubic-bezier(0.22, 1.24, 0.36, 1),
      padding 240ms cubic-bezier(0.22, 1.24, 0.36, 1),
      margin-left 240ms cubic-bezier(0.22, 1.24, 0.36, 1),
      opacity 180ms ease,
      transform 260ms cubic-bezier(0.34, 1.45, 0.64, 1),
      filter 120ms ease;
  }
  #note-row.active #note-send {
    max-width: 96px;
    padding: 0 13px;
    margin-left: 8px;
    opacity: 1;
    transform: scale(1) translateX(0);
    pointer-events: auto;
  }
  #note-send:hover { filter: brightness(1.1); }
  #note-send:active { transform: scale(0.95); }
  #note-send svg { width: 13px; height: 13px; flex: 0 0 13px; }
  #chk {
    width: 14px;
    height: 14px;
    display: none;
    flex: 0 0 14px;
  }
  #pill[data-mode="takeover"] #chk {
    display: inline-block;
  }
  @media (prefers-reduced-motion: reduce) {
    #pill[data-mode="operating"] #sub {
      animation: none;
      background: none;
      color: #ffffffcc;
    }
    #note-bar, #note-send { transition: none; }
  }
</style></head><body><div id="hud-stack" data-mode="operating"><div id="pill" data-mode="operating"><img id="avatar" draggable="false" alt=""><div id="avatar-fb">A</div><span id="title"></span><span id="sub"></span><button id="btn" type="button"><svg id="chk" viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="M3.2 8.4L6.5 11.6L12.8 4.8" stroke="#ffffff" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg><span id="btn-txt"></span></button></div><div id="note-row"><div id="note-bar"><input id="note-in" type="text" maxlength="500" autocomplete="off" spellcheck="false"></div><button id="note-send" type="button"><svg viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="M8 12.5V3.5M4.2 7.2L8 3.4L11.8 7.2" stroke="#ffffff" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"/></svg><span id="note-send-txt"></span></button></div></div><script>
  (() => {
    const stack = document.getElementById('hud-stack');
    const pill = document.getElementById('pill');
    const img = document.getElementById('avatar');
    const fb = document.getElementById('avatar-fb');
    const titleEl = document.getElementById('title');
    const subEl = document.getElementById('sub');
    const noteRow = document.getElementById('note-row');
    const noteIn = document.getElementById('note-in');
    const noteSend = document.getElementById('note-send');
    const noteSendTxt = document.getElementById('note-send-txt');
    const btn = document.getElementById('btn');
    const btnTxt = document.getElementById('btn-txt');
    let curMode = 'operating';
    let doneLabel = '';
    let sendLabel = '';
    let noteFocused = false;
    let lastReportedW = 0;

    img.addEventListener('error', () => {
      img.style.display = 'none';
      fb.textContent = (img.alt || 'A').slice(0, 1);
      fb.style.display = 'flex';
    });

    const reportWidth = () => {
      requestAnimationFrame(() => {
        const pw = Math.ceil(pill.getBoundingClientRect().width);
        const w = curMode === 'takeover' ? Math.max(pw, 384) : pw;
        if (w > 40 && Math.abs(w - lastReportedW) >= 2) {
          lastReportedW = w;
          try { console.debug('__PANVO_AI_PILL_W__:' + w); } catch {}
        }
      });
    };

    const syncNoteState = () => {
      const hasNote = curMode === 'takeover' && Boolean(noteIn.value.trim());
      noteRow.classList.toggle('active', curMode === 'takeover' && (noteFocused || hasNote));
      btnTxt.textContent = doneLabel;
      noteSendTxt.textContent = sendLabel || doneLabel;
    };

    const submitAction = () => {
      const act = curMode === 'takeover' ? 'resume' : 'takeover';
      if (act === 'resume') {
        const note = String(noteIn.value || '').trim();
        noteIn.value = '';
        noteFocused = false;
        noteIn.blur();
        syncNoteState();
        try { console.debug('__PANVO_AI_PILL_ACT_JSON__:' + JSON.stringify({ act, note })); } catch {}
      } else {
        try { console.debug('__PANVO_AI_PILL_ACT__:' + act); } catch {}
      }
    };

    noteIn.addEventListener('focus', () => {
      noteFocused = true;
      syncNoteState();
    });
    noteIn.addEventListener('blur', () => {
      noteFocused = false;
      syncNoteState();
    });
    noteIn.addEventListener('input', syncNoteState);
    noteIn.addEventListener('keydown', (ev) => {
      if (ev.key === 'Enter' && !ev.isComposing && ev.keyCode !== 229) {
        ev.preventDefault();
        ev.stopPropagation();
        submitAction();
      } else if (ev.key === 'Escape') {
        noteIn.blur();
      }
    });

    noteSend.addEventListener('mousedown', (ev) => {
      ev.preventDefault();
    });
    noteSend.addEventListener('click', (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      submitAction();
    });

    btn.addEventListener('mousedown', (ev) => {
      ev.preventDefault();
    });
    btn.addEventListener('click', (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      submitAction();
    });

    window.__setPill = (p) => {
      const d = p || {};
      const prevMode = curMode;
      curMode = d.mode === 'takeover' ? 'takeover' : 'operating';
      stack.dataset.mode = curMode;
      pill.dataset.mode = curMode;
      pill.style.setProperty('--accent', d.accent || '#0074e8');
      const title = String(d.title || '');
      titleEl.textContent = title;
      const sub = String(d.sub || '');
      if (sub) {
        subEl.textContent = sub;
        subEl.style.display = '';
      } else {
        subEl.textContent = '';
        subEl.style.display = 'none';
      }
      doneLabel = String(d.btnText || '');
      sendLabel = String(d.sendBtnText || '');
      if (d.notePlaceholder) noteIn.placeholder = String(d.notePlaceholder);
      if (prevMode === 'takeover' && curMode !== 'takeover') {
        noteIn.value = '';
        noteFocused = false;
        noteIn.blur();
      }
      syncNoteState();
      if (d.avatar) {
        if (img.getAttribute('src') !== d.avatar) img.src = d.avatar;
        img.alt = title;
        img.style.display = 'block';
        fb.style.display = 'none';
      } else {
        img.style.display = 'none';
        fb.textContent = (title || 'A').slice(0, 1);
        fb.style.display = 'flex';
      }
      reportWidth();
    };
  })();
</script></body></html>`;

function initAiHudPill(ctx) {
  const pillViews = new Map(); // winId -> { view, ownerId, ready, pending, measuredW, lastBoundsKey, lastSig }
  const pillStates = new Map(); // winId -> last active state (only retained while expanded-eligible or temporarily hidden)
  const measuredWidthBySig = new Map(); // sig -> last measured pill width in px
  let parkedPill = null; // { entry, timer } for seamless zero-flicker handoff during tab switches

  function disposeEntry(entry) {
    if (!entry) return;
    const v = entry.view;
    if (!v) return;
    try { ctx.win?.contentView?.removeChildView?.(v); } catch {}
    try {
      if (v.webContents && !v.webContents.isDestroyed()) v.webContents.close();
    } catch {}
  }

  function flushParkedPill() {
    if (!parkedPill) return;
    const p = parkedPill;
    parkedPill = null;
    if (p.timer) clearTimeout(p.timer);
    disposeEntry(p.entry);
  }

  function removeViewOnly(id, opts = {}) {
    const entry = pillViews.get(id);
    if (!entry) return;
    pillViews.delete(id);
    if (opts.park && entry.view && !entry.view.webContents.isDestroyed()) {
      flushParkedPill();
      const timer = setTimeout(() => {
        if (parkedPill && parkedPill.entry === entry) {
          parkedPill = null;
          disposeEntry(entry);
        }
      }, 45);
      if (timer.unref) timer.unref();
      parkedPill = { entry, timer };
      return;
    }
    disposeEntry(entry);
  }

  function destroyAiHudPill(winId, opts = {}) {
    const id = Number(winId);
    if (!Number.isFinite(id)) return;
    const shouldPark = Boolean(opts.keepState && !opts.clearState && !ctx.viewsHidden);
    removeViewOnly(id, { park: shouldPark });
    if (opts.clearState || !opts.keepState) {
      pillStates.delete(id);
    }
  }

  function destroyAllAiHudPills(opts = {}) {
    flushParkedPill();
    for (const id of [...pillViews.keys()]) {
      removeViewOnly(id);
    }
    if (opts.clearState || !opts.keepState) {
      pillStates.clear();
    }
  }

  function pushToEntry(entry, payload) {
    if (!entry || !entry.view || entry.view.webContents.isDestroyed()) return;
    entry.view.webContents.executeJavaScript(`window.__setPill && window.__setPill(${JSON.stringify(payload)})`).catch(() => {});
  }

  function applyBounds(id, entry, state) {
    const t = ctx.wins?.get?.(id);
    if (!t || !t.bounds || !entry?.view || entry.view.webContents.isDestroyed()) return;
    const bounds = computeAiHudPillBounds(t.bounds, state, entry.measuredW);
    const bKey = `${bounds.x},${bounds.y},${bounds.width},${bounds.height}`;
    if (bKey !== entry.lastBoundsKey) {
      entry.lastBoundsKey = bKey;
      try { entry.view.setBounds(bounds); } catch {}
    }
  }

  function ensurePillEntry(id) {
    const existing = pillViews.get(id);
    if (existing && existing.view && !existing.view.webContents.isDestroyed()) return existing;
    if (existing) removeViewOnly(id);
    if (!ctx.win || ctx.win.isDestroyed()) return null;

    // Seamless tab-switch handoff: adopt parked pill view directly without destroy/reload flicker
    if (parkedPill && parkedPill.entry && parkedPill.entry.view && !parkedPill.entry.view.webContents.isDestroyed()) {
      const adopted = parkedPill.entry;
      if (parkedPill.timer) clearTimeout(parkedPill.timer);
      parkedPill = null;
      adopted.ownerId = id;
      pillViews.set(id, adopted);
      ctx.raiseSystemOverlays?.();
      return adopted;
    }

    const view = new WebContentsView({
      webPreferences: {
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
      },
    });
    view.setBackgroundColor('#00000000');
    const wc = view.webContents;
    const entry = {
      view,
      ownerId: id,
      ready: false,
      pending: null,
      measuredW: 0,
      lastBoundsKey: '',
      lastSig: '',
    };
    pillViews.set(id, entry);

    ctx.registerNonFocusableOverlayWc?.(wc);
    wc.on('focus', () => {
      // Allow typing into the takeover inline note input; keep operating mode non-focusable.
      if (pillStates.get(entry.ownerId)?.mode === 'takeover') return;
      ctx.bounceFocusFromNonFocusableWc?.(wc);
    });
    wc.on('will-navigate', (ev) => {
      ev.preventDefault();
    });
    wc.on('console-message', (ev, _level, message) => {
      const curId = entry.ownerId;
      const msg = typeof ev?.message === 'string' ? ev.message : String(message || '');
      if (msg.startsWith('__PANVO_AI_PILL_ACT_JSON__:')) {
        try {
          const parsed = JSON.parse(msg.slice('__PANVO_AI_PILL_ACT_JSON__:'.length));
          const act = String(parsed?.act || '').trim();
          const note = typeof parsed?.note === 'string' ? parsed.note.trim().slice(0, 1000) : '';
          if (act === 'takeover' || act === 'resume') {
            const t = ctx.wins?.get?.(curId);
            try { t?._triggerHudAction?.(act, { note }); } catch {}
          }
        } catch {}
      } else if (msg.startsWith('__PANVO_AI_PILL_ACT__:')) {
        const act = msg.slice('__PANVO_AI_PILL_ACT__:'.length).trim();
        if (act === 'takeover' || act === 'resume') {
          const t = ctx.wins?.get?.(curId);
          try { t?._triggerHudAction?.(act); } catch {}
        }
      } else if (msg.startsWith('__PANVO_AI_PILL_W__:')) {
        const w = Number(msg.slice('__PANVO_AI_PILL_W__:'.length).trim());
        if (Number.isFinite(w) && w > 40) {
          const nextW = Math.ceil(w);
          entry.measuredW = nextW;
          if (entry.lastSig) {
            measuredWidthBySig.set(entry.lastSig, nextW);
            if (measuredWidthBySig.size > 40) {
              const firstKey = measuredWidthBySig.keys().next().value;
              if (firstKey !== undefined) measuredWidthBySig.delete(firstKey);
            }
          }
          const st = pillStates.get(curId);
          if (st && isAiHudPillEligible(ctx, curId, st)) {
            applyBounds(curId, entry, st);
          }
        }
      }
    });

    const mount = () => {
      if (ctx.win && !ctx.win.isDestroyed()) {
        ctx.win.contentView.addChildView(view);
        ctx.raiseSystemOverlays?.();
      }
    };
    if (ctx.preserveFocusAcrossOverlayOp) ctx.preserveFocusAcrossOverlayOp(mount, wc);
    else mount();

    wc.once('did-finish-load', () => {
      if (pillViews.get(entry.ownerId) !== entry || wc.isDestroyed()) return;
      entry.ready = true;
      if (entry.pending) {
        const next = entry.pending;
        entry.pending = null;
        pushToEntry(entry, next);
      }
    });

    wc.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(PILL_HTML)).catch((err) => {
      logger.warn('overlay', 'aiHudPill loadURL failed', { winId: id, error: String(err?.message || err || '').slice(0, 160) });
    });

    return entry;
  }

  function syncAiHudPill(winId, state) {
    const id = Number(winId);
    if (!Number.isFinite(id)) return;
    const t = ctx.wins?.get?.(id);
    const retainable = Boolean(state && state.active && t && !t._closed && !t._closing && t.aiManaged && !t.aiPip && t.aiLocation !== 'drawer');
    if (retainable) {
      pillStates.set(id, {
        active: true,
        mode: state.mode === 'takeover' ? 'takeover' : 'operating',
        title: String(state.title || ''),
        sub: String(state.sub || ''),
        accent: String(state.accent || '#0074e8'),
        avatar: String(state.avatar || ''),
        btnText: String(state.btnText || ''),
        sendBtnText: String(state.sendBtnText || ''),
        notePlaceholder: String(state.notePlaceholder || ''),
      });
    } else {
      pillStates.delete(id);
    }

    const st = pillStates.get(id);
    if (!isAiHudPillEligible(ctx, id, st)) {
      removeViewOnly(id);
      return;
    }

    const entry = ensurePillEntry(id);
    if (!entry) return;
    const sig = `${st.mode}|${st.title}|${st.sub}|${st.accent}|${st.btnText}|${st.sendBtnText}|${st.notePlaceholder}|${st.avatar ? st.avatar.length : 0}`;
    if (sig !== entry.lastSig) {
      const cachedW = measuredWidthBySig.get(sig);
      if (cachedW) entry.measuredW = cachedW;
      entry.lastSig = sig;
      if (entry.ready) {
        entry.pending = null;
        pushToEntry(entry, st);
      } else {
        entry.pending = st;
      }
    }
    applyBounds(id, entry, st);
  }

  function repositionAiHudPill(winId) {
    const id = Number(winId);
    if (!Number.isFinite(id)) return;
    const t = ctx.wins?.get?.(id);
    if (!t || t._closed || t._closing || !t.aiManaged || t.aiPip || t.aiLocation === 'drawer') {
      destroyAiHudPill(id, { clearState: true });
      return;
    }
    const st = pillStates.get(id);
    if (!st || !isAiHudPillEligible(ctx, id, st)) {
      removeViewOnly(id);
      return;
    }
    const existing = pillViews.get(id);
    if (existing && existing.view && !existing.view.webContents.isDestroyed()) {
      applyBounds(id, existing, st);
    } else {
      syncAiHudPill(id, st);
    }
  }

  function hasAiHudPillState(winId) {
    const id = Number(winId);
    if (!Number.isFinite(id)) return false;
    return Boolean(pillStates.get(id)?.active);
  }

  function getAiHudPillViews() {
    const out = [];
    for (const entry of pillViews.values()) {
      if (entry?.view && !entry.view.webContents.isDestroyed()) out.push(entry.view);
    }
    return out;
  }

  Object.assign(ctx, {
    syncAiHudPill,
    repositionAiHudPill,
    destroyAiHudPill,
    destroyAllAiHudPills,
    hasAiHudPillState,
    getAiHudPillViews,
  });

  return {
    syncAiHudPill,
    repositionAiHudPill,
    destroyAiHudPill,
    destroyAllAiHudPills,
    hasAiHudPillState,
    getAiHudPillViews,
  };
}

module.exports = {
  initAiHudPill,
  isAiHudPillEligible,
  computeAiHudPillBounds,
  estimatePillWidth,
};

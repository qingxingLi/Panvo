'use strict';

// Panvo Built-in AI Assistant — Native WebContentsView Floating Panel & Minimized Orb
// Mirrors Muse's WebContentsView overlay architecture so both the floating AI window
// and the minimized orb pill float cleanly above full-width live web pages with zero flicker.

const fs = require('node:fs');
const path = require('node:path');
let _electron = {};
try { _electron = require('electron'); } catch {}
const { WebContentsView, ipcMain, screen, app } = _electron;
const { ORB_MARQUEE_CSS, ORB_MARQUEE_SCRIPT, rectsOverlap, clampOrbCoords, startOrbScreenDrag } = require('./orb-shared');

const ORB_W = 108;
const ORB_H = 38;
const PANEL_DEF_W = 396;
const PANEL_DEF_H = 590;
const PANEL_TOP_MIN = 36;
const PANEL_BOTTOM_MARGIN = 8;

function buildRobotSvg() {
  return `<svg class="robot-svg" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 420 420">
    <defs>
      <linearGradient id="rf" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="#3F4754"/><stop offset="32%" stop-color="#1E242D"/><stop offset="70%" stop-color="#13171D"/><stop offset="100%" stop-color="#2E3540"/></linearGradient>
      <linearGradient id="rs" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="#F8FAFC"/><stop offset="55%" stop-color="#E2E8F0"/><stop offset="100%" stop-color="#CBD5E1"/></linearGradient>
      <linearGradient id="re" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="#334155"/><stop offset="100%" stop-color="#0F172A"/></linearGradient>
      <linearGradient id="rsh" x1="0" y1="0" x2="1" y2="0"><stop offset="0%" stop-color="#fff" stop-opacity="0"/><stop offset="50%" stop-color="#fff" stop-opacity=".45"/><stop offset="100%" stop-color="#fff" stop-opacity="0"/></linearGradient>
      <clipPath id="rc"><rect x="81" y="131" width="258" height="138" rx="31"/></clipPath>
    </defs>
    <g class="rh-float">
      <rect x="72" y="122" width="276" height="156" rx="38" fill="url(#rs)" stroke="url(#rf)" stroke-width="11"/>
      <rect x="82" y="132" width="256" height="136" rx="30" fill="none" stroke="#FFF" stroke-width="2.5" opacity=".78"/>
      <g clip-path="url(#rc)">
        <g class="rh-look"><g class="rh-blink">
          <rect x="143" y="164" width="28" height="44" rx="14" fill="url(#re)"/>
          <circle cx="152" cy="177" r="4.4" fill="#FFF" opacity=".94"/>
          <rect x="249" y="164" width="28" height="44" rx="14" fill="url(#re)"/>
          <circle cx="258" cy="177" r="4.4" fill="#FFF" opacity=".94"/>
        </g></g>
        <path d="M 181 226 Q 210 245 239 226" fill="none" stroke="#334155" stroke-width="8" stroke-linecap="round"/>
        <rect class="rh-sheen" x="72" y="112" width="90" height="176" fill="url(#rsh)"/>
      </g>
    </g>
  </svg>`;
}

function buildOrbHtml() {
  const isWin = process.platform === 'win32';
  return 'data:text/html;charset=utf-8,' + encodeURIComponent(`<!doctype html><html><head><meta charset="utf-8"><style>
    *{box-sizing:border-box;margin:0;padding:0;-webkit-user-select:none;font-family:-apple-system,"SF Pro Text","PingFang SC",sans-serif}
    html,body{width:100%;height:100%;overflow:hidden;background:transparent}
    .pill{position:relative;width:100%;height:100%;border-radius:19px;cursor:pointer;
      display:flex;align-items:center;gap:6px;padding:4px 11px 4px 4px;
      background:rgba(58,54,48,.88);border:1px solid rgba(255,255,255,.22);
      box-shadow:inset 0 1px 0 rgba(255,255,255,.16);transition:opacity .18s ease,background .15s,transform .18s cubic-bezier(.22,1,.36,1)}
    .pill:hover{background:rgba(68,64,58,.94)}
    .pill.dimmed{opacity:.28}
    .pill.dimmed:hover{opacity:.96}
    .pill.pop{animation:orb-pop .24s cubic-bezier(.22,1,.36,1)}
    @keyframes orb-pop{0%{opacity:0;transform:scale(.76) translateY(4px)}100%{opacity:1;transform:scale(1) translateY(0)}}
    .pill.busy{border-color:rgba(96,165,250,.7)}
    .pill.in-call{border-color:rgba(52,211,153,.78);box-shadow:inset 0 1px 0 rgba(255,255,255,.18),0 0 0 1px rgba(52,211,153,.2)}
    .pill.in-call.speaking{border-color:rgba(96,165,250,.85);box-shadow:inset 0 1px 0 rgba(255,255,255,.18),0 0 0 1px rgba(96,165,250,.22)}
    .pill.in-call.thinking{border-color:rgba(167,139,250,.82);box-shadow:inset 0 1px 0 rgba(255,255,255,.18),0 0 0 1px rgba(167,139,250,.2)}
    .pill.in-call.muted{border-color:rgba(248,113,113,.75);box-shadow:inset 0 1px 0 rgba(255,255,255,.16),0 0 0 1px rgba(248,113,113,.18)}
    .orb-wrap{position:relative;width:30px;height:30px;flex:none}
    .orb{width:30px;height:30px;border-radius:50%;overflow:hidden;display:flex;align-items:center;justify-content:center;background:rgba(255,255,255,.14)}
    .orb img{width:100%;height:100%;object-fit:cover;display:block}
    .orb .robot-svg{width:30px;height:30px;display:block}
    .rh-float{animation:bob 3.2s ease-in-out infinite;transform-origin:210px 200px}
    .rh-blink{animation:blink 3.8s ease-in-out infinite;transform-origin:210px 186px}
    .rh-look{animation:look 6.4s ease-in-out infinite}
    .rh-sheen{animation:sheen 4.6s ease-in-out infinite}
    body.platform-win .rh-float,body.platform-win .rh-blink,body.platform-win .rh-look,body.platform-win .rh-sheen{animation:none}
    body.platform-win .pill:hover .rh-float,body.platform-win .pill.busy .rh-float,body.platform-win .pill.in-call .rh-float{animation:bob 3.2s ease-in-out infinite}
    body.platform-win .pill:hover .rh-blink,body.platform-win .pill.busy .rh-blink,body.platform-win .pill.in-call .rh-blink{animation:blink 3.8s ease-in-out infinite}
    body.platform-win .pill:hover .rh-look,body.platform-win .pill.busy .rh-look,body.platform-win .pill.in-call .rh-look{animation:look 6.4s ease-in-out infinite}
    body.platform-win .pill:hover .rh-sheen,body.platform-win .pill.busy .rh-sheen,body.platform-win .pill.in-call .rh-sheen{animation:sheen 4.6s ease-in-out infinite}
    @keyframes bob{0%,100%{transform:translateY(0)}50%{transform:translateY(-10px)}}
    @keyframes blink{0%,44%,49%,86%,91%,100%{transform:scaleY(1)}46.5%,88.5%{transform:scaleY(.08)}}
    @keyframes look{0%,20%,100%{transform:translateX(0)}32%,44%{transform:translateX(10px)}62%,74%{transform:translateX(-10px)}}
    @keyframes sheen{0%,18%{transform:translateX(-220px) skewX(-20deg);opacity:0}26%{opacity:1}48%{transform:translateX(420px) skewX(-20deg);opacity:0}100%{transform:translateX(420px) skewX(-20deg);opacity:0}}
    .badge{position:absolute;top:-2px;right:-3px;min-width:15px;height:15px;padding:0 4px;border-radius:8px;
      background:#ff3b30;color:#fff;font-size:10px;font-weight:700;line-height:12px;
      display:none;align-items:center;justify-content:center;
      border:1.5px solid rgba(58,54,48,.94);pointer-events:none;z-index:2}
    .badge.show{display:flex}${ORB_MARQUEE_CSS}
    .orb-wave{display:none;flex:1;min-width:0;height:22px;align-items:center;justify-content:center;gap:3px;padding:0 2px}
    .orb-wave i{display:block;width:3px;height:4px;border-radius:999px;background:#34d399;transition:height .08s linear,background-color .16s ease,opacity .16s ease}
    .pill.in-call .lbl{display:none}
    .pill.in-call .orb-wave{display:flex}
    .pill.in-call.speaking .orb-wave i{background:#60a5fa}
    .pill.in-call.thinking .orb-wave i{background:#a78bfa}
    .pill.in-call.starting .orb-wave i{background:#94a3b8}
    .pill.in-call.muted .orb-wave i{background:#f87171;opacity:.6}
  </style></head><body class="${isWin ? 'platform-win' : ''}">
    <div class="pill" id="pill">
      <div class="orb-wrap">
        <div class="orb" id="orb">${buildRobotSvg()}</div>
        <span class="badge" id="badge"></span>
      </div>
      <span class="lbl" id="lbl"><span class="lbl-txt" id="lbl-txt">Panvo</span></span>
      <span class="orb-wave" id="orb-wave" aria-hidden="true"><i></i><i></i><i></i><i></i><i></i><i></i></span>
    </div>
    <script>
      const pill = document.getElementById('pill');
      const orb = document.getElementById('orb');
      const lbl = document.getElementById('lbl');
      const lblTxt = document.getElementById('lbl-txt');
      const badge = document.getElementById('badge');
      const waveBars = Array.from(document.querySelectorAll('#orb-wave i'));
      const robotHtml = ${JSON.stringify(buildRobotSvg())};
      let wavePhase = 0;
      const updateVoiceWave = (vc) => {
        const active = Boolean(vc && vc.active);
        const muted = Boolean(vc && vc.muted);
        const phase = String(vc && vc.phase || 'idle');
        pill.classList.toggle('in-call', active);
        pill.classList.toggle('listening', active && !muted && phase === 'listening');
        pill.classList.toggle('speaking', active && phase === 'speaking');
        pill.classList.toggle('thinking', active && phase === 'thinking');
        pill.classList.toggle('starting', active && !muted && phase === 'starting');
        pill.classList.toggle('muted', active && muted);
        if (!active || !waveBars.length) return;
        const lvl = muted ? 0 : Math.max(0, Math.min(1, Number(vc.level) || 0));
        wavePhase += 0.55;
        const weights = [0.46, 0.82, 1.0, 0.9, 0.72, 0.42];
        waveBars.forEach((bar, idx) => {
          let h = 4;
          if (muted) {
            h = 3;
          } else if (phase === 'thinking' || phase === 'starting') {
            h = Math.round(5 + Math.abs(Math.sin(wavePhase + idx * 0.7)) * 6);
          } else {
            const floor = phase === 'speaking' ? 5 : 4;
            const ripple = 0.78 + 0.22 * Math.sin(wavePhase + idx * 0.9);
            h = Math.round(floor + lvl * 14 * weights[idx] * ripple);
          }
          bar.style.height = Math.max(3, Math.min(18, h)) + 'px';
        });
      };
      window.__panvoAgentOrbPop = () => {
        pill.classList.remove('pop');
        void pill.offsetWidth;
        pill.classList.add('pop');
      };${ORB_MARQUEE_SCRIPT}
      window.__panvoAgentOrbUpdate = (st) => {
        if (!st) return;
        const nextName = st.name || 'Panvo';
        lblTxt.textContent = nextName;
        pill.title = nextName;
        requestAnimationFrame(syncOverflow);
        pill.classList.toggle('busy', Boolean(st.busy));
        pill.classList.toggle('dimmed', Boolean(st.dimmed));
        updateVoiceWave(st.voiceCall);
        const av = String(st.avatar || '');
        if (/^data:image\\//i.test(av)) {
          orb.innerHTML = '<img src="' + av.replace(/"/g, '&quot;') + '" alt="" draggable="false">';
        } else {
          if (!orb.querySelector('.robot-svg')) orb.innerHTML = robotHtml;
        }
        const n = Number(st.unreadCount) || 0;
        if (n > 0) {
          badge.textContent = n > 9 ? '9+' : String(n);
          badge.classList.add('show');
        } else {
          badge.classList.remove('show');
        }
      };
      let down = false;
      const finish = (allowClick = true) => {
        if (!down) return;
        down = false;
        location.href = allowClick ? 'panvo-agent://orb-drag-end' : 'panvo-agent://orb-drag-end?cancel=1';
      };
      pill.addEventListener('dragstart', (e) => e.preventDefault());
      pill.addEventListener('pointerdown', (e) => {
        if (e.button !== 0) return;
        e.preventDefault();
        down = true;
        try { pill.setPointerCapture(e.pointerId); } catch {}
        location.href = 'panvo-agent://orb-drag-start';
      });
      pill.addEventListener('pointerup', () => finish(true));
      window.addEventListener('pointerup', () => finish(true));
      pill.addEventListener('pointercancel', () => finish(false));
      pill.addEventListener('lostpointercapture', (e) => {
        if (e && typeof e.buttons === 'number' && (e.buttons & 1)) return;
        finish(false);
      });
      window.addEventListener('blur', () => finish(false));
    </script>
  </body></html>`);
}

function initAgentOrb(ctx, { getConfig, isKeyMissing, onSetEnabled } = {}) {
  let orbView = null;
  let orbVisible = false;
  let orbReady = false;

  let panelView = null;
  let panelVisible = false;
  let panelReady = false;
  let panelTiled = false;
  let enabled = getConfig?.()?.enabled !== false;
  let unreadCount = 0;
  let busy = false;
  let dimmed = false;
  let voiceCall = { active: false, phase: 'idle', level: 0, muted: false };
  let activeDragTimer = null;
  let activeDragStartBounds = null;
  let activeDragWasTiled = false;
  let orbDragTimer = null;
  let orbDragOrigin = null;
  let orbDragged = false;
  let orbPointerDown = false;
  let hidePanelTimer = null;
  let lastOpenAt = 0;
  let pendingQuote = '';
  const quickAskTplCache = new Map();

  function resolveQuickAskLabel(cfg) {
    const rawLang = String(ctx.store?.settings?.language || '').trim();
    const locale = rawLang && rawLang !== 'system' ? rawLang : String(app?.getLocale?.() || 'zh-CN');
    const low = locale.toLowerCase();
    let lang = 'zh-CN';
    if (low.startsWith('zh-tw') || low.startsWith('zh-hk') || low.startsWith('zh-mo') || low.includes('hant')) {
      lang = 'zh-TW';
    } else if (low.startsWith('en')) {
      lang = 'en-US';
    }
    let tpl = quickAskTplCache.get(lang);
    if (!tpl) {
      try {
        const raw = fs.readFileSync(path.join(__dirname, '..', 'locales', `${lang}.json`), 'utf8');
        const parsed = JSON.parse(raw);
        tpl = String(parsed?.agent?.quickAskPill || '');
      } catch {
        tpl = '';
      }
      if (!tpl) tpl = lang === 'en-US' ? 'Ask {name}' : (lang === 'zh-TW' ? '問問 {name}' : '问问 {name}');
      quickAskTplCache.set(lang, tpl);
    }
    const name = String(cfg?.assistantName || 'Panvo').trim() || 'Panvo';
    return tpl.replace(/\{name\}/g, name);
  }

  function flushPendingQuote() {
    if (!pendingQuote || !panelReady || !isAlive(panelView)) return;
    const text = pendingQuote;
    pendingQuote = '';
    try { panelView.webContents.send('agent-inject-quote', { text }); } catch {}
  }

  function clearHideTimer() {
    if (hidePanelTimer) {
      clearTimeout(hidePanelTimer);
      hidePanelTimer = null;
    }
  }

  function stopDragTimer() {
    if (activeDragTimer) {
      clearInterval(activeDragTimer);
      activeDragTimer = null;
    }
  }

  function stopOrbDrag(commit = true, { allowClick = true } = {}) {
    if (orbDragTimer) {
      clearInterval(orbDragTimer);
      orbDragTimer = null;
    }
    const wasDragged = orbDragged;
    const origin = orbDragOrigin;
    orbDragOrigin = null;
    orbDragged = false;
    orbPointerDown = false;
    if (!commit || !origin) return;
    if (!wasDragged) {
      if (!allowClick) {
        if (isAlive(orbView)) ctx.bounceFocusFromNonFocusableWc?.(orbView.webContents);
        return;
      }
      console.info('[agent-orb] orb clicked -> openPanel');
      openPanel();
      return;
    }
    if (isAlive(orbView) && ctx.win && !ctx.win.isDestroyed()) {
      const b = ctx.win.getContentBounds();
      const cur = orbView.getBounds();
      const clamped = clampOrbCoords(cur.x, cur.y, b, ORB_W, ORB_H);
      saveOrbPos(clamped);
      try { orbView.setBounds({ x: clamped.x, y: clamped.y, width: ORB_W, height: ORB_H }); } catch {}
      ctx.bounceFocusFromNonFocusableWc?.(orbView.webContents);
    }
  }

  function startOrbDrag() {
    stopOrbDrag(false);
    orbDragged = false;
    const session = startOrbScreenDrag({
      screen,
      isReady: () => Boolean(ctx.win && !ctx.win.isDestroyed() && isAlive(orbView)),
      getContentBounds: () => ctx.win.getContentBounds(),
      getOrbView: () => (isAlive(orbView) ? orbView : null),
      getOrbSize: () => ({ width: ORB_W, height: ORB_H }),
      onInvalid: () => stopOrbDrag(false),
      onDraggedState: (d) => { orbDragged = d; },
    });
    if (session) {
      orbDragTimer = session.timer;
      orbDragOrigin = session.origin;
    }
  }

  function isAlive(v) {
    try { return Boolean(v && v.webContents && !v.webContents.isDestroyed()); } catch { return false; }
  }

  function isPointInsideAlertOverlay(curPt, wb) {
    const rx = curPt.x - wb.x;
    const ry = curPt.y - wb.y;
    for (const av of [ctx.aiAlertView, ctx.museAlertView]) {
      if (!av || av.webContents?.isDestroyed?.()) continue;
      if (typeof av.getVisible === 'function' && !av.getVisible()) continue;
      try {
        const ab = av.getBounds();
        if (ab && ab.width > 1 && ab.height > 1
          && rx >= ab.x && rx <= ab.x + ab.width
          && ry >= ab.y && ry <= ab.y + ab.height) {
          return true;
        }
      } catch {}
    }
    return false;
  }

  function loadSavedOrbPos() {
    const p = ctx.store?.settings?.panvoAgent?.orbPos;
    if (p && Number.isFinite(Number(p.x)) && Number.isFinite(Number(p.y))) {
      return { x: Math.round(Number(p.x)), y: Math.round(Number(p.y)) };
    }
    return null;
  }

  function saveOrbPos(pos) {
    if (!ctx.store?.settings) return;
    if (!ctx.store.settings.panvoAgent) ctx.store.settings.panvoAgent = {};
    ctx.store.settings.panvoAgent.orbPos = { x: Math.round(pos.x), y: Math.round(pos.y) };
    try { ctx.saveStoreSoon?.() || ctx.saveStore?.(); } catch {}
  }

  function loadSavedPanelBounds() {
    const b = ctx.store?.settings?.panvoAgent?.panelBounds;
    if (b && Number.isFinite(Number(b.width)) && Number.isFinite(Number(b.height))) {
      return {
        x: Number.isFinite(Number(b.x)) ? Math.round(Number(b.x)) : null,
        y: Number.isFinite(Number(b.y)) ? Math.round(Number(b.y)) : null,
        width: Math.round(Number(b.width)),
        height: Math.round(Number(b.height)),
      };
    }
    return null;
  }

  function savePanelBounds(rect) {
    if (!ctx.store?.settings) return;
    if (!ctx.store.settings.panvoAgent) ctx.store.settings.panvoAgent = {};
    ctx.store.settings.panvoAgent.panelBounds = {
      x: Math.round(rect.x),
      y: Math.round(rect.y),
      width: Math.round(rect.width),
      height: Math.round(rect.height),
    };
    try { ctx.saveStoreSoon?.() || ctx.saveStore?.(); } catch {}
  }

  function getOtherOrbRects() {
    const rects = [];
    try {
      const others = ctx.getMuseOverlayViews?.() || [];
      for (const v of others) {
        if (!v || v === orbView || !isAlive(v)) continue;
        const rb = v.getBounds?.();
        if (!rb || rb.width <= 0 || rb.height <= 0) continue;
        if (rb.width <= 220 && rb.height <= 80) rects.push(rb);
      }
    } catch {}
    return rects;
  }

  function getOrbBounds() {
    if (!ctx.win || ctx.win.isDestroyed()) return { x: 12, y: 120, width: ORB_W, height: ORB_H };
    const b = ctx.win.getContentBounds();
    const w = ORB_W;
    const h = ORB_H;
    const minX = 8;
    const maxX = Math.max(minX, b.width - w - 8);
    const minY = 36;
    const maxY = Math.max(minY, b.height - h - 16);
    const saved = loadSavedOrbPos();
    const rawX = saved ? saved.x : Math.max(12, b.width - w - 12);
    const rawY = saved ? saved.y : Math.max(44, Math.min(maxY, Math.round(b.height * 0.34)));
    let x = Math.max(minX, Math.min(maxX, Math.round(rawX)));
    let y = Math.max(minY, Math.min(maxY, Math.round(rawY)));
    const others = getOtherOrbRects();
    for (let pass = 0; pass < 4 && others.length; pass++) {
      const hit = others.find((r) => rectsOverlap({ x, y, width: w, height: h }, r, 4));
      if (!hit) break;
      const aboveY = hit.y - h - 8;
      const belowY = hit.y + hit.height + 8;
      if (aboveY >= minY) {
        y = aboveY;
      } else if (belowY <= maxY) {
        y = belowY;
      } else {
        x = Math.max(minX, hit.x - w - 8);
      }
    }
    return { x, y, width: w, height: h };
  }

  function getPanelBounds() {
    if (!ctx.win || ctx.win.isDestroyed()) return { x: 12, y: PANEL_TOP_MIN, width: PANEL_DEF_W, height: PANEL_DEF_H };
    const b = ctx.win.getContentBounds();
    const maxH = Math.max(380, b.height - PANEL_TOP_MIN - PANEL_BOTTOM_MARGIN);
    if (panelTiled) {
      const w = Math.min(440, b.width - 24);
      const h = maxH;
      return { x: Math.max(12, b.width - w - 12), y: PANEL_TOP_MIN, width: w, height: h };
    }
    const saved = loadSavedPanelBounds();
    const w = Math.max(320, Math.min(720, Math.min(saved?.width || PANEL_DEF_W, b.width - 24)));
    const h = Math.max(380, Math.min(maxH, saved?.height || PANEL_DEF_H));
    const maxX = Math.max(12, b.width - w - 12);
    const maxY = Math.max(PANEL_TOP_MIN, b.height - h - PANEL_BOTTOM_MARGIN);
    const x = saved?.x != null ? Math.max(12, Math.min(maxX, saved.x)) : maxX;
    const y = saved?.y != null ? Math.max(PANEL_TOP_MIN, Math.min(maxY, saved.y)) : Math.max(PANEL_TOP_MIN, maxY);
    return { x, y, width: w, height: h };
  }

  function ensureOrbView() {
    if (orbView && orbView.webContents && !orbView.webContents.isDestroyed()) return orbView;
    orbReady = false;
    orbView = new WebContentsView({
      webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true },
    });
    orbView.setBackgroundColor('#00000000');
    try { orbView.setBorderRadius?.(19); } catch {}
    try { orbView.webContents.setBackgroundThrottling?.(true); } catch {}
    ctx.registerNonFocusableOverlayWc?.(orbView.webContents);
    orbView.webContents.on('input-event', (_e, ev) => {
      if (ev?.type === 'mouseDown') orbPointerDown = true;
      else if (ev?.type === 'mouseUp') orbPointerDown = false;
    });
    orbView.webContents.on('focus', () => {
      if (orbDragOrigin || orbPointerDown) return;
      setTimeout(() => {
        if (orbDragOrigin || orbPointerDown || !isAlive(orbView)) return;
        ctx.bounceFocusFromNonFocusableWc?.(orbView.webContents);
      }, 80);
    });
    orbView.webContents.on('will-navigate', (ev, navUrl) => {
      const target = String(navUrl || '');
      if (target.startsWith('panvo-agent://orb-drag-start')) {
        ev.preventDefault();
        orbPointerDown = true;
        startOrbDrag();
      } else if (target.startsWith('panvo-agent://orb-drag-end')) {
        ev.preventDefault();
        const isCancel = target.includes('cancel=1');
        stopOrbDrag(true, { allowClick: !isCancel });
      }
    });
    orbView.webContents.once('destroyed', () => {
      stopOrbDrag(false);
      orbView = null;
      orbReady = false;
    });
    orbView.webContents.once('did-finish-load', () => {
      orbReady = true;
      pushOrbState();
    });
    orbView.webContents.loadFile(path.join(__dirname, '..', 'agent-orb.html')).catch(() => {
      orbView.webContents.loadURL(buildOrbHtml()).catch(() => {});
    });
    return orbView;
  }

  let panelShown = false;
  let showPanelTimer = null;
  let panelIdleRecycleTimer = null;
  const PANEL_IDLE_RECYCLE_MS = process.platform === 'win32' ? 30000 : 60000;
  function clearShowPanelTimer() {
    if (showPanelTimer) { clearTimeout(showPanelTimer); showPanelTimer = null; }
  }
  function clearPanelIdleRecycle() {
    if (panelIdleRecycleTimer) { clearTimeout(panelIdleRecycleTimer); panelIdleRecycleTimer = null; }
  }
  function disposePanelViewIfIdle() {
    clearPanelIdleRecycle();
    if (panelVisible || busy || voiceCall.active) return false;
    const pv = panelView;
    if (!pv) return false;
    clearShowPanelTimer();
    panelView = null;
    panelReady = false;
    panelShown = false;
    try { ctx.win?.contentView?.removeChildView?.(pv); } catch {}
    try {
      if (pv.webContents && !pv.webContents.isDestroyed()) pv.webContents.close?.();
    } catch {}
    return true;
  }
  function schedulePanelIdleRecycle(delayMs = PANEL_IDLE_RECYCLE_MS) {
    clearPanelIdleRecycle();
    if (panelVisible || busy || voiceCall.active || !isAlive(panelView)) return;
    if (delayMs <= 0) {
      disposePanelViewIfIdle();
      return;
    }
    panelIdleRecycleTimer = setTimeout(() => {
      panelIdleRecycleTimer = null;
      disposePanelViewIfIdle();
    }, delayMs);
    panelIdleRecycleTimer.unref?.();
  }
  function revealPanelViewNow(pv) {
    if (!panelVisible || !isAlive(pv) || !ctx.win || ctx.win.isDestroyed()) return;
    try {
      const pb = getPanelBounds();
      try { pv.setBorderRadius?.(20); } catch {}
      pv.setBounds(pb);
      const children = ctx.win.contentView.children || [];
      if (!children.includes(pv)) ctx.win.contentView.addChildView(pv);
      pv.setVisible(true);
      panelShown = true;
      ctx.raiseSystemOverlays?.();
      try { pv.webContents.focus(); } catch {}
    } catch (err) {
      console.error('[agent-orb] revealPanelViewNow failed:', err?.message || err);
    }
  }
  function ensurePanelView() {
    if (panelView && panelView.webContents && !panelView.webContents.isDestroyed()) return panelView;
    panelReady = false;
    panelShown = false;
    panelView = new WebContentsView({
      webPreferences: {
        preload: path.join(__dirname, '..', 'preload.js'),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
      },
    });
    panelView.setBackgroundColor('#00000000');
    try { panelView.setBorderRadius?.(20); } catch {}
    try { panelView.setVisible(false); } catch {}
    if (ctx.win && !ctx.win.isDestroyed()) {
      try {
        panelView.setBounds(getPanelBounds());
        ctx.win.contentView.addChildView(panelView);
      } catch {}
    }
    panelView.webContents.once('did-finish-load', () => {
      panelReady = true;
      console.info('[agent-orb] panelView did-finish-load', { panelVisible, panelTiled });
      if (panelVisible && isAlive(panelView)) {
        try { panelView.webContents.send('agent-panel-sync', { open: true, tiled: panelTiled, anim: 'enter' }); } catch {}
        flushPendingQuote();
        clearShowPanelTimer();
        showPanelTimer = setTimeout(() => {
          showPanelTimer = null;
          revealPanelViewNow(panelView);
        }, 16);
      }
    });
    panelView.webContents.on('blur', () => {
      if (!panelVisible || activeDragTimer) return;
      if (Date.now() - lastOpenAt < 280) return;
      if (!ctx.win || ctx.win.isDestroyed() || !ctx.win.isFocused()) return;
      try {
        const wb = ctx.win.getContentBounds();
        const pb = panelView.getBounds();
        const cur = screen.getCursorScreenPoint();
        const inside = cur.x >= wb.x + pb.x && cur.x <= wb.x + pb.x + pb.width
          && cur.y >= wb.y + pb.y && cur.y <= wb.y + pb.y + pb.height;
        if (!inside && !isPointInsideAlertOverlay(cur, wb)) {
          console.info('[agent-orb] panelView blur outside -> minimizePanel');
          minimizePanel();
        }
      } catch {}
    });
    panelView.webContents.setWindowOpenHandler(({ url }) => {
      const targetUrl = String(url || '').trim();
      if (/^https?:\/\//i.test(targetUrl)) {
        try { ctx.sendMain?.('open-window', targetUrl); } catch {}
      }
      return { action: 'deny' };
    });
    panelView.webContents.on('did-fail-load', (_ev, code, desc, url) => {
      console.error('[agent-orb] panelView did-fail-load', { code, desc, url });
    });
    panelView.webContents.on('render-process-gone', (_ev, details) => {
      console.error('[agent-orb] panelView render-process-gone', details);
      clearShowPanelTimer();
      panelView = null;
      panelReady = false;
      panelShown = false;
    });
    panelView.webContents.on('console-message', (ev, lvl, legacyMsg) => {
      const level = typeof ev?.level === 'number' ? ev.level : lvl;
      const msg = typeof ev?.message === 'string' ? ev.message : legacyMsg;
      if (level >= 2) console.warn('[agent-orb] panelView console:', msg);
    });
    panelView.webContents.once('destroyed', () => {
      clearShowPanelTimer();
      clearPanelIdleRecycle();
      panelView = null;
      panelReady = false;
      panelShown = false;
    });
    panelView.webContents.loadFile(path.join(__dirname, '..', 'agent-panel.html')).catch((err) => {
      console.error('[agent-orb] panelView loadFile failed:', err?.message || err);
    });
    return panelView;
  }

  function syncPanelThrottling() {
    if (!isAlive(panelView)) return;
    try {
      // Keep panelView throttled while hidden/idle; only disable throttling during active voice calls.
      panelView.webContents.setBackgroundThrottling?.(!voiceCall.active);
    } catch {}
  }

  function pushOrbState() {
    if (!orbVisible || !orbView || !orbReady || orbView.webContents.isDestroyed()) return;
    const cfg = getConfig?.() || {};
    const payload = {
      name: cfg.assistantName || 'Panvo',
      avatar: cfg.assistantAvatar || 'robot',
      avatarPoster: cfg.assistantAvatarPoster || '',
      unreadCount,
      busy,
      dimmed,
      voiceCall,
      isWin: process.platform === 'win32',
    };
    orbView.webContents.executeJavaScript(`window.__panvoAgentOrbUpdate?.(${JSON.stringify(payload)})`).catch(() => {});
  }

  function syncViews() {
    if (!ctx.win || ctx.win.isDestroyed()) return;
    const orbEnabled = getConfig?.()?.orbEnabled !== false;
    const showPanel = enabled && panelVisible;
    const showOrb = enabled && !panelVisible && orbEnabled;

    if (showPanel) {
      clearHideTimer();
      clearShowPanelTimer();
      clearPanelIdleRecycle();
      const pv = ensurePanelView();
      const pb = getPanelBounds();
      console.info('[agent-orb] syncViews showPanel', { pb, panelReady });
      try {
        try { pv.setBorderRadius?.(20); } catch {}
        pv.setBounds(pb);
        const children = ctx.win.contentView.children || [];
        if (!children.includes(pv)) ctx.win.contentView.addChildView(pv);
      } catch (err) {
        console.error('[agent-orb] showPanel failed:', err?.message || err);
      }
      if (panelReady && isAlive(pv)) {
        try { pv.webContents.send('agent-panel-sync', { open: true, tiled: panelTiled, anim: 'enter' }); } catch {}
        if (panelShown) {
          revealPanelViewNow(pv);
        } else {
          // Give the renderer 1 frame to apply the enter animation start state before making the view visible (avoids stale-frame flash).
          showPanelTimer = setTimeout(() => {
            showPanelTimer = null;
            revealPanelViewNow(pv);
          }, 20);
        }
      }
    } else if (isAlive(panelView) && !hidePanelTimer) {
      clearShowPanelTimer();
      panelShown = false;
      try { panelView.setVisible(false); } catch {}
      syncPanelThrottling();
      schedulePanelIdleRecycle();
    }

    if (showOrb) {
      const ov = ensureOrbView();
      const wasOrbVisible = orbVisible;
      orbVisible = true;
      const ob = getOrbBounds();
      console.info('[agent-orb] syncViews showOrb', { ob, orbReady });
      const mountOrb = () => {
        try {
          try { ov.setBorderRadius?.(19); } catch {}
          ov.setBounds(ob);
          const children = ctx.win.contentView.children || [];
          if (!wasOrbVisible || !children.includes(ov)) {
            ctx.win.contentView.addChildView(ov);
          }
          if (!wasOrbVisible) ov.setVisible(true);
        } catch (err) {
          console.error('[agent-orb] showOrb failed:', err?.message || err);
        }
      };
      if (ctx.preserveFocusAcrossOverlayOp) ctx.preserveFocusAcrossOverlayOp(mountOrb, ov.webContents);
      else mountOrb();
      pushOrbState();
      if (!wasOrbVisible && orbReady && isAlive(ov)) {
        ov.webContents.executeJavaScript('window.__panvoAgentOrbPop?.()').catch(() => {});
      }
    } else {
      orbVisible = false;
      if (isAlive(orbView)) {
        try { orbView.setVisible(false); } catch {}
        try { ctx.win.contentView.removeChildView(orbView); } catch {}
      }
    }

    ctx.raiseSystemOverlays?.();
    try { ctx.sendMain?.('agent-host-state', { enabled, open: panelVisible }); } catch {}
  }

  function openPanel() {
    if (isKeyMissing?.()) {
      console.info('[agent-orb] openPanel -> key missing, opening settings');
      try { ctx.sendMain?.('agent-open-settings'); } catch {}
      return;
    }
    clearHideTimer();
    enabled = true;
    onSetEnabled?.(true);
    panelVisible = true;
    unreadCount = 0;
    lastOpenAt = Date.now();
    console.info('[agent-orb] openPanel', { enabled, panelVisible });
    syncViews();
    flushPendingQuote();
    try { panelView?.webContents?.focus(); } catch {}
  }

  function hidePanelWithAnim(nextEnabled) {
    if (!panelVisible && hidePanelTimer) {
      enabled = nextEnabled;
      return;
    }
    const wasVisible = panelVisible;
    enabled = nextEnabled;
    panelVisible = false;
    clearHideTimer();
    clearShowPanelTimer();
    if (wasVisible && panelReady && isAlive(panelView)) {
      try { panelView.webContents.send('agent-panel-sync', { open: false, tiled: panelTiled, anim: 'exit' }); } catch {}
      try { ctx.sendMain?.('agent-host-state', { enabled, open: false }); } catch {}
      hidePanelTimer = setTimeout(() => {
        hidePanelTimer = null;
        if (panelVisible) return;
        panelShown = false;
        if (isAlive(panelView)) {
          try { panelView.setVisible(false); } catch {}
        }
        syncViews();
      }, 175);
      return;
    }
    syncViews();
  }

  function minimizePanel() {
    console.info('[agent-orb] minimizePanel');
    hidePanelWithAnim(true);
  }

  function closeAll() {
    console.info('[agent-orb] closeAll');
    onSetEnabled?.(false);
    hidePanelWithAnim(false);
  }

  function toggleAll() {
    if (panelVisible) {
      minimizePanel();
    } else {
      openPanel();
    }
  }

  function onAgentEvent(ev) {
    if (!ev || !ev.type) return;
    if (ev.type === 'start') {
      busy = true;
      clearPanelIdleRecycle();
      pushOrbState();
    } else if (ev.type === 'done' || ev.type === 'error' || ev.type === 'stopped') {
      busy = false;
      if (!panelVisible && !voiceCall.active) schedulePanelIdleRecycle();
      if (!panelVisible && enabled && !voiceCall.active && (ev.type === 'done' || ev.type === 'error')) {
        unreadCount += 1;
        const agentCfg = ctx?.store?.settings?.agent || {};
        const senderName = String(agentCfg.name || 'Panvo').trim() || 'Panvo';
        const avatarSrc = typeof agentCfg.avatar === 'string' && agentCfg.avatar.startsWith('data:image/') ? agentCfg.avatar : '';
        const rawPreview = String(ev.content || ev.text || ev.summary || ev.error || '').replace(/\s+/g, ' ').trim();
        const body = rawPreview ? rawPreview.slice(0, 96) : (ev.type === 'error' ? '执行出现异常，点击查看详情' : `${senderName} 已回复，点击查看详情`);
        try {
          ctx.showMuseAlertOverlay?.({
            source: 'agent',
            senderName,
            fallbackChar: senderName.slice(0, 1).toUpperCase() || 'P',
            avatarSrc,
            body,
            unreadCount,
            reason: ev.type === 'error' ? 'error' : 'task_done',
            ts: Date.now(),
          });
        } catch {}
        try { ctx.sendMain?.('agent-notify-reply', { unreadCount }); } catch {}
      }
      pushOrbState();
    }
  }

  function reposition() {
    if (panelVisible && panelView && ctx.win && !ctx.win.isDestroyed()) {
      try { panelView.setBounds(getPanelBounds()); } catch {}
    }
    if (orbVisible && orbView && ctx.win && !ctx.win.isDestroyed()) {
      try { orbView.setBounds(getOrbBounds()); } catch {}
    }
  }

  ipcMain.on('agent:panel-action', (e, action, data = {}) => {
    const sender = e.sender;
    const isMain = sender === ctx.win?.webContents;
    const isPanel = sender === panelView?.webContents;
    if (!isMain && !isPanel) return;

    if (action === 'open') openPanel();
    else if (action === 'minimize') { stopDragTimer(); minimizePanel(); }
    else if (action === 'close') { stopDragTimer(); closeAll(); }
    else if (action === 'toggle') toggleAll();
    else if (action === 'tile') {
      panelTiled = !panelTiled;
      reposition();
      try { panelView?.webContents?.send('agent-panel-sync', { open: panelVisible, tiled: panelTiled }); } catch {}
    } else if (action === 'open-settings') {
      try { ctx.sendMain?.('agent-open-settings'); } catch {}
    } else if (action === 'drag-start' && panelView && ctx.win && !ctx.win.isDestroyed()) {
      stopDragTimer();
      activeDragWasTiled = panelTiled;
      if (panelTiled) {
        panelTiled = false;
        try { panelView?.webContents?.send('agent-panel-sync', { open: panelVisible, tiled: panelTiled }); } catch {}
      }
      const startCursor = screen.getCursorScreenPoint();
      const startBounds = panelView.getBounds();
      activeDragStartBounds = { ...startBounds };
      activeDragTimer = setInterval(() => {
        if (!panelView || !panelVisible || !ctx.win || ctx.win.isDestroyed()) { stopDragTimer(); return; }
        const cur = screen.getCursorScreenPoint();
        const dx = cur.x - startCursor.x;
        const dy = cur.y - startCursor.y;
        const b = ctx.win.getContentBounds();
        const nx = Math.max(12, Math.min(Math.max(12, b.width - startBounds.width - 12), startBounds.x + dx));
        const ny = Math.max(PANEL_TOP_MIN, Math.min(Math.max(PANEL_TOP_MIN, b.height - startBounds.height - PANEL_BOTTOM_MARGIN), startBounds.y + dy));
        try { panelView.setBounds({ x: Math.round(nx), y: Math.round(ny), width: startBounds.width, height: startBounds.height }); } catch {}
      }, 16);
    } else if (action === 'drag-cancel') {
      stopDragTimer();
      if (panelView && activeDragStartBounds) {
        try { panelView.setBounds(activeDragStartBounds); } catch {}
      }
      activeDragStartBounds = null;
    } else if (action === 'drag-end') {
      stopDragTimer();
      activeDragStartBounds = null;
      if (panelView) savePanelBounds(panelView.getBounds());
    } else if (action === 'resize-start' && panelView && ctx.win && !ctx.win.isDestroyed()) {
      stopDragTimer();
      activeDragWasTiled = panelTiled;
      panelTiled = false;
      const dir = String(data?.dir || '');
      const startCursor = screen.getCursorScreenPoint();
      const startBounds = panelView.getBounds();
      activeDragStartBounds = { ...startBounds };
      activeDragTimer = setInterval(() => {
        if (!panelView || !panelVisible || !ctx.win || ctx.win.isDestroyed()) { stopDragTimer(); return; }
        const cur = screen.getCursorScreenPoint();
        const dx = cur.x - startCursor.x;
        const dy = cur.y - startCursor.y;
        const b = ctx.win.getContentBounds();
        const minW = 320, minH = 380;
        const maxW = Math.max(minW, Math.min(720, Math.floor(b.width * 0.8), b.width - 24));
        const maxBottom = Math.max(PANEL_TOP_MIN + minH, b.height - PANEL_BOTTOM_MARGIN);
        const maxRight = b.width - 12;
        let left = startBounds.x, top = startBounds.y;
        let right = startBounds.x + startBounds.width, bottom = startBounds.y + startBounds.height;
        if (dir.includes('w')) { left = Math.max(12, Math.min(right - minW, startBounds.x + dx)); if (right - left > maxW) left = right - maxW; }
        if (dir.includes('e')) { right = Math.min(maxRight, Math.max(left + minW, startBounds.x + startBounds.width + dx)); if (right - left > maxW) right = left + maxW; }
        if (dir.includes('n')) { top = Math.max(PANEL_TOP_MIN, Math.min(bottom - minH, startBounds.y + dy)); }
        if (dir.includes('s')) { bottom = Math.min(maxBottom, Math.max(top + minH, startBounds.y + startBounds.height + dy)); }
        try {
          panelView.setBounds({ x: Math.round(left), y: Math.round(top), width: Math.round(right - left), height: Math.round(bottom - top) });
        } catch {}
      }, 16);
    } else if (action === 'resize-cancel') {
      stopDragTimer();
      panelTiled = activeDragWasTiled;
      if (panelView && activeDragStartBounds) {
        try { panelView.setBounds(activeDragStartBounds); } catch {}
      }
      activeDragStartBounds = null;
      try { panelView?.webContents?.send('agent-panel-sync', { open: panelVisible, tiled: panelTiled }); } catch {}
    } else if (action === 'resize-reset' && panelView && ctx.win && !ctx.win.isDestroyed()) {
      stopDragTimer();
      activeDragStartBounds = null;
      panelTiled = false;
      const b = ctx.win.getContentBounds();
      const maxH = Math.max(380, b.height - PANEL_TOP_MIN - PANEL_BOTTOM_MARGIN);
      const w = Math.max(320, Math.min(PANEL_DEF_W, b.width - 24));
      const h = Math.max(380, Math.min(maxH, PANEL_DEF_H));
      const cur = panelView.getBounds();
      const anchorRight = cur.x + cur.width;
      const anchorBottom = cur.y + cur.height;
      const x = Math.max(12, Math.min(b.width - w - 12, Math.round(anchorRight - w)));
      const y = Math.max(PANEL_TOP_MIN, Math.min(b.height - h - PANEL_BOTTOM_MARGIN, Math.round(anchorBottom - h)));
      const nextBounds = { x, y, width: w, height: h };
      try { panelView.setBounds(nextBounds); } catch {}
      savePanelBounds(nextBounds);
      try { panelView?.webContents?.send('agent-panel-sync', { open: panelVisible, tiled: panelTiled }); } catch {}
    } else if (action === 'resize-end') {
      stopDragTimer();
      activeDragStartBounds = null;
      if (panelView) savePanelBounds(panelView.getBounds());
    } else if (action === 'refresh-config') {
      ctx.syncAgentOrb?.();
      try { panelView?.webContents?.send('agent-config-updated'); } catch {}
    } else if (action === 'get-state') {
      ctx.syncAgentOrb?.();
    }
  });

  ipcMain.on('agent:sync-orb', (e, payload) => {
    const isMain = e.sender === ctx.win?.webContents;
    const isPanel = e.sender === panelView?.webContents;
    if (!isMain && !isPanel) return;
    if (payload && typeof payload.unreadCount === 'number') unreadCount = payload.unreadCount;
    if (payload && typeof payload.busy === 'boolean') busy = payload.busy;
    if (payload && payload.voiceCall && typeof payload.voiceCall === 'object') {
      const vc = payload.voiceCall;
      voiceCall = {
        active: Boolean(vc.active),
        phase: String(vc.phase || 'idle'),
        level: Math.max(0, Math.min(1, Number(vc.level) || 0)),
        muted: Boolean(vc.muted),
      };
      syncPanelThrottling();
      if (voiceCall.active) clearPanelIdleRecycle();
      else if (!panelVisible && !busy) schedulePanelIdleRecycle();
    }
    pushOrbState();
  });

  ipcMain.removeHandler?.('agent:quick-ask-meta');
  ipcMain.handle?.('agent:quick-ask-meta', () => {
    const cfg = getConfig?.() || {};
    return {
      enabled: cfg.enabled !== false,
      label: resolveQuickAskLabel(cfg),
    };
  });

  ipcMain.on?.('agent:quick-ask', (_e, payload) => {
    const text = String(payload?.text || '').replace(/\s*\r?\n\s*/g, ' ').trim().slice(0, 2000);
    if (!text) return;
    if (isKeyMissing?.()) {
      try { ctx.sendMain?.('agent-open-settings'); } catch {}
      return;
    }
    pendingQuote = text;
    openPanel();
    flushPendingQuote();
  });

  ipcMain.on('orb:sys-app-active', (e, active) => {
    if (e.sender !== ctx.win?.webContents) return;
    dimmed = Boolean(active);
    pushOrbState();
    try { ctx.setMuseOrbDimmed?.(dimmed); } catch {}
  });

  if (ctx.win && !ctx.win.isDestroyed()) {
    ctx.win.on('resize', reposition);
    ctx.win.on('closed', () => {
      stopDragTimer();
      stopOrbDrag(false);
      clearHideTimer();
      clearPanelIdleRecycle();
      orbVisible = false;
      panelVisible = false;
    });
  }

  ctx.recycleIdleAgentPanel = (immediate = false) => {
    if (immediate) return disposePanelViewIfIdle();
    schedulePanelIdleRecycle();
    return false;
  };
  ctx.recycleAgentOrbForStandby = () => {
    if (panelVisible || voiceCall.active) return false;
    const ov = orbView;
    if (!ov) return false;
    stopOrbDrag(false);
    orbView = null;
    orbReady = false;
    orbVisible = false;
    try { ctx.win?.contentView?.removeChildView?.(ov); } catch {}
    try {
      if (ov.webContents && !ov.webContents.isDestroyed()) ov.webContents.close?.();
    } catch {}
    return true;
  };

  ctx.dismissAgentPanelIfOutside = () => {
    if (!panelVisible || activeDragTimer || Date.now() - lastOpenAt < 180) return;
    if (!ctx.win || ctx.win.isDestroyed() || !isAlive(panelView)) return;
    try {
      const pt = screen.getCursorScreenPoint();
      const cb = ctx.win.getContentBounds();
      const pb = panelView.getBounds();
      const rx = pt.x - cb.x;
      const ry = pt.y - cb.y;
      const insidePanel = rx >= pb.x && rx <= pb.x + pb.width && ry >= pb.y && ry <= pb.y + pb.height;
      if (insidePanel || isPointInsideAlertOverlay(pt, cb)) return;
      minimizePanel();
    } catch {}
  };
  ctx.getAgentOverlayViews = () => {
    const out = [];
    if (orbVisible && orbView && orbView.webContents && !orbView.webContents.isDestroyed()) out.push(orbView);
    if (panelVisible && panelView && panelView.webContents && !panelView.webContents.isDestroyed()) out.push(panelView);
    return out;
  };
  ctx.getAgentPanelWebContents = () => (panelView && panelView.webContents && !panelView.webContents.isDestroyed() ? panelView.webContents : null);
  ctx.openAgentPanel = openPanel;
  ctx.onAgentOrbEvent = onAgentEvent;
  ctx.syncAgentOrb = () => {
    const nextEnabled = getConfig?.()?.enabled !== false;
    if (nextEnabled !== enabled) {
      enabled = nextEnabled;
      if (!enabled) {
        stopDragTimer();
        hidePanelWithAnim(false);
        return;
      }
    }
    syncViews();
  };
  ctx.syncAgentUiPrefs = () => {
    try {
      if (isAlive(panelView)) panelView.webContents.send('agent-config-updated');
    } catch {}
  };
}

module.exports = { initAgentOrb };

'use strict';

const {
  buildSidePanelShellHTML,
  readExtIconDataUrl,
  SIDE_PANEL_FULLBLEED_CSS,
  SIDE_PANEL_DE_INERT_JS,
} = require('./muse-side-panel-ui');
const { ORB_MARQUEE_CSS, ORB_MARQUEE_SCRIPT, startOrbScreenDrag } = require('./orb-shared');

const SHELL_HEADER_H = 34;
const SHELL_PAD_X = 16;
const SHELL_PAD_TOP = 12;
const SHELL_PAD_BOTTOM = 22;
const ORB_W = 108;
const ORB_H = 38;
const ORB_RADIUS = 19;
const SCROLLBAR_CSS = '*{scrollbar-width:thin;scrollbar-color:rgba(128,128,128,.28) transparent}::-webkit-scrollbar{width:5px;height:5px}::-webkit-scrollbar-track{background:transparent}::-webkit-scrollbar-thumb{background:rgba(128,128,128,.28);border-radius:999px}::-webkit-scrollbar-thumb:hover{background:rgba(128,128,128,.48)}::-webkit-scrollbar-corner{background:transparent}';
const BOTTOM_ROUND_CSS = 'html{clip-path:inset(0 round 0 0 15px 15px)!important;border-radius:0 0 15px 15px!important;overflow:hidden!important}';

function shortOrbLabel(raw) {
  const s = String(raw || 'AI').trim();
  const base = s.split(/\s*[:：\-—|｜]\s*/)[0].trim() || s;
  return base || 'AI';
}

function buildAssistantOrbHTML({ dark, avatarSrc, label, color = '#6366f1', initUnread = 0 }) {
  const isWin = process.platform === 'win32';
  const cleanLabel = shortOrbLabel(label);
  const initSrc = JSON.stringify(avatarSrc || '');
  const initLabel = JSON.stringify(cleanLabel);
  const initLetter = JSON.stringify(cleanLabel.trim().slice(0, 1).toUpperCase() || 'A');
  const safeColor = /^#[0-9a-f]{3,8}$/i.test(String(color || '')) ? color : '#6366f1';
  const count = Math.max(0, Math.min(999, Number(initUnread) || 0));
  const html = `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><style>
    *{box-sizing:border-box;margin:0;padding:0;-webkit-user-select:none;font-family:-apple-system,"SF Pro Text","PingFang SC","Microsoft YaHei UI",sans-serif}
    html,body{width:100%;height:100%;overflow:hidden;background:transparent}
    .pill{position:relative;width:100%;height:100%;border-radius:19px;cursor:pointer;
      display:flex;align-items:center;gap:6px;padding:4px 11px 4px 4px;
      background:${isWin ? 'rgba(58,54,48,.94)' : 'rgba(58,54,48,.86)'};${isWin ? '' : 'backdrop-filter:blur(22px) saturate(1.4);-webkit-backdrop-filter:blur(22px) saturate(1.4);'}
      border:1px solid rgba(255,255,255,.22);box-shadow:inset 0 1px 0 rgba(255,255,255,.16);transition:background .15s,transform .12s}
    .pill:hover{background:rgba(68,64,58,.92)}
    .pill:active{transform:scale(.97)}
    .av-wrap{position:relative;width:30px;height:30px;flex:none}
    .av{width:30px;height:30px;border-radius:50%;overflow:hidden;display:flex;align-items:center;justify-content:center;
      background:#fff;color:${safeColor};font-weight:700;font-size:13px}
    .av img{width:100%;height:100%;object-fit:cover;object-position:center top;display:block;-webkit-user-drag:none;user-select:none;pointer-events:none}
    .badge{position:absolute;top:-2px;right:-3px;min-width:15px;height:15px;padding:0 4px;border-radius:8px;
      background:#ff3b30;color:#fff;font-size:10px;font-weight:700;line-height:12px;
      display:none;align-items:center;justify-content:center;text-align:center;
      border:1.5px solid rgba(58,54,48,.94);box-shadow:0 1px 4px rgba(0,0,0,.35);
      pointer-events:none;z-index:2;transform-origin:center}
    .badge.show{display:flex}
    .badge.pop{animation:badgePop .32s cubic-bezier(.34,1.56,.64,1)}
    @keyframes badgePop{0%{transform:scale(.5)}100%{transform:scale(1)}}${ORB_MARQUEE_CSS}
  </style></head><body class="${dark ? 'dark' : ''}">
    <div class="pill" id="pill" title="点击展开（可自由拖动位置）">
      <div class="av-wrap">
        <div class="av" id="av"></div>
        <span class="badge" id="badge"></span>
      </div>
      <div class="lbl" id="lbl"><span class="lbl-txt" id="lbl-txt"></span></div>
    </div>
    <script>
      const pill = document.getElementById('pill');
      const av = document.getElementById('av');
      const lbl = document.getElementById('lbl');
      const lblTxt = document.getElementById('lbl-txt');
      const badge = document.getElementById('badge');
      let prevUnread = 0;
      let curName = ${initLabel};${ORB_MARQUEE_SCRIPT}
      const toShort = (s) => {
        const raw = String(s || 'AI').trim();
        return (raw.split(new RegExp('[\\\\s]*[:：\\\\-—|｜][\\\\s]*'))[0].trim() || raw) || 'AI';
      };
      window.__setOrbMeta = (src, name) => {
        if (name) {
          curName = toShort(name);
          lblTxt.textContent = curName;
          if (prevUnread <= 0) pill.title = curName;
          requestAnimationFrame(syncOverflow);
        }
        if (src) {
          av.innerHTML = '';
          const img = document.createElement('img');
          img.src = src;
          img.draggable = false;
          av.appendChild(img);
        } else {
          av.textContent = (curName || ${initLetter}).trim().slice(0, 1).toUpperCase() || 'A';
        }
      };
      window.__setOrbUnread = (n) => {
        const c = Math.max(0, Math.min(999, Number(n) || 0));
        if (c > 0) {
          badge.textContent = c > 99 ? '99+' : String(c);
          badge.classList.add('show');
          pill.title = curName + '（' + c + ' 条未读消息，点击展开）';
          if (c > prevUnread) {
            badge.classList.remove('pop');
            void badge.offsetWidth;
            badge.classList.add('pop');
          }
        } else {
          badge.textContent = '';
          badge.classList.remove('show', 'pop');
          pill.title = curName;
        }
        prevUnread = c;
      };
      window.addEventListener('resize', syncOverflow);
      document.fonts?.ready?.then(syncOverflow).catch(() => {});
      window.__setOrbMeta(${initSrc}, ${initLabel});
      window.__setOrbUnread(${count});
      let down = false;
      const finish = (allowClick = true) => {
        if (!down) return;
        down = false;
        location.href = allowClick ? 'panvo-asst://orb-drag-end' : 'panvo-asst://orb-drag-end?cancel=1';
      };
      pill.addEventListener('dragstart', (e) => e.preventDefault());
      pill.addEventListener('pointerdown', (e) => {
        if (e.button !== 0) return;
        e.preventDefault();
        down = true;
        try { pill.setPointerCapture(e.pointerId); } catch {}
        location.href = 'panvo-asst://orb-drag-start';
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
  </body></html>`;
  return 'data:text/html;charset=utf-8,' + encodeURIComponent(html);
}

function initAiAssistantDock(ctx, morphHooks = null) {
  const { WebContentsView, session, screen, nativeTheme } = require('electron');
  const slots = new Map();
  let lastActiveExtId = '';

  async function captureSlotSnapshotQuick(slot, timeoutMs = 45) {
    try {
      const cwc = slot?.contentView?.webContents;
      if (!cwc || cwc.isDestroyed() || typeof cwc.capturePage !== 'function') return slot?.lastSnapshotUrl || '';
      const snap = await Promise.race([
        cwc.capturePage().then((img) => {
          if (!img || img.isEmpty()) return '';
          const sz = img.getSize();
          const resized = sz.width > 380 ? img.resize({ width: 380, quality: 'good' }) : img;
          return 'data:image/jpeg;base64,' + resized.toJPEG(82).toString('base64');
        }).catch(() => ''),
        new Promise(r => setTimeout(() => r(''), timeoutMs)),
      ]);
      if (snap) slot.lastSnapshotUrl = snap;
      return snap || slot.lastSnapshotUrl || '';
    } catch {
      return slot?.lastSnapshotUrl || '';
    }
  }

  function focusUnderlyingWindow() {
    try {
      const ft = ctx.focusedId ? ctx.wins?.get?.(ctx.focusedId) : null;
      const fwc = ft?.view?.webContents;
      if (fwc && !fwc.isDestroyed()) fwc.focus();
      else if (ctx.win && !ctx.win.isDestroyed()) ctx.win.webContents?.focus?.();
    } catch {}
  }

  function getAssistantEntry(extId) {
    const cfg = ctx.getMuseConfig?.() || {};
    const list = Array.isArray(cfg.assistants) ? cfg.assistants : [];
    return list.find(a => a && a.extensionId === extId) || null;
  }

  function resolveInstalledExt(extId) {
    try {
      const ses = session.fromPartition(ctx.PARTITION);
      const exts = typeof ses?.extensions?.getAllExtensions === 'function'
        ? ses.extensions.getAllExtensions()
        : (typeof ses?.getAllExtensions === 'function' ? ses.getAllExtensions() : []);
      return (exts || []).find(e => e && e.id === extId) || null;
    } catch {
      return null;
    }
  }

  function resolveSlotAvatar(slot) {
    const entry = getAssistantEntry(slot.extId);
    if (entry && typeof entry.avatar === 'string' && entry.avatar.startsWith('data:image/')) {
      return entry.avatar;
    }
    if (slot.extIcon) return slot.extIcon;
    const rawExt = resolveInstalledExt(slot.extId);
    const icon = rawExt ? readExtIconDataUrl(rawExt) : '';
    if (icon) slot.extIcon = icon;
    return icon;
  }

  function getSlotOrderIndex(extId) {
    const keys = [...slots.keys()];
    const idx = keys.indexOf(extId);
    return idx >= 0 ? idx : keys.length;
  }

  function getDrawerRect(slot, b) {
    const compact = slot.compact !== false;
    const pw = Math.min(compact ? 328 : 390, Math.max(280, b.width - 24));
    const ph = Math.min(compact ? 480 : 580, Math.max(360, b.height - 60));
    const idx = getSlotOrderIndex(slot.extId);
    const saved = slot.drawerPos;
    const defX = Math.max(12, b.width - pw - 16 - ((idx % 4) * 44));
    const defY = Math.max(44, Math.min(b.height - ph - 16, 56 + ((idx % 4) * 24)));
    const x = Math.max(8, Math.min(Math.max(8, b.width - pw - 8), Math.round(saved ? saved.x : defX)));
    const y = Math.max(36, Math.min(Math.max(36, b.height - ph - 8), Math.round(saved ? saved.y : defY)));
    return { x, y, width: pw, height: ph };
  }

  function getOrbWidth() {
    return ORB_W;
  }

  function getOrbRect(slot, b) {
    const w = getOrbWidth(slot);
    const h = ORB_H;
    const idx = getSlotOrderIndex(slot.extId);
    const museSlotOffset = (ctx.isMuseAssistantEnabled?.() || Boolean(ctx.extPopupMeta?.isMuse)) ? 1 : 0;
    const saved = slot.orbPos;
    const defX = Math.max(12, b.width - w - 12);
    const defY = Math.max(44, Math.min(b.height - h - 16, Math.round(b.height * 0.42) + ((idx + museSlotOffset) * (ORB_H + 8))));
    const x = Math.max(8, Math.min(Math.max(8, b.width - w - 8), Math.round(saved ? saved.x : defX)));
    const y = Math.max(36, Math.min(Math.max(36, b.height - h - 16), Math.round(saved ? saved.y : defY)));
    return { x, y, width: w, height: h };
  }

  function layoutSlot(slot) {
    if (!ctx.win || ctx.win.isDestroyed()) return;
    const b = ctx.win.getContentBounds();
    if (slot.minimized) {
      if (slot.avatarView && !slot.avatarView.webContents.isDestroyed()) {
        slot.avatarView.setBounds(getOrbRect(slot, b));
      }
      return;
    }
    const r = getDrawerRect(slot, b);
    if (slot.shellView && !slot.shellView.webContents.isDestroyed()) {
      slot.shellView.setBounds({
        x: r.x - SHELL_PAD_X,
        y: r.y - SHELL_PAD_TOP,
        width: r.width + SHELL_PAD_X * 2,
        height: r.height + SHELL_PAD_TOP + SHELL_PAD_BOTTOM,
      });
    }
    if (slot.contentView && !slot.contentView.webContents.isDestroyed()) {
      slot.contentView.setBounds({
        x: r.x + 1,
        y: r.y + SHELL_HEADER_H + 1,
        width: Math.max(200, r.width - 2),
        height: Math.max(120, r.height - SHELL_HEADER_H - 2),
      });
    }
  }

  function persistSlotPos(extId, field, pos) {
    try {
      ctx.runMuseAction?.('updateAssistantConfig', { extensionId: extId, [field]: pos });
    } catch {}
  }

  function stopSlotDrag(slot) {
    if (slot.dragTimer) { clearInterval(slot.dragTimer); slot.dragTimer = null; }
    if (slot.dragOrigin && slot.drawerPos) persistSlotPos(slot.extId, 'drawerPos', slot.drawerPos);
    slot.dragOrigin = null;
  }

  function startSlotDrag(slot) {
    morphHooks?.cancelExtMorph?.(slot.extId);
    stopSlotDrag(slot);
    if (!ctx.win || ctx.win.isDestroyed()) return;
    const b = ctx.win.getContentBounds();
    const cur = getDrawerRect(slot, b);
    const pt0 = screen.getCursorScreenPoint();
    slot.dragOrigin = { sx: pt0.x, sy: pt0.y, x: cur.x, y: cur.y, w: cur.width, h: cur.height };
    slot.dragTimer = setInterval(() => {
      if (!slot.dragOrigin || !ctx.win || ctx.win.isDestroyed()) { stopSlotDrag(slot); return; }
      const pt = screen.getCursorScreenPoint();
      const cb = ctx.win.getContentBounds();
      const nx = Math.max(8, Math.min(Math.max(8, cb.width - slot.dragOrigin.w - 8), Math.round(slot.dragOrigin.x + (pt.x - slot.dragOrigin.sx))));
      const ny = Math.max(36, Math.min(Math.max(36, cb.height - slot.dragOrigin.h - 8), Math.round(slot.dragOrigin.y + (pt.y - slot.dragOrigin.sy))));
      slot.drawerPos = { x: nx, y: ny };
      layoutSlot(slot);
    }, 16);
  }

  function stopOrbDrag(slot, commit = true, { allowClick = true } = {}) {
    if (slot.orbDragTimer) { clearInterval(slot.orbDragTimer); slot.orbDragTimer = null; }
    const wasDragged = slot.orbDragged;
    const origin = slot.orbDragOrigin;
    slot.orbDragOrigin = null;
    slot.orbDragged = false;
    slot.orbPointerDown = false;
    if (!commit || !origin) return;
    const avLive = Boolean(slot.avatarView && !slot.avatarView.webContents.isDestroyed());
    if (!wasDragged) {
      if (!allowClick) {
        if (avLive) ctx.bounceFocusFromNonFocusableWc?.(slot.avatarView.webContents);
        return;
      }
      restoreSlot(slot);
      return;
    }
    if (avLive && ctx.win && !ctx.win.isDestroyed()) {
      const cur = slot.avatarView.getBounds();
      slot.orbPos = { x: Math.round(cur.x), y: Math.round(cur.y) };
      persistSlotPos(slot.extId, 'orbPos', slot.orbPos);
      layoutSlot(slot);
      ctx.bounceFocusFromNonFocusableWc?.(slot.avatarView.webContents);
    }
  }

  function startOrbDrag(slot) {
    morphHooks?.cancelExtMorph?.(slot.extId);
    stopOrbDrag(slot, false);
    slot.orbDragged = false;
    const session = startOrbScreenDrag({
      screen,
      isReady: () => Boolean(ctx.win && !ctx.win.isDestroyed() && slot.avatarView && !slot.avatarView.webContents.isDestroyed()),
      getContentBounds: () => ctx.win.getContentBounds(),
      getOrbView: () => (slot.avatarView && !slot.avatarView.webContents.isDestroyed() ? slot.avatarView : null),
      getOrbSize: () => ({ width: getOrbWidth(slot), height: ORB_H }),
      onInvalid: () => stopOrbDrag(slot, false),
      onDraggedState: (d) => { slot.orbDragged = d; },
    });
    if (session) {
      slot.orbDragTimer = session.timer;
      slot.orbDragOrigin = session.origin;
    }
  }

  function ensureOrbView(slot) {
    if (slot.avatarView && !slot.avatarView.webContents.isDestroyed()) return slot.avatarView;
    if (!ctx.win || ctx.win.isDestroyed()) return null;
    const view = new WebContentsView({
      webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true },
    });
    slot.avatarView = view;
    try { view.setBackgroundColor('#00000000'); } catch {}
    view.setBorderRadius(ORB_RADIUS);
    const wc = view.webContents;
    ctx.registerNonFocusableOverlayWc?.(wc);
    wc.on('input-event', (_e, ev) => {
      if (ev?.type === 'mouseDown') slot.orbPointerDown = true;
      else if (ev?.type === 'mouseUp') slot.orbPointerDown = false;
    });
    wc.on('focus', () => {
      if (slot.orbDragOrigin || slot.orbPointerDown) return;
      setTimeout(() => {
        if (slot.orbDragOrigin || slot.orbPointerDown || wc.isDestroyed()) return;
        ctx.bounceFocusFromNonFocusableWc?.(wc);
      }, 80);
    });
    const mountSlotOrb = () => {
      view.setVisible(false);
      ctx.win.contentView.addChildView(view);
    };
    if (ctx.preserveFocusAcrossOverlayOp) ctx.preserveFocusAcrossOverlayOp(mountSlotOrb, wc);
    else mountSlotOrb();
    morphHooks?.ensureExtMorphView?.(slot.extId);
    wc.on('will-navigate', (ev, navUrl) => {
      const target = String(navUrl || '');
      if (target.startsWith('panvo-asst://orb-drag-start')) {
        ev.preventDefault();
        slot.orbPointerDown = true;
        startOrbDrag(slot);
      } else if (target.startsWith('panvo-asst://orb-drag-end')) {
        ev.preventDefault();
        const isCancel = target.includes('cancel=1');
        stopOrbDrag(slot, true, { allowClick: !isCancel });
      }
    });
    wc.loadURL(buildAssistantOrbHTML({
      dark: nativeTheme.shouldUseDarkColors,
      avatarSrc: resolveSlotAvatar(slot),
      label: slot.name,
      color: slot.color,
      initUnread: slot.unreadCount,
    })).catch(() => {});
    return view;
  }

  function minimizeSlot(slot, opts = {}) {
    stopSlotDrag(slot);
    const wasMinimized = Boolean(slot.minimized);
    const b = ctx.win && !ctx.win.isDestroyed() ? ctx.win.getContentBounds() : null;
    const fromRect = (b && !wasMinimized) ? getDrawerRect(slot, b) : null;
    const toRect = b ? getOrbRect(slot, b) : null;
    slot.minimized = true;
    const orb = ensureOrbView(slot);
    const commitMinimize = () => {
      if (!slot.minimized || slots.get(slot.extId) !== slot) return;
      try { slot.shellView?.setVisible(false); } catch {}
      try { slot.contentView?.setVisible(false); } catch {}
      if (orb && !orb.webContents.isDestroyed()) {
        layoutSlot(slot);
        const showSlotOrb = () => {
          try { ctx.win.contentView.addChildView(orb); } catch {}
          try { orb.setVisible(true); } catch {}
        };
        if (ctx.preserveFocusAcrossOverlayOp) ctx.preserveFocusAcrossOverlayOp(showSlotOrb, orb.webContents);
        else showSlotOrb();
      }
      if (!opts.instant) focusUnderlyingWindow();
    };
    if (!opts.instant && !wasMinimized && fromRect && toRect && typeof morphHooks?.runMuseMorph === 'function') {
      captureSlotSnapshotQuick(slot, 45).then((snap) => {
        if (!slot.minimized || slots.get(slot.extId) !== slot) return;
        try { slot.shellView?.setVisible(false); } catch {}
        try { slot.contentView?.setVisible(false); } catch {}
        try { orb?.setVisible(false); } catch {}
        morphHooks.runMuseMorph?.({
          slotKey: slot.extId,
          dir: 'close',
          from: fromRect,
          to: toRect,
          snapshotSrc: snap,
          avatarSrc: resolveSlotAvatar(slot),
          label: shortOrbLabel(slot.name),
          title: shortOrbLabel(slot.name),
          onCommit: commitMinimize,
        });
      }).catch(() => {
        commitMinimize();
      });
    } else {
      commitMinimize();
    }
    return { ok: true, minimized: true };
  }

  function restoreSlot(slot, opts = {}) {
    const wasHidden = Boolean(slot.minimized || opts.animateFromOrb);
    const b = ctx.win && !ctx.win.isDestroyed() ? ctx.win.getContentBounds() : null;
    let fromRect = null;
    if (b && wasHidden) {
      try {
        const liveOrb = slot.avatarView && !slot.avatarView.webContents.isDestroyed() ? slot.avatarView.getBounds() : null;
        if (liveOrb && liveOrb.width > 40 && liveOrb.height > 24) fromRect = liveOrb;
      } catch {}
      if (!fromRect) fromRect = getOrbRect(slot, b);
    }
    const synced = bindActiveTabUrl(slot.url, slot.extId, { allowProvision: true });
    if (synced.tabId >= 0 && synced.tabId !== slot.boundTabId && slot.contentView && !slot.contentView.webContents.isDestroyed()) {
      slot.boundTabId = synced.tabId;
      slot.contentView.webContents.loadURL(synced.url).catch(() => {});
    }
    slot.minimized = false;
    slot.unreadCount = 0;
    lastActiveExtId = slot.extId;
    if (slot.avatarView && !slot.avatarView.webContents.isDestroyed()) {
      slot.avatarView.webContents.executeJavaScript('window.__setOrbUnread?.(0)').catch(() => {});
      try { slot.avatarView.setVisible(false); } catch {}
    }
    const toRect = b ? getDrawerRect(slot, b) : null;
    layoutSlot(slot);
    const commitOpen = () => {
      if (slot.minimized || slots.get(slot.extId) !== slot) return;
      if (slot.shellView && !slot.shellView.webContents.isDestroyed()) {
        try { ctx.win.contentView.addChildView(slot.shellView); } catch {}
        try { slot.shellView.setVisible(true); } catch {}
      }
      if (slot.contentView && !slot.contentView.webContents.isDestroyed()) {
        try { ctx.win.contentView.addChildView(slot.contentView); } catch {}
        try { slot.contentView.setVisible(true); } catch {}
        try { slot.contentView.webContents.focus(); } catch {}
      }
    };
    if (!opts.instant && wasHidden && fromRect && toRect && typeof morphHooks?.runMuseMorph === 'function') {
      morphHooks.runMuseMorph?.({
        slotKey: slot.extId,
        dir: 'open',
        from: fromRect,
        to: toRect,
        snapshotSrc: slot.lastSnapshotUrl || '',
        avatarSrc: resolveSlotAvatar(slot),
        label: shortOrbLabel(slot.name),
        title: shortOrbLabel(slot.name),
        onCommit: commitOpen,
      });
    } else {
      commitOpen();
    }
    return { ok: true, open: true };
  }

  function destroySlotViews(slot) {
    stopSlotDrag(slot);
    stopOrbDrag(slot, false);
    morphHooks?.destroyExtMorphView?.(slot.extId);
    for (const v of [slot.contentView, slot.shellView, slot.avatarView]) {
      if (!v) continue;
      try { if (ctx.win && !ctx.win.isDestroyed()) ctx.win.contentView.removeChildView(v); } catch {}
      try { if (!v.webContents.isDestroyed()) v.webContents.destroy(); } catch {}
    }
    if (slots.get(slot.extId) === slot) slots.delete(slot.extId);
  }

  function closeAssistant(extId, opts = {}) {
    const slot = slots.get(extId);
    if (!slot) return false;
    const b = ctx.win && !ctx.win.isDestroyed() ? ctx.win.getContentBounds() : null;
    if (opts.animate && !slot.minimized && b && typeof morphHooks?.runMuseMorph === 'function') {
      const fromRect = getDrawerRect(slot, b);
      const toRect = getOrbRect(slot, b);
      slot.minimized = true;
      captureSlotSnapshotQuick(slot, 45).then((snap) => {
        if (slots.get(extId) !== slot) return;
        try { slot.shellView?.setVisible(false); } catch {}
        try { slot.contentView?.setVisible(false); } catch {}
        morphHooks.runMuseMorph?.({
          slotKey: slot.extId,
          dir: 'close',
          from: fromRect,
          to: toRect,
          snapshotSrc: snap,
          avatarSrc: resolveSlotAvatar(slot),
          label: shortOrbLabel(slot.name),
          title: shortOrbLabel(slot.name),
          onCommit: () => {
            destroySlotViews(slot);
            focusUnderlyingWindow();
          },
        });
      }).catch(() => {
        destroySlotViews(slot);
      });
      return true;
    }
    morphHooks?.cancelExtMorph?.(slot.extId);
    destroySlotViews(slot);
    return true;
  }

  function bindActiveTabUrl(rawUrl, extId = '', opts = {}) {
    const syncRes = morphHooks?.syncActiveTabForExt?.(null, extId, opts) || null;
    const tabId = (syncRes && typeof syncRes.tabId === 'number') ? syncRes.tabId : -1;
    let url = String(rawUrl || '');
    if (tabId >= 0 && url) {
      try {
        const u = new URL(url);
        if (!u.searchParams.has('tabId')) u.searchParams.set('tabId', String(tabId));
        url = u.toString();
      } catch {}
    }
    return { url, tabId };
  }

  function openAssistant(ext, entry = null, opts = {}) {
    if (!ctx.win || ctx.win.isDestroyed() || !ext || !ext.id) return { ok: false, error: '主窗口不可用' };
    const cfgEntry = entry || getAssistantEntry(ext.id) || {};
    const existing = slots.get(ext.id);
    if (existing && existing.contentView && !existing.contentView.webContents.isDestroyed()) {
      if (opts.prewarm) return { ok: true, prewarmed: true };
      if (opts.toggle && !existing.minimized) return minimizeSlot(existing);
      return restoreSlot(existing);
    }
    const targetUrl = ext.sidePanelUrl || ext.popupUrl || '';
    if (!targetUrl) return { ok: false, error: '该扩展未提供侧边栏或弹窗页面' };
    try { const { startLocalCmdServer } = require('./local-cmd'); startLocalCmdServer(ctx).catch(() => {}); } catch {}
    const boundInit = bindActiveTabUrl(targetUrl, ext.id, { allowProvision: !opts.prewarm });
    const profObj = cfgEntry.profileId ? (ctx.store?.profiles || []).find(p => p && p.id === cfgEntry.profileId) : null;
    const slot = {
      extId: ext.id,
      name: ext.name || cfgEntry.name || 'AI 助理',
      url: targetUrl,
      boundTabId: boundInit.tabId,
      color: profObj?.color || '#6366f1',
      extIcon: ext.icon || '',
      compact: cfgEntry.defaultSize !== 'standard',
      keepAlive: cfgEntry.keepAlive !== false,
      minimizeOnBlankClick: cfgEntry.minimizeOnBlankClick !== false,
      minimized: Boolean(opts.prewarm),
      drawerPos: cfgEntry.drawerPos || null,
      orbPos: cfgEntry.orbPos || null,
      unreadCount: 0,
      lastSnapshotUrl: '',
      shellView: null,
      contentView: null,
      avatarView: null,
      dragTimer: null,
      dragOrigin: null,
      orbDragTimer: null,
      orbDragOrigin: null,
      orbDragged: false,
    };
    slots.set(ext.id, slot);
    morphHooks?.ensureExtMorphView?.();

    const shell = new WebContentsView({
      webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true },
    });
    slot.shellView = shell;
    try { shell.setBackgroundColor('#00000000'); } catch {}
    shell.setBorderRadius(0);
    shell.setVisible(false);
    ctx.win.contentView.addChildView(shell);
    const swc = shell.webContents;
    swc.on('will-navigate', (ev, navUrl) => {
      const target = String(navUrl || '');
      if (target.startsWith('panvo-ext://close')) {
        ev.preventDefault();
        const liveEntry = getAssistantEntry(slot.extId);
        if (!liveEntry || liveEntry.keepAlive !== false) minimizeSlot(slot);
        else closeAssistant(slot.extId, { animate: true });
      } else if (target.startsWith('panvo-ext://minimize')) {
        ev.preventDefault();
        minimizeSlot(slot);
      } else if (target.startsWith('panvo-ext://toggle-size')) {
        ev.preventDefault();
        slot.compact = !slot.compact;
        if (slot.contentView && !slot.contentView.webContents.isDestroyed()) {
          try { slot.contentView.webContents.setZoomFactor(slot.compact ? 0.86 : 1.0); } catch {}
        }
        layoutSlot(slot);
      } else if (target.startsWith('panvo-ext://drag-start')) {
        ev.preventDefault();
        startSlotDrag(slot);
      } else if (target.startsWith('panvo-ext://drag-end')) {
        ev.preventDefault();
        stopSlotDrag(slot);
      } else if (target.startsWith('panvo-ext://reload')) {
        ev.preventDefault();
        if (slot.contentView && !slot.contentView.webContents.isDestroyed()) {
          const rebound = bindActiveTabUrl(slot.url, slot.extId, { allowProvision: true });
          if (rebound.tabId >= 0) {
            slot.boundTabId = rebound.tabId;
            slot.contentView.webContents.loadURL(rebound.url).catch(() => {});
          } else {
            try { slot.contentView.webContents.reload(); } catch {}
          }
        }
      }
    });
    swc.on('did-finish-load', () => {
      swc.executeJavaScript(`window.__setShellHeader?.(${JSON.stringify(shortOrbLabel(slot.name))});window.__setMuseShellState?.('ready');`).catch(() => {});
    });
    swc.loadURL(buildSidePanelShellHTML({
      dark: nativeTheme.shouldUseDarkColors,
      lang: ctx.store?.settings?.language || 'zh-CN',
      shortcut: '',
      padTop: SHELL_PAD_TOP,
      padX: SHELL_PAD_X,
      padBottom: SHELL_PAD_BOTTOM,
    })).catch(() => {});

    const content = new WebContentsView({
      webPreferences: {
        partition: ctx.PARTITION,
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        zoomMode: 'isolated',
      },
    });
    try { content.webContents?.setZoomMode?.('isolated'); } catch {}
    slot.contentView = content;
    content.setBorderRadius(14);
    try { content.setBackgroundColor('#00000000'); } catch {}
    content.webContents.on('focus', () => {
      if (slot.minimized) ctx.bounceFocusFromNonFocusableWc?.(content.webContents);
    });
    const mountSlotContent = () => {
      content.setVisible(false);
      ctx.win.contentView.addChildView(content);
    };
    if (ctx.preserveFocusAcrossOverlayOp) ctx.preserveFocusAcrossOverlayOp(mountSlotContent, content.webContents);
    else mountSlotContent();
    const cwc = content.webContents;
    try { cwc.setBackgroundThrottling(false); } catch {}
    try { cwc.setZoomFactor(slot.compact ? 0.86 : 1.0); } catch {}
    const applyContentStyle = () => {
      if (cwc.isDestroyed()) return;
      cwc.insertCSS(SIDE_PANEL_FULLBLEED_CSS + SCROLLBAR_CSS + BOTTOM_ROUND_CSS).catch(() => {});
      cwc.executeJavaScript(SIDE_PANEL_DE_INERT_JS).catch(() => {});
    };
    cwc.on('will-navigate', (ev, navUrl) => {
      const target = String(navUrl || '');
      if (target.startsWith('panvo-ext://close')) {
        ev.preventDefault();
        const liveEntry = getAssistantEntry(slot.extId);
        if (!liveEntry || liveEntry.keepAlive !== false) minimizeSlot(slot);
        else closeAssistant(slot.extId, { animate: true });
      } else if (target.startsWith('panvo-ext://minimize')) {
        ev.preventDefault();
        minimizeSlot(slot);
      }
    });
    cwc.on('dom-ready', applyContentStyle);
    cwc.on('did-finish-load', applyContentStyle);
    cwc.loadURL(boundInit.url).catch(() => {});

    if (opts.prewarm) {
      minimizeSlot(slot, { instant: true });
      return { ok: true, prewarmed: true };
    }
    return restoreSlot(slot, { animateFromOrb: true });
  }

  function applyAssistantConfig(extId, entry) {
    const slot = slots.get(extId);
    const cfg = ctx.getMuseConfig?.() || {};
    if (cfg.enabled === false || !entry || entry.enabled === false) {
      if (slot) closeAssistant(extId);
      return;
    }
    if (!slot) {
      const ext = ctx.resolveAssistantExtension?.(extId);
      if (ext && !ext.isMuse) {
        openAssistant(ext, entry, { prewarm: true });
      }
      return;
    }
    if (entry.name && typeof entry.name === 'string' && entry.name.trim()) {
      slot.name = entry.name.trim();
    }
    slot.compact = entry.defaultSize !== 'standard';
    slot.keepAlive = entry.keepAlive !== false;
    slot.minimizeOnBlankClick = entry.minimizeOnBlankClick !== false;
    if (slot.contentView && !slot.contentView.webContents.isDestroyed()) {
      try { slot.contentView.webContents.setZoomFactor(slot.compact ? 0.86 : 1.0); } catch {}
    }
    if (slot.avatarView && !slot.avatarView.webContents.isDestroyed()) {
      const src = resolveSlotAvatar(slot);
      slot.avatarView.webContents.executeJavaScript(`window.__setOrbMeta?.(${JSON.stringify(src)}, ${JSON.stringify(slot.name)})`).catch(() => {});
    }
    layoutSlot(slot);
  }

  function dismissAll() {
    for (const slot of slots.values()) {
      if (!slot.minimized && slot.minimizeOnBlankClick !== false) {
        minimizeSlot(slot);
      }
    }
  }

  function prewarmAll() {
    const cfg = ctx.getMuseConfig?.() || {};
    if (cfg.enabled === false) return;
    const list = Array.isArray(cfg.assistants) ? cfg.assistants : [];
    for (const entry of list) {
      if (!entry || entry.enabled === false || entry.prewarmOnStartup === false) continue;
      const ext = ctx.resolveAssistantExtension?.(entry.extensionId);
      if (!ext || ext.isMuse) continue;
      openAssistant(ext, entry, { prewarm: true });
    }
  }

  function onExtensionNotification(extId) {
    const slot = slots.get(extId);
    if (!slot || !slot.minimized) return;
    slot.unreadCount = Math.min(999, (slot.unreadCount || 0) + 1);
    if (slot.avatarView && !slot.avatarView.webContents.isDestroyed()) {
      slot.avatarView.webContents.executeJavaScript(`window.__setOrbUnread?.(${slot.unreadCount})`).catch(() => {});
    }
  }

  function getOverlayViews() {
    const out = [];
    for (const slot of slots.values()) {
      if (slot.shellView) out.push(slot.shellView);
      if (slot.contentView) out.push(slot.contentView);
      if (slot.avatarView) out.push(slot.avatarView);
    }
    return out;
  }

  function hasFocused() {
    for (const slot of slots.values()) {
      if (slot.contentView && !slot.contentView.webContents.isDestroyed() && slot.contentView.webContents.isFocused()) {
        return true;
      }
    }
    return false;
  }

  function getActiveSlotExtId() {
    for (const slot of slots.values()) {
      if (slot.contentView && !slot.contentView.webContents.isDestroyed() && slot.contentView.webContents.isFocused()) {
        return slot.extId;
      }
    }
    if (lastActiveExtId) {
      const s = slots.get(lastActiveExtId);
      if (s && !s.minimized && s.contentView && !s.contentView.webContents.isDestroyed()) return s.extId;
    }
    for (const slot of slots.values()) {
      if (!slot.minimized && slot.contentView && !slot.contentView.webContents.isDestroyed()) return slot.extId;
    }
    return '';
  }

  function repositionAll() {
    for (const slot of slots.values()) layoutSlot(slot);
  }

  function syncTheme(dark) {
    for (const slot of slots.values()) {
      if (slot.shellView && !slot.shellView.webContents.isDestroyed()) {
        slot.shellView.webContents.executeJavaScript(`document.body.classList.toggle('dark', ${dark ? 'true' : 'false'})`).catch(() => {});
      }
      if (slot.avatarView && !slot.avatarView.webContents.isDestroyed()) {
        slot.avatarView.webContents.executeJavaScript(`document.body.classList.toggle('dark', ${dark ? 'true' : 'false'})`).catch(() => {});
      }

    }
  }

  function closeAll() {
    for (const extId of [...slots.keys()]) closeAssistant(extId);
  }

  function stopAllDrags() {
    for (const slot of slots.values()) {
      stopSlotDrag(slot);
      stopOrbDrag(slot, false);
    }
  }

  function resetOnMainClosed() {
    closeAll();
  }

  return {
    openAssistant,
    minimizeAssistant: (extId) => { const s = slots.get(extId); return s ? minimizeSlot(s) : { ok: false }; },
    closeAssistant,
    closeAll,
    stopAllDrags,
    applyAssistantConfig,
    dismissAll,
    prewarmAll,
    onExtensionNotification,
    getOverlayViews,
    hasFocused,
    getActiveSlotExtId,
    repositionAll,
    syncTheme,
    resetOnMainClosed,
  };
}

module.exports = { initAiAssistantDock, buildAssistantOrbHTML, ORB_W, ORB_H };

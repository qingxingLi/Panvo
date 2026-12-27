'use strict';

// Shared Desktop Minimized Orb helpers (marquee CSS/JS, screen-drag loop, clamping & overlap)
// Used across agent-orb.js, muse-orb.js, and ai-assistant-dock.js.

const ORB_MARQUEE_CSS = `
    .lbl{flex:1;min-width:0;font-size:12px;font-weight:500;color:#fff;letter-spacing:.01em;white-space:nowrap;overflow:hidden;position:relative}
    .lbl-txt{display:inline-block;white-space:nowrap;transform:translateX(0);will-change:transform}
    .lbl.overflow{-webkit-mask-image:linear-gradient(90deg,#000 0%,#000 calc(100% - 14px),transparent 100%);mask-image:linear-gradient(90deg,#000 0%,#000 calc(100% - 14px),transparent 100%)}
    .pill:hover .lbl.overflow{-webkit-mask-image:linear-gradient(90deg,transparent 0%,#000 8px,#000 calc(100% - 8px),transparent 100%);mask-image:linear-gradient(90deg,transparent 0%,#000 8px,#000 calc(100% - 8px),transparent 100%)}
    .pill:hover .lbl.overflow .lbl-txt{animation:orb-marquee var(--marquee-dur,4s) linear infinite}
    @keyframes orb-marquee{0%,14%{transform:translateX(0)}72%,86%{transform:translateX(calc(-1 * var(--marquee-dist,0px)))}100%{transform:translateX(0)}}`;

const ORB_MARQUEE_SCRIPT = `
      const syncOverflow = () => {
        const dist = Math.ceil(lblTxt.scrollWidth - lbl.clientWidth);
        const isOver = dist > 1;
        lbl.classList.toggle('overflow', isOver);
        if (isOver) {
          const shift = dist + 6;
          const dur = Math.max(3.2, Math.min(12, shift / 28 + 1.8));
          lbl.style.setProperty('--marquee-dist', shift + 'px');
          lbl.style.setProperty('--marquee-dur', dur.toFixed(2) + 's');
        } else {
          lbl.style.removeProperty('--marquee-dist');
          lbl.style.removeProperty('--marquee-dur');
        }
      };
      window.addEventListener('resize', syncOverflow);
      document.fonts?.ready?.then(syncOverflow).catch(() => {});`;

function rectsOverlap(a, b, gap = 6) {
  return !(
    a.x + a.width + gap <= b.x ||
    b.x + b.width + gap <= a.x ||
    a.y + a.height + gap <= b.y ||
    b.y + b.height + gap <= a.y
  );
}

function clampOrbCoords(x, y, bounds, orbW, orbH) {
  const minX = 8;
  const minY = 36;
  const maxX = Math.max(minX, (bounds?.width || 0) - orbW - 8);
  const maxY = Math.max(minY, (bounds?.height || 0) - orbH - 16);
  return {
    x: Math.max(minX, Math.min(maxX, Math.round(x))),
    y: Math.max(minY, Math.min(maxY, Math.round(y))),
  };
}

function startOrbScreenDrag({ screen, isReady, getContentBounds, getOrbView, getOrbSize, onInvalid, onDraggedState }) {
  const orbView0 = getOrbView();
  if (!screen || !isReady() || !orbView0) return null;
  const pt0 = screen.getCursorScreenPoint();
  const cur = orbView0.getBounds();
  const origin = { sx: pt0.x, sy: pt0.y, x: cur.x, y: cur.y };
  let dragged = false;
  let lastPx = pt0.x;
  let lastPy = pt0.y;
  const timer = setInterval(() => {
    const liveOrb = getOrbView();
    if (!isReady() || !liveOrb) {
      onInvalid?.();
      return;
    }
    const pt = screen.getCursorScreenPoint();
    if (pt.x === lastPx && pt.y === lastPy) return;
    lastPx = pt.x;
    lastPy = pt.y;
    const dx = pt.x - origin.sx;
    const dy = pt.y - origin.sy;
    if (!dragged && Math.hypot(dx, dy) > 4) {
      dragged = true;
      onDraggedState?.(true);
    }
    if (!dragged) return;
    const b = getContentBounds();
    const sz = getOrbSize();
    const clamped = clampOrbCoords(origin.x + dx, origin.y + dy, b, sz.width, sz.height);
    try { liveOrb.setBounds({ x: clamped.x, y: clamped.y, width: sz.width, height: sz.height }); } catch {}
  }, 16);
  return { timer, origin };
}

module.exports = {
  ORB_MARQUEE_CSS,
  ORB_MARQUEE_SCRIPT,
  rectsOverlap,
  clampOrbCoords,
  startOrbScreenDrag,
};

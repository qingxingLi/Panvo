// Panvo Native Liquid Glass AI Alerts Overlay
// Top-most WebContentsView for high-risk confirmations, script/tool permissions,
// login detection, and manual takeover prompts so they are never occluded by native WebContentsViews.
const fs = require('fs');
const path = require('path');
const { WebContentsView, nativeTheme } = require('electron');

const SRC_DIR = path.join(__dirname, '..');
const LOCALES_DIR = path.join(SRC_DIR, 'locales');
const PANEL_W = 368;
const MAX_CARDS = 3;
const TOP_MARGIN = 52;
const RIGHT_MARGIN = 16;

const localeCache = new Map();
function loadLocale(lang) {
  const code = (lang === 'zh-TW' || lang === 'en-US') ? lang : 'zh-CN';
  if (localeCache.has(code)) return localeCache.get(code);
  try {
    const raw = fs.readFileSync(path.join(LOCALES_DIR, `${code}.json`), 'utf8');
    const parsed = JSON.parse(raw);
    localeCache.set(code, parsed);
    return parsed;
  } catch {
    return {};
  }
}

function resolveKey(obj, dotKey) {
  const parts = String(dotKey || '').split('.');
  let cur = obj;
  for (const p of parts) {
    if (!cur || typeof cur !== 'object') return undefined;
    cur = cur[p];
  }
  return typeof cur === 'string' ? cur : undefined;
}

function createTranslator(getLang) {
  return (key, vars = {}) => {
    const lang = getLang?.() || 'zh-CN';
    const primary = loadLocale(lang);
    const fallback = lang === 'zh-CN' ? primary : loadLocale('zh-CN');
    let str = resolveKey(primary, key) ?? resolveKey(fallback, key) ?? key;
    for (const [k, v] of Object.entries(vars || {})) {
      str = str.replaceAll(`{${k}}`, String(v ?? ''));
    }
    return str;
  };
}

function isDarkMode(ctx) {
  const th = ctx?.store?.settings?.theme || ctx?.store?.theme;
  if (th === 'dark') return true;
  if (th === 'light') return false;
  return Boolean(nativeTheme.shouldUseDarkColors);
}

function buildOverlayHTML() {
  const isWin = process.platform === 'win32';
  return `<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8">
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  html, body {
    width: 100%;
    background: transparent;
    overflow: hidden;
    font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", "PingFang SC", "Helvetica Neue", sans-serif;
    -webkit-font-smoothing: antialiased;
    user-select: none;
  }
  #stack {
    display: flex;
    flex-direction: column;
    gap: 10px;
    padding: 6px 8px 12px 8px;
  }
  .card {
    position: relative;
    border-radius: 18px;
    padding: 13px 14px 12px;
    background: ${isWin ? 'rgba(252, 253, 255, 0.96)' : 'rgba(252, 253, 255, 0.88)'};
    ${isWin ? '' : 'backdrop-filter: blur(28px) saturate(185%);\n    -webkit-backdrop-filter: blur(28px) saturate(185%);'}
    border: 1px solid rgba(255, 255, 255, 0.85);
    box-shadow:
      0 14px 34px rgba(15, 23, 42, 0.16),
      0 2px 8px rgba(15, 23, 42, 0.06),
      inset 0 1px 0 rgba(255, 255, 255, 0.92),
      0 0 0 0.5px rgba(15, 23, 42, 0.08);
    color: #0f172a;
    animation: cardIn 220ms cubic-bezier(0.22, 1, 0.36, 1) both;
  }
  body.dark .card {
    background: ${isWin ? 'rgba(28, 30, 38, 0.96)' : 'rgba(28, 30, 38, 0.88)'};
    border-color: rgba(255, 255, 255, 0.14);
    box-shadow:
      0 16px 38px rgba(0, 0, 0, 0.48),
      0 2px 10px rgba(0, 0, 0, 0.28),
      inset 0 1px 0 rgba(255, 255, 255, 0.14),
      0 0 0 0.5px rgba(0, 0, 0, 0.4);
    color: #f1f5f9;
  }
  .card.is-danger {
    border-color: rgba(239, 68, 68, 0.36);
  }
  body.dark .card.is-danger {
    border-color: rgba(248, 113, 113, 0.38);
  }
  @keyframes cardIn {
    from { opacity: 0; transform: translate3d(14px, -4px, 0) scale(0.97); }
    to { opacity: 1; transform: translate3d(0, 0, 0) scale(1); }
  }
  .top {
    display: flex;
    align-items: flex-start;
    gap: 11px;
  }
  .ic {
    width: 34px;
    height: 34px;
    border-radius: 11px;
    flex-shrink: 0;
    display: flex;
    align-items: center;
    justify-content: center;
    color: #fff;
    box-shadow: inset 0 1px 0 rgba(255,255,255,0.38), 0 4px 10px rgba(15,23,42,0.14);
  }
  .ic.danger { background: linear-gradient(135deg, #ef4444, #f97316); }
  .ic.eval   { background: linear-gradient(135deg, #7c3aed, #0284c7); }
  .ic.tool   { background: linear-gradient(135deg, #0ea5e9, #4f46e5); }
  .ic.take   { background: linear-gradient(135deg, #0284c7, #06b6d4); }
  .ic.login  { background: linear-gradient(135deg, #f59e0b, #ea580c); }
  .txt {
    flex: 1;
    min-width: 0;
  }
  .meta {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    font-size: 11px;
    font-weight: 500;
    color: rgba(15, 23, 42, 0.56);
    margin-bottom: 3px;
  }
  body.dark .meta { color: rgba(241, 245, 249, 0.56); }
  .badge {
    font-size: 10.5px;
    padding: 1px 6px;
    border-radius: 99px;
    background: rgba(15, 23, 42, 0.06);
    color: rgba(15, 23, 42, 0.68);
    flex-shrink: 0;
    max-width: 110px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  body.dark .badge {
    background: rgba(255, 255, 255, 0.1);
    color: rgba(241, 245, 249, 0.78);
  }
  .title {
    font-size: 13.5px;
    font-weight: 600;
    line-height: 1.32;
    color: inherit;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .body {
    margin-top: 3px;
    font-size: 12px;
    line-height: 1.44;
    color: rgba(15, 23, 42, 0.72);
    display: -webkit-box;
    -webkit-line-clamp: 3;
    -webkit-box-orient: vertical;
    overflow: hidden;
    word-break: break-word;
  }
  body.dark .body { color: rgba(241, 245, 249, 0.72); }
  .btns {
    display: flex;
    align-items: center;
    justify-content: flex-end;
    gap: 7px;
    margin-top: 11px;
  }
  .btn {
    appearance: none;
    border: 1px solid rgba(15, 23, 42, 0.1);
    background: rgba(255, 255, 255, 0.78);
    color: #1e293b;
    font-size: 12px;
    font-weight: 500;
    height: 30px;
    padding: 0 12px;
    border-radius: 99px;
    cursor: pointer;
    transition: background 140ms ease, transform 120ms ease, border-color 140ms ease;
    box-shadow: 0 1px 2px rgba(15, 23, 42, 0.05), inset 0 1px 0 rgba(255, 255, 255, 0.8);
    white-space: nowrap;
  }
  .btn:hover { background: rgba(255, 255, 255, 0.96); border-color: rgba(15, 23, 42, 0.18); }
  .btn:active { transform: scale(0.97); }
  body.dark .btn {
    background: rgba(255, 255, 255, 0.09);
    border-color: rgba(255, 255, 255, 0.14);
    color: #e2e8f0;
    box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.08);
  }
  body.dark .btn:hover { background: rgba(255, 255, 255, 0.16); }
  .btn.pri {
    background: #0f172a;
    border-color: rgba(15, 23, 42, 0.9);
    color: #ffffff;
    box-shadow: 0 3px 10px rgba(15, 23, 42, 0.22), inset 0 1px 0 rgba(255, 255, 255, 0.18);
  }
  .btn.pri:hover { background: #1e293b; }
  body.dark .btn.pri {
    background: #3b82f6;
    border-color: rgba(96, 165, 250, 0.55);
    color: #ffffff;
    box-shadow: 0 3px 12px rgba(37, 99, 235, 0.36), inset 0 1px 0 rgba(255, 255, 255, 0.24);
  }
  body.dark .btn.pri:hover { background: #2563eb; }
  .btn.danger {
    background: #dc2626;
    border-color: rgba(220, 38, 38, 0.9);
    color: #ffffff;
    box-shadow: 0 3px 10px rgba(220, 38, 38, 0.26), inset 0 1px 0 rgba(255, 255, 255, 0.22);
  }
  .btn.danger:hover { background: #b91c1c; }
</style>
</head>
<body>
<div id="stack"></div>
<script>
  const ICONS = {
    danger: '<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/></svg>',
    eval: '<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><polyline points="16 18 22 12 16 6"/><polyline points="8 6 2 12 8 18"/></svg>',
    tool: '<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/></svg>',
    take: '<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><rect x="4" y="4" width="16" height="16" rx="3"/><path d="M9 9h.01M15 9h.01M9 15h6"/></svg>',
    login: '<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/></svg>',
  };
  function esc(s) {
    return String(s ?? '').replace(/[&<>"']/g, m => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m]));
  }
  function sendAction(params) {
    try { console.info('__PANVO_AI_ALERT__:' + JSON.stringify({ kind: 'act', ...params })); } catch {}
  }
  function reportHeight() {
    const el = document.getElementById('stack');
    const h = el ? Math.ceil(el.getBoundingClientRect().height) : 0;
    try { console.info('__PANVO_AI_ALERT__:' + JSON.stringify({ kind: 'resize', h: Math.max(0, h) })); } catch {}
  }
  window.__renderAiAlerts = function(payload) {
    const dark = !!(payload && payload.dark);
    document.body.classList.toggle('dark', dark);
    const items = Array.isArray(payload && payload.items) ? payload.items : [];
    const stack = document.getElementById('stack');
    if (!stack) return;
    stack.innerHTML = items.map(it => {
      const cls = 'card' + (it.tone === 'danger' ? ' is-danger' : '');
      const btns = (it.buttons || []).map((b, idx) =>
        '<button type="button" class="btn ' + esc(b.variant || '') + '" data-card="' + esc(it.key) + '" data-idx="' + idx + '">' + esc(b.label) + '</button>'
      ).join('');
      return '<div class="' + cls + '">'
        + '<div class="top">'
        + '<div class="ic ' + esc(it.icon || 'tool') + '">' + (ICONS[it.icon] || ICONS.tool) + '</div>'
        + '<div class="txt">'
        + '<div class="meta"><span>' + esc(it.site || '') + '</span>' + (it.badge ? '<span class="badge">' + esc(it.badge) + '</span>' : '') + '</div>'
        + '<div class="title">' + esc(it.title || '') + '</div>'
        + '<div class="body">' + esc(it.body || '') + '</div>'
        + '</div></div>'
        + '<div class="btns">' + btns + '</div>'
        + '</div>';
    }).join('');
    stack.querySelectorAll('button[data-card]').forEach(btn => {
      btn.addEventListener('click', () => {
        const key = btn.getAttribute('data-card');
        const idx = Number(btn.getAttribute('data-idx'));
        const item = items.find(x => x.key === key);
        const spec = item && item.buttons && item.buttons[idx];
        if (!spec) return;
        sendAction({
          action: spec.action,
          key: item.key,
          id: item.id || '',
          winId: item.winId != null ? String(item.winId) : '',
          ttl: spec.ttl != null ? String(spec.ttl) : '',
        });
      });
    });
    requestAnimationFrame(reportHeight);
  };
</script>
</body>
</html>`;
}

function initAiAlertsOverlay(ctx) {
  const tr = createTranslator(() => ctx?.store?.settings?.language || ctx?.store?.settings?.lang || ctx?.store?.lang || 'zh-CN');
  const cards = [];
  let ready = false;
  let lastHeight = 0;

  function ensureView() {
    if (!ctx.win || ctx.win.isDestroyed()) return null;
    if (ctx.aiAlertView && ctx.aiAlertView.webContents && !ctx.aiAlertView.webContents.isDestroyed()) {
      return ctx.aiAlertView;
    }
    const v = new WebContentsView({
      webPreferences: {
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        backgroundThrottling: false,
      },
    });
    v.setBackgroundColor('#00000000');
    ctx.win.contentView.addChildView(v);
    v.setVisible(false);
    ctx.aiAlertView = v;
    ready = false;

    const wc = v.webContents;
    wc.on('console-message', (e) => {
      const msg = String(e?.message || '');
      if (!msg.startsWith('__PANVO_AI_ALERT__:')) return;
      try {
        const parsed = JSON.parse(msg.slice('__PANVO_AI_ALERT__:'.length));
        if (parsed.kind === 'resize') {
          lastHeight = Math.max(0, Math.min(540, Number(parsed.h) || 0));
          positionView();
          return;
        }
        if (parsed.kind === 'act') {
          handleCardAction({
            action: parsed.action || '',
            key: parsed.key || '',
            id: parsed.id || '',
            winId: parsed.winId !== '' && parsed.winId != null ? Number(parsed.winId) : null,
            ttl: parsed.ttl !== '' && parsed.ttl != null ? Number(parsed.ttl) : null,
          });
        }
      } catch {}
    });
    wc.on('will-navigate', (e, url) => {
      if (!String(url || '').startsWith('panvo-ai-alert://')) return;
      e.preventDefault();
      try {
        const u = new URL(url);
        if (u.hostname === 'resize') {
          const h = Math.max(0, Math.min(540, Number(u.searchParams.get('h')) || 0));
          lastHeight = h;
          positionView();
          return;
        }
        if (u.hostname === 'act') {
          handleCardAction({
            action: u.searchParams.get('action') || '',
            key: u.searchParams.get('key') || '',
            id: u.searchParams.get('id') || '',
            winId: u.searchParams.get('winId') ? Number(u.searchParams.get('winId')) : null,
            ttl: u.searchParams.get('ttl') ? Number(u.searchParams.get('ttl')) : null,
          });
        }
      } catch {}
    });
    wc.on('did-finish-load', () => {
      ready = true;
      render();
    });
    wc.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(buildOverlayHTML())).catch(() => {});
    return v;
  }

  function positionView() {
    if (!ctx.win || ctx.win.isDestroyed() || !ctx.aiAlertView) return;
    if (!cards.length || lastHeight <= 0) {
      try { ctx.aiAlertView.setVisible(false); } catch {}
      return;
    }
    try {
      const [cw, ch] = ctx.win.getContentSize();
      const w = Math.min(PANEL_W, Math.max(280, cw - 24));
      const h = Math.min(Math.max(120, lastHeight), Math.max(140, ch - TOP_MARGIN - 24));
      const x = Math.max(12, cw - w - RIGHT_MARGIN);
      const y = TOP_MARGIN;
      ctx.aiAlertView.setBounds({ x, y, width: w, height: h });
      ctx.aiAlertView.setVisible(true);
      ctx.raiseSystemOverlays?.();
    } catch {}
  }

  function render() {
    if (!cards.length) {
      lastHeight = 0;
      if (ctx.aiAlertView) {
        try { ctx.aiAlertView.setVisible(false); } catch {}
      }
      return;
    }
    const v = ensureView();
    if (!v || !ready || !v.webContents || v.webContents.isDestroyed()) return;
    const payload = {
      dark: isDarkMode(ctx),
      items: cards.slice(0, MAX_CARDS),
    };
    const js = `window.__renderAiAlerts && window.__renderAiAlerts(${JSON.stringify(payload)});`;
    v.webContents.executeJavaScript(js, true).catch(() => {});
    if (lastHeight <= 0) {
      lastHeight = Math.min(540, Math.max(152, Math.min(cards.length, MAX_CARDS) * 168 + 16));
    }
    positionView();
  }

  function upsertCard(card) {
    const idx = cards.findIndex(c => c.key === card.key);
    if (idx >= 0) cards.splice(idx, 1);
    cards.unshift(card);
    if (cards.length > MAX_CARDS) cards.length = MAX_CARDS;
    ensureView();
    render();
  }

  function removeBy(pred) {
    const before = cards.length;
    for (let i = cards.length - 1; i >= 0; i--) {
      if (pred(cards[i])) cards.splice(i, 1);
    }
    if (cards.length !== before) render();
  }

  function handleCardAction({ action, key, id, winId, ttl }) {
    const sendMain = (payload) => {
      try {
        if (ctx.win && !ctx.win.isDestroyed()) ctx.win.webContents.send('mcp-event', payload);
      } catch {}
    };
    if (action === 'view-win') {
      if (winId != null) sendMain({ type: 'ai-alert-reveal-win', winId, takeover: false });
      return;
    }
    if (action === 'ap-deny') {
      removeBy(c => c.key === key || (id && c.id === id));
      try { ctx.mcpManager?.resolveApproval?.(id, 'deny'); } catch {}
      return;
    }
    if (action === 'ap-allow') {
      removeBy(c => c.key === key || (id && c.id === id));
      try { ctx.mcpManager?.resolveApproval?.(id, 'allow'); } catch {}
      return;
    }
    if (action === 'ap-once') {
      removeBy(c => c.key === key || (id && c.id === id));
      try { ctx.mcpManager?.resolveApproval?.(id, 'allow_once'); } catch {}
      return;
    }
    if (action === 'ap-ttl') {
      removeBy(c => c.key === key || (id && c.id === id));
      try { ctx.mcpManager?.resolveApproval?.(id, 'allow_timed', { durationSec: ttl || 300 }); } catch {}
      return;
    }
    if (action === 'ap-always') {
      removeBy(c => c.key === key || (id && c.id === id));
      try { ctx.mcpManager?.resolveApproval?.(id, 'allow_always'); } catch {}
      return;
    }
    if (action === 'tk-cancel' || action === 'tk-done') {
      const status = action === 'tk-cancel' ? 'cancelled' : 'completed';
      const note = action === 'tk-cancel' ? 'User cancelled takeover.' : 'User completed manual action.';
      removeBy(c => c.key === key || (id && c.id === id) || (winId != null && c.winId === winId && c.kind === 'takeover'));
      let resolved = null;
      try { resolved = ctx.mcpManager?.resolveTakeover?.(id, note, status); } catch {}
      if (!resolved?.ok && winId != null) {
        try { resolved = ctx.mcpManager?.resolveTakeoverByWinId?.(winId, note, status); } catch {}
      }
      if (!resolved?.ok && winId != null) {
        const t = ctx.wins?.get?.(Number(winId));
        if (t) {
          t.humanTakeover = false;
          try { const { hideMuseHud } = require('./muse-hud'); hideMuseHud(ctx, t); } catch {}
          sendMain({ type: 'ai-takeover-state', winId: Number(winId), active: false });
          sendMain({ type: 'takeover-resolved', id: id || '', winId: Number(winId), status });
        }
      }
      return;
    }
    if (action === 'tk-open' || action === 'login-open') {
      removeBy(c => c.key === key || (winId != null && c.winId === winId && (c.kind === 'login' || c.kind === 'takeover')));
      if (winId != null) sendMain({ type: 'ai-alert-reveal-win', winId, takeover: true });
      return;
    }
    if (action === 'login-ignore') {
      removeBy(c => c.key === key);
    }
  }

  function handleMcpEvent(d) {
    if (!d || !d.type) return false;
    if (d.type === 'dangerous-action-requested') {
      const who = d.clientName || tr('app.ai.clientFallback');
      upsertCard({
        key: `ap:${d.id}`,
        kind: 'danger',
        id: d.id,
        winId: d.winId ?? null,
        tone: 'danger',
        icon: 'danger',
        site: tr('app.ai.dangerSite', { who }),
        badge: d.winId != null ? `#${d.winId}` : '',
        title: d.label || d.summary || tr('app.ai.dangerTitleFallback'),
        body: d.reason || d.detail || tr('app.ai.dangerBodyFallback'),
        buttons: [
          ...(d.winId != null ? [{ label: tr('app.ai.btnViewWin'), action: 'view-win' }] : []),
          { label: tr('app.ai.btnDeny'), action: 'ap-deny' },
          { label: tr('app.ai.btnConfirmExec'), action: 'ap-allow', variant: 'danger' },
        ],
      });
      return true;
    }
    if (d.type === 'eval-permission-requested') {
      const who = d.clientName || tr('app.ai.clientFallback');
      const ttlMin = Math.max(1, Math.round((d.ttlMs || 300000) / 60000));
      const ttlSec = Math.round((d.ttlMs || 300000) / 1000);
      const preferOnce = d.mode === 'once';
      upsertCard({
        key: `ap:${d.id}`,
        kind: 'eval',
        id: d.id,
        winId: d.winId ?? null,
        icon: 'eval',
        site: tr('app.ai.evalSite', { who }),
        badge: 'eval',
        title: tr('app.ai.evalTitle'),
        body: d.reason || tr('app.ai.evalBodyFallback'),
        buttons: [
          { label: tr('app.ai.btnDeny'), action: 'ap-deny' },
          { label: tr('app.ai.btnAllowOnce'), action: 'ap-once', variant: preferOnce ? 'pri' : '' },
          { label: tr('app.ai.btnAllowTtl', { min: ttlMin }), action: 'ap-ttl', ttl: ttlSec, variant: preferOnce ? '' : 'pri' },
        ],
      });
      return true;
    }
    if (d.type === 'tool-permission-requested') {
      const who = d.clientName || tr('app.ai.clientFallback');
      const label = d.label || d.toolName || tr('app.ai.toolFallback');
      upsertCard({
        key: `ap:${d.id}`,
        kind: 'tool',
        id: d.id,
        winId: d.winId ?? null,
        icon: 'tool',
        site: tr('app.ai.toolSite', { who }),
        badge: d.toolName || 'mcp',
        title: tr('app.ai.toolTitle', { label }),
        body: d.reason || tr('app.ai.toolBodyFallback'),
        buttons: [
          { label: tr('app.ai.btnDeny'), action: 'ap-deny' },
          { label: tr('app.ai.btnAllowOnce'), action: 'ap-once' },
          { label: tr('app.ai.btnAllowAlways'), action: 'ap-always', variant: 'pri' },
        ],
      });
      return true;
    }
    if (d.type === 'takeover-requested') {
      removeBy(c => c.winId === d.winId && (c.kind === 'takeover' || c.kind === 'login'));
      upsertCard({
        key: `tk:${d.id}`,
        kind: 'takeover',
        id: d.id,
        winId: d.winId ?? null,
        icon: 'take',
        site: tr('app.ai.takeoverSite'),
        badge: d.winId != null ? `#${d.winId}` : '',
        title: d.title || tr('app.ai.collabWin'),
        body: d.reason || tr('app.ai.takeoverBodyFallback'),
        buttons: [
          { label: tr('common.cancel'), action: 'tk-cancel' },
          { label: tr('app.ai.btnTakeover'), action: 'tk-open', variant: 'pri' },
          { label: tr('app.ai.btnTakeoverDone'), action: 'tk-done' },
        ],
      });
      return true;
    }
    if (d.type === 'login-detected') {
      upsertCard({
        key: `login:${d.winId}`,
        kind: 'login',
        id: '',
        winId: d.winId ?? null,
        icon: 'login',
        site: tr('app.ai.loginSite'),
        badge: d.winId != null ? `#${d.winId}` : '',
        title: d.title || tr('app.ai.loginTitleFallback'),
        body: tr('app.ai.loginBody'),
        buttons: [
          { label: tr('app.ai.btnIgnore'), action: 'login-ignore' },
          { label: tr('app.ai.btnTakeover'), action: 'login-open', variant: 'pri' },
        ],
      });
      return true;
    }
    if (d.type === 'approval-resolved') {
      removeBy(c => c.id === d.id || c.key === `ap:${d.id}`);
      return false;
    }
    if (d.type === 'takeover-resolved') {
      removeBy(c => c.id === d.id || (d.winId != null && c.winId === d.winId && c.kind === 'takeover'));
      return false;
    }
    if (d.type === 'ai-window-closed') {
      removeBy(c => d.winId != null && c.winId === d.winId);
      return false;
    }
    if (d.type === 'ai-window-mode' && d.mode === 'normal') {
      removeBy(c => d.winId != null && c.winId === d.winId && (c.kind === 'login' || c.kind === 'takeover'));
      return false;
    }
    return false;
  }

  function syncTheme() {
    if (cards.length) render();
  }

  function reset() {
    cards.length = 0;
    lastHeight = 0;
    ready = false;
  }

  const api = {
    handleMcpEvent,
    positionView,
    syncTheme,
    reset,
    dismissForWin: (winId) => removeBy(c => winId != null && c.winId === winId),
  };
  ctx.aiAlertOverlay = api;
  return api;
}

module.exports = { initAiAlertsOverlay };

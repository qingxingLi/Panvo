'use strict';
const path = require('path');
const fs = require('fs');
const { getSidePanelPathFromManifest } = require('./cws-crx');

const DEFAULT_MCP_PORT = 19527;

const SHELL_I18N = {
  'zh-CN': {
    titleDefault: '扩展小窗',
    guideHeaderTitle: '扩展小窗',
    dragHint: '按住拖动移动窗口',
    closeTip: '关闭窗口',
    minTip: '最小化到顶部',
    sizeTip: '切换迷你/标准尺寸',
    switcherTip: '切换扩展小窗',
    loadingDefault: '正在加载扩展小窗…',
    connectingPrefix: '正在连接 ',
    connectingSuffix: '…',
    slowHint: '扩展响应较慢，可重试或直接打开网页',
    slowSyncHint: '正在同步登录态，若未登录可直接打开网页',
    slowTimeoutHint: '连接超时或扩展仍在初始化，可重试或直接打开网页',
    reloadBtn: '重新加载',
    openWebBtn: '打开网页',
    loginTitle: '登录 Muse',
    loginSub: '登录账号后即可在扩展小窗使用 Muse',
    loginBtn: '登录 Muse',
    loginRetry: '已登录？刷新重试',
    guideTitle: '安装扩展小窗',
    guideSub: '前往 Panvo 商店安装原版扩展，或复制本地 MCP 配置。',
    guideStoreBtn: '前往 Panvo 商店',
    guideMcpBtn: '复制本地 MCP 配置',
    extFallback: '扩展',
  },
  'zh-TW': {
    titleDefault: '擴充小窗',
    guideHeaderTitle: '擴充小窗',
    dragHint: '按住拖動移動視窗',
    closeTip: '關閉視窗',
    minTip: '最小化至頂部',
    sizeTip: '切換精簡/標準尺寸',
    switcherTip: '切換擴充小窗',
    loadingDefault: '正在載入擴充小窗…',
    connectingPrefix: '正在連線 ',
    connectingSuffix: '…',
    slowHint: '擴充回應較慢，可重試或直接開啟網頁',
    slowSyncHint: '正在同步登入狀態，若未登入可直接開啟網頁',
    slowTimeoutHint: '連線逾時或擴充仍在初始化，可重試或直接開啟網頁',
    reloadBtn: '重新載入',
    openWebBtn: '開啟網頁',
    loginTitle: '登入 Muse',
    loginSub: '登入帳號後即可在擴充小窗使用 Muse',
    loginBtn: '登入 Muse',
    loginRetry: '已登入？重新整理重試',
    guideTitle: '安裝擴充小窗',
    guideSub: '前往 Panvo 商店安裝原版擴充，或複製本機 MCP 設定。',
    guideStoreBtn: '前往 Panvo 商店',
    guideMcpBtn: '複製本機 MCP 設定',
    extFallback: '擴充',
  },
  'en-US': {
    titleDefault: 'Extension Panel',
    guideHeaderTitle: 'Extension Panel',
    dragHint: 'Drag to move window',
    closeTip: 'Close window',
    minTip: 'Minimize to top',
    sizeTip: 'Toggle compact/standard size',
    switcherTip: 'Switch extension panel',
    loadingDefault: 'Loading extension panel…',
    connectingPrefix: 'Connecting to ',
    connectingSuffix: '…',
    slowHint: 'Extension is responding slowly. Retry or open in a tab.',
    slowSyncHint: 'Syncing sign-in state. Open in a tab if not signed in.',
    slowTimeoutHint: 'Connection timed out or still initializing. Retry or open in a tab.',
    reloadBtn: 'Reload',
    openWebBtn: 'Open Web',
    loginTitle: 'Sign In to Muse',
    loginSub: 'Sign in to use Muse in the extension panel',
    loginBtn: 'Sign In to Muse',
    loginRetry: 'Signed in? Reload',
    guideTitle: 'Install Extension Panel',
    guideSub: 'Install an extension from Panvo Store, or copy local MCP config.',
    guideStoreBtn: 'Open Panvo Store',
    guideMcpBtn: 'Copy Local MCP Config',
    extFallback: 'Extension',
  },
};

function normalizeShellLang(lang) {
  const s = String(lang || 'zh-CN');
  if (/^zh[-_]?(tw|hk|mo|hant)/i.test(s)) return 'zh-TW';
  if (/^en/i.test(s)) return 'en-US';
  return 'zh-CN';
}

function getSidePanelShellStrings(lang) {
  return SHELL_I18N[normalizeShellLang(lang)] || SHELL_I18N['zh-CN'];
}

function formatMuseAccelBadge(accel) {
  return String(accel || 'Alt+Shift+M')
    .replace(/CommandOrControl\+|CmdOrCtrl\+|Command\+|Cmd\+/gi, '⌘')
    .replace(/Control\+|Ctrl\+/gi, '⌃')
    .replace(/Alt\+|Option\+/gi, '⌥')
    .replace(/Shift\+/gi, '⇧');
}

function escHtml(s) {
  return String(s || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function buildSidePanelShellHTML({ dark, lang, shortcut, padTop = 8, padX = 14, padBottom = 22 }) {
  const t = getSidePanelShellStrings(lang);
  const badge = formatMuseAccelBadge(shortcut || 'Alt+Shift+M');
  const htmlLang = normalizeShellLang(lang);
  return 'data:text/html;charset=utf-8,' + encodeURIComponent(`<!doctype html><html lang="${htmlLang}"><head><meta charset="utf-8"><style>
      *{box-sizing:border-box;margin:0;padding:0;font-family:-apple-system,BlinkMacSystemFont,"SF Pro Display","Segoe UI Variable","Segoe UI","PingFang SC","Microsoft YaHei UI","Microsoft YaHei",sans-serif;-webkit-user-select:none}
      html,body{width:100%;height:100%;overflow:hidden;background:transparent}
      body{padding:${padTop}px ${padX}px ${padBottom}px ${padX}px}
      .shell{width:100%;height:100%;border-radius:16px;display:flex;flex-direction:column;overflow:hidden;
        background:rgba(247,248,252,.97);border:1px solid rgba(15,23,42,.24);
        box-shadow:0 12px 26px -4px rgba(15,23,42,.22),0 4px 10px -1px rgba(15,23,42,.14),0 0 0 .5px rgba(15,23,42,.12),inset 0 1px 0 rgba(255,255,255,.95);
        backdrop-filter:blur(24px);-webkit-backdrop-filter:blur(24px);color:#1d1d1f}
      body.dark .shell{background:rgba(26,28,36,.95);border-color:rgba(255,255,255,.18);
        box-shadow:0 14px 28px -4px rgba(0,0,0,.55),0 4px 12px rgba(0,0,0,.36),0 0 0 .5px rgba(255,255,255,.08),inset 0 1px 0 rgba(255,255,255,.14);color:#f5f5f7}
      .hd{position:relative;height:34px;display:flex;align-items:center;justify-content:space-between;padding:0 10px 0 12px;flex:none;
        cursor:grab;border-bottom:1px solid rgba(15,23,42,.07)}
      .hd:active{cursor:grabbing}
      body.dark .hd{border-bottom-color:rgba(255,255,255,.08)}
      .lights{display:flex;align-items:center;gap:7px;z-index:1}
      .tl{width:12px;height:12px;border-radius:50%;display:inline-flex;align-items:center;justify-content:center;
        text-decoration:none;cursor:pointer;position:relative;transition:filter .12s,transform .1s}
      .tl:active{transform:scale(.9);filter:brightness(.88)}
      .tl.red{background:#ff5f57;border:.5px solid rgba(224,68,62,.85)}
      .tl.yel{background:#febc2e;border:.5px solid rgba(216,158,36,.85)}
      .tl.grn{background:#28c840;border:.5px solid rgba(26,171,41,.85)}
      .tl svg{width:7px;height:7px;stroke:rgba(70,12,8,.78);stroke-width:2.2;stroke-linecap:round;stroke-linejoin:round;fill:none;opacity:0;transition:opacity .12s}
      .tl.yel svg{stroke:rgba(120,72,0,.82)}
      .tl.grn svg{stroke:rgba(0,82,16,.82)}
      .lights:hover .tl svg{opacity:1}
      .brand{position:absolute;left:50%;transform:translateX(-50%);display:flex;align-items:center;gap:6px;pointer-events:none;max-width:48%;overflow:hidden}
      .dot{width:7px;height:7px;border-radius:50%;background:linear-gradient(135deg,#38bdf8,#6366f1);box-shadow:0 0 0 2.5px rgba(99,102,241,.16);flex:none}
      .title{font-size:12.5px;font-weight:600;letter-spacing:-.01em;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
      .hd-right{display:flex;align-items:center;gap:6px;z-index:2}
      .ext-sw{display:none;max-width:112px;height:22px;padding:0 18px 0 7px;border-radius:999px;font-size:11px;font-weight:500;
        color:inherit;background:rgba(15,23,42,.06);border:1px solid rgba(15,23,42,.12);outline:none;cursor:pointer;
        text-overflow:ellipsis;overflow:hidden;white-space:nowrap}
      body.dark .ext-sw{background:rgba(255,255,255,.08);border-color:rgba(255,255,255,.14)}
      .ext-sw:hover{border-color:rgba(99,102,241,.45)}
      .body-slot{flex:1;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:10px;opacity:.72}
      .spin{width:20px;height:20px;border-radius:50%;border:2px solid rgba(99,102,241,.22);border-top-color:#6366f1;animation:sp .8s linear infinite}
      body.dark .spin{border-color:rgba(255,255,255,.16);border-top-color:#818cf8}
      .load-txt{font-size:12px;font-weight:500;opacity:.7}
      .login-slot,.guide-slot{flex:1;display:none;flex-direction:column;align-items:center;justify-content:center;gap:12px;padding:24px;text-align:center}
      .lg-badge{width:54px;height:54px;border-radius:16px;display:flex;align-items:center;justify-content:center;
        background:linear-gradient(135deg,#6366f1,#8b5cf6);color:#fff;font-size:24px;font-weight:700;
        box-shadow:0 10px 24px rgba(99,102,241,.28)}
      .lg-title{font-size:16px;font-weight:600;letter-spacing:-.01em}
      .lg-sub{font-size:12.5px;opacity:.68;line-height:1.55;max-width:250px}
      .lg-btn{margin-top:6px;display:inline-flex;align-items:center;justify-content:center;min-width:148px;height:36px;padding:0 18px;
        border-radius:999px;background:linear-gradient(135deg,#4f46e5,#6366f1);color:#fff;font-size:13px;font-weight:600;
        text-decoration:none;box-shadow:0 6px 16px rgba(79,70,229,.28);transition:transform .12s,filter .12s}
      .lg-btn:hover{filter:brightness(1.06)}
      .lg-btn:active{transform:scale(.97)}
      .lg-btn-sec{display:inline-flex;align-items:center;justify-content:center;min-width:148px;height:34px;padding:0 16px;
        border-radius:999px;border:1px solid rgba(15,23,42,.16);background:rgba(15,23,42,.04);color:inherit;font-size:12.5px;font-weight:500;
        text-decoration:none;transition:background .12s,border-color .12s}
      body.dark .lg-btn-sec{border-color:rgba(255,255,255,.18);background:rgba(255,255,255,.06)}
      .lg-btn-sec:hover{border-color:rgba(99,102,241,.45)}
      .lg-retry{font-size:12px;opacity:.62;color:inherit;text-decoration:none;padding:4px 8px;border-radius:8px;transition:opacity .12s}
      .lg-retry:hover{opacity:.95}
      @keyframes sp{to{transform:rotate(360deg)}}
    </style></head><body class="${dark ? 'dark' : ''}"><div class="shell">
      <div class="hd" id="hd" title="${escHtml(t.dragHint)}">
        <div class="lights">
          <a class="tl red" id="tl-close" href="panvo-ext://close" title="${escHtml(t.closeTip)}"><svg viewBox="0 0 12 12"><path d="M3 3l6 6M9 3l-6 6"/></svg></a>
          <a class="tl yel" id="tl-min" href="panvo-ext://minimize" title="${escHtml(t.minTip)} (${escHtml(badge)})"><svg viewBox="0 0 12 12"><path d="M2.5 6h7"/></svg></a>
          <a class="tl grn" id="tl-size" href="panvo-ext://toggle-size" title="${escHtml(t.sizeTip)}"><svg viewBox="0 0 12 12"><path d="M3 7.5V9h1.5M9 4.5V3H7.5M3 9l6-6"/></svg></a>
        </div>
        <div class="brand"><span class="dot"></span><span class="title" id="shell-title">Muse</span></div>
        <div class="hd-right">
          <select class="ext-sw" id="ext-switcher" title="${escHtml(t.switcherTip)}"></select>
        </div>
      </div>
      <div class="body-slot" id="loading-slot">
        <div class="spin"></div>
        <div class="load-txt" id="load-txt">${escHtml(t.loadingDefault)}</div>
        <div id="loading-slow" style="display:none;flex-direction:column;align-items:center;gap:8px;margin-top:8px">
          <div style="font-size:11.5px;opacity:.62;max-width:230px;line-height:1.45" id="slow-hint">${escHtml(t.slowHint)}</div>
          <div style="display:flex;gap:8px;margin-top:2px">
            <a class="lg-btn" id="slow-reload-btn" style="min-width:96px;height:30px;font-size:12px;margin-top:0;padding:0 14px" href="panvo-ext://reload">${escHtml(t.reloadBtn)}</a>
            <a class="lg-retry" id="slow-web-btn" style="display:inline-flex;align-items:center;height:30px;padding:0 10px;border:1px solid rgba(128,128,128,.28);border-radius:999px;opacity:.85" href="panvo-ext://signin">${escHtml(t.openWebBtn)}</a>
          </div>
        </div>
      </div>
      <div class="login-slot" id="login-slot">
        <div class="lg-badge">M</div>
        <div class="lg-title" id="login-title">${escHtml(t.loginTitle)}</div>
        <div class="lg-sub" id="login-sub">${escHtml(t.loginSub)}</div>
        <a class="lg-btn" id="login-btn" href="panvo-ext://signin">${escHtml(t.loginBtn)}</a>
        <a class="lg-retry" id="login-retry" href="panvo-ext://reload">${escHtml(t.loginRetry)}</a>
      </div>
      <div class="guide-slot" id="guide-slot">
        <div class="lg-badge">AI</div>
        <div class="lg-title" id="guide-title">${escHtml(t.guideTitle)}</div>
        <div class="lg-sub" id="guide-sub">${escHtml(t.guideSub)}</div>
        <a class="lg-btn" id="guide-store-btn" href="panvo-ext://open-store-ai">${escHtml(t.guideStoreBtn)}</a>
        <a class="lg-btn-sec" id="guide-copy-mcp" href="panvo-ext://copy-mcp">${escHtml(t.guideMcpBtn)}</a>
      </div>
    </div><script>
      let I18N = ${JSON.stringify(t)};
      let CUR_BADGE = ${JSON.stringify(badge)};
      window.__setShellLang = next => {
        if (!next || typeof next !== 'object') return;
        I18N = Object.assign({}, I18N, next);
        const setTxt = (id, v) => { const el = document.getElementById(id); if (el && v != null) el.textContent = v; };
        const setTitle = (id, v) => { const el = document.getElementById(id); if (el && v != null) el.title = v; };
        setTitle('hd', I18N.dragHint);
        setTitle('tl-close', I18N.closeTip);
        setTitle('tl-min', I18N.minTip + ' (' + CUR_BADGE + ')');
        setTitle('tl-size', I18N.sizeTip);
        setTitle('ext-switcher', I18N.switcherTip);
        setTxt('slow-hint', I18N.slowHint);
        setTxt('slow-reload-btn', I18N.reloadBtn);
        setTxt('slow-web-btn', I18N.openWebBtn);
        setTxt('login-title', I18N.loginTitle);
        setTxt('login-sub', I18N.loginSub);
        setTxt('login-btn', I18N.loginBtn);
        setTxt('login-retry', I18N.loginRetry);
        setTxt('guide-title', I18N.guideTitle);
        setTxt('guide-sub', I18N.guideSub);
        setTxt('guide-store-btn', I18N.guideStoreBtn);
        setTxt('guide-copy-mcp', I18N.guideMcpBtn);
      };
      window.__setMuseShortcut = txt => {
        CUR_BADGE = String(txt || CUR_BADGE);
        const m = document.getElementById('tl-min'); if (m) m.title = I18N.minTip + ' (' + CUR_BADGE + ')';
      };
      window.__setShellHeader = (title, items, activeId) => {
        const t = document.getElementById('shell-title');
        const name = String(title || I18N.titleDefault).trim() || I18N.titleDefault;
        if (t) t.textContent = name;
        const lt = document.getElementById('load-txt');
        if (lt) lt.textContent = I18N.connectingPrefix + name + I18N.connectingSuffix;
        const sw = document.getElementById('ext-switcher');
        if (sw) {
          const list = Array.isArray(items) ? items : [];
          if (list.length >= 2) {
            sw.innerHTML = '';
            for (const it of list) {
              const opt = document.createElement('option');
              opt.value = String(it.id || '');
              opt.textContent = String(it.name || it.id || I18N.extFallback);
              if (opt.value && opt.value === String(activeId || '')) opt.selected = true;
              sw.appendChild(opt);
            }
            sw.style.display = 'inline-block';
          } else {
            sw.style.display = 'none';
          }
        }
      };
      const swEl = document.getElementById('ext-switcher');
      if (swEl) {
        swEl.addEventListener('change', () => {
          const id = String(swEl.value || '').trim();
          if (id) location.href = 'panvo-ext://switch-ext?id=' + encodeURIComponent(id);
        });
      }
      let slowTm = null;
      const armSlowTimer = () => {
        if (slowTm) clearTimeout(slowTm);
        slowTm = setTimeout(() => {
          const ld = document.getElementById('loading-slot');
          if (ld && getComputedStyle(ld).display !== 'none') {
            window.__setMuseLoadingSlow?.(true, I18N.slowSyncHint);
          }
        }, 2000);
      };
      window.__setMuseShellState = mode => {
        const ld = document.getElementById('loading-slot');
        const lg = document.getElementById('login-slot');
        const gd = document.getElementById('guide-slot');
        const sl = document.getElementById('loading-slow');
        const isLogin = mode === 'login';
        const isGuide = mode === 'guide';
        const isReady = mode === 'ready';
        if (ld) ld.style.display = (!isLogin && !isGuide && !isReady) ? 'flex' : 'none';
        if (lg) lg.style.display = isLogin ? 'flex' : 'none';
        if (gd) gd.style.display = isGuide ? 'flex' : 'none';
        if (sl && (isLogin || isGuide || isReady)) sl.style.display = 'none';
        if (isLogin || isGuide || isReady) { if (slowTm) { clearTimeout(slowTm); slowTm = null; } }
        else armSlowTimer();
      };
      window.__setMuseLoadingSlow = (show, msg) => {
        const sl = document.getElementById('loading-slow');
        const hint = document.getElementById('slow-hint');
        if (hint && msg) hint.textContent = msg;
        if (sl) sl.style.display = show ? 'flex' : 'none';
      };
      armSlowTimer();
      const hd = document.getElementById('hd');
      let dragging = false;
      const endDrag = () => {
        if (!dragging) return;
        dragging = false;
        location.href = 'panvo-ext://drag-end';
      };
      hd.addEventListener('pointerdown', e => {
        if (e.button !== 0 || e.target.closest('a,button,select,option')) return;
        dragging = true;
        try { hd.setPointerCapture(e.pointerId); } catch {}
        location.href = 'panvo-ext://drag-start';
      });
      hd.addEventListener('pointerup', endDrag);
      hd.addEventListener('pointercancel', endDrag);
      hd.addEventListener('lostpointercapture', endDrag);
      window.addEventListener('blur', endDrag);
    </script></body></html>`);
}

function resolveExtDisplayName(ext, fallbackLabel = 'Extension') {
  let raw = String(ext?.manifest?.name || ext?.name || '').trim();
  if (ext?.path && !/^__MSG_.+__$/.test(raw)) {
    try {
      const dm = JSON.parse(fs.readFileSync(path.join(ext.path, 'manifest.json'), 'utf8'));
      if (typeof dm?.name === 'string' && /^__MSG_.+__$/.test(dm.name.trim())) raw = dm.name.trim();
    } catch {}
  }
  if (raw && !/^__MSG_/.test(raw)) return raw;
  if (ext?.path && /^__MSG_(.+)__$/.test(raw)) {
    const key = raw.slice(6, -2);
    const uiLang = String(process.env.PANVO_UI_LANG || 'zh-CN').toLowerCase();
    const preferred = uiLang.startsWith('en')
      ? ['en_US', 'en', ext?.manifest?.default_locale, 'zh_CN']
      : (uiLang.includes('tw') || uiLang.includes('hk') || uiLang.includes('hant'))
        ? ['zh_TW', 'zh_HK', 'zh_CN', ext?.manifest?.default_locale, 'en']
        : ['zh_CN', 'zh', ext?.manifest?.default_locale, 'en'];
    const locs = [...new Set(preferred.filter(Boolean))];
    for (const loc of locs) {
      try {
        const p = path.join(ext.path, '_locales', loc, 'messages.json');
        if (!fs.existsSync(p)) continue;
        const msgs = JSON.parse(fs.readFileSync(p, 'utf8'));
        const hit = msgs?.[key]?.message || msgs?.[key.toLowerCase()]?.message;
        if (hit) return String(hit).trim();
      } catch {}
    }
  }
  return String(ext?.name || raw || ext?.id || fallbackLabel).trim();
}

function isMuseExtensionObj(x, museCwsId) {
  if (!x) return false;
  if (museCwsId && String(x.id || '').toLowerCase() === String(museCwsId).toLowerCase()) return true;
  const name = String(x?.name || x?.manifest?.name || '');
  const desc = String(x?.manifest?.description || '');
  const p = String(x?.path || '');
  return /\bmuse\b|muse\s*(ai|assistant|extension|panvo)/i.test(name)
    || /muse\.ai|museai\.com|muse-panvo/i.test(desc + ' ' + p);
}

function listSidePanelExtensionsFromSession(ses, museCwsId) {
  try {
    const extApi = ses?.extensions || ses;
    const list = extApi && extApi.getAllExtensions ? extApi.getAllExtensions() : [];
    const out = [];
    for (const x of list) {
      const m = x?.manifest || {};
      const isMuse = isMuseExtensionObj(x, museCwsId);
      const rel = getSidePanelPathFromManifest(m) || (isMuse ? (m.action?.default_popup || '') : '');
      if (!rel) continue;
      out.push({
        id: x.id,
        name: resolveExtDisplayName(x),
        version: m.version || x.version || '',
        path: String(rel).replace(/^\/+/, ''),
        url: `chrome-extension://${x.id}/${String(rel).replace(/^\/+/, '')}`,
        isMuse,
      });
    }
    out.sort((a, b) => (b.isMuse ? 1 : 0) - (a.isMuse ? 1 : 0) || a.name.localeCompare(b.name));
    return out;
  } catch { return []; }
}

function buildLocalMcpConfigJson(ctx) {
  const st = ctx?.mcpManager?.getStatus?.();
  const port = Number(st?.port || st?.configuredPort || ctx?.store?.settings?.mcp?.port || ctx?.mcpPort || DEFAULT_MCP_PORT) || DEFAULT_MCP_PORT;
  const rawToken = String(st?.token || ctx?.store?.settings?.mcp?.token || '').trim();
  const authVal = `Bearer ${rawToken || '<YOUR_PANVO_MCP_TOKEN>'}`;
  const proto = ['ht', 'tp://'].join('');
  const host = ['127', '0', '0', '1'].join('.');
  const endpoint = `${proto}${host}:${port}/mcp`;
  return JSON.stringify({
    mcpServers: {
      panvo: {
        type: 'http',
        url: endpoint,
        headers: {
          Authorization: authVal,
        },
      },
    },
  }, null, 2);
}

const SIDE_PANEL_FULLBLEED_CSS = 'html,body{margin:0!important;padding:0!important;width:100%!important;height:100%!important;overflow-x:hidden!important}';

const SIDE_PANEL_DE_INERT_JS = `(() => {
  try {
    const strip = (root) => {
      if (!root || !root.querySelectorAll) return;
      if (root.hasAttribute && root.hasAttribute('inert')) { root.removeAttribute('inert'); root.inert = false; }
      root.querySelectorAll('[inert]').forEach(el => { try { el.removeAttribute('inert'); el.inert = false; } catch {} });
      if (document.body && getComputedStyle(document.body).pointerEvents === 'none') {
        document.body.style.pointerEvents = 'auto';
      }
    };
    strip(document.documentElement);
    if (!window.__panvoHostDeInertObs && document.documentElement) {
      const obs = new MutationObserver(() => strip(document.documentElement));
      obs.observe(document.documentElement, { subtree: true, attributes: true, attributeFilter: ['inert'] });
      window.__panvoHostDeInertObs = obs;
    }
  } catch {}
})();`;

function buildExtPopupFrameHTML({ dark, padTop = 10, padX = 16, padBottom = 24, radius = 15 } = {}) {
  return 'data:text/html;charset=utf-8,' + encodeURIComponent(`<!doctype html><html><head><meta charset="utf-8"><style>
      *{box-sizing:border-box;margin:0;padding:0;-webkit-user-select:none}
      html,body{width:100%;height:100%;overflow:hidden;background:transparent}
      body{padding:${padTop}px ${padX}px ${padBottom}px ${padX}px}
      .frame{width:100%;height:100%;border-radius:${radius}px;
        background:rgba(255,255,255,.98);border:1px solid rgba(15,23,42,.18);
        box-shadow:0 14px 32px -4px rgba(15,23,42,.22),0 4px 12px -1px rgba(15,23,42,.12),0 0 0 .5px rgba(15,23,42,.08)}
      body.dark .frame{background:rgba(30,32,40,.98);border-color:rgba(255,255,255,.18);
        box-shadow:0 16px 36px -4px rgba(0,0,0,.58),0 4px 14px rgba(0,0,0,.38),0 0 0 .5px rgba(255,255,255,.08)}
    </style></head><body class="${dark ? 'dark' : ''}"><div class="frame" id="frame"></div><script>
      document.addEventListener('pointerdown', e => {
        if (!e.target.closest('.frame')) location.href = 'panvo-ext://close';
      });
    </script></body></html>`);
}

module.exports = {
  DEFAULT_MCP_PORT,
  getSidePanelShellStrings,
  formatMuseAccelBadge,
  buildSidePanelShellHTML,
  buildExtPopupFrameHTML,
  resolveExtDisplayName,
  isMuseExtensionObj,
  listSidePanelExtensionsFromSession,
  buildLocalMcpConfigJson,
  SIDE_PANEL_FULLBLEED_CSS,
  SIDE_PANEL_DE_INERT_JS,
};

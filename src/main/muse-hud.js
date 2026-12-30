'use strict';
// Universal Trilingual AI Operating HUD overlay (original Muse overlay.js aesthetic)
// for all AI-managed windows (Muse assistant, Claude, Gemini, Codex/OpenAI, OpenClaw, Cursor, etc.).
// Supports built-in AI brand avatars + user-uploaded custom avatars from Multi-Account Profiles,
// dynamic accent glow per AI container, and automatic compact layout in AI PiP small windows.
// Mounted on document.documentElement inside a Shadow DOM host so it never pollutes
// document.body.innerText, page CSS, or page pointer events.

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const HUD_ID = '__panvo_muse_hud';
const HUD_WORLD_ID = 999;
const DEFAULT_IDLE_MS = 6000;
let hudGenSeq = 0;

function isAiHudEligible(ctx, t) {
  if (!t || typeof t !== 'object') return false;
  if (t.aiManaged) return true;
  if (t.aiOwnerClientId) return true;
  const museProfId = ctx?.getMuseProfileId?.() || 'muse';
  if (t.profileId && t.profileId === museProfId) return true;
  return false;
}

function execInHudWorld(wc, code) {
  if (!wc || wc.isDestroyed()) return Promise.resolve();
  const mainFrame = wc.mainFrame;
  const canUseMainFrame = mainFrame
    && typeof mainFrame.executeJavaScript === 'function'
    && !(typeof mainFrame.isDestroyed === 'function' && mainFrame.isDestroyed());
  const isLoading = typeof wc.isLoading === 'function' && wc.isLoading();
  // Electron's wc.executeJavaScript* suspends until did-stop-loading; when a slow/blocked
  // subresource keeps isLoading() true after dom-ready, mainFrame executes immediately
  // so HUD and click/selection shields mount without waiting for subresources.
  if (isLoading && canUseMainFrame) {
    if (typeof mainFrame.executeJavaScriptInIsolatedWorld === 'function') {
      return mainFrame.executeJavaScriptInIsolatedWorld(HUD_WORLD_ID, [{ code }]).catch(() => {
        if (!wc || wc.isDestroyed() || (typeof mainFrame.isDestroyed === 'function' && mainFrame.isDestroyed())) return;
        return mainFrame.executeJavaScript(code).catch(() => {});
      });
    }
    return mainFrame.executeJavaScript(code).catch(() => {});
  }
  if (typeof wc.executeJavaScriptInIsolatedWorld === 'function') {
    return wc.executeJavaScriptInIsolatedWorld(HUD_WORLD_ID, [{ code }]).catch(() => {
      if (!wc || wc.isDestroyed()) return;
      if (canUseMainFrame) return mainFrame.executeJavaScript(code).catch(() => {});
      if (typeof wc.executeJavaScript === 'function') return wc.executeJavaScript(code).catch(() => {});
    });
  }
  if (typeof wc.executeJavaScript === 'function') {
    return wc.executeJavaScript(code).catch(() => {});
  }
  return canUseMainFrame ? mainFrame.executeJavaScript(code).catch(() => {}) : Promise.resolve();
}

function execInAllWorlds(wc, code) {
  if (!wc || wc.isDestroyed()) return Promise.resolve();
  const tasks = [execInHudWorld(wc, code)];
  const mainFrame = wc.mainFrame;
  const canUseMainFrame = mainFrame
    && typeof mainFrame.executeJavaScript === 'function'
    && !(typeof mainFrame.isDestroyed === 'function' && mainFrame.isDestroyed());
  if (canUseMainFrame) tasks.push(mainFrame.executeJavaScript(code).catch(() => {}));
  else if (typeof wc.executeJavaScript === 'function') tasks.push(wc.executeJavaScript(code).catch(() => {}));
  return Promise.all(tasks);
}

function disposeHudInAllWorlds(wc) {
  if (!wc || wc.isDestroyed()) return Promise.resolve();
  return execInAllWorlds(wc, buildDisposeHudScript());
}

function execInChildFrames(wc, code, allWorlds = false) {
  if (!wc || wc.isDestroyed()) return Promise.resolve();
  const mainFrame = wc.mainFrame;
  const frames = Array.isArray(mainFrame?.framesInSubtree) ? mainFrame.framesInSubtree : [];
  if (frames.length <= 1) return Promise.resolve();
  const tasks = [];
  for (const frame of frames) {
    if (!frame || frame === mainFrame) continue;
    try {
      if (typeof frame.isDestroyed === 'function' && frame.isDestroyed()) continue;
      if (typeof frame.executeJavaScriptInIsolatedWorld === 'function') {
        tasks.push(frame.executeJavaScriptInIsolatedWorld(HUD_WORLD_ID, [{ code }]).catch(() => {
          if (typeof frame.isDestroyed === 'function' && frame.isDestroyed()) return;
          if (typeof frame.executeJavaScript === 'function') return frame.executeJavaScript(code).catch(() => {});
        }));
        if (allWorlds && typeof frame.executeJavaScript === 'function') {
          tasks.push(frame.executeJavaScript(code).catch(() => {}));
        }
      } else if (typeof frame.executeJavaScript === 'function') {
        tasks.push(frame.executeJavaScript(code).catch(() => {}));
      }
    } catch {}
  }
  return tasks.length ? Promise.all(tasks) : Promise.resolve();
}

const I18N = {
  'zh-CN': {
    name: 'Muse',
    operating: '正在操作',
    inControl: '你已接管',
    pausedSuffix: '已暂停',
    takeover: '接管',
    done: '完成',
    hint: '点击接管控制权',
    actions: {
      open: '正在打开网页',
      snapshot: '正在读取页面内容',
      read: '正在读取页面正文',
      screenshot: '正在截取页面画面',
      click: '正在点击页面元素',
      type: '正在输入文本',
      key: '正在发送按键',
      scroll: '正在滚动页面',
      eval: '正在执行页面脚本',
      navigate: '正在跳转网页',
      reload: '正在刷新页面',
      back: '正在返回上一页',
      forward: '正在前进下一页',
      wait: '正在等待页面加载',
      mcp: '正在执行工具',
      default: '正在处理页面',
    },
  },
  'zh-TW': {
    name: 'Muse',
    operating: '正在操作',
    inControl: '你已接管',
    pausedSuffix: '已暫停',
    takeover: '接管',
    done: '完成',
    hint: '點擊接管控制權',
    actions: {
      open: '正在開啟網頁',
      snapshot: '正在讀取頁面內容',
      read: '正在讀取頁面正文',
      screenshot: '正在擷取頁面畫面',
      click: '正在點擊頁面元素',
      type: '正在輸入文字',
      key: '正在傳送按鍵',
      scroll: '正在捲動頁面',
      eval: '正在執行頁面腳本',
      navigate: '正在跳轉網頁',
      reload: '正在重新整理頁面',
      back: '正在返回上一頁',
      forward: '正在前往下一頁',
      wait: '正在等待頁面載入',
      mcp: '正在執行工具',
      default: '正在處理頁面',
    },
  },
  'en-US': {
    name: 'Muse',
    operating: 'is operating',
    inControl: "You're in control",
    pausedSuffix: ' is paused',
    takeover: 'Take over',
    done: 'Done',
    hint: 'Click to take control',
    actions: {
      open: 'Opening page',
      snapshot: 'Reading page content',
      read: 'Reading article',
      screenshot: 'Capturing screenshot',
      click: 'Clicking element',
      type: 'Typing text',
      key: 'Pressing key',
      scroll: 'Scrolling page',
      eval: 'Running script',
      navigate: 'Navigating',
      reload: 'Reloading page',
      back: 'Going back',
      forward: 'Going forward',
      wait: 'Waiting for page',
      mcp: 'Running tool',
      default: 'Working on page',
    },
  },
};

function svgToDataUrl(svg) {
  return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg.trim());
}

const BUILTIN_SVG_AVATARS = {
  claude: svgToDataUrl(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="32" fill="#D97757"/><g stroke="#FFF" stroke-width="4.2" stroke-linecap="round"><line x1="32" y1="13" x2="32" y2="51"/><line x1="13" y1="32" x2="51" y2="32"/><line x1="18.5" y1="18.5" x2="45.5" y2="45.5"/><line x1="45.5" y1="18.5" x2="18.5" y2="45.5"/></g></svg>`),
  gemini: svgToDataUrl(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#4285F4"/><stop offset="55%" stop-color="#7B61FF"/><stop offset="100%" stop-color="#D96570"/></linearGradient></defs><rect width="64" height="64" rx="32" fill="url(#g)"/><path d="M32 12 C34 24 40 30 52 32 C40 34 34 40 32 52 C30 40 24 34 12 32 C24 30 30 24 32 12 Z" fill="#FFF"/></svg>`),
  openai: svgToDataUrl(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="32" fill="#10A37F"/><g fill="none" stroke="#FFF" stroke-width="3.6" stroke-linejoin="round"><circle cx="32" cy="24" r="9"/><circle cx="25" cy="36" r="9"/><circle cx="39" cy="36" r="9"/></g></svg>`),
  openclaw: svgToDataUrl(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="32" fill="#FF5A36"/><path d="M22 44 C18 33 21 20 31 16 C28 24 30 29 36 31 C42 29 44 24 41 16 C50 21 51 34 44 44 C39 48 27 48 22 44 Z" fill="#FFF"/></svg>`),
  cursor: svgToDataUrl(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="32" fill="#18191D"/><polygon points="32,12 50,22 50,42 32,52 14,42 14,22" fill="none" stroke="#FFF" stroke-width="3.2"/><polygon points="32,12 50,22 32,32 14,22" fill="#FFF" fill-opacity="0.28"/><line x1="32" y1="32" x2="32" y2="52" stroke="#FFF" stroke-width="3"/></svg>`),
  deepseek: svgToDataUrl(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="32" fill="#4D6BFE"/><path d="M16 36 C20 22 33 18 46 25 C49 27 50 32 46 37 C40 44 25 46 16 36 Z" fill="#FFF"/><circle cx="39" cy="30" r="2.6" fill="#4D6BFE"/></svg>`),
  ai: svgToDataUrl(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><defs><linearGradient id="a" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#0074E8"/><stop offset="100%" stop-color="#5856D6"/></linearGradient></defs><rect width="64" height="64" rx="32" fill="url(#a)"/><path d="M32 14 L36 28 L50 32 L36 36 L32 50 L28 36 L14 32 L28 28 Z" fill="#FFF"/></svg>`),
};

function resolveLang(ctx, langOverride) {
  const raw = String(
    langOverride ||
    ctx?.store?.settings?.language ||
    ctx?.store?.lang ||
    ctx?.store?.language ||
    'zh-CN'
  );
  if (raw === 'zh-TW' || raw === 'zh-HK' || raw === 'zh-Hant') return 'zh-TW';
  if (raw.startsWith('en')) return 'en-US';
  return 'zh-CN';
}

function getStrings(ctx, langOverride) {
  return I18N[resolveLang(ctx, langOverride)] || I18N['zh-CN'];
}

function normalizeCtxTab(a, b) {
  if (a && (a.wins || a.store || a.win) && b) return { ctx: a, t: b };
  if (b && (b.wins || b.store || b.win) && a) return { ctx: b, t: a };
  if (a && (a.view || typeof a.executeJavaScript === 'function')) return { ctx: b, t: a };
  return { ctx: a, t: b };
}

let cachedMuseAvatarDataUrl = '';
function getMuseAvatarDataUrl(ctx) {
  if (cachedMuseAvatarDataUrl) return cachedMuseAvatarDataUrl;
  const candidates = [];
  try {
    const extPath = ctx?.findMuseExtension?.()?.path;
    if (extPath) candidates.push(path.join(extPath, 'brand', 'default-avatar.jpg'));
  } catch {}
  candidates.push(path.join(__dirname, '../assets/muse-avatar.jpg'));
  for (const p of candidates) {
    try {
      if (p && fs.existsSync(p)) {
        const buf = fs.readFileSync(p);
        if (buf && buf.length > 0) {
          cachedMuseAvatarDataUrl = 'data:image/jpeg;base64,' + buf.toString('base64');
          return cachedMuseAvatarDataUrl;
        }
      }
    } catch {}
  }
  return '';
}

function resolveAvatarByKey(ctx, key) {
  const k = String(key || '').trim();
  if (!k) return '';
  if (k.startsWith('data:image/')) return k;
  const clean = k.replace(/^preset:/i, '').toLowerCase();
  if (clean === 'muse') return getMuseAvatarDataUrl(ctx) || BUILTIN_SVG_AVATARS.ai;
  if (clean === 'codex' || clean === 'chatgpt' || clean === 'gpt') return BUILTIN_SVG_AVATARS.openai;
  if (BUILTIN_SVG_AVATARS[clean]) return BUILTIN_SVG_AVATARS[clean];
  return '';
}

function inferPresetKeyFromName(nameOrId) {
  const s = String(nameOrId || '').toLowerCase();
  if (!s) return 'ai';
  if (/muse/.test(s)) return 'muse';
  if (/claude|anthropic/.test(s)) return 'claude';
  if (/gemini|google/.test(s)) return 'gemini';
  if (/codex|openai|chatgpt|gpt/.test(s)) return 'openai';
  if (/openclaw|claw/.test(s)) return 'openclaw';
  if (/cursor/.test(s)) return 'cursor';
  if (/deepseek/.test(s)) return 'deepseek';
  return 'ai';
}

function findLinkedProfile(ctx, t) {
  const profiles = Array.isArray(ctx?.store?.profiles) ? ctx.store.profiles : [];
  if (!profiles.length || !t) return null;
  if (t.profileId) {
    const byId = profiles.find(p => p && p.id === t.profileId);
    if (byId) return byId;
  }
  if (t.aiOwnerClientId) {
    const byOwner = profiles.find(p => p && p.ownerClientId === t.aiOwnerClientId);
    if (byOwner) return byOwner;
  }
  if (t.aiPartition) {
    const byPart = profiles.find(p => p && (p.partition === t.aiPartition || ('persist:cayo_prof_' + p.id) === t.aiPartition));
    if (byPart) return byPart;
  }
  return null;
}

function resolveAgentMeta(ctx, t, opts = {}, s = I18N['zh-CN']) {
  const prof = findLinkedProfile(ctx, t);
  const rawName = (opts.agentName || t?.aiOwnerClientName || prof?.name || '').trim();
  const isMuseAgent =
    t?.aiOwnerClientId === 'muse' ||
    t?.profileId === 'muse' ||
    prof?.id === 'muse' ||
    /^(muse|muse\s*助理)$/i.test(rawName);

  const displayName = isMuseAgent ? s.name : (rawName || s.name);
  const accentColor = String(opts.accentColor || t?.aiOwnerColor || prof?.color || '#0074e8').trim() || '#0074e8';

  let avatar = resolveAvatarByKey(ctx, opts.avatar);
  if (!avatar && prof?.avatar) avatar = resolveAvatarByKey(ctx, prof.avatar);
  if (!avatar) {
    const inferred = isMuseAgent ? 'muse' : inferPresetKeyFromName(`${t?.aiOwnerClientId || ''} ${rawName} ${prof?.id || ''}`);
    avatar = resolveAvatarByKey(ctx, inferred);
  }
  return {
    displayName,
    accentColor,
    avatar,
    isMuseAgent,
  };
}

function clearMuseHudTimer(t) {
  if (t && t._museHudTimer) {
    clearTimeout(t._museHudTimer);
    t._museHudTimer = null;
  }
}

function ensureHudNonce(t) {
  if (!t || typeof t !== 'object') return crypto.randomBytes(16).toString('hex');
  if (!t._museHudNonce) t._museHudNonce = crypto.randomBytes(16).toString('hex');
  return t._museHudNonce;
}

function buildInjectScript(payload) {
  const dataJson = JSON.stringify(payload);
  return `(() => {
    const ID = ${JSON.stringify(HUD_ID)};
    const D = ${dataJson};
    const ct = String(document.contentType || '').toLowerCase();
    if (ct && !ct.includes('html') && !ct.includes('xhtml')) {
      const stale = document.getElementById(ID);
      if (stale) try { stale.remove(); } catch {}
      return;
    }
    const rootEl = document.documentElement || document.body;
    if (!rootEl) return;
    if (rootEl.dataset) {
      rootEl.dataset.panvoHudGen = String(D.gen || 0);
      rootEl.dataset.panvoHudWatch = (D.watchOnly && D.mode !== 'takeover') ? '1' : '0';
    }
    const store = window.__panvoHudStore || (window.__panvoHudStore = new WeakMap());
    let host = document.getElementById(ID);
    if (host && !store.has(host)) {
      try { host.remove(); } catch {}
      host = null;
    }
    const pickMountTarget = () => {
      try {
        const modals = document.querySelectorAll('dialog:modal');
        if (modals.length > 0) return modals[modals.length - 1];
      } catch {}
      return document.documentElement || document.body;
    };
    const promotePopover = (el, st) => {
      if (!el || !el.isConnected || el.hidden || (st && st.hiddenForShot)) return;
      try {
        if (typeof el.showPopover === 'function') {
          if (typeof el.matches === 'function' && el.matches(':popover-open')) {
            try { el.hidePopover(); } catch {}
          }
          el.showPopover();
        }
      } catch {}
    };
    if (!host) {
      host = document.createElement('div');
      host.id = ID;
      host.setAttribute('data-panvo-hud', '1');
      host.setAttribute('aria-hidden', 'true');
      host.setAttribute('popover', 'manual');
      host.style.cssText = 'all:initial!important;position:fixed!important;inset:0!important;width:auto!important;height:auto!important;z-index:2147483647!important;pointer-events:none!important;margin:0!important;padding:0!important;border:0!important;background:transparent!important;overflow:visible!important;';
      const target = pickMountTarget();
      if (target) target.appendChild(host);
    } else {
      host.hidden = false;
      host.removeAttribute('hidden');
      host.style.display = '';
      if (!host.hasAttribute('popover')) host.setAttribute('popover', 'manual');
    }
    let state = store.get(host);
    if (!state) {
      const shadow = host.attachShadow({ mode: 'closed' });
      state = {
        shadow,
        mode: 'operating',
        nonce: '',
        watchOnly: false,
        hiddenForShot: false,
        disposed: false,
        cleanups: [],
      };
      store.set(host, state);
    }
    state.hiddenForShot = false;
    const shadow = state.shadow;
    const shape = D.mode === 'takeover' ? 'pill' : 'notch';
    const accent = D.accent || '#0074e8';
    const css = \`
      :host {
        all: initial;
        --ease: cubic-bezier(.22, 1, .36, 1);
        --morph: .52s;
        --frame-w: 6px;
        --frame-color: #0b0b0c;
        --bg: #0b0b0c;
        --muted: #ffffffa8;
      }
      .root {
        position: fixed;
        inset: 0;
        pointer-events: none;
        font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif;
        -webkit-font-smoothing: antialiased;
        user-select: none;
        --accent: \${accent};
        --glow-color: oklch(from var(--accent, #0074e8) max(l, .72) c h);
        --glow: drop-shadow(0 0 2px color-mix(in srgb, var(--glow-color) 90%, transparent)) drop-shadow(0 0 12px color-mix(in srgb, var(--glow-color) 70%, transparent));
      }
      .root[data-shape="pill"] {
        --frame-w: 2px;
        --frame-color: #6e717866;
      }
      .root[data-host-chrome="1"] .frame,
      .root[data-host-chrome="1"] .bar-wrap {
        display: none !important;
      }
      .root[data-entering="1"] {
        animation: 220ms ease-out both panvoHudEnter;
      }
      @keyframes panvoHudEnter {
        0% { opacity: 0; }
      }
      .frame {
        position: fixed;
        inset: 0;
        pointer-events: none;
        border-radius: var(--outer-r, 12px);
        overflow: hidden;
        clip-path: inset(0 round var(--outer-r, 12px));
        filter: var(--glow);
        transition: filter var(--morph) var(--ease);
      }
      .root[data-shape="pill"] .frame {
        filter: drop-shadow(0 0 2px #0000) drop-shadow(0 0 12px #0000);
      }
      .bar {
        position: absolute;
        background: var(--frame-color);
        pointer-events: none;
        transition: width var(--morph) var(--ease), height var(--morph) var(--ease), top var(--morph) var(--ease), left var(--morph) var(--ease), right var(--morph) var(--ease), bottom var(--morph) var(--ease), background-color var(--morph) var(--ease);
      }
      .bar.top { top: 0; left: 0; right: 0; height: var(--frame-w); }
      .bar.bottom { bottom: 0; left: 0; right: 0; height: var(--frame-w); }
      .bar.left { top: 0; bottom: 0; left: 0; width: var(--frame-w); }
      .bar.right { top: 0; bottom: 0; right: 0; width: var(--frame-w); }

      .fillet {
        position: absolute;
        width: 10px;
        height: 10px;
        pointer-events: none;
        opacity: 1;
        transition: opacity .26s var(--ease), top var(--morph) var(--ease), left var(--morph) var(--ease), right var(--morph) var(--ease), bottom var(--morph) var(--ease);
      }
      .root[data-shape="pill"] .fillet {
        opacity: 0;
      }
      .fillet.tl { top: var(--frame-w); left: var(--frame-w); background: radial-gradient(circle 10px at 100% 100%, transparent 9.5px, #0b0b0c 10px); }
      .fillet.tr { top: var(--frame-w); right: var(--frame-w); background: radial-gradient(circle 10px at 0 100%, transparent 9.5px, #0b0b0c 10px); }
      .fillet.br { bottom: var(--frame-w); right: var(--frame-w); background: radial-gradient(circle 10px at 0 0, transparent 9.5px, #0b0b0c 10px); }
      .fillet.bl { bottom: var(--frame-w); left: var(--frame-w); background: radial-gradient(circle 10px at 100% 0, transparent 9.5px, #0b0b0c 10px); }

      .shield {
        position: fixed;
        inset: 0;
        pointer-events: none;
        z-index: 1;
        background: transparent;
      }
      .root[data-watch="1"] .shield {
        pointer-events: auto;
        cursor: pointer;
      }
      .root.cdp-bypass .shield {
        pointer-events: none !important;
      }

      .bar-wrap {
        position: fixed;
        left: 50%;
        transform: translate3d(-50%, 0, 0);
        pointer-events: auto;
        z-index: 2;
        display: flex;
        align-items: center;
        gap: 8px;
        background: var(--bg);
        color: #fff;
        user-select: none;
        white-space: nowrap;
        box-sizing: border-box;
        max-width: calc(100vw - 24px);
        transition: top var(--morph) var(--ease), height var(--morph) var(--ease), padding var(--morph) var(--ease), border-radius var(--morph) var(--ease), box-shadow var(--morph) var(--ease);
      }
      .root[data-shape="notch"] .bar-wrap {
        top: 6px;
        height: 42px;
        border-radius: 0 0 18px 18px;
        padding: 0 10px 0 8px;
        box-shadow: 0 0 0 0 #ffffff00, 0 0 0 #00000000;
      }
      .root[data-shape="pill"] .bar-wrap {
        top: 12px;
        height: 40px;
        border-radius: 20px;
        padding: 0 6px 0 7px;
        box-shadow: 0 0 0 1px #ffffff1f, 0 8px 13px #00000038;
      }

      .ear {
        position: absolute;
        top: -1px;
        width: 17px;
        height: 17px;
        pointer-events: none;
        display: block;
        overflow: visible;
        transition: scale .18s var(--ease);
      }
      .ear svg {
        display: block;
        width: 17px;
        height: 17px;
      }
      .ear.left { left: -16px; transform-origin: 100% 0; }
      .ear.right { right: -16px; transform-origin: 0 0; }
      .root[data-shape="pill"] .ear { scale: 0; }
      .root[data-shape="notch"] .ear { scale: 1; transition: scale .3s var(--ease) .12s; }

      .avatar {
        width: 26px;
        height: 26px;
        border-radius: 50%;
        object-fit: cover;
        object-position: center top;
        background: #ffffff24;
        flex: 0 0 26px;
        display: block;
      }
      .avatar-fallback {
        width: 26px;
        height: 26px;
        border-radius: 50%;
        background: var(--accent);
        color: #fff;
        font-size: 12px;
        font-weight: 700;
        display: flex;
        align-items: center;
        justify-content: center;
        flex: 0 0 26px;
      }

      .title {
        font-size: 13.5px;
        font-weight: 600;
        color: #ffffff;
        letter-spacing: -0.01em;
        line-height: 1;
        flex: 0 0 auto;
      }
      .activity {
        font-size: 13px;
        font-weight: 400;
        color: var(--muted);
        max-width: 240px;
        overflow: hidden;
        text-overflow: ellipsis;
        line-height: 1.2;
        min-width: 0;
      }
      .root[data-shape="notch"] .activity {
        background: linear-gradient(90deg, #ffffff88 0%, #ffffff88 35%, #ffffff 50%, #ffffff88 65%, #ffffff88 100%);
        background-size: 220% 100%;
        -webkit-background-clip: text;
        background-clip: text;
        color: transparent;
        animation: panvoSheen 2.4s linear infinite;
      }
      @keyframes panvoSheen {
        0% { background-position: 100% 0; }
        100% { background-position: -100% 0; }
      }

      .btn {
        appearance: none;
        border: 0;
        outline: 0;
        cursor: pointer;
        font-family: inherit;
        font-size: 13px;
        font-weight: 600;
        color: #fff;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        gap: 5px;
        margin-left: 2px;
        flex: 0 0 auto;
        transition: filter 120ms ease, transform 80ms ease, background 120ms ease;
      }
      .btn:hover { filter: brightness(1.12); }
      .btn:active { transform: scale(0.97); }
      .root[data-shape="notch"] .btn {
        height: 26px;
        padding: 0 11px;
        border-radius: 999px;
        background: rgba(255, 255, 255, 0.14);
      }
      .root[data-shape="pill"] .btn {
        height: 28px;
        padding: 0 14px 0 11px;
        border-radius: 999px;
        background: #233378;
      }
      .chk {
        width: 14px;
        height: 14px;
        display: inline-block;
        flex: 0 0 14px;
      }

      .hint {
        position: fixed;
        top: 0;
        left: 0;
        z-index: 4;
        pointer-events: none;
        font: 500 12px/16px -apple-system, BlinkMacSystemFont, "SF Pro Text", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif;
        color: #fff;
        white-space: nowrap;
        background: #111112eb;
        border-radius: 999px;
        padding: 6px 11px;
        opacity: 0;
        transform: translate(-50%, 0);
        transition: opacity .14s ease;
        box-shadow: 0 0 0 1px #ffffff1f, 0 4px 14px #0000004d;
      }
      .root[data-hint="true"] .hint {
        opacity: 1;
      }

      .cursor {
        position: fixed;
        top: 0;
        left: 0;
        z-index: 3;
        pointer-events: none;
        transition: translate 24ms linear;
      }
      .cursor[data-snap="true"] {
        transition: none;
      }
      .cursor-arrow {
        position: absolute;
        top: 0;
        left: 0;
        transform-origin: 0 0;
        opacity: 0;
        transition: opacity .14s, scale .12s cubic-bezier(.33, 1, .68, 1);
      }
      .cursor[data-placed="true"][data-shown="true"] .cursor-arrow {
        opacity: 1;
        animation: .3s cubic-bezier(.33, 1, .68, 1) panvoCursorEnter;
      }
      .cursor[data-placed="true"][data-shown="true"][data-idle="true"] .cursor-arrow {
        opacity: 0;
        transition-duration: .32s, .12s;
      }
      .cursor[data-pressed="true"] .cursor-arrow {
        scale: .7;
        transition-duration: .14s, 0s;
      }
      .cursor-glyph {
        position: absolute;
        top: 3px;
        left: 3px;
        overflow: visible;
        filter: drop-shadow(0 1px 1.5px #00000052);
      }
      .cursor-glyph path {
        fill: var(--accent, #0074e8);
        stroke: #fff;
        stroke-width: 1.6px;
        stroke-linejoin: round;
        transform: translate(-4.5px, -4.5px);
      }
      @keyframes panvoCursorEnter {
        0% { transform: scale(1.3); }
      }

      @media (prefers-reduced-motion: reduce) {
        :host { --morph: 0s; }
        .root[data-entering="1"] { animation: none !important; }
        .ear { transition-duration: .12s; transition-delay: 0s !important; }
        .cursor { transition: none; }
        .cursor .cursor-arrow { animation: none !important; scale: none !important; }
        .cursor[data-placed="true"][data-shown="true"][data-pressed="true"] .cursor-arrow { opacity: .6; }
      }
      @media print {
        .root { display: none !important; }
      }
      @media (max-width: 459px), (max-height: 299px) {
        .root { display: none !important; }
      }
    \`;

    let styled = true;
    let root = shadow.querySelector('.root');
    if (!root) {
      styled = false;
      if (typeof CSSStyleSheet === 'function' && 'adoptedStyleSheets' in shadow) {
        try {
          const sheet = new CSSStyleSheet();
          sheet.replaceSync(css);
          shadow.adoptedStyleSheets = [sheet];
          styled = true;
        } catch {}
      }
      if (!styled) {
        const style = document.createElement('style');
        style.textContent = css;
        shadow.appendChild(style);
      }

      root = document.createElement('div');
      root.className = 'root';

      const shield = document.createElement('div');
      shield.className = 'shield';
      root.appendChild(shield);

      const frame = document.createElement('div');
      frame.className = 'frame';
      ['top', 'right', 'bottom', 'left'].forEach(side => {
        const b = document.createElement('div');
        b.className = 'bar ' + side;
        frame.appendChild(b);
      });
      ['tl', 'tr', 'br', 'bl'].forEach(c => {
        const f = document.createElement('div');
        f.className = 'fillet ' + c;
        frame.appendChild(f);
      });
      root.appendChild(frame);

      const cursorEl = document.createElement('div');
      cursorEl.className = 'cursor';
      cursorEl.dataset.placed = 'false';
      cursorEl.dataset.shown = 'false';
      cursorEl.dataset.pressed = 'false';
      cursorEl.dataset.idle = 'false';
      cursorEl.dataset.snap = 'false';
      const cursorArrow = document.createElement('div');
      cursorArrow.className = 'cursor-arrow';
      const cursorSvg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      cursorSvg.setAttribute('class', 'cursor-glyph');
      cursorSvg.setAttribute('width', '1');
      cursorSvg.setAttribute('height', '1');
      cursorSvg.setAttribute('aria-hidden', 'true');
      const cursorPath = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      cursorPath.setAttribute('d', 'M1.5 1.5L1.5 18.6L6.1 14.5L9.1 21.1L12.1 19.8L9.2 13.3L15.2 13.3Z');
      cursorSvg.appendChild(cursorPath);
      cursorArrow.appendChild(cursorSvg);
      cursorEl.appendChild(cursorArrow);
      root.appendChild(cursorEl);

      const wrap = document.createElement('div');
      wrap.className = 'bar-wrap';

      const makeEar = (side, d) => {
        const ear = document.createElement('div');
        ear.className = 'ear ' + side;
        const esvg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
        esvg.setAttribute('viewBox', '0 0 17 17');
        esvg.setAttribute('shape-rendering', 'geometricPrecision');
        const ep = document.createElementNS('http://www.w3.org/2000/svg', 'path');
        ep.setAttribute('d', d);
        ep.setAttribute('fill', '#0b0b0c');
        esvg.appendChild(ep);
        ear.appendChild(esvg);
        return ear;
      };
      wrap.appendChild(makeEar('left', 'M 0 0 L 17 0 L 17 17 L 16 17 A 16 16 0 0 0 0 1 Z'));
      wrap.appendChild(makeEar('right', 'M 17 0 L 0 0 L 0 17 L 1 17 A 16 16 0 0 1 17 1 Z'));

      const img = document.createElement('img');
      img.className = 'avatar';
      img.draggable = false;
      wrap.appendChild(img);

      const fb = document.createElement('div');
      fb.className = 'avatar-fallback';
      wrap.appendChild(fb);

      img.addEventListener('error', () => {
        img.style.display = 'none';
        fb.textContent = (img.alt || 'A').slice(0, 1);
        fb.style.display = 'flex';
      });

      const title = document.createElement('span');
      title.className = 'title';
      wrap.appendChild(title);

      const act = document.createElement('span');
      act.className = 'activity';
      wrap.appendChild(act);

      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'btn';
      const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      svg.setAttribute('viewBox', '0 0 16 16');
      svg.setAttribute('fill', 'none');
      svg.setAttribute('class', 'chk');
      const p = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      p.setAttribute('d', 'M3.2 8.4L6.5 11.6L12.8 4.8');
      p.setAttribute('stroke', '#ffffff');
      p.setAttribute('stroke-width', '2');
      p.setAttribute('stroke-linecap', 'round');
      p.setAttribute('stroke-linejoin', 'round');
      svg.appendChild(p);
      btn.appendChild(svg);
      const btnTxt = document.createElement('span');
      btnTxt.className = 'btn-txt';
      btn.appendChild(btnTxt);

      const isCdpBypass = () => (document.documentElement?.dataset?.panvoAiCdpBypass === '1' || !!window.__panvoAiCdpInputBypass || root.classList.contains('cdp-bypass'));
      const emitHudAction = (actName) => {
        const st = store.get(host);
        if (!st || !st.nonce) return;
        try { console.debug('__PANVO_HUD_ACT__:' + actName + ':' + st.nonce); } catch {}
      };
      const fireHudAction = (ev) => {
        if (!ev.isTrusted || isCdpBypass()) return;
        ev.preventDefault();
        ev.stopPropagation();
        const st = store.get(host);
        if (!st || !st.nonce) return;
        const act = st.mode === 'takeover' ? 'resume' : 'takeover';
        // Primary channel: Isolated-world console-message bypasses page beforeunload/CSP/navigation locks.
        try { console.debug('__PANVO_HUD_ACT__:' + act + ':' + st.nonce); } catch {}
      };
      btn.addEventListener('pointerdown', (ev) => {
        if (!ev.isTrusted || isCdpBypass() || ev.button !== 0) return;
        ev.stopPropagation();
      }, true);
      btn.addEventListener('click', fireHudAction, true);
      wrap.appendChild(btn);

      const hintEl = document.createElement('div');
      hintEl.className = 'hint';
      root.appendChild(wrap);
      root.appendChild(hintEl);
      shadow.appendChild(root);

      // Hint pill controller (Muse overlay.js 100ms hover delay, 30px Y offset, 1400ms key/wheel flash)
      let hoverPos = null;
      let hoverDelayTimer = null;
      let flashTimer = null;
      let hintVisible = false;
      const EDGE_INSET = 10;
      const CORNER_INSET = 22;
      const NOTCH_PAD_X = 18;
      const NOTCH_PAD_Y = 4;

      const classifyShieldPoint = (pt) => {
        if (!root.hasAttribute('data-host-chrome')) {
          const nr = wrap.getBoundingClientRect();
          if (nr.width > 0 && pt.x >= nr.left - NOTCH_PAD_X && pt.x <= nr.right + NOTCH_PAD_X && pt.y >= nr.top - NOTCH_PAD_Y && pt.y <= nr.bottom + NOTCH_PAD_Y) {
            return 'frame';
          }
        }
        const rr = root.getBoundingClientRect();
        const dx = Math.min(pt.x - rr.left, rr.right - pt.x);
        const dy = Math.min(pt.y - rr.top, rr.bottom - pt.y);
        if (Math.min(dx, dy) < EDGE_INSET || (dx < CORNER_INSET && dy < CORNER_INSET)) return 'frame';
        return 'page';
      };

      const positionHint = (pt) => {
        const vw = window.innerWidth || 1200;
        const vh = window.innerHeight || 800;
        const hw = Math.max(60, (hintEl.offsetWidth || 120) / 2);
        const hh = hintEl.offsetHeight || 28;
        const x = Math.max(hw + 12, Math.min(vw - hw - 12, Math.round(pt.x)));
        const rawY = Math.round(pt.y + 30);
        const y = rawY + hh + 12 > vh ? Math.max(56, Math.round(pt.y - hh - 16)) : Math.max(56, rawY);
        hintEl.style.translate = x + 'px ' + y + 'px';
        root.dataset.hint = 'true';
        hintVisible = true;
      };

      const hideHint = () => {
        if (hoverDelayTimer) { clearTimeout(hoverDelayTimer); hoverDelayTimer = null; }
        if (flashTimer) { clearTimeout(flashTimer); flashTimer = null; }
        hoverPos = null;
        if (hintVisible) {
          hintVisible = false;
          root.dataset.hint = 'false';
        }
      };

      const flashHint = () => {
        if (!state.watchOnly || state.mode === 'takeover' || state.disposed) return;
        const pt = hoverPos || { x: (window.innerWidth || 1200) / 2, y: 40 };
        positionHint(pt);
        if (flashTimer) clearTimeout(flashTimer);
        flashTimer = setTimeout(() => {
          flashTimer = null;
          if (!hoverPos) hideHint();
        }, 1400);
      };

      const triggerTakeoverFromShield = () => {
        if (!state.watchOnly || state.mode === 'takeover' || !state.nonce || isCdpBypass()) return;
        hideHint();
        emitHudAction('takeover');
      };

      ['pointerdown', 'pointerup', 'mousedown', 'mouseup', 'dblclick', 'auxclick', 'contextmenu', 'touchstart', 'touchmove', 'selectstart', 'dragstart'].forEach(evtName => {
        shield.addEventListener(evtName, (ev) => {
          if (!ev.isTrusted || isCdpBypass()) return;
          ev.preventDefault();
          ev.stopPropagation();
        }, true);
      });
      shield.addEventListener('click', (ev) => {
        if (!ev.isTrusted || isCdpBypass()) return;
        ev.preventDefault();
        ev.stopPropagation();
        if (ev.button !== 0) return;
        const region = classifyShieldPoint({ x: ev.clientX, y: ev.clientY });
        if (region === 'page') triggerTakeoverFromShield();
      }, true);
      shield.addEventListener('pointermove', (ev) => {
        if (!ev.isTrusted || isCdpBypass() || !state.watchOnly || state.mode === 'takeover') return;
        ev.stopPropagation();
        const pt = { x: ev.clientX, y: ev.clientY };
        const region = classifyShieldPoint(pt);
        shield.style.cursor = region === 'page' ? 'pointer' : 'default';
        if (region !== 'page') {
          hideHint();
          return;
        }
        hoverPos = pt;
        if (hintVisible) {
          positionHint(pt);
        } else if (!hoverDelayTimer) {
          hoverDelayTimer = setTimeout(() => {
            hoverDelayTimer = null;
            if (state.watchOnly && state.mode !== 'takeover' && hoverPos) {
              positionHint(hoverPos);
            }
          }, 100);
        }
      }, true);
      shield.addEventListener('pointerleave', () => {
        hideHint();
      }, true);

      // Virtual AI cursor controller (Muse overlay.js 24ms translate, 150ms press hold, 1500ms idle fade)
      let cursorPressedAt = 0;
      let cursorReleaseTimer = null;
      let cursorIdleTimer = null;
      let cursorGen = 0;
      let agentPointer = null;

      const updateShieldHole = () => {
        if (state.watchOnly && state.mode !== 'takeover' && agentPointer && Number.isFinite(agentPointer.x) && Number.isFinite(agentPointer.y)) {
          const rx = Math.round(agentPointer.x);
          const ry = Math.round(agentPointer.y);
          const x1 = (rx - 2) + 'px';
          const x2 = (rx + 2) + 'px';
          const y1 = (ry - 2) + 'px';
          const y2 = (ry + 2) + 'px';
          shield.style.clipPath = 'polygon(evenodd, 0 0, 100% 0, 100% 100%, 0 100%, 0 0, ' + x1 + ' ' + y1 + ', ' + x2 + ' ' + y1 + ', ' + x2 + ' ' + y2 + ', ' + x1 + ' ' + y2 + ', ' + x1 + ' ' + y1 + ')';
        } else {
          shield.style.clipPath = '';
        }
      };

      const bumpCursorIdle = () => {
        cursorEl.dataset.idle = 'false';
        if (cursorIdleTimer) clearTimeout(cursorIdleTimer);
        cursorIdleTimer = setTimeout(() => {
          cursorIdleTimer = null;
          cursorEl.dataset.idle = 'true';
        }, 1500);
      };

      const placeCursor = (pt, snap) => {
        cursorEl.dataset.snap = String(snap || cursorEl.dataset.placed !== 'true');
        cursorEl.style.translate = Math.round(pt.x) + 'px ' + Math.round(pt.y) + 'px';
        cursorEl.dataset.placed = 'true';
        agentPointer = { x: pt.x, y: pt.y };
        updateShieldHole();
      };

      const setPointer = (events) => {
        if (state.disposed || !Array.isArray(events) || !events.length) return;
        for (const ev of events) {
          if (!ev || !Number.isFinite(ev.x) || !Number.isFinite(ev.y)) continue;
          const pt = { x: ev.x, y: ev.y };
          if (ev.kind === 'move') {
            placeCursor(pt, false);
          } else if (ev.kind === 'down') {
            placeCursor(pt, true);
            if (cursorReleaseTimer) { clearTimeout(cursorReleaseTimer); cursorReleaseTimer = null; }
            const gen = ++cursorGen;
            cursorPressedAt = performance.now();
            if (cursorEl.dataset.pressed === 'true') {
              cursorEl.dataset.pressed = 'false';
              requestAnimationFrame(() => requestAnimationFrame(() => {
                if (cursorGen === gen) cursorEl.dataset.pressed = 'true';
              }));
            } else {
              cursorEl.dataset.pressed = 'true';
            }
          } else if (ev.kind === 'up') {
            placeCursor(pt, false);
            if (cursorReleaseTimer) clearTimeout(cursorReleaseTimer);
            const gen = cursorGen;
            const remain = cursorPressedAt + 150 - performance.now();
            const finish = () => {
              cursorReleaseTimer = null;
              if (cursorGen === gen) cursorEl.dataset.pressed = 'false';
            };
            if (remain <= 0) finish();
            else cursorReleaseTimer = setTimeout(finish, remain);
          }
        }
        bumpCursorIdle();
      };

      const setCursorShown = (shown) => {
        cursorEl.dataset.shown = String(!!shown);
        if (!shown) {
          cursorEl.dataset.pressed = 'false';
          agentPointer = null;
          updateShieldHole();
        }
      };

      // Self-healing MutationObserver & Top-Layer Popover re-assertion
      const isStaleWorldGen = () => Boolean(
        document.documentElement?.dataset?.panvoHudGen
        && state.gen
        && document.documentElement.dataset.panvoHudGen !== String(state.gen)
      );
      const remount = () => {
        if (state.disposed || state.hiddenForShot) return;
        if (isStaleWorldGen()) { state.dispose(); return; }
        const target = pickMountTarget();
        if (!target) return;
        if (host.parentNode !== target) {
          try { target.appendChild(host); } catch {}
        }
        promotePopover(host, state);
      };

      let observedDocEl = null;
      const mo = new MutationObserver(() => {
        if (state.disposed || state.hiddenForShot) return;
        if (isStaleWorldGen()) { state.dispose(); return; }
        if (!host.isConnected) remount();
        if (document.documentElement && document.documentElement !== observedDocEl) {
          observedDocEl = document.documentElement;
          try { mo.observe(observedDocEl, { childList: true }); } catch {}
        }
      });
      try { mo.observe(document, { childList: true }); } catch {}
      if (document.documentElement) {
        observedDocEl = document.documentElement;
        try { mo.observe(observedDocEl, { childList: true }); } catch {}
      }
      const onTopLayerChange = (ev) => {
        if (state.disposed || state.hiddenForShot || ev.target === host) return;
        if (isStaleWorldGen()) { state.dispose(); return; }
        if (typeof HTMLDialogElement !== 'undefined' && ev.target instanceof HTMLDialogElement) {
          remount();
        } else if (ev.type !== 'toggle' || ev.newState === 'open') {
          promotePopover(host, state);
        }
      };
      document.addEventListener('toggle', onTopLayerChange, true);
      document.addEventListener('fullscreenchange', onTopLayerChange, true);
      const onWinBlur = () => hideHint();
      window.addEventListener('blur', onWinBlur);

      state.hideHint = hideHint;
      state.flashHint = flashHint;
      state.setPointer = setPointer;
      state.setCursorShown = setCursorShown;
      state.updateShieldHole = updateShieldHole;
      state.promotePopover = () => promotePopover(host, state);
      state.dispose = () => {
        if (state.disposed) return;
        state.disposed = true;
        hideHint();
        if (cursorReleaseTimer) { clearTimeout(cursorReleaseTimer); cursorReleaseTimer = null; }
        if (cursorIdleTimer) { clearTimeout(cursorIdleTimer); cursorIdleTimer = null; }
        if (state.enterTimer) { clearTimeout(state.enterTimer); state.enterTimer = null; }
        try { mo.disconnect(); } catch {}
        document.removeEventListener('toggle', onTopLayerChange, true);
        document.removeEventListener('fullscreenchange', onTopLayerChange, true);
        window.removeEventListener('blur', onWinBlur);
        try { if (typeof host.matches === 'function' && host.matches(':popover-open')) host.hidePopover(); } catch {}
        try { host.remove(); } catch {}
      };
    }

    root.style.setProperty('--accent', accent);
    root.style.setProperty('--outer-r', (D.outerRadius || 12) + 'px');
    state.mode = D.mode || 'operating';
    state.gen = D.gen || 0;
    state.nonce = D.nonce || '';
    state.watchOnly = !!(D.watchOnly && D.mode !== 'takeover');
    root.dataset.mode = state.mode;
    root.setAttribute('data-shape', shape);
    if (D.hostChrome) root.setAttribute('data-host-chrome', '1');
    else root.removeAttribute('data-host-chrome');
    if (state.watchOnly) {
      root.setAttribute('data-watch', '1');
    } else {
      root.removeAttribute('data-watch');
      if (state.hideHint) state.hideHint();
    }
    if (state.setCursorShown) state.setCursorShown(state.watchOnly);
    if (state.updateShieldHole) state.updateShieldHole();

    const hintNode = root.querySelector('.hint');
    if (hintNode && D.hintText) hintNode.textContent = D.hintText;

    const img = root.querySelector('.avatar');
    const fb = root.querySelector('.avatar-fallback');
    if (D.avatar) {
      if (img.getAttribute('src') !== D.avatar) img.src = D.avatar;
      img.alt = D.title || '';
      img.style.display = 'block';
      fb.style.display = 'none';
    } else {
      img.style.display = 'none';
      fb.textContent = (D.title || 'A').slice(0, 1);
      fb.style.display = 'flex';
    }

    const title = root.querySelector('.title');
    if (title) title.textContent = D.title || '';

    const act = root.querySelector('.activity');
    if (act) {
      if (D.sub) {
        act.textContent = D.sub;
        act.style.display = '';
      } else {
        act.textContent = '';
        act.style.display = 'none';
      }
    }

    const chk = root.querySelector('.chk');
    if (chk) chk.style.display = D.mode === 'takeover' ? 'inline-block' : 'none';
    const btnTxt = root.querySelector('.btn-txt');
    if (btnTxt) btnTxt.textContent = D.btnText || '';

    promotePopover(host, state);

    if (!state.entered) {
      state.entered = true;
      root.style.visibility = '';
      root.dataset.entering = '1';
      const clearEnter = () => {
        if (state.enterTimer) { clearTimeout(state.enterTimer); state.enterTimer = null; }
        root.removeAttribute('data-entering');
      };
      root.addEventListener('animationend', (ev) => {
        if (ev.animationName === 'panvoHudEnter') clearEnter();
      }, { once: true });
      state.enterTimer = setTimeout(clearEnter, 360);
    }

    try {
      if (!styled) {
        const cs = getComputedStyle(root);
        if (cs && cs.position && cs.position !== 'fixed') {
          if (state.dispose) state.dispose();
          else host.remove();
          return;
        }
      }
    } catch {}
  })();`;
}

function buildDisposeHudScript() {
  return `(() => {
    const rootEl = document.documentElement;
    if (rootEl && rootEl.dataset) {
      rootEl.dataset.panvoHudWatch = '0';
      rootEl.dataset.panvoHudGen = '0';
    }
    const el = document.getElementById(${JSON.stringify(HUD_ID)});
    if (!el) return;
    const st = window.__panvoHudStore && window.__panvoHudStore.get(el);
    if (st && typeof st.dispose === 'function') st.dispose();
    else el.remove();
  })();`;
}

function resolveExpectedHudViewport(t, opts) {
  const ev = opts && typeof opts === 'object' ? opts.expectedViewport : null;
  if (ev && Number(ev.width) > 0 && Number(ev.height) > 0) {
    return { expectedW: Math.round(Number(ev.width)), expectedH: Math.round(Number(ev.height)) };
  }
  if (t && !t.aiPip && t.bounds && t.bounds.width >= 460 && t.bounds.height >= 300) {
    const z = Number(t.effectiveZoom || t.zoom || 1) || 1;
    return {
      expectedW: Math.round(t.bounds.width / z),
      expectedH: Math.round(t.bounds.height / z),
    };
  }
  return { expectedW: 0, expectedH: 0 };
}

const hudHiddenDepth = new WeakMap();
const hudPendingSync = new WeakMap();
const hookedDebuggers = new WeakSet();
const pointerFlushQueues = new WeakMap();

function getWebContents(t) {
  const wc = t?.view?.webContents || (t && typeof t.executeJavaScript === 'function' ? t : null);
  if (!wc || wc.isDestroyed()) return null;
  return wc;
}

function pushMuseHudPointer(wcOrTab, events) {
  const wc = getWebContents(wcOrTab);
  if (!wc || !wc._panvoWatchShield) return;
  const list = Array.isArray(events) ? events : (events ? [events] : []);
  const valid = list.filter(e => e && Number.isFinite(e.x) && Number.isFinite(e.y));
  if (!valid.length) return;

  let q = pointerFlushQueues.get(wc);
  if (!q) {
    q = { items: [], timer: null };
    pointerFlushQueues.set(wc, q);
  }
  for (const ev of valid) {
    const prev = q.items[q.items.length - 1];
    if (ev.kind === 'move' && prev && prev.kind === 'move') {
      q.items[q.items.length - 1] = ev;
    } else {
      q.items.push(ev);
    }
  }
  const flush = () => {
    if (q.timer) { clearTimeout(q.timer); q.timer = null; }
    if (!q.items.length || wc.isDestroyed()) { q.items.length = 0; return; }
    const batch = q.items.splice(0, q.items.length);
    const code = `(() => {
      const el = document.getElementById(${JSON.stringify(HUD_ID)});
      const st = el && window.__panvoHudStore && window.__panvoHudStore.get(el);
      if (st && typeof st.setPointer === 'function') st.setPointer(${JSON.stringify(batch)});
    })();`;
    execInHudWorld(wc, code).catch(() => {});
  };
  const hasUrgent = valid.some(e => e.kind === 'down' || e.kind === 'up');
  if (hasUrgent) {
    flush();
  } else if (!q.timer) {
    q.timer = setTimeout(flush, 16);
    if (q.timer.unref) q.timer.unref();
  }
}

function flashMuseHudHint(wcOrTab) {
  const wc = getWebContents(wcOrTab);
  if (!wc || !wc._panvoWatchShield) return;
  const code = `(() => {
    const el = document.getElementById(${JSON.stringify(HUD_ID)});
    const st = el && window.__panvoHudStore && window.__panvoHudStore.get(el);
    if (st && typeof st.flashHint === 'function') st.flashHint();
  })();`;
  execInHudWorld(wc, code).catch(() => {});
}

function installDebuggerCursorHook(wc) {
  const dbg = wc?.debugger;
  if (!dbg || typeof dbg.sendCommand !== 'function' || hookedDebuggers.has(dbg)) return;
  hookedDebuggers.add(dbg);
  const origSendCommand = dbg.sendCommand.bind(dbg);
  let syntheticInFlight = 0;
  dbg._panvoOrigSendCommand = origSendCommand;
  dbg.sendCommand = async function panvoHookedSendCommand(method, params, ...rest) {
    if (method === 'Input.dispatchMouseEvent' && params && Number.isFinite(params.x) && Number.isFinite(params.y)) {
      const kind = params.type === 'mousePressed' ? 'down' : (params.type === 'mouseReleased' ? 'up' : 'move');
      try { pushMuseHudPointer(wc, [{ kind, x: params.x, y: params.y }]); } catch {}
    }
    const isSyntheticInput = method === 'Input.dispatchMouseEvent'
      || method === 'Input.dispatchKeyEvent'
      || method === 'Input.insertText';
    const needUnignore = isSyntheticInput && wc._panvoCdpIgnoreActive === true;
    if (!needUnignore) {
      return origSendCommand(method, params, ...rest);
    }
    syntheticInFlight += 1;
    if (syntheticInFlight === 1) {
      try { await origSendCommand('Input.setIgnoreInputEvents', { ignore: false }); } catch {}
    }
    try {
      return await origSendCommand(method, params, ...rest);
    } finally {
      syntheticInFlight = Math.max(0, syntheticInFlight - 1);
      if (syntheticInFlight === 0 && wc._panvoCdpIgnoreActive === true && !wc.isDestroyed() && dbg.isAttached?.()) {
        try { await origSendCommand('Input.setIgnoreInputEvents', { ignore: true }); } catch {}
      }
    }
  };
}

function resolveWinId(ctx, t) {
  if (!t || typeof t !== 'object') return null;
  if (Number.isFinite(Number(t.id))) return Number(t.id);
  if (ctx?.wins && typeof ctx.wins.entries === 'function') {
    for (const [wid, item] of ctx.wins.entries()) {
      if (item === t) return wid;
    }
  }
  return null;
}

function emitHostHudState(ctx, t, payload) {
  const winId = resolveWinId(ctx, t);
  if (winId === null || winId === undefined) return false;
  const mainWin = ctx?.win;
  if (!mainWin || mainWin.isDestroyed?.() || !mainWin.webContents || mainWin.webContents.isDestroyed?.()) return false;
  try {
    mainWin.webContents.send('mcp-event', { type: 'ai-hud-state', winId, ...(payload || {}) });
    return true;
  } catch {
    return false;
  }
}

function showMuseHud(a, b, actionOrOpts, detailOrHoldMs, maybeHoldMs) {
  const { ctx, t } = normalizeCtxTab(a, b);
  if (!isAiHudEligible(ctx, t)) return;
  if (t?.humanTakeover) return;
  const wc = getWebContents(t);
  if (!wc) return;
  let actionKey = 'default';
  let detail = '';
  let holdMs = DEFAULT_IDLE_MS;
  let langOverride = null;
  let agentName = '';
  let accentColor = '';
  let avatar = '';
  let watchOnly = null;
  if (actionOrOpts && typeof actionOrOpts === 'object') {
    actionKey = actionOrOpts.actionKey || actionOrOpts.action || 'default';
    detail = String(actionOrOpts.detail || '').trim();
    if (typeof actionOrOpts.holdMs === 'number') holdMs = actionOrOpts.holdMs;
    if (actionOrOpts.lang) langOverride = actionOrOpts.lang;
    if (actionOrOpts.agentName) agentName = String(actionOrOpts.agentName);
    if (actionOrOpts.accentColor) accentColor = String(actionOrOpts.accentColor);
    if (actionOrOpts.avatar) avatar = String(actionOrOpts.avatar);
    if (typeof actionOrOpts.watchOnly === 'boolean') watchOnly = actionOrOpts.watchOnly;
  } else {
    if (typeof actionOrOpts === 'string' && actionOrOpts.trim()) actionKey = actionOrOpts.trim();
    if (typeof detailOrHoldMs === 'string') detail = detailOrHoldMs.trim();
    else if (typeof detailOrHoldMs === 'number') holdMs = detailOrHoldMs;
    if (typeof maybeHoldMs === 'number') holdMs = maybeHoldMs;
  }
  const isWatchOnly = watchOnly !== null ? watchOnly : !!(t && t.aiManaged && !t.aiPip && !t.humanTakeover);
  if (isWatchOnly && holdMs > 0) holdMs = 0;

  const s = getStrings(ctx, langOverride);
  const meta = resolveAgentMeta(ctx, t, { agentName, accentColor, avatar }, s);
  const baseAction = s.actions[actionKey] || s.actions.default;
  const sub = detail ? (actionKey === 'default' || actionKey === 'mcp' ? detail : `${baseAction} · ${detail}`) : baseAction;

  if (t && typeof t === 'object') {
    t._museHudState = { actionKey, detail, agentName: meta.displayName, accentColor: meta.accentColor, watchOnly: isWatchOnly };
    t._museHudActiveUntil = holdMs > 0 ? Date.now() + holdMs : (isWatchOnly ? Number.MAX_SAFE_INTEGER : 0);
    clearMuseHudTimer(t);
    if (holdMs > 0) {
      t._museHudTimer = setTimeout(() => {
        t._museHudTimer = null;
        if (t.humanTakeover || (t.aiManaged && !t.aiPip)) return;
        t._museHudActiveUntil = 0;
        hideMuseHud(ctx, t);
      }, holdMs);
      if (t._museHudTimer.unref) t._museHudTimer.unref();
    }
  }

  if (meta.isMuseAgent) {
    try { ctx?.setMuseOrbActivity?.(detail || baseAction, holdMs > 0 ? holdMs : 7000); } catch {}
  }

  const winId = resolveWinId(ctx, t);
  if (t && t.aiLocation === 'drawer' && t.aiRendering === false) {
    wc._panvoWatchShield = false;
    ctx?.destroyAiHudPill?.(winId, { clearState: true });
    emitHostHudState(ctx, t, { active: false, mode: 'idle' });
    return;
  }
  if (t && (t.aiPip || t.aiLocation === 'drawer')) {
    wc._panvoWatchShield = false;
    ctx?.destroyAiHudPill?.(winId, { clearState: true });
    emitHostHudState(ctx, t, { active: false, mode: 'idle' });
    disposeHudInAllWorlds(wc);
    if (t.aiManaged) syncAiPipWheelGuard(t);
    return;
  }
  const pillPayload = {
    active: true,
    mode: 'operating',
    title: meta.displayName,
    sub,
    accent: meta.accentColor,
    avatar: meta.avatar,
    btnText: s.takeover,
  };
  if ((hudHiddenDepth.get(wc) || 0) > 0) {
    hudPendingSync.set(wc, { ctx, t });
    return;
  }
  if (t && t.aiManaged && t.visible === false) {
    ctx?.syncAiHudPill?.(winId, pillPayload);
    emitHostHudState(ctx, t, { active: false, mode: 'idle' });
    return;
  }

  const hostChrome = !(actionOrOpts && typeof actionOrOpts === 'object' && actionOrOpts.hostChrome === false)
    && Boolean(ctx?.win && !ctx.win.isDestroyed?.() && winId !== null);
  const { expectedW, expectedH } = resolveExpectedHudViewport(t, actionOrOpts);
  const script = buildInjectScript({
    mode: 'operating',
    gen: ++hudGenSeq,
    watchOnly: isWatchOnly,
    hostChrome,
    isPip: false,
    expectedW,
    expectedH,
    nonce: ensureHudNonce(t),
    avatar: meta.avatar,
    accent: meta.accentColor,
    title: meta.displayName,
    sub,
    btnText: s.takeover,
    hintText: s.hint,
    outerRadius: 12,
  });
  wc._panvoWatchShield = isWatchOnly;
  if (hostChrome) {
    ctx?.syncAiHudPill?.(winId, pillPayload);
    emitHostHudState(ctx, t, {
      active: true,
      mode: 'operating',
      accent: meta.accentColor,
      watchOnly: isWatchOnly,
    });
  }
  execInHudWorld(wc, script);
  if (t && t.aiManaged) syncAiPipWheelGuard(t);
}

function showMuseTakeoverHud(a, b, reasonOrOpts) {
  const { ctx, t } = normalizeCtxTab(a, b);
  if (!isAiHudEligible(ctx, t)) return;
  const wc = getWebContents(t);
  if (!wc) return;
  const opts = reasonOrOpts && typeof reasonOrOpts === 'object' ? reasonOrOpts : { reason: typeof reasonOrOpts === 'string' ? reasonOrOpts : '' };
  const s = getStrings(ctx, opts.lang);
  const meta = resolveAgentMeta(ctx, t, opts, s);
  const reason = String(opts.reason || '').trim();
  const pausedText = reason || `${meta.displayName}${s.pausedSuffix}`;

  if (t && typeof t === 'object') {
    clearMuseHudTimer(t);
    t.humanTakeover = true;
    t._museHudActiveUntil = 0;
  }

  if (meta.isMuseAgent) {
    try { ctx?.setMuseOrbActivity?.(s.inControl, 30000); } catch {}
  }

  const winId = resolveWinId(ctx, t);
  const pillPayload = {
    active: true,
    mode: 'takeover',
    title: s.inControl,
    sub: pausedText,
    accent: meta.accentColor,
    avatar: meta.avatar,
    btnText: s.done,
  };
  if (t && (t.aiPip || t.aiLocation === 'drawer')) {
    wc._panvoWatchShield = false;
    ctx?.destroyAiHudPill?.(winId, { clearState: true });
    emitHostHudState(ctx, t, { active: false, mode: 'idle' });
    disposeHudInAllWorlds(wc);
    syncAiPipWheelGuard(t);
    return;
  }
  if ((hudHiddenDepth.get(wc) || 0) > 0) {
    hudPendingSync.set(wc, { ctx, t });
    return;
  }
  if (t && t.aiManaged && t.visible === false) {
    wc._panvoWatchShield = false;
    ctx?.syncAiHudPill?.(winId, pillPayload);
    emitHostHudState(ctx, t, { active: false, mode: 'idle' });
    disposeHudInAllWorlds(wc);
    syncAiPipWheelGuard(t);
    return;
  }

  const hostChrome = opts.hostChrome !== false
    && Boolean(ctx?.win && !ctx.win.isDestroyed?.() && winId !== null);
  wc._panvoWatchShield = false;
  forceReleaseCdpInputIgnore(wc);
  if (hostChrome) {
    // Takeover renders purely via native floating pill + host window border; dispose all guest-page HUD DOM.
    disposeHudInAllWorlds(wc);
    ctx?.syncAiHudPill?.(winId, pillPayload);
    emitHostHudState(ctx, t, {
      active: true,
      mode: 'takeover',
      accent: meta.accentColor,
      watchOnly: false,
    });
    syncAiPipWheelGuard(t);
    return;
  }
  const { expectedW, expectedH } = resolveExpectedHudViewport(t, opts);
  const script = buildInjectScript({
    mode: 'takeover',
    gen: ++hudGenSeq,
    hostChrome: false,
    isPip: false,
    expectedW,
    expectedH,
    nonce: ensureHudNonce(t),
    avatar: meta.avatar,
    accent: meta.accentColor,
    title: s.inControl,
    sub: pausedText,
    btnText: s.done,
    hintText: s.hint,
    outerRadius: 12,
  });
  execInHudWorld(wc, script);
  syncAiPipWheelGuard(t);
}

function hideMuseHud(a, b) {
  const { ctx, t } = normalizeCtxTab(a, b);
  const isMuse = !t || t.aiOwnerClientId === 'muse' || t.profileId === 'muse';
  if (t && typeof t === 'object') {
    clearMuseHudTimer(t);
    t._museHudActiveUntil = 0;
  }
  if (isMuse) {
    try { ctx?.setMuseOrbActivity?.(''); } catch {}
  }
  ctx?.destroyAiHudPill?.(resolveWinId(ctx, t), { clearState: true });
  emitHostHudState(ctx, t, { active: false, mode: 'idle' });
  const wc = getWebContents(t);
  if (!wc) return;
  hudPendingSync.delete(wc);
  wc._panvoWatchShield = false;
  disposeHudInAllWorlds(wc);
}

const PIP_SHIELD_ID = '__panvo_ai_pip_shield__';
const cdpInputBypassDepth = new WeakMap();
const cdpWheelBypassDepth = new WeakMap();
const cdpBypassReleaseTimers = new WeakMap();

function isCdpInputActive(wcOrTab) {
  const wc = getWebContents(wcOrTab);
  if (!wc) return false;
  return (cdpInputBypassDepth.get(wc) || 0) > 0;
}

function syncAiPipWheelGuard(t) {
  const wc = getWebContents(t);
  if (!wc) return;
  const block = !!(t && t.aiManaged && !t.humanTakeover);
  const isPip = !!(t && t.aiPip);
  wc._panvoPipGuarded = block;
  const scrollLockCss = 'html,body{scrollbar-width:none!important;}::-webkit-scrollbar{display:none!important;width:0!important;height:0!important;}';
  const selectLockCss = 'html,body,body *{user-select:none!important;-webkit-user-select:none!important;}';
  const mainCode = `(() => {
    const BLOCK = ${block ? 'true' : 'false'};
    const IS_PIP = ${isPip ? 'true' : 'false'};
    const SHIELD_ID = ${JSON.stringify(PIP_SHIELD_ID)};
    const LOCK_ID = '__panvo_pip_scroll_lock';
    const SELECT_LOCK_ID = '__panvo_ai_select_lock';
    const HUD_ID = ${JSON.stringify(HUD_ID)};
    const rootEl = document.documentElement;
    if (rootEl && rootEl.dataset) {
      rootEl.dataset.panvoAiBlockInput = BLOCK ? '1' : '0';
      rootEl.dataset.panvoAiIsPip = IS_PIP ? '1' : '0';
    }
    const isBlocked = () => (rootEl?.dataset?.panvoAiBlockInput != null ? rootEl.dataset.panvoAiBlockInput === '1' : !!window.__panvoAiPipBlockInput);
    const isPipMode = () => (rootEl?.dataset?.panvoAiIsPip != null ? rootEl.dataset.panvoAiIsPip === '1' : !!window.__panvoAiPipIsPip);
    const isCdpBypass = () => (rootEl?.dataset?.panvoAiCdpBypass != null ? rootEl.dataset.panvoAiCdpBypass === '1' : !!window.__panvoAiCdpInputBypass);
    window.__panvoAiPipBlockWheel = false;
    window.__panvoAiPipBlockInput = BLOCK;
    window.__panvoAiPipIsPip = IS_PIP;
    let lockStyle = document.getElementById(LOCK_ID);
    if (IS_PIP) {
      if (!lockStyle) {
        lockStyle = document.createElement('style');
        lockStyle.id = LOCK_ID;
        lockStyle.textContent = ${JSON.stringify(scrollLockCss)};
        (document.head || document.documentElement)?.appendChild(lockStyle);
      } else {
        lockStyle.textContent = ${JSON.stringify(scrollLockCss)};
      }
    } else if (lockStyle) {
      lockStyle.remove();
    }
    let selectStyle = document.getElementById(SELECT_LOCK_ID);
    if (BLOCK) {
      if (!selectStyle) {
        selectStyle = document.createElement('style');
        selectStyle.id = SELECT_LOCK_ID;
        selectStyle.textContent = ${JSON.stringify(selectLockCss)};
        (document.head || document.documentElement)?.appendChild(selectStyle);
      } else {
        selectStyle.textContent = ${JSON.stringify(selectLockCss)};
      }
      try { window.getSelection?.()?.removeAllRanges?.(); } catch {}
    } else if (selectStyle) {
      selectStyle.remove();
    }
    const ensureShield = () => {
      let shield = document.getElementById(SHIELD_ID);
      const pip = isPipMode();
      const hudMounted = !pip && !!document.getElementById(HUD_ID);
      const needShield = isBlocked() && (pip || !hudMounted);
      if (needShield) {
        if (!shield) {
          shield = document.createElement('div');
          shield.id = SHIELD_ID;
          shield.style.cssText = 'position:fixed!important;inset:0!important;z-index:2147483646!important;background:transparent!important;pointer-events:auto!important;user-select:none!important;-webkit-user-select:none!important;';
          (document.documentElement || document.body)?.appendChild(shield);
        }
        shield.style.cursor = pip ? 'zoom-in' : 'default';
        shield.style.pointerEvents = isCdpBypass() ? 'none' : 'auto';
      } else if (shield) {
        shield.remove();
      }
    };
    ensureShield();
    if (!window.__panvoAiPipInputHooked) {
      window.__panvoAiPipInputHooked = true;
      const isHudTarget = (ev) => {
        if (isPipMode()) return false;
        const hud = document.getElementById(HUD_ID);
        if (!hud) return false;
        if (ev.target === hud) return true;
        if (typeof ev.composedPath === 'function') {
          const path = ev.composedPath();
          if (Array.isArray(path) && path.includes(hud)) return true;
        }
        return false;
      };
      const blockEv = (ev) => {
        if (ev.type === 'wheel') {
          return;
        }
        if (isBlocked() && !isCdpBypass() && !isHudTarget(ev)) {
          ev.preventDefault();
          ev.stopImmediatePropagation();
          if (ev.type === 'pointerdown' || ev.type === 'mousedown' || ev.type === 'selectstart') {
            try { window.getSelection?.()?.removeAllRanges?.(); } catch {}
          }
          ensureShield();
        }
      };
      ['pointerdown', 'pointerup', 'mousedown', 'mouseup', 'click', 'dblclick', 'auxclick', 'contextmenu', 'touchstart', 'touchmove', 'selectstart', 'dragstart', 'keydown', 'keypress', 'keyup', 'beforeinput', 'input', 'copy', 'cut', 'paste', 'submit'].forEach(type => {
        window.addEventListener(type, blockEv, { capture: true, passive: false });
      });
      window.addEventListener('pointermove', () => {
        if (isBlocked() && (isPipMode() || !document.getElementById(HUD_ID)) && !document.getElementById(SHIELD_ID)) {
          ensureShield();
        }
      }, { capture: true, passive: true });
    }
  })();`;
  const childCode = `(() => {
    const BLOCK = ${block ? 'true' : 'false'};
    const IS_PIP = ${isPip ? 'true' : 'false'};
    const LOCK_ID = '__panvo_pip_scroll_lock';
    const SELECT_LOCK_ID = '__panvo_ai_select_lock';
    window.__panvoAiPipBlockWheel = false;
    window.__panvoAiPipBlockInput = BLOCK;
    let lockStyle = document.getElementById(LOCK_ID);
    if (IS_PIP) {
      if (!lockStyle) {
        lockStyle = document.createElement('style');
        lockStyle.id = LOCK_ID;
        lockStyle.textContent = ${JSON.stringify(scrollLockCss)};
        (document.head || document.documentElement)?.appendChild(lockStyle);
      } else {
        lockStyle.textContent = ${JSON.stringify(scrollLockCss)};
      }
    } else if (lockStyle) {
      lockStyle.remove();
    }
    let selectStyle = document.getElementById(SELECT_LOCK_ID);
    if (BLOCK) {
      if (!selectStyle) {
        selectStyle = document.createElement('style');
        selectStyle.id = SELECT_LOCK_ID;
        selectStyle.textContent = ${JSON.stringify(selectLockCss)};
        (document.head || document.documentElement)?.appendChild(selectStyle);
      } else {
        selectStyle.textContent = ${JSON.stringify(selectLockCss)};
      }
      try { window.getSelection?.()?.removeAllRanges?.(); } catch {}
    } else if (selectStyle) {
      selectStyle.remove();
    }
    if (!window.__panvoAiPipChildHooked) {
      window.__panvoAiPipChildHooked = true;
      const blockEv = (ev) => {
        if (ev.type === 'wheel') {
          return;
        }
        if (window.__panvoAiPipBlockInput && !window.__panvoAiCdpInputBypass) {
          ev.preventDefault();
          ev.stopImmediatePropagation();
          if (ev.type === 'pointerdown' || ev.type === 'mousedown' || ev.type === 'selectstart') {
            try { window.getSelection?.()?.removeAllRanges?.(); } catch {}
          }
        }
      };
      ['pointerdown', 'pointerup', 'mousedown', 'mouseup', 'click', 'dblclick', 'auxclick', 'contextmenu', 'touchstart', 'touchmove', 'selectstart', 'dragstart', 'keydown', 'keypress', 'keyup', 'beforeinput', 'input', 'copy', 'cut', 'paste', 'submit'].forEach(type => {
        window.addEventListener(type, blockEv, { capture: true, passive: false });
      });
    }
  })();`;
  if (block) {
    execInHudWorld(wc, mainCode);
    execInChildFrames(wc, childCode);
  } else {
    // When unblocking (e.g. human takeover), clear both isolated & main worlds in all frames
    // so no fallback listener or #__panvo_ai_pip_shield__ can ever block user clicks.
    execInAllWorlds(wc, mainCode);
    execInChildFrames(wc, childCode, true);
  }
}

function forceReleaseCdpInputIgnore(wcOrTab) {
  const wc = getWebContents(wcOrTab);
  if (!wc) return Promise.resolve();
  const pending = cdpBypassReleaseTimers.get(wc);
  if (pending) {
    clearTimeout(pending.timer);
    cdpBypassReleaseTimers.delete(wc);
  }
  cdpInputBypassDepth.delete(wc);
  cdpWheelBypassDepth.delete(wc);
  wc._panvoBypassSkipped = false;
  wc._panvoCdpIgnoreActive = false;
  if (wc.debugger?.isAttached?.()) {
    const rawSend = wc.debugger._panvoOrigSendCommand || wc.debugger.sendCommand.bind(wc.debugger);
    return Promise.resolve(rawSend('Input.setIgnoreInputEvents', { ignore: false })).catch(() => {});
  }
  return Promise.resolve();
}

function setAiPipCdpWheelBypass(wcOrTab, allow, opts = {}) {
  const wc = getWebContents(wcOrTab);
  if (!wc) return Promise.resolve();
  const wantWheel = !!(opts && opts.allowWheel);
  const prevInput = cdpInputBypassDepth.get(wc) || 0;
  const nextInput = allow ? prevInput + 1 : Math.max(0, prevInput - 1);
  if (nextInput === 0) cdpInputBypassDepth.delete(wc); else cdpInputBypassDepth.set(wc, nextInput);

  const prevWheel = cdpWheelBypassDepth.get(wc) || 0;
  const nextWheel = wantWheel ? (allow ? prevWheel + 1 : Math.max(0, prevWheel - 1)) : prevWheel;
  if (nextWheel === 0) cdpWheelBypassDepth.delete(wc); else cdpWheelBypassDepth.set(wc, nextWheel);

  const prevInputActive = prevInput > 0;
  const nextInputActive = nextInput > 0;
  const prevWheelActive = prevWheel > 0;
  const nextWheelActive = nextWheel > 0;

  if (allow && !prevInputActive && !prevWheelActive && wc._panvoPipGuarded === false && !wc._panvoWatchShield) {
    wc._panvoBypassSkipped = true;
    return Promise.resolve();
  }
  if (!allow && !nextInputActive && !nextWheelActive && wc._panvoBypassSkipped) {
    wc._panvoBypassSkipped = false;
    return Promise.resolve();
  }
  if (prevInputActive === nextInputActive && prevWheelActive === nextWheelActive) {
    return Promise.resolve();
  }
  const mainCode = `(() => {
    const inputActive = ${nextInputActive ? 'true' : 'false'};
    const wheelActive = ${nextWheelActive ? 'true' : 'false'};
    const rootEl = document.documentElement;
    if (rootEl && rootEl.dataset) rootEl.dataset.panvoAiCdpBypass = inputActive ? '1' : '0';
    window.__panvoAiCdpInputBypass = inputActive;
    window.__panvoAiPipAllowCdpWheel = wheelActive;
    const s = document.getElementById(${JSON.stringify(PIP_SHIELD_ID)});
    const blocked = rootEl?.dataset?.panvoAiBlockInput != null ? rootEl.dataset.panvoAiBlockInput === '1' : !!window.__panvoAiPipBlockInput;
    if (s) s.style.pointerEvents = inputActive ? 'none' : (blocked ? 'auto' : 'none');
    const hud = document.getElementById(${JSON.stringify(HUD_ID)});
    if (hud) hud.style.pointerEvents = inputActive ? 'none' : '';
    const st = hud && window.__panvoHudStore && window.__panvoHudStore.get(hud);
    const root = (st && st.shadow ? st.shadow : hud?.shadowRoot)?.querySelector('.root');
    if (root) root.classList.toggle('cdp-bypass', inputActive);
  })();`;
  const childCode = `(() => {
    window.__panvoAiCdpInputBypass = ${nextInputActive ? 'true' : 'false'};
    window.__panvoAiPipAllowCdpWheel = ${nextWheelActive ? 'true' : 'false'};
  })();`;
  return Promise.all([
    execInAllWorlds(wc, mainCode),
    execInChildFrames(wc, childCode, true),
  ]);
}

async function withAiCdpInputBypass(wcOrTab, fn, opts = {}) {
  const wc = getWebContents(wcOrTab);
  if (wc) {
    installDebuggerCursorHook(wc);
    const pendingRelease = cdpBypassReleaseTimers.get(wc);
    if (pendingRelease) {
      clearTimeout(pendingRelease.timer);
      cdpBypassReleaseTimers.delete(wc);
      // Balance the deferred release that was cancelled
      setAiPipCdpWheelBypass(wc, false, pendingRelease.opts).catch(() => {});
    }
  }
  let t = null;
  await Promise.race([
    setAiPipCdpWheelBypass(wcOrTab, true, opts),
    new Promise(r => { t = setTimeout(r, 300); if (t.unref) t.unref(); }),
  ]).finally(() => { if (t) clearTimeout(t); });

  let enabledIgnore = false;
  if (wc && wc._panvoWatchShield === true && !wc._panvoCdpIgnoreActive && wc.debugger?.isAttached?.()) {
    const rawSend = wc.debugger._panvoOrigSendCommand || wc.debugger.sendCommand.bind(wc.debugger);
    try {
      await rawSend('Input.setIgnoreInputEvents', { ignore: true });
      wc._panvoCdpIgnoreActive = true;
      enabledIgnore = true;
    } catch {}
  }

  try {
    return await fn();
  } finally {
    if (enabledIgnore && wc) {
      wc._panvoCdpIgnoreActive = false;
      if (!wc.isDestroyed() && wc.debugger?.isAttached?.()) {
        const rawSend = wc.debugger._panvoOrigSendCommand || wc.debugger.sendCommand.bind(wc.debugger);
        Promise.resolve(rawSend('Input.setIgnoreInputEvents', { ignore: false })).catch(() => {});
      }
    }
    if (wc && !wc.isDestroyed()) {
      // Keep .cdp-bypass active for a short grace window so trailing synthetic click events
      // delivered after mouseReleased cannot hit the watch-only shield and flicker takeover.
      const timer = setTimeout(() => {
        const cur = cdpBypassReleaseTimers.get(wc);
        if (cur && cur.timer === timer) cdpBypassReleaseTimers.delete(wc);
        Promise.resolve(setAiPipCdpWheelBypass(wcOrTab, false, opts)).catch(() => {});
      }, 80);
      if (timer.unref) timer.unref();
      cdpBypassReleaseTimers.set(wc, { timer, opts });
    } else {
      Promise.resolve(setAiPipCdpWheelBypass(wcOrTab, false, opts)).catch(() => {});
    }
  }
}

function syncMuseHudOnLoad(a, b) {
  const { ctx, t } = normalizeCtxTab(a, b);
  if (!isAiHudEligible(ctx, t)) return;
  if (!t || !t.view?.webContents || t.view.webContents.isDestroyed()) return;
  if (t.aiManaged) syncAiPipWheelGuard(t);
  if (t.aiPip || t.aiLocation === 'drawer') {
    t.view.webContents._panvoWatchShield = false;
    ctx?.destroyAiHudPill?.(resolveWinId(ctx, t), { clearState: true });
    emitHostHudState(ctx, t, { active: false, mode: 'idle' });
    disposeHudInAllWorlds(t.view.webContents);
    return;
  }
  if (t.humanTakeover) {
    showMuseTakeoverHud(ctx, t);
    return;
  }
  if (t.aiManaged && !t.aiPip) {
    showMuseHud(ctx, t, {
      actionKey: t._museHudState?.actionKey || t._museHudState?.action || 'default',
      detail: t._museHudState?.detail || '',
      agentName: t._museHudState?.agentName || '',
      accentColor: t._museHudState?.accentColor || '',
      watchOnly: true,
      holdMs: 0,
    });
    return;
  }
  if (t._museHudState && t._museHudActiveUntil && Date.now() < t._museHudActiveUntil) {
    const remain = Math.max(1500, t._museHudActiveUntil - Date.now());
    showMuseHud(ctx, t, {
      actionKey: t._museHudState.actionKey || t._museHudState.action || 'default',
      detail: t._museHudState.detail || '',
      agentName: t._museHudState.agentName || '',
      accentColor: t._museHudState.accentColor || '',
      holdMs: remain,
    });
  }
}

function refreshAllMuseHuds(ctx, langOverride) {
  const list = ctx?.wins?.values ? ctx.wins.values() : (Array.isArray(ctx?.wins) ? ctx.wins : []);
  for (const t of list) {
    if (!isAiHudEligible(ctx, t)) continue;
    if (!t || !t.view?.webContents || t.view.webContents.isDestroyed()) continue;
    if (t.aiPip || t.aiLocation === 'drawer') {
      t.view.webContents._panvoWatchShield = false;
      ctx?.destroyAiHudPill?.(resolveWinId(ctx, t), { clearState: true });
      emitHostHudState(ctx, t, { active: false, mode: 'idle' });
      disposeHudInAllWorlds(t.view.webContents);
      continue;
    }
    if (t.humanTakeover) {
      showMuseTakeoverHud(ctx, t, langOverride ? { lang: langOverride } : undefined);
    } else if (t.aiManaged && !t.aiPip) {
      showMuseHud(ctx, t, {
        actionKey: t._museHudState?.actionKey || t._museHudState?.action || 'default',
        detail: t._museHudState?.detail || '',
        agentName: t._museHudState?.agentName || '',
        accentColor: t._museHudState?.accentColor || '',
        watchOnly: true,
        holdMs: 0,
        lang: langOverride,
      });
    } else if (t._museHudState && t._museHudActiveUntil && Date.now() < t._museHudActiveUntil) {
      const remain = Math.max(1500, t._museHudActiveUntil - Date.now());
      showMuseHud(ctx, t, {
        actionKey: t._museHudState.actionKey || t._museHudState.action || 'default',
        detail: t._museHudState.detail || '',
        agentName: t._museHudState.agentName || '',
        accentColor: t._museHudState.accentColor || '',
        holdMs: remain,
        lang: langOverride,
      });
    }
  }
}

async function withMuseHudHidden(wcOrTab, fn) {
  const wc = wcOrTab?.view?.webContents || wcOrTab;
  const canToggle = wc && typeof wc.executeJavaScript === 'function' && !wc.isDestroyed();
  if (canToggle) {
    const prev = hudHiddenDepth.get(wc) || 0;
    hudHiddenDepth.set(wc, prev + 1);
    if (prev === 0) {
      let t = null;
      await Promise.race([
        execInHudWorld(wc, `(() => {
          const el = document.getElementById(${JSON.stringify(HUD_ID)});
          if (!el) return;
          const st = window.__panvoHudStore && window.__panvoHudStore.get(el);
          if (st) st.hiddenForShot = true;
          try { if (typeof el.matches === 'function' && el.matches(':popover-open')) el.hidePopover(); } catch {}
          el.hidden = true;
          el.setAttribute('hidden', '');
          el.style.display = 'none';
          return new Promise((resolve) => {
            let done = false;
            const finish = () => { if (!done) { done = true; resolve(); } };
            setTimeout(finish, 80);
            requestAnimationFrame(() => requestAnimationFrame(finish));
          });
        })();`),
        new Promise(r => { t = setTimeout(r, 250); if (t.unref) t.unref(); }),
      ]).finally(() => { if (t) clearTimeout(t); });
    }
  }
  try {
    return await fn();
  } finally {
    if (canToggle) {
      const next = Math.max(0, (hudHiddenDepth.get(wc) || 1) - 1);
      if (next === 0) {
        hudHiddenDepth.delete(wc);
        const pending = hudPendingSync.get(wc);
        if (pending) hudPendingSync.delete(wc);
        if (!wc.isDestroyed()) {
          Promise.resolve(execInHudWorld(wc, `(() => {
            const el = document.getElementById(${JSON.stringify(HUD_ID)});
            if (!el) return;
            const st = window.__panvoHudStore && window.__panvoHudStore.get(el);
            if (st) st.hiddenForShot = false;
            el.hidden = false;
            el.removeAttribute('hidden');
            el.style.display = '';
            if (st && typeof st.promotePopover === 'function') st.promotePopover();
          })();`)).catch(() => {});
          if (pending) {
            syncMuseHudOnLoad(pending.ctx, pending.t);
          }
        }
      } else {
        hudHiddenDepth.set(wc, next);
      }
    }
  }
}

module.exports = {
  HUD_ID,
  PIP_SHIELD_ID,
  BUILTIN_SVG_AVATARS,
  getMuseAvatarDataUrl,
  resolveAvatarByKey,
  isAiHudEligible,
  isCdpInputActive,
  showMuseHud,
  showMuseTakeoverHud,
  hideMuseHud,
  pushMuseHudPointer,
  flashMuseHudHint,
  installDebuggerCursorHook,
  syncAiPipWheelGuard,
  syncAiPipInputGuard: syncAiPipWheelGuard,
  setAiPipCdpWheelBypass,
  setAiCdpInputBypass: setAiPipCdpWheelBypass,
  forceReleaseCdpInputIgnore,
  withAiCdpInputBypass,
  syncMuseHudOnLoad,
  refreshAllMuseHuds,
  clearMuseHudTimer,
  withMuseHudHidden,
};

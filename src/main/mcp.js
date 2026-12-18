// Panvo — 内置本地 MCP Server + AI 隔离容器自动化引擎（零第三方依赖）
// 1. 仅监听 127.0.0.1，Bearer Token 鉴权，拒绝非本地 Origin，保障本地安全
// 2. 所有 AI 窗口运行在独立持久化分区 persist:cayo_ai_agent，与用户主容器完全隔离
// 3. 基于 Electron 原生 wc.debugger (CDP 1.3) 派发真实 isTrusted 事件，不抢焦点、不抢鼠标，实现人机并发协同

const http = require('http');
const crypto = require('crypto');
const path = require('path');
const { validateAiUrl: _validateAiUrl } = require('./utils');
const { app, session, Notification } = require('electron');

const AI_PARTITION = 'persist:cayo_ai_agent';
const LOCAL_HOST = '127.0.0.1';
const DEFAULT_PORT = 19527;
const SUPPORTED_PROTOCOLS = ['2025-03-26', '2025-06-18', '2024-11-05'];

const KEY_DEFS = {
  Enter: { key: 'Enter', code: 'Enter', keyCode: 13, text: '\r' },
  Tab: { key: 'Tab', code: 'Tab', keyCode: 9 },
  Escape: { key: 'Escape', code: 'Escape', keyCode: 27 },
  Backspace: { key: 'Backspace', code: 'Backspace', keyCode: 8 },
  Delete: { key: 'Delete', code: 'Delete', keyCode: 46 },
  Space: { key: ' ', code: 'Space', keyCode: 32, text: ' ' },
  ' ': { key: ' ', code: 'Space', keyCode: 32, text: ' ' },
  ArrowUp: { key: 'ArrowUp', code: 'ArrowUp', keyCode: 38 },
  ArrowDown: { key: 'ArrowDown', code: 'ArrowDown', keyCode: 40 },
  ArrowLeft: { key: 'ArrowLeft', code: 'ArrowLeft', keyCode: 37 },
  ArrowRight: { key: 'ArrowRight', code: 'ArrowRight', keyCode: 39 },
  Home: { key: 'Home', code: 'Home', keyCode: 36 },
  End: { key: 'End', code: 'End', keyCode: 35 },
  PageUp: { key: 'PageUp', code: 'PageUp', keyCode: 33 },
  PageDown: { key: 'PageDown', code: 'PageDown', keyCode: 34 },
};

const MODIFIER_BITS = { Alt: 1, Control: 2, Ctrl: 2, Meta: 4, Command: 4, Cmd: 4, Shift: 8 };

const TOOL_DEFINITIONS = [
  {
    name: 'browser_list_windows',
    description: 'List all AI-managed isolated browser windows currently open in Panvo.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    name: 'browser_open',
    description: 'Open a URL in the dedicated isolated AI browser window (persist:cayo_ai_agent). Reuses the existing AI window by default unless newWindow is true.',
    inputSchema: {
      type: 'object',
      properties: {
        url: { type: 'string', description: 'Target URL to open.' },
        newWindow: { type: 'boolean', description: 'Create an additional AI window instead of reusing the active AI window (default false).' },
        waitForLoad: { type: 'boolean', description: 'Wait for page load to finish (default true).' },
        timeoutMs: { type: 'number', description: 'Max wait time in ms (default 15000).' },
      },
      required: ['url'],
    },
  },
  {
    name: 'browser_set_window_mode',
    description: 'Switch an AI browser window between compact top-right PiP mode ("pip") and full interactive normal window mode ("normal").',
    inputSchema: {
      type: 'object',
      properties: {
        winId: { type: 'number', description: 'Target AI window ID.' },
        mode: { type: 'string', enum: ['pip', 'normal'], description: 'Target display mode: "pip" (top-right mini AI window) or "normal" (expanded window).' },
      },
      required: ['winId', 'mode'],
    },
  },
  {
    name: 'browser_navigate',
    description: 'Navigate an existing AI window to a new URL, or go back/forward/reload.',
    inputSchema: {
      type: 'object',
      properties: {
        winId: { type: 'number', description: 'Target AI window ID.' },
        url: { type: 'string', description: 'URL to navigate to (optional if using action).' },
        action: { type: 'string', enum: ['goto', 'back', 'forward', 'reload'], description: 'Navigation action (default goto).' },
        waitForLoad: { type: 'boolean', description: 'Wait for load to finish (default true).' },
        timeoutMs: { type: 'number', description: 'Max wait time in ms (default 15000).' },
      },
      required: ['winId'],
    },
  },
  {
    name: 'browser_close',
    description: 'Close an AI-managed browser window.',
    inputSchema: {
      type: 'object',
      properties: {
        winId: { type: 'number', description: 'Target AI window ID.' },
      },
      required: ['winId'],
    },
  },
  {
    name: 'browser_snapshot',
    description: 'Capture a structured interactive DOM snapshot of the AI window with short element refs (e1, e2, ...) and readable page text.',
    inputSchema: {
      type: 'object',
      properties: {
        winId: { type: 'number', description: 'Target AI window ID.' },
        maxElements: { type: 'number', description: 'Maximum interactive elements to return (default 150, max 300).' },
        includeText: { type: 'boolean', description: 'Include readable page text excerpt (default true).' },
      },
      required: ['winId'],
    },
  },
  {
    name: 'browser_click',
    description: 'Click an element by snapshot ref (e.g. "e5"), CSS selector, or viewport coordinates using native CDP mouse events without moving the OS cursor.',
    inputSchema: {
      type: 'object',
      properties: {
        winId: { type: 'number', description: 'Target AI window ID.' },
        ref: { type: 'string', description: 'Element ref from browser_snapshot (e.g. "e5").' },
        selector: { type: 'string', description: 'CSS selector fallback if ref is not provided.' },
        x: { type: 'number', description: 'Viewport X coordinate fallback.' },
        y: { type: 'number', description: 'Viewport Y coordinate fallback.' },
        button: { type: 'string', enum: ['left', 'right', 'middle'], description: 'Mouse button (default left).' },
        clickCount: { type: 'number', description: '1 for single click, 2 for double click (default 1).' },
      },
      required: ['winId'],
    },
  },
  {
    name: 'browser_type',
    description: 'Type text into an input or editable element via native CDP input events (supports Unicode/Chinese and React/Vue controlled inputs).',
    inputSchema: {
      type: 'object',
      properties: {
        winId: { type: 'number', description: 'Target AI window ID.' },
        text: { type: 'string', description: 'Text to type.' },
        ref: { type: 'string', description: 'Element ref from browser_snapshot.' },
        selector: { type: 'string', description: 'CSS selector fallback.' },
        clear: { type: 'boolean', description: 'Clear existing text before typing (default false).' },
        submit: { type: 'boolean', description: 'Press Enter after typing (default false).' },
      },
      required: ['winId', 'text'],
    },
  },
  {
    name: 'browser_press_key',
    description: 'Press a keyboard key (e.g. Enter, Escape, Tab, ArrowDown, Backspace) with optional modifiers.',
    inputSchema: {
      type: 'object',
      properties: {
        winId: { type: 'number', description: 'Target AI window ID.' },
        key: { type: 'string', description: 'Key name (e.g. Enter, Escape, Tab, ArrowDown, a).' },
        modifiers: {
          type: 'array',
          items: { type: 'string', enum: ['Alt', 'Control', 'Meta', 'Shift'] },
          description: 'Optional modifier keys.',
        },
      },
      required: ['winId', 'key'],
    },
  },
  {
    name: 'browser_scroll',
    description: 'Scroll the page or scroll a specific element into view.',
    inputSchema: {
      type: 'object',
      properties: {
        winId: { type: 'number', description: 'Target AI window ID.' },
        direction: { type: 'string', enum: ['down', 'up', 'left', 'right', 'top', 'bottom'], description: 'Scroll direction (default down).' },
        amount: { type: 'number', description: 'Scroll distance in pixels (default 600).' },
        ref: { type: 'string', description: 'Optional element ref to scroll into view.' },
        selector: { type: 'string', description: 'Optional CSS selector to scroll into view.' },
      },
      required: ['winId'],
    },
  },
  {
    name: 'browser_wait',
    description: 'Wait for a duration, a CSS selector to appear, or specific text to appear on the page.',
    inputSchema: {
      type: 'object',
      properties: {
        winId: { type: 'number', description: 'Target AI window ID.' },
        ms: { type: 'number', description: 'Fixed wait duration in ms (100-30000).' },
        selector: { type: 'string', description: 'CSS selector to wait for.' },
        text: { type: 'string', description: 'Substring to wait for in document body text.' },
        timeoutMs: { type: 'number', description: 'Max timeout in ms for selector/text wait (default 10000).' },
      },
      required: ['winId'],
    },
  },
  {
    name: 'browser_screenshot',
    description: 'Capture a screenshot of the AI window (works even while backgrounded or behind user windows).',
    inputSchema: {
      type: 'object',
      properties: {
        winId: { type: 'number', description: 'Target AI window ID.' },
        format: { type: 'string', enum: ['jpeg', 'png'], description: 'Image format (default jpeg).' },
        quality: { type: 'number', description: 'JPEG quality 1-100 (default 80).' },
        fullPage: { type: 'boolean', description: 'Capture full scrollable page (default false).' },
      },
      required: ['winId'],
    },
  },
  {
    name: 'browser_get_console_logs',
    description: 'Retrieve recent browser console logs from an AI window.',
    inputSchema: {
      type: 'object',
      properties: {
        winId: { type: 'number', description: 'Target AI window ID.' },
        level: { type: 'string', enum: ['all', 'error', 'warning', 'info', 'log'], description: 'Filter by log level (default all).' },
        limit: { type: 'number', description: 'Max entries to return (default 50).' },
        clear: { type: 'boolean', description: 'Clear buffer after reading (default false).' },
      },
      required: ['winId'],
    },
  },
  {
    name: 'browser_eval',
    description: 'Evaluate a JavaScript expression in the AI window page context and return its JSON-serializable result.',
    inputSchema: {
      type: 'object',
      properties: {
        winId: { type: 'number', description: 'Target AI window ID.' },
        expression: { type: 'string', description: 'JavaScript expression or IIFE to evaluate.' },
      },
      required: ['winId', 'expression'],
    },
  },
  {
    name: 'browser_request_human_takeover',
    description: 'Pause automation and ask the human user in Panvo to intervene (e.g. login, CAPTCHA, 2FA, payment). Resolves when the user clicks "已完成，交还 AI".',
    inputSchema: {
      type: 'object',
      properties: {
        winId: { type: 'number', description: 'Target AI window ID requiring human help.' },
        reason: { type: 'string', description: 'Clear message explaining what the user needs to do.' },
        timeoutSec: { type: 'number', description: 'Seconds to wait before timing out (default 300, max 600).' },
      },
      required: ['winId', 'reason'],
    },
  },
];

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

function generateToken() {
  return 'panvo_' + crypto.randomBytes(24).toString('hex');
}

function isLocalOrigin(origin) {
  if (!origin) return true;
  try {
    const u = new URL(origin);
    return u.hostname === LOCAL_HOST || u.hostname === 'localhost' || u.hostname === '[::1]' || u.hostname === '::1';
  } catch {
    return false;
  }
}

function isLocalHostHeader(hostHeader) {
  if (!hostHeader) return true;
  const h = String(hostHeader).trim().toLowerCase();
  return h.startsWith('127.0.0.1:') || h === '127.0.0.1' || h.startsWith('localhost:') || h === 'localhost' || h.startsWith('[::1]:') || h === '[::1]';
}

function createMcpManager(deps) {
  const {
    app,
    wins,
    getMainWin,
    getStore,
    saveStore,
    createWin,
    closeWin,
    normalizeInput,
    sendState,
  } = deps;

  let server = null;
  let runningPort = null;
  let lastError = '';
  const consoleLogs = new Map(); // winId -> [{ level, message, sourceId, line, timestamp }]
  const consoleHooked = new WeakSet();
  const pendingTakeovers = new Map(); // id -> { id, winId, reason, createdAt, resolve, timer }
  const loginAlertCooldown = new Map(); // origin -> timestamp
  const activeNotifications = new Set();
  const takeoverNotifications = new Map();
  let takeoverSeq = 1;

  function closeTakeoverNotification(takeoverId) {
    const n = takeoverNotifications.get(takeoverId);
    if (n) {
      takeoverNotifications.delete(takeoverId);
      activeNotifications.delete(n);
      try { n.close(); } catch {}
    }
  }

  function focusAiWindowFromOs(winId) {
    const mainWin = getMainWin();
    if (mainWin && !mainWin.isDestroyed()) {
      if (mainWin.isMinimized()) mainWin.restore();
      mainWin.show();
      mainWin.focus();
    }
    emitToRenderer({ type: 'ai-window-focus', winId });
  }

  function getConfig() {
    const store = getStore();
    if (!store.settings) store.settings = {};
    if (!store.settings.mcp || typeof store.settings.mcp !== 'object') {
      store.settings.mcp = { enabled: true, port: DEFAULT_PORT, token: generateToken(), idleCloseMin: 10, allowEval: false };
      saveStore();
    }
    const cfg = store.settings.mcp;
    if (!cfg.token) {
      cfg.token = generateToken();
      saveStore();
    }
    if (cfg.idleCloseMin === undefined) {
      cfg.idleCloseMin = 10;
      saveStore();
    }
    if (typeof cfg.allowEval !== 'boolean') {
      cfg.allowEval = false;
      saveStore();
    }
    const port = Math.min(65535, Math.max(1024, Number(cfg.port) || DEFAULT_PORT));
    cfg.port = port;
    cfg.idleCloseMin = Math.max(0, Math.min(1440, Number(cfg.idleCloseMin) || 0));
    return cfg;
  }

  function touchAiWin(t) {
    if (t && t.aiManaged) {
      const now = Date.now();
      t._aiLastActiveAt = now;
      t.lastActiveAt = now;
    }
  }

  function emitToRenderer(payload) {
    const mainWin = getMainWin();
    if (mainWin && !mainWin.isDestroyed() && mainWin.webContents && !mainWin.webContents.isDestroyed()) {
      try { mainWin.webContents.send('mcp-event', payload); } catch {}
    }
  }

  function hasPendingTakeover(id) {
    for (const item of pendingTakeovers.values()) {
      if (item.winId === id) return true;
    }
    return false;
  }

  function isPrivacyLocked(id, t) {
    return !!(t && (t.humanTakeover || hasPendingTakeover(id)));
  }

  function getAiWin(winId, opts = {}) {
    const id = Number(winId);
    const t = wins.get(id);
    if (!t) throw new Error(`Window ${winId} not found.`);
    if (!t.aiManaged) throw new Error(`Window ${winId} is a user window and cannot be accessed by AI (container isolation enforced).`);
    const wc = t.view?.webContents;
    if (!wc || wc.isDestroyed()) throw new Error(`Window ${winId} WebContents is destroyed.`);
    if (!opts.allowDuringTakeover && isPrivacyLocked(id, t)) {
      throw new Error(`PRIVACY_LOCKED: Window #${id} is under human takeover. AI inspection, screenshot, eval, and input are blocked until the user returns control.`);
    }
    touchAiWin(t);
    return { id, t, wc };
  }

  function setAiWindowMode(winId, mode, fromRenderer = false, bounds = null) {
    const { id, t, wc } = getAiWin(winId, { allowDuringTakeover: !!fromRenderer });
    const isPip = mode === 'pip';
    const targetZoom = isPip ? 0.36 : 1;
    t.aiPip = isPip;
    t.zoom = targetZoom;
    t.effectiveZoom = targetZoom;
    clearTimeout(t._aiZoomFallbackTimer);
    if (!isPip) detachDebugger(wc);
    if (fromRenderer) {
      t.humanTakeover = !isPip;
      try { wc.setBackgroundThrottling(false); } catch {}
      if (bounds && typeof bounds === 'object') {
        const nb = {
          x: Math.round(bounds.x || 0),
          y: Math.round(bounds.y || 0),
          width: Math.max(0, Math.round(bounds.width || 0)),
          height: Math.max(0, Math.round(bounds.height || 0)),
        };
        if (nb.width >= 120 && nb.height >= 80) {
          const ob = t.bounds;
          if (!ob || ob.x !== nb.x || ob.y !== nb.y || ob.width !== nb.width || ob.height !== nb.height) {
            try { t.view.setBounds(nb); t.bounds = nb; } catch {}
          }
          t.preAdaptedW = nb.width;
          t.preAdaptedAt = Date.now();
        }
      }
      try {
        if (Math.abs((wc.getZoomFactor() || 1) - targetZoom) >= 0.01) wc.setZoomFactor(targetZoom);
      } catch {}
      sendState();
    } else {
      emitToRenderer({ type: 'ai-window-mode', winId: id, mode: isPip ? 'pip' : 'normal' });
      t._aiZoomFallbackTimer = setTimeout(() => {
        if (wc.isDestroyed()) return;
        const z = t.aiPip ? 0.36 : 1;
        try {
          if (Math.abs((wc.getZoomFactor() || 1) - z) >= 0.01) wc.setZoomFactor(z);
        } catch {}
      }, 140);
    }
    return { ok: true, winId: id, mode: isPip ? 'pip' : 'normal', privacyLocked: isPrivacyLocked(id, t) };
  }

  function scheduleLoginCheck(id, wc) {
    const t = wins.get(id);
    if (!t || !t.aiManaged || wc.isDestroyed()) return;
    clearTimeout(t._loginCheckTimer);
    t._loginCheckTimer = setTimeout(async () => {
      if (wc.isDestroyed() || isPrivacyLocked(id, t)) return;
      let curUrl = '';
      try { curUrl = wc.getURL() || ''; } catch { return; }
      if (!curUrl || curUrl.startsWith('about:') || curUrl.startsWith('data:')) return;
      let origin = curUrl;
      try { origin = new URL(curUrl).origin; } catch {}
      const lastAt = loginAlertCooldown.get(origin) || 0;
      if (Date.now() - lastAt < 90000) return;
      try {
        const hasLoginForm = await wc.executeJavaScript(`(() => {
          const isVis = el => {
            const cs = getComputedStyle(el);
            if (cs.display === 'none' || cs.visibility === 'hidden' || parseFloat(cs.opacity) === 0) return false;
            const r = el.getBoundingClientRect();
            return r.width >= 20 && r.height >= 12;
          };
          for (const el of document.querySelectorAll('input[type=password]:not([disabled])')) {
            if (isVis(el)) return true;
          }
          const authUrl = /login|signin|sign-in|auth|oauth|passport|sso/i.test(location.href);
          if (authUrl) {
            const acctSels = 'input[type=email]:not([disabled]),input[autocomplete*=username]:not([disabled]),input[name=loginfmt]:not([disabled]),input[name=identifier]:not([disabled])';
            for (const el of document.querySelectorAll(acctSels)) {
              if (isVis(el)) return true;
            }
          }
          return false;
        })()`);
        if (hasLoginForm) {
          if (loginAlertCooldown.size >= 200) {
            const oldest = loginAlertCooldown.keys().next().value;
            if (oldest !== undefined) loginAlertCooldown.delete(oldest);
          }
          loginAlertCooldown.set(origin, Date.now());
          const pageTitle = wc.isDestroyed() ? '' : (wc.getTitle() || origin);
          emitToRenderer({
            type: 'login-detected',
            winId: id,
            url: curUrl,
            title: pageTitle,
          });
          if (Notification.isSupported()) {
            try {
              const n = new Notification({
                title: 'Panvo AI 协同检测到登录页面',
                subtitle: pageTitle || '需要人工输入账号密码',
                body: '检测到账号/密码登录框，点击前往接管并自动开启隐私锁。',
                ...(process.platform === 'darwin' ? { actions: [{ type: 'button', text: '前往接管' }], closeButtonText: '忽略' } : {}),
              });
              activeNotifications.add(n);
              n.on('click', () => { activeNotifications.delete(n); focusAiWindowFromOs(id); });
              n.on('action', () => { activeNotifications.delete(n); focusAiWindowFromOs(id); });
              n.on('close', () => activeNotifications.delete(n));
              n.show();
              const mw = getMainWin();
              if (mw && !mw.isDestroyed() && !mw.isFocused()) app?.dock?.bounce?.('informational');
            } catch {}
          }
        }
      } catch {}
    }, 800);
  }

  function attachConsoleHook(id, wc) {
    if (consoleHooked.has(wc)) return;
    consoleHooked.add(wc);
    if (!consoleLogs.has(id)) consoleLogs.set(id, []);
    const levelNames = ['log', 'info', 'warning', 'error'];
    wc.on('console-message', (_e, level, message, line, sourceId) => {
      const list = consoleLogs.get(id) || [];
      list.push({
        level: levelNames[level] || 'log',
        message: String(message || '').slice(0, 1000),
        sourceId: String(sourceId || ''),
        line: Number(line) || 0,
        timestamp: Date.now(),
      });
      if (list.length > 200) list.splice(0, list.length - 200);
      consoleLogs.set(id, list);
    });
    wc.on('did-start-navigation', (_e, _url, isInPlace, isMainFrame) => {
      if (isMainFrame && !isInPlace) {
        const t = wins.get(id);
        if (t) t._mcpRefVersion = (t._mcpRefVersion || 0) + 1;
      }
    });
    wc.on('dom-ready', () => {
      const t = wins.get(id);
      if (t && t.aiManaged) {
        const z = t.aiPip ? 0.36 : 1;
        t.zoom = z; t.effectiveZoom = z;
        try { if (Math.abs((wc.getZoomFactor() || 1) - z) >= 0.01) wc.setZoomFactor(z); } catch {}
      }
    });
    wc.on('did-finish-load', () => {
      const t = wins.get(id);
      if (t && t.aiManaged) {
        const z = t.aiPip ? 0.36 : 1;
        t.zoom = z; t.effectiveZoom = z;
        try { if (Math.abs((wc.getZoomFactor() || 1) - z) >= 0.01) wc.setZoomFactor(z); } catch {}
        scheduleLoginCheck(id, wc);
      }
    });
    wc.on('did-navigate-in-page', (_e, _u, isMainFrame) => {
      if (isMainFrame) scheduleLoginCheck(id, wc);
    });
    wc.on('destroyed', () => {
      const t = wins.get(id);
      if (t) clearTimeout(t._loginCheckTimer);
      consoleLogs.delete(id);
      for (const [tid, item] of pendingTakeovers.entries()) {
        if (item.winId === id) {
          clearTimeout(item.timer);
          pendingTakeovers.delete(tid);
          closeTakeoverNotification(tid);
          emitToRenderer({ type: 'takeover-resolved', id: tid, winId: id, status: 'window_closed' });
          item.resolve({ status: 'window_closed', note: 'AI window was closed before takeover finished.' });
        }
      }
    });
  }

  function detachDebugger(wc) {
    try {
      if (wc && !wc.isDestroyed() && wc.debugger.isAttached()) {
        wc.debugger.detach();
      }
    } catch {}
    if (wc) wc._panvoCdpEnabled = false;
  }

  async function ensureDebugger(wc) {
    if (wc.isDestroyed()) throw new Error('WebContents is destroyed.');
    if (wc._panvoCdpPromise) return wc._panvoCdpPromise;
    wc._panvoCdpPromise = (async () => {
      if (!wc.debugger.isAttached()) {
        wc.debugger.attach('1.3');
        wc._panvoCdpEnabled = false;
      }
      if (!wc._panvoCdpHooked) {
        wc._panvoCdpHooked = true;
        wc.debugger.on('detach', () => { wc._panvoCdpEnabled = false; });
        wc.once('destroyed', () => { wc._panvoCdpEnabled = false; });
      }
      if (!wc._panvoCdpEnabled) {
        for (const domain of ['Page', 'Runtime', 'Overlay']) {
          try { await wc.debugger.sendCommand(`${domain}.enable`); } catch {}
        }
        wc._panvoCdpEnabled = true;
      }
      return wc.debugger;
    })();
    try {
      return await wc._panvoCdpPromise;
    } finally {
      wc._panvoCdpPromise = null;
    }
  }

  async function cdpEval(wc, expression, awaitPromise = true) {
    const dbg = await ensureDebugger(wc);
    const res = await dbg.sendCommand('Runtime.evaluate', {
      expression,
      awaitPromise,
      returnByValue: true,
      userGesture: true,
    });
    if (res?.exceptionDetails) {
      const msg = res.exceptionDetails.exception?.description || res.exceptionDetails.text || 'Evaluation failed';
      throw new Error(msg);
    }
    return res?.result?.value;
  }

  async function highlightRectBriefly(wc, rect) {
    if (!rect || rect.width <= 0 || rect.height <= 0) return;
    try {
      const dbg = await ensureDebugger(wc);
      await dbg.sendCommand('Overlay.highlightRect', {
        x: Math.round(rect.x),
        y: Math.round(rect.y),
        width: Math.round(rect.width),
        height: Math.round(rect.height),
        color: { r: 6, g: 182, b: 212, a: 0.22 },
        outlineColor: { r: 6, g: 182, b: 212, a: 0.95 },
      });
      setTimeout(() => {
        if (!wc.isDestroyed() && wc.debugger.isAttached()) {
          wc.debugger.sendCommand('Overlay.hideHighlight').catch(() => {});
        }
      }, 380);
    } catch {}
  }

  const loadWaiters = new Map(); // winId -> Set<() => void>
  function waitForPageLoad(wc, timeoutMs = 15000, signal = null, winId = null) {
    return new Promise(resolve => {
      if (wc.isDestroyed() || signal?.aborted) return resolve({ loaded: false, reason: signal?.aborted ? 'aborted' : 'destroyed' });
      let done = false;
      const wid = winId != null ? Number(winId) : null;
      const finish = (reason) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        wc.removeListener('did-stop-loading', onStop);
        wc.removeListener('did-fail-load', onFail);
        wc.removeListener('destroyed', onDestroy);
        if (signal) signal.removeEventListener('abort', onAbort);
        if (wid != null) loadWaiters.get(wid)?.delete(onDestroy);
        resolve({ loaded: reason === 'stop', reason });
      };
      const onStop = () => finish('stop');
      const onFail = (_e, errorCode, _desc, _url, isMainFrame) => {
        if (isMainFrame !== false && errorCode !== -3) finish('fail');
      };
      const onDestroy = () => finish('destroyed');
      const onAbort = () => finish('aborted');
      if (wid != null) {
        if (!loadWaiters.has(wid)) loadWaiters.set(wid, new Set());
        loadWaiters.get(wid).add(onDestroy);
      }
      if (signal) signal.addEventListener('abort', onAbort, { once: true });
      const timer = setTimeout(() => finish('timeout'), Math.min(60000, Math.max(1000, Number(timeoutMs) || 15000)));
      wc.once('did-stop-loading', onStop);
      wc.on('did-fail-load', onFail);
      wc.once('destroyed', onDestroy);
    });
  }

  async function resolveElementCenter(wc, ref, selector) {
    const expr = `(() => {
      let el = null;
      const refId = ${JSON.stringify(ref || '')};
      const sel = ${JSON.stringify(selector || '')};
      if (refId) {
        el = window.__panvoRefs && window.__panvoRefs[refId];
        if (!el || !el.isConnected) return { error: 'Element ref "' + refId + '" is stale or detached. Call browser_snapshot again.' };
      } else if (sel) {
        el = document.querySelector(sel);
        if (!el) return { error: 'No element matches selector: ' + sel };
      } else {
        return { error: 'Either ref, selector, or x/y coordinates must be provided.' };
      }
      try { el.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' }); } catch {}
      const r = el.getBoundingClientRect();
      if (r.width === 0 && r.height === 0) return { error: 'Target element has zero size and is not visible.' };
      return {
        x: Math.round(r.left + r.width / 2),
        y: Math.round(r.top + r.height / 2),
        rect: { x: r.left, y: r.top, width: r.width, height: r.height },
        tag: el.tagName.toLowerCase(),
        text: (el.innerText || el.value || el.getAttribute('aria-label') || '').trim().slice(0, 80),
      };
    })()`;
    const info = await cdpEval(wc, expr, false);
    if (!info || info.error) throw new Error(info?.error || 'Failed to resolve target element.');
    return info;
  }

  async function dispatchMouseClick(wc, x, y, button = 'left', clickCount = 1) {
    const dbg = await ensureDebugger(wc);
    const btn = ['left', 'right', 'middle'].includes(button) ? button : 'left';
    const count = Math.min(3, Math.max(1, Number(clickCount) || 1));
    await dbg.sendCommand('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y, button: 'none', clickCount: 0 });
    for (let i = 1; i <= count; i++) {
      await dbg.sendCommand('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: btn, clickCount: i });
      await dbg.sendCommand('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: btn, clickCount: i });
    }
  }

  async function dispatchKey(wc, keyName, modifiers = []) {
    const dbg = await ensureDebugger(wc);
    let modMask = 0;
    for (const m of (Array.isArray(modifiers) ? modifiers : [])) {
      modMask |= (MODIFIER_BITS[m] || 0);
    }
    const def = KEY_DEFS[keyName];
    const key = def ? def.key : String(keyName || '');
    const code = def ? def.code : (key.length === 1 && /[a-zA-Z]/.test(key) ? 'Key' + key.toUpperCase() : '');
    const keyCode = def ? def.keyCode : (key.length === 1 ? key.toUpperCase().charCodeAt(0) : 0);
    const text = def?.text || (key.length === 1 && !modMask ? key : undefined);
    await dbg.sendCommand('Input.dispatchKeyEvent', {
      type: text ? 'keyDown' : 'rawKeyDown',
      key,
      code,
      windowsVirtualKeyCode: keyCode,
      nativeVirtualKeyCode: keyCode,
      modifiers: modMask,
      ...(text ? { text, unmodifiedText: text } : {}),
    });
    await dbg.sendCommand('Input.dispatchKeyEvent', {
      type: 'keyUp',
      key,
      code,
      windowsVirtualKeyCode: keyCode,
      nativeVirtualKeyCode: keyCode,
      modifiers: modMask,
    });
  }

  function listAiWindows() {
    const out = [];
    for (const [id, t] of wins.entries()) {
      if (!t.aiManaged) continue;
      let pendingTakeover = null;
      for (const item of pendingTakeovers.values()) {
        if (item.winId === id) {
          pendingTakeover = { id: item.id, reason: item.reason, createdAt: item.createdAt };
          break;
        }
      }
      out.push({
        winId: id,
        url: t.url || '',
        title: t.title || 'AI 窗口',
        mode: t.aiPip ? 'pip' : 'normal',
        privacyLocked: isPrivacyLocked(id, t),
        loading: !!t.loading,
        pendingTakeover,
      });
    }
    return out;
  }

  async function handleToolCall(name, args = {}) {
    switch (name) {
      case 'browser_list_windows': {
        return { content: [{ type: 'text', text: JSON.stringify({ windows: listAiWindows() }, null, 2) }] };
      }

      case 'browser_open': {
        const rawUrl = String(args.url || '').trim();
        if (!rawUrl) throw new Error('url is required.');
        const targetUrl = validateAiUrl(rawUrl);
        let winId = null;
        let reused = false;
        if (!args.newWindow) {
          const existing = listAiWindows()[0];
          if (existing) {
            const et = wins.get(existing.winId);
            if (et && et.view && !et.view.webContents.isDestroyed()) {
              winId = existing.winId;
              reused = true;
            }
          }
        }
        if (reused) {
          const { t, wc } = getAiWin(winId);
          attachConsoleHook(winId, wc);
          const ac = new AbortController();
          const loadP = args.waitForLoad !== false ? waitForPageLoad(wc, args.timeoutMs || 15000, ac.signal, winId) : null;
          try {
            await wc.loadURL(targetUrl);
          } catch (err) {
            if (err && err.code !== 'ERR_ABORTED') {
              ac.abort();
              throw err;
            }
          }
          emitToRenderer({ type: 'ai-window-opened', winId, url: targetUrl, title: t.title || targetUrl, reused: true });
          if (loadP) {
            await loadP;
            await sleep(150);
          }
          return {
            content: [{
              type: 'text',
              text: JSON.stringify({
                winId,
                reused: true,
                mode: t.aiPip ? 'pip' : 'normal',
                url: wc.isDestroyed() ? targetUrl : (wc.getURL() || targetUrl),
                title: wc.isDestroyed() ? '' : (wc.getTitle() || ''),
                partition: AI_PARTITION,
              }, null, 2),
            }],
          };
        }
        winId = createWin(targetUrl, null, null, false, '', { aiManaged: true, partition: AI_PARTITION });
        const { t, wc } = getAiWin(winId, { allowDuringTakeover: true });
        t.aiPip = true;
        t.humanTakeover = false;
        touchAiWin(t);
        try { wc.setZoomFactor(0.36); } catch {}
        attachConsoleHook(winId, wc);
        emitToRenderer({ type: 'ai-window-opened', winId, url: targetUrl, title: t.title || targetUrl, pip: true });
        if (args.waitForLoad !== false) {
          const loadRes = await waitForPageLoad(wc, args.timeoutMs || 15000, null, winId);
          if (loadRes?.reason === 'fail') throw new Error(`Failed to load URL: ${targetUrl}`);
          if (loadRes?.reason === 'destroyed') throw new Error(`Window #${winId} closed while loading.`);
          await sleep(150);
        }
        return {
          content: [{
            type: 'text',
            text: JSON.stringify({
              winId,
              reused: false,
              mode: t.aiPip ? 'pip' : 'normal',
              url: wc.isDestroyed() ? targetUrl : (wc.getURL() || targetUrl),
              title: wc.isDestroyed() ? '' : (wc.getTitle() || ''),
              partition: AI_PARTITION,
            }, null, 2),
          }],
        };
      }

      case 'browser_set_window_mode': {
        const mode = args.mode === 'normal' ? 'normal' : 'pip';
        const res = setAiWindowMode(args.winId, mode, false);
        return { content: [{ type: 'text', text: JSON.stringify(res) }] };
      }

      case 'browser_navigate': {
        const { id, wc } = getAiWin(args.winId);
        const action = args.action || 'goto';
        let loadP = null;
        if (action === 'back') {
          if (wc.navigationHistory.canGoBack()) {
            loadP = args.waitForLoad !== false ? waitForPageLoad(wc, args.timeoutMs || 15000, null, id) : null;
            wc.navigationHistory.goBack();
          }
        } else if (action === 'forward') {
          if (wc.navigationHistory.canGoForward()) {
            loadP = args.waitForLoad !== false ? waitForPageLoad(wc, args.timeoutMs || 15000, null, id) : null;
            wc.navigationHistory.goForward();
          }
        } else if (action === 'reload') {
          loadP = args.waitForLoad !== false ? waitForPageLoad(wc, args.timeoutMs || 15000, null, id) : null;
          wc.reload();
        } else {
          if (!args.url) throw new Error('url is required for goto action.');
          const targetUrl = validateAiUrl(args.url);
          const ac = new AbortController();
          loadP = args.waitForLoad !== false ? waitForPageLoad(wc, args.timeoutMs || 15000, ac.signal, id) : null;
          try {
            await wc.loadURL(targetUrl);
          } catch (err) {
            if (err && err.code !== 'ERR_ABORTED') {
              ac.abort();
              throw err;
            }
          }
        }
        if (loadP) await loadP;
        return {
          content: [{
            type: 'text',
            text: JSON.stringify({
              winId: Number(args.winId),
              url: wc.isDestroyed() ? '' : wc.getURL(),
              title: wc.isDestroyed() ? '' : wc.getTitle(),
            }, null, 2),
          }],
        };
      }

      case 'browser_close': {
        const { id } = getAiWin(args.winId, { allowDuringTakeover: true });
        closeWin(id);
        emitToRenderer({ type: 'ai-window-closed', winId: id });
        return { content: [{ type: 'text', text: JSON.stringify({ closed: true, winId: id }) }] };
      }

      case 'browser_snapshot': {
        const { id, wc } = getAiWin(args.winId);
        attachConsoleHook(id, wc);
        const maxEl = Math.min(300, Math.max(10, Number(args.maxElements) || 150));
        const includeText = args.includeText !== false;
        const snapshotExpr = `(() => {
          const maxEl = ${maxEl};
          const includeText = ${includeText ? 'true' : 'false'};
          const refs = Object.create(null);
          window.__panvoRefs = refs;
          const vw = window.innerWidth || document.documentElement.clientWidth || 1280;
          const vh = window.innerHeight || document.documentElement.clientHeight || 800;
          const selector = [
            'a[href]', 'button', 'input:not([type="hidden"])', 'textarea', 'select', 'summary',
            '[role="button"]', '[role="link"]', '[role="textbox"]', '[role="searchbox"]',
            '[role="checkbox"]', '[role="radio"]', '[role="combobox"]', '[role="tab"]',
            '[role="menuitem"]', '[role="switch"]', '[role="option"]', '[contenteditable="true"]',
            '[onclick]', '[tabindex]:not([tabindex="-1"])'
          ].join(',');
          const seen = new Set();
          const candidates = document.querySelectorAll(selector);
          const elements = [];
          let idx = 0;
          const clean = s => String(s || '').replace(/\\s+/g, ' ').trim();
          const labelFor = el => {
            const aria = clean(el.getAttribute('aria-label'));
            if (aria) return aria;
            const labelledBy = el.getAttribute('aria-labelledby');
            if (labelledBy) {
              const t = labelledBy.split(/\\s+/).map(x => clean(document.getElementById(x)?.innerText)).filter(Boolean).join(' ');
              if (t) return t;
            }
            if (el.id) {
              const lbl = document.querySelector('label[for="' + CSS.escape(el.id) + '"]');
              if (lbl) { const t = clean(lbl.innerText); if (t) return t; }
            }
            const wrapLbl = el.closest && el.closest('label');
            if (wrapLbl) { const t = clean(wrapLbl.innerText); if (t) return t; }
            return clean(el.getAttribute('placeholder') || el.getAttribute('title') || el.getAttribute('alt') || el.innerText || el.textContent || '');
          };
          for (const el of candidates) {
            if (seen.has(el)) continue;
            seen.add(el);
            const cs = getComputedStyle(el);
            if (cs.display === 'none' || cs.visibility === 'hidden' || parseFloat(cs.opacity) === 0) continue;
            const r = el.getBoundingClientRect();
            if (r.width < 2 || r.height < 2) continue;
            if (r.bottom < -200 || r.top > vh + 1200) continue;
            const tag = el.tagName.toLowerCase();
            const role = el.getAttribute('role') || (tag === 'a' ? 'link' : tag === 'button' ? 'button' : tag === 'input' ? (el.type || 'textbox') : tag);
            const name = labelFor(el).slice(0, 100);
            if (!name && tag !== 'input' && tag !== 'textarea' && tag !== 'select' && !el.isContentEditable) continue;
            const ref = 'e' + (++idx);
            refs[ref] = el;
            const item = {
              ref,
              tag,
              role,
              name,
              rect: [Math.round(r.left), Math.round(r.top), Math.round(r.width), Math.round(r.height)],
            };
            if (tag === 'a') {
              const hrefStr = typeof el.href === 'string' ? el.href : (el.href?.baseVal || el.getAttribute('href') || '');
              if (hrefStr) item.href = hrefStr.slice(0, 180);
            }
            if (tag === 'input' || tag === 'textarea' || tag === 'select') {
              item.type = el.type || tag;
              const ac = String(el.getAttribute('autocomplete') || '');
              const nm = String(el.name || '') + ' ' + String(el.id || '');
              const isSens = el.type === 'password' || el.type === 'email' || el.type === 'tel'
                || /password|username|email|one-time-code|cc-/i.test(ac)
                || /pass|pwd|user|login|email|phone|mobile|otp|code|token|secret/i.test(nm);
              if (el.type === 'checkbox' || el.type === 'radio') item.checked = !!el.checked;
              else if (isSens) item.sensitive = true;
              else item.value = String(el.value || '').slice(0, 120);
              if (el.disabled) item.disabled = true;
            }
            if (el.getAttribute('aria-expanded') != null) item.expanded = el.getAttribute('aria-expanded') === 'true';
            elements.push(item);
            if (elements.length >= maxEl) break;
          }
          let textPreview = '';
          if (includeText && document.body) {
            textPreview = String(document.body.innerText || '').replace(/[ \\t]+/g, ' ').replace(/\\n{3,}/g, '\\n\\n').trim().slice(0, 4000);
          }
          return {
            url: location.href,
            title: document.title,
            viewport: { width: vw, height: vh },
            scroll: {
              x: Math.round(window.scrollX),
              y: Math.round(window.scrollY),
              maxY: Math.max(0, Math.round((document.documentElement.scrollHeight || 0) - vh)),
            },
            elementCount: elements.length,
            elements,
            textPreview,
          };
        })()`;
        const data = await cdpEval(wc, snapshotExpr, false);
        return { content: [{ type: 'text', text: JSON.stringify(data, null, 2) }] };
      }

      case 'browser_click': {
        const { wc } = getAiWin(args.winId);
        let x, y, targetInfo = null;
        if (args.ref || args.selector) {
          targetInfo = await resolveElementCenter(wc, args.ref, args.selector);
          x = targetInfo.x;
          y = targetInfo.y;
          await highlightRectBriefly(wc, targetInfo.rect);
        } else if (typeof args.x === 'number' && typeof args.y === 'number') {
          x = Math.round(args.x);
          y = Math.round(args.y);
          await highlightRectBriefly(wc, { x: x - 12, y: y - 12, width: 24, height: 24 });
        } else {
          throw new Error('Provide ref, selector, or x and y coordinates.');
        }
        await dispatchMouseClick(wc, x, y, args.button || 'left', args.clickCount || 1);
        await sleep(120);
        return {
          content: [{
            type: 'text',
            text: JSON.stringify({
              clicked: true,
              x,
              y,
              target: targetInfo ? { tag: targetInfo.tag, text: targetInfo.text } : null,
              url: wc.isDestroyed() ? '' : wc.getURL(),
            }),
          }],
        };
      }

      case 'browser_type': {
        const { wc } = getAiWin(args.winId);
        const text = String(args.text ?? '');
        if (args.ref || args.selector) {
          const info = await resolveElementCenter(wc, args.ref, args.selector);
          await highlightRectBriefly(wc, info.rect);
          await dispatchMouseClick(wc, info.x, info.y, 'left', 1);
          await cdpEval(wc, `(() => {
            const el = ${args.ref ? `window.__panvoRefs && window.__panvoRefs[${JSON.stringify(args.ref)}]` : `document.querySelector(${JSON.stringify(args.selector)})`};
            if (el && el.focus) el.focus();
          })()`, false);
        }
        if (args.clear) {
          await dispatchKey(wc, 'a', [process.platform === 'darwin' ? 'Meta' : 'Control']);
          await dispatchKey(wc, 'Backspace', []);
        }
        const dbg = await ensureDebugger(wc);
        if (text) {
          await dbg.sendCommand('Input.insertText', { text });
        }
        if (args.submit) {
          await dispatchKey(wc, 'Enter', []);
        }
        return {
          content: [{
            type: 'text',
            text: JSON.stringify({ typed: true, length: text.length, submitted: !!args.submit }),
          }],
        };
      }

      case 'browser_press_key': {
        const { wc } = getAiWin(args.winId);
        if (!args.key) throw new Error('key is required.');
        await dispatchKey(wc, String(args.key), args.modifiers || []);
        return { content: [{ type: 'text', text: JSON.stringify({ pressed: args.key, modifiers: args.modifiers || [] }) }] };
      }

      case 'browser_scroll': {
        const { wc } = getAiWin(args.winId);
        if (args.ref || args.selector) {
          const info = await resolveElementCenter(wc, args.ref, args.selector);
          await highlightRectBriefly(wc, info.rect);
          return { content: [{ type: 'text', text: JSON.stringify({ scrolledTo: info }) }] };
        }
        const dir = args.direction || 'down';
        const amt = Math.min(5000, Math.max(50, Number(args.amount) || 600));
        if (dir === 'top') {
          await cdpEval(wc, 'window.scrollTo({ top: 0, behavior: "instant" }); window.scrollY;', false);
        } else if (dir === 'bottom') {
          await cdpEval(wc, 'window.scrollTo({ top: document.documentElement.scrollHeight, behavior: "instant" }); window.scrollY;', false);
        } else {
          const dbg = await ensureDebugger(wc);
          const vp = await cdpEval(wc, '({ w: window.innerWidth || 800, h: window.innerHeight || 600 })', false).catch(() => ({ w: 800, h: 600 }));
          const dx = dir === 'right' ? amt : dir === 'left' ? -amt : 0;
          const dy = dir === 'down' ? amt : dir === 'up' ? -amt : 0;
          await dbg.sendCommand('Input.dispatchMouseEvent', {
            type: 'mouseWheel',
            x: Math.max(10, Math.round((vp?.w || 800) / 2)),
            y: Math.max(10, Math.round((vp?.h || 600) / 2)),
            deltaX: dx,
            deltaY: dy,
          });
        }
        await sleep(100);
        const pos = await cdpEval(wc, '({ x: Math.round(window.scrollX), y: Math.round(window.scrollY) })', false);
        return { content: [{ type: 'text', text: JSON.stringify({ scrolled: true, direction: dir, position: pos }) }] };
      }

      case 'browser_wait': {
        const { wc } = getAiWin(args.winId);
        if (args.ms === undefined && !args.selector && !args.text) {
          throw new Error('browser_wait requires at least one of ms, selector, or text.');
        }
        if (args.ms !== undefined && !args.selector && !args.text) {
          const msNum = Number(args.ms);
          if (!Number.isFinite(msNum) || msNum < 0) throw new Error('Invalid ms parameter.');
          const dur = Math.min(30000, Math.max(100, msNum));
          await sleep(dur);
          return { content: [{ type: 'text', text: JSON.stringify({ waitedMs: dur }) }] };
        }
        const timeoutMs = Math.min(30000, Math.max(500, Number(args.timeoutMs) || 10000));
        const deadline = Date.now() + timeoutMs;
        while (Date.now() < deadline) {
          const { wc: curWc } = getAiWin(args.winId);
          let matched = false;
          try {
            matched = await cdpEval(curWc, `(() => {
              const sel = ${JSON.stringify(args.selector || '')};
              const txt = ${JSON.stringify(args.text || '')};
              if (sel && !document.querySelector(sel)) return false;
              if (txt) {
                const b = document.body;
                if (!b || !(b.textContent || '').includes(txt)) return false;
                if (!(b.innerText || '').includes(txt)) return false;
              }
              return true;
            })()`, false);
          } catch (err) {
            const msg = String(err?.message || err || '');
            if (/SyntaxError|not a valid selector/i.test(msg)) throw err;
          }
          if (matched) return { content: [{ type: 'text', text: JSON.stringify({ matched: true, selector: args.selector || null, text: args.text || null }) }] };
          await sleep(250);
        }
        throw new Error(`Wait timed out after ${timeoutMs}ms.`);
      }

      case 'browser_screenshot': {
        const { wc } = getAiWin(args.winId);
        const dbg = await ensureDebugger(wc);
        const format = args.format === 'png' ? 'png' : 'jpeg';
        const quality = Math.min(100, Math.max(10, Number(args.quality) || 80));
        const params = { format, ...(format === 'jpeg' ? { quality } : {}) };
        if (args.fullPage) params.captureBeyondViewport = true;
        const shot = await dbg.sendCommand('Page.captureScreenshot', params);
        if (wc.isDestroyed()) throw new Error('Window closed during screenshot.');
        return {
          content: [
            { type: 'image', data: shot.data, mimeType: format === 'png' ? 'image/png' : 'image/jpeg' },
            { type: 'text', text: JSON.stringify({ winId: Number(args.winId), url: wc.getURL(), title: wc.getTitle(), format }) },
          ],
        };
      }

      case 'browser_get_console_logs': {
        const { id, wc } = getAiWin(args.winId);
        attachConsoleHook(id, wc);
        let logs = consoleLogs.get(id) || [];
        if (args.level && args.level !== 'all') {
          logs = logs.filter(l => l.level === args.level);
        }
        const limit = Math.min(200, Math.max(1, Number(args.limit) || 50));
        const result = logs.slice(-limit);
        if (args.clear) consoleLogs.set(id, []);
        return { content: [{ type: 'text', text: JSON.stringify({ count: result.length, logs: result }, null, 2) }] };
      }

      case 'browser_eval': {
        if (!getConfig().allowEval) {
          throw new Error('browser_eval is disabled by default for security. Enable "Allow page script execution (browser_eval)" in Panvo Settings -> AI Collab to opt in.');
        }
        const { wc } = getAiWin(args.winId);
        if (!args.expression) throw new Error('expression is required.');
        const val = await cdpEval(wc, String(args.expression), true);
        return { content: [{ type: 'text', text: JSON.stringify({ result: val }, null, 2) }] };
      }

      case 'browser_request_human_takeover': {
        const { id, t, wc } = getAiWin(args.winId, { allowDuringTakeover: true });
        t.humanTakeover = true;
        detachDebugger(wc);
        const reason = String(args.reason || '需要人工协助完成当前操作').trim();
        const timeoutSec = Math.min(600, Math.max(15, Number(args.timeoutSec) || 300));
        const takeoverId = 'tk_' + (takeoverSeq++);
        const result = await new Promise(resolve => {
          const timer = setTimeout(() => {
            pendingTakeovers.delete(takeoverId);
            const cur = wins.get(id);
            if (cur && cur.aiPip) cur.humanTakeover = false;
            closeTakeoverNotification(takeoverId);
            emitToRenderer({ type: 'takeover-resolved', id: takeoverId, winId: id, status: 'timeout' });
            sendState();
            resolve({ status: 'timeout', note: `User did not respond within ${timeoutSec}s.` });
          }, timeoutSec * 1000);
          pendingTakeovers.set(takeoverId, { id: takeoverId, winId: id, reason, createdAt: Date.now(), resolve, timer });
          emitToRenderer({
            type: 'takeover-requested',
            id: takeoverId,
            winId: id,
            reason,
            url: t.url || '',
            title: t.title || 'AI 窗口',
            timeoutSec,
          });
          const mainWin = getMainWin();
          if (Notification.isSupported()) {
            try {
              const n = new Notification({
                title: 'Panvo AI 协同请求人工接管',
                subtitle: t.title || 'AI 协同窗口',
                body: reason,
                ...(process.platform === 'darwin' ? {
                  actions: [
                    { type: 'button', text: '前往接管' },
                    { type: 'button', text: '已完成，交还 AI' },
                  ],
                  closeButtonText: '关闭',
                } : {}),
              });
              activeNotifications.add(n);
              takeoverNotifications.set(takeoverId, n);
              n.on('click', () => focusAiWindowFromOs(id));
              n.on('action', (_ev, index) => {
                if (index === 1) {
                  resolveTakeover(takeoverId, '用户通过系统通知完成接管并交还控制权');
                  emitToRenderer({ type: 'ai-window-mode', winId: id, mode: 'pip' });
                } else {
                  focusAiWindowFromOs(id);
                }
              });
              n.on('close', () => {
                activeNotifications.delete(n);
                if (takeoverNotifications.get(takeoverId) === n) takeoverNotifications.delete(takeoverId);
              });
              n.show();
              if (mainWin && !mainWin.isDestroyed() && !mainWin.isFocused()) app?.dock?.bounce?.('informational');
            } catch {}
          }
          sendState();
        });
        return {
          content: [{
            type: 'text',
            text: JSON.stringify({
              ...result,
              winId: id,
              url: wc.isDestroyed() ? '' : wc.getURL(),
              title: wc.isDestroyed() ? '' : wc.getTitle(),
            }, null, 2),
          }],
        };
      }

      default:
        throw new Error(`Unknown tool: ${name}`);
    }
  }

  function resolveTakeover(takeoverId, note = 'User completed manual action.') {
    const item = pendingTakeovers.get(takeoverId);
    if (!item) return { ok: false, error: 'Takeover request not found or already resolved.' };
    clearTimeout(item.timer);
    pendingTakeovers.delete(takeoverId);
    const t = wins.get(item.winId);
    if (t) { t.humanTakeover = false; touchAiWin(t); }
    closeTakeoverNotification(takeoverId);
    emitToRenderer({ type: 'takeover-resolved', id: takeoverId, winId: item.winId, status: 'completed' });
    item.resolve({ status: 'completed', note });
    return { ok: true };
  }

  async function handleJsonRpc(msg) {
    if (!msg || typeof msg !== 'object' || msg.jsonrpc !== '2.0') {
      return { jsonrpc: '2.0', id: msg?.id ?? null, error: { code: -32600, message: 'Invalid Request' } };
    }
    const { id, method, params } = msg;
    const isNotification = id === undefined || id === null;
    try {
      if (method === 'notifications/initialized' || method === 'notifications/cancelled') {
        return null;
      }
      if (method === 'initialize') {
        const reqVer = params?.protocolVersion;
        const protocolVersion = SUPPORTED_PROTOCOLS.includes(reqVer) ? reqVer : SUPPORTED_PROTOCOLS[0];
        return {
          jsonrpc: '2.0',
          id,
          result: {
            protocolVersion,
            capabilities: { tools: { listChanged: false } },
            serverInfo: { name: 'panvo-mcp', version: app.getVersion ? app.getVersion() : '0.9.0' },
          },
        };
      }
      if (method === 'ping') {
        return { jsonrpc: '2.0', id, result: {} };
      }
      if (method === 'tools/list') {
        return { jsonrpc: '2.0', id, result: { tools: TOOL_DEFINITIONS } };
      }
      if (method === 'tools/call') {
        const toolName = params?.name;
        const toolArgs = params?.arguments || {};
        try {
          const toolResult = await handleToolCall(toolName, toolArgs);
          return { jsonrpc: '2.0', id, result: toolResult };
        } catch (toolErr) {
          return {
            jsonrpc: '2.0',
            id,
            result: {
              isError: true,
              content: [{ type: 'text', text: String(toolErr?.message || toolErr) }],
            },
          };
        }
      }
      if (isNotification) return null;
      return { jsonrpc: '2.0', id, error: { code: -32601, message: `Method not found: ${method}` } };
    } catch (err) {
      if (isNotification) return null;
      return { jsonrpc: '2.0', id, error: { code: -32603, message: String(err?.message || err) } };
    }
  }

  function readBody(req, maxBytes = 4 * 1024 * 1024) {
    return new Promise((resolve, reject) => {
      const chunks = [];
      let total = 0;
      let tooLarge = false;
      req.on('data', chunk => {
        if (tooLarge) return;
        total += chunk.length;
        if (total > maxBytes) {
          tooLarge = true;
          const err = new Error('Request body too large');
          err.statusCode = 413;
          reject(err);
          req.resume();
          return;
        }
        chunks.push(chunk);
      });
      req.on('end', () => {
        if (!tooLarge) resolve(Buffer.concat(chunks).toString('utf8'));
      });
      req.on('error', err => {
        if (!tooLarge) reject(err);
      });
    });
  }

  function setCorsHeaders(req, res) {
    const origin = req.headers.origin;
    if (origin && isLocalOrigin(origin)) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-Panvo-Token, X-Cayo-Token, Mcp-Session-Id');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, DELETE, OPTIONS');
    }
  }

  function checkAuth(req) {
    const cfg = getConfig();
    const auth = String(req.headers.authorization || '');
    const headerToken = auth.startsWith('Bearer ') ? auth.slice(7).trim() : String(req.headers['x-panvo-token'] || req.headers['x-cayo-token'] || '').trim();
    if (!headerToken || !cfg.token) return false;
    const a = Buffer.from(headerToken);
    const b = Buffer.from(cfg.token);
    if (a.length !== b.length) return false;
    return crypto.timingSafeEqual(a, b);
  }

  async function start() {
    const cfg = getConfig();
    if (!cfg.enabled) {
      await stop();
      return getStatus();
    }
    if (server && runningPort === cfg.port) {
      return getStatus();
    }
    await stop();
    lastError = '';
    return new Promise(resolve => {
      const srv = http.createServer(async (req, res) => {
        setCorsHeaders(req, res);
        if (!isLocalHostHeader(req.headers.host)) {
          res.writeHead(403, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'Forbidden host' }));
          return;
        }
        if (req.headers.origin && !isLocalOrigin(req.headers.origin)) {
          res.writeHead(403, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'Forbidden origin' }));
          return;
        }
        const urlPath = (req.url || '').split('?')[0];
        if (req.method === 'OPTIONS') {
          res.writeHead(204);
          res.end();
          return;
        }
        if (req.method === 'GET' && urlPath === '/health') {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({
            ok: true,
            service: 'panvo-mcp',
            port: runningPort,
            aiWindowCount: listAiWindows().length,
          }));
          return;
        }
        if (urlPath !== '/mcp') {
          res.writeHead(404, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'Not Found' }));
          return;
        }
        if (!checkAuth(req)) {
          res.writeHead(401, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'Unauthorized: invalid or missing Bearer token' }));
          return;
        }
        if (req.method === 'DELETE') {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ ok: true }));
          return;
        }
        if (req.method !== 'POST') {
          res.writeHead(405, { 'Content-Type': 'application/json', Allow: 'POST, DELETE, OPTIONS' });
          res.end(JSON.stringify({ error: 'Method Not Allowed' }));
          return;
        }
        try {
          const raw = await readBody(req);
          const payload = JSON.parse(raw || '{}');
          if (Array.isArray(payload)) {
            const responses = [];
            for (const msg of payload) {
              const r = await handleJsonRpc(msg);
              if (r) responses.push(r);
            }
            if (!responses.length) {
              res.writeHead(202);
              res.end();
              return;
            }
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify(responses));
          } else {
            const response = await handleJsonRpc(payload);
            if (!response) {
              res.writeHead(202);
              res.end();
              return;
            }
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify(response));
          }
        } catch (err) {
          const status = err?.statusCode === 413 ? 413 : 400;
          res.writeHead(status, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: status === 413 ? -32600 : -32700, message: String(err?.message || 'Parse error') } }));
        }
      });

      srv.on('error', err => {
        lastError = err?.code === 'EADDRINUSE' ? `端口 ${cfg.port} 已被占用，请在设置中更换端口` : String(err?.message || err);
        server = null;
        runningPort = null;
        console.error('[mcp] server error:', lastError);
        resolve(getStatus());
      });

      srv.listen(cfg.port, LOCAL_HOST, () => {
        server = srv;
        runningPort = cfg.port;
        lastError = '';
        console.log(`[mcp] Panvo local MCP server listening on http://${LOCAL_HOST}:${cfg.port}/mcp`);
        resolve(getStatus());
      });
    });
  }

  function validateAiUrl(raw) {
    return _validateAiUrl(raw, normalizeInput);
  }

  function onWindowClosed(winId) {
    const id = Number(winId);
    consoleLogs.delete(id);
    const waiters = loadWaiters.get(id);
    if (waiters) {
      loadWaiters.delete(id);
      for (const fn of waiters) { try { fn(); } catch {} }
    }
    for (const [tid, item] of pendingTakeovers.entries()) {
      if (item.winId !== id) continue;
      clearTimeout(item.timer);
      pendingTakeovers.delete(tid);
      closeTakeoverNotification(tid);
      item.resolve({ status: 'window_closed', note: 'AI window was closed.' });
      emitToRenderer({ type: 'takeover-resolved', id: tid, winId: id, status: 'window_closed' });
    }
  }

  function stop() {
    return new Promise(resolve => {
      for (const [tid, item] of pendingTakeovers.entries()) {
        clearTimeout(item.timer);
        pendingTakeovers.delete(tid);
        const cur = wins.get(item.winId);
        if (cur) cur.humanTakeover = false;
        closeTakeoverNotification(tid);
        item.resolve({ status: 'server_stopped', note: 'MCP server stopped.' });
        emitToRenderer({ type: 'takeover-resolved', id: tid, winId: item.winId, status: 'server_stopped' });
      }
      if (!server) {
        runningPort = null;
        return resolve();
      }
      const srv = server;
      server = null;
      runningPort = null;
      try {
        srv.close(() => resolve());
        if (typeof srv.closeIdleConnections === 'function') srv.closeIdleConnections();
        if (typeof srv.closeAllConnections === 'function') setImmediate(() => srv.closeAllConnections());
      } catch { resolve(); }
    });
  }

  let idleSweepTimer = null;
  function runIdleSweep() {
    const idleMin = Number(getConfig().idleCloseMin) || 0;
    if (idleMin <= 0) return;
    const idleMs = idleMin * 60 * 1000;
    const now = Date.now();
    const toClose = [];
    for (const [id, t] of wins.entries()) {
      if (!t || !t.aiManaged || t._closed) continue;
      if (!t.aiPip || isPrivacyLocked(id, t)) continue;
      const lastAt = t._aiLastActiveAt || t.lastActiveAt || 0;
      if (lastAt && (now - lastAt) >= idleMs) toClose.push(id);
    }
    for (const id of toClose) {
      try { closeWin(id); } catch {}
      emitToRenderer({ type: 'ai-window-closed', winId: id, reason: 'idle' });
    }
    if (toClose.length) sendState();
  }
  function ensureIdleSweep() {
    if (idleSweepTimer) return;
    idleSweepTimer = setInterval(runIdleSweep, 30000);
    if (idleSweepTimer.unref) idleSweepTimer.unref();
  }
  function stopIdleSweep() {
    if (idleSweepTimer) { clearInterval(idleSweepTimer); idleSweepTimer = null; }
  }

  const _origStart = start;
  const _origStop = stop;

  async function updateConfig(patch = {}) {
    const cfg = getConfig();
    const prevEnabled = !!cfg.enabled;
    const prevPort = cfg.port;
    if (typeof patch.enabled === 'boolean') cfg.enabled = patch.enabled;
    if (patch.port !== undefined) {
      const p = Number(patch.port);
      if (Number.isInteger(p) && p >= 1024 && p <= 65535) cfg.port = p;
    }
    if (patch.idleCloseMin !== undefined) {
      const m = Number(patch.idleCloseMin);
      if (Number.isFinite(m) && m >= 0 && m <= 1440) cfg.idleCloseMin = Math.round(m);
    }
    if (typeof patch.allowEval === 'boolean') {
      cfg.allowEval = patch.allowEval;
    }
    saveStore();
    if (cfg.enabled !== prevEnabled || cfg.port !== prevPort || (cfg.enabled && !server)) {
      if (cfg.enabled) { await start(); ensureIdleSweep(); } else { stopIdleSweep(); await stop(); }
    } else if (cfg.enabled) {
      ensureIdleSweep();
    }
    return getStatus();
  }

  function regenerateToken() {
    const cfg = getConfig();
    cfg.token = generateToken();
    saveStore();
    return getStatus();
  }

  async function clearAiContainerData() {
    const ses = session.fromPartition(AI_PARTITION);
    await ses.clearStorageData();
    await ses.clearCache();
    return { ok: true };
  }

  function getStatus() {
    const cfg = getConfig();
    const activePort = runningPort || cfg.port;
    return {
      enabled: !!cfg.enabled,
      running: !!server,
      port: activePort,
      configuredPort: cfg.port,
      idleCloseMin: cfg.idleCloseMin,
      allowEval: !!cfg.allowEval,
      token: cfg.token,
      endpoint: `http://${LOCAL_HOST}:${activePort}/mcp`,
      bridgePath: path.join(__dirname, 'panvo-mcp-bridge.js'),
      nodePath: process.execPath,
      lastError,
      aiWindows: listAiWindows(),
      pendingTakeovers: [...pendingTakeovers.values()].map(x => ({ id: x.id, winId: x.winId, reason: x.reason, createdAt: x.createdAt })),
    };
  }

  return {
    AI_PARTITION,
    start: async () => { const r = await _origStart(); if (server) ensureIdleSweep(); return r; },
    stop: async () => { stopIdleSweep(); return _origStop(); },
    getStatus,
    updateConfig,
    regenerateToken,
    clearAiContainerData,
    resolveTakeover,
    setAiWindowMode,
    listAiWindows,
    onWindowClosed,
    handleJsonRpc,
    checkAuth,
  };
}

module.exports = { createMcpManager, AI_PARTITION, DEFAULT_PORT };

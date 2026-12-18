// Panvo — 内置本地 MCP Server + 多 AI 隔离容器自动化引擎（零第三方依赖）
// 1. 仅监听 127.0.0.1，支持主 Token 与多 AI 分级 Token 鉴权，拒绝非本地 Origin
// 2. 多 AI 独立持久化容器（默认 persist:cayo_ai_agent，多 AI 按 persist:ai_<slug> 隔离）与窗口归属锁
// 3. 无障碍树 + 稳定 ref 快照与 diff、异步任务队列、粘贴工具、网络日志/拦截、操作录制回放、
//    临时 eval 权限申请、危险操作二次确认、页面变化订阅 (SSE/轮询)、AI 下载管理、实时 HUD 字幕

const http = require('http');
const crypto = require('crypto');
const path = require('path');
const fs = require('fs');
const os = require('os');
const { execFileSync } = require('child_process');
const { validateAiUrl: _validateAiUrl } = require('./utils');
const { app, session, Notification, nativeImage } = require('electron');
const { TOOL_DEFINITIONS, TOOL_SCOPES, WRITE_TOOLS, ALL_SCOPES, formatHudAction } = require('./mcp-tools');
const { captureAxSnapshot, diffSnapshots, resolveRefPoint, focusRefNode, isDangerousAction } = require('./mcp-ax');
const { buildRecorderInjectScript, buildMutationObserverScript, substituteVars } = require('./mcp-recorder');

const AI_PARTITION = 'persist:cayo_ai_agent';
const LOCAL_HOST = '127.0.0.1';
const DEFAULT_PORT = 19527;
const SUPPORTED_PROTOCOLS = ['2025-03-26', '2025-06-18', '2024-11-05'];
const CLIENT_COLORS = ['#06b6d4', '#8b5cf6', '#10b981', '#f59e0b', '#ec4899', '#3b82f6'];
const MCP_BUILD_REV = 'mcp.4';
const MCP_FALLBACK_GIT_HASH = 'fbd48d9';
const SAVED_WINDOW_TTL_MS = 24 * 60 * 60 * 1000;
const DEFAULT_RESTORE_LIMIT = 3;

let _cachedGitHash = null;
function getMcpGitHash() {
  if (_cachedGitHash !== null) return _cachedGitHash;
  const candidates = [path.resolve(__dirname, '../..'), path.resolve(__dirname, '../../../../../..')];
  for (const cwd of candidates) {
    try {
      const h = execFileSync('git', ['rev-parse', '--short', 'HEAD'], {
        cwd,
        encoding: 'utf8',
        timeout: 1500,
        stdio: ['ignore', 'pipe', 'ignore'],
      }).trim();
      if (h) { _cachedGitHash = h; return _cachedGitHash; }
    } catch {}
  }
  _cachedGitHash = MCP_FALLBACK_GIT_HASH;
  return _cachedGitHash;
}

function resolveMcpServerVersion(appRef) {
  const baseVer = (appRef && typeof appRef.getVersion === 'function' ? appRef.getVersion() : '1.0.1') || '1.0.1';
  const gitHash = getMcpGitHash();
  return `${baseVer}+${MCP_BUILD_REV}${gitHash ? '.' + gitHash : ''}`;
}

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

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

function generateToken(prefix = 'panvo_') {
  return prefix + crypto.randomBytes(24).toString('hex');
}

function slugifyClient(name) {
  const raw = String(name || 'agent').trim().toLowerCase();
  const s = raw.replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 24);
  return s || ('ai_' + crypto.randomBytes(3).toString('hex'));
}

function timingSafeMatch(aStr, bStr) {
  if (!aStr || !bStr) return false;
  const a = Buffer.from(String(aStr));
  const b = Buffer.from(String(bStr));
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

function wildcardToRegExp(pattern) {
  const escaped = String(pattern || '*').replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*');
  return new RegExp('^' + escaped + '$', 'i');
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
    app: appDep,
    wins,
    getMainWin,
    getStore,
    saveStore,
    createWin,
    closeWin,
    normalizeInput,
    sendState,
  } = deps;
  const appRef = appDep || app;

  let server = null;
  let runningPort = null;
  let lastError = '';

  const consoleLogs = new Map();      // winId -> [{ level, message, sourceId, line, timestamp }]
  const networkLogs = new Map();      // winId -> [{ requestId, method, url, type, status, ... }]
  const interceptRules = new Map();   // winId -> [{ id, urlPattern, regex, block, mock }]
  const lastSnapshots = new Map();    // winId -> snapshot
  const activeRecordings = new Map(); // winId -> { name, startedAt, steps, timer }
  const subscriptions = new Map();    // subId -> { id, winId, clientId, events: Set, queue: [], waiters: [], domTimer }
  const sseClients = new Set();       // { res, clientId, heartbeat }
  const aiDownloads = [];             // ring buffer max 100
  const auditLogs = [];               // ring buffer max 500
  const tempEvalGrants = new Map();   // `${clientId}:${winId}` -> { mode, remaining, expiresAt }

  const tasks = new Map();            // taskId -> { id, kind, status, clientId, clientName, winId, createdAt, updatedAt, result, error, waiters, onCancel }
  const pendingTakeovers = new Map(); // takeoverId -> { id, taskId, winId, reason, createdAt, resolve, timer }
  const pendingApprovals = new Map(); // approvalId -> { id, taskId, kind: 'eval'|'dangerous', winId, clientId, clientName, reason, label, createdAt, resolve, timer }

  const consoleHooked = new WeakSet();
  const loginAlertCooldown = new Map();
  const activeNotifications = new Set();
  const takeoverNotifications = new Map();
  const loadWaiters = new Map();

  let takeoverSeq = 1;
  let approvalSeq = 1;
  let taskSeq = 1;
  let subSeq = 1;
  let auditSeq = 1;
  let ruleSeq = 1;

  function closeTakeoverNotification(id) {
    const n = takeoverNotifications.get(id);
    if (n) {
      takeoverNotifications.delete(id);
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

  function defaultAiDownloadBaseDir() {
    try {
      const dl = appRef?.getPath?.('downloads');
      if (dl) return path.join(dl, 'Panvo-AI');
    } catch {}
    return path.join(os.tmpdir(), 'Panvo-AI');
  }

  function getConfig() {
    const store = getStore();
    if (!store.settings) store.settings = {};
    if (!store.settings.mcp || typeof store.settings.mcp !== 'object') {
      store.settings.mcp = {
        enabled: true,
        port: DEFAULT_PORT,
        token: generateToken(),
        idleCloseMin: 10,
        allowEval: false,
        confirmDangerousActions: true,
        aiDownloadDir: '',
        clients: [],
        savedAiWindows: [],
        recordings: {},
      };
      saveStore();
    }
    const cfg = store.settings.mcp;
    if (!cfg.token) { cfg.token = generateToken(); saveStore(); }
    if (cfg.idleCloseMin === undefined) { cfg.idleCloseMin = 10; saveStore(); }
    if (typeof cfg.allowEval !== 'boolean') { cfg.allowEval = false; saveStore(); }
    if (typeof cfg.confirmDangerousActions !== 'boolean') { cfg.confirmDangerousActions = true; }
    if (!Array.isArray(cfg.clients)) cfg.clients = [];
    if (!Array.isArray(cfg.savedAiWindows)) cfg.savedAiWindows = [];
    if (!cfg.recordings || typeof cfg.recordings !== 'object') cfg.recordings = {};
    if (typeof cfg.aiDownloadDir !== 'string') cfg.aiDownloadDir = '';
    const port = Math.min(65535, Math.max(1024, Number(cfg.port) || DEFAULT_PORT));
    cfg.port = port;
    cfg.idleCloseMin = Math.max(0, Math.min(1440, Number(cfg.idleCloseMin) || 0));
    return cfg;
  }

  function defaultClientContext() {
    const cfg = getConfig();
    return {
      clientId: 'default',
      name: 'Default AI',
      slug: 'default',
      partition: AI_PARTITION,
      scopes: cfg.allowEval ? [...ALL_SCOPES] : ['read', 'interact', 'network', 'downloads', 'admin'],
      isLegacy: true,
      color: CLIENT_COLORS[0],
    };
  }

  function extractTokenFromReq(req) {
    const auth = String(req?.headers?.authorization || '');
    return auth.startsWith('Bearer ')
      ? auth.slice(7).trim()
      : String(req?.headers?.['x-panvo-token'] || req?.headers?.['x-cayo-token'] || '').trim();
  }

  const mcpSessions = new Map(); // sessionId -> { clientCtx, createdAt }

  function pickColorForSlug(slug) {
    let h = 0;
    const s = String(slug || '');
    for (let i = 0; i < s.length; i++) h = ((h << 5) - h + s.charCodeAt(i)) | 0;
    return CLIENT_COLORS[Math.abs(h) % CLIENT_COLORS.length];
  }

  function deriveIsolatedClient(baseClient, rawLabel, instanceTag = '') {
    const cleanLabel = String(rawLabel || '').trim().slice(0, 40);
    if (cleanLabel) {
      const slug = slugifyClient(cleanLabel);
      return {
        clientId: 'iso_' + slug,
        name: cleanLabel,
        slug,
        partition: 'persist:ai_' + slug,
        scopes: (baseClient.scopes || []).filter(s => s !== 'admin'),
        isLegacy: false,
        isMasterDerived: true,
        color: pickColorForSlug(slug),
      };
    }
    const slug = slugifyClient('ai_' + (instanceTag || 'sess').slice(-6));
    const suffix = instanceTag ? ('_' + String(instanceTag).replace(/[^a-zA-Z0-9]/g, '').slice(-8)) : '';
    const displayName = 'AI #' + (instanceTag || 'sess').slice(-4);
    return {
      clientId: 'iso_' + slug + suffix,
      name: displayName,
      slug,
      partition: 'persist:ai_' + slug,
      scopes: (baseClient.scopes || []).filter(s => s !== 'admin'),
      isLegacy: false,
      isMasterDerived: true,
      color: pickColorForSlug(slug + suffix),
    };
  }

  function bindMcpSession(baseClient, req, initClientName = '') {
    const existingSid = String(req?.headers?.['mcp-session-id'] || '').trim();
    if (existingSid && mcpSessions.has(existingSid)) {
      return { sessionId: existingSid, clientCtx: mcpSessions.get(existingSid).clientCtx };
    }
    const sid = existingSid || crypto.randomUUID();
    const hdrClient = String(req?.headers?.['x-panvo-client'] || req?.headers?.['x-mcp-client'] || '').trim();
    const bridgeId = String(req?.headers?.['x-panvo-bridge-id'] || '').trim();
    let bound = baseClient;
    if (baseClient.isLegacy) {
      const label = hdrClient || String(initClientName || '').trim();
      const tag = label ? '' : (bridgeId || sid.slice(0, 8));
      bound = deriveIsolatedClient(baseClient, label, tag);
    }
    mcpSessions.set(sid, { clientCtx: bound, createdAt: Date.now() });
    if (mcpSessions.size > 200) {
      const oldest = mcpSessions.keys().next().value;
      if (oldest) mcpSessions.delete(oldest);
    }
    return { sessionId: sid, clientCtx: bound };
  }

  function authenticateRequest(req) {
    const cfg = getConfig();
    const token = extractTokenFromReq(req);
    if (!token) return null;
    let base = null;
    if (timingSafeMatch(token, cfg.token)) {
      base = defaultClientContext();
    } else {
      for (const c of (cfg.clients || [])) {
        if (!c || c.enabled === false || !c.token) continue;
        if (timingSafeMatch(token, c.token)) {
          base = {
            clientId: c.id,
            name: c.name || c.slug || 'AI',
            slug: c.slug || slugifyClient(c.name),
            partition: 'persist:ai_' + (c.slug || slugifyClient(c.name)),
            scopes: Array.isArray(c.scopes) && c.scopes.length ? c.scopes : ['read', 'interact'],
            isLegacy: false,
            color: c.color || CLIENT_COLORS[1],
          };
          break;
        }
      }
    }
    if (!base) return null;
    const sid = String(req?.headers?.['mcp-session-id'] || '').trim();
    if (sid && mcpSessions.has(sid)) {
      const sess = mcpSessions.get(sid).clientCtx;
      if (base.isLegacy || sess.clientId === base.clientId) return sess;
    }
    if (base.isLegacy) {
      const hdrClient = String(req?.headers?.['x-panvo-client'] || req?.headers?.['x-mcp-client'] || '').trim();
      const bridgeId = String(req?.headers?.['x-panvo-bridge-id'] || '').trim();
      if (hdrClient || bridgeId) {
        return deriveIsolatedClient(base, hdrClient, hdrClient ? '' : bridgeId);
      }
    }
    return base;
  }

  function checkAuth(req) {
    return !!authenticateRequest(req);
  }

  function hasScope(client, scope) {
    if (!scope) return true;
    const scopes = client?.scopes || [];
    return scopes.includes('admin') || scopes.includes(scope);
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

  function pushAuditLog(entry) {
    auditLogs.push({ id: 'aud_' + (auditSeq++), ts: Date.now(), ...entry });
    if (auditLogs.length > 500) auditLogs.splice(0, auditLogs.length - 500);
  }

  // --- Async Task Queue ---
  function createTask(kind, meta = {}) {
    const id = 'task_' + (taskSeq++);
    const task = {
      id,
      kind,
      status: meta.status || 'pending',
      clientId: meta.clientId || 'default',
      clientName: meta.clientName || 'Default AI',
      winId: meta.winId ?? null,
      summary: meta.summary || kind,
      createdAt: Date.now(),
      updatedAt: Date.now(),
      result: null,
      error: null,
      waiters: [],
      onCancel: meta.onCancel || null,
    };
    tasks.set(id, task);
    if (tasks.size > 200) {
      for (const [k, v] of tasks.entries()) {
        if (!['pending', 'running'].includes(v.status)) { tasks.delete(k); break; }
      }
    }
    return task;
  }

  function serializeTask(t) {
    if (!t) return null;
    return {
      taskId: t.id,
      kind: t.kind,
      status: t.status,
      winId: t.winId,
      clientName: t.clientName,
      summary: t.summary,
      createdAt: t.createdAt,
      updatedAt: t.updatedAt,
      result: t.result,
      error: t.error,
    };
  }

  function finishTask(taskId, status, result = null, error = null) {
    const t = tasks.get(taskId);
    if (!t || !['pending', 'running'].includes(t.status)) return;
    t.status = status;
    t.updatedAt = Date.now();
    t.result = result;
    t.error = error;
    const ws = t.waiters.splice(0, t.waiters.length);
    for (const fn of ws) { try { fn(t); } catch {} }
  }

  function waitTaskChange(task, waitMs = 0) {
    if (!task || !['pending', 'running'].includes(task.status) || !waitMs) {
      return Promise.resolve(task);
    }
    const ms = Math.min(15000, Math.max(50, Number(waitMs) || 0));
    return new Promise(resolve => {
      const timer = setTimeout(() => {
        const idx = task.waiters.indexOf(onDone);
        if (idx >= 0) task.waiters.splice(idx, 1);
        resolve(task);
      }, ms);
      const onDone = (t) => { clearTimeout(timer); resolve(t); };
      task.waiters.push(onDone);
    });
  }

  // --- Page Change Subscriptions & SSE ---
  function publishPageEvent(winId, eventType, data = {}) {
    const ev = {
      type: eventType,
      winId: Number(winId),
      alias: wins.get(Number(winId))?.aiAlias || null,
      ts: Date.now(),
      ...data,
    };
    for (const sub of subscriptions.values()) {
      if (sub.winId !== Number(winId) || (!sub.events.has('*') && !sub.events.has(eventType))) continue;
      sub.queue.push(ev);
      if (sub.queue.length > 200) sub.queue.shift();
      const ws = sub.waiters.splice(0, sub.waiters.length);
      for (const fn of ws) { try { fn(); } catch {} }
    }
    if (sseClients.size > 0) {
      const payload = `event: page-change\ndata: ${JSON.stringify(ev)}\n\n`;
      for (const client of sseClients) {
        try { client.res.write(payload); } catch { sseClients.delete(client); }
      }
    }
  }

  function persistSavedAiWindows() {
    const cfg = getConfig();
    const now = Date.now();
    const existing = Array.isArray(cfg.savedAiWindows) ? cfg.savedAiWindows.slice() : [];
    const byKey = new Map();
    for (const item of existing) {
      if (!item || (!item.alias && (!item.url || item.url === 'about:blank'))) continue;
      if (item.savedAt && (now - item.savedAt > SAVED_WINDOW_TTL_MS)) continue;
      const k = item.alias ? ('alias:' + String(item.alias).toLowerCase()) : ('url:' + (item.partition || AI_PARTITION) + '|' + item.url);
      byKey.set(k, item);
    }
    for (const [, t] of wins.entries()) {
      if (!t || !t.aiManaged || t._closed) continue;
      const wc = t.view && t.view.webContents && !t.view.webContents.isDestroyed() ? t.view.webContents : null;
      const liveUrl = (wc && typeof wc.getURL === 'function' && wc.getURL()) || t.url || 'about:blank';
      const liveTitle = (wc && typeof wc.getTitle === 'function' && wc.getTitle()) || t.title || '';
      if (!t.aiAlias && (!liveUrl || liveUrl === 'about:blank')) continue;
      const rec = {
        alias: t.aiAlias || '',
        url: liveUrl,
        title: liveTitle,
        mode: t.aiPip ? 'pip' : 'normal',
        clientId: t.aiOwnerClientId || 'default',
        clientName: t.aiOwnerClientName || 'Default AI',
        partition: t.aiPartition || AI_PARTITION,
        savedAt: Date.now(),
      };
      const k = rec.alias ? ('alias:' + rec.alias.toLowerCase()) : ('url:' + rec.partition + '|' + rec.url);
      byKey.set(k, rec);
    }
    cfg.savedAiWindows = Array.from(byKey.values())
      .sort((a, b) => (b.savedAt || 0) - (a.savedAt || 0))
      .slice(0, 20);
    saveStore();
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

  function resolveWinId(winIdOrAlias) {
    if (winIdOrAlias === undefined || winIdOrAlias === null || winIdOrAlias === '') return null;
    const asNum = Number(winIdOrAlias);
    if (Number.isFinite(asNum) && wins.has(asNum)) return asNum;
    const key = String(winIdOrAlias).trim().toLowerCase();
    for (const [id, t] of wins.entries()) {
      if (t && t.aiManaged && t.aiAlias && String(t.aiAlias).trim().toLowerCase() === key) {
        return id;
      }
    }
    return Number.isFinite(asNum) ? asNum : null;
  }

  function getAiWin(winIdOrAlias, opts = {}) {
    const id = resolveWinId(winIdOrAlias);
    const t = id !== null ? wins.get(id) : null;
    if (!t) throw new Error(`Window "${winIdOrAlias}" not found.`);
    if (!t.aiManaged) throw new Error(`Window ${id} is a user window and cannot be accessed by AI (container isolation enforced).`);
    const wc = t.view?.webContents;
    if (!wc || wc.isDestroyed()) throw new Error(`Window ${id} WebContents is destroyed.`);
    if (!opts.allowDuringTakeover && isPrivacyLocked(id, t)) {
      throw new Error(`PRIVACY_LOCKED: Window #${id} is under human takeover. AI inspection, screenshot, eval, and input are blocked until the user returns control.`);
    }
    if (opts.requireWrite && opts.client) {
      const ownerId = t.aiOwnerClientId;
      if (ownerId && ownerId !== opts.client.clientId) {
        throw new Error(`WINDOW_OWNED_BY_OTHER: Window #${id}${t.aiAlias ? ` (${t.aiAlias})` : ''} is locked by "${t.aiOwnerClientName || ownerId}". Read-only access allowed until the owner or user releases it.`);
      }
    }
    touchAiWin(t);
    return { id, t, wc };
  }

  function setAiWindowMode(winId, mode, fromRenderer = false, bounds = null, client = null) {
    const { id, t, wc } = getAiWin(winId, { allowDuringTakeover: !!fromRenderer, requireWrite: !fromRenderer, client });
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
          emitToRenderer({ type: 'login-detected', winId: id, url: curUrl, title: pageTitle });
          if (Notification.isSupported()) {
            try {
              const lang = getStore()?.settings?.language || 'zh-CN';
              const n = new Notification({
                title: lang === 'en-US' ? 'Panvo AI Collab Detected Login Page' : (lang === 'zh-TW' ? 'Panvo AI 協同偵測到登入頁面' : 'Panvo AI 协同检测到登录页面'),
                subtitle: pageTitle || (lang === 'en-US' ? 'Manual sign-in required' : (lang === 'zh-TW' ? '需要人工輸入帳號密碼' : '需要人工输入账号密码')),
                body: lang === 'en-US' ? 'Login form detected. Click to take over with Privacy Lock enabled.' : (lang === 'zh-TW' ? '偵測到帳號/密碼登入框，點擊前往接管並自動開啟隱私鎖。' : '检测到账号/密码登录框，点击前往接管并自动开启隐私锁。'),
                ...(process.platform === 'darwin' ? {
                  actions: [{ type: 'button', text: lang === 'en-US' ? 'Take Over' : '前往接管' }],
                  closeButtonText: lang === 'en-US' ? 'Ignore' : '忽略',
                } : {}),
              });
              activeNotifications.add(n);
              n.on('click', () => { activeNotifications.delete(n); focusAiWindowFromOs(id); });
              n.on('action', () => { activeNotifications.delete(n); focusAiWindowFromOs(id); });
              n.on('close', () => activeNotifications.delete(n));
              n.show();
              const mw = getMainWin();
              if (mw && !mw.isDestroyed() && !mw.isFocused()) appRef?.dock?.bounce?.('informational');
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
    if (!networkLogs.has(id)) networkLogs.set(id, []);
    const levelNames = ['log', 'info', 'warning', 'error'];
    wc.on('console-message', (_e, level, message, line, sourceId) => {
      const list = consoleLogs.get(id) || [];
      const entry = {
        level: levelNames[level] || 'log',
        message: String(message || '').slice(0, 1000),
        sourceId: String(sourceId || ''),
        line: Number(line) || 0,
        timestamp: Date.now(),
      };
      list.push(entry);
      if (list.length > 200) list.splice(0, list.length - 200);
      consoleLogs.set(id, list);
      publishPageEvent(id, 'console', entry);
    });
    wc.on('did-start-navigation', (_e, _url, isInPlace, isMainFrame) => {
      if (isMainFrame && !isInPlace) {
        const t = wins.get(id);
        if (t) t._mcpRefVersion = (t._mcpRefVersion || 0) + 1;
      }
    });
    const reinjectHelpers = () => {
      if (wc.isDestroyed()) return;
      if (activeRecordings.has(id)) {
        wc.executeJavaScript(buildRecorderInjectScript(), true).catch(() => {});
      }
      const hasDomSub = [...subscriptions.values()].some(s => s.winId === id && (s.events.has('dom') || s.events.has('*')));
      if (hasDomSub) {
        wc.executeJavaScript(buildMutationObserverScript(), true).catch(() => {});
      }
    };
    const normRecUrl = (u) => {
      try {
        const p = new URL(String(u || ''));
        if (p.pathname.length > 1 && p.pathname.endsWith('/')) p.pathname = p.pathname.slice(0, -1);
        return p.href;
      } catch { return String(u || '').trim(); }
    };
    wc.on('did-navigate', (_e, url) => {
      publishPageEvent(id, 'url', { url });
      const rec = activeRecordings.get(id);
      if (rec && url && !url.startsWith('about:')) {
        const now = Date.now();
        const last = rec.steps[rec.steps.length - 1];
        const recentInteraction = last && (last.type === 'click' || last.type === 'key') && (now - (last.ts || 0) < 2500);
        const lastNav = [...rec.steps].reverse().find(s => s.type === 'navigate');
        if (!recentInteraction && (!lastNav || normRecUrl(lastNav.url) !== normRecUrl(url))) {
          rec.steps.push({ type: 'navigate', url, ts: now });
        }
      }
      persistSavedAiWindows();
    });
    wc.on('did-navigate-in-page', (_e, url, isMainFrame) => {
      if (isMainFrame) {
        scheduleLoginCheck(id, wc);
        publishPageEvent(id, 'url', { url, inPage: true });
      }
    });
    wc.on('page-title-updated', (_e, title) => {
      publishPageEvent(id, 'title', { title });
    });
    wc.on('dom-ready', () => {
      const t = wins.get(id);
      if (t && t.aiManaged) {
        const z = t.aiPip ? 0.36 : 1;
        t.zoom = z; t.effectiveZoom = z;
        try { if (Math.abs((wc.getZoomFactor() || 1) - z) >= 0.01) wc.setZoomFactor(z); } catch {}
      }
      reinjectHelpers();
    });
    wc.on('did-finish-load', () => {
      const url = wc.isDestroyed() ? '' : (wc.getURL() || '');
      const title = wc.isDestroyed() ? '' : (wc.getTitle() || '');
      publishPageEvent(id, 'load', { url, title });
      const t = wins.get(id);
      if (t && t.aiManaged) {
        const z = t.aiPip ? 0.36 : 1;
        t.zoom = z; t.effectiveZoom = z;
        try { if (Math.abs((wc.getZoomFactor() || 1) - z) >= 0.01) wc.setZoomFactor(z); } catch {}
        scheduleLoginCheck(id, wc);
      }
      reinjectHelpers();
    });
    wc.on('destroyed', () => onWindowClosed(id));
  }

  function detachDebugger(wc) {
    try {
      if (wc && !wc.isDestroyed() && wc.debugger.isAttached()) {
        wc.debugger.detach();
      }
    } catch {}
    if (wc) wc._panvoCdpEnabled = false;
  }

  function wireCdpEvents(id, wc) {
    if (wc._panvoCdpMsgHooked) return;
    wc._panvoCdpMsgHooked = true;
    const byReqId = new Map();
    wc.debugger.on('message', (_e, method, params) => {
      if (method === 'Network.requestWillBeSent') {
        const list = networkLogs.get(id) || [];
        const entry = {
          requestId: params.requestId,
          method: params.request?.method || 'GET',
          url: String(params.request?.url || '').slice(0, 500),
          type: params.type || 'Other',
          requestHeaders: params.request?.headers || {},
          postData: params.request?.postData ? String(params.request.postData).slice(0, 2000) : undefined,
          startTime: Date.now(),
          status: null,
          statusText: '',
          mimeType: '',
          durationMs: null,
          failed: false,
        };
        list.push(entry);
        if (list.length > 200) {
          const dropped = list.shift();
          if (dropped) byReqId.delete(dropped.requestId);
        }
        byReqId.set(params.requestId, entry);
        networkLogs.set(id, list);
      } else if (method === 'Network.responseReceived') {
        const entry = byReqId.get(params.requestId);
        if (entry) {
          entry.status = params.response?.status ?? null;
          entry.statusText = params.response?.statusText || '';
          entry.mimeType = params.response?.mimeType || '';
          entry.responseHeaders = params.response?.headers || {};
        }
      } else if (method === 'Network.loadingFinished') {
        const entry = byReqId.get(params.requestId);
        if (entry) {
          entry.durationMs = Date.now() - entry.startTime;
          entry.encodedDataLength = params.encodedDataLength || 0;
          publishPageEvent(id, 'network', {
            method: entry.method,
            url: entry.url,
            status: entry.status,
            durationMs: entry.durationMs,
          });
        }
      } else if (method === 'Network.loadingFailed') {
        const entry = byReqId.get(params.requestId);
        if (entry) {
          entry.failed = true;
          entry.errorText = params.errorText || 'Failed';
          entry.durationMs = Date.now() - entry.startTime;
        }
      } else if (method === 'Fetch.requestPaused') {
        const rules = interceptRules.get(id) || [];
        const reqUrl = params.request?.url || '';
        const matched = rules.find(r => r.regex.test(reqUrl));
        if (matched && matched.block) {
          wc.debugger.sendCommand('Fetch.failRequest', {
            requestId: params.requestId,
            errorReason: 'BlockedByClient',
          }).catch(() => {});
        } else if (matched && matched.mock) {
          const bodyStr = String(matched.mock.body ?? '');
          wc.debugger.sendCommand('Fetch.fulfillRequest', {
            requestId: params.requestId,
            responseCode: Number(matched.mock.status) || 200,
            responseHeaders: [
              { name: 'Content-Type', value: matched.mock.contentType || 'application/json; charset=utf-8' },
              { name: 'X-Panvo-Mocked', value: '1' },
            ],
            body: Buffer.from(bodyStr, 'utf8').toString('base64'),
          }).catch(() => {});
        } else {
          wc.debugger.sendCommand('Fetch.continueRequest', { requestId: params.requestId }).catch(() => {});
        }
      }
    });
  }

  async function ensureDebugger(wc, winId = null) {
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
      if (winId != null) wireCdpEvents(winId, wc);
      if (!wc._panvoCdpEnabled) {
        for (const domain of ['Page', 'Runtime', 'Overlay', 'Network', 'DOM', 'Accessibility']) {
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

  async function cdpEval(wc, expression, awaitPromise = true, winId = null) {
    const dbg = await ensureDebugger(wc, winId);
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

  async function resolveTargetByRefOrSelector(id, wc, ref, selector) {
    if (ref) {
      const snap = lastSnapshots.get(id);
      const refEntry = snap?.refMap?.get(ref);
      if (refEntry) {
        const dbg = await ensureDebugger(wc, id);
        const cdpSend = (m, p) => dbg.sendCommand(m, p);
        const pt = await resolveRefPoint(wc, cdpSend, refEntry);
        if (pt) {
          return {
            x: pt.x,
            y: pt.y,
            rect: { x: pt.x - 16, y: pt.y - 12, width: 32, height: 24 },
            meta: refEntry,
            resolvedVia: pt.resolvedVia,
          };
        }
      }
      throw new Error(`Element ref "${ref}" is stale or detached. Call browser_snapshot again.`);
    }
    if (selector) {
      const expr = `(() => {
        const el = document.querySelector(${JSON.stringify(selector)});
        if (!el) return { error: 'No element matches selector: ' + ${JSON.stringify(selector)} };
        try { el.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' }); } catch {}
        const r = el.getBoundingClientRect();
        if (r.width === 0 && r.height === 0) return { error: 'Target element has zero size and is not visible.' };
        const tag = el.tagName.toLowerCase();
        return {
          x: Math.round(r.left + r.width / 2),
          y: Math.round(r.top + r.height / 2),
          rect: { x: r.left, y: r.top, width: r.width, height: r.height },
          meta: {
            role: el.getAttribute('role') || (tag === 'button' ? 'button' : tag === 'a' ? 'link' : tag),
            tag,
            isSubmit: (tag === 'button' && (!el.type || el.type === 'submit')) || (tag === 'input' && el.type === 'submit'),
            name: (el.getAttribute('aria-label') || el.innerText || el.value || '').replace(/\\s+/g, ' ').trim().slice(0, 100),
            selector: ${JSON.stringify(selector)},
          },
        };
      })()`;
      const info = await cdpEval(wc, expr, false, id);
      if (!info || info.error) throw new Error(info?.error || 'Failed to resolve selector.');
      return { ...info, resolvedVia: 'selector' };
    }
    return null;
  }

  async function dispatchMouseClick(wc, x, y, button = 'left', clickCount = 1, winId = null) {
    const dbg = await ensureDebugger(wc, winId);
    const btn = ['left', 'right', 'middle'].includes(button) ? button : 'left';
    const count = Math.min(3, Math.max(1, Number(clickCount) || 1));
    await dbg.sendCommand('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y, button: 'none', clickCount: 0 });
    for (let i = 1; i <= count; i++) {
      await dbg.sendCommand('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: btn, clickCount: i });
      await dbg.sendCommand('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: btn, clickCount: i });
    }
  }

  async function dispatchKey(wc, keySpec, modifiers = [], winId = null) {
    const dbg = await ensureDebugger(wc, winId);
    let mods = Array.isArray(modifiers) ? [...modifiers] : [];
    let keyName = String(keySpec || '');
    if (keyName.includes('+') && keyName.length > 1) {
      const parts = keyName.split('+');
      keyName = parts.pop();
      mods = mods.concat(parts);
    }
    let modMask = 0;
    for (const m of mods) modMask |= (MODIFIER_BITS[m] || 0);
    const def = KEY_DEFS[keyName];
    const key = def ? def.key : keyName;
    const code = def ? def.code : (key.length === 1 && /[a-zA-Z]/.test(key) ? 'Key' + key.toUpperCase() : '');
    const keyCode = def ? def.keyCode : (key.length === 1 ? key.toUpperCase().charCodeAt(0) : 0);
    const text = def?.text || (key.length === 1 && !modMask ? key : undefined);
    await dbg.sendCommand('Input.dispatchKeyEvent', {
      type: text ? 'keyDown' : 'rawKeyDown',
      key, code,
      windowsVirtualKeyCode: keyCode,
      nativeVirtualKeyCode: keyCode,
      modifiers: modMask,
      ...(text ? { text, unmodifiedText: text } : {}),
    });
    await dbg.sendCommand('Input.dispatchKeyEvent', {
      type: 'keyUp',
      key, code,
      windowsVirtualKeyCode: keyCode,
      nativeVirtualKeyCode: keyCode,
      modifiers: modMask,
    });
  }

  async function clearFocusedInput(wc, winId = null) {
    try {
      const cleared = await cdpEval(wc, `(() => {
        const el = document.activeElement;
        if (!el || el === document.body || el === document.documentElement) return false;
        const tag = (el.tagName || '').toLowerCase();
        if (tag === 'input' || tag === 'textarea') {
          const proto = tag === 'textarea' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
          const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
          if (setter) setter.call(el, '');
          else el.value = '';
          el.dispatchEvent(new Event('input', { bubbles: true }));
          el.dispatchEvent(new Event('change', { bubbles: true }));
          return true;
        }
        if (el.isContentEditable) {
          el.textContent = '';
          el.dispatchEvent(new Event('input', { bubbles: true }));
          return true;
        }
        return false;
      })()`, false, winId);
      if (cleared) return;
    } catch {}
    await dispatchKey(wc, 'a', [process.platform === 'darwin' ? 'Meta' : 'Control'], winId);
    await dispatchKey(wc, 'Backspace', [], winId);
  }

  // --- Temp Eval Grant Helpers ---
  function checkAndConsumeTempEvalGrant(clientId, winId) {
    const keys = [`${clientId}:${winId}`, `${clientId}:*`];
    const now = Date.now();
    for (const k of keys) {
      const g = tempEvalGrants.get(k);
      if (!g) continue;
      if (g.expiresAt && now > g.expiresAt) {
        tempEvalGrants.delete(k);
        continue;
      }
      if (g.mode === 'once') {
        if (g.remaining <= 0) { tempEvalGrants.delete(k); continue; }
        g.remaining -= 1;
        if (g.remaining <= 0) tempEvalGrants.delete(k);
        return true;
      }
      return true;
    }
    return false;
  }

  function grantTempEval(clientId, winId, mode = 'timed', durationSec = 300) {
    const key = `${clientId}:${winId}`;
    const dur = Math.min(1800, Math.max(30, Number(durationSec) || 300));
    tempEvalGrants.set(key, {
      mode: mode === 'once' ? 'once' : 'timed',
      remaining: mode === 'once' ? 1 : Infinity,
      expiresAt: Date.now() + dur * 1000,
    });
  }

  // --- AI Download Management ---
  function handleAiDownload(winObj, item) {
    try {
      const cfg = getConfig();
      const baseDir = (cfg.aiDownloadDir && cfg.aiDownloadDir.trim()) || defaultAiDownloadBaseDir();
      const clientSlug = slugifyClient(winObj?.aiOwnerClientName || 'default');
      const targetDir = path.join(baseDir, clientSlug);
      fs.mkdirSync(targetDir, { recursive: true });
      const rawName = item.getFilename() || ('download-' + Date.now());
      const safeName = path.basename(rawName).replace(/[\\/:*?"<>|]/g, '_');
      const ext = path.extname(safeName);
      const stem = path.basename(safeName, ext);
      let savePath = path.join(targetDir, safeName);
      let n = 1;
      while (fs.existsSync(savePath) && n < 999) {
        savePath = path.join(targetDir, `${stem} (${n++})${ext}`);
      }
      item.setSavePath(savePath);

      let winId = null;
      for (const [id, w] of wins.entries()) {
        if (w === winObj) { winId = id; break; }
      }
      const rec = {
        id: 'aid_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6),
        winId,
        alias: winObj?.aiAlias || null,
        clientId: winObj?.aiOwnerClientId || 'default',
        clientName: winObj?.aiOwnerClientName || 'Default AI',
        filename: path.basename(savePath),
        savePath,
        url: item.getURL(),
        mimeType: item.getMimeType?.() || '',
        state: 'progressing',
        receivedBytes: 0,
        totalBytes: item.getTotalBytes?.() || 0,
        startedAt: Date.now(),
        completedAt: null,
      };
      aiDownloads.unshift(rec);
      if (aiDownloads.length > 100) aiDownloads.length = 100;

      item.on('updated', (_ev, state) => {
        rec.receivedBytes = item.getReceivedBytes?.() || rec.receivedBytes;
        rec.totalBytes = item.getTotalBytes?.() || rec.totalBytes;
        rec.state = state === 'interrupted' ? 'interrupted' : 'progressing';
      });
      item.once('done', (_ev, state) => {
        rec.state = state;
        rec.receivedBytes = item.getReceivedBytes?.() || rec.receivedBytes;
        rec.totalBytes = item.getTotalBytes?.() || rec.totalBytes;
        rec.savePath = item.getSavePath?.() || rec.savePath;
        rec.completedAt = Date.now();
        if (winId != null) {
          publishPageEvent(winId, 'download', {
            downloadId: rec.id,
            filename: rec.filename,
            savePath: rec.savePath,
            state: rec.state,
            totalBytes: rec.totalBytes,
          });
        }
        emitToRenderer({ type: 'ai-download-updated', download: rec });
      });
      return rec;
    } catch {
      return null;
    }
  }

  function listAiWindows() {
    const out = [];
    for (const [id, t] of wins.entries()) {
      if (!t.aiManaged) continue;
      let pendingTakeover = null;
      for (const item of pendingTakeovers.values()) {
        if (item.winId === id) {
          pendingTakeover = { id: item.id, taskId: item.taskId, reason: item.reason, createdAt: item.createdAt };
          break;
        }
      }
      out.push({
        winId: id,
        alias: t.aiAlias || null,
        ownerClientId: t.aiOwnerClientId || null,
        ownerClientName: t.aiOwnerClientName || '未锁定',
        ownerColor: t.aiOwnerColor || CLIENT_COLORS[0],
        partition: t.aiPartition || AI_PARTITION,
        url: t.url || '',
        title: t.title || 'AI 窗口',
        mode: t.aiPip ? 'pip' : 'normal',
        privacyLocked: isPrivacyLocked(id, t),
        recording: activeRecordings.has(id),
        loading: !!t.loading,
        pendingTakeover,
      });
    }
    return out;
  }

  function emitHud(winId, client, text, active = true) {
    if (winId == null) return;
    emitToRenderer({
      type: 'ai-action-hud',
      winId: Number(winId),
      clientName: client?.name || 'AI',
      color: client?.color || CLIENT_COLORS[0],
      text: String(text || ''),
      active: !!active,
    });
  }

  function createApprovalPrompt({ kind, winId, client, reason, label, taskId, onApproved, timeoutSec = 180 }) {
    const approvalId = 'apr_' + (approvalSeq++);
    const t = wins.get(winId);
    const p = new Promise(resolve => {
      const timer = setTimeout(() => {
        pendingApprovals.delete(approvalId);
        closeTakeoverNotification(approvalId);
        emitToRenderer({ type: 'approval-resolved', id: approvalId, winId, kind, status: 'timeout' });
        finishTask(taskId, 'timeout', null, `User did not respond within ${timeoutSec}s.`);
        resolve({ status: 'timeout', approved: false });
      }, timeoutSec * 1000);
      pendingApprovals.set(approvalId, {
        id: approvalId,
        taskId,
        kind,
        winId,
        clientId: client.clientId,
        clientName: client.name,
        reason,
        label,
        createdAt: Date.now(),
        onApproved,
        resolve,
        timer,
      });
      emitToRenderer({
        type: kind === 'eval' ? 'eval-permission-requested' : 'dangerous-action-requested',
        id: approvalId,
        taskId,
        winId,
        clientName: client.name,
        reason,
        label,
        url: t?.url || '',
        title: t?.title || 'AI 窗口',
      });
      if (Notification.isSupported()) {
        try {
          const lang = getStore()?.settings?.language || 'zh-CN';
          const n = new Notification({
            title: kind === 'eval'
              ? (lang === 'en-US' ? `Panvo · ${client.name} Requests Script Access` : (lang === 'zh-TW' ? `Panvo · ${client.name} 申請暫時指令碼權限` : `Panvo · ${client.name} 申请临时脚本权限`))
              : (lang === 'en-US' ? `Panvo · ${client.name} Requests Action Confirmation` : (lang === 'zh-TW' ? `Panvo · ${client.name} 請求危險操作確認` : `Panvo · ${client.name} 请求危险操作确认`)),
            subtitle: t?.title || (lang === 'en-US' ? 'AI Collab Window' : (lang === 'zh-TW' ? 'AI 協同視窗' : 'AI 协同窗口')),
            body: `${label ? (lang === 'en-US' ? `[${label}] ` : `「${label}」`) : ''}${reason}`,
          });
          activeNotifications.add(n);
          takeoverNotifications.set(approvalId, n);
          n.on('click', () => focusAiWindowFromOs(winId));
          n.on('close', () => {
            activeNotifications.delete(n);
            if (takeoverNotifications.get(approvalId) === n) takeoverNotifications.delete(approvalId);
          });
          n.show();
          const mw = getMainWin();
          if (mw && !mw.isDestroyed() && !mw.isFocused()) appRef?.dock?.bounce?.('informational');
        } catch {}
      }
    });
    return { approvalId, promise: p };
  }

  async function resolveApproval(approvalId, decision = 'deny', opts = {}) {
    const item = pendingApprovals.get(approvalId);
    if (!item) return { ok: false, error: 'Approval request not found or already resolved.' };
    clearTimeout(item.timer);
    pendingApprovals.delete(approvalId);
    closeTakeoverNotification(approvalId);

    const approved = decision === 'allow' || decision === 'allow_once' || decision === 'allow_timed';
    if (!approved) {
      emitToRenderer({ type: 'approval-resolved', id: approvalId, winId: item.winId, kind: item.kind, status: 'denied' });
      finishTask(item.taskId, 'denied', { approved: false, decision }, 'User denied the request.');
      item.resolve({ status: 'denied', approved: false });
      return { ok: true, status: 'denied' };
    }

    let execResult = { approved: true, decision };
    try {
      if (item.kind === 'eval') {
        const mode = decision === 'allow_once' ? 'once' : 'timed';
        const dur = Number(opts.durationSec) || 300;
        grantTempEval(item.clientId, item.winId, mode, dur);
        execResult = { approved: true, mode, durationSec: mode === 'once' ? null : dur };
      } else if (typeof item.onApproved === 'function') {
        execResult = await item.onApproved();
      }
      emitToRenderer({ type: 'approval-resolved', id: approvalId, winId: item.winId, kind: item.kind, status: 'completed' });
      finishTask(item.taskId, 'completed', execResult, null);
      item.resolve({ status: 'completed', approved: true, result: execResult });
      return { ok: true, status: 'completed', result: execResult };
    } catch (err) {
      const msg = String(err?.message || err);
      emitToRenderer({ type: 'approval-resolved', id: approvalId, winId: item.winId, kind: item.kind, status: 'error' });
      finishTask(item.taskId, 'error', null, msg);
      item.resolve({ status: 'error', approved: true, error: msg });
      return { ok: false, error: msg };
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
    const resObj = { status: 'completed', note, winId: item.winId, url: t?.url || '', title: t?.title || '' };
    if (item.taskId) finishTask(item.taskId, 'completed', resObj, null);
    item.resolve(resObj);
    return { ok: true };
  }

  const toolSchemaMap = new Map(TOOL_DEFINITIONS.map(t => [t.name, t.inputSchema]));
  const LEGACY_ALLOWED_ARGS = {
    browser_set_window_mode: ['winId', 'mode'],
    browser_snapshot: ['maxElements'],
  };

  function describeJsType(v) {
    if (v === null) return 'null';
    if (Array.isArray(v)) return 'array';
    if (typeof v === 'number' && !Number.isFinite(v)) return 'non-finite number';
    return typeof v;
  }

  function validateToolArgs(name, args) {
    if (!args || typeof args !== 'object' || Array.isArray(args)) return;
    const schema = toolSchemaMap.get(name);
    if (!schema || !schema.properties) return;
    const allowed = new Set([...Object.keys(schema.properties), ...(LEGACY_ALLOWED_ARGS[name] || [])]);
    const unknown = Object.keys(args).filter(k => !allowed.has(k));
    if (unknown.length) {
      throw new Error(`INVALID_ARGUMENTS: Unknown parameter(s) for ${name}: ${unknown.join(', ')}. Allowed parameters: ${[...allowed].join(', ')}.`);
    }
    for (const k of Object.keys(args)) {
      const val = args[k];
      if (val === undefined) continue;
      const prop = schema.properties[k];
      if (!prop) continue;
      if (prop.type) {
        let ok = true;
        let expected = prop.type;
        if (prop.type === 'boolean') {
          ok = typeof val === 'boolean';
        } else if (prop.type === 'number') {
          ok = typeof val === 'number' && Number.isFinite(val);
        } else if (prop.type === 'string') {
          if (k === 'winId') {
            ok = typeof val === 'string' || (typeof val === 'number' && Number.isFinite(val));
            expected = 'string or number';
          } else {
            ok = typeof val === 'string';
          }
        } else if (prop.type === 'array') {
          ok = Array.isArray(val);
          if (ok && prop.items && prop.items.type) {
            const itemType = prop.items.type;
            for (let idx = 0; idx < val.length; idx++) {
              const it = val[idx];
              const itemOk = itemType === 'string' ? typeof it === 'string'
                : itemType === 'number' ? (typeof it === 'number' && Number.isFinite(it))
                : itemType === 'boolean' ? typeof it === 'boolean'
                : itemType === 'object' ? (it !== null && typeof it === 'object' && !Array.isArray(it))
                : true;
              if (!itemOk) {
                throw new Error(`INVALID_ARGUMENTS: Invalid type for parameter "${k}[${idx}]" in ${name}: expected ${itemType}, got ${describeJsType(it)}.`);
              }
            }
          }
        } else if (prop.type === 'object') {
          ok = val !== null && typeof val === 'object' && !Array.isArray(val);
        }
        if (!ok) {
          throw new Error(`INVALID_ARGUMENTS: Invalid type for parameter "${k}" in ${name}: expected ${expected}, got ${describeJsType(val)}.`);
        }
      }
      if (Array.isArray(prop.enum) && !prop.enum.includes(val)) {
        throw new Error(`INVALID_ARGUMENTS: Invalid value for parameter "${k}" in ${name}: expected one of [${prop.enum.join(', ')}], got ${JSON.stringify(val)}.`);
      }
    }
  }

  function sanitizeAuditSummary(name, args, hudText) {
    if (name === 'browser_type') return `输入文本 [已脱敏, ${String(args.text ?? '').length}字]`;
    if (name === 'browser_paste') return `粘贴文本 [已脱敏, ${String(args.text ?? '').length}字]`;
    if (name === 'browser_eval') return `执行脚本 [已脱敏, ${String(args.expression ?? '').length}字]`;
    return hudText;
  }

  // --- Tool Execution ---
  async function handleToolCall(rawName, args = {}, clientCtx = null) {
    const client = clientCtx || defaultClientContext();
    // Backward-compatible legacy tool name mapping
    const legacyMap = {
      browser_press_key: 'browser_key',
      browser_get_console_logs: 'browser_get_logs',
      browser_request_human_takeover: 'browser_request_takeover',
    };
    const isLegacyTakeover = rawName === 'browser_request_human_takeover';
    const name = legacyMap[rawName] || rawName;

    // Reject unknown parameters instead of silently ignoring typos
    validateToolArgs(name, args);

    // Scope enforcement (browser_eval also checks tempEvalGrant inside its handler)
    const reqScope = TOOL_SCOPES[name] || (name === 'browser_set_window_mode' ? 'interact' : null);
    if (reqScope && name !== 'browser_eval' && !hasScope(client, reqScope)) {
      throw new Error(`PERMISSION_DENIED: Client "${client.name}" lacks "${reqScope}" scope required for ${name}.`);
    }

    const targetWinId = args.winId !== undefined ? resolveWinId(args.winId) : null;
    const refMeta = (targetWinId != null && args.ref) ? lastSnapshots.get(targetWinId)?.refMap?.get(args.ref) : null;
    const hudText = formatHudAction(name, args, refMeta);
    const auditSummary = sanitizeAuditSummary(name, args, hudText);
    const t0 = Date.now();
    if (targetWinId != null && wins.get(targetWinId)?.aiManaged) {
      emitHud(targetWinId, client, hudText, true);
    }

    try {
      const result = await executeToolInner(name, args, client, isLegacyTakeover);
      pushAuditLog({
        clientId: client.clientId,
        clientName: client.name,
        winId: targetWinId,
        alias: targetWinId != null ? (wins.get(targetWinId)?.aiAlias || null) : (args.alias || null),
        tool: name,
        summary: auditSummary,
        status: 'ok',
        durationMs: Date.now() - t0,
      });
      if (targetWinId != null && wins.get(targetWinId)?.aiManaged) {
        emitHud(targetWinId, client, hudText, false);
      }
      return result;
    } catch (err) {
      pushAuditLog({
        clientId: client.clientId,
        clientName: client.name,
        winId: targetWinId,
        alias: targetWinId != null ? (wins.get(targetWinId)?.aiAlias || null) : null,
        tool: name,
        summary: auditSummary,
        status: 'error',
        error: String(err?.message || err).slice(0, 200),
        durationMs: Date.now() - t0,
      });
      if (targetWinId != null && wins.get(targetWinId)?.aiManaged) {
        emitHud(targetWinId, client, '', false);
      }
      throw err;
    }
  }

  async function executeToolInner(name, args, client, isLegacyTakeover) {
    const needWrite = WRITE_TOOLS.has(name);

    switch (name) {
      case 'browser_list_windows': {
        return { content: [{ type: 'text', text: JSON.stringify({ windows: listAiWindows(), currentClient: { id: client.clientId, name: client.name, partition: client.partition } }, null, 2) }] };
      }

      case 'browser_open': {
        const rawUrl = String(args.url || 'about:blank').trim();
        const targetUrl = validateAiUrl(rawUrl);
        const wantAlias = args.alias ? String(args.alias).trim().slice(0, 40) : '';
        let winId = null;
        let reused = false;

        if (wantAlias) {
          const hit = resolveWinId(wantAlias);
          if (hit !== null && wins.get(hit)?.aiManaged) {
            winId = hit;
            reused = true;
          }
        } else if (!args.newWindow) {
          const ownExisting = listAiWindows().find(w => w.ownerClientId === client.clientId);
          if (ownExisting) {
            const et = wins.get(ownExisting.winId);
            if (et && et.view && !et.view.webContents.isDestroyed()) {
              winId = ownExisting.winId;
              reused = true;
            }
          }
        }

        if (reused) {
          const { t, wc } = getAiWin(winId, { requireWrite: true, client });
          attachConsoleHook(winId, wc);
          const ac = new AbortController();
          const loadP = args.waitForLoad !== false ? waitForPageLoad(wc, args.timeoutMs || 15000, ac.signal, winId) : null;
          try { await wc.loadURL(targetUrl); } catch (err) {
            if (err && err.code !== 'ERR_ABORTED') { ac.abort(); throw err; }
          }
          if (args.mode === 'normal' || args.mode === 'pip') setAiWindowMode(winId, args.mode, false, null, client);
          emitToRenderer({ type: 'ai-window-opened', winId, url: targetUrl, title: t.title || targetUrl, reused: true, alias: t.aiAlias || null, ownerClientName: client.name, ownerColor: client.color });
          if (loadP) { await loadP; await sleep(150); }
          persistSavedAiWindows();
          return {
            content: [{
              type: 'text',
              text: JSON.stringify({
                winId, alias: t.aiAlias || null, reused: true,
                ownerClientName: t.aiOwnerClientName || client.name,
                mode: t.aiPip ? 'pip' : 'normal',
                url: wc.isDestroyed() ? targetUrl : (wc.getURL() || targetUrl),
                title: wc.isDestroyed() ? '' : (wc.getTitle() || ''),
                partition: t.aiPartition || client.partition,
              }, null, 2),
            }],
          };
        }

        winId = createWin(targetUrl, null, null, false, '', { aiManaged: true, partition: client.partition });
        const { t, wc } = getAiWin(winId, { allowDuringTakeover: true });
        t.aiPip = args.mode !== 'normal';
        t.humanTakeover = false;
        t.aiOwnerClientId = client.clientId;
        t.aiOwnerClientName = client.name;
        t.aiOwnerColor = client.color;
        t.aiPartition = client.partition;
        if (wantAlias) t.aiAlias = wantAlias;
        touchAiWin(t);
        try { wc.setZoomFactor(t.aiPip ? 0.36 : 1); } catch {}
        attachConsoleHook(winId, wc);
        emitToRenderer({
          type: 'ai-window-opened',
          winId,
          url: targetUrl,
          title: t.title || targetUrl,
          pip: t.aiPip,
          alias: t.aiAlias || null,
          ownerClientName: client.name,
          ownerColor: client.color,
        });
        if (args.waitForLoad !== false && targetUrl !== 'about:blank') {
          const loadRes = await waitForPageLoad(wc, args.timeoutMs || 15000, null, winId);
          if (loadRes?.reason === 'fail') throw new Error(`Failed to load URL: ${targetUrl}`);
          if (loadRes?.reason === 'destroyed') throw new Error(`Window #${winId} closed while loading.`);
          await sleep(150);
        }
        persistSavedAiWindows();
        sendState();
        return {
          content: [{
            type: 'text',
            text: JSON.stringify({
              winId, alias: t.aiAlias || null, reused: false,
              ownerClientName: client.name,
              mode: t.aiPip ? 'pip' : 'normal',
              url: wc.isDestroyed() ? targetUrl : (wc.getURL() || targetUrl),
              title: wc.isDestroyed() ? '' : (wc.getTitle() || ''),
              partition: client.partition,
            }, null, 2),
          }],
        };
      }

      case 'browser_set_window_mode': {
        const mode = args.mode === 'normal' ? 'normal' : 'pip';
        const res = setAiWindowMode(args.winId, mode, false, null, client);
        return { content: [{ type: 'text', text: JSON.stringify(res) }] };
      }

      case 'browser_rename_window': {
        const { id, t } = getAiWin(args.winId, { requireWrite: true, client });
        const alias = String(args.alias || '').trim().slice(0, 40);
        if (!alias) throw new Error('alias is required.');
        for (const [otherId, other] of wins.entries()) {
          if (otherId !== id && other?.aiManaged && other.aiAlias && other.aiAlias.toLowerCase() === alias.toLowerCase()) {
            throw new Error(`Alias "${alias}" is already used by window #${otherId}.`);
          }
        }
        t.aiAlias = alias;
        persistSavedAiWindows();
        emitToRenderer({ type: 'ai-window-updated', winId: id, alias, ownerClientName: t.aiOwnerClientName });
        sendState();
        return { content: [{ type: 'text', text: JSON.stringify({ ok: true, winId: id, alias }) }] };
      }

      case 'browser_restore_windows': {
        const cfg = getConfig();
        if (args.clear === true) {
          cfg.savedAiWindows = [];
          saveStore();
          return { content: [{ type: 'text', text: JSON.stringify({ cleared: true, restoredCount: 0, windows: [] }, null, 2) }] };
        }
        const now = Date.now();
        const rawSaved = Array.isArray(cfg.savedAiWindows) ? cfg.savedAiWindows : [];
        const freshSaved = rawSaved.filter(item => item && (!item.savedAt || (now - item.savedAt <= SAVED_WINDOW_TTL_MS)));
        const prunedExpiredCount = rawSaved.length - freshSaved.length;
        if (prunedExpiredCount > 0) {
          cfg.savedAiWindows = freshSaved;
          saveStore();
        }
        const saved = freshSaved.slice().sort((a, b) => (b.savedAt || 0) - (a.savedAt || 0));
        const filterSet = Array.isArray(args.aliases) && args.aliases.length
          ? new Set(args.aliases.map(a => String(a).trim().toLowerCase()))
          : null;
        const canRestoreAll = args.all === true;
        const candidates = saved.filter(item => {
          if (!canRestoreAll) {
            const sameOwner = item.clientId === client.clientId || (item.partition === client.partition && item.clientName === client.name);
            if (!sameOwner) return false;
          }
          if (filterSet && !filterSet.has(String(item.alias || '').toLowerCase())) return false;
          return true;
        });
        if (args.listOnly === true) {
          return { content: [{ type: 'text', text: JSON.stringify({ savedCount: candidates.length, ...(prunedExpiredCount ? { prunedExpiredCount } : {}), savedWindows: candidates }, null, 2) }] };
        }
        const findOpenMatch = (item) => {
          if (item.alias) {
            const byAlias = resolveWinId(item.alias);
            if (byAlias !== null && wins.get(byAlias)?.aiManaged && !wins.get(byAlias)?._closed) return byAlias;
          }
          const itemPart = item.partition || client.partition;
          const itemUrl = String(item.url || '').trim();
          if (itemUrl && itemUrl !== 'about:blank') {
            for (const [wid, w] of wins.entries()) {
              if (!w || !w.aiManaged || w._closed) continue;
              const wPart = w.aiPartition || AI_PARTITION;
              if (wPart !== itemPart) continue;
              const wc = w.view?.webContents;
              const liveUrl = (wc && !wc.isDestroyed() && typeof wc.getURL === 'function' ? wc.getURL() : '') || w.url || '';
              if (liveUrl === itemUrl) return wid;
            }
          }
          return null;
        };
        const maxRestore = (!filterSet && !canRestoreAll)
          ? Math.min(10, Math.max(1, Number(args.limit) || DEFAULT_RESTORE_LIMIT))
          : Infinity;
        const restored = [];
        const skippedAlreadyOpen = [];
        let remainingSavedCount = 0;
        for (const item of candidates) {
          const existingId = findOpenMatch(item);
          if (existingId !== null) {
            skippedAlreadyOpen.push({ alias: item.alias || null, winId: existingId, alreadyOpen: true, url: item.url, partition: item.partition || client.partition });
            continue;
          }
          if (restored.length >= maxRestore) {
            remainingSavedCount++;
            continue;
          }
          const targetUrl = validateAiUrl(item.url || 'about:blank');
          const part = item.partition || client.partition;
          const winId = createWin(targetUrl, null, null, false, '', { aiManaged: true, partition: part });
          const { t, wc } = getAiWin(winId, { allowDuringTakeover: true });
          t.aiPip = item.mode !== 'normal';
          t.humanTakeover = false;
          t.aiOwnerClientId = client.clientId;
          t.aiOwnerClientName = client.name;
          t.aiOwnerColor = client.color;
          t.aiPartition = part;
          if (item.alias) t.aiAlias = item.alias;
          touchAiWin(t);
          try { wc.setZoomFactor(t.aiPip ? 0.36 : 1); } catch {}
          attachConsoleHook(winId, wc);
          emitToRenderer({
            type: 'ai-window-opened',
            winId,
            url: targetUrl,
            title: item.title || targetUrl,
            pip: t.aiPip,
            alias: t.aiAlias || null,
            ownerClientName: client.name,
            ownerColor: client.color,
          });
          restored.push({ winId, alias: t.aiAlias || null, url: targetUrl, mode: t.aiPip ? 'pip' : 'normal', partition: part, restored: true });
        }
        if (restored.length) sendState();
        return { content: [{ type: 'text', text: JSON.stringify({ restoredCount: restored.length, windows: restored, ...(skippedAlreadyOpen.length ? { skippedAlreadyOpen } : {}), ...(remainingSavedCount ? { remainingSavedCount } : {}), ...(prunedExpiredCount ? { prunedExpiredCount } : {}) }, null, 2) }] };
      }

      case 'browser_release_window': {
        const action = args.action === 'claim' ? 'claim' : 'release';
        const { id, t } = getAiWin(args.winId, { allowDuringTakeover: true });
        if (action === 'release') {
          if (t.aiOwnerClientId && t.aiOwnerClientId !== client.clientId && !hasScope(client, 'admin')) {
            throw new Error(`Only the owner "${t.aiOwnerClientName}" or an admin can release window #${id}.`);
          }
          t.aiOwnerClientId = null;
          t.aiOwnerClientName = null;
          emitToRenderer({ type: 'ai-window-updated', winId: id, alias: t.aiAlias || null, ownerClientName: null });
          sendState();
          return { content: [{ type: 'text', text: JSON.stringify({ ok: true, winId: id, action: 'released', ownerClientName: null }) }] };
        }
        if (t.aiOwnerClientId && t.aiOwnerClientId !== client.clientId && !hasScope(client, 'admin')) {
          throw new Error(`Window #${id} is currently owned by "${t.aiOwnerClientName}".`);
        }
        t.aiOwnerClientId = client.clientId;
        t.aiOwnerClientName = client.name;
        t.aiOwnerColor = client.color;
        emitToRenderer({ type: 'ai-window-updated', winId: id, alias: t.aiAlias || null, ownerClientName: client.name, ownerColor: client.color });
        sendState();
        return { content: [{ type: 'text', text: JSON.stringify({ ok: true, winId: id, action: 'claimed', ownerClientName: client.name }) }] };
      }

      case 'browser_navigate': {
        const { id, wc } = getAiWin(args.winId, { requireWrite: needWrite, client });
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
          try { await wc.loadURL(targetUrl); } catch (err) {
            if (err && err.code !== 'ERR_ABORTED') { ac.abort(); throw err; }
          }
        }
        if (loadP) await loadP;
        persistSavedAiWindows();
        return {
          content: [{
            type: 'text',
            text: JSON.stringify({
              winId: id,
              url: wc.isDestroyed() ? '' : wc.getURL(),
              title: wc.isDestroyed() ? '' : wc.getTitle(),
            }, null, 2),
          }],
        };
      }

      case 'browser_close': {
        const { id } = getAiWin(args.winId, { allowDuringTakeover: true, requireWrite: true, client });
        persistSavedAiWindows();
        closeWin(id);
        emitToRenderer({ type: 'ai-window-closed', winId: id });
        return { content: [{ type: 'text', text: JSON.stringify({ closed: true, winId: id }) }] };
      }

      case 'browser_snapshot': {
        const { id, wc } = getAiWin(args.winId);
        attachConsoleHook(id, wc);
        let cdpSend = null;
        try {
          const dbg = await ensureDebugger(wc, id);
          cdpSend = (m, p) => dbg.sendCommand(m, p);
        } catch {}
        const prevSnap = lastSnapshots.get(id);
        const snap = await captureAxSnapshot(wc, cdpSend, {
          maxNodes: args.maxNodes || args.maxElements || 250,
          includeText: args.includeText !== false,
        });
        lastSnapshots.set(id, snap);

        if (args.diff) {
          const diff = diffSnapshots(prevSnap, snap);
          return {
            content: [{
              type: 'text',
              text: JSON.stringify({
                winId: id,
                url: snap.url,
                title: snap.title,
                source: snap.source,
                diff,
                tree: snap.treeText.slice(0, 6000),
              }, null, 2),
            }],
          };
        }
        return {
          content: [{
            type: 'text',
            text: JSON.stringify({
              winId: id,
              url: snap.url,
              title: snap.title,
              source: snap.source,
              elementCount: snap.elements.length,
              tree: snap.treeText,
              textPreview: snap.text || '',
            }, null, 2),
          }],
        };
      }

      case 'browser_click': {
        const { id, wc } = getAiWin(args.winId, { requireWrite: true, client });
        let x, y, targetMeta = null, rect = null, resolvedVia = 'coords';
        if (args.ref || args.selector) {
          const info = await resolveTargetByRefOrSelector(id, wc, args.ref, args.selector);
          x = info.x; y = info.y; targetMeta = info.meta; rect = info.rect; resolvedVia = info.resolvedVia;
        } else if (typeof args.x === 'number' && typeof args.y === 'number') {
          x = Math.round(args.x); y = Math.round(args.y);
          rect = { x: x - 12, y: y - 12, width: 24, height: 24 };
        } else {
          throw new Error('Provide ref, selector, or x and y coordinates.');
        }

        const doClick = async () => {
          await highlightRectBriefly(wc, rect);
          await dispatchMouseClick(wc, x, y, args.button || 'left', args.clickCount || 1, id);
          await sleep(120);
          return {
            clicked: true, winId: id, x, y, resolvedVia,
            target: targetMeta ? { ref: targetMeta.ref || null, role: targetMeta.role, name: targetMeta.name } : null,
            url: wc.isDestroyed() ? '' : wc.getURL(),
          };
        };

        const danger = isDangerousAction('browser_click', targetMeta, args);
        const cfg = getConfig();
        if (danger.dangerous && (args.requireConfirm === true || cfg.confirmDangerousActions !== false)) {
          const task = createTask('dangerous_confirm', {
            clientId: client.clientId,
            clientName: client.name,
            winId: id,
            summary: `确认危险操作：${danger.label}`,
          });
          const { approvalId, promise } = createApprovalPrompt({
            kind: 'dangerous',
            winId: id,
            client,
            reason: danger.reason,
            label: danger.label,
            taskId: task.id,
            onApproved: doClick,
          });
          task.onCancel = () => resolveApproval(approvalId, 'deny');
          if (args.async !== false) {
            return {
              content: [{
                type: 'text',
                text: JSON.stringify({
                  requiresConfirmation: true,
                  status: 'pending',
                  taskId: task.id,
                  approvalId,
                  winId: id,
                  label: danger.label,
                  reason: danger.reason,
                  hint: 'Dangerous action paused for user confirmation. Poll browser_task_status with taskId.',
                }, null, 2),
              }],
            };
          }
          const outcome = await promise;
          return { content: [{ type: 'text', text: JSON.stringify(outcome, null, 2) }] };
        }

        const clickRes = await doClick();
        return { content: [{ type: 'text', text: JSON.stringify(clickRes) }] };
      }

      case 'browser_type': {
        const { id, wc } = getAiWin(args.winId, { requireWrite: true, client });
        const text = String(args.text ?? '');
        if (args.ref) {
          const refEntry = lastSnapshots.get(id)?.refMap?.get(args.ref);
          if (!refEntry) throw new Error(`Element ref "${args.ref}" not found. Call browser_snapshot first.`);
          const dbg = await ensureDebugger(wc, id);
          await focusRefNode(wc, (m, p) => dbg.sendCommand(m, p), refEntry);
        } else if (args.selector) {
          const info = await resolveTargetByRefOrSelector(id, wc, null, args.selector);
          await highlightRectBriefly(wc, info.rect);
          await dispatchMouseClick(wc, info.x, info.y, 'left', 1, id);
        }
        if (args.clear) {
          await clearFocusedInput(wc, id);
        }
        const dbg = await ensureDebugger(wc, id);
        if (text) await dbg.sendCommand('Input.insertText', { text });
        if (args.submit) await dispatchKey(wc, 'Enter', [], id);
        return { content: [{ type: 'text', text: JSON.stringify({ typed: true, length: text.length, submitted: !!args.submit }) }] };
      }

      case 'browser_paste': {
        const { id, wc } = getAiWin(args.winId, { requireWrite: true, client });
        const text = String(args.text ?? '');
        if (args.ref) {
          const refEntry = lastSnapshots.get(id)?.refMap?.get(args.ref);
          if (!refEntry) throw new Error(`Element ref "${args.ref}" not found. Call browser_snapshot first.`);
          const dbg = await ensureDebugger(wc, id);
          await focusRefNode(wc, (m, p) => dbg.sendCommand(m, p), refEntry);
        } else if (args.selector) {
          const info = await resolveTargetByRefOrSelector(id, wc, null, args.selector);
          await dispatchMouseClick(wc, info.x, info.y, 'left', 1, id);
        }
        if (args.clear) {
          await clearFocusedInput(wc, id);
        }
        const dbg = await ensureDebugger(wc, id);
        // CDP Input.insertText inserts multi-line text atomically into Monaco, CodeMirror, ProseMirror, contenteditable, textarea, input
        if (text) {
          await dbg.sendCommand('Input.insertText', { text });
        }
        return { content: [{ type: 'text', text: JSON.stringify({ pasted: true, length: text.length, lines: text.split('\n').length }) }] };
      }

      case 'browser_upload_file': {
        const { id, wc } = getAiWin(args.winId, { requireWrite: true, client });
        const rawFiles = Array.isArray(args.files) ? args.files : (args.filePath ? [args.filePath] : []);
        if (!rawFiles.length) throw new Error('files (array of absolute paths) or filePath is required.');
        const sensitivePatterns = [
          /(^|\/)\.(ssh|gnupg|aws|kube|docker)(\/|$)/i,
          /(^|\/)\.config\/(cayo-browser|panvo)(\/|$)/i,
          /\/Library\/Keychains(\/|$)/i,
          /\/Library\/Application Support\/(Panvo|cayo-browser|Google\/Chrome|Chromium|Microsoft Edge|BraveSoftware|Arc|Firefox)(\/|$)/i,
          /(^|\/)(Cookies|Login Data|Local State|Web Data|store\.json|mcp-token|id_rsa|id_ed25519|id_ecdsa|credentials|\.npmrc|\.pypirc|\.netrc)$/i,
          /(^|\/)\.env(\.[^/]+)?$/i,
          /^\/etc\/(shadow|passwd|sudoers)$/i,
        ];
        const isSensitivePath = (p) => sensitivePatterns.some(re => re.test(p));
        const cfg = getConfig();
        const home = os.homedir();
        const rawRoots = [
          path.join(home, 'Downloads'),
          path.join(home, 'Desktop'),
          path.join(home, 'Documents'),
          path.join(home, 'Pictures'),
          path.join(home, 'Movies'),
          path.join(home, 'Music'),
          cfg.aiDownloadDir ? cfg.aiDownloadDir.trim() : '',
          defaultAiDownloadBaseDir(),
          os.tmpdir(),
          '/tmp',
          '/private/tmp',
        ].filter(Boolean);
        const allowedRoots = new Set();
        for (const r of rawRoots) {
          const resolved = path.resolve(r);
          allowedRoots.add(resolved);
          try { allowedRoots.add(fs.realpathSync(resolved)); } catch {}
        }
        const isAllowedPath = (p) => {
          for (const root of allowedRoots) {
            if (p === root || p.startsWith(root + path.sep)) return true;
          }
          return false;
        };
        const resolvedFiles = [];
        for (const fp of rawFiles) {
          const rawStr = String(fp || '').trim();
          const expanded = rawStr.startsWith('~/') ? path.join(home, rawStr.slice(2)) : rawStr;
          const abs = path.resolve(expanded);
          if (isSensitivePath(abs)) throw new Error(`SENSITIVE_FILE_BLOCKED: Blocked sensitive file path: ${abs}`);
          let real = abs;
          try { real = fs.realpathSync(abs); } catch {}
          if (isSensitivePath(real)) throw new Error(`SENSITIVE_FILE_BLOCKED: Blocked sensitive file path: ${real}`);
          if (!isAllowedPath(real)) {
            throw new Error(`UPLOAD_PATH_NOT_ALLOWED: File path is outside allowed user directories (Downloads, Desktop, Documents, Pictures, Movies, Music, temp): ${abs}`);
          }
          if (!fs.existsSync(real) || !fs.statSync(real).isFile()) {
            throw new Error(`File not found or not a regular file: ${abs}`);
          }
          resolvedFiles.push(real);
        }
        const dbg = await ensureDebugger(wc, id);
        await dbg.sendCommand('DOM.enable').catch(() => {});
        let targetParams = null;
        if (args.ref) {
          const refEntry = lastSnapshots.get(id)?.refMap?.get(args.ref);
          if (!refEntry) throw new Error(`Element ref "${args.ref}" not found. Call browser_snapshot first.`);
          if (refEntry.backendDOMNodeId) {
            targetParams = { backendNodeId: refEntry.backendDOMNodeId };
          }
        }
        if (!targetParams) {
          const sel = String(args.selector || 'input[type="file"]').trim();
          const doc = await dbg.sendCommand('DOM.getDocument', { depth: -1, pierce: true });
          const found = await dbg.sendCommand('DOM.querySelector', { nodeId: doc.root.nodeId, selector: sel });
          if (!found || !found.nodeId) {
            throw new Error(`No file input matched selector "${sel}". Open the upload area first or pass a specific selector/ref.`);
          }
          targetParams = { nodeId: found.nodeId };
        }
        await dbg.sendCommand('DOM.setFileInputFiles', { files: resolvedFiles, ...targetParams });
        try {
          const resolved = await dbg.sendCommand('DOM.resolveNode', targetParams);
          if (resolved?.object?.objectId) {
            await dbg.sendCommand('Runtime.callFunctionOn', {
              objectId: resolved.object.objectId,
              functionDeclaration: 'function(){ this.dispatchEvent(new Event("input",{bubbles:true})); this.dispatchEvent(new Event("change",{bubbles:true})); }',
            });
          }
        } catch {}
        return {
          content: [{
            type: 'text',
            text: JSON.stringify({
              uploaded: true,
              winId: id,
              files: resolvedFiles.map(f => ({ path: f, name: path.basename(f), size: fs.statSync(f).size })),
            }, null, 2),
          }],
        };
      }

      case 'browser_key': {
        const { id, wc } = getAiWin(args.winId, { requireWrite: true, client });
        if (!args.key) throw new Error('key is required.');
        await dispatchKey(wc, String(args.key), args.modifiers || [], id);
        return { content: [{ type: 'text', text: JSON.stringify({ pressed: args.key, modifiers: args.modifiers || [] }) }] };
      }

      case 'browser_scroll': {
        const { id, wc } = getAiWin(args.winId, { requireWrite: true, client });
        if ((args.ref || args.selector) && !args.deltaY && !args.deltaX && !args.to) {
          const info = await resolveTargetByRefOrSelector(id, wc, args.ref, args.selector);
          await highlightRectBriefly(wc, info.rect);
          return { content: [{ type: 'text', text: JSON.stringify({ scrolledTo: info.meta || { x: info.x, y: info.y } }) }] };
        }
        const to = args.to || args.direction;
        if (to === 'top') {
          await cdpEval(wc, 'window.scrollTo({ top: 0, behavior: "instant" }); window.scrollY;', false, id);
        } else if (to === 'bottom') {
          await cdpEval(wc, 'window.scrollTo({ top: document.documentElement.scrollHeight, behavior: "instant" }); window.scrollY;', false, id);
        } else {
          const dbg = await ensureDebugger(wc, id);
          const vp = await cdpEval(wc, '({ w: window.innerWidth || 800, h: window.innerHeight || 600 })', false, id).catch(() => ({ w: 800, h: 600 }));
          const amt = Math.min(5000, Math.max(50, Number(args.amount) || 500));
          const dx = args.deltaX !== undefined ? Number(args.deltaX) : (to === 'right' ? amt : to === 'left' ? -amt : 0);
          const dy = args.deltaY !== undefined ? Number(args.deltaY) : (to === 'up' ? -amt : to === 'left' || to === 'right' ? 0 : amt);
          await dbg.sendCommand('Input.dispatchMouseEvent', {
            type: 'mouseWheel',
            x: Math.max(10, Math.round((vp?.w || 800) / 2)),
            y: Math.max(10, Math.round((vp?.h || 600) / 2)),
            deltaX: dx,
            deltaY: dy,
          });
        }
        await sleep(100);
        const pos = await cdpEval(wc, '({ x: Math.round(window.scrollX), y: Math.round(window.scrollY) })', false, id);
        return { content: [{ type: 'text', text: JSON.stringify({ scrolled: true, position: pos }) }] };
      }

      case 'browser_wait': {
        const { id } = getAiWin(args.winId);
        if (args.ms === undefined && !args.selector && !args.text && !args.urlIncludes) {
          throw new Error('browser_wait requires at least one of ms, selector, text, or urlIncludes.');
        }
        const runWait = async (signal) => {
          if (args.ms !== undefined && !args.selector && !args.text && !args.urlIncludes) {
            const dur = Math.min(30000, Math.max(50, Number(args.ms) || 100));
            await sleep(dur);
            return { waitedMs: dur };
          }
          const timeoutMs = Math.min(60000, Math.max(500, Number(args.timeoutMs) || 10000));
          const deadline = Date.now() + timeoutMs;
          while (Date.now() < deadline) {
            if (signal?.aborted) return { cancelled: true };
            const { wc: curWc } = getAiWin(id);
            if (args.urlIncludes && String(curWc.getURL() || '').includes(String(args.urlIncludes))) {
              if (!args.selector && !args.text) return { matched: true, url: curWc.getURL() };
            }
            let matched = !args.selector && !args.text;
            if (!matched) {
              matched = await cdpEval(curWc, `(() => {
                const sel = ${JSON.stringify(args.selector || '')};
                const txt = ${JSON.stringify(args.text || '')};
                if (sel && !document.querySelector(sel)) return false;
                if (txt && !(document.body?.innerText || '').includes(txt)) return false;
                return true;
              })()`, false, id).catch(() => false);
            }
            const urlOk = !args.urlIncludes || String(curWc.getURL() || '').includes(String(args.urlIncludes));
            if (matched && urlOk) return { matched: true, selector: args.selector || null, text: args.text || null, url: curWc.getURL() };
            await sleep(250);
          }
          throw new Error(`Wait timed out after ${timeoutMs}ms.`);
        };

        if (args.async) {
          const ac = new AbortController();
          const task = createTask('wait', {
            status: 'running',
            clientId: client.clientId,
            clientName: client.name,
            winId: id,
            summary: `等待页面条件`,
            onCancel: () => ac.abort(),
          });
          runWait(ac.signal)
            .then(r => finishTask(task.id, ac.signal.aborted ? 'cancelled' : 'completed', r, null))
            .catch(e => finishTask(task.id, 'timeout', null, String(e?.message || e)));
          return { content: [{ type: 'text', text: JSON.stringify({ taskId: task.id, status: 'running', winId: id }) }] };
        }
        const res = await runWait(null);
        return { content: [{ type: 'text', text: JSON.stringify(res) }] };
      }

      case 'browser_screenshot': {
        const { id, wc } = getAiWin(args.winId);
        const dbg = await ensureDebugger(wc, id);
        const format = args.format === 'png' ? 'png' : 'jpeg';
        const mimeType = format === 'png' ? 'image/png' : 'image/jpeg';
        const quality = Math.min(100, Math.max(10, Number(args.quality) || 80));
        const params = { format, ...(format === 'jpeg' ? { quality } : {}) };
        if (args.fullPage) params.captureBeyondViewport = true;
        const vp = await cdpEval(wc, '({ width: window.innerWidth || 0, height: window.innerHeight || 0, devicePixelRatio: window.devicePixelRatio || 1 })', false, id)
          .catch(() => ({ width: 0, height: 0, devicePixelRatio: 1 }));
        const shot = await dbg.sendCommand('Page.captureScreenshot', params);
        if (wc.isDestroyed()) throw new Error('Window closed during screenshot.');
        let width = 0;
        let height = 0;
        try {
          if (nativeImage && typeof nativeImage.createFromBuffer === 'function' && shot?.data) {
            const sz = nativeImage.createFromBuffer(Buffer.from(shot.data, 'base64')).getSize();
            if (sz && sz.width > 0 && sz.height > 0) { width = sz.width; height = sz.height; }
          }
        } catch {}
        const dpr = Number(vp?.devicePixelRatio) || 1;
        const vpW = Number(vp?.width) || 0;
        const vpH = Number(vp?.height) || 0;
        if (!width && vpW) width = Math.round(vpW * dpr);
        if (!height && vpH) height = Math.round(vpH * dpr);
        const zoomFactor = typeof wc.getZoomFactor === 'function' ? wc.getZoomFactor() : 1;
        return {
          content: [
            { type: 'image', data: shot.data, mimeType },
            {
              type: 'text',
              text: JSON.stringify({
                winId: id,
                url: wc.getURL(),
                title: wc.getTitle(),
                format,
                mimeType,
                width,
                height,
                viewport: { width: vpW, height: vpH },
                devicePixelRatio: dpr,
                zoomFactor,
              }),
            },
          ],
        };
      }

      case 'browser_get_logs': {
        const { id, wc } = getAiWin(args.winId);
        attachConsoleHook(id, wc);
        let logs = consoleLogs.get(id) || [];
        if (args.level && args.level !== 'all') {
          const lv = args.level === 'warn' ? 'warning' : args.level;
          logs = logs.filter(l => l.level === lv || l.level === args.level);
        }
        const limit = Math.min(200, Math.max(1, Number(args.limit) || 50));
        const result = logs.slice(-limit);
        if (args.clear) consoleLogs.set(id, []);
        return { content: [{ type: 'text', text: JSON.stringify({ count: result.length, logs: result }, null, 2) }] };
      }

      case 'browser_get_network': {
        const { id, wc } = getAiWin(args.winId);
        attachConsoleHook(id, wc);
        try { await ensureDebugger(wc, id); } catch {}
        let list = (networkLogs.get(id) || []).slice();
        if (args.urlIncludes) {
          const sub = String(args.urlIncludes).toLowerCase();
          list = list.filter(r => r.url.toLowerCase().includes(sub));
        }
        if (args.method) {
          const m = String(args.method).toUpperCase();
          list = list.filter(r => r.method.toUpperCase() === m);
        }
        if (args.statusMin !== undefined) {
          const min = Number(args.statusMin);
          list = list.filter(r => r.status != null && r.status >= min);
        }
        const limit = Math.min(200, Math.max(1, Number(args.limit) || 40));
        const slice = list.slice(-limit).map(r => ({ ...r }));
        if (args.includeBody) {
          try {
            const dbg = await ensureDebugger(wc, id);
            for (const item of slice.slice(-10)) {
              try {
                const bodyRes = await dbg.sendCommand('Network.getResponseBody', { requestId: item.requestId });
                if (bodyRes && typeof bodyRes.body === 'string') {
                  item.responseBody = bodyRes.base64Encoded ? '[base64 omitted]' : bodyRes.body.slice(0, 16384);
                }
              } catch {}
            }
          } catch {}
        }
        if (args.clear) networkLogs.set(id, []);
        return { content: [{ type: 'text', text: JSON.stringify({ count: slice.length, requests: slice }, null, 2) }] };
      }

      case 'browser_intercept_network': {
        const { id, wc } = getAiWin(args.winId, { requireWrite: true, client });
        const action = args.action || 'list';
        const rules = interceptRules.get(id) || [];
        if (action === 'list') {
          return { content: [{ type: 'text', text: JSON.stringify({ count: rules.length, rules: rules.map(r => ({ id: r.id, urlPattern: r.urlPattern, block: !!r.block, hasMock: !!r.mock })) }, null, 2) }] };
        }
        if (action === 'clear') {
          interceptRules.set(id, []);
          try {
            const dbg = await ensureDebugger(wc, id);
            await dbg.sendCommand('Fetch.disable').catch(() => {});
          } catch {}
          return { content: [{ type: 'text', text: JSON.stringify({ cleared: true, winId: id }) }] };
        }
        if (action === 'add') {
          if (!args.urlPattern) throw new Error('urlPattern is required when action is "add".');
          const rule = {
            id: 'rule_' + (ruleSeq++),
            urlPattern: String(args.urlPattern),
            regex: wildcardToRegExp(args.urlPattern),
            block: !!args.block,
            mock: args.mock || null,
          };
          rules.push(rule);
          interceptRules.set(id, rules);
          try {
            const dbg = await ensureDebugger(wc, id);
            await dbg.sendCommand('Fetch.enable', { patterns: [{ urlPattern: '*' }] });
          } catch {}
          return { content: [{ type: 'text', text: JSON.stringify({ added: true, ruleId: rule.id, totalRules: rules.length }) }] };
        }
        throw new Error(`Unsupported intercept action: ${action}`);
      }

      case 'browser_eval': {
        const cfg = getConfig();
        const winIdResolved = resolveWinId(args.winId);
        const hasTemp = winIdResolved !== null && checkAndConsumeTempEvalGrant(client.clientId, winIdResolved);
        if (!hasTemp) {
          if (!client.isLegacy && !client.isMasterDerived && !hasScope(client, 'eval')) {
            throw new Error(`PERMISSION_DENIED: Client "${client.name}" lacks "eval" scope required for browser_eval.`);
          }
          if (!cfg.allowEval) {
            throw new Error(
              'browser_eval is disabled by default for security. Enable "Allow page script execution (browser_eval)" in Panvo Settings -> AI Collab, or call browser_request_eval_permission to request temporary user approval.'
            );
          }
          if (!hasScope(client, 'eval')) {
            throw new Error(`PERMISSION_DENIED: Client "${client.name}" lacks "eval" scope required for browser_eval.`);
          }
        }
        const { id, wc } = getAiWin(args.winId, { requireWrite: true, client });
        if (!args.expression) throw new Error('expression is required.');
        const val = await cdpEval(wc, String(args.expression), true, id);
        return { content: [{ type: 'text', text: JSON.stringify({ result: val }, null, 2) }] };
      }

      case 'browser_request_eval_permission': {
        const { id } = getAiWin(args.winId, { allowDuringTakeover: true });
        const reason = String(args.reason || 'AI 申请临时执行页面脚本').trim();
        const mode = args.mode === 'once' ? 'once' : 'timed';
        const durationSec = Math.min(1800, Math.max(30, Number(args.durationSec) || 300));
        const task = createTask('eval_permission', {
          clientId: client.clientId,
          clientName: client.name,
          winId: id,
          summary: `申请临时脚本权限 (${mode === 'once' ? '仅一次' : `${Math.round(durationSec / 60)}分钟`})`,
        });
        const { approvalId, promise } = createApprovalPrompt({
          kind: 'eval',
          winId: id,
          client,
          reason,
          label: mode === 'once' ? '仅允许本次执行' : `临时允许 ${Math.round(durationSec / 60)} 分钟`,
          taskId: task.id,
        });
        task.onCancel = () => resolveApproval(approvalId, 'deny');
        if (args.async !== false) {
          return {
            content: [{
              type: 'text',
              text: JSON.stringify({
                taskId: task.id,
                approvalId,
                status: 'pending',
                winId: id,
                mode,
                durationSec,
                hint: 'Eval permission request sent to user. Poll browser_task_status with taskId.',
              }, null, 2),
            }],
          };
        }
        const outcome = await promise;
        return { content: [{ type: 'text', text: JSON.stringify(outcome, null, 2) }] };
      }

      case 'browser_request_takeover': {
        const { id, t, wc } = getAiWin(args.winId, { allowDuringTakeover: true, requireWrite: true, client });
        t.humanTakeover = true;
        detachDebugger(wc);
        const reason = String(args.reason || '需要人工协助完成当前操作').trim();
        const timeoutMs = args.timeoutMs ? Math.min(600000, Math.max(15000, Number(args.timeoutMs))) : Math.min(600, Math.max(15, Number(args.timeoutSec) || 300)) * 1000;
        const takeoverId = 'tk_' + (takeoverSeq++);
        const task = createTask('takeover', {
          clientId: client.clientId,
          clientName: client.name,
          winId: id,
          summary: `人工接管：${reason.slice(0, 40)}`,
        });
        const waitPromise = new Promise(resolve => {
          const timer = setTimeout(() => {
            pendingTakeovers.delete(takeoverId);
            const cur = wins.get(id);
            if (cur && cur.aiPip) cur.humanTakeover = false;
            closeTakeoverNotification(takeoverId);
            emitToRenderer({ type: 'takeover-resolved', id: takeoverId, winId: id, status: 'timeout' });
            finishTask(task.id, 'timeout', null, `User did not respond within ${Math.round(timeoutMs / 1000)}s.`);
            sendState();
            resolve({ status: 'timeout', note: `User did not respond within ${Math.round(timeoutMs / 1000)}s.` });
          }, timeoutMs);
          pendingTakeovers.set(takeoverId, { id: takeoverId, taskId: task.id, winId: id, reason, createdAt: Date.now(), resolve, timer });
          task.onCancel = () => {
            clearTimeout(timer);
            pendingTakeovers.delete(takeoverId);
            const cur = wins.get(id);
            if (cur) cur.humanTakeover = false;
            closeTakeoverNotification(takeoverId);
            emitToRenderer({ type: 'takeover-resolved', id: takeoverId, winId: id, status: 'cancelled' });
            resolve({ status: 'cancelled' });
          };
          emitToRenderer({
            type: 'takeover-requested',
            id: takeoverId,
            taskId: task.id,
            winId: id,
            clientName: client.name,
            reason,
            url: t.url || '',
            title: t.title || 'AI 窗口',
            timeoutSec: Math.round(timeoutMs / 1000),
          });
          const mainWin = getMainWin();
          if (Notification.isSupported()) {
            try {
              const lang = getStore()?.settings?.language || 'zh-CN';
              const n = new Notification({
                title: lang === 'en-US' ? `Panvo · ${client.name} Requests Takeover` : (lang === 'zh-TW' ? `Panvo · ${client.name} 請求人工接管` : `Panvo · ${client.name} 请求人工接管`),
                subtitle: t.title || (lang === 'en-US' ? 'AI Collab Window' : (lang === 'zh-TW' ? 'AI 協同視窗' : 'AI 协同窗口')),
                body: reason,
                ...(process.platform === 'darwin' ? {
                  actions: [
                    { type: 'button', text: lang === 'en-US' ? 'Take Over' : '前往接管' },
                    { type: 'button', text: lang === 'en-US' ? 'Done, Return to AI' : (lang === 'zh-TW' ? '已完成，交還 AI' : '已完成，交还 AI') },
                  ],
                  closeButtonText: lang === 'en-US' ? 'Close' : (lang === 'zh-TW' ? '關閉' : '关闭'),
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
              if (mainWin && !mainWin.isDestroyed() && !mainWin.isFocused()) appRef?.dock?.bounce?.('informational');
            } catch {}
          }
          sendState();
        });

        const useAsync = args.async !== undefined ? !!args.async : !isLegacyTakeover;
        if (useAsync) {
          return {
            content: [{
              type: 'text',
              text: JSON.stringify({
                taskId: task.id,
                takeoverId,
                status: 'pending',
                winId: id,
                reason,
                hint: 'Window handed to user. Poll browser_task_status with taskId until status === "completed".',
              }, null, 2),
            }],
          };
        }
        const result = await waitPromise;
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

      case 'browser_task_status': {
        if (!args.taskId) {
          const recent = [...tasks.values()].slice(-20).map(serializeTask);
          return { content: [{ type: 'text', text: JSON.stringify({ tasks: recent }, null, 2) }] };
        }
        const task = tasks.get(String(args.taskId));
        if (!task) throw new Error(`Task "${args.taskId}" not found.`);
        await waitTaskChange(task, args.waitMs || 0);
        return { content: [{ type: 'text', text: JSON.stringify(serializeTask(task), null, 2) }] };
      }

      case 'browser_task_cancel': {
        const task = tasks.get(String(args.taskId || ''));
        if (!task) throw new Error(`Task "${args.taskId}" not found.`);
        if (['pending', 'running'].includes(task.status)) {
          try { if (typeof task.onCancel === 'function') task.onCancel(); } catch {}
          finishTask(task.id, 'cancelled', null, 'Cancelled by AI client.');
        }
        return { content: [{ type: 'text', text: JSON.stringify(serializeTask(task), null, 2) }] };
      }

      case 'browser_start_recording': {
        const { id, wc } = getAiWin(args.winId, { requireWrite: true, client });
        if (activeRecordings.has(id)) {
          return { content: [{ type: 'text', text: JSON.stringify({ recording: true, winId: id, name: activeRecordings.get(id).name, alreadyActive: true }) }] };
        }
        const recName = String(args.name || `rec_${Date.now()}`).trim().slice(0, 60);
        const startUrl = typeof wc.getURL === 'function' ? wc.getURL() : '';
        const rec = {
          name: recName,
          startedAt: Date.now(),
          steps: (startUrl && !startUrl.startsWith('about:')) ? [{ type: 'navigate', url: startUrl, ts: Date.now() }] : [],
          timer: null,
        };
        await wc.executeJavaScript(buildRecorderInjectScript(), true).catch(() => {});
        rec.timer = setInterval(async () => {
          if (wc.isDestroyed()) return;
          try {
            const evs = await wc.executeJavaScript('window.__panvoRecDrain ? window.__panvoRecDrain() : []', true);
            if (Array.isArray(evs) && evs.length) rec.steps.push(...evs);
          } catch {}
        }, 250);
        if (rec.timer.unref) rec.timer.unref();
        activeRecordings.set(id, rec);
        emitToRenderer({ type: 'recording-state', winId: id, recording: true, name: recName });
        return { content: [{ type: 'text', text: JSON.stringify({ recording: true, winId: id, name: recName }) }] };
      }

      case 'browser_stop_recording': {
        const { id, wc } = getAiWin(args.winId, { allowDuringTakeover: true, requireWrite: true, client });
        const rec = activeRecordings.get(id);
        if (!rec) throw new Error(`Window #${id} is not currently recording.`);
        clearInterval(rec.timer);
        activeRecordings.delete(id);
        try {
          const tail = await wc.executeJavaScript('window.__panvoRecCleanup ? window.__panvoRecCleanup() : []', true);
          if (Array.isArray(tail) && tail.length) rec.steps.push(...tail);
        } catch {}
        const normUrl = (u) => {
          try {
            const p = new URL(String(u || ''));
            if (p.pathname.length > 1 && p.pathname.endsWith('/')) p.pathname = p.pathname.slice(0, -1);
            return p.href;
          } catch { return String(u || '').trim(); }
        };
        // Sort steps chronologically (draining page events on stop/poll can arrive after main-process did-navigate)
        const indexed = rec.steps.map((st, idx) => ({ st, idx }));
        indexed.sort((a, b) => {
          const dt = (a.st.ts || 0) - (b.st.ts || 0);
          if (dt !== 0) return dt;
          if (a.idx === 0) return -1;
          if (b.idx === 0) return 1;
          const aNav = a.st.type === 'navigate';
          const bNav = b.st.type === 'navigate';
          if (aNav !== bNav) {
            const nav = aNav ? a.st : b.st;
            const other = aNav ? b.st : a.st;
            if (other.url && normUrl(other.url) !== normUrl(nav.url)) return aNav ? 1 : -1;
          }
          return a.idx - b.idx;
        });
        const cleaned = [];
        for (const { st } of indexed) {
          if (st.type === 'navigate') {
            const prev = cleaned[cleaned.length - 1];
            if (prev && prev.type === 'navigate' && normUrl(prev.url) === normUrl(st.url)) continue;
            if (prev && (prev.type === 'click' || prev.type === 'key') && Math.abs((st.ts || 0) - (prev.ts || 0)) < 2500) continue;
          }
          cleaned.push(st);
        }
        rec.steps = cleaned;
        const saveName = String(args.name || rec.name).trim().slice(0, 60);
        const cfg = getConfig();
        cfg.recordings[saveName] = { name: saveName, savedAt: Date.now(), steps: rec.steps };
        // Keep max 30 recordings
        const rKeys = Object.keys(cfg.recordings);
        if (rKeys.length > 30) delete cfg.recordings[rKeys[0]];
        saveStore();
        emitToRenderer({ type: 'recording-state', winId: id, recording: false, name: saveName, stepCount: rec.steps.length });
        return { content: [{ type: 'text', text: JSON.stringify({ saved: true, name: saveName, stepCount: rec.steps.length, steps: rec.steps }, null, 2) }] };
      }

      case 'browser_replay_recording': {
        const { id, wc } = getAiWin(args.winId, { requireWrite: true, client });
        const cfg = getConfig();
        if (!args.name && !Array.isArray(args.steps)) {
          const list = Object.values(cfg.recordings || {}).map(r => ({ name: r.name, stepCount: r.steps?.length || 0, savedAt: r.savedAt }));
          return { content: [{ type: 'text', text: JSON.stringify({ recordings: list }, null, 2) }] };
        }
        const steps = Array.isArray(args.steps) ? args.steps : cfg.recordings?.[String(args.name)]?.steps;
        if (!Array.isArray(steps) || !steps.length) throw new Error(`Recording "${args.name}" not found or empty.`);
        const delayMs = Math.min(3000, Math.max(50, Number(args.stepDelayMs) || 350));
        const vars = args.variables || {};
        const executed = [];

        const buildResolveLocatorExpr = (loc) => `(() => {
          const loc = ${JSON.stringify(loc || {})};
          const esc = s => String(s).split('\\\\').join('\\\\\\\\').split('"').join('\\\\"');
          let el = null;
          if (loc.testId) el = document.querySelector('[data-testid="' + esc(loc.testId) + '"]');
          if (!el && loc.id) el = document.getElementById(String(loc.id));
          if (!el && loc.css) {
            try {
              const list = document.querySelectorAll(loc.css);
              const idx = Number.isInteger(loc.nth) && loc.nth >= 0 ? loc.nth : 0;
              el = list[idx] || list[0] || null;
            } catch {}
          }
          if (!el && loc.ariaLabel) el = document.querySelector('[aria-label="' + esc(loc.ariaLabel) + '"]');
          if (!el && loc.name) {
            if (loc.valueAttr !== undefined && loc.valueAttr !== null && loc.valueAttr !== '') {
              el = document.querySelector('[name="' + esc(loc.name) + '"][value="' + esc(loc.valueAttr) + '"]');
            }
            if (!el) {
              const list = document.querySelectorAll('[name="' + esc(loc.name) + '"]');
              const idx = Number.isInteger(loc.nth) && loc.nth >= 0 ? loc.nth : 0;
              el = list[idx] || list[0] || null;
            }
          }
          if (!el && loc.placeholder) el = document.querySelector('[placeholder="' + esc(loc.placeholder) + '"]');
          if (!el && loc.labelText) {
            const wantL = String(loc.labelText).replace(/\\s+/g, ' ').trim();
            for (const lb of document.querySelectorAll('label')) {
              if ((lb.innerText || '').replace(/\\s+/g, ' ').trim() === wantL) {
                if (lb.htmlFor) el = document.getElementById(lb.htmlFor);
                if (!el) el = lb.querySelector('input,textarea,select');
                if (el) break;
              }
            }
          }
          if (!el && loc.text) {
            const want = String(loc.text).replace(/\\s+/g, ' ').trim();
            const all = document.querySelectorAll('a,button,input,textarea,select,label,[role="button"],[role="link"],[role="tab"],[role="menuitem"]');
            for (const n of all) {
              if ((n.innerText || n.value || n.getAttribute('aria-label') || '').replace(/\\s+/g, ' ').trim() === want) { el = n; break; }
            }
            if (!el && want.length >= 2) {
              for (const n of all) {
                if ((n.innerText || n.value || '').replace(/\\s+/g, ' ').trim().includes(want)) { el = n; break; }
              }
            }
          }
          return el;
        })()`;

        const findLocatorPt = async (loc, waitTimeoutMs = 3000) => {
          const deadline = Date.now() + waitTimeoutMs;
          while (Date.now() <= deadline) {
            const pt = await cdpEval(wc, `(() => {
              const el = ${buildResolveLocatorExpr(loc)};
              if (!el) return null;
              el.scrollIntoView({ block: 'center', inline: 'center' });
              const r = el.getBoundingClientRect();
              if (r.width === 0 && r.height === 0) return null;
              return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
            })()`, false, id);
            if (pt) return pt;
            await sleep(200);
          }
          return null;
        };

        const applySelectOrChange = async (loc, rawValue, checkedVal, waitTimeoutMs = 3000) => {
          const deadline = Date.now() + waitTimeoutMs;
          while (Date.now() <= deadline) {
            const res = await cdpEval(wc, `(() => {
              const el = ${buildResolveLocatorExpr(loc)};
              if (!el) return null;
              el.scrollIntoView({ block: 'center', inline: 'center' });
              const tag = (el.tagName || '').toLowerCase();
              const t = (el.type || '').toLowerCase();
              if (tag === 'input' && (t === 'checkbox' || t === 'radio')) {
                const want = ${typeof checkedVal === 'boolean' ? JSON.stringify(checkedVal) : 'true'};
                el.checked = want;
              } else {
                el.value = ${JSON.stringify(String(rawValue ?? ''))};
              }
              el.dispatchEvent(new Event('input', { bubbles: true }));
              el.dispatchEvent(new Event('change', { bubbles: true }));
              return { ok: true };
            })()`, false, id);
            if (res && res.ok) return true;
            await sleep(200);
          }
          return false;
        };

        let failedStep = null;
        for (let i = 0; i < steps.length; i++) {
          const st = steps[i];
          if (st.type === 'navigate' && st.url) {
            const u = validateAiUrl(substituteVars(st.url, vars));
            if (wc.getURL() !== u) {
              const loadP = waitForPageLoad(wc, 15000, null, id);
              await wc.loadURL(u).catch(() => {});
              await loadP;
            }
            executed.push({ index: i, type: 'navigate', ok: true });
          } else if (st.type === 'click') {
            const pt = await findLocatorPt(st.locator);
            if (!pt) { failedStep = { index: i, type: 'click', ok: false, error: 'Element not found', locator: st.locator }; executed.push(failedStep); break; }
            await dispatchMouseClick(wc, pt.x, pt.y, 'left', 1, id);
            executed.push({ index: i, type: 'click', ok: true });
          } else if (st.type === 'type' || st.type === 'input') {
            const pt = await findLocatorPt(st.locator);
            if (!pt) { failedStep = { index: i, type: st.type, ok: false, error: 'Element not found', locator: st.locator }; executed.push(failedStep); break; }
            await dispatchMouseClick(wc, pt.x, pt.y, 'left', 1, id);
            await clearFocusedInput(wc, id);
            const val = substituteVars(String(st.value ?? st.text ?? ''), vars);
            const dbg = await ensureDebugger(wc, id);
            if (val) await dbg.sendCommand('Input.insertText', { text: val });
            executed.push({ index: i, type: st.type, ok: true });
          } else if (st.type === 'select' || st.type === 'change') {
            const val = substituteVars(String(st.value ?? ''), vars);
            const applied = await applySelectOrChange(st.locator, val, st.checked);
            if (!applied) { failedStep = { index: i, type: st.type, ok: false, error: 'Element not found', locator: st.locator }; executed.push(failedStep); break; }
            executed.push({ index: i, type: st.type, ok: true });
          } else if (st.type === 'key' && st.key) {
            await dispatchKey(wc, st.key, [], id);
            executed.push({ index: i, type: 'key', ok: true });
          } else {
            failedStep = { index: i, type: st.type || 'unknown', ok: false, error: `Unsupported step type: ${st.type}` };
            executed.push(failedStep);
            break;
          }
          await sleep(delayMs);
        }
        const completedSteps = executed.filter(e => e.ok).length;
        const ok = !failedStep && completedSteps === steps.length;
        return {
          ...(ok ? {} : { isError: true }),
          content: [{
            type: 'text',
            text: JSON.stringify({ ok, replayed: ok, completedSteps, totalSteps: steps.length, ...(failedStep ? { failedStep } : {}), executed }, null, 2),
          }],
        };
      }

      case 'browser_subscribe_changes': {
        const action = args.action || 'subscribe';
        if (action === 'list') {
          const list = [...subscriptions.values()].map(s => ({ subId: s.id, winId: s.winId, events: [...s.events], queued: s.queue.length }));
          return { content: [{ type: 'text', text: JSON.stringify({ subscriptions: list }, null, 2) }] };
        }
        if (action === 'unsubscribe') {
          const sub = subscriptions.get(String(args.subId || ''));
          if (sub) {
            if (sub.domTimer) clearInterval(sub.domTimer);
            subscriptions.delete(sub.id);
          }
          return { content: [{ type: 'text', text: JSON.stringify({ unsubscribed: !!sub, subId: args.subId }) }] };
        }
        const { id, wc } = getAiWin(args.winId);
        attachConsoleHook(id, wc);
        const evs = new Set(Array.isArray(args.events) && args.events.length ? args.events : ['url', 'title', 'load', 'dom', 'console', 'network', 'download', 'takeover']);
        const subId = 'sub_' + (subSeq++);
        const sub = { id: subId, winId: id, clientId: client.clientId, events: evs, queue: [], waiters: [], domTimer: null };
        if (evs.has('network') || evs.has('*')) {
          ensureDebugger(wc, id).catch(() => {});
        }
        if (evs.has('dom') || evs.has('*')) {
          wc.executeJavaScript(buildMutationObserverScript(), true).catch(() => {});
          sub.domTimer = setInterval(async () => {
            if (wc.isDestroyed()) return;
            try {
              const delta = await wc.executeJavaScript('window.__panvoDomObsDrain ? window.__panvoDomObsDrain() : null', true);
              if (!delta) return;
              if (Array.isArray(delta.formEvents) && delta.formEvents.length) {
                for (const fe of delta.formEvents) {
                  publishPageEvent(id, 'dom', {
                    kind: fe.event === 'input' ? 'form_input' : 'form_change',
                    target: fe.target,
                    inputType: fe.inputType,
                    ...(fe.checked !== undefined ? { checked: fe.checked } : { valueLen: fe.valueLen }),
                    sample: fe.sample || '',
                  });
                }
              }
              if (delta.count > 0) {
                const samples = Array.isArray(delta.samples) && delta.samples.length ? delta.samples : (delta.sample ? [delta.sample] : []);
                publishPageEvent(id, 'dom', { kind: 'mutation', mutationCount: delta.count, sample: delta.sample || '', samples });
              }
            } catch {}
          }, 400);
          if (sub.domTimer.unref) sub.domTimer.unref();
        }
        subscriptions.set(subId, sub);
        return { content: [{ type: 'text', text: JSON.stringify({ subId, winId: id, events: [...evs], sseEndpoint: `GET http://${LOCAL_HOST}:${runningPort || getConfig().port}/mcp` }, null, 2) }] };
      }

      case 'browser_poll_events': {
        const subId = args.subId ? String(args.subId) : null;
        const winIdFilter = args.winId !== undefined ? resolveWinId(args.winId) : null;
        const targetSubs = subId
          ? (subscriptions.has(subId) ? [subscriptions.get(subId)] : [])
          : [...subscriptions.values()].filter(s => winIdFilter === null || s.winId === winIdFilter);
        if (!targetSubs.length) {
          return { content: [{ type: 'text', text: JSON.stringify({ events: [], note: 'No matching active subscriptions.' }) }] };
        }
        const drain = () => {
          const out = [];
          for (const s of targetSubs) {
            if (s.queue.length) out.push(...s.queue.splice(0, s.queue.length));
          }
          return out;
        };
        let events = drain();
        const waitMs = Math.min(15000, Math.max(0, Number(args.waitMs) || 0));
        if (!events.length && waitMs > 0) {
          await new Promise(resolve => {
            const timer = setTimeout(() => { cleanup(); resolve(); }, waitMs);
            const onEv = () => { cleanup(); resolve(); };
            const cleanup = () => {
              clearTimeout(timer);
              for (const s of targetSubs) {
                const idx = s.waiters.indexOf(onEv);
                if (idx >= 0) s.waiters.splice(idx, 1);
              }
            };
            for (const s of targetSubs) s.waiters.push(onEv);
          });
          events = drain();
        }
        return { content: [{ type: 'text', text: JSON.stringify({ count: events.length, events }, null, 2) }] };
      }

      case 'browser_list_downloads': {
        const winIdFilter = args.winId !== undefined ? resolveWinId(args.winId) : null;
        const limit = Math.min(100, Math.max(1, Number(args.limit) || 20));
        let list = aiDownloads.slice();
        if (winIdFilter !== null) list = list.filter(d => d.winId === winIdFilter);
        return { content: [{ type: 'text', text: JSON.stringify({ count: Math.min(limit, list.length), downloads: list.slice(0, limit) }, null, 2) }] };
      }

      case 'browser_get_audit_logs': {
        const limit = Math.min(200, Math.max(1, Number(args.limit) || 50));
        const winIdFilter = args.winId !== undefined ? resolveWinId(args.winId) : null;
        let list = auditLogs.slice();
        if (args.clientName) {
          const q = String(args.clientName).toLowerCase();
          list = list.filter(l => String(l.clientName || '').toLowerCase().includes(q));
        }
        if (winIdFilter !== null) list = list.filter(l => l.winId === winIdFilter);
        if (args.tool) list = list.filter(l => l.tool === args.tool);
        return { content: [{ type: 'text', text: JSON.stringify({ count: Math.min(limit, list.length), logs: list.slice(-limit) }, null, 2) }] };
      }

      default:
        throw new Error(`Unknown tool: ${name}`);
    }
  }

  async function handleJsonRpc(msg, clientCtx = null) {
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
            serverInfo: { name: 'panvo-mcp', version: resolveMcpServerVersion(appRef) },
          },
        };
      }
      if (method === 'ping') return { jsonrpc: '2.0', id, result: {} };
      if (method === 'tools/list') return { jsonrpc: '2.0', id, result: { tools: TOOL_DEFINITIONS } };
      if (method === 'tools/call') {
        const toolName = params?.name;
        const toolArgs = params?.arguments || {};
        try {
          const toolResult = await handleToolCall(toolName, toolArgs, clientCtx);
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
      req.on('end', () => { if (!tooLarge) resolve(Buffer.concat(chunks).toString('utf8')); });
      req.on('error', err => { if (!tooLarge) reject(err); });
    });
  }

  function setCorsHeaders(req, res) {
    const origin = req.headers.origin;
    if (origin && isLocalOrigin(origin)) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-Panvo-Token, X-Cayo-Token, Mcp-Session-Id, X-Panvo-Client, X-MCP-Client, X-Panvo-Bridge-Id');
      res.setHeader('Access-Control-Expose-Headers', 'Mcp-Session-Id');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, DELETE, OPTIONS');
    }
  }

  async function start() {
    const cfg = getConfig();
    if (!cfg.enabled) {
      await stop();
      return getStatus();
    }
    if (server && runningPort === cfg.port) return getStatus();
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
        if (req.method === 'OPTIONS') { res.writeHead(204); res.end(); return; }
        if (req.method === 'GET' && urlPath === '/health') {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ ok: true, service: 'panvo-mcp', version: resolveMcpServerVersion(appRef), port: runningPort, aiWindowCount: listAiWindows().length }));
          return;
        }
        if (urlPath !== '/mcp') {
          res.writeHead(404, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'Not Found' }));
          return;
        }
        const clientCtx = authenticateRequest(req);
        if (!clientCtx) {
          res.writeHead(401, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'Unauthorized: invalid or missing Bearer token' }));
          return;
        }
        if (req.method === 'GET') {
          // Real-time SSE stream for subscribed page-change events
          res.writeHead(200, {
            'Content-Type': 'text/event-stream',
            'Cache-Control': 'no-cache',
            Connection: 'keep-alive',
          });
          res.write(`event: connected\ndata: ${JSON.stringify({ clientId: clientCtx.clientId, clientName: clientCtx.name })}\n\n`);
          const heartbeat = setInterval(() => {
            try { res.write(': keepalive\n\n'); } catch {}
          }, 25000);
          if (heartbeat.unref) heartbeat.unref();
          const entry = { res, clientId: clientCtx.clientId, heartbeat };
          sseClients.add(entry);
          req.on('close', () => { clearInterval(heartbeat); sseClients.delete(entry); });
          return;
        }
        if (req.method === 'DELETE') {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ ok: true }));
          return;
        }
        if (req.method !== 'POST') {
          res.writeHead(405, { 'Content-Type': 'application/json', Allow: 'GET, POST, DELETE, OPTIONS' });
          res.end(JSON.stringify({ error: 'Method Not Allowed' }));
          return;
        }
        try {
          const raw = await readBody(req);
          const payload = JSON.parse(raw || '{}');
          let activeCtx = clientCtx;
          const extraHeaders = {};
          const msgs = Array.isArray(payload) ? payload : [payload];
          const initMsg = msgs.find(m => m && m.method === 'initialize');
          if (initMsg) {
            const { sessionId, clientCtx: boundCtx } = bindMcpSession(clientCtx, req, initMsg.params?.clientInfo?.name || '');
            activeCtx = boundCtx;
            extraHeaders['Mcp-Session-Id'] = sessionId;
          }
          if (Array.isArray(payload)) {
            const responses = [];
            for (const msg of payload) {
              const r = await handleJsonRpc(msg, activeCtx);
              if (r) responses.push(r);
            }
            if (!responses.length) { res.writeHead(202, extraHeaders); res.end(); return; }
            res.writeHead(200, { 'Content-Type': 'application/json', ...extraHeaders });
            res.end(JSON.stringify(responses));
          } else {
            const response = await handleJsonRpc(payload, activeCtx);
            if (!response) { res.writeHead(202, extraHeaders); res.end(); return; }
            res.writeHead(200, { 'Content-Type': 'application/json', ...extraHeaders });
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
    networkLogs.delete(id);
    interceptRules.delete(id);
    lastSnapshots.delete(id);
    const rec = activeRecordings.get(id);
    if (rec) { clearInterval(rec.timer); activeRecordings.delete(id); }
    for (const [subId, sub] of subscriptions.entries()) {
      if (sub.winId === id) {
        if (sub.domTimer) clearInterval(sub.domTimer);
        subscriptions.delete(subId);
      }
    }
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
      if (item.taskId) finishTask(item.taskId, 'cancelled', null, 'AI window was closed.');
      item.resolve({ status: 'window_closed', note: 'AI window was closed.' });
      emitToRenderer({ type: 'takeover-resolved', id: tid, winId: id, status: 'window_closed' });
    }
    for (const [aid, item] of pendingApprovals.entries()) {
      if (item.winId !== id) continue;
      clearTimeout(item.timer);
      pendingApprovals.delete(aid);
      closeTakeoverNotification(aid);
      finishTask(item.taskId, 'cancelled', null, 'AI window was closed.');
      item.resolve({ status: 'window_closed', approved: false });
      emitToRenderer({ type: 'approval-resolved', id: aid, winId: id, kind: item.kind, status: 'window_closed' });
    }
  }

  function stop() {
    return new Promise(resolve => {
      for (const c of sseClients) {
        clearInterval(c.heartbeat);
        try { c.res.end(); } catch {}
      }
      sseClients.clear();
      for (const [tid, item] of pendingTakeovers.entries()) {
        clearTimeout(item.timer);
        pendingTakeovers.delete(tid);
        const cur = wins.get(item.winId);
        if (cur) cur.humanTakeover = false;
        closeTakeoverNotification(tid);
        if (item.taskId) finishTask(item.taskId, 'cancelled', null, 'MCP server stopped.');
        item.resolve({ status: 'server_stopped', note: 'MCP server stopped.' });
        emitToRenderer({ type: 'takeover-resolved', id: tid, winId: item.winId, status: 'server_stopped' });
      }
      for (const [aid, item] of pendingApprovals.entries()) {
        clearTimeout(item.timer);
        pendingApprovals.delete(aid);
        closeTakeoverNotification(aid);
        finishTask(item.taskId, 'cancelled', null, 'MCP server stopped.');
        item.resolve({ status: 'server_stopped', approved: false });
      }
      if (!server) { runningPort = null; return resolve(); }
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
      if (!t.aiPip || isPrivacyLocked(id, t) || activeRecordings.has(id)) continue;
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
    if (typeof patch.allowEval === 'boolean') cfg.allowEval = patch.allowEval;
    if (typeof patch.confirmDangerousActions === 'boolean') cfg.confirmDangerousActions = patch.confirmDangerousActions;
    if (typeof patch.aiDownloadDir === 'string') cfg.aiDownloadDir = patch.aiDownloadDir.trim();
    saveStore();
    if (cfg.enabled !== prevEnabled || cfg.port !== prevPort || (cfg.enabled && !server)) {
      if (cfg.enabled) { await start(); ensureIdleSweep(); } else { stopIdleSweep(); await stop(); }
    } else if (cfg.enabled) {
      ensureIdleSweep();
    }
    return getStatus();
  }

  // --- Multi-AI Client Token Management ---
  function addClient({ name, scopes = ['read', 'interact', 'network', 'downloads'] } = {}) {
    const cfg = getConfig();
    const cleanName = String(name || 'AI Client').trim().slice(0, 32) || 'AI Client';
    let slug = slugifyClient(cleanName);
    let n = 1;
    while (cfg.clients.some(c => c.slug === slug)) slug = `${slugifyClient(cleanName)}_${n++}`;
    const validScopes = (Array.isArray(scopes) ? scopes : []).filter(s => ALL_SCOPES.includes(s));
    const entry = {
      id: 'cli_' + crypto.randomBytes(6).toString('hex'),
      name: cleanName,
      slug,
      partition: 'persist:ai_' + slug,
      token: generateToken(`panvo_${slug}_`),
      scopes: validScopes.length ? validScopes : ['read', 'interact'],
      enabled: true,
      color: CLIENT_COLORS[(cfg.clients.length + 1) % CLIENT_COLORS.length],
      createdAt: Date.now(),
    };
    cfg.clients.push(entry);
    saveStore();
    return { ok: true, client: entry, status: getStatus() };
  }

  function updateClient(clientId, patch = {}) {
    const cfg = getConfig();
    const c = cfg.clients.find(x => x.id === clientId);
    if (!c) return { ok: false, error: 'Client not found' };
    if (typeof patch.name === 'string' && patch.name.trim()) c.name = patch.name.trim().slice(0, 32);
    if (typeof patch.enabled === 'boolean') c.enabled = patch.enabled;
    if (Array.isArray(patch.scopes)) {
      const valid = patch.scopes.filter(s => ALL_SCOPES.includes(s));
      if (valid.length) c.scopes = valid;
    }
    if (patch.regenToken) c.token = generateToken(`panvo_${c.slug}_`);
    saveStore();
    return { ok: true, client: c, status: getStatus() };
  }

  function deleteClient(clientId) {
    const cfg = getConfig();
    const before = cfg.clients.length;
    cfg.clients = cfg.clients.filter(x => x.id !== clientId);
    saveStore();
    return { ok: cfg.clients.length < before, status: getStatus() };
  }

  function releaseWindowOwnership(winId) {
    const t = wins.get(Number(winId));
    if (!t || !t.aiManaged) return { ok: false };
    t.aiOwnerClientId = null;
    t.aiOwnerClientName = null;
    emitToRenderer({ type: 'ai-window-updated', winId: Number(winId), alias: t.aiAlias || null, ownerClientName: null });
    sendState();
    return { ok: true, status: getStatus() };
  }

  function regenerateToken() {
    const cfg = getConfig();
    cfg.token = generateToken();
    saveStore();
    return getStatus();
  }

  async function clearAiContainerData(partition = AI_PARTITION) {
    const ses = session.fromPartition(partition || AI_PARTITION);
    await ses.clearStorageData();
    await ses.clearCache();
    return { ok: true };
  }

  function getAuditLogs(filter = {}) {
    const limit = Math.min(200, Math.max(1, Number(filter.limit) || 80));
    let list = auditLogs.slice();
    if (filter.clientId) list = list.filter(x => x.clientId === filter.clientId);
    if (filter.clientName) {
      const q = String(filter.clientName).toLowerCase();
      list = list.filter(x => String(x.clientName || '').toLowerCase().includes(q));
    }
    return list.slice(-limit).reverse();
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
      confirmDangerousActions: cfg.confirmDangerousActions !== false,
      aiDownloadDir: cfg.aiDownloadDir || defaultAiDownloadBaseDir(),
      token: cfg.token,
      clients: cfg.clients || [],
      recordings: Object.values(cfg.recordings || {}).map(r => ({ name: r.name, stepCount: r.steps?.length || 0, savedAt: r.savedAt })),
      endpoint: `http://${LOCAL_HOST}:${activePort}/mcp`,
      bridgePath: path.join(__dirname, 'panvo-mcp-bridge.js'),
      nodePath: process.execPath,
      lastError,
      aiWindows: listAiWindows(),
      pendingTakeovers: [...pendingTakeovers.values()].map(x => ({ id: x.id, taskId: x.taskId, winId: x.winId, reason: x.reason, createdAt: x.createdAt })),
      pendingApprovals: [...pendingApprovals.values()].map(x => ({ id: x.id, taskId: x.taskId, kind: x.kind, winId: x.winId, clientName: x.clientName, reason: x.reason, label: x.label, createdAt: x.createdAt })),
      recentDownloads: aiDownloads.slice(0, 10),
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
    addClient,
    updateClient,
    deleteClient,
    releaseWindowOwnership,
    resolveTakeover,
    resolveApproval,
    handleAiDownload,
    getAuditLogs,
    setAiWindowMode,
    listAiWindows,
    onWindowClosed,
    handleJsonRpc,
    authenticateRequest,
    checkAuth,
  };
}

module.exports = { createMcpManager, AI_PARTITION, DEFAULT_PORT };

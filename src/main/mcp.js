// Panvo — 内置本地 MCP Server + 多 AI 隔离容器自动化引擎（零第三方依赖）
// 1. 仅监听 127.0.0.1，支持主 Token 与多 AI 分级 Token 鉴权，拒绝非本地 Origin（见 mcp-auth.js）
// 2. 多 AI 独立持久化容器（默认 persist:cayo_ai_agent，多 AI 按 persist:ai_<slug> 隔离）与窗口归属锁
// 3. 无障碍树 + 稳定 ref 快照与 diff、异步任务队列、粘贴工具、网络日志/拦截（mcp-network.js）、
//    操作录制回放（mcp-replay.js）、临时 eval 权限申请、危险操作二次确认、页面变化订阅 (SSE/轮询)、
//    AI 下载管理、实时 HUD 字幕

const http = require('http');
const path = require('path');
const fs = require('fs');
const os = require('os');
const { fileURLToPath } = require('url');
const logger = require('./logger');
const { validateAiUrl: _validateAiUrl, localPathToFileUrl } = require('./utils');
const electron = require('electron');
const { app, session, Notification, nativeImage } = electron;
const { TOOL_DEFINITIONS, TOOL_SCOPES, WRITE_TOOLS, LOCAL_EXEC_TOOLS, TOOL_PERMISSION_STATES, TOOL_PERMISSION_GROUPS, DEFAULT_TOOL_PERMISSIONS, formatHudAction, formatActionResultSummary } = require('./mcp-tools');
const {
  expandHome,
  normalizeAllowedFolders,
  resolveWorkspaceTargetPath,
  resolveAndGuardCwd,
  checkSensitivePath,
  checkAllowedFolders,
  classifyToolCallRisk,
  scrubSecrets,
  runShell,
  runCode,
  runWorkspaceFile,
} = require('./agent-exec');
const { captureAxSnapshot, detectVisibleModal, getDomEpoch, probePageState, diffSnapshots, resolveRefPoint, focusRefNode, isDangerousAction } = require('./mcp-ax');
const { buildMutationObserverScript } = require('./mcp-recorder');
const { showMuseHud, showMuseTakeoverHud, hideMuseHud, syncAiPipWheelGuard, syncMuseHudOnLoad, withAiCdpInputBypass, withMuseHudHidden } = require('./muse-hud');
const { shouldDetachDebuggerForUrl, ANTI_BOT_CDP_BLOCKED_ERR } = require('./anti-bot');
const {
  AI_PARTITION,
  LOCAL_HOST,
  DEFAULT_PORT,
  CLIENT_COLORS,
  resolveMcpServerVersion,
  generateToken,
  isLocalOrigin,
  isLocalHostHeader,
  createMcpAuth,
} = require('./mcp-auth');
const { createMcpNetwork } = require('./mcp-network');
const { createMcpReplay } = require('./mcp-replay');
const { createActionCache } = require('./mcp-action-cache');
const { createWindowSurface } = require('./window-surface');
const { createAiNotify } = require('./ai-notify');

const SUPPORTED_PROTOCOLS = ['2025-03-26', '2025-06-18', '2024-11-05'];
const SAVED_WINDOW_TTL_MS = 24 * 60 * 60 * 1000;
const DEFAULT_RESTORE_LIMIT = 3;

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
    raiseSystemOverlays,
    syncAiHudPill,
    destroyAiHudPill,
    hasFocusedExtPopup,
    onAiAlertEvent,
  } = deps;
  const appRef = appDep || app;

  let server = null;
  let runningPort = null;
  let lastError = '';

  const consoleLogs = new Map();      // winId -> [{ level, message, sourceId, line, timestamp }]
  const lastSnapshots = new Map();    // winId -> snapshot
  const subscriptions = new Map();    // subId -> { id, winId, clientId, events: Set, queue: [], waiters: [], domTimer }
  const sseClients = new Set();       // { res, clientId, heartbeat }
  const auditLogs = [];               // ring buffer max 500

  const tasks = new Map();            // taskId -> { id, kind, status, clientId, clientName, winId, createdAt, updatedAt, result, error, waiters, onCancel }
  const pendingTakeovers = new Map(); // takeoverId -> { id, taskId, winId, reason, createdAt, locationBeforeTakeover, resolve, timer }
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

  const TOOL_LABEL_MAP = new Map();
  for (const grp of TOOL_PERMISSION_GROUPS) {
    for (const item of grp.tools) TOOL_LABEL_MAP.set(item.name, item.label);
  }

  function resolveClientProfileId(client, winId = null) {
    if (client && typeof client.profileId === 'string' && client.profileId.trim()) {
      return client.profileId.trim();
    }
    if (winId != null) {
      const tw = wins.get(winId);
      if (tw && typeof tw.profileId === 'string' && tw.profileId.trim()) return tw.profileId.trim();
    }
    if (client && client.clientId) {
      const profiles = Array.isArray(getStore()?.profiles) ? getStore().profiles : [];
      const hit = profiles.find(p => p && p.ownerClientId === client.clientId);
      if (hit && hit.id) return hit.id;
    }
    return '';
  }

  function getEffectiveToolPermission(toolName, profileId = '') {
    const cfg = getConfig();
    const pid = String(profileId || '').trim();
    if (pid && cfg.toolPermissionsByProfile && cfg.toolPermissionsByProfile[pid]) {
      const scoped = cfg.toolPermissionsByProfile[pid][toolName];
      if (TOOL_PERMISSION_STATES.includes(scoped)) return scoped;
    }
    const raw = cfg.toolPermissions && cfg.toolPermissions[toolName];
    if (TOOL_PERMISSION_STATES.includes(raw)) return raw;
    if (toolName === 'browser_eval' && cfg.allowEval) return 'allow';
    return DEFAULT_TOOL_PERMISSIONS[toolName] || 'ask';
  }

  function getEffectiveToolPermissions(profileId = '') {
    const out = {};
    for (const name of Object.keys(DEFAULT_TOOL_PERMISSIONS)) {
      out[name] = getEffectiveToolPermission(name, profileId);
    }
    return out;
  }

  // 会话级「该对话始终允许」临时白名单（仅存内存，不覆写设置里的「询问」配置）
  const sessionToolAllows = new Map();
  // 本机工具 5 分钟免审批缓存（仅限非高危调用，仅存内存）
  const tempLocalExecGrants = new Map(); // `${clientId}:${profileId}:${toolName}` -> expiresAt

  function getUserDataDir() {
    if (typeof deps.getUserDataDir === 'function') {
      try { return String(deps.getUserDataDir() || ''); } catch { return ''; }
    }
    try {
      return appRef && typeof appRef.getPath === 'function' ? String(appRef.getPath('userData') || '') : '';
    } catch {
      return '';
    }
  }

  function getLocalWorkspaceFolders(profileId = '') {
    const pid = String(profileId || '').trim();
    if (!pid) return [];
    const cfg = getConfig();
    const raw = cfg.localWorkspaceFoldersByProfile && cfg.localWorkspaceFoldersByProfile[pid];
    return normalizeAllowedFolders(Array.isArray(raw) ? raw : []);
  }

  function filterSafeWorkspaceFolders(folders = []) {
    const userDataDir = getUserDataDir();
    const valid = [];
    const blocked = [];
    const seen = new Set();
    for (const raw of (Array.isArray(folders) ? folders : [])) {
      const s = String(raw || '').trim();
      if (!s) continue;
      const abs = path.resolve(expandHome(s));
      const check = checkSensitivePath(abs, { userDataDir });
      if (check.blocked) {
        blocked.push({ path: abs, reason: check.reason });
        continue;
      }
      if (!seen.has(abs)) {
        seen.add(abs);
        valid.push(abs);
      }
    }
    return { valid, blocked };
  }

  function hasTempLocalExecGrant(clientId = '', profileId = '', toolName = '') {
    const key = `${String(clientId || '').trim()}:${String(profileId || '').trim()}:${String(toolName || '').trim()}`;
    const exp = tempLocalExecGrants.get(key);
    if (!exp) return false;
    if (Date.now() > exp) {
      tempLocalExecGrants.delete(key);
      return false;
    }
    return true;
  }

  function grantTempLocalExec(clientId = '', profileId = '', toolName = '', durationSec = 300) {
    const key = `${String(clientId || '').trim()}:${String(profileId || '').trim()}:${String(toolName || '').trim()}`;
    const dur = Math.min(1800, Math.max(30, Number(durationSec) || 300));
    tempLocalExecGrants.set(key, Date.now() + dur * 1000);
  }

  function hasSessionToolAllow(clientId = '', profileId = '', toolName = '') {
    const tn = String(toolName || '').trim();
    if (!tn) return false;
    const cid = String(clientId || '').trim();
    const pid = String(profileId || '').trim();
    if (cid && sessionToolAllows.has(`c:${cid}:${tn}`)) return true;
    if (pid && sessionToolAllows.has(`p:${pid}:${tn}`)) return true;
    return false;
  }

  function grantSessionToolAllow(clientId = '', profileId = '', toolName = '') {
    const tn = String(toolName || '').trim();
    if (!tn) return;
    const now = Date.now();
    const cid = String(clientId || '').trim();
    const pid = String(profileId || '').trim();
    if (cid) sessionToolAllows.set(`c:${cid}:${tn}`, now);
    if (pid) sessionToolAllows.set(`p:${pid}:${tn}`, now);
  }

  function clearSessionToolAllows(clientId = '', profileId = '') {
    const cid = String(clientId || '').trim();
    const pid = String(profileId || '').trim();
    if (!cid && !pid) {
      sessionToolAllows.clear();
      return;
    }
    for (const key of sessionToolAllows.keys()) {
      if ((cid && key.startsWith(`c:${cid}:`)) || (pid && key.startsWith(`p:${pid}:`))) {
        sessionToolAllows.delete(key);
      }
    }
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
        alwaysAllowDangerousHosts: [],
        toolPermissions: {},
        toolPermissionsByProfile: {},
        localWorkspaceFoldersByProfile: {},
        defaultWindowLocation: 'desktop',
        aiDownloadDir: '',
        clients: [],
        savedAiWindows: [],
        activeAiWindows: [],
        recordings: {},
      };
      saveStore();
    }
    const cfg = store.settings.mcp;
    if (!cfg.token) { cfg.token = generateToken(); saveStore(); }
    if (cfg.idleCloseMin === undefined) { cfg.idleCloseMin = 10; saveStore(); }
    if (typeof cfg.allowEval !== 'boolean') { cfg.allowEval = false; saveStore(); }
    if (typeof cfg.confirmDangerousActions !== 'boolean') { cfg.confirmDangerousActions = true; }
    if (!Array.isArray(cfg.alwaysAllowDangerousHosts)) { cfg.alwaysAllowDangerousHosts = []; }
    if (!cfg.toolPermissions || typeof cfg.toolPermissions !== 'object' || Array.isArray(cfg.toolPermissions)) { cfg.toolPermissions = {}; }
    if (!cfg.toolPermissionsByProfile || typeof cfg.toolPermissionsByProfile !== 'object' || Array.isArray(cfg.toolPermissionsByProfile)) { cfg.toolPermissionsByProfile = {}; }
    if (!cfg.localWorkspaceFoldersByProfile || typeof cfg.localWorkspaceFoldersByProfile !== 'object' || Array.isArray(cfg.localWorkspaceFoldersByProfile)) { cfg.localWorkspaceFoldersByProfile = {}; }
    if (cfg.defaultWindowLocation !== 'desktop' && cfg.defaultWindowLocation !== 'drawer' && cfg.defaultWindowLocation !== 'normal') { cfg.defaultWindowLocation = 'desktop'; }
    if (!Array.isArray(cfg.clients)) cfg.clients = [];
    if (!Array.isArray(cfg.savedAiWindows)) cfg.savedAiWindows = [];
    if (!Array.isArray(cfg.activeAiWindows)) cfg.activeAiWindows = [];
    if (!cfg.recordings || typeof cfg.recordings !== 'object') cfg.recordings = {};
    if (typeof cfg.aiDownloadDir !== 'string') cfg.aiDownloadDir = '';
    const port = Math.min(65535, Math.max(1024, Number(cfg.port) || DEFAULT_PORT));
    cfg.port = port;
    cfg.idleCloseMin = Math.max(0, Math.min(1440, Number(cfg.idleCloseMin) || 0));
    return cfg;
  }

  function validateAiUrl(raw, opts = {}) {
    const trimmed = String(raw || '').trim();
    const isExplicitFile = /^file:/i.test(trimmed);
    const localCandidate = isExplicitFile ? '' : localPathToFileUrl(trimmed);
    if (isExplicitFile || localCandidate) {
      const pid = String(opts?.profileId || '').trim();
      const extraFolders = normalizeAllowedFolders(opts?.extraFolders || []);
      const allowedFolders = [...new Set([...(pid ? getLocalWorkspaceFolders(pid) : []), ...extraFolders])];
      if (!allowedFolders.length) {
        throw new Error(
          'Blocked URL protocol "file:": only http:, https:, or about:blank are allowed unless an authorized workspace folder is bound in Panvo Settings -> Multi-Account Containers -> AI Permissions.'
        );
      }
      let fileHref = localCandidate || trimmed;
      if (/^file:\/(?!\/)/i.test(fileHref)) {
        fileHref = localPathToFileUrl(fileHref) || fileHref;
      }
      let u;
      try { u = new URL(fileHref); } catch {
        throw new Error(`Invalid file URL: ${raw}`);
      }
      if (u.protocol !== 'file:') {
        throw new Error(`Blocked URL protocol "${u.protocol}": only http:, https:, or about:blank are allowed.`);
      }
      let fp = '';
      try { fp = fileURLToPath(u); } catch {
        throw new Error(`Invalid local file path in URL: ${raw}`);
      }
      const sens = checkSensitivePath(fp, { userDataDir: getUserDataDir() });
      if (sens.blocked) {
        throw new Error(`Blocked local file URL: ${sens.reason}`);
      }
      const boundary = checkAllowedFolders(fp, allowedFolders);
      if (!boundary.allowed) {
        throw new Error(`Blocked local file URL: ${boundary.reason}`);
      }
      return u.href;
    }
    return _validateAiUrl(raw, normalizeInput);
  }

  const aiNotify = createAiNotify({
    appRef,
    Notification,
    getMainWin,
    getStore,
    emitToRenderer: payload => emitToRenderer(payload),
    logger,
  });

  const windowSurface = createWindowSurface({
    wins,
    getMainWin,
    getConfig,
    saveStore,
    emitToRenderer: payload => emitToRenderer(payload),
    raiseSystemOverlays,
    hasFocusedExtPopup,
    preserveFocusAcrossOverlayOp: (fn, excludeWc) => {
      const prev = captureUserFocusTarget(excludeWc);
      const res = fn();
      if (prev && isMainWinFocused() && !prev.isDestroyed?.()) {
        const restore = () => {
          try {
            if (isMainWinFocused() && !prev.isDestroyed?.() && !prev.isFocused?.()) prev.focus();
          } catch {}
        };
        restore();
        setImmediate(restore);
      }
      return res;
    },
    sendState,
    hasPendingTakeover: id => hasPendingTakeover(id),
    resolveTakeoverByWinId: (id, note, status) => resolveTakeoverByWinId(id, note, status),
    logger,
  });

  function closeTakeoverNotification(id) {
    aiNotify.closeNotification(id);
    const n = takeoverNotifications.get(id);
    if (n) {
      takeoverNotifications.delete(id);
      activeNotifications.delete(n);
      try { n.close(); } catch { /* notification already closed */ }
    }
  }

  function focusAiWindowFromOs(winId) {
    aiNotify.focusAiWindowFromOs(winId);
  }

  function touchAiWin(t) {
    if (t && t.aiManaged) {
      const now = Date.now();
      t._aiLastActiveAt = now;
      t.lastActiveAt = now;
    }
  }

  function emitToRenderer(payload) {
    let handledByNativeOverlay = false;
    if (typeof onAiAlertEvent === 'function') {
      try { handledByNativeOverlay = Boolean(onAiAlertEvent(payload)); } catch {}
    }
    const outPayload = handledByNativeOverlay ? { ...payload, handledByNativeOverlay: true } : payload;
    const mainWin = getMainWin();
    if (mainWin && !mainWin.isDestroyed() && mainWin.webContents && !mainWin.webContents.isDestroyed()) {
      try {
        mainWin.webContents.send('mcp-event', outPayload);
      } catch (err) {
        logger.debug('mcp', 'emitToRenderer skipped (window closing)', { type: payload?.type, error: String(err?.message || err) });
      }
    }
  }

  function pushAuditLog(entry) {
    const rec = { id: 'aud_' + (auditSeq++), ts: Date.now(), ...entry };
    auditLogs.push(rec);
    if (auditLogs.length > 500) auditLogs.splice(0, auditLogs.length - 500);
    if ((Number(rec.durationMs) || 0) >= 800 || rec.status === 'error') {
      logger.warn('mcp-perf', `${rec.tool || 'unknown'} ${rec.status} ${rec.durationMs || 0}ms`, {
        client: rec.clientName || rec.clientId,
        winId: rec.winId,
        durationMs: rec.durationMs || 0,
        ...(rec.phases ? { phases: rec.phases } : {}),
        ...(rec.error ? { error: rec.error } : {}),
      });
    }
    emitToRenderer({ type: 'audit-log', entry: rec });
  }

  // --- Submodules ---
  const hudCtx = {
    wins,
    get win() { return typeof getMainWin === 'function' ? getMainWin() : null; },
    get store() { return typeof getStore === 'function' ? getStore() : null; },
    syncAiHudPill,
    destroyAiHudPill,
  };
  const auth = createMcpAuth({ getConfig, getStore, saveStore, getStatus: () => getStatus() });
  const network = createMcpNetwork({
    appRef,
    wins,
    getConfig,
    ensureDebugger: (wc, id) => ensureDebugger(wc, id),
    publishPageEvent: (id, ev, data) => publishPageEvent(id, ev, data),
    emitToRenderer,
  });
  let actionCachePath = deps.actionCachePath !== undefined ? deps.actionCachePath : null;
  if (actionCachePath === null && deps.actionCachePath !== false) {
    try {
      const ud = appRef && typeof appRef.getPath === 'function' ? appRef.getPath('userData') : '';
      if (ud) actionCachePath = path.join(ud, 'ai-action-cache.json');
    } catch {}
  }
  const actionCache = createActionCache({ filePath: actionCachePath });

  async function extractStableSelectorAtPoint(wc, x, y, winId = null) {
    try {
      const res = await cdpEval(wc, `(() => {
        const raw = document.elementFromPoint(${Math.round(x)}, ${Math.round(y)});
        if (!raw) return null;
        const el = (raw.closest && raw.closest('a, button, input, textarea, [role="button"], [role="tab"], [contenteditable="true"]')) || raw;
        const tag = (el.tagName || '').toLowerCase();
        const esc = (v) => String(v || '').replace(/\\/g, '\\\\').replace(/"/g, '\\"');
        const id = el.id || '';
        if (id && id.length <= 48 && !/^\d/.test(id) && !/[0-9a-f]{10,}/i.test(id)) {
          try { if (document.querySelectorAll('#' + CSS.escape(id)).length === 1) return { selector: '#' + CSS.escape(id), tag, role: el.getAttribute('role') || tag }; } catch {}
        }
        const attrs = ['data-e2e', 'data-testid', 'data-test-id', 'data-placeholder', 'placeholder', 'aria-label', 'name'];
        for (const attr of attrs) {
          const val = el.getAttribute(attr);
          if (!val || val.length > 80) continue;
          const sel = tag + '[' + attr + '="' + esc(val) + '"]';
          try {
            const cnt = document.querySelectorAll(sel).length;
            if (cnt >= 1 && cnt <= 3) return { selector: sel, tag, role: el.getAttribute('role') || tag, placeholder: el.getAttribute('placeholder') || el.getAttribute('data-placeholder') || '' };
          } catch {}
        }
        if (tag === 'a') {
          const href = el.getAttribute('href') || '';
          if (href && href.length <= 96 && !href.startsWith('javascript:')) {
            const sel = 'a[href="' + esc(href) + '"]';
            try {
              const cnt = document.querySelectorAll(sel).length;
              if (cnt >= 1 && cnt <= 3) return { selector: sel, tag, role: 'link' };
            } catch {}
          }
        }
        return null;
      })()`, false, winId);
      return (res && !res.error && res.selector) ? res : null;
    } catch {
      return null;
    }
  }

  async function verifyActionCacheEntry(wc, winId, entry, queryText, visibleOnly = true) {
    const qNorm = String(queryText || '').trim().toLowerCase();
    if (!entry || !entry.selector || !qNorm) return null;
    try {
      const res = await cdpEval(wc, `(() => {
        const sel = ${JSON.stringify(entry.selector)};
        const q = ${JSON.stringify(qNorm)};
        const wantVisible = ${visibleOnly !== false ? 'true' : 'false'};
        let list = [];
        try { list = Array.from(document.querySelectorAll(sel)); } catch { return null; }
        if (!list.length) return null;
        const candidates = [];
        for (const el of list) {
          const r = el.getBoundingClientRect();
          if (r.width === 0 || r.height === 0) continue;
          const cs = window.getComputedStyle(el);
          if (cs.display === 'none' || cs.visibility === 'hidden' || cs.opacity === '0') continue;
          const inVp = r.top >= 0 && r.left >= 0 && r.top < window.innerHeight && r.left < window.innerWidth;
          if (wantVisible && !inVp) continue;
          const text = ((el.getAttribute('aria-label') || '') + ' ' + (el.textContent || '') + ' ' + (el.getAttribute('placeholder') || '') + ' ' + (el.getAttribute('data-placeholder') || '') + ' ' + (el.getAttribute('title') || '')).replace(/\s+/g, ' ').trim().toLowerCase();
          const driftOk = Boolean(q && text.includes(q));
          if (!driftOk) continue;
          candidates.push({
            inVp,
            x: Math.round(r.left + r.width / 2),
            y: Math.round(r.top + r.height / 2),
            rect: { x: r.left, y: r.top, width: r.width, height: r.height },
            meta: {
              role: el.getAttribute('role') || (el.tagName || '').toLowerCase(),
              tag: (el.tagName || '').toLowerCase(),
              name: (el.getAttribute('aria-label') || el.textContent || el.getAttribute('placeholder') || el.getAttribute('data-placeholder') || '').replace(/\s+/g, ' ').trim().slice(0, 80),
              selector: sel,
            },
          });
        }
        if (!candidates.length) return null;
        candidates.sort((a, b) => (b.inVp - a.inVp));
        return candidates[0];
      })()`, false, winId);
      return (res && !res.error && typeof res.x === 'number' && typeof res.y === 'number') ? res : null;
    } catch {
      return null;
    }
  }

  const replay = createMcpReplay({
    getConfig,
    saveStore,
    emitToRenderer,
    validateAiUrl,
    waitForPageLoad: (wc, ms, sig, id) => waitForPageLoad(wc, ms, sig, id),
    cdpEval: (wc, expr, awaitP, id) => cdpEval(wc, expr, awaitP, id),
    dispatchMouseClick: (wc, x, y, btn, cnt, id) => dispatchMouseClick(wc, x, y, btn, cnt, id),
    dispatchKey: (wc, key, mods, id) => dispatchKey(wc, key, mods, id),
    clearFocusedInput: (wc, id) => clearFocusedInput(wc, id),
    ensureDebugger: (wc, id) => ensureDebugger(wc, id),
    sleep,
  });

  // --- Async Task Queue ---
  function createTask(kind, meta = {}) {
    const id = 'task_' + (taskSeq++);
    const task = {
      id,
      kind,
      status: meta.status || 'pending',
      clientId: meta.clientId || 'default',
      clientName: meta.clientName || '主令牌',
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
    for (const fn of ws) {
      try { fn(t); } catch (err) { logger.debug('mcp', 'Task waiter callback error', { taskId, error: String(err?.message || err) }); }
    }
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
    const winObj = wins.get(Number(winId));
    const ownerClientId = winObj?.aiOwnerClientId || null;
    const ev = {
      type: eventType,
      winId: Number(winId),
      alias: winObj?.aiAlias || null,
      ts: Date.now(),
      ...data,
    };
    for (const sub of subscriptions.values()) {
      if (sub.winId !== Number(winId) || (!sub.events.has('*') && !sub.events.has(eventType))) continue;
      sub.queue.push(ev);
      if (sub.queue.length > 200) sub.queue.shift();
      const ws = sub.waiters.splice(0, sub.waiters.length);
      for (const fn of ws) {
        try { fn(); } catch (err) { logger.debug('mcp', 'Subscription waiter error', { subId: sub.id, error: String(err?.message || err) }); }
      }
    }
    if (sseClients.size > 0) {
      const payload = `event: page-change\ndata: ${JSON.stringify(ev)}\n\n`;
      for (const sseClient of sseClients) {
        if (!sseClient.isMaster && ownerClientId && sseClient.clientId !== ownerClientId) continue;
        try { sseClient.res.write(payload); } catch { sseClients.delete(sseClient); /* disconnected SSE socket */ }
      }
    }
  }

  function logicalUrlOf(t, wc) {
    const raw = (wc && !wc.isDestroyed() && typeof wc.getURL === 'function' ? wc.getURL() : '') || '';
    if (raw && !raw.startsWith('data:text/html')) return raw;
    if (t?.failedUrl && !String(t.failedUrl).startsWith('data:text/html')) return t.failedUrl;
    if (t?.url && !String(t.url).startsWith('data:text/html')) return t.url;
    return raw.startsWith('data:text/html') ? 'about:blank' : (raw || 'about:blank');
  }

  function persistSavedAiWindows() {
    const cfg = getConfig();
    const now = Date.now();
    const existing = Array.isArray(cfg.savedAiWindows) ? cfg.savedAiWindows.slice() : [];
    const byKey = new Map();
    for (const item of existing) {
      if (!item || (!item.alias && (!item.url || item.url === 'about:blank'))) continue;
      if (String(item.url || '').startsWith('data:text/html')) continue;
      if (item.savedAt && (now - item.savedAt > SAVED_WINDOW_TTL_MS)) continue;
      const k = item.alias ? ('alias:' + String(item.alias).toLowerCase()) : ('url:' + (item.partition || AI_PARTITION) + '|' + item.url);
      byKey.set(k, item);
    }
    for (const [, t] of wins.entries()) {
      if (!t || !t.aiManaged || t._closed) continue;
      const wc = t.view && t.view.webContents && !t.view.webContents.isDestroyed() ? t.view.webContents : null;
      const liveUrl = logicalUrlOf(t, wc);
      const liveTitle = (wc && typeof wc.getTitle === 'function' && wc.getTitle()) || t.title || '';
      if (!t.aiAlias && (!liveUrl || liveUrl === 'about:blank')) continue;
      const rec = {
        alias: t.aiAlias || '',
        url: liveUrl,
        title: liveTitle,
        mode: t.aiPip ? 'pip' : 'normal',
        location: windowSurface.normalizeLocation(t.aiLocation, 'desktop'),
        desktopBounds: t.aiDesktopBounds || (t.aiLocation !== 'drawer' && t.bounds ? { ...t.bounds } : null),
        clientId: t.aiOwnerClientId || 'default',
        clientName: t.aiOwnerClientName || '主令牌',
        partition: t.aiPartition || AI_PARTITION,
        profileId: t.profileId || '',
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

  function isWaitingForUser(id) {
    if (hasPendingTakeover(id)) return true;
    for (const item of pendingApprovals.values()) {
      if (item.winId === id) return true;
    }
    return false;
  }

  function getAiWin(winIdOrAlias, opts = {}) {
    let id = resolveWinId(winIdOrAlias);
    if (id === null && (winIdOrAlias === undefined || winIdOrAlias === null || winIdOrAlias === '')) {
      const liveAiIds = [];
      for (const [wid, tw] of wins.entries()) {
        if (tw && tw.aiManaged && tw.view?.webContents && !tw.view.webContents.isDestroyed()) {
          liveAiIds.push(wid);
        }
      }
      if (liveAiIds.length === 1) id = liveAiIds[0];
    }
    const t = id !== null ? wins.get(id) : null;
    if (!t) throw new Error(`Window "${winIdOrAlias}" not found.`);
    if (!t.aiManaged) throw new Error(`Window ${id} is a user window and cannot be accessed by AI (container isolation enforced).`);
    const wc = t.view?.webContents;
    if (!wc || wc.isDestroyed()) throw new Error(`Window ${id} WebContents is destroyed.`);
    if (opts.requireWrite && opts.client) {
      const ownerId = t.aiOwnerClientId;
      if (ownerId && ownerId !== opts.client.clientId) {
        const waiting = isWaitingForUser(id) || !!t.humanTakeover;
        throw new Error(`WINDOW_OWNED_BY_OTHER${waiting ? ' (waiting_for_user)' : ''}: Window #${id}${t.aiAlias ? ` (${t.aiAlias})` : ''} is locked by "${t.aiOwnerClientName || ownerId}"${waiting ? ' and is currently waiting_for_user' : ''}. Read-only access allowed until the owner or user releases it.`);
      }
    }
    if (!opts.allowDuringTakeover && isPrivacyLocked(id, t)) {
      throw new Error(`PRIVACY_LOCKED: Window #${id} is under human takeover. AI inspection, screenshot, eval, and input are blocked until the user returns control.`);
    }
    touchAiWin(t);
    return { id, t, wc };
  }

  function calcPipZoom(t, availW) {
    if (t && (t.aiLocation === 'drawer' || t.aiInHost)) {
      return Math.min(2.5, Math.max(0.5, Number(t.aiNormalZoom) || 1));
    }
    const w = Math.max(120, Number(availW || t?.bounds?.width || 240));
    const base = Math.max(0.24, Math.min(0.36, +(w / 760).toFixed(3)));
    if (t && t.pipContentW && t.pipContentW > 300 && t.pipContentW * base > w + 8) {
      return Math.max(0.18, Math.min(base, +((w - 2) / t.pipContentW).toFixed(3)));
    }
    return base;
  }
  function ensureDrawerInteractionReady(t, wc) {
    if (!t || !wc || wc.isDestroyed() || (t.aiLocation !== 'drawer' && !t.aiInHost)) return false;
    const expectedZoom = Math.min(2.5, Math.max(0.5, Number(t.aiNormalZoom) || 1));
    try { if (typeof wc.setBackgroundThrottling === 'function') wc.setBackgroundThrottling(false); } catch {}
    let curZoom = 1;
    try {
      curZoom = typeof wc.getZoomFactor === 'function' ? (Number(wc.getZoomFactor()) || 1) : 1;
    } catch { /* webContents destroyed */ }
    if (Math.abs(curZoom - expectedZoom) >= 0.05) {
      t.zoom = expectedZoom;
      t.effectiveZoom = expectedZoom;
      try {
        if (typeof wc.setZoomFactor === 'function') wc.setZoomFactor(expectedZoom);
      } catch { /* webContents destroyed */ }
      return true;
    }
    return false;
  }
  function isMainWinFocused(mw) {
    if (!mw || mw.isDestroyed()) return false;
    if (typeof mw.isFocused === 'function') return !!mw.isFocused();
    return true;
  }
  function findFocusedUserWebContents(excludeWc = null) {
    for (const [, tab] of wins.entries()) {
      const twc = tab?.view?.webContents;
      if (!twc || twc === excludeWc || twc.isDestroyed() || tab.aiManaged || tab._closed) continue;
      if (typeof twc.isFocused === 'function' && twc.isFocused()) return twc;
    }
    return null;
  }
  function captureUserFocusTarget(aiWc) {
    try {
      if (hasFocusedExtPopup?.()) return null;
      if (!aiWc || aiWc.isDestroyed()) return null;
      if (typeof aiWc.isFocused === 'function' && aiWc.isFocused()) return null;
      const mw = getMainWin?.();
      if (!isMainWinFocused(mw)) return null;
      const userTabWc = findFocusedUserWebContents(aiWc);
      if (userTabWc) return userTabWc;
      if (mw.webContents && !mw.webContents.isDestroyed() && mw.webContents.isFocused?.()) {
        return mw.webContents;
      }
      return null;
    } catch { return null; }
  }
  const focusPreserveDepth = new WeakMap();
  async function withAiFocusPreserved(aiWc, fn) {
    const depth = aiWc ? (focusPreserveDepth.get(aiWc) || 0) : 0;
    if (aiWc) focusPreserveDepth.set(aiWc, depth + 1);
    const prevFocusWc = depth === 0 ? captureUserFocusTarget(aiWc) : null;
    try {
      return await fn();
    } finally {
      if (aiWc) {
        const next = Math.max(0, (focusPreserveDepth.get(aiWc) || 1) - 1);
        if (next === 0) focusPreserveDepth.delete(aiWc);
        else focusPreserveDepth.set(aiWc, next);
      }
      if (depth === 0 && prevFocusWc) {
        try {
          const mw = getMainWin?.();
          if (isMainWinFocused(mw) && !prevFocusWc.isDestroyed() && !hasFocusedExtPopup?.()) {
            const aiStoleFocus = !!(aiWc && !aiWc.isDestroyed() && typeof aiWc.isFocused === 'function' && aiWc.isFocused());
            if (aiStoleFocus) prevFocusWc.focus();
          }
        } catch { /* window destroyed */ }
      }
    }
  }
  function releaseAiViewFocus(wc, force = false) {
    try {
      if (hasFocusedExtPopup?.()) return;
      const mw = getMainWin?.();
      // Never steal OS foreground focus if Panvo main window is not currently focused.
      if (!isMainWinFocused(mw)) return;
      // Never pull focus away from an active user webpage when the AI view doesn't even hold focus.
      if (findFocusedUserWebContents(wc)) return;
      const isFocused = !!(wc && !wc.isDestroyed() && typeof wc.isFocused === 'function' && wc.isFocused());
      if (!isFocused) {
        if (!force) return;
        // Even with force=true, do not refocus mw.webContents if the AI view is not focused.
        return;
      }
      if (mw.webContents && !mw.webContents.isDestroyed()) {
        mw.webContents.focus();
      }
    } catch { /* window destroyed */ }
  }
  function setAiWindowMode(winId, mode, fromRenderer = false, bounds = null, client = null, opts = null) {
    const { id, t, wc } = getAiWin(winId, { allowDuringTakeover: !!fromRenderer, requireWrite: !fromRenderer, client });
    const isPip = mode === 'pip';
    t.aiPip = isPip;
    try { t.view?.setBorderRadius?.(isPip ? 11 : 12); } catch {}
    t.naturalContentW = 0;
    t.pipContentW = 0;
    t._lastFitW = 0;
    clearTimeout(t._aiZoomFallbackTimer);
    clearTimeout(t._aiPipZoomTimer);
    const hasPendingTakeover = [...pendingTakeovers.values()].some(item => item && item.winId === id);
    if (!isPip && (opts?.takeover || t.humanTakeover || hasPendingTakeover)) detachDebugger(wc);
    if (fromRenderer) {
      if (isPip) {
        t.humanTakeover = false;
        hideMuseHud(hudCtx, t);
        syncAiPipWheelGuard(t);
        emitToRenderer({ type: 'ai-takeover-state', winId: id, active: false });
      }
      let returnedToDrawer = false;
      if (isPip) {
        for (const [tid, item] of pendingTakeovers.entries()) {
          if (item.winId === id) {
            const r = resolveTakeover(tid, '用户点击交还 AI 完成接管', 'completed');
            if (r?.returnedToDrawer) returnedToDrawer = true;
          }
        }
        if (!returnedToDrawer && t.aiReturnLocation === 'drawer') {
          t.aiReturnLocation = null;
          windowSurface.setLocation(id, 'drawer');
          returnedToDrawer = true;
        }
        if (returnedToDrawer) {
          t.aiReturnLocation = null;
          releaseAiViewFocus(wc, true);
          sendState();
          return { ok: true, winId: id, mode: 'pip', location: 'drawer', returnedToDrawer: true, privacyLocked: isPrivacyLocked(id, t) };
        }
      }
      const hostedInPip = isPip && windowSurface.syncHostPlacement(t);
      if (!isPip && t.aiInHost) {
        windowSurface.syncHostPlacement(t);
      }
      if (hostedInPip) {
        hideMuseHud(hudCtx, t);
        syncAiPipWheelGuard(t);
        releaseAiViewFocus(wc, true);
        sendState();
        return { ok: true, winId: id, mode: 'pip', privacyLocked: isPrivacyLocked(id, t) };
      }
      const targetZoom = isPip
        ? calcPipZoom(t, (bounds && bounds.width) || t.bounds?.width)
        : Math.min(2.5, Math.max(0.5, Number(t.aiNormalZoom) || 1));
      t.zoom = targetZoom;
      t.effectiveZoom = targetZoom;
      try { wc.setBackgroundThrottling(false); } catch { /* webContents destroyed */ }
      if (bounds && typeof bounds === 'object') {
        const nb = {
          x: Math.round(bounds.x || 0),
          y: Math.round(bounds.y || 0),
          width: Math.max(0, Math.round(bounds.width || 0)),
          height: Math.max(0, Math.round(bounds.height || 0)),
        };
        if (nb.width >= 120 && nb.height >= 80) {
          const ob = t.bounds;
          if (!isPip && !t.visible && t.aiLocation !== 'drawer' && nb.width >= 460 && nb.height >= 300) {
            // Pre-warm compositor off-screen during expand animation so the full-size surface
            // is already laid out and rasterized before win:bounds moves it on-screen.
            t._offscreenPrewarm = true;
            try {
              t.view.setBounds({ x: -20000, y: -20000, width: nb.width, height: nb.height });
              t.view.setVisible(true);
            } catch { /* view destroyed */ }
            t.bounds = nb;
          } else if (!ob || ob.x !== nb.x || ob.y !== nb.y || ob.width !== nb.width || ob.height !== nb.height) {
            try { t.view.setBounds(nb); t.bounds = nb; } catch { /* view destroyed */ }
          }
          t.preAdaptedW = nb.width;
          t.preAdaptedAt = Date.now();
        }
      }
      try {
        if (Math.abs((wc.getZoomFactor() || 1) - targetZoom) >= 0.01) wc.setZoomFactor(targetZoom);
      } catch { /* webContents destroyed */ }
      if (t._offscreenPrewarm) {
        wc.executeJavaScript('try{window.dispatchEvent(new Event("resize"))}catch{}').catch(() => {});
      }
      if (!isPip) {
        t.humanTakeover = !!(opts?.takeover || t.humanTakeover || hasPendingTakeover);
        emitToRenderer({ type: 'ai-takeover-state', winId: id, active: !!t.humanTakeover });
        const expectedViewport = (t.bounds?.width >= 460 && t.bounds?.height >= 300)
          ? {
            width: Math.round(t.bounds.width / (targetZoom || 1)),
            height: Math.round(t.bounds.height / (targetZoom || 1)),
          }
          : null;
        if (t.humanTakeover) {
          showMuseTakeoverHud(hudCtx, t, expectedViewport ? { expectedViewport } : undefined);
        } else {
          showMuseHud(hudCtx, t, {
            actionKey: t._museHudState?.actionKey || 'default',
            detail: t._museHudState?.detail || '',
            watchOnly: true,
            holdMs: 0,
            ...(expectedViewport ? { expectedViewport } : {}),
          });
          syncAiPipWheelGuard(t);
        }
      }
      if (isPip) releaseAiViewFocus(wc, true);
      sendState();
    } else {
      windowSurface.syncHostPlacement(t);
      if (isPip) {
        hideMuseHud(hudCtx, t);
        syncAiPipWheelGuard(t);
        releaseAiViewFocus(wc, false);
      } else if (t.humanTakeover) {
        showMuseTakeoverHud(hudCtx, t);
      } else {
        showMuseHud(hudCtx, t, {
          actionKey: t._museHudState?.actionKey || 'default',
          detail: t._museHudState?.detail || '',
          watchOnly: true,
          holdMs: 0,
        });
        syncAiPipWheelGuard(t);
      }
      emitToRenderer({ type: 'ai-window-mode', winId: id, mode: isPip ? 'pip' : 'normal' });
      t._aiZoomFallbackTimer = setTimeout(() => {
        if (wc.isDestroyed()) return;
        if (t.aiPip && t.aiLocation !== 'drawer' && !t.aiInHost) {
          const pz = calcPipZoom(t, t.bounds?.width);
          try {
            if ((wc.getZoomFactor() || 1) > 0.45) {
              t.zoom = pz; t.effectiveZoom = pz;
              wc.setZoomFactor(pz);
            }
          } catch { /* webContents destroyed */ }
        } else {
          const nz = Math.min(2.5, Math.max(0.5, Number(t.aiNormalZoom) || 1));
          try {
            if ((wc.getZoomFactor() || 1) < 0.5) {
              t.zoom = nz; t.effectiveZoom = nz;
              wc.setZoomFactor(nz);
            }
          } catch { /* webContents destroyed */ }
        }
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
      try { origin = new URL(curUrl).origin; } catch { /* non-standard URL */ }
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
            } catch (err) {
              logger.debug('mcp', 'Login notification display failed', { winId: id, error: String(err?.message || err) });
            }
          }
        }
      } catch (err) {
        logger.debug('mcp', 'Login form detection skipped', { winId: id, error: String(err?.message || err) });
      }
    }, 800);
  }

  function attachConsoleHook(id, wc) {
    if (consoleHooked.has(wc)) return;
    consoleHooked.add(wc);
    if (!consoleLogs.has(id)) consoleLogs.set(id, []);
    network.ensureWindowLog(id);
    const levelNames = ['log', 'info', 'warning', 'error'];
    const normalizeConsoleLevel = (raw) => {
      if (typeof raw === 'number') return levelNames[raw] || 'log';
      const s = String(raw || '').toLowerCase();
      if (s === 'warn' || s === 'warning') return 'warning';
      if (s === 'error') return 'error';
      if (s === 'info') return 'info';
      if (s === 'debug' || s === 'verbose') return 'debug';
      return 'log';
    };
    wc.on('console-message', (e, legacyLevel, legacyMessage, legacyLine, legacySourceId) => {
      const isEventObj = legacyMessage === undefined && e && typeof e === 'object' && ('message' in e || 'level' in e);
      const rawLevel = isEventObj ? e.level : legacyLevel;
      const rawMessage = isEventObj ? e.message : legacyMessage;
      if (String(rawMessage || '').startsWith('__PANVO_HUD_ACT__:')) return;
      const rawLine = isEventObj ? (e.lineNumber ?? e.line) : legacyLine;
      const rawSourceId = isEventObj ? e.sourceId : legacySourceId;
      const list = consoleLogs.get(id) || [];
      const entry = {
        level: normalizeConsoleLevel(rawLevel),
        message: String(rawMessage || '').slice(0, 1000),
        sourceId: String(rawSourceId || ''),
        line: Number(rawLine) || 0,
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
      replay.reinjectRecorder(id, wc);
      const hasDomSub = [...subscriptions.values()].some(s => s.winId === id && (s.events.has('dom') || s.events.has('*')));
      if (hasDomSub) {
        wc.executeJavaScript(buildMutationObserverScript(), true)
          .catch(err => logger.debug('mcp', 'Mutation observer reinject skipped', { winId: id, error: String(err?.message || err) }));
      }
    };
    wc.on('did-navigate', (_e, url) => {
      publishPageEvent(id, 'url', { url });
      replay.onDidNavigateRecord(id, url);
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
        syncAiPipWheelGuard(t);
        if (t.aiPip && t.aiLocation !== 'drawer') {
          const pz = calcPipZoom(t, t.bounds?.width);
          try {
            if ((wc.getZoomFactor() || 1) > 0.45) {
              t.zoom = pz; t.effectiveZoom = pz;
              wc.setZoomFactor(pz);
            }
          } catch { /* webContents destroyed */ }
        } else if ((wc.getZoomFactor() || 1) < 0.5) {
          const nz = Math.min(2.5, Math.max(0.5, Number(t.aiNormalZoom) || 1));
          t.zoom = nz; t.effectiveZoom = nz;
          try { wc.setZoomFactor(nz); } catch { /* webContents destroyed */ }
        }
      }
      reinjectHelpers();
    });
    wc.on('did-finish-load', () => {
      const url = wc.isDestroyed() ? '' : (wc.getURL() || '');
      const title = wc.isDestroyed() ? '' : (wc.getTitle() || '');
      publishPageEvent(id, 'load', { url, title });
      const t = wins.get(id);
      if (t && t.aiManaged) {
        if (t.aiPip && t.aiLocation !== 'drawer') {
          const pz = calcPipZoom(t, t.bounds?.width);
          try {
            if ((wc.getZoomFactor() || 1) > 0.45) {
              t.zoom = pz; t.effectiveZoom = pz;
              wc.setZoomFactor(pz);
            }
          } catch { /* webContents destroyed */ }
        } else if ((wc.getZoomFactor() || 1) < 0.5) {
          const nz = Math.min(2.5, Math.max(0.5, Number(t.aiNormalZoom) || 1));
          t.zoom = nz; t.effectiveZoom = nz;
          try { wc.setZoomFactor(nz); } catch { /* webContents destroyed */ }
        }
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
    } catch { /* debugger already detached or webContents destroyed */ }
    if (wc) wc._panvoCdpEnabled = false;
  }

  async function primeBlankRenderer(wc) {
    if (!wc || wc.isDestroyed()) return;
    let curUrl = '';
    try { curUrl = typeof wc.getURL === 'function' ? String(wc.getURL() || '') : ''; } catch { curUrl = ''; }
    if (curUrl) return;
    let timer = null;
    try {
      await Promise.race([
        Promise.resolve(wc.loadURL('about:blank')).catch(() => {}),
        new Promise(resolve => {
          timer = setTimeout(resolve, 1500);
          if (timer.unref) timer.unref();
        }),
      ]);
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  function sendCdpWithTimeout(dbg, method, params = undefined, timeoutMs = 3000) {
    let timer = null;
    return Promise.race([
      params === undefined ? dbg.sendCommand(method) : dbg.sendCommand(method, params),
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error(`CDP ${method} timed out after ${timeoutMs}ms`)), timeoutMs);
        if (timer.unref) timer.unref();
      }),
    ]).finally(() => { if (timer) clearTimeout(timer); });
  }

  function isWinDestroyed(winId, wc) {
    if (!wc || wc.isDestroyed()) return true;
    if (winId != null) {
      const w = wins.get(winId);
      if (!w || w._closed) return true;
    }
    return false;
  }

  async function ensureDebugger(wc, winId = null) {
    if (isWinDestroyed(winId, wc)) throw new Error('WebContents is destroyed.');
    const curUrl = typeof wc.getURL === 'function' ? wc.getURL() : '';
    if (shouldDetachDebuggerForUrl(curUrl)) throw new Error(ANTI_BOT_CDP_BLOCKED_ERR);
    if (wc._panvoCdpPromise) return wc._panvoCdpPromise;
    wc._panvoCdpPromise = (async () => {
      await primeBlankRenderer(wc);
      if (isWinDestroyed(winId, wc)) throw new Error('WebContents is destroyed.');
      const afterUrl = typeof wc.getURL === 'function' ? wc.getURL() : '';
      if (shouldDetachDebuggerForUrl(afterUrl)) throw new Error(ANTI_BOT_CDP_BLOCKED_ERR);
      if (!wc.debugger.isAttached()) {
        wc.debugger.attach('1.3');
        wc._panvoCdpEnabled = false;
      }
      wc._panvoCdpDetached = false;
      if (!wc._panvoCdpHooked) {
        wc._panvoCdpHooked = true;
        wc.debugger.on('detach', () => { wc._panvoCdpEnabled = false; wc._panvoCdpDetached = true; });
        wc.once('destroyed', () => { wc._panvoCdpEnabled = false; wc._panvoCdpDetached = true; });
      }
      let resolvedWinId = winId;
      if (resolvedWinId == null) {
        for (const [wid, w] of wins.entries()) {
          if (w?.view?.webContents === wc) { resolvedWinId = wid; break; }
        }
      }
      if (isWinDestroyed(resolvedWinId, wc) || wc._panvoCdpDetached) throw new Error('WebContents is destroyed.');
      if (resolvedWinId != null) network.wireCdpEvents(resolvedWinId, wc);
      if (!wc._panvoCdpEnabled) {
        const results = await Promise.allSettled(
          ['Page', 'Runtime', 'Network'].map(domain =>
            sendCdpWithTimeout(wc.debugger, `${domain}.enable`, undefined, 1500)
              .then(() => true)
              .catch(err => {
                logger.debug('mcp', `CDP ${domain}.enable skipped`, { winId: resolvedWinId, error: String(err?.message || err) });
                return false;
              })
          )
        );
        if (isWinDestroyed(resolvedWinId, wc) || wc._panvoCdpDetached) throw new Error('WebContents is destroyed.');
        if (results.some(r => r.status === 'fulfilled' && r.value === true)) wc._panvoCdpEnabled = true;
      }
      if (isWinDestroyed(resolvedWinId, wc) || wc._panvoCdpDetached) throw new Error('WebContents is destroyed.');
      return wc.debugger;
    })();
    try {
      return await wc._panvoCdpPromise;
    } finally {
      wc._panvoCdpPromise = null;
    }
  }

  async function cdpEval(wc, expression, awaitPromise = true, winId = null, timeoutMs = null) {
    const dbg = await ensureDebugger(wc, winId);
    const effectiveTimeout = Number.isFinite(Number(timeoutMs)) && Number(timeoutMs) > 0
      ? Number(timeoutMs)
      : (awaitPromise ? 30000 : 15000);
    const res = await sendCdpWithTimeout(dbg, 'Runtime.evaluate', {
      expression,
      awaitPromise,
      returnByValue: true,
      userGesture: true,
    }, effectiveTimeout);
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
      if (!wc._panvoOverlayEnabled) {
        await dbg.sendCommand('Overlay.enable');
        wc._panvoOverlayEnabled = true;
      }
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
          wc.debugger.sendCommand('Overlay.hideHighlight').catch(() => { /* overlay already hidden or detached */ });
        }
      }, 380);
    } catch (err) {
      logger.debug('mcp', 'Overlay.highlightRect skipped', { error: String(err?.message || err) });
    }
  }

  function waitForPageLoad(wc, timeoutMs = 15000, signal = null, winId = null) {
    return new Promise(resolve => {
      if (wc.isDestroyed() || signal?.aborted) return resolve({ loaded: false, reason: signal?.aborted ? 'aborted' : 'destroyed' });
      let done = false;
      let domReadyTimer = null;
      const wid = winId != null ? Number(winId) : null;
      const finish = (reason, extra = null) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        if (domReadyTimer) clearTimeout(domReadyTimer);
        wc.removeListener('dom-ready', onDomReady);
        wc.removeListener('did-stop-loading', onStop);
        wc.removeListener('did-fail-load', onFail);
        wc.removeListener('destroyed', onDestroy);
        if (signal) signal.removeEventListener('abort', onAbort);
        if (wid != null) loadWaiters.get(wid)?.delete(onDestroy);
        resolve({ loaded: reason === 'stop' || reason === 'dom-ready', reason, ...(extra || {}) });
      };
      const onDomReady = () => {
        if (done || domReadyTimer) return;
        domReadyTimer = setTimeout(() => finish('dom-ready'), 600);
        if (domReadyTimer.unref) domReadyTimer.unref();
      };
      const onStop = () => finish('stop');
      const onFail = (_e, errorCode, desc, failedUrl, isMainFrame) => {
        if (isMainFrame !== false && errorCode !== -3) {
          finish('fail', { errorCode, errorDescription: String(desc || ''), failedUrl: String(failedUrl || '') });
        }
      };
      const onDestroy = () => finish('destroyed');
      const onAbort = () => finish('aborted');
      if (wid != null) {
        if (!loadWaiters.has(wid)) loadWaiters.set(wid, new Set());
        loadWaiters.get(wid).add(onDestroy);
      }
      if (signal) signal.addEventListener('abort', onAbort, { once: true });
      const timer = setTimeout(() => finish('timeout'), Math.min(60000, Math.max(1000, Number(timeoutMs) || 15000)));
      wc.once('dom-ready', onDomReady);
      wc.once('did-stop-loading', onStop);
      wc.on('did-fail-load', onFail);
      wc.once('destroyed', onDestroy);
    });
  }

  // Electron's wc.loadURL() blocks until did-finish-load (which can hang 60s+ on heavy SPAs/ads).
  // Fire loadURL without blocking forever, and race against waitForPageLoad (dom-ready + 600ms / timeoutMs).
  function startBoundedLoadURL(wc, targetUrl, timeoutMs = 15000, winId = null, waitForLoad = true) {
    const ac = new AbortController();
    const loadP = waitForLoad !== false ? waitForPageLoad(wc, timeoutMs, ac.signal, winId) : null;
    let loadErr = null;
    const rawLoadP = Promise.resolve(wc.loadURL(targetUrl)).catch((err) => {
      if (err && err.code !== 'ERR_ABORTED') {
        loadErr = err;
        ac.abort();
      }
    });
    const waitPromise = loadP
      ? Promise.race([
          loadP,
          rawLoadP.then(() => (loadErr ? { loaded: false, reason: 'fail', error: loadErr } : loadP)),
        ])
      : rawLoadP.then(() => ({ loaded: !loadErr, reason: loadErr ? 'fail' : 'started', ...(loadErr ? { error: loadErr } : {}) }));
    return { ac, waitPromise, getLoadError: () => loadErr };
  }

  async function inspectBlankLinkAtPoint(wc, x, y, winId = null) {
    try {
      const res = await cdpEval(wc, `(() => {
        const isPanvoOverlay = (node) => {
          let cur = node;
          while (cur && cur.nodeType === 1) {
            if ((cur.id && String(cur.id).startsWith('__panvo_')) || (cur.hasAttribute && cur.hasAttribute('data-panvo-hud'))) return true;
            cur = cur.parentElement;
          }
          return false;
        };
        const stack = (typeof document.elementsFromPoint === 'function'
          ? document.elementsFromPoint(${Math.round(x)}, ${Math.round(y)})
          : [document.elementFromPoint(${Math.round(x)}, ${Math.round(y)})]).filter(Boolean);
        const el = stack.find(n => !isPanvoOverlay(n)) || null;
        if (!el) return null;
        const a = el.closest ? el.closest('a[href]') : null;
        if (!a) return null;
        const target = String(a.getAttribute('target') || '').trim().toLowerCase();
        if (target !== '_blank') return null;
        const href = a.href || '';
        if (!(href.startsWith('http://') || href.startsWith('https://'))) return null;
        return { href, text: (a.textContent || '').replace(/\\s+/g, ' ').trim().slice(0, 80) };
      })()`, false, winId);
      return (res && !res.error && res.href) ? res : null;
    } catch {
      return null;
    }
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
        const all = Array.from(document.querySelectorAll(${JSON.stringify(selector)}));
        if (!all.length) return { error: 'No element matches selector: ' + ${JSON.stringify(selector)} };
        const inViewport = all.find((n) => {
          const rect = n.getBoundingClientRect();
          return rect.width > 0 && rect.height > 0 && rect.top >= 0 && rect.left >= 0 && rect.top < window.innerHeight && rect.left < window.innerWidth;
        });
        const visibleAny = all.find((n) => {
          const rect = n.getBoundingClientRect();
          return rect.width > 0 && rect.height > 0;
        });
        const el = inViewport || visibleAny || all[0];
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
    await withAiFocusPreserved(wc, () => withAiCdpInputBypass(wc, async () => {
      await dbg.sendCommand('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y, button: 'none', clickCount: 0 });
      for (let i = 1; i <= count; i++) {
        await dbg.sendCommand('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: btn, clickCount: i });
        await dbg.sendCommand('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: btn, clickCount: i });
      }
    }));
  }

  function nativeVkField(keyCode) {
    // On macOS, CDP nativeVirtualKeyCode expects Carbon kVK_* hardware scan codes,
    // NOT Windows VK / ASCII codes (e.g. '+'=43 is kVK_ANSI_Comma, '`'=96 is kVK_F5/Dictation,
    // '6'/'7'=54/55 are kVK_RightCommand/kVK_Command). Omitting it on darwin lets Chromium
    // derive the proper macOS key event from key/code/windowsVirtualKeyCode.
    return process.platform === 'darwin' ? {} : { nativeVirtualKeyCode: keyCode };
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
    const nativeVk = nativeVkField(keyCode);
    await withAiFocusPreserved(wc, () => withAiCdpInputBypass(wc, async () => {
      await dbg.sendCommand('Input.dispatchKeyEvent', {
        type: text ? 'keyDown' : 'rawKeyDown',
        key, code,
        windowsVirtualKeyCode: keyCode,
        ...nativeVk,
        modifiers: modMask,
        ...(text ? { text, unmodifiedText: text } : {}),
      });
      await dbg.sendCommand('Input.dispatchKeyEvent', {
        type: 'keyUp',
        key, code,
        windowsVirtualKeyCode: keyCode,
        ...nativeVk,
        modifiers: modMask,
      });
    }));
  }

  let clipboardPasteQueue = Promise.resolve();
  function withClipboardLock(fn) {
    const next = clipboardPasteQueue.then(fn, fn);
    clipboardPasteQueue = next.catch(() => {});
    return next;
  }

  function getClipboard() {
    return electron.clipboard || null;
  }

  function snapshotUserClipboard() {
    const cb = getClipboard();
    if (!cb || typeof cb.writeText !== 'function') return null;
    try {
      const snap = {};
      if (typeof cb.readText === 'function') {
        const t = cb.readText();
        if (t) snap.text = t;
      }
      if (typeof cb.readHTML === 'function') {
        const h = cb.readHTML();
        if (h) snap.html = h;
      }
      if (typeof cb.readRTF === 'function') {
        const r = cb.readRTF();
        if (r) snap.rtf = r;
      }
      if (typeof cb.readImage === 'function') {
        const img = cb.readImage();
        if (img && typeof img.isEmpty === 'function' && !img.isEmpty()) snap.image = img;
      }
      return snap;
    } catch {
      return null;
    }
  }

  function restoreUserClipboard(snap) {
    const cb = getClipboard();
    if (!snap || !cb) return;
    const writeFallback = () => {
      try {
        let p = null;
        if (snap.image && typeof cb.writeImage === 'function') {
          p = cb.writeImage(snap.image);
        } else if (snap.text && typeof cb.writeText === 'function') {
          p = cb.writeText(snap.text);
        } else if (snap.html && typeof cb.writeHTML === 'function') {
          p = cb.writeHTML(snap.html);
        } else if (snap.rtf && typeof cb.writeRTF === 'function') {
          p = cb.writeRTF(snap.rtf);
        } else if (typeof cb.clear === 'function') {
          p = cb.clear();
        }
        if (p && typeof p.catch === 'function') p.catch(() => {});
      } catch { /* ignore */ }
    };
    try {
      // Electron 45+ exposes W3C-style clipboard.write(ClipboardItem[]) for atomic multi-format restore.
      const ClipboardItemCtor = electron.ClipboardItem;
      if (!snap.image && (snap.html || snap.rtf) && snap.text && typeof ClipboardItemCtor === 'function' && typeof cb.write === 'function') {
        const mimeMap = { 'text/plain': snap.text };
        if (snap.html) mimeMap['text/html'] = snap.html;
        if (snap.rtf) mimeMap['text/rtf'] = snap.rtf;
        const p = cb.write([new ClipboardItemCtor(mimeMap)]);
        if (p && typeof p.catch === 'function') p.catch(() => writeFallback());
        return;
      }
      if (!snap.image && (snap.html || snap.rtf) && snap.text && typeof ClipboardItemCtor !== 'function' && typeof cb.write === 'function') {
        const data = { text: snap.text };
        if (snap.html) data.html = snap.html;
        if (snap.rtf) data.rtf = snap.rtf;
        const p = cb.write(data);
        if (p && typeof p.catch === 'function') p.catch(() => writeFallback());
        return;
      }
      writeFallback();
    } catch {
      writeFallback();
    }
  }

  async function inspectFocusedEditor(wc, winId = null) {
    try {
      const res = await cdpEval(wc, `(() => {
        let doc = document;
        let el = doc.activeElement;
        let inIframe = false;
        let depth = 0;
        while (el && el.tagName === 'IFRAME' && depth < 4) {
          try {
            const innerDoc = el.contentDocument;
            if (!innerDoc) break;
            inIframe = true;
            doc = innerDoc;
            el = doc.activeElement;
            depth++;
          } catch { break; }
        }
        const formulaEl = document.querySelector('#t-formula-bar-input .cell-input, #t-formula-bar-input [contenteditable="true"], [data-testid="formula-bar-input"]');
        const formulaText = formulaEl ? String(formulaEl.innerText || formulaEl.textContent || formulaEl.value || '').slice(0, 4000) : null;
        const hasLargeCanvas = !!document.querySelector('.docs-texteventtarget-iframe, #waffle-grid-container, canvas') && Array.from(document.querySelectorAll('canvas')).some(c => {
          const r = c.getBoundingClientRect();
          return r.width >= 200 && r.height >= 150;
        });
        const hasDocsProxy = !!document.querySelector('.docs-texteventtarget-iframe, #waffle-grid-container');
        if (!el || el === doc.body || el === doc.documentElement) {
          if (inIframe && doc.body && doc.body.isContentEditable) {
            el = doc.body;
          } else {
            return { kind: (hasLargeCanvas || hasDocsProxy) ? 'canvas_proxy' : 'none', value: '', len: 0, formulaText, hasLargeCanvas: hasLargeCanvas || hasDocsProxy };
          }
        }
        const tag = (el.tagName || '').toLowerCase();
        const rect = typeof el.getBoundingClientRect === 'function' ? el.getBoundingClientRect() : { width: 0, height: 0, left: 0, top: 0 };
        const frameEl = inIframe ? doc.defaultView?.frameElement : null;
        const frameRect = frameEl && typeof frameEl.getBoundingClientRect === 'function' ? frameEl.getBoundingClientRect() : null;
        const isTinyOrOffscreen = (rect.width <= 4 || rect.height <= 4 || rect.left < -100 || rect.top < -100)
          || (frameRect && (frameRect.width <= 4 || frameRect.height <= 4 || frameRect.left < -100 || frameRect.top < -100));
        const isDocsEventFrame = !!(frameEl && String(frameEl.className || '').includes('docs-texteventtarget'));
        if (isDocsEventFrame || ((hasLargeCanvas || hasDocsProxy) && isTinyOrOffscreen)) {
          const v = String((tag === 'input' || tag === 'textarea') ? (el.value || '') : (el.innerText || el.textContent || '')).slice(0, 4000);
          return { kind: 'canvas_proxy', value: v, len: v.length, formulaText, hasLargeCanvas: true };
        }
        if (tag === 'input' || tag === 'textarea') {
          const v = String(el.value || '').slice(0, 4000);
          return { kind: tag, value: v, len: v.length, formulaText, hasLargeCanvas: hasLargeCanvas || hasDocsProxy };
        }
        if (el.isContentEditable) {
          const v = String(el.innerText || el.textContent || '').slice(0, 4000);
          return { kind: 'contenteditable', value: v, len: v.length, formulaText, hasLargeCanvas: hasLargeCanvas || hasDocsProxy };
        }
        return { kind: (hasLargeCanvas || hasDocsProxy) ? 'canvas_proxy' : 'none', value: '', len: 0, formulaText, hasLargeCanvas: hasLargeCanvas || hasDocsProxy };
      })()`, false, winId);
      return (res && typeof res === 'object' && typeof res.kind === 'string') ? res : null;
    } catch {
      return null;
    }
  }

  function evaluateWriteVerification(beforeState, afterState, text) {
    if (!text || !beforeState || !afterState) return {};
    if (afterState.formulaText !== null && beforeState.formulaText !== null && afterState.formulaText !== beforeState.formulaText) {
      return { verified: true };
    }
    if (afterState.kind === 'input' || afterState.kind === 'textarea' || afterState.kind === 'contenteditable') {
      const changed = afterState.value !== beforeState.value || afterState.len !== beforeState.len;
      if (changed) return { verified: true };
      return { verified: false, warning: 'Focused input value did not change after write; target may have lost focus or rejected input.' };
    }
    if (afterState.kind === 'none') {
      return { verified: false, warning: 'No editable element was focused during text write.' };
    }
    return {};
  }

  async function dispatchCharKey(dbg, ch) {
    if (ch === '\n' || ch === '\r') {
      const def = KEY_DEFS.Enter;
      const nativeVk = nativeVkField(def.keyCode);
      await dbg.sendCommand('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: def.key, code: def.code, windowsVirtualKeyCode: def.keyCode, ...nativeVk, text: def.text, unmodifiedText: def.text });
      await dbg.sendCommand('Input.dispatchKeyEvent', { type: 'keyUp', key: def.key, code: def.code, windowsVirtualKeyCode: def.keyCode, ...nativeVk });
      return;
    }
    if (ch === '\t') {
      const def = KEY_DEFS.Tab;
      const nativeVk = nativeVkField(def.keyCode);
      await dbg.sendCommand('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: def.key, code: def.code, windowsVirtualKeyCode: def.keyCode, ...nativeVk });
      await dbg.sendCommand('Input.dispatchKeyEvent', { type: 'keyUp', key: def.key, code: def.code, windowsVirtualKeyCode: def.keyCode, ...nativeVk });
      return;
    }
    const isAsciiLetter = ch.length === 1 && /[a-zA-Z]/.test(ch);
    const isAsciiDigit = ch.length === 1 && /[0-9]/.test(ch);
    const code = isAsciiLetter ? ('Key' + ch.toUpperCase()) : (isAsciiDigit ? ('Digit' + ch) : (ch === ' ' ? 'Space' : ''));
    const keyCode = (isAsciiLetter || isAsciiDigit || ch === ' ') ? ch.toUpperCase().charCodeAt(0) : 0;
    const nativeVk = nativeVkField(keyCode);
    await dbg.sendCommand('Input.dispatchKeyEvent', {
      type: 'keyDown',
      key: ch,
      ...(code ? { code } : {}),
      windowsVirtualKeyCode: keyCode,
      ...nativeVk,
      text: ch,
      unmodifiedText: ch,
    });
    await dbg.sendCommand('Input.dispatchKeyEvent', {
      type: 'keyUp',
      key: ch,
      ...(code ? { code } : {}),
      windowsVirtualKeyCode: keyCode,
      ...nativeVk,
    });
  }

  async function dispatchCharSequence(wc, text, winId = null) {
    const dbg = await ensureDebugger(wc, winId);
    const chars = Array.from(String(text || '').replace(/\r\n/g, '\n'));
    if (!chars.length) return;
    await withAiFocusPreserved(wc, () => withAiCdpInputBypass(wc, async () => {
      if (chars.length <= 200) {
        for (const ch of chars) { await dispatchCharKey(dbg, ch); }
      } else {
        await dispatchCharKey(dbg, chars[0]);
        const rest = chars.slice(1).join('');
        if (rest) await dbg.sendCommand('Input.insertText', { text: rest });
      }
    }));
  }

  async function dispatchTypeText(wc, text, winId = null, opts = {}) {
    if (!text) return { method: 'noop' };
    const dbg = await ensureDebugger(wc, winId);
    const beforeState = await inspectFocusedEditor(wc, winId);
    const useKeySeq = opts.byKey === true || beforeState?.kind === 'canvas_proxy';
    let method = useKeySeq ? 'key_sequence' : 'insert_text';
    if (useKeySeq) {
      await dispatchCharSequence(wc, text, winId);
    } else {
      await withAiFocusPreserved(wc, () => withAiCdpInputBypass(wc, () => dbg.sendCommand('Input.insertText', { text })));
    }
    let afterState = await inspectFocusedEditor(wc, winId);
    let verify = evaluateWriteVerification(beforeState, afterState, text);
    if (!useKeySeq && verify.verified === false && (beforeState?.kind === 'contenteditable' || beforeState?.hasLargeCanvas)) {
      await dispatchCharSequence(wc, text, winId);
      method = 'key_sequence_fallback';
      afterState = await inspectFocusedEditor(wc, winId);
      verify = evaluateWriteVerification(beforeState, afterState, text);
    }
    return { method, ...verify };
  }

  async function dispatchPasteText(wc, text, winId = null) {
    if (!text) return { method: 'noop' };
    const dbg = await ensureDebugger(wc, winId);
    const beforeState = await inspectFocusedEditor(wc, winId);
    const cb = getClipboard();
    let method = 'insert_text';
    if (cb && typeof cb.writeText === 'function') {
      let pastedViaClipboard = false;
      await withClipboardLock(async () => {
        const prevClip = snapshotUserClipboard();
        try {
          cb.writeText(text);
          const modMask = process.platform === 'darwin' ? MODIFIER_BITS.Meta : MODIFIER_BITS.Control;
          await withAiFocusPreserved(wc, () => withAiCdpInputBypass(wc, async () => {
            const nativeVk = nativeVkField(86);
            await dbg.sendCommand('Input.dispatchKeyEvent', {
              type: 'rawKeyDown',
              key: 'v',
              code: 'KeyV',
              windowsVirtualKeyCode: 86,
              ...nativeVk,
              modifiers: modMask,
              commands: ['paste'],
            });
            await dbg.sendCommand('Input.dispatchKeyEvent', {
              type: 'keyUp',
              key: 'v',
              code: 'KeyV',
              windowsVirtualKeyCode: 86,
              ...nativeVk,
              modifiers: modMask,
            });
            await sleep(80);
          }));
          pastedViaClipboard = true;
          method = 'clipboard_paste';
        } catch {
          pastedViaClipboard = false;
        } finally {
          restoreUserClipboard(prevClip);
        }
      });
      if (!pastedViaClipboard) {
        await withAiFocusPreserved(wc, () => withAiCdpInputBypass(wc, () => dbg.sendCommand('Input.insertText', { text })));
      }
    } else {
      await withAiFocusPreserved(wc, () => withAiCdpInputBypass(wc, () => dbg.sendCommand('Input.insertText', { text })));
    }
    const afterState = await inspectFocusedEditor(wc, winId);
    const verify = evaluateWriteVerification(beforeState, afterState, text);
    return { method, ...verify };
  }

  async function clearFocusedInput(wc, winId = null) {
    try {
      const cleared = await cdpEval(wc, `(() => {
        let doc = document;
        let el = doc.activeElement;
        let depth = 0;
        while (el && el.tagName === 'IFRAME' && depth < 4) {
          try {
            const innerDoc = el.contentDocument;
            if (!innerDoc) break;
            doc = innerDoc;
            el = doc.activeElement;
            depth++;
          } catch {
            break;
          }
        }
        if (!el || el === doc.body || el === doc.documentElement) {
          if (doc !== document && doc.body && doc.body.isContentEditable) {
            el = doc.body;
          } else {
            return false;
          }
        }
        const win = doc.defaultView || window;
        const tag = (el.tagName || '').toLowerCase();
        if (tag === 'input' || tag === 'textarea') {
          const proto = tag === 'textarea' ? win.HTMLTextAreaElement.prototype : win.HTMLInputElement.prototype;
          const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
          if (setter) setter.call(el, '');
          else el.value = '';
          el.dispatchEvent(new win.Event('input', { bubbles: true }));
          el.dispatchEvent(new win.Event('change', { bubbles: true }));
          return true;
        }
        if (el.isContentEditable) {
          if (typeof doc.execCommand === 'function') {
            try {
              const sel = win.getSelection && win.getSelection();
              if (sel) {
                const range = doc.createRange();
                range.selectNodeContents(el);
                sel.removeAllRanges();
                sel.addRange(range);
              }
              if (doc.execCommand('delete', false, null)) {
                el.dispatchEvent(new win.Event('input', { bubbles: true }));
                return true;
              }
            } catch {}
          }
          el.textContent = '';
          el.dispatchEvent(new win.Event('input', { bubbles: true }));
          return true;
        }
        return false;
      })()`, false, winId);
      if (cleared) return true;
    } catch (err) {
      logger.debug('mcp', 'clearFocusedInput fallback to select-all+backspace', { winId, error: String(err?.message || err) });
    }
    await dispatchKey(wc, 'a', [process.platform === 'darwin' ? 'Meta' : 'Control'], winId);
    await dispatchKey(wc, 'Backspace', [], winId);
    return false;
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
        location: windowSurface.normalizeLocation(t.aiLocation, 'desktop'),
        rendering: t.aiRendering !== false,
        privacyLocked: isPrivacyLocked(id, t),
        recording: replay.isRecording(id),
        loading: !!t.loading,
        pendingTakeover,
      });
    }
    return out;
  }

  function emitHud(winId, client, text, active = true) {
    if (winId == null) return;
    const numId = Number(winId);
    emitToRenderer({
      type: 'ai-action-hud',
      winId: numId,
      clientName: client?.name || 'AI',
      color: client?.color || CLIENT_COLORS[0],
      text: String(text || ''),
      active: !!active,
    });
    const t = wins.get(numId);
    if (t && !t._closed && !t.humanTakeover) {
      showMuseHud(hudCtx, t, {
        actionKey: 'mcp',
        detail: String(text || ''),
        agentName: client?.name || t.aiOwnerClientName || 'AI',
        accentColor: client?.color || t.aiOwnerColor || CLIENT_COLORS[0],
        avatar: client?.avatar || '',
        holdMs: active ? 15000 : 4500,
      });
    }
  }

  function extractDangerousHost(wcOrUrl) {
    try {
      const raw = typeof wcOrUrl === 'string'
        ? wcOrUrl
        : (wcOrUrl && !wcOrUrl.isDestroyed?.() && typeof wcOrUrl.getURL === 'function' ? wcOrUrl.getURL() : '');
      if (!raw || !/^https?:\/\//i.test(raw)) return '';
      return new URL(raw).hostname.toLowerCase();
    } catch {
      return '';
    }
  }
  function isDangerousHostAllowed(wcOrUrl) {
    const host = extractDangerousHost(wcOrUrl);
    if (!host) return false;
    const list = getConfig().alwaysAllowDangerousHosts;
    return Array.isArray(list) && list.includes(host);
  }
  function addAlwaysAllowDangerousHost(wcOrUrl) {
    const host = extractDangerousHost(wcOrUrl);
    if (!host) return '';
    const cfg = getConfig();
    if (!cfg.alwaysAllowDangerousHosts.includes(host)) {
      cfg.alwaysAllowDangerousHosts.push(host);
      saveStore();
    }
    return host;
  }

  function createApprovalPrompt({ kind, winId, client, reason, label, toolName, taskId, profileId = '', onApproved, onAllowAlways, timeoutSec = 180, risk = '', riskReason = '', allowTimed = true, cwd = '', command = '', language = '', code = '', filePath = '', fileAction = '', ttlMs = 300000 }) {
    const approvalId = 'apr_' + (approvalSeq++);
    const resolvedProfileId = String(profileId || resolveClientProfileId(client, winId) || '').trim();
    const t = wins.get(winId);
    const approvalUrl = (t?.view?.webContents && !t.view.webContents.isDestroyed?.() && typeof t.view.webContents.getURL === 'function')
      ? (t.view.webContents.getURL() || t?.url || '')
      : (t?.url || '');
    const approvalHost = extractDangerousHost(approvalUrl);
    const effectiveAllowTimed = allowTimed !== false && risk !== 'high';
    const p = new Promise(resolve => {
      const timer = setTimeout(() => {
        pendingApprovals.delete(approvalId);
        closeTakeoverNotification(approvalId);
        emitToRenderer({ type: 'approval-resolved', id: approvalId, winId, kind, status: 'timeout' });
        finishTask(taskId, 'timeout', null, `User did not respond within ${timeoutSec}s.`);
        resolve({ status: 'timeout', approved: false });
      }, Math.round(timeoutSec * 1000));
      if (timer.unref) timer.unref();
      pendingApprovals.set(approvalId, {
        id: approvalId,
        taskId,
        kind,
        toolName: toolName || null,
        profileId: resolvedProfileId,
        winId,
        clientId: client.clientId,
        clientName: client.name,
        reason,
        label,
        host: approvalHost,
        risk: risk || '',
        riskReason: riskReason || '',
        allowTimed: effectiveAllowTimed,
        cwd: cwd || '',
        command: command || '',
        language: language || '',
        code: code || '',
        filePath: filePath || '',
        fileAction: fileAction || '',
        ttlMs,
        createdAt: Date.now(),
        onApproved,
        onAllowAlways,
        resolve,
        timer,
      });
      const eventType = kind === 'eval'
        ? 'eval-permission-requested'
        : (kind === 'local_exec'
          ? 'local-exec-permission-requested'
          : (kind === 'tool' ? 'tool-permission-requested' : 'dangerous-action-requested'));
      emitToRenderer({
        type: eventType,
        id: approvalId,
        taskId,
        winId,
        toolName: toolName || null,
        profileId: resolvedProfileId,
        clientId: client.clientId || '',
        clientName: client.name,
        reason,
        label,
        url: approvalUrl,
        host: approvalHost,
        risk: risk || '',
        riskReason: riskReason || '',
        allowTimed: effectiveAllowTimed,
        cwd: cwd || '',
        command: command || '',
        language: language || '',
        code: code || '',
        filePath: filePath || '',
        fileAction: fileAction || '',
        ttlMs,
        title: t?.title || 'AI 窗口',
      });
      if (Notification.isSupported()) {
        try {
          const lang = getStore()?.settings?.language || 'zh-CN';
          const displayName = client.clientId === 'default' ? (lang === 'en-US' ? 'Master Token' : (lang === 'zh-TW' ? '主權杖' : '主令牌')) : client.name;
          const n = new Notification({
            title: kind === 'eval'
              ? (lang === 'en-US' ? `Panvo · ${displayName} Requests Script Access` : (lang === 'zh-TW' ? `Panvo · ${displayName} 申請暫時指令碼權限` : `Panvo · ${displayName} 申请临时脚本权限`))
              : kind === 'local_exec'
                ? (lang === 'en-US' ? `Panvo · ${displayName} Requests Local Execution` : (lang === 'zh-TW' ? `Panvo · ${displayName} 請求本機執行權限` : `Panvo · ${displayName} 请求本机执行权限`))
                : kind === 'tool'
                  ? (lang === 'en-US' ? `Panvo · ${displayName} Requests Tool Permission` : (lang === 'zh-TW' ? `Panvo · ${displayName} 請求工具權限` : `Panvo · ${displayName} 请求工具权限`))
                  : (lang === 'en-US' ? `Panvo · ${displayName} Requests Action Confirmation` : (lang === 'zh-TW' ? `Panvo · ${displayName} 請求危險操作確認` : `Panvo · ${displayName} 请求危险操作确认`)),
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
        } catch (err) {
          logger.debug('mcp', 'Approval notification failed', { approvalId, error: String(err?.message || err) });
        }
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

    const approved = decision === 'allow' || decision === 'allow_once' || decision === 'allow_timed' || decision === 'allow_always';
    if (!approved) {
      const byClient = !!opts.cancelledByClient;
      const finalStatus = byClient ? 'cancelled' : 'denied';
      const errMsg = byClient ? 'Cancelled by AI client.' : 'User denied the request.';
      emitToRenderer({ type: 'approval-resolved', id: approvalId, winId: item.winId, kind: item.kind, status: finalStatus });
      finishTask(item.taskId, finalStatus, { approved: false, decision: byClient ? 'cancelled' : decision, ...(byClient ? { cancelledBy: 'client' } : {}) }, errMsg);
      item.resolve({ status: finalStatus, approved: false });
      return { ok: true, status: finalStatus };
    }

    let execResult = { approved: true, decision };
    try {
      if (item.kind === 'eval') {
        const mode = decision === 'allow_once' ? 'once' : 'timed';
        const dur = Number(opts.durationSec) || 300;
        auth.grantTempEval(item.clientId, item.winId, mode, dur);
        execResult = { approved: true, mode, durationSec: mode === 'once' ? null : dur };
      } else if (item.kind === 'local_exec') {
        // 高危命令禁止 5 分钟免审批或始终允许，仅支持单次放行
        const allowTimedGrant = item.allowTimed !== false && item.risk !== 'high';
        if (decision === 'allow_timed' && allowTimedGrant && item.toolName) {
          const dur = Number(opts.durationSec) || 300;
          grantTempLocalExec(item.clientId, item.profileId, item.toolName, dur);
          execResult = { approved: true, decision: 'allow_timed', durationSec: dur };
        } else {
          execResult = { approved: true, decision: 'allow_once' };
        }
        if (typeof item.onApproved === 'function') {
          execResult = await item.onApproved();
        }
      } else {
        if (item.kind === 'dangerous' && decision === 'allow_always') {
          const host = item.host || extractDangerousHost(wins.get(item.winId)?.view?.webContents || wins.get(item.winId)?.url || '');
          if (host) {
            addAlwaysAllowDangerousHost(`https://${host}/`);
            const queuedSameHost = [];
            for (const [otherId, otherItem] of pendingApprovals.entries()) {
              if (!otherItem || otherItem.kind !== 'dangerous') continue;
              const otherHost = otherItem.host || extractDangerousHost(wins.get(otherItem.winId)?.view?.webContents || wins.get(otherItem.winId)?.url || '');
              if (otherHost && otherHost === host) queuedSameHost.push(otherId);
            }
            for (const otherId of queuedSameHost) {
              resolveApproval(otherId, 'allow').catch(() => {});
            }
          }
          if (typeof item.onAllowAlways === 'function') {
            await item.onAllowAlways();
          }
        } else if (item.kind === 'tool' && decision === 'allow_always') {
          if (item.toolName) {
            grantSessionToolAllow(item.clientId, item.profileId, item.toolName);
            // 自动放行当前队列中同一客户端/身份下相同工具的并发待审弹窗
            const queuedSame = [];
            for (const [otherId, otherItem] of pendingApprovals.entries()) {
              if (!otherItem || otherItem.kind !== 'tool' || otherItem.toolName !== item.toolName) continue;
              const sameClient = !!(item.clientId && otherItem.clientId && otherItem.clientId === item.clientId);
              const sameProfile = !!(item.profileId && otherItem.profileId && otherItem.profileId === item.profileId);
              if (sameClient || sameProfile) queuedSame.push(otherId);
            }
            for (const otherId of queuedSame) {
              resolveApproval(otherId, 'allow_once').catch(() => {});
            }
          }
          if (typeof item.onAllowAlways === 'function') {
            await item.onAllowAlways();
          }
        }
        if (typeof item.onApproved === 'function') {
          execResult = await item.onApproved();
        }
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

  function resolveTakeover(takeoverId, note = 'User completed manual action.', status = 'completed', errorReason = null, opts = {}) {
    const item = pendingTakeovers.get(takeoverId);
    if (!item) return { ok: false, error: 'Takeover request not found or already resolved.' };
    clearTimeout(item.timer);
    pendingTakeovers.delete(takeoverId);
    const finalStatus = status === 'cancelled' ? 'cancelled' : 'completed';
    const t = wins.get(item.winId);
    const wc = t?.view?.webContents;
    const liveUrl = (wc && !wc.isDestroyed() && typeof wc.getURL === 'function' ? wc.getURL() : '') || t?.url || '';
    const liveTitle = (wc && !wc.isDestroyed() && typeof wc.getTitle === 'function' ? wc.getTitle() : '') || t?.title || '';
    const annotations = Array.isArray(t?.aiPendingAnnotations) ? t.aiPendingAnnotations.splice(0) : [];
    if (t) { t.humanTakeover = false; hideMuseHud(hudCtx, t); syncAiPipWheelGuard(t); touchAiWin(t); }
    const returnToDrawer = !opts?.keepExpanded && (item.locationBeforeTakeover === 'drawer' || t?.aiReturnLocation === 'drawer') && t && !t._closed;
    if (opts?.keepExpanded && t) t.aiReturnLocation = null;
    if (returnToDrawer) {
      t.aiPip = true;
      try { t.view?.setBorderRadius?.(11); } catch {}
      t.aiReturnLocation = null;
      syncAiPipWheelGuard(t);
      windowSurface.setLocation(item.winId, 'drawer');
    }
    if (returnToDrawer || t?.aiPip) releaseAiViewFocus(wc, true);
    closeTakeoverNotification(takeoverId);
    emitToRenderer({ type: 'ai-takeover-state', winId: item.winId, active: false });
    emitToRenderer({ type: 'takeover-resolved', id: takeoverId, winId: item.winId, status: finalStatus, returnedToDrawer: !!returnToDrawer });
    const durationMs = Math.max(0, Date.now() - (item.createdAt || Date.now()));
    const resObj = { status: finalStatus, winId: item.winId, durationMs, url: liveUrl, title: liveTitle, annotations, note, location: t ? (t.aiLocation || 'desktop') : 'desktop' };
    if (item.taskId) finishTask(item.taskId, finalStatus, resObj, finalStatus === 'cancelled' ? (errorReason || 'User cancelled takeover.') : null);
    sendState();
    item.resolve(resObj);
    return { ok: true, status: finalStatus, returnedToDrawer: !!returnToDrawer };
  }

  function resolveTakeoverByWinId(winId, note = 'User completed manual action.', status = 'completed', opts = {}) {
    const numId = Number(winId);
    for (const [tid, item] of pendingTakeovers.entries()) {
      if (item && Number(item.winId) === numId) return resolveTakeover(tid, note, status, null, opts);
    }
    return { ok: false };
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
          if (k === 'winId' || k === 'inWindow') {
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
    if (name === 'browser_batch') return `批量执行 ${Array.isArray(args.steps) ? args.steps.length : 0} 步操作 [已脱敏]`;
    if (name === 'local_run_shell') return scrubSecrets(hudText);
    if (name === 'local_run_code') return `运行 ${String(args.language || '本地')} 脚本 [${String(args.code ?? '').length}字]`;
    if (name === 'local_workspace_file') return scrubSecrets(hudText);
    return hudText;
  }

  async function probePageChanges(wc, beforeUrl, beforeEpoch = null) {
    const afterUrl = (wc && !wc.isDestroyed() && typeof wc.getURL === 'function') ? (wc.getURL() || '') : '';
    const urlChanged = !!(beforeUrl && afterUrl && beforeUrl !== afterUrl);
    const state = (wc && !wc.isDestroyed()) ? await probePageState(wc, 150) : { hasModal: false, toasts: [], epoch: null };
    const out = { urlChanged };
    if (urlChanged && wc && !wc.isDestroyed() && typeof wc.getTitle === 'function') {
      const title = String(wc.getTitle() || '').trim().slice(0, 80);
      if (title) out.title = title;
    }
    if (typeof beforeEpoch === 'number' && typeof state.epoch === 'number') {
      out.domChanged = state.epoch !== beforeEpoch;
    }
    if (state && state.hasModal === true) {
      out.modalOpen = true;
      if (state.modalLabel) out.modalLabel = state.modalLabel;
    }
    if (Array.isArray(state?.toasts) && state.toasts.length) {
      out.toasts = state.toasts;
    }
    if (out.urlChanged) {
      out.summary = out.title ? `页面已跳转至「${out.title}」` : '页面已跳转';
    } else if (out.modalOpen) {
      out.summary = out.modalLabel ? `打开了弹窗「${out.modalLabel}」` : '打开了弹窗';
    } else if (Array.isArray(out.toasts) && out.toasts.length) {
      out.summary = `页面提示：${String(out.toasts[0]).slice(0, 40)}`;
    } else if (out.domChanged === true) {
      out.summary = '页面内容已更新';
    } else if (out.domChanged === false) {
      out.summary = '页面无明显变化';
    }
    return out;
  }

  async function triggerDomClickFallback(wc, id, targetMeta, selector) {
    if (!wc || wc.isDestroyed()) return { ok: false };
    const domRefId = targetMeta?.domRefId;
    const backendNodeId = targetMeta?.backendDOMNodeId;
    const sel = selector || targetMeta?.selector || '';
    const fireSyntheticClickJs = `function(el) {
      if (!el) return false;
      try { el.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' }); } catch {}
      const r = el.getBoundingClientRect ? el.getBoundingClientRect() : { left: 0, top: 0, width: 0, height: 0 };
      const cx = r.left + r.width / 2;
      const cy = r.top + r.height / 2;
      const common = { bubbles: true, cancelable: true, composed: true, view: el.ownerDocument?.defaultView || window, clientX: cx, clientY: cy, button: 0, buttons: 1 };
      try { if (typeof PointerEvent === 'function') el.dispatchEvent(new PointerEvent('pointerdown', { ...common, pointerId: 1, pointerType: 'mouse', isPrimary: true })); } catch {}
      try { el.dispatchEvent(new MouseEvent('mousedown', common)); } catch {}
      try { if (typeof PointerEvent === 'function') el.dispatchEvent(new PointerEvent('pointerup', { ...common, buttons: 0, pointerId: 1, pointerType: 'mouse', isPrimary: true })); } catch {}
      try { el.dispatchEvent(new MouseEvent('mouseup', { ...common, buttons: 0 })); } catch {}
      if (typeof el.click === 'function') { el.click(); return true; }
      try { el.dispatchEvent(new MouseEvent('click', { ...common, buttons: 0 })); return true; } catch {}
      return false;
    }`;
    return withAiCdpInputBypass(wc, async () => {
      if (domRefId) {
        const res = await cdpEval(wc, `(() => {
          const el = document.querySelector('[data-panvo-ref=' + ${JSON.stringify(JSON.stringify(String(domRefId)))} + ']');
          if (!el) return { ok: false };
          return { ok: (${fireSyntheticClickJs})(el), method: 'dom-ref' };
        })()`, false, id, 2000).catch(() => null);
        if (res?.ok) return res;
      }
      if (backendNodeId) {
        try {
          const dbg = await ensureDebugger(wc, id);
          const resolved = await sendCdpWithTimeout(dbg, 'DOM.resolveNode', { backendNodeId }, 2000);
          const objectId = resolved?.object?.objectId;
          if (objectId) {
            const called = await sendCdpWithTimeout(dbg, 'Runtime.callFunctionOn', {
              objectId,
              functionDeclaration: `function() { return (${fireSyntheticClickJs})(this); }`,
              returnByValue: true,
            }, 2000);
            if (called?.result?.value === true) return { ok: true, method: 'backend-node' };
          }
        } catch { /* fallback to selector */ }
      }
      if (sel) {
        const res = await cdpEval(wc, `(() => {
          const el = document.querySelector(${JSON.stringify(sel)});
          if (!el) return { ok: false };
          return { ok: (${fireSyntheticClickJs})(el), method: 'selector' };
        })()`, false, id, 2000).catch(() => null);
        if (res?.ok) return res;
      }
      return { ok: false };
    });
  }

  async function readScrollState(wc, id) {
    const fallback = { x: 0, y: 0, width: 1280, height: 800, scrollWidth: 1280, scrollHeight: 800, maxY: 0, atTop: true, atBottom: true, progressPct: 100 };
    if (!wc || wc.isDestroyed()) return fallback;
    const res = await cdpEval(wc, `(() => {
      const se = document.scrollingElement || document.documentElement || document.body;
      const x = Math.round(window.scrollX || (se ? se.scrollLeft : 0) || 0);
      const y = Math.round(window.scrollY || (se ? se.scrollTop : 0) || 0);
      const width = Math.round(window.innerWidth || (se ? se.clientWidth : 1280) || 1280);
      const height = Math.round(window.innerHeight || (se ? se.clientHeight : 800) || 800);
      const scrollWidth = Math.round((se ? se.scrollWidth : width) || width);
      const scrollHeight = Math.round((se ? se.scrollHeight : height) || height);
      const maxY = Math.max(0, scrollHeight - height);
      const atTop = y <= 2;
      const atBottom = maxY <= 2 || y >= maxY - 2;
      const progressPct = maxY > 0 ? Math.min(100, Math.max(0, Math.round((y / maxY) * 100))) : 100;
      return { x, y, width, height, scrollWidth, scrollHeight, maxY, atTop, atBottom, progressPct };
    })()`, false, id, 3000).catch(() => null);
    return (res && typeof res.y === 'number') ? res : fallback;
  }

  async function scrollWindowOrContainerFallback(wc, id, dx, dy, to) {
    if (!wc || wc.isDestroyed()) return null;
    const res = await cdpEval(wc, `(() => {
      const to = ${JSON.stringify(to || '')};
      const dx = ${Math.round(Number(dx) || 0)};
      const dy = ${Math.round(Number(dy) || 0)};
      const se = document.scrollingElement || document.documentElement || document.body;
      const readWin = () => {
        const x = Math.round(window.scrollX || (se ? se.scrollLeft : 0) || 0);
        const y = Math.round(window.scrollY || (se ? se.scrollTop : 0) || 0);
        const width = Math.round(window.innerWidth || (se ? se.clientWidth : 1280) || 1280);
        const height = Math.round(window.innerHeight || (se ? se.clientHeight : 800) || 800);
        const scrollHeight = Math.round((se ? se.scrollHeight : height) || height);
        const maxY = Math.max(0, scrollHeight - height);
        return { x, y, width, height, scrollHeight, maxY, atTop: y <= 2, atBottom: maxY <= 2 || y >= maxY - 2, progressPct: maxY > 0 ? Math.min(100, Math.max(0, Math.round((y / maxY) * 100))) : 100 };
      };
      const bWin = readWin();
      if (to === 'top') {
        window.scrollTo({ top: 0, behavior: 'instant' });
      } else if (to === 'bottom') {
        window.scrollTo({ top: bWin.scrollHeight, behavior: 'instant' });
      } else {
        window.scrollBy({ left: dx, top: dy, behavior: 'instant' });
      }
      const aWin = readWin();
      if (aWin.x !== bWin.x || aWin.y !== bWin.y) {
        return { ...aWin, beforeX: bWin.x, beforeY: bWin.y, moved: true, container: null };
      }
      // Window did not move: try largest visible scrollable inner container (common in SPAs)
      let best = null;
      let bestArea = 0;
      const nodes = document.querySelectorAll('main, section, article, div');
      const limit = Math.min(nodes.length, 400);
      for (let i = 0; i < limit; i++) {
        const el = nodes[i];
        if (!el || el === se || el === document.body || el === document.documentElement) continue;
        const canY = el.scrollHeight > el.clientHeight + 20;
        const canX = el.scrollWidth > el.clientWidth + 20;
        if (!canY && !canX) continue;
        const st = window.getComputedStyle(el);
        const oy = st.overflowY || '';
        const ox = st.overflowX || '';
        const scrollableY = canY && (oy === 'auto' || oy === 'scroll' || oy === 'overlay');
        const scrollableX = canX && (ox === 'auto' || ox === 'scroll' || ox === 'overlay');
        if (!scrollableY && !scrollableX) continue;
        const r = el.getBoundingClientRect();
        if (r.width < 120 || r.height < 120) continue;
        const area = r.width * r.height;
        if (area > bestArea) { bestArea = area; best = el; }
      }
      if (best) {
        const bx = Math.round(best.scrollLeft || 0);
        const by = Math.round(best.scrollTop || 0);
        if (to === 'top') best.scrollTop = 0;
        else if (to === 'bottom') best.scrollTop = best.scrollHeight;
        else { best.scrollLeft += dx; best.scrollTop += dy; }
        const ax = Math.round(best.scrollLeft || 0);
        const ay = Math.round(best.scrollTop || 0);
        const maxY = Math.max(0, Math.round(best.scrollHeight - best.clientHeight));
        const tag = best.tagName.toLowerCase();
        const cid = best.id ? '#' + best.id : '';
        return {
          x: ax, y: ay, beforeX: bx, beforeY: by,
          width: Math.round(best.clientWidth || bWin.width),
          height: Math.round(best.clientHeight || bWin.height),
          scrollHeight: Math.round(best.scrollHeight || bWin.scrollHeight),
          maxY,
          atTop: ay <= 2,
          atBottom: maxY <= 2 || ay >= maxY - 2,
          progressPct: maxY > 0 ? Math.min(100, Math.max(0, Math.round((ay / maxY) * 100))) : 100,
          moved: ax !== bx || ay !== by,
          container: tag + cid,
        };
      }
      return { ...aWin, beforeX: bWin.x, beforeY: bWin.y, moved: false, container: null };
    })()`, false, id, 4000).catch(() => null);
    return res;
  }

  async function captureWindowSnapshot(winIdArg, snapArgs = {}, perf = {}) {
    const { id, t, wc } = getAiWin(winIdArg);
    attachConsoleHook(id, wc);
    const prevSnap = lastSnapshots.get(id);
    const curUrl = logicalUrlOf(t, wc);
    const sameUrl = !!(prevSnap && prevSnap.url === curUrl);
    const scopeKey = JSON.stringify({
      selector: snapArgs.selector ? String(snapArgs.selector).trim() : '',
      query: snapArgs.query ? String(snapArgs.query).trim() : '',
      viewportOnly: snapArgs.viewportOnly === true,
      interactiveOnly: snapArgs.interactiveOnly === true,
      focusModal: snapArgs.focusModal !== false,
    });
    const includeText = (snapArgs.diff || snapArgs.query) ? false : (snapArgs.viewportOnly ? snapArgs.includeText === true : snapArgs.includeText !== false);
    const canUseEpochCache = snapArgs.forceRefresh !== true && sameUrl && prevSnap.scopeKey === scopeKey && typeof prevSnap.domEpoch === 'number' && (snapArgs.diff === true || !includeText || prevSnap.includeText === true);

    if (canUseEpochCache) {
      const curEpoch = await getDomEpoch(wc, 100);
      if (
        curEpoch &&
        curEpoch.epoch === prevSnap.domEpoch &&
        curEpoch.scrollY === prevSnap.scrollY &&
        curEpoch.modalSig === prevSnap.modalSig
      ) {
        perf.cacheHit = true;
        perf.source = 'cache';
        perf.elementCount = prevSnap.elements?.length || 0;
        const cachedScopeMeta = {
          ...(prevSnap.scope && prevSnap.scope !== 'full' ? { scope: prevSnap.scope } : {}),
          ...(prevSnap.scopedToModal ? { scopedToModal: true, ...(prevSnap.modalLabel ? { modalLabel: prevSnap.modalLabel } : {}) } : {}),
        };
        if (snapArgs.diff === true) {
          return {
            winId: id,
            url: curUrl,
            title: prevSnap.title,
            source: 'cache',
            unchanged: true,
            ...cachedScopeMeta,
            diff: {
              hasPrevious: true,
              urlChanged: false,
              titleChanged: false,
              added: [],
              removed: [],
              changed: [],
              summary: '页面无变化（命中 DOM 纪元缓存，跳过重读）',
            },
          };
        }
        return {
          winId: id,
          url: curUrl,
          title: prevSnap.title,
          source: 'cache',
          cached: true,
          ...cachedScopeMeta,
          elementCount: prevSnap.elements?.length || 0,
          tree: prevSnap.treeText,
          textPreview: prevSnap.text || '',
        };
      }
    }

    let cdpSend = null;
    try {
      const dbg = await ensureDebugger(wc, id);
      cdpSend = (m, p) => dbg.sendCommand(m, p);
    } catch (err) {
      logger.debug('mcp', 'Snapshot falling back to DOM mode without CDP', { winId: id, error: String(err?.message || err) });
    }
    const prevMaxRef = sameUrl ? (prevSnap.lastRefIndex || prevSnap.elements?.length || 0) : 0;
    const tAx = Date.now();
    const snap = await captureAxSnapshot(wc, cdpSend, {
      maxNodes: snapArgs.maxNodes || snapArgs.maxElements || 250,
      includeText,
      selector: snapArgs.selector,
      query: snapArgs.query,
      viewportOnly: snapArgs.viewportOnly === true,
      interactiveOnly: snapArgs.interactiveOnly === true,
      focusModal: snapArgs.focusModal !== false,
      startRefIndex: prevMaxRef,
    });
    perf.axMs = (perf.axMs || 0) + (Date.now() - tAx);
    perf.source = snap.source;
    perf.elementCount = snap.elements.length;
    if (snap.prunedCount > 0) perf.prunedCount = snap.prunedCount;
    const snapUrl = (snap.url && !String(snap.url).startsWith('data:text/html')) ? snap.url : curUrl;
    snap.url = snapUrl;
    snap.scopeKey = scopeKey;
    snap.includeText = includeText;
    const epochInfo = await getDomEpoch(wc, 80);
    if (epochInfo) {
      snap.domEpoch = epochInfo.epoch;
      snap.scrollY = epochInfo.scrollY;
      snap.modalSig = epochInfo.modalSig;
    }
    const isPartial = !!(snap.scopedToModal || snapArgs.selector || snapArgs.viewportOnly || snapArgs.query);
    if (isPartial && prevSnap && prevSnap.url === snapUrl && prevSnap.refMap) {
      const mergedRefMap = new Map(prevSnap.refMap);
      for (const [k, v] of snap.refMap.entries()) mergedRefMap.set(k, v);
      snap.refMap = mergedRefMap;
      snap.lastRefIndex = Math.max(prevSnap.lastRefIndex || prevSnap.elements?.length || 0, snap.lastRefIndex || 0);
    }
    lastSnapshots.set(id, snap);
    const scopeMeta = {
      ...(snap.scope && snap.scope !== 'full' ? { scope: snap.scope } : {}),
      ...(snap.scopedToModal ? { scopedToModal: true, ...(snap.modalLabel ? { modalLabel: snap.modalLabel } : {}) } : {}),
      ...(snap.scopeNotFound ? { scopeNotFound: snap.scopeNotFound } : {}),
      ...(snap.prunedCount > 0 ? { prunedCount: snap.prunedCount } : {}),
    };
    if (snapArgs.diff) {
      const diff = diffSnapshots(prevSnap, snap);
      const isUnchangedDiff = !!(diff.hasPrevious && !diff.urlChanged && !diff.titleChanged && !diff.added.length && !diff.removed.length && !diff.changed.length);
      if (isUnchangedDiff) {
        return {
          winId: id,
          url: snapUrl,
          title: snap.title,
          source: snap.source,
          ...scopeMeta,
          unchanged: true,
          diff,
        };
      }
      const compactDiff = (diff.urlChanged && (diff.added.length + diff.removed.length > 30))
        ? {
          hasPrevious: true,
          urlChanged: true,
          previousUrl: diff.previousUrl,
          titleChanged: diff.titleChanged,
          addedCount: diff.added.length,
          removedCount: diff.removed.length,
          changed: diff.changed.slice(0, 20),
          summary: `${diff.summary}（页面已整体切换，已省略全量增删列表，请直接查看 tree）`,
        }
        : diff;
      return {
        winId: id,
        url: snapUrl,
        title: snap.title,
        source: snap.source,
        ...scopeMeta,
        diff: compactDiff,
        tree: snap.treeText.slice(0, 6000),
      };
    }
    return {
      winId: id,
      url: snapUrl,
      title: snap.title,
      source: snap.source,
      ...scopeMeta,
      elementCount: snap.elements.length,
      tree: snap.treeText,
      textPreview: snap.text || '',
    };
  }

  function validateUploadFilePaths(args) {
    const rawFiles = Array.isArray(args.files) ? args.files : (args.filePath ? [args.filePath] : []);
    if (!rawFiles.length) throw new Error('files (array of absolute paths) or filePath is required.');
    const sensitivePatterns = [
      /(^|\/)\.(ssh|gnupg|aws|kube|docker)(\/|$)/i,
      /(^|\/)\.config\/(cayo-browser|panvo)(\/|$)/i,
      /\/Library\/Keychains(\/|$)/i,
      /\/Library\/Application Support\/(Panvo|cayo-browser|Google\/Chrome|Chromium|Microsoft Edge|BraveSoftware|Arc|Firefox)(\/|$)/i,
      /\/AppData\/(Roaming|Local)\/(Panvo|cayo-browser|Google\/Chrome|Chromium|Microsoft\/Edge|BraveSoftware|Mozilla\/Firefox)(\/|$)/i,
      /^[a-z]:\/Windows\/(System32|SysWOW64)\/config\/(SAM|SYSTEM|SECURITY)(\/|$)/i,
      /\/NTUSER\.DAT$/i,
      /(^|\/)(Cookies|Login Data|Local State|Web Data|store\.json|mcp-token|id_rsa|id_ed25519|id_ecdsa|credentials|\.npmrc|\.pypirc|\.netrc)$/i,
      /(^|\/)\.env(\.[^/]+)?$/i,
      /^(?:[a-z]:)?\/etc\/(shadow|passwd|sudoers)$/i,
    ];
    const isSensitivePath = (p) => {
      const norm = String(p || '').replace(/\\/g, '/');
      return sensitivePatterns.some(re => re.test(norm));
    };
    const cfg = getConfig();
    const home = os.homedir();
    // 默认上传白名单仅放行 Downloads、AI 下载目录与系统临时目录，防止 Documents 等工作目录被误传
    const rawRoots = [
      path.join(home, 'Downloads'),
      cfg.aiDownloadDir ? cfg.aiDownloadDir.trim() : '',
      network.defaultAiDownloadBaseDir(),
      os.tmpdir(),
      ...(process.platform !== 'win32' ? ['/tmp', '/private/tmp'] : []),
    ].filter(Boolean);
    const allowedRoots = new Set();
    for (const r of rawRoots) {
      const resolved = path.resolve(r);
      allowedRoots.add(resolved);
      try { allowedRoots.add(fs.realpathSync(resolved)); } catch { /* directory may not exist yet */ }
    }
    const isAllowedPath = (p) => {
      const isWin = process.platform === 'win32';
      const pCmp = isWin ? p.toLowerCase() : p;
      for (const root of allowedRoots) {
        const rCmp = isWin ? root.toLowerCase() : root;
        if (pCmp === rCmp || pCmp.startsWith(rCmp + path.sep)) return true;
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
      try { real = fs.realpathSync(abs); } catch { /* file existence checked below */ }
      if (isSensitivePath(real)) throw new Error(`SENSITIVE_FILE_BLOCKED: Blocked sensitive file path: ${real}`);
      if (!isAllowedPath(real)) {
        throw new Error(`UPLOAD_PATH_NOT_ALLOWED: File path is outside allowed upload directories (Downloads, AI download folder, temp): ${abs}`);
      }
      if (!fs.existsSync(real) || !fs.statSync(real).isFile()) {
        throw new Error(`File not found or not a regular file: ${abs}`);
      }
      resolvedFiles.push(real);
    }
    return resolvedFiles;
  }

  function countPendingRestoreWindows(args, client) {
    const cfg = getConfig();
    const now = Date.now();
    const rawSaved = Array.isArray(cfg.savedAiWindows) ? cfg.savedAiWindows : [];
    const isOwnedByClient = (item) =>
      item && (item.clientId === client.clientId || (item.partition === client.partition && item.clientName === client.name));
    const wantAll = args.all === true;
    const filterSet = Array.isArray(args.aliases) && args.aliases.length
      ? new Set(args.aliases.map(a => String(a).trim().toLowerCase()))
      : null;
    const freshCandidates = rawSaved.filter(item => {
      if (!item || (item.savedAt && now - item.savedAt > SAVED_WINDOW_TTL_MS)) return false;
      if (!wantAll && !isOwnedByClient(item)) return false;
      if (filterSet && !filterSet.has(String(item.alias || '').toLowerCase())) return false;
      if (item.alias) {
        const byAlias = resolveWinId(item.alias);
        if (byAlias !== null && wins.get(byAlias)?.aiManaged && !wins.get(byAlias)?._closed) return false;
      }
      return true;
    });
    const maxRestore = filterSet
      ? Math.min(20, filterSet.size)
      : Math.min(10, Math.max(1, Number(args.limit) || (wantAll ? 10 : DEFAULT_RESTORE_LIMIT)));
    return Math.min(freshCandidates.length, maxRestore);
  }

  async function checkClickOcclusion(wc, x, y, selector, targetMeta, winId) {
    const expr = `(() => {
      const x = ${JSON.stringify(x)}, y = ${JSON.stringify(y)};
      const sel = ${JSON.stringify(String(selector || ''))};
      const expectedTag = ${JSON.stringify(String(targetMeta?.tag || '').toLowerCase())};
      const expectedRole = ${JSON.stringify(String(targetMeta?.role || '').toLowerCase())};
      const expectedName = ${JSON.stringify(String(targetMeta?.name || '').trim().toLowerCase().slice(0, 80))};
      const isPanvoOverlay = (el) => {
        if (!el || el.nodeType !== 1) return false;
        let cur = el;
        while (cur && cur.nodeType === 1) {
          if ((cur.id && String(cur.id).startsWith('__panvo_')) || (cur.hasAttribute && cur.hasAttribute('data-panvo-hud'))) return true;
          cur = cur.parentElement;
        }
        return false;
      };
      const stack = (typeof document.elementsFromPoint === 'function' ? document.elementsFromPoint(x, y) : [document.elementFromPoint(x, y)]).filter(Boolean);
      const hit = stack.find(el => !isPanvoOverlay(el)) || null;
      if (!hit) return null;
      if (sel) {
        let target = null;
        try { target = document.querySelector(sel); } catch {}
        if (target && (hit === target || target.contains(hit) || hit.contains(target))) return { occluded: false };
      } else {
        const hitTag = (hit.tagName || '').toLowerCase();
        const hitRole = (hit.getAttribute && (hit.getAttribute('role') || '') || '').toLowerCase();
        const hitText = ((hit.getAttribute && hit.getAttribute('aria-label')) || hit.innerText || hit.textContent || '').trim().toLowerCase().slice(0, 120);
        if ((expectedTag && hitTag === expectedTag) || (expectedRole && hitRole === expectedRole)) return { occluded: false };
        if (expectedName && hitText && (hitText.includes(expectedName) || expectedName.includes(hitText))) return { occluded: false };
        const interactiveParent = hit.closest ? hit.closest('a,button,input,select,textarea,[role="button"],[role="link"],[role="menuitem"],[role="tab"],[tabindex]') : null;
        if (interactiveParent && expectedName) {
          const pText = ((interactiveParent.getAttribute && interactiveParent.getAttribute('aria-label')) || interactiveParent.innerText || interactiveParent.textContent || '').trim().toLowerCase().slice(0, 120);
          if (pText && (pText.includes(expectedName) || expectedName.includes(pText))) return { occluded: false };
        }
        if (!expectedTag && !expectedRole && !expectedName) return { occluded: false };
      }
      return {
        occluded: true,
        occludedBy: {
          tag: (hit.tagName || '').toLowerCase(),
          id: hit.id || null,
          className: typeof hit.className === 'string' ? hit.className.trim().slice(0, 80) : null,
          role: hit.getAttribute ? (hit.getAttribute('role') || null) : null,
          text: String(hit.innerText || hit.textContent || '').trim().slice(0, 80) || null,
        },
      };
    })()`;
    return await cdpEval(wc, expr, false, winId);
  }

  // --- Tool Execution ---
  async function handleToolCall(rawName, args = {}, clientCtx = null) {
    const client = clientCtx || auth.defaultClientContext();
    const legacyMap = {
      browser_press_key: 'browser_key',
      browser_get_console_logs: 'browser_get_logs',
      browser_request_human_takeover: 'browser_request_takeover',
    };
    const isLegacyTakeover = rawName === 'browser_request_human_takeover';
    const name = legacyMap[rawName] || rawName;

    validateToolArgs(name, args);

    const isLocalExecTool = LOCAL_EXEC_TOOLS.has(name);
    const reqScope = TOOL_SCOPES[name] || (name === 'browser_set_window_mode' ? 'interact' : null);
    if (reqScope && name !== 'browser_eval' && !isLocalExecTool && !auth.hasScope(client, reqScope)) {
      throw new Error(`PERMISSION_DENIED: Client "${client.name}" lacks "${reqScope}" scope required for ${name}.`);
    }
    if (name === 'browser_restore_windows' && args.all === true && !auth.hasScope(client, 'admin')) {
      throw new Error(`PERMISSION_DENIED: Client "${client.name}" lacks "admin" scope required for all: true in browser_restore_windows.`);
    }

    const targetWinId = args.winId !== undefined ? resolveWinId(args.winId) : null;
    const refMeta = (targetWinId != null && args.ref) ? lastSnapshots.get(targetWinId)?.refMap?.get(args.ref) : null;
    const hudText = formatHudAction(name, args, refMeta);
    const auditSummary = sanitizeAuditSummary(name, args, hudText);

    const tCallStart = Date.now();
    const activeProfileId = resolveClientProfileId(client, targetWinId);
    let localExecCtx = null;
    if (isLocalExecTool) {
      const recordLocalReject = (status, errorMsg, extra = {}) => {
        pushAuditLog({
          clientId: client.clientId || client.id || 'default',
          clientName: client.name,
          profileId: activeProfileId,
          partition: client.partition || '',
          winId: null,
          alias: null,
          tool: name,
          summary: auditSummary,
          status,
          error: String(errorMsg || '').slice(0, 200),
          durationMs: Date.now() - tCallStart,
          ...extra,
        });
      };

      const permState = getEffectiveToolPermission(name, activeProfileId);
      if (permState === 'deny') {
        const errMsg = `TOOL_DISABLED: Tool "${name}" is disabled for container "${activeProfileId || client.name}". Enable it in Panvo Settings -> Multi-Account Containers -> AI Permissions.`;
        recordLocalReject('denied', errMsg);
        throw new Error(errMsg);
      }

      const allowedFolders = getLocalWorkspaceFolders(activeProfileId);
      if (!allowedFolders.length) {
        const errMsg = `LOCAL_WORKSPACE_REQUIRED: No authorized workspace folder is bound to container "${activeProfileId || client.name}". Please add at least one allowed folder in Panvo Settings -> Multi-Account Containers -> AI Permissions.`;
        recordLocalReject('blocked', errMsg);
        throw new Error(errMsg);
      }

      const userDataDir = getUserDataDir();
      let resolvedCwd = '';
      let resolvedFilePath = '';
      if (name === 'local_workspace_file') {
        const rawPath = String(args.path || '').trim();
        if (!rawPath) {
          const errMsg = 'INVALID_ARGUMENTS: path is required for local_workspace_file.';
          recordLocalReject('error', errMsg);
          throw new Error(errMsg);
        }
        const effectivePath = resolveWorkspaceTargetPath(rawPath, allowedFolders);
        const sens = checkSensitivePath(effectivePath, { userDataDir });
        if (sens.blocked) {
          const errMsg = `LOCAL_PATH_BLOCKED: ${sens.reason}`;
          recordLocalReject('blocked', errMsg);
          throw new Error(errMsg);
        }
        const boundary = checkAllowedFolders(effectivePath, allowedFolders);
        if (!boundary.allowed) {
          const errMsg = `LOCAL_PATH_BLOCKED: ${boundary.reason}`;
          recordLocalReject('blocked', errMsg);
          throw new Error(errMsg);
        }
        resolvedFilePath = sens.resolvedPath;
      } else {
        const cwdCheck = resolveAndGuardCwd(args.cwd, allowedFolders, { userDataDir });
        if (!cwdCheck.ok) {
          const errMsg = cwdCheck.blocked ? `LOCAL_PATH_BLOCKED: ${cwdCheck.error}` : cwdCheck.error;
          recordLocalReject(cwdCheck.blocked ? 'blocked' : 'error', errMsg);
          throw new Error(errMsg);
        }
        resolvedCwd = cwdCheck.cwd;
      }

      const riskInfo = classifyToolCallRisk(name, args);
      const isHighRisk = riskInfo.risk === 'high';
      const needsApproval = isHighRisk || (permState === 'ask' && !hasTempLocalExecGrant(client.clientId, activeProfileId, name));
      if (needsApproval) {
        const toolLabel = TOOL_LABEL_MAP.get(name) || name;
        const askReason = isHighRisk && riskInfo.reason
          ? `${riskInfo.reason} (${auditSummary})`
          : (auditSummary || `请求执行 ${toolLabel}`);
        const task = createTask('local_exec_permission', {
          clientId: client.clientId,
          clientName: client.name,
          winId: null,
          summary: `请求本机权限：${toolLabel}`,
        });
        const { approvalId, promise } = createApprovalPrompt({
          kind: 'local_exec',
          toolName: name,
          winId: null,
          client,
          profileId: activeProfileId,
          reason: askReason,
          label: toolLabel,
          taskId: task.id,
          risk: riskInfo.risk,
          riskReason: riskInfo.reason || '',
          allowTimed: !isHighRisk,
          cwd: resolvedCwd,
          command: name === 'local_run_shell' ? String(args.command || '') : '',
          language: name === 'local_run_code' ? String(args.language || '') : '',
          code: name === 'local_run_code' ? String(args.code || '').slice(0, 4000) : '',
          filePath: resolvedFilePath,
          fileAction: name === 'local_workspace_file' ? String(args.action || '') : '',
          ttlMs: 300000,
        });
        task.onCancel = () => resolveApproval(approvalId, 'deny', { cancelledByClient: true });
        const outcome = await promise;
        if (!outcome?.approved) {
          const errMsg = outcome?.status === 'timeout'
            ? `TOOL_PERMISSION_TIMEOUT: User did not approve "${name}" in time.`
            : `TOOL_PERMISSION_DENIED: User denied permission to call "${name}".`;
          recordLocalReject('denied', errMsg, { risk: riskInfo.risk });
          throw new Error(errMsg);
        }
      }

      const cfg = getConfig();
      const extraSecrets = [cfg.token, ...(cfg.clients || []).map(c => c?.token).filter(Boolean)].filter(Boolean);
      localExecCtx = {
        allowedFolders,
        userDataDir,
        extraSecrets,
        risk: riskInfo.risk,
      };
    } else if (name !== 'browser_eval' && name in DEFAULT_TOOL_PERMISSIONS) {
      const permState = getEffectiveToolPermission(name, activeProfileId);
      if (permState === 'deny') {
        throw new Error(`TOOL_DISABLED: Tool "${name}" is disabled in Panvo Settings -> Privacy & Security -> AI Permissions.`);
      }
      if (permState === 'ask' && !hasSessionToolAllow(client.clientId, activeProfileId, name)) {
        // 弹窗审批前先校验窗口归属/隐私锁与敏感上传路径，避免非法或越权请求骚扰用户
        if (name === 'browser_upload_file') {
          getAiWin(args.winId, { requireWrite: true, client });
          validateUploadFilePaths(args);
        } else if (args.winId !== undefined && !['browser_list_downloads', 'browser_get_audit_logs', 'browser_poll_events'].includes(name)) {
          getAiWin(args.winId, {
            allowDuringTakeover: ['browser_close', 'browser_release_window', 'browser_request_eval_permission', 'browser_request_takeover', 'browser_stop_recording'].includes(name),
            requireWrite: WRITE_TOOLS.has(name),
            client,
          });
        }
        const toolLabel = TOOL_LABEL_MAP.get(name) || name;
        let askReason = auditSummary || `请求调用工具 ${name}`;
        if (name === 'browser_restore_windows' && !args.clear && !args.listOnly) {
          const pendingCount = countPendingRestoreWindows(args, client);
          askReason = `恢复已关闭 AI 窗口（待恢复 ${pendingCount} 个）`;
        }
        const task = createTask('tool_permission', {
          clientId: client.clientId,
          clientName: client.name,
          winId: targetWinId,
          summary: `请求工具权限：${toolLabel}`,
        });
        const { approvalId, promise } = createApprovalPrompt({
          kind: 'tool',
          toolName: name,
          winId: targetWinId,
          client,
          profileId: activeProfileId,
          reason: askReason,
          label: toolLabel,
          taskId: task.id,
        });
        task.onCancel = () => resolveApproval(approvalId, 'deny', { cancelledByClient: true });
        const outcome = await promise;
        if (!outcome?.approved) {
          throw new Error(outcome?.status === 'timeout'
            ? `TOOL_PERMISSION_TIMEOUT: User did not approve "${name}" in time.`
            : `TOOL_PERMISSION_DENIED: User denied permission to call "${name}".`);
        }
      }
    }
    if (args.requireConfirm === true && ['browser_type', 'browser_paste', 'browser_key', 'browser_scroll'].includes(name)) {
      getAiWin(args.winId, { requireWrite: true, client });
      const toolLabel = TOOL_LABEL_MAP.get(name) || name;
      const confirmReason = String(args.confirmReason || auditSummary || `请求确认执行 ${toolLabel}`);
      const task = createTask('dangerous_confirm', {
        clientId: client.clientId,
        clientName: client.name,
        winId: targetWinId,
        summary: `确认操作：${toolLabel}`,
      });
      const { approvalId, promise } = createApprovalPrompt({
        kind: 'dangerous',
        toolName: name,
        winId: targetWinId,
        client,
        profileId: activeProfileId,
        reason: confirmReason,
        label: toolLabel,
        taskId: task.id,
      });
      task.onCancel = () => resolveApproval(approvalId, 'deny', { cancelledByClient: true });
      const outcome = await promise;
      if (!outcome?.approved) {
        throw new Error(outcome?.status === 'timeout'
          ? `TOOL_PERMISSION_TIMEOUT: User did not approve "${name}" in time.`
          : `TOOL_PERMISSION_DENIED: User denied permission to call "${name}".`);
      }
    }
    const approvalMs = Date.now() - tCallStart;
    const t0 = Date.now();
    const perf = {};
    if (targetWinId != null && wins.get(targetWinId)?.aiManaged) {
      emitHud(targetWinId, client, hudText, true);
    }

    try {
      const result = await executeToolInner(name, args, client, isLegacyTakeover, perf, localExecCtx);
      let auditWinId = targetWinId;
      let auditAlias = targetWinId != null ? (wins.get(targetWinId)?.aiAlias || null) : (args.alias || null);
      let actionSummary = '';
      let auditExitCode;
      const jsonBlock = (name === 'browser_screenshot' && result?.content?.[1]?.type === 'text')
        ? result.content[1]
        : (result?.content?.[0]?.type === 'text' ? result.content[0] : null);
      if (jsonBlock?.text) {
        try {
          const parsed = JSON.parse(jsonBlock.text);
          if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
            if (auditWinId == null && typeof parsed.winId === 'number' && Number.isFinite(parsed.winId)) {
              auditWinId = parsed.winId;
              if (!auditAlias && parsed.alias) auditAlias = parsed.alias;
            }
            if (parsed.exitCode !== undefined && parsed.exitCode !== null) {
              auditExitCode = parsed.exitCode;
            }
            const refMeta = (args.ref && auditWinId != null) ? (lastSnapshots.get(auditWinId)?.refMap?.get(args.ref) || null) : null;
            actionSummary = parsed.actionSummary || formatActionResultSummary(name, args, parsed, refMeta);
            if (actionSummary && !parsed.actionSummary) {
              parsed.actionSummary = actionSummary;
              jsonBlock.text = JSON.stringify(parsed);
            }
          }
        } catch { /* non-JSON tool output */ }
      }
      const execMs = Date.now() - t0;
      const phases = {};
      if (approvalMs >= 10) phases.approvalMs = approvalMs;
      Object.assign(phases, perf);
      pushAuditLog({
        clientId: client.clientId || client.id || 'default',
        clientName: client.name,
        profileId: activeProfileId || resolveClientProfileId(client, auditWinId) || '',
        partition: (auditWinId != null ? wins.get(auditWinId)?.aiPartition : '') || client.partition || '',
        winId: auditWinId,
        alias: auditAlias,
        tool: name,
        summary: auditSummary,
        ...(actionSummary ? { actionSummary } : {}),
        ...(auditExitCode !== undefined ? { exitCode: auditExitCode } : {}),
        ...(localExecCtx?.risk ? { risk: localExecCtx.risk } : {}),
        status: 'ok',
        durationMs: execMs + approvalMs,
        execMs,
        ...(Object.keys(phases).length ? { phases } : {}),
      });
      if (targetWinId != null && wins.get(targetWinId)?.aiManaged) {
        emitHud(targetWinId, client, hudText, false);
      }
      if (auditWinId != null) {
        const curTab = wins.get(auditWinId);
        if (curTab?.aiManaged && curTab.aiInHost && curTab.aiPip && curTab.aiLocation !== 'drawer') {
          windowSurface.schedulePipPreview(auditWinId, 100);
        }
      }
      return result;
    } catch (err) {
      const errWinId = targetWinId != null ? targetWinId : (typeof err?.auditWinId === 'number' && Number.isFinite(err.auditWinId) ? err.auditWinId : null);
      const errAlias = errWinId != null
        ? (wins.get(errWinId)?.aiAlias || err?.auditAlias || args.alias || null)
        : (err?.auditAlias || args.alias || null);
      const execMs = Date.now() - t0;
      const phases = {};
      if (approvalMs >= 10) phases.approvalMs = approvalMs;
      Object.assign(phases, perf);
      pushAuditLog({
        clientId: client.clientId || client.id || 'default',
        clientName: client.name,
        profileId: activeProfileId || resolveClientProfileId(client, errWinId) || '',
        partition: (errWinId != null ? wins.get(errWinId)?.aiPartition : '') || client.partition || '',
        winId: errWinId,
        alias: errAlias,
        tool: name,
        summary: auditSummary,
        status: 'error',
        error: String(err?.message || err).slice(0, 200),
        durationMs: execMs + approvalMs,
        execMs,
        ...(Object.keys(phases).length ? { phases } : {}),
      });
      if (targetWinId != null && wins.get(targetWinId)?.aiManaged) {
        emitHud(targetWinId, client, '', false);
      }
      throw err;
    }
  }

  async function executeToolInner(name, args, client, isLegacyTakeover, perf = {}, localExecCtx = null) {
    const needWrite = WRITE_TOOLS.has(name);

    switch (name) {
      case 'browser_list_windows': {
        const allWins = listAiWindows();
        const windows = args.onlyMine === true
          ? allWins.filter(w => w.ownerClientId === client.clientId)
          : allWins;
        return {
          content: [{
            type: 'text',
            text: JSON.stringify({
              windows,
              ...(args.onlyMine === true ? { onlyMine: true, totalCount: allWins.length } : {}),
              currentClient: { id: client.clientId, name: client.name, partition: client.partition },
            }, null, 2),
          }],
        };
      }

      case 'browser_open': {
        const rawUrl = String(args.url || 'about:blank').trim();
        const targetUrl = validateAiUrl(rawUrl, { profileId: resolveClientProfileId(client), extraFolders: client?.extraWorkspaceFolders });
        const wantAlias = args.alias ? String(args.alias).trim().slice(0, 40) : '';
        let attachToWinId = null;
        if (args.inWindow !== undefined && args.inWindow !== null && String(args.inWindow).trim() !== '') {
          const { id: hostId } = getAiWin(args.inWindow, { requireWrite: false, allowDuringTakeover: true, client });
          attachToWinId = hostId;
        }
        let winId = null;
        let reused = false;

        if (wantAlias) {
          const hit = resolveWinId(wantAlias);
          if (hit !== null && wins.get(hit)?.aiManaged) {
            winId = hit;
            reused = true;
          }
        } else if (!args.newWindow && attachToWinId === null) {
          const ownWins = listAiWindows().filter(w => w.ownerClientId === client.clientId);
          let targetHost = '';
          try { targetHost = new URL(targetUrl).hostname.toLowerCase().replace(/^www\./, ''); } catch {}
          const ownExisting = (targetHost && ownWins.find(w => {
            try { return new URL(w.url || '').hostname.toLowerCase().replace(/^www\./, '') === targetHost; } catch { return false; }
          })) || ownWins[0];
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
          try { await ensureDebugger(wc, winId); } catch (err) {
            logger.debug('mcp', 'Pre-load debugger attach skipped (reused)', { winId, error: String(err?.message || err) });
          }
          if (isWinDestroyed(winId, wc)) throw new Error(`Window #${winId} closed while opening.`);
          const tLoad = Date.now();
          const { ac, waitPromise, getLoadError } = startBoundedLoadURL(wc, targetUrl, args.timeoutMs || 15000, winId, args.waitForLoad !== false);
          if (isWinDestroyed(winId, wc)) { ac.abort(); throw new Error(`Window #${winId} closed while loading.`); }
          const reusedLocation = windowSurface.normalizeLocation(t.aiLocation, 'desktop');
          emitToRenderer({ type: 'ai-window-opened', winId, url: targetUrl, title: t.title || targetUrl, reused: true, location: reusedLocation, rendering: !!t.aiRendering, alias: t.aiAlias || null, ownerClientId: t.aiOwnerClientId || client.clientId, ownerClientName: client.name, ownerColor: client.color });
          if (args.waitForLoad !== false) {
            const loadRes = await waitPromise;
            perf.loadMs = Date.now() - tLoad;
            if (loadRes?.reason === 'destroyed' || isWinDestroyed(winId, wc)) throw new Error(`Window #${winId} closed while loading.`);
            if (getLoadError() && loadRes?.reason === 'fail' && loadRes?.error) throw loadRes.error;
            if (loadRes?.reason === 'dom-ready') await sleep(40);
          }
          syncMuseHudOnLoad(hudCtx, t);
          persistSavedAiWindows();
          return {
            content: [{
              type: 'text',
              text: JSON.stringify({
                winId, alias: t.aiAlias || null, reused: true,
                ownerClientName: t.aiOwnerClientName || client.name,
                mode: t.aiPip ? 'pip' : 'normal',
                location: reusedLocation,
                rendering: !!t.aiRendering,
                url: isWinDestroyed(winId, wc) ? targetUrl : (wc.getURL() || targetUrl),
                title: isWinDestroyed(winId, wc) ? '' : (wc.getTitle() || ''),
                partition: t.aiPartition || client.partition,
              }, null, 2),
            }],
          };
        }

        winId = createWin(targetUrl, null, null, false, client.profileId || '', { aiManaged: true, partition: client.partition, deferLoad: true });
        const { t, wc } = getAiWin(winId, { allowDuringTakeover: true });
        t.aiPip = getConfig().defaultWindowLocation !== 'normal';
        t.humanTakeover = false;
        t.aiOwnerClientId = client.clientId;
        t.aiOwnerClientName = client.name;
        t.aiOwnerColor = client.color;
        t.aiPartition = client.partition;
        if (client.profileId) t.profileId = client.profileId;
        if (wantAlias) t.aiAlias = wantAlias;
        const initLocation = windowSurface.initAiWindowSurface(t, {});
        touchAiWin(t);
        const initZoom = t.aiPip ? calcPipZoom(t, t.bounds?.width) : (t.aiNormalZoom || 1);
        t.zoom = initZoom; t.effectiveZoom = initZoom;
        try { wc.setZoomFactor(initZoom); } catch { /* webContents destroyed */ }
        await primeBlankRenderer(wc);
        if (isWinDestroyed(winId, wc)) throw new Error(`Window #${winId} closed while initializing.`);
        attachConsoleHook(winId, wc);
        try { await ensureDebugger(wc, winId); } catch (err) {
          logger.debug('mcp', 'Pre-load debugger attach skipped', { winId, error: String(err?.message || err) });
        }
        if (isWinDestroyed(winId, wc)) throw new Error(`Window #${winId} closed while initializing.`);
        const cleanupFailedOpen = (err) => {
          const e = err instanceof Error ? err : new Error(String(err));
          e.auditWinId = winId;
          e.auditAlias = t.aiAlias || wantAlias || null;
          if (!isWinDestroyed(winId, wc)) {
            try { closeWin(winId); } catch {}
            emitToRenderer({ type: 'ai-window-closed', winId });
          }
          throw e;
        };
        const tLoad = Date.now();
        const shouldLoad = targetUrl !== 'about:blank' || (typeof wc.getURL === 'function' && wc.getURL() !== 'about:blank');
        const bounded = shouldLoad
          ? startBoundedLoadURL(wc, targetUrl, args.timeoutMs || 15000, winId, args.waitForLoad !== false && targetUrl !== 'about:blank')
          : null;
        const loadP = (args.waitForLoad !== false && targetUrl !== 'about:blank' && bounded) ? bounded.waitPromise : null;
        if (isWinDestroyed(winId, wc)) { bounded?.ac?.abort(); cleanupFailedOpen(new Error(`Window #${winId} closed while loading.`)); }
        let inferredGroupWinId = attachToWinId;
        if (inferredGroupWinId === null) {
          let targetHost = '';
          try { targetHost = new URL(targetUrl).hostname.toLowerCase().replace(/^www\./, ''); } catch {}
          if (targetHost) {
            const sameHost = listAiWindows().find(w => {
              if (w.winId === winId || w.ownerClientId !== client.clientId) return false;
              try { return new URL(w.url || '').hostname.toLowerCase().replace(/^www\./, '') === targetHost; } catch { return false; }
            });
            if (sameHost) inferredGroupWinId = sameHost.winId;
          }
        }
        emitToRenderer({
          type: 'ai-window-opened',
          winId,
          url: targetUrl,
          title: t.title || targetUrl,
          pip: t.aiPip,
          location: initLocation,
          rendering: !!t.aiRendering,
          alias: t.aiAlias || null,
          ...(attachToWinId !== null ? { attachToWinId } : {}),
          ownerClientId: client.clientId,
          ownerClientName: client.name,
          ownerColor: client.color,
        });
        if (loadP) {
          const loadRes = await loadP;
          perf.loadMs = Date.now() - tLoad;
          if (loadRes?.reason === 'fail') cleanupFailedOpen(new Error(`Failed to load URL: ${targetUrl}`));
          if (loadRes?.reason === 'destroyed' || isWinDestroyed(winId, wc)) cleanupFailedOpen(new Error(`Window #${winId} closed while loading.`));
          if (loadRes?.reason === 'dom-ready') await sleep(40);
        }
        syncMuseHudOnLoad(hudCtx, t);
        persistSavedAiWindows();
        sendState();
        return {
          content: [{
            type: 'text',
            text: JSON.stringify({
              winId, alias: t.aiAlias || null, reused: false,
              ...(inferredGroupWinId !== null ? { openedAsTab: true, tabGroupWinId: inferredGroupWinId } : {}),
              ownerClientName: client.name,
              mode: t.aiPip ? 'pip' : 'normal',
              location: t.aiLocation || initLocation,
              rendering: !!t.aiRendering,
              url: wc.isDestroyed() ? targetUrl : (logicalUrlOf(t, wc) || targetUrl),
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

      case 'browser_set_window_location': {
        const { id } = getAiWin(args.winId, { requireWrite: true, client });
        const loc = args.location === 'drawer' ? 'drawer' : 'desktop';
        const res = windowSurface.setLocation(id, loc, { fromRenderer: false });
        persistSavedAiWindows();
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
        const oldAlias = t.aiAlias ? String(t.aiAlias).trim().toLowerCase() : '';
        t.aiAlias = alias;
        if (oldAlias && oldAlias !== alias.toLowerCase()) {
          const cfg = getConfig();
          if (Array.isArray(cfg.savedAiWindows)) {
            cfg.savedAiWindows = cfg.savedAiWindows.filter(
              item => String(item?.alias || '').trim().toLowerCase() !== oldAlias
            );
          }
        }
        persistSavedAiWindows();
        emitToRenderer({ type: 'ai-window-updated', winId: id, alias, ownerClientName: t.aiOwnerClientName });
        sendState();
        return { content: [{ type: 'text', text: JSON.stringify({ ok: true, winId: id, alias }) }] };
      }

      case 'browser_restore_windows': {
        const cfg = getConfig();
        const isOwnedByClient = (item) =>
          item && (item.clientId === client.clientId || (item.partition === client.partition && item.clientName === client.name));
        const wantAll = args.all === true;

        if (wantAll && !auth.hasScope(client, 'admin')) {
          throw new Error(`PERMISSION_DENIED: Client "${client.name}" lacks "admin" scope required for all: true in browser_restore_windows.`);
        }

        if (args.clear === true) {
          const prev = Array.isArray(cfg.savedAiWindows) ? cfg.savedAiWindows : [];
          if (wantAll) {
            cfg.savedAiWindows = [];
            saveStore();
            return { content: [{ type: 'text', text: JSON.stringify({ cleared: true, scope: 'all', clearedCount: prev.length, restoredCount: 0, windows: [] }, null, 2) }] };
          }
          const remaining = prev.filter(item => !isOwnedByClient(item));
          const clearedCount = prev.length - remaining.length;
          cfg.savedAiWindows = remaining;
          saveStore();
          return { content: [{ type: 'text', text: JSON.stringify({ cleared: true, scope: 'self', clearedCount, restoredCount: 0, windows: [] }, null, 2) }] };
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
        const candidates = saved.filter(item => {
          if (!wantAll && !isOwnedByClient(item)) return false;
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
            return null;
          }
          const itemPart = item.partition || client.partition;
          const itemUrl = String(item.url || '').trim();
          if (itemUrl && itemUrl !== 'about:blank') {
            for (const [wid, w] of wins.entries()) {
              if (!w || !w.aiManaged || w._closed) continue;
              if (w.aiAlias) continue;
              const wPart = w.aiPartition || AI_PARTITION;
              if (wPart !== itemPart) continue;
              const wc = w.view?.webContents;
              const liveUrl = (wc && !wc.isDestroyed() && typeof wc.getURL === 'function' ? wc.getURL() : '') || w.url || '';
              if (liveUrl === itemUrl) return wid;
            }
          }
          return null;
        };
        const maxRestore = filterSet
          ? Math.min(20, filterSet.size)
          : Math.min(10, Math.max(1, Number(args.limit) || (wantAll ? 10 : DEFAULT_RESTORE_LIMIT)));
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
          const targetUrl = validateAiUrl(item.url || 'about:blank', { profileId: item.profileId || resolveClientProfileId(client) });
          const part = item.partition || client.partition;
          // 保留原窗口归属，防止借 restore 绕过窗口锁接管他人窗口
          const ownerClientId = item.clientId || client.clientId;
          const ownerClientName = item.clientName || (item.clientId ? item.clientId : client.name);
          const ownerColor = auth.resolveOwnerColor(ownerClientId, ownerClientName);
          const winId = createWin(targetUrl, null, null, false, item.profileId || '', { aiManaged: true, partition: part, deferLoad: true });
          const { t, wc } = getAiWin(winId, { allowDuringTakeover: true });
          t.aiPip = item.mode !== 'normal';
          t.humanTakeover = false;
          t.aiOwnerClientId = ownerClientId;
          t.aiOwnerClientName = ownerClientName;
          t.aiOwnerColor = ownerColor;
          t.aiPartition = part;
          if (item.profileId) t.profileId = item.profileId;
          if (item.alias) t.aiAlias = item.alias;
          const targetLoc = (restored.length >= DEFAULT_RESTORE_LIMIT || item.location === 'drawer')
            ? 'drawer'
            : windowSurface.normalizeLocation(item.location, cfg.defaultWindowLocation || 'desktop');
          const loc = windowSurface.initAiWindowSurface(t, {
            location: targetLoc,
            desktopBounds: targetLoc === 'desktop' ? (item.desktopBounds || null) : null,
          });
          touchAiWin(t);
          const initZoom = t.aiPip ? calcPipZoom(t, t.bounds?.width) : (t.aiNormalZoom || 1);
          t.zoom = initZoom; t.effectiveZoom = initZoom;
          try { wc.setZoomFactor(initZoom); } catch { /* webContents destroyed */ }
          await primeBlankRenderer(wc);
          if (isWinDestroyed(winId, wc)) continue;
          attachConsoleHook(winId, wc);
          try { await ensureDebugger(wc, winId); } catch (err) {
            logger.debug('mcp', 'Pre-load debugger attach skipped (restore)', { winId, error: String(err?.message || err) });
          }
          if (isWinDestroyed(winId, wc)) continue;
          if (targetUrl !== 'about:blank' || (typeof wc.getURL === 'function' && wc.getURL() !== 'about:blank')) {
            wc.loadURL(targetUrl).catch(() => {});
          }
          if (isWinDestroyed(winId, wc)) continue;
          if (t.aiPip) releaseAiViewFocus(wc, false);
          emitToRenderer({
            type: 'ai-window-opened',
            winId,
            url: targetUrl,
            title: item.title || targetUrl,
            pip: t.aiPip,
            alias: t.aiAlias || null,
            ownerClientId,
            ownerClientName,
            ownerColor,
            location: loc,
            rendering: !!t.aiRendering,
            desktopBounds: t.aiDesktopBounds || null,
          });
          restored.push({
            winId,
            alias: t.aiAlias || null,
            url: targetUrl,
            mode: t.aiPip ? 'pip' : 'normal',
            location: loc,
            rendering: !!t.aiRendering,
            partition: part,
            ownerClientId,
            ownerClientName,
            restored: true,
          });
        }
        if (restored.length) sendState();
        return { content: [{ type: 'text', text: JSON.stringify({ restoredCount: restored.length, windows: restored, ...(skippedAlreadyOpen.length ? { skippedAlreadyOpen } : {}), ...(remainingSavedCount ? { remainingSavedCount } : {}), ...(prunedExpiredCount ? { prunedExpiredCount } : {}) }, null, 2) }] };
      }

      case 'browser_release_window': {
        const action = args.action === 'claim' ? 'claim' : 'release';
        const { id, t } = getAiWin(args.winId, { allowDuringTakeover: true });
        if (action === 'release') {
          if (t.aiOwnerClientId && t.aiOwnerClientId !== client.clientId && !auth.hasScope(client, 'admin')) {
            throw new Error(`Only the owner "${t.aiOwnerClientName}" or an admin can release window #${id}.`);
          }
          t.aiOwnerClientId = null;
          t.aiOwnerClientName = null;
          if (t.humanTakeover) t.humanTakeover = false;
          if (t.privacyLocked) t.privacyLocked = false;
          for (const [tkId, item] of pendingTakeovers.entries()) {
            if (item.winId === id) {
              clearTimeout(item.timer);
              pendingTakeovers.delete(tkId);
              closeTakeoverNotification(tkId);
              emitToRenderer({ type: 'takeover-resolved', id: tkId, winId: id, status: 'cancelled' });
              finishTask(item.taskId, 'cancelled', null, 'Released via browser_release_window.');
              try { item.resolve({ status: 'cancelled' }); } catch {}
            }
          }
          emitToRenderer({ type: 'ai-window-updated', winId: id, alias: t.aiAlias || null, ownerClientName: null, privacyLocked: false });
          sendState();
          return { content: [{ type: 'text', text: JSON.stringify({ ok: true, winId: id, action: 'released', ownerClientName: null, privacyLocked: false }) }] };
        }
        if (t.aiOwnerClientId && t.aiOwnerClientId !== client.clientId && !auth.hasScope(client, 'admin')) {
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
        attachConsoleHook(id, wc);
        try { await ensureDebugger(wc, id); } catch (err) {
          logger.debug('mcp', 'Pre-navigate debugger attach skipped', { winId: id, error: String(err?.message || err) });
        }
        if (isWinDestroyed(id, wc)) throw new Error(`Window #${id} closed before navigation.`);
        const action = args.action || 'goto';
        const tLoad = Date.now();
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
          const targetUrl = validateAiUrl(args.url, { profileId: resolveClientProfileId(client, id), extraFolders: client?.extraWorkspaceFolders });
          const bounded = startBoundedLoadURL(wc, targetUrl, args.timeoutMs || 15000, id, args.waitForLoad !== false);
          loadP = args.waitForLoad !== false ? bounded.waitPromise : null;
          if (isWinDestroyed(id, wc)) { bounded.ac.abort(); throw new Error(`Window #${id} closed while navigating.`); }
        }
        let loadRes = null;
        if (loadP) {
          loadRes = await loadP;
          perf.loadMs = Date.now() - tLoad;
          if (loadRes?.reason === 'destroyed' || isWinDestroyed(id, wc)) throw new Error(`Window #${id} closed while navigating.`);
        }
        persistSavedAiWindows();
        const finalUrl = isWinDestroyed(id, wc) ? '' : wc.getURL();
        const finalTitle = isWinDestroyed(id, wc) ? '' : wc.getTitle();
        const loadFailed = loadRes?.reason === 'fail' || /^chrome-error:\/\//i.test(finalUrl);
        const blocked = !!(loadFailed && (loadRes?.errorCode === -20 || /BLOCKED/i.test(loadRes?.errorDescription || '') || /BLOCKED/i.test(String(loadRes?.error?.message || ''))));
        return {
          content: [{
            type: 'text',
            text: JSON.stringify({
              winId: id,
              url: finalUrl,
              title: finalTitle,
              ...(loadRes?.reason ? { loadReason: loadRes.reason } : {}),
              ...(loadFailed ? { loadFailed: true, ...(blocked ? { blocked: true } : {}), ...(loadRes?.errorDescription ? { errorDescription: loadRes.errorDescription } : {}) } : {}),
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
        const payload = await captureWindowSnapshot(args.winId, args, perf);
        return { content: [{ type: 'text', text: JSON.stringify(payload, null, 2) }] };
      }

      case 'browser_click': {
        const { id, t, wc } = getAiWin(args.winId, { requireWrite: true, client });
        if (ensureDrawerInteractionReady(t, wc)) {
          perf.drawerZoomReset = true;
          if (!wc.isDestroyed() && typeof wc.executeJavaScript === 'function') {
            await Promise.race([
              wc.executeJavaScript('new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))', true).catch(() => {}),
              sleep(120),
            ]);
          }
        }
        const beforeUrl = wc.isDestroyed() ? '' : (wc.getURL() || '');
        const beforeEpoch = (await getDomEpoch(wc, 80))?.epoch ?? null;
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
          const [occlusion, blankLink] = await Promise.all([
            (args.ref || args.selector)
              ? checkClickOcclusion(wc, x, y, args.selector || targetMeta?.selector || '', targetMeta, id).catch(() => null)
              : Promise.resolve(null),
            ((args.button || 'left') === 'left' && (args.clickCount || 1) === 1)
              ? inspectBlankLinkAtPoint(wc, x, y, id).catch(() => null)
              : Promise.resolve(null),
          ]);
          highlightRectBriefly(wc, rect).catch(() => {});
          let navigatedSameWindow = false;
          let clickStillNavigating = false;
          let clickFallback = null;
          if (blankLink?.href) {
            const targetUrl = validateAiUrl(blankLink.href);
            const bounded = startBoundedLoadURL(wc, targetUrl, 10000, id, true);
            await bounded.waitPromise;
            navigatedSameWindow = true;
          } else {
            let navStarted = false;
            const onNavStart = (_e, _u, _inPlace, isMainFrame) => { if (isMainFrame !== false) navStarted = true; };
            if (typeof wc.on === 'function') wc.on('did-start-navigation', onNavStart);
            try {
              await dispatchMouseClick(wc, x, y, args.button || 'left', args.clickCount || 1, id);
              // Wait briefly for navigation commit or main-frame load start; short-circuit early if SPA DOM already mutated
              const settleStart = Date.now();
              while (Date.now() - settleStart < 320) {
                await sleep(45);
                if (wc.isDestroyed()) break;
                const curUrl = wc.getURL() || '';
                if (beforeUrl && curUrl && curUrl !== beforeUrl) break;
                if (navStarted || (typeof wc.isLoadingMainFrame === 'function' && wc.isLoadingMainFrame())) {
                  navStarted = true;
                  const commitStart = Date.now();
                  while (Date.now() - commitStart < 600) {
                    await sleep(60);
                    if (wc.isDestroyed()) break;
                    const u2 = wc.getURL() || '';
                    if (beforeUrl && u2 && u2 !== beforeUrl) break;
                  }
                  break;
                }
                if (beforeEpoch !== null && Date.now() - settleStart >= 90) {
                  const curEpoch = (await getDomEpoch(wc, 40))?.epoch ?? null;
                  if (curEpoch !== null && curEpoch !== beforeEpoch) break;
                }
              }
            } finally {
              if (typeof wc.removeListener === 'function') wc.removeListener('did-start-navigation', onNavStart);
            }
            if (navStarted) {
              const curUrlAfter = wc.isDestroyed() ? '' : (wc.getURL() || '');
              if (!beforeUrl || curUrlAfter === beforeUrl) {
                clickStillNavigating = true;
              }
            }
          }
          let pageChanges = await probePageChanges(wc, beforeUrl, beforeEpoch);
          if (clickStillNavigating && !pageChanges.urlChanged) {
            pageChanges.navigating = true;
          }
          // 若 CDP 坐标点击在无遮挡目标上未产生任何 URL/DOM 变化（如弹窗/iframe 控件或前台鼠标竞争），触发一次绕过遮罩的 DOM/pointer 事件兜底
          if (
            !navigatedSameWindow &&
            !occlusion?.occluded &&
            (args.button || 'left') === 'left' &&
            (args.clickCount || 1) === 1 &&
            !pageChanges.urlChanged &&
            !pageChanges.navigating &&
            pageChanges.domChanged === false &&
            (args.ref || args.selector)
          ) {
            const fb = await triggerDomClickFallback(wc, id, targetMeta, args.selector || targetMeta?.selector || '');
            if (fb?.ok) {
              clickFallback = 'dom-click';
              perf.clickFallback = 'dom-click';
              await sleep(80);
              pageChanges = await probePageChanges(wc, beforeUrl, beforeEpoch);
            }
          }
          return {
            clicked: true, winId: id, x, y, resolvedVia,
            ...(navigatedSameWindow ? { navigatedSameWindow: true, blankHref: blankLink.href } : {}),
            ...(clickFallback ? { clickFallback } : {}),
            target: targetMeta ? { ref: targetMeta.ref || null, role: targetMeta.role, name: targetMeta.name, selector: targetMeta.selector || null } : null,
            url: wc.isDestroyed() ? '' : wc.getURL(),
            ...(occlusion?.occluded ? {
              warning: `目标坐标 (${x}, ${y}) 被 <${occlusion.occludedBy?.tag || 'element'}> 遮挡，点击可能未命中目标元素`,
              occludedBy: occlusion.occludedBy,
            } : {}),
            pageChanges,
          };
        };

        const danger = isDangerousAction('browser_click', targetMeta, args);
        const cfg = getConfig();
        const hostAllowed = args.requireConfirm !== true && isDangerousHostAllowed(wc);
        if (danger.dangerous && !hostAllowed && (args.requireConfirm === true || cfg.confirmDangerousActions !== false)) {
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
          task.onCancel = () => resolveApproval(approvalId, 'deny', { cancelledByClient: true });
          if (args.async !== false && client.clientId !== 'panvo_agent') {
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
        if (clickRes?.resolvedVia === 'semantic-heal') perf.healed = true;
        return { content: [{ type: 'text', text: JSON.stringify(clickRes) }] };
      }

      case 'browser_type': {
        const { id, wc } = getAiWin(args.winId, { requireWrite: true, client });
        const beforeUrl = wc.isDestroyed() ? '' : (wc.getURL() || '');
        const beforeEpoch = args.submit ? ((await getDomEpoch(wc, 80))?.epoch ?? null) : null;
        const text = String(args.text ?? '');
        let writeInfo = {};
        await withAiFocusPreserved(wc, async () => {
          if (args.ref) {
            const refEntry = lastSnapshots.get(id)?.refMap?.get(args.ref);
            if (!refEntry) throw new Error(`Element ref "${args.ref}" not found. Call browser_snapshot first.`);
            const dbg = await ensureDebugger(wc, id);
            await withAiCdpInputBypass(wc, () => focusRefNode(wc, (m, p) => dbg.sendCommand(m, p), refEntry));
          } else if (args.selector) {
            const info = await resolveTargetByRefOrSelector(id, wc, null, args.selector);
            highlightRectBriefly(wc, info.rect).catch(() => {});
            await dispatchMouseClick(wc, info.x, info.y, 'left', 1, id);
          }
          if (args.clear) {
            await clearFocusedInput(wc, id);
          }
          if (text) writeInfo = await dispatchTypeText(wc, text, id, { byKey: args.byKey === true });
          if (args.submit) await dispatchKey(wc, 'Enter', [], id);
        });
        const pageChanges = args.submit ? await probePageChanges(wc, beforeUrl, beforeEpoch) : undefined;
        return { content: [{ type: 'text', text: JSON.stringify({ typed: true, length: text.length, submitted: !!args.submit, ...writeInfo, ...(pageChanges ? { pageChanges } : {}) }) }] };
      }

      case 'browser_paste': {
        const { id, wc } = getAiWin(args.winId, { requireWrite: true, client });
        const text = String(args.text ?? '');
        let pasteInfo = {};
        await withAiFocusPreserved(wc, async () => {
          if (args.ref) {
            const refEntry = lastSnapshots.get(id)?.refMap?.get(args.ref);
            if (!refEntry) throw new Error(`Element ref "${args.ref}" not found. Call browser_snapshot first.`);
            const dbg = await ensureDebugger(wc, id);
            await withAiCdpInputBypass(wc, () => focusRefNode(wc, (m, p) => dbg.sendCommand(m, p), refEntry));
          } else if (args.selector) {
            const info = await resolveTargetByRefOrSelector(id, wc, null, args.selector);
            await dispatchMouseClick(wc, info.x, info.y, 'left', 1, id);
          }
          if (args.clear) {
            await clearFocusedInput(wc, id);
          }
          if (text) {
            pasteInfo = await dispatchPasteText(wc, text, id);
          }
        });
        return { content: [{ type: 'text', text: JSON.stringify({ pasted: true, length: text.length, lines: text.split('\n').length, ...pasteInfo }) }] };
      }

      case 'browser_upload_file': {
        const { id, wc } = getAiWin(args.winId, { requireWrite: true, client });
        const resolvedFiles = validateUploadFilePaths(args);
        const dbg = await ensureDebugger(wc, id);
        await dbg.sendCommand('DOM.enable').catch(err => logger.debug('mcp', 'DOM.enable skipped during upload', { winId: id, error: String(err?.message || err) }));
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
        } catch (err) {
          logger.debug('mcp', 'Post-upload change event dispatch skipped', { winId: id, error: String(err?.message || err) });
        }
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
        const { id, t, wc } = getAiWin(args.winId, { requireWrite: true, client });
        if (ensureDrawerInteractionReady(t, wc)) perf.drawerZoomReset = true;
        if ((args.ref || args.selector) && !args.deltaY && !args.deltaX && !args.to) {
          const info = await resolveTargetByRefOrSelector(id, wc, args.ref, args.selector);
          highlightRectBriefly(wc, info.rect).catch(() => {});
          return { content: [{ type: 'text', text: JSON.stringify({ winId: id, scrolled: true, moved: true, scrolledTo: info.meta || { x: info.x, y: info.y } }) }] };
        }
        const beforeUrl = wc.isDestroyed() ? '' : (wc.getURL() || ''), beforeEpoch = (await getDomEpoch(wc, 60))?.epoch ?? null, beforeState = await readScrollState(wc, id);
        const to = args.to, dx = +(args.deltaX ?? 0), dy = +(args.deltaY ?? 500), domScroll = (x, y, e) => scrollWindowOrContainerFallback(wc, id, x, y, e);
        let scrollFallback = null, afterState = null;
        if (to === 'top' || to === 'bottom') afterState = await domScroll(0, 0, to);
        else if ((t?.aiLocation === 'drawer' && !t.aiRendering) || (t?.aiPip && !t?.humanTakeover)) { scrollFallback = perf.scrollFallback = (t?.aiLocation === 'drawer' && !t.aiRendering) ? 'drawer-dom-scroll' : 'pip-dom-scroll'; afterState = await domScroll(dx, dy, null); }
        else { const dbg = await ensureDebugger(wc, id); let wheelFailed = false; try { await withAiFocusPreserved(wc, () => withAiCdpInputBypass(wc, () => sendCdpWithTimeout(dbg, 'Input.dispatchMouseEvent', {
              type: 'mouseWheel',
              x: Math.max(10, Math.round((beforeState.width || 800) / 2)),
              y: Math.max(10, Math.round((beforeState.height || 600) / 2)),
              deltaX: dx,
              deltaY: dy,
            }, 5000), { allowWheel: true }));
          } catch {
            wheelFailed = true;
          }
          await sleep(40);
          const probed = wheelFailed ? null : await readScrollState(wc, id);
          if (!probed || (probed.x === beforeState.x && probed.y === beforeState.y)) {
            scrollFallback = wheelFailed ? 'wheel-error-dom-scroll' : 'dom-scroll';
            perf.scrollFallback = scrollFallback;
            afterState = await scrollWindowOrContainerFallback(wc, id, dx, dy, null);
          } else {
            afterState = { ...probed, beforeX: beforeState.x, beforeY: beforeState.y, moved: true, container: null };
          }
        }
        if (!afterState) {
          const probed = await readScrollState(wc, id);
          afterState = { ...probed, beforeX: beforeState.x, beforeY: beforeState.y, moved: probed.x !== beforeState.x || probed.y !== beforeState.y, container: null };
        }
        const beforePos = {
          x: typeof afterState.beforeX === 'number' ? afterState.beforeX : beforeState.x,
          y: typeof afterState.beforeY === 'number' ? afterState.beforeY : beforeState.y,
        };
        const pos = { x: Math.round(afterState.x || 0), y: Math.round(afterState.y || 0) };
        const delta = { x: pos.x - beforePos.x, y: pos.y - beforePos.y };
        const moved = typeof afterState.moved === 'boolean' ? afterState.moved : (delta.x !== 0 || delta.y !== 0);
        const atTop = !!afterState.atTop;
        const atBottom = !!afterState.atBottom;
        const progressPct = typeof afterState.progressPct === 'number' ? afterState.progressPct : (atBottom ? 100 : 0);
        const direction = to || (dy < 0 ? 'up' : dy > 0 ? 'down' : dx < 0 ? 'left' : dx > 0 ? 'right' : 'down');
        let hint = '';
        if (!moved && atBottom && (to === 'bottom' || dy > 0)) {
          hint = '已到达页面底部，无需继续向下滚动。';
        } else if (!moved && atTop && (to === 'top' || dy < 0)) {
          hint = '已到达页面顶部，无需继续向上滚动。';
        } else if (!moved) {
          hint = '滚动位置未发生变化，该区域可能不支持继续滚动，请改用 browser_snapshot 或切换目标容器。';
        }
        const pageChanges = await probePageChanges(wc, beforeUrl, beforeEpoch);
        return {
          content: [{
            type: 'text',
            text: JSON.stringify({
              scrolled: moved,
              moved,
              winId: id,
              direction,
              before: beforePos,
              position: pos,
              delta,
              atTop,
              atBottom,
              progressPct,
              viewport: { width: afterState.width || beforeState.width, height: afterState.height || beforeState.height },
              scrollHeight: afterState.scrollHeight || beforeState.scrollHeight,
              ...(afterState.container ? { scrollContainer: afterState.container } : {}),
              ...(scrollFallback ? { scrollFallback } : {}),
              ...(hint ? { hint } : {}),
              pageChanges,
            }),
          }],
        };
      }

      case 'browser_batch': {
        const { id, t, wc } = getAiWin(args.winId, { requireWrite: true, client });
        const cacheScope = t?.aiPartition || client?.partition || AI_PARTITION;
        const steps = Array.isArray(args.steps) ? args.steps : [];
        if (!steps.length) throw new Error('steps must be a non-empty array.');
        if (steps.length > 25) throw new Error('browser_batch supports at most 25 steps per call.');
        const stopOnError = args.stopOnError !== false;
        const stepDelayMs = Math.min(2000, Math.max(0, args.stepDelayMs !== undefined ? Number(args.stepDelayMs) : 40));
        const beforeUrl = wc.isDestroyed() ? '' : (wc.getURL() || '');
        const beforeEpoch = (await getDomEpoch(wc, 80))?.epoch ?? null;
        const subToolMap = {
          click: 'browser_click',
          type: 'browser_type',
          paste: 'browser_paste',
          key: 'browser_key',
          scroll: 'browser_scroll',
          wait: 'browser_wait',
          navigate: 'browser_navigate',
        };
        const cfg = getConfig();
        const results = [];
        let failedAt = null;
        let lastChangeBaseline = { url: beforeUrl, epoch: beforeEpoch };

        const resolveTargetByQuery = async (queryText, visibleOnly = true, actionName = 'click', allowCache = true) => {
          const q = String(queryText || '').trim();
          if (!q) throw new Error('query must be a non-empty string.');
          const curUrl = wc.isDestroyed() ? '' : (wc.getURL() || '');
          if (allowCache && curUrl) {
            const cached = actionCache.get(curUrl, actionName, q, { scope: cacheScope });
            if (cached) {
              const verified = await verifyActionCacheEntry(wc, id, cached.entry, q, visibleOnly !== false);
              if (verified) {
                actionCache.recordHit(cached.key);
                perf.actionCacheHits = (perf.actionCacheHits || 0) + 1;
                return {
                  x: verified.x,
                  y: verified.y,
                  rect: verified.rect,
                  meta: verified.meta,
                  resolvedVia: 'action-cache',
                };
              }
              actionCache.recordMiss(cached.key);
            }
          }
          const dbg = await ensureDebugger(wc, id);
          const cdpSend = (m, p) => dbg.sendCommand(m, p);
          const qSnap = await captureAxSnapshot(wc, cdpSend, {
            query: q,
            maxNodes: 10,
            includeText: false,
            interactiveOnly: true,
            viewportOnly: visibleOnly !== false,
          });
          const candidates = Array.isArray(qSnap?.elements) ? qSnap.elements : [];
          if (candidates.length) {
            const qLower = q.toLowerCase();
            const picked = candidates.find(el => String(el.name || '').trim().toLowerCase() === qLower) || candidates[0];
            const pt = await resolveRefPoint(wc, cdpSend, picked);
            if (pt) {
              if (allowCache && curUrl) {
                const learned = picked.selector
                  ? { selector: picked.selector, role: picked.role, tag: picked.tag }
                  : await extractStableSelectorAtPoint(wc, pt.x, pt.y, id);
                if (learned?.selector) {
                  actionCache.recordSuccess(curUrl, actionName, q, {
                    scope: cacheScope,
                    selector: learned.selector,
                    role: learned.role || picked.role || '',
                    tag: learned.tag || picked.tag || '',
                    name: picked.name || q,
                    placeholder: learned.placeholder || '',
                  });
                }
              }
              return {
                x: pt.x,
                y: pt.y,
                rect: { x: pt.x - 16, y: pt.y - 12, width: 32, height: 24 },
                meta: picked,
                resolvedVia: 'query-fast',
              };
            }
          }
          const cardExpr = `(() => {
            const q = ${JSON.stringify(q.toLowerCase())};
            const wantVisible = ${visibleOnly !== false ? 'true' : 'false'};
            const modalEls = Array.from(document.querySelectorAll('dialog[open], [role="dialog"][aria-modal="true"], [role="alertdialog"], [role="dialog"]'))
              .filter(m => {
                if (m.closest && m.closest('#__panvo_muse_hud,[data-panvo-hud]')) return false;
                const r = m.getBoundingClientRect();
                const cs = window.getComputedStyle(m);
                return r.width >= 120 && r.height >= 80 && cs.display !== 'none' && cs.visibility !== 'hidden' && cs.opacity !== '0';
              });
            const rootScope = modalEls.length ? modalEls[modalEls.length - 1] : document;
            let nodes = Array.from(rootScope.querySelectorAll('a, button, [role="button"], [role="tab"], [role="listitem"], .search-result-card, article, div, span, p, li'));
            if (rootScope !== document && !nodes.some(el => (el.textContent || '').trim().toLowerCase().includes(q))) {
              nodes = Array.from(document.querySelectorAll('a, button, [role="button"], [role="tab"], [role="listitem"], .search-result-card, article, div, span, p, li'));
            }
            const matches = [];
            for (const el of nodes) {
              const txt = (el.textContent || '').trim().toLowerCase();
              if (!txt || !txt.includes(q)) continue;
              if (el.children.length > 0 && !el.matches('a, button, [role="button"], [role="tab"]')) continue;
              const r = el.getBoundingClientRect();
              if (r.width === 0 || r.height === 0) continue;
              const inVp = r.top >= 0 && r.left >= 0 && r.top < window.innerHeight && r.left < window.innerWidth;
              if (wantVisible && !inVp) continue;
              const card = el.closest('a, button, [role="button"], [role="tab"], .search-result-card, [role="listitem"], article') || el;
              const cs = window.getComputedStyle(card);
              const clickable = card !== el || cs.cursor === 'pointer' || typeof card.onclick === 'function';
              if (!clickable) continue;
              const target = card.querySelector('img') || el;
              const tr = target.getBoundingClientRect();
              if (tr.width === 0 || tr.height === 0) continue;
              matches.push({
                inVp,
                exact: txt === q,
                x: Math.round(tr.left + tr.width / 2),
                y: Math.round(tr.top + tr.height / 2),
                rect: { x: tr.left, y: tr.top, width: tr.width, height: tr.height },
                meta: { role: card.getAttribute('role') || card.tagName.toLowerCase(), tag: card.tagName.toLowerCase(), name: (el.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 80) },
              });
            }
            if (!matches.length) return null;
            matches.sort((a, b) => (b.inVp - a.inVp) || (b.exact - a.exact));
            return matches[0];
          })()`;
          const cardHit = await cdpEval(wc, cardExpr, false, id);
          if (cardHit && !cardHit.error) {
            if (allowCache && curUrl) {
              const learned = await extractStableSelectorAtPoint(wc, cardHit.x, cardHit.y, id);
              if (learned?.selector) {
                actionCache.recordSuccess(curUrl, actionName, q, {
                  scope: cacheScope,
                  selector: learned.selector,
                  role: learned.role || cardHit.meta?.role || '',
                  tag: learned.tag || cardHit.meta?.tag || '',
                  name: cardHit.meta?.name || q,
                  placeholder: learned.placeholder || '',
                });
              }
            }
            return { x: cardHit.x, y: cardHit.y, rect: cardHit.rect, meta: cardHit.meta, resolvedVia: 'query-card-fallback' };
          }
          throw new Error(`No visible interactive or clickable element matches query "${q}".`);
        };

        const runOneStep = async (step, idx) => {
          const action = String(step?.action || '').trim();
          const subTool = subToolMap[action];
          if (!subTool) throw new Error(`Step ${idx}: unsupported action "${action}".`);
          const stepProfileId = resolveClientProfileId(client, id);
          const permState = getEffectiveToolPermission(subTool, stepProfileId);
          if (permState === 'deny') {
            throw new Error(`TOOL_DISABLED: Tool "${subTool}" is disabled in Panvo Settings -> Privacy & Security -> AI Permissions.`);
          }
          if (permState === 'ask' && !hasSessionToolAllow(client.clientId, stepProfileId, subTool)) {
            const toolLabel = TOOL_LABEL_MAP.get(subTool) || subTool;
            const stepSummary = sanitizeAuditSummary(subTool, step, formatHudAction(subTool, step));
            const task = createTask('tool_permission', {
              clientId: client.clientId,
              clientName: client.name,
              winId: id,
              summary: `请求工具权限：${toolLabel}`,
            });
            const { approvalId, promise } = createApprovalPrompt({
              kind: 'tool',
              toolName: subTool,
              winId: id,
              client,
              profileId: stepProfileId,
              reason: stepSummary || `请求调用工具 ${subTool}`,
              label: toolLabel,
              taskId: task.id,
            });
            task.onCancel = () => resolveApproval(approvalId, 'deny', { cancelledByClient: true });
            const outcome = await promise;
            if (!outcome?.approved) {
              throw new Error(outcome?.status === 'timeout'
                ? `TOOL_PERMISSION_TIMEOUT: User did not approve "${subTool}" in time.`
                : `TOOL_PERMISSION_DENIED: User denied permission to call "${subTool}".`);
            }
          }
          getAiWin(id, { requireWrite: true, client });
          if (action === 'click') {
            let x, y, targetMeta = null, rect = null, resolvedVia = 'coords';
            if (step.ref || step.selector) {
              const info = await resolveTargetByRefOrSelector(id, wc, step.ref, step.selector);
              x = info.x; y = info.y; targetMeta = info.meta; rect = info.rect; resolvedVia = info.resolvedVia;
            } else if (step.query) {
              const info = await resolveTargetByQuery(step.query, step.visibleOnly !== false, action, step.sensitive !== true && step.onError !== 'abort');
              x = info.x; y = info.y; targetMeta = info.meta; rect = info.rect; resolvedVia = info.resolvedVia;
            } else if (typeof step.x === 'number' && typeof step.y === 'number') {
              x = Math.round(step.x); y = Math.round(step.y);
              rect = { x: x - 12, y: y - 12, width: 24, height: 24 };
            } else {
              throw new Error(`Step ${idx}: click requires ref, selector, query, or x/y.`);
            }
            const danger = isDangerousAction('browser_click', targetMeta, step);
            const hostAllowed = step.requireConfirm !== true && isDangerousHostAllowed(wc);
            if (danger.dangerous && !hostAllowed && (step.requireConfirm === true || cfg.confirmDangerousActions !== false)) {
              const doDeferredClick = async () => {
                highlightRectBriefly(wc, rect).catch(() => {});
                await dispatchMouseClick(wc, x, y, step.button || 'left', step.clickCount || 1, id);
                await sleep(50);
                return { clicked: true, winId: id, x, y, resolvedVia, stepIndex: idx };
              };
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
                onApproved: doDeferredClick,
              });
              task.onCancel = () => resolveApproval(approvalId, 'deny', { cancelledByClient: true });
              if (args.async === false || client.clientId === 'panvo_agent') {
                const outcome = await promise;
                if (!outcome?.approved) {
                  throw new Error(outcome?.error || 'Dangerous action was denied or timed out.');
                }
                return { index: idx, action, ok: true, x, y, resolvedVia, confirmed: true };
              }
              return {
                __pauseForConfirm: {
                  requiresConfirmation: true,
                  status: 'pending',
                  taskId: task.id,
                  approvalId,
                  winId: id,
                  pausedAtStepIndex: idx,
                  label: danger.label,
                  reason: danger.reason,
                  hint: 'Dangerous step in browser_batch paused for user confirmation. Poll browser_task_status with taskId.',
                },
              };
            }
            const blankLink = ((step.button || 'left') === 'left' && (step.clickCount || 1) === 1)
              ? await inspectBlankLinkAtPoint(wc, x, y, id)
              : null;
            highlightRectBriefly(wc, rect).catch(() => {});
            if (blankLink?.href) {
              const targetUrl = validateAiUrl(blankLink.href);
              const bounded = startBoundedLoadURL(wc, targetUrl, 10000, id, true);
              await bounded.waitPromise;
              return { index: idx, action, ok: true, x, y, resolvedVia, navigatedSameWindow: true, blankHref: blankLink.href };
            }
            await dispatchMouseClick(wc, x, y, step.button || 'left', step.clickCount || 1, id);
            return { index: idx, action, ok: true, x, y, resolvedVia };
          }
          if (action === 'type' || action === 'paste') {
            const text = String(step.text ?? '');
            if (step.ref) {
              const refEntry = lastSnapshots.get(id)?.refMap?.get(step.ref);
              if (!refEntry) throw new Error(`Step ${idx}: Element ref "${step.ref}" not found. Call browser_snapshot first.`);
              const dbg = await ensureDebugger(wc, id);
              await withAiFocusPreserved(wc, () => withAiCdpInputBypass(wc, () => focusRefNode(wc, (m, p) => dbg.sendCommand(m, p), refEntry)));
            } else if (step.selector) {
              const info = await resolveTargetByRefOrSelector(id, wc, null, step.selector);
              highlightRectBriefly(wc, info.rect).catch(() => {});
              await dispatchMouseClick(wc, info.x, info.y, 'left', 1, id);
            } else if (step.query) {
              const info = await resolveTargetByQuery(step.query, step.visibleOnly !== false, action, step.sensitive !== true && step.onError !== 'abort');
              highlightRectBriefly(wc, info.rect).catch(() => {});
              await dispatchMouseClick(wc, info.x, info.y, 'left', 1, id);
            }
            if (step.clear) await clearFocusedInput(wc, id);
            let writeInfo = {};
            if (text) {
              writeInfo = action === 'paste'
                ? await dispatchPasteText(wc, text, id)
                : await dispatchTypeText(wc, text, id, { byKey: step.byKey === true });
            }
            if (action === 'type' && step.submit) await dispatchKey(wc, 'Enter', [], id);
            return { index: idx, action, ok: true, length: text.length, ...writeInfo };
          }
          if (action === 'key') {
            if (!step.key) throw new Error(`Step ${idx}: key is required.`);
            await dispatchKey(wc, String(step.key), step.modifiers || [], id);
            return { index: idx, action, ok: true, key: step.key };
          }
          if (action === 'scroll') {
            ensureDrawerInteractionReady(t, wc);
            if ((step.ref || step.selector || step.query) && !step.deltaY && !step.deltaX && !step.to) {
              const info = step.query
                ? await resolveTargetByQuery(step.query)
                : await resolveTargetByRefOrSelector(id, wc, step.ref, step.selector);
              highlightRectBriefly(wc, info.rect).catch(() => {});
              return { index: idx, action, ok: true, scrolledTo: info.meta?.name || step.ref || step.selector || step.query };
            }
            const to = step.to || step.direction;
            const amt = Math.min(5000, Math.max(50, Number(step.amount) || 500));
            const dx = step.deltaX !== undefined ? Number(step.deltaX) : (to === 'right' ? amt : to === 'left' ? -amt : 0);
            const dy = step.deltaY !== undefined ? Number(step.deltaY) : (to === 'up' ? -amt : to === 'left' || to === 'right' ? 0 : amt);
            let scrollRes = null;
            if (to === 'top' || to === 'bottom' || (t?.aiLocation === 'drawer' && !t.aiRendering) || (t?.aiPip && !t?.humanTakeover)) {
              scrollRes = await scrollWindowOrContainerFallback(wc, id, dx, dy, to === 'top' || to === 'bottom' ? to : null);
            } else {
              const beforeState = await readScrollState(wc, id);
              const dbg = await ensureDebugger(wc, id);
              try {
                await withAiFocusPreserved(wc, () => withAiCdpInputBypass(wc, () => dbg.sendCommand('Input.dispatchMouseEvent', {
                  type: 'mouseWheel',
                  x: Math.max(10, Math.round((beforeState.width || 800) / 2)),
                  y: Math.max(10, Math.round((beforeState.height || 600) / 2)),
                  deltaX: dx,
                  deltaY: dy,
                }), { allowWheel: true }));
              } catch { /* fallback below */ }
              await sleep(30);
              const afterState = await readScrollState(wc, id);
              if (afterState.x === beforeState.x && afterState.y === beforeState.y) {
                scrollRes = await scrollWindowOrContainerFallback(wc, id, dx, dy, null);
              } else {
                scrollRes = { ...afterState, moved: true };
              }
            }
            return {
              index: idx, action, ok: true,
              ...(scrollRes ? { moved: !!scrollRes.moved, position: { x: scrollRes.x, y: scrollRes.y }, atTop: !!scrollRes.atTop, atBottom: !!scrollRes.atBottom } : {}),
            };
          }
          if (action === 'wait') {
            if (step.waitForChange === true || step.waitForUrlChange === true) {
              const timeoutMs = Math.min(15000, Math.max(100, Number(step.timeoutMs) || 2000));
              const pollMs = 25;
              const startTs = Date.now();
              const baseUrl = lastChangeBaseline.url;
              const baseEpoch = lastChangeBaseline.epoch;
              while (Date.now() - startTs < timeoutMs) {
                if (wc.isDestroyed()) return { index: idx, action, ok: false, error: 'Window closed while waiting.' };
                getAiWin(id, { requireWrite: true, client });
                const curUrl = wc.getURL() || '';
                if (curUrl !== baseUrl) {
                  return { index: idx, action, ok: true, matched: true, waitedMs: Date.now() - startTs, change: 'url' };
                }
                if (!step.waitForUrlChange && baseEpoch !== null) {
                  const curEpoch = (await getDomEpoch(wc, 60))?.epoch ?? null;
                  if (curEpoch !== null && curEpoch !== baseEpoch) {
                    return { index: idx, action, ok: true, matched: true, waitedMs: Date.now() - startTs, change: 'dom' };
                  }
                }
                await sleep(pollMs);
              }
              return { index: idx, action, ok: true, matched: false, waitedMs: Date.now() - startTs, timedOut: true };
            }
            if (step.ms !== undefined && !step.selector && !step.text && !step.urlIncludes) {
              const dur = Math.min(15000, Math.max(20, Number(step.ms) || 100));
              await sleep(dur);
              getAiWin(id, { requireWrite: true, client });
              return { index: idx, action, ok: true, waitedMs: dur };
            }
            const waitOut = await executeToolInner('browser_wait', { winId: id, selector: step.selector, text: step.text, urlIncludes: step.urlIncludes, timeoutMs: step.timeoutMs || 8000 }, client, false, perf);
            const parsed = waitOut?.content?.[0]?.text ? JSON.parse(waitOut.content[0].text) : { matched: true };
            return { index: idx, action, ok: true, ...parsed };
          }
          if (action === 'navigate') {
            if (!step.url) throw new Error(`Step ${idx}: navigate requires url.`);
            const targetUrl = validateAiUrl(step.url, { profileId: resolveClientProfileId(client, id), extraFolders: client?.extraWorkspaceFolders });
            const bounded = startBoundedLoadURL(wc, targetUrl, Math.min(15000, Math.max(500, Number(step.timeoutMs) || 10000)), id, true);
            if (isWinDestroyed(id, wc)) { bounded.ac.abort(); throw new Error(`Window #${id} closed while navigating.`); }
            const loadRes = await bounded.waitPromise;
            const finalUrl = wc.isDestroyed() ? targetUrl : wc.getURL();
            const loadFailed = loadRes?.reason === 'fail' || /^chrome-error:\/\//i.test(finalUrl);
            return { index: idx, action, ok: !loadFailed, url: finalUrl, ...(loadRes?.reason ? { loadReason: loadRes.reason } : {}), ...(loadFailed ? { loadFailed: true } : {}) };
          }
          throw new Error(`Step ${idx}: unsupported action "${action}".`);
        };

        let abortedSensitive = false;
        const runSingleFallback = async (fbStep, idx, reason, primaryStep = null) => {
          const safeFb = { ...fbStep };
          delete safeFb.fallback;
          const fbRes = await runOneStep(safeFb, idx);
          if (fbRes && fbRes.__pauseForConfirm) return fbRes;
          if (primaryStep && primaryStep.query && primaryStep.sensitive !== true && primaryStep.onError !== 'abort' && safeFb.selector && fbRes?.ok) {
            const fbUrl = wc.isDestroyed() ? '' : (wc.getURL() || '');
            if (fbUrl) {
              actionCache.recordSuccess(fbUrl, primaryStep.action || safeFb.action || 'click', primaryStep.query, {
                scope: cacheScope,
                selector: safeFb.selector,
                name: primaryStep.query,
              });
            }
          }
          return { ...fbRes, usedFallback: true, ...reason };
        };

        const batchEarlyReturn = await withAiFocusPreserved(wc, async () => {
        for (let i = 0; i < steps.length; i++) {
          const curStep = steps[i] || {};
          const isSensitive = curStep.sensitive === true;
          const forceAbort = isSensitive || curStep.onError === 'abort';
          const allowFallback = !forceAbort && curStep.fallback && typeof curStep.fallback === 'object';
          const nextStep = steps[i + 1];
          if (nextStep?.action === 'wait' && (nextStep.waitForChange === true || nextStep.waitForUrlChange === true)) {
            const curUrl = wc.isDestroyed() ? '' : (wc.getURL() || '');
            const curEpoch = nextStep.waitForUrlChange ? null : ((await getDomEpoch(wc, 60))?.epoch ?? null);
            lastChangeBaseline = { url: curUrl, epoch: curEpoch };
          }
          try {
            let stepRes = await runOneStep(curStep, i);
            if (stepRes && stepRes.__pauseForConfirm) {
              const pageChanges = await probePageChanges(wc, beforeUrl, beforeEpoch);
              return {
                content: [{
                  type: 'text',
                  text: JSON.stringify({
                    ...stepRes.__pauseForConfirm,
                    completedCount: results.length,
                    totalSteps: steps.length,
                    results,
                    pageChanges,
                  }, null, 2),
                }],
              };
            }
            if (stepRes && stepRes.timedOut === true && allowFallback) {
              stepRes = await runSingleFallback(curStep.fallback, i, { primaryTimedOut: true, primaryAction: curStep.action }, curStep);
              if (stepRes && stepRes.__pauseForConfirm) {
                const pageChanges = await probePageChanges(wc, beforeUrl, beforeEpoch);
                return {
                  content: [{
                    type: 'text',
                    text: JSON.stringify({
                      ...stepRes.__pauseForConfirm,
                      completedCount: results.length,
                      totalSteps: steps.length,
                      results,
                      pageChanges,
                    }, null, 2),
                  }],
                };
              }
            } else if (stepRes && stepRes.timedOut === true && forceAbort) {
              const errMsg = `Step ${i} (${curStep.action}) timed out${isSensitive ? ' on sensitive step' : ''}.`;
              results.push({ ...stepRes, ok: false, error: errMsg, ...(isSensitive ? { abortedSensitiveStep: true } : {}) });
              failedAt = { index: i, error: errMsg };
              abortedSensitive = isSensitive;
              break;
            }
            results.push(stepRes);
          } catch (err) {
            const errMsg = String(err?.message || err);
            const isHardAbort = /^(PRIVACY_LOCKED|TOOL_DISABLED|TOOL_PERMISSION_DENIED|TOOL_PERMISSION_TIMEOUT|WINDOW_OWNED_BY_OTHER)/.test(errMsg);
            if (allowFallback && !isHardAbort) {
              try {
                const fbRes = await runSingleFallback(curStep.fallback, i, { primaryError: errMsg, primaryAction: curStep.action });
                if (fbRes && fbRes.__pauseForConfirm) {
                  const pageChanges = await probePageChanges(wc, beforeUrl, beforeEpoch);
                  return {
                    content: [{
                      type: 'text',
                      text: JSON.stringify({
                        ...fbRes.__pauseForConfirm,
                        completedCount: results.length,
                        totalSteps: steps.length,
                        results,
                        pageChanges,
                      }, null, 2),
                    }],
                  };
                }
                results.push(fbRes);
              } catch (fbErr) {
                const fbMsg = String(fbErr?.message || fbErr);
                results.push({ index: i, action: curStep.action || '', ok: false, error: errMsg, fallbackError: fbMsg, usedFallback: true });
                failedAt = { index: i, error: `${errMsg} (fallback failed: ${fbMsg})` };
                const fbHardAbort = /^(PRIVACY_LOCKED|TOOL_DISABLED|TOOL_PERMISSION_DENIED|TOOL_PERMISSION_TIMEOUT|WINDOW_OWNED_BY_OTHER)/.test(fbMsg);
                if (fbHardAbort || stopOnError || forceAbort) break;
              }
            } else {
              results.push({ index: i, action: curStep.action || '', ok: false, error: errMsg, ...(isSensitive ? { abortedSensitiveStep: true } : {}) });
              failedAt = { index: i, error: errMsg };
              if (isSensitive) abortedSensitive = true;
              if (isHardAbort || forceAbort || stopOnError) break;
            }
          }
          if (stepDelayMs > 0 && i < steps.length - 1 && steps[i + 1]?.action !== 'wait') await sleep(stepDelayMs);
        }
        return null;
        });
        if (batchEarlyReturn) return batchEarlyReturn;

        const lockedAfter = isPrivacyLocked(id, wins.get(id));
        const pageChanges = lockedAfter ? { urlChanged: false } : await probePageChanges(wc, beforeUrl, beforeEpoch);
        const snapshot = (!lockedAfter && ((args.snapshotAfter === true && !failedAt) || abortedSensitive))
          ? await captureWindowSnapshot(id, args.snapshotOptions || { viewportOnly: true, interactiveOnly: true }, perf)
          : undefined;
        const completedCount = results.filter(r => r.ok).length;
        perf.batchSteps = steps.length;
        perf.completedSteps = completedCount;
        if (results.some(r => r && r.resolvedVia === 'semantic-heal')) perf.healed = true;
        return {
          content: [{
            type: 'text',
            text: JSON.stringify({
              ok: !failedAt,
              winId: id,
              completedCount,
              totalSteps: steps.length,
              ...(failedAt ? { failedStepIndex: failedAt.index, error: failedAt.error } : {}),
              ...(abortedSensitive ? { abortedSensitiveStep: true } : {}),
              results,
              url: (lockedAfter || wc.isDestroyed()) ? '' : wc.getURL(),
              pageChanges,
              ...(snapshot ? { snapshot } : {}),
            }, null, 2),
          }],
        };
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
              const checkExpr = `(() => {
                const sel = ${JSON.stringify(args.selector || '')};
                const txt = ${JSON.stringify(args.text || '')};
                const queryDeep = (root, s) => {
                  if (!root || typeof root.querySelector !== 'function') return null;
                  const direct = root.querySelector(s);
                  if (direct) return direct;
                  const all = typeof root.querySelectorAll === 'function' ? root.querySelectorAll('*') : [];
                  for (let i = 0; i < all.length; i++) {
                    const node = all[i];
                    if (node.shadowRoot) {
                      const hit = queryDeep(node.shadowRoot, s);
                      if (hit) return hit;
                    }
                    if (node.tagName === 'IFRAME') {
                      try {
                        if (node.contentDocument) {
                          const hit = queryDeep(node.contentDocument, s);
                          if (hit) return hit;
                        }
                      } catch {}
                    }
                  }
                  return null;
                };
                if (sel) {
                  try {
                    if (!queryDeep(document, sel)) return { matched: false };
                  } catch (e) {
                    return { invalidSelector: String(e && e.message ? e.message : e) };
                  }
                }
                if (txt) {
                  const bodyText = (document.body && document.body.innerText) || (document.documentElement && document.documentElement.textContent) || '';
                  if (!bodyText.includes(txt)) return { matched: false };
                }
                return { matched: true };
              })()`;
              let evalRes = null;
              try {
                evalRes = await cdpEval(curWc, checkExpr, false, id);
              } catch (cdpErr) {
                logger.debug('mcp', 'browser_wait cdpEval fallback to executeJavaScript', { winId: id, error: String(cdpErr?.message || cdpErr) });
                try {
                  evalRes = await curWc.executeJavaScript(checkExpr, true);
                } catch (jsErr) {
                  logger.debug('mcp', 'browser_wait executeJavaScript failed', { winId: id, error: String(jsErr?.message || jsErr) });
                  evalRes = null;
                }
              }
              if (evalRes && evalRes.invalidSelector) {
                throw new Error(`Invalid CSS selector "${args.selector}": ${evalRes.invalidSelector}`);
              }
              matched = evalRes === true || evalRes?.matched === true;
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
        const { id, t, wc } = getAiWin(args.winId);
        const { result: shotOut, wakeMs } = await windowSurface.withSilentWake(id, async () => {
          const tShot = Date.now();
          const dbg = await ensureDebugger(wc, id);
          const format = args.format === 'png' ? 'png' : 'jpeg';
          const mimeType = format === 'png' ? 'image/png' : 'image/jpeg';
          const quality = Math.min(100, Math.max(10, Number(args.quality) || 80));
          const params = { format, fromSurface: true, ...(format === 'jpeg' ? { quality } : {}) };
          if (args.fullPage) params.captureBeyondViewport = true;
          let fallback = null;
          const captureShot = async () => {
            const tryCdp = () => withMuseHudHidden(wc, () => sendCdpWithTimeout(dbg, 'Page.captureScreenshot', params, 2800));
            let lastErr = null;
            for (let attempt = 0; attempt < 2; attempt++) {
              try {
                const res = await tryCdp();
                if (res && res.data) return res;
                lastErr = new Error('Empty screenshot data from Page.captureScreenshot');
              } catch (err) {
                lastErr = err;
              }
              if (attempt === 0 && !wc.isDestroyed()) {
                try { if (typeof wc.invalidate === 'function') wc.invalidate(); } catch {}
                await new Promise(r => setTimeout(r, 120));
              } else {
                break;
              }
            }
            if (!wc.isDestroyed() && typeof wc.capturePage === 'function') {
              const winMode = t.aiPip ? 'pip' : (t.aiLocation === 'drawer' ? 'drawer' : 'normal');
              logger.warn('mcp', 'Page.captureScreenshot timed out or failed after retry, falling back to capturePage', {
                winId: id,
                mode: winMode,
                error: String(lastErr?.message || lastErr),
              });
              for (let capAttempt = 0; capAttempt < 2; capAttempt++) {
                if (capAttempt > 0 && !wc.isDestroyed()) {
                  try { if (typeof wc.invalidate === 'function') wc.invalidate(); } catch {}
                  await new Promise(r => setTimeout(r, 180));
                }
                const img = await withMuseHudHidden(wc, () => wc.capturePage());
                const imgSz = typeof img?.getSize === 'function' ? img.getSize() : { width: 0, height: 0 };
                const buf = format === 'png' ? img.toPNG() : img.toJPEG(quality);
                if (buf?.length > 0 && imgSz.width > 0 && imgSz.height > 0) {
                  fallback = 'capturePage';
                  perf.shotFallback = 'capturePage';
                  return { data: buf.toString('base64'), width: imgSz.width, height: imgSz.height };
                }
              }
              logger.warn('mcp', 'SCREENSHOT_EMPTY after capturePage retry', {
                winId: id,
                mode: winMode,
                shotFallback: 'capturePage',
                captureMs: Date.now() - tShot,
              });
              throw new Error(`SCREENSHOT_EMPTY: Captured screenshot is empty (0x0) after retry for window #${id} (mode=${winMode}). Use browser_snapshot or agent_page_run for DOM/AX verification instead of retrying screenshots.`);
            }
            throw lastErr;
          };
          const readViewport = async () => {
            let v = await cdpEval(wc, '({ width: window.innerWidth || 0, height: window.innerHeight || 0, devicePixelRatio: window.devicePixelRatio || 1 })', false, id)
              .catch(() => null);
            if ((!v || !v.width || !v.height) && !wc.isDestroyed() && typeof wc.executeJavaScript === 'function') {
              v = await wc.executeJavaScript('({ width: window.innerWidth || 0, height: window.innerHeight || 0, devicePixelRatio: window.devicePixelRatio || 1 })', true)
                .catch(() => null);
            }
            return v || { width: 0, height: 0, devicePixelRatio: 1 };
          };
          const [vp, shot] = await Promise.all([
            readViewport(),
            captureShot(),
          ]);
          perf.shotMs = Date.now() - tShot;
          if (wc.isDestroyed()) throw new Error('Window closed during screenshot.');
          const dpr = Number(vp?.devicePixelRatio) || 1;
          const vpW = Number(vp?.width) || 0;
          const vpH = Number(vp?.height) || 0;
          let width = Number(shot?.width) || (vpW ? Math.round(vpW * dpr) : 0);
          let height = Number(shot?.height) || (vpH ? Math.round(vpH * dpr) : 0);
          if ((!width || !height || args.fullPage) && nativeImage && typeof nativeImage.createFromBuffer === 'function' && shot?.data) {
            try {
              const sz = nativeImage.createFromBuffer(Buffer.from(shot.data, 'base64')).getSize();
              if (sz && sz.width > 0 && sz.height > 0) { width = sz.width; height = sz.height; }
            } catch (err) {
              logger.debug('mcp', 'Screenshot size inspection fallback', { error: String(err?.message || err) });
            }
          }
          if (!shot?.data || width <= 0 || height <= 0) {
            throw new Error(`SCREENSHOT_EMPTY: Captured screenshot has invalid dimensions (${width}x${height}) for window #${id}.`);
          }
          const zoomFactor = typeof wc.getZoomFactor === 'function' ? wc.getZoomFactor() : 1;
          return { shot, format, mimeType, width, height, vpW, vpH, dpr, zoomFactor, fallback };
        });
        if (wakeMs > 0) perf.wakeMs = wakeMs;
        return {
          content: [
            { type: 'image', data: shotOut.shot.data, mimeType: shotOut.mimeType },
            {
              type: 'text',
              text: JSON.stringify({
                winId: id,
                url: logicalUrlOf(t, wc),
                title: wc.getTitle(),
                format: shotOut.format,
                mimeType: shotOut.mimeType,
                width: shotOut.width,
                height: shotOut.height,
                viewport: { width: shotOut.vpW, height: shotOut.vpH },
                devicePixelRatio: shotOut.dpr,
                zoomFactor: shotOut.zoomFactor,
                location: t.aiLocation || 'desktop',
                rendering: !!t.aiRendering,
                wakeMs,
                ...(shotOut.fallback ? { fallback: shotOut.fallback } : {}),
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
          if (args.level === 'log') {
            logs = logs.filter(l => l.level === 'log' || l.level === 'info' || l.level === 'debug');
          } else if (args.level === 'warn') {
            logs = logs.filter(l => l.level === 'warning' || l.level === 'warn');
          } else {
            logs = logs.filter(l => l.level === args.level);
          }
        }
        const limit = Math.min(200, Math.max(1, Number(args.limit) || 50));
        const result = logs.slice(-limit);
        if (args.clear) consoleLogs.set(id, []);
        return { content: [{ type: 'text', text: JSON.stringify({ count: result.length, logs: result }, null, 2) }] };
      }

      case 'browser_get_network': {
        const { id, wc } = getAiWin(args.winId);
        attachConsoleHook(id, wc);
        const data = await network.handleGetNetwork(id, wc, args);
        return { content: [{ type: 'text', text: JSON.stringify(data, null, 2) }] };
      }

      case 'browser_intercept_network': {
        const { id, wc } = getAiWin(args.winId, { requireWrite: true, client });
        const data = await network.handleInterceptNetwork(id, wc, args);
        return { content: [{ type: 'text', text: JSON.stringify(data, null, 2) }] };
      }

      case 'browser_eval': {
        const winIdResolved = resolveWinId(args.winId);
        // 前置只读检查临时授权；参数/窗口锁/执行失败均不提前消耗 allow_once
        const hasTemp = winIdResolved !== null && auth.hasTempEvalGrant(client.clientId, winIdResolved);
        if (!hasTemp) {
          if (!client.isLegacy && !auth.hasScope(client, 'eval')) {
            throw new Error(`PERMISSION_DENIED: Client "${client.name}" lacks "eval" scope required for browser_eval.`);
          }
          const evalProfileId = resolveClientProfileId(client, winIdResolved);
          const evalPerm = getEffectiveToolPermission('browser_eval', evalProfileId);
          if (evalPerm === 'deny') {
            throw new Error(
              'browser_eval is disabled by default for security. Enable "Allow page script execution (browser_eval)" in Panvo Settings -> Privacy & Security -> AI Permissions, or call browser_request_eval_permission to request temporary user approval.'
            );
          }
          if (!auth.hasScope(client, 'eval')) {
            throw new Error(`PERMISSION_DENIED: Client "${client.name}" lacks "eval" scope required for browser_eval.`);
          }
          if (evalPerm === 'ask' && !hasSessionToolAllow(client.clientId, evalProfileId, 'browser_eval')) {
            const toolLabel = TOOL_LABEL_MAP.get('browser_eval') || '执行页面脚本 (JS)';
            const task = createTask('tool_permission', {
              clientId: client.clientId,
              clientName: client.name,
              winId: winIdResolved,
              summary: `请求工具权限：${toolLabel}`,
            });
            const { approvalId, promise } = createApprovalPrompt({
              kind: 'tool',
              toolName: 'browser_eval',
              winId: winIdResolved,
              client,
              profileId: evalProfileId,
              reason: `执行脚本 [已脱敏, ${String(args.expression ?? '').length}字]`,
              label: toolLabel,
              taskId: task.id,
            });
            task.onCancel = () => resolveApproval(approvalId, 'deny', { cancelledByClient: true });
            const outcome = await promise;
            if (!outcome?.approved) {
              throw new Error(outcome?.status === 'timeout'
                ? 'TOOL_PERMISSION_TIMEOUT: User did not approve "browser_eval" in time.'
                : 'TOOL_PERMISSION_DENIED: User denied permission to call "browser_eval".');
            }
          }
        }
        const { id, wc } = getAiWin(args.winId, { requireWrite: true, client });
        if (!args.expression) throw new Error('expression is required.');
        const val = await cdpEval(wc, String(args.expression), true, id);
        if (hasTemp) auth.consumeTempEvalGrant(client.clientId, id);
        return { content: [{ type: 'text', text: JSON.stringify({ result: val }, null, 2) }] };
      }

      case 'browser_request_eval_permission': {
        const { id } = getAiWin(args.winId, { allowDuringTakeover: true, requireWrite: true, client });
        const reason = String(args.reason || 'AI 申请临时执行页面脚本').trim();
        const mode = args.mode === 'once' ? 'once' : 'timed';
        const durationSec = Math.min(1800, Math.max(30, Number(args.durationSec) || 300));
        const waitMode = args.wait === true || (args.wait === undefined && args.async === false);
        const defaultTimeoutSec = waitMode ? 45 : 300;
        const timeoutSec = args.timeoutSec !== undefined
          ? Math.min(600, Math.max(0.05, Number(args.timeoutSec) || defaultTimeoutSec))
          : defaultTimeoutSec;
        const startedAt = Date.now();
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
          timeoutSec,
        });
        task.onCancel = () => resolveApproval(approvalId, 'deny', { cancelledByClient: true });
        if (!waitMode) {
          return {
            content: [{
              type: 'text',
              text: JSON.stringify({
                taskId: task.id,
                approvalId,
                status: 'pending',
                winId: id,
                mode,
                durationSec: mode === 'once' ? null : durationSec,
                hint: 'Eval permission request sent to user. Poll browser_task_status with taskId.',
              }, null, 2),
            }],
          };
        }
        const outcome = await promise;
        const approved = !!outcome?.approved;
        const finalMode = approved ? (outcome?.result?.mode || mode) : mode;
        const finalDurationSec = finalMode === 'once'
          ? null
          : (approved ? (outcome?.result?.durationSec ?? durationSec) : durationSec);
        return {
          content: [{
            type: 'text',
            text: JSON.stringify({
              approved,
              status: approved ? 'approved' : (outcome?.status || 'denied'),
              winId: id,
              mode: finalMode,
              durationSec: finalDurationSec,
              durationMs: Math.max(0, Date.now() - startedAt),
              approvalId,
              taskId: task.id,
            }, null, 2),
          }],
        };
      }

      case 'browser_request_takeover': {
        const { id, t, wc } = getAiWin(args.winId, { allowDuringTakeover: true, requireWrite: true, client });
        const locationBeforeTakeover = windowSurface.normalizeLocation(t.aiLocation, 'desktop');
        t.humanTakeover = true;
        syncAiPipWheelGuard(t);
        detachDebugger(wc);
        const reason = String(args.reason || '需要人工协助完成当前操作').trim();
        const waitMode = args.wait === true || (args.wait === undefined && (args.async === false || (args.async === undefined && (isLegacyTakeover || client.clientId === 'panvo_agent'))));
        const defaultTimeoutSec = waitMode ? 45 : 300;
        const timeoutMs = args.timeoutSec !== undefined
          ? Math.round(Math.min(600, Math.max(0.05, Number(args.timeoutSec) || defaultTimeoutSec)) * 1000)
          : (args.timeoutMs !== undefined ? Math.min(600000, Math.max(50, Number(args.timeoutMs) || (defaultTimeoutSec * 1000))) : (defaultTimeoutSec * 1000));
        const onTimeout = args.onTimeout === 'keep' ? 'keep' : 'return';
        const startedAt = Date.now();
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
            const curWc = cur?.view?.webContents;
            const liveUrl = (curWc && !curWc.isDestroyed() && typeof curWc.getURL === 'function' ? curWc.getURL() : '') || cur?.url || '';
            const liveTitle = (curWc && !curWc.isDestroyed() && typeof curWc.getTitle === 'function' ? curWc.getTitle() : '') || cur?.title || '';
            const annotations = Array.isArray(cur?.aiPendingAnnotations) ? cur.aiPendingAnnotations.splice(0) : [];
            if (onTimeout === 'return') {
              if (cur) { cur.humanTakeover = false; touchAiWin(cur); }
              if (locationBeforeTakeover === 'drawer' && cur && !cur._closed) {
                cur.aiPip = true;
                hideMuseHud(hudCtx, cur);
                syncAiPipWheelGuard(cur);
                windowSurface.setLocation(id, 'drawer');
              } else if (cur && !cur._closed) {
                // Keep expanded desktop window in place instead of shrinking to PiP out-of-sync with main state
                if (!cur.aiPip && cur.aiLocation !== 'drawer') {
                  showMuseHud(hudCtx, cur, { actionKey: 'default', watchOnly: true, holdMs: 0 });
                } else {
                  hideMuseHud(hudCtx, cur);
                }
                syncAiPipWheelGuard(cur);
              }
            }
            closeTakeoverNotification(takeoverId);
            emitToRenderer({ type: 'takeover-resolved', id: takeoverId, winId: id, status: 'timeout', onTimeout });
            const durationMs = Math.max(0, Date.now() - startedAt);
            const timeoutObj = { status: 'timeout', winId: id, durationMs, url: liveUrl, title: liveTitle, annotations, onTimeout };
            finishTask(task.id, 'timeout', timeoutObj, `User did not respond within ${Math.round(timeoutMs / 1000)}s.`);
            sendState();
            resolve(timeoutObj);
          }, timeoutMs);
          if (timer.unref) timer.unref();
          pendingTakeovers.set(takeoverId, { id: takeoverId, taskId: task.id, winId: id, reason, createdAt: startedAt, onTimeout, locationBeforeTakeover, resolve, timer });
          showMuseTakeoverHud(hudCtx, t, { reason, agentName: client.name, accentColor: client.color, avatar: client.avatar });
          task.onCancel = () => {
            resolveTakeover(takeoverId, 'Takeover cancelled by AI client.', 'cancelled', 'Cancelled by AI client.');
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
            locationBeforeTakeover,
            timeoutSec: Math.round(timeoutMs / 1000),
            wait: waitMode,
            onTimeout,
          });
          aiNotify.notifyTakeover({
            takeoverId,
            winId: id,
            client,
            reason,
            title: t.title || '',
            onReturnToAi: () => {
              resolveTakeover(takeoverId, '用户通过系统通知完成接管并交还控制权', 'completed', null, { keepExpanded: true });
            },
          });
          sendState();
        });

        if (!waitMode) {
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
        const finalUrl = result.url || (wc.isDestroyed() ? '' : wc.getURL());
        const finalTitle = result.title || (wc.isDestroyed() ? '' : wc.getTitle());
        return {
          content: [{
            type: 'text',
            text: JSON.stringify({
              status: result.status,
              winId: id,
              durationMs: result.durationMs ?? Math.max(0, Date.now() - startedAt),
              url: finalUrl,
              title: finalTitle,
              annotations: Array.isArray(result.annotations) ? result.annotations : [],
            }, null, 2),
          }],
        };
      }

      case 'browser_task_status': {
        const canSeeTask = (t) => client.isMaster || !t.clientId || t.clientId === client.clientId;
        if (!args.taskId) {
          const recent = [...tasks.values()].filter(canSeeTask).slice(-20).map(serializeTask);
          return { content: [{ type: 'text', text: JSON.stringify({ tasks: recent }, null, 2) }] };
        }
        const task = tasks.get(String(args.taskId));
        if (!task || !canSeeTask(task)) throw new Error(`Task "${args.taskId}" not found.`);
        await waitTaskChange(task, args.waitMs || 0);
        return { content: [{ type: 'text', text: JSON.stringify(serializeTask(task), null, 2) }] };
      }

      case 'browser_task_cancel': {
        const task = tasks.get(String(args.taskId || ''));
        if (!task || (!client.isMaster && task.clientId && task.clientId !== client.clientId)) {
          throw new Error(`Task "${args.taskId}" not found.`);
        }
        if (['pending', 'running'].includes(task.status)) {
          try {
            if (typeof task.onCancel === 'function') task.onCancel();
          } catch (err) {
            logger.debug('mcp', 'Task onCancel hook error', { taskId: task.id, error: String(err?.message || err) });
          }
          finishTask(task.id, 'cancelled', null, 'Cancelled by AI client.');
        }
        return { content: [{ type: 'text', text: JSON.stringify(serializeTask(task), null, 2) }] };
      }

      case 'browser_start_recording': {
        const { id, wc } = getAiWin(args.winId, { requireWrite: true, client });
        const data = await replay.startRecording(id, wc, args);
        return { content: [{ type: 'text', text: JSON.stringify(data) }] };
      }

      case 'browser_stop_recording': {
        const { id, wc } = getAiWin(args.winId, { allowDuringTakeover: true, requireWrite: true, client });
        const data = await replay.stopRecording(id, wc, args);
        return { content: [{ type: 'text', text: JSON.stringify(data, null, 2) }] };
      }

      case 'browser_replay_recording': {
        const { id, wc } = getAiWin(args.winId, { requireWrite: true, client });
        const cfg = getConfig();
        const confirmDangerousStep = async (targetMeta) => {
          const danger = isDangerousAction('browser_click', targetMeta, {});
          if (!danger.dangerous || cfg.confirmDangerousActions === false || isDangerousHostAllowed(wc)) return true;
          const task = createTask('dangerous_confirm', {
            clientId: client.clientId,
            clientName: client.name,
            winId: id,
            summary: `录制回放危险确认：${danger.label}`,
          });
          const { approvalId, promise } = createApprovalPrompt({
            kind: 'dangerous',
            winId: id,
            client,
            reason: danger.reason,
            label: danger.label,
            taskId: task.id,
            onApproved: async () => ({ approved: true }),
          });
          task.onCancel = () => resolveApproval(approvalId, 'deny', { cancelledByClient: true });
          const res = await promise;
          return !!(res && res.approved);
        };
        const isInlineSteps = Array.isArray(args.steps);
        return await replay.replayRecording(id, wc, args, isInlineSteps ? { confirmDangerousStep } : {});
      }

      case 'browser_subscribe_changes': {
        const action = args.action || 'subscribe';
        const canSeeSub = (s) => client.isMaster || !s.clientId || s.clientId === client.clientId;
        if (action === 'list') {
          const list = [...subscriptions.values()].filter(canSeeSub).map(s => ({ subId: s.id, winId: s.winId, events: [...s.events], queued: s.queue.length }));
          return { content: [{ type: 'text', text: JSON.stringify({ subscriptions: list }, null, 2) }] };
        }
        if (action === 'unsubscribe') {
          const sub = subscriptions.get(String(args.subId || ''));
          if (sub && !canSeeSub(sub)) throw new Error(`Subscription "${args.subId}" not found.`);
          if (sub) {
            if (sub.domTimer) clearInterval(sub.domTimer);
            subscriptions.delete(sub.id);
          }
          return { content: [{ type: 'text', text: JSON.stringify({ unsubscribed: !!sub, subId: args.subId }) }] };
        }
        const { id, wc } = getAiWin(args.winId, { client });
        attachConsoleHook(id, wc);
        const evs = new Set(Array.isArray(args.events) && args.events.length ? args.events : ['url', 'title', 'load', 'dom', 'console', 'network', 'download', 'takeover']);
        const subId = 'sub_' + (subSeq++);
        const sub = { id: subId, winId: id, clientId: client.clientId, events: evs, queue: [], waiters: [], domTimer: null };
        if (evs.has('network') || evs.has('*')) {
          ensureDebugger(wc, id).catch(err => logger.debug('mcp', 'Network subscription debugger attach skipped', { winId: id, error: String(err?.message || err) }));
        }
        if (evs.has('dom') || evs.has('*')) {
          wc.executeJavaScript(buildMutationObserverScript(), true)
            .catch(err => logger.debug('mcp', 'DOM observer inject skipped', { winId: id, error: String(err?.message || err) }));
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
            } catch (err) {
              logger.debug('mcp', 'DOM observer poll skipped', { winId: id, error: String(err?.message || err) });
            }
          }, 400);
          if (sub.domTimer.unref) sub.domTimer.unref();
        }
        subscriptions.set(subId, sub);
        return { content: [{ type: 'text', text: JSON.stringify({ subId, winId: id, events: [...evs], sseEndpoint: `GET http://${LOCAL_HOST}:${runningPort || getConfig().port}/mcp` }, null, 2) }] };
      }

      case 'browser_poll_events': {
        const subId = args.subId ? String(args.subId) : null;
        const winIdFilter = args.winId !== undefined ? resolveWinId(args.winId) : null;
        const canSeeSub = (s) => client.isMaster || !s.clientId || s.clientId === client.clientId;
        const targetSubs = subId
          ? (subscriptions.has(subId) && canSeeSub(subscriptions.get(subId)) ? [subscriptions.get(subId)] : [])
          : [...subscriptions.values()].filter(s => canSeeSub(s) && (winIdFilter === null || s.winId === winIdFilter));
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
        const winIdFilter = args.winId !== undefined ? getAiWin(args.winId, { client }).id : null;
        const data = network.listDownloads(winIdFilter, args.limit);
        if (!client.isMaster && Array.isArray(data?.downloads)) {
          const ownedWinIds = new Set();
          for (const [wid, tw] of wins.entries()) {
            if (tw && tw.aiManaged && (!tw.aiOwnerClientId || tw.aiOwnerClientId === client.clientId)) ownedWinIds.add(wid);
          }
          data.downloads = data.downloads.filter(d => d.winId == null || ownedWinIds.has(Number(d.winId)));
          if (typeof data.count === 'number') data.count = data.downloads.length;
        }
        return { content: [{ type: 'text', text: JSON.stringify(data, null, 2) }] };
      }

      case 'browser_get_audit_logs': {
        const limit = Math.min(200, Math.max(1, Number(args.limit) || 50));
        const winIdFilter = args.winId !== undefined ? resolveWinId(args.winId) : null;
        let list = auditLogs.slice();
        if (!client.isMaster) {
          const allowedClients = client.clientId === 'muse' ? new Set(['muse', 'ext_bridge']) : new Set([client.clientId]);
          list = list.filter(l => allowedClients.has(l.clientId));
        }
        if (args.clientName) {
          const q = String(args.clientName).toLowerCase();
          list = list.filter(l => String(l.clientName || '').toLowerCase().includes(q));
        }
        if (winIdFilter !== null) list = list.filter(l => l.winId === winIdFilter);
        if (args.tool) list = list.filter(l => l.tool === args.tool);

        const durations = list.map(l => Math.max(0, Number(l.durationMs) || 0)).sort((a, b) => a - b);
        const totalCalls = list.length;
        const errorCalls = list.filter(l => l.status === 'error').length;
        const slowCalls = list.filter(l => (Number(l.durationMs) || 0) >= 800).length;
        const sumMs = durations.reduce((a, b) => a + b, 0);
        const avgDurationMs = totalCalls ? Math.round(sumMs / totalCalls) : 0;
        const p95DurationMs = totalCalls ? durations[Math.min(totalCalls - 1, Math.floor((totalCalls - 1) * 0.95))] : 0;
        let snapshotCalls = 0;
        let snapshotCacheHits = 0;
        let healedRefs = 0;
        const byTool = new Map();
        for (const l of list) {
          const tName = l.tool || 'unknown';
          const d = Math.max(0, Number(l.durationMs) || 0);
          if (tName === 'browser_snapshot') {
            snapshotCalls++;
            if (l.phases?.cacheHit === true) snapshotCacheHits++;
          }
          if (l.phases?.healed === true) healedRefs++;
          const st = byTool.get(tName) || { tool: tName, calls: 0, totalMs: 0, maxMs: 0 };
          st.calls++;
          st.totalMs += d;
          if (d > st.maxMs) st.maxMs = d;
          byTool.set(tName, st);
        }
        const topSlowTools = [...byTool.values()]
          .map(st => ({ tool: st.tool, calls: st.calls, avgMs: Math.round(st.totalMs / st.calls), maxMs: st.maxMs }))
          .sort((a, b) => b.avgMs - a.avgMs || b.maxMs - a.maxMs)
          .slice(0, 3);
        const cacheStats = actionCache.getStats(client.isMaster ? null : (client.partition || AI_PARTITION));
        const metrics = {
          totalCalls,
          errorCalls,
          slowCalls,
          avgDurationMs,
          p95DurationMs,
          snapshotCalls,
          snapshotCacheHits,
          snapshotCacheHitRate: snapshotCalls ? +(snapshotCacheHits / snapshotCalls).toFixed(2) : 0,
          actionCacheHits: cacheStats.hits,
          actionCacheLookups: cacheStats.lookups,
          actionCacheHitRate: cacheStats.hitRate,
          actionCacheEntries: cacheStats.entries,
          healedRefs,
          topSlowTools,
        };
        return { content: [{ type: 'text', text: JSON.stringify({ count: Math.min(limit, list.length), metrics, logs: list.slice(-limit) }, null, 2) }] };
      }

      case 'local_run_shell': {
        const res = await runShell(args, localExecCtx || {});
        if (res.blocked) throw new Error(`LOCAL_PATH_BLOCKED: ${res.error}`);
        return {
          content: [{ type: 'text', text: JSON.stringify(res, null, 2) }],
          ...(res.ok ? {} : { isError: true }),
        };
      }

      case 'local_run_code': {
        const res = await runCode(args, localExecCtx || {});
        if (res.blocked) throw new Error(`LOCAL_PATH_BLOCKED: ${res.error}`);
        return {
          content: [{ type: 'text', text: JSON.stringify(res, null, 2) }],
          ...(res.ok ? {} : { isError: true }),
        };
      }

      case 'local_workspace_file': {
        const res = await runWorkspaceFile(args, localExecCtx || {});
        if (res.blocked) throw new Error(`LOCAL_PATH_BLOCKED: ${res.error}`);
        return {
          content: [{ type: 'text', text: JSON.stringify(res, null, 2) }],
          ...(res.ok ? {} : { isError: true }),
        };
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
        const clientCtx = auth.authenticateRequest(req);
        if (!clientCtx) {
          res.writeHead(401, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'Unauthorized: invalid or missing Bearer token' }));
          return;
        }
        if (req.method === 'GET') {
          res.writeHead(200, {
            'Content-Type': 'text/event-stream',
            'Cache-Control': 'no-cache',
            Connection: 'keep-alive',
          });
          res.write(`event: connected\ndata: ${JSON.stringify({ clientId: clientCtx.clientId, clientName: clientCtx.name })}\n\n`);
          const heartbeat = setInterval(() => {
            try { res.write(': keepalive\n\n'); } catch { /* socket closed */ }
          }, 25000);
          if (heartbeat.unref) heartbeat.unref();
          const entry = { res, clientId: clientCtx.clientId, isMaster: !!clientCtx.isMaster, heartbeat };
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
            const { sessionId, clientCtx: boundCtx } = auth.bindMcpSession(clientCtx, req);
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
        logger.error('mcp', 'MCP server error', { error: lastError });
        resolve(getStatus());
      });

      srv.listen(cfg.port, LOCAL_HOST, () => {
        server = srv;
        runningPort = cfg.port;
        lastError = '';
        logger.info('mcp', `Panvo local MCP server listening on http://${LOCAL_HOST}:${cfg.port}/mcp`);
        resolve(getStatus());
      });
    });
  }

  function onWindowClosed(winId, closedView = null) {
    const id = Number(winId);
    windowSurface.onWindowClosed(id, closedView);
    consoleLogs.delete(id);
    network.clearWindowNetwork(id);
    lastSnapshots.delete(id);
    replay.stopWindowRecording(id);
    for (const [subId, sub] of subscriptions.entries()) {
      if (sub.winId === id) {
        if (sub.domTimer) clearInterval(sub.domTimer);
        subscriptions.delete(subId);
      }
    }
    const waiters = loadWaiters.get(id);
    if (waiters) {
      loadWaiters.delete(id);
      for (const fn of waiters) { try { fn(); } catch { /* waiter cleanup */ } }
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
    windowSurface.destroyHostWindow();
    return new Promise(resolve => {
      for (const c of sseClients) {
        clearInterval(c.heartbeat);
        try { c.res.end(); } catch { /* SSE socket already closed */ }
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
      if (!t.aiPip || isPrivacyLocked(id, t) || replay.isRecording(id)) continue;
      const lastAt = t._aiLastActiveAt || t.lastActiveAt || 0;
      if (lastAt && (now - lastAt) >= idleMs) toClose.push(id);
    }
    for (const id of toClose) {
      try { closeWin(id); } catch (err) { logger.debug('mcp', 'Idle sweep closeWin skipped', { winId: id, error: String(err?.message || err) }); }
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
    const scopedPid = typeof patch.profileId === 'string' ? patch.profileId.trim() : '';
    if (patch.resetToolPermissions === true) {
      if (scopedPid) {
        delete cfg.toolPermissionsByProfile[scopedPid];
      } else {
        cfg.toolPermissions = {};
        cfg.allowEval = false;
      }
    }
    if (patch.toolPermissions && typeof patch.toolPermissions === 'object' && !Array.isArray(patch.toolPermissions)) {
      const targetMap = scopedPid
        ? (cfg.toolPermissionsByProfile[scopedPid] = (cfg.toolPermissionsByProfile[scopedPid] && typeof cfg.toolPermissionsByProfile[scopedPid] === 'object') ? cfg.toolPermissionsByProfile[scopedPid] : {})
        : cfg.toolPermissions;
      for (const [k, v] of Object.entries(patch.toolPermissions)) {
        if (k in DEFAULT_TOOL_PERMISSIONS && TOOL_PERMISSION_STATES.includes(v)) {
          targetMap[k] = v;
          if (!scopedPid && k === 'browser_eval') cfg.allowEval = (v === 'allow');
        }
      }
    }
    if (typeof patch.allowEval === 'boolean') {
      if (scopedPid) {
        if (!cfg.toolPermissionsByProfile[scopedPid] || typeof cfg.toolPermissionsByProfile[scopedPid] !== 'object') {
          cfg.toolPermissionsByProfile[scopedPid] = {};
        }
        if (!patch.toolPermissions || !('browser_eval' in patch.toolPermissions)) {
          cfg.toolPermissionsByProfile[scopedPid].browser_eval = patch.allowEval ? 'allow' : 'deny';
        }
      } else {
        cfg.allowEval = patch.allowEval;
        if (!patch.toolPermissions || !('browser_eval' in patch.toolPermissions)) {
          cfg.toolPermissions.browser_eval = patch.allowEval ? 'allow' : 'deny';
        }
      }
    }
    if (typeof patch.confirmDangerousActions === 'boolean') cfg.confirmDangerousActions = patch.confirmDangerousActions;
    if (patch.defaultWindowLocation === 'desktop' || patch.defaultWindowLocation === 'drawer' || patch.defaultWindowLocation === 'normal') {
      cfg.defaultWindowLocation = patch.defaultWindowLocation;
    }
    if (typeof patch.aiDownloadDir === 'string') cfg.aiDownloadDir = patch.aiDownloadDir.trim();
    const blockedWorkspaceFolders = [];
    if (scopedPid && Array.isArray(patch.localWorkspaceFolders)) {
      const { valid, blocked } = filterSafeWorkspaceFolders(patch.localWorkspaceFolders);
      if (blocked.length) blockedWorkspaceFolders.push(...blocked);
      if (valid.length) cfg.localWorkspaceFoldersByProfile[scopedPid] = valid;
      else delete cfg.localWorkspaceFoldersByProfile[scopedPid];
    }
    if (scopedPid && Array.isArray(patch.addLocalWorkspaceFolders) && patch.addLocalWorkspaceFolders.length) {
      const cur = getLocalWorkspaceFolders(scopedPid);
      const { valid, blocked } = filterSafeWorkspaceFolders([...cur, ...patch.addLocalWorkspaceFolders]);
      if (blocked.length) blockedWorkspaceFolders.push(...blocked);
      if (valid.length) cfg.localWorkspaceFoldersByProfile[scopedPid] = valid;
    }
    if (scopedPid && typeof patch.removeLocalWorkspaceFolder === 'string' && patch.removeLocalWorkspaceFolder.trim()) {
      const targetAbs = path.resolve(expandHome(patch.removeLocalWorkspaceFolder.trim()));
      const cur = getLocalWorkspaceFolders(scopedPid);
      const next = cur.filter(p => p !== targetAbs);
      if (next.length) cfg.localWorkspaceFoldersByProfile[scopedPid] = next;
      else delete cfg.localWorkspaceFoldersByProfile[scopedPid];
    }
    if (patch.localWorkspaceFoldersByProfile && typeof patch.localWorkspaceFoldersByProfile === 'object' && !Array.isArray(patch.localWorkspaceFoldersByProfile)) {
      for (const [pidKey, list] of Object.entries(patch.localWorkspaceFoldersByProfile)) {
        const cleanPid = String(pidKey || '').trim();
        if (!cleanPid || !Array.isArray(list)) continue;
        const { valid, blocked } = filterSafeWorkspaceFolders(list);
        if (blocked.length) blockedWorkspaceFolders.push(...blocked);
        if (valid.length) cfg.localWorkspaceFoldersByProfile[cleanPid] = valid;
        else delete cfg.localWorkspaceFoldersByProfile[cleanPid];
      }
    }
    saveStore();
    if (cfg.enabled !== prevEnabled || cfg.port !== prevPort || (cfg.enabled && !server)) {
      if (cfg.enabled) { await start(); } else { await stop(); }
    }
    if (Number(cfg.idleCloseMin) > 0) ensureIdleSweep();
    else stopIdleSweep();
    const st = getStatus();
    if (blockedWorkspaceFolders.length) st.blockedWorkspaceFolders = blockedWorkspaceFolders;
    return st;
  }

  function setAiWindowLocation(winId, location, opts = {}) {
    const res = windowSurface.setLocation(winId, location, opts);
    if (res.ok) persistSavedAiWindows();
    return res;
  }

  function batchSetAiWindowLocation(winIds, location, opts = {}) {
    const res = windowSurface.batchSetLocation(winIds, location, opts);
    if (res.ok) persistSavedAiWindows();
    return res;
  }

  function snapshotActiveAiWindows() {
    return windowSurface.snapshotActiveAiWindows(logicalUrlOf);
  }

  async function restoreActiveAiWindows(viewportOverride = null) {
    const items = windowSurface.getRestorableActiveWindows(viewportOverride);
    const museCfg = getStore?.()?.settings?.museAssistant || null;
    const hasMuseExt = typeof deps.findMuseExtension === 'function'
      ? Boolean(deps.findMuseExtension())
      : Boolean(museCfg && museCfg.enabled && museCfg.extensionId);
    const keptItems = [];
    let pruned = false;
    const restored = [];
    for (const item of items) {
      const rawUrl = String(item?.url || '').trim();
      const isBlank = !rawUrl || rawUrl === 'about:blank';
      const isMuseItem = item?.clientId === 'muse' || item?.clientId === 'ext_bridge';
      if (isBlank && !item?.alias) {
        pruned = true;
        continue;
      }
      if (isMuseItem && !hasMuseExt) {
        pruned = true;
        continue;
      }
      keptItems.push(item);
      if (item.alias && resolveWinId(item.alias) !== null) continue;
      const targetUrl = validateAiUrl(rawUrl || 'about:blank', { profileId: item.profileId || '' });
      const part = item.partition || AI_PARTITION;
      const ownerClientId = item.clientId || 'default';
      const ownerClientName = item.clientName || '主令牌';
      const ownerColor = auth.resolveOwnerColor(ownerClientId, ownerClientName);
      const winId = createWin(targetUrl, null, null, false, item.profileId || '', { aiManaged: true, partition: part, deferLoad: true });
      const { t, wc } = getAiWin(winId, { allowDuringTakeover: true });
      t.aiPip = item.mode !== 'normal';
      t.humanTakeover = false;
      t.aiOwnerClientId = ownerClientId;
      t.aiOwnerClientName = ownerClientName;
      t.aiOwnerColor = ownerColor;
      t.aiPartition = part;
      if (item.profileId) t.profileId = item.profileId;
      if (item.alias) t.aiAlias = item.alias;
      const loc = windowSurface.initAiWindowSurface(t, { location: item.location, desktopBounds: item.desktopBounds });
      touchAiWin(t);
      const initZoom = t.aiPip ? calcPipZoom(t, t.bounds?.width) : (t.aiNormalZoom || 1);
      t.zoom = initZoom; t.effectiveZoom = initZoom;
      try { wc.setZoomFactor(initZoom); } catch {}
      await primeBlankRenderer(wc);
      if (isWinDestroyed(winId, wc)) continue;
      attachConsoleHook(winId, wc);
      if (targetUrl !== 'about:blank') wc.loadURL(targetUrl).catch(() => {});
      if (t.aiPip) releaseAiViewFocus(wc, false);
      emitToRenderer({
        type: 'ai-window-opened',
        winId,
        url: targetUrl,
        title: item.title || targetUrl,
        pip: t.aiPip,
        location: loc,
        rendering: !!t.aiRendering,
        desktopBounds: t.aiDesktopBounds || null,
        alias: t.aiAlias || null,
        ownerClientId,
        ownerClientName,
        ownerColor,
      });
      restored.push({ winId, alias: t.aiAlias || null, url: targetUrl, location: loc, rendering: !!t.aiRendering, desktopBounds: t.aiDesktopBounds || null });
    }
    if (pruned) {
      try {
        const cfg = getConfig();
        cfg.activeAiWindows = keptItems.slice(0, 20);
        saveStore();
      } catch {}
    }
    if (restored.length) sendState();
    return { ok: true, restoredCount: restored.length, windows: restored };
  }

  function releaseWindowOwnership(winId) {
    const t = wins.get(Number(winId));
    if (!t || !t.aiManaged) return { ok: false };
    t.aiOwnerClientId = null;
    t.aiOwnerClientName = null;
    t.aiOwnerColor = null;
    persistSavedAiWindows();
    emitToRenderer({ type: 'ai-window-updated', winId: Number(winId), alias: t.aiAlias || null, ownerClientId: null, ownerClientName: null, ownerColor: null });
    sendState();
    return { ok: true, status: getStatus() };
  }

  function transferWindowOwnership(winId, targetClientId) {
    const id = Number(winId);
    const t = wins.get(id);
    if (!t || !t.aiManaged) return { ok: false, errorCode: 'not_ai_window' };
    const rawId = String(targetClientId || '').trim();
    if (!rawId) return { ok: false, errorCode: 'client_not_found' };
    const cfg = getConfig();
    const matched = (cfg.clients || []).find(c => c && c.id === rawId) || null;
    let nextId = rawId;
    let nextName = matched?.name || '';
    if (rawId === 'default') {
      nextName = nextName || '主令牌';
    } else if (rawId === 'panvo_agent') {
      nextName = nextName || 'Panvo';
    } else if (!matched) {
      return { ok: false, errorCode: 'client_not_found' };
    }
    const nextColor = matched?.color || auth.resolveOwnerColor(nextId, nextName);
    t.aiOwnerClientId = nextId;
    t.aiOwnerClientName = nextName;
    t.aiOwnerColor = nextColor;
    persistSavedAiWindows();
    emitToRenderer({
      type: 'ai-window-updated',
      winId: id,
      alias: t.aiAlias || null,
      ownerClientId: nextId,
      ownerClientName: nextName,
      ownerColor: nextColor,
    });
    sendState();
    return { ok: true, winId: id, ownerClientId: nextId, ownerClientName: nextName, ownerColor: nextColor, status: getStatus() };
  }

  async function clearAiContainerData(partition = null) {
    if (typeof partition === 'string' && partition.trim() && partition.trim() !== 'all') {
      const targetPartition = partition.trim();
      const ses = session.fromPartition(targetPartition);
      await ses.clearStorageData();
      await ses.clearCache();
      const clearedCache = actionCache.clear({ scope: targetPartition });
      actionCache.flushSync();
      return { ok: true, partitions: [targetPartition], clearedActionCache: clearedCache.cleared };
    }
    const partitions = new Set([AI_PARTITION, 'persist:panvo_ai_agent', 'persist:cayo_prof_muse']);
    const cfg = getConfig();
    for (const c of (cfg.clients || [])) {
      if (c?.partition) partitions.add(String(c.partition).trim());
    }
    const profiles = Array.isArray(getStore?.()?.profiles) ? getStore().profiles : [];
    for (const p of profiles) {
      if (p && (p.kind === 'ai' || p.id === 'muse')) {
        const part = p.partition || (p.id ? `persist:cayo_prof_${p.id}` : '');
        if (part) partitions.add(String(part).trim());
      }
    }
    for (const [, tw] of wins.entries()) {
      if (tw?.aiManaged && tw.aiPartition) partitions.add(String(tw.aiPartition).trim());
    }
    let totalClearedCache = 0;
    const clearedList = [];
    for (const part of partitions) {
      if (!part) continue;
      try {
        const ses = session.fromPartition(part);
        await ses.clearStorageData?.();
        await ses.clearCache?.();
        clearedList.push(part);
      } catch {}
      totalClearedCache += (actionCache.clear({ scope: part })?.cleared || 0);
    }
    actionCache.flushSync();
    return { ok: true, partitions: clearedList, clearedActionCache: totalClearedCache };
  }

  function getAuditLogs(filter = {}) {
    const limit = Math.min(200, Math.max(1, Number(filter.limit) || 80));
    let list = auditLogs.slice();
    if (filter.profileId) {
      const pid = String(filter.profileId);
      const profiles = Array.isArray(getStore?.()?.profiles) ? getStore().profiles : [];
      const prof = profiles.find(p => p && p.id === pid) || null;
      list = list.filter(x => {
        if (x.profileId === pid) return true;
        if (prof?.partition && x.partition && x.partition === prof.partition) return true;
        if (prof?.ownerClientId && x.clientId === prof.ownerClientId) return true;
        if (pid === 'ai_panvo_agent' && (x.clientId === 'panvo_agent' || x.partition === 'persist:panvo_ai_agent')) return true;
        if (pid === 'ai_default' && !x.profileId && x.clientId === 'default') return true;
        if (pid === 'muse' && (x.clientId === 'muse' || x.clientId === 'ext_bridge')) return true;
        return false;
      });
    }
    if (filter.partition) list = list.filter(x => x.partition === filter.partition);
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
      toolPermissions: getEffectiveToolPermissions(),
      toolPermissionsByProfile: cfg.toolPermissionsByProfile || {},
      localWorkspaceFoldersByProfile: cfg.localWorkspaceFoldersByProfile || {},
      defaultToolPermissions: DEFAULT_TOOL_PERMISSIONS,
      toolPermissionGroups: TOOL_PERMISSION_GROUPS,
      defaultWindowLocation: cfg.defaultWindowLocation || 'desktop',
      aiDownloadDir: cfg.aiDownloadDir || network.defaultAiDownloadBaseDir(),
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
      recentDownloads: network.getRecentDownloads(10),
    };
  }

  function handleAiDownload(winObj, item) {
    const perm = getEffectiveToolPermission('ai_download_file', winObj?.profileId || '');
    let winId = null;
    for (const [id, w] of wins.entries()) {
      if (w === winObj) { winId = id; break; }
    }
    const client = {
      clientId: winObj?.aiOwnerClientId || 'default',
      name: winObj?.aiOwnerClientName || '主令牌',
    };
    const rawName = (typeof item?.getFilename === 'function' ? item.getFilename() : '') || 'download';
    let host = '';
    try { host = new URL((typeof item?.getURL === 'function' ? item.getURL() : '') || '').hostname; } catch { /* ignore */ }
    const summary = `下载文件「${rawName}」${host ? ` (${host})` : ''}`;

    if (perm === 'deny') {
      try { if (typeof item?.cancel === 'function') item.cancel(); } catch { /* ignore */ }
      pushAuditLog({
        clientId: client.clientId || client.id || 'default',
        clientName: client.name,
        profileId: winObj?.profileId || resolveClientProfileId(client, winId) || '',
        partition: winObj?.aiPartition || '',
        winId,
        alias: winObj?.aiAlias || null,
        tool: 'ai_download_file',
        summary,
        status: 'error',
        error: 'TOOL_DISABLED: ai_download_file is disabled in Settings.',
        durationMs: 0,
      });
      return null;
    }

    const needAskDownload = perm === 'ask' && !hasSessionToolAllow(client.clientId, winObj?.profileId || '', 'ai_download_file');
    if (needAskDownload) {
      try { if (typeof item?.pause === 'function') item.pause(); } catch { /* ignore */ }
    }
    const rec = network.handleAiDownload(winObj, item);
    if (needAskDownload) {
      try { if (typeof item?.pause === 'function') item.pause(); } catch { /* ignore */ }
      const task = createTask('tool_permission', {
        clientId: client.clientId,
        clientName: client.name,
        winId,
        summary: `请求工具权限：下载文件到本地`,
      });
      createApprovalPrompt({
        kind: 'tool',
        toolName: 'ai_download_file',
        winId,
        client,
        reason: summary,
        label: '下载文件到本地',
        taskId: task.id,
        onApproved: () => {
          try { if (typeof item?.resume === 'function') item.resume(); } catch { /* ignore */ }
          pushAuditLog({
            clientId: client.clientId || client.id || 'default',
            clientName: client.name,
            profileId: winObj?.profileId || resolveClientProfileId(client, winId) || '',
            partition: winObj?.aiPartition || '',
            winId,
            alias: winObj?.aiAlias || null,
            tool: 'ai_download_file',
            summary,
            status: 'ok',
            durationMs: 0,
          });
          return { approved: true, filename: rec?.filename || rawName, savePath: rec?.savePath || '' };
        },
      }).promise.then((outcome) => {
        if (!outcome?.approved) {
          try { if (typeof item?.cancel === 'function') item.cancel(); } catch { /* ignore */ }
          try { if (rec?.savePath && fs.existsSync(rec.savePath)) fs.unlinkSync(rec.savePath); } catch { /* ignore */ }
          if (rec) rec.state = 'cancelled';
          pushAuditLog({
            clientId: client.clientId || client.id || 'default',
            clientName: client.name,
            profileId: winObj?.profileId || resolveClientProfileId(client, winId) || '',
            partition: winObj?.aiPartition || '',
            winId,
            alias: winObj?.aiAlias || null,
            tool: 'ai_download_file',
            summary,
            status: 'error',
            error: outcome?.status === 'timeout' ? 'TOOL_PERMISSION_TIMEOUT' : 'TOOL_PERMISSION_DENIED',
            durationMs: 0,
          });
        }
      });
    }
    return rec;
  }

  function recordBridgeAudit(entry = {}) {
    pushAuditLog({
      clientId: entry.clientId || 'ext_bridge',
      clientName: entry.clientName || '扩展桥接',
      profileId: entry.profileId || ((entry.clientId === 'muse' || entry.clientId === 'ext_bridge' || !entry.clientId) ? 'muse' : ''),
      partition: entry.partition || '',
      winId: entry.winId ?? null,
      alias: entry.alias || null,
      tool: entry.tool || 'browser_snapshot',
      summary: entry.summary || '',
      status: entry.status || 'ok',
      ...(entry.error ? { error: String(entry.error).slice(0, 200) } : {}),
      durationMs: Number(entry.durationMs) || 0,
    });
  }

  async function requestBridgeApproval({ clientId = 'ext_bridge', clientName = 'AI 助理 (扩展桥接)', winId = null, toolName = 'browser_snapshot', label = '', summary = '', profileId = '', onAllowAlways = null } = {}) {
    const toolLabel = label || TOOL_LABEL_MAP.get(toolName) || toolName;
    const client = { clientId, name: clientName, profileId, color: CLIENT_COLORS[0] };
    const task = createTask('tool_permission', {
      clientId,
      clientName,
      winId,
      summary: `请求权限：${toolLabel}`,
    });
    const { approvalId, promise } = createApprovalPrompt({
      kind: 'tool',
      toolName,
      winId,
      client,
      profileId,
      reason: summary || `${clientName} 请求执行 ${toolLabel}`,
      label: toolLabel,
      taskId: task.id,
      onAllowAlways,
    });
    task.onCancel = () => resolveApproval(approvalId, 'deny', { cancelledByClient: true });
    const outcome = await promise;
    if (outcome?.approved) return { allowed: true };
    return {
      allowed: false,
      reason: outcome?.status === 'timeout'
        ? `MUSE_PERMISSION_TIMEOUT: User did not approve "${toolLabel}" in time.`
        : `MUSE_PERMISSION_DENIED: User denied permission for "${toolLabel}".`,
    };
  }

  async function checkBridgePermission({ clientId = 'ext_bridge', clientName = '扩展桥接', winId = null, toolName = 'browser_snapshot', summary = '', profileId = '' } = {}) {
    const permState = getEffectiveToolPermission(toolName, profileId);
    if (permState === 'allow') return { allowed: true };
    if (permState === 'ask' && hasSessionToolAllow(clientId, profileId, toolName)) return { allowed: true };
    if (permState === 'deny') {
      return {
        allowed: false,
        reason: `TOOL_DISABLED: Tool "${toolName}" is disabled in Panvo Settings -> Privacy & Security -> AI Permissions.`,
      };
    }
    const toolLabel = TOOL_LABEL_MAP.get(toolName) || toolName;
    const client = { clientId, name: clientName, profileId, color: CLIENT_COLORS[0] };
    const task = createTask('tool_permission', {
      clientId,
      clientName,
      winId,
      summary: `请求工具权限：${toolLabel}`,
    });
    const { approvalId, promise } = createApprovalPrompt({
      kind: 'tool',
      toolName,
      winId,
      client,
      profileId,
      reason: summary || `扩展桥接请求调用工具 ${toolName}`,
      label: toolLabel,
      taskId: task.id,
    });
    task.onCancel = () => resolveApproval(approvalId, 'deny', { cancelledByClient: true });
    const outcome = await promise;
    if (outcome?.approved) return { allowed: true };
    return {
      allowed: false,
      reason: outcome?.status === 'timeout'
        ? `TOOL_PERMISSION_TIMEOUT: User did not approve "${toolName}" in time.`
        : `TOOL_PERMISSION_DENIED: User denied permission to call "${toolName}".`,
    };
  }

  return {
    AI_PARTITION,
    start: async () => { const r = await _origStart(); if (Number(getConfig().idleCloseMin) > 0) ensureIdleSweep(); return r; },
    stop: async () => { stopIdleSweep(); aiNotify.closeAll(); return _origStop(); },
    getStatus,
    updateConfig,
    regenerateToken: auth.regenerateToken,
    clearAiContainerData,
    addClient: auth.addClient,
    updateClient: auth.updateClient,
    deleteClient: auth.deleteClient,
    releaseWindowOwnership,
    transferWindowOwnership,
    hasPendingTakeover,
    resolveTakeover,
    resolveTakeoverByWinId,
    cancelTakeover: (id, note) => resolveTakeover(id, note || 'User cancelled takeover.', 'cancelled'),
    resolveApproval,
    handleAiDownload,
    getEffectiveToolPermission,
    hasSessionToolAllow,
    grantSessionToolAllow,
    clearSessionToolAllows,
    recordBridgeAudit,
    requestBridgeApproval,
    checkBridgePermission,
    getAuditLogs,
    setAiWindowMode,
    setAiWindowLocation,
    batchSetAiWindowLocation,
    snapshotActiveAiWindows,
    restoreActiveAiWindows,
    windowSurface,
    listAiWindows,
    onWindowClosed,
    handleJsonRpc,
    validateAiUrl,
    handleToolCall,
    actionCache,
    TOOL_DEFINITIONS,
    authenticateRequest: auth.authenticateRequest,
    checkAuth: auth.checkAuth,
  };
}

module.exports = { createMcpManager, AI_PARTITION, DEFAULT_PORT };

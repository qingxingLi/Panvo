'use strict';

// Panvo Built-in AI Assistant — External MCP Client Manager (v1)
// Supports Streamable HTTP / SSE and stdio MCP servers with:
//   - Standard mcpServers JSON import
//   - safeStorage encryption for sensitive headers & env vars (zero plaintext on disk)
//   - In-memory tool schema cache (lazy-loaded via 2 fixed meta-tools to preserve LLM Prefix Cache)
//   - Per-call timeouts (default 30s) & deterministic stdio child process cleanup

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { spawn } = require('child_process');
const { encryptApiKey, decryptApiKey, scrubSecretFromText } = require('./agent-providers');

const DEFAULT_CALL_TIMEOUT_MS = 30000;
const DEFAULT_PROBE_TIMEOUT_MS = 1200;
const DEFAULT_TOOLS_CACHE_TTL_MS = 5 * 60 * 1000;
const MAX_EXTERNAL_SERVERS = 30;
const MAX_STDIO_BUFFER_BYTES = 2 * 1024 * 1024;
const PROTOCOL_VERSION = '2024-11-05';

const SENSITIVE_KEY_RE = /(?:auth|token|secret|key|pass|pwd|cookie|credential|bearer|private)/i;
const WRITE_OR_MUTATING_TOOL_RE = /(?:create|write|update|delete|remove|drop|destroy|send|post|put|patch|exec|execute|run|shell|bash|cmd|modify|edit|push|publish|merge|close|archive|transfer|pay|order|book|submit|upload|install|uninstall|kill|restart)/i;

function slugifyServerId(raw = '') {
  const s = String(raw || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);
  return s || `mcp-${crypto.randomBytes(3).toString('hex')}`;
}

function isSensitiveFieldName(name = '') {
  return SENSITIVE_KEY_RE.test(String(name || '').trim());
}

function isMutatingExternalToolName(toolName = '') {
  return WRITE_OR_MUTATING_TOOL_RE.test(String(toolName || '').trim());
}

function normalizePermission(val = '') {
  const p = String(val || '').trim().toLowerCase();
  if (p === 'allow' || p === 'ask' || p === 'deny') return p;
  return 'ask';
}

function extractHostSafe(rawUrl = '') {
  try {
    return new URL(String(rawUrl || '')).hostname.toLowerCase().replace(/^www\./, '');
  } catch {
    return '';
  }
}

function sanitizeStringMap(obj) {
  const out = {};
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return out;
  for (const [k, v] of Object.entries(obj)) {
    const key = String(k || '').trim();
    if (!key || v === undefined || v === null) continue;
    out[key] = String(v);
  }
  return out;
}

function splitAndEncryptKv(rawMap, safeStorageObj, { existingEncrypted = {}, existingHints = {} } = {}) {
  const plain = {};
  const encrypted = {};
  const hints = {};
  const secretsToScrub = [];
  const entries = Object.entries(sanitizeStringMap(rawMap));

  for (const [k, v] of entries) {
    if (!isSensitiveFieldName(k)) {
      plain[k] = v;
      continue;
    }
    // Preserve existing encrypted value when UI sends placeholder mask or unchanged empty sentinel
    if (v === '__UNCHANGED__' && existingEncrypted[k]) {
      encrypted[k] = existingEncrypted[k];
      if (existingHints[k]) hints[k] = existingHints[k];
      continue;
    }
    if (!v.trim()) continue;
    secretsToScrub.push(v);
    const enc = encryptApiKey(v, safeStorageObj);
    if (!enc.ok) {
      return { ok: false, errorCode: enc.errorCode || 'encryption_unavailable', error: enc.error || 'safeStorage encryption unavailable' };
    }
    encrypted[k] = enc.encrypted;
    hints[k] = enc.keyHint || '****';
  }

  return { ok: true, plain, encrypted, hints, secretsToScrub };
}

function decryptKvMap(plainMap = {}, encryptedMap = {}, safeStorageObj = null) {
  const merged = { ...(plainMap && typeof plainMap === 'object' ? plainMap : {}) };
  const secretValues = [];
  for (const [k, encVal] of Object.entries(encryptedMap && typeof encryptedMap === 'object' ? encryptedMap : {})) {
    if (!encVal) continue;
    const dec = decryptApiKey(encVal, safeStorageObj);
    if (dec) {
      merged[k] = dec;
      secretValues.push(dec);
    }
  }
  return { merged, secretValues };
}

function scrubSecretsFromString(text = '', secrets = []) {
  let out = String(text || '');
  for (const sec of secrets) {
    if (sec && sec.length >= 4) out = scrubSecretFromText(out, sec);
  }
  out = out.replace(/\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{6,}/gi, '$1 [REDACTED]');
  out = out.replace(/\b(?:sk-[A-Za-z0-9_-]{12,}|panvo_[A-Za-z0-9_-]{8,}|ghp_[A-Za-z0-9]{12,}|ntn_[A-Za-z0-9]{10,}|secret_[A-Za-z0-9]{10,})\b/g, '[REDACTED]');
  return out;
}

function scrubSecretsDeep(val, secrets = []) {
  if (typeof val === 'string') return scrubSecretsFromString(val, secrets);
  if (Array.isArray(val)) return val.map((item) => scrubSecretsDeep(item, secrets));
  if (val && typeof val === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(val)) out[k] = scrubSecretsDeep(v, secrets);
    return out;
  }
  return val;
}

function parseSingleServerSpec(rawId, rawSpec = {}) {
  if (!rawSpec || typeof rawSpec !== 'object' || Array.isArray(rawSpec)) {
    return { ok: false, error: `Invalid server spec for "${rawId || 'unknown'}"` };
  }
  const url = String(rawSpec.url || rawSpec.serverUrl || rawSpec.endpoint || '').trim();
  const command = String(rawSpec.command || '').trim();
  const explicitType = String(rawSpec.transport || rawSpec.type || '').trim().toLowerCase();

  let transport = '';
  if (explicitType === 'http' || explicitType === 'sse' || explicitType === 'streamable-http' || explicitType === 'streamable_http') {
    transport = 'http';
  } else if (explicitType === 'stdio') {
    transport = 'stdio';
  } else if (url) {
    transport = 'http';
  } else if (command) {
    transport = 'stdio';
  }

  if (transport === 'http') {
    if (!url || !/^https?:\/\//i.test(url)) {
      return { ok: false, error: `HTTP MCP server "${rawId || 'unnamed'}" requires a valid http:// or https:// url` };
    }
  } else if (transport === 'stdio') {
    if (!command) {
      return { ok: false, error: `stdio MCP server "${rawId || 'unnamed'}" requires a non-empty command` };
    }
  } else {
    return { ok: false, error: `MCP server "${rawId || 'unnamed'}" must specify either url (HTTP/SSE) or command (stdio)` };
  }

  const name = String(rawSpec.name || rawId || '').trim().slice(0, 80) || slugifyServerId(rawId);
  const id = slugifyServerId(rawSpec.id || rawId || name);
  const description = String(rawSpec.description || '').trim().slice(0, 180);
  const args = Array.isArray(rawSpec.args) ? rawSpec.args.map((a) => String(a)) : [];
  const headers = sanitizeStringMap(rawSpec.headers);
  const env = sanitizeStringMap(rawSpec.env);
  const enabled = rawSpec.enabled !== false && rawSpec.disabled !== true;
  const permission = normalizePermission(rawSpec.permission || 'ask');
  const timeoutMs = Math.max(3000, Math.min(120000, Number(rawSpec.timeoutMs) || DEFAULT_CALL_TIMEOUT_MS));

  return {
    ok: true,
    spec: {
      id,
      name,
      description,
      transport,
      enabled,
      permission,
      url: transport === 'http' ? url : '',
      headers: transport === 'http' ? headers : {},
      command: transport === 'stdio' ? command : '',
      args: transport === 'stdio' ? args : [],
      env: transport === 'stdio' ? env : {},
      timeoutMs,
    },
  };
}

function parseMcpServersJson(rawInput) {
  let parsed = rawInput;
  if (typeof rawInput === 'string') {
    const trimmed = rawInput.trim();
    if (!trimmed) return { ok: false, error: 'JSON configuration cannot be empty' };
    try {
      parsed = JSON.parse(trimmed);
    } catch (err) {
      return { ok: false, error: `Invalid JSON: ${err?.message || err}` };
    }
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { ok: false, error: 'Configuration must be a JSON object (e.g. { "mcpServers": { ... } })' };
  }

  const container = (parsed.mcpServers && typeof parsed.mcpServers === 'object' && !Array.isArray(parsed.mcpServers))
    ? parsed.mcpServers
    : (parsed.servers && typeof parsed.servers === 'object' && !Array.isArray(parsed.servers))
      ? parsed.servers
      : ((parsed.url || parsed.serverUrl || parsed.command) ? { [parsed.id || parsed.name || 'external-mcp']: parsed } : parsed);

  const entries = Object.entries(container);
  if (!entries.length) {
    return { ok: false, error: 'No MCP server entries found in JSON' };
  }

  const specs = [];
  const errors = [];
  for (const [key, val] of entries) {
    const res = parseSingleServerSpec(key, val);
    if (res.ok) specs.push(res.spec);
    else errors.push(res.error);
  }
  if (!specs.length) {
    return { ok: false, error: errors[0] || 'No valid MCP server entries found' };
  }
  return { ok: true, specs, errors };
}

function parseSseJsonPayload(rawText = '') {
  const lines = String(rawText || '').split(/\r?\n/);
  let lastJson = null;
  let dataBuf = [];
  const flush = () => {
    if (!dataBuf.length) return;
    const chunk = dataBuf.join('\n').trim();
    dataBuf = [];
    if (!chunk || chunk === '[DONE]') return;
    try {
      const obj = JSON.parse(chunk);
      if (obj && typeof obj === 'object') lastJson = obj;
    } catch {}
  };
  for (const line of lines) {
    if (line.startsWith('data:')) {
      dataBuf.push(line.slice(5).trimStart());
    } else if (!line.trim()) {
      flush();
    }
  }
  flush();
  return lastJson;
}

function createStdioMcpConnection({ command, args = [], env = {}, spawnImpl = spawn, secretValues = [] }) {
  let child = null;
  let nextId = 1;
  let initialized = false;
  let closed = false;
  let stdoutBuf = '';
  let stderrTail = '';
  const pending = new Map();

  function rejectAll(err) {
    for (const [, p] of pending.entries()) {
      clearTimeout(p.timer);
      p.reject(err);
    }
    pending.clear();
  }

  function ensureProcess() {
    if (closed) throw new Error('MCP stdio connection is closed');
    if (child && !child.killed && child.exitCode === null) return child;
    const mergedEnv = { ...process.env, ...(env && typeof env === 'object' ? env : {}) };
    child = spawnImpl(command, Array.isArray(args) ? args : [], {
      env: mergedEnv,
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
    });
    stdoutBuf = '';
    stderrTail = '';

    child.stdout?.on('data', (chunk) => {
      stdoutBuf += chunk.toString('utf8');
      if (stdoutBuf.length > MAX_STDIO_BUFFER_BYTES) {
        stdoutBuf = stdoutBuf.slice(-MAX_STDIO_BUFFER_BYTES);
      }
      let nlIdx;
      while ((nlIdx = stdoutBuf.indexOf('\n')) >= 0) {
        const line = stdoutBuf.slice(0, nlIdx).trim();
        stdoutBuf = stdoutBuf.slice(nlIdx + 1);
        if (!line) continue;
        let msg;
        try { msg = JSON.parse(line); } catch { continue; }
        if (msg && msg.id !== undefined && pending.has(msg.id)) {
          const waiter = pending.get(msg.id);
          pending.delete(msg.id);
          clearTimeout(waiter.timer);
          if (msg.error) {
            const errMsg = scrubSecretsFromString(msg.error?.message || JSON.stringify(msg.error), secretValues);
            waiter.reject(new Error(errMsg));
          } else {
            waiter.resolve(msg.result);
          }
        }
      }
    });

    child.stderr?.on('data', (chunk) => {
      stderrTail = (stderrTail + chunk.toString('utf8')).slice(-2000);
    });

    child.on('error', (err) => {
      initialized = false;
      rejectAll(new Error(scrubSecretsFromString(err?.message || String(err), secretValues)));
    });

    child.on('close', (code) => {
      initialized = false;
      const tail = scrubSecretsFromString(stderrTail.trim(), secretValues);
      rejectAll(new Error(`stdio MCP process exited (code=${code})${tail ? `: ${tail.slice(0, 200)}` : ''}`));
      child = null;
    });

    return child;
  }

  function sendRequest(method, params = {}, timeoutMs = DEFAULT_CALL_TIMEOUT_MS) {
    return new Promise((resolve, reject) => {
      let proc;
      try {
        proc = ensureProcess();
      } catch (err) {
        reject(err);
        return;
      }
      const id = nextId++;
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(new Error(`External MCP stdio request "${method}" timed out after ${timeoutMs}ms`));
      }, Math.max(500, Number(timeoutMs) || DEFAULT_CALL_TIMEOUT_MS));
      if (timer.unref) timer.unref();

      pending.set(id, { resolve, reject, timer });
      try {
        const payload = JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n';
        proc.stdin.write(payload);
      } catch (err) {
        clearTimeout(timer);
        pending.delete(id);
        reject(new Error(scrubSecretsFromString(err?.message || String(err), secretValues)));
      }
    });
  }

  function sendNotification(method, params = {}) {
    try {
      if (!child || child.killed || child.exitCode !== null) return;
      child.stdin.write(JSON.stringify({ jsonrpc: '2.0', method, params }) + '\n');
    } catch {}
  }

  async function ensureInitialized(timeoutMs = DEFAULT_CALL_TIMEOUT_MS) {
    if (initialized && child && !child.killed && child.exitCode === null) return;
    await sendRequest('initialize', {
      protocolVersion: PROTOCOL_VERSION,
      capabilities: {},
      clientInfo: { name: 'panvo-agent', version: '1.0.15' },
    }, timeoutMs);
    sendNotification('notifications/initialized', {});
    initialized = true;
  }

  function close() {
    closed = true;
    initialized = false;
    rejectAll(new Error('MCP stdio connection closed'));
    const proc = child;
    child = null;
    if (proc && !proc.killed && proc.exitCode === null) {
      try { proc.kill('SIGTERM'); } catch {}
      const killTimer = setTimeout(() => {
        try {
          if (proc.exitCode === null && !proc.killed) proc.kill('SIGKILL');
        } catch {}
      }, 1000);
      if (killTimer.unref) killTimer.unref();
    }
  }

  return {
    async listTools(timeoutMs = DEFAULT_CALL_TIMEOUT_MS) {
      await ensureInitialized(timeoutMs);
      const res = await sendRequest('tools/list', {}, timeoutMs);
      return Array.isArray(res?.tools) ? res.tools : [];
    },
    async callTool(toolName, args = {}, timeoutMs = DEFAULT_CALL_TIMEOUT_MS) {
      await ensureInitialized(timeoutMs);
      return await sendRequest('tools/call', { name: toolName, arguments: args && typeof args === 'object' ? args : {} }, timeoutMs);
    },
    isAlive: () => Boolean(child && !child.killed && child.exitCode === null),
    close,
  };
}

function createExternalMcpManager({
  filePath = null,
  safeStorage = null,
  fetchImpl = null,
  spawnImpl = spawn,
  isLocalExecAllowed = () => false,
  toolsCacheTtlMs = DEFAULT_TOOLS_CACHE_TTL_MS,
} = {}) {
  let servers = [];
  const toolsCache = new Map(); // serverId -> { ts, tools }
  const httpSessions = new Map(); // serverId -> sessionId
  const httpInitialized = new Set(); // serverId -> initialized even if stateless (no mcp-session-id)
  const stdioPool = new Map(); // serverId -> connection

  function load() {
    if (!filePath) return;
    try {
      if (!fs.existsSync(filePath)) return;
      const raw = JSON.parse(fs.readFileSync(filePath, 'utf8'));
      if (raw && raw.version === 1 && Array.isArray(raw.servers)) {
        servers = raw.servers
          .filter((s) => s && typeof s.id === 'string' && (s.transport === 'http' || s.transport === 'stdio'))
          .slice(0, MAX_EXTERNAL_SERVERS);
      }
    } catch {
      servers = [];
    }
  }

  function persist() {
    if (!filePath) return false;
    try {
      fs.mkdirSync(path.dirname(filePath), { recursive: true });
      const tmp = `${filePath}.${process.pid}.tmp`;
      const data = JSON.stringify({ version: 1, updatedAt: Date.now(), servers }, null, 2);
      fs.writeFileSync(tmp, data, { encoding: 'utf8', mode: 0o600 });
      fs.renameSync(tmp, filePath);
      if (process.platform !== 'win32') {
        try { fs.chmodSync(filePath, 0o600); } catch {}
      }
      return true;
    } catch {
      return false;
    }
  }

  function toPublicServerDto(s) {
    if (!s) return null;
    const cached = toolsCache.get(s.id);
    const headerKeys = [...new Set([
      ...Object.keys(s.headers || {}),
      ...Object.keys(s.encryptedHeaders || {}),
    ])];
    const envKeys = [...new Set([
      ...Object.keys(s.env || {}),
      ...Object.keys(s.encryptedEnv || {}),
    ])];
    return {
      id: s.id,
      name: s.name,
      description: s.description || '',
      transport: s.transport,
      enabled: s.enabled !== false,
      permission: normalizePermission(s.permission),
      url: s.transport === 'http' ? (s.url || '') : '',
      command: s.transport === 'stdio' ? (s.command || '') : '',
      args: s.transport === 'stdio' ? (Array.isArray(s.args) ? s.args.slice() : []) : [],
      headers: s.transport === 'http' ? { ...(s.headers || {}) } : {},
      headerKeys,
      headerHints: { ...(s.headerHints || {}) },
      env: s.transport === 'stdio' ? { ...(s.env || {}) } : {},
      envKeys,
      envHints: { ...(s.envHints || {}) },
      timeoutMs: s.timeoutMs || DEFAULT_CALL_TIMEOUT_MS,
      lastTestedAt: s.lastTestedAt || null,
      lastTestOk: s.lastTestOk === undefined ? null : s.lastTestOk,
      lastToolCount: cached ? cached.tools.length : (Number(s.lastToolCount) || 0),
      lastError: s.lastError || '',
      createdAt: s.createdAt || 0,
      updatedAt: s.updatedAt || 0,
    };
  }

  function closeServerConnection(serverId) {
    const id = String(serverId || '').trim();
    if (!id) return;
    const conn = stdioPool.get(id);
    if (conn) {
      stdioPool.delete(id);
      try { conn.close(); } catch {}
    }
    httpSessions.delete(id);
    httpInitialized.delete(id);
    toolsCache.delete(id);
  }

  function closeAll() {
    for (const [, conn] of stdioPool.entries()) {
      try { conn.close(); } catch {}
    }
    stdioPool.clear();
    httpSessions.clear();
    httpInitialized.clear();
  }

  function getServerRecord(idOrName) {
    const key = String(idOrName || '').trim().toLowerCase();
    if (!key) return null;
    return servers.find((s) => s.id.toLowerCase() === key || s.name.toLowerCase() === key) || null;
  }

  function upsertServer(rawInput, { existingId = '' } = {}) {
    const rawId = existingId || rawInput?.id || rawInput?.name || '';
    const parsed = parseSingleServerSpec(rawId, rawInput);
    if (!parsed.ok) return { ok: false, error: parsed.error };
    const spec = parsed.spec;
    const prevIdx = servers.findIndex((s) => s.id === (existingId || spec.id));
    const prev = prevIdx >= 0 ? servers[prevIdx] : null;
    if (!prev && servers.length >= MAX_EXTERNAL_SERVERS) {
      return { ok: false, error: `Maximum external MCP servers (${MAX_EXTERNAL_SERVERS}) reached` };
    }

    const headerRes = splitAndEncryptKv(spec.headers, safeStorage, {
      existingEncrypted: prev?.encryptedHeaders || {},
      existingHints: prev?.headerHints || {},
    });
    if (!headerRes.ok) return { ok: false, errorCode: headerRes.errorCode, error: headerRes.error };

    const envRes = splitAndEncryptKv(spec.env, safeStorage, {
      existingEncrypted: prev?.encryptedEnv || {},
      existingHints: prev?.envHints || {},
    });
    if (!envRes.ok) return { ok: false, errorCode: envRes.errorCode, error: envRes.error };

    const now = Date.now();
    const host = spec.transport === 'http' ? extractHostSafe(spec.url) : '';
    const keywords = [...new Set([
      spec.id.toLowerCase(),
      spec.name.toLowerCase(),
      ...String(spec.description || '').toLowerCase().split(/[\s,.;:/()]+/).filter((w) => w.length >= 3).slice(0, 6),
    ].filter((k) => k.length >= 2))];

    const record = {
      id: prev ? prev.id : spec.id,
      name: spec.name,
      description: spec.description,
      transport: spec.transport,
      enabled: spec.enabled,
      permission: spec.permission,
      url: spec.url,
      headers: headerRes.plain,
      encryptedHeaders: headerRes.encrypted,
      headerHints: headerRes.hints,
      command: spec.command,
      args: spec.args,
      env: envRes.plain,
      encryptedEnv: envRes.encrypted,
      envHints: envRes.hints,
      timeoutMs: spec.timeoutMs,
      hosts: host ? [host] : [],
      keywords,
      lastTestedAt: prev?.lastTestedAt || null,
      lastTestOk: prev?.lastTestOk ?? null,
      lastToolCount: prev?.lastToolCount || 0,
      lastError: prev?.lastError || '',
      createdAt: prev?.createdAt || now,
      updatedAt: now,
    };

    closeServerConnection(record.id);
    if (prevIdx >= 0) servers[prevIdx] = record;
    else servers.push(record);
    persist();
    return { ok: true, created: prevIdx < 0, server: toPublicServerDto(record) };
  }

  function importServersJson(rawJson, { permission = 'ask' } = {}) {
    const parsed = parseMcpServersJson(rawJson);
    if (!parsed.ok) return { ok: false, error: parsed.error };
    const imported = [];
    const errors = [...(parsed.errors || [])];
    for (const spec of parsed.specs) {
      const res = upsertServer({ ...spec, permission: spec.permission || permission });
      if (res.ok) imported.push(res.server);
      else errors.push(`${spec.id}: ${res.error}`);
    }
    if (!imported.length) {
      return { ok: false, error: errors[0] || 'Failed to import MCP servers' };
    }
    return { ok: true, imported, count: imported.length, errors };
  }

  function setServerEnabled(serverId, enabled) {
    const rec = getServerRecord(serverId);
    if (!rec) return { ok: false, error: `External MCP server "${serverId}" not found` };
    rec.enabled = Boolean(enabled);
    rec.updatedAt = Date.now();
    if (!rec.enabled) closeServerConnection(rec.id);
    persist();
    return { ok: true, server: toPublicServerDto(rec) };
  }

  function setServerPermission(serverId, permission) {
    const rec = getServerRecord(serverId);
    if (!rec) return { ok: false, error: `External MCP server "${serverId}" not found` };
    rec.permission = normalizePermission(permission);
    rec.updatedAt = Date.now();
    persist();
    return { ok: true, server: toPublicServerDto(rec) };
  }

  function deleteServer(serverId) {
    const idx = servers.findIndex((s) => s.id === serverId);
    if (idx < 0) return { ok: false, error: `External MCP server "${serverId}" not found` };
    const [removed] = servers.splice(idx, 1);
    closeServerConnection(removed.id);
    persist();
    return { ok: true, deletedId: removed.id };
  }

  async function sendHttpRpc(rec, method, params = {}, timeoutMs = DEFAULT_CALL_TIMEOUT_MS, { isNotification = false } = {}) {
    const doFetch = fetchImpl || globalThis.fetch;
    if (typeof doFetch !== 'function') {
      throw new Error('HTTP fetch implementation is unavailable');
    }
    const { merged: headersMap, secretValues } = decryptKvMap(rec.headers, rec.encryptedHeaders, safeStorage);
    const headers = {
      'Content-Type': 'application/json',
      'Accept': 'application/json, text/event-stream',
      ...headersMap,
    };
    const sid = httpSessions.get(rec.id);
    if (sid) headers['Mcp-Session-Id'] = sid;

    const ac = new AbortController();
    const effTimeout = Math.max(500, Number(timeoutMs) || rec.timeoutMs || DEFAULT_CALL_TIMEOUT_MS);
    const timer = setTimeout(() => ac.abort(), effTimeout);
    if (timer.unref) timer.unref();

    const body = isNotification
      ? JSON.stringify({ jsonrpc: '2.0', method, params })
      : JSON.stringify({ jsonrpc: '2.0', id: Date.now() + Math.floor(Math.random() * 1000), method, params });

    try {
      const resp = await doFetch(rec.url, { method: 'POST', headers, body, signal: ac.signal });
      const nextSid = resp.headers?.get?.('mcp-session-id');
      if (nextSid) httpSessions.set(rec.id, nextSid);

      if (isNotification) return null;
      const text = await resp.text();
      if (!resp.ok) {
        const clean = scrubSecretsFromString(text.slice(0, 300), secretValues);
        throw new Error(`HTTP ${resp.status} from external MCP "${rec.name}": ${clean || resp.statusText || 'request failed'}`);
      }
      const ct = String(resp.headers?.get?.('content-type') || '').toLowerCase();
      let json = null;
      if (ct.includes('text/event-stream') || text.trimStart().startsWith('event:') || text.trimStart().startsWith('data:')) {
        json = parseSseJsonPayload(text);
      } else if (text.trim()) {
        json = JSON.parse(text);
      }
      if (json?.error) {
        throw new Error(scrubSecretsFromString(json.error?.message || JSON.stringify(json.error), secretValues));
      }
      return json?.result ?? json;
    } catch (err) {
      if (err?.name === 'AbortError') {
        throw new Error(`External MCP HTTP request "${method}" timed out after ${effTimeout}ms`);
      }
      throw new Error(scrubSecretsFromString(err?.message || String(err), secretValues));
    } finally {
      clearTimeout(timer);
    }
  }

  async function ensureHttpInitialized(rec, timeoutMs) {
    if (httpInitialized.has(rec.id) || httpSessions.has(rec.id)) return;
    try {
      await sendHttpRpc(rec, 'initialize', {
        protocolVersion: PROTOCOL_VERSION,
        capabilities: {},
        clientInfo: { name: 'panvo-agent', version: '1.0.15' },
      }, timeoutMs);
      await sendHttpRpc(rec, 'notifications/initialized', {}, Math.min(3000, timeoutMs), { isNotification: true }).catch(() => {});
      httpInitialized.add(rec.id);
    } catch (err) {
      // Some lightweight HTTP MCP servers skip explicit initialize and accept tools/list directly
      if (/timed out/i.test(String(err?.message || ''))) throw err;
      httpInitialized.add(rec.id);
    }
  }

  function getOrCreateStdioConn(rec) {
    if (!isLocalExecAllowed()) {
      throw new Error('Local execution is disabled in settings; stdio external MCP servers cannot be spawned.');
    }
    let conn = stdioPool.get(rec.id);
    if (conn && conn.isAlive()) return conn;
    if (conn) {
      stdioPool.delete(rec.id);
      try { conn.close(); } catch {}
    }
    const { merged: envMap, secretValues } = decryptKvMap(rec.env, rec.encryptedEnv, safeStorage);
    conn = createStdioMcpConnection({
      command: rec.command,
      args: rec.args,
      env: envMap,
      spawnImpl,
      secretValues,
    });
    stdioPool.set(rec.id, conn);
    return conn;
  }

  async function fetchServerTools(rec, { forceRefresh = false, timeoutMs = null } = {}) {
    const cached = toolsCache.get(rec.id);
    if (!forceRefresh && cached && (Date.now() - cached.ts) < toolsCacheTtlMs) {
      return cached.tools;
    }
    const effTimeout = Math.max(500, Number(timeoutMs) || rec.timeoutMs || DEFAULT_CALL_TIMEOUT_MS);
    let rawTools = [];
    if (rec.transport === 'http') {
      await ensureHttpInitialized(rec, effTimeout);
      const res = await sendHttpRpc(rec, 'tools/list', {}, effTimeout);
      rawTools = Array.isArray(res?.tools) ? res.tools : [];
    } else {
      const conn = getOrCreateStdioConn(rec);
      rawTools = await conn.listTools(effTimeout);
    }
    const normalized = rawTools
      .filter((t) => t && typeof t.name === 'string')
      .map((t) => ({
        name: t.name,
        description: String(t.description || '').slice(0, 320),
        inputSchema: t.inputSchema && typeof t.inputSchema === 'object' ? t.inputSchema : { type: 'object', properties: {} },
      }));
    toolsCache.set(rec.id, { ts: Date.now(), tools: normalized });
    return normalized;
  }

  async function testServer(serverId, { timeoutMs = 10000 } = {}) {
    const rec = getServerRecord(serverId);
    if (!rec) return { ok: false, error: `External MCP server "${serverId}" not found` };
    try {
      const tools = await fetchServerTools(rec, { forceRefresh: true, timeoutMs });
      rec.lastTestedAt = Date.now();
      rec.lastTestOk = true;
      rec.lastToolCount = tools.length;
      rec.lastError = '';
      persist();
      return {
        ok: true,
        server: toPublicServerDto(rec),
        toolCount: tools.length,
        tools: tools.map((t) => ({ name: t.name, description: t.description })),
      };
    } catch (err) {
      const errMsg = scrubSecretsFromString(err?.message || String(err));
      rec.lastTestedAt = Date.now();
      rec.lastTestOk = false;
      rec.lastError = errMsg.slice(0, 200);
      persist();
      return { ok: false, error: errMsg, server: toPublicServerDto(rec) };
    }
  }

  async function listTools(serverId = '', { forceRefresh = false } = {}) {
    const enabledList = servers.filter((s) => s.enabled !== false);
    if (!enabledList.length) {
      return { ok: true, servers: [], note: 'No external MCP servers are enabled.' };
    }
    const targets = serverId
      ? enabledList.filter((s) => s.id === serverId || s.name.toLowerCase() === String(serverId).toLowerCase())
      : enabledList;
    if (serverId && !targets.length) {
      return { ok: false, error: `External MCP server "${serverId}" not found or disabled.` };
    }
    const out = [];
    for (const rec of targets) {
      try {
        const tools = await fetchServerTools(rec, { forceRefresh });
        out.push({
          serverId: rec.id,
          name: rec.name,
          transport: rec.transport,
          permission: normalizePermission(rec.permission),
          ok: true,
          toolCount: tools.length,
          tools,
        });
      } catch (err) {
        out.push({
          serverId: rec.id,
          name: rec.name,
          transport: rec.transport,
          permission: normalizePermission(rec.permission),
          ok: false,
          error: scrubSecretsFromString(err?.message || String(err)),
          tools: [],
        });
      }
    }
    return { ok: true, servers: out };
  }

  async function callTool(serverId, toolName, args = {}, { timeoutMs = null } = {}) {
    const rec = getServerRecord(serverId);
    if (!rec) return { ok: false, error: `External MCP server "${serverId}" not found` };
    if (rec.enabled === false) return { ok: false, error: `External MCP server "${rec.name}" is disabled` };
    const tName = String(toolName || '').trim();
    if (!tName) return { ok: false, error: 'toolName is required' };
    const effTimeout = Math.max(500, Number(timeoutMs) || rec.timeoutMs || DEFAULT_CALL_TIMEOUT_MS);
    const serverSecrets = [
      ...decryptKvMap(rec.headers, rec.encryptedHeaders, safeStorage).secretValues,
      ...decryptKvMap(rec.env, rec.encryptedEnv, safeStorage).secretValues,
    ];

    try {
      let result;
      if (rec.transport === 'http') {
        await ensureHttpInitialized(rec, effTimeout);
        result = await sendHttpRpc(rec, 'tools/call', {
          name: tName,
          arguments: args && typeof args === 'object' ? args : {},
        }, effTimeout);
      } else {
        const conn = getOrCreateStdioConn(rec);
        result = await conn.callTool(tName, args, effTimeout);
      }
      const scrubbedResult = scrubSecretsDeep(result, serverSecrets);
      if (scrubbedResult && scrubbedResult.isError) {
        const errText = Array.isArray(scrubbedResult.content)
          ? scrubbedResult.content.map((c) => c?.text || '').filter(Boolean).join('\n')
          : JSON.stringify(scrubbedResult);
        return {
          ok: false,
          isError: true,
          serverId: rec.id,
          toolName: tName,
          error: scrubSecretsFromString(errText || 'External MCP tool returned an error', serverSecrets),
        };
      }
      return {
        ok: true,
        serverId: rec.id,
        serverName: rec.name,
        toolName: tName,
        result: scrubbedResult,
      };
    } catch (err) {
      return {
        ok: false,
        serverId: rec.id,
        toolName: tName,
        error: scrubSecretsFromString(err?.message || String(err), serverSecrets),
      };
    }
  }

  function getEnabledSummaryPrompt() {
    const enabledList = servers.filter((s) => s.enabled !== false);
    if (!enabledList.length) return '';
    const lines = enabledList.map((s) => {
      const desc = s.description ? ` — ${s.description}` : '';
      return `- serverId="${s.id}" (${s.name}, ${s.transport}, perm=${normalizePermission(s.permission)})${desc}`;
    });
    return `\n\n[Enabled External MCP Servers]\nUse \`agent_list_external_mcp_tools\` to inspect schemas on demand, then \`agent_call_external_mcp_tool\` to invoke:\n${lines.join('\n')}`;
  }

  function buildRouterChannels() {
    return servers
      .filter((s) => s.enabled !== false && normalizePermission(s.permission) !== 'deny')
      .map((s) => ({
        id: `ext_mcp:${s.id}`,
        serverId: s.id,
        name: s.name,
        channel: 'mcp',
        transport: s.transport,
        hosts: Array.isArray(s.hosts) ? s.hosts : [],
        keywords: Array.isArray(s.keywords) ? s.keywords : [s.id.toLowerCase(), s.name.toLowerCase()],
        estimatedCost: 'free',
        authState: 'ready',
        fromExternalMcp: true,
      }));
  }

  async function probeRouterChannel(ch) {
    if (!ch || !ch.serverId) return { available: false };
    const rec = getServerRecord(ch.serverId);
    if (!rec || rec.enabled === false || normalizePermission(rec.permission) === 'deny') {
      return { available: false };
    }
    if (rec.transport === 'stdio' && !isLocalExecAllowed()) {
      return { available: false };
    }
    const cached = toolsCache.get(rec.id);
    if (cached && (Date.now() - cached.ts) < toolsCacheTtlMs) {
      return { available: true, authState: 'ready', estimatedCost: 'free' };
    }
    try {
      await fetchServerTools(rec, { timeoutMs: DEFAULT_PROBE_TIMEOUT_MS });
      return { available: true, authState: 'ready', estimatedCost: 'free' };
    } catch {
      return { available: false };
    }
  }

  load();

  return {
    listServers: () => servers.map(toPublicServerDto),
    getServer: (id) => toPublicServerDto(getServerRecord(id)),
    getServerPolicy: (id) => {
      const rec = getServerRecord(id);
      if (!rec) return null;
      return { id: rec.id, name: rec.name, transport: rec.transport, enabled: rec.enabled !== false, permission: normalizePermission(rec.permission) };
    },
    upsertServer,
    importServersJson,
    setServerEnabled,
    setServerPermission,
    deleteServer,
    testServer,
    listTools,
    callTool,
    getEnabledSummaryPrompt,
    buildRouterChannels,
    probeRouterChannel,
    closeServerConnection,
    closeAll,
    getActiveStdioCount: () => stdioPool.size,
  };
}

module.exports = {
  DEFAULT_CALL_TIMEOUT_MS,
  DEFAULT_PROBE_TIMEOUT_MS,
  slugifyServerId,
  isSensitiveFieldName,
  isMutatingExternalToolName,
  parseSingleServerSpec,
  parseMcpServersJson,
  parseSseJsonPayload,
  scrubSecretsFromString,
  createStdioMcpConnection,
  createExternalMcpManager,
};

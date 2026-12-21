// Panvo MCP — 认证、多 AI 令牌分级管理、版本元数据与临时 Eval 授权
const crypto = require('crypto');
const path = require('path');
const fs = require('fs');
const { execFileSync } = require('child_process');
const logger = require('./logger');
const { ALL_SCOPES } = require('./mcp-tools');

const AI_PARTITION = 'persist:cayo_ai_agent';
const LOCAL_HOST = '127.0.0.1';
const DEFAULT_PORT = 19527;
const CLIENT_COLORS = ['#06b6d4', '#8b5cf6', '#10b981', '#f59e0b', '#ec4899', '#3b82f6'];
const MCP_BUILD_REV = 'mcp.4';
const DEFAULT_BUILD_META_PATH = path.join(__dirname, 'build-meta.json');

let _cachedGitHash = null;

function readBuildMetaHash(metaPath = DEFAULT_BUILD_META_PATH) {
  try {
    if (!fs.existsSync(metaPath)) return '';
    const raw = fs.readFileSync(metaPath, 'utf8');
    const parsed = JSON.parse(raw);
    const h = String(parsed?.gitHash || '').trim();
    return /^[0-9a-f]{4,40}$/i.test(h) ? h : '';
  } catch (err) {
    logger.debug('mcp-auth', 'Failed to read build-meta.json', { error: String(err?.message || err) });
    return '';
  }
}

function getMcpGitHash(opts = {}) {
  const bypassCache = !!opts.bypassCache;
  if (!bypassCache && _cachedGitHash !== null) return _cachedGitHash;
  const metaHash = readBuildMetaHash(opts.metaPath || DEFAULT_BUILD_META_PATH);
  if (metaHash) {
    if (!bypassCache) _cachedGitHash = metaHash;
    return metaHash;
  }
  const candidates = opts.skipGit ? [] : [path.resolve(__dirname, '../..'), path.resolve(__dirname, '../../../../../..')];
  for (const cwd of candidates) {
    try {
      const h = execFileSync('git', ['rev-parse', '--short', 'HEAD'], {
        cwd,
        encoding: 'utf8',
        timeout: 1500,
        stdio: ['ignore', 'pipe', 'ignore'],
      }).trim();
      if (h) {
        if (!bypassCache) _cachedGitHash = h;
        return h;
      }
    } catch (err) {
      logger.debug('mcp-auth', 'git rev-parse unavailable in candidate dir', { cwd, error: String(err?.message || err) });
    }
  }
  const resolved = 'unknown';
  if (!bypassCache) _cachedGitHash = resolved;
  return resolved;
}

function resolveMcpServerVersion(appRef) {
  const baseVer = (appRef && typeof appRef.getVersion === 'function' ? appRef.getVersion() : '1.0.2') || '1.0.2';
  const gitHash = getMcpGitHash();
  return `${baseVer}+${MCP_BUILD_REV}${gitHash ? '.' + gitHash : ''}`;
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

function pickColorForSlug(slug) {
  let h = 0;
  const s = String(slug || '');
  for (let i = 0; i < s.length; i++) h = ((h << 5) - h + s.charCodeAt(i)) | 0;
  return CLIENT_COLORS[Math.abs(h) % CLIENT_COLORS.length];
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

function extractTokenFromReq(req) {
  const auth = String(req?.headers?.authorization || '');
  return auth.startsWith('Bearer ')
    ? auth.slice(7).trim()
    : String(req?.headers?.['x-panvo-token'] || req?.headers?.['x-cayo-token'] || '').trim();
}

function createMcpAuth({ getConfig, getStore, saveStore, getStatus }) {
  const mcpSessions = new Map();  // sessionId -> { clientCtx, createdAt }
  const tempEvalGrants = new Map(); // `${clientId}:${winId}` -> { mode, remaining, expiresAt }

  function getProfilesList() {
    const st = typeof getStore === 'function' ? getStore() : null;
    if (!st) return null;
    if (!Array.isArray(st.profiles)) st.profiles = [];
    return st.profiles;
  }
  function findLinkedProfile(clientId, profileId, fallbackPart) {
    const list = getProfilesList();
    if (!list) return null;
    return list.find(p => p && (
      (profileId && p.id === profileId) ||
      (clientId && p.ownerClientId === clientId) ||
      (fallbackPart && p.partition === fallbackPart)
    )) || null;
  }

  function defaultClientContext() {
    const cfg = getConfig();
    const prof = findLinkedProfile('default', 'ai_default', AI_PARTITION);
    return {
      clientId: 'default',
      profileId: prof?.id || 'ai_default',
      name: prof?.name || 'AI 默认容器',
      slug: 'default',
      partition: prof?.partition || AI_PARTITION,
      avatar: prof?.avatar || 'preset:ai',
      scopes: cfg.allowEval
        ? ['read', 'interact', 'network', 'downloads', 'eval']
        : ['read', 'interact', 'network', 'downloads'],
      isLegacy: true,
      color: prof?.color || CLIENT_COLORS[0],
    };
  }

  function findConfiguredClientCollision(cfg, rawHeader) {
    const hdr = String(rawHeader || '').trim();
    if (!hdr) return null;
    const hdrLower = hdr.toLowerCase();
    const hdrSlug = slugifyClient(hdr);
    for (const c of (cfg.clients || [])) {
      if (!c) continue;
      const cSlug = String(c.slug || slugifyClient(c.name)).toLowerCase();
      const cName = String(c.name || '').trim().toLowerCase();
      const cId = String(c.id || '').trim().toLowerCase();
      if (hdrSlug === cSlug || hdrLower === cName || hdrLower === cId) {
        return c;
      }
    }
    return null;
  }

  function bindMcpSession(baseClient, req) {
    const existingSid = String(req?.headers?.['mcp-session-id'] || '').trim();
    if (existingSid && mcpSessions.has(existingSid)) {
      const cached = mcpSessions.get(existingSid).clientCtx;
      if (cached.clientId === baseClient.clientId) {
        return { sessionId: existingSid, clientCtx: cached };
      }
    }
    const sid = existingSid || crypto.randomUUID();
    // 强隔离仅依赖独立客户端令牌；主令牌固定绑定单一默认身份，不再按可变请求头分身
    const bound = baseClient;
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
      // 禁止主令牌通过自报 X-Panvo-Client / X-MCP-Client 撞名或冒充已配置的独立客户端容器
      const claimedHdr = String(req?.headers?.['x-panvo-client'] || req?.headers?.['x-mcp-client'] || '').trim();
      if (claimedHdr) {
        const collision = findConfiguredClientCollision(cfg, claimedHdr);
        if (collision) {
          logger.warn('mcp-auth', 'Rejected master token request colliding with configured client identity', {
            claimedHeader: claimedHdr,
            matchedClientId: collision.id,
            matchedClientName: collision.name,
          });
          return null;
        }
      }
      base = defaultClientContext();
    } else {
      for (const c of (cfg.clients || [])) {
        if (!c || c.enabled === false || !c.token) continue;
        if (timingSafeMatch(token, c.token)) {
          const slug = c.slug || slugifyClient(c.name);
          const fallbackPart = c.partition || ('persist:ai_' + slug);
          const prof = findLinkedProfile(c.id, c.profileId, fallbackPart);
          base = {
            clientId: c.id,
            profileId: prof?.id || c.profileId || ('ai_' + slug),
            name: prof?.name || c.name || slug || 'AI',
            slug,
            partition: prof?.partition || fallbackPart,
            avatar: prof?.avatar || c.avatar || '',
            scopes: Array.isArray(c.scopes) && c.scopes.length ? c.scopes : ['read', 'interact'],
            isLegacy: false,
            color: prof?.color || c.color || CLIENT_COLORS[1],
          };
          break;
        }
      }
    }
    if (!base) return null;
    const sid = String(req?.headers?.['mcp-session-id'] || '').trim();
    if (sid && mcpSessions.has(sid)) {
      const sess = mcpSessions.get(sid).clientCtx;
      if (sess.clientId === base.clientId) return sess;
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

  // --- Temp Eval Grant Helpers (read-only check + post-success consume) ---
  function hasTempEvalGrant(clientId, winId) {
    const keys = [`${clientId}:${winId}`, `${clientId}:*`];
    const now = Date.now();
    for (const k of keys) {
      const g = tempEvalGrants.get(k);
      if (!g) continue;
      if (g.expiresAt && now > g.expiresAt) {
        tempEvalGrants.delete(k);
        continue;
      }
      if (g.mode === 'once' && g.remaining <= 0) {
        tempEvalGrants.delete(k);
        continue;
      }
      return true;
    }
    return false;
  }

  function consumeTempEvalGrant(clientId, winId) {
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

  function resolveOwnerColor(clientId, clientName) {
    if (!clientId || clientId === 'default') return CLIENT_COLORS[0];
    const cfg = getConfig();
    const found = (cfg.clients || []).find(c => c && c.id === clientId);
    if (found?.color) return found.color;
    return pickColorForSlug(clientName || clientId);
  }

  // --- Multi-AI Client Token CRUD (unified with Multi-Account Isolation Containers) ---
  function addClient({ name, scopes = ['read', 'interact', 'network', 'downloads'], profileId = '', avatar = '' } = {}) {
    const cfg = getConfig();
    const cleanName = String(name || 'AI Client').trim().slice(0, 32) || 'AI Client';
    let slug = slugifyClient(cleanName);
    let n = 1;
    while (cfg.clients.some(c => c.slug === slug)) slug = `${slugifyClient(cleanName)}_${n++}`;
    const validScopes = (Array.isArray(scopes) ? scopes : []).filter(s => ALL_SCOPES.includes(s));
    const color = CLIENT_COLORS[(cfg.clients.length + 1) % CLIENT_COLORS.length];
    const clientId = 'cli_' + crypto.randomBytes(6).toString('hex');
    const profiles = getProfilesList();
    let linkedProf = profileId && profiles ? profiles.find(p => p && p.id === profileId) : null;
    let resolvedProfId = linkedProf?.id || ('ai_' + slug);
    let resolvedPartition = linkedProf?.partition || ('persist:cayo_prof_' + resolvedProfId);
    if (!linkedProf && profiles) {
      let pid = resolvedProfId;
      let k = 1;
      while (profiles.some(p => p && p.id === pid)) pid = `ai_${slug}_${k++}`;
      resolvedProfId = pid;
      resolvedPartition = 'persist:cayo_prof_' + pid;
      profiles.push({ id: pid, name: cleanName, color, kind: 'ai', avatar: String(avatar || ''), partition: resolvedPartition, ownerClientId: clientId });
    }
    const entry = {
      id: clientId,
      name: cleanName,
      slug,
      profileId: resolvedProfId,
      partition: resolvedPartition,
      avatar: String(avatar || linkedProf?.avatar || ''),
      token: generateToken(`panvo_${slug}_`),
      scopes: validScopes.length ? validScopes : ['read', 'interact'],
      enabled: true,
      color,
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
    if (typeof patch.avatar === 'string') c.avatar = patch.avatar;
    if (typeof patch.color === 'string' && patch.color.trim()) c.color = patch.color.trim();
    if (Array.isArray(patch.scopes)) {
      const valid = patch.scopes.filter(s => ALL_SCOPES.includes(s));
      if (valid.length) c.scopes = valid;
    }
    if (patch.regenToken) c.token = generateToken(`panvo_${c.slug}_`);
    const prof = findLinkedProfile(c.id, c.profileId, c.partition);
    if (prof) {
      if (typeof patch.name === 'string' && patch.name.trim()) prof.name = c.name;
      if (typeof patch.avatar === 'string') prof.avatar = patch.avatar;
      if (typeof patch.color === 'string' && patch.color.trim()) prof.color = c.color;
    }
    saveStore();
    return { ok: true, client: c, status: getStatus() };
  }

  function deleteClient(clientId) {
    const cfg = getConfig();
    const target = cfg.clients.find(x => x.id === clientId);
    const before = cfg.clients.length;
    cfg.clients = cfg.clients.filter(x => x.id !== clientId);
    const profiles = getProfilesList();
    if (target && profiles) {
      const idx = profiles.findIndex(p => p && p.ownerClientId === clientId && p.id !== 'muse' && p.id !== 'ai_default');
      if (idx >= 0) profiles.splice(idx, 1);
    }
    saveStore();
    return { ok: cfg.clients.length < before, status: getStatus() };
  }

  function regenerateToken() {
    const cfg = getConfig();
    cfg.token = generateToken();
    saveStore();
    return getStatus();
  }

  return {
    defaultClientContext,
    bindMcpSession,
    authenticateRequest,
    checkAuth,
    hasScope,
    hasTempEvalGrant,
    consumeTempEvalGrant,
    grantTempEval,
    resolveOwnerColor,
    addClient,
    updateClient,
    deleteClient,
    regenerateToken,
  };
}

module.exports = {
  AI_PARTITION,
  LOCAL_HOST,
  DEFAULT_PORT,
  CLIENT_COLORS,
  readBuildMetaHash,
  getMcpGitHash,
  resolveMcpServerVersion,
  generateToken,
  slugifyClient,
  timingSafeMatch,
  pickColorForSlug,
  isLocalOrigin,
  isLocalHostHeader,
  extractTokenFromReq,
  createMcpAuth,
};

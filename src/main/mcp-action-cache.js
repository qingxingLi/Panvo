// Panvo — AI 动作定位经验缓存（L1 站点元素定位经验库，零外部依赖）
// 按 隔离分区(scope) + host + 路径前缀 + 动作类型 + query 自动记录稳定的 CSS 选择器与多锚点指纹，
// 下次命中时优先本地校验直达（<10ms），页面漂移失配时自动降级并淘汰旧条目。

const fs = require('fs');
const path = require('path');
const logger = require('./logger');

const DEFAULT_MAX_ENTRIES = 500;
const DEFAULT_TTL_MS = 14 * 24 * 60 * 60 * 1000;
const DEFAULT_MAX_CONSECUTIVE_MISSES = 2;
const PERSIST_DEBOUNCE_MS = 800;
const CACHE_SCHEMA_VERSION = 2;

function isDynamicSegment(seg) {
  if (!seg) return true;
  if (/^\d+$/.test(seg)) return true;
  if (/^(?:ep|av|ss|bv|uid|id)[-_]?\d+$/i.test(seg)) return true;
  if (/^[0-9a-f]{8,}$/i.test(seg)) return true;
  if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(seg)) return true;
  if (seg.length >= 20 && /^[A-Za-z0-9_-]+$/.test(seg)) return true;
  return false;
}

function normalizePathPrefix(pathname) {
  const parts = String(pathname || '/')
    .split('/')
    .map(s => s.trim())
    .filter(Boolean);
  const stable = [];
  for (const seg of parts) {
    if (isDynamicSegment(seg)) break;
    stable.push(seg.toLowerCase());
    if (stable.length >= 2) break;
  }
  return stable.length ? '/' + stable.join('/') : '/';
}

function normalizeQuery(query) {
  return String(query || '').replace(/\s+/g, ' ').trim().toLowerCase().slice(0, 80);
}

function normalizeScope(scope) {
  const s = String(scope || '').trim().toLowerCase().replace(/\|+/g, '_').slice(0, 80);
  return s || 'default';
}

function extractScopeFromKey(key) {
  const idx = String(key || '').indexOf('|');
  return idx > 0 ? String(key).slice(0, idx) : 'default';
}

function extractHostFromKey(key) {
  const parts = String(key || '').split('|');
  return parts.length >= 5 ? parts[1] : (parts[0] || '');
}

function parseUrlParts(urlStr) {
  try {
    const u = new URL(String(urlStr || ''));
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
    const host = String(u.host || '').toLowerCase();
    if (!host) return null;
    return { host, pathPrefix: normalizePathPrefix(u.pathname) };
  } catch {
    return null;
  }
}

function buildActionCacheKey(urlStr, action, query, { hostWide = false, scope = 'default' } = {}) {
  const parts = parseUrlParts(urlStr);
  const q = normalizeQuery(query);
  if (!parts || !q) return null;
  const normScope = normalizeScope(scope);
  const act = String(action || 'click').trim().toLowerCase();
  const prefix = hostWide ? '/' : parts.pathPrefix;
  return `${normScope}|${parts.host}|${prefix}|${act}|${q}`;
}

function createActionCache(opts = {}) {
  const filePath = opts.filePath || null;
  const maxEntries = Math.max(20, Number(opts.maxEntries) || DEFAULT_MAX_ENTRIES);
  const ttlMs = Math.max(60 * 1000, Number(opts.ttlMs) || DEFAULT_TTL_MS);
  const maxConsecutiveMisses = Math.max(1, Number(opts.maxConsecutiveMisses) || DEFAULT_MAX_CONSECUTIVE_MISSES);

  const entries = new Map();
  let persistTimer = null;
  let dirty = false;
  const stats = { lookups: 0, hits: 0, misses: 0, evictions: 0, learns: 0 };
  const scopeStats = new Map();

  function getScopeCounter(scope) {
    const norm = normalizeScope(scope);
    let c = scopeStats.get(norm);
    if (!c) {
      c = { lookups: 0, hits: 0, misses: 0, evictions: 0, learns: 0 };
      scopeStats.set(norm, c);
    }
    return c;
  }

  function pruneExpired(now = Date.now()) {
    let removed = 0;
    for (const [k, v] of entries.entries()) {
      if (!v || typeof v !== 'object' || !v.selector || (now - (Number(v.lastOkAt) || 0)) > ttlMs) {
        entries.delete(k);
        removed++;
      }
    }
    if (removed > 0) dirty = true;
    return removed;
  }

  function enforceLimit() {
    if (entries.size <= maxEntries) return;
    const sorted = [...entries.entries()].sort((a, b) => (Number(a[1]?.lastOkAt) || 0) - (Number(b[1]?.lastOkAt) || 0));
    const excess = entries.size - maxEntries;
    for (let i = 0; i < excess; i++) {
      const evictedKey = sorted[i][0];
      entries.delete(evictedKey);
      stats.evictions++;
      getScopeCounter(extractScopeFromKey(evictedKey)).evictions++;
    }
    dirty = true;
  }

  function loadFromDisk() {
    if (!filePath) return;
    try {
      if (!fs.existsSync(filePath)) return;
      const raw = fs.readFileSync(filePath, 'utf8');
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== 'object' || Number(parsed.version) !== CACHE_SCHEMA_VERSION) return;
      const mapObj = parsed.entries && typeof parsed.entries === 'object' ? parsed.entries : {};
      const now = Date.now();
      for (const [k, v] of Object.entries(mapObj)) {
        if (String(k).split('|').length < 5) continue;
        if (!v || typeof v !== 'object' || typeof v.selector !== 'string' || !v.selector.trim()) continue;
        if ((now - (Number(v.lastOkAt) || 0)) > ttlMs) continue;
        entries.set(k, v);
      }
      enforceLimit();
    } catch (err) {
      logger.debug('mcp', 'Action cache load skipped', { error: String(err?.message || err) });
    }
  }

  function flushSync() {
    if (persistTimer) {
      clearTimeout(persistTimer);
      persistTimer = null;
    }
    if (!filePath || !dirty) return false;
    try {
      fs.mkdirSync(path.dirname(filePath), { recursive: true });
      const payload = {
        version: CACHE_SCHEMA_VERSION,
        updatedAt: Date.now(),
        entries: Object.fromEntries(entries.entries()),
      };
      const tmp = filePath + '.tmp';
      fs.writeFileSync(tmp, JSON.stringify(payload, null, 2), { encoding: 'utf8', mode: 0o600 });
      try { fs.chmodSync(tmp, 0o600); } catch {}
      fs.renameSync(tmp, filePath);
      dirty = false;
      return true;
    } catch (err) {
      logger.debug('mcp', 'Action cache persist failed', { error: String(err?.message || err) });
      return false;
    }
  }

  function schedulePersist() {
    dirty = true;
    if (!filePath || persistTimer) return;
    persistTimer = setTimeout(() => {
      persistTimer = null;
      flushSync();
    }, PERSIST_DEBOUNCE_MS);
    if (persistTimer.unref) persistTimer.unref();
  }

  function get(urlStr, action, query, getOpts = {}) {
    const scope = typeof getOpts === 'string' ? getOpts : getOpts?.scope;
    const exactKey = buildActionCacheKey(urlStr, action, query, { hostWide: false, scope });
    if (!exactKey) return null;
    const now = Date.now();
    const candidates = [exactKey];
    const hostKey = buildActionCacheKey(urlStr, action, query, { hostWide: true, scope });
    if (hostKey && hostKey !== exactKey) candidates.push(hostKey);

    for (const key of candidates) {
      const entry = entries.get(key);
      if (!entry) continue;
      if ((now - (Number(entry.lastOkAt) || 0)) > ttlMs) {
        entries.delete(key);
        schedulePersist();
        continue;
      }
      return { key, entry };
    }
    return null;
  }

  function recordHit(key) {
    const sc = getScopeCounter(extractScopeFromKey(key));
    stats.lookups++;
    stats.hits++;
    sc.lookups++;
    sc.hits++;
    const entry = entries.get(key);
    if (!entry) return;
    entry.hitCount = (Number(entry.hitCount) || 0) + 1;
    entry.consecutiveMisses = 0;
    entry.lastOkAt = Date.now();
    schedulePersist();
  }

  function recordMiss(key) {
    const sc = getScopeCounter(extractScopeFromKey(key));
    stats.lookups++;
    stats.misses++;
    sc.lookups++;
    sc.misses++;
    const entry = entries.get(key);
    if (!entry) return { evicted: false };
    entry.missCount = (Number(entry.missCount) || 0) + 1;
    entry.consecutiveMisses = (Number(entry.consecutiveMisses) || 0) + 1;
    entry.lastMissAt = Date.now();
    if (entry.consecutiveMisses >= maxConsecutiveMisses) {
      entries.delete(key);
      stats.evictions++;
      sc.evictions++;
      schedulePersist();
      return { evicted: true };
    }
    schedulePersist();
    return { evicted: false };
  }

  function recordSuccess(urlStr, action, query, data = {}) {
    const normScope = normalizeScope(data.scope);
    const key = buildActionCacheKey(urlStr, action, query, { hostWide: false, scope: normScope });
    const selector = String(data.selector || '').trim();
    if (!key || !selector || selector.length > 240) return null;
    const now = Date.now();
    const prev = entries.get(key);
    const next = {
      selector,
      role: String(data.role || prev?.role || '').slice(0, 40),
      tag: String(data.tag || prev?.tag || '').slice(0, 40),
      name: String(data.name || prev?.name || '').slice(0, 100),
      placeholder: String(data.placeholder || prev?.placeholder || '').slice(0, 80),
      hitCount: prev && prev.selector === selector ? (Number(prev.hitCount) || 0) + 1 : 1,
      missCount: prev && prev.selector === selector ? (Number(prev.missCount) || 0) : 0,
      consecutiveMisses: 0,
      lastOkAt: now,
      updatedAt: now,
    };
    entries.set(key, next);
    stats.learns++;
    getScopeCounter(normScope).learns++;
    enforceLimit();
    schedulePersist();
    return { key, entry: next };
  }

  function clear(filter = null) {
    if (!filter) {
      const count = entries.size;
      entries.clear();
      scopeStats.clear();
      if (count > 0) schedulePersist();
      return { cleared: count };
    }
    const targetScope = typeof filter === 'object' && filter.scope ? normalizeScope(filter.scope) : null;
    const targetHost = typeof filter === 'string'
      ? String(filter).trim().toLowerCase()
      : (typeof filter === 'object' && filter.host ? String(filter.host).trim().toLowerCase() : null);

    let cleared = 0;
    for (const k of entries.keys()) {
      if (targetScope && extractScopeFromKey(k) !== targetScope) continue;
      if (targetHost && extractHostFromKey(k) !== targetHost) continue;
      entries.delete(k);
      cleared++;
    }
    if (targetScope && !targetHost) {
      scopeStats.delete(targetScope);
    }
    if (cleared > 0) schedulePersist();
    return { cleared };
  }

  function getStats(scope = null) {
    pruneExpired();
    if (scope !== null && scope !== undefined && scope !== '') {
      const normScope = normalizeScope(scope);
      let scopedEntries = 0;
      for (const k of entries.keys()) {
        if (extractScopeFromKey(k) === normScope) scopedEntries++;
      }
      const sc = scopeStats.get(normScope) || { lookups: 0, hits: 0, misses: 0, evictions: 0, learns: 0 };
      const hitRate = sc.lookups > 0 ? Math.round((sc.hits / sc.lookups) * 1000) / 1000 : 0;
      return {
        scope: normScope,
        entries: scopedEntries,
        lookups: sc.lookups,
        hits: sc.hits,
        misses: sc.misses,
        evictions: sc.evictions,
        learns: sc.learns,
        hitRate,
      };
    }
    const hitRate = stats.lookups > 0 ? Math.round((stats.hits / stats.lookups) * 1000) / 1000 : 0;
    return {
      entries: entries.size,
      lookups: stats.lookups,
      hits: stats.hits,
      misses: stats.misses,
      evictions: stats.evictions,
      learns: stats.learns,
      hitRate,
    };
  }

  loadFromDisk();

  return {
    get,
    recordHit,
    recordMiss,
    recordSuccess,
    clear,
    getStats,
    flushSync,
    size: () => entries.size,
  };
}

module.exports = {
  normalizePathPrefix,
  normalizeScope,
  buildActionCacheKey,
  createActionCache,
};

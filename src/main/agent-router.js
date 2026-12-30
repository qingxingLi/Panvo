'use strict';

// Panvo AI PDCA Plan Pre-Router
// 3-tier funnel (<= 2000ms total budget):
//   L1: Local verified Playbook / domain cache (< 20ms)
//   L2: External native channel registry (MCP / CLI / Skills, <= 1500ms hard timeout)
//   L3: Built-in Panvo Web automation fallback

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const PLAN_BUDGET_MS = 2000;
const L2_PROBE_TIMEOUT_MS = 1500;
const L2_PROBE_CACHE_TTL_MS = 60000;
const MAX_LATENCY_SAMPLES = 50;
const MAX_DOMAIN_STAT_ENTRIES = 120;

const DEFAULT_EXTERNAL_CHANNELS = [
  {
    id: 'cli:gh',
    name: 'GitHub CLI (gh)',
    channel: 'cli',
    binary: 'gh',
    hosts: ['github.com'],
    keywords: ['gh pr', 'gh issue', 'github cli'],
    estimatedCost: 'free',
    authState: 'ready',
  },
  {
    id: 'cli:gcloud',
    name: 'Google Cloud CLI (gcloud)',
    channel: 'cli',
    binary: 'gcloud',
    hosts: ['console.cloud.google.com'],
    keywords: ['gcloud'],
    estimatedCost: 'free',
    authState: 'ready',
  },
  {
    id: 'cli:aws',
    name: 'AWS CLI (aws)',
    channel: 'cli',
    binary: 'aws',
    hosts: ['console.aws.amazon.com'],
    keywords: ['aws cli', 'aws s3'],
    estimatedCost: 'free',
    authState: 'ready',
  },
  {
    id: 'cli:kubectl',
    name: 'Kubernetes CLI (kubectl)',
    channel: 'cli',
    binary: 'kubectl',
    hosts: [],
    keywords: ['kubectl', 'kubernetes'],
    estimatedCost: 'free',
    authState: 'ready',
  },
];

function buildExternalChannelsFromSkills(skills = []) {
  const out = [];
  for (const sk of (Array.isArray(skills) ? skills : [])) {
    if (!sk || sk.enabled === false || !sk.id) continue;
    const text = `${sk.name || ''} ${sk.description || ''} ${String(sk.content || '').slice(0, 1200)}`;
    const hosts = [...new Set(extractUrlsFromPrompt(text).map(extractHost).filter(Boolean))];
    const hasCliHint = /\b(?:cli|command[- ]line|mcp)\b/i.test(text);
    if (!hosts.length && !hasCliHint) continue;
    const isMcp = /\bmcp\b/i.test(text);
    const isPaid = /\b(?:paid|billing|api[_ -]?key|quota|credit)\b/i.test(text);
    const keywords = [String(sk.name || '').trim().toLowerCase()].filter((k) => k.length >= 3);
    out.push({
      id: `skill:${sk.id}`,
      name: String(sk.name || sk.id),
      channel: isMcp ? 'mcp' : 'cli',
      hosts,
      keywords,
      estimatedCost: isPaid ? 'quota' : 'free',
      authState: 'ready',
      fromSkill: true,
    });
  }
  return out;
}

const HIGH_RISK_RE = /(?:pay|payment|checkout|purchase|buy\s+now|place\s+order|delete|remove\s+all|drop\s+table|transfer\s+money|wire|submit\s+order|付款|支付|下单|结账|购买|删除|清空|注销|转账|提交订单)/i;
const LOW_COMPLEXITY_RE = /(?:read|extract|list|summarize|summary|check|inspect|get\s+title|open|search|look\s+up|find|查看|读取|提取|总结|汇总|打开|搜索|查一下|看看)/i;
const MULTI_STEP_RE = /(?:fill|form|login|sign\s+in|upload|download|iframe|table|spreadsheet|batch|book|schedule|order|填写|表单|登录|上传|下载|批量|表格|预订|预约)/i;

function extractHost(rawUrl) {
  try {
    return new URL(String(rawUrl || '')).hostname.toLowerCase().replace(/^www\./, '');
  } catch {
    return '';
  }
}

function extractUrlsFromPrompt(text = '') {
  const s = String(text || '');
  const matches = s.match(/https?:\/\/[^\s<>"'`)\]]+/gi) || [];
  return matches.map((u) => u.replace(/[.,;!?]+$/, ''));
}

function scoreTaskComplexity({ userPrompt = '', l1Match = null, l2Match = null } = {}) {
  const prompt = String(userPrompt || '').trim();
  const paidExternal = l2Match && (l2Match.estimatedCost === 'paid' || l2Match.authState === 'paid_required');
  if (HIGH_RISK_RE.test(prompt) || paidExternal) {
    return { complexity: 'high', silent: false };
  }
  if (l1Match && !l1Match.degraded) {
    return { complexity: 'low', silent: true };
  }
  if (MULTI_STEP_RE.test(prompt)) {
    return { complexity: 'medium', silent: false };
  }
  if (LOW_COMPLEXITY_RE.test(prompt) || prompt.length <= 60) {
    return { complexity: 'low', silent: true };
  }
  return { complexity: 'medium', silent: false };
}

function withHardTimeout(promise, ms) {
  let timer = null;
  const timeoutP = new Promise((resolve) => {
    timer = setTimeout(() => resolve({ __timedOut: true }), Math.max(10, Number(ms) || L2_PROBE_TIMEOUT_MS));
    if (timer.unref) timer.unref();
  });
  return Promise.race([
    Promise.resolve(promise).catch((err) => ({ __error: String(err?.message || err) })),
    timeoutP,
  ]).finally(() => {
    if (timer) clearTimeout(timer);
  });
}

function percentile(sortedArr, p) {
  if (!sortedArr.length) return 0;
  const idx = Math.min(sortedArr.length - 1, Math.max(0, Math.floor(sortedArr.length * p)));
  return sortedArr[idx];
}

function createAgentRouter({
  playbookManager = null,
  getExternalChannels = null,
  probeExternalChannel = null,
  statsFilePath = null,
  probeCacheTtlMs = L2_PROBE_CACHE_TTL_MS,
} = {}) {
  const domainStats = new Map();
  const probeCache = new Map();

  function loadStats() {
    if (!statsFilePath) return;
    try {
      if (!fs.existsSync(statsFilePath)) return;
      const raw = JSON.parse(fs.readFileSync(statsFilePath, 'utf8'));
      if (raw && raw.version === 1 && Array.isArray(raw.entries)) {
        for (const item of raw.entries.slice(0, MAX_DOMAIN_STAT_ENTRIES)) {
          if (!item || !item.domain || !item.channel) continue;
          const key = `${String(item.domain).toLowerCase()}|${String(item.channel)}`;
          domainStats.set(key, {
            domain: String(item.domain).toLowerCase(),
            channel: String(item.channel),
            runs: Math.max(0, Number(item.runs) || 0),
            verified: Math.max(0, Number(item.verified) || 0),
            warnings: Math.max(0, Number(item.warnings) || 0),
            failed: Math.max(0, Number(item.failed) || 0),
            takeovers: Math.max(0, Number(item.takeovers) || 0),
            totalSteps: Math.max(0, Number(item.totalSteps) || 0),
            latencies: Array.isArray(item.latencies)
              ? item.latencies.map((v) => Math.max(0, Number(v) || 0)).slice(-MAX_LATENCY_SAMPLES)
              : [],
          });
        }
      }
    } catch {
      /* ignore corrupt stats file */
    }
  }

  function persistStats() {
    if (!statsFilePath) return false;
    try {
      fs.mkdirSync(path.dirname(statsFilePath), { recursive: true });
      const entries = [...domainStats.values()].slice(-MAX_DOMAIN_STAT_ENTRIES);
      const tmp = `${statsFilePath}.${process.pid}.tmp`;
      const data = JSON.stringify({ version: 1, updatedAt: Date.now(), entries }, null, 2);
      fs.writeFileSync(tmp, data, { encoding: 'utf8', mode: 0o600 });
      fs.renameSync(tmp, statsFilePath);
      if (process.platform !== 'win32') {
        try { fs.chmodSync(statsFilePath, 0o600); } catch {}
      }
      return true;
    } catch {
      return false;
    }
  }

  loadStats();

  function makeRouteId() {
    const d = new Date();
    const ymd = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;
    return `rt_${ymd}_${crypto.randomBytes(3).toString('hex')}`;
  }

  function resolveTargetUrl(userPrompt = '', activeUrl = '', activeWindows = []) {
    const promptUrls = extractUrlsFromPrompt(userPrompt);
    if (promptUrls.length) return promptUrls[0];
    if (activeUrl && /^https?:/i.test(activeUrl)) return activeUrl;
    if (Array.isArray(activeWindows)) {
      const hit = activeWindows.find((w) => w && typeof w.url === 'string' && /^https?:/i.test(w.url));
      if (hit) return hit.url;
    }
    return '';
  }

  function matchExternalChannel(channels = [], targetHost = '', userPrompt = '') {
    const q = String(userPrompt || '').toLowerCase();
    let best = null;
    let bestScore = 0;
    for (const ch of channels) {
      if (!ch || !ch.id) continue;
      let score = 0;
      const hosts = Array.isArray(ch.hosts) ? ch.hosts : [];
      if (targetHost && hosts.some((h) => targetHost === String(h).toLowerCase() || targetHost.endsWith('.' + String(h).toLowerCase()))) {
        score += 6;
      }
      const keywords = Array.isArray(ch.keywords) ? ch.keywords : [];
      if (q && keywords.some((kw) => kw && q.includes(String(kw).toLowerCase()))) {
        score += 4;
      }
      if (score > bestScore) {
        bestScore = score;
        best = ch;
      }
    }
    return bestScore > 0 ? best : null;
  }

  async function planRoute({
    userPrompt = '',
    activeUrl = '',
    activeWindows = [],
    budgetMs = PLAN_BUDGET_MS,
  } = {}) {
    const t0 = Date.now();
    const routeId = makeRouteId();
    const targetUrl = resolveTargetUrl(userPrompt, activeUrl, activeWindows);
    const domain = extractHost(targetUrl);

    // L1: Local verified Playbook (< 20ms, zero network)
    if (playbookManager && typeof playbookManager.findL1Candidate === 'function') {
      const l1 = playbookManager.findL1Candidate(targetUrl, userPrompt);
      if (l1) {
        const { complexity, silent } = scoreTaskComplexity({ userPrompt, l1Match: l1 });
        return {
          routeId,
          channel: 'playbook',
          targetRef: l1.id,
          targetName: l1.name,
          domain: domain || l1.host || '',
          complexity,
          authState: 'ready',
          estimatedCost: 'free',
          silent,
          planLatencyMs: Math.max(0, Date.now() - t0),
          fallbackChannel: 'web_builtin',
        };
      }
    }

    // L2: External native channel registry (MCP / CLI) with hard <= 1500ms timeout
    const channels = typeof getExternalChannels === 'function' ? (getExternalChannels() || []) : [];
    const l2Candidate = Array.isArray(channels) && channels.length
      ? matchExternalChannel(channels, domain, userPrompt)
      : null;

    if (l2Candidate) {
      const elapsed = Date.now() - t0;
      const remaining = Math.max(0, Math.min(L2_PROBE_TIMEOUT_MS, Number(budgetMs) - elapsed));
      let authState = String(l2Candidate.authState || 'ready');
      let estimatedCost = String(l2Candidate.estimatedCost || 'free');
      let probeFailedOrUnavailable = false;

      const probeFn = typeof l2Candidate.probe === 'function'
        ? () => l2Candidate.probe({ targetUrl, userPrompt })
        : (typeof probeExternalChannel === 'function' ? () => probeExternalChannel(l2Candidate, { targetUrl, userPrompt }) : null);

      const cacheKey = `${l2Candidate.id}|${domain}`;
      const cached = probeCache.get(cacheKey);
      if (cached && (Date.now() - cached.ts) < probeCacheTtlMs) {
        if (cached.available === false) {
          probeFailedOrUnavailable = true;
        } else {
          if (cached.authState) authState = cached.authState;
          if (cached.estimatedCost) estimatedCost = cached.estimatedCost;
        }
      } else if (probeFn && remaining > 20) {
        const pRes = await withHardTimeout(probeFn(), remaining);
        if (pRes && pRes.__timedOut) {
          probeFailedOrUnavailable = true;
        } else if (pRes && !pRes.__error) {
          if (pRes.available === false) {
            probeFailedOrUnavailable = true;
            probeCache.set(cacheKey, { ts: Date.now(), available: false });
          } else {
            if (pRes.authState) authState = String(pRes.authState);
            if (pRes.estimatedCost) estimatedCost = String(pRes.estimatedCost);
            probeCache.set(cacheKey, { ts: Date.now(), available: true, authState, estimatedCost });
          }
        } else {
          probeFailedOrUnavailable = true;
        }
      }

      if (!probeFailedOrUnavailable && (Date.now() - t0) <= Number(budgetMs)) {
        const merged = { ...l2Candidate, authState, estimatedCost };
        const { complexity, silent } = scoreTaskComplexity({ userPrompt, l2Match: merged });
        return {
          routeId,
          channel: l2Candidate.channel === 'cli' ? 'cli' : 'mcp',
          targetRef: String(l2Candidate.id),
          targetName: String(l2Candidate.name || l2Candidate.id),
          domain,
          complexity,
          authState,
          estimatedCost,
          silent: authState === 'ready' && estimatedCost === 'free' ? silent : false,
          planLatencyMs: Math.max(0, Date.now() - t0),
          fallbackChannel: 'web_builtin',
        };
      }
    }

    // L3: Built-in Panvo Web automation fallback
    const { complexity, silent } = scoreTaskComplexity({ userPrompt });
    return {
      routeId,
      channel: 'web_builtin',
      targetRef: '',
      targetName: '',
      domain,
      complexity,
      authState: 'ready',
      estimatedCost: 'free',
      silent,
      planLatencyMs: Math.max(0, Date.now() - t0),
      fallbackChannel: 'web_builtin',
    };
  }

  function recordOutcome({
    domain = '',
    channel = 'web_builtin',
    ok = true,
    checkOutcome = 'verified',
    durationMs = 0,
    steps = 0,
    takeover = false,
  } = {}) {
    const key = `${String(domain || '*').toLowerCase()}|${String(channel || 'web_builtin')}`;
    let cur = domainStats.get(key);
    if (!cur) {
      cur = {
        domain: String(domain || '*').toLowerCase(),
        channel: String(channel || 'web_builtin'),
        runs: 0,
        verified: 0,
        warnings: 0,
        failed: 0,
        takeovers: 0,
        totalSteps: 0,
        latencies: [],
      };
      domainStats.set(key, cur);
    }
    cur.runs += 1;
    if (checkOutcome === 'verified' && ok) cur.verified += 1;
    else if (checkOutcome === 'warning') cur.warnings += 1;
    else cur.failed += 1;
    if (takeover) cur.takeovers += 1;
    cur.totalSteps += Math.max(0, Number(steps) || 0);
    cur.latencies.push(Math.max(0, Number(durationMs) || 0));
    if (cur.latencies.length > MAX_LATENCY_SAMPLES) cur.latencies.shift();
    if (domainStats.size > MAX_DOMAIN_STAT_ENTRIES) {
      const oldestKey = domainStats.keys().next().value;
      if (oldestKey) domainStats.delete(oldestKey);
    }
    persistStats();
  }

  function getDomainStats(domain = '') {
    const filter = String(domain || '').toLowerCase();
    const out = [];
    for (const cur of domainStats.values()) {
      if (filter && cur.domain !== filter) continue;
      const sorted = cur.latencies.slice().sort((a, b) => a - b);
      out.push({
        domain: cur.domain,
        channel: cur.channel,
        runs: cur.runs,
        successRate: cur.runs ? Number((cur.verified / cur.runs).toFixed(3)) : 0,
        avgSteps: cur.runs ? Number((cur.totalSteps / cur.runs).toFixed(1)) : 0,
        p50Ms: percentile(sorted, 0.5),
        p95Ms: percentile(sorted, 0.95),
        takeoverRate: cur.runs ? Number((cur.takeovers / cur.runs).toFixed(3)) : 0,
      });
    }
    return out;
  }

  return {
    planRoute,
    recordOutcome,
    getDomainStats,
  };
}

module.exports = {
  PLAN_BUDGET_MS,
  L2_PROBE_TIMEOUT_MS,
  DEFAULT_EXTERNAL_CHANNELS,
  buildExternalChannelsFromSkills,
  extractUrlsFromPrompt,
  scoreTaskComplexity,
  createAgentRouter,
};

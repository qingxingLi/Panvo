'use strict';

function normalizeInputWith(text, searchId = 'bing', customEngines = [], builtinMap = {}) {
  const t = String(text || '').trim();
  if (!t) return 'about:blank';
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(t) || t.startsWith('about:')) return t;
  if (/^(localhost|127\.0\.0\.1|\d+\.\d+\.\d+\.\d+)(:\d+)?/.test(t)) return 'http://' + t;
  if (/^[\w-]+(\.[\w-]+)+(:\d+)?(\/\S*)?$/.test(t) && !t.includes(' ')) return 'https://' + t;
  const custom = (Array.isArray(customEngines) ? customEngines : []).find(e => e && e.id === searchId);
  const tpl = custom?.url || builtinMap[searchId] || builtinMap.bing || '';
  if (!tpl) return t;
  return tpl.includes('{q}') ? tpl.replace(/\{q\}/g, encodeURIComponent(t)) : (tpl + encodeURIComponent(t));
}

function validateAiUrl(raw, normalizeFn = normalizeInputWith) {
  const normalized = normalizeFn(String(raw || '').trim());
  if (normalized === 'about:blank') return normalized;
  let u;
  try { u = new URL(normalized); } catch {
    throw new Error(`Invalid URL: ${raw}`);
  }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') {
    throw new Error(`Blocked URL protocol "${u.protocol}": only http:, https:, or about:blank are allowed.`);
  }
  return u.href;
}

function sanitizePopHtml(raw) {
  let s = String(raw || '');
  // Decode numeric/hex and common named entities before filtering dangerous tags/schemes
  s = s.replace(/&#(?:x([0-9a-f]+)|([0-9]+));?/gi, (_m, hex, dec) => {
    const code = hex ? parseInt(hex, 16) : parseInt(dec, 10);
    if (!Number.isFinite(code) || code <= 0 || code > 0x10ffff) return '';
    try { return String.fromCodePoint(code); } catch { return ''; }
  });
  s = s.replace(/&(colon|tab|newline);/gi, (_m, name) => {
    const k = name.toLowerCase();
    return k === 'colon' ? ':' : (k === 'tab' ? '\t' : '\n');
  });
  return s
    .replace(/<(script|iframe|object|embed|math|base|meta|link)\b[\s\S]*?(?:<\/\1>|\/?>)/gi, '')
    .replace(/<\/?(script|iframe|object|embed|math|base|meta|link)\b[^>]*>/gi, '')
    .replace(/\s(?:on[a-z]+|srcdoc|formaction)\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '')
    .replace(/\s(?:href|src|action|xlink:href)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/gi, (m, v1, v2, v3) => {
      const val = (v1 ?? v2 ?? v3 ?? '').replace(/[\u0000-\u0020]+/g, '').toLowerCase();
      if (/^(?:javascript|vbscript):|^data:text\/html/i.test(val)) return '';
      return m;
    })
    .replace(/(?:javascript|vbscript|data\s*:\s*text\/html)\s*:/gi, '');
}

module.exports = {
  normalizeInputWith,
  validateAiUrl,
  sanitizePopHtml,
};

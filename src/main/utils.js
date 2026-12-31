'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { pathToFileURL } = require('url');

function localPathToFileUrl(raw) {
  let s = String(raw || '').trim();
  if (!s) return '';
  if ((s.startsWith('"') && s.endsWith('"')) || (s.startsWith("'") && s.endsWith("'"))) {
    s = s.slice(1, -1).trim();
  }
  if (!s) return '';
  if (/^file:\/(?!\/)/i.test(s)) {
    const rest = s.slice(5);
    return pathToFileURL(path.resolve(rest)).href;
  }
  const isWinAbs = /^[a-zA-Z]:[\\/]/.test(s);
  const isUnixAbs = s.startsWith('/') && !s.startsWith('//');
  const isHomePath = s === '~' || s.startsWith('~/') || s.startsWith('~\\');
  if (!isWinAbs && !isUnixAbs && !isHomePath) return '';
  const expanded = isHomePath ? path.join(os.homedir(), s.slice(2)) : s;
  const looksLikeWebFile = /\.(?:html?|xhtml|mhtml|svg|pdf|txt|md|json|xml|png|jpe?g|webp|gif)(?:[#?].*)?$/i.test(expanded);
  const pathOnly = expanded.replace(/[#?].*$/, '');
  const suffix = expanded.slice(pathOnly.length);
  if (isWinAbs && process.platform !== 'win32') {
    const normalized = pathOnly.replace(/\\/g, '/');
    return `file:///${encodeURI(normalized).replace(/#/g, '%23')}${suffix}`;
  }
  if (looksLikeWebFile || fs.existsSync(pathOnly)) {
    return pathToFileURL(path.resolve(pathOnly)).href + suffix;
  }
  return '';
}

function normalizeInputWith(text, searchId = 'bing', customEngines = [], builtinMap = {}) {
  const t = String(text || '').trim();
  if (!t) return 'about:blank';
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(t) || t.startsWith('about:')) return t;
  const localUrl = localPathToFileUrl(t);
  if (localUrl) return localUrl;
  if (/^(localhost|127\.0\.0\.1|\d+\.\d+\.\d+\.\d+)(:\d+)?/.test(t)) return 'http://' + t;
  if (/^[\w-]+(\.[\w-]+)+(:\d+)?(\/\S*)?$/.test(t) && !t.includes(' ')) return 'https://' + t;
  const custom = (Array.isArray(customEngines) ? customEngines : []).find(e => e && e.id === searchId);
  const tpl = custom?.url || builtinMap[searchId] || builtinMap.bing || '';
  if (!tpl) return t;
  return tpl.includes('{q}') ? tpl.replace(/\{q\}/g, encodeURIComponent(t)) : (tpl + encodeURIComponent(t));
}

function validateAiUrl(raw, normalizeFn = normalizeInputWith) {
  const trimmed = String(raw || '').trim();
  if (!trimmed || trimmed === 'about:blank') return 'about:blank';
  // Block any explicit non-http(s) scheme (e.g. data:, javascript:, file:, blob:, chrome:) BEFORE normalizeFn can turn it into a search query
  const schemeMatch = trimmed.match(/^([a-zA-Z][a-zA-Z0-9+.-]*):/);
  if (schemeMatch) {
    const proto = schemeMatch[1].toLowerCase() + ':';
    // Allow host:port (like localhost:3000) where the part after ':' starts with digits
    const isHostPort = /^[a-zA-Z0-9.-]+:\d+(?:\/|$)/.test(trimmed);
    if (!isHostPort && proto !== 'http:' && proto !== 'https:') {
      throw new Error(`Blocked URL protocol "${proto}": only http:, https:, or about:blank are allowed.`);
    }
  }
  const normalized = normalizeFn(trimmed);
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
  localPathToFileUrl,
  normalizeInputWith,
  validateAiUrl,
  sanitizePopHtml,
};

'use strict';

function decodeHtmlEntities(s) {
  return String(s || '')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(parseInt(n, 10)))
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCharCode(parseInt(h, 16)));
}

function escapeHtmlAttr(s) {
  return String(s || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function parseNetscapeBookmarksHtml(html) {
  const ROOT_IGNORE = new Set([
    '书签栏', '收藏夹栏', '书签菜单', '其他书签', '移动设备书签', '书签', '收藏夹',
    'bookmarks bar', 'bookmarks toolbar', 'bookmarks menu', 'other bookmarks', 'mobile bookmarks', 'bookmarks', 'favorites bar', 'favorites',
  ]);
  const items = [];
  const folderStack = [];
  const foldersSeen = [];
  const folderSet = new Set();
  let pendingFolder = null;
  const tokenRe = /<(\/?)(dl|h3|a)\b([^>]*)>([\s\S]*?)(?=<\/?(?:dl|h3|a|dt|p)\b|$)/gi;
  let m;
  while ((m = tokenRe.exec(String(html || ''))) !== null) {
    const isClose = m[1] === '/';
    const tag = m[2].toLowerCase();
    const attrs = m[3] || '';
    const inner = m[4] || '';
    if (tag === 'h3' && !isClose) {
      const name = decodeHtmlEntities(inner.replace(/<[^>]+>/g, '')).trim();
      pendingFolder = name || null;
    } else if (tag === 'dl' && !isClose) {
      folderStack.push(pendingFolder);
      pendingFolder = null;
    } else if (tag === 'dl' && isClose) {
      if (folderStack.length) folderStack.pop();
      pendingFolder = null;
    } else if (tag === 'a' && !isClose) {
      const hrefM = attrs.match(/\bhref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i);
      const rawUrl = decodeHtmlEntities((hrefM && (hrefM[1] || hrefM[2] || hrefM[3])) || '').trim();
      if (!/^https?:\/\//i.test(rawUrl)) continue;
      const title = decodeHtmlEntities(inner.replace(/<[^>]+>/g, '')).trim() || rawUrl;
      let folder = '';
      for (let i = folderStack.length - 1; i >= 0; i--) {
        const f = folderStack[i];
        if (f && !ROOT_IGNORE.has(f.toLowerCase())) { folder = f; break; }
      }
      if (folder && !folderSet.has(folder)) {
        folderSet.add(folder);
        foldersSeen.push(folder);
      }
      items.push({ title, url: rawUrl, folder });
    }
  }
  return { items, folders: foldersSeen };
}

function buildProxyPacScriptWith(proxyStr, sitePrefs = {}, smartOn = true, cnDirectDomains = []) {
  const directMap = {}, proxyMap = {}, cnMap = {};
  for (const [k, p] of Object.entries(sitePrefs || {})) {
    if (!p || !p.proxyMode || p.proxyMode === 'auto') continue;
    if (p.proxyMode === 'direct') directMap[k] = 1;
    else if (p.proxyMode === 'proxy') proxyMap[k] = 1;
  }
  if (smartOn) for (const d of cnDirectDomains) cnMap[d] = 1;
  return `var DIRECT_MAP=${JSON.stringify(directMap)},PROXY_MAP=${JSON.stringify(proxyMap)},CN_MAP=${JSON.stringify(cnMap)},PROXY_RET=${JSON.stringify(proxyStr + '; DIRECT')};
function hasSuffix(h, m) {
  var p = h;
  while (p) {
    if (m[p]) return true;
    var i = p.indexOf('.');
    p = i > 0 ? p.slice(i + 1) : '';
  }
  return false;
}
function FindProxyForURL(url, host) {
  host = (host || '').toLowerCase();
  if (isPlainHostName(host) || host === 'localhost' || host === '127.0.0.1' ||
      dnsDomainIs(host, '.local') || dnsDomainIs(host, '.lan') ||
      /^(10\\.|192\\.168\\.|172\\.(1[6-9]|2\\d|3[01])\\.)/.test(host)) return 'DIRECT';
  if (hasSuffix(host, DIRECT_MAP)) return 'DIRECT';
  if (hasSuffix(host, PROXY_MAP)) return PROXY_RET;
  if (${smartOn ? 'true' : 'false'} && hasSuffix(host, CN_MAP)) return 'DIRECT';
  return PROXY_RET;
}`;
}

module.exports = {
  decodeHtmlEntities,
  escapeHtmlAttr,
  parseNetscapeBookmarksHtml,
  buildProxyPacScriptWith,
};

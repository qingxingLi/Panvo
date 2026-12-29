'use strict';
const { app, session, dialog, webContents } = require('electron');
const net = require('net');
const path = require('path');
const { execFile } = require('child_process');
const { buildProxyPacScriptWith } = require('./bookmarks-io');
const { isPrivateLanHost } = require('./cert-trust');
const { rootDomainOf } = require('../shared/site-key');
const { normalizePanvoLocale } = require('./cws-crx');
const { CMD_HOST, isLocalCmdUrl, isAllowedLocalCmdInitiator, getLocalCmdRedirectUrl, startLocalCmdServer } = require('./local-cmd');

const SRC_DIR = path.join(__dirname, '..');

function parseWindowsProxyOutput(stdout) {
  const s = String(stdout || '');
  const enableMatch = s.match(/\bProxyEnable\s+REG_DWORD\s+(0x[0-9a-f]+|\d+)/i);
  const enabled = enableMatch ? (parseInt(enableMatch[1], enableMatch[1].startsWith('0x') ? 16 : 10) !== 0) : false;
  const serverMatch = s.match(/\bProxyServer\s+REG_SZ\s+([^\r\n]+)/i);
  const rawServer = serverMatch ? serverMatch[1].trim() : '';
  let http = '', socks = '';
  if (enabled && rawServer) {
    if (rawServer.includes('=')) {
      for (const part of rawServer.split(';')) {
        const idx = part.indexOf('=');
        if (idx <= 0) continue;
        const k = part.slice(0, idx).trim().toLowerCase();
        const v = part.slice(idx + 1).trim();
        if (!v) continue;
        if ((k === 'http' || k === 'https') && !http) http = v;
        else if (k.startsWith('socks') && !socks) socks = v;
      }
    } else {
      http = rawServer;
    }
  }
  const detected = !!(http || socks);
  const summary = detected
    ? [http ? `HTTP ${http}` : '', socks ? `SOCKS5 ${socks}` : ''].filter(Boolean).join(' / ')
    : '未检测到代理（直连或纯 TUN）';
  return { detected, http, socks, summary };
}

function parseMacProxyOutput(stdout) {
  const s = String(stdout || '');
  const getVal = k => (s.match(new RegExp(`\\b${k}\\s*:\\s*([^\\r\\n]+)`)) || [])[1]?.trim() || '';
  let http = '', socks = '', pacUrl = '';
  if (getVal('HTTPEnable') === '1' && getVal('HTTPProxy') && getVal('HTTPPort')) {
    http = `${getVal('HTTPProxy')}:${getVal('HTTPPort')}`;
  } else if (getVal('HTTPSEnable') === '1' && getVal('HTTPSProxy') && getVal('HTTPSPort')) {
    http = `${getVal('HTTPSProxy')}:${getVal('HTTPSPort')}`;
  }
  if (getVal('SOCKSEnable') === '1' && getVal('SOCKSProxy') && getVal('SOCKSPort')) {
    socks = `${getVal('SOCKSProxy')}:${getVal('SOCKSPort')}`;
  }
  if (getVal('ProxyAutoConfigEnable') === '1' && getVal('ProxyAutoConfigURLString')) {
    pacUrl = getVal('ProxyAutoConfigURLString');
  }
  const detected = !!(http || socks);
  const summary = detected
    ? [http ? `HTTP ${http}` : '', socks ? `SOCKS5 ${socks}` : ''].filter(Boolean).join(' / ')
    : '未检测到代理（直连或纯 TUN）';
  return { detected, http, socks, pacUrl, summary };
}

function parseResolvedProxyString(raw) {
  let http = '', socks = '';
  for (const part of String(raw || '').split(';')) {
    const t = part.trim();
    if (!t || /^DIRECT$/i.test(t)) continue;
    const m = t.match(/^(PROXY|HTTPS|HTTP|SOCKS5|SOCKS4|SOCKS)\s+([^\s;]+)$/i);
    if (!m) continue;
    const kind = m[1].toUpperCase();
    const addr = m[2].trim();
    if (!addr) continue;
    if ((kind === 'PROXY' || kind === 'HTTP' || kind === 'HTTPS') && !http) http = addr;
    else if (kind.startsWith('SOCKS') && !socks) socks = addr;
  }
  const detected = !!(http || socks);
  const summary = detected
    ? [http ? `HTTP ${http}` : '', socks ? `SOCKS5 ${socks}` : ''].filter(Boolean).join(' / ')
    : '未检测到代理（直连或纯 TUN）';
  return { detected, http, socks, summary };
}

const LOCAL_PROXY_CANDIDATES = [
  { port: 7897, kinds: ['socks5', 'http'] },
  { port: 7890, kinds: ['socks5', 'http'] },
  { port: 7878, kinds: ['socks5', 'http'] },
  { port: 6152, kinds: ['http', 'socks5'] },
  { port: 1087, kinds: ['http', 'socks5'] },
  { port: 10809, kinds: ['http', 'socks5'] },
  { port: 10808, kinds: ['socks5', 'http'] },
  { port: 20171, kinds: ['http', 'socks5'] },
  { port: 12334, kinds: ['socks5', 'http'] },
  { port: 2080, kinds: ['socks5', 'http'] },
  { port: 7891, kinds: ['socks5'] },
  { port: 6153, kinds: ['socks5'] },
  { port: 1086, kinds: ['socks5'] },
  { port: 1080, kinds: ['socks5'] },
  { port: 8889, kinds: ['http', 'socks5'] },
  { port: 9910, kinds: ['http', 'socks5'] },
];

function probeSingleSocks5Port(host, port, timeoutMs) {
  return new Promise(resolve => {
    let done = false;
    const finish = (ok) => { if (!done) { done = true; try { sock.destroy(); } catch {} resolve(ok); } };
    const sock = net.createConnection({ host, port });
    sock.setTimeout(timeoutMs, () => finish(false));
    sock.on('error', () => finish(false));
    sock.on('connect', () => {
      try { sock.write(Buffer.from([0x05, 0x01, 0x00])); } catch { finish(false); }
    });
    sock.on('data', (buf) => {
      finish(Buffer.isBuffer(buf) && buf.length >= 2 && buf[0] === 0x05 && (buf[1] === 0x00 || buf[1] === 0x02));
    });
    sock.on('close', () => finish(false));
  });
}

function probeSingleHttpProxyPort(host, port, timeoutMs) {
  return new Promise(resolve => {
    let done = false;
    const finish = (ok) => { if (!done) { done = true; try { sock.destroy(); } catch {} resolve(ok); } };
    const sock = net.createConnection({ host, port });
    sock.setTimeout(timeoutMs, () => finish(false));
    sock.on('error', () => finish(false));
    sock.on('connect', () => {
      try { sock.write('CONNECT 127.0.0.1:0 HTTP/1.1\r\nHost: 127.0.0.1:0\r\n\r\n'); } catch { finish(false); }
    });
    sock.on('data', (buf) => {
      const head = buf.toString('ascii', 0, Math.min(buf.length, 32));
      const m = head.match(/^HTTP\/1\.[01]\s+(\d{3})\b/);
      if (!m) return finish(false);
      const code = Number(m[1]);
      finish(code === 400 || code === 403 || code === 407 || code === 502 || code === 503 || code === 504);
    });
    sock.on('close', () => finish(false));
  });
}

async function probeLocalProxyPorts(host = '127.0.0.1', timeoutMs = 260, candidates = LOCAL_PROXY_CANDIDATES) {
  const checks = candidates.map(async (c) => {
    for (const kind of c.kinds) {
      if (kind === 'socks5') {
        if (await probeSingleSocks5Port(host, c.port, timeoutMs)) return { kind: 'socks', addr: `${host}:${c.port}` };
      } else if (kind === 'http') {
        if (await probeSingleHttpProxyPort(host, c.port, timeoutMs)) return { kind: 'http', addr: `${host}:${c.port}` };
      }
    }
    return null;
  });
  const results = await Promise.all(checks);
  const hit = results.find(Boolean);
  if (!hit) return { detected: false, http: '', socks: '', summary: '未检测到代理（直连或纯 TUN）' };
  const http = hit.kind === 'http' ? hit.addr : '';
  const socks = hit.kind === 'socks' ? hit.addr : '';
  const tag = http ? `HTTP ${http}` : `SOCKS5 ${socks}`;
  return { detected: true, http, socks, source: 'local-probe', summary: `本地代理 ${tag}` };
}

const SECURE_DNS_PRESETS = {
  alidns: 'https://dns.alidns.com/dns-query',
  dnspod: 'https://doh.pub/dns-query',
  cloudflare: 'https://cloudflare-dns.com/dns-query',
};

function buildHostResolverConfig(mode, customUrl) {
  const m = String(mode || 'system').trim().toLowerCase();
  if (m === 'system') return { secureDnsMode: 'automatic' };
  if (SECURE_DNS_PRESETS[m]) {
    return { secureDnsMode: 'secure', secureDnsServers: [SECURE_DNS_PRESETS[m]] };
  }
  if (m === 'custom') {
    const raw = String(customUrl || '').trim();
    if (/^https:\/\/[^\s]+$/i.test(raw)) {
      try {
        const u = new URL(raw);
        if (u.protocol === 'https:' && u.hostname) {
          return { secureDnsMode: 'secure', secureDnsServers: [u.href] };
        }
      } catch {}
    }
  }
  return { secureDnsMode: 'automatic' };
}

function toElectronProxyRules(raw) {
  const t = String(raw || '').trim();
  if (!t) return '';
  if (/^socks5?:\/\//i.test(t)) {
    const addr = t.replace(/^socks5?:\/\//i, '').replace(/\/.*$/, '').trim();
    return addr ? `socks5://${addr}` : '';
  }
  const addr = t.replace(/^https?:\/\//i, '').replace(/\/.*$/, '').trim();
  return addr ? `http=${addr};https=${addr}` : '';
}

function resolveHttpsFirstUpgrade(rawUrl, opts = {}) {
  if (opts.enabled === false) return rawUrl;
  const s = String(rawUrl || '').trim();
  if (!/^http:\/\//i.test(s)) return rawUrl;
  try {
    const u = new URL(s);
    if (u.protocol !== 'http:') return rawUrl;
    const host = (u.hostname || '').toLowerCase();
    if (!host || !host.includes('.')) return rawUrl;
    if (u.port && u.port !== '80') return rawUrl;
    const checkLan = typeof opts.isPrivateLanHost === 'function' ? opts.isPrivateLanHost : isPrivateLanHost;
    if (checkLan(host)) return rawUrl;
    if (opts.fallbackHosts && typeof opts.fallbackHosts.has === 'function' && opts.fallbackHosts.has(host)) return rawUrl;
    u.protocol = 'https:';
    if (u.port === '80') u.port = '';
    return u.href;
  } catch {
    return rawUrl;
  }
}

function buildChromeClientHints(ua, opts = {}) {
  const uaStr = String(ua || '');
  const chromeMatch = uaStr.match(/Chrome\/(\d+)(?:\.(\d+\.\d+\.\d+))?/i);
  const fallbackFull = String(opts.chromeVersion || process.versions?.chrome || '136.0.0.0');
  const fallbackMajor = (fallbackFull.match(/^(\d+)/) || [])[1] || '136';
  const major = chromeMatch ? chromeMatch[1] : fallbackMajor;
  const fullVersion = (chromeMatch && chromeMatch[2]) ? `${major}.${chromeMatch[2]}` : (major === fallbackMajor ? fallbackFull : `${major}.0.0.0`);
  const isMobile = /\b(?:Mobile|Android|iPhone|iPod)\b/i.test(uaStr);
  let platform = 'macOS';
  if (/\bAndroid\b/i.test(uaStr)) platform = 'Android';
  else if (/\b(?:iPhone|iPad|iPod)\b/i.test(uaStr)) platform = 'iOS';
  else if (/\bWindows\b/i.test(uaStr)) platform = 'Windows';
  else if (/\bLinux\b/i.test(uaStr) && !/\bAndroid\b/i.test(uaStr)) platform = 'Linux';
  else if ((opts.platform || process.platform) === 'win32') platform = 'Windows';
  else if ((opts.platform || process.platform) === 'linux') platform = 'Linux';
  return {
    major,
    fullVersion,
    secChUa: `"Chromium";v="${major}", "Google Chrome";v="${major}", "Not.A/Brand";v="99"`,
    secChUaFullVersionList: `"Chromium";v="${fullVersion}", "Google Chrome";v="${fullVersion}", "Not.A/Brand";v="99.0.0.0"`,
    secChUaMobile: isMobile ? '?1' : '?0',
    secChUaPlatform: `"${platform}"`,
  };
}

function applyClientHintsHeaders(requestHeaders, opts = {}) {
  const rawUrl = String(opts.url || '');
  let host = '';
  if (rawUrl) {
    if (!/^https?:\/\//i.test(rawUrl)) return requestHeaders;
    try {
      host = new URL(rawUrl).hostname.toLowerCase();
      if (host === CMD_HOST || host === '127.0.0.1' || host === 'localhost') return requestHeaders;
    } catch {
      return requestHeaders;
    }
  }
  const headers = { ...(requestHeaders || {}) };
  const findKey = (lower) => Object.keys(headers).find((k) => k.toLowerCase() === lower);
  const setHeader = (name, value) => {
    const lower = name.toLowerCase();
    for (const k of Object.keys(headers)) {
      if (k.toLowerCase() === lower && k !== name) delete headers[k];
    }
    headers[name] = value;
  };
  const isGoogleAuthHost = host === 'accounts.google.com' || host === 'accounts.youtube.com';
  const uaKey = findKey('user-agent');
  let ua = uaKey ? String(headers[uaKey] || '') : String(opts.fallbackUa || '');
  if (isGoogleAuthHost) {
    // Google 登录风控会拒绝「去掉 Electron/Panvo 后形似原生 Chrome」的清洗 UA（accounts.google.com/v3/signin/rejected）；
    // 保留或补回原生 Electron/<ver> 标识并跳过 Sec-CH-UA 伪造，使 HTTP/JS 保持一致且通过登录校验。
    const electronVer = String(opts.electronVersion || process.versions?.electron || '').trim();
    if (ua && !/\b(?:Electron|panvo|(?:perch|cayo)-browser)\//i.test(ua) && electronVer) {
      ua = /\s+Safari\//.test(ua)
        ? ua.replace(/\s+(Safari\/)/, ` Electron/${electronVer} $1`)
        : `${ua} Electron/${electronVer}`;
      if (uaKey) headers[uaKey] = ua;
      else setHeader('User-Agent', ua);
    }
  } else if (ua && /\b(?:Electron|panvo|(?:perch|cayo)-browser)\//i.test(ua)) {
    ua = ua.replace(/\s*Electron\/[^\s]+/g, '').replace(/\s*(?:panvo|(?:perch|cayo)-browser)\/[^\s]+/gi, '');
    if (uaKey) headers[uaKey] = ua;
  }
  const isHttpsOrUnspecified = !rawUrl || /^https:\/\//i.test(rawUrl);
  if (isHttpsOrUnspecified && !isGoogleAuthHost) {
    const hints = buildChromeClientHints(ua || opts.fallbackUa || '', opts);
    setHeader('Sec-CH-UA', hints.secChUa);
    setHeader('Sec-CH-UA-Mobile', hints.secChUaMobile);
    setHeader('Sec-CH-UA-Platform', hints.secChUaPlatform);
    if (findKey('sec-ch-ua-full-version-list')) {
      setHeader('Sec-CH-UA-Full-Version-List', hints.secChUaFullVersionList);
    }
    if (findKey('sec-ch-ua-full-version')) {
      setHeader('Sec-CH-UA-Full-Version', `"${hints.fullVersion}"`);
    }
  }
  return headers;
}

function stripFrameAncestorsDirective(cspValue) {
  const parts = String(cspValue || '').split(';');
  const kept = [];
  let changed = false;
  for (const part of parts) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    if (/^frame-ancestors(?:\s|$)/i.test(trimmed)) {
      changed = true;
      continue;
    }
    kept.push(trimmed);
  }
  return { value: kept.join('; '), changed };
}

function relaxExtSubFrameHeaders(details, isExtWebContents) {
  if (!details || (details.resourceType !== 'subFrame' && details.resourceType !== 'sub_frame')) return null;
  if (!details.responseHeaders || typeof details.responseHeaders !== 'object') return null;
  const startsWithExt = (s) => String(s || '').toLowerCase().startsWith('chrome-extension://');
  let topFrameUrl = '';
  try { topFrameUrl = details.frame?.top?.url || ''; } catch {}
  const isExtHost = startsWithExt(details.initiator)
    || startsWithExt(details.referrer)
    || startsWithExt(topFrameUrl)
    || (typeof isExtWebContents === 'function' && Boolean(isExtWebContents(details.webContentsId)));
  if (!isExtHost) return null;

  const headers = { ...details.responseHeaders };
  let modified = false;
  for (const key of Object.keys(headers)) {
    const lower = key.toLowerCase();
    if (lower === 'x-frame-options') {
      delete headers[key];
      modified = true;
      continue;
    }
    if (lower === 'content-security-policy') {
      const raw = headers[key];
      if (Array.isArray(raw)) {
        const nextArr = [];
        let arrChanged = false;
        for (const item of raw) {
          const res = stripFrameAncestorsDirective(item);
          if (res.changed) arrChanged = true;
          if (res.value) nextArr.push(res.value);
        }
        if (arrChanged) {
          modified = true;
          if (nextArr.length) headers[key] = nextArr;
          else delete headers[key];
        }
      } else if (typeof raw === 'string') {
        const res = stripFrameAncestorsDirective(raw);
        if (res.changed) {
          modified = true;
          if (res.value) headers[key] = res.value;
          else delete headers[key];
        }
      }
    }
  }
  return modified ? headers : null;
}

function initSessions(ctx) {
  startLocalCmdServer(ctx).catch(() => {});
  const installedSessionHandlers = new WeakSet();
  const pendingPermPrompts = new Map();

  function installSessionHandlers(ses) {
    if (!ses || installedSessionHandlers.has(ses)) return;
    installedSessionHandlers.add(ses);
    if (!ctx.DESKTOP_UA) {
      ctx.DESKTOP_UA = ses.getUserAgent().replace(/\s*Electron\/[^\s]+/g, '').replace(/\s*(?:panvo|(?:perch|cayo)-browser)\/[^\s]+/gi, '');
    }
    if (ctx.DESKTOP_UA && ses.getUserAgent() !== ctx.DESKTOP_UA) {
      try { ses.setUserAgent(ctx.DESKTOP_UA); } catch {}
    }
    try {
      ses.webRequest.onBeforeSendHeaders({ urls: ['http://*/*', 'https://*/*'] }, (details, cb) => {
        try {
          const requestHeaders = applyClientHintsHeaders(details.requestHeaders, {
            url: details.url,
            fallbackUa: ctx.DESKTOP_UA,
          });
          cb({ requestHeaders });
        } catch {
          cb({});
        }
      });
    } catch {}
    const isExtWebContents = (wcId) => {
      if (typeof wcId !== 'number' || wcId <= 0) return false;
      try {
        const wc = webContents?.fromId?.(wcId);
        if (!wc || wc.isDestroyed?.()) return false;
        return String(wc.getURL?.() || '').toLowerCase().startsWith('chrome-extension://');
      } catch {
        return false;
      }
    };
    try {
      const hdrListeners = ctx.chromeExts?.ctx?.router?.listeners?.get?.('webRequest.onHeadersReceived');
      const hasExtHdrListener = Array.isArray(hdrListeners) && hdrListeners.length > 0;
      const hdrFilter = hasExtHdrListener
        ? { urls: ['http://*/*', 'https://*/*'] }
        : { urls: ['http://*/*', 'https://*/*'], types: ['subFrame'] };
      ses.webRequest.onHeadersReceived(hdrFilter, (details, cb) => {
        if (hasExtHdrListener) { try { ctx.chromeExts?.api?.webRequest?.emitEvent?.('onHeadersReceived', details); } catch {} }
        try {
          const responseHeaders = relaxExtSubFrameHeaders(details, isExtWebContents);
          if (responseHeaders) return cb({ responseHeaders });
        } catch {}
        cb({});
      });
    } catch {}
    const resolvePermRule = (permission, details) => {
      const rules = ctx.store.settings.sitePermRules || {};
      const fallback = ctx.store.settings.permissionsAllow !== false ? 'ask' : 'deny';
      if (permission === 'media') {
        const mts = Array.isArray(details?.mediaTypes) ? details.mediaTypes : [];
        if (mts.includes('video') && !mts.includes('audio')) return rules.camera || fallback;
        if (mts.includes('audio') && !mts.includes('video')) return rules.microphone || fallback;
        const c = rules.camera || fallback, m = rules.microphone || fallback;
        if (c === 'deny' || m === 'deny') return 'deny';
        if (c === 'ask' || m === 'ask') return 'ask';
        return 'allow';
      }
      if (permission === 'geolocation') return rules.geolocation || fallback;
      if (permission === 'notifications') return rules.notifications || fallback;
      if (permission === 'clipboard-read' || permission === 'clipboard-sanitized-write') return rules.clipboard || fallback;
      if (permission === 'mediaKeySystem' || permission === 'midi' || permission === 'midiSysex') return rules.mediaKeySystem || fallback;
      return fallback;
    };
    const permNames = { media: '摄像头 / 麦克风', geolocation: '地理位置', notifications: '桌面通知', 'clipboard-read': '读取剪贴板', 'clipboard-sanitized-write': '写入剪贴板', mediaKeySystem: '受保护媒体播放' };
    const isMuseMediaRequest = (rawUrl, permission) => {
      if (permission !== 'media') return false;
      const s = String(rawUrl || '');
      try {
        const u = new URL(s);
        if (u.protocol === 'chrome-extension:') {
          const museExtId = String(ctx.findMuseExtension?.()?.id || '').toLowerCase();
          return Boolean(museExtId && u.hostname.toLowerCase() === museExtId);
        }
        const h = u.hostname.toLowerCase();
        return h === 'muse.ai' || h.endsWith('.muse.ai');
      } catch {
        return false;
      }
    };
    ses.setPermissionRequestHandler(async (wc, permission, callback, details) => {
      const rule = resolvePermRule(permission, details);
      if (rule === 'allow') return callback(true);
      if (rule === 'deny') return callback(false);
      const reqUrl = details?.requestingUrl || wc.getURL();
      let host = '当前网站', originKey = 'unknown';
      try {
        const u = new URL(reqUrl);
        host = u.hostname || host;
        originKey = (u.origin && u.origin !== 'null') ? u.origin : host;
      } catch {}
      const decKey = `${originKey}|${permission}`;
      ctx.store.sitePermDecisions = ctx.store.sitePermDecisions || {};
      if (ctx.store.sitePermDecisions[decKey] === 'allow') return callback(true);
      if (ctx.store.sitePermDecisions[decKey] === 'deny') return callback(false);
      if (isMuseMediaRequest(reqUrl, permission)) return callback(true);
      if (pendingPermPrompts.has(decKey)) {
        const ok = await pendingPermPrompts.get(decKey);
        return callback(!!ok);
      }
      const label = permNames[permission] || permission;
      const p = dialog.showMessageBox(ctx.win, {
        type: 'question',
        title: '网站权限请求',
        message: `${host} 请求使用「${label}」权限`,
        detail: '选择后将记住该网站的权限决定，可在「设置 → 隐私与安全 → 网页权限策略」中调整。',
        buttons: ['始终允许', '仅本次允许', '拒绝'],
        defaultId: 2,
        cancelId: 2,
      }).then(r => {
        if (r.response === 0) { ctx.store.sitePermDecisions[decKey] = 'allow'; ctx.saveStore(); return true; }
        if (r.response === 1) return true;
        ctx.store.sitePermDecisions[decKey] = 'deny'; ctx.saveStore();
        return false;
      }).catch(() => false).finally(() => pendingPermPrompts.delete(decKey));
      pendingPermPrompts.set(decKey, p);
      callback(await p);
    });
    ses.setPermissionCheckHandler((wc, permission, origin, details) => {
      const rule = resolvePermRule(permission, details);
      if (rule === 'deny') return false;
      try {
        const raw = origin || wc?.getURL() || '';
        let originKey = '';
        try { const u = new URL(raw); originKey = (u.origin && u.origin !== 'null') ? u.origin : u.hostname; } catch {}
        const dec = originKey ? ctx.store?.sitePermDecisions?.[`${originKey}|${permission}`] : undefined;
        if (dec === 'deny') return false;
        if (dec === 'allow') return true;
        if (isMuseMediaRequest(raw, permission)) return true;
        if (rule === 'ask' && permission === 'clipboard-read') return false;
      } catch {}
      return true;
    });
    if (ses.setDevicePermissionHandler) ses.setDevicePermissionHandler(() => false);
    ctx.attachDownloadHandler(ses);
  }

  const CN_DIRECT_DOMAINS = [
    'douyinpic.com', 'douyinvod.com', 'douyinstatic.com', 'douyincdn.com', 'douyinliving.com',
    'bytescm.com', 'bytegoofy.com', 'bytetcc.com', 'bytexservice.com', 'zijieapi.com', 'volcengine.com',
    'bilivideo.cn', 'sinaimg.cn',
    'cn', 'kugou.com', 'qq.com', 'gtimg.com', '163.com', '126.com', '163yun.com',
    'bilibili.com', 'bilivideo.com', 'hdslb.com', 'biliapi.net',
    'baidu.com', 'bdstatic.com', 'bdimg.com', 'baidustatic.com', 'bcebos.com', 'bceimg.com',
    'taobao.com', 'taobaocdn.com', 'tbcache.com', 'tmall.com', 'alicdn.com', 'aliyun.com', 'aliyuncs.com',
    'alibaba.com', '1688.com', 'alibabagroup.com', 'alipay.com', 'alipayobjects.com', 'cainiao.com',
    'ele.me', 'amap.com', 'fliggy.com', 'etao.com', 'mmstat.com', 'alilog.com', 'alimama.com', 'tanx.com',
    'dingtalk.com', 'dingtalkapps.com', 'youku.com', 'ucweb.com',
    'jd.com', '360buy.com', '360buyimg.com', 'jcloudcs.com', 'jdcloud.com', 'jdstatic.com',
    'jcloudstatic.com', 'jdfw1.com', 'jdwl.com', 'jdpay.com', 'jdl.com', 'yiyaojd.com', 'jingxi.com', 'jd.hk',
    'zhihu.com', 'zhimg.com', 'douyin.com', 'byteimg.com', 'bytedance.com', 'bytecdntp.com', 'bytetos.com',
    'volces.com', 'snssdk.com', 'pstatp.com', 'toutiao.com', 'ixigua.com',
    'iqiyi.com', 'mgtv.com', 'jianguoyun.com', 'feishu.cn', 'tencent.com', 'qcloud.com', 'myqcloud.com',
    'weibo.com', 'weibocdn.com', 'xiaohongshu.com', 'xhscdn.com', 'kuwo.cn', 'migu.cn',
    'ctrip.com', 'meituan.com', 'meituan.net', 'dianping.com', 'dpfile.com',
    'pinduoduo.com', 'pddpic.com', 'yangkeduo.com', 'smzdm.com', 'csdn.net', 'juejin.cn',
    'oschina.net', 'gitee.com', 'douban.com', 'kuaishou.com', 'kwcdn.com', 'huya.com', 'douyu.com', 'acfun.cn',
    'sohu.com', 'sina.com', 'deepseek.com', 'kimi.com', 'doubao.com', 'bing.com', 'bing.net',
    'cdnhwc1.com', 'cdnhwc2.com', 'ksyun.com', 'qiniucdn.com', 'clouddn.com', 'qnssl.com', 'upaiyun.com',
  ];
  const AD_TRACKER_HOSTS = new Set([
    'doubleclick.net', 'googlesyndication.com', 'googleadservices.com', 'google-analytics.com',
    'googletagmanager.com', 'hm.baidu.com', 'cpro.baidustatic.com', 'pos.baidu.com', 'eclick.baidu.com',
    'cnzz.com', '51.la', 'umeng.com', 'mediav.com', 'criteo.com', 'taboola.com', 'outbrain.com',
    'scorecardresearch.com', 'hotjar.com', 'clarity.ms', 'adsrvr.org', 'adnxs.com', 'pubmatic.com',
    'rubiconproject.com', 'openx.net', 'casalemedia.com', 'sharethrough.com', 'quantserve.com',
    'dup.baidustatic.com', 'cbjs.baidu.com', 'als.baidu.com',
    'tanx.com', 'alimama.com', 'mmstat.com', 'alilog.com',
    'e.qq.com', 'gdt.qq.com', 'beacon.qq.com', 'tajs.qq.com', 'pingjs.qq.com',
    'ad.weibo.com', 'beacon.sina.com.cn', 'bat.bing.com',
    'adservice.google.com', 'amazon-adsystem.com', 'adroll.com',
    'doubleverify.com', 'moatads.com', 'adsafeprotected.com', 'demdex.net', 'omtrdc.net',
    'adform.net', 'smartadserver.com', 'indexww.com', '3lift.com', 'bidswitch.net',
    'teads.tv', 'mgid.com', 'revcontent.com', 'mouseflow.com', 'crazyegg.com',
  ]);
  const SITE_PRECONNECT_CDNS = {
    'jd.com': ['https://img10.360buyimg.com', 'https://img11.360buyimg.com', 'https://img12.360buyimg.com', 'https://img13.360buyimg.com', 'https://img14.360buyimg.com', 'https://img20.360buyimg.com', 'https://img30.360buyimg.com', 'https://m.360buyimg.com', 'https://misc.360buyimg.com', 'https://api.m.jd.com'],
    'taobao.com': ['https://g.alicdn.com', 'https://gw.alicdn.com', 'https://img.alicdn.com', 'https://gd1.alicdn.com', 'https://gtms01.alicdn.com', 'https://h5api.m.taobao.com'],
    'tmall.com': ['https://g.alicdn.com', 'https://gw.alicdn.com', 'https://img.alicdn.com', 'https://gd1.alicdn.com'],
    'bilibili.com': ['https://i0.hdslb.com', 'https://i1.hdslb.com', 'https://i2.hdslb.com', 'https://s1.hdslb.com', 'https://api.bilibili.com'],
    'zhihu.com': ['static.zhihu.com', 'pic1.zhimg.com'],
    'weibo.com': ['h5.sinaimg.cn', 'wx1.sinaimg.cn'],
    'meituan.com': ['p0.meituan.net'],
    'github.com': ['github.githubassets.com', 'avatars.githubusercontent.com'],
  };
  const AD_TRACKER_PATTERNS = [...AD_TRACKER_HOSTS].flatMap(h => ['*' + '://' + h + '/*', '*' + '://*.' + h + '/*']);
  const recentPreconnects = new Map();
  function preconnectOrigin(ses, rawOrigin, numSockets, now) {
    if (!rawOrigin) return;
    const originUrl = rawOrigin.includes('://') ? rawOrigin : ('https' + '://' + rawOrigin);
    if ((recentPreconnects.get(originUrl) || 0) + 25000 > now) return;
    recentPreconnects.set(originUrl, now);
    if (recentPreconnects.size > 120) {
      for (const [k, ts] of recentPreconnects) {
        if (now - ts > 60000) recentPreconnects.delete(k);
      }
      if (recentPreconnects.size > 120) {
        for (const k of recentPreconnects.keys()) {
          recentPreconnects.delete(k);
          if (recentPreconnects.size <= 120) break;
        }
      }
    }
    try { ses.preconnect({ url: originUrl, numSockets }); } catch {}
  }
  function preconnectForUrl(ses, rawUrl) {
    if (!ses || !rawUrl || !/^https?:\/\//i.test(rawUrl)) return;
    try {
      const u = new URL(rawUrl);
      const now = Date.now();
      const key = u.origin;
      if ((recentPreconnects.get(key) || 0) + 25000 > now) return;
      preconnectOrigin(ses, key, 4, now);
      const rd = rootDomainOf(rawUrl);
      const cdns = SITE_PRECONNECT_CDNS[rd];
      if (cdns) cdns.forEach(c => preconnectOrigin(ses, c, 4, now));
    } catch {}
  }
  function extractFastHost(rawUrl) {
    const s = String(rawUrl || '');
    const idx = s.indexOf('://');
    if (idx < 0) return '';
    const start = idx + 3;
    let end = s.indexOf('/', start);
    if (end < 0) end = s.length;
    const q = s.indexOf('?', start);
    if (q >= 0 && q < end) end = q;
    const colon = s.indexOf(':', start);
    if (colon >= 0 && colon < end) end = colon;
    return s.slice(start, end).toLowerCase();
  }
  function hasWebRequestExtension(ses) {
    if (!ses || !ctx.chromeExts) return false;
    const crxSession = ctx.chromeExts.ctx?.session;
    if (crxSession && crxSession !== ses) return false;
    const listeners = ctx.chromeExts.ctx?.router?.listeners;
    if (listeners && typeof listeners.get === 'function') {
      const onBeforeReq = listeners.get('webRequest.onBeforeRequest');
      return Array.isArray(onBeforeReq) && onBeforeReq.length > 0;
    }
    return false;
  }
  const installedAdBlockSessions = new WeakMap();
  function refreshNetAdBlockSessions() {
    try { installNetAdBlock(session.fromPartition(ctx.PARTITION)); } catch {}
    for (const t of ctx.wins.values()) {
      const ws = t?.view?.webContents && !t.view.webContents.isDestroyed() ? t.view.webContents.session : null;
      if (ws) installNetAdBlock(ws);
    }
  }
  function installNetAdBlock(ses) {
    if (!ses) return;
    // 仅当已加载扩展声明了 webRequest/webRequestBlocking 权限或已注册监听时才放宽到全量拦截
    const hasExtWebReqNow = hasWebRequestExtension(ses);
    const mode = hasExtWebReqNow ? 'ext' : 'adonly';
    if (installedAdBlockSessions.get(ses) === mode) return;
    installedAdBlockSessions.set(ses, mode);
    try {
      const hasExtWebReq = hasExtWebReqNow;
      const cmdPatterns = ['https' + '://' + CMD_HOST + '/*', 'http' + '://' + CMD_HOST + '/*'];
      const filter = hasExtWebReq ? { urls: ['http' + '://*/*', 'https' + '://*/*'] } : { urls: [...cmdPatterns, ...AD_TRACKER_PATTERNS] };
      ses.webRequest.onBeforeRequest(filter, (details, cb) => {
        if (isLocalCmdUrl(details.url)) {
          if (!isAllowedLocalCmdInitiator(ctx, details)) {
            return cb({ cancel: true });
          }
          const redirectURL = getLocalCmdRedirectUrl(details.url);
          if (redirectURL) return cb({ redirectURL });
          return cb({ cancel: true });
        }
        if (hasExtWebReq) { try { ctx.chromeExts?.api?.webRequest?.emitEvent?.('onBeforeRequest', details); } catch {} }
        if (details.resourceType === 'mainFrame') return cb({});
        let hit = !hasExtWebReq;
        if (!hit) {
          let p = extractFastHost(details.url);
          while (p) {
            if (AD_TRACKER_HOSTS.has(p)) { hit = true; break; }
            const dot = p.indexOf('.');
            p = dot > 0 ? p.slice(dot + 1) : '';
          }
        }
        if (hit) {
          const t = details.webContentsId ? ctx.winsByWcId.get(details.webContentsId) : null;
          const enabled = t ? ((ctx.getWinSitePref ? ctx.getWinSitePref(t) : ctx.getSitePref(t.siteKey)).extensions?.adBlock !== false) : true;
          if (enabled) return cb({ cancel: true });
        }
        cb({});
      });
    } catch {}
  }
  let cachedSysProxy = { detected: false, http: '', socks: '', summary: '未检测到系统代理' };
  async function resolveViaDefaultSession() {
    try {
      const defSes = session?.defaultSession;
      if (!defSes || typeof defSes.resolveProxy !== 'function') return null;
      const raw = await Promise.race([
        defSes.resolveProxy('https://www.google.com'),
        new Promise(r => setTimeout(() => r(''), 1200)),
      ]);
      const parsed = parseResolvedProxyString(raw);
      return parsed.detected ? { ...parsed, source: 'system-resolve' } : null;
    } catch {
      return null;
    }
  }
  async function detectSystemProxy() {
    let res = null;
    if (process.platform === 'win32') {
      res = await new Promise(resolve => {
        execFile('reg', ['query', 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings'], { timeout: 1500, windowsHide: true }, (err, out) => {
          resolve(err ? null : parseWindowsProxyOutput(out));
        });
      });
    } else if (process.platform === 'darwin') {
      res = await new Promise(resolve => {
        execFile('/usr/sbin/scutil', ['--proxy'], { timeout: 1500 }, (err, out) => {
          resolve(err ? null : parseMacProxyOutput(out));
        });
      });
    } else {
      cachedSysProxy = { detected: false, http: '', socks: '', summary: '仅 macOS / Windows 自动检测' };
      return cachedSysProxy;
    }
    if (!res || !res.detected) {
      const viaElectron = await resolveViaDefaultSession();
      if (viaElectron && viaElectron.detected) res = viaElectron;
    }
    if (!res || !res.detected) {
      const viaProbe = await probeLocalProxyPorts().catch(() => null);
      if (viaProbe && viaProbe.detected) res = viaProbe;
    }
    if (res) {
      cachedSysProxy = res;
    } else {
      cachedSysProxy = { detected: false, http: '', socks: '', summary: '未检测到代理（直连或纯 TUN）' };
    }
    return cachedSysProxy;
  }
  function parseCustomProxy(raw) {
    const t = String(raw || '').trim();
    if (!t) return '';
    if (/^socks5?:\/\//i.test(t)) return 'SOCKS5 ' + t.replace(/^socks5?:\/\//i, '').replace(/\/.*$/, '');
    if (/^https?:\/\//i.test(t)) return 'PROXY ' + t.replace(/^https?:\/\//i, '').replace(/\/.*$/, '');
    return 'PROXY ' + t.replace(/\/.*$/, '');
  }
  let lastProxyConfig = null;
  async function applyProxyToSession(ses) {
    if (!ses || !lastProxyConfig) return;
    try { await ses.setProxy(lastProxyConfig); } catch {}
  }
  async function applyProxyRules() {
    const customRaw = String(ctx.store?.settings?.customProxy || '').trim();
    try {
      const sys = await detectSystemProxy();
      const custom = parseCustomProxy(customRaw);
      const sitePrefs = ctx.store?.sitePrefs || {};
      const hasSiteProxyOverrides = Object.values(sitePrefs).some(p => p && (p.proxyMode === 'direct' || p.proxyMode === 'proxy'));
      const ses = session.fromPartition(ctx.PARTITION);
      let effectiveProxy = '';
      if (hasSiteProxyOverrides) {
        const proxyParts = [];
        if (custom) proxyParts.push(custom);
        else {
          if (sys.http) proxyParts.push('PROXY ' + sys.http);
          if (sys.socks) proxyParts.push('SOCKS5 ' + sys.socks);
        }
        if (proxyParts.length) {
          const proxyStr = proxyParts.join('; ');
          const pac = buildProxyPacScriptWith(proxyStr, sitePrefs, ctx.store?.settings?.smartProxy !== false, CN_DIRECT_DOMAINS);
          const pacUrl = 'data:application/x-ns-proxy-autoconfig;base64,' + Buffer.from(pac, 'utf8').toString('base64');
          lastProxyConfig = { mode: 'pac_script', pacScript: pacUrl };
          effectiveProxy = proxyStr;
        } else {
          lastProxyConfig = { mode: 'system' };
        }
      } else if (customRaw) {
        const rules = toElectronProxyRules(customRaw);
        lastProxyConfig = rules ? { mode: 'fixed_servers', proxyRules: rules, proxyBypassRules: '<local>' } : { mode: 'system' };
        effectiveProxy = custom || '';
      } else {
        lastProxyConfig = { mode: 'system' };
        effectiveProxy = [sys.http ? 'PROXY ' + sys.http : '', sys.socks ? 'SOCKS5 ' + sys.socks : ''].filter(Boolean).join('; ');
      }
      await ses.setProxy(lastProxyConfig);
      for (const t of ctx.wins.values()) {
        const ws = t?.view?.webContents && !t.view.webContents.isDestroyed() ? t.view.webContents.session : null;
        if (ws && ws !== ses) await applyProxyToSession(ws);
      }
      return { ...sys, effectiveProxy, customProxy: customRaw };
    } catch (e) {
      console.error('[proxy]', e);
      return { ...cachedSysProxy, effectiveProxy: '', customProxy: customRaw };
    }
  }
  function applySecureDns() {
    try {
      const cfg = buildHostResolverConfig(ctx.store?.settings?.secureDnsMode, ctx.store?.settings?.secureDnsCustomUrl);
      if (typeof app.configureHostResolver === 'function') {
        app.configureHostResolver(cfg);
      }
      return cfg;
    } catch (e) {
      console.error('[dns]', e);
      return { secureDnsMode: 'automatic' };
    }
  }
  const httpsFirstFallbackHosts = new Set();
  const httpsFirstUpgraded = new Map();
  function maybeUpgradeHttpsFirst(rawUrl) {
    if (ctx.store?.settings?.httpsFirst === false) return rawUrl;
    const upgraded = resolveHttpsFirstUpgrade(rawUrl, {
      enabled: true,
      isPrivateLanHost,
      fallbackHosts: httpsFirstFallbackHosts,
    });
    if (upgraded && upgraded !== rawUrl) {
      const now = Date.now();
      for (const [k, rec] of httpsFirstUpgraded) {
        if (now - rec.at > 30000) httpsFirstUpgraded.delete(k);
      }
      let host = '';
      try { host = new URL(upgraded).hostname.toLowerCase(); } catch {}
      httpsFirstUpgraded.set(upgraded, { originalUrl: rawUrl, host, at: now });
    }
    return upgraded;
  }
  function consumeHttpsFirstFallback(failedUrl) {
    const key = String(failedUrl || '').trim();
    if (!key) return '';
    const rec = httpsFirstUpgraded.get(key);
    if (!rec) return '';
    httpsFirstUpgraded.delete(key);
    if (Date.now() - rec.at > 30000) return '';
    if (rec.host) {
      httpsFirstFallbackHosts.add(rec.host);
      if (httpsFirstFallbackHosts.size > 200) {
        httpsFirstFallbackHosts.delete(httpsFirstFallbackHosts.values().next().value);
      }
    }
    return rec.originalUrl || '';
  }


  const typoCssKeyMap = new WeakMap();
  function resolveEffectiveUiLang() {
    const rawLang = ctx.store?.settings?.language || 'zh-CN';
    let osLoc = '';
    try {
      const pref = typeof app.getPreferredSystemLanguages === 'function' ? app.getPreferredSystemLanguages() : [];
      if (Array.isArray(pref) && pref[0]) osLoc = String(pref[0]).trim();
    } catch {}
    if (!osLoc) {
      try { osLoc = String(app.getLocale?.() || '').trim(); } catch {}
    }
    return normalizePanvoLocale(rawLang, osLoc);
  }
  function getAcceptLanguages() {
    const lang = resolveEffectiveUiLang();
    if (lang === 'zh-TW') return 'zh-TW,zh-HK,zh,en';
    if (lang === 'en-US') return 'en-US,en';
    return 'zh-CN,zh,en';
  }
  function applyWebLanguage() {
    const normLang = resolveEffectiveUiLang();
    const prevEnvLang = process.env.PANVO_UI_LANG || '';
    process.env.PANVO_UI_LANG = normLang;
    const al = getAcceptLanguages();
    try { session.defaultSession.setUserAgent(session.defaultSession.getUserAgent(), al); } catch {}
    let ps = null;
    try {
      ps = session.fromPartition(ctx.PARTITION);
      ps.setUserAgent(ps.getUserAgent(), al);
    } catch {}
    for (const t of ctx.wins.values()) {
      const wc = t?.view?.webContents;
      if (wc && !wc.isDestroyed()) {
        try { wc.setUserAgent(wc.getUserAgent(), al); } catch {}
        try { wc.session.setUserAgent(wc.session.getUserAgent(), al); } catch {}
        if (prevEnvLang && prevEnvLang !== normLang && String(wc.getURL() || '').startsWith('chrome-extension://')) {
          try { wc.send('crx-i18n-updated', { uiLanguage: normLang }); } catch {}
        }
      }
    }
    if (prevEnvLang && prevEnvLang !== normLang) {
      const pwc = ctx.extPopupView?.webContents;
      if (pwc && !pwc.isDestroyed()) {
        try { pwc.send('crx-i18n-updated', { uiLanguage: normLang }); } catch {}
        if (!ctx.extPopupMeta?.isMuse) {
          try { pwc.reload(); } catch {}
        }
      }
      if (ps?.serviceWorkers && typeof ps.serviceWorkers.getAllRunning === 'function') {
        try {
          const running = ps.serviceWorkers.getAllRunning() || {};
          for (const vidKey of Object.keys(running)) {
            const vid = Number(vidKey);
            if (!Number.isFinite(vid)) continue;
            const sw = typeof ps.serviceWorkers.getWorkerFromVersionID === 'function'
              ? ps.serviceWorkers.getWorkerFromVersionID(vid)
              : null;
            if (sw && sw.ipc && typeof sw.ipc.send === 'function') {
              try { sw.ipc.send('crx-i18n-updated', { uiLanguage: normLang }); } catch {}
            }
          }
        } catch {}
      }
      try { ctx.sendMain?.('ext:changed', { reason: 'language', extId: '' }); } catch {}
      if (typeof ctx.reloadExtensionsForLanguage === 'function') {
        ctx.reloadExtensionsForLanguage(normLang).catch(() => {});
      }
    }
  }
  async function applyWebTypographyToWC(wc, opts = {}) {
    if (!wc || wc.isDestroyed()) return;
    const prevKey = typoCssKeyMap.get(wc);
    if (prevKey) {
      typoCssKeyMap.delete(wc);
      try { await wc.removeInsertedCSS(prevKey); } catch {}
    }
    const initFs = Number(opts.initDefaultFontSize ?? wc._panvoInitDefaultFontSize) || 16;
    const css = buildWebTypographyCss(ctx.store?.settings, { initDefaultFontSize: initFs });
    if (!css) return;
    try {
      const key = await wc.insertCSS(css, { cssOrigin: 'user' });
      if (key) typoCssKeyMap.set(wc, key);
    } catch {}
  }
  function broadcastWebTypography() {
    for (const t of ctx.wins.values()) {
      const wc = t?.view?.webContents;
      if (wc && !wc.isDestroyed()) applyWebTypographyToWC(wc);
    }
  }
  Object.assign(ctx, { installSessionHandlers, preconnectForUrl, installNetAdBlock, refreshNetAdBlockSessions, applyProxyToSession, applyProxyRules, applySecureDns, maybeUpgradeHttpsFirst, consumeHttpsFirstFallback, getAcceptLanguages, applyWebLanguage, applyWebTypographyToWC, broadcastWebTypography });
}

function resolveDefaultFontSize(settings = {}) {
  const n = Number(settings?.fontSize);
  if (!Number.isFinite(n)) return 16;
  return Math.max(12, Math.min(24, Math.round(n)));
}

function buildWebTypographyCss(settings = {}, opts = {}) {
  const ff = String(settings?.fontFamily || '').trim();
  const fsPx = resolveDefaultFontSize(settings);
  const initFs = Number(opts?.initDefaultFontSize) || 16;
  const rules = [];
  if (ff && ff !== 'system') {
    rules.push(`html,body,p,div:not([class*="icon"]):not([class*="Icon"]):not(.iconfont),span:not([class*="icon"]):not([class*="Icon"]):not(.iconfont),a,li,td,th,h1,h2,h3,h4,h5,h6,article,section,main,input,textarea,button,select{font-family:${ff}!important}`);
  }
  // Use non-!important user-origin :root font-size so author CSS in UI frameworks
  // (tables, modals, popovers, inputs) keeps its intended sizing without overflow/clipping.
  if (fsPx !== 16 || initFs !== 16) {
    rules.push(`:root{font-size:${fsPx}px}`);
  }
  return rules.join('');
}

module.exports = { initSessions, SECURE_DNS_PRESETS, buildHostResolverConfig, toElectronProxyRules, resolveHttpsFirstUpgrade, parseWindowsProxyOutput, parseMacProxyOutput, parseResolvedProxyString, probeLocalProxyPorts, buildChromeClientHints, applyClientHintsHeaders, relaxExtSubFrameHeaders, resolveDefaultFontSize, buildWebTypographyCss };

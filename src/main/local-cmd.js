'use strict';
// Local Navigation-as-RPC & Full MCP Command Gateway for Panvo
// Intercepts https://cmd.panvo.local/... before any network request is made.
// Security-first: strict initiator verification blocks all web page / subresource cross-site access.

const http = require('http');
const crypto = require('crypto');
const { captureAxSnapshot, resolveRefPoint } = require('./mcp-ax');
const { WRITE_TOOLS, ALL_SCOPES } = require('./mcp-tools');
const { showMuseHud, showMuseTakeoverHud, syncAiPipWheelGuard, withMuseHudHidden, withAiCdpInputBypass } = require('./muse-hud');
const { shouldDetachDebuggerForUrl, ANTI_BOT_CDP_BLOCKED_ERR } = require('./anti-bot');

const CMD_HOST = 'cmd.panvo.local';
const LOOPBACK_HOST = '127.0.0.1';
const ALLOWED_HOSTS = new Set([CMD_HOST]);
const BLOCKED_FETCH_DESTS = new Set(['image', 'script', 'style', 'font', 'audio', 'video', 'iframe', 'embed', 'object']);

let _server = null;
let _port = 0;
let _nonce = crypto.randomBytes(16).toString('hex');
const _bootAt = Date.now();
let _startPromise = null;
const _cmdRefMaps = new Map(); // winId -> Map(ref -> nodeEntry)
let _lastMuseWinId = null;

function getLocalCmdBootTag() {
  return _nonce.slice(0, 6);
}

function getLocalCmdBootAt() {
  return _bootAt;
}

function getLocalCmdPort() {
  return _port;
}

function isLocalCmdUrl(rawUrl) {
  const s = String(rawUrl || '').trim();
  if (!s || (!s.startsWith('https://') && !s.startsWith('http://'))) return false;
  try {
    const u = new URL(s);
    return ALLOWED_HOSTS.has(u.hostname.toLowerCase());
  } catch {
    return false;
  }
}

/**
 * Strict initiator verification for cmd.panvo.local requests.
 * Blocks ALL regular web pages and cross-site subresources (<img>, <script>, <iframe>, fetch/XHR).
 * Only allows:
 *   1) Dedicated Panvo cmdChannelView mainFrame navigation
 *   2) Extension side-panel / drawer WebContents
 *   3) Installed chrome-extension:// initiators (Muse or any installed MV3 extension)
 *   4) AI isolated-container tab mainFrame navigation from empty, installed extension, or Gateway self origin
 */
function getInstalledGatewayExtensions(ctx) {
  const map = new Map();
  const addExt = (ext) => {
    if (!ext || typeof ext !== 'object') return;
    const id = String(ext.id || '').trim().toLowerCase();
    if (!id) return;
    if (!map.has(id)) {
      map.set(id, {
        id: String(ext.id).trim(),
        name: String(ext.name || ext.manifest?.name || '').trim(),
      });
    }
  };
  try {
    const fromCtx = typeof ctx?.getAllExtensions === 'function' ? ctx.getAllExtensions() : null;
    if (Array.isArray(fromCtx)) fromCtx.forEach(addExt);
  } catch {}
  try {
    let ses = ctx?.session || null;
    if (!ses && ctx?.PARTITION) {
      const electron = require('electron');
      if (typeof electron?.session?.fromPartition === 'function') {
        ses = electron.session.fromPartition(ctx.PARTITION);
      }
    }
    const extApi = ses?.extensions || ses;
    const loaded = typeof extApi?.getAllExtensions === 'function' ? extApi.getAllExtensions() : null;
    if (Array.isArray(loaded)) loaded.forEach(addExt);
  } catch {}
  try {
    const museExt = ctx?.findMuseExtension?.();
    if (museExt) addExt(museExt);
  } catch {}
  return map;
}

function findInstalledGatewayExtension(ctx, rawUrl) {
  const s = String(rawUrl || '').trim();
  if (!s.toLowerCase().startsWith('chrome-extension://')) return null;
  let host = '';
  try { host = new URL(s).hostname.toLowerCase(); } catch { return null; }
  if (!host) return null;
  const installed = getInstalledGatewayExtensions(ctx);
  const ext = installed.get(host);
  if (!ext) return null;
  const museId = String(ctx?.findMuseExtension?.()?.id || '').trim().toLowerCase();
  return { ...ext, isMuse: Boolean(museId && host === museId) };
}

function isAllowedGatewayNavOrigin(ctx, rawInitiator) {
  const initiator = String(rawInitiator || '').trim().toLowerCase();
  if (!initiator) return true;
  if (initiator.startsWith('chrome-extension://')) {
    return Boolean(findInstalledGatewayExtension(ctx, initiator));
  }
  if (initiator === 'https://' + CMD_HOST || initiator === 'http://' + CMD_HOST) return true;
  if (_port && initiator === 'http://' + LOOPBACK_HOST + ':' + _port) return true;
  return false;
}

function isAllowedLocalCmdInitiator(ctx, details) {
  if (!details || typeof details !== 'object') return false;
  const wcId = Number(details.webContentsId);
  const cwc = ctx?.cmdChannelView?.webContents;
  if (cwc && !cwc.isDestroyed() && wcId === cwc.id) {
    return details.resourceType === 'mainFrame';
  }
  const pwc = ctx?.extPopupView?.webContents;
  if (pwc && !pwc.isDestroyed() && wcId === pwc.id) {
    return true;
  }
  const initiator = String(details.initiator || '').trim();
  if (initiator.toLowerCase().startsWith('chrome-extension://')) {
    if (findInstalledGatewayExtension(ctx, initiator)) {
      return true;
    }
  }
  if (details.resourceType === 'mainFrame' && wcId) {
    const tw = ctx?.winsByWcId?.get?.(wcId);
    if (tw && isMuseOwnTab(ctx, tw) && isAllowedGatewayNavOrigin(ctx, initiator)) {
      return true;
    }
  }
  // Explicitly reject regular web tabs and unknown origins
  return false;
}

function isLocalCmdLoopbackUrl(rawUrl) {
  if (!_port) return false;
  const s = String(rawUrl || '').trim();
  const base = 'http' + '://' + LOOPBACK_HOST + ':' + _port + '/__panvo_cmd/' + _nonce + '/';
  return s.startsWith(base);
}

function getLocalCmdRedirectUrl(rawUrl) {
  if (!_port || !isLocalCmdUrl(rawUrl)) return '';
  try {
    const u = new URL(String(rawUrl).trim());
    const pathname = u.pathname && u.pathname.startsWith('/') ? u.pathname : '/' + (u.pathname || '');
    return 'http' + '://' + LOOPBACK_HOST + ':' + _port + '/__panvo_cmd/' + _nonce + pathname + (u.search || '');
  } catch {
    return '';
  }
}

function validateLocalCmdOrigin(ctx, rawOrigin) {
  const origin = String(rawOrigin || '').trim().toLowerCase();
  if (!origin) return { allowed: true, originExt: null };
  if (!origin.startsWith('chrome-extension://')) {
    return { allowed: false, status: 403, message: 'Forbidden origin', originExt: null };
  }
  const originExt = findInstalledGatewayExtension(ctx, origin);
  if (!originExt) {
    return { allowed: false, status: 403, message: 'Forbidden extension origin', originExt: null };
  }
  return { allowed: true, originExt };
}

function startLocalCmdServer(ctx) {
  if (_server && _port) return Promise.resolve({ port: _port });
  if (_startPromise) return _startPromise;
  const prefix = '/__panvo_cmd/' + _nonce;
  _startPromise = new Promise((resolve) => {
    const srv = http.createServer(async (req, res) => {
      const host = String(req.headers.host || '').split(':')[0].toLowerCase();
      if (host !== LOOPBACK_HOST) {
        res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Forbidden host');
        return;
      }
      const originCheck = validateLocalCmdOrigin(ctx, req.headers.origin);
      if (!originCheck.allowed) {
        res.writeHead(originCheck.status || 403, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end(originCheck.message || 'Forbidden origin');
        return;
      }
      const originExt = originCheck.originExt;
      const fetchSite = String(req.headers['sec-fetch-site'] || '').trim().toLowerCase();
      if (fetchSite === 'cross-site') {
        res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Forbidden cross-site');
        return;
      }
      const fetchDest = String(req.headers['sec-fetch-dest'] || '').trim().toLowerCase();
      if (fetchDest && BLOCKED_FETCH_DESTS.has(fetchDest)) {
        res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Forbidden subresource');
        return;
      }
      const rawReqUrl = String(req.url || '/');
      if (rawReqUrl !== prefix && !rawReqUrl.startsWith(prefix + '/') && !rawReqUrl.startsWith(prefix + '?')) {
        res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Forbidden');
        return;
      }
      const rest = rawReqUrl.slice(prefix.length) || '/';
      const syntheticUrl = 'https' + '://' + CMD_HOST + (rest.startsWith('/') ? rest : '/' + rest);
      const t0 = Date.now();
      let result;
      try {
        result = await handleLocalCmd(ctx, syntheticUrl, { originExt });
      } catch (err) {
        result = {
          ...makeJsonPage(false, { ok: false, error: 'INTERNAL_ERROR', message: String(err?.message || err) }),
          summary: `[local-cmd] 内部错误: ${String(err?.message || err).slice(0, 80)}`,
        };
      }
      if (!result?.mcpAudited) {
        const auditClientId = originExt && !originExt.isMuse ? `ext_${originExt.id.toLowerCase().slice(0, 12)}` : 'ext_bridge';
        const auditClientName = originExt && !originExt.isMuse
          ? `${originExt.name || originExt.id.slice(0, 8)} (本地网关)`
          : 'AI 助理 (本地网关)';
        try {
          ctx.mcpManager?.recordBridgeAudit?.({
            clientId: auditClientId,
            clientName: auditClientName,
            winId: result.winId ?? ctx.focusedId ?? null,
            tool: result.auditTool || 'browser_navigate',
            summary: `[本地网关] ${result.summary}`,
            status: result.ok ? 'ok' : 'error',
            durationMs: Date.now() - t0,
          });
        } catch {}
      }

      const secHeaders = {
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
        'X-Frame-Options': 'DENY',
        'Content-Security-Policy': "frame-ancestors 'none'",
        'Referrer-Policy': 'no-referrer',
      };
      if (result.rawBuffer) {
        res.writeHead(result.ok ? 200 : 400, {
          ...secHeaders,
          'Content-Type': result.contentType || 'application/octet-stream',
          'Content-Length': result.rawBuffer.length,
        });
        res.end(result.rawBuffer);
        return;
      }
      res.writeHead(result.ok ? 200 : 400, {
        ...secHeaders,
        'Content-Type': 'text/html; charset=utf-8',
      });
      res.end(result.html || '');
    });
    srv.on('error', (err) => {
      console.warn('[local-cmd] server error:', err?.message || err);
      _startPromise = null;
      resolve({ port: 0, error: String(err?.message || err) });
    });
    srv.listen(0, LOOPBACK_HOST, () => {
      const addr = srv.address();
      _server = srv;
      _port = addr && typeof addr === 'object' ? addr.port : 0;
      if (typeof srv.unref === 'function') srv.unref();
      _startPromise = null;
      resolve({ port: _port });
    });
  });
  return _startPromise;
}

function stopLocalCmdServer() {
  if (!_server) return;
  try { _server.closeAllConnections?.(); } catch {}
  try { _server.close(); } catch {}
  _server = null;
  _port = 0;
  _startPromise = null;
}

function escHtml(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  }[c]));
}

function sanitizeDomain(raw) {
  const s = String(raw || '').trim().toLowerCase();
  if (!s) return '';
  let host = s;
  if (/^https?:\/\//i.test(host)) {
    try { host = new URL(host).hostname.toLowerCase(); } catch { return ''; }
  }
  host = host.replace(/^\.+|\.+$/g, '').split('/')[0].split('?')[0].split('#')[0].split(':')[0];
  if (!host || host.length > 253) return '';
  if (!/^[a-z0-9-]+(\.[a-z0-9-]+)*$/.test(host)) return '';
  return host;
}

function parseWhitelist(raw) {
  return [...new Set(
    String(raw || '')
      .split(/[,，\s]+/)
      .map((x) => sanitizeDomain(x))
      .filter(Boolean)
  )];
}

function sanitizeFontFamily(raw) {
  const s = String(raw || '').trim();
  if (!s) return '';
  if (s === 'system') return 'system';
  if (!/^[\w\u4e00-\u9fff\s,'"-]{1,80}$/.test(s)) return '';
  if (/[;{}<>\\/:()]/.test(s)) return '';
  return s;
}

function makeDataUrl(html) {
  return 'data:text/html;charset=utf-8,' + encodeURIComponent(html);
}

function makeJsonPage(ok, data, statusTitle) {
  const baseTitle = `Panvo Local Command & MCP Gateway [${getLocalCmdBootTag()}]`;
  const title = statusTitle ? `${baseTitle} - ${statusTitle}` : (ok ? `${baseTitle} (OK)` : `${baseTitle} (ERR)`);
  const payload = JSON.stringify(data, null, 2);
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escHtml(title)}</title><style>body{margin:0;padding:16px;font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;background:#f8fafc;color:#0f172a}pre{margin:0;padding:14px;border-radius:10px;background:#fff;border:1px solid #e2e8f0;white-space:pre-wrap;word-break:break-word;font-size:13px;line-height:1.5}@media(prefers-color-scheme:dark){body{background:#0f1117;color:#e2e8f0}pre{background:#161922;border-color:#262b38}}</style></head><body><pre>${escHtml(payload)}</pre></body></html>`;
  return {
    handled: true,
    ok: !!ok,
    title,
    data,
    html,
    dataUrl: makeDataUrl(html),
  };
}

function makeHtmlPage(title, bodyInner) {
  const html = `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escHtml(title)}</title><style>*{box-sizing:border-box}body{margin:0;padding:24px;font-family:-apple-system,BlinkMacSystemFont,"SF Pro Text","PingFang SC",sans-serif;background:#f5f7fb;color:#0f172a;line-height:1.55}.card{max-width:780px;margin:0 auto;background:#fff;border:1px solid rgba(15,23,42,.1);border-radius:16px;padding:22px 24px;box-shadow:0 6px 24px rgba(15,23,42,.06)}h1{font-size:19px;margin:0 0 6px}h2{font-size:14px;margin:18px 0 8px;color:#334155}.sub{font-size:12.5px;color:#64748b;margin:0 0 16px}table{width:100%;border-collapse:collapse;font-size:13px}td,th{padding:8px 10px;border-bottom:1px solid rgba(15,23,42,.07);text-align:left;vertical-align:top}code{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:12px;background:rgba(15,23,42,.05);padding:2px 6px;border-radius:6px}.btns{display:flex;gap:8px;flex-wrap:wrap;margin:8px 0 4px}a.btn{display:inline-block;padding:6px 12px;border-radius:8px;font-size:12.5px;text-decoration:none;background:#eff6ff;color:#1d4ed8;border:1px solid rgba(37,99,235,.18)}a.btn:hover{background:#dbeafe}.tag{display:inline-block;padding:2px 8px;border-radius:99px;font-size:11.5px;background:rgba(15,23,42,.06);margin:2px 4px 2px 0}@media(prefers-color-scheme:dark){body{background:#12141a;color:#e2e8f0}.card{background:#1b1e27;border-color:rgba(255,255,255,.1)}h2{color:#cbd5e1}.sub{color:#94a3b8}td,th{border-bottom-color:rgba(255,255,255,.08)}code{background:rgba(255,255,255,.08)}a.btn{background:rgba(59,130,246,.16);color:#93c5fd;border-color:rgba(59,130,246,.3)}a.btn:hover{background:rgba(59,130,246,.24)}.tag{background:rgba(255,255,255,.09)}}</style></head><body><div class="card">${bodyInner}</div></body></html>`;
  return {
    handled: true,
    ok: true,
    title,
    data: null,
    html,
    dataUrl: makeDataUrl(html),
  };
}

function getProfileName(ctx, profileId) {
  if (!profileId) return '默认';
  const hit = (ctx.store?.profiles || []).find((p) => p && p.id === profileId);
  return hit?.name || profileId;
}

function resolveCmdAssistant(ctx, opts = {}) {
  const extId = opts?.originExt?.id || ctx?.extPopupMeta?.extId || '';
  if (typeof ctx.resolveAssistantContext === 'function') {
    return ctx.resolveAssistantContext(extId);
  }
  const profileId = ctx.getMuseProfileId?.() || 'muse';
  const profObj = (ctx.store?.profiles || []).find(p => p && p.id === profileId) || null;
  return {
    extensionId: extId,
    name: profObj?.name || 'AI 助理',
    isMuse: !extId,
    profileId,
    partition: profObj?.partition || ('persist:cayo_prof_' + profileId),
    ownerClientId: profObj?.ownerClientId || 'muse',
    color: profObj?.color || '#af52de',
    useIsolatedContainer: true,
    enabled: true,
  };
}

function isMuseOwnTab(ctx, tw, asstCtx = null) {
  if (!tw || tw._closed || tw.incognito) return false;
  const wc = tw.view?.webContents;
  if (!wc || wc.isDestroyed()) return false;
  const ownProfileIds = new Set();
  const ownClientIds = new Set(['muse']);
  const primaryPid = asstCtx?.profileId || ctx.getMuseProfileId?.() || 'muse';
  if (primaryPid) ownProfileIds.add(primaryPid);
  if (asstCtx?.ownerClientId) ownClientIds.add(asstCtx.ownerClientId);
  const cfg = ctx.getMuseConfig?.() || {};
  const list = Array.isArray(cfg.assistants) ? cfg.assistants : [];
  for (const a of list) {
    if (a?.profileId) ownProfileIds.add(a.profileId);
  }
  for (const p of (ctx.store?.profiles || [])) {
    if (p && ownProfileIds.has(p.id) && p.ownerClientId) ownClientIds.add(p.ownerClientId);
  }
  if (tw.aiOwnerClientId && !ownClientIds.has(tw.aiOwnerClientId)) return false;
  return Boolean((tw.aiOwnerClientId && ownClientIds.has(tw.aiOwnerClientId)) || (tw.profileId && ownProfileIds.has(tw.profileId)));
}

function isMuseOrAiTab(ctx, tw) {
  if (!tw || tw._closed || tw.incognito) return false;
  const wc = tw.view?.webContents;
  if (!wc || wc.isDestroyed()) return false;
  return !!(isMuseOwnTab(ctx, tw) || tw.aiManaged);
}

function getTabOwnerLabel(t) {
  return String(t?.aiOwnerClientName || t?.aiOwnerClientId || '其他 AI');
}

function getTargetIdParam(params) {
  if (!params || typeof params.get !== 'function') return null;
  return params.get('id') ?? params.get('winId') ?? params.get('index');
}

function isTabPrivacyLocked(ctx, id, t) {
  if (!t) return false;
  return !!(t.humanTakeover || t.privacyLocked || ctx?.mcpManager?.hasPendingTakeover?.(id));
}

function isGatewayTabEntry(tw) {
  if (!tw) return false;
  if (tw.hiddenGateway) return true;
  if (isLocalCmdUrl(tw.url) || isLocalCmdLoopbackUrl(tw.url)) return true;
  try {
    const wc = tw.view?.webContents;
    const liveUrl = wc && !wc.isDestroyed() ? (wc.getURL?.() || '') : '';
    if (liveUrl && (isLocalCmdUrl(liveUrl) || isLocalCmdLoopbackUrl(liveUrl))) return true;
  } catch {}
  return false;
}

function listOpenTabs(ctx) {
  const tabs = [];
  for (const [id, t] of ctx.wins.entries()) {
    if (!isMuseOrAiTab(ctx, t) || isGatewayTabEntry(t)) continue;
    const wc = t.view.webContents;
    const own = isMuseOwnTab(ctx, t);
    tabs.push({
      id,
      title: String(t.title || wc.getTitle() || '').slice(0, 120),
      url: String(t.url || wc.getURL() || '').slice(0, 300),
      focused: ctx.focusedId === id,
      profileId: t.profileId || '',
      container: getProfileName(ctx, t.profileId),
      aiManaged: !!t.aiManaged,
      owner: own ? 'Muse' : getTabOwnerLabel(t),
      crossContainer: !own,
      access: own ? 'read_write' : 'read_only',
      location: t.aiLocation || (t.aiPip ? 'pip' : 'desktop'),
      privacyLocked: isTabPrivacyLocked(ctx, id, t),
    });
  }
  return tabs;
}

function compactOpenTabs(ctx) {
  if (!ctx?.wins) return [];
  return listOpenTabs(ctx).map((t) => ({
    id: t.id,
    title: t.title,
    url: t.url,
    focused: t.focused,
    container: t.container,
    owner: t.owner,
    crossContainer: t.crossContainer,
    access: t.access,
    location: t.location,
    privacyLocked: t.privacyLocked,
  }));
}

function resolveTargetTab(ctx, idParam) {
  const hasExplicitId = idParam !== null && idParam !== undefined && String(idParam).trim() !== '';
  let id = hasExplicitId ? Number(idParam) : null;
  let t = hasExplicitId && Number.isFinite(id) ? ctx.wins.get(id) : null;
  if (hasExplicitId && t && isGatewayTabEntry(t)) {
    return { error: 'TAB_NOT_FOUND', id };
  }
  if (hasExplicitId && t && !t._closed && !t.incognito && !isMuseOrAiTab(ctx, t)) {
    return { error: 'FORBIDDEN_PERSONAL_WINDOW', id, message: '仅允许访问 AI 隔离容器内的窗口，禁止跨容器访问个人窗口' };
  }
  if (!hasExplicitId) {
    if (_lastMuseWinId != null && isMuseOwnTab(ctx, ctx.wins.get(_lastMuseWinId)) && !isGatewayTabEntry(ctx.wins.get(_lastMuseWinId))) {
      id = _lastMuseWinId;
      t = ctx.wins.get(id);
    }
    if (!t) {
      const focused = Number.isFinite(Number(ctx.focusedId)) ? ctx.wins.get(Number(ctx.focusedId)) : null;
      if (isMuseOwnTab(ctx, focused) && !isGatewayTabEntry(focused)) {
        id = Number(ctx.focusedId);
        t = focused;
      }
    }
    if (!t) {
      const entries = [...ctx.wins.entries()].reverse();
      const museHit = entries.find(([, tw]) => isMuseOwnTab(ctx, tw) && !isGatewayTabEntry(tw));
      const aiHit = museHit || entries.find(([, tw]) => isMuseOrAiTab(ctx, tw) && !isGatewayTabEntry(tw));
      if (aiHit) {
        id = aiHit[0];
        t = aiHit[1];
      }
    }
  }
  if (!t || t._closed || t.incognito || !isMuseOrAiTab(ctx, t) || isGatewayTabEntry(t)) return { error: 'TAB_NOT_FOUND', id };
  if (isTabPrivacyLocked(ctx, id, t)) return { error: 'PRIVACY_LOCKED', id, message: '该窗口处于隐私锁/人工接管状态，已拒绝 AI 读取与操作' };
  const wc = t.view?.webContents;
  if (!wc || wc.isDestroyed()) return { error: 'WEBCONTENTS_DESTROYED', id };
  const own = isMuseOwnTab(ctx, t);
  return { id, t, wc, crossContainer: !own, owner: own ? 'Muse' : getTabOwnerLabel(t) };
}

async function checkBridgePerm(ctx, method, winId, summary, opts = {}) {
  const forceAsk = !!opts.forceAsk;
  const crossContainerOwner = String(opts.crossContainerOwner || '');
  const asstCtx = opts.asstCtx || null;
  const toolName = String(opts.toolName || '');
  if (typeof ctx.checkMuseCdpPermission === 'function') {
    return await ctx.checkMuseCdpPermission({
      method,
      toolName,
      winId,
      summary,
      clientId: asstCtx?.ownerClientId || 'ext_bridge',
      clientName: `${asstCtx?.name || 'AI 助理'} (本地网关)`,
      profileId: asstCtx?.profileId || '',
      extensionId: asstCtx?.extensionId || '',
      forceAsk,
      crossContainerOwner,
    });
  }
  if (forceAsk) {
    return {
      allowed: false,
      reason: `FORBIDDEN_CROSS_CONTAINER: 跨容器操作「${crossContainerOwner || '其他 AI'}」窗口需要用户弹窗确认`,
    };
  }
  return { allowed: true };
}

async function checkTargetWritePerm(ctx, target, method, summary, auditTool, routePath, asstCtx = null, extraOpts = null) {
  const cross = !!target?.crossContainer;
  const forceAsk = cross || Boolean(extraOpts?.forceAsk);
  const owner = target?.owner || '其他 AI';
  const callerName = asstCtx?.name || 'AI 助理';
  const effectiveSummary = cross
    ? `${callerName} 请求跨容器操作「${owner}」的窗口 #${target.id}：${summary}`
    : summary;
  const perm = await checkBridgePerm(
    ctx,
    method,
    target.id,
    effectiveSummary,
    { forceAsk, crossContainerOwner: cross ? owner : '', asstCtx, toolName: auditTool },
  );
  if (!perm.allowed) {
    return {
      denied: true,
      response: {
        ...makeJsonPage(false, {
          ok: false,
          error: cross ? 'CROSS_CONTAINER_DENIED' : 'PERMISSION_DENIED',
          id: target.id,
          ...(cross ? { owner, crossContainer: true } : {}),
          reason: perm.reason,
        }),
        winId: target.id,
        auditTool,
        summary: `[local-cmd] ${routePath} ${cross ? '跨容器操作被拒绝' : '被拒绝'}`,
      },
    };
  }
  return { denied: false };
}

function resolveMuseContainerId(ctx, containerParam, asstCtx = null) {
  // 始终强制使用对应 AI 助理的独立隔离容器，防止通过 container=default 逃逸到用户主会话
  void containerParam;
  if (asstCtx?.profileId) return asstCtx.profileId;
  return ctx.getMuseProfileId?.(asstCtx?.extensionId || '') || 'muse';
}

function validateHttpUrl(raw) {
  const s = String(raw || '').trim();
  if (!s || !/^https?:\/\//i.test(s)) return '';
  try {
    const u = new URL(s);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return '';
    return u.href;
  } catch {
    return '';
  }
}

function withCmdTimeout(promise, ms, fallbackValue = null) {
  let timer = null;
  return Promise.race([
    Promise.resolve(promise).catch(() => fallbackValue),
    new Promise((resolve) => {
      timer = setTimeout(() => resolve(fallbackValue), ms);
      if (timer.unref) timer.unref();
    }),
  ]).finally(() => { if (timer) clearTimeout(timer); });
}

const SNAPSHOT_TIMEOUT_SENTINEL = Symbol('snapshot_timeout');

const PAGE_NOISE_LINE_PATTERNS = [
  /(?:京|沪|粤|浙|苏|川|鲁|鄂|闽|湘|冀|豫|皖|津|渝|黑|吉|辽|晋|陕|甘|青|琼|贵|云|桂|宁|蒙|新|藏)ICP备\s*\d+/i,
  /(?:公网安备|网公安备)\s*\d+/i,
  /(?:网络文化经营许可证|信息网络传播视听节目许可证|广播电视节目制作经营许可证|增值电信业务经营许可证|互联网宗教信息服务许可证|电子营业执照|人服证字)/,
  /(?:违法和不良信息举报|网络谣言曝光台|网上有害信息举报|算法推荐专项举报|体育饭圈专项举报|feedback@douyin\.com|400-140-2108)/i,
  /^(?:广告投放|用户服务协议|隐私政策|账号找回|联系我们|加入我们|友情链接|站点地图|下载抖音|抖音电商|暂时没有更多了|关于我们|版权声明|侵权投诉)(?:\s*[|｜·]\s*(?:广告投放|用户服务协议|隐私政策|账号找回|联系我们|加入我们|友情链接|站点地图|下载抖音|抖音电商|网上有害信息举报|关于我们|版权声明|侵权投诉))*$/,
  /^(?:©|Copyright)\s*\d{4}/i,
];

function isPageNoiseLine(line) {
  if (!line) return true;
  for (const re of PAGE_NOISE_LINE_PATTERNS) {
    if (re.test(line)) return true;
  }
  // 过滤门户/短视频站点底部的 SEO 热门词条与长串话题堆砌
  if (/^热门[:：]/.test(line) && (line.length > 80 || (line.match(/#/g) || []).length >= 2)) {
    return true;
  }
  return false;
}

function cleanExtractedText(rawText, { maxChars = 1200 } = {}) {
  const lines = String(rawText || '').replace(/\r\n?/g, '\n').split('\n');
  const kept = [];
  let prev = '';
  for (const rawLine of lines) {
    const line = rawLine.replace(/[ \t]+/g, ' ').trim();
    if (!line) {
      if (kept.length && kept[kept.length - 1] !== '') kept.push('');
      continue;
    }
    if (isPageNoiseLine(line)) continue;
    if (line === prev) continue;
    kept.push(line);
    prev = line;
  }
  while (kept.length && kept[kept.length - 1] === '') kept.pop();
  const cleaned = kept.join('\n').replace(/\n{3,}/g, '\n\n').trim();
  const limit = Math.max(0, Number(maxChars) || 0);
  return {
    text: limit > 0 ? cleaned.slice(0, limit) : '',
    totalLength: cleaned.length,
  };
}

function buildDomSummaryExpr({ extractText = true, raw = false } = {}) {
  return `(() => {
    const title = document.title || '';
    const url = location.href || '';
    const metaDesc = document.querySelector('meta[name="description"]')?.content || '';
    const headings = [...document.querySelectorAll('h1,h2,h3')].slice(0, 12)
      .map(el => (el.innerText || '').trim()).filter(Boolean);
    let rawText = '';
    if (${extractText ? 'true' : 'false'}) {
      if (${raw ? 'true' : 'false'}) {
        rawText = (document.body?.innerText || '').trim();
      } else {
        const HUD_SEL = '#__panvo_muse_hud,[data-panvo-hud]';
        const modalEls = [...document.querySelectorAll('dialog[open], [role="dialog"][aria-modal="true"], [role="alertdialog"], [role="dialog"]')]
          .filter(m => {
            if (m.closest && m.closest(HUD_SEL)) return false;
            const r = m.getBoundingClientRect();
            const cs = window.getComputedStyle(m);
            return r.width >= 120 && r.height >= 80 && cs.display !== 'none' && cs.visibility !== 'hidden' && cs.opacity !== '0';
          });
        const mainEl = document.querySelector('main, article, [role="main"]');
        const mainTextLen = mainEl ? ((mainEl.innerText || '').trim().length) : 0;
        const root = modalEls.length ? modalEls[modalEls.length - 1] : (mainTextLen >= 40 ? mainEl : document.body);
        const excludeSel = modalEls.length
          ? 'script,style,noscript,template,svg,#__panvo_muse_hud,[data-panvo-hud],[aria-hidden="true"]'
          : 'footer,nav,aside,[role="contentinfo"],[role="navigation"],[role="banner"],script,style,noscript,template,svg,#__panvo_muse_hud,[data-panvo-hud],[aria-hidden="true"]';
        if (root && typeof document.createTreeWalker === 'function') {
          const parts = [];
          const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
          let node;
          let lastBlock = null;
          while ((node = walker.nextNode())) {
            const txt = (node.nodeValue || '').replace(/\\s+/g, ' ').trim();
            if (!txt) continue;
            const el = node.parentElement;
            if (!el) continue;
            if (el !== root && el.closest && el.closest(excludeSel)) continue;
            const cs = window.getComputedStyle(el);
            if (cs.display === 'none' || cs.visibility === 'hidden' || cs.opacity === '0') continue;
            const block = el.closest ? (el.closest('p,div,li,h1,h2,h3,h4,h5,h6,section,article,tr,dt,dd,blockquote') || el) : el;
            if (parts.length && block !== lastBlock) parts.push('\\n');
            else if (parts.length) parts.push(' ');
            parts.push(txt);
            lastBlock = block;
          }
          rawText = parts.join('').trim();
        }
        if (!rawText && root) rawText = (root.innerText || '').trim();
      }
    }
    return {
      title: title.slice(0, 200),
      url: url.slice(0, 500),
      description: metaDesc.slice(0, 240),
      headings,
      rawText,
    };
  })()`;
}

function parseBoolParam(val, defaultVal) {
  if (val === null || val === undefined || val === '') return defaultVal;
  const s = String(val).trim().toLowerCase();
  if (s === '0' || s === 'false' || s === 'no') return false;
  if (s === '1' || s === 'true' || s === 'yes') return true;
  return defaultVal;
}

async function capturePageSnapshot(wc, id, optsOrMaxChars = {}, extraOpts = {}) {
  const baseOpts = (optsOrMaxChars && typeof optsOrMaxChars === 'object')
    ? optsOrMaxChars
    : { maxChars: optsOrMaxChars };
  const opts = { ...baseOpts, ...(extraOpts && typeof extraOpts === 'object' ? extraOpts : {}) };
  const limit = Math.max(1000, Math.min(40000, Number(opts.maxChars) || 4500));
  const maxNodes = Math.max(20, Math.min(400, Number(opts.maxNodes) || 140));
  const query = opts.query ? String(opts.query).trim() : '';
  const selector = opts.selector ? String(opts.selector).trim() : '';
  const interactiveOnly = opts.interactiveOnly !== undefined ? Boolean(opts.interactiveOnly) : true;
  const viewportOnly = opts.viewportOnly !== undefined ? Boolean(opts.viewportOnly) : true;
  const axTimeoutMs = Math.max(200, Number(opts.axTimeoutMs) || 4500);
  const domTimeoutMs = Math.max(200, Number(opts.domTimeoutMs) || 3000);
  // query 定位场景默认不附带页面正文；常规快照默认返回精简降噪摘要（最多 1200 字），显式 includeText=1 返回完整限额，includeText=0 跳过
  const textMode = opts.includeText === true
    ? 'full'
    : (opts.includeText === false ? 'none' : (query ? 'none' : 'summary'));
  const textLimit = textMode === 'full' ? limit : (textMode === 'summary' ? Math.min(limit, 1200) : 0);

  const cdpBlocked = shouldDetachDebuggerForUrl(typeof wc.getURL === 'function' ? wc.getURL() : '');
  let axText = '';
  let refCount = 0;
  let refMap = null;
  let scopedToModal = false;
  let axTimedOut = false;
  if (!cdpBlocked) {
    try {
      if (wc.debugger && !wc.debugger.isAttached()) wc.debugger.attach('1.3');
      const cdpSend = wc.debugger ? ((m, p) => wc.debugger.sendCommand(m, p || {})) : null;
      const axSnap = await withCmdTimeout(
        withMuseHudHidden(wc, () => captureAxSnapshot(wc, cdpSend, {
          maxNodes,
          interactiveOnly,
          viewportOnly,
          query,
          selector,
          includeText: false,
          focusModal: true,
          hudAlreadyHidden: true,
          axTimeoutMs: Math.min(2500, axTimeoutMs),
        })),
        axTimeoutMs,
        SNAPSHOT_TIMEOUT_SENTINEL,
      );
      if (axSnap === SNAPSHOT_TIMEOUT_SENTINEL) {
        axTimedOut = true;
      } else {
        const snapTreeText = axSnap && (axSnap.treeText || axSnap.text);
        if (snapTreeText) {
          axText = snapTreeText;
          refCount = axSnap.refMap ? axSnap.refMap.size : 0;
          refMap = axSnap.refMap || null;
          scopedToModal = !!axSnap.scopedToModal;
          if (refMap) _cmdRefMaps.set(id, refMap);
        }
      }
    } catch {}
  }

  let domSummary = null;
  let domTimedOut = false;
  try {
    const domRes = await withCmdTimeout(
      wc.executeJavaScript(
        buildDomSummaryExpr({ extractText: textLimit > 0, raw: false }),
        false
      ),
      domTimeoutMs,
      SNAPSHOT_TIMEOUT_SENTINEL,
    );
    if (domRes === SNAPSHOT_TIMEOUT_SENTINEL) domTimedOut = true;
    else domSummary = domRes;
  } catch {}

  const cleaned = textLimit > 0
    ? cleanExtractedText(domSummary?.rawText || '', { maxChars: textLimit })
    : { text: '', totalLength: 0 };

  const timedOut = axTimedOut || domTimedOut;
  return {
    ok: true,
    id,
    title: domSummary?.title || (typeof wc.getTitle === 'function' ? wc.getTitle() : '') || '',
    url: domSummary?.url || (typeof wc.getURL === 'function' ? wc.getURL() : '') || '',
    description: domSummary?.description || '',
    headings: domSummary?.headings || [],
    refCount,
    ...(scopedToModal ? { scopedToModal: true } : {}),
    axTree: axText.slice(0, limit),
    text: cleaned.text,
    textLength: cleaned.totalLength,
    ...(cdpBlocked
      ? { cdpBlocked: true, warning: '当前页面为反自动化验证或高风险登录页，已自动跳过 CDP 附加，仅返回 DOM 摘要（如需操作请调用 /page/takeover）' }
      : (timedOut ? { partial: true, warning: '页面主线程繁忙，已快速返回部分快照（可改用 /page/screenshot 查看画面）' } : {})),
  };
}

async function resolveClickTarget(wc, id, { ref, selector, text, x, y }) {
  const numX = Number(x);
  const numY = Number(y);
  if (x !== null && x !== '' && y !== null && y !== '' && Number.isFinite(numX) && Number.isFinite(numY)) {
    return { x: Math.round(numX), y: Math.round(numY), via: 'coords' };
  }
  if (ref) {
    const cleanRef = String(ref).replace(/^@/, '').trim();
    const map = _cmdRefMaps.get(id);
    const entry = map?.get(cleanRef) || map?.get('@' + cleanRef);
    if (entry && !shouldDetachDebuggerForUrl(typeof wc.getURL === 'function' ? wc.getURL() : '')) {
      try {
        if (!wc.debugger.isAttached()) wc.debugger.attach('1.3');
        const pt = await resolveRefPoint(wc, (m, p) => wc.debugger.sendCommand(m, p || {}), entry);
        if (pt && Number.isFinite(pt.x) && Number.isFinite(pt.y)) {
          return {
            x: Math.round(pt.x),
            y: Math.round(pt.y),
            via: 'ref:' + cleanRef,
            tag: entry.tag ? String(entry.tag).toUpperCase() : undefined,
            role: entry.role,
            ariaPressed: entry.pressed,
            ariaSelected: entry.selected,
          };
        }
      } catch {}
    }
  }
  if (selector || text) {
    const selJson = JSON.stringify(String(selector || ''));
    const txtJson = JSON.stringify(String(text || ''));
    const pt = await wc.executeJavaScript(`(() => {
      const INTERACTIVE_TAGS = new Set(['A', 'BUTTON', 'INPUT', 'TEXTAREA', 'SELECT', 'LABEL']);
      const INTERACTIVE_ROLES = new Set(['button', 'link', 'tab', 'checkbox', 'radio', 'switch', 'menuitem', 'option', 'combobox']);
      const GENERIC_CONTAINERS = new Set(['DIV', 'SECTION', 'MAIN', 'ARTICLE', 'ASIDE', 'HEADER', 'FOOTER', 'BODY', 'HTML', 'UL', 'OL']);
      const isVisible = (n) => {
        if (!n || (n.closest && n.closest('#__panvo_muse_hud,[data-panvo-hud]'))) return false;
        const r = n.getBoundingClientRect();
        if (r.width <= 2 || r.height <= 2) return false;
        try {
          const cs = getComputedStyle(n);
          if (cs.display === 'none' || cs.visibility === 'hidden' || parseFloat(cs.opacity) <= 0.01) return false;
        } catch {}
        return true;
      };
      const isClickableEl = (n) => {
        if (!n || !n.tagName) return false;
        const tag = n.tagName.toUpperCase();
        if (tag === 'A' && n.hasAttribute('href')) return true;
        if (INTERACTIVE_TAGS.has(tag)) return true;
        const role = (n.getAttribute('role') || '').toLowerCase();
        if (INTERACTIVE_ROLES.has(role)) return true;
        const ti = n.getAttribute('tabindex');
        if (ti !== null && ti !== '' && Number(ti) >= 0) return true;
        if (typeof n.onclick === 'function' || n.hasAttribute('onclick')) return true;
        try {
          if (getComputedStyle(n).cursor === 'pointer') return true;
        } catch {}
        return false;
      };
      const findClickableAncestor = (n) => {
        const vpArea = Math.max(1, (window.innerWidth || 1280) * (window.innerHeight || 800));
        let cur = n;
        let hops = 0;
        while (cur && cur.tagName && hops < 6) {
          const tag = cur.tagName.toUpperCase();
          if (tag === 'BODY' || tag === 'HTML') break;
          if (isClickableEl(cur)) {
            const r = cur.getBoundingClientRect();
            if (hops === 0 || (r.width * r.height) <= vpArea * 0.45) return cur;
          }
          cur = cur.parentElement;
          hops++;
        }
        return null;
      };
      const getLabelText = (n) => (
        n.getAttribute('aria-label')
        || n.getAttribute('title')
        || n.getAttribute('placeholder')
        || n.innerText
        || n.textContent
        || ''
      ).replace(/\s+/g, ' ').trim();
      let el = null;
      let matchedEl = null;
      const sel = ${selJson};
      const txt = ${txtJson};
      if (sel) { try { el = document.querySelector(sel); matchedEl = el; } catch {} }
      if (!el && txt) {
        const txtLower = txt.toLowerCase();
        const all = document.querySelectorAll('button,a,[role="button"],[role="link"],[role="tab"],[role="checkbox"],[role="switch"],input,textarea,select,[tabindex],label,span,p,div');
        let best = null;
        let bestScore = -Infinity;
        for (const n of all) {
          if (!isVisible(n)) continue;
          const rawTxt = getLabelText(n);
          if (!rawTxt) continue;
          const tLower = rawTxt.toLowerCase();
          if (!tLower.includes(txtLower)) continue;
          const r = n.getBoundingClientRect();
          const area = Math.max(1, r.width * r.height);
          const exact = tLower === txtLower;
          const clickable = isClickableEl(n);
          const tag = n.tagName.toUpperCase();
          const isGeneric = GENERIC_CONTAINERS.has(tag);
          let depth = 0;
          for (let p = n.parentElement; p && depth < 30; p = p.parentElement) depth++;
          const score = (exact ? 100000 : 0)
            + (clickable ? 20000 : 0)
            + (!isGeneric ? 5000 : 0)
            + Math.max(0, 2000 - Math.min(2000, rawTxt.length * 40))
            + depth * 25
            - Math.log10(area) * 1500;
          if (score > bestScore) {
            bestScore = score;
            best = n;
          }
        }
        if (best) {
          matchedEl = best;
          el = findClickableAncestor(best) || best;
        }
      } else if (el && !isClickableEl(el)) {
        el = findClickableAncestor(el) || el;
      }
      if (!el) return null;
      try { el.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' }); } catch {}
      const r = el.getBoundingClientRect();
      const resolvedTag = el.tagName.toUpperCase();
      const clickable = isClickableEl(el);
      const isContainerWarning = !clickable && GENERIC_CONTAINERS.has(resolvedTag);
      return {
        x: Math.round(r.left + r.width / 2),
        y: Math.round(r.top + r.height / 2),
        tag: resolvedTag,
        matchedTag: matchedEl ? matchedEl.tagName.toUpperCase() : resolvedTag,
        clickable,
        isContainerWarning,
        matchedText: (matchedEl ? getLabelText(matchedEl) : getLabelText(el)).slice(0, 80),
        role: el.getAttribute('role') || undefined,
        ariaPressed: el.getAttribute('aria-pressed') ?? undefined,
        ariaSelected: el.getAttribute('aria-selected') ?? undefined,
      };
    })()`, false).catch(() => null);
    if (pt && Number.isFinite(pt.x) && Number.isFinite(pt.y)) {
      return { ...pt, via: selector ? 'selector' : 'text' };
    }
  }
  return null;
}

async function capturePageFingerprint(wc, x = null, y = null) {
  if (!wc || wc.isDestroyed()) return null;
  const hasPt = Number.isFinite(Number(x)) && Number.isFinite(Number(y));
  const px = hasPt ? Math.round(Number(x)) : -1;
  const py = hasPt ? Math.round(Number(y)) : -1;
  return await wc.executeJavaScript(`(() => {
    const dialogs = document.querySelectorAll('dialog[open],[role="dialog"],[role="alertdialog"],[aria-modal="true"]');
    let dialogCount = 0;
    for (const d of dialogs) {
      if (d.closest && d.closest('#__panvo_muse_hud,[data-panvo-hud]')) continue;
      const r = d.getBoundingClientRect();
      if (r.width > 20 && r.height > 20) dialogCount++;
    }
    const bodyText = (document.body?.innerText || '').trim();
    let target = null;
    if (${hasPt ? 'true' : 'false'}) {
      const raw = document.elementFromPoint(${px}, ${py});
      const el = raw && raw.closest ? (raw.closest('button,a,[role="button"],[role="tab"],[role="checkbox"],[role="switch"],input,textarea,select') || raw) : raw;
      if (el && el.tagName) {
        target = {
          tag: el.tagName.toUpperCase(),
          ariaPressed: el.getAttribute('aria-pressed') ?? null,
          ariaSelected: el.getAttribute('aria-selected') ?? null,
          ariaChecked: el.getAttribute('aria-checked') ?? null,
          ariaExpanded: el.getAttribute('aria-expanded') ?? null,
          dataState: el.getAttribute('data-state') ?? el.getAttribute('data-e2e') ?? null,
          className: String(el.className || '').slice(0, 80),
          text: String(el.innerText || el.textContent || el.getAttribute('aria-label') || '').replace(/\s+/g, ' ').trim().slice(0, 60),
        };
      }
    }
    return {
      url: String(location.href || ''),
      title: String(document.title || ''),
      bodyTextLen: bodyText.length,
      domNodeCount: document.getElementsByTagName('*').length,
      dialogCount,
      target,
    };
  })()`, false).catch(() => null);
}

function diffPageFingerprints(before, after) {
  const changes = [];
  if (!before || !after) return { changed: false, changes };
  if (before.url !== after.url) changes.push('url');
  if (before.title !== after.title) changes.push('title');
  if (before.dialogCount !== after.dialogCount) changes.push('dialogCount');
  if (before.domNodeCount !== after.domNodeCount) changes.push('domNodeCount');
  if (before.bodyTextLen !== after.bodyTextLen) changes.push('bodyTextLen');
  const bt = before.target;
  const at = after.target;
  if (bt && at) {
    if (bt.ariaPressed !== at.ariaPressed) changes.push('target.ariaPressed');
    if (bt.ariaSelected !== at.ariaSelected) changes.push('target.ariaSelected');
    if (bt.ariaChecked !== at.ariaChecked) changes.push('target.ariaChecked');
    if (bt.ariaExpanded !== at.ariaExpanded) changes.push('target.ariaExpanded');
    if (bt.dataState !== at.dataState) changes.push('target.dataState');
    if (bt.className !== at.className) changes.push('target.className');
    if (bt.text !== at.text) changes.push('target.text');
  } else if (!!bt !== !!at) {
    changes.push('target');
  }
  return { changed: changes.length > 0, changes };
}

function mapMcpToolToMuseCdpMethod(toolName) {
  const n = String(toolName || '').trim();
  if (n === 'browser_screenshot') return 'Page.captureScreenshot';
  if (n === 'browser_navigate' || n === 'browser_open' || n === 'browser_go_back' || n === 'browser_go_forward' || n === 'browser_reload') {
    return 'Page.navigate';
  }
  if (n === 'browser_intercept_network') return 'Fetch.enable';
  if (n === 'browser_get_network') return 'Network.enable';
  if (n === 'browser_eval') return 'Runtime.evaluate';
  if (WRITE_TOOLS.has(n)) return 'Input.dispatchMouseEvent';
  return 'DOM.getDocument';
}

function buildDocsPage(ctx) {
  const mcpCount = Array.isArray(ctx?.mcpManager?.TOOL_DEFINITIONS) ? ctx.mcpManager.TOOL_DEFINITIONS.length : 32;
  const openTabs = compactOpenTabs(ctx);
  const quickstart = [
    '1) Read pages via /page/snapshot?id=<winId> (AX tree + @eN refs); use /page/screenshot?id=<winId> as visual fallback on video/SPA pages.',
    '2) Manage tabs/workspaces via /tab/list, /tab/open?url=..., /tab/close?id=..., /workspace/open (defaults to isolated "Muse" container).',
    '3) Interact via /page/click, /page/type, /page/key (write actions prompt user confirmation in Panvo); combine multi-step calls via /batch?steps=[...].',
    `4) Call all ${mcpCount} Panvo MCP tools via /mcp/tools & /mcp/call, and browser settings via /settings/*; keep this Gateway tab attached.`,
  ];
  const manifest = {
    service: 'panvo-local-cmd',
    host: CMD_HOST,
    security: 'strict-initiator-check + muse-isolated-container + write-confirm',
    routing: 'Gateway-first multi-tab dispatcher: stay attached to this Gateway page and pass ?id=<winId> to target any open website below, call /settings/* for browser settings, or combine multiple commands into a single navigation via /batch?steps=[...].',
    quickstart,
    defaultContainer: ctx?.getMuseProfileId?.() || 'muse',
    activeWinId: _lastMuseWinId || (openTabs.find((t) => t.focused)?.id ?? openTabs[0]?.id ?? null),
    openTabs,
    routes: [
      { path: '/ping', tier: 'core', params: {}, desc: '连通性检测' },
      { path: '/batch', tier: 'core', params: { steps: 'JSON array e.g. ["/ping","/tab/list"] (max 12)', stopOnError: '0|1 (default 0)' }, desc: '单次导航顺序批量执行多条网关指令（steps 须为 JSON 数组）' },
      { path: '/page/snapshot', tier: 'read', params: { id: 'optional winId', query: 'optional filter', selector: 'optional CSS', interactiveOnly: '1(default)|0', viewportOnly: '1(default)|0', includeText: 'summary(default)|0|1', maxNodes: '20..400 (default 140)', maxChars: '1000..40000 (default 4500)' }, desc: '获取窗口无障碍树 (@eN 引用，默认交互+视口内) 与降噪正文摘要' },
      { path: '/page/screenshot', tier: 'read', params: { id: 'optional winId', format: 'jpeg|png', raw: '0|1' }, desc: '窗口截图兜底（内嵌图片 + 元数据）' },
      { path: '/page/read', tier: 'read', params: { id: 'optional winId', maxChars: '1000..40000 (default 12000)', raw: '0(default, cleaned)|1' }, desc: '读取页面主内容区降噪正文与标题' },
      { path: '/tab/list', tier: 'window', params: {}, desc: '列出打开的窗口及所属隔离容器' },
      { path: '/tab/open', tier: 'window', params: { url: 'required http/https', container: 'muse(default)|default' }, desc: '在 Muse 隔离容器中新建窗口' },
      { path: '/tab/close', tier: 'window', params: { id: 'required winId' }, desc: '关闭指定窗口' },
      { path: '/tab/switch', tier: 'window', params: { id: 'required winId' }, desc: '切换到指定窗口' },
      { path: '/tab/location', tier: 'window', params: { id: 'optional winId', location: 'drawer|desktop' }, desc: '将窗口移入侧边抽屉（drawer）或固定到桌面（desktop）' },
      { path: '/tab/navigate', tier: 'window', params: { id: 'optional winId', url: 'required http/https' }, desc: '在指定窗口跳转网址' },
      { path: '/tab/reload', tier: 'window', params: { id: 'optional winId' }, desc: '刷新指定窗口' },
      { path: '/tab/wait', tier: 'window', params: { id: 'optional winId', ms: '100..15000', selector: 'optional CSS' }, desc: '等待延时或指定元素出现' },
      { path: '/workspace/list', tier: 'workspace', params: {}, desc: '列出工作区预设与多账号隔离容器' },
      { path: '/workspace/open', tier: 'workspace', params: { name: 'preset name', urls: 'comma-separated URLs' }, desc: '一次批量打开工作区预设或一组网址（默认 Muse 隔离容器）' },
      { path: '/page/click', tier: 'write-confirm', params: { id: 'optional winId', ref: 'e1', selector: 'CSS', text: 'label', x: 'px', y: 'px', expectUrl: 'optional substr', expectTitle: 'optional substr', verifyMs: '0..1500 (default 300)' }, desc: '点击页面元素并校验状态变化（支持 expectUrl/expectTitle，默认弹窗确认）' },
      { path: '/page/type', tier: 'write-confirm', params: { id: 'optional winId', ref: 'e2', selector: 'CSS', text: 'string', clear: '0|1', submit: '0|1' }, desc: '输入文本（默认弹窗确认）' },
      { path: '/page/key', tier: 'write-confirm', params: { id: 'optional winId', key: 'Enter|Escape|...' }, desc: '发送按键（默认弹窗确认）' },
      { path: '/page/scroll', tier: 'write-confirm', params: { id: 'optional winId', dir: 'down|up|top|bottom', amount: '600' }, desc: '滚动页面' },
      { path: '/page/eval', tier: 'write-confirm', params: { id: 'optional winId', code: 'JS expr' }, desc: '执行页面脚本（需确认）' },
      { path: '/page/takeover', tier: 'write-confirm', params: { id: 'optional winId', reason: 'string' }, desc: '请求人工接管窗口' },
      { path: '/mcp/tools', tier: 'mcp', params: {}, desc: `列出全部 ${mcpCount} 个 Panvo MCP 工具定义` },
      { path: '/mcp/call', tier: 'mcp', params: { tool: 'MCP tool name', args: 'JSON string (or typed query params)' }, desc: '通过网关直接调用任意 Panvo MCP 工具（推荐传 args JSON，也自动转换常见数值/布尔 query 参数）' },
      { path: '/settings', tier: 'settings', params: {}, desc: '隔离设置状态页' },
      { path: '/settings/wallpaper', tier: 'settings', params: { mode: 'optional next|today (omit to read)', url: 'optional http/https image URL' }, desc: '无参只读当前壁纸状态；传 mode=next|today 或 url 时修改壁纸' },
      { path: '/settings/font', tier: 'settings', params: { family: 'string', size: '12..24' }, desc: '读取或修改全局网页字体/字号' },
      { path: '/settings/whitelist', tier: 'settings', params: { op: 'list|add|remove', domain: 'host' }, desc: '管理标签休眠白名单' },
    ],
  };
  const tabRows = openTabs.length
    ? openTabs.map((t) => `<tr><td><code>#${t.id}</code>${t.focused ? ' <span class="tag">当前焦点</span>' : ''}</td><td>${escHtml(t.title || '(无标题)')}<br><span class="sub">${escHtml(t.url)}</span></td><td><span class="tag">${escHtml(t.container)}</span></td><td><a href="https://${CMD_HOST}/page/snapshot?id=${t.id}"><code>snapshot</code></a> · <a href="https://${CMD_HOST}/page/read?id=${t.id}"><code>read</code></a> · <a href="https://${CMD_HOST}/tab/switch?id=${t.id}"><code>switch</code></a></td></tr>`).join('')
    : '<tr><td colspan="4" class="sub">当前暂无 Muse 可控网页窗口，可调用 <code>/tab/open?url=...</code> 打开</td></tr>';
  const rows = manifest.routes
    .map((r) => `<tr><td><a href="https://${CMD_HOST}${r.path}"><code>${escHtml(r.path)}</code></a></td><td><span class="tag">${escHtml(r.tier)}</span></td><td>${escHtml(r.desc)}</td></tr>`)
    .join('');
  return makeHtmlPage(
    `Panvo Local Command & MCP Gateway [${getLocalCmdBootTag()}]`,
    `<h1>Panvo 本地指令与 MCP 网关</h1>
     <p class="sub">域名：<code>https://${CMD_HOST}</code> · 常驻本页统一调度多窗口与全部 ${mcpCount} 项 MCP 工具（无需用户手动发送配置指令）</p>
     <h2>Muse 快速协同规范（Quickstart）</h2>
     <ol style="margin:0 0 14px;padding-left:18px;font-size:13px;line-height:1.65">
       <li><strong>读网页</strong>：优先 <code>/page/snapshot?id=窗口ID</code>（无障碍树与 <code>@eN</code> 引用），视频站或复杂 SPA 用 <code>/page/screenshot?id=窗口ID</code> 截图兜底。</li>
       <li><strong>窗口与工作区</strong>：使用 <code>/tab/list</code>、<code>/tab/open?url=...</code>、<code>/tab/close</code>、<code>/workspace/open</code>（默认在「Muse 助理」独立隔离容器打开）。</li>
       <li><strong>交互与批处理</strong>：点击/输入走 <code>/page/click</code>、<code>/page/type</code>（写操作由 Panvo 弹窗确认），多步指令可用 <code>/batch?steps=[...]</code> 单次合并执行。</li>
       <li><strong>MCP 与设置</strong>：通过 <code>/mcp/tools</code>、<code>/mcp/call</code> 调用全部 ${mcpCount} 项 MCP 工具，浏览器设置走 <code>/settings/*</code>。</li>
     </ol>
     <h2>当前已打开的可控窗口（openTabs: ${openTabs.length}）</h2>
     <table><thead><tr><th>窗口 ID</th><th>标题与网址</th><th>容器</th><th>快捷操作</th></tr></thead><tbody>${tabRows}</tbody></table>
     <h2>可用指令路由</h2>
     <table><thead><tr><th>指令路径</th><th>级别</th><th>说明</th></tr></thead><tbody>${rows}</tbody></table>
     <h2>AI 快速清单（JSON Manifest）</h2>
     <pre id="cmd-manifest" style="margin:0;padding:12px;border-radius:10px;background:rgba(15,23,42,.04);border:1px solid rgba(15,23,42,.08);font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:12px;white-space:pre-wrap;word-break:break-word">${escHtml(JSON.stringify(manifest, null, 2))}</pre>`
  );
}

function buildSettingsPage(ctx) {
  const s = ctx.store?.settings || {};
  const wl = parseWhitelist(s.tabSleepWhitelist);
  const bingIdx = Number(s.bingIdx) || 0;
  const fontFamily = s.fontFamily || 'system';
  const fontSize = Number(s.fontSize) || 16;
  const wlHtml = wl.length
    ? wl.map((d) => `<span class="tag">${escHtml(d)}</span>`).join('')
    : '<span class="sub">（空）</span>';
  return makeHtmlPage(
    'Panvo Settings (Isolated)',
    `<h1>Panvo 设置状态</h1>
     <p class="sub">隔离纯 HTML 页面 · 不具备 Electron IPC 权限 · 所有修改仅走白名单导航指令</p>
     <h2>壁纸</h2>
     <p class="sub">当前必应壁纸索引：<code>${bingIdx}</code>${s.customWallpaper ? ` · 当前为自定义壁纸（<code>${escHtml(String(s.customWallpaper).slice(0, 96))}</code>）` : ''}</p>
     <div class="btns">
       <a class="btn" href="https://${CMD_HOST}/settings/wallpaper?mode=next">下一张壁纸</a>
       <a class="btn" href="https://${CMD_HOST}/settings/wallpaper?mode=today">恢复今日壁纸</a>
     </div>
     <h2>网页字体</h2>
     <p class="sub">字体：<code>${escHtml(fontFamily)}</code> · 字号：<code>${fontSize}px</code></p>
     <div class="btns">
       <a class="btn" href="https://${CMD_HOST}/settings/font?size=14">14px</a>
       <a class="btn" href="https://${CMD_HOST}/settings/font?size=16">16px（默认）</a>
       <a class="btn" href="https://${CMD_HOST}/settings/font?size=18">18px</a>
       <a class="btn" href="https://${CMD_HOST}/settings/font?size=20">20px</a>
       <a class="btn" href="https://${CMD_HOST}/settings/font?family=system">系统字体</a>
     </div>
     <h2>标签休眠白名单</h2>
     <div>${wlHtml}</div>
     <div class="btns" style="margin-top:12px">
       <a class="btn" href="https://${CMD_HOST}/settings/whitelist?op=list">查看 JSON</a>
       <a class="btn" href="https://${CMD_HOST}/tab/list">窗口列表</a>
       <a class="btn" href="https://${CMD_HOST}/mcp/tools">MCP 工具列表</a>
       <a class="btn" href="https://${CMD_HOST}/">指令文档</a>
     </div>`
  );
}

function ensureDebugger(wc) {
  const curUrl = typeof wc?.getURL === 'function' ? wc.getURL() : '';
  if (shouldDetachDebuggerForUrl(curUrl)) throw new Error(ANTI_BOT_CDP_BLOCKED_ERR);
  if (!wc.debugger.isAttached()) wc.debugger.attach('1.3');
}

async function cdpMouseClick(wc, x, y) {
  ensureDebugger(wc);
  const px = Math.round(x);
  const py = Math.round(y);
  await withAiCdpInputBypass(wc, async () => {
    await wc.debugger.sendCommand('Input.dispatchMouseEvent', { type: 'mouseMoved', x: px, y: py });
    await wc.debugger.sendCommand('Input.dispatchMouseEvent', { type: 'mousePressed', x: px, y: py, button: 'left', clickCount: 1 });
    await wc.debugger.sendCommand('Input.dispatchMouseEvent', { type: 'mouseReleased', x: px, y: py, button: 'left', clickCount: 1 });
  });
}

async function cdpInsertText(wc, text) {
  ensureDebugger(wc);
  await withAiCdpInputBypass(wc, () => wc.debugger.sendCommand('Input.insertText', { text: String(text || '') }));
}

const CDP_KEY_MAP = {
  enter: { key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, text: '\r' },
  return: { key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, text: '\r' },
  escape: { key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 },
  esc: { key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 },
  tab: { key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 },
  backspace: { key: 'Backspace', code: 'Backspace', windowsVirtualKeyCode: 8 },
  delete: { key: 'Delete', code: 'Delete', windowsVirtualKeyCode: 46 },
  space: { key: ' ', code: 'Space', windowsVirtualKeyCode: 32, text: ' ' },
  arrowup: { key: 'ArrowUp', code: 'ArrowUp', windowsVirtualKeyCode: 38 },
  arrowdown: { key: 'ArrowDown', code: 'ArrowDown', windowsVirtualKeyCode: 40 },
  arrowleft: { key: 'ArrowLeft', code: 'ArrowLeft', windowsVirtualKeyCode: 37 },
  arrowright: { key: 'ArrowRight', code: 'ArrowRight', windowsVirtualKeyCode: 39 },
  home: { key: 'Home', code: 'Home', windowsVirtualKeyCode: 36 },
  end: { key: 'End', code: 'End', windowsVirtualKeyCode: 35 },
  pageup: { key: 'PageUp', code: 'PageUp', windowsVirtualKeyCode: 33 },
  pagedown: { key: 'PageDown', code: 'PageDown', windowsVirtualKeyCode: 34 },
};

async function cdpPressKey(wc, rawKey) {
  ensureDebugger(wc);
  const k = String(rawKey || '').trim();
  const mapped = CDP_KEY_MAP[k.toLowerCase()];
  await withAiCdpInputBypass(wc, async () => {
    if (mapped) {
      const down = { type: mapped.text ? 'keyDown' : 'rawKeyDown', key: mapped.key, code: mapped.code, windowsVirtualKeyCode: mapped.windowsVirtualKeyCode };
      if (mapped.text) down.text = mapped.text;
      await wc.debugger.sendCommand('Input.dispatchKeyEvent', down);
      await wc.debugger.sendCommand('Input.dispatchKeyEvent', { type: 'keyUp', key: mapped.key, code: mapped.code, windowsVirtualKeyCode: mapped.windowsVirtualKeyCode });
      return;
    }
    const ch = k.length === 1 ? k : '';
    await wc.debugger.sendCommand('Input.dispatchKeyEvent', { type: ch ? 'keyDown' : 'rawKeyDown', key: k, ...(ch ? { text: ch } : {}) });
    await wc.debugger.sendCommand('Input.dispatchKeyEvent', { type: 'keyUp', key: k });
  });
}

async function handleLocalCmd(ctx, rawUrl, opts = {}) {
  const depth = Number(opts?.depth) || 0;
  const asstCtx = resolveCmdAssistant(ctx, opts);
  let u;
  try {
    u = new URL(String(rawUrl || '').trim());
  } catch {
    return { ...makeJsonPage(false, { ok: false, error: 'INVALID_URL' }), summary: '无效本地指令 URL' };
  }
  if (!ALLOWED_HOSTS.has(u.hostname.toLowerCase())) {
    return { handled: false, ok: false, summary: '' };
  }

  const pathname = (u.pathname || '/').replace(/\/+$/, '') || '/';
  const params = u.searchParams;

  if (pathname === '/') {
    return { ...buildDocsPage(ctx), summary: '[local-cmd] / (文档页)' };
  }

  // Only actual command routes mark the Gateway as recently active;
  // loading the passive docs home page ('/') during cold start or recovery must not block attachment/rotation.
  if (ctx && typeof ctx === 'object') ctx._lastLocalCmdAt = Date.now();

  if (pathname === '/ping') {
    return {
      ...makeJsonPage(true, {
        ok: true,
        service: 'panvo-local-cmd',
        host: CMD_HOST,
        defaultContainer: ctx.getMuseProfileId?.() || 'muse',
        mcpTools: Array.isArray(ctx.mcpManager?.TOOL_DEFINITIONS) ? ctx.mcpManager.TOOL_DEFINITIONS.length : 0,
        ts: Date.now(),
      }),
      summary: '[local-cmd] /ping',
    };
  }

  if (pathname === '/batch') {
    if (depth > 0) {
      return { ...makeJsonPage(false, { ok: false, error: 'NESTED_BATCH_NOT_ALLOWED' }), summary: '[local-cmd] /batch 禁止嵌套' };
    }
    const rawSteps = params.get('steps') || params.get('urls') || '';
    let steps;
    try {
      steps = JSON.parse(rawSteps);
    } catch {
      return { ...makeJsonPage(false, { ok: false, error: 'INVALID_STEPS_JSON', hint: 'Pass ?steps=["/settings/wallpaper?mode=next","/tab/open?url=https://example.com"]' }), summary: '[local-cmd] /batch JSON 解析失败' };
    }
    if (!Array.isArray(steps) || steps.length === 0) {
      return { ...makeJsonPage(false, { ok: false, error: 'EMPTY_STEPS' }), summary: '[local-cmd] /batch 空步骤' };
    }
    if (steps.length > 12) {
      return { ...makeJsonPage(false, { ok: false, error: 'TOO_MANY_STEPS', maxSteps: 12 }), summary: '[local-cmd] /batch 步骤过多' };
    }
    const stopOnError = params.get('stopOnError') === '1' || params.get('stopOnError') === 'true';
    const batchStart = Date.now();
    const results = [];
    let succeeded = 0;
    let failed = 0;
    for (let i = 0; i < steps.length; i++) {
      const item = steps[i];
      let stepUrl = '';
      if (typeof item === 'string') {
        const s = item.trim();
        if (isLocalCmdUrl(s)) stepUrl = s;
        else if (s.startsWith('/')) stepUrl = 'https://' + CMD_HOST + s;
      } else if (item && typeof item === 'object') {
        const p = String(item.path || item.url || '').trim();
        if (isLocalCmdUrl(p)) {
          stepUrl = p;
        } else if (p.startsWith('/')) {
          const su = new URL('https://' + CMD_HOST + p);
          if (item.params && typeof item.params === 'object') {
            for (const [k, v] of Object.entries(item.params)) {
              if (v !== undefined && v !== null) su.searchParams.set(k, typeof v === 'object' ? JSON.stringify(v) : String(v));
            }
          }
          stepUrl = su.toString();
        }
      }
      if (!stepUrl) {
        failed++;
        results.push({ index: i, ok: false, error: 'INVALID_STEP_URL', raw: item });
        if (stopOnError) break;
        continue;
      }
      const st0 = Date.now();
      let stepPath = stepUrl;
      try { const pu = new URL(stepUrl); stepPath = pu.pathname + pu.search; } catch {}
      try {
        const r = await handleLocalCmd(ctx, stepUrl, { depth: depth + 1 });
        let data = null;
        if (r && r.data !== undefined) {
          data = r.data;
        } else if (r && r.jsonData !== undefined) {
          data = r.jsonData;
        } else if (r && typeof r.html === 'string') {
          const m = r.html.match(/<pre[^>]*>([\s\S]*?)<\/pre>/);
          if (m) {
            try {
              const unesc = m[1].replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&');
              data = JSON.parse(unesc);
            } catch {}
          }
        }
        const ok = Boolean(r && r.ok);
        if (ok) succeeded++; else failed++;
        results.push({ index: i, ok, path: stepPath, durationMs: Date.now() - st0, data: data || { ok, summary: r?.summary || '' } });
        if (!ok && stopOnError) break;
      } catch (err) {
        failed++;
        results.push({ index: i, ok: false, path: stepPath, durationMs: Date.now() - st0, error: String(err?.message || err) });
        if (stopOnError) break;
      }
    }
    const allOk = failed === 0 && results.length === steps.length;
    return {
      ...makeJsonPage(allOk, {
        ok: allOk,
        total: steps.length,
        executed: results.length,
        succeeded,
        failed,
        durationMs: Date.now() - batchStart,
        results,
      }),
      auditTool: 'browser_batch',
      summary: `[local-cmd] /batch (${succeeded}/${steps.length} ok, ${Date.now() - batchStart}ms)`,
    };
  }

  // ==================== Priority 1: Read-Only Capabilities ====================
  if (pathname === '/page/snapshot') {
    const target = resolveTargetTab(ctx, getTargetIdParam(params));
    if (target.error) {
      return { ...makeJsonPage(false, { ok: false, ...target }), summary: `[local-cmd] /page/snapshot ${target.error}` };
    }
    const perm = await checkBridgePerm(ctx, 'DOM.getDocument', target.id, `Muse 读取窗口 #${target.id} 无障碍树与页面摘要`);
    if (!perm.allowed) {
      return { ...makeJsonPage(false, { ok: false, error: 'PERMISSION_DENIED', reason: perm.reason }), winId: target.id, auditTool: 'browser_snapshot', summary: `[local-cmd] /page/snapshot 被拒绝` };
    }
    showMuseHud(ctx, target.t, 'snapshot');
    const includeTextRaw = params.get('includeText');
    const snapOpts = {
      maxChars: params.get('maxChars'),
      maxNodes: params.get('maxNodes'),
      query: params.get('query') || '',
      selector: params.get('selector') || '',
      interactiveOnly: parseBoolParam(params.get('interactiveOnly'), true),
      viewportOnly: parseBoolParam(params.get('viewportOnly'), true),
      ...(includeTextRaw !== null && includeTextRaw !== '' ? { includeText: parseBoolParam(includeTextRaw, false) } : {}),
    };
    const snap = await capturePageSnapshot(target.wc, target.id, snapOpts);
    return {
      ...makeJsonPage(true, snap, `Snapshot #${target.id}`),
      winId: target.id,
      auditTool: 'browser_snapshot',
      summary: `[local-cmd] /page/snapshot #${target.id} (${snap.refCount} refs, ${snap.textLength} chars)`,
    };
  }

  if (pathname === '/page/read') {
    const target = resolveTargetTab(ctx, getTargetIdParam(params));
    if (target.error) {
      return { ...makeJsonPage(false, { ok: false, ...target }), summary: `[local-cmd] /page/read ${target.error}` };
    }
    const perm = await checkBridgePerm(ctx, 'DOM.getDocument', target.id, `Muse 读取窗口 #${target.id} 页面正文`);
    if (!perm.allowed) {
      return { ...makeJsonPage(false, { ok: false, error: 'PERMISSION_DENIED', reason: perm.reason }), winId: target.id, auditTool: 'browser_snapshot', summary: `[local-cmd] /page/read 被拒绝` };
    }
    showMuseHud(ctx, target.t, 'read');
    const limit = Math.max(1000, Math.min(40000, Number(params.get('maxChars')) || 12000));
    const rawMode = parseBoolParam(params.get('raw'), false);
    const dom = await withCmdTimeout(
      target.wc.executeJavaScript(buildDomSummaryExpr({ extractText: true, raw: rawMode }), false)
        .catch((e) => ({ __err: String(e?.message || e) })),
      4000,
      { __timeout: true },
    );
    const data = dom?.__timeout
      ? { ok: false, error: 'READ_TIMEOUT', message: '页面主线程繁忙，读取正文超时（可改用 /page/screenshot 查看画面）' }
      : (dom?.__err
        ? { ok: false, error: dom.__err }
        : (() => {
            const out = rawMode
              ? { text: String(dom?.rawText || '').slice(0, limit), totalLength: String(dom?.rawText || '').length }
              : cleanExtractedText(dom?.rawText || '', { maxChars: limit });
            return {
              ok: true,
              title: dom?.title || (typeof target.wc.getTitle === 'function' ? target.wc.getTitle() : '') || '',
              url: dom?.url || (typeof target.wc.getURL === 'function' ? target.wc.getURL() : '') || '',
              text: out.text,
              totalLength: out.totalLength,
            };
          })());
    return {
      ...makeJsonPage(!!data?.ok, { id: target.id, ...data }),
      winId: target.id,
      auditTool: 'browser_snapshot',
      summary: `[local-cmd] /page/read #${target.id}`,
    };
  }

  if (pathname === '/page/screenshot') {
    const target = resolveTargetTab(ctx, getTargetIdParam(params));
    if (target.error) {
      return { ...makeJsonPage(false, { ok: false, ...target }), summary: `[local-cmd] /page/screenshot ${target.error}` };
    }
    const perm = await checkBridgePerm(ctx, 'Page.captureScreenshot', target.id, `Muse 截取窗口 #${target.id} 页面画面`);
    if (!perm.allowed) {
      return { ...makeJsonPage(false, { ok: false, error: 'PERMISSION_DENIED', reason: perm.reason }), winId: target.id, auditTool: 'browser_screenshot', summary: `[local-cmd] /page/screenshot 被拒绝` };
    }
    showMuseHud(ctx, target.t, 'screenshot');
    const fmt = String(params.get('format') || 'jpeg').toLowerCase() === 'png' ? 'png' : 'jpeg';
    const quality = Math.max(30, Math.min(95, Number(params.get('quality')) || 80));
    const wantRaw = params.get('raw') === '1' || params.get('raw') === 'true';
    let buf = null;
    let width = 0;
    let height = 0;
    await withMuseHudHidden(target.wc, async () => {
      try {
        const img = await withCmdTimeout(target.wc.capturePage(), 4500, null);
        if (img && typeof img.getSize === 'function') {
          const sz = img.getSize();
          width = sz.width;
          height = sz.height;
          buf = fmt === 'png' ? img.toPNG() : img.toJPEG(quality);
        }
      } catch {}
      if ((!buf || !buf.length) && !shouldDetachDebuggerForUrl(typeof target.wc.getURL === 'function' ? target.wc.getURL() : '')) {
        try {
          if (target.wc.debugger && !target.wc.debugger.isAttached()) target.wc.debugger.attach('1.3');
          const cdp = await withCmdTimeout(target.wc.debugger.sendCommand('Page.captureScreenshot', { format: fmt, quality }), 4500, null);
          if (cdp?.data) buf = Buffer.from(cdp.data, 'base64');
        } catch {}
      }
    });
    if (!buf || !buf.length) {
      return {
        ...makeJsonPage(false, { ok: false, error: 'SCREENSHOT_FAILED', id: target.id }),
        winId: target.id,
        auditTool: 'browser_screenshot',
        summary: `[local-cmd] /page/screenshot #${target.id} 失败`,
      };
    }
    const mime = fmt === 'png' ? 'image/png' : 'image/jpeg';
    if (wantRaw) {
      return {
        handled: true,
        ok: true,
        rawBuffer: buf,
        contentType: mime,
        winId: target.id,
        auditTool: 'browser_screenshot',
        summary: `[local-cmd] /page/screenshot #${target.id} raw (${buf.length}B)`,
      };
    }
    const dataUrl = `data:${mime};base64,${buf.toString('base64')}`;
    const meta = {
      ok: true,
      id: target.id,
      title: String(target.t.title || target.wc.getTitle() || '').slice(0, 140),
      url: String(target.t.url || target.wc.getURL() || '').slice(0, 320),
      format: fmt,
      width,
      height,
      sizeBytes: buf.length,
    };
    const html = `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>Panvo Local Command &amp; MCP Gateway [${getLocalCmdBootTag()}] - Screenshot #${target.id}</title><style>body{margin:0;padding:16px;font-family:ui-monospace,Menlo,monospace;background:#0f1117;color:#e2e8f0}img{display:block;max-width:100%;height:auto;border-radius:10px;border:1px solid rgba(255,255,255,.14);margin-bottom:12px}pre{margin:0;padding:12px;border-radius:10px;background:#161922;border:1px solid #262b38;font-size:12px;white-space:pre-wrap;word-break:break-word}</style></head><body><img id="panvo-screenshot" alt="Window #${target.id}" src="${dataUrl}"><pre>${escHtml(JSON.stringify(meta, null, 2))}</pre></body></html>`;
    return {
      handled: true,
      ok: true,
      title: `Screenshot #${target.id}`,
      data: meta,
      html,
      dataUrl: makeDataUrl(html),
      winId: target.id,
      auditTool: 'browser_screenshot',
      summary: `[local-cmd] /page/screenshot #${target.id} (${width}x${height})`,
    };
  }

  // ==================== Priority 2: Window & Workspace Management ====================
  if (pathname === '/tab/list') {
    const tabs = listOpenTabs(ctx);
    return {
      ...makeJsonPage(true, { ok: true, count: tabs.length, defaultContainer: ctx.getMuseProfileId?.() || 'muse', tabs }),
      auditTool: 'browser_list_windows',
      summary: `[local-cmd] /tab/list (${tabs.length} 个窗口)`,
    };
  }

  if (pathname === '/tab/open') {
    const targetUrl = validateHttpUrl(params.get('url'));
    if (!targetUrl) {
      return {
        ...makeJsonPage(false, { ok: false, error: 'INVALID_TARGET_URL', message: 'url 必须是 http:// 或 https://' }),
        summary: `[local-cmd] /tab/open 被拒绝`,
      };
    }
    if (!ctx.win || ctx.win.isDestroyed()) {
      return { ...makeJsonPage(false, { ok: false, error: 'WINDOW_NOT_READY' }), summary: '[local-cmd] /tab/open 主窗口未就绪' };
    }
    const profileId = resolveMuseContainerId(ctx, params.get('container'), asstCtx);
    const profObj = (ctx.store?.profiles || []).find(p => p && p.id === profileId) || null;
    const part = profObj?.partition || (profileId ? ('persist:cayo_prof_' + profileId) : 'persist:cayo_prof_muse');
    const defaultLocSetting = ctx.store?.settings?.mcp?.defaultWindowLocation || 'desktop';
    const defaultLoc = defaultLocSetting === 'drawer' ? 'drawer' : 'desktop';
    const wantMode = defaultLocSetting === 'normal' ? 'normal' : 'pip';
    const isPip = wantMode !== 'normal';
    const winId = ctx.createWin(targetUrl, null, null, false, profileId, { aiManaged: true, partition: part });
    _lastMuseWinId = winId;
    const t = ctx.wins.get(winId);
    if (t) {
      t.aiManaged = true;
      t.aiPip = isPip;
      t.humanTakeover = false;
      t.aiOwnerClientId = profObj?.ownerClientId || 'muse';
      t.aiOwnerClientName = profObj?.name || 'AI 助理';
      t.aiOwnerColor = profObj?.color || '#af52de';
      t.aiPartition = part;
      t._aiLastActiveAt = t.lastActiveAt = Date.now();
      try { ctx.mcpManager?.windowSurface?.initAiWindowSurface?.(t); } catch {}
      showMuseHud(ctx, t, 'open', targetUrl.slice(0, 50), 8000);
    }
    if (ctx.win && !ctx.win.isDestroyed()) {
      ctx.win.webContents.send('mcp-event', {
        type: 'ai-window-opened',
        winId,
        url: targetUrl,
        title: targetUrl,
        ownerClientName: profObj?.name || 'AI 助理',
        ownerColor: profObj?.color || '#af52de',
        pip: isPip,
        location: defaultLoc,
        mode: wantMode,
      });
    }
    try { ctx.extPopupView?._ensureGatewayAttached?.(); } catch {}
    return {
      ...makeJsonPage(true, { ok: true, opened: true, id: winId, winId, mode: wantMode, url: targetUrl, profileId: profileId || 'muse', container: getProfileName(ctx, profileId), openTabs: compactOpenTabs(ctx) }),
      winId,
      auditTool: 'browser_open',
      summary: `[local-cmd] /tab/open ${targetUrl.slice(0, 80)} (${profileId || 'muse'}, ${wantMode})`,
    };
  }

  if (pathname === '/tab/close') {
    const id = Number(params.get('id'));
    const t = Number.isFinite(id) ? ctx.wins.get(id) : null;
    if (!t || t._closed || t.incognito) {
      return { ...makeJsonPage(false, { ok: false, error: 'TAB_NOT_FOUND', id }), summary: `[local-cmd] /tab/close 未找到 #${id}` };
    }
    if (!isMuseOrAiTab(ctx, t)) {
      return { ...makeJsonPage(false, { ok: false, error: 'FORBIDDEN_PERSONAL_WINDOW', id }), summary: `[local-cmd] /tab/close 禁止关闭个人窗口 #${id}` };
    }
    if (!isMuseOwnTab(ctx, t)) {
      const gate = await checkTargetWritePerm(ctx, { id, t, crossContainer: true, owner: getTabOwnerLabel(t) }, 'Page.close', `关闭窗口 #${id}`, 'browser_close', '/tab/close');
      if (gate.denied) return gate.response;
    }
    _cmdRefMaps.delete(id);
    if (_lastMuseWinId === id) _lastMuseWinId = null;
    try { ctx.closeWin?.(id); } catch {}
    if (ctx.win && !ctx.win.isDestroyed()) {
      ctx.win.webContents.send('close-window', id);
    }
    return {
      ...makeJsonPage(true, { ok: true, closed: true, id, openTabs: compactOpenTabs(ctx) }),
      winId: id,
      auditTool: 'browser_close',
      summary: `[local-cmd] /tab/close #${id}`,
    };
  }

  if (pathname === '/tab/switch') {
    const id = Number(params.get('id'));
    const t = Number.isFinite(id) ? ctx.wins.get(id) : null;
    if (!t || t._closed || t.incognito) {
      return { ...makeJsonPage(false, { ok: false, error: 'TAB_NOT_FOUND', id }), summary: `[local-cmd] /tab/switch 未找到 #${id}` };
    }
    if (!isMuseOrAiTab(ctx, t)) {
      return { ...makeJsonPage(false, { ok: false, error: 'FORBIDDEN_PERSONAL_WINDOW', id }), summary: `[local-cmd] /tab/switch 禁止切换到个人窗口 #${id}` };
    }
    if (!isMuseOwnTab(ctx, t)) {
      const gate = await checkTargetWritePerm(ctx, { id, t, crossContainer: true, owner: getTabOwnerLabel(t) }, 'Page.bringToFront', `切换到窗口 #${id}`, 'browser_switch', '/tab/switch');
      if (gate.denied) return gate.response;
    }
    ctx.focusedId = id;
    const wc = t.view?.webContents;
    if (ctx.chromeExts && wc && !wc.isDestroyed() && !ctx.isMuseGatewayLocked?.()) {
      try { ctx.chromeExts.selectTab(wc); } catch {}
    }
    if (ctx.win && !ctx.win.isDestroyed()) {
      ctx.win.webContents.send('win-focused', { id, noFocus: true });
    }
    ctx.sendState?.();
    try { ctx.extPopupView?._ensureGatewayAttached?.(); } catch {}
    return {
      ...makeJsonPage(true, {
        ok: true,
        id,
        title: String(t.title || wc?.getTitle() || '').slice(0, 120),
        url: String(t.url || wc?.getURL() || '').slice(0, 300),
        profileId: t.profileId || '',
        openTabs: compactOpenTabs(ctx),
      }),
      winId: id,
      summary: `[local-cmd] /tab/switch #${id}`,
    };
  }

  if (pathname === '/tab/location') {
    const target = resolveTargetTab(ctx, getTargetIdParam(params));
    if (target.error) return { ...makeJsonPage(false, { ok: false, ...target }), summary: `[local-cmd] /tab/location ${target.error}` };
    const rawLoc = String(params.get('location') || '').trim().toLowerCase();
    const loc = rawLoc === 'drawer' ? 'drawer' : (rawLoc === 'desktop' ? 'desktop' : '');
    if (!loc) {
      return { ...makeJsonPage(false, { ok: false, error: 'INVALID_LOCATION', message: 'location 必须是 drawer 或 desktop' }), winId: target.id, summary: '[local-cmd] /tab/location 参数无效' };
    }
    if (target.crossContainer) {
      const gate = await checkTargetWritePerm(ctx, target, 'Page.setWindowLocation', `调整窗口 #${target.id} 位置为 ${loc}`, 'browser_set_window_location', '/tab/location');
      if (gate.denied) return gate.response;
    }
    if (typeof ctx.mcpManager?.windowSurface?.setLocation !== 'function') {
      return { ...makeJsonPage(false, { ok: false, error: 'WINDOW_SURFACE_NOT_READY' }), winId: target.id, summary: '[local-cmd] /tab/location 窗口管理未就绪' };
    }
    const res = ctx.mcpManager.windowSurface.setLocation(target.id, loc, { fromRenderer: false });
    try { ctx.extPopupView?._ensureGatewayAttached?.(); } catch {}
    return {
      ...makeJsonPage(!!res?.ok, { ok: !!res?.ok, id: target.id, winId: target.id, location: loc, result: res, openTabs: compactOpenTabs(ctx) }),
      winId: target.id,
      auditTool: 'browser_set_window_location',
      summary: `[local-cmd] /tab/location #${target.id} -> ${loc}`,
    };
  }

  if (pathname === '/tab/navigate') {
    const target = resolveTargetTab(ctx, getTargetIdParam(params));
    if (target.error) return { ...makeJsonPage(false, { ok: false, ...target }), summary: `[local-cmd] /tab/navigate ${target.error}` };
    const targetUrl = validateHttpUrl(params.get('url'));
    if (!targetUrl) return { ...makeJsonPage(false, { ok: false, error: 'INVALID_TARGET_URL' }), summary: '[local-cmd] /tab/navigate 无效 URL' };
    const gate = await checkTargetWritePerm(ctx, target, 'Page.navigate', `Muse 将窗口 #${target.id} 跳转到 ${targetUrl.slice(0, 80)}`, 'browser_navigate', '/tab/navigate');
    if (gate.denied) return gate.response;
    showMuseHud(ctx, target.t, 'navigate', targetUrl.slice(0, 60));
    try { await target.wc.loadURL(targetUrl); } catch {}
    return {
      ...makeJsonPage(true, { ok: true, id: target.id, url: targetUrl, openTabs: compactOpenTabs(ctx) }),
      winId: target.id,
      auditTool: 'browser_navigate',
      summary: `[local-cmd] /tab/navigate #${target.id} -> ${targetUrl.slice(0, 70)}`,
    };
  }

  if (pathname === '/tab/reload' || pathname === '/tab/back' || pathname === '/tab/forward') {
    const target = resolveTargetTab(ctx, getTargetIdParam(params));
    if (target.error) return { ...makeJsonPage(false, { ok: false, ...target }), summary: `[local-cmd] ${pathname} ${target.error}` };
    const gate = await checkTargetWritePerm(ctx, target, 'Page.reload', `Muse 执行 ${pathname} (#${target.id})`, 'browser_navigate', pathname);
    if (gate.denied) return gate.response;
    showMuseHud(ctx, target.t, pathname.slice(5));
    if (pathname === '/tab/reload') target.wc.reload();
    else if (pathname === '/tab/back' && target.wc.navigationHistory?.canGoBack?.()) target.wc.navigationHistory.goBack();
    else if (pathname === '/tab/forward' && target.wc.navigationHistory?.canGoForward?.()) target.wc.navigationHistory.goForward();
    return {
      ...makeJsonPage(true, { ok: true, id: target.id, action: pathname }),
      winId: target.id,
      auditTool: 'browser_navigate',
      summary: `[local-cmd] ${pathname} #${target.id}`,
    };
  }

  if (pathname === '/tab/wait') {
    const target = resolveTargetTab(ctx, getTargetIdParam(params));
    if (target.error) return { ...makeJsonPage(false, { ok: false, ...target }), summary: `[local-cmd] /tab/wait ${target.error}` };
    const ms = Math.max(100, Math.min(15000, Number(params.get('ms')) || 1200));
    const sel = String(params.get('selector') || '').trim();
    showMuseHud(ctx, target.t, 'wait', sel || `${ms}ms`);
    if (!sel) {
      await new Promise((r) => setTimeout(r, ms));
      return { ...makeJsonPage(true, { ok: true, id: target.id, waitedMs: ms }), winId: target.id, auditTool: 'browser_wait', summary: `[local-cmd] /tab/wait ${ms}ms` };
    }
    const deadline = Date.now() + ms;
    let found = false;
    while (Date.now() < deadline && !target.wc.isDestroyed()) {
      found = await target.wc.executeJavaScript(`!!document.querySelector(${JSON.stringify(sel)})`, false).catch(() => false);
      if (found) break;
      await new Promise((r) => setTimeout(r, 200));
    }
    return {
      ...makeJsonPage(found, { ok: found, id: target.id, selector: sel, found }),
      winId: target.id,
      auditTool: 'browser_wait',
      summary: `[local-cmd] /tab/wait selector ${found ? 'found' : 'timeout'}`,
    };
  }

  if (pathname === '/workspace/list') {
    const groups = Array.isArray(ctx.store?.workspaceGroups) ? ctx.store.workspaceGroups : [];
    const profiles = Array.isArray(ctx.store?.profiles) ? ctx.store.profiles : [];
    return {
      ...makeJsonPage(true, {
        ok: true,
        defaultContainer: ctx.getMuseProfileId?.() || 'muse',
        profiles,
        workspaces: groups.map((g) => ({
          id: g.id,
          name: g.name,
          sites: Array.isArray(g.sites) ? g.sites.map(([name, url]) => ({ name, url })) : [],
        })),
      }),
      summary: `[local-cmd] /workspace/list (${groups.length} 预设, ${profiles.length} 容器)`,
    };
  }

  if (pathname === '/workspace/open') {
    if (!ctx.win || ctx.win.isDestroyed()) {
      return { ...makeJsonPage(false, { ok: false, error: 'WINDOW_NOT_READY' }), summary: '[local-cmd] /workspace/open 主窗口未就绪' };
    }
    const presetName = String(params.get('name') || '').trim();
    let urls = [];
    if (presetName) {
      const groups = Array.isArray(ctx.store?.workspaceGroups) ? ctx.store.workspaceGroups : [];
      const hit = groups.find((g) => g && (String(g.id).toLowerCase() === presetName.toLowerCase() || String(g.name).toLowerCase() === presetName.toLowerCase()));
      if (!hit) {
        return { ...makeJsonPage(false, { ok: false, error: 'WORKSPACE_NOT_FOUND', name: presetName }), summary: `[local-cmd] /workspace/open 未找到预设 ${presetName}` };
      }
      urls = (hit.sites || []).map((s) => validateHttpUrl(Array.isArray(s) ? s[1] : s?.url)).filter(Boolean);
    } else {
      const rawMany = [
        ...params.getAll('url'),
        ...String(params.get('urls') || '').split(/[\n,|]+/),
      ];
      urls = [...new Set(rawMany.map(validateHttpUrl).filter(Boolean))];
    }
    if (!urls.length) {
      return { ...makeJsonPage(false, { ok: false, error: 'NO_VALID_URLS', message: '请提供 name=<预设名> 或 urls=<url1>,<url2>' }), summary: '[local-cmd] /workspace/open 缺少有效 URL' };
    }
    const capped = urls.slice(0, 12);
    const profileId = resolveMuseContainerId(ctx, params.get('container'));
    for (const targetUrl of capped) {
      ctx.win.webContents.send('open-window', { url: targetUrl, profileId, forceNew: true, noFocus: true });
    }
    return {
      ...makeJsonPage(true, { ok: true, count: capped.length, urls: capped, profileId: profileId || 'default', container: getProfileName(ctx, profileId) }),
      auditTool: 'browser_open',
      summary: `[local-cmd] /workspace/open (${capped.length} 个网页, 容器 ${profileId || 'default'})`,
    };
  }

  // ==================== Priority 3: Write Operations (Permission + Confirmation Gate) ====================
  if (pathname === '/page/click') {
    const target = resolveTargetTab(ctx, getTargetIdParam(params));
    if (target.error) return { ...makeJsonPage(false, { ok: false, ...target }), summary: `[local-cmd] /page/click ${target.error}` };
    const expectUrl = String(params.get('expectUrl') || '').trim();
    const expectTitle = String(params.get('expectTitle') || '').trim();
    const actualUrl = String(target.wc.getURL?.() || target.t.url || '');
    const actualTitle = String(target.wc.getTitle?.() || target.t.title || '');
    if ((expectUrl && !actualUrl.includes(expectUrl)) || (expectTitle && !actualTitle.includes(expectTitle))) {
      return {
        ...makeJsonPage(false, {
          ok: false,
          error: 'TARGET_MOVED',
          id: target.id,
          expectUrl: expectUrl || undefined,
          actualUrl,
          expectTitle: expectTitle || undefined,
          actualTitle,
          message: '目标窗口 URL 或标题已变化，已中止点击以防误点',
        }),
        winId: target.id,
        auditTool: 'browser_click',
        summary: `[local-cmd] /page/click #${target.id} TARGET_MOVED`,
      };
    }
    const ref = params.get('ref') || '';
    const selector = params.get('selector') || '';
    const text = params.get('text') || '';
    const x = params.get('x');
    const y = params.get('y');
    const verifyMsRaw = params.get('verifyMs');
    const verifyMs = verifyMsRaw !== null && verifyMsRaw !== '' && Number.isFinite(Number(verifyMsRaw))
      ? Math.max(0, Math.min(1500, Math.round(Number(verifyMsRaw))))
      : 300;
    const desc = ref ? `引用 @${ref.replace(/^@/, '')}` : (selector ? `选择器 ${selector}` : (text ? `文本「${text}」` : `坐标 (${x},${y})`));
    const reqConfirmClick = params.get('requireConfirm') === '1' || params.get('requireConfirm') === 'true';
    const { isDangerousAction } = require('./mcp-ax');
    const clickDanger = isDangerousAction('browser_click', { name: text || desc, selector }, { requireConfirm: reqConfirmClick });
    const confirmDangerEnabled = ctx.store?.settings?.mcp?.confirmDangerousActions !== false;
    const gate = await checkTargetWritePerm(ctx, target, 'Input.dispatchMouseEvent', `Muse 请求点击窗口 #${target.id} 中的 ${desc}`, 'browser_click', '/page/click', null, { forceAsk: reqConfirmClick || (clickDanger.dangerous && confirmDangerEnabled) });
    if (gate.denied) return gate.response;
    showMuseHud(ctx, target.t, 'click', desc);
    const pt = await resolveClickTarget(target.wc, target.id, { ref, selector, text, x, y });
    if (!pt) {
      return { ...makeJsonPage(false, { ok: false, error: 'ELEMENT_NOT_FOUND', ref, selector, text }), winId: target.id, auditTool: 'browser_click', summary: `[local-cmd] /page/click 未找到目标` };
    }
    const before = await capturePageFingerprint(target.wc, pt.x, pt.y);
    try {
      if (ctx.withOverlayFocusPreservedAsync) {
        await ctx.withOverlayFocusPreservedAsync(() => cdpMouseClick(target.wc, pt.x, pt.y), target.wc);
      } else {
        await cdpMouseClick(target.wc, pt.x, pt.y);
      }
    } catch (e) {
      return { ...makeJsonPage(false, { ok: false, error: 'CLICK_FAILED', message: String(e?.message || e) }), winId: target.id, auditTool: 'browser_click', summary: '[local-cmd] /page/click 失败' };
    }
    if (verifyMs > 0) await new Promise((r) => setTimeout(r, verifyMs));
    const after = await capturePageFingerprint(target.wc, pt.x, pt.y);
    const { changed, changes } = diffPageFingerprints(before, after);
    const warnings = [];
    if (pt.isContainerWarning) {
      warnings.push(`文本命中了通用容器 ${pt.tag}，未找到更近的可点击祖先，可能点击无效`);
    }
    if (!changed) {
      warnings.push(`点击已派发但 ${verifyMs}ms 内页面状态无变化，可能未生效`);
    }
    const payload = {
      ok: true,
      id: target.id,
      changed,
      changes,
      clicked: pt,
      before,
      after,
      ...(warnings.length ? { warning: warnings.join('；'), warnings } : {}),
    };
    return {
      ...makeJsonPage(true, payload),
      winId: target.id,
      auditTool: 'browser_click',
      summary: `[local-cmd] /page/click #${target.id} (${pt.via} @ ${pt.x},${pt.y}, changed=${changed})`,
    };
  }

  if (pathname === '/page/type') {
    const target = resolveTargetTab(ctx, getTargetIdParam(params));
    if (target.error) return { ...makeJsonPage(false, { ok: false, ...target }), summary: `[local-cmd] /page/type ${target.error}` };
    const textVal = String(params.get('text') || '');
    if (!textVal) return { ...makeJsonPage(false, { ok: false, error: 'MISSING_TEXT' }), summary: '[local-cmd] /page/type 缺少 text' };
    const ref = params.get('ref') || '';
    const selector = params.get('selector') || '';
    const clear = params.get('clear') === '1' || params.get('clear') === 'true';
    const submit = params.get('submit') === '1' || params.get('submit') === 'true';
    const reqConfirmType = params.get('requireConfirm') === '1' || params.get('requireConfirm') === 'true';
    const gate = await checkTargetWritePerm(ctx, target, 'Input.insertText', `Muse 请求在窗口 #${target.id} 输入文本（${textVal.length} 字）${submit ? '并提交' : ''}`, 'browser_type', '/page/type', null, { forceAsk: reqConfirmType });
    if (gate.denied) return gate.response;
    showMuseHud(ctx, target.t, 'type');
    const doType = async () => {
      if (ref || selector) {
        const pt = await resolveClickTarget(target.wc, target.id, { ref, selector });
        if (pt) {
          await cdpMouseClick(target.wc, pt.x, pt.y);
          await new Promise((r) => setTimeout(r, 60));
        }
      }
      if (clear) {
        await target.wc.executeJavaScript(`(() => { const a = document.activeElement; if (a && 'value' in a) a.value = ''; })()`, false).catch(() => {});
      }
      await cdpInsertText(target.wc, textVal);
      if (submit) {
        await cdpPressKey(target.wc, 'Enter');
      }
    };
    if (ctx.withOverlayFocusPreservedAsync) {
      await ctx.withOverlayFocusPreservedAsync(doType, target.wc);
    } else {
      await doType();
    }
    return {
      ...makeJsonPage(true, { ok: true, id: target.id, typedLength: textVal.length, submitted: submit }),
      winId: target.id,
      auditTool: 'browser_type',
      summary: `[local-cmd] /page/type #${target.id} (${textVal.length}字)`,
    };
  }

  if (pathname === '/page/key') {
    const target = resolveTargetTab(ctx, getTargetIdParam(params));
    if (target.error) return { ...makeJsonPage(false, { ok: false, ...target }), summary: `[local-cmd] /page/key ${target.error}` };
    const key = String(params.get('key') || '').trim();
    if (!key) return { ...makeJsonPage(false, { ok: false, error: 'MISSING_KEY' }), summary: '[local-cmd] /page/key 缺少 key' };
    const reqConfirmKey = params.get('requireConfirm') === '1' || params.get('requireConfirm') === 'true';
    const gate = await checkTargetWritePerm(ctx, target, 'Input.dispatchKeyEvent', `Muse 请求在窗口 #${target.id} 按下按键 ${key}`, 'browser_key', '/page/key', null, { forceAsk: reqConfirmKey });
    if (gate.denied) return gate.response;
    showMuseHud(ctx, target.t, 'key', key);
    if (ctx.withOverlayFocusPreservedAsync) {
      await ctx.withOverlayFocusPreservedAsync(() => cdpPressKey(target.wc, key), target.wc);
    } else {
      await cdpPressKey(target.wc, key);
    }
    return { ...makeJsonPage(true, { ok: true, id: target.id, key }), winId: target.id, auditTool: 'browser_key', summary: `[local-cmd] /page/key #${target.id} (${key})` };
  }

  if (pathname === '/page/scroll') {
    const target = resolveTargetTab(ctx, getTargetIdParam(params));
    if (target.error) return { ...makeJsonPage(false, { ok: false, ...target }), summary: `[local-cmd] /page/scroll ${target.error}` };
    const rawAmtParam = params.get('amount') ?? params.get('dy') ?? params.get('y') ?? params.get('deltaY');
    const parsedAmt = rawAmtParam !== null ? Number(rawAmtParam) : NaN;
    let dir = String(params.get('dir') || '').toLowerCase();
    if (!dir) dir = (Number.isFinite(parsedAmt) && parsedAmt < 0) ? 'up' : 'down';
    const amount = Math.max(50, Math.min(5000, Number.isFinite(parsedAmt) && parsedAmt !== 0 ? Math.abs(parsedAmt) : 600));
    const reqConfirmScroll = params.get('requireConfirm') === '1' || params.get('requireConfirm') === 'true';
    const gate = await checkTargetWritePerm(ctx, target, 'Input.dispatchMouseEvent', `滚动窗口 #${target.id} (${dir} ${amount}px)`, 'browser_scroll', '/page/scroll', null, { forceAsk: reqConfirmScroll });
    if (gate.denied) return gate.response;
    showMuseHud(ctx, target.t, 'scroll', dir);
    await target.wc.executeJavaScript(`(() => {
      const d = ${JSON.stringify(dir)};
      const a = ${amount};
      if (d === 'top') window.scrollTo({ top: 0, behavior: 'smooth' });
      else if (d === 'bottom') window.scrollTo({ top: document.body.scrollHeight, behavior: 'smooth' });
      else window.scrollBy({ top: d === 'up' ? -a : a, behavior: 'smooth' });
      return { scrollY: Math.round(window.scrollY), scrollHeight: document.body.scrollHeight };
    })()`, false).catch(() => null);
    return { ...makeJsonPage(true, { ok: true, id: target.id, dir, amount }), winId: target.id, auditTool: 'browser_scroll', summary: `[local-cmd] /page/scroll #${target.id} (${dir})` };
  }

  if (pathname === '/page/eval') {
    const target = resolveTargetTab(ctx, getTargetIdParam(params));
    if (target.error) return { ...makeJsonPage(false, { ok: false, ...target }), summary: `[local-cmd] /page/eval ${target.error}` };
    const code = String(params.get('code') || '').trim();
    if (!code) return { ...makeJsonPage(false, { ok: false, error: 'MISSING_CODE' }), summary: '[local-cmd] /page/eval 缺少 code' };
    const reqConfirmEval = params.get('requireConfirm') === '1' || params.get('requireConfirm') === 'true';
    const gate = await checkTargetWritePerm(ctx, target, 'Runtime.evaluate', `Muse 请求在窗口 #${target.id} 执行页面脚本（${code.length} 字）`, 'browser_eval', '/page/eval', null, { forceAsk: reqConfirmEval });
    if (gate.denied) return gate.response;
    showMuseHud(ctx, target.t, 'eval');
    try {
      const val = await target.wc.executeJavaScript(code, false);
      return { ...makeJsonPage(true, { ok: true, id: target.id, result: val }), winId: target.id, auditTool: 'browser_eval', summary: `[local-cmd] /page/eval #${target.id}` };
    } catch (e) {
      return { ...makeJsonPage(false, { ok: false, id: target.id, error: String(e?.message || e) }), winId: target.id, auditTool: 'browser_eval', summary: `[local-cmd] /page/eval 报错` };
    }
  }

  if (pathname === '/page/takeover') {
    const target = resolveTargetTab(ctx, getTargetIdParam(params));
    if (target.error) return { ...makeJsonPage(false, { ok: false, ...target }), summary: `[local-cmd] /page/takeover ${target.error}` };
    const reason = String(params.get('reason') || '需要你人工操作（如登录、扫码或验证）').slice(0, 200);
    const reqConfirmTk = params.get('requireConfirm') === '1' || params.get('requireConfirm') === 'true';
    const gate = await checkTargetWritePerm(ctx, target, 'Page.requestTakeover', `请求接管窗口 #${target.id}：${reason}`, 'browser_request_takeover', '/page/takeover', null, { forceAsk: reqConfirmTk });
    if (gate.denied) return gate.response;
    target.t.humanTakeover = true;
    syncAiPipWheelGuard(target.t);
    showMuseTakeoverHud(ctx, target.t, reason);
    ctx.focusedId = target.id;
    if (ctx.win && !ctx.win.isDestroyed()) {
      ctx.win.webContents.send('win-focused', target.id);
      ctx.aiAlertsOverlay?.handleMcpEvent?.({
        type: 'takeover-requested',
        id: `local_tk_${target.id}_${Date.now()}`,
        winId: target.id,
        title: target.t.title || 'AI 窗口',
        reason,
      });
    }
    return {
      ...makeJsonPage(true, { ok: true, id: target.id, focused: true, reason }),
      winId: target.id,
      auditTool: 'browser_request_takeover',
      summary: `[local-cmd] /page/takeover #${target.id}`,
    };
  }

  // ==================== Full 32-Tool Panvo MCP Gateway ====================
  if (pathname === '/mcp/tools') {
    const defs = Array.isArray(ctx.mcpManager?.TOOL_DEFINITIONS) ? ctx.mcpManager.TOOL_DEFINITIONS : [];
    const list = defs.map((d) => ({
      name: d.name,
      write: WRITE_TOOLS.has(d.name),
      description: String(d.description || '').slice(0, 200),
      inputSchema: d.inputSchema,
    }));
    return {
      ...makeJsonPage(true, { ok: true, count: list.length, tools: list }, `Panvo MCP Tools (${list.length})`),
      summary: `[local-cmd] /mcp/tools (${list.length})`,
    };
  }

  if (pathname === '/mcp/call') {
    const toolName = String(params.get('tool') || '').trim();
    const totalTools = Array.isArray(ctx.mcpManager?.TOOL_DEFINITIONS) ? ctx.mcpManager.TOOL_DEFINITIONS.length : 33;
    if (!toolName) {
      return { ...makeJsonPage(false, { ok: false, error: 'MISSING_TOOL', hint: `先访问 /mcp/tools 查看全部 ${totalTools} 个工具` }), summary: '[local-cmd] /mcp/call 缺少 tool' };
    }
    if (typeof ctx.mcpManager?.handleToolCall !== 'function') {
      return { ...makeJsonPage(false, { ok: false, error: 'MCP_NOT_READY' }), summary: '[local-cmd] /mcp/call MCP 未就绪' };
    }
    let args = {};
    const rawArgs = params.get('args');
    if (rawArgs) {
      try { args = JSON.parse(rawArgs); } catch {
        return { ...makeJsonPage(false, { ok: false, error: 'INVALID_ARGS_JSON' }), summary: `[local-cmd] /mcp/call args JSON 解析失败` };
      }
    }
    if (!args || typeof args !== 'object' || Array.isArray(args)) args = {};
    const toolDef = Array.isArray(ctx.mcpManager?.TOOL_DEFINITIONS)
      ? ctx.mcpManager.TOOL_DEFINITIONS.find((d) => d && d.name === toolName)
      : null;
    const schemaProps = toolDef?.inputSchema?.properties || {};
    const coerceQueryVal = (key, raw) => {
      const prop = schemaProps[key];
      const t = prop?.type;
      if (t === 'number' || t === 'integer') {
        const n = Number(raw);
        if (raw !== '' && Number.isFinite(n)) return n;
      } else if (t === 'boolean') {
        const low = String(raw).trim().toLowerCase();
        if (low === 'true' || low === '1') return true;
        if (low === 'false' || low === '0') return false;
      } else if (t === 'array' || t === 'object') {
        try { return JSON.parse(raw); } catch {}
      }
      if (key === 'winId' && /^\d+$/.test(raw)) return Number(raw);
      return raw;
    };
    for (const [k, v] of params.entries()) {
      if (k === 'tool' || k === 'args') continue;
      if (k === 'id' && args.winId === undefined) { args.winId = coerceQueryVal('winId', v); continue; }
      if (args[k] === undefined) {
        args[k] = coerceQueryVal(k, v);
      }
    }
    const cdpMethod = mapMcpToolToMuseCdpMethod(toolName);
    const perm = await checkBridgePerm(ctx, cdpMethod, args.winId ?? ctx.focusedId ?? null, `${asstCtx?.name || 'AI 助理'}请求调用 MCP 工具 ${toolName}`, { asstCtx, toolName });
    if (!perm.allowed) {
      return { ...makeJsonPage(false, { ok: false, error: 'PERMISSION_DENIED', tool: toolName, reason: perm.reason }), auditTool: toolName, summary: `[local-cmd] /mcp/call ${toolName} 被拒绝` };
    }
    const activeProfileId = resolveMuseContainerId(ctx, '', asstCtx);
    const activeProf = (ctx.store?.profiles || []).find(p => p && p.id === activeProfileId) || null;
    const musePartition = activeProf?.partition || (activeProfileId ? ('persist:cayo_prof_' + activeProfileId) : (ctx.MUSE_PROFILE_PARTITION || 'persist:cayo_prof_muse'));
    const museClientCtx = {
      clientId: activeProf?.ownerClientId || asstCtx?.ownerClientId || 'muse',
      name: activeProf?.name || asstCtx?.name || 'AI 助理 (隔离容器)',
      color: activeProf?.color || asstCtx?.color || '#af52de',
      profileId: activeProfileId,
      partition: musePartition,
      scopes: [...ALL_SCOPES],
      isMaster: false,
    };
    const hudWinId = args.winId !== undefined ? Number(args.winId) : null;
    const hudT = hudWinId !== null && Number.isFinite(hudWinId) ? ctx.wins.get(hudWinId) : null;
    if (hudT && !hudT._closed && hudT.aiManaged) showMuseHud(ctx, hudT, toolName);
    try {
      const mcpRes = await ctx.mcpManager.handleToolCall(toolName, args, museClientCtx);
      if (toolName === 'browser_open' || toolName === 'browser_close' || toolName === 'browser_set_window_location') {
        try { ctx.extPopupView?._ensureGatewayAttached?.(); } catch {}
      }
      // If MCP returned an image (e.g. browser_screenshot), embed it cleanly in HTML too
      const imgBlock = Array.isArray(mcpRes?.content) ? mcpRes.content.find((c) => c && c.type === 'image' && c.data) : null;
      if (imgBlock) {
        const mime = imgBlock.mimeType || 'image/jpeg';
        const html = `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>Panvo Local Command &amp; MCP Gateway [${getLocalCmdBootTag()}] - ${escHtml(toolName)}</title><style>body{margin:0;padding:16px;font-family:ui-monospace,Menlo,monospace;background:#0f1117;color:#e2e8f0}img{display:block;max-width:100%;height:auto;border-radius:10px;margin-bottom:12px}pre{margin:0;padding:12px;border-radius:10px;background:#161922;font-size:12px;white-space:pre-wrap}</style></head><body><img src="data:${escHtml(mime)};base64,${imgBlock.data}"><pre>${escHtml(JSON.stringify({ ok: true, tool: toolName }, null, 2))}</pre></body></html>`;
        return { handled: true, ok: true, title: toolName, html, dataUrl: makeDataUrl(html), auditTool: toolName, mcpAudited: true, summary: `[local-cmd] /mcp/call ${toolName} (image)` };
      }
      return {
        ...makeJsonPage(true, { ok: true, tool: toolName, result: mcpRes, openTabs: compactOpenTabs(ctx) }, toolName),
        auditTool: toolName,
        mcpAudited: true,
        summary: `[local-cmd] /mcp/call ${toolName}`,
      };
    } catch (e) {
      return {
        ...makeJsonPage(false, { ok: false, tool: toolName, error: String(e?.message || e) }, `${toolName} ERR`),
        auditTool: toolName,
        mcpAudited: true,
        summary: `[local-cmd] /mcp/call ${toolName} 失败`,
      };
    }
  }

  // ==================== Settings ====================
  if (pathname === '/settings') {
    return { ...buildSettingsPage(ctx), summary: '[local-cmd] /settings' };
  }

  if (pathname === '/settings/wallpaper') {
    if (params.has('url')) {
      const rawWallUrl = String(params.get('url') || '').trim();
      const targetUrl = rawWallUrl.length <= 2048 ? validateHttpUrl(rawWallUrl) : '';
      if (!targetUrl) {
        return {
          ...makeJsonPage(false, { ok: false, error: 'INVALID_WALLPAPER_URL', message: 'url 必须是有效的 http:// 或 https:// 图片地址' }),
          summary: '[local-cmd] /settings/wallpaper 无效 url',
        };
      }
      ctx.store.settings = ctx.store.settings || {};
      ctx.store.settings.customWallpaper = targetUrl;
      ctx.saveStoreSoon?.();
      ctx.sendMain?.('menu-action', 'local-cmd-wallpaper-sync');
      return {
        ...makeJsonPage(true, { ok: true, mode: 'url', url: targetUrl }),
        summary: `[local-cmd] /settings/wallpaper?url=${targetUrl.slice(0, 80)}`,
      };
    }
    if (!params.has('mode')) {
      const s = ctx.store?.settings || {};
      return {
        ...makeJsonPage(true, {
          ok: true,
          readOnly: true,
          bingIdx: Number(s.bingIdx) || 0,
          customWallpaper: s.customWallpaper || '',
          hint: 'Pass ?mode=next, ?mode=today, or ?url=https://... to change wallpaper',
        }),
        summary: '[local-cmd] /settings/wallpaper (只读)',
      };
    }
    const mode = String(params.get('mode') || '').trim().toLowerCase();
    if (mode !== 'next' && mode !== 'today') {
      return { ...makeJsonPage(false, { ok: false, error: 'INVALID_MODE', allowed: ['next', 'today'] }), summary: `[local-cmd] /settings/wallpaper 无效模式: ${mode}` };
    }
    ctx.store.settings = ctx.store.settings || {};
    ctx.store.settings.customWallpaper = '';
    ctx.store.settings.bingIdx = mode === 'today' ? 0 : ((Number(ctx.store.settings.bingIdx) || 0) + 1) % 8;
    ctx.saveStoreSoon?.();
    ctx.sendMain?.('menu-action', 'local-cmd-wallpaper-sync');
    return { ...makeJsonPage(true, { ok: true, mode, bingIdx: ctx.store.settings.bingIdx }), summary: `[local-cmd] /settings/wallpaper?mode=${mode}` };
  }

  if (pathname === '/settings/font') {
    ctx.store.settings = ctx.store.settings || {};
    const updates = {};
    if (params.has('family')) {
      const fam = sanitizeFontFamily(params.get('family'));
      if (!fam) return { ...makeJsonPage(false, { ok: false, error: 'INVALID_FONT_FAMILY' }), summary: '[local-cmd] /settings/font 无效字体名' };
      ctx.store.settings.fontFamily = fam;
      updates.fontFamily = fam;
    }
    if (params.has('size')) {
      const sz = Math.round(Number(params.get('size')));
      if (!Number.isFinite(sz) || sz < 12 || sz > 24) {
        return { ...makeJsonPage(false, { ok: false, error: 'INVALID_FONT_SIZE', range: '12..24' }), summary: `[local-cmd] /settings/font 无效字号` };
      }
      ctx.store.settings.fontSize = sz;
      updates.fontSize = sz;
    }
    if (Object.keys(updates).length) {
      ctx.saveStoreSoon?.();
      ctx.broadcastWebTypography?.();
    }
    return {
      ...makeJsonPage(true, { ok: true, fontFamily: ctx.store.settings.fontFamily || 'system', fontSize: Number(ctx.store.settings.fontSize) || 16 }),
      summary: `[local-cmd] /settings/font ${Object.keys(updates).length ? JSON.stringify(updates) : '(读取)'}`,
    };
  }

  if (pathname === '/settings/whitelist') {
    ctx.store.settings = ctx.store.settings || {};
    const op = String(params.get('op') || 'list').trim().toLowerCase();
    const list = parseWhitelist(ctx.store.settings.tabSleepWhitelist);
    if (op === 'list') {
      return { ...makeJsonPage(true, { ok: true, op, count: list.length, domains: list }), summary: `[local-cmd] /settings/whitelist?op=list (${list.length})` };
    }
    const domain = sanitizeDomain(params.get('domain'));
    if (!domain) return { ...makeJsonPage(false, { ok: false, error: 'INVALID_DOMAIN' }), summary: `[local-cmd] /settings/whitelist 无效域名` };
    if (op === 'add') {
      if (!list.includes(domain)) list.push(domain);
      ctx.store.settings.tabSleepWhitelist = list.join(', ');
      ctx.saveStoreSoon?.();
      return { ...makeJsonPage(true, { ok: true, op, domain, count: list.length, domains: list }), summary: `[local-cmd] /settings/whitelist?op=add&domain=${domain}` };
    }
    if (op === 'remove') {
      const next = list.filter((d) => d !== domain);
      ctx.store.settings.tabSleepWhitelist = next.join(', ');
      ctx.saveStoreSoon?.();
      return { ...makeJsonPage(true, { ok: true, op, domain, count: next.length, domains: next }), summary: `[local-cmd] /settings/whitelist?op=remove&domain=${domain}` };
    }
    return { ...makeJsonPage(false, { ok: false, error: 'INVALID_OP', allowed: ['list', 'add', 'remove'] }), summary: `[local-cmd] /settings/whitelist 无效操作` };
  }

  return {
    ...makeJsonPage(false, { ok: false, error: 'UNKNOWN_COMMAND', path: pathname, docs: `https://${CMD_HOST}/` }),
    summary: `[local-cmd] 未知指令 ${pathname}`,
  };
}

module.exports = {
  CMD_HOST,
  getLocalCmdBootTag,
  getLocalCmdBootAt,
  getLocalCmdPort,
  isLocalCmdUrl,
  isAllowedGatewayNavOrigin,
  isAllowedLocalCmdInitiator,
  validateLocalCmdOrigin,
  isLocalCmdLoopbackUrl,
  getLocalCmdRedirectUrl,
  startLocalCmdServer,
  stopLocalCmdServer,
  handleLocalCmd,
  capturePageSnapshot,
  cleanExtractedText,
  sanitizeDomain,
  parseWhitelist,
  sanitizeFontFamily,
};

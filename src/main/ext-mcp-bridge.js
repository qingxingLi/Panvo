'use strict';
// Extension -> Panvo MCP bridge
// Intercepts chrome.debugger (CDP) calls from chrome-extension:// pages,
// enforces Panvo's existing 3-state MCP tool permissions, and records audit logs.
const { app, ipcMain, session } = require('electron');
const path = require('path');
const os = require('os');
const { CMD_HOST, getLocalCmdBootTag, isLocalCmdLoopbackUrl } = require('./local-cmd');
const { withAiCdpInputBypass } = require('./muse-hud');
const { shouldDetachDebuggerForUrl, ANTI_BOT_CDP_BLOCKED_ERR } = require('./anti-bot');

const BRIDGE_CLIENT_ID = 'ext_bridge';
const BRIDGE_CLIENT_NAME = 'Muse (扩展桥接)';

const HARMLESS_SNAPSHOT_CDP = new Set([
  'Fetch.disable',
  'Network.disable',
  'Page.enable',
  'Page.stopScreencast',
  'Page.screencastFrameAck',
  'Runtime.enable',
  'Runtime.disable',
  'Runtime.releaseObject',
  'Runtime.releaseObjectGroup',
  'DOM.enable',
  'Accessibility.enable',
]);

const READ_ONLY_BRIDGE_CDP = new Set([
  ...HARMLESS_SNAPSHOT_CDP,
  'DOM.disable',
  'DOM.getDocument',
  'DOM.querySelector',
  'DOM.querySelectorAll',
  'DOM.describeNode',
  'DOM.getBoxModel',
  'DOM.getOuterHTML',
  'DOM.getAttributes',
  'DOM.resolveNode',
  'DOM.getContentQuads',
  'DOM.getFrameOwner',
  'DOM.requestChildNodes',
  'DOM.getFlattenedDocument',
  'Accessibility.disable',
  'Accessibility.getFullAXTree',
  'Accessibility.getPartialAXTree',
  'Accessibility.getRootAXNode',
  'Accessibility.getChildAXNodes',
  'Page.disable',
  'Page.getFrameTree',
  'Page.getLayoutMetrics',
  'Page.getNavigationHistory',
  'Page.captureScreenshot',
  'Page.captureSnapshot',
  'CSS.enable',
  'CSS.disable',
  'CSS.getComputedStyleForNode',
  'CSS.getMatchedStylesForNode',
]);

function mapCdpToMcpTool(method) {
  const m = String(method || '').trim();
  if (HARMLESS_SNAPSHOT_CDP.has(m)) return 'browser_snapshot';
  if (m === 'Page.captureScreenshot' || m === 'Page.startScreencast') return 'browser_screenshot';
  if (m === 'Page.navigate' || m === 'Page.reload' || m === 'Page.navigateToHistoryEntry') return 'browser_navigate';
  if (m === 'Input.dispatchMouseEvent') return 'browser_click';
  if (m === 'Input.insertText') return 'browser_type';
  if (m === 'Input.dispatchKeyEvent') return 'browser_key';
  if (m === 'DOM.setFileInputFiles') return 'browser_upload_file';
  if (m.startsWith('Runtime.') || m.startsWith('WebAuthn.') || m.startsWith('Storage.')) return 'browser_eval';
  if (m.startsWith('Fetch.')) return 'browser_intercept_network';
  if (m.startsWith('Network.')) return 'browser_get_network';
  if (m.startsWith('DOM.') || m.startsWith('Accessibility.') || m === 'Page.getFrameTree' || m === 'Page.getLayoutMetrics') {
    return 'browser_snapshot';
  }
  return 'browser_eval';
}

function summarizeCdp(method, params) {
  const m = String(method || '');
  if (m === 'Page.navigate' && params?.url) return `[扩展桥接] 导航到 ${String(params.url).slice(0, 120)}`;
  if (m === 'Runtime.evaluate' || m === 'Runtime.callFunctionOn') {
    const len = String(params?.expression || params?.functionDeclaration || '').length;
    return `[扩展桥接] ${m} [已脱敏, ${len}字]`;
  }
  if (m === 'Input.insertText') {
    return `[扩展桥接] 输入文本 [已脱敏, ${String(params?.text || '').length}字]`;
  }
  return `[扩展桥接] ${m}`;
}

function isMuseOwnTarget(ctx, t) {
  if (!t || t._closed || t.incognito) return false;
  const museProfId = ctx.getMuseProfileId?.() || 'muse';
  if (t.aiOwnerClientId && t.aiOwnerClientId !== 'muse') return false;
  return !!(t.aiOwnerClientId === 'muse' || (t.profileId && t.profileId === museProfId));
}

function isAllowedAiTarget(ctx, t) {
  if (!t || t._closed || t.incognito) return false;
  return !!(isMuseOwnTarget(ctx, t) || t.aiManaged);
}

function getTargetOwnerLabel(t) {
  return String(t?.aiOwnerClientName || t?.aiOwnerClientId || '其他 AI');
}

function validateCdpUploadFiles(files) {
  if (!Array.isArray(files) || !files.length) return;
  const home = os.homedir();
  const blockedSegments = [
    '/.ssh/', '/.aws/', '/.gnupg/', '/.kube/', '/.config/gcloud/',
    '/library/keychains/', '/library/application support/panvo/',
    '/etc/passwd', '/etc/shadow', '/.env', 'id_rsa', 'id_ed25519', '.pem', '.p12', '.key',
  ];
  for (const raw of files) {
    const resolved = path.resolve(String(raw || ''));
    const lower = resolved.replace(/\\/g, '/').toLowerCase();
    if (blockedSegments.some(seg => lower.includes(seg))) {
      throw new Error(`FORBIDDEN: 拒绝上传敏感路径文件 (${path.basename(resolved)})`);
    }
    if (home && !resolved.startsWith(home + path.sep) && !resolved.startsWith('/tmp/') && !resolved.startsWith('/private/tmp/')) {
      throw new Error('FORBIDDEN: 仅允许上传用户主目录或临时目录内的文件');
    }
  }
}

function assertExtSender(event, ctx) {
  const url = String(event?.sender?.getURL?.() || '');
  if (!url.startsWith('chrome-extension://')) {
    throw new Error('FORBIDDEN: ext CDP bridge only accepts chrome-extension:// senders');
  }
  const museId = String(ctx?.findMuseExtension?.()?.id || '').toLowerCase();
  if (!museId) {
    throw new Error('FORBIDDEN: Muse extension is not installed');
  }
  let senderHost = '';
  try { senderHost = new URL(url).hostname.toLowerCase(); } catch {}
  if (senderHost !== museId) {
    throw new Error('FORBIDDEN: ext CDP bridge only accepts the installed Muse extension');
  }
}

function resolveTargetWindow(ctx, target = {}) {
  const tabId = Number(target?.tabId);
  if (Number.isFinite(tabId) && tabId > 0) {
    for (const [winId, t] of ctx.wins.entries()) {
      const wc = t?.view?.webContents;
      if (wc && !wc.isDestroyed() && wc.id === tabId) {
        if (!isAllowedAiTarget(ctx, t)) throw new Error('FORBIDDEN: 仅允许访问 AI 隔离容器窗口，禁止访问个人窗口');
        if (t.humanTakeover) throw new Error('PRIVACY_LOCKED: 该窗口正在人工隐私接管中');
        const own = isMuseOwnTarget(ctx, t);
        return { winId, t, wc, crossContainer: !own, owner: own ? 'Muse' : getTargetOwnerLabel(t) };
      }
    }
    const cwc = ctx.cmdChannelView?.webContents;
    if (cwc && !cwc.isDestroyed() && cwc.id === tabId) {
      return { winId: null, t: null, wc: cwc, isCmdChannel: true, crossContainer: false, owner: 'Muse' };
    }
  }
  if (ctx.focusedId && ctx.wins.has(ctx.focusedId)) {
    const t = ctx.wins.get(ctx.focusedId);
    const wc = t?.view?.webContents;
    if (wc && !wc.isDestroyed() && isAllowedAiTarget(ctx, t)) {
      if (t.humanTakeover) throw new Error('PRIVACY_LOCKED: 该窗口正在人工隐私接管中');
      const own = isMuseOwnTarget(ctx, t);
      return { winId: ctx.focusedId, t, wc, crossContainer: !own, owner: own ? 'Muse' : getTargetOwnerLabel(t) };
    }
  }
  return null;
}

function registerExtMcpBridge(ctx) {
  const hookedWc = new WeakSet();
  const subscribers = new Set(); // WebContents of extension panels/pages listening to CDP events

  const ensurePreloadRegistered = () => {
    try {
      if (typeof app?.isReady === 'function' && !app.isReady()) {
        if (!ensurePreloadRegistered._waiting) {
          ensurePreloadRegistered._waiting = true;
          app.whenReady().then(() => {
            ensurePreloadRegistered._waiting = false;
            ensurePreloadRegistered();
          }).catch(() => {
            ensurePreloadRegistered._waiting = false;
          });
        }
        return;
      }
      const ses = session.fromPartition(ctx.PARTITION);
      if (typeof ses.registerPreloadScript === 'function' && !ses._panvoExtBridgePreloadAdded) {
        ses.registerPreloadScript({
          type: 'frame',
          filePath: path.join(__dirname, '..', 'ext-bridge-preload.js'),
        });
        ses._panvoExtBridgePreloadAdded = true;
      }
    } catch (err) {
      console.warn('[ext-mcp-bridge] registerPreloadScript failed:', err?.message || err);
    }
  };
  ensurePreloadRegistered();

  function trackSubscriber(sender) {
    if (!sender || sender.isDestroyed() || subscribers.has(sender)) return;
    subscribers.add(sender);
    sender.once('destroyed', () => subscribers.delete(sender));
  }

  function broadcast(channel, payload) {
    for (const wc of [...subscribers]) {
      if (wc.isDestroyed()) { subscribers.delete(wc); continue; }
      try { wc.send(channel, payload); } catch {}
    }
  }

  function wireDebuggerEvents(_winId, wc) {
    if (hookedWc.has(wc)) return;
    hookedWc.add(wc);
    wc.debugger.on('message', (_event, method, params) => {
      broadcast('ext:cdp-event', { source: { tabId: wc.id }, method, params });
    });
    wc.debugger.on('detach', (_event, reason) => {
      broadcast('ext:cdp-detach', { source: { tabId: wc.id }, reason: reason || 'target_closed' });
    });
  }

  function recordAudit(entry) {
    try {
      ctx.mcpManager?.recordBridgeAudit?.({
        clientId: BRIDGE_CLIENT_ID,
        clientName: BRIDGE_CLIENT_NAME,
        ...entry,
      });
    } catch {}
  }

  ipcMain.handle('ext:cdp-get-targets', async (event) => {
    assertExtSender(event, ctx);
    trackSubscriber(event.sender);
    const out = [];
    for (const [winId, t] of ctx.wins.entries()) {
      const wc = t?.view?.webContents;
      if (!wc || wc.isDestroyed() || !isAllowedAiTarget(ctx, t)) continue;
      const own = isMuseOwnTarget(ctx, t);
      out.push({
        id: String(wc.id),
        tabId: wc.id,
        winId,
        type: 'page',
        title: t.title || wc.getTitle() || '',
        url: t.url || wc.getURL() || '',
        attached: wc.debugger.isAttached(),
        owner: own ? 'Muse' : getTargetOwnerLabel(t),
        crossContainer: !own,
        access: own ? 'read_write' : 'read_only',
      });
    }
    const cwc = ctx.cmdChannelView?.webContents;
    if (cwc && !cwc.isDestroyed()) {
      const rawCmdUrl = cwc.getURL() || '';
      const safeCmdUrl = (!rawCmdUrl || isLocalCmdLoopbackUrl(rawCmdUrl)) ? ('https' + '://' + CMD_HOST + '/') : rawCmdUrl;
      out.push({
        id: String(cwc.id),
        tabId: cwc.id,
        winId: null,
        type: 'page',
        title: cwc.getTitle() || `Panvo Local Command & MCP Gateway [${getLocalCmdBootTag()}]`,
        url: safeCmdUrl,
        attached: cwc.debugger.isAttached(),
        isCmdChannel: true,
      });
    }
    return out;
  });

  ipcMain.handle('ext:cdp-attach', async (event, target, protocolVersion = '1.3') => {
    assertExtSender(event, ctx);
    trackSubscriber(event.sender);
    const resolved = resolveTargetWindow(ctx, target);
    if (!resolved) throw new Error('Target tab not found');
    const { winId, wc, isCmdChannel } = resolved;
    const curUrl = typeof wc?.getURL === 'function' ? wc.getURL() : '';
    if (!isCmdChannel && shouldDetachDebuggerForUrl(curUrl)) {
      recordAudit({
        winId,
        tool: 'browser_snapshot',
        summary: `[扩展桥接] debugger.attach blocked (${curUrl.slice(0, 120)})`,
        status: 'denied',
        error: ANTI_BOT_CDP_BLOCKED_ERR,
        durationMs: 0,
      });
      throw new Error(ANTI_BOT_CDP_BLOCKED_ERR);
    }
    wireDebuggerEvents(winId, wc);
    const t0 = Date.now();
    try {
      if (!wc.debugger.isAttached()) {
        wc.debugger.attach(String(protocolVersion || '1.3'));
      }
      recordAudit({
        winId,
        tool: 'browser_snapshot',
        summary: `[扩展桥接] debugger.attach (tabId=${wc.id})`,
        status: 'ok',
        durationMs: Date.now() - t0,
      });
      return { ok: true, tabId: wc.id, winId };
    } catch (err) {
      recordAudit({
        winId,
        tool: 'browser_snapshot',
        summary: `[扩展桥接] debugger.attach (tabId=${wc.id})`,
        status: 'error',
        error: String(err?.message || err).slice(0, 200),
        durationMs: Date.now() - t0,
      });
      throw err;
    }
  });

  ipcMain.handle('ext:cdp-detach', async (event, target) => {
    assertExtSender(event, ctx);
    const resolved = resolveTargetWindow(ctx, target);
    if (!resolved) return { ok: false };
    const { winId, wc } = resolved;
    const t0 = Date.now();
    try {
      if (wc.debugger.isAttached()) wc.debugger.detach();
      recordAudit({
        winId,
        tool: 'browser_snapshot',
        summary: `[扩展桥接] debugger.detach (tabId=${wc.id})`,
        status: 'ok',
        durationMs: Date.now() - t0,
      });
      return { ok: true };
    } catch (err) {
      return { ok: false, error: String(err?.message || err) };
    }
  });

  ipcMain.handle('ext:cdp-send-command', async (event, target, method, commandParams = {}) => {
    assertExtSender(event, ctx);
    trackSubscriber(event.sender);
    const resolved = resolveTargetWindow(ctx, target);
    if (!resolved) throw new Error('Target tab not found');
    const { winId, wc, isCmdChannel } = resolved;
    const curUrl = typeof wc?.getURL === 'function' ? wc.getURL() : '';
    if (!isCmdChannel && shouldDetachDebuggerForUrl(curUrl)) {
      try { if (wc.debugger?.isAttached?.()) wc.debugger.detach(); } catch {}
      throw new Error(ANTI_BOT_CDP_BLOCKED_ERR);
    }
    wireDebuggerEvents(winId, wc);

    const methodStr = String(method || '').trim();
    if (methodStr === 'DOM.setFileInputFiles') {
      validateCdpUploadFiles(commandParams?.files);
    }
    const toolName = mapCdpToMcpTool(methodStr);
    const summary = summarizeCdp(methodStr, commandParams);
    const t0 = Date.now();
    const isHarmless = HARMLESS_SNAPSHOT_CDP.has(methodStr);
    const isCrossContainer = !!(resolved.crossContainer && !isCmdChannel);
    const isReadOnlyMethod = READ_ONLY_BRIDGE_CDP.has(methodStr);
    const needCrossContainerApproval = isCrossContainer && !isReadOnlyMethod;
    const effectiveSummary = needCrossContainerApproval
      ? `[跨容器:${resolved.owner}] ${summary}`
      : summary;

    // Muse 独立权限直通（O(1) 判定；跨容器写/控制操作强制弹窗确认）
    if (!isHarmless || needCrossContainerApproval) {
      let check = null;
      if (typeof ctx.checkMuseCdpPermission === 'function') {
        check = await ctx.checkMuseCdpPermission({
          method: methodStr,
          winId,
          summary: effectiveSummary,
          clientId: BRIDGE_CLIENT_ID,
          clientName: BRIDGE_CLIENT_NAME,
          forceAsk: needCrossContainerApproval,
          crossContainerOwner: needCrossContainerApproval ? resolved.owner : '',
        });
      } else if (needCrossContainerApproval) {
        check = {
          allowed: false,
          reason: `FORBIDDEN_CROSS_CONTAINER: 跨容器操作「${resolved.owner}」窗口需要用户弹窗确认`,
        };
      } else if (ctx.mcpManager?.checkBridgePermission) {
        check = await ctx.mcpManager.checkBridgePermission({
          clientId: BRIDGE_CLIENT_ID,
          clientName: BRIDGE_CLIENT_NAME,
          winId,
          toolName,
          summary: effectiveSummary,
        });
      }
      if (check && !check.allowed) {
        recordAudit({
          winId,
          tool: toolName,
          summary: effectiveSummary,
          status: 'error',
          error: check.reason || 'TOOL_PERMISSION_DENIED',
          durationMs: Date.now() - t0,
        });
        throw new Error(check.reason || `TOOL_PERMISSION_DENIED: ${toolName}`);
      }
    }

    const runCdp = async () => {
      if (!wc.debugger.isAttached()) wc.debugger.attach('1.3');
      const mStr = String(method);
      return mStr.startsWith('Input.')
        ? await withAiCdpInputBypass(wc, () => wc.debugger.sendCommand(mStr, commandParams || {}), { allowWheel: mStr === 'Input.dispatchMouseEvent' && commandParams?.type === 'mouseWheel' })
        : await wc.debugger.sendCommand(mStr, commandParams || {});
    };

    try {
      let res;
      try {
        res = await runCdp();
      } catch (firstErr) {
        const msg = String(firstErr?.message || firstErr || '');
        const isNavOrDetach = /Inspected target navigated or closed|Target closed|Debugger is not attached/i.test(msg);
        if (!isCmdChannel || !isNavOrDetach || wc.isDestroyed()) throw firstErr;
        try { if (wc.debugger.isAttached()) wc.debugger.detach(); } catch {}
        await new Promise(r => setTimeout(r, 80));
        if (wc.isDestroyed()) throw firstErr;
        wireDebuggerEvents(winId, wc);
        res = await runCdp();
      }
      recordAudit({
        winId,
        tool: toolName,
        summary,
        status: 'ok',
        durationMs: Date.now() - t0,
      });
      return res;
    } catch (err) {
      recordAudit({
        winId,
        tool: toolName,
        summary,
        status: 'error',
        error: String(err?.message || err).slice(0, 200),
        durationMs: Date.now() - t0,
      });
      throw err;
    }
  });

  return { ensurePreloadRegistered };
}

module.exports = { registerExtMcpBridge, mapCdpToMcpTool };

// Panvo — MCP approval prompts, dangerous-host allowlist & takeover resolution (extracted from mcp.js)

function createMcpApproval({
  wins,
  Notification,
  takeoverNotifications,
  closeTakeoverNotification,
  focusAiWindowFromOs,
  getMainWin,
  getStore,
  saveStore,
  getConfig,
  pendingApprovals,
  pendingTakeovers,
  auth,
  hudCtx,
  emitToRenderer,
  finishTask,
  grantSessionToolAllow,
  grantTempLocalExec,
  releaseAiViewFocus,
  resolveClientProfileId,
  touchAiWin,
  windowSurface,
  activeNotifications,
  appRef,
  hideMuseHud,
  syncAiPipWheelGuard,
  sendState,
  logger,
}) {
  let approvalSeq = 1;

  function extractDangerousHost(wcOrUrl) {
    try {
      const raw = typeof wcOrUrl === 'string'
        ? wcOrUrl
        : (wcOrUrl && !wcOrUrl.isDestroyed?.() && typeof wcOrUrl.getURL === 'function' ? wcOrUrl.getURL() : '');
      if (!raw || !/^https?:\/\//i.test(raw)) return '';
      return new URL(raw).hostname.toLowerCase();
    } catch {
      return '';
    }
  }
  function isDangerousHostAllowed(wcOrUrl) {
    const host = extractDangerousHost(wcOrUrl);
    if (!host) return false;
    const list = getConfig().alwaysAllowDangerousHosts;
    return Array.isArray(list) && list.includes(host);
  }
  function addAlwaysAllowDangerousHost(wcOrUrl) {
    const host = extractDangerousHost(wcOrUrl);
    if (!host) return '';
    const cfg = getConfig();
    if (!cfg.alwaysAllowDangerousHosts.includes(host)) {
      cfg.alwaysAllowDangerousHosts.push(host);
      saveStore();
    }
    return host;
  }

  function createApprovalPrompt({ kind, winId, client, reason, label, toolName, taskId, profileId = '', onApproved, onAllowAlways, timeoutSec = 180, risk = '', riskReason = '', allowTimed = true, cwd = '', command = '', language = '', code = '', filePath = '', fileAction = '', ttlMs = 300000 }) {
    const approvalId = 'apr_' + (approvalSeq++);
    const resolvedProfileId = String(profileId || resolveClientProfileId(client, winId) || '').trim();
    const t = wins.get(winId);
    const approvalUrl = (t?.view?.webContents && !t.view.webContents.isDestroyed?.() && typeof t.view.webContents.getURL === 'function')
      ? (t.view.webContents.getURL() || t?.url || '')
      : (t?.url || '');
    const approvalHost = extractDangerousHost(approvalUrl);
    const effectiveAllowTimed = allowTimed !== false && risk !== 'high';
    const p = new Promise(resolve => {
      const timer = setTimeout(() => {
        pendingApprovals.delete(approvalId);
        closeTakeoverNotification(approvalId);
        emitToRenderer({ type: 'approval-resolved', id: approvalId, winId, kind, status: 'timeout' });
        finishTask(taskId, 'timeout', null, `User did not respond within ${timeoutSec}s.`);
        resolve({ status: 'timeout', approved: false });
      }, Math.round(timeoutSec * 1000));
      if (timer.unref) timer.unref();
      pendingApprovals.set(approvalId, {
        id: approvalId,
        taskId,
        kind,
        toolName: toolName || null,
        profileId: resolvedProfileId,
        winId,
        clientId: client.clientId,
        clientName: client.name,
        reason,
        label,
        host: approvalHost,
        risk: risk || '',
        riskReason: riskReason || '',
        allowTimed: effectiveAllowTimed,
        cwd: cwd || '',
        command: command || '',
        language: language || '',
        code: code || '',
        filePath: filePath || '',
        fileAction: fileAction || '',
        ttlMs,
        createdAt: Date.now(),
        onApproved,
        onAllowAlways,
        resolve,
        timer,
      });
      const eventType = kind === 'eval'
        ? 'eval-permission-requested'
        : (kind === 'local_exec'
          ? 'local-exec-permission-requested'
          : (kind === 'tool' ? 'tool-permission-requested' : 'dangerous-action-requested'));
      emitToRenderer({
        type: eventType,
        id: approvalId,
        taskId,
        winId,
        toolName: toolName || null,
        profileId: resolvedProfileId,
        clientId: client.clientId || '',
        clientName: client.name,
        reason,
        label,
        url: approvalUrl,
        host: approvalHost,
        risk: risk || '',
        riskReason: riskReason || '',
        allowTimed: effectiveAllowTimed,
        cwd: cwd || '',
        command: command || '',
        language: language || '',
        code: code || '',
        filePath: filePath || '',
        fileAction: fileAction || '',
        ttlMs,
        title: t?.title || 'AI 窗口',
      });
      if (Notification.isSupported()) {
        try {
          const lang = getStore()?.settings?.language || 'zh-CN';
          const displayName = client.clientId === 'default' ? (lang === 'en-US' ? 'Master Token' : (lang === 'zh-TW' ? '主權杖' : '主令牌')) : client.name;
          const n = new Notification({
            title: kind === 'eval'
              ? (lang === 'en-US' ? `Panvo · ${displayName} Requests Script Access` : (lang === 'zh-TW' ? `Panvo · ${displayName} 申請暫時指令碼權限` : `Panvo · ${displayName} 申请临时脚本权限`))
              : kind === 'local_exec'
                ? (lang === 'en-US' ? `Panvo · ${displayName} Requests Local Execution` : (lang === 'zh-TW' ? `Panvo · ${displayName} 請求本機執行權限` : `Panvo · ${displayName} 请求本机执行权限`))
                : kind === 'tool'
                  ? (lang === 'en-US' ? `Panvo · ${displayName} Requests Tool Permission` : (lang === 'zh-TW' ? `Panvo · ${displayName} 請求工具權限` : `Panvo · ${displayName} 请求工具权限`))
                  : (lang === 'en-US' ? `Panvo · ${displayName} Requests Action Confirmation` : (lang === 'zh-TW' ? `Panvo · ${displayName} 請求危險操作確認` : `Panvo · ${displayName} 请求危险操作确认`)),
            subtitle: t?.title || (lang === 'en-US' ? 'AI Collab Window' : (lang === 'zh-TW' ? 'AI 協同視窗' : 'AI 协同窗口')),
            body: `${label ? (lang === 'en-US' ? `[${label}] ` : `「${label}」`) : ''}${reason}`,
          });
          activeNotifications.add(n);
          takeoverNotifications.set(approvalId, n);
          n.on('click', () => focusAiWindowFromOs(winId));
          n.on('close', () => {
            activeNotifications.delete(n);
            if (takeoverNotifications.get(approvalId) === n) takeoverNotifications.delete(approvalId);
          });
          n.show();
          const mw = getMainWin();
          if (mw && !mw.isDestroyed() && !mw.isFocused()) appRef?.dock?.bounce?.('informational');
        } catch (err) {
          logger.debug('mcp', 'Approval notification failed', { approvalId, error: String(err?.message || err) });
        }
      }
    });
    return { approvalId, promise: p };
  }

  async function resolveApproval(approvalId, decision = 'deny', opts = {}) {
    const item = pendingApprovals.get(approvalId);
    if (!item) return { ok: false, error: 'Approval request not found or already resolved.' };
    clearTimeout(item.timer);
    pendingApprovals.delete(approvalId);
    closeTakeoverNotification(approvalId);

    const approved = decision === 'allow' || decision === 'allow_once' || decision === 'allow_timed' || decision === 'allow_always';
    if (!approved) {
      const byClient = !!opts.cancelledByClient;
      const finalStatus = byClient ? 'cancelled' : 'denied';
      const errMsg = byClient ? 'Cancelled by AI client.' : 'User denied the request.';
      emitToRenderer({ type: 'approval-resolved', id: approvalId, winId: item.winId, kind: item.kind, status: finalStatus });
      finishTask(item.taskId, finalStatus, { approved: false, decision: byClient ? 'cancelled' : decision, ...(byClient ? { cancelledBy: 'client' } : {}) }, errMsg);
      item.resolve({ status: finalStatus, approved: false });
      return { ok: true, status: finalStatus };
    }

    let execResult = { approved: true, decision };
    try {
      if (item.kind === 'eval') {
        const mode = decision === 'allow_once' ? 'once' : 'timed';
        const dur = Number(opts.durationSec) || 300;
        auth.grantTempEval(item.clientId, item.winId, mode, dur);
        execResult = { approved: true, mode, durationSec: mode === 'once' ? null : dur };
      } else if (item.kind === 'local_exec') {
        // 高危命令禁止 5 分钟免审批或始终允许，仅支持单次放行
        const allowTimedGrant = item.allowTimed !== false && item.risk !== 'high';
        if (decision === 'allow_timed' && allowTimedGrant && item.toolName) {
          const dur = Number(opts.durationSec) || 300;
          grantTempLocalExec(item.clientId, item.profileId, item.toolName, dur);
          execResult = { approved: true, decision: 'allow_timed', durationSec: dur };
        } else {
          execResult = { approved: true, decision: 'allow_once' };
        }
        if (typeof item.onApproved === 'function') {
          execResult = await item.onApproved();
        }
      } else {
        if (item.kind === 'dangerous' && decision === 'allow_always') {
          const host = item.host || extractDangerousHost(wins.get(item.winId)?.view?.webContents || wins.get(item.winId)?.url || '');
          if (host) {
            addAlwaysAllowDangerousHost(`https://${host}/`);
            const queuedSameHost = [];
            for (const [otherId, otherItem] of pendingApprovals.entries()) {
              if (!otherItem || otherItem.kind !== 'dangerous') continue;
              const otherHost = otherItem.host || extractDangerousHost(wins.get(otherItem.winId)?.view?.webContents || wins.get(otherItem.winId)?.url || '');
              if (otherHost && otherHost === host) queuedSameHost.push(otherId);
            }
            for (const otherId of queuedSameHost) {
              resolveApproval(otherId, 'allow').catch(() => {});
            }
          }
          if (typeof item.onAllowAlways === 'function') {
            await item.onAllowAlways();
          }
        } else if (item.kind === 'tool' && decision === 'allow_always') {
          if (item.toolName) {
            grantSessionToolAllow(item.clientId, item.profileId, item.toolName);
            // 自动放行当前队列中同一客户端/身份下相同工具的并发待审弹窗
            const queuedSame = [];
            for (const [otherId, otherItem] of pendingApprovals.entries()) {
              if (!otherItem || otherItem.kind !== 'tool' || otherItem.toolName !== item.toolName) continue;
              const sameClient = !!(item.clientId && otherItem.clientId && otherItem.clientId === item.clientId);
              const sameProfile = !!(item.profileId && otherItem.profileId && otherItem.profileId === item.profileId);
              if (sameClient || sameProfile) queuedSame.push(otherId);
            }
            for (const otherId of queuedSame) {
              resolveApproval(otherId, 'allow_once').catch(() => {});
            }
          }
          if (typeof item.onAllowAlways === 'function') {
            await item.onAllowAlways();
          }
        }
        if (typeof item.onApproved === 'function') {
          execResult = await item.onApproved();
        }
      }
      emitToRenderer({ type: 'approval-resolved', id: approvalId, winId: item.winId, kind: item.kind, status: 'completed' });
      finishTask(item.taskId, 'completed', execResult, null);
      item.resolve({ status: 'completed', approved: true, result: execResult });
      return { ok: true, status: 'completed', result: execResult };
    } catch (err) {
      const msg = String(err?.message || err);
      emitToRenderer({ type: 'approval-resolved', id: approvalId, winId: item.winId, kind: item.kind, status: 'error' });
      finishTask(item.taskId, 'error', null, msg);
      item.resolve({ status: 'error', approved: true, error: msg });
      return { ok: false, error: msg };
    }
  }

  function resolveTakeover(takeoverId, note = 'User completed manual action.', status = 'completed', errorReason = null, opts = {}) {
    const item = pendingTakeovers.get(takeoverId);
    if (!item) return { ok: false, error: 'Takeover request not found or already resolved.' };
    clearTimeout(item.timer);
    pendingTakeovers.delete(takeoverId);
    const finalStatus = status === 'cancelled' ? 'cancelled' : 'completed';
    const t = wins.get(item.winId);
    const wc = t?.view?.webContents;
    const liveUrl = (wc && !wc.isDestroyed() && typeof wc.getURL === 'function' ? wc.getURL() : '') || t?.url || '';
    const liveTitle = (wc && !wc.isDestroyed() && typeof wc.getTitle === 'function' ? wc.getTitle() : '') || t?.title || '';
    const annotations = Array.isArray(t?.aiPendingAnnotations) ? t.aiPendingAnnotations.splice(0) : [];
    if (t) { t.humanTakeover = false; hideMuseHud(hudCtx, t); syncAiPipWheelGuard(t); touchAiWin(t); }
    const returnToDrawer = !opts?.keepExpanded && (item.locationBeforeTakeover === 'drawer' || t?.aiReturnLocation === 'drawer') && t && !t._closed;
    if (opts?.keepExpanded && t) t.aiReturnLocation = null;
    if (returnToDrawer) {
      t.aiPip = true;
      try { t.view?.setBorderRadius?.(11); } catch {}
      t.aiReturnLocation = null;
      syncAiPipWheelGuard(t);
      windowSurface.setLocation(item.winId, 'drawer');
    }
    if (returnToDrawer || t?.aiPip) releaseAiViewFocus(wc, true);
    closeTakeoverNotification(takeoverId);
    emitToRenderer({ type: 'ai-takeover-state', winId: item.winId, active: false });
    emitToRenderer({ type: 'takeover-resolved', id: takeoverId, winId: item.winId, status: finalStatus, returnedToDrawer: !!returnToDrawer });
    const durationMs = Math.max(0, Date.now() - (item.createdAt || Date.now()));
    const resObj = { status: finalStatus, winId: item.winId, durationMs, url: liveUrl, title: liveTitle, annotations, note, location: t ? (t.aiLocation || 'desktop') : 'desktop' };
    if (item.taskId) finishTask(item.taskId, finalStatus, resObj, finalStatus === 'cancelled' ? (errorReason || 'User cancelled takeover.') : null);
    sendState();
    item.resolve(resObj);
    return { ok: true, status: finalStatus, returnedToDrawer: !!returnToDrawer };
  }

  function resolveTakeoverByWinId(winId, note = 'User completed manual action.', status = 'completed', opts = {}) {
    const numId = Number(winId);
    for (const [tid, item] of pendingTakeovers.entries()) {
      if (item && Number(item.winId) === numId) return resolveTakeover(tid, note, status, null, opts);
    }
    return { ok: false };
  }

  return {
    extractDangerousHost,
    isDangerousHostAllowed,
    addAlwaysAllowDangerousHost,
    createApprovalPrompt,
    resolveApproval,
    resolveTakeover,
    resolveTakeoverByWinId,
  };
}

module.exports = { createMcpApproval };

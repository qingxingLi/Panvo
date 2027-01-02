'use strict';
const { WebContentsView, ipcMain, session, Menu, shell, clipboard, nativeImage, dialog, nativeTheme, ShareMenu } = require('electron');
const path = require('path');
const fs = require('fs');
const { sanitizePopHtml } = require('./utils');
const { rootDomainOf } = require('../shared/site-key');
const { AI_PARTITION } = require('./mcp');
const { clearMuseHudTimer, withMuseHudHidden, syncMuseHudOnLoad, showMuseTakeoverHud, syncAiPipWheelGuard } = require('./muse-hud');
const { isLocalCmdUrl, isLocalCmdLoopbackUrl } = require('./local-cmd');
const { AUDIO_THROTTLE_GRACE_MS, isTabAudioProtected } = require('./tab-sleep');
const logger = require('./logger');

function resolveAuthSwitchTarget(rawUrl) {
  const str = String(rawUrl || '').trim();
  if (!str) return { ok: false, errorCode: 'invalid_url' };
  let u;
  try { u = new URL(str); } catch { return { ok: false, errorCode: 'invalid_url' }; }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') {
    return { ok: false, errorCode: 'invalid_url' };
  }
  const primaryDomain = rootDomainOf(u.href);
  if (!primaryDomain) return { ok: false, errorCode: 'invalid_url' };
  let continueUrl = '';
  for (const param of ['continue', 'redirect_uri', 'next', 'return_to', 'returnUrl']) {
    const val = u.searchParams.get(param);
    if (!val) continue;
    try {
      const cu = new URL(val);
      if (cu.protocol === 'http:' || cu.protocol === 'https:') {
        continueUrl = cu.href;
        break;
      }
    } catch {}
  }
  const isGoogleLogin = u.hostname.toLowerCase() === 'accounts.google.com';
  const targetUrl = (isGoogleLogin && continueUrl) ? continueUrl : u.href;
  return {
    ok: true,
    primaryDomain,
    targetUrl,
  };
}

function rebindAiWindowSession(ctx, id, nextPartition, targetUrl) {
  const oldTab = ctx.wins.get(id);
  const oldWc = oldTab?.view?.webContents;
  if (!oldTab || !oldTab.aiManaged || !oldWc || oldWc.isDestroyed()) {
    return { ok: false, errorCode: 'not_ai_window' };
  }
  const origPart = oldTab._origAiPartition || oldTab.aiPartition || AI_PARTITION;
  const snap = {
    aiOwnerClientId: oldTab.aiOwnerClientId,
    aiOwnerClientName: oldTab.aiOwnerClientName,
    aiOwnerColor: oldTab.aiOwnerColor,
    aiAlias: oldTab.aiAlias,
    aiPip: !!oldTab.aiPip,
    aiLocation: oldTab.aiLocation,
    aiRendering: oldTab.aiRendering,
    humanTakeover: !!(oldTab.humanTakeover || ctx.mcpManager?.hasPendingTakeover?.(id)),
    bounds: oldTab.bounds ? { ...oldTab.bounds } : null,
    visible: !!oldTab.visible,
    aiNormalZoom: oldTab.aiNormalZoom,
    aiAutoFit: oldTab.aiAutoFit,
  };

  // Tear down old WebContentsView in-place without invoking mcpManager.onWindowClosed(id)
  clearTimeout(oldTab.autoModeTimer);
  clearTimeout(oldTab.fitTimer);
  clearTimeout(oldTab.fitTimer2);
  clearTimeout(oldTab._authCloseTimer);
  clearTimeout(oldTab._aiZoomFallbackTimer);
  clearTimeout(oldTab._aiPipZoomTimer);
  clearTimeout(oldTab._loadWatchTimer);
  clearTimeout(oldTab._detachGatewayTimer);
  clearTimeout(oldTab._bgSampleTimer);
  clearTimeout(oldTab._bgSampleTimer2);
  clearMuseHudTimer(oldTab);
  ctx.destroyAiHudPill?.(id, { clearState: true });
  oldTab._closed = true;
  if (oldTab.wcId) ctx.winsByWcId?.delete?.(oldTab.wcId);
  try { if (oldWc.debugger?.isAttached?.()) oldWc.debugger.detach(); } catch {}
  try { if (ctx.win && !ctx.win.isDestroyed() && oldTab.view) ctx.win.contentView.removeChildView(oldTab.view); } catch {}
  try {
    const hw = ctx.mcpManager?.windowSurface?.getHostWindow?.();
    if (hw && !hw.isDestroyed?.() && oldTab.view) hw.contentView?.removeChildView?.(oldTab.view);
  } catch {}
  try { oldWc.removeAllListeners(); oldWc.close?.(); } catch {}

  ctx.createWin(targetUrl, '', id, false, '', {
    aiManaged: true,
    partition: nextPartition,
    initialBounds: snap.bounds || undefined,
  });
  const nextTab = ctx.wins.get(id);
  if (!nextTab) return { ok: false, errorCode: 'rebind_failed' };

  nextTab.aiOwnerClientId = snap.aiOwnerClientId;
  nextTab.aiOwnerClientName = snap.aiOwnerClientName;
  nextTab.aiOwnerColor = snap.aiOwnerColor;
  nextTab.aiAlias = snap.aiAlias;
  nextTab.aiPip = snap.aiPip;
  nextTab.aiLocation = snap.aiLocation;
  nextTab.aiRendering = snap.aiRendering;
  nextTab.humanTakeover = snap.humanTakeover;
  nextTab.aiNormalZoom = snap.aiNormalZoom;
  nextTab.aiAutoFit = snap.aiAutoFit;
  nextTab.aiPartition = nextPartition;
  nextTab._origAiPartition = origPart;
  nextTab.aiSharedPersonalSession = nextPartition === ctx.PARTITION;

  const mountedInHost = Boolean(ctx.mcpManager?.windowSurface?.syncHostPlacement?.(nextTab));
  if (!mountedInHost && snap.visible && nextTab.view) {
    nextTab.visible = true;
    try { nextTab.view.setVisible(true); } catch {}
    try { nextTab.view.webContents?.focus?.(); } catch {}
  }
  syncAiPipWheelGuard(nextTab);
  if (nextTab.humanTakeover) {
    showMuseTakeoverHud(ctx, nextTab);
  } else {
    syncMuseHudOnLoad(ctx, nextTab);
  }
  ctx.lastWinOrderKey = '';
  try { ctx.sendMain?.('relayout'); } catch {}
  try { ctx.sendState?.(); } catch {}
  return {
    ok: true,
    shared: nextTab.aiSharedPersonalSession,
    partition: nextPartition,
    targetUrl,
  };
}

function registerWindowsIpc(ctx) {
  ipcMain.handle('win:create', (e, url, siteKeyHint, opts) => {
    const createOpts = {};
    if (opts?.initialBounds) createOpts.initialBounds = opts.initialBounds;
    if (opts?.extBackground) createOpts.extBackground = true;
    if (opts?.lazySleep) createOpts.lazySleep = true;
    if (opts?.title) createOpts.title = String(opts.title).slice(0, 200);
    const parentAi = opts?.parentAiWinId != null ? ctx.wins.get(Number(opts.parentAiWinId)) : null;
    const inheritAi = Boolean(parentAi && parentAi.aiManaged && !parentAi._closed);
    if (inheritAi) {
      createOpts.aiManaged = true;
      if (parentAi.aiPartition || parentAi.partition) {
        createOpts.partition = parentAi.aiPartition || parentAi.partition;
      }
    }
    if (isLocalCmdUrl(url) || isLocalCmdLoopbackUrl(url)) {
      createOpts.extBackground = true;
      createOpts.hiddenGateway = true;
    }
    const newId = ctx.createWin(
      url,
      siteKeyHint,
      undefined,
      !!opts?.incognito,
      opts?.profileId || (inheritAi ? (parentAi.profileId || '') : ''),
      Object.keys(createOpts).length ? createOpts : undefined
    );
    if (inheritAi) {
      const nt = ctx.wins.get(newId);
      if (nt) {
        nt.aiOwnerClientId = parentAi.aiOwnerClientId || null;
        nt.aiOwnerClientName = parentAi.aiOwnerClientName || '';
        nt.aiOwnerColor = parentAi.aiOwnerColor || '';
        nt.aiPartition = parentAi.aiPartition || parentAi.partition || '';
        nt.aiLocation = parentAi.aiLocation || 'desktop';
        nt.aiPip = !!parentAi.aiPip;
        nt.humanTakeover = !!parentAi.humanTakeover;
        if (parentAi.aiNormalZoom) nt.aiNormalZoom = parentAi.aiNormalZoom;
      }
    }
    return newId;
  });
  ipcMain.on('net:preconnect', (e, url) => {
    if (ctx.store?.settings?.perfPreconnect === false || !url) return;
    try { ctx.preconnectForUrl(session.fromPartition(ctx.PARTITION), url); } catch {}
  });
  ipcMain.handle('profile:clear', async (e, id) => {
    ctx.assertMainSender(e);
    const cleanId = String(id || '').replace(/[^a-zA-Z0-9_-]/g, '');
    if (!cleanId) return { ok: false };
    try {
      const prof = (ctx.store?.profiles || []).find(p => p && p.id === cleanId);
      const part = prof?.partition || ('persist:cayo_prof_' + cleanId);
      await session.fromPartition(part).clearStorageData();
      return { ok: true };
    } catch (err) { return { ok: false, error: err?.message || '清理失败' }; }
  });
  ipcMain.handle('mcp:status', (e) => { ctx.assertMainSender(e); return ctx.mcpManager ? ctx.mcpManager.getStatus() : { enabled: false, running: false, aiWindows: [], pendingTakeovers: [], pendingApprovals: [], clients: [] }; });
  ipcMain.handle('mcp:update', (e, patch) => { ctx.assertMainSender(e); return ctx.mcpManager ? ctx.mcpManager.updateConfig(patch) : { enabled: false, running: false }; });
  ipcMain.handle('mcp:regen-token', (e) => { ctx.assertMainSender(e); return ctx.mcpManager ? ctx.mcpManager.regenerateToken() : { enabled: false, running: false }; });
  ipcMain.handle('mcp:clear-data', (e, partition) => { ctx.assertMainSender(e); return ctx.mcpManager ? ctx.mcpManager.clearAiContainerData(partition) : { ok: false }; });
  ipcMain.handle('mcp:takeover-done', (e, id, note, status) => { ctx.assertMainSender(e); return ctx.mcpManager ? ctx.mcpManager.resolveTakeover(id, note, status) : { ok: false }; });
  ipcMain.handle('mcp:add-client', (e, payload) => { ctx.assertMainSender(e); return ctx.mcpManager ? ctx.mcpManager.addClient(payload) : { ok: false }; });
  ipcMain.handle('mcp:update-client', (e, id, patch) => { ctx.assertMainSender(e); return ctx.mcpManager ? ctx.mcpManager.updateClient(id, patch) : { ok: false }; });
  ipcMain.handle('mcp:delete-client', (e, id) => { ctx.assertMainSender(e); return ctx.mcpManager ? ctx.mcpManager.deleteClient(id) : { ok: false }; });
  ipcMain.handle('mcp:release-owner', (e, winId) => { ctx.assertMainSender(e); return ctx.mcpManager ? ctx.mcpManager.releaseWindowOwnership(winId) : { ok: false }; });
  ipcMain.handle('mcp:transfer-owner', (e, winId, targetClientId) => {
    ctx.assertMainSender(e);
    return ctx.mcpManager ? ctx.mcpManager.transferWindowOwnership(winId, targetClientId) : { ok: false };
  });
  ipcMain.handle('mcp:convert-to-personal', (e, winId, profileId) => {
    ctx.assertMainSender(e);
    const id = Number(winId);
    const oldTab = ctx.wins.get(id);
    const oldWc = oldTab?.view?.webContents;
    if (!oldTab || !oldTab.aiManaged || !oldWc || oldWc.isDestroyed()) {
      return { ok: false, errorCode: 'not_ai_window' };
    }
    const rawProfId = String(profileId || '').replace(/[^a-zA-Z0-9_-]/g, '');
    let cleanProfId = '';
    if (rawProfId) {
      const prof = (ctx.store?.profiles || []).find(p => p && p.id === rawProfId);
      if (prof && prof.kind !== 'ai' && prof.id !== 'muse' && prof.id !== 'ai_default') {
        cleanProfId = prof.id;
      }
    }
    const targetUrl = (() => {
      try { return oldWc.getURL() || oldTab.url || 'about:blank'; } catch { return oldTab.url || 'about:blank'; }
    })();
    const snap = {
      bounds: oldTab.bounds ? { ...oldTab.bounds } : null,
      visible: !!oldTab.visible,
    };
    clearTimeout(oldTab.autoModeTimer);
    clearTimeout(oldTab.fitTimer);
    clearTimeout(oldTab.fitTimer2);
    clearTimeout(oldTab._authCloseTimer);
    clearTimeout(oldTab._aiZoomFallbackTimer);
    clearTimeout(oldTab._aiPipZoomTimer);
    clearTimeout(oldTab._loadWatchTimer);
    clearTimeout(oldTab._detachGatewayTimer);
    clearTimeout(oldTab._bgSampleTimer);
    clearTimeout(oldTab._bgSampleTimer2);
    clearMuseHudTimer(oldTab);
    ctx.destroyAiHudPill?.(id, { clearState: true });
    oldTab._closed = true;
    if (oldTab.wcId) ctx.winsByWcId?.delete?.(oldTab.wcId);
    try { ctx.mcpManager?.onWindowClosed?.(id, oldTab.view); } catch {}
    try { if (oldWc.debugger?.isAttached?.()) oldWc.debugger.detach(); } catch {}
    try { if (ctx.win && !ctx.win.isDestroyed() && oldTab.view) ctx.win.contentView.removeChildView(oldTab.view); } catch {}
    try {
      const hw = ctx.mcpManager?.windowSurface?.getHostWindow?.();
      if (hw && !hw.isDestroyed?.() && oldTab.view) hw.contentView?.removeChildView?.(oldTab.view);
    } catch {}
    try { oldWc.removeAllListeners(); oldWc.close?.(); } catch {}

    ctx.createWin(targetUrl, '', id, false, cleanProfId, {
      initialBounds: snap.bounds || undefined,
    });
    const nextTab = ctx.wins.get(id);
    if (!nextTab) return { ok: false, errorCode: 'rebind_failed' };
    if (snap.visible && nextTab.view) {
      nextTab.visible = true;
      try { nextTab.view.setVisible(true); } catch {}
      try { nextTab.view.webContents?.focus?.(); } catch {}
    }
    ctx.lastWinOrderKey = '';
    try { ctx.sendMain?.('relayout'); } catch {}
    try { ctx.sendState?.(); } catch {}
    return { ok: true, winId: id, profileId: cleanProfId, url: targetUrl };
  });
  ipcMain.handle('mcp:approval-resolve', (e, id, decision, opts) => { ctx.assertMainSender(e); return ctx.mcpManager ? ctx.mcpManager.resolveApproval(id, decision, opts) : { ok: false }; });
  ipcMain.handle('mcp:audit-logs', (e, filter) => { ctx.assertMainSender(e); return ctx.mcpManager ? ctx.mcpManager.getAuditLogs(filter) : []; });
  ipcMain.handle('mcp:pick-download-dir', async (e) => {
    ctx.assertMainSender(e);
    if (!ctx.mcpManager) return { ok: false };
    const r = await dialog.showOpenDialog(ctx.win, { title: '选择 AI 下载保存目录', properties: ['openDirectory', 'createDirectory'] });
    if (r.canceled || !r.filePaths?.[0]) return { ok: false, canceled: true };
    const dir = r.filePaths[0];
    ctx.mcpManager.updateConfig({ aiDownloadDir: dir });
    return { ok: true, dir };
  });
  ipcMain.handle('mcp:pick-workspace-folders', async (e, profileId) => {
    ctx.assertMainSender(e);
    if (!ctx.mcpManager) return { ok: false };
    const pid = String(profileId || '').trim();
    if (!pid) return { ok: false, error: 'profileId is required' };
    const r = await dialog.showOpenDialog(ctx.win, {
      properties: ['openDirectory', 'multiSelections'],
    });
    if (r.canceled || !Array.isArray(r.filePaths) || !r.filePaths.length) {
      return { ok: true, canceled: true, added: [], blocked: [], status: ctx.mcpManager.getStatus() };
    }
    const status = await ctx.mcpManager.updateConfig({
      profileId: pid,
      addLocalWorkspaceFolders: r.filePaths,
    });
    const blocked = Array.isArray(status?.blockedWorkspaceFolders) ? status.blockedWorkspaceFolders : [];
    const blockedSet = new Set(blocked.map(b => b.path));
    const added = r.filePaths.map(p => path.resolve(String(p || '').trim())).filter(p => p && !blockedSet.has(p));
    return { ok: true, canceled: false, added, blocked, status };
  });
  ipcMain.handle('mcp:focus-win', (e, winId) => {
    if (ctx.win && !ctx.win.isDestroyed()) ctx.win.webContents.send('mcp-event', { type: 'ai-window-focus', winId: Number(winId) });
    return { ok: true };
  });
  ipcMain.handle('mcp:close-win', (e, winId) => {
    const id = Number(winId);
    const t = ctx.wins.get(id);
    if (t && t.aiManaged) {
      ctx.closeWin(id);
      if (ctx.win && !ctx.win.isDestroyed()) ctx.win.webContents.send('mcp-event', { type: 'ai-window-closed', winId: id });
      return { ok: true };
    }
    return { ok: false };
  });
  ipcMain.handle('mcp:set-mode', (e, winId, mode, bounds, opts) => {
    if (!ctx.mcpManager) return { ok: false };
    try {
      const res = ctx.mcpManager.setAiWindowMode(winId, mode, true, bounds || null, null, opts || null);
      ctx.lastWinOrderKey = '';
      if (mode === 'pip') {
        if (ctx.focusedId === Number(winId)) ctx.focusedId = null;
      }
      return res;
    } catch (err) { return { ok: false, error: String(err?.message || err) }; }
  });
  ipcMain.handle('mcp:set-location', (e, winId, location, desktopBounds, opts) => {
    ctx.assertMainSender(e);
    if (!ctx.mcpManager) return { ok: false };
    try {
      const extra = (opts && typeof opts === 'object') ? opts : {};
      const isOptsObj = desktopBounds && typeof desktopBounds === 'object' && ('temporary' in desktopBounds) && !('width' in desktopBounds);
      const boundsVal = isOptsObj ? undefined : (desktopBounds === undefined ? undefined : desktopBounds);
      const temporary = !!(extra.temporary || (isOptsObj && desktopBounds.temporary));
      const res = ctx.mcpManager.setAiWindowLocation(winId, location, { fromRenderer: true, desktopBounds: boundsVal, temporary });
      ctx.lastWinOrderKey = '';
      return res;
    } catch (err) { return { ok: false, error: String(err?.message || err) }; }
  });
  ipcMain.handle('mcp:batch-location', (e, winIds, location) => {
    ctx.assertMainSender(e);
    if (!ctx.mcpManager) return { ok: false };
    try {
      const res = ctx.mcpManager.batchSetAiWindowLocation(winIds, location, { fromRenderer: true });
      ctx.lastWinOrderKey = '';
      return res;
    } catch (err) { return { ok: false, error: String(err?.message || err) }; }
  });
  ipcMain.handle('mcp:restore-active', async (e) => {
    ctx.assertMainSender(e);
    if (!ctx.mcpManager || typeof ctx.mcpManager.restoreActiveAiWindows !== 'function') return { ok: false, windows: [] };
    try { return await ctx.mcpManager.restoreActiveAiWindows(); }
    catch (err) { return { ok: false, error: String(err?.message || err), windows: [] }; }
  });
  ipcMain.handle('mcp:sync-personal-auth', async (e, winId, opts = {}) => {
    ctx.assertMainSender(e);
    const id = Number(winId);
    const t = ctx.wins.get(id);
    const wc = t?.view?.webContents;
    if (!t || !t.aiManaged || !wc || wc.isDestroyed()) {
      return { ok: false, errorCode: 'not_ai_window' };
    }
    const curUrl = (() => { try { return wc.getURL() || t.url || ''; } catch { return t.url || ''; } })();
    const plan = resolveAuthSwitchTarget(curUrl);
    if (!plan.ok) return { ok: false, errorCode: 'invalid_url' };
    const alreadyShared = Boolean(t.aiSharedPersonalSession);
    if (!alreadyShared) {
      const confirmTitle = String(opts?.confirmTitle || 'Mount Personal Session');
      const confirmMessage = String(opts?.confirmMessage || '').replace(/\{domain\}/g, plan.primaryDomain);
      const confirmDetail = String(opts?.confirmDetail || '');
      const allowLabel = String(opts?.allowLabel || 'Allow');
      const cancelLabel = String(opts?.cancelLabel || 'Cancel');
      const r = await dialog.showMessageBox(ctx.win, {
        type: 'question',
        buttons: [allowLabel, cancelLabel],
        defaultId: 0,
        cancelId: 1,
        title: confirmTitle,
        message: confirmMessage || confirmTitle,
        detail: confirmDetail,
        noLink: true,
      });
      if (r.response !== 0) {
        return { ok: false, canceled: true, shared: false, domain: plan.primaryDomain };
      }
      const res = rebindAiWindowSession(ctx, id, ctx.PARTITION, plan.targetUrl);
      return { ...res, domain: plan.primaryDomain };
    }
    const origPart = t._origAiPartition || AI_PARTITION;
    const res = rebindAiWindowSession(ctx, id, origPart, plan.targetUrl);
    return { ...res, domain: plan.primaryDomain };
  });
  ipcMain.on('desktop:focus', () => {
    try {
      if (ctx.win && !ctx.win.isDestroyed() && ctx.win.webContents && !ctx.win.webContents.isDestroyed()) {
        ctx.win.webContents.focus();
      }
    } catch {}
  });
  ipcMain.on('win:close', (e, id) => {
    const t = ctx.wins.get(id);
    if (t?.hiddenGateway && t?._detachingGatewayCard) return;
    ctx.closeWin(id);
  });
  ipcMain.handle('win:hide-now', (e, ids, detach = false) => {
    const list = Array.isArray(ids) ? ids : [ids];
    const now = Date.now();
    for (const id of list) {
      if (ctx.linkPreviewOwnerId === id) ctx.hideLinkPreview?.(true, id);
      const t = ctx.wins.get(id);
      if (t && t.view && !t._closed) {
        try {
          if (detach) t._closing = true;
          if (t.visible) t.lastActiveAt = now;
          t._hiddenAt = now;
          t._lastMouseDownAt = 0;
          t._offscreenPrewarm = false;
          t.view.setVisible(false);
          t.visible = false;
          if (t.aiManaged) ctx.destroyAiHudPill?.(id, { keepState: !detach });
          if (detach && ctx.win && !ctx.win.isDestroyed()) {
            try { ctx.win.contentView.removeChildView(t.view); } catch {}
          }
          if (detach && t.view.webContents && !t.view.webContents.isDestroyed()) {
            t.view.webContents.setBackgroundThrottling(true);
          }
        } catch {}
      }
    }
    return true;
  });
  ipcMain.on('win:focus', (e, id) => {
    let t = ctx.wins.get(id);
    if (t && (t._closed || t._closing || t.hiddenGateway || isLocalCmdUrl(t.url) || isLocalCmdLoopbackUrl(t.url))) return;
    if (t && t.aiManaged && (t.aiPip || t.aiLocation === 'drawer')) return;
    if (ctx.linkPreviewOwnerId && ctx.linkPreviewOwnerId !== id) ctx.hideLinkPreview?.(true);
    ctx.focusedId = id;
    if (t) {
      t.lastActiveAt = Date.now();
      t._sleepGen = (t._sleepGen || 0) + 1;
      ctx.cancelHiddenTabSleep?.(id);
      if (t.sleeping) {
        t = ctx.wakeWin?.(id) || t;
        setTimeout(() => { try { ctx.runEventDrivenTabSleep?.('overflow'); } catch {} }, 0).unref?.();
      }
      ctx.cancelBgThrottle?.(t);
      if (t.view && !t.view.webContents.isDestroyed()) {
        try { t.view.webContents.setBackgroundThrottling(false); } catch {}
      }
      if (ctx.chromeExts && !ctx.isMuseGatewayLocked?.() && !t.incognito && !String(t.url || '').startsWith('chrome-extension://') && t.view && !t.view.webContents.isDestroyed()) {
        try { ctx.chromeExts.selectTab(t.view.webContents); } catch {}
      }
      t._focusFromRendererAt = Date.now();
      if (!t.aiManaged && t.view?.webContents && !t.view.webContents.isDestroyed()) {
        ctx._lastUserFocusWc = t.view.webContents;
      }
      t.view?.webContents?.focus();
      if (t.notifyCount) { t.notifyCount = 0; ctx.recomputeSiteBadge(t.siteKey); }
    } else if (ctx.win && !ctx.win.isDestroyed()) {
      try { ctx.win.webContents.focus(); } catch {}
    }
    ctx.sendState();
  });
  ipcMain.handle('badges:get', () => ctx.getBadgesPayload());
  ipcMain.handle('badges:toggle-bg', (e, url, title) => {
    const sk = ctx.siteKeyOf(url);
    if (!sk) return { ok: false };
    ctx.store.badgeBgSites = ctx.store.badgeBgSites || {};
    let enabled = false;
    if (ctx.store.badgeBgSites[sk]) {
      delete ctx.store.badgeBgSites[sk];
      ctx.stopBgMonitor(sk);
    } else {
      ctx.store.badgeBgSites[sk] = { url, title: title || sk, addedAt: Date.now() };
      enabled = true;
      ctx.syncBgMonitors();
    }
    ctx.saveStore();
    ctx.recomputeSiteBadge(sk);
    ctx.broadcastBadges(true);
    return { ok: true, enabled, siteKey: sk, ...ctx.getBadgesPayload() };
  });
  ipcMain.handle('notify:set-site', (e, siteKey, patch) => {
    const sk = String(siteKey || '').trim() || ctx.siteKeyOf(patch?.url || '');
    if (!sk) return { ok: false };
    ctx.store.notifySites = ctx.store.notifySites || {};
    const prev = ctx.store.notifySites[sk] || { url: patch?.url || ('https://' + sk), title: patch?.title || sk, enabled: true, style: 'inherit', sound: 'inherit', badge: 'inherit', preview: 'inherit' };
    const next = Object.assign({}, prev, patch || {}, { updatedAt: Date.now() });
    if ('bgMonitor' in next) {
      const wantBg = !!next.bgMonitor;
      delete next.bgMonitor;
      ctx.store.badgeBgSites = ctx.store.badgeBgSites || {};
      if (wantBg) ctx.store.badgeBgSites[sk] = { url: next.url || ('https://' + sk), title: next.title || sk, addedAt: Date.now() };
      else { delete ctx.store.badgeBgSites[sk]; ctx.stopBgMonitor(sk); }
      ctx.syncBgMonitors();
    }
    ctx.store.notifySites[sk] = next;
    ctx.saveStore();
    ctx.recomputeSiteBadge(sk);
    ctx.broadcastBadges(true);
    return { ok: true, siteKey: sk, site: next, ...ctx.getBadgesPayload() };
  });
  ipcMain.handle('notify:remove-site', (e, siteKey) => {
    const sk = String(siteKey || '').trim();
    if (!sk) return { ok: false };
    if (ctx.store?.notifySites?.[sk]) delete ctx.store.notifySites[sk];
    if (ctx.store?.badgeBgSites?.[sk]) { delete ctx.store.badgeBgSites[sk]; ctx.stopBgMonitor(sk); }
    ctx.saveStore();
    ctx.recomputeSiteBadge(sk);
    ctx.broadcastBadges(true);
    return { ok: true, siteKey: sk, ...ctx.getBadgesPayload() };
  });
  ipcMain.handle('notify:test', (e, opts) => {
    const o = opts && typeof opts === 'object' ? opts : {};
    const sk = o.siteKey || ctx.siteKeyOf(o.url || '') || '';
    return ctx.dispatchSiteNotification({
      siteKey: sk,
      url: o.url || '',
      siteTitle: o.siteTitle || 'Panvo',
      title: o.title || (sk ? (ctx.resolveSiteMeta(sk, o.url, o.siteTitle).title + ' · 测试通知') : 'Panvo · 测试通知'),
      body: o.body || '这是一条实时通知测试消息，点击可直接跳转到对应网站窗口。',
      bypassCooldown: true,
      source: 'test',
    });
  });
  ipcMain.handle('notify:clear-badge', (e, siteKey) => {
    const sk = String(siteKey || '').trim();
    if (!sk) return { ok: false };
    ctx.siteBadges.delete(sk);
    if (ctx.store?.siteBadges?.[sk]) delete ctx.store.siteBadges[sk];
    for (const t of ctx.wins.values()) { if (t.siteKey === sk) { t.notifyCount = 0; t.badgeCount = 0; t.badgeDot = false; t.appBadge = 0; } }
    const bg = ctx.bgMonitors.get(sk); if (bg) { bg.notifyCount = 0; bg.badgeCount = 0; bg.badgeDot = false; bg.appBadge = 0; }
    ctx.prevKnownBadgeCount.set(sk, 0);
    ctx.saveStore();
    ctx.broadcastBadges(true);
    return { ok: true, ...ctx.getBadgesPayload() };
  });

  ipcMain.on('win:pre-adapt', (e, id, b, opts = {}) => {
    if (ctx.htmlFsId && !ctx.wins.has(ctx.htmlFsId)) ctx.htmlFsId = null;
    if (ctx.htmlFsId || !b) return;
    const t = ctx.wins.get(id);
    if (!t || t._closed || t._closing || t.hiddenGateway || !t.view || !t.view.webContents || t.view.webContents.isDestroyed()) return;
    const nb = { x: Math.round(b.x), y: Math.round(b.y), width: Math.max(0, Math.round(b.width)), height: Math.max(0, Math.round(b.height)) };
    const nextRadius = b.fullscreen ? 0 : (t.aiPip ? 11 : 12);
    if (t._borderRadius !== nextRadius) {
      try { t.view.setBorderRadius?.(nextRadius); } catch {}
      t._borderRadius = nextRadius;
    }
    if (nb.width < 120 || nb.height < 80) return;
    const ob = t.bounds;
    if (t.aiManaged) {
      clearTimeout(t._aiZoomFallbackTimer);
      clearTimeout(t._aiPipZoomTimer);
      clearTimeout(t.autoModeTimer);
      clearTimeout(t.fitTimer);
      clearTimeout(t.fitTimer2);
      if (t.aiLocation === 'drawer') {
        ctx.destroyAiHudPill?.(id, { clearState: true });
        return;
      }
      try { t.view.webContents.setBackgroundThrottling(false); } catch {}
      const widthChanged = !ob || ob.width !== nb.width;
      if (!t.aiPip && widthChanged) ctx.applyInstantFit(t, nb.width);
      if (!ob || ob.x !== nb.x || ob.y !== nb.y || ob.width !== nb.width || ob.height !== nb.height) {
        t.view.setBounds(nb);
        t.bounds = nb;
      }
      if (t.aiPip) {
        ctx.destroyAiHudPill?.(id, { clearState: true });
        const pipZ = ctx.calcAiPipZoom(t, nb.width);
        t.zoom = pipZ;
        t.effectiveZoom = pipZ;
        try {
          if (Math.abs((t.view.webContents.getZoomFactor() || 1) - pipZ) >= 0.01) {
            t.view.webContents.setZoomFactor(pipZ);
          }
        } catch {}
        t.fitTimer = setTimeout(() => ctx.applyAutoFit(t), opts.immediate ? 60 : 140);
      } else {
        const baseZ = Math.min(2.5, Math.max(0.5, Number(t.aiNormalZoom) || 1));
        if ((t.view.webContents.getZoomFactor() || 1) < 0.5) {
          const z = (t.effectiveZoom && t.effectiveZoom >= 0.58) ? t.effectiveZoom : baseZ;
          t.zoom = baseZ;
          t.effectiveZoom = z;
          try { t.view.webContents.setZoomFactor(z); } catch {}
        }
        t.fitTimer = setTimeout(() => ctx.applyAutoFit(t), opts.immediate ? 60 : 140);
      }
      t.preAdaptedW = nb.width;
      t.preAdaptedAt = Date.now();
      ctx.sendState();
      return;
    }
    const widthChanged = !ob || ob.width !== nb.width;
    if (opts.thumb) t._veilThumb = String(opts.thumb);
    if (widthChanged || !ob || ob.height !== nb.height) t._needSettleVeil = true;
    const pref = ctx.getSitePref(t.siteKey);
    ctx.cancelBgThrottle?.(t);
    try { t.view.webContents.setBackgroundThrottling(false); } catch {}
    // On Windows, moving a WebContentsView to (-20000, -20000) does not resize its Chromium surface;
    // keep bounds updated here and let the top-level resizeVeilView cover the live settle on reveal.
    const shouldPrewarm = Boolean(process.platform !== 'win32' && opts.immediate && !t.visible && !ctx.viewsHidden && nb.width >= 120 && nb.height >= 80);
    if (shouldPrewarm) {
      if (widthChanged) ctx.applyInstantFit(t, nb.width);
      t._offscreenPrewarm = true;
      try {
        t.view.setBounds({ x: -20000, y: -20000, width: nb.width, height: nb.height });
        t.view.setVisible(true);
      } catch {}
      t.bounds = nb;
      t.view.webContents.executeJavaScript('try{window.dispatchEvent(new Event("resize"))}catch{}').catch(() => {});
    } else if (!ob || ob.x !== nb.x || ob.y !== nb.y || ob.width !== nb.width || ob.height !== nb.height) {
      if (process.platform !== 'win32' && widthChanged) ctx.applyInstantFit(t, nb.width);
      t.view.setBounds(nb);
      t.bounds = nb;
      if (process.platform === 'win32' && !t.visible && !ctx.viewsHidden && widthChanged && nb.width >= 120 && nb.height >= 80) {
        if (t._winPrecommitT) { clearTimeout(t._winPrecommitT); t._winPrecommitT = null; }
        const targetW = nb.width;
        const targetB = { ...nb };
        t._winPrecommitT = setTimeout(() => {
          t._winPrecommitT = null;
          if (t._closed || t._closing || t.visible || ctx.viewsHidden || !t.view || t.view.webContents.isDestroyed()) return;
          try { ctx.applyInstantFit(t, targetW); } catch {}
          try { t.view.setBounds(targetB); } catch {}
          try { t.view.webContents.executeJavaScript('try{window.dispatchEvent(new Event("resize"))}catch{}').catch(() => {}); } catch {}
        }, 120);
        t._winPrecommitT?.unref?.();
      }
      if (ctx.extPopupMeta && !ctx.extPopupMeta.pinned && String(ctx.extPopupMeta.winId) === String(id)) {
        ctx.followExtPopupBounds?.(id, nb);
      }
    }
    let reloaded = false;
    if (pref.browseMode === 'auto' && opts.allowReload !== false) {
      clearTimeout(t.autoModeTimer);
      reloaded = !!ctx.syncAutoBrowseMode(t, nb.width, true);
      if (reloaded) {
        try { t.view.webContents.setBackgroundThrottling(false); } catch {}
      }
    }
    if (pref.autoFit && !reloaded && (shouldPrewarm || t.visible)) {
      clearTimeout(t.fitTimer);
      t.fitTimer = setTimeout(() => ctx.applyAutoFit(t), shouldPrewarm ? 20 : (opts.immediate ? 60 : 140));
    }
    t.preAdaptedW = nb.width;
    t.preAdaptedAt = Date.now();
  });
  ipcMain.on('win:bounds', (e, id, b) => {
    if (ctx.htmlFsId && !ctx.wins.has(ctx.htmlFsId)) ctx.htmlFsId = null;
    if (ctx.htmlFsId) return; // 视频全屏播放期间由主进程独占全屏 bounds，不被渲染层覆盖
    let t = ctx.wins.get(id);
    if (!t || t._closed || t._closing) return;
    if (t.sleeping && b && !ctx.viewsHidden) {
      t = ctx.wakeWin?.(id) || t;
    }
    if (!t || !t.view || !t.view.webContents || t.view.webContents.isDestroyed()) return;
    if (t.hiddenGateway || isLocalCmdUrl(t.url) || isLocalCmdLoopbackUrl(t.url)) {
      if (t.visible) {
        try { t.view.setVisible(false); } catch {}
        t.visible = false;
      }
      return;
    }
    if (t.aiManaged && t.aiInHost) {
      ctx.destroyAiHudPill?.(id, { clearState: true });
      if (ctx.linkPreviewOwnerId === id) ctx.hideLinkPreview?.(true, id);
      return;
    }
    if (t.aiManaged && t.aiLocation === 'drawer') {
      ctx.destroyAiHudPill?.(id, { clearState: true });
      if (ctx.mcpManager?.windowSurface?.getWakeCount(id) > 0) return;
      if (ctx.linkPreviewOwnerId === id) ctx.hideLinkPreview?.(true, id);
      if (t.visible || t._offscreenPrewarm) {
        t._offscreenPrewarm = false;
        try { t.view.setVisible(false); } catch {}
        t.visible = false;
      }
      return;
    }
    if (!b || ctx.viewsHidden) {
      t._pendingVeilRevealGen = (t._pendingVeilRevealGen || 0) + 1;
      if (t.aiManaged) ctx.destroyAiHudPill?.(id, { keepState: true });
      if (ctx.linkPreviewOwnerId === id) ctx.hideLinkPreview?.(true, id);
      if (ctx.viewsHidden && ctx.extPopupMeta && !ctx.extPopupMeta.pinned && String(ctx.extPopupMeta.winId) === String(id)) {
        ctx.closeUnpinnedExtPopup?.();
      }
      if (t.visible || t._offscreenPrewarm) {
        const now = Date.now();
        t.lastActiveAt = now;
        t._hiddenAt = now;
        t._lastMouseDownAt = 0;
        t._offscreenPrewarm = false;
        t.view.setVisible(false);
        t.visible = false;
        // Keep recently hidden views warm briefly for Alt+Tab/Cmd+Tab switching, then throttle to save CPU/GPU.
        ctx.scheduleBgThrottle?.(t, 3000);
      }
      return;
    }
    ctx.cancelHiddenTabSleep?.(id);
    const nb = { x: Math.round(b.x), y: Math.round(b.y), width: Math.max(0, Math.round(b.width)), height: Math.max(0, Math.round(b.height)) };
    const nextRadius = b.fullscreen ? 0 : (t.aiPip ? 11 : 12);
    if (t._borderRadius !== nextRadius) {
      try { t.view.setBorderRadius?.(nextRadius); } catch {}
      t._borderRadius = nextRadius;
    }
    const ob = t.bounds;
    const widthChanged = !ob || ob.width !== nb.width;
    const recentlyPreAdapted = !!(t.preAdaptedAt && (Date.now() - t.preAdaptedAt < 1200) && Math.abs((t.preAdaptedW || 0) - nb.width) <= 4);
    if (widthChanged) {
      ctx.applyInstantFit(t, nb.width);
    }
    const wasHidden = !t.visible;
    const wasPrewarmed = !!t._offscreenPrewarm;
    if (wasPrewarmed) t._offscreenPrewarm = false;
    const sizeChangedFromVis = Boolean(t._lastVisW && (Math.abs(t._lastVisW - nb.width) >= 8 || Math.abs((t._lastVisH || 0) - nb.height) >= 8));
    const useSettleVeil = Boolean(process.platform === 'win32' && wasHidden && !t.aiManaged && (t._needSettleVeil || sizeChangedFromVis) && nb.width >= 120 && nb.height >= 80);
    if (useSettleVeil) {
      if (t._winPrecommitT) { clearTimeout(t._winPrecommitT); t._winPrecommitT = null; }
      t._needSettleVeil = false;
      t._pendingVeilRevealGen = (t._pendingVeilRevealGen || 0) + 1;
      const revealGen = t._pendingVeilRevealGen;
      t._lastVisW = nb.width;
      t._lastVisH = nb.height;
      ctx.showResizeVeilView?.(id, nb, t._veilThumb || '', nextRadius, 750, () => {
        if (t._closed || t._closing || !t.view || t.view.webContents.isDestroyed() || t._pendingVeilRevealGen !== revealGen || ctx.viewsHidden) return;
        ctx.applyInstantFit(t, nb.width);
        t.view.setBounds(nb);
        t.bounds = nb;
        if (!ctx.htmlFsId && ctx.win && !ctx.win.isDestroyed() && !ctx.win.isFullScreen() && nb.width >= 100 && nb.height >= 80) {
          t._lastWindowedBounds = { ...nb };
        }
        if (ctx.extPopupMeta && !ctx.extPopupMeta.pinned && String(ctx.extPopupMeta.winId) === String(id)) {
          ctx.followExtPopupBounds?.(id, nb);
        }
        ctx.cancelBgThrottle?.(t);
        t.lastActiveAt = Date.now();
        t.view.setVisible(true);
        t.visible = true;
        ctx.raiseSystemOverlays?.();
        try { t.view.webContents.setBackgroundThrottling(false); } catch {}
        clearTimeout(t.fitTimer);
        t.fitTimer = setTimeout(() => { t.fitTimer = null; ctx.applyAutoFit(t); }, 30);
      });
      return;
    }
    if (wasHidden || wasPrewarmed || !ob || ob.x !== nb.x || ob.y !== nb.y || ob.width !== nb.width || ob.height !== nb.height) {
      t.view.setBounds(nb);
      t.bounds = nb;
      if (!ctx.htmlFsId && ctx.win && !ctx.win.isDestroyed() && !ctx.win.isFullScreen() && nb.width >= 100 && nb.height >= 80) {
        t._lastWindowedBounds = { ...nb };
      }
      if (ctx.extPopupMeta && !ctx.extPopupMeta.pinned && String(ctx.extPopupMeta.winId) === String(id)) {
        ctx.followExtPopupBounds?.(id, nb);
      }
    }
    if (wasHidden) {
      ctx.cancelBgThrottle?.(t);
      t.lastActiveAt = Date.now();
      if (!wasPrewarmed) t.view.setVisible(true);
      t.visible = true;
      try { t.view.webContents.setBackgroundThrottling(false); } catch {}
    }
    t._lastVisW = nb.width;
    t._lastVisH = nb.height;
    if (t.aiManaged) {
      const wc = t.view.webContents;
      const pipModeChanged = typeof b.aiPip === 'boolean' && t.aiPip !== b.aiPip;
      if (pipModeChanged) t.aiPip = b.aiPip;
      if (t.aiPip) {
        ctx.destroyAiHudPill?.(id, { clearState: true });
        const pipZ = ctx.calcAiPipZoom(t, nb.width);
        t.zoom = pipZ;
        t.effectiveZoom = pipZ;
        try {
          if (Math.abs((wc.getZoomFactor() || 1) - pipZ) >= 0.01) wc.setZoomFactor(pipZ);
        } catch {}
        if (wasHidden || widthChanged || pipModeChanged) {
          clearTimeout(t._aiPipZoomTimer);
          t._aiPipZoomTimer = setTimeout(() => {
            if (!t._closed && t.aiPip && t.aiLocation !== 'drawer' && t.view && !t.view.webContents.isDestroyed()) {
              const z2 = ctx.calcAiPipZoom(t, t.bounds?.width || nb.width);
              t.zoom = z2;
              t.effectiveZoom = z2;
              try {
                if (Math.abs((t.view.webContents.getZoomFactor() || 1) - z2) >= 0.01) {
                  t.view.webContents.setZoomFactor(z2);
                }
              } catch {}
            }
          }, 120);
          clearTimeout(t.fitTimer);
          t.fitTimer = setTimeout(() => ctx.applyAutoFit(t), wasHidden ? 140 : 220);
        }
      } else if (wasHidden || widthChanged || pipModeChanged) {
        const baseZ = Math.min(2.5, Math.max(0.5, Number(t.aiNormalZoom) || 1));
        try {
          if ((wc.getZoomFactor() || 1) < 0.5) {
            const z = (t.effectiveZoom && t.effectiveZoom >= 0.58) ? t.effectiveZoom : baseZ;
            t.zoom = baseZ;
            t.effectiveZoom = z;
            wc.setZoomFactor(z);
          }
        } catch {}
        if (wasHidden || pipModeChanged) {
          wc.executeJavaScript('try{window.dispatchEvent(new Event("resize"))}catch{}').catch(() => {});
          syncMuseHudOnLoad(ctx, t);
        }
        clearTimeout(t.fitTimer);
        t.fitTimer = setTimeout(() => ctx.applyAutoFit(t), wasHidden ? 120 : 280);
        if (wasHidden) {
          clearTimeout(t.fitTimer2);
          t.fitTimer2 = setTimeout(() => ctx.applyAutoFit(t), 480);
        }
      }
      if (!t.aiPip) {
        if (!ctx.hasAiHudPillState?.(id)) syncMuseHudOnLoad(ctx, t);
        ctx.repositionAiHudPill?.(id);
      }
      return;
    }
    const suppressFsReload = !!(t._htmlFsExitNoReloadUntil && Date.now() < t._htmlFsExitNoReloadUntil);
    if (!t.aiManaged && !suppressFsReload && widthChanged && !recentlyPreAdapted && nb.width > 0 && ctx.getSitePref(t.siteKey).browseMode === 'auto') {
      clearTimeout(t.autoModeTimer);
      if (ctx.resolveAutoBrowseMode(t, nb.width) !== t.autoMode) {
        ctx.syncAutoBrowseMode(t, nb.width, true);
      } else {
        t.autoModeTimer = setTimeout(() => ctx.syncAutoBrowseMode(t, nb.width, true), 220);
      }
    }
    if (!t.aiManaged && widthChanged && !recentlyPreAdapted && ctx.getSitePref(t.siteKey).autoFit) {
      clearTimeout(t.fitTimer);
      t.fitTimer = setTimeout(() => ctx.applyAutoFit(t), 380);
    }
  });
  ipcMain.on('views:hidden', (e, hidden) => {
    ctx.viewsHidden = !!hidden;
    if (ctx.viewsHidden) {
      ctx.destroyAllAiHudPills?.({ keepState: true });
      ctx.hideLinkPreview?.(true);
      ctx.closeUnpinnedExtPopup?.();
      const now = Date.now();
      for (const t of ctx.wins.values()) {
        if (t.visible) {
          t.lastActiveAt = now;
          t.view.setVisible(false);
          t.visible = false;
          ctx.scheduleBgThrottle?.(t, 3000);
        }
      }
    } else ctx.sendMain('relayout');
  });
  ipcMain.on('win:navigate', (e, id, text) => {
    let t = ctx.wins.get(id);
    if (!t || t._closed) return;
    const rawUrl = ctx.normalizeInput(text);
    const u = (!t.aiManaged && ctx.maybeUpgradeHttpsFirst?.(rawUrl)) || rawUrl;
    if (t.sleeping) {
      t = ctx.wakeWin?.(id, u) || t;
      if (!t || !t.view?.webContents || t.view.webContents.isDestroyed()) return;
      t._allowCrossNavUntil = Date.now() + 2500;
      return;
    }
    if (!t.view?.webContents || t.view.webContents.isDestroyed()) return;
    t._allowCrossNavUntil = Date.now() + 2500;
    const k = ctx.siteKeyOf(u);
    if (k) t.siteKey = k;
    if (ctx.store?.settings?.perfPreconnect !== false) ctx.preconnectForUrl(t.view.webContents.session, u);
    t.view.webContents.loadURL(u).catch(() => {});
  });
  ipcMain.on('win:back', (e, id) => {
    const t = ctx.wins.get(id); if (!t || !t.view?.webContents || t.view.webContents.isDestroyed()) return;
    t._allowCrossNavUntil = Date.now() + 2500;
    t.view.webContents.navigationHistory.goBack();
  });
  ipcMain.on('win:fwd', (e, id) => {
    const t = ctx.wins.get(id); if (!t || !t.view?.webContents || t.view.webContents.isDestroyed()) return;
    t._allowCrossNavUntil = Date.now() + 2500;
    t.view.webContents.navigationHistory.goForward();
  });
  ipcMain.on('nav:swipe-gesture', (e, payload) => {
    if (process.platform !== 'darwin') return;
    if (ctx.store?.settings?.macSwipeNav === false) return;
    const dir = payload?.dir;
    if (dir !== 'back' && dir !== 'forward') return;
    const t = ctx.winsByWcId?.get(e.sender?.id) || ctx.wins.get(ctx.focusedId);
    const wc = t?.view?.webContents;
    if (!t || !wc || wc.isDestroyed()) return;
    const now = Date.now();
    if (t._lastSwipeNavAt && now - t._lastSwipeNavAt < 650) return;
    t._lastSwipeNavAt = now;
    if (dir === 'back' && wc.navigationHistory.canGoBack()) {
      t._allowCrossNavUntil = now + 2500;
      wc.navigationHistory.goBack();
    } else if (dir === 'forward' && wc.navigationHistory.canGoForward()) {
      t._allowCrossNavUntil = now + 2500;
      wc.navigationHistory.goForward();
    }
  });
  ipcMain.on('nav:drag-switch', (e, payload) => {
    if (process.platform !== 'darwin') return;
    if (!ctx.win || ctx.win.isDestroyed()) return;
    const mode = ctx.store?.settings?.macThreeFingerSwipe || 'switch-window';
    if (mode === 'off') return;
    const phase = payload?.phase;
    const step = Number(payload?.step) || 0;
    if (phase === 'start' || phase === 'commit' || phase === 'cancel') {
      try { logger.info('gesture', 'drag-switch', { phase, step, mode }); } catch {}
    }
    if (mode === 'history') {
      if (phase === 'start') {
        const dir = payload?.dir;
        if (dir === 'prev' || dir === 'next') {
          ctx._handleThreeFingerSwipe?.(dir === 'prev' ? 'left' : 'right', 'drag');
        }
      }
      return;
    }
    if (phase === 'start' || phase === 'move' || phase === 'commit' || phase === 'cancel') {
      ctx.win.webContents.send('menu-action', `switch-drag:${phase}:${step}`);
    }
  });
  ipcMain.on('win:reload', (e, id) => { ctx.reloadWinContents(id, false); });
  ipcMain.on('win:stop', (e, id) => { const wc = ctx.wins.get(id)?.view?.webContents; if (wc && !wc.isDestroyed()) wc.stop(); });
  ipcMain.on('win:mute', (e, id, muted) => {
    const t = ctx.wins.get(id); if (!t || !t.view?.webContents || t.view.webContents.isDestroyed()) return;
    t.muted = muted !== undefined ? !!muted : !t.muted;
    t.view.webContents.setAudioMuted(t.muted);
    ctx.sendState();
  });
  ipcMain.on('win:zoom', (e, id, d, abs) => ctx.setZoom(id, d, d === 0 && abs === undefined, abs));
  ipcMain.handle('site:pref:set', (e, id, patch) => {
    const t = ctx.wins.get(id);
    const key = (t && t.siteKey) || ctx.siteKeyOf(t?.url);
    if (!key) return null;
    const isAi = !!(t && t.aiManaged);
    if (isAi) {
      const p = patch && typeof patch === 'object' ? patch : {};
      const base = t.aiSitePref || ctx.getAiDefaultSitePref();
      const next = {
        ...base,
        ...p,
        incognito: false,
        rememberLastUrl: false,
        extensions: { ...(base.extensions || {}), ...(p.extensions || {}) },
      };
      t.aiSitePref = next;
      if (t.view?.webContents && !t.view.webContents.isDestroyed()) {
        const wc = t.view.webContents;
        if (p.muted !== undefined) { t.muted = !!next.muted; wc.setAudioMuted(t.muted); }
        if (!t.aiPip) {
          if (p.zoom !== undefined) {
            const nz = Math.min(2.5, Math.max(0.5, Number(p.zoom) || 1));
            t.aiNormalZoom = nz; t.zoom = nz; t.effectiveZoom = nz;
            wc.setZoomFactor(nz);
          }
          if (p.autoFit !== undefined) { t.aiAutoFit = !!p.autoFit; ctx.applyAutoFit(t); }
        }
        if (p.extensions) ctx.applySiteExtensions(t);
        if (p.browseMode !== undefined) {
          if (next.browseMode === 'reader') {
            ctx.applyReaderMode(t, true);
          } else {
            ctx.applyReaderMode(t, false);
            const isMob = next.browseMode === 'mobile';
            t.autoMode = isMob ? 'mobile' : 'desktop';
            const wantUA = isMob ? ctx.MOBILE_UA : ctx.DESKTOP_UA;
            if (wantUA && wc.getUserAgent() !== wantUA) {
              t.naturalContentW = 0;
              wc.setUserAgent(wantUA);
              wc.reload();
            }
          }
        }
        ctx.sendState();
      }
      return ctx.getWinSitePref(t);
    }
    const next = ctx.patchSitePref(key, patch);
    if (t && t.view?.webContents && !t.view.webContents.isDestroyed()) {
      if (patch.muted !== undefined) { t.muted = !!next.muted; t.view.webContents.setAudioMuted(t.muted); }
      {
        if (patch.zoom !== undefined) { t.zoom = next.zoom; t.effectiveZoom = next.zoom; t.view.webContents.setZoomFactor(t.zoom); }
        if (patch.autoFit !== undefined) { t.autoFit = !!next.autoFit; ctx.applyAutoFit(t); }
      }
      if (patch.extensions) ctx.applySiteExtensions(t);
      if (patch.proxyMode !== undefined) {
        ctx.applyProxyRules().then(() => {
          if (t.view && !t.view.webContents.isDestroyed()) t.view.webContents.reload();
        });
      }
      if (patch.incognito !== undefined) {
        const wantIncog = !!next.incognito;
        if (wantIncog !== !!t.incognito) {
          const curUrl = t.url || 'about:blank';
          const oldBounds = t.bounds, wasVisible = t.visible, oldView = t.view, oldKey = t.siteKey;
          if (oldView?.webContents) ctx.winsByWcId.delete(oldView.webContents.id);
          try { ctx.win.contentView.removeChildView(oldView); oldView.webContents.destroy(); } catch {}
          ctx.createWin(curUrl, oldKey, id);
          const nt = ctx.wins.get(id);
          if (nt && oldBounds) {
            nt.bounds = oldBounds;
            nt.view.setBounds(oldBounds);
            nt.visible = wasVisible;
            if (wasVisible && !ctx.viewsHidden) nt.view.setVisible(true);
          }
          if (ctx.popOpenState && ctx.popView && ctx.win && !ctx.win.isDestroyed()) {
            try { ctx.win.contentView.addChildView(ctx.popView); ctx.popView.setVisible(true); } catch {}
          }
          ctx.sendState();
          return next;
        }
      }
      if (patch.browseMode !== undefined) {
        const wc = t.view.webContents;
        if (next.browseMode === 'reader') {
          ctx.applyReaderMode(t, true);
        } else if (next.browseMode === 'auto') {
          ctx.syncAutoBrowseMode(t, t.bounds?.width || 1160, true);
        } else {
          ctx.applyReaderMode(t, false);
          const wantUA = next.browseMode === 'mobile' ? ctx.MOBILE_UA : ctx.DESKTOP_UA;
          if (wantUA && wc.getUserAgent() !== wantUA) {
            t.naturalContentW = 0;
            const baseZoom = Math.min(2.5, Math.max(0.5, Number(next.zoom) || 1));
            t.effectiveZoom = baseZoom;
            try { wc.setZoomFactor(baseZoom); } catch {}
            wc.setUserAgent(wantUA);
            wc.reload();
          }
        }
      }
      ctx.sendState();
    }
    return next;
  });
  ipcMain.handle('win:action', async (e, id, act) => {
    const t = ctx.wins.get(id);
    if (!t || t.view.webContents.isDestroyed()) return { ok: false };
    const wc = t.view.webContents;
    const safeName = (t.title || 'page').replace(/[\\/:*?"<>|]/g, '_').slice(0, 60);
    if (act === 'print') {
      wc.print({ silent: false, printBackground: true });
      return { ok: true };
    }
    if (act === 'pdf') {
      const r = await dialog.showSaveDialog(ctx.win, { title: '另存为 PDF', defaultPath: safeName + '.pdf', filters: [{ name: 'PDF', extensions: ['pdf'] }] });
      if (r.canceled || !r.filePath) return { ok: false };
      try {
        const pdf = await wc.printToPDF({ printBackground: true, pageSize: 'A4' });
        fs.writeFileSync(r.filePath, pdf);
        shell.showItemInFolder(r.filePath);
        return { ok: true, msg: 'PDF 已保存' };
      } catch (err) { return { ok: false, error: err.message }; }
    }
    if (act === 'html') {
      const r = await dialog.showSaveDialog(ctx.win, { title: '保存 HTML 网页', defaultPath: safeName + '.html', filters: [{ name: 'HTML', extensions: ['html'] }] });
      if (r.canceled || !r.filePath) return { ok: false };
      try {
        await wc.savePage(r.filePath, 'HTMLComplete');
        shell.showItemInFolder(r.filePath);
        return { ok: true, msg: '网页已保存' };
      } catch (err) { return { ok: false, error: err.message }; }
    }
    if (act === 'share') {
      try {
        if (process.platform === 'darwin' && ShareMenu) {
          new ShareMenu({ urls: [t.url], texts: [t.title || t.url] }).popup({ window: ctx.win });
          return { ok: true };
        }
      } catch {}
      clipboard.writeText(t.url || '');
      ctx.showCopyToast?.('link');
      return { ok: true, msg: '链接已复制' };
    }
    if (act === 'cast') {
      const hit = await wc.executeJavaScript(`(() => {
        const v = document.querySelector('video');
        if (v && v.webkitShowPlaybackTargetPicker) { v.webkitShowPlaybackTargetPicker(); return 'airplay'; }
        if (v && document.pictureInPictureEnabled) { v.requestPictureInPicture().catch(()=>{}); return 'pip'; }
        return 'none';
      })()`).catch(() => 'none');
      const isWin = process.platform === 'win32';
      return { ok: true, msg: hit === 'airplay' ? '已打开隔空播放选择' : hit === 'pip' ? (isWin ? '已开启画中画（可按 Win+K 进行无线投屏）' : '已开启画中画（可在 macOS 控制中心投屏）') : (isWin ? '请按 Win+K 打开 Windows 无线投屏菜单' : '请在 macOS 顶部控制中心选择「屏幕镜像」投屏') };
    }
    return { ok: false };
  });
  ipcMain.handle('site:pref:reset', (e, id) => {
    const t = ctx.wins.get(id);
    const key = (t && t.siteKey) || ctx.siteKeyOf(t?.url);
    const isAi = !!(t && t.aiManaged);
    if (!isAi && key && ctx.store.sitePrefs) { delete ctx.store.sitePrefs[key]; ctx.saveStore(); }
    if (t) {
      if (isAi) {
        t.aiSitePref = null;
        t.autoMode = 'desktop';
        ctx.applyReaderMode(t, false);
        if (ctx.DESKTOP_UA && t.view?.webContents && !t.view.webContents.isDestroyed() && t.view.webContents.getUserAgent() !== ctx.DESKTOP_UA) {
          t.naturalContentW = 0;
          t.view.webContents.setUserAgent(ctx.DESKTOP_UA);
          t.view.webContents.reload();
        }
      }
      t.muted = false;
      t.view.webContents.setAudioMuted(false);
      if (isAi && t.aiPip) {
        t.pipContentW = 0;
        const pipZ = ctx.calcAiPipZoom(t, t.bounds?.width);
        t.zoom = pipZ; t.effectiveZoom = pipZ;
        t.view.webContents.setZoomFactor(pipZ);
      } else {
        if (isAi) { t.aiNormalZoom = 1; t.aiAutoFit = true; }
        else { t.autoFit = true; }
        t.zoom = 1; t.effectiveZoom = 1;
        t.view.webContents.setZoomFactor(1);
      }
      ctx.applySiteExtensions(t);
      ctx.applyAutoFit(t);
      ctx.sendState();
    }
    return isAi ? ctx.getWinSitePref(t) : ctx.getSitePref(key);
  });
  ipcMain.on('win:devtools', (e, id) => {
    const wc = ctx.wins.get(id)?.view?.webContents;
    if (!wc || wc.isDestroyed()) return;
    if (typeof ctx.openDevToolsForWebContents === 'function') {
      ctx.openDevToolsForWebContents(wc, { toggle: true });
    } else {
      wc.isDevToolsOpened() ? wc.closeDevTools() : wc.openDevTools({ mode: 'detach' });
    }
  });

  ipcMain.on('copy-text', (e, t) => {
    clipboard.writeText(String(t || ''));
    // Show generic "Copied" toast unless the caller immediately emits a more specific toast:show within 45ms.
    ctx.showCopyToast?.('default', { deferMs: 45 });
  });
  ipcMain.on('web:user-copied', (e) => {
    const t = ctx.winsByWcId?.get(e.sender.id);
    if (t?.aiManaged && !t.humanTakeover) return;
    ctx.showCopyToast?.('default');
  });
  ipcMain.on('web:top-hover', (e, payload) => {
    if (process.platform !== 'win32') return;
    const t = ctx.winsByWcId?.get(e.sender.id);
    if (t && t.id != null) ctx.handleWinTopHover?.(t.id, payload);
  });
  ipcMain.on('web:viewport-settled', (e, payload) => {
    if (process.platform !== 'win32' || !payload) return;
    const t = ctx.winsByWcId?.get(e.sender.id);
    if (t && t.id != null) ctx.notifyResizeVeilViewport?.(t.id, Number(payload.iw) || 0, Number(payload.ih) || 0);
  });

  ipcMain.on('switcher:show', (e, payload) => {
    if (!ctx.win || ctx.win.isDestroyed() || !payload) return;
    if (!payload.idxOnly) ctx.hideLinkPreview?.(true);
    if (payload.idxOnly) {
      if (ctx.switcherView && ctx.switcherReady) {
        ctx.switcherView.webContents.executeJavaScript(`window.__setSwIdx && window.__setSwIdx(${payload.idx | 0})`).catch(() => {});
      }
      return;
    }
    if (!Array.isArray(payload.items) || !payload.items.length) return;
    const sv = ctx.ensureSwitcherView();
    const cb = ctx.win.getContentBounds();
    const count = payload.items.length;
    const w = Math.min(cb.width - 48, Math.max(220, count * 102 + 28));
    const h = 124;
    const x = Math.round((cb.width - w) / 2);
    const y = Math.round((cb.height - h) / 2);
    const bKey = `${x},${y},${w},${h}`;
    if (bKey !== ctx.lastSwBoundsKey) {
      ctx.lastSwBoundsKey = bKey;
      sv.setBounds({ x, y, width: w, height: h });
    }
    const sameSig = ctx.switcherReady && payload.sig === ctx.lastSwSig;
    if (!sameSig) {
      ctx.lastSwSig = payload.sig;
      const items = payload.items.map(it => ({ ...it, icon: ctx.fileUrlToDataUrl(it.icon) }));
      const fixedPayload = { ...payload, items };
      const run = () => sv.webContents.executeJavaScript(`window.__renderSw && window.__renderSw(${JSON.stringify(fixedPayload)})`).catch(() => {});
      if (ctx.switcherReady) run();
      else sv.webContents.once('did-finish-load', run);
    } else {
      sv.webContents.executeJavaScript(`window.__setSwIdx && window.__setSwIdx(${payload.idx | 0})`).catch(() => {});
    }
    const _cvChildren = ctx.win.contentView.children || [];
    if (_cvChildren[_cvChildren.length - 1] !== sv) {
      ctx.win.contentView.addChildView(sv);
    }
    if (!ctx.switcherVisible) {
      sv.setVisible(true);
      ctx.switcherVisible = true;
    }
    ctx.switcherArmed = true;
  });
  ipcMain.on('switcher:hide', () => {
    ctx.stopSwitcherModWatch?.();
    ctx.switcherArmed = false;
    ctx.switcherVisible = false;
    if (ctx.switcherView) {
      let hadFocus = false;
      try { hadFocus = ctx.switcherView.webContents.isFocused(); } catch {}
      ctx.switcherView.setVisible(false);
      if (hadFocus && ctx.win && !ctx.win.isDestroyed()) {
        try { ctx.win.webContents.focus(); } catch {}
      }
    }
  });

  ipcMain.on('dock-tip:show', (e, payload) => ctx.showDockTipHud?.(payload));
  ipcMain.on('dock-tip:hide', () => ctx.hideDockTipHud?.());
  ipcMain.on('toast:show', (e, payload) => {
    ctx.cancelPendingCopyToast?.();
    ctx.showToastHud?.(payload);
  });
  ipcMain.handle('theme:sweep', (e, payload) => ctx.playThemeSweep?.(payload) || { ok: false });
  ipcMain.on('theme:sweep-stop', () => ctx.stopThemeSweep?.());
  ipcMain.on('edge:target', (e, t) => {
    const same = ctx.edgeTarget && t && ctx.edgeTarget.id === t.id;
    const prevRevealed = same ? !!ctx.edgeTarget._revealed : false;
    const prevHoverAt = same ? (ctx.edgeTarget._topHoverAt || 0) : 0;
    const prevLeaveAt = same ? (ctx.edgeTarget._topLeaveAt || 0) : 0;
    ctx.edgeTarget = t ? { ...t, _revealed: t.revealed !== undefined ? !!t.revealed : prevRevealed, _topHoverAt: prevHoverAt, _topLeaveAt: prevLeaveAt } : null;
    if (ctx.edgeTarget) ctx.startEdgeGuideLoop?.();
  });
  ipcMain.on('win:fs-active', (_e, active) => {
    ctx.setWinFullscreenActive?.(!!active);
  });
  ipcMain.on('ctx-menu:open', (_e, payload) => {
    ctx.openCtxMenuView?.(payload);
  });
  ipcMain.on('ctx-menu:close', () => {
    ctx.closeCtxMenuView?.(true);
  });
  ipcMain.on('ai-drawer:sync', (_e, payload) => {
    ctx.syncAiDrawerView?.(payload);
  });

  let lastWinOrderIds = [];
  ipcMain.on('win:order', (e, ids) => {
    if (ctx.htmlFsId && !ctx.wins.has(ctx.htmlFsId)) ctx.htmlFsId = null;
    if (ctx.htmlFsId) return;
    const rawList = Array.isArray(ids) ? ids : [];
    const normalIds = [];
    const pipIds = [];
    for (const id of rawList) {
      const t = ctx.wins.get(id);
      if (t && t.aiManaged && t.aiPip) pipIds.push(id);
      else normalIds.push(id);
    }
    const list = [...pipIds, ...normalIds];
    const key = list.join(',');
    if (key === ctx.lastWinOrderKey) return;
    if (!ctx.win || ctx.win.isDestroyed()) return;
    const raiseOverlays = () => {
      if (ctx.raiseSystemOverlays) { ctx.raiseSystemOverlays(); return; }
      if (ctx.edgeView) ctx.win.contentView.addChildView(ctx.edgeView);
      if (ctx.findView) ctx.win.contentView.addChildView(ctx.findView);
      if (ctx.popView) ctx.win.contentView.addChildView(ctx.popView);
      if (ctx.pwdPromptView) ctx.win.contentView.addChildView(ctx.pwdPromptView);
      if (ctx.switcherView) ctx.win.contentView.addChildView(ctx.switcherView);
      if (ctx.hudView) ctx.win.contentView.addChildView(ctx.hudView);
      if (ctx.themeSweepView) ctx.win.contentView.addChildView(ctx.themeSweepView);
    };
    const topId = list[list.length - 1];
    const isSingleRaise =
      !!ctx.lastWinOrderKey &&
      pipIds.length === 0 &&
      list.length > 0 &&
      list.length === lastWinOrderIds.length &&
      topId !== lastWinOrderIds[lastWinOrderIds.length - 1] &&
      lastWinOrderIds.filter(x => x !== topId).every((x, i) => x === list[i]);
    ctx.lastWinOrderKey = key;
    lastWinOrderIds = list.slice();
    const runReorder = () => {
      if (isSingleRaise) {
        const t = ctx.wins.get(topId);
        if (t && t.view && !t._closed && !t._closing && !t.hiddenGateway && !t.aiInHost) ctx.win.contentView.addChildView(t.view);
        raiseOverlays();
        return;
      }
      for (const id of list) {
        const t = ctx.wins.get(id);
        if (t && t.view && !t._closed && !t._closing && !t.hiddenGateway && !t.aiInHost) ctx.win.contentView.addChildView(t.view);
      }
      raiseOverlays();
    };
    if (ctx.preserveFocusAcrossOverlayOp) ctx.preserveFocusAcrossOverlayOp(runReorder);
    else runReorder();
  });
  ipcMain.on('find:open', (e, id, bounds) => {
    if (!id) return;
    ctx.cancelOverlayRecycle?.('findView');
    if (!ctx.findView) ctx.initFindView?.();
    if (!ctx.findView) return;
    ctx.findTargetId = id;
    const dark = nativeTheme.shouldUseDarkColors;
    const b = bounds || { x: 200, y: 60, width: 300, height: 38 };
    ctx.findView.setBounds({ x: Math.round(b.x), y: Math.round(b.y), width: Math.round(b.width), height: Math.round(b.height) });
    ctx.win.contentView.addChildView(ctx.findView);
    ctx.findView.webContents.once('did-finish-load', () => {
      if (ctx.findTargetId === id) { ctx.findView.setVisible(true); ctx.findView.webContents.focus(); }
    });
    ctx.findView.webContents.loadURL(ctx.findHTML(dark)).catch(() => {});
  });
  ipcMain.on('find:close', () => ctx.closeFindView());
  // sanitizePopHtml imported from ./main/utils
  ipcMain.on('pop:open', async (e, payload) => {
    if (!payload) return;
    ctx.cancelOverlayRecycle?.('popView');
    if (!ctx.popView) ctx.initPopView?.();
    if (!ctx.popView) return;
    ctx.hideLinkPreview?.(true);
    const dark = nativeTheme.shouldUseDarkColors;
    const b = payload.bounds || { x: 100, y: 80, width: 316, height: 240 };
    const html = sanitizePopHtml(payload.html);
    const wasOpen = !!ctx.popOpenState && ctx.popLoadedDark === dark;
    ctx.popOpenState = payload;
    if (wasOpen) {
      try { ctx.win.contentView.addChildView(ctx.popView); ctx.popView.setVisible(true); } catch {}
      await ctx.popView.webContents.executeJavaScript(`(() => { const c = document.getElementById('card'); if (c) c.innerHTML = ${JSON.stringify(html)}; })()`).catch(() => {});
      ctx.resizePopToContent(b);
      return;
    }
    ctx.popLoadedDark = dark;
    ctx.popView.setBounds({ x: Math.round(b.x), y: Math.round(b.y), width: Math.round(b.width), height: Math.round(b.height) });
    ctx.win.contentView.addChildView(ctx.popView);
    ctx.popView.webContents.once('did-finish-load', () => {
      if (ctx.popOpenState) { ctx.popView.setVisible(true); ctx.resizePopToContent(b); }
    });
    ctx.popView.webContents.loadURL(ctx.popHTML(html, dark)).catch(() => {});
  });
  ipcMain.on('pop:close', () => ctx.closePopView());
  let _captureActive = 0;
  const _captureMax = 2;
  ipcMain.handle('win:capture', async (e, id, fast) => {
    const t = ctx.wins.get(id); if (!t || !t.visible || t.view.webContents.isDestroyed()) return '';
    if (fast && _captureActive >= _captureMax) return '';
    _captureActive++;
    try {
      let img = t.aiManaged
        ? await withMuseHudHidden(t, () => t.view.webContents.capturePage())
        : await t.view.webContents.capturePage();
      if (img.isEmpty()) return '';
      if (fast) {
        const sz = img.getSize();
        if (sz.width > 960) img = img.resize({ width: 960, quality: 'good' });
        const buf = img.toJPEG(66);
        return 'data:image/jpeg;base64,' + buf.toString('base64');
      }
      const buf = img.toPNG();
      return 'data:image/png;base64,' + buf.toString('base64');
    } catch { return ''; }
    finally { _captureActive = Math.max(0, _captureActive - 1); }
  });
}

module.exports = {
  registerWindowsIpc,
  resolveAuthSwitchTarget,
  rebindAiWindowSession,
};

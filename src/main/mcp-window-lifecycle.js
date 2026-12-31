// Panvo — MCP AI window lifecycle, focus preservation, zoom, login check & console hook (extracted from mcp.js)

function createMcpWindowLifecycle({
  wins,
  appRef,
  Notification,
  AI_PARTITION,
  SAVED_WINDOW_TTL_MS,
  getMainWin,
  getStore,
  saveStore,
  getConfig,
  sendState,
  hasFocusedExtPopup,
  pendingTakeovers,
  pendingApprovals,
  consoleHooked,
  consoleLogs,
  loginAlertCooldown,
  activeNotifications,
  windowSurface,
  hudCtx,
  network,
  replay,
  touchAiWin,
  emitToRenderer,
  focusAiWindowFromOs,
  hideMuseHud,
  showMuseHud,
  showMuseTakeoverHud,
  syncAiPipWheelGuard,
  buildMutationObserverScript,
  publishPageEvent,
  hasDomSubscription,
  detachDebugger,
  resolveTakeover,
  onWindowClosed,
  logger,
}) {
  function logicalUrlOf(t, wc) {
    const raw = (wc && !wc.isDestroyed() && typeof wc.getURL === 'function' ? wc.getURL() : '') || '';
    if (raw && !raw.startsWith('data:text/html')) return raw;
    if (t?.failedUrl && !String(t.failedUrl).startsWith('data:text/html')) return t.failedUrl;
    if (t?.url && !String(t.url).startsWith('data:text/html')) return t.url;
    return raw.startsWith('data:text/html') ? 'about:blank' : (raw || 'about:blank');
  }

  function persistSavedAiWindows() {
    const cfg = getConfig();
    const now = Date.now();
    const existing = Array.isArray(cfg.savedAiWindows) ? cfg.savedAiWindows.slice() : [];
    const byKey = new Map();
    for (const item of existing) {
      if (!item || (!item.alias && (!item.url || item.url === 'about:blank'))) continue;
      if (String(item.url || '').startsWith('data:text/html')) continue;
      if (item.savedAt && (now - item.savedAt > SAVED_WINDOW_TTL_MS)) continue;
      const k = item.alias ? ('alias:' + String(item.alias).toLowerCase()) : ('url:' + (item.partition || AI_PARTITION) + '|' + item.url);
      byKey.set(k, item);
    }
    for (const [, t] of wins.entries()) {
      if (!t || !t.aiManaged || t._closed) continue;
      const wc = t.view && t.view.webContents && !t.view.webContents.isDestroyed() ? t.view.webContents : null;
      const liveUrl = logicalUrlOf(t, wc);
      const liveTitle = (wc && typeof wc.getTitle === 'function' && wc.getTitle()) || t.title || '';
      if (!t.aiAlias && (!liveUrl || liveUrl === 'about:blank')) continue;
      const rec = {
        alias: t.aiAlias || '',
        url: liveUrl,
        title: liveTitle,
        mode: t.aiPip ? 'pip' : 'normal',
        location: windowSurface.normalizeLocation(t.aiLocation, 'desktop'),
        desktopBounds: t.aiDesktopBounds || (t.aiLocation !== 'drawer' && t.bounds ? { ...t.bounds } : null),
        clientId: t.aiOwnerClientId || 'default',
        clientName: t.aiOwnerClientName || '主令牌',
        partition: t.aiPartition || AI_PARTITION,
        profileId: t.profileId || '',
        savedAt: Date.now(),
      };
      const k = rec.alias ? ('alias:' + rec.alias.toLowerCase()) : ('url:' + rec.partition + '|' + rec.url);
      byKey.set(k, rec);
    }
    cfg.savedAiWindows = Array.from(byKey.values())
      .sort((a, b) => (b.savedAt || 0) - (a.savedAt || 0))
      .slice(0, 20);
    saveStore();
  }

  function hasPendingTakeover(id) {
    for (const item of pendingTakeovers.values()) {
      if (item.winId === id) return true;
    }
    return false;
  }

  function isPrivacyLocked(id, t) {
    return !!(t && (t.humanTakeover || hasPendingTakeover(id)));
  }

  function resolveWinId(winIdOrAlias) {
    if (winIdOrAlias === undefined || winIdOrAlias === null || winIdOrAlias === '') return null;
    const asNum = Number(winIdOrAlias);
    if (Number.isFinite(asNum) && wins.has(asNum)) return asNum;
    const key = String(winIdOrAlias).trim().toLowerCase();
    for (const [id, t] of wins.entries()) {
      if (t && t.aiManaged && t.aiAlias && String(t.aiAlias).trim().toLowerCase() === key) {
        return id;
      }
    }
    return Number.isFinite(asNum) ? asNum : null;
  }

  function isWaitingForUser(id) {
    if (hasPendingTakeover(id)) return true;
    for (const item of pendingApprovals.values()) {
      if (item.winId === id) return true;
    }
    return false;
  }

  function getAiWin(winIdOrAlias, opts = {}) {
    let id = resolveWinId(winIdOrAlias);
    if (id === null && (winIdOrAlias === undefined || winIdOrAlias === null || winIdOrAlias === '')) {
      const liveAiIds = [];
      for (const [wid, tw] of wins.entries()) {
        if (tw && tw.aiManaged && tw.view?.webContents && !tw.view.webContents.isDestroyed()) {
          liveAiIds.push(wid);
        }
      }
      if (liveAiIds.length === 1) id = liveAiIds[0];
    }
    const t = id !== null ? wins.get(id) : null;
    if (!t) throw new Error(`Window "${winIdOrAlias}" not found.`);
    if (!t.aiManaged) throw new Error(`Window ${id} is a user window and cannot be accessed by AI (container isolation enforced).`);
    const wc = t.view?.webContents;
    if (!wc || wc.isDestroyed()) throw new Error(`Window ${id} WebContents is destroyed.`);
    if (opts.requireWrite && opts.client) {
      const ownerId = t.aiOwnerClientId;
      if (ownerId && ownerId !== opts.client.clientId) {
        const waiting = isWaitingForUser(id) || !!t.humanTakeover;
        throw new Error(`WINDOW_OWNED_BY_OTHER${waiting ? ' (waiting_for_user)' : ''}: Window #${id}${t.aiAlias ? ` (${t.aiAlias})` : ''} is locked by "${t.aiOwnerClientName || ownerId}"${waiting ? ' and is currently waiting_for_user' : ''}. Read-only access allowed until the owner or user releases it.`);
      }
    }
    if (!opts.allowDuringTakeover && isPrivacyLocked(id, t)) {
      throw new Error(`PRIVACY_LOCKED: Window #${id} is under human takeover. AI inspection, screenshot, eval, and input are blocked until the user returns control.`);
    }
    touchAiWin(t);
    return { id, t, wc };
  }

  function calcPipZoom(t, availW) {
    if (t && (t.aiLocation === 'drawer' || t.aiInHost)) {
      return Math.min(2.5, Math.max(0.5, Number(t.aiNormalZoom) || 1));
    }
    const w = Math.max(120, Number(availW || t?.bounds?.width || 240));
    const base = Math.max(0.24, Math.min(0.36, +(w / 760).toFixed(3)));
    if (t && t.pipContentW && t.pipContentW > 300 && t.pipContentW * base > w + 8) {
      return Math.max(0.18, Math.min(base, +((w - 2) / t.pipContentW).toFixed(3)));
    }
    return base;
  }
  function ensureDrawerInteractionReady(t, wc) {
    if (!t || !wc || wc.isDestroyed() || (t.aiLocation !== 'drawer' && !t.aiInHost)) return false;
    const expectedZoom = Math.min(2.5, Math.max(0.5, Number(t.aiNormalZoom) || 1));
    try { if (typeof wc.setBackgroundThrottling === 'function') wc.setBackgroundThrottling(false); } catch {}
    let curZoom = 1;
    try {
      curZoom = typeof wc.getZoomFactor === 'function' ? (Number(wc.getZoomFactor()) || 1) : 1;
    } catch { /* webContents destroyed */ }
    if (Math.abs(curZoom - expectedZoom) >= 0.05) {
      t.zoom = expectedZoom;
      t.effectiveZoom = expectedZoom;
      try {
        if (typeof wc.setZoomFactor === 'function') wc.setZoomFactor(expectedZoom);
      } catch { /* webContents destroyed */ }
      return true;
    }
    return false;
  }
  function isMainWinFocused(mw) {
    if (!mw || mw.isDestroyed()) return false;
    if (typeof mw.isFocused === 'function') return !!mw.isFocused();
    return true;
  }
  function findFocusedUserWebContents(excludeWc = null) {
    for (const [, tab] of wins.entries()) {
      const twc = tab?.view?.webContents;
      if (!twc || twc === excludeWc || twc.isDestroyed() || tab.aiManaged || tab._closed) continue;
      if (typeof twc.isFocused === 'function' && twc.isFocused()) return twc;
    }
    return null;
  }
  function captureUserFocusTarget(aiWc) {
    try {
      if (hasFocusedExtPopup?.()) return null;
      if (!aiWc || aiWc.isDestroyed()) return null;
      if (typeof aiWc.isFocused === 'function' && aiWc.isFocused()) return null;
      const mw = getMainWin?.();
      if (!isMainWinFocused(mw)) return null;
      const userTabWc = findFocusedUserWebContents(aiWc);
      if (userTabWc) return userTabWc;
      if (mw.webContents && !mw.webContents.isDestroyed() && mw.webContents.isFocused?.()) {
        return mw.webContents;
      }
      return null;
    } catch { return null; }
  }
  const focusPreserveDepth = new WeakMap();
  async function withAiFocusPreserved(aiWc, fn) {
    const depth = aiWc ? (focusPreserveDepth.get(aiWc) || 0) : 0;
    if (aiWc) focusPreserveDepth.set(aiWc, depth + 1);
    const prevFocusWc = depth === 0 ? captureUserFocusTarget(aiWc) : null;
    try {
      return await fn();
    } finally {
      if (aiWc) {
        const next = Math.max(0, (focusPreserveDepth.get(aiWc) || 1) - 1);
        if (next === 0) focusPreserveDepth.delete(aiWc);
        else focusPreserveDepth.set(aiWc, next);
      }
      if (depth === 0 && prevFocusWc) {
        try {
          const mw = getMainWin?.();
          if (isMainWinFocused(mw) && !prevFocusWc.isDestroyed() && !hasFocusedExtPopup?.()) {
            const aiStoleFocus = !!(aiWc && !aiWc.isDestroyed() && typeof aiWc.isFocused === 'function' && aiWc.isFocused());
            if (aiStoleFocus) prevFocusWc.focus();
          }
        } catch { /* window destroyed */ }
      }
    }
  }
  function releaseAiViewFocus(wc, force = false) {
    try {
      if (hasFocusedExtPopup?.()) return;
      const mw = getMainWin?.();
      // Never steal OS foreground focus if Panvo main window is not currently focused.
      if (!isMainWinFocused(mw)) return;
      // Never pull focus away from an active user webpage when the AI view doesn't even hold focus.
      if (findFocusedUserWebContents(wc)) return;
      const isFocused = !!(wc && !wc.isDestroyed() && typeof wc.isFocused === 'function' && wc.isFocused());
      if (!isFocused) {
        if (!force) return;
        // Even with force=true, do not refocus mw.webContents if the AI view is not focused.
        return;
      }
      if (mw.webContents && !mw.webContents.isDestroyed()) {
        mw.webContents.focus();
      }
    } catch { /* window destroyed */ }
  }
  function setAiWindowMode(winId, mode, fromRenderer = false, bounds = null, client = null, opts = null) {
    const { id, t, wc } = getAiWin(winId, { allowDuringTakeover: !!fromRenderer, requireWrite: !fromRenderer, client });
    const isPip = mode === 'pip';
    t.aiPip = isPip;
    try { t.view?.setBorderRadius?.(isPip ? 11 : 12); } catch {}
    t.naturalContentW = 0;
    t.pipContentW = 0;
    t._lastFitW = 0;
    clearTimeout(t._aiZoomFallbackTimer);
    clearTimeout(t._aiPipZoomTimer);
    const hasPendingTakeover = [...pendingTakeovers.values()].some(item => item && item.winId === id);
    if (!isPip && (opts?.takeover || t.humanTakeover || hasPendingTakeover)) detachDebugger(wc);
    if (fromRenderer) {
      if (isPip) {
        t.humanTakeover = false;
        hideMuseHud(hudCtx, t);
        syncAiPipWheelGuard(t);
        emitToRenderer({ type: 'ai-takeover-state', winId: id, active: false });
      }
      let returnedToDrawer = false;
      if (isPip) {
        for (const [tid, item] of pendingTakeovers.entries()) {
          if (item.winId === id) {
            const r = resolveTakeover(tid, '用户点击交还 AI 完成接管', 'completed');
            if (r?.returnedToDrawer) returnedToDrawer = true;
          }
        }
        if (!returnedToDrawer && t.aiReturnLocation === 'drawer') {
          t.aiReturnLocation = null;
          windowSurface.setLocation(id, 'drawer');
          returnedToDrawer = true;
        }
        if (returnedToDrawer) {
          t.aiReturnLocation = null;
          releaseAiViewFocus(wc, true);
          sendState();
          return { ok: true, winId: id, mode: 'pip', location: 'drawer', returnedToDrawer: true, privacyLocked: isPrivacyLocked(id, t) };
        }
      }
      const hostedInPip = isPip && windowSurface.syncHostPlacement(t);
      if (!isPip && t.aiInHost) {
        windowSurface.syncHostPlacement(t);
      }
      if (hostedInPip) {
        hideMuseHud(hudCtx, t);
        syncAiPipWheelGuard(t);
        releaseAiViewFocus(wc, true);
        sendState();
        return { ok: true, winId: id, mode: 'pip', privacyLocked: isPrivacyLocked(id, t) };
      }
      const targetZoom = isPip
        ? calcPipZoom(t, (bounds && bounds.width) || t.bounds?.width)
        : Math.min(2.5, Math.max(0.5, Number(t.aiNormalZoom) || 1));
      t.zoom = targetZoom;
      t.effectiveZoom = targetZoom;
      try { wc.setBackgroundThrottling(false); } catch { /* webContents destroyed */ }
      if (bounds && typeof bounds === 'object') {
        const nb = {
          x: Math.round(bounds.x || 0),
          y: Math.round(bounds.y || 0),
          width: Math.max(0, Math.round(bounds.width || 0)),
          height: Math.max(0, Math.round(bounds.height || 0)),
        };
        if (nb.width >= 120 && nb.height >= 80) {
          const ob = t.bounds;
          if (!isPip && !t.visible && t.aiLocation !== 'drawer' && nb.width >= 460 && nb.height >= 300) {
            // Pre-warm compositor off-screen during expand animation so the full-size surface
            // is already laid out and rasterized before win:bounds moves it on-screen.
            t._offscreenPrewarm = true;
            try {
              t.view.setBounds({ x: -20000, y: -20000, width: nb.width, height: nb.height });
              t.view.setVisible(true);
            } catch { /* view destroyed */ }
            t.bounds = nb;
          } else if (!ob || ob.x !== nb.x || ob.y !== nb.y || ob.width !== nb.width || ob.height !== nb.height) {
            try { t.view.setBounds(nb); t.bounds = nb; } catch { /* view destroyed */ }
          }
          t.preAdaptedW = nb.width;
          t.preAdaptedAt = Date.now();
        }
      }
      try {
        if (Math.abs((wc.getZoomFactor() || 1) - targetZoom) >= 0.01) wc.setZoomFactor(targetZoom);
      } catch { /* webContents destroyed */ }
      if (t._offscreenPrewarm) {
        wc.executeJavaScript('try{window.dispatchEvent(new Event("resize"))}catch{}').catch(() => {});
      }
      if (!isPip) {
        t.humanTakeover = !!(opts?.takeover || t.humanTakeover || hasPendingTakeover);
        emitToRenderer({ type: 'ai-takeover-state', winId: id, active: !!t.humanTakeover });
        const expectedViewport = (t.bounds?.width >= 460 && t.bounds?.height >= 300)
          ? {
            width: Math.round(t.bounds.width / (targetZoom || 1)),
            height: Math.round(t.bounds.height / (targetZoom || 1)),
          }
          : null;
        if (t.humanTakeover) {
          showMuseTakeoverHud(hudCtx, t, expectedViewport ? { expectedViewport } : undefined);
        } else {
          showMuseHud(hudCtx, t, {
            actionKey: t._museHudState?.actionKey || 'default',
            detail: t._museHudState?.detail || '',
            watchOnly: true,
            holdMs: 0,
            ...(expectedViewport ? { expectedViewport } : {}),
          });
          syncAiPipWheelGuard(t);
        }
      }
      if (isPip) releaseAiViewFocus(wc, true);
      sendState();
    } else {
      windowSurface.syncHostPlacement(t);
      if (isPip) {
        hideMuseHud(hudCtx, t);
        syncAiPipWheelGuard(t);
        releaseAiViewFocus(wc, false);
      } else if (t.humanTakeover) {
        showMuseTakeoverHud(hudCtx, t);
      } else {
        showMuseHud(hudCtx, t, {
          actionKey: t._museHudState?.actionKey || 'default',
          detail: t._museHudState?.detail || '',
          watchOnly: true,
          holdMs: 0,
        });
        syncAiPipWheelGuard(t);
      }
      emitToRenderer({ type: 'ai-window-mode', winId: id, mode: isPip ? 'pip' : 'normal' });
      t._aiZoomFallbackTimer = setTimeout(() => {
        if (wc.isDestroyed()) return;
        if (t.aiPip && t.aiLocation !== 'drawer' && !t.aiInHost) {
          const pz = calcPipZoom(t, t.bounds?.width);
          try {
            if ((wc.getZoomFactor() || 1) > 0.45) {
              t.zoom = pz; t.effectiveZoom = pz;
              wc.setZoomFactor(pz);
            }
          } catch { /* webContents destroyed */ }
        } else {
          const nz = Math.min(2.5, Math.max(0.5, Number(t.aiNormalZoom) || 1));
          try {
            if ((wc.getZoomFactor() || 1) < 0.5) {
              t.zoom = nz; t.effectiveZoom = nz;
              wc.setZoomFactor(nz);
            }
          } catch { /* webContents destroyed */ }
        }
      }, 140);
    }
    return { ok: true, winId: id, mode: isPip ? 'pip' : 'normal', privacyLocked: isPrivacyLocked(id, t) };
  }

  function scheduleLoginCheck(id, wc) {
    const t = wins.get(id);
    if (!t || !t.aiManaged || wc.isDestroyed()) return;
    clearTimeout(t._loginCheckTimer);
    t._loginCheckTimer = setTimeout(async () => {
      if (wc.isDestroyed() || isPrivacyLocked(id, t)) return;
      let curUrl = '';
      try { curUrl = wc.getURL() || ''; } catch { return; }
      if (!curUrl || curUrl.startsWith('about:') || curUrl.startsWith('data:')) return;
      let origin = curUrl;
      try { origin = new URL(curUrl).origin; } catch { /* non-standard URL */ }
      const lastAt = loginAlertCooldown.get(origin) || 0;
      if (Date.now() - lastAt < 90000) return;
      try {
        const hasLoginForm = await wc.executeJavaScript(`(() => {
          const isVis = el => {
            const cs = getComputedStyle(el);
            if (cs.display === 'none' || cs.visibility === 'hidden' || parseFloat(cs.opacity) === 0) return false;
            const r = el.getBoundingClientRect();
            return r.width >= 20 && r.height >= 12;
          };
          for (const el of document.querySelectorAll('input[type=password]:not([disabled])')) {
            if (isVis(el)) return true;
          }
          const authUrl = /login|signin|sign-in|auth|oauth|passport|sso/i.test(location.href);
          if (authUrl) {
            const acctSels = 'input[type=email]:not([disabled]),input[autocomplete*=username]:not([disabled]),input[name=loginfmt]:not([disabled]),input[name=identifier]:not([disabled])';
            for (const el of document.querySelectorAll(acctSels)) {
              if (isVis(el)) return true;
            }
          }
          return false;
        })()`);
        if (hasLoginForm) {
          if (loginAlertCooldown.size >= 200) {
            const oldest = loginAlertCooldown.keys().next().value;
            if (oldest !== undefined) loginAlertCooldown.delete(oldest);
          }
          loginAlertCooldown.set(origin, Date.now());
          const pageTitle = wc.isDestroyed() ? '' : (wc.getTitle() || origin);
          emitToRenderer({ type: 'login-detected', winId: id, url: curUrl, title: pageTitle });
          if (Notification.isSupported()) {
            try {
              const lang = getStore()?.settings?.language || 'zh-CN';
              const n = new Notification({
                title: lang === 'en-US' ? 'Panvo AI Collab Detected Login Page' : (lang === 'zh-TW' ? 'Panvo AI 協同偵測到登入頁面' : 'Panvo AI 协同检测到登录页面'),
                subtitle: pageTitle || (lang === 'en-US' ? 'Manual sign-in required' : (lang === 'zh-TW' ? '需要人工輸入帳號密碼' : '需要人工输入账号密码')),
                body: lang === 'en-US' ? 'Login form detected. Click to take over with Privacy Lock enabled.' : (lang === 'zh-TW' ? '偵測到帳號/密碼登入框，點擊前往接管並自動開啟隱私鎖。' : '检测到账号/密码登录框，点击前往接管并自动开启隐私锁。'),
                ...(process.platform === 'darwin' ? {
                  actions: [{ type: 'button', text: lang === 'en-US' ? 'Take Over' : '前往接管' }],
                  closeButtonText: lang === 'en-US' ? 'Ignore' : '忽略',
                } : {}),
              });
              activeNotifications.add(n);
              n.on('click', () => { activeNotifications.delete(n); focusAiWindowFromOs(id); });
              n.on('action', () => { activeNotifications.delete(n); focusAiWindowFromOs(id); });
              n.on('close', () => activeNotifications.delete(n));
              n.show();
              const mw = getMainWin();
              if (mw && !mw.isDestroyed() && !mw.isFocused()) appRef?.dock?.bounce?.('informational');
            } catch (err) {
              logger.debug('mcp', 'Login notification display failed', { winId: id, error: String(err?.message || err) });
            }
          }
        }
      } catch (err) {
        logger.debug('mcp', 'Login form detection skipped', { winId: id, error: String(err?.message || err) });
      }
    }, 800);
  }

  function attachConsoleHook(id, wc) {
    if (consoleHooked.has(wc)) return;
    consoleHooked.add(wc);
    if (!consoleLogs.has(id)) consoleLogs.set(id, []);
    network.ensureWindowLog(id);
    const levelNames = ['log', 'info', 'warning', 'error'];
    const normalizeConsoleLevel = (raw) => {
      if (typeof raw === 'number') return levelNames[raw] || 'log';
      const s = String(raw || '').toLowerCase();
      if (s === 'warn' || s === 'warning') return 'warning';
      if (s === 'error') return 'error';
      if (s === 'info') return 'info';
      if (s === 'debug' || s === 'verbose') return 'debug';
      return 'log';
    };
    wc.on('console-message', (e, legacyLevel, legacyMessage, legacyLine, legacySourceId) => {
      const isEventObj = legacyMessage === undefined && e && typeof e === 'object' && ('message' in e || 'level' in e);
      const rawLevel = isEventObj ? e.level : legacyLevel;
      const rawMessage = isEventObj ? e.message : legacyMessage;
      if (String(rawMessage || '').startsWith('__PANVO_HUD_ACT__:')) return;
      const rawLine = isEventObj ? (e.lineNumber ?? e.line) : legacyLine;
      const rawSourceId = isEventObj ? e.sourceId : legacySourceId;
      const list = consoleLogs.get(id) || [];
      const entry = {
        level: normalizeConsoleLevel(rawLevel),
        message: String(rawMessage || '').slice(0, 1000),
        sourceId: String(rawSourceId || ''),
        line: Number(rawLine) || 0,
        timestamp: Date.now(),
      };
      list.push(entry);
      if (list.length > 200) list.splice(0, list.length - 200);
      consoleLogs.set(id, list);
      publishPageEvent(id, 'console', entry);
    });
    wc.on('did-start-navigation', (_e, _url, isInPlace, isMainFrame) => {
      if (isMainFrame && !isInPlace) {
        const t = wins.get(id);
        if (t) t._mcpRefVersion = (t._mcpRefVersion || 0) + 1;
      }
    });
    const reinjectHelpers = () => {
      if (wc.isDestroyed()) return;
      replay.reinjectRecorder(id, wc);
      const hasDomSub = hasDomSubscription(id);
      if (hasDomSub) {
        wc.executeJavaScript(buildMutationObserverScript(), true)
          .catch(err => logger.debug('mcp', 'Mutation observer reinject skipped', { winId: id, error: String(err?.message || err) }));
      }
    };
    wc.on('did-navigate', (_e, url) => {
      publishPageEvent(id, 'url', { url });
      replay.onDidNavigateRecord(id, url);
      persistSavedAiWindows();
    });
    wc.on('did-navigate-in-page', (_e, url, isMainFrame) => {
      if (isMainFrame) {
        scheduleLoginCheck(id, wc);
        publishPageEvent(id, 'url', { url, inPage: true });
      }
    });
    wc.on('page-title-updated', (_e, title) => {
      publishPageEvent(id, 'title', { title });
    });
    wc.on('dom-ready', () => {
      const t = wins.get(id);
      if (t && t.aiManaged) {
        syncAiPipWheelGuard(t);
        if (t.aiPip && t.aiLocation !== 'drawer') {
          const pz = calcPipZoom(t, t.bounds?.width);
          try {
            if ((wc.getZoomFactor() || 1) > 0.45) {
              t.zoom = pz; t.effectiveZoom = pz;
              wc.setZoomFactor(pz);
            }
          } catch { /* webContents destroyed */ }
        } else if ((wc.getZoomFactor() || 1) < 0.5) {
          const nz = Math.min(2.5, Math.max(0.5, Number(t.aiNormalZoom) || 1));
          t.zoom = nz; t.effectiveZoom = nz;
          try { wc.setZoomFactor(nz); } catch { /* webContents destroyed */ }
        }
      }
      reinjectHelpers();
    });
    wc.on('did-finish-load', () => {
      const url = wc.isDestroyed() ? '' : (wc.getURL() || '');
      const title = wc.isDestroyed() ? '' : (wc.getTitle() || '');
      publishPageEvent(id, 'load', { url, title });
      const t = wins.get(id);
      if (t && t.aiManaged) {
        if (t.aiPip && t.aiLocation !== 'drawer') {
          const pz = calcPipZoom(t, t.bounds?.width);
          try {
            if ((wc.getZoomFactor() || 1) > 0.45) {
              t.zoom = pz; t.effectiveZoom = pz;
              wc.setZoomFactor(pz);
            }
          } catch { /* webContents destroyed */ }
        } else if ((wc.getZoomFactor() || 1) < 0.5) {
          const nz = Math.min(2.5, Math.max(0.5, Number(t.aiNormalZoom) || 1));
          t.zoom = nz; t.effectiveZoom = nz;
          try { wc.setZoomFactor(nz); } catch { /* webContents destroyed */ }
        }
        scheduleLoginCheck(id, wc);
      }
      reinjectHelpers();
    });
    wc.on('destroyed', () => onWindowClosed(id));
  }

  return {
    logicalUrlOf,
    persistSavedAiWindows,
    hasPendingTakeover,
    isPrivacyLocked,
    resolveWinId,
    isWaitingForUser,
    getAiWin,
    calcPipZoom,
    ensureDrawerInteractionReady,
    isMainWinFocused,
    findFocusedUserWebContents,
    captureUserFocusTarget,
    withAiFocusPreserved,
    releaseAiViewFocus,
    setAiWindowMode,
    scheduleLoginCheck,
    attachConsoleHook,
  };
}

module.exports = { createMcpWindowLifecycle };

// Panvo — MCP CDP debugger lifecycle, evaluation & bounded page load helpers (extracted from mcp.js)

function createMcpDebugger({
  wins,
  network,
  logger,
  loadWaiters,
  shouldDetachDebuggerForUrl,
  ANTI_BOT_CDP_BLOCKED_ERR,
}) {
  function detachDebugger(wc) {
    try {
      if (wc && !wc.isDestroyed() && wc.debugger.isAttached()) {
        wc.debugger.detach();
      }
    } catch { /* debugger already detached or webContents destroyed */ }
    if (wc) wc._panvoCdpEnabled = false;
  }

  async function primeBlankRenderer(wc) {
    if (!wc || wc.isDestroyed()) return;
    let curUrl = '';
    try { curUrl = typeof wc.getURL === 'function' ? String(wc.getURL() || '') : ''; } catch { curUrl = ''; }
    if (curUrl) return;
    let timer = null;
    try {
      await Promise.race([
        Promise.resolve(wc.loadURL('about:blank')).catch(() => {}),
        new Promise(resolve => {
          timer = setTimeout(resolve, 1500);
          if (timer.unref) timer.unref();
        }),
      ]);
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  function sendCdpWithTimeout(dbg, method, params = undefined, timeoutMs = 3000) {
    let timer = null;
    return Promise.race([
      params === undefined ? dbg.sendCommand(method) : dbg.sendCommand(method, params),
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error(`CDP ${method} timed out after ${timeoutMs}ms`)), timeoutMs);
        if (timer.unref) timer.unref();
      }),
    ]).finally(() => { if (timer) clearTimeout(timer); });
  }

  function isWinDestroyed(winId, wc) {
    if (!wc || wc.isDestroyed()) return true;
    if (winId != null) {
      const w = wins.get(winId);
      if (!w || w._closed) return true;
    }
    return false;
  }

  async function ensureDebugger(wc, winId = null) {
    if (isWinDestroyed(winId, wc)) throw new Error('WebContents is destroyed.');
    const curUrl = typeof wc.getURL === 'function' ? wc.getURL() : '';
    if (shouldDetachDebuggerForUrl(curUrl)) throw new Error(ANTI_BOT_CDP_BLOCKED_ERR);
    if (wc._panvoCdpPromise) return wc._panvoCdpPromise;
    wc._panvoCdpPromise = (async () => {
      await primeBlankRenderer(wc);
      if (isWinDestroyed(winId, wc)) throw new Error('WebContents is destroyed.');
      const afterUrl = typeof wc.getURL === 'function' ? wc.getURL() : '';
      if (shouldDetachDebuggerForUrl(afterUrl)) throw new Error(ANTI_BOT_CDP_BLOCKED_ERR);
      if (!wc.debugger.isAttached()) {
        wc.debugger.attach('1.3');
        wc._panvoCdpEnabled = false;
      }
      wc._panvoCdpDetached = false;
      if (!wc._panvoCdpHooked) {
        wc._panvoCdpHooked = true;
        wc.debugger.on('detach', () => { wc._panvoCdpEnabled = false; wc._panvoCdpDetached = true; });
        wc.once('destroyed', () => { wc._panvoCdpEnabled = false; wc._panvoCdpDetached = true; });
      }
      let resolvedWinId = winId;
      if (resolvedWinId == null) {
        for (const [wid, w] of wins.entries()) {
          if (w?.view?.webContents === wc) { resolvedWinId = wid; break; }
        }
      }
      if (isWinDestroyed(resolvedWinId, wc) || wc._panvoCdpDetached) throw new Error('WebContents is destroyed.');
      if (resolvedWinId != null) network.wireCdpEvents(resolvedWinId, wc);
      if (!wc._panvoCdpEnabled) {
        const results = await Promise.allSettled(
          ['Page', 'Runtime', 'Network'].map(domain =>
            sendCdpWithTimeout(wc.debugger, `${domain}.enable`, undefined, 1500)
              .then(() => true)
              .catch(err => {
                logger.debug('mcp', `CDP ${domain}.enable skipped`, { winId: resolvedWinId, error: String(err?.message || err) });
                return false;
              })
          )
        );
        if (isWinDestroyed(resolvedWinId, wc) || wc._panvoCdpDetached) throw new Error('WebContents is destroyed.');
        if (results.some(r => r.status === 'fulfilled' && r.value === true)) wc._panvoCdpEnabled = true;
      }
      if (isWinDestroyed(resolvedWinId, wc) || wc._panvoCdpDetached) throw new Error('WebContents is destroyed.');
      return wc.debugger;
    })();
    try {
      return await wc._panvoCdpPromise;
    } finally {
      wc._panvoCdpPromise = null;
    }
  }

  async function cdpEval(wc, expression, awaitPromise = true, winId = null, timeoutMs = null) {
    const dbg = await ensureDebugger(wc, winId);
    const effectiveTimeout = Number.isFinite(Number(timeoutMs)) && Number(timeoutMs) > 0
      ? Number(timeoutMs)
      : (awaitPromise ? 30000 : 15000);
    const res = await sendCdpWithTimeout(dbg, 'Runtime.evaluate', {
      expression,
      awaitPromise,
      returnByValue: true,
      userGesture: true,
    }, effectiveTimeout);
    if (res?.exceptionDetails) {
      const msg = res.exceptionDetails.exception?.description || res.exceptionDetails.text || 'Evaluation failed';
      throw new Error(msg);
    }
    return res?.result?.value;
  }

  async function highlightRectBriefly(wc, rect) {
    if (!rect || rect.width <= 0 || rect.height <= 0) return;
    try {
      const dbg = await ensureDebugger(wc);
      if (!wc._panvoOverlayEnabled) {
        await dbg.sendCommand('Overlay.enable');
        wc._panvoOverlayEnabled = true;
      }
      await dbg.sendCommand('Overlay.highlightRect', {
        x: Math.round(rect.x),
        y: Math.round(rect.y),
        width: Math.round(rect.width),
        height: Math.round(rect.height),
        color: { r: 6, g: 182, b: 212, a: 0.22 },
        outlineColor: { r: 6, g: 182, b: 212, a: 0.95 },
      });
      setTimeout(() => {
        if (!wc.isDestroyed() && wc.debugger.isAttached()) {
          wc.debugger.sendCommand('Overlay.hideHighlight').catch(() => { /* overlay already hidden or detached */ });
        }
      }, 380);
    } catch (err) {
      logger.debug('mcp', 'Overlay.highlightRect skipped', { error: String(err?.message || err) });
    }
  }

  function waitForPageLoad(wc, timeoutMs = 15000, signal = null, winId = null) {
    return new Promise(resolve => {
      if (wc.isDestroyed() || signal?.aborted) return resolve({ loaded: false, reason: signal?.aborted ? 'aborted' : 'destroyed' });
      let done = false;
      let domReadyTimer = null;
      const wid = winId != null ? Number(winId) : null;
      const finish = (reason, extra = null) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        if (domReadyTimer) clearTimeout(domReadyTimer);
        wc.removeListener('dom-ready', onDomReady);
        wc.removeListener('did-stop-loading', onStop);
        wc.removeListener('did-fail-load', onFail);
        wc.removeListener('destroyed', onDestroy);
        if (signal) signal.removeEventListener('abort', onAbort);
        if (wid != null) loadWaiters.get(wid)?.delete(onDestroy);
        resolve({ loaded: reason === 'stop' || reason === 'dom-ready', reason, ...(extra || {}) });
      };
      const onDomReady = () => {
        if (done || domReadyTimer) return;
        domReadyTimer = setTimeout(() => finish('dom-ready'), 600);
        if (domReadyTimer.unref) domReadyTimer.unref();
      };
      const onStop = () => finish('stop');
      const onFail = (_e, errorCode, desc, failedUrl, isMainFrame) => {
        if (isMainFrame !== false && errorCode !== -3) {
          finish('fail', { errorCode, errorDescription: String(desc || ''), failedUrl: String(failedUrl || '') });
        }
      };
      const onDestroy = () => finish('destroyed');
      const onAbort = () => finish('aborted');
      if (wid != null) {
        if (!loadWaiters.has(wid)) loadWaiters.set(wid, new Set());
        loadWaiters.get(wid).add(onDestroy);
      }
      if (signal) signal.addEventListener('abort', onAbort, { once: true });
      const timer = setTimeout(() => finish('timeout'), Math.min(60000, Math.max(1000, Number(timeoutMs) || 15000)));
      wc.once('dom-ready', onDomReady);
      wc.once('did-stop-loading', onStop);
      wc.on('did-fail-load', onFail);
      wc.once('destroyed', onDestroy);
    });
  }

  // Electron's wc.loadURL() blocks until did-finish-load (which can hang 60s+ on heavy SPAs/ads).
  // Fire loadURL without blocking forever, and race against waitForPageLoad (dom-ready + 600ms / timeoutMs).
  function startBoundedLoadURL(wc, targetUrl, timeoutMs = 15000, winId = null, waitForLoad = true) {
    const ac = new AbortController();
    const loadP = waitForLoad !== false ? waitForPageLoad(wc, timeoutMs, ac.signal, winId) : null;
    let loadErr = null;
    const rawLoadP = Promise.resolve(wc.loadURL(targetUrl)).catch((err) => {
      if (err && err.code !== 'ERR_ABORTED') {
        loadErr = err;
        ac.abort();
      }
    });
    const waitPromise = loadP
      ? Promise.race([
          loadP,
          rawLoadP.then(() => (loadErr ? { loaded: false, reason: 'fail', error: loadErr } : loadP)),
        ])
      : rawLoadP.then(() => ({ loaded: !loadErr, reason: loadErr ? 'fail' : 'started', ...(loadErr ? { error: loadErr } : {}) }));
    return { ac, waitPromise, getLoadError: () => loadErr };
  }

  return {
    detachDebugger,
    primeBlankRenderer,
    sendCdpWithTimeout,
    isWinDestroyed,
    ensureDebugger,
    cdpEval,
    highlightRectBriefly,
    waitForPageLoad,
    startBoundedLoadURL,
  };
}

module.exports = { createMcpDebugger };

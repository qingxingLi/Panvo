// Panvo — MCP page change probing, DOM click/scroll fallback & snapshot helpers (extracted from mcp.js)

function createMcpSnapshot({
  getAiWin,
  attachConsoleHook,
  logicalUrlOf,
  getDomEpoch,
  ensureDebugger,
  cdpEval,
  sendCdpWithTimeout,
  captureAxSnapshot,
  diffSnapshots,
  lastSnapshots,
  withAiCdpInputBypass,
  probePageState,
  logger,
}) {
  async function probePageChanges(wc, beforeUrl, beforeEpoch = null) {
    const afterUrl = (wc && !wc.isDestroyed() && typeof wc.getURL === 'function') ? (wc.getURL() || '') : '';
    const urlChanged = !!(beforeUrl && afterUrl && beforeUrl !== afterUrl);
    const state = (wc && !wc.isDestroyed()) ? await probePageState(wc, 150) : { hasModal: false, toasts: [], epoch: null };
    const out = { urlChanged };
    if (urlChanged && wc && !wc.isDestroyed() && typeof wc.getTitle === 'function') {
      const title = String(wc.getTitle() || '').trim().slice(0, 80);
      if (title) out.title = title;
    }
    if (typeof beforeEpoch === 'number' && typeof state.epoch === 'number') {
      out.domChanged = state.epoch !== beforeEpoch;
    }
    if (state && state.hasModal === true) {
      out.modalOpen = true;
      if (state.modalLabel) out.modalLabel = state.modalLabel;
    }
    if (Array.isArray(state?.toasts) && state.toasts.length) {
      out.toasts = state.toasts;
    }
    if (out.urlChanged) {
      out.summary = out.title ? `页面已跳转至「${out.title}」` : '页面已跳转';
    } else if (out.modalOpen) {
      out.summary = out.modalLabel ? `打开了弹窗「${out.modalLabel}」` : '打开了弹窗';
    } else if (Array.isArray(out.toasts) && out.toasts.length) {
      out.summary = `页面提示：${String(out.toasts[0]).slice(0, 40)}`;
    } else if (out.domChanged === true) {
      out.summary = '页面内容已更新';
    } else if (out.domChanged === false) {
      out.summary = '页面无明显变化';
    }
    return out;
  }

  async function triggerDomClickFallback(wc, id, targetMeta, selector) {
    if (!wc || wc.isDestroyed()) return { ok: false };
    const domRefId = targetMeta?.domRefId;
    const backendNodeId = targetMeta?.backendDOMNodeId;
    const sel = selector || targetMeta?.selector || '';
    const fireSyntheticClickJs = `function(el) {
      if (!el) return false;
      try { el.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' }); } catch {}
      const r = el.getBoundingClientRect ? el.getBoundingClientRect() : { left: 0, top: 0, width: 0, height: 0 };
      const cx = r.left + r.width / 2;
      const cy = r.top + r.height / 2;
      const common = { bubbles: true, cancelable: true, composed: true, view: el.ownerDocument?.defaultView || window, clientX: cx, clientY: cy, button: 0, buttons: 1 };
      try { if (typeof PointerEvent === 'function') el.dispatchEvent(new PointerEvent('pointerdown', { ...common, pointerId: 1, pointerType: 'mouse', isPrimary: true })); } catch {}
      try { el.dispatchEvent(new MouseEvent('mousedown', common)); } catch {}
      try { if (typeof PointerEvent === 'function') el.dispatchEvent(new PointerEvent('pointerup', { ...common, buttons: 0, pointerId: 1, pointerType: 'mouse', isPrimary: true })); } catch {}
      try { el.dispatchEvent(new MouseEvent('mouseup', { ...common, buttons: 0 })); } catch {}
      if (typeof el.click === 'function') { el.click(); return true; }
      try { el.dispatchEvent(new MouseEvent('click', { ...common, buttons: 0 })); return true; } catch {}
      return false;
    }`;
    return withAiCdpInputBypass(wc, async () => {
      if (domRefId) {
        const res = await cdpEval(wc, `(() => {
          const el = document.querySelector('[data-panvo-ref=' + ${JSON.stringify(JSON.stringify(String(domRefId)))} + ']');
          if (!el) return { ok: false };
          return { ok: (${fireSyntheticClickJs})(el), method: 'dom-ref' };
        })()`, false, id, 2000).catch(() => null);
        if (res?.ok) return res;
      }
      if (backendNodeId) {
        try {
          const dbg = await ensureDebugger(wc, id);
          const resolved = await sendCdpWithTimeout(dbg, 'DOM.resolveNode', { backendNodeId }, 2000);
          const objectId = resolved?.object?.objectId;
          if (objectId) {
            const called = await sendCdpWithTimeout(dbg, 'Runtime.callFunctionOn', {
              objectId,
              functionDeclaration: `function() { return (${fireSyntheticClickJs})(this); }`,
              returnByValue: true,
            }, 2000);
            if (called?.result?.value === true) return { ok: true, method: 'backend-node' };
          }
        } catch { /* fallback to selector */ }
      }
      if (sel) {
        const res = await cdpEval(wc, `(() => {
          const el = document.querySelector(${JSON.stringify(sel)});
          if (!el) return { ok: false };
          return { ok: (${fireSyntheticClickJs})(el), method: 'selector' };
        })()`, false, id, 2000).catch(() => null);
        if (res?.ok) return res;
      }
      return { ok: false };
    });
  }

  async function readScrollState(wc, id) {
    const fallback = { x: 0, y: 0, width: 1280, height: 800, scrollWidth: 1280, scrollHeight: 800, maxY: 0, atTop: true, atBottom: true, progressPct: 100 };
    if (!wc || wc.isDestroyed()) return fallback;
    const res = await cdpEval(wc, `(() => {
      const se = document.scrollingElement || document.documentElement || document.body;
      const x = Math.round(window.scrollX || (se ? se.scrollLeft : 0) || 0);
      const y = Math.round(window.scrollY || (se ? se.scrollTop : 0) || 0);
      const width = Math.round(window.innerWidth || (se ? se.clientWidth : 1280) || 1280);
      const height = Math.round(window.innerHeight || (se ? se.clientHeight : 800) || 800);
      const scrollWidth = Math.round((se ? se.scrollWidth : width) || width);
      const scrollHeight = Math.round((se ? se.scrollHeight : height) || height);
      const maxY = Math.max(0, scrollHeight - height);
      const atTop = y <= 2;
      const atBottom = maxY <= 2 || y >= maxY - 2;
      const progressPct = maxY > 0 ? Math.min(100, Math.max(0, Math.round((y / maxY) * 100))) : 100;
      return { x, y, width, height, scrollWidth, scrollHeight, maxY, atTop, atBottom, progressPct };
    })()`, false, id, 3000).catch(() => null);
    return (res && typeof res.y === 'number') ? res : fallback;
  }

  async function scrollWindowOrContainerFallback(wc, id, dx, dy, to) {
    if (!wc || wc.isDestroyed()) return null;
    const res = await cdpEval(wc, `(() => {
      const to = ${JSON.stringify(to || '')};
      const dx = ${Math.round(Number(dx) || 0)};
      const dy = ${Math.round(Number(dy) || 0)};
      const se = document.scrollingElement || document.documentElement || document.body;
      const readWin = () => {
        const x = Math.round(window.scrollX || (se ? se.scrollLeft : 0) || 0);
        const y = Math.round(window.scrollY || (se ? se.scrollTop : 0) || 0);
        const width = Math.round(window.innerWidth || (se ? se.clientWidth : 1280) || 1280);
        const height = Math.round(window.innerHeight || (se ? se.clientHeight : 800) || 800);
        const scrollHeight = Math.round((se ? se.scrollHeight : height) || height);
        const maxY = Math.max(0, scrollHeight - height);
        return { x, y, width, height, scrollHeight, maxY, atTop: y <= 2, atBottom: maxY <= 2 || y >= maxY - 2, progressPct: maxY > 0 ? Math.min(100, Math.max(0, Math.round((y / maxY) * 100))) : 100 };
      };
      const bWin = readWin();
      if (to === 'top') {
        window.scrollTo({ top: 0, behavior: 'instant' });
      } else if (to === 'bottom') {
        window.scrollTo({ top: bWin.scrollHeight, behavior: 'instant' });
      } else {
        window.scrollBy({ left: dx, top: dy, behavior: 'instant' });
      }
      const aWin = readWin();
      if (aWin.x !== bWin.x || aWin.y !== bWin.y) {
        return { ...aWin, beforeX: bWin.x, beforeY: bWin.y, moved: true, container: null };
      }
      // Window did not move: try largest visible scrollable inner container (common in SPAs)
      let best = null;
      let bestArea = 0;
      const nodes = document.querySelectorAll('main, section, article, div');
      const limit = Math.min(nodes.length, 400);
      for (let i = 0; i < limit; i++) {
        const el = nodes[i];
        if (!el || el === se || el === document.body || el === document.documentElement) continue;
        const canY = el.scrollHeight > el.clientHeight + 20;
        const canX = el.scrollWidth > el.clientWidth + 20;
        if (!canY && !canX) continue;
        const st = window.getComputedStyle(el);
        const oy = st.overflowY || '';
        const ox = st.overflowX || '';
        const scrollableY = canY && (oy === 'auto' || oy === 'scroll' || oy === 'overlay');
        const scrollableX = canX && (ox === 'auto' || ox === 'scroll' || ox === 'overlay');
        if (!scrollableY && !scrollableX) continue;
        const r = el.getBoundingClientRect();
        if (r.width < 120 || r.height < 120) continue;
        const area = r.width * r.height;
        if (area > bestArea) { bestArea = area; best = el; }
      }
      if (best) {
        const bx = Math.round(best.scrollLeft || 0);
        const by = Math.round(best.scrollTop || 0);
        if (to === 'top') best.scrollTop = 0;
        else if (to === 'bottom') best.scrollTop = best.scrollHeight;
        else { best.scrollLeft += dx; best.scrollTop += dy; }
        const ax = Math.round(best.scrollLeft || 0);
        const ay = Math.round(best.scrollTop || 0);
        const maxY = Math.max(0, Math.round(best.scrollHeight - best.clientHeight));
        const tag = best.tagName.toLowerCase();
        const cid = best.id ? '#' + best.id : '';
        return {
          x: ax, y: ay, beforeX: bx, beforeY: by,
          width: Math.round(best.clientWidth || bWin.width),
          height: Math.round(best.clientHeight || bWin.height),
          scrollHeight: Math.round(best.scrollHeight || bWin.scrollHeight),
          maxY,
          atTop: ay <= 2,
          atBottom: maxY <= 2 || ay >= maxY - 2,
          progressPct: maxY > 0 ? Math.min(100, Math.max(0, Math.round((ay / maxY) * 100))) : 100,
          moved: ax !== bx || ay !== by,
          container: tag + cid,
        };
      }
      return { ...aWin, beforeX: bWin.x, beforeY: bWin.y, moved: false, container: null };
    })()`, false, id, 4000).catch(() => null);
    return res;
  }

  async function captureWindowSnapshot(winIdArg, snapArgs = {}, perf = {}) {
    const { id, t, wc } = getAiWin(winIdArg);
    attachConsoleHook(id, wc);
    const prevSnap = lastSnapshots.get(id);
    const curUrl = logicalUrlOf(t, wc);
    const sameUrl = !!(prevSnap && prevSnap.url === curUrl);
    const scopeKey = JSON.stringify({
      selector: snapArgs.selector ? String(snapArgs.selector).trim() : '',
      query: snapArgs.query ? String(snapArgs.query).trim() : '',
      viewportOnly: snapArgs.viewportOnly === true,
      interactiveOnly: snapArgs.interactiveOnly === true,
      focusModal: snapArgs.focusModal !== false,
    });
    const includeText = (snapArgs.diff || snapArgs.query) ? false : (snapArgs.viewportOnly ? snapArgs.includeText === true : snapArgs.includeText !== false);
    const canUseEpochCache = snapArgs.forceRefresh !== true && sameUrl && prevSnap.scopeKey === scopeKey && typeof prevSnap.domEpoch === 'number' && (snapArgs.diff === true || !includeText || prevSnap.includeText === true);

    if (canUseEpochCache) {
      const curEpoch = await getDomEpoch(wc, 100);
      if (
        curEpoch &&
        curEpoch.epoch === prevSnap.domEpoch &&
        curEpoch.scrollY === prevSnap.scrollY &&
        curEpoch.modalSig === prevSnap.modalSig
      ) {
        perf.cacheHit = true;
        perf.source = 'cache';
        perf.elementCount = prevSnap.elements?.length || 0;
        const cachedScopeMeta = {
          ...(prevSnap.scope && prevSnap.scope !== 'full' ? { scope: prevSnap.scope } : {}),
          ...(prevSnap.scopedToModal ? { scopedToModal: true, ...(prevSnap.modalLabel ? { modalLabel: prevSnap.modalLabel } : {}) } : {}),
        };
        if (snapArgs.diff === true) {
          return {
            winId: id,
            url: curUrl,
            title: prevSnap.title,
            source: 'cache',
            unchanged: true,
            ...cachedScopeMeta,
            diff: {
              hasPrevious: true,
              urlChanged: false,
              titleChanged: false,
              added: [],
              removed: [],
              changed: [],
              summary: '页面无变化（命中 DOM 纪元缓存，跳过重读）',
            },
          };
        }
        return {
          winId: id,
          url: curUrl,
          title: prevSnap.title,
          source: 'cache',
          cached: true,
          ...cachedScopeMeta,
          elementCount: prevSnap.elements?.length || 0,
          tree: prevSnap.treeText,
          textPreview: prevSnap.text || '',
        };
      }
    }

    let cdpSend = null;
    try {
      const dbg = await ensureDebugger(wc, id);
      cdpSend = (m, p) => dbg.sendCommand(m, p);
    } catch (err) {
      logger.debug('mcp', 'Snapshot falling back to DOM mode without CDP', { winId: id, error: String(err?.message || err) });
    }
    const prevMaxRef = sameUrl ? (prevSnap.lastRefIndex || prevSnap.elements?.length || 0) : 0;
    const tAx = Date.now();
    const snap = await captureAxSnapshot(wc, cdpSend, {
      maxNodes: snapArgs.maxNodes || snapArgs.maxElements || 250,
      includeText,
      selector: snapArgs.selector,
      query: snapArgs.query,
      viewportOnly: snapArgs.viewportOnly === true,
      interactiveOnly: snapArgs.interactiveOnly === true,
      focusModal: snapArgs.focusModal !== false,
      startRefIndex: prevMaxRef,
    });
    perf.axMs = (perf.axMs || 0) + (Date.now() - tAx);
    perf.source = snap.source;
    perf.elementCount = snap.elements.length;
    if (snap.prunedCount > 0) perf.prunedCount = snap.prunedCount;
    const snapUrl = (snap.url && !String(snap.url).startsWith('data:text/html')) ? snap.url : curUrl;
    snap.url = snapUrl;
    snap.scopeKey = scopeKey;
    snap.includeText = includeText;
    const epochInfo = await getDomEpoch(wc, 80);
    if (epochInfo) {
      snap.domEpoch = epochInfo.epoch;
      snap.scrollY = epochInfo.scrollY;
      snap.modalSig = epochInfo.modalSig;
    }
    const isPartial = !!(snap.scopedToModal || snapArgs.selector || snapArgs.viewportOnly || snapArgs.query);
    if (isPartial && prevSnap && prevSnap.url === snapUrl && prevSnap.refMap) {
      const mergedRefMap = new Map(prevSnap.refMap);
      for (const [k, v] of snap.refMap.entries()) mergedRefMap.set(k, v);
      snap.refMap = mergedRefMap;
      snap.lastRefIndex = Math.max(prevSnap.lastRefIndex || prevSnap.elements?.length || 0, snap.lastRefIndex || 0);
    }
    lastSnapshots.set(id, snap);
    const scopeMeta = {
      ...(snap.scope && snap.scope !== 'full' ? { scope: snap.scope } : {}),
      ...(snap.scopedToModal ? { scopedToModal: true, ...(snap.modalLabel ? { modalLabel: snap.modalLabel } : {}) } : {}),
      ...(snap.scopeNotFound ? { scopeNotFound: snap.scopeNotFound } : {}),
      ...(snap.prunedCount > 0 ? { prunedCount: snap.prunedCount } : {}),
    };
    if (snapArgs.diff) {
      const diff = diffSnapshots(prevSnap, snap);
      const isUnchangedDiff = !!(diff.hasPrevious && !diff.urlChanged && !diff.titleChanged && !diff.added.length && !diff.removed.length && !diff.changed.length);
      if (isUnchangedDiff) {
        return {
          winId: id,
          url: snapUrl,
          title: snap.title,
          source: snap.source,
          ...scopeMeta,
          unchanged: true,
          diff,
        };
      }
      const compactDiff = (diff.urlChanged && (diff.added.length + diff.removed.length > 30))
        ? {
          hasPrevious: true,
          urlChanged: true,
          previousUrl: diff.previousUrl,
          titleChanged: diff.titleChanged,
          addedCount: diff.added.length,
          removedCount: diff.removed.length,
          changed: diff.changed.slice(0, 20),
          summary: `${diff.summary}（页面已整体切换，已省略全量增删列表，请直接查看 tree）`,
        }
        : diff;
      return {
        winId: id,
        url: snapUrl,
        title: snap.title,
        source: snap.source,
        ...scopeMeta,
        diff: compactDiff,
        tree: snap.treeText.slice(0, 6000),
      };
    }
    return {
      winId: id,
      url: snapUrl,
      title: snap.title,
      source: snap.source,
      ...scopeMeta,
      elementCount: snap.elements.length,
      tree: snap.treeText,
      textPreview: snap.text || '',
    };
  }

  return {
    probePageChanges,
    triggerDomClickFallback,
    readScrollState,
    scrollWindowOrContainerFallback,
    captureWindowSnapshot,
  };
}

module.exports = { createMcpSnapshot };

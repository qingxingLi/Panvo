// Panvo — MCP browser_batch executor, query action-cache learning & verification (extracted from mcp.js)

function createMcpBatch({
  wins,
  AI_PARTITION,
  TOOL_LABEL_MAP,
  getAiWin,
  getConfig,
  getDomEpoch,
  ensureDebugger,
  cdpEval,
  actionCache,
  captureAxSnapshot,
  resolveRefPoint,
  focusRefNode,
  lastSnapshots,
  resolveClientProfileId,
  getEffectiveToolPermission,
  hasSessionToolAllow,
  sanitizeAuditSummary,
  formatHudAction,
  createTask,
  createApprovalPrompt,
  resolveApproval,
  resolveTargetByRefOrSelector,
  isDangerousAction,
  isDangerousHostAllowed,
  highlightRectBriefly,
  dispatchMouseClick,
  dispatchPasteText,
  dispatchTypeText,
  dispatchKey,
  clearFocusedInput,
  inspectBlankLinkAtPoint,
  validateAiUrl,
  startBoundedLoadURL,
  isWinDestroyed,
  withAiFocusPreserved,
  withAiCdpInputBypass,
  ensureDrawerInteractionReady,
  scrollWindowOrContainerFallback,
  readScrollState,
  executeToolInner,
  isPrivacyLocked,
  probePageChanges,
  captureWindowSnapshot,
  sleep,
}) {
  async function extractStableSelectorAtPoint(wc, x, y, winId = null) {
    try {
      const res = await cdpEval(wc, `(() => {
        const raw = document.elementFromPoint(${Math.round(x)}, ${Math.round(y)});
        if (!raw) return null;
        const el = (raw.closest && raw.closest('a, button, input, textarea, [role="button"], [role="tab"], [contenteditable="true"]')) || raw;
        const tag = (el.tagName || '').toLowerCase();
        const esc = (v) => String(v || '').replace(/\\\\/g, '\\\\\\\\').replace(/"/g, '\\\\"');
        const id = el.id || '';
        if (id && id.length <= 48 && !/^\\d/.test(id) && !/[0-9a-f]{10,}/i.test(id)) {
          try { if (document.querySelectorAll('#' + CSS.escape(id)).length === 1) return { selector: '#' + CSS.escape(id), tag, role: el.getAttribute('role') || tag }; } catch {}
        }
        const attrs = ['data-e2e', 'data-testid', 'data-test-id', 'data-placeholder', 'placeholder', 'aria-label', 'name'];
        for (const attr of attrs) {
          const val = el.getAttribute(attr);
          if (!val || val.length > 80) continue;
          const sel = tag + '[' + attr + '="' + esc(val) + '"]';
          try {
            const cnt = document.querySelectorAll(sel).length;
            if (cnt >= 1 && cnt <= 3) return { selector: sel, tag, role: el.getAttribute('role') || tag, placeholder: el.getAttribute('placeholder') || el.getAttribute('data-placeholder') || '' };
          } catch {}
        }
        if (tag === 'a') {
          const href = el.getAttribute('href') || '';
          if (href && href.length <= 96 && !href.startsWith('javascript:')) {
            const sel = 'a[href="' + esc(href) + '"]';
            try {
              const cnt = document.querySelectorAll(sel).length;
              if (cnt >= 1 && cnt <= 3) return { selector: sel, tag, role: 'link' };
            } catch {}
          }
        }
        return null;
      })()`, false, winId);
      return (res && !res.error && res.selector) ? res : null;
    } catch {
      return null;
    }
  }

  async function verifyActionCacheEntry(wc, winId, entry, queryText, visibleOnly = true) {
    const qNorm = String(queryText || '').trim().toLowerCase();
    if (!entry || !entry.selector || !qNorm) return null;
    try {
      const res = await cdpEval(wc, `(() => {
        const sel = ${JSON.stringify(entry.selector)};
        const q = ${JSON.stringify(qNorm)};
        const wantVisible = ${visibleOnly !== false ? 'true' : 'false'};
        let list = [];
        try { list = Array.from(document.querySelectorAll(sel)); } catch { return null; }
        if (!list.length) return null;
        const candidates = [];
        for (const el of list) {
          const r = el.getBoundingClientRect();
          if (r.width === 0 || r.height === 0) continue;
          const cs = window.getComputedStyle(el);
          if (cs.display === 'none' || cs.visibility === 'hidden' || cs.opacity === '0') continue;
          const inVp = r.top >= 0 && r.left >= 0 && r.top < window.innerHeight && r.left < window.innerWidth;
          if (wantVisible && !inVp) continue;
          const text = ((el.getAttribute('aria-label') || '') + ' ' + (el.textContent || '') + ' ' + (el.getAttribute('placeholder') || '') + ' ' + (el.getAttribute('data-placeholder') || '') + ' ' + (el.getAttribute('title') || '')).replace(/\\s+/g, ' ').trim().toLowerCase();
          const driftOk = Boolean(q && text.includes(q));
          if (!driftOk) continue;
          candidates.push({
            inVp,
            x: Math.round(r.left + r.width / 2),
            y: Math.round(r.top + r.height / 2),
            rect: { x: r.left, y: r.top, width: r.width, height: r.height },
            meta: {
              role: el.getAttribute('role') || (el.tagName || '').toLowerCase(),
              tag: (el.tagName || '').toLowerCase(),
              name: (el.getAttribute('aria-label') || el.textContent || el.getAttribute('placeholder') || el.getAttribute('data-placeholder') || '').replace(/\\s+/g, ' ').trim().slice(0, 80),
              selector: sel,
            },
          });
        }
        if (!candidates.length) return null;
        candidates.sort((a, b) => (b.inVp - a.inVp));
        return candidates[0];
      })()`, false, winId);
      return (res && !res.error && typeof res.x === 'number' && typeof res.y === 'number') ? res : null;
    } catch {
      return null;
    }
  }

  async function runBatch(args, client, perf = {}) {
    const { id, t, wc } = getAiWin(args.winId, { requireWrite: true, client });
    const cacheScope = t?.aiPartition || client?.partition || AI_PARTITION;
    const steps = Array.isArray(args.steps) ? args.steps : [];
    if (!steps.length) throw new Error('steps must be a non-empty array.');
    if (steps.length > 25) throw new Error('browser_batch supports at most 25 steps per call.');
    const stopOnError = args.stopOnError !== false;
    const stepDelayMs = Math.min(2000, Math.max(0, args.stepDelayMs !== undefined ? Number(args.stepDelayMs) : 40));
    const beforeUrl = wc.isDestroyed() ? '' : (wc.getURL() || '');
    const beforeEpoch = (await getDomEpoch(wc, 80))?.epoch ?? null;
    const subToolMap = {
      click: 'browser_click',
      type: 'browser_type',
      paste: 'browser_paste',
      key: 'browser_key',
      scroll: 'browser_scroll',
      wait: 'browser_wait',
      navigate: 'browser_navigate',
    };
    const cfg = getConfig();
    const results = [];
    let failedAt = null;
    let lastChangeBaseline = { url: beforeUrl, epoch: beforeEpoch };

    const resolveTargetByQuery = async (queryText, visibleOnly = true, actionName = 'click', allowCache = true) => {
      const q = String(queryText || '').trim();
      if (!q) throw new Error('query must be a non-empty string.');
      const curUrl = wc.isDestroyed() ? '' : (wc.getURL() || '');
      if (allowCache && curUrl) {
        const cached = actionCache.get(curUrl, actionName, q, { scope: cacheScope });
        if (cached) {
          const verified = await verifyActionCacheEntry(wc, id, cached.entry, q, visibleOnly !== false);
          if (verified) {
            actionCache.recordHit(cached.key);
            perf.actionCacheHits = (perf.actionCacheHits || 0) + 1;
            return {
              x: verified.x,
              y: verified.y,
              rect: verified.rect,
              meta: verified.meta,
              resolvedVia: 'action-cache',
            };
          }
          actionCache.recordMiss(cached.key);
        }
      }
      const dbg = await ensureDebugger(wc, id);
      const cdpSend = (m, p) => dbg.sendCommand(m, p);
      const qSnap = await captureAxSnapshot(wc, cdpSend, {
        query: q,
        maxNodes: 10,
        includeText: false,
        interactiveOnly: true,
        viewportOnly: visibleOnly !== false,
      });
      const candidates = Array.isArray(qSnap?.elements) ? qSnap.elements : [];
      if (candidates.length) {
        const qLower = q.toLowerCase();
        const picked = candidates.find(el => String(el.name || '').trim().toLowerCase() === qLower) || candidates[0];
        const pt = await resolveRefPoint(wc, cdpSend, picked);
        if (pt) {
          if (allowCache && curUrl) {
            const learned = picked.selector
              ? { selector: picked.selector, role: picked.role, tag: picked.tag }
              : await extractStableSelectorAtPoint(wc, pt.x, pt.y, id);
            if (learned?.selector) {
              actionCache.recordSuccess(curUrl, actionName, q, {
                scope: cacheScope,
                selector: learned.selector,
                role: learned.role || picked.role || '',
                tag: learned.tag || picked.tag || '',
                name: picked.name || q,
                placeholder: learned.placeholder || '',
              });
            }
          }
          return {
            x: pt.x,
            y: pt.y,
            rect: { x: pt.x - 16, y: pt.y - 12, width: 32, height: 24 },
            meta: picked,
            resolvedVia: 'query-fast',
          };
        }
      }
      const cardExpr = `(() => {
        const q = ${JSON.stringify(q.toLowerCase())};
        const wantVisible = ${visibleOnly !== false ? 'true' : 'false'};
        const modalEls = Array.from(document.querySelectorAll('dialog[open], [role="dialog"][aria-modal="true"], [role="alertdialog"], [role="dialog"]'))
          .filter(m => {
            if (m.closest && m.closest('#__panvo_muse_hud,[data-panvo-hud]')) return false;
            const r = m.getBoundingClientRect();
            const cs = window.getComputedStyle(m);
            return r.width >= 120 && r.height >= 80 && cs.display !== 'none' && cs.visibility !== 'hidden' && cs.opacity !== '0';
          });
        const rootScope = modalEls.length ? modalEls[modalEls.length - 1] : document;
        let nodes = Array.from(rootScope.querySelectorAll('a, button, [role="button"], [role="tab"], [role="listitem"], .search-result-card, article, div, span, p, li'));
        if (rootScope !== document && !nodes.some(el => (el.textContent || '').trim().toLowerCase().includes(q))) {
          nodes = Array.from(document.querySelectorAll('a, button, [role="button"], [role="tab"], [role="listitem"], .search-result-card, article, div, span, p, li'));
        }
        const matches = [];
        for (const el of nodes) {
          const txt = (el.textContent || '').trim().toLowerCase();
          if (!txt || !txt.includes(q)) continue;
          if (el.children.length > 0 && !el.matches('a, button, [role="button"], [role="tab"]')) continue;
          const r = el.getBoundingClientRect();
          if (r.width === 0 || r.height === 0) continue;
          const inVp = r.top >= 0 && r.left >= 0 && r.top < window.innerHeight && r.left < window.innerWidth;
          if (wantVisible && !inVp) continue;
          const card = el.closest('a, button, [role="button"], [role="tab"], .search-result-card, [role="listitem"], article') || el;
          const cs = window.getComputedStyle(card);
          const clickable = card !== el || cs.cursor === 'pointer' || typeof card.onclick === 'function';
          if (!clickable) continue;
          const target = card.querySelector('img') || el;
          const tr = target.getBoundingClientRect();
          if (tr.width === 0 || tr.height === 0) continue;
          matches.push({
            inVp,
            exact: txt === q,
            x: Math.round(tr.left + tr.width / 2),
            y: Math.round(tr.top + tr.height / 2),
            rect: { x: tr.left, y: tr.top, width: tr.width, height: tr.height },
            meta: { role: card.getAttribute('role') || card.tagName.toLowerCase(), tag: card.tagName.toLowerCase(), name: (el.textContent || '').replace(/\\s+/g, ' ').trim().slice(0, 80) },
          });
        }
        if (!matches.length) return null;
        matches.sort((a, b) => (b.inVp - a.inVp) || (b.exact - a.exact));
        return matches[0];
      })()`;
      const cardHit = await cdpEval(wc, cardExpr, false, id);
      if (cardHit && !cardHit.error) {
        if (allowCache && curUrl) {
          const learned = await extractStableSelectorAtPoint(wc, cardHit.x, cardHit.y, id);
          if (learned?.selector) {
            actionCache.recordSuccess(curUrl, actionName, q, {
              scope: cacheScope,
              selector: learned.selector,
              role: learned.role || cardHit.meta?.role || '',
              tag: learned.tag || cardHit.meta?.tag || '',
              name: cardHit.meta?.name || q,
              placeholder: learned.placeholder || '',
            });
          }
        }
        return { x: cardHit.x, y: cardHit.y, rect: cardHit.rect, meta: cardHit.meta, resolvedVia: 'query-card-fallback' };
      }
      throw new Error(`No visible interactive or clickable element matches query "${q}".`);
    };

    const runOneStep = async (step, idx) => {
      const action = String(step?.action || '').trim();
      const subTool = subToolMap[action];
      if (!subTool) throw new Error(`Step ${idx}: unsupported action "${action}".`);
      const stepProfileId = resolveClientProfileId(client, id);
      const permState = getEffectiveToolPermission(subTool, stepProfileId);
      if (permState === 'deny') {
        throw new Error(`TOOL_DISABLED: Tool "${subTool}" is disabled in Panvo Settings -> Privacy & Security -> AI Permissions.`);
      }
      if (permState === 'ask' && !hasSessionToolAllow(client.clientId, stepProfileId, subTool)) {
        const toolLabel = TOOL_LABEL_MAP.get(subTool) || subTool;
        const stepSummary = sanitizeAuditSummary(subTool, step, formatHudAction(subTool, step));
        const task = createTask('tool_permission', {
          clientId: client.clientId,
          clientName: client.name,
          winId: id,
          summary: `请求工具权限：${toolLabel}`,
        });
        const { approvalId, promise } = createApprovalPrompt({
          kind: 'tool',
          toolName: subTool,
          winId: id,
          client,
          profileId: stepProfileId,
          reason: stepSummary || `请求调用工具 ${subTool}`,
          label: toolLabel,
          taskId: task.id,
        });
        task.onCancel = () => resolveApproval(approvalId, 'deny', { cancelledByClient: true });
        const outcome = await promise;
        if (!outcome?.approved) {
          throw new Error(outcome?.status === 'timeout'
            ? `TOOL_PERMISSION_TIMEOUT: User did not approve "${subTool}" in time.`
            : `TOOL_PERMISSION_DENIED: User denied permission to call "${subTool}".`);
        }
      }
      getAiWin(id, { requireWrite: true, client });
      if (action === 'click') {
        let x, y, targetMeta = null, rect = null, resolvedVia = 'coords';
        if (step.ref || step.selector) {
          const info = await resolveTargetByRefOrSelector(id, wc, step.ref, step.selector);
          x = info.x; y = info.y; targetMeta = info.meta; rect = info.rect; resolvedVia = info.resolvedVia;
        } else if (step.query) {
          const info = await resolveTargetByQuery(step.query, step.visibleOnly !== false, action, step.sensitive !== true && step.onError !== 'abort');
          x = info.x; y = info.y; targetMeta = info.meta; rect = info.rect; resolvedVia = info.resolvedVia;
        } else if (typeof step.x === 'number' && typeof step.y === 'number') {
          x = Math.round(step.x); y = Math.round(step.y);
          rect = { x: x - 12, y: y - 12, width: 24, height: 24 };
        } else {
          throw new Error(`Step ${idx}: click requires ref, selector, query, or x/y.`);
        }
        const danger = isDangerousAction('browser_click', targetMeta, step);
        const hostAllowed = step.requireConfirm !== true && isDangerousHostAllowed(wc);
        if (danger.dangerous && !hostAllowed && (step.requireConfirm === true || cfg.confirmDangerousActions !== false)) {
          const doDeferredClick = async () => {
            highlightRectBriefly(wc, rect).catch(() => {});
            await dispatchMouseClick(wc, x, y, step.button || 'left', step.clickCount || 1, id);
            await sleep(50);
            return { clicked: true, winId: id, x, y, resolvedVia, stepIndex: idx };
          };
          const task = createTask('dangerous_confirm', {
            clientId: client.clientId,
            clientName: client.name,
            winId: id,
            summary: `确认危险操作：${danger.label}`,
          });
          const { approvalId, promise } = createApprovalPrompt({
            kind: 'dangerous',
            winId: id,
            client,
            reason: danger.reason,
            label: danger.label,
            taskId: task.id,
            onApproved: doDeferredClick,
          });
          task.onCancel = () => resolveApproval(approvalId, 'deny', { cancelledByClient: true });
          if (args.async === false || client.clientId === 'panvo_agent') {
            const outcome = await promise;
            if (!outcome?.approved) {
              throw new Error(outcome?.error || 'Dangerous action was denied or timed out.');
            }
            return { index: idx, action, ok: true, x, y, resolvedVia, confirmed: true };
          }
          return {
            __pauseForConfirm: {
              requiresConfirmation: true,
              status: 'pending',
              taskId: task.id,
              approvalId,
              winId: id,
              pausedAtStepIndex: idx,
              label: danger.label,
              reason: danger.reason,
              hint: 'Dangerous step in browser_batch paused for user confirmation. Poll browser_task_status with taskId.',
            },
          };
        }
        const blankLink = ((step.button || 'left') === 'left' && (step.clickCount || 1) === 1)
          ? await inspectBlankLinkAtPoint(wc, x, y, id)
          : null;
        highlightRectBriefly(wc, rect).catch(() => {});
        if (blankLink?.href) {
          const targetUrl = validateAiUrl(blankLink.href);
          const bounded = startBoundedLoadURL(wc, targetUrl, 10000, id, true);
          await bounded.waitPromise;
          return { index: idx, action, ok: true, x, y, resolvedVia, navigatedSameWindow: true, blankHref: blankLink.href };
        }
        await dispatchMouseClick(wc, x, y, step.button || 'left', step.clickCount || 1, id);
        return { index: idx, action, ok: true, x, y, resolvedVia };
      }
      if (action === 'type' || action === 'paste') {
        const text = String(step.text ?? '');
        if (step.ref) {
          const refEntry = lastSnapshots.get(id)?.refMap?.get(step.ref);
          if (!refEntry) throw new Error(`Step ${idx}: Element ref "${step.ref}" not found. Call browser_snapshot first.`);
          const dbg = await ensureDebugger(wc, id);
          await withAiFocusPreserved(wc, () => withAiCdpInputBypass(wc, () => focusRefNode(wc, (m, p) => dbg.sendCommand(m, p), refEntry)));
        } else if (step.selector) {
          const info = await resolveTargetByRefOrSelector(id, wc, null, step.selector);
          highlightRectBriefly(wc, info.rect).catch(() => {});
          await dispatchMouseClick(wc, info.x, info.y, 'left', 1, id);
        } else if (step.query) {
          const info = await resolveTargetByQuery(step.query, step.visibleOnly !== false, action, step.sensitive !== true && step.onError !== 'abort');
          highlightRectBriefly(wc, info.rect).catch(() => {});
          await dispatchMouseClick(wc, info.x, info.y, 'left', 1, id);
        }
        if (step.clear) await clearFocusedInput(wc, id);
        let writeInfo = {};
        if (text) {
          writeInfo = action === 'paste'
            ? await dispatchPasteText(wc, text, id)
            : await dispatchTypeText(wc, text, id, { byKey: step.byKey === true });
        }
        if (action === 'type' && step.submit) await dispatchKey(wc, 'Enter', [], id);
        return { index: idx, action, ok: true, length: text.length, ...writeInfo };
      }
      if (action === 'key') {
        if (!step.key) throw new Error(`Step ${idx}: key is required.`);
        await dispatchKey(wc, String(step.key), step.modifiers || [], id);
        return { index: idx, action, ok: true, key: step.key };
      }
      if (action === 'scroll') {
        ensureDrawerInteractionReady(t, wc);
        if ((step.ref || step.selector || step.query) && !step.deltaY && !step.deltaX && !step.to) {
          const info = step.query
            ? await resolveTargetByQuery(step.query)
            : await resolveTargetByRefOrSelector(id, wc, step.ref, step.selector);
          highlightRectBriefly(wc, info.rect).catch(() => {});
          return { index: idx, action, ok: true, scrolledTo: info.meta?.name || step.ref || step.selector || step.query };
        }
        const to = step.to || step.direction;
        const amt = Math.min(5000, Math.max(50, Number(step.amount) || 500));
        const dx = step.deltaX !== undefined ? Number(step.deltaX) : (to === 'right' ? amt : to === 'left' ? -amt : 0);
        const dy = step.deltaY !== undefined ? Number(step.deltaY) : (to === 'up' ? -amt : to === 'left' || to === 'right' ? 0 : amt);
        let scrollRes = null;
        if (to === 'top' || to === 'bottom' || (t?.aiLocation === 'drawer' && !t.aiRendering) || (t?.aiPip && !t?.humanTakeover)) {
          scrollRes = await scrollWindowOrContainerFallback(wc, id, dx, dy, to === 'top' || to === 'bottom' ? to : null);
        } else {
          const beforeState = await readScrollState(wc, id);
          const dbg = await ensureDebugger(wc, id);
          try {
            await withAiFocusPreserved(wc, () => withAiCdpInputBypass(wc, () => dbg.sendCommand('Input.dispatchMouseEvent', {
              type: 'mouseWheel',
              x: Math.max(10, Math.round((beforeState.width || 800) / 2)),
              y: Math.max(10, Math.round((beforeState.height || 600) / 2)),
              deltaX: dx,
              deltaY: dy,
            }), { allowWheel: true }));
          } catch { /* fallback below */ }
          await sleep(30);
          const afterState = await readScrollState(wc, id);
          if (afterState.x === beforeState.x && afterState.y === beforeState.y) {
            scrollRes = await scrollWindowOrContainerFallback(wc, id, dx, dy, null);
          } else {
            scrollRes = { ...afterState, moved: true };
          }
        }
        return {
          index: idx, action, ok: true,
          ...(scrollRes ? { moved: !!scrollRes.moved, position: { x: scrollRes.x, y: scrollRes.y }, atTop: !!scrollRes.atTop, atBottom: !!scrollRes.atBottom } : {}),
        };
      }
      if (action === 'wait') {
        if (step.waitForChange === true || step.waitForUrlChange === true) {
          const timeoutMs = Math.min(15000, Math.max(100, Number(step.timeoutMs) || 2000));
          const pollMs = 25;
          const startTs = Date.now();
          const baseUrl = lastChangeBaseline.url;
          const baseEpoch = lastChangeBaseline.epoch;
          while (Date.now() - startTs < timeoutMs) {
            if (wc.isDestroyed()) return { index: idx, action, ok: false, error: 'Window closed while waiting.' };
            getAiWin(id, { requireWrite: true, client });
            const curUrl = wc.getURL() || '';
            if (curUrl !== baseUrl) {
              return { index: idx, action, ok: true, matched: true, waitedMs: Date.now() - startTs, change: 'url' };
            }
            if (!step.waitForUrlChange && baseEpoch !== null) {
              const curEpoch = (await getDomEpoch(wc, 60))?.epoch ?? null;
              if (curEpoch !== null && curEpoch !== baseEpoch) {
                return { index: idx, action, ok: true, matched: true, waitedMs: Date.now() - startTs, change: 'dom' };
              }
            }
            await sleep(pollMs);
          }
          return { index: idx, action, ok: true, matched: false, waitedMs: Date.now() - startTs, timedOut: true };
        }
        if (step.ms !== undefined && !step.selector && !step.text && !step.urlIncludes) {
          const dur = Math.min(15000, Math.max(20, Number(step.ms) || 100));
          await sleep(dur);
          getAiWin(id, { requireWrite: true, client });
          return { index: idx, action, ok: true, waitedMs: dur };
        }
        const waitOut = await executeToolInner('browser_wait', { winId: id, selector: step.selector, text: step.text, urlIncludes: step.urlIncludes, timeoutMs: step.timeoutMs || 8000 }, client, false, perf);
        const parsed = waitOut?.content?.[0]?.text ? JSON.parse(waitOut.content[0].text) : { matched: true };
        return { index: idx, action, ok: true, ...parsed };
      }
      if (action === 'navigate') {
        if (!step.url) throw new Error(`Step ${idx}: navigate requires url.`);
        const targetUrl = validateAiUrl(step.url, { profileId: resolveClientProfileId(client, id), extraFolders: client?.extraWorkspaceFolders });
        const bounded = startBoundedLoadURL(wc, targetUrl, Math.min(15000, Math.max(500, Number(step.timeoutMs) || 10000)), id, true);
        if (isWinDestroyed(id, wc)) { bounded.ac.abort(); throw new Error(`Window #${id} closed while navigating.`); }
        const loadRes = await bounded.waitPromise;
        const finalUrl = wc.isDestroyed() ? targetUrl : wc.getURL();
        const loadFailed = loadRes?.reason === 'fail' || /^chrome-error:\/\//i.test(finalUrl);
        return { index: idx, action, ok: !loadFailed, url: finalUrl, ...(loadRes?.reason ? { loadReason: loadRes.reason } : {}), ...(loadFailed ? { loadFailed: true } : {}) };
      }
      throw new Error(`Step ${idx}: unsupported action "${action}".`);
    };

    let abortedSensitive = false;
    const runSingleFallback = async (fbStep, idx, reason, primaryStep = null) => {
      const safeFb = { ...fbStep };
      delete safeFb.fallback;
      const fbRes = await runOneStep(safeFb, idx);
      if (fbRes && fbRes.__pauseForConfirm) return fbRes;
      if (primaryStep && primaryStep.query && primaryStep.sensitive !== true && primaryStep.onError !== 'abort' && safeFb.selector && fbRes?.ok) {
        const fbUrl = wc.isDestroyed() ? '' : (wc.getURL() || '');
        if (fbUrl) {
          actionCache.recordSuccess(fbUrl, primaryStep.action || safeFb.action || 'click', primaryStep.query, {
            scope: cacheScope,
            selector: safeFb.selector,
            name: primaryStep.query,
          });
        }
      }
      return { ...fbRes, usedFallback: true, ...reason };
    };

    const batchEarlyReturn = await withAiFocusPreserved(wc, async () => {
      for (let i = 0; i < steps.length; i++) {
        const curStep = steps[i] || {};
        const isSensitive = curStep.sensitive === true;
        const forceAbort = isSensitive || curStep.onError === 'abort';
        const allowFallback = !forceAbort && curStep.fallback && typeof curStep.fallback === 'object';
        const nextStep = steps[i + 1];
        if (nextStep?.action === 'wait' && (nextStep.waitForChange === true || nextStep.waitForUrlChange === true)) {
          const curUrl = wc.isDestroyed() ? '' : (wc.getURL() || '');
          const curEpoch = nextStep.waitForUrlChange ? null : ((await getDomEpoch(wc, 60))?.epoch ?? null);
          lastChangeBaseline = { url: curUrl, epoch: curEpoch };
        }
        try {
          let stepRes = await runOneStep(curStep, i);
          if (stepRes && stepRes.__pauseForConfirm) {
            const pageChanges = await probePageChanges(wc, beforeUrl, beforeEpoch);
            return {
              content: [{
                type: 'text',
                text: JSON.stringify({
                  ...stepRes.__pauseForConfirm,
                  completedCount: results.length,
                  totalSteps: steps.length,
                  results,
                  pageChanges,
                }, null, 2),
              }],
            };
          }
          if (stepRes && stepRes.timedOut === true && allowFallback) {
            stepRes = await runSingleFallback(curStep.fallback, i, { primaryTimedOut: true, primaryAction: curStep.action }, curStep);
            if (stepRes && stepRes.__pauseForConfirm) {
              const pageChanges = await probePageChanges(wc, beforeUrl, beforeEpoch);
              return {
                content: [{
                  type: 'text',
                  text: JSON.stringify({
                    ...stepRes.__pauseForConfirm,
                    completedCount: results.length,
                    totalSteps: steps.length,
                    results,
                    pageChanges,
                  }, null, 2),
                }],
              };
            }
          } else if (stepRes && stepRes.timedOut === true && forceAbort) {
            const errMsg = `Step ${i} (${curStep.action}) timed out${isSensitive ? ' on sensitive step' : ''}.`;
            results.push({ ...stepRes, ok: false, error: errMsg, ...(isSensitive ? { abortedSensitiveStep: true } : {}) });
            failedAt = { index: i, error: errMsg };
            abortedSensitive = isSensitive;
            break;
          }
          results.push(stepRes);
        } catch (err) {
          const errMsg = String(err?.message || err);
          const isHardAbort = /^(PRIVACY_LOCKED|TOOL_DISABLED|TOOL_PERMISSION_DENIED|TOOL_PERMISSION_TIMEOUT|WINDOW_OWNED_BY_OTHER)/.test(errMsg);
          if (allowFallback && !isHardAbort) {
            try {
              const fbRes = await runSingleFallback(curStep.fallback, i, { primaryError: errMsg, primaryAction: curStep.action });
              if (fbRes && fbRes.__pauseForConfirm) {
                const pageChanges = await probePageChanges(wc, beforeUrl, beforeEpoch);
                return {
                  content: [{
                    type: 'text',
                    text: JSON.stringify({
                      ...fbRes.__pauseForConfirm,
                      completedCount: results.length,
                      totalSteps: steps.length,
                      results,
                      pageChanges,
                    }, null, 2),
                  }],
                };
              }
              results.push(fbRes);
            } catch (fbErr) {
              const fbMsg = String(fbErr?.message || fbErr);
              results.push({ index: i, action: curStep.action || '', ok: false, error: errMsg, fallbackError: fbMsg, usedFallback: true });
              failedAt = { index: i, error: `${errMsg} (fallback failed: ${fbMsg})` };
              const fbHardAbort = /^(PRIVACY_LOCKED|TOOL_DISABLED|TOOL_PERMISSION_DENIED|TOOL_PERMISSION_TIMEOUT|WINDOW_OWNED_BY_OTHER)/.test(fbMsg);
              if (fbHardAbort || stopOnError || forceAbort) break;
            }
          } else {
            results.push({ index: i, action: curStep.action || '', ok: false, error: errMsg, ...(isSensitive ? { abortedSensitiveStep: true } : {}) });
            failedAt = { index: i, error: errMsg };
            if (isSensitive) abortedSensitive = true;
            if (isHardAbort || forceAbort || stopOnError) break;
          }
        }
        if (stepDelayMs > 0 && i < steps.length - 1 && steps[i + 1]?.action !== 'wait') await sleep(stepDelayMs);
      }
      return null;
    });
    if (batchEarlyReturn) return batchEarlyReturn;

    const lockedAfter = isPrivacyLocked(id, wins.get(id));
    const pageChanges = lockedAfter ? { urlChanged: false } : await probePageChanges(wc, beforeUrl, beforeEpoch);
    const snapshot = (!lockedAfter && ((args.snapshotAfter === true && !failedAt) || abortedSensitive))
      ? await captureWindowSnapshot(id, args.snapshotOptions || { viewportOnly: true, interactiveOnly: true }, perf)
      : undefined;
    const completedCount = results.filter(r => r.ok).length;
    perf.batchSteps = steps.length;
    perf.completedSteps = completedCount;
    if (results.some(r => r && r.resolvedVia === 'semantic-heal')) perf.healed = true;
    return {
      content: [{
        type: 'text',
        text: JSON.stringify({
          ok: !failedAt,
          winId: id,
          completedCount,
          totalSteps: steps.length,
          ...(failedAt ? { failedStepIndex: failedAt.index, error: failedAt.error } : {}),
          ...(abortedSensitive ? { abortedSensitiveStep: true } : {}),
          results,
          url: (lockedAfter || wc.isDestroyed()) ? '' : wc.getURL(),
          pageChanges,
          ...(snapshot ? { snapshot } : {}),
        }, null, 2),
      }],
    };
  }

  return {
    extractStableSelectorAtPoint,
    verifyActionCacheEntry,
    runBatch,
  };
}

module.exports = { createMcpBatch };

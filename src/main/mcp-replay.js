// Panvo MCP — 操作录制与结构化回放引擎
const logger = require('./logger');
const { buildRecorderInjectScript, substituteVars } = require('./mcp-recorder');

function normRecUrl(u) {
  try {
    const p = new URL(String(u || ''));
    if (p.pathname.length > 1 && p.pathname.endsWith('/')) p.pathname = p.pathname.slice(0, -1);
    return p.href;
  } catch {
    return String(u || '').trim();
  }
}

function createMcpReplay({
  getConfig,
  saveStore,
  emitToRenderer,
  validateAiUrl,
  waitForPageLoad,
  cdpEval,
  dispatchMouseClick,
  dispatchKey,
  clearFocusedInput,
  ensureDebugger,
  sleep,
}) {
  const activeRecordings = new Map(); // winId -> { name, startedAt, steps, timer }

  function isRecording(id) {
    return activeRecordings.has(Number(id));
  }

  function stopWindowRecording(id) {
    const wid = Number(id);
    const rec = activeRecordings.get(wid);
    if (rec) {
      clearInterval(rec.timer);
      activeRecordings.delete(wid);
    }
  }

  function reinjectRecorder(id, wc) {
    if (!wc || wc.isDestroyed() || !activeRecordings.has(Number(id))) return;
    wc.executeJavaScript(buildRecorderInjectScript(), true)
      .catch(err => logger.debug('mcp-replay', 'Recorder reinject skipped', { winId: id, error: String(err?.message || err) }));
  }

  function onDidNavigateRecord(id, url) {
    const rec = activeRecordings.get(Number(id));
    if (!rec || !url || url.startsWith('about:')) return;
    const now = Date.now();
    const last = rec.steps[rec.steps.length - 1];
    const recentInteraction = last && (last.type === 'click' || last.type === 'key') && (now - (last.ts || 0) < 2500);
    const lastNav = [...rec.steps].reverse().find(s => s.type === 'navigate');
    if (!recentInteraction && (!lastNav || normRecUrl(lastNav.url) !== normRecUrl(url))) {
      rec.steps.push({ type: 'navigate', url, ts: now });
    }
  }

  async function startRecording(id, wc, args) {
    if (activeRecordings.has(id)) {
      return { recording: true, winId: id, name: activeRecordings.get(id).name, alreadyActive: true };
    }
    const recName = String(args.name || `rec_${Date.now()}`).trim().slice(0, 60);
    const startUrl = typeof wc.getURL === 'function' ? wc.getURL() : '';
    const rec = {
      name: recName,
      startedAt: Date.now(),
      steps: (startUrl && !startUrl.startsWith('about:')) ? [{ type: 'navigate', url: startUrl, ts: Date.now() }] : [],
      timer: null,
    };
    await wc.executeJavaScript(buildRecorderInjectScript(), true)
      .catch(err => logger.warn('mcp-replay', 'Failed to inject recorder script', { winId: id, error: String(err?.message || err) }));
    rec.timer = setInterval(async () => {
      if (wc.isDestroyed()) return;
      try {
        const evs = await wc.executeJavaScript('window.__panvoRecDrain ? window.__panvoRecDrain() : []', true);
        if (Array.isArray(evs) && evs.length) rec.steps.push(...evs);
      } catch (err) {
        logger.debug('mcp-replay', 'Recorder poll drain skipped', { winId: id, error: String(err?.message || err) });
      }
    }, 250);
    if (rec.timer.unref) rec.timer.unref();
    activeRecordings.set(id, rec);
    emitToRenderer({ type: 'recording-state', winId: id, recording: true, name: recName });
    return { recording: true, winId: id, name: recName };
  }

  async function stopRecording(id, wc, args) {
    const rec = activeRecordings.get(id);
    if (!rec) throw new Error(`Window #${id} is not currently recording.`);
    clearInterval(rec.timer);
    activeRecordings.delete(id);
    try {
      const tail = await wc.executeJavaScript('window.__panvoRecCleanup ? window.__panvoRecCleanup() : []', true);
      if (Array.isArray(tail) && tail.length) rec.steps.push(...tail);
    } catch (err) {
      logger.debug('mcp-replay', 'Recorder tail drain skipped', { winId: id, error: String(err?.message || err) });
    }
    // 按时间排序并去重（页面事件排空可能晚于主进程 did-navigate 到达）
    const indexed = rec.steps.map((st, idx) => ({ st, idx }));
    indexed.sort((a, b) => {
      const dt = (a.st.ts || 0) - (b.st.ts || 0);
      if (dt !== 0) return dt;
      if (a.idx === 0) return -1;
      if (b.idx === 0) return 1;
      const aNav = a.st.type === 'navigate';
      const bNav = b.st.type === 'navigate';
      if (aNav !== bNav) {
        const nav = aNav ? a.st : b.st;
        const other = aNav ? b.st : a.st;
        if (other.url && normRecUrl(other.url) !== normRecUrl(nav.url)) return aNav ? 1 : -1;
      }
      return a.idx - b.idx;
    });
    const cleaned = [];
    for (const { st } of indexed) {
      if (st.type === 'navigate') {
        const prev = cleaned[cleaned.length - 1];
        if (prev && prev.type === 'navigate' && normRecUrl(prev.url) === normRecUrl(st.url)) continue;
        if (prev && (prev.type === 'click' || prev.type === 'key') && Math.abs((st.ts || 0) - (prev.ts || 0)) < 2500) continue;
      }
      cleaned.push(st);
    }
    rec.steps = cleaned;
    const saveName = String(args.name || rec.name).trim().slice(0, 60);
    const cfg = getConfig();
    cfg.recordings[saveName] = { name: saveName, savedAt: Date.now(), steps: rec.steps };
    const rKeys = Object.keys(cfg.recordings);
    if (rKeys.length > 30) delete cfg.recordings[rKeys[0]];
    saveStore();
    emitToRenderer({ type: 'recording-state', winId: id, recording: false, name: saveName, stepCount: rec.steps.length });
    return { saved: true, name: saveName, stepCount: rec.steps.length, steps: rec.steps };
  }

  async function replayRecording(id, wc, args, opts = {}) {
    const cfg = getConfig();
    if (!args.name && !Array.isArray(args.steps)) {
      const list = Object.values(cfg.recordings || {}).map(r => ({ name: r.name, stepCount: r.steps?.length || 0, savedAt: r.savedAt }));
      return { content: [{ type: 'text', text: JSON.stringify({ recordings: list }, null, 2) }] };
    }
    const steps = Array.isArray(args.steps) ? args.steps : cfg.recordings?.[String(args.name)]?.steps;
    if (!Array.isArray(steps) || !steps.length) throw new Error(`Recording "${args.name}" not found or empty.`);
    const delayMs = Math.min(3000, Math.max(50, Number(args.stepDelayMs) || 350));
    const vars = args.variables || {};
    const executed = [];

    const buildResolveLocatorExpr = (loc) => `(() => {
      const loc = ${JSON.stringify(loc || {})};
      const esc = s => String(s).split('\\\\').join('\\\\\\\\').split('"').join('\\\\"');
      let el = null;
      if (loc.testId) el = document.querySelector('[data-testid="' + esc(loc.testId) + '"]');
      if (!el && loc.id) el = document.getElementById(String(loc.id));
      if (!el && loc.css) {
        try {
          const list = document.querySelectorAll(loc.css);
          const idx = Number.isInteger(loc.nth) && loc.nth >= 0 ? loc.nth : 0;
          el = list[idx] || list[0] || null;
        } catch {}
      }
      if (!el && loc.ariaLabel) el = document.querySelector('[aria-label="' + esc(loc.ariaLabel) + '"]');
      if (!el && loc.name) {
        if (loc.valueAttr !== undefined && loc.valueAttr !== null && loc.valueAttr !== '') {
          el = document.querySelector('[name="' + esc(loc.name) + '"][value="' + esc(loc.valueAttr) + '"]');
        }
        if (!el) {
          const list = document.querySelectorAll('[name="' + esc(loc.name) + '"]');
          const idx = Number.isInteger(loc.nth) && loc.nth >= 0 ? loc.nth : 0;
          el = list[idx] || list[0] || null;
        }
      }
      if (!el && loc.placeholder) el = document.querySelector('[placeholder="' + esc(loc.placeholder) + '"]');
      if (!el && loc.labelText) {
        const wantL = String(loc.labelText).replace(/\\s+/g, ' ').trim();
        for (const lb of document.querySelectorAll('label')) {
          if ((lb.innerText || '').replace(/\\s+/g, ' ').trim() === wantL) {
            if (lb.htmlFor) el = document.getElementById(lb.htmlFor);
            if (!el) el = lb.querySelector('input,textarea,select');
            if (el) break;
          }
        }
      }
      if (!el && loc.text) {
        const want = String(loc.text).replace(/\\s+/g, ' ').trim();
        const all = document.querySelectorAll('a,button,input,textarea,select,label,[role="button"],[role="link"],[role="tab"],[role="menuitem"]');
        for (const n of all) {
          if ((n.innerText || n.value || n.getAttribute('aria-label') || '').replace(/\\s+/g, ' ').trim() === want) { el = n; break; }
        }
        if (!el && want.length >= 2) {
          for (const n of all) {
            if ((n.innerText || n.value || '').replace(/\\s+/g, ' ').trim().includes(want)) { el = n; break; }
          }
        }
      }
      return el;
    })()`;

    const findLocatorPt = async (loc, waitTimeoutMs = 3000) => {
      const deadline = Date.now() + waitTimeoutMs;
      while (Date.now() <= deadline) {
        const pt = await cdpEval(wc, `(() => {
          const el = ${buildResolveLocatorExpr(loc)};
          if (!el) return null;
          el.scrollIntoView({ block: 'center', inline: 'center' });
          const r = el.getBoundingClientRect();
          if (r.width === 0 && r.height === 0) return null;
          const name = (el.getAttribute('aria-label') || el.innerText || el.value || '').trim().slice(0, 120);
          const role = (el.getAttribute('role') || el.tagName || '').toLowerCase();
          return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2), name, role };
        })()`, false, id);
        if (pt) return pt;
        await sleep(200);
      }
      return null;
    };

    const applySelectOrChange = async (loc, rawValue, checkedVal, waitTimeoutMs = 3000) => {
      const deadline = Date.now() + waitTimeoutMs;
      while (Date.now() <= deadline) {
        const res = await cdpEval(wc, `(() => {
          const el = ${buildResolveLocatorExpr(loc)};
          if (!el) return null;
          el.scrollIntoView({ block: 'center', inline: 'center' });
          const tag = (el.tagName || '').toLowerCase();
          const t = (el.type || '').toLowerCase();
          if (tag === 'input' && (t === 'checkbox' || t === 'radio')) {
            const want = ${typeof checkedVal === 'boolean' ? JSON.stringify(checkedVal) : 'true'};
            el.checked = want;
          } else {
            el.value = ${JSON.stringify(String(rawValue ?? ''))};
          }
          el.dispatchEvent(new Event('input', { bubbles: true }));
          el.dispatchEvent(new Event('change', { bubbles: true }));
          return { ok: true };
        })()`, false, id);
        if (res && res.ok) return true;
        await sleep(200);
      }
      return false;
    };

    let failedStep = null;
    for (let i = 0; i < steps.length; i++) {
      const st = steps[i];
      if (st.type === 'navigate' && st.url) {
        const u = validateAiUrl(substituteVars(st.url, vars));
        if (wc.getURL() !== u) {
          const loadP = waitForPageLoad(wc, 15000, null, id);
          await wc.loadURL(u).catch(err => {
            if (err?.code !== 'ERR_ABORTED') logger.debug('mcp-replay', 'Replay navigate error', { winId: id, url: u, error: String(err?.message || err) });
          });
          await loadP;
        }
        executed.push({ index: i, type: 'navigate', ok: true });
      } else if (st.type === 'click') {
        const pt = await findLocatorPt(st.locator);
        if (!pt) { failedStep = { index: i, type: 'click', ok: false, error: 'Element not found', locator: st.locator }; executed.push(failedStep); break; }
        if (typeof opts.confirmDangerousStep === 'function') {
          const allowed = await opts.confirmDangerousStep({ name: pt.name || st.locator?.text || st.locator?.ariaLabel || '', role: pt.role || 'button', url: wc.getURL?.() || '' });
          if (!allowed) {
            failedStep = { index: i, type: 'click', ok: false, error: 'Denied by user dangerous-action confirmation', locator: st.locator };
            executed.push(failedStep);
            break;
          }
        }
        await dispatchMouseClick(wc, pt.x, pt.y, 'left', 1, id);
        executed.push({ index: i, type: 'click', ok: true });
      } else if (st.type === 'type' || st.type === 'input') {
        const pt = await findLocatorPt(st.locator);
        if (!pt) { failedStep = { index: i, type: st.type, ok: false, error: 'Element not found', locator: st.locator }; executed.push(failedStep); break; }
        await dispatchMouseClick(wc, pt.x, pt.y, 'left', 1, id);
        await clearFocusedInput(wc, id);
        const val = substituteVars(String(st.value ?? st.text ?? ''), vars);
        const dbg = await ensureDebugger(wc, id);
        if (val) await dbg.sendCommand('Input.insertText', { text: val });
        executed.push({ index: i, type: st.type, ok: true });
      } else if (st.type === 'select' || st.type === 'change') {
        const val = substituteVars(String(st.value ?? ''), vars);
        const applied = await applySelectOrChange(st.locator, val, st.checked);
        if (!applied) { failedStep = { index: i, type: st.type, ok: false, error: 'Element not found', locator: st.locator }; executed.push(failedStep); break; }
        executed.push({ index: i, type: st.type, ok: true });
      } else if (st.type === 'key' && st.key) {
        await dispatchKey(wc, st.key, [], id);
        executed.push({ index: i, type: 'key', ok: true });
      } else {
        failedStep = { index: i, type: st.type || 'unknown', ok: false, error: `Unsupported step type: ${st.type}` };
        executed.push(failedStep);
        break;
      }
      await sleep(delayMs);
    }
    const completedSteps = executed.filter(e => e.ok).length;
    const ok = !failedStep && completedSteps === steps.length;
    return {
      ...(ok ? {} : { isError: true }),
      content: [{
        type: 'text',
        text: JSON.stringify({ ok, replayed: ok, completedSteps, totalSteps: steps.length, ...(failedStep ? { failedStep } : {}), executed }, null, 2),
      }],
    };
  }

  return {
    isRecording,
    stopWindowRecording,
    reinjectRecorder,
    onDidNavigateRecord,
    startRecording,
    stopRecording,
    replayRecording,
  };
}

module.exports = { createMcpReplay };

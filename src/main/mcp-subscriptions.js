// Panvo — MCP async task queue, page change subscriptions & SSE fan-out (extracted from mcp.js)

function createMcpSubscriptions({
  wins,
  LOCAL_HOST,
  getConfig,
  getRunningPort,
  getAiWin,
  resolveWinId,
  attachConsoleHook,
  ensureDebugger,
  buildMutationObserverScript,
  logger,
}) {
  const tasks = new Map();         // taskId -> { id, kind, status, clientId, clientName, winId, createdAt, updatedAt, result, error, waiters, onCancel }
  const subscriptions = new Map(); // subId -> { id, winId, clientId, events: Set, queue: [], waiters: [], domTimer }
  const sseClients = new Set();    // { res, clientId, isMaster, heartbeat }

  let taskSeq = 1;
  let subSeq = 1;

  // --- Async Task Queue ---
  function createTask(kind, meta = {}) {
    const id = 'task_' + (taskSeq++);
    const task = {
      id,
      kind,
      status: meta.status || 'pending',
      clientId: meta.clientId || 'default',
      clientName: meta.clientName || '主令牌',
      winId: meta.winId ?? null,
      summary: meta.summary || kind,
      createdAt: Date.now(),
      updatedAt: Date.now(),
      result: null,
      error: null,
      waiters: [],
      onCancel: meta.onCancel || null,
    };
    tasks.set(id, task);
    if (tasks.size > 200) {
      for (const [k, v] of tasks.entries()) {
        if (!['pending', 'running'].includes(v.status)) { tasks.delete(k); break; }
      }
    }
    return task;
  }

  function serializeTask(t) {
    if (!t) return null;
    return {
      taskId: t.id,
      kind: t.kind,
      status: t.status,
      winId: t.winId,
      clientName: t.clientName,
      summary: t.summary,
      createdAt: t.createdAt,
      updatedAt: t.updatedAt,
      result: t.result,
      error: t.error,
    };
  }

  function finishTask(taskId, status, result = null, error = null) {
    const t = tasks.get(taskId);
    if (!t || !['pending', 'running'].includes(t.status)) return;
    t.status = status;
    t.updatedAt = Date.now();
    t.result = result;
    t.error = error;
    const ws = t.waiters.splice(0, t.waiters.length);
    for (const fn of ws) {
      try { fn(t); } catch (err) { logger.debug('mcp', 'Task waiter callback error', { taskId, error: String(err?.message || err) }); }
    }
  }

  function waitTaskChange(task, waitMs = 0) {
    if (!task || !['pending', 'running'].includes(task.status) || !waitMs) {
      return Promise.resolve(task);
    }
    const ms = Math.min(15000, Math.max(50, Number(waitMs) || 0));
    return new Promise(resolve => {
      const timer = setTimeout(() => {
        const idx = task.waiters.indexOf(onDone);
        if (idx >= 0) task.waiters.splice(idx, 1);
        resolve(task);
      }, ms);
      const onDone = (t) => { clearTimeout(timer); resolve(t); };
      task.waiters.push(onDone);
    });
  }

  async function handleTaskStatus(args, client) {
    const canSeeTask = (t) => client.isMaster || !t.clientId || t.clientId === client.clientId;
    if (!args.taskId) {
      const recent = [...tasks.values()].filter(canSeeTask).slice(-20).map(serializeTask);
      return { content: [{ type: 'text', text: JSON.stringify({ tasks: recent }, null, 2) }] };
    }
    const task = tasks.get(String(args.taskId));
    if (!task || !canSeeTask(task)) throw new Error(`Task "${args.taskId}" not found.`);
    await waitTaskChange(task, args.waitMs || 0);
    return { content: [{ type: 'text', text: JSON.stringify(serializeTask(task), null, 2) }] };
  }

  function handleTaskCancel(args, client) {
    const task = tasks.get(String(args.taskId || ''));
    if (!task || (!client.isMaster && task.clientId && task.clientId !== client.clientId)) {
      throw new Error(`Task "${args.taskId}" not found.`);
    }
    if (['pending', 'running'].includes(task.status)) {
      try {
        if (typeof task.onCancel === 'function') task.onCancel();
      } catch (err) {
        logger.debug('mcp', 'Task onCancel hook error', { taskId: task.id, error: String(err?.message || err) });
      }
      finishTask(task.id, 'cancelled', null, 'Cancelled by AI client.');
    }
    return { content: [{ type: 'text', text: JSON.stringify(serializeTask(task), null, 2) }] };
  }

  // --- Page Change Subscriptions & SSE ---
  function publishPageEvent(winId, eventType, data = {}) {
    const winObj = wins.get(Number(winId));
    const ownerClientId = winObj?.aiOwnerClientId || null;
    const ev = {
      type: eventType,
      winId: Number(winId),
      alias: winObj?.aiAlias || null,
      ts: Date.now(),
      ...data,
    };
    for (const sub of subscriptions.values()) {
      if (sub.winId !== Number(winId) || (!sub.events.has('*') && !sub.events.has(eventType))) continue;
      sub.queue.push(ev);
      if (sub.queue.length > 200) sub.queue.shift();
      const ws = sub.waiters.splice(0, sub.waiters.length);
      for (const fn of ws) {
        try { fn(); } catch (err) { logger.debug('mcp', 'Subscription waiter error', { subId: sub.id, error: String(err?.message || err) }); }
      }
    }
    if (sseClients.size > 0) {
      const payload = `event: page-change\ndata: ${JSON.stringify(ev)}\n\n`;
      for (const sseClient of sseClients) {
        if (!sseClient.isMaster && ownerClientId && sseClient.clientId !== ownerClientId) continue;
        try { sseClient.res.write(payload); } catch { sseClients.delete(sseClient); /* disconnected SSE socket */ }
      }
    }
  }

  function hasDomSubscription(winId) {
    return [...subscriptions.values()].some(s => s.winId === winId && (s.events.has('dom') || s.events.has('*')));
  }

  function handleSubscribeChanges(args, client) {
    const action = args.action || 'subscribe';
    const canSeeSub = (s) => client.isMaster || !s.clientId || s.clientId === client.clientId;
    if (action === 'list') {
      const list = [...subscriptions.values()].filter(canSeeSub).map(s => ({ subId: s.id, winId: s.winId, events: [...s.events], queued: s.queue.length }));
      return { content: [{ type: 'text', text: JSON.stringify({ subscriptions: list }, null, 2) }] };
    }
    if (action === 'unsubscribe') {
      const sub = subscriptions.get(String(args.subId || ''));
      if (sub && !canSeeSub(sub)) throw new Error(`Subscription "${args.subId}" not found.`);
      if (sub) {
        if (sub.domTimer) clearInterval(sub.domTimer);
        subscriptions.delete(sub.id);
      }
      return { content: [{ type: 'text', text: JSON.stringify({ unsubscribed: !!sub, subId: args.subId }) }] };
    }
    const { id, wc } = getAiWin(args.winId, { client });
    attachConsoleHook(id, wc);
    const evs = new Set(Array.isArray(args.events) && args.events.length ? args.events : ['url', 'title', 'load', 'dom', 'console', 'network', 'download', 'takeover']);
    const subId = 'sub_' + (subSeq++);
    const sub = { id: subId, winId: id, clientId: client.clientId, events: evs, queue: [], waiters: [], domTimer: null };
    if (evs.has('network') || evs.has('*')) {
      ensureDebugger(wc, id).catch(err => logger.debug('mcp', 'Network subscription debugger attach skipped', { winId: id, error: String(err?.message || err) }));
    }
    if (evs.has('dom') || evs.has('*')) {
      wc.executeJavaScript(buildMutationObserverScript(), true)
        .catch(err => logger.debug('mcp', 'DOM observer inject skipped', { winId: id, error: String(err?.message || err) }));
      sub.domTimer = setInterval(async () => {
        if (wc.isDestroyed()) return;
        try {
          const delta = await wc.executeJavaScript('window.__panvoDomObsDrain ? window.__panvoDomObsDrain() : null', true);
          if (!delta) return;
          if (Array.isArray(delta.formEvents) && delta.formEvents.length) {
            for (const fe of delta.formEvents) {
              publishPageEvent(id, 'dom', {
                kind: fe.event === 'input' ? 'form_input' : 'form_change',
                target: fe.target,
                inputType: fe.inputType,
                ...(fe.checked !== undefined ? { checked: fe.checked } : { valueLen: fe.valueLen }),
                sample: fe.sample || '',
              });
            }
          }
          if (delta.count > 0) {
            const samples = Array.isArray(delta.samples) && delta.samples.length ? delta.samples : (delta.sample ? [delta.sample] : []);
            publishPageEvent(id, 'dom', { kind: 'mutation', mutationCount: delta.count, sample: delta.sample || '', samples });
          }
        } catch (err) {
          logger.debug('mcp', 'DOM observer poll skipped', { winId: id, error: String(err?.message || err) });
        }
      }, 400);
      if (sub.domTimer.unref) sub.domTimer.unref();
    }
    subscriptions.set(subId, sub);
    const port = getRunningPort() || getConfig().port;
    return { content: [{ type: 'text', text: JSON.stringify({ subId, winId: id, events: [...evs], sseEndpoint: `GET http://${LOCAL_HOST}:${port}/mcp` }, null, 2) }] };
  }

  async function handlePollEvents(args, client) {
    const subId = args.subId ? String(args.subId) : null;
    const winIdFilter = args.winId !== undefined ? resolveWinId(args.winId) : null;
    const canSeeSub = (s) => client.isMaster || !s.clientId || s.clientId === client.clientId;
    const targetSubs = subId
      ? (subscriptions.has(subId) && canSeeSub(subscriptions.get(subId)) ? [subscriptions.get(subId)] : [])
      : [...subscriptions.values()].filter(s => canSeeSub(s) && (winIdFilter === null || s.winId === winIdFilter));
    if (!targetSubs.length) {
      return { content: [{ type: 'text', text: JSON.stringify({ events: [], note: 'No matching active subscriptions.' }) }] };
    }
    const drain = () => {
      const out = [];
      for (const s of targetSubs) {
        if (s.queue.length) out.push(...s.queue.splice(0, s.queue.length));
      }
      return out;
    };
    let events = drain();
    const waitMs = Math.min(15000, Math.max(0, Number(args.waitMs) || 0));
    if (!events.length && waitMs > 0) {
      await new Promise(resolve => {
        const timer = setTimeout(() => { cleanup(); resolve(); }, waitMs);
        const onEv = () => { cleanup(); resolve(); };
        const cleanup = () => {
          clearTimeout(timer);
          for (const s of targetSubs) {
            const idx = s.waiters.indexOf(onEv);
            if (idx >= 0) s.waiters.splice(idx, 1);
          }
        };
        for (const s of targetSubs) s.waiters.push(onEv);
      });
      events = drain();
    }
    return { content: [{ type: 'text', text: JSON.stringify({ count: events.length, events }, null, 2) }] };
  }

  function clearWindowSubscriptions(winId) {
    const id = Number(winId);
    for (const [subId, sub] of subscriptions.entries()) {
      if (sub.winId === id) {
        if (sub.domTimer) clearInterval(sub.domTimer);
        subscriptions.delete(subId);
      }
    }
  }

  function addSseClient(entry) {
    sseClients.add(entry);
  }

  function removeSseClient(entry) {
    sseClients.delete(entry);
  }

  function closeAllSseClients() {
    for (const c of sseClients) {
      clearInterval(c.heartbeat);
      try { c.res.end(); } catch { /* SSE socket already closed */ }
    }
    sseClients.clear();
  }

  return {
    createTask,
    serializeTask,
    finishTask,
    waitTaskChange,
    handleTaskStatus,
    handleTaskCancel,
    publishPageEvent,
    hasDomSubscription,
    handleSubscribeChanges,
    handlePollEvents,
    clearWindowSubscriptions,
    addSseClient,
    removeSseClient,
    closeAllSseClients,
  };
}

module.exports = { createMcpSubscriptions };

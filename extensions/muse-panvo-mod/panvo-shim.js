// Panvo compatibility shim for Muse MV3 extension (modded copy)
// Stubs/adapts Chrome-only APIs that Electron does not natively implement so
// the background service worker and panel UI can initialize without crashing.
(function () {
  const c = globalThis.chrome;
  if (!c) return;

  const makeEvent = () => {
    const listeners = new Set();
    return {
      addListener(fn) { if (typeof fn === 'function') listeners.add(fn); },
      removeListener(fn) { listeners.delete(fn); },
      hasListener(fn) { return listeners.has(fn); },
      hasListeners() { return listeners.size > 0; },
      _emit(...args) { for (const fn of listeners) { try { fn(...args); } catch (e) { console.warn('[panvo-shim]', e); } } },
    };
  };

  // Keep prewarmed panel frames reported as visible so Muse mounts iframe.panel-frame
  // and completes handshake + Gateway attachment in the background during cold start.
  if (typeof document !== 'undefined') {
    try {
      Object.defineProperty(document, 'visibilityState', { get: () => 'visible', configurable: true });
      Object.defineProperty(document, 'hidden', { get: () => false, configurable: true });
    } catch {}
  }

  // Guard /api/hatch/extension-pairing in the MV3 Service Worker against slow/non-JSON fallback stalls:
  // 1) If production.museai.com returns a slow/non-JSON HTTP 200 HTML page, fail fast (503) instead
  //    of blocking Promise.all(rest) and poisoning connection state with pairing_http_200.
  // 2) If primary https://muse.ai/api/hatch/extension-pairing hits a cold-start timeout/non-JSON
  //    hiccup on attempt #1, retry once after 300ms (still respecting real 401 signedOut immediately).
  if (typeof document === 'undefined' && typeof globalThis.fetch === 'function') {
    const origFetch = globalThis.fetch.bind(globalThis);
    const makeTimedInit = (init, timeoutMs) => {
      const next = init && typeof init === 'object' ? { ...init } : {};
      if (typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function') {
        next.signal = AbortSignal.timeout(timeoutMs);
      }
      return next;
    };
    const isJsonResp = (resp) => {
      try {
        const ct = String(resp?.headers?.get?.('content-type') || '').toLowerCase();
        return ct.includes('application/json') || ct.includes('+json');
      } catch {
        return false;
      }
    };
    globalThis.fetch = async function panvoGuardedFetch(input, init) {
      const rawUrl = typeof input === 'string' ? input : String(input?.url || '');
      const method = String(init?.method || input?.method || 'GET').toUpperCase();
      if (method === 'POST' && /\/api\/hatch\/extension-pairing(?:\?|$)/i.test(rawUrl)) {
        const isPrimaryMuse = /^https:\/\/muse\.ai\//i.test(rawUrl);
        if (!isPrimaryMuse) {
          const resp = await origFetch(input, makeTimedInit(init, 2500));
          if (resp && resp.status === 401) return resp;
          if (resp && resp.ok && !isJsonResp(resp)) {
            try { resp.body?.cancel?.(); } catch {}
            return new Response('', { status: 503 });
          }
          return resp;
        }
        let lastErr = null;
        for (let attempt = 0; attempt < 2; attempt++) {
          if (attempt > 0) {
            await new Promise((r) => setTimeout(r, 300));
          }
          try {
            const resp = await origFetch(input, makeTimedInit(init, 6000));
            if (resp && resp.status === 401) return resp;
            if (resp && resp.ok && isJsonResp(resp)) return resp;
            if (resp && resp.ok && !isJsonResp(resp)) {
              try { resp.body?.cancel?.(); } catch {}
              if (attempt === 0) continue;
              return new Response('', { status: 503 });
            }
            if (resp && resp.status >= 500 && attempt === 0) {
              try { resp.body?.cancel?.(); } catch {}
              continue;
            }
            return resp;
          } catch (err) {
            lastErr = err;
            if (attempt === 0) continue;
          }
        }
        throw lastErr || new Error('pairing_fetch_failed');
      }
      return origFetch(input, init);
    };
  }

  // Persist 'muse.pairing' across Electron cold starts even when native chrome.storage.session is frozen/non-writable.
  // Exposes globalThis.__panvoPairing (used directly by background.js W/Xc/Zc) and also attempts to wrap
  // chrome.storage.session for compatibility.
  if (c.storage && c.storage.local && typeof c.storage.local.get === 'function') {
    const PAIR_KEY = 'muse.pairing';
    const PERSIST_KEY = '__panvo_muse_pairing_v1__';
    const PAIR_TTL_MS = 12 * 60 * 60 * 1000;
    const readPersistedPairing = async () => {
      try {
        const res = await c.storage.local.get(PERSIST_KEY);
        const entry = res && res[PERSIST_KEY];
        if (!entry || !entry.value || !entry.savedAt) return null;
        if (Date.now() - Number(entry.savedAt) > PAIR_TTL_MS) {
          c.storage.local.remove(PERSIST_KEY).catch?.(() => {});
          return null;
        }
        return entry.value;
      } catch {
        return null;
      }
    };
    const writePersistedPairing = async (val) => {
      try {
        if (val != null) {
          await c.storage.local.set({ [PERSIST_KEY]: { value: val, savedAt: Date.now() } });
        } else {
          await c.storage.local.remove(PERSIST_KEY);
        }
      } catch {}
    };
    globalThis.__panvoPairing = {
      async get() {
        try {
          if (c.storage.session && typeof c.storage.session.get === 'function') {
            const cur = await c.storage.session.get(PAIR_KEY);
            if (cur && cur[PAIR_KEY] != null) return cur[PAIR_KEY];
          }
        } catch {}
        const cached = await readPersistedPairing();
        if (cached != null) {
          try {
            if (c.storage.session && typeof c.storage.session.set === 'function') {
              await c.storage.session.set({ [PAIR_KEY]: cached });
            }
          } catch {}
        }
        return cached;
      },
      async set(val) {
        try {
          if (c.storage.session && typeof c.storage.session.set === 'function') {
            await c.storage.session.set({ [PAIR_KEY]: val });
          }
        } catch {}
        await writePersistedPairing(val);
      },
      async remove() {
        try {
          if (c.storage.session && typeof c.storage.session.remove === 'function') {
            await c.storage.session.remove(PAIR_KEY);
          }
        } catch {}
        await writePersistedPairing(null);
      },
    };
  }

  // storage.session fallback (backed by storage.local prefix so background & panel share state).
  // Because storage.local persists across Electron restarts, stamp each key with its write time
  // and purge/ignore entries older than the current Panvo boot timestamp (panvoBootAt) on cold start.
  if (c.storage && !c.storage.session) {
    const PREFIX = '__panvo_sess__:';
    const TS_PREFIX = '__panvo_sess_ts__:';
    const mem = new Map();
    const hasLocal = !!(c.storage.local && typeof c.storage.local.get === 'function');
    const localListeners = new Set();
    let panvoBootAt = 0;
    try {
      if (typeof location !== 'undefined' && location.search) {
        const rawBoot = Number(new URLSearchParams(location.search).get('panvoBootAt') || 0);
        if (Number.isFinite(rawBoot) && rawBoot > 0) panvoBootAt = rawBoot;
      }
    } catch {}
    // Keep 'muse.pairing' cached across cold starts so background.js skips the 1-4s HTTP
    // re-pairing round-trip on boot, while always purging ephemeral per-process session state.
    const EPHEMERAL_BOOT_KEYS = new Set(['muse.status', 'muse.panelIntent', 'muse.tabGrants']);
    const isStaleEntry = (key, val, writtenAt) => {
      if (key === 'muse.pairing') return false;
      const ts = Number(writtenAt) || 0;
      if (panvoBootAt > 0 && (EPHEMERAL_BOOT_KEYS.has(key) || ts > 0) && ts < panvoBootAt) return true;
      if (key === 'muse.panelIntent' && val && typeof val === 'object') {
        const intentTs = Number(val.ts) || ts;
        if (intentTs > 0 && Date.now() - intentTs > 30000) return true;
      }
      return false;
    };
    const stripPrefix = (changes) => {
      const out = {};
      let any = false;
      for (const [k, v] of Object.entries(changes || {})) {
        if (k.startsWith(PREFIX)) {
          out[k.slice(PREFIX.length)] = v;
          any = true;
        }
      }
      return any ? out : null;
    };
    if (c.storage.onChanged && typeof c.storage.onChanged.addListener === 'function') {
      const origAdd = c.storage.onChanged.addListener.bind(c.storage.onChanged);
      const origRemove = c.storage.onChanged.removeListener.bind(c.storage.onChanged);
      const wrappedMap = new Map();
      c.storage.onChanged.addListener = (fn) => {
        if (typeof fn !== 'function') return;
        localListeners.add(fn);
        const wrapped = (changes, area) => {
          if (area === 'local') {
            const sessChanges = stripPrefix(changes);
            if (sessChanges) fn(sessChanges, 'session');
          }
          fn(changes, area);
        };
        wrappedMap.set(fn, wrapped);
        origAdd(wrapped);
      };
      c.storage.onChanged.removeListener = (fn) => {
        localListeners.delete(fn);
        const w = wrappedMap.get(fn);
        if (w) {
          wrappedMap.delete(fn);
          origRemove(w);
        } else {
          origRemove(fn);
        }
      };
    }
    const emitSess = (changes) => {
      for (const fn of localListeners) {
        try { fn(changes, 'session'); } catch (e) { console.warn('[panvo-shim]', e); }
      }
    };
    if (hasLocal && panvoBootAt > 0) {
      Promise.resolve().then(async () => {
        try {
          const all = await c.storage.local.get(null);
          const staleRemove = [];
          for (const [k, v] of Object.entries(all || {})) {
            if (!k.startsWith(PREFIX)) continue;
            const rawKey = k.slice(PREFIX.length);
            const tsKey = TS_PREFIX + rawKey;
            if (isStaleEntry(rawKey, v, all[tsKey])) {
              staleRemove.push(k, tsKey);
            }
          }
          if (staleRemove.length) await c.storage.local.remove(staleRemove);
        } catch {}
      });
    }
    const area = {
      async get(keys) {
        if (hasLocal) {
          try {
            const wantAll = keys == null;
            const list = wantAll ? null : (typeof keys === 'string' ? [keys] : (Array.isArray(keys) ? keys : null));
            const defaults = (!wantAll && !list && typeof keys === 'object') ? keys : null;
            const out = {};
            if (wantAll) {
              const all = await c.storage.local.get(null);
              for (const [k, v] of Object.entries(all || {})) {
                if (!k.startsWith(PREFIX)) continue;
                const rawKey = k.slice(PREFIX.length);
                if (!isStaleEntry(rawKey, v, all[TS_PREFIX + rawKey])) out[rawKey] = v;
              }
              return out;
            }
            if (list) {
              const req = [];
              for (const k of list) req.push(PREFIX + k, TS_PREFIX + k);
              const res = await c.storage.local.get(req);
              for (const k of list) {
                const pk = PREFIX + k;
                if (Object.prototype.hasOwnProperty.call(res || {}, pk) && !isStaleEntry(k, res[pk], res[TS_PREFIX + k])) {
                  out[k] = res[pk];
                }
              }
              return out;
            }
            if (defaults) {
              const defKeys = Object.keys(defaults);
              const req = [];
              for (const k of defKeys) req.push(PREFIX + k, TS_PREFIX + k);
              const res = await c.storage.local.get(req);
              for (const k of defKeys) {
                const pk = PREFIX + k;
                const valid = Object.prototype.hasOwnProperty.call(res || {}, pk) && !isStaleEntry(k, res[pk], res[TS_PREFIX + k]);
                out[k] = valid ? res[pk] : defaults[k];
              }
              return out;
            }
          } catch {}
        }
        if (keys == null) return Object.fromEntries(mem.entries());
        const out = {};
        if (typeof keys === 'string') {
          if (mem.has(keys)) out[keys] = mem.get(keys);
        } else if (Array.isArray(keys)) {
          for (const k of keys) if (mem.has(k)) out[k] = mem.get(k);
        } else if (typeof keys === 'object') {
          for (const [k, def] of Object.entries(keys)) out[k] = mem.has(k) ? mem.get(k) : def;
        }
        return out;
      },
      async set(items) {
        if (!items || typeof items !== 'object') return;
        const prefixed = {};
        const changes = {};
        const now = Date.now();
        for (const [k, v] of Object.entries(items)) {
          changes[k] = { oldValue: mem.get(k), newValue: v };
          mem.set(k, v);
          prefixed[PREFIX + k] = v;
          prefixed[TS_PREFIX + k] = now;
        }
        if (hasLocal) {
          try { await c.storage.local.set(prefixed); return; } catch {}
        }
        emitSess(changes);
      },
      async remove(keys) {
        const list = Array.isArray(keys) ? keys : [keys];
        const changes = {};
        const rmKeys = [];
        for (const k of list) {
          if (mem.has(k)) changes[k] = { oldValue: mem.get(k) };
          mem.delete(k);
          rmKeys.push(PREFIX + k, TS_PREFIX + k);
        }
        if (hasLocal) {
          try { await c.storage.local.remove(rmKeys); return; } catch {}
        }
        if (Object.keys(changes).length) emitSess(changes);
      },
      async clear() {
        const memKeys = [...mem.keys()];
        mem.clear();
        if (hasLocal) {
          try {
            const all = await c.storage.local.get(null);
            const prefixed = Object.keys(all || {}).filter((k) => k.startsWith(PREFIX) || k.startsWith(TS_PREFIX));
            const merged = [...new Set([...prefixed, ...memKeys.flatMap((k) => [PREFIX + k, TS_PREFIX + k])])];
            if (merged.length) await c.storage.local.remove(merged);
            return;
          } catch {}
        }
        if (memKeys.length) {
          const changes = {};
          for (const k of memKeys) changes[k] = { oldValue: undefined };
          emitSess(changes);
        }
      },
    };
    c.storage.session = area;
  }

  // sidePanel -> action popup fallback
  if (!c.sidePanel) {
    c.sidePanel = {
      setPanelBehavior: async () => {},
      setOptions: async () => {},
      open: async () => { try { if (c.action?.openPopup) await c.action.openPopup(); } catch {} },
      getOptions: async () => ({ path: 'panel/index.html', enabled: true }),
    };
  }

  // tabGroups -> in-memory shim
  if (!c.tabGroups) {
    const groups = new Map();
    const onUpdated = makeEvent();
    const onRemoved = makeEvent();
    c.tabGroups = {
      TAB_GROUP_ID_NONE: -1,
      query: async () => [...groups.values()],
      get: async (id) => groups.get(id) || { id, windowId: -1, title: 'Panvo', color: 'grey', collapsed: false },
      update: async (id, props) => {
        const next = { id, windowId: -1, title: '', color: 'blue', collapsed: false, ...(groups.get(id) || {}), ...(props || {}) };
        groups.set(id, next);
        onUpdated._emit(next);
        return next;
      },
      onUpdated,
      onRemoved,
    };
  }

  // Route chrome.debugger through Panvo's MCP permission & audit bridge.
  // In renderer frames (panel/index.html), globalThis.__panvoExtCdp is injected directly by ext-bridge-preload.js.
  // In the MV3 service worker (background.js), frame preloads do not run, so relay calls through the open panel frame.
  const hasDirectCdp = !!globalThis.__panvoExtCdp;

  if (hasDirectCdp && c.runtime && c.runtime.onMessage && typeof c.runtime.onMessage.addListener === 'function') {
    const direct = globalThis.__panvoExtCdp;
    c.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
      if (!msg || msg.__panvoCdpRpc !== true) return false;
      const fn = direct[msg.op];
      if (typeof fn !== 'function') {
        sendResponse({ ok: false, error: `Unknown CDP bridge op: ${msg.op}` });
        return false;
      }
      Promise.resolve()
        .then(() => fn(...(Array.isArray(msg.args) ? msg.args : [])))
        .then((result) => sendResponse({ ok: true, result }))
        .catch((err) => sendResponse({ ok: false, error: String(err?.message || err) }));
      return true;
    });
    const emitToSw = (kind, data) => {
      try { c.runtime.sendMessage({ __panvoCdpEvt: true, kind, data })?.catch?.(() => {}); } catch {}
    };
    direct.onEvent((data) => emitToSw('event', data));
    direct.onDetach((data) => emitToSw('detach', data));

    // Keep MV3 Service Worker (background.js) alive in Electron past the 30s idle termination window,
    // and hold a reconnecting 'muse-ui' port so background.js keeps policy.wanted=true during cold-start
    // prewarm instead of sitting in conn='idle' until manual user interaction.
    if (typeof c.runtime.connect === 'function') {
      let keepAlivePort = null;
      let uiKeepAlivePort = null;
      let reconnectTimer = null;
      let uiReconnectTimer = null;
      let keepAliveTimer = null;
      let unloaded = false;
      const scheduleReconnect = (delayMs = 1500) => {
        if (unloaded || reconnectTimer) return;
        reconnectTimer = setTimeout(() => {
          reconnectTimer = null;
          connectKeepAlive();
        }, delayMs);
      };
      const scheduleUiReconnect = (delayMs = 800) => {
        if (unloaded || uiReconnectTimer) return;
        uiReconnectTimer = setTimeout(() => {
          uiReconnectTimer = null;
          connectUiKeepAlive();
        }, delayMs);
      };
      const connectKeepAlive = () => {
        if (unloaded || keepAlivePort) return;
        try {
          const port = c.runtime.connect({ name: 'panvo-sw-keepalive' });
          keepAlivePort = port;
          port.onDisconnect.addListener(() => {
            if (keepAlivePort === port) keepAlivePort = null;
            scheduleReconnect(1500);
          });
          port.postMessage({ type: 'ping', ts: Date.now() });
        } catch {
          keepAlivePort = null;
          scheduleReconnect(2000);
        }
      };
      const connectUiKeepAlive = () => {
        if (unloaded || uiKeepAlivePort) return;
        try {
          const port = c.runtime.connect({ name: 'muse-ui' });
          uiKeepAlivePort = port;
          port.onDisconnect.addListener(() => {
            if (uiKeepAlivePort === port) uiKeepAlivePort = null;
            scheduleUiReconnect(1000);
          });
        } catch {
          uiKeepAlivePort = null;
          scheduleUiReconnect(1500);
        }
      };
      connectKeepAlive();
      connectUiKeepAlive();
      keepAliveTimer = setInterval(() => {
        if (unloaded) return;
        if (!uiKeepAlivePort) connectUiKeepAlive();
        if (keepAlivePort) {
          try {
            keepAlivePort.postMessage({ type: 'ping', ts: Date.now() });
            return;
          } catch {
            keepAlivePort = null;
          }
        }
        connectKeepAlive();
        try {
          c.runtime.sendMessage({ __panvoSwPing: true }, () => { void c.runtime?.lastError; });
        } catch {}
      }, 20000);
      if (typeof globalThis.addEventListener === 'function') {
        globalThis.addEventListener('unload', () => {
          unloaded = true;
          if (reconnectTimer) { clearTimeout(reconnectTimer); reconnectTimer = null; }
          if (uiReconnectTimer) { clearTimeout(uiReconnectTimer); uiReconnectTimer = null; }
          if (keepAliveTimer) { clearInterval(keepAliveTimer); keepAliveTimer = null; }
          try { keepAlivePort?.disconnect?.(); } catch {}
          try { uiKeepAlivePort?.disconnect?.(); } catch {}
          keepAlivePort = null;
          uiKeepAlivePort = null;
        }, { once: true });
      }
    }
  } else if (!hasDirectCdp && c.runtime) {
    if (c.runtime.onConnect && typeof c.runtime.onConnect.addListener === 'function') {
      c.runtime.onConnect.addListener((port) => {
        if (!port || port.name !== 'panvo-sw-keepalive') return;
        port.onMessage.addListener((msg) => {
          if (msg && msg.type === 'ping') {
            try { port.postMessage({ type: 'pong', ts: Date.now() }); } catch {}
          }
        });
      });
    }
    if (c.runtime.onMessage && typeof c.runtime.onMessage.addListener === 'function') {
      c.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
        if (!msg || msg.__panvoSwPing !== true) return false;
        sendResponse({ ok: true, ts: Date.now() });
        return false;
      });
    }
  }

  if (!c.debugger || !c.debugger.sendCommand) {
    const onEvent = makeEvent();
    const onDetach = makeEvent();
    const callBridge = (op, args = []) => {
      if (hasDirectCdp) {
        return Promise.resolve(globalThis.__panvoExtCdp[op](...args));
      }
      if (c.runtime && typeof c.runtime.sendMessage === 'function') {
        const sendOnce = (retriesLeft) => new Promise((resolve, reject) => {
          const retryOrReject = (errMsg) => {
            if (retriesLeft > 0 && /Receiving end does not exist|message port closed|panel is not open/i.test(String(errMsg || ''))) {
              setTimeout(() => { sendOnce(retriesLeft - 1).then(resolve, reject); }, 200);
              return;
            }
            reject(new Error(errMsg));
          };
          try {
            c.runtime.sendMessage({ __panvoCdpRpc: true, op, args }, (resp) => {
              const le = c.runtime?.lastError;
              if (le) return retryOrReject(le.message || String(le));
              if (!resp) return retryOrReject('Panvo panel is not open to relay CDP bridge call');
              if (!resp.ok) return reject(new Error(resp.error || 'CDP bridge call failed'));
              resolve(resp.result);
            });
          } catch (err) {
            retryOrReject(err?.message || String(err));
          }
        });
        return sendOnce(1);
      }
      return Promise.reject(new Error('Panvo CDP bridge unavailable'));
    };

    if (hasDirectCdp) {
      globalThis.__panvoExtCdp.onEvent((data) => {
        if (data) onEvent._emit(data.source || {}, data.method || '', data.params);
      });
      globalThis.__panvoExtCdp.onDetach((data) => {
        if (data) onDetach._emit(data.source || {}, data.reason || 'target_closed');
      });
    } else if (c.runtime && c.runtime.onMessage && typeof c.runtime.onMessage.addListener === 'function') {
      c.runtime.onMessage.addListener((msg) => {
        if (!msg || msg.__panvoCdpEvt !== true || !msg.data) return false;
        if (msg.kind === 'event') {
          onEvent._emit(msg.data.source || {}, msg.data.method || '', msg.data.params);
        } else if (msg.kind === 'detach') {
          onDetach._emit(msg.data.source || {}, msg.data.reason || 'target_closed');
        }
        return false;
      });
    }

    const wrap = (promise, cb) => {
      if (typeof cb === 'function') {
        promise.then(
          (res) => {
            if (c.runtime) delete c.runtime.lastError;
            cb(res);
          },
          (err) => {
            if (c.runtime) c.runtime.lastError = { message: String(err?.message || err) };
            try { cb(undefined); } finally { if (c.runtime) delete c.runtime.lastError; }
          }
        );
        return undefined;
      }
      return promise;
    };
    c.debugger = {
      attach(target, requiredVersion, cb) {
        return wrap(callBridge('attach', [target, requiredVersion || '1.3']), cb);
      },
      detach(target, cb) {
        return wrap(callBridge('detach', [target]), cb);
      },
      getTargets(cb) {
        return wrap(callBridge('getTargets', []), cb);
      },
      sendCommand(target, method, commandParams, cb) {
        let params = commandParams;
        let callback = cb;
        if (typeof params === 'function') { callback = params; params = undefined; }
        return wrap(callBridge('sendCommand', [target, method, params || {}]), callback);
      },
      onEvent,
      onDetach,
    };
  }

  // tabs extra methods missing in electron-chrome-extensions
  if (c.tabs) {
    if (!c.tabs.group) c.tabs.group = async (opts = {}) => opts.groupId ?? 1;
    if (!c.tabs.ungroup) c.tabs.ungroup = async () => {};
    if (!c.tabs.discard) c.tabs.discard = async (tabId) => (c.tabs.get ? c.tabs.get(tabId) : undefined);
    if (!c.tabs.onReplaced) c.tabs.onReplaced = makeEvent();
    if (!c.tabs.onActivated) c.tabs.onActivated = makeEvent();
    if (!c.tabs.onCreated) c.tabs.onCreated = makeEvent();
    if (!c.tabs.onRemoved) c.tabs.onRemoved = makeEvent();
    if (!c.tabs.onUpdated) c.tabs.onUpdated = makeEvent();
  }

  // contextMenus shim
  if (!c.contextMenus) {
    const onClicked = makeEvent();
    c.contextMenus = {
      create: (_props, cb) => { cb?.(); return 'panvo-ctx'; },
      update: (_id, _props, cb) => { cb?.(); },
      removeAll: (cb) => { cb?.(); },
      onClicked,
    };
  }

  // declarativeNetRequest shim
  if (!c.declarativeNetRequest) {
    c.declarativeNetRequest = {
      ResourceType: { MAIN_FRAME: 'main_frame', SUB_FRAME: 'sub_frame', STYLESHEET: 'stylesheet', SCRIPT: 'script', IMAGE: 'image', FONT: 'font', OBJECT: 'object', XMLHTTPREQUEST: 'xmlhttprequest', PING: 'ping', MEDIA: 'media', WEBSOCKET: 'websocket', OTHER: 'other' },
      RuleActionType: { BLOCK: 'block', ALLOW: 'allow', REDIRECT: 'redirect', MODIFY_HEADERS: 'modifyHeaders', ALLOW_ALL_REQUESTS: 'allowAllRequests' },
      updateSessionRules: async () => {},
      getSessionRules: async () => [],
    };
  }

  // commands shim
  if (!c.commands) {
    c.commands = { onCommand: makeEvent(), getAll: async () => [] };
  }

  // management shim
  if (!c.management) {
    c.management = {
      getSelf: async () => ({
        id: c.runtime?.id || 'muse-panvo-mod',
        name: 'Muse (Panvo Mod)',
        version: c.runtime?.getManifest?.().version || '2.1.106',
        installType: 'development',
        enabled: true,
        mayDisable: true,
      }),
    };
  }

  // permissions shim
  if (!c.permissions) {
    c.permissions = {
      contains: async () => true,
      request: async () => true,
      remove: async () => false,
      getAll: async () => ({ permissions: [], origins: [] }),
      onAdded: makeEvent(),
      onRemoved: makeEvent(),
    };
  }

  // webNavigation shim
  if (!c.webNavigation) {
    c.webNavigation = {
      onBeforeNavigate: makeEvent(),
      onCommitted: makeEvent(),
      onCreatedNavigationTarget: makeEvent(),
      onErrorOccurred: makeEvent(),
    };
  }

  // action fallback
  if (!c.action) c.action = {};
  if (!c.action.setPopup) c.action.setPopup = async () => {};
  if (!c.action.openPopup) c.action.openPopup = async () => {};

  // runtime fallbacks
  if (c.runtime) {
    if (!c.runtime.onConnectExternal) c.runtime.onConnectExternal = makeEvent();
    if (!c.runtime.onInstalled) c.runtime.onInstalled = makeEvent();
    if (!c.runtime.onStartup) c.runtime.onStartup = makeEvent();
    if (!c.runtime.getPlatformInfo) {
      c.runtime.getPlatformInfo = async () => {
        const ua = (typeof navigator !== 'undefined' && navigator.userAgent) || '';
        const uaArch = (typeof navigator !== 'undefined' && navigator.userAgentData && navigator.userAgentData.architecture) || '';
        if (/Windows/i.test(ua)) {
          const isArm = /arm64|aarch64/i.test(ua) || /arm/i.test(uaArch);
          return { os: 'win', arch: isArm ? 'arm64' : 'x86-64', nacl_arch: isArm ? 'arm' : 'x86-64' };
        }
        if (/Linux/i.test(ua) && !/Android/i.test(ua)) {
          const isArm = /arm64|aarch64/i.test(ua) || /arm/i.test(uaArch);
          return { os: 'linux', arch: isArm ? 'arm64' : 'x86-64', nacl_arch: isArm ? 'arm' : 'x86-64' };
        }
        const isX86 = /x86/i.test(uaArch);
        return { os: 'mac', arch: isX86 ? 'x86-64' : 'arm64', nacl_arch: isX86 ? 'x86-64' : 'arm' };
      };
    }
    if (!c.runtime.connectNative) {
      c.runtime.connectNative = (name) => {
        console.warn('[panvo-shim] connectNative stubbed:', name);
        const onMessage = makeEvent();
        const onDisconnect = makeEvent();
        const port = {
          name,
          onMessage,
          onDisconnect,
          postMessage() {},
          disconnect() { onDisconnect._emit(port); },
        };
        setTimeout(() => {
          c.runtime.lastError = { message: `Native messaging host "${name}" is not supported in Panvo.` };
          onDisconnect._emit(port);
          delete c.runtime.lastError;
        }, 50);
        return port;
      };
    }
  }

  // Panvo mod (DOM only): strip `inert` from Muse's panel iframe so it remains interactive
  // even while the side_panel ready handshake has not flipped data-ready="true",
  // and adapt the shortcut hint badge on Windows without inline scripts (strict MV3 CSP).
  if (typeof document !== 'undefined' && typeof MutationObserver !== 'undefined') {
    const isWinUa = typeof navigator !== 'undefined' && /Windows/i.test(navigator.userAgent || '');
    const syncPlatformKbd = () => {
      if (!isWinUa) return;
      try {
        const kbd = document.querySelector('#panvo-muse-bar .kbd');
        if (kbd && kbd.textContent !== 'Alt+Shift+M') kbd.textContent = 'Alt+Shift+M';
      } catch {}
    };
    const unlockFrames = () => {
      try {
        for (const el of document.querySelectorAll('iframe.panel-frame[inert]')) {
          el.removeAttribute('inert');
        }
      } catch {}
      syncPlatformKbd();
    };
    const startObserver = () => {
      unlockFrames();
      const target = document.documentElement || document.body;
      if (!target) return;
      new MutationObserver(unlockFrames).observe(target, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ['inert', 'data-ready'],
      });
    };
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', startObserver, { once: true });
    else startObserver();
  }
})();

'use strict';
// Panvo Generic MV3 Extension Compatibility Preload
// Registered on both `service-worker` and `frame` contexts for chrome-extension://
// via Electron 35+ session.registerPreloadScript().
// Fills missing standard Chrome MV3 APIs in Electron without modifying any
// third-party extension source files on disk.

(() => {
  const isSw = typeof process !== 'undefined' && process.type === 'service-worker';
  const isExtFrame = typeof location !== 'undefined' && String(location.href || '').startsWith('chrome-extension://');
  if (!isSw && !isExtFrame) return;

  let electronMod = null;
  try {
    electronMod = require('electron') || null;
  } catch {}
  const ipcRenderer = electronMod?.ipcRenderer || null;
  const contextBridge = electronMod?.contextBridge || null;
  const webFrame = electronMod?.webFrame || null;

  const ALLOWED_INVOKE_CHANNELS = new Set([
    'ext:open-side-panel',
    'ext:session-storage',
    'ext:tabs-query',
    'ext:tabs-get',
    'ext:tabs-create',
    'ext:open-options',
    'ext:sw-lifecycle',
    'ext:scripting-exec',
    'ext:downloads-download',
    'ext:downloads-search',
    'ext:downloads-show',
    'ext:downloads-show-default-folder',
    'ext:downloads-open',
    'ext:downloads-cancel',
    'ext:downloads-erase',
    'ext:cdp-attach',
    'ext:cdp-detach',
    'ext:cdp-send-command',
    'ext:cdp-get-targets',
    'ext:commands-get-all',
  ]);

  function installMv3Compat(directBridge) {
    const bridge = directBridge || globalThis.__panvoMv3Bridge;
    if (!directBridge) {
      try { delete globalThis.__panvoMv3Bridge; } catch {}
    }
    if (!bridge || typeof bridge !== 'object') return;
    if (globalThis.__panvoMv3CompatInstalled) return;
    try {
      Object.defineProperty(globalThis, '__panvoMv3CompatInstalled', { value: true, configurable: false });
    } catch {
      globalThis.__panvoMv3CompatInstalled = true;
    }

    const isSwCtx = Boolean(bridge.isSw);
    const isExtFrameCtx = Boolean(bridge.isExtFrame);
    const hasInvoke = typeof bridge.invoke === 'function';
    const invoke = async (ch, ...args) => {
      if (!hasInvoke) throw new Error('IPC unavailable');
      const maxAttempts = isSwCtx ? 5 : 1;
      for (let attempt = 0; attempt < maxAttempts; attempt++) {
        try {
          return await bridge.invoke(ch, ...args);
        } catch (err) {
          const msg = String(err?.message || err || '');
          if (isSwCtx && attempt + 1 < maxAttempts && msg.includes('No handler registered')) {
            await new Promise((r) => setTimeout(r, 40 * (1 << attempt)));
            continue;
          }
          throw err;
        }
      }
      throw new Error('IPC unavailable');
    };

    const chromeObj = globalThis.chrome;
    if (!chromeObj || typeof chromeObj !== 'object') return;

    let liveUiLang = String(bridge.uiLang || '').trim();
    if (typeof bridge.onI18nUpdated === 'function') {
      try {
        bridge.onI18nUpdated((payload) => {
          const next = String(payload?.uiLanguage || '').trim();
          if (next) liveUiLang = next;
        });
      } catch {}
    }

    function makeEvent() {
      const listeners = new Set();
      return {
        addListener(fn) { if (typeof fn === 'function') listeners.add(fn); },
        removeListener(fn) { listeners.delete(fn); },
        hasListener(fn) { return listeners.has(fn); },
        hasListeners() { return listeners.size > 0; },
        _emit(...args) {
          for (const fn of [...listeners]) {
            try { fn(...args); } catch {}
          }
        },
      };
    }

    function invokeWithCb(promise, cb) {
      if (typeof cb === 'function') {
        promise.then(
          (res) => {
            try { if (chromeObj.runtime) delete chromeObj.runtime.lastError; } catch {}
            cb(res);
          },
          (err) => {
            try { if (chromeObj.runtime) chromeObj.runtime.lastError = { message: String(err?.message || err || 'Unknown error') }; } catch {}
            try { cb(undefined); } finally {
              try { if (chromeObj.runtime) delete chromeObj.runtime.lastError; } catch {}
            }
          }
        );
        return;
      }
      return promise;
    }

    function safeDefine(target, key, value) {
      if (!target || target[key]) return;
      try {
        Object.defineProperty(target, key, {
          value,
          configurable: true,
          writable: true,
          enumerable: true,
        });
      } catch {
        try { target[key] = value; } catch {}
      }
    }

    // Pitfall guard #1: Keep prewarmed/minimized side-panel frames reported as visible
    // so extensions mount their UI and complete handshakes during background prewarm.
    if (isExtFrameCtx && typeof document !== 'undefined') {
      try {
        Object.defineProperty(document, 'visibilityState', { get: () => 'visible', configurable: true });
        Object.defineProperty(document, 'hidden', { get: () => false, configurable: true });
      } catch {}
    }

    // 1. chrome.sidePanel -> Panvo host side-drawer
    if (!chromeObj.sidePanel) {
      const optionsByTab = new Map();
      let defaultOptions = { enabled: true };
      let panelBehavior = { openPanelOnActionClick: false };
      safeDefine(chromeObj, 'sidePanel', {
        setOptions(options, cb) {
          const opts = options && typeof options === 'object' ? { ...options } : {};
          if (opts.tabId != null) {
            optionsByTab.set(opts.tabId, { ...(optionsByTab.get(opts.tabId) || {}), ...opts });
          } else {
            defaultOptions = { ...defaultOptions, ...opts };
          }
          return invokeWithCb(Promise.resolve(), cb);
        },
        getOptions(options, cb) {
          const tabId = options && typeof options === 'object' ? options.tabId : undefined;
          const res = tabId != null
            ? { ...defaultOptions, ...(optionsByTab.get(tabId) || {}) }
            : { ...defaultOptions };
          return invokeWithCb(Promise.resolve(res), cb);
        },
        setPanelBehavior(behavior, cb) {
          if (behavior && typeof behavior === 'object') {
            panelBehavior = { ...panelBehavior, ...behavior };
          }
          return invokeWithCb(Promise.resolve(), cb);
        },
        getPanelBehavior(cb) {
          return invokeWithCb(Promise.resolve({ ...panelBehavior }), cb);
        },
        open(options, cb) {
          const extId = chromeObj.runtime?.id || '';
          const opts = options && typeof options === 'object' ? { ...options } : {};
          const tabOpts = opts.tabId != null ? (optionsByTab.get(opts.tabId) || {}) : {};
          const merged = { ...defaultOptions, ...tabOpts, ...opts };
          const p = hasInvoke
            ? invoke('ext:open-side-panel', extId, merged).catch(() => ({ ok: false }))
            : Promise.resolve({ ok: false });
          return invokeWithCb(p.then(() => undefined), cb);
        },
      });
    }

    // 2. chrome.tabGroups -> in-memory group manager
    if (!chromeObj.tabGroups) {
      const groups = new Map();
      let nextGroupId = 1;
      const onCreated = makeEvent();
      const onUpdated = makeEvent();
      const onRemoved = makeEvent();
      const onMoved = makeEvent();
      safeDefine(chromeObj, 'tabGroups', {
        TAB_GROUP_ID_NONE: -1,
        Color: {
          GREY: 'grey', BLUE: 'blue', RED: 'red', YELLOW: 'yellow',
          GREEN: 'green', PINK: 'pink', PURPLE: 'purple', CYAN: 'cyan', ORANGE: 'orange',
        },
        get(groupId, cb) {
          const g = groups.get(groupId);
          return invokeWithCb(g ? Promise.resolve({ ...g }) : Promise.reject(new Error(`No group with id: ${groupId}`)), cb);
        },
        query(queryInfo, cb) {
          const q = queryInfo && typeof queryInfo === 'object' ? queryInfo : {};
          const out = [...groups.values()].filter((g) => {
            if (q.collapsed !== undefined && g.collapsed !== q.collapsed) return false;
            if (q.color !== undefined && g.color !== q.color) return false;
            if (q.title !== undefined && g.title !== q.title) return false;
            if (q.windowId !== undefined && q.windowId !== -2 && g.windowId !== q.windowId) return false;
            return true;
          }).map((g) => ({ ...g }));
          return invokeWithCb(Promise.resolve(out), cb);
        },
        update(groupId, updateProperties, cb) {
          const existing = groups.get(groupId) || {
            id: groupId,
            collapsed: false,
            color: 'grey',
            title: '',
            windowId: 1,
          };
          const updated = { ...existing, ...(updateProperties || {}), id: groupId };
          const isNew = !groups.has(groupId);
          groups.set(groupId, updated);
          if (isNew) onCreated._emit({ ...updated });
          else onUpdated._emit({ ...updated });
          return invokeWithCb(Promise.resolve({ ...updated }), cb);
        },
        move(groupId, _moveProperties, cb) {
          const g = groups.get(groupId);
          if (g) onMoved._emit({ ...g });
          return invokeWithCb(Promise.resolve(g ? { ...g } : undefined), cb);
        },
        _allocGroup(windowId = 1) {
          const id = nextGroupId++;
          const g = { id, collapsed: false, color: 'blue', title: '', windowId };
          groups.set(id, g);
          onCreated._emit({ ...g });
          return id;
        },
        onCreated,
        onUpdated,
        onRemoved,
        onMoved,
      });
    }

    // Pitfall guard #2: chrome.tabs missing MV3 methods, events & HTTP(S) fallback in electron-chrome-extensions
    if (!chromeObj.tabs) {
      safeDefine(chromeObj, 'tabs', {});
    }
    if (chromeObj.tabs && typeof chromeObj.tabs === 'object') {
      const MUSE_EXT_ID = 'jnakhhjmpmoohbjgfccbccfoifnmbdjd';
      const resolveExtId = () => chromeObj.runtime?.id || (typeof location !== 'undefined' && location.protocol === 'chrome-extension:' ? location.hostname : '');
      const isMuseExt = () => String(resolveExtId() || '').toLowerCase() === MUSE_EXT_ID;
      const isHttpTab = (tab) => Boolean(tab && /^https?:\/\//i.test(String(tab.url || tab.pendingUrl || '')));
      const isExtPageTab = (tab) => Boolean(tab && /^chrome-extension:\/\//i.test(String(tab.url || tab.pendingUrl || '')));
      if (hasInvoke) {
        const origQuery = typeof chromeObj.tabs.query === 'function' ? chromeObj.tabs.query.bind(chromeObj.tabs) : null;
        const wrappedQuery = (queryInfo, cb) => {
          const q = queryInfo && typeof queryInfo === 'object' ? queryInfo : {};
          const run = async () => {
            const wantsNonHttp = typeof q.url === 'string'
              && !/^https?:\/\//i.test(q.url)
              && q.url !== '<all_urls>'
              && !q.url.startsWith('*://');
            if (!wantsNonHttp && !isMuseExt()) {
              const hostTabs = await invoke('ext:tabs-query', q).catch(() => null);
              if (Array.isArray(hostTabs) && hostTabs.length > 0) return hostTabs;
            }
            let nativeTabs = null;
            if (origQuery) {
              try {
                nativeTabs = await new Promise((resolve, reject) => {
                  let settled = false;
                  const done = (v) => { if (!settled) { settled = true; resolve(v); } };
                  const res = origQuery(q, (list) => {
                    const err = chromeObj.runtime?.lastError;
                    if (err) { settled = true; reject(new Error(err.message || 'tabs.query failed')); }
                    else done(Array.isArray(list) ? list : []);
                  });
                  if (res && typeof res.then === 'function') {
                    res.then(v => done(Array.isArray(v) ? v : []), reject);
                  }
                });
              } catch {
                nativeTabs = null;
              }
            }
            if (Array.isArray(nativeTabs) && nativeTabs.length > 0) {
              if (wantsNonHttp) return nativeTabs;
              const filtered = nativeTabs.filter(t => !isExtPageTab(t));
              if (filtered.some(isHttpTab)) return filtered;
            }
            const hostTabs = await invoke('ext:tabs-query', q).catch(() => null);
            if (Array.isArray(hostTabs) && hostTabs.length > 0) return hostTabs;
            return Array.isArray(nativeTabs)
              ? (wantsNonHttp ? nativeTabs : nativeTabs.filter(t => !isExtPageTab(t)))
              : [];
          };
          return invokeWithCb(run(), cb);
        };
        wrappedQuery.__panvoCompat = true;
        try {
          Object.defineProperty(chromeObj.tabs, 'query', { value: wrappedQuery, configurable: true, writable: true, enumerable: true });
        } catch {
          try { chromeObj.tabs.query = wrappedQuery; } catch {}
        }

        const origGet = typeof chromeObj.tabs.get === 'function' ? chromeObj.tabs.get.bind(chromeObj.tabs) : null;
        const wrappedGet = (tabId, cb) => {
          const run = async () => {
            if (!isMuseExt()) {
              const hostTab = await invoke('ext:tabs-get', tabId).catch(() => null);
              if (hostTab && typeof hostTab.id === 'number') return hostTab;
            }
            let nativeTab = null;
            if (origGet) {
              try {
                nativeTab = await new Promise((resolve, reject) => {
                  let settled = false;
                  const done = (v) => { if (!settled) { settled = true; resolve(v); } };
                  const res = origGet(tabId, (tab) => {
                    const err = chromeObj.runtime?.lastError;
                    if (err) { settled = true; reject(new Error(err.message || 'tabs.get failed')); }
                    else done(tab || null);
                  });
                  if (res && typeof res.then === 'function') {
                    res.then(v => done(v || null), reject);
                  }
                });
              } catch {
                nativeTab = null;
              }
            }
            if (isHttpTab(nativeTab)) return nativeTab;
            const hostTab = await invoke('ext:tabs-get', tabId).catch(() => null);
            if (hostTab && typeof hostTab.id === 'number') return hostTab;
            return nativeTab;
          };
          return invokeWithCb(run(), cb);
        };
        wrappedGet.__panvoCompat = true;
        try {
          Object.defineProperty(chromeObj.tabs, 'get', { value: wrappedGet, configurable: true, writable: true, enumerable: true });
        } catch {
          try { chromeObj.tabs.get = wrappedGet; } catch {}
        }

        const origCreate = typeof chromeObj.tabs.create === 'function' ? chromeObj.tabs.create.bind(chromeObj.tabs) : null;
        const wrappedCreate = (createProperties, cb) => {
          const props = createProperties && typeof createProperties === 'object' ? { ...createProperties } : {};
          const extId = resolveExtId();
          // Dispatch immediately on the first tick before any synchronous window.close() can tear down the popup frame.
          const directPromise = invoke('ext:tabs-create', {
            extId,
            url: props.url || '',
            active: props.active !== false,
          }).catch(() => null);
          const run = async () => {
            const hostRes = await directPromise;
            if (hostRes && hostRes.ok && hostRes.tab) return hostRes.tab;
            if (origCreate) {
              try {
                return await new Promise((resolve, reject) => {
                  let settled = false;
                  const tm = setTimeout(() => done(null), 500);
                  const done = (v) => { if (!settled) { settled = true; clearTimeout(tm); resolve(v); } };
                  const res = origCreate(props, (tab) => {
                    const err = chromeObj.runtime?.lastError;
                    if (err) { settled = true; clearTimeout(tm); reject(new Error(err.message || 'tabs.create failed')); }
                    else done(tab || null);
                  });
                  if (res && typeof res.then === 'function') {
                    res.then(v => done(v || null), (e) => { if (!settled) { settled = true; clearTimeout(tm); reject(e); } });
                  }
                });
              } catch {}
            }
            return null;
          };
          return invokeWithCb(run(), cb);
        };
        wrappedCreate.__panvoCompat = true;
        try {
          Object.defineProperty(chromeObj.tabs, 'create', { value: wrappedCreate, configurable: true, writable: true, enumerable: true });
        } catch {
          try { chromeObj.tabs.create = wrappedCreate; } catch {}
        }

        if (chromeObj.runtime && typeof chromeObj.runtime === 'object') {
          const origOpenOptions = typeof chromeObj.runtime.openOptionsPage === 'function'
            ? chromeObj.runtime.openOptionsPage.bind(chromeObj.runtime)
            : null;
          const wrappedOpenOptions = (cb) => {
            const extId = resolveExtId();
            // Dispatch immediately on the first tick so popup window.close() never aborts opening options.
            const directPromise = invoke('ext:open-options', extId).catch(() => null);
            const run = async () => {
              const hostRes = await directPromise;
              if (hostRes && hostRes.ok) return undefined;
              if (origOpenOptions) {
                try {
                  await new Promise((resolve, reject) => {
                    let settled = false;
                    const tm = setTimeout(() => done(false), 500);
                    const done = (v) => { if (!settled) { settled = true; clearTimeout(tm); resolve(v); } };
                    const out = origOpenOptions((v) => {
                      const err = chromeObj.runtime?.lastError;
                      if (err) { settled = true; clearTimeout(tm); reject(new Error(err.message || 'openOptionsPage failed')); }
                      else done(v);
                    });
                    if (out && typeof out.then === 'function') {
                      out.then(done, (e) => { if (!settled) { settled = true; clearTimeout(tm); reject(e); } });
                    }
                  });
                } catch {}
              }
              return undefined;
            };
            return invokeWithCb(run(), cb);
          };
          wrappedOpenOptions.__panvoCompat = true;
          try {
            Object.defineProperty(chromeObj.runtime, 'openOptionsPage', { value: wrappedOpenOptions, configurable: true, writable: true, enumerable: true });
          } catch {
            try { chromeObj.runtime.openOptionsPage = wrappedOpenOptions; } catch {}
          }
        }

        if (!chromeObj.windows) {
          safeDefine(chromeObj, 'windows', {});
        }
        if (chromeObj.windows && typeof chromeObj.windows === 'object') {
          const origWinCreate = typeof chromeObj.windows.create === 'function'
            ? chromeObj.windows.create.bind(chromeObj.windows)
            : null;
          const wrappedWinCreate = (createData, cb) => {
            let data = createData;
            let callback = cb;
            if (typeof data === 'function') { callback = data; data = {}; }
            const props = data && typeof data === 'object' ? { ...data } : {};
            const extId = resolveExtId();
            const urls = Array.isArray(props.url) ? props.url : (props.url ? [props.url] : ['about:blank']);
            const directPromises = urls.map((u, i) => invoke('ext:tabs-create', {
              extId,
              url: u,
              active: i === 0 && props.focused !== false,
            }).catch(() => null));
            const run = async () => {
              const results = await Promise.all(directPromises);
              const tabs = results.filter(r => r?.ok && r.tab).map(r => r.tab);
              if (tabs.length > 0) {
                return { id: tabs[0]?.windowId || 1, focused: props.focused !== false, type: props.type || 'normal', state: 'normal', tabs };
              }
              if (origWinCreate) {
                try {
                  return await new Promise((resolve, reject) => {
                    let settled = false;
                    const tm = setTimeout(() => done(null), 500);
                    const done = (v) => { if (!settled) { settled = true; clearTimeout(tm); resolve(v); } };
                    const res = origWinCreate(props, (win) => {
                      const err = chromeObj.runtime?.lastError;
                      if (err) { settled = true; clearTimeout(tm); reject(new Error(err.message || 'windows.create failed')); }
                      else done(win || null);
                    });
                    if (res && typeof res.then === 'function') {
                      res.then(v => done(v || null), (e) => { if (!settled) { settled = true; clearTimeout(tm); reject(e); } });
                    }
                  });
                } catch {}
              }
              return { id: 1, focused: props.focused !== false, type: props.type || 'normal', state: 'normal', tabs: [] };
            };
            return invokeWithCb(run(), callback);
          };
          wrappedWinCreate.__panvoCompat = true;
          try {
            Object.defineProperty(chromeObj.windows, 'create', { value: wrappedWinCreate, configurable: true, writable: true, enumerable: true });
          } catch {
            try { chromeObj.windows.create = wrappedWinCreate; } catch {}
          }
        }

        // Extension frame window.open(url) bypasses post-await Chromium popup blocker and opens directly in Panvo.
        if (isExtFrameCtx && typeof window !== 'undefined' && typeof window.open === 'function') {
          const origWinOpen = window.open.bind(window);
          const wrappedWinOpen = function (rawUrl, target, features) {
            const s = String(rawUrl || '').trim();
            if (s && s !== 'about:blank' && !s.startsWith('javascript:')) {
              try {
                const resolved = new URL(s, location.href).href;
                if (/^(?:https?:|chrome-extension:)\/\//i.test(resolved)) {
                  const extId = resolveExtId();
                  invoke('ext:tabs-create', { extId, url: resolved, active: true })
                    .then((res) => {
                      if (!res || !res.ok) {
                        try { origWinOpen(resolved, target || '_blank', features); } catch {}
                      }
                    })
                    .catch(() => {
                      try { origWinOpen(resolved, target || '_blank', features); } catch {}
                    });
                  return { closed: false, focus() {}, blur() {}, close() { this.closed = true; } };
                }
              } catch {}
            }
            return origWinOpen(rawUrl, target, features);
          };
          try {
            Object.defineProperty(window, 'open', { value: wrappedWinOpen, configurable: true, writable: true, enumerable: true });
          } catch {
            try { window.open = wrappedWinOpen; } catch {}
          }
        }
      }
      if (!chromeObj.tabs.group) {
        safeDefine(chromeObj.tabs, 'group', (opts, cb) => {
          const gid = opts?.groupId != null ? opts.groupId : (chromeObj.tabGroups?._allocGroup?.() ?? 1);
          return invokeWithCb(Promise.resolve(gid), cb);
        });
      }
      if (!chromeObj.tabs.ungroup) {
        safeDefine(chromeObj.tabs, 'ungroup', (_tabIds, cb) => invokeWithCb(Promise.resolve(), cb));
      }
      if (!chromeObj.tabs.discard) {
        safeDefine(chromeObj.tabs, 'discard', (tabId, cb) => {
          const p = typeof chromeObj.tabs.get === 'function'
            ? Promise.resolve(chromeObj.tabs.get(tabId)).catch(() => undefined)
            : Promise.resolve(undefined);
          return invokeWithCb(p, cb);
        });
      }
      for (const ev of ['onReplaced', 'onActivated', 'onCreated', 'onRemoved', 'onUpdated']) {
        if (!chromeObj.tabs[ev]) safeDefine(chromeObj.tabs, ev, makeEvent());
      }
    }

    // 2b. chrome.scripting -> IPC bridge to Panvo host (HTTP/HTTPS web pages only)
    if (!chromeObj.scripting && hasInvoke) {
      const regScripts = new Map();
      const runScripting = (op, injection) => {
        const inj = injection && typeof injection === 'object' ? injection : {};
        const payload = {
          op,
          extId: chromeObj.runtime?.id || '',
          world: inj.world || 'ISOLATED',
          target: inj.target && typeof inj.target === 'object'
            ? { tabId: inj.target.tabId, allFrames: Boolean(inj.target.allFrames) }
            : {},
          funcSource: typeof inj.func === 'function' ? inj.func.toString() : '',
          args: Array.isArray(inj.args) ? inj.args : [],
          files: Array.isArray(inj.files) ? inj.files : undefined,
          css: typeof inj.css === 'string' ? inj.css : undefined,
          code: typeof inj.code === 'string' ? inj.code : undefined,
        };
        return invoke('ext:scripting-exec', payload).then((res) => {
          if (!res || !res.ok) throw new Error(res?.error || `scripting.${op} failed`);
          return op === 'executeScript' ? (Array.isArray(res.results) ? res.results : []) : undefined;
        });
      };
      safeDefine(chromeObj, 'scripting', {
        executeScript(injection, cb) {
          return invokeWithCb(runScripting('executeScript', injection), cb);
        },
        insertCSS(injection, cb) {
          return invokeWithCb(runScripting('insertCSS', injection), cb);
        },
        removeCSS(injection, cb) {
          return invokeWithCb(runScripting('removeCSS', injection), cb);
        },
        registerContentScripts(scripts, cb) {
          for (const s of Array.isArray(scripts) ? scripts : []) {
            if (s && s.id) regScripts.set(s.id, { ...s });
          }
          return invokeWithCb(Promise.resolve(), cb);
        },
        unregisterContentScripts(filter, cb) {
          const ids = Array.isArray(filter?.ids) ? filter.ids : null;
          if (ids) { for (const id of ids) regScripts.delete(id); }
          else regScripts.clear();
          return invokeWithCb(Promise.resolve(), cb);
        },
        getRegisteredContentScripts(filter, cb) {
          let cbFn = cb;
          let flt = filter;
          if (typeof flt === 'function') { cbFn = flt; flt = null; }
          const ids = Array.isArray(flt?.ids) ? new Set(flt.ids) : null;
          const out = [...regScripts.values()].filter(s => !ids || ids.has(s.id));
          return invokeWithCb(Promise.resolve(out), cbFn);
        },
        updateContentScripts(scripts, cb) {
          for (const s of Array.isArray(scripts) ? scripts : []) {
            if (s && s.id) regScripts.set(s.id, { ...(regScripts.get(s.id) || {}), ...s });
          }
          return invokeWithCb(Promise.resolve(), cb);
        },
      });
    }

    // 3b. chrome.downloads -> real Panvo host download pipeline (supports http(s):, data:, blob:)
    if (hasInvoke) {
      const dlOnCreated = makeEvent();
      const dlOnChanged = makeEvent();
      const dlOnErased = makeEvent();
      const dlOnDeterminingFilename = makeEvent();
      try {
        bridge.onDownloadsEvent?.((evt) => {
          if (!evt || typeof evt !== 'object') return;
          if (evt.eventName === 'onCreated') dlOnCreated._emit(evt.payload);
          else if (evt.eventName === 'onChanged') dlOnChanged._emit(evt.payload);
          else if (evt.eventName === 'onErased') dlOnErased._emit(evt.payload);
        });
      } catch {}
      const bytesToBase64 = (uint8) => {
        const chunk = 8192;
        let bin = '';
        for (let i = 0; i < uint8.length; i += chunk) {
          bin += String.fromCharCode.apply(null, uint8.subarray(i, i + chunk));
        }
        return btoa(bin);
      };
      const realDownloadsApi = {
        download(options, cb) {
          const opts = options && typeof options === 'object' ? { ...options } : {};
          const extId = chromeObj.runtime?.id || (typeof location !== 'undefined' && location.protocol === 'chrome-extension:' ? location.hostname : '');
          const run = async () => {
            const payload = {
              extId,
              url: String(opts.url || ''),
              filename: opts.filename ? String(opts.filename) : '',
              saveAs: opts.saveAs,
              conflictAction: opts.conflictAction || 'uniquify',
            };
            if (payload.url.startsWith('blob:') && typeof fetch === 'function') {
              try {
                const resp = await fetch(payload.url);
                if (resp && resp.ok) {
                  const ab = await resp.arrayBuffer();
                  payload.blobBase64 = bytesToBase64(new Uint8Array(ab));
                  payload.mimeType = resp.headers?.get?.('content-type') || '';
                }
              } catch {
                // Cross-origin blob: URLs created in a content script / webpage are resolved by Panvo main process.
              }
            }
            const res = await invoke('ext:downloads-download', payload);
            if (!res || !res.ok || res.id == null) {
              throw new Error(res?.error || 'Download failed');
            }
            return res.id;
          };
          return invokeWithCb(run(), cb);
        },
        search(query, cb) {
          let q = query;
          let callback = cb;
          if (typeof q === 'function') { callback = q; q = {}; }
          const p = invoke('ext:downloads-search', q || {}).then(r => (r && Array.isArray(r.items) ? r.items : []));
          return invokeWithCb(p, callback);
        },
        show(downloadId) {
          invoke('ext:downloads-show', downloadId).catch(() => {});
        },
        showDefaultFolder() {
          invoke('ext:downloads-show-default-folder').catch(() => {});
        },
        open(downloadId) {
          invoke('ext:downloads-open', downloadId).catch(() => {});
        },
        cancel(downloadId, cb) {
          return invokeWithCb(invoke('ext:downloads-cancel', downloadId).then(() => undefined), cb);
        },
        erase(query, cb) {
          let q = query;
          let callback = cb;
          if (typeof q === 'function') { callback = q; q = {}; }
          const p = invoke('ext:downloads-erase', q || {}).then(r => (r && Array.isArray(r.ids) ? r.ids : []));
          return invokeWithCb(p, callback);
        },
        removeFile(_downloadId, cb) { return invokeWithCb(Promise.resolve(), cb); },
        pause(_downloadId, cb) { return invokeWithCb(Promise.resolve(), cb); },
        resume(_downloadId, cb) { return invokeWithCb(Promise.resolve(), cb); },
        acceptDanger(_downloadId, cb) { return invokeWithCb(Promise.resolve(), cb); },
        setUiOptions(_opts, cb) { return invokeWithCb(Promise.resolve(), cb); },
        getFileIcon(_downloadId, opts, cb) {
          const callback = typeof opts === 'function' ? opts : cb;
          return invokeWithCb(Promise.resolve(''), callback);
        },
        onCreated: dlOnCreated,
        onChanged: dlOnChanged,
        onErased: dlOnErased,
        onDeterminingFilename: dlOnDeterminingFilename,
      };
      globalThis.__panvoRealDownloadsInstalled = true;
      try {
        Object.defineProperty(chromeObj, 'downloads', {
          value: realDownloadsApi,
          configurable: true,
          writable: true,
          enumerable: true,
        });
      } catch {
        try { chromeObj.downloads = realDownloadsApi; } catch {}
      }
    }

    // 3. chrome.debugger -> direct IPC bridge to Panvo ext-mcp-bridge.js
    if (!chromeObj.debugger && hasInvoke) {
      const onEvent = makeEvent();
      const onDetach = makeEvent();
      try {
        bridge.onCdpEvent?.((payload) => {
          if (!payload) return;
          const source = payload.source && typeof payload.source === 'object'
            ? { ...payload.source }
            : { tabId: payload.tabId, ...(payload.sessionId ? { sessionId: payload.sessionId } : {}) };
          onEvent._emit(source, payload.method, payload.params || {});
        });
        bridge.onCdpDetach?.((payload) => {
          if (!payload) return;
          const source = payload.source && typeof payload.source === 'object'
            ? { ...payload.source }
            : { tabId: payload.tabId };
          onDetach._emit(source, payload.reason || 'target_closed');
        });
      } catch {}
      safeDefine(chromeObj, 'debugger', {
        attach(target, requiredVersion, cb) {
          const p = invoke('ext:cdp-attach', target, requiredVersion || '1.3').then(() => undefined);
          return invokeWithCb(p, cb);
        },
        detach(target, cb) {
          const p = invoke('ext:cdp-detach', target).then(() => undefined);
          return invokeWithCb(p, cb);
        },
        sendCommand(target, method, commandParams, cb) {
          let params = commandParams;
          let callback = cb;
          if (typeof params === 'function') {
            callback = params;
            params = {};
          }
          const p = invoke('ext:cdp-send-command', target, method, params || {});
          return invokeWithCb(p, callback);
        },
        getTargets(cb) {
          const p = invoke('ext:cdp-get-targets').catch(() => []);
          return invokeWithCb(p, cb);
        },
        onEvent,
        onDetach,
      });
    }

    // Pitfall guard #3: Shared chrome.storage.session across Service Worker <-> Panel frames
    // Backed by main-process per-extension in-memory Map (auto-cleared on Panvo restart),
    // broadcasting changes to both chrome.storage.session.onChanged and chrome.storage.onChanged.
    if (chromeObj.storage && !chromeObj.storage.session) {
      const extId = () => chromeObj.runtime?.id || (typeof location !== 'undefined' && location.protocol === 'chrome-extension:' ? location.hostname : '') || 'default';
      const originId = `${isSwCtx ? 'sw' : 'fr'}_${Math.random().toString(36).slice(2, 10)}`;
      const localMem = new Map();
      const onChanged = makeEvent();
      const topOnChangedListeners = new Set();
      if (chromeObj.storage.onChanged && typeof chromeObj.storage.onChanged.addListener === 'function') {
        const origTop = chromeObj.storage.onChanged;
        const origAdd = origTop.addListener.bind(origTop);
        const origRemove = typeof origTop.removeListener === 'function' ? origTop.removeListener.bind(origTop) : null;
        const origHas = typeof origTop.hasListener === 'function' ? origTop.hasListener.bind(origTop) : null;
        const origHasAny = typeof origTop.hasListeners === 'function' ? origTop.hasListeners.bind(origTop) : null;
        const wrappedTopOnChanged = {
          addListener(fn) {
            if (typeof fn !== 'function') return;
            topOnChangedListeners.add(fn);
            try { origAdd(fn); } catch {}
          },
          removeListener(fn) {
            topOnChangedListeners.delete(fn);
            if (origRemove) { try { origRemove(fn); } catch {} }
          },
          hasListener(fn) {
            return topOnChangedListeners.has(fn) || Boolean(origHas && origHas(fn));
          },
          hasListeners() {
            return topOnChangedListeners.size > 0 || Boolean(origHasAny && origHasAny());
          },
        };
        try {
          Object.defineProperty(chromeObj.storage, 'onChanged', {
            value: wrappedTopOnChanged,
            configurable: true,
            writable: true,
            enumerable: true,
          });
        } catch {
          try { chromeObj.storage.onChanged = wrappedTopOnChanged; } catch {}
        }
      } else if (!chromeObj.storage.onChanged) {
        safeDefine(chromeObj.storage, 'onChanged', {
          addListener(fn) { if (typeof fn === 'function') topOnChangedListeners.add(fn); },
          removeListener(fn) { topOnChangedListeners.delete(fn); },
          hasListener(fn) { return topOnChangedListeners.has(fn); },
          hasListeners() { return topOnChangedListeners.size > 0; },
        });
      }
      const emitSessionChanges = (changes) => {
        if (!changes || !Object.keys(changes).length) return;
        onChanged._emit(changes, 'session');
        for (const fn of [...topOnChangedListeners]) {
          try { fn(changes, 'session'); } catch {}
        }
      };
      try {
        bridge.onSessionStorageChanged?.((evt) => {
          if (!evt || typeof evt !== 'object') return;
          if (evt.originId && evt.originId === originId) return;
          if (evt.extId && String(evt.extId).toLowerCase() !== String(extId()).toLowerCase()) return;
          emitSessionChanges(evt.changes);
        });
      } catch {}
      safeDefine(chromeObj.storage, 'session', {
        get(keys, cb) {
          if (hasInvoke) {
            return invokeWithCb(
              invoke('ext:session-storage', { op: 'get', extId: extId(), keys }).catch(() => ({})),
              cb
            );
          }
          const res = {};
          if (keys == null) {
            for (const [k, v] of localMem.entries()) res[k] = v;
          } else if (typeof keys === 'string') {
            if (localMem.has(keys)) res[keys] = localMem.get(keys);
          } else if (Array.isArray(keys)) {
            for (const k of keys) if (localMem.has(k)) res[k] = localMem.get(k);
          } else if (typeof keys === 'object') {
            for (const [k, defVal] of Object.entries(keys)) res[k] = localMem.has(k) ? localMem.get(k) : defVal;
          }
          return invokeWithCb(Promise.resolve(res), cb);
        },
        set(items, cb) {
          if (hasInvoke) {
            return invokeWithCb(
              invoke('ext:session-storage', { op: 'set', extId: extId(), originId, items: items || {} }).then((changes) => {
                emitSessionChanges(changes);
              }),
              cb
            );
          }
          const changes = {};
          if (items && typeof items === 'object') {
            for (const [k, v] of Object.entries(items)) {
              changes[k] = { oldValue: localMem.get(k), newValue: v };
              localMem.set(k, v);
            }
            emitSessionChanges(changes);
          }
          return invokeWithCb(Promise.resolve(), cb);
        },
        remove(keys, cb) {
          if (hasInvoke) {
            return invokeWithCb(
              invoke('ext:session-storage', { op: 'remove', extId: extId(), originId, keys }).then((changes) => {
                emitSessionChanges(changes);
              }),
              cb
            );
          }
          const list = Array.isArray(keys) ? keys : [keys];
          const changes = {};
          for (const k of list) {
            if (localMem.has(k)) {
              changes[k] = { oldValue: localMem.get(k), newValue: undefined };
              localMem.delete(k);
            }
          }
          emitSessionChanges(changes);
          return invokeWithCb(Promise.resolve(), cb);
        },
        clear(cb) {
          if (hasInvoke) {
            return invokeWithCb(
              invoke('ext:session-storage', { op: 'clear', extId: extId(), originId }).then((changes) => {
                emitSessionChanges(changes);
              }),
              cb
            );
          }
          const changes = {};
          for (const [k, v] of localMem.entries()) changes[k] = { oldValue: v, newValue: undefined };
          localMem.clear();
          emitSessionChanges(changes);
          return invokeWithCb(Promise.resolve(), cb);
        },
        setAccessLevel(_opts, cb) {
          return invokeWithCb(Promise.resolve(), cb);
        },
        onChanged,
      });
    }

    // 5. chrome.contextMenus
    if (!chromeObj.contextMenus) {
      const items = new Map();
      const onClicked = makeEvent();
      safeDefine(chromeObj, 'contextMenus', {
        create(createProperties, cb) {
          const id = createProperties?.id || ('cm_' + Math.random().toString(36).slice(2, 10));
          items.set(id, { ...(createProperties || {}), id });
          if (typeof cb === 'function') queueMicrotask(() => cb());
          return id;
        },
        update(id, updateProperties, cb) {
          if (items.has(id)) items.set(id, { ...items.get(id), ...(updateProperties || {}) });
          return invokeWithCb(Promise.resolve(), cb);
        },
        remove(id, cb) {
          items.delete(id);
          return invokeWithCb(Promise.resolve(), cb);
        },
        removeAll(cb) {
          items.clear();
          return invokeWithCb(Promise.resolve(), cb);
        },
        onClicked,
      });
    }

    // 6. chrome.declarativeNetRequest
    if (!chromeObj.declarativeNetRequest) {
      const dynRules = new Map();
      const sesRules = new Map();
      const enabledRulesets = new Set();
      safeDefine(chromeObj, 'declarativeNetRequest', {
        ResourceType: {
          MAIN_FRAME: 'main_frame',
          SUB_FRAME: 'sub_frame',
          STYLESHEET: 'stylesheet',
          SCRIPT: 'script',
          IMAGE: 'image',
          FONT: 'font',
          OBJECT: 'object',
          XMLHTTPREQUEST: 'xmlhttprequest',
          PING: 'ping',
          CSP_REPORT: 'csp_report',
          MEDIA: 'media',
          WEBSOCKET: 'websocket',
          WEBTRANSPORT: 'webtransport',
          WEBBUNDLE: 'webbundle',
          OTHER: 'other',
        },
        RuleActionType: {
          BLOCK: 'block',
          REDIRECT: 'redirect',
          ALLOW: 'allow',
          UPGRADE_SCHEME: 'upgradeScheme',
          MODIFY_HEADERS: 'modifyHeaders',
          ALLOW_ALL_REQUESTS: 'allowAllRequests',
        },
        MAX_NUMBER_OF_DYNAMIC_AND_SESSION_RULES: 5000,
        MAX_NUMBER_OF_DYNAMIC_RULES: 30000,
        MAX_NUMBER_OF_SESSION_RULES: 5000,
        MAX_NUMBER_OF_REGEX_RULES: 1000,
        MAX_NUMBER_OF_STATIC_RULESETS: 100,
        MAX_NUMBER_OF_ENABLED_STATIC_RULESETS: 50,
        GUARANTEED_MINIMUM_STATIC_RULES: 30000,
        updateDynamicRules(opts, cb) {
          for (const id of opts?.removeRuleIds || []) dynRules.delete(id);
          for (const r of opts?.addRules || []) if (r && r.id != null) dynRules.set(r.id, r);
          return invokeWithCb(Promise.resolve(), cb);
        },
        getDynamicRules(cb) {
          return invokeWithCb(Promise.resolve([...dynRules.values()]), cb);
        },
        updateSessionRules(opts, cb) {
          for (const id of opts?.removeRuleIds || []) sesRules.delete(id);
          for (const r of opts?.addRules || []) if (r && r.id != null) sesRules.set(r.id, r);
          return invokeWithCb(Promise.resolve(), cb);
        },
        getSessionRules(cb) {
          return invokeWithCb(Promise.resolve([...sesRules.values()]), cb);
        },
        updateEnabledRulesets(opts, cb) {
          for (const id of opts?.disableRulesetIds || []) enabledRulesets.delete(id);
          for (const id of opts?.enableRulesetIds || []) enabledRulesets.add(id);
          return invokeWithCb(Promise.resolve(), cb);
        },
        getEnabledRulesets(cb) {
          return invokeWithCb(Promise.resolve([...enabledRulesets]), cb);
        },
        getAvailableStaticRuleCount(cb) {
          return invokeWithCb(Promise.resolve(30000), cb);
        },
        setExtensionActionOptions(_opts, cb) {
          return invokeWithCb(Promise.resolve(), cb);
        },
        testMatchOutcome(_req, cb) {
          return invokeWithCb(Promise.resolve({ matchedRules: [] }), cb);
        },
        isRegexSupported(regexOptions, cb) {
          let isSupported = true;
          try { new RegExp(regexOptions?.regex || ''); } catch { isSupported = false; }
          return invokeWithCb(Promise.resolve({ isSupported }), cb);
        },
        onRuleMatchedDebug: makeEvent(),
      });
    }

    // 7. chrome.commands
    if (!chromeObj.commands) {
      const onCommandEvt = makeEvent();
      if (typeof bridge.onCommandTriggered === 'function') {
        bridge.onCommandTriggered((payload) => {
          const myId = chromeObj.runtime?.id || '';
          if (!payload || !payload.command) return;
          if (payload.extId && myId && payload.extId !== myId) return;
          try { onCommandEvt.dispatch(payload.command, payload.tab || undefined); } catch {}
        });
      }
      safeDefine(chromeObj, 'commands', {
        getAll(cb) {
          const extId = chromeObj.runtime?.id || '';
          if (typeof bridge.invoke === 'function' && extId) {
            return invokeWithCb(bridge.invoke('ext:commands-get-all', extId).catch(() => []), cb);
          }
          return invokeWithCb(Promise.resolve([]), cb);
        },
        onCommand: onCommandEvt,
      });
    }

    // 8. chrome.management
    if (!chromeObj.management) {
      safeDefine(chromeObj, 'management', {
        getSelf(cb) {
          const m = chromeObj.runtime?.getManifest?.() || {};
          return invokeWithCb(Promise.resolve({
            id: chromeObj.runtime?.id || '',
            name: m.name || '',
            version: m.version || '',
            enabled: true,
            installType: 'normal',
            type: 'extension',
          }), cb);
        },
        getAll(cb) { return invokeWithCb(Promise.resolve([]), cb); },
        get(_id, cb) { return invokeWithCb(Promise.resolve(null), cb); },
        setEnabled(_id, _enabled, cb) { return invokeWithCb(Promise.resolve(), cb); },
        onEnabled: makeEvent(),
        onDisabled: makeEvent(),
        onInstalled: makeEvent(),
        onUninstalled: makeEvent(),
      });
    }

    // 9. chrome.permissions
    if (!chromeObj.permissions) {
      safeDefine(chromeObj, 'permissions', {
        contains(_perms, cb) { return invokeWithCb(Promise.resolve(true), cb); },
        getAll(cb) {
          const m = chromeObj.runtime?.getManifest?.() || {};
          return invokeWithCb(Promise.resolve({
            permissions: Array.isArray(m.permissions) ? m.permissions : [],
            origins: Array.isArray(m.host_permissions) ? m.host_permissions : [],
          }), cb);
        },
        request(_perms, cb) { return invokeWithCb(Promise.resolve(true), cb); },
        remove(_perms, cb) { return invokeWithCb(Promise.resolve(true), cb); },
        onAdded: makeEvent(),
        onRemoved: makeEvent(),
      });
    }

    // 10. chrome.webNavigation
    if (!chromeObj.webNavigation) {
      safeDefine(chromeObj, 'webNavigation', {
        getFrame(_details, cb) { return invokeWithCb(Promise.resolve(null), cb); },
        getAllFrames(_details, cb) { return invokeWithCb(Promise.resolve([]), cb); },
        onBeforeNavigate: makeEvent(),
        onCommitted: makeEvent(),
        onDOMContentLoaded: makeEvent(),
        onCompleted: makeEvent(),
        onErrorOccurred: makeEvent(),
        onHistoryStateUpdated: makeEvent(),
        onReferenceFragmentUpdated: makeEvent(),
        onCreatedNavigationTarget: makeEvent(),
      });
    }

    // 11. chrome.action safe fallback
    if (!chromeObj.action) {
      let popup = '';
      safeDefine(chromeObj, 'action', {
        setBadgeText(_details, cb) { return invokeWithCb(Promise.resolve(), cb); },
        setBadgeBackgroundColor(_details, cb) { return invokeWithCb(Promise.resolve(), cb); },
        setTitle(_details, cb) { return invokeWithCb(Promise.resolve(), cb); },
        setIcon(_details, cb) { return invokeWithCb(Promise.resolve(), cb); },
        setPopup(details, cb) { popup = details?.popup || ''; return invokeWithCb(Promise.resolve(), cb); },
        getPopup(_details, cb) { return invokeWithCb(Promise.resolve(popup), cb); },
        openPopup(cb) { return invokeWithCb(Promise.resolve(), cb); },
        onClicked: makeEvent(),
      });
    }

    // 12. chrome.i18n language alignment with Panvo UI language
    // When electron-chrome-extensions already injected its dynamic crx-i18n-bundle
    // (which tracks PANVO_UI_LANG + crx-i18n-updated live), keep it intact.
    if (!(globalThis.__cayoCrxMainWorldInjected && chromeObj.i18n && typeof chromeObj.i18n.getUILanguage === 'function')) {
      const origNavLang = typeof navigator !== 'undefined' ? String(navigator.language || '').trim() : '';
      let cachedI18nBundle = null;
      if (typeof bridge.onI18nUpdated === 'function') {
        try { bridge.onI18nUpdated(() => { cachedI18nBundle = null; }); } catch {}
      }
      const ensureLocalesBundle = () => {
        if (cachedI18nBundle) return cachedI18nBundle;
        const extId = chromeObj.runtime?.id || (typeof location !== 'undefined' && location.protocol === 'chrome-extension:' ? location.hostname : '');
        if (extId && typeof bridge.getI18nBundle === 'function') {
          try {
            const b = bridge.getI18nBundle(extId);
            if (b && typeof b === 'object') {
              cachedI18nBundle = b;
              return cachedI18nBundle;
            }
          } catch {}
        }
        return null;
      };
      const formatI18nEntry = (entry, subs) => {
        if (!entry || typeof entry.message !== 'string') return '';
        let text = entry.message;
        const arr = Array.isArray(subs) ? subs : (typeof subs !== 'undefined' ? [subs] : []);
        if (entry.placeholders && typeof entry.placeholders === 'object') {
          for (const [pKey, pDef] of Object.entries(entry.placeholders)) {
            let val = String(pDef?.content ?? '');
            val = val.replace(/\$(\d+)/g, (_, idx) => String(arr[Number(idx) - 1] ?? ''));
            text = text.replace(new RegExp('\\$' + pKey.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\$', 'gi'), val);
          }
        }
        text = text.replace(/\$(\d+)/g, (_, idx) => String(arr[Number(idx) - 1] ?? ''));
        return text.replace(/\$\$/g, '$');
      };
      const resolveUiLang = () => {
        const dynamicEnv = typeof bridge.readEnvLang === 'function' ? String(bridge.readEnvLang() || '').trim() : '';
        const envLang = dynamicEnv || liveUiLang || ensureLocalesBundle()?.uiLanguage || '';
        const navLang = origNavLang;
        const raw = (envLang || navLang || 'zh-CN').toLowerCase();
        if (raw === 'zh-tw' || raw === 'zh_tw' || raw === 'zh-hant' || raw === 'zh-hk' || raw === 'zh-mo') return 'zh-TW';
        if (raw === 'en' || raw.startsWith('en-') || raw.startsWith('en_')) return 'en-US';
        if (raw.startsWith('zh')) return 'zh-CN';
        return envLang || navLang || 'zh-CN';
      };
      const buildAcceptLangs = () => {
        const primary = resolveUiLang();
        const base = primary.split('-')[0];
        if (primary === 'zh-TW') return ['zh-TW', 'zh', 'en-US', 'en'];
        if (primary === 'en-US') return ['en-US', 'en'];
        return [...new Set([primary, base, 'en-US', 'en'].filter(Boolean))];
      };
      const origGetMessage = typeof chromeObj.i18n?.getMessage === 'function'
        ? chromeObj.i18n.getMessage.bind(chromeObj.i18n)
        : null;
      const getMessageImpl = (messageName, substitutions) => {
        const key = String(messageName || '');
        const low = key.toLowerCase();
        const primary = resolveUiLang();
        if (low === '@@ui_locale') return primary.replace('-', '_');
        if (low === '@@extension_id') return chromeObj.runtime?.id || '';
        const b = ensureLocalesBundle();
        const entry = b?.messages?.[low];
        if (entry) return formatI18nEntry(entry, substitutions);
        return origGetMessage ? origGetMessage(messageName, substitutions) : '';
      };
      if (!chromeObj.i18n) {
        safeDefine(chromeObj, 'i18n', {
          getUILanguage() { return resolveUiLang(); },
          getAcceptLanguages(cb) { return invokeWithCb(Promise.resolve(buildAcceptLangs()), cb); },
          getMessage: getMessageImpl,
        });
      } else if (typeof chromeObj.i18n === 'object') {
        try {
          Object.defineProperty(chromeObj.i18n, 'getUILanguage', {
            value: () => resolveUiLang(),
            configurable: true,
            writable: true,
            enumerable: true,
          });
        } catch {}
        try {
          Object.defineProperty(chromeObj.i18n, 'getAcceptLanguages', {
            value: (cb) => invokeWithCb(Promise.resolve(buildAcceptLangs()), cb),
            configurable: true,
            writable: true,
            enumerable: true,
          });
        } catch {}
        try {
          Object.defineProperty(chromeObj.i18n, 'getMessage', {
            value: getMessageImpl,
            configurable: true,
            writable: true,
            enumerable: true,
          });
        } catch {}
      }
      if (typeof navigator !== 'undefined') {
        try {
          Object.defineProperty(navigator, 'language', { get: () => resolveUiLang(), configurable: true });
        } catch {}
        try {
          Object.defineProperty(navigator, 'languages', { get: () => Object.freeze(buildAcceptLangs()), configurable: true });
        } catch {}
      }
    } else if (isExtFrameCtx && typeof navigator !== 'undefined') {
      try {
        const readLiveLang = () => String(
          (typeof bridge.readEnvLang === 'function' ? bridge.readEnvLang() : '')
          || liveUiLang
          || (typeof chromeObj.i18n?.getUILanguage === 'function' ? chromeObj.i18n.getUILanguage() : '')
          || 'zh-CN'
        ).trim();
        const buildLangs = () => {
          const p = readLiveLang();
          const b = p.split('-')[0];
          if (p.toLowerCase().startsWith('zh')) return Object.freeze([...new Set([p, b, 'en-US', 'en'])]);
          return Object.freeze([...new Set([p, b].filter(Boolean))]);
        };
        Object.defineProperty(navigator, 'language', { get: readLiveLang, configurable: true });
        Object.defineProperty(navigator, 'languages', { get: buildLangs, configurable: true });
      } catch {}
    }

    // Pitfall guard #4: chrome.runtime missing MV3 methods & lifecycle events (onInstalled / onStartup)
    if (chromeObj.runtime && typeof chromeObj.runtime === 'object') {
      for (const ev of ['onConnectExternal', 'onInstalled', 'onStartup']) {
        if (!chromeObj.runtime[ev]) safeDefine(chromeObj.runtime, ev, makeEvent());
      }
      // Electron loadExtension() does not reliably fire chrome.runtime.onInstalled / onStartup into MV3
      // Service Workers, causing extensions that register chrome.contextMenus inside onInstalled to miss menus.
      if (isSwCtx && hasInvoke) {
        const installedListeners = new Set();
        const startupListeners = new Set();
        let nativeInstalledFired = false;
        let nativeStartupFired = false;
        let lifecycleCheckScheduled = false;
        let lifecycleFired = false;
        const wrapLifecycleEvent = (evName, storeSet, onNativeFired) => {
          const origEv = chromeObj.runtime[evName];
          const origAdd = typeof origEv?.addListener === 'function' ? origEv.addListener.bind(origEv) : null;
          const origRemove = typeof origEv?.removeListener === 'function' ? origEv.removeListener.bind(origEv) : null;
          const origHas = typeof origEv?.hasListener === 'function' ? origEv.hasListener.bind(origEv) : null;
          const wrapperMap = new Map();
          const wrappedEv = {
            addListener(fn) {
              if (typeof fn !== 'function') return;
              storeSet.add(fn);
              if (origAdd) {
                const wrappedFn = (...args) => {
                  onNativeFired();
                  return fn(...args);
                };
                wrapperMap.set(fn, wrappedFn);
                try { origAdd(wrappedFn); } catch {}
              }
              scheduleLifecycleDispatch();
            },
            removeListener(fn) {
              storeSet.delete(fn);
              const wrappedFn = wrapperMap.get(fn);
              wrapperMap.delete(fn);
              if (origRemove) {
                try { origRemove(wrappedFn || fn); } catch {}
              }
            },
            hasListener(fn) {
              return storeSet.has(fn) || Boolean(origHas && origHas(wrapperMap.get(fn) || fn));
            },
            hasListeners() {
              return storeSet.size > 0;
            },
            _emit(...args) {
              for (const fn of [...storeSet]) {
                try { fn(...args); } catch {}
              }
            },
          };
          try {
            Object.defineProperty(chromeObj.runtime, evName, {
              value: wrappedEv,
              configurable: true,
              writable: true,
              enumerable: true,
            });
          } catch {
            try { chromeObj.runtime[evName] = wrappedEv; } catch {}
          }
        };
        const scheduleLifecycleDispatch = () => {
          if (lifecycleCheckScheduled || lifecycleFired) return;
          lifecycleCheckScheduled = true;
          setTimeout(async () => {
            if (lifecycleFired) return;
            const extId = chromeObj.runtime?.id || '';
            if (!extId) return;
            const manifest = (() => { try { return chromeObj.runtime?.getManifest?.() || {}; } catch { return {}; } })();
            const res = await invoke('ext:sw-lifecycle', { extId, version: String(manifest.version || '') }).catch(() => null);
            if (!res || !res.shouldFire || lifecycleFired) return;
            lifecycleFired = true;
            if (!nativeInstalledFired && installedListeners.size > 0) {
              const details = { reason: String(res.reason || 'chrome_update') };
              if (res.previousVersion) details.previousVersion = String(res.previousVersion);
              for (const fn of [...installedListeners]) {
                try { fn(details); } catch {}
              }
            }
            if (!nativeStartupFired && startupListeners.size > 0) {
              for (const fn of [...startupListeners]) {
                try { fn(); } catch {}
              }
            }
          }, 180);
        };
        wrapLifecycleEvent('onInstalled', installedListeners, () => { nativeInstalledFired = true; });
        wrapLifecycleEvent('onStartup', startupListeners, () => { nativeStartupFired = true; });
      }
      if (!chromeObj.runtime.getPlatformInfo) {
        safeDefine(chromeObj.runtime, 'getPlatformInfo', (cb) => {
          const plat = bridge.platform || 'darwin';
          const arch = bridge.arch || 'arm64';
          const os = plat === 'win32' ? 'win' : (plat === 'darwin' ? 'mac' : 'linux');
          const info = { os, arch: arch === 'arm64' ? 'arm64' : 'x86-64', nacl_arch: arch === 'arm64' ? 'arm64' : 'x86-64' };
          return invokeWithCb(Promise.resolve(info), cb);
        });
      }
      if (!chromeObj.runtime.connectNative) {
        safeDefine(chromeObj.runtime, 'connectNative', (name) => {
          const onDisconnect = makeEvent();
          const onMessage = makeEvent();
          const port = {
            name: String(name || ''),
            onDisconnect,
            onMessage,
            postMessage() {},
            disconnect() {},
          };
          queueMicrotask(() => {
            try { chromeObj.runtime.lastError = { message: `Native messaging host "${name}" is not supported in Panvo.` }; } catch {}
            try { onDisconnect._emit(port); } finally {
              try { delete chromeObj.runtime.lastError; } catch {}
            }
          });
          return port;
        });
      }
    }

    // Pitfall guard #5: MV3 Service Worker 30s idle keep-alive
    if (isSwCtx && chromeObj.runtime) {
      try {
        chromeObj.runtime.onConnect?.addListener?.((port) => {
          if (port?.name === 'panvo-sw-keepalive') {
            port.onMessage?.addListener?.(() => {});
          }
        });
        chromeObj.runtime.onMessage?.addListener?.((msg, _sender, sendResponse) => {
          if (msg && msg.__panvoSwPing) {
            try { sendResponse({ ok: true }); } catch {}
            return true;
          }
        });
      } catch {}
    } else if (isExtFrameCtx && chromeObj.runtime && typeof chromeObj.runtime.connect === 'function') {
      let keepAlivePort = null;
      let keepAliveTimer = null;
      let unloaded = false;
      const ensureKeepAlive = () => {
        if (unloaded || keepAlivePort) return;
        try {
          const port = chromeObj.runtime.connect({ name: 'panvo-sw-keepalive' });
          keepAlivePort = port;
          port.onDisconnect?.addListener?.(() => {
            if (keepAlivePort === port) keepAlivePort = null;
          });
        } catch {
          keepAlivePort = null;
        }
      };
      ensureKeepAlive();
      keepAliveTimer = setInterval(() => {
        if (unloaded) return;
        ensureKeepAlive();
        try { keepAlivePort?.postMessage?.({ type: 'ping', ts: Date.now() }); } catch { keepAlivePort = null; }
        try { chromeObj.runtime.sendMessage?.({ __panvoSwPing: true }, () => { void chromeObj.runtime?.lastError; }); } catch {}
      }, 20000);
      if (typeof window !== 'undefined') {
        window.addEventListener('unload', () => {
          unloaded = true;
          if (keepAliveTimer) { clearInterval(keepAliveTimer); keepAliveTimer = null; }
          try { keepAlivePort?.disconnect?.(); } catch {}
          keepAlivePort = null;
        });
      }
    }

    // Pitfall guard #6: Strip `inert` from extension side-panel iframes so UI remains
    // interactive before/without Chrome's native side_panel ready handshake.
    if (isExtFrameCtx && typeof document !== 'undefined' && typeof MutationObserver !== 'undefined') {
      const stripInert = () => {
        try {
          for (const el of document.querySelectorAll('iframe[inert]')) {
            el.removeAttribute('inert');
          }
        } catch {}
      };
      if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', stripInert, { once: true });
      } else {
        stripInert();
      }
      try {
        const mo = new MutationObserver(stripInert);
        const startObs = () => {
          if (document.documentElement) {
            mo.observe(document.documentElement, { subtree: true, childList: true, attributes: true, attributeFilter: ['inert'] });
          }
        };
        if (document.documentElement) startObs();
        else document.addEventListener('DOMContentLoaded', startObs, { once: true });
      } catch {}
    }

    // Pitfall guard #7: Electron 45+ (Chromium 146+) exposes a separate native globalThis.browser
    // namespace alongside globalThis.chrome. Alias browser -> chrome so webextension-polyfill
    // and browser.* extensions (Immersive Translate, SingleFile, Bitwarden, etc.) hit Panvo shims.
    if (typeof globalThis.browser === 'object' && globalThis.browser !== null && globalThis.browser !== globalThis.chrome) {
      try {
        Object.defineProperty(globalThis, 'browser', {
          value: globalThis.chrome,
          enumerable: true,
          configurable: true,
          writable: true,
        });
      } catch {
        try { globalThis.browser = globalThis.chrome; } catch {}
      }
    }
  }

  const useIsolatedBridge = typeof process !== 'undefined'
    && process.contextIsolated === true
    && contextBridge
    && typeof contextBridge.exposeInMainWorld === 'function';

  if (useIsolatedBridge) {
    if (globalThis.__panvoMv3PreloadBridged) return;
    globalThis.__panvoMv3PreloadBridged = true;
    const bridgeObj = {
      isSw,
      isExtFrame,
      platform: String(process.platform || 'darwin'),
      arch: String(process.arch || 'arm64'),
      uiLang: String(process.env?.PANVO_UI_LANG || '').trim(),
      readEnvLang: () => String(process.env?.PANVO_UI_LANG || '').trim(),
      invoke: ipcRenderer
        ? (ch, ...args) => ALLOWED_INVOKE_CHANNELS.has(ch)
          ? ipcRenderer.invoke(ch, ...args)
          : Promise.reject(new Error(`Disallowed IPC channel: ${ch}`))
        : null,
      onCdpEvent: ipcRenderer
        ? (fn) => { if (typeof fn === 'function') ipcRenderer.on('ext:cdp-event', (_e, payload) => { try { fn(payload); } catch {} }); }
        : null,
      onCdpDetach: ipcRenderer
        ? (fn) => { if (typeof fn === 'function') ipcRenderer.on('ext:cdp-detach', (_e, payload) => { try { fn(payload); } catch {} }); }
        : null,
      onDownloadsEvent: ipcRenderer
        ? (fn) => { if (typeof fn === 'function') ipcRenderer.on('ext:downloads-event', (_e, payload) => { try { fn(payload); } catch {} }); }
        : null,
      onSessionStorageChanged: ipcRenderer
        ? (fn) => { if (typeof fn === 'function') ipcRenderer.on('ext:session-storage-changed', (_e, payload) => { try { fn(payload); } catch {} }); }
        : null,
      onI18nUpdated: ipcRenderer
        ? (fn) => { if (typeof fn === 'function') ipcRenderer.on('crx-i18n-updated', (_e, payload) => { try { fn(payload); } catch {} }); }
        : null,
      onCommandTriggered: ipcRenderer
        ? (fn) => { if (typeof fn === 'function') ipcRenderer.on('ext:command-triggered', (_e, payload) => { try { fn(payload); } catch {} }); }
        : null,
      getI18nBundle: ipcRenderer && typeof ipcRenderer.sendSync === 'function'
        ? (extId) => { try { return ipcRenderer.sendSync('crx-i18n-bundle', extId); } catch { return null; } }
        : null,
    };
    try {
      contextBridge.exposeInMainWorld('__panvoMv3Bridge', bridgeObj);
      if (typeof contextBridge.executeInMainWorld === 'function') {
        contextBridge.executeInMainWorld({ func: installMv3Compat });
      } else if (webFrame && typeof webFrame.executeJavaScript === 'function') {
        webFrame.executeJavaScript(`(${installMv3Compat}());`);
      }
    } catch (err) {
      try { console.error('[mv3-compat] bridge inject failed:', err); } catch {}
    }
    return;
  }

  installMv3Compat({
    isSw,
    isExtFrame,
    platform: typeof process !== 'undefined' ? String(process.platform || 'darwin') : 'darwin',
    arch: typeof process !== 'undefined' ? String(process.arch || 'arm64') : 'arm64',
    uiLang: typeof process !== 'undefined' ? String(process.env?.PANVO_UI_LANG || '').trim() : '',
    readEnvLang: () => (typeof process !== 'undefined' ? String(process.env?.PANVO_UI_LANG || '').trim() : ''),
    invoke: ipcRenderer
      ? (ch, ...args) => ALLOWED_INVOKE_CHANNELS.has(ch)
        ? ipcRenderer.invoke(ch, ...args)
        : Promise.reject(new Error(`Disallowed IPC channel: ${ch}`))
      : null,
    onCdpEvent: ipcRenderer
      ? (fn) => { if (typeof fn === 'function') ipcRenderer.on('ext:cdp-event', (_e, payload) => { try { fn(payload); } catch {} }); }
      : null,
    onCdpDetach: ipcRenderer
      ? (fn) => { if (typeof fn === 'function') ipcRenderer.on('ext:cdp-detach', (_e, payload) => { try { fn(payload); } catch {} }); }
      : null,
    onDownloadsEvent: ipcRenderer
      ? (fn) => { if (typeof fn === 'function') ipcRenderer.on('ext:downloads-event', (_e, payload) => { try { fn(payload); } catch {} }); }
      : null,
    onSessionStorageChanged: ipcRenderer
      ? (fn) => { if (typeof fn === 'function') ipcRenderer.on('ext:session-storage-changed', (_e, payload) => { try { fn(payload); } catch {} }); }
      : null,
    onI18nUpdated: ipcRenderer
      ? (fn) => { if (typeof fn === 'function') ipcRenderer.on('crx-i18n-updated', (_e, payload) => { try { fn(payload); } catch {} }); }
      : null,
    onCommandTriggered: ipcRenderer
      ? (fn) => { if (typeof fn === 'function') ipcRenderer.on('ext:command-triggered', (_e, payload) => { try { fn(payload); } catch {} }); }
      : null,
    getI18nBundle: ipcRenderer && typeof ipcRenderer.sendSync === 'function'
      ? (extId) => { try { return ipcRenderer.sendSync('crx-i18n-bundle', extId); } catch { return null; } }
      : null,
  });
})();

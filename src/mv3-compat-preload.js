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
  if (globalThis.__panvoMv3CompatInstalled) return;
  try {
    Object.defineProperty(globalThis, '__panvoMv3CompatInstalled', { value: true, configurable: false });
  } catch {
    globalThis.__panvoMv3CompatInstalled = true;
  }

  let ipcRenderer = null;
  try {
    ipcRenderer = require('electron')?.ipcRenderer || null;
  } catch {}

  const chromeObj = globalThis.chrome;
  if (!chromeObj || typeof chromeObj !== 'object') return;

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
      promise.then((res) => cb(res), () => cb(undefined));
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
        const p = ipcRenderer
          ? ipcRenderer.invoke('ext:open-side-panel', extId, options || {}).catch(() => ({ ok: false }))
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

  // 3. chrome.debugger -> direct IPC bridge to Panvo ext-mcp-bridge.js
  if (!chromeObj.debugger && ipcRenderer) {
    const onEvent = makeEvent();
    const onDetach = makeEvent();
    try {
      ipcRenderer.on('ext:cdp-event', (_e, payload) => {
        if (!payload) return;
        const source = { tabId: payload.tabId, ...(payload.sessionId ? { sessionId: payload.sessionId } : {}) };
        onEvent._emit(source, payload.method, payload.params || {});
      });
      ipcRenderer.on('ext:cdp-detach', (_e, payload) => {
        if (!payload) return;
        onDetach._emit({ tabId: payload.tabId }, payload.reason || 'target_closed');
      });
    } catch {}
    safeDefine(chromeObj, 'debugger', {
      attach(target, requiredVersion, cb) {
        const p = ipcRenderer.invoke('ext:cdp-attach', target, requiredVersion || '1.3').then(() => undefined);
        return invokeWithCb(p, cb);
      },
      detach(target, cb) {
        const p = ipcRenderer.invoke('ext:cdp-detach', target).then(() => undefined);
        return invokeWithCb(p, cb);
      },
      sendCommand(target, method, commandParams, cb) {
        let params = commandParams;
        let callback = cb;
        if (typeof params === 'function') {
          callback = params;
          params = {};
        }
        const p = ipcRenderer.invoke('ext:cdp-send-command', target, method, params || {});
        return invokeWithCb(p, callback);
      },
      getTargets(cb) {
        return invokeWithCb(Promise.resolve([]), cb);
      },
      onEvent,
      onDetach,
    });
  }

  // 4. chrome.storage.session -> safe in-memory fallback if missing
  if (chromeObj.storage && !chromeObj.storage.session) {
    const mem = new Map();
    const onChanged = makeEvent();
    safeDefine(chromeObj.storage, 'session', {
      get(keys, cb) {
        const res = {};
        if (keys == null) {
          for (const [k, v] of mem.entries()) res[k] = v;
        } else if (typeof keys === 'string') {
          if (mem.has(keys)) res[keys] = mem.get(keys);
        } else if (Array.isArray(keys)) {
          for (const k of keys) if (mem.has(k)) res[k] = mem.get(k);
        } else if (typeof keys === 'object') {
          for (const [k, defVal] of Object.entries(keys)) res[k] = mem.has(k) ? mem.get(k) : defVal;
        }
        return invokeWithCb(Promise.resolve(res), cb);
      },
      set(items, cb) {
        const changes = {};
        if (items && typeof items === 'object') {
          for (const [k, v] of Object.entries(items)) {
            changes[k] = { oldValue: mem.get(k), newValue: v };
            mem.set(k, v);
          }
          if (Object.keys(changes).length) onChanged._emit(changes, 'session');
        }
        return invokeWithCb(Promise.resolve(), cb);
      },
      remove(keys, cb) {
        const list = Array.isArray(keys) ? keys : [keys];
        const changes = {};
        for (const k of list) {
          if (mem.has(k)) {
            changes[k] = { oldValue: mem.get(k), newValue: undefined };
            mem.delete(k);
          }
        }
        if (Object.keys(changes).length) onChanged._emit(changes, 'session');
        return invokeWithCb(Promise.resolve(), cb);
      },
      clear(cb) {
        mem.clear();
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
      MAX_NUMBER_OF_DYNAMIC_AND_SESSION_RULES: 5000,
      MAX_NUMBER_OF_REGEX_RULES: 1000,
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
    safeDefine(chromeObj, 'commands', {
      getAll(cb) { return invokeWithCb(Promise.resolve([]), cb); },
      onCommand: makeEvent(),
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
})();

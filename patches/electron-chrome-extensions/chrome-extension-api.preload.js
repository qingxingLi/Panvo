"use strict";
(() => {
  var __require = /* @__PURE__ */ ((x) => typeof require !== "undefined" ? require : typeof Proxy !== "undefined" ? new Proxy(x, {
    get: (a, b) => (typeof require !== "undefined" ? require : a)[b]
  }) : x)(function(x) {
    if (typeof require !== "undefined") return require.apply(this, arguments);
    throw Error('Dynamic require of "' + x + '" is not supported');
  });

  // src/renderer/index.ts
  var import_electron2 = __require("electron");

  // src/renderer/event.ts
  var import_electron = __require("electron");
  var formatIpcName = (name) => `crx-${name}`;
  var listenerMap = /* @__PURE__ */ new Map();
  var callbackWrapperMap = /* @__PURE__ */ new Map();
  var addExtensionListener = (extensionId, name, callback) => {
    if (typeof callback !== "function") return;
    let byName = callbackWrapperMap.get(name);
    if (!byName) {
      byName = /* @__PURE__ */ new Map();
      callbackWrapperMap.set(name, byName);
    }
    if (byName.has(callback)) return;
    const listenerCount = listenerMap.get(name) || 0;
    if (listenerCount === 0) {
      import_electron.ipcRenderer.send("crx-add-listener", extensionId, name);
    }
    listenerMap.set(name, listenerCount + 1);
    const wrapped = function(event, ...args) {
      callback(...args);
    };
    byName.set(callback, wrapped);
    import_electron.ipcRenderer.addListener(formatIpcName(name), wrapped);
  };
  var removeExtensionListener = (extensionId, name, callback) => {
    const byName = callbackWrapperMap.get(name);
    const wrapped = byName ? byName.get(callback) : void 0;
    if (byName && wrapped) {
      byName.delete(callback);
      if (byName.size === 0) callbackWrapperMap.delete(name);
    }
    if (listenerMap.has(name)) {
      const listenerCount = listenerMap.get(name) || 0;
      if (listenerCount <= 1) {
        listenerMap.delete(name);
        import_electron.ipcRenderer.send("crx-remove-listener", extensionId, name);
      } else {
        listenerMap.set(name, listenerCount - 1);
      }
    }
    import_electron.ipcRenderer.removeListener(formatIpcName(name), wrapped || callback);
  };
  var hasExtensionListener = (name, callback) => {
    const byName = callbackWrapperMap.get(name);
    return Boolean(byName && byName.has(callback));
  };
  var hasExtensionListeners = (name) => {
    const byName = callbackWrapperMap.get(name);
    return Boolean(byName && byName.size > 0);
  };

  // src/renderer/index.ts
  var injectExtensionAPIs = () => {
    const invokeExtension = async function(extensionId, fnName, options = {}, ...args) {
      const callback = typeof args[args.length - 1] === "function" ? args.pop() : void 0;
      if (options.noop) {
        if (callback) callback(options.defaultResponse);
        return Promise.resolve(options.defaultResponse);
      }
      if (options.serialize) {
        args = options.serialize(...args);
      }
      let result;
      const isSwCtx = typeof process !== "undefined" && process.type === "service-worker";
      const maxAttempts = isSwCtx ? 5 : 1;
      for (let attempt = 0; attempt < maxAttempts; attempt++) {
        try {
          result = await import_electron2.ipcRenderer.invoke("crx-msg", extensionId, fnName, ...args);
          break;
        } catch (e) {
          const msg = String(e?.message || e || "");
          if (isSwCtx && attempt + 1 < maxAttempts && msg.includes("No handler registered")) {
            await new Promise((r) => setTimeout(r, 40 * (1 << attempt)));
            continue;
          }
          console.error(`[crx] ${fnName} failed:`, e);
          result = void 0;
          break;
        }
      }
      if (callback) {
        callback(result);
      } else {
        return result;
      }
    };
    const connectNative = (extensionId, application, receive, disconnect, callback) => {
      const connectionId = import_electron2.contextBridge.executeInMainWorld({
        func: () => crypto.randomUUID()
      });
      invokeExtension(extensionId, "runtime.connectNative", {}, connectionId, application);
      const onMessage = (_event, message) => {
        receive(message);
      };
      import_electron2.ipcRenderer.on(`crx-native-msg-${connectionId}`, onMessage);
      import_electron2.ipcRenderer.once(`crx-native-msg-${connectionId}-disconnect`, () => {
        import_electron2.ipcRenderer.off(`crx-native-msg-${connectionId}`, onMessage);
        disconnect();
      });
      const send = (message) => {
        import_electron2.ipcRenderer.send(`crx-native-msg-${connectionId}`, message);
      };
      callback(connectionId, send);
    };
    const disconnectNative = (extensionId, connectionId) => {
      invokeExtension(extensionId, "runtime.disconnectNative", {}, connectionId);
    };
    const getI18nBundle = (extensionId) => {
      try {
        if (typeof import_electron2.ipcRenderer?.sendSync === "function") {
          return import_electron2.ipcRenderer.sendSync("crx-i18n-bundle", extensionId);
        }
      } catch {}
      return { uiLanguage: "zh-CN", uiLocale: "zh_CN", acceptLanguages: ["zh-CN", "zh", "en-US"], messages: {} };
    };
    const onI18nUpdated = (callback) => {
      if (typeof callback !== "function") return;
      try {
        import_electron2.ipcRenderer.on("crx-i18n-updated", () => {
          try { callback(); } catch {}
        });
      } catch {}
    };
    const electronContext = {
      invokeExtension,
      addExtensionListener,
      removeExtensionListener,
      hasExtensionListener,
      hasExtensionListeners,
      connectNative,
      disconnectNative,
      getI18nBundle,
      onI18nUpdated
    };
    function mainWorldScript() {
      if (globalThis.__cayoCrxMainWorldInjected) return;
      globalThis.__cayoCrxMainWorldInjected = true;
      const electron = globalThis.electron || electronContext;
      const origChrome = globalThis.chrome || (globalThis.chrome = {});
      const chrome = origChrome;
      const mergeApi = (base, overrides) => {
        if (!base || typeof base !== "object") return overrides;
        return new Proxy(base, {
          get(target, prop) {
            if (Object.prototype.hasOwnProperty.call(overrides, prop)) return overrides[prop];
            const v = Reflect.get(target, prop, target);
            return typeof v === "function" ? v.bind(target) : v;
          },
          set(target, prop, value) {
            overrides[prop] = value;
            try { Reflect.set(target, prop, value); } catch {}
            return true;
          },
          defineProperty(target, prop, descriptor) {
            try { Object.defineProperty(overrides, prop, descriptor); } catch {
              if (descriptor && "value" in descriptor) overrides[prop] = descriptor.value;
            }
            try { Reflect.defineProperty(target, prop, descriptor); } catch {}
            return true;
          },
          has(target, prop) {
            return Object.prototype.hasOwnProperty.call(overrides, prop) || (prop in target);
          },
          ownKeys(target) {
            return Array.from(new Set([...Reflect.ownKeys(target), ...Reflect.ownKeys(overrides)]));
          },
          getOwnPropertyDescriptor(target, prop) {
            if (Object.prototype.hasOwnProperty.call(overrides, prop)) {
              return { value: overrides[prop], writable: true, enumerable: true, configurable: true };
            }
            return Reflect.getOwnPropertyDescriptor(target, prop);
          }
        });
      };
      const extensionId = chrome.runtime?.id || (typeof location !== "undefined" && location.protocol === "chrome-extension:" ? location.hostname : "");
      const manifest = extensionId && chrome.runtime?.getManifest?.() || {};
      const invokeExtension2 = (fnName, opts = {}) => (...args) => electron.invokeExtension(extensionId, fnName, opts, ...args);
      function imageData2serialized(imageData) {
        if (!imageData || !imageData.width || !imageData.height || !imageData.data) return null;
        if (typeof document !== "undefined" && typeof document.createElement === "function") {
          try {
            const canvas = document.createElement("canvas");
            const ctx = canvas.getContext("2d");
            if (ctx) {
              canvas.width = imageData.width;
              canvas.height = imageData.height;
              ctx.putImageData(imageData, 0, 0);
              return canvas.toDataURL();
            }
          } catch {}
        }
        try {
          const bytes = imageData.data instanceof Uint8ClampedArray || imageData.data instanceof Uint8Array
            ? imageData.data
            : new Uint8Array(imageData.data);
          let bin = "";
          const chunk = 8192;
          for (let i = 0; i < bytes.length; i += chunk) {
            bin += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
          }
          return { _rgbaBase64: btoa(bin), width: imageData.width, height: imageData.height };
        } catch {
          return null;
        }
      }
      class ExtensionEvent {
        constructor(name) {
          this.name = name;
        }
        addListener(callback) {
          electron.addExtensionListener(extensionId, this.name, callback);
        }
        removeListener(callback) {
          electron.removeExtensionListener(extensionId, this.name, callback);
        }
        getRules(ruleIdentifiers, callback) {
          if (typeof callback === "function") callback([]);
          return Promise.resolve([]);
        }
        hasListener(callback) {
          return typeof electron.hasExtensionListener === "function"
            ? Boolean(electron.hasExtensionListener(this.name, callback))
            : false;
        }
        removeRules(ruleIdentifiers, callback) {
          if (typeof callback === "function") callback();
          return Promise.resolve();
        }
        addRules(rules, callback) {
          if (typeof callback === "function") callback(rules || []);
          return Promise.resolve(rules || []);
        }
        hasListeners() {
          return typeof electron.hasExtensionListeners === "function"
            ? Boolean(electron.hasExtensionListeners(this.name))
            : false;
        }
      }
      class ChromeSetting {
        constructor() {
          this.onChange = {
            addListener: () => {
            }
          };
        }
        set() {
        }
        get() {
        }
        clear() {
        }
      }
      class Event {
        constructor() {
          this.listeners = [];
        }
        _emit(...args) {
          this.listeners.forEach((listener) => {
            listener(...args);
          });
        }
        addListener(callback) {
          this.listeners.push(callback);
        }
        removeListener(callback) {
          const index = this.listeners.indexOf(callback);
          if (index > -1) {
            this.listeners.splice(index, 1);
          }
        }
      }
      class NativePort {
        constructor() {
          this.connectionId = "";
          this.connected = false;
          this.pending = [];
          this.name = "";
          this._init = (connectionId, send) => {
            this.connected = true;
            this.connectionId = connectionId;
            this._send = send;
            this.pending.forEach((msg) => this.postMessage(msg));
            this.pending = [];
            Object.defineProperty(this, "_init", { value: void 0 });
          };
          this.onMessage = new Event();
          this.onDisconnect = new Event();
        }
        _send(message) {
          this.pending.push(message);
        }
        _receive(message) {
          ;
          this.onMessage._emit(message);
        }
        _disconnect() {
          this.disconnect();
        }
        postMessage(message) {
          this._send(message);
        }
        disconnect() {
          if (this.connected) {
            electron.disconnectNative(extensionId, this.connectionId);
            this.onDisconnect._emit();
            this.connected = false;
          }
        }
      }
      const browserActionFactory = (base) => {
        const api = {
          ...base,
          setTitle: invokeExtension2("browserAction.setTitle"),
          getTitle: invokeExtension2("browserAction.getTitle"),
          setIcon: invokeExtension2("browserAction.setIcon", {
            serialize: (details) => {
              const next = details && typeof details === "object" ? { ...details } : {};
              if (next.imageData) {
                if (typeof next.imageData.width === "number" && typeof next.imageData.height === "number" && next.imageData.data) {
                  next.imageData = imageData2serialized(next.imageData);
                } else if (typeof next.imageData === "object") {
                  next.imageData = Object.entries(next.imageData).reduce(
                    (obj, pair) => {
                      obj[pair[0]] = imageData2serialized(pair[1]);
                      return obj;
                    },
                    {}
                  );
                }
              }
              return [next];
            }
          }),
          setPopup: invokeExtension2("browserAction.setPopup"),
          getPopup: invokeExtension2("browserAction.getPopup"),
          setBadgeText: invokeExtension2("browserAction.setBadgeText"),
          getBadgeText: invokeExtension2("browserAction.getBadgeText"),
          setBadgeBackgroundColor: invokeExtension2("browserAction.setBadgeBackgroundColor"),
          getBadgeBackgroundColor: invokeExtension2("browserAction.getBadgeBackgroundColor"),
          setBadgeTextColor: invokeExtension2("browserAction.setBadgeTextColor"),
          getBadgeTextColor: invokeExtension2("browserAction.getBadgeTextColor"),
          getUserSettings: invokeExtension2("browserAction.getUserSettings"),
          enable: invokeExtension2("browserAction.enable", { noop: true }),
          disable: invokeExtension2("browserAction.disable", { noop: true }),
          openPopup: invokeExtension2("browserAction.openPopup"),
          onClicked: new ExtensionEvent("browserAction.onClicked")
        };
        return api;
      };
      const apiDefinitions = {
        action: {
          shouldInject: () => manifest.manifest_version === 3 && !!manifest.action,
          factory: browserActionFactory
        },
        browserAction: {
          shouldInject: () => manifest.manifest_version === 2 && !!manifest.browser_action,
          factory: browserActionFactory
        },
        commands: {
          factory: (base) => {
            return {
              ...base,
              getAll: invokeExtension2("commands.getAll"),
              onCommand: new ExtensionEvent("commands.onCommand")
            };
          }
        },
        contextMenus: {
          factory: (base) => {
            let menuCounter = 0;
            const menuCallbacks = {};
            const menuCreate = invokeExtension2("contextMenus.create");
            let hasInternalListener = false;
            const addInternalListener = () => {
              api.onClicked.addListener((info, tab) => {
                const callback = menuCallbacks[info.menuItemId];
                if (callback && tab) callback(info, tab);
              });
              hasInternalListener = true;
            };
            const api = {
              ...base,
              create: function(createProperties, callback) {
                const props = createProperties && typeof createProperties === "object" ? { ...createProperties } : {};
                if (typeof props.id === "undefined") {
                  props.id = `${++menuCounter}`;
                }
                if (props.onclick) {
                  if (!hasInternalListener) addInternalListener();
                  menuCallbacks[props.id] = props.onclick;
                  delete props.onclick;
                }
                menuCreate(props, callback);
                return props.id;
              },
              update: invokeExtension2("contextMenus.update"),
              remove: invokeExtension2("contextMenus.remove"),
              removeAll: invokeExtension2("contextMenus.removeAll"),
              onClicked: new ExtensionEvent("contextMenus.onClicked")
            };
            return api;
          }
        },
        cookies: {
          factory: (base) => {
            return {
              ...base,
              get: invokeExtension2("cookies.get"),
              getAll: invokeExtension2("cookies.getAll"),
              set: invokeExtension2("cookies.set"),
              remove: invokeExtension2("cookies.remove"),
              getAllCookieStores: invokeExtension2("cookies.getAllCookieStores"),
              onChanged: new ExtensionEvent("cookies.onChanged")
            };
          }
        },
        // TODO: implement
        downloads: {
          shouldInject: () => !origChrome.downloads && !globalThis.__panvoRealDownloadsInstalled,
          factory: (base) => {
            return {
              ...base,
              acceptDanger: invokeExtension2("downloads.acceptDanger", { noop: true }),
              cancel: invokeExtension2("downloads.cancel", { noop: true }),
              download: invokeExtension2("downloads.download", { noop: true }),
              erase: invokeExtension2("downloads.erase", { noop: true }),
              getFileIcon: invokeExtension2("downloads.getFileIcon", { noop: true }),
              open: invokeExtension2("downloads.open", { noop: true }),
              pause: invokeExtension2("downloads.pause", { noop: true }),
              removeFile: invokeExtension2("downloads.removeFile", { noop: true }),
              resume: invokeExtension2("downloads.resume", { noop: true }),
              search: invokeExtension2("downloads.search", { noop: true }),
              setUiOptions: invokeExtension2("downloads.setUiOptions", { noop: true }),
              show: invokeExtension2("downloads.show", { noop: true }),
              showDefaultFolder: invokeExtension2("downloads.showDefaultFolder", { noop: true }),
              onChanged: new ExtensionEvent("downloads.onChanged"),
              onCreated: new ExtensionEvent("downloads.onCreated"),
              onDeterminingFilename: new ExtensionEvent("downloads.onDeterminingFilename"),
              onErased: new ExtensionEvent("downloads.onErased")
            };
          }
        },
        extension: {
          factory: (base) => {
            return {
              ...base,
              isAllowedFileSchemeAccess: invokeExtension2("extension.isAllowedFileSchemeAccess", {
                noop: true,
                defaultResponse: false
              }),
              isAllowedIncognitoAccess: invokeExtension2("extension.isAllowedIncognitoAccess", {
                noop: true,
                defaultResponse: false
              }),
              // TODO: Add native implementation
              getViews: () => []
            };
          }
        },
        i18n: {
          factory: (base) => {
            let bundle = null;
            if (typeof electron.onI18nUpdated === "function") {
              electron.onI18nUpdated(() => { bundle = null; });
            }
            const ensureBundle = () => {
              if (bundle) return bundle;
              const fetched = typeof electron.getI18nBundle === "function" ? electron.getI18nBundle(extensionId) : null;
              if (fetched && typeof fetched === "object") {
                bundle = fetched;
                return bundle;
              }
              return { uiLanguage: "zh-CN", uiLocale: "zh_CN", acceptLanguages: ["zh-CN", "zh", "en-US"], messages: {} };
            };
            const formatMsg = (entry, subs) => {
              if (!entry || typeof entry.message !== "string") return "";
              let text = entry.message;
              const arr = Array.isArray(subs) ? subs : (typeof subs !== "undefined" ? [subs] : []);
              if (entry.placeholders && typeof entry.placeholders === "object") {
                for (const [pKey, pDef] of Object.entries(entry.placeholders)) {
                  let val = String(pDef?.content ?? "");
                  val = val.replace(/\$(\d+)/g, (_, idx) => String(arr[Number(idx) - 1] ?? ""));
                  text = text.replace(new RegExp("\\$" + pKey.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "\\$", "gi"), val);
                }
              }
              text = text.replace(/\$(\d+)/g, (_, idx) => String(arr[Number(idx) - 1] ?? ""));
              return text.replace(/\$\$/g, "$");
            };
            const i18nApi = {
              getUILanguage: () => ensureBundle().uiLanguage || "zh-CN",
              getAcceptLanguages: (callback) => {
                const results = ensureBundle().acceptLanguages || ["zh-CN", "zh", "en-US"];
                if (callback) {
                  queueMicrotask(() => callback(results));
                }
                return Promise.resolve(results);
              },
              getMessage: (messageName, substitutions) => {
                const key = String(messageName || "");
                const low = key.toLowerCase();
                if (low === "@@ui_locale") return ensureBundle().uiLocale || "zh_CN";
                if (low === "@@extension_id") return extensionId || "";
                if (low === "@@bidi_dir") return "ltr";
                if (low === "@@bidi_reversed_dir") return "rtl";
                if (low === "@@bidi_start_edge") return "left";
                if (low === "@@bidi_end_edge") return "right";
                const msgs = ensureBundle().messages || {};
                const entry = msgs[low];
                if (entry) return formatMsg(entry, substitutions);
                return base?.getMessage ? base.getMessage(messageName, substitutions) : "";
              }
            };
            // Keep navigator.language / navigator.languages dynamically aligned with Panvo UI language
            if (typeof navigator !== "undefined") {
              try {
                Object.defineProperty(navigator, "language", {
                  get: () => ensureBundle().uiLanguage || "zh-CN",
                  configurable: true
                });
              } catch {}
              try {
                Object.defineProperty(navigator, "languages", {
                  get: () => Object.freeze([...(ensureBundle().acceptLanguages || ["zh-CN", "zh", "en-US"])]),
                  configurable: true
                });
              } catch {}
            }
            return i18nApi;
          }
        },
        notifications: {
          factory: (base) => {
            return {
              ...base,
              clear: invokeExtension2("notifications.clear"),
              create: invokeExtension2("notifications.create"),
              getAll: invokeExtension2("notifications.getAll"),
              getPermissionLevel: invokeExtension2("notifications.getPermissionLevel"),
              update: invokeExtension2("notifications.update"),
              onClicked: new ExtensionEvent("notifications.onClicked"),
              onButtonClicked: new ExtensionEvent("notifications.onButtonClicked"),
              onClosed: new ExtensionEvent("notifications.onClosed")
            };
          }
        },
        permissions: {
          factory: (base) => {
            return {
              ...base,
              contains: invokeExtension2("permissions.contains"),
              getAll: invokeExtension2("permissions.getAll"),
              remove: invokeExtension2("permissions.remove"),
              request: invokeExtension2("permissions.request"),
              onAdded: new ExtensionEvent("permissions.onAdded"),
              onRemoved: new ExtensionEvent("permissions.onRemoved")
            };
          }
        },
        privacy: {
          factory: (base) => {
            return {
              ...base,
              network: {
                networkPredictionEnabled: new ChromeSetting(),
                webRTCIPHandlingPolicy: new ChromeSetting()
              },
              services: {
                autofillAddressEnabled: new ChromeSetting(),
                autofillCreditCardEnabled: new ChromeSetting(),
                passwordSavingEnabled: new ChromeSetting()
              },
              websites: {
                hyperlinkAuditingEnabled: new ChromeSetting()
              }
            };
          }
        },
        runtime: {
          factory: (base) => {
            return {
              connectNative: (application) => {
                const port = new NativePort();
                const receive = port._receive.bind(port);
                const disconnect = port._disconnect.bind(port);
                const callback = (connectionId, send) => {
                  port._init(connectionId, send);
                };
                electron.connectNative(extensionId, application, receive, disconnect, callback);
                return port;
              },
              openOptionsPage: (base && base.openOptionsPage && base.openOptionsPage.__panvoCompat)
                ? base.openOptionsPage
                : invokeExtension2("runtime.openOptionsPage"),
              sendNativeMessage: invokeExtension2("runtime.sendNativeMessage")
            };
          }
        },
        scripting: {
          shouldInject: () => !origChrome.scripting
            || typeof origChrome.scripting.executeScript !== "function"
            || typeof origChrome.scripting.registerContentScripts !== "function",
          factory: (base) => {
            const hasNative = (fn) => Boolean(base && typeof base[fn] === "function");
            const execRaw = invokeExtension2("scripting.executeScript");
            return {
              executeScript: hasNative("executeScript")
                ? base.executeScript.bind(base)
                : (injection, callback) => {
                    const payload = { ...(injection || {}) };
                    if (typeof payload.func === "function") {
                      payload._funcSource = payload.func.toString();
                      delete payload.func;
                    }
                    return callback ? execRaw(payload, callback) : execRaw(payload);
                  },
              insertCSS: hasNative("insertCSS") ? base.insertCSS.bind(base) : invokeExtension2("scripting.insertCSS"),
              removeCSS: hasNative("removeCSS") ? base.removeCSS.bind(base) : invokeExtension2("scripting.removeCSS", { noop: true }),
              registerContentScripts: hasNative("registerContentScripts") ? base.registerContentScripts.bind(base) : invokeExtension2("scripting.registerContentScripts"),
              updateContentScripts: hasNative("updateContentScripts") ? base.updateContentScripts.bind(base) : invokeExtension2("scripting.updateContentScripts"),
              getRegisteredContentScripts: hasNative("getRegisteredContentScripts") ? base.getRegisteredContentScripts.bind(base) : invokeExtension2("scripting.getRegisteredContentScripts"),
              unregisterContentScripts: hasNative("unregisterContentScripts") ? base.unregisterContentScripts.bind(base) : invokeExtension2("scripting.unregisterContentScripts")
            };
          }
        },
        storage: {
          factory: (base) => {
            const local = base && base.local;
            return {
              // TODO: provide a backend for browsers to opt-in to
              managed: local,
              sync: local
            };
          }
        },
        tabs: {
          factory: (base) => {
            const api = {
              create: (base && base.create && base.create.__panvoCompat) ? base.create : invokeExtension2("tabs.create"),
              executeScript: async function(arg1, arg2, arg3) {
                if (typeof arg1 === "object") {
                  const [activeTab] = await api.query({
                    active: true,
                    windowId: chrome.windows.WINDOW_ID_CURRENT
                  });
                  return api.executeScript(activeTab.id, arg1, arg2);
                } else {
                  return base.executeScript(
                    arg1,
                    arg2,
                    arg3
                  );
                }
              },
              get: (base && base.get && base.get.__panvoCompat) ? base.get : invokeExtension2("tabs.get"),
              getCurrent: invokeExtension2("tabs.getCurrent"),
              getAllInWindow: invokeExtension2("tabs.getAllInWindow"),
              insertCSS: invokeExtension2("tabs.insertCSS"),
              query: (base && base.query && base.query.__panvoCompat) ? base.query : invokeExtension2("tabs.query"),
              reload: invokeExtension2("tabs.reload"),
              update: invokeExtension2("tabs.update"),
              remove: invokeExtension2("tabs.remove"),
              goBack: invokeExtension2("tabs.goBack"),
              goForward: invokeExtension2("tabs.goForward"),
              onCreated: new ExtensionEvent("tabs.onCreated"),
              onRemoved: new ExtensionEvent("tabs.onRemoved"),
              onUpdated: new ExtensionEvent("tabs.onUpdated"),
              onActivated: new ExtensionEvent("tabs.onActivated"),
              onReplaced: new ExtensionEvent("tabs.onReplaced")
            };
            return api;
          }
        },
        topSites: {
          factory: () => {
            return {
              get: invokeExtension2("topSites.get", { noop: true, defaultResponse: [] })
            };
          }
        },
        webNavigation: {
          factory: (base) => {
            return {
              ...base,
              getFrame: invokeExtension2("webNavigation.getFrame"),
              getAllFrames: invokeExtension2("webNavigation.getAllFrames"),
              onBeforeNavigate: new ExtensionEvent("webNavigation.onBeforeNavigate"),
              onCommitted: new ExtensionEvent("webNavigation.onCommitted"),
              onCompleted: new ExtensionEvent("webNavigation.onCompleted"),
              onCreatedNavigationTarget: new ExtensionEvent(
                "webNavigation.onCreatedNavigationTarget"
              ),
              onDOMContentLoaded: new ExtensionEvent("webNavigation.onDOMContentLoaded"),
              onErrorOccurred: new ExtensionEvent("webNavigation.onErrorOccurred"),
              onHistoryStateUpdated: new ExtensionEvent("webNavigation.onHistoryStateUpdated"),
              onReferenceFragmentUpdated: new ExtensionEvent(
                "webNavigation.onReferenceFragmentUpdated"
              ),
              onTabReplaced: new ExtensionEvent("webNavigation.onTabReplaced")
            };
          }
        },
        webRequest: {
          factory: (base) => {
            return {
              ...base,
              onBeforeRequest: new ExtensionEvent("webRequest.onBeforeRequest"),
              onBeforeSendHeaders: new ExtensionEvent("webRequest.onBeforeSendHeaders"),
              onSendHeaders: new ExtensionEvent("webRequest.onSendHeaders"),
              onHeadersReceived: new ExtensionEvent("webRequest.onHeadersReceived"),
              onResponseStarted: new ExtensionEvent("webRequest.onResponseStarted"),
              onCompleted: new ExtensionEvent("webRequest.onCompleted"),
              onErrorOccurred: new ExtensionEvent("webRequest.onErrorOccurred")
            };
          }
        },
        windows: {
          factory: (base) => {
            return {
              ...base,
              WINDOW_ID_NONE: -1,
              WINDOW_ID_CURRENT: -2,
              get: invokeExtension2("windows.get"),
              getCurrent: invokeExtension2("windows.getCurrent"),
              getLastFocused: invokeExtension2("windows.getLastFocused"),
              getAll: invokeExtension2("windows.getAll"),
              create: (base && base.create && base.create.__panvoCompat) ? base.create : invokeExtension2("windows.create"),
              update: invokeExtension2("windows.update"),
              remove: invokeExtension2("windows.remove"),
              onCreated: new ExtensionEvent("windows.onCreated"),
              onRemoved: new ExtensionEvent("windows.onRemoved"),
              onFocusChanged: new ExtensionEvent("windows.onFocusChanged"),
              onBoundsChanged: new ExtensionEvent("windows.onBoundsChanged")
            };
          }
        }
      };
      const apiOverrides = /* @__PURE__ */ Object.create(null);
      Object.keys(apiDefinitions).forEach((key) => {
        const apiName = key;
        const baseApi = origChrome[apiName];
        const api = apiDefinitions[apiName];
        try {
          if (api.shouldInject && !api.shouldInject()) return;
          const rawNext = api.factory(baseApi);
          const nextApi = (baseApi && typeof baseApi === "object" && rawNext && typeof rawNext === "object" && rawNext !== baseApi)
            ? mergeApi(baseApi, rawNext)
            : rawNext;
          apiOverrides[apiName] = nextApi;
          try {
            Object.defineProperty(origChrome, apiName, {
              value: nextApi,
              enumerable: true,
              configurable: true,
              writable: true
            });
          } catch {
            if (baseApi && typeof baseApi === "object" && rawNext && typeof rawNext === "object") {
              for (const [mKey, mVal] of Object.entries(rawNext)) {
                if (baseApi[mKey] === mVal) continue;
                try {
                  Object.defineProperty(baseApi, mKey, {
                    value: mVal,
                    enumerable: true,
                    configurable: true,
                    writable: true
                  });
                } catch {
                  try { baseApi[mKey] = mVal; } catch {}
                }
              }
            }
          }
        } catch (err) {
          console.warn(`[cayo-crx] inject ${apiName} failed:`, err?.message || err);
        }
      });
      // 用 Proxy 包裹 globalThis.chrome，即使 Chromium 原生 chrome.i18n/chrome.tabs 不可重定义，也能 100% 接管生效
      try {
        const proxiedChrome = new Proxy(origChrome, {
          get(target, prop) {
            if (Object.prototype.hasOwnProperty.call(apiOverrides, prop)) return apiOverrides[prop];
            const v = Reflect.get(target, prop, target);
            return typeof v === "function" ? v.bind(target) : v;
          },
          set(target, prop, value) {
            apiOverrides[prop] = value;
            try { Reflect.set(target, prop, value); } catch {}
            return true;
          },
          defineProperty(target, prop, descriptor) {
            try { Object.defineProperty(apiOverrides, prop, descriptor); } catch {
              if (descriptor && "value" in descriptor) apiOverrides[prop] = descriptor.value;
            }
            try { Reflect.defineProperty(target, prop, descriptor); } catch {}
            return true;
          },
          has(target, prop) {
            return Object.prototype.hasOwnProperty.call(apiOverrides, prop) || (prop in target);
          },
          ownKeys(target) {
            return Array.from(new Set([...Reflect.ownKeys(target), ...Object.keys(apiOverrides)]));
          },
          getOwnPropertyDescriptor(target, prop) {
            if (Object.prototype.hasOwnProperty.call(apiOverrides, prop)) {
              return { value: apiOverrides[prop], writable: true, enumerable: true, configurable: true };
            }
            return Reflect.getOwnPropertyDescriptor(target, prop);
          }
        });
        Object.defineProperty(globalThis, "chrome", {
          value: proxiedChrome,
          enumerable: true,
          configurable: true,
          writable: true
        });
      } catch {}
      // Electron 45+ (Chromium 146+) exposes a distinct native globalThis.browser namespace;
      // alias it to the patched globalThis.chrome so browser.* / webextension-polyfill extensions use all shims.
      if (typeof globalThis.browser === "object" && globalThis.browser !== null && globalThis.browser !== globalThis.chrome) {
        try {
          Object.defineProperty(globalThis, "browser", {
            value: globalThis.chrome,
            enumerable: true,
            configurable: true,
            writable: true
          });
        } catch {
          try { globalThis.browser = globalThis.chrome; } catch {}
        }
      }
      try { delete globalThis.electron; } catch {}
    }
    if (!process.contextIsolated) {
      console.warn(`injectExtensionAPIs: context isolation disabled in ${location.href}`);
      mainWorldScript();
      return;
    }
    try {
      import_electron2.contextBridge.exposeInMainWorld("electron", electronContext);
      if ("executeInMainWorld" in import_electron2.contextBridge) {
        ;
        import_electron2.contextBridge.executeInMainWorld({
          func: mainWorldScript
        });
      } else {
        import_electron2.webFrame.executeJavaScript(`(${mainWorldScript}());`);
      }
    } catch (error) {
      console.error(`injectExtensionAPIs error (${location.href})`);
      console.error(error);
    }
  };

  // src/preload.ts
  if (!globalThis.__cayoCrxPreloadRan && (process.type === "service-worker" || (typeof location !== "undefined" && location.href.startsWith("chrome-extension://")))) {
    globalThis.__cayoCrxPreloadRan = true;
    injectExtensionAPIs();
  }
})();

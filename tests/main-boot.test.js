'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { Module } = require('./_electron-mock');

const HTTPS = 'https' + '://';

test('main process boot smoke test: whenReady initializes ctx, store:get, badge pollers, and before-quit without ReferenceError', async () => {
  const tmpUserData = fs.mkdtempSync(path.join(os.tmpdir(), 'panvo-boot-smoke-'));
  const ipcHandlers = new Map();
  const ipcListeners = new Map();
  const appListeners = new Map();
  let readyCb = null;

  const fakeSession = {
    getUserAgent: () => 'Mozilla/5.0 Chrome/131.0 Electron/45.0',
    setUserAgent: () => {},
    setPermissionRequestHandler: () => {},
    setPermissionCheckHandler: () => {},
    setDevicePermissionHandler: () => {},
    setCertificateVerifyProc: () => {},
    setProxy: async () => {},
    setSpellCheckerLanguages: () => {},
    on: () => {},
    webRequest: { onBeforeRequest: () => {}, onBeforeSendHeaders: () => {} },
    preconnect: () => {},
    getAllExtensions: () => [],
    loadExtension: async () => ({}),
    isPersistent: () => true,
  };

  const fakeWebContents = {
    id: 1,
    isDestroyed: () => false,
    send: () => {},
    on: () => {},
    once: () => {},
    loadURL: () => Promise.resolve(),
    loadFile: () => Promise.resolve(),
    setWindowOpenHandler: () => {},
    executeJavaScript: async () => null,
    insertCSS: async () => 'css-key',
    removeInsertedCSS: async () => {},
    getURL: () => HTTPS + 'example.local',
    getTitle: () => 'Test',
    session: fakeSession,
    navigationHistory: { canGoBack: () => false, canGoForward: () => false },
  };

  class FakeBrowserWindow {
    constructor() {
      this.webContents = fakeWebContents;
      this.contentView = { addChildView: () => {}, removeChildView: () => {}, children: [] };
    }
    isDestroyed() { return false; }
    isFullScreen() { return false; }
    isMaximized() { return false; }
    isFocused() { return true; }
    getBounds() { return { x: 0, y: 0, width: 1280, height: 800 }; }
    getContentBounds() { return { x: 0, y: 0, width: 1280, height: 800 }; }
    getNativeWindowHandle() { return Buffer.alloc(8); }
    setBackgroundColor() {}
    setTitleBarOverlay() {}
    loadFile() { return Promise.resolve(); }
    on() {}
    once() {}
    show() {}
    focus() {}
    static getAllWindows() { return []; }
  }

  class FakeWebContentsView {
    constructor() { this.webContents = { ...fakeWebContents, id: Math.floor(Math.random() * 10000) + 2 }; }
    setBounds() {}
    setVisible() {}
    setBackgroundColor() {}
    setBorderRadius() {}
  }

  const fakeElectron = {
    app: {
      setName: () => {},
      getName: () => 'Panvo',
      getVersion: () => '1.0.0',
      isReady: () => false,
      getPath: (k) => k === 'userData' ? tmpUserData : os.tmpdir(),
      commandLine: { appendSwitch: () => {} },
      requestSingleInstanceLock: () => true,
      on: (ev, fn) => {
        if (!appListeners.has(ev)) appListeners.set(ev, []);
        appListeners.get(ev).push(fn);
      },
      whenReady: () => ({ then: (cb) => { readyCb = cb; return { catch: () => {} }; } }),
      isDefaultProtocolClient: () => false,
      setAsDefaultProtocolClient: () => true,
      quit: () => {},
      dock: { setIcon: () => {}, setBadge: () => {} },
    },
    BrowserWindow: FakeBrowserWindow,
    WebContentsView: FakeWebContentsView,
    ipcMain: {
      handle: (ch, fn) => ipcHandlers.set(ch, fn),
      on: (ch, fn) => ipcListeners.set(ch, fn),
    },
    session: { defaultSession: fakeSession, fromPartition: () => fakeSession },
    Menu: { buildFromTemplate: () => ({ popup: () => {} }), setApplicationMenu: () => {} },
    MenuItem: class {},
    shell: { openExternal: async () => {}, showItemInFolder: () => {}, openPath: async () => '' },
    clipboard: { readText: () => '', writeText: () => {} },
    screen: { getPrimaryDisplay: () => ({ workAreaSize: { width: 1440, height: 900 } }), getCursorScreenPoint: () => ({ x: 500, y: 500 }) },
    nativeImage: { createFromPath: () => ({ isEmpty: () => true, resize: () => ({}) }), createFromBuffer: () => ({ isEmpty: () => true }), createFromDataURL: () => ({ isEmpty: () => true }) },
    dialog: { showOpenDialog: async () => ({ canceled: true }), showSaveDialog: async () => ({ canceled: true }), showMessageBox: async () => ({ response: 1 }) },
    nativeTheme: { themeSource: 'system', shouldUseDarkColors: false, on: () => {} },
    net: { fetch: async () => ({ ok: false, status: 404, text: async () => '', json: async () => ({}) }) },
    safeStorage: { isEncryptionAvailable: () => false, encryptString: (s) => Buffer.from(s), decryptString: (b) => b.toString() },
    systemPreferences: { getMediaAccessStatus: () => 'not-determined', askForMediaAccess: async () => false, canPromptTouchID: () => false },
    ShareMenu: class { popup() {} },
    Notification: class { static isSupported() { return false; } show() {} on() {} },
    components: null,
  };

  const trackedIntervals = [];
  const trackedTimeouts = [];
  const origSetInterval = global.setInterval;
  const origSetTimeout = global.setTimeout;
  global.setInterval = (...args) => { const t = origSetInterval(...args); t?.unref?.(); trackedIntervals.push(t); return t; };
  global.setTimeout = (...args) => { const t = origSetTimeout(...args); t?.unref?.(); trackedTimeouts.push(t); return t; };

  const prevLoad = Module._load;
  Module._load = function smokeLoad(request, parent, isMain) {
    if (request === 'electron') return fakeElectron;
    return prevLoad.apply(this, arguments);
  };

  // Clear require cache for src/main.js & split modules so the test executes a fresh boot
  const mainEntry = require.resolve('../src/main.js');
  for (const key of Object.keys(require.cache)) {
    if (key === mainEntry || key.includes(path.sep + 'src' + path.sep + 'main' + path.sep)) {
      delete require.cache[key];
    }
  }

  const origArgv = process.argv.slice();
  const launchUrl = HTTPS + 'example.local/from-os';
  process.argv.push(launchUrl);

  try {
    require('../src/main.js');
    assert.ok(typeof readyCb === 'function', 'app.whenReady callback registered');
    assert.ok(ipcHandlers.size >= 80, `expected >=80 ipcMain.handle channels, got ${ipcHandlers.size}`);

    await readyCb();

    const mainEvt = { sender: fakeWebContents };
    const st = await ipcHandlers.get('store:get')(mainEvt);
    assert.ok(st && typeof st === 'object', 'store:get returns non-null object');
    assert.ok(Array.isArray(st.bookmarks) && st.bookmarks.length > 0, 'store:get includes default bookmarks');
    assert.ok(st.settings && typeof st.settings === 'object', 'store:get includes settings');
    assert.deepEqual(st.passwords, [], 'store:get strips passwords');

    const updated = await ipcHandlers.get('store:set')(mainEvt, { settings: { language: 'zh-CN' } });
    assert.equal(updated.settings.language, 'zh-CN');

    const badges = await ipcHandlers.get('badges:get')(mainEvt);
    assert.ok(badges && typeof badges === 'object' && 'badges' in badges);

    const theme = await ipcHandlers.get('theme:get')(mainEvt);
    assert.ok(theme && typeof theme.dark === 'boolean');

    const extUrls = await ipcHandlers.get('sys:drain-external-urls')(mainEvt);
    assert.ok(Array.isArray(extUrls));
    assert.ok(extUrls.includes(launchUrl), 'launch URL from process.argv is preserved without TDZ crash');

    // Verify icon:resolve works without ReferenceError (e.g., rootDomainOf)
    const iconRes = await ipcHandlers.get('icon:resolve')(mainEvt, HTTPS + 'github.com');
    assert.ok(iconRes === null || (typeof iconRes === 'object' && typeof iconRes.src === 'string'));

    // Verify pop:open (toolbar Extensions / Page Settings / Zoom popup) runs without ReferenceError
    const popOpen = ipcListeners.get('pop:open');
    assert.equal(typeof popOpen, 'function', 'pop:open IPC listener registered');
    await popOpen(mainEvt, {
      bounds: { x: 100, y: 80, width: 316, height: 240 },
      html: '<div class="row"><a href="perch-pop://ext-open/abc">Ext</a><script>evil()</script></div>',
    });

    // Verify sys:perms:status runs without ReferenceError (e.g. calCache regression)
    assert.equal(typeof ipcHandlers.get('sys:perms:status'), 'function', 'sys:perms:status handler registered');
    const permRes = await ipcHandlers.get('sys:perms:status')(mainEvt);
    assert.equal(typeof permRes.calendar, 'string', 'sys:perms:status returns calendar status');

    // Trigger before-quit listeners to verify bgMonitors / store flush teardown has no ReferenceError
    for (const fn of (appListeners.get('before-quit') || [])) {
      fn();
    }
  } finally {
    process.argv = origArgv;
    for (const t of trackedIntervals) clearInterval(t);
    for (const t of trackedTimeouts) clearTimeout(t);
    global.setInterval = origSetInterval;
    global.setTimeout = origSetTimeout;
    Module._load = prevLoad;
    fs.rmSync(tmpUserData, { recursive: true, force: true });
  }
});

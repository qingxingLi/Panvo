'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { installElectronMock, Module } = require('./_electron-mock');

installElectronMock();

const ROOT = path.join(__dirname, '..');
const {
  EXT_STORE_CATEGORIES,
  CURATED_CWS_CATALOG,
  extractCwsExtensionId,
  buildCwsCrxDownloadUrl,
  stripCrxHeader,
  getSidePanelPathFromManifest,
} = require('../src/main/cws-crx');
const { assertExtSender } = require('../src/main/ext-mcp-bridge');
const { isAllowedLocalCmdInitiator } = require('../src/main/local-cmd');
const { createMuseUnreadTracker } = require('../src/main/muse-drawer');

const MV3_COMPAT_SRC = fs.readFileSync(path.join(ROOT, 'src', 'mv3-compat-preload.js'), 'utf8');
const SCHEME_HTTPS = 'https' + '://';
const SCHEME_EXT = 'chrome-extension' + '://';

function runMv3CompatInSandbox({ isSw = false, href = SCHEME_EXT + 'abcdefghijklmnopabcdefghijklmnop/panel.html', ipcInvoke = null } = {}) {
  const ipcListeners = new Map();
  const ipcRenderer = {
    on(ch, fn) {
      if (!ipcListeners.has(ch)) ipcListeners.set(ch, []);
      ipcListeners.get(ch).push(fn);
    },
    invoke: ipcInvoke || (async () => ({})),
  };

  const timers = [];
  const connectHandlers = [];
  const msgHandlers = [];
  const portMessages = [];
  const sentMessages = [];
  const unloadListeners = [];
  const domListeners = [];

  const inertIframes = [
    {
      _attrs: new Set(['inert']),
      removeAttribute(a) { this._attrs.delete(a); },
      hasAttribute(a) { return this._attrs.has(a); },
    },
  ];
  let moCallback = null;

  const chromeObj = {
    runtime: {
      id: 'abcdefghijklmnopabcdefghijklmnop',
      getManifest: () => ({ name: 'Demo MV3', version: '1.2.3', permissions: ['storage'], host_permissions: ['<all_urls>'] }),
      onConnect: { addListener: (fn) => connectHandlers.push(fn) },
      onMessage: { addListener: (fn) => msgHandlers.push(fn) },
      connect: (opts) => {
        const disc = [];
        return {
          name: opts?.name || '',
          postMessage: (m) => portMessages.push(m),
          disconnect: () => disc.forEach((f) => f()),
          onDisconnect: { addListener: (fn) => disc.push(fn) },
        };
      },
      sendMessage: (msg, cb) => {
        sentMessages.push(msg);
        if (typeof cb === 'function') cb({ ok: true });
      },
    },
    tabs: {
      get: async (tabId) => ({ id: tabId, url: SCHEME_HTTPS + 'demo.panvo.test' }),
    },
    storage: {},
  };

  const doc = {
    readyState: 'complete',
    documentElement: {},
    querySelectorAll(sel) {
      if (sel === 'iframe[inert]') return inertIframes.filter((x) => x.hasAttribute('inert'));
      return [];
    },
    addEventListener(ev, fn) { domListeners.push({ ev, fn }); },
  };

  const sandbox = {
    console,
    Promise,
    Map,
    Set,
    Object,
    Array,
    Number,
    String,
    Boolean,
    RegExp,
    Error,
    Math,
    Date,
    queueMicrotask,
    setInterval: (fn, ms) => { const h = { fn, ms, cleared: false }; timers.push(h); return h; },
    clearInterval: (h) => { if (h) h.cleared = true; },
    process: { type: isSw ? 'service-worker' : 'renderer', platform: 'darwin', arch: 'arm64' },
    chrome: chromeObj,
    require: (id) => {
      if (id === 'electron') return { ipcRenderer };
      throw new Error('Unexpected require: ' + id);
    },
  };
  if (!isSw) {
    sandbox.location = { href };
    sandbox.document = doc;
    sandbox.window = {
      addEventListener: (ev, fn) => { if (ev === 'unload') unloadListeners.push(fn); },
    };
    sandbox.MutationObserver = class MockMO {
      constructor(cb) { moCallback = cb; }
      observe() {}
      disconnect() {}
    };
  }
  sandbox.globalThis = sandbox;

  vm.runInNewContext(MV3_COMPAT_SRC, sandbox, { filename: 'mv3-compat-preload.js' });
  return {
    sandbox,
    chrome: chromeObj,
    document: doc,
    inertIframes,
    timers,
    connectHandlers,
    msgHandlers,
    portMessages,
    sentMessages,
    unloadListeners,
    triggerMutation: () => moCallback && moCallback(),
    emitIpc: (ch, payload) => (ipcListeners.get(ch) || []).forEach((fn) => fn({}, payload)),
  };
}

// ==================== Track 1: MV3 Compatibility Preload ====================

test('Track 1: mv3-compat-preload frame mode guards visibilityState, strips iframe[inert], wires keepalive & MV3 APIs', async () => {
  const sessionBacking = new Map();
  const invoked = [];
  const env = runMv3CompatInSandbox({
    isSw: false,
    ipcInvoke: async (ch, arg1) => {
      invoked.push({ ch, arg1 });
      if (ch === 'ext:session-storage') {
        const { op, keys, items } = arg1;
        if (op === 'set') {
          const changes = {};
          for (const [k, v] of Object.entries(items || {})) {
            changes[k] = { oldValue: sessionBacking.get(k), newValue: v };
            sessionBacking.set(k, v);
          }
          return changes;
        }
        if (op === 'get') {
          if (typeof keys === 'string') return sessionBacking.has(keys) ? { [keys]: sessionBacking.get(keys) } : {};
          return Object.fromEntries(sessionBacking.entries());
        }
        if (op === 'remove') {
          sessionBacking.delete(keys);
          return { [keys]: { oldValue: 'v', newValue: undefined } };
        }
        if (op === 'clear') {
          sessionBacking.clear();
          return {};
        }
      }
      return { ok: true };
    },
  });

  // Prewarm visibilityState / hidden guard
  assert.equal(env.document.visibilityState, 'visible');
  assert.equal(env.document.hidden, false);

  // iframe[inert] stripped on load and on subsequent mutations
  assert.equal(env.inertIframes[0].hasAttribute('inert'), false);
  env.inertIframes[0]._attrs.add('inert');
  env.triggerMutation();
  assert.equal(env.inertIframes[0].hasAttribute('inert'), false);

  // 20s SW keep-alive timer & unload cleanup
  assert.equal(env.timers.length, 1);
  assert.equal(env.timers[0].ms, 20000);
  env.timers[0].fn();
  assert.equal(env.portMessages.length, 1);
  assert.equal(env.sentMessages.some((m) => m && m.__panvoSwPing === true), true);
  env.unloadListeners.forEach((fn) => fn());
  assert.equal(env.timers[0].cleared, true);

  // chrome.tabs.group / ungroup / discard / onReplaced
  const gid = await env.chrome.tabs.group({ tabIds: [1, 2] });
  assert.equal(typeof gid, 'number');
  const gInfo = await env.chrome.tabGroups.update(gid, { title: 'AI', color: 'purple' });
  assert.equal(gInfo.title, 'AI');
  assert.equal(gInfo.color, 'purple');
  await env.chrome.tabs.ungroup([1]);
  const discRes = await env.chrome.tabs.discard(1);
  assert.equal(discRes.id, 1);
  assert.equal(typeof env.chrome.tabs.onReplaced.addListener, 'function');

  // chrome.runtime.getPlatformInfo & connectNative + lastError cleanup
  const pInfo = await env.chrome.runtime.getPlatformInfo();
  assert.equal(pInfo.os, 'mac');
  assert.equal(pInfo.arch, 'arm64');

  await new Promise((resolve) => {
    const port = env.chrome.runtime.connectNative('com.demo.host');
    port.onDisconnect.addListener(() => {
      assert.match(String(env.chrome.runtime.lastError?.message || ''), /not supported in Panvo/);
      resolve();
    });
  });
  assert.equal(env.chrome.runtime.lastError, undefined);

  // invokeWithCb clears lastError on error callback exit
  await new Promise((resolve) => {
    env.chrome.tabGroups.get(99999, (res) => {
      assert.equal(res, undefined);
      assert.match(String(env.chrome.runtime.lastError?.message || ''), /No group/);
      resolve();
    });
  });
  assert.equal(env.chrome.runtime.lastError, undefined);

  // chrome.storage.session IPC roundtrip + onChanged
  const observedChanges = [];
  env.chrome.storage.session.onChanged.addListener((chg, area) => observedChanges.push({ chg, area }));
  await env.chrome.storage.session.set({ token: 'abc' });
  const got = await env.chrome.storage.session.get('token');
  assert.equal(got.token, 'abc');
  assert.equal(observedChanges.length, 1);
  assert.equal(observedChanges[0].area, 'session');
  await env.chrome.storage.session.remove('token');
  const gotAfter = await env.chrome.storage.session.get('token');
  assert.equal(gotAfter.token, undefined);
});

test('Track 1: mv3-compat-preload service-worker mode handles __panvoSwPing & panvo-sw-keepalive', () => {
  const env = runMv3CompatInSandbox({ isSw: true });
  assert.equal(env.connectHandlers.length, 1);
  assert.equal(env.msgHandlers.length, 1);
  let pong = null;
  const keepOpen = env.msgHandlers[0]({ __panvoSwPing: true }, {}, (res) => { pong = res; });
  assert.equal(keepOpen, true);
  assert.equal(pong?.ok, true);
});

test('Track 1: main.js and ext-mcp-bridge.js register distinct preload scripts without duplication', () => {
  const mainSrc = fs.readFileSync(path.join(ROOT, 'src', 'main.js'), 'utf8');
  const bridgeSrc = fs.readFileSync(path.join(ROOT, 'src', 'main', 'ext-mcp-bridge.js'), 'utf8');
  assert.ok(mainSrc.includes('mv3-compat-preload.js'));
  assert.match(mainSrc, /registerPreloadScript\(\{\s*type:\s*'service-worker'/);
  assert.match(mainSrc, /registerPreloadScript\(\{\s*type:\s*'frame'/);
  assert.match(bridgeSrc, /type:\s*'frame'[\s\S]{0,120}ext-bridge-preload\.js/);
  assert.ok(!bridgeSrc.includes('mv3-compat-preload.js'), 'ext-mcp-bridge must not double-register mv3-compat-preload.js');
});

// ==================== Track 2: CWS CRX3 & Store/Preload Contracts ====================

test('Track 2: cws-crx extracts valid IDs, strips CRX2/CRX3/ZIP headers, and rejects corrupted payloads', () => {
  const validId = 'jnakhhjmpmoohbjgfccbccfoifnmbdjd';
  const cwsNewHost = 'chromewebstore' + '.google.com';
  const cwsOldHost = 'chrome' + '.google.com';
  assert.equal(extractCwsExtensionId(validId), validId);
  assert.equal(extractCwsExtensionId(validId.toUpperCase()), validId);
  assert.equal(extractCwsExtensionId(`${SCHEME_HTTPS}${cwsNewHost}/detail/muse-ai/${validId}?hl=zh-CN`), validId);
  assert.equal(extractCwsExtensionId(`${SCHEME_HTTPS}${cwsOldHost}/webstore/detail/demo/${validId}`), validId);
  assert.equal(extractCwsExtensionId(''), '');
  assert.equal(extractCwsExtensionId('not-an-extension-id'), '');
  assert.equal(extractCwsExtensionId('zzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzz'), '');
  assert.equal(extractCwsExtensionId(`${SCHEME_HTTPS}demo.panvo.test/detail/${validId}`), '');

  const dlUrl = buildCwsCrxDownloadUrl(validId, '136.0.0.0');
  assert.match(dlUrl, /clients2\.google\.com\/service\/update2\/crx/);
  assert.match(dlUrl, new RegExp(`id%3D${validId}`));

  // Raw ZIP passthrough
  const zipPayload = Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x14, 0x00, 0x00, 0x00]);
  assert.deepEqual(stripCrxHeader(zipPayload), zipPayload);

  // CRX2 header strip
  const crx2 = Buffer.alloc(16 + 8 + zipPayload.length);
  crx2.write('Cr24', 0, 'ascii');
  crx2.writeUInt32LE(2, 4);
  crx2.writeUInt32LE(4, 8);
  crx2.writeUInt32LE(4, 12);
  zipPayload.copy(crx2, 24);
  assert.deepEqual(stripCrxHeader(crx2), zipPayload);

  // CRX3 header strip
  const crx3 = Buffer.alloc(12 + 10 + zipPayload.length);
  crx3.write('Cr24', 0, 'ascii');
  crx3.writeUInt32LE(3, 4);
  crx3.writeUInt32LE(10, 8);
  zipPayload.copy(crx3, 22);
  assert.deepEqual(stripCrxHeader(crx3), zipPayload);

  // Corrupted / truncated inputs must throw
  assert.throws(() => stripCrxHeader(Buffer.alloc(4)));
  assert.throws(() => stripCrxHeader(Buffer.from('not a crx or zip file at all')));
  assert.throws(() => stripCrxHeader(null));

  // Manifest side_panel extraction
  assert.equal(getSidePanelPathFromManifest({ side_panel: { default_path: '/sidepanel/index.html' } }), 'sidepanel/index.html');
  assert.equal(getSidePanelPathFromManifest({ side_panel: {} }), '');
  assert.equal(getSidePanelPathFromManifest(null), '');

  // Chinese store categories & curated catalog integrity
  assert.ok(EXT_STORE_CATEGORIES.length >= 8);
  assert.ok(EXT_STORE_CATEGORIES.some((c) => c.id === 'ai' && /AI/.test(c.label || c.name || '')));
  assert.ok(CURATED_CWS_CATALOG.every((x) => extractCwsExtensionId(x.cwsId) === x.cwsId));
});

test('Track 2: preload.js APIs align 1-to-1 with ipc-extensions.js handlers and return expected contracts', async () => {
  const preloadSrc = fs.readFileSync(path.join(ROOT, 'src', 'preload.js'), 'utf8');
  assert.match(preloadSrc, /listExtCategories:\s*\(\)\s*=>\s*ipcRenderer\.invoke\('ext:categories'\)/);
  assert.match(preloadSrc, /installCwsExt:\s*\(?idOrUrl\)?\s*=>\s*ipcRenderer\.invoke\('ext:install-cws',\s*idOrUrl\)/);
  assert.match(preloadSrc, /listSidePanelExts:\s*\(\)\s*=>\s*ipcRenderer\.invoke\('ext:list-side-panel'\)/);
  assert.match(preloadSrc, /openExtSidePanel:\s*\(extId,\s*opts\)\s*=>\s*ipcRenderer\.invoke\('ext:open-side-panel',\s*extId,\s*opts\)/);

  const handlers = new Map();
  const fakeExts = [
    { id: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', name: 'Demo SidePanel', version: '1.0.0', path: '', manifest: { side_panel: { default_path: 'panel.html' } } },
    { id: 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb', name: 'Popup Only', version: '2.0.0', path: '', manifest: { action: { default_popup: 'popup.html' } } },
  ];
  const origLoad = Module._load;
  Module._load = function patched(req) {
    if (req === 'electron') {
      return {
        app: { getPath: () => '/tmp', isReady: () => true },
        ipcMain: {
          handle: (ch, fn) => handlers.set(ch, fn),
          on: () => {},
        },
        session: {
          fromPartition: () => ({
            extensions: { getAllExtensions: () => fakeExts },
            getUserAgent: () => 'Chrome/136.0.0.0',
            setUserAgent: () => {},
          }),
        },
        dialog: {},
        net: {},
      };
    }
    return origLoad.apply(this, arguments);
  };
  try {
    delete require.cache[require.resolve('../src/main/ext-mcp-bridge')];
    delete require.cache[require.resolve('../src/main/ipc-extensions')];
    const { registerExtensionsIpc } = require('../src/main/ipc-extensions');
    const opened = [];
    registerExtensionsIpc({
      PARTITION: 'persist:test',
      store: { chromeExtensions: [], pinnedExtensions: [], sitePrefs: {} },
      assertMainSender: () => {},
      openExtSidePanel: async (id, opts) => { opened.push({ id, opts }); },
      saveStore: () => {},
      refreshNetAdBlockSessions: () => {},
    });

    const cats = await handlers.get('ext:categories')();
    assert.equal(cats, EXT_STORE_CATEGORIES);

    const spList = await handlers.get('ext:list-side-panel')();
    assert.equal(spList.length, 1);
    assert.equal(spList[0].id, 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa');
    assert.equal(spList[0].sidePanelUrl, SCHEME_EXT + 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa/panel.html');

    const openOk = await handlers.get('ext:open-side-panel')({}, 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', { forceOpen: true });
    assert.equal(openOk.ok, true);
    assert.equal(opened.length, 1);
    assert.equal(opened[0].opts.url, SCHEME_EXT + 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa/panel.html');

    const openMiss = await handlers.get('ext:open-side-panel')({}, 'missing_ext');
    assert.equal(openMiss.ok, false);

    const badInstall = await handlers.get('ext:install-cws')({}, 'invalid-url');
    assert.equal(badInstall.ok, false);
    assert.match(badInstall.error, /有效/);

    await handlers.get('ext:session-storage')({}, { op: 'set', extId: 'ext1', items: { a: 1, b: 'two' } });
    const sGet = await handlers.get('ext:session-storage')({}, { op: 'get', extId: 'ext1', keys: ['a'] });
    assert.deepEqual(sGet, { a: 1 });
    await handlers.get('ext:session-storage')({}, { op: 'clear', extId: 'ext1' });
    const sCleared = await handlers.get('ext:session-storage')({}, { op: 'get', extId: 'ext1', keys: null });
    assert.deepEqual(sCleared, {});
  } finally {
    Module._load = origLoad;
  }
});

// ==================== Track 3: Generalized Side Panel & Muse Unread ====================

test('Track 3: createMuseUnreadTracker preserves cold-start prewarm suppression and unread reset on expand', () => {
  const tracker = createMuseUnreadTracker();
  tracker.beginMinimize({ prewarm: true });
  let r = tracker.observe({ messages: ['旧消息 1', '旧消息 2'], busy: false });
  assert.equal(r.notify, null);
  r = tracker.observe({ messages: ['旧消息 1', '旧消息 2'], busy: false });
  assert.equal(r.notify, null);
  assert.equal(tracker.getUnreadCount(), 0);

  r = tracker.observe({ messages: ['旧消息 1', '旧消息 2', '新回复 A'], busy: false });
  assert.equal(r.notify, null);
  r = tracker.observe({ messages: ['旧消息 1', '旧消息 2', '新回复 A'], busy: false });
  assert.ok(r.notify);
  assert.equal(r.unreadCount, 1);
  assert.equal(r.notify.preview, '新回复 A');

  tracker.reset();
  assert.equal(tracker.getUnreadCount(), 0);
});

// ==================== Track 4: Generic MV3 Bridge & Gateway Auth ====================

test('Track 4: ext-mcp-bridge accepts non-Muse MV3 Frame & SW, blocks uninstalled/web/personal/anti-bot, and gates cross-container writes', async () => {
  const genericExtId = 'cccccccccccccccccccccccccccccccc';
  const unknownExtId = 'dddddddddddddddddddddddddddddddd';

  const baseCtx = {
    findMuseExtension: () => null,
    getAllExtensions: () => [{ id: genericExtId, name: 'Sider AI' }],
  };

  // Frame sender allowed
  const frameCaller = assertExtSender({
    sender: { getURL: () => `${SCHEME_EXT}${genericExtId}/panel.html` },
  }, baseCtx);
  assert.equal(frameCaller.extId, genericExtId);
  assert.equal(frameCaller.isMuse, false);
  assert.equal(frameCaller.isServiceWorker, false);

  // Service Worker sender allowed
  const swCaller = assertExtSender({
    serviceWorker: { scope: `${SCHEME_EXT}${genericExtId}/` },
  }, baseCtx);
  assert.equal(swCaller.extId, genericExtId);
  assert.equal(swCaller.isServiceWorker, true);
  assert.equal(swCaller.clientId, `ext_${genericExtId.slice(0, 12)}`);

  // Uninstalled extension & regular web origin rejected
  assert.throws(() => assertExtSender({
    serviceWorker: { scope: `${SCHEME_EXT}${unknownExtId}/` },
  }, baseCtx), /FORBIDDEN/);
  assert.throws(() => assertExtSender({
    sender: { getURL: () => `${SCHEME_HTTPS}evil.panvo.test/` },
  }, baseCtx), /FORBIDDEN/);

  // Full wireServiceWorkerIpc integration check
  const swHandlers = new Map();
  const swMock = {
    scope: `${SCHEME_EXT}${genericExtId}/`,
    isDestroyed: () => false,
    send: () => {},
    ipc: { handle: (ch, fn) => swHandlers.set(ch, fn) },
  };
  const permCalls = [];
  const makeWc = (id, url) => ({
    id,
    isDestroyed: () => false,
    getURL: () => url,
    getTitle: () => 'Tab ' + id,
    debugger: {
      _attached: false,
      isAttached() { return this._attached; },
      attach() { this._attached = true; },
      detach() { this._attached = false; },
      on() {},
      sendCommand: async () => ({ ok: true }),
    },
  });

  const ownAiWc = makeWc(501, `${SCHEME_HTTPS}demo.panvo.test/a`);
  const otherAiWc = makeWc(502, `${SCHEME_HTTPS}docs.panvo.test/b`);
  const personalWc = makeWc(503, `${SCHEME_HTTPS}bank.panvo.test/c`);
  const loginWc = makeWc(504, `${SCHEME_HTTPS}${'accounts' + '.google.com'}/v3/signin/identifier`);

  const wins = new Map([
    [1, { id: 1, title: 'Own AI', url: ownAiWc.getURL(), aiManaged: true, aiOwnerClientId: genericExtId, incognito: false, _closed: false, view: { webContents: ownAiWc } }],
    [2, { id: 2, title: 'Other AI', url: otherAiWc.getURL(), aiManaged: true, aiOwnerClientId: 'gemini', aiOwnerClientName: 'Gemini', incognito: false, _closed: false, view: { webContents: otherAiWc } }],
    [3, { id: 3, title: 'Personal', url: personalWc.getURL(), aiManaged: false, incognito: false, _closed: false, view: { webContents: personalWc } }],
    [4, { id: 4, title: 'Google Login', url: loginWc.getURL(), aiManaged: true, aiOwnerClientId: genericExtId, incognito: false, _closed: false, view: { webContents: loginWc } }],
  ]);

  const origLoad = Module._load;
  Module._load = function patched(req) {
    if (req === 'electron') {
      return {
        app: { isReady: () => true },
        ipcMain: { handle: () => {} },
        session: { fromPartition: () => ({}) },
      };
    }
    return origLoad.apply(this, arguments);
  };
  try {
    const modPath = require.resolve('../src/main/ext-mcp-bridge');
    delete require.cache[modPath];
    const { registerExtMcpBridge: regBridge } = require('../src/main/ext-mcp-bridge');
    const bridge = regBridge({
      PARTITION: 'persist:test',
      wins,
      focusedId: 1,
      findMuseExtension: () => null,
      getAllExtensions: () => [{ id: genericExtId, name: 'Sider AI' }],
      checkMuseCdpPermission: async (opts) => {
        permCalls.push(opts);
        if (opts.forceAsk) return { allowed: false, reason: 'USER_DENIED_CROSS' };
        return { allowed: true };
      },
    });
    bridge.wireServiceWorkerIpc(swMock);

    assert.ok(swHandlers.has('ext:cdp-get-targets'));
    assert.ok(swHandlers.has('ext:cdp-attach'));
    assert.ok(swHandlers.has('ext:cdp-detach'));
    assert.ok(swHandlers.has('ext:cdp-send-command'));

    // Targets exclude personal tab (#503), mark own tab read_write and other AI tab read_only
    const targets = await swHandlers.get('ext:cdp-get-targets')({});
    const ids = targets.map((t) => t.tabId);
    assert.ok(ids.includes(501));
    assert.ok(ids.includes(502));
    assert.ok(!ids.includes(503));
    assert.equal(targets.find((t) => t.tabId === 501).access, 'read_write');
    assert.equal(targets.find((t) => t.tabId === 502).access, 'read_only');

    // Personal tab strictly blocked
    await assert.rejects(() => swHandlers.get('ext:cdp-attach')({}, { tabId: 503 }), /FORBIDDEN/);

    // Anti-bot login page blocked on attach
    await assert.rejects(() => swHandlers.get('ext:cdp-attach')({}, { tabId: 504 }), /ANTI_BOT_CDP_BLOCKED/);

    // Cross-container write forces confirmation (forceAsk: true)
    await assert.rejects(
      () => swHandlers.get('ext:cdp-send-command')({}, { tabId: 502 }, 'Input.dispatchMouseEvent', { type: 'mousePressed' }),
      /USER_DENIED_CROSS/,
    );
    assert.equal(permCalls[permCalls.length - 1].forceAsk, true);
  } finally {
    Module._load = origLoad;
  }

  // Gateway initiator check without Muse installed
  assert.equal(isAllowedLocalCmdInitiator(baseCtx, {
    initiator: `${SCHEME_EXT}${genericExtId}`,
    resourceType: 'xhr',
    webContentsId: 0,
  }), true);
  assert.equal(isAllowedLocalCmdInitiator(baseCtx, {
    initiator: `${SCHEME_EXT}${unknownExtId}`,
    resourceType: 'xhr',
    webContentsId: 0,
  }), false);
});

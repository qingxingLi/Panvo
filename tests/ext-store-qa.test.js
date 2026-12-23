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

// ==================== Round 2 Closed-Loop Regression Assertions (fe7421f) ====================

test('Round 2 Bug 1: ipc-extensions mirrors ext:session-storage & ext:open-side-panel to running and newly started SWs', async () => {
  const swEvents = new Map();
  const makeMockSw = (id) => {
    const map = new Map();
    return {
      id,
      scope: `${SCHEME_EXT}aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa/`,
      isDestroyed: () => false,
      ipc: { handle: (ch, fn) => map.set(ch, fn) },
      handlers: map,
    };
  };
  const runningSw = makeMockSw(101);
  const startedSw = makeMockSw(102);
  const regSw = makeMockSw(103);
  const swById = new Map([
    [runningSw.id, runningSw],
    [startedSw.id, startedSw],
    [regSw.id, regSw],
  ]);

  const fakeExts = [
    { id: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', name: 'Demo SidePanel', version: '1.0.0', path: '', manifest: { side_panel: { default_path: 'panel.html' } } },
  ];
  const origLoad = Module._load;
  Module._load = function patched(req) {
    if (req === 'electron') {
      return {
        app: { getPath: () => '/tmp', isReady: () => true },
        ipcMain: { handle: () => {}, on: () => {} },
        session: {
          fromPartition: () => ({
            extensions: { getAllExtensions: () => fakeExts },
            getUserAgent: () => 'Chrome/136.0.0.0',
            setUserAgent: () => {},
            serviceWorkers: {
              getAllRunning: () => ({ [runningSw.id]: runningSw }),
              getFromVersionID: (vid) => swById.get(vid),
              on: (ev, fn) => {
                if (!swEvents.has(ev)) swEvents.set(ev, []);
                swEvents.get(ev).push(fn);
              },
            },
          }),
        },
        dialog: {},
        net: {},
      };
    }
    return origLoad.apply(this, arguments);
  };
  try {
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

    // Already running SW must be wired immediately
    assert.ok(runningSw.handlers.has('ext:session-storage'));
    assert.ok(runningSw.handlers.has('ext:open-side-panel'));

    // Newly started SW via running-status-changed
    for (const fn of swEvents.get('running-status-changed') || []) {
      fn({ versionId: startedSw.id, runningStatus: 'running' });
    }
    assert.ok(startedSw.handlers.has('ext:session-storage'));
    assert.ok(startedSw.handlers.has('ext:open-side-panel'));

    // Newly registered SW via registration-completed
    for (const fn of swEvents.get('registration-completed') || []) {
      fn({ versionId: regSw.id });
    }
    assert.ok(regSw.handlers.has('ext:session-storage'));
    assert.ok(regSw.handlers.has('ext:open-side-panel'));

    // Roundtrip via SW ipc handler
    await runningSw.handlers.get('ext:session-storage')({}, { op: 'set', extId: 'sw-ext', items: { k: 'v1' } });
    const got = await startedSw.handlers.get('ext:session-storage')({}, { op: 'get', extId: 'sw-ext', keys: 'k' });
    assert.deepEqual(got, { k: 'v1' });

    const openRes = await regSw.handlers.get('ext:open-side-panel')({}, 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', { forceOpen: true });
    assert.equal(openRes.ok, true);
    assert.equal(opened.length, 1);
  } finally {
    Module._load = origLoad;
  }
});

test('Round 2 Bug 2: mv3-compat-preload debugger.getTargets invokes ext:cdp-get-targets & events parse payload.source', async () => {
  const calls = [];
  const mockTargets = [{ id: 't1', tabId: 501, type: 'page', title: 'AI Tab' }];
  const env = runMv3CompatInSandbox({
    isSw: false,
    ipcInvoke: async (ch, ...args) => {
      calls.push({ ch, args });
      if (ch === 'ext:cdp-get-targets') return mockTargets;
      return { ok: true };
    },
  });

  const gotTargets = await env.chrome.debugger.getTargets();
  assert.deepEqual(gotTargets, mockTargets);
  assert.ok(calls.some((c) => c.ch === 'ext:cdp-get-targets'));

  const events = [];
  const detaches = [];
  env.chrome.debugger.onEvent.addListener((src, method, params) => events.push({ src, method, params }));
  env.chrome.debugger.onDetach.addListener((src, reason) => detaches.push({ src, reason }));

  // Nested payload.source.tabId format (from ext-mcp-bridge)
  env.emitIpc('ext:cdp-event', { source: { tabId: 501 }, method: 'Page.loadEventFired', params: { ts: 1 } });
  env.emitIpc('ext:cdp-detach', { source: { tabId: 501 }, reason: 'target_closed' });
  assert.equal(events.length, 1);
  assert.equal(events[0].src.tabId, 501);
  assert.equal(events[0].method, 'Page.loadEventFired');
  assert.equal(detaches.length, 1);
  assert.equal(detaches[0].src.tabId, 501);
  assert.equal(detaches[0].reason, 'target_closed');

  // Legacy flat payload.tabId fallback still works
  env.emitIpc('ext:cdp-event', { tabId: 502, method: 'Runtime.consoleAPICalled', params: {} });
  assert.equal(events[1].src.tabId, 502);
});

test('Round 2 Bug 3: ai-drawer.js & settings-muse.js jump to Store AI category in two-step sequence', () => {
  const aiDrawerSrc = fs.readFileSync(path.join(ROOT, 'src', 'renderer', 'ai-drawer.js'), 'utf8');
  const settingsMuseSrc = fs.readFileSync(path.join(ROOT, 'src', 'renderer', 'settings-muse.js'), 'utf8');

  for (const [name, src] of [['ai-drawer.js', aiDrawerSrc], ['settings-muse.js', settingsMuseSrc]]) {
    assert.match(src, /openSystem\('store'\)/, `${name} must open store window`);
    assert.ok(src.includes('#wsa-cats') && src.includes('.wsapp-cat'), `${name} must locate top-level store categories`);
    assert.match(src, /浏览器插件/, `${name} must switch to 浏览器插件 category first`);
    assert.ok(src.includes('#wse-cat-tabs') && src.includes('[data-ext-cat="ai"]'), `${name} must then click AI sub-category tab`);
  }
});

test('Round 2 Bug 4: settings-muse.js & muse-side-panel-ui.js output real/19527 MCP port with Bearer auth header', () => {
  const { buildLocalMcpConfigJson, DEFAULT_MCP_PORT } = require('../src/main/muse-side-panel-ui');
  assert.equal(DEFAULT_MCP_PORT, 19527);

  // Default fallback port + placeholder Bearer token
  const defaultCfg = JSON.parse(buildLocalMcpConfigJson({}));
  assert.match(defaultCfg.mcpServers.panvo.url, /:19527\/mcp$/);
  assert.match(defaultCfg.mcpServers.panvo.headers.Authorization, /^Bearer /);

  // Live mcpManager status port & token override
  const liveCfg = JSON.parse(buildLocalMcpConfigJson({
    mcpManager: { getStatus: () => ({ port: 19888, token: 'tok-live-xyz' }) },
  }));
  assert.match(liveCfg.mcpServers.panvo.url, /:19888\/mcp$/);
  assert.equal(liveCfg.mcpServers.panvo.headers.Authorization, 'Bearer tok-live-xyz');

  // Renderer settings-muse.js aligns with api.mcpStatus(), 19527 fallback, and Bearer header
  const settingsMuseSrc = fs.readFileSync(path.join(ROOT, 'src', 'renderer', 'settings-muse.js'), 'utf8');
  assert.match(settingsMuseSrc, /api\.mcpStatus/);
  assert.match(settingsMuseSrc, /19527/);
  assert.match(settingsMuseSrc, /`Bearer \$\{token/);
  assert.match(settingsMuseSrc, /Authorization:\s*authVal/);
});

test('Round 2 Bug 5: local-cmd validateLocalCmdOrigin strictly fails closed (403) when 0 extensions installed', () => {
  const { validateLocalCmdOrigin } = require('../src/main/local-cmd');
  const emptyCtx = {
    findMuseExtension: () => null,
    getAllExtensions: () => [],
  };

  // No Origin header -> allowed (non-CORS loopback/direct request)
  assert.equal(validateLocalCmdOrigin(emptyCtx, '').allowed, true);

  // External web Origin -> 403
  const extWeb = validateLocalCmdOrigin(emptyCtx, `${SCHEME_HTTPS}evil.panvo.test`);
  assert.equal(extWeb.allowed, false);
  assert.equal(extWeb.status, 403);

  // Arbitrary chrome-extension:// Origin when 0 extensions installed -> 403 (fail-closed)
  const fakeExt = validateLocalCmdOrigin(emptyCtx, `${SCHEME_EXT}eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee`);
  assert.equal(fakeExt.allowed, false);
  assert.equal(fakeExt.status, 403);

  // Installed extension Origin -> allowed
  const installedCtx = {
    findMuseExtension: () => null,
    getAllExtensions: () => [{ id: 'eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee', name: 'Installed Ext' }],
  };
  const okExt = validateLocalCmdOrigin(installedCtx, `${SCHEME_EXT}eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee`);
  assert.equal(okExt.allowed, true);
});

test('Round 2 Split Contract: initMuseDrawer mounts all 33 ctx methods and preserves module exports', () => {
  const museDrawer = require('../src/main/muse-drawer');
  assert.equal(typeof museDrawer.initMuseDrawer, 'function');
  assert.equal(typeof museDrawer.createMuseUnreadTracker, 'function');
  assert.equal(typeof museDrawer.diffMuseAppendedMessages, 'function');

  const ctx = {
    PARTITION: 'persist:test',
    wins: new Map(),
    store: { settings: { language: 'zh-CN' } },
    getMuseConfig: () => ({}),
  };
  museDrawer.initMuseDrawer(ctx);

  const expectedMethods = [
    'closeExtPopupView', 'dismissExtPopupView', 'openExtPopupView', 'openExtSidePanel',
    'listSidePanelExtensions', 'findMuseExtension', 'ensureCmdChannelView', 'teardownCmdChannelView',
    'recreateCmdChannelView', 'isMuseGatewayLocked', 'prewarmMuseDrawer', 'toggleExtDrawer',
    'openMuseDrawer', 'getMuseExtensionAuthStatus', 'triggerMuseAuthSync', 'isMuseDrawerSignedIn',
    'isMuseWebWindowSignedIn', 'stopMuseShellLoginPoll', 'getMuseDrawerWidth', 'getMuseDrawerBounds',
    'setMuseOrbActivity', 'syncMuseLanguage', 'applyMuseUiConfig', 'sendContextToMuse',
    'isMuseHostUrl', 'getMuseOverlayViews', 'hasFocusedExtPopup', 'focusExtPopupIfAlive',
    'ensureMuseGatewayAttachedIfOpen', 'repositionMuseViews', 'resetMuseViewsOnMainClosed',
    'closeUnpinnedExtPopup', 'syncMuseTheme',
  ];
  for (const m of expectedMethods) {
    assert.equal(typeof ctx[m], 'function', `ctx.${m} must be mounted by initMuseDrawer`);
  }
});

test('Option A: CWS detail page top-bar install button parsing, wiring, CSS, and tri-lingual i18n', () => {
  const { CURATED_CWS_CATALOG } = require('../src/main/cws-crx');
  const winSrc = fs.readFileSync(path.join(ROOT, 'src/renderer/windows.js'), 'utf8');
  const popSrc = fs.readFileSync(path.join(ROOT, 'src/renderer/window-pop.js'), 'utf8');
  const cssSrc = fs.readFileSync(path.join(ROOT, 'src/styles/windows-dock.css'), 'utf8');
  const i18nSrc = fs.readFileSync(path.join(ROOT, 'src/renderer/i18n.js'), 'utf8');

  assert.match(winSrc, /class="tbtn wt-cws-install"/);
  assert.match(winSrc, /syncCwsInstallBtn\(W,st\.url\)/);
  assert.match(winSrc, /api\.installCwsExt\?\.\(cwsId\)/);
  assert.match(popSrc, /syncCwsInstallBtn\(W,W\.url\)/);
  assert.match(cssSrc, /\.win-tools \.wt-cws-install\.show\{/);
  assert.match(cssSrc, /body\.dark \.win-tools \.wt-cws-install\.show/);
  assert.match(i18nSrc, /'安装到 Panvo':'Install to Panvo'/);
  assert.match(i18nSrc, /'安装到 Panvo':'安裝到 Panvo'/);

  const fnMatch = winSrc.match(/function extractCwsExtIdFromUrl[\s\S]*?^}\nfunction isCwsExtInstalledInList[\s\S]*?^}/m);
  assert.ok(fnMatch, 'extractCwsExtIdFromUrl and isCwsExtInstalledInList must exist in src/renderer/windows.js');
  const { extractCwsExtIdFromUrl, isCwsExtInstalledInList } = new Function(`${fnMatch[0]}\nreturn { extractCwsExtIdFromUrl, isCwsExtInstalledInList };`)();

  const sample = CURATED_CWS_CATALOG[0];
  const sampleId = sample.cwsId;
  const sampleUrl = new URL(sample.home);
  assert.equal(extractCwsExtIdFromUrl(sample.home), sampleId);
  assert.equal(extractCwsExtIdFromUrl(`${sampleUrl.origin}/detail/sample-slug/${sampleId}?hl=zh-CN`), sampleId);
  assert.equal(extractCwsExtIdFromUrl(`${sampleUrl.origin}/`), '');
  assert.equal(extractCwsExtIdFromUrl(`${sampleUrl.origin}/search/${sampleId}`), '');
  assert.equal(extractCwsExtIdFromUrl(`http://localhost/detail/${sampleId}`), '');

  assert.equal(isCwsExtInstalledInList(sampleId, [{ id: sampleId }]), true);
  assert.equal(isCwsExtInstalledInList(sampleId, [{ id: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', path: `/Users/x/extensions/cws-${sampleId}` }]), true);
  assert.equal(isCwsExtInstalledInList(sampleId, [{ id: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', path: `C:\\Users\\x\\extensions\\cws-${sampleId}\\dist` }]), true);
  assert.equal(isCwsExtInstalledInList(sampleId, [{ id: 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb', path: '/Users/x/extensions/other' }]), false);
});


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

test('Round 2 Bug 3: ai-drawer.js & settings-muse.js jump to Store cleanly', () => {
  const aiDrawerSrc = fs.readFileSync(path.join(ROOT, 'src', 'renderer', 'ai-drawer.js'), 'utf8');
  const settingsMuseSrc = fs.readFileSync(path.join(ROOT, 'src', 'renderer', 'settings-muse.js'), 'utf8');

  assert.match(aiDrawerSrc, /openSystem\('store'\)/, 'ai-drawer.js must open store window');
  assert.ok(aiDrawerSrc.includes('#wsa-cats') && aiDrawerSrc.includes('.wsapp-cat'), 'ai-drawer.js must locate top-level store categories');
  assert.match(aiDrawerSrc, /浏览器插件/, 'ai-drawer.js must switch to 浏览器插件 category first');
  assert.ok(aiDrawerSrc.includes('#wse-cat-tabs') && aiDrawerSrc.includes('[data-ext-cat="ai"]'), 'ai-drawer.js must then click AI sub-category tab');

  // settings-muse.js now supports any extension as AI assistant and opens Panvo Store directly
  assert.match(settingsMuseSrc, /openSystem\('store'/, 'settings-muse.js must open store window');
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

  // Renderer settings-actions.js aligns with api.mcpStatus(), 19527 fallback, and Bearer header
  const settingsActionsSrc = fs.readFileSync(path.join(ROOT, 'src', 'renderer', 'settings-actions.js'), 'utf8');
  assert.match(settingsActionsSrc, /api\.mcpStatus/);
  assert.match(settingsActionsSrc, /19527/);
  assert.match(settingsActionsSrc, /Authorization:\s*'Bearer '\s*\+/);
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

  const fnMatch = winSrc.match(/function extractCwsExtIdFromUrl[\s\S]*?^}\r?\nfunction isCwsExtInstalledInList[\s\S]*?^}/m);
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

// ==================== Round 4 QA: Normal Popup Frame, ActiveTab, Ext Menu & CWS Toolbar (8c74492) ====================

function createExtSidePanelHarness({ dark = false, wins = new Map(), focusedId = null, sessionObj = {} } = {}) {
  const createdViews = [];
  const addedViews = [];
  const removedViews = [];
  let nextWcId = 900;

  class MockWebContentsView {
    constructor(opts) {
      this.opts = opts;
      this._bounds = null;
      this._visible = false;
      this._bg = null;
      this._radius = 0;
      const listeners = new Map();
      const onceListeners = new Map();
      const execScripts = [];
      let destroyed = false;
      let loadedUrl = '';
      const wc = {
        id: ++nextWcId,
        session: sessionObj,
        isDestroyed: () => destroyed,
        destroy: () => {
          if (destroyed) return;
          destroyed = true;
          wc.emit('destroyed');
        },
        loadURL: (u) => { loadedUrl = String(u || ''); return Promise.resolve(); },
        getURL: () => loadedUrl,
        isLoading: () => false,
        executeJavaScript: (js) => { execScripts.push(String(js)); return Promise.resolve(null); },
        insertCSS: () => Promise.resolve(),
        setWindowOpenHandler: () => {},
        focus: () => {},
        isFocused: () => false,
        setZoomFactor: () => {},
        setBackgroundThrottling: () => {},
        on: (ev, fn) => {
          if (!listeners.has(ev)) listeners.set(ev, []);
          listeners.get(ev).push(fn);
        },
        once: (ev, fn) => {
          if (!onceListeners.has(ev)) onceListeners.set(ev, []);
          onceListeners.get(ev).push(fn);
        },
        removeListener: (ev, fn) => {
          if (listeners.has(ev)) listeners.set(ev, listeners.get(ev).filter((f) => f !== fn));
          if (onceListeners.has(ev)) onceListeners.set(ev, onceListeners.get(ev).filter((f) => f !== fn));
        },
        emit: (ev, ...args) => {
          for (const fn of [...(listeners.get(ev) || [])]) fn(...args);
          const onces = onceListeners.get(ev) || [];
          onceListeners.delete(ev);
          for (const fn of onces) fn(...args);
        },
        _execScripts: execScripts,
      };
      this.webContents = wc;
      createdViews.push(this);
    }
    setBounds(b) { this._bounds = b; }
    getBounds() { return this._bounds || { x: 0, y: 0, width: 0, height: 0 }; }
    setVisible(v) { this._visible = Boolean(v); }
    setBackgroundColor(c) { this._bg = c; }
    setBorderRadius(r) { this._radius = r; }
  }

  const tabToWindow = new Map();
  const windowToActiveTab = new Map();
  const tabDetailsCache = new Map();
  const tabsSet = new Set();
  const addTabCalls = [];
  const selectTabCalls = [];
  const activatedIds = [];

  const chromeExts = {
    ctx: {
      session: sessionObj,
      store: {
        tabs: tabsSet,
        tabToWindow,
        windowToActiveTab,
        tabDetailsCache,
        lastFocusedWindowId: null,
        windowDetailsCache: new Map(),
        addWindow: () => {},
        getTabById: (id) => [...tabsSet].find((wc) => wc.id === id) || null,
        addTab: (wc, win) => { tabsSet.add(wc); tabToWindow.set(wc, win); },
        setActiveTab: (wc) => { windowToActiveTab.set(ctx.win, wc); },
      },
    },
    api: {
      tabs: {
        createTabDetails: (wc) => ({ id: wc.id, url: wc.getURL(), active: false, windowId: 1 }),
        onActivated: (id) => activatedIds.push(id),
      },
    },
    addTab: (wc, win) => {
      addTabCalls.push(wc.id);
      tabsSet.add(wc);
      tabToWindow.set(wc, win);
    },
    selectTab: (wc) => {
      selectTabCalls.push(wc.id);
    },
  };

  const ctx = {
    PARTITION: 'persist:test',
    wins,
    focusedId,
    store: { settings: { language: 'zh-CN' } },
    getMuseConfig: () => ({}),
    chromeExts,
    win: {
      id: 1,
      isDestroyed: () => false,
      getContentBounds: () => ({ x: 0, y: 0, width: 1280, height: 800 }),
      contentView: {
        addChildView: (v) => addedViews.push(v),
        removeChildView: (v) => removedViews.push(v),
      },
      webContents: { send: () => {}, focus: () => {} },
    },
  };

  const state = {
    MUSE_CWS_ID: 'jnakhhjmpmoohbjgfccbccfoifnmbdjd',
    MUSE_SHELL_HEADER_H: 34,
    MUSE_SHELL_PAD_X: 14,
    MUSE_SHELL_PAD_TOP: 8,
    MUSE_SHELL_PAD_BOTTOM: 22,
    MUSE_HOST_RE: /^https?:\/\/([^/]+\.)?(muse\.ai|museai\.com)(\/|$)/i,
    extPopupView: null,
    extPopupFrameView: null,
    extShellView: null,
    extAvatarView: null,
    extMorphView: null,
    extMorphReady: false,
    extPopupPinned: false,
    extPopupMinimized: false,
    extPopupPrewarmed: false,
    extPopupContentReady: false,
    extDrawerCompact: true,
    extDrawerSize: { width: 328, height: 480 },
    extShellGuideMode: false,
    activeSidePanelMeta: null,
    hooks: {},
  };

  const origLoad = Module._load;
  Module._load = function patched(req) {
    if (req === 'electron') {
      return {
        app: { getPath: () => '/tmp', isReady: () => true },
        WebContentsView: MockWebContentsView,
        webFrameMain: { fromId: () => null },
        session: { fromPartition: () => ({ extensions: { getAllExtensions: () => [] } }) },
        Menu: {},
        MenuItem: {},
        shell: {},
        clipboard: { writeText: () => {} },
        screen: { getCursorScreenPoint: () => ({ x: 0, y: 0 }) },
        nativeImage: {},
        nativeTheme: { shouldUseDarkColors: dark },
      };
    }
    return origLoad.apply(this, arguments);
  };
  let api;
  try {
    delete require.cache[require.resolve('../src/main/ext-side-panel')];
    const { initExtSidePanel } = require('../src/main/ext-side-panel');
    api = initExtSidePanel(ctx, state);
  } finally {
    Module._load = origLoad;
  }

  return {
    api,
    ctx,
    state,
    createdViews,
    addedViews,
    removedViews,
    addTabCalls,
    selectTabCalls,
    activatedIds,
    chromeExts,
  };
}

test('Round 4 Item 1: buildExtPopupFrameHTML & extPopupFrameView full lifecycle without affecting useHostShell=true', async () => {
  const { buildExtPopupFrameHTML } = require('../src/main/muse-side-panel-ui');
  const closeNav = ['panvo-ext', '://close'].join('');

  const lightHtml = decodeURIComponent(buildExtPopupFrameHTML({ dark: false }).replace(/^data:text\/html;charset=utf-8,/, ''));
  assert.match(lightHtml, /<body class="">/);
  assert.match(lightHtml, /padding:10px 16px 24px 16px/);
  assert.match(lightHtml, /border-radius:16px/);
  assert.match(lightHtml, /box-shadow:0 12px 26px/);
  assert.ok(lightHtml.includes(`if (!e.target.closest('.frame')) location.href = '${closeNav}'`));

  const darkHtml = decodeURIComponent(buildExtPopupFrameHTML({ dark: true }).replace(/^data:text\/html;charset=utf-8,/, ''));
  assert.match(darkHtml, /<body class="dark">/);
  assert.match(darkHtml, /body\.dark \.frame\{background:rgba\(26,28,36,\.95\)/);

  // Normal popup (useHostShell = false)
  const h = createExtSidePanelHarness({ dark: false });
  const extId = 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb';
  const ok = h.api.openExtPopupView({
    winId: null,
    extId,
    url: `${SCHEME_EXT}${extId}/popup.html`,
    anchor: { x: 900, y: 40, width: 28, height: 28 },
    pinned: false,
    isSidePanel: false,
  });
  assert.equal(ok, true);
  assert.ok(h.state.extPopupFrameView, 'normal popup must create extPopupFrameView');
  assert.equal(h.state.extShellView, null, 'normal popup must NOT create extShellView');
  assert.ok(h.state.extPopupView, 'normal popup must create extPopupView');

  // Bounds padding check: frame wraps popup + 34px Panvo header bar with +1px border + padX(16)/padTop(10)/padBottom(24)
  const pb = h.state.extPopupView.getBounds();
  const fb = h.state.extPopupFrameView.getBounds();
  assert.equal(pb.width, 360);
  assert.equal(pb.height, 500);
  assert.equal(fb.x, pb.x - 1 - 16);
  assert.equal(fb.y, pb.y - 34 - 1 - 10);
  assert.equal(fb.width, pb.width + 2 + 32);
  assert.equal(fb.height, pb.height + 34 + 2 + 34);

  // Overlay list includes both frame and popup
  const overlays = h.api.getMuseOverlayViews();
  assert.ok(overlays.includes(h.state.extPopupFrameView));
  assert.ok(overlays.includes(h.state.extPopupView));

  // Trigger reveal via did-finish-load and verify z-order (frame added before popup)
  h.addedViews.length = 0;
  h.state.extPopupView.webContents.emit('did-finish-load');
  await new Promise((r) => setTimeout(r, 70));
  assert.equal(h.state.extPopupFrameView._visible, true);
  assert.equal(h.state.extPopupView._visible, true);
  const frameIdx = h.addedViews.lastIndexOf(h.state.extPopupFrameView);
  const popupIdx = h.addedViews.lastIndexOf(h.state.extPopupView);
  assert.ok(frameIdx >= 0 && popupIdx > frameIdx, 'extPopupFrameView must be stacked behind extPopupView');

  // syncMuseTheme toggles dark class on frame & updates popup bg for non-Muse
  h.api.syncMuseTheme(true);
  assert.ok(h.state.extPopupFrameView.webContents._execScripts.some((s) => s.includes("classList.toggle('dark', true)")));
  assert.equal(h.state.extPopupView._bg, '#1e2028');
  h.api.syncMuseTheme(false);
  assert.ok(h.state.extPopupFrameView.webContents._execScripts.some((s) => s.includes("classList.toggle('dark', false)")));
  assert.equal(h.state.extPopupView._bg, '#ffffff');

  // Clicking outside frame sends panvo-ext close nav -> plays close animation and closes both frame and popup
  let prevented = false;
  const closingFrameRef = h.state.extPopupFrameView;
  closingFrameRef.webContents.emit('will-navigate', { preventDefault: () => { prevented = true; } }, closeNav);
  assert.equal(prevented, true);
  assert.ok(closingFrameRef.webContents._execScripts.some((s) => s.includes('__animatePopupClose')));
  await new Promise((r) => setTimeout(r, 180));
  assert.equal(h.state.extPopupFrameView, null);
  assert.equal(h.state.extPopupView, null);

  // Reopen & verify resetMuseViewsOnMainClosed destroys & clears extPopupFrameView
  h.api.openExtPopupView({
    winId: null,
    extId,
    url: `${SCHEME_EXT}${extId}/popup.html`,
    pinned: false,
    isSidePanel: false,
  });
  const frameRef = h.state.extPopupFrameView;
  assert.ok(frameRef);
  h.api.resetMuseViewsOnMainClosed();
  assert.equal(frameRef.webContents.isDestroyed(), true);
  assert.equal(h.state.extPopupFrameView, null);
  assert.equal(h.state.extPopupView, null);

  // Side-panel / Muse mini-window (useHostShell = true) must NOT create extPopupFrameView
  const spExtId = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
  const spOk = h.api.openExtPopupView({
    winId: null,
    extId: spExtId,
    url: `${SCHEME_EXT}${spExtId}/sidepanel.html`,
    pinned: true,
    isSidePanel: true,
    name: 'SidePanel Ext',
  });
  assert.equal(spOk, true);
  assert.ok(h.state.extShellView, 'useHostShell=true must create extShellView');
  assert.equal(h.state.extPopupFrameView, null, 'useHostShell=true must NOT create extPopupFrameView');
  h.api.closeExtPopupView();
});

test('Round 4 Item 2: resolveNormalPopupTargetTab prefers active HTTP/HTTPS web tab & syncChromeExtsActiveTab syncs chromeExts', () => {
  const sessionObj = { name: 'main-ses' };
  const schemeFile = ['file', ':///'].join('');
  const makeTabEntry = (id, wcId, url, extra = {}) => ({
    id,
    url,
    z: extra.z ?? 1,
    sleeping: Boolean(extra.sleeping),
    aiManaged: Boolean(extra.aiManaged),
    minimized: Boolean(extra.minimized),
    incognito: Boolean(extra.incognito),
    view: {
      webContents: {
        id: wcId,
        session: extra.session || sessionObj,
        isDestroyed: () => Boolean(extra.destroyed),
        getURL: () => url,
      },
    },
  });

  const wins = new Map([
    [1, makeTabEntry(1, 301, `${SCHEME_HTTPS}sleeping.panvo.test/`, { sleeping: true, z: 99 })],
    [2, makeTabEntry(2, 302, `${SCHEME_HTTPS}ai.panvo.test/`, { aiManaged: true, z: 98 })],
    [3, makeTabEntry(3, 303, `${schemeFile}Applications/Panvo.app/index.html`, { z: 97 })],
    [4, makeTabEntry(4, 304, `${SCHEME_HTTPS}incog.panvo.test/`, { incognito: true, z: 96 })],
    [5, makeTabEntry(5, 305, `${SCHEME_HTTPS}lower.panvo.test/`, { z: 10 })],
    [6, makeTabEntry(6, 306, `${SCHEME_HTTPS}topweb.panvo.test/`, { z: 50 })],
  ]);

  const h = createExtSidePanelHarness({ wins, focusedId: 3, sessionObj });
  h.chromeExts.ctx.store.tabDetailsCache.set(305, { id: 305, active: true, windowId: 1 });

  const extId = 'cccccccccccccccccccccccccccccccc';
  // Request popup from sleeping tab #1 while focusedId is built-in file tab #3 -> must skip #1..#4 and pick #6
  const ok = h.api.openExtPopupView({
    winId: 1,
    extId,
    url: `${SCHEME_EXT}${extId}/popup.html`,
    pinned: false,
    isSidePanel: false,
  });
  assert.equal(ok, true);
  assert.equal(h.ctx.extPopupMeta.winId, 6);
  assert.match(h.state.extPopupView.webContents.getURL(), /tabId=306/);
  assert.ok(h.addTabCalls.includes(306));
  assert.ok(h.selectTabCalls.includes(306));
  assert.equal(h.chromeExts.ctx.store.windowToActiveTab.get(h.ctx.win)?.id, 306);
  assert.equal(h.chromeExts.ctx.store.tabDetailsCache.get(306)?.active, true);
  assert.equal(h.chromeExts.ctx.store.tabDetailsCache.get(305)?.active, false);

  // dom-ready re-syncs chromeExts active tab
  const selectCountBefore = h.selectTabCalls.length;
  h.state.extPopupView.webContents.emit('dom-ready');
  assert.equal(h.selectTabCalls.length, selectCountBefore + 1);
  h.api.closeExtPopupView();

  // When only an incognito tab exists, syncChromeExtsActiveTab must NOT sync it when allowIncognito=false
  const incogWins = new Map([
    [10, makeTabEntry(10, 410, `${SCHEME_HTTPS}secret.panvo.test/`, { incognito: true, z: 20 })],
  ]);
  const h2 = createExtSidePanelHarness({ wins: incogWins, focusedId: 10, sessionObj });
  h2.api.openExtPopupView({
    winId: 10,
    extId,
    url: `${SCHEME_EXT}${extId}/popup.html`,
    pinned: false,
    isSidePanel: false,
  });
  assert.equal(h2.selectTabCalls.length, 0, 'incognito tab must not be synced to chromeExts when allowIncognito=false');
  h2.api.closeExtPopupView();
});

test('Round 4 Item 3: extensions dropdown hides side-panel button by default and eliminates popup overlap', () => {
  const popSrc = fs.readFileSync(path.join(ROOT, 'src', 'renderer', 'window-pop.js'), 'utf8');
  const winSrc = fs.readFileSync(path.join(ROOT, 'src', 'renderer', 'windows.js'), 'utf8');

  // 1) Side-panel button strictly gated on x.sidePanelEnabled === true
  assert.match(popSrc, /const showSidePanel=Boolean\(spInfo&&x\.hasSidePanel===true&&x\.sidePanelEnabled===true&&spInfo\.sidePanelEnabled===true\)/);
  assert.match(popSrc, /const spBtn=showSidePanel\?`<a href="perch-pop:\/\/opensidepanel\?id=\$\{wid\}&k=\$\{encodeURIComponent\(x\.id\)\}"/);

  // 2) openWinPop and .wt-ext click call api.closeExtPopup?.() first to avoid overlap
  assert.match(popSrc, /async function openWinPop\(W,mode\)\{\s*api\.closeExtPopup\?\.\(\);/);
  assert.match(winSrc, /el\.querySelector\('\.wt-ext'\)\.onclick=e=>\{e\.stopPropagation\(\);api\.closeExtPopup\?\.\(\);openWinPop\(W,'ext'\)\};/);

  // 3) openext action and pinned ext button close winPop and wait 20ms before opening ext popup
  assert.match(popSrc, /else if\(act==='openext'\)\{[\s\S]{0,220}closeWinPop\(W\);\s*await new Promise\(r=>setTimeout\(r,20\)\);\s*if\(!W\.el\?\.isConnected\)return;/);
  assert.match(popSrc, /if\(W\.popMode\)\{closeWinPop\(W\);await new Promise\(r=>setTimeout\(r,20\)\);\}\s*if\(!W\.el\?\.isConnected\)return;/);
});

test('Round 4 Item 4: CWS top-bar install button runtime state transitions (ready -> installing -> installed / error fallback)', async () => {
  const winSrc = fs.readFileSync(path.join(ROOT, 'src', 'renderer', 'windows.js'), 'utf8');
  const blockMatch = winSrc.match(/const cachedExtBySite=new Map\(\);[\s\S]*?^async function handleCwsToolbarInstall[\s\S]*?^}/m);
  assert.ok(blockMatch, 'CWS toolbar helpers block must exist in src/renderer/windows.js');

  const cwsHost = ['chromewebstore', '.google.com'].join('');
  const toasts = [];
  const popped = [];
  let refreshed = 0;
  let installResult = { ok: true, name: 'Demo Ext', version: '1.0.0' };
  const installedList = [];

  const i18nCore = require('../src/shared/i18n-core');
  const zhCatalog = JSON.parse(fs.readFileSync(path.join(ROOT, 'src', 'locales', 'zh-CN.json'), 'utf8'));
  const rt = i18nCore.createI18n({ catalogs: { 'zh-CN': zhCatalog }, preference: 'zh-CN' });
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const sandbox = {
    Map,
    Array,
    String,
    URL,
    Boolean,
    t: (k, vars) => rt.t(k, vars),
    esc,
    hostKeyOf: () => cwsHost,
    toast: (m) => toasts.push(m),
    openWinPop: (W, mode) => popped.push({ W, mode }),
    refreshAllPinnedExtBars: () => { refreshed++; },
    api: {
      listExtensions: async () => installedList,
      installCwsExt: async () => installResult,
    },
  };
  vm.runInNewContext(blockMatch[0], sandbox, { filename: 'windows-cws-toolbar.js' });

  const makeClassList = () => {
    const s = new Set();
    return {
      add: (...a) => a.forEach((x) => s.add(x)),
      remove: (...a) => a.forEach((x) => s.delete(x)),
      contains: (x) => s.has(x),
      toggle: (x, f) => (f === undefined ? (s.has(x) ? (s.delete(x), false) : (s.add(x), true)) : (f ? (s.add(x), true) : (s.delete(x), false))),
    };
  };
  const btn = { dataset: {}, classList: makeClassList(), disabled: false, title: '', innerHTML: '' };
  const W = {
    url: `${SCHEME_HTTPS}${cwsHost}/detail/demo/abcdefghijklmnopabcdefghijklmnop`,
    siteKey: cwsHost,
    el: { isConnected: true, querySelector: (sel) => (sel === '.wt-cws-install' ? btn : null) },
  };

  // Initial sync on CWS detail URL -> ready
  sandbox.syncCwsInstallBtn(W, W.url);
  assert.equal(btn.dataset.cwsId, 'abcdefghijklmnopabcdefghijklmnop');
  assert.equal(btn.classList.contains('show'), true);
  assert.equal(btn.classList.contains('installed'), false);
  assert.match(btn.innerHTML, /安装到 Panvo/);

  // Click install -> success -> installed + refresh pinned bars
  await sandbox.handleCwsToolbarInstall(W);
  assert.equal(btn.classList.contains('installed'), true);
  assert.equal(btn.classList.contains('installing'), false);
  assert.equal(refreshed, 1);
  assert.ok(toasts.some((m) => m.includes('已安装插件')));

  // Click again when already installed -> opens ext menu instead of reinstalling
  await sandbox.handleCwsToolbarInstall(W);
  assert.equal(popped.length, 1);
  assert.equal(popped[0].mode, 'ext');

  // Leaving CWS URL hides button and clears dataset.cwsId
  sandbox.syncCwsInstallBtn(W, `${SCHEME_HTTPS}demo.panvo.test/`);
  assert.equal(btn.dataset.cwsId, undefined);
  assert.equal(btn.classList.contains('show'), false);

  // Failed install reverts state back to ready
  installResult = { ok: false, error: 'network error' };
  sandbox.syncCwsInstallBtn(W, W.url);
  await sandbox.handleCwsToolbarInstall(W);
  assert.equal(btn.classList.contains('installed'), false);
  assert.equal(btn.classList.contains('installing'), false);
  assert.ok(toasts.some((m) => m.includes('安装失败')));
});

// ==================== Round 5 QA: Second-Round Extension Refactoring (edfed26) ====================

test('Round 5 Red Line 1: Trash move/restore/true-purge deletes managed files & storage while protecting external dirs', async () => {
  const os = require('node:os');
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'panvo-ext-r5-'));
  const userDataDir = path.join(tmpRoot, 'userData');
  const managedId = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
  const externalId = 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb';
  const managedDir = path.join(userDataDir, 'extensions', `cws-${managedId}`);
  const externalDir = path.join(tmpRoot, 'external-unpacked-ext');

  try {
    // Prepare managed extension dir & external unpacked dir
    fs.mkdirSync(managedDir, { recursive: true });
    fs.writeFileSync(path.join(managedDir, 'manifest.json'), JSON.stringify({ manifest_version: 3, name: 'Managed Ext', version: '1.2.3' }));
    fs.writeFileSync(path.join(managedDir, 'bg.js'), '// demo');

    fs.mkdirSync(externalDir, { recursive: true });
    fs.writeFileSync(path.join(externalDir, 'manifest.json'), JSON.stringify({ manifest_version: 3, name: 'External Ext', version: '0.9.0' }));

    // Prepare physical storage artifacts in both root userData and Partitions/cayo
    const storageTargets = [
      path.join(userDataDir, 'Local Extension Settings', managedId),
      path.join(userDataDir, 'Sync Extension Settings', managedId),
      path.join(userDataDir, 'IndexedDB', `chrome-extension_${managedId}_0.indexeddb.leveldb`),
      path.join(userDataDir, 'IndexedDB', `chrome-extension_${managedId}_0.indexeddb.blob`),
      path.join(userDataDir, 'Partitions', 'cayo', 'Local Extension Settings', managedId),
      path.join(userDataDir, 'Partitions', 'cayo', 'IndexedDB', `chrome-extension_${managedId}_0.indexeddb.leveldb`),
    ];
    for (const dir of storageTargets) {
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(path.join(dir, 'CURRENT'), 'mock-data');
    }

    const handlers = new Map();
    const emittedEvents = [];
    const clearedOrigins = [];
    const loadedExts = new Map([
      [managedId, { id: managedId, name: 'Managed Ext', version: '1.2.3', path: managedDir, manifest: { name: 'Managed Ext', version: '1.2.3' } }],
      [externalId, { id: externalId, name: 'External Ext', version: '0.9.0', path: externalDir, manifest: { name: 'External Ext', version: '0.9.0' } }],
    ]);

    const fakeSession = {
      extensions: {
        getAllExtensions: () => [...loadedExts.values()],
        removeExtension: (id) => { loadedExts.delete(id); },
        loadExtension: async (p) => {
          const mf = JSON.parse(fs.readFileSync(path.join(p, 'manifest.json'), 'utf8'));
          const id = p.includes(managedId) ? managedId : externalId;
          const ext = { id, name: mf.name, version: mf.version, path: p, manifest: mf };
          loadedExts.set(id, ext);
          return ext;
        },
      },
      clearStorageData: async (opts) => { clearedOrigins.push(opts); },
      getUserAgent: () => 'Chrome/136.0.0.0',
      setUserAgent: () => {},
    };

    const origLoad = Module._load;
    Module._load = function patched(req) {
      if (req === 'electron') {
        return {
          app: { getPath: (k) => (k === 'userData' ? userDataDir : tmpRoot), isReady: () => true },
          ipcMain: { handle: (ch, fn) => handlers.set(ch, fn), on: () => {} },
          session: { fromPartition: () => fakeSession, defaultSession: fakeSession },
          dialog: {},
          net: {},
        };
      }
      return origLoad.apply(this, arguments);
    };

    try {
      delete require.cache[require.resolve('../src/main/ext-storage-clean')];
      delete require.cache[require.resolve('../src/main/ipc-extensions')];
      const { registerExtensionsIpc } = require('../src/main/ipc-extensions');

      const store = {
        chromeExtensions: [managedDir, externalDir],
        pinnedExtensions: [managedId, externalId],
        sidePanelEnabledExts: [managedId],
        sitePrefs: { 'demo.test': { pinnedExtensions: [managedId] } },
        trash: [],
      };
      const ctx = {
        PARTITION: 'persist:cayo',
        store,
        assertMainSender: () => {},
        saveStore: () => {},
        refreshNetAdBlockSessions: () => {},
        win: {
          isDestroyed: () => false,
          webContents: {
            isDestroyed: () => false,
            send: (ch, payload) => emittedEvents.push({ ch, payload }),
          },
        },
      };
      registerExtensionsIpc(ctx);

      // 1) ext:remove moves managed dir to extensions-trash, writes store.trash, cleans config & broadcasts ext:changed
      const rmRes = await handlers.get('ext:remove')({}, managedId, managedDir);
      assert.equal(rmRes.ok, true);
      assert.equal(loadedExts.has(managedId), false);
      assert.equal(fs.existsSync(managedDir), false, 'managed dir must be moved out of extensions/');
      assert.equal(store.trash.length, 1);
      assert.equal(store.trash[0].type, 'extension');
      assert.equal(store.trash[0].managed, true);
      assert.ok(store.trash[0].trashPath.startsWith(path.join(userDataDir, 'extensions-trash')));
      assert.equal(fs.existsSync(store.trash[0].trashPath), true, 'managed dir must exist in extensions-trash/');
      assert.ok(!store.pinnedExtensions.includes(managedId));
      assert.ok(!store.sitePrefs['demo.test'].pinnedExtensions.includes(managedId));
      assert.ok(emittedEvents.some((e) => e.ch === 'ext:changed' && e.payload.reason === 'remove'));

      // 2) ext:restore-trash moves dir back to origPath, reloads ext, preserves files & broadcasts ext:changed
      const restoreRes = await handlers.get('ext:restore-trash')({}, store.trash[0].trashId);
      assert.equal(restoreRes.ok, true);
      assert.equal(fs.existsSync(managedDir), true, 'managed dir must be restored to original path');
      assert.equal(fs.existsSync(path.join(managedDir, 'bg.js')), true, 'restored extension files must be intact');
      assert.equal(loadedExts.has(managedId), true);
      assert.equal(store.trash.length, 0);
      assert.ok(store.chromeExtensions.includes(managedDir));
      assert.ok(emittedEvents.some((e) => e.ch === 'ext:changed' && e.payload.reason === 'restore-trash'));

      // 3) Move to trash again then ext:purge-trash -> true fs.rmSync + clearStorageData + physical storage removal
      const rmAgain = await handlers.get('ext:remove')({}, managedId, managedDir);
      assert.equal(rmAgain.ok, true);
      const trashPathBeforePurge = store.trash[0].trashPath;
      assert.equal(fs.existsSync(trashPathBeforePurge), true);

      const purgeRes = await handlers.get('ext:purge-trash')({}, store.trash[0].trashId);
      assert.equal(purgeRes.ok, true);
      assert.equal(fs.existsSync(trashPathBeforePurge), false, 'purge must physically delete trashed managed dir');
      assert.equal(fs.existsSync(managedDir), false);
      assert.equal(store.trash.length, 0);
      assert.ok(
        clearedOrigins.some((o) => o && o.origin === `${SCHEME_EXT}${managedId}`),
        'purge must call ses.clearStorageData for chrome-extension://<id>',
      );
      for (const dir of storageTargets) {
        assert.equal(fs.existsSync(dir), false, `physical storage dir must be deleted: ${dir}`);
      }
      assert.ok(emittedEvents.some((e) => e.ch === 'ext:changed' && e.payload.reason === 'purge-trash'));

      // 4) External unpacked extension: remove + purge must NOT delete the external directory
      const rmExt = await handlers.get('ext:remove')({}, externalId, externalDir);
      assert.equal(rmExt.ok, true);
      assert.equal(store.trash[0].managed, false);
      assert.equal(fs.existsSync(externalDir), true, 'external unpacked dir must NOT be moved');

      const purgeExt = await handlers.get('ext:purge-trash')({}, store.trash[0].trashId);
      assert.equal(purgeExt.ok, true);
      assert.equal(fs.existsSync(externalDir), true, 'external unpacked dir must NOT be deleted on purge');
      assert.equal(store.trash.length, 0);
    } finally {
      Module._load = origLoad;
    }
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('Round 5 Red Line 2: Panvo Store removes GitHub source/uninstall buttons and prefers official icons', () => {
  const ipcSrc = fs.readFileSync(path.join(ROOT, 'src', 'main', 'ipc-extensions.js'), 'utf8');
  const lpSrc = fs.readFileSync(path.join(ROOT, 'src', 'renderer', 'launchpad.js'), 'utf8');
  const preloadSrc = fs.readFileSync(path.join(ROOT, 'src', 'preload.js'), 'utf8');

  // Legacy GitHub store APIs must be completely removed
  for (const [name, src] of [['ipc-extensions.js', ipcSrc], ['launchpad.js', lpSrc], ['preload.js', preloadSrc]]) {
    assert.ok(!/installGithubExt|syncExtUpstream|ext:install-github|ext:sync-upstream/.test(src), `${name} must not reference legacy GitHub store APIs`);
  }

  // ipc-extensions.js uses curated CWS catalog + official icon warming
  assert.match(ipcSrc, /source:\s*'chrome-web-store'/);
  assert.match(ipcSrc, /warmCwsCatalogIcons/);
  assert.match(ipcSrc, /localIcon\s*\|\|\s*readCachedCwsIconDataUrl\(item\.cwsId,\s*userDataDir\)/);

  // launchpad.js filters out github items, has no in-store uninstall, shows 已安装 + 去管理, prefers iconDataUrl/local icon
  assert.match(lpSrc, /x\.source!==['"]github['"]/);
  assert.ok(!lpSrc.includes('data-ext-rm='), 'launchpad store must not render in-store uninstall buttons');
  assert.match(lpSrc, /<span class="act added"[^>]*>\$\{esc\(t\('store\.ext\.installed'\)\)\}<\/span><button class="act" data-ext-manage="1">\$\{esc\(t\('store\.ext\.manage'\)\)\}<\/button>/);
  assert.match(lpSrc, /setTab='extensions';\s*setSubPage='';\s*openSystem\('settings'\)/);
  assert.match(lpSrc, /x\.iconDataUrl\|\|x\.iconUrl\|\|installedIconMap\.get/);
});

test('Round 5 Red Line 3: Main broadcasts ext:changed on all mutations and renderer syncs all UI surfaces', () => {
  const ipcSrc = fs.readFileSync(path.join(ROOT, 'src', 'main', 'ipc-extensions.js'), 'utf8');
  const preloadSrc = fs.readFileSync(path.join(ROOT, 'src', 'preload.js'), 'utf8');
  const popSrc = fs.readFileSync(path.join(ROOT, 'src', 'renderer', 'window-pop.js'), 'utf8');
  const seSrc = fs.readFileSync(path.join(ROOT, 'src', 'renderer', 'settings-ext.js'), 'utf8');

  for (const reason of ['set-side-panel', 'load-dir', 'remove', 'restore-trash', 'purge-trash', 'icon-cache', 'install-cws', 'install-zip']) {
    assert.ok(ipcSrc.includes(`emitExtChanged('${reason}'`), `ipc-extensions.js must emit ext:changed for ${reason}`);
  }

  assert.match(preloadSrc, /restoreTrashedExt:\s*\(?\w+\)?\s*=>\s*ipcRenderer\.invoke\('ext:restore-trash'/);
  assert.match(preloadSrc, /purgeTrashedExt:\s*\(?\w+\)?\s*=>\s*ipcRenderer\.invoke\('ext:purge-trash'/);
  assert.match(preloadSrc, /setExtSidePanelEnabled:\s*\(\w+,\s*\w+\)\s*=>\s*ipcRenderer\.invoke\('ext:set-side-panel'/);
  assert.match(preloadSrc, /onExtChanged:\s*\w+\s*=>\s*\{/);

  // Renderer listener & full UI sync chain
  assert.match(popSrc, /api\.onExtChanged\?\.\(\(\)=>\{[\s\S]{0,80}syncAllExtUiState\(\)/);
  assert.match(popSrc, /async function syncAllExtUiState\(\)/);
  assert.match(popSrc, /refreshAllPinnedExtBars\(\)/);
  assert.match(popSrc, /window\._refreshExtSettings\?\.\(\)/);
  assert.match(popSrc, /fillSystem\('trash',true\)/);
  assert.match(popSrc, /cachedExtBySite\.clear\(\)/);
  assert.match(popSrc, /syncCwsInstallBtn\(W,W\.url\)/);

  // Settings extensions pane registers live refresh hook (extracted to settings-ext.js)
  assert.match(seSrc, /window\._refreshExtSettings\s*=\s*\(\)\s*=>\s*\{[\s\S]{0,160}setTab\s*!==\s*'extensions'[\s\S]{0,120}reload\(\);\s*\}/);
});

test('Round 5 Red Line 4: Extension locale adaptation & Settings/Trash tri-lingual i18n wiring', async () => {
  // main.js early startup --lang switch & PANVO_UI_LANG env from data.json settings.language
  const mainSrc = fs.readFileSync(path.join(ROOT, 'src', 'main.js'), 'utf8');
  assert.match(mainSrc, /normalizePanvoLocale/);
  assert.match(mainSrc, /process\.env\.PANVO_UI_LANG\s*=\s*startupLang/);
  assert.match(mainSrc, /app\.commandLine\.appendSwitch\('lang',\s*startupLang\)/);

  // mv3-compat-preload.js aligns chrome.i18n.getUILanguage() & getAcceptLanguages() with PANVO_UI_LANG
  const makeLocaleEnv = (lang) => {
    const ipcRenderer = { on: () => {}, invoke: async () => ({}) };
    const chromeObj = {
      runtime: { id: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', getManifest: () => ({ name: 'Demo', version: '1.0' }), onConnect: { addListener: () => {} }, onMessage: { addListener: () => {} } },
      tabs: {},
      storage: {},
      i18n: { getUILanguage: () => 'en-US', getAcceptLanguages: (cb) => cb(['en-US']) },
    };
    const sandbox = {
      console, Promise, Map, Set, Object, Array, Number, String, Boolean, RegExp, Error, Math, Date, queueMicrotask,
      setInterval: () => ({}), clearInterval: () => {},
      process: { type: 'renderer', platform: 'darwin', arch: 'arm64', env: { PANVO_UI_LANG: lang } },
      navigator: { language: lang },
      location: { href: `${SCHEME_EXT}aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa/panel.html` },
      document: { readyState: 'complete', documentElement: {}, querySelectorAll: () => [], addEventListener: () => {} },
      window: { addEventListener: () => {} },
      MutationObserver: class { observe() {} disconnect() {} },
      chrome: chromeObj,
      require: (id) => (id === 'electron' ? { ipcRenderer } : null),
    };
    sandbox.globalThis = sandbox;
    vm.runInNewContext(MV3_COMPAT_SRC, sandbox, { filename: 'mv3-compat-preload.js' });
    return chromeObj.i18n;
  };

  for (const [lang, expectedFirst] of [['zh-CN', 'zh-CN'], ['zh-TW', 'zh-TW'], ['en-US', 'en-US']]) {
    const i18nApi = makeLocaleEnv(lang);
    assert.equal(i18nApi.getUILanguage(), expectedFirst);
    const langs = await i18nApi.getAcceptLanguages();
    assert.equal(langs[0], expectedFirst);
  }

  // translateDOM called in dynamic renderers
  const saSrc = fs.readFileSync(path.join(ROOT, 'src', 'renderer', 'settings-actions.js'), 'utf8');
  const seSrc = fs.readFileSync(path.join(ROOT, 'src', 'renderer', 'settings-ext.js'), 'utf8');
  const lpSrc = fs.readFileSync(path.join(ROOT, 'src', 'renderer', 'launchpad.js'), 'utf8');
  const winSrc = fs.readFileSync(path.join(ROOT, 'src', 'renderer', 'windows.js'), 'utf8');
  assert.match(saSrc, /translateDOM\(body\)/);
  assert.match(seSrc, /translateDOM\(root\)/);
  assert.match(lpSrc, /translateDOM\(body\)/);
  assert.match(winSrc, /translateDOM\(btn\)/);

  // Core new strings translate cleanly in en-US and zh-TW
  const i18nSrc = fs.readFileSync(path.join(ROOT, 'src', 'renderer', 'i18n.js'), 'utf8');
  const i18nCtx = {
    window: {},
    document: { querySelectorAll: () => [], createTreeWalker: () => ({ nextNode: () => null }) },
    NodeFilter: { SHOW_TEXT: 4 },
    MutationObserver: class { observe() {} },
    console,
  };
  vm.runInNewContext(i18nSrc, i18nCtx);
  const { translateStr } = i18nCtx;

  const coreStrings = [
    '去管理',
    '扩展小窗',
    '已开启扩展小窗',
    '已关闭扩展小窗',
    '已开启 AI 容器拓展插件',
    '已关闭 AI 容器拓展插件',
    '保存失败：permission denied',
    '已添加 example.com',
    '移入回收站',
    '彻底删除',
    '彻底删除插件',
    '已彻底删除插件',
    '已恢复插件：DemoExt',
    '「DemoExt」已移入回收站，可随时恢复；如需彻底清除文件与数据，请在回收站删除',
    '彻底删除「DemoExt」？此操作将永久删除磁盘文件与用户数据，无法恢复。',
    '永久删除全部项目？已移入回收站的插件将被彻底清除文件与数据。',
    '打开插件选项页',
    'Chrome 原版',
    '小窗',
  ];
  for (const s of coreStrings) {
    const en = translateStr(s, 'en-US');
    const tw = translateStr(s, 'zh-TW');
    assert.ok(!/[\u4e00-\u9fff]/.test(en), `en-US missing translation for: ${s} (got: ${en})`);
    assert.ok(typeof tw === 'string' && tw.length > 0, `zh-TW invalid translation for: ${s}`);
  }
});

test('Blocker 1 Fix: MV3 permissions matcher, Main World contextIsolated bridge, SW IPC & cmdChannel filtering', async () => {
  const cjsPatch = fs.readFileSync(path.join(ROOT, 'patches', 'electron-chrome-extensions', 'cjs', 'index.js'), 'utf8');
  const preloadPatch = fs.readFileSync(path.join(ROOT, 'patches', 'electron-chrome-extensions', 'chrome-extension-api.preload.js'), 'utf8');
  const ipcExtSrc = fs.readFileSync(path.join(ROOT, 'src', 'main', 'ipc-extensions.js'), 'utf8');

  assert.match(cjsPatch, /var originMatchesPattern = \(/);
  assert.match(cjsPatch, /var isInternalPanvoCmdUrl = \(/);
  assert.match(cjsPatch, /highlighted:\s*isActive/);
  assert.match(cjsPatch, /resolvePanvoI18nConfig/);
  assert.match(cjsPatch, /serviceWorker\?\.ipc && typeof serviceWorker\.ipc\.send === "function"/);
  assert.match(preloadPatch, /defineProperty\(target, prop, descriptor\)/);
  assert.match(preloadPatch, /crx-i18n-updated/);
  assert.match(preloadPatch, /hasExtensionListener/);
  assert.match(preloadPatch, /Object\.defineProperty\(navigator, "language"/);
  assert.match(ipcExtSrc, /ctx\.wins\.entries\(\)/);
  assert.match(ipcExtSrc, /getWorkerFromVersionID/);

  // Simulate Electron contextIsolated=true frame for mv3-compat-preload.js
  const mv3Src = fs.readFileSync(path.join(ROOT, 'src', 'mv3-compat-preload.js'), 'utf8');
  const invoked = [];
  const mainWorldGlobal = {
    location: { href: 'chrome-extension://nfbccefndfijiikpflklldkdnfkcblge/popup.html' },
    navigator: { language: 'zh-CN' },
    document: { readyState: 'complete', querySelectorAll: () => [], addEventListener() {}, documentElement: null },
    chrome: {
      runtime: { id: 'nfbccefndfijiikpflklldkdnfkcblge', getManifest: () => ({ host_permissions: ['<all_urls>'] }) },
      tabs: {},
      storage: {},
    },
    window: { addEventListener() {} },
    Promise,
    Set,
    Map,
    Object,
    Array,
    Error,
    RegExp,
    Math,
    String,
    Boolean,
    Number,
    queueMicrotask,
    setInterval: () => 1,
    clearInterval: () => {},
  };
  mainWorldGlobal.globalThis = mainWorldGlobal;

  const preloadCtx = {
    location: mainWorldGlobal.location,
    process: { type: 'renderer', contextIsolated: true, platform: 'darwin', arch: 'arm64', env: { PANVO_UI_LANG: 'en-US' } },
    require: (id) => {
      if (id === 'electron') {
        return {
          ipcRenderer: {
            invoke: async (ch, ...args) => {
              invoked.push([ch, ...args]);
              if (ch === 'ext:tabs-query') return [{ id: 13, active: true, url: 'https://www.google.com/' }];
              return { ok: true };
            },
            on() {},
          },
          contextBridge: {
            exposeInMainWorld: (key, val) => { mainWorldGlobal[key] = val; },
            executeInMainWorld: ({ func }) => {
              vm.runInNewContext(`(${func.toString()})();`, mainWorldGlobal);
            },
          },
        };
      }
      return require(id);
    },
    Set,
    String,
    Boolean,
    Promise,
    Error,
  };
  preloadCtx.globalThis = preloadCtx;

  vm.runInNewContext(mv3Src, preloadCtx);
  assert.equal(mainWorldGlobal.__panvoMv3CompatInstalled, true, 'mv3-compat must install in Main World under contextIsolation');
  assert.equal(mainWorldGlobal.__panvoMv3Bridge, undefined, 'temporary __panvoMv3Bridge must be deleted from Main World');
  assert.equal(typeof mainWorldGlobal.chrome.scripting?.executeScript, 'function');
  assert.equal(typeof mainWorldGlobal.chrome.storage?.session?.get, 'function');
  const tabs = await mainWorldGlobal.chrome.tabs.query({ active: true, currentWindow: true });
  assert.equal(tabs.length, 1);
  assert.equal(tabs[0].url, 'https://www.google.com/');
  assert.equal(mainWorldGlobal.chrome.i18n.getUILanguage(), 'en-US');
});

test('Blocker 2 Fix: normal popup follows drag/resize/animate bounds, stays inside window, and closes on window.close()/closeWin', () => {
  const popSrc = fs.readFileSync(path.join(ROOT, 'src', 'renderer', 'window-pop.js'), 'utf8');
  const winSrc = fs.readFileSync(path.join(ROOT, 'src', 'renderer', 'windows.js'), 'utf8');
  const ipcWinSrc = fs.readFileSync(path.join(ROOT, 'src', 'main', 'ipc-windows.js'), 'utf8');
  const sidePanelSrc = fs.readFileSync(path.join(ROOT, 'src', 'main', 'ext-side-panel.js'), 'utf8');
  const preloadSrc = fs.readFileSync(path.join(ROOT, 'src', 'preload.js'), 'utf8');

  assert.match(popSrc, /document\.addEventListener\('pointerdown',[\s\S]+?\},true\);/);
  assert.match(popSrc, /keepPopupForMoveResize/);
  assert.match(winSrc, /api\.syncExtPopupBounds\?\.\(W\.id/);
  assert.match(ipcWinSrc, /ctx\.followExtPopupBounds\?\.\(id, nb\)/);
  assert.match(sidePanelSrc, /curX === px && curY === py/);
  assert.match(sidePanelSrc, /winRightMax >= winLeft/);
  assert.match(sidePanelSrc, /pwc\.on\('close', \(\) => \{/);
  assert.match(preloadSrc, /syncExtPopupBounds:/);
});

test('Blocker 3 Fix: CWS icon fetch supports session fetchImpl and store cards reveal loaded icons & white fallback SVG', async () => {
  const os = require('node:os');
  const { fetchAndCacheCwsIcon } = require('../src/main/ext-storage-clean');
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'panvo-cws-icon-test-'));
  try {
    const sampleId = 'bpoadfkcbjbfhfodiogcnhhhpibjhbnh';
    const pngBytes = Buffer.from([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
      ...Array(220).fill(0x00),
    ]);
    const fetchedUrls = [];
    const mockFetch = async (url) => {
      fetchedUrls.push(url);
      if (url.includes('chromewebstore.google.com')) {
        const html = '<html><head><meta property="og:image" content="https://lh3.googleusercontent.com/mock-icon=s128"></head></html>';
        return {
          ok: true,
          status: 200,
          url,
          arrayBuffer: async () => Buffer.from(html, 'utf8'),
        };
      }
      return {
        ok: true,
        status: 200,
        url,
        arrayBuffer: async () => pngBytes,
      };
    };
    const dataUrl = await fetchAndCacheCwsIcon(sampleId, '', tmpDir, { fetchImpl: mockFetch });
    assert.ok(dataUrl.startsWith('data:image/png;base64,'), 'fetchAndCacheCwsIcon should return PNG data URL via fetchImpl');
    assert.equal(fetchedUrls.length, 2, 'should fetch detail page and og:image via fetchImpl');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }

  const lpSrc = fs.readFileSync(path.join(ROOT, 'src', 'renderer', 'launchpad.js'), 'utf8');
  const saSrc = fs.readFileSync(path.join(ROOT, 'src', 'renderer', 'settings-actions.js'), 'utf8');
  const cssSrc = fs.readFileSync(path.join(ROOT, 'src', 'styles', 'windows-dock.css'), 'utf8');
  const ipcExtSrc = fs.readFileSync(path.join(ROOT, 'src', 'main', 'ipc-extensions.js'), 'utf8');

  assert.match(lpSrc, /img\.classList\.add\('ready'\)/);
  assert.match(saSrc, /img\.classList\.add\('ready'\)/);
  assert.match(cssSrc, /\.tile \.ext-ic-fb svg\{color:#fff\}/);
  assert.match(cssSrc, /\.tile img\.ext-ic-img\.ready\{opacity:1;transform:none\}/);
  assert.match(ipcExtSrc, /fetchImpl:\s*\(url, init\)\s*=>\s*net\.fetch/);
});

test('Blocker 4 Fix: listSidePanelExtensions filters non-Muse extensions by extSidePanelEnabled', () => {
  const os = require('node:os');
  const Module = require('node:module');
  const origLoad = Module._load;
  const fakeExts = [
    {
      id: 'jnakhhjmpmoohbjgfccbccfoifnmbdjd',
      name: 'Muse AI',
      manifest: { side_panel: { default_path: 'panel/index.html' } },
    },
    {
      id: 'nngceckbapebfimnlniiiahkandclblb',
      name: 'Bitwarden Password Manager',
      manifest: { side_panel: { default_path: 'popup/index.html' } },
    },
  ];
  Module._load = function (request, parent, isMain) {
    if (request === 'electron') {
      return {
        app: { getPath: () => os.tmpdir() },
        session: {
          fromPartition: () => ({
            extensions: { getAllExtensions: () => fakeExts },
          }),
        },
        WebContentsView: class {},
        webFrameMain: {},
        Menu: {},
        MenuItem: {},
        shell: {},
        clipboard: {},
        screen: {},
        nativeImage: {},
        nativeTheme: { shouldUseDarkColors: false },
      };
    }
    return origLoad.apply(this, arguments);
  };
  try {
    delete require.cache[require.resolve('../src/main/ext-side-panel')];
    const { initExtSidePanel } = require('../src/main/ext-side-panel');
    const ctx = {
      PARTITION: 'persist:test',
      wins: new Map(),
      store: { settings: { language: 'zh-CN' }, extSidePanelEnabled: {} },
      getMuseConfig: () => ({ enabled: true }),
    };
    const state = { MUSE_CWS_ID: 'jnakhhjmpmoohbjgfccbccfoifnmbdjd', hooks: {} };
    const sp = initExtSidePanel(ctx, state);

    // Default: Bitwarden toggle is OFF -> excluded; Muse enabled -> included
    let list = sp.listSidePanelExtensions();
    assert.deepEqual(list.map(x => x.id), ['jnakhhjmpmoohbjgfccbccfoifnmbdjd']);

    // Turn ON Bitwarden side panel -> included
    ctx.store.extSidePanelEnabled['nngceckbapebfimnlniiiahkandclblb'] = true;
    list = sp.listSidePanelExtensions();
    assert.deepEqual(
      list.map(x => x.id),
      ['jnakhhjmpmoohbjgfccbccfoifnmbdjd', 'nngceckbapebfimnlniiiahkandclblb']
    );

    // Disable Muse via extSidePanelEnabled (like Settings toggle) -> only Bitwarden remains
    ctx.store.extSidePanelEnabled['jnakhhjmpmoohbjgfccbccfoifnmbdjd'] = false;
    list = sp.listSidePanelExtensions();
    assert.deepEqual(list.map(x => x.id), ['nngceckbapebfimnlniiiahkandclblb']);

    // Re-enable Muse in map, disable via museConfig -> only Bitwarden remains
    ctx.store.extSidePanelEnabled['jnakhhjmpmoohbjgfccbccfoifnmbdjd'] = true;
    ctx.getMuseConfig = () => ({ enabled: false });
    list = sp.listSidePanelExtensions();
    assert.deepEqual(list.map(x => x.id), ['nngceckbapebfimnlniiiahkandclblb']);
  } finally {
    Module._load = origLoad;
    delete require.cache[require.resolve('../src/main/ext-side-panel')];
  }
});

test('Blocker 5 Fix: dynamic PANVO_UI_LANG broadcast + app:relaunch IPC & tri-lingual restart hint', () => {
  const sessSrc = fs.readFileSync(path.join(ROOT, 'src', 'main', 'sessions.js'), 'utf8');
  const ipcExtSrc = fs.readFileSync(path.join(ROOT, 'src', 'main', 'ipc-extensions.js'), 'utf8');
  const mv3Src = fs.readFileSync(path.join(ROOT, 'src', 'mv3-compat-preload.js'), 'utf8');
  const sysSrc = fs.readFileSync(path.join(ROOT, 'src', 'main', 'ipc-system.js'), 'utf8');
  const preloadSrc = fs.readFileSync(path.join(ROOT, 'src', 'preload.js'), 'utf8');
  const svSrc = fs.readFileSync(path.join(ROOT, 'src', 'renderer', 'settings-view.js'), 'utf8');
  const saSrc = fs.readFileSync(path.join(ROOT, 'src', 'renderer', 'settings-actions.js'), 'utf8');
  const i18nSrc = fs.readFileSync(path.join(ROOT, 'src', 'renderer', 'i18n.js'), 'utf8');

  assert.match(sessSrc, /process\.env\.PANVO_UI_LANG = normLang/);
  assert.match(sessSrc, /crx-i18n-updated/);
  assert.match(sessSrc, /ctx\.reloadExtensionsForLanguage\(normLang\)/);
  assert.match(ipcExtSrc, /async function reloadExtensionsForLanguage/);
  assert.match(ipcExtSrc, /extApi\.removeExtension\(item\.id\)/);
  assert.match(ipcExtSrc, /await extApi\.loadExtension\(item\.path/);
  assert.match(mv3Src, /crx-i18n-bundle/);
  assert.match(mv3Src, /Object\.defineProperty\(chromeObj\.i18n, 'getMessage'/);
  assert.match(sysSrc, /ipcMain\.handle\('app:relaunch'/);
  assert.match(preloadSrc, /relaunchApp:\s*\(\)\s*=>\s*ipcRenderer\.invoke\('app:relaunch'\)/);
  assert.match(svSrc, /id="set-lang-restart-row"/);
  assert.match(saSrc, /api\.relaunchApp\?\.\(\)/);

  const i18nCtx = {
    window: {},
    document: { querySelectorAll: () => [], createTreeWalker: () => ({ nextNode: () => null }) },
    NodeFilter: { SHOW_TEXT: 4 },
    MutationObserver: class { observe() {} },
    console,
  };
  vm.runInNewContext(i18nSrc, i18nCtx);
  const { translateStr } = i18nCtx;
  for (const s of ['语言已切换，新打开的扩展弹窗已生效；部分扩展与页面需重启以完全应用', '立即重启']) {
    assert.ok(!/[\u4e00-\u9fff]/.test(translateStr(s, 'en-US')), `en-US missing translation for ${s}`);
    assert.ok(translateStr(s, 'zh-TW').length > 0);
  }
});

test('Unified Panvo popup shell + external link & options/tabs.create/windows.create handlers', async () => {
  const { buildExtPopupFrameHTML } = require('../src/main/muse-side-panel-ui');
  const html = decodeURIComponent(buildExtPopupFrameHTML({ dark: false, title: '沉浸式翻译', lang: 'zh-CN' }).replace(/^data:text\/html;charset=utf-8,/, ''));
  assert.match(html, /class="pf-hd"/);
  assert.match(html, /沉浸式翻译/);
  assert.match(html, /panvo-ext:\/\/reload/);
  assert.match(html, /panvo-ext:\/\/open-tab/);
  assert.match(html, /panvo-ext:\/\/close/);

  const h = createExtSidePanelHarness({ dark: false });
  const extId = 'bpoadfkcbjbfhfodiogcnhhhpibjhbnh';
  const ok = h.api.openExtPopupView({
    winId: null,
    extId,
    url: `${SCHEME_EXT}${extId}/popup.html`,
    name: '沉浸式翻译',
    pinned: false,
    isSidePanel: false,
  });
  assert.equal(ok, true);

  // Intercept direct http(s) will-navigate inside normal popup -> open-window with forceNew: true
  const openedPayloads = [];
  h.ctx.win.webContents.send = (ch, payload) => {
    if (ch === 'open-window') openedPayloads.push(payload);
  };
  let prevented = false;
  h.state.extPopupView.webContents.emit('will-navigate', { preventDefault: () => { prevented = true; } }, 'https://app.immersivetranslate.com/pdf');
  assert.equal(prevented, true);
  assert.equal(openedPayloads.length, 1);
  assert.deepEqual(openedPayloads[0], { url: 'https://app.immersivetranslate.com/pdf', forceNew: true });

  // Intercept chrome-extension:// options page navigation (different pathname than popup.html) -> open-window
  let preventedOpts = false;
  h.state.extPopupView.webContents.emit('will-navigate', { preventDefault: () => { preventedOpts = true; } }, `${SCHEME_EXT}${extId}/options-modern.html`);
  assert.equal(preventedOpts, true);
  assert.equal(openedPayloads.length, 2);
  assert.deepEqual(openedPayloads[1], { url: `${SCHEME_EXT}${extId}/options-modern.html`, forceNew: true });

  // Verify isolated zoom mode + one-shot content-to-window matching (316x330 -> scales up to fill 360px width cleanly)
  const extPanelSrc = fs.readFileSync(path.join(ROOT, 'src', 'main', 'ext-side-panel.js'), 'utf8');
  assert.match(extPanelSrc, /zoomMode:\s*'isolated'/);
  assert.match(extPanelSrc, /matchNormalPopupToWindowOnce/);

  // Verify setWindowOpenHandler & direct first-tick IPC handlers
  h.api.openExtPopupView({
    winId: null,
    extId,
    url: `${SCHEME_EXT}${extId}/popup.html`,
    name: '沉浸式翻译',
    pinned: false,
    isSidePanel: false,
  });
  const mainSrc = fs.readFileSync(path.join(ROOT, 'src', 'main.js'), 'utf8');
  const ipcExtSrc = fs.readFileSync(path.join(ROOT, 'src', 'main', 'ipc-extensions.js'), 'utf8');
  const mv3Src = fs.readFileSync(path.join(ROOT, 'src', 'mv3-compat-preload.js'), 'utf8');
  const patchSrc = fs.readFileSync(path.join(ROOT, 'patches', 'electron-chrome-extensions', 'cjs', 'index.js'), 'utf8');

  assert.match(mainSrc, /createWindow:\s*async\s*\(details = \{\}\)/);
  assert.match(mainSrc, /ctx\.openExtensionUrlTab\s*=\s*async/);
  assert.match(ipcExtSrc, /ipcMain\.handle\('ext:tabs-create',\s*handleTabsCreate\)/);
  assert.match(ipcExtSrc, /ipcMain\.handle\('ext:open-options',\s*handleOpenOptions\)/);
  assert.match(ipcExtSrc, /sw\.ipc\.handle\('ext:tabs-create',\s*handleTabsCreate\)/);
  assert.match(ipcExtSrc, /sw\.ipc\.handle\('ext:open-options',\s*handleOpenOptions\)/);
  assert.match(mv3Src, /'ext:tabs-create'/);
  assert.match(mv3Src, /'ext:open-options'/);
  assert.match(mv3Src, /Object\.defineProperty\(chromeObj\.tabs, 'create'/);
  assert.match(mv3Src, /Object\.defineProperty\(chromeObj\.runtime, 'openOptionsPage'/);
  assert.match(mv3Src, /Object\.defineProperty\(chromeObj\.windows, 'create'/);
  assert.match(mv3Src, /Object\.defineProperty\(window, 'open'/);
  assert.match(patchSrc, /const baseUrl = extension\?\.url \|\|/);
  h.api.closeExtPopupView();
});

test('Full Ext Usability 1: action-only onClicked dispatch, dynamic setPopup override/clear & real chrome.downloads', async () => {
  const sessionObj = { name: 'main-ses' };
  const tabEntry = {
    id: 7,
    url: `${SCHEME_HTTPS}react.dev/`,
    z: 10,
    sleeping: false,
    aiManaged: false,
    incognito: false,
    title: 'React',
    view: {
      webContents: {
        id: 707,
        session: sessionObj,
        isDestroyed: () => false,
        getURL: () => `${SCHEME_HTTPS}react.dev/`,
        getTitle: () => 'React',
      },
    },
  };
  const h = createExtSidePanelHarness({ wins: new Map([[7, tabEntry]]), focusedId: 7, sessionObj });
  const sentEvents = [];
  const actionMap = new Map();
  h.chromeExts.ctx.router = {
    sendEvent: (extId, eventName, payload) => sentEvents.push({ extId, eventName, payload }),
  };
  h.chromeExts.api.browserAction = {
    actionMap,
    getPopupUrl: (extId, tabId) => {
      const act = actionMap.get(extId);
      const raw = (act?.tabs?.[tabId] && Object.prototype.hasOwnProperty.call(act.tabs[tabId], 'popup'))
        ? act.tabs[tabId].popup
        : act?.popup;
      return raw ? `${SCHEME_EXT}${extId}/${String(raw).replace(/^\/+/, '')}` : '';
    },
  };

  // 1a. Action-only extension (e.g. SingleFile, url='') dispatches browserAction.onClicked with active HTTP tab
  const sfId = 'mpiodijhokgodhhofbcjdecpffjipkle';
  const sfRes = h.api.openExtPopupView({ winId: 7, extId: sfId, url: '', pinned: false, isSidePanel: false });
  assert.equal(sfRes?.ok, true);
  assert.equal(sfRes?.dispatchedAction, true);
  assert.equal(sentEvents.length, 1);
  assert.equal(sentEvents[0].extId, sfId);
  assert.equal(sentEvents[0].eventName, 'browserAction.onClicked');
  assert.equal(sentEvents[0].payload?.id, 707);

  // 1b. Dynamic setPopup({ tabId, popup: 'popups/production.html' }) overrides static disabled.html
  const reactId = 'fmkadmapgofadopljbjfkapdkoienihi';
  actionMap.set(reactId, { popup: 'popups/disabled.html', tabs: { 707: { popup: 'popups/production.html' } } });
  const reactOk = h.api.openExtPopupView({
    winId: 7,
    extId: reactId,
    url: `${SCHEME_EXT}${reactId}/popups/disabled.html`,
    pinned: false,
    isSidePanel: false,
  });
  assert.equal(reactOk, true);
  assert.match(h.state.extPopupView.webContents.getURL(), /popups\/production\.html/);
  h.api.closeExtPopupView();

  // 1c. Dynamic setPopup({ tabId, popup: '' }) clears popup and falls back to browserAction.onClicked
  actionMap.set(reactId, { popup: 'popups/disabled.html', tabs: { 707: { popup: '' } } });
  const clearedRes = h.api.openExtPopupView({
    winId: 7,
    extId: reactId,
    url: `${SCHEME_EXT}${reactId}/popups/disabled.html`,
    pinned: false,
    isSidePanel: false,
  });
  assert.equal(clearedRes?.dispatchedAction, true);
  assert.equal(sentEvents.length, 2);
  assert.equal(sentEvents[1].extId, reactId);

  // 1d. Real chrome.downloads writes data: & blobBase64 files, supports search, and emits onChanged complete
  const os = require('os');
  const tmpDlDir = fs.mkdtempSync(path.join(os.tmpdir(), 'panvo-dl-test-'));
  const origLoad = Module._load;
  const handlers = new Map();
  const swEvents = [];
  const mockSw = {
    scope: `${SCHEME_EXT}${sfId}/`,
    ipc: {
      handle: () => {},
      send: (ch, payload) => swEvents.push({ ch, payload }),
    },
  };
  const mockSes = {
    extensions: { getAllExtensions: () => [], getExtension: () => null },
    serviceWorkers: {
      getAllRunning: () => ({ 1: {} }),
      getWorkerFromVersionID: () => mockSw,
      on: () => {},
    },
    getUserAgent: () => 'Chrome/136.0.0.0',
    setUserAgent: () => {},
  };
  try {
    Module._load = function (request, parent, isMain) {
      if (request === 'electron') {
        return {
          app: { getPath: () => tmpDlDir, isReady: () => true, whenReady: () => Promise.resolve() },
          ipcMain: { handle: (ch, fn) => handlers.set(ch, fn), on: () => {} },
          session: { fromPartition: () => mockSes },
          dialog: { showSaveDialog: async () => ({ canceled: true }) },
          net: { fetch: async () => ({ ok: true, headers: { get: () => 'text/html' }, arrayBuffer: async () => Buffer.from('<h1>ok</h1>') }) },
          shell: { showItemInFolder: () => true, openPath: () => '' },
          webContents: { getAllWebContents: () => [] },
        };
      }
      return origLoad.apply(this, arguments);
    };
    delete require.cache[require.resolve('../src/main/ipc-extensions')];
    const { registerExtensionsIpc } = require('../src/main/ipc-extensions');
    registerExtensionsIpc({
      PARTITION: 'persist:panvo',
      store: { settings: { downloadDir: tmpDlDir, downloadAsk: false }, downloads: [], chromeExtensions: [], pinnedExtensions: [] },
      win: { isDestroyed: () => false, webContents: { isDestroyed: () => false, send: () => {} } },
      assertMainSender: () => {},
      saveStore: () => {},
      getAcceptLanguages: () => 'zh-CN,zh',
    });

    const dlFn = handlers.get('ext:downloads-download');
    const searchFn = handlers.get('ext:downloads-search');
    assert.equal(typeof dlFn, 'function');
    assert.equal(typeof searchFn, 'function');

    const htmlBuf = Buffer.from('<!doctype html><html><body>SingleFile Snapshot</body></html>', 'utf8');
    const r1 = await dlFn({}, {
      extId: sfId,
      url: 'blob:chrome-extension://singlefile/1',
      blobBase64: htmlBuf.toString('base64'),
      mimeType: 'text/html',
      filename: 'Archive.html',
      saveAs: false,
    });
    assert.equal(r1.ok, true);
    assert.equal(typeof r1.id, 'number');
    assert.equal(fs.readFileSync(r1.filename, 'utf8'), htmlBuf.toString('utf8'));

    const sr = searchFn({}, { id: r1.id });
    assert.equal(sr.ok, true);
    assert.equal(sr.items.length, 1);
    assert.equal(sr.items[0].state, 'complete');
    assert.equal(sr.items[0].exists, true);

    await new Promise(r => setTimeout(r, 85));
    const completeEvt = swEvents.find(e => e.ch === 'ext:downloads-event' && e.payload?.eventName === 'onChanged' && e.payload?.payload?.state?.current === 'complete');
    assert.ok(completeEvt, 'downloads.onChanged complete event must be broadcast to MV3 Service Workers');
  } finally {
    Module._load = origLoad;
    delete require.cache[require.resolve('../src/main/ipc-extensions')];
    fs.rmSync(tmpDlDir, { recursive: true, force: true });
  }
});

test('Full Ext Usability 2-4: DevTools same-session host, contextMenus hardening, and dynamic toolbar badges/icons', () => {
  const winsSrc = fs.readFileSync(path.join(ROOT, 'src', 'main', 'windows.js'), 'utf8');
  const ipcWinSrc = fs.readFileSync(path.join(ROOT, 'src', 'main', 'ipc-windows.js'), 'utf8');
  const mainSrc = fs.readFileSync(path.join(ROOT, 'src', 'main.js'), 'utf8');
  const preloadSrc = fs.readFileSync(path.join(ROOT, 'src', 'preload.js'), 'utf8');
  const winPopSrc = fs.readFileSync(path.join(ROOT, 'src', 'renderer', 'window-pop.js'), 'utf8');
  const winRendSrc = fs.readFileSync(path.join(ROOT, 'src', 'renderer', 'windows.js'), 'utf8');
  const cssSrc = fs.readFileSync(path.join(ROOT, 'src', 'styles', 'windows-dock.css'), 'utf8');
  const patchCjs = fs.readFileSync(path.join(ROOT, 'patches', 'electron-chrome-extensions', 'cjs', 'index.js'), 'utf8');
  const patchPre = fs.readFileSync(path.join(ROOT, 'patches', 'electron-chrome-extensions', 'chrome-extension-api.preload.js'), 'utf8');
  const mv3Src = fs.readFileSync(path.join(ROOT, 'src', 'mv3-compat-preload.js'), 'utf8');

  // Block 2: DevTools same-session host + DevToolsAPI.addExtensions sync
  assert.match(winsSrc, /function openDevToolsForWebContents\(/);
  assert.match(winsSrc, /session:\s*targetSes/);
  assert.match(winsSrc, /wc\.setDevToolsWebContents\(dtWc\)/);
  assert.match(winsSrc, /DevToolsAPI\.addExtensions/);
  assert.match(ipcWinSrc, /ctx\.openDevToolsForWebContents\(wc,\s*\{\s*toggle:\s*true\s*\}\)/);

  // Block 3: Context menus hardening & update handler
  assert.match(winsSrc, /ctx\.chromeExts\.getContextMenuItems\(wc,\s*p\)/);
  assert.match(patchCjs, /handle\("contextMenus\.update",\s*this\.update\)/);
  assert.match(patchCjs, /itemMap\.set\(String\(item\.props\.id\)/);
  assert.match(patchPre, /update:\s*invokeExtension2\("contextMenus\.update"\)/);

  // Block 4: Dynamic badges, RGBA color normalization, MV3 SW imageData, and toolbar rendering
  assert.match(patchCjs, /handleProp\("BadgeTextColor",\s*"textColor"\)/);
  assert.match(patchCjs, /getVisualState\(extensionId,\s*tabId\)/);
  assert.match(patchCjs, /this\.ctx\.emit\("browser-action-updated"/);
  assert.match(patchCjs, /nativeImage\.createFromBitmap/);
  assert.match(patchPre, /_rgbaBase64:\s*btoa\(bin\)/);
  assert.match(mainSrc, /ctx\.getExtActionStateSnapshot\s*=/);
  assert.match(mainSrc, /ctx\.chromeExts\.on\('browser-action-updated'/);
  assert.match(preloadSrc, /getExtActionState:/);
  assert.match(preloadSrc, /onExtActionState:/);
  assert.match(winPopSrc, /function applyExtActionStateForWin\(W\)/);
  assert.match(winPopSrc, /x\.pinned&&\(x\.popupUrl\|\|x\.hasAction\|\|x\.optionsUrl\)/);
  assert.match(winRendSrc, /applyExtActionStateForWin\(W\)/);
  assert.match(cssSrc, /\.wt-ext-pin \.ext-badge/);
  assert.match(mv3Src, /Object\.defineProperty\(chromeObj,\s*'downloads'/);
});

test('Scripting ISOLATED world preservation + DevTools dedup + SW contextMenus cold-start + side-panel default guard', async () => {
  const patchPre = fs.readFileSync(path.join(ROOT, 'patches', 'electron-chrome-extensions', 'chrome-extension-api.preload.js'), 'utf8');
  const patchCjs = fs.readFileSync(path.join(ROOT, 'patches', 'electron-chrome-extensions', 'cjs', 'index.js'), 'utf8');
  const winsSrc = fs.readFileSync(path.join(ROOT, 'src', 'main', 'windows.js'), 'utf8');
  const ipcExtSrc = fs.readFileSync(path.join(ROOT, 'src', 'main', 'ipc-extensions.js'), 'utf8');
  const winPopSrc = fs.readFileSync(path.join(ROOT, 'src', 'renderer', 'window-pop.js'), 'utf8');

  // 1. P0: Native chrome.scripting (ISOLATED world) must be preserved when Chromium provides it,
  //    and fallback scripting handlers must never execute ISOLATED scripts in webpage MAIN world.
  assert.match(patchPre, /shouldInject:\s*\(\)\s*=>\s*!origChrome\.scripting/);
  assert.match(patchPre, /hasNative\("executeScript"\)/);
  assert.match(patchPre, /hasNative\("registerContentScripts"\)/);
  assert.match(patchCjs, /String\(s\.world \|\| "ISOLATED"\)\.toUpperCase\(\) !== "MAIN"/);
  assert.match(patchCjs, /does not execute ISOLATED extension scripts in MAIN world/);
  assert.match(ipcExtSrc, /cannot execute ISOLATED extension scripts in MAIN world/);

  // Runtime verification: when native chrome.scripting exists, chrome-extension-api.preload.js preserves it verbatim
  let nativeExecCalled = false;
  let nativeRegCalled = false;
  const nativeExecFn = async () => { nativeExecCalled = true; return [{ frameId: 0, result: 'isolated-ok' }]; };
  const nativeRegFn = async () => { nativeRegCalled = true; };
  const mainWorld = {
    location: { href: `${SCHEME_EXT}singlefileextaaaaaaaaaaaaaaaaaaa/popup.html`, protocol: 'chrome-extension:', hostname: 'singlefileextaaaaaaaaaaaaaaaaaaa' },
    chrome: {
      runtime: { id: 'singlefileextaaaaaaaaaaaaaaaaaaa', getManifest: () => ({ manifest_version: 3, permissions: ['scripting'] }) },
      scripting: {
        executeScript: nativeExecFn,
        insertCSS: async () => {},
        removeCSS: async () => {},
        registerContentScripts: nativeRegFn,
        updateContentScripts: async () => {},
        getRegisteredContentScripts: async () => [],
        unregisterContentScripts: async () => {},
      },
      storage: { local: { get: () => {}, set: () => {} } },
    },
    navigator: { language: 'en-US', languages: ['en-US'] },
    console, setTimeout, clearTimeout, Promise, Object, Proxy, Reflect, Array, Map, Set, URL, Error, JSON, RegExp, Math, Date, Number, String, Boolean, queueMicrotask,
  };
  mainWorld.globalThis = mainWorld;
  mainWorld.window = mainWorld;
  const fakeElectron = {
    ipcRenderer: {
      invoke: async () => { throw new Error('must not call fallback crx-msg when native scripting exists'); },
      send: () => {},
      sendSync: () => ({ uiLanguage: 'zh-CN', uiLocale: 'zh_CN', acceptLanguages: ['zh-CN'], messages: {} }),
      on: () => {}, once: () => {}, addListener: () => {}, removeListener: () => {},
    },
    contextBridge: {
      exposeInMainWorld: (k, v) => { mainWorld[k] = v; },
      executeInMainWorld: ({ func }) => { vm.runInNewContext(`(${func.toString()})();`, mainWorld); },
    },
    webFrame: { executeJavaScript: (c) => vm.runInNewContext(c, mainWorld) },
  };
  const origLoad = Module._load;
  const origLoc = global.location;
  const origIso = process.contextIsolated;
  const prevRan = global.__cayoCrxPreloadRan;
  try {
    Module._load = function (req, parent, isMain) {
      if (req === 'electron') return fakeElectron;
      return origLoad.apply(this, arguments);
    };
    global.location = mainWorld.location;
    process.contextIsolated = true;
    delete global.__cayoCrxPreloadRan;
    delete require.cache[require.resolve('../patches/electron-chrome-extensions/chrome-extension-api.preload.js')];
    require('../patches/electron-chrome-extensions/chrome-extension-api.preload.js');
    const res = await mainWorld.chrome.scripting.executeScript({ target: { tabId: 1 }, files: ['content.js'] });
    await mainWorld.chrome.scripting.registerContentScripts([{ id: 's1', js: ['bridge.js'], matches: ['<all_urls>'] }]);
    assert.equal(nativeExecCalled, true, 'native chrome.scripting.executeScript must be called');
    assert.equal(nativeRegCalled, true, 'native chrome.scripting.registerContentScripts must be called');
    assert.equal(res[0].result, 'isolated-ok');
  } finally {
    Module._load = origLoad;
    global.location = origLoc;
    process.contextIsolated = origIso;
    if (prevRan !== undefined) global.__cayoCrxPreloadRan = prevRan;
    else delete global.__cayoCrxPreloadRan;
    delete require.cache[require.resolve('../patches/electron-chrome-extensions/chrome-extension-api.preload.js')];
  }

  // 2. P1: DevTools dedup WeakSets + once('did-finish-load')
  assert.match(winsSrc, /const syncedDevToolsWc = new WeakSet\(\)/);
  assert.match(winsSrc, /const customDevToolsWc = new WeakSet\(\)/);
  assert.match(winsSrc, /dtWc\.once\('did-finish-load'/);

  // 3. P1: SW crx-msg cold-start retry + registration-completed listener + subdomain match pattern
  assert.match(patchPre, /msg\.includes\("No handler registered"\)/);
  assert.match(patchCjs, /serviceWorkers\.on\("registration-completed"/);
  assert.match(patchCjs, /pattern\.replace\(":\/\/\*\."/);

  // 4. P2: Side-panel button strictly requires hasSidePanel & sidePanelEnabled===true (default false for non-Muse)
  assert.match(ipcExtSrc, /const spEnabled = Boolean\(meta\.hasSidePanel\) && \(/);
  assert.match(winPopSrc, /const showSidePanel=Boolean\(spInfo&&x\.hasSidePanel===true&&x\.sidePanelEnabled===true&&spInfo\.sidePanelEnabled===true\)/);
});

test('Final 3 wrap-up fixes: SingleFile downloads & blob fallback, SW onInstalled contextMenus lifecycle, and preload order / side-panel external links', async () => {
  const patchPre = fs.readFileSync(path.join(ROOT, 'patches', 'electron-chrome-extensions', 'chrome-extension-api.preload.js'), 'utf8');
  const spSrc = fs.readFileSync(path.join(ROOT, 'src', 'main', 'ext-side-panel.js'), 'utf8');
  const winsSrc = fs.readFileSync(path.join(ROOT, 'src', 'main', 'windows.js'), 'utf8');
  const mv3Src = fs.readFileSync(path.join(ROOT, 'src', 'mv3-compat-preload.js'), 'utf8');
  const ipcExtSrc = fs.readFileSync(path.join(ROOT, 'src', 'main', 'ipc-extensions.js'), 'utf8');

  // 1. Preload order independence: chrome-extension-api.preload.js must not clobber real downloads or __panvoCompat wrappers
  assert.match(patchPre, /!globalThis\.__panvoRealDownloadsInstalled/);
  assert.match(patchPre, /base\.openOptionsPage\.__panvoCompat/);
  assert.match(patchPre, /base\.create\.__panvoCompat/);
  assert.match(mv3Src, /__panvoRealDownloadsInstalled = true/);
  assert.match(mv3Src, /wrappedOpenOptions\.__panvoCompat = true/);
  assert.match(mv3Src, /wrappedCreate\.__panvoCompat = true/);
  assert.match(mv3Src, /wrappedWinCreate\.__panvoCompat = true/);

  // 2. ext-side-panel.js & windows.js must not double-load chrome-extension-api.preload.js via webPreferences.preload
  assert.doesNotMatch(spSrc, /require\.resolve\('electron-chrome-extensions\/preload'\)/);
  assert.doesNotMatch(winsSrc, /require\.resolve\('electron-chrome-extensions\/preload'\)/);
  // will-navigate intercepts http(s) & options pages for both normal popups AND non-Muse side panels
  assert.match(spSrc, /else if \(!isMuse && \/\^https\?:\\\/\\\/\/i\.test\(target\)\)/);
  assert.match(spSrc, /else if \(!isMuse && target\.startsWith\('chrome-extension:\/\/'\)\)/);

  // 3. Reverse-order preload runtime check: mv3-compat-preload.js runs BEFORE chrome-extension-api.preload.js
  const invoked = [];
  const createdTimers = [];
  const mainWorld = {
    location: { href: `${SCHEME_EXT}immtransextaaaaaaaaaaaaaaaaaaaaa/popup.html`, protocol: 'chrome-extension:', hostname: 'immtransextaaaaaaaaaaaaaaaaaaaaa' },
    chrome: {
      runtime: {
        id: 'immtransextaaaaaaaaaaaaaaaaaaaaa',
        getManifest: () => ({ manifest_version: 3, version: '1.36.5', options_page: 'options-modern.html' }),
      },
      tabs: { query: (_q, cb) => cb && cb([]) },
      storage: { local: { get: () => {}, set: () => {} } },
    },
    navigator: { language: 'en-US', languages: ['en-US'] },
    document: { readyState: 'complete', documentElement: {}, querySelectorAll: () => [], addEventListener: () => {} },
    addEventListener: () => {},
    open: () => null,
    MutationObserver: class { observe() {} },
    console,
    setTimeout: (fn, ms) => { const t = setTimeout(fn, ms); if (t.unref) t.unref(); createdTimers.push(t); return t; },
    clearTimeout,
    setInterval: (fn, ms) => { const t = setInterval(fn, ms); if (t.unref) t.unref(); createdTimers.push(t); return t; },
    clearInterval,
    Promise, Object, Proxy, Reflect, Array, Map, Set, URL, Error, JSON, RegExp, Math, Date, Number, String, Boolean, queueMicrotask,
    btoa: (s) => Buffer.from(s, 'binary').toString('base64'),
    Uint8Array,
  };
  mainWorld.globalThis = mainWorld;
  mainWorld.window = mainWorld;
  const fakeElectron = {
    ipcRenderer: {
      invoke: async (ch, payload) => {
        invoked.push({ ch, payload });
        if (ch === 'ext:downloads-download') return { ok: true, id: 77 };
        if (ch === 'ext:open-options') return { ok: true, tab: { id: 10 } };
        if (ch === 'ext:tabs-create') return { ok: true, tab: { id: 11 } };
        return { ok: true };
      },
      send: () => {},
      sendSync: () => ({ uiLanguage: 'zh-CN', uiLocale: 'zh_CN', acceptLanguages: ['zh-CN'], messages: {} }),
      on: () => {}, once: () => {}, addListener: () => {}, removeListener: () => {},
    },
    contextBridge: {
      exposeInMainWorld: (k, v) => { mainWorld[k] = v; },
      executeInMainWorld: ({ func }) => { vm.runInNewContext(`(${func.toString()})();`, mainWorld); },
    },
    webFrame: { executeJavaScript: (c) => vm.runInNewContext(c, mainWorld) },
  };
  const origLoad = Module._load;
  const origLoc = global.location;
  const origIso = process.contextIsolated;
  const prevRan = global.__cayoCrxPreloadRan;
  try {
    Module._load = function (req, parent, isMain) {
      if (req === 'electron') return fakeElectron;
      return origLoad.apply(this, arguments);
    };
    global.location = mainWorld.location;
    process.contextIsolated = true;
    delete global.__cayoCrxPreloadRan;
    delete require.cache[require.resolve('../src/mv3-compat-preload.js')];
    delete require.cache[require.resolve('../patches/electron-chrome-extensions/chrome-extension-api.preload.js')];
    // Run mv3-compat FIRST, then chrome-extension-api.preload.js SECOND (worst-case order)
    require('../src/mv3-compat-preload.js');
    require('../patches/electron-chrome-extensions/chrome-extension-api.preload.js');

    const dlId = await mainWorld.chrome.downloads.download({ url: 'https://example.com/page.html', filename: 'page.html' });
    assert.equal(dlId, 77, 'chrome.downloads.download must NOT be overwritten by noop stub');
    await mainWorld.chrome.runtime.openOptionsPage();
    await mainWorld.chrome.tabs.create({ url: 'https://immersivetranslate.com/docs/' });
    await mainWorld.chrome.windows.create({ url: 'https://immersivetranslate.com/text/' });

    assert.ok(invoked.some(x => x.ch === 'ext:downloads-download'), 'downloads.download must hit ext:downloads-download');
    assert.ok(invoked.some(x => x.ch === 'ext:open-options'), 'openOptionsPage must hit ext:open-options');
    assert.equal(invoked.filter(x => x.ch === 'ext:tabs-create').length, 2, 'tabs.create and windows.create must hit ext:tabs-create');
  } finally {
    for (const t of createdTimers) { clearTimeout(t); clearInterval(t); }
    Module._load = origLoad;
    global.location = origLoc;
    process.contextIsolated = origIso;
    if (prevRan !== undefined) global.__cayoCrxPreloadRan = prevRan;
    else delete global.__cayoCrxPreloadRan;
    delete require.cache[require.resolve('../src/mv3-compat-preload.js')];
    delete require.cache[require.resolve('../patches/electron-chrome-extensions/chrome-extension-api.preload.js')];
  }

  // 4. Cross-origin blob: URL download resolution via matching webContents + SW lifecycle idempotency
  assert.match(ipcExtSrc, /async function readBlobFromMatchingWebContents\(blobUrl\)/);
  assert.match(ipcExtSrc, /function handleSwLifecycle\(_e, payload = \{\}\)/);
  assert.match(ipcExtSrc, /sw\.ipc\.handle\('ext:sw-lifecycle', handleSwLifecycle\)/);

  const tmpDlDir = fs.mkdtempSync(path.join(require('os').tmpdir(), 'panvo-wrapup-dl-'));
  const handlers = new Map();
  const swEvents = [];
  const origLoad2 = Module._load;
  try {
    const fakeBlobHtml = '<!doctype html><html><body>SingleFile Cross-Origin Blob</body></html>';
    const fakeTabWc = {
      isDestroyed: () => false,
      getURL: () => 'https://example.com/article',
      executeJavaScript: async (code) => {
        if (code.includes('blob:https://example.com/sf-uuid-1')) {
          return { base64: Buffer.from(fakeBlobHtml, 'utf8').toString('base64'), mimeType: 'text/html' };
        }
        return null;
      },
    };
    const fakeSw = {
      ipc: {
        handle: () => {},
        send: (ch, payload) => swEvents.push({ ch, payload }),
      },
    };
    const fakeSes = {
      getUserAgent: () => 'Mozilla/5.0 Chrome/145.0.0.0',
      setUserAgent: () => {},
      extensions: { getAllExtensions: () => [] },
      serviceWorkers: {
        getAllRunning: () => ({ 1: { scope: `${SCHEME_EXT}singlefileaaaaaaaaaaaaaaaaaaaaaa/` } }),
        getWorkerFromVersionID: () => fakeSw,
        on: () => {},
      },
    };
    Module._load = function (req, parent, isMain) {
      if (req === 'electron') {
        return {
          app: { isReady: () => true, getPath: () => tmpDlDir, getLocale: () => 'zh-CN' },
          ipcMain: { handle: (ch, fn) => handlers.set(ch, fn), on: () => {} },
          session: { fromPartition: () => fakeSes },
          dialog: {},
          net: { fetch: async () => { throw new Error('should not fetch blob via net.fetch'); } },
          shell: { openPath: () => {}, showItemInFolder: () => {} },
          webContents: { getAllWebContents: () => [fakeTabWc] },
        };
      }
      return origLoad2.apply(this, arguments);
    };
    delete require.cache[require.resolve('../src/main/ipc-extensions')];
    const { registerExtensionsIpc } = require('../src/main/ipc-extensions');
    const storeObj = { settings: { downloadDir: tmpDlDir, downloadAsk: false }, downloads: [], chromeExtensions: [], pinnedExtensions: [] };
    registerExtensionsIpc({
      PARTITION: 'persist:panvo',
      store: storeObj,
      wins: new Map([[1, { id: 1, url: 'https://example.com/article', view: { webContents: fakeTabWc } }]]),
      win: { isDestroyed: () => false, webContents: { isDestroyed: () => false, send: () => {} } },
      assertMainSender: () => {},
      saveStore: () => {},
      getAcceptLanguages: () => 'zh-CN,zh',
    });

    // Cross-origin blob:https://example.com/... download without blobBase64 from SW
    const dlFn = handlers.get('ext:downloads-download');
    const dlRes = await dlFn({}, {
      extId: 'singlefileaaaaaaaaaaaaaaaaaaaaaa',
      url: 'blob:https://example.com/sf-uuid-1',
      filename: 'CrossOrigin.html',
      saveAs: false,
    });
    assert.equal(dlRes.ok, true);
    assert.equal(fs.readFileSync(dlRes.filename, 'utf8'), fakeBlobHtml);
    assert.equal(storeObj.downloads.length, 1);
    assert.equal(storeObj.downloads[0].state, 'completed');

    await new Promise(r => setTimeout(r, 85));
    const createdIdx = swEvents.findIndex(e => e.ch === 'ext:downloads-event' && e.payload?.eventName === 'onCreated');
    const completeIdx = swEvents.findIndex(e => e.ch === 'ext:downloads-event' && e.payload?.eventName === 'onChanged' && e.payload?.payload?.state?.current === 'complete');
    assert.ok(createdIdx >= 0 && completeIdx > createdIdx, 'onCreated must precede onChanged(complete)');

    // SW lifecycle idempotency: first sight => install, second call in same session => shouldFire:false
    const lcFn = handlers.get('ext:sw-lifecycle');
    const lc1 = lcFn({}, { extId: 'immtransextaaaaaaaaaaaaaaaaaaaaa', version: '1.36.5' });
    assert.equal(lc1.shouldFire, true);
    assert.equal(lc1.reason, 'install');
    const lc2 = lcFn({}, { extId: 'immtransextaaaaaaaaaaaaaaaaaaaaa', version: '1.36.5' });
    assert.equal(lc2.shouldFire, false);
    assert.equal(storeObj.extInstalledVersions.immtransextaaaaaaaaaaaaaaaaaaaaa, '1.36.5');

    // Simulate next app session (re-register IPC with same persisted store) => chrome_update, then version bump => update
    handlers.clear();
    registerExtensionsIpc({
      PARTITION: 'persist:panvo',
      store: storeObj,
      wins: new Map(),
      win: { isDestroyed: () => false, webContents: { isDestroyed: () => false, send: () => {} } },
      assertMainSender: () => {},
      saveStore: () => {},
      getAcceptLanguages: () => 'zh-CN,zh',
    });
    const lcFn2 = handlers.get('ext:sw-lifecycle');
    const lc3 = lcFn2({}, { extId: 'immtransextaaaaaaaaaaaaaaaaaaaaa', version: '1.36.5' });
    assert.equal(lc3.shouldFire, true);
    assert.equal(lc3.reason, 'chrome_update');

    const lc4 = lcFn2({}, { extId: 'bitwardenextaaaaaaaaaaaaaaaaaaaa', version: '2026.11.2' });
    assert.equal(lc4.shouldFire, true);
    assert.equal(lc4.reason, 'install');

    // Simulate version bump on next app session => update + previousVersion
    handlers.clear();
    registerExtensionsIpc({
      PARTITION: 'persist:panvo',
      store: storeObj,
      wins: new Map(),
      win: { isDestroyed: () => false, webContents: { isDestroyed: () => false, send: () => {} } },
      assertMainSender: () => {},
      saveStore: () => {},
      getAcceptLanguages: () => 'zh-CN,zh',
    });
    const lcFn3 = handlers.get('ext:sw-lifecycle');
    const lc5 = lcFn3({}, { extId: 'immtransextaaaaaaaaaaaaaaaaaaaaa', version: '1.37.0' });
    assert.equal(lc5.shouldFire, true);
    assert.equal(lc5.reason, 'update');
    assert.equal(lc5.previousVersion, '1.36.5');
  } finally {
    Module._load = origLoad2;
    delete require.cache[require.resolve('../src/main/ipc-extensions')];
    fs.rmSync(tmpDlDir, { recursive: true, force: true });
  }
});

test('Electron 45 fixes: isolated MV3 Service Worker bridge + native globalThis.browser aliasing in both preload orders', async () => {
  const mv3Path = require.resolve('../src/mv3-compat-preload.js');
  const crxPath = require.resolve('../patches/electron-chrome-extensions/chrome-extension-api.preload.js');

  async function runDualPreloadScenario({ isSw, order }) {
    const invoked = [];
    const crxMsgs = [];
    const createdTimers = [];
    const extId = 'nfbccefndfijiikpflklldkdnfkcblge';

    // Simulate Chromium 146+ / Electron 45+ having a distinct native `browser` object (browser !== chrome)
    const nativeBrowserStub = {
      runtime: { id: extId, openOptionsPage: () => { throw new Error('native browser.runtime.openOptionsPage should be bypassed'); } },
      tabs: {}, // missing tabs.create, matching W.tabs.create is not a function
    };
    const nativeChromeStub = {
      runtime: {
        id: extId,
        getManifest: () => ({ manifest_version: 3, version: '1.36.5', options_page: 'options-modern.html', permissions: ['contextMenus', 'downloads', 'sidePanel'] }),
        onConnect: { addListener: () => {} },
        onMessage: { addListener: () => {} },
      },
      tabs: { query: (_q, cb) => cb && cb([]) },
      storage: { local: { get: () => {}, set: () => {} } },
    };

    const mainWorld = {
      chrome: nativeChromeStub,
      browser: nativeBrowserStub,
      navigator: { language: 'en-US', languages: ['en-US'] },
      console,
      setTimeout: (fn, ms) => { const t = setTimeout(fn, ms); if (t.unref) t.unref(); createdTimers.push(t); return t; },
      clearTimeout,
      setInterval: (fn, ms) => { const t = setInterval(fn, ms); if (t.unref) t.unref(); createdTimers.push(t); return t; },
      clearInterval,
      Promise, Object, Proxy, Reflect, Array, Map, Set, URL, Error, JSON, RegExp, Math, Date, Number, String, Boolean, queueMicrotask,
      btoa: (s) => Buffer.from(s, 'binary').toString('base64'),
      Uint8Array,
    };
    if (!isSw) {
      mainWorld.location = { href: `${SCHEME_EXT}${extId}/popup.html`, protocol: 'chrome-extension:', hostname: extId };
      mainWorld.document = { readyState: 'complete', documentElement: {}, querySelectorAll: () => [], addEventListener: () => {} };
      mainWorld.addEventListener = () => {};
      mainWorld.open = () => null;
      mainWorld.MutationObserver = class { observe() {} };
      mainWorld.window = mainWorld;
    }
    mainWorld.globalThis = mainWorld;

    const fakeElectron = {
      ipcRenderer: {
        invoke: async (ch, ...args) => {
          invoked.push({ ch, args });
          if (ch === 'crx-msg') {
            crxMsgs.push(args);
            return null;
          }
          if (ch === 'ext:downloads-download') return { ok: true, id: 88 };
          if (ch === 'ext:open-options') return { ok: true, tab: { id: 21 } };
          if (ch === 'ext:tabs-create') return { ok: true, tab: { id: 22 } };
          if (ch === 'ext:sw-lifecycle') return { shouldFire: true, reason: 'install' };
          return { ok: true };
        },
        send: () => {},
        sendSync: () => ({ uiLanguage: 'zh-CN', uiLocale: 'zh_CN', acceptLanguages: ['zh-CN'], messages: {} }),
        on: () => {}, once: () => {}, addListener: () => {}, removeListener: () => {},
      },
      contextBridge: {
        exposeInMainWorld: (k, v) => { mainWorld[k] = v; },
        executeInMainWorld: ({ func }) => { vm.runInNewContext(`(${func.toString()})();`, mainWorld); },
      },
    };

    const origLoad = Module._load;
    const origLoc = global.location;
    const origIso = process.contextIsolated;
    const origType = process.type;
    const prevCrxRan = global.__cayoCrxPreloadRan;
    const prevMv3Bridged = global.__panvoMv3PreloadBridged;
    try {
      Module._load = function (req, parent, isMain) {
        if (req === 'electron') return fakeElectron;
        return origLoad.apply(this, arguments);
      };
      if (isSw) delete global.location;
      else global.location = mainWorld.location;
      process.contextIsolated = true;
      process.type = isSw ? 'service-worker' : 'renderer';
      delete global.__cayoCrxPreloadRan;
      delete global.__panvoMv3PreloadBridged;
      delete require.cache[mv3Path];
      delete require.cache[crxPath];

      if (order === 'mv3-then-crx') {
        require(mv3Path);
        require(crxPath);
      } else {
        require(crxPath);
        require(mv3Path);
      }

      // 1. Main World must be patched (not isolated preload realm) and browser === chrome
      assert.equal(mainWorld.__panvoMv3CompatInstalled, true, `${order} (${isSw ? 'SW' : 'Frame'}) must install in Main World`);
      assert.equal(mainWorld.__panvoRealDownloadsInstalled, true, `${order} (${isSw ? 'SW' : 'Frame'}) must set __panvoRealDownloadsInstalled`);
      assert.equal(mainWorld.browser, mainWorld.chrome, `${order} (${isSw ? 'SW' : 'Frame'}) must alias globalThis.browser to globalThis.chrome`);
      assert.notEqual(mainWorld.browser, nativeBrowserStub, 'distinct native browser stub must be replaced');

      // 2. browser.* calls must hit Panvo shims (fixes Immersive Translate popup W.tabs.create & SingleFile downloads & Muse sidePanel)
      await mainWorld.browser.sidePanel.setPanelBehavior({ openPanelOnActionClick: true });
      const dlId = await mainWorld.browser.downloads.download({ url: 'https://example.com/a.html', filename: 'a.html' });
      assert.equal(dlId, 88);
      await mainWorld.browser.runtime.openOptionsPage();
      await mainWorld.browser.tabs.create({ url: 'https://app.immersivetranslate.com/pdf' });
      mainWorld.browser.contextMenus.create({ id: 'it-translate', title: '翻译网页' });

      assert.ok(invoked.some(x => x.ch === 'ext:downloads-download'), 'browser.downloads.download must route to ext:downloads-download');
      assert.ok(invoked.some(x => x.ch === 'ext:open-options'), 'browser.runtime.openOptionsPage must route to ext:open-options');
      assert.ok(invoked.some(x => x.ch === 'ext:tabs-create'), 'browser.tabs.create must route to ext:tabs-create');
      assert.ok(crxMsgs.some(a => a[1] === 'contextMenus.create'), 'browser.contextMenus.create must route through crx-msg');

      // 3. In SW mode, registering browser.runtime.onInstalled must fire via ext:sw-lifecycle
      if (isSw) {
        let installedDetails = null;
        mainWorld.browser.runtime.onInstalled.addListener((d) => { installedDetails = d; });
        await new Promise((r) => setTimeout(r, 230));
        assert.equal(installedDetails?.reason, 'install', `${order} SW onInstalled must fire via ext:sw-lifecycle`);
      }
    } finally {
      for (const t of createdTimers) { clearTimeout(t); clearInterval(t); }
      Module._load = origLoad;
      if (origLoc === undefined) delete global.location;
      else global.location = origLoc;
      process.contextIsolated = origIso;
      process.type = origType;
      if (prevCrxRan !== undefined) global.__cayoCrxPreloadRan = prevCrxRan;
      else delete global.__cayoCrxPreloadRan;
      if (prevMv3Bridged !== undefined) global.__panvoMv3PreloadBridged = prevMv3Bridged;
      else delete global.__panvoMv3PreloadBridged;
      delete require.cache[mv3Path];
      delete require.cache[crxPath];
    }
  }

  await runDualPreloadScenario({ isSw: true, order: 'crx-then-mv3' });
  await runDualPreloadScenario({ isSw: true, order: 'mv3-then-crx' });
  await runDualPreloadScenario({ isSw: false, order: 'crx-then-mv3' });
  await runDualPreloadScenario({ isSw: false, order: 'mv3-then-crx' });
});

test('Muse load-stall fix: cross-context storage.session broadcasts to chrome.storage.onChanged & DNR ResourceType/RuleActionType enums', async () => {
  const museId = 'jnakhhjmpmoohbjgfccbccfoifnmbdjd';
  const otherId = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
  const sentToPanel = [];
  const sentToSw = [];
  const sentToOther = [];
  const handlers = new Map();
  const origLoad = Module._load;

  try {
    const fakePanelWc = {
      isDestroyed: () => false,
      getURL: () => `${SCHEME_EXT}${museId}/panel/index.html`,
      send: (ch, payload) => sentToPanel.push({ ch, payload }),
    };
    const fakeOtherWc = {
      isDestroyed: () => false,
      getURL: () => `${SCHEME_EXT}${otherId}/popup.html`,
      send: (ch, payload) => sentToOther.push({ ch, payload }),
    };
    const fakeMuseSw = {
      scope: `${SCHEME_EXT}${museId}/`,
      ipc: {
        handle: () => {},
        send: (ch, payload) => sentToSw.push({ ch, payload }),
      },
    };
    const fakeSes = {
      getUserAgent: () => 'Mozilla/5.0 Chrome/146.0.0.0',
      setUserAgent: () => {},
      extensions: { getAllExtensions: () => [] },
      serviceWorkers: {
        getAllRunning: () => ({ 1: { scope: `${SCHEME_EXT}${museId}/` } }),
        getWorkerFromVersionID: () => fakeMuseSw,
        on: () => {},
      },
    };
    Module._load = function (req, parent, isMain) {
      if (req === 'electron') {
        return {
          app: { isReady: () => true, getPath: () => '/tmp', getLocale: () => 'zh-CN' },
          ipcMain: { handle: (ch, fn) => handlers.set(ch, fn), on: () => {} },
          session: { fromPartition: () => fakeSes },
          dialog: {},
          net: {},
          shell: {},
          webContents: { getAllWebContents: () => [fakePanelWc, fakeOtherWc] },
        };
      }
      return origLoad.apply(this, arguments);
    };
    delete require.cache[require.resolve('../src/main/ipc-extensions')];
    const { registerExtensionsIpc } = require('../src/main/ipc-extensions');
    registerExtensionsIpc({
      PARTITION: 'persist:panvo',
      store: { chromeExtensions: [], pinnedExtensions: [] },
      wins: new Map(),
      win: { isDestroyed: () => false, webContents: { isDestroyed: () => false, send: () => {} } },
      assertMainSender: () => {},
      saveStore: () => {},
      getAcceptLanguages: () => 'zh-CN,zh',
    });

    const sessFn = handlers.get('ext:session-storage');
    assert.equal(typeof sessFn, 'function');

    // SW writes muse.status -> main broadcasts ext:session-storage-changed to Muse panel & SW, NOT other extensions
    const chg = sessFn({}, { op: 'set', extId: museId, originId: 'sw_1', items: { 'muse.status': { connection: { state: 'connected' } } } });
    assert.equal(chg['muse.status'].newValue.connection.state, 'connected');
    assert.equal(sentToPanel.length, 1);
    assert.equal(sentToPanel[0].ch, 'ext:session-storage-changed');
    assert.equal(sentToPanel[0].payload.extId, museId);
    assert.equal(sentToSw.length, 1);
    assert.equal(sentToOther.length, 0, 'must not leak session storage events to unrelated extensions');

    // Panel preload receives ext:session-storage-changed and dispatches to BOTH chrome.storage.onChanged and chrome.storage.session.onChanged
    const panelEnv = runMv3CompatInSandbox({
      isSw: false,
      href: `${SCHEME_EXT}${museId}/panel/index.html`,
      ipcInvoke: async (ch, arg) => (ch === 'ext:session-storage' ? sessFn({}, arg) : { ok: true }),
    });
    panelEnv.chrome.runtime.id = museId;

    const topEvents = [];
    const sessEvents = [];
    panelEnv.chrome.storage.onChanged.addListener((changes, area) => topEvents.push({ changes, area }));
    panelEnv.chrome.storage.session.onChanged.addListener((changes, area) => sessEvents.push({ changes, area }));

    // Simulate incoming broadcast from SW (different originId)
    panelEnv.emitIpc('ext:session-storage-changed', sentToPanel[0].payload);
    assert.equal(topEvents.length, 1, 'chrome.storage.onChanged must receive session changes from SW');
    assert.equal(topEvents[0].area, 'session');
    assert.equal(topEvents[0].changes['muse.status'].newValue.connection.state, 'connected');
    assert.equal(sessEvents.length, 1, 'chrome.storage.session.onChanged must also fire');

    // DNR ResourceType & RuleActionType enums required by Muse background.js
    assert.equal(panelEnv.chrome.declarativeNetRequest.ResourceType.MAIN_FRAME, 'main_frame');
    assert.equal(panelEnv.chrome.declarativeNetRequest.ResourceType.SUB_FRAME, 'sub_frame');
    assert.equal(panelEnv.chrome.declarativeNetRequest.RuleActionType.BLOCK, 'block');
    assert.ok(Object.values(panelEnv.chrome.declarativeNetRequest.ResourceType).length >= 10);
  } finally {
    Module._load = origLoad;
    delete require.cache[require.resolve('../src/main/ipc-extensions')];
  }
});

test('Muse iframe CSP fix: relaxExtSubFrameHeaders strips frame-ancestors & X-Frame-Options only for chrome-extension subFrames', () => {
  const { relaxExtSubFrameHeaders } = require('../src/main/sessions');
  const extOrigin = `${SCHEME_EXT}ikgpdnlajhlfcbkcapdjmgjecjdcegnb`;
  const panelHost = 'panel.panvo.test';

  // 1. Extension-hosted subFrame (e.g. side panel embedding an external web app)
  const relaxed = relaxExtSubFrameHeaders({
    url: `${SCHEME_HTTPS}${panelHost}/?surface=chrome_side_panel`,
    resourceType: 'subFrame',
    initiator: extOrigin,
    responseHeaders: {
      'Content-Security-Policy': [`default-src 'self'; frame-ancestors 'self'; script-src 'self' ${SCHEME_HTTPS}${panelHost}`],
      'X-Frame-Options': ['SAMEORIGIN'],
      'Content-Type': ['text/html; charset=utf-8'],
    },
  });
  assert.ok(relaxed, 'must return modified headers for extension subFrame');
  assert.equal(relaxed['X-Frame-Options'], undefined, 'X-Frame-Options must be removed');
  assert.deepEqual(relaxed['Content-Security-Policy'], [`default-src 'self'; script-src 'self' ${SCHEME_HTTPS}${panelHost}`]);
  assert.deepEqual(relaxed['Content-Type'], ['text/html; charset=utf-8']);

  // 2. Single-directive CSP (only frame-ancestors 'self') deletes header cleanly; supports webContentsId lookup
  const relaxedWc = relaxExtSubFrameHeaders({
    url: `${SCHEME_HTTPS}${panelHost}/?surface=chrome_side_panel`,
    resourceType: 'subFrame',
    initiator: `${SCHEME_HTTPS}${panelHost}`,
    webContentsId: 42,
    responseHeaders: {
      'content-security-policy': ["frame-ancestors 'self'"],
    },
  }, (wcId) => wcId === 42);
  assert.ok(relaxedWc);
  assert.equal(relaxedWc['content-security-policy'], undefined);

  // 3. Normal web page subFrame must NOT be modified (preserve clickjacking protection)
  const untouchedWeb = relaxExtSubFrameHeaders({
    url: `${SCHEME_HTTPS}${panelHost}/?surface=chrome_side_panel`,
    resourceType: 'subFrame',
    initiator: `${SCHEME_HTTPS}evil.panvo.test`,
    webContentsId: 99,
    responseHeaders: {
      'Content-Security-Policy': ["frame-ancestors 'self'"],
      'X-Frame-Options': ['DENY'],
    },
  }, () => false);
  assert.equal(untouchedWeb, null, 'normal web page subFrame must remain untouched');

  // 4. mainFrame navigation must NOT be modified
  const untouchedMain = relaxExtSubFrameHeaders({
    url: `${SCHEME_HTTPS}${panelHost}/`,
    resourceType: 'mainFrame',
    initiator: extOrigin,
    responseHeaders: {
      'Content-Security-Policy': ["frame-ancestors 'self'"],
      'X-Frame-Options': ['DENY'],
    },
  }, () => true);
  assert.equal(untouchedMain, null, 'mainFrame must remain untouched');
});

test('CWS CRX2/CRX3 public key extraction & manifest.key injection preserves official extension ID', () => {
  const os = require('node:os');
  const {
    KNOWN_CWS_PUBLIC_KEYS,
    deriveExtensionIdFromPublicKey,
    extractCrxPublicKey,
    injectManifestKeyIfMissing,
  } = require('../src/main/cws-crx');

  const museKeyB64 = KNOWN_CWS_PUBLIC_KEYS.jnakhhjmpmoohbjgfccbccfoifnmbdjd;
  const musePubBuf = Buffer.from(museKeyB64, 'base64');
  assert.equal(deriveExtensionIdFromPublicKey(musePubBuf), 'jnakhhjmpmoohbjgfccbccfoifnmbdjd');

  // Synthetic CRX2 buffer
  const fakeSig = Buffer.from([1, 2, 3, 4]);
  const fakeZip = Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x14, 0x00]);
  const crx2 = Buffer.alloc(16 + musePubBuf.length + fakeSig.length + fakeZip.length);
  crx2.write('Cr24', 0, 'ascii');
  crx2.writeUInt32LE(2, 4);
  crx2.writeUInt32LE(musePubBuf.length, 8);
  crx2.writeUInt32LE(fakeSig.length, 12);
  musePubBuf.copy(crx2, 16);
  fakeSig.copy(crx2, 16 + musePubBuf.length);
  fakeZip.copy(crx2, 16 + musePubBuf.length + fakeSig.length);
  assert.equal(extractCrxPublicKey(crx2), museKeyB64);

  // Synthetic CRX3 protobuf buffer with two sha256_with_rsa proofs (publisher + CWS)
  const encodeVarint = (n) => {
    const out = [];
    let v = n;
    while (v >= 0x80) { out.push((v & 0x7f) | 0x80); v = Math.floor(v / 128); }
    out.push(v);
    return Buffer.from(out);
  };
  const encodeLenField = (fieldNum, payload) => Buffer.concat([
    encodeVarint(fieldNum * 8 + 2),
    encodeVarint(payload.length),
    payload,
  ]);
  const otherPub = Buffer.from('other-rsa-public-key-bytes');
  const proof1 = encodeLenField(1, otherPub);
  const proof2 = encodeLenField(1, musePubBuf);
  const headerProto = Buffer.concat([encodeLenField(2, proof1), encodeLenField(2, proof2)]);
  const crx3 = Buffer.alloc(12 + headerProto.length + fakeZip.length);
  crx3.write('Cr24', 0, 'ascii');
  crx3.writeUInt32LE(3, 4);
  crx3.writeUInt32LE(headerProto.length, 8);
  headerProto.copy(crx3, 12);
  fakeZip.copy(crx3, 12 + headerProto.length);
  assert.equal(extractCrxPublicKey(crx3, 'jnakhhjmpmoohbjgfccbccfoifnmbdjd'), museKeyB64);

  // injectManifestKeyIfMissing writes key when missing & preserves existing key
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'panvo-crx-key-'));
  try {
    const mfPath = path.join(tmpDir, 'manifest.json');
    fs.writeFileSync(mfPath, JSON.stringify({ manifest_version: 3, name: 'Muse', version: '2.1.106' }), 'utf8');
    assert.equal(injectManifestKeyIfMissing(tmpDir, museKeyB64), true);
    assert.equal(JSON.parse(fs.readFileSync(mfPath, 'utf8')).key, museKeyB64);
    assert.equal(injectManifestKeyIfMissing(tmpDir, 'DIFFERENT_KEY'), false);
    assert.equal(JSON.parse(fs.readFileSync(mfPath, 'utf8')).key, museKeyB64);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Muse Gateway foreground-leak fix: hiddenGateway & Gateway URL tabs are excluded from /tab/list, resolveTargetTab, desktop state & popup open', async () => {
  const { handleLocalCmd } = require('../src/main/local-cmd');
  const cmdBase = SCHEME_HTTPS + 'cmd.' + 'panvo.local';
  const loopbackPing = 'http' + '://127.0.0.1:55734/__panvo_cmd/e78e3bdf7ee0ed36cf905d904e917bbc/ping';

  const makeEntry = (id, url, extra = {}) => ({
    id,
    title: extra.title || `Tab ${id}`,
    url,
    profileId: extra.profileId || 'muse',
    aiManaged: Boolean(extra.aiManaged),
    aiOwnerClientId: extra.aiOwnerClientId || 'muse',
    aiOwnerClientName: extra.aiOwnerClientName || 'Muse',
    hiddenGateway: Boolean(extra.hiddenGateway),
    _closed: false,
    view: {
      webContents: {
        id: 800 + id,
        isDestroyed: () => false,
        getURL: () => extra.liveUrl || url,
        getTitle: () => extra.title || `Tab ${id}`,
        reload: () => {},
      },
    },
  });

  const gwTabFlagged = makeEntry(3, loopbackPing, { hiddenGateway: true, title: 'Panvo Local Command & MCP Gateway' });
  const gwTabByUrl = makeEntry(4, 'about:blank', { liveUrl: `${cmdBase}/ping`, title: 'Gateway Direct' });
  const normalMuseTab = makeEntry(5, `${SCHEME_HTTPS}demo.panvo.test/`, { aiManaged: true, title: 'Demo Page' });

  const localCtx = {
    wins: new Map([
      [3, gwTabFlagged],
      [4, gwTabByUrl],
      [5, normalMuseTab],
    ]),
    focusedId: 3,
    store: { profiles: [{ id: 'muse', name: 'Muse 助理' }], aiDrawer: {} },
    mcpManager: { listTools: () => [] },
  };

  // 1. /tab/list must exclude both hiddenGateway-flagged and live-Gateway-URL tabs, returning only normalMuseTab
  const listRes = await handleLocalCmd(localCtx, `${cmdBase}/tab/list`);
  assert.equal(listRes.ok, true);
  assert.equal(listRes.data.count, 1);
  assert.deepEqual(listRes.data.tabs.map((t) => t.id), [5]);

  // 2. resolveTargetTab (via /tab/reload?id=3 and ?id=4) must refuse to target Gateway tabs
  const reloadGw3 = await handleLocalCmd(localCtx, `${cmdBase}/tab/reload?id=3`);
  assert.equal(reloadGw3.ok, false);
  const reloadGw4 = await handleLocalCmd(localCtx, `${cmdBase}/tab/reload?id=4`);
  assert.equal(reloadGw4.ok, false);

  // 3. openUrlFromPopup blocks foreground open-window for Gateway URLs and routes to hidden cmdChannelView
  const h = createExtSidePanelHarness({ dark: false });
  let openedWindowCount = 0;
  h.ctx.win.webContents.send = (ch) => { if (ch === 'open-window') openedWindowCount++; };
  const extId = 'bpoadfkcbjbfhfodiogcnhhhpibjhbnh';
  h.api.openExtPopupView({
    winId: null,
    extId,
    url: `${SCHEME_EXT}${extId}/popup.html`,
    pinned: false,
    isSidePanel: false,
  });
  let prevented = false;
  h.state.extPopupView.webContents.emit('will-navigate', { preventDefault: () => { prevented = true; } }, `${cmdBase}/ping`);
  assert.equal(prevented, true);
  assert.equal(openedWindowCount, 0, 'Gateway URL must never trigger open-window in foreground desktop');
  h.api.closeExtPopupView();

  // 4. Static contract checks across main.js, windows.js, ipc-windows.js, and ext-side-panel.js
  const mainSrc = fs.readFileSync(path.join(ROOT, 'src', 'main.js'), 'utf8');
  const winsSrc = fs.readFileSync(path.join(ROOT, 'src', 'main', 'windows.js'), 'utf8');
  const ipcWinSrc = fs.readFileSync(path.join(ROOT, 'src', 'main', 'ipc-windows.js'), 'utf8');
  const spSrc = fs.readFileSync(path.join(ROOT, 'src', 'main', 'ext-side-panel.js'), 'utf8');

  assert.match(mainSrc, /\.filter\(\(\[, t\]\) => !t\?\.hiddenGateway(?:\s*&&\s*!t\?\._musePendingBlank)?\)/, 'sendState must filter out hiddenGateway tabs');
  assert.match(mainSrc, /deferMuseBlankReveal/, 'openExtensionTab must defer reveal of Muse about:blank tabs');
  assert.match(mainSrc, /ctx\.markTabHiddenGateway\?\.\(tab\)/, 'tabs.update must hide Gateway tabs');
  assert.match(winsSrc, /function markTabHiddenGateway\(idOrWc\)/, 'windows.js must define markTabHiddenGateway');
  assert.match(winsSrc, /_detachingGatewayCard\s*=\s*true/, 'markTabHiddenGateway must detach renderer card without destroying webContents');
  assert.match(ipcWinSrc, /t\?\.hiddenGateway\s*&&\s*t\?\.?_detachingGatewayCard/, 'win:close must preserve webContents when detaching Gateway card');
  assert.match(ipcWinSrc, /isLocalCmdUrl\(url\)\s*\|\|\s*isLocalCmdLoopbackUrl\(url\)/, 'win:create must force hiddenGateway for Gateway URLs');
  assert.match(spSrc, /isLocalCmdUrl\(u\)\s*\|\|\s*isLocalCmdLoopbackUrl\(u\)/, 'openUrlFromPopup must intercept Gateway URLs');
  assert.match(spSrc, /state\.hooks\.ensureCmdChannelView\?\.\(\)/, 'openUrlFromPopup must route Gateway URLs to ensureCmdChannelView');
});








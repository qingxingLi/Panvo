'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');
const { installElectronMock } = require('./_electron-mock');
const { withNodeKeepAlive } = require('./_test-helpers');
installElectronMock();

const { createMcpManager } = require('../src/main/mcp');
const { createWindowSurface, clampDesktopBounds, DEFAULT_LOGICAL_BOUNDS } = require('../src/main/window-surface');

const HTTPS = 'https' + '://';

function makeDrawerTestEnv({ viewport = { width: 1440, height: 900 }, defaultWindowLocation = 'drawer' } = {}) {
  const fakeStore = {
    settings: {
      mcp: {
        enabled: true,
        port: 19527,
        token: 'panvo_drawer_test_token_1234567890',
        allowEval: false,
        defaultWindowLocation,
        toolPermissions: { browser_restore_windows: 'allow' },
        savedAiWindows: [],
        activeAiWindows: [],
      },
    },
  };
  const wins = new Map();
  let nextWinId = 700;
  let raiseSystemOverlaysCalls = 0;
  let mainWinFocusCalls = 0;
  const rendererEvents = [];
  const childViews = new Set();

  const fakeMainWin = {
    isDestroyed: () => false,
    isFocused: () => true,
    isMinimized: () => false,
    show: () => {},
    focus: () => {},
    restore: () => {},
    getContentBounds: () => ({ x: 0, y: 0, width: viewport.width, height: viewport.height }),
    contentView: {
      addChildView: (v) => childViews.add(v),
      removeChildView: (v) => childViews.delete(v),
    },
    webContents: {
      isDestroyed: () => false,
      send: (_ch, payload) => rendererEvents.push(payload),
      focus: () => { mainWinFocusCalls++; },
    },
  };

  function makeView(id, initialUrl, hooks = {}) {
    let curUrl = initialUrl || 'about:blank';
    let curBounds = { ...DEFAULT_LOGICAL_BOUNDS };
    let visible = true;
    let bgThrottling = false;
    let typedText = '';
    let clickedCoords = null;
    const listeners = new Map();
    const onceListeners = new Map();
    const emit = (ev, ...a) => {
      for (const fn of (listeners.get(ev) || [])) fn(...a);
      const o = onceListeners.get(ev) || [];
      onceListeners.delete(ev);
      for (const fn of o) fn(...a);
    };

    const wc = {
      id,
      isDestroyed: () => !wins.has(id),
      getURL: () => curUrl,
      getTitle: () => 'Drawer Test Page',
      getZoomFactor: () => 1,
      setZoomFactor: () => {},
      setBackgroundThrottling: (val) => { bgThrottling = !!val; },
      loadURL: async (u) => {
        curUrl = u;
        setImmediate(() => emit('did-stop-loading'));
      },
      executeJavaScript: async (code) => {
        const s = String(code || '');
        if (s.includes('queryDeep') || s.includes('querySelector')) return { found: true, matched: true };
        if (s.includes('devicePixelRatio')) {
          return { width: curBounds.width, height: curBounds.height, devicePixelRatio: 1 };
        }
        return { ok: true };
      },
      on: (ev, fn) => { if (!listeners.has(ev)) listeners.set(ev, []); listeners.get(ev).push(fn); },
      once: (ev, fn) => { if (!onceListeners.has(ev)) onceListeners.set(ev, []); onceListeners.get(ev).push(fn); },
      removeListener: (ev, fn) => { listeners.set(ev, (listeners.get(ev) || []).filter(x => x !== fn)); },
      debugger: {
        isAttached: () => true,
        attach: () => {},
        detach: () => {},
        on: () => {},
        sendCommand: async (method, params) => {
          if (method === 'Page.captureScreenshot') {
            if (typeof hooks.onScreenshot === 'function') {
              await hooks.onScreenshot({ id, curBounds, visible });
            }
            return { data: Buffer.from('fakepng').toString('base64') };
          }
          if (method === 'Accessibility.getFullAXTree') {
            return {
              nodes: [
                {
                  nodeId: '0',
                  role: { value: 'RootWebArea' },
                  childIds: ['1', '2'],
                },
                {
                  nodeId: '1',
                  backendDOMNodeId: 101,
                  role: { value: 'button' },
                  name: { value: 'Next' },
                },
                {
                  nodeId: '2',
                  backendDOMNodeId: 102,
                  role: { value: 'textbox' },
                  name: { value: 'Query' },
                },
              ],
            };
          }
          if (method === 'DOM.getBoxModel') {
            assert.ok(curBounds.width > 0 && curBounds.height > 0, 'Sleeping view bounds must NEVER be 0x0');
            return { model: { content: [10, 10, 110, 10, 110, 40, 10, 40] } };
          }
          if (method === 'Input.dispatchMouseEvent' && params?.type === 'mousePressed') {
            clickedCoords = { x: params.x, y: params.y };
          }
          if (method === 'Input.insertText') {
            typedText += String(params?.text || '');
          }
          if (method === 'Runtime.evaluate') {
            const expr = String(params?.expression || '');
            if (expr.includes('devicePixelRatio')) {
              return { result: { value: { width: curBounds.width, height: curBounds.height, devicePixelRatio: 1 } } };
            }
            if (expr.includes('queryDeep') || expr.includes('#ready')) {
              return { result: { value: true } };
            }
            return { result: { value: { x: 60, y: 25, ok: true } } };
          }
          return {};
        },
      },
    };

    const view = {
      webContents: wc,
      setBounds: (b) => { curBounds = { ...b }; },
      getBounds: () => ({ ...curBounds }),
      setVisible: (v) => { visible = !!v; },
      _inspect: () => ({ curBounds, visible, bgThrottling, typedText, clickedCoords }),
    };
    return view;
  }

  let screenshotHook = null;
  const mcp = createMcpManager({
    app: { getVersion: () => '1.0.6' },
    wins,
    getMainWin: () => fakeMainWin,
    getStore: () => fakeStore,
    saveStore: () => {},
    raiseSystemOverlays: () => { raiseSystemOverlaysCalls++; },
    createWin: (url, _a, _b, _c, _d, opts = {}) => {
      const id = nextWinId++;
      const view = makeView(id, url, {
        onScreenshot: async (info) => {
          if (screenshotHook) await screenshotHook(info);
        },
      });
      const w = {
        id,
        aiManaged: true,
        aiPip: true,
        humanTakeover: false,
        url,
        title: 'AI Win',
        bounds: { ...DEFAULT_LOGICAL_BOUNDS },
        aiPartition: opts.partition,
        view,
      };
      wins.set(id, w);
      return id;
    },
    closeWin: (id) => wins.delete(id),
    normalizeInput: s => s,
    sendState: () => {},
  });

  const bot = mcp.addClient({ name: 'DrawerBot', scopes: ['read', 'interact'] });
  const ctx = mcp.authenticateRequest({ headers: { authorization: `Bearer ${bot.client.token}` } });

  return {
    mcp,
    ctx,
    wins,
    fakeStore,
    rendererEvents,
    getRaiseOverlayCalls: () => raiseSystemOverlaysCalls,
    getMainWinFocusCalls: () => mainWinFocusCalls,
    setScreenshotHook: (fn) => { screenshotHook = fn; },
  };
}

// Regression 1: Screenshot wake race
test('Regression 1: browser_screenshot on drawer window + concurrent browser_set_window_location(desktop) keeps desktop rendering:true', async () => {
  const env = makeDrawerTestEnv({ defaultWindowLocation: 'drawer' });
  const openRes = await env.mcp.handleJsonRpc({
    jsonrpc: '2.0', id: 1, method: 'tools/call',
    params: { name: 'browser_open', arguments: { url: HTTPS + 'race.local/', alias: 'race-win', waitForLoad: false } },
  }, env.ctx);
  const { winId } = JSON.parse(openRes.result.content[0].text);
  const t = env.wins.get(winId);
  assert.equal(t.aiLocation, 'drawer');
  assert.equal(t.aiRendering, false);

  let releaseShot;
  let shotStarted;
  const shotStartedP = new Promise(r => { shotStarted = r; });
  env.setScreenshotHook(async () => {
    shotStarted();
    await new Promise(r => { releaseShot = r; });
  });

  const shotP = env.mcp.handleJsonRpc({
    jsonrpc: '2.0', id: 2, method: 'tools/call',
    params: { name: 'browser_screenshot', arguments: { winId } },
  }, env.ctx);

  await shotStartedP;
  // Mid-screenshot: move window to desktop
  const moveRes = await env.mcp.handleJsonRpc({
    jsonrpc: '2.0', id: 3, method: 'tools/call',
    params: { name: 'browser_set_window_location', arguments: { winId, location: 'desktop' } },
  }, env.ctx);
  assert.ok(!moveRes.result.isError, moveRes.result.content?.[0]?.text);
  releaseShot();

  const shotRes = await shotP;
  assert.ok(!shotRes.result.isError, shotRes.result.content?.[0]?.text);

  // After screenshot finally runs, window MUST stay on desktop with rendering: true
  assert.equal(t.aiLocation, 'desktop');
  assert.equal(t.aiRendering, true);
  assert.equal(t.view._inspect().visible, true);

  const listRes = await env.mcp.handleJsonRpc({
    jsonrpc: '2.0', id: 4, method: 'tools/call',
    params: { name: 'browser_list_windows', arguments: {} },
  }, env.ctx);
  const winInfo = JSON.parse(listRes.result.content[0].text).windows.find(w => w.winId === winId);
  assert.equal(winInfo.location, 'desktop');
  assert.equal(winInfo.rendering, true);
});

// Regression 2: Full drawer-state MCP pipeline
test('Regression 2: drawer window full pipeline navigate -> wait -> snapshot -> click -> type -> screenshot keeps non-zero bounds, returns to rendering:false, wakeMs < 500', async () => {
  const env = makeDrawerTestEnv({ defaultWindowLocation: 'drawer' });
  const openRes = await env.mcp.handleJsonRpc({
    jsonrpc: '2.0', id: 1, method: 'tools/call',
    params: { name: 'browser_open', arguments: { url: HTTPS + 'pipe.local/start', alias: 'pipe-win', waitForLoad: false } },
  }, env.ctx);
  const { winId } = JSON.parse(openRes.result.content[0].text);
  const t = env.wins.get(winId);
  assert.equal(t.aiLocation, 'drawer');
  assert.equal(t.aiRendering, false);
  // Logical bounds preserved (never 0x0) and background throttling NOT forced on
  assert.equal(t.view._inspect().curBounds.width, 1280);
  assert.equal(t.view._inspect().curBounds.height, 800);
  assert.equal(t.view._inspect().bgThrottling, false);

  const navRes = await env.mcp.handleJsonRpc({
    jsonrpc: '2.0', id: 2, method: 'tools/call',
    params: { name: 'browser_navigate', arguments: { winId, url: HTTPS + 'pipe.local/form' } },
  }, env.ctx);
  assert.ok(!navRes.result.isError, navRes.result.content?.[0]?.text);

  const waitRes = await env.mcp.handleJsonRpc({
    jsonrpc: '2.0', id: 3, method: 'tools/call',
    params: { name: 'browser_wait', arguments: { winId, selector: '#ready', timeoutMs: 2000 } },
  }, env.ctx);
  assert.ok(!waitRes.result.isError, waitRes.result.content?.[0]?.text);

  const snapRes = await env.mcp.handleJsonRpc({
    jsonrpc: '2.0', id: 4, method: 'tools/call',
    params: { name: 'browser_snapshot', arguments: { winId } },
  }, env.ctx);
  assert.ok(!snapRes.result.isError, snapRes.result.content?.[0]?.text);
  const snapData = JSON.parse(snapRes.result.content[0].text);
  assert.ok(snapData.elementCount >= 2);

  const clickRes = await env.mcp.handleJsonRpc({
    jsonrpc: '2.0', id: 5, method: 'tools/call',
    params: { name: 'browser_click', arguments: { winId, ref: 'e1' } },
  }, env.ctx);
  assert.ok(!clickRes.result.isError, clickRes.result.content?.[0]?.text);
  assert.ok(t.view._inspect().clickedCoords, 'click dispatched to non-zero coords');

  const typeRes = await env.mcp.handleJsonRpc({
    jsonrpc: '2.0', id: 6, method: 'tools/call',
    params: { name: 'browser_type', arguments: { winId, text: 'hello drawer' } },
  }, env.ctx);
  assert.ok(!typeRes.result.isError, typeRes.result.content?.[0]?.text);
  assert.equal(t.view._inspect().typedText, 'hello drawer');

  const shotRes = await env.mcp.handleJsonRpc({
    jsonrpc: '2.0', id: 7, method: 'tools/call',
    params: { name: 'browser_screenshot', arguments: { winId } },
  }, env.ctx);
  assert.ok(!shotRes.result.isError, shotRes.result.content?.[0]?.text);
  const shotMeta = JSON.parse(shotRes.result.content[1].text);
  assert.equal(typeof shotMeta.wakeMs, 'number');
  assert.ok(shotMeta.wakeMs < 500, `Expected wakeMs < 500ms, got ${shotMeta.wakeMs}`);
  // After screenshot finishes, drawer window returns cleanly to sleeping state
  assert.equal(t.aiLocation, 'drawer');
  assert.equal(t.aiRendering, false);
  assert.equal(t.view._inspect().visible, false);
});

// Regression 3: Takeover round-trip from drawer
test('Regression 3: drawer window takeover expands to desktop, completed handback returns to drawer sleep, cancelled clears state', async () => {
  const env = makeDrawerTestEnv({ defaultWindowLocation: 'drawer' });
  const openRes = await env.mcp.handleJsonRpc({
    jsonrpc: '2.0', id: 1, method: 'tools/call',
    params: { name: 'browser_open', arguments: { url: HTTPS + 'login.local/', alias: 'login-win', waitForLoad: false } },
  }, env.ctx);
  const { winId } = JSON.parse(openRes.result.content[0].text);
  const t = env.wins.get(winId);
  assert.equal(t.aiLocation, 'drawer');
  assert.equal(t.aiRendering, false);

  // Start synchronous takeover on drawer window
  const tkP = env.mcp.handleJsonRpc({
    jsonrpc: '2.0', id: 2, method: 'tools/call',
    params: { name: 'browser_request_takeover', arguments: { winId, reason: '需要扫码登录', wait: true, timeoutSec: 10 } },
  }, env.ctx);
  await new Promise(r => setImmediate(r));

  // Window stays in drawer with red badge / takeover lock until user clicks "前往接管" or drawer card
  assert.equal(t.aiLocation, 'drawer');
  assert.equal(t.aiRendering, false);
  assert.equal(t.humanTakeover, true);
  assert.ok(env.rendererEvents.some(e => e.type === 'takeover-requested' && e.winId === winId && e.locationBeforeTakeover === 'drawer'));

  // Simulate user clicking "前往接管" / expanding drawer card
  env.mcp.setAiWindowLocation(winId, 'desktop', { temporary: true });
  assert.equal(t.aiLocation, 'desktop');
  assert.equal(t.aiRendering, true);

  const pending = env.mcp.getStatus().pendingTakeovers;
  assert.equal(pending.length, 1);

  // User completes takeover -> returns automatically to drawer sleep & resolves sync wait
  env.mcp.resolveTakeover(pending[0].id, '已登录', 'completed');
  const tkOut = JSON.parse((await tkP).result.content[0].text);
  assert.equal(tkOut.status, 'completed');
  assert.equal(t.humanTakeover, false);
  assert.equal(t.aiLocation, 'drawer');
  assert.equal(t.aiRendering, false);
  assert.equal(t.view._inspect().visible, false);

  // Second takeover -> cancelled also returns cleanly to drawer & emits takeover-resolved
  const tkP2 = env.mcp.handleJsonRpc({
    jsonrpc: '2.0', id: 3, method: 'tools/call',
    params: { name: 'browser_request_takeover', arguments: { winId, reason: '二次确认', wait: true, timeoutSec: 10 } },
  }, env.ctx);
  await new Promise(r => setImmediate(r));
  const pending2 = env.mcp.getStatus().pendingTakeovers;
  env.mcp.cancelTakeover(pending2[0].id, '用户取消');
  const tkOut2 = JSON.parse((await tkP2).result.content[0].text);
  assert.equal(tkOut2.status, 'cancelled');
  assert.equal(t.aiLocation, 'drawer');
  assert.equal(t.aiRendering, false);
  assert.ok(env.rendererEvents.some(e => e.type === 'takeover-resolved' && e.winId === winId));
});

// Regression 4: Out-of-bounds desktop coordinate clamping on smaller viewport restore
test('Regression 4: saved large-monitor desktop coordinates are clamped inside 1000x700 viewport on restore', () => {
  const clamped = clampDesktopBounds(
    { x: 2400, y: 1200, width: 360, height: 260 },
    { width: 1000, height: 700 }
  );
  assert.ok(clamped.x >= 12 && clamped.x + clamped.width <= 1000 - 12, `x out of bounds: ${JSON.stringify(clamped)}`);
  assert.ok(clamped.y >= 48 && clamped.y + clamped.height <= 700 - 88, `y out of bounds: ${JSON.stringify(clamped)}`);

  const fakeConfig = {
    activeAiWindows: [
      {
        alias: 'big-screen-win',
        url: HTTPS + 'monitor.local/',
        location: 'desktop',
        desktopBounds: { x: 2900, y: 1500, width: 400, height: 300 },
      },
    ],
  };
  const surface = createWindowSurface({
    wins: new Map(),
    getMainWin: () => ({ isDestroyed: () => false, getContentBounds: () => ({ x: 0, y: 0, width: 1000, height: 700 }) }),
    getConfig: () => fakeConfig,
    saveStore: () => {},
  });
  const restorable = surface.getRestorableActiveWindows();
  assert.equal(restorable.length, 1);
  const b = restorable[0].desktopBounds;
  assert.ok(b.x >= 12 && b.x + b.width <= 1000 - 12);
  assert.ok(b.y >= 48 && b.y + b.height <= 700 - 88);
});

// Regression 5: Multi-layer z-order & drawer avoidance layout
test('Regression 5: open drawer avoidance shifts AI PiP grid left and location transitions always invoke raiseSystemOverlays()', async () => {
  const env = makeDrawerTestEnv({ defaultWindowLocation: 'drawer' });
  const openRes = await env.mcp.handleJsonRpc({
    jsonrpc: '2.0', id: 1, method: 'tools/call',
    params: { name: 'browser_open', arguments: { url: HTTPS + 'zorder.local/', alias: 'z-win', waitForLoad: false } },
  }, env.ctx);
  const { winId } = JSON.parse(openRes.result.content[0].text);

  const before = env.getRaiseOverlayCalls();
  await env.mcp.handleJsonRpc({
    jsonrpc: '2.0', id: 2, method: 'tools/call',
    params: { name: 'browser_set_window_location', arguments: { winId, location: 'desktop' } },
  }, env.ctx);
  const afterDesktop = env.getRaiseOverlayCalls();
  assert.ok(afterDesktop > before, 'moving AI window to desktop must call raiseSystemOverlays()');

  await env.mcp.handleJsonRpc({
    jsonrpc: '2.0', id: 3, method: 'tools/call',
    params: { name: 'browser_set_window_location', arguments: { winId, location: 'drawer' } },
  }, env.ctx);
  assert.ok(env.getRaiseOverlayCalls() > afterDesktop, 'moving AI window to drawer must call raiseSystemOverlays()');

  // Verify computeAiPipGrid respects rightOffset when side drawer (width 330px) is open
  const src = fs.readFileSync(path.join(__dirname, '../src/renderer/windows.js'), 'utf8');
  const m = src.match(/function computeAiPipGrid\([\s\S]*?\n\}/);
  assert.ok(m, 'computeAiPipGrid found in windows.js');
  const sandbox = { DOCK_SAFE: 88, Math, Number };
  vm.runInNewContext(m[0], sandbox);
  const noDrawer = sandbox.computeAiPipGrid({ count: 2, innerWidth: 1440, innerHeight: 900, dockTop: 812, rightOffset: 0 });
  const withDrawer = sandbox.computeAiPipGrid({ count: 2, innerWidth: 1440, innerHeight: 900, dockTop: 812, rightOffset: 330 });
  const drawerLeft = 1440 - 330;
  for (const item of withDrawer.items) {
    assert.ok(item.left + item.width <= drawerLeft - 10, `PiP overlaps open drawer: ${JSON.stringify(item)} vs drawerLeft=${drawerLeft}`);
  }
  assert.ok(withDrawer.items[0].left < noDrawer.items[0].left, 'PiP shifts left when drawer opens');
});

// Regression 6: Auto-grid desktop PiPs do not solidify stale bounds when collapsed into drawer
test('Regression 6: collapsing auto-grid AI window to drawer preserves null desktopBounds; explicit manual bounds persist and can be cleared', async () => {
  const env = makeDrawerTestEnv({ defaultWindowLocation: 'desktop' });
  const openRes = await env.mcp.handleJsonRpc({
    jsonrpc: '2.0', id: 1, method: 'tools/call',
    params: { name: 'browser_open', arguments: { url: HTTPS + 'grid.local/', alias: 'grid-win', waitForLoad: false } },
  }, env.ctx);
  const { winId } = JSON.parse(openRes.result.content[0].text);
  const t = env.wins.get(winId);
  t.bounds = { x: 1120, y: 40, width: 280, height: 220 };

  // Collapse auto-grid window to drawer -> must NOT turn WebContentsView t.bounds into custom aiDesktopBounds
  const toDrawer = await env.mcp.handleJsonRpc({
    jsonrpc: '2.0', id: 2, method: 'tools/call',
    params: { name: 'browser_set_window_location', arguments: { winId, location: 'drawer' } },
  }, env.ctx);
  assert.ok(!toDrawer.result.isError);
  assert.equal(t.aiDesktopBounds || null, null);

  // Restore to desktop -> desktopBounds stays null so renderer places it in computeAiPipGrid()
  const backDesktop = await env.mcp.handleJsonRpc({
    jsonrpc: '2.0', id: 3, method: 'tools/call',
    params: { name: 'browser_set_window_location', arguments: { winId, location: 'desktop' } },
  }, env.ctx);
  const backData = JSON.parse(backDesktop.result.content[0].text);
  assert.equal(backData.desktopBounds, null);

  // Explicit manual drag bounds persist and can be cleared with null
  const manualRes = env.mcp.setAiWindowLocation(winId, 'desktop', { desktopBounds: { x: 200, y: 120, width: 260, height: 240 } });
  assert.equal(manualRes.ok, true);
  assert.deepEqual(manualRes.desktopBounds, { x: 200, y: 120, width: 260, height: 240 });

  const clearedRes = env.mcp.setAiWindowLocation(winId, 'desktop', { desktopBounds: null });
  assert.equal(clearedRes.ok, true);
  assert.equal(clearedRes.desktopBounds, null);
});

// Regression 7: Temporary expansion from drawer (approval view / card expand / login / notification) returns to drawer on handback
test('Regression 7: temporary drawer expansion returns to drawer sleep on handback; explicit pin stays on desktop', async () => {
  const env = makeDrawerTestEnv({ defaultWindowLocation: 'drawer' });
  const openRes = await env.mcp.handleJsonRpc({
    jsonrpc: '2.0', id: 1, method: 'tools/call',
    params: { name: 'browser_open', arguments: { url: HTTPS + 'approve.local/', alias: 'apr-win', waitForLoad: false } },
  }, env.ctx);
  const { winId } = JSON.parse(openRes.result.content[0].text);
  const t = env.wins.get(winId);
  assert.equal(t.aiLocation, 'drawer');
  assert.equal(t.aiRendering, false);

  // Temporary expand (e.g. approval "查看窗口" or drawer card "展开")
  const tempRes = env.mcp.setAiWindowLocation(winId, 'desktop', { fromRenderer: true, temporary: true });
  assert.equal(tempRes.ok, true);
  assert.equal(tempRes.location, 'desktop');
  assert.equal(tempRes.returnLocation, 'drawer');
  assert.equal(t.aiReturnLocation, 'drawer');

  // Switch to normal expanded mode (1120x720)
  env.mcp.setAiWindowMode(winId, 'normal', true, { x: 100, y: 80, width: 1108, height: 670 });
  assert.equal(t.aiPip, false);
  assert.equal(t.bounds.width, 1108);

  // User clicks "交还 AI" -> returns directly to drawer sleep & preserves logical bounds (never shrunk to PiP size)
  const handback = env.mcp.setAiWindowMode(winId, 'pip', true, { x: 1100, y: 40, width: 240, height: 180 });
  assert.equal(handback.ok, true);
  assert.equal(handback.returnedToDrawer, true);
  assert.equal(handback.location, 'drawer');
  assert.equal(t.aiLocation, 'drawer');
  assert.equal(t.aiRendering, false);
  assert.equal(t.aiReturnLocation, null);
  assert.equal(t.view._inspect().visible, false);
  assert.equal(t.bounds.width, 1108, 'returning to drawer must NOT overwrite logical viewport with PiP bounds');

  // Explicit pin to desktop (temporary: false) -> expand -> "交还 AI" stays on desktop PiP
  const pinRes = env.mcp.setAiWindowLocation(winId, 'desktop', { fromRenderer: true });
  assert.equal(pinRes.returnLocation, null);
  assert.equal(t.aiReturnLocation, null);
  env.mcp.setAiWindowMode(winId, 'normal', true, { x: 100, y: 80, width: 1108, height: 670 });
  const pipRes = env.mcp.setAiWindowMode(winId, 'pip', true, { x: 1100, y: 40, width: 240, height: 180 });
  assert.equal(pipRes.ok, true);
  assert.ok(!pipRes.returnedToDrawer);
  assert.equal(t.aiLocation, 'desktop');
  assert.equal(t.aiRendering, true);
  assert.equal(t.bounds.width, 240);
});

// Regression 8: browser_request_takeover from drawer -> user clicks "交还 AI" preserves logical viewport
test('Regression 8: drawer takeover handback via setAiWindowMode skips PiP bounds overwrite and keeps logical viewport', async () => {
  const env = makeDrawerTestEnv({ defaultWindowLocation: 'drawer' });
  const openRes = await env.mcp.handleJsonRpc({
    jsonrpc: '2.0', id: 1, method: 'tools/call',
    params: { name: 'browser_open', arguments: { url: HTTPS + 'tk-bounds.local/', alias: 'tkb-win', waitForLoad: false } },
  }, env.ctx);
  const { winId } = JSON.parse(openRes.result.content[0].text);
  const t = env.wins.get(winId);
  assert.equal(t.bounds.width, 1280);
  assert.equal(t.bounds.height, 800);

  const tkP = env.mcp.handleJsonRpc({
    jsonrpc: '2.0', id: 2, method: 'tools/call',
    params: { name: 'browser_request_takeover', arguments: { winId, reason: '登录确认', wait: true, timeoutSec: 10 } },
  }, env.ctx);
  await new Promise(r => setImmediate(r));
  // Window stays in drawer until user explicitly clicks "前往接管"
  assert.equal(t.aiLocation, 'drawer');
  assert.equal(t.humanTakeover, true);

  env.mcp.setAiWindowLocation(winId, 'desktop', { temporary: true });
  assert.equal(t.aiLocation, 'desktop');
  assert.equal(t.aiReturnLocation, 'drawer');

  // Renderer clicks "交还 AI" (even if PiP bounds were passed)
  const handback = env.mcp.setAiWindowMode(winId, 'pip', true, { x: 1150, y: 40, width: 240, height: 180 });
  assert.equal(handback.returnedToDrawer, true);
  const tkOut = JSON.parse((await tkP).result.content[0].text);
  assert.equal(tkOut.status, 'completed');
  assert.equal(t.aiLocation, 'drawer');
  assert.equal(t.aiRendering, false);
  assert.equal(t.bounds.width, 1280, 'drawer sleep logical width must remain 1280, not 240');
  assert.equal(t.bounds.height, 800, 'drawer sleep logical height must remain 800, not 180');
});

// Regression 9: Takeover handback + browser_restore_windows must not leave privacyLocked=true or native focus trapped on PiP view
test('Regression 9: takeover handback and browser_restore_windows keep privacyLocked=false, release focus, and onWinFocused never auto-expands PiP', async () => {
  const fs = require('fs');
  const path = require('path');
  const env = makeDrawerTestEnv({ defaultWindowLocation: 'desktop' });
  const openRes = await env.mcp.handleJsonRpc({
    jsonrpc: '2.0', id: 1, method: 'tools/call',
    params: { name: 'browser_open', arguments: { url: HTTPS + 'takeover-focus.local/', alias: 'tkf-win', waitForLoad: false } },
  }, env.ctx);
  const { winId } = JSON.parse(openRes.result.content[0].text);
  const t = env.wins.get(winId);
  assert.equal(t.humanTakeover, false);

  // Request takeover -> user takes over -> hands back via setAiWindowMode('pip', true)
  const tkP = env.mcp.handleJsonRpc({
    jsonrpc: '2.0', id: 2, method: 'tools/call',
    params: { name: 'browser_request_takeover', arguments: { winId, reason: '人工确认', wait: true, timeoutSec: 10 } },
  }, env.ctx);
  await new Promise(r => setImmediate(r));
  env.mcp.setAiWindowMode(winId, 'normal', true, { x: 100, y: 80, width: 1000, height: 700 });
  assert.equal(t.humanTakeover, true);

  const beforeFocusCalls = env.getMainWinFocusCalls();
  t.view.webContents.isFocused = () => true;
  const handback = env.mcp.setAiWindowMode(winId, 'pip', true, { x: 1100, y: 40, width: 240, height: 180 });
  assert.equal(handback.ok, true);
  assert.equal(handback.privacyLocked, false, 'handback to PiP must clear privacyLocked');
  assert.equal(t.humanTakeover, false);
  assert.ok(env.getMainWinFocusCalls() > beforeFocusCalls, 'handback to PiP must shift native focus back to mainWin.webContents');
  const tkOut = JSON.parse((await tkP).result.content[0].text);
  assert.equal(tkOut.status, 'completed');

  // browser_restore_windows restores saved PiP window unlocked
  env.fakeStore.settings.mcp.savedAiWindows = [{
    alias: 'restored-pip',
    url: HTTPS + 'restored-pip.local/',
    title: 'Restored PiP',
    mode: 'pip',
    clientId: env.ctx.clientId,
    clientName: env.ctx.name,
    partition: env.ctx.partition,
    savedAt: Date.now(),
  }];
  const restoreRes = await env.mcp.handleJsonRpc({
    jsonrpc: '2.0', id: 3, method: 'tools/call',
    params: { name: 'browser_restore_windows', arguments: { aliases: ['restored-pip'] } },
  }, env.ctx);
  const restoreData = JSON.parse(restoreRes.result.content[0].text);
  assert.equal(restoreData.restoredCount, 1);
  const restoredWin = env.wins.get(restoreData.windows[0].winId);
  assert.equal(restoredWin.aiPip, true);
  assert.equal(restoredWin.humanTakeover, false, 'restored PiP window must not be privacy-locked');

  // Static guard: onWinFocused in renderer/app.js must NOT auto-expand PiP windows on plain focus
  const appJs = fs.readFileSync(path.join(__dirname, '../src/renderer/app.js'), 'utf8');
  const onWinFocusedBlock = appJs.slice(appJs.indexOf('api.onWinFocused('), appJs.indexOf('api.onDownloads('));
  assert.ok(onWinFocusedBlock.includes('if(!reveal)return;'), 'api.onWinFocused must return early without reveal for PiP/drawer');
  assert.ok(onWinFocusedBlock.includes("aiLocation==='drawer'"), 'api.onWinFocused must ignore PiP and drawer AI windows');

  // Static guard: ai-pip-clicked is decoupled from focus events and gated on mouseDown + isCursorInAiBounds()
  const mainWinJs = fs.readFileSync(path.join(__dirname, '../src/main/windows.js'), 'utf8');
  const inputEventBlock = mainWinJs.slice(mainWinJs.indexOf("wc.on('input-event'"), mainWinJs.indexOf("wc.on('focus'"));
  const focusBlock = mainWinJs.slice(mainWinJs.indexOf("wc.on('focus'"), mainWinJs.indexOf('if (!isAi) ctx.focusedId'));
  assert.ok(inputEventBlock.includes("ev?.type === 'mouseDown'"), 'ai-pip-clicked must be triggered on mouseDown');
  assert.ok(inputEventBlock.includes('isCursorInAiBounds()'), 'ai-pip-clicked must verify cursor is inside AI window bounds');
  assert.ok(inputEventBlock.includes("type: 'ai-pip-clicked'"), 'input-event must emit ai-pip-clicked via mcp-event');
  assert.ok(focusBlock.includes("if (t.aiManaged && (t.aiPip || t.aiLocation === 'drawer'))"), 'wc.on(focus) must remain blocked for PiP/drawer');
  assert.ok(focusBlock.includes('restoreUserFocusTarget(null, wc)'), 'wc.on(focus) must bounce focus back for PiP/drawer');
  assert.ok(!focusBlock.includes('ai-pip-clicked'), 'wc.on(focus) must never emit ai-pip-clicked');
  const pipClickBlock = appJs.slice(appJs.indexOf("d.type==='ai-pip-clicked'"), appJs.indexOf("d.type==='eval-permission-requested'"));
  assert.ok(pipClickBlock.includes('setAiPipMode(entry[1],false,true)'), 'app.js must expand desktop PiP on ai-pip-clicked');
});

// Regression 10: Collapse to drawer decouples manual expand from active pending takeover
test('Regression 10: drawer collapse clears humanTakeover only when no pending takeover, preserves active takeover/privacyLock, resize delegates to reflowAiPipWindows, and eval card highlights once mode', async () => {
  const fs = require('fs');
  const path = require('path');
  const env = makeDrawerTestEnv({ defaultWindowLocation: 'desktop' });
  const openRes = await env.mcp.handleJsonRpc({
    jsonrpc: '2.0', id: 1, method: 'tools/call',
    params: { name: 'browser_open', arguments: { url: HTTPS + 'drag-drawer-unlock.local/', alias: 'ddu-win', waitForLoad: false } },
  }, env.ctx);
  const { winId } = JSON.parse(openRes.result.content[0].text);
  const t = env.wins.get(winId);

  // Case A: NO pending takeover — watch-only expand keeps humanTakeover=false; manual takeover + collapse into drawer clears humanTakeover
  env.mcp.setAiWindowMode(winId, 'normal', true, { x: 100, y: 80, width: 1000, height: 700 });
  assert.equal(t.aiPip, false);
  assert.equal(t.humanTakeover, false, 'watch-only expand must not lock AI until user clicks takeover');
  t.humanTakeover = true;
  const moveResA = env.mcp.setAiWindowLocation(winId, 'drawer', { fromRenderer: true, desktopBounds: null });
  assert.equal(moveResA.ok, true);
  assert.equal(t.aiLocation, 'drawer');
  assert.equal(t.aiPip, true, 'moving expanded AI window to drawer must reset aiPip=true');
  assert.equal(t.humanTakeover, false, 'without pending takeover, moving to drawer clears humanTakeover');

  // Case B: ACTIVE pending takeover — collapsing into drawer MUST keep pendingTakeovers & privacyLocked
  const tkP = env.mcp.handleJsonRpc({
    jsonrpc: '2.0', id: 2, method: 'tools/call',
    params: { name: 'browser_request_takeover', arguments: { winId, reason: '登录', wait: true, timeoutSec: 10 } },
  }, env.ctx);
  await new Promise(r => setImmediate(r));
  env.mcp.setAiWindowLocation(winId, 'desktop', { temporary: true });
  env.mcp.setAiWindowMode(winId, 'normal', true, { x: 100, y: 80, width: 1000, height: 700 });
  assert.equal(env.mcp.getStatus().pendingTakeovers.length, 1);

  const moveResB = env.mcp.setAiWindowLocation(winId, 'drawer', { fromRenderer: true, desktopBounds: null });
  assert.equal(moveResB.ok, true);
  assert.equal(t.aiLocation, 'drawer');
  assert.equal(t.aiPip, true);
  assert.equal(t.humanTakeover, true, 'with active pending takeover, collapsing to drawer must keep humanTakeover');
  assert.equal(env.mcp.getStatus().pendingTakeovers.length, 1, 'pending takeover must remain active until user finishes or cancels');

  // Explicitly finish takeover to resolve cleanly
  const tid = env.mcp.getStatus().pendingTakeovers[0].id;
  env.mcp.resolveTakeover(tid, '完成接管', 'completed');
  const tkOut = JSON.parse((await tkP).result.content[0].text);
  assert.equal(tkOut.status, 'completed');
  assert.equal(t.humanTakeover, false);

  const winJs = fs.readFileSync(path.join(__dirname, '../src/renderer/windows.js'), 'utf8');
  const adaptBlock = winJs.slice(winJs.indexOf('function adaptWindowsOnViewportResize()'), winJs.indexOf('function hostKeyOf('));
  assert.ok(adaptBlock.includes('reflowAiPipWindows()'), 'adaptWindowsOnViewportResize must delegate PiP reflow to reflowAiPipWindows');
  assert.ok(!adaptBlock.includes('pipLay.rects.get'), 'adaptWindowsOnViewportResize must not overwrite custom PiP positions with grid rects');

  const appJs = fs.readFileSync(path.join(__dirname, '../src/renderer/app.js'), 'utf8');
  const evalBlock = appJs.slice(appJs.indexOf("d.type==='eval-permission-requested'"), appJs.indexOf("d.type==='dangerous-action-requested'"));
  assert.ok(evalBlock.includes("d.mode==='once'"), 'eval permission card must dynamically highlight primary button based on d.mode');
});

// Regression 11: AI drawer & PiP animation choreography wiring
test('Regression 11: AI animations module loads before ai-drawer, drawer uses full edge slide, single expand button, smooth shrink, no arrange button, and safe glide', () => {
  const indexHtml = fs.readFileSync(path.join(__dirname, '../src/index.html'), 'utf8');
  const animIdx = indexHtml.indexOf('renderer/ai-animations.js');
  const drawerIdx = indexHtml.indexOf('renderer/ai-drawer.js');
  assert.ok(animIdx > 0 && drawerIdx > animIdx, 'ai-animations.js must load before ai-drawer.js in index.html');

  const drawerCss = fs.readFileSync(path.join(__dirname, '../src/styles/ai-drawer.css'), 'utf8');
  assert.ok(drawerCss.includes('translate3d(calc(100%'), '#ai-drawer must slide fully off-screen from the right edge');
  assert.ok(drawerCss.includes('.ai-transfer-ghost') && drawerCss.includes('.ai-ribbon-anim'), 'ribbon extract/collapse CSS classes must exist');
  assert.ok(drawerCss.includes('.ai-shrink-ghost'), 'smooth GPU shrink ghost style must exist');
  assert.ok(drawerCss.includes('white-space:nowrap'), 'drawer header text and buttons must not wrap');

  const drawerJs = fs.readFileSync(path.join(__dirname, '../src/renderer/ai-drawer.js'), 'utf8');
  assert.ok(drawerJs.includes('animateExtractToDesktop') && drawerJs.includes('animateCollapseToDrawer'), 'ai-drawer.js must trigger extract and collapse ribbon animations');
  assert.ok(drawerJs.includes('animateDrawerCardsFlip'), 'ai-drawer.js must trigger FLIP upward glide for remaining drawer cards');
  assert.ok(drawerJs.includes('reflowAiPipWindows({animate:true})'), 'toggleDrawer must animate PiP reflow when drawer slides open/closed');
  assert.ok(!drawerJs.includes('data-aid-pin'), 'drawer card must not have separate pin button');
  assert.ok(!drawerJs.includes('data-aid-expand'), 'drawer card must not have redundant expand button');
  assert.ok(!drawerJs.includes('aid-arrange'), 'drawer header must not include redundant arrange button');
  assert.ok(!drawerJs.includes("'is-fullscreen'") && drawerJs.includes("'win-fs'"), 'ai-drawer.js must clear win-fs rather than is-fullscreen');

  const animJs = fs.readFileSync(path.join(__dirname, '../src/renderer/ai-animations.js'), 'utf8');
  assert.ok(animJs.includes('animateSmoothShrink'), 'ai-animations.js must define animateSmoothShrink');
  assert.ok(animJs.includes('activeGlideMap'), 'glidePipWindows must use single module-level activeGlideMap');

  const winJs = fs.readFileSync(path.join(__dirname, '../src/renderer/windows.js'), 'utf8');
  assert.ok(winJs.includes('glidePipWindows'), 'reflowAiPipWindows must use glidePipWindows for lockstep DOM + WebContentsView glide');
  assert.ok(winJs.includes('W._pipFlipping'), '_layoutViewsNow guard must include W._pipFlipping');
  assert.ok(winJs.includes('animateSmoothShrink'), 'setAiPipMode must trigger smooth GPU shrink animation on handback');
  assert.ok(!winJs.includes("'is-fullscreen'"), 'windows.js must not reference stale is-fullscreen class');
});

// Regression 12: Muse in-app unread notification card in ai-drawer.js + settings-muse.js filter
test('Regression 12: ai-drawer renders clickable Muse unread alert card in #panvo-alerts, expands Muse on click, clears on muse-unread-clear, and settings-muse ignores unread events', () => {
  const drawerSrc = fs.readFileSync(path.join(__dirname, '../src/renderer/ai-drawer.js'), 'utf8');
  const settingsMuseSrc = fs.readFileSync(path.join(__dirname, '../src/renderer/settings-muse.js'), 'utf8');
  assert.ok(
    settingsMuseSrc.includes("'muse-unread-alert'") && settingsMuseSrc.includes("'muse-unread-clear'"),
    'settings-muse.js must ignore muse-unread-alert and muse-unread-clear events'
  );

  // Minimal DOM mock for #panvo-alerts and card buttons
  let museEventCb = null;
  const toggleCalls = [];
  let layoutCalls = 0;
  const alertsChildren = [];

  function makeElem(tag) {
    const listeners = new Map();
    const el = {
      tagName: String(tag || 'DIV').toUpperCase(),
      className: '',
      dataset: {},
      innerHTML: '',
      _removed: false,
      addEventListener: (ev, fn) => { listeners.set(ev, fn); },
      trigger: (ev, e = { stopPropagation() {} }) => { listeners.get(ev)?.(e); },
      remove: () => {
        el._removed = true;
        const idx = alertsChildren.indexOf(el);
        if (idx >= 0) alertsChildren.splice(idx, 1);
      },
      querySelector: (sel) => {
        if (!el._sub) el._sub = new Map();
        if (!el._sub.has(sel)) el._sub.set(sel, makeElem('BUTTON'));
        return el._sub.get(sel);
      },
      querySelectorAll: () => [],
      classList: { toggle: () => {}, contains: () => false },
    };
    return el;
  }

  const alertsHost = {
    appendChild: (node) => { alertsChildren.push(node); return node; },
    querySelector: (sel) => sel === '[data-muse-unread-alert="1"]'
      ? (alertsChildren.find(c => c.dataset?.museUnreadAlert === '1') || null)
      : null,
  };

  const i18nCore = require('../src/shared/i18n-core');
  const zhCatalog = JSON.parse(fs.readFileSync(path.join(__dirname, '../src/locales/zh-CN.json'), 'utf8'));
  const rt = i18nCore.createI18n({ catalogs: { 'zh-CN': zhCatalog }, preference: 'zh-CN' });
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  const sandbox = {
    window: {},
    document: {
      getElementById: (id) => (id === 'panvo-alerts' ? alertsHost : null),
      createElement: (tag) => makeElem(tag),
      addEventListener: () => {},
    },
    t: (k, vars) => rt.t(k, vars),
    esc,
    api: {
      onMuseSetupEvent: (cb) => { museEventCb = cb; return () => {}; },
      toggleExtDrawer: (opts) => { toggleCalls.push(opts); },
    },
    layoutViews: () => { layoutCalls++; },
    setTimeout: () => 1,
    clearTimeout: () => {},
    innerWidth: 1440,
    innerHeight: 900,
    Date,
    Set,
    Map,
    Array,
    Object,
    Number,
    String,
    Boolean,
    Math,
  };
  vm.runInNewContext(drawerSrc, sandbox);
  sandbox.window.panvoAiDrawer.init();
  assert.equal(typeof museEventCb, 'function', 'ai-drawer init must subscribe to api.onMuseSetupEvent');

  // 1. Emit muse-unread-alert -> renders card in #panvo-alerts using standard .panvo-alert structure
  museEventCb({ type: 'muse-unread-alert', title: 'Muse（2 条未读）', body: '已整理好报告', unreadCount: 2 });
  assert.equal(alertsChildren.length, 1);
  const card = alertsChildren[0];
  assert.equal(card.dataset.museUnreadAlert, '1');
  assert.equal(card.className, 'panvo-alert is-ai panvo-muse-alert');
  assert.ok(card.innerHTML.includes('class="panvo-alert-ic"'), 'must use standard .panvo-alert-ic avatar container');
  assert.ok(card.innerHTML.includes('class="panvo-alert-txt"'), 'must use standard .panvo-alert-txt container');
  assert.ok(card.innerHTML.includes('class="panvo-alert-site"'), 'must use standard .panvo-alert-site meta header');
  assert.ok(card.innerHTML.includes('Muse') && card.innerHTML.includes('2 条未读') && card.innerHTML.includes('刚刚'));
  assert.ok(card.innerHTML.includes('class="panvo-alert-body"') && card.innerHTML.includes('已整理好报告'));
  assert.ok(card.innerHTML.includes('class="panvo-alert-btns"') && card.innerHTML.includes('class="pri"'));
  assert.ok(!card.innerHTML.includes('panvo-alert-acts') && !card.innerHTML.includes('class="primary"'));
  assert.ok(layoutCalls >= 1);

  // 2. Clicking "展开 Muse" button dismisses card and calls api.toggleExtDrawer({ forceOpen: true })
  card.querySelector('[data-muse-alert-open]').trigger('click');
  assert.equal(alertsChildren.length, 0);
  assert.equal(toggleCalls.length, 1);
  assert.equal(toggleCalls[0]?.forceOpen, true);

  // 3. Emit alert with data:image avatar + task_done reason, then muse-unread-clear -> dismisses card automatically
  museEventCb({ type: 'muse-unread-alert', title: 'Muse', body: '分析完成', reason: 'task_done', avatarSrc: 'data:image/png;base64,AAAA' });
  assert.equal(alertsChildren.length, 1);
  assert.ok(alertsChildren[0].innerHTML.includes('任务完成') && alertsChildren[0].innerHTML.includes('data:image/png;base64,AAAA'));
  museEventCb({ type: 'muse-unread-clear' });
  assert.equal(alertsChildren.length, 0);

  // 4. Scoped CSS check in src/styles/system-apps.css
  const sysCss = fs.readFileSync(path.join(__dirname, '../src/styles/system-apps.css'), 'utf8');
  assert.ok(sysCss.includes('.panvo-alert.panvo-muse-alert'), 'system-apps.css must define scoped .panvo-alert.panvo-muse-alert styles');
  assert.ok(sysCss.includes('.panvo-alert.panvo-muse-alert .panvo-muse-pill'), 'system-apps.css must style the Muse unread capsule badge');
});

test('Regression 13: drawer windows clear stale PiP timers and never re-apply PiP zoom via win-fit or ipc-windows', () => {
  const wsSrc = fs.readFileSync(path.join(__dirname, '../src/main/window-surface.js'), 'utf8');
  for (const timer of ['t._aiPipZoomTimer', 't._aiZoomFallbackTimer', 't.fitTimer', 't.fitTimer2', 't.autoModeTimer']) {
    assert.ok(wsSrc.includes(`clearTimeout(${timer});`), `window-surface.js applySleep must clear ${timer}`);
  }

  const wfSrc = fs.readFileSync(path.join(__dirname, '../src/main/win-fit.js'), 'utf8');
  const pipGuardMatches = wfSrc.match(/t\.aiManaged && t\.aiPip && t\.aiLocation !== 'drawer'/g) || [];
  assert.ok(pipGuardMatches.length >= 3, `win-fit.js must guard PiP checks against drawer location (found ${pipGuardMatches.length})`);
  assert.ok(wfSrc.includes("if (t._closed || !t.aiPip || t.aiLocation === 'drawer' || wc.isDestroyed()) return;"), 'win-fit.js applyAutoFit mid-flight guard must exclude drawer');

  const ipcSrc = fs.readFileSync(path.join(__dirname, '../src/main/ipc-windows.js'), 'utf8');
  assert.ok(/clearTimeout\(t\.fitTimer2\);\s*if \(t\.aiLocation === 'drawer'\)[\s\S]{0,80}return;/.test(ipcSrc), 'ipc-windows.js win:pre-adapt must clear fitTimer2 and return early for drawer windows');
  assert.ok(ipcSrc.includes("if (!t._closed && t.aiPip && t.aiLocation !== 'drawer' && t.view && !t.view.webContents.isDestroyed()) {"), 'ipc-windows.js _aiPipZoomTimer must exclude drawer windows');
});

test('Regression 14: AI watch-only HUD & non-takeover input/selection blocking survive isolated-world rejection, normal-mode loads, and Windows DPI drift', async () => {
  const museHud = require('../src/main/muse-hud');

  // 1. Isolated-world rejection must fall back to executeJavaScript (both HUD and guard)
  const fallbackScripts = [];
  const rejectingWc = {
    isDestroyed: () => false,
    executeJavaScriptInIsolatedWorld: async () => { throw new Error('isolated world unavailable'); },
    executeJavaScript: async (code) => { fallbackScripts.push(code); },
    mainFrame: { framesInSubtree: [] },
  };
  const normalTab = {
    aiManaged: true,
    aiPip: false,
    humanTakeover: false,
    aiOwnerClientId: 'panvo_agent',
    aiOwnerClientName: 'Panvo AI',
    aiOwnerColor: '#6366f1',
    view: { webContents: rejectingWc },
  };
  // Even with _museHudActiveUntil unset (0), syncMuseHudOnLoad must mount watch-only HUD in normal mode
  museHud.syncMuseHudOnLoad({ store: { settings: { language: 'zh-CN' } } }, normalTab);
  await new Promise(r => setTimeout(r, 20));
  assert.ok(fallbackScripts.length >= 2, 'isolated-world rejection must fall back to executeJavaScript');
  assert.ok(fallbackScripts.some(s => s.includes('__panvo_muse_hud') && s.includes('"watchOnly":true')), 'syncMuseHudOnLoad must mount watch-only takeover HUD in normal mode even without prior active timer');
  assert.ok(fallbackScripts.some(s => s.includes('__panvo_ai_select_lock') && s.includes('selectstart') && s.includes('dragstart')), 'syncAiPipWheelGuard must inject user-select lock and block selectstart/dragstart');
  assert.ok(fallbackScripts.some(s => s.includes('!hudMounted')), 'normal watch-only guard must keep fallback shield whenever HUD is not yet mounted');

  // 2. Generated scripts must be syntactically valid JS in both PiP and normal modes
  for (const s of fallbackScripts) {
    assert.doesNotThrow(() => new Function(s), 'injected HUD/guard script must be syntactically valid JS');
  }

  // 3. Main-process before-input-event & dom-ready & non-renderer setAiWindowMode wiring
  const winSrc = fs.readFileSync(path.join(__dirname, '../src/main/windows.js'), 'utf8');
  assert.ok(winSrc.includes("if (!e.defaultPrevented && t.aiManaged && !t.humanTakeover && !isCdpInputActive(wc))"), 'windows.js before-input-event must block keyboard input for non-takeover AI windows');
  assert.ok(winSrc.includes("wc.on('dom-ready', () => {\n      if (!t._navDomReadyAt) t._navDomReadyAt = Date.now();\n      if (t.aiManaged) {\n        syncMuseHudOnLoad(ctx, t);"), 'windows.js dom-ready must sync watch-only HUD early');
  assert.ok(winSrc.includes("const pad = process.platform === 'win32' ? 16 : 4;"), 'windows.js isCursorInAiBounds must include Windows DPI tolerance');

  const mcpSrc = fs.readFileSync(path.join(__dirname, '../src/main/mcp.js'), 'utf8');
  assert.ok(mcpSrc.includes('syncMuseHudOnLoad(hudCtx, t);\n        persistSavedAiWindows();'), 'mcp.js browser_open must sync HUD/guard after load');
});

test('Regression 15: slow/hanging subresource (wc.isLoading() === true) bypasses suspended wc.executeJavaScript via mainFrame for HUD, AX DOM snapshot, and agent_page_run', () => withNodeKeepAlive(async () => {
  const museHud = require('../src/main/muse-hud');
  const mcpAx = require('../src/main/mcp-ax');

  const mainFrameCalls = [];
  let suspendedCalled = false;
  const neverResolve = () => {
    suspendedCalled = true;
    return new Promise(() => {});
  };
  const loadingWc = {
    isDestroyed: () => false,
    isLoading: () => true,
    getURL: () => 'https://github.com/qingxingLi/Panvo',
    getTitle: () => 'GitHub - qingxingLi/Panvo',
    executeJavaScript: neverResolve,
    executeJavaScriptInIsolatedWorld: neverResolve,
    mainFrame: {
      isDestroyed: () => false,
      framesInSubtree: [],
      executeJavaScript: async (code) => {
        mainFrameCalls.push(String(code || ''));
        if (String(code || '').includes('scopeSel')) {
          return {
            title: 'GitHub - qingxingLi/Panvo',
            url: 'https://github.com/qingxingLi/Panvo',
            elements: [{ domRefId: 'r1', role: 'link', tag: 'a', name: '12 stars', inViewport: true, selector: 'a', rect: { x: 10, y: 10, w: 40, h: 20 } }],
            text: 'Panvo 12 stars',
            scopedToModal: false,
            modalLabel: '',
          };
        }
        return { ok: true };
      },
    },
  };

  // 1. HUD & click/selection guard must mount immediately via mainFrame without calling suspended wc.executeJavaScript*
  const tab = {
    aiManaged: true,
    aiPip: false,
    humanTakeover: false,
    aiOwnerClientId: 'panvo_agent',
    aiOwnerClientName: 'Panvo AI',
    view: { webContents: loadingWc },
  };
  museHud.syncMuseHudOnLoad({ store: { settings: { language: 'zh-CN' } } }, tab);
  await new Promise(r => setTimeout(r, 20));
  assert.equal(suspendedCalled, false, 'HUD/guard must NOT call suspended wc.executeJavaScript* while isLoading() is true');
  assert.ok(mainFrameCalls.some(c => c.includes('__panvo_muse_hud')), 'HUD must inject via mainFrame while page isLoading()');
  assert.ok(mainFrameCalls.some(c => c.includes('panvoAiBlockInput')), 'guard must sync cross-world dataset flag via mainFrame');

  // 2. captureAxSnapshot(dom-fast) must complete immediately via mainFrame instead of timing out at 60s/131s
  const snap = await mcpAx.captureAxSnapshot(loadingWc, null, { selector: 'main' });
  assert.equal(suspendedCalled, false, 'captureAxSnapshot must NOT call suspended wc.executeJavaScript while isLoading() is true');
  assert.equal(snap.elements.length, 1);
  assert.equal(snap.elements[0].name, '12 stars');

  // 3. panvo-agent.js runSafePageScript must also route to mainFrame when isLoading() is true
  const agentSrc = fs.readFileSync(path.join(__dirname, '../src/main/panvo-agent.js'), 'utf8');
  assert.ok(agentSrc.includes("const useMainFrame = (typeof wc.isLoading === 'function' && wc.isLoading() && canMainFrame)"), 'runSafePageScript must use mainFrame.executeJavaScript when wc.isLoading() is true');
}));

test('Regression 16: AI window expand/collapse animations freeze overlapped foreground WebContentsViews without white-flash, use uniform GPU scale/opacity, and avoid focusWindow race', () => {
  const animSrc = fs.readFileSync(path.join(__dirname, '../src/renderer/ai-animations.js'), 'utf8');
  assert.ok(animSrc.includes('beginAiGhostAnim') && animSrc.includes('endAiGhostAnim'), 'ai-animations.js must manage _aiGhostAnimCount lock');
  assert.ok(animSrc.includes('window._aiGhostAnimCount'), 'ai-animations.js must track window._aiGhostAnimCount');
  assert.ok(!animSrc.includes('scale(0.76,0.032)') && !animSrc.includes('scale(0.86,0.032)'), 'ai-animations.js must not squash AI windows into thin 3% ribbons');

  const drawerSrc = fs.readFileSync(path.join(__dirname, '../src/renderer/ai-drawer.js'), 'utf8');
  assert.ok(drawerSrc.includes('freezeOverlappedWebViews'), 'ai-drawer.js expandFromDrawer must freeze overlapped foreground WebContentsViews');

  const desktopSrc = fs.readFileSync(path.join(__dirname, '../src/renderer/desktop.js'), 'utf8');
  assert.ok(!desktopSrc.includes('setAiPipMode(w,false,true);focusWindow(k)'), 'desktop.js must not call focusWindow synchronously after setAiPipMode expand');

  const winSrc = fs.readFileSync(path.join(__dirname, '../src/renderer/windows.js'), 'utf8');
  assert.ok(winSrc.includes('const aiGhostAnimating=(window._aiGhostAnimCount||0)>0||sorted.some(([,w])=>w._pipFlipping);'), '_layoutViewsNow must respect _aiGhostAnimCount and _pipFlipping');
  assert.ok(winSrc.includes('if((draggingOrResizing||aiGhostAnimating)&&!W.dragging&&!W.resizing){freezeWin(W,true);return}'), '_layoutViewsNow must keep overlapped foreground views frozen during AI window animations');
  assert.ok(winSrc.includes("api?.platform==='win32'?120:280"), 'freezeOverlappedWebViews must wait long enough for capturePage + decode before hideWinNow');
  assert.ok(winSrc.includes('scale(${s.toFixed(4)})'), 'animateAiPipFlip must use uniform aspect-preserving scale');
  assert.ok(!winSrc.includes('scale(${sx.toFixed(4)},${sy.toFixed(4)})`},\n      {transform:\'translate3d(0,0,0) scale(1,1)\'}\n    ],{duration:260'), 'animateAiPipFlip must not use non-uniform squash scale');
  const setPipStart = winSrc.indexOf('function setAiPipMode(');
  const setPipBlock = winSrc.slice(setPipStart, setPipStart + 5800);
  assert.ok(setPipBlock.includes('freezeOverlappedWebViews'), 'setAiPipMode shrink must freeze overlapped foreground WebContentsViews');
  assert.ok(setPipBlock.includes('api.capture(W.id'), 'setAiPipMode shrink must capture fresh thumbnail before hiding WebContentsView');

  // Top-left PiP-sized HUD flash guard: setAiWindowMode must apply bounds + zoom BEFORE mounting HUD,
  // and muse-hud must hide normal-mode HUD until viewport resize commits.
  const mcpSrc = fs.readFileSync(path.join(__dirname, '../src/main/mcp.js'), 'utf8');
  const setModeStart = mcpSrc.indexOf('function setAiWindowMode(');
  const setModeBlock = mcpSrc.slice(setModeStart, mcpSrc.indexOf("emitToRenderer({ type: 'ai-window-mode'", setModeStart));
  const setBoundsIdx = setModeBlock.indexOf('t.view.setBounds(nb)');
  const setZoomIdx = setModeBlock.indexOf('wc.setZoomFactor(targetZoom)');
  const showHudIdx = setModeBlock.indexOf('showMuseHud(hudCtx, t,');
  assert.ok(setBoundsIdx > 0 && setZoomIdx > setBoundsIdx && showHudIdx > setZoomIdx, 'setAiWindowMode(fromRenderer) must apply setBounds and setZoomFactor BEFORE mounting normal HUD');

  const hudSrc = fs.readFileSync(path.join(__dirname, '../src/main/muse-hud.js'), 'utf8');
  assert.ok(hudSrc.includes('@media (max-width: 459px), (max-height: 299px)') && hudSrc.includes('.root { display: none !important; }'), 'muse-hud.js must hide HUD via CSS media query on PiP-sized viewports');
  assert.ok(hudSrc.includes('animation: 220ms ease-out both panvoHudEnter') && hudSrc.includes('A 16 16 0 0 0 0 1 Z'), 'muse-hud.js must use Muse-style CSS enter keyframes and tangent SVG ear fillets');
  assert.ok(/if \(t && t\.aiManaged && t\.visible === false\)[\s\S]{0,140}return;/.test(hudSrc), 'muse-hud.js must defer HUD injection while AI WebContentsView is hidden during expand animation');
  assert.ok(!mcpSrc.includes('withMuseHudHidden(wc, () => captureAxSnapshot'), 'mcp.js must not hide/blink HUD during captureAxSnapshot');

  // PiP mode must never mount HUD; win:capture must hide HUD before capturing shrink/minimize thumbnails.
  const museHud = require('../src/main/muse-hud');
  const pipScripts = [];
  const pipTab = {
    aiManaged: true,
    aiPip: true,
    humanTakeover: false,
    aiOwnerClientId: 'panvo_agent',
    aiOwnerClientName: 'Panvo AI',
    view: {
      webContents: {
        isDestroyed: () => false,
        executeJavaScript: async (code) => { pipScripts.push(String(code || '')); },
        mainFrame: { framesInSubtree: [] },
      },
    },
  };
  museHud.showMuseHud({ store: { settings: { language: 'zh-CN' } } }, pipTab, { actionKey: 'click', detail: '测试' });
  assert.equal(pipTab._museHudState.actionKey, 'click', 'showMuseHud must still record state for later normal-mode expansion');
  assert.ok(pipScripts.some(s => s.includes('el.remove()')), 'showMuseHud in PiP mode must remove any stale HUD instead of injecting');
  assert.ok(!pipScripts.some(s => s.includes('attachShadow')), 'showMuseHud in PiP mode must never mount HUD shadow DOM');

  const ipcSrc = fs.readFileSync(path.join(__dirname, '../src/main/ipc-windows.js'), 'utf8');
  assert.ok(ipcSrc.includes('withMuseHudHidden(t, () => t.view.webContents.capturePage())'), 'win:capture must wrap capturePage with withMuseHudHidden for AI windows');
});

test('Regression 17: Windows floating orb drag skips focus bounce while dragging/pointer-down and prevents transient blur/lostpointercapture from falsely opening panel', () => {
  const orbHtml = fs.readFileSync(path.join(__dirname, '../src/agent-orb.html'), 'utf8');
  assert.ok(orbHtml.includes('panvo-agent://orb-drag-end?cancel=1'), 'agent-orb.html must distinguish cancelled drag from click');
  assert.ok(orbHtml.includes('(e.buttons & 1)'), 'agent-orb.html lostpointercapture must ignore while primary button is still pressed');
  assert.ok(orbHtml.includes("window.addEventListener('blur', () => finish(false))"), 'agent-orb.html blur must cancel drag without triggering click');

  const agentOrbJs = fs.readFileSync(path.join(__dirname, '../src/main/agent-orb.js'), 'utf8');
  assert.ok(agentOrbJs.includes('if (orbDragOrigin || orbPointerDown) return;'), 'agent-orb.js focus handler must skip bounce during active drag or pointerDown');
  assert.ok(agentOrbJs.includes("const isCancel = target.includes('cancel=1');"), 'agent-orb.js must handle cancel=1 without opening panel');
  assert.ok(agentOrbJs.includes('if (!allowClick) {'), 'agent-orb.js stopOrbDrag must respect allowClick=false');

  const museOrbJs = fs.readFileSync(path.join(__dirname, '../src/main/muse-orb.js'), 'utf8');
  assert.ok(museOrbJs.includes('if (state.extAvatarDragOrigin || state.extAvatarPointerDown) return;'), 'muse-orb.js focus handler must skip bounce during active drag or pointerDown');
  assert.ok(museOrbJs.includes('panvo-ext://avatar-drag-end?cancel=1'), 'muse-orb.js HTML must distinguish cancelled drag from click');
  assert.ok(museOrbJs.includes("const isCancel = target.includes('cancel=1');"), 'muse-orb.js must handle cancel=1 without opening drawer');

  const dockOrbJs = fs.readFileSync(path.join(__dirname, '../src/main/ai-assistant-dock.js'), 'utf8');
  assert.ok(dockOrbJs.includes('if (slot.orbDragOrigin || slot.orbPointerDown) return;'), 'ai-assistant-dock.js focus handler must skip bounce during active drag or pointerDown');
  assert.ok(dockOrbJs.includes('panvo-asst://orb-drag-end?cancel=1'), 'ai-assistant-dock.js HTML must distinguish cancelled drag from click');
});

test('Regression 18: AI HUD takeover remains functional after capturePage race, background-idle unhide, and restart-restored windows', async () => {
  const museHud = require('../src/main/muse-hud');
  const scripts = [];
  const tab = {
    aiManaged: true,
    aiPip: false,
    humanTakeover: false,
    aiOwnerClientId: 'panvo_agent',
    aiOwnerClientName: 'Panvo AI',
    bounds: { x: 0, y: 0, width: 1000, height: 700 },
    view: {
      webContents: {
        isDestroyed: () => false,
        executeJavaScript: async (code) => { scripts.push(String(code || '')); },
        mainFrame: { framesInSubtree: [] },
      },
    },
  };
  const ctx = { store: { settings: { language: 'zh-CN' } } };
  let releaseCapture;
  const captureGate = new Promise(resolve => { releaseCapture = resolve; });
  const hiddenPromise = museHud.withMuseHudHidden(tab, async () => {
    // Simulate expand calling showMuseHud while win:capture still holds hudHiddenDepth > 0
    museHud.showMuseHud(ctx, tab, { actionKey: 'default', watchOnly: true, holdMs: 0 });
    assert.equal(tab._museHudNonce, undefined, 'showMuseHud must defer mount while withMuseHudHidden is active');
    await captureGate;
    return 'captured';
  });
  await new Promise(r => setTimeout(r, 10));
  releaseCapture();
  const res = await hiddenPromise;
  assert.equal(res, 'captured');
  assert.ok(tab._museHudNonce && typeof tab._museHudNonce === 'string', 'withMuseHudHidden finally must replay deferred HUD sync and allocate a valid takeover nonce');
  assert.ok(scripts.some(s => s.includes(tab._museHudNonce) && s.includes('attachShadow')), 'replayed HUD script must inject matching nonce for takeover button');

  const ipcSrc = fs.readFileSync(path.join(__dirname, '../src/main/ipc-windows.js'), 'utf8');
  assert.ok(ipcSrc.includes('syncMuseHudOnLoad(ctx, t);'), 'win:bounds unhide must re-sync HUD and nonce for expanded AI windows');

  const surfSrc = fs.readFileSync(path.join(__dirname, '../src/main/window-surface.js'), 'utf8');
  assert.ok(surfSrc.includes("profileId: t.profileId || '',"), 'snapshotActiveAiWindows must persist profileId');

  const mcpSrc = fs.readFileSync(path.join(__dirname, '../src/main/mcp.js'), 'utf8');
  assert.ok(mcpSrc.includes("profileId: t.profileId || '',"), 'persistSavedAiWindows must persist profileId');
  assert.ok(mcpSrc.includes("createWin(targetUrl, null, null, false, item.profileId || '',"), 'restored AI windows must pass saved profileId to createWin');
  assert.ok((mcpSrc.match(/ownerClientId/g) || []).length >= 4, 'ai-window-opened events must preserve ownerClientId');
});

test('Regression 19: Muse Phase 1+2 HUD upgrades — click-anywhere takeover, cursor-following hint pill, Top-Layer popover, virtual AI cursor + 4x4 hole, and automatic CDP cursor/input-isolation hook', async () => {
  const museHud = require('../src/main/muse-hud');
  const hudSrc = fs.readFileSync(path.join(__dirname, '../src/main/muse-hud.js'), 'utf8');
  const winSrc = fs.readFileSync(path.join(__dirname, '../src/main/windows.js'), 'utf8');

  // 1. Phase 1 static checks: Top-Layer popover, smooth 0.52s morph & glow, hint pill, click-anywhere takeover, Escape + flashMuseHudHint
  assert.ok(hudSrc.includes("host.setAttribute('popover', 'manual')") && hudSrc.includes('el.showPopover()'), 'HUD must mount on Top-Layer using popover=manual');
  assert.ok(hudSrc.includes('new MutationObserver(') && hudSrc.includes('dialog:modal'), 'HUD must self-heal via MutationObserver and support dialog:modal');
  assert.ok(hudSrc.includes('--morph: .52s;') && hudSrc.includes('--glow: drop-shadow('), 'HUD must use smooth 0.52s morph and dynamic accent glow');
  assert.ok(hudSrc.includes("hint: '点击接管控制权'") && hudSrc.includes("hint: 'Click to take control'"), 'HUD must provide trilingual hint text');
  assert.ok(hudSrc.includes('triggerTakeoverFromShield') && hudSrc.includes('classifyShieldPoint'), 'HUD shield must support click-anywhere takeover with notch/edge exclusion');
  assert.ok(winSrc.includes('flashMuseHudHint') && winSrc.includes("k === 'escape' && !input.meta && !input.control && !input.alt && !input.shift && t._museHudNonce"), 'windows.js before-input-event must support Escape takeover and keyDown hint flash');

  // 2. Phase 2 static checks: Muse virtual cursor SVG + 4x4px evenodd shield hole-punching
  assert.ok(hudSrc.includes('M1.5 1.5L1.5 18.6L6.1 14.5L9.1 21.1L12.1 19.8L9.2 13.3L15.2 13.3Z'), 'HUD must include Muse virtual cursor SVG path');
  assert.ok(hudSrc.includes('panvoCursorEnter') && hudSrc.includes('polygon(evenodd, 0 0, 100% 0, 100% 100%, 0 100%, 0 0,'), 'HUD must include cursor enter animation and 4x4px evenodd shield hole');

  // 3. Behavioral test: withAiCdpInputBypass + installDebuggerCursorHook forwards mouse events to HUD setPointer and brackets Input.setIgnoreInputEvents
  const hudExecs = [];
  const cdpCalls = [];
  const fakeWc = {
    _panvoWatchShield: true,
    _panvoPipGuarded: true,
    isDestroyed: () => false,
    executeJavaScriptInIsolatedWorld: async (_w, arr) => { hudExecs.push(String(arr?.[0]?.code || '')); },
    executeJavaScript: async (code) => { hudExecs.push(String(code || '')); },
    mainFrame: { framesInSubtree: [] },
    debugger: {
      isAttached: () => true,
      sendCommand: async (method, params) => {
        cdpCalls.push({ method, params });
        return { ok: true };
      },
    },
  };

  await museHud.withAiCdpInputBypass(fakeWc, async () => {
    await fakeWc.debugger.sendCommand('Input.dispatchMouseEvent', { type: 'mousePressed', x: 320, y: 240, button: 'left' });
    await fakeWc.debugger.sendCommand('Input.dispatchMouseEvent', { type: 'mouseReleased', x: 320, y: 240, button: 'left' });
  });

  // Verify Input.setIgnoreInputEvents lifecycle: true -> false (for press) -> true -> false (for release) -> true -> false (finally)
  const ignoreEvents = cdpCalls.filter(c => c.method === 'Input.setIgnoreInputEvents').map(c => c.params.ignore);
  assert.equal(ignoreEvents[0], true, 'withAiCdpInputBypass must enable Input.setIgnoreInputEvents on watch-shielded window');
  assert.equal(ignoreEvents[ignoreEvents.length - 1], false, 'withAiCdpInputBypass must restore Input.setIgnoreInputEvents=false on exit');
  assert.equal(fakeWc._panvoCdpIgnoreActive, false, '_panvoCdpIgnoreActive must be false after bypass completes');

  // Verify virtual cursor pointer events were pushed to HUD isolated world
  assert.ok(hudExecs.some(c => c.includes('st.setPointer') && c.includes('"kind":"down"') && c.includes('"x":320')), 'mousePressed must push down pointer event to virtual cursor');
  assert.ok(hudExecs.some(c => c.includes('st.setPointer') && c.includes('"kind":"up"') && c.includes('"y":240')), 'mouseReleased must push up pointer event to virtual cursor');
});

test('Regression 20: Google Sheets / Canvas editor fixes — real clipboard paste with backup/restore, key-sequence typing on canvas_proxy, re-entrant batch focus preservation, and post-write verification', async () => {
  const electron = require('electron');
  const prevClipboard = electron.clipboard;
  let clipText = 'user-original-clip';
  const clipLog = [];
  electron.clipboard = {
    readText: () => clipText,
    readHTML: () => '',
    readRTF: () => '',
    readImage: () => ({ isEmpty: () => true }),
    writeText: (t) => { clipLog.push({ op: 'writeText', text: t }); clipText = String(t); },
    write: (data) => { clipLog.push({ op: 'write', data }); clipText = String(data?.text || ''); },
    clear: () => { clipLog.push({ op: 'clear' }); clipText = ''; },
  };
  delete require.cache[require.resolve('../src/main/mcp')];
  const { createMcpManager: createFreshMcp } = require('../src/main/mcp');

  try {
    const fakeStore = {
      settings: {
        mcp: {
          enabled: true,
          port: 19531,
          token: 'panvo_sheets_test_token_1234567890',
          allowEval: false,
          defaultWindowLocation: 'desktop',
          savedAiWindows: [],
          activeAiWindows: [],
        },
      },
    };
    const wins = new Map();
    let mainWinFocusCalls = 0;
    const cdpLog = [];
    let editorMode = 'canvas_proxy';
    let formulaText = '';
    let inputVal = 'unchanged';
    let aiFocused = false;

    const fakeMainWin = {
      isDestroyed: () => false,
      isFocused: () => true,
      isMinimized: () => false,
      getContentBounds: () => ({ x: 0, y: 0, width: 1440, height: 900 }),
      contentView: { addChildView: () => {}, removeChildView: () => {} },
      webContents: {
        isDestroyed: () => false,
        isFocused: () => !aiFocused,
        send: () => {},
        focus: () => { mainWinFocusCalls += 1; aiFocused = false; },
      },
    };

    const mcp = createFreshMcp({
      app: { getVersion: () => '1.0.13' },
      wins,
      getMainWin: () => fakeMainWin,
      getStore: () => fakeStore,
      saveStore: () => {},
      raiseSystemOverlays: () => {},
      createWin: (url) => {
        const id = 888;
        const wc = {
          id,
          isDestroyed: () => !wins.has(id),
          isFocused: () => aiFocused,
          getURL: () => url,
          getTitle: () => '质量年度总结报告模板 - Sheets',
          getZoomFactor: () => 1,
          setZoomFactor: () => {},
          setBackgroundThrottling: () => {},
          loadURL: async () => {},
          executeJavaScript: async () => ({ ok: true }),
          on: () => {},
          once: () => {},
          removeListener: () => {},
          debugger: {
            isAttached: () => true,
            attach: () => {},
            detach: () => {},
            on: () => {},
            sendCommand: async (method, params) => {
              cdpLog.push({ method, params, focusCallsSoFar: mainWinFocusCalls });
              if (method === 'Input.dispatchMouseEvent' && params?.type === 'mousePressed') {
                aiFocused = true;
              }
              if (method === 'Input.dispatchKeyEvent' && params?.type === 'keyDown' && params?.text) {
                formulaText += params.text;
              }
              if (method === 'Input.dispatchKeyEvent' && params?.commands?.includes('paste')) {
                formulaText = clipText;
              }
              if (method === 'Runtime.evaluate') {
                const expr = String(params?.expression || '');
                if (expr.includes('hasDocsProxy')) {
                  if (editorMode === 'canvas_proxy') {
                    return { result: { value: { kind: 'canvas_proxy', value: '', len: 0, formulaText, hasLargeCanvas: true } } };
                  }
                  return { result: { value: { kind: 'input', value: inputVal, len: inputVal.length, formulaText: null, hasLargeCanvas: false } } };
                }
                return { result: { value: { ok: true } } };
              }
              return {};
            },
          },
        };
        wins.set(id, {
          id,
          aiManaged: true,
          aiPip: false,
          humanTakeover: false,
          url,
          title: 'Sheets',
          bounds: { x: 0, y: 0, width: 1200, height: 800 },
          view: { webContents: wc, setBounds: () => {}, getBounds: () => ({ x: 0, y: 0, width: 1200, height: 800 }), setVisible: () => {} },
        });
        return id;
      },
      closeWin: (id) => wins.delete(id),
      normalizeInput: s => s,
      sendState: () => {},
    });

    const bot = mcp.addClient({ name: 'SheetsBot', scopes: ['read', 'interact'] });
    const ctx = mcp.authenticateRequest({ headers: { authorization: `Bearer ${bot.client.token}` } });
    await mcp.handleJsonRpc({
      jsonrpc: '2.0', id: 1, method: 'tools/call',
      params: { name: 'browser_open', arguments: { url: HTTPS + 'sheets.local/test', alias: 'sheets', waitForLoad: false } },
    }, ctx);

    // 1. Real clipboard paste for TSV + backup/restore user clipboard
    cdpLog.length = 0;
    const pasteRes = await mcp.handleJsonRpc({
      jsonrpc: '2.0', id: 2, method: 'tools/call',
      params: { name: 'browser_paste', arguments: { winId: 888, text: '指标\tQ1\n良率\t99.5%' } },
    }, ctx);
    const pasteOut = JSON.parse(pasteRes.result.content[0].text);
    assert.equal(pasteOut.pasted, true);
    assert.equal(pasteOut.method, 'clipboard_paste');
    assert.equal(pasteOut.verified, true);
    assert.ok(cdpLog.some(c => c.method === 'Input.dispatchKeyEvent' && c.params?.commands?.includes('paste')), 'browser_paste must dispatch native paste key command');
    assert.equal(clipText, 'user-original-clip', 'user clipboard must be restored after browser_paste');

    // 2. Canvas/Sheets batch: click -> type -> Tab -> type -> Enter keeps continuous focus & uses real keyDown/keyUp
    cdpLog.length = 0;
    formulaText = '';
    mainWinFocusCalls = 0;
    const batchRes = await mcp.handleJsonRpc({
      jsonrpc: '2.0', id: 3, method: 'tools/call',
      params: {
        name: 'browser_batch',
        arguments: {
          winId: 888,
          stepDelayMs: 0,
          steps: [
            { action: 'click', x: 180, y: 260 },
            { action: 'type', text: '季度' },
            { action: 'key', key: 'Tab' },
            { action: 'type', text: 'Q1' },
            { action: 'key', key: 'Enter' },
          ],
        },
      },
    }, ctx);
    const batchOut = JSON.parse(batchRes.result.content[0].text);
    assert.equal(batchOut.ok, true);
    assert.equal(batchOut.results[1].method, 'key_sequence', 'canvas_proxy typing must use real key_sequence');
    assert.equal(batchOut.results[1].verified, true);
    const typedKeys = cdpLog.filter(c => c.method === 'Input.dispatchKeyEvent' && c.params?.type === 'keyDown' && c.params?.text).map(c => c.params.text);
    assert.ok(typedKeys.includes('季') && typedKeys.includes('度') && typedKeys.includes('Q') && typedKeys.includes('1'));
    // Every CDP event inside the batch must have run BEFORE mainWinFocusCalls incremented
    assert.ok(cdpLog.every(c => c.focusCallsSoFar === 0), 'withAiFocusPreserved must NOT steal focus away between batch steps');
    assert.equal(mainWinFocusCalls, 1, 'focus should be restored exactly once after the entire browser_batch completes');

    // 3. Post-write verification warns honestly when standard input value did not change
    editorMode = 'input';
    const silentRes = await mcp.handleJsonRpc({
      jsonrpc: '2.0', id: 4, method: 'tools/call',
      params: { name: 'browser_type', arguments: { winId: 888, text: 'hello' } },
    }, ctx);
    const silentOut = JSON.parse(silentRes.result.content[0].text);
    assert.equal(silentOut.verified, false, 'unchanged input value must report verified: false');
    assert.ok(typeof silentOut.warning === 'string' && silentOut.warning.length > 0, 'unchanged input must include a diagnostic warning');
  } finally {
    electron.clipboard = prevClipboard;
    delete require.cache[require.resolve('../src/main/mcp')];
  }
});

test('Regression 21: AI HUD prevents CDP-click takeover flicker and keeps session nonce stable so takeover/resume never gets stuck', async () => {
  const museHud = require('../src/main/muse-hud');
  const hudSrc = fs.readFileSync(path.join(__dirname, '../src/main/muse-hud.js'), 'utf8');
  const winSrc = fs.readFileSync(path.join(__dirname, '../src/main/windows.js'), 'utf8');

  // 1. Bug #2 guards: shield & button handlers ignore events during CDP bypass; no optimistic pill morph; grace release timer
  assert.ok(hudSrc.includes("const isCdpBypass = () => (document.documentElement?.dataset?.panvoAiCdpBypass === '1' || !!window.__panvoAiCdpInputBypass || root.classList.contains('cdp-bypass'));"), 'HUD must check isCdpBypass inside isolated world');
  assert.ok(hudSrc.includes('if (!ev.isTrusted || isCdpBypass()) return;'), 'shield/btn handlers must ignore CDP-synthesized clicks during bypass');
  assert.ok(!hudSrc.includes("root.setAttribute('data-shape', 'pill');\n        emitHudAction('takeover');"), 'triggerTakeoverFromShield must not optimistically mutate shape to pill before main confirms');
  assert.ok(hudSrc.includes('cdpBypassReleaseTimers'), 'withAiCdpInputBypass must keep a short grace window before clearing .cdp-bypass');

  // 2. Bug #3 guards: handleMuseHudAction and hideMuseHud do NOT destroy t._museHudNonce, and resume always clears waiting badge
  const actStart = winSrc.indexOf('const handleMuseHudAction = (hudAct, hudNonce) => {');
  const actBlock = winSrc.slice(actStart, winSrc.indexOf("wc.on('console-message'", actStart));
  assert.ok(!actBlock.includes('t._museHudNonce = null;'), 'handleMuseHudAction must NOT destroy t._museHudNonce on click (prevents DOM/Main nonce desync)');
  assert.ok(actBlock.includes('if (t.humanTakeover) {'), 'handleMuseHudAction(takeover) must be idempotent');
  assert.ok(actBlock.includes("ctx.aiAlertOverlay?.dismissForWin?.(id)"), 'handleMuseHudAction(resume) must dismiss native alert overlay');
  assert.ok(actBlock.includes("type: 'takeover-resolved'"), 'handleMuseHudAction(resume) must clear waiting-user badge even if pendingTakeovers had no entry');

  // 3. Behavioral check: nonce stays identical across showMuseHud -> hideMuseHud -> showMuseTakeoverHud
  const tab = {
    aiManaged: true,
    aiPip: false,
    humanTakeover: false,
    aiOwnerClientId: 'panvo_agent',
    aiOwnerClientName: 'Panvo AI',
    view: {
      webContents: {
        isDestroyed: () => false,
        executeJavaScript: async () => {},
        mainFrame: { framesInSubtree: [] },
      },
    },
  };
  const ctx = { store: { settings: { language: 'zh-CN' } } };
  museHud.showMuseHud(ctx, tab, { actionKey: 'click', watchOnly: true, holdMs: 0 });
  const firstNonce = tab._museHudNonce;
  assert.ok(firstNonce && typeof firstNonce === 'string');
  museHud.hideMuseHud(ctx, tab);
  assert.equal(tab._museHudNonce, firstNonce, 'hideMuseHud must preserve session nonce');
  museHud.showMuseTakeoverHud(ctx, tab);
  assert.equal(tab._museHudNonce, firstNonce, 'showMuseTakeoverHud must keep the same session nonce');
});

test('Regression 22: macOS Dictation guard and deep host-window AI HUD chrome integration', async () => {
  const museHud = require('../src/main/muse-hud');
  const mainJs = fs.readFileSync(path.join(__dirname, '../src/main.js'), 'utf8');
  const winMainJs = fs.readFileSync(path.join(__dirname, '../src/main/windows.js'), 'utf8');
  const ipcWinJs = fs.readFileSync(path.join(__dirname, '../src/main/ipc-windows.js'), 'utf8');
  const preloadJs = fs.readFileSync(path.join(__dirname, '../src/preload.js'), 'utf8');
  const appJs = fs.readFileSync(path.join(__dirname, '../src/renderer/app.js'), 'utf8');
  const winRenJs = fs.readFileSync(path.join(__dirname, '../src/renderer/windows.js'), 'utf8');
  const dockCss = fs.readFileSync(path.join(__dirname, '../src/styles/windows-dock.css'), 'utf8');
  const hudSrc = fs.readFileSync(path.join(__dirname, '../src/main/muse-hud.js'), 'utf8');

  // 1. macOS Dictation guard
  assert.ok(mainJs.includes("setUserDefault('NSDisabledDictationMenuItem', 'boolean', true)"), 'main.js must disable AppKit auto-injected Dictation menu item on macOS');
  assert.ok(winMainJs.includes("if (dk === 'f5' || dk === 'dictation' || dc === 'f5')"), 'windows.js before-input-event must block F5/dictation keys on AI windows on macOS');

  // 2. Direct host-to-main IPC wiring
  assert.ok(ipcWinJs.includes("ipcMain.handle('mcp:hud-action'"), 'ipc-windows.js must expose mcp:hud-action');
  assert.ok(preloadJs.includes("mcpHudAction: (winId, action) => ipcRenderer.invoke('mcp:hud-action', winId, action)"), 'preload.js must expose mcpHudAction');
  assert.ok(winMainJs.includes('t._triggerHudAction = (act) => {'), 'windows.js must bind t._triggerHudAction');

  // 3. Renderer host chrome & CSS wiring (Plan A+: host border + native floating pill)
  assert.ok(appJs.includes("if(d.type==='ai-hud-state')") && appJs.includes('updateAiHostHud('), 'renderer/app.js must route ai-hud-state to updateAiHostHud');
  assert.ok(winRenJs.includes('function updateAiHostHud(') && !winRenJs.includes('class="ai-host-hud"'), 'renderer/windows.js must drive host border via updateAiHostHud without titlebar .ai-host-hud');
  assert.ok(dockCss.includes('.win.is-ai.ai-hud-operating:not(.ai-pip):not(.in-drawer)') && !dockCss.includes('.ai-host-hud{'), 'windows-dock.css must style expanded-only host AI border without .ai-host-hud');
  assert.ok(hudSrc.includes('.root[data-host-chrome="1"] .frame') && hudSrc.includes('.root[data-host-chrome="1"] .bar-wrap'), 'muse-hud.js must hide guest frame and bar-wrap when hostChrome is active');

  // 4. Behavioral test: muse-hud emits ai-hud-state and passes hostChrome:true when ctx.win & ctx.wins are present
  const hudEvents = [];
  const injected = [];
  const tab = {
    id: 501,
    aiManaged: true,
    aiPip: false,
    humanTakeover: false,
    aiOwnerClientId: 'panvo_agent',
    aiOwnerClientName: 'Panvo AI',
    aiOwnerColor: '#0074e8',
    view: {
      webContents: {
        isDestroyed: () => false,
        executeJavaScript: async (code) => { injected.push(String(code || '')); },
        mainFrame: { framesInSubtree: [] },
      },
    },
  };
  const wins = new Map([[501, tab]]);
  const ctx = {
    store: { settings: { language: 'zh-CN' } },
    wins,
    win: {
      isDestroyed: () => false,
      webContents: {
        isDestroyed: () => false,
        send: (_ch, payload) => hudEvents.push(payload),
      },
    },
  };

  museHud.showMuseHud(ctx, tab, { actionKey: 'click', detail: '点击单元格', watchOnly: true, holdMs: 0 });
  assert.ok(injected.some(s => s.includes('"hostChrome":true')), 'showMuseHud must pass hostChrome:true when host window is available');
  assert.ok(hudEvents.some(e => e.type === 'ai-hud-state' && e.winId === 501 && e.active === true && e.mode === 'operating'), 'showMuseHud must emit operating ai-hud-state to host');

  museHud.showMuseTakeoverHud(ctx, tab, { reason: '人工编辑中' });
  assert.ok(hudEvents.some(e => e.type === 'ai-hud-state' && e.winId === 501 && e.active === true && e.mode === 'takeover'), 'showMuseTakeoverHud must emit takeover ai-hud-state to host');

  museHud.hideMuseHud(ctx, tab);
  assert.ok(hudEvents.some(e => e.type === 'ai-hud-state' && e.winId === 501 && e.active === false && e.mode === 'idle'), 'hideMuseHud must emit idle ai-hud-state to host');
});

test('Plan A+ native floating pill: zero guest DOM in takeover, cross-world disposal, and zero-resource non-expanded gating', () => {
  const museHud = require('../src/main/muse-hud');
  const aiHudPill = require('../src/main/ai-hud-pill');
  const mcpSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'main', 'mcp.js'), 'utf8');
  const rendererWinSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'renderer', 'windows.js'), 'utf8');
  const dockCssSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'styles', 'windows-dock.css'), 'utf8');

  // Bug #1 regression: mcp.js hudCtx must forward win + syncAiHudPill + destroyAiHudPill so hostChrome is always true
  assert.ok(mcpSrc.includes('get win() { return typeof getMainWin === \'function\' ? getMainWin() : null; }'), 'mcp.js hudCtx must expose win getter');
  assert.ok(mcpSrc.includes('syncAiHudPill'), 'mcp.js hudCtx must expose syncAiHudPill');
  assert.ok(mcpSrc.includes('destroyAiHudPill'), 'mcp.js hudCtx must expose destroyAiHudPill');

  // Titlebar capsule and waiting-user badge must be removed; glowing borders must exclude .ai-pip and .in-drawer
  assert.ok(!rendererWinSrc.includes('class="ai-host-hud"'), 'renderer/windows.js must not render .ai-host-hud in titlebar');
  assert.ok(!rendererWinSrc.includes('mode-badge mb-wait'), 'renderer/windows.js must not render .mode-badge.mb-wait');
  assert.ok(!dockCssSrc.includes('.ai-host-hud{'), 'windows-dock.css must remove .ai-host-hud styles');
  assert.ok(!dockCssSrc.includes('.mode-badge.mb-wait'), 'windows-dock.css must remove .mode-badge.mb-wait styles');
  assert.ok(dockCssSrc.includes('.win.is-ai.ai-hud-operating:not(.ai-pip):not(.in-drawer)'), 'operating glow must exclude .ai-pip and .in-drawer');
  assert.ok(dockCssSrc.includes('.win.is-ai.ai-hud-takeover:not(.ai-pip):not(.in-drawer)'), 'takeover glow must exclude .ai-pip and .in-drawer');
  assert.ok(dockCssSrc.includes('.win.is-ai.is-waiting-user:not(.ai-pip):not(.in-drawer)'), 'waiting-user glow must exclude .ai-pip and .in-drawer');

  // Native pill eligibility gating (zero resource for non-expanded / hidden / background tabs)
  const baseWin = { isDestroyed: () => false };
  const pillState = { active: true, mode: 'operating', title: 'Panvo', sub: '正在操作', btnText: '接管' };
  const expandedTab = { aiManaged: true, aiPip: false, aiLocation: 'desktop', visible: true, _closed: false, _closing: false, bounds: { x: 100, y: 80, width: 960, height: 640 } };
  const mkCtx = (tabObj, extra = {}) => ({ win: baseWin, viewsHidden: false, htmlFsId: null, wins: new Map([[701, tabObj]]), ...extra });
  assert.equal(aiHudPill.isAiHudPillEligible(mkCtx(expandedTab), 701, pillState), true);
  assert.equal(aiHudPill.isAiHudPillEligible(mkCtx({ ...expandedTab, aiPip: true }), 701, pillState), false);
  assert.equal(aiHudPill.isAiHudPillEligible(mkCtx({ ...expandedTab, aiLocation: 'drawer' }), 701, pillState), false);
  assert.equal(aiHudPill.isAiHudPillEligible(mkCtx({ ...expandedTab, visible: false }), 701, pillState), false);
  assert.equal(aiHudPill.isAiHudPillEligible(mkCtx(expandedTab, { viewsHidden: true }), 701, pillState), false);
  assert.equal(aiHudPill.isAiHudPillEligible(mkCtx(expandedTab, { htmlFsId: 701 }), 701, pillState), false);
  assert.equal(aiHudPill.isAiHudPillEligible(mkCtx(expandedTab), 701, { active: false }), false);

  const pb = aiHudPill.computeAiHudPillBounds({ x: 100, y: 80, width: 960, height: 640 }, pillState, 300);
  assert.ok(pb && pb.y === 82 && pb.height === 62 && pb.width === 332 && pb.x === 414, 'pill view must center horizontally at top of webpage area with shadow padding');

  // Bug #2 regression: takeover with hostChrome=true must dispose in both isolated + main worlds and inject zero guest HUD DOM
  const worldCalls = [];
  const mainCalls = [];
  const pillSynced = [];
  const pillDestroyed = [];
  const tab = {
    id: 602,
    aiManaged: true,
    aiPip: false,
    aiLocation: 'desktop',
    visible: true,
    aiOwnerClientId: 'panvo-agent',
    aiOwnerClientName: 'Panvo',
    bounds: { x: 100, y: 80, width: 960, height: 640 },
    view: {
      webContents: {
        isDestroyed: () => false,
        isLoading: () => false,
        executeJavaScriptInIsolatedWorld: async (_w, arr) => { worldCalls.push(String(arr?.[0]?.code || '')); },
        executeJavaScript: async (code) => { mainCalls.push(String(code || '')); },
        mainFrame: {
          isDestroyed: () => false,
          executeJavaScript: async (code) => { mainCalls.push(String(code || '')); },
          framesInSubtree: [],
        },
      },
    },
  };
  const ctx = {
    store: { settings: { language: 'zh-CN' } },
    wins: new Map([[602, tab]]),
    win: {
      isDestroyed: () => false,
      webContents: { isDestroyed: () => false, send: () => {} },
    },
    syncAiHudPill: (id, payload) => pillSynced.push({ id, payload }),
    destroyAiHudPill: (id, opts) => pillDestroyed.push({ id, opts }),
  };

  museHud.showMuseHud(ctx, tab, { actionKey: 'click', detail: '点击按钮', watchOnly: true, holdMs: 0 });
  assert.equal(pillSynced.length, 1);
  assert.equal(pillSynced[0].payload.mode, 'operating');

  worldCalls.length = 0;
  mainCalls.length = 0;
  museHud.showMuseTakeoverHud(ctx, tab, { reason: 'Panvo已暂停' });
  assert.equal(pillSynced.length, 2);
  assert.equal(pillSynced[1].payload.mode, 'takeover');
  assert.ok(worldCalls.some(c => c.includes('panvoHudWatch = \'0\'')), 'takeover must dispose isolated-world HUD');
  assert.ok(mainCalls.some(c => c.includes('panvoHudWatch = \'0\'')), 'takeover must also dispose main-world fallback HUD');
  assert.ok(!worldCalls.some(c => c.includes('点击接管控制权')), 'takeover with hostChrome=true must never inject guest-page takeover/shield DOM');

  // Drawer / PiP must destroy pill immediately
  tab.humanTakeover = false;
  tab.aiLocation = 'drawer';
  museHud.showMuseHud(ctx, tab, { actionKey: 'click', holdMs: 0 });
  assert.ok(pillDestroyed.some(d => d.id === 602 && d.opts?.clearState === true), 'drawer AI window must destroy native pill');
});

test('AI takeover/handback/auth-sync/click regressions: unblock all worlds & CDP ignore, keep expanded on handback & timeout, preserve takeover on auth rebind, and desktop DOM click fallback', async () => {
  const museHud = require('../src/main/muse-hud');
  const winMainSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'main', 'windows.js'), 'utf8');
  const ipcWinSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'main', 'ipc-windows.js'), 'utf8');
  const mcpSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'main', 'mcp.js'), 'utf8');

  // 1. Auth sync rebind clears stale operating pill state and restores takeover HUD immediately
  assert.ok(ipcWinSrc.includes('humanTakeover: !!(oldTab.humanTakeover || ctx.mcpManager?.hasPendingTakeover?.(id))'), 'rebindAiWindowSession must preserve takeover including pending takeover');
  assert.ok(ipcWinSrc.includes("ctx.destroyAiHudPill?.(id, { clearState: true });\n  oldTab._closed = true;"), 'rebindAiWindowSession must clear stale pill state');
  assert.ok(ipcWinSrc.includes('if (nextTab.humanTakeover) {\n    showMuseTakeoverHud(ctx, nextTab);'), 'rebindAiWindowSession must immediately restore takeover HUD');

  // 2. Handback & idle takeover timeout keep expanded AI windows in place (no auto-shrink to PiP)
  assert.ok(winMainSrc.includes("resolveTakeoverByWinId?.(id, 'User completed manual action.', 'completed', { keepExpanded: true })"), 'resume must pass keepExpanded:true');
  assert.ok(!winMainSrc.includes("ctx.win.webContents.send('mcp-event', { type: 'ai-window-mode', winId: id, mode: 'pip' });"), 'resume must not auto-minimize expanded AI window to PiP');
  assert.ok(!mcpSrc.includes("emitToRenderer({ type: 'ai-window-mode', winId: id, mode: 'pip' });"), 'mcp takeover timeout/notify must not desync-shrink expanded window to PiP');

  // 3. Desktop browser_click has DOM/pointer fallback wrapped in withAiCdpInputBypass
  assert.ok(mcpSrc.includes('return withAiCdpInputBypass(wc, async () => {'), 'triggerDomClickFallback must run under withAiCdpInputBypass');
  assert.ok(mcpSrc.includes("new PointerEvent('pointerdown'"), 'triggerDomClickFallback must dispatch pointer/mouse sequence for modal widgets');

  // 4. Takeover force-releases Input.setIgnoreInputEvents({ ignore: false }) and unblocks both isolated & main worlds
  const sentCdp = [];
  const isoCalls = [];
  const mainCalls = [];
  const fakeWc = {
    isDestroyed: () => false,
    isLoading: () => false,
    _panvoCdpIgnoreActive: true,
    debugger: {
      isAttached: () => true,
      sendCommand: async (m, p) => { sentCdp.push({ m, p }); },
    },
    executeJavaScriptInIsolatedWorld: async (_w, arr) => { isoCalls.push(String(arr?.[0]?.code || '')); },
    executeJavaScript: async (code) => { mainCalls.push(String(code || '')); },
    mainFrame: {
      isDestroyed: () => false,
      executeJavaScript: async (code) => { mainCalls.push(String(code || '')); },
      framesInSubtree: [],
    },
  };
  await museHud.forceReleaseCdpInputIgnore(fakeWc);
  assert.equal(fakeWc._panvoCdpIgnoreActive, false);
  assert.ok(sentCdp.some(c => c.m === 'Input.setIgnoreInputEvents' && c.p?.ignore === false), 'forceReleaseCdpInputIgnore must send Input.setIgnoreInputEvents({ ignore: false })');

  museHud.syncAiPipWheelGuard({ aiManaged: true, humanTakeover: true, aiPip: false, view: { webContents: fakeWc } });
  assert.ok(isoCalls.some(c => c.includes('const BLOCK = false;')), 'unblock must run in isolated world');
  assert.ok(mainCalls.some(c => c.includes('const BLOCK = false;')), 'unblock must also run in main world');
});







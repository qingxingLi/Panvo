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
  assert.ok(ipcSrc.includes("clearTimeout(t.fitTimer2);\n      if (t.aiLocation === 'drawer') return;"), 'ipc-windows.js win:pre-adapt must clear fitTimer2 and return early for drawer windows');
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


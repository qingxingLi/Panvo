'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Module = require('node:module');

class FakeWebContentsView {
  constructor() {
    this._bounds = { x: 0, y: 0, width: 0, height: 0 };
    this._visible = false;
    this._destroyed = false;
    this._borderRadius = null;
    this._bg = null;
    this._css = [];
    this._loadedUrls = [];
    this._listeners = {};
    this.webContents = {
      isDestroyed: () => this._destroyed,
      destroy: () => { this._destroyed = true; },
      on: (ev, fn) => { (this._listeners[ev] ||= []).push(fn); },
      once: (ev, fn) => { (this._listeners[ev] ||= []).push(fn); },
      emit: (ev, ...args) => { for (const fn of (this._listeners[ev] || [])) fn(...args); },
      loadURL: (u) => { this._loadedUrls.push(u); return Promise.resolve(); },
      insertCSS: (css) => { this._css.push(css); return Promise.resolve(); },
      executeJavaScript: () => Promise.resolve(),
      setBackgroundThrottling: () => {},
      setZoomFactor: () => {},
      focus: () => {},
      isFocused: () => false,
      reload: () => {},
    };
  }
  setBackgroundColor(c) { this._bg = c; }
  setBorderRadius(r) { this._borderRadius = r; }
  setVisible(v) { this._visible = Boolean(v); }
  setBounds(b) { this._bounds = { ...b }; }
  getBounds() { return { ...this._bounds }; }
}

let mockLoadedExtensions = [];
const origLoad = Module._load;
Module._load = function (request, parent, isMain) {
  if (request === 'electron') {
    return {
      app: { getPath: () => os.tmpdir() },
      BrowserWindow: class {},
      ipcMain: { handle: () => {} },
      session: { fromPartition: () => ({ extensions: { getAllExtensions: () => mockLoadedExtensions } }) },
      WebContentsView: FakeWebContentsView,
      screen: { getCursorScreenPoint: () => ({ x: 0, y: 0 }) },
      nativeTheme: { shouldUseDarkColors: false },
    };
  }
  return origLoad.apply(this, arguments);
};

const { initMuseAssistant, normalizeMuseConfig, isMuseAssistantEnabled, DEFAULT_MUSE_PERMS } = require('../src/main/muse-assistant');
const { buildExtPopupFrameHTML, buildSidePanelShellHTML } = require('../src/main/muse-side-panel-ui');
const { initAiAssistantDock, buildAssistantOrbHTML, ORB_W, ORB_H } = require('../src/main/ai-assistant-dock');

test('normalizeMuseConfig migrates legacy single extensionId to assistants array', () => {
  const cfg = normalizeMuseConfig({
    configured: true,
    extensionId: 'sider_ext_123456',
    profileId: 'ai_ext_sider_ext_12',
    useIsolatedContainer: true,
  });
  assert.equal(cfg.configured, true);
  assert.equal(cfg.assistants.length, 1);
  assert.equal(cfg.assistants[0].extensionId, 'sider_ext_123456');
  assert.equal(cfg.assistants[0].profileId, 'ai_ext_sider_ext_12');
  assert.equal(cfg.assistants[0].enabled, true);
  assert.equal(cfg.assistants[0].useIsolatedContainer, true);
  assert.equal(cfg.assistants[0].keepAlive, true);
  assert.equal(cfg.assistants[0].defaultSize, 'compact');
});

test('normalizeMuseConfig preserves per-assistant appearance and behavior settings', () => {
  const cfg = normalizeMuseConfig({
    assistants: [
      {
        extensionId: 'ext_a',
        name: 'Sider',
        profileId: 'ai_ext_ext_a',
        defaultSize: 'standard',
        keepAlive: false,
        minimizeOnBlankClick: false,
        prewarmOnStartup: true,
        avatar: 'data:image/png;base64,AAAA',
      },
      {
        extensionId: 'ext_b',
        name: 'MaxAI',
        profileId: 'ai_ext_ext_b',
      },
    ],
  });
  assert.equal(cfg.assistants[0].defaultSize, 'standard');
  assert.equal(cfg.assistants[0].keepAlive, false);
  assert.equal(cfg.assistants[0].minimizeOnBlankClick, false);
  assert.equal(cfg.assistants[0].prewarmOnStartup, true);
  assert.equal(cfg.assistants[0].avatar, 'data:image/png;base64,AAAA');
  assert.equal(cfg.assistants[1].defaultSize, 'compact');
  assert.equal(cfg.assistants[1].keepAlive, true);
  assert.equal(cfg.assistants[1].minimizeOnBlankClick, true);
});

test('normalizeMuseConfig supports multiple assistants and per-profile permissions', () => {
  const cfg = normalizeMuseConfig({
    assistants: [
      { extensionId: 'ext_a', name: 'Sider', profileId: 'ai_ext_ext_a', enabled: true, useIsolatedContainer: true },
      { extensionId: 'ext_b', name: 'MaxAI', profileId: 'ai_ext_ext_b', enabled: true, useIsolatedContainer: true },
      { extensionId: 'ext_a', name: 'Duplicate', profileId: 'dup', enabled: true },
    ],
    permissionsByProfile: {
      ai_ext_ext_a: { interact: 'allow', intercept: 'deny' },
      ai_ext_ext_b: { interact: 'deny', readPage: 'ask' },
    },
  });
  assert.equal(cfg.configured, true);
  assert.equal(cfg.assistants.length, 2);
  assert.equal(cfg.extensionId, 'ext_a');
  assert.equal(cfg.profileId, 'ai_ext_ext_a');
  assert.equal(cfg.permissionsByProfile.ai_ext_ext_a.interact, 'allow');
  assert.equal(cfg.permissionsByProfile.ai_ext_ext_a.readPage, DEFAULT_MUSE_PERMS.readPage);
  assert.equal(cfg.permissionsByProfile.ai_ext_ext_b.interact, 'deny');
  assert.equal(cfg.permissionsByProfile.ai_ext_ext_b.readPage, 'ask');
});

test('normalizeMuseConfig keeps empty assistants array when explicitly cleared', () => {
  const cfg = normalizeMuseConfig({
    configured: false,
    assistants: [],
    extensionId: '',
    profileId: '',
  });
  assert.equal(cfg.configured, false);
  assert.deepEqual(cfg.assistants, []);
});

test('buildExtPopupFrameHTML uses AI small-window chrome and open/close animation hooks', () => {
  const dataUrl = buildExtPopupFrameHTML({ dark: false, title: '沉浸式翻译', lang: 'zh-CN', radius: 16 });
  assert.ok(dataUrl.startsWith('data:text/html;charset=utf-8,'));
  const html = decodeURIComponent(dataUrl.slice('data:text/html;charset=utf-8,'.length));
  assert.ok(html.includes('id="pf-close"'));
  assert.ok(html.includes('id="pf-open-tab"'));
  assert.ok(html.includes('id="pf-reload"'));
  assert.ok(html.includes('__animatePopupOpen'));
  assert.ok(html.includes('__animatePopupClose'));
  assert.ok(html.includes('.frame.open'));
  assert.ok(html.includes('.frame.closing'));
});

test('buildSidePanelShellHTML omits top-right switcher dropdown', () => {
  const dataUrl = buildSidePanelShellHTML({ dark: false, title: 'Sider', lang: 'zh-CN', radius: 16 });
  const html = decodeURIComponent(dataUrl.slice('data:text/html;charset=utf-8,'.length));
  assert.ok(!html.includes('id="ext-switcher"'));
  assert.ok(!html.includes('<select'));
});

test('buildAssistantOrbHTML renders custom or extension icon avatar and unread badge hook', () => {
  const dataUrl = buildAssistantOrbHTML({
    dark: false,
    avatarSrc: 'data:image/png;base64,BBBB',
    title: 'Sider',
    color: '#6366f1',
    extId: 'ext_sider',
  });
  const html = decodeURIComponent(dataUrl.slice('data:text/html;charset=utf-8,'.length));
  assert.ok(html.includes('data:image/png;base64,BBBB'));
  assert.ok(html.includes('__setOrbUnread'));
  assert.ok(html.includes('__setOrbMeta'));
  assert.ok(html.includes('panvo-asst://orb-drag-start'));
  const script = html.match(/<script>([\s\S]*?)<\/script>/)[1];
  assert.doesNotThrow(() => new Function(script));
});

test('isMuseAssistantEnabled prevents spawning Muse when only non-Muse assistants are enabled', () => {
  const museId = 'muse_ext_id';
  const siderId = 'sider_ext_id';

  // Only Sider enabled (configured is true because assistants is non-empty) -> Muse must NOT be enabled
  assert.equal(
    isMuseAssistantEnabled({
      enabled: true,
      configured: true,
      assistants: [{ extensionId: siderId, name: 'Sider', enabled: true }],
    }, museId),
    false
  );

  // Muse present in assistants but disabled -> false
  assert.equal(
    isMuseAssistantEnabled({
      enabled: true,
      configured: true,
      assistants: [
        { extensionId: siderId, name: 'Sider', enabled: true },
        { extensionId: museId, name: 'Muse', enabled: false },
      ],
    }, museId),
    false
  );

  // Muse present in assistants and enabled -> true
  assert.equal(
    isMuseAssistantEnabled({
      enabled: true,
      configured: true,
      assistants: [
        { extensionId: siderId, name: 'Sider', enabled: true },
        { extensionId: museId, name: 'Muse', enabled: true },
      ],
    }, museId),
    true
  );

  // Global enabled=false overrides even when Muse is in assistants -> false
  assert.equal(
    isMuseAssistantEnabled({
      enabled: false,
      configured: true,
      assistants: [{ extensionId: museId, name: 'Muse', enabled: true }],
    }, museId),
    false
  );

  // Legacy single-Muse config (empty assistants) falls back to configured
  assert.equal(isMuseAssistantEnabled({ enabled: true, configured: true, assistants: [] }, museId), true);
  assert.equal(isMuseAssistantEnabled({ enabled: true, configured: false, assistants: [] }, museId), false);
});

test('initAiAssistantDock spawns uniform-width orbs for all 3 enabled assistants and syncs toggles', () => {
  const children = [];
  const fakeExts = {
    ext_page_assist: { id: 'ext_page_assist', name: 'Page Assist – A Web UI for Local AI Models', sidePanelUrl: 'chrome-extension://ext_page_assist/sidepanel.html', isMuse: false },
    ext_sider: { id: 'ext_sider', name: 'Sider: AI Sidebar', sidePanelUrl: 'chrome-extension://ext_sider/sidepanel.html', isMuse: false },
    ext_maxai: { id: 'ext_maxai', name: 'MaxAI: Ask AI anything', popupUrl: 'chrome-extension://ext_maxai/pages/popup/index.html', isMuse: false },
  };
  const museCfg = {
    enabled: true,
    configured: true,
    assistants: [
      { extensionId: 'ext_page_assist', name: 'Page Assist', enabled: true, prewarmOnStartup: true },
      { extensionId: 'ext_sider', name: 'Sider', enabled: true, prewarmOnStartup: true },
      { extensionId: 'ext_maxai', name: 'MaxAI', enabled: true, prewarmOnStartup: true },
    ],
  };
  const ctx = {
    PARTITION: 'persist:test',
    store: { settings: { language: 'zh-CN' }, profiles: [] },
    win: {
      isDestroyed: () => false,
      getContentBounds: () => ({ x: 0, y: 0, width: 1440, height: 900 }),
      contentView: {
        addChildView: (v) => { if (!children.includes(v)) children.push(v); },
        removeChildView: (v) => { const i = children.indexOf(v); if (i >= 0) children.splice(i, 1); },
      },
    },
    getMuseConfig: () => museCfg,
    isMuseAssistantEnabled: () => false,
    resolveAssistantExtension: (id) => fakeExts[id] || null,
  };

  const dock = initAiAssistantDock(ctx);
  dock.prewarmAll();

  const visibleOrbs = dock.getOverlayViews().filter(v => v._visible);
  assert.equal(visibleOrbs.length, 3, 'All 3 enabled assistants should spawn visible minimized orbs');
  for (const orb of visibleOrbs) {
    assert.equal(orb.getBounds().width, ORB_W, 'All orbs must share uniform width');
    assert.equal(orb.getBounds().height, ORB_H, 'All orbs must share uniform height');
  }
  const ys = visibleOrbs.map(o => o.getBounds().y);
  assert.deepEqual(ys, [378, 378 + ORB_H + 8, 378 + 2 * (ORB_H + 8)]);

  dock.applyAssistantConfig('ext_sider', { extensionId: 'ext_sider', enabled: false });
  assert.equal(dock.getOverlayViews().filter(v => v._visible).length, 2);

  dock.applyAssistantConfig('ext_sider', { extensionId: 'ext_sider', enabled: true });
  assert.equal(dock.getOverlayViews().filter(v => v._visible).length, 3);

  dock.closeAll();
  assert.equal(dock.getOverlayViews().length, 0);
});

test('windows.js does not call bare undefined stopExtDrawerDrag or stopExtAvatarDrag', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'src', 'main', 'windows.js'), 'utf8');
  assert.ok(!/\bstopExtDrawerDrag\s*\(/.test(src), 'windows.js must not call bare stopExtDrawerDrag()');
  assert.ok(!/\bstopExtAvatarDrag\s*\(/.test(src), 'windows.js must not call bare stopExtAvatarDrag()');
  assert.ok(src.includes('ctx.stopExtDrags?.()'), 'windows.js blur handler should call ctx.stopExtDrags?.()');
});

test('initAiAssistantDock plays morph open and close animations for non-Muse assistants', async () => {
  const children = [];
  const morphCalls = [];
  const fakeExt = {
    id: 'ext_sider',
    name: 'Sider: AI Sidebar',
    sidePanelUrl: 'chrome-extension://ext_sider/sidepanel.html',
    isMuse: false,
  };
  const ctx = {
    PARTITION: 'persist:test',
    store: { settings: { language: 'zh-CN' }, profiles: [] },
    win: {
      isDestroyed: () => false,
      getContentBounds: () => ({ x: 0, y: 0, width: 1440, height: 900 }),
      contentView: {
        addChildView: (v) => { if (!children.includes(v)) children.push(v); },
        removeChildView: (v) => { const i = children.indexOf(v); if (i >= 0) children.splice(i, 1); },
      },
    },
    getMuseConfig: () => ({
      enabled: true,
      configured: true,
      assistants: [{ extensionId: 'ext_sider', name: 'Sider: AI Sidebar', enabled: true, keepAlive: true }],
    }),
    isMuseAssistantEnabled: () => false,
    resolveAssistantExtension: () => fakeExt,
  };
  const morphHooks = {
    ensureExtMorphView: () => {},
    cancelExtMorph: () => {},
    isMorphReady: () => false,
    runMuseMorph: (payload) => {
      morphCalls.push(payload);
      payload.onCommit?.();
    },
  };

  const dock = initAiAssistantDock(ctx, morphHooks);
  dock.openAssistant(fakeExt, null, { prewarm: true });
  assert.equal(morphCalls.length, 0, 'Prewarm should not play morph animation');

  dock.openAssistant(fakeExt);
  assert.equal(morphCalls.length, 1, 'Restoring minimized non-Muse assistant should play open morph even if isMorphReady is false');
  assert.equal(morphCalls[0].dir, 'open');
  assert.equal(morphCalls[0].label, 'Sider');
  assert.equal(morphCalls[0].title, 'Sider');

  const [shellView, contentView] = dock.getOverlayViews();
  assert.equal(contentView._borderRadius, 14, 'contentView must clip bottom corners natively with radius 14');
  assert.equal(contentView._bg, '#00000000', 'contentView must keep transparent background for bottom clip-path');
  const sb = shellView.getBounds();
  const cb = contentView.getBounds();
  assert.equal(cb.x, sb.x + 16 + 1, 'contentView must be inset 1px inside shell left border');
  assert.equal(cb.y, sb.y + 12 + 34 + 1, 'contentView must sit 1px below header divider');
  assert.equal(cb.width, sb.width - 32 - 2, 'contentView width must be inset 2px inside shell border');
  contentView.webContents.emit('dom-ready');
  assert.ok(contentView._css.some(c => c.includes('clip-path:inset(0 round 0 0 15px 15px)')), 'contentView must clip only bottom corners');

  dock.minimizeAssistant('ext_sider');
  await new Promise(r => setTimeout(r, 20));
  assert.equal(morphCalls.length, 2, 'Minimizing open non-Muse assistant should play close morph');
  assert.equal(morphCalls[1].dir, 'close');
  assert.equal(morphCalls[1].label, 'Sider');
});

test('initMuseAssistant resolves dynamic sidePanel extension and surfaces openAiAssistantSlot errors', async () => {
  const os = require('node:os');
  const tmpExtDir = fs.mkdtempSync(path.join(os.tmpdir(), 'panvo-nano-ext-'));
  fs.writeFileSync(path.join(tmpExtDir, 'sidepanel.html'), '<!doctype html><div id="root"></div>');
  try {
    mockLoadedExtensions = [{
      id: 'ext_nano_dynamic',
      name: 'Nanobrowser',
      version: '0.3.0',
      path: tmpExtDir,
      manifest: { name: 'Nanobrowser', version: '0.3.0', permissions: ['sidePanel'] },
    }];
    const opened = [];
    let openReturn = { ok: true };
    const ctx = {
      PARTITION: 'persist:test',
      store: {
        settings: {
          museAssistant: {
            enabled: true,
            configured: true,
            assistants: [{ extensionId: 'ext_nano_dynamic', name: 'Nanobrowser', enabled: true }],
          },
        },
      },
      saveStore: () => {},
      sendMain: () => {},
      findMuseExtension: () => null,
      openAiAssistantSlot: (ext, entry) => {
        opened.push({ ext, entry });
        return openReturn;
      },
    };
    initMuseAssistant(ctx);

    const resolved = ctx.resolveAssistantExtension('ext_nano_dynamic');
    assert.ok(resolved, 'must resolve installed dynamic sidePanel extension');
    assert.equal(resolved.sidePanelUrl, 'chrome-extension://ext_nano_dynamic/sidepanel.html');

    const okRes = await ctx.runMuseAction('openDrawer', { extensionId: 'ext_nano_dynamic' });
    assert.equal(okRes.ok, true);
    assert.equal(opened.length, 1);
    assert.equal(opened[0].ext.sidePanelUrl, 'chrome-extension://ext_nano_dynamic/sidepanel.html');

    openReturn = { ok: false, error: '窗口初始化失败' };
    const failRes = await ctx.runMuseAction('openDrawer', { extensionId: 'ext_nano_dynamic' });
    assert.equal(failRes.ok, false);
    assert.equal(failRes.error, '窗口初始化失败');
  } finally {
    mockLoadedExtensions = [];
    fs.rmSync(tmpExtDir, { recursive: true, force: true });
  }
});

test('initAiAssistantDock binds active tabId and reloads prewarmed panel once a web tab exists', () => {
  const children = [];
  const fakeExt = {
    id: 'ext_nano',
    name: 'Nanobrowser',
    sidePanelUrl: 'chrome-extension://ext_nano/sidepanel.html',
    isMuse: false,
  };
  let activeTabId = -1;
  const ctx = {
    PARTITION: 'persist:test',
    store: { settings: { language: 'zh-CN' }, profiles: [] },
    win: {
      isDestroyed: () => false,
      getContentBounds: () => ({ x: 0, y: 0, width: 1440, height: 900 }),
      contentView: {
        addChildView: (v) => { if (!children.includes(v)) children.push(v); },
        removeChildView: (v) => { const i = children.indexOf(v); if (i >= 0) children.splice(i, 1); },
      },
    },
    getMuseConfig: () => ({
      enabled: true,
      configured: true,
      assistants: [{ extensionId: 'ext_nano', name: 'Nanobrowser', enabled: true, keepAlive: true }],
    }),
    isMuseAssistantEnabled: () => false,
    resolveAssistantExtension: () => fakeExt,
  };
  const dock = initAiAssistantDock(ctx, {
    syncActiveTabForExt: () => ({ tabId: activeTabId, wc: null, entry: null }),
  });

  // Prewarm at startup before any webpage tab exists -> loads base URL without tabId
  dock.openAssistant(fakeExt, null, { prewarm: true });
  const contentView = children.find(v => v._loadedUrls.some(u => u.startsWith('chrome-extension://ext_nano/')));
  assert.ok(contentView, 'contentView should be created on prewarm');
  assert.deepEqual(contentView._loadedUrls, ['chrome-extension://ext_nano/sidepanel.html']);

  // Now user opens a webpage (tabId=42) and opens the assistant -> must reload with ?tabId=42
  activeTabId = 42;
  dock.openAssistant(fakeExt);
  assert.deepEqual(contentView._loadedUrls, [
    'chrome-extension://ext_nano/sidepanel.html',
    'chrome-extension://ext_nano/sidepanel.html?tabId=42',
  ]);

  // Minimizing and restoring on the same tab (tabId=42) must NOT reload
  dock.minimizeAssistant('ext_nano');
  dock.openAssistant(fakeExt);
  assert.equal(contentView._loadedUrls.length, 2, 'Restoring on same tabId must not reload');

  // Switching to a different tab (tabId=55) and restoring MUST reload with ?tabId=55
  dock.minimizeAssistant('ext_nano');
  activeTabId = 55;
  dock.openAssistant(fakeExt);
  assert.deepEqual(contentView._loadedUrls, [
    'chrome-extension://ext_nano/sidepanel.html',
    'chrome-extension://ext_nano/sidepanel.html?tabId=42',
    'chrome-extension://ext_nano/sidepanel.html?tabId=55',
  ]);
});

test('settings network tab omits <small> helper notes and extension tabs fallback is wired', () => {
  const settingsSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'renderer', 'settings-view.js'), 'utf8');
  const netStart = settingsSrc.indexOf("if(setTab==='browser'||setTab==='network'){");
  const netEnd = settingsSrc.indexOf("if(setTab==='extensions'){", netStart);
  assert.ok(netStart > 0 && netEnd > netStart, 'network settings section must exist');
  const netBlock = settingsSrc.slice(netStart, netEnd);
  assert.ok(!netBlock.includes('<small'), 'network settings rows must stay single-line without <small> helper notes');

  const ipcExtSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'main', 'ipc-extensions.js'), 'utf8');
  assert.ok(ipcExtSrc.includes('PANVO_FALLBACK_TAB_ID'), 'ipc-extensions must provide cold-start fallback tab');

  const mv3Src = fs.readFileSync(path.join(__dirname, '..', 'src', 'mv3-compat-preload.js'), 'utf8');
  assert.ok(mv3Src.includes('isExtPageTab'), 'mv3-compat-preload must filter out extension pages from native tabs fallback');
  assert.ok(mv3Src.includes('!wantsNonHttp && !isMuseExt()'), 'mv3-compat-preload must prefer host tabs-query for non-Muse extensions');
});

test('Bug 1: resolveExtensionTabContainer routes any installed non-Muse extension to AI isolated container', () => {
  const extId = 'abcdefghijkl1234567890';
  mockLoadedExtensions = [{
    id: extId,
    name: 'Nanobrowser',
    version: '0.3.0',
    path: os.tmpdir(),
    manifest: { name: 'Nanobrowser', version: '0.3.0', permissions: ['sidePanel'] },
  }];
  try {
    const profiles = [];
    const ctx = {
      PARTITION: 'persist:test',
      store: { settings: { museAssistant: { enabled: true, configured: true, assistants: [] } }, profiles },
      saveStore: () => {},
      sendMain: () => {},
      findMuseExtension: () => null,
      getActiveAiSlotExtId: () => extId,
    };
    initMuseAssistant(ctx);

    // 1. Blank page opened by non-Muse extension via details.extension.id -> isolated AI container
    const blankRes = ctx.resolveExtensionTabContainer({ url: 'about:blank', extension: { id: extId } });
    assert.equal(blankRes.fromExtension, true);
    assert.equal(blankRes.isAiTab, true);
    assert.equal(blankRes.extensionId, extId);
    assert.equal(blankRes.ownerClientId, 'ext_' + extId.slice(0, 12));
    assert.ok(blankRes.profId && blankRes.profId.startsWith('ai_'), 'must allocate isolated ai_ profile');
    assert.ok(blankRes.aiPart && blankRes.aiPart.startsWith('persist:'), 'must resolve isolated partition');

    // 2. Normal webpage opened via openerTab chrome-extension:// URL -> isolated AI container
    const openerRes = ctx.resolveExtensionTabContainer({
      url: 'https://example.com',
      openerTab: { getURL: () => `chrome-extension://${extId}/sidepanel.html` },
    });
    assert.equal(openerRes.isAiTab, true);
    assert.equal(openerRes.profId, blankRes.profId);

    // 3. Fallback via active AI dock slot when details omit extension/opener
    const activeSlotRes = ctx.resolveExtensionTabContainer({ url: 'https://example.org' });
    assert.equal(activeSlotRes.isAiTab, true);
    assert.equal(activeSlotRes.extensionId, extId);

    // 4. Extension own page & login-exempt domains stay out of AI isolated container
    const ownPage = ctx.resolveExtensionTabContainer({ url: `chrome-extension://${extId}/options.html`, extension: { id: extId } });
    assert.equal(ownPage.fromExtension, true);
    assert.equal(ownPage.isAiTab, false);
    assert.equal(ownPage.profId, undefined);

    const loginPage = ctx.resolveExtensionTabContainer({ url: 'https://' + ['muse', 'ai'].join('.') + '/login', extension: { id: extId } });
    assert.equal(loginPage.fromExtension, true);
    assert.equal(loginPage.isAiTab, false);
    assert.equal(loginPage.profId, undefined);

    // 5. Uninstalled extension is rejected
    const unknownExt = ctx.resolveExtensionTabContainer({ url: 'about:blank', extension: { id: 'uninstalled_ext_999' } });
    assert.equal(unknownExt.fromExtension, false);
    assert.equal(unknownExt.isAiTab, false);

    // 6. Source contract: main.js delegates openExtensionTab container selection to resolveExtensionTabContainer
    const mainSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'main.js'), 'utf8');
    assert.ok(mainSrc.includes('ctx.resolveExtensionTabContainer'), 'main.js openExtensionTab must call ctx.resolveExtensionTabContainer');
    assert.ok(mainSrc.includes('nt.aiOwnerClientId'), 'main.js openExtensionTab must stamp aiOwnerClientId');
  } finally {
    mockLoadedExtensions = [];
  }
});

test('Bug 2: closing two simultaneously open AI side panels minimizes both into staggered orbs', () => {
  const children = [];
  const extA = { id: 'ext_nano_a', name: 'Nanobrowser', sidePanelUrl: 'chrome-extension://ext_nano_a/sidepanel.html', isMuse: false };
  const extB = { id: 'ext_sider_b', name: 'Sider', sidePanelUrl: 'chrome-extension://ext_sider_b/sidepanel.html', isMuse: false };
  const ctx = {
    PARTITION: 'persist:test',
    store: { settings: { language: 'zh-CN' }, profiles: [] },
    win: {
      isDestroyed: () => false,
      getContentBounds: () => ({ x: 0, y: 0, width: 1440, height: 900 }),
      contentView: {
        addChildView: (v) => { if (!children.includes(v)) children.push(v); },
        removeChildView: (v) => { const i = children.indexOf(v); if (i >= 0) children.splice(i, 1); },
      },
    },
    getMuseConfig: () => ({
      enabled: true,
      configured: true,
      assistants: [
        { extensionId: 'ext_nano_a', name: 'Nanobrowser', enabled: true, keepAlive: true },
        { extensionId: 'ext_sider_b', name: 'Sider', enabled: true, keepAlive: true },
      ],
    }),
    isMuseAssistantEnabled: () => false,
    resolveAssistantExtension: (id) => (id === 'ext_nano_a' ? extA : id === 'ext_sider_b' ? extB : null),
  };

  const dock = initAiAssistantDock(ctx);
  dock.openAssistant(extA);
  assert.equal(dock.getActiveSlotExtId(), 'ext_nano_a');
  dock.openAssistant(extB);
  assert.equal(dock.getActiveSlotExtId(), 'ext_sider_b');

  // Trigger panvo-ext://close on both content views (simulating extension self-close)
  const viewsA = children.filter(v => v._loadedUrls.some(u => u.includes('ext_nano_a')));
  const viewsB = children.filter(v => v._loadedUrls.some(u => u.includes('ext_sider_b')));
  assert.equal(viewsA.length, 1);
  assert.equal(viewsB.length, 1);

  viewsA[0].webContents.emit('will-navigate', { preventDefault: () => {} }, 'panvo-ext://close');
  viewsB[0].webContents.emit('will-navigate', { preventDefault: () => {} }, 'panvo-ext://close');

  // Both slots must remain alive and minimize into 2 distinct staggered visible orbs
  const visibleOrbs = dock.getOverlayViews().filter(v => v._visible);
  assert.equal(visibleOrbs.length, 2, 'Both AI side panels must minimize independently into visible orbs');
  const ys = visibleOrbs.map(o => o.getBounds().y);
  assert.notEqual(ys[0], ys[1], 'Minimized orbs must be staggered vertically');
  assert.equal(viewsA[0]._destroyed, false, 'extA contentView must stay alive');
  assert.equal(viewsB[0]._destroyed, false, 'extB contentView must stay alive');

  // Source contract: ext-side-panel.js routes non-Muse side panels to openAiAssistantSlot
  const panelSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'main', 'ext-side-panel.js'), 'utf8');
  assert.ok(panelSrc.includes('ctx.openAiAssistantSlot(liveExt, asstEntry'), 'ext-side-panel.js must route non-Muse side panels to multi-instance dock');
});

test('R-ID-01 & AI role isolation: no fake tabId, manifest role guess, and container-scoped APIs', async () => {
  const { guessExtRoleFromManifest, initExtPolicy } = require('../src/main/ext-policy');

  // 1. Manifest role heuristic: AI agent (debugger or sidePanel+scripting+tabs) vs standard (translator/adblock)
  assert.equal(guessExtRoleFromManifest({ permissions: ['debugger', 'sidePanel', 'tabs'] }), 'ai_isolated');
  assert.equal(guessExtRoleFromManifest({ permissions: ['sidePanel', 'scripting', 'tabs'] }), 'ai_isolated');
  assert.equal(guessExtRoleFromManifest({ permissions: ['storage', 'activeTab'] }), 'standard');
  assert.equal(guessExtRoleFromManifest({ permissions: ['declarativeNetRequest', 'tabs'] }), 'standard');

  // 2. Policy override & resolution
  const ctx = {
    store: { extPolicies: {}, settings: { museAssistant: { assistants: [] } } },
    saveStore: () => {},
    findInstalledExtensionById: (id) => (
      id === 'ext_ai_agent'
        ? { id, manifest: { permissions: ['debugger', 'sidePanel'] } }
        : { id, manifest: { permissions: ['storage', 'activeTab'] } }
    ),
  };
  initExtPolicy(ctx);
  assert.equal(ctx.isIsolatedAiExtension('ext_ai_agent'), true);
  assert.equal(ctx.isIsolatedAiExtension('ext_translator'), false);
  ctx.updateExtPolicy('ext_ai_agent', { role: 'standard' });
  assert.equal(ctx.isIsolatedAiExtension('ext_ai_agent'), false);
  ctx.updateExtPolicy('ext_translator', { role: 'ai_isolated' });
  assert.equal(ctx.isIsolatedAiExtension('ext_translator'), true);

  // 3. R-ID-01 source contract: no fabricated Date.now() or -1 tabId in ipc-extensions.js / main.js
  const ipcExtSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'main', 'ipc-extensions.js'), 'utf8');
  const mainSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'main.js'), 'utf8');
  assert.ok(!/tab\s*:\s*\{\s*id\s*:\s*(?:Date\.now\s*\(|Math\.random\s*\(|-1\b)/.test(ipcExtSrc), 'ipc-extensions.js must never return fabricated tabId');
  assert.ok(!/id\s*:\s*wc\?\.id\s*\?\?\s*-1/.test(mainSrc), 'main.js openExtensionUrlTab must never fall back to fake id -1');
  assert.ok(ipcExtSrc.includes('FORBIDDEN: AI 隔离扩展仅允许访问自身隔离容器内的标签页'), 'handleScriptingExec must block isolated AI extensions from personal tabs');

  // 4. Single-shot explicit page feed (read-only snapshot, no persistent downgrade)
  const fedEvents = [];
  const feedCtx = {
    PARTITION: 'persist:test',
    focusedId: 'win_personal_1',
    wins: new Map([['win_personal_1', {
      id: 'win_personal_1',
      url: 'https://example.com/article',
      title: 'Example Article',
      view: {
        webContents: {
          isDestroyed: () => false,
          getURL: () => 'https://example.com/article',
          getTitle: () => 'Example Article',
          executeJavaScript: async () => 'Hello article body',
        },
      },
    }]]),
    store: { settings: { museAssistant: { enabled: true, configured: true, assistants: [] } }, profiles: [] },
    saveStore: () => {},
    sendMain: (ch, payload) => fedEvents.push({ ch, payload }),
    findMuseExtension: () => null,
  };
  initMuseAssistant(feedCtx);
  const feedRes = await feedCtx.runMuseAction('feedCurrentPage', { extensionId: 'ext_ai_agent' });
  assert.equal(feedRes.ok, true);
  assert.equal(feedRes.snapshot.singleShot, true);
  assert.equal(feedRes.snapshot.url, 'https://example.com/article');
  assert.equal(feedRes.snapshot.text, 'Hello article body');
  assert.equal(fedEvents.length, 1);
  assert.equal(fedEvents[0].ch, 'ai-assistant-page-fed');
});

test('Bug 2 root fix: per-slot runMuseMorph executes concurrent close onCommit for 3 slots without swallowing', async () => {
  const { initMuseOrb } = require('../src/main/muse-orb');
  const children = [];
  const ctx = {
    PARTITION: 'persist:test',
    store: { settings: { language: 'zh-CN' } },
    win: {
      isDestroyed: () => false,
      getContentBounds: () => ({ x: 0, y: 0, width: 1440, height: 900 }),
      contentView: {
        addChildView: (v) => { if (!children.includes(v)) children.push(v); },
        removeChildView: (v) => { const i = children.indexOf(v); if (i >= 0) children.splice(i, 1); },
      },
    },
    getMuseConfig: () => ({ enabled: true, configured: true, assistants: [] }),
  };
  const state = { hooks: {}, extMorphView: null, extMorphReady: false, extMorphToken: 0, extMorphTimer: null, extLastSnapshotUrl: '' };
  const orb = initMuseOrb(ctx, state);

  const committed = [];
  const from = { x: 1000, y: 80, width: 340, height: 480 };
  const to = { x: 1320, y: 380, width: 108, height: 44 };

  // Fire 3 concurrent close morphs across Muse + 2 third-party AI slots
  orb.runMuseMorph({ slotKey: 'muse', dir: 'close', from, to, label: 'Muse', onCommit: () => committed.push('muse') });
  orb.runMuseMorph({ slotKey: 'ext_nano', dir: 'close', from, to, label: 'Nano', onCommit: () => committed.push('ext_nano') });
  orb.runMuseMorph({ slotKey: 'ext_sider', dir: 'close', from, to, label: 'Sider', onCommit: () => committed.push('ext_sider') });

  // Emit did-finish-load on all 3 independent morph views
  assert.equal(children.length, 3, 'Each concurrent slot must have its own isolated morph view');
  for (const v of children) v.webContents.emit('did-finish-load');
  await new Promise(r => setTimeout(r, 30));

  assert.deepEqual(committed.sort(), ['ext_nano', 'ext_sider', 'muse'], 'All 3 concurrent close morphs must invoke onCommit without cancelling each other');

  // Cleanup non-Muse morph views
  orb.destroyExtMorphView('ext_nano');
  orb.destroyExtMorphView('ext_sider');
  assert.equal(children.length, 1, 'Destroying non-Muse slot morph views must remove them cleanly');
});


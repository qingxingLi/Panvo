'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { CMD_HOST, getLocalCmdBootTag, handleLocalCmd } = require('../src/main/local-cmd');
const { buildAxTreeFromCdp, diffSnapshots } = require('../src/main/mcp-ax');

const BASE = 'https' + '://' + CMD_HOST;
const PAGE_HOST = 'https' + '://demo.panvo.test';

function makeMockCtx(tabOverrides = {}, opts = {}) {
  const sent = [];
  let clickCount = 0;
  const defaultUrl = opts.url || `${PAGE_HOST}/user/self?modal_id=7719808888362585371`;
  const defaultTitle = opts.title || '示例视频页';
  const wc = {
    isDestroyed: () => false,
    getURL: () => defaultUrl,
    getTitle: () => defaultTitle,
    debugger: {
      isAttached: () => true,
      attach: () => {},
      sendCommand: async (method, params) => {
        sent.push({ method, params });
        if (method === 'Input.dispatchMouseEvent' && params.type === 'mouseReleased') {
          clickCount++;
        }
        return {};
      },
    },
    capturePage: async () => ({
      getSize: () => ({ width: 800, height: 600 }),
      toJPEG: () => Buffer.from('fakejpeg'),
      toPNG: () => Buffer.from('fakepng'),
    }),
    executeJavaScript: async (code) => {
      if (typeof opts.onEval === 'function') {
        return opts.onEval(code, clickCount);
      }
      if (code.includes('findClickableAncestor')) {
        return opts.clickTarget ?? {
          x: 553,
          y: 327,
          tag: 'BUTTON',
          matchedTag: 'SPAN',
          clickable: true,
          isContainerWarning: false,
          matchedText: '点赞',
          ariaPressed: clickCount > 0 ? 'true' : 'false',
        };
      }
      if (code.includes('domNodeCount')) {
        return opts.fingerprint ? opts.fingerprint(clickCount) : {
          url: defaultUrl,
          title: defaultTitle,
          bodyTextLen: 100,
          domNodeCount: 54,
          dialogCount: 0,
          target: {
            tag: 'BUTTON',
            ariaPressed: 'false',
            ariaSelected: null,
            ariaChecked: null,
            ariaExpanded: null,
            dataState: null,
            className: 'like-btn',
            text: '点赞',
          },
        };
      }
      return true;
    },
  };

  const tab = {
    id: 2,
    title: defaultTitle,
    url: defaultUrl,
    profileId: 'muse',
    aiManaged: true,
    aiOwnerClientId: 'muse',
    aiPip: false,
    aiLocation: 'desktop',
    humanTakeover: false,
    privacyLocked: false,
    view: { webContents: wc },
    ...tabOverrides,
  };

  const wins = new Map([[2, tab]]);
  return {
    wins,
    focusedId: 2,
    store: { profiles: [{ id: 'muse', name: 'Muse 助理' }] },
    getMuseProfileId: () => 'muse',
    checkMuseCdpPermission: async () => ({ allowed: true }),
    mcpManager: {
      hasPendingTakeover: (id) => Boolean(opts.pendingTakeover && id === 2),
      TOOL_DEFINITIONS: [],
    },
    _sent: sent,
  };
}

test('privacyLocked / humanTakeover uniformly blocks page routes with PRIVACY_LOCKED', async () => {
  const routes = [
    `${BASE}/page/click?index=2&text=点赞`,
    `${BASE}/page/type?index=2&text=hi`,
    `${BASE}/page/scroll?index=2&dir=down`,
    `${BASE}/page/key?index=2&key=Enter`,
    `${BASE}/page/eval?index=2&code=1+1`,
    `${BASE}/page/screenshot?index=2`,
  ];

  for (const flag of [{ privacyLocked: true }, { humanTakeover: true }]) {
    const ctx = makeMockCtx(flag);
    for (const url of routes) {
      const res = await handleLocalCmd(ctx, url);
      assert.equal(res.ok, false, `Expected failure for ${url} with ${JSON.stringify(flag)}`);
      assert.equal(res.data.error, 'PRIVACY_LOCKED', `Expected PRIVACY_LOCKED for ${url}`);
    }
  }
});

test('/tab/list includes location and privacyLocked fields', async () => {
  const ctx = makeMockCtx({ privacyLocked: true, aiLocation: 'drawer' });
  const res = await handleLocalCmd(ctx, `${BASE}/tab/list`);
  assert.equal(res.ok, true);
  assert.equal(res.data.tabs.length, 1);
  assert.equal(res.data.tabs[0].location, 'drawer');
  assert.equal(res.data.tabs[0].privacyLocked, true);
});

test('/page/click enforces expectUrl and expectTitle (TARGET_MOVED)', async () => {
  const ctx = makeMockCtx({}, { url: `${PAGE_HOST}/user/self`, title: '个人主页' });
  const r1 = await handleLocalCmd(ctx, `${BASE}/page/click?index=2&text=点赞&expectUrl=modal_id=7719808888362585371&verifyMs=0`);
  assert.equal(r1.ok, false);
  assert.equal(r1.data.error, 'TARGET_MOVED');
  assert.equal(r1.data.actualUrl, `${PAGE_HOST}/user/self`);

  const r2 = await handleLocalCmd(ctx, `${BASE}/page/click?index=2&text=点赞&expectTitle=精选&verifyMs=0`);
  assert.equal(r2.ok, false);
  assert.equal(r2.data.error, 'TARGET_MOVED');
});

test('/page/click returns changed:false with warning when page state does not change or hits container DIV', async () => {
  const ctx = makeMockCtx({}, {
    clickTarget: {
      x: 553,
      y: 327,
      tag: 'DIV',
      matchedTag: 'DIV',
      clickable: false,
      isContainerWarning: true,
      matchedText: '点赞 评论',
    },
  });
  const res = await handleLocalCmd(ctx, `${BASE}/page/click?index=2&text=点赞&verifyMs=0`);
  assert.equal(res.ok, true);
  assert.equal(res.data.changed, false);
  assert.ok(res.data.warning, 'Expected warning when unchanged');
  assert.match(res.data.warning, /容器 DIV/);
  assert.match(res.data.warning, /无变化/);
});

test('/page/click returns changed:true when like toggle or comment panel mutates DOM', async () => {
  const ctx = makeMockCtx({}, {
    fingerprint: (clicks) => ({
      url: `${PAGE_HOST}/video/7719808888362585371`,
      title: '示例视频页',
      bodyTextLen: clicks > 0 ? 120 : 100,
      domNodeCount: clicks > 0 ? 60 : 54,
      dialogCount: clicks > 0 ? 1 : 0,
      target: {
        tag: 'BUTTON',
        ariaPressed: clicks > 0 ? 'true' : 'false',
        ariaSelected: null,
        ariaChecked: null,
        ariaExpanded: null,
        dataState: null,
        className: 'like-btn',
        text: '点赞',
      },
    }),
  });
  const res = await handleLocalCmd(ctx, `${BASE}/page/click?index=2&text=评论&verifyMs=0`);
  assert.equal(res.ok, true);
  assert.equal(res.data.changed, true);
  assert.ok(res.data.changes.includes('target.ariaPressed'));
  assert.ok(res.data.changes.includes('dialogCount'));
  assert.ok(res.data.changes.includes('domNodeCount'));
});

test('buildAxTreeFromCdp and diffSnapshots expose pressed state transitions for like buttons', () => {
  const makeNodes = (pressed) => [
    {
      nodeId: '1',
      role: { value: 'RootWebArea' },
      name: { value: 'Demo' },
      childIds: ['2'],
    },
    {
      nodeId: '2',
      role: { value: 'button' },
      name: { value: '点赞' },
      backendDOMNodeId: 42,
      properties: [
        { name: 'pressed', value: { value: pressed } },
      ],
      childIds: [],
    },
  ];
  const before = buildAxTreeFromCdp(makeNodes(false));
  const after = buildAxTreeFromCdp(makeNodes(true));
  assert.match(before.treeText, /pressed=false/);
  assert.match(after.treeText, /pressed=true/);
  const diff = diffSnapshots(
    { url: PAGE_HOST, title: 'Demo', elements: before.elements },
    { url: PAGE_HOST, title: 'Demo', elements: after.elements },
  );
  assert.equal(diff.changed.length, 1);
  assert.equal(diff.changed[0].before.pressed, false);
  assert.equal(diff.changed[0].after.pressed, true);
});

test('loading Gateway docs home (/) includes boot tag and does not pollute _lastLocalCmdAt, while real commands update it', async () => {
  const ctx = makeMockCtx();
  assert.equal(ctx._lastLocalCmdAt, undefined);
  const bootTag = getLocalCmdBootTag();
  assert.match(bootTag, /^[0-9a-f]{6}$/);
  const docsRes = await handleLocalCmd(ctx, `${BASE}/`);
  assert.equal(docsRes.ok, true);
  assert.ok(docsRes.title.includes(`[${bootTag}]`), 'docs page title must include current per-boot tag');
  assert.equal(ctx._lastLocalCmdAt, undefined, 'passive docs home load on cold start must not set _lastLocalCmdAt');

  const pingRes = await handleLocalCmd(ctx, `${BASE}/ping`);
  assert.equal(pingRes.ok, true);
  assert.ok(pingRes.title.includes(`[${bootTag}]`), 'JSON page title must include current per-boot tag');
  assert.ok(ctx._lastLocalCmdAt > 0, 'active command route must update _lastLocalCmdAt');
});

test('/batch executes multiple gateway steps sequentially, updates _lastLocalCmdAt, rejects nested /batch, and honors stopOnError', async () => {
  const ctx = makeMockCtx();
  ctx.store = { settings: { bingIdx: 0 } };
  ctx.saveStoreSoon = () => {};
  const steps = [
    '/ping',
    { path: '/settings/wallpaper', params: { mode: 'next' } },
    '/tab/list',
  ];
  const res = await handleLocalCmd(ctx, `${BASE}/batch?steps=${encodeURIComponent(JSON.stringify(steps))}`);
  assert.equal(res.ok, true);
  assert.ok(ctx._lastLocalCmdAt > 0);
  const payload = res.data;
  assert.equal(payload.ok, true);
  assert.equal(payload.total, 3);
  assert.equal(payload.succeeded, 3);
  assert.equal(payload.failed, 0);
  assert.equal(ctx.store.settings.bingIdx, 1);

  const nestedSteps = ['/batch?steps=["/ping"]', '/ping'];
  const nestedRes = await handleLocalCmd(ctx, `${BASE}/batch?stopOnError=1&steps=${encodeURIComponent(JSON.stringify(nestedSteps))}`);
  assert.equal(nestedRes.ok, false);
  const nestedPayload = nestedRes.data;
  assert.equal(nestedPayload.executed, 1);
  assert.equal(nestedPayload.failed, 1);
  assert.equal(nestedPayload.results[0].data.error, 'NESTED_BATCH_NOT_ALLOWED');
});

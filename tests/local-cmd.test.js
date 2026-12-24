'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { CMD_HOST, getLocalCmdBootTag, handleLocalCmd, capturePageSnapshot, isAllowedLocalCmdInitiator, isAllowedGatewayNavOrigin, validateLocalCmdOrigin } = require('../src/main/local-cmd');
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

test('gateway cross-container policy: read-only on other AI containers, forced user confirmation on write, personal windows blocked', async () => {
  const ctx = makeMockCtx();
  const permCalls = [];
  let allowCrossWrite = false;
  ctx.checkMuseCdpPermission = async (opts) => {
    permCalls.push(opts);
    if (opts.forceAsk) {
      return allowCrossWrite
        ? { allowed: true }
        : { allowed: false, reason: 'USER_DENIED_CROSS_CONTAINER' };
    }
    return { allowed: true };
  };

  // Add a Gemini AI window (different aiOwnerClientId & profileId) and a personal window
  ctx.wins.set(202, {
    id: 202,
    title: 'Gemini Reddit',
    url: 'https://www.reddit.com/submit',
    profileId: 'ai_gemini',
    aiManaged: true,
    aiOwnerClientId: 'gemini',
    aiOwnerClientName: 'Gemini',
    aiPip: false,
    aiLocation: 'desktop',
    humanTakeover: false,
    privacyLocked: false,
    incognito: false,
    _closed: false,
    view: {
      webContents: {
        isDestroyed: () => false,
        getTitle: () => 'Gemini Reddit',
        getURL: () => 'https://www.reddit.com/submit',
        debugger: { isAttached: () => true, attach: () => {}, sendCommand: async () => ({}) },
        executeJavaScript: async () => ({ title: 'Gemini Reddit', url: 'https://www.reddit.com/submit', text: 'hello', textLength: 5 }),
      },
    },
  });
  ctx.wins.set(303, {
    id: 303,
    title: 'Personal Bank',
    url: 'https://bank.example.com',
    profileId: '',
    aiManaged: false,
    incognito: false,
    _closed: false,
    view: {
      webContents: {
        isDestroyed: () => false,
        getTitle: () => 'Personal Bank',
        getURL: () => 'https://bank.example.com',
        executeJavaScript: async () => ({ ok: true }),
      },
    },
  });

  // 1. /tab/list includes Muse (read_write) and Gemini (read_only, crossContainer:true), excludes Personal (#303)
  const listRes = await handleLocalCmd(ctx, `${BASE}/tab/list`);
  assert.equal(listRes.ok, true);
  assert.deepEqual(listRes.data.tabs.map(t => t.id), [2, 202]);
  assert.equal(listRes.data.tabs[0].access, 'read_write');
  assert.equal(listRes.data.tabs[0].crossContainer, false);
  assert.equal(listRes.data.tabs[1].access, 'read_only');
  assert.equal(listRes.data.tabs[1].crossContainer, true);
  assert.equal(listRes.data.tabs[1].owner, 'Gemini');

  // 2. Read-only access to Gemini's window succeeds without forceAsk
  const snapGemini = await handleLocalCmd(ctx, `${BASE}/page/snapshot?id=202`);
  assert.equal(snapGemini.ok, true);
  assert.equal(permCalls[permCalls.length - 1].forceAsk, false);

  // 3. Write/control access to Gemini's window forces confirmation and fails with CROSS_CONTAINER_DENIED when rejected
  const scrollDenied = await handleLocalCmd(ctx, `${BASE}/page/scroll?id=202&dir=down`);
  assert.equal(scrollDenied.ok, false);
  assert.equal(scrollDenied.data.error, 'CROSS_CONTAINER_DENIED');
  assert.equal(scrollDenied.data.owner, 'Gemini');
  assert.equal(permCalls[permCalls.length - 1].forceAsk, true);
  assert.equal(permCalls[permCalls.length - 1].crossContainerOwner, 'Gemini');

  const closeDenied = await handleLocalCmd(ctx, `${BASE}/tab/close?id=202`);
  assert.equal(closeDenied.ok, false);
  assert.equal(closeDenied.data.error, 'CROSS_CONTAINER_DENIED');
  assert.equal(permCalls[permCalls.length - 1].forceAsk, true);

  // 4. Once user approves the forced popup, write succeeds
  allowCrossWrite = true;
  const scrollAllowed = await handleLocalCmd(ctx, `${BASE}/page/scroll?id=202&dir=down`);
  assert.equal(scrollAllowed.ok, true);
  assert.equal(permCalls[permCalls.length - 1].forceAsk, true);

  // 5. Personal window remains strictly blocked for both read and write
  const snapPersonal = await handleLocalCmd(ctx, `${BASE}/page/snapshot?id=303`);
  assert.equal(snapPersonal.ok, false);
  assert.equal(snapPersonal.data.error, 'FORBIDDEN_PERSONAL_WINDOW');

  const closePersonal = await handleLocalCmd(ctx, `${BASE}/tab/close?id=303`);
  assert.equal(closePersonal.ok, false);
  assert.equal(closePersonal.data.error, 'FORBIDDEN_PERSONAL_WINDOW');

  // 6. ext-mcp-bridge enforces read-only vs forceAsk cross-container approval
  const fs = require('fs');
  const path = require('path');
  const bridgeSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'main', 'ext-mcp-bridge.js'), 'utf8');
  assert.ok(bridgeSrc.includes('READ_ONLY_BRIDGE_CDP'));
  assert.ok(bridgeSrc.includes('forceAsk: needCrossContainerApproval'));
});

test('capturePageSnapshot returns partial result promptly when page JS/CDP stalls (no ERR_CONNECTION_TIMED_OUT hang)', async () => {
  // Keep Node 20 event loop alive while awaiting unref'd timeout timers in withCmdTimeout/captureAxSnapshot
  const keepAlive = setInterval(() => {}, 25);
  try {
    const never = () => new Promise(() => {});
    const stalledWc = {
      isDestroyed: () => false,
      getTitle: () => '抖音测试页',
      getURL: () => 'https://www.douyin.com/user/self',
      debugger: {
        isAttached: () => true,
        attach: () => {},
        sendCommand: never,
      },
      executeJavaScript: never,
      executeJavaScriptInIsolatedWorld: never,
    };
    const t0 = Date.now();
    const snap = await capturePageSnapshot(stalledWc, 48, 12000, { axTimeoutMs: 220, domTimeoutMs: 220 });
    const elapsed = Date.now() - t0;
    assert.equal(snap.ok, true);
    assert.equal(snap.id, 48);
    assert.equal(snap.partial, true);
    assert.equal(snap.title, '抖音测试页');
    assert.equal(snap.url, 'https://www.douyin.com/user/self');
    assert.ok(elapsed < 1200, `Expected prompt fallback (<1200ms), got ${elapsed}ms`);

    const fs = require('fs');
    const path = require('path');
    const mainSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'main.js'), 'utf8');
    assert.ok(mainSrc.includes('if (isGatewayTabUrl(u))'), 'createTab must route Gateway URLs to hidden cmdChannelView');
    assert.ok(mainSrc.includes('if (isGatewayTabUrl(tabUrl)) return false;'), 'revealExtTab must never pop Gateway tabs to foreground');
  } finally {
    clearInterval(keepAlive);
  }
});

test('gateway initiator auth accepts any installed MV3 extension (not only Muse) while blocking uninstalled extensions, web origins, and anti-bot login CDP', async () => {
  const genericExtId = 'abcdefghijklmnopabcdefghijklmnop';
  const unknownExtId = 'zzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzz';
  const aiTab = { id: 10, profileId: 'muse', aiManaged: true, aiOwnerClientId: 'muse', incognito: false, _closed: false };
  const personalTab = { id: 11, profileId: '', aiManaged: false, incognito: false, _closed: false };
  const winsByWcId = new Map([[101, aiTab], [102, personalTab]]);

  const ctx = {
    findMuseExtension: () => null, // Muse not installed
    getAllExtensions: () => [{ id: genericExtId, name: 'Generic MV3 Agent' }],
    getMuseProfileId: () => 'muse',
    winsByWcId,
  };

  // Installed generic MV3 extension initiator is allowed (Service Worker or Frame)
  assert.equal(isAllowedLocalCmdInitiator(ctx, {
    initiator: `chrome-extension://${genericExtId}`,
    resourceType: 'xhr',
    webContentsId: 0,
  }), true);

  // AI tab mainFrame navigation initiated by installed generic MV3 extension is allowed
  assert.equal(isAllowedLocalCmdInitiator(ctx, {
    initiator: `chrome-extension://${genericExtId}`,
    resourceType: 'mainFrame',
    webContentsId: 101,
  }), true);

  // Uninstalled chrome-extension:// ID is rejected
  assert.equal(isAllowedLocalCmdInitiator(ctx, {
    initiator: `chrome-extension://${unknownExtId}`,
    resourceType: 'xhr',
    webContentsId: 0,
  }), false);

  // Regular web page & personal tab are rejected
  assert.equal(isAllowedLocalCmdInitiator(ctx, {
    initiator: 'https://evil.example.com',
    resourceType: 'mainFrame',
    webContentsId: 102,
  }), false);
  assert.equal(isAllowedLocalCmdInitiator(ctx, {
    initiator: 'https://evil.example.com',
    resourceType: 'mainFrame',
    webContentsId: 101,
  }), false);

  // Anti-bot login page CDP remains blocked in Gateway /page/click
  const loginCtx = makeMockCtx({}, { url: 'https://accounts.google.com/v3/signin/identifier', title: 'Sign in - Google Accounts' });
  const clickRes = await handleLocalCmd(loginCtx, `${BASE}/page/click?index=2&text=Next&verifyMs=0`);
  assert.equal(clickRes.ok, false);
  assert.match(String(clickRes.data?.message || clickRes.data?.error || ''), /ANTI_BOT_CDP_BLOCKED/);
});

test('gateway loopback Origin & Initiator verification fails closed (403) when 0 extensions are installed while keeping cmdChannelView, extPopupView, and installed MV3 extensions allowed', () => {
  const anyExtId = 'abcdefghijklmnopabcdefghijklmnop';
  const cmdWc = { id: 9001, isDestroyed: () => false };
  const popupWc = { id: 9002, isDestroyed: () => false };
  const aiTab = { id: 10, profileId: 'muse', aiManaged: true, aiOwnerClientId: 'muse', incognito: false, _closed: false };
  const ctxZeroExt = {
    findMuseExtension: () => null,
    getAllExtensions: () => [],
    getMuseProfileId: () => 'muse',
    cmdChannelView: { webContents: cmdWc },
    extPopupView: { webContents: popupWc },
    winsByWcId: new Map([[101, aiTab]]),
  };

  // 0 extensions installed: ANY chrome-extension:// or external web Origin MUST fail closed with 403
  const extOriginRes = validateLocalCmdOrigin(ctxZeroExt, `chrome-extension://${anyExtId}`);
  assert.equal(extOriginRes.allowed, false);
  assert.equal(extOriginRes.status, 403);

  const webOriginRes = validateLocalCmdOrigin(ctxZeroExt, 'https://evil.example.com');
  assert.equal(webOriginRes.allowed, false);
  assert.equal(webOriginRes.status, 403);

  const nullOriginRes = validateLocalCmdOrigin(ctxZeroExt, 'null');
  assert.equal(nullOriginRes.allowed, false);
  assert.equal(nullOriginRes.status, 403);

  // Empty Origin (e.g. direct cmdChannelView mainFrame GET navigation) remains allowed
  assert.equal(validateLocalCmdOrigin(ctxZeroExt, '').allowed, true);

  // Initiator & nav-origin checks also fail closed when 0 extensions are installed
  assert.equal(isAllowedGatewayNavOrigin(ctxZeroExt, `chrome-extension://${anyExtId}`), false);
  assert.equal(isAllowedGatewayNavOrigin(ctxZeroExt, 'https://evil.example.com'), false);
  assert.equal(isAllowedLocalCmdInitiator(ctxZeroExt, {
    initiator: `chrome-extension://${anyExtId}`,
    resourceType: 'xhr',
    webContentsId: 0,
  }), false);
  assert.equal(isAllowedLocalCmdInitiator(ctxZeroExt, {
    initiator: `chrome-extension://${anyExtId}`,
    resourceType: 'mainFrame',
    webContentsId: 101,
  }), false);
  assert.equal(isAllowedLocalCmdInitiator(ctxZeroExt, {
    initiator: 'https://evil.example.com',
    resourceType: 'mainFrame',
    webContentsId: 101,
  }), false);

  // Legitimate cmdChannelView (mainFrame) & extPopupView remain allowed even with 0 extensions
  assert.equal(isAllowedLocalCmdInitiator(ctxZeroExt, {
    initiator: '',
    resourceType: 'mainFrame',
    webContentsId: 9001,
  }), true);
  assert.equal(isAllowedLocalCmdInitiator(ctxZeroExt, {
    initiator: '',
    resourceType: 'xhr',
    webContentsId: 9001,
  }), false);
  assert.equal(isAllowedLocalCmdInitiator(ctxZeroExt, {
    initiator: '',
    resourceType: 'xhr',
    webContentsId: 9002,
  }), true);

  // Installed MV3 extension passes loopback Origin check
  const ctxWithExt = {
    ...ctxZeroExt,
    getAllExtensions: () => [{ id: anyExtId, name: 'Installed MV3 Agent' }],
  };
  const allowedExtOrigin = validateLocalCmdOrigin(ctxWithExt, `chrome-extension://${anyExtId}`);
  assert.equal(allowedExtOrigin.allowed, true);
  assert.equal(allowedExtOrigin.originExt.id, anyExtId);
});

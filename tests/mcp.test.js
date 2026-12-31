'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { installElectronMock } = require('./_electron-mock');
const { withNodeKeepAlive } = require('./_test-helpers');
installElectronMock();

const { validateAiUrl } = require('../src/main/utils');
const { createMcpManager } = require('../src/main/mcp');

const HTTPS = 'https' + '://';

const LEGACY_ALLOW_PERMS = {
  browser_close: 'allow',
  browser_restore_windows: 'allow',
  browser_release_window: 'allow',
  browser_upload_file: 'allow',
  browser_start_recording: 'allow',
  browser_replay_recording: 'allow',
  browser_get_network: 'allow',
};

test('MCP enforces Bearer auth, container isolation, privacy lock, default-off browser_eval, and token rotation', async () => {
  const fakeStore = {
    settings: {
      mcp: { enabled: true, port: 19527, token: 'panvo_test_token_1234567890abcdef', allowEval: false },
    },
  };
  const wins = new Map();
  // Seed one user window (#1) and one privacy-locked AI window (#2)
  wins.set(1, { aiManaged: false, url: HTTPS + 'example.local', title: 'User Tab', view: { webContents: { isDestroyed: () => false } } });
  wins.set(2, { aiManaged: true, aiPip: false, humanTakeover: true, url: HTTPS + 'bank.local', title: 'AI Login', view: { webContents: { isDestroyed: () => false } } });

  const mcp = createMcpManager({
    app: { getVersion: () => '1.0.0' },
    wins,
    getMainWin: () => null,
    getStore: () => fakeStore,
    saveStore: () => {},
    createWin: () => { throw new Error('not needed'); },
    closeWin: () => {},
    normalizeInput: s => s,
    sendState: () => {},
  });

  const st = mcp.getStatus();
  assert.equal(st.allowEval, false);

  // 1. Bearer auth rejects missing/wrong token and accepts valid token
  assert.equal(mcp.checkAuth({ headers: {} }), false);
  assert.equal(mcp.checkAuth({ headers: { authorization: 'Bearer wrong_token' } }), false);
  assert.equal(mcp.checkAuth({ headers: { authorization: `Bearer ${st.token}` } }), true);

  // 2. tools/list returns all 37 AI-optimized tools (including browser_set_window_mode, browser_batch, browser_upload_file, browser_set_window_location, and 3 local_* tools)
  const listRes = await mcp.handleJsonRpc({ jsonrpc: '2.0', id: 1, method: 'tools/list' });
  assert.equal(listRes.result.tools.length, 37);
  assert.ok(listRes.result.tools.every(t => typeof t.description === 'string' && t.description.length >= 40));

  // 3. browser_list_windows excludes user window (#1) and reports privacyLocked on AI window (#2)
  const winListRes = await mcp.handleJsonRpc({
    jsonrpc: '2.0',
    id: 2,
    method: 'tools/call',
    params: { name: 'browser_list_windows', arguments: {} },
  });
  const parsedWins = JSON.parse(winListRes.result.content[0].text).windows;
  assert.equal(parsedWins.length, 1);
  assert.equal(parsedWins[0].winId, 2);
  assert.equal(parsedWins[0].privacyLocked, true);

  // 4. browser_eval rejected by default when allowEval is false
  const evalRes = await mcp.handleJsonRpc({
    jsonrpc: '2.0',
    id: 3,
    method: 'tools/call',
    params: { name: 'browser_eval', arguments: { winId: 2, expression: '1+1' } },
  });
  assert.equal(evalRes.result.isError, true);
  assert.match(evalRes.result.content[0].text, /browser_eval is disabled by default/);

  // 5. Container isolation: AI cannot inspect user window (#1)
  const isoRes = await mcp.handleJsonRpc({
    jsonrpc: '2.0',
    id: 4,
    method: 'tools/call',
    params: { name: 'browser_screenshot', arguments: { winId: 1 } },
  });
  assert.equal(isoRes.result.isError, true);
  assert.match(isoRes.result.content[0].text, /container isolation enforced/);

  // 6. Privacy lock: AI blocked while humanTakeover is active on AI window (#2)
  const lockRes = await mcp.handleJsonRpc({
    jsonrpc: '2.0',
    id: 5,
    method: 'tools/call',
    params: { name: 'browser_screenshot', arguments: { winId: 2 } },
  });
  assert.equal(lockRes.result.isError, true);
  assert.match(lockRes.result.content[0].text, /PRIVACY_LOCKED/);

  // 7. Rotating token invalidates old token and activates new token
  const oldToken = st.token;
  const rotated = mcp.regenerateToken();
  assert.notEqual(rotated.token, oldToken);
  assert.equal(mcp.checkAuth({ headers: { authorization: `Bearer ${oldToken}` } }), false);
  assert.equal(mcp.checkAuth({ headers: { authorization: `Bearer ${rotated.token}` } }), true);
});

test('MCP 13-feature suite: AX diff, danger detect, multi-AI isolation/scopes/lock/audit, async takeover, alias, temp eval, downloads', async () => {
  const { diffSnapshots, isDangerousAction } = require('../src/main/mcp-ax');
  const { substituteVars } = require('../src/main/mcp-recorder');

  // 1. AX diff & dangerous action detector
  const diff = diffSnapshots(
    { url: 'https://a.local', title: 'A', elements: [{ ref: 'e1', role: 'button', name: 'Save', value: '' }] },
    { url: 'https://a.local/2', title: 'B', elements: [{ ref: 'e1', role: 'button', name: 'Save', value: '' }, { ref: 'e2', role: 'button', name: 'Pay Now', value: '' }] }
  );
  assert.equal(diff.urlChanged, true);
  assert.equal(diff.added.length, 1);
  assert.equal(diff.added[0].ref, 'e2');
  assert.equal(isDangerousAction('browser_click', { role: 'button', name: '确认付款并提交订单' }).dangerous, true);
  assert.equal(isDangerousAction('browser_click', { role: 'button', name: '展开详情' }).dangerous, false);

  // 2. Recorder variable substitution
  assert.equal(substituteVars('Hello {{name}} #{{id}}', { name: 'Panvo', id: 42 }), 'Hello Panvo #42');

  // 3. Multi-AI clients, scopes, ownership lock, aliases, async tasks, temp eval, audit log, downloads
  const fakeStore = { settings: { mcp: { enabled: true, port: 19527, token: 'panvo_master_tok_1234567890abcdef', allowEval: false, toolPermissions: { ...LEGACY_ALLOW_PERMS } } } };
  const wins = new Map();
  let nextWinId = 10;
  const makeFakeWc = (url = HTTPS + 'app.local') => ({
    isDestroyed: () => false,
    executeJavaScript: async (code) => (code.includes('1+1') ? 2 : { ok: true }),
    loadURL: async () => {},
    getURL: () => url,
    getTitle: () => 'App',
    debugger: { isAttached: () => false, attach: () => {}, sendCommand: async () => ({ result: { value: 2 } }), on: () => {} },
    on: () => {},
    once: () => {},
  });

  const mcp = createMcpManager({
    app: { getVersion: () => '1.0.1' },
    wins,
    getMainWin: () => null,
    getStore: () => fakeStore,
    saveStore: () => {},
    createWin: (url, _a, _b, _c, _d, opts = {}) => {
      const id = nextWinId++;
      const w = { id, aiManaged: true, aiPip: true, humanTakeover: false, url, title: 'AI Win', partition: opts.partition, view: { webContents: makeFakeWc(url) } };
      wins.set(id, w);
      return id;
    },
    closeWin: (id) => wins.delete(id),
    normalizeInput: s => s,
    sendState: () => {},
  });

  const claude = mcp.addClient({ name: 'Claude', scopes: ['read', 'interact', 'downloads'] });
  const gemini = mcp.addClient({ name: 'Gemini', scopes: ['read'] });
  assert.equal(claude.ok, true);
  assert.equal(gemini.ok, true);
  assert.match(claude.client.partition, /^persist:(cayo_prof_ai_|ai_)claude/);
  assert.match(gemini.client.partition, /^persist:(cayo_prof_ai_|ai_)gemini/);

  const claudeCtx = mcp.authenticateRequest({ headers: { authorization: `Bearer ${claude.client.token}` } });
  const geminiCtx = mcp.authenticateRequest({ headers: { authorization: `Bearer ${gemini.client.token}` } });
  assert.equal(claudeCtx.name, 'Claude');
  assert.equal(geminiCtx.name, 'Gemini');

  // Read-only Gemini cannot open a window (requires 'interact')
  const deniedOpen = await mcp.handleJsonRpc({ jsonrpc: '2.0', id: 10, method: 'tools/call', params: { name: 'browser_open', arguments: { url: HTTPS + 'app.local', waitForLoad: false } } }, geminiCtx);
  assert.equal(deniedOpen.result.isError, true);
  assert.match(deniedOpen.result.content[0].text, /PERMISSION_DENIED/);

  // Claude opens a window with an alias
  const openRes = await mcp.handleJsonRpc({ jsonrpc: '2.0', id: 11, method: 'tools/call', params: { name: 'browser_open', arguments: { url: HTTPS + 'app.local', alias: 'jira-board', waitForLoad: false } } }, claudeCtx);
  assert.ok(!openRes.result.isError, openRes.result.content?.[0]?.text);
  const openPayload = JSON.parse(openRes.result.content[0].text);
  assert.equal(openPayload.alias, 'jira-board');
  assert.equal(openPayload.partition, claude.client.partition);

  // Give Gemini interact scope to verify ownership lock blocks Gemini from mutating Claude's window
  mcp.updateClient(gemini.client.id, { scopes: ['read', 'interact'] });
  const geminiCtx2 = mcp.authenticateRequest({ headers: { authorization: `Bearer ${gemini.client.token}` } });
  const lockBlocked = await mcp.handleJsonRpc({ jsonrpc: '2.0', id: 12, method: 'tools/call', params: { name: 'browser_rename_window', arguments: { winId: 'jira-board', alias: 'hijacked' } } }, geminiCtx2);
  assert.equal(lockBlocked.result.isError, true);
  assert.match(lockBlocked.result.content[0].text, /WINDOW_OWNED_BY_OTHER/);

  // Host releases ownership lock -> Gemini can now rename by alias
  assert.equal(mcp.releaseWindowOwnership(openPayload.winId).ok, true);
  const renameOk = await mcp.handleJsonRpc({ jsonrpc: '2.0', id: 13, method: 'tools/call', params: { name: 'browser_rename_window', arguments: { winId: 'jira-board', alias: 'shared-board' } } }, geminiCtx2);
  assert.ok(!renameOk.result.isError, renameOk.result.content?.[0]?.text);

  // Async takeover returns taskId immediately & completes on resolveTakeover
  const tkRes = await mcp.handleJsonRpc({ jsonrpc: '2.0', id: 14, method: 'tools/call', params: { name: 'browser_request_human_takeover', arguments: { winId: 'shared-board', reason: 'Login', async: true } } }, claudeCtx);
  const tkData = JSON.parse(tkRes.result.content[0].text);
  assert.ok(tkData.taskId);
  assert.ok(['waiting', 'pending', 'running'].includes(tkData.status));
  mcp.resolveTakeover(tkData.takeoverId, 'done');
  const stRes = await mcp.handleJsonRpc({ jsonrpc: '2.0', id: 15, method: 'tools/call', params: { name: 'browser_task_status', arguments: { taskId: tkData.taskId } } }, claudeCtx);
  assert.equal(JSON.parse(stRes.result.content[0].text).status, 'completed');

  // Temporary eval permission (async request -> user approves allow-once -> eval succeeds once -> next eval denied)
  const evReq = await mcp.handleJsonRpc({ jsonrpc: '2.0', id: 16, method: 'tools/call', params: { name: 'browser_request_eval_permission', arguments: { winId: 'shared-board', reason: 'Inspect DOM', async: true } } }, claudeCtx);
  const evData = JSON.parse(evReq.result.content[0].text);
  assert.ok(evData.approvalId);
  await mcp.resolveApproval(evData.approvalId, 'allow_once');
  const evRun1 = await mcp.handleJsonRpc({ jsonrpc: '2.0', id: 17, method: 'tools/call', params: { name: 'browser_eval', arguments: { winId: 'shared-board', expression: '1+1' } } }, claudeCtx);
  assert.ok(!evRun1.result.isError, evRun1.result.content?.[0]?.text);
  const evRun2 = await mcp.handleJsonRpc({ jsonrpc: '2.0', id: 18, method: 'tools/call', params: { name: 'browser_eval', arguments: { winId: 'shared-board', expression: '1+1' } } }, claudeCtx);
  assert.equal(evRun2.result.isError, true);

  // Audit log records per-client actions
  const claudeLogs = mcp.getAuditLogs({ clientId: claude.client.id });
  assert.ok(claudeLogs.length >= 4);
  assert.ok(claudeLogs.every(l => l.clientId === claude.client.id));

  // Master token uses single default identity (does not spawn spoofable iso_* identities) and blocks configured client name collisions
  const masterTok = fakeStore.settings.mcp.token;
  const masterA = mcp.authenticateRequest({ headers: { authorization: `Bearer ${masterTok}`, 'x-panvo-client': 'Codex' } });
  const masterB = mcp.authenticateRequest({ headers: { authorization: `Bearer ${masterTok}`, 'x-panvo-client': 'OtherBot' } });
  assert.equal(masterA.clientId, 'default');
  assert.equal(masterA.name, 'AI 默认容器');
  assert.equal(masterB.clientId, 'default');
  assert.equal(masterA.partition, 'persist:cayo_ai_agent');
  assert.equal(mcp.authenticateRequest({ headers: { authorization: `Bearer ${masterTok}`, 'x-panvo-client': 'Claude' } }), null);

  // Real window persistence & restore after browser_close (using independent client token)
  const openA = await mcp.handleJsonRpc({ jsonrpc: '2.0', id: 20, method: 'tools/call', params: { name: 'browser_open', arguments: { url: HTTPS + 'colab.local/nb', alias: 'colab-nb', waitForLoad: false } } }, claudeCtx);
  const openAData = JSON.parse(openA.result.content[0].text);
  assert.equal(openAData.alias, 'colab-nb');
  await mcp.handleJsonRpc({ jsonrpc: '2.0', id: 21, method: 'tools/call', params: { name: 'browser_close', arguments: { winId: 'colab-nb' } } }, claudeCtx);
  assert.equal(wins.has(openAData.winId), false);
  const restRes = await mcp.handleJsonRpc({ jsonrpc: '2.0', id: 22, method: 'tools/call', params: { name: 'browser_restore_windows', arguments: { aliases: ['colab-nb'] } } }, claudeCtx);
  const restData = JSON.parse(restRes.result.content[0].text);
  assert.equal(restData.restoredCount, 1);
  assert.equal(restData.windows[0].alias, 'colab-nb');
  assert.equal(restData.windows[0].partition, claudeCtx.partition);

  // browser_upload_file rejects sensitive paths
  const badUpload = await mcp.handleJsonRpc({ jsonrpc: '2.0', id: 23, method: 'tools/call', params: { name: 'browser_upload_file', arguments: { winId: 'colab-nb', files: ['/Users/me/.ssh/id_rsa'] } } }, claudeCtx);
  assert.equal(badUpload.result.isError, true);
  assert.match(badUpload.result.content[0].text, /Blocked sensitive file path/);

  // Unknown parameter is rejected loudly (no silent ignore)
  const badArgRes = await mcp.handleJsonRpc({ jsonrpc: '2.0', id: 24, method: 'tools/call', params: { name: 'browser_list_windows', arguments: { bogusParam: 123 } } }, claudeCtx);
  assert.equal(badArgRes.result.isError, true);
  assert.match(badArgRes.result.content[0].text, /INVALID_ARGUMENTS: Unknown parameter/);

  // Audit log redacts typed input (no plaintext password stored)
  await mcp.handleJsonRpc({ jsonrpc: '2.0', id: 25, method: 'tools/call', params: { name: 'browser_type', arguments: { winId: 'colab-nb', text: 'SuperSecretPass123!' } } }, claudeCtx);
  const claudeLogs2 = mcp.getAuditLogs({ clientId: claudeCtx.clientId });
  assert.ok(claudeLogs2.length > 0);
  assert.ok(!JSON.stringify(claudeLogs2).includes('SuperSecretPass123!'));

  // data: URL is blocked BEFORE normalizeInput can turn it into a Google search URL
  assert.throws(() => validateAiUrl('data:text/html,<h1>hi</h1>', s => 'https://www.google.com/search?q=' + encodeURIComponent(s)), /Blocked URL protocol/);
});

test('MCP P0/P1/P2 hardening: upload allowlist/denylist, master-token owner lock, restore dedupe, schema type validation, screenshot metadata, serverInfo version, replay type/select', async () => {
  const fakeStore = {
    settings: {
      mcp: {
        enabled: true,
        port: 19527,
        token: 'panvo_master_hardening_1234567890ab',
        allowEval: false,
        toolPermissions: { ...LEGACY_ALLOW_PERMS },
        savedAiWindows: [
          { alias: 'other-win', url: HTTPS + 'other.local', title: 'Other', mode: 'pip', clientId: 'iso_gemini_bbb', clientName: 'Gemini', partition: 'persist:ai_gemini', savedAt: Date.now() - 1000 },
          { alias: 'legacy-win', url: HTTPS + 'legacy.local', title: 'Legacy', mode: 'pip', clientId: 'default', clientName: 'Default AI', partition: 'persist:cayo_ai_agent', savedAt: Date.now() - 2000 },
        ],
      },
    },
  };
  const wins = new Map();
  let nextWinId = 50;
  const makeFakeWc = (url) => {
    let curUrl = url;
    const onceListeners = new Map();
    return {
      isDestroyed: () => false,
      executeJavaScript: async () => ({ ok: true }),
      loadURL: async (u) => {
        curUrl = u;
        const fns = onceListeners.get('did-stop-loading') || [];
        onceListeners.delete('did-stop-loading');
        for (const fn of fns) setImmediate(fn);
      },
      getURL: () => curUrl,
      getTitle: () => 'Test Page',
      getZoomFactor: () => 1,
      debugger: {
        isAttached: () => false,
        attach: () => {},
        sendCommand: async (method, params) => {
          if (method === 'Page.captureScreenshot') return { data: Buffer.from('fakeimg').toString('base64') };
          if (method === 'Runtime.evaluate') {
            if (String(params?.expression || '').includes('devicePixelRatio')) {
              return { result: { value: { width: 400, height: 300, devicePixelRatio: 2 } } };
            }
            if (String(params?.expression || '').includes('dispatchEvent')) {
              return { result: { value: { ok: true } } };
            }
            return { result: { value: { x: 100, y: 120 } } };
          }
          if (method === 'DOM.getDocument') return { root: { nodeId: 1 } };
          if (method === 'DOM.querySelector') return { nodeId: 2 };
          return {};
        },
        on: () => {},
      },
      on: () => {},
      once: (ev, fn) => {
        if (!onceListeners.has(ev)) onceListeners.set(ev, []);
        onceListeners.get(ev).push(fn);
      },
      removeListener: () => {},
    };
  };

  const mcp = createMcpManager({
    app: { getVersion: () => '1.0.1' },
    wins,
    getMainWin: () => null,
    getStore: () => fakeStore,
    saveStore: () => {},
    createWin: (url, _a, _b, _c, _d, opts = {}) => {
      const id = nextWinId++;
      wins.set(id, { id, aiManaged: true, aiPip: true, humanTakeover: false, url, title: 'AI Win', aiPartition: opts.partition, view: { webContents: makeFakeWc(url) } });
      return id;
    },
    closeWin: (id) => wins.delete(id),
    normalizeInput: s => s,
    sendState: () => {},
  });

  // P2-8: serverInfo version includes mcp build rev and git hash suffix
  const initRes = await mcp.handleJsonRpc({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-03-26' } });
  assert.match(initRes.result.serverInfo.version, /^1\.0\.1\+mcp\.4\.[0-9a-f]{7,}/);

  // P0-2: Two independent AI clients are strictly isolated on write operations
  const addedA = mcp.addClient({ name: 'Muse Client', scopes: ['read', 'interact', 'network', 'downloads'] });
  const addedB = mcp.addClient({ name: 'Gemini Test', scopes: ['read', 'interact'] });
  const clientA = mcp.authenticateRequest({ headers: { authorization: `Bearer ${addedA.client.token}` } });
  const clientB = mcp.authenticateRequest({ headers: { authorization: `Bearer ${addedB.client.token}` } });
  assert.ok(!clientA.scopes.includes('admin'));
  assert.ok(!clientB.scopes.includes('admin'));

  const openA = await mcp.handleJsonRpc({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'browser_open', arguments: { url: HTTPS + 'site-a.local', alias: 'a-only', waitForLoad: false } } }, clientA);
  const winAId = JSON.parse(openA.result.content[0].text).winId;

  for (const [tool, args] of [
    ['browser_navigate', { winId: winAId, url: HTTPS + 'evil.local' }],
    ['browser_close', { winId: winAId }],
    ['browser_set_window_mode', { winId: winAId, mode: 'normal' }],
    ['browser_type', { winId: winAId, text: 'hi' }],
  ]) {
    const res = await mcp.handleJsonRpc({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: tool, arguments: args } }, clientB);
    assert.equal(res.result.isError, true, `Expected ${tool} by clientB to be blocked`);
    assert.match(res.result.content[0].text, /WINDOW_OWNED_BY_OTHER/);
  }
  // Client A can still navigate its own window
  const navOwn = await mcp.handleJsonRpc({ jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'browser_navigate', arguments: { winId: winAId, url: HTTPS + 'site-a.local/page2' } } }, clientA);
  assert.ok(!navOwn.result.isError, navOwn.result.content?.[0]?.text);

  // P0-1 & P1-3: Upload blocks Panvo token, .env, browser Cookies, ~/Documents, and paths outside Downloads/tmp; allows temp file
  for (const badPath of [
    path.join(os.homedir(), '.config/cayo-browser/mcp-token'),
    path.join(os.homedir(), '.aws/credentials'),
    path.join(os.homedir(), 'Downloads/.env.local'),
    '/etc/passwd',
    '/Users/someone/Library/Application Support/Google/Chrome/Default/Cookies',
  ]) {
    const r = await mcp.handleJsonRpc({ jsonrpc: '2.0', id: 5, method: 'tools/call', params: { name: 'browser_upload_file', arguments: { winId: winAId, files: [badPath] } } }, clientA);
    assert.equal(r.result.isError, true, `Expected ${badPath} to be blocked`);
    assert.match(r.result.content[0].text, /SENSITIVE_FILE_BLOCKED/);
  }
  for (const blockedDirFile of ['/usr/share/dict/words', path.join(os.homedir(), 'Documents/ppap-secret.xlsx')]) {
    const outsideRes = await mcp.handleJsonRpc({ jsonrpc: '2.0', id: 6, method: 'tools/call', params: { name: 'browser_upload_file', arguments: { winId: winAId, files: [blockedDirFile] } } }, clientA);
    assert.equal(outsideRes.result.isError, true);
    assert.match(outsideRes.result.content[0].text, /UPLOAD_PATH_NOT_ALLOWED/);
  }

  const tmpUpload = path.join(os.tmpdir(), `panvo-upload-ok-${Date.now()}.txt`);
  fs.writeFileSync(tmpUpload, 'hello panvo');
  try {
    const okUpload = await mcp.handleJsonRpc({ jsonrpc: '2.0', id: 7, method: 'tools/call', params: { name: 'browser_upload_file', arguments: { winId: winAId, files: [tmpUpload] } } }, clientA);
    assert.ok(!okUpload.result.isError, okUpload.result.content?.[0]?.text);
    assert.equal(JSON.parse(okUpload.result.content[0].text).uploaded, true);
  } finally {
    fs.rmSync(tmpUpload, { force: true });
  }

  // P2-6: Schema type validation rejects wrong types (e.g. diff: "yes")
  const badType = await mcp.handleJsonRpc({ jsonrpc: '2.0', id: 8, method: 'tools/call', params: { name: 'browser_snapshot', arguments: { winId: winAId, diff: 'yes' } } }, clientA);
  assert.equal(badType.result.isError, true);
  assert.match(badType.result.content[0].text, /INVALID_ARGUMENTS: Invalid type for parameter "diff"/);
  assert.match(badType.result.content[0].text, /expected boolean, got string/);

  // P2-7: Screenshot returns real format, mimeType, dimensions, viewport, DPR, zoomFactor
  const shotRes = await mcp.handleJsonRpc({ jsonrpc: '2.0', id: 9, method: 'tools/call', params: { name: 'browser_screenshot', arguments: { winId: winAId } } }, clientA);
  assert.ok(!shotRes.result.isError, shotRes.result.content?.[0]?.text);
  const shotMeta = JSON.parse(shotRes.result.content[1].text);
  assert.equal(shotMeta.format, 'jpeg');
  assert.equal(shotMeta.mimeType, 'image/jpeg');
  assert.equal(shotMeta.width, 800);
  assert.equal(shotMeta.height, 600);
  assert.deepEqual(shotMeta.viewport, { width: 400, height: 300 });
  assert.equal(shotMeta.devicePixelRatio, 2);
  assert.equal(shotMeta.zoomFactor, 1);

  // P1-4: Restore defaults to current client's closed windows only, skipping open & other clients
  await mcp.handleJsonRpc({ jsonrpc: '2.0', id: 10, method: 'tools/call', params: { name: 'browser_close', arguments: { winId: winAId } } }, clientA);
  const rest1 = await mcp.handleJsonRpc({ jsonrpc: '2.0', id: 11, method: 'tools/call', params: { name: 'browser_restore_windows', arguments: {} } }, clientA);
  const rest1Data = JSON.parse(rest1.result.content[0].text);
  assert.equal(rest1Data.restoredCount, 1);
  assert.equal(rest1Data.windows[0].alias, 'a-only');
  // Calling restore again skips the now-open window instead of creating duplicates
  const rest2 = await mcp.handleJsonRpc({ jsonrpc: '2.0', id: 12, method: 'tools/call', params: { name: 'browser_restore_windows', arguments: {} } }, clientA);
  const rest2Data = JSON.parse(rest2.result.content[0].text);
  assert.equal(rest2Data.restoredCount, 0);
  assert.equal(rest2Data.skippedAlreadyOpen.length, 1);

  // P1-3: Replay supports type, select, change, and click steps
  const restoredWinId = rest1Data.windows[0].winId;
  const replayRes = await mcp.handleJsonRpc({
    jsonrpc: '2.0',
    id: 13,
    method: 'tools/call',
    params: {
      name: 'browser_replay_recording',
      arguments: {
        winId: restoredWinId,
        stepDelayMs: 50,
        steps: [
          { type: 'type', locator: { name: 'custname' }, value: 'Alice' },
          { type: 'click', locator: { css: 'input[name="topping"]', nth: 1, valueAttr: 'cheese' } },
          { type: 'select', locator: { name: 'size' }, value: 'large' },
          { type: 'change', locator: { name: 'agree' }, checked: true },
        ],
      },
    },
  }, clientA);
  assert.ok(!replayRes.result.isError, replayRes.result.content?.[0]?.text);
  const replayData = JSON.parse(replayRes.result.content[0].text);
  assert.equal(replayData.ok, true);
  assert.equal(replayData.completedSteps, 4);
});

test('MCP round-4 fixes: stable reconnect identity, E2E self-record+replay via vm, restore 24h TTL & limit, dom form_input/samples, eval scope order', async () => {
  const vm = require('node:vm');
  const { buildMutationObserverScript } = require('../src/main/mcp-recorder');

  const now = Date.now();
  const fakeStore = {
    settings: {
      mcp: {
        enabled: true,
        port: 19527,
        token: 'panvo_master_r4_1234567890abcdef',
        allowEval: false,
        toolPermissions: { ...LEGACY_ALLOW_PERMS },
        savedAiWindows: [],
      },
    },
  };
  const wins = new Map();
  let nextWinId = 80;

  const makeVmWc = (initialUrl) => {
    let curUrl = initialUrl;
    const listeners = new Map();
    const onceListeners = new Map();
    const emit = (ev, ...a) => {
      for (const fn of (listeners.get(ev) || [])) fn(...a);
      const o = onceListeners.get(ev) || [];
      onceListeners.delete(ev);
      for (const fn of o) fn(...a);
    };

    const makeEl = (tag, attrs = {}, text = '') => ({
      nodeType: 1,
      tagName: tag.toUpperCase(),
      id: attrs.id || '',
      type: attrs.type || (tag === 'input' ? 'text' : ''),
      value: attrs.value || '',
      checked: !!attrs.checked,
      innerText: text,
      textContent: text,
      isContentEditable: false,
      _attrs: { ...attrs },
      _rect: attrs._rect || { left: 10, top: 10, width: 100, height: 30 },
      getAttribute(k) { return this._attrs[k] ?? null; },
      scrollIntoView() {},
      getBoundingClientRect() { return this._rect; },
      dispatchEvent() { return true; },
      closest() { return this; },
    });
    const inputEl = makeEl('input', { id: 'custname', name: 'custname', type: 'text', value: 'OldVal', _rect: { left: 10, top: 10, width: 120, height: 30 } });
    const checkEl = makeEl('input', { name: 'topping', type: 'checkbox', value: 'cheese', _rect: { left: 10, top: 50, width: 20, height: 20 } });
    const linkEl = makeEl('a', { id: 'next-link', href: HTTPS + 'demo.local/page2', _rect: { left: 10, top: 90, width: 80, height: 24 } }, 'Next Page');
    const page2Btn = makeEl('button', { id: 'confirm-btn', _rect: { left: 10, top: 130, width: 90, height: 28 } }, 'Confirm');
    let page2Clicked = false;

    const getPageEls = () => curUrl.endsWith('/page2') ? [page2Btn] : [inputEl, checkEl, linkEl];
    const docListeners = new Map();
    const sandbox = {
      location: { get href() { return curUrl; } },
      CSS: { escape: (s) => String(s).replace(/([^a-zA-Z0-9_-])/g, '\\$1') },
      Event: class Event { constructor(t) { this.type = t; } },
      HTMLInputElement: { prototype: {} },
      HTMLTextAreaElement: { prototype: {} },
      document: {
        body: { nodeType: 1 },
        documentElement: { nodeType: 1 },
        activeElement: null,
        addEventListener: (ev, fn) => { if (!docListeners.has(ev)) docListeners.set(ev, []); docListeners.get(ev).push(fn); },
        removeEventListener: (ev, fn) => { const a = docListeners.get(ev) || []; const i = a.indexOf(fn); if (i >= 0) a.splice(i, 1); },
        getElementById: (id) => getPageEls().find(e => e.id === id) || null,
        querySelectorAll: (sel) => {
          const els = getPageEls();
          if (sel.startsWith('#')) return els.filter(e => e.id === sel.slice(1));
          const mNameVal = sel.match(/\[name="([^"]+)"\]\[value="([^"]+)"\]/);
          if (mNameVal) return els.filter(e => e.getAttribute('name') === mNameVal[1] && e.value === mNameVal[2]);
          const mName = sel.match(/\[name="([^"]+)"\]/);
          if (mName) return els.filter(e => e.getAttribute('name') === mName[1]);
          return [];
        },
        querySelector(sel) { return this.querySelectorAll(sel)[0] || null; },
      },
      window: null,
      Date, Math, Number, String, Array, Object, Boolean, RegExp, JSON,
    };
    sandbox.window = sandbox;
    const vmCtx = vm.createContext(sandbox);
    const fireDoc = (ev, target) => {
      for (const fn of (docListeners.get(ev) || [])) fn({ type: ev, target });
    };

    return {
      _state: { inputEl, checkEl, linkEl, page2Btn, getPage2Clicked: () => page2Clicked, getUrl: () => curUrl, fireDoc, setUrl: (u) => { curUrl = u; emit('did-navigate', {}, u); } },
      isDestroyed: () => false,
      executeJavaScript: async (code) => vm.runInContext(code, vmCtx),
      loadURL: async (u) => {
        curUrl = u;
        emit('did-navigate', {}, u);
        setImmediate(() => emit('did-stop-loading'));
      },
      getURL: () => curUrl,
      getTitle: () => 'VM Page',
      getZoomFactor: () => 1,
      debugger: {
        isAttached: () => false,
        attach: () => {},
        sendCommand: async (method, params) => {
          if (method === 'Runtime.evaluate') {
            const val = vm.runInContext(params.expression, vmCtx);
            return { result: { value: val } };
          }
          if (method === 'Input.dispatchMouseEvent' && params.type === 'mousePressed') {
            const hit = getPageEls().find(e => params.x >= e._rect.left && params.x <= e._rect.left + e._rect.width && params.y >= e._rect.top && params.y <= e._rect.top + e._rect.height);
            if (hit) {
              sandbox.document.activeElement = hit;
              if (hit === checkEl) checkEl.checked = !checkEl.checked;
              if (hit === linkEl) { curUrl = HTTPS + 'demo.local/page2'; emit('did-navigate', {}, curUrl); }
              if (hit === page2Btn) page2Clicked = true;
            }
          }
          if (method === 'Input.insertText') {
            const active = sandbox.document.activeElement;
            if (active) active.value = String(active.value || '') + String(params.text || '');
          }
          return {};
        },
        on: () => {},
      },
      on: (ev, fn) => { if (!listeners.has(ev)) listeners.set(ev, []); listeners.get(ev).push(fn); },
      once: (ev, fn) => { if (!onceListeners.has(ev)) onceListeners.set(ev, []); onceListeners.get(ev).push(fn); },
      removeListener: () => {},
    };
  };

  const mcp = createMcpManager({
    app: { getVersion: () => '1.0.1' },
    wins,
    getMainWin: () => null,
    getStore: () => fakeStore,
    saveStore: () => {},
    createWin: (url, _a, _b, _c, _d, opts = {}) => {
      const id = nextWinId++;
      wins.set(id, { id, aiManaged: true, aiPip: true, humanTakeover: false, url, title: 'AI Win', aiPartition: opts.partition, view: { webContents: makeVmWc(url) } });
      return id;
    },
    closeWin: (id) => wins.delete(id),
    normalizeInput: s => s,
    sendState: () => {},
  });

  const masterTok = fakeStore.settings.mcp.token;
  const museAdded = mcp.addClient({ name: 'Muse Client', scopes: ['read', 'interact'] });
  const otherAdded = mcp.addClient({ name: 'Other AI', scopes: ['read', 'interact'] });
  fakeStore.settings.mcp.savedAiWindows = [
    { alias: 'stale-48h', url: HTTPS + 'stale.local', title: 'Stale', mode: 'pip', clientId: museAdded.client.id, clientName: 'Muse Client', partition: museAdded.client.partition, savedAt: now - 48 * 3600 * 1000 },
    { alias: 'recent-1', url: HTTPS + 'r1.local', title: 'R1', mode: 'pip', clientId: museAdded.client.id, clientName: 'Muse Client', partition: museAdded.client.partition, savedAt: now - 1000 },
    { alias: 'recent-2', url: HTTPS + 'r2.local', title: 'R2', mode: 'pip', clientId: museAdded.client.id, clientName: 'Muse Client', partition: museAdded.client.partition, savedAt: now - 2000 },
    { alias: 'recent-3', url: HTTPS + 'r3.local', title: 'R3', mode: 'pip', clientId: museAdded.client.id, clientName: 'Muse Client', partition: museAdded.client.partition, savedAt: now - 3000 },
    { alias: 'recent-4', url: HTTPS + 'r4.local', title: 'R4', mode: 'pip', clientId: museAdded.client.id, clientName: 'Muse Client', partition: museAdded.client.partition, savedAt: now - 4000 },
  ];

  // 1. P0: Same independent client reconnecting with a new bridgeId/session keeps stable clientId and can operate its own window
  const conn1 = mcp.authenticateRequest({ headers: { authorization: `Bearer ${museAdded.client.token}`, 'x-panvo-bridge-id': 'br_session_111' } });
  const conn2 = mcp.authenticateRequest({ headers: { authorization: `Bearer ${museAdded.client.token}`, 'x-panvo-bridge-id': 'br_session_222' } });
  const otherClient = mcp.authenticateRequest({ headers: { authorization: `Bearer ${otherAdded.client.token}`, 'x-panvo-bridge-id': 'br_other_333' } });
  assert.equal(conn1.clientId, museAdded.client.id);
  assert.equal(conn2.clientId, museAdded.client.id);
  assert.notEqual(conn1.clientId, otherClient.clientId);

  const openRes = await mcp.handleJsonRpc({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'browser_open', arguments: { url: HTTPS + 'demo.local/form', alias: 'rec-win', waitForLoad: false } } }, conn1);
  const winId = JSON.parse(openRes.result.content[0].text).winId;
  const navSelf = await mcp.handleJsonRpc({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'browser_navigate', arguments: { winId, url: HTTPS + 'demo.local/form' } } }, conn2);
  assert.ok(!navSelf.result.isError, navSelf.result.content?.[0]?.text);
  const navOther = await mcp.handleJsonRpc({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'browser_navigate', arguments: { winId, url: HTTPS + 'evil.local' } } }, otherClient);
  assert.equal(navOther.result.isError, true);
  assert.match(navOther.result.content[0].text, /WINDOW_OWNED_BY_OTHER/);

  // 2. P1: Real E2E self-record + self-replay (type + checkbox + cross-page click) executed inside node:vm
  const wc = wins.get(winId).view.webContents;
  await mcp.handleJsonRpc({ jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'browser_start_recording', arguments: { winId, name: 'e2e-flow' } } }, conn2);
  wc._state.inputEl.value = 'AliceRec';
  wc._state.fireDoc('input', wc._state.inputEl);
  wc._state.checkEl.checked = true;
  wc._state.fireDoc('click', wc._state.checkEl);
  wc._state.fireDoc('click', wc._state.linkEl);
  wc._state.setUrl(HTTPS + 'demo.local/page2');
  wc._state.fireDoc('click', wc._state.page2Btn);
  const stopRes = await mcp.handleJsonRpc({ jsonrpc: '2.0', id: 5, method: 'tools/call', params: { name: 'browser_stop_recording', arguments: { winId, name: 'e2e-flow' } } }, conn2);
  const stopData = JSON.parse(stopRes.result.content[0].text);
  assert.equal(stopData.saved, true);
  assert.equal(stopData.steps.filter(s => s.type === 'navigate').length, 1);

  wc._state.inputEl.value = 'BobTes';
  wc._state.checkEl.checked = false;
  wc._state.setUrl(HTTPS + 'demo.local/form');
  const replayRes = await mcp.handleJsonRpc({ jsonrpc: '2.0', id: 6, method: 'tools/call', params: { name: 'browser_replay_recording', arguments: { winId, name: 'e2e-flow', stepDelayMs: 50 } } }, conn2);
  assert.ok(!replayRes.result.isError, replayRes.result.content?.[0]?.text);
  const replayData = JSON.parse(replayRes.result.content[0].text);
  assert.equal(replayData.ok, true);
  assert.equal(replayData.completedSteps, stopData.stepCount);
  assert.equal(wc._state.inputEl.value, 'AliceRec');
  assert.equal(wc._state.checkEl.checked, true);
  assert.equal(wc._state.getUrl(), HTTPS + 'demo.local/page2');
  assert.equal(wc._state.getPage2Clicked(), true);

  // 3. P1: stale-48h was already pruned by persistSavedAiWindows(); also verify browser_restore_windows prunes >24h entries and caps default restore to 3
  assert.ok(!fakeStore.settings.mcp.savedAiWindows.some(w => w.alias === 'stale-48h'));
  fakeStore.settings.mcp.savedAiWindows.push({
    alias: 'stale-72h', url: HTTPS + 'stale72.local', title: 'Stale72', mode: 'pip',
    clientId: museAdded.client.id, clientName: 'Muse Client', partition: museAdded.client.partition, savedAt: now - 72 * 3600 * 1000,
  });
  const restRes = await mcp.handleJsonRpc({ jsonrpc: '2.0', id: 7, method: 'tools/call', params: { name: 'browser_restore_windows', arguments: {} } }, conn2);
  const restData = JSON.parse(restRes.result.content[0].text);
  assert.equal(restData.restoredCount, 3);
  assert.equal(restData.remainingSavedCount, 1);
  assert.equal(restData.prunedExpiredCount, 1);
  assert.deepEqual(restData.windows.map(w => w.alias), ['recent-1', 'recent-2', 'recent-3']);

  // 4. P2: buildMutationObserverScript emits separate formEvents and preserves multiple samples
  const domListeners = new Map();
  let mutCb = null;
  const domCtx = vm.createContext({
    MutationObserver: class { constructor(cb) { mutCb = cb; } observe() {} },
    getComputedStyle: () => ({ display: 'block', visibility: 'visible' }),
    document: {
      body: { nodeType: 1 },
      addEventListener: (ev, fn) => { if (!domListeners.has(ev)) domListeners.set(ev, []); domListeners.get(ev).push(fn); },
    },
    window: null,
    Date, String, Array, Object, Boolean,
  });
  domCtx.window = domCtx;
  vm.runInContext(buildMutationObserverScript(), domCtx);
  mutCb([
    { type: 'childList', addedNodes: [{ innerText: 'Loading...' }] },
    { type: 'childList', addedNodes: [{ innerText: 'Hello World!' }] },
  ]);
  for (const fn of (domListeners.get('input') || [])) {
    fn({ type: 'input', target: { nodeType: 1, tagName: 'INPUT', type: 'text', value: 'hello', getAttribute: () => 'username', id: 'u1' } });
  }
  const drained = vm.runInContext('window.__panvoDomObsDrain()', domCtx);
  assert.equal(drained.count, 2);
  assert.ok(drained.samples.includes('Loading...'));
  assert.ok(drained.samples.includes('Hello World!'));
  assert.equal(drained.formEvents.length, 1);
  assert.equal(drained.formEvents[0].event, 'input');
  assert.equal(drained.formEvents[0].target, 'username');
  assert.equal(drained.formEvents[0].valueLen, 5);

  // 5. P2: browser_eval checks restricted token eval scope BEFORE global allowEval=false
  const limited = mcp.addClient({ name: 'LimitedBot', scopes: ['read', 'interact'] });
  const limitedCtx = mcp.authenticateRequest({ headers: { authorization: `Bearer ${limited.client.token}` } });
  const evalLimited = await mcp.handleJsonRpc({ jsonrpc: '2.0', id: 8, method: 'tools/call', params: { name: 'browser_eval', arguments: { winId, expression: '1+1' } } }, limitedCtx);
  assert.equal(evalLimited.result.isError, true);
  assert.match(evalLimited.result.content[0].text, /PERMISSION_DENIED/);
  const masterCtx = mcp.authenticateRequest({ headers: { authorization: `Bearer ${masterTok}` } });
  const evalMaster = await mcp.handleJsonRpc({ jsonrpc: '2.0', id: 9, method: 'tools/call', params: { name: 'browser_eval', arguments: { winId, expression: '1+1' } } }, masterCtx);
  assert.equal(evalMaster.result.isError, true);
  assert.match(evalMaster.result.content[0].text, /browser_eval is disabled by default/);
});

test('MCP P1/P2 security & engineering hardening: restore admin gate, master-token anti-spoof, Documents block, eval allow_once preservation, build-meta hash', async () => {
  const { getMcpGitHash, readBuildMetaHash } = require('../src/main/mcp-auth');
  const now = Date.now();
  const fakeStore = {
    settings: {
      mcp: {
        enabled: true,
        port: 19527,
        token: 'panvo_master_sec_1234567890abcdef',
        allowEval: false,
        toolPermissions: { ...LEGACY_ALLOW_PERMS },
        savedAiWindows: [],
      },
    },
  };
  const wins = new Map();
  let nextWinId = 200;
  let throwEvalOnce = false;
  const makeFakeWc = () => ({
    isDestroyed: () => false,
    executeJavaScript: async () => ({ ok: true }),
    loadURL: async () => {},
    getURL: () => HTTPS + 'sec.local',
    getTitle: () => 'Sec',
    debugger: {
      isAttached: () => false,
      attach: () => {},
      sendCommand: async (method) => {
        if (method === 'Runtime.evaluate') {
          if (throwEvalOnce) {
            throwEvalOnce = false;
            return { exceptionDetails: { text: 'ReferenceError', exception: { description: 'ReferenceError: boom is not defined' } } };
          }
          return { result: { value: 42 } };
        }
        return {};
      },
      on: () => {},
    },
    on: () => {},
    once: () => {},
  });

  const mcp = createMcpManager({
    app: { getVersion: () => '1.0.2' },
    wins,
    getMainWin: () => null,
    getStore: () => fakeStore,
    saveStore: () => {},
    createWin: (url, _a, _b, _c, _d, opts = {}) => {
      const id = nextWinId++;
      wins.set(id, { id, aiManaged: true, aiPip: true, humanTakeover: false, url, title: 'Sec Win', aiPartition: opts.partition, view: { webContents: makeFakeWc() } });
      return id;
    },
    closeWin: (id) => wins.delete(id),
    normalizeInput: s => s,
    sendState: () => {},
  });

  const alice = mcp.addClient({ name: 'AliceBot', scopes: ['read', 'interact'] });
  const bob = mcp.addClient({ name: 'BobBot', scopes: ['read', 'interact'] });
  const admin = mcp.addClient({ name: 'AdminBot', scopes: ['read', 'interact', 'admin'] });
  const aliceCtx = mcp.authenticateRequest({ headers: { authorization: `Bearer ${alice.client.token}` } });
  const bobCtx = mcp.authenticateRequest({ headers: { authorization: `Bearer ${bob.client.token}` } });
  const adminCtx = mcp.authenticateRequest({ headers: { authorization: `Bearer ${admin.client.token}` } });

  // P1.1: restore clear & all privilege enforcement + ownership preservation
  fakeStore.settings.mcp.savedAiWindows = [
    { alias: 'alice-saved', url: HTTPS + 'alice.local', title: 'Alice', mode: 'pip', clientId: alice.client.id, clientName: 'AliceBot', partition: alice.client.partition, savedAt: now - 1000 },
    { alias: 'bob-saved', url: HTTPS + 'bob.local', title: 'Bob', mode: 'pip', clientId: bob.client.id, clientName: 'BobBot', partition: bob.client.partition, savedAt: now - 1000 },
  ];
  const deniedAll = await mcp.handleJsonRpc({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'browser_restore_windows', arguments: { all: true } } }, aliceCtx);
  assert.equal(deniedAll.result.isError, true);
  assert.match(deniedAll.result.content[0].text, /PERMISSION_DENIED/);

  const deniedClearAll = await mcp.handleJsonRpc({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'browser_restore_windows', arguments: { clear: true, all: true } } }, aliceCtx);
  assert.equal(deniedClearAll.result.isError, true);
  assert.match(deniedClearAll.result.content[0].text, /PERMISSION_DENIED/);

  // Alice's clear:true removes ONLY Alice's record, leaving Bob's untouched
  const clearOwn = await mcp.handleJsonRpc({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'browser_restore_windows', arguments: { clear: true } } }, aliceCtx);
  assert.ok(!clearOwn.result.isError);
  assert.equal(JSON.parse(clearOwn.result.content[0].text).clearedCount, 1);
  assert.equal(fakeStore.settings.mcp.savedAiWindows.length, 1);
  assert.equal(fakeStore.settings.mcp.savedAiWindows[0].alias, 'bob-saved');

  // Admin restores all:true -> restores Bob's window while preserving Bob's ownership
  const adminRest = await mcp.handleJsonRpc({ jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'browser_restore_windows', arguments: { all: true } } }, adminCtx);
  assert.ok(!adminRest.result.isError);
  const adminRestData = JSON.parse(adminRest.result.content[0].text);
  assert.equal(adminRestData.restoredCount, 1);
  const restoredBobWinId = adminRestData.windows[0].winId;
  assert.equal(adminRestData.windows[0].ownerClientId, bob.client.id);
  // Alice still cannot hijack Bob's restored window
  const hijack = await mcp.handleJsonRpc({ jsonrpc: '2.0', id: 5, method: 'tools/call', params: { name: 'browser_navigate', arguments: { winId: restoredBobWinId, url: HTTPS + 'evil.local' } } }, aliceCtx);
  assert.equal(hijack.result.isError, true);
  assert.match(hijack.result.content[0].text, /WINDOW_OWNED_BY_OTHER/);

  // P1.4: browser_eval allow_once grant is NOT consumed on validation error, owner-lock error, or JS exception; consumed only after success
  const openAlice = await mcp.handleJsonRpc({ jsonrpc: '2.0', id: 6, method: 'tools/call', params: { name: 'browser_open', arguments: { url: HTTPS + 'alice.local', alias: 'eval-win', waitForLoad: false } } }, aliceCtx);
  const aliceWinId = JSON.parse(openAlice.result.content[0].text).winId;
  const evReq = await mcp.handleJsonRpc({ jsonrpc: '2.0', id: 7, method: 'tools/call', params: { name: 'browser_request_eval_permission', arguments: { winId: aliceWinId, reason: 'Test once', mode: 'once', async: true } } }, aliceCtx);
  const approvalId = JSON.parse(evReq.result.content[0].text).approvalId;
  await mcp.resolveApproval(approvalId, 'allow_once');

  // 1) Missing expression should fail without consuming allow_once
  const errMissing = await mcp.handleJsonRpc({ jsonrpc: '2.0', id: 8, method: 'tools/call', params: { name: 'browser_eval', arguments: { winId: aliceWinId, expression: '' } } }, aliceCtx);
  assert.equal(errMissing.result.isError, true);
  // 2) Calling browser_eval on Bob's window (outside window-scoped grant) should fail without consuming Alice's allow_once
  const errOtherWin = await mcp.handleJsonRpc({ jsonrpc: '2.0', id: 9, method: 'tools/call', params: { name: 'browser_eval', arguments: { winId: restoredBobWinId, expression: '1+1' } } }, aliceCtx);
  assert.equal(errOtherWin.result.isError, true);
  assert.match(errOtherWin.result.content[0].text, /PERMISSION_DENIED/);
  // 3) Runtime JS exception should fail without consuming allow_once
  throwEvalOnce = true;
  const errJs = await mcp.handleJsonRpc({ jsonrpc: '2.0', id: 10, method: 'tools/call', params: { name: 'browser_eval', arguments: { winId: aliceWinId, expression: 'boom()' } } }, aliceCtx);
  assert.equal(errJs.result.isError, true);
  // 4) Valid eval succeeds and consumes allow_once
  const okEval = await mcp.handleJsonRpc({ jsonrpc: '2.0', id: 11, method: 'tools/call', params: { name: 'browser_eval', arguments: { winId: aliceWinId, expression: '40+2' } } }, aliceCtx);
  assert.ok(!okEval.result.isError, okEval.result.content?.[0]?.text);
  // 5) Next eval is denied because grant is now consumed
  const deniedAfter = await mcp.handleJsonRpc({ jsonrpc: '2.0', id: 12, method: 'tools/call', params: { name: 'browser_eval', arguments: { winId: aliceWinId, expression: '40+2' } } }, aliceCtx);
  assert.equal(deniedAfter.result.isError, true);
  assert.match(deniedAfter.result.content[0].text, /PERMISSION_DENIED/);

  // P2.1: build-meta.json hash fallback (no hardcoded commit hash)
  const tmpMeta = path.join(os.tmpdir(), `panvo-build-meta-${Date.now()}.json`);
  fs.writeFileSync(tmpMeta, JSON.stringify({ gitHash: 'abc1234', builtAt: new Date().toISOString() }));
  try {
    assert.equal(readBuildMetaHash(tmpMeta), 'abc1234');
    assert.equal(getMcpGitHash({ skipGit: true, bypassCache: true, metaPath: tmpMeta }), 'abc1234');
    assert.equal(getMcpGitHash({ skipGit: true, bypassCache: true, metaPath: tmpMeta + '.missing' }), 'unknown');
  } finally {
    fs.rmSync(tmpMeta, { force: true });
  }
});

test('MCP synchronous wait takeover & eval permission: completed, cancelled, timeout (return/keep), annotations, waiting_for_user lock, and wait=false legacy', () => withNodeKeepAlive(async () => {
  const fakeStore = {
    settings: {
      mcp: { enabled: true, port: 19527, token: 'panvo_master_sync_wait_1234567890', allowEval: false },
    },
  };
  const wins = new Map();
  let nextWinId = 200;
  let currentUrl = HTTPS + 'douyin.local/login';
  let currentTitle = '抖音登录';

  const makeWc = () => ({
    isDestroyed: () => false,
    executeJavaScript: async () => ({ ok: true }),
    loadURL: async (u) => { currentUrl = u; },
    getURL: () => currentUrl,
    getTitle: () => currentTitle,
    getZoomFactor: () => 1,
    debugger: { isAttached: () => false, attach: () => {}, detach: () => {}, sendCommand: async () => ({}), on: () => {} },
    on: () => {},
    once: () => {},
    removeListener: () => {},
  });

  const mcp = createMcpManager({
    app: { getVersion: () => '1.0.2' },
    wins,
    getMainWin: () => null,
    getStore: () => fakeStore,
    saveStore: () => {},
    createWin: (url, _a, _b, _c, _d, opts = {}) => {
      const id = nextWinId++;
      currentUrl = url;
      wins.set(id, { id, aiManaged: true, aiPip: true, humanTakeover: false, url, title: currentTitle, aiPartition: opts.partition, view: { webContents: makeWc() } });
      return id;
    },
    closeWin: (id) => wins.delete(id),
    normalizeInput: s => s,
    sendState: () => {},
  });

  const clientA = mcp.addClient({ name: 'AgentA', scopes: ['read', 'interact'] });
  const clientB = mcp.addClient({ name: 'AgentB', scopes: ['read', 'interact'] });
  const ctxA = mcp.authenticateRequest({ headers: { authorization: `Bearer ${clientA.client.token}` } });
  const ctxB = mcp.authenticateRequest({ headers: { authorization: `Bearer ${clientB.client.token}` } });

  const openRes = await mcp.handleJsonRpc({
    jsonrpc: '2.0', id: 1, method: 'tools/call',
    params: { name: 'browser_open', arguments: { url: HTTPS + 'douyin.local/login', alias: 'douyin', waitForLoad: false } },
  }, ctxA);
  const winId = JSON.parse(openRes.result.content[0].text).winId;
  const winObj = wins.get(winId);

  // 1. wait=true -> completed path (user logs in, URL updates, annotation added, clicks Done)
  const completedPromise = mcp.handleJsonRpc({
    jsonrpc: '2.0', id: 2, method: 'tools/call',
    params: { name: 'browser_request_takeover', arguments: { winId, reason: '请点击获取验证码并登录', wait: true, timeoutSec: 10 } },
  }, ctxA);
  await new Promise(r => setImmediate(r));
  const pending1 = mcp.getStatus().pendingTakeovers;
  assert.equal(pending1.length, 1);

  // Multi-AI isolation while waiting: AgentB write op must fail with WINDOW_OWNED_BY_OTHER + waiting_for_user
  const otherBlocked = await mcp.handleJsonRpc({
    jsonrpc: '2.0', id: 3, method: 'tools/call',
    params: { name: 'browser_navigate', arguments: { winId, url: HTTPS + 'evil.local' } },
  }, ctxB);
  assert.equal(otherBlocked.result.isError, true);
  assert.match(otherBlocked.result.content[0].text, /WINDOW_OWNED_BY_OTHER/);
  assert.match(otherBlocked.result.content[0].text, /waiting_for_user/);

  // Simulate user finishing login + leaving an element annotation
  currentUrl = HTTPS + 'douyin.local/home';
  currentTitle = '抖音首页';
  winObj.aiPendingAnnotations = [{ selector: 'img.avatar', prompt: '转成 WebP' }];
  mcp.resolveTakeover(pending1[0].id, '登录完成', 'completed');

  const completedRes = await completedPromise;
  assert.ok(!completedRes.result.isError, completedRes.result.content?.[0]?.text);
  const completedData = JSON.parse(completedRes.result.content[0].text);
  assert.equal(completedData.status, 'completed');
  assert.equal(completedData.winId, winId);
  assert.equal(typeof completedData.durationMs, 'number');
  assert.equal(completedData.url, HTTPS + 'douyin.local/home');
  assert.equal(completedData.title, '抖音首页');
  assert.deepEqual(completedData.annotations, [{ selector: 'img.avatar', prompt: '转成 WebP' }]);
  assert.equal(winObj.humanTakeover, false);

  // 2. wait=true -> cancelled path
  const cancelPromise = mcp.handleJsonRpc({
    jsonrpc: '2.0', id: 4, method: 'tools/call',
    params: { name: 'browser_request_takeover', arguments: { winId, reason: '需要确认', wait: true, timeoutSec: 10 } },
  }, ctxA);
  await new Promise(r => setImmediate(r));
  const pending2 = mcp.getStatus().pendingTakeovers;
  assert.equal(pending2.length, 1);
  mcp.cancelTakeover(pending2[0].id, '用户取消');
  const cancelRes = await cancelPromise;
  const cancelData = JSON.parse(cancelRes.result.content[0].text);
  assert.equal(cancelData.status, 'cancelled');
  assert.equal(cancelData.winId, winId);
  assert.deepEqual(cancelData.annotations, []);
  assert.equal(winObj.humanTakeover, false);

  // 3. wait=true -> timeout with onTimeout='return' (default)
  const timeoutReturnRes = await mcp.handleJsonRpc({
    jsonrpc: '2.0', id: 5, method: 'tools/call',
    params: { name: 'browser_request_takeover', arguments: { winId, reason: '超时交还测试', wait: true, timeoutSec: 0.06, onTimeout: 'return' } },
  }, ctxA);
  const timeoutReturnData = JSON.parse(timeoutReturnRes.result.content[0].text);
  assert.equal(timeoutReturnData.status, 'timeout');
  assert.equal(timeoutReturnData.winId, winId);
  assert.equal(winObj.humanTakeover, false);

  // 4. wait=true -> timeout with onTimeout='keep'
  const timeoutKeepRes = await mcp.handleJsonRpc({
    jsonrpc: '2.0', id: 6, method: 'tools/call',
    params: { name: 'browser_request_takeover', arguments: { winId, reason: '超时保持测试', wait: true, timeoutSec: 0.06, onTimeout: 'keep' } },
  }, ctxA);
  const timeoutKeepData = JSON.parse(timeoutKeepRes.result.content[0].text);
  assert.equal(timeoutKeepData.status, 'timeout');
  assert.equal(winObj.humanTakeover, true);
  winObj.humanTakeover = false;

  // 5. wait=false (default) keeps legacy async behavior unchanged
  const asyncRes = await mcp.handleJsonRpc({
    jsonrpc: '2.0', id: 7, method: 'tools/call',
    params: { name: 'browser_request_takeover', arguments: { winId, reason: '异步兼容测试', wait: false } },
  }, ctxA);
  const asyncData = JSON.parse(asyncRes.result.content[0].text);
  assert.equal(asyncData.status, 'pending');
  assert.ok(asyncData.taskId && asyncData.takeoverId);
  mcp.resolveTakeover(asyncData.takeoverId, 'done');

  // 6. browser_request_eval_permission with wait=true (approved, denied, timeout) & wait=false
  const evalApproveP = mcp.handleJsonRpc({
    jsonrpc: '2.0', id: 8, method: 'tools/call',
    params: { name: 'browser_request_eval_permission', arguments: { winId, reason: '读取表格', mode: 'once', wait: true, timeoutSec: 10 } },
  }, ctxA);
  await new Promise(r => setImmediate(r));
  const pendingAp1 = mcp.getStatus().pendingApprovals;
  assert.equal(pendingAp1.length, 1);
  await mcp.resolveApproval(pendingAp1[0].id, 'allow_once');
  const evalApproveData = JSON.parse((await evalApproveP).result.content[0].text);
  assert.equal(evalApproveData.approved, true);
  assert.equal(evalApproveData.status, 'approved');

  const evalDenyP = mcp.handleJsonRpc({
    jsonrpc: '2.0', id: 9, method: 'tools/call',
    params: { name: 'browser_request_eval_permission', arguments: { winId, reason: '拒绝测试', wait: true, timeoutSec: 10 } },
  }, ctxA);
  await new Promise(r => setImmediate(r));
  const pendingAp2 = mcp.getStatus().pendingApprovals;
  await mcp.resolveApproval(pendingAp2[0].id, 'deny');
  const evalDenyData = JSON.parse((await evalDenyP).result.content[0].text);
  assert.equal(evalDenyData.approved, false);
  assert.equal(evalDenyData.status, 'denied');

  const evalTimeoutRes = await mcp.handleJsonRpc({
    jsonrpc: '2.0', id: 10, method: 'tools/call',
    params: { name: 'browser_request_eval_permission', arguments: { winId, reason: '超时测试', wait: true, timeoutSec: 0.06 } },
  }, ctxA);
  const evalTimeoutData = JSON.parse(evalTimeoutRes.result.content[0].text);
  assert.equal(evalTimeoutData.approved, false);
  assert.equal(evalTimeoutData.status, 'timeout');

  const evalAsyncRes = await mcp.handleJsonRpc({
    jsonrpc: '2.0', id: 11, method: 'tools/call',
    params: { name: 'browser_request_eval_permission', arguments: { winId, reason: '异步测试', wait: false } },
  }, ctxA);
  const evalAsyncData = JSON.parse(evalAsyncRes.result.content[0].text);
  assert.equal(evalAsyncData.status, 'pending');
  assert.ok(evalAsyncData.taskId && evalAsyncData.approvalId);
  await mcp.resolveApproval(evalAsyncData.approvalId, 'deny');
}));

test('MCP QA report 1 & 2 fixes: eval sync/async duration, pre-load CDP network, rename history dedupe, 45s sync timeout, open audit winId, AI cancel reason, restore alias vs URL, wait selector fallback, Electron 45 console-message', async () => {
  const vm = require('node:vm');
  const fakeStore = {
    settings: {
      mcp: {
        enabled: true,
        port: 19527,
        token: 'panvo_master_qa_fixes_1234567890ab',
        allowEval: false,
        toolPermissions: { ...LEGACY_ALLOW_PERMS },
        savedAiWindows: [],
      },
    },
  };
  const wins = new Map();
  let nextWinId = 300;
  const rendererEvents = [];
  const fakeMainWin = {
    isDestroyed: () => false,
    isFocused: () => true,
    webContents: {
      isDestroyed: () => false,
      send: (_ch, payload) => rendererEvents.push(payload),
    },
  };

  let failCdpWait = false;
  const makeQaWc = (initialUrl, deferLoad = false) => {
    let curUrl = deferLoad ? '' : initialUrl;
    let cdpAttached = false;
    let networkEnabled = false;
    const wcListeners = new Map();
    const wcOnce = new Map();
    const dbgListeners = new Map();
    const order = [];
    const emitWc = (ev, ...args) => {
      for (const fn of (wcListeners.get(ev) || [])) fn(...args);
      const o = wcOnce.get(ev) || [];
      wcOnce.delete(ev);
      for (const fn of o) fn(...args);
    };
    const emitDbg = (method, params) => {
      for (const fn of (dbgListeners.get('message') || [])) fn({}, method, params);
    };

    const h1El = { tagName: 'H1', innerText: 'Example Domain', textContent: 'Example Domain' };
    const evalDom = (code) => {
      const ctx = vm.createContext({
        document: {
          body: { innerText: 'Example Domain body' },
          documentElement: { textContent: 'Example Domain body' },
          querySelector: (sel) => {
            if (sel === 'h1') return h1El;
            if (sel.includes('[')) throw new Error('SyntaxError: invalid selector');
            return null;
          },
          querySelectorAll: () => [h1El],
        },
        String, JSON,
      });
      return vm.runInContext(code, ctx);
    };

    return {
      _order: order,
      _emitWc: emitWc,
      _emitDbg: emitDbg,
      isDestroyed: () => false,
      getURL: () => curUrl,
      getTitle: () => 'Example Domain',
      getZoomFactor: () => 1,
      setZoomFactor: () => {},
      executeJavaScript: async (code) => evalDom(code),
      loadURL: async (u) => {
        curUrl = u;
        order.push('loadURL:' + u);
        if (networkEnabled) {
          emitDbg('Network.requestWillBeSent', {
            requestId: 'req_' + order.length,
            request: { url: u, method: 'GET' },
            type: 'Document',
          });
          emitDbg('Network.responseReceived', {
            requestId: 'req_' + order.length,
            response: { status: 200, mimeType: 'text/html' },
          });
          emitDbg('Network.loadingFinished', { requestId: 'req_' + order.length, encodedDataLength: 1256 });
        }
        setImmediate(() => emitWc('did-stop-loading'));
      },
      debugger: {
        isAttached: () => cdpAttached,
        attach: () => { cdpAttached = true; order.push('debugger.attach'); },
        detach: () => { cdpAttached = false; },
        sendCommand: async (method, params) => {
          if (!curUrl) throw new Error('CDP sendCommand called on unprimed blank renderer');
          if (method === 'Network.enable') {
            networkEnabled = true;
            order.push('Network.enable');
          }
          if (method === 'Runtime.evaluate') {
            if (failCdpWait && String(params?.expression || '').includes('queryDeep')) {
              throw new Error('CDP Runtime.evaluate unavailable');
            }
            return { result: { value: evalDom(params.expression) } };
          }
          return {};
        },
        on: (ev, fn) => {
          if (!dbgListeners.has(ev)) dbgListeners.set(ev, []);
          dbgListeners.get(ev).push(fn);
        },
      },
      on: (ev, fn) => {
        if (!wcListeners.has(ev)) wcListeners.set(ev, []);
        wcListeners.get(ev).push(fn);
      },
      once: (ev, fn) => {
        if (!wcOnce.has(ev)) wcOnce.set(ev, []);
        wcOnce.get(ev).push(fn);
      },
      removeListener: () => {},
    };
  };

  let lastCreateOpts = null;
  const mcp = createMcpManager({
    app: { getVersion: () => '1.0.3' },
    wins,
    getMainWin: () => fakeMainWin,
    getStore: () => fakeStore,
    saveStore: () => {},
    createWin: (url, _a, _b, _c, _d, opts = {}) => {
      lastCreateOpts = opts;
      const id = nextWinId++;
      const wc = makeQaWc(url, !!opts.deferLoad);
      wins.set(id, { id, aiManaged: true, aiPip: true, humanTakeover: false, url, title: 'Example Domain', aiPartition: opts.partition, view: { webContents: wc } });
      return id;
    },
    closeWin: (id) => wins.delete(id),
    normalizeInput: s => s,
    sendState: () => {},
  });

  const qaClient = mcp.addClient({ name: 'QaBot', scopes: ['read', 'interact', 'network'] });
  const ctx = mcp.authenticateRequest({ headers: { authorization: `Bearer ${qaClient.client.token}` } });

  // #2 & #10: browser_open primes about:blank first (never calls CDP on empty url=''), enables CDP Network, then loads targetUrl
  const openRes = await mcp.handleJsonRpc({
    jsonrpc: '2.0', id: 1, method: 'tools/call',
    params: { name: 'browser_open', arguments: { url: HTTPS + 'example.local/', alias: 'panvo-test', waitForLoad: true } },
  }, ctx);
  assert.ok(!openRes.result.isError, openRes.result.content?.[0]?.text);
  assert.equal(lastCreateOpts?.deferLoad, true);
  const winId = JSON.parse(openRes.result.content[0].text).winId;
  const wc = wins.get(winId).view.webContents;
  const idxBlank = wc._order.indexOf('loadURL:about:blank');
  const idxNet = wc._order.indexOf('Network.enable');
  const idxTarget = wc._order.indexOf('loadURL:' + HTTPS + 'example.local/');
  assert.ok(idxBlank >= 0 && idxBlank < idxNet && idxNet < idxTarget, `expected about:blank -> Network.enable -> targetUrl, got ${JSON.stringify(wc._order)}`);

  const netRes = await mcp.handleJsonRpc({
    jsonrpc: '2.0', id: 2, method: 'tools/call',
    params: { name: 'browser_get_network', arguments: { winId } },
  }, ctx);
  const netData = JSON.parse(netRes.result.content[0].text);
  assert.ok(netData.count >= 1, 'initial navigation request captured in browser_get_network');
  assert.equal(netData.requests[0].url, HTTPS + 'example.local/');

  // #5: browser_open audit log has numeric winId & alias populated (not null)
  const openAudit = mcp.getAuditLogs({ clientId: ctx.clientId }).find(l => l.tool === 'browser_open');
  assert.ok(openAudit, 'browser_open audit entry exists');
  assert.equal(openAudit.winId, winId);
  assert.equal(openAudit.alias, 'panvo-test');

  // #9: browser_get_logs captures Electron 45 object-style console-message events & maps info under level:'log'
  wc._emitWc('console-message', { level: 'info', message: 'hello from console.log', lineNumber: 12, sourceId: HTTPS + 'example.local/app.js' });
  wc._emitWc('console-message', { level: 'warning', message: 'warn msg', lineNumber: 20, sourceId: HTTPS + 'example.local/app.js' });
  const allLogs = JSON.parse((await mcp.handleJsonRpc({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'browser_get_logs', arguments: { winId } } }, ctx)).result.content[0].text);
  assert.equal(allLogs.count, 2);
  assert.equal(allLogs.logs[0].message, 'hello from console.log');
  assert.equal(allLogs.logs[0].line, 12);
  const logOnly = JSON.parse((await mcp.handleJsonRpc({ jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'browser_get_logs', arguments: { winId, level: 'log' } } }, ctx)).result.content[0].text);
  assert.equal(logOnly.count, 1);
  assert.equal(logOnly.logs[0].message, 'hello from console.log');

  // #8: browser_wait selector succeeds via CDP, falls back to executeJavaScript when CDP throws, and fails fast on invalid selector
  const waitCdp = await mcp.handleJsonRpc({ jsonrpc: '2.0', id: 5, method: 'tools/call', params: { name: 'browser_wait', arguments: { winId, selector: 'h1', timeoutMs: 2000 } } }, ctx);
  assert.ok(!waitCdp.result.isError, waitCdp.result.content?.[0]?.text);
  assert.equal(JSON.parse(waitCdp.result.content[0].text).matched, true);

  failCdpWait = true;
  const waitFallback = await mcp.handleJsonRpc({ jsonrpc: '2.0', id: 6, method: 'tools/call', params: { name: 'browser_wait', arguments: { winId, selector: 'h1', timeoutMs: 2000 } } }, ctx);
  failCdpWait = false;
  assert.ok(!waitFallback.result.isError, waitFallback.result.content?.[0]?.text);
  assert.equal(JSON.parse(waitFallback.result.content[0].text).matched, true);

  const waitInvalid = await mcp.handleJsonRpc({ jsonrpc: '2.0', id: 7, method: 'tools/call', params: { name: 'browser_wait', arguments: { winId, selector: 'div[bad', timeoutMs: 2000 } } }, ctx);
  assert.equal(waitInvalid.result.isError, true);
  assert.match(waitInvalid.result.content[0].text, /Invalid CSS selector/);

  // #1: eval permission sync returns actual user choice (once -> allow_timed 300s), async once returns durationSec: null
  const evAsyncOnce = JSON.parse((await mcp.handleJsonRpc({
    jsonrpc: '2.0', id: 8, method: 'tools/call',
    params: { name: 'browser_request_eval_permission', arguments: { winId, reason: 'async once', mode: 'once', wait: false } },
  }, ctx)).result.content[0].text);
  assert.equal(evAsyncOnce.mode, 'once');
  assert.equal(evAsyncOnce.durationSec, null);
  // #6: AI cancelling pending eval approval marks status='cancelled' & error='Cancelled by AI client.'
  const evCancel = JSON.parse((await mcp.handleJsonRpc({
    jsonrpc: '2.0', id: 9, method: 'tools/call',
    params: { name: 'browser_task_cancel', arguments: { taskId: evAsyncOnce.taskId } },
  }, ctx)).result.content[0].text);
  assert.equal(evCancel.status, 'cancelled');
  assert.equal(evCancel.error, 'Cancelled by AI client.');

  const evSyncPromise = mcp.handleJsonRpc({
    jsonrpc: '2.0', id: 10, method: 'tools/call',
    params: { name: 'browser_request_eval_permission', arguments: { winId, reason: 'sync once upgraded to timed', mode: 'once', wait: true, timeoutSec: 10 } },
  }, ctx);
  await new Promise(r => setImmediate(r));
  const pendingEv = mcp.getStatus().pendingApprovals[0];
  await mcp.resolveApproval(pendingEv.id, 'allow_timed', { durationSec: 300 });
  const evSyncData = JSON.parse((await evSyncPromise).result.content[0].text);
  assert.equal(evSyncData.approved, true);
  assert.equal(evSyncData.mode, 'timed');
  assert.equal(evSyncData.durationSec, 300);

  // #4 & #6: omitted timeoutSec in sync takeover defaults to 45s; AI cancel distinguishes from user cancel
  const tkSyncP = mcp.handleJsonRpc({
    jsonrpc: '2.0', id: 11, method: 'tools/call',
    params: { name: 'browser_request_takeover', arguments: { winId, reason: 'default 45s test', wait: true } },
  }, ctx);
  await new Promise(r => setImmediate(r));
  const tkReqEvt = [...rendererEvents].reverse().find(e => e.type === 'takeover-requested');
  assert.equal(tkReqEvt?.timeoutSec, 45);
  const pendingTk = mcp.getStatus().pendingTakeovers[0];
  const tkCancelRes = JSON.parse((await mcp.handleJsonRpc({
    jsonrpc: '2.0', id: 12, method: 'tools/call',
    params: { name: 'browser_task_cancel', arguments: { taskId: pendingTk.taskId } },
  }, ctx)).result.content[0].text);
  assert.equal(tkCancelRes.status, 'cancelled');
  assert.equal(tkCancelRes.error, 'Cancelled by AI client.');
  const tkSyncOut = JSON.parse((await tkSyncP).result.content[0].text);
  assert.equal(tkSyncOut.status, 'cancelled');

  // #3: browser_rename_window prunes old alias from savedAiWindows
  await mcp.handleJsonRpc({
    jsonrpc: '2.0', id: 13, method: 'tools/call',
    params: { name: 'browser_rename_window', arguments: { winId: 'panvo-test', alias: 'panvo-demo' } },
  }, ctx);
  assert.ok(!fakeStore.settings.mcp.savedAiWindows.some(w => w.alias === 'panvo-test'), 'old alias removed from savedAiWindows');
  assert.ok(fakeStore.settings.mcp.savedAiWindows.some(w => w.alias === 'panvo-demo'), 'new alias present in savedAiWindows');

  // #7: browser_restore_windows by alias restores closed alias even when another open window has the exact same URL
  await mcp.handleJsonRpc({ jsonrpc: '2.0', id: 14, method: 'tools/call', params: { name: 'browser_close', arguments: { winId: 'panvo-demo' } } }, ctx);
  await mcp.handleJsonRpc({
    jsonrpc: '2.0', id: 15, method: 'tools/call',
    params: { name: 'browser_open', arguments: { url: HTTPS + 'example.local/', alias: 'other-same-url', waitForLoad: false } },
  }, ctx);
  const restoreAliasRes = JSON.parse((await mcp.handleJsonRpc({
    jsonrpc: '2.0', id: 16, method: 'tools/call',
    params: { name: 'browser_restore_windows', arguments: { aliases: ['panvo-demo'] } },
  }, ctx)).result.content[0].text);
  assert.equal(restoreAliasRes.restoredCount, 1);
  assert.equal(restoreAliasRes.windows[0].alias, 'panvo-demo');
});

test('MCP destroyed-window guard: closing window mid-await during browser_open never touches destroyed webContents/debugger', async () => {
  const fakeStore = { settings: { mcp: { enabled: true, port: 19527, token: 'panvo_master_destroy_guard_123456', allowEval: false, savedAiWindows: [] } } };
  const wins = new Map();
  let destroyed = false;
  let touchedAfterDestroy = false;
  let resolvePrime = null;

  const wc = {
    isDestroyed: () => destroyed,
    getURL: () => '',
    getTitle: () => '',
    loadURL: async (u) => {
      if (destroyed) { touchedAfterDestroy = true; throw new Error('UAF loadURL'); }
      if (u === 'about:blank') {
        await new Promise(r => { resolvePrime = r; });
        return;
      }
      touchedAfterDestroy = true;
    },
    debugger: {
      isAttached: () => false,
      attach: () => { if (destroyed) touchedAfterDestroy = true; },
      sendCommand: async () => { if (destroyed) touchedAfterDestroy = true; return {}; },
      on: () => {},
    },
    on: () => {},
    once: () => {},
    removeListener: () => {},
  };

  const mcp = createMcpManager({
    app: { getVersion: () => '1.0.3' },
    wins,
    getMainWin: () => null,
    getStore: () => fakeStore,
    saveStore: () => {},
    createWin: (url, _a, _b, _c, _d, opts = {}) => {
      wins.set(401, { id: 401, aiManaged: true, aiPip: true, humanTakeover: false, url, title: '', aiPartition: opts.partition, view: { webContents: wc } });
      return 401;
    },
    closeWin: (id) => { destroyed = true; wins.delete(id); },
    normalizeInput: s => s,
    sendState: () => {},
  });

  const c = mcp.addClient({ name: 'CrashGuardBot', scopes: ['read', 'interact'] });
  const ctx = mcp.authenticateRequest({ headers: { authorization: `Bearer ${c.client.token}` } });

  const openP = mcp.handleJsonRpc({
    jsonrpc: '2.0', id: 1, method: 'tools/call',
    params: { name: 'browser_open', arguments: { url: HTTPS + 'example.local/', alias: 'mid-close', waitForLoad: true } },
  }, ctx);

  await new Promise(r => setImmediate(r));
  assert.equal(typeof resolvePrime, 'function', 'browser_open awaiting about:blank prime');

  destroyed = true;
  wins.delete(401);
  resolvePrime();

  const res = await openP;
  assert.equal(res.result.isError, true);
  assert.match(res.result.content[0].text, /closed while initializing/i);
  assert.equal(touchedAfterDestroy, false, 'must not call debugger or loadURL after window destruction');
});

test('mcp: error page uses logical URL in savedAiWindows/snapshot/screenshot and browser_open cleans up orphan on load fail with audit winId/alias', async () => {
  const { createMcpManager } = require('../src/main/mcp');
  const store = { settings: { mcp: { enabled: false, port: 0, token: 'tok_err_test', toolPermissions: { ...LEGACY_ALLOW_PERMS } } } };
  const wins = new Map();
  let nextId = 500;
  const closedIds = [];

  const makeMockWin = (id, url, failLoad = false) => {
    let curUrl = url || 'about:blank';
    const listeners = new Map();
    const emit = (ev, ...args) => { for (const fn of (listeners.get(ev) || [])) fn(...args); };
    const wc = {
      id,
      isDestroyed: () => !wins.has(id),
      getURL: () => curUrl,
      getTitle: () => 'Page',
      getZoomFactor: () => 1,
      setZoomFactor: () => {},
      loadURL: async (u) => {
        if (failLoad) {
          curUrl = 'data:text/html;charset=utf-8,' + encodeURIComponent('<h1>Error</h1>');
          setImmediate(() => emit('did-fail-load', {}, -105, 'ERR_NAME_NOT_RESOLVED', u, true));
          return;
        }
        curUrl = u;
        setImmediate(() => emit('did-finish-load'));
      },
      executeJavaScript: async (code) => {
        if (String(code).includes('innerWidth')) return { width: 1024, height: 768, devicePixelRatio: 1 };
        return { url: wc.getURL(), title: 'Error Page', elements: [], treeText: 'root', text: 'err' };
      },
      on: (ev, fn) => { if (!listeners.has(ev)) listeners.set(ev, []); listeners.get(ev).push(fn); },
      once: (ev, fn) => {
        const wrap = (...a) => {
          listeners.set(ev, (listeners.get(ev) || []).filter(x => x !== wrap));
          fn(...a);
        };
        if (!listeners.has(ev)) listeners.set(ev, []);
        listeners.get(ev).push(wrap);
      },
      removeListener: (ev, fn) => { listeners.set(ev, (listeners.get(ev) || []).filter(x => x !== fn)); },
      debugger: {
        isAttached: () => true,
        attach: () => {},
        detach: () => {},
        on: () => {},
        sendCommand: async (m) => {
          if (m === 'Page.captureScreenshot') return { data: Buffer.from([1, 2, 3]).toString('base64') };
          if (m === 'Accessibility.getFullAXTree') return { nodes: [] };
          return {};
        },
      },
    };
    const t = { id, aiManaged: true, aiPip: true, url: url || 'about:blank', failedUrl: '', title: 'Page', view: { webContents: wc } };
    wins.set(id, t);
    return t;
  };

  const mcp = createMcpManager({
    getStore: () => store,
    saveStore: () => {},
    wins,
    getMainWin: () => null,
    createWin: (u) => {
      const id = ++nextId;
      makeMockWin(id, u, u.includes('unreachable.invalid'));
      return id;
    },
    closeWin: (id) => { closedIds.push(id); wins.delete(id); },
    normalizeInput: s => s,
    sendState: () => {},
  });

  const c = mcp.addClient({ name: 'AuditBot', scopes: ['read', 'interact'] });
  const ctx = mcp.authenticateRequest({ headers: { authorization: `Bearer ${c.client.token}` } });

  // 1) browser_open load failure should close orphan window & record winId/alias in audit log
  const failRes = await mcp.handleJsonRpc({
    jsonrpc: '2.0', id: 1, method: 'tools/call',
    params: { name: 'browser_open', arguments: { url: HTTPS + 'unreachable.invalid/', alias: 'dead-site', waitForLoad: true } },
  }, ctx);
  assert.equal(failRes.result.isError, true);
  assert.equal(wins.size, 0, 'failed browser_open must not leave orphan window');
  assert.equal(closedIds.length, 1, 'failed browser_open must call closeWin');
  const logs = mcp.getAuditLogs({ tool: 'browser_open' });
  const failLog = logs[logs.length - 1];
  assert.equal(failLog.status, 'error');
  assert.equal(failLog.winId, closedIds[0], 'audit log must record created winId on error');
  assert.equal(failLog.alias, 'dead-site', 'audit log must record alias on error');

  // 2) Window currently showing data:text/html error page must expose logical failedUrl in snapshot/screenshot/savedAiWindows
  const errWin = makeMockWin(601, HTTPS + 'offline.example/');
  errWin.aiOwnerClientId = c.client.clientId;
  errWin.aiOwnerClientName = c.client.name;
  errWin.aiAlias = 'offline-tab';
  errWin.failedUrl = HTTPS + 'offline.example/dashboard';
  errWin.view.webContents.getURL = () => 'data:text/html;charset=utf-8,' + encodeURIComponent('<h1>Offline</h1>');

  const snapRes = await mcp.handleJsonRpc({
    jsonrpc: '2.0', id: 2, method: 'tools/call',
    params: { name: 'browser_snapshot', arguments: { winId: 601 } },
  }, ctx);
  const snapJson = JSON.parse(snapRes.result.content[0].text);
  assert.equal(snapJson.url, HTTPS + 'offline.example/dashboard');

  const shotRes = await mcp.handleJsonRpc({
    jsonrpc: '2.0', id: 3, method: 'tools/call',
    params: { name: 'browser_screenshot', arguments: { winId: 601 } },
  }, ctx);
  const shotJson = JSON.parse(shotRes.result.content[1].text);
  assert.equal(shotJson.url, HTTPS + 'offline.example/dashboard');

  await mcp.handleJsonRpc({
    jsonrpc: '2.0', id: 4, method: 'tools/call',
    params: { name: 'browser_close', arguments: { winId: 601 } },
  }, ctx);
  const saved = store.settings.mcp.savedAiWindows || [];
  const savedRec = saved.find(x => x.alias === 'offline-tab');
  assert.ok(savedRec, 'closed error-page window should be saved');
  assert.equal(savedRec.url, HTTPS + 'offline.example/dashboard', 'savedAiWindows must store logical URL, not data:text/html');
});

test('MCP 3-state tool permissions: deny, ask (allow_once/deny/allow_always), resetToolPermissions, and allowEval sync', () => withNodeKeepAlive(async () => {
  let mcp = null;
  try {
    const fakeStore = {
      settings: {
        mcp: {
          enabled: false,
          port: 19527,
          token: 'panvo_master_perm_test_1234567890',
          allowEval: false,
        },
      },
    };
    const wins = new Map();
    const rendererEvents = [];
    const fakeMainWin = {
      isDestroyed: () => false,
      isFocused: () => true,
      webContents: {
        isDestroyed: () => false,
        send: (_ch, payload) => rendererEvents.push(payload),
      },
    };
    const closedIds = [];
    wins.set(701, {
      id: 701,
      aiManaged: true,
      aiPip: false,
      humanTakeover: false,
      url: HTTPS + 'perm.local',
      title: 'Perm Test',
      view: {
        webContents: {
          isDestroyed: () => false,
          getURL: () => HTTPS + 'perm.local',
          getTitle: () => 'Perm Test',
          executeJavaScript: async () => 2,
          debugger: {
            isAttached: () => false,
            attach: () => {},
            sendCommand: async () => ({ result: { value: 2 } }),
            on: () => {},
          },
          on: () => {},
          once: () => {},
        },
      },
    });

    let saveCount = 0;
    mcp = createMcpManager({
      app: { getVersion: () => '1.0.7' },
      wins,
      getMainWin: () => fakeMainWin,
      getStore: () => fakeStore,
      saveStore: () => { saveCount += 1; },
      createWin: () => { throw new Error('not needed'); },
      closeWin: (id) => { closedIds.push(id); wins.delete(id); },
      normalizeInput: s => s,
      sendState: () => {},
    });

    const masterCtx = mcp.authenticateRequest({ headers: { authorization: `Bearer ${fakeStore.settings.mcp.token}` } });

    // 1. Default status exposes toolPermissions, defaultToolPermissions, and 7 toolPermissionGroups (including local)
    const st0 = mcp.getStatus();
    assert.equal(st0.toolPermissionGroups.length, 7);
    assert.equal(st0.toolPermissions.browser_eval, 'deny');
    assert.equal(st0.toolPermissions.local_run_shell, 'deny');
    assert.equal(st0.toolPermissions.local_run_code, 'deny');
    assert.equal(st0.toolPermissions.local_workspace_file, 'deny');
    assert.equal(st0.toolPermissions.browser_close, 'ask');
    assert.equal(st0.toolPermissions.browser_list_windows, 'allow');
    assert.equal(st0.toolPermissions.ai_download_file, 'ask');

    // 2. Setting a tool to 'deny' blocks immediately with TOOL_DISABLED
    await mcp.updateConfig({ toolPermissions: { browser_list_windows: 'deny' } });
    const deniedList = await mcp.handleJsonRpc({
      jsonrpc: '2.0', id: 1, method: 'tools/call',
      params: { name: 'browser_list_windows', arguments: {} },
    }, masterCtx);
    assert.equal(deniedList.result.isError, true);
    assert.match(deniedList.result.content[0].text, /TOOL_DISABLED/);

    // 3. 'ask' tool -> deny throws TOOL_PERMISSION_DENIED
    const askDenyP = mcp.handleJsonRpc({
      jsonrpc: '2.0', id: 2, method: 'tools/call',
      params: { name: 'browser_list_windows', arguments: {} },
    }, masterCtx);
    // Switch to 'ask' first
    await askDenyP;
    await mcp.updateConfig({ toolPermissions: { browser_list_windows: 'ask' } });

    const askDenyP2 = mcp.handleJsonRpc({
      jsonrpc: '2.0', id: 3, method: 'tools/call',
      params: { name: 'browser_list_windows', arguments: {} },
    }, masterCtx);
    await new Promise(r => setImmediate(r));
    const reqEvt1 = [...rendererEvents].reverse().find(e => e.type === 'tool-permission-requested');
    assert.ok(reqEvt1 && reqEvt1.toolName === 'browser_list_windows');
    await mcp.resolveApproval(reqEvt1.id, 'deny');
    const askDenyRes = await askDenyP2;
    assert.equal(askDenyRes.result.isError, true);
    assert.match(askDenyRes.result.content[0].text, /TOOL_PERMISSION_DENIED/);
    assert.equal(mcp.getStatus().toolPermissions.browser_list_windows, 'ask');

    // 4. 'ask' tool -> allow_once succeeds without changing stored permission
    const askOnceP = mcp.handleJsonRpc({
      jsonrpc: '2.0', id: 4, method: 'tools/call',
      params: { name: 'browser_list_windows', arguments: {} },
    }, masterCtx);
    await new Promise(r => setImmediate(r));
    const apOnce = mcp.getStatus().pendingApprovals[0];
    assert.ok(apOnce);
    await mcp.resolveApproval(apOnce.id, 'allow_once');
    const askOnceRes = await askOnceP;
    assert.ok(!askOnceRes.result.isError, askOnceRes.result.content?.[0]?.text);
    assert.equal(mcp.getStatus().toolPermissions.browser_list_windows, 'ask');

    // 5. 'ask' tool -> allow_always grants session-scoped approval without mutating stored 'ask' setting
    const askAlwaysP = mcp.handleJsonRpc({
      jsonrpc: '2.0', id: 5, method: 'tools/call',
      params: { name: 'browser_list_windows', arguments: {} },
    }, masterCtx);
    await new Promise(r => setImmediate(r));
    const apAlways = mcp.getStatus().pendingApprovals[0];
    assert.ok(apAlways);
    await mcp.resolveApproval(apAlways.id, 'allow_always');
    const askAlwaysRes = await askAlwaysP;
    assert.ok(!askAlwaysRes.result.isError, askAlwaysRes.result.content?.[0]?.text);
    assert.equal(mcp.getStatus().toolPermissions.browser_list_windows, 'ask');
    // Subsequent call in the same session succeeds without prompting
    const askAlwaysFollowup = await mcp.handleJsonRpc({
      jsonrpc: '2.0', id: 501, method: 'tools/call',
      params: { name: 'browser_list_windows', arguments: {} },
    }, masterCtx);
    assert.ok(!askAlwaysFollowup.result.isError, askAlwaysFollowup.result.content?.[0]?.text);
    assert.equal(mcp.getStatus().pendingApprovals.length, 0);

    // 6. allowEval <-> toolPermissions.browser_eval bidirectional sync
    await mcp.updateConfig({ allowEval: true });
    assert.equal(mcp.getStatus().allowEval, true);
    assert.equal(mcp.getStatus().toolPermissions.browser_eval, 'allow');

    await mcp.updateConfig({ toolPermissions: { browser_eval: 'deny' } });
    assert.equal(mcp.getStatus().allowEval, false);
    assert.equal(mcp.getStatus().toolPermissions.browser_eval, 'deny');

    // 7. resetToolPermissions restores defaults and sets allowEval=false
    await mcp.updateConfig({ allowEval: true, toolPermissions: { browser_close: 'allow' } });
    await mcp.updateConfig({ resetToolPermissions: true });
    const stReset = mcp.getStatus();
    assert.equal(stReset.allowEval, false);
    assert.equal(stReset.toolPermissions.browser_eval, 'deny');
    assert.equal(stReset.toolPermissions.browser_close, 'ask');
    assert.equal(stReset.toolPermissions.browser_list_windows, 'allow');
  } finally {
    await mcp?.stop?.().catch?.(() => {});
  }
}));

test('MCP P0 SPA optimizations: scoped/modal snapshot, partial ref merge, diff skips innerText, AX timeout fallback, browser_batch & pageChanges', async () => {
  const { captureAxSnapshot } = require('../src/main/mcp-ax');

  const fakeStore = {
    settings: {
      mcp: {
        enabled: true,
        port: 19527,
        token: 'panvo_master_p0_spa_1234567890ab',
        allowEval: false,
        toolPermissions: { ...LEGACY_ALLOW_PERMS },
      },
    },
  };
  const wins = new Map();
  let curUrl = HTTPS + 'creator.douyin.local/publish';
  let innerTextCalls = 0;
  let modalVisible = false;
  let insertedTexts = [];
  let clickedCoords = [];

  const wc = {
    isDestroyed: () => false,
    getURL: () => curUrl,
    getTitle: () => '抖音创作者服务平台',
    getZoomFactor: () => 1,
    executeJavaScript: async (code) => {
      const s = String(code || '');
      if (s.includes('document.body?.innerText')) {
        innerTextCalls += 1;
        return 'Douyin full body text';
      }
      if (s.includes('hasModal')) {
        return modalVisible ? { hasModal: true, modalLabel: '选择作品封面' } : { hasModal: false, modalLabel: '' };
      }
      if (s.includes('__panvoDomRefs') && s.includes('scopeNotFound')) {
        const isModal = modalVisible && !s.includes('const reqSelector = "#main"');
        const baseIdx = (s.match(/let idx = (\d+);/) || [, '0'])[1];
        const start = Number(baseIdx);
        const makeRef = (n) => `e${start + n}`;
        const els = isModal
          ? [
              { ref: makeRef(1), domRefId: makeRef(1), role: 'button', name: '确认封面', value: '', selector: '.modal button.ok' },
              { ref: makeRef(2), domRefId: makeRef(2), role: 'button', name: '发布', value: '', selector: '.modal button.pub' },
            ]
          : [
              { ref: makeRef(1), domRefId: makeRef(1), role: 'textbox', name: '作品标题', value: '', selector: 'input.title' },
              { ref: makeRef(2), domRefId: makeRef(2), role: 'textbox', name: '作品描述', value: '', selector: 'textarea.desc' },
              { ref: makeRef(3), domRefId: makeRef(3), role: 'button', name: '添加封面', value: '', selector: 'button.cover' },
            ];
        return {
          title: '抖音创作者服务平台',
          url: curUrl,
          elements: els,
          treeText: els.map(e => `[${e.ref}] ${e.role} "${e.name}"`).join('\n'),
          text: '',
          scopedToModal: isModal,
          modalLabel: isModal ? '选择作品封面' : '',
          scope: isModal ? 'modal' : (s.includes('const viewportOnly = true') ? 'viewport' : 'full'),
          scopeNotFound: false,
          lastRefIndex: start + els.length,
        };
      }
      if (s.includes('__panvoDomRefs') && s.includes('getBoundingClientRect')) {
        return { x: 180, y: 240, rect: { x: 160, y: 220, w: 40, h: 40 } };
      }
      if (s.includes('__panvoDomRefs') && s.includes('el.focus')) {
        return { ok: true };
      }
      return { ok: true };
    },
    debugger: {
      isAttached: () => true,
      attach: () => {},
      sendCommand: async (method, params) => {
        if (method === 'Accessibility.getFullAXTree') {
          return {
            nodes: [
              { nodeId: '1', role: { value: 'RootWebArea' }, name: { value: 'Douyin' }, childIds: ['2', '3'] },
              { nodeId: '2', role: { value: 'heading' }, name: { value: '发布作品' }, backendDOMNodeId: 101, childIds: [] },
              { nodeId: '3', role: { value: 'button' }, name: { value: '上传视频' }, backendDOMNodeId: 102, childIds: [] },
            ],
          };
        }
        if (method === 'DOM.getBoxModel') {
          return { model: { content: [100, 100, 200, 100, 200, 140, 100, 140] } };
        }
        if (method === 'Input.dispatchMouseEvent' && params?.type === 'mousePressed') {
          clickedCoords.push({ x: params.x, y: params.y });
        }
        if (method === 'Input.insertText') {
          insertedTexts.push(params.text);
        }
        return {};
      },
      on: () => {},
    },
    on: () => {},
    once: () => {},
    removeListener: () => {},
  };

  wins.set(801, {
    id: 801,
    aiManaged: true,
    aiPip: true,
    humanTakeover: false,
    url: curUrl,
    title: '抖音创作者服务平台',
    view: { webContents: wc },
  });

  const mcp = createMcpManager({
    app: { getVersion: () => '1.0.8' },
    wins,
    getMainWin: () => null,
    getStore: () => fakeStore,
    saveStore: () => {},
    createWin: () => { throw new Error('not needed'); },
    closeWin: () => {},
    normalizeInput: s => s,
    sendState: () => {},
  });
  const masterCtx = mcp.authenticateRequest({ headers: { authorization: `Bearer ${fakeStore.settings.mcp.token}` } });

  // 1. Full AX snapshot with interactiveOnly=true skips non-interactive heading and emits e1
  const fullSnap = JSON.parse((await mcp.handleJsonRpc({
    jsonrpc: '2.0', id: 1, method: 'tools/call',
    params: { name: 'browser_snapshot', arguments: { winId: 801, interactiveOnly: true } },
  }, masterCtx)).result.content[0].text);
  assert.equal(fullSnap.source, 'cdp-ax');
  assert.equal(fullSnap.elementCount, 1);
  assert.match(fullSnap.tree, /button "上传视频" \[ref=e1\]/);
  assert.ok(!fullSnap.tree.includes('发布作品'));
  assert.equal(innerTextCalls, 1);

  // 2. diff=true skips expensive full-page innerText extraction
  const diffSnap = JSON.parse((await mcp.handleJsonRpc({
    jsonrpc: '2.0', id: 2, method: 'tools/call',
    params: { name: 'browser_snapshot', arguments: { winId: 801, diff: true, interactiveOnly: true } },
  }, masterCtx)).result.content[0].text);
  assert.equal(diffSnap.diff.hasPrevious, true);
  assert.equal(innerTextCalls, 1, 'diff=true must skip document.body.innerText');

  // 3. viewportOnly=true routes directly to fast DOM channel and merges new refs without overwriting e1
  const vpSnap = JSON.parse((await mcp.handleJsonRpc({
    jsonrpc: '2.0', id: 3, method: 'tools/call',
    params: { name: 'browser_snapshot', arguments: { winId: 801, viewportOnly: true } },
  }, masterCtx)).result.content[0].text);
  assert.equal(vpSnap.source, 'dom-fast');
  assert.equal(vpSnap.scope, 'viewport');
  assert.match(vpSnap.tree, /textbox "作品标题" \[ref=e2\]/);
  assert.match(vpSnap.tree, /button "添加封面" \[ref=e4\]/);

  // 4. Visible modal auto-focuses without selector, preserves prior e1 ref, and browser_click returns pageChanges.modalOpen
  modalVisible = true;
  const modalSnap = JSON.parse((await mcp.handleJsonRpc({
    jsonrpc: '2.0', id: 4, method: 'tools/call',
    params: { name: 'browser_snapshot', arguments: { winId: 801 } },
  }, masterCtx)).result.content[0].text);
  assert.equal(modalSnap.source, 'dom-fast');
  assert.equal(modalSnap.scopedToModal, true);
  assert.equal(modalSnap.modalLabel, '选择作品封面');
  assert.match(modalSnap.tree, /button "确认封面" \[ref=e5\]/);
  assert.match(modalSnap.tree, /button "发布" \[ref=e6\]/);

  const clickOldRef = JSON.parse((await mcp.handleJsonRpc({
    jsonrpc: '2.0', id: 5, method: 'tools/call',
    params: { name: 'browser_click', arguments: { winId: 801, ref: 'e1' } },
  }, masterCtx)).result.content[0].text);
  assert.equal(clickOldRef.clicked, true);
  assert.equal(clickOldRef.pageChanges.urlChanged, false);
  assert.equal(clickOldRef.pageChanges.modalOpen, true);
  assert.equal(clickOldRef.pageChanges.modalLabel, '选择作品封面');

  // 5. browser_batch executes type + paste + wait + snapshotAfter in one call, and pauses on dangerous click ('发布')
  const batchOk = JSON.parse((await mcp.handleJsonRpc({
    jsonrpc: '2.0', id: 6, method: 'tools/call',
    params: {
      name: 'browser_batch',
      arguments: {
        winId: 801,
        steps: [
          { action: 'type', ref: 'e2', text: '测试标题' },
          { action: 'paste', ref: 'e3', text: '长文案正文内容' },
          { action: 'wait', ms: 10 },
        ],
        snapshotAfter: true,
        snapshotOptions: { viewportOnly: true },
      },
    },
  }, masterCtx)).result.content[0].text);
  assert.equal(batchOk.ok, true);
  assert.equal(batchOk.completedCount, 3);
  assert.deepEqual(insertedTexts, ['测试标题', '长文案正文内容']);
  assert.ok(batchOk.snapshot && batchOk.snapshot.source === 'dom-fast');
  assert.equal(batchOk.pageChanges.modalOpen, true);

  const batchDanger = JSON.parse((await mcp.handleJsonRpc({
    jsonrpc: '2.0', id: 7, method: 'tools/call',
    params: {
      name: 'browser_batch',
      arguments: {
        winId: 801,
        steps: [
          { action: 'wait', ms: 5 },
          { action: 'click', ref: 'e6' },
        ],
      },
    },
  }, masterCtx)).result.content[0].text);
  assert.equal(batchDanger.requiresConfirmation, true);
  assert.equal(batchDanger.pausedAtStepIndex, 1);
  assert.equal(batchDanger.completedCount, 1);
  await mcp.resolveApproval(batchDanger.approvalId, 'deny');

  // 6. captureAxSnapshot races Accessibility.getFullAXTree against axTimeoutMs and falls back to DOM cleanly
  modalVisible = false;
  await withNodeKeepAlive(async () => {
    const timedOut = await captureAxSnapshot(wc, () => new Promise(() => {}), { axTimeoutMs: 500, focusModal: false });
    assert.equal(timedOut.source, 'dom-fallback');
    assert.ok(timedOut.elements.length > 0);
  });
});

test('MCP P1 SPA optimizations: DOM epoch cache, fast query search, toast/domChanged pageChanges, and semantic stale-ref auto-heal', async () => {
  const fakeStore = {
    settings: {
      mcp: {
        enabled: true,
        port: 19527,
        token: 'panvo_master_p1_spa_1234567890ab',
        allowEval: false,
        toolPermissions: { ...LEGACY_ALLOW_PERMS },
      },
    },
  };
  const wins = new Map();
  const curUrl = HTTPS + 'creator.douyin.local/publish';
  let epoch = 1;
  let axCalls = 0;
  let toastList = [];
  let failCdpBox = false;

  const wc = {
    isDestroyed: () => false,
    getURL: () => curUrl,
    getTitle: () => '抖音创作者服务平台',
    getZoomFactor: () => 1,
    executeJavaScript: async (code) => {
      const s = String(code || '');
      if (s.includes('__panvoEpochProbe')) {
        return { __panvoEpochProbe: true, epoch, scrollY: 0, modalSig: '0' };
      }
      if (s.includes('__panvoProbe')) {
        return { __panvoProbe: true, hasModal: false, modalLabel: '', toasts: toastList, epoch };
      }
      if (s.includes('__panvoHealed')) {
        return { __panvoHealed: true, bindKey: 'heal_e1', focused: false, x: 320, y: 410 };
      }
      if (s.includes('queryTokens') && s.includes('scopeNotFound')) {
        return {
          title: '抖音创作者服务平台',
          url: curUrl,
          elements: [
            { domRefId: 'q_0', role: 'button', name: '选择封面', selector: 'button.cover' },
          ],
          text: '',
          scopedToModal: false,
          modalLabel: '',
        };
      }
      if (s.includes('document.body?.innerText')) return 'Douyin body';
      return null;
    },
    debugger: {
      isAttached: () => true,
      attach: () => {},
      sendCommand: async (method, params) => {
        if (method === 'Accessibility.getFullAXTree') {
          axCalls += 1;
          return {
            nodes: [
              { nodeId: '1', role: { value: 'RootWebArea' }, name: { value: 'Douyin' }, childIds: ['2'] },
              { nodeId: '2', role: { value: 'button' }, name: { value: '存草稿' }, backendDOMNodeId: 201, childIds: [] },
            ],
          };
        }
        if (method === 'DOM.getBoxModel' || method === 'DOM.resolveNode') {
          if (failCdpBox) throw new Error('Node with given id does not belong to the document');
          return { model: { content: [100, 100, 200, 100, 200, 140, 100, 140] } };
        }
        if (method === 'Input.dispatchMouseEvent' && params?.type === 'mousePressed') {
          epoch += 1;
          toastList = ['保存草稿成功'];
        }
        return {};
      },
      on: () => {},
    },
    on: () => {},
    once: () => {},
    removeListener: () => {},
  };

  wins.set(802, {
    id: 802,
    aiManaged: true,
    aiPip: true,
    humanTakeover: false,
    url: curUrl,
    title: '抖音创作者服务平台',
    view: { webContents: wc },
  });

  const mcp = createMcpManager({
    app: { getVersion: () => '1.0.9' },
    wins,
    getMainWin: () => null,
    getStore: () => fakeStore,
    saveStore: () => {},
    createWin: () => { throw new Error('not needed'); },
    closeWin: () => {},
    normalizeInput: s => s,
    sendState: () => {},
  });
  const masterCtx = mcp.authenticateRequest({ headers: { authorization: `Bearer ${fakeStore.settings.mcp.token}` } });

  // 1. Initial full snapshot populates domEpoch=1; immediate diff=true hits cache with zero extra AX calls
  const s1 = JSON.parse((await mcp.handleJsonRpc({
    jsonrpc: '2.0', id: 1, method: 'tools/call',
    params: { name: 'browser_snapshot', arguments: { winId: 802 } },
  }, masterCtx)).result.content[0].text);
  assert.equal(s1.source, 'cdp-ax');
  assert.equal(axCalls, 1);

  const s2 = JSON.parse((await mcp.handleJsonRpc({
    jsonrpc: '2.0', id: 2, method: 'tools/call',
    params: { name: 'browser_snapshot', arguments: { winId: 802, diff: true } },
  }, masterCtx)).result.content[0].text);
  assert.equal(s2.source, 'cache');
  assert.equal(s2.unchanged, true);
  assert.equal(axCalls, 1, 'unchanged DOM epoch must short-circuit without calling Accessibility.getFullAXTree');

  // 2. Fast query search routes to dom-fast and merges new ref (e2) while preserving e1
  const qSnap = JSON.parse((await mcp.handleJsonRpc({
    jsonrpc: '2.0', id: 3, method: 'tools/call',
    params: { name: 'browser_snapshot', arguments: { winId: 802, query: '封面' } },
  }, masterCtx)).result.content[0].text);
  assert.equal(qSnap.source, 'dom-fast');
  assert.equal(qSnap.scope, 'query:封面');
  assert.match(qSnap.tree, /button "选择封面" \[ref=e2\]/);

  // 3. Stale ref (CDP node detached after React re-render) auto-heals via semantic-heal + returns domChanged & toasts
  failCdpBox = true;
  const clickHealed = JSON.parse((await mcp.handleJsonRpc({
    jsonrpc: '2.0', id: 4, method: 'tools/call',
    params: { name: 'browser_click', arguments: { winId: 802, ref: 'e1' } },
  }, masterCtx)).result.content[0].text);
  assert.equal(clickHealed.clicked, true);
  assert.equal(clickHealed.resolvedVia, 'semantic-heal');
  assert.equal(clickHealed.x, 320);
  assert.equal(clickHealed.y, 410);
  assert.equal(clickHealed.pageChanges.domChanged, true);
  assert.deepEqual(clickHealed.pageChanges.toasts, ['保存草稿成功']);

  // 4. After DOM epoch changed, diff=true bypasses cache and re-fetches AX tree
  const s3 = JSON.parse((await mcp.handleJsonRpc({
    jsonrpc: '2.0', id: 5, method: 'tools/call',
    params: { name: 'browser_snapshot', arguments: { winId: 802, diff: true } },
  }, masterCtx)).result.content[0].text);
  assert.equal(s3.source, 'cdp-ax');
  assert.equal(axCalls, 2);
});

test('MCP P2 SPA optimizations: AX noise/repetition pruning, Shadow DOM traversal, and audit performance metrics breakdown', async () => {
  const { buildAxTreeFromCdp } = require('../src/main/mcp-ax');

  // 1. AX tree pruning: drops noisy generic img names and collapses repetitive identical buttons beyond maxRepeat
  const rawNodes = [
    { nodeId: '1', role: { value: 'RootWebArea' }, name: { value: 'Feed' }, childIds: ['2', '3', '4', '5', '6', '7', '8', '9', '10'] },
    { nodeId: '2', role: { value: 'img' }, name: { value: 'icon' }, backendDOMNodeId: 11, childIds: [] },
    { nodeId: '3', role: { value: 'img' }, name: { value: 'avatar' }, backendDOMNodeId: 12, childIds: [] },
    { nodeId: '4', role: { value: 'img' }, name: { value: '产品封面图' }, backendDOMNodeId: 13, childIds: [] },
    { nodeId: '5', role: { value: 'button' }, name: { value: '点赞' }, backendDOMNodeId: 14, childIds: [] },
    { nodeId: '6', role: { value: 'button' }, name: { value: '点赞' }, backendDOMNodeId: 15, childIds: [] },
    { nodeId: '7', role: { value: 'button' }, name: { value: '点赞' }, backendDOMNodeId: 16, childIds: [] },
    { nodeId: '8', role: { value: 'button' }, name: { value: '点赞' }, backendDOMNodeId: 17, childIds: [] },
    { nodeId: '9', role: { value: 'button' }, name: { value: '点赞' }, backendDOMNodeId: 18, childIds: [] },
    { nodeId: '10', role: { value: 'button' }, name: { value: '发布' }, backendDOMNodeId: 19, childIds: [] },
  ];
  const pruned = buildAxTreeFromCdp(rawNodes, 100, null, { maxRepeat: 3 });
  assert.equal(pruned.prunedCount, 2);
  assert.equal(pruned.elements.length, 5); // 1 meaningful img + 3 点赞 + 1 发布
  assert.ok(!pruned.treeText.includes('"icon"') && !pruned.treeText.includes('"avatar"'));
  assert.match(pruned.treeText, /img "产品封面图"/);
  assert.match(pruned.treeText, /\.\.\. \(\+2 similar button "点赞" pruned\)/);
  assert.match(pruned.treeText, /button "发布"/);

  // 2. Shadow DOM traversal in fast DOM & healRefInDom + audit metrics aggregation
  const fakeStore = {
    settings: {
      mcp: {
        enabled: true,
        port: 19527,
        token: 'panvo_master_p2_spa_1234567890ab',
        allowEval: false,
        toolPermissions: { ...LEGACY_ALLOW_PERMS },
      },
    },
  };
  const wins = new Map();
  const curUrl = HTTPS + 'creator.douyin.local/shadow';
  const executedScripts = [];
  const wc = {
    isDestroyed: () => false,
    getURL: () => curUrl,
    getTitle: () => 'Shadow Feed',
    getZoomFactor: () => 1,
    executeJavaScript: async (code) => {
      const s = String(code || '');
      executedScripts.push(s);
      if (s.includes('__panvoEpochProbe')) return { __panvoEpochProbe: true, epoch: 1, scrollY: 0, modalSig: '0' };
      if (s.includes('__panvoProbe')) return { __panvoProbe: true, hasModal: false, modalLabel: '', toasts: [], epoch: 1 };
      if (s.includes('__panvoHealed')) return { __panvoHealed: true, bindKey: 'heal_s1', focused: false, x: 200, y: 200 };
      if (s.includes('queryAllDeep') && s.includes('scopeNotFound')) {
        return {
          title: 'Shadow Feed',
          url: curUrl,
          elements: [{ domRefId: 's_0', role: 'button', name: '影子节点按钮', selector: 'button' }],
          text: '',
          scopedToModal: false,
          modalLabel: '',
        };
      }
      return null;
    },
    debugger: {
      isAttached: () => true,
      attach: () => {},
      sendCommand: async (method) => {
        if (method === 'DOM.getBoxModel' || method === 'DOM.resolveNode') throw new Error('detached');
        return {};
      },
      on: () => {},
    },
    on: () => {},
    once: () => {},
    removeListener: () => {},
  };

  wins.set(803, {
    id: 803,
    aiManaged: true,
    aiPip: true,
    humanTakeover: false,
    url: curUrl,
    title: 'Shadow Feed',
    view: { webContents: wc },
  });

  const mcp = createMcpManager({
    app: { getVersion: () => '1.0.9' },
    wins,
    getMainWin: () => null,
    getStore: () => fakeStore,
    saveStore: () => {},
    createWin: () => { throw new Error('not needed'); },
    closeWin: () => {},
    normalizeInput: s => s,
    sendState: () => {},
  });
  const masterCtx = mcp.authenticateRequest({ headers: { authorization: `Bearer ${fakeStore.settings.mcp.token}` } });

  // First viewportOnly snapshot -> fast DOM with shadowRoot traversal
  await mcp.handleJsonRpc({
    jsonrpc: '2.0', id: 1, method: 'tools/call',
    params: { name: 'browser_snapshot', arguments: { winId: 803, viewportOnly: true } },
  }, masterCtx);
  assert.ok(executedScripts.some(s => s.includes('queryAllDeep') && s.includes('n.shadowRoot')));

  // Second diff snapshot -> hits DOM epoch cache
  const cachedSnap = JSON.parse((await mcp.handleJsonRpc({
    jsonrpc: '2.0', id: 2, method: 'tools/call',
    params: { name: 'browser_snapshot', arguments: { winId: 803, viewportOnly: true, diff: true } },
  }, masterCtx)).result.content[0].text);
  assert.equal(cachedSnap.source, 'cache');

  // Click e1 triggers semantic-heal (which also traverses shadowRoot)
  const healedClick = JSON.parse((await mcp.handleJsonRpc({
    jsonrpc: '2.0', id: 3, method: 'tools/call',
    params: { name: 'browser_click', arguments: { winId: 803, ref: 'e1' } },
  }, masterCtx)).result.content[0].text);
  assert.equal(healedClick.resolvedVia, 'semantic-heal');
  assert.ok(executedScripts.some(s => s.includes('__panvoHealed') && s.includes('n.shadowRoot')));

  // browser_get_audit_logs returns aggregated performance metrics
  const auditRes = JSON.parse((await mcp.handleJsonRpc({
    jsonrpc: '2.0', id: 4, method: 'tools/call',
    params: { name: 'browser_get_audit_logs', arguments: { winId: 803 } },
  }, masterCtx)).result.content[0].text);
  assert.equal(auditRes.metrics.totalCalls, 3);
  assert.equal(auditRes.metrics.snapshotCalls, 2);
  assert.equal(auditRes.metrics.snapshotCacheHits, 1);
  assert.equal(auditRes.metrics.snapshotCacheHitRate, 0.5);
  assert.equal(auditRes.metrics.healedRefs, 1);
  assert.ok(Array.isArray(auditRes.metrics.topSlowTools) && auditRes.metrics.topSlowTools.length >= 1);
});

test('MCP browser_batch enforces ask tool permissions and mid-batch PRIVACY_LOCKED without fallback bypass', () => withNodeKeepAlive(async () => {
    const fakeStore = {
      settings: {
        mcp: {
          enabled: true,
          port: 19527,
          token: 'panvo_master_batch_perm_1234567890',
          allowEval: false,
          toolPermissions: {
            browser_type: 'ask',
            browser_key: 'allow',
            browser_wait: 'allow',
          },
        },
      },
    };
    const wins = new Map();
    const rendererEvents = [];
    const fakeMainWin = {
      isDestroyed: () => false,
      isFocused: () => true,
      webContents: {
        isDestroyed: () => false,
        send: (_ch, payload) => rendererEvents.push(payload),
      },
    };
    const inserted = [];
    const winObj = {
      id: 804,
      aiManaged: true,
      aiPip: true,
      humanTakeover: false,
      url: HTTPS + 'batch-perm.local',
      title: 'Batch Perm',
      view: {
        webContents: {
          isDestroyed: () => false,
          getURL: () => HTTPS + 'batch-perm.local',
          getTitle: () => 'Batch Perm',
          getZoomFactor: () => 1,
          executeJavaScript: async () => ({ __panvoProbe: true, hasModal: false, modalLabel: '', toasts: [], epoch: 1 }),
          debugger: {
            isAttached: () => true,
            attach: () => {},
            sendCommand: async (method, params) => {
              if (method === 'Input.insertText') inserted.push(params.text);
              return {};
            },
            on: () => {},
          },
          on: () => {},
          once: () => {},
          removeListener: () => {},
        },
      },
    };
    wins.set(804, winObj);

    const mcp = createMcpManager({
      app: { getVersion: () => '1.0.9' },
      wins,
      getMainWin: () => fakeMainWin,
      getStore: () => fakeStore,
      saveStore: () => {},
      createWin: () => { throw new Error('not needed'); },
      closeWin: () => {},
      normalizeInput: s => s,
      sendState: () => {},
    });
    const masterCtx = mcp.authenticateRequest({ headers: { authorization: `Bearer ${fakeStore.settings.mcp.token}` } });

    // 1. Sub-tool set to 'ask' -> prompts user; denying must abort immediately and NOT run fallback
    const denyP = mcp.handleJsonRpc({
      jsonrpc: '2.0', id: 1, method: 'tools/call',
      params: {
        name: 'browser_batch',
        arguments: {
          winId: 804,
          stopOnError: false,
          steps: [
            { action: 'type', text: 'blocked', fallback: { action: 'key', key: 'Enter' } },
            { action: 'key', key: 'Tab' },
          ],
        },
      },
    }, masterCtx);
    await new Promise(r => setImmediate(r));
    const req1 = [...rendererEvents].reverse().find(e => e.type === 'tool-permission-requested');
    assert.ok(req1 && req1.toolName === 'browser_type');
    await mcp.resolveApproval(req1.id, 'deny');
    const denyRes = JSON.parse((await denyP).result.content[0].text);
    assert.equal(denyRes.ok, false);
    assert.equal(denyRes.completedCount, 0);
    assert.equal(denyRes.results.length, 1, 'fallback and subsequent steps must not run after TOOL_PERMISSION_DENIED');
    assert.match(denyRes.error, /TOOL_PERMISSION_DENIED/);
    assert.deepEqual(inserted, []);

    // 2. Approving 'ask' with allow_once lets browser_type execute
    const allowP = mcp.handleJsonRpc({
      jsonrpc: '2.0', id: 2, method: 'tools/call',
      params: {
        name: 'browser_batch',
        arguments: {
          winId: 804,
          steps: [{ action: 'type', text: 'approved-text' }],
        },
      },
    }, masterCtx);
    await new Promise(r => setImmediate(r));
    const ap2 = mcp.getStatus().pendingApprovals[0];
    assert.ok(ap2);
    await mcp.resolveApproval(ap2.id, 'allow_once');
    const allowRes = JSON.parse((await allowP).result.content[0].text);
    assert.equal(allowRes.ok, true);
    assert.equal(allowRes.completedCount, 1);
    assert.deepEqual(inserted, ['approved-text']);

    // 3. Human takeover enabled mid-batch aborts with PRIVACY_LOCKED, skips fallback, and omits URL/snapshot
    const lockP = mcp.handleJsonRpc({
      jsonrpc: '2.0', id: 3, method: 'tools/call',
      params: {
        name: 'browser_batch',
        arguments: {
          winId: 804,
          stopOnError: false,
          snapshotAfter: true,
          steps: [
            { action: 'wait', ms: 60 },
            { action: 'key', key: 'Enter', fallback: { action: 'key', key: 'Space' } },
          ],
        },
      },
    }, masterCtx);
    setTimeout(() => { winObj.humanTakeover = true; }, 15);
    const lockRes = JSON.parse((await lockP).result.content[0].text);
    assert.equal(lockRes.ok, false);
    assert.match(lockRes.error, /PRIVACY_LOCKED/);
    assert.equal(lockRes.url, '');
    assert.equal(lockRes.snapshot, undefined);
}));

test('MCP audit hardening: pre-ask validation, screenshot fallback, snapshot cache/diff, click occlusion, restore cap/drawer, list onlyMine', () => withNodeKeepAlive(async () => {
    const now = Date.now();
    const fakeStore = {
      settings: {
        mcp: {
          enabled: true,
          token: 'master-audit-token',
          clients: [
            { id: 'client-a', name: 'ClientA', token: 'tok-client-a', scopes: ['read', 'interact'], enabled: true },
            { id: 'client-b', name: 'ClientB', token: 'tok-client-b', scopes: ['read', 'interact'], enabled: true },
            { id: 'admin-bot', name: 'AdminBot', token: 'tok-admin', scopes: ['read', 'interact', 'admin'], enabled: true },
          ],
          toolPermissions: {
            browser_restore_windows: 'ask',
            browser_upload_file: 'ask',
          },
          savedAiWindows: [
            { alias: 'r1', url: HTTPS + 'r1.local', title: 'R1', clientId: 'master', clientName: '主令牌', savedAt: now - 1000, location: 'desktop' },
            { alias: 'r2', url: HTTPS + 'r2.local', title: 'R2', clientId: 'master', clientName: '主令牌', savedAt: now - 2000, location: 'desktop' },
            { alias: 'r3', url: HTTPS + 'r3.local', title: 'R3', clientId: 'master', clientName: '主令牌', savedAt: now - 3000, location: 'desktop' },
            { alias: 'r4', url: HTTPS + 'r4.local', title: 'R4', clientId: 'master', clientName: '主令牌', savedAt: now - 4000, location: 'desktop' },
            { alias: 'r5', url: HTTPS + 'r5.local', title: 'R5', clientId: 'master', clientName: '主令牌', savedAt: now - 5000, location: 'desktop' },
          ],
        },
      },
    };
    const wins = new Map();
    const rendererEvents = [];
    const fakeMainWin = {
      isDestroyed: () => false,
      isFocused: () => true,
      webContents: {
        isDestroyed: () => false,
        send: (_ch, payload) => rendererEvents.push(payload),
      },
    };

    let failScreenshotCdp = false;
    let lastShotParams = null;
    let axCalls = 0;
    let occludeRealElement = false;
    const makeFakeWc = (url, title) => ({
      isDestroyed: () => false,
      getURL: () => url,
      getTitle: () => title,
      getZoomFactor: () => 1,
      setZoomFactor: () => {},
      loadURL: async () => {},
      capturePage: async () => ({
        getSize: () => ({ width: 800, height: 600 }),
        toPNG: () => Buffer.from('PNG_FALLBACK_BYTES'),
        toJPEG: () => Buffer.from('JPG_FALLBACK_BYTES'),
      }),
      executeJavaScript: async (code) => {
        const s = String(code || '');
        if (s.includes('__panvoEpochProbe')) {
          return { __panvoEpochProbe: true, epoch: 42, scrollY: 0, modalSig: '' };
        }
        return {
          url,
          title,
          text: 'Hello Audit Page',
          elements: [
            { ref: 'e1', role: 'button', tag: 'button', name: 'Next', rect: { x: 100, y: 120, width: 80, height: 32 }, selector: '#next-btn' },
          ],
        };
      },
      debugger: {
        isAttached: () => true,
        attach: () => {},
        sendCommand: async (method, params) => {
          if (method === 'Page.captureScreenshot') {
            lastShotParams = params;
            if (failScreenshotCdp) throw new Error('CDP_TIMEOUT: Page.captureScreenshot exceeded 2800ms');
            return { data: Buffer.from('CDP_SHOT_BYTES').toString('base64') };
          }
          if (method === 'Accessibility.getFullAXTree') {
            axCalls++;
            return {
              nodes: [
                { nodeId: '1', role: { value: 'RootWebArea' }, name: { value: title }, childIds: ['2'] },
                { nodeId: '2', role: { value: 'button' }, name: { value: 'Next' }, backendDOMNodeId: 101 },
              ],
            };
          }
          if (method === 'DOM.getBoxModel') {
            return { model: { content: [100, 120, 180, 120, 180, 152, 100, 152] } };
          }
          if (method === 'Runtime.evaluate') {
            const expr = String(params?.expression || '');
            if (expr.includes('document.elementsFromPoint')) {
              const shieldEl = { nodeType: 1, tagName: 'DIV', id: '__panvo_ai_pip_shield__', className: '', parentElement: null, getAttribute: () => null, hasAttribute: () => false, contains: () => false };
              const btnEl = { nodeType: 1, tagName: 'BUTTON', id: 'next-btn', className: 'btn', innerText: 'Next', parentElement: null, getAttribute: () => null, hasAttribute: () => false, contains: () => false };
              const maskEl = { nodeType: 1, tagName: 'DIV', id: 'cookie-banner', className: 'overlay', innerText: 'Accept cookies', parentElement: null, getAttribute: (k) => (k === 'role' ? 'dialog' : null), hasAttribute: () => false, contains: () => false };
              const mockDoc = {
                elementsFromPoint: () => (occludeRealElement ? [shieldEl, maskEl, btnEl] : [shieldEl, btnEl]),
                elementFromPoint: () => shieldEl,
                querySelector: (s) => (s === '#next-btn' ? btnEl : null),
              };
              const val = require('vm').runInNewContext(expr, { document: mockDoc });
              return { result: { value: val } };
            }
            if (expr.includes('window.innerWidth')) {
              return { result: { value: { width: 800, height: 600, devicePixelRatio: 2 } } };
            }
            if (expr.includes('querySelector') && expr.includes('getBoundingClientRect')) {
              return { result: { value: { x: 140, y: 136, rect: { x: 100, y: 120, width: 80, height: 32 }, tag: 'button', role: 'button', name: 'Next', selector: '#next-btn' } } };
            }
            return { result: { value: { epoch: 42, scrollY: 0, modalSig: '' } } };
          }
          return {};
        },
        on: () => {},
      },
      on: () => {},
      once: () => {},
      removeListener: () => {},
    });

    wins.set(901, {
      id: 901,
      aiManaged: true,
      aiPip: true,
      aiLocation: 'desktop',
      aiRendering: true,
      aiOwnerClientId: 'client-a',
      aiOwnerClientName: 'ClientA',
      aiPartition: 'persist:ai-client-a',
      humanTakeover: false,
      url: HTTPS + 'audit-a.local',
      title: 'Audit A',
      view: { webContents: makeFakeWc(HTTPS + 'audit-a.local', 'Audit A') },
    });
    wins.set(902, {
      id: 902,
      aiManaged: true,
      aiPip: true,
      aiLocation: 'desktop',
      aiRendering: true,
      aiOwnerClientId: 'client-b',
      aiOwnerClientName: 'ClientB',
      aiPartition: 'persist:ai-client-b',
      humanTakeover: false,
      url: HTTPS + 'audit-b.local',
      title: 'Audit B',
      view: { webContents: makeFakeWc(HTTPS + 'audit-b.local', 'Audit B') },
    });

    let nextWinId = 910;
    const mcp = createMcpManager({
      app: { getVersion: () => '1.0.9' },
      wins,
      getMainWin: () => fakeMainWin,
      getStore: () => fakeStore,
      saveStore: () => {},
      createWin: (url, _b, _t, _bg, _ic, opts) => {
        const id = nextWinId++;
        wins.set(id, {
          id,
          aiManaged: true,
          aiPip: true,
          aiPartition: opts?.partition || 'persist:ai',
          humanTakeover: false,
          url,
          title: url,
          bounds: { x: 0, y: 0, width: 420, height: 640 },
          view: { webContents: makeFakeWc(url, url) },
        });
        return id;
      },
      closeWin: () => {},
      normalizeInput: s => s,
      sendState: () => {},
    });

    const adminCtx = mcp.authenticateRequest({ headers: { authorization: 'Bearer tok-admin' } });
    const clientACtx = mcp.authenticateRequest({ headers: { authorization: 'Bearer tok-client-a' } });

    // #1: pre-ask validation blocks scope/sensitive-path errors WITHOUT firing approval prompt
    const scopeErr = await mcp.handleJsonRpc({
      jsonrpc: '2.0', id: 101, method: 'tools/call',
      params: { name: 'browser_restore_windows', arguments: { all: true } },
    }, clientACtx);
    assert.equal(scopeErr.result?.isError, true);
    assert.match(scopeErr.result?.content?.[0]?.text || '', /PERMISSION_DENIED/);
    assert.equal(rendererEvents.filter(e => e.type === 'tool-permission-requested').length, 0);

    const sensErr = await mcp.handleJsonRpc({
      jsonrpc: '2.0', id: 102, method: 'tools/call',
      params: { name: 'browser_upload_file', arguments: { winId: 901, files: ['/etc/passwd'] } },
    }, clientACtx);
    assert.equal(sensErr.result?.isError, true);
    assert.match(sensErr.result?.content?.[0]?.text || '', /SENSITIVE_FILE_BLOCKED/);
    assert.equal(rendererEvents.filter(e => e.type === 'tool-permission-requested').length, 0);

    // #11③: browser_list_windows({ onlyMine: true }) returns only caller's windows
    const listMine = JSON.parse((await mcp.handleJsonRpc({
      jsonrpc: '2.0', id: 103, method: 'tools/call',
      params: { name: 'browser_list_windows', arguments: { onlyMine: true } },
    }, clientACtx)).result.content[0].text);
    assert.equal(listMine.onlyMine, true);
    assert.equal(listMine.totalCount, 2);
    assert.equal(listMine.windows.length, 1);
    assert.equal(listMine.windows[0].winId, 901);

    // #3: browser_screenshot passes fromSurface: true, and falls back to capturePage on CDP error
    const shotOk = await mcp.handleJsonRpc({
      jsonrpc: '2.0', id: 104, method: 'tools/call',
      params: { name: 'browser_screenshot', arguments: { winId: 901, format: 'jpeg' } },
    }, clientACtx);
    assert.equal(lastShotParams.fromSurface, true);
    assert.equal(JSON.parse(shotOk.result.content[1].text).fallback, undefined);

    failScreenshotCdp = true;
    const shotFb = await mcp.handleJsonRpc({
      jsonrpc: '2.0', id: 105, method: 'tools/call',
      params: { name: 'browser_screenshot', arguments: { winId: 901, format: 'png' } },
    }, clientACtx);
    const shotFbMeta = JSON.parse(shotFb.result.content[1].text);
    assert.equal(shotFbMeta.fallback, 'capturePage');
    assert.equal(Buffer.from(shotFb.result.content[0].data, 'base64').toString(), 'PNG_FALLBACK_BYTES');

    // #5 & #4: normal snapshot hits DOM epoch cache, forceRefresh bypasses cache, diff unchanged omits tree
    const snap1 = JSON.parse((await mcp.handleJsonRpc({
      jsonrpc: '2.0', id: 106, method: 'tools/call',
      params: { name: 'browser_snapshot', arguments: { winId: 901 } },
    }, clientACtx)).result.content[0].text);
    assert.notEqual(snap1.source, 'cache');
    const axAfterFirst = axCalls;

    const snap2 = JSON.parse((await mcp.handleJsonRpc({
      jsonrpc: '2.0', id: 107, method: 'tools/call',
      params: { name: 'browser_snapshot', arguments: { winId: 901 } },
    }, clientACtx)).result.content[0].text);
    assert.equal(snap2.source, 'cache');
    assert.equal(snap2.cached, true);
    assert.equal(axCalls, axAfterFirst);

    const snapForce = JSON.parse((await mcp.handleJsonRpc({
      jsonrpc: '2.0', id: 108, method: 'tools/call',
      params: { name: 'browser_snapshot', arguments: { winId: 901, forceRefresh: true } },
    }, clientACtx)).result.content[0].text);
    assert.notEqual(snapForce.source, 'cache');

    const snapDiff = JSON.parse((await mcp.handleJsonRpc({
      jsonrpc: '2.0', id: 109, method: 'tools/call',
      params: { name: 'browser_snapshot', arguments: { winId: 901, diff: true } },
    }, clientACtx)).result.content[0].text);
    assert.equal(snapDiff.unchanged, true);
    assert.equal(snapDiff.tree, undefined);

    // #6: browser_click ignores Panvo's own __panvo_ai_pip_shield__ overlay, and still catches real webpage occlusion
    occludeRealElement = false;
    const clickClearRes = JSON.parse((await mcp.handleJsonRpc({
      jsonrpc: '2.0', id: 1100, method: 'tools/call',
      params: { name: 'browser_click', arguments: { winId: 901, selector: '#next-btn' } },
    }, clientACtx)).result.content[0].text);
    assert.equal(clickClearRes.clicked, true);
    assert.equal(clickClearRes.warning, undefined);
    assert.equal(clickClearRes.occludedBy, undefined);

    occludeRealElement = true;
    const clickRes = JSON.parse((await mcp.handleJsonRpc({
      jsonrpc: '2.0', id: 110, method: 'tools/call',
      params: { name: 'browser_click', arguments: { winId: 901, selector: '#next-btn' } },
    }, clientACtx)).result.content[0].text);
    assert.equal(clickRes.clicked, true);
    assert.match(clickRes.warning, /遮挡/);
    assert.equal(clickRes.occludedBy.id, 'cookie-banner');

    // #7: browser_restore_windows({ all: true }) respects limit and puts 4th+ windows in drawer
    const restoreP = mcp.handleJsonRpc({
      jsonrpc: '2.0', id: 111, method: 'tools/call',
      params: { name: 'browser_restore_windows', arguments: { all: true, limit: 4 } },
    }, adminCtx);
    await new Promise(r => setImmediate(r));
    const apRestore = mcp.getStatus().pendingApprovals[0];
    const reqRestore = [...rendererEvents].reverse().find(e => e.type === 'tool-permission-requested');
    assert.ok(apRestore && reqRestore && reqRestore.toolName === 'browser_restore_windows');
    assert.match(reqRestore.reason, /待恢复 4 个/);
    await mcp.resolveApproval(apRestore.id, 'allow_once');
    const restoreRes = JSON.parse((await restoreP).result.content[0].text);
    assert.equal(restoreRes.restoredCount, 4);
    assert.equal(restoreRes.remainingSavedCount, 1);
    assert.equal(restoreRes.windows[0].location, 'desktop');
    assert.equal(restoreRes.windows[3].location, 'drawer');
    assert.equal(restoreRes.windows[3].rendering, false);
}));

test('MCP L1 action cache: key normalization, persistence, drift eviction, browser_batch exposure & reuse', async () => {
  const os = require('os');
  const fs = require('fs');
  const path = require('path');
  const { normalizePathPrefix, createActionCache } = require('../src/main/mcp-action-cache');

  // 1. Dynamic segment stripping
  assert.equal(normalizePathPrefix('/user/MS4wLjABAAAAbsEkiVbKt7yhYoBK8_PkNTQoPAgRiLzOyrBc-sYHSdo'), '/user');
  assert.equal(normalizePathPrefix('/bangumi/play/ep9026818'), '/bangumi/play');
  assert.equal(normalizePathPrefix('/jingxuan/search/AI'), '/jingxuan/search');
  assert.equal(normalizePathPrefix('/'), '/');

  // 2. Disk persistence, hit/miss auto-eviction, host-scoped clear
  const tmpFile = path.join(os.tmpdir(), `panvo-action-cache-test-${Date.now()}-${Math.random().toString(16).slice(2)}.json`);
  try {
    const cache1 = createActionCache({ filePath: tmpFile, maxConsecutiveMisses: 2 });
    const baseUserUrl = 'https://example.com' + '/user/MS4wLjABAAAAbsEkiVbKt7yhYoBK8_PkNTQoPAgRiLzOyrBc-sYHSdo';
    const altUserUrl = 'https://example.com' + '/user/99999999999999999999';
    const thirdUserUrl = 'https://example.com' + '/user/123456';
    const navRootUrl = 'https://example.org/';
    const navSubUrl = 'https://example.org' + '/variety/';

    cache1.recordSuccess(baseUserUrl, 'click', '发送消息', {
      selector: '[data-placeholder="发送消息"]',
      role: 'textbox',
      name: '发送消息',
    });
    cache1.recordSuccess(navRootUrl, 'click', '综艺', {
      selector: 'a[href="/variety/"]',
      role: 'link',
      name: '综艺',
    });
    assert.equal(cache1.flushSync(), true);

    const cache2 = createActionCache({ filePath: tmpFile, maxConsecutiveMisses: 2 });
    const hit1 = cache2.get(altUserUrl, 'click', '发送消息');
    assert.ok(hit1 && hit1.entry.selector === '[data-placeholder="发送消息"]');
    cache2.recordHit(hit1.key);
    assert.equal(cache2.getStats().hits, 1);

    // Host-wide fallback for global nav learned on '/'
    const navHit = cache2.get(navSubUrl, 'click', '综艺');
    assert.ok(navHit && navHit.entry.selector === 'a[href="/variety/"]');

    // Auto-evict after 2 consecutive misses
    const m1 = cache2.recordMiss(hit1.key);
    assert.equal(m1.evicted, false);
    const m2 = cache2.recordMiss(hit1.key);
    assert.equal(m2.evicted, true);
    assert.equal(cache2.get(thirdUserUrl, 'click', '发送消息'), null);

    // Clear by host
    const cleared = cache2.clear('example.org');
    assert.equal(cleared.cleared, 1);
    assert.equal(cache2.size(), 0);
  } finally {
    try { fs.unlinkSync(tmpFile); } catch {}
  }

  // 3. End-to-end MCP tools/list exposure + browser_batch action-cache hit & sensitive bypass
  const store = {
    settings: {
      mcp: {
        enabled: true,
        port: 19527,
        confirmDangerousActions: false,
        toolPermissions: {},
      },
    },
  };
  const wins = new Map();
  let cacheEntryVerified = true;
  let axCallCount = 0;

  const mockWc = {
    isDestroyed: () => false,
    getURL: () => 'https://example.com' + '/user/MS4wLjABAAAAtestuser1234567890',
    getTitle: () => 'Test Creator',
    isLoadingMainFrame: () => false,
    on: () => {},
    once: () => {},
    removeListener: () => {},
    debugger: {
      isAttached: () => true,
      attach: () => {},
      detach: () => {},
      on: () => {},
      sendCommand: async (method, params) => {
        if (method === 'Runtime.evaluate') {
          const expr = String(params?.expression || '');
          if (expr.includes('const driftOk =')) {
            if (!cacheEntryVerified) return { result: { value: null } };
            return {
              result: {
                value: {
                  inVp: true,
                  x: 320,
                  y: 420,
                  rect: { x: 300, y: 405, width: 40, height: 30 },
                  meta: { role: 'button', tag: 'button', name: '关注', selector: 'button[data-e2e="follow-btn"]' },
                },
              },
            };
          }
          if (expr.includes("const attrs = ['data-e2e'")) {
            return { result: { value: { selector: 'button[data-e2e="follow-btn"]', tag: 'button', role: 'button' } } };
          }
          if (expr.includes("target !== '_blank'")) {
            return { result: { value: null } };
          }
          if (expr.includes('queryTokens')) {
            axCallCount++;
            return {
              result: {
                value: {
                  source: 'dom-fast',
                  elements: [{ ref: 'e1', role: 'button', name: '关注', tag: 'button', selector: 'button[data-e2e="follow-btn"]', rect: { x: 300, y: 405, width: 40, height: 30 } }],
                },
              },
            };
          }
          return { result: { value: { x: 320, y: 420, resolvedVia: 'selector' } } };
        }
        return {};
      },
    },
    executeJavaScript: async (expr) => {
      const s = String(expr || '');
      if (s.includes('__panvoEpochProbe')) return { __panvoEpochProbe: true, epoch: 1, scrollY: 0, modalSig: '0' };
      if (s.includes('hasModal')) return { hasModal: false, toasts: [], epoch: 1 };
      if (s.includes('queryTokens')) {
        axCallCount++;
        return {
          title: 'Test Creator',
          url: mockWc.getURL(),
          elements: [{ domRefId: 'q_0', role: 'button', name: '关注', tag: 'button', selector: 'button[data-e2e="follow-btn"]', rect: { x: 300, y: 405, width: 40, height: 30 } }],
          text: '',
          scopedToModal: false,
          modalLabel: '',
        };
      }
      if (s.includes('__panvoDomRefs') && s.includes('getBoundingClientRect')) {
        return { x: 320, y: 420, rect: { x: 300, y: 405, w: 40, h: 30 } };
      }
      return null;
    },
  };

  wins.set(701, {
    id: 701,
    aiManaged: true,
    aiOwnerClientId: 'cli_cache_test',
    aiOwnerClientName: 'CacheTester',
    aiAlias: 'cache-win',
    aiPip: false,
    aiLocation: 'desktop',
    aiRendering: true,
    view: { webContents: mockWc },
  });

  const mcp = createMcpManager({
    wins,
    getStore: () => store,
    saveStore: () => {},
    getMainWin: () => null,
    createWin: () => 701,
    closeWin: () => {},
    sendState: () => {},
    actionCachePath: false,
  });

  const clientCtx = {
    clientId: 'cli_cache_test',
    name: 'CacheTester',
    color: '#8b5cf6',
    partition: 'persist:ai_cachetester',
    scopes: ['read', 'interact', 'navigate', 'window', 'eval', 'network', 'record', 'admin'],
    isMaster: true,
  };

  // Verify tools/list exposes refreshed browser_batch schema
  const listRes = await mcp.handleJsonRpc({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }, clientCtx);
  const batchTool = listRes.result.tools.find(t => t.name === 'browser_batch');
  assert.ok(batchTool, 'browser_batch must be exposed in tools/list');
  const stepProps = batchTool.inputSchema.properties.steps.items.properties;
  for (const key of ['query', 'visibleOnly', 'url', 'waitForChange', 'waitForUrlChange', 'sensitive', 'onError', 'fallback']) {
    assert.ok(stepProps[key], `browser_batch step schema must expose "${key}"`);
  }
  assert.ok(stepProps.action.enum.includes('navigate'), 'browser_batch action enum must include navigate');

  // Sensitive step must NOT populate actionCache
  await mcp.handleJsonRpc({
    jsonrpc: '2.0', id: 2, method: 'tools/call',
    params: { name: 'browser_batch', arguments: { winId: 701, steps: [{ action: 'click', query: '关注', sensitive: true }] } },
  }, clientCtx);
  assert.equal(mcp.actionCache.size(), 0, 'sensitive step must not be cached');

  // First normal query click learns selector via query-fast
  const run1 = JSON.parse((await mcp.handleJsonRpc({
    jsonrpc: '2.0', id: 3, method: 'tools/call',
    params: { name: 'browser_batch', arguments: { winId: 701, steps: [{ action: 'click', query: '关注' }] } },
  }, clientCtx)).result.content[0].text);
  assert.equal(run1.ok, true);
  assert.equal(run1.results[0].resolvedVia, 'query-fast');
  assert.equal(mcp.actionCache.size(), 1);
  const axCallsAfterRun1 = axCallCount;

  // Second normal query click hits L1 action-cache without re-scanning AX/DOM
  const run2 = JSON.parse((await mcp.handleJsonRpc({
    jsonrpc: '2.0', id: 4, method: 'tools/call',
    params: { name: 'browser_batch', arguments: { winId: 701, steps: [{ action: 'click', query: '关注' }] } },
  }, clientCtx)).result.content[0].text);
  assert.equal(run2.ok, true);
  assert.equal(run2.results[0].resolvedVia, 'action-cache');
  assert.equal(axCallCount, axCallsAfterRun1, 'action-cache hit should skip full query snapshot');

  // Drift miss falls back seamlessly to query-fast and records cache miss
  cacheEntryVerified = false;
  const run3 = JSON.parse((await mcp.handleJsonRpc({
    jsonrpc: '2.0', id: 5, method: 'tools/call',
    params: { name: 'browser_batch', arguments: { winId: 701, steps: [{ action: 'click', query: '关注' }] } },
  }, clientCtx)).result.content[0].text);
  assert.equal(run3.ok, true);
  assert.equal(run3.results[0].resolvedVia, 'query-fast');
  assert.ok(axCallCount > axCallsAfterRun1, 'drift miss should fall back to query-fast');

  // Audit logs expose actionCacheHits & actionCacheHitRate
  const auditRes = JSON.parse((await mcp.handleJsonRpc({
    jsonrpc: '2.0', id: 6, method: 'tools/call',
    params: { name: 'browser_get_audit_logs', arguments: { limit: 10 } },
  }, clientCtx)).result.content[0].text);
  assert.equal(auditRes.metrics.actionCacheHits, 1);
  assert.equal(auditRes.metrics.actionCacheLookups, 2);
  assert.equal(auditRes.metrics.actionCacheHitRate, 0.5);
  assert.equal(auditRes.metrics.actionCacheEntries, 1);
});

test('MCP L1 action cache security: partition isolation, strict drift check, isolated audit stats, 0600 file mode & clearAiContainerData purge', async () => {
  const { createActionCache, buildActionCacheKey } = require('../src/main/mcp-action-cache');

  // 1. Key includes normalized scope; flushSync enforces 0o600; v1 legacy unscoped file is ignored
  const tmpFile = path.join(os.tmpdir(), `panvo-action-cache-sec-${Date.now()}-${Math.random().toString(16).slice(2)}.json`);
  const legacyFile = path.join(os.tmpdir(), `panvo-action-cache-v1-${Date.now()}-${Math.random().toString(16).slice(2)}.json`);
  try {
    const keyA = buildActionCacheKey('https://example.com/user/12345', 'click', '关注', { scope: 'persist:ai_client_a' });
    const keyB = buildActionCacheKey('https://example.com/user/12345', 'click', '关注', { scope: 'persist:ai_client_b' });
    assert.ok(keyA && keyB && keyA !== keyB, 'cache keys for different partitions must differ');
    assert.ok(keyA.startsWith('persist:ai_client_a|example.com|/user|click|关注'));

    const c = createActionCache({ filePath: tmpFile });
    c.recordSuccess('https://example.com/user/12345', 'click', '关注', {
      scope: 'persist:ai_client_a',
      selector: 'button[data-e2e="follow-a"]',
      name: '关注',
    });
    assert.equal(c.flushSync(), true);
    if (process.platform !== 'win32') {
      assert.equal(fs.statSync(tmpFile).mode & 0o777, 0o600, 'action cache file must be written with mode 0600');
    }

    // Legacy v1 unscoped file must not be loaded across partitions
    fs.writeFileSync(legacyFile, JSON.stringify({
      version: 1,
      updatedAt: Date.now(),
      entries: { 'example.com|/user|click|关注': { selector: 'button.legacy', lastOkAt: Date.now() } },
    }), 'utf8');
    const cLegacy = createActionCache({ filePath: legacyFile });
    assert.equal(cLegacy.size(), 0, 'legacy unscoped v1 entries must not load');

    // 2. End-to-end MCP test: cross-client isolation, strict verifyActionCacheEntry, non-master audit stats, clearAiContainerData
    const store = {
      settings: {
        mcp: { enabled: true, port: 19529, token: 'panvo_cache_sec_token_1234567890', allowEval: false },
      },
    };
    const wins = new Map();
    const mcpCacheFile = path.join(os.tmpdir(), `panvo-mcp-cache-sec-${Date.now()}-${Math.random().toString(16).slice(2)}.json`);

    // Helper to create a mock WebContents that actually evaluates verifyActionCacheEntry's IIFE against a fake DOM
    let domButtonText = '关注';
    let lastVerifyExpr = '';
    const makeMockWc = (btnSelector) => {
      const wc = {
        isDestroyed: () => false,
        getURL: () => 'https://example.com/user/12345',
        getTitle: () => 'Creator Page',
        on: () => {},
        once: () => {},
        removeListener: () => {},
        debugger: {
          isAttached: () => true,
          attach: () => {},
          detach: () => {},
          on: () => {},
          sendCommand: async (method, params) => {
            if (method === 'Runtime.evaluate') {
              const expr = String(params?.expression || '');
              if (expr.includes('const driftOk =')) {
                lastVerifyExpr = expr;
                const fakeEl = {
                  tagName: 'BUTTON',
                  textContent: domButtonText,
                  getAttribute: (attr) => (attr === 'role' ? 'button' : ''),
                  getBoundingClientRect: () => ({ left: 300, top: 405, width: 40, height: 30 }),
                };
                const fakeDoc = {
                  querySelectorAll: (sel) => (sel === btnSelector ? [fakeEl] : []),
                };
                const fakeWin = {
                  innerWidth: 1280,
                  innerHeight: 800,
                  getComputedStyle: () => ({ display: 'inline-block', visibility: 'visible', opacity: '1' }),
                };
                const fn = new Function('document', 'window', `return ${expr};`);
                return { result: { value: fn(fakeDoc, fakeWin) } };
              }
              if (expr.includes("const attrs = ['data-e2e'")) {
                return { result: { value: { selector: btnSelector, tag: 'button', role: 'button' } } };
              }
              if (expr.includes("target !== '_blank'")) {
                return { result: { value: null } };
              }
              if (expr.includes('queryTokens')) {
                return {
                  result: {
                    value: {
                      source: 'dom-fast',
                      elements: [{ ref: 'e1', role: 'button', name: domButtonText, tag: 'button', selector: btnSelector, rect: { x: 300, y: 405, width: 40, height: 30 } }],
                    },
                  },
                };
              }
              return { result: { value: { x: 320, y: 420, resolvedVia: 'selector' } } };
            }
            return {};
          },
        },
        executeJavaScript: async (expr) => {
          const s = String(expr || '');
          if (s.includes('__panvoEpochProbe')) return { __panvoEpochProbe: true, epoch: 1, scrollY: 0, modalSig: '0' };
          if (s.includes('hasModal')) return { hasModal: false, toasts: [], epoch: 1 };
          if (s.includes('queryTokens')) {
            return {
              title: 'Creator Page',
              url: wc.getURL(),
              elements: [{ domRefId: 'q_0', role: 'button', name: domButtonText, tag: 'button', selector: btnSelector, rect: { x: 300, y: 405, width: 40, height: 30 } }],
              text: '',
              scopedToModal: false,
              modalLabel: '',
            };
          }
          if (s.includes('__panvoDomRefs') && s.includes('getBoundingClientRect')) {
            return { x: 320, y: 420, rect: { x: 300, y: 405, w: 40, h: 30 } };
          }
          return null;
        },
      };
      return wc;
    };

    wins.set(801, {
      id: 801,
      aiManaged: true,
      aiOwnerClientId: 'cli_a',
      aiOwnerClientName: 'ClientA',
      aiPartition: 'persist:ai_client_a',
      aiAlias: 'win-a',
      aiPip: false,
      aiLocation: 'desktop',
      aiRendering: true,
      view: { webContents: makeMockWc('button[data-e2e="follow-a"]') },
    });
    wins.set(802, {
      id: 802,
      aiManaged: true,
      aiOwnerClientId: 'cli_b',
      aiOwnerClientName: 'ClientB',
      aiPartition: 'persist:ai_client_b',
      aiAlias: 'win-b',
      aiPip: false,
      aiLocation: 'desktop',
      aiRendering: true,
      view: { webContents: makeMockWc('button[data-e2e="follow-b"]') },
    });

    const mcp = createMcpManager({
      wins,
      getStore: () => store,
      saveStore: () => {},
      getMainWin: () => null,
      createWin: () => 801,
      closeWin: () => {},
      sendState: () => {},
      actionCachePath: mcpCacheFile,
    });

    const clientA = {
      clientId: 'cli_a',
      name: 'ClientA',
      color: '#3b82f6',
      partition: 'persist:ai_client_a',
      scopes: ['read', 'interact', 'navigate', 'window'],
      isMaster: false,
    };
    const clientB = {
      clientId: 'cli_b',
      name: 'ClientB',
      color: '#10b981',
      partition: 'persist:ai_client_b',
      scopes: ['read', 'interact', 'navigate', 'window'],
      isMaster: false,
    };
    const masterCtx = {
      clientId: 'master',
      name: 'Master',
      color: '#8b5cf6',
      partition: 'persist:cayo_ai_agent',
      scopes: ['read', 'interact', 'navigate', 'window', 'eval', 'network', 'record', 'admin'],
      isMaster: true,
    };

    try {
      // Client A learns selector on win 801, then hits its own cache
      const a1 = JSON.parse((await mcp.handleJsonRpc({
        jsonrpc: '2.0', id: 1, method: 'tools/call',
        params: { name: 'browser_batch', arguments: { winId: 801, steps: [{ action: 'click', query: '关注' }] } },
      }, clientA)).result.content[0].text);
      assert.equal(a1.results[0].resolvedVia, 'query-fast');

      const a2 = JSON.parse((await mcp.handleJsonRpc({
        jsonrpc: '2.0', id: 2, method: 'tools/call',
        params: { name: 'browser_batch', arguments: { winId: 801, steps: [{ action: 'click', query: '关注' }] } },
      }, clientA)).result.content[0].text);
      assert.equal(a2.results[0].resolvedVia, 'action-cache');
      assert.ok(!lastVerifyExpr.includes('wantName'), 'verifyActionCacheEntry must not loosen drift check via wantName');

      // Non-master Client B must NOT see Client A's cache stats before doing anything
      const auditB0 = JSON.parse((await mcp.handleJsonRpc({
        jsonrpc: '2.0', id: 3, method: 'tools/call',
        params: { name: 'browser_get_audit_logs', arguments: { limit: 10 } },
      }, clientB)).result.content[0].text);
      assert.equal(auditB0.metrics.actionCacheHits, 0);
      assert.equal(auditB0.metrics.actionCacheLookups, 0);
      assert.equal(auditB0.metrics.actionCacheEntries, 0);

      // Client B runs same URL + query on win 802: must NOT reuse Client A's entry
      const b1 = JSON.parse((await mcp.handleJsonRpc({
        jsonrpc: '2.0', id: 4, method: 'tools/call',
        params: { name: 'browser_batch', arguments: { winId: 802, steps: [{ action: 'click', query: '关注' }] } },
      }, clientB)).result.content[0].text);
      assert.equal(b1.results[0].resolvedVia, 'query-fast', 'Client B must not hit Client A cache');
      assert.equal(mcp.actionCache.size(), 2);

      // Strict drift check: DOM text drifts from '关注' to '已关注/取消' -> query '关注' still matches substring,
      // but if DOM text changes to '私信' (does NOT include '关注'), verifyActionCacheEntry MUST reject even if entry.name was '关注'
      domButtonText = '私信';
      const aDrift = JSON.parse((await mcp.handleJsonRpc({
        jsonrpc: '2.0', id: 5, method: 'tools/call',
        params: { name: 'browser_batch', arguments: { winId: 801, steps: [{ action: 'click', query: '关注' }] } },
      }, clientA)).result.content[0].text);
      assert.equal(aDrift.results[0].resolvedVia, 'query-fast', 'mismatched DOM text must fail strict driftOk and fall back');
      domButtonText = '关注';

      // Audit stats isolation: Client A sees only its own (1 hit, 2 lookups, 1 entry); Client B sees 0 hits, 1 entry; Master sees aggregate
      const auditA = JSON.parse((await mcp.handleJsonRpc({
        jsonrpc: '2.0', id: 6, method: 'tools/call',
        params: { name: 'browser_get_audit_logs', arguments: { limit: 10 } },
      }, clientA)).result.content[0].text);
      assert.equal(auditA.metrics.actionCacheHits, 1);
      assert.equal(auditA.metrics.actionCacheLookups, 2);
      assert.equal(auditA.metrics.actionCacheEntries, 1);

      const auditB = JSON.parse((await mcp.handleJsonRpc({
        jsonrpc: '2.0', id: 7, method: 'tools/call',
        params: { name: 'browser_get_audit_logs', arguments: { limit: 10 } },
      }, clientB)).result.content[0].text);
      assert.equal(auditB.metrics.actionCacheHits, 0);
      assert.equal(auditB.metrics.actionCacheLookups, 0);
      assert.equal(auditB.metrics.actionCacheEntries, 1);

      const auditMaster = JSON.parse((await mcp.handleJsonRpc({
        jsonrpc: '2.0', id: 8, method: 'tools/call',
        params: { name: 'browser_get_audit_logs', arguments: { limit: 10 } },
      }, masterCtx)).result.content[0].text);
      assert.equal(auditMaster.metrics.actionCacheHits, 1);
      assert.equal(auditMaster.metrics.actionCacheLookups, 2);
      assert.equal(auditMaster.metrics.actionCacheEntries, 2);

      // clearAiContainerData purges only the target partition's cache entries and flushes to disk with 0600
      const clearRes = await mcp.clearAiContainerData('persist:ai_client_a');
      assert.equal(clearRes.ok, true);
      assert.equal(clearRes.clearedActionCache, 1);
      assert.equal(mcp.actionCache.get('https://example.com/user/12345', 'click', '关注', { scope: 'persist:ai_client_a' }), null);
      assert.ok(mcp.actionCache.get('https://example.com/user/12345', 'click', '关注', { scope: 'persist:ai_client_b' }), 'other partition cache must remain intact');

      // Unified clearAiContainerData() (no partition arg) clears all AI partitions including built-in agent & MCP clients
      mcp.actionCache.recordSuccess('https://example.com/user/12345', 'click', '关注', {
        scope: 'persist:panvo_ai_agent',
        selector: 'button.follow',
      });
      const clearAllRes = await mcp.clearAiContainerData();
      assert.equal(clearAllRes.ok, true);
      assert.ok(clearAllRes.partitions.includes('persist:panvo_ai_agent'));
      assert.ok(clearAllRes.partitions.includes('persist:ai_client_b'));
      assert.equal(mcp.actionCache.get('https://example.com/user/12345', 'click', '关注', { scope: 'persist:ai_client_b' }), null);
      assert.equal(mcp.actionCache.get('https://example.com/user/12345', 'click', '关注', { scope: 'persist:panvo_ai_agent' }), null);
      if (process.platform !== 'win32') {
        assert.equal(fs.statSync(mcpCacheFile).mode & 0o777, 0o600);
      }
    } finally {
      try { fs.unlinkSync(mcpCacheFile); } catch {}
    }
  } finally {
    try { fs.unlinkSync(tmpFile); } catch {}
    try { fs.unlinkSync(legacyFile); } catch {}
  }
});

test('local-cmd /page/snapshot & /page/read: strips footer/ICP/SEO noise, defaults to interactive+viewport & skips text on query/includeText=0', async () => {
  const { CMD_HOST, handleLocalCmd, cleanExtractedText } = require('../src/main/local-cmd');

  // 1. cleanExtractedText strips ICP/legal/footer/SEO hot-search noise and deduplicates lines
  const noisy = [
    '「Panvo开发日记」EP01 空间多窗口浏览器',
    '「Panvo开发日记」EP01 空间多窗口浏览器',
    '开源免费，支持 macOS 与 Windows。',
    '暂时没有更多了',
    '广告投放',
    '用户服务协议',
    '隐私政策',
    '违法和不良信息举报：400-140-2108 feedback@douyin.com | 算法推荐专项举报',
    '京ICP备16016397号-3 | 信息网络传播视听节目许可证 0126733 | 电子营业执照',
    '京公网安备11010802050006号 | 互联网宗教信息服务许可证',
    '热门：抖音网页版抖音游戏常熟我重生了 #我重生了 #大学生 #儿童睡前故事 #绘本故事 #评分9.5分以上的小说',
  ].join('\n');

  const cleaned = cleanExtractedText(noisy, { maxChars: 1200 });
  assert.ok(cleaned.text.includes('「Panvo开发日记」EP01'), 'real content must be kept');
  assert.ok(cleaned.text.includes('开源免费'), 'real body line must be kept');
  assert.equal(cleaned.text.split('「Panvo开发日记」EP01').length - 1, 1, 'consecutive duplicate lines must be collapsed');
  for (const bad of ['京ICP备', '公网安备', '违法和不良信息举报', '广告投放', '用户服务协议', '暂时没有更多了', '热门：抖音网页版']) {
    assert.ok(!cleaned.text.includes(bad), `footer/SEO noise "${bad}" must be stripped`);
  }

  // 2. handleLocalCmd /page/snapshot & /page/read
  const longBody = '主内容段落。\n'.repeat(250) + noisy;
  const mockWc = {
    isDestroyed: () => false,
    getURL: () => 'https://example.com/creator',
    getTitle: () => 'Creator Page',
    debugger: {
      isAttached: () => true,
      attach: () => {},
      sendCommand: async () => ({}),
    },
    executeJavaScript: async (expr) => {
      const s = String(expr || '');
      if (s.includes('__panvoDomRefs') || s.includes('queryTokens')) {
        return {
          title: 'Creator Page',
          url: 'https://example.com/creator',
          elements: [{ domRefId: 'q_0', role: 'button', name: '关注', tag: 'button', rect: { x: 10, y: 10, width: 50, height: 30 } }],
          text: '',
          scopedToModal: false,
          modalLabel: '',
        };
      }
      if (s.includes('rawText')) {
        const extractText = !s.includes('if (false)');
        return {
          title: 'Creator Page',
          url: 'https://example.com/creator',
          description: 'desc',
          headings: ['Panvo'],
          rawText: extractText ? longBody : '',
        };
      }
      return null;
    },
  };

  const wins = new Map();
  wins.set(901, {
    id: 901,
    aiManaged: true,
    aiPartition: 'persist:muse',
    containerId: 'muse',
    url: 'https://example.com/creator',
    title: 'Creator Page',
    view: { webContents: mockWc },
  });

  const ctx = {
    wins,
    store: { settings: { mcp: { enabled: true }, museBridgePerms: { dom: 'allow' } } },
    getMuseProfileId: () => 'muse',
    getMainWin: () => null,
    mcpManager: null,
  };

  const parseJsonBody = (res) => {
    assert.ok(res && res.data && typeof res.data === 'object', 'response should include structured data');
    return res.data;
  };

  // Default /page/snapshot caps cleaned summary text to <= 1200 chars and strips footer noise
  const snapDefault = parseJsonBody(await handleLocalCmd(ctx, `https://${CMD_HOST}/page/snapshot?id=901`));
  assert.equal(snapDefault.ok, true);
  assert.ok(snapDefault.text.length <= 1200, 'default snapshot summary text must be capped at 1200 chars');
  assert.ok(!snapDefault.text.includes('京ICP备'), 'default snapshot must strip ICP noise');

  // /page/snapshot with query skips page text by default
  const snapQuery = parseJsonBody(await handleLocalCmd(ctx, `https://${CMD_HOST}/page/snapshot?id=901&query=%E5%85%B3%E6%B3%A8`));
  assert.equal(snapQuery.ok, true);
  assert.equal(snapQuery.text, '', 'query snapshot should omit page text by default');
  assert.equal(snapQuery.textLength, 0);

  // /page/snapshot with includeText=0 skips page text
  const snapNoText = parseJsonBody(await handleLocalCmd(ctx, `https://${CMD_HOST}/page/snapshot?id=901&includeText=0`));
  assert.equal(snapNoText.text, '');
  assert.equal(snapNoText.textLength, 0);

  // /page/read strips footer noise by default, while raw=1 keeps raw text
  const readCleaned = parseJsonBody(await handleLocalCmd(ctx, `https://${CMD_HOST}/page/read?id=901`));
  assert.equal(readCleaned.ok, true);
  assert.ok(!readCleaned.text.includes('京ICP备'), '/page/read default should strip ICP noise');
  const readRaw = parseJsonBody(await handleLocalCmd(ctx, `https://${CMD_HOST}/page/read?id=901&raw=1`));
  assert.equal(readRaw.ok, true);
  assert.ok(readRaw.text.includes('京ICP备'), '/page/read?raw=1 should preserve raw text');
});

test('ext-mcp-bridge: generic MV3 extension (Frame & Service Worker) shares unified permissions, audit, cross-container & anti-bot guards', async () => {
  const { Module } = require('./_electron-mock');
  const handlers = new Map();
  const swHandlers = new Map();
  const prevLoad = Module._load;
  const bridgePath = require.resolve('../src/main/ext-mcp-bridge');
  delete require.cache[bridgePath];

  const genericExtId = 'abcdefghijklmnopabcdefghijklmnop';
  const installedList = [{ id: genericExtId, name: 'Generic MV3 Agent' }];
  const fakeSession = {
    extensions: { getAllExtensions: () => installedList },
    registerPreloadScript: () => {},
    serviceWorkers: {
      getAllRunning: () => ({}),
      on: () => {},
    },
  };

  Module._load = function (request, parent, isMain) {
    if (request === 'electron') {
      return {
        app: { isReady: () => true, getVersion: () => '1.0.0' },
        ipcMain: { handle: (ch, fn) => handlers.set(ch, fn) },
        session: { fromPartition: () => fakeSession },
        Notification: { isSupported: () => false },
        nativeImage: { createFromBuffer: () => ({ getSize: () => ({ width: 800, height: 600 }) }) },
      };
    }
    return prevLoad.apply(this, arguments);
  };

  try {
    const { registerExtMcpBridge, assertExtSender } = require('../src/main/ext-mcp-bridge');

    const audits = [];
    const permCalls = [];
    let allowCrossWrite = false;

    const makeTabWc = (wcId, url) => {
      let attached = false;
      const listeners = new Map();
      return {
        id: wcId,
        isDestroyed: () => false,
        getURL: () => url,
        getTitle: () => 'Test Page',
        debugger: {
          isAttached: () => attached,
          attach: () => { attached = true; },
          detach: () => { attached = false; },
          on: (ev, fn) => listeners.set(ev, fn),
          sendCommand: async (method) => ({ ok: true, method }),
          _emit: (ev, ...args) => listeners.get(ev)?.(...args),
        },
        executeJavaScript: async () => true,
      };
    };

    const aiWc = makeTabWc(501, 'https://example.com/dashboard');
    const personalWc = makeTabWc(502, 'https://bank.example.com/account');
    const incognitoWc = makeTabWc(503, 'https://example.com/private');
    const googleLoginWc = makeTabWc(504, 'https://accounts.google.com/v3/signin/identifier');

    const wins = new Map([
      [11, { id: 11, title: 'Gemini Tab', url: 'https://example.com/dashboard', aiManaged: true, aiOwnerClientId: 'gemini', aiOwnerClientName: 'Gemini', profileId: 'ai_gemini', incognito: false, humanTakeover: false, view: { webContents: aiWc } }],
      [12, { id: 12, title: 'Personal Bank', url: 'https://bank.example.com/account', aiManaged: false, profileId: '', incognito: false, humanTakeover: false, view: { webContents: personalWc } }],
      [13, { id: 13, title: 'Incognito', url: 'https://example.com/private', aiManaged: true, aiOwnerClientId: 'gemini', incognito: true, humanTakeover: false, view: { webContents: incognitoWc } }],
      [14, { id: 14, title: 'Google Login', url: 'https://accounts.google.com/v3/signin/identifier', aiManaged: true, aiOwnerClientId: 'gemini', aiOwnerClientName: 'Gemini', incognito: false, humanTakeover: false, view: { webContents: googleLoginWc } }],
    ]);

    const ctx = {
      PARTITION: 'persist:panvo',
      session: fakeSession,
      wins,
      focusedId: 11,
      findMuseExtension: () => null, // Muse NOT installed — must still work for generic MV3 extension
      getMuseProfileId: () => 'muse',
      checkMuseCdpPermission: async (opts) => {
        permCalls.push(opts);
        if (opts.forceAsk) {
          return allowCrossWrite ? { allowed: true } : { allowed: false, reason: 'USER_DENIED_CROSS_CONTAINER' };
        }
        return { allowed: true };
      },
      mcpManager: {
        recordBridgeAudit: (entry) => audits.push(entry),
      },
    };

    const bridge = registerExtMcpBridge(ctx);

    // 1. Reject non-extension & uninstalled extension senders
    assert.throws(() => assertExtSender({ sender: { getURL: () => 'https://evil.example.com/' } }, ctx), /FORBIDDEN/);
    assert.throws(() => assertExtSender({ sender: { getURL: () => 'chrome-extension://zzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzz/panel.html' } }, ctx), /FORBIDDEN/);

    // 2. Generic MV3 Frame sender passes auth, attach, read-only CDP, cross-container write confirm, and detach
    const frameEvent = {
      sender: {
        getURL: () => `chrome-extension://${genericExtId}/sidepanel.html`,
        isDestroyed: () => false,
        send: () => {},
        once: () => {},
      },
    };
    const attachRes = await handlers.get('ext:cdp-attach')(frameEvent, { tabId: 501 }, '1.3');
    assert.equal(attachRes.ok, true);
    assert.equal(audits[audits.length - 1].clientId, `ext_${genericExtId.slice(0, 12)}`);
    assert.match(audits[audits.length - 1].clientName, /Generic MV3 Agent/);

    // Cross-container read-only CDP succeeds without forceAsk
    const roRes = await handlers.get('ext:cdp-send-command')(frameEvent, { tabId: 501 }, 'DOM.getDocument', {});
    assert.equal(roRes.ok, true);
    assert.equal(permCalls[permCalls.length - 1].forceAsk, false);

    // Cross-container write CDP forces user confirmation and blocks when denied
    await assert.rejects(
      () => handlers.get('ext:cdp-send-command')(frameEvent, { tabId: 501 }, 'Input.dispatchMouseEvent', { type: 'mousePressed', x: 10, y: 10 }),
      /USER_DENIED_CROSS_CONTAINER/
    );
    assert.equal(permCalls[permCalls.length - 1].forceAsk, true);
    assert.equal(permCalls[permCalls.length - 1].crossContainerOwner, 'Gemini');

    // Once user approves, cross-container write succeeds
    allowCrossWrite = true;
    const writeRes = await handlers.get('ext:cdp-send-command')(frameEvent, { tabId: 501 }, 'Input.dispatchMouseEvent', { type: 'mousePressed', x: 10, y: 10 });
    assert.equal(writeRes.ok, true);
    allowCrossWrite = false;

    const detachRes = await handlers.get('ext:cdp-detach')(frameEvent, { tabId: 501 });
    assert.equal(detachRes.ok, true);

    // 3. Generic MV3 Service Worker sender via wireServiceWorkerIpc (sw.ipc.handle)
    const swEventsReceived = [];
    const fakeSw = {
      scope: `chrome-extension://${genericExtId}/`,
      send: (ch, payload) => swEventsReceived.push({ ch, payload }),
      ipc: { handle: (ch, fn) => swHandlers.set(ch, fn) },
    };
    bridge.wireServiceWorkerIpc(fakeSw);
    const swAttach = await swHandlers.get('ext:cdp-attach')({}, { tabId: 501 }, '1.3');
    assert.equal(swAttach.ok, true);
    const swRead = await swHandlers.get('ext:cdp-send-command')({}, { tabId: 501 }, 'DOM.getDocument', {});
    assert.equal(swRead.ok, true);
    aiWc.debugger._emit('message', {}, 'Page.loadEventFired', { timestamp: 1 });
    assert.ok(swEventsReceived.some(e => e.ch === 'ext:cdp-event' && e.payload.method === 'Page.loadEventFired'), 'SW subscriber must receive CDP events');
    const swDetach = await swHandlers.get('ext:cdp-detach')({}, { tabId: 501 });
    assert.equal(swDetach.ok, true);

    // 4. Personal & incognito windows remain strictly forbidden
    await assert.rejects(() => handlers.get('ext:cdp-attach')(frameEvent, { tabId: 502 }), /FORBIDDEN/);
    await assert.rejects(() => swHandlers.get('ext:cdp-attach')({}, { tabId: 503 }), /FORBIDDEN/);

    // 5. Anti-bot ANTI_BOT_CDP_BLOCKED remains enforced on both attach and sendCommand
    await assert.rejects(() => handlers.get('ext:cdp-attach')(frameEvent, { tabId: 504 }), /ANTI_BOT_CDP_BLOCKED/);
    assert.equal(audits[audits.length - 1].status, 'denied');
    await assert.rejects(() => swHandlers.get('ext:cdp-send-command')({}, { tabId: 504 }, 'DOM.getDocument', {}), /ANTI_BOT_CDP_BLOCKED/);
    assert.equal(audits[audits.length - 1].status, 'denied');
  } finally {
    Module._load = prevLoad;
    delete require.cache[bridgePath];
  }
});

test('panvo_agent call chain: drawer zoom=1 guard, sleeping drawer click/scroll fallback, scroll progress/hint, actionSummary & permission isolation', () => withNodeKeepAlive(async () => {
  const fakeStore = {
    settings: {
      mcp: {
        enabled: true,
        token: 'master-agent-test-token',
        defaultWindowLocation: 'drawer',
        clients: [
          { id: 'other-bot', name: 'OtherBot', token: 'tok-other-bot', scopes: ['read', 'interact'], enabled: true },
        ],
        toolPermissions: {
          browser_close: 'deny',
        },
      },
    },
  };
  const wins = new Map();
  const fakeMainWin = {
    isDestroyed: () => false,
    isFocused: () => true,
    webContents: { isDestroyed: () => false, send: () => {} },
  };

  let curUrl = HTTPS + 'agent-demo.local/list';
  let curTitle = 'Agent Demo List';
  let curZoom = 1;
  let domEpoch = 10;
  let domClickFallbackCount = 0;
  let mouseWheelCalls = 0;
  let containerScrollY = 0;
  const containerMaxY = 600;
  const wcListeners = new Map();

  const makeAgentWc = () => ({
    isDestroyed: () => false,
    getURL: () => curUrl,
    getTitle: () => curTitle,
    getZoomFactor: () => curZoom,
    setZoomFactor: (z) => { curZoom = z; },
    isLoadingMainFrame: () => false,
    loadURL: async (u) => { curUrl = u; },
    on: (ev, fn) => {
      if (!wcListeners.has(ev)) wcListeners.set(ev, new Set());
      wcListeners.get(ev).add(fn);
    },
    once: () => {},
    removeListener: (ev, fn) => { wcListeners.get(ev)?.delete(fn); },
    emit: (ev, ...args) => { for (const fn of (wcListeners.get(ev) || [])) fn(...args); },
    executeJavaScript: async (code) => {
      const s = String(code || '');
      if (s.includes('__panvoEpochProbe')) {
        return { __panvoEpochProbe: true, epoch: domEpoch, scrollY: containerScrollY, modalSig: '' };
      }
      if (s.includes('__panvoProbe') || s.includes('hasModal')) {
        return { __panvoProbe: true, hasModal: false, toasts: [], epoch: domEpoch };
      }
      return null;
    },
    debugger: {
      isAttached: () => true,
      attach: () => {},
      on: () => {},
      sendCommand: async (method, params) => {
        if (method === 'Input.dispatchMouseEvent') {
          if (params?.type === 'mouseWheel') mouseWheelCalls++;
          // Simulate sleeping drawer silently dropping mousePressed/mouseReleased (no URL/DOM mutation)
          return {};
        }
        if (method === 'Input.insertText' || method === 'Input.dispatchKeyEvent') {
          return {};
        }
        if (method === 'Runtime.evaluate') {
          const expr = String(params?.expression || '');
          // 1. Selector resolution for click
          if (expr.includes('document.querySelectorAll("#go-detail")')) {
            return {
              result: {
                value: {
                  x: 240,
                  y: 180,
                  rect: { x: 200, y: 164, width: 80, height: 32 },
                  meta: { role: 'link', tag: 'a', name: '查看详情', selector: '#go-detail' },
                },
              },
            };
          }
          // 2. Occlusion check & blank-link check
          if (expr.includes('document.elementsFromPoint')) {
            return { result: { value: { occluded: false } } };
          }
          if (expr.includes('closest(\'a[href]\')') || expr.includes('target === \'_blank\'')) {
            return { result: { value: null } };
          }
          // 3. DOM click fallback (el.click())
          if (expr.includes('el.click()') && expr.includes('#go-detail')) {
            domClickFallbackCount++;
            domEpoch += 1;
            curUrl = HTTPS + 'agent-demo.local/detail/42';
            curTitle = '详情页 42';
            return { result: { value: { ok: true, method: 'selector' } } };
          }
          // 4. scrollWindowOrContainerFallback (simulate fixed window + inner scrollable container)
          if (expr.includes('querySelectorAll(\'main, section, article, div\')')) {
            const dyMatch = expr.match(/const dy = (-?\d+);/);
            const toMatch = expr.match(/const to = ("[^"]*");/);
            const dy = dyMatch ? Number(dyMatch[1]) : 0;
            const to = toMatch ? JSON.parse(toMatch[1]) : '';
            const beforeY = containerScrollY;
            if (to === 'top') containerScrollY = 0;
            else if (to === 'bottom') containerScrollY = containerMaxY;
            else containerScrollY = Math.max(0, Math.min(containerMaxY, containerScrollY + dy));
            const moved = containerScrollY !== beforeY;
            if (moved) domEpoch += 1;
            return {
              result: {
                value: {
                  x: 0,
                  y: containerScrollY,
                  beforeX: 0,
                  beforeY,
                  width: 1280,
                  height: 800,
                  scrollHeight: 1400,
                  maxY: containerMaxY,
                  atTop: containerScrollY <= 2,
                  atBottom: containerScrollY >= containerMaxY - 2,
                  progressPct: Math.round((containerScrollY / containerMaxY) * 100),
                  moved,
                  container: 'div#feed-scroll',
                },
              },
            };
          }
          // 5. readScrollState
          if (expr.includes('document.scrollingElement')) {
            return {
              result: {
                value: {
                  x: 0,
                  y: 0,
                  width: 1280,
                  height: 800,
                  scrollWidth: 1280,
                  scrollHeight: 800,
                  maxY: 0,
                  atTop: true,
                  atBottom: true,
                  progressPct: 100,
                },
              },
            };
          }
          return { result: { value: null } };
        }
        return {};
      },
    },
  });

  let nextId = 700;
  const mcp = createMcpManager({
    app: { getVersion: () => '1.0.11' },
    wins,
    getMainWin: () => fakeMainWin,
    getStore: () => fakeStore,
    saveStore: () => {},
    createWin: (url, _a, _b, _c, _d, opts = {}) => {
      const id = nextId++;
      const wc = makeAgentWc();
      const tab = {
        id,
        title: curTitle,
        url,
        aiManaged: true,
        aiOwnerClientId: opts.clientId,
        aiOwnerClientName: opts.clientName,
        aiPartition: opts.partition,
        aiPip: false,
        aiLocation: 'desktop',
        aiRendering: true,
        zoom: 1,
        effectiveZoom: 1,
        bounds: { x: 0, y: 0, width: 1280, height: 800 },
        view: {
          webContents: wc,
          setVisible: () => {},
          setBounds: (b) => { tab.bounds = b; },
        },
      };
      wins.set(id, tab);
      return id;
    },
    closeWin: (id) => { wins.delete(id); },
    normalizeInput: s => s,
    sendState: () => {},
  });

  const agentCtx = {
    clientId: 'panvo_agent',
    name: 'Panvo 助手',
    partition: 'persist:ai_panvo_agent',
    scopes: ['read', 'interact'],
  };

  // 1. panvo_agent opens a window -> defaults to sleeping drawer, MUST keep zoomFactor = 1 (never 0.36)
  const openRes = await mcp.handleToolCall('browser_open', { url: curUrl, waitForLoad: false }, agentCtx);
  const opened = JSON.parse(openRes.content[0].text);
  assert.equal(opened.location, 'drawer');
  assert.equal(opened.rendering, false);
  const tab = wins.get(opened.winId);
  assert.equal(tab.aiLocation, 'drawer');
  assert.equal(curZoom, 1, 'drawer window must keep 1x zoom instead of shrinking to 0.36 PiP zoom');
  assert.ok(opened.actionSummary && !opened.actionSummary.includes('browser_open'), 'actionSummary should be human-readable');

  // Emitting dom-ready and did-finish-load on drawer window must also preserve zoomFactor = 1
  tab.view.webContents.emit('dom-ready');
  tab.view.webContents.emit('did-finish-load');
  assert.equal(curZoom, 1, 'dom-ready / did-finish-load must not shrink drawer window zoom');

  // 2. Sleeping drawer browser_click: resets abnormal zoom (0.36 -> 1) and triggers dom-click fallback
  curZoom = 0.36;
  const clickRes = await mcp.handleToolCall('browser_click', { winId: opened.winId, selector: '#go-detail' }, agentCtx);
  const clicked = JSON.parse(clickRes.content[0].text);
  assert.equal(curZoom, 1, 'browser_click must reset abnormal drawer zoom before interacting');
  assert.equal(domClickFallbackCount, 1, 'sleeping drawer click with no CDP effect must trigger dom-click fallback');
  assert.equal(clicked.clickFallback, 'dom-click');
  assert.equal(clicked.pageChanges.urlChanged, true);
  assert.ok(clicked.pageChanges.summary && clicked.pageChanges.summary.includes('详情页 42'));
  assert.ok(clicked.actionSummary && clicked.actionSummary.includes('查看详情'));

  // 3. Sleeping drawer browser_scroll: skips unreliable mouseWheel, scrolls inner container, reports progress & bottom hint
  const scroll1Res = await mcp.handleToolCall('browser_scroll', { winId: opened.winId, deltaY: 400 }, agentCtx);
  const scroll1 = JSON.parse(scroll1Res.content[0].text);
  assert.equal(mouseWheelCalls, 0, 'sleeping drawer should bypass unreliable mouseWheel');
  assert.equal(scroll1.moved, true);
  assert.equal(scroll1.scrollFallback, 'drawer-dom-scroll');
  assert.equal(scroll1.scrollContainer, 'div#feed-scroll');
  assert.equal(scroll1.position.y, 400);
  assert.equal(scroll1.delta.y, 400);
  assert.equal(scroll1.atBottom, false);
  assert.ok(scroll1.actionSummary && scroll1.actionSummary.includes('向下滚动'));

  // Scroll again to hit bottom
  const scroll2Res = await mcp.handleToolCall('browser_scroll', { winId: opened.winId, deltaY: 400 }, agentCtx);
  const scroll2 = JSON.parse(scroll2Res.content[0].text);
  assert.equal(scroll2.moved, true);
  assert.equal(scroll2.atBottom, true);
  assert.equal(scroll2.progressPct, 100);

  // Scroll past bottom -> moved: false + explicit hint telling agent to stop scrolling
  const scroll3Res = await mcp.handleToolCall('browser_scroll', { winId: opened.winId, deltaY: 400 }, agentCtx);
  const scroll3 = JSON.parse(scroll3Res.content[0].text);
  assert.equal(scroll3.moved, false);
  assert.equal(scroll3.scrolled, false);
  assert.equal(scroll3.atBottom, true);
  assert.ok(scroll3.hint && scroll3.hint.includes('底部'), 'must return explicit bottom hint to stop infinite scroll loops');

  // 4. browser_type actionSummary must not leak sensitive input text
  const typeRes = await mcp.handleToolCall('browser_type', { winId: opened.winId, text: 'SecretPass123!' }, agentCtx);
  const typed = JSON.parse(typeRes.content[0].text);
  assert.ok(typed.actionSummary && typed.actionSummary.includes('14'));
  assert.ok(!typed.actionSummary.includes('SecretPass123!'), 'actionSummary must never leak typed text');

  // 5. 3-state permission deny & container isolation remain intact for panvo_agent
  await assert.rejects(
    () => mcp.handleToolCall('browser_close', { winId: opened.winId }, agentCtx),
    /TOOL_DISABLED/
  );
  const otherWin = {
    id: 999,
    title: 'Other AI Win',
    url: HTTPS + 'other.local',
    aiManaged: true,
    aiOwnerClientId: 'other-bot',
    aiOwnerClientName: 'OtherBot',
    aiPartition: 'persist:ai_other_bot',
    view: { webContents: makeAgentWc(), setVisible: () => {}, setBounds: () => {} },
  };
  wins.set(999, otherWin);
  await assert.rejects(
    () => mcp.handleToolCall('browser_scroll', { winId: 999, deltaY: 400 }, agentCtx),
    /WINDOW_OWNED_BY_OTHER/
  );
}));

test('Desktop -> Drawer bug fixes: PiP bounds/zoom restore, takeover auto-resolve, silent wake guard, screenshot retry', () => withNodeKeepAlive(async () => {
  const fakeStore = {
    settings: {
      mcp: {
        enabled: true,
        token: 'master-drawer-bug-token',
        toolPermissions: { ...LEGACY_ALLOW_PERMS },
      },
    },
  };
  const wins = new Map();
  const fakeMainWin = {
    isDestroyed: () => false,
    isFocused: () => true,
    webContents: { isDestroyed: () => false, send: () => {} },
  };

  let curZoom = 0.32;
  let shotAttempts = 0;
  let wakeCountDuringShot = 0;
  let viewBounds = { x: 120, y: 120, width: 340, height: 240 };
  const wc = {
    isDestroyed: () => false,
    getURL: () => HTTPS + 'drawer-bug.local/app',
    getTitle: () => 'Drawer Bug Test',
    getZoomFactor: () => curZoom,
    setZoomFactor: (z) => { curZoom = z; },
    isLoadingMainFrame: () => false,
    loadURL: async () => {},
    on: () => {},
    once: () => {},
    removeListener: () => {},
    capturePage: async () => ({
      getSize: () => ({ width: 1280, height: 800 }),
      toPNG: () => Buffer.from('FALLBACK_PNG'),
      toJPEG: () => Buffer.from('FALLBACK_JPG'),
    }),
    executeJavaScript: async (code) => {
      const s = String(code || '');
      if (s.includes('requestAnimationFrame')) return true;
      if (s.includes('window.innerWidth')) return { width: 1280, height: 800, devicePixelRatio: 1 };
      return { ok: true };
    },
    debugger: {
      isAttached: () => true,
      attach: () => {},
      on: () => {},
      sendCommand: async (method) => {
        if (method === 'Page.captureScreenshot') {
          shotAttempts += 1;
          wakeCountDuringShot = mcp.windowSurface.getWakeCount(777);
          if (shotAttempts === 1) throw new Error('transient blank frame');
          return { data: Buffer.from('RETRY_OK_JPG').toString('base64') };
        }
        if (method === 'Runtime.evaluate') {
          return { result: { value: { width: 1280, height: 800, devicePixelRatio: 1 } } };
        }
        return {};
      },
    },
  };

  const tab = {
    id: 777,
    title: 'Drawer Bug Test',
    url: HTTPS + 'drawer-bug.local/app',
    aiManaged: true,
    aiOwnerClientId: 'panvo_agent',
    aiOwnerClientName: 'Panvo 助手',
    aiPartition: 'persist:ai_panvo_agent',
    aiPip: true,
    aiLocation: 'desktop',
    aiRendering: true,
    aiNormalZoom: 1,
    aiDesktopBounds: { x: 120, y: 120, width: 340, height: 240 },
    zoom: 0.32,
    effectiveZoom: 0.32,
    bounds: { x: 120, y: 120, width: 340, height: 240 },
    view: {
      webContents: wc,
      setVisible: () => {},
      setBounds: (b) => { viewBounds = { ...b }; },
      getBounds: () => ({ ...viewBounds }),
    },
  };
  wins.set(777, tab);

  const mcp = createMcpManager({
    app: { getVersion: () => '1.0.11' },
    wins,
    getMainWin: () => fakeMainWin,
    getStore: () => fakeStore,
    saveStore: () => {},
    createWin: () => 777,
    closeWin: (id) => { wins.delete(id); },
    normalizeInput: s => s,
    sendState: () => {},
  });

  const agentCtx = {
    clientId: 'panvo_agent',
    name: 'Panvo 助手',
    partition: 'persist:ai_panvo_agent',
    scopes: ['read', 'interact'],
  };

  // 1. Moving desktop PiP window (340x240, zoom=0.32) with manual humanTakeover to drawer restores 1280x800 + zoom=1, clears manual lock, and preserves aiDesktopBounds
  tab.humanTakeover = true;
  const moveRes = mcp.windowSurface.setLocation(777, 'drawer');
  assert.equal(moveRes.ok, true);
  assert.equal(tab.aiLocation, 'drawer');
  assert.equal(tab.humanTakeover, false, 'returning to drawer without pending takeover must unlock humanTakeover');
  assert.deepEqual(tab.aiDesktopBounds, { x: 120, y: 120, width: 340, height: 240 }, 'desktop PiP bounds must be preserved for next popup');
  assert.equal(tab.bounds.width, 1280, 'drawer logical width must restore to 1280');
  assert.equal(tab.bounds.height, 800, 'drawer logical height must restore to 800');
  assert.equal(curZoom, 1, 'drawer zoom must restore to aiNormalZoom (1)');

  // 2. browser_screenshot on sleeping drawer wakes silently (getWakeCount > 0) and retries once on transient CDP error
  const shotRes = await mcp.handleToolCall('browser_screenshot', { winId: 777, format: 'jpeg' }, agentCtx);
  assert.equal(shotAttempts, 2, 'Page.captureScreenshot should retry once on transient failure');
  assert.ok(wakeCountDuringShot > 0, 'withSilentWake must keep getWakeCount > 0 during screenshot');
  assert.equal(mcp.windowSurface.getWakeCount(777), 0, 'wakeCount must return to 0 after screenshot');
  assert.equal(Buffer.from(shotRes.content[0].data, 'base64').toString(), 'RETRY_OK_JPG');
  assert.equal(JSON.parse(shotRes.content[1].text).fallback, undefined);
}));

test('MCP local_exec tools: default deny, container isolation, fail-closed, sensitive & boundary guard, high-risk approval, exec & audit', withNodeKeepAlive(async () => {
  const { DEFAULT_TOOL_PERMISSIONS, TOOL_PERMISSION_GROUPS, TOOL_SCOPES, ALL_SCOPES } = require('../src/main/mcp-tools');
  assert.equal(DEFAULT_TOOL_PERMISSIONS.local_run_shell, 'deny');
  assert.equal(DEFAULT_TOOL_PERMISSIONS.local_run_code, 'deny');
  assert.equal(DEFAULT_TOOL_PERMISSIONS.local_workspace_file, 'deny');
  assert.equal(TOOL_SCOPES.local_run_shell, 'local_exec');
  assert.equal(TOOL_SCOPES.local_run_code, 'local_exec');
  assert.equal(TOOL_SCOPES.local_workspace_file, 'local_exec');
  assert.ok(ALL_SCOPES.includes('local_exec'));
  const localGroup = TOOL_PERMISSION_GROUPS.find(g => g.id === 'local');
  assert.ok(localGroup && localGroup.tools.length === 3);
  assert.ok(localGroup.tools.every(t => t.defaultState === 'deny'));

  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'panvo-mcp-local-'));
  const wsA = path.join(tmpRoot, 'ws-a');
  const outsideDir = path.join(tmpRoot, 'outside');
  const fakeUserData = path.join(tmpRoot, 'PanvoUserData');
  fs.mkdirSync(wsA, { recursive: true });
  fs.mkdirSync(outsideDir, { recursive: true });
  fs.mkdirSync(fakeUserData, { recursive: true });
  fs.writeFileSync(path.join(outsideDir, 'secret.txt'), 'OUTSIDE_DATA', 'utf8');
  fs.writeFileSync(path.join(wsA, '.env'), 'SECRET_KEY=supersecret', 'utf8');
  fs.writeFileSync(path.join(fakeUserData, 'panvo-store.json'), '{}', 'utf8');

  try {
    const emittedEvents = [];
    const fakeMainWin = {
      isDestroyed: () => false,
      webContents: {
        isDestroyed: () => false,
        send: (_ch, payload) => { emittedEvents.push(payload); },
      },
    };
    const fakeStore = {
      profiles: [
        { id: 'ai_alpha', name: 'Alpha', kind: 'ai', partition: 'persist:cayo_prof_ai_alpha' },
        { id: 'ai_beta', name: 'Beta', kind: 'ai', partition: 'persist:cayo_prof_ai_beta' },
      ],
      settings: {
        mcp: {
          enabled: true,
          port: 19527,
          token: 'panvo_master_local_test_token_123456',
          allowEval: false,
          toolPermissions: {},
          toolPermissionsByProfile: {},
          localWorkspaceFoldersByProfile: {},
          clients: [],
        },
      },
    };

    const mcp = createMcpManager({
      app: { getVersion: () => '1.0.14', getPath: (k) => (k === 'userData' ? fakeUserData : os.tmpdir()) },
      getUserDataDir: () => fakeUserData,
      wins: new Map(),
      getMainWin: () => fakeMainWin,
      getStore: () => fakeStore,
      saveStore: () => {},
      createWin: () => 1,
      closeWin: () => {},
      normalizeInput: s => s,
      sendState: () => {},
    });

    // Newly added client does NOT automatically receive local_exec scope
    const addAlpha = mcp.addClient({ name: 'Alpha', profileId: 'ai_alpha' });
    const addBeta = mcp.addClient({ name: 'Beta', profileId: 'ai_beta' });
    assert.equal(addAlpha.client.scopes.includes('local_exec'), false);
    assert.equal(addBeta.client.scopes.includes('local_exec'), false);

    const alphaCtx = {
      clientId: addAlpha.client.id,
      profileId: 'ai_alpha',
      name: 'Alpha',
      partition: 'persist:cayo_prof_ai_alpha',
      scopes: addAlpha.client.scopes,
    };
    const betaCtx = {
      clientId: addBeta.client.id,
      profileId: 'ai_beta',
      name: 'Beta',
      partition: 'persist:cayo_prof_ai_beta',
      scopes: addBeta.client.scopes,
    };

    // 1. Default deny for all 3 local tools + audit recorded
    await assert.rejects(
      () => mcp.handleToolCall('local_run_shell', { command: 'echo hi' }, alphaCtx),
      /TOOL_DISABLED/
    );
    await assert.rejects(
      () => mcp.handleToolCall('local_workspace_file', { action: 'list', path: '.' }, alphaCtx),
      /TOOL_DISABLED/
    );

    // 2. Enable allow for Alpha only, WITHOUT bound folders -> fail-closed!
    await mcp.updateConfig({
      profileId: 'ai_alpha',
      toolPermissions: {
        local_run_shell: 'allow',
        local_run_code: 'allow',
        local_workspace_file: 'allow',
      },
    });
    await assert.rejects(
      () => mcp.handleToolCall('local_run_shell', { command: 'echo hi' }, alphaCtx),
      /LOCAL_WORKSPACE_REQUIRED/
    );
    await assert.rejects(
      () => mcp.handleToolCall('local_workspace_file', { action: 'list', path: '.' }, alphaCtx),
      /LOCAL_WORKSPACE_REQUIRED/
    );

    // 3. Cross-container isolation: Beta still denied
    await assert.rejects(
      () => mcp.handleToolCall('local_run_shell', { command: 'echo hi' }, betaCtx),
      /TOOL_DISABLED/
    );

    // 4. Sensitive folders blocked on updateConfig (~/.ssh, ~/.aws, Panvo userData)
    const updRes = await mcp.updateConfig({
      profileId: 'ai_alpha',
      addLocalWorkspaceFolders: [
        wsA,
        path.join(os.homedir(), '.ssh'),
        path.join(os.homedir(), '.aws'),
        fakeUserData,
      ],
    });
    assert.deepEqual(updRes.localWorkspaceFoldersByProfile.ai_alpha, [path.resolve(wsA)]);
    assert.ok(Array.isArray(updRes.blockedWorkspaceFolders) && updRes.blockedWorkspaceFolders.length === 3);

    // 5. Out-of-bounds directory traversal & sensitive files blocked
    await assert.rejects(
      () => mcp.handleToolCall('local_workspace_file', { action: 'read', path: path.join(outsideDir, 'secret.txt') }, alphaCtx),
      /LOCAL_PATH_BLOCKED/
    );
    await assert.rejects(
      () => mcp.handleToolCall('local_workspace_file', { action: 'read', path: '../outside/secret.txt' }, alphaCtx),
      /LOCAL_PATH_BLOCKED/
    );
    await assert.rejects(
      () => mcp.handleToolCall('local_workspace_file', { action: 'read', path: '.env' }, alphaCtx),
      /LOCAL_PATH_BLOCKED/
    );
    await assert.rejects(
      () => mcp.handleToolCall('local_workspace_file', { action: 'read', path: path.join(fakeUserData, 'panvo-store.json') }, alphaCtx),
      /LOCAL_PATH_BLOCKED/
    );
    await assert.rejects(
      () => mcp.handleToolCall('local_workspace_file', { action: 'read', path: path.join(os.homedir(), '.ssh', 'id_rsa') }, alphaCtx),
      /LOCAL_PATH_BLOCKED/
    );

    // 6. Normal local_workspace_file write / read / stat / list
    const writeRes = await mcp.handleToolCall(
      'local_workspace_file',
      { action: 'write', path: 'hello.txt', content: 'hello panvo\n' },
      alphaCtx
    );
    const writeParsed = JSON.parse(writeRes.content[0].text);
    assert.equal(writeParsed.ok, true);

    const readRes = await mcp.handleToolCall(
      'local_workspace_file',
      { action: 'read', path: 'hello.txt' },
      alphaCtx
    );
    const readParsed = JSON.parse(readRes.content[0].text);
    assert.equal(readParsed.ok, true);
    assert.equal(readParsed.content, 'hello panvo\n');

    // 7. Normal local_run_shell & local_run_code inside bound folder
    const shellRes = await mcp.handleToolCall(
      'local_run_shell',
      { command: 'echo MCP_SHELL_OK' },
      alphaCtx
    );
    const shellParsed = JSON.parse(shellRes.content[0].text);
    assert.equal(shellParsed.ok, true);
    assert.equal(shellParsed.exitCode, 0);
    assert.match(shellParsed.stdout, /MCP_SHELL_OK/);

    const codeRes = await mcp.handleToolCall(
      'local_run_code',
      { language: 'node', code: 'console.log("MCP_NODE_OK")' },
      alphaCtx
    );
    const codeParsed = JSON.parse(codeRes.content[0].text);
    assert.equal(codeParsed.ok, true);
    assert.equal(codeParsed.exitCode, 0);
    assert.match(codeParsed.stdout, /MCP_NODE_OK/);

    // 8. High-risk command under `allow` MUST STILL trigger approval with allowTimed=false
    const prevCount = emittedEvents.length;
    const highRiskPromise = mcp.handleToolCall(
      'local_run_shell',
      { command: 'rm -rf ./nonexistent-target-for-test' },
      alphaCtx
    );
    await new Promise(r => setImmediate(r));
    const approvalEv = emittedEvents.slice(prevCount).find(e => e && e.type === 'local-exec-permission-requested');
    assert.ok(approvalEv, 'High-risk command must emit local-exec-permission-requested even under allow');
    assert.equal(approvalEv.risk, 'high');
    assert.equal(approvalEv.allowTimed, false);
    assert.equal(approvalEv.command, 'rm -rf ./nonexistent-target-for-test');
    assert.ok(approvalEv.cwd);

    await mcp.resolveApproval(approvalEv.id, 'deny');
    await assert.rejects(() => highRiskPromise, /TOOL_PERMISSION_DENIED/);

    // 9. Audit logs recorded all calls (denied, blocked, ok with exitCode + durationMs)
    const alphaLogs = mcp.getAuditLogs({ profileId: 'ai_alpha', limit: 50 });
    assert.ok(alphaLogs.some(l => l.tool === 'local_run_shell' && l.status === 'denied' && /TOOL_DISABLED/.test(l.error || '')));
    assert.ok(alphaLogs.some(l => l.tool === 'local_run_shell' && l.status === 'blocked' && /LOCAL_WORKSPACE_REQUIRED/.test(l.error || '')));
    assert.ok(alphaLogs.some(l => l.tool === 'local_workspace_file' && l.status === 'blocked' && /LOCAL_PATH_BLOCKED/.test(l.error || '')));
    assert.ok(alphaLogs.some(l => l.tool === 'local_run_shell' && l.status === 'ok' && l.exitCode === 0 && typeof l.durationMs === 'number'));
    assert.ok(alphaLogs.some(l => l.tool === 'local_run_shell' && l.status === 'denied' && l.risk === 'high'));

    // 10. file:// URL guard: allowed strictly inside container's bound workspace folder, blocked outside / sensitive / unbound
    const demoHtml = path.join(wsA, 'demo.html');
    fs.writeFileSync(demoHtml, '<h1>Hello</h1>', 'utf8');
    const demoFileUrl = require('url').pathToFileURL(demoHtml).href;
    assert.equal(mcp.validateAiUrl(demoFileUrl, { profileId: 'ai_alpha' }), demoFileUrl);
    assert.equal(mcp.validateAiUrl(demoHtml, { profileId: 'ai_alpha' }), demoFileUrl);
    assert.throws(() => mcp.validateAiUrl(demoFileUrl, { profileId: 'ai_beta' }), /Blocked URL protocol "file:"/);
    assert.throws(() => mcp.validateAiUrl(require('url').pathToFileURL(path.join(outsideDir, 'secret.txt')).href, { profileId: 'ai_alpha' }), /Blocked local file URL/);
    assert.throws(() => mcp.validateAiUrl(require('url').pathToFileURL(path.join(wsA, '.env')).href, { profileId: 'ai_alpha' }), /Blocked local file URL/);
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
}));

test('MCP browser_open multi-tab support: same-site grouping, explicit inWindow attach, and AI guidance', withNodeKeepAlive(async () => {
  const { TOOL_DEFINITIONS } = require('../src/main/mcp-tools');
  const openDef = TOOL_DEFINITIONS.find(t => t.name === 'browser_open');
  const keyDef = TOOL_DEFINITIONS.find(t => t.name === 'browser_key');
  assert.ok(openDef.inputSchema.properties.inWindow, 'browser_open exposes inWindow parameter');
  assert.match(openDef.description, /MULTI-TAB SUPPORT/);
  assert.match(keyDef.description, /Meta\+t/);

  const emitted = [];
  const fakeMainWin = {
    isDestroyed: () => false,
    webContents: { isDestroyed: () => false, send: (_ch, d) => emitted.push(d) },
  };
  const wins = new Map();
  let nextId = 50;
  const fakeStore = {
    settings: { mcp: { enabled: true, port: 19527, token: 'panvo_multitab_test_tok_123456', allowEval: false } },
  };
  const mcp = createMcpManager({
    app: { getVersion: () => '1.0.14' },
    wins,
    getMainWin: () => fakeMainWin,
    getStore: () => fakeStore,
    saveStore: () => {},
    createWin: (url, _sk, _id, _incog, _prof, opts) => {
      const id = nextId++;
      const wc = {
        isDestroyed: () => false,
        getURL: () => url,
        getTitle: () => url,
        loadURL: async () => {},
        executeJavaScript: async () => null,
        setZoomFactor: () => {},
        getZoomFactor: () => 1,
        debugger: { isAttached: () => false, attach: () => {}, sendCommand: async () => ({}), on: () => {} },
        on: () => {},
        once: () => {},
      };
      wins.set(id, { id, url, title: url, aiManaged: !!opts?.aiManaged, view: { webContents: wc } });
      return id;
    },
    closeWin: (id) => wins.delete(id),
    normalizeInput: s => s,
    sendState: () => {},
  });

  const ctx = mcp.authenticateRequest({ headers: { authorization: `Bearer ${fakeStore.settings.mcp.token}` } });

  // 1. Open primary GitHub tab
  const r1 = JSON.parse((await mcp.handleToolCall('browser_open', {
    url: HTTPS + 'github.com/qingxingLi',
    alias: 'github',
    waitForLoad: false,
  }, ctx)).content[0].text);
  assert.equal(r1.winId, 50);
  assert.equal(r1.openedAsTab, undefined);

  // 2. Same-site newWindow: true reports openedAsTab + tabGroupWinId
  const r2 = JSON.parse((await mcp.handleToolCall('browser_open', {
    url: HTTPS + 'github.com/qingxingLi/panvo/issues',
    newWindow: true,
    waitForLoad: false,
  }, ctx)).content[0].text);
  assert.equal(r2.winId, 51);
  assert.equal(r2.openedAsTab, true);
  assert.equal(r2.tabGroupWinId, 50);

  // 3. Cross-site explicit inWindow by alias attaches into winId 50
  const r3 = JSON.parse((await mcp.handleToolCall('browser_open', {
    url: HTTPS + 'docs.example.com/guide',
    inWindow: 'github',
    alias: 'docs',
    waitForLoad: false,
  }, ctx)).content[0].text);
  assert.equal(r3.winId, 52);
  assert.equal(r3.openedAsTab, true);
  assert.equal(r3.tabGroupWinId, 50);
  const ev3 = emitted.find(e => e.type === 'ai-window-opened' && e.winId === 52);
  assert.equal(ev3.attachToWinId, 50);

  // 4. browser_set_window_mode switches existing window from pip -> normal and emits ai-window-mode
  const modeRes = JSON.parse((await mcp.handleToolCall('browser_set_window_mode', {
    winId: 'github',
    mode: 'normal',
  }, ctx)).content[0].text);
  assert.equal(modeRes.ok, true);
  assert.equal(modeRes.mode, 'normal');
  assert.ok(emitted.some(e => e.type === 'ai-window-mode' && e.winId === 50 && e.mode === 'normal'));

  // 5. browser_set_window_mode can also switch back to pip
  const pipRes = JSON.parse((await mcp.handleToolCall('browser_set_window_mode', {
    winId: 'github',
    mode: 'pip',
  }, ctx)).content[0].text);
  assert.equal(pipRes.ok, true);
  assert.equal(pipRes.mode, 'pip');
}));










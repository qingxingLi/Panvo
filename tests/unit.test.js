'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { normalizeInputWith, validateAiUrl, sanitizePopHtml } = require('../src/main/utils');
const { normHostOf, rootDomainOf, resolveSiteKey } = require('../src/shared/site-key');
const { parseNetscapeBookmarksHtml, buildProxyPacScriptWith } = require('../src/main/bookmarks-io');
const {
  formatDisplayVersion,
  compareVersions,
  parseGitHubRepo,
  pickChecksumAsset,
  verifyFileSha256,
  createUpdater,
} = require('../src/main/updater');
const Module = require('node:module');
const origLoad = Module._load;
Module._load = function patchedLoad(request, parent, isMain) {
  if (request === 'electron') {
    return {
      app: { getVersion: () => '1.0.0' },
      session: { fromPartition: () => ({ clearStorageData: async () => {}, clearCache: async () => {} }) },
      Notification: { isSupported: () => false },
      nativeImage: { createFromBuffer: () => ({ getSize: () => ({ width: 800, height: 600 }) }) },
    };
  }
  return origLoad.apply(this, arguments);
};

const { redactSensitive } = require('../src/main/logger');
const { createMcpManager } = require('../src/main/mcp');

const HTTP = 'http' + '://';
const HTTPS = 'https' + '://';
const FILE = 'file' + '://';

test('normalizeInputWith handles empty, about, localhost, and search templates', () => {
  const map = { bing: HTTP + '127.0.0.1/?q={q}' };
  assert.equal(normalizeInputWith('', 'bing', [], map), 'about:blank');
  assert.equal(normalizeInputWith('about:blank', 'bing', [], map), 'about:blank');
  assert.equal(normalizeInputWith('localhost:3000/api', 'bing', [], map), HTTP + 'localhost:3000/api');
  assert.equal(normalizeInputWith('127.0.0.1:8080/health', 'bing', [], map), HTTP + '127.0.0.1:8080/health');
  assert.equal(normalizeInputWith('electron security', 'bing', [], map), HTTP + '127.0.0.1/?q=electron%20security');
  assert.equal(
    normalizeInputWith('hello', 'myeng', [{ id: 'myeng', url: HTTP + 'localhost:9000/?s={q}' }], map),
    HTTP + 'localhost:9000/?s=hello'
  );
});

test('validateAiUrl allows only http, https, and about:blank', () => {
  assert.equal(validateAiUrl('about:blank'), 'about:blank');
  assert.equal(validateAiUrl(HTTP + '127.0.0.1:8080'), HTTP + '127.0.0.1:8080/');
  assert.throws(() => validateAiUrl(FILE + '/etc/passwd'), /Blocked URL protocol/);
  assert.throws(() => validateAiUrl('javascript:alert(1)'), /Blocked URL protocol/);
  assert.throws(() => validateAiUrl('data:text/html,<script>alert(1)</script>'), /Blocked URL protocol/);
});

test('sanitizePopHtml strips dangerous tags, handlers, entities, and schemes', () => {
  const dirty = '<div onclick="alert(1)"><script>evil()</script><iframe srcdoc="<script>1</script>"></iframe><a href="&#106;avascript:alert(1)">ok</a><a href="&#x6a;avascript:alert(2)">ok2</a><a href="javascript&colon;alert(3)">ok3</a><a href="java&tab;script&colon;alert(4)">ok4</a></div>';
  const clean = sanitizePopHtml(dirty);
  assert.ok(!clean.includes('<script'));
  assert.ok(!clean.includes('<iframe'));
  assert.ok(!clean.includes('onclick'));
  assert.ok(!clean.includes('srcdoc'));
  assert.ok(!clean.includes('&colon;'));
  assert.ok(!/javascript/i.test(clean));
  assert.ok(!/alert\([1-4]\)/i.test(clean));
  assert.ok(clean.includes('>ok</a>'));
  assert.ok(clean.includes('>ok2</a>'));
  assert.ok(clean.includes('>ok3</a>'));
  assert.ok(clean.includes('>ok4</a>'));
});

test('shared site-key resolves hosts, ccTLDs, and multi-product subdomains consistently', () => {
  assert.equal(normHostOf(HTTPS + 'www.sub.demo.com.cn/a'), 'sub.demo.com.cn');
  assert.equal(rootDomainOf(HTTPS + 'www.sub.demo.com.cn/a'), 'demo.com.cn');
  assert.equal(rootDomainOf(HTTP + '127.0.0.1:8080'), '127.0.0.1');
  const opts = {
    knownSubdomainApps: new Set(['mail.demo.org']),
    multiProductRoots: new Set(['demo.org']),
  };
  assert.equal(resolveSiteKey(HTTPS + 'mail.demo.org/inbox', opts), 'mail.demo.org');
  assert.equal(resolveSiteKey(HTTPS + 'docs.demo.org/file', opts), 'docs.demo.org');
  assert.equal(resolveSiteKey(HTTPS + 'login.demo.org/auth', opts), 'demo.org');
});

test('parseNetscapeBookmarksHtml extracts folders and filters non-http links', () => {
  const html = `<DL><DT><H3>书签栏</H3><DL><DT><H3>开发</H3><DL>
    <DT><A HREF="${HTTPS}alpha.local/docs">Alpha &amp; Docs</A>
    <DT><A HREF="javascript:alert(1)">Bad</A>
  </DL></DL></DL>`;
  const res = parseNetscapeBookmarksHtml(html);
  assert.deepEqual(res.folders, ['开发']);
  assert.equal(res.items.length, 1);
  assert.equal(res.items[0].title, 'Alpha & Docs');
  assert.equal(res.items[0].folder, '开发');
});

test('buildProxyPacScriptWith encodes direct, proxy, and smart rules', () => {
  const pac = buildProxyPacScriptWith('PROXY 127.0.0.1:7890', { 'direct.local': { proxyMode: 'direct' }, 'force.local': { proxyMode: 'proxy' } }, true, ['cn.local']);
  assert.ok(pac.includes('"direct.local":1'));
  assert.ok(pac.includes('"force.local":1'));
  assert.ok(pac.includes('"cn.local":1'));
  assert.ok(pac.includes('PROXY 127.0.0.1:7890; DIRECT'));
});

test('updater parses, formats, compares versions and picks checksum assets', async () => {
  const ghHost = ['github', 'com'].join('.');
  assert.equal(formatDisplayVersion('1.0.0'), 'V1.0');
  assert.equal(formatDisplayVersion('v1.0.2'), 'V1.0.2');
  assert.equal(formatDisplayVersion('1.2.0-beta.1'), 'V1.2-beta.1');
  assert.equal(compareVersions('V1.0', '1.0.0'), 0);
  assert.equal(compareVersions('v1.0.1', '1.0.0'), 1);
  assert.equal(compareVersions('1.0.0', '1.0.0-beta.1'), 1);
  assert.equal(compareVersions('1.2.0', '1.10.0'), -1);
  assert.equal(parseGitHubRepo('demo-org/panvo'), 'demo-org/panvo');
  assert.equal(parseGitHubRepo(HTTPS + ghHost + '/demo-org/panvo.git'), 'demo-org/panvo');
  assert.equal(parseGitHubRepo(''), '');

  const dlUrl = HTTPS + ghHost + '/demo-org/panvo/releases/download/v1.1.0/Panvo-1.1.0-arm64.dmg';
  const shaUrl = dlUrl + '.sha256';
  let notified = null;
  const upd = createUpdater({
    currentVersion: '1.0.0',
    defaultRepo: 'demo-org/panvo',
    fetchImpl: async () => ({
      ok: true,
      status: 200,
      statusText: 'OK',
      text: async () => JSON.stringify({
        tag_name: 'v1.1.0',
        name: 'Panvo V1.1',
        body: 'New features',
        html_url: HTTPS + ghHost + '/demo-org/panvo/releases/tag/v1.1.0',
        assets: [
          { name: 'Panvo-1.1.0-arm64.dmg', browser_download_url: dlUrl },
          { name: 'Panvo-1.1.0-arm64.dmg.sha256', browser_download_url: shaUrl },
        ],
      }),
    }),
    getStore: () => ({ settings: { autoCheckUpdates: true, skippedUpdateVersion: '' } }),
    onUpdateAvailable: info => { notified = info; },
  });
  const st = await upd.checkForUpdates({ manual: false });
  assert.equal(st.status, 'available');
  assert.equal(st.latestVersion, '1.1.0');
  assert.equal(st.latestDisplayVersion, 'V1.1');
  assert.equal(st.checksumUrl, shaUrl);
  assert.ok(notified && notified.latestVersion === '1.1.0');
});

test('verifyFileSha256 validates matching and rejects mismatched or malformed digests', () => {
  const tmpFile = path.join(os.tmpdir(), `panvo-sha-test-${Date.now()}.bin`);
  const payload = Buffer.from('panvo-release-binary-test');
  fs.writeFileSync(tmpFile, payload);
  try {
    const expected = crypto.createHash('sha256').update(payload).digest('hex');
    const ok = verifyFileSha256(tmpFile, `${expected}  Panvo-1.0.0-arm64.dmg`);
    assert.equal(ok.ok, true);
    assert.equal(ok.actual, expected);

    const bad = verifyFileSha256(tmpFile, '0'.repeat(64));
    assert.equal(bad.ok, false);

    const malformed = verifyFileSha256(tmpFile, 'not-a-sha256');
    assert.equal(malformed.ok, false);
    assert.match(malformed.error, /Invalid SHA-256/);
  } finally {
    fs.rmSync(tmpFile, { force: true });
  }
});

test('pickChecksumAsset falls back to generic SHA256SUMS when exact file missing', () => {
  const assets = [
    { name: 'Panvo-1.0.0-arm64.dmg', browser_download_url: HTTPS + 'example.local/Panvo-1.0.0-arm64.dmg' },
    { name: 'SHA256SUMS', browser_download_url: HTTPS + 'example.local/SHA256SUMS' },
  ];
  assert.equal(pickChecksumAsset(assets, assets[0].browser_download_url), HTTPS + 'example.local/SHA256SUMS');
});

test('logger redacts tokens, passwords, cookies, private keys, and local usernames', () => {
  const raw = 'Authorization: Bearer secret_abc123456 token=myTok99 password=pass123 /Users/alice/Documents/test';
  const clean = redactSensitive(raw);
  assert.ok(!clean.includes('secret_abc123456'));
  assert.ok(!clean.includes('myTok99'));
  assert.ok(!clean.includes('pass123'));
  assert.ok(!clean.includes('/Users/alice/'));
  assert.ok(clean.includes('/Users/<user>/'));
});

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

  // 2. tools/list returns all 31 AI-optimized tools (including browser_upload_file)
  const listRes = await mcp.handleJsonRpc({ jsonrpc: '2.0', id: 1, method: 'tools/list' });
  assert.equal(listRes.result.tools.length, 31);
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
  const fakeStore = { settings: { mcp: { enabled: true, port: 19527, token: 'panvo_master_tok_1234567890abcdef', allowEval: false } } };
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
  assert.match(claude.client.partition, /^persist:ai_claude/);
  assert.match(gemini.client.partition, /^persist:ai_gemini/);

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
  assert.equal(masterA.name, '主令牌');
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

test('cert-trust isPrivateLanHost identifies RFC1918, loopback, and .local hosts accurately', () => {
  const { isPrivateLanHost } = require('../src/main/cert-trust');
  assert.equal(isPrivateLanHost('localhost'), true);
  assert.equal(isPrivateLanHost('127.0.0.1'), true);
  assert.equal(isPrivateLanHost('10.0.0.5'), true);
  assert.equal(isPrivateLanHost('192.168.1.100'), true);
  assert.equal(isPrivateLanHost('172.16.0.1'), true);
  assert.equal(isPrivateLanHost('172.31.255.254'), true);
  assert.equal(isPrivateLanHost('nas.local'), true);
  assert.equal(isPrivateLanHost('172.32.0.1'), false);
  assert.equal(isPrivateLanHost('8.8.8.8'), false);
  assert.equal(isPrivateLanHost('example.com'), false);
});

test('badges parseUnreadFromTitle & decodeXmlEntities parse unread counts and entities', () => {
  const { parseUnreadFromTitle, decodeXmlEntities } = require('../src/main/badges');
  assert.deepEqual(parseUnreadFromTitle('(5) Inbox - Mail'), { count: 5, dot: false });
  assert.deepEqual(parseUnreadFromTitle('[12] Notifications'), { count: 12, dot: false });
  assert.deepEqual(parseUnreadFromTitle('(99+) Chat'), { count: 99, dot: false });
  assert.deepEqual(parseUnreadFromTitle('• Slack Workspace'), { count: 0, dot: true });
  assert.deepEqual(parseUnreadFromTitle('Normal Page Title'), { count: 0, dot: false });
  assert.equal(decodeXmlEntities('Tom &amp; Jerry &lt;3&gt; &quot;hi&quot;'), 'Tom & Jerry <3> "hi"');
});

test('i18n translateStr translates Settings About & AI Collab strings to English and Traditional Chinese', () => {
  const { translateStr } = require('../src/renderer/i18n');
  assert.equal(translateStr('版本更新状态', 'en-US'), 'Update Status');
  assert.equal(translateStr('启动后自动检测 GitHub 新版本并弹出提示', 'en-US'), 'Automatically check GitHub for new releases on launch');
  assert.equal(translateStr('版本 1.0.0 · 个人与非商业免费', 'en-US'), 'Version 1.0.0 · Non-Commercial');
  assert.equal(translateStr('协议与反馈', 'en-US'), 'License & Feedback');
  assert.equal(translateStr('个人与非商业免费 · 源码可见', 'en-US'), 'Free for Personal & Non-Commercial Use · Source-Available');
  assert.equal(translateStr('已是最新版本 V1.0 · 最近检查 10:02', 'en-US'), 'Up to date (V1.0) · Last checked 10:02');
  assert.equal(translateStr('启用本地 MCP 服务', 'en-US'), 'Enable Local MCP Server');
  assert.equal(translateStr('允许 AI 执行页面脚本 (browser_eval)', 'en-US'), 'Allow AI Page Script Execution (browser_eval)');
  assert.equal(translateStr('闲置自动关闭', 'en-US'), 'Auto-Close When Idle');
  assert.equal(translateStr('版本更新状态', 'zh-TW'), '版本更新狀態');
  assert.equal(translateStr('启用本地 MCP 服务', 'zh-TW'), '啟用本機 MCP 服務');
  assert.equal(translateStr('闲置自动关闭', 'zh-TW'), '閒置自動關閉');
  assert.equal(translateStr('主令牌 · 待命', 'en-US'), 'Master Token · Standby');
  assert.equal(translateStr('主令牌 · 待命', 'zh-TW'), '主權杖 · 待命');
});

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

test('MCP synchronous wait takeover & eval permission: completed, cancelled, timeout (return/keep), annotations, waiting_for_user lock, and wait=false legacy', async () => {
  // Keep Node 20 event loop alive while awaiting unref'd takeover/approval timeout timers
  const keepAlive = setInterval(() => {}, 25);
  try {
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
  } finally {
    clearInterval(keepAlive);
  }
});

test('AI PiP layout computeAiPipGrid produces uniform sizes, dynamic per-column count, and zero Dock/edge clipping', () => {
  const vm = require('node:vm');
  const src = fs.readFileSync(path.join(__dirname, '../src/renderer/windows.js'), 'utf8');
  const start = src.indexOf('function computeAiPipGrid(');
  const end = src.indexOf('\nfunction calcAiPipLayout(', start);
  assert.ok(start > 0 && end > start, 'computeAiPipGrid found in windows.js');
  const ctx = vm.createContext({ DOCK_SAFE: 88, Math, Number });
  vm.runInContext(src.slice(start, end), ctx);
  const { computeAiPipGrid } = ctx;

  for (const [vw, vh, expectedMaxPerCol] of [
    [1280, 720, 3],
    [1440, 900, 4],
    [1920, 1080, 5],
  ]) {
    const dockTop = vh - 88;
    for (let count = 1; count <= 8; count++) {
      const g = computeAiPipGrid({ count, innerWidth: vw, innerHeight: vh, dockTop });
      assert.equal(g.maxPerCol, expectedMaxPerCol, `${vw}x${vh} maxPerCol`);
      assert.equal(g.items.length, count);
      for (const it of g.items) {
        assert.equal(it.width, g.w, 'all PiP cards have identical width');
        assert.equal(it.height, g.h, 'all PiP cards have identical height');
        assert.ok(it.top >= 38, 'never overlaps top bar');
        assert.ok(it.top + it.height <= g.safeBottom, `bottom ${it.top + it.height} <= safeBottom ${g.safeBottom}`);
        assert.ok(it.left >= 12, 'never overflows left edge');
        assert.ok(it.left + it.width <= vw - 14, 'never overflows right edge');
      }
      if (count <= expectedMaxPerCol) {
        assert.equal(g.cols, 1);
        assert.equal(g.perCol, count);
      } else {
        assert.ok(g.cols >= 2);
      }
    }
  }
});

test('updater: pickWinDownloadAsset and pickDownloadAsset select correct platform/arch assets', () => {
  const { pickMacDownloadAsset, pickWinDownloadAsset, pickDownloadAsset } = require('../src/main/updater');
  const assets = [
    { name: 'Panvo-1.0.2-arm64.dmg', browser_download_url: 'asset/mac-arm64.dmg' },
    { name: 'Panvo-1.0.2-x64.dmg', browser_download_url: 'asset/mac-x64.dmg' },
    { name: 'Panvo-1.0.2-win-x64-portable.zip', browser_download_url: 'asset/win-x64.zip' },
    { name: 'Panvo-Setup-1.0.2-win-x64.exe', browser_download_url: 'asset/win-x64.exe' },
    { name: 'Panvo-Setup-1.0.2-win-arm64.exe', browser_download_url: 'asset/win-arm64.exe' },
  ];
  assert.equal(pickWinDownloadAsset(assets, 'x64'), 'asset/win-x64.exe');
  assert.equal(pickWinDownloadAsset(assets, 'arm64'), 'asset/win-arm64.exe');
  assert.equal(pickDownloadAsset(assets, { platform: 'win32', arch: 'x64' }), 'asset/win-x64.exe');
  assert.equal(pickDownloadAsset(assets, { platform: 'darwin', arch: 'arm64' }), 'asset/mac-arm64.dmg');
  assert.equal(pickMacDownloadAsset([assets[2]], 'x64'), '');
  assert.equal(pickWinDownloadAsset([assets[2]], 'x64'), 'asset/win-x64.zip');
  // x64 must never fall back to an arm64-only asset; arm64 may fall back to x64 (emulation)
  assert.equal(pickWinDownloadAsset([assets[4]], 'x64'), '');
  assert.equal(pickWinDownloadAsset([assets[3]], 'arm64'), 'asset/win-x64.exe');
});

test('sessions: parseWindowsProxyOutput parses reg query output accurately', () => {
  const { parseWindowsProxyOutput } = require('../src/main/sessions');
  const disabled = parseWindowsProxyOutput(`
HKEY_CURRENT_USER\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings
    ProxyEnable    REG_DWORD    0x0
    ProxyServer    REG_SZ    127.0.0.1:7890
`);
  assert.equal(disabled.detected, false);
  assert.equal(disabled.http, '');

  const simple = parseWindowsProxyOutput(`
    ProxyEnable    REG_DWORD    0x1
    ProxyServer    REG_SZ    127.0.0.1:7890
`);
  assert.equal(simple.detected, true);
  assert.equal(simple.http, '127.0.0.1:7890');
  assert.equal(simple.socks, '');

  const multi = parseWindowsProxyOutput(`
    ProxyEnable    REG_DWORD    0x1
    ProxyServer    REG_SZ    http=127.0.0.1:7890;https=127.0.0.1:7890;socks=127.0.0.1:7891
`);
  assert.equal(multi.detected, true);
  assert.equal(multi.http, '127.0.0.1:7890');
  assert.equal(multi.socks, '127.0.0.1:7891');
});

test('build: build/icon.ico is a valid multi-resolution ICO file', () => {
  const icoPath = path.join(__dirname, '../build/icon.ico');
  assert.ok(fs.existsSync(icoPath), 'build/icon.ico exists');
  const buf = fs.readFileSync(icoPath);
  assert.ok(buf.length > 1024, 'icon.ico non-empty');
  assert.equal(buf.readUInt16LE(0), 0, 'ICO reserved = 0');
  assert.equal(buf.readUInt16LE(2), 1, 'ICO type = 1');
  const count = buf.readUInt16LE(4);
  assert.ok(count >= 1, 'ICO has at least 1 image');
  const firstOffset = buf.readUInt32LE(6 + 12);
  assert.deepEqual(
    buf.subarray(firstOffset, firstOffset + 4),
    Buffer.from([0x89, 0x50, 0x4e, 0x47]),
    'first ICO frame is valid PNG'
  );
});

test('settings-view: formatAccelDisplay adapts shortcut symbols for Windows vs macOS', () => {
  const vm = require('vm');
  const src = fs.readFileSync(path.join(__dirname, '../src/renderer/settings-view.js'), 'utf8');
  const start = src.indexOf('function formatAccelDisplay(');
  const end = src.indexOf('\nconst SYSTEM_RESERVED_ACCELS=', start);
  assert.ok(start > 0 && end > start, 'formatAccelDisplay found');
  const winCtx = vm.createContext({ api: { platform: 'win32' } });
  vm.runInContext(src.slice(start, end), winCtx);
  assert.equal(winCtx.formatAccelDisplay('CmdOrCtrl+K'), 'Ctrl+K');
  assert.equal(winCtx.formatAccelDisplay('Shift+CmdOrCtrl+W'), 'Shift+Ctrl+W');
  assert.equal(winCtx.formatAccelDisplay('Alt+Tab'), 'Alt+Tab');

  const macCtx = vm.createContext({ api: { platform: 'darwin' } });
  vm.runInContext(src.slice(start, end), macCtx);
  assert.equal(macCtx.formatAccelDisplay('CmdOrCtrl+K'), '⌘K');
  assert.equal(macCtx.formatAccelDisplay('Shift+CmdOrCtrl+W'), '⇧⌘W');
  assert.equal(macCtx.formatAccelDisplay('Alt+Tab'), '⌥Tab');
});

test('settings-view: SHORTCUT_DEFS and SYSTEM_RESERVED_ACCELS adapt for Windows vs macOS', () => {
  const vm = require('vm');
  const src = fs.readFileSync(path.join(__dirname, '../src/renderer/settings-view.js'), 'utf8');
  const start = src.indexOf('const _isWinPlatform=');
  const end = src.indexOf('\nfunction eventToAccel(', start);
  assert.ok(start > 0 && end > start, 'shortcut defs block found');
  const snippet = src.slice(start, end) + '\nthis.__out = { SHORTCUT_DEFS, SYSTEM_RESERVED_ACCELS, checkShortcutOccupancy };';

  const winCtx = vm.createContext({ api: { platform: 'win32' } });
  vm.runInContext(snippet, winCtx);
  const winDefs = Object.fromEntries(winCtx.__out.SHORTCUT_DEFS.map(([id, , def]) => [id, def]));
  assert.equal(winDefs['switch-window'], 'CmdOrCtrl+Tab');
  assert.equal(winDefs.back, 'Alt+ArrowLeft');
  assert.equal(winDefs.forward, 'Alt+ArrowRight');
  assert.equal(winCtx.__out.checkShortcutOccupancy('switch-window', 'Alt+Tab', {})?.type, 'system');
  assert.equal(winCtx.__out.checkShortcutOccupancy('close-window', 'Alt+F4', {})?.type, 'system');
  assert.equal(winCtx.__out.checkShortcutOccupancy('switch-window', 'CmdOrCtrl+Tab', {}), null);

  const macCtx = vm.createContext({ api: { platform: 'darwin' } });
  vm.runInContext(snippet, macCtx);
  const macDefs = Object.fromEntries(macCtx.__out.SHORTCUT_DEFS.map(([id, , def]) => [id, def]));
  assert.equal(macDefs['switch-window'], 'Alt+Tab');
  assert.equal(macDefs.back, 'CmdOrCtrl+[');
  assert.equal(macDefs.forward, 'CmdOrCtrl+]');
  assert.equal(macCtx.__out.checkShortcutOccupancy('switch-window', 'CmdOrCtrl+Tab', {})?.type, 'system');
  assert.equal(macCtx.__out.checkShortcutOccupancy('switch-window', 'Alt+Tab', {}), null);
});

test('app: parseCtxItem parses both macOS symbols and Windows mixed-case shortcuts', () => {
  const vm = require('vm');
  const src = fs.readFileSync(path.join(__dirname, '../src/renderer/app.js'), 'utf8');
  const start = src.indexOf('function parseCtxItem(');
  const end = src.indexOf('\nfunction buildCtxList(', start);
  assert.ok(start > 0 && end > start, 'parseCtxItem found');
  const ctx = vm.createContext({ store: { settings: { language: 'zh-CN' } }, translateStr: s => s });
  vm.runInContext(src.slice(start, end), ctx);

  const winItem = ctx.parseCtxItem(['关闭所有窗口 (Ctrl+Shift+W)', () => {}]);
  assert.equal(winItem.label, '关闭所有窗口');
  assert.equal(winItem.kbd, 'Ctrl+Shift+W');

  const winK = ctx.parseCtxItem(['全局搜索与命令 (Ctrl+K)', () => {}]);
  assert.equal(winK.label, '全局搜索与命令');
  assert.equal(winK.kbd, 'Ctrl+K');

  const macItem = ctx.parseCtxItem(['关闭所有窗口 (⇧⌘W)', () => {}]);
  assert.equal(macItem.label, '关闭所有窗口');
  assert.equal(macItem.kbd, '⇧⌘W');
});

test('UA sanitization strips Electron and Panvo tokens and Windows disables enable-zero-copy', () => {
  const mainSrc = fs.readFileSync(path.join(__dirname, '../src/main.js'), 'utf8');
  const ipcSrc = fs.readFileSync(path.join(__dirname, '../src/main/ipc.js'), 'utf8');
  assert.match(mainSrc, /if \(process\.platform !== 'win32'\) app\.commandLine\.appendSwitch\('enable-zero-copy'\)/);
  const uaRegex = /\s*(?:panvo|(?:perch|cayo)-browser)\/[^\s]+/gi;
  assert.ok(mainSrc.includes('(?:panvo|(?:perch|cayo)-browser)'), 'main.js strips Panvo UA token');
  assert.ok(ipcSrc.includes('(?:panvo|(?:perch|cayo)-browser)'), 'ipc.js strips Panvo UA token');
  const sampleUa = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Panvo/1.0.3 Chrome/134.0.0.0 Electron/45.7.0 Safari/537.36';
  const cleanUa = sampleUa.replace(/\s*Electron\/[^\s]+/g, '').replace(uaRegex, '');
  assert.ok(!cleanUa.includes('Electron/'));
  assert.ok(!cleanUa.includes('Panvo/'));
  assert.ok(cleanUa.includes('Chrome/134.0.0.0'));
});

test('windows: auto-fit unlocks from 58% latch, render-process-gone caps crash reloads, and closeWindow uses WAAPI fade-out', () => {
  const winMainSrc = fs.readFileSync(path.join(__dirname, '../src/main/windows.js'), 'utf8');
  assert.ok(winMainSrc.includes('rootClipped'), 'MEASURE_CONTENT_W_JS checks root overflow-x clipping');
  assert.ok(winMainSrc.includes('cw > 200 && cw + 12 < t.naturalContentW'), 'applyAutoFit shrinks naturalContentW when contentW drops');
  assert.ok(winMainSrc.includes('t._crashTimes'), 'render-process-gone tracks crash timestamps in sliding window');
  assert.ok(winMainSrc.includes('t._lastAutoModeReloadAt'), 'syncAutoBrowseMode applies reload cooldown');

  const winRenSrc = fs.readFileSync(path.join(__dirname, '../src/renderer/windows.js'), 'utf8');
  const closeStart = winRenSrc.indexOf('async function closeWindow(');
  const closeEnd = winRenSrc.indexOf('\nfunction ensureWinResizeVeil(', closeStart);
  assert.ok(closeStart > 0 && closeEnd > closeStart, 'closeWindow found');
  const closeBody = winRenSrc.slice(closeStart, closeEnd);
  assert.ok(closeBody.includes("if(typeof W.el.animate==='function')"), 'closeWindow uses WAAPI for both web and dom windows');
  assert.ok(closeBody.includes('fallbackT=setTimeout(onDone,280)'), 'closeWindow has safety fallback timer');
});

test('windows: Windows animation optimizations (WAAPI open & FLIP rect, capture timeouts, CSS pill transition, platform-win blur relief)', () => {
  const winRenSrc = fs.readFileSync(path.join(__dirname, '../src/renderer/windows.js'), 'utf8');
  const appSrc = fs.readFileSync(path.join(__dirname, '../src/renderer/app.js'), 'utf8');
  const cssSrc = fs.readFileSync(path.join(__dirname, '../src/styles/windows-dock.css'), 'utf8');

  // 1. makeWindow uses WAAPI for both web and dom windows with fallback timer
  const makeStart = winRenSrc.indexOf('function makeWindow(');
  const makeEnd = winRenSrc.indexOf('\nfunction bumpWinZ(', makeStart);
  const makeBody = winRenSrc.slice(makeStart, makeEnd);
  assert.ok(makeBody.includes("if(typeof el.animate==='function')"), 'makeWindow unifies WAAPI open for web & dom');
  assert.ok(makeBody.includes('fallbackT=setTimeout(finishOpen,340)'), 'makeWindow has fallback timer');

  // 2. animateRect uses FLIP + WAAPI transform instead of per-frame layout spring
  const rectStart = winRenSrc.indexOf('async function animateRect(');
  const rectEnd = winRenSrc.indexOf('\nfunction toggleMax(', rectStart);
  const rectBody = winRenSrc.slice(rectStart, rectEnd);
  assert.ok(rectBody.includes("transformOrigin:'top left'"), 'animateRect uses top-left FLIP transformOrigin');
  assert.ok(rectBody.includes('scale(${sx.toFixed(4)},${sy.toFixed(4)})'), 'animateRect animates with GPU scale');
  assert.ok(rectBody.includes('fallbackT=setTimeout(finishRect,300)'), 'animateRect has fallback timer');

  // 3. Capture timeout raised on win32 + fresh thumb reuse in minimize/fullscreen/focus/freeze
  assert.ok(winRenSrc.includes("const capMs=api?.platform==='win32'?220:110"), 'minimizeWindow raises win32 capture timeout');
  assert.ok(winRenSrc.includes("const capMs=api?.platform==='win32'?(fast?90:180):(fast?45:100)"), 'freezeWin raises win32 capture timeout');

  // 4. platform-win class & Windows backdrop-filter relief during animating/dragging/resizing
  assert.ok(appSrc.includes("if(api?.platform==='win32')document.body.classList.add('platform-win')"), 'app.js adds platform-win body class');
  assert.ok(cssSrc.includes('body.platform-win .win.animating .titlebar'), 'CSS disables backdrop-filter during Windows window animations');
  assert.ok(cssSrc.includes('body.platform-win .win.resizing .win-resize-veil'), 'CSS disables backdrop-filter on resize veil on Windows');

  // 5. expandAddr uses CSS width transition (.pill-animating) instead of per-frame JS spring
  const addrStart = winRenSrc.indexOf('function expandAddr(');
  const addrEnd = winRenSrc.indexOf('\nlet activePopWin=', addrStart);
  const addrBody = winRenSrc.slice(addrStart, addrEnd);
  assert.ok(addrBody.includes("pill.classList.add('pill-animating')"), 'expandAddr uses CSS pill-animating transition');
  assert.ok(!addrBody.includes('springValues('), 'expandAddr no longer uses per-frame JS springValues');
  assert.ok(cssSrc.includes('.sitepill.pill-animating{transition:width .22s'), 'CSS defines .sitepill.pill-animating width transition');
});

test('MCP QA report 1 & 2 fixes: eval sync/async duration, pre-load CDP network, rename history dedupe, 45s sync timeout, open audit winId, AI cancel reason, restore alias vs URL, wait selector fallback, Electron 45 console-message', async () => {
  const vm = require('node:vm');
  const fakeStore = {
    settings: {
      mcp: {
        enabled: true,
        port: 19527,
        token: 'panvo_master_qa_fixes_1234567890ab',
        allowEval: false,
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

test('settings-actions: renderReleaseNotesMd renders GitHub release Markdown safely and escapes XSS', () => {
  const vm = require('node:vm');
  const src = fs.readFileSync(path.join(__dirname, '../src/renderer/settings-actions.js'), 'utf8');
  const start = src.indexOf('function renderReleaseNotesMd(');
  const end = src.indexOf('\nfunction refreshSettingsMain(', start);
  assert.ok(start > 0 && end > start, 'renderReleaseNotesMd found');
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const ctx = vm.createContext({ esc });
  vm.runInContext(src.slice(start, end), ctx);

  const commitUrl = HTTPS + 'example.local/commit/162c76f';
  const md = [
    '## Panvo v1.0.3 更新说明',
    '### 🐛 问题修复',
    `- **build**: 修复打包 ([\`162c76f\`](${commitUrl}))`,
    '- <script>alert(1)</script> [bad](javascript:alert(2))',
  ].join('\n');
  const html = ctx.renderReleaseNotesMd(md);
  assert.ok(html.includes('<h4>Panvo v1.0.3 更新说明</h4>'));
  assert.ok(html.includes('<h5>🐛 问题修复</h5>'));
  assert.ok(html.includes('<strong>build</strong>'));
  assert.ok(html.includes(`<a href="${commitUrl}" data-ext-url="${commitUrl}"><code>162c76f</code></a>`));
  assert.ok(!html.includes('<script>'));
  assert.ok(!html.includes('href="javascript:'));
});

test('windows: describeLoadError and buildErrorPageHtml diagnose network/HTTP failures and escape XSS', () => {
  const { CONNECT_TIMEOUT_MS, describeLoadError, buildErrorPageHtml } = require('../src/main/windows');
  assert.equal(CONNECT_TIMEOUT_MS, 15000);

  const timeoutInfo = describeLoadError(-118, 'ERR_CONNECTION_TIMED_OUT');
  assert.equal(timeoutInfo.title, '连接超时');
  assert.equal(timeoutInfo.showProxyBtn, true);

  const proxyInfo = describeLoadError(-130, 'ERR_PROXY_CONNECTION_FAILED');
  assert.equal(proxyInfo.title, '代理连接失败');
  assert.equal(proxyInfo.showProxyBtn, true);

  const certInfo = describeLoadError(-202, 'ERR_CERT_AUTHORITY_INVALID');
  assert.equal(certInfo.title, '安全证书异常');
  assert.equal(certInfo.showProxyBtn, false);

  const lanInfo = describeLoadError(-109, 'ERR_ADDRESS_UNREACHABLE', { isLan: true, platform: 'darwin' });
  assert.equal(lanInfo.showLanBtn, true);
  assert.equal(lanInfo.showProxyBtn, false);

  const http403 = describeLoadError(0, '', { httpStatus: 403, httpStatusText: 'Forbidden' });
  assert.equal(http403.codeLabel, 'HTTP 403');
  assert.equal(http403.showProxyBtn, true);

  const http502 = describeLoadError(0, '', { httpStatus: 502, httpStatusText: 'Bad Gateway' });
  assert.equal(http502.codeLabel, 'HTTP 502');
  assert.ok(http502.title.includes('502'));

  const targetUrl = HTTPS + 'blocked.example.local/login?next=%2Fapp';
  const html = buildErrorPageHtml({ failedUrl: targetUrl, code: -118, desc: 'ERR_CONNECTION_TIMED_OUT', dark: true });
  assert.ok(html.includes('连接超时'));
  assert.ok(html.includes('panvo-sys://open-proxy-settings'));
  assert.ok(html.includes(`href="${targetUrl}"`));

  const xssHtml = buildErrorPageHtml({
    failedUrl: 'javascript:alert(1)<script>bad()</script>',
    code: -105,
    desc: '<script>xss()</script>',
    dark: false,
  });
  assert.ok(!xssHtml.includes('<script>'));
  assert.ok(!xssHtml.includes('href="javascript:'));
  assert.ok(xssHtml.includes('href="about:blank"'));
});

test('build: Windows NSIS installer uses UTF-8 BOM, ManifestDPIAware, Microsoft YaHei UI font, and INPUTCHARSET UTF8', () => {
  const nsiBuf = fs.readFileSync(path.join(__dirname, '../build/installer.nsi'));
  assert.deepEqual(nsiBuf.subarray(0, 3), Buffer.from([0xef, 0xbb, 0xbf]), 'installer.nsi must start with UTF-8 BOM');
  const nsiText = nsiBuf.toString('utf8');
  assert.ok(nsiText.includes('Unicode True'));
  assert.ok(nsiText.includes('ManifestDPIAware true'));
  assert.ok(nsiText.includes('SetFont "Microsoft YaHei UI" 9'));
  const winBuildSrc = fs.readFileSync(path.join(__dirname, '../scripts/build-win.js'), 'utf8');
  assert.ok(winBuildSrc.includes('INPUTCHARSET'));
  assert.ok(winBuildSrc.includes("'UTF8'"));
});

test('renderer: AI-managed windows are strictly isolated from user window reuse, dock matching, prefs, tab reopen, notifications, and session snapshot', () => {
  const vm = require('node:vm');
  const winRenSrc = fs.readFileSync(path.join(__dirname, '../src/renderer/windows.js'), 'utf8');
  const appSrc = fs.readFileSync(path.join(__dirname, '../src/renderer/app.js'), 'utf8');

  // 1. Verify openWeb reuse predicate via vm: AI window on github.com is never reused; user window on github.com is reused
  const existMatch = winRenSrc.match(/const exist=(\[\.\.\.windows\.entries\(\)\]\.find\([^\n]+\));/);
  assert.ok(existMatch, 'openWeb exist lookup found');
  const findExpr = existMatch[1];

  const ghUrl = HTTPS + 'github.com/qingxingLi/panvo';
  const makeCtx = (entries) => {
    const ctx = vm.createContext({
      windows: new Map(entries),
      winAppKeyOf: (w) => w.siteKey,
      sk: 'github.com',
      profId: '',
    });
    return vm.runInContext(findExpr, ctx);
  };

  // Only an AI window has github.com open -> must return undefined so user click opens a new user window
  const aiOnly = makeCtx([
    ['ai_101', { kind: 'web', closing: false, aiManaged: true, detached: true, profileId: '', siteKey: 'github.com', url: ghUrl }],
  ]);
  assert.equal(aiOnly, undefined, 'openWeb must not reuse AI-managed window even when siteKey matches');

  // Even if detached were somehow false on an AI window, !w.aiManaged must still exclude it
  const aiUndetached = makeCtx([
    ['ai_102', { kind: 'web', closing: false, aiManaged: true, detached: false, profileId: '', siteKey: 'github.com', url: ghUrl }],
  ]);
  assert.equal(aiUndetached, undefined, 'openWeb must exclude aiManaged regardless of detached flag');

  // When both AI window and user window have github.com open -> must match the user window
  const withUserWin = makeCtx([
    ['ai_101', { kind: 'web', closing: false, aiManaged: true, detached: true, profileId: '', siteKey: 'github.com', url: ghUrl }],
    ['web_1', { kind: 'web', closing: false, aiManaged: false, detached: false, profileId: '', siteKey: 'github.com', url: ghUrl }],
  ]);
  assert.equal(withUserWin?.[0], 'web_1', 'openWeb still reuses existing user window');

  // 2. Verify all remaining renderer isolation guards
  assert.ok(winRenSrc.includes('(!!it.isAi===!!W.aiManaged)'), 'dockTargetEl isolates AI and user Dock items');
  assert.ok(winRenSrc.includes("if(!W||W.kind!=='web'||!W.id||W.detached||W.aiManaged)return;"), 'persistWinSize skips AI windows');
  assert.ok(winRenSrc.includes("fw?.kind==='web'&&!fw.aiManaged&&fw.closedTabs?.length"), 'reopenClosedTab skips AI windows');
  assert.ok(winRenSrc.includes('if(!aiManaged&&st.siteKey&&st.pref)'), 'syncWebWindows does not write AI prefs to user sitePrefs');
  assert.ok(appSrc.includes("w.kind==='web'&&!w.closing&&!w.aiManaged&&(siteKeyOf(w.url)===sk"), 'onNotifyFocusSite skips AI windows');
  assert.ok(appSrc.includes('W.id=d.winId;W.aiManaged=true;W.detached=true;W.aiPip=true;'), 'ai-window-opened marks AI windows detached=true');
  assert.ok(appSrc.includes("w.kind==='web'&&!w.closing&&!w.detached&&!w.aiManaged&&w.url"), 'saveSessionSnapshot excludes AI windows');
});







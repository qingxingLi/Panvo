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
  const makeFakeWc = () => ({
    isDestroyed: () => false,
    executeJavaScript: async (code) => (code.includes('1+1') ? 2 : { ok: true }),
    loadURL: async () => {},
    getURL: () => HTTPS + 'app.local',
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
      const w = { id, aiManaged: true, aiPip: true, humanTakeover: false, url, title: 'AI Win', partition: opts.partition, view: { webContents: makeFakeWc() } };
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

  // Same master token with different X-Panvo-Client / X-Panvo-Bridge-Id gets real isolation
  const masterTok = fakeStore.settings.mcp.token;
  const isoA = mcp.authenticateRequest({ headers: { authorization: `Bearer ${masterTok}`, 'x-panvo-client': 'Claude Code', 'x-panvo-bridge-id': 'br_aaa111' } });
  const isoB = mcp.authenticateRequest({ headers: { authorization: `Bearer ${masterTok}`, 'x-panvo-client': 'Codex', 'x-panvo-bridge-id': 'br_bbb222' } });
  assert.notEqual(isoA.clientId, isoB.clientId);
  assert.notEqual(isoA.partition, isoB.partition);
  assert.match(isoA.partition, /^persist:ai_claude_code/);
  assert.match(isoB.partition, /^persist:ai_codex/);

  // Real window persistence & restore after browser_close
  const openA = await mcp.handleJsonRpc({ jsonrpc: '2.0', id: 20, method: 'tools/call', params: { name: 'browser_open', arguments: { url: HTTPS + 'colab.local/nb', alias: 'colab-nb', waitForLoad: false } } }, isoA);
  const openAData = JSON.parse(openA.result.content[0].text);
  assert.equal(openAData.alias, 'colab-nb');
  await mcp.handleJsonRpc({ jsonrpc: '2.0', id: 21, method: 'tools/call', params: { name: 'browser_close', arguments: { winId: 'colab-nb' } } }, isoA);
  assert.equal(wins.has(openAData.winId), false);
  const restRes = await mcp.handleJsonRpc({ jsonrpc: '2.0', id: 22, method: 'tools/call', params: { name: 'browser_restore_windows', arguments: { aliases: ['colab-nb'] } } }, isoA);
  const restData = JSON.parse(restRes.result.content[0].text);
  assert.equal(restData.restoredCount, 1);
  assert.equal(restData.windows[0].alias, 'colab-nb');
  assert.equal(restData.windows[0].partition, isoA.partition);

  // browser_upload_file rejects sensitive paths
  const badUpload = await mcp.handleJsonRpc({ jsonrpc: '2.0', id: 23, method: 'tools/call', params: { name: 'browser_upload_file', arguments: { winId: 'colab-nb', files: ['/Users/me/.ssh/id_rsa'] } } }, isoA);
  assert.equal(badUpload.result.isError, true);
  assert.match(badUpload.result.content[0].text, /Blocked sensitive file path/);

  // Unknown parameter is rejected loudly (no silent ignore)
  const badArgRes = await mcp.handleJsonRpc({ jsonrpc: '2.0', id: 24, method: 'tools/call', params: { name: 'browser_list_windows', arguments: { bogusParam: 123 } } }, isoA);
  assert.equal(badArgRes.result.isError, true);
  assert.match(badArgRes.result.content[0].text, /INVALID_ARGUMENTS: Unknown parameter/);

  // Audit log redacts typed input (no plaintext password stored)
  await mcp.handleJsonRpc({ jsonrpc: '2.0', id: 25, method: 'tools/call', params: { name: 'browser_type', arguments: { winId: 'colab-nb', text: 'SuperSecretPass123!' } } }, isoA);
  const isoALogs = mcp.getAuditLogs({ clientId: isoA.clientId });
  assert.ok(isoALogs.length > 0);
  assert.ok(!JSON.stringify(isoALogs).includes('SuperSecretPass123!'));

  // data: URL is blocked BEFORE normalizeInput can turn it into a Google search URL
  assert.throws(() => validateAiUrl('data:text/html,<h1>hi</h1>', s => 'https://www.google.com/search?q=' + encodeURIComponent(s)), /Blocked URL protocol/);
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
  assert.equal(translateStr('版本 1.0.0 · MIT Open Source', 'en-US'), 'Version 1.0.0 · MIT Open Source');
  assert.equal(translateStr('已是最新版本 V1.0 · 最近检查 10:02', 'en-US'), 'Up to date (V1.0) · Last checked 10:02');
  assert.equal(translateStr('启用本地 MCP 服务', 'en-US'), 'Enable Local MCP Server');
  assert.equal(translateStr('允许 AI 执行页面脚本 (browser_eval)', 'en-US'), 'Allow AI Page Script Execution (browser_eval)');
  assert.equal(translateStr('闲置自动关闭', 'en-US'), 'Auto-Close When Idle');
  assert.equal(translateStr('版本更新状态', 'zh-TW'), '版本更新狀態');
  assert.equal(translateStr('启用本地 MCP 服务', 'zh-TW'), '啟用本機 MCP 服務');
  assert.equal(translateStr('闲置自动关闭', 'zh-TW'), '閒置自動關閉');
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
    for (const t of trackedIntervals) clearInterval(t);
    for (const t of trackedTimeouts) clearTimeout(t);
    global.setInterval = origSetInterval;
    global.setTimeout = origSetTimeout;
    Module._load = prevLoad;
    fs.rmSync(tmpUserData, { recursive: true, force: true });
  }
});

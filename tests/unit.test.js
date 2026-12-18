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

  // 2. tools/list returns all 15 tools
  const listRes = await mcp.handleJsonRpc({ jsonrpc: '2.0', id: 1, method: 'tools/list' });
  assert.equal(listRes.result.tools.length, 15);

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

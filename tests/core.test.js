'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { installElectronMock } = require('./_electron-mock');
installElectronMock();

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
const { redactSensitive } = require('../src/main/logger');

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

test('build: Windows NSIS installer uses UTF-8 BOM, PerMonitorV2 DPI, APP_VI_VERSION, Microsoft YaHei UI font, and INPUTCHARSET UTF8', () => {
  const nsiBuf = fs.readFileSync(path.join(__dirname, '../build/installer.nsi'));
  assert.deepEqual(nsiBuf.subarray(0, 3), Buffer.from([0xef, 0xbb, 0xbf]), 'installer.nsi must start with UTF-8 BOM');
  const nsiText = nsiBuf.toString('utf8');
  assert.ok(nsiText.includes('Unicode True'));
  assert.ok(nsiText.includes('ManifestDPIAwareness PerMonitorV2'));
  assert.ok(nsiText.includes('VIProductVersion "${APP_VI_VERSION}"'));
  assert.ok(nsiText.includes('SetFont "Microsoft YaHei UI" 9'));
  const winBuildSrc = fs.readFileSync(path.join(__dirname, '../scripts/build-win.js'), 'utf8');
  assert.ok(winBuildSrc.includes('INPUTCHARSET'));
  assert.ok(winBuildSrc.includes("'UTF8'"));
  assert.ok(winBuildSrc.includes('APP_VI_VERSION'));
});

test('ipc-extensions: Windows unzip regex properly escapes literal .. and path separators', () => {
  const src = fs.readFileSync(path.join(__dirname, '../src/main/ipc-extensions.js'), 'utf8');
  assert.ok(src.includes('(^|[\\\\\\\\/])\\\\.\\\\.([\\\\\\\\/]|$)'), 'PowerShell regex must keep escaped \\.\\. and [\\\\/]');
  const psRegex = /(^|[\\/])\.\.([\\/]|$)/;
  for (const okPath of ['_locales/en/messages.json', 'js/background.js', 'ui/popup.html', 'a..b.js']) {
    assert.equal(psRegex.test(okPath), false, `should allow ${okPath}`);
  }
  for (const badPath of ['../evil.js', '..\\evil.js', 'a/../b.js', 'a\\..\\b.js', '..']) {
    assert.equal(psRegex.test(badPath), true, `should reject ${badPath}`);
  }
});

test('ipc-system: readBattery/readNetStats update cache timestamps on error and app:drag preserves bounds on win32', () => {
  const src = fs.readFileSync(path.join(__dirname, '../src/main/ipc-system.js'), 'utf8');
  assert.ok(src.includes('battCache = { at: Date.now()'), 'readBattery must update battCache.at on empty/error');
  assert.ok(src.includes('netCache.at = Date.now()'), 'readNetStats must update netCache.at on error/empty');
  assert.ok(src.includes('ctx.win.setBounds({ x: nx, y: ny, width: appDragState.w, height: appDragState.h }, false)'), 'app:drag must preserve width/height on win32');
});

test('windows: LAN error button uses windowsdefender on win32, error-page reload bypasses cross-site nav, HTTP>=400 protects SPAs', () => {
  const src = fs.readFileSync(path.join(__dirname, '../src/main/windows.js'), 'utf8');
  assert.ok(src.includes("shell.openExternal('windowsdefender://network/')"), 'Windows LAN error link should open Windows Security Firewall');
  assert.ok(src.includes("liveUrl.startsWith('data:') || (t.failedUrl && navUrl === t.failedUrl)"), 'Error page reload must bypass handleCrossSiteNav');
  assert.ok(src.includes('hasSpaRoot'), 'HTTP>=400 blank fallback must avoid overriding SPA mount roots');
  assert.ok(src.includes('function raiseSystemOverlays()'), 'windows.js must expose unified raiseSystemOverlays including pwdPromptView and extPopupView');
});

test('renderer: #panvo-alerts clamps right offset on narrow viewports', () => {
  const src = fs.readFileSync(path.join(__dirname, '../src/renderer/windows.js'), 'utf8');
  assert.ok(src.includes('function positionAlertsHost(lay)'), 'renderer should clamp alerts host via positionAlertsHost');
  assert.ok(src.includes('Math.min(lay.totalRightWidth+24,maxRight)'), 'alerts right offset should be clamped to maxRight');
});

test('local-cmd: /settings/wallpaper supports custom http/https url, rejects invalid schemes, and keeps mode=next|today', async () => {
  const { handleLocalCmd, CMD_HOST } = require('../src/main/local-cmd');
  const sent = [];
  let saved = 0;
  const ctx = {
    store: { settings: { bingIdx: 1, customWallpaper: '' } },
    saveStoreSoon: () => { saved += 1; },
    sendMain: (ch, payload) => { sent.push([ch, payload]); },
  };

  const wallUrl = HTTPS + 'cdn.example.local/wallpaper-4k.jpg?w=3840';
  const rUrl = await handleLocalCmd(ctx, `${HTTPS}${CMD_HOST}/settings/wallpaper?url=${encodeURIComponent(wallUrl)}`);
  assert.equal(rUrl.ok, true);
  assert.equal(rUrl.data.mode, 'url');
  assert.equal(rUrl.data.url, wallUrl);
  assert.equal(ctx.store.settings.customWallpaper, wallUrl);
  assert.equal(saved, 1);
  assert.deepEqual(sent.at(-1), ['menu-action', 'local-cmd-wallpaper-sync']);

  for (const bad of ['javascript:alert(1)', FILE + '/etc/passwd', '', 'not-a-url']) {
    const rBad = await handleLocalCmd(ctx, `${HTTPS}${CMD_HOST}/settings/wallpaper?url=${encodeURIComponent(bad)}`);
    assert.equal(rBad.ok, false);
    assert.equal(rBad.data.error, 'INVALID_WALLPAPER_URL');
    assert.equal(ctx.store.settings.customWallpaper, wallUrl);
  }

  const rNext = await handleLocalCmd(ctx, `${HTTPS}${CMD_HOST}/settings/wallpaper?mode=next`);
  assert.equal(rNext.ok, true);
  assert.equal(rNext.data.mode, 'next');
  assert.equal(rNext.data.bingIdx, 2);
  assert.equal(ctx.store.settings.customWallpaper, '');

  const rToday = await handleLocalCmd(ctx, `${HTTPS}${CMD_HOST}/settings/wallpaper?mode=today`);
  assert.equal(rToday.ok, true);
  assert.equal(rToday.data.mode, 'today');
  assert.equal(rToday.data.bingIdx, 0);
  assert.equal(ctx.store.settings.customWallpaper, '');
});

test('badges: aiManaged windows never leak unread badges or attach hooks to personal icons', () => {
  const { initBadges } = require('../src/main/badges');
  const siteKey = ['douyin', 'com'].join('.');
  const sent = [];
  const ctx = {
    wins: new Map(),
    focusedId: null,
    win: {
      isDestroyed: () => false,
      isFocused: () => false,
      webContents: { send: (ch, payload) => sent.push([ch, payload]) },
    },
    store: { settings: { notifications: { badge: true, unreadFallback: false } }, siteBadges: {}, notifySites: {}, badgeBgSites: {}, bookmarks: [] },
    saveStore: () => {},
    siteKeyOf: () => siteKey,
    iconCacheDir: () => os.tmpdir(),
  };
  initBadges(ctx);

  // attachBadgeHooks must be a no-op for aiManaged windows
  const events = [];
  const mockWc = {
    on: (ev) => events.push(ev),
    setBackgroundThrottling: () => events.push('throttle'),
  };
  ctx.attachBadgeHooks(mockWc, { aiManaged: true, siteKey }, () => siteKey, () => false);
  assert.equal(events.length, 0);

  // AI-managed window with domDot/badgeCount must not populate personal siteBadges
  ctx.wins.set(1, { id: 1, aiManaged: true, incognito: false, siteKey, domDot: true, badgeCount: 3 });
  ctx.recomputeSiteBadge(siteKey);
  assert.equal(ctx.getBadgesPayload().badges[siteKey], undefined);
  assert.equal(ctx.store.siteBadges[siteKey], undefined);

  // Regular personal window on the same site still reports unread dot normally
  ctx.wins.set(2, { id: 2, aiManaged: false, incognito: false, siteKey, domDot: true, badgeCount: 0 });
  ctx.recomputeSiteBadge(siteKey);
  assert.deepEqual(ctx.getBadgesPayload().badges[siteKey], { count: 0, dot: true });
  assert.deepEqual(ctx.store.siteBadges[siteKey], { count: 0, dot: true });
});

test('muse-hud: showMuseHud does not overwrite HUD while humanTakeover is active', () => {
  const { showMuseHud } = require('../src/main/muse-hud');
  let execCalls = 0;
  const mockWc = {
    isDestroyed: () => false,
    executeJavaScriptInIsolatedWorld: async () => { execCalls += 1; },
    executeJavaScript: async () => { execCalls += 1; },
  };
  const tab = {
    aiManaged: true,
    aiPip: false,
    humanTakeover: true,
    aiOwnerClientId: 'gemini',
    aiOwnerClientName: 'Gemini',
    _museHudState: { actionKey: 'mcp', detail: 'prev' },
    view: { webContents: mockWc },
  };
  const ctx = { wins: new Map([[1, tab]]), store: { settings: { language: 'zh-CN' } } };
  showMuseHud(ctx, tab, { actionKey: 'mcp', detail: 'get_audit_logs', holdMs: 0 });
  assert.equal(execCalls, 0);
  assert.equal(tab._museHudState.detail, 'prev');
});

test('mcp: setAiWindowMode preserves humanTakeover and honors explicit takeover opts', () => {
  const { createMcpManager } = require('../src/main/mcp');
  const events = [];
  let detachCount = 0;
  const executedScripts = [];
  const mockWc = {
    isDestroyed: () => false,
    getURL: () => HTTPS + 'app.example.local/login',
    getTitle: () => 'Login',
    getZoomFactor: () => 1,
    setZoomFactor: () => {},
    setBackgroundThrottling: () => {},
    isFocused: () => false,
    debugger: { isAttached: () => true, detach: () => { detachCount += 1; } },
    executeJavaScriptInIsolatedWorld: async (_w, [{ code }]) => { executedScripts.push(code); },
    executeJavaScript: async (code) => { executedScripts.push(code); },
  };
  const tab = {
    id: 42,
    aiManaged: true,
    aiPip: true,
    humanTakeover: false,
    aiOwnerClientId: 'gemini',
    aiOwnerClientName: 'Gemini',
    view: { webContents: mockWc, setBounds: () => {} },
    bounds: { x: 0, y: 0, width: 320, height: 240 },
  };
  const wins = new Map([[42, tab]]);
  const store = { settings: { language: 'zh-CN', mcp: { enabled: true, port: 0, token: 'tok' } } };
  const mcp = createMcpManager({
    wins,
    getMainWin: () => ({ isDestroyed: () => false, webContents: { isDestroyed: () => false, send: (ch, payload) => events.push([ch, payload]), focus: () => {} } }),
    getStore: () => store,
    saveStore: () => {},
    createWin: () => 42,
    closeWin: () => {},
    normalizeInput: (u) => u,
    sendState: () => {},
    raiseSystemOverlays: () => {},
  });

  // 1) Explicit takeover from login/takeover popup enables humanTakeover and detaches debugger
  const r1 = mcp.setAiWindowMode(42, 'normal', true, null, null, { takeover: true });
  assert.equal(r1.ok, true);
  assert.equal(r1.privacyLocked, true);
  assert.equal(tab.humanTakeover, true);
  assert.equal(detachCount, 1);
  assert.ok(events.some(([ch, p]) => ch === 'mcp-event' && p.type === 'ai-takeover-state' && p.active === true));
  assert.ok(executedScripts.some(s => s.includes('"mode":"takeover"') && s.includes('你已接管')));

  // 2) Subsequent normal-mode sync without pendingTakeovers must preserve humanTakeover = true
  executedScripts.length = 0;
  const r2 = mcp.setAiWindowMode(42, 'normal', true);
  assert.equal(r2.ok, true);
  assert.equal(r2.privacyLocked, true);
  assert.equal(tab.humanTakeover, true);
  assert.ok(executedScripts.some(s => s.includes('"mode":"takeover"') && s.includes('你已接管')));
  assert.ok(!executedScripts.some(s => s.includes('"mode":"operating"')));
});

test('muse-assistant: configured state auto-syncs with live auth session, drawer sign-in, and muse:status', async () => {
  const Module = require('node:module');
  const origLoad = Module._load;
  const handlers = new Map();
  let mockCookies = [];
  const customElectron = {
    BrowserWindow: class {},
    ipcMain: { handle: (ch, fn) => handlers.set(ch, fn) },
    session: {
      fromPartition: () => ({
        cookies: {
          get: async () => mockCookies,
          remove: async () => { mockCookies = []; },
          flushStore: async () => {},
        },
        clearStorageData: async () => {},
      }),
    },
  };
  Module._load = function (request, parent, isMain) {
    if (request === 'electron') return customElectron;
    return origLoad.apply(this, arguments);
  };

  try {
    const modPath = require.resolve('../src/main/muse-assistant');
    delete require.cache[modPath];
    const { initMuseAssistant, MUSE_LOGIN_RESET_EPOCH } = require('../src/main/muse-assistant');

    const makeCtx = (initCfg = {}, drawerSignedIn = false) => {
      let saveCount = 0;
      const ctx = {
        PARTITION: 'persist:main',
        store: { settings: { museAssistant: { configured: false, loginResetEpoch: 1, ...initCfg } } },
        saveStore: () => { saveCount++; },
        findMuseExtension: () => ({ id: 'muse-ext', name: 'Muse', version: '1.0.0', path: '' }),
        isMuseDrawerSignedIn: async () => drawerSignedIn,
        sendMain: () => {},
      };
      initMuseAssistant(ctx);
      return { ctx, getSaveCount: () => saveCount };
    };

    // 1) No cookie & drawer not signed in -> stays configured: false
    mockCookies = [];
    const c1 = makeCtx();
    assert.equal(await c1.ctx.syncMuseConfiguredFromSession(), false);
    assert.equal(c1.ctx.getMuseConfig().configured, false);

    // 2) Valid Muse auth cookie -> hasMuseAuthSession() auto-syncs configured: true without forcing enabled: true
    mockCookies = [{ domain: '.muse.ai', name: '__session', value: 'valid_session_token_12345', secure: true, path: '/' }];
    const c2 = makeCtx({ enabled: false });
    assert.equal(await c2.ctx.hasMuseAuthSession(), true);
    assert.equal(c2.ctx.getMuseConfig().configured, true);
    assert.equal(c2.ctx.getMuseConfig().enabled, false);
    assert.equal(c2.ctx.getMuseConfig().loginResetEpoch, MUSE_LOGIN_RESET_EPOCH);
    assert.ok(c2.getSaveCount() >= 1);

    // 3) No matching auth cookie, but drawer is signed in -> muse:status auto-syncs configured: true
    mockCookies = [];
    const c3 = makeCtx({}, true);
    const statusFn = handlers.get('muse:status');
    assert.equal(typeof statusFn, 'function');
    const st = await statusFn({});
    assert.equal(st.config.configured, true);
    assert.equal(c3.ctx.getMuseConfig().configured, true);

    // 4) logoutAndReset resets configured back to false cleanly
    const res = await c3.ctx.runMuseAction('logoutAndReset');
    assert.equal(res.ok, true);
    assert.equal(c3.ctx.getMuseConfig().configured, false);
  } finally {
    Module._load = origLoad;
  }
});




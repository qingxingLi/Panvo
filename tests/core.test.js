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
  for (let i = 0; i < count; i++) {
    const dirOff = 6 + i * 16;
    const w = buf[dirOff] || 256;
    const h = buf[dirOff + 1] || 256;
    const dataOffset = buf.readUInt32LE(dirOff + 12);
    if (w < 256 && h < 256) {
      assert.equal(buf.readUInt32LE(dataOffset), 40, `ICO ${w}x${h} frame must be BITMAPINFOHEADER DIB`);
      assert.equal(buf.readInt32LE(dataOffset + 4), w, `ICO ${w}x${h} DIB width`);
      assert.equal(buf.readInt32LE(dataOffset + 8), h * 2, `ICO ${w}x${h} DIB height (XOR + AND)`);
      assert.equal(buf.readUInt16LE(dataOffset + 14), 32, `ICO ${w}x${h} DIB 32-bit BGRA`);
    } else {
      assert.deepEqual(
        buf.subarray(dataOffset, dataOffset + 4),
        Buffer.from([0x89, 0x50, 0x4e, 0x47]),
        `ICO ${w}x${h} frame is valid PNG`
      );
    }
  }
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

test('windows: resolveWinWindowIcon and resolveWinTrayIcon resize 1024px PNG to Windows-safe HICON dimensions', () => {
  const { execFileSync } = require('node:child_process');
  const script = `
    'use strict';
    const assert = require('node:assert/strict');
    const Module = require('node:module');
    const origLoad = Module._load;
    Module._load = function patched(request, parent, isMain) {
      if (request === 'electron') {
        return {
          app: { getPath: () => '/tmp', isPackaged: false, on: () => {}, once: () => {} },
          BrowserWindow: class {},
          WebContentsView: class {},
          session: { fromPartition: () => ({}) },
          nativeTheme: { shouldUseDarkColors: false, on: () => {} },
          nativeImage: { createFromPath: () => ({ isEmpty: () => true }), createEmpty: () => ({ isEmpty: () => true }) },
          Menu: { buildFromTemplate: () => ({ popup: () => {} }) },
          dialog: {}, shell: {}, clipboard: {}, ipcMain: { handle: () => {}, on: () => {} },
          webContents: { fromId: () => null }, screen: {}, Tray: class {},
        };
      }
      return origLoad.apply(this, arguments);
    };
    const { resolveWinWindowIcon } = require('./src/main/windows');
    const { resolveWinTrayIcon } = require('./src/main/win-tray');
    const makeFakeNativeImage = () => ({
      createFromPath(p) {
        if (String(p).endsWith('.ico')) return { isEmpty: () => true, getSize: () => ({ width: 0, height: 0 }) };
        return {
          path: p,
          size: { width: 1024, height: 1024 },
          isEmpty: () => false,
          getSize() { return this.size; },
          resize(opts) {
            return {
              path: p,
              size: { width: opts.width, height: opts.height },
              isEmpty: () => false,
              getSize: () => ({ width: opts.width, height: opts.height }),
            };
          },
        };
      },
      createEmpty: () => ({ isEmpty: () => true }),
    });
    const winImg = resolveWinWindowIcon(makeFakeNativeImage());
    assert.ok(winImg && !winImg.isEmpty(), 'window icon must be non-empty NativeImage');
    assert.ok(winImg.path.endsWith('app-icon-win.png'), 'window icon prefers dedicated Windows PNG');
    assert.deepEqual(winImg.getSize(), { width: 256, height: 256 }, 'window icon resized to <= 256px for Win32 HICON');

    const trayImg = resolveWinTrayIcon(makeFakeNativeImage());
    assert.ok(trayImg && !trayImg.isEmpty(), 'tray icon must be non-empty NativeImage');
    assert.ok(trayImg.path.endsWith('app-icon-win.png'), 'tray icon prefers dedicated Windows PNG');
    assert.deepEqual(trayImg.getSize(), { width: 64, height: 64 }, 'tray icon resized to <= 64px for system tray');
  `;
  execFileSync(process.execPath, ['-e', script], {
    cwd: path.join(__dirname, '..'),
    stdio: 'pipe',
    timeout: 15000,
  });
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

test('ipc-system: readBattery/readNetStats update cache timestamps on error and use lightweight netstat.exe on win32', () => {
  const src = fs.readFileSync(path.join(__dirname, '../src/main/ipc-system.js'), 'utf8');
  assert.ok(src.includes('battCache = { at: Date.now()'), 'readBattery must update battCache.at on empty/error');
  assert.ok(src.includes('netCache.at = Date.now()'), 'readNetStats must update netCache.at on error/empty');
  assert.ok(src.includes("execFile('netstat.exe', ['-e']"), 'readNetStats must use lightweight netstat.exe on win32');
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
  const pillSyncs = [];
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
    syncAiHudPill: (winId, payload) => pillSyncs.push({ winId, payload }),
    destroyAiHudPill: () => {},
  });

  // 1) Explicit takeover from login/takeover popup enables humanTakeover and detaches debugger
  const r1 = mcp.setAiWindowMode(42, 'normal', true, null, null, { takeover: true });
  assert.equal(r1.ok, true);
  assert.equal(r1.privacyLocked, true);
  assert.equal(tab.humanTakeover, true);
  assert.equal(detachCount, 1);
  assert.ok(events.some(([ch, p]) => ch === 'mcp-event' && p.type === 'ai-takeover-state' && p.active === true));
  assert.ok(events.some(([ch, p]) => ch === 'mcp-event' && p.type === 'ai-hud-state' && p.active === true && p.mode === 'takeover'));
  assert.ok(pillSyncs.some(p => p.winId === 42 && p.payload?.mode === 'takeover' && p.payload?.title === '你已接管'));

  // 2) Subsequent normal-mode sync without pendingTakeovers must preserve humanTakeover = true
  executedScripts.length = 0;
  pillSyncs.length = 0;
  const r2 = mcp.setAiWindowMode(42, 'normal', true);
  assert.equal(r2.ok, true);
  assert.equal(r2.privacyLocked, true);
  assert.equal(tab.humanTakeover, true);
  assert.ok(pillSyncs.some(p => p.winId === 42 && p.payload?.mode === 'takeover' && p.payload?.title === '你已接管'));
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

    // 5) finishLoginManual & completeSetup must reject when neither cookie nor drawer is signed in
    mockCookies = [];
    const sentEvents = [];
    const c4 = makeCtx({}, false);
    c4.ctx.sendMain = (ch, payload) => sentEvents.push([ch, payload]);
    const rManualFail = await c4.ctx.runMuseAction('finishLoginManual');
    assert.equal(rManualFail.ok, false);
    assert.equal(rManualFail.signedIn, false);
    assert.equal(rManualFail.error, 'not_signed_in');
    assert.equal(c4.ctx.getMuseConfig().configured, false);
    assert.equal(sentEvents.length, 0);

    const rCompleteFail = await c4.ctx.runMuseAction('completeSetup');
    assert.equal(rCompleteFail.ok, false);
    assert.equal(rCompleteFail.signedIn, false);
    assert.equal(rCompleteFail.error, 'not_signed_in');
    assert.equal(c4.ctx.getMuseConfig().configured, false);
    assert.equal(sentEvents.length, 0);

    // 6) Once signed in, finishLoginManual & completeSetup succeed and mark configured: true
    mockCookies = [{ domain: '.muse.ai', name: '__session', value: 'valid_session_token_99999', secure: true, path: '/' }];
    const rManualOk = await c4.ctx.runMuseAction('finishLoginManual');
    assert.equal(rManualOk.ok, true);
    assert.equal(rManualOk.signedIn, true);
    assert.equal(c4.ctx.getMuseConfig().configured, true);
    const rCompleteOk = await c4.ctx.runMuseAction('completeSetup');
    assert.equal(rCompleteOk.ok, true);
    assert.equal(rCompleteOk.signedIn, true);
    assert.equal(c4.ctx.getMuseConfig().configured, true);
    await c4.ctx.runMuseAction('logoutAndReset');

    // 7) Pre-login device/OAuth cookies on the login page must NOT trigger completed or configured: true;
    //    when web window finishes sign-in, watcher triggers native muse-ui auth sync, and once drawer becomes signed in
    //    automatically transitions authState to 'ready' and emits muse-setup-event completed
    mockCookies = [{ domain: '.muse.ai', name: 'hatch_native_auth_device', value: 'prelogin_device_cookie_12345', secure: true, path: '/' }];
    const watchEvents = [];
    let syncTriggerCount = 0;
    let mockDrawerSignedIn = false;
    let mockWebSignedIn = false;
    const c5 = makeCtx({}, false);
    c5.ctx.isMuseDrawerSignedIn = async () => mockDrawerSignedIn;
    c5.ctx.isMuseWebWindowSignedIn = async () => mockWebSignedIn;
    c5.ctx.triggerMuseAuthSync = async () => {
      syncTriggerCount++;
      if (mockWebSignedIn) mockDrawerSignedIn = true;
      return true;
    };
    c5.ctx.sendMain = (ch, payload) => watchEvents.push([ch, payload]);
    c5.ctx.openMuseDrawer = () => {};
    assert.equal(await c5.ctx.hasMuseAuthSession(), false, 'pre-login device cookie must not count as signed in');
    const rStart = await c5.ctx.runMuseAction('startSetupLogin');
    assert.equal(rStart.status.authState, 'signing_in');
    // Simulate user finishing sign-in in regular Panvo web window -> triggers native sync -> drawer turns signed in
    mockWebSignedIn = true;
    const watchDeadline = Date.now() + 3000;
    while (!watchEvents.some(([ch, p]) => ch === 'muse-setup-event' && p?.step === 'completed') && Date.now() < watchDeadline) {
      await new Promise(r => setTimeout(r, 60));
    }
    assert.equal(c5.ctx.getMuseConfig().configured, true);
    assert.equal(c5.ctx.getMuseStatus().authState, 'ready');
    assert.ok(syncTriggerCount >= 1, 'web login detection must trigger native muse-ui auth sync');
    assert.equal(mockDrawerSignedIn, true, 'completed event must only fire after drawer itself is signed in');
    assert.ok(watchEvents.some(([ch, p]) => ch === 'muse-setup-event' && p?.step === 'completed' && p?.authState === 'ready'));
    await c5.ctx.runMuseAction('logoutAndReset');
    assert.equal(c5.ctx.getMuseStatus().authState, 'signed_out');

    // 8) logoutAndReset closes open Muse tabs, and muse:status corrects stale configured:true when drawer reports signedOut
    const closedTabs = [];
    const c6 = makeCtx({ configured: true }, false);
    const museChatUrl = HTTPS + ['muse', 'ai'].join('.') + '/chat/123';
    c6.ctx.wins = new Map([[77, { id: 77, view: { webContents: { getURL: () => museChatUrl } } }]]);
    c6.ctx.closeWin = (id) => closedTabs.push(id);
    c6.ctx.getMuseExtensionAuthStatus = async () => ({ available: true, state: 'signedOut', signedIn: false, vmId: null, hasIdentity: false, welcomed: true });
    const statusHandler = handlers.get('muse:status');
    const stSyncedOut = await statusHandler({});
    assert.equal(stSyncedOut.config.configured, false, 'muse:status must correct stale configured:true when drawer is signedOut');
    assert.equal(stSyncedOut.authState, 'signed_out');
    await c6.ctx.runMuseAction('logoutAndReset');
    assert.deepEqual(closedTabs, [77], 'logoutAndReset must close open Muse web tabs');
  } finally {
    Module._load = origLoad;
  }
});

test('windows: cold-start Muse prewarm attaches Gateway panelIntent after channel load and forbids recreate while CDP/cmd is active', async () => {
  const Module = require('node:module');
  const { EventEmitter } = require('node:events');
  const origLoad = Module._load;
  let nextWcId = 100;
  const createdViews = [];
  const sentIntents = [];
  const selectedTabs = [];
  let museAttachedInDom = false;
  // Simulate cold-start bridge state: starts in conn='error' (unreachable) -> recovers to connected+registered before minting grant
  let museBridgeState = { browserCore: 'ready', conn: 'error', connError: 'pairing_transport_error', welcomed: true, registered: false, activeTasks: 0, workingTabs: 0, tabTasks: {} };
  let bridgeRecoverCalls = 0;
  let musePanelReady = true;
  let museFrameHasComposer = true;
  let cmdDebuggerAttached = false;

  class MockWebContents extends EventEmitter {
    constructor(opts = {}) {
      super();
      this.id = nextWcId++;
      this._destroyed = false;
      this._url = '';
      this._loading = false;
      this._opts = opts;
      this.session = { mock: true };
      this.debugger = {
        isAttached: () => cmdDebuggerAttached,
        attach: () => { cmdDebuggerAttached = true; },
        detach: () => { cmdDebuggerAttached = false; },
      };
      this.mainFrame = {
        framesInSubtree: [],
        frames: [],
      };
    }
    isDestroyed() { return this._destroyed; }
    isLoading() { return this._loading; }
    getURL() { return this._url; }
    getTitle() { return this._url.includes('cmd.panvo.local') ? 'Panvo Local Command & MCP Gateway' : 'Mock'; }
    setBackgroundThrottling() {}
    setWindowOpenHandler() {}
    setZoomFactor() {}
    getZoomFactor() { return 1; }
    focus() {}
    insertCSS() { return Promise.resolve('css1'); }
    close() { this.destroy(); }
    destroy() {
      if (this._destroyed) return;
      this._destroyed = true;
      this.emit('destroyed');
    }
    loadURL(u) {
      this._url = String(u || '');
      if (this._url.includes('cmd.panvo.local') || this._url.includes('/__panvo_cmd/')) {
        // Simulate cold-start async load where cwc is initially loading before did-finish-load
        this._loading = true;
        setTimeout(() => {
          if (this._destroyed) return;
          this._loading = false;
          this.emit('did-finish-load');
        }, 40);
      } else if (this._url.startsWith('chrome-extension://')) {
        const subFrame = {
          url: 'https://muse.ai/chat',
          isDestroyed: () => this._destroyed,
          executeJavaScript: async (code) => {
            if (code.includes('data-panvo-tab-chip')) {
              if (!museFrameHasComposer) return { attached: false, reason: 'no_input', url: 'https://muse.ai/chat' };
              return museAttachedInDom
                ? { attached: true, reason: 'chip', url: 'https://muse.ai/chat' }
                : { attached: false, reason: 'not_found', url: 'https://muse.ai/chat' };
            }
            return true;
          },
        };
        this.mainFrame.framesInSubtree = [subFrame];
        this.mainFrame.frames = [subFrame];
        setTimeout(() => {
          if (this._destroyed) return;
          this.emit('dom-ready');
          this.emit('did-finish-load');
        }, 15);
      }
      return Promise.resolve();
    }
    async executeJavaScript(code) {
      const s = String(code || '');
      if (s.includes("getAttribute('data-ready') === 'true'")) return musePanelReady;
      if (s.includes("chrome.storage.session.get('muse.status')")) return museBridgeState;
      if (s.includes("type: 'connect'")) {
        bridgeRecoverCalls++;
        museBridgeState = { browserCore: 'ready', conn: 'connected', connError: null, welcomed: true, registered: true, activeTasks: 0, workingTabs: 0, tabTasks: {} };
        return true;
      }
      if (s.includes("'muse.panelIntent'")) {
        assert.equal(museBridgeState.registered, true, 'must not mint tab.grant before bridge is registered');
        const m = s.match(/tabId:\s*(\d+)/);
        const tabId = m ? Number(m[1]) : -1;
        sentIntents.push({ tabId, at: Date.now() });
        museAttachedInDom = true;
        return { ok: true, winId: 1, tabId, tabUrl: 'https://cmd.panvo.local/', consumedByPanel: true, rotated: false, tabOwnedByPrevThread: false };
      }
      return null;
    }
  }

  class MockWebContentsView {
    constructor(opts = {}) {
      this.webContents = new MockWebContents(opts);
      this._visible = false;
      this._bounds = { x: 0, y: 0, width: 800, height: 600 };
      createdViews.push(this);
    }
    setVisible(v) { this._visible = !!v; }
    setBounds(b) { this._bounds = b; }
    getBounds() { return this._bounds; }
    setBorderRadius() {}
    setBackgroundColor() {}
  }

  class MockBrowserWindow {
    constructor(opts = {}) {
      this.webContents = new MockWebContents(opts);
      this._visible = false;
      this._bounds = { x: 0, y: 0, width: 800, height: 600 };
      createdViews.push(this);
    }
    isDestroyed() { return this.webContents.isDestroyed(); }
    destroy() { this.webContents.destroy(); }
    setVisible(v) { this._visible = !!v; }
    setBounds(b) { this._bounds = b; }
    getBounds() { return this._bounds; }
  }

  const customElectron = {
    app: { getVersion: () => '1.0.0', getPath: () => '/tmp' },
    BrowserWindow: MockBrowserWindow,
    WebContentsView: MockWebContentsView,
    webFrameMain: { fromId: () => null },
    session: {
      fromPartition: () => ({
        extensions: {
          getAllExtensions: () => [{
            id: 'jnakhhjmpmoohbjgfccbccfoifnmbdjd',
            name: 'Muse',
            version: '1.0.0',
            path: '',
            manifest: { name: 'Muse', side_panel: { default_path: 'panel/index.html' } },
          }],
        },
      }),
    },
    Menu: { buildFromTemplate: () => ({}), setApplicationMenu: () => {} },
    MenuItem: class {},
    shell: {},
    clipboard: { writeText: () => {} },
    screen: { getCursorScreenPoint: () => ({ x: 0, y: 0 }), getDisplayNearestPoint: () => ({ workArea: { x: 0, y: 0, width: 1440, height: 900 } }) },
    nativeImage: { createFromBuffer: () => ({ isEmpty: () => true, getSize: () => ({ width: 0, height: 0 }) }) },
    nativeTheme: { shouldUseDarkColors: false },
    ShareMenu: class {},
  };

  Module._load = function (request, parent, isMain) {
    if (request === 'electron') return customElectron;
    return origLoad.apply(this, arguments);
  };

  let stopLocalCmdServer = null;
  let ctx = null;
  try {
    const winModPath = require.resolve('../src/main/windows');
    const localCmdModPath = require.resolve('../src/main/local-cmd');
    delete require.cache[winModPath];
    delete require.cache[require.resolve('../src/main/win-fit')];
    delete require.cache[require.resolve('../src/main/muse-drawer')];
    const { initWindows } = require('../src/main/windows');
    ({ stopLocalCmdServer } = require(localCmdModPath));

    const tabsMap = new Map();
    const winCache = new Map([[1, { id: 1, tabs: [] }]]);
    const mainWin = {
      id: 1,
      isDestroyed: () => false,
      getContentBounds: () => ({ x: 0, y: 0, width: 1440, height: 900 }),
      contentView: {
        children: [],
        addChildView(v) { if (!this.children.includes(v)) this.children.push(v); },
        removeChildView(v) { this.children = this.children.filter(x => x !== v); },
      },
      webContents: { isDestroyed: () => false, send: () => {}, focus: () => {} },
    };

    ctx = {
      PARTITION: 'persist:main',
      win: mainWin,
      wins: new Map(),
      store: { settings: { museAssistant: { enabled: true, configured: true, prewarmOnStartup: true } } },
      getMuseConfig: () => ctx.store.settings.museAssistant,
      installSessionHandlers: () => {},
      installLanCertTrust: () => {},
      installNetAdBlock: () => {},
      applyProxyToSession: () => {},
      sendMain: () => {},
      sendState: () => {},
      chromeExts: {
        ctx: {
          store: {
            addWindow: () => {},
            lastFocusedWindowId: 1,
            windowDetailsCache: winCache,
            getTabById: (id) => tabsMap.get(id),
          },
        },
        addTab: (wc) => { tabsMap.set(wc.id, wc); },
        removeTab: (wc) => { tabsMap.delete(wc.id); },
        selectTab: (wc) => { selectedTabs.push(wc.id); },
        api: { tabs: { createTabDetails: () => ({}) } },
      },
    };

    initWindows(ctx);

    // Cold start: prewarmMuseDrawer creates cmdChannelView (initially loading) + off-screen visible prewarmed extPopupView
    const ok = ctx.prewarmMuseDrawer();
    assert.equal(ok, true);
    assert.equal(ctx.extPopupView._visible, true, 'prewarmed extPopupView must stay visible off-screen so muse.ai iframe runs rAF/panel.ready');
    assert.ok(ctx.extPopupView.getBounds().x <= -10000, 'prewarmed extPopupView must be positioned off-screen while prewarming');
    const initialCmdWcId = ctx.cmdChannelView?.webContents?.id;
    assert.ok(initialCmdWcId > 0, 'cmdChannelView should be created on cold start');
    assert.ok(selectedTabs.includes(initialCmdWcId), 'cmdChannelView must be selected in chromeExts immediately on cold start');

    // Wait for cold-start channel load + attach watch to fire muse.panelIntent while prewarmed
    const deadline = Date.now() + 2500;
    while (sentIntents.length === 0 && Date.now() < deadline) {
      await new Promise(r => setTimeout(r, 30));
    }
    assert.ok(sentIntents.length >= 1, 'cold-start prewarm must send muse.panelIntent instead of blocking on cmdBusy/minimized');
    assert.equal(sentIntents[0].tabId, initialCmdWcId, 'panelIntent must target the live Gateway cmdChannelView tabId');
    assert.equal(ctx.cmdChannelView.webContents.id, initialCmdWcId, 'cold start must not spuriously destroy/recreate cmdChannelView');

    // Now simulate an active CDP/command task owning initialCmdWcId with composer temporarily missing chip
    museAttachedInDom = false;
    cmdDebuggerAttached = true;
    ctx._lastLocalCmdAt = Date.now();
    museBridgeState = {
      conn: 'connected',
      welcomed: true,
      registered: true,
      activeTasks: 1,
      workingTabs: 1,
      tabTasks: { [initialCmdWcId]: 'task-active-1' },
    };
    ctx.extPopupView?._ensureGatewayAttached?.();
    await new Promise(r => setTimeout(r, 450));
    assert.equal(ctx.cmdChannelView.webContents.id, initialCmdWcId, 'active CDP/task must forbid destroying/recreating cmdChannelView');
  } finally {
    try { ctx?.closeExtPopupView?.(); } catch {}
    for (const v of createdViews) {
      try { v.webContents.destroy(); } catch {}
    }
    try { stopLocalCmdServer?.(); } catch {}
    Module._load = origLoad;
  }
});

test('windows: cold start auto-dismisses leftover stale Gateway chip from previous process, re-binds live channel, and teardownCmdChannelView cleanly removes tab on quit', async () => {
  const Module = require('node:module');
  const { EventEmitter } = require('node:events');
  const origLoad = Module._load;
  let nextWcId = 200;
  const createdViews = [];
  const sentIntents = [];
  const removedTabs = [];
  let dismissedCount = 0;
  // Simulate Muse restoring the previous session's dead Gateway chip (old boot tag [dead00])
  let chipTextInDom = 'Panvo Local Command & MCP Gateway [dead00]';
  // Simulate cold-start bridge state: starts in conn='error' (unreachable) -> recovers to connected+registered before minting grant
  let museBridgeState = { browserCore: 'ready', conn: 'error', connError: 'pairing_transport_error', welcomed: true, registered: false, activeTasks: 0, workingTabs: 0, tabTasks: {} };
  let bridgeRecoverCalls = 0;
  let cmdDebuggerAttached = false;
  let curBootTag = '';

  class MockWebContents extends EventEmitter {
    constructor(opts = {}) {
      super();
      this.id = nextWcId++;
      this._destroyed = false;
      this._url = '';
      this._loading = false;
      this._opts = opts;
      this.session = { mock: true };
      this.debugger = {
        isAttached: () => cmdDebuggerAttached,
        attach: () => { cmdDebuggerAttached = true; },
        detach: () => { cmdDebuggerAttached = false; },
      };
      this.mainFrame = { framesInSubtree: [], frames: [] };
    }
    isDestroyed() { return this._destroyed; }
    isLoading() { return this._loading; }
    getURL() { return this._url; }
    getTitle() { return (this._url.includes('cmd.panvo.local') || this._url.includes('/__panvo_cmd/')) ? `Panvo Local Command & MCP Gateway [${curBootTag}]` : 'Mock'; }
    setBackgroundThrottling() {}
    setWindowOpenHandler() {}
    setZoomFactor() {}
    getZoomFactor() { return 1; }
    focus() {}
    insertCSS() { return Promise.resolve('css1'); }
    close() { this.destroy(); }
    destroy() {
      if (this._destroyed) return;
      this._destroyed = true;
      this.emit('destroyed');
    }
    loadURL(u) {
      this._url = String(u || '');
      if (this._url.includes('cmd.panvo.local') || this._url.includes('/__panvo_cmd/')) {
        this._loading = false;
        setTimeout(() => { if (!this._destroyed) this.emit('did-finish-load'); }, 10);
      } else if (this._url.startsWith('chrome-extension://')) {
        const subFrame = {
          url: 'https://muse.ai/chat',
          isDestroyed: () => this._destroyed,
          executeJavaScript: async (code) => {
            if (code.includes('shouldDismissText')) {
              if (chipTextInDom && (code.includes('dismissAll = true') || !chipTextInDom.includes(`[${curBootTag}]`))) {
                const prev = chipTextInDom;
                chipTextInDom = '';
                dismissedCount++;
                return { dismissed: 1, clicked: [prev] };
              }
              return { dismissed: 0, clicked: [] };
            }
            if (code.includes('classifyCmd')) {
              if (!chipTextInDom) return { attached: false, reason: 'not_found', url: 'https://muse.ai/chat' };
              if (chipTextInDom.includes(`[${curBootTag}]`)) {
                return { attached: true, reason: 'chip_current', url: 'https://muse.ai/chat', txt: chipTextInDom };
              }
              return { attached: false, reason: 'stale_chip', staleKind: 'explicit', url: 'https://muse.ai/chat', txt: chipTextInDom };
            }
            return true;
          },
        };
        this.mainFrame.framesInSubtree = [subFrame];
        this.mainFrame.frames = [subFrame];
        setTimeout(() => {
          if (this._destroyed) return;
          this.emit('dom-ready');
          this.emit('did-finish-load');
        }, 10);
      }
      return Promise.resolve();
    }
    async executeJavaScript(code) {
      const s = String(code || '');
      if (s.includes("getAttribute('data-ready') === 'true'")) return true;
      if (s.includes("chrome.storage.session.get('muse.status')")) return museBridgeState;
      if (s.includes("type: 'connect'")) {
        bridgeRecoverCalls++;
        museBridgeState = { browserCore: 'ready', conn: 'connected', connError: null, welcomed: true, registered: true, activeTasks: 0, workingTabs: 0, tabTasks: {} };
        return true;
      }
      if (s.includes("'muse.panelIntent'")) {
        assert.equal(museBridgeState.registered, true, 'must not mint tab.grant before bridge is registered');
        const m = s.match(/tabId:\s*(\d+)/);
        const tabId = m ? Number(m[1]) : -1;
        sentIntents.push({ tabId, hadClearedStaleBeforeSend: dismissedCount >= 1 });
        chipTextInDom = `Panvo Local Command & MCP Gateway [${curBootTag}]`;
        return { ok: true, winId: 1, tabId, tabUrl: 'https://cmd.panvo.local/', consumedByPanel: true, rotated: false, tabOwnedByPrevThread: false };
      }
      return null;
    }
  }

  class MockWebContentsView {
    constructor(opts = {}) {
      this.webContents = new MockWebContents(opts);
      this._visible = false;
      this._bounds = { x: 0, y: 0, width: 800, height: 600 };
      createdViews.push(this);
    }
    setVisible(v) { this._visible = !!v; }
    setBounds(b) { this._bounds = b; }
    getBounds() { return this._bounds; }
    setBorderRadius() {}
    setBackgroundColor() {}
  }

  class MockBrowserWindow {
    constructor(opts = {}) {
      this.webContents = new MockWebContents(opts);
      this._visible = false;
      this._bounds = { x: 0, y: 0, width: 800, height: 600 };
      createdViews.push(this);
    }
    isDestroyed() { return this.webContents.isDestroyed(); }
    destroy() { this.webContents.destroy(); }
    setVisible(v) { this._visible = !!v; }
    setBounds(b) { this._bounds = b; }
    getBounds() { return this._bounds; }
  }

  const customElectron = {
    app: { getVersion: () => '1.0.0', getPath: () => '/tmp' },
    BrowserWindow: MockBrowserWindow,
    WebContentsView: MockWebContentsView,
    webFrameMain: { fromId: () => null },
    session: {
      fromPartition: () => ({
        extensions: {
          getAllExtensions: () => [{
            id: 'jnakhhjmpmoohbjgfccbccfoifnmbdjd',
            name: 'Muse',
            version: '1.0.0',
            path: '',
            manifest: { name: 'Muse', side_panel: { default_path: 'panel/index.html' } },
          }],
        },
      }),
    },
    Menu: { buildFromTemplate: () => ({}), setApplicationMenu: () => {} },
    MenuItem: class {},
    shell: {},
    clipboard: { writeText: () => {} },
    screen: { getCursorScreenPoint: () => ({ x: 0, y: 0 }), getDisplayNearestPoint: () => ({ workArea: { x: 0, y: 0, width: 1440, height: 900 } }) },
    nativeImage: { createFromBuffer: () => ({ isEmpty: () => true, getSize: () => ({ width: 0, height: 0 }) }) },
    nativeTheme: { shouldUseDarkColors: false },
    ShareMenu: class {},
  };

  Module._load = function (request, parent, isMain) {
    if (request === 'electron') return customElectron;
    return origLoad.apply(this, arguments);
  };

  let stopLocalCmdServer = null;
  let ctx = null;
  try {
    const winModPath = require.resolve('../src/main/windows');
    const localCmdModPath = require.resolve('../src/main/local-cmd');
    delete require.cache[winModPath];
    delete require.cache[require.resolve('../src/main/win-fit')];
    delete require.cache[require.resolve('../src/main/muse-drawer')];
    const { initWindows } = require('../src/main/windows');
    const localCmd = require(localCmdModPath);
    stopLocalCmdServer = localCmd.stopLocalCmdServer;
    curBootTag = localCmd.getLocalCmdBootTag();

    const tabsMap = new Map();
    const mainWin = {
      id: 1,
      isDestroyed: () => false,
      getContentBounds: () => ({ x: 0, y: 0, width: 1440, height: 900 }),
      contentView: {
        children: [],
        addChildView(v) { if (!this.children.includes(v)) this.children.push(v); },
        removeChildView(v) { this.children = this.children.filter(x => x !== v); },
      },
      webContents: { isDestroyed: () => false, send: () => {}, focus: () => {} },
    };

    ctx = {
      PARTITION: 'persist:main',
      win: mainWin,
      wins: new Map(),
      store: { settings: { museAssistant: { enabled: true, configured: true, prewarmOnStartup: true } } },
      getMuseConfig: () => ctx.store.settings.museAssistant,
      installSessionHandlers: () => {},
      installLanCertTrust: () => {},
      installNetAdBlock: () => {},
      applyProxyToSession: () => {},
      sendMain: () => {},
      sendState: () => {},
      chromeExts: {
        ctx: {
          store: {
            addWindow: () => {},
            lastFocusedWindowId: 1,
            windowDetailsCache: new Map(),
            getTabById: (id) => tabsMap.get(id),
          },
        },
        addTab: (wc) => { tabsMap.set(wc.id, wc); },
        removeTab: (wc) => { removedTabs.push(wc.id); tabsMap.delete(wc.id); },
        selectTab: () => {},
        api: { tabs: { createTabDetails: () => ({}) } },
      },
    };

    initWindows(ctx);
    ctx.prewarmMuseDrawer();
    const initialStaleCollidingId = ctx.cmdChannelView.webContents.id;

    const deadline = Date.now() + 2500;
    while (sentIntents.length === 0 && Date.now() < deadline) {
      await new Promise(r => setTimeout(r, 30));
    }
    const freshLiveCmdId = ctx.cmdChannelView.webContents.id;
    assert.equal(dismissedCount, 1, 'stale previous-process Gateway chip must be auto-dismissed once on cold start');
    assert.notEqual(freshLiveCmdId, initialStaleCollidingId, 'dismissing stale previous-process chip must proactively rotate to a fresh non-colliding tabId');
    assert.equal(sentIntents.length, 1, 'must send muse.panelIntent after dismissing stale chip');
    assert.equal(sentIntents[0].hadClearedStaleBeforeSend, true, 'must dismiss stale chip before sending new panelIntent');
    assert.equal(sentIntents[0].tabId, freshLiveCmdId, 'first panelIntent must target the freshly rotated tabId');
    assert.ok(ctx.cmdChannelView.webContents.getURL().includes('/__panvo_cmd/'), 'cmdChannelView should load direct loopback Gateway URL to avoid cold-start onBeforeRequest/DNS races');
    assert.ok(chipTextInDom.includes(`[${curBootTag}]`), 'fresh current-session Gateway chip must now be attached');

    // Verify clean quit teardown detaches debugger and notifies chromeExts.removeTab before closing view
    cmdDebuggerAttached = true;
    ctx.teardownCmdChannelView();
    assert.equal(cmdDebuggerAttached, false, 'teardownCmdChannelView must detach CDP debugger');
    assert.ok(removedTabs.includes(freshLiveCmdId), 'teardownCmdChannelView must call chromeExts.removeTab(cwc)');
    assert.equal(ctx.cmdChannelView, null);
  } finally {
    try { ctx?.closeExtPopupView?.(); } catch {}
    for (const v of createdViews) {
      try { v.webContents.destroy(); } catch {}
    }
    try { stopLocalCmdServer?.(); } catch {}
    Module._load = origLoad;
  }
});

test('electron-chrome-extensions patch: registers crx-i18n-bundle sync IPC on MV3 ServiceWorker ipc to prevent 30s freeze', () => {
  const patchPath = path.join(__dirname, '..', 'patches', 'electron-chrome-extensions', 'cjs', 'index.js');
  const distPath = path.join(__dirname, '..', 'node_modules', 'electron-chrome-extensions', 'dist', 'cjs', 'index.js');
  const patchSrc = fs.readFileSync(patchPath, 'utf8');
  assert.equal(fs.readFileSync(distPath, 'utf8'), patchSrc, 'node_modules copy must match patches/electron-chrome-extensions/cjs/index.js');
  assert.ok(patchSrc.includes('serviceWorker.ipc.on("crx-i18n-bundle"'), 'ServiceWorker ipc must handle crx-i18n-bundle sync IPC');

  // Verify the runtime handler sets event.returnValue synchronously with extension _locales messages
  const museExtDir = fs.mkdtempSync(path.join(os.tmpdir(), 'panvo-crx-i18n-'));
  fs.mkdirSync(path.join(museExtDir, '_locales', 'en'), { recursive: true });
  fs.writeFileSync(path.join(museExtDir, '_locales', 'en', 'messages.json'), JSON.stringify({ appName: { message: 'Sample Ext' } }));
  const swIpcListeners = new Map();
  const swStatusCbs = [];
  const fakeWorker = {
    scope: 'chrome-extension://jnakhhjmpmoohbjgfccbccfoifnmbdjd/',
    ipc: {
      handle: () => {},
      on: (ch, fn) => { swIpcListeners.set(ch, fn); },
    },
  };
  const fakeSession = {
    protocol: { isProtocolHandled: () => false, handle: () => {}, unhandle: () => {} },
    registerPreloadScript: () => {},
    extensions: {
      on: () => {},
      addListener: () => {},
      getExtension: (id) => id === 'jnakhhjmpmoohbjgfccbccfoifnmbdjd'
        ? { id, path: museExtDir, manifest: { default_locale: 'en' } }
        : null,
      getAllExtensions: () => [],
    },
    serviceWorkers: {
      on: (evt, fn) => { if (evt === 'running-status-changed') swStatusCbs.push(fn); },
      getWorkerFromVersionID: () => fakeWorker,
      getAllRunning: () => ({}),
    },
    cookies: { addListener: () => {}, on: () => {} },
    webRequest: { onBeforeSendHeaders: () => {}, onHeadersReceived: () => {} },
  };
  const Module = require('node:module');
  const origLoad = Module._load;
  const prevReg = globalThis.__cayoCrxI18nRegistered;
  delete globalThis.__cayoCrxI18nRegistered;
  delete require.cache[require.resolve(patchPath)];
  Module._load = function (req, parent, isMain) {
    if (req === 'electron') {
      return {
        app: {
          on: () => {},
          once: () => {},
          isReady: () => true,
          whenReady: () => Promise.resolve(),
          getPath: () => os.tmpdir(),
          getAppPath: () => path.join(__dirname, '..'),
        },
        protocol: { registerSchemesAsPrivileged: () => {} },
        ipcMain: { handle: () => {}, on: () => {} },
        session: { defaultSession: fakeSession, fromPartition: () => fakeSession },
        BrowserWindow: { getAllWindows: () => [], fromWebContents: () => null },
        webContents: { getAllWebContents: () => [], fromId: () => null },
      };
    }
    return origLoad.apply(this, arguments);
  };
  try {
    const { ElectronChromeExtensions } = require(patchPath);
    new ElectronChromeExtensions({ session: fakeSession });
    assert.ok(swStatusCbs.length > 0, 'running-status-changed listener must be attached');
    for (const cb of swStatusCbs) cb({ runningStatus: 'starting', versionId: 1 });
    const handler = swIpcListeners.get('crx-i18n-bundle');
    assert.equal(typeof handler, 'function', 'serviceWorker.ipc must register crx-i18n-bundle');
    const syncEvent = { session: fakeSession, returnValue: undefined };
    handler(syncEvent, 'jnakhhjmpmoohbjgfccbccfoifnmbdjd');
    assert.ok(syncEvent.returnValue && typeof syncEvent.returnValue === 'object', 'event.returnValue must be set synchronously');
    assert.equal(syncEvent.returnValue.uiLanguage, 'zh-CN');
    assert.ok(Object.keys(syncEvent.returnValue.messages || {}).length > 0, 'extension i18n messages must be returned');
  } finally {
    Module._load = origLoad;
    if (prevReg !== undefined) globalThis.__cayoCrxI18nRegistered = prevReg;
    else delete globalThis.__cayoCrxI18nRegistered;
    delete require.cache[require.resolve(patchPath)];
    fs.rmSync(museExtDir, { recursive: true, force: true });
  }
});

test('Windows close prompt, remember preference, and system tray menu', async () => {
  const { normalizeWinCloseAction, getWinTrayCopy, initWinTray } = require('../src/main/win-tray');

  assert.equal(normalizeWinCloseAction(undefined), 'ask');
  assert.equal(normalizeWinCloseAction('TRAY'), 'tray');
  assert.equal(normalizeWinCloseAction('quit'), 'quit');
  assert.equal(normalizeWinCloseAction('invalid'), 'ask');
  assert.equal(getWinTrayCopy('zh-CN').menuQuit, '退出 Panvo');
  assert.equal(getWinTrayCopy('zh-TW').menuQuit, '退出 Panvo');
  assert.equal(getWinTrayCopy('en-US').menuQuit, 'Quit Panvo');

  const createHarness = (initialAction = 'ask', platform = 'win32') => {
    let hidden = false;
    let skipTaskbar = false;
    let shownCount = 0;
    let focusedCount = 0;
    let quitCount = 0;
    let saveCount = 0;
    let museOpened = 0;
    let updateChecked = 0;
    const sentMain = [];
    const balloons = [];
    let trayInstances = [];
    let nextDialogResult = { response: 2, checkboxChecked: false };
    let dialogCalls = [];

    class FakeTray {
      constructor(icon) {
        this.icon = icon;
        this.destroyed = false;
        this.handlers = new Map();
        this.contextMenu = null;
        this.tooltip = '';
        trayInstances.push(this);
      }
      setToolTip(t) { this.tooltip = t; }
      setContextMenu(m) { this.contextMenu = m; }
      on(ev, fn) { this.handlers.set(ev, fn); }
      emit(ev) { this.handlers.get(ev)?.(); }
      displayBalloon(opts) { balloons.push(opts); }
      isDestroyed() { return this.destroyed; }
      destroy() { this.destroyed = true; }
    }

    const ctx = {
      isQuitting: false,
      store: { settings: { language: 'zh-CN', winCloseAction: initialAction } },
      win: {
        isDestroyed: () => false,
        isMinimized: () => false,
        restore: () => {},
        hide: () => { hidden = true; },
        show: () => { hidden = false; shownCount++; },
        focus: () => { focusedCount++; },
        setSkipTaskbar: (v) => { skipTaskbar = !!v; },
      },
      saveStore: () => { saveCount++; },
      sendMain: (ch, arg) => { sentMain.push([ch, arg]); },
      findMuseExtension: () => ({ id: 'muse-ext' }),
      getMuseConfig: () => ({ enabled: true }),
      toggleExtDrawer: () => { museOpened++; },
      appUpdater: { checkForUpdates: () => { updateChecked++; } },
    };

    initWinTray(ctx, {
      platform,
      app: { quit: () => { quitCount++; } },
      Tray: FakeTray,
      Menu: { buildFromTemplate: (tpl) => ({ template: tpl }) },
      dialog: {
        showMessageBox: async (_parent, opts) => {
          dialogCalls.push(opts);
          return nextDialogResult;
        },
      },
      nativeImage: {
        createFromPath: () => ({ isEmpty: () => false }),
        createEmpty: () => ({ isEmpty: () => true }),
      },
    });

    return {
      ctx,
      setDialogResult: (r) => { nextDialogResult = r; },
      state: () => ({
        hidden, skipTaskbar, shownCount, focusedCount, quitCount,
        saveCount, museOpened, updateChecked, sentMain, balloons,
        trayInstances, dialogCalls,
      }),
    };
  };

  // 1) Ask mode -> Minimize to tray + Remember
  {
    const h = createHarness('ask', 'win32');
    h.setDialogResult({ response: 0, checkboxChecked: true });
    let prevented = false;
    const intercepted = h.ctx.handleWinClose({ preventDefault: () => { prevented = true; } });
    assert.equal(intercepted, true);
    assert.equal(prevented, true);
    await new Promise(r => setImmediate(r));
    const st = h.state();
    assert.equal(st.dialogCalls.length, 1);
    assert.equal(st.hidden, true);
    assert.equal(st.skipTaskbar, true);
    assert.equal(h.ctx.store.settings.winCloseAction, 'tray');
    assert.equal(st.saveCount, 1);
    assert.equal(st.balloons.length, 1);
    assert.deepEqual(st.sentMain.at(-1), ['menu-action', 'win-close-action-sync']);
    assert.equal(st.trayInstances.length, 1);

    // Click tray icon -> restores window & taskbar entry
    st.trayInstances[0].emit('click');
    const stAfter = h.state();
    assert.equal(stAfter.hidden, false);
    assert.equal(stAfter.skipTaskbar, false);
    assert.equal(stAfter.shownCount, 1);
    assert.equal(stAfter.focusedCount, 1);

    // Subsequent close now hides directly without dialog
    let prevented2 = false;
    h.ctx.handleWinClose({ preventDefault: () => { prevented2 = true; } });
    assert.equal(prevented2, true);
    assert.equal(h.state().dialogCalls.length, 1);
    assert.equal(h.state().hidden, true);
    assert.equal(h.state().balloons.length, 1, 'tray balloon should show at most once per session');
  }

  // 2) Ask mode -> Quit + Remember
  {
    const h = createHarness('ask', 'win32');
    h.setDialogResult({ response: 1, checkboxChecked: true });
    h.ctx.handleWinClose({ preventDefault: () => {} });
    await new Promise(r => setImmediate(r));
    const st = h.state();
    assert.equal(h.ctx.store.settings.winCloseAction, 'quit');
    assert.equal(h.ctx.isQuitting, true);
    assert.equal(st.quitCount, 1);
  }

  // 3) Ask mode -> Cancel keeps window open & does not change preference
  {
    const h = createHarness('ask', 'win32');
    h.setDialogResult({ response: 2, checkboxChecked: true });
    h.ctx.handleWinClose({ preventDefault: () => {} });
    await new Promise(r => setImmediate(r));
    const st = h.state();
    assert.equal(h.ctx.store.settings.winCloseAction, 'ask');
    assert.equal(st.hidden, false);
    assert.equal(st.quitCount, 0);
  }

  // 4) Non-Windows (macOS) & isQuitting bypass
  {
    const mac = createHarness('ask', 'darwin');
    let prevented = false;
    assert.equal(mac.ctx.handleWinClose({ preventDefault: () => { prevented = true; } }), false);
    assert.equal(prevented, false);

    const quitting = createHarness('tray', 'win32');
    quitting.ctx.isQuitting = true;
    let preventedQ = false;
    assert.equal(quitting.ctx.handleWinClose({ preventDefault: () => { preventedQ = true; } }), false);
    assert.equal(preventedQ, false);
  }

  // 5) Tray right-click menu items & actions
  {
    const h = createHarness('tray', 'win32');
    const tray = h.ctx.ensureWinTray();
    assert.ok(tray && tray.contextMenu && Array.isArray(tray.contextMenu.template));
    const tpl = tray.contextMenu.template;
    const labels = tpl.filter(i => i.label).map(i => i.label);
    assert.ok(labels.includes('显示 Panvo 主窗口'));
    assert.ok(labels.includes('打开 Muse 助理'));
    assert.ok(labels.includes('设置…'));
    assert.ok(labels.includes('关闭主窗口时'));
    assert.ok(labels.includes('检查更新'));
    assert.ok(labels.includes('退出 Panvo'));

    const closeSub = tpl.find(i => i.label === '关闭主窗口时').submenu;
    assert.equal(closeSub.find(i => i.label === '最小化到后台托盘').checked, true);
    closeSub.find(i => i.label === '每次询问').click();
    assert.equal(h.ctx.store.settings.winCloseAction, 'ask');

    tpl.find(i => i.label === '打开 Muse 助理').click();
    assert.equal(h.state().museOpened, 1);

    tpl.find(i => i.label === '检查更新').click();
    assert.equal(h.state().updateChecked, 1);

    tpl.find(i => i.label === '退出 Panvo').click();
    assert.equal(h.ctx.isQuitting, true);
    assert.equal(h.state().quitCount, 1);
    assert.equal(tray.isDestroyed(), true);
  }
});

test('muse unread tracker: seeds cold-start history silently, debounces streaming, counts repeated replies, and notifies on minimize/task done', () => {
  const { createMuseUnreadTracker, diffMuseAppendedMessages } = require('../src/main/windows');

  // Sequence diff handles identical repeated replies and sliding windows
  assert.deepEqual(diffMuseAppendedMessages(['好的', '好的'], ['好的', '好的', '好的']), ['好的']);
  assert.deepEqual(diffMuseAppendedMessages(['m1', 'm2', 'm3'], ['m2', 'm3', 'm4']), ['m4']);
  assert.deepEqual(diffMuseAppendedMessages(['m1'], ['m1', 'm2', 'm3']), ['m2', 'm3']);

  const tracker = createMuseUnreadTracker();

  // 1. Cold-start prewarm must NOT notify on pre-existing historical messages
  tracker.beginMinimize({ prewarm: true });
  let r = tracker.observe({ messages: ['旧消息1', '旧消息2'], busy: false, now: 1000 });
  assert.equal(r.unreadCount, 0);
  assert.equal(r.notify, null);
  r = tracker.observe({ messages: ['旧消息1', '旧消息2'], busy: false, now: 1800 });
  assert.equal(r.unreadCount, 0);
  assert.equal(r.notify, null);

  // 2. While minimized, a new reply streams in: must NOT notify while busy=true
  r = tracker.observe({ messages: ['旧消息1', '旧消息2', '正在输出...'], busy: true, now: 2600 });
  assert.equal(r.unreadCount, 0);
  assert.equal(r.notify, null);
  // First idle tick -> waits 1 more tick for stability
  r = tracker.observe({ messages: ['旧消息1', '旧消息2', '已完成查询，共有 3 条结果'], busy: false, now: 3400 });
  assert.equal(r.unreadCount, 0);
  assert.equal(r.notify, null);
  // Second stable idle tick -> commits +1 unread and triggers notification
  r = tracker.observe({ messages: ['旧消息1', '旧消息2', '已完成查询，共有 3 条结果'], busy: false, now: 4200 });
  assert.equal(r.unreadCount, 1);
  assert.equal(r.delta, 1);
  assert.equal(r.notify?.reason, 'message');
  assert.equal(r.notify?.preview, '已完成查询，共有 3 条结果');

  // 3. Repeated identical reply still increments unread to 2
  tracker.observe({ messages: ['旧消息1', '旧消息2', '已完成查询，共有 3 条结果', '已完成查询，共有 3 条结果'], busy: false, now: 5000 });
  r = tracker.observe({ messages: ['旧消息1', '旧消息2', '已完成查询，共有 3 条结果', '已完成查询，共有 3 条结果'], busy: false, now: 5800 });
  assert.equal(r.unreadCount, 2);
  assert.equal(r.delta, 1);

  // 4. Expanding Muse resets unread count cleanly
  tracker.reset();
  assert.equal(tracker.getUnreadCount(), 0);

  // 5. User sends message and minimizes immediately while Muse is ALREADY streaming (busy=true)
  tracker.beginMinimize({ prewarm: false });
  r = tracker.observe({ messages: ['旧消息1', '前半段'], busy: true, now: 10000 });
  assert.equal(r.unreadCount, 0);
  r = tracker.observe({ messages: ['旧消息1', '前半段+后半段完整回复'], busy: true, now: 10800 });
  assert.equal(r.unreadCount, 0);
  tracker.observe({ messages: ['旧消息1', '前半段+后半段完整回复'], busy: false, now: 11600 });
  r = tracker.observe({ messages: ['旧消息1', '前半段+后半段完整回复'], busy: false, now: 12400 });
  assert.equal(r.unreadCount, 1);
  assert.equal(r.notify?.preview, '前半段+后半段完整回复');

  // 6. Browser task finishes without a new text bubble -> emits task_done notification
  tracker.observe({ messages: ['旧消息1', '前半段+后半段完整回复'], busy: true, activeTasks: 1, now: 20000 });
  r = tracker.observe({ messages: ['旧消息1', '前半段+后半段完整回复'], busy: false, activeTasks: 0, now: 21000 });
  assert.equal(r.notify?.reason, 'task_done');
});

test('muse avatar pill renders top-right unread badge and wires OS notification click-to-open', () => {
  const winSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'main', 'muse-orb.js'), 'utf8');
  assert.ok(winSrc.includes('class="orb-wrap"'), 'minimized Muse avatar wraps orb in positioned .orb-wrap');
  assert.ok(winSrc.includes('class="badge" id="badge"'), 'minimized Muse avatar includes top-right unread badge element');
  assert.ok(winSrc.includes('window.__setMuseUnread = count =>'), 'minimized Muse avatar exposes __setMuseUnread updater');
  assert.ok(winSrc.includes('sendMuseSystemNotification'), 'windows.js wires native OS notifications for Muse');
  assert.match(winSrc, /toggleExtDrawer\(\{[\s\S]*?forceOpen:\s*true/, 'clicking Muse OS notification expands Muse drawer');
  assert.ok(winSrc.includes('clearMuseUnread()'), 'opening or closing Muse drawer clears unread count and notifications');
  assert.ok(winSrc.includes('borderTopRightRadius') && winSrc.includes('borderBottomRightRadius'), 'grouped assistant bubbles with 4px left corners still match via max corner radius');
  assert.ok(!winSrc.includes('r.bottom > compTop + 4'), 'off-fold proactive messages appended below composer fold while hidden must not be dropped');
});

test('muse-hud: syncAiPipWheelGuard blocks both PiP and expanded watch-only AI windows, injects child frames, and splits CDP wheel bypass', async () => {
  const { syncAiPipWheelGuard, withAiCdpInputBypass } = require('../src/main/muse-hud');
  const mainScripts = [];
  const childScripts = [];
  const mainFrame = { isDestroyed: () => false };
  const childFrame = {
    isDestroyed: () => false,
    executeJavaScriptInIsolatedWorld: async (_w, [{ code }]) => { childScripts.push(code); },
  };
  mainFrame.framesInSubtree = [mainFrame, childFrame];
  const mockWc = {
    isDestroyed: () => false,
    mainFrame,
    executeJavaScriptInIsolatedWorld: async (_w, [{ code }]) => { mainScripts.push(code); },
    executeJavaScript: async (code) => { mainScripts.push(code); },
  };

  // 1) PiP AI window -> blocked in main + child iframe, IS_PIP = true
  const tab = { aiManaged: true, aiPip: true, humanTakeover: false, view: { webContents: mockWc } };
  syncAiPipWheelGuard(tab);
  assert.equal(mockWc._panvoPipGuarded, true);
  assert.ok(mainScripts.at(-1).includes('const BLOCK = true;') && mainScripts.at(-1).includes('const IS_PIP = true;'));
  assert.ok(childScripts.at(-1).includes('const BLOCK = true;'));

  // 2) Expanded watch-only AI window (aiPip: false, humanTakeover: false) -> STILL blocked (BLOCK = true, IS_PIP = false)
  mainScripts.length = 0;
  childScripts.length = 0;
  tab.aiPip = false;
  syncAiPipWheelGuard(tab);
  assert.equal(mockWc._panvoPipGuarded, true);
  assert.ok(mainScripts.at(-1).includes('const BLOCK = true;') && mainScripts.at(-1).includes('const IS_PIP = false;'));
  assert.ok(childScripts.at(-1).includes('const BLOCK = true;'));

  // 3) CDP click/type bypass (default allowWheel=false) keeps wheelActive = false and toggles closed shadow via __panvoHudStore
  mainScripts.length = 0;
  childScripts.length = 0;
  await withAiCdpInputBypass(mockWc, async () => {
    assert.ok(mainScripts.at(-1).includes('const inputActive = true;') && mainScripts.at(-1).includes('const wheelActive = false;'));
    assert.ok(mainScripts.at(-1).includes('window.__panvoHudStore'));
    assert.ok(childScripts.at(-1).includes('window.__panvoAiPipAllowCdpWheel = false;'));
  });
  await new Promise(r => setTimeout(r, 110));
  assert.ok(mainScripts.at(-1).includes('const inputActive = false;') && mainScripts.at(-1).includes('const wheelActive = false;'));

  // 4) CDP wheel bypass (allowWheel=true) temporarily enables wheelActive = true and restores false after
  mainScripts.length = 0;
  childScripts.length = 0;
  await withAiCdpInputBypass(mockWc, async () => {
    assert.ok(mainScripts.at(-1).includes('const inputActive = true;') && mainScripts.at(-1).includes('const wheelActive = true;'));
    assert.ok(childScripts.at(-1).includes('window.__panvoAiPipAllowCdpWheel = true;'));
  }, { allowWheel: true });
  await new Promise(r => setTimeout(r, 110));
  assert.ok(mainScripts.at(-1).includes('const inputActive = false;') && mainScripts.at(-1).includes('const wheelActive = false;'));

  // 5) Human takeover unblocks main + child frames
  mainScripts.length = 0;
  childScripts.length = 0;
  tab.humanTakeover = true;
  syncAiPipWheelGuard(tab);
  assert.equal(mockWc._panvoPipGuarded, false);
  assert.ok(mainScripts.at(-1).includes('const BLOCK = false;'));
  assert.ok(childScripts.at(-1).includes('const BLOCK = false;'));

  // 6) Verify windows.js and ext-mcp-bridge.js wiring
  const winSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'main', 'windows.js'), 'utf8');
  assert.ok(winSrc.includes("wc.on('did-frame-finish-load'"), 'windows.js must re-sync wheel guard on did-frame-finish-load');
  const bridgeSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'main', 'ext-mcp-bridge.js'), 'utf8');
  assert.ok(bridgeSrc.includes("allowWheel: mStr === 'Input.dispatchMouseEvent' && commandParams?.type === 'mouseWheel'"), 'ext-mcp-bridge must only allowWheel for mouseWheel CDP events');
});

test('ai-window: isolates sitePrefs from user per-site mobile/reader/muted/extension settings', () => {
  const Module = require('node:module');
  const origLoad = Module._load;
  Module._load = function (request, parent, isMain) {
    if (request === 'electron') {
      return { app: { getPath: () => '/tmp' }, safeStorage: { isEncryptionAvailable: () => false } };
    }
    return origLoad.apply(this, arguments);
  };
  let initStore;
  try {
    delete require.cache[require.resolve('../src/main/store')];
    ({ initStore } = require('../src/main/store'));
  } finally {
    Module._load = origLoad;
  }
  const ctx = {
    VIDEO_SITES: new Set(['bilibili.com']),
    store: {
      settings: { defaultBrowseMode: 'mobile', globalExtDefaults: { darkAdapt: true, pageTranslate: true } },
      sitePrefs: {
        'bilibili.com': {
          browseMode: 'mobile',
          width: 420,
          muted: true,
          incognito: true,
          rememberLastUrl: true,
          extensions: { adBlock: false, darkAdapt: true, pageTranslate: true },
        },
      },
    },
  };
  initStore(ctx);

  // Normal user tab inherits user sitePrefs
  const userPref = ctx.getWinSitePref({ aiManaged: false, siteKey: 'bilibili.com' });
  assert.equal(userPref.browseMode, 'mobile');
  assert.equal(userPref.muted, true);
  assert.equal(userPref.extensions.darkAdapt, true);

  // AI-managed window ignores user sitePrefs and global defaultBrowseMode/globalExtDefaults
  const aiTab = { aiManaged: true, siteKey: 'bilibili.com', muted: false, aiNormalZoom: 1, aiAutoFit: true };
  const aiPref = ctx.getWinSitePref(aiTab);
  assert.equal(aiPref.browseMode, 'desktop');
  assert.equal(aiPref.muted, false);
  assert.equal(aiPref.incognito, false);
  assert.equal(aiPref.rememberLastUrl, false);
  assert.equal(aiPref.extensions.adBlock, true);
  assert.equal(aiPref.extensions.darkAdapt, false);
  assert.equal(aiPref.extensions.pageTranslate, false);

  // Per-AI-window override applies only to that AI window and never mutates user sitePrefs
  aiTab.aiSitePref = { browseMode: 'mobile', extensions: { darkAdapt: true } };
  const aiOverridden = ctx.getWinSitePref(aiTab);
  assert.equal(aiOverridden.browseMode, 'mobile');
  assert.equal(aiOverridden.extensions.darkAdapt, true);
  assert.equal(aiOverridden.incognito, false);

  // Wiring checks across main.js / windows.js / ipc-windows.js / renderer/windows.js
  const mainSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'main.js'), 'utf8');
  assert.ok(mainSrc.includes('pref: { ...ctx.getWinSitePref(t), incognito: !!t.incognito }'), 'sendState must send getWinSitePref(t) for AI windows');
  const winSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'main', 'windows.js'), 'utf8');
  assert.ok(winSrc.includes('const pref = isAi ? ctx.getAiDefaultSitePref() : ctx.getSitePref(initialKey);'), 'createWin must isolate AI window initial pref');
  assert.ok(winSrc.includes("if (!isAi && (pref.browseMode === 'mobile'"), 'createWin must not apply MOBILE_UA to AI windows from user sitePref');
  assert.ok(winSrc.includes("if (ctx.getWinSitePref(t).browseMode === 'reader') applyReaderMode(t, true);"), 'did-finish-load must check getWinSitePref for reader mode');
  const rendererPopSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'renderer', 'window-pop.js'), 'utf8');
  assert.ok(rendererPopSrc.includes('else if(!W.aiManaged&&W.siteKey){store.sitePrefs='), 'renderer must not leak AI window prefs into store.sitePrefs');
});

test('muse unread tracker: persistent activeTasks=1 and stuck busy=true do not deadlock unread badge or notifications', () => {
  const { createMuseUnreadTracker } = require('../src/main/muse-drawer');
  const tracker = createMuseUnreadTracker();

  // 1. Prewarm baseline still seeds even when Gateway keeps activeTasks=1 while busy=false
  tracker.beginMinimize({ prewarm: true });
  let r = tracker.observe({ messages: ['历史1', '历史2'], busy: false, activeTasks: 1, now: 1000 });
  assert.equal(r.unreadCount, 0);
  assert.equal(r.notify, null);
  r = tracker.observe({ messages: ['历史1', '历史2'], busy: false, activeTasks: 1, now: 1800 });
  assert.equal(r.unreadCount, 0);
  assert.equal(r.notify, null);

  // 2. Real-device regression: new reply arrives while activeTasks=1 stays stuck and busy=false -> commits +1
  r = tracker.observe({ messages: ['历史1', '历史2', '新回复1'], busy: false, activeTasks: 1, now: 2600 });
  assert.equal(r.unreadCount, 0);
  r = tracker.observe({ messages: ['历史1', '历史2', '新回复1'], busy: false, activeTasks: 1, now: 3400 });
  assert.equal(r.unreadCount, 1);
  assert.equal(r.delta, 1);
  assert.equal(r.notify?.reason, 'message');

  // 3. Batch of multiple replies while activeTasks=1 -> accumulates unread count
  tracker.observe({ messages: ['历史1', '历史2', '新回复1', '新回复2', '新回复3'], busy: false, activeTasks: 1, now: 4200 });
  r = tracker.observe({ messages: ['历史1', '历史2', '新回复1', '新回复2', '新回复3'], busy: false, activeTasks: 1, now: 5000 });
  assert.equal(r.unreadCount, 3);
  assert.equal(r.delta, 2);

  // 4. Streaming text changing every tick with busy=true still debounces cleanly
  r = tracker.observe({ messages: ['历史1', '历史2', '新回复1', '新回复2', '新回复3', '流式A'], busy: true, activeTasks: 1, now: 5800 });
  assert.equal(r.unreadCount, 3);
  r = tracker.observe({ messages: ['历史1', '历史2', '新回复1', '新回复2', '新回复3', '流式AB'], busy: true, activeTasks: 1, now: 6600 });
  assert.equal(r.unreadCount, 3);

  // 5. Stuck busy=true with byte-identical text commits after 4 identical ticks instead of hanging forever
  const stuckSeq = ['历史1', '历史2', '新回复1', '新回复2', '新回复3', '流式ABC完整回复'];
  for (let i = 0; i < 3; i++) {
    r = tracker.observe({ messages: stuckSeq, busy: true, activeTasks: 1, now: 7400 + i * 800 });
    assert.equal(r.unreadCount, 3);
    assert.equal(r.notify, null);
  }
  r = tracker.observe({ messages: stuckSeq, busy: true, activeTasks: 1, now: 9800 });
  assert.equal(r.unreadCount, 4);
  assert.equal(r.delta, 1);
  assert.equal(r.notify?.reason, 'message');
});

test('muse-drawer: in-app unread alert fallback works without OS Notification support, clears on expand, rescans cache periodically, and redacts chat text in logs', async () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'src', 'main', 'muse-orb.js'), 'utf8');
  assert.ok(src.includes('obsState.lastMessages.length > 0'), 'obsState cache must not freeze on empty message list');
  assert.ok(src.includes('(nowMs - (obsState.lastScanAt || 0)) < 2400'), 'obsState cache must rescan periodically');
  assert.ok(src.includes('lastLen: lastMsg.length, lastHash'), 'muse-unread poll-sample log must record redacted length/hash');
  assert.ok(!src.includes('last: (assistantMessages[assistantMessages.length - 1]'), 'muse-unread log must never emit raw chat plaintext');
  assert.ok(src.includes("ctx.sendMain('muse-setup-event', {"), 'sendMuseSystemNotification must emit in-app alert event');
  assert.ok(src.includes("type: 'muse-unread-alert'"), 'in-app alert event type must be muse-unread-alert');
  assert.ok(src.includes("type: 'muse-unread-clear'"), 'clearMuseUnread must emit muse-unread-clear');

  // Runtime test: when OS Notification.isSupported() is false, in-app muse-unread-alert still fires and clearMuseUnread emits muse-unread-clear
  const Module = require('node:module');
  const { EventEmitter } = require('node:events');
  const origLoad = Module._load;
  const sentMain = [];
  let pollStep = 0;
  const pollPayloads = [
    { name: 'Muse', activity: '', busy: false, messages: ['历史消息1'] },
    { name: 'Muse', activity: '', busy: false, messages: ['历史消息1', '全新未读回复'] },
    { name: 'Muse', activity: '', busy: false, messages: ['历史消息1', '全新未读回复'] },
  ];
  const createdViews = [];
  const museFrameUrl = HTTPS + ['muse', 'ai'].join('.') + '/chat';
  const extId = 'jnakhhjmpmoohbjgfccbccfoifnmbdjd';
  const extScheme = ['chrome-extension', '//'].join(':');

  class MockWc extends EventEmitter {
    constructor() {
      super();
      this.id = 900 + createdViews.length;
      this._destroyed = false;
      this._url = '';
      this.session = {};
      this.debugger = { isAttached: () => false, detach: () => {} };
      this.mainFrame = { framesInSubtree: [], frames: [] };
    }
    isDestroyed() { return this._destroyed; }
    isLoading() { return false; }
    getURL() { return this._url; }
    getTitle() { return 'Muse'; }
    setBackgroundThrottling() {}
    setWindowOpenHandler() {}
    setZoomFactor() {}
    getZoomFactor() { return 1; }
    focus() {}
    insertCSS() { return Promise.resolve('css'); }
    close() { this.destroy(); }
    destroy() { if (!this._destroyed) { this._destroyed = true; this.emit('destroyed'); } }
    loadURL(u) {
      this._url = String(u || '');
      if (this._url.startsWith(extScheme)) {
        const subFrame = {
          url: museFrameUrl,
          isDestroyed: () => this._destroyed,
          executeJavaScript: async (code) => {
            if (String(code).includes('collectAssistantMessages')) {
              const idx = Math.min(pollStep, pollPayloads.length - 1);
              pollStep++;
              return pollPayloads[idx];
            }
            return null;
          },
        };
        this.mainFrame.framesInSubtree = [subFrame];
        this.mainFrame.frames = [subFrame];
      }
      return Promise.resolve();
    }
    async executeJavaScript(code) {
      if (String(code).includes('muse.status')) return 1; // persistent activeTasks=1
      return null;
    }
  }
  class MockView {
    constructor() {
      this.webContents = new MockWc();
      this._bounds = { x: 0, y: 0, width: 328, height: 480 };
      createdViews.push(this);
    }
    setVisible() {}
    setBounds(b) { this._bounds = b; }
    getBounds() { return this._bounds; }
    setBorderRadius() {}
    setBackgroundColor() {}
  }

  class MockBrowserWindow {
    constructor(opts = {}) {
      this.webContents = new MockWc();
      this._visible = false;
      this._bounds = { x: 0, y: 0, width: 800, height: 600 };
      createdViews.push(this);
    }
    isDestroyed() { return this.webContents.isDestroyed(); }
    destroy() { this.webContents.destroy(); }
    setVisible(v) { this._visible = !!v; }
    setBounds(b) { this._bounds = b; }
    getBounds() { return this._bounds; }
  }

  const customElectron = {
    BrowserWindow: MockBrowserWindow,
    app: { getVersion: () => '1.0.0', getPath: () => '/tmp' },
    WebContentsView: MockView,
    webFrameMain: { fromId: () => null },
    session: {
      fromPartition: () => ({
        extensions: {
          getAllExtensions: () => [{
            id: extId,
            name: 'Muse',
            manifest: { name: 'Muse', side_panel: { default_path: 'panel/index.html' } },
          }],
        },
      }),
    },
    Menu: {},
    MenuItem: class {},
    shell: {},
    clipboard: { writeText: () => {} },
    screen: { getCursorScreenPoint: () => ({ x: 0, y: 0 }) },
    nativeImage: { createFromDataURL: () => ({ isEmpty: () => true }) },
    nativeTheme: { shouldUseDarkColors: false },
    Notification: { isSupported: () => false },
  };
  Module._load = function (req, parent, isMain) {
    if (req === 'electron') return customElectron;
    return origLoad.apply(this, arguments);
  };

  let ctx = null;
  try {
    const drawerPath = require.resolve('../src/main/muse-drawer');
    delete require.cache[drawerPath];
    const { initMuseDrawer } = require('../src/main/muse-drawer');
    ctx = {
      PARTITION: 'persist:main',
      win: {
        id: 1,
        isDestroyed: () => false,
        isFocused: () => true,
        getContentBounds: () => ({ x: 0, y: 0, width: 1280, height: 800 }),
        contentView: { addChildView: () => {}, removeChildView: () => {} },
        webContents: { isDestroyed: () => false, send: () => {}, focus: () => {} },
      },
      wins: new Map(),
      store: { settings: { language: 'zh-CN', notifications: { enabled: true, dnd: false, cooldownSec: 3 }, museAssistant: { enabled: true, configured: true } } },
      getMuseConfig: () => ctx.store.settings.museAssistant,
      installSessionHandlers: () => {},
      installLanCertTrust: () => {},
      installNetAdBlock: () => {},
      sendMain: (ch, payload) => sentMain.push([ch, payload]),
    };
    initMuseDrawer(ctx);
    ctx.openExtPopupView({ winId: null, extId, url: extScheme + extId + '/panel/index.html', pinned: true, useCmdChannel: false });
    ctx.toggleExtDrawer(); // minimizes Muse and starts 800ms orb polling

    const deadline = Date.now() + 3000;
    while (!sentMain.some(([ch, p]) => ch === 'muse-setup-event' && p?.type === 'muse-unread-alert') && Date.now() < deadline) {
      await new Promise(r => setTimeout(r, 60));
    }
    const alertEvt = sentMain.find(([ch, p]) => ch === 'muse-setup-event' && p?.type === 'muse-unread-alert');
    assert.ok(alertEvt, 'must emit in-app muse-unread-alert even when OS Notification.isSupported() is false and activeTasks=1');
    assert.equal(alertEvt[1].unreadCount, 1);
    assert.equal(alertEvt[1].body, '全新未读回复');

    // Expanding Muse must emit muse-unread-clear
    ctx.toggleExtDrawer({ forceOpen: true });
    assert.ok(sentMain.some(([ch, p]) => ch === 'muse-setup-event' && p?.type === 'muse-unread-clear'), 'expanding Muse must emit muse-unread-clear');
  } finally {
    try { ctx?.closeExtPopupView?.(); } catch {}
    for (const v of createdViews) {
      try { v.webContents.destroy(); } catch {}
    }
    Module._load = origLoad;
  }
});

test('store: globalExtDefaults.darkAdapt defaults to true, migrates legacy unset configs, and respects user/site opt-outs', () => {
  const Module = require('node:module');
  const origLoad = Module._load;
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'panvo-darkadapt-'));
  Module._load = function (request, parent, isMain) {
    if (request === 'electron') {
      return { app: { getPath: () => tmpDir }, safeStorage: { isEncryptionAvailable: () => false } };
    }
    return origLoad.apply(this, arguments);
  };
  try {
    delete require.cache[require.resolve('../src/main/store')];
    const { initStore } = require('../src/main/store');
    const makeCtx = () => ({ VIDEO_SITES: new Set(['bilibili.com']), DEFAULT_BOOKMARKS: [], store: null, dataFile: () => path.join(tmpDir, 'store.json') });

    // 1. Fresh store defaults globalExtDefaults.darkAdapt to true
    const c1 = makeCtx();
    initStore(c1);
    c1.loadStore();
    assert.equal(c1.store.settings.globalExtDefaults.darkAdapt, true);
    assert.equal(c1.getSitePref('google.com').extensions.darkAdapt, true);
    assert.equal(c1.getWinSitePref({ aiManaged: true, siteKey: 'google.com' }).extensions.darkAdapt, false);

    // 2. Legacy store with darkAdapt: false and no darkAdaptUserSet migrates to true once
    const storeFile = path.join(tmpDir, 'store.json');
    fs.writeFileSync(storeFile, JSON.stringify({
      settings: { globalExtDefaults: { adBlock: true, darkAdapt: false, pageTranslate: false } },
      sitePrefs: { 'optout.example.com': { extensions: { darkAdapt: false } } },
    }));
    const c2 = makeCtx();
    initStore(c2);
    c2.loadStore();
    assert.equal(c2.store.settings.globalExtDefaults.darkAdapt, true, 'legacy unset darkAdapt:false migrates to true');
    assert.equal(c2.store._migDarkAdaptDefaultOn, true);
    assert.equal(c2.getSitePref('google.com').extensions.darkAdapt, true);
    assert.equal(c2.getSitePref('optout.example.com').extensions.darkAdapt, false, 'per-site opt-out stays false');

    // 3. Explicit user opt-out (darkAdaptUserSet: true) is respected and never overridden by migration
    fs.writeFileSync(storeFile, JSON.stringify({
      settings: { darkAdaptUserSet: true, globalExtDefaults: { adBlock: true, darkAdapt: false, pageTranslate: false } },
      sitePrefs: {},
    }));
    const c3 = makeCtx();
    initStore(c3);
    c3.loadStore();
    assert.equal(c3.store.settings.globalExtDefaults.darkAdapt, false, 'explicit user opt-out stays false');
    assert.equal(c3.getSitePref('google.com').extensions.darkAdapt, false);
  } finally {
    Module._load = origLoad;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('win-fit: applySiteExtensions skips retired built-ins, cleans stale dark-adapt attr, and keeps scrollbar & typography', async () => {
  const Module = require('node:module');
  const origLoad = Module._load;
  const mockTheme = { shouldUseDarkColors: true };
  Module._load = function (req, parent, isMain) {
    if (req === 'electron') return { nativeTheme: mockTheme };
    return origLoad.apply(this, arguments);
  };
  let initWinFit;
  try {
    delete require.cache[require.resolve('../src/main/win-fit')];
    ({ initWinFit } = require('../src/main/win-fit'));
  } finally {
    Module._load = origLoad;
  }
  const scripts = [];
  const insertedCss = [];
  let typographyCalls = 0;
  const ctx = {
    VIDEO_SITES: new Set(['bilibili.com']),
    store: { settings: { theme: 'dark', globalExtDefaults: { darkAdapt: true, adBlock: true, allowCopy: true, videoBoost: true, pageTranslate: true } }, sitePrefs: {} },
    getWinSitePref: () => ({ extensions: { darkAdapt: true, adBlock: true, allowCopy: true, videoBoost: true, pageTranslate: true } }),
    applyWebTypographyToWC: async () => { typographyCalls++; },
    publicPwdList: () => [],
  };
  initWinFit(ctx);
  const tab = {
    siteKey: 'google.com',
    cssKeys: [],
    view: {
      webContents: {
        isDestroyed: () => false,
        insertCSS: (css) => { const k = 'css_' + insertedCss.length; insertedCss.push(css); return Promise.resolve(k); },
        removeInsertedCSS: () => Promise.resolve(),
        executeJavaScript: (code) => { scripts.push(code); return Promise.resolve(); },
      },
    },
  };

  await ctx.applySiteExtensions(tab);
  assert.ok(!insertedCss.some(c => c.includes('data-panvo-dark-adapt="1"')), 'retired built-in dark-adapt CSS must not be injected');
  assert.ok(insertedCss.some(c => c.includes('::-webkit-scrollbar')), 'scrollbar CSS remains active');
  assert.ok(scripts.some(s => s.includes("removeAttribute('data-panvo-dark-adapt')")), 'stale dark-adapt attribute is cleaned up');
  assert.equal(typographyCalls, 1, 'web typography remains active');
});

test('windows: themeSweepView sits topmost in raiseSystemOverlays, plays when ready, and hides cleanly on stopThemeSweep', async () => {
  const winSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'main', 'windows.js'), 'utf8');
  const raiseIdx = winSrc.indexOf('function raiseSystemOverlays()');
  const raiseEnd = winSrc.indexOf('\n  }', raiseIdx);
  assert.ok(raiseIdx > 0 && raiseEnd > raiseIdx);
  const raiseBody = winSrc.slice(raiseIdx, raiseEnd);
  assert.ok(raiseBody.includes('ctx.themeSweepView'), 'raiseSystemOverlays must include ctx.themeSweepView');
  assert.ok(
    raiseBody.lastIndexOf('ctx.themeSweepView') > raiseBody.lastIndexOf('ctx.hudView'),
    'themeSweepView must be raised above hudView and all other views'
  );

  const Module = require('node:module');
  const { EventEmitter } = require('node:events');
  const origLoad = Module._load;
  const createdViews = [];
  class MockWc extends EventEmitter {
    constructor() {
      super();
      this._destroyed = false;
      this.executed = [];
    }
    isDestroyed() { return this._destroyed; }
    setBackgroundThrottling() {}
    loadURL() { return Promise.resolve(); }
    executeJavaScript(code) { this.executed.push(code); return Promise.resolve(true); }
    close() { this._destroyed = true; }
  }
  class MockView {
    constructor() {
      this.webContents = new MockWc();
      this._visible = false;
      this._bounds = { x: 0, y: 0, width: 0, height: 0 };
      createdViews.push(this);
    }
    setVisible(v) { this._visible = !!v; }
    setBounds(b) { this._bounds = b; }
    setBackgroundColor() {}
  }
  const customElectron = {
    app: { getVersion: () => '1.0.0', getPath: () => '/tmp' },
    BrowserWindow: class {},
    WebContentsView: MockView,
    webFrameMain: { fromId: () => null },
    session: { fromPartition: () => ({ extensions: { getAllExtensions: () => [] } }) },
    Menu: { buildFromTemplate: () => ({}), setApplicationMenu: () => {} },
    MenuItem: class {},
    shell: {},
    clipboard: { writeText: () => {} },
    screen: { getCursorScreenPoint: () => ({ x: 0, y: 0 }), getDisplayNearestPoint: () => ({ workArea: { x: 0, y: 0, width: 1440, height: 900 } }) },
    nativeImage: { createFromBuffer: () => ({ isEmpty: () => true, getSize: () => ({ width: 0, height: 0 }) }) },
    nativeTheme: { shouldUseDarkColors: false },
    ShareMenu: class {},
  };
  Module._load = function (req, parent, isMain) {
    if (req === 'electron') return customElectron;
    return origLoad.apply(this, arguments);
  };
  try {
    delete require.cache[require.resolve('../src/main/windows')];
    const { initWindows } = require('../src/main/windows');
    const children = [];
    const ctx = {
      PARTITION: 'persist:main',
      win: {
        id: 1,
        isDestroyed: () => false,
        getContentBounds: () => ({ x: 0, y: 0, width: 1280, height: 800 }),
        contentView: {
          addChildView(v) {
            const i = children.indexOf(v);
            if (i >= 0) children.splice(i, 1);
            children.push(v);
          },
          removeChildView(v) {
            const i = children.indexOf(v);
            if (i >= 0) children.splice(i, 1);
          },
        },
        webContents: { isDestroyed: () => false, send: () => {}, focus: () => {} },
      },
      wins: new Map(),
      store: { settings: {} },
      sendMain: () => {},
      sendState: () => {},
    };
    initWindows(ctx);

    // 1. Before did-finish-load, playThemeSweep gracefully returns { ok: false }
    const rUnready = await ctx.playThemeSweep({ dark: true, turn: { gather: 220, run: 950 } });
    assert.equal(rUnready.ok, false);

    // 2. After did-finish-load, playThemeSweep shows overlay at full bounds and raises topmost
    ctx.themeSweepView.webContents.emit('did-finish-load');
    const rOk = await ctx.playThemeSweep({ dark: true, ox: 1200, oy: 20, turn: { gather: 220, run: 950 } });
    assert.equal(rOk.ok, true);
    assert.equal(ctx.themeSweepVisible, true);
    assert.equal(ctx.themeSweepView._visible, true);
    assert.deepEqual(ctx.themeSweepView._bounds, { x: 0, y: 0, width: 1280, height: 800 });
    assert.equal(children.at(-1), ctx.themeSweepView, 'themeSweepView must be the topmost child view');

    // 3. stopThemeSweep hides and collapses bounds to 0x0 immediately
    ctx.stopThemeSweep();
    assert.equal(ctx.themeSweepVisible, false);
    assert.equal(ctx.themeSweepView._visible, false);
    assert.deepEqual(ctx.themeSweepView._bounds, { x: 0, y: 0, width: 0, height: 0 });
  } finally {
    Module._load = origLoad;
  }
});








test('focus-guard: windowSurface.applySleep skips main-window focus when Muse popup is focused', () => {
  const { createWindowSurface } = require('../src/main/window-surface');
  let mainFocused = 0;
  let popupFocused = true;
  const mockMw = {
    isDestroyed: () => false,
    getContentBounds: () => ({ width: 1280, height: 800 }),
    webContents: { isDestroyed: () => false, focus: () => { mainFocused += 1; } },
  };
  const win = {
    _closed: false,
    aiManaged: true,
    aiLogicalBounds: { x: 0, y: 0, width: 800, height: 600 },
    view: {
      setBounds: () => {},
      setVisible: () => {},
      webContents: {
        isDestroyed: () => false,
        isFocused: () => true,
        setBackgroundThrottling: () => {},
      },
    },
  };
  const surface = createWindowSurface({
    wins: new Map([[1, win]]),
    getMainWin: () => mockMw,
    getConfig: () => ({}),
    saveStore: () => {},
    emitToRenderer: () => {},
    raiseSystemOverlays: () => {},
    hasFocusedExtPopup: () => popupFocused,
    sendState: () => {},
    hasPendingTakeover: () => false,
    logger: null,
  });

  surface.applySleep(win);
  assert.equal(mainFocused, 0, 'must not steal focus from focused Muse mini-window');

  popupFocused = false;
  surface.applySleep(win);
  assert.equal(mainFocused, 1, 'should restore focus to main window when Muse mini-window is not focused');
});

test('focus-guard: raiseSystemOverlays leaves focused Muse popup untouched when above non-overlays', () => {
  const Module = require('module');
  const EventEmitter = require('events');
  const origLoad = Module._load;
  const makeView = (name) => {
    const wc = new EventEmitter();
    wc.isDestroyed = () => false;
    wc.isFocused = () => false;
    wc.loadURL = () => Promise.resolve();
    wc.setBackgroundThrottling = () => {};
    return { name, webContents: wc, setBounds: () => {}, setVisible: () => {}, setBackgroundColor: () => {}, setBorderRadius: () => {} };
  };
  Module._load = function patched(request, parent, isMain) {
    if (request === 'electron') {
      return {
        app: { getPath: () => '/tmp', isPackaged: false, on: () => {} },
        BrowserWindow: class {},
        WebContentsView: class { constructor() { return makeView('wcv'); } },
        session: { fromPartition: () => ({}) },
        nativeTheme: { shouldUseDarkColors: false, on: () => {} },
        Menu: { buildFromTemplate: () => ({ popup: () => {} }) },
        dialog: {},
        shell: { openExternal: () => {} },
        clipboard: { writeText: () => {} },
        ipcMain: { handle: () => {}, on: () => {} },
        webContents: { fromId: () => null },
        screen: { getCursorScreenPoint: () => ({ x: 0, y: 0 }), getDisplayNearestPoint: () => ({ workArea: { x: 0, y: 0, width: 1280, height: 800 } }) },
      };
    }
    return origLoad.apply(this, arguments);
  };
  try {
    delete require.cache[require.resolve('../src/main/windows')];
    const { initWindows } = require('../src/main/windows');
    const webView = makeView('web');
    const edgeView = makeView('edge');
    const extPopupView = makeView('extPopup');
    const hudView = makeView('hud');
    const children = [edgeView, webView, extPopupView, hudView];
    const addedViews = [];
    let extRefocusCalls = 0;
    const ctx = {
      win: {
        isDestroyed: () => false,
        contentView: {
          children,
          addChildView(v, idx) {
            addedViews.push({ v, idx });
            const cur = children.indexOf(v);
            if (cur >= 0) children.splice(cur, 1);
            if (typeof idx === 'number') children.splice(idx, 0, v);
            else children.push(v);
          },
        },
      },
      edgeView,
      hudView,
      getMuseOverlayViews: () => [extPopupView],
      hasFocusedExtPopup: () => true,
      focusExtPopupIfAlive: () => { extRefocusCalls += 1; },
      store: { settings: {} },
      sendMain: () => {},
      sendState: () => {},
    };
    initWindows(ctx);
    ctx.getMuseOverlayViews = () => [extPopupView];
    ctx.hasFocusedExtPopup = () => true;
    ctx.focusExtPopupIfAlive = () => { extRefocusCalls += 1; };
    ctx.raiseSystemOverlays();

    assert.equal(addedViews.some(entry => entry.v === extPopupView), false, 'focused extPopupView must not be re-added');
    assert.equal(extRefocusCalls, 0, 'must not call focusExtPopupIfAlive when extPopupView was left untouched');
    assert.ok(children.indexOf(edgeView) > children.indexOf(webView), 'misordered non-Muse overlay should still move above webView');
    assert.ok(children.indexOf(extPopupView) > children.indexOf(edgeView), 'extPopupView must remain above edgeView');
    assert.ok(children.indexOf(hudView) > children.indexOf(extPopupView), 'hudView must remain above extPopupView');
  } finally {
    Module._load = origLoad;
  }
});

test('focus-guard: main.js wires hasFocusedExtPopup and mcp.js guards releaseAiViewFocus', () => {
  const mainSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'main.js'), 'utf8');
  const mcpSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'main', 'mcp.js'), 'utf8');
  const mcpLifecycleSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'main', 'mcp-window-lifecycle.js'), 'utf8');
  const windowsSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'main', 'windows.js'), 'utf8');
  const drawerSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'main', 'ext-cmd-channel.js'), 'utf8');

  assert.match(mainSrc, /createMcpManager\(\{[\s\S]*?hasFocusedExtPopup:\s*\(\)\s*=>\s*!!ctx\.hasFocusedExtPopup\?\.\(\)/);
  assert.match(mcpLifecycleSrc, /function releaseAiViewFocus\(wc,\s*force = false\)\s*\{\s*try\s*\{\s*if \(hasFocusedExtPopup\?\.\(\)\) return;/);
  assert.match(mcpSrc, /createWindowSurface\(\{[\s\S]*?hasFocusedExtPopup,/);
  assert.match(windowsSrc, /addChildView\(view,\s*0\)/);
  assert.match(drawerSrc, /new BrowserWindow\(\{/);
  assert.match(drawerSrc, /show:\s*false/);
  assert.match(drawerSrc, /focusable:\s*false/);
});

test('muse-alert-overlay: top-most native WebContentsView pins top-right without blurring or shifting windows', async () => {
  const Module = require('module');
  const EventEmitter = require('events');
  const origLoad = Module._load;
  const makeView = (name) => {
    const wc = new EventEmitter();
    wc.isDestroyed = () => false;
    wc.isFocused = () => false;
    wc.loadURL = () => Promise.resolve();
    wc.setBackgroundThrottling = () => {};
    wc.executeJavaScript = () => Promise.resolve();
    const v = {
      name,
      webContents: wc,
      _visible: false,
      _bounds: null,
      setBounds: (b) => { v._bounds = b; },
      setVisible: (vis) => { v._visible = vis; },
      setBackgroundColor: () => {},
      setBorderRadius: () => {},
    };
    return v;
  };
  Module._load = function patched(request, parent, isMain) {
    if (request === 'electron') {
      return {
        app: { getPath: () => '/tmp', isPackaged: false, on: () => {} },
        BrowserWindow: class {},
        WebContentsView: class { constructor() { return makeView('wcv'); } },
        session: { fromPartition: () => ({}) },
        nativeTheme: { shouldUseDarkColors: false, on: () => {} },
        Menu: { buildFromTemplate: () => ({ popup: () => {} }) },
        dialog: {}, shell: { openExternal: () => {} }, clipboard: { writeText: () => {} },
        ipcMain: { handle: () => {}, on: () => {} }, webContents: { fromId: () => null },
        screen: { getCursorScreenPoint: () => ({ x: 0, y: 0 }), getDisplayNearestPoint: () => ({ workArea: { x: 0, y: 0, width: 1280, height: 800 } }) },
      };
    }
    return origLoad.apply(this, arguments);
  };
  try {
    delete require.cache[require.resolve('../src/main/windows')];
    const { initWindows } = require('../src/main/windows');
    const webView = makeView('web');
    const hudView = makeView('hud');
    const themeSweepView = makeView('themeSweep');
    const children = [webView, hudView, themeSweepView];
    let drawerOpened = 0;
    const ctx = {
      win: {
        isDestroyed: () => false,
        getContentSize: () => [1280, 800],
        contentView: {
          children,
          addChildView(v, idx) {
            const cur = children.indexOf(v);
            if (cur >= 0) children.splice(cur, 1);
            if (typeof idx === 'number') children.splice(idx, 0, v);
            else children.push(v);
          },
        },
      },
      hudView,
      themeSweepView,
      store: { settings: {} },
      sendMain: () => {},
      sendState: () => {},
    };
    initWindows(ctx);
    ctx.toggleExtDrawer = (opts) => { if (opts?.forceOpen) drawerOpened += 1; };

    const res = ctx.showMuseAlertOverlay({ title: 'Muse', body: '报告好了', unreadCount: 2 });
    assert.equal(res.ok, true);
    assert.equal(ctx.museAlertVisible, true);
    assert.equal(ctx.museAlertView._visible, true);
    assert.deepEqual(ctx.museAlertView._bounds, { x: 1280 - 376 + 8, y: 26, width: 376, height: 116 });
    assert.ok(children.indexOf(ctx.museAlertView) > children.indexOf(hudView), 'museAlertView must sit above hudView');
    assert.ok(children.indexOf(themeSweepView) > children.indexOf(ctx.museAlertView), 'themeSweepView remains topmost');

    // Open action hides overlay and opens Muse drawer
    ctx.museAlertView.webContents.emit('will-navigate', { preventDefault: () => {} }, 'panvo-muse-alert://open');
    assert.equal(ctx.museAlertVisible, false);
    assert.equal(ctx.museAlertView._visible, false);
    assert.equal(drawerOpened, 1);

    // Consecutive bursts enqueue cleanly instead of dropping subsequent messages
    const r1 = ctx.showMuseAlertOverlay({ title: 'Muse', body: '第 1 条', unreadCount: 1 });
    const r2 = ctx.showMuseAlertOverlay({ title: 'Muse', body: '第 2 条', unreadCount: 2 });
    assert.equal(r1.ok, true);
    assert.equal(r2.ok, true);
    assert.equal(r2.queued, true);
    assert.equal(ctx.museAlertQueue.length, 1);
    assert.equal(ctx.museAlertQueue[0].body, '第 2 条');

    // Close action initiates smooth fade-out and clears queue
    ctx.museAlertView.webContents.emit('will-navigate', { preventDefault: () => {} }, 'panvo-muse-alert://close');
    assert.equal(ctx.museAlertVisible, false);
    assert.equal(ctx.museAlertQueue.length, 0);
    ctx.hideMuseAlertOverlay({ immediate: true });
    assert.equal(ctx.museAlertView._visible, false);

    // Consecutive tracker messages commit earlier finished replies immediately without swallowing them
    const { createMuseUnreadTracker } = require('../src/main/muse-drawer');
    const tr = createMuseUnreadTracker();
    tr.beginMinimize({ prewarm: false });
    tr.observe({ messages: ['旧消息'], busy: false, now: 1000 });
    let o = tr.observe({ messages: ['旧消息', '第一条'], busy: false, now: 1800 });
    assert.equal(o.notify, null);
    o = tr.observe({ messages: ['旧消息', '第一条', '第二条'], busy: false, now: 2400 });
    assert.ok(o.notify, 'earlier finished message must commit immediately when a newer message arrives');
    assert.deepEqual(o.notify.messages, ['第一条']);
    o = tr.observe({ messages: ['旧消息', '第一条', '第二条'], busy: false, now: 3200 });
    assert.ok(o.notify, 'latest message commits after stabilizing');
    assert.deepEqual(o.notify.messages, ['第二条']);
  } finally {
    Module._load = origLoad;
  }

  const drawerSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'main', 'muse-drawer.js'), 'utf8');
  const orbSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'main', 'muse-orb.js'), 'utf8');
  const aiDrawerSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'renderer', 'ai-drawer.js'), 'utf8');
  assert.ok(drawerSrc.includes('ctx.showMuseAlertOverlay'), 'muse-drawer.js must trigger native overlay');
  assert.ok(drawerSrc.includes('ctx.hideMuseAlertOverlay'), 'muse-drawer.js must hide native overlay on clear');
  assert.ok(orbSrc.includes('state.hooks.showMuseAlertOverlay'), 'muse-orb.js must trigger native overlay via hooks');
  assert.ok(orbSrc.includes('state.hooks.hideMuseAlertOverlay'), 'muse-orb.js must hide native overlay via hooks');
  assert.ok(aiDrawerSrc.includes('if(ev.nativeOverlay)'), 'renderer ai-drawer.js must skip duplicate DOM alert');
});

test('muse-hud: takeover button uses console-message channel (bypasses beforeunload/CSP), filters MCP logs, and syncs wheel guard', () => {
  const hudSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'main', 'muse-hud.js'), 'utf8');
  const winSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'main', 'windows.js'), 'utf8');
  const mcpLifecycleSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'main', 'mcp-window-lifecycle.js'), 'utf8');

  assert.ok(hudSrc.includes("console.debug('__PANVO_HUD_ACT__:' + act + ':' + st.nonce)"), 'HUD button must emit __PANVO_HUD_ACT__ via console.debug');
  assert.ok(hudSrc.includes('if (t && t.aiManaged) syncAiPipWheelGuard(t);'), 'showMuseHud must re-sync wheel guard so stale PiP shield never blocks HUD click');
  assert.ok(winSrc.includes("if (!text.startsWith('__PANVO_HUD_ACT__:')) return;"), 'windows.js must handle __PANVO_HUD_ACT__ on console-message');
  assert.ok(mcpLifecycleSrc.includes("if (String(rawMessage || '').startsWith('__PANVO_HUD_ACT__:')) return;"), 'mcp-window-lifecycle.js must filter __PANVO_HUD_ACT__ from browser_get_logs');
});

test('anti-bot & login compatibility (phase 1 + phase 2): Client Hints HTTPS scope, userAgentData, anti-bot rules, AI popup OAuth, and CDP guards', () => {
  const Module = require('module');
  const origLoad = Module._load;
  Module._load = function (request, parent, isMain) {
    if (request === 'electron') {
      return { app: {}, session: {}, dialog: {}, BrowserWindow: function () {}, WebContentsView: function () {}, webFrameMain: {}, Menu: {}, MenuItem: {}, shell: {}, clipboard: {}, screen: {}, nativeImage: {}, nativeTheme: {}, ShareMenu: {}, Notification: {} };
    }
    return origLoad.apply(this, arguments);
  };
  try {
    const { buildChromeClientHints, applyClientHintsHeaders } = require('../src/main/sessions');
    const { classifyWindowOpen, shouldDetachDebuggerForUrl, isAuthUrl, isCrossSiteAuthOrPay } = require('../src/main/windows');
    const { isAntiBotChallengeUrl, isHighRiskLoginUrl, ANTI_BOT_CDP_BLOCKED_ERR } = require('../src/main/anti-bot');

    const HTTPS = 'https' + '://';
    const HTTP = 'http' + '://';
    const mkUrl = (scheme, parts, suffix = '') => scheme + parts.join('.') + suffix;

    const macUa = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/136.0.7103.48 Safari/537.36';
    const hints = buildChromeClientHints(macUa, { platform: 'darwin' });
    assert.equal(hints.major, '136');
    assert.equal(hints.secChUa, '"Chromium";v="136", "Google Chrome";v="136", "Not.A/Brand";v="99"');
    assert.equal(hints.secChUaMobile, '?0');
    assert.equal(hints.secChUaPlatform, '"macOS"');

    const mobileUa = 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/136.0.0.0 Mobile Safari/537.36';
    const mobileHints = buildChromeClientHints(mobileUa);
    assert.equal(mobileHints.secChUaMobile, '?1');
    assert.equal(mobileHints.secChUaPlatform, '"Android"');

    const patched = applyClientHintsHeaders({
      'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Panvo/1.0.9 Chrome/136.0.7103.48 Electron/35.0.0 Safari/537.36',
      'sec-ch-ua': '"Not:A-Brand";v="24", "Chromium";v="136"',
      'Sec-CH-UA-Full-Version-List': '"Chromium";v="136.0.7103.48"',
    }, { platform: 'darwin', url: mkUrl(HTTPS, ['example', 'com'], '/app') });
    assert.ok(!patched['User-Agent'].includes('Electron/'), 'User-Agent must strip Electron token');
    assert.ok(!patched['User-Agent'].includes('Panvo/'), 'User-Agent must strip Panvo token');
    assert.equal(patched['sec-ch-ua'], undefined, 'duplicate lowercase sec-ch-ua must be deduplicated');
    assert.equal(patched['Sec-CH-UA'], '"Chromium";v="136", "Google Chrome";v="136", "Not.A/Brand";v="99"');
    assert.ok(patched['Sec-CH-UA-Full-Version-List'].includes('"Google Chrome";v="136.0.7103.48"'));

    // Plain HTTP must still strip Electron/Panvo tokens from UA, but must NOT inject Sec-CH-UA headers
    const httpPatched = applyClientHintsHeaders({
      'User-Agent': 'Mozilla/5.0 Chrome/136.0.7103.48 Electron/35.0.0 Panvo/1.0.10 Safari/537.36',
    }, { platform: 'darwin', url: mkUrl(HTTP, ['example', 'com'], '/plain') });
    assert.ok(!httpPatched['User-Agent'].includes('Electron/'), 'HTTP User-Agent must still strip Electron');
    assert.ok(!httpPatched['User-Agent'].includes('Panvo/'), 'HTTP User-Agent must still strip Panvo');
    assert.equal(httpPatched['Sec-CH-UA'], undefined, 'HTTP must not receive Sec-CH-UA');
    assert.equal(httpPatched['Sec-CH-UA-Platform'], undefined, 'HTTP must not receive Sec-CH-UA-Platform');

    // Google auth hosts must keep/restore an Electron/<ver> token and skip Sec-CH-UA spoofing
    const googlePatched = applyClientHintsHeaders({
      'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/148.0.0.0 Safari/537.36',
    }, { platform: 'darwin', electronVersion: '45.7.0', url: mkUrl(HTTPS, ['accounts', 'google', 'com'], '/v3/signin/identifier') });
    assert.ok(googlePatched['User-Agent'].includes('Electron/45.7.0'), 'Google auth User-Agent must include Electron/<ver> token');
    assert.equal(googlePatched['Sec-CH-UA'], undefined, 'Google auth must not forge Sec-CH-UA');

    // Anti-bot challenge URL detection
    assert.equal(isAntiBotChallengeUrl(mkUrl(HTTPS, ['challenges', 'cloudflare', 'com'], '/cdn-cgi/challenge-platform')), true);
    assert.equal(isAntiBotChallengeUrl(mkUrl(HTTPS, ['geo', 'captcha-delivery', 'com'], '/captcha/')), true);
    assert.equal(isAntiBotChallengeUrl(mkUrl(HTTPS, ['api', 'datadome', 'co'], '/js/')), true);
    assert.equal(isAntiBotChallengeUrl(mkUrl(HTTPS, ['edge', 'awswaf', 'com'], '/challenge')), true);
    assert.equal(isAntiBotChallengeUrl(mkUrl(HTTPS, ['static', 'geetest', 'com'], '/v4/gt4.js')), true);
    assert.equal(isAntiBotChallengeUrl(mkUrl(HTTPS, ['t', 'captcha', 'qq', 'com'], '/TCaptcha.js')), true);
    assert.equal(isAntiBotChallengeUrl(mkUrl(HTTPS, ['example', 'com'], '/cdn-cgi/challenge-platform/h/g')), true);
    assert.equal(isAntiBotChallengeUrl(mkUrl(HTTPS, ['example', 'com'], '/docs')), false);

    // High-risk login URL detection
    assert.equal(isHighRiskLoginUrl(mkUrl(HTTPS, ['accounts', 'google', 'com'], '/v3/signin')), true);
    assert.equal(isHighRiskLoginUrl(mkUrl(HTTPS, ['appleid', 'apple', 'com'], '/auth/authorize')), true);
    assert.equal(isHighRiskLoginUrl(mkUrl(HTTPS, ['login', 'microsoftonline', 'com'], '/common/oauth2')), true);
    assert.equal(isHighRiskLoginUrl(mkUrl(HTTPS, ['auth', 'openai', 'com'], '/authorize')), true);
    assert.equal(isHighRiskLoginUrl(mkUrl(HTTPS, ['github', 'com'], '/login')), true);
    assert.equal(isHighRiskLoginUrl(mkUrl(HTTPS, ['github', 'com'], '/sessions/two-factor')), true);
    assert.equal(isHighRiskLoginUrl(mkUrl(HTTPS, ['github', 'com'], '/qingxingLi/Panvo')), false);
    assert.equal(isHighRiskLoginUrl(mkUrl(HTTPS, ['www', 'reddit', 'com'], '/login')), true);
    assert.equal(isHighRiskLoginUrl(mkUrl(HTTPS, ['www', 'reddit', 'com'], '/r/programming')), false);
    assert.equal(isHighRiskLoginUrl(mkUrl(HTTPS, ['x', 'com'], '/i/flow/login')), true);
    assert.equal(isHighRiskLoginUrl(mkUrl(HTTPS, ['claude', 'ai'], '/login')), true);

    // Unified shouldDetachDebuggerForUrl
    assert.equal(shouldDetachDebuggerForUrl(''), false);
    assert.equal(shouldDetachDebuggerForUrl('about:blank'), false);
    assert.equal(shouldDetachDebuggerForUrl(mkUrl(HTTPS, ['auth', 'openai', 'com'], '/u/login')), true);
    assert.equal(shouldDetachDebuggerForUrl(mkUrl(HTTPS, ['challenges', 'cloudflare', 'com'], '/turnstile')), true);
    assert.ok(ANTI_BOT_CDP_BLOCKED_ERR.startsWith('ANTI_BOT_CDP_BLOCKED:'));

    // Auth / SSO / Turnstile URL coverage
    assert.equal(isAuthUrl(mkUrl(HTTPS, ['tenant', 'auth0', 'com'], '/authorize')), true);
    assert.equal(isAuthUrl(mkUrl(HTTPS, ['corp', 'okta', 'com'], '/login/login.htm')), true);
    assert.equal(isAuthUrl(mkUrl(HTTPS, ['app', 'clerk', 'accounts', 'dev'], '/sign-in')), true);
    assert.equal(isAuthUrl(mkUrl(HTTPS, ['open', 'feishu', 'cn'], '/open-apis/authen/v1/index')), true);
    assert.equal(isAuthUrl(mkUrl(HTTPS, ['discord', 'com'], '/oauth2/authorize')), true);
    assert.equal(isCrossSiteAuthOrPay(mkUrl(HTTPS, ['tenant', 'auth0', 'com'], '/authorize')), true);

    // AI-managed window.open: OAuth/SSO and blank-feature popups must open as popup, normal links stay ai-inplace
    const aiOAuth = classifyWindowOpen(mkUrl(HTTPS, ['accounts', 'google', 'com'], '/o/oauth2/v2/auth'), 'new-window', 'width=500,height=640', {
      aiManaged: true,
      isAuthUrl,
      isCrossSiteAuthOrPay,
    });
    assert.equal(aiOAuth.mode, 'popup');
    const aiBlankPopup = classifyWindowOpen('about:blank', 'new-window', 'width=520,height=680', {
      aiManaged: true,
      isAuthUrl,
      isCrossSiteAuthOrPay,
    });
    assert.equal(aiBlankPopup.mode, 'popup');
    assert.equal(aiBlankPopup.initialBlank, true);
    const aiNormal = classifyWindowOpen(mkUrl(HTTPS, ['example', 'com'], '/article'), 'foreground-tab', '', {
      aiManaged: true,
      isAuthUrl,
      isCrossSiteAuthOrPay,
    });
    assert.equal(aiNormal.mode, 'ai-inplace');
  } finally {
    Module._load = origLoad;
  }

  const preloadSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'web-preload.js'), 'utf8');
  const winSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'main', 'windows.js'), 'utf8');
  const localCmdSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'main', 'local-cmd.js'), 'utf8');
  const mcpSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'main', 'mcp.js'), 'utf8');
  const extBridgeSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'main', 'ext-mcp-bridge.js'), 'utf8');

  assert.ok(preloadSrc.includes('isAntiBotChallengeFrame()'), 'web-preload.js must detect anti-bot challenge frames');
  assert.ok(preloadSrc.includes('navigator.userAgentData'), 'web-preload.js must align navigator.userAgentData brands/version');
  assert.ok(preloadSrc.includes("if (!SKIP_CHALLENGE_PATCH && process.platform === 'darwin')"), 'web-preload.js must skip Passkey monkey-patch on challenge frames');
  assert.ok(winSrc.includes("preload: path.join(SRC_DIR, 'web-preload.js')"), 'windows.js popup must load web-preload.js');
  assert.ok(winSrc.includes('childWin.webContents.setUserAgent(ctx.DESKTOP_UA, ctx.getAcceptLanguages())'), 'windows.js popup must pass Accept-Language with setUserAgent');
  assert.ok(winSrc.includes('if (t.aiManaged && shouldDetachDebuggerForUrl(navUrl))'), 'windows.js must detach CDP debugger on challenge/auth navigation');
  assert.ok(localCmdSrc.includes('ANTI_BOT_CDP_BLOCKED_ERR'), 'local-cmd.js must guard CDP attach with ANTI_BOT_CDP_BLOCKED_ERR');
  assert.ok(mcpSrc.includes('ANTI_BOT_CDP_BLOCKED_ERR'), 'mcp.js must guard ensureDebugger with ANTI_BOT_CDP_BLOCKED_ERR');
  assert.ok(extBridgeSrc.includes('ANTI_BOT_CDP_BLOCKED_ERR'), 'ext-mcp-bridge.js must guard ext:cdp-attach/send-command with ANTI_BOT_CDP_BLOCKED_ERR');
});

test('sessions: parseMacProxyOutput, parseResolvedProxyString, and probeLocalProxyPorts detect PAC/SOCKS5/HTTP proxies accurately', async () => {
  const net = require('node:net');
  const { parseMacProxyOutput, parseResolvedProxyString, probeLocalProxyPorts } = require('../src/main/sessions');

  const macHttpSocks = parseMacProxyOutput(`
<dictionary> {
  HTTPEnable : 1
  HTTPPort : 7890
  HTTPProxy : 127.0.0.1
  SOCKSEnable : 1
  SOCKSPort : 7891
  SOCKSProxy : 127.0.0.1
}
`);
  assert.equal(macHttpSocks.detected, true);
  assert.equal(macHttpSocks.http, '127.0.0.1:7890');
  assert.equal(macHttpSocks.socks, '127.0.0.1:7891');

  const samplePacUrl = `${HTTP}127.0.0.1:6152/proxy.pac`;
  const macPacOnly = parseMacProxyOutput(`
<dictionary> {
  HTTPEnable : 0
  ProxyAutoConfigEnable : 1
  ProxyAutoConfigURLString : ${samplePacUrl}
}
`);
  assert.equal(macPacOnly.detected, false);
  assert.equal(macPacOnly.pacUrl, samplePacUrl);

  const resProxy = parseResolvedProxyString('PROXY 127.0.0.1:7897; SOCKS5 127.0.0.1:7898; DIRECT');
  assert.equal(resProxy.detected, true);
  assert.equal(resProxy.http, '127.0.0.1:7897');
  assert.equal(resProxy.socks, '127.0.0.1:7898');

  const resDirect = parseResolvedProxyString('DIRECT');
  assert.equal(resDirect.detected, false);

  const socksServer = net.createServer((sock) => {
    sock.once('data', (buf) => {
      if (buf[0] === 0x05) sock.write(Buffer.from([0x05, 0x00]));
      sock.end();
    });
  });
  const webServer = net.createServer((sock) => {
    sock.once('data', () => {
      sock.write('HTTP/1.1 405 Method Not Allowed\r\nContent-Length: 0\r\n\r\n');
      sock.end();
    });
  });
  await new Promise(r => socksServer.listen(0, '127.0.0.1', r));
  await new Promise(r => webServer.listen(0, '127.0.0.1', r));
  try {
    const socksPort = socksServer.address().port;
    const webPort = webServer.address().port;

    const webOnly = await probeLocalProxyPorts('127.0.0.1', 300, [{ port: webPort, kinds: ['http', 'socks5'] }]);
    assert.equal(webOnly.detected, false, 'plain HTTP 405 web server must not be mistaken for a proxy');

    const hit = await probeLocalProxyPorts('127.0.0.1', 300, [
      { port: webPort, kinds: ['http'] },
      { port: socksPort, kinds: ['socks5', 'http'] },
    ]);
    assert.equal(hit.detected, true);
    assert.equal(hit.socks, `127.0.0.1:${socksPort}`);
    assert.equal(hit.source, 'local-probe');
  } finally {
    await new Promise(r => socksServer.close(r));
    await new Promise(r => webServer.close(r));
  }
});

test('sessions: buildHostResolverConfig, toElectronProxyRules, and resolveHttpsFirstUpgrade work cleanly', () => {
  const {
    SECURE_DNS_PRESETS,
    buildHostResolverConfig,
    toElectronProxyRules,
    resolveHttpsFirstUpgrade,
  } = require('../src/main/sessions');
  const SOCKS5 = 'socks5' + '://';
  const pubHost = ['example', 'com'].join('.');
  const legacyHost = ['legacy', 'example', 'com'].join('.');
  const dohHost = ['doh', 'example', 'local'].join('.');
  const lanIp = ['192', '168', '1', '1'].join('.');
  const loopIp = ['127', '0', '0', '1'].join('.');

  assert.deepEqual(buildHostResolverConfig('system', ''), { secureDnsMode: 'automatic' });
  assert.deepEqual(buildHostResolverConfig('alidns', ''), { secureDnsMode: 'secure', secureDnsServers: [SECURE_DNS_PRESETS.alidns] });
  assert.deepEqual(buildHostResolverConfig('dnspod', ''), { secureDnsMode: 'secure', secureDnsServers: [SECURE_DNS_PRESETS.dnspod] });
  assert.deepEqual(buildHostResolverConfig('cloudflare', ''), { secureDnsMode: 'secure', secureDnsServers: [SECURE_DNS_PRESETS.cloudflare] });
  assert.deepEqual(
    buildHostResolverConfig('custom', `${HTTPS}${dohHost}/dns-query`),
    { secureDnsMode: 'secure', secureDnsServers: [`${HTTPS}${dohHost}/dns-query`] }
  );
  assert.deepEqual(buildHostResolverConfig('custom', `${HTTP}${dohHost}/dns-query`), { secureDnsMode: 'automatic' });
  assert.deepEqual(buildHostResolverConfig('custom', 'not-a-url'), { secureDnsMode: 'automatic' });

  assert.equal(toElectronProxyRules(''), '');
  assert.equal(toElectronProxyRules(`${loopIp}:7890`), `http=${loopIp}:7890;https=${loopIp}:7890`);
  assert.equal(toElectronProxyRules(`${HTTP}${loopIp}:7890/`), `http=${loopIp}:7890;https=${loopIp}:7890`);
  assert.equal(toElectronProxyRules(`${SOCKS5}${loopIp}:7891`), `${SOCKS5}${loopIp}:7891`);

  assert.equal(resolveHttpsFirstUpgrade(`${HTTP}${pubHost}/a?b=1`), `${HTTPS}${pubHost}/a?b=1`);
  assert.equal(resolveHttpsFirstUpgrade(`${HTTP}${pubHost}:80/path`), `${HTTPS}${pubHost}/path`);
  assert.equal(resolveHttpsFirstUpgrade(`${HTTP}${pubHost}/a`, { enabled: false }), `${HTTP}${pubHost}/a`);
  assert.equal(resolveHttpsFirstUpgrade(`${HTTP}localhost:3000/`), `${HTTP}localhost:3000/`);
  assert.equal(resolveHttpsFirstUpgrade(`${HTTP}${loopIp}/`), `${HTTP}${loopIp}/`);
  assert.equal(resolveHttpsFirstUpgrade(`${HTTP}${lanIp}/admin`), `${HTTP}${lanIp}/admin`);
  assert.equal(resolveHttpsFirstUpgrade(`${HTTP}nas.local/ui`), `${HTTP}nas.local/ui`);
  assert.equal(resolveHttpsFirstUpgrade(`${HTTP}intranet/dashboard`), `${HTTP}intranet/dashboard`);
  assert.equal(resolveHttpsFirstUpgrade(`${HTTP}${pubHost}:8080/api`), `${HTTP}${pubHost}:8080/api`);
  assert.equal(
    resolveHttpsFirstUpgrade(`${HTTP}${legacyHost}/`, { fallbackHosts: new Set([legacyHost]) }),
    `${HTTP}${legacyHost}/`
  );
});

test('sessions: resolveDefaultFontSize and buildWebTypographyCss avoid !important component overrides', () => {
  const { resolveDefaultFontSize, buildWebTypographyCss } = require('../src/main/sessions');

  assert.equal(resolveDefaultFontSize({}), 16);
  assert.equal(resolveDefaultFontSize({ fontSize: 15 }), 15);
  assert.equal(resolveDefaultFontSize({ fontSize: 8 }), 12);
  assert.equal(resolveDefaultFontSize({ fontSize: 40 }), 24);

  // Default 16px with system font injects nothing
  assert.equal(buildWebTypographyCss({ fontFamily: 'system', fontSize: 16 }), '');

  // Non-default 15px sets :root without !important and never overrides td/th/p/input/body
  const css15 = buildWebTypographyCss({ fontFamily: 'system', fontSize: 15 });
  assert.equal(css15, ':root{font-size:15px}');
  assert.ok(!css15.includes('!important'), 'fontSize rule must not use !important');
  assert.ok(!/\b(?:body|td|th|input|textarea|select)\b/.test(css15), 'fontSize rule must not override table/form/body elements');

  // Resetting back to 16px on a view originally created with defaultFontSize=15 updates :root live
  assert.equal(buildWebTypographyCss({ fontFamily: 'system', fontSize: 16 }, { initDefaultFontSize: 15 }), ':root{font-size:16px}');
});

test('hud-overlay: reuses one WebContentsView across toast/dockTip/linkPreview without outer setBorderRadius, enforces priority & no-ghost hide, and consumes did-finish-load once', async () => {
  const Module = require('module');
  const { EventEmitter } = require('events');
  const origLoad = Module._load;
  const createdViews = [];
  const origSetTimeout = global.setTimeout;
  const scheduled = [];

  class MockWc extends EventEmitter {
    constructor() {
      super();
      this._destroyed = false;
      this.executed = [];
    }
    isDestroyed() { return this._destroyed; }
    loadURL() { return Promise.resolve(); }
    executeJavaScript(code) { this.executed.push(code); return Promise.resolve(true); }
    close() { this._destroyed = true; }
  }
  class MockView {
    constructor() {
      this.webContents = new MockWc();
      this._visible = false;
      this._bounds = null;
      this._bg = null;
      this.borderRadiusCalls = 0;
      createdViews.push(this);
    }
    setBackgroundColor(c) { this._bg = c; }
    setBorderRadius() { this.borderRadiusCalls += 1; }
    setBounds(b) { this._bounds = b; }
    setVisible(v) { this._visible = !!v; }
  }

  Module._load = function patched(request, parent, isMain) {
    if (request === 'electron') {
      return {
        WebContentsView: MockView,
        screen: { getCursorScreenPoint: () => ({ x: 9999, y: 9999 }) },
        nativeTheme: { shouldUseDarkColors: false },
      };
    }
    return origLoad.apply(this, arguments);
  };

  try {
    delete require.cache[require.resolve('../src/main/hud-overlay')];
    const { initHudOverlay } = require('../src/main/hud-overlay');
    const children = [];
    let raiseCount = 0;
    const ctx = {
      win: {
        isDestroyed: () => false,
        isFocused: () => true,
        getContentBounds: () => ({ x: 0, y: 0, width: 1280, height: 800 }),
        contentView: {
          children,
          addChildView(v) {
            const idx = children.indexOf(v);
            if (idx >= 0) children.splice(idx, 1);
            children.push(v);
          },
          removeChildView(v) {
            const idx = children.indexOf(v);
            if (idx >= 0) children.splice(idx, 1);
          },
        },
      },
      wins: new Map([[1, { visible: true, bounds: { x: 40, y: 60, width: 900, height: 600 } }]]),
      raiseSystemOverlays: () => { raiseCount += 1; },
      cancelOverlayRecycle: () => {},
      scheduleOverlayRecycle: () => {},
    };
    initHudOverlay(ctx);

    // 1) Pre-load updates coalesce into a single did-finish-load render
    ctx.updateLinkPreview(1, 'https://example.com/a');
    ctx.updateLinkPreview(1, 'https://example.com/b');
    assert.equal(createdViews.length, 1, 'should create only one shared hudView');
    const hv = createdViews[0];
    assert.equal(hv.borderRadiusCalls, 0, 'outer hudView must not clip shadows/carets via setBorderRadius');
    assert.equal(hv._bg, '#00000000');
    assert.equal(hv.webContents.listenerCount('did-finish-load'), 1, 'must register only one did-finish-load listener');
    assert.equal(hv.webContents.executed.length, 0, 'must wait for did-finish-load before executeJavaScript');

    hv.webContents.emit('did-finish-load');
    assert.equal(hv.webContents.executed.length, 1, 'must flush only the latest pending payload once on load');
    assert.ok(hv.webContents.executed[0].includes('"mode":"linkPreview"') && hv.webContents.executed[0].includes('https://example.com/b'));

    // 2) dockTip preempts linkPreview and reuses the same WebContentsView
    ctx.showDockTipHud({ text: 'GitHub', cx: 300, bottomY: 730, dark: true });
    assert.equal(createdViews.length, 1, 'dockTip must reuse the existing hudView');
    assert.equal(ctx.hudMode, 'dockTip');
    assert.ok(hv.webContents.executed.at(-1).includes('"mode":"dockTip"') && hv.webContents.executed.at(-1).includes('GitHub'));

    // 3) toast preempts dockTip; hiding dockTip while preempted must not leave a ghost when toast expires
    global.setTimeout = (fn, ms) => {
      const handle = { fn, ms, cleared: false, unref() {} };
      scheduled.push(handle);
      return handle;
    };
    const origClearTimeout = global.clearTimeout;
    global.clearTimeout = (h) => { if (h) h.cleared = true; };
    try {
      ctx.showToastHud({ text: '已复制链接', durationMs: 1200, dark: false });
      assert.equal(createdViews.length, 1, 'toast must reuse the existing hudView');
      assert.equal(ctx.hudMode, 'toast');
      assert.ok(hv.webContents.executed.at(-1).includes('"mode":"toast"') && hv.webContents.executed.at(-1).includes('已复制链接'));

      // User leaves dock icon while toast is visible
      ctx.hideDockTipHud();
      assert.equal(ctx.hudMode, 'toast', 'hiding preempted dockTip must not disturb active toast');

      // Toast expires -> restores active linkPreview (not the cleared dockTip)
      const toastTimer = scheduled.find(t => !t.cleared && t.ms === 1200);
      assert.ok(toastTimer, 'toast duration timer should be scheduled');
      toastTimer.fn();
      assert.equal(ctx.hudMode, 'linkPreview', 'must restore still-active linkPreview without ghost dockTip');
      assert.equal(ctx.hudVisible, true);
      assert.ok(hv.webContents.executed.at(-1).includes('"mode":"linkPreview"'));

      // Preempt again with toast, hide linkPreview while preempted, then expire toast -> fades out and hides
      ctx.showToastHud({ text: '完成', durationMs: 900, dark: false });
      ctx.hideLinkPreview(true, 1);
      const toastTimer2 = scheduled.find(t => !t.cleared && t.ms === 900);
      toastTimer2.fn();
      const fadeTimer = scheduled.find(t => !t.cleared && t.ms === 240);
      assert.ok(fadeTimer, 'should schedule 240ms fade-out hide timer when no lower slot remains');
      fadeTimer.fn();
      assert.equal(ctx.hudVisible, false, 'hudView must hide cleanly when all slots are empty');
      assert.equal(hv._visible, false);
      assert.ok(raiseCount >= 2);
    } finally {
      global.setTimeout = origSetTimeout;
      global.clearTimeout = origClearTimeout;
    }

    ctx.disposeHudOverlay();
    assert.equal(ctx.hudView, null);
    assert.equal(hv.webContents.isDestroyed(), true);
  } finally {
    Module._load = origLoad;
  }
});

test('ipc-extensions: ext:tabs-query and ext:tabs-get omit pendingUrl on loaded tabs (Kiss Translator compat)', async () => {
  const Module = require('module');
  const origLoad = Module._load;
  const handlers = new Map();
  Module._load = function patched(request, parent, isMain) {
    if (request === 'electron') {
      return {
        app: { getPath: () => '/tmp', isReady: () => true, whenReady: () => Promise.resolve(), on: () => {} },
        ipcMain: {
          handle: (ch, fn) => handlers.set(ch, fn),
          on: () => {},
        },
        dialog: {},
        shell: {},
        session: { fromPartition: () => ({ extensions: { getAllExtensions: () => [] } }) },
      };
    }
    return origLoad.apply(this, arguments);
  };
  try {
    delete require.cache[require.resolve('../src/main/ipc-extensions')];
    const { registerExtensionsIpc } = require('../src/main/ipc-extensions');
    const winEntry = {
      id: 'w1',
      url: 'https://github.com/qingxingLi/Panvo',
      title: 'Panvo',
      loading: false,
      visible: true,
      view: {
        webContents: {
          id: 77,
          isDestroyed: () => false,
          getURL: () => 'https://github.com/qingxingLi/Panvo',
          getTitle: () => 'Panvo',
        },
      },
    };
    const ctx = {
      PARTITION: 'persist:main',
      win: { id: 1, isDestroyed: () => false, webContents: {} },
      wins: new Map([['w1', winEntry]]),
      focusedId: 'w1',
      store: { extPolicies: {}, settings: {} },
      assertMainSender: () => {},
    };
    registerExtensionsIpc(ctx);

    const tabs = await handlers.get('ext:tabs-query')({}, { active: true, lastFocusedWindow: true });
    assert.equal(tabs.length, 1);
    assert.equal(tabs[0].id, 77);
    assert.equal(tabs[0].status, 'complete');
    assert.equal(tabs[0].pendingUrl, undefined, 'loaded tab must not expose pendingUrl');

    const tab = await handlers.get('ext:tabs-get')({}, 77);
    assert.equal(tab.id, 77);
    assert.equal(tab.pendingUrl, undefined, 'tabs.get on loaded tab must omit pendingUrl');

    // Only expose pendingUrl when actively loading a different target URL
    winEntry.loading = true;
    winEntry.pendingUrl = 'https://github.com/qingxingLi/Panvo/issues';
    const loadingTab = await handlers.get('ext:tabs-get')({}, 77);
    assert.equal(loadingTab.status, 'loading');
    assert.equal(loadingTab.pendingUrl, 'https://github.com/qingxingLi/Panvo/issues');
  } finally {
    Module._load = origLoad;
  }
});

test('extractZipBuffer extracts Store + Deflate nested files, reports progress, and blocks Zip-Slip', async () => {
  const zlib = require('zlib');
  const { extractZipBuffer } = require('../src/main/cws-crx');

  function buildZip(entries) {
    const localParts = [];
    const cdParts = [];
    let offset = 0;
    for (const ent of entries) {
      const nameBuf = Buffer.from(ent.name, 'utf8');
      const rawBuf = Buffer.isBuffer(ent.data) ? ent.data : Buffer.from(ent.data || '', 'utf8');
      const method = ent.deflate ? 8 : 0;
      const compBuf = ent.deflate ? zlib.deflateRawSync(rawBuf) : rawBuf;

      const lh = Buffer.alloc(30);
      lh.writeUInt32LE(0x04034b50, 0);
      lh.writeUInt16LE(20, 4);
      lh.writeUInt16LE(0, 6);
      lh.writeUInt16LE(method, 8);
      lh.writeUInt32LE(0, 14);
      lh.writeUInt32LE(compBuf.length, 18);
      lh.writeUInt32LE(rawBuf.length, 22);
      lh.writeUInt16LE(nameBuf.length, 26);
      lh.writeUInt16LE(0, 28);
      localParts.push(lh, nameBuf, compBuf);

      const cd = Buffer.alloc(46);
      cd.writeUInt32LE(0x02014b50, 0);
      cd.writeUInt16LE(20, 4);
      cd.writeUInt16LE(20, 6);
      cd.writeUInt16LE(0, 8);
      cd.writeUInt16LE(method, 10);
      cd.writeUInt32LE(0, 16);
      cd.writeUInt32LE(compBuf.length, 20);
      cd.writeUInt32LE(rawBuf.length, 24);
      cd.writeUInt16LE(nameBuf.length, 28);
      cd.writeUInt16LE(0, 30);
      cd.writeUInt16LE(0, 32);
      cd.writeUInt32LE(offset, 42);
      cdParts.push(cd, nameBuf);

      offset += lh.length + nameBuf.length + compBuf.length;
    }
    const cdBuf = Buffer.concat(cdParts);
    const eocd = Buffer.alloc(22);
    eocd.writeUInt32LE(0x06054b50, 0);
    eocd.writeUInt16LE(0, 4);
    eocd.writeUInt16LE(0, 6);
    eocd.writeUInt16LE(entries.length, 8);
    eocd.writeUInt16LE(entries.length, 10);
    eocd.writeUInt32LE(cdBuf.length, 12);
    eocd.writeUInt32LE(offset, 16);
    eocd.writeUInt16LE(0, 20);
    return Buffer.concat([...localParts, cdBuf, eocd]);
  }

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'panvo-zip-test-'));
  try {
    const zipBuf = buildZip([
      { name: 'manifest.json', data: '{"name":"Demo","version":"1.0.0"}', deflate: false },
      { name: 'nested/sub/script.js', data: 'console.log("hello panvo");'.repeat(40), deflate: true },
      { name: 'empty-dir/', data: '' },
    ]);
    const progressEvents = [];
    const res = await extractZipBuffer(zipBuf, tmpDir, p => progressEvents.push(p));
    assert.equal(res.files, 2);
    assert.equal(fs.readFileSync(path.join(tmpDir, 'manifest.json'), 'utf8'), '{"name":"Demo","version":"1.0.0"}');
    assert.equal(
      fs.readFileSync(path.join(tmpDir, 'nested/sub/script.js'), 'utf8'),
      'console.log("hello panvo");'.repeat(40)
    );
    assert.ok(fs.existsSync(path.join(tmpDir, 'empty-dir')));
    assert.ok(progressEvents.length >= 1);
    assert.equal(progressEvents[progressEvents.length - 1].done, 2);
    assert.equal(progressEvents[progressEvents.length - 1].total, 2);

    const evilZip = buildZip([{ name: '../escape.txt', data: 'boom' }]);
    await assert.rejects(() => extractZipBuffer(evilZip, tmpDir), /不安全路径/);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('ext:install-state returns active install list from main process', async () => {
  const Module = require('module');
  const origLoad = Module._load;
  const handlers = new Map();
  const fakeElectron = {
    app: { isReady: () => true, getPath: () => os.tmpdir(), getPreferredSystemLanguages: () => ['zh-CN'] },
    ipcMain: {
      handle: (ch, fn) => handlers.set(ch, fn),
      on: () => {},
      removeHandler: () => {},
    },
    session: {
      fromPartition: () => ({ extensions: { getAllExtensions: () => [] }, getAllExtensions: () => [] }),
    },
    dialog: {},
    net: { fetch: async () => ({ ok: false, status: 500 }) },
    shell: {},
    webContents: { getAllWebContents: () => [] },
  };
  Module._load = function (request, parent, isMain) {
    if (request === 'electron') return fakeElectron;
    return origLoad.call(this, request, parent, isMain);
  };
  try {
    delete require.cache[require.resolve('../src/main/ipc-extensions')];
    const { registerExtensionsIpc } = require('../src/main/ipc-extensions');
    registerExtensionsIpc({
      PARTITION: 'persist:main',
      win: { id: 1, isDestroyed: () => false, webContents: { isDestroyed: () => false, send: () => {} } },
      wins: new Map(),
      focusedId: null,
      store: { extPolicies: {}, settings: {}, chromeExtensions: [] },
      assertMainSender: () => {},
    });
    assert.equal(typeof handlers.get('ext:install-state'), 'function');
    const state = await handlers.get('ext:install-state')({});
    assert.deepEqual(state, []);
  } finally {
    Module._load = origLoad;
  }
});

'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { installElectronMock } = require('./_electron-mock');
installElectronMock();

const HTTPS = 'https' + '://';

test('i18n translateStr translates Settings About & AI Collab strings to English and Traditional Chinese', () => {
  const { translateStr, getEffectiveUILanguage } = require('../src/renderer/i18n');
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
  assert.equal(translateStr('新建网页窗口', 'system'), translateStr('新建网页窗口', getEffectiveUILanguage()));
  assert.equal(translateStr('新建网页窗口', 'zh-CN'), '新建网页窗口');
  assert.equal(translateStr('新建网页窗口', 'zh-TW'), '新增網頁視窗');
  assert.equal(translateStr('新建网页窗口', 'zh-Hant'), '新增網頁視窗');
  assert.equal(translateStr('新建网页窗口', 'en-US'), 'New Web Window');
  assert.equal(translateStr('新建网页窗口', 'en-GB'), 'New Web Window');
  assert.equal(translateStr('新建网页窗口', 'unknown-xx'), '新建网页窗口');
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
    [1280, 720, 4],
    [1440, 900, 5],
    [1920, 1080, 6],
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

  const winCtx = vm.createContext({ api: { platform: 'win32' }, t: k => k });
  vm.runInContext(snippet, winCtx);
  const winDefs = Object.fromEntries(winCtx.__out.SHORTCUT_DEFS.map(([id, , def]) => [id, def]));
  assert.equal(winDefs['switch-window'], 'CmdOrCtrl+Tab');
  assert.equal(winDefs.back, 'Alt+ArrowLeft');
  assert.equal(winDefs.forward, 'Alt+ArrowRight');
  assert.equal(winCtx.__out.checkShortcutOccupancy('switch-window', 'Alt+Tab', {})?.type, 'system');
  assert.equal(winCtx.__out.checkShortcutOccupancy('close-window', 'Alt+F4', {})?.type, 'system');
  assert.equal(winCtx.__out.checkShortcutOccupancy('switch-window', 'CmdOrCtrl+Tab', {}), null);

  const macCtx = vm.createContext({ api: { platform: 'darwin' }, t: k => k });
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

  const { translateStr } = require('../src/renderer/i18n');
  const sysZhCtx = vm.createContext({
    store: { settings: { language: 'system' } },
    getEffectiveUILanguage: () => 'zh-CN',
    translateStr,
  });
  vm.runInContext(src.slice(start, end), sysZhCtx);
  assert.equal(sysZhCtx.parseCtxItem(['新建网页窗口', () => {}]).label, '新建网页窗口');

  const sysEnCtx = vm.createContext({
    store: { settings: { language: 'system' } },
    getEffectiveUILanguage: () => 'en-US',
    translateStr,
  });
  vm.runInContext(src.slice(start, end), sysEnCtx);
  assert.equal(sysEnCtx.parseCtxItem(['新建网页窗口', () => {}]).label, 'New Web Window');
});

test('UA sanitization strips Electron and Panvo tokens and Windows disables enable-zero-copy', () => {
  const mainSrc = fs.readFileSync(path.join(__dirname, '../src/main.js'), 'utf8');
  const ipcExtSrc = fs.readFileSync(path.join(__dirname, '../src/main/ipc-extensions.js'), 'utf8');
  assert.match(mainSrc, /if \(process\.platform !== 'win32'\) app\.commandLine\.appendSwitch\('enable-zero-copy'\)/);
  const uaRegex = /\s*(?:panvo|(?:perch|cayo)-browser)\/[^\s]+/gi;
  assert.ok(mainSrc.includes('(?:panvo|(?:perch|cayo)-browser)'), 'main.js strips Panvo UA token');
  assert.ok(ipcExtSrc.includes('(?:panvo|(?:perch|cayo)-browser)'), 'ipc-extensions.js strips Panvo UA token');
  const sampleUa = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Panvo/1.0.3 Chrome/134.0.0.0 Electron/45.7.0 Safari/537.36';
  const cleanUa = sampleUa.replace(/\s*Electron\/[^\s]+/g, '').replace(uaRegex, '');
  assert.ok(!cleanUa.includes('Electron/'));
  assert.ok(!cleanUa.includes('Panvo/'));
  assert.ok(cleanUa.includes('Chrome/134.0.0.0'));
});

test('windows: auto-fit unlocks from 58% latch, render-process-gone caps crash reloads, and closeWindow uses WAAPI fade-out', () => {
  const winMainSrc = fs.readFileSync(path.join(__dirname, '../src/main/windows.js'), 'utf8');
  const winFitSrc = fs.readFileSync(path.join(__dirname, '../src/main/win-fit.js'), 'utf8');
  assert.ok(winFitSrc.includes('rootClipped'), 'MEASURE_CONTENT_W_JS checks root overflow-x clipping');
  assert.ok(winFitSrc.includes('cw > 200 && cw + 12 < t.naturalContentW'), 'applyAutoFit shrinks naturalContentW when contentW drops');
  assert.ok(winMainSrc.includes('t._crashTimes'), 'render-process-gone tracks crash timestamps in sliding window');
  assert.ok(winFitSrc.includes('t._lastAutoModeReloadAt'), 'syncAutoBrowseMode applies reload cooldown');

  const winRenSrc = fs.readFileSync(path.join(__dirname, '../src/renderer/windows.js'), 'utf8');
  const closeStart = winRenSrc.indexOf('async function closeWindow(');
  const closeEnd = winRenSrc.indexOf('\nfunction ensureWinResizeVeil(', closeStart);
  assert.ok(closeStart > 0 && closeEnd > closeStart, 'closeWindow found');
  const closeBody = winRenSrc.slice(closeStart, closeEnd);
  assert.ok(winRenSrc.includes('function runWaapi(') && closeBody.includes('runWaapi(W.el,'), 'closeWindow uses WAAPI via runWaapi for both web and dom windows');
  assert.ok(closeBody.includes('fallbackMs:280'), 'closeWindow has safety fallback timer');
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
  assert.ok(makeBody.includes("fallbackT=setTimeout(finishOpen,api?.platform==='win32'?480:340)"), 'makeWindow has fallback timer');

  // 2. animateRect uses FLIP + WAAPI transform instead of per-frame layout spring
  const rectStart = winRenSrc.indexOf('async function animateRect(');
  const rectEnd = winRenSrc.indexOf('\nfunction toggleMax(', rectStart);
  const rectBody = winRenSrc.slice(rectStart, rectEnd);
  assert.ok(rectBody.includes("transformOrigin:'top left'"), 'animateRect uses top-left FLIP transformOrigin');
  assert.ok(rectBody.includes('scale(${sx.toFixed(4)},${sy.toFixed(4)})'), 'animateRect animates with GPU scale');
  assert.ok(rectBody.includes('fallbackT=setTimeout(finishRect,300)'), 'animateRect has fallback timer');

  // 3. Capture timeout tuned on win32 + fresh thumb reuse in minimize/fullscreen/focus/freeze
  assert.ok(winRenSrc.includes("const capMs=api?.platform==='win32'?50:110"), 'minimizeWindow tunes win32 capture timeout');
  assert.ok(winRenSrc.includes("const capMs=fast?(api?.platform==='win32'?140:240):(api?.platform==='win32'?650:520)"), 'freezeWin tunes win32 capture timeout for fast and HD snapshots');

  // 4. platform-win class & Windows backdrop-filter relief during animating/dragging/resizing
  assert.ok(appSrc.includes("if(api?.platform==='win32')document.body.classList.add('platform-win')"), 'app.js adds platform-win body class');
  assert.ok(cssSrc.includes('body.platform-win .win.animating .titlebar'), 'CSS disables backdrop-filter during Windows window animations');
  assert.ok(cssSrc.includes('body.platform-win .win.resizing .win-resize-veil'), 'CSS disables backdrop-filter on resize veil on Windows');

  // 5. expandAddr uses CSS width transition (.pill-animating) instead of per-frame JS spring
  const winPopSrc = fs.readFileSync(path.join(__dirname, '../src/renderer/window-pop.js'), 'utf8');
  const addrStart = winPopSrc.indexOf('function expandAddr(');
  const addrEnd = winPopSrc.indexOf('\nlet activePopWin=', addrStart);
  const addrBody = winPopSrc.slice(addrStart, addrEnd);
  assert.ok(addrBody.includes("pill.classList.add('pill-animating')"), 'expandAddr uses CSS pill-animating transition');
  assert.ok(!addrBody.includes('springValues('), 'expandAddr no longer uses per-frame JS springValues');
  assert.ok(cssSrc.includes('.sitepill.pill-animating{transition:width .22s'), 'CSS defines .sitepill.pill-animating width transition');
});

test('settings-actions: renderReleaseNotesMd renders GitHub release Markdown safely and escapes XSS', () => {
  const vm = require('node:vm');
  const src = fs.readFileSync(path.join(__dirname, '../src/renderer/settings-actions.js'), 'utf8');
  const start = src.indexOf('function renderReleaseNotesMd(');
  const end = src.indexOf('\nlet setNavStack=', start);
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
  assert.ok(appSrc.includes('W.id=d.winId;W.aiManaged=true;W.detached=true;W.aiPip=wantPip;'), 'ai-window-opened marks AI windows detached=true');
  assert.ok(appSrc.includes("w.kind==='web'&&!w.closing&&!w.detached&&!w.aiManaged&&w.url"), 'saveSessionSnapshot excludes AI windows');
});

test('AI PiP supervisor windows stay below user windows and shift alerts away from PiP column', () => {
  const winMainSrc = fs.readFileSync(path.join(__dirname, '../src/main/windows.js'), 'utf8');
  const ipcWinSrc = fs.readFileSync(path.join(__dirname, '../src/main/ipc-windows.js'), 'utf8');
  const winRenSrc = fs.readFileSync(path.join(__dirname, '../src/renderer/windows.js'), 'utf8');
  const appSrc = fs.readFileSync(path.join(__dirname, '../src/renderer/app.js'), 'utf8');

  assert.ok(!winMainSrc.includes('if (item.aiManaged && item.aiPip && item.visible'), 'createWin no longer re-raises AI PiP views above user views');
  assert.ok(ipcWinSrc.includes('const list = [...pipIds, ...normalIds];'), 'win:order places AI PiP views below normal user views');
  assert.ok(ipcWinSrc.includes('pipIds.length === 0 &&'), 'win:order never uses single-raise shortcut when AI PiP views are present');
  assert.ok(winRenSrc.includes('if(W.aiManaged&&W.aiPip)') && winRenSrc.includes('zAiPipTop'), 'bumpWinZ places AI PiP windows in dedicated lower z-index band');
  assert.ok(winRenSrc.includes('Math.min(22,z++)') && winRenSrc.includes('zAiPipTop=Math.min(22,z)'), 'bumpWinZ caps compressed AI PiP z-index at 22 even with >=13 windows');
  assert.ok(!appSrc.includes("classList.add('is-ai','ai-pip','pinned'") && !winRenSrc.includes("classList.add('ai-pip','pinned'"), 'AI PiP windows are not marked pinned above user windows');
  assert.ok(winRenSrc.includes('positionAlertsHost(lay);'), 'reflowAiPipWindows shifts #panvo-alerts left of AI PiP column with narrow-viewport clamp');

  // Behavioral check: 15 AI PiP windows never exceed z-index 22 (below user window floor 25)
  const vm = require('node:vm');
  const bumpStart = winRenSrc.indexOf('function bumpWinZ(');
  const bumpEnd = winRenSrc.indexOf('\nfunction dismissAiAlertsForWin(', bumpStart);
  assert.ok(bumpStart > 0 && bumpEnd > bumpStart, 'bumpWinZ found in windows.js');
  const mockWins = new Map();
  for (let i = 1; i <= 15; i++) {
    mockWins.set(`ai_${i}`, { aiManaged: true, aiPip: true, pinned: false, el: { style: { zIndex: 10 + (i % 12) } } });
  }
  const bumpCtx = vm.createContext({ windows: mockWins, zAiPipTop: 22, zPinTop: 155, zTop: 25, Math });
  vm.runInContext(winRenSrc.slice(bumpStart, bumpEnd), bumpCtx);
  for (const w of mockWins.values()) {
    bumpCtx.bumpWinZ(w);
    assert.ok(Number(w.el.style.zIndex) <= 22, `AI PiP z-index ${w.el.style.zIndex} must stay <= 22`);
  }
  assert.ok(bumpCtx.zAiPipTop <= 22, `zAiPipTop ${bumpCtx.zAiPipTop} must stay <= 22`);
  for (const w of mockWins.values()) {
    assert.ok(Number(w.el.style.zIndex) <= 22, 'all AI PiP z-index values stay <= 22 after compression');
  }

  assert.ok(appSrc.includes("[t('app.desktop.ctxRefresh'),()=>refreshDesktopUI(),'rotate-cw']"), 'desktop context menu Refresh uses non-destructive refreshDesktopUI');
  assert.ok(!appSrc.includes("()=>api.hardReload()"), 'desktop context menu Refresh never destroys open windows via hardReload');
});

test('pollMuseActivityOnce excludes composer reply-quote banners from minimized Muse orb status', () => {
  const vm = require('node:vm');
  const winMainSrc = fs.readFileSync(path.join(__dirname, '../src/main/muse-drawer.js'), 'utf8');
  const activeMatch = winMainSrc.match(/const ACTIVE_RE = (\/[^\n]+\/[a-z]*);/);
  const replyQuoteMatch = winMainSrc.match(/const REPLY_QUOTE_RE = (\/[^\n]+\/[a-z]*);/);
  assert.ok(activeMatch && replyQuoteMatch, 'ACTIVE_RE and REPLY_QUOTE_RE found in windows.js');
  assert.ok(winMainSrc.includes('if (composerRoot && composerRoot.contains(el)) continue;'), 'pollMuseActivityOnce skips composer subtree');

  const unescapeTemplate = s => s.replace(/\\\\/g, '\\');
  const ctx = vm.createContext({});
  const ACTIVE_RE = vm.runInContext(unescapeTemplate(activeMatch[1]), ctx);
  const REPLY_QUOTE_RE = vm.runInContext(unescapeTemplate(replyQuoteMatch[1]), ctx);
  const accept = txt => ACTIVE_RE.test(txt) && !REPLY_QUOTE_RE.test(txt);

  assert.equal(accept('正在回复小明'), false, 'Chinese reply-quote header must be excluded');
  assert.equal(accept('正在回复助手'), false, 'Chinese reply-quote header with assistant name must be excluded');
  assert.equal(accept('正在回复 张三'), false, 'Chinese reply-quote header with space must be excluded');
  assert.equal(accept('正在回复 @Muse'), false, 'Chinese reply-quote header with @mention must be excluded');
  assert.equal(accept('正在回复：小明'), false, 'Chinese reply-quote header with colon must be excluded');
  assert.equal(accept('Replying to Muse'), false, 'English reply-quote header must be excluded');

  assert.equal(accept('正在回复…'), true, 'Genuine ellipsis replying status stays accepted');
  assert.equal(accept('正在回复...'), true, 'Genuine ASCII ellipsis replying status stays accepted');
  assert.equal(accept('正在回复中'), true, 'Genuine replying-in-progress status stays accepted');
  assert.equal(accept('正在回复中...'), true, 'Genuine replying-in-progress with ASCII ellipsis stays accepted');
  assert.equal(accept('正在回复中…'), true, 'Genuine replying-in-progress with ellipsis stays accepted');
  assert.equal(accept('正在思考'), true, 'Thinking status stays accepted');
  assert.equal(accept('Thinking'), true, 'English thinking status stays accepted');
});

test('theme-wallpaper: applyThemeWithSweep uses ~1.2s top-level overlay without freezing web views and falls back cleanly', async () => {
  const vm = require('node:vm');
  const src = fs.readFileSync(path.join(__dirname, '../src/renderer/theme-wallpaper.js'), 'utf8');
  const turnStart = src.indexOf('const PANVO_THEME_TURN=');
  const turnEnd = src.indexOf('\nconst PANVO_THEME_PALETTE=', turnStart);
  assert.ok(turnStart >= 0 && turnEnd > turnStart, 'PANVO_THEME_TURN found');
  const turnCtx = vm.createContext({});
  vm.runInContext(src.slice(turnStart, turnEnd) + '\nthis.__turn = PANVO_THEME_TURN;', turnCtx);
  const turn = turnCtx.__turn;
  const totalMs = turn.gather + turn.run;
  assert.equal(turn.gather, 220, 'gather duration tuned to 220ms');
  assert.equal(turn.run, 950, 'run duration tuned to 950ms');
  assert.ok(totalMs >= 1150 && totalMs <= 1350, `theme sweep total duration (${totalMs}ms) should be within 1.15–1.35s`);

  const fnStart = src.indexOf('function applyThemeWithSweep(');
  const fnEnd = src.indexOf('\nfunction initAppTopbar(', fnStart);
  assert.ok(fnStart > 0 && fnEnd > fnStart, 'applyThemeWithSweep found');
  const fnBody = src.slice(fnStart, fnEnd);
  assert.ok(!fnBody.includes('api.capture('), 'applyThemeWithSweep must not capture static thumbnails of foreground web views');
  assert.ok(!fnBody.includes('_sweepFrozen=true'), 'applyThemeWithSweep must not freeze foreground WebContentsViews');
  assert.ok(fnBody.includes('const onInput=()=>finish();'), 'user input during sweep immediately finishes and cleans up');

  const makeHarness = ({ overlayResult = { ok: true }, hasLocalGl = true } = {}) => {
    let appliedDark = null;
    let onFrozenCalled = 0;
    let canvasAppended = false;
    let canvasRemoved = false;
    let playCalls = [];
    let stopCalls = 0;
    const listeners = new Map();
    const webWin = { id: 42, kind: 'web', minimized: false, closing: false, frozen: false, _sweepFrozen: false, el: { isConnected: true, querySelector: () => null } };
    const fakeCanvas = {
      isConnected: false,
      style: {},
      width: 0,
      height: 0,
      remove() { this.isConnected = false; canvasRemoved = true; },
    };
    const noop = () => {};
    const fakeGl = {
      COLOR_BUFFER_BIT: 16384,
      TRIANGLE_STRIP: 5,
      viewport: noop,
      uniform1f: noop,
      uniform2f: noop,
      uniform3f: noop,
      clearColor: noop,
      clear: noop,
      drawArrays: noop,
    };
    const ctx = vm.createContext({
      PANVO_THEME_TURN: turn,
      PANVO_THEME_PALETTE: { dark: { a: [0, 0, 0], b: [0, 0, 0], c: [0, 0, 0], d: [0, 0, 0] }, light: { a: [0, 0, 0], b: [0, 0, 0], c: [0, 0, 0], d: [0, 0, 0] } },
      themeSweepLockUntil: 0,
      panvoSweepPlaying: false,
      panvoSweepAbort: null,
      innerWidth: 1280,
      innerHeight: 800,
      devicePixelRatio: 1,
      Date,
      Math,
      Promise,
      performance: { now: () => 100 },
      matchMedia: () => ({ matches: false }),
      $: () => null,
      api: {
        playThemeSweep: (p) => { playCalls.push(p); return Promise.resolve(overlayResult); },
        stopThemeSweep: () => { stopCalls++; },
      },
      document: {
        hidden: false,
        body: {
          classList: { contains: () => false },
          appendChild: (el) => { el.isConnected = true; canvasAppended = true; },
        },
        documentElement: { setAttribute: noop, removeAttribute: noop },
      },
      windows: new Map([['w1', webWin]]),
      panvoSweepBandOf: () => (hasLocalGl ? { canvas: fakeCanvas, gl: fakeGl, at: {}, hue: 0.1, born: 0 } : null),
      panvoSweepVeil: () => null,
      applyTheme: d => { appliedDark = d; },
      layoutViews: noop,
      clearWinThumb: noop,
      requestAnimationFrame: () => 7,
      cancelAnimationFrame: noop,
      addEventListener: (t, fn) => listeners.set(t, fn),
      removeEventListener: (t) => listeners.delete(t),
    });
    vm.runInContext(fnBody, ctx);
    return {
      ctx,
      webWin,
      listeners,
      state: () => ({ appliedDark, onFrozenCalled, canvasAppended, canvasRemoved, playCalls, stopCalls }),
      onFrozen: () => { onFrozenCalled++; },
    };
  };

  // 1. Primary path: uses top-level overlay view without appending local canvas or freezing web view
  const h1 = makeHarness({ overlayResult: { ok: true }, hasLocalGl: true });
  h1.ctx.applyThemeWithSweep(true, null, true, h1.onFrozen);
  await Promise.resolve();
  assert.equal(h1.state().onFrozenCalled, 0, 'onFrozen waits for sweep wave rather than snapping web page at t=0');
  assert.equal(h1.webWin._sweepFrozen, false, 'foreground web window is never sweep-frozen');
  assert.equal(h1.state().playCalls.length, 1, 'invokes top-level api.playThemeSweep');
  assert.equal(h1.state().playCalls[0].dark, true);
  assert.equal(h1.state().canvasAppended, false, 'does not append local canvas when overlay succeeds');
  assert.ok(h1.listeners.has('pointerdown'), 'pointerdown listener registered immediately');
  h1.listeners.get('pointerdown')();
  assert.equal(h1.state().onFrozenCalled, 1, 'input interruption guarantees onFrozen / native theme sync still runs');
  assert.equal(h1.state().appliedDark, true, 'input interruption still guarantees theme is applied');
  assert.equal(h1.state().stopCalls, 1, 'input interruption calls api.stopThemeSweep');

  // 2. Fallback path A: overlay unready ({ ok: false }) falls back smoothly to local WebGL canvas
  const h2 = makeHarness({ overlayResult: { ok: false }, hasLocalGl: true });
  h2.ctx.applyThemeWithSweep(true, null, true, h2.onFrozen);
  await new Promise(r => setImmediate(r));
  assert.equal(h2.state().canvasAppended, true, 'falls back to local canvas when overlay returns ok:false');
  h2.listeners.get('pointerdown')();
  assert.equal(h2.state().canvasRemoved, true, 'cleanup removes fallback canvas');

  // 3. Fallback path B: overlay unready AND WebGL unavailable finishes cleanly without error
  const h3 = makeHarness({ overlayResult: { ok: false }, hasLocalGl: false });
  h3.ctx.applyThemeWithSweep(true, null, true, h3.onFrozen);
  await new Promise(r => setImmediate(r));
  assert.equal(h3.state().appliedDark, true, 'applies theme cleanly when neither overlay nor WebGL is available');
});

test('app: pushSwitcherView / resolveSwitcherWebIcon prioritizes Desktop/Dock resolved icon and surface bg over raw pill favicon', () => {
  const vm = require('node:vm');
  const src = fs.readFileSync(path.join(__dirname, '../src/renderer/app.js'), 'utf8');
  const start = src.indexOf('let winSwOpen=false');
  const end = src.indexOf('\nfunction stepWinSwitcher(', start);
  assert.ok(start > 0 && end > start, 'pushSwitcherView block found in app.js');

  const siteKeyOf = u => {
    try { return new URL(u).hostname.replace(/^www\./, ''); } catch { return ''; }
  };
  const douyinHome = HTTPS + 'www.douyin.local/';
  const douyinPage = HTTPS + 'www.douyin.local/user/12345';
  const rawFavicon = HTTPS + 'www.douyin.local/favicon.ico';
  const customWhiteIcon = 'data:image/png;base64,DOUYIN_WHITE_CUSTOM';
  const dockDomIcon = 'data:image/png;base64,DOCK_TILE_ICON';
  const pillFavIcon = 'data:image/png;base64,PILL_RAW_FAV';

  let lastPayload = null;
  const iconResolved = new Map([
    [douyinHome, { src: customWhiteIcon, mode: 'cover', surface: 'full', bg: '#ffffff' }],
    [HTTPS + 'dark.example.local/', { src: 'data:image/png;base64,DARK_ICON', mode: 'contain', surface: 'dark' }],
    [HTTPS + 'tinted.example.local/', { src: 'data:image/png;base64,TINTED_ICON', mode: 'contain', surface: 'tinted', hue: 210 }],
  ]);

  const dockTileEl = {
    classList: { contains: c => c === 'surf-full' },
    style: { background: '#ffffff', getPropertyValue: () => '' },
    querySelector: () => ({ getAttribute: () => dockDomIcon, src: dockDomIcon, complete: true, naturalWidth: 64, classList: { contains: c => c === 'cover' } }),
  };

  const ctx = vm.createContext({
    document: {
      body: { classList: { contains: () => false } },
      querySelectorAll: sel => {
        if (sel === '#dock .dockitem[data-url]') {
          return [{ dataset: { url: HTTPS + 'dockonly.example.local/' }, querySelector: () => dockTileEl }];
        }
        return [];
      },
    },
    location: { href: HTTPS + 'app.local/index.html' },
    URL,
    SYSTEM: {},
    SYS_TILE: {},
    iconResolved,
    siteKeyOf,
    winAppKeyOf: w => siteKeyOf(w?.dockUrl || w?.url || ''),
    findBookmarkForUrl: (u) => (siteKeyOf(u) === 'douyin.local' ? { id: 'bm_dy', url: douyinHome } : null),
    winState: [
      { id: 1, url: douyinPage, favicon: rawFavicon },
      { id: 2, url: HTTPS + 'dark.example.local/a', favicon: '' },
      { id: 3, url: HTTPS + 'tinted.example.local/a', favicon: '' },
      { id: 4, url: HTTPS + 'dockonly.example.local/page', favicon: rawFavicon },
      { id: 5, url: HTTPS + 'pillonly.example.local/page', favicon: rawFavicon },
      { id: 6, url: HTTPS + 'stateonly.example.local/page', favicon: rawFavicon },
    ],
    windows: new Map([
      ['w1', {
        id: 1, title: '抖音', url: douyinPage, dockUrl: douyinHome,
        el: { querySelector: sel => sel.includes('img') ? { src: rawFavicon, complete: true, naturalWidth: 32, classList: { contains: () => false } } : null },
      }],
      ['w2', { id: 2, title: 'DarkSite', url: HTTPS + 'dark.example.local/a', dockUrl: HTTPS + 'dark.example.local/', el: null }],
      ['w3', { id: 3, title: 'TintedSite', url: HTTPS + 'tinted.example.local/a', dockUrl: HTTPS + 'tinted.example.local/', el: null }],
      ['w4', { id: 4, title: 'DockOnly', url: HTTPS + 'dockonly.example.local/page', dockUrl: HTTPS + 'dockonly.example.local/', el: null }],
      ['w5', {
        id: 5, title: 'PillOnly', url: HTTPS + 'pillonly.example.local/page',
        el: {
          querySelector: sel => sel === '.sitepill .pill-ic'
            ? null
            : { src: pillFavIcon, complete: true, naturalWidth: 32, classList: { contains: () => false } },
        },
      }],
      ['w6', { id: 6, title: 'StateOnly', url: HTTPS + 'stateonly.example.local/page', el: null }],
    ]),
    api: { showSwitcher: p => { lastPayload = p; } },
  });
  vm.runInContext(src.slice(start, end) + '\nwinSwKeys = ["w1","w2","w3","w4","w5","w6"]; winSwIdx = 0; pushSwitcherView();', ctx);

  assert.ok(lastPayload && Array.isArray(lastPayload.items), 'pushSwitcherView sent items');
  const [dy, darkIt, tintIt, dockIt, pillIt, stateIt] = lastPayload.items;

  assert.equal(dy.icon, customWhiteIcon);
  assert.equal(dy.cover, true);
  assert.equal(dy.bg, '#ffffff');

  assert.equal(darkIt.cover, false);
  assert.equal(darkIt.bg, 'linear-gradient(180deg,#343438 0%,#1a1a1d 100%)');
  assert.equal(tintIt.cover, false);
  assert.equal(tintIt.bg, 'linear-gradient(180deg,hsl(210 44% 99%) 0%,hsl(210 32% 93.5%) 100%)');

  assert.equal(dockIt.icon, dockDomIcon);
  assert.equal(dockIt.cover, true);
  assert.equal(dockIt.bg, '#ffffff');

  assert.equal(pillIt.icon, pillFavIcon);
  assert.equal(pillIt.cover, false);
  assert.equal(pillIt.bg, '#fff');

  assert.equal(stateIt.icon, rawFavicon);
  assert.equal(stateIt.cover, false);
  assert.equal(stateIt.bg, '#fff');
});

test('downloads, icons, built-in window clip-path, trash multi-select, and draft-first release regressions', () => {
  const hdSrc = fs.readFileSync(path.join(__dirname, '../src/renderer/history-downloads.js'), 'utf8');
  assert.ok(!hdSrc.includes('items.push(null)'), 'buildDlMenuItems never pushes null separators');
  assert.ok(hdSrc.includes("if(items.length)items.push('-')"), 'buildDlMenuItems uses string dash separator');
  assert.ok(hdSrc.includes('class="ha-del-site"'), 'history site cards use semantic .ha-del-site button');

  const appSrc = fs.readFileSync(path.join(__dirname, '../src/renderer/app.js'), 'utf8');
  assert.ok(appSrc.includes("if(!it||it==='-')"), 'buildCtxList guards against null/falsy separator items');

  const giSrc = fs.readFileSync(path.join(__dirname, '../.gitignore'), 'utf8');
  assert.ok(giSrc.includes('!src/icons/sys/'), '.gitignore keeps built-in system app icons tracked');

  const wdCss = fs.readFileSync(path.join(__dirname, '../src/styles/windows-dock.css'), 'utf8');
  assert.ok(wdCss.includes('.winbody.dom{') && wdCss.includes('isolation:isolate;clip-path:inset(0 round 12px)'), '.winbody.dom clips backdrop-filter corners');
  assert.ok(wdCss.includes('.win.win-fs .winbody{margin:0;border-radius:0;box-shadow:none;clip-path:none}'), 'fullscreen window disables clip-path');

  const saSrc = fs.readFileSync(path.join(__dirname, '../src/renderer/settings-actions.js'), 'utf8');
  assert.ok(saSrc.includes('id="trash-bsel"') && saSrc.includes('id="trash-brestore"') && saSrc.includes('id="trash-bdel"'), 'Trash supports multi-select, batch restore, and batch delete');

  const relYml = fs.readFileSync(path.join(__dirname, '../.github/workflows/release.yml'), 'utf8');
  assert.match(relYml, /uses:\s*softprops\/action-gh-release@v2[\s\S]*?draft:\s*true/, 'release workflow publishes as Draft first');
});

test('windows: _layoutViewsNow keeps stationary web views frozen while another window is dragging or resizing', () => {
  const vm = require('node:vm');
  const winRenSrc = fs.readFileSync(path.join(__dirname, '../src/renderer/windows.js'), 'utf8');
  const start = winRenSrc.indexOf('function _layoutViewsNow(');
  const end = winRenSrc.indexOf('\nfunction rectsOverlap(', start);
  assert.ok(start > 0 && end > start, '_layoutViewsNow found');

  const frozenIds = [];
  const unfrozenIds = [];
  const hiddenIds = [];
  const makeWin = (id, z, rect, extra = {}) => ({
    id,
    kind: 'web',
    minimized: false,
    closing: false,
    _closingPrep: false,
    dragging: false,
    resizing: false,
    animating: false,
    frozen: false,
    tabs: [{ id }],
    el: {
      style: { zIndex: String(z) },
      classList: { contains: () => false },
      getBoundingClientRect: () => rect,
      querySelector: sel => (sel === '.winbody' ? { getBoundingClientRect: () => rect } : null),
    },
    ...extra,
  });

  // Two non-overlapping windows: w1 (z=30) is being dragged with thumb ready, w2 (z=25) is stationary
  const w1 = makeWin(1, 30, { left: 20, top: 60, right: 420, bottom: 560, width: 400, height: 500 }, { dragging: true, _dragThumbReady: true });
  const w2 = makeWin(2, 25, { left: 600, top: 60, right: 1100, bottom: 560, width: 500, height: 500 });
  const ctx = vm.createContext({
    DOCK_SAFE: 88,
    innerHeight: 900,
    Math,
    Map,
    window: {},
    $: () => null,
    document: { querySelector: () => null, querySelectorAll: () => [] },
    windows: new Map([['w1', w1], ['w2', w2]]),
    positionAlertsHost: () => {},
    calcAiPipLayout: () => ({ pips: [], totalRightWidth: 0 }),
    rectsOverlap: (a, b) => a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top,
    rectContains: () => false,
    freezeWin: (w) => { frozenIds.push(w.id); w.frozen = true; },
    unfreezeWin: (w) => { unfrozenIds.push(w.id); w.frozen = false; },
    api: {
      winOrder: () => {},
      winBounds: (id, b) => { if (b === null) hiddenIds.push(id); },
      edgeTarget: () => {},
      setSystemAppActive: () => {},
    },
  });
  vm.runInContext(winRenSrc.slice(start, end) + '\n_layoutViewsNow();', ctx);

  assert.ok(hiddenIds.includes(1), 'dragging window keeps its native WebContentsView hidden while thumb is shown');
  assert.ok(frozenIds.includes(2), 'stationary web window must stay frozen during drag even before rects overlap');
  assert.ok(!unfrozenIds.includes(2), 'stationary web window must NOT be unfrozen mid-drag');

  // Also verify resizeWindow freezes other visible web windows on pointerdown
  const rszStart = winRenSrc.indexOf('function resizeWindow(');
  const rszEnd = winRenSrc.indexOf('\nlet _layoutViewsRaf=0;', rszStart);
  assert.ok(rszStart > 0 && rszEnd > rszStart, 'resizeWindow found');
  assert.ok(winRenSrc.slice(rszStart, rszEnd).includes('freezeWin(o,false)'), 'resizeWindow freezes other web windows with HD snapshots on resize start');
});

test('windows: _layoutViewsNow freezes web views overlapped by open context submenus (.ctx-sub)', () => {
  const vm = require('node:vm');
  const winRenSrc = fs.readFileSync(path.join(__dirname, '../src/renderer/windows.js'), 'utf8');
  const appSrc = fs.readFileSync(path.join(__dirname, '../src/renderer/app.js'), 'utf8');
  const start = winRenSrc.indexOf('function _layoutViewsNow(');
  const end = winRenSrc.indexOf('\nfunction rectsOverlap(', start);
  assert.ok(start > 0 && end > start, '_layoutViewsNow found');

  const frozenIds = [];
  const unfrozenIds = [];
  const webWin = {
    id: 7,
    kind: 'web',
    minimized: false,
    closing: false,
    _closingPrep: false,
    dragging: false,
    resizing: false,
    animating: false,
    frozen: false,
    tabs: [{ id: 7 }],
    el: {
      style: { zIndex: '25' },
      classList: { contains: () => false },
      getBoundingClientRect: () => ({ left: 420, top: 60, right: 1120, bottom: 720, width: 700, height: 660 }),
      querySelector: sel => (sel === '.winbody' ? { getBoundingClientRect: () => ({ left: 420, top: 104, right: 1120, bottom: 720, width: 700, height: 616 }) } : null),
    },
  };

  // Level-1 #ctx.open is on the left desktop (0..220), NOT overlapping webWin (420..1120);
  // Level-2 .ctx-sub opens to the right (224..460), overlapping webWin's left edge.
  const ctxMainEl = { getBoundingClientRect: () => ({ left: 14, top: 120, right: 220, bottom: 420, width: 206, height: 300 }) };
  const ctxSubEl = { getBoundingClientRect: () => ({ left: 224, top: 180, right: 460, bottom: 440, width: 236, height: 260 }) };

  const ctx = vm.createContext({
    DOCK_SAFE: 88,
    innerHeight: 900,
    Math,
    Map,
    window: {},
    $: sel => (sel === '#ctx.open' ? ctxMainEl : null),
    document: {
      querySelector: () => null,
      querySelectorAll: sel => (sel.includes('.ctx-sub') ? [ctxSubEl] : []),
    },
    windows: new Map([['w7', webWin]]),
    positionAlertsHost: () => {},
    calcAiPipLayout: () => ({ pips: [], totalRightWidth: 0 }),
    rectsOverlap: (a, b) => a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top,
    rectContains: () => false,
    freezeWin: (w) => { frozenIds.push(w.id); w.frozen = true; },
    unfreezeWin: (w) => { unfrozenIds.push(w.id); w.frozen = false; },
    api: {
      winOrder: () => {},
      winBounds: () => {},
      edgeTarget: () => {},
      setSystemAppActive: () => {},
    },
  });
  vm.runInContext(winRenSrc.slice(start, end) + '\n_layoutViewsNow();', ctx);

  assert.ok(frozenIds.includes(7), 'web window overlapped only by .ctx-sub must be frozen');
  assert.ok(!unfrozenIds.includes(7), 'web window overlapped by .ctx-sub must not be unfrozen');

  // Verify app.js triggers layoutViews() when opening/closing submenus
  const buildStart = appSrc.indexOf('function buildCtxList(');
  const buildEnd = appSrc.indexOf('\nfunction ctxMenu(', buildStart);
  assert.ok(buildStart > 0 && buildEnd > buildStart, 'buildCtxList found');
  const buildBody = appSrc.slice(buildStart, buildEnd);
  assert.ok(buildBody.includes('if(closed)layoutViews();'), 'closing sibling submenus refreshes view layout');
  assert.ok(buildBody.includes("sub.classList.add('show');layoutViews();"), 'opening submenu refreshes view layout');
  assert.ok(buildBody.includes("sub.classList.remove('show');layoutViews();"), 'closing submenu on pointerleave refreshes view layout');
});

test('windows: Windows fullscreen focus escape, F11/Esc shortcuts, top-edge dwell, hover freeze capture, and HTML5 video exit guard', () => {
  const vm = require('node:vm');
  const cssSrc = fs.readFileSync(path.join(__dirname, '../src/styles/windows-dock.css'), 'utf8');
  const winRenSrc = fs.readFileSync(path.join(__dirname, '../src/renderer/windows.js'), 'utf8');
  const winMainSrc = fs.readFileSync(path.join(__dirname, '../src/main/windows.js'), 'utf8');
  const appSrc = fs.readFileSync(path.join(__dirname, '../src/renderer/app.js'), 'utf8');

  // 1. Fullscreen z-index only elevates the focused fullscreen window so system windows/tray aren't buried
  assert.ok(cssSrc.includes('.win.win-fs.focused{z-index:310!important}'), 'CSS scopes z-index:310 to .win.win-fs.focused');
  assert.ok(!cssSrc.includes('.win.win-fs{position:fixed!important;left:0!important;top:0!important;width:100vw!important;height:100vh!important;border-radius:0!important;z-index:310!important}'), 'unfocused .win.win-fs no longer forces z-index:310');

  // Behavioral check: focusing a non-fullscreen window cleanly exits fullscreen on other windows
  const eqStart = winRenSrc.indexOf('function exitFullscreenQuietly(');
  const fwEnd = winRenSrc.indexOf('\nfunction togglePinWindow(', eqStart);
  assert.ok(eqStart > 0 && fwEnd > eqStart, 'exitFullscreenQuietly and focusWindow found');
  const makeEl = (classes = []) => {
    const set = new Set(classes);
    return {
      style: { left: '0px', top: '0px', width: '100vw', height: '100vh', zIndex: '310' },
      classList: {
        add: (...cs) => cs.forEach(c => set.add(c)),
        remove: (...cs) => cs.forEach(c => set.delete(c)),
        contains: c => set.has(c),
        toggle: (c, f) => (f ? set.add(c) : set.delete(c)),
      },
      querySelector: () => null,
    };
  };
  const fsWin = {
    key: 'w_fs', id: 1, kind: 'web', fullscreen: true, closing: false,
    prev: { left: '100px', top: '80px', width: '960px', height: '640px' },
    el: makeEl(['win', 'win-fs', 'focused']),
  };
  const sysWin = {
    key: 'sys:settings', id: null, kind: 'dom', fullscreen: false, closing: false,
    el: makeEl(['win']),
  };
  let layoutCalls = 0;
  let focusWinArg = null;
  const fwCtx = vm.createContext({
    windows: new Map([['w_fs', fsWin], ['sys:settings', sysWin]]),
    WIN_TOP_MIN: 36,
    DOCK_SAFE: 88,
    innerWidth: 1920,
    innerHeight: 1080,
    _layoutViewsRaf: 0,
    window: {},
    clearTimeout,
    cancelAnimationFrame: () => {},
    closeSearchHistory: () => {},
    closeEngineDropdown: () => {},
    bumpWinZ: (w) => { w.el.style.zIndex = '40'; },
    dismissAiAlertsForWin: () => {},
    _layoutViewsNow: () => { layoutCalls++; },
    api: { focusWin: (id) => { focusWinArg = id; } },
  });
  vm.runInContext(winRenSrc.slice(eqStart, fwEnd) + "\nfocusWindow('sys:settings');", fwCtx);
  assert.equal(fsWin.fullscreen, false, 'fullscreen window exits fullscreen when another window is focused');
  assert.equal(fsWin.el.style.left, '100px', 'exited fullscreen window restores prev.left');
  assert.equal(fsWin.el.style.top, '80px', 'exited fullscreen window restores prev.top');
  assert.equal(fsWin.el.classList.contains('win-fs'), false, 'win-fs class removed on quiet fullscreen exit');
  assert.equal(sysWin.el.classList.contains('focused'), true, 'target system window receives focus');
  assert.equal(layoutCalls, 1, 'focusWindow triggers _layoutViewsNow');
  assert.equal(focusWinArg, 0, 'dom window focus clears native webview focus via api.focusWin(0)');

  // 2. Windows freezeWin captures webpage thumbnail instead of skipping to blank box, and unfreezeWin keeps W.thumb cache
  const freezeStart = winRenSrc.indexOf('function freezeWin(');
  const freezeEnd = winRenSrc.indexOf('\nfunction unfreezeWin(', freezeStart);
  const unfreezeEnd = winRenSrc.indexOf('\nfunction dragWindow(', freezeEnd);
  assert.ok(freezeStart > 0 && freezeEnd > freezeStart && unfreezeEnd > freezeEnd, 'freezeWin and unfreezeWin found');
  const freezeBody = winRenSrc.slice(freezeStart, freezeEnd);
  const unfreezeBody = winRenSrc.slice(freezeEnd, unfreezeEnd);
  assert.ok(!freezeBody.includes("if(api?.platform==='win32'&&!isResize){api.winBounds(W.id,null);return;}"), 'freezeWin no longer skips capture on Windows');
  assert.ok(!unfreezeBody.includes("W.thumb=''"), 'unfreezeWin preserves W.thumb cache for instant popover reuse');

  // 3. F11 & Escape shortcuts for Panvo fullscreen in main + renderer + edgeTarget.fullscreen flag
  assert.ok(winRenSrc.includes('fullscreen:!!Wc.fullscreen'), '_layoutViewsNow forwards fullscreen flag in edgeTarget');
  assert.ok(winMainSrc.includes("ctx.edgeTarget?.fullscreen && ctx.edgeTarget.id === id") && winMainSrc.includes("ctx.win.webContents.send('menu-action', 'exit-fullscreen')"), 'main handleShortcut exits Panvo fullscreen on Escape');
  assert.ok(winMainSrc.includes("k === 'f11'") && winMainSrc.includes("ctx.win.webContents.send('menu-action', 'toggle-fullscreen')"), 'main forwards F11 to toggle-fullscreen');
  assert.ok(appSrc.includes("else if(a==='toggle-fullscreen')") && appSrc.includes("else if(a==='exit-fullscreen')"), 'renderer handles toggle-fullscreen and exit-fullscreen menu actions');
  assert.ok(appSrc.includes("if(!e.shiftKey&&!e.altKey&&!e.ctrlKey&&!e.metaKey&&k==='f11')"), 'renderer keydown handles F11 fullscreen toggle');

  // 4. macOS-style out-above-top trigger (no center handle overlay) + flush slide/fade reveal + Escape exit
  const edgeGuideSrc = fs.readFileSync(path.join(__dirname, '../src/main/win-edge-guide.js'), 'utf8');
  const edgeStart = edgeGuideSrc.indexOf('function startEdgeGuideLoop(');
  assert.ok(edgeStart > 0, 'startEdgeGuideLoop found');
  const edgeBody = edgeGuideSrc.slice(edgeStart, edgeStart + 4200);
  assert.ok(!winMainSrc.includes('focusHandleView'), 'center handle overlay removed');
  const webPreloadSrc = fs.readFileSync(path.join(__dirname, '../src/web-preload.js'), 'utf8');
  assert.ok(edgeGuideSrc.includes('function handleWinTopHover(') && webPreloadSrc.includes('y >= 0 && y <= 10') && edgeBody.includes('y <= wr.y + 1 && y >= wr.y - 16'), 'Windows uses web-preload ~10px top cursor band while macOS triggers out above top edge');
  assert.ok(edgeBody.includes('const dwellMs = 70;'), 'reveal dwell is snappy (70ms)');
  assert.ok(appSrc.includes('animateFocusBar(W,!!show);') && winRenSrc.includes('function animateFocusBar(W,show){'), 'focus-reveal drives titlebar and WebContentsView y synchronously via rAF without freezing');
  assert.ok(winMainSrc.includes("ctx.edgeTarget?.focusMode && ctx.edgeTarget.id === id") && winMainSrc.includes("ctx.win.webContents.send('menu-action', 'exit-focus-mode')"), 'Escape exits focus mode from webview on both macOS and Windows');
  assert.ok(appSrc.includes("else if(a==='exit-focus-mode')"), 'renderer handles exit-focus-mode menu action');

  // 4b. Windows fullscreen removes WebContentsView border radius, macOS hides native traffic lights only outside OS fullscreen, and adaptive tint floating titlebar stays readable
  const ipcWinSrc = fs.readFileSync(path.join(__dirname, '../src/main/ipc-windows.js'), 'utf8');
  const dockCssSrc = fs.readFileSync(path.join(__dirname, '../src/styles/windows-dock.css'), 'utf8');
  assert.ok(winRenSrc.includes('fullscreen:!!W.fullscreen'), 'layoutViews forwards fullscreen flag in win:bounds');
  assert.ok(ipcWinSrc.includes('const nextRadius = b.fullscreen ? 0 : (t.aiPip ? 11 : 12);'), 'win:bounds clears WebContentsView border radius in fullscreen');
  assert.ok(winMainSrc.includes('const shouldShow = osFs ? true : (!ctx._winFsActive && !ctx.htmlFsId);') && winMainSrc.includes('ctx.win.setWindowButtonVisibility(shouldShow)') && winRenSrc.includes('api.setWinFullscreenActive?.('), 'macOS native traffic lights stay enabled in OS fullscreen and hide only during windowed win-fs');
  assert.ok(dockCssSrc.includes('.win.has-page-tint.win-tint-dark.focus-mode .titlebar') && dockCssSrc.includes('body.dark .win.has-page-tint.win-tint-light.focus-mode .titlebar'), 'adaptive page tint floating titlebar preserves text contrast');

  // 5. HTML5 video fullscreen exit avoids white flash & redundant relayout fight
  const exitFsStart = winMainSrc.indexOf('function exitHtmlFullscreen(');
  assert.ok(exitFsStart > 0, 'exitHtmlFullscreen found');
  const exitFsBody = winMainSrc.slice(exitFsStart, exitFsStart + 3500);
  const sendIdx = exitFsBody.indexOf("ctx.sendMain('html-fullscreen', { id: targetId, full: false, leavingWinFs: !!leavingWinFs })");
  const setFsIdx = exitFsBody.indexOf('ctx.win.setFullScreen(false)');
  assert.ok(sendIdx > 0 && setFsIdx > sendIdx, 'exitHtmlFullscreen notifies renderer before calling setFullScreen(false)');
  assert.ok(exitFsBody.includes('if (leavingWinFs) {'), 'exitHtmlFullscreen separates native fullscreen exit from normal relayout');
  assert.ok(appSrc.includes('let htmlFsExitGuardUntil=0,htmlFsRelayoutT=null;') && appSrc.includes('htmlFsExitGuardUntil=Date.now()+700;'), 'renderer arms 700ms htmlFsExitGuardUntil on video fullscreen exit');
  assert.ok(appSrc.includes("const inHtmlFs=[...windows.values()].some(w=>w.el?.classList?.contains('html-fs'))||Date.now()<htmlFsExitGuardUntil;"), 'onAppResize skips body.resizing & viewsHidden(true) during video fullscreen exit transition');
});

test('windows: HTML5 video fullscreen exit snaps titlebar synchronously and Escape exits deterministically from any view', () => {
  const cssSrc = fs.readFileSync(path.join(__dirname, '../src/styles/windows-dock.css'), 'utf8');
  const appSrc = fs.readFileSync(path.join(__dirname, '../src/renderer/app.js'), 'utf8');
  const winMainSrc = fs.readFileSync(path.join(__dirname, '../src/main/windows.js'), 'utf8');
  const mainSrc = fs.readFileSync(path.join(__dirname, '../src/main.js'), 'utf8');

  // 1. Titlebar snaps synchronously to 44px on video fullscreen exit so WebContentsView never covers it
  assert.ok(cssSrc.includes('.win.html-fs .titlebar{height:0;opacity:0;overflow:hidden;pointer-events:none;transition:none!important}'), 'html-fs disables titlebar transition');
  assert.ok(cssSrc.includes('.win.html-fs-snap .titlebar{transition:none!important}'), 'html-fs-snap disables 280ms height transition when restoring titlebar');
  assert.ok(appSrc.includes("w.el.classList.add('html-fs-snap');") && appSrc.includes('void el.offsetHeight;'), 'onHtmlFullscreen forces synchronous reflow before layoutViews');
  assert.ok(appSrc.includes('htmlFsRelayoutT=setTimeout(()=>layoutViews(),320);'), 'onHtmlFullscreen schedules post-animation relayout');

  // 2. Escape exits HTML5 video fullscreen deterministically from both webpage views and main shell
  assert.ok(winMainSrc.includes("return act(() => exitHtmlFullscreen(ctx.htmlFsId, { exitDom: true, reason: 'escape-key' }));"), 'handleShortcut exits HTML5 fullscreen directly on Escape');
  assert.ok(winMainSrc.includes("if (ctx.htmlFsId && k === 'escape' && !input.shift && !input.alt && !input.meta && !input.control) { e.preventDefault(); exitHtmlFullscreen(ctx.htmlFsId, { exitDom: true, reason: 'escape-key' }); return; }"), 'main shell before-input-event exits HTML5 fullscreen directly on Escape');
  assert.ok(winMainSrc.includes("ctx.sendMain('html-fullscreen', { id: ctx.focusedId || 0, full: false, leavingWinFs: false });"), 'leave-full-screen fallback clears any lingering html-fs state');

  // 3. exitHtmlFsInView traverses subframes and handles webkit video fullscreen
  assert.ok(mainSrc.includes('wc.mainFrame?.framesInSubtree') && mainSrc.includes('webkitExitFullscreen'), 'exitHtmlFsInView exits fullscreen across subframes and video elements');
});

test('multi-tab AI window keeps black HUD pill on active tab across switches and new tabs', () => {
  const winJs = fs.readFileSync(path.join(__dirname, '..', 'src', 'renderer', 'windows.js'), 'utf8');
  const ipcWinJs = fs.readFileSync(path.join(__dirname, '..', 'src', 'main', 'ipc-windows.js'), 'utf8');
  const pillJs = fs.readFileSync(path.join(__dirname, '..', 'src', 'main', 'ai-hud-pill.js'), 'utf8');

  assert.match(winJs, /unfreezeWin\(W,\{[^}]*aiPip:!!W\.aiPip/);
  assert.match(winJs, /function switchWinTab[\s\S]*?if\(W\.aiManaged\)api\.mcpSetMode\?\.\(tabId,W\.aiPip\?'pip':'normal'\)/);
  assert.match(winJs, /function addTabToWindow[\s\S]*?parentAiWinId:W\.id/);
  assert.match(ipcWinJs, /opts\?\.parentAiWinId/);
  assert.match(ipcWinJs, /const pipModeChanged = typeof b\.aiPip === 'boolean' && t\.aiPip !== b\.aiPip;/);
  assert.match(ipcWinJs, /if \(!ctx\.hasAiHudPillState\?\.\(id\)\) syncMuseHudOnLoad\(ctx, t\);/);
  assert.match(pillJs, /function hasAiHudPillState\(winId\)/);
  const appJs = fs.readFileSync(path.join(__dirname, '..', 'src', 'renderer', 'app.js'), 'utf8');
  assert.match(appJs, /if\(d\.type==='ai-pip-frame'\)[\s\S]*?if\(W\.id===d\.winId&&typeof updateAiPipPreview==='function'\)/);
});


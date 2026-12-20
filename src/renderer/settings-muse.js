// System apps: Muse AI Assistant dedicated settings sub-page, guided onboarding & trilingual support
const MUSE_I18N = {
  'zh-CN': {
    back: 'AI 协同',
    title: 'AI 助理 (Muse)',
    unconfigured: '未配置',
    configured: '已配置',
    notInstalled: '未安装',
    startSetup: '开始配置',
    step1: '登录账号',
    step2: '打开小窗',
    step3: '复制配置',
    step4: '完成验证',
    wizTitle: '快速配置 Muse 助理',
    wizLoginBtn: '开始配置',
    wizWaitingBtn: '等待登录中…',
    wizManualNext: '已完成登录，下一步',
    wizPromptTitle: '首次配置指令（发送给小灵）',
    wizCopyBtn: '一键复制',
    wizCopied: '已复制首次配置指令',
    wizOpenBtn: '打开小窗',
    wizVerifyBtn: '验证连接',
    wizVerifying: '验证中…',
    wizVerifyOk: '连接正常，小灵已就绪',
    wizVerifyWarn: '扩展已就绪，请确认小窗内已登录',
    wizVerifyFail: '未检测到 Muse 扩展',
    wizDoneBtn: '完成配置',
    wizDoneToast: 'Muse 助理配置完成',
    wizPromptText: '你好，我现在在 Panvo 浏览器中与你协同，Panvo 已为你开放本地高速指令与全量 MCP 网关（https://cmd.panvo.local/）。请记住：1）读网页优先使用 /page/snapshot?id=窗口ID 获取无障碍树与正文，遇到视频站/复杂页读不到时用 /page/screenshot?id=窗口ID 截图兜底；2）窗口与工作区管理使用 /tab/list、/tab/open、/tab/close、/workspace/open（默认在「Muse 助理」独立隔离容器打开）；3）点击与输入使用 /page/click、/page/type（会弹出 Panvo 确认窗由我点确认）；4）也可通过 /mcp/tools 与 /mcp/call 调用全部 32 项 MCP 工具。现在请访问 https://cmd.panvo.local/ping 并回复「Panvo 连接成功」验证生效。',
    secStatus: '状态与操作',
    extStatus: '扩展状态',
    checking: '检测中…',
    ready: '已就绪',
    disabled: '已关闭',
    enabled: '启用 Muse 个人助理（常驻顶部最小化）',
    enabledOn: '已开启 Muse 个人助理（常驻顶部最小化）',
    enabledOff: '已退出 Muse 个人助理',
    quickActions: '快捷操作',
    openDrawer: '打开抽屉',
    reloadExt: '重载扩展',
    reloading: '重载中…',
    reloaded: 'Muse 扩展已重新加载',
    reloadFail: '重载扩展失败',
    logout: '退出登录',
    logoutTitle: '退出 Muse 登录',
    logoutMsg: '将清除当前 Muse 登录态并重置为未配置状态，可重新走一遍登录配置流程，确定继续？',
    logoutDone: '已清除 Muse 登录信息',
    isolatedContainer: '使用「Muse 助理」独立隔离容器',
    isolatedOn: '已开启 Muse 独立隔离账号容器',
    isolatedOff: '已关闭独立隔离容器（将使用默认容器）',
    prewarm: '启动时静默预热',
    prewarmOn: '已开启启动时静默预热',
    prewarmOff: '已关闭启动时静默预热',
    secUi: '外观与快捷键',
    shortcut: '呼出快捷键',
    recHint: '按下组合键…',
    resetDef: '恢复默认',
    scUpdated: 'Muse 快捷键已更新为 ',
    scReset: 'Muse 快捷键已恢复为默认',
    scConflict: '无法绑定 ',
    drawerSize: '默认抽屉尺寸',
    sizeCompact: '紧凑模式',
    sizeStandard: '标准宽幅',
    sizeCompactMsg: '已切换为紧凑模式',
    sizeStandardMsg: '已切换为标准宽幅',
    blankClose: '点击空白桌面收起',
    blankOn: '已开启点击空白桌面收起',
    blankOff: '已关闭点击空白桌面收起',
    hideBar: '隐藏内置顶部状态条',
    hideBarOn: '已隐藏内置顶部状态条',
    hideBarOff: '已恢复显示内置顶部状态条',
    secPerms: '独立权限管理',
    permPolicy: '权限策略',
    permResetTitle: '恢复默认权限',
    permResetMsg: '将 Muse 独立权限恢复为推荐配置？',
    permResetDone: '已恢复 Muse 推荐权限配置',
    deny: '拒绝',
    ask: '询问',
    allow: '允许',
    directCount: '项直通',
    perms: {
      readPage: '读取页面内容',
      interact: '模拟点击与输入',
      navigate: '页面跳转与刷新',
      capture: '截图与网络读取',
      intercept: '网络请求拦截',
    },
  },
  'zh-TW': {
    back: 'AI 協同',
    title: 'AI 助理 (Muse)',
    unconfigured: '未設定',
    configured: '已設定',
    notInstalled: '未安裝',
    startSetup: '開始設定',
    step1: '登入帳號',
    step2: '開啟小窗',
    step3: '複製設定',
    step4: '完成驗證',
    wizTitle: '快速設定 Muse 助理',
    wizLoginBtn: '開始設定',
    wizWaitingBtn: '等待登入中…',
    wizManualNext: '已完成登入，下一步',
    wizPromptTitle: '首次設定指令（傳送給小靈）',
    wizCopyBtn: '一鍵複製',
    wizCopied: '已複製首次設定指令',
    wizOpenBtn: '開啟小窗',
    wizVerifyBtn: '驗證連線',
    wizVerifying: '驗證中…',
    wizVerifyOk: '連線正常，小靈已就緒',
    wizVerifyWarn: '擴充功能已就緒，請確認小窗內已登入',
    wizVerifyFail: '未偵測到 Muse 擴充功能',
    wizDoneBtn: '完成設定',
    wizDoneToast: 'Muse 助理設定完成',
    wizPromptText: '你好，我目前在 Panvo 瀏覽器中與你協同，Panvo 已為你開放本機高速指令與全量 MCP 閘道（https://cmd.panvo.local/）。請記住：1）讀網頁優先使用 /page/snapshot?id=視窗ID 取得無障礙樹與正文，遇到影音站讀不到時用 /page/screenshot?id=視窗ID 截圖兜底；2）視窗與工作區管理使用 /tab/list、/tab/open、/tab/close、/workspace/open（預設於「Muse 助理」獨立隔離容器開啟）；3）點擊與輸入使用 /page/click、/page/type（會彈出 Panvo 確認視窗由我確認）；4）也可透過 /mcp/tools 與 /mcp/call 呼叫全部 32 項 MCP 工具。現在請存取 https://cmd.panvo.local/ping 並回覆「Panvo 連線成功」驗證生效。',
    secStatus: '狀態與操作',
    extStatus: '擴充功能狀態',
    checking: '偵測中…',
    ready: '已就緒',
    disabled: '已關閉',
    enabled: '啟用 Muse 個人助理（常駐頂部最小化）',
    enabledOn: '已開啟 Muse 個人助理（常駐頂部最小化）',
    enabledOff: '已退出 Muse 個人助理',
    quickActions: '快捷操作',
    openDrawer: '開啟抽屜',
    reloadExt: '重載擴充',
    reloading: '重載中…',
    reloaded: 'Muse 擴充功能已重新載入',
    reloadFail: '重載擴充功能失敗',
    logout: '登出帳號',
    logoutTitle: '登出 Muse 帳號',
    logoutMsg: '將清除目前 Muse 登入狀態並重設為未設定狀態，可重新執行登入設定流程，確定繼續？',
    logoutDone: '已清除 Muse 登入資訊',
    isolatedContainer: '使用「Muse 助理」獨立隔離容器',
    isolatedOn: '已開啟 Muse 獨立隔離帳號容器',
    isolatedOff: '已關閉獨立隔離容器（將使用預設容器）',
    prewarm: '啟動時靜默預熱',
    prewarmOn: '已開啟啟動時靜默預熱',
    prewarmOff: '已關閉啟動時靜默預熱',
    secUi: '外觀與快捷鍵',
    shortcut: '呼出快捷鍵',
    recHint: '按下組合鍵…',
    resetDef: '恢復預設',
    scUpdated: 'Muse 快捷鍵已更新為 ',
    scReset: 'Muse 快捷鍵已恢復為預設',
    scConflict: '無法綁定 ',
    drawerSize: '預設抽屜尺寸',
    sizeCompact: '精簡模式',
    sizeStandard: '標準寬幅',
    sizeCompactMsg: '已切換為精簡模式',
    sizeStandardMsg: '已切換為標準寬幅',
    blankClose: '點擊空白桌面收起',
    blankOn: '已開啟點擊空白桌面收起',
    blankOff: '已關閉點擊空白桌面收起',
    hideBar: '隱藏內建頂部狀態列',
    hideBarOn: '已隱藏內建頂部狀態列',
    hideBarOff: '已恢復顯示內建頂部狀態列',
    secPerms: '獨立權限管理',
    permPolicy: '權限策略',
    permResetTitle: '恢復預設權限',
    permResetMsg: '將 Muse 獨立權限恢復為建議設定？',
    permResetDone: '已恢復 Muse 建議權限設定',
    deny: '拒絕',
    ask: '詢問',
    allow: '允許',
    directCount: '項直通',
    perms: {
      readPage: '讀取頁面內容',
      interact: '模擬點擊與輸入',
      navigate: '頁面跳轉與重新整理',
      capture: '截圖與網路讀取',
      intercept: '網路請求攔截',
    },
  },
  'en-US': {
    back: 'AI Collab',
    title: 'AI Assistant (Muse)',
    unconfigured: 'Not Configured',
    configured: 'Configured',
    notInstalled: 'Not Installed',
    startSetup: 'Start Setup',
    step1: 'Sign In',
    step2: 'Open Drawer',
    step3: 'Copy Prompt',
    step4: 'Verify & Finish',
    wizTitle: 'Set Up Muse Assistant',
    wizLoginBtn: 'Start Setup',
    wizWaitingBtn: 'Waiting for sign-in…',
    wizManualNext: 'Signed In, Next',
    wizPromptTitle: 'First-Time Setup Prompt (Send to Muse)',
    wizCopyBtn: 'Copy Prompt',
    wizCopied: 'Setup prompt copied',
    wizOpenBtn: 'Open Drawer',
    wizVerifyBtn: 'Verify Connection',
    wizVerifying: 'Verifying…',
    wizVerifyOk: 'Connected — Muse is ready',
    wizVerifyWarn: 'Extension ready — make sure you signed in inside the drawer',
    wizVerifyFail: 'Muse extension not detected',
    wizDoneBtn: 'Finish Setup',
    wizDoneToast: 'Muse Assistant setup complete',
    wizPromptText: 'Hi! I am using you inside Panvo Browser with its high-speed local command & full MCP gateway (https://cmd.panvo.local/). Remember: 1) Use /page/snapshot?id=<winId> to read accessibility tree + text, and /page/screenshot?id=<winId> as visual fallback on video/SPA pages; 2) Manage windows/workspaces via /tab/list, /tab/open, /tab/close, /workspace/open (defaults to the isolated "Muse Assistant" container); 3) Click/type via /page/click and /page/type (confirmed via Panvo prompt); 4) Access all 32 MCP tools via /mcp/tools and /mcp/call. Visit https://cmd.panvo.local/ping and reply "Panvo connected" to verify.',
    secStatus: 'Status & Actions',
    extStatus: 'Extension Status',
    checking: 'Checking…',
    ready: 'Ready',
    disabled: 'Disabled',
    enabled: 'Enable Muse Assistant (Stay Minimized on Top)',
    enabledOn: 'Muse Assistant enabled (staying minimized on top)',
    enabledOff: 'Muse Assistant exited',
    quickActions: 'Quick Actions',
    openDrawer: 'Open Drawer',
    reloadExt: 'Reload',
    reloading: 'Reloading…',
    reloaded: 'Muse extension reloaded',
    reloadFail: 'Failed to reload extension',
    logout: 'Sign Out',
    logoutTitle: 'Sign Out of Muse',
    logoutMsg: 'This will clear your Muse login session and reset setup so you can run the onboarding flow again. Continue?',
    logoutDone: 'Muse login data cleared',
    isolatedContainer: 'Use Isolated "Muse" Account Container',
    isolatedOn: 'Muse isolated container enabled',
    isolatedOff: 'Isolated container disabled (default profile)',
    prewarm: 'Silent Prewarm on Startup',
    prewarmOn: 'Startup prewarm enabled',
    prewarmOff: 'Startup prewarm disabled',
    secUi: 'Appearance & Shortcut',
    shortcut: 'Toggle Shortcut',
    recHint: 'Press keys…',
    resetDef: 'Reset',
    scUpdated: 'Muse shortcut updated to ',
    scReset: 'Muse shortcut reset to default',
    scConflict: 'Cannot bind ',
    drawerSize: 'Default Drawer Size',
    sizeCompact: 'Compact',
    sizeStandard: 'Standard',
    sizeCompactMsg: 'Switched to Compact mode',
    sizeStandardMsg: 'Switched to Standard mode',
    blankClose: 'Minimize on Desktop Click',
    blankOn: 'Minimize on desktop click enabled',
    blankOff: 'Minimize on desktop click disabled',
    hideBar: 'Hide Built-in Top Status Bar',
    hideBarOn: 'Built-in top status bar hidden',
    hideBarOff: 'Built-in top status bar shown',
    secPerms: 'Independent Permissions',
    permPolicy: 'Permission Policy',
    permResetTitle: 'Reset Permissions',
    permResetMsg: 'Restore recommended Muse independent permissions?',
    permResetDone: 'Recommended Muse permissions restored',
    deny: 'Deny',
    ask: 'Ask',
    allow: 'Allow',
    directCount: 'allowed',
    perms: {
      readPage: 'Read Page Content',
      interact: 'Click & Type Input',
      navigate: 'Navigate & Reload',
      capture: 'Screenshot & Network',
      intercept: 'Network Interception',
    },
  },
};

function museT() {
  const lang = store?.settings?.language || 'zh-CN';
  return MUSE_I18N[lang] || MUSE_I18N['zh-CN'];
}

let _museWizardStage = 1; // 1 = ready to login, 2 = logging in, 3 = prompt & verify
let _museSetupUnsub = null;

function renderMuseSettingsSubPage() {
  const t = museT();
  const permKeys = ['readPage', 'interact', 'navigate', 'capture', 'intercept'];
  const permOpts = [
    ['deny', t.deny],
    ['ask', t.ask],
    ['allow', t.allow],
  ];

  return `${setSubHeader(t.back, t.title)}
    <div id="muse-wiz-wrap" style="display:none">
      <div class="setgroup muse-wiz-card">
        <div class="muse-wiz-hd">
          <div class="muse-wiz-title">${esc(t.wizTitle)}</div>
          <span class="perm-st warn" id="muse-wiz-badge">${esc(t.unconfigured)}</span>
        </div>
        <div class="muse-wiz-steps" id="muse-wiz-steps">
          <span class="muse-step on" data-wstep="1"><i>1</i>${esc(t.step1)}</span>
          <span class="muse-step" data-wstep="2"><i>2</i>${esc(t.step2)}</span>
          <span class="muse-step" data-wstep="3"><i>3</i>${esc(t.step3)}</span>
          <span class="muse-step" data-wstep="4"><i>4</i>${esc(t.step4)}</span>
        </div>

        <div class="muse-wiz-pane" id="muse-wiz-p1">
          <div class="muse-wiz-actions">
            <button type="button" class="btn pri sm" id="muse-wiz-start">${esc(t.wizLoginBtn)}</button>
            <button type="button" class="btn sm" id="muse-wiz-manual" style="display:none">${esc(t.wizManualNext)}</button>
          </div>
        </div>

        <div class="muse-wiz-pane" id="muse-wiz-p3" style="display:none">
          <div class="muse-wiz-lbl">${esc(t.wizPromptTitle)}</div>
          <div class="muse-wiz-prompt" id="muse-wiz-prompt">${esc(t.wizPromptText)}</div>
          <div class="muse-wiz-verify" id="muse-wiz-verify" style="display:none"></div>
          <div class="muse-wiz-actions">
            <button type="button" class="btn pri sm" id="muse-wiz-copy">${esc(t.wizCopyBtn)}</button>
            <button type="button" class="btn sm" id="muse-wiz-open">${esc(t.wizOpenBtn)}</button>
            <button type="button" class="btn sm" id="muse-wiz-test">${esc(t.wizVerifyBtn)}</button>
            <button type="button" class="btn pri sm" id="muse-wiz-done">${esc(t.wizDoneBtn)}</button>
          </div>
        </div>
      </div>
    </div>

    <div id="muse-cfg-wrap" style="display:none">
      <div class="set-sec">${esc(t.secStatus)}</div>
      <div class="setgroup">
        <div class="setrow">
          <span class="set-lbl nowrap">${esc(t.extStatus)}</span>
          <div class="sp"></div>
          <div class="set-ctl"><span class="perm-st sys" id="muse-ext-badge">${esc(t.checking)}</span></div>
        </div>
        <div class="setrow">
          <span class="set-lbl nowrap">${esc(t.enabled)}</span>
          <div class="sp"></div>
          <div class="set-ctl"><div class="gswitch on" id="muse-sw-enabled" role="switch" aria-checked="true"><i></i></div></div>
        </div>
        <div class="setrow">
          <span class="set-lbl nowrap">${esc(t.quickActions)}</span>
          <div class="sp"></div>
          <div class="set-ctl" style="gap:8px;flex-wrap:wrap">
            <button type="button" class="btn pri sm" id="muse-act-open">${esc(t.openDrawer)}</button>
            <button type="button" class="btn sm" id="muse-act-reload">${esc(t.reloadExt)}</button>
            <button type="button" class="btn danger sm" id="muse-act-logout">${esc(t.logout)}</button>
          </div>
        </div>
        <div class="setrow">
          <span class="set-lbl nowrap">${esc(t.isolatedContainer)}</span>
          <div class="sp"></div>
          <div class="set-ctl"><div class="gswitch on" id="muse-sw-container" role="switch" aria-checked="true"><i></i></div></div>
        </div>
        <div class="setrow">
          <span class="set-lbl nowrap">${esc(t.prewarm)}</span>
          <div class="sp"></div>
          <div class="set-ctl"><div class="gswitch on" id="muse-sw-prewarm" role="switch" aria-checked="true"><i></i></div></div>
        </div>
      </div>

      <div class="set-sec">${esc(t.secUi)}</div>
      <div class="setgroup">
        <div class="setrow">
          <span class="set-lbl nowrap">${esc(t.shortcut)}</span>
          <div class="sp"></div>
          <div class="set-ctl" style="gap:8px">
            <div class="set-kbd" id="muse-sc-rec" style="margin:0;padding:4px 10px;min-width:90px;justify-content:center"><kbd id="muse-sc-kbd">⌥⇧M</kbd></div>
            <button type="button" class="btn sm" id="muse-sc-reset">${esc(t.resetDef)}</button>
          </div>
        </div>
        <div class="setrow">
          <span class="set-lbl nowrap">${esc(t.drawerSize)}</span>
          <div class="sp"></div>
          <div class="set-ctl">
            <select class="set-sel" id="muse-sel-size">
              <option value="compact">${esc(t.sizeCompact)}</option>
              <option value="standard">${esc(t.sizeStandard)}</option>
            </select>
          </div>
        </div>
        <div class="setrow">
          <span class="set-lbl nowrap">${esc(t.blankClose)}</span>
          <div class="sp"></div>
          <div class="set-ctl"><div class="gswitch on" id="muse-sw-blank" role="switch" aria-checked="true"><i></i></div></div>
        </div>
        <div class="setrow">
          <span class="set-lbl nowrap">${esc(t.hideBar)}</span>
          <div class="sp"></div>
          <div class="set-ctl"><div class="gswitch on" id="muse-sw-statusbar" role="switch" aria-checked="true"><i></i></div></div>
        </div>
      </div>

      <div class="set-sec">${esc(t.secPerms)}</div>
      <div class="setgroup">
        <div class="setrow">
          <span class="set-lbl nowrap">${esc(t.permPolicy)}</span>
          <div class="sp"></div>
          <div class="set-ctl"><button type="button" class="btn sm" id="muse-perm-reset">${esc(t.resetDef)}</button></div>
        </div>
        <div class="ai-perm-list" id="muse-perm-list" style="display:block">
          ${permKeys.map((key) => `
            <div class="ai-perm-row compact" data-mperm-row="${esc(key)}">
              <div class="ai-perm-info">
                <div class="ai-perm-name"><b>${esc(t.perms[key] || key)}</b></div>
              </div>
              <div class="ai-perm-seg" role="radiogroup" aria-label="${esc(t.perms[key] || key)}">
                ${permOpts.map(([val, lbl]) => `<button type="button" class="ai-perm-opt st-${val}" data-mperm="${esc(key)}" data-mstate="${val}">${esc(lbl)}</button>`).join('')}
              </div>
            </div>`).join('')}
        </div>
      </div>
    </div>`;
}

window.renderMuseSettingsSubPage = renderMuseSettingsSubPage;

window.wireMuseSettingsPane = function wireMuseSettingsPane(main, body) {
  if (!main || !api?.museStatus) return;
  const t = museT();

  const briefEl = main.querySelector('#muse-brief-status');
  const entryCta = main.querySelector('#muse-entry-cta');
  const entryChev = main.querySelector('#muse-entry-chev');
  const wizWrap = main.querySelector('#muse-wiz-wrap');
  const cfgWrap = main.querySelector('#muse-cfg-wrap');
  const badgeEl = main.querySelector('#muse-ext-badge');
  const isSubPage = !!(wizWrap && cfgWrap);

  const setWizardStage = (stage) => {
    _museWizardStage = stage;
    if (!wizWrap || !wizWrap.isConnected) return;
    wizWrap.querySelectorAll('.muse-step').forEach((el) => {
      const n = Number(el.dataset.wstep || 1);
      el.classList.toggle('done', n < stage);
      el.classList.toggle('on', n === stage);
    });
    const p1 = wizWrap.querySelector('#muse-wiz-p1');
    const p3 = wizWrap.querySelector('#muse-wiz-p3');
    const startBtn = wizWrap.querySelector('#muse-wiz-start');
    const manualBtn = wizWrap.querySelector('#muse-wiz-manual');
    if (stage <= 2) {
      if (p1) p1.style.display = '';
      if (p3) p3.style.display = 'none';
      if (startBtn) {
        startBtn.disabled = stage === 2;
        startBtn.textContent = stage === 2 ? t.wizWaitingBtn : t.wizLoginBtn;
      }
      if (manualBtn) manualBtn.style.display = stage === 2 ? '' : 'none';
    } else {
      if (p1) p1.style.display = 'none';
      if (p3) p3.style.display = '';
    }
  };

  const applyConfigToUi = (cfg) => {
    if (!cfg || !main.isConnected) return;
    const setSw = (id, val) => {
      const el = main.querySelector(id);
      if (!el) return;
      el.classList.toggle('on', !!val);
      el.setAttribute('aria-checked', String(!!val));
    };
    setSw('#muse-sw-enabled', cfg.enabled !== false);
    setSw('#muse-sw-container', cfg.useIsolatedContainer !== false);
    setSw('#muse-sw-prewarm', cfg.prewarmOnStartup !== false);
    setSw('#muse-sw-blank', cfg.minimizeOnBlankClick !== false);
    setSw('#muse-sw-statusbar', cfg.hideInnerStatusBar !== false);

    const kbdEl = main.querySelector('#muse-sc-kbd');
    if (kbdEl) kbdEl.textContent = formatAccelDisplay(cfg.shortcut || 'Alt+Shift+M');

    const sizeSel = main.querySelector('#muse-sel-size');
    if (sizeSel) {
      sizeSel.value = cfg.defaultSize === 'standard' ? 'standard' : 'compact';
      sizeSel._gsSync?.();
    }

    const perms = cfg.permissions || {};
    main.querySelectorAll('[data-mperm]').forEach((btn) => {
      const k = btn.dataset.mperm;
      const st = btn.dataset.mstate;
      btn.classList.toggle('on', (perms[k] || 'allow') === st);
    });
  };

  const renderStatus = (st) => {
    if (!st || !main.isConnected) return;
    const cfg = st.config || {};
    const isCfg = !!cfg.configured;

    if (briefEl) {
      if (!st.installed) {
        briefEl.textContent = t.notInstalled;
        if (entryCta) entryCta.style.display = 'none';
        if (entryChev) entryChev.style.display = '';
      } else if (!isCfg) {
        briefEl.textContent = t.unconfigured;
        if (entryCta) {
          entryCta.textContent = t.startSetup;
          entryCta.style.display = '';
        }
        if (entryChev) entryChev.style.display = 'none';
      } else if (cfg.enabled === false) {
        briefEl.textContent = t.disabled;
        if (entryCta) entryCta.style.display = 'none';
        if (entryChev) entryChev.style.display = '';
      } else {
        const allowN = Object.values(cfg.permissions || {}).filter((v) => v === 'allow').length;
        briefEl.textContent = `${t.ready}${st.version ? ' · v' + st.version : ''} · ${allowN} ${t.directCount}`;
        if (entryCta) entryCta.style.display = 'none';
        if (entryChev) entryChev.style.display = '';
      }
    }

    if (isSubPage) {
      wizWrap.style.display = isCfg ? 'none' : '';
      cfgWrap.style.display = isCfg ? '' : 'none';
      if (!isCfg) {
        setWizardStage(_museWizardStage);
      }
      if (badgeEl) {
        if (!st.installed) {
          badgeEl.textContent = t.notInstalled;
          badgeEl.className = 'perm-st err';
        } else if (cfg.enabled === false) {
          badgeEl.textContent = t.disabled;
          badgeEl.className = 'perm-st warn';
        } else {
          badgeEl.textContent = `${t.ready}${st.version ? ' v' + st.version : ''}`;
          badgeEl.className = 'perm-st ok';
        }
      }
      applyConfigToUi(cfg);
    }
  };

  if (entryCta) {
    entryCta.addEventListener('click', (e) => {
      e.stopPropagation();
      _museWizardStage = 1;
      if (typeof openSettingsSub === 'function') {
        openSettingsSub('ai-muse');
      } else {
        main.querySelector('#muse-entry-row')?.click();
      }
    });
  }

  api.museStatus().then(renderStatus).catch(() => {});
  if (!isSubPage) return;

  if (_museSetupUnsub) { try { _museSetupUnsub(); } catch {} _museSetupUnsub = null; }
  if (typeof api.onMuseSetupEvent === 'function') {
    _museSetupUnsub = api.onMuseSetupEvent((ev) => {
      if (!main.isConnected) return;
      if (ev?.step === 'logged-in') {
        setWizardStage(3);
      } else if (ev?.step === 'login-closed' && _museWizardStage === 2) {
        setWizardStage(1);
      }
    });
  }

  wizWrap.querySelector('#muse-wiz-start')?.addEventListener('click', async () => {
    setWizardStage(2);
    await api.museAction('startSetupLogin').catch(() => {});
  });

  wizWrap.querySelector('#muse-wiz-manual')?.addEventListener('click', async () => {
    await api.museAction('finishLoginManual').catch(() => {});
    setWizardStage(3);
  });

  wizWrap.querySelector('#muse-wiz-copy')?.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(t.wizPromptText);
    } catch {
      const ta = document.createElement('textarea');
      ta.value = t.wizPromptText;
      document.body.appendChild(ta);
      ta.select();
      try { document.execCommand('copy'); } catch {}
      ta.remove();
    }
    toast(t.wizCopied);
  });

  wizWrap.querySelector('#muse-wiz-open')?.addEventListener('click', async () => {
    await api.museAction('openDrawer').catch(() => {});
  });

  wizWrap.querySelector('#muse-wiz-test')?.addEventListener('click', async () => {
    const btn = wizWrap.querySelector('#muse-wiz-test');
    const out = wizWrap.querySelector('#muse-wiz-verify');
    if (btn) { btn.disabled = true; btn.textContent = t.wizVerifying; }
    const r = await api.museAction('verifyDemo').catch(() => null);
    if (btn) { btn.disabled = false; btn.textContent = t.wizVerifyBtn; }
    if (out) {
      out.style.display = '';
      if (r?.ok && r.signedIn) {
        out.className = 'muse-wiz-verify ok';
        out.textContent = `${t.wizVerifyOk}${r.version ? ' (v' + r.version + ')' : ''}`;
        setWizardStage(4);
      } else if (r?.ok) {
        out.className = 'muse-wiz-verify warn';
        out.textContent = t.wizVerifyWarn;
      } else {
        out.className = 'muse-wiz-verify err';
        out.textContent = t.wizVerifyFail;
      }
    }
  });

  wizWrap.querySelector('#muse-wiz-done')?.addEventListener('click', async () => {
    const r = await api.museAction('completeSetup').catch(() => null);
    if (r?.ok) {
      _museWizardStage = 1;
      if (r.status) renderStatus(r.status);
      toast(t.wizDoneToast);
    }
  });

  const updateCfg = async (patch, msg) => {
    const next = await api.museUpdate(patch).catch(() => null);
    if (next) {
      applyConfigToUi(next);
      if (msg) toast(msg);
    }
  };

  main.querySelector('#muse-act-open')?.addEventListener('click', async () => {
    const r = await api.museAction('openDrawer').catch(() => null);
    if (r?.status) renderStatus(r.status);
  });

  main.querySelector('#muse-act-reload')?.addEventListener('click', async () => {
    const btn = main.querySelector('#muse-act-reload');
    if (btn) { btn.disabled = true; btn.textContent = t.reloading; }
    const r = await api.museAction('reloadExtension').catch(() => null);
    if (btn) { btn.disabled = false; btn.textContent = t.reloadExt; }
    if (r?.ok) {
      if (r.status) renderStatus(r.status);
      toast(t.reloaded);
    } else {
      toast(r?.error || t.reloadFail);
    }
  });

  main.querySelector('#muse-act-logout')?.addEventListener('click', () => {
    confirmDlg(t.logoutTitle, t.logoutMsg, async () => {
      const r = await api.museAction('logoutAndReset').catch(() => null);
      if (r?.ok) {
        _museWizardStage = 1;
        if (r.status) renderStatus(r.status);
        toast(t.logoutDone);
      }
    });
  });

  const bindSw = (sel, key, onMsg, offMsg) => {
    const el = main.querySelector(sel);
    if (!el) return;
    el.onclick = async () => {
      const next = !el.classList.contains('on');
      el.classList.toggle('on', next);
      el.setAttribute('aria-checked', String(next));
      await updateCfg({ [key]: next }, next ? onMsg : offMsg);
      if (key === 'enabled') api.museStatus().then(renderStatus).catch(() => {});
    };
  };
  bindSw('#muse-sw-enabled', 'enabled', t.enabledOn, t.enabledOff);
  bindSw('#muse-sw-container', 'useIsolatedContainer', t.isolatedOn, t.isolatedOff);
  bindSw('#muse-sw-prewarm', 'prewarmOnStartup', t.prewarmOn, t.prewarmOff);
  bindSw('#muse-sw-blank', 'minimizeOnBlankClick', t.blankOn, t.blankOff);
  bindSw('#muse-sw-statusbar', 'hideInnerStatusBar', t.hideBarOn, t.hideBarOff);

  const sizeSel = main.querySelector('#muse-sel-size');
  if (sizeSel) {
    sizeSel.onchange = () => {
      const v = sizeSel.value === 'standard' ? 'standard' : 'compact';
      updateCfg({ defaultSize: v }, v === 'standard' ? t.sizeStandardMsg : t.sizeCompactMsg);
    };
  }

  const scRec = main.querySelector('#muse-sc-rec');
  const scKbd = main.querySelector('#muse-sc-kbd');
  if (scRec && scKbd) {
    scRec.onclick = () => {
      if (window._panvoKbdRecCleanup) { window._panvoKbdRecCleanup(); window._panvoKbdRecCleanup = null; }
      const origTxt = scKbd.textContent;
      scRec.classList.add('recording');
      scKbd.textContent = t.recHint;
      const onKey = (e) => {
        if (!scRec.isConnected) { stop(); return; }
        e.preventDefault(); e.stopPropagation();
        if (e.key === 'Escape') { stop(); return; }
        const accel = eventToAccel(e);
        if (!accel) return;
        const occ = checkShortcutOccupancy('muse-drawer', accel, store?.settings?.shortcuts || {});
        if (occ) { toast(`${t.scConflict}${formatAccelDisplay(accel)}：${occ.reason}`); return; }
        stop(formatAccelDisplay(accel));
        updateCfg({ shortcut: accel }, `${t.scUpdated}${formatAccelDisplay(accel)}`);
      };
      const onClickOut = (e) => { if (!scRec.isConnected || !scRec.contains(e.target)) stop(); };
      const stop = (newTxt) => {
        removeEventListener('keydown', onKey, true);
        removeEventListener('pointerdown', onClickOut, true);
        scRec.classList.remove('recording');
        scKbd.textContent = newTxt || origTxt;
        if (window._panvoKbdRecCleanup === stop) window._panvoKbdRecCleanup = null;
      };
      window._panvoKbdRecCleanup = stop;
      addEventListener('keydown', onKey, true);
      setTimeout(() => addEventListener('pointerdown', onClickOut, true), 0);
    };
  }

  main.querySelector('#muse-sc-reset')?.addEventListener('click', () => {
    updateCfg({ shortcut: 'Alt+Shift+M' }, t.scReset);
  });

  main.querySelectorAll('[data-mperm]').forEach((btn) => {
    btn.onclick = () => {
      const k = btn.dataset.mperm;
      const st = btn.dataset.mstate;
      btn.closest('.ai-perm-seg')?.querySelectorAll('.ai-perm-opt').forEach((b) => {
        b.classList.toggle('on', b.dataset.mstate === st);
      });
      updateCfg({ permissions: { [k]: st } });
    };
  });

  main.querySelector('#muse-perm-reset')?.addEventListener('click', () => {
    confirmDlg(t.permResetTitle, t.permResetMsg, async () => {
      const r = await api.museAction('resetPermissions').catch(() => null);
      if (r?.ok && r.config) {
        applyConfigToUi(r.config);
        toast(t.permResetDone);
      }
    });
  });
};

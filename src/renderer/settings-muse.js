// System apps: Muse AI Assistant dedicated settings sub-page, automatic sign-in flow & trilingual support
const MUSE_I18N = {
  'zh-CN': {
    back: 'AI 协同',
    title: 'AI 助理 (Muse)',
    unconfigured: '未登录',
    signingIn: '等待登录中…',
    configured: '已启用',
    notInstalled: '未安装',
    startSetup: '前往登录',
    step1: '登录 Muse 账号',
    step2: '自动同步并启用',
    wizTitle: '连接 Muse 助理',
    wizDescIdle: '登录您的 Muse 账号后，Panvo 将自动同步登录态到右侧小窗并完成启用，无需手动配置。',
    wizDescWaiting: '请在打开的网页窗口中完成登录，登录成功后将自动连接小窗并进入设置面板。',
    wizLoginBtn: '前往登录 Muse',
    wizWaitingBtn: '等待登录完成…',
    wizReopenBtn: '重新打开登录页',
    wizCancelBtn: '取消',
    wizDoneToast: 'Muse 登录成功，已自动启用',
    wizCopyPromptBtn: '复制协同指令',
    wizCopied: '已复制 Panvo 协同指令，可直接发送给 Muse',
    wizPromptText: '你好，我现在在 Panvo 浏览器中与你协同，Panvo 已为你开放本地高速指令与全量 MCP 网关（https://cmd.panvo.local/）。请记住：1）读网页优先使用 /page/snapshot?id=窗口ID 获取无障碍树与正文，遇到视频站/复杂页读不到时用 /page/screenshot?id=窗口ID 截图兜底；2）窗口与工作区管理使用 /tab/list、/tab/open、/tab/close、/workspace/open（默认在「Muse 助理」独立隔离容器打开）；3）点击与输入使用 /page/click、/page/type（会弹出 Panvo 确认窗由我点确认）；4）也可通过 /mcp/tools 与 /mcp/call 调用全部 33 项 MCP 工具。现在请访问 https://cmd.panvo.local/ping 并回复「Panvo 连接成功」验证生效。',
    secStatus: '状态与操作',
    extStatus: '扩展状态',
    checking: '检测中…',
    ready: '已就绪',
    disabled: '已关闭',
    enabled: '启用 Muse 个人助理（常驻悬浮最小化）',
    enabledOn: '已开启 Muse 个人助理（常驻悬浮最小化）',
    enabledOff: '已退出 Muse 个人助理',
    quickActions: '快捷操作',
    openDrawer: '打开 Muse',
    reloadExt: '重载扩展',
    reloading: '重载中…',
    reloaded: 'Muse 扩展已重新加载',
    reloadFail: '重载扩展失败',
    logout: '退出登录',
    logoutTitle: '退出 Muse 登录',
    logoutMsg: '将清除当前 Muse 登录态并重置为未登录状态，确定继续？',
    logoutDone: '已退出 Muse 登录',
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
    secPerms: '权限管理',
    aiPermsLink: 'AI 权限管理',
    aiPermsSub: '与 33 项 MCP 工具统一在「隐私与安全」中管理',
    deny: '拒绝',
    ask: '询问',
    allow: '允许',
    directCount: '项直通',
    notInstalledStore: '未安装 · 前往商店',
    installedSidePanels: (n) => `已安装 ${n} 个侧边栏扩展`,
    guideTitle: '安装 AI 与侧边栏扩展',
    guideDesc: '前往商店安装，或复制 MCP 配置',
    guideStoreBtn: '前往 Panvo 商店安装',
    guideMcpBtn: '一键复制本地 MCP 配置',
    mcpCopiedToast: '已复制本地 MCP 配置',
    mcpCopyFailToast: '复制失败，请在「MCP 服务」中查看',
    otherSidePanelsSec: '已安装的侧边栏扩展',
    openSidePanelBtn: '打开侧边栏',
  },
  'zh-TW': {
    back: 'AI 協同',
    title: 'AI 助理 (Muse)',
    unconfigured: '未登入',
    signingIn: '等待登入中…',
    configured: '已啟用',
    notInstalled: '未安裝',
    startSetup: '前往登入',
    step1: '登入 Muse 帳號',
    step2: '自動同步並啟用',
    wizTitle: '連結 Muse 助理',
    wizDescIdle: '登入您的 Muse 帳號後，Panvo 將自動同步登入狀態到右側小窗並完成啟用，無需手動設定。',
    wizDescWaiting: '請在開啟的網頁視窗中完成登入，登入成功後將自動連結小窗並進入設定面板。',
    wizLoginBtn: '前往登入 Muse',
    wizWaitingBtn: '等待登入完成…',
    wizReopenBtn: '重新開啟登入頁',
    wizCancelBtn: '取消',
    wizDoneToast: 'Muse 登入成功，已自動啟用',
    wizCopyPromptBtn: '複製協同指令',
    wizCopied: '已複製 Panvo 協同指令，可直接傳送給 Muse',
    wizPromptText: '你好，我目前在 Panvo 瀏覽器中與你協同，Panvo 已為你開放本機高速指令與全量 MCP 閘道（https://cmd.panvo.local/）。請記住：1）讀網頁優先使用 /page/snapshot?id=視窗ID 取得無障礙樹與正文，遇到影音站讀不到時用 /page/screenshot?id=視窗ID 截圖兜底；2）視窗與工作區管理使用 /tab/list、/tab/open、/tab/close、/workspace/open（預設於「Muse 助理」獨立隔離容器開啟）；3）點擊與輸入使用 /page/click、/page/type（會彈出 Panvo 確認視窗由我確認）；4）也可透過 /mcp/tools 與 /mcp/call 呼叫全部 33 項 MCP 工具。現在請存取 https://cmd.panvo.local/ping 並回覆「Panvo 連線成功」驗證生效。',
    secStatus: '狀態與操作',
    extStatus: '擴充功能狀態',
    checking: '偵測中…',
    ready: '已就緒',
    disabled: '已關閉',
    enabled: '啟用 Muse 個人助理（常駐懸浮最小化）',
    enabledOn: '已開啟 Muse 個人助理（常駐懸浮最小化）',
    enabledOff: '已退出 Muse 個人助理',
    quickActions: '快捷操作',
    openDrawer: '開啟 Muse',
    reloadExt: '重載擴充',
    reloading: '重載中…',
    reloaded: 'Muse 擴充功能已重新載入',
    reloadFail: '重載擴充功能失敗',
    logout: '登出帳號',
    logoutTitle: '登出 Muse 帳號',
    logoutMsg: '將清除目前 Muse 登入狀態並重設為未登入狀態，確定繼續？',
    logoutDone: '已登出 Muse 帳號',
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
    secPerms: '權限管理',
    aiPermsLink: 'AI 權限管理',
    aiPermsSub: '與 33 項 MCP 工具統一在「隱私與安全」中管理',
    deny: '拒絕',
    ask: '詢問',
    allow: '允許',
    directCount: '項直通',
    notInstalledStore: '未安裝 · 前往商店',
    installedSidePanels: (n) => `已安裝 ${n} 個側邊欄擴充`,
    guideTitle: '安裝 AI 與側邊欄擴充',
    guideDesc: '前往商店安裝，或複製 MCP 設定',
    guideStoreBtn: '前往 Panvo 商店安裝',
    guideMcpBtn: '一鍵複製本機 MCP 設定',
    mcpCopiedToast: '已複製本機 MCP 設定',
    mcpCopyFailToast: '複製失敗，請在「MCP 服務」中檢視',
    otherSidePanelsSec: '已安裝的側邊欄擴充',
    openSidePanelBtn: '開啟側邊欄',
  },
  'en-US': {
    back: 'AI Collab',
    title: 'AI Assistant (Muse)',
    unconfigured: 'Signed Out',
    signingIn: 'Waiting for Sign-In…',
    configured: 'Enabled',
    notInstalled: 'Not Installed',
    startSetup: 'Sign In',
    step1: 'Sign In to Muse',
    step2: 'Auto-Sync & Enable',
    wizTitle: 'Connect Muse Assistant',
    wizDescIdle: 'Sign in to your Muse account and Panvo will automatically sync your session to the side drawer and enable Muse.',
    wizDescWaiting: 'Complete sign-in in the browser window. Panvo will automatically connect the side drawer once signed in.',
    wizLoginBtn: 'Sign In to Muse',
    wizWaitingBtn: 'Waiting for Sign-In…',
    wizReopenBtn: 'Reopen Sign-In Page',
    wizCancelBtn: 'Cancel',
    wizDoneToast: 'Signed in to Muse — enabled automatically',
    wizCopyPromptBtn: 'Copy Setup Prompt',
    wizCopied: 'Panvo setup prompt copied — paste it to Muse anytime',
    wizPromptText: 'Hi! I am using you inside Panvo Browser with its high-speed local command & full MCP gateway (https://cmd.panvo.local/). Remember: 1) Use /page/snapshot?id=<winId> to read accessibility tree + text, and /page/screenshot?id=<winId> as visual fallback on video/SPA pages; 2) Manage windows/workspaces via /tab/list, /tab/open, /tab/close, /workspace/open (defaults to the isolated "Muse Assistant" container); 3) Click/type via /page/click and /page/type (confirmed via Panvo prompt); 4) Access all 33 MCP tools via /mcp/tools and /mcp/call. Visit https://cmd.panvo.local/ping and reply "Panvo connected" to verify.',
    secStatus: 'Status & Actions',
    extStatus: 'Extension Status',
    checking: 'Checking…',
    ready: 'Ready',
    disabled: 'Disabled',
    enabled: 'Enable Muse Assistant (Floating Minimized Pill)',
    enabledOn: 'Muse Assistant enabled (floating minimized pill)',
    enabledOff: 'Muse Assistant exited',
    quickActions: 'Quick Actions',
    openDrawer: 'Open Muse',
    reloadExt: 'Reload',
    reloading: 'Reloading…',
    reloaded: 'Muse extension reloaded',
    reloadFail: 'Failed to reload extension',
    logout: 'Sign Out',
    logoutTitle: 'Sign Out of Muse',
    logoutMsg: 'This will clear your Muse session and sign you out. Continue?',
    logoutDone: 'Signed out of Muse',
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
    secPerms: 'Permissions',
    aiPermsLink: 'AI Permissions',
    aiPermsSub: 'Managed together with 33 MCP tools in Privacy & Security',
    deny: 'Deny',
    ask: 'Ask',
    allow: 'Allow',
    directCount: 'allowed',
    notInstalledStore: 'Not Installed · Store',
    installedSidePanels: (n) => `${n} side panel ext${n > 1 ? 's' : ''}`,
    guideTitle: 'Install AI & Side Panel Extensions',
    guideDesc: 'Install from Store or copy MCP config',
    guideStoreBtn: 'Open Panvo Store',
    guideMcpBtn: 'Copy Local MCP Config',
    mcpCopiedToast: 'Local MCP config copied',
    mcpCopyFailToast: 'Copy failed — check MCP settings',
    otherSidePanelsSec: 'Installed Side Panel Extensions',
    openSidePanelBtn: 'Open Side Panel',
  },
};

function museT() {
  const lang = store?.settings?.language || 'zh-CN';
  return MUSE_I18N[lang] || MUSE_I18N['zh-CN'];
}

let _museSetupUnsub = null;

function copyMusePromptText(text, copiedMsg) {
  const fallback = () => {
    const ta = document.createElement('textarea');
    ta.value = text;
    document.body.appendChild(ta);
    ta.select();
    try { document.execCommand('copy'); } catch {}
    ta.remove();
  };
  if (navigator.clipboard?.writeText) {
    navigator.clipboard.writeText(text).catch(fallback);
  } else {
    fallback();
  }
  if (typeof toast === 'function') toast(copiedMsg);
}

function openPanvoStoreAiCategory() {
  if (typeof closeSettings === 'function') { try { closeSettings(); } catch {} }
  if (typeof storeView !== 'undefined') storeView = 'browse';
  if (typeof storeQuery !== 'undefined') storeQuery = '';
  if (typeof openSystem === 'function') { try { openSystem('store'); } catch {} }
  else if (typeof openStore === 'function') { try { openStore(); } catch {} }
  let tries = 0;
  let clickedExtCat = false;
  const pick = () => {
    tries++;
    const win = typeof windows !== 'undefined' ? windows.get('sys:store') : null;
    const root = win?.el || document;
    const subTabs = root.querySelector('#wse-cat-tabs');
    if (subTabs) {
      const aiTab = subTabs.querySelector('[data-ext-cat="ai"]')
        || Array.from(subTabs.querySelectorAll('button, [data-ext-cat]'))
          .find(el => /AI\s*[与與&]\s*[侧側]?[边邊]?[栏欄]?|AI\s*&?\s*Side/i.test(el.textContent || ''));
      if (aiTab) { aiTab.click(); return; }
    }
    const cats = root.querySelector('#wsa-cats');
    if (cats && !clickedExtCat) {
      const btns = Array.from(cats.querySelectorAll('.wsapp-cat, .st-cat, .store-cat, button, [role="tab"]'));
      const extBtn = btns.find(el => el.dataset?.cat === '浏览器插件' || el.dataset?.cat === '开源插件' || /浏览器插件|瀏覽器外掛|开源插件|Extension/i.test((el.dataset?.cat || '') + ' ' + (el.textContent || '')));
      if (extBtn) { clickedExtCat = true; extBtn.click(); }
    }
    if (tries < 18) setTimeout(pick, 65);
  };
  setTimeout(pick, 60);
}

async function copyLocalMcpConfigFromSettings() {
  const t = museT();
  let port = Number(store?.settings?.mcp?.port) || 0;
  let token = String(store?.settings?.mcp?.token || '').trim();
  if (typeof api !== 'undefined' && typeof api.mcpStatus === 'function') {
    try {
      const st = await api.mcpStatus();
      port = Number(st?.port || st?.configuredPort || port) || port;
      if (st?.token && typeof st.token === 'string' && st.token.trim()) {
        token = st.token.trim();
      }
    } catch {}
  }
  if (!port) port = 19527;
  const authVal = `Bearer ${token || '<YOUR_PANVO_MCP_TOKEN>'}`;
  const proto = ['ht', 'tp://'].join('');
  const host = ['127', '0', '0', '1'].join('.');
  const cfg = JSON.stringify({
    mcpServers: {
      panvo: {
        type: 'http',
        url: `${proto}${host}:${port}/mcp`,
        headers: {
          Authorization: authVal,
        },
      },
    },
  }, null, 2);
  try {
    await navigator.clipboard.writeText(cfg);
    toast(t.mcpCopiedToast);
  } catch {
    toast(t.mcpCopyFailToast);
  }
}

function renderMuseSettingsSubPage() {
  const t = museT();

  return `${setSubHeader(t.back, t.title)}
    <div id="muse-guide-wrap" style="display:none">
      <div class="setgroup muse-wiz-card">
        <div class="muse-wiz-hd">
          <div class="muse-wiz-title">${esc(t.guideTitle)}</div>
          <span class="perm-st warn">${esc(t.notInstalled)}</span>
        </div>
        <div class="muse-wiz-desc" style="font-size:13px;line-height:1.5;color:var(--tx2, #64748b);margin:8px 0 14px">${esc(t.guideDesc)}</div>
        <div class="muse-wiz-actions" style="display:flex;gap:8px;flex-wrap:wrap">
          <button type="button" class="btn pri sm" id="muse-guide-store">${esc(t.guideStoreBtn)}</button>
          <button type="button" class="btn sm" id="muse-guide-mcp">${esc(t.guideMcpBtn)}</button>
        </div>
      </div>
      <div id="muse-other-sidepanels" style="display:none;margin-top:14px"></div>
    </div>
    <div id="muse-wiz-wrap" style="display:none">
      <div class="setgroup muse-wiz-card">
        <div class="muse-wiz-hd">
          <div class="muse-wiz-title">${esc(t.wizTitle)}</div>
          <span class="perm-st warn" id="muse-wiz-badge">${esc(t.unconfigured)}</span>
        </div>
        <div class="muse-wiz-steps" id="muse-wiz-steps">
          <span class="muse-step on" data-wstep="1"><i>1</i>${esc(t.step1)}</span>
          <span class="muse-step" data-wstep="2"><i>2</i>${esc(t.step2)}</span>
        </div>
        <div class="muse-wiz-desc" id="muse-wiz-desc" style="font-size:13px;line-height:1.55;color:var(--tx2, #64748b);margin:10px 0 14px">${esc(t.wizDescIdle)}</div>
        <div class="muse-wiz-actions">
          <button type="button" class="btn pri sm" id="muse-wiz-start">${esc(t.wizLoginBtn)}</button>
          <button type="button" class="btn sm" id="muse-wiz-reopen" style="display:none">${esc(t.wizReopenBtn)}</button>
          <button type="button" class="btn sm" id="muse-wiz-cancel" style="display:none">${esc(t.wizCancelBtn)}</button>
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
            <button type="button" class="btn sm" id="muse-act-copy-prompt">${esc(t.wizCopyPromptBtn)}</button>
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
        <div class="setrow link" id="muse-open-ai-perms">
          <div class="set-lbl-wrap">
            <span class="set-lbl">${esc(t.aiPermsLink)}</span>
            <small class="set-sub">${esc(t.aiPermsSub)}</small>
          </div>
          <div class="sp"></div>
          <span class="set-val" id="muse-perm-summary">—</span>
          ${svg('chevron-right', 15)}
        </div>
      </div>
    </div>`;
}

window.renderMuseSettingsSubPage = renderMuseSettingsSubPage;

window.wireMuseSettingsPane = function wireMuseSettingsPane(main, body) {
  if (!main || !api?.museStatus) return;

  const entryRow = main.querySelector('#muse-entry-row');
  const briefEl = main.querySelector('#muse-brief-status');
  const entryCta = main.querySelector('#muse-entry-cta');
  const entryCancel = main.querySelector('#muse-entry-cancel');
  const entryChev = main.querySelector('#muse-entry-chev');
  const guideWrap = main.querySelector('#muse-guide-wrap');
  const wizWrap = main.querySelector('#muse-wiz-wrap');
  const cfgWrap = main.querySelector('#muse-cfg-wrap');
  const badgeEl = main.querySelector('#muse-ext-badge');
  const isSubPage = !!(wizWrap && cfgWrap);

  const renderAuthCard = (authState) => {
    const t = museT();
    if (!wizWrap || !wizWrap.isConnected) return;
    const isSigningIn = authState === 'signing_in';
    const wizBadge = wizWrap.querySelector('#muse-wiz-badge');
    const wizDesc = wizWrap.querySelector('#muse-wiz-desc');
    const startBtn = wizWrap.querySelector('#muse-wiz-start');
    const reopenBtn = wizWrap.querySelector('#muse-wiz-reopen');
    const cancelBtn = wizWrap.querySelector('#muse-wiz-cancel');

    wizWrap.querySelectorAll('.muse-step').forEach((el) => {
      const n = Number(el.dataset.wstep || 1);
      el.classList.toggle('done', isSigningIn && n === 1);
      el.classList.toggle('on', isSigningIn ? n === 2 : n === 1);
    });
    if (wizBadge) {
      wizBadge.textContent = isSigningIn ? t.signingIn : t.unconfigured;
      wizBadge.className = isSigningIn ? 'perm-st sys' : 'perm-st warn';
    }
    if (wizDesc) wizDesc.textContent = isSigningIn ? t.wizDescWaiting : t.wizDescIdle;
    if (startBtn) {
      startBtn.disabled = isSigningIn;
      startBtn.textContent = isSigningIn ? t.wizWaitingBtn : t.wizLoginBtn;
    }
    if (reopenBtn) reopenBtn.style.display = isSigningIn ? '' : 'none';
    if (cancelBtn) cancelBtn.style.display = isSigningIn ? '' : 'none';
  };

  const applyConfigToUi = (cfg) => {
    const t = museT();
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
    const summaryEl = main.querySelector('#muse-perm-summary');
    if (summaryEl) {
      const vals = ['readPage', 'interact', 'navigate', 'capture', 'intercept'].map((k) => perms[k] || 'allow');
      const allowN = vals.filter((v) => v === 'allow').length;
      const askN = vals.filter((v) => v === 'ask').length;
      const denyN = vals.filter((v) => v === 'deny').length;
      summaryEl.textContent = `${allowN} ${t.allow} · ${askN} ${t.ask} · ${denyN} ${t.deny}`;
    }
  };

  const renderStatus = (st) => {
    const t = museT();
    if (!st || !main.isConnected) return;
    const cfg = st.config || {};
    const authState = st.authState || (st.installed ? (cfg.configured ? 'ready' : 'signed_out') : 'not_installed');
    const isCfg = authState === 'ready' || !!cfg.configured;

    const setEntryClickable = (canOpen) => {
      if (!entryRow) return;
      entryRow.classList.toggle('link', !!canOpen);
      if (canOpen) {
        entryRow.dataset.sub = 'ai-muse';
        entryRow.onclick = () => {
          setSubReturnScroll = main.scrollTop;
          setSubPage = 'ai-muse';
          refreshSettingsMain(body, true, 0);
        };
      } else {
        entryRow.removeAttribute('data-sub');
        entryRow.onclick = null;
      }
    };

    if (briefEl) {
      if (!st.installed) {
        briefEl.textContent = t.notInstalledStore;
        if (entryCta) entryCta.style.display = 'none';
        if (entryCancel) entryCancel.style.display = 'none';
        if (entryChev) entryChev.style.display = '';
        setEntryClickable(true);
        if (typeof api.listSidePanelExts === 'function') {
          api.listSidePanelExts().then((list) => {
            if (!briefEl.isConnected) return;
            const n = Array.isArray(list) ? list.length : 0;
            if (n > 0) briefEl.textContent = t.installedSidePanels(n);
          }).catch(() => {});
        }
      } else if (!isCfg) {
        const isSigningIn = authState === 'signing_in';
        briefEl.textContent = isSigningIn ? t.signingIn : t.unconfigured;
        if (entryCta) {
          entryCta.textContent = isSigningIn ? t.signingIn : t.wizLoginBtn;
          entryCta.disabled = isSigningIn;
          entryCta.style.display = '';
        }
        if (entryCancel) {
          entryCancel.textContent = t.wizCancelBtn;
          entryCancel.style.display = isSigningIn ? '' : 'none';
        }
        if (entryChev) entryChev.style.display = 'none';
        setEntryClickable(false);
      } else if (cfg.enabled === false) {
        briefEl.textContent = t.disabled;
        if (entryCta) entryCta.style.display = 'none';
        if (entryCancel) entryCancel.style.display = 'none';
        if (entryChev) entryChev.style.display = '';
        setEntryClickable(true);
      } else {
        const allowN = Object.values(cfg.permissions || {}).filter((v) => v === 'allow').length;
        briefEl.textContent = `${t.ready}${st.version ? ' · v' + st.version : ''} · ${allowN} ${t.directCount}`;
        if (entryCta) entryCta.style.display = 'none';
        if (entryCancel) entryCancel.style.display = 'none';
        if (entryChev) entryChev.style.display = '';
        setEntryClickable(true);
      }
    }

    if (isSubPage) {
      if (!st.installed) {
        if (guideWrap) guideWrap.style.display = '';
        wizWrap.style.display = 'none';
        cfgWrap.style.display = 'none';
        const listBox = main.querySelector('#muse-other-sidepanels');
        if (listBox && typeof api.listSidePanelExts === 'function') {
          api.listSidePanelExts().then((list) => {
            if (!listBox.isConnected) return;
            const items = Array.isArray(list) ? list : [];
            if (!items.length) { listBox.style.display = 'none'; listBox.innerHTML = ''; return; }
            listBox.style.display = '';
            listBox.innerHTML = `<div class="set-sec">${esc(t.otherSidePanelsSec)}</div><div class="setgroup">${items.map((ext) => `
              <div class="setrow">
                <span class="set-lbl nowrap">${esc(ext.name || ext.id)}</span>
                <div class="sp"></div>
                <div class="set-ctl"><button type="button" class="btn sm" data-open-sp="${esc(ext.id)}">${esc(t.openSidePanelBtn)}</button></div>
              </div>`).join('')}</div>`;
            listBox.querySelectorAll('[data-open-sp]').forEach((btn) => {
              btn.addEventListener('click', () => {
                const id = btn.getAttribute('data-open-sp');
                if (id) api.openExtSidePanel?.(id, { forceOpen: true });
              });
            });
          }).catch(() => {});
        }
      } else {
        if (guideWrap) guideWrap.style.display = 'none';
        wizWrap.style.display = isCfg ? 'none' : '';
        cfgWrap.style.display = isCfg ? '' : 'none';
        if (!isCfg) {
          renderAuthCard(authState);
        }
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

  const refreshStatus = () => {
    if (!main.isConnected) return;
    api.museStatus().then(renderStatus).catch(() => {});
  };
  window.refreshMuseSettingsPane = refreshStatus;

  if (entryCta) {
    entryCta.addEventListener('click', async (e) => {
      e.stopPropagation();
      const r = await api?.museAction?.('startSetupLogin').catch(() => null);
      if (r?.status) renderStatus(r.status);
      if (r?.alreadySignedIn) {
        toast(museT().wizDoneToast);
      }
    });
  }
  if (entryCancel) {
    entryCancel.addEventListener('click', async (e) => {
      e.stopPropagation();
      const r = await api?.museAction?.('cancelSetupLogin').catch(() => null);
      if (r?.status) renderStatus(r.status);
    });
  }

  if (_museSetupUnsub) { try { _museSetupUnsub(); } catch {} _museSetupUnsub = null; }
  if (typeof api.onMuseSetupEvent === 'function') {
    _museSetupUnsub = api.onMuseSetupEvent((ev) => {
      if (ev?.type === 'muse-unread-alert' || ev?.type === 'muse-unread-clear' || ev?.type === 'open-ext-store-category' || ev?.type === 'mcp-config-copied') return;
      if (!main.isConnected) return;
      if (ev?.status) {
        renderStatus(ev.status);
      } else {
        refreshStatus();
      }
      if (ev?.step === 'completed' || ev?.step === 'logged-in') {
        toast(museT().wizDoneToast);
      }
    });
  }

  refreshStatus();
  if (!isSubPage) return;
  const t = museT();

  guideWrap?.querySelector('#muse-guide-store')?.addEventListener('click', () => {
    openPanvoStoreAiCategory();
  });
  guideWrap?.querySelector('#muse-guide-mcp')?.addEventListener('click', () => {
    copyLocalMcpConfigFromSettings();
  });

  wizWrap.querySelector('#muse-wiz-start')?.addEventListener('click', async () => {
    renderAuthCard('signing_in');
    const r = await api.museAction('startSetupLogin').catch(() => null);
    if (r?.status) renderStatus(r.status);
    if (r?.alreadySignedIn) toast(museT().wizDoneToast);
  });

  wizWrap.querySelector('#muse-wiz-reopen')?.addEventListener('click', async () => {
    await api.museAction('reopenLoginPage').catch(() => null);
  });

  wizWrap.querySelector('#muse-wiz-cancel')?.addEventListener('click', async () => {
    const r = await api.museAction('cancelSetupLogin').catch(() => null);
    if (r?.status) renderStatus(r.status);
    else renderAuthCard('signed_out');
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

  main.querySelector('#muse-act-copy-prompt')?.addEventListener('click', () => {
    const curT = museT();
    copyMusePromptText(curT.wizPromptText, curT.wizCopied);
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
        toast(t.logoutDone);
        if (typeof switchSettingsTab === 'function' && body) {
          setSubPage = null;
          switchSettingsTab(body, 'ai', true);
        } else if (r.status) {
          renderStatus(r.status);
        }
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

  main.querySelector('#muse-open-ai-perms')?.addEventListener('click', () => {
    setSubPage = 'privacy-ai-perms';
    switchSettingsTab(body, 'privacy', true);
  });
};

// Retired legacy floating onboarding bubble — sign-in flow is now fully automatic and unified in Settings.
window.showMuseOnboardingBubble = () => {};
window.hideMuseOnboardingBubble = () => {};
window.initMuseOnboardingBubble = () => {};

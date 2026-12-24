// System apps: AI Extension Assistant settings sub-page, extension picker, dedicated AI container & trilingual support
const MUSE_I18N = {
  'zh-CN': {
    back: 'AI 协同',
    title: 'AI 插件助理',
    unconfigured: '未配置',
    signingIn: '等待登录中…',
    configured: '已就绪',
    notInstalled: '扩展缺失',
    installConfigure: '前往安装配置',
    pickTitle: '选择已安装的 AI 扩展插件',
    pickDesc: '选择任意已安装的浏览器/AI 扩展作为 AI 插件助理，自动接入本地 Gateway（https://cmd.panvo.local/）与专属 AI 隔离容器。',
    createContainer: '创建并使用专属 AI 隔离容器',
    createContainerHint: 'AI 打开的网页与登录态将独立隔离，不影响您的日常浏览窗口',
    enableSelected: '启用所选插件',
    enabling: '正在配置…',
    openStore: '前往 Panvo 商店',
    noExtHint: '尚未安装可用的浏览器扩展。请先前往 Panvo 商店安装 AI 扩展插件，或在「拓展插件」中加载本地扩展。',
    sidePanelBadge: '支持小窗',
    popupBadge: '弹窗扩展',
    selectFirstToast: '请先选择一个已安装的扩展插件',
    configuredToast: 'AI 插件助理已配置并启用',
    configureFail: '配置失败',
    loginTitle: '完成插件账号登录',
    loginDescIdle: '所选扩展需要登录账号后方可使用，点击下方按钮登录后将自动同步并完成启用。',
    loginDescWaiting: '请在打开的网页窗口中完成登录，登录成功后将自动连接并进入设置面板。',
    loginBtn: '前往登录',
    waitingBtn: '等待登录完成…',
    reopenBtn: '重新打开登录页',
    cancelBtn: '取消',
    loginDoneToast: '登录成功，AI 插件助理已自动启用',
    copyPromptBtn: '复制协同指令',
    copiedPrompt: '已复制 Panvo 协同指令，可直接发送给 AI 插件助理',
    promptText: '你好，我现在在 Panvo 浏览器中与你协同，Panvo 已为你开放本地高速指令与全量 MCP 网关（https://cmd.panvo.local/）。请记住：1）读网页优先使用 /page/snapshot?id=窗口ID 获取无障碍树与正文，遇到视频站/复杂页读不到时用 /page/screenshot?id=窗口ID 截图兜底；2）窗口与工作区管理使用 /tab/list、/tab/open、/tab/close、/workspace/open（默认在专属 AI 隔离容器打开）；3）点击与输入使用 /page/click、/page/type（会弹出 Panvo 确认窗由我点确认）；4）也可通过 /mcp/tools 与 /mcp/call 调用全部 MCP 工具。现在请访问 https://cmd.panvo.local/ping 并回复「Panvo 连接成功」验证生效。',
    secStatus: '当前插件与操作',
    curExt: '当前绑定插件',
    checking: '检测中…',
    ready: '已就绪',
    disabled: '已关闭',
    enabled: '启用 AI 插件助理',
    enabledOn: '已开启 AI 插件助理',
    enabledOff: '已关闭 AI 插件助理',
    quickActions: '快捷操作',
    openAssistant: '打开助理',
    reloadExt: '重载扩展',
    reloading: '重载中…',
    reloaded: '扩展已重新加载',
    reloadFail: '重载扩展失败',
    switchExt: '更换插件',
    resetConfig: '取消配置',
    resetTitle: '取消 AI 插件助理配置',
    resetDesc: '将解绑当前扩展并恢复为未配置状态，可随时重新选择其他插件。确定继续？',
    resetDone: '已取消 AI 插件助理配置',
    secContainer: '隔离容器与启动',
    useIsoContainer: '使用专属 AI 隔离容器',
    isoOn: '已开启专属 AI 隔离容器',
    isoOff: '已改为跟随当前默认容器',
    boundContainer: '专属容器',
    prewarm: '启动时静默预热',
    prewarmOn: '已开启启动静默预热',
    prewarmOff: '已关闭启动静默预热',
    secAppearance: '外观与行为',
    shortcut: '呼出快捷键',
    shortcutHint: '快捷键以插件内部设置为准，可在「拓展插件 → 插件详情 → 快捷键」中自定义',
    drawerSize: '默认小窗尺寸',
    sizeCompact: '紧凑',
    sizeStandard: '标准',
    sizeSaved: '已更新小窗尺寸',
    keepAlive: '后台长期运行（关闭即最小化）',
    keepAliveOn: '已开启后台长期运行，关闭小窗将自动最小化为悬浮头像',
    keepAliveOff: '已关闭后台长期运行',
    avatar: '小窗与悬浮头像',
    uploadAvatar: '自定义头像',
    resetAvatar: '恢复默认',
    avatarSaved: '已更新自定义头像',
    avatarReset: '已恢复默认头像',
    avatarFail: '头像读取失败',
    minBlank: '点击空白桌面收起',
    minBlankOn: '已开启点击空白收起',
    minBlankOff: '已关闭点击空白收起',
    hideBar: '隐藏内置顶部状态条',
    hideBarOn: '已隐藏内置顶部状态条',
    hideBarOff: '已显示内置顶部状态条',
    secPerms: '权限与安全',
    permsLink: '前往「隐私与安全 → 多账号隔离容器」管理各 AI 账号权限',
    backToConfig: '返回助理列表',
    addAssistant: '添加 AI 插件助理',
    secAssistants: '已配置的 AI 插件助理',
    removeAssistant: '移除',
    removeTitle: '移除 AI 插件助理',
    removeDesc: '确定移除此 AI 插件助理吗？已创建的隔离容器仍可在「多账号隔离容器」中管理。',
    removedToast: '已移除 AI 插件助理',
    permsBtn: '权限管理',
    alreadyAdded: '已添加',
    followDefault: '跟随默认容器',
    multiReady: '个助理已就绪',
  },
  'zh-TW': {
    back: 'AI 協同',
    title: 'AI 外掛助理',
    unconfigured: '未設定',
    signingIn: '等待登入中…',
    configured: '已就緒',
    notInstalled: '擴充缺失',
    installConfigure: '前往安裝設定',
    pickTitle: '選擇已安裝的 AI 擴充功能',
    pickDesc: '選擇任意已安裝的瀏覽器/AI 擴充作為 AI 外掛助理，自動接入本機 Gateway（https://cmd.panvo.local/）與專屬 AI 隔離容器。',
    createContainer: '建立並使用專屬 AI 隔離容器',
    createContainerHint: 'AI 開啟的網頁與登入狀態將獨立隔離，不影響日常瀏覽視窗',
    enableSelected: '啟用所選外掛',
    enabling: '正在設定…',
    openStore: '前往 Panvo 商店',
    noExtHint: '尚未安裝可用的瀏覽器擴充功能。請先前往 Panvo 商店安裝 AI 擴充，或在「擴充功能」中載入本機擴充。',
    sidePanelBadge: '支援小窗',
    popupBadge: '彈窗擴充',
    selectFirstToast: '請先選擇一個已安裝的擴充功能',
    configuredToast: 'AI 外掛助理已設定並啟用',
    configureFail: '設定失敗',
    loginTitle: '完成外掛帳號登入',
    loginDescIdle: '所選擴充需要登入帳號後方可使用，點擊下方按鈕登入後將自動同步並完成啟用。',
    loginDescWaiting: '請在開啟的網頁視窗中完成登入，登入成功後將自動連線並進入設定面板。',
    loginBtn: '前往登入',
    waitingBtn: '等待登入完成…',
    reopenBtn: '重新開啟登入頁',
    cancelBtn: '取消',
    loginDoneToast: '登入成功，AI 外掛助理已自動啟用',
    copyPromptBtn: '複製協同指令',
    copiedPrompt: '已複製 Panvo 協同指令，可直接傳送給 AI 外掛助理',
    promptText: '你好，我現在在 Panvo 瀏覽器中與你協同，Panvo 已為你開放本機高速指令與全量 MCP 閘道（https://cmd.panvo.local/）。請記住：1）讀網頁優先使用 /page/snapshot?id=視窗ID 取得無障礙樹與正文，遇到影片站/複雜頁讀不到時用 /page/screenshot?id=視窗ID 截圖兜底；2）視窗與工作區管理使用 /tab/list、/tab/open、/tab/close、/workspace/open（預設在專屬 AI 隔離容器開啟）；3）點擊與輸入使用 /page/click、/page/type（會彈出 Panvo 確認視窗由我確認）；4）也可透過 /mcp/tools 與 /mcp/call 呼叫全部 MCP 工具。現在請造訪 https://cmd.panvo.local/ping 並回覆「Panvo 連線成功」驗證生效。',
    secStatus: '目前外掛與操作',
    curExt: '目前綁定外掛',
    checking: '偵測中…',
    ready: '已就緒',
    disabled: '已關閉',
    enabled: '啟用 AI 外掛助理',
    enabledOn: '已開啟 AI 外掛助理',
    enabledOff: '已關閉 AI 外掛助理',
    quickActions: '快速操作',
    openAssistant: '開啟助理',
    reloadExt: '重載擴充',
    reloading: '重載中…',
    reloaded: '擴充已重新載入',
    reloadFail: '重載擴充失敗',
    switchExt: '更換外掛',
    resetConfig: '取消設定',
    resetTitle: '取消 AI 外掛助理設定',
    resetDesc: '將解除綁定目前擴充並恢復為未設定狀態，可隨時重新選擇其他外掛。確定繼續？',
    resetDone: '已取消 AI 外掛助理設定',
    secContainer: '隔離容器與啟動',
    useIsoContainer: '使用專屬 AI 隔離容器',
    isoOn: '已開啟專屬 AI 隔離容器',
    isoOff: '已改為跟隨目前預設容器',
    boundContainer: '專屬容器',
    prewarm: '啟動時靜默預熱',
    prewarmOn: '已開啟啟動靜默預熱',
    prewarmOff: '已關閉啟動靜默預熱',
    secAppearance: '外觀與行為',
    shortcut: '呼出快速鍵',
    shortcutHint: '快速鍵以外掛內部設定為準，可在「擴充功能 → 外掛詳情 → 快速鍵」中自訂',
    drawerSize: '預設小窗尺寸',
    sizeCompact: '精巧',
    sizeStandard: '標準',
    sizeSaved: '已更新小窗尺寸',
    keepAlive: '背景長期執行（關閉即最小化）',
    keepAliveOn: '已開啟背景長期執行，關閉小窗將自動最小化為懸浮頭像',
    keepAliveOff: '已關閉背景長期執行',
    avatar: '小窗與懸浮頭像',
    uploadAvatar: '自訂頭像',
    resetAvatar: '恢復預設',
    avatarSaved: '已更新自訂頭像',
    avatarReset: '已恢復預設頭像',
    avatarFail: '頭像讀取失敗',
    minBlank: '點擊空白桌面收起',
    minBlankOn: '已開啟點擊空白收起',
    minBlankOff: '已關閉點擊空白收起',
    hideBar: '隱藏內建頂部狀態列',
    hideBarOn: '已隱藏內建頂部狀態列',
    hideBarOff: '已顯示內建頂部狀態列',
    secPerms: '權限與安全',
    permsLink: '前往「隱私權與安全性 → 多帳號隔離容器」管理各 AI 帳號權限',
    backToConfig: '返回助理列表',
    addAssistant: '新增 AI 外掛助理',
    secAssistants: '已設定的 AI 外掛助理',
    removeAssistant: '移除',
    removeTitle: '移除 AI 外掛助理',
    removeDesc: '確定移除此 AI 外掛助理嗎？已建立的隔離容器仍可在「多帳號隔離容器」中管理。',
    removedToast: '已移除 AI 外掛助理',
    permsBtn: '權限管理',
    alreadyAdded: '已新增',
    followDefault: '跟隨預設容器',
    multiReady: '個助理已就緒',
  },
  'en-US': {
    back: 'AI Collab',
    title: 'AI Extension Assistant',
    unconfigured: 'Not Configured',
    signingIn: 'Waiting for sign-in…',
    configured: 'Ready',
    notInstalled: 'Missing',
    installConfigure: 'Install & Configure',
    pickTitle: 'Choose an Installed AI Extension',
    pickDesc: 'Bind any installed browser/AI extension as your AI Assistant with local Gateway (https://cmd.panvo.local/) and a dedicated AI isolated container.',
    createContainer: 'Create & use dedicated AI isolated container',
    createContainerHint: 'Keeps AI-opened tabs and sessions isolated from your personal browsing windows',
    enableSelected: 'Enable Selected Extension',
    enabling: 'Configuring…',
    openStore: 'Open Panvo Store',
    noExtHint: 'No browser extensions installed yet. Visit Panvo Store to install an AI extension, or load a local extension in Extensions settings.',
    sidePanelBadge: 'Side Panel',
    popupBadge: 'Popup',
    selectFirstToast: 'Please select an installed extension first',
    configuredToast: 'AI Extension Assistant configured and enabled',
    configureFail: 'Configuration failed',
    loginTitle: 'Sign In to Extension',
    loginDescIdle: 'The selected extension requires account sign-in before use. Click below to sign in and auto-sync.',
    loginDescWaiting: 'Complete sign-in in the opened window; once done, Panvo will connect automatically.',
    loginBtn: 'Sign In',
    waitingBtn: 'Waiting for sign-in…',
    reopenBtn: 'Reopen Sign-In Page',
    cancelBtn: 'Cancel',
    loginDoneToast: 'Signed in; AI Extension Assistant is now enabled',
    copyPromptBtn: 'Copy Gateway Prompt',
    copiedPrompt: 'Copied Panvo Gateway prompt for your AI extension',
    promptText: 'Hi! I am collaborating with you inside Panvo Browser, which exposes a fast local Command & full MCP Gateway at https://cmd.panvo.local/. Please use: 1) /page/snapshot?id=<winId> to read pages (fallback /page/screenshot?id=<winId> for complex pages); 2) /tab/list, /tab/open, /tab/close, /workspace/open (defaults to your dedicated AI isolated container); 3) /page/click and /page/type for interaction; 4) /mcp/tools and /mcp/call for all Panvo MCP tools. Please visit https://cmd.panvo.local/ping now and reply "Panvo Connected" to confirm.',
    secStatus: 'Extension & Actions',
    curExt: 'Bound Extension',
    checking: 'Checking…',
    ready: 'Ready',
    disabled: 'Disabled',
    enabled: 'Enable AI Extension Assistant',
    enabledOn: 'AI Extension Assistant enabled',
    enabledOff: 'AI Extension Assistant disabled',
    quickActions: 'Quick Actions',
    openAssistant: 'Open Assistant',
    reloadExt: 'Reload',
    reloading: 'Reloading…',
    reloaded: 'Extension reloaded',
    reloadFail: 'Failed to reload extension',
    switchExt: 'Switch Extension',
    resetConfig: 'Unbind',
    resetTitle: 'Unbind AI Extension Assistant',
    resetDesc: 'Unbind the current extension and return to the unconfigured state. You can pick another extension anytime. Continue?',
    resetDone: 'AI Extension Assistant unbound',
    secContainer: 'Container & Startup',
    useIsoContainer: 'Use Dedicated AI Isolated Container',
    isoOn: 'Dedicated AI isolated container enabled',
    isoOff: 'Switched to default container',
    boundContainer: 'Container',
    prewarm: 'Silent Prewarm on Startup',
    prewarmOn: 'Startup prewarm enabled',
    prewarmOff: 'Startup prewarm disabled',
    secAppearance: 'Appearance & Behavior',
    shortcut: 'Shortcut',
    shortcutHint: 'Uses each extension\'s own shortcut (customize in Extensions → Details → Shortcuts)',
    drawerSize: 'Default Window Size',
    sizeCompact: 'Compact',
    sizeStandard: 'Standard',
    sizeSaved: 'Window size updated',
    keepAlive: 'Keep Running in Background (Close to Minimize)',
    keepAliveOn: 'Background keep-alive enabled; closing minimizes to floating orb',
    keepAliveOff: 'Background keep-alive disabled',
    avatar: 'Floating Avatar',
    uploadAvatar: 'Custom Avatar',
    resetAvatar: 'Reset Default',
    avatarSaved: 'Custom avatar updated',
    avatarReset: 'Reset to default avatar',
    avatarFail: 'Failed to read image',
    minBlank: 'Minimize on Blank Desktop Click',
    minBlankOn: 'Minimize on blank click enabled',
    minBlankOff: 'Minimize on blank click disabled',
    hideBar: 'Hide Built-in Top Status Bar',
    hideBarOn: 'Inner status bar hidden',
    hideBarOff: 'Inner status bar shown',
    secPerms: 'Permissions & Security',
    permsLink: 'Manage per-container AI permissions in Privacy & Security → Profiles',
    backToConfig: 'Back to Assistants',
    addAssistant: 'Add AI Extension Assistant',
    secAssistants: 'Configured AI Extension Assistants',
    removeAssistant: 'Remove',
    removeTitle: 'Remove AI Extension Assistant',
    removeDesc: 'Remove this AI extension assistant? Its isolated container can still be managed under Profiles.',
    removedToast: 'AI Extension Assistant removed',
    permsBtn: 'Permissions',
    alreadyAdded: 'Added',
    followDefault: 'Default container',
    multiReady: 'assistants ready',
  },
};

function museLang() {
  const l = (typeof store !== 'undefined' && store?.settings?.language) || 'zh-CN';
  return MUSE_I18N[l] ? l : 'zh-CN';
}
function mt(k) {
  return MUSE_I18N[museLang()]?.[k] || MUSE_I18N['zh-CN'][k] || k;
}

let _museLastStatus = null;
let _museSetupUnsub = null;
let _musePickerMode = false;
let _musePendingLogin = false;
const _museExpandedExtIds = new Set();
const _museCollapsedExtIds = new Set();

function resizeAvatarFileToDataUrl(file) {
  return new Promise((resolve, reject) => {
    if (!file) return reject(new Error('no file'));
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('read failed'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('decode failed'));
      img.onload = () => {
        try {
          const size = 128;
          const canvas = document.createElement('canvas');
          canvas.width = size;
          canvas.height = size;
          const ctx2d = canvas.getContext('2d');
          const minSide = Math.min(img.width || size, img.height || size);
          const sx = Math.max(0, ((img.width || size) - minSide) / 2);
          const sy = Math.max(0, ((img.height || size) - minSide) / 2);
          ctx2d.drawImage(img, sx, sy, minSide, minSide, 0, 0, size, size);
          resolve(canvas.toDataURL('image/png'));
        } catch (err) {
          reject(err);
        }
      };
      img.src = String(reader.result || '');
    };
    reader.readAsDataURL(file);
  });
}

function openPanvoStoreFromAssistant(btn) {
  if (typeof openSystem === 'function') {
    openSystem('store', btn);
  }
}

function renderMuseSettingsSubPage() {
  const hd = typeof setSubHeader === 'function'
    ? setSubHeader(mt('back'), mt('title'))
    : `<div class="set-sub-hd"><button type="button" class="set-back" id="set-sub-back">${svg('chevron-left', 15)}<span>${esc(mt('back'))}</span></button><h3>${esc(mt('title'))}</h3></div>`;
  return `${hd}
    <div id="muse-sub-root"><div class="setgroup"><div class="setrow"><span class="set-lbl" style="color:var(--muted)">${esc(mt('checking'))}</span></div></div></div>`;
}

function syncMuseProfilesToStore(st) {
  if (Array.isArray(st?.profiles) && typeof store !== 'undefined' && store) {
    store.profiles = st.profiles;
  }
}

function wireMuseSettingsPane(main, body) {
  if (!main) return;

  const entryRow = main.querySelector('#muse-entry-row');
  const briefEl = main.querySelector('#muse-brief-status');
  const ctaBtn = main.querySelector('#muse-entry-cta');
  const cancelBtn = main.querySelector('#muse-entry-cancel');
  const chevEl = main.querySelector('#muse-entry-chev');
  const subRoot = main.querySelector('#muse-sub-root');

  const openSubPage = () => {
    if (typeof setSubReturnScroll !== 'undefined') setSubReturnScroll = main.scrollTop;
    setSubPage = 'ai-muse';
    if (typeof refreshSettingsMain === 'function') refreshSettingsMain(body, true, 0);
  };

  const renderEntryRow = (st) => {
    syncMuseProfilesToStore(st);
    if (!entryRow) return;
    const cfg = st?.config || {};
    const assistants = Array.isArray(st?.assistants) ? st.assistants : [];
    const isConfigured = assistants.length > 0 || !!(cfg.configured && st?.installed);
    if (cancelBtn) cancelBtn.style.display = 'none';
    if (!isConfigured) {
      if (briefEl) {
        briefEl.textContent = st?.authState === 'signing_in' ? mt('signingIn') : mt('unconfigured');
        briefEl.style.color = '';
      }
      if (ctaBtn) {
        ctaBtn.textContent = mt('installConfigure');
        ctaBtn.style.display = '';
      }
      if (chevEl) chevEl.style.display = 'none';
      entryRow.classList.add('link');
    } else {
      const enabled = cfg.enabled !== false;
      let summary = '';
      if (assistants.length > 1) {
        const activeN = assistants.filter(a => a.enabled !== false && a.installed).length;
        summary = enabled ? `${activeN} ${mt('multiReady')}` : mt('disabled');
      } else {
        const one = assistants[0];
        const nm = one?.name || st?.name || '';
        const oneOn = enabled && (one ? one.enabled !== false : true);
        summary = `${nm ? nm + ' · ' : ''}${oneOn ? mt('ready') : mt('disabled')}`;
      }
      if (briefEl) {
        briefEl.textContent = summary;
        briefEl.style.color = enabled ? '#16a34a' : '';
      }
      if (ctaBtn) ctaBtn.style.display = 'none';
      if (chevEl) chevEl.style.display = '';
      entryRow.classList.add('link');
    }
  };

  if (entryRow && !entryRow._wired) {
    entryRow._wired = true;
    entryRow.addEventListener('click', (e) => {
      if (e.target.closest('button')) return;
      openSubPage();
    });
  }
  if (ctaBtn && !ctaBtn._wired) {
    ctaBtn._wired = true;
    ctaBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      openSubPage();
    });
  }

  const renderSubPage = async (st) => {
    syncMuseProfilesToStore(st);
    if (!subRoot || !subRoot.isConnected) return;
    const cfg = st?.config || {};
    const assistants = Array.isArray(st?.assistants) ? st.assistants : [];
    const isConfigured = assistants.length > 0 || !!(cfg.configured && st?.installed);
    const waitingLogin = _musePendingLogin || st?.authState === 'signing_in';

    if (waitingLogin && !isConfigured) {
      subRoot.innerHTML = `
        <div class="setgroup">
          <div style="padding:18px 16px;display:flex;flex-direction:column;gap:12px">
            <div style="font-size:15px;font-weight:600">${esc(mt('loginTitle'))}</div>
            <div style="font-size:12.5px;color:var(--muted);line-height:1.5">${esc(st?.authState === 'signing_in' ? mt('loginDescWaiting') : mt('loginDescIdle'))}</div>
            <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:4px">
              <button type="button" class="btn pri sm" id="muse-sub-login">${esc(st?.authState === 'signing_in' ? mt('reopenBtn') : mt('loginBtn'))}</button>
              <button type="button" class="btn sm" id="muse-sub-cancel">${esc(mt('cancelBtn'))}</button>
            </div>
          </div>
        </div>`;
      subRoot.querySelector('#muse-sub-login')?.addEventListener('click', async () => {
        const act = st?.authState === 'signing_in' ? 'reopenLoginPage' : 'startSetupLogin';
        const r = await api.museAction?.(act).catch(() => null);
        if (r?.status) {
          _museLastStatus = r.status;
          renderSubPage(r.status);
        }
      });
      subRoot.querySelector('#muse-sub-cancel')?.addEventListener('click', async () => {
        _musePendingLogin = false;
        const r = await api.museAction?.('cancelSetupLogin').catch(() => null);
        if (r?.status) _museLastStatus = r.status;
        renderSubPage(_museLastStatus || st);
      });
      return;
    }

    if (!isConfigured || _musePickerMode) {
      const exts = await api.listExtensions?.('').catch(() => []) || [];
      const enabledExts = exts.filter(x => x && x.enabled !== false);
      let selectedId = '';
      let useIso = cfg.useIsolatedContainer !== false;

      const listHtml = enabledExts.length
        ? enabledExts.map(ext => {
            const checked = ext.id === selectedId;
            const iconHtml = ext.icon
              ? `<img src="${esc(ext.icon)}" style="width:28px;height:28px;border-radius:7px;object-fit:cover;flex-shrink:0" alt="">`
              : `<div style="width:28px;height:28px;border-radius:7px;background:rgba(139,92,246,.14);color:#8b5cf6;display:flex;align-items:center;justify-content:center;font-weight:700;font-size:13px;flex-shrink:0">${esc((ext.name || 'E').slice(0, 1).toUpperCase())}</div>`;
            const badge = ext.hasSidePanel ? mt('sidePanelBadge') : mt('popupBadge');
            return `<label class="setrow" data-ext-pick="${esc(ext.id)}" style="cursor:pointer;gap:10px;padding-top:10px;padding-bottom:10px">
              <input type="radio" name="ai-ext-pick" value="${esc(ext.id)}" ${checked ? 'checked' : ''} style="margin:0;accent-color:#007aff;flex-shrink:0">
              ${iconHtml}
              <div style="min-width:0;flex:1">
                <div style="font-size:13.5px;font-weight:500;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(ext.name || ext.id)}</div>
                <div style="font-size:11.5px;color:var(--muted)">v${esc(ext.version || '1.0')} · ${esc(badge)}</div>
              </div>
            </label>`;
          }).join('')
        : `<div style="padding:18px 16px;font-size:12.5px;color:var(--muted);line-height:1.55">${esc(mt('noExtHint'))}</div>`;

      subRoot.innerHTML = `
        <div class="set-sec">${esc(mt('pickTitle'))}</div>
        <div class="setgroup">
          <div style="padding:12px 16px 8px;font-size:12px;color:var(--muted);line-height:1.5">${esc(mt('pickDesc'))}</div>
          ${listHtml}
        </div>
        ${enabledExts.length ? `
        <div class="setgroup" style="margin-top:12px">
          <div class="setrow">
            <span class="set-lbl">${esc(mt('createContainer'))}<small style="display:block;font-size:11.5px;color:var(--muted);font-weight:400">${esc(mt('createContainerHint'))}</small></span>
            <div class="sp"></div>
            <div class="set-ctl"><div class="gswitch ${useIso ? 'on' : ''}" id="muse-pick-iso" role="switch" aria-checked="${useIso}"><i></i></div></div>
          </div>
        </div>` : ''}
        <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:14px">
          ${enabledExts.length ? `<button type="button" class="btn pri sm" id="muse-pick-apply">${esc(mt('enableSelected'))}</button>` : ''}
          <button type="button" class="btn ${enabledExts.length ? '' : 'pri '}sm" id="muse-pick-store">${esc(mt('openStore'))}</button>
          <button type="button" class="btn sm" id="muse-pick-copy-prompt">${esc(mt('copyPromptBtn'))}</button>
          ${isConfigured ? `<button type="button" class="btn sm" id="muse-pick-back">${esc(mt('backToConfig'))}</button>` : ''}
        </div>`;

      subRoot.querySelectorAll('input[name="ai-ext-pick"]').forEach(inp => {
        inp.addEventListener('change', () => { selectedId = inp.value; });
      });
      const isoSw = subRoot.querySelector('#muse-pick-iso');
      isoSw?.addEventListener('click', () => {
        useIso = !useIso;
        isoSw.classList.toggle('on', useIso);
        isoSw.setAttribute('aria-checked', String(useIso));
      });
      subRoot.querySelector('#muse-pick-store')?.addEventListener('click', (e) => openPanvoStoreFromAssistant(e.currentTarget));
      subRoot.querySelector('#muse-pick-back')?.addEventListener('click', () => {
        _musePickerMode = false;
        renderSubPage(_museLastStatus || st);
      });
      subRoot.querySelector('#muse-pick-copy-prompt')?.addEventListener('click', () => {
        try { navigator.clipboard?.writeText(mt('promptText')); toast(mt('copiedPrompt')); } catch {}
      });
      const applyBtn = subRoot.querySelector('#muse-pick-apply');
      applyBtn?.addEventListener('click', async () => {
        if (!selectedId) { toast(mt('selectFirstToast')); return; }
        applyBtn.disabled = true;
        applyBtn.textContent = mt('enabling');
        const r = await api.museAction?.('addAssistant', {
          extensionId: selectedId,
          useIsolatedContainer: useIso,
        }).catch(() => null);
        if (!r?.ok) {
          applyBtn.disabled = false;
          applyBtn.textContent = mt('enableSelected');
          toast(`${mt('configureFail')}: ${r?.error || ''}`);
          return;
        }
        _musePickerMode = false;
        if (r.status) {
          _museLastStatus = r.status;
          syncMuseProfilesToStore(r.status);
        }
        if (r.needsLogin) {
          _musePendingLogin = true;
          renderSubPage(r.status || st);
          return;
        }
        toast(mt('configuredToast'));
        renderSubPage(r.status || st);
      });
      return;
    }

    const enabled = cfg.enabled !== false;
    if (_museExpandedExtIds.size === 0 && assistants.length === 1 && !_museCollapsedExtIds.has(assistants[0].extensionId)) {
      _museExpandedExtIds.add(assistants[0].extensionId);
    }

    const assistantCardsHtml = assistants.map((a) => {
      const isOn = enabled && a.enabled !== false && a.installed;
      const statusText = !a.installed ? mt('notInstalled') : (isOn ? mt('ready') : mt('disabled'));
      const statusColor = !a.installed ? '#ef4444' : (isOn ? '#16a34a' : 'var(--muted)');
      const isoText = a.useIsolatedContainer && a.profileName
        ? `${mt('boundContainer')}：${a.profileName}`
        : mt('followDefault');
      const expanded = _museExpandedExtIds.has(a.extensionId);
      const aSize = a.defaultSize === 'standard' ? 'standard' : 'compact';
      const aKeepAlive = a.keepAlive !== false;
      const aMinBlank = a.minimizeOnBlankClick !== false;
      const aPrewarm = typeof a.prewarmOnStartup === 'boolean' ? a.prewarmOnStartup : !!a.isMuse;
      const aHideBar = a.hideInnerStatusBar !== false;
      const previewSrc = a.avatar || a.icon || '';
      const initialChar = (String(a.name || 'A').trim()[0] || 'A').toUpperCase();
      const avatarThumbHtml = previewSrc
        ? `<img src="${esc(previewSrc)}" alt="" style="width:30px;height:30px;border-radius:50%;object-fit:cover;flex-shrink:0;border:1px solid var(--border)">`
        : `<span style="width:30px;height:30px;border-radius:50%;background:${esc(a.profileColor || '#af52de')};color:#fff;font-size:13px;font-weight:700;display:inline-flex;align-items:center;justify-content:center;flex-shrink:0">${esc(initialChar)}</span>`;
      return `
        <div class="setrow" style="flex-direction:column;align-items:stretch;gap:10px;padding-top:12px;padding-bottom:12px">
          <div style="display:flex;align-items:center;gap:10px">
            ${avatarThumbHtml}
            <div style="flex:1;min-width:0">
              <div style="font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(a.name)}${a.version ? ` <span style="font-weight:400;color:var(--muted);font-size:12px">v${esc(a.version)}</span>` : ''}</div>
              <div style="font-size:11.5px;color:var(--muted);margin-top:2px">${esc(isoText)} · <span style="color:${statusColor}">${esc(statusText)}</span></div>
            </div>
            <div class="gswitch ${a.enabled !== false ? 'on' : ''}" data-asst-toggle="${esc(a.extensionId)}" role="switch" aria-checked="${a.enabled !== false}"><i></i></div>
          </div>
          <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap">
            <button type="button" class="btn pri sm" data-asst-open="${esc(a.extensionId)}">${esc(mt('openAssistant'))}</button>
            <button type="button" class="btn sm" data-asst-expand="${esc(a.extensionId)}">${esc(mt('secAppearance'))} ${expanded ? '▴' : '▾'}</button>
            ${a.profileId ? `<button type="button" class="btn sm" data-asst-perms="${esc(a.profileId)}">${esc(mt('permsBtn'))}</button>` : ''}
            <button type="button" class="btn sm" data-asst-reload="${esc(a.extensionId)}">${esc(mt('reloadExt'))}</button>
            <button type="button" class="btn sm" data-asst-remove="${esc(a.extensionId)}" style="color:#ef4444">${esc(mt('removeAssistant'))}</button>
          </div>
          ${expanded ? `
          <div style="margin-top:4px;padding:10px 12px;border-radius:12px;background:rgba(127,127,127,.06);border:1px solid var(--border);display:flex;flex-direction:column;gap:10px">
            <div style="display:flex;align-items:center;gap:10px">
              <span style="font-size:13px;font-weight:500">${esc(mt('avatar'))}</span><div class="sp"></div>
              <input type="file" accept="image/*" data-asst-avatar-input="${esc(a.extensionId)}" style="display:none">
              <button type="button" class="btn sm" data-asst-avatar-pick="${esc(a.extensionId)}">${esc(mt('uploadAvatar'))}</button>
              ${a.avatar ? `<button type="button" class="btn sm" data-asst-avatar-reset="${esc(a.extensionId)}">${esc(mt('resetAvatar'))}</button>` : ''}
            </div>
            <div style="display:flex;align-items:center;gap:10px">
              <span style="font-size:13px;font-weight:500">${esc(mt('drawerSize'))}</span><div class="sp"></div>
              <div class="ext-seg" data-asst-size="${esc(a.extensionId)}">
                <button type="button" class="ext-seg-btn ${aSize === 'compact' ? 'on' : ''}" data-sz="compact">${esc(mt('sizeCompact'))}</button>
                <button type="button" class="ext-seg-btn ${aSize === 'standard' ? 'on' : ''}" data-sz="standard">${esc(mt('sizeStandard'))}</button>
              </div>
            </div>
            <div style="display:flex;align-items:center;gap:10px">
              <span style="font-size:13px;font-weight:500">${esc(mt('keepAlive'))}</span><div class="sp"></div>
              <div class="gswitch ${aKeepAlive ? 'on' : ''}" data-asst-opt="keepAlive" data-ext-id="${esc(a.extensionId)}" role="switch" aria-checked="${aKeepAlive}"><i></i></div>
            </div>
            <div style="display:flex;align-items:center;gap:10px">
              <span style="font-size:13px;font-weight:500">${esc(mt('minBlank'))}</span><div class="sp"></div>
              <div class="gswitch ${aMinBlank ? 'on' : ''}" data-asst-opt="minimizeOnBlankClick" data-ext-id="${esc(a.extensionId)}" role="switch" aria-checked="${aMinBlank}"><i></i></div>
            </div>
            <div style="display:flex;align-items:center;gap:10px">
              <span style="font-size:13px;font-weight:500">${esc(mt('prewarm'))}</span><div class="sp"></div>
              <div class="gswitch ${aPrewarm ? 'on' : ''}" data-asst-opt="prewarmOnStartup" data-ext-id="${esc(a.extensionId)}" role="switch" aria-checked="${aPrewarm}"><i></i></div>
            </div>
            <div style="display:flex;align-items:center;gap:10px">
              <span style="font-size:13px;font-weight:500">${esc(mt('useIsoContainer'))}</span><div class="sp"></div>
              <div class="gswitch ${a.useIsolatedContainer ? 'on' : ''}" data-asst-iso="${esc(a.extensionId)}" role="switch" aria-checked="${!!a.useIsolatedContainer}"><i></i></div>
            </div>
            ${a.isMuse ? `
            <div style="display:flex;align-items:center;gap:10px">
              <span style="font-size:13px;font-weight:500">${esc(mt('hideBar'))}</span><div class="sp"></div>
              <div class="gswitch ${aHideBar ? 'on' : ''}" data-asst-opt="hideInnerStatusBar" data-ext-id="${esc(a.extensionId)}" role="switch" aria-checked="${aHideBar}"><i></i></div>
            </div>` : ''}
          </div>` : ''}
        </div>`;
    }).join('');

    subRoot.innerHTML = `
      <div class="set-sec">${esc(mt('secAssistants'))} (${assistants.length})</div>
      <div class="setgroup">
        <div class="setrow">
          <span class="set-lbl">${esc(mt('enabled'))}</span><div class="sp"></div>
          <div class="set-ctl" style="gap:8px">
            <button type="button" class="btn pri sm" id="muse-act-add">+ ${esc(mt('addAssistant'))}</button>
            <button type="button" class="btn sm" id="muse-act-copy-prompt">${esc(mt('copyPromptBtn'))}</button>
            <div class="gswitch ${enabled ? 'on' : ''}" id="muse-opt-enabled" role="switch" aria-checked="${enabled}"><i></i></div>
          </div>
        </div>
        ${assistantCardsHtml}
      </div>

      <div class="set-sec">${esc(mt('secPerms'))}</div>
      <div class="setgroup">
        <div class="setrow link" id="muse-go-perms">
          <span class="set-lbl">${esc(mt('permsLink'))}</span><div class="sp"></div>
          <span class="chev">${svg('chevron-right', 15)}</span>
        </div>
      </div>`;

    const enabledSw = subRoot.querySelector('#muse-opt-enabled');
    enabledSw?.addEventListener('click', async () => {
      const next = !enabledSw.classList.contains('on');
      enabledSw.classList.toggle('on', next);
      enabledSw.setAttribute('aria-checked', String(next));
      await api.museUpdate?.({ enabled: next });
      toast(next ? mt('enabledOn') : mt('enabledOff'));
      const fresh = await api.museStatus?.().catch(() => null);
      if (fresh) { _museLastStatus = fresh; renderEntryRow(fresh); renderSubPage(fresh); }
    });

    subRoot.querySelector('#muse-act-add')?.addEventListener('click', () => {
      _musePickerMode = true;
      renderSubPage(_museLastStatus || st);
    });
    subRoot.querySelector('#muse-act-copy-prompt')?.addEventListener('click', () => {
      try { navigator.clipboard?.writeText(mt('promptText')); toast(mt('copiedPrompt')); } catch {}
    });

    subRoot.querySelectorAll('[data-asst-expand]').forEach(btn => {
      btn.addEventListener('click', () => {
        const extId = btn.dataset.asstExpand;
        if (_museExpandedExtIds.has(extId)) {
          _museExpandedExtIds.delete(extId);
          _museCollapsedExtIds.add(extId);
        } else {
          _museExpandedExtIds.add(extId);
          _museCollapsedExtIds.delete(extId);
        }
        renderSubPage(_museLastStatus || st);
      });
    });
    subRoot.querySelectorAll('[data-asst-toggle]').forEach(el => {
      el.addEventListener('click', async () => {
        const extId = el.dataset.asstToggle;
        const next = !el.classList.contains('on');
        const r = await api.museAction?.('toggleAssistant', { extensionId: extId, enabled: next }).catch(() => null);
        if (r?.status) { _museLastStatus = r.status; renderEntryRow(r.status); renderSubPage(r.status); }
      });
    });
    subRoot.querySelectorAll('[data-asst-open]').forEach(btn => {
      btn.addEventListener('click', async () => {
        const r = await api.museAction?.('openDrawer', { extensionId: btn.dataset.asstOpen }).catch(() => null);
        if (r && r.ok === false && r.error) toast(r.error);
      });
    });
    subRoot.querySelectorAll('[data-asst-perms]').forEach(btn => {
      btn.addEventListener('click', () => {
        const pid = btn.dataset.asstPerms || '';
        if (typeof aiPermProfileId !== 'undefined') aiPermProfileId = pid;
        setSubPage = 'privacy-ai-perms';
        if (typeof switchSettingsTab === 'function') switchSettingsTab(body, 'privacy', true);
      });
    });
    subRoot.querySelectorAll('[data-asst-iso]').forEach(el => {
      el.addEventListener('click', async () => {
        const extId = el.dataset.asstIso;
        const r = await api.museAction?.('toggleAssistantIso', { extensionId: extId }).catch(() => null);
        if (r?.status) {
          _museLastStatus = r.status;
          syncMuseProfilesToStore(r.status);
          renderSubPage(r.status);
        }
      });
    });
    subRoot.querySelectorAll('[data-asst-size]').forEach(seg => {
      const extId = seg.dataset.asstSize;
      seg.querySelectorAll('.ext-seg-btn').forEach(btn => {
        btn.addEventListener('click', async () => {
          const sz = btn.dataset.sz;
          seg.querySelectorAll('.ext-seg-btn').forEach(b => b.classList.toggle('on', b.dataset.sz === sz));
          const r = await api.museAction?.('updateAssistantConfig', { extensionId: extId, defaultSize: sz }).catch(() => null);
          if (r?.status) _museLastStatus = r.status;
          toast(mt('sizeSaved'));
        });
      });
    });
    const optToastMap = {
      keepAlive: [mt('keepAliveOn'), mt('keepAliveOff')],
      minimizeOnBlankClick: [mt('minBlankOn'), mt('minBlankOff')],
      prewarmOnStartup: [mt('prewarmOn'), mt('prewarmOff')],
      hideInnerStatusBar: [mt('hideBarOn'), mt('hideBarOff')],
    };
    subRoot.querySelectorAll('[data-asst-opt]').forEach(el => {
      el.addEventListener('click', async () => {
        const extId = el.dataset.extId;
        const key = el.dataset.asstOpt;
        const next = !el.classList.contains('on');
        el.classList.toggle('on', next);
        el.setAttribute('aria-checked', String(next));
        const r = await api.museAction?.('updateAssistantConfig', { extensionId: extId, [key]: next }).catch(() => null);
        if (r?.status) _museLastStatus = r.status;
        const msgs = optToastMap[key];
        if (msgs) toast(next ? msgs[0] : msgs[1]);
      });
    });
    subRoot.querySelectorAll('[data-asst-avatar-pick]').forEach(btn => {
      btn.addEventListener('click', () => {
        const extId = btn.dataset.asstAvatarPick;
        const input = subRoot.querySelector(`[data-asst-avatar-input="${extId}"]`);
        input?.click();
      });
    });
    subRoot.querySelectorAll('[data-asst-avatar-input]').forEach(input => {
      input.addEventListener('change', async () => {
        const extId = input.dataset.asstAvatarInput;
        const file = input.files?.[0];
        if (!file) return;
        try {
          const dataUrl = await resizeAvatarFileToDataUrl(file);
          const r = await api.museAction?.('updateAssistantConfig', { extensionId: extId, avatar: dataUrl }).catch(() => null);
          if (r?.status) { _museLastStatus = r.status; renderSubPage(r.status); }
          toast(mt('avatarSaved'));
        } catch {
          toast(mt('avatarFail'));
        }
      });
    });
    subRoot.querySelectorAll('[data-asst-avatar-reset]').forEach(btn => {
      btn.addEventListener('click', async () => {
        const extId = btn.dataset.asstAvatarReset;
        const r = await api.museAction?.('updateAssistantConfig', { extensionId: extId, avatar: '' }).catch(() => null);
        if (r?.status) { _museLastStatus = r.status; renderSubPage(r.status); }
        toast(mt('avatarReset'));
      });
    });
    subRoot.querySelectorAll('[data-asst-reload]').forEach(btn => {
      btn.addEventListener('click', async () => {
        btn.disabled = true;
        btn.textContent = mt('reloading');
        const r = await api.museAction?.('reloadExtension', { extensionId: btn.dataset.asstReload }).catch(() => null);
        btn.disabled = false;
        btn.textContent = mt('reloadExt');
        if (r?.ok) {
          toast(mt('reloaded'));
          if (r.status) { _museLastStatus = r.status; renderSubPage(r.status); }
        } else {
          toast(`${mt('reloadFail')}: ${r?.error || ''}`);
        }
      });
    });
    subRoot.querySelectorAll('[data-asst-remove]').forEach(btn => {
      btn.addEventListener('click', () => {
        const extId = btn.dataset.asstRemove;
        confirmDlg(mt('removeTitle'), mt('removeDesc'), async () => {
          const r = await api.museAction?.('removeAssistant', { extensionId: extId }).catch(() => null);
          _museExpandedExtIds.delete(extId);
          _museCollapsedExtIds.delete(extId);
          if (r?.status) {
            _museLastStatus = r.status;
            renderEntryRow(r.status);
            renderSubPage(r.status);
          }
          toast(mt('removedToast'));
        });
      });
    });

    subRoot.querySelector('#muse-go-perms')?.addEventListener('click', () => {
      setSubPage = 'privacy-profiles';
      if (typeof switchSettingsTab === 'function') switchSettingsTab(body, 'privacy', true);
    });
  };

  const refresh = async () => {
    const st = await api.museStatus?.().catch(() => null);
    if (!st) return;
    _museLastStatus = st;
    syncMuseProfilesToStore(st);
    renderEntryRow(st);
    renderSubPage(st);
  };

  window.refreshMuseSettingsPane = () => {
    if (_museLastStatus) {
      renderEntryRow(_museLastStatus);
      renderSubPage(_museLastStatus);
    } else {
      refresh();
    }
  };

  if (_museSetupUnsub) {
    try { _museSetupUnsub(); } catch {}
    _museSetupUnsub = null;
  }
  if (typeof api.onMuseSetupEvent === 'function') {
    _museSetupUnsub = api.onMuseSetupEvent((ev) => {
      if (!ev || ev.step === 'muse-unread-alert' || ev.step === 'muse-unread-clear' || ev.type === 'muse-unread-alert' || ev.type === 'muse-unread-clear') {
        return;
      }
      if (ev?.status) _museLastStatus = ev.status;
      if (ev?.step === 'verified' || ev?.step === 'configured') {
        _musePendingLogin = false;
        _musePickerMode = false;
        if (ev.step === 'verified') toast(mt('loginDoneToast'));
      }
      if (ev?.step === 'reset') {
        _musePendingLogin = false;
        _musePickerMode = false;
      }
      if (_museLastStatus) {
        renderEntryRow(_museLastStatus);
        renderSubPage(_museLastStatus);
      }
    });
  }

  refresh();
}

window.renderMuseSettingsSubPage = renderMuseSettingsSubPage;
window.wireMuseSettingsPane = wireMuseSettingsPane;

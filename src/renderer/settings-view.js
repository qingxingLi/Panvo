// System apps: Settings state, metadata & HTML templates
let setTab='general';
let setSubPage='';
let setSubReturnScroll=0;
let aiPermProfileId='';
let mcpCfgMode='stdio';
let notifyOpenKey='';
let setSearchQuery='';
const _isWinPlatform=typeof api!=='undefined'&&api?.platform==='win32';
const SHORTCUT_DEFS=[
  ['cmd-palette','聚焦搜索 / 命令','CmdOrCtrl+K'],
  ['focus-address','地址栏编辑','CmdOrCtrl+L'],
  ['new-window','新建窗口','CmdOrCtrl+N'],
  ['close-window','关闭当前标签','CmdOrCtrl+W'],
  ['switch-window','快速切换窗口',_isWinPlatform?'CmdOrCtrl+Tab':'Alt+Tab'],
  ['back','后退',_isWinPlatform?'Alt+ArrowLeft':'CmdOrCtrl+['],
  ['forward','前进',_isWinPlatform?'Alt+ArrowRight':'CmdOrCtrl+]'],
  ['reload','刷新页面','CmdOrCtrl+R'],
  ['hard-reload','强制刷新','Shift+CmdOrCtrl+R'],
  ['toggle-focus-mode','专注模式','Shift+CmdOrCtrl+F'],
  ['star-current','收藏到桌面','CmdOrCtrl+D'],
  ['reopen-tab','恢复关闭标签','Shift+CmdOrCtrl+T'],
  ['find','页内查找','CmdOrCtrl+F'],
  ['toggle-ai-agent','打开 / 关闭 AI 助理侧边栏','Shift+CmdOrCtrl+A'],
];
function formatAccelDisplay(accel){
  if(!accel)return '未设置';
  if(api?.platform==='win32'){
    return String(accel)
      .replace(/CmdOrCtrl\+|Cmd\+|Command\+|Control\+|Ctrl\+/gi,'Ctrl+')
      .replace(/Alt\+|Option\+/gi,'Alt+')
      .replace(/Shift\+/gi,'Shift+')
      .replace(/ArrowUp/gi,'↑').replace(/ArrowDown/gi,'↓').replace(/ArrowLeft/gi,'←').replace(/ArrowRight/gi,'→');
  }
  return String(accel)
    .replace(/CmdOrCtrl\+|Cmd\+|Command\+/gi,'⌘')
    .replace(/Shift\+/gi,'⇧')
    .replace(/Control\+|Ctrl\+/gi,'⌃')
    .replace(/Alt\+|Option\+/gi,'⌥')
    .replace(/ArrowUp/gi,'↑').replace(/ArrowDown/gi,'↓').replace(/ArrowLeft/gi,'←').replace(/ArrowRight/gi,'→');
}
const SYSTEM_RESERVED_ACCELS=_isWinPlatform?{
  'alt+tab':'系统切换窗口','alt+f4':'关闭应用','alt+space':'窗口系统菜单',
  'cmdorctrl+c':'系统复制','cmdorctrl+v':'系统粘贴','cmdorctrl+x':'系统剪切',
  'cmdorctrl+z':'系统撤销','cmdorctrl+a':'系统全选','cmdorctrl+,':'打开设置',
  'cmdorctrl+p':'打印页面',
}:{
  'cmdorctrl+q':'系统退出应用','cmdorctrl+h':'系统隐藏应用','cmdorctrl+tab':'系统切换应用',
  'cmdorctrl+space':'系统搜索','cmdorctrl+c':'系统复制','cmdorctrl+v':'系统粘贴',
  'cmdorctrl+x':'系统剪切','cmdorctrl+z':'系统撤销','cmdorctrl+a':'系统全选',
  'cmdorctrl+m':'窗口最小化','cmdorctrl+,':'打开设置','cmdorctrl+p':'打印页面',
};
function checkShortcutOccupancy(id,accel,curMap){
  const norm=String(accel||'').toLowerCase();
  if(!norm)return null;
  if(SYSTEM_RESERVED_ACCELS[norm])return {type:'system',reason:`已被系统占用（${SYSTEM_RESERVED_ACCELS[norm]}）`};
  const dup=SHORTCUT_DEFS.find(([oid,,def])=>oid!==id&&((curMap?.[oid]||def).toLowerCase()===norm));
  if(dup)return {type:'internal',reason:`与「${dup[1]}」冲突`};
  return null;
}
function eventToAccel(e){
  const k=e.key;
  if(['Meta','Control','Shift','Alt','CapsLock'].includes(k))return null;
  if(!e.metaKey&&!e.ctrlKey&&!e.altKey)return null;
  const isWin=api?.platform==='win32';
  const parts=[];
  if(isWin){
    if(e.ctrlKey)parts.push('CmdOrCtrl');
    if(e.altKey)parts.push('Alt');
    if(e.shiftKey)parts.push('Shift');
  }else{
    if(e.ctrlKey)parts.push('Control');
    if(e.altKey)parts.push('Alt');
    if(e.shiftKey)parts.push('Shift');
    if(e.metaKey)parts.push('CmdOrCtrl');
  }
  if(!parts.length)return null;
  let key=k.length===1?k.toUpperCase():k;
  if(key===' ')key='Space';
  parts.push(key);
  return parts.join('+');
}
const SET_GROUPS=[
  [
    {id:'general',name:'通用',icon:'settings',bg:'#8e8e93'},
    {id:'appearance',name:'外观与壁纸',icon:'sun',bg:'linear-gradient(180deg,#38bdf8,#007aff)'},
    {id:'desktop',name:'桌面与程序坞',icon:'layout-grid',bg:'linear-gradient(180deg,#6366f1,#4f46e5)'},
  ],
  [
    {id:'network',name:'网络与连接',icon:'globe',bg:'linear-gradient(180deg,#34c759,#16a34a)'},
    {id:'browser',name:'浏览器',icon:'monitor',bg:'linear-gradient(180deg,#0a84ff,#0051d5)'},
    {id:'extensions',name:'拓展插件',icon:'puzzle',bg:'linear-gradient(180deg,#14b8a6,#0f766e)'},
    {id:'ai',name:'AI 协同',icon:'monitor',bg:'linear-gradient(180deg,#06b6d4,#0891b2)'},
  ],
  [
    {id:'notifications',name:'通知与提醒',icon:'bell',bg:'linear-gradient(180deg,#ff453a,#e11d48)'},
    {id:'privacy',name:'隐私与安全',icon:'lock',bg:'linear-gradient(180deg,#a855f7,#7c3aed)'},
    {id:'permissions',name:'系统权限',icon:'shield',bg:'linear-gradient(180deg,#fb923c,#f97316)'},
  ],
  [
    {id:'about',name:'关于',icon:'info',bg:'#636366'},
  ],
];
const SET_SEARCH_INDEX=[
  {tab:'general',title:'默认搜索引擎',desc:'11 个内置引擎与自定义网址添加',kw:'搜索 引擎 必应 google bing 百度 自定义'},
  {tab:'general',title:'启动行为、关闭行为与默认浏览模式',desc:'恢复上次窗口、工作区自启、关闭主窗口最小化到托盘、自动手机/电脑模式阈值、设为默认浏览器',kw:'启动 恢复 工作区 关闭 托盘 后台 最小化 退出 默认浏览器 自动 手机 电脑 阈值'},
  {tab:'general',title:'下载设置',desc:'自定义下载保存目录与下载前询问',kw:'下载 路径 目录 保存 download'},
  {tab:'general',title:'语言与字体',desc:'界面语言、网页默认字体与字号调节',kw:'语言 字体 字号 font language'},
  {tab:'general',title:'快捷键速查',desc:'全局与窗口操作快捷键一览',kw:'快捷键 手势 ⌘ 键盘'},
  {tab:'appearance',title:'外观模式（浅色 / 深色 / 自动）',desc:'切换白天与黑夜主题',kw:'外观 主题 深色 浅色 暗黑 自动 dark light'},
  {tab:'appearance',title:'内置 Panvo 岛屿与海鸥壁纸',desc:'4 套珊瑚岛与海鸥主题高清壁纸 + 必应与本地壁纸',kw:'壁纸 必应 bing 每日 本地 岛屿 海鸥 panvo'},
  {tab:'desktop',title:'程序坞图标大小',desc:'调节底部程序坞图标尺寸',kw:'程序坞 dock 大小 图标'},
  {tab:'desktop',title:'桌面小组件与布局',desc:'管理桌面小组件、恢复默认布局或清空桌面',kw:'桌面 小组件 网格 布局 恢复 默认 清空'},
  {tab:'network',title:'网络代理设置',desc:'默认跟随系统代理，支持手动指定 HTTP / SOCKS5 代理端口',kw:'代理 网络 连接 clash surge tun 系统代理 地址 端口 7890 7897 socks5'},
  {tab:'network',title:'安全 DNS (DoH)',desc:'通过加密 HTTPS 解析域名，防止 DNS 劫持与污染',kw:'dns doh 安全 加密 阿里 腾讯 cloudflare 域名 解析'},
  {tab:'network',title:'始终优先使用 HTTPS',desc:'访问 HTTP 网页时自动尝试 HTTPS，失败自动回退，局域网除外',kw:'https 安全连接 加密 http 升级'},
  {tab:'browser',title:'后台窗口休眠与性能优化',desc:'内存节省程序、休眠时长、白名单、CDN 预连接与硬件加速',kw:'性能 休眠 内存 节省 白名单 预连接 硬件加速'},
  {tab:'browser',title:'已定制站点管理',desc:'集中查看与重置所有独立配置过的网站',kw:'站点 管理 独立 设置 重置 缩放 代理'},
  {tab:'browser',title:'Chromium 内核与登录态',desc:'查看内核版本与本地 Cookie 存储',kw:'浏览器 内核 chrome chromium cookie 登录'},
  {tab:'extensions',title:'拓展插件管理',desc:'已安装 Chrome 扩展列表、网站权限、顶栏固定与快捷键管理',kw:'插件 扩展 拓展 chrome extension 权限 固定 快捷键'},
  {tab:'ai',sub:'ai-agent',title:'内置 AI 助理',desc:'绑定自己的 API Key（DeepSeek / OpenAI / Claude / Gemini / Ollama 及中转站）、温度、最大步数与侧边栏快捷键',kw:'ai 助理 内置 agent deepseek openai claude gemini ollama api key base url 模型 快捷键 侧边栏'},
  {tab:'ai',sub:'ai-muse',title:'AI 插件助理',desc:'选择已安装的 AI 扩展插件、专属 AI 隔离容器、快捷键与窗口尺寸',kw:'ai 插件 助理 扩展 隔离容器 gateway 快捷键 抽屉 状态栏'},
  {tab:'ai',title:'AI 协同与本地 MCP 服务',desc:'内置本地 MCP 连接器、AI 独立隔离容器、Cursor / Claude 接入配置与人工接管',kw:'ai mcp 协同 agent 隔离容器 cursor claude gemini 自动化 人工接管 token 端口'},
  {tab:'notifications',title:'网页实时通知与提醒方式',desc:'横幅 / 提醒 / 无、提示音、消息预览、勿扰模式与角标控制',kw:'通知 提醒 横幅 声音 角标 勿扰 预览 实时 消息 notification alert'},
  {tab:'notifications',title:'网站通知管理与后台保活',desc:'按网站单独开关通知、设置提醒方式及关窗后后台实时保活',kw:'网站 通知 后台 保活 gmail 微信 飞书 钉钉 角标'},
  {tab:'privacy',sub:'privacy-profiles',title:'AI 权限管理',desc:'在「多账号隔离容器」中为每个 AI 账号独立配置插件助理权限、32 项 MCP 工具及文件下载权限',kw:'ai mcp 插件 助理 权限 工具 下载 上传 关闭 始终询问 始终允许 skill 容器'},
  {tab:'privacy',sub:'privacy-ai-audit',title:'AI 操作审计日志',desc:'查看并按客户端筛选所有 AI 工具调用历史记录',kw:'ai 审计 日志 记录 mcp'},
  {tab:'privacy',title:'浏览数据与 Cookie 清理',desc:'查看每个网站的 Cookie/数据大小并按项选择清理',kw:'隐私 浏览数据 cookie 缓存 清理 存储'},
  {tab:'privacy',title:'网页权限策略',desc:'按摄像头/麦克风/定位/通知/剪贴板自定义放行/询问/禁止',kw:'网站 权限 放行 询问 禁止 摄像头 麦克风 通知'},
  {tab:'privacy',title:'密码管理与自动填写',desc:'保存与自动填写网站账号密码',kw:'密码 账号 自动填写 保存 password'},
  {tab:'privacy',title:'启动台隐私空间密码',desc:'设置或修改隐私分组访问密码',kw:'隐私 空间 密码 锁 pin'},
  {tab:'permissions',title:'本地网络权限（内网 NAS）',desc:'访问局域网路由器 / 飞牛 NAS 等内网服务',kw:'权限 本地网络 内网 nas 192.168 局域网'},
  {tab:'permissions',title:'日历 / 摄像头 / 麦克风 / 录屏 / Touch ID',desc:'集中检测并跳转授权 macOS 系统权限',kw:'系统 权限 日历 摄像头 麦克风 录屏 屏幕录制 touchid 通知 文件'},
  {tab:'about',title:'关于 Panvo',desc:'正式版本号 V1.0、GitHub 检查更新、导出日志数据、问题反馈邮箱与内核信息',kw:'关于 版本 v1.0 更新 检查更新 自动更新 github 日志 导出日志 诊断 反馈 邮箱 email electron 数据目录 about panvo update log'},
];
function setTabLabel(id,fallback){
  const k='settings.tabs.'+id;
  if(typeof t==='function'){
    const v=t(k);
    if(v&&v!==k)return v;
  }
  return fallback||id;
}
function settingsHTML(){
  const sideHTML=SET_GROUPS.map(grp=>grp.map(it=>
    `<div class="setitem ${setTab===it.id?'on':''}" data-tab="${it.id}">
      <span class="set-ic" style="background:${it.bg}">${svg(it.icon,13)}</span>
      <span>${esc(setTabLabel(it.id,it.name))}</span>
    </div>`
  ).join('')).join('<div class="set-sep"></div>');
  return `<div class="settings">
   <div class="setside">
     <div class="me" id="set-me" title="${esc(t('app.aboutPanvo'))}">${tileHTML('Panvo',null,'app-window')}<div><b>Panvo</b><small>${esc(t('app.subtitle'))}</small></div></div>
     <div class="set-search">${svg('search',13)}<input id="set-q" value="${esc(setSearchQuery)}" placeholder="${esc(t('settings.searchPlaceholder'))}"></div>
     ${sideHTML}
   </div>
   <div class="setmain" id="setmain"><div class="set-inner setmain-anim">${settingsPane()}</div></div>
  </div>`;
}
function setSubHeader(parentName,title){
  return `<div class="set-sub-hd">
    <button type="button" class="set-back" id="set-sub-back">${svg('chevron-left',15)}<span>${esc(parentName)}</span></button>
    <h3>${esc(title)}</h3>
  </div>`;
}
function settingsPane(){
  const s=store.settings;
  const q=setSearchQuery.trim().toLowerCase();
  if(q){
    const hits=SET_SEARCH_INDEX.filter(it=>it.title.toLowerCase().includes(q)||it.desc.toLowerCase().includes(q)||it.kw.toLowerCase().includes(q));
    return `<h3>搜索结果</h3>
      ${hits.length?`<div class="set-sres">${hits.map(it=>{
        const meta=SET_GROUPS.flat().find(g=>g.id===it.tab);
        return `<div class="set-srow" data-jump="${it.tab}"${it.sub?` data-jump-sub="${it.sub}"`:''}>
          <span class="set-ic" style="width:26px;height:26px;border-radius:7px;display:flex;align-items:center;justify-content:center;color:#fff;background:${meta?.bg||'#8e8e93'}">${svg(meta?.icon||'settings',14)}</span>
          <span class="set-lbl" style="font-weight:500">${esc(it.title)}</span>
          <span class="set-val">${esc(meta?.name||'')}</span>
          <span class="chev">${svg('chevron-right',14)}</span>
        </div>`;
      }).join('')}</div>`:`<div class="setgroup"><div class="setrow" style="justify-content:center;color:var(--muted)">未找到匹配「${esc(setSearchQuery)}」的设置项</div></div>`}`;
  }

  if(setTab==='general'){
    const pubCount=(store.bookmarks||[]).filter(b=>!b.private).length;
    const allEngs=getAllEngines(),curEngId=getActiveEngine().id;
    const customEngs=Array.isArray(s.customEngines)?s.customEngines:[];
    if(setSubPage==='general-engines'){
      return `${setSubHeader('通用','自定义搜索引擎')}
        <div class="set-sec">已添加引擎</div>
        <div class="setgroup">
          ${customEngs.length?customEngs.map(en=>`
            <div class="setrow">
              <span class="set-lbl">${esc(en.name)}</span>
              <div class="sp"></div>
              <div class="set-ctl">
                ${en.id===curEngId?'<span class="perm-st ok">当前默认</span>':''}
                <select class="set-sel" data-eng-act="${esc(en.id)}" data-gs-action="1">
                  <option value="">操作…</option>
                  ${en.id===curEngId?'':'<option value="default">设为默认</option>'}
                  <option value="delete">删除引擎</option>
                </select>
              </div>
            </div>`).join(''):`<div class="setrow" style="color:var(--muted)">暂无自定义搜索引擎</div>`}
        </div>
        <div class="set-sec">添加新引擎</div>
        <div class="setgroup">
          <div class="set-eng-add">
            <input class="set-in" id="set-eng-name" placeholder="引擎名称" style="width:140px">
            <input class="set-in" id="set-eng-url" placeholder="搜索网址（含 {q}）" style="flex:1;min-width:180px">
            <button class="btn pri sm" id="set-eng-addbtn">添加引擎</button>
          </div>
        </div>`;
    }
    if(setSubPage==='general-shortcuts'){
      return `${setSubHeader('通用','快捷键管理')}
        <div class="set-sec">快捷键列表</div>
        <div class="setgroup">
          <div class="set-kbd-grid" id="set-kbd-grid">
            ${SHORTCUT_DEFS.map(([id,label,def])=>{
              const val=(s.shortcuts&&s.shortcuts[id])||def;
              return `<div class="set-kbd" data-sc-id="${id}" title="点击后按下新组合键，按 Esc 取消"><span>${label}</span><kbd>${esc(formatAccelDisplay(val))}</kbd></div>`;
            }).join('')}
          </div>
          <div class="setrow">
            <span class="set-lbl" id="set-kbd-status">快捷键维护</span>
            <div class="sp"></div>
            <div class="set-ctl">
              <select class="set-sel" id="set-kbd-act" data-gs-action="1">
                <option value="">选择操作…</option>
                <option value="check">检测占用冲突</option>
                <option value="reset">恢复全部默认</option>
              </select>
            </div>
          </div>
        </div>`;
    }
    return `<h3>通用</h3>
      <div class="set-sec">搜索引擎</div>
      <div class="setgroup">
        <div class="setrow">
          <span class="set-lbl">默认搜索引擎</span><div class="sp"></div>
          <div class="set-ctl">
            <select class="set-sel" id="set-eng-sel">
              ${allEngs.map(en=>`<option value="${esc(en.id)}"${en.id===curEngId?' selected':''}>${esc(en.name)}</option>`).join('')}
            </select>
          </div>
        </div>
        <div class="setrow link" data-sub="general-engines">
          <span class="set-lbl">自定义搜索引擎</span><div class="sp"></div>
          <div class="set-ctl"><span class="set-val">${customEngs.length} 个</span><span class="chev">${svg('chevron-right',15)}</span></div>
        </div>
      </div>
      <div class="set-sec">启动与浏览模式</div>
      <div class="setgroup">
        <div class="setrow">
          <span class="set-lbl">启动时行为</span><div class="sp"></div>
          <div class="set-ctl">
            <select class="set-sel" id="set-startup">
              <option value="blank"${(s.startupBehavior||'blank')==='blank'?' selected':''}>打开空白桌面</option>
              <option value="restore"${s.startupBehavior==='restore'?' selected':''}>恢复上次窗口</option>
              <option value="workspace"${s.startupBehavior==='workspace'?' selected':''}>自动打开工作区</option>
            </select>
          </div>
        </div>
        ${s.startupBehavior==='workspace'?`
        <div class="setrow">
          <span class="set-lbl">启动工作区套件</span><div class="sp"></div>
          <div class="set-ctl">
            <select class="set-sel" id="set-startup-ws">
              ${getWorkspaceGroups().map(g=>`<option value="${esc(g.id)}"${(s.startupWorkspaceId||getWorkspaceGroups()[0]?.id)===g.id?' selected':''}>${esc(g.name)} (${g.sites.length})</option>`).join('')}
            </select>
          </div>
        </div>`:''}
        ${_isWinPlatform?`
        <div class="setrow">
          <span class="set-lbl">关闭主窗口时</span><div class="sp"></div>
          <div class="set-ctl">
            <select class="set-sel" id="set-win-close-action">
              <option value="ask"${(!s.winCloseAction||s.winCloseAction==='ask')?' selected':''}>每次询问</option>
              <option value="tray"${s.winCloseAction==='tray'?' selected':''}>最小化到后台托盘</option>
              <option value="quit"${s.winCloseAction==='quit'?' selected':''}>直接退出 Panvo</option>
            </select>
          </div>
        </div>`:''}
        <div class="setrow">
          <span class="set-lbl">新窗口打开页面</span><div class="sp"></div>
          <div class="set-ctl">
            <select class="set-sel" id="set-newwin">
              <option value="newtab"${(!s.newWindowBehavior||s.newWindowBehavior==='newtab')?' selected':''}>Panvo 起始页</option>
              <option value="search"${s.newWindowBehavior==='search'?' selected':''}>默认搜索引擎</option>
              <option value="custom"${s.newWindowBehavior==='custom'?' selected':''}>指定网站首页</option>
            </select>
          </div>
        </div>
        ${s.newWindowBehavior==='custom'?`
        <div class="setrow">
          <span class="set-lbl">新窗口默认网址</span><div class="sp"></div>
          <div class="set-ctl">
            <input class="set-in" id="set-newwin-url" style="width:220px" placeholder="输入完整网址，例如 https://…" value="${esc(s.newWindowUrl||'')}">
          </div>
        </div>`:''}
        <div class="setrow">
          <span class="set-lbl">默认浏览模式</span><div class="sp"></div>
          <div class="set-ctl">
            <select class="set-sel" id="set-def-mode">
              <option value="auto"${s.defaultBrowseMode==='auto'?' selected':''}>自动适配</option>
              <option value="desktop"${(!s.defaultBrowseMode||s.defaultBrowseMode==='desktop')?' selected':''}>电脑版</option>
              <option value="mobile"${s.defaultBrowseMode==='mobile'?' selected':''}>手机版</option>
            </select>
          </div>
        </div>
        <div class="setrow">
          <span class="set-lbl">手机版宽度阈值</span><div class="sp"></div>
          <div class="set-ctl">
            <input type="range" id="set-auto-w" min="460" max="720" step="10" value="${s.autoMobileWidth||560}" style="width:130px">
            <span id="set-auto-w-v" class="set-val" style="width:42px;text-align:right;font-variant-numeric:tabular-nums">${s.autoMobileWidth||560}px</span>
          </div>
        </div>
        <div class="setrow">
          <span class="set-lbl">系统默认浏览器</span><div class="sp"></div>
          <div class="set-ctl">
            <span class="set-val" id="set-defbr-txt">检测中…</span>
            <button class="btn sm" id="set-defbr-btn">设为默认</button>
          </div>
        </div>
      </div>
      <div class="set-sec">下载设置</div>
      <div class="setgroup">
        <div class="setrow">
          <span class="set-lbl">下载保存位置</span><div class="sp"></div>
          <div class="set-ctl">
            <span class="set-val" id="set-dl-path">${esc(s.downloadDir||'~/Downloads')}</span>
            <select class="set-sel" id="set-dl-act" data-gs-action="1">
              <option value="">目录操作…</option>
              <option value="pick">更改保存目录…</option>
              <option value="open">${api?.platform==='win32'?'在资源管理器中打开':'在访达中打开'}</option>
            </select>
          </div>
        </div>
        <div class="setrow">
          <span class="set-lbl">下载前询问保存位置</span><div class="sp"></div>
          <div class="set-ctl"><div class="gswitch ${s.downloadAsk?'on':''}" id="sw-dl-ask" role="switch" aria-checked="${!!s.downloadAsk}"><i></i></div></div>
        </div>
      </div>
      <div class="set-sec">${esc(t('settings.general.languageAndFonts'))}</div>
      <div class="setgroup">
        <div class="setrow">
          <span class="set-lbl">${esc(t('settings.general.interfaceLanguage'))}</span><div class="sp"></div>
          <div class="set-ctl">
            <select class="set-sel" id="set-lang">
              <option value="system"${(!s.language||s.language==='system')?' selected':''}>${esc(t('settings.general.langSystem'))}</option>
              <option value="zh-CN"${s.language==='zh-CN'?' selected':''}>${esc(t('settings.general.langZhCN'))}</option>
              <option value="zh-TW"${s.language==='zh-TW'?' selected':''}>${esc(t('settings.general.langZhTW'))}</option>
              <option value="en-US"${s.language==='en-US'?' selected':''}>${esc(t('settings.general.langEnUS'))}</option>
            </select>
          </div>
        </div>
        <div class="setrow" id="set-lang-restart-row" style="display:none;background:rgba(0,122,255,.06)">
          <span class="set-lbl" style="font-size:12px;color:var(--muted)">${esc(t('settings.general.langLiveApplied'))}</span><div class="sp"></div>
          <div class="set-ctl"><button class="btn sm" id="set-lang-relaunch">${esc(t('settings.general.restartNow'))}</button></div>
        </div>
        <div class="setrow">
          <span class="set-lbl">${esc(t('settings.general.defaultWebFont'))}</span><div class="sp"></div>
          <div class="set-ctl">
            <select class="set-sel" id="set-font-family">
              <option value="system"${(!s.fontFamily||s.fontFamily==='system')?' selected':''}>${esc(t('settings.general.fontSystem'))}</option>
              <option value="-apple-system, 'PingFang SC', sans-serif"${s.fontFamily==="-apple-system, 'PingFang SC', sans-serif"?' selected':''}>${esc(t('settings.general.fontSans'))}</option>
              <option value="'Songti SC', Georgia, serif"${s.fontFamily==="'Songti SC', Georgia, serif"?' selected':''}>${esc(t('settings.general.fontSerif'))}</option>
              <option value="'SF Mono', Menlo, monospace"${s.fontFamily==="'SF Mono', Menlo, monospace"?' selected':''}>${esc(t('settings.general.fontMono'))}</option>
            </select>
          </div>
        </div>
        <div class="setrow">
          <span class="set-lbl">${esc(t('settings.general.defaultFontSize'))}</span><div class="sp"></div>
          <div class="set-ctl">
            <input type="range" id="set-font-size" min="13" max="22" value="${s.fontSize||16}" style="width:130px">
            <span id="set-font-size-v" class="set-val" style="width:36px;text-align:right;font-variant-numeric:tabular-nums">${s.fontSize||16}px</span>
          </div>
        </div>
      </div>
      <div class="set-sec">数据与快捷键</div>
      <div class="setgroup">
        <div class="setrow">
          <span class="set-lbl">已收藏网站</span><div class="sp"></div>
          <div class="set-ctl"><span class="set-val" style="font-variant-numeric:tabular-nums">${pubCount} 个</span></div>
        </div>
        <div class="setrow link" id="set-open-hist">
          <span class="set-lbl">浏览历史记录</span><div class="sp"></div>
          <div class="set-ctl"><span class="set-val">${(store.history||[]).filter(h=>!isPrivateHistoryUrl(h?.url)).length} 条</span><span class="chev">${svg('chevron-right',15)}</span></div>
        </div>
        <div class="setrow link" data-sub="general-shortcuts">
          <span class="set-lbl">自定义快捷键</span><div class="sp"></div>
          <div class="set-ctl"><span class="set-val">${SHORTCUT_DEFS.length} 项</span><span class="chev">${svg('chevron-right',15)}</span></div>
        </div>
      </div>`;
  }

  if(setTab==='appearance'||setTab==='wallpaper'){
    const th=s.theme||'system';
    const cw=String(s.customWallpaper||'');
    const isBuiltin=cw.startsWith('builtin:');
    const curBuiltinId=isBuiltin?cw.slice(8):'';
    const curBuiltin=isBuiltin?findPanvoWallpaper(curBuiltinId):null;
    const isRemote=/^https?:\/\//i.test(cw);
    const hasCustom=!!cw&&!isBuiltin;
    const thumbSrc=curBuiltin?panvoWallpaperDataUri(curBuiltin.id):(hasCustom?cw:(bingWall?.src||''));
    const curTitle=curBuiltin?curBuiltin.name:(isRemote?'自定义网络壁纸':(hasCustom?'本地自定义壁纸':(bingWall?.title||'必应每日壁纸')));
    const isDarkNow=document.body.classList.contains('dark');
    return `<h3>外观与壁纸</h3>
      <div class="set-sec">昼夜主题</div>
      <div class="setgroup">
        <div class="setrow">
          <span class="set-lbl">液态玻璃昼夜切换</span><div class="sp"></div>
          <div class="set-ctl">
            <div class="glass-theme-toggle ${isDarkNow?'is-dark':''}" id="glass-theme-toggle" role="switch" aria-checked="${isDarkNow}" title="点击切换昼夜外观">
              <i class="gtt-knob"></i>
              <span class="gtt-ic gtt-sun">${svg('sun',13)}</span>
              <span class="gtt-ic gtt-moon">${svg('moon',13)}</span>
            </div>
          </div>
        </div>
        <div class="theme-cards" id="theme-cards" style="border-top:1px solid var(--line)">
          <div class="theme-card ${th==='light'?'on':''}" data-v="light"><div class="tc-prev tc-light"><div class="tc-win"></div></div><span>浅色</span></div>
          <div class="theme-card ${th==='dark'?'on':''}" data-v="dark"><div class="tc-prev tc-dark"><div class="tc-win"></div></div><span>深色</span></div>
          <div class="theme-card ${th==='system'?'on':''}" data-v="system"><div class="tc-prev tc-auto"><div class="tc-win"></div></div><span>跟随系统</span></div>
        </div>
      </div>
      <div class="set-sec">当前壁纸</div>
      <div class="setgroup">
        <div class="setrow">
          <div class="wall-card" style="padding:4px 0;flex:1;align-items:center">
            <div class="wall-thumb" id="bing-thumb" style="${thumbSrc?`background-image:url('${esc(thumbSrc)}')`:''}"></div>
            <div class="wall-meta" style="display:flex;align-items:center;justify-content:space-between;gap:12px">
              <b id="bing-title" style="font-size:13.5px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(curTitle)}</b>
              <div class="set-ctl">
                <select class="set-sel" id="wall-act" data-gs-action="1">
                  <option value="">更换壁纸…</option>
                  <option value="next">换一张必应壁纸</option>
                  <option value="today">恢复今日必应</option>
                  <option value="local">选择本地图片…</option>
                </select>
              </div>
            </div>
          </div>
        </div>
      </div>
      <div class="set-sec">Panvo 专属壁纸</div>
      <div class="setgroup">
        <div class="wall-gallery">
          ${PANVO_WALLPAPERS.map(w=>`
            <div class="wall-opt${curBuiltinId===w.id?' on':''}" data-panvo-wall="${w.id}">
              <div class="wo-img" style="background-image:url('${esc(panvoWallpaperDataUri(w.id))}')"></div>
              <div class="wo-meta"><span>${esc(w.name)}</span></div>
            </div>`).join('')}
        </div>
      </div>`;
  }

  if(setTab==='desktop'){
    const ds=Math.min(64,Math.max(36,s.dockSize||48));
    return `<h3>桌面与程序坞</h3>
      <div class="set-sec">程序坞</div>
      <div class="setgroup">
        <div class="setrow">
          <span class="set-lbl">程序坞图标大小</span><div class="sp"></div>
          <div class="set-ctl">
            <input type="range" id="dock-size" min="36" max="64" value="${ds}" style="width:140px">
            <span id="dock-size-v" class="set-val" style="width:36px;text-align:right;font-variant-numeric:tabular-nums">${ds}px</span>
          </div>
        </div>
      </div>
      <div class="set-sec">桌面网格与小组件</div>
      <div class="setgroup">
        <div class="setrow link" id="set-open-widgets">
          <span class="set-lbl">管理桌面小组件</span><div class="sp"></div>
          <div class="set-ctl"><span class="chev">${svg('chevron-right',15)}</span></div>
        </div>
        <div class="setrow">
          <span class="set-lbl">桌面布局</span><div class="sp"></div>
          <div class="set-ctl">
            <button class="btn sm" id="set-desk-reset">恢复默认布局</button>
            <button class="btn sm danger" id="set-desk-clear">清空桌面</button>
          </div>
        </div>
      </div>`;
  }

  if(setTab==='network'){
    const dnsMode=String(s.secureDnsMode||'system');
    const httpsFirstOn=s.httpsFirst!==false;
    return `<h3>${esc(t('settings.network.title'))}</h3>
      <div class="set-sec">${esc(t('settings.network.proxySection'))}</div>
      <div class="setgroup">
        <div class="setrow">
          <span class="set-lbl">${esc(t('settings.network.currentProxyStatus'))}</span><div class="sp"></div>
          <div class="set-ctl">
            <span class="set-val" id="proxy-status-txt" style="max-width:240px">${esc(t('common.checking'))}</span>
            <button class="btn sm" id="btn-proxy-ref">${esc(t('settings.network.recheck'))}</button>
            <button class="btn sm" id="btn-sys-net">${esc(t('settings.network.systemNetworkSettings'))}</button>
          </div>
        </div>
        <div class="setrow">
          <span class="set-lbl">${esc(t('settings.network.customProxyAddress'))}</span><div class="sp"></div>
          <div class="set-ctl">
            <input class="set-in" id="in-customproxy" value="${esc(s.customProxy||'')}" placeholder="${esc(t('settings.network.customProxyPlaceholder'))}" style="width:260px">
          </div>
        </div>
      </div>
      <div class="set-sec">${esc(t('settings.network.securitySection'))}</div>
      <div class="setgroup">
        <div class="setrow">
          <span class="set-lbl">${esc(t('settings.network.secureDns'))}</span><div class="sp"></div>
          <div class="set-ctl">
            <select class="set-sel" id="set-dns-mode">
              <option value="system"${dnsMode==='system'?' selected':''}>${esc(t('settings.network.dnsSystem'))}</option>
              <option value="alidns"${dnsMode==='alidns'?' selected':''}>${esc(t('settings.network.dnsAli'))}</option>
              <option value="dnspod"${dnsMode==='dnspod'?' selected':''}>${esc(t('settings.network.dnsDnspod'))}</option>
              <option value="cloudflare"${dnsMode==='cloudflare'?' selected':''}>${esc(t('settings.network.dnsCloudflare'))}</option>
              <option value="custom"${dnsMode==='custom'?' selected':''}>${esc(t('settings.network.dnsCustom'))}</option>
            </select>
          </div>
        </div>
        ${dnsMode==='custom'?`
        <div class="setrow">
          <span class="set-lbl">${esc(t('settings.network.customDohUrl'))}</span><div class="sp"></div>
          <div class="set-ctl">
            <input class="set-in" id="in-dns-custom" value="${esc(s.secureDnsCustomUrl||'')}" placeholder="https://dns.alidns.com/dns-query" style="width:260px">
          </div>
        </div>`:''}
        <div class="setrow">
          <span class="set-lbl">${esc(t('settings.network.httpsFirst'))}</span><div class="sp"></div>
          <div class="set-ctl"><div class="gswitch ${httpsFirstOn?'on':''}" id="sw-https-first" role="switch" aria-checked="${httpsFirstOn}"><i></i></div></div>
        </div>
      </div>`;
  }

  if(setTab==='browser'){
    const spEntries=Object.entries(store.sitePrefs||{}).filter(([k,p])=>{
      if(!k||!p)return false;
      return (p.browseMode&&p.browseMode!=='desktop')||(p.proxyMode&&p.proxyMode!=='auto')||(p.zoom&&Math.abs(p.zoom-1)>=0.02)||p.muted||p.incognito||p.rememberLastUrl;
    });
    const wlList=[...new Set(String(s.tabSleepWhitelist||'').split(/[,，\s]+/).map(x=>x.trim().toLowerCase()).filter(Boolean))];
    const badgeOf=p=>{
      const tags=[];
      if(p.browseMode==='auto')tags.push('<span class="perm-st ok">自动模式</span>');
      else if(p.browseMode==='mobile')tags.push('<span class="perm-st sys">手机版</span>');
      else if(p.browseMode==='reader')tags.push('<span class="perm-st warn">阅读模式</span>');
      if(p.proxyMode==='direct')tags.push('<span class="perm-st ok">直连</span>');
      else if(p.proxyMode==='proxy')tags.push('<span class="perm-st warn">走代理</span>');
      if(p.zoom&&Math.abs(p.zoom-1)>=0.02)tags.push(`<span class="perm-st sys">${Math.round(p.zoom*100)}%</span>`);
      if(p.muted)tags.push('<span class="perm-st sys">静音</span>');
      if(p.incognito)tags.push('<span class="perm-st err">无痕</span>');
      return tags.join(' ');
    };
    if(setSubPage==='browser-whitelist'){
      return `${setSubHeader('浏览器','永不休眠白名单')}
        <div class="set-sec">添加域名</div>
        <div class="setgroup">
          <div class="set-eng-add">
            <input class="set-in" id="in-sleep-add" placeholder="输入域名或网址，回车添加" style="flex:1;min-width:180px">
            <button class="btn pri sm" id="btn-sleep-add">添加域名</button>
          </div>
          <div class="setrow">
            <span class="set-lbl">常用邮箱域名预设</span><div class="sp"></div>
            <div class="set-ctl"><button class="btn sm" id="btn-sleep-mail-preset">一键补全</button></div>
          </div>
        </div>
        <div class="set-sec">白名单列表（${wlList.length}）</div>
        <div class="setgroup">
          <div class="wl-tags" id="sleep-wl-tags" style="padding:12px 15px">
            ${wlList.length?wlList.map(d=>`<span class="wl-tag"><span>${esc(d)}</span><button type="button" data-rm-wl="${esc(d)}" title="移除">×</button></span>`).join(''):'<span style="font-size:12.5px;color:var(--muted)">暂无白名单域名</span>'}
          </div>
        </div>`;
    }
    if(setSubPage==='browser-sites'){
      return `${setSubHeader('浏览器','已定制站点管理')}
        <div class="set-sec">独立配置站点（${spEntries.length}）</div>
        <div class="setgroup">
          ${spEntries.length?spEntries.map(([k,p])=>`
            <div class="setrow">
              <span class="set-lbl">${esc(k)}</span>
              <div class="sp"></div>
              <div class="set-ctl">
                ${badgeOf(p)}
                <button class="btn sm" data-reset-sp="${esc(k)}">重置</button>
              </div>
            </div>`).join(''):'<div class="setrow" style="color:var(--muted)">暂无独立配置站点</div>'}
          ${spEntries.length?`<div class="setrow"><span class="set-lbl">重置全部站点配置</span><div class="sp"></div><div class="set-ctl"><button class="btn danger sm" id="btn-reset-all-sp">全部重置</button></div></div>`:''}
        </div>`;
    }
    const sleepCnt=winState.filter(x=>x.sleeping).length;
    return `<h3>浏览器</h3>
      <div class="set-sec">性能与内存节省</div>
      <div class="setgroup">
        <div class="setrow">
          <span class="set-lbl">后台窗口自动休眠</span><div class="sp"></div>
          <div class="set-ctl">
            <span class="set-val">休眠中 ${sleepCnt}</span>
            <div class="gswitch ${s.tabSleepEnabled!==false?'on':''}" id="sw-sleep" role="switch" aria-checked="${s.tabSleepEnabled!==false}"><i></i></div>
          </div>
        </div>
        <div class="setrow">
          <span class="set-lbl">闲置休眠时长</span><div class="sp"></div>
          <div class="set-ctl">
            <select class="set-sel" id="set-sleep-min">
              <option value="15"${Number(s.tabSleepMinutes)===15?' selected':''}>15 分钟</option>
              <option value="30"${(!s.tabSleepMinutes||Number(s.tabSleepMinutes)===30)?' selected':''}>30 分钟</option>
              <option value="60"${Number(s.tabSleepMinutes)===60?' selected':''}>60 分钟</option>
              <option value="120"${Number(s.tabSleepMinutes)===120?' selected':''}>2 小时</option>
            </select>
          </div>
        </div>
        <div class="setrow link" data-sub="browser-whitelist">
          <span class="set-lbl">永不休眠白名单</span><div class="sp"></div>
          <div class="set-ctl"><span class="set-val">${wlList.length} 个</span><span class="chev">${svg('chevron-right',15)}</span></div>
        </div>
        <div class="setrow">
          <span class="set-lbl">CDN 预连接与后退缓存</span><div class="sp"></div>
          <div class="set-ctl"><div class="gswitch ${s.perfPreconnect!==false?'on':''}" id="sw-preconnect" role="switch" aria-checked="${s.perfPreconnect!==false}"><i></i></div></div>
        </div>
      </div>
      <div class="set-sec">站点与内核</div>
      <div class="setgroup">
        <div class="setrow link" data-sub="browser-sites">
          <span class="set-lbl">已定制站点管理</span><div class="sp"></div>
          <div class="set-ctl"><span class="set-val">${spEntries.length} 个</span><span class="chev">${svg('chevron-right',15)}</span></div>
        </div>
        <div class="setrow">
          <span class="set-lbl">渲染内核</span><div class="sp"></div>
          <div class="set-ctl"><span class="set-val" id="chrome-ver">—</span></div>
        </div>
        <div class="setrow">
          <span class="set-lbl">登录状态持久化</span><div class="sp"></div>
          <div class="set-ctl"><span class="perm-st ok">已开启</span></div>
        </div>
        <div class="setrow">
          <span class="set-lbl">网页磁盘缓存</span><div class="sp"></div>
          <div class="set-ctl"><button class="btn sm" id="btn-clear-cache">清除缓存</button></div>
        </div>
      </div>`;
  }

  if(setTab==='extensions'){
    if(typeof window.renderExtSettingsPane==='function')return window.renderExtSettingsPane();
    return `<h3>拓展插件</h3><div class="setgroup"><div class="setrow" style="color:var(--muted)">正在读取…</div></div>`;
  }

  if(setTab==='ai'){
    if(setSubPage==='ai-agent'){
      const scVal=(s.shortcuts&&s.shortcuts['toggle-ai-agent'])||'Shift+CmdOrCtrl+A';
      return `${setSubHeader(setTabLabel('ai','AI 协同'),t('agent.configTitle'))}
        <div class="set-sec">${esc(t('agent.configSection'))}</div>
        <div class="setgroup">
          <div class="setrow">
            <span class="set-lbl">${esc(t('agent.providerLabel'))}</span><div class="sp"></div>
            <div class="set-ctl">
              <select class="set-sel" id="ag-cfg-provider">
                <option value="deepseek">DeepSeek</option>
                <option value="openai">OpenAI</option>
                <option value="anthropic">Anthropic (Claude)</option>
                <option value="gemini">Google Gemini</option>
                <option value="ollama">Ollama (Local)</option>
                <option value="custom">Custom (OpenAI Compatible)</option>
              </select>
            </div>
          </div>
          <div class="setrow">
            <span class="set-lbl">${esc(t('agent.baseUrlLabel'))}</span><div class="sp"></div>
            <div class="set-ctl"><input class="set-in" id="ag-cfg-baseurl" placeholder="${esc(t('agent.baseUrlPlaceholder'))}" style="width:250px"></div>
          </div>
          <div class="setrow">
            <span class="set-lbl">${esc(t('agent.modelLabel'))}</span><div class="sp"></div>
            <div class="set-ctl"><input class="set-in" id="ag-cfg-model" placeholder="${esc(t('agent.modelPlaceholder'))}" style="width:220px"></div>
          </div>
          <div class="setrow">
            <span class="set-lbl">${esc(t('agent.apiKeyLabel'))}</span><div class="sp"></div>
            <div class="set-ctl" style="gap:6px">
              <span class="set-val" id="ag-cfg-keyhint"></span>
              <input class="set-in" id="ag-cfg-apikey" type="password" autocomplete="off" placeholder="${esc(t('agent.apiKeyPlaceholder'))}" style="width:180px">
              <button type="button" class="btn pri sm" id="ag-cfg-savekey">${esc(t('agent.apiKeySave'))}</button>
              <button type="button" class="btn sm" id="ag-cfg-clearkey" style="display:none">${esc(t('agent.apiKeyClear'))}</button>
            </div>
          </div>
          <div class="setrow">
            <span class="set-lbl">${esc(t('agent.testConnection'))}</span><div class="sp"></div>
            <div class="set-ctl" style="gap:8px">
              <span class="set-val" id="ag-cfg-testres" style="max-width:260px"></span>
              <button type="button" class="btn sm" id="ag-cfg-testbtn">${esc(t('agent.testConnection'))}</button>
            </div>
          </div>
        </div>
        <div class="set-sec">${esc(t('agent.configBehaviorSection'))}</div>
        <div class="setgroup">
          <div class="setrow">
            <span class="set-lbl">${esc(t('agent.temperatureLabel'))}</span><div class="sp"></div>
            <div class="set-ctl">
              <input type="range" id="ag-cfg-temp" min="0" max="1.5" step="0.1" value="0.2" style="width:130px">
              <span class="set-val" id="ag-cfg-temp-v" style="width:36px;text-align:right;font-variant-numeric:tabular-nums">0.2</span>
            </div>
          </div>
          <div class="setrow">
            <span class="set-lbl">${esc(t('agent.maxStepsLabel'))}</span><div class="sp"></div>
            <div class="set-ctl"><input class="set-in" id="ag-cfg-maxsteps" type="number" min="1" max="40" value="12" style="width:88px;text-align:center"></div>
          </div>
          <div class="setrow">
            <span class="set-lbl">${esc(t('agent.assistantNameLabel'))}</span><div class="sp"></div>
            <div class="set-ctl"><input class="set-in" id="ag-cfg-name" maxlength="24" value="Panvo AI" style="width:180px"></div>
          </div>
          <div class="setrow">
            <span class="set-lbl">${esc(t('agent.assistantAvatarLabel'))}</span><div class="sp"></div>
            <div class="set-ctl">
              <select class="set-sel" id="ag-cfg-avatar">
                <option value="spark">${esc(t('agent.avatarSpark'))}</option>
                <option value="orbit">${esc(t('agent.avatarOrbit'))}</option>
                <option value="bot">${esc(t('agent.avatarBot'))}</option>
                <option value="leaf">${esc(t('agent.avatarLeaf'))}</option>
              </select>
            </div>
          </div>
          <div class="setrow link" id="ag-cfg-sc-row">
            <span class="set-lbl">${esc(t('agent.shortcutLabel'))}</span><div class="sp"></div>
            <div class="set-ctl"><kbd>${esc(formatAccelDisplay(scVal))}</kbd><span class="chev">${svg('chevron-right',15)}</span></div>
          </div>
          <div class="setrow">
            <span class="set-lbl" style="font-size:12px;color:var(--muted)">${esc(t('agent.isolationNotice'))}</span>
          </div>
        </div>`;
    }
    if(setSubPage==='ai-muse'&&typeof renderMuseSettingsSubPage==='function')return renderMuseSettingsSubPage();
    if(setSubPage==='ai-windows'){
      return `${setSubHeader('AI 协同','活跃 AI 协同窗口')}
        <div class="set-sec">运行中的协同窗口</div>
        <div class="setgroup" id="mcp-ai-wins">
          <div class="setrow" style="color:var(--muted)">正在读取…</div>
        </div>`;
    }
    if(setSubPage==='ai-clients'){
      return `${setSubHeader('AI 协同','多 AI 令牌管理')}
        <div class="setgroup">
          <div class="setrow">
            <span class="set-lbl">新增 AI 专属令牌</span><div class="sp"></div>
            <div class="set-ctl"><button class="btn pri sm" id="mcp-open-add-dlg">添加令牌</button></div>
          </div>
        </div>
        <div class="set-sec">已创建的令牌</div>
        <div class="setgroup ai-tok-panel" id="mcp-clients-list">
          <div style="font-size:12px;color:var(--muted)">正在读取…</div>
        </div>`;
    }
    return `<h3>AI 协同</h3>
      <div class="set-sec">AI 助理</div>
      <div class="setgroup">
        <div class="setrow link" data-sub="ai-agent">
          <span class="set-lbl nowrap">${esc(t('agent.configTitle'))}</span><div class="sp"></div>
          <div class="set-ctl" style="gap:8px">
            <span class="set-val" id="agent-brief-status">${esc(t('agent.configUnconfigured'))}</span>
            <span class="chev">${svg('chevron-right',15)}</span>
          </div>
        </div>
        <div class="setrow" id="muse-entry-row">
          <span class="set-lbl nowrap">AI 插件助理</span><div class="sp"></div>
          <div class="set-ctl" style="gap:8px">
            <span class="set-val" id="muse-brief-status">未配置</span>
            <button type="button" class="btn pri sm" id="muse-entry-cta" style="display:none">前往安装配置</button>
            <button type="button" class="btn sm" id="muse-entry-cancel" style="display:none">取消</button>
            <span class="chev" id="muse-entry-chev" style="display:none">${svg('chevron-right',15)}</span>
          </div>
        </div>
      </div>
      <div class="set-sec">本地 MCP 服务</div>
      <div class="setgroup">
        <div class="setrow">
          <span class="set-lbl">启用本地 MCP 服务</span><div class="sp"></div>
          <div class="set-ctl"><div class="gswitch" id="mcp-enable" role="switch" aria-checked="false"><i></i></div></div>
        </div>
        <div class="setrow">
          <span class="set-lbl">服务状态</span><div class="sp"></div>
          <div class="set-ctl"><span class="set-val" id="mcp-status-val">读取中…</span></div>
        </div>
        <div class="setrow">
          <span class="set-lbl">监听端口</span><div class="sp"></div>
          <div class="set-ctl">
            <input class="set-in" id="mcp-port" type="number" min="1024" max="65535" value="19527" style="width:104px;text-align:center">
            <button class="btn sm" id="mcp-port-save">应用端口</button>
          </div>
        </div>
        <div class="setrow">
          <span class="set-lbl">主访问令牌</span><div class="sp"></div>
          <div class="set-ctl">
            <span class="set-val" id="mcp-token-txt" style="font-family:ui-monospace,SFMono-Regular,Menlo,monospace;max-width:130px">—</span>
            <select class="set-sel" id="mcp-token-act" data-gs-action="1">
              <option value="">令牌操作…</option>
              <option value="copy">复制令牌</option>
              <option value="regen">重新生成令牌</option>
            </select>
          </div>
        </div>
      </div>
      <div class="set-sec">多 AI 独立令牌与权限分级</div>
      <div class="setgroup">
        <div class="setrow">
          <span class="set-lbl">新增 AI 专属令牌</span><div class="sp"></div>
          <div class="set-ctl"><button class="btn pri sm" id="mcp-open-add-dlg">添加令牌</button></div>
        </div>
        <div class="setrow link" data-sub="ai-clients">
          <span class="set-lbl">多 AI 令牌管理</span><div class="sp"></div>
          <div class="set-ctl"><span class="set-val" id="mcp-clients-cnt">0 个</span><span class="chev">${svg('chevron-right',15)}</span></div>
        </div>
      </div>
      <div class="set-sec">外部客户端接入</div>
      <div class="setgroup">
        <div class="setrow">
          <span class="set-lbl">接入协议</span><div class="sp"></div>
          <div class="set-ctl">
            <select class="set-sel" id="mcp-cfg-mode">
              <option value="stdio"${mcpCfgMode==='stdio'?' selected':''}>Stdio 桥接</option>
              <option value="http"${mcpCfgMode==='http'?' selected':''}>Streamable HTTP</option>
            </select>
          </div>
        </div>
        <div style="padding:10px 15px 4px">
          <pre class="mcp-code" id="mcp-cfg-json">正在生成配置…</pre>
        </div>
        <div class="setrow">
          <span class="set-lbl">客户端配置 JSON</span><div class="sp"></div>
          <div class="set-ctl"><button class="btn pri sm" id="mcp-copy-cfg">复制配置</button></div>
        </div>
      </div>
      <div class="set-sec">窗口、下载与隔离容器</div>
      <div class="setgroup">
        <div class="setrow link" data-sub="ai-windows">
          <span class="set-lbl">活跃 AI 协同窗口</span><div class="sp"></div>
          <div class="set-ctl"><span class="set-val" id="mcp-ai-cnt">0 个</span><span class="chev">${svg('chevron-right',15)}</span></div>
        </div>
        <div class="setrow">
          <span class="set-lbl">AI 下载保存目录</span><div class="sp"></div>
          <div class="set-ctl">
            <span class="set-val" id="mcp-dl-dir" style="max-width:190px">~/Downloads/Panvo-AI</span>
            <button class="btn sm" id="mcp-pick-dl">选择目录</button>
          </div>
        </div>
        <div class="setrow">
          <span class="set-lbl">默认开窗位置</span><div class="sp"></div>
          <div class="set-ctl">
            <select class="set-sel" id="mcp-default-location">
              <option value="desktop">桌面固定小窗</option>
              <option value="drawer">收入侧边抽屉</option>
            </select>
          </div>
        </div>
        <div class="setrow">
          <span class="set-lbl">闲置自动关闭</span><div class="sp"></div>
          <div class="set-ctl">
            <select class="set-sel" id="mcp-idle-close">
              <option value="0">不自动关闭</option>
              <option value="5">5 分钟</option>
              <option value="10">10 分钟</option>
              <option value="15">15 分钟</option>
              <option value="30">30 分钟</option>
              <option value="60">1 小时</option>
            </select>
          </div>
        </div>
        <div class="setrow">
          <span class="set-lbl">AI 默认隔离容器数据</span><div class="sp"></div>
          <div class="set-ctl"><button class="btn danger sm" id="mcp-clear-data">立即清理</button></div>
        </div>
      </div>`;
  }

  if(setTab==='notifications'){
    const nc=Object.assign({enabled:true,dnd:false,style:'banner',sound:true,preview:'always',badge:true,unreadFallback:true,cooldownSec:12},s.notifications||{});
    const nSites=store.notifySites||{};
    const bgSites=badgeBgSites||{};
    const siteMap=new Map();
    const addCand=(url,title,prio)=>{
      const sk=siteKeyOf(url);if(!sk)return;
      const prev=siteMap.get(sk);
      if(!prev||prio>prev.prio)siteMap.set(sk,{siteKey:sk,url:url||prev?.url||('https://'+sk),title:title||prev?.title||sk,prio});
    };
    (store.bookmarks||[]).forEach(b=>addCand(b.url,b.title,2));
    [...windows.values()].forEach(w=>{if(w.kind==='web'&&w.url)addCand(w.url,w.title,1)});
    Object.entries(bgSites).forEach(([sk,v])=>addCand(v?.url||('https://'+sk),v?.title||sk,3));
    Object.entries(nSites).forEach(([sk,v])=>addCand(v?.url||('https://'+sk),v?.title||sk,4));
    const allSites=[...siteMap.values()].sort((a,b)=>{
      const ac=(nSites[a.siteKey]?2:0)+(bgSites[a.siteKey]?1:0);
      const bc=(nSites[b.siteKey]?2:0)+(bgSites[b.siteKey]?1:0);
      if(bc!==ac)return bc-ac;
      return (a.title||a.siteKey).localeCompare(b.title||b.siteKey,'zh-CN');
    });
    const styleLabel=v=>v==='alert'?'提醒':v==='none'?'无':'横幅';
    if(setSubPage==='notify-sites'){
      const siteRowsHTML=allSites.length?allSites.map(item=>{
        const sk=item.siteKey,cfg=nSites[sk]||null;
        const isOn=!cfg||cfg.enabled!==false;
        const isBg=!!bgSites[sk];
        const bdg=siteBadges[sk];
        const bdgTxt=bdg?(bdg.count>0?(bdg.count>99?'99+':String(bdg.count)):'•'):'';
        const expanded=notifyOpenKey===sk;
        const stVal=cfg?.style||'inherit';
        const sndVal=cfg&&typeof cfg.sound==='boolean'?String(cfg.sound):'inherit';
        const bdgVal=cfg&&typeof cfg.badge==='boolean'?String(cfg.badge):'inherit';
        const prvVal=cfg?.preview||'inherit';
        return `<div class="nsite-item" data-nsk="${esc(sk)}">
          <div class="nsite-head" data-nexp="${esc(sk)}">
            <div class="nsite-ic">${tileHTML(item.title,item.url)}</div>
            <div class="nsite-meta">
              <div class="nsite-name"><span>${esc(item.title)}</span>${bdgTxt?`<span class="nsite-pill">${esc(bdgTxt)}</span>`:''}${isBg?`<span class="nsite-pill bg">保活</span>`:''}</div>
            </div>
            <span class="gswitch ${isOn?'on':''}" data-nsite-toggle="${esc(sk)}" data-nurl="${esc(item.url)}" data-ntitle="${esc(item.title)}" role="switch" aria-checked="${isOn}"><i></i></span>
            <span class="chev" style="transform:${expanded?'rotate(90deg)':'none'};transition:transform .16s">${svg('chevron-right',14)}</span>
          </div>
          ${expanded?`<div class="nsite-cfg">
            <div class="setrow" style="padding:8px 0">
              <span class="set-lbl">提醒方式</span><div class="sp"></div>
              <div class="set-ctl"><select class="set-sel" data-ncfg="style" data-nsk="${esc(sk)}" data-nurl="${esc(item.url)}" data-ntitle="${esc(item.title)}">
                <option value="inherit"${stVal==='inherit'?' selected':''}>跟随全局（${styleLabel(nc.style)}）</option>
                <option value="banner"${stVal==='banner'?' selected':''}>横幅</option>
                <option value="alert"${stVal==='alert'?' selected':''}>提醒</option>
                <option value="none"${stVal==='none'?' selected':''}>无</option>
              </select></div>
            </div>
            <div class="setrow" style="padding:8px 0">
              <span class="set-lbl">提示音</span><div class="sp"></div>
              <div class="set-ctl"><select class="set-sel" data-ncfg="sound" data-nsk="${esc(sk)}" data-nurl="${esc(item.url)}" data-ntitle="${esc(item.title)}">
                <option value="inherit"${sndVal==='inherit'?' selected':''}>跟随全局</option>
                <option value="true"${sndVal==='true'?' selected':''}>开启</option>
                <option value="false"${sndVal==='false'?' selected':''}>静音</option>
              </select></div>
            </div>
            <div class="setrow" style="padding:8px 0">
              <span class="set-lbl">图标角标</span><div class="sp"></div>
              <div class="set-ctl"><select class="set-sel" data-ncfg="badge" data-nsk="${esc(sk)}" data-nurl="${esc(item.url)}" data-ntitle="${esc(item.title)}">
                <option value="inherit"${bdgVal==='inherit'?' selected':''}>跟随全局</option>
                <option value="true"${bdgVal==='true'?' selected':''}>显示</option>
                <option value="false"${bdgVal==='false'?' selected':''}>隐藏</option>
              </select></div>
            </div>
            <div class="setrow" style="padding:8px 0">
              <span class="set-lbl">消息预览</span><div class="sp"></div>
              <div class="set-ctl"><select class="set-sel" data-ncfg="preview" data-nsk="${esc(sk)}" data-nurl="${esc(item.url)}" data-ntitle="${esc(item.title)}">
                <option value="inherit"${prvVal==='inherit'?' selected':''}>跟随全局</option>
                <option value="always"${prvVal==='always'?' selected':''}>始终显示</option>
                <option value="whenActive"${prvVal==='whenActive'?' selected':''}>仅激活时</option>
                <option value="never"${prvVal==='never'?' selected':''}>从不显示</option>
              </select></div>
            </div>
            <div class="setrow" style="padding:8px 0">
              <span class="set-lbl">关窗后后台保活</span><div class="sp"></div>
              <div class="set-ctl"><span class="gswitch ${isBg?'on':''}" data-nbg-toggle="${esc(sk)}" data-nurl="${esc(item.url)}" data-ntitle="${esc(item.title)}" role="switch" aria-checked="${isBg}"><i></i></span></div>
            </div>
            <div class="setrow" style="padding:8px 0">
              <span class="set-lbl">站点操作</span><div class="sp"></div>
              <div class="set-ctl"><select class="set-sel" data-nsite-act="${esc(sk)}" data-nurl="${esc(item.url)}" data-ntitle="${esc(item.title)}" data-gs-action="1">
                <option value="">选择操作…</option>
                <option value="test">发送测试通知</option>
                <option value="open">打开网站</option>
                <option value="clear">清除未读角标</option>
                <option value="reset">恢复默认规则</option>
              </select></div>
            </div>
          </div>`:''}
        </div>`;
      }).join(''):'<div class="setrow" style="color:var(--muted)">暂无已配置通知的网站</div>';
      return `${setSubHeader('通知与提醒','网站通知管理')}
        <div class="set-sec">添加网站</div>
        <div class="setgroup">
          <div class="set-eng-add">
            <input class="set-in" id="n-add-url" placeholder="网站域名或网址" style="flex:1;min-width:160px">
            <input class="set-in" id="n-add-title" placeholder="名称（可选）" style="width:120px">
            <button class="btn pri sm" id="n-add-btn">添加网站</button>
          </div>
        </div>
        <div class="set-sec">网站列表（${allSites.length}）</div>
        <div class="setgroup" id="n-site-list">${siteRowsHTML}</div>`;
    }
    return `<h3>通知与提醒</h3>
      <div class="set-sec">全局提醒</div>
      <div class="setgroup">
        <div class="setrow">
          <span class="set-lbl">允许网页发送通知</span><div class="sp"></div>
          <div class="set-ctl"><span class="gswitch ${nc.enabled?'on':''}" id="n-sw-enabled" role="switch" aria-checked="${nc.enabled}"><i></i></span></div>
        </div>
        <div class="setrow">
          <span class="set-lbl">勿扰模式</span><div class="sp"></div>
          <div class="set-ctl"><span class="gswitch ${nc.dnd?'on':''}" id="n-sw-dnd" role="switch" aria-checked="${nc.dnd}"><i></i></span></div>
        </div>
        <div class="nstyle-cards">
          <div class="nstyle-card ${nc.style==='none'?'on':''}" data-nstyle="none">
            <div class="ns-prev"><div class="ns-bar"></div></div>
            <b>无</b>
          </div>
          <div class="nstyle-card ${nc.style==='banner'?'on':''}" data-nstyle="banner">
            <div class="ns-prev"><div class="ns-bar"></div><div class="ns-toast"><i></i><em></em></div></div>
            <b>横幅</b>
          </div>
          <div class="nstyle-card ${nc.style==='alert'?'on':''}" data-nstyle="alert">
            <div class="ns-prev"><div class="ns-bar"></div><div class="ns-toast alert"><div class="ns-top"><i></i><em></em></div><div class="ns-btns"><span></span><span></span></div></div></div>
            <b>提醒</b>
          </div>
        </div>
        <div class="setrow">
          <span class="set-lbl">播放通知提示音</span><div class="sp"></div>
          <div class="set-ctl"><span class="gswitch ${nc.sound?'on':''}" id="n-sw-sound" role="switch" aria-checked="${nc.sound}"><i></i></span></div>
        </div>
        <div class="setrow">
          <span class="set-lbl">显示消息预览</span><div class="sp"></div>
          <div class="set-ctl">
            <select class="set-sel" id="n-sel-preview">
              <option value="always"${nc.preview==='always'?' selected':''}>始终显示</option>
              <option value="whenActive"${nc.preview==='whenActive'?' selected':''}>仅窗口激活时</option>
              <option value="never"${nc.preview==='never'?' selected':''}>从不显示</option>
            </select>
          </div>
        </div>
        <div class="setrow">
          <span class="set-lbl">桌面与程序坞角标</span><div class="sp"></div>
          <div class="set-ctl"><span class="gswitch ${nc.badge?'on':''}" id="n-sw-badge" role="switch" aria-checked="${nc.badge}"><i></i></span></div>
        </div>
        <div class="setrow">
          <span class="set-lbl">未读数上升兜底提醒</span><div class="sp"></div>
          <div class="set-ctl"><span class="gswitch ${nc.unreadFallback?'on':''}" id="n-sw-fallback" role="switch" aria-checked="${nc.unreadFallback}"><i></i></span></div>
        </div>
        <div class="setrow">
          <span class="set-lbl">防刷屏冷却时间</span><div class="sp"></div>
          <div class="set-ctl">
            <select class="set-sel" id="n-sel-cd">
              <option value="0"${Number(nc.cooldownSec)===0?' selected':''}>不限制</option>
              <option value="5"${Number(nc.cooldownSec)===5?' selected':''}>5 秒</option>
              <option value="12"${Number(nc.cooldownSec)===12?' selected':''}>12 秒</option>
              <option value="30"${Number(nc.cooldownSec)===30?' selected':''}>30 秒</option>
              <option value="60"${Number(nc.cooldownSec)===60?' selected':''}>60 秒</option>
            </select>
          </div>
        </div>
      </div>
      <div class="set-sec">网站与诊断</div>
      <div class="setgroup">
        <div class="setrow link" data-sub="notify-sites">
          <span class="set-lbl">网站通知管理</span><div class="sp"></div>
          <div class="set-ctl"><span class="set-val">${allSites.length} 个</span><span class="chev">${svg('chevron-right',15)}</span></div>
        </div>
        <div class="setrow">
          <span class="set-lbl">测试与系统设置</span><div class="sp"></div>
          <div class="set-ctl">
            <select class="set-sel" id="n-quick-act" data-gs-action="1">
              <option value="">选择操作…</option>
              <option value="test">发送测试通知</option>
              <option value="mac">${api?.platform==='win32'?'Windows 通知设置':'macOS 通知设置'}</option>
            </select>
          </div>
        </div>
      </div>`;
  }

  if(setTab==='privacy'){
    const hasPin=!!s.privacyPinHash;
    const privCount=(store.bookmarks||[]).filter(b=>b.private).length;
    const rules=Object.assign({camera:'ask',microphone:'ask',geolocation:'ask',notifications:'allow',clipboard:'ask',mediaKeySystem:'allow'},s.sitePermRules||{});
    const permItems=[
      ['camera','摄像头'],
      ['microphone','麦克风'],
      ['geolocation','地理位置'],
      ['notifications','桌面通知'],
      ['clipboard','剪贴板读写'],
      ['mediaKeySystem','受保护媒体 (DRM)'],
    ];
    const selRule=(k,v)=>`<select class="set-sel" data-prule="${k}">
      <option value="allow"${v==='allow'?' selected':''}>默认放行</option>
      <option value="ask"${v==='ask'?' selected':''}>询问批准</option>
      <option value="deny"${v==='deny'?' selected':''}>禁止放行</option>
    </select>`;
    if(setSubPage==='privacy-sites'){
      return `${setSubHeader('隐私与安全','网站数据与 Cookie')}
        <div class="set-sec">快速清理</div>
        <div class="setgroup">
          <div class="setrow">
            <span class="set-lbl">存储占用统计</span><div class="sp"></div>
            <div class="set-ctl">
              <span class="set-val" id="sd-summary">统计中…</span>
              <button class="btn sm" id="sd-refresh">刷新</button>
            </div>
          </div>
          <div class="sd-checks">
            <label><input type="checkbox" id="sd-c-cookie" checked> Cookie</label>
            <label><input type="checkbox" id="sd-c-cache" checked> 网页缓存</label>
            <label><input type="checkbox" id="sd-c-storage"> 本地存储</label>
            <label><input type="checkbox" id="sd-c-hist"> 浏览历史</label>
            <div style="flex:1"></div>
            <button class="btn danger sm" id="sd-clear-sel">清理所选</button>
          </div>
        </div>
        <div class="set-sec">网站列表</div>
        <div class="setgroup" id="sd-site-list">
          <div class="setrow" style="color:var(--muted)">正在加载…</div>
        </div>`;
    }
    if(setSubPage==='privacy-passwords'){
      return `${setSubHeader('隐私与安全','已保存的密码')}
        <div class="set-sec">${api?.platform==='win32'?'自动填充':'自动填充与钥匙串'}</div>
        <div class="setgroup">
          <div class="setrow">
            <span class="set-lbl">允许保存网站密码</span><div class="sp"></div>
            <div class="set-ctl"><div class="gswitch ${s.passwordSave!==false?'on':''}" id="sw-pwd-save" role="switch" aria-checked="${s.passwordSave!==false}"><i></i></div></div>
          </div>
          <div class="setrow">
            <span class="set-lbl">自动填写已保存密码</span><div class="sp"></div>
            <div class="set-ctl"><div class="gswitch ${s.passwordAutofill!==false?'on':''}" id="sw-pwd-auto" role="switch" aria-checked="${s.passwordAutofill!==false}"><i></i></div></div>
          </div>
          ${api?.platform!=='win32'?`<div class="setrow">
            <span class="set-lbl">同步至 macOS 系统钥匙串</span><div class="sp"></div>
            <div class="set-ctl"><div class="gswitch ${s.passwordKeychainSync!==false?'on':''}" id="sw-pwd-kc" role="switch" aria-checked="${s.passwordKeychainSync!==false}"><i></i></div></div>
          </div>`:''}
        </div>
        <div class="set-sec">手动添加密码</div>
        <div class="setgroup">
          <div class="set-eng-add">
            <input class="set-in" id="pwd-host" placeholder="域名（如 github.com）" style="width:140px">
            <input class="set-in" id="pwd-user" placeholder="账号" style="width:120px">
            <input class="set-in" id="pwd-pass" type="password" placeholder="密码" style="flex:1;min-width:100px">
            <button class="btn pri sm" id="pwd-add">保存密码</button>
          </div>
          ${api?.platform!=='win32'?`<div class="setrow">
            <span class="set-lbl">从 macOS 钥匙串导入</span><div class="sp"></div>
            <div class="set-ctl"><button class="btn sm" id="pwd-kc-find">读取导入</button></div>
          </div>`:''}
        </div>
        <div class="set-sec">密码列表</div>
        <div class="setgroup" id="pwd-list">
          <div class="setrow" style="color:var(--muted)">正在加载…</div>
        </div>`;
    }
    if(setSubPage==='privacy-ai-perms'){
      const aiProf=aiPermProfileId&&typeof findProfile==='function'?findProfile(aiPermProfileId):null;
      const profLabel=aiProf?`${esc(aiProf.name)} · `:'';
      const subDesc=aiProf
        ?`当前针对「${esc(aiProf.name)}」隔离容器独立控制插件助理 (5 项) 与 32 项 MCP 工具及文件下载权限`
        :'统一控制 AI 插件助理 (5 项) 与 32 项 MCP 工具及 AI 文件下载：关闭 / 始终询问 / 始终允许';
      return `${setSubHeader('多账号隔离容器',`${profLabel}AI 权限管理`)}
        <div class="setgroup">
          <div class="setrow">
            <span class="set-lbl">${profLabel}AI 权限总览<small style="display:block;font-size:11.5px;color:var(--muted);font-weight:400">${subDesc}</small></span>
            <div class="sp"></div>
            <div class="set-ctl"><button class="btn sm" id="ai-perms-reset">恢复默认权限</button></div>
          </div>
        </div>
        <div id="muse-perms-body"></div>
        <div id="ai-perms-body">
          <div class="setgroup"><div class="setrow" style="color:var(--muted)">正在加载权限列表…</div></div>
        </div>`;
    }
    if(setSubPage==='privacy-ai-audit'){
      return `${setSubHeader('隐私与安全','AI 操作审计日志')}
        <div class="set-sec">按 AI 客户端筛选</div>
        <div class="setgroup">
          <div class="setrow">
            <span class="set-lbl">客户端筛选</span><div class="sp"></div>
            <div class="set-ctl" style="gap:8px">
              <label style="display:inline-flex;align-items:center;gap:4px;font-size:12px;color:var(--muted);cursor:pointer"><input type="checkbox" id="mcp-audit-slow-only"> 仅看慢调用 (≥800ms)</label>
              <select class="set-sel" id="mcp-audit-filter"><option value="">全部 AI 客户端</option></select>
              <button class="btn sm" id="mcp-audit-refresh">刷新</button>
            </div>
          </div>
        </div>
        <div class="set-sec">MCP 调用性能监控</div>
        <div class="setgroup" id="mcp-perf-summary">
          <div class="setrow" style="color:var(--muted)">正在统计…</div>
        </div>
        <div class="set-sec">最近操作记录（实时更新）</div>
        <div class="setgroup" id="mcp-audit-list">
          <div class="setrow" style="color:var(--muted)">正在读取…</div>
        </div>`;
    }
    if(setSubPage==='privacy-profiles'){
      return `${setSubHeader('隐私与安全','多账号隔离容器')}
        <div class="set-sec">新建隔离容器</div>
        <div class="setgroup">
          <div class="set-eng-add">
            <input class="set-in" id="prof-name" placeholder="容器名称" style="flex:1;min-width:120px">
            <select class="set-sel" id="prof-kind">
              <option value="human">个人账号</option>
              <option value="ai">AI 专属</option>
            </select>
            <select class="set-sel" id="prof-color">
              <option value="#007aff">海蓝</option>
              <option value="#34c759">翠绿</option>
              <option value="#ff9500">暖橙</option>
              <option value="#af52de" selected>紫罗兰</option>
              <option value="#ff2d55">洋红</option>
            </select>
            <button class="btn pri sm" id="prof-add">新建容器</button>
          </div>
        </div>
        <div class="set-sec">个人账号容器</div>
        <div class="setgroup" id="prof-list-human"></div>
        <div class="set-sec">AI 专属隔离容器（统一承接个人助理与 MCP）</div>
        <div class="setgroup" id="prof-list-ai"></div>
        <input type="file" id="prof-avatar-file" accept="image/*" style="display:none">`;
    }
    return `<h3>隐私与安全</h3>
      <div class="set-sec">数据与账号管理</div>
      <div class="setgroup">
        <div class="setrow link" data-sub="privacy-sites">
          <span class="set-lbl">网站数据与 Cookie 列表</span><div class="sp"></div>
          <div class="set-ctl"><span class="set-val" id="sd-summary-brief">查看详情</span><span class="chev">${svg('chevron-right',15)}</span></div>
        </div>
        <div class="setrow link" data-sub="privacy-passwords">
          <span class="set-lbl">已保存的密码</span><div class="sp"></div>
          <div class="set-ctl"><span class="set-val" id="pwd-cnt-brief">管理</span><span class="chev">${svg('chevron-right',15)}</span></div>
        </div>
        <div class="setrow link" data-sub="privacy-profiles">
          <span class="set-lbl">多账号隔离容器</span><div class="sp"></div>
          <div class="set-ctl"><span class="set-val">${getProfiles().length} 个</span><span class="chev">${svg('chevron-right',15)}</span></div>
        </div>
        <div class="setrow">
          <span class="set-lbl">隐私空间访问密码</span><div class="sp"></div>
          <div class="set-ctl">
            <span class="set-val">${hasPin?`已加密 (${privCount})`:'未设置'}</span>
            <button class="btn sm" id="set-priv-pin">${hasPin?'修改密码':'设置密码'}</button>
          </div>
        </div>
      </div>
      <div class="set-sec">安全与权限控制</div>
      <div class="setgroup">
        <div class="setrow link" data-sub="privacy-ai-audit">
          <span class="set-lbl">AI 操作审计日志</span><div class="sp"></div>
          <div class="set-ctl"><span class="set-val" id="mcp-audit-cnt">查看</span><span class="chev">${svg('chevron-right',15)}</span></div>
        </div>
      </div>
      <div class="set-sec">网页权限策略</div>
      <div class="setgroup">
        ${permItems.map(([k,n])=>`
          <div class="setrow"><span class="set-lbl">${n}</span><div class="sp"></div><div class="set-ctl">${selRule(k,rules[k]||'ask')}</div></div>`).join('')}
      </div>`;
  }

  if(setTab==='permissions'){
    return `<h3>系统权限</h3>
      <div class="set-sec">网络与日历</div>
      <div class="setgroup" id="perm-grp-sys">
        <div class="setrow">
          <span class="perm-ic" style="background:linear-gradient(180deg,#38bdf8,#0284c7)">${svg('globe',15)}</span>
          <span class="set-lbl">本地网络</span><div class="sp"></div>
          <div class="set-ctl"><span class="perm-st sys" id="pst-localNetwork">系统管理</span><button class="btn sm" data-preq="localNetwork">前往设置</button></div>
        </div>
        <div class="setrow">
          <span class="perm-ic" style="background:linear-gradient(180deg,#fb7185,#e11d48)">${svg('clock-3',15)}</span>
          <span class="set-lbl">系统日历</span><div class="sp"></div>
          <div class="set-ctl"><span class="perm-st sys" id="pst-calendar">系统管理</span><button class="btn sm" data-preq="calendar">前往设置</button></div>
        </div>
      </div>
      <div class="set-sec">音视频与录屏</div>
      <div class="setgroup">
        <div class="setrow">
          <span class="perm-ic" style="background:linear-gradient(180deg,#34d399,#059669)">${svg('monitor',15)}</span>
          <span class="set-lbl">摄像头</span><div class="sp"></div>
          <div class="set-ctl"><span class="perm-st sys" id="pst-camera">检测中…</span><button class="btn sm" id="pbtn-camera" data-preq="camera">授权</button></div>
        </div>
        <div class="setrow">
          <span class="perm-ic" style="background:linear-gradient(180deg,#fb923c,#ea580c)">${svg('volume-2',15)}</span>
          <span class="set-lbl">麦克风</span><div class="sp"></div>
          <div class="set-ctl"><span class="perm-st sys" id="pst-microphone">检测中…</span><button class="btn sm" id="pbtn-microphone" data-preq="microphone">授权</button></div>
        </div>
        ${api?.platform!=='win32'?`<div class="setrow">
          <span class="perm-ic" style="background:linear-gradient(180deg,#818cf8,#4f46e5)">${svg('cast',15)}</span>
          <span class="set-lbl">屏幕录制</span><div class="sp"></div>
          <div class="set-ctl"><span class="perm-st sys" id="pst-screen">检测中…</span><button class="btn sm" data-preq="screen">前往设置</button></div>
        </div>`:''}
      </div>
      <div class="set-sec">${api?.platform==='win32'?'通知与文件':'身份认证与文件'}</div>
      <div class="setgroup">
        ${api?.platform!=='win32'?`<div class="setrow">
          <span class="perm-ic" style="background:linear-gradient(180deg,#c084fc,#9333ea)">${svg('shield',15)}</span>
          <span class="set-lbl">Touch ID 认证</span><div class="sp"></div>
          <div class="set-ctl"><span class="perm-st sys" id="pst-touchId">检测中…</span><button class="btn sm" data-preq="touchId">测试验证</button></div>
        </div>`:''}
        <div class="setrow">
          <span class="perm-ic" style="background:linear-gradient(180deg,#ff453a,#e11d48)">${svg('bell',15)}</span>
          <span class="set-lbl">系统通知权限</span><div class="sp"></div>
          <div class="set-ctl"><button class="btn sm" data-preq="notifications">前往设置</button></div>
        </div>
        <div class="setrow">
          <span class="perm-ic" style="background:linear-gradient(180deg,#60a5fa,#2563eb)">${svg('download',15)}</span>
          <span class="set-lbl">文件与文件夹</span><div class="sp"></div>
          <div class="set-ctl"><button class="btn sm" data-preq="files">前往设置</button></div>
        </div>
      </div>`;
  }

  const autoUpdOn=s.autoCheckUpdates!==false;
  const repoVal=s.updateRepo||'';
  return `<h3>关于</h3>
    <div class="setgroup">
      <div class="setrow">
        ${tileHTML('Panvo',null,'app-window')}
        <span class="set-lbl" style="font-size:15px;font-weight:700">Panvo</span>
        <div class="sp"></div>
        <div class="set-ctl"><span class="set-val" style="font-weight:600;font-variant-numeric:tabular-nums" id="app-ver">V1.0</span></div>
      </div>
      <div class="setrow"><span class="set-lbl">Chromium 内核</span><div class="sp"></div><div class="set-ctl"><span class="set-val" id="chrome-ver">—</span></div></div>
      <div class="setrow"><span class="set-lbl">Electron 框架</span><div class="sp"></div><div class="set-ctl"><span class="set-val" id="electron-ver">—</span></div></div>
      <div class="setrow"><span class="set-lbl">运行环境</span><div class="sp"></div><div class="set-ctl"><span class="set-val" id="runtime-ver">—</span></div></div>
    </div>
    <div class="set-sec">软件更新</div>
    <div class="setgroup">
      <div class="setrow">
        <span class="set-lbl">版本更新</span>
        <div class="sp"></div>
        <div class="set-ctl" style="gap:8px">
          <span class="set-val" id="upd-status-txt" style="max-width:200px"></span>
          <button class="btn sm pri" id="set-download-upd" style="display:none">前往下载</button>
          <button class="btn sm" id="set-cur-notes">当前版本更新说明</button>
          <button class="btn sm" id="set-check-upd">检查更新</button>
        </div>
      </div>
      <div class="setrow" id="upd-notes-row" style="display:none;align-items:flex-start">
        <div id="upd-notes-box" class="upd-notes-md"></div>
      </div>
      <div class="setrow">
        <span class="set-lbl">自动检查更新</span>
        <div class="sp"></div>
        <div class="set-ctl"><div class="gswitch ${autoUpdOn?'on':''}" id="set-auto-update" role="switch" aria-checked="${autoUpdOn}"><i></i></div></div>
      </div>
    </div>
    <div class="set-sec">日志与诊断</div>
    <div class="setgroup">
      <div class="setrow">
        <span class="set-lbl">运行日志</span>
        <div class="sp"></div>
        <div class="set-ctl" style="gap:8px">
          <span class="set-val" id="set-log-stats">—</span>
          <button class="btn sm pri" id="set-export-logs">导出日志…</button>
        </div>
      </div>
      <div class="setrow link" id="set-open-logsdir"><span class="set-lbl">打开日志目录</span><div class="sp"></div><div class="set-ctl"><span class="chev">${svg('chevron-right',15)}</span></div></div>
      <div class="setrow link" id="set-open-datadir"><span class="set-lbl">本机数据目录</span><div class="sp"></div><div class="set-ctl"><span class="chev">${svg('chevron-right',15)}</span></div></div>
    </div>
    <div class="set-sec">协议与反馈</div>
    <div class="setgroup">
      <div class="setrow"><span class="set-lbl">使用协议</span><div class="sp"></div><div class="set-ctl"><span class="set-val">个人与非商业免费 · 源码可见</span></div></div>
      <div class="setrow link" id="set-open-repo"><span class="set-lbl">GitHub 仓库</span><div class="sp"></div><div class="set-ctl"><span class="set-val" id="set-repo-hint"></span><span class="chev">${svg('chevron-right',15)}</span></div></div>
      <div class="setrow link" id="set-open-issues"><span class="set-lbl">问题反馈 (Issues)</span><div class="sp"></div><div class="set-ctl"><span class="chev">${svg('chevron-right',15)}</span></div></div>
      <div class="setrow"><span class="set-lbl">问题反馈邮箱</span><div class="sp"></div><div class="set-ctl" style="gap:8px"><span class="set-val" style="user-select:text">qingxingli1219@gmail.com</span><button class="btn sm" id="set-copy-feedback-email">复制</button></div></div>
    </div>`;
}
function positionSegLens(seg,instant){
  let lens=seg.querySelector('.seg-lens');
  if(!lens){lens=document.createElement('i');lens.className='seg-lens';seg.prepend(lens)}
  const on=seg.querySelector('span.on');if(!on)return;
  if(instant)lens.style.transition='none';
  lens.style.width=on.offsetWidth+'px';
  lens.style.transform=`translateX(${on.offsetLeft}px)`;
  if(instant){void lens.offsetWidth;lens.style.transition=''}
}

let _activeGSelect=null;
function closeAllGlassSelects(){
  if(!_activeGSelect)return;
  const {wrap,pop,onDoc,onKey,onScr}=_activeGSelect;
  wrap?.classList.remove('open');
  pop?.remove();
  document.removeEventListener('pointerdown',onDoc,true);
  document.removeEventListener('keydown',onKey,true);
  window.removeEventListener('resize',onScr);
  _activeGSelect=null;
}
function upgradeGlassSelects(root){
  if(!root)return;
  root.querySelectorAll('select.set-sel').forEach(sel=>{
    if(sel.dataset.gsUpgraded==='1')return;
    sel.dataset.gsUpgraded='1';
    const isAction=sel.dataset.gsAction==='1';
    const wrap=document.createElement('div');
    wrap.className='gselect';
    if(sel.style.flex)wrap.style.flex=sel.style.flex;
    sel.parentNode.insertBefore(wrap,sel);
    wrap.appendChild(sel);
    const btn=document.createElement('button');
    btn.type='button';
    btn.className='gselect-btn';
    const lbl=document.createElement('span');
    lbl.className='gselect-lbl';
    const chev=document.createElement('span');
    chev.className='gselect-chev';
    chev.innerHTML='<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="m6 9 6 6 6-6"/></svg>';
    btn.append(lbl,chev);
    wrap.appendChild(btn);
    const syncLabel=()=>{
      const opt=sel.options[sel.selectedIndex]||sel.options[0];
      lbl.textContent=opt?opt.textContent:'';
    };
    syncLabel();
    sel._gsSync=syncLabel;
    btn.onclick=(e)=>{
      e.stopPropagation();
      if(_activeGSelect&&_activeGSelect.wrap===wrap){closeAllGlassSelects();return;}
      closeAllGlassSelects();
      const opts=[...sel.options];
      if(!opts.length)return;
      const pop=document.createElement('div');
      pop.className='gselect-pop';
      opts.forEach((o,idx)=>{
        if(isAction&&o.value==='')return;
        const item=document.createElement('div');
        const active=!isAction&&idx===sel.selectedIndex;
        item.className='gselect-opt'+(active?' on':'');
        item.innerHTML=`<span>${esc(o.textContent)}</span>${active?'<span class="gs-chk"><svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><path d="M20 6 9 17l-5-5"/></svg></span>':''}`;
        item.onclick=(ev)=>{
          ev.stopPropagation();
          sel.value=o.value;
          if(!isAction)syncLabel();
          closeAllGlassSelects();
          sel.dispatchEvent(new Event('change',{bubbles:true}));
          if(isAction){sel.selectedIndex=0;syncLabel();}
        };
        pop.appendChild(item);
      });
      document.body.appendChild(pop);translateDOM(pop);
      const rect=btn.getBoundingClientRect();
      const popW=Math.max(rect.width,136);
      pop.style.width=popW+'px';
      const popH=pop.offsetHeight||200;
      const spaceBelow=window.innerHeight-rect.bottom-12;
      const openUp=spaceBelow<popH&&rect.top>popH+12;
      pop.classList.toggle('up',openUp);
      const top=openUp?(rect.top-popH-6):(rect.bottom+6);
      const left=Math.min(Math.max(8,rect.left),window.innerWidth-popW-8);
      pop.style.top=Math.max(8,top)+'px';
      pop.style.left=left+'px';
      wrap.classList.add('open');
      const onDoc=(ev)=>{if(!pop.contains(ev.target)&&!wrap.contains(ev.target))closeAllGlassSelects()};
      const onKey=(ev)=>{if(ev.key==='Escape')closeAllGlassSelects()};
      const onScr=()=>closeAllGlassSelects();
      document.addEventListener('pointerdown',onDoc,true);
      document.addEventListener('keydown',onKey,true);
      window.addEventListener('resize',onScr);
      _activeGSelect={wrap,pop,onDoc,onKey,onScr};
    };
  });
}


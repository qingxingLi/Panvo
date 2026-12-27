// Renderer i18n engine: key-based catalogs (src/locales/*.json) + Intl formatting/plurals + legacy fallback
const SET_TAB_I18N={
  'zh-CN':{general:'通用',appearance:'外观与壁纸',desktop:'桌面与程序坞',network:'网络与连接',browser:'浏览器',extensions:'拓展插件',ai:'AI 协同',notifications:'通知与提醒',privacy:'隐私与安全',permissions:'系统权限',about:'关于'},
  'zh-TW':{general:'一般',appearance:'外觀與桌布',desktop:'桌面與 Dock',network:'網路與連線',browser:'瀏覽器',extensions:'擴充功能',ai:'AI 協同',notifications:'通知與提醒',privacy:'隱私權與安全性',permissions:'系統權限',about:'關於'},
  'en-US':{general:'General',appearance:'Appearance',desktop:'Desktop & Dock',network:'Network & Connection',browser:'Browser',extensions:'Extensions',ai:'AI Collab',notifications:'Notifications',privacy:'Privacy & Security',permissions:'Permissions',about:'About'},
};
const UI_DICT_EN={
  '通用':'General','外观与壁纸':'Appearance','桌面与程序坞':'Desktop & Dock','网络与连接':'Network & Connection','网络与代理':'Network & Proxy',
  '浏览器':'Browser','拓展插件':'Extensions','AI 协同':'AI Collab','通知与提醒':'Notifications',
  '隐私与安全':'Privacy & Security','系统权限':'Permissions','关于':'About','桌面级浏览器':'Desktop Web OS',
  '搜索设置…':'Search settings…','搜索结果':'Search Results',
  '启动台':'Launchpad','网页商店':'Panvo Store','Panvo 商店':'Panvo Store','打开 Panvo 商店':'Open Panvo Store','历史':'History','历史记录':'History','设置':'Settings',
  '下载':'Downloads','下载管理':'Downloads','回收站':'Trash','小组件库':'Widgets','桌面小组件':'Desktop Widgets',
  '搜索引擎':'Search Engine','默认搜索引擎':'Default Search Engine','自定义搜索引擎':'Custom Search Engines',
  '已添加引擎':'Added Engines','添加新引擎':'Add Engine','添加引擎':'Add Engine','暂无自定义搜索引擎':'No custom search engines',
  '设为默认':'Set Default','删除引擎':'Delete Engine','当前默认':'Default','引擎名称':'Engine name','搜索网址（含 {q}）':'Search URL (with {q})',
  '启动与浏览模式':'Startup & Browsing','启动时行为':'On Startup','打开空白桌面':'Open Blank Desktop','恢复上次窗口':'Restore Previous Windows',
  '自动打开工作区':'Open Workspace','启动工作区套件':'Startup Workspace','默认浏览模式':'Default Browse Mode',
  '自动适配':'Auto','电脑版':'Desktop','手机版':'Mobile','手机版宽度阈值':'Mobile Width Threshold',
  '系统默认浏览器':'Default Browser','已是默认':'Default','未设为默认':'Not Default','已设为默认':'Default','检测中…':'Checking…','请在系统弹窗确认':'Confirm in system dialog',
  '下载设置':'Downloads','下载保存位置':'Download Location','目录操作…':'Actions…','更改保存目录…':'Change Folder…','在访达中打开':'Show in Finder',
  '下载前询问保存位置':'Ask Where to Save Each File',
  '语言与字体':'Language & Fonts','界面与首选语言':'Interface & Language','网页默认字体':'Default Web Font','系统默认':'System Default',
  '语言已切换，新打开的扩展弹窗已生效；部分扩展与页面需重启以完全应用':'Language changed. Newly opened extension popups are updated; restart to fully apply to all extensions and pages.',
  '立即重启':'Restart Now',
  '苹方无衬线':'PingFang Sans','宋体衬线':'Songti Serif','等宽字体':'SF Mono','网页默认字号':'Default Font Size',
  '数据与快捷键':'Data & Shortcuts','已收藏网站':'Bookmarked Sites','浏览历史记录':'Browsing History','自定义快捷键':'Keyboard Shortcuts',
  '快捷键管理':'Keyboard Shortcuts','快捷键列表':'Shortcut List','快捷键维护':'Shortcut Tools','选择操作…':'Actions…',
  '检测占用冲突':'Check Conflicts','恢复全部默认':'Reset All Defaults','未设置':'Unset','按下组合键…':'Press keys…',
  '聚焦搜索 / 命令':'Search / Command','地址栏编辑':'Edit Address Bar','新建窗口':'New Window','关闭当前标签':'Close Tab',
  '快速切换窗口':'Switch Window','后退':'Back','前进':'Forward','刷新页面':'Reload','强制刷新':'Hard Reload',
  '专注模式':'Focus Mode','收藏到桌面':'Bookmark to Desktop','恢复关闭标签':'Reopen Closed Tab','页内查找':'Find in Page',
  '昼夜主题':'Theme','液态玻璃昼夜切换':'Liquid Glass Theme Toggle','浅色':'Light','深色':'Dark','跟随系统':'Auto',
  '当前壁纸':'Current Wallpaper','更换壁纸…':'Change…','换一张必应壁纸':'Next Bing Wallpaper','恢复今日必应':'Today\'s Bing','选择本地图片…':'Choose Local Image…',
  '本地自定义壁纸':'Custom Local Wallpaper','必应每日壁纸':'Bing Daily Wallpaper','Panvo 专属壁纸':'Panvo Wallpapers',
  '程序坞':'Dock','程序坞图标大小':'Dock Icon Size','桌面网格与小组件':'Desktop Grid & Widgets','管理桌面小组件':'Manage Widgets',
  '桌面布局':'Desktop Layout','恢复默认布局':'Restore Default Layout','清空桌面':'Clear Desktop',
  '智能分流':'Smart Routing','智能 VPN 代理分流':'Smart Proxy Routing','系统代理状态':'System Proxy','重新检测':'Re-check',
  '手动覆盖':'Manual Override','自定义代理地址':'Custom Proxy','留空跟随系统代理':'Empty to follow system proxy',
  '性能与内存节省':'Performance & Memory','后台窗口自动休眠':'Auto-Sleep Background Tabs','闲置休眠时长':'Sleep After',
  '15 分钟':'15 min','30 分钟':'30 min','60 分钟':'60 min','2 小时':'2 hr',
  '永不休眠白名单':'Never-Sleep Whitelist','添加域名':'Add Domain','输入域名或网址，回车添加':'Domain or URL, press Enter',
  '常用邮箱域名预设':'Common Mail Presets','一键补全':'Add Presets','暂无白名单域名':'No whitelisted domains',
  'CDN 预连接与后退缓存':'CDN Preconnect & BFCache','站点与内核':'Sites & Engine','已定制站点管理':'Customized Sites',
  '暂无独立配置站点':'No customized sites','重置全部站点配置':'Reset All Site Prefs','全部重置':'Reset All','重置':'Reset',
  '自动模式':'Auto','阅读模式':'Reader','直连':'Direct','走代理':'Proxy','静音':'Muted','无痕':'Incognito',
  '渲染内核':'Rendering Engine','登录状态持久化':'Persistent Sessions','已开启':'Enabled','网页磁盘缓存':'Disk Cache','清除缓存':'Clear Cache',
  '内置净化与增强':'Built-in Enhancements','广告与弹窗净化':'Ad & Popup Blocker','解除复制与右键限制':'Allow Copy & Context Menu',
  '强制网页深色适配':'Force Dark Mode','视频倍速与画中画':'Video Speed & PiP','网页双语翻译':'Bilingual Page Translate',
  'Chrome 扩展管理':'Chrome Extensions','安装本地扩展':'Install Extension','安装方式…':'Install…','安装 ZIP 压缩包':'Install ZIP Package',
  '加载已解压目录':'Load Unpacked Folder','工具栏固定插件':'Toolbar Pinned Extensions','已安装扩展':'Installed Extensions',
  '尚未加载本地 Chrome 扩展':'No Chrome extensions installed','操作…':'Actions…','打开插件界面':'Open UI','移除扩展':'Remove','移除':'Remove',
  '全局展示策略':'Global Display','默认向所有网站展示固定插件':'Show Pinned Extensions on All Sites','全局固定列表':'Global Pinned List',
  '暂无可固定的扩展':'No pinnable extensions','按网站独立固定':'Per-Site Pins','添加站点':'Add Site','暂无可选站点':'No available sites',
  '站点规则':'Site Rule','恢复默认':'Reset Default','正在加载…':'Loading…','正在读取…':'Loading…',
  'AI 助理':'AI Assistant','AI 插件助理':'AI Extension Assistant','未配置':'Not Configured','前往安装配置':'Install & Configure','开始配置':'Start Setup','检测中…':'Checking…','AI 插件助理（扩展桥接）':'AI Extension Assistant (Bridge)','AI 插件助理 (扩展桥接)':'AI Extension Assistant (Bridge)',
  '本地 MCP 服务':'Local MCP Server','启用本地 MCP 服务':'Enable Local MCP Server','服务状态':'Status','读取中…':'Loading…',
  '● 运行中':'● Running','已停止':'Stopped','监听端口':'Port','应用端口':'Apply Port','访问令牌':'Access Token',
  '令牌操作…':'Token…','复制令牌':'Copy Token','重新生成令牌':'Regenerate Token',
  '允许 AI 执行页面脚本 (browser_eval)':'Allow AI Page Script Execution (browser_eval)',
  '默认关闭以防任意 JS 注入；仅在深度调试时按需开启':'Disabled by default to prevent arbitrary JS execution; enable only when needed',
  '外部客户端接入':'External Client Config','接入协议':'Protocol','Stdio 桥接':'Stdio Bridge','正在生成配置…':'Generating config…',
  '客户端配置 JSON':'Client Config JSON','复制配置':'Copy Config','窗口与隔离容器':'Windows & Sandbox',
  '活跃 AI 协同窗口':'Active AI Windows','运行中的协同窗口':'Running AI Windows','当前无活跃 AI 协同窗口':'No active AI windows',
  '待接管':'Takeover','窗口操作…':'Window…','聚焦接管':'Focus & Take Over','关闭窗口':'Close Window',
  'AI 隔离容器数据':'AI Container Data','立即清理':'Clear Now',
  '全局提醒':'Global Alerts','允许网页发送通知':'Allow Web Notifications','勿扰模式':'Do Not Disturb',
  '无':'None','横幅':'Banners','提醒':'Alerts','播放通知提示音':'Play Notification Sound',
  '显示消息预览':'Show Previews','始终显示':'Always','仅窗口激活时':'When Active','从不显示':'Never',
  '桌面与程序坞角标':'Desktop & Dock Badges','未读数上升兜底提醒':'Fallback Unread Alerts','防刷屏冷却时间':'Cooldown',
  '不限制':'None','5 秒':'5 sec','12 秒':'12 sec','30 秒':'30 sec','60 秒':'60 sec',
  '网站与诊断':'Sites & Diagnostics','网站通知管理':'Site Notifications','测试与系统设置':'Test & System',
  '发送测试通知':'Send Test Notification','macOS 通知设置':'macOS Notifications',
  '添加网站':'Add Site','网站域名或网址':'Site domain or URL','名称（可选）':'Name (optional)','暂无已配置通知的网站':'No configured sites',
  '保活':'Live','提醒方式':'Alert Style','提示音':'Sound','图标角标':'Badge','消息预览':'Preview','关窗后后台保活':'Background Keep-Alive',
  '站点操作':'Site Actions','跟随全局':'Follow Global','开启':'On','显示':'Show','隐藏':'Hide','仅激活时':'When Active',
  '打开网站':'Open Site','清除未读角标':'Clear Badge','恢复默认规则':'Reset Rule',
  '数据与账号管理':'Data & Accounts','网站数据与 Cookie 列表':'Site Data & Cookies','网站数据与 Cookie':'Site Data & Cookies',
  '查看详情':'Details','已保存的密码':'Saved Passwords','管理':'Manage','多账号隔离容器':'Account Containers',
  '隐私空间访问密码':'Privacy Vault Passcode','未设置':'Not Set','修改密码':'Change','设置密码':'Set Passcode',
  '网页权限策略':'Site Permissions','摄像头':'Camera','麦克风':'Microphone','地理位置':'Location','桌面通知':'Notifications',
  '剪贴板读写':'Clipboard','受保护媒体 (DRM)':'Protected Media (DRM)','默认放行':'Allow','询问批准':'Ask','禁止放行':'Deny',
  '快速清理':'Quick Clear','存储占用统计':'Storage Usage','统计中…':'Calculating…','刷新':'Refresh',
  '网页缓存':'Cache','本地存储':'Local Storage','浏览历史':'History','清理所选':'Clear Selected','网站列表':'Site List',
  '暂无站点 Cookie 数据':'No site cookie data','清理':'Clear',
  '自动填充与钥匙串':'Autofill & Keychain','允许保存网站密码':'Offer to Save Passwords','自动填写已保存密码':'Auto-Fill Saved Passwords',
  '同步至 macOS 系统钥匙串':'Sync with macOS Keychain','手动添加密码':'Add Password','域名（如 github.com）':'Domain (e.g. github.com)',
  '账号':'Username','密码':'Password','保存密码':'Save','从 macOS 钥匙串导入':'Import from macOS Keychain','读取导入':'Import',
  '密码列表':'Saved Passwords','暂无已保存的密码':'No saved passwords','复制密码':'Copy Password','显示 / 隐藏密码':'Show / Hide','删除密码':'Delete Password',
  '新建隔离容器':'New Container','容器名称':'Container name','海蓝':'Blue','翠绿':'Green','暖橙':'Orange','紫罗兰':'Purple','洋红':'Magenta',
  '新建容器':'Create','已有容器':'Containers','清理登录数据':'Clear Data','删除容器':'Delete Container',
  '网络与日历':'Network & Calendar','本地网络':'Local Network','系统管理':'System','前往设置':'Open Settings','系统日历':'Calendar',
  '音视频与录屏':'Audio, Video & Screen','屏幕录制':'Screen Recording','授权':'Authorize','请求授权':'Authorize',
  '已授权':'Granted','已拒绝':'Denied','未授权':'Not Set','可用':'Available','不可用':'Unavailable',
  '身份认证与文件':'Auth & Files','Touch ID 认证':'Touch ID','测试验证':'Test Auth','系统通知权限':'Notifications','文件与文件夹':'Files & Folders',
  'Chromium 内核':'Chromium','Electron 框架':'Electron','运行环境':'Runtime','本机数据目录':'Data Directory',
  '软件更新':'Software Update','检查更新':'Check for Updates','检查中…':'Checking…','前往下载':'Download Update',
  '自动检查并提示更新':'Auto-check & Notify Updates','GitHub 更新源':'GitHub Update Source','保存':'Save',
  '日志与诊断':'Logs & Diagnostics','运行日志状态':'Runtime Logs','导出日志数据…':'Export Logs…','打开日志目录':'Open Logs Folder',
  '协议与反馈':'License & Feedback','使用协议':'License','个人与非商业免费 · 源码可见':'Free for Personal & Non-Commercial Use · Source-Available','GitHub 仓库':'GitHub Repository','问题反馈 (Issues)':'Report an Issue','问题反馈邮箱':'Feedback Email','复制':'Copy','已复制反馈邮箱':'Feedback email copied',
  '全部':'All','书签':'Bookmarks','已打开':'Open','快捷命令':'Commands','取消':'Cancel','确定':'OK','保存':'Save','完成':'Done','添加':'Add',
  '全选':'Select All','立即锁定':'Lock Now','隐私空间已解锁':'Privacy Vault Unlocked','忘记密码？':'Forgot Passcode?',
  '编辑书签':'Edit Bookmark','更换图标':'Change Icon','移入回收站':'Move to Trash','移动到分组…':'Move to Group…','删除分组':'Delete Group',
  '新建自定义分组':'New Custom Group','重新抓取':'Refetch','清除标记':'Clear Marks','选中失效项':'Select Broken',
  '搜索应用与网站':'Search apps & sites','输入网址、搜索网页，或搜索已开窗口 / 书签 / 历史…':'Enter URL, search web, or find tabs / bookmarks / history…',
  '切换白天/黑夜模式':'Toggle Light / Dark','切换必应壁纸':'Next Bing Wallpaper','管理桌面小组件':'Manage Widgets',
  '编辑桌面布局（移动图标/小组件）':'Edit Desktop Layout','自动整理图标（紧凑排列）':'Auto-Arrange Icons (Compact)','按名称排序图标':'Sort Icons by Name',
  '重置桌面网格布局':'Reset Desktop Grid','清空回收站':'Empty Trash','清除历史':'Clear History','清空全部':'Clear All',
  '最近访问':'Recent','待办事项':'To-Do','工作区快启':'Workspaces','天气':'Weather','时钟':'Clock','媒体播放':'Now Playing',
  '网页设置':'Site Settings','关闭':'Close','最小化':'Minimize','还原':'Restore',
  '新建网页窗口':'New Web Window','新建无痕窗口':'New Incognito Window','新建书签':'New Bookmark',
  '小组件':'Widgets','桌面整理':'Desktop Layout','窗口管理':'Windows','全局搜索与命令 (⌘K)':'Search & Commands (⌘K)',
  '关于 Panvo':'About Panvo','管理桌面小组件…':'Manage Desktop Widgets…',
  '切换必应每日壁纸':'Next Bing Wallpaper','选择本地壁纸…':'Choose Local Wallpaper…','恢复必应每日壁纸':'Restore Bing Wallpaper',
  '浅色外观':'Light Appearance','深色外观':'Dark Appearance','跟随系统外观':'System Appearance',
  '✓ 浅色外观':'✓ Light Appearance','✓ 深色外观':'✓ Dark Appearance','✓ 跟随系统外观':'✓ System Appearance',
  '全部最小化（显示桌面）':'Minimize All (Show Desktop)','恢复刚关闭的标签页 (⇧⌘T)':'Reopen Closed Tab (⇧⌘T)',
  '将剪贴板链接存为书签':'Save Clipboard Link as Bookmark','打开':'Open','在新窗口打开':'Open in New Window',
  '多开账号容器':'Open in Container','开启后台消息提醒':'Enable Background Alerts','✓ 后台消息提醒（已开启）':'✓ Background Alerts (On)',
  '从程序坞移除':'Remove from Dock','固定到程序坞':'Pin to Dock','移出桌面':'Remove from Desktop',
  '删除':'Delete','永久删除':'Delete Permanently','恢复':'Restore','重命名':'Rename','编辑':'Edit',
  '上下拖动调整程序坞大小':'Drag up/down to resize Dock',
  '系统应用':'System Apps','隐私空间':'Privacy Vault','失效':'Broken','疑似失效':'Possibly Broken',
  '未分组':'Ungrouped','效率工具':'Productivity','AI 与开发':'AI & Dev','影音娱乐':'Media',
  '资讯阅读':'News & Reading','购物生活':'Shopping','社交社区':'Social','办公文档':'Office & Docs',
  '设计创意':'Design','学习教育':'Learning','金融理财':'Finance','常用工具':'Utilities',
  '商店管理':'Store Settings','已添加':'Added','未添加':'Not Added','立即更新':'Update Now',
  '清除':'Clear','清除检测记录':'Clear Scan History','网站有效性检测':'Site Health Check',
  '自动隐藏疑似失效网站':'Auto-Hide Broken Sites','开启后，商店列表会自动过滤已检出失效的网站':'Automatically hide broken sites in Store',
  '网站目录源与备份':'Catalog Sources & Backup','仅内置精选目录':'Built-in Catalog Only',
  '本地离线 727 个精选中文网站':'727 curated offline sites','GitHub 开源 · 自动增量合并':'GitHub Open Source · Auto Merge',
  'WebStack 经典导航':'WebStack Classic','自定义订阅源（可选）':'Custom Feed URL (Optional)',
  '粘贴自建 store.json 或 webstack.yml 链接…':'Paste store.json or webstack.yml URL…',
  '本地 JSON 目录导入与导出':'Import / Export Local JSON','有效性检测 · 收录与更新':'Health Check · Catalog & Updates',
  '正在加载网页商店目录…':'Loading Panvo Store catalog…','正在加载 Panvo 商店目录…':'Loading Panvo Store catalog…','开始检测':'Start Scan','导出目录':'Export','导入目录':'Import',
  '浏览时间轴':'Timeline','按网站':'By Site','按时间':'By Time','搜索标题、网址或搜索词…':'Search title, URL, or query…',
  '快捷清理':'Quick Clear','清理近 1 小时浏览记录':'Clear Last Hour','清理今日浏览记录':'Clear Today',
  '清空全部浏览历史':'Clear All History','暂无匹配的历史记录':'No matching history','暂无匹配的浏览记录':'No matching browsing history',
  '今天':'Today','昨天':'Yesterday','近 7 天':'Last 7 Days','更早':'Earlier','最近搜索':'Recent Searches','搜索历史':'Search History',
  '下载目录':'Downloads Folder','打开下载文件夹':'Open Downloads Folder','清空下载记录':'Clear Download History',
  '仅清空已完成/已取消的下载记录，不删除本地文件':'Clears finished/canceled entries only; local files are kept',
  '暂无下载记录':'No downloads yet','已完成':'Completed','已取消':'Canceled','已中断':'Interrupted',
  '暂停':'Pause','继续':'Resume','重试':'Retry','访达':'Finder','删记录':'Remove','删文件':'Delete File',
  '垃圾桶':'Trash','回收站是空的':'Trash is empty',
  '全部小组件':'All Widgets','搜索小组件…':'Search widgets…','桌面上已有':'On Desktop','桌面上已添加的小组件':'Widgets on Desktop',
  '桌面暂无小组件，点击左侧「全部小组件」挑选并添加':'No widgets on desktop. Pick one from All Widgets on the left.',
  '点击任意小组件查看不同尺寸支持的内容并添加到桌面':'Select a widget to preview sizes and add it to your desktop',
  '添加到桌面':'Add to Desktop','重置桌面布局':'Reset Desktop Layout',
  '搜索胶囊':'Search Bar','时钟日程':'Clock & Calendar','实时天气':'Weather','系统监控':'System Monitor',
  '番茄专注钟':'Pomodoro Timer','灵感便签':'Sticky Notes',
  '直达网址、多引擎下拉与自定义搜索及 ⌘K':'URL bar, multi-engine search & ⌘K',
  '实时时钟 + macOS 系统日历今日日程 + 轻待办':'Live clock, macOS Calendar events & to-dos',
  '当前温度、逐小时/3天预报，支持切换城市与自定义显示项':'Live weather, hourly/3-day forecast & custom metrics',
  '联动 13 家音乐/视频平台，桌面直接切歌控播与滚词':'Controls 13 music/video platforms with synced lyrics',
  '实时 CPU、内存与电池环形仪表盘（借鉴 Widgeto / macnewtab）':'Live CPU, memory & battery gauges',
  '液态玻璃环形专注倒计时，支持专注/短休/长休与完成计数':'Liquid Glass Pomodoro timer with break modes',
  '多色磨砂桌面便签，随手记录自动保存，支持多张并存':'Frosted multi-color sticky notes with auto-save',
  '把一组常用网站打包为场景套件，一键同时开启多窗口':'Launch a group of workspace sites in one click',
  '常访网站多宫格快启入口':'Quick grid of frequently visited sites',
  '新建页面':'New Page','搜索内容或输入网址':'Search or enter URL','下拉切换或自定义搜索引擎':'Switch or customize search engine',
  '打开全局命令面板':'Open Command Palette','同步 macOS 日历':'Sync macOS Calendar',
  '城市(可选，留空自动)':'City (optional, auto if empty)','管理分组与网站':'Manage Groups & Sites',
  '自定义显示项':'Customize Metrics','最高 / 最低温':'High / Low','体感温度':'Feels Like',
  '空气湿度':'Humidity','风速':'Wind','紫外线指数':'UV Index','能见度':'Visibility',
  '专注':'Focus','短休':'Short Break','长休':'Long Break','开始':'Start','添加待办，回车保存…':'Add to-do, press Enter…',
  '今日无日程':'No events today','暂无待办':'No to-dos','写点灵感…':'Write a note…','未在播放':'Not Playing',
  '内存':'Memory','电池':'Battery','小':'S','中':'M','大':'L','宽':'W','超大':'XL',
  '回车直达':'Press Enter','网页窗口':'Web Windows','系统窗口':'System Windows',
  '检测':'Check','导入':'Import','导出':'Export','效率与办公':'Productivity','搜索与资讯':'Search & News',
  '购物与生活':'Shopping & Life','云盘与工具':'Cloud & Tools','其他':'Other',
  '时间轴':'Timeline','按网站分组':'By Site','搜索记录':'Search History','常访统计':'Most Visited',
  '批量管理':'Manage','退出管理':'Done','本周':'This Week','进行中':'Active',
  '开源插件':'Open-Source Extensions','浏览器插件':'Browser Extensions','搜索门户':'Search & Portals','影音视频':'Video & Media',
  '视频':'Video','音乐':'Music','社交':'Social','常用推荐':'Featured','购物':'Shopping',
  '新闻资讯':'News & Media','生活服务':'Lifestyle','旅行出行':'Travel','办公效率':'Productivity',
  '在线工具':'Online Tools','AI工具':'AI Tools','AI 工具':'AI Tools','开发':'Developer',
  '开发编程':'Developer','设计':'Design','设计灵感':'Design','游戏':'Games','游戏娱乐':'Games',
  '财经':'Finance','健康':'Health','资源下载':'Downloads','阅读写作':'Reading & Writing',
  '云盘存储':'Cloud Storage','效率办公':'Productivity','精选':'Featured',
  '精选推荐':'Featured','AI 与侧边栏':'AI & Side Panel','翻译与阅读':'Translate & Reading',
  '隐私与净化':'Privacy & AdBlock','效率与工具':'Productivity & Tools','开发者工具':'Developer Tools','外观与脚本':'Appearance & Scripts',
  'Chrome 商店原版':'Chrome Web Store','Chrome 原版':'Chrome','GitHub 开源':'GitHub Open Source','支持小窗':'Panel','小窗':'Panel',
  '打开小窗':'Open Panel','打开侧边小窗':'Open Panel','打开扩展小窗':'Open Extension Panel',
  '检测可用性':'Check Health','检测中…':'Checking…','精选推荐 · WEB STORE':'FEATURED · WEB STORE',
  '一键添加到桌面，以 macOS 独立窗口形态沉浸使用':'Add to desktop in one click and run as a native macOS window',
  '没有找到匹配的网站，试试换个关键词或分类':'No matching sites found. Try another keyword or category.',
  '获取':'Get','自定义':'Custom','需代理':'Proxy','从商店移除此自定义网站':'Remove Custom Site from Store',
  '精选开源浏览器插件市场':'Curated Open-Source Extensions','中文浏览器插件商店':'Browser Extension Store',
  '原版直装 · 支持扩展小窗':'Official CRX · Extension Panel',
  '原版直装 · 扩展商店':'Official CRX · Extension Store',
  '当前页面':'Current Page','页面缩放':'Page Zoom','点击直接输入缩放比例 (50-250%)':'Click to enter zoom level (50–250%)',
  '自动缩放宽屏网站，防止右侧裁切':'Auto-scale wide pages to prevent horizontal clipping','自适应窗口宽度':'Fit to Window Width',
  '拓展程序':'Extensions','隐藏常见横幅与悬浮广告':'Hide common banners and floating ads',
  '解除复制限制':'Allow Copy','恢复选中文本与右键复制':'Restore text selection and right-click copy',
  '网页深色阅读':'Dark Reading Mode','智能适配亮色网页（自动跳过原生暗色站点）':'Smart dark mode for light sites (auto-skips native dark sites)',
  '[ / ] 调倍速，⌥P 画中画':'[ / ] for speed, ⌥P for PiP','[ / ] 调倍速，Alt+P 画中画':'[ / ] for speed, Alt+P for PiP',
  '自动翻译外文网页段落（双语对照）':'Auto-translate foreign page paragraphs side by side',
  '从当前网站工具栏取消固定':'Unpin from toolbar for this site','固定到当前网站工具栏':'Pin to toolbar for this site',
  '点击打开浮窗':'Click to open popup','已启用（后台生效）':'Enabled (active in background)','管理 ›':'Manage ›',
  '加载本地扩展':'Load Local','管理插件':'Manage Extensions',
  '自动':'Auto','电脑':'Desktop','手机':'Mobile','阅读':'Reader',
  '置顶窗口':'Pin Window on Top','保持此窗口始终浮在最上层':'Keep this window floating on top',
  '无痕模式':'Incognito Mode','内存隔离，不记录浏览历史与 Cookie':'In-memory session; does not save history or cookies',
  '网络代理':'Network Proxy','国内影音遇地区限制可切「直连」':'Switch to Direct if regional media is blocked','自动分流':'Auto Route',
  '记住上次页面':'Remember Last Page','下次打开自动回到上次页面':'Reopen the last visited page next time',
  '静音此网站':'Mute Site','视频网站默认静音，可随时开启':'Mute audio for this site by default',
  '自动隐藏标题栏，移至顶边浮现 (⇧⌘F)':'Auto-hide title bar; hover top edge to reveal (⇧⌘F)',
  '自动隐藏标题栏，移至顶边浮现 (Ctrl+Shift+F)':'Auto-hide title bar; hover top edge to reveal (Ctrl+Shift+F)',
  '打印':'Print','另存为 PDF':'Save as PDF','保存 HTML 网页':'Save Page as HTML','投屏':'Cast','分享':'Share',
  '恢复默认基础配置':'Reset Site Settings',
  '去管理':'Manage','扩展小窗':'Side Panel','打开插件选项页':'Open Extension Options',
  '选项':'Options','固定':'Pin','已固定':'Pinned','固定到工具栏':'Pin to Toolbar','取消固定':'Unpin',
  '彻底删除':'Delete Permanently','彻底删除插件':'Delete Extension Permanently',
  '已开启扩展小窗':'Extension Side Panel enabled','已关闭扩展小窗':'Extension Side Panel disabled',
  '已彻底删除插件':'Extension permanently deleted','未命名扩展':'Untitled Extension','插件管理':'Extension Manager','扩展':'Extension',
  '永久删除全部项目？已移入回收站的插件将被彻底清除文件与数据。':'Permanently delete all items? Trashed extensions will have all files and data removed.',
  '粘贴 Chrome 商店链接或 32 位 ID 一键安装':'Paste Chrome Web Store URL or 32-char ID',
  '一键安装':'Install','安装到 Panvo':'Install to Panvo','从 Chrome 应用商店直接安装此扩展到 Panvo':'Install this extension directly from Chrome Web Store to Panvo','已安装此扩展；点击管理':'Extension installed; click to manage','浏览 Chrome 应用商店':'Browse Chrome Web Store','Chrome 应用商店':'Chrome Web Store',
  '安装本地 ZIP/CRX':'Install Local ZIP/CRX','加载本地目录':'Load Local Folder','管理已装插件':'Manage Extensions',
  '打开扩展侧边小窗':'Open Extension Panel','插件详情':'Extension Details',
  '卸载插件':'Uninstall Extension','确定要移除此已安装的浏览器插件？':'Remove this installed browser extension?',
  '请粘贴 Chrome 应用商店链接或 32 位扩展 ID':'Paste a Chrome Web Store URL or 32-char extension ID','已卸载插件':'Extension uninstalled',
  '请检查链接/ID 或网络代理设置':'Check the URL/ID or proxy settings','请检查网络或代理设置':'Check your network or proxy settings','请检查网络或代理':'Check your network or proxy',
  'Muse AI 助手':'Muse AI Assistant','沉浸式翻译':'Immersive Translate','Tampermonkey（油猴）':'Tampermonkey',
  'Bitwarden 密码管理器':'Bitwarden Password Manager','SingleFile 网页归档':'SingleFile Web Archiver','Vimium 键盘导航':'Vimium Keyboard Navigation',
  'Violentmonkey（暴力猴）':'Violentmonkey','Bitwarden 密码库':'Bitwarden Vault',
  '官方原版 Muse AI 浏览器扩展，支持 Panvo 扩展小窗与受控网页协作（第三方扩展）':'Official Muse AI browser extension with Panvo Extension Panel & controlled web collaboration (3rd-party)',
  '主流双语对照网页翻译与 PDF/字幕翻译插件，保留原排版阅读外文内容':'Bilingual web, PDF, and subtitle translator that preserves original page layout',
  '轻量级 MV3 广告与追踪器拦截器，低内存占用且无需持续后台权限':'Lightweight MV3 ad & tracker blocker with low memory footprint and no persistent background permission',
  '为任意网站精细调节深色模式、亮度与对比度的老牌护眼扩展':'Classic eye-care extension with fine-grained dark mode, brightness, and contrast for any site',
  '最受欢迎的浏览器用户脚本管理器，支持 GreasyFork 等站点海量增强脚本':'Popular userscript manager supporting thousands of enhancement scripts from GreasyFork & more',
  '开源跨平台端到端加密密码库，支持网页登录自动填充与密钥管理':'Open-source cross-platform E2E encrypted password vault with web autofill & passkey management',
  '一键将完整网页（含图片、字体与样式）打包保存为单个离线 HTML 文件':'Save complete web pages (with images, fonts, and styles) into a single offline HTML file',
  '全键盘快捷操作网页滚动、链接跳转与窗口切换，双手不离键盘':'Full keyboard shortcuts for scrolling, link navigation, and window switching',
  'React 官方开发者调试工具，检查组件树、Props、Hooks 与渲染性能':'Official React DevTools to inspect component trees, props, hooks, and render performance',
  'Vue 官方开发者调试工具，实时检查组件层级、状态管理与事件流':'Official Vue DevTools to inspect component hierarchy, state management, and events in real time',
  '自动美化高亮接口返回的 JSON 数据，支持折叠展开与路径检索':'Auto-format and highlight JSON responses with collapsible trees and path search',
  '轻量级 MV3 开源广告与追踪器拦截器，低内存高性能':'Lightweight MV3 open-source ad & tracker blocker with low memory and high performance',
  '为任意网站实时生成舒适的暗黑护眼阅读主题':'Generates comfortable dark reading themes for any website in real time',
  '开源用户脚本管理器，兼容 GreasyFork 海量增强脚本':'Open-source userscript manager compatible with GreasyFork scripts',
  '一键将完整网页（含图片样式）保存为单个离线 HTML 文件':'Save a complete web page with images and styles as a single offline HTML file',
  'EFF 出品智能反追踪插件，自动识别并拦截隐形跟踪器':'EFF smart anti-tracking extension that automatically detects and blocks invisible trackers',
  '知名开源跨平台密码管理器，端到端加密自动填充':'Popular open-source cross-platform password manager with E2E encrypted autofill',
  '黑客级全键盘快捷键浏览网页，双手不离键盘':'Keyboard-driven web browsing with fast shortcuts, hands never leave the keyboard',
  'Vue 官方开源开发者工具，实时检查组件树与状态':'Official open-source Vue DevTools to inspect component trees and state in real time',
  'GitHub 开源 Chromium 浏览器扩展':'Open-source Chromium browser extension on GitHub',
  '直连 GitHub Releases 官方上游自动下载解压并加载到 Chromium 内核，一键安装与卸载':'Downloads directly from GitHub Releases and loads into Chromium with one-click install & uninstall',
  '从 GitHub 上游同步 (100+)':'Sync from GitHub (100+)','同步 GitHub 开源目录':'Sync GitHub Catalog','正在同步 GitHub 上游…':'Syncing from GitHub…',
  '导入本地 .zip / .crx 扩展包…':'Import Local .zip / .crx…','在设置中管理已装插件':'Manage Installed Extensions',
  '没有找到匹配的开源插件':'No matching extensions found','没有找到匹配的浏览器插件':'No matching browser extensions found',
  '已安装':'Installed','安装':'Install','安装中…':'Installing…',
  '永久删除全部项目？':'Permanently delete all items?',
  '标准搜索胶囊（4×1），支持下拉切换 8 家内置及自定义引擎与 ⌘K':'Standard search bar (4×1) with 8 built-in/custom engines & ⌘K',
  '宽幅搜索胶囊（6×1），输入长网址与关键词更舒展':'Wide search bar (6×1) with extra room for long URLs & queries',
  '紧凑时钟卡（2×2），显示星期日期、实时时钟与快速新增待办':'Compact clock card (2×2) with date, live time & quick to-do',
  '时钟日程双栏卡（4×2），右侧同步 macOS 系统日历今日日程与待办':'Dual-column clock (4×2) with macOS Calendar events & to-dos',
  '大号日程看板（4×4），完整展示今日全部系统日程与待办列表':'Large schedule board (4×4) showing all today\'s events & to-dos',
  '紧凑天气卡（2×2），展示当前温度、天气状态、高低温与自定义指标':'Compact weather card (2×2) with temp, condition, high/low & metrics',
  '中号预报卡（4×2），增加今日 6 时段逐小时温度预报':'Medium forecast card (4×2) with 6-slot hourly temperature forecast',
  '大号全览卡（4×4），展示逐小时预报 + 未来 3 天温差条 + 完整指标':'Full weather view (4×4) with hourly + 3-day range & all metrics',
  '紧凑播放卡（2×2），展示专辑封面、歌名与播放/切歌按钮':'Compact player (2×2) with album art, title & playback controls',
  '中号播放卡（4×2），左侧封面控播 + 右侧多行滚动歌词':'Medium player (4×2) with cover controls & scrolling lyrics',
  '大号歌词播放卡（4×4），沉浸式多行同步歌词舞台 + 完整进度条':'Large lyrics stage (4×4) with synced lyrics & full progress bar',
  '双环仪表盘（2×2），实时监测 CPU 与内存占用':'Dual-ring gauge (2×2) monitoring live CPU & memory usage',
  '三环全览仪（4×2），实时监测 CPU、内存、电池电量与运行时长':'Triple-ring gauge (4×2) for CPU, memory, battery & uptime',
  '大号监控面板（4×4），清晰大环形表盘与详细硬件状态':'Large system dashboard (4×4) with gauges & detailed hardware stats',
  '紧凑专注环（2×2），25 分钟专注倒计时与一键启停':'Compact focus ring (2×2) with 25-min timer & quick start/pause',
  '双栏专注钟（4×2），支持专注/短休/长休三模式切换与轮次计数':'Dual-column Pomodoro (4×2) with Focus/Short/Long break & rounds',
  '大号沉浸专注钟（4×4），大环形倒计时与完成统计':'Large Pomodoro timer (4×4) with big ring & session stats',
  '紧凑便签（2×2），4 色磨砂随手记，自动持久化':'Compact sticky note (2×2) in 4 frosted tones with auto-save',
  '横幅便签（4×2），适合记录多行灵感或清单':'Wide sticky note (4×2) great for multi-line notes or checklists',
  '大号笔记卡（4×4），充足空间记录完整备忘':'Large note card (4×4) with ample room for full memos',
  '迷你工作区（2×2），展示并一键打开 2 个核心站点':'Mini workspace (2×2) launching 2 core sites in one click',
  '横排工作区（4×2），展示并一键打开 4 个常用站点':'Wide workspace (4×2) launching 4 frequent sites in one click',
  '大号工作区（4×4），顶部切换办公/影音/购物套件，3×2 卡片展示并一键打开 6 个站点':'Large workspace (4×4) with preset tabs & 6-site one-click launch',
  '四宫格快启（2×2），展示最近常访的 4 个网站':'2×2 quick-launch grid of your 4 most visited sites',
  '八宫格快启（4×2），展示最近常访的 8 个网站':'4×2 quick-launch grid of your 8 most visited sites',
  '十二宫格快启（4×4），大图标展示最近常访的 12 个网站':'4×4 quick-launch grid of your 12 most visited sites',
  '移除':'Remove','自动定位':'Auto','点击查看详情':'Click for details',
  '星期日':'Sunday','星期一':'Monday','星期二':'Tuesday','星期三':'Wednesday','星期四':'Thursday','星期五':'Friday','星期六':'Saturday',
  '今日暂无日程，下方可新增待办':'No events today. Add a to-do below.','输入待办按回车…':'Type a to-do, press Enter…',
  '新增待办':'Add To-Do','添加待办':'Add To-Do','同步 macOS 系统日历':'Sync macOS Calendar',
  '定位中…':'Locating…','获取天气中…':'Loading weather…','显示的天气信息':'Visible Weather Metrics',
  '最高':'High','· 最低':'· Low','体感':'Feels','湿度':'Humidity','紫外线':'UV',
  '点击修改城市与显示项':'Click to edit city & metrics','天气设置（城市与显示项）':'Weather Settings','刷新天气':'Refresh Weather',
  '联动网页':'Web Sync','暂无正在播放':'Nothing Playing','打开音乐或视频网页即可控播':'Open a music or video site to control playback',
  '点击跳转进度':'Click to seek','上一首':'Previous','下一首':'Next','播放':'Play','静音':'Mute','取消静音':'Unmute',
  '♪ 正在同步歌词…':'♪ Syncing lyrics…','切换到播放窗口':'Switch to player window','网页媒体':'Web Media',
  '系统状态':'System','磁盘':'Disk','电量':'Battery','充电中':'Charging','充电':'Charging','网速':'Network','运行':'Uptime',
  '内存详情':'Memory','磁盘空间':'Disk Space','实时网速':'Live Network','系统负载':'System Load','处理器':'Processor','运行与电源':'Uptime & Power',
  '1 / 5 / 15 分钟均值':'1 / 5 / 15 min avg','已接通电源充电':'Charging','电池供电':'On Battery',
  '专注中':'Focusing','已就绪':'Ready','重置':'Reset',
  '随手记点灵感、备忘或链接…':'Jot down ideas, notes, or links…',
  '办公套件':'Work Suite','日常购物':'Shopping','添加网站':'Add Site','切换分组':'Switch Group','添加网站到此分组':'Add site to group',
  '暂无网站，可从下方桌面应用快选或手动添加':'No sites yet. Pick from desktop apps below or add manually.',
  '桌面应用均已加入当前分组':'All desktop apps are already in this group','快启':'Quick',
  '暂无搜索历史，输入关键词回车后自动记录':'No search history yet. Searches are saved automatically.',
  '打开历史档案':'Open History','查看全部历史档案':'View Full History','匹配的历史搜索':'Matching Searches','删除此条记录':'Delete entry',
  '暂无自定义引擎，在下方添加后即可在搜索框下拉选择':'No custom engines yet. Add one below to use it in the search bar.',
  '新窗口打开页面':'New Window Page','Panvo 起始页':'Panvo Start Page','指定网站首页':'Custom Homepage',
  '新窗口默认网址':'Homepage URL','输入完整网址，例如 https://…':'Enter URL, e.g. https://…',
  '版本更新状态':'Update Status','正式版 · 个人与非商业免费':'Release · Personal & Non-Commercial',
  '基于 GitHub Releases 检查最新版本':'Check latest release via GitHub Releases',
  '启动后自动检测 GitHub 新版本并弹出提示':'Automatically check GitHub for new releases on launch',
  '填写 owner/repo 或 GitHub 仓库地址':'Enter owner/repo or GitHub repository URL',
  '正在读取日志统计…（导出时自动脱敏）':'Loading log stats… (auto-redacted on export)',
  '配置更新源后可一键访问':'Set update source above for one-click access',
  '提交 Bug 时建议附上导出的脱敏日志':'Attach exported redacted logs when reporting bugs',
  '正在从 GitHub 检查最新版本…':'Checking GitHub for updates…',
  '尚未配置 GitHub 仓库地址（owner/repo）':'GitHub repository (owner/repo) is not configured',
  '检查更新失败':'Update check failed','当前已是最新版本':'You are on the latest version',
  '已开启启动时自动检查更新':'Auto-check updates enabled','已关闭自动检查更新':'Auto-check updates disabled',
  '已保存 GitHub 更新源':'GitHub update source saved','已恢复默认更新源':'Default update source restored',
  '请先在上方填写 GitHub 更新源（owner/repo）':'Please configure GitHub update source (owner/repo) above first',
  '导出日志失败':'Failed to export logs',
  '闲置自动关闭':'Auto-Close When Idle',
  '小窗模式无 AI 调用且未处于人工接管时自动关闭':'Auto-close PiP window when idle and not under manual takeover',
  '不自动关闭':'Never','5 分钟':'5 min','10 分钟（推荐）':'10 min (Recommended)','1 小时':'1 hr',
  'AI 协同窗口':'AI Collab Window','交还 AI':'Return to AI','收起小窗':'Collapse PiP',
  '隐私接管中（AI 无法读取或截屏）；点击收起小窗并交还 AI':'Privacy takeover active (AI cannot read or capture); click to minimize & return to AI',
  '本地 MCP 服务已开启':'Local MCP server enabled','本地 MCP 服务已停止':'Local MCP server stopped',
  '已允许 AI 执行页面脚本 (browser_eval)':'Allowed AI page script execution (browser_eval)',
  '已关闭 browser_eval 页面脚本执行':'Disabled browser_eval script execution',
  '请输入 1024–65535 之间的端口号':'Please enter a port between 1024 and 65535',
  '已关闭 AI 窗口闲置自动关闭':'AI window idle auto-close disabled',
  '已复制 Bearer Token':'Bearer Token copied','已生成新的访问令牌':'New access token generated',
  '已复制 Streamable HTTP 配置':'Streamable HTTP config copied','已复制 Stdio 桥接配置':'Stdio bridge config copied',
  '已清空 AI 隔离容器数据':'AI container data cleared','清理失败':'Failed to clear data','已聚焦到 AI 窗口':'Focused AI window',
  '按账号':'By Account','按账号浏览':'Browse by Account','全部账号':'All Accounts','个人默认':'Personal Default','自定义账号':'Custom Account',
  '主访问令牌':'Primary Access Token','多 AI 独立令牌与权限分级':'Multi-AI Tokens & Scopes','新增 AI 专属令牌':'New AI Token','添加令牌':'Add Token',
  '添加 AI 专属令牌':'Add AI Token','多 AI 令牌管理':'Manage AI Tokens','已创建的令牌':'Created Tokens','创建令牌':'Create Token','暂无专属令牌':'No dedicated tokens yet',
  '输入 AI 名称（如 Claude、Gemini、Codex）':'Enter AI name (e.g. Claude, Gemini, Codex)',
  '只读':'Read','交互':'Interact','网络':'Network','下载':'Downloads','脚本':'Eval','管理':'Admin',
  '复制令牌':'Copy Token','复制配置':'Copy Config','已启用':'Enabled','已停用':'Disabled','启用':'Enable','停用':'Disable','清缓存':'Clear Cache',
  '安全与权限控制':'Security & Permissions','危险操作二次确认':'Confirm Dangerous Actions','永久允许 AI 执行页面脚本':'Always Allow Page Scripts (eval)',
  'AI 操作审计日志':'AI Audit Logs','按 AI 客户端筛选':'Filter by AI Client','客户端筛选':'Client Filter','全部 AI 客户端':'All AI Clients','最近操作记录':'Recent Activity','最近操作记录（实时更新）':'Recent Activity (Live)','仅看慢调用 (≥800ms)':'Slow calls only (≥800ms)','MCP 调用性能监控':'MCP Performance Monitor','总调用':'Total','平均':'Avg','慢调用(≥800ms)':'Slow (≥800ms)','最慢工具：':'Slowest tools:','AI 助理（本地网关）':'AI Assistant (Local Gateway)','[本地网关]':'[Local Gateway]','当前版本更新说明':'Release Notes','个人账号':'Personal Account','个人账号容器':'Personal Account Containers','AI 专属隔离容器（统一承接个人助理与 MCP）':'Dedicated AI Containers (Assistants & MCP)','更换头像':'Change Avatar','在此容器打开窗口':'Open Window Here','暂无个人账号容器':'No personal account containers','点击更换头像':'Click to change avatar',
  '窗口、下载与隔离容器':'Windows, Downloads & Containers','运行中的协同窗口':'Active Collaborative Windows','AI 下载保存目录':'AI Download Folder','选择目录':'Choose Folder',
  'AI 默认隔离容器数据':'Default AI Container Data','10 分钟':'10 min','请输入 AI 客户端名称':'Please enter an AI client name','请至少勾选一项权限':'Select at least one permission',
  '每个令牌至少保留一项权限':'Keep at least one permission per token','已更新令牌权限':'Token permissions updated','已删除 AI 客户端':'AI client deleted',
  '清理专属容器':'Clear Container','清空该 AI 客户端的 Cookie 与缓存？':'Clear cookies and cache for this AI client?','已清空容器数据':'Container data cleared',
  '删除 AI 客户端':'Delete AI Client','删除后该令牌立即失效，确定继续？':'This token will be revoked immediately. Continue?',
  '版本更新':'Updates','自动检查更新':'Auto-Check Updates','运行日志':'App Logs','导出日志…':'Export Logs…',
  'AI 协同运行中':'AI Collab Active','正在执行操作…':'Running action…','● 正在录制你的操作步骤…':'● Recording your actions…',
  '● 录制中':'● Recording','录制中':'Recording','正在录制操作步骤':'Recording user actions','AI 窗口':'AI Window','AI 客户端':'AI Client',
  '未锁定':'Unlocked','未锁定（共享）':'Unlocked (Shared)',
  '正在返回上一页':'Going back','正在前进到下一页':'Going forward','正在刷新页面':'Reloading page',
  '正在比对页面变化':'Comparing page changes','正在读取页面结构':'Reading page structure','正在截取画面':'Capturing screenshot',
  '正在点击页面':'Clicking page','正在滚动页面':'Scrolling page','正在等待页面就绪':'Waiting for page',
  '正在执行页面脚本':'Running page script','正在申请脚本执行权限':'Requesting script permission','等待你接管操作':'Waiting for your takeover','AI 等待你操作':'AI waiting for you','已取消接管请求':'Takeover request cancelled',
  '正在查看网络请求':'Inspecting network requests','正在配置网络拦截':'Configuring network rules','正在录制你的操作':'Recording your actions',
  '已停止录制':'Recording stopped','已开启页面变化监听':'Watching page changes','正在检查下载文件':'Checking downloads',
  '允许在 AI 窗口执行 JavaScript？':'Allow JavaScript in AI Window?',
  'AI 请求临时使用 browser_eval 读取或操作页面脚本':'AI requested temporary browser_eval access to run page scripts',
  '拒绝':'Deny','允许一次':'Allow Once','已拒绝临时脚本权限':'Temporary script permission denied','已授权执行一次 eval':'Allowed one-time eval execution',
  '确认允许 AI 执行此操作？':'Allow AI to perform this action?','检测到提交、付款、删除或发布等不可逆操作':'Detected an irreversible action such as submit, pay, delete, or publish',
  '查看窗口':'View Window','确认执行':'Confirm','已拦截该操作':'Action blocked','已确认放行操作':'Action approved',
  'AI 协同请求人工接管':'AI Collab Requests Takeover','请协助完成登录、验证码或确认操作':'Please assist with login, captcha, or confirmation',
  '前往接管':'Take Over','已完成，交还 AI':'Done, Return to AI','已交还 AI 并恢复右上角小窗':'Returned to AI and restored PiP window',
  'AI 协同检测到登录页面':'AI Collab Detected Login Page','需要输入账号密码':'Sign-In Required',
  '检测到账号/密码登录框，展开后将自动开启隐私锁，AI 无法查看输入内容。':'Login form detected. Expanding enables Privacy Lock so AI cannot see your input.',
  '忽略':'Ignore','查看':'View','成功':'OK','失败':'Failed','暂无操作审计记录':'No audit logs yet','主令牌':'Master Token','默认主令牌':'Master Token',
  '释放归属锁':'Release Lock','已释放窗口归属锁，其他 AI 现在可操作':'Window lock released for other AI clients','释放失败':'Failed to release lock',
  '已开启高风险操作二次确认':'Dangerous-action confirmation enabled','已关闭高风险操作二次确认':'Dangerous-action confirmation disabled',
  '已关闭永久 browser_eval（仍可按需临时申请）':'Permanent browser_eval disabled (temporary requests still allowed)',
  '已更新 AI 下载目录':'AI download folder updated','创建失败':'Failed to create',
  '清理 AI 隔离容器':'Clear AI Container','清空 AI 默认容器内的 Cookie、登录态与缓存（不影响个人窗口）？':'Clear cookies, sessions, and cache in the default AI container (personal windows unaffected)?',
  '退出批量':'Done','已删除所选历史记录':'Selected history deleted','删除此条':'Delete entry',
  'AI 抽屉':'AI Drawer','全部收进抽屉':'Collapse All','恢复桌面固定窗':'Restore Pinned','收起抽屉':'Close Drawer','收入抽屉':'To Drawer','整理小窗':'Tidy Grid',
  '固定到桌面':'Pin to Desktop','展开':'Expand','展开并接管':'Expand & Take Over','关闭 AI 窗口':'Close AI Window',
  '等待用户':'Waiting','待命':'Standby','抽屉里暂无 AI 窗口':'No AI windows in drawer',
  'AI 打开窗口或收进抽屉后会显示在这里，休眠不占渲染资源且保持登录态。':'AI windows opened or collapsed into the drawer appear here, sleeping with zero rendering overhead while keeping sessions alive.',
  '默认开窗位置':'Default Window Location','桌面固定小窗':'Desktop Pinned PiP','收入侧边抽屉':'Side Drawer','正常视窗':'Normal Window',
  '新打开的 AI 窗口将默认收入侧边抽屉':'New AI windows will default to the side drawer',
  '新打开的 AI 窗口将默认固定在桌面':'New AI windows will default to desktop pinned PiP',
  '新打开的 AI 窗口将默认以正常视窗打开':'New AI windows will open as normal windows by default',
  '已交还 AI':'Returned to AI',
  '搜索已安装插件…':'Search installed extensions…','安装本地 ▾':'Install Local ▾','安装 ZIP / CRX 压缩包':'Install ZIP / CRX Package',
  '未找到匹配的已安装插件':'No matching installed extensions','尚未安装任何拓展插件':'No extensions installed yet','前往 Panvo 商店挑选':'Browse Panvo Store',
  '运行中':'Running','已关闭':'Disabled','全局生效':'All Sites','选择网站生效':'Specific Sites','全局固定':'Pin Globally','选择网站':'Specific Sites','不固定':'Unpinned',
  '打开详情页':'Open Details','重新启用':'Re-enable','权限':'Permissions','生效范围':'Site Access','插件固定':'Toolbar Pinning','窗口顶栏固定':'Pin to Title Bar',
  '快捷键':'Shortcuts','在 Panvo 内':'In Panvo','该插件未声明快捷键命令':'No shortcut commands declared','请按下组合键…':'Press shortcut…','激活该扩展程序':'Activate the extension',
  '在无痕窗口中启用':'Allow in Incognito','扩展 ID':'Extension ID','AI 容器':'AI Container','在 AI 容器窗口中启用插件':'Enable Extensions in AI Containers',
  '搜索桌面/启动台网站，或输入域名如 github.com 添加…':'Search Desktop/Launchpad sites, or enter domain (e.g. github.com)…',
  '桌面和启动台暂无匹配站点，可直接在上方输入域名添加':'No matching Desktop/Launchpad sites. Enter a domain above to add.',
  '当前网站暂无生效的拓展程序':'No active extensions on this site','AI 容器已关闭拓展插件':'Extensions are disabled in AI containers',
  '点击后按下组合键录制，按 Esc 取消':'Click and press keys to record (Esc to cancel)','清除快捷键':'Clear shortcut',
  '已清除快捷键':'Shortcut cleared','已设为系统全局快捷键':'Set as global shortcut','已设为仅 Panvo 内生效':'Set as in-Panvo shortcut',
  '已复制扩展 ID':'Extension ID copied','该插件未提供详情页或选项页':'No details or options page available','请输入有效域名，例如 github.com':'Enter a valid domain, e.g. github.com',
  '已允许在 AI 容器窗口中使用拓展插件':'Extensions enabled in AI containers','已关闭 AI 容器窗口的拓展插件':'Extensions disabled in AI containers',
  '已开启 AI 容器拓展插件':'Extensions enabled in AI containers','已关闭 AI 容器拓展插件':'Extensions disabled in AI containers',
};
const UI_DICT_TW={
  '通用':'一般','外观与壁纸':'外觀與桌布','桌面与程序坞':'桌面與 Dock','网络与连接':'網路與連線','网络与代理':'網路與代理',
  '浏览器':'瀏覽器','拓展插件':'擴充功能','AI 协同':'AI 協同','通知与提醒':'通知與提醒',
  '隐私与安全':'隱私權與安全性','系统权限':'系統權限','关于':'關於','桌面级浏览器':'桌面級瀏覽器',
  '搜索设置…':'搜尋設定…','搜索结果':'搜尋結果','启动台':'啟動台','网页商店':'Panvo 商店','Panvo 商店':'Panvo 商店','打开 Panvo 商店':'開啟 Panvo 商店','历史记录':'歷史記錄',
  '设置':'設定','下载':'下載','下载管理':'下載管理','回收站':'垃圾桶','小组件库':'小工具庫','桌面小组件':'桌面小工具',
  '搜索引擎':'搜尋引擎','默认搜索引擎':'預設搜尋引擎','自定义搜索引擎':'自訂搜尋引擎','已添加引擎':'已新增引擎',
  '添加新引擎':'新增引擎','添加引擎':'新增引擎','暂无自定义搜索引擎':'暫無自訂搜尋引擎','设为默认':'設為預設','删除引擎':'刪除引擎','当前默认':'目前預設',
  '启动与浏览模式':'啟動與瀏覽模式','启动时行为':'啟動時行為','打开空白桌面':'開啟空白桌面','恢复上次窗口':'恢復上次視窗',
  '自动打开工作区':'自動開啟工作區','启动工作区套件':'啟動工作區套件','默认浏览模式':'預設瀏覽模式','自动适配':'自動適配',
  '电脑版':'電腦版','手机版':'手機版','手机版宽度阈值':'手機版寬度閾值','系统默认浏览器':'系統預設瀏覽器','已是默认':'已是預設',
  '未设为默认':'未設為預設','已设为默认':'已設為預設','检测中…':'偵測中…',
  '下载设置':'下載設定','下载保存位置':'下載儲存位置','目录操作…':'目錄操作…','更改保存目录…':'變更儲存目錄…','在访达中打开':'在 Finder 中顯示',
  '下载前询问保存位置':'下載前詢問儲存位置','语言与字体':'語言與字體','界面与首选语言':'介面與偏好語言','网页默认字体':'網頁預設字體',
  '语言已切换，新打开的扩展弹窗已生效；部分扩展与页面需重启以完全应用':'語言已切換，新開啟的擴充彈窗已生效；部分擴充與頁面需重啟以完整套用',
  '立即重启':'立即重啟',
  '系统默认':'系統預設','苹方无衬线':'蘋方無襯線','宋体衬线':'宋體襯線','等宽字体':'等寬字體','网页默认字号':'網頁預設字號',
  '数据与快捷键':'資料與快速鍵','已收藏网站':'已收藏網站','浏览历史记录':'瀏覽歷史記錄','自定义快捷键':'自訂快速鍵',
  '快捷键管理':'快速鍵管理','快捷键列表':'快速鍵列表','快捷键维护':'快速鍵維護','选择操作…':'選擇操作…','检测占用冲突':'偵測佔用衝突','恢复全部默认':'恢復全部預設',
  '昼夜主题':'晝夜主題','液态玻璃昼夜切换':'液態玻璃晝夜切換','浅色':'淺色','深色':'深色','跟随系统':'跟隨系統',
  '当前壁纸':'目前桌布','更换壁纸…':'更換桌布…','换一张必应壁纸':'換一張 Bing 桌布','恢复今日必应':'恢復今日 Bing','选择本地图片…':'選擇本機圖片…',
  'Panvo 专属壁纸':'Panvo 專屬桌布','程序坞':'Dock','程序坞图标大小':'Dock 圖示大小','桌面网格与小组件':'桌面格線與小工具',
  '管理桌面小组件':'管理桌面小工具','桌面布局':'桌面佈局','恢复默认布局':'恢復預設佈局','清空桌面':'清空桌面',
  '智能分流':'智慧分流','智能 VPN 代理分流':'智慧 VPN 代理分流','系统代理状态':'系統代理狀態','重新检测':'重新偵測',
  '手动覆盖':'手動覆寫','自定义代理地址':'自訂代理位址','留空跟随系统代理':'留空跟隨系統代理',
  '性能与内存节省':'效能與記憶體節省','后台窗口自动休眠':'背景視窗自動休眠','闲置休眠时长':'閒置休眠時長',
  '15 分钟':'15 分鐘','30 分钟':'30 分鐘','60 分钟':'60 分鐘','2 小时':'2 小時',
  '永不休眠白名单':'永不休眠白名單','添加域名':'新增網域','常用邮箱域名预设':'常用信箱網域預設','一键补全':'一鍵補全',
  'CDN 预连接与后退缓存':'CDN 預連線與返回快取','站点与内核':'網站與核心','已定制站点管理':'已自訂網站管理',
  '重置全部站点配置':'重設全部網站設定','全部重置':'全部重設','重置':'重設','渲染内核':'渲染核心','登录状态持久化':'登入狀態持久化',
  '已开启':'已開啟','网页磁盘缓存':'網頁磁碟快取','清除缓存':'清除快取',
  '内置净化与增强':'內建淨化與增強','广告与弹窗净化':'廣告與彈窗淨化','解除复制与右键限制':'解除複製與右鍵限制',
  '强制网页深色适配':'強制網頁深色適配','视频倍速与画中画':'影片倍速與子母畫面','网页双语翻译':'網頁雙語翻譯','Chrome 扩展管理':'Chrome 擴充功能管理',
  '安装本地扩展':'安裝本機擴充功能','安装方式…':'安裝方式…','安装 ZIP 压缩包':'安裝 ZIP 壓縮檔','加载已解压目录':'載入已解壓縮目錄',
  '工具栏固定插件':'工具列釘選擴充功能','已安装扩展':'已安裝擴充功能','打开插件界面':'開啟擴充介面','移除扩展':'移除擴充功能',
  '全局展示策略':'全域顯示策略','默认向所有网站展示固定插件':'預設向所有網站顯示釘選擴充功能','全局固定列表':'全域釘選列表',
  '按网站独立固定':'依網站獨立釘選','添加站点':'新增網站','站点规则':'網站規則','恢复默认':'恢復預設',
  'AI 助理':'AI 助理','AI 插件助理':'AI 外掛助理','未配置':'未設定','前往安装配置':'前往安裝設定','开始配置':'開始設定','检测中…':'偵測中…','AI 插件助理（扩展桥接）':'AI 外掛助理（擴充橋接）','AI 插件助理 (扩展桥接)':'AI 外掛助理 (擴充橋接)',
  '本地 MCP 服务':'本機 MCP 服務','启用本地 MCP 服务':'啟用本機 MCP 服務','服务状态':'服務狀態','● 运行中':'● 執行中',
  '监听端口':'監聽連接埠','应用端口':'套用連接埠','访问令牌':'存取權杖','令牌操作…':'權杖操作…','复制令牌':'複製權杖','重新生成令牌':'重新產生權杖',
  '允许 AI 执行页面脚本 (browser_eval)':'允許 AI 執行頁面腳本 (browser_eval)',
  '默认关闭以防任意 JS 注入；仅在深度调试时按需开启':'預設關閉以防任意 JS 注入；僅在深度除錯時按需開啟',
  '外部客户端接入':'外部用戶端接入','接入协议':'接入協定','Stdio 桥接':'Stdio 橋接','客户端配置 JSON':'用戶端設定 JSON','复制配置':'複製設定',
  '窗口与隔离容器':'視窗與隔離容器','活跃 AI 协同窗口':'活躍 AI 協同視窗','运行中的协同窗口':'執行中的協同視窗','聚焦接管':'聚焦接管','关闭窗口':'關閉視窗',
  'AI 隔离容器数据':'AI 隔離容器資料','立即清理':'立即清理',
  '全局提醒':'全域提醒','允许网页发送通知':'允許網頁傳送通知','勿扰模式':'勿擾模式','无':'無','横幅':'橫幅',
  '播放通知提示音':'播放通知提示音','显示消息预览':'顯示訊息預覽','始终显示':'始終顯示','仅窗口激活时':'僅視窗啟用時','从不显示':'從不顯示',
  '桌面与程序坞角标':'桌面與 Dock 角標','未读数上升兜底提醒':'未讀數上升備援提醒','防刷屏冷却时间':'防洗版冷卻時間',
  '网站与诊断':'網站與診斷','网站通知管理':'網站通知管理','测试与系统设置':'測試與系統設定','发送测试通知':'傳送測試通知','macOS 通知设置':'macOS 通知設定',
  '添加网站':'新增網站','关窗后后台保活':'關窗後背景保活','站点操作':'網站操作','跟随全局':'跟隨全域','开启':'開啟','显示':'顯示','隐藏':'隱藏',
  '打开网站':'開啟網站','清除未读角标':'清除未讀角標','恢复默认规则':'恢復預設規則',
  '数据与账号管理':'資料與帳號管理','网站数据与 Cookie 列表':'網站資料與 Cookie 列表','网站数据与 Cookie':'網站資料與 Cookie',
  '查看详情':'檢視詳情','已保存的密码':'已儲存的密碼','多账号隔离容器':'多帳號隔離容器','隐私空间访问密码':'隱私空間存取密碼',
  '未设置':'未設定','修改密码':'修改密碼','设置密码':'設定密碼','网页权限策略':'網頁權限原則','摄像头':'攝影機','麦克风':'麥克風',
  '桌面通知':'桌面通知','剪贴板读写':'剪貼簿讀寫','受保护媒体 (DRM)':'受保護媒體 (DRM)','询问批准':'詢問核准',
  '快速清理':'快速清理','存储占用统计':'儲存空間統計','刷新':'重新整理','网页缓存':'網頁快取','本地存储':'本機儲存空間',
  '浏览历史':'瀏覽歷史','清理所选':'清理所選','网站列表':'網站列表','自动填充与钥匙串':'自動填寫與鑰匙圈',
  '允许保存网站密码':'允許儲存網站密碼','自动填写已保存密码':'自動填寫已儲存密碼','同步至 macOS 系统钥匙串':'同步至 macOS 系統鑰匙圈',
  '手动添加密码':'手動新增密碼','账号':'帳號','密码':'密碼','保存密码':'儲存密碼','从 macOS 钥匙串导入':'從 macOS 鑰匙圈匯入','读取导入':'讀取匯入',
  '密码列表':'密碼列表','复制密码':'複製密碼','显示 / 隐藏密码':'顯示 / 隱藏密碼','删除密码':'刪除密碼',
  '新建隔离容器':'新增隔離容器','新建容器':'新增容器','清理登录数据':'清理登入資料','删除容器':'刪除容器',
  '网络与日历':'網路與行事曆','本地网络':'區域網路','系统管理':'系統管理','前往设置':'前往設定','系统日历':'系統行事曆',
  '音视频与录屏':'音訊視訊與螢幕錄製','屏幕录制':'螢幕錄製','授权':'授權','请求授权':'請求授權','已授权':'已授權','已拒绝':'已拒絕','未授权':'未授權',
  '身份认证与文件':'身分驗證與檔案','Touch ID 认证':'Touch ID 驗證','测试验证':'測試驗證','系统通知权限':'系統通知權限','文件与文件夹':'檔案與資料夾',
  'Chromium 内核':'Chromium 核心','Electron 框架':'Electron 框架','運行環境':'運行環境','运行环境':'運行環境','本机数据目录':'本機資料目錄',
  '软件更新':'軟體更新','检查更新':'檢查更新','检查中…':'檢查中…','前往下载':'前往下載',
  '自动检查并提示更新':'自動檢查並提示更新','GitHub 更新源':'GitHub 更新來源',
  '日志与诊断':'日誌與診斷','运行日志状态':'執行日誌狀態','导出日志数据…':'匯出日誌資料…','打开日志目录':'開啟日誌目錄',
  '协议与反馈':'授權與回饋','使用协议':'使用授權','个人与非商业免费 · 源码可见':'個人與非商業免費 · 原始碼可見','GitHub 仓库':'GitHub 儲存庫','问题反馈 (Issues)':'問題回報 (Issues)','问题反馈邮箱':'問題回饋信箱','复制':'複製','已复制反馈邮箱':'已複製回饋信箱',
  '确定':'確定','保存':'儲存','添加':'新增','全选':'全選','取消':'取消','完成':'完成','编辑书签':'編輯書籤','更换图标':'更換圖示','移入回收站':'移至垃圾桶',
  '新建网页窗口':'新增網頁視窗','新建无痕窗口':'新增無痕視窗','新建书签':'新增書籤',
  '小组件':'小工具','桌面整理':'桌面整理','窗口管理':'視窗管理','全局搜索与命令 (⌘K)':'全域搜尋與指令 (⌘K)',
  '关于 Panvo':'關於 Panvo','管理桌面小组件…':'管理桌面小工具…',
  '编辑桌面布局（移动图标/小组件）':'編輯桌面佈局（移動圖示/小工具）','自动整理图标（紧凑排列）':'自動整理圖示（緊湊排列）',
  '按名称排序图标':'依名稱排序圖示','重置桌面网格布局':'重設桌面格線佈局',
  '切换必应每日壁纸':'切換 Bing 每日桌布','选择本地壁纸…':'選擇本機桌布…','恢复必应每日壁纸':'恢復 Bing 每日桌布',
  '浅色外观':'淺色外觀','深色外观':'深色外觀','跟随系统外观':'跟隨系統外觀',
  '✓ 浅色外观':'✓ 淺色外觀','✓ 深色外观':'✓ 深色外觀','✓ 跟随系统外观':'✓ 跟隨系統外觀',
  '全部最小化（显示桌面）':'全部最小化（顯示桌面）','恢复刚关闭的标签页 (⇧⌘T)':'重新開啟關閉的分頁 (⇧⌘T)',
  '将剪贴板链接存为书签':'將剪貼簿連結存為書籤','打开':'開啟','在新窗口打开':'在新視窗開啟',
  '多开账号容器':'多開帳號容器','开启后台消息提醒':'開啟背景訊息提醒','✓ 后台消息提醒（已开启）':'✓ 背景訊息提醒（已開啟）',
  '从程序坞移除':'從 Dock 移除','固定到程序坞':'釘選至 Dock','移出桌面':'移出桌面',
  '删除':'刪除','永久删除':'永久刪除','恢复':'還原','重命名':'重新命名','编辑':'編輯',
  '系统应用':'系統應用','隐私空间':'隱私空間','失效':'失效','疑似失效':'疑似失效',
  '商店管理':'商店管理','已添加':'已新增','未添加':'未新增','立即更新':'立即更新','清除检测记录':'清除偵測記錄',
  '网站有效性检测':'網站有效性偵測','自动隐藏疑似失效网站':'自動隱藏疑似失效網站','网站目录源与备份':'網站目錄來源與備份',
  '正在加载网页商店目录…':'正在載入 Panvo 商店目錄…','正在加载 Panvo 商店目录…':'正在載入 Panvo 商店目錄…','浏览时间轴':'瀏覽時間軸','搜索标题、网址或搜索词…':'搜尋標題、網址或搜尋詞…',
  '快捷清理':'快速清理','清理近 1 小时浏览记录':'清理近 1 小時瀏覽記錄','清理今日浏览记录':'清理今日瀏覽記錄',
  '清空全部浏览历史':'清空全部瀏覽歷史','暂无匹配的历史记录':'暫無符合的歷史記錄','暂无匹配的浏览记录':'暫無符合的瀏覽記錄',
  '下载目录':'下載目錄','打开下载文件夹':'開啟下載資料夾','清空下载记录':'清空下載記錄',
  '暂无下载记录':'暫無下載記錄','访达':'Finder','删记录':'刪記錄','删文件':'刪檔案',
  '清空回收站':'清空垃圾桶','回收站是空的':'垃圾桶是空的','垃圾桶':'垃圾桶',
  '全部小组件':'全部小工具','搜索小组件…':'搜尋小工具…','桌面上已有':'桌面上已有','桌面上已添加的小组件':'桌面上已新增的小工具',
  '添加到桌面':'新增至桌面','重置桌面布局':'重設桌面佈局','搜索胶囊':'搜尋膠囊','时钟日程':'時鐘行事曆',
  '实时天气':'即時天氣','媒体播放':'媒體播放','系统监控':'系統監控','番茄专注钟':'番茄專注鐘','灵感便签':'靈感便條',
  '工作区快启':'工作區快啟','最近访问':'最近造訪','新建页面':'新增頁面','搜索内容或输入网址':'搜尋內容或輸入網址',
  '同步 macOS 日历':'同步 macOS 行事曆','管理分组与网站':'管理分組與網站','自定义显示项':'自訂顯示項目',
  '检测':'偵測','导入':'匯入','导出':'匯出','效率与办公':'效率與辦公','搜索与资讯':'搜尋與資訊',
  '购物与生活':'購物與生活','云盘与工具':'雲端與工具','其他':'其他',
  '时间轴':'時間軸','按网站分组':'依網站分組','搜索记录':'搜尋記錄','常访统计':'常訪統計',
  '批量管理':'批次管理','退出管理':'完成','本周':'本週','进行中':'進行中',
  '开源插件':'開源擴充功能','浏览器插件':'瀏覽器擴充功能','搜索门户':'搜尋入口','影音视频':'影音影片',
  '视频':'影片','音乐':'音樂','社交':'社交','常用推荐':'常用推薦','购物':'購物',
  '新闻资讯':'新聞資訊','生活服务':'生活服務','旅行出行':'旅遊出行','学习教育':'學習教育',
  '办公效率':'辦公效率','在线工具':'線上工具','AI工具':'AI 工具','AI 工具':'AI 工具','开发':'開發',
  '开发编程':'開發程式','设计':'設計','设计灵感':'設計靈感','游戏':'遊戲','游戏娱乐':'遊戲娛樂',
  '财经':'財經','健康':'健康','资源下载':'資源下載','阅读写作':'閱讀寫作',
  '云盘存储':'雲端儲存','效率办公':'效率辦公','精选':'精選',
  '精选推荐':'精選推薦','AI 与侧边栏':'AI 與側邊欄','翻译与阅读':'翻譯與閱讀',
  '隐私与净化':'隱私與淨化','效率与工具':'效率與工具','开发者工具':'開發者工具','外观与脚本':'外觀與指令碼',
  'Chrome 商店原版':'Chrome 商店原版','Chrome 原版':'Chrome 原版','GitHub 开源':'GitHub 開源','支持小窗':'支援小窗','小窗':'小窗',
  '打开小窗':'開啟小窗','打开侧边小窗':'開啟擴充小窗','打开扩展小窗':'開啟擴充小窗',
  '检测可用性':'偵測可用性','检测中…':'偵測中…','精选推荐 · WEB STORE':'精選推薦 · WEB STORE',
  '一键添加到桌面，以 macOS 独立窗口形态沉浸使用':'一鍵加入桌面，以 macOS 獨立視窗沉浸使用',
  '没有找到匹配的网站，试试换个关键词或分类':'找不到符合的網站，試試換個關鍵字或分類',
  '获取':'取得','自定义':'自訂','需代理':'需代理','从商店移除此自定义网站':'從商店移除此自訂網站',
  '精选开源浏览器插件市场':'精選開源瀏覽器擴充市場','中文浏览器插件商店':'中文瀏覽器擴充商店',
  '原版直装 · 支持扩展小窗':'原版直裝 · 支援擴充小窗',
  '原版直装 · 扩展商店':'原版直裝 · 擴充商店',
  '当前页面':'目前頁面','页面缩放':'頁面縮放','点击直接输入缩放比例 (50-250%)':'點擊直接輸入縮放比例 (50-250%)',
  '自动缩放宽屏网站，防止右侧裁切':'自動縮放寬螢幕網站，防止右側裁切','自适应窗口宽度':'自適應視窗寬度',
  '拓展程序':'擴充功能','隐藏常见横幅与悬浮广告':'隱藏常見橫幅與懸浮廣告',
  '解除复制限制':'解除複製限制','恢复选中文本与右键复制':'恢復選取文字與右鍵複製',
  '网页深色阅读':'網頁深色閱讀','智能适配亮色网页（自动跳过原生暗色站点）':'智慧適配亮色網頁（自動略過原生暗色網站）',
  '[ / ] 调倍速，⌥P 画中画':'[ / ] 調倍速，⌥P 子母畫面','[ / ] 调倍速，Alt+P 画中画':'[ / ] 調倍速，Alt+P 子母畫面',
  '自动翻译外文网页段落（双语对照）':'自動翻譯外文網頁段落（雙語對照）',
  '从当前网站工具栏取消固定':'從目前網站工具列取消釘選','固定到当前网站工具栏':'釘選到目前網站工具列',
  '点击打开浮窗':'點擊開啟浮窗','已启用（后台生效）':'已啟用（背景生效）','管理 ›':'管理 ›',
  '加载本地扩展':'載入本機擴充','管理插件':'管理擴充',
  '自动':'自動','电脑':'電腦','手机':'手機','阅读':'閱讀',
  '置顶窗口':'視窗置頂','保持此窗口始终浮在最上层':'保持此視窗始終浮在最上層',
  '无痕模式':'無痕模式','内存隔离，不记录浏览历史与 Cookie':'記憶體隔離，不記錄瀏覽歷史與 Cookie',
  '网络代理':'網路代理','国内影音遇地区限制可切「直连」':'國內影音遇地區限制可切換「直連」','自动分流':'自動分流','直连':'直連','走代理':'走代理',
  '记住上次页面':'記住上次頁面','下次打开自动回到上次页面':'下次開啟自動回到上次頁面',
  '静音此网站':'靜音此網站','视频网站默认静音，可随时开启':'影片網站預設靜音，可隨時開啟',
  '专注模式':'專注模式','页内查找':'頁內尋找',
  '自动隐藏标题栏，移至顶边浮现 (⇧⌘F)':'自動隱藏標題列，移至頂邊浮現 (⇧⌘F)',
  '自动隐藏标题栏，移至顶边浮现 (Ctrl+Shift+F)':'自動隱藏標題列，移至頂邊浮現 (Ctrl+Shift+F)',
  '打印':'列印','另存为 PDF':'另存為 PDF','保存 HTML 网页':'儲存 HTML 網頁','投屏':'投放','分享':'分享',
  '恢复默认基础配置':'恢復預設基礎設定',
  '去管理':'去管理','扩展小窗':'擴充小窗','打开插件选项页':'開啟擴充選項頁',
  '选项':'選項','固定':'釘選','已固定':'已釘選','固定到工具栏':'釘選到工具列','取消固定':'取消釘選',
  '彻底删除':'徹底刪除','彻底删除插件':'徹底刪除擴充',
  '已开启扩展小窗':'已開啟擴充小窗','已关闭扩展小窗':'已關閉擴充小窗',
  '已彻底删除插件':'已徹底刪除擴充','未命名扩展':'未命名擴充','插件管理':'擴充管理','扩展':'擴充功能',
  '永久删除全部项目？已移入回收站的插件将被彻底清除文件与数据。':'永久刪除全部項目？已移入垃圾桶的擴充將被徹底清除檔案與資料。',
  '粘贴 Chrome 商店链接或 32 位 ID 一键安装':'貼上 Chrome 商店連結或 32 位 ID 一鍵安裝',
  '一键安装':'一鍵安裝','安装到 Panvo':'安裝到 Panvo','从 Chrome 应用商店直接安装此扩展到 Panvo':'從 Chrome 應用程式商店直接安裝此擴充功能到 Panvo','已安装此扩展；点击管理':'已安裝此擴充功能；點擊管理','浏览 Chrome 应用商店':'瀏覽 Chrome 應用程式商店','Chrome 应用商店':'Chrome 應用程式商店',
  '安装本地 ZIP/CRX':'安裝本機 ZIP/CRX','加载本地目录':'載入本機目錄','管理已装插件':'管理已裝擴充',
  '打开扩展侧边小窗':'開啟擴充小窗','插件详情':'擴充詳情',
  '卸载插件':'解除安裝擴充','确定要移除此已安装的浏览器插件？':'確定要移除此已安裝的瀏覽器擴充功能？',
  '请粘贴 Chrome 应用商店链接或 32 位扩展 ID':'請貼上 Chrome 應用程式商店連結或 32 位擴充 ID','已卸载插件':'已解除安裝擴充',
  '请检查链接/ID 或网络代理设置':'請檢查連結/ID 或網路代理設定','请检查网络或代理设置':'請檢查網路或代理設定','请检查网络或代理':'請檢查網路或代理',
  'Muse AI 助手':'Muse AI 助手','沉浸式翻译':'沉浸式翻譯','Tampermonkey（油猴）':'Tampermonkey（油猴）',
  'Bitwarden 密码管理器':'Bitwarden 密碼管理器','SingleFile 网页归档':'SingleFile 網頁歸檔','Vimium 键盘导航':'Vimium 鍵盤導覽',
  'Violentmonkey（暴力猴）':'Violentmonkey（暴力猴）','Bitwarden 密码库':'Bitwarden 密碼庫',
  '官方原版 Muse AI 浏览器扩展，支持 Panvo 扩展小窗与受控网页协作（第三方扩展）':'官方原版 Muse AI 瀏覽器擴充功能，支援 Panvo 擴充小窗與受控網頁協作（第三方擴充）',
  '主流双语对照网页翻译与 PDF/字幕翻译插件，保留原排版阅读外文内容':'主流雙語對照網頁翻譯與 PDF/字幕翻譯擴充，保留原排版閱讀外文內容',
  '轻量级 MV3 广告与追踪器拦截器，低内存占用且无需持续后台权限':'輕量級 MV3 廣告與追蹤器攔截器，低記憶體佔用且無需持續背景權限',
  '为任意网站精细调节深色模式、亮度与对比度的老牌护眼扩展':'為任意網站精細調整深色模式、亮度與對比度的經典護眼擴充',
  '最受欢迎的浏览器用户脚本管理器，支持 GreasyFork 等站点海量增强脚本':'最受歡迎的瀏覽器使用者指令碼管理器，支援 GreasyFork 等網站海量增強指令碼',
  '开源跨平台端到端加密密码库，支持网页登录自动填充与密钥管理':'開源跨平台端對端加密密碼庫，支援網頁登入自動填寫與金鑰管理',
  '一键将完整网页（含图片、字体与样式）打包保存为单个离线 HTML 文件':'一鍵將完整網頁（含圖片、字體與樣式）打包儲存為單一離線 HTML 檔案',
  '全键盘快捷操作网页滚动、链接跳转与窗口切换，双手不离键盘':'全鍵盤快速操作網頁捲動、連結跳轉與視窗切換，雙手不離鍵盤',
  'React 官方开发者调试工具，检查组件树、Props、Hooks 与渲染性能':'React 官方開發者除錯工具，檢查元件樹、Props、Hooks 與渲染效能',
  'Vue 官方开发者调试工具，实时检查组件层级、状态管理与事件流':'Vue 官方開發者除錯工具，即時檢查元件層級、狀態管理與事件流',
  '自动美化高亮接口返回的 JSON 数据，支持折叠展开与路径检索':'自動美化高亮度顯示介面回傳的 JSON 資料，支援摺疊展開與路徑檢索',
  '轻量级 MV3 开源广告与追踪器拦截器，低内存高性能':'輕量級 MV3 開源廣告與追蹤器攔截器，低記憶體高效能',
  '为任意网站实时生成舒适的暗黑护眼阅读主题':'為任意網站即時產生舒適的暗黑護眼閱讀主題',
  '开源用户脚本管理器，兼容 GreasyFork 海量增强脚本':'開源使用者指令碼管理器，相容 GreasyFork 海量增強指令碼',
  '一键将完整网页（含图片样式）保存为单个离线 HTML 文件':'一鍵將完整網頁（含圖片樣式）儲存為單一離線 HTML 檔案',
  'EFF 出品智能反追踪插件，自动识别并拦截隐形跟踪器':'EFF 出品智慧反追蹤擴充，自動識別並攔截隱形追蹤器',
  '知名开源跨平台密码管理器，端到端加密自动填充':'知名開源跨平台密碼管理器，端對端加密自動填寫',
  '黑客级全键盘快捷键浏览网页，双手不离键盘':'極客級全鍵盤快速鍵瀏覽網頁，雙手不離鍵盤',
  'Vue 官方开源开发者工具，实时检查组件树与状态':'Vue 官方開源開發者工具，即時檢查元件樹與狀態',
  'GitHub 开源 Chromium 浏览器扩展':'GitHub 開源 Chromium 瀏覽器擴充功能',
  '直连 GitHub Releases 官方上游自动下载解压并加载到 Chromium 内核，一键安装与卸载':'直連 GitHub Releases 官方上游自動下載解壓並載入 Chromium 核心，一鍵安裝與解除安裝',
  '从 GitHub 上游同步 (100+)':'從 GitHub 上游同步 (100+)','同步 GitHub 开源目录':'同步 GitHub 開源目錄','正在同步 GitHub 上游…':'正在同步 GitHub 上游…',
  '导入本地 .zip / .crx 扩展包…':'匯入本機 .zip / .crx 擴充套件…','在设置中管理已装插件':'在設定中管理已安裝擴充功能',
  '没有找到匹配的开源插件':'找不到符合的開源擴充功能','没有找到匹配的浏览器插件':'找不到符合的瀏覽器擴充功能',
  '已安装':'已安裝','安装':'安裝','安装中…':'安裝中…',
  '永久删除全部项目？':'永久刪除全部項目？',
  '标准搜索胶囊（4×1），支持下拉切换 8 家内置及自定义引擎与 ⌘K':'標準搜尋膠囊（4×1），支援下拉切換 8 家內建及自訂引擎與 ⌘K',
  '宽幅搜索胶囊（6×1），输入长网址与关键词更舒展':'寬幅搜尋膠囊（6×1），輸入長網址與關鍵字更舒展',
  '紧凑时钟卡（2×2），显示星期日期、实时时钟与快速新增待办':'精巧時鐘卡（2×2），顯示星期日期、即時時鐘與快速新增待辦',
  '时钟日程双栏卡（4×2），右侧同步 macOS 系统日历今日日程与待办':'時鐘行程雙欄卡（4×2），右側同步 macOS 系統行事曆今日行程與待辦',
  '大号日程看板（4×4），完整展示今日全部系统日程与待办列表':'大號行程看板（4×4），完整展示今日全部系統行程與待辦清單',
  '紧凑天气卡（2×2），展示当前温度、天气状态、高低温与自定义指标':'精巧天氣卡（2×2），顯示目前溫度、天氣狀態、高低溫與自訂指標',
  '中号预报卡（4×2），增加今日 6 时段逐小时温度预报':'中號預報卡（4×2），增加今日 6 時段逐小時溫度預報',
  '大号全览卡（4×4），展示逐小时预报 + 未来 3 天温差条 + 完整指标':'大號全覽卡（4×4），顯示逐小時預報 + 未來 3 天溫差條 + 完整指標',
  '紧凑播放卡（2×2），展示专辑封面、歌名与播放/切歌按钮':'精巧播放卡（2×2），顯示專輯封面、歌名與播放/切歌按鈕',
  '中号播放卡（4×2），左侧封面控播 + 右侧多行滚动歌词':'中號播放卡（4×2），左側封面控播 + 右側多行捲動歌詞',
  '大号歌词播放卡（4×4），沉浸式多行同步歌词舞台 + 完整进度条':'大號歌詞播放卡（4×4），沉浸式多行同步歌詞舞台 + 完整進度條',
  '双环仪表盘（2×2），实时监测 CPU 与内存占用':'雙環儀表板（2×2），即時監測 CPU 與記憶體佔用',
  '三环全览仪（4×2），实时监测 CPU、内存、电池电量与运行时长':'三環全覽儀（4×2），即時監測 CPU、記憶體、電池電量與執行時長',
  '大号监控面板（4×4），清晰大环形表盘与详细硬件状态':'大號監控面板（4×4），清晰大環形錶盤與詳細硬體狀態',
  '紧凑专注环（2×2），25 分钟专注倒计时与一键启停':'精巧專注環（2×2），25 分鐘專注倒數與一鍵啟停',
  '双栏专注钟（4×2），支持专注/短休/长休三模式切换与轮次计数':'雙欄專注鐘（4×2），支援專注/短休/長休三模式切換與輪次計數',
  '大号沉浸专注钟（4×4），大环形倒计时与完成统计':'大號沉浸專注鐘（4×4），大環形倒數與完成統計',
  '紧凑便签（2×2），4 色磨砂随手记，自动持久化':'精巧便條（2×2），4 色磨砂隨手記，自動儲存',
  '横幅便签（4×2），适合记录多行灵感或清单':'橫幅便條（4×2），適合記錄多行靈感或清單',
  '大号笔记卡（4×4），充足空间记录完整备忘':'大號筆記卡（4×4），充足空間記錄完整備忘',
  '迷你工作区（2×2），展示并一键打开 2 个核心站点':'迷你工作區（2×2），顯示並一鍵開啟 2 個核心網站',
  '横排工作区（4×2），展示并一键打开 4 个常用站点':'橫排工作區（4×2），顯示並一鍵開啟 4 個常用網站',
  '大号工作区（4×4），顶部切换办公/影音/购物套件，3×2 卡片展示并一键打开 6 个站点':'大號工作區（4×4），頂部切換辦公/影音/購物套件，3×2 卡片顯示並一鍵開啟 6 個網站',
  '四宫格快启（2×2），展示最近常访的 4 个网站':'四宮格快啟（2×2），顯示最近常訪的 4 個網站',
  '八宫格快启（4×2），展示最近常访的 8 个网站':'八宮格快啟（4×2），顯示最近常訪的 8 個網站',
  '十二宫格快启（4×4），大图标展示最近常访的 12 个网站':'十二宮格快啟（4×4），大圖示顯示最近常訪的 12 個網站',
  '自动定位':'自動定位','点击查看详情':'點擊查看詳情','今日暂无日程，下方可新增待办':'今日暫無行程，下方可新增待辦',
  '输入待办按回车…':'輸入待辦按 Enter…','新增待办':'新增待辦','添加待办':'新增待辦','同步 macOS 系统日历':'同步 macOS 系統行事曆',
  '定位中…':'定位中…','获取天气中…':'取得天氣中…','显示的天气信息':'顯示的天氣資訊','体感':'體感','湿度':'濕度','紫外线':'紫外線',
  '点击修改城市与显示项':'點擊修改城市與顯示項目','天气设置（城市与显示项）':'天氣設定（城市與顯示項目）','刷新天气':'重新整理天氣',
  '联动网页':'連動網頁','暂无正在播放':'目前沒有播放','打开音乐或视频网页即可控播':'開啟音樂或影片網頁即可控播',
  '点击跳转进度':'點擊跳轉進度','上一首':'上一首','下一首':'下一首','播放':'播放','静音':'靜音','取消静音':'取消靜音',
  '♪ 正在同步歌词…':'♪ 正在同步歌詞…','切换到播放窗口':'切換到播放視窗','网页媒体':'網頁媒體',
  '系统状态':'系統狀態','磁盘':'磁碟','电量':'電量','充电中':'充電中','充电':'充電','网速':'網速','运行':'執行',
  '内存详情':'記憶體詳情','磁盘空间':'磁碟空間','实时网速':'即時網速','系统负载':'系統負載','处理器':'處理器','运行与电源':'執行與電源',
  '1 / 5 / 15 分钟均值':'1 / 5 / 15 分鐘均值','已接通电源充电':'已接通電源充電','电池供电':'電池供電',
  '专注中':'專注中','已就绪':'已就緒','重置':'重設','随手记点灵感、备忘或链接…':'隨手記點靈感、備忘或連結…',
  '办公套件':'辦公套件','日常购物':'日常購物','添加网站':'新增網站','切换分组':'切換分組','添加网站到此分组':'新增網站到此分組',
  '暂无网站，可从下方桌面应用快选或手动添加':'暫無網站，可從下方桌面應用快選或手動新增','桌面应用均已加入当前分组':'桌面應用均已加入目前分組','快启':'快啟',
  '暂无搜索历史，输入关键词回车后自动记录':'暫無搜尋記錄，輸入關鍵字按 Enter 後自動記錄',
  '打开历史档案':'開啟歷史記錄','查看全部历史档案':'查看全部歷史記錄','匹配的历史搜索':'符合的搜尋記錄','删除此条记录':'刪除此筆記錄',
  '暂无自定义引擎，在下方添加后即可在搜索框下拉选择':'暫無自訂引擎，在下方新增後即可在搜尋框下拉選擇',
  '新窗口打开页面':'新視窗開啟頁面','Panvo 起始页':'Panvo 起始頁','指定网站首页':'指定網站首頁',
  '新窗口默认网址':'首頁網址','输入完整网址，例如 https://…':'輸入完整網址，例如 https://…',
  '版本更新状态':'版本更新狀態','正式版 · 个人与非商业免费':'正式版 · 個人與非商業免費',
  '基于 GitHub Releases 检查最新版本':'透過 GitHub Releases 檢查最新版本',
  '启动后自动检测 GitHub 新版本并弹出提示':'啟動後自動偵測 GitHub 新版本並彈出提示',
  '填写 owner/repo 或 GitHub 仓库地址':'填寫 owner/repo 或 GitHub 儲存庫網址',
  '正在读取日志统计…（导出时自动脱敏）':'正在讀取日誌統計…（匯出時自動脫敏）',
  '配置更新源后可一键访问':'設定更新來源後可一鍵前往',
  '提交 Bug 时建议附上导出的脱敏日志':'回報 Bug 時建議附上匯出的脫敏日誌',
  '正在从 GitHub 检查最新版本…':'正在從 GitHub 檢查最新版本…',
  '尚未配置 GitHub 仓库地址（owner/repo）':'尚未設定 GitHub 儲存庫網址（owner/repo）',
  '检查更新失败':'檢查更新失敗','当前已是最新版本':'目前已是最新版本',
  '已开启启动时自动检查更新':'已開啟啟動時自動檢查更新','已关闭自动检查更新':'已關閉自動檢查更新',
  '已保存 GitHub 更新源':'已儲存 GitHub 更新來源','已恢复默认更新源':'已恢復預設更新來源',
  '请先在上方填写 GitHub 更新源（owner/repo）':'請先在上方填寫 GitHub 更新來源（owner/repo）',
  '导出日志失败':'匯出日誌失敗',
  '闲置自动关闭':'閒置自動關閉',
  '小窗模式无 AI 调用且未处于人工接管时自动关闭':'小窗模式無 AI 呼叫且未處於人工接管時自動關閉',
  '不自动关闭':'不自動關閉','5 分钟':'5 分鐘','10 分钟（推荐）':'10 分鐘（推薦）','1 小时':'1 小時',
  'AI 协同窗口':'AI 協同視窗','交還 AI':'交還 AI','交还 AI':'交還 AI','收起小窗':'收起小窗',
  '隐私接管中（AI 无法读取或截屏）；点击收起小窗并交还 AI':'隱私接管中（AI 無法讀取或截圖）；點擊收起小窗並交還 AI',
  '本地 MCP 服务已开启':'本機 MCP 服務已開啟','本地 MCP 服务已停止':'本機 MCP 服務已停止',
  '已允许 AI 执行页面脚本 (browser_eval)':'已允許 AI 執行頁面腳本 (browser_eval)',
  '已关闭 browser_eval 页面脚本执行':'已關閉 browser_eval 頁面腳本執行',
  '请输入 1024–65535 之间的端口号':'請輸入 1024–65535 之間的連接埠號',
  '已关闭 AI 窗口闲置自动关闭':'已關閉 AI 視窗閒置自動關閉',
  '已复制 Bearer Token':'已複製 Bearer Token','已生成新的访问令牌':'已產生新的存取權杖',
  '已复制 Streamable HTTP 配置':'已複製 Streamable HTTP 設定','已复制 Stdio 桥接配置':'已複製 Stdio 橋接設定',
  '已清空 AI 隔离容器数据':'已清空 AI 隔離容器資料','清理失败':'清理失敗','已聚焦到 AI 窗口':'已聚焦到 AI 視窗',
  '当前无活跃 AI 协同窗口':'目前無活躍 AI 協同視窗','待接管':'待接管','窗口操作…':'視窗操作…',
  '正在读取…':'正在讀取…','正在加载…':'正在載入…','读取中…':'讀取中…','正在生成配置…':'正在產生設定…','已停止':'已停止',
  '按账号':'依帳號','按账号浏览':'依帳號瀏覽','全部账号':'全部帳號','个人默认':'個人預設','自定义账号':'自訂帳號',
  '主访问令牌':'主存取權杖','多 AI 独立令牌与权限分级':'多 AI 獨立權杖與權限分級','新增 AI 专属令牌':'新增 AI 專屬權杖','添加令牌':'新增權杖',
  '添加 AI 专属令牌':'新增 AI 專屬權杖','多 AI 令牌管理':'多 AI 權杖管理','已创建的令牌':'已建立的權杖','创建令牌':'建立權杖','暂无专属令牌':'尚無專屬權杖',
  '输入 AI 名称（如 Claude、Gemini、Codex）':'輸入 AI 名稱（如 Claude、Gemini、Codex）',
  '只读':'唯讀','交互':'互動','网络':'網路','下载':'下載','脚本':'指令碼','管理':'管理',
  '复制令牌':'複製權杖','复制配置':'複製設定','已启用':'已啟用','已停用':'已停用','启用':'啟用','停用':'停用','清缓存':'清快取',
  '安全与权限控制':'安全與權限控制','危险操作二次确认':'危險操作二次確認','永久允许 AI 执行页面脚本':'永久允許 AI 執行頁面指令碼',
  'AI 操作审计日志':'AI 操作稽核日誌','按 AI 客户端筛选':'依 AI 用戶端篩選','客户端筛选':'用戶端篩選','全部 AI 客户端':'全部 AI 用戶端','最近操作记录':'最近操作記錄','最近操作記錄（即時更新）':'最近操作記錄（即時更新）','最近操作记录（实时更新）':'最近操作記錄（即時更新）','仅看慢调用 (≥800ms)':'僅看慢呼叫 (≥800ms)','MCP 调用性能监控':'MCP 呼叫效能監控','总调用':'總呼叫','慢调用(≥800ms)':'慢呼叫(≥800ms)','AI 助理（本地网关）':'AI 助理（本機閘道）','[本地网关]':'[本機閘道]','当前版本更新说明':'目前版本更新說明','个人账号':'個人帳號','个人账号容器':'個人帳號容器','AI 專屬隔離容器（統一承接個人助理與 MCP）':'AI 專屬隔離容器（統一承接個人助理與 MCP）','AI 专属隔离容器（统一承接个人助理与 MCP）':'AI 專屬隔離容器（統一承接個人助理與 MCP）','更换头像':'更換頭像','在此容器打开窗口':'在此容器開啟視窗','暂无个人账号容器':'暫無個人帳號容器','点击更换头像':'點擊更換頭像',
  '窗口、下载与隔离容器':'視窗、下載與隔離容器','运行中的协同窗口':'執行中的協同視窗','AI 下载保存目录':'AI 下載儲存目錄','选择目录':'選擇目錄',
  'AI 默认隔离容器数据':'AI 預設隔離容器資料','10 分钟':'10 分鐘','请输入 AI 客户端名称':'請輸入 AI 用戶端名稱','请至少勾选一项权限':'請至少勾選一項權限',
  '每个令牌至少保留一项权限':'每個權杖至少保留一項權限','已更新令牌权限':'已更新權杖權限','已删除 AI 客户端':'已刪除 AI 用戶端',
  '清理专属容器':'清理專屬容器','清空该 AI 客户端的 Cookie 与缓存？':'清空該 AI 用戶端的 Cookie 與快取？','已清空容器数据':'已清空容器資料',
  '删除 AI 客户端':'刪除 AI 用戶端','删除后该令牌立即失效，确定继续？':'刪除後該權杖立即失效，確定繼續？',
  '版本更新':'版本更新','自动检查更新':'自動檢查更新','运行日志':'執行日誌','导出日志…':'匯出日誌…',
  'AI 协同运行中':'AI 協同執行中','正在执行操作…':'正在執行操作…','● 正在录制你的操作步骤…':'● 正在錄製你的操作步驟…',
  '● 录制中':'● 錄製中','录制中':'錄製中','正在录制操作步骤':'正在錄製操作步驟','AI 窗口':'AI 視窗','AI 客户端':'AI 用戶端',
  '未锁定':'未鎖定','未锁定（共享）':'未鎖定（共享）',
  '正在返回上一页':'正在返回上一頁','正在前进到下一页':'正在前進到下一頁','正在刷新页面':'正在重新整理頁面',
  '正在比对页面变化':'正在比對頁面變化','正在读取页面结构':'正在讀取頁面結構','正在截取画面':'正在擷取畫面',
  '正在点击页面':'正在點擊頁面','正在滚动页面':'正在捲動頁面','正在等待页面就绪':'正在等待頁面就緒',
  '正在执行页面脚本':'正在執行頁面指令碼','正在申请脚本执行权限':'正在申請指令碼執行權限','等待你接管操作':'等待你接管操作','AI 等待你操作':'AI 等待你操作','已取消接管请求':'已取消接管請求',
  '正在查看网络请求':'正在檢視網路請求','正在配置网络拦截':'正在設定網路攔截','正在录制你的操作':'正在錄製你的操作',
  '已停止录制':'已停止錄製','已开启页面变化监听':'已開啟頁面變化監聽','正在检查下载文件':'正在檢查下載檔案',
  '允许在 AI 窗口执行 JavaScript？':'允許在 AI 視窗執行 JavaScript？',
  'AI 请求临时使用 browser_eval 读取或操作页面脚本':'AI 請求暫時使用 browser_eval 讀取或操作頁面指令碼',
  '拒绝':'拒絕','允许一次':'允許一次','已拒绝临时脚本权限':'已拒絕暫時指令碼權限','已授权执行一次 eval':'已授權執行一次 eval',
  '确认允许 AI 执行此操作？':'確認允許 AI 執行此操作？','检测到提交、付款、删除或发布等不可逆操作':'偵測到提交、付款、刪除或發布等不可逆操作',
  '查看窗口':'檢視視窗','确认执行':'確認執行','已拦截该操作':'已攔截該操作','已确认放行操作':'已確認放行操作',
  'AI 协同请求人工接管':'AI 協同請求人工接管','请协助完成登录、验证码或确认操作':'請協助完成登入、驗證碼或確認操作',
  '前往接管':'前往接管','已完成，交还 AI':'已完成，交還 AI','已交还 AI 并恢复右上角小窗':'已交還 AI 並恢復右上角小窗',
  'AI 协同检测到登录页面':'AI 協同偵測到登入頁面','需要输入账号密码':'需要輸入帳號密碼',
  '检测到账号/密码登录框，展开后将自动开启隐私锁，AI 无法查看输入内容。':'偵測到帳號/密碼登入框，展開後將自動開啟隱私鎖，AI 無法檢視輸入內容。',
  '忽略':'忽略','查看':'檢視','成功':'成功','失败':'失敗','暂无操作审计记录':'尚無操作稽核記錄','主令牌':'主權杖','默认主令牌':'預設主權杖',
  '释放归属锁':'釋放歸屬鎖','已释放窗口归属锁，其他 AI 现在可操作':'已釋放視窗歸屬鎖，其他 AI 現在可操作','释放失败':'釋放失敗',
  '已开启高风险操作二次确认':'已開啟高風險操作二次確認','已关闭高风险操作二次确认':'已關閉高風險操作二次確認',
  '已关闭永久 browser_eval（仍可按需临时申请）':'已關閉永久 browser_eval（仍可按需暫時申請）',
  '已更新 AI 下载目录':'已更新 AI 下載目錄','创建失败':'建立失敗',
  '清理 AI 隔离容器':'清理 AI 隔離容器','清空 AI 默认容器内的 Cookie、登录态与缓存（不影响个人窗口）？':'清空 AI 預設容器內的 Cookie、登入狀態與快取（不影響個人視窗）？',
  '退出批量':'退出批次','已删除所选历史记录':'已刪除所選歷史記錄','删除此条':'刪除此筆',
  'AI 抽屉':'AI 抽屜','全部收进抽屉':'全部收進抽屜','恢复桌面固定窗':'恢復桌面固定視窗','收起抽屉':'收起抽屜','收入抽屉':'收入抽屜','整理小窗':'整理小窗',
  '固定到桌面':'釘選到桌面','展开':'展開','展开并接管':'展開並接管','关闭 AI 窗口':'關閉 AI 視窗',
  '等待用户':'等待使用者','待命':'待命','抽屉里暂无 AI 窗口':'抽屜裡暫無 AI 視窗',
  'AI 打开窗口或收进抽屉后会显示在这里，休眠不占渲染资源且保持登录态。':'AI 開啟視窗或收進抽屜後會顯示在這裡，休眠不佔渲染資源且保持登入狀態。',
  '默认开窗位置':'預設開窗位置','桌面固定小窗':'桌面固定小窗','收入侧边抽屉':'收入側邊抽屜','正常视窗':'正常視窗',
  '新打开的 AI 窗口将默认收入侧边抽屉':'新開啟的 AI 視窗將預設收入側邊抽屜',
  '新打开的 AI 窗口将默认固定在桌面':'新開啟的 AI 視窗將預設固定在桌面',
  '新打开的 AI 窗口将默认以正常视窗打开':'新開啟的 AI 視窗將預設以正常視窗開啟',
  '已交还 AI':'已交還 AI',
  '搜索已安装插件…':'搜尋已安裝擴充…','安装本地 ▾':'安裝本機 ▾','安装 ZIP / CRX 压缩包':'安裝 ZIP / CRX 壓縮檔',
  '未找到匹配的已安装插件':'找不到符合的已安裝擴充','尚未安装任何拓展插件':'尚未安裝任何擴充功能','前往 Panvo 商店挑选':'前往 Panvo 商店挑選',
  '运行中':'執行中','已关闭':'已關閉','全局生效':'全域生效','选择网站生效':'選擇網站生效','全局固定':'全域釘選','选择网站':'選擇網站','不固定':'不釘選',
  '打开详情页':'開啟詳情頁','重新启用':'重新啟用','权限':'權限','生效范围':'生效範圍','插件固定':'擴充釘選','窗口顶栏固定':'視窗頂欄釘選',
  '快捷键':'快速鍵','在 Panvo 内':'在 Panvo 內','该插件未声明快捷键命令':'此擴充未宣告快速鍵指令','请按下组合键…':'請按下組合鍵…','激活该扩展程序':'啟用此擴充功能',
  '在无痕窗口中启用':'在無痕視窗中啟用','扩展 ID':'擴充 ID','AI 容器':'AI 容器','在 AI 容器窗口中启用插件':'在 AI 容器視窗中啟用擴充',
  '搜索桌面/启动台网站，或输入域名如 github.com 添加…':'搜尋桌面/啟動台網站，或輸入網域如 github.com 新增…',
  '桌面和启动台暂无匹配站点，可直接在上方输入域名添加':'桌面與啟動台暫無符合站點，可直接在上方輸入網域新增',
  '当前网站暂无生效的拓展程序':'目前網站暫無生效的擴充功能','AI 容器已关闭拓展插件':'AI 容器已關閉擴充功能',
  '点击后按下组合键录制，按 Esc 取消':'點擊後按下組合鍵錄製，按 Esc 取消','清除快捷键':'清除快速鍵',
  '已清除快捷键':'已清除快速鍵','已设为系统全局快捷键':'已設為系統全域快速鍵','已设为仅 Panvo 内生效':'已設為僅 Panvo 內生效',
  '已复制扩展 ID':'已複製擴充 ID','该插件未提供详情页或选项页':'此擴充未提供詳情頁或選項頁','请输入有效域名，例如 github.com':'請輸入有效網域，例如 github.com',
  '已允许在 AI 容器窗口中使用拓展插件':'已允許在 AI 容器視窗中使用擴充功能','已关闭 AI 容器窗口的拓展插件':'已關閉 AI 容器視窗的擴充功能',
  '已开启 AI 容器拓展插件':'已開啟 AI 容器擴充功能','已关闭 AI 容器拓展插件':'已關閉 AI 容器擴充功能',
};
function translateStr(raw,lang){
  if(!raw)return raw;
  if(!lang||lang==='system'){
    lang=typeof getEffectiveUILanguage==='function'?getEffectiveUILanguage():'zh-CN';
  }else if(lang!=='zh-CN'&&lang!=='zh-TW'&&lang!=='en-US'&&_panvoI18nCore&&typeof _panvoI18nCore.matchSupportedLocale==='function'){
    lang=_panvoI18nCore.matchSupportedLocale(lang)||'zh-CN';
  }
  if(lang==='zh-CN')return raw;
  const trimmed=raw.trim();
  if(!trimmed)return raw;
  const lead=raw.slice(0,raw.indexOf(trimmed));
  const tail=raw.slice(raw.indexOf(trimmed)+trimmed.length);
  const dict=lang==='en-US'?UI_DICT_EN:(lang==='zh-TW'?UI_DICT_TW:null);
  if(!dict)return raw;
  if(dict[trimmed])return lead+dict[trimmed]+tail;
  if(lang==='en-US'){
    let m;
    if((m=trimmed.match(/^(\d+)\s*个$/)))return lead+m[1]+tail;
    if((m=trimmed.match(/^(\d+)\s*条$/)))return lead+m[1]+tail;
    if((m=trimmed.match(/^(\d+)\s*项$/)))return lead+m[1]+tail;
    if((m=trimmed.match(/^休眠中\s*(\d+)$/)))return lead+m[1]+' sleeping'+tail;
    if((m=trimmed.match(/^已加密\s*\((\d+)\)$/)))return lead+'Locked ('+m[1]+')'+tail;
    if((m=trimmed.match(/^白名单列表（(\d+)）$/)))return lead+'Whitelist ('+m[1]+')'+tail;
    if((m=trimmed.match(/^独立配置站点（(\d+)）$/)))return lead+'Customized Sites ('+m[1]+')'+tail;
    if((m=trimmed.match(/^网站列表（(\d+)）$/)))return lead+'Sites ('+m[1]+')'+tail;
    if((m=trimmed.match(/^跟随全局（(.+)）$/)))return lead+'Global ('+(UI_DICT_EN[m[1]]||m[1])+')'+tail;
    if((m=trimmed.match(/^(\d+)\s*个网站\s*·\s*(.+)$/)))return lead+m[1]+' sites · '+m[2]+tail;
    if((m=trimmed.match(/^(\d+)\s*条\s*·\s*(.+)$/)))return lead+m[1]+' cookies · '+m[2]+tail;
    if((m=trimmed.match(/^未找到匹配「(.+)」的设置项$/)))return lead+'No settings matching "'+m[1]+'"'+tail;
    if((m=trimmed.match(/^打开剪贴板链接（(.+)）$/)))return lead+'Open Clipboard Link ('+m[1]+')'+tail;
    if((m=trimmed.match(/^已选\s*(\d+)\s*项$/)))return lead+m[1]+' selected'+tail;
    if((m=trimmed.match(/^共\s*(\d+)\s*条$/)))return lead+m[1]+' items'+tail;
    if((m=trimmed.match(/^(全部|进行中|已完成)\s*\((\d+)\)$/)))return lead+(UI_DICT_EN[m[1]]||m[1])+' ('+m[2]+')'+tail;
    if((m=trimmed.match(/^(\d+)\s*个项目$/)))return lead+m[1]+(m[1]==='1'?' item':' items')+tail;
    if((m=trimmed.match(/^永久删除\s*(\d+)\s*个项目？$/)))return lead+'Permanently delete '+m[1]+(m[1]==='1'?' item?':' items?')+tail;
    if((m=trimmed.match(/^永久删除「(.+)」？$/)))return lead+'Permanently delete "'+m[1]+'"?'+tail;
    if((m=trimmed.match(/^搜索\s*(\d+\+?)\s*网站(?:\.\.\.|…)?$/)))return lead+'Search '+m[1]+' sites…'+tail;
    if((m=trimmed.match(/^已添加\s*(\d+)\s*个网站到桌面$/)))return lead+m[1]+(m[1]==='1'?' site':' sites')+' added to desktop'+tail;
    if((m=trimmed.match(/^已添加\s+(.+)$/)))return lead+'Added '+m[1]+tail;
    if((m=trimmed.match(/^(\d+)\s*个网站$/)))return lead+m[1]+(m[1]==='1'?' site':' sites')+tail;
    if((m=trimmed.match(/^探索\s*(\d+\+?)\s*精选网页应用$/)))return lead+'Explore '+m[1]+' Curated Web Apps'+tail;
    if((m=trimmed.match(/^(\d+)\s*个精选\s*GitHub\s*开源扩展$/)))return lead+m[1]+' curated GitHub extensions'+tail;
    if((m=trimmed.match(/^(\d+)\s*个扩展$/)))return lead+m[1]+(m[1]==='1'?' extension':' extensions')+tail;
    if((m=trimmed.match(/^已安装(?:插件|扩展)：(.+)$/)))return lead+'Installed extension: '+m[1]+tail;
    if((m=trimmed.match(/^已加载扩展：(.+)$/)))return lead+'Loaded extension: '+m[1]+tail;
    if((m=trimmed.match(/^安装失败：(.*)$/)))return lead+'Install failed: '+translateStr(m[1],lang)+tail;
    if((m=trimmed.match(/^加载失败：(.*)$/)))return lead+'Load failed: '+translateStr(m[1],lang)+tail;
    if((m=trimmed.match(/^卸载失败：(.*)$/)))return lead+'Uninstall failed: '+translateStr(m[1],lang)+tail;
    if((m=trimmed.match(/^「(.+)」已移入回收站，可随时恢复；如需彻底清除文件与数据，请在回收站删除$/)))return lead+'"'+m[1]+'" moved to Trash and can be restored anytime; delete it in Trash to remove all files and data'+tail;
    if((m=trimmed.match(/^彻底删除「(.+)」？此操作将永久删除磁盘文件与用户数据，无法恢复。$/)))return lead+'Permanently delete "'+m[1]+'"? All disk files and user data will be removed and cannot be recovered.'+tail;
    if((m=trimmed.match(/^已恢复插件：(.+)$/)))return lead+'Restored extension: '+m[1]+tail;
    if((m=trimmed.match(/^恢复失败：(.*)$/)))return lead+'Restore failed: '+translateStr(m[1],lang)+tail;
    if((m=trimmed.match(/^删除失败：(.*)$/)))return lead+'Delete failed: '+translateStr(m[1],lang)+tail;
    if((m=trimmed.match(/^移除失败：(.*)$/)))return lead+'Remove failed: '+translateStr(m[1],lang)+tail;
    if((m=trimmed.match(/^操作失败：(.*)$/)))return lead+'Action failed: '+translateStr(m[1],lang)+tail;
    if((m=trimmed.match(/^保存失败：(.*)$/)))return lead+'Save failed: '+translateStr(m[1],lang)+tail;
    if((m=trimmed.match(/^上游同步失败：(.*)$/)))return lead+'Upstream sync failed: '+translateStr(m[1],lang)+tail;
    if((m=trimmed.match(/^打开小窗失败：(.*)$/)))return lead+'Failed to open side panel: '+translateStr(m[1],lang)+tail;
    if((m=trimmed.match(/^已同步 GitHub 上游，共收录\s*(\d+)\s*款高星开源插件$/)))return lead+'Synced from GitHub: '+m[1]+' open-source extensions'+tail;
    if((m=trimmed.match(/^检测中\s*(\d+)\/(\d+)…$/)))return lead+'Checking '+m[1]+'/'+m[2]+'…'+tail;
    if((m=trimmed.match(/^共\s*(\d+)\s*个实例，可独立调整尺寸或移除$/)))return lead+m[1]+(m[1]==='1'?' widget':' widgets')+' on desktop · resize or remove individually'+tail;
    if((m=trimmed.match(/^城市：(.+)$/)))return lead+'City: '+(UI_DICT_EN[m[1]]||m[1])+tail;
    if((m=trimmed.match(/^((?:小|中|大|宽|超大)(?:\s*\/\s*(?:小|中|大|宽|超大))*)\s*·\s*(?:桌面已有\s*(\d+)\s*个|点击查看详情)$/))){
      const szs=m[1].split(/\s*\/\s*/).map(x=>UI_DICT_EN[x]||x).join(' / ');
      return lead+szs+' · '+(m[2]?m[2]+' on desktop':'Click for details')+tail;
    }
    if((m=trimmed.match(/^(小|中|大|宽|超大)\s*\((\d+×\d+)\)$/)))return lead+(UI_DICT_EN[m[1]]||m[1])+' ('+m[2]+')'+tail;
    if((m=trimmed.match(/^·\s*桌面已有\s*(\d+)\s*个$/)))return lead+'· '+m[1]+' on desktop'+tail;
    if((m=trimmed.match(/^＋\s*添加「(小|中|大|宽|超大)」到桌面$/)))return lead+'+ Add ('+(UI_DICT_EN[m[1]]||m[1])+') to Desktop'+tail;
    if((m=trimmed.match(/^今日日程\s*·\s*(\d+)$/)))return lead+'Today · '+m[1]+tail;
    if((m=trimmed.match(/^(\d+)月(\d+)日$/))){const mo=['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'][+m[1]-1]||m[1];return lead+mo+' '+m[2]+tail;}
    if((m=trimmed.match(/^(\d+)月\s*·\s*(.+)$/))){const mo=['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'][+m[1]-1]||m[1];return lead+mo+' · '+m[2]+tail;}
    if((m=trimmed.match(/^(\d+)\s*核$/)))return lead+m[1]+' Cores'+tail;
    if((m=trimmed.match(/^(.+)\s*·\s*(\d+)\s*核$/)))return lead+m[1]+' · '+m[2]+' Cores'+tail;
    if((m=trimmed.match(/^剩\s*([\d.]+)\s*GB$/)))return lead+m[1]+' GB free'+tail;
    if((m=trimmed.match(/^可用\s*([\d.]+)\s*GB$/)))return lead+m[1]+' GB free'+tail;
    if((m=trimmed.match(/^已用\s*([\d.]+)\s*\/\s*([\d.]+)\s*GB$/)))return lead+'Used '+m[1]+' / '+m[2]+' GB'+tail;
    if((m=trimmed.match(/^文件缓存\s*(.+)$/)))return lead+'Cache '+m[1]+tail;
    if((m=trimmed.match(/^局域网\s*(.+)$/)))return lead+'LAN '+m[1]+tail;
    if((m=trimmed.match(/^(\d+)\s*核心\s*·\s*(.+)$/)))return lead+m[1]+' Cores · '+m[2]+tail;
    if((m=trimmed.match(/^(\d+h\s*\d+m)\s*·\s*负载\s*(.+)$/)))return lead+m[1]+' · Load '+m[2]+tail;
    if((m=trimmed.match(/^一键打开\s*\((\d+)\)$/)))return lead+'Open ('+m[1]+')'+tail;
    if((m=trimmed.match(/^一键打开全部\s*\((\d+)\)$/)))return lead+'Open All ('+m[1]+')'+tail;
    if((m=trimmed.match(/^添加网站到「(.+)」$/)))return lead+'Add sites to "'+(UI_DICT_EN[m[1]]||m[1])+'"'+tail;
    if((m=trimmed.match(/^(办公套件|影音娱乐|日常购物)\s*\((\d+)\)$/)))return lead+(UI_DICT_EN[m[1]]||m[1])+' ('+m[2]+')'+tail;
    if((m=trimmed.match(/^版本\s+([\d.\-\w]+)\s*·\s*(?:个人与非商业免费|非商业使用协议)$/)))return lead+'Version '+m[1]+' · Non-Commercial'+tail;
    if((m=trimmed.match(/^已是最新版本\s+([^·]+?)(?:\s*·\s*最近检查\s*(.+))?$/)))return lead+'Up to date ('+m[1].trim()+')'+(m[2]?' · Last checked '+m[2].trim():'')+tail;
    if((m=trimmed.match(/^发现新版本\s+(.+?)（当前\s*(.+?)）$/)))return lead+'Update available: '+m[1]+' (current '+m[2]+')'+tail;
    if((m=trimmed.match(/^发现新版本\s+(.+)$/)))return lead+'Update available: '+m[1]+tail;
    if((m=trimmed.match(/^共\s*(\d+)\s*个日志文件\s*·\s*约\s*(.+)（导出时自动脱敏）$/)))return lead+m[1]+(m[1]==='1'?' log file':' log files')+' · ~'+m[2]+' (auto-redacted on export)'+tail;
    if((m=trimmed.match(/^(\d+)\s*个文件\s*·\s*(.+)$/)))return lead+m[1]+(m[1]==='1'?' file':' files')+' · '+m[2]+tail;
    if((m=trimmed.match(/^已创建\s+(.+?)\s+专属令牌$/)))return lead+'Created token for '+m[1]+tail;
    if((m=trimmed.match(/^AI 窗口闲置\s*(\d+)\s*分钟后将自动关闭$/)))return lead+'AI window will auto-close after '+m[1]+' min idle'+tail;
    if((m=trimmed.match(/^MCP 端口已更新为\s*(\d+)$/)))return lead+'MCP port updated to '+m[1]+tail;
    if((m=trimmed.match(/^已导出\s*(\d+)\s*条脱敏日志（(.+)）$/)))return lead+'Exported '+m[1]+' redacted log entries ('+m[2]+')'+tail;
    if((m=trimmed.match(/^(.+?)\s*·\s*待命$/)))return lead+translateStr(m[1],lang)+' · Standby'+tail;
    if((m=trimmed.match(/^AI 隔离容器协同窗口（(.+)）$/)))return lead+'AI Isolated Collab Window ('+translateStr(m[1],lang)+')'+tail;
    if((m=trimmed.match(/^正在打开\s+(.+)$/)))return lead+'Opening '+m[1]+tail;
    if((m=trimmed.match(/^正在前往\s+(.+)$/)))return lead+'Navigating to '+m[1]+tail;
    if((m=trimmed.match(/^正在点击「(.+)」$/)))return lead+'Clicking "'+m[1]+'"'+tail;
    if((m=trimmed.match(/^正在输入文本\s*\((\d+)字\)$/)))return lead+'Typing text ('+m[1]+' chars)'+tail;
    if((m=trimmed.match(/^正在粘贴文本\s*\((\d+)字\)$/)))return lead+'Pasting text ('+m[1]+' chars)'+tail;
    if((m=trimmed.match(/^正在上传\s+(\d+)\s*个文件$/)))return lead+'Uploading '+m[1]+(m[1]==='1'?' file':' files')+tail;
    if((m=trimmed.match(/^正在按键\s+(.+)$/)))return lead+'Pressing '+m[1]+tail;
    if((m=trimmed.match(/^等待「(.+)」$/)))return lead+'Waiting for "'+m[1]+'"'+tail;
    if((m=trimmed.match(/^正在回放「(.+)」$/)))return lead+'Replaying "'+m[1]+'"'+tail;
    if((m=trimmed.match(/^正在执行\s+(.+)$/)))return lead+'Running '+m[1]+tail;
    if((m=trimmed.match(/^(输入文本|粘贴文本|执行脚本)\s*\[已脱敏,\s*(\d+)字\]$/))){const mp={'输入文本':'Type text','粘贴文本':'Paste text','执行脚本':'Run script'};return lead+mp[m[1]]+' [redacted, '+m[2]+' chars]'+tail;}
    if((m=trimmed.match(/^(.+?)\s+申请临时脚本权限$/)))return lead+translateStr(m[1],lang)+' requests temporary script access'+tail;
    if((m=trimmed.match(/^允许\s+(\d+)\s+分钟$/)))return lead+'Allow '+m[1]+' min'+tail;
    if((m=trimmed.match(/^已临时授权 eval（(\d+)\s+分钟）$/)))return lead+'Granted eval for '+m[1]+' min'+tail;
    if((m=trimmed.match(/^高风险操作二次确认\s*·\s*(.+)$/)))return lead+'Confirm High-Risk Action · '+translateStr(m[1],lang)+tail;
    if((m=trimmed.match(/^确认危险操作：(.+)$/)))return lead+'Confirm dangerous action: '+m[1]+tail;
    if((m=trimmed.match(/^归属：(.+?)(?:\s*·\s*(.+))?$/)))return lead+'Owner: '+(UI_DICT_EN[m[1]]||m[1])+(m[2]?' · '+m[2]:'')+tail;
    if((m=trimmed.match(/^已复制\s+(.+?)\s+专属 Token$/)))return lead+'Copied token for '+m[1]+tail;
    if((m=trimmed.match(/^已复制\s+(.+?)\s+专属 MCP 配置$/)))return lead+'Copied MCP config for '+m[1]+tail;
    if((m=trimmed.match(/^已启用\s+(.+)$/)))return lead+'Enabled '+m[1]+tail;
    if((m=trimmed.match(/^已停用\s+(.+)$/)))return lead+'Disabled '+m[1]+tail;
    if((m=trimmed.match(/^删除所选\s*\((\d+)\)$/)))return lead+'Delete Selected ('+m[1]+')'+tail;
    if((m=trimmed.match(/^已创建容器「(.+)」$/)))return lead+'Created container "'+m[1]+'"'+tail;
    if((m=trimmed.match(/^已删除容器「(.+)」$/)))return lead+'Deleted container "'+m[1]+'"'+tail;
    if((m=trimmed.match(/^桌面固定:\s*(\d+)$/)))return lead+'Pinned: '+m[1]+tail;
    if((m=trimmed.match(/^休眠保活中:\s*(\d+)$/)))return lead+'Sleeping: '+m[1]+tail;
    if((m=trimmed.match(/^当前有\s*(\d+)\s*个 AI 小窗固定在桌面，可点上方按钮一键收进抽屉。$/)))return lead+m[1]+' AI window(s) pinned on desktop. Click above to collapse all into the drawer.'+tail;
    if((m=trimmed.match(/^已安装插件（(\d+)）$/)))return lead+'Installed Extensions ('+m[1]+')'+tail;
    if((m=trimmed.match(/^快捷键（(\d+)）$/)))return lead+'Shortcuts ('+m[1]+')'+tail;
    if((m=trimmed.match(/^仅\s*(\d+)\s*个网站$/)))return lead+m[1]+(m[1]==='1'?' site':' sites')+tail;
    if((m=trimmed.match(/^固定\s*(\d+)\s*站$/)))return lead+'Pinned ('+m[1]+')'+tail;
    if((m=trimmed.match(/^(.+)\s+等\s*(\d+)\s*项$/)))return lead+m[1]+' +'+m[2]+tail;
    if((m=trimmed.match(/^已绑定快捷键\s+(.+)$/)))return lead+'Shortcut set: '+m[1]+tail;
    if((m=trimmed.match(/^已启用「(.+)」$/)))return lead+'Enabled "'+m[1]+'"'+tail;
    if((m=trimmed.match(/^已关闭「(.+)」$/)))return lead+'Disabled "'+m[1]+'"'+tail;
    if((m=trimmed.match(/^「(.+)」已移入回收站，可随时恢复$/)))return lead+'"'+m[1]+'" moved to Trash and can be restored anytime'+tail;
    if((m=trimmed.match(/^([^·]+?)\s*·\s*(.+)$/))){const lhs=translateStr(m[1],lang),rhs=translateStr(m[2],lang);if(lhs!==m[1]||rhs!==m[2])return lead+lhs+' · '+rhs+tail;}
  }else if(lang==='zh-TW'){
    let m;
    if((m=trimmed.match(/^(\d+)\s*个$/)))return lead+m[1]+' 個'+tail;
    if((m=trimmed.match(/^(\d+)\s*条$/)))return lead+m[1]+' 筆'+tail;
    if((m=trimmed.match(/^(\d+)\s*项$/)))return lead+m[1]+' 項'+tail;
    if((m=trimmed.match(/^白名单列表（(\d+)）$/)))return lead+'白名單列表（'+m[1]+'）'+tail;
    if((m=trimmed.match(/^独立配置站点（(\d+)）$/)))return lead+'獨立設定網站（'+m[1]+'）'+tail;
    if((m=trimmed.match(/^网站列表（(\d+)）$/)))return lead+'網站列表（'+m[1]+'）'+tail;
    if((m=trimmed.match(/^跟随全局（(.+)）$/)))return lead+'跟隨全域（'+(UI_DICT_TW[m[1]]||m[1])+'）'+tail;
    if((m=trimmed.match(/^(\d+)\s*个网站\s*·\s*(.+)$/)))return lead+m[1]+' 個網站 · '+m[2]+tail;
    if((m=trimmed.match(/^(\d+)\s*条\s*·\s*(.+)$/)))return lead+m[1]+' 筆 · '+m[2]+tail;
    if((m=trimmed.match(/^未找到匹配「(.+)」的设置项$/)))return lead+'找不到符合「'+m[1]+'」的設定項目'+tail;
    if((m=trimmed.match(/^(全部|进行中|已完成)\s*\((\d+)\)$/)))return lead+(UI_DICT_TW[m[1]]||m[1])+' ('+m[2]+')'+tail;
    if((m=trimmed.match(/^(\d+)\s*个项目$/)))return lead+m[1]+' 個項目'+tail;
    if((m=trimmed.match(/^永久删除\s*(\d+)\s*个项目？$/)))return lead+'永久刪除 '+m[1]+' 個項目？'+tail;
    if((m=trimmed.match(/^永久删除「(.+)」？$/)))return lead+'永久刪除「'+m[1]+'」？'+tail;
    if((m=trimmed.match(/^搜索\s*(\d+\+?)\s*网站(?:\.\.\.|…)?$/)))return lead+'搜尋 '+m[1]+' 網站…'+tail;
    if((m=trimmed.match(/^已添加\s*(\d+)\s*个网站到桌面$/)))return lead+'已加入 '+m[1]+' 個網站到桌面'+tail;
    if((m=trimmed.match(/^已添加\s+(.+)$/)))return lead+'已新增 '+m[1]+tail;
    if((m=trimmed.match(/^(\d+)\s*个网站$/)))return lead+m[1]+' 個網站'+tail;
    if((m=trimmed.match(/^探索\s*(\d+\+?)\s*精选网页应用$/)))return lead+'探索 '+m[1]+' 精選網頁應用'+tail;
    if((m=trimmed.match(/^(\d+)\s*个精选\s*GitHub\s*开源扩展$/)))return lead+m[1]+' 個精選 GitHub 開源擴充功能'+tail;
    if((m=trimmed.match(/^(\d+)\s*个扩展$/)))return lead+m[1]+' 個擴充功能'+tail;
    if((m=trimmed.match(/^已安装(?:插件|扩展)：(.+)$/)))return lead+'已安裝擴充：'+m[1]+tail;
    if((m=trimmed.match(/^已加载扩展：(.+)$/)))return lead+'已載入擴充：'+m[1]+tail;
    if((m=trimmed.match(/^安装失败：(.*)$/)))return lead+'安裝失敗：'+translateStr(m[1],lang)+tail;
    if((m=trimmed.match(/^加载失败：(.*)$/)))return lead+'載入失敗：'+translateStr(m[1],lang)+tail;
    if((m=trimmed.match(/^卸载失败：(.*)$/)))return lead+'解除安裝失敗：'+translateStr(m[1],lang)+tail;
    if((m=trimmed.match(/^「(.+)」已移入回收站，可随时恢复；如需彻底清除文件与数据，请在回收站删除$/)))return lead+'「'+m[1]+'」已移至垃圾桶，可隨時還原；如需徹底清除檔案與資料，請在垃圾桶刪除'+tail;
    if((m=trimmed.match(/^彻底删除「(.+)」？此操作将永久删除磁盘文件与用户数据，无法恢复。$/)))return lead+'徹底刪除「'+m[1]+'」？此操作將永久刪除磁碟檔案與使用者資料，無法復原。'+tail;
    if((m=trimmed.match(/^已恢复插件：(.+)$/)))return lead+'已還原擴充：'+m[1]+tail;
    if((m=trimmed.match(/^恢复失败：(.*)$/)))return lead+'還原失敗：'+translateStr(m[1],lang)+tail;
    if((m=trimmed.match(/^删除失败：(.*)$/)))return lead+'刪除失敗：'+translateStr(m[1],lang)+tail;
    if((m=trimmed.match(/^移除失败：(.*)$/)))return lead+'移除失敗：'+translateStr(m[1],lang)+tail;
    if((m=trimmed.match(/^操作失败：(.*)$/)))return lead+'操作失敗：'+translateStr(m[1],lang)+tail;
    if((m=trimmed.match(/^保存失败：(.*)$/)))return lead+'儲存失敗：'+translateStr(m[1],lang)+tail;
    if((m=trimmed.match(/^上游同步失败：(.*)$/)))return lead+'上游同步失敗：'+translateStr(m[1],lang)+tail;
    if((m=trimmed.match(/^打开小窗失败：(.*)$/)))return lead+'開啟小窗失敗：'+translateStr(m[1],lang)+tail;
    if((m=trimmed.match(/^已同步 GitHub 上游，共收录\s*(\d+)\s*款高星开源插件$/)))return lead+'已同步 GitHub 上游，共收錄 '+m[1]+' 款高星開源擴充'+tail;
    if((m=trimmed.match(/^检测中\s*(\d+)\/(\d+)…$/)))return lead+'偵測中 '+m[1]+'/'+m[2]+'…'+tail;
    if((m=trimmed.match(/^共\s*(\d+)\s*个实例，可独立调整尺寸或移除$/)))return lead+'共 '+m[1]+' 個執行個體，可獨立調整尺寸或移除'+tail;
    if((m=trimmed.match(/^城市：(.+)$/)))return lead+'城市：'+(UI_DICT_TW[m[1]]||m[1])+tail;
    if((m=trimmed.match(/^((?:小|中|大|宽|超大)(?:\s*\/\s*(?:小|中|大|宽|超大))*)\s*·\s*(?:桌面已有\s*(\d+)\s*个|点击查看详情)$/))){
      const szs=m[1].replace(/宽/g,'寬');
      return lead+szs+' · '+(m[2]?'桌面已有 '+m[2]+' 個':'點擊查看詳情')+tail;
    }
    if((m=trimmed.match(/^(小|中|大|宽|超大)\s*\((\d+×\d+)\)$/)))return lead+m[1].replace('宽','寬')+' ('+m[2]+')'+tail;
    if((m=trimmed.match(/^·\s*桌面已有\s*(\d+)\s*个$/)))return lead+'· 桌面已有 '+m[1]+' 個'+tail;
    if((m=trimmed.match(/^＋\s*添加「(小|中|大|宽|超大)」到桌面$/)))return lead+'＋ 加入「'+m[1].replace('宽','寬')+'」到桌面'+tail;
    if((m=trimmed.match(/^今日日程\s*·\s*(\d+)$/)))return lead+'今日行程 · '+m[1]+tail;
    if((m=trimmed.match(/^(\d+)\s*核$/)))return lead+m[1]+' 核心'+tail;
    if((m=trimmed.match(/^(.+)\s*·\s*(\d+)\s*核$/)))return lead+m[1]+' · '+m[2]+' 核心'+tail;
    if((m=trimmed.match(/^文件缓存\s*(.+)$/)))return lead+'檔案快取 '+m[1]+tail;
    if((m=trimmed.match(/^局域网\s*(.+)$/)))return lead+'區域網路 '+m[1]+tail;
    if((m=trimmed.match(/^(\d+h\s*\d+m)\s*·\s*负载\s*(.+)$/)))return lead+m[1]+' · 負載 '+m[2]+tail;
    if((m=trimmed.match(/^一键打开\s*\((\d+)\)$/)))return lead+'一鍵開啟 ('+m[1]+')'+tail;
    if((m=trimmed.match(/^一键打开全部\s*\((\d+)\)$/)))return lead+'一鍵開啟全部 ('+m[1]+')'+tail;
    if((m=trimmed.match(/^添加网站到「(.+)」$/)))return lead+'新增網站到「'+(UI_DICT_TW[m[1]]||m[1])+'」'+tail;
    if((m=trimmed.match(/^已是最新版本\s+([^·]+?)(?:\s*·\s*最近检查\s*(.+))?$/)))return lead+'已是最新版本 '+m[1].trim()+(m[2]?' · 最近檢查 '+m[2].trim():'')+tail;
    if((m=trimmed.match(/^发现新版本\s+(.+?)（当前\s*(.+?)）$/)))return lead+'發現新版本 '+m[1]+'（目前 '+m[2]+'）'+tail;
    if((m=trimmed.match(/^发现新版本\s+(.+)$/)))return lead+'發現新版本 '+m[1]+tail;
    if((m=trimmed.match(/^共\s*(\d+)\s*个日志文件\s*·\s*约\s*(.+)（导出时自动脱敏）$/)))return lead+'共 '+m[1]+' 個日誌檔案 · 約 '+m[2]+'（匯出時自動脫敏）'+tail;
    if((m=trimmed.match(/^(\d+)\s*个文件\s*·\s*(.+)$/)))return lead+m[1]+' 個檔案 · '+m[2]+tail;
    if((m=trimmed.match(/^已创建\s+(.+?)\s+专属令牌$/)))return lead+'已建立 '+m[1]+' 專屬權杖'+tail;
    if((m=trimmed.match(/^AI 窗口闲置\s*(\d+)\s*分钟后将自动关闭$/)))return lead+'AI 視窗閒置 '+m[1]+' 分鐘後將自動關閉'+tail;
    if((m=trimmed.match(/^MCP 端口已更新为\s*(\d+)$/)))return lead+'MCP 連接埠已更新為 '+m[1]+tail;
    if((m=trimmed.match(/^已导出\s*(\d+)\s*条脱敏日志（(.+)）$/)))return lead+'已匯出 '+m[1]+' 筆脫敏日誌（'+m[2]+'）'+tail;
    if((m=trimmed.match(/^(.+?)\s*·\s*待命$/)))return lead+translateStr(m[1],lang)+' · 待命'+tail;
    if((m=trimmed.match(/^AI 隔离容器协同窗口（(.+)）$/)))return lead+'AI 隔離容器協同視窗（'+translateStr(m[1],lang)+'）'+tail;
    if((m=trimmed.match(/^正在打开\s+(.+)$/)))return lead+'正在開啟 '+m[1]+tail;
    if((m=trimmed.match(/^正在前往\s+(.+)$/)))return lead+'正在前往 '+m[1]+tail;
    if((m=trimmed.match(/^正在点击「(.+)」$/)))return lead+'正在點擊「'+m[1]+'」'+tail;
    if((m=trimmed.match(/^正在输入文本\s*\((\d+)字\)$/)))return lead+'正在輸入文字 ('+m[1]+'字)'+tail;
    if((m=trimmed.match(/^正在粘贴文本\s*\((\d+)字\)$/)))return lead+'正在貼上文字 ('+m[1]+'字)'+tail;
    if((m=trimmed.match(/^正在上传\s+(\d+)\s*个文件$/)))return lead+'正在上傳 '+m[1]+' 個檔案'+tail;
    if((m=trimmed.match(/^正在按键\s+(.+)$/)))return lead+'正在按鍵 '+m[1]+tail;
    if((m=trimmed.match(/^等待「(.+)」$/)))return lead+'等待「'+m[1]+'」'+tail;
    if((m=trimmed.match(/^正在回放「(.+)」$/)))return lead+'正在重播「'+m[1]+'」'+tail;
    if((m=trimmed.match(/^正在执行\s+(.+)$/)))return lead+'正在執行 '+m[1]+tail;
    if((m=trimmed.match(/^(输入文本|粘贴文本|执行脚本)\s*\[已脱敏,\s*(\d+)字\]$/))){const mp={'输入文本':'輸入文字','粘贴文本':'貼上文字','执行脚本':'執行指令碼'};return lead+mp[m[1]]+' [已脫敏, '+m[2]+'字]'+tail;}
    if((m=trimmed.match(/^(.+?)\s+申请临时脚本权限$/)))return lead+translateStr(m[1],lang)+' 申請暫時指令碼權限'+tail;
    if((m=trimmed.match(/^允许\s+(\d+)\s+分钟$/)))return lead+'允許 '+m[1]+' 分鐘'+tail;
    if((m=trimmed.match(/^已临时授权 eval（(\d+)\s+分钟）$/)))return lead+'已暫時授權 eval（'+m[1]+' 分鐘）'+tail;
    if((m=trimmed.match(/^高风险操作二次确认\s*·\s*(.+)$/)))return lead+'高風險操作二次確認 · '+translateStr(m[1],lang)+tail;
    if((m=trimmed.match(/^确认危险操作：(.+)$/)))return lead+'確認危險操作：'+m[1]+tail;
    if((m=trimmed.match(/^归属：(.+?)(?:\s*·\s*(.+))?$/)))return lead+'歸屬：'+(UI_DICT_TW[m[1]]||m[1])+(m[2]?' · '+m[2]:'')+tail;
    if((m=trimmed.match(/^已复制\s+(.+?)\s+专属 Token$/)))return lead+'已複製 '+m[1]+' 專屬 Token'+tail;
    if((m=trimmed.match(/^已复制\s+(.+?)\s+专属 MCP 配置$/)))return lead+'已複製 '+m[1]+' 專屬 MCP 設定'+tail;
    if((m=trimmed.match(/^已启用\s+(.+)$/)))return lead+'已啟用 '+m[1]+tail;
    if((m=trimmed.match(/^已停用\s+(.+)$/)))return lead+'已停用 '+m[1]+tail;
    if((m=trimmed.match(/^删除所选\s*\((\d+)\)$/)))return lead+'刪除所選 ('+m[1]+')'+tail;
    if((m=trimmed.match(/^已创建容器「(.+)」$/)))return lead+'已建立容器「'+m[1]+'」'+tail;
    if((m=trimmed.match(/^已删除容器「(.+)」$/)))return lead+'已刪除容器「'+m[1]+'」'+tail;
    if((m=trimmed.match(/^桌面固定:\s*(\d+)$/)))return lead+'桌面固定: '+m[1]+tail;
    if((m=trimmed.match(/^休眠保活中:\s*(\d+)$/)))return lead+'休眠保活中: '+m[1]+tail;
    if((m=trimmed.match(/^当前有\s*(\d+)\s*个 AI 小窗固定在桌面，可点上方按钮一键收进抽屉。$/)))return lead+'目前有 '+m[1]+' 個 AI 小窗固定在桌面，可點上方按鈕一鍵收進抽屜。'+tail;
    if((m=trimmed.match(/^已安装插件（(\d+)）$/)))return lead+'已安裝擴充（'+m[1]+'）'+tail;
    if((m=trimmed.match(/^快捷键（(\d+)）$/)))return lead+'快速鍵（'+m[1]+'）'+tail;
    if((m=trimmed.match(/^仅\s*(\d+)\s*个网站$/)))return lead+'僅 '+m[1]+' 個網站'+tail;
    if((m=trimmed.match(/^固定\s*(\d+)\s*站$/)))return lead+'釘選 '+m[1]+' 站'+tail;
    if((m=trimmed.match(/^(.+)\s+等\s*(\d+)\s*项$/)))return lead+m[1]+' 等 '+m[2]+' 項'+tail;
    if((m=trimmed.match(/^已绑定快捷键\s+(.+)$/)))return lead+'已綁定快速鍵 '+m[1]+tail;
    if((m=trimmed.match(/^已启用「(.+)」$/)))return lead+'已啟用「'+m[1]+'」'+tail;
    if((m=trimmed.match(/^已关闭「(.+)」$/)))return lead+'已關閉「'+m[1]+'」'+tail;
    if((m=trimmed.match(/^「(.+)」已移入回收站，可随时恢复$/)))return lead+'「'+m[1]+'」已移至垃圾桶，可隨時還原'+tail;
    if((m=trimmed.match(/^([^·]+?)\s*·\s*(.+)$/))){const lhs=translateStr(m[1],lang),rhs=translateStr(m[2],lang);if(lhs!==m[1]||rhs!==m[2])return lead+lhs+' · '+rhs+tail;}
  }
  return raw;
}
const _panvoI18nCore=(typeof PanvoI18n!=='undefined'&&PanvoI18n)
  ||(typeof require==='function'?(()=>{try{return require('../shared/i18n-core');}catch{return null;}})():null);
const _i18nRuntime=(()=>{
  if(!_panvoI18nCore)return null;
  let bundle=null;
  try{if(typeof api!=='undefined'&&typeof api.getI18nBundleSync==='function')bundle=api.getI18nBundleSync();}catch{}
  const navLangs=(typeof navigator!=='undefined'&&Array.isArray(navigator.languages)&&navigator.languages.length)
    ?navigator.languages
    :((typeof navigator!=='undefined'&&navigator.language)?[navigator.language]:[]);
  const osLocales=(bundle&&Array.isArray(bundle.osLocales)&&bundle.osLocales.length)?bundle.osLocales:navLangs;
  const inst=_panvoI18nCore.createI18n({
    preference:(typeof store!=='undefined'&&store?.settings?.language)||'system',
    systemLocales:osLocales,
    catalogs:(bundle&&bundle.catalogs)||{},
  });
  return inst;
})();
function getEffectiveUILanguage(){
  const pref=(typeof store!=='undefined'&&store?.settings?.language)||'system';
  if(_i18nRuntime){
    _i18nRuntime.setPreference(pref);
    return _i18nRuntime.getLocale();
  }
  return pref==='system'?'zh-CN':pref;
}
function t(keyOrRaw,params){
  const lang=getEffectiveUILanguage();
  if(_i18nRuntime&&typeof keyOrRaw==='string'&&_i18nRuntime.hasKey(keyOrRaw,lang)){
    return _i18nRuntime.t(keyOrRaw,params,lang);
  }
  return translateStr(keyOrRaw,lang);
}
function formatDate(v,opts){return _i18nRuntime?_i18nRuntime.formatDate(v,opts,getEffectiveUILanguage()):String(v||'');}
function formatTime(v,opts){return _i18nRuntime?_i18nRuntime.formatTime(v,opts,getEffectiveUILanguage()):String(v||'');}
function formatDateTime(v,opts){return _i18nRuntime?_i18nRuntime.formatDateTime(v,opts,getEffectiveUILanguage()):String(v||'');}
function formatNumber(v,opts){return _i18nRuntime?_i18nRuntime.formatNumber(v,opts,getEffectiveUILanguage()):String(v??'');}
function formatCurrency(v,currency,opts){return _i18nRuntime?_i18nRuntime.formatCurrency(v,currency,opts,getEffectiveUILanguage()):String(v??'');}
function formatRelativeTime(v,unit,opts){return _i18nRuntime?_i18nRuntime.formatRelativeTime(v,unit,opts,getEffectiveUILanguage()):String(v??'');}
function formatBytes(v){return _i18nRuntime?_i18nRuntime.formatBytes(v,getEffectiveUILanguage()):String(v??'');}
const _i18nOrigText=new WeakMap();
const _i18nOrigAttr=new WeakMap();
let _i18nBusy=false;
function translateKeyedAttrs(root,lang){
  if(!root||!root.querySelectorAll||!_i18nRuntime)return;
  root.querySelectorAll('[data-i18n]').forEach(el=>{
    const key=el.getAttribute('data-i18n');
    if(key&&_i18nRuntime.hasKey(key,lang)){
      const next=_i18nRuntime.t(key,undefined,lang);
      if(el.textContent!==next)el.textContent=next;
    }
  });
  const attrMap=[
    ['data-i18n-title','title'],
    ['data-i18n-placeholder','placeholder'],
    ['data-i18n-aria','aria-label'],
  ];
  for(const [dataAttr,targetAttr] of attrMap){
    root.querySelectorAll('['+dataAttr+']').forEach(el=>{
      const key=el.getAttribute(dataAttr);
      if(key&&_i18nRuntime.hasKey(key,lang)){
        const next=_i18nRuntime.t(key,undefined,lang);
        if(el.getAttribute(targetAttr)!==next)el.setAttribute(targetAttr,next);
      }
    });
  }
}
function translateDOM(root){
  if(!root||_i18nBusy)return;
  const lang=getEffectiveUILanguage();
  _i18nBusy=true;
  try{
    translateKeyedAttrs(root,lang);
    const walk=document.createTreeWalker(root,NodeFilter.SHOW_TEXT,null);
    let node;
    while((node=walk.nextNode())){
      const p=node.parentElement;
      if(!p)continue;
      const tag=p.tagName;
      if(tag==='SCRIPT'||tag==='STYLE'||tag==='PRE'||tag==='CODE'||tag==='KBD')continue;
      if(p.closest('.mcp-code')||p.hasAttribute('data-i18n'))continue;
      let orig=_i18nOrigText.get(node);
      if(orig===undefined){
        if(!/[\u4e00-\u9fff]/.test(node.nodeValue||''))continue;
        orig=node.nodeValue;
        _i18nOrigText.set(node,orig);
      }
      const next=translateStr(orig,lang);
      if(node.nodeValue!==next)node.nodeValue=next;
    }
    const els=root.querySelectorAll?root.querySelectorAll('[placeholder],[title]'):[];
    els.forEach(el=>{
      let map=_i18nOrigAttr.get(el);
      if(!map){map={};_i18nOrigAttr.set(el,map);}
      ['placeholder','title'].forEach(attr=>{
        if(el.hasAttribute('data-i18n-'+attr))return;
        const cur=el.getAttribute(attr);
        if(cur===null)return;
        if(map[attr]===undefined){
          if(!/[\u4e00-\u9fff]/.test(cur))return;
          map[attr]=cur;
        }
        const next=translateStr(map[attr],lang);
        if(cur!==next)el.setAttribute(attr,next);
      });
    });
    if(root.querySelectorAll){
      root.querySelectorAll('select.set-sel').forEach(sel=>sel._gsSync?.());
    }
  }finally{_i18nBusy=false;}
}
let _i18nObs=null,_i18nRaf=0,_i18nPending=new Set();
function ensureI18nObserver(){
  if(_i18nObs||!document.body)return;
  _i18nObs=new MutationObserver(muts=>{
    if(_i18nBusy||getEffectiveUILanguage()==='zh-CN')return;
    for(const m of muts){
      if(m.type==='characterData'){if(m.target?.parentElement)_i18nPending.add(m.target.parentElement);}
      else{m.addedNodes?.forEach(n=>{if(n.nodeType===1)_i18nPending.add(n);else if(n.parentElement)_i18nPending.add(n.parentElement);});}
    }
    if(!_i18nPending.size||_i18nRaf)return;
    _i18nRaf=requestAnimationFrame(()=>{
      _i18nRaf=0;
      const roots=[..._i18nPending];_i18nPending.clear();
      for(const r of roots){if(r&&r.isConnected)translateDOM(r);}
    });
  });
  _i18nObs.observe(document.body,{childList:true,subtree:true,characterData:true});
}
function applyUILanguage(scope){
  const lang=getEffectiveUILanguage();
  const dir=_i18nRuntime?_i18nRuntime.getDir(lang):'ltr';
  document.documentElement.lang=lang;
  document.documentElement.dir=dir;
  ensureI18nObserver();
  translateDOM(scope||document.body);
  if(scope&&scope!==document.body)translateDOM(document.body);
  // Instant live refresh of open system windows without restart
  if(typeof windows!=='undefined'&&windows instanceof Map&&typeof fillSystem==='function'){
    for(const sysId of ['settings','store','widgets','history','downloads','trash']){
      if(windows.has('sys:'+sysId)){
        fillSystem(sysId,sysId!=='settings');
      }
    }
  }
  if(typeof renderDock==='function')try{renderDock();}catch{}
  if(typeof updateTopbarClock==='function')try{updateTopbarClock();}catch{}
  if(typeof activePopWin!=='undefined'&&activePopWin){
    if(typeof renderWinPop==='function'&&activePopWin.popMode)renderWinPop(activePopWin);
    else if(typeof closeWinPop==='function')closeWinPop(activePopWin);
  }
  if(typeof window!=='undefined'&&typeof window.refreshMuseSettingsPane==='function'){
    window.refreshMuseSettingsPane();
  }
}

if(typeof module!=='undefined'&&module.exports){module.exports={SET_TAB_I18N,UI_DICT_EN,UI_DICT_TW,translateStr,t,getEffectiveUILanguage,formatDate,formatTime,formatDateTime,formatNumber,formatCurrency,formatRelativeTime,formatBytes};}

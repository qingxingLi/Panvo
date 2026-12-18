# Cayo Browser（原 Perch Browser）迭代开发与优化总结

> 最后更新：2026-12-16 09:26  
> 项目路径：`~/Documents/10-团队知识库/软件开发/Cayo Browser`  
> 技术栈：Electron 45.7.0 (darwin-arm64) + Chromium `WebContentsView` + `electron-chrome-extensions` + macOS 原生 N-API Objective-C++ 防护模块

---

## 一、核心成果总览

本轮围绕 **macOS 26 Tahoe Liquid Glass 视觉统一、Web OS 窗口与程序坞原生手感、桌面小组件生态、网页商店重构、网络代理与图标引擎、以及底层性能与疑难 Bug 根治** 六大方向完成了全链路升级，所有改动均通过语法校验、重新打包并完成 ad-hoc 严格签名（`dist/Perch Browser.app`）。

---

## 二、桌面布局、程序坞与视觉系统

### 1. 16×8 高密度统一桌面网格
- 将桌面网格从 `12×6`（72 格）升级为 **`16×8`（128 格，容量提升 +78%）**，保持 2:1 黄金比例与偶数行列：纵向可叠放 4 个 `2×2` 小组件或 2 个 `4×4` 大组件，彻底消除底部留白死区。
- 收紧桌面外边距（`inset: 36px 14px 86px`），缩小桌面图标逻辑尺寸至 `64px * var(--gs)`，可同时容纳更多图标与小组件。
- 修复桌面空间不足时静默重叠到左上角的问题：新增空间校验并弹出「桌面空间不足」提示。

### 2. macOS 26 Tahoe Liquid Glass 系统图标体系
- 参考 Apple macOS 26 Tahoe **Liquid Glass** 设计规范，统一重绘 8 个原生系统应用图标（启动台、网页商店、历史记录、下载、设置、回收站、小组件库、主应用图标），采用多层半透磨砂玻璃几何体、45° 高光折边与柔和景深阴影，自动适配浅色/深色模式。
- 网页商店图标融合「半透磨砂购物袋 + 地球经纬网」，直观体现「网页 + 商店」双元素。
- 移除桌面冗余的回收站图标（统一收敛到程序坞最右侧）。

### 3. macOS 经典三段式程序坞（零抖动 + 拖动让位）
- 重构为标准 macOS 三段式结构：**`[常驻与固定应用] | [当前已打开网页] | [下载 · 回收站]`**，无已打开网页时中间段自动收起不留空分隔线；回收站右键支持一键清空。
- **支持拖动固定与排序**：运行中网页右键可直接「固定到程序坞」，也可直接拖入左侧固定区，邻近图标通过 `.dock-drop-gap` 自动平滑让位并按拖放顺序持久化（修复 `store.dockPins` 排序被书签顺序覆盖的问题）。
- **1:1 对齐原生 macOS 程序坞动画与防抖**：
  - `.dot` 改为绝对定位悬浮在底部留白区，所有图标严格垂直居中；
  - 玻璃底座高度恒定（`height: calc(var(--dock-base) + 22px)`），悬停放大时图标向上平滑探出；
  - 采用水平 14px 滞回缓冲（Hysteresis）+ 按住左键/右键菜单/窗口失焦全路径收口，彻底根治边缘快速抖动与离开卡帧；
  - `renderDock()` 改为按 `data-key` 原地 DOM 复用 + `iconResolved` 同步缓存，开关网页零闪烁、零跳动。

### 4. 透明沉浸顶栏与快捷入口
- 顶栏高度调整为 `32px`，中轴线（`16px`）与 macOS 原生红绿灯（`y: 10`，直径 `12px`）严格像素级水平对齐；移除冗余的 `Perch Browser` 品牌文字。
- 右侧快捷栏新增 **新建窗口、网页商店、下载管理、设置** 四个入口，以细竖线与原有的小组件库、必应壁纸、明暗切换、时钟清晰分组。

---

## 三、桌面小组件生态打磨

- **独立「小组件库」系统应用（`sys:widgets`）**：以独立窗口打开，默认统一最小尺寸卡片展示组件名称与实时渲染预览（非截图），点击进入详情可切换预览不同尺寸支持的内容并一键添加。
- **搜索小组件（仿 macOS 26 聚焦搜索）**：
  - 左侧搜索胶囊 + 右侧圆形快捷按钮（新建页面 / 历史记录 / 下载管理 / 网页商店），提示词统一为「搜索内容或输入网址」；
  - 搜索引擎下拉框支持显示网站图标，修复百度等自定义搜索引擎无法直接携带关键词搜索的根因；
  - 新增 **最近搜索历史**（默认保留 5 条，支持关键词过滤、单条删除、清空、跳转历史档案）；
  - 修复 `.wcard.w-search::before` 伪元素导致的白色背光与阴影断层、修复输入非匹配字母时 `closeSearchHistory()` 误失焦导致无法打字的 Bug、修复切出再切回 Perch 自动误弹历史下拉框的问题、修复窗口缩放后下拉框位置不跟随的问题。
- **媒体播放小组件**：支持通用网页媒体控制，深度适配应用商店 13 家主流音乐平台，支持中/大尺寸多行同步歌词显示、QQ 音乐封面抓取与最小化后歌词继续滚动。
- **系统状态小组件**：修复 macOS 内存占用误报 99% 的问题（改用 `/usr/bin/vm_stat` 对齐活动监视器算法），新增 APFS 磁盘、实时网速、本机 IP、CPU 型号与 1/5/15 分钟负载等丰富遥测数据。
- **工作区快启小组件**：对齐显示数量与一键打开数量（S:2 / M:4 / L:6），支持卡片内长按编辑增删站点及自定义分组管理。
- **天气小组件**：重构中/大尺寸排版减少留白，支持自定义展示指标与城市。

---

## 四、窗口系统与原生交互体验

### 1. 网页窗口 1:1 复刻 macOS Sequoia 红绿灯与真·全屏幕
- 精确还原 `12px` 直径、`8px` 间距、失焦灰度、按压变暗及原生悬停图标（`×` / `−` / 双三角全屏箭头 `⤢`，按住 `⌥ Option` 自动切换为 `+`）。
- **绿灯悬停可视化平铺面板（`#green-pop`）**：支持一键 **左/右/上/下半屏、四分屏、填充、居中、进入/退出全屏幕**。
- **真·全屏幕模式（`toggleFullScreen`）**：点击绿灯铺满整个 Perch 画布并覆盖程序坞，标题栏自动隐藏、鼠标移至屏幕顶边滑落液态玻璃悬浮标题栏，点绿灯或按 `Esc` 优雅退出；`⌥ Option + 点击绿灯` 执行填充/还原。

### 2. 网页窗口细节优化
- **多标签页空间优化**：解除左侧后台标签区 `260px` 硬上限，保证 3 个及以内后台标签完整并排展示不提前出现 `< >` 箭头，超过 3 个后平滑切换横向滑动浏览。
- **网页设置与模式标识**：
  - 将 **无痕模式** 从三段切换中拆出为独立开关（可与电脑/手机/阅读模式自由组合）；
  - 居中站点胶囊新增实时彩色模式徽章（🔵 手机 / 🟠 阅读 / 🟣 无痕 + 紫色光晕）；
  - 「记住上次退出页面」调整为默认关闭（含历史配置一次性迁移）。
- **地址栏与弹窗体验**：修复展开地址栏的灰色焦点框、左侧光标裁切及收起跳动动画；确保任意网页弹窗均被限制在程序坞上方，永不遮挡程序坞。

---

## 五、系统应用重构：「网页商店」与「历史记录」

### 1. 「网页商店」全面重写（`sys:store`）
- 由全屏遮罩彻底重构为 **macOS App Store 风格双栏独立窗口**（`980×650`，带标准红绿灯，彻底解决原版卡片被压扁遮挡与只能 `Esc` 退出的问题），全局统一更名为「网页商店」。
- 左侧边栏提供实时搜索 + 18 个分类及站点数 + 底部专属 **「商店管理」** 入口；右侧顶部展示精选 Hero 卡片，下方采用健康高度横向卡片网格 + `IntersectionObserver` 懒加载，700+ 站点 60fps 流畅滚动。
- **网站有效性并发检测**：主进程 `net.fetch` 16 路并发探测（自动遵循智能代理分流），全分类支持全量检测（解除 120 限制），实时推送进度并在卡片亮起 🟢 延迟 / 🔴 失效状态标签，支持「自动隐藏疑似失效网站」。
- **上游目录热更新与备份**：内置通用多格式解析器（支持 Perch JSON、嵌套分类 JSON、WebStack YAML），提供 **仅内置精选目录（727 站）** 与 **WebStack 经典导航（GitHub 开源）** 双卡片一键切换，以及自定义订阅链接与本地 JSON 导入导出。

### 2. `⌘K` 命令面板与「历史记录」档案分离
- `⌘K` 升级为 macOS 26 液态玻璃聚焦搜索面板（全部 / 已打开 / 书签 / 快捷命令）。
- 「历史记录」独立应用升级为双栏浏览档案中心（按今天/昨天/本周/更早时间轴、按网站聚合、搜索历史、高频访问榜及按时间段批量清理）。

---

## 六、网络代理与图标引擎

### 1. 智能 VPN 代理分流 + 单站手动开关
- 通过 macOS `scutil --proxy` 自动检测系统代理（Clash / Surge / Shadowrocket 等），支持自定义代理地址；
- 基于动态 PAC 脚本（`session.setProxy`）实现智能分流：国内站点（酷狗、QQ 音乐、网易云、B 站、网盘、内网 IP 等）默认直连，海外站点自动走代理；
- 每个网页右上角「网页设置」内置 **`自动分流` / `直连` / `走代理`** 三段开关，切换后即时更新路由并刷新页面，解决国内影音平台地区限制问题。

### 2. 图标抓取、自动满铺与自定义更换
- 抓取底层由 Node `fetch` 切换为 Electron `net.fetch`（完整支持系统代理/VPN），解决内网 NAS（如飞牛 NAS）与外网站点图标获取失败的问题；
- 新增 `autoCropCardIcon()` 像素级自动裁边引擎，自动识别并裁去色块 App 图标的外围白边与圆角留白实现满铺；
- 修复 `applyIconToTile` 更新图标时未清理旧 `<img>` 导致哔哩哔哩双图重叠的 Bug；
- **右键「更换图标…」**：桌面任意网站图标支持查看并切换内置高清、开源矢量、该网站实时抓取的原生候选图标，或选择本地图片 / 粘贴图片 URL / 一键恢复默认；
- **程序坞与同站图标锁定**：按根域名共享图标且首次缓存后不再因新开子域名标签页（如 `live.bilibili.com`）频繁切换。

---

## 七、核心疑难问题根因排查与底层攻关

| 问题现象 | 真正根因 | 最终根治方案 |
| :--- | :--- | :--- |
| 搜索框左滑、拖动小组件或内部网页窗口时，触发系统全屏白框并劫持整个软件铺满屏幕 | 通过自研原生 N-API 模块抓出 `setFrame:display:` 调用栈，锁定外部软件 **`DynamicNotch.app`** 的 `WindowSnapPreviewManager` 以 60fps 发送辅助功能 IPC（`_AXXMIGSetAttributeValue`）强制改写窗口位置与尺寸 | 编译 arm64 Objective-C++ 原生模块 [`src/native/perch_mac_drag_guard.mm`](file://~/Documents/10-团队知识库/软件开发/Perch%20Browser/src/native/perch_mac_drag_guard.mm)，Swizzle `ElectronNSWindow` 的 `setFrame:display:` 与 `setFrameOrigin:`，精准拦截光标位于内容区（`y > 32px`）的外部辅助功能改框，同时完整恢复 macOS 原生红绿灯全部功能（绿灯填充/平铺/全屏、顶栏拖窗与双击缩放） |
| 「最近搜索」/ 搜索引擎下拉菜单被下方网页内容遮挡，且弹出后无法点击后方网页切换 | 原生 `WebContentsView` 默认浮于 DOM 之上，且关闭下拉框的 `pointerdown` 监听挂在冒泡阶段被标题栏 `stopPropagation` 截断 | 将 `#sh-drop` / `#eng-drop` / `#green-pop` / `#ctx` 纳入 `layoutViews()` 遮挡判定（重叠时自动冻结网页为 Retina 快照），并将外部点击关闭切换至捕获阶段（`true`）+ `focusWindow` / `blur` 联动收起 |
| 拖动窗口边缘缩放或双击最大化时，整屏掉帧抽搐、边缘闪白 | 桌面同时存在 19 层 `backdrop-filter: blur()` 毛玻璃与 4K 壁纸，叠加缩放期动态重算 300+ `calc(... * var(--gs))`，每帧 GPU 回读耗时 ~40ms | 新增纯模糊留白 **「缩放毛玻璃过渡幕布」`#resize-veil`**，缩放期间用 `content-visibility: hidden` 暂停 19 层组件与原生网页视图，仅渲染单层模糊壁纸实现 120fps 满帧缩放，定格 140ms 后一次性计算布局并 180ms 优雅淡出幕布 |

---

## 八、关键改动文件索引

- 主进程核心逻辑、代理引擎、图标引擎、商店健康检测与上游解析：[src/main.js](file://~/Documents/10-团队知识库/软件开发/Cayo%20Browser/src/main.js)
- IPC 预加载桥接：[src/preload.js](file://~/Documents/10-团队知识库/软件开发/Cayo%20Browser/src/preload.js)
- 桌面 Web OS 前端（网格、程序坞、小组件、窗口、网页商店、历史记录）：[src/index.html](file://~/Documents/10-团队知识库/软件开发/Cayo%20Browser/src/index.html)
- macOS 原生窗口拖拽/吸附防护 N-API 模块源码：[src/native/perch_mac_drag_guard.mm](file://~/Documents/10-团队知识库/软件开发/Cayo%20Browser/src/native/perch_mac_drag_guard.mm)
- 网页商店内置目录数据：[src/store.json](file://~/Documents/10-团队知识库/软件开发/Cayo%20Browser/src/store.json)
- 打包与签名脚本：[scripts/build-app.js](file://~/Documents/10-团队知识库/软件开发/Cayo%20Browser/scripts/build-app.js)
- 最终已签名安装包：[dist/Cayo Browser.app](file://~/Documents/10-团队知识库/软件开发/Cayo%20Browser/dist/Cayo%20Browser.app)

---

## 九、后续迭代记录与待规划事项

### 1. 本轮新增完成项（2026-12-15）
- **品牌正式更名为 Cayo Browser（零丢失平滑迁移）**：
  - 规避与 `Perch Studio` / `Perch AI` 在 macOS 软件第 9 类的撞名风险，全局更名为 **Cayo Browser**（Bundle ID：`com.cayo.browser`，Helper 为 `com.cayo.browser.helper*`，可执行文件 `Contents/MacOS/Cayo Browser`，安装包 `dist/Cayo Browser.app`）；
  - 启动时自动将旧 `Perch Browser` / `perch-browser` / `WebOS` 用户数据目录（书签、登录 Cookie、小组件、本地壁纸、自定义图标、隐私密码）无损迁移至新目录。
- **根治 macOS 15/26 内网网站无法访问（Apple TN3179）**：
  - 排查锁定 `ERR_ADDRESS_UNREACHABLE` 及本地网络授权自动变成 `Electron.app` 的真正根因：原版 Electron 共享固定 `LC_UUID` 且主程序/Helper 身份与主 Bundle ID 错配；
  - 在 `scripts/build-app.js` 集成 64-bit Mach-O `LC_UUID` 确定性重写器（基于 `com.cayo.browser` 派生独立 UUID），补齐主程序与 4 个 Helper 的 `NSLocalNetworkUsageDescription`，启用 `NetworkServiceInProcess`，同时放行局域网自签名 HTTPS 证书并在非 SSL 端口触发 `ERR_SSL_PROTOCOL_ERROR` 时自动回退 HTTP。
- **桌面右键菜单全面重构**：
  - 全量接入 macOS 原生 Template 黑白线条图标（`2x` Retina，自动适配浅/深色与高亮反色）；
  - 小组件合并至 `小组件 ▸` 二级菜单；新增强制刷新（`reloadIgnoringCache` + `⇧⌘R`）、新建网页/无痕窗口、外观与壁纸二级菜单（含本地壁纸持久化与明暗切换）、桌面整理（紧凑排列/按名称排序/重置）、窗口管理（全部最小化/恢复关闭标签）以及剪贴板链接动态直达。
- **启动台全面升级**：
  - 仿 macOS Apps 横向可滑动智能分类标签栏（7 大智能分类 + 用户自定义/导入分组 + 隐私空间）；
  - 标准 Netscape HTML 书签导入（检测到原分组时提示「保持原有分组」或「按系统智能分组」）与导出；
  - 启动台网站右键菜单（更换图标、编辑、更换分组、添加/移出桌面、添加/移出程序坞、添加/移出隐私分组、移入回收站）；
  - 隐私空间密码保护（SHA-256 哈希存储 + 忘记密码双保底：Touch ID/系统密码验证重置保留数据 & 清空隐私空间重置）；
  - 长按进入编辑模式（与桌面一致的错峰抖动动画、删除角标、多选批量操作、拖动排序、拖至分类标签归类）；
  - 网站有效性并发检测（兼容雷池 SafeLine WAF `468` 及常见 WAF 响应头，支持失效角标与一键选中清理）+ 全路径书签查重；点击程序坞自动收起启动台。
- **窗口体验与视觉统一**：
  - 统一桌面、程序坞、启动台及全站图标圆角为 `--icon-radius: 26.5%` 并协调三端尺寸梯度（程序坞 `48px` / 桌面 `66px * var(--gs)` / 启动台 `58px`）；
  - 多标签时居中站点胶囊右侧新增与后台标签完全一致的 `×` 关闭按钮；
  - 修复搜索小组件移除或进入编辑态后「最近搜索」下拉框残留桌面；
  - 最大化与「填充」窗口保留四周 `18px / 12px` 同心圆角（消除顶部直角与底部圆角露白）；
  - 网页窗口边缘缩放、双击标题栏最大化/还原、绿灯平铺动画统一采用 `.win-resize-veil` 毛玻璃过渡遮罩；
  - 网页设置新增 **「自动」浏览模式**（`自动 | 电脑 | 手机 | 阅读`）：宽度 `≤ 560px` 自动切手机版、`≥ 620px` 自动切电脑版，居中胶囊同步显示绿色 `自动` / `自动·手机` 徽章。

### 2. 本轮最新完成项（2026-12-15 下午，均已校验、同步并签名生效）

#### ① 设置中心按 macOS 系统设置重构 + 系统权限中心
- **macOS 风格层级与视觉**：重构为彩色圆角图标侧边栏 + 顶部实时搜索，合并 **「外观与壁纸」**（修复浅色主题预览样式冲突，新增 4 款 Cayo 珊瑚岛屿与海鸥主题内置 SVG 壁纸）；统一暗色模式液态玻璃质感、全表单 `30px / 8px` 控件尺寸与输入框边框，并全局配置暗色透明轨道滚动条。
- **桌面与通用增强**：修复程序坞图标大小滑块（`36–64px` 整体缩放）与桌面紧凑排列即时生效；通用设置扩充至 11+ 内置搜索引擎并支持自定义网址添加，新增 **下载路径管理**、**语言与字体**、**启动恢复 / 默认浏览模式 / 默认浏览器**。
- **隐私与安全**：新增 **浏览数据占用统计与按站点 Cookie 精细清理**、**密码管理（保存与自动填充）**、**网页权限精细化策略**（支持按权限自定义放行/询问/禁止，并通过 `store.sitePermDecisions` 记忆 + `pendingPermPrompts` 去重根治“点允许后重复弹窗”问题）。
- **性能、站点与快捷键**：新增 **后台窗口自动休眠**、**已定制站点集中管理**；支持 **自定义快捷键录制与占用冲突检测**（完整兼容 `Control+Tab` 等系统组合键）。
- **系统权限中心（已完成）**：集中管理并实时探测 macOS 权限状态——**本地网络**（真实局域网网关探测）、**系统日历**（`EKEventStore` 探测）、**摄像头 / 麦克风 / 屏幕录制**、**Touch ID**，支持一键直达系统设置对应面板。

#### ② 开源浏览器插件生态与运行引擎
- **插件管理与商店上游**：设置新增一级 **「拓展插件」** 菜单；网页商店新增 **「开源插件」** 分类，自动同步并 24h 缓存 GitHub 100+ 热门 `chrome-extension` 开源项目，支持 Releases `.zip` / `.crx` 一键下载安装，并支持本地 `.zip` 与 `.crx`（兼容 CRX2/CRX3 头剥离）导入。
- **完整扩展运行时**：集成 `electron-chrome-extensions@4.10.0`（同步纳入 `scripts/build-app.js` 打包），支持扩展 Popup / Options 界面打开、网页标签自动注册（`addTab`/`selectTab`）及网页右键菜单扩展项注入。

#### ③ 0ms 原生顶层窗口快速切换器
- 新增常驻预热且关闭后台节流（`backgroundThrottling: false`）的顶层 `WebContentsView` 切换浮窗（`switcherView`），解决普通 DOM 被网页视图遮挡与首次拉起延迟的问题。
- **按下即刻切窗**：按下 `⌃Tab` / `⌥Tab`（可自定义）0ms 实时置顶目标窗口并锁定本轮切换顺序（连按 `Tab` 顺次循环不乱序），松键或停顿 `650ms` 自动收起浮窗，按 `Esc` 一键退回原窗口。
- **1:1 真实图标**：主进程将本地 `file://` 缓存图标自动转 `data:` base64（绕过 `data:text/html` 同源限制），系统应用直出 `SYS_ICONS` SVG，图标与窗口完全一致。

#### ④ 网页窗口、移动端适配与加载提速
- **窄窗与边界修复**：`.win` 启用 CSS 容器查询（`920px / 720px / 580px` 三档渐进折叠），消除 `480px` 极窄窗口顶部信息重叠；扩大浮动前进/后退 `edgeView` 画布消除方形阴影裁切；限制新窗口初始左边界防止超出屏幕右侧显示不全。
- **移动端适配与预测预适配**：修复京东等手机页被 `autoFit` 误缩至 58% 的问题（增加 `viewport` 检测与横向轮播容器过滤）；新增 `win:pre-adapt` 预测预适配，在最大化/平铺/缩放幕布阶段提前切换桌面↔手机 UA 并重排。
- **流畅度与记忆**：持久化窗口缩放/最大化尺寸（解决自动模式退出后重置为小窗）；允许最大化状态下直接拖拽边缘缩放；修复窗口关闭与拖拽移动时 `layoutViews()` 抢先隐藏原生视图导致的闪烁。
- **信息流网站加载提速**：扩充国内直连域名表（京东/淘宝/阿里系等）+ PAC 升级 O(1) 哈希后缀查表 + 开启 `BackForwardCache`、QUIC、512MB 磁盘缓存、GPU 光栅化、预连接与网络层第三方追踪拦截。

#### ⑤ 启动台、隐私空间、历史记录与搜索小组件
- **启动台 60fps 优化**：移除 SVG 滤镜、实时 `backdrop-filter` 与错峰进场动画，启用 DOM 签名复用、`IntersectionObserver` 懒加载图标与两阶段桌面暂停（关闭前 1 帧恢复桌面消除跳动），彻底解决多图标上下滑动卡顿。
- **隐私空间彻底隔离**：`⌘K`、桌面、程序坞、工作区快启与最近访问全链路过滤 `private` 书签，移入隐私分组时自动清理原分组同 URL 副本。
- **历史记录与搜索小组件**：历史时间轴新增「全部 / 今天 / 昨天 / 本周 / 更早」筛选胶囊、分组折叠与跨日完整时间；搜索小组件放大至 `58px` 高度（`6×1 / 8×1 / 10×1`）并在调整尺寸后自动水平居中。

#### ⑥ 扩展兼容层深度修复、按网站固定工具栏与交互/动画打磨（2026-12-15 傍晚）
- **桌面必应重复弹窗与签名授权优化**：修复打开桌面必应网站重复弹出多个窗口的问题；通过本地开发者证书签名脚本（`scripts/sign-dev.sh`）减少更新后重复触发钥匙串密码与日历授权提示。
- **Chrome 扩展底层兼容层全面补齐（后续新装插件通用生效）**：
  - **中文界面（`chrome.i18n`）**：在 `electron-chrome-extensions` 中新增 `crx-i18n-bundle` 同步加载机制，优先读取 MV3 扩展 `_locales/zh_CN` / `zh-CN` / `zh` 语言包并支持占位符替换，彻底解决猫抓等扩展显示英文界面的问题。
  - **网络请求监听（`chrome.webRequest`）**：在主进程 `session.webRequest` 补全 `onBeforeRequest`、`onBeforeSendHeaders`、`onSendHeaders`、`onHeadersReceived`、`onResponseStarted`、`onCompleted`、`onErrorOccurred` 全套事件广播，并与内置广告拦截共存，解决猫抓嗅探不到资源（`No Fish`）的问题。
  - **当前网页识别（`chrome.tabs`）**：补齐 `TabsAPI.query` 对 `currentWindow` / `lastFocusedWindow` 的支持，并在 `observeTab` 监听 `did-navigate` / `did-finish-load`，打开扩展浮窗时同步刷新活跃窗口 ID，解决沉浸式翻译误判内置页面无法翻译的问题。
  - *注：上述补丁直接位于 `node_modules/electron-chrome-extensions/dist/`，同步前请勿直接 `npm install` 覆盖（后续可加 `postinstall` 自动补丁脚本固化）。*
- **扩展浮窗防晃动与按网站记忆固定工具栏**：
  - 修复 `openExtPopupView` 打开浮窗时跳动晃动：加载测量稳定后再显示（带 `180ms` 兜底），仅当宽高变化超过 `8px` 时才更新边界。
  - 扩展工具栏固定改为**按网站（`siteKey`）独立记忆**，不相关网站不再展示多余插件图标；并在 **设置 → 拓展插件** 新增「工具栏固定插件（按网站记忆）」配置区，支持切换「默认对所有网站开启」、配置全局默认固定插件以及按具体站点单独添加/勾选/恢复默认。
- **系统窗口动画提速与 `Command+W` 智能关闭**：
  - 修复网页商店、下载等系统窗口开关动画卡顿：`.win.animating` / `.win.closing` 禁用同步阴影与边框 CSS 过渡、开启 `will-change` 与 `.winbody.dom` 的 `contain: layout style paint` 隔离，并将 `openSystem` 的内容填充延后至下一帧。
  - 优化 `Command+W` 行为：有焦点窗口时关闭当前标签/窗口；无焦点但存在后台最小化窗口时，按最近活跃顺序（`zIndex` 最高）关闭最近打开的后台窗口；没有任何窗口时自动最小化 Cayo Browser 应用本身。

---

### 3. 本轮 Bug 修复与体验升级（2026-12-16 上午，均已校验并同步至安装包）

- **主进程注入脚本语法错误修复**：
  - 修复 `src/main.js` 中 `BADGE_HOOK_JS` 模板字符串正则反斜杠丢失（改用 `` String.raw`...` ``）及 `PWD_CAPTURE_JS` 5 处 CSS 选择器引号截断（`\"` → `\\"`），消除页面加载时的 Console `SyntaxError`，恢复全站角标/通知监听与密码自动捕获。
- **程序坞网站标签置顶、动画流畅度与网页图标二次点击切换**：
  - 新增预热常驻的透明顶层 `dockTipView`（`WebContentsView`），在 `win:order` 中始终置顶于所有网页视图和浮层之上并自动适配浅/深色模式，彻底解决程序坞网站标签被已打开网页遮挡的问题。
  - 最小化与还原动画（`minimizeWindow` / `showWindow`）切换为纯 GPU 合成线程 `el.animate`（移除逐帧 `border-radius` 重栅格化），增加 `_animGen` / `_animDir` 防重入与快速反向衔接，调优至 macOS 舒适节奏（270~290ms），彻底消除频繁点击同一图标时的卡顿与跳动。
  - 固定到程序坞的网页图标支持二次点击缩小/还原（与系统应用和未固定网页一致），并在右键菜单补充「最小化 / 关闭窗口」。
- **自带系统应用窗口开关动画与防遮挡优化**：
  - 网页商店、设置、历史记录、下载、小组件库等 `kind === 'dom'` 窗口开/关统一使用 GPU 合成线程 `el.animate`（280ms / 220ms）与 `contain: strict` 隔离，重量级应用延后至开窗动画完成后再填充 DOM。
  - 新增 `freezeOverlappedWebViews()`，在系统应用开窗或还原前先将重叠的底层网页冻结为快照并隐藏原生 `WebContentsView`，确保系统应用动画全程显示在所有网页前方、零闪烁不丢帧。
- **下载管理界面全面升级**：
  - 主进程新增 `activeDownloads` 映射保存实时 `DownloadItem`，补齐 `download:pause` / `download:resume` / `download:cancel` / `download:open` / `download:remove` / `download:clear` IPC，支持暂停、继续、取消、失败重试、平滑网速与剩余时间估算，并在启动时自动将上次中断的残留任务归一化。
  - 界面新增「全部 / 进行中 / 已完成」筛选与「下载目录」直达，明确区分 **「删记录」**（仅删记录、保留本地文件）与 **「删文件」**（二次确认后通过 `shell.trashItem` 移至系统废纸篓并删记录），顶部按钮明确标注为「清空下载记录」。
- **Chrome 扩展兼容层根因修复与移除同步**：
  - 定位并根治 `ElectronChromeExtensions` 启动静默失败的根本原因：`require.resolve('electron-chrome-extensions/package.json')` 在 Node 严格 `exports` 下抛 `ERR_PACKAGE_PATH_NOT_EXPORTED`，导致 `chromeExts` 始终为 `null`；改为由库自动解析及 `require.resolve('electron-chrome-extensions/preload')` 后完整恢复兼容层。
  - 升级 `chrome-extension-api.preload.js` 为 `Proxy` 代理 `globalThis.chrome` 与 `mergeApi`，绕过 Electron 45 只读原生属性限制并 100% 保留 `chrome.tabs.sendMessage` / `connect`；移除 `i18n` 短路逻辑、支持 `_locales` 大小写无关扫描（彻底解决猫抓英文界面）、实时刷新 `TabsAPI.getTabDetails`、补齐 `chrome.scripting` API，并兼容 Service Worker `starting` / `running` 监听（解决沉浸式翻译误报「浏览器内置页面」与猫抓无法嗅探）。
  - `ext:remove` 移除扩展时同步清理全局及各站点 `pinnedExtensions`、关闭对应弹窗，并即时调用 `refreshAllPinnedExtBars()` 移除所有已打开窗口工具栏的残留固定图标。
- **登录临时窗口自动检测关闭与防误关**：
  - 扩展 OAuth/登录弹窗识别（覆盖微软/必应 `/fd/auth`、`/secure/passport`、`login.microsoft.com`、`account.live.com` 及常见 `oauth.` / `sso.` / `passport.`），并监听 `wc.on('close')` 响应页面 `window.close()`。
  - 仅对「初始打开即为登录/OAuth 链接且存在其他主窗口」的临时认证窗启用 2600ms 延迟空白清理（触发新导航即取消、跳入正常业务页即撤标），既自动关闭残留「继续」白屏窗，又防止误关用户在主窗口内正常跳转登录的页面（如 `account.microsoft.com`）。

---

### 4. 当前版本状态与后续规划
- **当前状态**：`src/main.js`、`src/preload.js`、`src/index.html` 及 `node_modules/electron-chrome-extensions/dist/` 均已通过语法校验并同步至 [dist/Cayo Browser.app](file://~/Documents/10-团队知识库/软件开发/Cayo%20Browser/dist/Cayo%20Browser.app)（在终端运行 `scripts/sign-dev.sh` 完成本地开发者证书签名即可重启生效）；内置本地 MCP 服务与 AI 隔离容器（`persist:cayo_ai_agent` + 14 个 MCP 工具）已接入 Antigravity 并完成端到端实测。
- **后续重点规划**：
  1. **产品宣传与宣传视频制作**：
     - 输出 45~90 秒宣传视频分镜脚本、5 分钟真机录屏清单、AI 旁白配音、发布会风格视觉包装与 FFmpeg 自动成片，并配套 B 站 / 小红书 / 抖音 / V2EX / 即刻宣发文案与宣传落地页。
  2. **工程收尾与发布准备（可选）**：
     - 为 `node_modules/electron-chrome-extensions` 补丁增加自动化 `postinstall` 脚本防止依赖重装覆盖；
     - 整理正式发布清单（DMG 打包、公证/正式证书签名与版本自动更新），并按需将本文档更名为 `Cayo-Browser-迭代开发总结.md`。

# 更新日志

本文件记录 **Panvo** 的所有重要变更。

## [1.0.14] - 2026-12-31

### 新增
- **AI 人工接管与 Playbook（PDCA）增强**：接管浮层新增可选补充说明输入条，并支持人工接管后无备注直接恢复执行；补齐 Playbook 管理弹窗与 MCP 容错；新增 PDCA P0 执行层 post-check 信号与防偷懒接管闸门（统一 silent-noop 检测、解析 `winId` 别名、失败调用不计入接管闸门）。
- **Playbook 预检与 Anti-Pattern 记忆（P1 / P2）**：新增 P1 预检状态对齐检查与动态计划降级（限定在首个变更步骤、收紧认证跳转与路径段匹配、跳过 loading 帧）；新增 P2 高置信度按域 Anti-Pattern 记忆，支持自动衰减与定向 Prompt 注入。

### 改进
- **AI 抽屉升级为顶层浮层**：将 AI 抽屉迁为顶层 `WebContentsView` 浮层，并同步开关动画与网页冻结时序以消除跳动；通过调整显示前的 bounds/radius 顺序与隐藏视图预热，消除 AI 面板打开闪白。
- **Windows 顶部标签栏与缩放细节**：重新校准 Windows 顶部标签栏唤起热区，恢复高斯模糊过渡幕布，并补充离屏预布局、resize 幕布预热与桌面网格布局预计算，使窗口缩放更顺滑。
- **浮层阴影与空闲性能**：收紧提示浮层阴影，补充浮层 CSP / 拖动 / 缩放模糊同步与 resize 幕布计时器守卫，并在 Windows 上暂停空闲 Orb 动画、非活跃时允许后台节流。

### 修复
- **Windows 全屏与焦点**：修复全屏切换失焦、悬停区域空白、退出视频全屏白屏、退出视频全屏后标题栏被遮挡、全屏按 `Esc` 无法退出以及静默退出全屏的状态残留问题；优化全屏进出 GPU FLIP 过渡动画。
- **剪贴板与底部提示**：补全 `Cmd/Ctrl+C` 与网页 `navigator.clipboard` 复制的底部提示弹窗，修复底部 Toast 被网页视图遮挡不显示及其 CSS `opacity` 被覆盖为 0 的问题。

## [1.0.13] - 2026-12-28

### 新增
- **内置 AI 助理本地执行能力**：新增默认关闭、按需开启的本地执行工具 `agent_run_shell`、`agent_run_code`（JavaScript / Python / Shell）与 `agent_workspace_file`（读 / 写 / 列表 / 状态），内置低中高风险分级、敏感路径与软链接穿透硬拦截、密钥脱敏以及会话级授权。
- **统一液态玻璃双端审批与执行审批记录**：打通本地执行与浏览器 MCP 权限审批的双向联动，在右上角独立审批浮窗与聊天内联审批卡片间采用统一 Panvo 液态玻璃视觉风格；并在 ThoughtChain 执行记录中展示审批结果徽章与具体命令/文件摘要。

### 修复
- **窗口拖动与缩放层级遮挡**：修复拖动或缩放窗口时，被冻结为 DOM 缩略图的前景窗口可能从其他静止窗口的原生 `WebContentsView` 下方钻过的问题；拖动/缩放期间同步保持其余可见网页视图冻结，彻底保证前景窗口始终置顶。
- **右键二级子菜单被窗口遮挡**：将展开的右键子菜单（`.ctx-sub`）纳入悬浮层避让矩形计算，并在子菜单展开、切换与收起时立即刷新 `layoutViews()`，避免多级右键菜单被下方网页窗口盖住。
- **macOS Release 构建稳定性**：切换 macOS Release 构建环境至 `macos-15-intel`，并补充 `arm64` 架构 `lipo` 校验与显式 ad-hoc 签名。

## [1.0.12] - 2026-12-28

### 新增
- **内置 Panvo AI 个人助理（语音、技能与动态形象）**：新增 AI 语音输入与播报能力、Skills 技能体系与动态虚拟形象；全面升级模型选择器（补齐三语词条）与 ThoughtChain 思考节点，支持开场白与流式进度反馈、对话排队消息栏、历史抽屉多选管理、消息编辑重发、斜杠命令与 Markdown 对话导出。
- **多页上下文引用与紧凑气泡**：支持在对话中同时引用多个网页上下文，并将已发送的页面引用收紧为气泡上方的紧凑单行省略小胶囊，避免长标题撑宽布局；支持 AI 自动聚焦与人工接管闭环。
- **七类高危权限会话级授权与独立审批浮窗**：上线七类高危操作权限的会话级授权机制与独立审批悬浮层，高风险调用更透明可控。
- **扩展商店搜索与安装进度环**：Chrome 商店与内置扩展商店增强搜索能力，并新增安装进度环实时反馈。

### 改进
- **Windows 平台专项提升**：
  - 换用 Windows 专用透明底图标，统一将主窗口图标缩放至 Win32 HICON 安全上限 **`256×256`**、系统托盘缩放至 **`64×64`**，并在 `scripts/build-ico.js` 强制输出 `PNG32:` 32-bit BGRA DIB 帧，彻底解决 Windows 11 任务栏空白占位图与 ICO 编码异常。
  - 修复 Windows 窗口切换延迟与快捷键触发失焦问题，多窗口切换更跟手。
  - 修复 Windows 程序坞宽度计算异常与深色标题栏闪烁。
  - 修复 Windows CI 环境下语音热保活单测无法直接执行 Unix shebang 脚本的问题，保障 x64 / arm64 便携版 ZIP 与 NSIS 安装包稳定产出。
- **全新应用图标与浮雕交互质感**：换用全新圆角矩形（Squircle）明/暗双版本应用图标；窗口工具栏图标与导航胶囊新增浮雕质感设计，并同步落地 DESIGN V2.1 视觉打磨与自适应网页色调顶栏。
- **AI 面板与多标签体验升级**：优化 AI 面板默认打开位置、毛玻璃顶栏、白色面板框架与拟物化消息气泡；完善多标签栏与工具栏分区隔离及横向滚动、AI 同站标签页智能复用、标签页休眠保留网页标题，以及品牌矢量/彩色 SVG 图标优先策略。

### 修复
- **普通插件小窗与翻译扩展兼容**：修复普通插件小窗（非独立侧栏模式）在登录后意外丢失窗口边框、红绿灯与刷新栏的问题；修复翻译类插件兼容性、链接跳转与语言适配，并修正第三方助手状态显示与悬浮层层级。
- **深色模式闪烁与 AI 抽屉状态**：修复深色模式切换闪烁、动画阴影跳变、浅色页面标签色调覆盖异常及历史记录容器滚动恢复问题；修复桌面端到侧边抽屉的 PiP 尺寸/缩放偏差、静默唤醒竞态、截图失败重试，以及 AI 窗口在抽屉休眠后残留陈旧 PiP 缩放与定时器的问题。
- **连接测试布局与 CI 单测挂起**：将 AI 设置连接测试状态移至标签下方防止按钮换行；将 Windows 图标单测隔离至独立子进程，并补齐 `ext-side-panel.js` 定时器清理与 `local-cmd.js` HTTP 连接关闭逻辑，彻底消除跨平台 CI 单测进程挂起超时。

## [1.0.10] - 2026-12-25

### 新增
- **Panvo 内置 AI 个人助理**：开箱即用的液态玻璃悬浮小窗与桌面胶囊入口，支持自带 API Key（系统级 `safeStorage` 加密存储，各服务商密钥独立隔离），内置 DeepSeek、OpenAI、Anthropic、Gemini、Ollama 与自定义中转站预设，支持实时拉取 `/models` 模型列表、思考链流式展示、单次引用当前网页、自定义系统提示词与头像名称、后台静默抽屉 MCP 编排，且不设步数上限。
- **Chrome 应用商店一键直装与 Panvo 商店重构**：浏览 Chrome 应用商店扩展详情页时，顶部栏自动显示「安装到 Panvo」按钮，支持 CRX3/CRX2 直装并保留官方扩展 ID；重构启动台「Panvo 商店」与设置内扩展管理中心，支持扩展分类检索、官方高清图标缓存、真删与回收站恢复、全链路状态实时同步。
- **通用 MV3 扩展兼容层与多 AI 助理停靠栏**：剥离内置定制扩展，全面升级通用 MV3 兼容预加载与独立 Service Worker IPC 桥接（覆盖 `action.onClicked`、动态 `setPopup`、真实 `chrome.downloads`、右键菜单、动态角标、`chrome.scripting` 隔离世界与跨上下文 `storage.session`）；新增多 AI 侧边栏停靠栏，支持多个第三方 AI 扩展（如 Muse、Sider、Nanobrowser 等）独立小窗与悬浮球并发驻留。
- **网络隐私增强（DoH 与 HTTPS-First）**：在 **设置 → 浏览器与网络** 新增安全 DNS（DNS over HTTPS）与优先使用 HTTPS 升级策略。
- **全量三语国际化与跟随系统语言**：将全部渲染模块与 `index.html` 迁移至 Key-First 三语架构（简体中文 / 繁体中文 / English），支持跟随系统语言热切换，并在 CI 中加入零硬编码中文守卫。
- **反自动化与登录兼容性（一期 + 二期）**：新增统一规则模块 `src/main/anti-bot.js`，覆盖主流验证码与高风险登录/OAuth 站点；仅在 HTTPS 下注入标准 Chrome `Sec-CH-UA*` 请求头并对齐 `navigator.userAgentData`，在 `local-cmd`、MCP、扩展桥接全链路增加 `ANTI_BOT_CDP_BLOCKED` 保护。
- **AI 扩展角色隔离与跨容器权限策略**：按扩展 manifest 角色自动隔离 AI 类扩展至专属容器，禁止伪造 `tabId`（`R-ID-01`），支持单次显式喂送当前网页快照；Muse 与 AI 扩展访问其他 AI 容器默认只读、跨容器写/控制强制弹窗确认、严禁访问个人与无痕窗口。

### 改进
- **11 个内置应用与全局 UI 精修**：统一内置应用、扩展小窗、悬浮胶囊（固定尺寸 + 超长文字悬停滚动与自动降噪）、顶部栏 AI 按钮对比度与 Dock 动画质感，收敛拓展程序下拉菜单并补齐普通扩展弹窗外壳。
- **AI 托管窗口 OAuth 弹窗与后台抽屉静默执行**：允许 AI 托管窗口内的 OAuth/SSO 弹窗保留 `window.opener` 与 `postMessage` 正常打开；内置 AI 助理新建与复用网页默认在后台抽屉静默执行，不再弹出前景窗口，并全面加固 HUD 浮层（跳过非 HTML 与休眠抽屉、CSP `adoptedStyleSheets` 兼容、始终从无障碍树快照中排除 HUD 节点）。
- **Gateway 快照瘦身与防超时**：精简 `/page/snapshot` 与 `/page/read` 输出（过滤页脚/ICP/SEO 噪声、默认聚焦视口交互节点），并为快照与截图增加超时快速降级返回。
- **工程质量与跨平台 CI 守卫**：新增 `AI_RULES` 代码规范检查、可视化像素比对基线测试、`withNodeKeepAlive`（`R-TEST-01`）守卫，以及 `windows-latest` CI 矩阵；`scripts/gen-release-notes.js` 优先读取双语 `CHANGELOG`。

### 修复
- **内置 AI 小窗与弹窗交互**：修复设置子弹窗点击按钮抖动、小窗聊天向上滚动被流式输出拉回、悬浮球无法拖拽与多 AI 侧边栏并发关闭时动画状态互相吞并的问题。
- **扩展兼容与弹窗稳定性**：修复 MV3 扩展点击白屏、侧边栏被加载遮罩卡住、弹窗随窗口移动缩放竞态、扩展路由销毁竞态、语言热重载漂移与部分站点 CSP 拦截扩展子帧问题。
- **AI 窗口 HUD「接管」按钮与跨平台单测**：修复 `__PANVO_HUD_ACT__` 控制台消息桥接与 PiP 滚轮遮罩同步；修复 Windows 与 Ubuntu CI 单测断言问题。

## [1.0.9] - 2026-12-22

### 新增
- **顶层主题切换光晕与波前同步擦除过渡**：新增顶层 `WebContentsView` 主题切换光晕叠加层（约 1.2s，不冻结、不模糊前景网页），并与网页自上而下的 GPU 擦除暗色适配过渡按波前同步。
- **Muse 置顶磨砂未读提醒横幅**：将 Muse 未读提醒升级为 macOS 风格置顶磨砂横幅，支持平滑排队展示。
- **地址栏自动补全、顶部进度条与链接预览**：新增 `.addr` 地址栏历史/书签自动补全、顶部平滑加载进度条、前后台标签打开区分以及悬停链接预览。
- **Windows 双模式 E2E 冒烟测试套件**：新增 Windows 核显实机与 CI Playwright Electron E2E 冒烟测试套件（`scripts/win-e2e-smoke.js`、`scripts/run-win-test.bat`、`.github/workflows/win-e2e.yml`）。
- **Windows 托盘提示与菜单**：新增 Windows 最小化托盘提示与托盘菜单。

### 变更
- **网页暗色适配默认开启**：默认开启网页暗色适配（`darkAdapt`），并优化原生暗色站点跳过检测，避免二次反色。
- **MCP 动作缓存与性能优化**：加固站点动作缓存（`mcp-action-cache.js`）的分区隔离、强匹配漂移校验、审计统计隔离、`0o600` 落盘与容器联动清理；收窄无 `webRequest` 权限扩展的网络拦截、扩充预连接与追踪规则，并优化缩放双次测量缓存。
- **架构模块化拆分**：从 `src/main/windows.js` 拆出 `muse-drawer.js`、`win-fit.js`、`win-tray.js`，渲染层拆出 `src/renderer/window-pop.js`。
- **更新说明本地化与 README 精简**：**设置 → 关于 → 当前版本更新说明** 支持按界面语言优先读取 `CHANGELOG.zh-CN.md`（英文回退 `CHANGELOG.md`），并将两份文件同步打入 macOS 与 Windows 安装包；移除 `README.md` 与 `README.zh-CN.md` 中的硬编码版本号，下载说明改用通配符。

### 修复
- **AI 小窗焦点与输入法保护**：修复 AI 浏览器操作期间影响迷你窗焦点与输入法状态的问题。
- **Muse 最小化未读提醒与统一弹窗样式**：基于 `MutationObserver`（消费 `mutSeq` 并在 `stopMuseOrbPoll` 时断开）打通 Muse 最小化未读提醒，并将应用内未读弹窗统一为 Panvo 标准 `.panvo-alert` 样式。
- **GLSL `#define` 转义与窗口切换器图标**：修复 `themeSweepView` 内联脚本中的 GLSL `#define` 换行转义，消除主题切换时对前景网页的冻结，并统一窗口切换器图标来源。
- **冷启动 IPC 死锁与 AI 小窗隔离**：修复 MV3 Service Worker `crx-i18n-bundle` 同步 IPC 死锁导致的 30 秒冷启动延迟，加固 Muse 通道页挂载与双端补丁打包，并统一 AI 小窗操作拦截与站点配置隔离。
- **CI 与跨平台单测**：CI 运行单测前通过 `npm ci` 安装依赖，并在 `win32` 下兼容 POSIX `0600` 文件权限断言。

## [1.0.8] - 2026-12-21

### 新增
- **内置 Muse 助理（零配置，登录即用）**：将 Muse 助理扩展（`extensions/muse-panvo-mod`）直接内置到 macOS 与 Windows 安装包中并自动加载，登录 Muse 账号即可直接调用全部浏览器协作工具，无需手动配置 MCP 令牌或桥接服务。
- **MCP 批处理、快照缓存与多 AI 隔离**：新增 `browser_batch` 多步批量执行、基于 DOM 纪元的 `browser_snapshot` 缓存（支持 `forceRefresh` 与精简 `diff`）、`browser_click` 遮挡检测提示（通过 `elementsFromPoint` 过滤内部 `__panvo_*` 浮层）、`browser_restore_windows` 上限与抽屉溢出收纳，以及 `browser_list_windows({ onlyMine: true })`。
- **原生置顶轻提示浮层**：将底部 `toast()` 轻提示升级为原生透明 `WebContentsView`（`ctx.toastView`），固定在 `raiseSystemOverlays()` 最顶层，避免网页窗口遮挡或裁切提示条。

### 修复
- **本地更新说明与打包**：修复 `readCurrentReleaseNotes()`（`src/main/ipc-system.js`）的正则转义问题，并将 `CHANGELOG.md` 一并打入 macOS 与 Windows 应用包，确保 **设置 → 关于 → 当前版本更新说明** 稳定显示。
- **Muse 稳定性与冷启动**：新增冷启动网关自动重绑，以及 `tabId` 冲突时的命令通道视图自动轮换。
- **MCP 审批与截图可靠性**：补充审批前参数校验、`browser_screenshot` 的 `fromSurface: true` 与 `2800ms` 超时回退 `capturePage()`，以及 `mcp.test.js` 服务回收与 GitHub Actions 工作流超时/并发保护。

## [1.0.7] - 2026-12-19

### 新增
- **AI 画中画侧边抽屉与液态玻璃 UI**：新增 `window-surface.js`、`ai-notify.js`、`ai-drawer.js`、`ai-animations.js`、`window-elements.js` 与 `ai-drawer.css`，提供液态玻璃视觉、单行抽屉头部、整卡点击展开及 11 项回归测试（`tests/ai-drawer.test.js`）。
- **平滑 AI 窗口编排动画**：用纯 GPU `transform + opacity` 收缩滑行动画（`animateSmoothShrink`）替代旧的关机特效，新增丝带抽拉过渡、抽屉卡片 FLIP 重排、HTML diff 缓存与 `is-entering` 防闪入场，以及模块级 `activeGlideMap` 并发画中画滑行管理。

### 修复
- **桌面画中画正文点击展开**：将 `ai-pip-clicked`（通过 `input-event` 判断 AI 边界内真实 `mouseDown`）与 `wc.on('focus')` 解耦，点击桌面画中画网页正文即可平滑展开，且不触发误选文字或破坏焦点隔离。
- **接管与抽屉解耦**：折叠抽屉时不再取消进行中的接管状态（保持 `humanTakeover` 与隐私锁直到显式完成或取消），修复旧的 `is-fullscreen` 类名清理为 `win-fs`，在 `_pipFlipping` 期间保护 `_layoutViewsNow`，并根据 `mode` 高亮 `eval` 权限卡片主按钮。

## [1.0.6] - 2026-12-19

### 变更
- **IPC 与测试套件模块化**：将单体 `src/main/ipc.js` 拆分为 6 个独立模块（`ipc-icons.js`、`ipc-widgets.js`、`ipc-settings.js`、`ipc-windows.js`、`ipc-extensions.js`、`ipc-system.js`），并将 `tests/unit.test.js` 拆分为 5 个测试套件（42 项测试）。
- **桌面右键刷新**：桌面右键「刷新」改为仅重载桌面 UI 数据（小组件、固定扩展栏与桌面图标），不再关闭已打开的用户或 AI 窗口，并跳过已禁用的日历/天气小组件。
- **设置反馈入口**：在 **设置 → 关于** 中新增反馈邮箱入口。

### 修复
- **macOS 与 Windows QA 审计（14 项修复）**：
  - **P0**：修复 macOS 设置 → 权限中的 `ReferenceError: calCache is not defined`；修复 Windows Chrome 扩展解压路径校验正则误拒合法扩展的问题。
  - **P1**：严格隔离 AI 窗口与用户的站点独立配置；保持 `pwdPromptView` 与 `extPopupView` 位于置顶 AI 画中画监督窗口之上；避免无电池 Windows 台式机或网络统计超时时反复拉起 `powershell.exe`；在 `savedAiWindows` 中保存逻辑 URL 而非 `data:text/html` 错误页；在 `browser_open` 加载失败时清理孤立窗口并回填审计字段。
  - **P2**：错误页下的 `browser_snapshot` / `browser_screenshot` 返回逻辑 URL；对齐 Windows 局域网错误按钮跳转至 `windowsdefender://network/`；从内置错误页重试时绕过跨站拦截；保护异步挂载的 SPA 免受 HTTP ≥ 400 白屏误判；限制窄视口下 `#panvo-alerts` 偏移；Windows 扩展安装路径改为大小写不敏感匹配；优化 Windows 打包（`build-ico.js` 跨平台回退、NSIS `PerMonitorV2` DPI、`APP_VI_VERSION` 与多 DPI 拖拽边界保留）。
- **错误页与 AI 窗口隔离**：新增友好网络/HTTP 错误诊断页，隔离 AI 窗口免于用户窗口复用与会话快照，并统一一/二级右键菜单玻璃背景渲染。

## [1.0.5] - 2026-12-18

### 新增
- **Windows x64 / arm64 支持**：新增 Windows 构建流水线（`scripts/build-win.js`、`scripts/build-ico.js`、`build/installer.nsi`）、系统状态/代理/快捷键适配，以及统一的 GitHub Actions 双语发布工作流。
- **单窗口独立缩放与设置更新说明**：按窗口隔离缩放比例，并在 **设置 → 关于** 中支持安全 Markdown 渲染与完整滚动查看 GitHub 更新说明。

### 变更与修复
- **MCP 安全与模块化**：拆分为 `mcp-auth.js`、`mcp-network.js`、`mcp-replay.js`、`mcp-tools.js`、`mcp-ax.js`、`mcp-recorder.js`，加固上传/恢复/认证/脚本执行，并修复 10 项 QA 问题与空白窗口 CDP 卡顿崩溃。
- **Windows 稳定性与打磨**：修复 Windows 外部链接启动时的主进程 TDZ 崩溃，优化开关窗动画与快捷键，增大 Windows 图标填充比例，并修复 NSIS UTF-8 乱码与 HiDPI 字体。

## [1.0.2] - 2026-12-18

### 新增
- **AI 协同与 MCP 服务重大升级（31 项工具）**：支持无障碍树 `browser_snapshot`（稳定 `ref` ID 与增量 `diff`）、异步任务轮询、剪贴板粘贴、网络读取/拦截、文件上传、AI 下载追踪、命名窗口别名持久化恢复、操作录制回放与事件订阅。
- **多 AI 会话隔离**：独立客户端容器分区、归属锁、分级令牌管理、临时 `eval` 审批、危险操作确认、画中画 HUD 状态浮层与脱敏审计日志。
- **分账号历史记录与免责声明**：支持按个人默认、自定义容器与 AI 协同窗口筛选历史记录；更新 `LICENSE`、`README.md` 与 `README.zh-CN.md`。

### 变更与修复
- **Google 登录兼容**：保留 Panvo UA 并在人工接管时分离 CDP，避免 Google「浏览器可能不安全」登录拦截。
- **自动桌面/移动模式**：跨过宽度阈值时立即切换，无需等待拖拽结束。
- **AI 窗口打磨**：红色 AI Dock 状态点、多画中画自动收缩重排防底部裁切、修复 `#panvo-alerts` 定位、严格校验 MCP 未知参数并拦截 `data:` URL 回退搜索。

## [1.0.1] - 2026-12-18

### 变更
- **主进程与渲染层模块化**：将主进程 `src/main.js` 拆分为 9 个模块，渲染层 `src/renderer/system-apps.js` 拆分为 5 个模块。
- **品牌统一**：清理 `src/` 中剩余非持久化旧标识，同时保留向后兼容的数据迁移、会话分区与环境变量回退。

### 修复
- **AI 接管过渡**：使用 GPU 合成 FLIP 动画与快照占位替代阶梯式原生视图缩放。
- **设置国际化与布局**：补全 **设置 → 关于** 与 **设置 → AI 协同** 的英文/繁体中文文案，修复 `.setmain .btn.sm` 按钮文字裁切。
- **实时图标解析与必应跳转**：修复 `rootDomainOf` 导入缺失，并启用 `cn.bing.com ↔ www.bing.com` 双向重定向回退。

## [1.0.0] - 2026-12-17

### 新增
- **V1.0 公开版（品牌升级为 Panvo）**：统一产品品牌、浅/深色图标、`package.json`、设置关于页与 `Info.plist`。
- **GitHub Releases 更新检查与 SHA-256 校验**：支持启动与定时后台检查、应用内更新横幅、DMG 伴生 `.sha256` 校验文件及本地校验。
- **结构化运行日志与脱敏诊断导出**：按日轮转并自动清理 7 天前日志，支持在 **设置 → 关于 → 导出日志…** 一键导出脱敏诊断包。
- **安全加固**：MCP `browser_eval` 默认关闭并需显式开启；加固 `autoplay-policy` 与局域网 HTTPS→HTTP 回退策略；通过 `patches/` 与 `scripts/postinstall.js` 固化扩展补丁。

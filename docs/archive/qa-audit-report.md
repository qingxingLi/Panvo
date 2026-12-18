# Cayo Browser 代码审核报告（QA 视角）

- **审核范围**：全量源码（22 个核心文件，约 22,600 行），包含主进程、预加载脚本、macOS 原生模块、MCP Server 与 Bridge、渲染进程核心/窗口管理/系统应用/小组件、样式表与打包脚本。
- **审核重点**：Bug 排查（含安全隐患）、性能瓶颈分析、架构与工程优化建议。

---

## 总览摘要

| 维度 | Critical (P0) | High (P1) | Medium (P2) | 核心风险聚焦 |
| :--- | :---: | :---: | :---: | :--- |
| **Bug 与崩溃隐患** | 3 | 12 | 15 | 3 处必现 `ReferenceError`、历史记录错删、窗口/MCP 状态机死锁、生命周期泄漏 |
| **性能瓶颈** | 1 | 9 | 7 | Dock/缩放/拖拽强制回流与 IPC 风暴、主线程同步磁盘 I/O、原生 resize 逐帧抓栈、非中文全树 `MutationObserver` |
| **安全隐患** | 4 | 2 | 2 | 密码捕获/钥匙串/自动填充缺陷、浮层 XSS、`sandbox` 缺失、任意文件打开、LAN 证书无条件放行 |
| **构建与工程** | — | 1 | 3 | `sign-dev.sh` 漏同步渲染层与样式、`build-app.js` 整包拷贝 `node_modules` |

---

## 一、Bug 排查（按严重程度排序）

### 🔴 Critical (P0) — 必现崩溃 / 严重功能失效

1. **主进程未定义 `isMac`，密码管理与 macOS 钥匙串功能直接崩溃 (`ReferenceError`)**
   - **位置**：[main.js](file://~/Documents/10-团队知识库/软件开发/Cayo%20Browser/src/main.js#L834-L875)、[L2286](file://~/Documents/10-团队知识库/软件开发/Cayo%20Browser/src/main.js#L2286)、[L4442](file://~/Documents/10-团队知识库/软件开发/Cayo%20Browser/src/main.js#L4442)
   - **根因**：`isMac` 仅在 `matchAccelerator` / `sys:perms:*` 局部声明，未在模块顶层定义，却在 `syncMacKeychain`、`deleteMacKeychain`、`findInMacKeychain`、`upsertPassword`、`showPwdPrompt`、`pwd:info` 中直接读取。
   - **修复**：在 [main.js](file://~/Documents/10-团队知识库/软件开发/Cayo%20Browser/src/main.js#L14) 顶层统一声明 `const isMac = process.platform === 'darwin';` 并清理局部重复声明。

2. **窗口切换器引用未定义变量 `SYS_ICONS` 导致崩溃 (`ReferenceError`)**
   - **位置**：[app.js](file://~/Documents/10-团队知识库/软件开发/Cayo%20Browser/src/renderer/app.js#L446-L449)
   - **根因**：打开任意系统应用窗口（设置/商店/历史/下载/回收站）后唤起窗口切换器，代码读取 `SYS_ICONS[sysInfo.icon]`，但实际图标表名为 `SYS_TILE`（[core.js](file://~/Documents/10-团队知识库/软件开发/Cayo%20Browser/src/renderer/core.js#L45)），直接抛异常并导致 `winSwOpen` 卡在 `true`。
   - **修复**：改为 `SYS_TILE[sysInfo.icon]`。同时修复同函数 [L456-L457](file://~/Documents/10-团队知识库/软件开发/Cayo%20Browser/src/renderer/app.js#L456-L457) 的图标缓存查询错误（`iconCache` 存的是 `Promise` 而非对象，应读 `iconResolved.get(w.url)` 并判断 `mode === 'cover'`）。

3. **⌘K 命令面板调用未定义函数 `loadBingWall` 导致崩溃 (`ReferenceError`)**
   - **位置**：[widgets.js](file://~/Documents/10-团队知识库/软件开发/Cayo%20Browser/src/renderer/widgets.js#L1332)
   - **根因**：快捷命令「换一张必应每日壁纸」调用 `loadBingWall(true)`，实际函数为 `nextBingWallpaper()` / `loadBingWallpaper()`（[system-apps.js](file://~/Documents/10-团队知识库/软件开发/Cayo%20Browser/src/renderer/system-apps.js#L3394-L3400)）。
   - **修复**：改为 `() => nextBingWallpaper()`。

---

### 🟠 High (P1) — 功能错误 / 数据损坏 / 死锁 / 泄漏

4. **历史记录删除索引错位：单删误删其他记录，批量删除清空全部私密历史**
   - **位置**：[system-apps.js](file://~/Documents/10-团队知识库/软件开发/Cayo%20Browser/src/renderer/system-apps.js#L67-L175)
   - **根因**：`hist` 先过滤掉了私密书签对应历史，再以过滤后下标作为 `_idx`。单条删除直接 `store.history.splice(+b.dataset.didx, 1)` 导致错位删除；批量删除直接 `store.history = hist.filter(...)` 导致所有私密历史被覆盖丢失。
   - **修复**：先对 `store.history` 绑定原始下标再过滤私密条目，删除时按原始下标或记录引用操作 `store.history`。

5. **macOS 关闭主窗口再点击 Dock 图标重开 (`activate`) 后严重内存泄漏与悬空视图崩溃**
   - **位置**：[main.js](file://~/Documents/10-团队知识库/软件开发/Cayo%20Browser/src/main.js#L2015-L2020)、[L2500](file://~/Documents/10-团队知识库/软件开发/Cayo%20Browser/src/main.js#L2500)、[L2908](file://~/Documents/10-团队知识库/软件开发/Cayo%20Browser/src/main.js#L2908)、[L5903-L6027](file://~/Documents/10-团队知识库/软件开发/Cayo%20Browser/src/main.js#L5903-L6027)
   - **根因**：`win.on('closed')` 未清理 `startEdgeGuide()` 的 70ms 定时器（每次重开叠加一个永久定时器），也未销毁/置空 `edgeView`、`findView`、`popView`、`pwdPromptView`、`extPopupView`、`switcherView`、`dockTipView` 及 `wins` 中的标签页视图，重开后 `ensureSwitcherView` / `ensureDockTipView` 复用已销毁视图。
   - **修复**：在 `win.on('closed')` 统一清理定时器、关闭所有标签页、销毁并置空全部浮层 `WebContentsView` 及就绪标志。

6. **大量事件与 IPC 回调缺失 `isDestroyed()` 保护**
   - **位置**：[main.js](file://~/Documents/10-团队知识库/软件开发/Cayo%20Browser/src/main.js#L1263-L1281)、[L1373](file://~/Documents/10-团队知识库/软件开发/Cayo%20Browser/src/main.js#L1373)、[L1609-L1625](file://~/Documents/10-团队知识库/软件开发/Cayo%20Browser/src/main.js#L1609-L1625)、[L5358-L5508](file://~/Documents/10-团队知识库/软件开发/Cayo%20Browser/src/main.js#L5358-L5508)、[mcp.js](file://~/Documents/10-团队知识库/软件开发/Cayo%20Browser/src/main/mcp.js#L954-L959)
   - **根因**：`win?.webContents.send(...)` 在窗口销毁后仍会抛 `Object has been destroyed`；异步 `await` 之后（如 `applyAutoFit`、`browser_screenshot`）未重新检查 `wc.isDestroyed()`。
   - **修复**：封装 `sendMain(ch, ...args)` 和 `getLiveWC(id)` 统一做 `!isDestroyed()` 校验。

7. **异步 `createWin` 竞态导致孤儿原生 `WebContentsView` 永久泄漏**
   - **位置**：[windows.js](file://~/Documents/10-团队知识库/软件开发/Cayo%20Browser/src/renderer/windows.js#L1009-L1022)、[L1084-L1099](file://~/Documents/10-团队知识库/软件开发/Cayo%20Browser/src/renderer/windows.js#L1084-L1099)
   - **根因**：`openWeb` / `addTabToWindow` 先创建 DOM 窗口再 `await api.createWin(...)`。若期间用户关闭窗口，`W.id` 仍为 `null` 导致跳过 `api.closeWin`，之后 `createWin` 返回的新视图永久滞留主进程。
   - **修复**：`await api.createWin(...)` 返回后立即判断 `if (W.closing || !windows.has(key)) { api.closeWin(newId); return; }`。

8. **5 处拖拽/缩放缺少 `pointercancel` 清理，导致全局监听泄漏和界面卡死**
   - **位置**：[windows.js](file://~/Documents/10-团队知识库/软件开发/Cayo%20Browser/src/renderer/windows.js#L742-L753)、[L1397-L1411](file://~/Documents/10-团队知识库/软件开发/Cayo%20Browser/src/renderer/windows.js#L1397-L1411)；[desktop.js](file://~/Documents/10-团队知识库/软件开发/Cayo%20Browser/src/renderer/desktop.js#L882-L921)、[L1181-L1190](file://~/Documents/10-团队知识库/软件开发/Cayo%20Browser/src/renderer/desktop.js#L1181-L1190)、[L1280-L1282](file://~/Documents/10-团队知识库/软件开发/Cayo%20Browser/src/renderer/desktop.js#L1280-L1282)
   - **根因**：系统手势、弹窗或窗口失焦触发 `pointercancel` 时未收尾，`W.resizing` 永久为 `true`（网页视图保持隐藏），拖拽幽灵节点残留在桌面。
   - **修复**：为以上 5 处统一绑定并在 `up()` 中移除 `pointercancel`。

9. **MCP 多项高危状态机与协议 Bug**
   - **人工接管超时/停止服务导致 AI 窗口永久 `PRIVACY_LOCKED`**（[mcp.js](file://~/Documents/10-团队知识库/软件开发/Cayo%20Browser/src/main/mcp.js#L983-L995)、[L1241-L1247](file://~/Documents/10-团队知识库/软件开发/Cayo%20Browser/src/main/mcp.js#L1241-L1247)）：超时回调与 `stop()` 均未重置 `t.humanTakeover = false`。
   - **`stop()` 被 HTTP keep-alive 连接阻塞**（[mcp.js](file://~/Documents/10-团队知识库/软件开发/Cayo%20Browser/src/main/mcp.js#L1255)）：缺少 `srv.closeIdleConnections?.()` / `srv.closeAllConnections?.()`。
   - **`browser_navigate` 空历史前进/后退挂起 15s 且吞掉加载错误**（[mcp.js](file://~/Documents/10-团队知识库/软件开发/Cayo%20Browser/src/main/mcp.js#L690-L704)）：在校验 `canGoBack()` / `args.url` 之前就挂了 `waitForPageLoad`，且 `.catch(() => {})` 掩盖了网络失败。
   - **`waitForPageLoad` 被子 iframe 加载失败误触发**（[mcp.js](file://~/Documents/10-团队知识库/软件开发/Cayo%20Browser/src/main/mcp.js#L494-L515)）：未检查 `did-fail-load` 的 `isMainFrame` 参数。
   - **`ensureDebugger` 未监听 `detach` 且并发竞态**（[mcp.js](file://~/Documents/10-团队知识库/软件开发/Cayo%20Browser/src/main/mcp.js#L444-L457)）：DevTools 打开或崩溃导致 detach 后重新 attach 时不会重新启用 CDP 域。
   - **`browser_wait` 轮询期间绕过隐私锁且遇页面跳转即崩溃**（[mcp.js](file://~/Documents/10-团队知识库/软件开发/Cayo%20Browser/src/main/mcp.js#L923-L945)）：仅入口检查一次 `isPrivacyLocked`。
   - **`browser_snapshot` 遇到 SVG `<a>` 崩溃**（[mcp.js](file://~/Documents/10-团队知识库/软件开发/Cayo%20Browser/src/main/mcp.js#L785)）：SVG 元素的 `el.href` 是 `SVGAnimatedString` 对象，调 `.slice()` 抛 `TypeError`。
   - **`cayo-mcp-bridge.js` 非 200 响应污染 stdio 协议流且缺 `res.on('error')`**（[cayo-mcp-bridge.js](file://~/Documents/10-团队知识库/软件开发/Cayo%20Browser/src/main/cayo-mcp-bridge.js#L30-L81)）：任何 4xx/5xx 原始文本都会直接写入 `stdout` 破坏 JSON-RPC 行帧，且批处理错误会丢弃无响应。

10. **网页商店硬截断 240 条且无分页**
    - **位置**：[launchpad.js](file://~/Documents/10-团队知识库/软件开发/Cayo%20Browser/src/renderer/launchpad.js#L1140)
    - **根因**：`filtered.slice(0, 240)` 直接截断，700+ 网站中超过 480 个在默认分类下无法浏览。
    - **修复**：使用 `IntersectionObserver` 哨兵做分批懒加载渲染。

11. **4 个未定义 CSS 变量导致商店/工作区/壁纸弹窗样式失效**
    - **位置**：[system-apps.css](file://~/Documents/10-团队知识库/软件开发/Cayo%20Browser/src/styles/system-apps.css#L37-L87)、[L513-L535](file://~/Documents/10-团队知识库/软件开发/Cayo%20Browser/src/styles/system-apps.css#L513-L535)、[desktop-widgets.css](file://~/Documents/10-团队知识库/软件开发/Cayo%20Browser/src/styles/desktop-widgets.css#L555-L564)、[launchpad.js](file://~/Documents/10-团队知识库/软件开发/Cayo%20Browser/src/renderer/launchpad.js#L965)
    - **根因**：引用了 `--card`、`--bg`、`--border`、`--text`，但全局仅定义了 `--ink`、`--muted`、`--line`、`--fill`、`--fill-2`。
    - **修复**：在 `:root` 和 `body.dark` 中补齐别名定义或统一替换为现有 Token。

12. **`scripts/sign-dev.sh` 漏同步渲染层、样式、新标签页与资源文件**
    - **位置**：[sign-dev.sh](file://~/Documents/10-团队知识库/软件开发/Cayo%20Browser/scripts/sign-dev.sh#L5-L7)
    - **根因**：仅拷贝了 `main.js`/`preload.js`/`web-preload.js`/`index.html`/`src/main/*.js`，遗漏 `src/renderer/`、`src/styles/`、`src/newtab.html`、`src/store.json`、`src/icons/`、`src/wallpapers/`，导致开发重签后的 `.app` 运行的是旧版前端代码。
    - **修复**：改用 `rsync -a --delete "$ROOT/src/" "$APP/Contents/Resources/app/src/"` 并同步 `package.json`。

---

### 🟡 Medium (P2) — 其他已验证功能与边界 Bug

- **语言设置写错 Session 分区**：[main.js](file://~/Documents/10-团队知识库/软件开发/Cayo%20Browser/src/main.js#L4819) 操作 `'persist:cayo'`，而主分区常量 `PARTITION` 为 `'persist:main'`（[L17](file://~/Documents/10-团队知识库/软件开发/Cayo%20Browser/src/main.js#L17)）；且 `ext:list` / `ext:load-dir`（[L5556](file://~/Documents/10-团队知识库/软件开发/Cayo%20Browser/src/main.js#L5556)、[L5633](file://~/Documents/10-团队知识库/软件开发/Cayo%20Browser/src/main.js#L5633)）调用单参 `setUserAgent(DESKTOP_UA)` 会覆盖 `Accept-Language`。
- **快捷键录制器在切 Tab / 关窗时泄漏全局捕获监听**：[system-apps.js](file://~/Documents/10-团队知识库/软件开发/Cayo%20Browser/src/renderer/system-apps.js#L2213-L2247)，劫持全应用键盘输入。
- **全屏类名移除错误与 `W.prev` 覆盖**：[windows.js](file://~/Documents/10-团队知识库/软件开发/Cayo%20Browser/src/renderer/windows.js#L830) 移除的是 `'fullscreen'` 而非 `'win-fs'`；[L416-L426](file://~/Documents/10-团队知识库/软件开发/Cayo%20Browser/src/renderer/windows.js#L416-L426) 进出全屏会覆盖最大化前的 `W.prev`。
- **收藏星标高亮判断不一致**：[windows.js](file://~/Documents/10-团队知识库/软件开发/Cayo%20Browser/src/renderer/windows.js#L1490) 写库用 `normalizeBookmarkUrl`，但 [L1558](file://~/Documents/10-团队知识库/软件开发/Cayo%20Browser/src/renderer/windows.js#L1558) 读高亮用严格 `===`（尾斜杠差异导致不亮）。
- **窗口缩放阈值不一致 & 重复 `resize` 监听**：[desktop.js](file://~/Documents/10-团队知识库/软件开发/Cayo%20Browser/src/renderer/desktop.js#L12) 用 `0.72` 而 [app.js](file://~/Documents/10-团队知识库/软件开发/Cayo%20Browser/src/renderer/app.js#L820) 用 `0.68`；[windows.js](file://~/Documents/10-团队知识库/软件开发/Cayo%20Browser/src/renderer/windows.js#L881) 重复注册了 `resize` 监听。
- **扩展广告拦截器动态失效**：[main.js](file://~/Documents/10-团队知识库/软件开发/Cayo%20Browser/src/main.js#L4676-L4678) 仅在初始化时快照扩展数量，会话中新装首个扩展后 `webRequest` 无法收到非广告请求，需重启才生效。
- **无痕模式切换泄漏 `winsByWcId` 和定时器**：[main.js](file://~/Documents/10-团队知识库/软件开发/Cayo%20Browser/src/main.js#L5402-L5418)。
- **MCP 批处理并发竞态 & JSON-RPC 2.0 细节**：[mcp.js](file://~/Documents/10-团队知识库/软件开发/Cayo%20Browser/src/main/mcp.js#L1199) 用 `Promise.all` 并发执行同一标签页的批处理指令，易导致 `click`+`type`+`screenshot` 乱序；`browser_scroll` 硬编码坐标 `(400, 300)`（[L910](file://~/Documents/10-团队知识库/软件开发/Cayo%20Browser/src/main/mcp.js#L910)）在 PiP 小窗下失效；`getStatus().nodePath` 返回 `process.execPath`（Electron 可执行文件，[L1300](file://~/Documents/10-团队知识库/软件开发/Cayo%20Browser/src/main/mcp.js#L1300)），若未配 `ELECTRON_RUN_AS_NODE=1` 会误拉起新浏览器实例。
- **CSS 动画名缺失**：[windows-dock.css](file://~/Documents/10-团队知识库/软件开发/Cayo%20Browser/src/styles/windows-dock.css#L313) 引用未定义的 `@keyframes popIn`（实际为 `pop`）。
- **新标签页缺失暗黑模式 & `{q}` 仅替换首处**：[newtab.html](file://~/Documents/10-团队知识库/软件开发/Cayo%20Browser/src/newtab.html#L9-L17)、[L996](file://~/Documents/10-团队知识库/软件开发/Cayo%20Browser/src/newtab.html#L996)。

---

## 二、安全隐患（重点关注）

> [!CAUTION]
> 以下安全问题涉及密码凭据泄露、特权视图 XSS 和任意文件执行，建议与 P0 Bug 同步优先修复。

1. **密码捕获与自动填充链路存在多处高危漏洞**（[main.js](file://~/Documents/10-团队知识库/软件开发/Cayo%20Browser/src/main.js#L780-L784)、[L837-L840](file://~/Documents/10-团队知识库/软件开发/Cayo%20Browser/src/main.js#L837-L840)、[L907-L943](file://~/Documents/10-团队知识库/软件开发/Cayo%20Browser/src/main.js#L907-L943)、[L1297-L1323](file://~/Documents/10-团队知识库/软件开发/Cayo%20Browser/src/main.js#L1297-L1323)）
   - 在网页主世界将明文密码写入 `sessionStorage.__cayo_pw_p`（任意页面脚本/XSS 可读）。
   - 通过 `console.debug("__CAYO_PWD__:...")` 上报且主进程未校验 `d.host === currentHost`，恶意网页可伪造任意域名凭据弹窗。
   - 自动填充按根域名 `rootDomainOf` 匹配且不限 HTTPS（`a.github.io` 密码会自动填给 `attacker.github.io`）。
   - `syncMacKeychain` 通过命令行参数 `-w <password>` 传明文密码（`ps` 可见）。
   - 密码设置页将明文密码写入 DOM 属性 `data-raw` / `data-pw-raw`（[system-apps.js](file://~/Documents/10-团队知识库/软件开发/Cayo%20Browser/src/renderer/system-apps.js#L2814-L2815)）。
2. **特权浮层视图 XSS & 主窗口未开启 `sandbox: true`**
   - `switcherView`（[main.js](file://~/Documents/10-团队知识库/软件开发/Cayo%20Browser/src/main.js#L5953-L5958)）直接把未转义网页标题拼接进 `innerHTML`；`popView`（[L6198-L6212](file://~/Documents/10-团队知识库/软件开发/Cayo%20Browser/src/main.js#L6198-L6212)）直接注入原始 HTML。
   - 主窗口 `createWindow()`（[main.js](file://~/Documents/10-团队知识库/软件开发/Cayo%20Browser/src/main.js#L1970)）未设置 `sandbox: true`（`preload.js` 仅使用 `contextBridge`/`ipcRenderer`，完全兼容沙箱）。
   - 新标签页 `looksLikeUrl` 允许 `javascript://` 协议直接赋值给 `location.href`（[newtab.html](file://~/Documents/10-团队知识库/软件开发/Cayo%20Browser/src/newtab.html#L982-L1002)）。
3. **任意文件打开与扩展 Zip-Slip 风险**
   - `download:open` / `show-file`（[main.js](file://~/Documents/10-团队知识库/软件开发/Cayo%20Browser/src/main.js#L6078)、[L6133-L6137](file://~/Documents/10-团队知识库/软件开发/Cayo%20Browser/src/main.js#L6133-L6137)）未校验路径是否在下载列表/下载目录内。
   - `unzipArchive`（[L5689-L5699](file://~/Documents/10-团队知识库/软件开发/Cayo%20Browser/src/main.js#L5689-L5699)）解压扩展包前未校验 `../` 路径穿越。
4. **对所有内网/CGNAT 域名无条件信任无效 TLS 证书**（[main.js](file://~/Documents/10-团队知识库/软件开发/Cayo%20Browser/src/main.js#L309-L334)）
   - 建议改为按「主机名 + 证书指纹」的显式用户确认白名单。
5. **MCP Server 缺少 `Host` 头校验且 IPv6 `::1` 判断错误**（[mcp.js](file://~/Documents/10-团队知识库/软件开发/Cayo%20Browser/src/main/mcp.js#L254)）：WHATWG URL 解析 IPv6 返回 `'[::1]'` 而非 `'::1'`；`/health` 未校验 `Host` 头存在 DNS Rebinding 探测面。

---

## 三、性能问题排查

### 🔥 渲染进程交互与帧率瓶颈

| 级别 | 问题 | 位置 | 影响 | 优化方案 |
| :---: | :--- | :--- | :--- | :--- |
| **Critical** | **Dock 全局 `pointermove` + `dockFrame` 强制回流与 IPC 风暴** | [desktop.js](file://~/Documents/10-团队知识库/软件开发/Cayo%20Browser/src/renderer/desktop.js#L1316-L1378) | 鼠标每移动 1px 都调 `dock.getBoundingClientRect()`；每帧先写 `tile.style.width/height` 再立刻读 `getBoundingClientRect()` 并向主进程发 `showDockTip` IPC | 缓存 dock rect；由 `lay.centers[i]` 直接算 `cx` 替代回读布局；对 `showDockTip` 做参数去重 |
| **High** | **全局 `pointermove` 高光计算未节流** | [launchpad.js](file://~/Documents/10-团队知识库/软件开发/Cayo%20Browser/src/renderer/launchpad.js#L1247-L1253)、[newtab.html](file://~/Documents/10-团队知识库/软件开发/Cayo%20Browser/src/newtab.html#L1338-L1342) | 60–240Hz 触发 `getBoundingClientRect()` + 修改 `backdrop-filter` 元素 CSS 变量 | 用 `requestAnimationFrame` 合批更新，并缓存悬停元素 rect |
| **High** | **非简体中文模式下 `MutationObserver` 每次 DOM 变动重扫整个 `document.body`** | [system-apps.js](file://~/Documents/10-团队知识库/软件开发/Cayo%20Browser/src/renderer/system-apps.js#L1029-L1080) | 英文/繁体模式下，番茄钟每秒跳动、媒体进度、系统监控轮询都会触发全页 `TreeWalker` + `querySelectorAll` | 仅遍历 `MutationRecord` 中的 `addedNodes` / `target` 子树 |
| **High** | **缩放/拖拽未走 rAF 且读写交错** | [windows.js](file://~/Documents/10-团队知识库/软件开发/Cayo%20Browser/src/renderer/windows.js#L715-L739)、[L1385-L1395](file://~/Documents/10-团队知识库/软件开发/Cayo%20Browser/src/renderer/windows.js#L1385-L1395)；[desktop.js](file://~/Documents/10-团队知识库/软件开发/Cayo%20Browser/src/renderer/desktop.js#L825-L879)、[L1143-L1179](file://~/Documents/10-团队知识库/软件开发/Cayo%20Browser/src/renderer/desktop.js#L1143-L1179) | `resizeWindow` 写 `width/left` 后立即读 `offsetWidth` 触发同步回流 | 全部拖拽/缩放合批到 rAF，数学计算替代 `offsetWidth` 回读，ghost 用 `translate3d` |
| **High** | **`layoutViews()` 存在 $O(N^2)$ 布局读取** | [windows.js](file://~/Documents/10-团队知识库/软件开发/Cayo%20Browser/src/renderer/windows.js#L757-L809) | 嵌套遍历窗口调用 `getBoundingClientRect()`，并在循环内重复读 `#dock` | 函数开头单次读取并缓存 `dockTop` 与所有窗口/body rect |
| **High** | **小组件每次定时/轮询整块清空重写 `innerHTML`** | [widgets.js](file://~/Documents/10-团队知识库/软件开发/Cayo%20Browser/src/renderer/widgets.js#L616-L867) | 番茄钟每秒、媒体播放与系统监控每次轮询都销毁重建整张卡片与图片 DOM | 首次渲染后原地更新数字、进度条宽度与 `stroke-dashoffset` |
| **High** | **`newtab.html` 动画 rAF 循环内强制回流** | [newtab.html](file://~/Documents/10-团队知识库/软件开发/Cayo%20Browser/src/newtab.html#L815-L889) | 每帧改 `shell.style.width/height` 后立刻调 `updatePlaceholderFlow()` 读 `offsetWidth` | 仅在弹簧结束、窗口 `resize` 或输入变更时更新 placeholder 滚动 |
| **High** | **`preconnectFromEl` 悬停 Dock 子元素时反复重建整个 `dockItems()`** | [desktop.js](file://~/Documents/10-团队知识库/软件开发/Cayo%20Browser/src/renderer/desktop.js#L1380-L1397) | 每次跨子元素 `pointerover` 都重算整个 Dock 描述数组并发 IPC | 在 `.dockitem` 上直接写 `data-url` 并按 URL 去重节流 |
| **High** | **后台无条件高频轮询与每 15s 无条件写盘** | [app.js](file://~/Documents/10-团队知识库/软件开发/Cayo%20Browser/src/renderer/app.js#L797-L842) | 即使未添加媒体/系统监控小组件或窗口不可见仍持续轮询；窗口未变化时每 15s 仍 `setStore` 写盘 | 按小组件启用状态 + `!document.hidden` 门控；会话快照做 diff 后再写 |
| **High** | **`siteKeyOf()` 与 `isPrivateHistoryUrl()` 高频 $O(N \times M)$ URL 解析** | [desktop.js](file://~/Documents/10-团队知识库/软件开发/Cayo%20Browser/src/renderer/desktop.js#L970-L983)、[system-apps.js](file://~/Documents/10-团队知识库/软件开发/Cayo%20Browser/src/renderer/system-apps.js#L28-L67) | 列表循环中反复 `new URL()` 扫描全部书签 | 维护书签域名 / 私密 URL 的 `Set` 缓存，书签变更时增量更新 |
| **Medium** | **过多常驻 `will-change` 与嵌套 `backdrop-filter` 图层** | [windows-dock.css](file://~/Documents/10-团队知识库/软件开发/Cayo%20Browser/src/styles/windows-dock.css#L99-L196)、[system-apps.css](file://~/Documents/10-团队知识库/软件开发/Cayo%20Browser/src/styles/system-apps.css#L279-L364) | 几十个桌面图标和设置页内每个下拉按钮常驻 GPU 合成层，显存与重绘开销大 | 移除静止元素上的 `will-change`（仅交互态启用）；移除设置弹窗内次级按钮的冗余 `backdrop-filter` |
| **Medium** | **番茄钟 `AudioContext` 泄漏** | [widgets.js](file://~/Documents/10-团队知识库/软件开发/Cayo%20Browser/src/renderer/widgets.js#L815-L823) | 每次响铃 `new AudioContext()` 且从未 `close()`，超过 Chromium 数量上限后静音 | 复用单例 `AudioContext` 或在 `o.onended` 中 `ctx.close()` |

### 🔥 主进程、原生模块与 MCP 性能瓶颈

1. **主线程高频同步磁盘 I/O 与非原子写入**（[main.js](file://~/Documents/10-团队知识库/软件开发/Cayo%20Browser/src/main.js#L294-L297)、[L4366-L4385](file://~/Documents/10-团队知识库/软件开发/Cayo%20Browser/src/main.js#L4366-L4385)、[L4886-L4896](file://~/Documents/10-团队知识库/软件开发/Cayo%20Browser/src/main.js#L4886-L4896)）
   - `saveStore()` 每次导航、徽标变更、下载更新都同步 `JSON.stringify` + `writeFileSync`（非原子写，崩溃易损坏 `data.json`）。
   - `dirSizeBytes()` 递归同步遍历 Chromium `Cache` / `IndexedDB` 目录，文件多时会卡死主进程数秒。
   - `mergedStoreCatalog()` 每次打开商店都同步读盘并 `JSON.parse`。
   - **优化**：`saveStore` 改防抖 + 异步临时文件原子 `rename`（仅 `before-quit` 同步落盘）；`dirSizeBytes` 改为 `fs.promises` 异步遍历；内存缓存 `store.json`。
2. **macOS 原生模块在正常拖拽缩放时逐帧捕获完整调用栈符号**（[perch_mac_drag_guard.mm](file://~/Documents/10-团队知识库/软件开发/Cayo%20Browser/src/native/perch_mac_drag_guard.mm#L16-L48)）
   - 光标在 `y > 28px`（底边/左右边缩放必然满足）时，每帧 `setFrame:` 都会执行 `[NSThread callStackSymbols]` 符号化开销极大。
   - **优化**：在调用 `isExternalAccessibilityCall()` 前先判断 `[(NSWindow *)self inLiveResize]` 或当前本地鼠标事件类型，直接放行本地缩放。
3. **主进程常驻 70ms 轮询 & 未设上限的内存缓存**
   - `startEdgeGuide()` 的 70ms `setInterval`（[main.js](file://~/Documents/10-团队知识库/软件开发/Cayo%20Browser/src/main.js#L2500)）在应用失焦/最小化时依然空转，阻止系统节能休眠；应随 `focus`/`blur` 启停。
   - `mediaClock` 关闭标签页未清理；`iconMem`、`iconVisualCache`、`lyricCache`、`swIconDataCache`、`menuIconCache`、`ipCache`、`loginAlertCooldown` 均无容量上限，长时间运行持续增长。
4. **MCP 冗余启用 `DOM` 域 & `browser_wait` 高频 `innerText` 回流**
   - [mcp.js](file://~/Documents/10-团队知识库/软件开发/Cayo%20Browser/src/main/mcp.js#L451) 启用了从未使用的 `DOM` 域，导致动态 SPA 持续向主进程推送 DOM 变更事件；[L938](file://~/Documents/10-团队知识库/软件开发/Cayo%20Browser/src/main/mcp.js#L938) 每 250ms 读 `document.body.innerText` 触发全页重排（可先用 `textContent` 快速过滤）。

---

## 四、架构与工程优化建议

1. **拆分巨型单文件，消除全局命名空间隐式耦合**
   - `src/main.js`（6,496 行）存在多处文件后部 `const`/`require` 被前部函数引用的 TDZ 隐患，建议按职责拆分为 `src/main/{store,tabs,overlays,passwords,icons,extensions,notifications,sys-stats}.js`。
   - `src/renderer/` 7 个脚本共享全局作用域，直接引发了 `SYS_ICONS`、`loadBingWall`、`iconCache` 误用与 `resize` 顺序问题；建议引入 ES Modules（原生浏览器模块即可，无需重型打包器）并拆分 3,452 行的 `system-apps.js`（将中英繁字典抽离为 JSON，WebGL 主题切换抽离为独立模块）。
2. **完善 `preload.js` 订阅生命周期与 `AbortController` 清理**
   - [preload.js](file://~/Documents/10-团队知识库/软件开发/Cayo%20Browser/src/preload.js) 中 23 个 `on*` 监听均未返回取消订阅函数（且 `onRelayout` 暴露了原始 `IpcRendererEvent`）；建议统一返回 `unsubscribe` 函数。
   - 渲染层每个窗口对象维护一个 `AbortController` + 统一 `cleanupWindow(W)`，关闭窗口时一键清理全部事件、定时器与动画。
3. **补齐自动化测试与基础静态检查**
   - 当前项目无 ESLint / TypeScript checkJs / 单元测试。仅引入 `eslint`（`no-undef` 规则）就能在提交前 100% 拦截本次发现的全部 3 个 P0 `ReferenceError`（`isMac`、`SYS_ICONS`、`loadBingWall`）。
   - 建议针对 `mcp.js`（JSON-RPC 协议、隐私锁状态机）、`store` 持久化与历史记录过滤/删除逻辑补充 Node 原生 `node:test` 单元测试。
4. **优化打包脚本健壮性**
   - 修复 `scripts/sign-dev.sh` 全量同步 `src/`。
   - `scripts/build-app.js` 避免整包复制 `node_modules`（过滤 `electron`/开发依赖），增加 `process.platform === 'darwin'` 与 `process.arch` 适配。
   - `scripts/build-icons.js` 移除硬编码个人 NAS 域名，修复 JPEG 解析中 `len < 2` 死循环风险。

---

## 五、建议修复优先级路线图

1. **第一批（立即止血，1–2 小时）**：
   - 修复 3 个 P0 `ReferenceError`（`isMac`、`SYS_ICONS`、`loadBingWall`）。
   - 修复历史记录删除索引错位与私密历史丢失。
   - 修复 `scripts/sign-dev.sh` 漏同步前端文件 & 补齐 4 个缺失 CSS 变量。
   - 引入 `eslint` (`no-undef`) 防止同类低级错误回归。
2. **第二批（安全与稳定性，半天）**：
   - 加固密码捕获/钥匙串/自动填充，开启主窗口 `sandbox: true`，修复 `switcherView`/`popView` XSS 与 `download:open` 路径校验。
   - 修复 macOS 关窗重开泄漏、`isDestroyed()` 保护、`createWin` 竞态、`pointercancel` 清理。
   - 修复 MCP 人工接管超时锁死、`stop()` 阻塞、`did-fail-load` 子帧误判及 `cayo-mcp-bridge.js` 流污染。
3. **第三批（性能体验提升，1 天）**：
   - 优化 Dock 磁吸/tooltip 强制回流与 IPC 风暴、主进程 `saveStore` 异步原子写、原生 `perch_mac_drag_guard.mm` `inLiveResize` 短路。
   - 优化非中文 `MutationObserver` 局部翻译、小组件原地 DOM 更新、后台轮询门控与缓存 LRU 上限。

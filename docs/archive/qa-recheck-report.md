# Cayo Browser 二次复查与回归测试报告

- **语法与编译检查**：全部 JS 文件（`node --check`）与 `scripts/sign-dev.sh`（`bash -n`）均通过；`src/native/perch_mac_drag_guard.node` 已重新编译且包含 `inLiveResize` 符号。
- **总体结论**：首轮报告中 **全部 3 个 P0 崩溃**、**核心性能瓶颈**、**CSS 缺失变量**、**`sign-dev.sh` 漏同步** 及大部分高优 Bug 均已修复，整体代码质量明显提升。复查同时发现 **8 处本次修复引入的新回归/边界问题** 以及部分 **未修复或部分修复的安全/稳定性遗留项**，建议再补一轮小修收口。

---

## 一、本次修复引入的新回归（建议优先处理）

1. **[High] macOS 关窗后点击 Dock 重开 (`activate`)，`switcherView` 与 `dockTipView` 尺寸/内容异常**
   - **位置**：[main.js](file://~/Documents/10-团队知识库/软件开发/Cayo%20Browser/src/main.js#L2097-L2107)
   - **原因**：`win.on('closed')` 销毁了 7 个浮层视图，但未重置 `lastSwBoundsKey`、`lastSwSig`、`dockTipVisible`、`lastDockTipBounds`、`lastDockTipText`、`lastDockTipDark`、`popLoadedDark`、`lastWinOrderKey`。重开主窗口后，命中缓存会跳过 `setBounds` 和 `setVisible(true)`（新视图停留在 `0×0` 或不显示）。
   - **修复**：在 `win.on('closed')` 一并重置上述状态变量。

2. **[High] 最大化窗口进入全屏再退出后，窗口缩小但 `W.maxed` 仍为 `true`**
   - **位置**：[windows.js](file://~/Documents/10-团队知识库/软件开发/Cayo%20Browser/src/renderer/windows.js#L413-L425)
   - **原因**：进入全屏时记录了 `W._wasMaxedBeforeFs = true` 且保留普通尺寸到 `W.prev`，但退出时无条件把 `W.prev` 写回 `style.left/top/width/height` 又把 `W.maxed` 置为 `true`，导致视觉上是普通尺寸、逻辑上却是最大化（下次点最大化无反应）。
   - **修复**：退出全屏时若 `W._wasMaxedBeforeFs` 为真，应恢复最大化几何尺寸 `{ left: '6px', top: '34px', width: innerWidth - 12, height: innerHeight - 34 - DOCK_SAFE }`，而非 `W.prev`。

3. **[High] `cayo-mcp-bridge.js` 空响应体的非 2xx 错误被静默吞掉导致客户端挂死**
   - **位置**：[cayo-mcp-bridge.js](file://~/Documents/10-团队知识库/软件开发/Cayo%20Browser/src/main/cayo-mcp-bridge.js#L82-L90)
   - **原因**：`if (status === 202 || !text) return;` 写在 `status === 401` 和 `status < 200 || status >= 300` 之前，任何空 body 的 `401`/`403`/`500` 都不会返回 JSON-RPC 错误。
   - **修复**：改为先处理 `status === 202`（返回），再处理 `401` 与非 `2xx`，最后对 `2xx` 空 body 才 return。

4. **[Medium] `win.on('blur')` 暂停边缘指引定时器时未隐藏已显示的 `edgeView`**
   - **位置**：[main.js](file://~/Documents/10-团队知识库/软件开发/Cayo%20Browser/src/main.js#L2095)
   - **原因**：失焦时仅 `clearInterval(edgeGuideTimer)`，若此时边缘箭头正显示，会一直卡在屏幕上。
   - **修复**：失焦回调内补上 `try { edgeView?.setVisible(false); } catch {} edgeDir = null;`。

5. **[Medium] `saveStore` 同步/异步写入共用临时文件名，且 `flushStoreSave()` 漏刷直接 `saveStore(false)`**
   - **位置**：[main.js](file://~/Documents/10-团队知识库/软件开发/Cayo%20Browser/src/main.js#L301-L329)
   - **原因**：`flushStoreSave()` 只检查 `if (saveStoreTimer)`，直接调 `saveStore(false)` 的在途写入在退出时可能未落盘；且同步/异步写共用 `${file}.${process.pid}.tmp` 存在竞态。
   - **修复**：追踪 `_storeDirty` 标志并在 `flushStoreSave()` 中依据 `_storeDirty` 同步落盘；为每次写入使用独立临时后缀（如 `.${Date.now()}.${Math.random().toString(36).slice(2,6)}.tmp`）。

6. **[Medium] `unzipArchive` 的 Zip-Slip 校验在 `unzip -Z1` 出错时 fail-open**
   - **位置**：[main.js](file://~/Documents/10-团队知识库/软件开发/Cayo%20Browser/src/main.js#L5827-L5835)
   - **原因**：`if (!listErr && stdout)` 在 `listErr` 存在时直接跳过路径穿越校验继续解压，且未拦截 `..\` 反斜杠穿越。
   - **修复**：`listErr` 存在时直接 `reject`，并同时拦截 `/` 与 `\` 形式的 `..` 路径段。

7. **[Medium] 书签原地修改 `private` 或 `url` 时，新加的缓存不会失效**
   - **位置**：[system-apps.js](file://~/Documents/10-团队知识库/软件开发/Cayo%20Browser/src/renderer/system-apps.js#L28-L41)、[desktop.js](file://~/Documents/10-团队知识库/软件开发/Cayo%20Browser/src/renderer/desktop.js#L970-L979)
   - **原因**：`_getPrivMatchCache()` 和 `_getBookmarkHostSet()` 仅以 `arrayRef + length` 作为缓存键；原地修改 `b.private` 或 `editTarget.url` 不会改变数组引用和长度，导致历史页私密过滤与 `siteKeyOf()` 读取旧缓存。
   - **修复**：在书签编辑/切换私密状态后递增版本号（如 `storeBookmarksVer++`）或直接调用缓存失效函数。

8. **[Medium] MCP 细节回归（3 处）**
   - [mcp.js](file://~/Documents/10-团队知识库/软件开发/Cayo%20Browser/src/main/mcp.js#L976-L988)：`browser_wait` 宽泛 `catch {}` 吞掉了非法 CSS 选择器 `SyntaxError`，导致无效选择器白等满 `timeoutMs`（应仅忽略上下文销毁类错误）。
   - [mcp.js](file://~/Documents/10-团队知识库/软件开发/Cayo%20Browser/src/main/mcp.js#L734-L739)：`browser_navigate` 中 `loadURL` 抛异常时未清理提前注册的 `waitForPageLoad` 监听器与 15s 定时器。
   - [mcp.js](file://~/Documents/10-团队知识库/软件开发/Cayo%20Browser/src/main/mcp.js#L1304-L1322)：`stop()` 未发送 `takeover-resolved` 通知渲染层关闭接管横幅，且同步调用 `srv.closeAllConnections()` 可能截断刚 `resolve` 的 `server_stopped` HTTP 响应。

---

## 二、首轮问题修复状态汇总

### ✅ 已确认完全修复（核心项）
- **全部 3 个 P0 `ReferenceError`**：`isMac`（[main.js](file://~/Documents/10-团队知识库/软件开发/Cayo%20Browser/src/main.js#L17)）、`SYS_ICONS` + `iconResolved`（[app.js](file://~/Documents/10-团队知识库/软件开发/Cayo%20Browser/src/renderer/app.js#L446-L457)）、`loadBingWall` -> `nextBingWallpaper()`（[widgets.js](file://~/Documents/10-团队知识库/软件开发/Cayo%20Browser/src/renderer/widgets.js#L1348)）。
- **历史记录单删/批删索引错位与覆盖私密历史**（[system-apps.js](file://~/Documents/10-团队知识库/软件开发/Cayo%20Browser/src/renderer/system-apps.js#L81-L186)）。
- **主窗口开启 `sandbox: true`**（[main.js](file://~/Documents/10-团队知识库/软件开发/Cayo%20Browser/src/main.js#L2050)）；**密码不再存 `sessionStorage`**、**Keychain 改走 `security -i` stdin**、**自动填充限制 HTTPS + 精确域名**、**密码页移除 DOM 明文 `data-raw`**；**LAN 证书改指纹白名单 + 弹窗确认**（[main.js](file://~/Documents/10-团队知识库/软件开发/Cayo%20Browser/src/main.js#L350-L402)）；**新标签页拦截 `javascript://`**（[newtab.html](file://~/Documents/10-团队知识库/软件开发/Cayo%20Browser/src/newtab.html#L1024-L1028)）。
- **核心性能瓶颈**：
  - `perch_mac_drag_guard.mm` 增加 `inLiveResize` 短路并重编 `.node`；
  - Dock 磁吸缓存 rect + 数学算 tooltip 坐标 + IPC 去重（[desktop.js](file://~/Documents/10-团队知识库/软件开发/Cayo%20Browser/src/renderer/desktop.js#L1327-L1406)）；
  - `layoutViews()` 消除 $O(N^2)$ 布局读、`resizeWindow` rAF 节流（[windows.js](file://~/Documents/10-团队知识库/软件开发/Cayo%20Browser/src/renderer/windows.js#L713-L794)）；
  - 非中文 `MutationObserver` 改为仅翻译变动子树（[system-apps.js](file://~/Documents/10-团队知识库/软件开发/Cayo%20Browser/src/renderer/system-apps.js#L1085-L1102)）；
  - `dirSizeBytes` 异步化、`mergedStoreCatalog` mtime 缓存、`saveStore` 异步原子化；
  - 全局 `pointermove` rAF 节流、`newtab.html` 移出 rAF 回流、后台轮询门控 + 会话快照 diff、番茄钟原地更新与 `AudioContext` 复用、`preconnectFromEl` 改用 `data-url`。
- **高频功能与 UI 问题**：5 处 `pointercancel` 清理、网页商店无限滚动分页（移除 240 截断）、4 个缺失 CSS 变量补齐、`@keyframes pop` 修复、`scripts/sign-dev.sh` 改用 `rsync -a --delete`、`applyWebLanguage` 修复为 `PARTITION`、新标签页暗黑模式 & `replaceAll('{q}')`、MCP `ensureDebugger` `detach` 监听与移除 `DOM` 域、MCP `Host` 头与 `[::1]` 校验、MCP 批处理串行化、`browser_snapshot` SVG `<a>` 兼容、`browser_scroll` 动态视口中心。

---

### ⚠️ 尚未修复 / 部分修复的重点遗留项（按优先级）

#### 安全与稳定性（建议补齐）
1. **`isDestroyed()` 保护未落地**：[main.js](file://~/Documents/10-团队知识库/软件开发/Cayo%20Browser/src/main.js#L20-L26) 虽然定义了 `sendMain()`，但**全文件 0 处调用**，约 52 处 `win.webContents.send(...)` 及 `win:navigate`/`win:back`/`win:devtools`/`site:pref:set` 仍缺少 `isDestroyed()` 保护。
2. **`download:open` & `show-file` 仍允许打开任意本地路径**：[main.js](file://~/Documents/10-团队知识库/软件开发/Cayo%20Browser/src/main.js#L6229)、[L6284-L6288](file://~/Documents/10-团队知识库/软件开发/Cayo%20Browser/src/main.js#L6284-L6288) 仅检查 `isAbsolute` + `existsSync`，未限制在 `store.downloads` 或下载目录内。
3. **XSS 遗留点**：
   - `popView` 仍直接注入原始 `payload.html`（[main.js](file://~/Documents/10-团队知识库/软件开发/Cayo%20Browser/src/main.js#L6349-L6363)）；`switcherView` 仍原始拼接 `it.svg`（[L6105](file://~/Documents/10-团队知识库/软件开发/Cayo%20Browser/src/main.js#L6105)）。
   - `core.js:41` 的 `esc()` 仍未转义单引号 `'`（影响 [system-apps.js](file://~/Documents/10-团队知识库/软件开发/Cayo%20Browser/src/renderer/system-apps.js#L1381) `url('${esc(thumbSrc)}')`）；`x.icon`（[windows.js](file://~/Documents/10-团队知识库/软件开发/Cayo%20Browser/src/renderer/windows.js#L1224)、[L1581](file://~/Documents/10-团队知识库/软件开发/Cayo%20Browser/src/renderer/windows.js#L1581)、[system-apps.js](file://~/Documents/10-团队知识库/软件开发/Cayo%20Browser/src/renderer/system-apps.js#L2572)）、`x.color`（[launchpad.js](file://~/Documents/10-团队知识库/软件开发/Cayo%20Browser/src/renderer/launchpad.js#L1049)）、`it.dataUrl`（[app.js](file://~/Documents/10-团队知识库/软件开发/Cayo%20Browser/src/renderer/app.js#L265)）仍未转义/校验协议。
4. **`preload.js` 监听器无取消订阅 & `onRelayout` 暴露事件对象**：[preload.js](file://~/Documents/10-团队知识库/软件开发/Cayo%20Browser/src/preload.js) 未做修改。
5. **并发双击同站点 `openWeb` 竞态**：[windows.js](file://~/Documents/10-团队知识库/软件开发/Cayo%20Browser/src/renderer/windows.js#L1089-L1100) `W.tabs` 在 `await api.createWin` 之后才初始化，双击同站点第二次进入 `addTabToWindow` 会对 `undefined` 调 `.push()`。
6. **关闭设置窗口时未清理快捷键录制监听**：[system-apps.js](file://~/Documents/10-团队知识库/软件开发/Cayo%20Browser/src/renderer/system-apps.js#L2235-L2237) 仅在切 Tab 时清理了 `_cayoKbdRecCleanup`，直接点红灯关设置窗仍会残留全局捕获监听。

#### 性能与中低优先级遗留项
- **媒体/系统监控小组件**仍每次轮询整块重写 `innerHTML`（[widgets.js](file://~/Documents/10-团队知识库/软件开发/Cayo%20Browser/src/renderer/widgets.js#L616-L803)）；历史搜索框 `#ha-q` 仍无防抖；静止元素的常驻 `will-change` 仍未移除。
- **主进程其他细节**：`iconMem`/`iconVisualCache`/`lyricCache` 仍无上限；`ext:list`/`ext:load-dir` 仍用单参 `setUserAgent` 覆盖 `Accept-Language`；`ext:remove` 未调用 `refreshNetAdBlockSessions()` 且未删扩展目录；`closeWin` 第 1871 行 `recomputeSiteBadge` 仍在 `wins.delete(id)` 之前。
- **MCP 其他细节**：`browser_open` 新窗快速加载竞态；`browser_wait` 未校验空参数与 `Number.isFinite(args.ms)`；`cayo-mcp-bridge.js` 未串行化 stdin 行且缺 `EPIPE` 处理；`readBody` 413/超时、`start()` 并发锁、`browser_type` macOS `commands: ['selectAll']`、`getStatus().nodePath` 的 `ELECTRON_RUN_AS_NODE` 提示。
- **渲染/脚本细节**：`windows.js:884` & `widgets.js:285` 重复 `resize` 监听；`launchpad.js` `viewSig`、过期 `runHealthCheck` 闭包及部分 `api.store*` 缺 `.catch()`；`scripts/build-app.js` 与 `scripts/build-icons.js` 未改动。

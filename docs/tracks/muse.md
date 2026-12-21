# 个人 AI 助理线（Muse）踩坑与经验手册

归属目录：`.worktrees/muse` ｜ 分支：`track/muse`
允许修改：`src/main/muse-*.js`、`src/renderer/ai-*.js`、`src/renderer/settings-muse.js`、`muse-panvo-mod/`

## 踩过的坑（必避）

1. **MV3 Service Worker 同步 `crx-i18n-bundle` IPC 死锁（30 秒冷启动冻结）**：扩展补丁 `patches/electron-chrome-extensions/cjs/index.js` 必须在 Service Worker IPC 上注册同步处理，且双端打包脚本都必须包含该补丁。
2. **新建对话复用已占用通道 `tabId` 导致无法自动挂载**：Muse 通道页出现 `tabId` 冲突时必须自动轮换 `cmdChannelView`；但若当前已有活跃 CDP/命令执行中，禁止重建 `cmdChannelView` 以免打断任务。
3. **冷启动残留上一进程的旧 Gateway 芯片**：冷启动时要识别并自动清理旧 `bootTag` 的失效 Gateway 芯片，再重新绑定当前进程存活的通道页。
4. **AI 小窗操作拦截遗漏与子 iframe 穿透**：PiP 态和展开的旁观态（`aiPip: false, humanTakeover: false`）**都必须拦截用户网页操作与滚轮**；且必须在 `dom-ready`、`did-frame-finish-load`、`did-navigate` 同步注入主帧与所有子 `<iframe>`。
5. **最小化悬浮球状态被输入框引用条污染**：`pollMuseActivityOnce` 抓状态时必须跳过输入框（composer）子树，排除回复引用横幅文案（`REPLY_QUOTE_RE`）。
6. **`showMuseHud` 在人类接管时覆盖提示**：`humanTakeover` 激活期间禁止刷新覆盖 HUD 提示条，避免误导用户以为 AI 还在操作。
7. **未读计数冷启动误报与流式抖动**：冷启动历史消息必须静默种基线（seed）；流式输出需要稳定去抖后再递增未读并触发系统通知，点击通知应展开抽屉并清空未读。

## 成功经验（复用）

- **登录态与配对信息双层持久化**：`panvo-shim.js` 镜像并冷启动恢复 `muse.pairing`，避免原生 `chrome.storage.session` 冻结导致重复配对。
- **HUD 与导航协议 nonce 校验**：`panvo-muse-hud://` 等内部指令必须带一次性 `nonce` 校验，防止网页脚本伪造接管操作。
- **大文件拆分边界**：`src/main/muse-drawer.js` 已从 `windows.js` 独立出来，后续抽屉、悬浮球、未读、Morph 动画、通道页改动均集中在本文件完成。

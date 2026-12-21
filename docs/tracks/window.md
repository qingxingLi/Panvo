# 窗口线踩坑与经验手册

归属目录：`.worktrees/window` ｜ 分支：`track/window`
允许修改：`src/main/windows.js`、`src/main/ipc-windows.js`、`src/main/win-tray.js`、`src/renderer/windows.js`

## 踩过的坑（必避）

1. **AI 窗口与用户窗口隔离失效**：AI 窗口（`aiManaged: true`）绝不能被普通 `openWeb` 复用、不得计入个人 Dock 图标匹配、不得继承用户 `sitePrefs`（手机模式、静音、阅读模式、扩展开关）、不得写入“关闭标签恢复”栈与用户会话快照。
2. **AI 小窗在窄宽 PiP 下误触发手机 UA 后放大回不去**：`createWin` 对 AI 窗口必须强制 `DESKTOP_UA` 和 `autoMode = 'desktop'`；`syncAutoBrowseMode` 对 `t.aiManaged` 跳过自动切换。
3. **Windows 携带外部 URL 启动时 `ctx` TDZ 崩溃**：`open-url` / `argv` 处理必须在 `ctx` 初始化完成前缓存到 `pendingExternalUrls`，避免在主窗口未就绪时访问未定义对象。
4. **Windows 关闭窗口直接退出**：Windows 主窗口右上角关闭需弹出提示（最小化到系统托盘或直接退出）并支持记住选择；系统托盘菜单（`win-tray.js`）必须提供显示窗口与彻底退出入口。
5. **无法访问网页时白屏无提示**：`did-fail-load` 与 HTTP `>= 400` 需展示诊断错误页（且保护 SPA 空壳应用不被误判）；错误页重新加载要绕过跨站新开拦截，避免死循环。
6. **浮层层级被网页视图遮挡**：新增任何原生覆盖视图都必须纳入 `raiseSystemOverlays()` 统一排序，且重排时保护 `extPopupView` 焦点不丢失。
7. **`render-process-gone` 无限崩溃重载**：必须在时间滑动窗口内限制自动重载次数（`t._crashTimes`），超过阈值展示错误页而非死循环刷白屏。

## 成功经验（复用）

- **大文件拆分边界**：核心窗口生命周期与导航在 `src/main/windows.js`（已瘦身至 ~2017 行）和 `src/renderer/windows.js`（已瘦身至 ~1972 行）；涉及自适应缩放交性能线（`win-fit.js`），涉及浮窗/地址栏交 UI 线（`window-pop.js`）。
- **动画与截图双端优化**：窗口开关与 `animateRect` 统一走 WAAPI / GPU FLIP 并带兜底定时器；Windows 下截图超时放宽并在动画期间暂时缓解模糊滤镜。
- **PiP 网格避让抽屉**：`computeAiPipGrid` 统一计算均匀尺寸并避让 Dock、边缘与右侧展开的 Muse 抽屉。

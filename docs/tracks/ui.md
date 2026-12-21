# UI 线踩坑与经验手册

归属目录：`.worktrees/ui` ｜ 分支：`track/ui`
允许修改：`src/index.html`、`src/styles/*`、`src/renderer/window-pop.js`、`src/renderer/desktop.js`、`src/renderer/launchpad.js`、`src/renderer/widgets.js`、`src/renderer/settings-view.js`、`src/renderer/theme-wallpaper.js`

## 踩过的坑（必避）

1. **底部提示（Toast）被原生 `WebContentsView` 遮挡**：网页内容是原生视图，普通 DOM 弹窗会被盖住；全局提示必须走原生顶层浮层 `toastView`（或确保 z-order 纳入 `raiseSystemOverlays()`）。
2. **Windows 毛玻璃动画卡顿**：Windows 下 `backdrop-filter` 在拖拽/缩放/动画期间开销高；需配合 `body.platform-win .win.animating/resizing` 样式在运动期降级模糊效果，结束后恢复。
3. **地址栏展开使用 JS 逐帧弹簧容易掉帧**：`expandAddr` 已改为 CSS `.sitepill.pill-animating` 宽度过渡，避免重新引入 `springValues` 逐帧改布局。
4. **渲染外源文本未转义导致 XSS**：更新日志 Markdown（`renderReleaseNotesMd`）、弹出浮窗 HTML（`sanitizePopHtml`）、错误页标题/URL、扩展名称与图标 URL（仅放行 `data:image/`、`chrome-extension://`、`https?://`）必须严格转义/白名单校验。
5. **AI 窗口浮窗改动回写用户 `store.sitePrefs`**：在 `window-pop.js` 中同步本地配置时必须检查 `!W.aiManaged`，禁止将 AI 窗口的临时设置写入用户的 `store.sitePrefs`。
6. **窄视口下 `#panvo-alerts` 溢出屏幕**：提醒宿主容器右侧偏移需做边界 clamp，避免窄屏被截断。
7. **硬编码 macOS 快捷键符号**：设置页与右键菜单必须根据 `api.platform === 'win32'` 适配 `Ctrl/Alt/Shift` 与 `⌘/⌥/⇧` 显示，并覆盖 `zh-CN / zh-TW / en` 三语翻译。

## 成功经验（复用）

- **浮窗与地址栏已独立**：`src/renderer/window-pop.js` 专门承载地址栏展开、窗口设置/缩放/扩展浮窗、星标收藏与固定扩展栏，可直接在本线独立迭代。
- **单向图标回退**：站点 favicon 加载失败时自动替换为本地 `tileHTML` 首字母色块，避免破图。

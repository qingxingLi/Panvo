# 性能线踩坑与经验手册

归属目录：`.worktrees/perf` ｜ 分支：`track/perf`
允许修改：`src/main/win-fit.js`、`src/main/sessions.js`、`src/main/store.js`、`src/main/downloads.js`、`src/main.js`（启动与休眠参数）

## 踩过的坑（必避）

1. **无 `webRequest` 扩展时仍做全量请求拦截**：`sessions.js` 的 `installNetAdBlock` 目前只要检测到安装了任意扩展（含默认内置的 Muse），就把 `onBeforeRequest` 过滤范围放宽到 `*://*/*`，导致每张图片/脚本/字体都要进主进程 JS 回调查表。优化时必须确认已加载扩展真的声明了 `webRequest` 监听才放宽范围，否则保持精确 `CMD_HOST + AD_TRACKER_PATTERNS`。
2. **自适应缩放 `58%` 死锁**：`win-fit.js` 的 `applyAutoFit` 必须同时检查根容器 `overflow-x` 裁切（`rootClipped`）与 `contentW` 回落，否则宽屏切窄屏后再放大，窗口会一直卡在 58% 缩不出。
3. **自动手机/桌面切换死循环刷新**：`syncAutoBrowseMode` 必须保留 reload 冷却时间（`t._lastAutoModeReloadAt`），防止边界宽度抖动触发连续重载。
4. **Windows 下开启 `enable-zero-copy` 容易花屏/兼容问题**：`src/main.js` 必须维持 `if (process.platform !== 'win32') app.commandLine.appendSwitch('enable-zero-copy');`。
5. **休眠/节流误伤活跃或 AI 任务标签**：后台节流与自动休眠必须排除当前聚焦窗口、正在发声（`audible`）、以及所有 `aiManaged` 协同窗口。
6. **存储结构与旧容器名兼容**：`store.js` 修改 `DEFAULT_SITE_PREF` 或 `getWinSitePref` 时必须保持 AI 窗口与用户 `sitePrefs` 完全隔离，禁止修改旧 partition 名（`persist:cayo_prof_*`、`persist:cayo_ai_agent`）。

## 成功经验（复用）

- **按物理内存分三档管理活跃标签**：`src/main.js` 已依据设备内存自动选择 `maxActive`、内存/GPU 水位阈值与空闲休眠时间。
- **Preconnect 去重限流**：`recentPreconnects` 带 25 秒冷却与 120 条上限，后续扩充高频站点 CDN 时保持同样节流策略。
- **自适应缩放职责已独立**：`src/main/win-fit.js` 已从 `windows.js` 抽离，可专注优化 `MEASURE_CONTENT_W_JS` 的快速短路路径与减少重复 `getComputedStyle`。

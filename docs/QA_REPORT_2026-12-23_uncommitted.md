# Panvo 主仓库未提交改动全量测试、规范审计与双端冒烟评估报告

- **日期**：2026-12-23
- **目标对象**：主仓库 `main`（基线 `45c02c5`）全部 **30 个未提交文件**（24 个修改 `+2,190 / -1,596` 行 + 6 个新增 `2,316` 行）
- **工作区分支**：`track/qa`（`.worktrees/qa`）
- **放行结论**：**暂缓合入（Conditional Hold）** — 需修复 `package.json` 漏配、`settings-ext.js` 三语漏翻、7 项过时 QA 静态断言，并在补齐依赖/Windows 实机环境后完成双端 GUI 冒烟验证。

---

## 1. 30 个未提交文件校验结果（30 / 30 OK）

- **JS / JSON 语法与解析校验**：**28 / 28 PASS，0 FAIL**
  - 已包含未纳入 `npm run lint:syntax` 的 `src/main/ai-assistant-dock.js`（单独 `node --check` 通过）。
- **HTML / CSS 结构校验**：**2 / 2 PASS**
  - `src/index.html`：已正确引入 `styles/settings-ext.css` 与 `renderer/settings-ext.js`。
  - `src/styles/settings-ext.css`：花括号平衡（`{=75, }=75`）。

---

## 2. 全量单元测试结果（10 个测试文件：153 / 161 PASS，8 FAIL）

| 套件 | 结果 | 耗时 | 备注 |
| :--- | :--- | ---: | :--- |
| `npm run lint:syntax` | **PASS** | — | 另单独检查 `src/main/ai-assistant-dock.js` **PASS** |
| `npm test`（`ai-drawer` / `core` / `ext-policy` / `local-cmd` / `main-boot` / `mcp` / `renderer`） | **112 / 113 PASS（1 FAIL）** | 15.0s | 失败：`tests/core.test.js:1112`（`cmdChannelView` 直连回环 URL 断言失败，伴随沙盒 `127.0.0.1 EPERM`） |
| `tests/muse-multi-assistant.test.js` | **7 / 7 PASS** | — | 未纳入 `package.json` `scripts.test` |
| `tests/mv3-compat.test.js` | **4 / 4 PASS** | — | 未纳入 `package.json` `scripts.test` |
| `tests/ext-store-qa.test.js` | **30 / 37 PASS（7 FAIL）** | 0.8s | 未纳入 `package.json` `scripts.test` |

### 失败明细（8 项）

1. **`tests/core.test.js:888`（L1112）**
   - `cmdChannelView should load direct loopback Gateway URL to avoid cold-start onBeforeRequest/DNS races`
   - 日志伴随：`[local-cmd] server error: listen EPERM: operation not permitted 127.0.0.1`（需在非沙盒本机终端复核）。
2. **`tests/ext-store-qa.test.js` — 7 项静态源码断言未同步本次重构**：
   - `Round 2 Bug 3`（L703）：`settings-muse.js` 不再匹配 `openSystem('store')`。
   - `Round 2 Bug 4`（L714）：`settings-muse.js` 不再匹配 `/api\.mcpStatus/`。
   - `Round 4 Item 1`（L855）：`buildExtPopupFrameHTML` 圆角已由 `15px` 改为 `16px`。
   - `Round 5 Red Line 3`（L1478）：`window._refreshExtSettings` 已迁出 `settings-actions.js` → `settings-ext.js`。
   - `Round 5 Red Line 4`（L1506）：`translateDOM(box)` 已迁出 `settings-actions.js` → `settings-ext.js`。
   - `Scripting ISOLATED world ... + side-panel default guard`：不再匹配旧 `const spEnabled = Boolean(sidePanelPath) && (`。
   - `Muse Gateway foreground-leak fix`：`src/main.js:190` 已改为 `.filter(([, t]) => !t?.hiddenGateway && !t?._musePendingBlank)`。

---

## 3. 代码规范审查（对照 `docs/TEAM_GUIDE.md` §3.1）

1. **大文件体积控制 — WARN**
   - 已拆出 3 个独立模块：`src/main/ai-assistant-dock.js`（594 行）、`src/main/ext-policy.js`（600 行）、`src/renderer/settings-ext.js`（605 行）。
   - `settings-actions.js`（`+46 / -228`）与 `win-fit.js`（`-200+` 行）成功瘦身。
   - 仍超 1,000 行且本次增量较大的存量文件：`src/main/muse-assistant.js`（1,297 行，`+483 / -51`）、`src/main/ipc-extensions.js`（1,763 行，`+263 / -47`）。
2. **三语多语言适配（`zh-CN` / `zh-TW` / `en`） — FAIL**
   - `settings-muse.js` 自带完整 `MUSE_I18N` 三语表。
   - `settings-ext.js` 存在 **4 条英文漏翻**：`已开启 AI 容器拓展插件`、`已关闭 AI 容器拓展插件`（`i18n.js` 现有文案为 `已允许在 AI 容器窗口中使用拓展插件` / `已关闭 AI 容器窗口的拓展插件`）、`保存失败：`、`已添加 ${...}`。
   - 上一轮 `settings-actions.js:50` 的 `浏览器插件 · v1.0.0` 漏翻已在本次 `i18n.js` 改动中修复（已改为 `lhs !== m[1] || rhs !== m[2]`）。
3. **界面克制，禁止冗长小字备注 — WARN**
   - `settings-ext.js` 与 `ai-assistant-dock.js`：0 处冗长提示。
   - `settings-muse.js`：16 处（含三语对应项）引导说明偏长（如 `pickDesc`、`noExtHint`、`loginDescIdle`、`loginDescWaiting`、`shortcutHint`、`removeDesc`）。
4. **跨模块契约与工程配置 — WARN**
   - 新增 IPC `ext:update-policy` / `ext:set-enabled` / `ext:open-details` 与 `src/preload.js` 1-to-1 对齐；`ext:commands-get-all` 已镜像挂载至 SW。
   - `package.json` 漏配：
     - `scripts.lint:syntax` 缺少 `src/main/ai-assistant-dock.js`
     - `scripts.test` 缺少 `tests/muse-multi-assistant.test.js`（以及既有 `tests/ext-store-qa.test.js`、`tests/mv3-compat.test.js`）

---

## 4. 双端冒烟测试可行性与执行结论

- **当前环境无法直接完成真实 GUI 双端冒烟测试**，原因如下：
  1. 主仓库 `node_modules/` 中**未安装 `electron` 与 `playwright-core`**（`scripts/win-e2e-smoke.js` 依赖 `playwright-core` 的 `_electron.launch`）。
  2. 当前执行机为 **macOS**，无法直接运行 Windows 原生 `Panvo.exe` 或 `scripts/run-win-test.bat`。
  3. 当前沙盒限制回环端口监听（`127.0.0.1 EPERM`），`tests/main-boot.test.js` 主进程无头启动冒烟已通过，但真实本地 Gateway 端口通信需在本机非沙盒终端验证。
- **可行执行路径**：
  - **macOS 本地冒烟**：在主仓库执行 `npm install`（补齐 `electron` 与 `playwright-core`）后运行 `npm run test:e2e`，或直接以 `dist/Panvo.app` 做人工/Playwright 冒烟。
  - **Windows 云端 CI / 实机冒烟**：提交代码并推送后触发 `.github/workflows/win-e2e.yml`（`windows-latest`），或在核显 Windows 实机双击/运行 `scripts/run-win-test.bat` 指向打包后的 `Panvo.exe`。

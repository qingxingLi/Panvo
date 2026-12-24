# Panvo 工程红线与强制门禁 (`AI_RULES.md`)

> 本文件由 `scripts/check-standards.js` 与 `scripts/check-i18n.js` 机械执行，并接入 `.github/workflows/ci.yml` 与 `release.yml` 的 `npm run check` 门禁。任何修改触及以下红线文件时，必须通过对应不变量检查与回归测试，禁止口头承诺或绕过。涉及 UI 视觉、组件复用、动效与交互范式的新增或重构，统一遵循根目录 `DESIGN.md`（Panvo UI 设计规范 V2.0）。

## 1. 强制红线清单

| Rule ID | 强制规则 | 受保护路径 | 绑定测试 / 门禁 |
| :--- | :--- | :--- | :--- |
| **R-UI-01** | **设置行单行规范**：`.setrow` 内禁止新增 `<small>` 小字备注，禁止把多段说明塞进左侧标签导致挤压竖排；状态或提示通过紧凑标签、占位符或二级页承接。 | `src/renderer/settings-view.js`<br>`src/renderer/settings-actions.js` | `scripts/check-standards.js`<br>`scripts/smoke-visual.js` |
| **R-MAC-01** | **Electron 45 macOS 窗口圆角护栏**：所有无边框/自绘顶栏独立窗口（AI 助理小窗、插件侧边面板）必须显式调用 `setBorderRadius(14)` 并在 resize/show 周期保持生效，禁止移除或归零。 | `src/main/ai-assistant-dock.js`<br>`src/main/ext-side-panel.js` | `scripts/check-standards.js`<br>`scripts/smoke-visual.js` (`inspectBottomCorners`) |
| **R-MV3-01** | **MV3 插件冷启动与 Tab 绑定护栏**：`chrome.tabs.query` 必须优先返回真实可见网页 Tab，仅在无真实 Tab 时回退 `PANVO_FALLBACK_TAB_ID`，并保持 `ext:tabs-query` 同步兜底，防止冷启动报 `The panel has no tab` 或消息无法发送。 | `src/mv3-compat-preload.js`<br>`src/main/ext-side-panel.js` | `tests/mv3-compat.test.js`<br>`tests/muse-multi-assistant.test.js` |
| **R-I18N-01** | **i18n 键名优先与四项基线**：新 UI 文案一律走 `t('key')` 或 `data-i18n*` 并写入 `src/locales/*.json`（禁止依赖 DOM 正则兜底）；支持 `'system'` 跟随系统语言与无重启即时刷新；复数/日期/数字走 `Intl`；样式兼容长词与 `dir="rtl"` 镜像。 | `src/locales/*.json`<br>`src/shared/i18n-core.js`<br>`src/renderer/i18n.js`<br>`src/styles/i18n-layout.css` | `scripts/check-i18n.js`<br>`tests/i18n-core.test.js` |
| **R-BRAND-01** | **品牌命名清洁**：源码、脚本与测试中禁止出现已废弃的历史助理代称。 | `src/**`, `scripts/**`, `tests/**` | `scripts/check-standards.js` |
| **R-SYNTAX-01** | **全量语法覆盖**：`src/` 下新增的任何 `.js` 文件必须同步加入 `package.json` 的 `lint:syntax`，杜绝漏检。 | `src/**/*.js`, `package.json` | `scripts/check-standards.js`<br>`npm run lint:syntax` |
| **R-TEST-01** | **Node 20 异步超时测试事件循环保活**：任何调用 `withCmdTimeout`、`capturePageSnapshot`、`captureAxSnapshot` 或使用 `new Promise(() => {})` 等待 `.unref()` 定时器的测试文件，必须引入并使用 `tests/_test-helpers.js` 的 `withNodeKeepAlive()`，避免 Node 20 事件循环提前排空导致用例被 `cancelled`。 | `tests/_test-helpers.js`<br>`tests/**/*.test.js` | `scripts/check-standards.js`<br>`npm test` |
| **R-ID-01** | **禁止返回伪造 `tabId` / `winId` 伪装成功**：扩展与窗口创建/查询接口严禁使用 `Date.now()`、`Math.random()` 或 `-1` 伪造 `tab.id` / `winId` 返回 `{ ok: true }`；无法拿到真实 `webContents.id` 时必须明确返回 `{ ok: false, error }`。 | `src/main.js`<br>`src/main/ipc-extensions.js` | `scripts/check-standards.js`<br>`tests/muse-multi-assistant.test.js` |
| **R-SEC-01** | **API Key 零明文与零日志泄露**：内置 AI 助理的 API Key 必须通过 Electron `safeStorage` 加密存储，禁止明文写入磁盘、禁止进入控制台/文件日志、禁止出现在审计日志或截图上下文中，返回给渲染层时仅允许脱敏状态（`hasKey` / `keyHint`）。 | `src/main/agent-providers.js`<br>`src/main/panvo-agent.js` | `scripts/check-standards.js`<br>`tests/panvo-agent.test.js` |
| **R-AGENT-01** | **内置 AI 助理工具权限不可绕过**：内置 AI 助理所有浏览器工具调用必须经由 `mcpManager.handleToolCall`，严格复用 `allow`/`ask`/`off` 三态权限分级与确认弹窗，禁止直接调用 `chrome.debugger`、禁止注入个人窗口脚本、禁止绕过 `eval` 确认弹窗。 | `src/main/panvo-agent.js` | `scripts/check-standards.js`<br>`tests/panvo-agent.test.js` |

## 2. 发布前必过门禁（不可跳过）

1. **静态与规范门禁**：`npm run check`（依次执行 `lint:syntax`、`check-standards.js`、`check-i18n.js`），CI（Linux + Windows 双平台矩阵）与 Release 工作流红灯直接阻断合入与打包。
2. **单元测试全绿**：`npm test` 必须 100% 通过。
3. **视觉冒烟与像素 Diff 留痕**：涉及 UI、窗口外壳、设置页或语言布局改动时，运行 `npm run smoke:visual`，在 `artifacts/smoke-runs/<timestamp>/` 留下截图、像素 Diff 图与圆角检测报告（确认改动符合预期后，通过 `npm run smoke:visual:update` 更新基线）。
4. **验证先行**：未实际运行命令并核对输出前，禁止宣称修复完成、测试通过或门禁通过；未经用户明确确认，禁止执行 `codesign`、`git push`、`git tag` 或发版。

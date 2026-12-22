# Panvo 多线并行研发指南（TEAM_GUIDE）

本文档是 6 条专职开发线与统筹终审共同遵守的协作基线。每次新开专职对话，先读本文件和自己对应分线的手册（`docs/tracks/<track>.md`）。

## 1. 六条专职线与文件归属（严禁越界修改）

| 专职线 | 隔离目录 | 分支 | 允许修改的文件范围 | 分线手册 |
| :--- | :--- | :--- | :--- | :--- |
| **MCP 线** | `.worktrees/mcp` | `track/mcp` | `src/main/mcp*.js`、`src/main/ext-mcp-bridge.js`、`src/main/local-cmd.js`、`tests/mcp.test.js` | `docs/tracks/mcp.md` |
| **个人 AI 助理线** | `.worktrees/muse` | `track/muse` | `src/main/muse-*.js`、`src/renderer/ai-*.js`、`src/renderer/settings-muse.js`、`muse-panvo-mod/` | `docs/tracks/muse.md` |
| **窗口线** | `.worktrees/window` | `track/window` | `src/main/windows.js`、`src/main/ipc-windows.js`、`src/main/win-tray.js`、`src/renderer/windows.js` | `docs/tracks/window.md` |
| **UI 线** | `.worktrees/ui` | `track/ui` | `src/index.html`、`src/styles/*`、`src/renderer/window-pop.js`、`desktop.js`、`launchpad.js`、`widgets.js`、`settings-view.js`、`theme-wallpaper.js` | `docs/tracks/ui.md` |
| **性能线** | `.worktrees/perf` | `track/perf` | `src/main/win-fit.js`、`src/main/sessions.js`、`src/main/store.js`、`src/main/downloads.js`、`src/main.js`（启动与休眠参数） | `docs/tracks/perf.md` |
| **总测线** | `.worktrees/qa` | `track/qa` | 只读验收、复现记录、`tests/*.test.js`（不直接修改 `src/` 业务代码） | `docs/tracks/qa.md` |
| **宣发线** | `.worktrees/promo` | `track/promo` | `README*.md`、`CHANGELOG.md`、`promo-assets/`、`scripts/render-panvo-*` | `docs/tracks/promo.md` |

## 2. 四大共享契约（只增不删，禁私改语义）

以下契约跨越多条线，任何专职线不得擅自重命名、删除或改变旧字段含义；确需调整时，在交接单中写出接口需求，由统筹在 `main` 统一落地：

1. `ctx` 共享上下文导出的方法与字段（`src/main.js`、`store.js`、`windows.js`、`win-fit.js`、`muse-drawer.js`）。
2. `src/preload.js` 暴露给渲染层的 `window.api` 方法签名。
3. `sendState()` 推送给渲染层的窗口状态对象结构（尤其是 `aiManaged`、`autoMode`、`profileId`、`pref`）。
4. `store` 持久化数据结构（`settings`、`sitePrefs`、`profiles`、旧容器名 `persist:cayo_prof_*` 与 `persist:cayo_ai_agent` 必须保留兼容，禁止改名导致登录态丢失）。

## 3. 提交前自检门禁（所有开发线必跑）

在各自的 `.worktrees/<track>` 目录下运行（macOS 需加 Homebrew `PATH`）：

```bash
PATH="/opt/homebrew/bin:$PATH" npm run lint:syntax
PATH="/opt/homebrew/bin:$PATH" node --test tests/renderer.test.js tests/ai-drawer.test.js tests/core.test.js
```

涉及 MCP 改动时额外跑：

```bash
PATH="/opt/homebrew/bin:$PATH" node --test tests/mcp.test.js
```

### 3.1 代码规范与大变更合入卡点（自检 & 终审必查，不达标直接打回返工）

所有功能迭代、大变更与版本更新在提交前必须自检以下 4 条硬性红线，统筹合入与封版前会逐项复审，不合格直接打回原轨道返工：

1. **大文件体积控制**：严禁继续向已超 1,000 行的存量文件（如 `muse-drawer.js`、`local-cmd.js`、`settings-actions.js`、`launchpad.js`）大块堆砌新逻辑；新增功能优先在本轨道权限范围内拆分独立模块，单文件新增代码保持精简高内聚。
2. **三语多语言适配（`zh-CN` / `zh-TW` / `en`）**：所有新增用户可见文案、按钮、占位符、tooltip、toast 及内嵌 HTML 引导页必须走多语言体系（`src/renderer/i18n.js` 同步补齐 `UI_DICT_EN` 与 `UI_DICT_TW`，或对应模块三语表），严禁硬编码简体中文。
3. **界面克制，禁止冗长小字备注**：按钮与标题自解释，禁止堆砌多句解释性副标、长段落说明或多余的灰字小号备注（`hint` / `tip` / `desc`）；确需提示时控制在一行极短句内。
4. **跨模块契约与配置一致性**：端口（如 MCP 默认端口 `19527`）、IPC 通道名、`preload` 方法签名、分类名称及术语（统一 `Muse`）必须与上游真实定义一致，严禁手写猜测值或残留旧名称。

## 4. 禁区与双端底线

- **禁止操作**：严禁专职线修改主仓库根目录或其他 `.worktrees/`；严禁执行 `git push`、`git tag`、发 Release、`codesign` 或公证。
- **双端一致**：快捷键展示、路径分隔符、托盘关闭行为、窗口动画均需同时兼顾 `darwin` 与 `win32`；Windows 下禁用 `enable-zero-copy`。
- **术语与规范**：所有代码、注释、文档与提交信息中的内置助理统一称 **`Muse`**，禁止出现旧称呼。
- **集成冲突（A+B 故障）处理**：若两条线各自单测通过、合并后出现联动问题，总测线只提供复现步骤与日志，由统筹在 `main` 上同时看两边代码一次性修复并补一条跨模块回归单测，再让各线 `git rebase main` 同步最新基线。

## 5. 提交即交接规范（无需逐条复制传话）

每完成一轮任务并通过自检门禁后，直接在各自 `track/*` 分支提交一个可用 commit（严禁提交改到一半的半成品）。统筹会一次性扫描所有 `track/*` 分支的提交与 diff 统一终审合入。

Commit message 直接按以下格式填写：

```text
<type>(<track>): <简短标题>

Changes: <1–3 句核心改动摘要>
Tests: <lint:syntax / 相关单测通过情况>
Risk/Need: <无，或注明跨模块影响、共享契约接口需求>
```

- **非代码信息**：测试总工的缺陷报告或跨线接口需求可直接写进 commit message（如 `Need: ...`）或提交到自己分支的记录文件中。
- **批量汇总触发**：你只需在统筹对话说一句「扫描一下所有 `track/*` 分支，审完按顺序合入」，无需逐个复制粘贴交接单。

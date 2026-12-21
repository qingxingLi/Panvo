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

## 4. 禁区与双端底线

- **禁止操作**：严禁专职线修改主仓库根目录或其他 `.worktrees/`；严禁执行 `git push`、`git tag`、发 Release、`codesign` 或公证。
- **双端一致**：快捷键展示、路径分隔符、托盘关闭行为、窗口动画均需同时兼顾 `darwin` 与 `win32`；Windows 下禁用 `enable-zero-copy`。
- **术语与规范**：所有代码、注释、文档与提交信息中的内置助理统一称 **`Muse`**，禁止出现旧称呼。
- **集成冲突（A+B 故障）处理**：若两条线各自单测通过、合并后出现联动问题，总测线只提供复现步骤与日志，由统筹在 `main` 上同时看两边代码一次性修复并补一条跨模块回归单测，再让各线 `git rebase main` 同步最新基线。

## 5. 交接单模板（完成后输出给统筹终审）

```text
分支 / Commit：track/<name> @ <short-sha>
改动文件清单：<列出改动文件>
核心变更摘要：<1–3 句>
自测结果：<lint:syntax / 相关单测通过情况>
跨模块影响与风险：<是否涉及共享契约、是否需要其他线联动>
```

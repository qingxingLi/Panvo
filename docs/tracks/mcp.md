# MCP 线踩坑与经验手册

归属目录：`.worktrees/mcp` ｜ 分支：`track/mcp`
允许修改：`src/main/mcp*.js`、`src/main/ext-mcp-bridge.js`、`src/main/local-cmd.js`、`tests/mcp.test.js`

## 踩过的坑（必避）

1. **空白页 / 未提交页面附加 CDP 会挂起或崩溃**：在 `about:blank` 或未加载完成的页面上直接调 `wc.debugger.attach()` 容易挂死；必须先做状态与超时保护，并保证异常路径释放调试器。
2. **`mcp.test.js` 残留 HTTP 服务句柄导致 CI 挂起**：测试结束后必须显式 `server.close()` 清理所有监听句柄，否则 Node 测试进程不会退出（GitHub Actions 会一直卡到超时）。
3. **CDP 输入绕过必须区分 `mouseWheel` 与点击/输入**：`ext-mcp-bridge.js` 调 `withAiCdpInputBypass` 时，仅当 `Input.dispatchMouseEvent` 且 `commandParams.type === 'mouseWheel'` 才允许 `allowWheel: true`；其他点击/键盘操作必须保持 `wheelActive = false`，防止 AI 操作期间误放行人类滚轮。
4. **Windows 下 `npm test` 通配符报错**：Windows CMD/PowerShell 不会展开 `tests/*.test.js`，新增测试文件必须显式写进 `package.json` 的测试脚本列表。
5. **跨站/本地回环命令安全边界**：`local-cmd.js` 的控制路由要校验来源（initiator）和会话 token，`/settings/*` 类写接口必须严格校验 URL scheme（仅允许 `http/https`）。

## 成功经验（复用）

- **批处理与缓存优先**：通过 `browser_batch` 合并多步交互，配合快照缓存与遮挡检测减少往返延迟和无效点击。
- **独立 `AI_PARTITION` 与 `humanTakeover` 尊重原则**：`setAiWindowMode` 不得强行覆盖用户正在执行的 `humanTakeover` 状态；接管时主动 detach debugger，交回控制权时再恢复。
- **单测隔离**：模拟 `electron` 与 loopback HTTP 服务时加超时保护，避免 CI 偶发挂起。

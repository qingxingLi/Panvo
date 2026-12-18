# Changelog

All notable changes to **Panvo** will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/).

## [1.0.0] - 2026-12-17

### Added
- **V1.0 正式版本发布**：统一应用版本号为 `V1.0`（`1.0.0`），并同步至 `package.json`、设置-关于及 macOS `Info.plist`。
- **GitHub 版本检查与自动更新提示**：
  - 支持从 GitHub Releases（及 Tag 回退）读取最新版本号与更新日志。
  - 支持启动后自动检查与定时静默检测，发现新版本时通过应用内浮窗提示并支持「前往下载」「忽略此版本」「稍后提醒」。
  - 在 **设置 → 关于** 中支持手动检查更新、开关自动检查、以及自定义 GitHub 更新源（`owner/repo`）。
- **结构化运行日志与脱敏日志导出**：
  - 新增主进程与渲染进程异常捕获及按天轮转的本地日志文件（自动保留最近 7 份）。
  - 在 **设置 → 关于** 中新增「导出日志数据…」功能，一键导出 JSON / 纯文本诊断报告，并自动对 Token、密码、Cookie 与本机用户名路径脱敏。
- **Web OS 桌面式浏览体验**：桌面网格图标、小组件、工作区、程序坞（Dock）、多标签网页窗口、无痕模式、隐私空间与自定义图标。
- **AI 协同与 MCP 连接器**：内置独立 AI 隔离容器、画中画协同窗口、登录页隐私锁与人工接管流程。
- **开源仓库配套文档**：补充 `LICENSE`、`CONTRIBUTING.md`、`SECURITY.md`、Issue / PR 模板与更新后的 `README.md`。

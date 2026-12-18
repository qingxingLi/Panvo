<div align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="./src/app-icon-dark.png">
    <source media="(prefers-color-scheme: light)" srcset="./src/app-icon-light.png">
    <img alt="Panvo Logo" src="./src/app-icon-light.png" width="116" />
  </picture>

  <h1>Panvo</h1>

  <p>
    <strong>以 Chrome 内核为核心、桌面为表达方式的 macOS Web OS 浏览器 —— 融合空间化桌面、原生级多任务与内置本地 AI MCP 协同引擎。</strong>
  </p>

  <p>
    <code>V1.0 (1.0.0)</code> ·
    <code>macOS 13+ (Apple Silicon & Intel)</code> ·
    <code>Electron 45</code> ·
    <code>内置 MCP 服务</code> ·
    <code>MIT 开源协议</code>
  </p>

  <p>
    <a href="./README.md">English</a> ·
    <strong>简体中文</strong> ·
    <a href="./README.zh-TW.md">繁體中文</a>
  </p>

  <p>
    <a href="#为什么选择-panvo">为什么选择 Panvo</a> ·
    <a href="#核心特性">核心特性</a> ·
    <a href="#ai-协同与本地-mcp-服务">AI 协同与 MCP</a> ·
    <a href="#快速开始">快速开始</a> ·
    <a href="#常用快捷键">快捷键</a> ·
    <a href="#项目架构">项目架构</a> ·
    <a href="./CHANGELOG.md">更新日志</a>
  </p>

  <br />

  <img src="./build/panvo.webp" alt="Panvo macOS Web OS 桌面主界面" width="960" />
</div>

---

## 为什么选择 Panvo？

现代工作早已迁移到各种 Web 应用中，但传统浏览器依然把所有网页塞在顶部一排挤成小点的标签页里。**Panvo** 将浏览器重构为轻量级 **macOS Web OS 桌面**：底层保留完整的 Chromium 渲染与扩展能力，表层提供空间化桌面图标、文件夹、实时小组件、程序坞（Dock）与独立隔离容器，并内置零外部依赖的本地 **MCP（Model Context Protocol）** 服务，让你与 AI Agent 在同一台浏览器里并发协作，既不抢鼠标焦点，也不泄露账号隐私。

| 维度 | 传统浏览器 | Panvo |
| :--- | :--- | :--- |
| **工作空间形态** | 顶部一维标签页堆积 | 空间化桌面网格、文件夹、工作区、启动台与程序坞（Dock） |
| **信息感知** | 空白新标签页 | 桌面实时小组件（时钟日历、天气、系统监控、媒体控制、待办） |
| **AI 浏览器自动化** | 外部插件抢占焦点与鼠标 | 内置本地 MCP 服务 + 独立 AI 隔离容器 + 右上角画中画实时监督 |
| **登录安全机制** | 与用户共享 Cookie、密码输入暴露 | 自动识别登录框，触发**隐私锁**与一键**人工接管** |
| **隐私与数据存储** | 默认绑定云端账号 | 100% 本地优先，macOS 钥匙串（`safeStorage`）加密，零遥测 |
| **故障排查** | 手动翻控制台复制报错 | 按天轮转结构化日志 + 一键导出自动脱敏诊断报告 |

---

## 核心特性

### 空间化 Web OS 桌面
- **桌面网格与文件夹**：将常用网站直接固定到桌面，支持自由拖拽、多选抖动编辑模式、图标合并为文件夹与一键自动整理排序。
- **自定义程序坞与启动台**：在悬浮程序坞（Dock）中固定高频工具并实时显示未读角标，通过启动台（Launchpad）快速检索所有书签与已打开窗口。
- **原生质感桌面小组件**：内置时钟与日历、实时天气、macOS 系统监控（CPU / 内存 / 磁盘 / 网络 / 电池）、媒体播放控制与待办事项。
- **动态壁纸与深浅色主题**：自动跟随 macOS 深浅色外观切换，内置精选主题壁纸、Bing 每日壁纸及自定义本地壁纸。

### 高性能 Chromium 多窗口浏览
- **多窗口与多标签协同**：支持独立应用窗口与多标签组窗口、快捷分屏贴靠、专注模式（Focus Mode）、画中画及内存隔离的无痕窗口。
- **智能标签休眠**：根据本机内存档位与 GPU/内存压力动态休眠后台闲置标签，同时自动豁免正在播放音频及用户白名单站点。
- **Chrome 扩展与站点增强**：支持加载 Chrome 扩展程序，并提供站点级广告拦截、解除复制限制、暗黑适配与视频增强开关。
- **自定义站点图标**：自动抓取高清 Favicon，或直接在内置字符/矢量图标库中为任意网站定制专属桌面图标。

### 本地优先与隐私安全
- **无云端账号依赖**：所有书签、历史记录、工作区配置与容器数据均保存在本机目录。
- **macOS 钥匙串级加密**：保存的网站密码通过 Electron `safeStorage` 加密存储，并支持与 macOS 系统钥匙串协同导入。
- **隐私空间与多容器隔离**：支持为私密书签设置访问密码或 Touch ID 解锁，支持创建独立 Cookie 与存储空间的多账号隔离容器。
- **智能代理与内网兼容**：支持系统代理 / 自定义代理 / 智能 PAC 分流规则，并针对局域网路由器与 NAS 提供平滑的证书信任机制。

### 自动检查更新与脱敏日志诊断
- **基于 GitHub Releases 的更新检查**：启动后自动静默检测 GitHub 最新版本，发现新版本时弹出轻量浮窗卡片，支持 **「前往下载」「忽略此版本」「稍后提醒」**，亦可在 **设置 → 关于** 手动检查或自定义更新源。
- **一键导出脱敏诊断日志**：内置按天轮转的结构化日志系统（捕获主进程与渲染进程异常），可在 **设置 → 关于 → 导出日志数据…** 一键保存 `.json` 诊断报告或 `.log` 纯文本日志；导出时自动剔除浏览历史与密码，并对 Bearer Token、密码、Cookie、私钥及本机 `/Users/<用户名>/` 路径脱敏。

---

## AI 协同与本地 MCP 服务

Panvo 内置零第三方依赖的本地 MCP 服务器（默认监听 `127.0.0.1:19527/mcp`），可让 Claude Desktop、Cursor、Gemini CLI 等 AI 客户端直接操控独立隔离容器（`persist:cayo_ai_agent`）：

- **真正的人机并发**：基于 Electron 原生 Chrome DevTools Protocol（CDP 1.3）派发真实 `isTrusted` 鼠标与键盘事件，全程不移动系统光标、不抢占你当前窗口焦点。
- **画中画透明监督**：AI 窗口默认以右上角画中画小窗运行，你可以随时观察 AI 的每一步操作，或一键展开接管。
- **登录隐私锁与人工接管**：当页面出现密码/登录表单，或 AI 主动调用 `browser_request_human_takeover` 时，Panvo 会立即弹出提醒并开启**隐私锁**（禁止 AI 截屏、读取 DOM 或注入输入），待你完成登录/验证码并点击 **「已完成，交还 AI」** 后自动恢复协作。

<p align="center">
  <img src="./build/panvo-ai.webp" alt="Panvo AI 协同与 MCP 画中画窗口" width="960" />
</p>

<details>
<summary><strong>展开查看内置的 15 个 MCP 工具</strong></summary>

| 工具名称 | 功能说明 |
| :--- | :--- |
| `browser_list_windows` | 列出当前所有 AI 隔离容器窗口 |
| `browser_open` | 在独立 AI 容器中打开指定网址（默认复用现有 AI 窗口） |
| `browser_set_window_mode` | 切换右上角画中画（`pip`）与正常展开模式（`normal`） |
| `browser_navigate` | 跳转新网址、后退、前进或刷新页面 |
| `browser_close` | 关闭指定 AI 窗口 |
| `browser_snapshot` | 获取带短引用（`e1`、`e2`…）的交互元素快照与页面可读文本 |
| `browser_click` | 通过引用、CSS 选择器或坐标派发原生 CDP 点击 |
| `browser_type` | 通过原生 CDP 输入中英文文本（兼容 React/Vue 受控表单） |
| `browser_press_key` | 发送键盘按键与组合修饰键 |
| `browser_scroll` | 滚动页面或将指定元素滚动至视口 |
| `browser_wait` | 等待指定时长、选择器出现或文本渲染 |
| `browser_screenshot` | 截取窗口 JPEG/PNG 画面（后台窗口同样可用） |
| `browser_get_console_logs` | 获取 AI 窗口的浏览器控制台日志 |
| `browser_eval` | 在页面上下文执行 JavaScript 表达式 |
| `browser_request_human_takeover` | 开启隐私锁并请求人工协助（登录、2FA、验证码等） |

</details>

### 接入 MCP 客户端（Stdio Bridge）

在 Panvo **设置 → AI 协同** 中开启服务并复制 Bearer Token，然后在你的 MCP 客户端配置中添加自带的零依赖桥接脚本：

```json
{
  "mcpServers": {
    "panvo": {
      "command": "node",
      "args": [
        "/path/to/panvo/src/main/panvo-mcp-bridge.js",
        "--port", "19527",
        "--token", "你的_PANVO_MCP_TOKEN"
      ]
    }
  }
}
```

---

## 快速开始

### 环境要求
- **macOS 13 及以上**（支持 Apple Silicon 与 Intel）
- **Node.js >= 20.0.0**

### 从源码构建与运行

```bash
# 1. 克隆仓库
git clone https://github.com/qingxingLi/panvo
cd panvo

# 2. 运行全量语法检查与单元测试
npm run lint:syntax
npm test

# 3. 构建 macOS 应用包（生成 dist/Panvo.app）
npm run build:app

# 4. 增量同步源码并签名（自动识别 Developer ID / 本地开发证书 / ad-hoc）
npm run sign:dev
```

> **开发提示**：如本地工作区的 `node_modules/electron-chrome-extensions` 包含兼容补丁，请勿直接覆盖重装 `node_modules`。更多规范请参阅 [CONTRIBUTING.md](./CONTRIBUTING.md)。

---

## 常用快捷键

| 快捷键 | 功能 |
| :--- | :--- |
| `⌘ K` | 打开全局搜索与快捷命令面板 |
| `⌘ L` | 聚焦当前网页窗口地址栏 |
| `⌘ D` | 收藏当前网页为书签 |
| `⇧ ⌘ F` | 切换专注模式 |
| `⇧ ⌘ T` | 恢复刚关闭的标签页 |
| `⇧ ⌘ W` | 关闭所有已打开窗口 |
| `⌘ 1` – `⌘ 9` | 按序号快速切换窗口 |
| `⌃ ⌥ ←` / `→` / `↑` / `↓` | 窗口左分屏 / 右分屏 / 铺满 / 还原 |
| `⇧ ⌘ R` | 强制刷新桌面外壳 |

---

## 项目架构

```text
panvo/
├── src/
│   ├── main.js                   # Electron 主进程：窗口、会话、权限与数据持久化
│   ├── preload.js                # 上下文隔离的安全 IPC 桥接层
│   ├── main/
│   │   ├── mcp.js                # 本地 MCP HTTP 服务与 CDP 1.3 自动化引擎
│   │   ├── panvo-mcp-bridge.js   # 零依赖 Stdio MCP 桥接脚本
│   │   ├── updater.js            # GitHub Releases 版本检查与自动更新提示
│   │   ├── logger.js             # 按天轮转结构化日志与脱敏诊断导出器
│   │   ├── bookmarks-io.js       # Netscape 书签导入导出与智能 PAC 生成
│   │   └── utils.js              # URL 标准化与 HTML 安全净化工具
│   ├── shared/
│   │   └── site-key.js           # 规范域名与多子域应用识别器
│   └── renderer/
│       ├── core.js               # 核心状态管理、图标与渲染基础库
│       ├── desktop.js            # 空间化桌面网格、文件夹与拖拽引擎
│       ├── windows.js            # 多标签网页窗口框架与分屏管理
│       ├── widgets.js            # 时钟、天气、系统监控、媒体与待办小组件
│       ├── launchpad.js          # 全屏启动台与书签检索
│       ├── system-apps.js        # 系统设置（含关于/更新/日志）、历史、下载与商店
│       └── app.js                # 启动引导、右键菜单、浮窗通知与 MCP/更新响应
├── scripts/
│   ├── build-app.js              # macOS .app 打包与 Info.plist 构建脚本
│   └── sign-dev.sh               # 增量同步版本号与分层签名脚本
├── tests/
│   └── unit.test.js              # Node 原生单元测试套件
└── build/                        # macOS 浅色/深色应用图标资源
```

---

## 更新源配置与日志反馈

- **更新源**：默认读取 `package.json` 中的 `qingxingLi/panvo`，也可随时在 **设置 → 关于 → GitHub 更新源** 中自定义为任意 `owner/repo` 仓库。
- **提交问题反馈**：如遇异常，请前往 **设置 → 关于 → 导出日志数据…** 导出已脱敏的 `.json` 或 `.log` 诊断文件，并在 [Panvo 仓库](https://github.com/qingxingLi/panvo) 的 Issues 中附带上传。

---

## 参与贡献、安全与开源协议

- **参与贡献**：欢迎提交 Issue 与 Pull Request，请先阅读 [CONTRIBUTING.md](./CONTRIBUTING.md)。
- **安全政策**：如发现安全漏洞，请按照 [SECURITY.md](./SECURITY.md) 指引进行私密披露。
- **更新日志**：各版本变更详情见 [CHANGELOG.md](./CHANGELOG.md)。
- **开源协议**：本项目基于 [MIT License](./LICENSE) 开源。

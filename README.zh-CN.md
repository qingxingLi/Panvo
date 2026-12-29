<div align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="./src/app-icon-dark.png">
    <source media="(prefers-color-scheme: light)" srcset="./src/app-icon-light.png">
    <img alt="Panvo Logo" src="./src/app-icon-light.png" width="116" />
  </picture>

  <h1>Panvo</h1>

  <p>
    <strong>跨平台 Chromium 桌面级 Web OS 浏览器 —— 融合空间桌面、多窗口工作区、内置 Muse AI 助理与本地 MCP 隔离协同。</strong>
  </p>

  <p>
    <a href="#下载与安装macos--windows"><strong>⬇ 下载最新版本安装包（macOS / Windows）</strong></a>
  </p>

  <p>
    <code>macOS 13+ &amp; Windows x64/arm64</code> ·
    <code>内置 Muse 助理 &amp; 本地 MCP</code> ·
    <code>非商业使用协议（禁止商用）</code>
  </p>

  <p>
    <a href="./README.md">English</a> ·
    <strong>简体中文</strong>
  </p>

  <p>
    <a href="#下载与安装macos--windows">下载安装</a> ·
    <a href="#为什么做-panvo">设计理念</a> ·
    <a href="#核心功能">核心功能</a> ·
    <a href="#ai-协同与本地-mcp-服务">AI 与 MCP</a> ·
    <a href="#从源码构建">源码构建</a> ·
    <a href="#项目架构">项目架构</a> ·
    <a href="./CHANGELOG.md">更新日志</a>
  </p>

  <br />

  <img src="./build/panvo.webp" alt="Panvo macOS 桌面级浏览器界面" width="960" />
</div>

---

## 下载与安装（macOS / Windows）

### macOS（Apple Silicon，macOS 13+）

1. 前往 [Panvo GitHub 仓库](https://github.com/qingxingLi/panvo) 的 **Releases** 页面，下载 **`Panvo-*-arm64.dmg`** 以及配套校验文件 **`Panvo-*-arm64.dmg.sha256`**。
2. *（可选）* 挂载前校验安装包完整性：
   ```bash
   shasum -a 256 -c Panvo-*-arm64.dmg.sha256
   ```
3. 双击打开 `.dmg` 镜像，将 **Panvo.app** 拖入 `/Applications`（应用程序）文件夹。

### Windows（x64 / arm64）

1. 前往 [Panvo GitHub 仓库](https://github.com/qingxingLi/panvo) 的 **Releases** 页面，下载安装版（**`Panvo-Setup-*-win-x64.exe`** / **`arm64`**）或免安装便携包（**`.zip`**）及对应 `.sha256` 校验文件。
2. 运行安装程序（或解压便携包）即可启动 **Panvo**。*（首次运行如遇 Windows SmartScreen 未签名提示，点击 **更多信息 → 仍要运行** 即可。）*

> **平台能力差异说明（语音识别 STT）**：macOS 内置原生 `SFSpeechRecognizer` helper，支持低延迟流式增量转写、实时音量电平检测与 `AVAudioEngine` 热保活；Windows 端系统级兜底使用 `System.Speech`（基于 `RecognizeAsync` 的 SAPI 5 桌面听写引擎），在识别准确度、首字延迟和实时流式粒度上仍弱于 macOS。Windows 用户如需接近 macOS 的语音助手体验，建议在 AI 设置中配置云端语音 Key（如 OpenAI / Fish），Panvo 会自动优先走云端 STT。

### 首次打开说明（无苹果开发者证书）

> **重要提示**：Panvo 为个人维护的非商业免费项目（源码可见），目前**没有购买苹果开发者证书（Apple Developer ID），也未经过苹果公证（Notarization）**。将应用拖入「应用程序」后首次双击，macOS Gatekeeper 会弹出 **“无法验证开发者”** 或 **“Panvo.app 已损坏，无法打开，你应该将它移到废纸篓”** —— 这是未签名 / 临时签名应用的正常系统拦截，**并非安装包损坏**。

完成拖入 `/Applications` 后，只需按以下任一方式操作一次即可永久正常打开：

- **方式一：终端一行命令（推荐，兼容 macOS 13 / 14 / 15+，可彻底解决「已损坏」提示）**
  打开系统自带的「终端（Terminal）」，粘贴并回车运行：
  ```bash
  xattr -cr /Applications/Panvo.app
  open /Applications/Panvo.app
  ```
- **方式二：系统设置放行（纯图形界面操作）**
  1. 先双击尝试打开 `/Applications/Panvo.app`，看到拦截弹窗后点击 **完成 / 取消**（注意不要点「移到废纸篓」）。
  2. 打开 **系统设置 → 隐私与安全性**，滑到底部「安全性」区域，找到 *“已阻止使用 Panvo.app”* 并点击 **仍要打开**。
  3. 验证触控 ID 或开机密码后，在弹窗中点击 **打开** 即可。
  *（macOS 13–14 也可在 `/Applications` 中右键 `Panvo.app` → 点击「打开」→ 再次点击「打开」。）*

> **Intel 芯片 Mac**：当前预编译 DMG 为 Apple Silicon（`arm64`）版本；Intel 用户可按下方 [从源码构建](#从源码构建) 本地打包。
>
> **项目更名说明**：Panvo 早期内部开发代号为 **Cayo**。为保证老用户本机配置、会话 Cookie 与存储分区平滑兼容，部分底层内部标识（如存储分区名、内置壁纸文件名等）保留了 `cayo` 前缀。

---

## 为什么做 Panvo？

现代高频工作几乎都发生在网页应用里，但传统浏览器仍把所有内容塞进顶部的细长标签栏。**Panvo** 将浏览器重塑为 **macOS 上的轻量 Web OS 桌面** —— 以 Chromium 为内核，提供空间桌面网格、小组件、可定制程序坞、多账号隔离容器，以及内置的本地 **Model Context Protocol (MCP)** 服务，让 AI 助手在独立隔离会话中操作网页，不抢占你的系统鼠标与窗口焦点。

| 维度 | 传统浏览器 | Panvo |
| :--- | :--- | :--- |
| **工作区形态** | 单层细长标签栏 | 空间桌面网格、图标文件夹、工作区套件、启动台与程序坞 |
| **常驻信息** | 空白新标签页 | 桌面小组件（时钟日程、实时天气、系统监控、媒体控播、待办） |
| **AI 网页协同** | 外部脚本抢占鼠标与前台焦点 | 内置本地 MCP 服务 + 独立 AI 隔离容器 + 右上角画中画预览 |
| **AI 登录安全** | 共享个人 Cookie，输入过程暴露 | 自动识别登录/验证码，触发 **隐私锁定** 与一键人工接管 |
| **数据存储** | 默认绑定云账号同步 | 本地存储于 `~/Library/Application Support/Panvo`；密码经 macOS `safeStorage` 加密；无内置统计/埋点 SDK |
| **问题诊断** | 手动截图、复制控制台 | 按日轮转结构化日志，一键导出自动脱敏诊断包 |

---

## 核心功能

### 空间 Web OS 桌面
- **桌面网格与文件夹**：将常用网页应用直接固定到 macOS 风格桌面，支持拖拽整理、图标合并文件夹及抖动编辑模式。
- **程序坞与启动台**：悬浮程序坞支持未读角标与悬停预览；全屏启动台集中管理全部书签分组与运行窗口。
- **实时桌面小组件**：内置时钟日程、实时天气、系统监控（CPU / 内存 / 磁盘 / 网络 / 电池）、跨站点媒体控播与待办清单。
- **动态壁纸与昼夜主题**：支持跟随 macOS 自动切换浅色/深色外观，内置精选壁纸、必应每日壁纸与本地自定义图片。

<table>
  <tr>
    <td align="center" width="50%">
      <img src="./build/panvo-widgets.webp" alt="Panvo 桌面小组件" width="100%" /><br />
      <sub><strong>实时桌面小组件</strong> —— 时钟、天气、系统监控、媒体控播与待办</sub>
    </td>
    <td align="center" width="50%">
      <img src="./build/panvo-launchpad-demo.gif" alt="Panvo 启动台与桌面动画实机演示" width="100%" /><br />
      <sub><strong>全屏启动台与桌面动画（实机演示）</strong> —— macOS 风格开合过渡、商店与系统窗口</sub>
    </td>
  </tr>
</table>

### Chromium 多窗口浏览
- **多窗口与多标签**：每个网页应用既可独立成窗，也可合并多标签；支持快捷分屏平铺、专注模式、画中画与无痕窗口。
- **自适应后台休眠**：根据设备内存档位与自定义闲置时长自动休眠后台标签页，同时保护正在播放音视频及白名单站点。
- **自动播放保护**：遵循 Chromium 的 `document-user-activation-required` 策略，防止未交互的后台页面突然出声。
- **Chrome 扩展与内置增强**：支持加载本地 Chrome 扩展，并提供按站点独立配置的广告净化、解除复制限制、深色适配与视频倍速。

<table>
  <tr>
    <td align="center" width="50%">
      <img src="./build/panvo-tiling.webp" alt="Panvo 多窗口平铺" width="100%" /><br />
      <sub><strong>多窗口分屏平铺</strong> —— 多网页应用并排协同与快捷键吸附</sub>
    </td>
    <td align="center" width="50%">
      <img src="./build/panvo-multiwindow-demo.gif" alt="Panvo 多窗口与快捷键切换实机演示" width="100%" /><br />
      <sub><strong>多窗口与快捷键切换（实机演示）</strong> —— 程序坞与快捷键无延迟瞬间切窗</sub>
    </td>
  </tr>
</table>

### 本地存储、隐私与局域网支持
- **无需云账号**：书签、历史、配置与多账号容器全部保存在本机 `~/Library/Application Support/Panvo`，不内置第三方统计或遥测 SDK。
- **系统级加密存储**：已保存密码通过 macOS `safeStorage` 加密存储，并支持与系统钥匙串联动导入。
- **隐私空间与多账号容器**：支持为敏感书签启用密码 / Touch ID 锁定，并支持创建相互隔离的多账号容器（Cookie 与存储完全独立）。
- **局域网 / NAS 访问安全**：支持智能 PAC 代理分流，对局域网自签证书采用 **指纹白名单 + 弹窗确认** 机制，不盲目放行；局域网 HTTPS 失败自动降级 HTTP **默认关闭**（`lanHttpFallback: false`），不会在未经同意的情况下静默降级。

### 版本检查与脱敏诊断
- **GitHub Releases 更新检查**：启动时检测新版本（可在设置中关闭），自动识别配套 `.sha256` 校验文件，提供 **前往下载**、**跳过此版本**、**稍后提醒**。
- **一键导出脱敏日志**：在 **设置 → 关于 → 导出日志数据…** 一键导出 `.json` 或 `.log` 诊断文件；导出前自动剔除/脱敏 Bearer Token、密码、Cookie、私钥、浏览历史及本机用户名（`/Users/<user>/`）。

---

## AI 协同与本地 MCP 服务

### 深度内置 Muse 助理（登录即用，零配置上手）
- **开箱即用**：macOS 与 Windows 双端安装包已直接内置 Muse 助理扩展并在启动时自动加载，**只需登录 Muse 账号即可直接调用全部浏览器协同工具**，无需手动配置 MCP 令牌或外部桥接。
- **隔离容器与统一治理**：独立 AI 容器隔离 Cookie 与会话，支持静默预热、液态玻璃侧边抽屉与角落画中画预览，并与本地 MCP 引擎共享细粒度权限管控。

### 本地 MCP 服务（33 个内置工具）
Panvo 同时内置 **零外部依赖的本地 MCP 服务**（仅监听回环地址 `127.0.0.1:19527/mcp`），支持 Claude Desktop、Cursor、Gemini CLI 等外部 MCP 客户端通过 Chrome DevTools Protocol (CDP 1.3) 驱动专属的 AI 隔离容器：

- **非侵入式并行**：通过 CDP 协议在 AI 容器内派发点击与输入事件，不抢占系统鼠标指针，也不打断当前前台窗口；支持多 AI 会话隔离与 `onlyMine` 窗口范围过滤。
- **液态玻璃侧边抽屉与画中画监看**：AI 窗口可在液态玻璃侧边抽屉与角落画中画浮窗之间丝滑过渡，随时观察执行进度或点击展开接管。
- **隐私锁定与人工接管**：遇到登录表单、双因素认证或验证码时自动暂停并弹窗提示，期间禁止 AI 截屏、读取 DOM 或注入输入，完成登录后点击 **交还 AI 控制权** 即可继续。
- **高吞吐与安全护栏**：支持 `browser_batch` 批量动作执行、DOM Epoch 快照缓存与增量 `diff`、点击遮挡检测告警，以及 7 大类三态权限管控（`允许` / `询问` / `关闭`）。

<table>
  <tr>
    <td align="center" width="50%">
      <img src="./build/panvo-ai-demo.gif" alt="Panvo AI 协同实机演示" width="100%" /><br />
      <sub><strong>非侵入式 AI 协同（实机演示）</strong> —— 后台驱动画中画容器，不抢占鼠标与焦点</sub>
    </td>
    <td align="center" width="50%">
      <img src="./build/panvo-ai.webp" alt="Panvo AI 协同与 MCP 画中画窗口" width="100%" /><br />
      <sub><strong>独立 AI 容器与画中画监看</strong> —— 随时触发隐私锁定与人工接管</sub>
    </td>
  </tr>
</table>

<details>
<summary><strong>展开查看全部 33 个内置 MCP 工具（7 大权限分类）</strong></summary>

| 分类 | 工具列表 | 核心能力 |
| :--- | :--- | :--- |
| **读取与观测** | `browser_list_windows`, `browser_snapshot`, `browser_screenshot`, `browser_get_logs`, `browser_task_status`, `browser_poll_events`, `browser_get_audit_logs` | 无障碍树快照与稳定引用、DOM 缓存与增量 `diff`、`onlyMine` 过滤、后台截图兜底 |
| **窗口管理** | `browser_open`, `browser_navigate`, `browser_close`, `browser_rename_window`, `browser_set_window_location`, `browser_restore_windows`, `browser_release_window` | 独立 AI 隔离容器、持久窗口别名、桌面/抽屉切换、跨 AI 所有权交接 |
| **页面交互** | `browser_click`, `browser_type`, `browser_paste`, `browser_key`, `browser_scroll`, `browser_wait`, `browser_batch` | 非侵入式 CDP 输入、元素遮挡检测告警、多步批处理、高危操作确认 |
| **文件与下载** | `browser_upload_file`, `browser_list_downloads` | 受控本地文件上传与 AI 下载追踪 |
| **网络与事件** | `browser_get_network`, `browser_intercept_network`, `browser_subscribe_changes` | 网络请求观测与拦截、页面变化事件订阅 |
| **录制与回放** | `browser_start_recording`, `browser_stop_recording`, `browser_replay_recording` | 操作流录制与跨页回放 |
| **接管与脚本** | `browser_request_takeover`, `browser_task_cancel`, `browser_eval`, `browser_request_eval_permission` | 隐私锁定人工接管；`browser_eval` 默认关闭并支持临时审批授权 |

</details>

### 接入外部 MCP 客户端（Stdio 桥接）

在 Panvo 中打开 **设置 → AI 协同** 启用本地 MCP 服务、复制访问令牌，并在你的 MCP 客户端配置中通过 `PANVO_MCP_TOKEN` 环境变量传入（优先于命令行参数，避免令牌暴露在 `ps` 进程列表中）：

```json
{
  "mcpServers": {
    "panvo": {
      "command": "node",
      "args": [
        "/Applications/Panvo.app/Contents/Resources/app/src/main/panvo-mcp-bridge.js",
        "--port", "19527"
      ],
      "env": {
        "PANVO_MCP_TOKEN": "YOUR_PANVO_MCP_TOKEN"
      }
    }
  }
}
```

### MCP 安全边界与威胁模型

- **仅限本机回环**：MCP HTTP 服务仅绑定 `127.0.0.1`（不监听局域网或公网接口），并强制校验 256-bit Bearer Token。除非你主动做端口转发，外部主机无法访问该端口。
- **令牌泄露的影响范围**：本机进程或他人一旦获取 `PANVO_MCP_TOKEN`，即等同于获得 **AI 隔离容器内全部窗口的操控权限**（打开网页、读 DOM/截屏、点击与输入），但**无法**读取你的个人浏览窗口 Cookie、已保存密码或非 AI 隔离容器数据。请妥善保护客户端配置文件权限（`chmod 600`），切勿提交到 Git；若怀疑泄露，立即在 **设置 → AI 协同 → 重新生成令牌** 中作废旧令牌。
- **`browser_eval` 默认关闭**：允许任意 JS 执行在已登录页面中具有较高权限风险，因此默认将 `browser_eval` 设为 **禁用**。仅在需要深度页面调试时，可在 **设置 → AI 协同** 中手动开启 **允许 AI 执行页面脚本 (`browser_eval`)**。

---

## 从源码构建

### 环境要求
- **macOS 13+**（Apple Silicon 或 Intel）
- **Node.js >= 20.0.0**

### 构建步骤

```bash
# 1. 克隆仓库
git clone https://github.com/qingxingLi/panvo
cd panvo

# 2. 安装依赖（postinstall 会自动应用 patches/ 下的兼容补丁）
npm install

# 3. 运行语法检查与单元测试
npm run lint:syntax
npm test

# 4. 打包 macOS 应用（dist/Panvo.app）或 DMG 安装镜像 + SHA-256 校验文件
npm run build:app
npm run build:dmg
```

> **补丁可复现说明**：`electron-chrome-extensions` 的兼容补丁已纳入仓库 `patches/` 目录，执行 `npm install` 时会由 `scripts/postinstall.js` 自动应用，无需手动修改 `node_modules`。更多开发说明见 [CONTRIBUTING.md](./CONTRIBUTING.md)。

---

## 常用快捷键

| 快捷键 | 功能 |
| :--- | :--- |
| `⌘ K` | 打开全局搜索与命令面板 |
| `⌘ L` | 聚焦当前网页窗口地址栏 |
| `⌘ D` | 收藏当前网页 |
| `⇧ ⌘ F` | 切换专注模式 |
| `⇧ ⌘ T` | 恢复最近关闭的标签页 |
| `⇧ ⌘ W` | 关闭所有打开的窗口 |
| `⌘ 1` – `⌘ 9` | 按序号切换窗口 |
| `⌃ ⌥ ←` / `→` / `↑` / `↓` | 窗口左半屏 / 右半屏 / 铺满 / 还原 |
| `⇧ ⌘ R` | 强制重载桌面外壳 |

---

## 项目架构

```text
panvo/
├── .github/workflows/            # CI（语法检查与单元测试）及 macOS / Windows 发布工作流
├── extensions/
│   └── muse-panvo-mod/           # 内置 Muse 助理扩展（启动时自动加载）
├── src/
│   ├── main.js                   # 主进程入口、内置 Muse 加载与应用生命周期
│   ├── preload.js                # Context-isolated IPC 桥接层
│   ├── main/
│   │   ├── store.js              # 本地 JSON 持久化与配置迁移
│   │   ├── windows.js            # WebContentsView 生命周期、平铺、错误页、AI PiP 与原生浮层
│   │   ├── sessions.js           # 隔离容器、智能代理/PAC 与 UA 清理
│   │   ├── downloads.js          # 下载管理与 AI 下载追踪
│   │   ├── passwords.js          # safeStorage 密码库与钥匙串联动
│   │   ├── cert-trust.js         # 局域网/NAS 自签证书指纹白名单
│   │   ├── badges.js             # 未读角标轮询与解析
│   │   ├── ipc.js                # IPC 注册聚合入口
│   │   ├── ipc-icons.js          # 站点图标解析与 Favicon 缓存 IPC
│   │   ├── ipc-widgets.js        # 日历、天气与小组件 IPC
│   │   ├── ipc-settings.js       # 设置、权限、日志与更新检查 IPC
│   │   ├── ipc-windows.js        # 窗口管理、站点偏好、原生 Toast 与 MCP 模式 IPC
│   │   ├── ipc-extensions.js     # Chrome 扩展安装、目录与固定栏 IPC
│   │   ├── ipc-system.js         # 系统监控、窗口拖拽、托盘与系统集成 IPC
│   │   ├── mcp.js                # 本地 MCP HTTP 服务与 CDP 1.3 自动化引擎
│   │   ├── mcp-*.js              # 模块化 MCP 鉴权、33 工具、AX 快照、网络、录制与回放
│   │   ├── panvo-mcp-bridge.js   # 零依赖 MCP Stdio 桥接脚本
│   │   ├── updater.js            # GitHub Releases 版本检测与 SHA-256 校验工具
│   │   ├── logger.js             # 按日轮转结构化日志与脱敏导出模块
│   │   ├── bookmarks-io.js       # Netscape 书签导入导出与智能 PAC 构建
│   │   └── utils.js              # URL 规范化与 HTML 清理工具
│   ├── shared/
│   │   └── site-key.js           # 站点规范主机名 / 多产品子域名解析器
│   └── renderer/
│       ├── core.js               # 核心状态、图标与渲染工具
│       ├── desktop.js            # 空间桌面网格、文件夹与拖拽管理
│       ├── windows.js            # 多标签网页窗口壳、分屏平铺与 AI PiP 排版
│       ├── ai-*.js               # 液态玻璃 AI 侧边抽屉、通知与滑行动画
│       ├── widgets.js            # 时钟、天气、系统监控、媒体与待办小组件
│       ├── launchpad.js          # 全屏启动台与书签搜索
│       ├── i18n.js               # 多语言翻译（简体中文 / 繁體中文 / English）
│       ├── history-downloads.js  # 分账号浏览历史与下载管理界面
│       ├── settings-view.js      # 设置页视图（关于、更新、权限、AI 协同）
│       ├── settings-actions.js   # 设置操作、更新日志 Markdown 渲染与日志导出
│       ├── theme-wallpaper.js    # 浅色/深色主题同步与动态壁纸
│       └── app.js                # 初始化引导、通知、右键菜单及 MCP/更新交互钩子
├── patches/                      # 纳入仓库的依赖补丁（由 postinstall 自动应用）
├── scripts/
│   ├── postinstall.js            # npm install 自动补丁应用脚本
│   ├── build-app.js              # macOS .app 打包与 Info.plist 生成脚本
│   ├── build-dmg.sh              # macOS DMG + SHA-256 安装包构建脚本
│   ├── build-win.js              # Windows x64/arm64 NSIS 安装包与便携 ZIP 构建脚本
│   ├── build-ico.js              # 多分辨率 Windows .ico 图标生成脚本
│   ├── gen-release-notes.js      # 中英文 GitHub Release 更新说明生成脚本
│   ├── entitlements.mac.plist    # 带逐条说明的 macOS Hardened Runtime 权限配置
│   └── sign-dev.sh               # 增量同步与签名脚本
├── tests/
│   ├── _electron-mock.js         # 单元测试共享 Electron Mock 框架
│   ├── core.test.js              # 核心工具、更新器、日志、构建与 Windows/IPC 回归测试
│   ├── main-boot.test.js         # 主进程启动与核心 IPC 冒烟测试
│   ├── mcp.test.js               # MCP 服务、安全加固与端到端回放测试
│   ├── renderer.test.js          # 渲染层多语言、PiP 布局、错误页与隔离回归测试
│   ├── ai-drawer.test.js         # 液态玻璃 AI 侧边抽屉与接管回归测试
│   └── local-cmd.test.js         # 本地命令与 Muse 网关回归测试
└── build/                        # macOS .icns、Windows .ico / NSIS 脚本与界面截图
```

---

## 更新与问题反馈

- **更新源配置**：默认检测 `qingxingLi/panvo`，可在 **设置 → 关于 → GitHub 更新源** 中随时切换为自定义仓库（`owner/repo`）。
- **附带日志反馈 Bug**：在 **设置 → 关于 → 导出日志数据…** 导出脱敏日志，随后前往 [Panvo 仓库](https://github.com/qingxingLi/panvo) 提交 Issue。

---

## 免责声明与禁止商用收费说明

### 免责声明
- 本软件按 **“现状”（AS IS）** 提供，不附带任何明示或暗示的担保（包括但不限于适销性、特定用途适用性、安全性与可用性担保）。
- 使用者须自行承担使用本软件（包括网页浏览、本地 MCP / AI 自动化操作、Chrome 扩展加载、局域网自签证书信任等）所产生的一切风险与责任，包括但不限于第三方网站服务条款合规、账号安全风控、本地数据备份及数据丢失风险。
- 作者及贡献者不对因使用或误用本软件导致的任何直接、间接、偶然或后果性损失承担责任。请务必遵守所在国家及地区的法律法规，严禁将本软件用于任何违法违规用途。

### 禁止商用与收费说明
- **仅限个人免费使用**：Panvo 完全免费，仅授权用于**个人日常使用、学习研究与非商业用途**。
- **严禁任何形式的商用与收费**：未经作者（`qingxingLi`）事先书面授权，**严禁**将本软件的源代码、编译安装包（`.dmg` / `.app`）或二次修改版本用于任何商业用途，包括但不限于：
  - 直接或间接出售、倒卖、收费分发或提供付费下载链接（如电商倒卖、网盘付费、付费代装等）；
  - 打包或捆绑进付费教程、付费社群、商业软件或对外提供商业化 SaaS / 托管服务；
  - 删除或篡改原作者署名、版权信息与本许可协议，或将修改版本冒充为 Panvo 官方版本。
- **防倒卖提示**：本项目唯一官方免费获取渠道为 [github.com/qingxingLi/panvo](https://github.com/qingxingLi/panvo)。如你通过任何第三方渠道付费购买了本软件，请立即申请退款并举报倒卖行为。

---

## 贡献、安全与使用协议

- **参与贡献**：欢迎提交 PR 与功能建议，请参阅 [CONTRIBUTING.md](./CONTRIBUTING.md) 与 [DESIGN.md](./DESIGN.md)。
- **安全披露**：如发现安全漏洞，请参阅 [SECURITY.md](./SECURITY.md) 中的私密反馈流程。
- **更新日志**：版本变更记录见 [CHANGELOG.md](./CHANGELOG.md)。
- **使用协议**：本项目采用 [Panvo 非商业使用许可协议](./LICENSE)（仅限个人学习与非商业使用，禁止商用及任何形式的收费分发）。

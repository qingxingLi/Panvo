<div align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="./src/app-icon-dark.png">
    <source media="(prefers-color-scheme: light)" srcset="./src/app-icon-light.png">
    <img alt="Panvo Logo" src="./src/app-icon-light.png" width="116" />
  </picture>

  <h1>Panvo</h1>

  <p>
    <strong>以 Chrome 核心為基礎、桌面為表現形式的 macOS Web OS 瀏覽器 —— 融合空間化桌面、原生級多工視窗與內建本機 AI MCP 協同引擎。</strong>
  </p>

  <p>
    <code>V1.0 (1.0.0)</code> ·
    <code>macOS 13+ (Apple Silicon & Intel)</code> ·
    <code>Electron 45</code> ·
    <code>內建 MCP 服務</code> ·
    <code>MIT 授權條款</code>
  </p>

  <p>
    <a href="./README.md">English</a> ·
    <a href="./README.zh-CN.md">简体中文</a> ·
    <strong>繁體中文</strong>
  </p>

  <p>
    <a href="#為什麼選擇-panvo">為什麼選擇 Panvo</a> ·
    <a href="#核心特色">核心特色</a> ·
    <a href="#ai-協同與本機-mcp-服務">AI 協同與 MCP</a> ·
    <a href="#快速開始">快速開始</a> ·
    <a href="#常用快捷鍵">快捷鍵</a> ·
    <a href="#專案架構">專案架構</a> ·
    <a href="./CHANGELOG.md">更新日誌</a>
  </p>

  <br />

  <img src="./build/panvo.webp" alt="Panvo macOS Web OS 桌面主畫面" width="960" />
</div>

---

## 為什麼選擇 Panvo？

現代工作早已全面轉向各式 Web 應用程式，但傳統瀏覽器仍將所有網頁擠在頂部一排細小的分頁列裡。**Panvo** 將瀏覽器重新設計為輕量級 **macOS Web OS 桌面**：底層保留完整的 Chromium 渲染與擴充功能相容性，表層提供空間化桌面圖示、資料夾、即時小工具、Dock 與獨立隔離容器，並內建零外部依賴的本機 **MCP（Model Context Protocol）** 服務，讓你與 AI Agent 在同一個瀏覽器內併發協作，既不搶滑鼠游標焦點，也不外洩帳號隱私。

| 比較項目 | 傳統瀏覽器 | Panvo |
| :--- | :--- | :--- |
| **工作空間體驗** | 頂部單排密集分頁 | 空間化桌面網格、資料夾、工作區、Launchpad 與 Dock |
| **環境資訊整合** | 空白新分頁 | 桌面即時小工具（時鐘行事曆、天氣、系統監控、媒體控制、待辦事項） |
| **AI 瀏覽器自動化** | 外部外掛搶佔焦點與滑鼠 | 內建本機 MCP 服務 + 獨立 AI 隔離容器 + 右上角子母畫面即時監督 |
| **登入安全防護** | 與使用者共用 Cookie、輸入內容外露 | 自動偵測登入表單，啟動**隱私鎖**與一鍵**人工接管** |
| **隱私與資料儲存** | 預設綁定雲端帳號 | 100% 本機優先，macOS 鑰匙圈（`safeStorage`）加密，零遙測追蹤 |
| **問題診斷回報** | 手動翻找主控台複製錯誤 | 依日期輪替結構化日誌 + 一鍵匯出自動去敏診斷報告 |

---

## 核心特色

### 空間化 Web OS 桌面
- **桌面網格與資料夾**：將常用網站直接釘選至桌面，支援自由拖曳、多選抖動編輯模式、合併建立資料夾與一鍵整理排序。
- **自訂 Dock 與 Launchpad**：在懸浮 Dock 中固定高頻工具並即時顯示未讀角標，透過 Launchpad 快速搜尋所有書籤與已開啟視窗。
- **原生質感桌面小工具**：內建時鐘與行事曆、即時天氣、macOS 系統監控（CPU / 記憶體 / 磁碟 / 網路 / 電池）、媒體播放控制與待辦清單。
- **動態桌布與深淺色外觀**：自動跟隨 macOS 系統深淺色主題切換，內建精選主題桌布、Bing 每日桌布與自訂本機圖片。

### 高效能 Chromium 多視窗瀏覽
- **多視窗與多分頁協同**：支援獨立應用視窗與多分頁群組視窗、快捷分割視窗、專注模式（Focus Mode）、子母畫面及記憶體隔離的無痕視窗。
- **智慧分頁休眠**：依據裝置記憶體規格與 GPU／記憶體壓力動態休眠背景閒置分頁，同時自動保護音訊播放中與使用者白名單網站。
- **Chrome 擴充功能與站點增強**：支援載入 Chrome 擴充功能，並內建站點級廣告過濾、解除複製限制、深色適配與影片增強開關。
- **自訂網站圖示**：自動擷取高解析度 Favicon，或直接使用內建字元／向量圖示庫為任意網站打造專屬桌面圖示。

### 本機優先與隱私安全
- **無雲端帳號綁定**：所有書籤、瀏覽紀錄、偏好設定與容器資料皆儲存於本機目錄。
- **macOS 鑰匙圈級加密**：已儲存的網站密碼採用 Electron `safeStorage` 加密保護，並支援從 macOS 鑰匙圈匯入與同步。
- **隱私空間與多容器隔離**：支援以密碼或 Touch ID 鎖定私密書籤，並可建立獨立 Cookie 與儲存空間的多帳號隔離容器。
- **智慧代理與內網支援**：支援系統代理、自訂代理與智慧 PAC 分流規則，並為區域網路路由器與 NAS 提供流暢的憑證信任支援。

### 自動檢查更新與去敏日誌診斷
- **基於 GitHub Releases 的版本更新**：啟動後自動於背景靜默檢查 GitHub 最新版本，偵測到新版本時彈出輕量浮動卡片，支援 **「前往下載」「忽略此版本」「稍後提醒」**，亦可於 **設定 → 關於** 手動檢查或自訂更新來源。
- **一鍵匯出去敏診斷日誌**：內建依日期輪替的結構化日誌系統（記錄主程序與渲染程序異常），可於 **設定 → 關於 → 匯出日誌資料…** 一鍵匯出 `.json` 診斷報告或 `.log` 純文字日誌；匯出時自動排除瀏覽紀錄與密碼，並將 Bearer Token、密碼、Cookie、私鑰及本機 `/Users/<使用者名稱>/` 路徑自動去敏。

---

## AI 協同與本機 MCP 服務

Panvo 內建零第三方依賴的本機 MCP 伺服器（預設監聽 `127.0.0.1:19527/mcp`），讓 Claude Desktop、Cursor、Gemini CLI 等 AI 用戶端直接操作獨立隔離容器（`persist:cayo_ai_agent`）：

- **真正的人機併發**：透過 Electron 原生 Chrome DevTools Protocol（CDP 1.3）派發真實 `isTrusted` 滑鼠與鍵盤事件，全程不移動系統游標、不搶奪你當前的視窗焦點。
- **子母畫面即時監督**：AI 視窗預設以右上角子母畫面（PiP）小窗呈現，讓你一邊專心處理其他工作，一邊掌握 AI 執行進度。
- **登入隱私鎖與人工接管**：偵測到帳號密碼登入表單，或 AI 主動呼叫 `browser_request_human_takeover` 時，Panvo 會立即通知並啟用**隱私鎖**（封鎖 AI 截圖、讀取 DOM 與輸入操作），待你完成登入或驗證碼並點擊 **「已完成，交還 AI」** 後即自動恢復協作。

<p align="center">
  <img src="./build/panvo-ai.webp" alt="Panvo AI 協同與 MCP 子母畫面視窗" width="960" />
</p>

<details>
<summary><strong>展開檢視內建的 15 個 MCP 工具</strong></summary>

| 工具名稱 | 功能說明 |
| :--- | :--- |
| `browser_list_windows` | 列出目前所有 AI 隔離容器視窗 |
| `browser_open` | 在獨立 AI 容器中開啟指定網址（預設重複使用現有 AI 視窗） |
| `browser_set_window_mode` | 切換右上角子母畫面（`pip`）與一般展開模式（`normal`） |
| `browser_navigate` | 前往新網址、上一頁、下一頁或重新整理 |
| `browser_close` | 關閉指定 AI 視窗 |
| `browser_snapshot` | 擷取附帶短代碼（`e1`、`e2`…）的互動元素快照與頁面文字 |
| `browser_click` | 透過代碼、CSS 選擇器或座標派發原生 CDP 點擊 |
| `browser_type` | 透過原生 CDP 輸入中英文文字（相容 React／Vue 受控輸入框） |
| `browser_press_key` | 送出鍵盤按鍵與組合修飾鍵 |
| `browser_scroll` | 捲動頁面或將指定元素捲動至可視區域 |
| `browser_wait` | 等待指定時間、選擇器出現或文字載入 |
| `browser_screenshot` | 擷取視窗 JPEG／PNG 畫面（背景視窗亦可正常截圖） |
| `browser_get_console_logs` | 讀取 AI 視窗的瀏覽器主控台日誌 |
| `browser_eval` | 於頁面環境執行 JavaScript 運算式 |
| `browser_request_human_takeover` | 啟用隱私鎖並請求人工介入（登入、2FA、驗證碼等） |

</details>

### 連接 MCP 用戶端（Stdio Bridge）

在 Panvo **設定 → AI 協同** 啟用服務並複製 Bearer Token，接著在 MCP 用戶端設定中加入專案內建的零依賴橋接腳本：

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

## 快速開始

### 系統需求
- **macOS 13 以上**（支援 Apple Silicon 與 Intel）
- **Node.js >= 20.0.0**

### 從原始碼建置與執行

```bash
# 1. 複製儲存庫
git clone https://github.com/qingxingLi/panvo
cd panvo

# 2. 執行全專案語法檢查與單元測試
npm run lint:syntax
npm test

# 3. 建置 macOS 應用程式套件（輸出 dist/Panvo.app）
npm run build:app

# 4. 增量同步原始碼並簽署（自動偵測 Developer ID / 本機開發憑證 / ad-hoc）
npm run sign:dev
```

> **開發注意事項**：若本機工作區的 `node_modules/electron-chrome-extensions` 包含相容性修補，請勿直接覆蓋重裝 `node_modules`。詳細規範請參閱 [CONTRIBUTING.md](./CONTRIBUTING.md)。

---

## 常用快捷鍵

| 快捷鍵 | 功能 |
| :--- | :--- |
| `⌘ K` | 開啟全域搜尋與快捷命令面板 |
| `⌘ L` | 聚焦目前網頁視窗的網址列 |
| `⌘ D` | 將目前網頁加入書籤 |
| `⇧ ⌘ F` | 切換專注模式 |
| `⇧ ⌘ T` | 重新開啟剛關閉的分頁 |
| `⇧ ⌘ W` | 關閉所有已開啟視窗 |
| `⌘ 1` – `⌘ 9` | 依序快速切換視窗 |
| `⌃ ⌥ ←` / `→` / `↑` / `↓` | 視窗左分割 / 右分割 / 填滿 / 還原 |
| `⇧ ⌘ R` | 強制重新整理桌面外殼 |

---

## 專案架構

```text
panvo/
├── src/
│   ├── main.js                   # Electron 主程序：視窗、工作階段、權限與資料儲存
│   ├── preload.js                # 環境隔離的安全 IPC 橋接層
│   ├── main/
│   │   ├── mcp.js                # 本機 MCP HTTP 服務與 CDP 1.3 自動化引擎
│   │   ├── panvo-mcp-bridge.js   # 零依賴 Stdio MCP 橋接腳本
│   │   ├── updater.js            # GitHub Releases 版本檢查與自動更新提示
│   │   ├── logger.js             # 依日期輪替結構化日誌與去敏診斷匯出器
│   │   ├── bookmarks-io.js       # Netscape 書籤匯入匯出與智慧 PAC 產生
│   │   └── utils.js              # URL 正規化與 HTML 安全淨化工具
│   ├── shared/
│   │   └── site-key.js           # 標準網域與多子網域應用解析器
│   └── renderer/
│       ├── core.js               # 核心狀態管理、圖示與渲染基礎工具
│       ├── desktop.js            # 空間化桌面網格、資料夾與拖曳引擎
│       ├── windows.js            # 多分頁網頁視窗框架與分割視窗管理
│       ├── widgets.js            # 時鐘、天氣、系統監控、媒體與待辦小工具
│       ├── launchpad.js          # 全螢幕 Launchpad 與書籤搜尋
│       ├── system-apps.js        # 系統設定（含關於/更新/日誌）、歷史、下載與商店
│       └── app.js                # 啟動初始化、右鍵選單、浮動通知與 MCP/更新處理
├── scripts/
│   ├── build-app.js              # macOS .app 封裝與 Info.plist 產生腳本
│   └── sign-dev.sh               # 增量同步版本號與分層簽署腳本
├── tests/
│   └── unit.test.js              # Node 原生單元測試套件
└── build/                        # macOS 淺色／深色應用圖示資源
```

---

## 更新來源設定與問題回報

- **更新來源**：預設讀取 `package.json` 中的 `qingxingLi/panvo`，亦可隨時於 **設定 → 關於 → GitHub 更新來源** 自訂為任意 `owner/repo` 儲存庫。
- **提交問題回報**：若遇到異常，建議先到 **設定 → 關於 → 匯出日誌資料…** 匯出已去敏的 `.json` 或 `.log` 診斷檔案，並於 [Panvo 儲存庫](https://github.com/qingxingLi/panvo) 的 Issues 一併附上。

---

## 參與貢獻、安全性與授權條款

- **參與貢獻**：歡迎提出 Issue 或提交 Pull Request，請先參閱 [CONTRIBUTING.md](./CONTRIBUTING.md)。
- **安全政策**：若發現安全性漏洞，請依 [SECURITY.md](./SECURITY.md) 指引私密回報。
- **更新日誌**：各版本變更紀錄請見 [CHANGELOG.md](./CHANGELOG.md)。
- **授權條款**：本專案採 [MIT License](./LICENSE) 開源授權。

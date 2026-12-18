<div align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="./src/app-icon-dark.png">
    <source media="(prefers-color-scheme: light)" srcset="./src/app-icon-light.png">
    <img alt="Panvo Logo" src="./src/app-icon-light.png" width="116" />
  </picture>

  <h1>Panvo</h1>

  <p>
    <strong>專為 macOS 打造的 Chromium 桌面級 Web OS 瀏覽器 —— 結合空間桌面、多視窗工作區與本機 MCP 隔離 AI 協同。</strong>
  </p>

  <p>
    <a href="#下載與安裝macos"><strong>⬇ 下載 macOS V1.0 安裝檔 (.dmg)</strong></a>
  </p>

  <p>
    <code>V1.0 (1.0.0)</code> ·
    <code>macOS 13+ (Apple Silicon)</code> ·
    <code>內建本機 MCP 服務</code> ·
    <code>MIT 開源授權</code>
  </p>

  <p>
    <a href="./README.md">English</a> ·
    <a href="./README.zh-CN.md">简体中文</a> ·
    <strong>繁體中文</strong>
  </p>

  <p>
    <a href="#下載與安裝macos">下載安裝</a> ·
    <a href="#為什麼打造-panvo">設計理念</a> ·
    <a href="#核心功能">核心功能</a> ·
    <a href="#ai-協同與本機-mcp-服務">AI 與 MCP</a> ·
    <a href="#從原始碼建置">原始碼建置</a> ·
    <a href="#專案架構">專案架構</a> ·
    <a href="./CHANGELOG.md">更新日誌</a>
  </p>

  <br />

  <img src="./build/panvo.webp" alt="Panvo macOS 桌面級瀏覽器介面" width="960" />
</div>

---

## 下載與安裝（macOS）

1. 前往 [Panvo GitHub 儲存庫](https://github.com/qingxingLi/panvo) 的 **Releases** 頁面，下載 **`Panvo-1.0.0-arm64.dmg`**（支援 macOS 13+，Apple Silicon）。
2. 點兩下開啟 `.dmg` 映像檔，將 **Panvo.app** 拖曳至 `/Applications`（應用程式）資料夾。
3. **首次開啟（未簽章建置繞過 macOS Gatekeeper）**：
   V1.0 目前尚未經過 Apple Developer ID 公證簽章，首次直接點兩下可能會被 macOS 阻擋。任選以下任一方式即可開啟：
   - **Finder 右鍵開啟**：在 `/Applications` 中 **右鍵（或按住 Control 點擊）Panvo.app** → 選擇 **打開** → 在確認視窗再次點擊 **打開**（或於「系統設定 → 隱私權與安全性」點擊「強制打開」）。
   - **終端機清除隔離屬性**：
     ```bash
     xattr -cr /Applications/Panvo.app
     open /Applications/Panvo.app
     ```

> **Intel 晶片 Mac**：目前預建 DMG 為 Apple Silicon（`arm64`）版本；Intel 使用者可依下方 [從原始碼建置](#從原始碼建置) 在兩分鐘內完成本機打包。

---

## 為什麼打造 Panvo？

現代工作幾乎都在網頁應用中完成，但傳統瀏覽器仍將所有工作塞進頂部狹窄的分頁列。**Panvo** 將瀏覽器重塑為 **macOS 上的輕量 Web OS 桌面** —— 以 Chromium 為核心，整合空間桌面格線、小工具、可自訂 Dock、多帳號隔離容器，以及內建的本機 **Model Context Protocol (MCP)** 服務，讓 AI 代理在獨立隔離會話中操作網頁，不搶奪你的系統游標與視窗焦點。

| 面向 | 傳統瀏覽器 | Panvo |
| :--- | :--- | :--- |
| **工作區形態** | 單層細長分頁列 | 空間桌面格線、圖示資料夾、工作區套件、啟動台與 Dock |
| **常駐資訊** | 空白新分頁 | 桌面小工具（時鐘行事曆、即時天氣、系統監控、媒體控播、待辦） |
| **AI 網頁協同** | 外部腳本搶佔滑鼠與前景焦點 | 內建本機 MCP 服務 + 獨立 AI 隔離容器 + 右上角子母畫面預覽 |
| **AI 登入安全** | 共用個人 Cookie，輸入過程外露 | 自動偵測登入/驗證碼，觸發 **隱私鎖定** 與一鍵人工接管 |
| **資料儲存** | 預設綁定雲端帳號同步 | 本機儲存於 `~/Library/Application Support/Panvo`；密碼經 macOS `safeStorage` 加密；無內建統計/追蹤 SDK |
| **問題診斷** | 手動截圖、複製主控台 | 每日輪替結構化日誌，一鍵匯出自動去識別化診斷包 |

---

## 核心功能

### 空間 Web OS 桌面
- **桌面格線與資料夾**：將常用網頁應用釘選至 macOS 風格桌面，支援拖曳整理、圖示群組資料夾與抖動編輯模式。
- **Dock 與啟動台**：懸浮 Dock 支援未讀角標與預覽；全螢幕啟動台集中檢視所有書籤分組與開啟視窗。
- **即時桌面小工具**：內建時鐘行事曆、即時天氣、系統監控（CPU / 記憶體 / 磁碟 / 網路 / 電池）、跨站媒體控播與待辦清單。
- **動態桌布與晝夜主題**：支援跟隨 macOS 自動切換淺色/深色外觀，內建精選桌布、Bing 每日桌布與本機自訂圖片。

### Chromium 多視窗瀏覽
- **多視窗與多分頁**：每個網頁應用可獨立成窗或合併多分頁，並支援快捷分屏排列、專注模式、子母畫面與無痕視窗。
- **自適應背景休眠**：依裝置記憶體層級與自訂閒置時長自動休眠背景分頁，同時保護播放中的影音與白名單網站。
- **Chrome 擴充功能與內建增強**：支援載入本機 Chrome 擴充功能，並提供依網站獨立設定的廣告淨化、解除複製限制、深色適配與影片倍速。
- **自訂網站圖示**：自動抓取高解析 Favicon，或為任意書籤產生文字與向量預設圖示。

### 本機儲存與隔離機制
- **無需雲端帳號**：書籤、歷史記錄、偏好設定與多帳號容器均儲存在本機 `~/Library/Application Support/Panvo`，不內建第三方遙測或統計 SDK。
- **系統級加密儲存**：已儲存密碼透過 macOS `safeStorage` 加密，並支援與系統鑰匙圈連動匯入。
- **隱私空間與多帳號容器**：支援為敏感書籤設定密碼 / Touch ID 鎖定，並可建立彼此獨立的多帳號容器（Cookie 與儲存完全隔離）。
- **智慧代理分流與內網支援**：支援自動跟隨系統代理或自訂代理的智慧 PAC 分流，相容區域網路 / NAS 憑證信任。

### 版本檢查與去識別化診斷
- **GitHub Releases 更新檢查**：啟動時檢查新版本（可於設定關閉），提供 **前往下載**、**略過此版本**、**稍後提醒**。
- **一鍵匯出去識別化日誌**：於 **設定 → 關於 → 匯出日誌資料…** 一鍵匯出 `.json` 或 `.log` 診斷檔；匯出前自動遮蔽 Bearer 權杖、密碼、Cookie、私鑰、瀏覽歷史與本機使用者名稱（`/Users/<user>/`）。

---

## AI 協同與本機 MCP 服務

Panvo 內建 **零外部相依的本機 MCP 服務**（僅監聽迴環位址 `127.0.0.1:19527/mcp`），支援 Claude Desktop、Cursor、Gemini CLI 等 MCP 用戶端透過 Chrome DevTools Protocol (CDP 1.3) 驅動專屬的 AI 隔離容器：

- **非侵入式並行**：透過 CDP 協定於 AI 容器內派發點擊與輸入事件，不搶奪系統游標，也不打斷目前的前景工作。
- **右上角子母畫面監看**：AI 協同視窗預設以精巧子母畫面呈現，可隨時觀察進度或切為一般視窗接管。
- **隱私鎖定與人工接管**：偵測到登入表單、雙重驗證或驗證碼時自動暫停並提醒，期間禁止 AI 截圖、讀取 DOM 或注入輸入，登入完成後點擊 **交還 AI 控制權** 即可繼續。

<p align="center">
  <img src="./build/panvo-ai.webp" alt="Panvo AI 協同與 MCP 子母畫面視窗" width="960" />
</p>

<details>
<summary><strong>展開檢視全部 15 個內建 MCP 工具</strong></summary>

| 工具名稱 | 功能說明 | 預設狀態 |
| :--- | :--- | :--- |
| `browser_list_windows` | 列出目前活躍的 AI 隔離視窗 | 預設開啟 |
| `browser_open` | 在 AI 隔離容器中開啟網頁（預設重複使用活躍視窗） | 預設開啟 |
| `browser_set_window_mode` | 切換右上角 `pip` 子母畫面預覽與 `normal` 一般互動視窗 | 預設開啟 |
| `browser_navigate` | 前往網址、上一頁、下一頁或重新整理 | 預設開啟 |
| `browser_close` | 關閉指定的 AI 視窗 | 預設開啟 |
| `browser_snapshot` | 擷取結構化頁面元素參照（`e1`, `e2`…）與可讀文字 | 預設開啟 |
| `browser_click` | 透過參照、CSS 選擇器或座標派發 CDP 點擊 | 預設開啟 |
| `browser_type` | 輸入中文/Unicode 文字（相容 React/Vue 受控輸入框） | 預設開啟 |
| `browser_press_key` | 派發組合快速鍵與按鍵事件 | 預設開啟 |
| `browser_scroll` | 捲動頁面或將指定元素捲動至視口內 | 預設開啟 |
| `browser_wait` | 等待指定時長、元素出現或文字可見 | 預設開啟 |
| `browser_screenshot` | 擷取視窗畫面（支援背景無焦點截圖） | 預設開啟 |
| `browser_get_console_logs` | 讀取 AI 視窗最近的主控台日誌 | 預設開啟 |
| `browser_eval` | 在頁面上下文執行 JavaScript 運算式 | **預設關閉**（需於 設定 → AI 協同 手動開啟） |
| `browser_request_human_takeover` | 觸發隱私鎖定並請求人工接管（登入 / 2FA / 驗證碼） | 預設開啟 |

</details>

### 接入外部 MCP 用戶端（Stdio 橋接）

於 Panvo 開啟 **設定 → AI 協同** 啟用本機 MCP 服務、複製存取權杖，並於 MCP 用戶端設定中透過 `PANVO_MCP_TOKEN` 環境變數傳入（優先於命令列參數，避免權杖出現在 `ps` 行程清單中）：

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

### MCP 安全邊界與威脅模型

- **僅限本機迴環**：MCP HTTP 服務僅綁定 `127.0.0.1`（不監聽區網或公網介面），並強制驗證 256-bit Bearer 權杖。除非主動轉發連接埠，外部主機無法連線。
- **權杖外洩的影響範圍**：本機行程或他人一旦取得 `PANVO_MCP_TOKEN`，即等同獲得 **AI 隔離容器內所有視窗的操作權限**（開啟網頁、讀取 DOM/截圖、點擊與輸入），但**無法**存取個人瀏覽視窗的 Cookie、已儲存密碼或非 AI 容器資料。請妥善保護用戶端設定檔權限（`chmod 600`），切勿提交至 Git；若疑似外洩，請立即於 **設定 → AI 協同 → 重新產生權杖** 作廢舊權杖。
- **`browser_eval` 預設關閉**：任意 JS 執行在已登入頁面中具有較高風險，因此 V1.0 預設停用 `browser_eval`。僅於深度除錯需要時，再至 **設定 → AI 協同** 手動開啟 **允許 AI 執行頁面腳本 (`browser_eval`)**。

---

## 從原始碼建置

### 環境需求
- **macOS 13+**（Apple Silicon 或 Intel）
- **Node.js >= 20.0.0**

### 建置步驟

```bash
# 1. 複製儲存庫
git clone https://github.com/qingxingLi/panvo
cd panvo

# 2. 安裝相依套件（postinstall 會自動套用 patches/ 下的相容補丁）
npm install

# 3. 執行語法檢查與單元測試
npm run lint:syntax
npm test

# 4. 建置 macOS 應用程式（dist/Panvo.app）或 DMG 安裝檔
npm run build:app
npm run build:dmg
```

> **補丁可重現說明**：`electron-chrome-extensions` 的相容補丁已收錄於 `patches/` 目錄，執行 `npm install` 時會由 `scripts/postinstall.js` 自動套用，無需手動修改 `node_modules`。更多開發指引請參閱 [CONTRIBUTING.md](./CONTRIBUTING.md)。

---

## 常用快速鍵

| 快速鍵 | 功能 |
| :--- | :--- |
| `⌘ K` | 開啟全域搜尋與指令面板 |
| `⌘ L` | 聚焦目前網頁視窗網址列 |
| `⌘ D` | 收藏目前網頁 |
| `⇧ ⌘ F` | 切換專注模式 |
| `⇧ ⌘ T` | 重新開啟最近關閉的分頁 |
| `⇧ ⌘ W` | 關閉所有已開啟的視窗 |
| `⌘ 1` – `⌘ 9` | 依序號切換視窗 |
| `⌃ ⌥ ←` / `→` / `↑` / `↓` | 視窗左半屏 / 右半屏 / 填滿 / 還原 |
| `⇧ ⌘ R` | 強制重新載入桌面外殼 |

---

## 專案架構

```text
panvo/
├── src/
│   ├── main.js                   # 主行程入口、視窗/工作階段/本機儲存生命週期
│   ├── preload.js                # Context-isolated IPC 橋接層
│   ├── main/
│   │   ├── mcp.js                # 本機 MCP HTTP 服務與 CDP 1.3 自動化引擎
│   │   ├── panvo-mcp-bridge.js   # 零相依 MCP Stdio 橋接腳本
│   │   ├── updater.js            # GitHub Releases 版本檢查與更新通知
│   │   ├── logger.js             # 每日輪替結構化日誌與去識別化匯出模組
│   │   ├── bookmarks-io.js       # Netscape 書籤匯入匯出與智慧 PAC 建構
│   │   └── utils.js              # URL 正規化與 HTML 淨化工具
│   ├── shared/
│   │   └── site-key.js           # 網站標準主機名 / 多產品子網域解析器
│   └── renderer/
│       ├── core.js               # 核心狀態、圖示與渲染工具
│       ├── desktop.js            # 空間桌面格線、資料夾與拖曳管理
│       ├── windows.js            # 多分頁網頁視窗殼與分屏排列管理
│       ├── widgets.js            # 時鐘、天氣、系統監控、媒體與待辦小工具
│       ├── launchpad.js          # 全螢幕啟動台與書籤搜尋
│       ├── system-apps.js        # 設定（關於/更新/日誌/AI）、歷史、下載、商店
│       └── app.js                # 初始化引導、選單及 MCP/更新互動掛鉤
├── patches/                      # 納入儲存庫的相依補丁（由 postinstall 自動套用）
├── scripts/
│   ├── postinstall.js            # npm install 自動補丁套用腳本
│   ├── build-app.js              # macOS .app 封裝與 Info.plist 產生腳本
│   ├── build-dmg.sh              # macOS DMG 安裝檔建置腳本
│   └── sign-dev.sh               # 增量同步與簽章腳本
├── tests/
│   └── unit.test.js              # Node 原生單元測試套件
└── build/                        # macOS 淺色/深色 .icns 圖示與介面截圖
```

---

## 更新與問題回報

- **更新來源設定**：預設檢查 `qingxingLi/panvo`，可於 **設定 → 關於 → GitHub 更新來源** 隨時切換為自訂儲存庫（`owner/repo`）。
- **附帶日誌回報 Bug**：於 **設定 → 關於 → 匯出日誌資料…** 匯出去識別化日誌，再前往 [Panvo 儲存庫](https://github.com/qingxingLi/panvo) 提交 Issue。

---

## 貢獻、安全性與開源授權

- **參與貢獻**：歡迎提交 PR 與功能建議，請參閱 [CONTRIBUTING.md](./CONTRIBUTING.md)。
- **安全通報**：若發現安全漏洞，請參閱 [SECURITY.md](./SECURITY.md) 的私密回報流程。
- **更新日誌**：版本變更記錄請見 [CHANGELOG.md](./CHANGELOG.md)。
- **開源授權**：本專案依據 [MIT License](./LICENSE) 釋出。

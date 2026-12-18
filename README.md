<div align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="./src/app-icon-dark.png">
    <source media="(prefers-color-scheme: light)" srcset="./src/app-icon-light.png">
    <img alt="Panvo Logo" src="./src/app-icon-light.png" width="116" />
  </picture>

  <h1>Panvo</h1>

  <p>
    <strong>A macOS Web OS browser powered by Chromium — built around a spatial desktop, native-grade multitasking, and local AI collaboration via MCP.</strong>
  </p>

  <p>
    <code>V1.0 (1.0.0)</code> ·
    <code>macOS 13+ (Apple Silicon & Intel)</code> ·
    <code>Electron 45</code> ·
    <code>Built-in MCP Server</code> ·
    <code>MIT License</code>
  </p>

  <p>
    <strong>English</strong> ·
    <a href="./README.zh-CN.md">简体中文</a> ·
    <a href="./README.zh-TW.md">繁體中文</a>
  </p>

  <p>
    <a href="#why-panvo">Why Panvo</a> ·
    <a href="#key-features">Features</a> ·
    <a href="#ai-collaboration--mcp-server">AI & MCP</a> ·
    <a href="#quick-start">Quick Start</a> ·
    <a href="#keyboard-shortcuts">Shortcuts</a> ·
    <a href="#architecture">Architecture</a> ·
    <a href="./CHANGELOG.md">Changelog</a>
  </p>

  <br />

  <img src="./build/panvo.webp" alt="Panvo macOS Web OS Desktop" width="960" />
</div>

---

## Why Panvo?

Modern work happens inside web apps, yet traditional browsers still trap everything inside a cramped strip of dozens of identical tabs. **Panvo** reimagines the browser as a lightweight **Web OS desktop on macOS** — pairing the full Chromium rendering engine with spatial desktops, widgets, a customizable Dock, isolated containers, and a zero-dependency local **Model Context Protocol (MCP)** server so you and your AI agents can work side-by-side without stealing your cursor or exposing your credentials.

| Dimension | Traditional Browsers | Panvo |
| :--- | :--- | :--- |
| **Workspace Model** | Flat strip of tiny tabs | Spatial desktop grid, folders, workspaces, Launchpad & Dock |
| **Ambient Context** | Blank new-tab page | Live desktop widgets (Clock, Weather, System Monitor, Media, Todos) |
| **AI Automation** | External plugins that hijack mouse/focus | Built-in local MCP server + isolated AI container + PiP preview |
| **Login Safety with AI** | Shared session cookies & visible inputs | Automatic login-form detection, **Privacy Lock** & one-click Human Takeover |
| **Privacy & Storage** | Cloud account sync by default | 100% local-first, macOS Keychain (`safeStorage`) encryption, zero telemetry |
| **Diagnostics** | Manual console copy-paste | Structured daily logs with one-click redacted diagnostic export |

---

## Key Features

### Spatial Web OS Desktop
- **Desktop Grid & Folders**: Pin web apps directly onto a macOS-inspired desktop, drag to organize, group icons into folders, and enter jiggle edit mode for batch layout management.
- **Customizable Dock & Launchpad**: Keep daily tools in the floating Dock with live unread badges and quick previews, or browse all bookmarks and open windows in Launchpad.
- **Live Desktop Widgets**: Built-in Clock & Calendar, Weather, macOS System Monitor (CPU / Memory / Disk / Network / Battery), Media Controls, and To-Do lists.
- **Dynamic Wallpapers & Themes**: Automatic Light/Dark theme syncing with macOS, built-in curated wallpapers, Bing daily wallpapers, and custom local images.

### High-Performance Chromium Browsing
- **Multi-Window & Multi-Tab**: Open web apps as standalone windows or grouped tabs, with window tiling shortcuts, Focus Mode, Picture-in-Picture, and Incognito windows.
- **Adaptive Smart Tab Sleep**: Automatically suspends idle background tabs based on device RAM tier and GPU/memory pressure, while protecting pinned audio/media and user-whitelisted sites.
- **Chrome Extension Support & Built-in Enhancements**: Load unpacked Chrome extensions alongside built-in per-site toggles (ad blocking, copy unlock, dark adaptation, video boost).
- **Custom Site Icons**: Automatically fetch high-res favicons or generate crisp character and preset vector icons for any bookmark.

### Privacy-First & Local-Only Architecture
- **No Cloud Account Required**: Bookmarks, history, preferences, and containers stay on your Mac.
- **macOS Keychain Encryption**: Saved passwords are encrypted via Electron `safeStorage` with optional macOS Keychain import/sync.
- **Privacy Vault & Isolated Containers**: Protect sensitive bookmarks behind a passcode or Touch ID, and run isolated site profiles with independent cookies and storage.
- **Smart Proxy & Local Network Ready**: Configurable system/custom proxy with smart PAC routing plus seamless LAN/NAS certificate trust.

### Auto-Updates & Sanitized Diagnostics
- **GitHub Releases Update Checker**: Automatically checks GitHub Releases on startup and periodically in the background, notifying you via an unobtrusive floating card with **Download**, **Skip Version**, and **Remind Later** actions.
- **One-Click Redacted Log Export**: Structured daily-rotating runtime logs (capturing main & renderer errors) can be exported as `.json` or `.log` from **Settings → About → Export Logs…**. Bearer tokens, passwords, cookies, private keys, browsing history, and local OS usernames (`/Users/<user>/`) are automatically stripped or redacted before saving.

---

## AI Collaboration & MCP Server

Panvo ships with a **zero-dependency local MCP server** (`127.0.0.1:19527/mcp`) that lets AI clients (Claude Desktop, Cursor, Gemini CLI, etc.) drive a dedicated, isolated browser container (`persist:cayo_ai_agent`) via native Chrome DevTools Protocol (CDP 1.3):

- **Non-Intrusive Concurrency**: Dispatches real `isTrusted` CDP mouse/keyboard events without moving your OS cursor or stealing window focus.
- **Live PiP Supervision**: AI windows open in a compact top-right Picture-in-Picture preview so you can watch progress while working in your own windows.
- **Privacy Lock & Human Takeover**: When a login form or CAPTCHA is detected (or when the agent calls `browser_request_human_takeover`), Panvo alerts you, expands the window, and locks AI out of screenshots, DOM inspection, and input until you click **Return Control to AI**.

<p align="center">
  <img src="./build/panvo-ai.webp" alt="Panvo AI Collaboration & MCP PiP Window" width="960" />
</p>

<details>
<summary><strong>View all 15 built-in MCP tools</strong></summary>

| Tool | Purpose |
| :--- | :--- |
| `browser_list_windows` | List all active AI-managed isolated windows |
| `browser_open` | Open a URL in the isolated AI container (reuses active window by default) |
| `browser_set_window_mode` | Switch between top-right `pip` preview and `normal` interactive window |
| `browser_navigate` | Navigate to URL, back, forward, or reload |
| `browser_close` | Close an AI-managed window |
| `browser_snapshot` | Capture structured DOM element refs (`e1`, `e2`, …) and readable page text |
| `browser_click` | Click by ref, CSS selector, or viewport coordinates via CDP |
| `browser_type` | Type Unicode/CJK text into inputs (supports React/Vue controlled inputs) |
| `browser_press_key` | Dispatch keyboard shortcuts with modifiers |
| `browser_scroll` | Scroll page or bring an element ref into view |
| `browser_wait` | Wait for duration, selector, or visible text |
| `browser_screenshot` | Capture JPEG/PNG screenshots (even while backgrounded) |
| `browser_get_console_logs` | Read recent browser console output from an AI window |
| `browser_eval` | Evaluate JavaScript expressions in page context |
| `browser_request_human_takeover` | Pause automation with Privacy Lock for login, 2FA, or CAPTCHA |

</details>

### Connect an MCP Client (Stdio Bridge)

Enable **Settings → AI Collab** in Panvo, copy your Bearer token, and add the bundled zero-dependency bridge to your MCP client configuration:

```json
{
  "mcpServers": {
    "panvo": {
      "command": "node",
      "args": [
        "/path/to/panvo/src/main/panvo-mcp-bridge.js",
        "--port", "19527",
        "--token", "YOUR_PANVO_MCP_TOKEN"
      ]
    }
  }
}
```

---

## Quick Start

### Requirements
- **macOS 13+** (Apple Silicon or Intel)
- **Node.js >= 20.0.0**

### Build & Run from Source

```bash
# 1. Clone the repository
git clone https://github.com/qingxingLi/panvo
cd panvo

# 2. Run syntax checks & unit tests
npm run lint:syntax
npm test

# 3. Build the macOS application bundle (dist/Panvo.app)
npm run build:app

# 4. Sync source changes & code-sign (Developer ID / local cert / ad-hoc)
npm run sign:dev
```

> **Note for contributors**: If your local workspace contains compatibility patches inside `node_modules/electron-chrome-extensions`, avoid running a blind `npm install` that overwrites those patches. See [CONTRIBUTING.md](./CONTRIBUTING.md) for details.

---

## Keyboard Shortcuts

| Shortcut | Action |
| :--- | :--- |
| `⌘ K` | Open Global Search & Command Palette |
| `⌘ L` | Focus address bar in current web window |
| `⌘ D` | Bookmark current page |
| `⇧ ⌘ F` | Toggle Focus Mode |
| `⇧ ⌘ T` | Reopen recently closed tab |
| `⇧ ⌘ W` | Close all open windows |
| `⌘ 1` – `⌘ 9` | Switch to window by index |
| `⌃ ⌥ ←` / `→` / `↑` / `↓` | Tile window Left / Right / Fill / Restore |
| `⇧ ⌘ R` | Hard reload desktop shell |

---

## Architecture

```text
panvo/
├── src/
│   ├── main.js                   # Electron main process, window/session/store lifecycle
│   ├── preload.js                # Context-isolated IPC bridge
│   ├── main/
│   │   ├── mcp.js                # Local MCP HTTP server & CDP 1.3 automation engine
│   │   ├── panvo-mcp-bridge.js   # Zero-dependency stdio bridge for MCP clients
│   │   ├── updater.js            # GitHub Releases version checker & auto-notifier
│   │   ├── logger.js             # Rotating structured logger & redacted diagnostic exporter
│   │   ├── bookmarks-io.js       # Netscape bookmark HTML import/export & PAC builder
│   │   └── utils.js              # URL normalization & HTML sanitization helpers
│   ├── shared/
│   │   └── site-key.js           # Canonical host / multi-product subdomain resolver
│   └── renderer/
│       ├── core.js               # Core state, icons & rendering utilities
│       ├── desktop.js            # Spatial desktop grid, folders & drag-and-drop
│       ├── windows.js            # Multi-tab web window chrome & tiling manager
│       ├── widgets.js            # Clock, Weather, System Monitor, Media & Todo widgets
│       ├── launchpad.js          # Fullscreen Launchpad & bookmark search
│       ├── system-apps.js        # Settings (including About/Updates/Logs), History, Downloads, Store
│       └── app.js                # Bootstrap, alerts, context menus & MCP/Update UI hooks
├── scripts/
│   ├── build-app.js              # macOS .app bundle builder & Info.plist generator
│   └── sign-dev.sh               # Incremental sync & codesign script
├── tests/
│   └── unit.test.js              # Node built-in test suite
└── build/                        # macOS light/dark .icns & app icons
```

---

## Updates & Diagnostics

- **Configuring Update Source**: Panvo defaults to `qingxingLi/panvo` in `package.json`. You can also override the GitHub repository (`owner/repo`) at any time under **Settings → About → GitHub Update Source**.
- **Reporting Bugs with Logs**: Open **Settings → About → Export Logs…** to save a sanitized `.json` or `.log` diagnostic bundle, then attach it when opening an issue in the [Panvo repository](https://github.com/qingxingLi/panvo).

---

## Contributing, Security & License

- **Contributing**: Pull requests and feature ideas are welcome! Please read [CONTRIBUTING.md](./CONTRIBUTING.md) before submitting.
- **Security**: Found a vulnerability? Please review [SECURITY.md](./SECURITY.md) for private disclosure instructions.
- **Changelog**: Track release history in [CHANGELOG.md](./CHANGELOG.md).
- **License**: Released under the [MIT License](./LICENSE).

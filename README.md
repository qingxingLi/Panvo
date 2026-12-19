<div align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="./src/app-icon-dark.png">
    <source media="(prefers-color-scheme: light)" srcset="./src/app-icon-light.png">
    <img alt="Panvo Logo" src="./src/app-icon-light.png" width="116" />
  </picture>

  <h1>Panvo</h1>

  <p>
    <strong>A macOS Web OS browser built on Chromium — combining a spatial desktop, multi-window workspaces, and a local MCP server for isolated AI collaboration.</strong>
  </p>

  <p>
    <a href="#download--install-macos"><strong>⬇ Download V1.0.7 for macOS / Windows</strong></a>
  </p>

  <p>
    <code>V1.0.7 (1.0.7)</code> ·
    <code>macOS 13+ &amp; Windows x64/arm64</code> ·
    <code>Built-in Local MCP</code> ·
    <code>Non-Commercial License</code>
  </p>

  <p>
    <strong>English</strong> ·
    <a href="./README.zh-CN.md">简体中文</a>
  </p>

  <p>
    <a href="#download--install-macos">Download</a> ·
    <a href="#why-panvo">Why Panvo</a> ·
    <a href="#key-features">Features</a> ·
    <a href="#ai-collaboration--mcp-server">AI & MCP</a> ·
    <a href="#build-from-source">Build from Source</a> ·
    <a href="#architecture">Architecture</a> ·
    <a href="./CHANGELOG.md">Changelog</a>
  </p>

  <br />

  <img src="./build/panvo.webp" alt="Panvo macOS Web OS Desktop" width="960" />
</div>

---

## Download & Install (macOS)

1. Open the **Releases** tab on the [Panvo GitHub repository](https://github.com/qingxingLi/panvo) and download **`Panvo-1.0.2-arm64.dmg`** (macOS 13+, Apple Silicon) along with its **`Panvo-1.0.2-arm64.dmg.sha256`** checksum file.
2. *(Optional)* Verify the download integrity before mounting:
   ```bash
   shasum -a 256 -c Panvo-1.0.2-arm64.dmg.sha256
   ```
3. Open the `.dmg` file and drag **Panvo.app** into `/Applications`.

### First Launch (No Apple Developer Certificate — How to Open)

> **Important**: Panvo is an independent personal project (source-available, free for personal & non-commercial use) and is currently distributed **without an Apple Developer ID certificate or Apple notarization** (signed ad-hoc). On first launch, macOS Gatekeeper will block it with a warning such as *"Apple could not verify Panvo.app"* or *"Panvo.app is damaged and can't be opened"* — this is normal for unsigned/ad-hoc macOS builds and does **not** mean the file is corrupted.

Choose either method below (one-time setup after installing to `/Applications`):

- **Option A — Terminal (fastest, works on all macOS 13 / 14 / 15+ versions and fixes the "damaged" prompt)**:
  Open **Terminal** and run:
  ```bash
  xattr -cr /Applications/Panvo.app
  open /Applications/Panvo.app
  ```
- **Option B — System Settings (GUI, no Terminal required)**:
  1. Try opening `/Applications/Panvo.app` once and dismiss the warning dialog.
  2. Open **System Settings → Privacy & Security**, scroll down to the **Security** section, and click **Open Anyway** next to *Panvo.app*.
  3. Confirm with Touch ID or your macOS password, then click **Open**.
  *(On macOS 13–14, you can also Right-Click `/Applications/Panvo.app` → **Open** → **Open**.)*

> **Intel Macs**: Prebuilt V1.0 DMG targets Apple Silicon (`arm64`). Intel users can build locally using [Build from Source](#build-from-source).
>
> **Naming Note**: Panvo was originally developed under the working name **Cayo**. To preserve backward compatibility with existing local user profiles, cookies, and CSS/session keys, some internal identifiers (such as storage partition names and wallpaper filenames) still contain `cayo`.

---

## Why Panvo?

Modern work happens inside web apps, yet traditional browsers still trap everything inside a cramped strip of identical tabs. **Panvo** organizes web apps as a **Web OS desktop on macOS** — pairing Chromium with a spatial desktop grid, live widgets, a customizable Dock, isolated storage containers, and a local **Model Context Protocol (MCP)** server so AI agents can drive web pages inside their own sandboxed session without moving your OS cursor.

| Dimension | Traditional Browsers | Panvo |
| :--- | :--- | :--- |
| **Workspace Model** | Flat strip of tiny tabs | Spatial desktop grid, folders, workspaces, Launchpad & Dock |
| **Ambient Context** | Blank new-tab page | Desktop widgets (Clock, Weather, System Monitor, Media, To-Do) |
| **AI Automation** | External scripts that hijack mouse/focus | Built-in local MCP server + isolated AI container + PiP preview |
| **Login Safety with AI** | Shared session cookies & visible inputs | Automatic login-form detection, **Privacy Lock** & Human Takeover |
| **Data Storage** | Cloud account sync by default | Stored locally under `~/Library/Application Support/Panvo`; passwords encrypted via macOS `safeStorage`; no bundled analytics SDK |
| **Diagnostics** | Manual console copy-paste | Structured daily logs with one-click redacted diagnostic export |

---

## Key Features

### Spatial Web OS Desktop
- **Desktop Grid & Folders**: Pin web apps directly onto a macOS-style desktop, drag to organize, group icons into folders, and enter jiggle edit mode for batch layout management.
- **Customizable Dock & Launchpad**: Keep daily tools in the floating Dock with unread badges and quick previews, or browse all bookmarks and open windows in Launchpad.
- **Live Desktop Widgets**: Built-in Clock & Calendar, Weather, macOS System Monitor (CPU / Memory / Disk / Network / Battery), Media Controls, and To-Do lists.
- **Dynamic Wallpapers & Themes**: Automatic Light/Dark theme syncing with macOS, built-in wallpapers, Bing daily wallpapers, and custom local images.

<table>
  <tr>
    <td align="center" width="50%">
      <img src="./build/panvo-widgets.webp" alt="Panvo Live Desktop Widgets" width="100%" /><br />
      <sub><strong>Live Desktop Widgets</strong> — Clock, Weather, System Monitor, Media & To-Do</sub>
    </td>
    <td align="center" width="50%">
      <img src="./build/panvo-launchpad-demo.gif" alt="Panvo Launchpad & Desktop Animation Demo" width="100%" /><br />
      <sub><strong>Fullscreen Launchpad & Desktop Apps (Live Demo)</strong> — Smooth macOS-style open/close animation</sub>
    </td>
  </tr>
</table>

### Chromium Multi-Window Browsing
- **Multi-Window & Multi-Tab**: Open web apps as standalone windows or grouped tabs, with window tiling shortcuts, Focus Mode, Picture-in-Picture, and Incognito windows.
- **Adaptive Tab Sleep**: Suspends idle background tabs based on device RAM tier and configurable idle timers, while protecting active media playback and user-whitelisted domains.
- **Autoplay Protection**: Enforces Chromium's `document-user-activation-required` autoplay policy so background pages cannot play audio unexpectedly without interaction.
- **Chrome Extension Support & Built-in Enhancements**: Load unpacked Chrome extensions alongside built-in per-site toggles (ad blocking, copy unlock, dark adaptation, video boost).

<table>
  <tr>
    <td align="center" width="50%">
      <img src="./build/panvo-tiling.webp" alt="Panvo Multi-Window Tiling" width="100%" /><br />
      <sub><strong>Multi-Window Tiling</strong> — Side-by-side web apps with keyboard snapping</sub>
    </td>
    <td align="center" width="50%">
      <img src="./build/panvo-multiwindow-demo.gif" alt="Panvo Multi-Window & Keyboard Switcher Demo" width="100%" /><br />
      <sub><strong>Multi-Window & Keyboard Switcher (Live Demo)</strong> — Instant Dock & shortcut window switching</sub>
    </td>
  </tr>
</table>

### Local Storage, Privacy & LAN Networking
- **No Cloud Account Required**: Bookmarks, history, preferences, and container profiles are stored locally under `~/Library/Application Support/Panvo` with no bundled telemetry or analytics SDK.
- **macOS Keychain Encryption**: Saved passwords are encrypted via OS-backed `safeStorage` with optional macOS Keychain import/sync.
- **Privacy Vault & Isolated Containers**: Protect sensitive bookmarks behind a passcode or Touch ID, and run separate site profiles with independent cookies and storage.
- **LAN / NAS Networking**: Supports smart PAC proxy routing and explicit per-host **fingerprint-verified certificate trust** (with user confirmation prompt) for self-signed LAN/NAS services. Automatic HTTPS→HTTP downgrade on LAN hosts is **disabled by default** (`lanHttpFallback: false`) so TLS connections never silently downgrade without opt-in.

### Updates & Redacted Diagnostics
- **GitHub Releases Update Checker**: Checks GitHub Releases on startup (can be disabled in Settings), discovers companion `.sha256` checksum files, and notifies you with **Download**, **Skip Version**, and **Remind Later** actions.
- **One-Click Redacted Log Export**: Structured daily-rotating runtime logs (main & renderer errors) can be exported as `.json` or `.log` from **Settings → About → Export Logs…**. Bearer tokens, passwords, cookies, private keys, browsing history, and OS usernames (`/Users/<user>/`) are redacted before export.

---

## AI Collaboration & MCP Server

Panvo includes a **zero-dependency local MCP server** bound to loopback (`127.0.0.1:19527/mcp`) that lets MCP clients (Claude Desktop, Cursor, Gemini CLI, etc.) drive a dedicated, isolated AI browser container via Chrome DevTools Protocol (CDP 1.3):

- **Non-Intrusive Concurrency**: Dispatches CDP mouse/keyboard events inside the AI container without moving your OS cursor or stealing window focus.
- **Live PiP Supervision**: AI windows open in a compact top-right Picture-in-Picture preview so you can watch progress while working in your own windows.
- **Privacy Lock & Human Takeover**: When a login form or CAPTCHA is detected (or when the agent calls `browser_request_human_takeover`), Panvo alerts you, expands the window, and blocks AI screenshots, DOM inspection, and input until you click **Return Control to AI**.

<table>
  <tr>
    <td align="center" width="50%">
      <img src="./build/panvo-ai-demo.gif" alt="Panvo AI Collaboration Live Demo" width="100%" /><br />
      <sub><strong>Non-Intrusive AI Collaboration (Live Demo)</strong> — Drives the PiP container without hijacking your cursor</sub>
    </td>
    <td align="center" width="50%">
      <img src="./build/panvo-ai.webp" alt="Panvo AI Collaboration & MCP PiP Window" width="100%" /><br />
      <sub><strong>Isolated AI Container & PiP Supervision</strong> — Instant Human Takeover with Privacy Lock</sub>
    </td>
  </tr>
</table>

<details>
<summary><strong>View all 15 built-in MCP tools</strong></summary>

| Tool | Purpose | Default State |
| :--- | :--- | :--- |
| `browser_list_windows` | List all active AI-managed isolated windows | Enabled |
| `browser_open` | Open a URL in the isolated AI container (reuses active window by default) | Enabled |
| `browser_set_window_mode` | Switch between top-right `pip` preview and `normal` interactive window | Enabled |
| `browser_navigate` | Navigate to URL, back, forward, or reload | Enabled |
| `browser_close` | Close an AI-managed window | Enabled |
| `browser_snapshot` | Capture structured DOM element refs (`e1`, `e2`, …) and readable page text | Enabled |
| `browser_click` | Click by ref, CSS selector, or viewport coordinates via CDP | Enabled |
| `browser_type` | Type Unicode/CJK text into inputs (supports React/Vue controlled inputs) | Enabled |
| `browser_press_key` | Dispatch keyboard shortcuts with modifiers | Enabled |
| `browser_scroll` | Scroll page or bring an element ref into view | Enabled |
| `browser_wait` | Wait for duration, selector, or visible text | Enabled |
| `browser_screenshot` | Capture JPEG/PNG screenshots (even while backgrounded) | Enabled |
| `browser_get_console_logs` | Read recent browser console output from an AI window | Enabled |
| `browser_eval` | Evaluate JavaScript expressions in page context | **Disabled by default** (opt-in via Settings → AI Collab) |
| `browser_request_human_takeover` | Pause automation with Privacy Lock for login, 2FA, or CAPTCHA | Enabled |

</details>

### Connect an MCP Client (Stdio Bridge)

Enable **Settings → AI Collab** in Panvo, copy your Bearer token, and pass it via the `PANVO_MCP_TOKEN` environment variable (preferred over CLI arguments so it does not appear in `ps` process listings):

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

### MCP Security & Threat Model

- **Loopback-Only Transport**: The MCP HTTP endpoint binds strictly to `127.0.0.1` (never `0.0.0.0`) and requires a 256-bit Bearer token. Remote network hosts cannot reach it unless you explicitly tunnel the port.
- **Token Exposure Blast Radius**: Anyone on your local machine who obtains `PANVO_MCP_TOKEN` can control windows inside the **isolated AI container** (open URLs, read DOM/screenshots, click/type). It does **not** grant access to your personal browsing cookies, saved passwords, or non-AI windows. Treat client config files containing the token as sensitive (`chmod 600`), never commit them to Git, and rotate the token immediately via **Settings → AI Collab → Regenerate Token** if exposed.
- **`browser_eval` Disabled by Default**: Arbitrary JavaScript execution inside a page carries elevated risk (e.g., exfiltrating tokens from a page logged into inside the AI container). `browser_eval` is **off by default** and rejects calls unless you explicitly enable **Allow AI Page Script Execution (`browser_eval`)** in **Settings → AI Collab**.

---

## Build from Source

### Requirements
- **macOS 13+** (Apple Silicon or Intel)
- **Node.js >= 20.0.0**

### Steps

```bash
# 1. Clone the repository
git clone https://github.com/qingxingLi/panvo
cd panvo

# 2. Install dependencies (postinstall automatically applies vendored patches)
npm install

# 3. Run syntax checks & unit tests
npm run lint:syntax
npm test

# 4. Build the macOS app bundle (dist/Panvo.app) or DMG + SHA-256 checksum
npm run build:app
npm run build:dmg
```

> **Reproducible patches**: Compatibility fixes for `electron-chrome-extensions` are vendored under `patches/` and applied automatically by `scripts/postinstall.js` on every `npm install`. See [CONTRIBUTING.md](./CONTRIBUTING.md) for development details.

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
├── .github/workflows/            # CI (syntax lint & unit tests) & macOS/Windows release workflow
├── src/
│   ├── main.js                   # Main process entrypoint & app lifecycle
│   ├── preload.js                # Context-isolated IPC bridge
│   ├── main/
│   │   ├── store.js              # Local JSON persistence & migration
│   │   ├── windows.js            # WebContentsView lifecycle, tiling, error pages & AI PiP z-order
│   │   ├── sessions.js           # Isolated containers, proxy/PAC & UA sanitization
│   │   ├── downloads.js          # Download manager & AI download tracking
│   │   ├── passwords.js          # safeStorage vault & Keychain integration
│   │   ├── cert-trust.js         # LAN/NAS self-signed certificate fingerprint trust
│   │   ├── badges.js             # Unread badge polling & parsing
│   │   ├── ipc.js                # IPC registry aggregator
│   │   ├── ipc-icons.js          # Site icon resolution & favicon cache IPC
│   │   ├── ipc-widgets.js        # Calendar, weather & widget IPC
│   │   ├── ipc-settings.js       # Settings, permissions, logs & updater IPC
│   │   ├── ipc-windows.js        # Window management, site prefs & MCP mode IPC
│   │   ├── ipc-extensions.js     # Chrome extension install, catalog & pin IPC
│   │   ├── ipc-system.js         # System stats, drag, tray & OS integration IPC
│   │   ├── mcp.js                # Local MCP HTTP server & CDP 1.3 automation engine
│   │   ├── mcp-*.js              # Modular MCP auth, tools, AX snapshot, network, recorder & replay
│   │   ├── panvo-mcp-bridge.js   # Zero-dependency stdio bridge for MCP clients
│   │   ├── updater.js            # GitHub Releases checker & SHA-256 verification helper
│   │   ├── logger.js             # Rotating structured logger & redacted diagnostic exporter
│   │   ├── bookmarks-io.js       # Netscape bookmark HTML import/export & PAC builder
│   │   └── utils.js              # URL normalization & HTML sanitization helpers
│   ├── shared/
│   │   └── site-key.js           # Canonical host / multi-product subdomain resolver
│   └── renderer/
│       ├── core.js               # Core state, icons & rendering utilities
│       ├── desktop.js            # Spatial desktop grid, folders & drag-and-drop
│       ├── windows.js            # Multi-tab web window chrome, tiling & AI PiP reflow
│       ├── widgets.js            # Clock, Weather, System Monitor, Media & To-Do widgets
│       ├── launchpad.js          # Fullscreen Launchpad & bookmark search
│       ├── i18n.js               # Internationalization (zh-CN / zh-TW / en-US)
│       ├── history-downloads.js  # Per-account history & downloads UI
│       ├── settings-view.js      # Settings UI views (About, Updates, Permissions, AI Collab)
│       ├── settings-actions.js   # Settings actions, release notes Markdown & log export
│       ├── theme-wallpaper.js    # Light/Dark theme sync & dynamic wallpapers
│       └── app.js                # Bootstrap, alerts, context menus & MCP/Update UI hooks
├── patches/                      # Vendored dependency patches applied via postinstall
├── scripts/
│   ├── postinstall.js            # Automatic patch applier for npm install
│   ├── build-app.js              # macOS .app bundle builder & Info.plist generator
│   ├── build-dmg.sh              # macOS DMG + SHA-256 packager
│   ├── build-win.js              # Windows x64/arm64 NSIS installer & portable ZIP builder
│   ├── build-ico.js              # Multi-resolution Windows .ico generator
│   ├── gen-release-notes.js      # Bilingual GitHub Release notes generator
│   ├── entitlements.mac.plist    # Documented macOS Hardened Runtime entitlements
│   └── sign-dev.sh               # Incremental sync & codesign script
├── tests/
│   ├── _electron-mock.js         # Shared Electron mock harness for unit tests
│   ├── core.test.js              # Core utilities, updater, logger, build & Windows/IPC regression tests
│   ├── main-boot.test.js         # Main process boot & core IPC smoke test
│   ├── mcp.test.js               # MCP server, security hardening & E2E replay tests
│   └── renderer.test.js          # Renderer i18n, PiP layout, error pages & isolation tests
└── build/                        # macOS .icns, Windows .ico / NSIS script & screenshots
```

---

## Updates & Diagnostics

- **Update Source**: Panvo checks `qingxingLi/panvo` by default and can be pointed to another GitHub repository (`owner/repo`) under **Settings → About → GitHub Update Source**.
- **Bug Reports**: Open **Settings → About → Export Logs…** to save a sanitized `.json` or `.log` diagnostic file, then attach it when opening an issue in the [Panvo repository](https://github.com/qingxingLi/panvo).

---

## Disclaimer & Non-Commercial Notice

### Disclaimer
- Panvo is provided **"AS IS"**, without warranty of any kind, express or implied.
- You are solely responsible for all risks arising from using this software—including web browsing, local MCP / AI automation, Chrome extensions, LAN certificate trust, third-party website Terms of Service compliance, account security, and local data backup.
- The author and contributors are not liable for any direct, indirect, incidental, or consequential damages, data loss, or account restrictions resulting from the use or misuse of this software. Do not use this software for any unlawful purpose.

### Non-Commercial & No Paid Redistribution
- **Free for Personal & Educational Use Only**: Panvo is completely free for personal use, study, and non-commercial research.
- **Commercial Use & Paid Resale Strictly Prohibited**: Without prior written authorization from the author (`qingxingLi`), you may **NOT** use this software (in whole or in part) for commercial purposes, nor sell, resell, charge fees for, or bundle its source code, prebuilt installers (`.dmg` / `.app`), or modified derivatives into paid software, paid courses, paid communities, or paid download links.
- **Attribution Required**: Do not remove copyright/author notices or redistribute modified builds as official Panvo releases.
- **Anti-Resale Warning**: The only official free source of Panvo is [github.com/qingxingLi/panvo](https://github.com/qingxingLi/panvo). If you paid any third party for this software, please request a refund and report the seller.

---

## Contributing, Security & License

- **Contributing**: Pull requests and feature ideas are welcome. See [CONTRIBUTING.md](./CONTRIBUTING.md) and [DESIGN.md](./DESIGN.md).
- **Security**: For private vulnerability disclosure, see [SECURITY.md](./SECURITY.md).
- **Changelog**: Track release history in [CHANGELOG.md](./CHANGELOG.md).
- **License**: Released under the [Panvo Non-Commercial License](./LICENSE) (personal & educational use only; commercial use and paid redistribution prohibited).

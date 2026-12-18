# Changelog

All notable changes to **Panvo** will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/).

## [1.0.2] - 2026-12-18

### Added
- **AI Collaboration & MCP Server Major Upgrade (31 Tools)**:
  - Accessibility-tree `browser_snapshot` with stable `ref` IDs and incremental `diff` support.
  - Async task polling for long-running / human-takeover operations (`browser_task_status`, `browser_list_tasks`).
  - Clipboard & paste (`browser_paste`), network request log/interception (`browser_get_network`, `browser_intercept_network`), file upload (`browser_upload_file`), and AI download tracking (`browser_list_downloads`).
  - Named window aliases with persistent restore (`browser_restore_windows`), action recording & cross-page replay (`browser_record_start/stop/replay`), and page-change event subscriptions / SSE (`browser_subscribe`).
  - Multi-AI session isolation (per-client partitions, ownership locks, tiered tokens with inline management in **Settings → AI Collab**, temporary `eval` approval, dangerous-action confirmation, PiP HUD status overlay, and redacted per-AI audit logs).
- **Per-Account Browsing History**: Filter history by Personal Default, custom account profiles, and AI Collaboration windows.
- **Disclaimer & Non-Commercial License**: Updated `LICENSE`, `README.md`, and `README.zh-CN.md` with clear AS-IS disclaimers and non-commercial / no paid redistribution terms.

### Changed & Fixed
- **Google Sign-In Compatibility**: Preserved Panvo UA token and detached CDP on human takeover to prevent Google "browser may not be secure" sign-in blocks.
- **Instant Auto Mobile/Desktop Preload**: Triggered mobile/desktop mode switch immediately upon crossing the width threshold instead of waiting for resize settle.
- **AI Window Polish**: Red AI Dock indicator dot, multi-PiP auto-shrink/reflow without bottom clipping, fixed `#panvo-alerts` positioning, strict MCP unknown-argument validation, and blocked `data:` URLs from falling back to search queries.

## [1.0.1] - 2026-12-18

### Changed
- **Main Process Modularization**: Split monolithic `src/main.js` (7,247 lines) into 9 focused modules (`store.js`, `cert-trust.js`, `badges.js`, `passwords.js`, `windows.js`, `sessions.js`, `downloads.js`, `ipc.js`, and a 405-line `main.js` entrypoint).
- **Renderer Modularization**: Split `src/renderer/system-apps.js` (3,722 lines) into 5 modules (`i18n.js`, `history-downloads.js`, `settings-view.js`, `settings-actions.js`, `theme-wallpaper.js`).
- **Rebrand Cleanup**: Replaced remaining non-persisted `cayo` identifiers across `src/` with `panvo` while preserving backward-compatible userData migration, session partitions, and MCP env/header fallbacks.

### Fixed
- **AI Takeover Transition**: Replaced stepped native view resizing during AI PiP takeover with a GPU-composited FLIP animation and snapshot placeholder for smooth transitions.
- **Settings i18n & Layout**: Completed missing `en-US` and `zh-TW` translations in Settings → About and Settings → AI Collab, and fixed `.setmain .btn.sm` button text clipping (`Check for Updates`).
- **Live Icon Resolution**: Fixed missing `rootDomainOf` import in `src/main/ipc.js` so site icon resolution and live favicon caching update reliably.
- **Bing Search Redirect Loop**: Added `cn.bing.com` to smart-proxy direct domains and enabled bidirectional `cn.bing.com ↔ www.bing.com` redirect-loop fallback with `/search` path preservation.
- **Tests**: Expanded unit test suite to 15 tests including a full main-process boot & core IPC smoke test (`whenReady`, `store:get`, `badges:get`, `icon:resolve`, `before-quit`).

## [1.0.0] - 2026-12-17

### Added
- **V1.0 Public Release (Rebranded to Panvo)**: Unified product branding, light/dark macOS `.icns` icons, `package.json`, Settings → About, and `Info.plist` under **Panvo `V1.0` (`1.0.0`)**.
- **GitHub Releases Update Checker & SHA-256 Verification**:
  - Automatic startup and periodic background checks against GitHub Releases (with tag fallback), plus in-app update notification banner (**Download**, **Skip Version**, **Remind Later**).
  - DMG builds now generate a companion `.sha256` checksum file, and the updater module supports checksum asset discovery and local SHA-256 verification.
- **Structured Runtime Logs & Redacted Diagnostic Export**:
  - Daily-rotating main & renderer error logs (auto-pruned to 7 days) with one-click redacted `.json` / `.log` export under **Settings → About → Export Logs…**.
- **Security Hardening**:
  - Gated MCP `browser_eval` behind an explicit opt-in toggle in **Settings → AI Collab** (disabled by default).
  - Hardened Chromium `autoplay-policy` to `document-user-activation-required` and gated LAN HTTPS→HTTP fallback behind an explicit setting.
  - Vendored `electron-chrome-extensions` compatibility patches via `patches/` + `scripts/postinstall.js` and added GitHub Actions CI.

## [0.9.0] - 2026-12-15 (Pre-release, formerly Cayo)

### Added
- **Local MCP Server & AI Collaboration Container**: Built-in loopback MCP HTTP server (`127.0.0.1:19527/mcp`) with 15 CDP 1.3 browser tools, top-right PiP supervision, automatic login-form **Privacy Lock**, and one-click Human Takeover.
- **Smart Proxy & LAN Certificate Trust**: Automatic system proxy / PAC smart routing plus per-host fingerprint whitelist with confirmation prompts for LAN / NAS self-signed certificates.
- **Privacy Vault & Multi-Account Containers**: Passcode / Touch ID locked private bookmarks, `safeStorage` encrypted password vault with macOS Keychain sync, and isolated site containers.

## [0.8.0] - 2026-12-13 (Internal Beta, formerly Cayo)

### Added
- **Desktop Widgets & Launchpad**: Clock & Calendar (macOS Calendar sync), Weather, System Monitor (CPU / Memory / Disk / Network / Battery), Cross-site Media Controls, Pomodoro Timer, Sticky Notes, Workspaces, and fullscreen Launchpad.
- **Adaptive Tab Sleep & Chrome Extensions**: RAM-tier background tab suspension with domain whitelist, unpacked Chrome extension loader, and per-site toolbar extension pinning.

## [0.6.0] - 2026-12-10 (Early Prototype)

### Added
- Initial Chromium spatial desktop shell on macOS with draggable desktop icons, folder grouping, floating Dock, and multi-tab frameless web windows.

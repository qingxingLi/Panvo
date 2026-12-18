# Changelog

All notable changes to **Panvo** will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/).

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

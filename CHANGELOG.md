# Changelog

All notable changes to **Panvo** will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/).

## [1.0.14] - 2026-12-31

### Added
- **AI Manual Takeover & Playbook (PDCA) Upgrades**: Added an optional note field to the takeover overlay, allowed manual handback resume without a note, and expanded Playbook management dialogs with MCP fault tolerance; added a PDCA P0 execution-layer post-check signal with an anti-lazy takeover gate (unified silent-noop detection, `winId` alias resolution, and failed calls excluded from the gate).
- **Playbook Pre-Flight & Anti-Pattern Memory (P1/P2)**: Added a P1 pre-flight state alignment check with graceful dynamic-plan fallback (restricted to the first mutating step, tightened auth-redirect and path-segment matching, loading frames skipped), plus P2 high-confidence per-domain Anti-Pattern memory with auto-decay and targeted prompt injection.

### Changed
- **AI Drawer as a Top-Level Overlay**: Moved the AI drawer to a top-level `WebContentsView` overlay and synchronized its toggle animation with web-view freezing to remove jitter; eliminated the panel open flash by ordering bounds/radius before show and prewarming the hidden view.
- **Windows Top-Edge Bar & Resize Craft**: Retuned the Windows top-edge tab-bar reveal band, restored the Gaussian blur transition veil, and added offscreen pre-layout, resize-veil prewarming, and instant desktop grid layout pre-computation for smoother window resizes.
- **Overlay Shadows & Idle Performance**: Tightened alert shadows, added overlay CSP / drag / resize-blur synchronization with resize-veil timer guards, and paused idle orb animations on Windows while allowing background throttling when inactive.

### Fixed
- **Windows Fullscreen & Focus**: Fixed fullscreen focus loss, blank hover regions, video-exit white screen, the title bar being covered after leaving video fullscreen, `Esc` not exiting fullscreen, plus stale state when silently leaving fullscreen; refined the GPU FLIP fullscreen transition.
- **Clipboard & Bottom Toasts**: Restored the global copy toast for `Cmd/Ctrl+C` and `navigator.clipboard`, fixed the bottom toast being hidden behind web views, and corrected its CSS `opacity` being overridden to 0.

## [1.0.13] - 2026-12-28

### Added
- **Built-in AI Local Execution Tools**: Added opt-in `agent_run_shell`, `agent_run_code` (JavaScript / Python / Shell), and `agent_workspace_file` (`read` / `write` / `list` / `stat`) tools for Panvo AI with risk classification (`low` / `medium` / `high`), sensitive-path hard guards (including symlink resolution), secret scrubbing, and session-scoped approval grants.
- **Unified Liquid Glass Dual-Channel Approval UI & Trace Badges**: Unified local execution approvals and browser MCP approvals across both the top-right native overlay and inline chat approval cards with bidirectional sync and Panvo Liquid Glass styling; added approval decision badges and concrete action summaries to ThoughtChain execution records.

### Fixed
- **Window Drag / Resize Z-Order Occlusion**: Fixed an issue where dragging or resizing a window could let another stationary window's native `WebContentsView` paint over it; background web views now stay frozen throughout active drag/resize sessions.
- **Context Submenu Occlusion**: Included open context submenus (`.ctx-sub`) in floating overlay collision rects and re-ran `layoutViews()` on submenu open/close so nested right-click menus are never covered by underlying web windows.
- **macOS Release Packaging**: Switched the macOS Release workflow runner to `macos-15-intel` with an `arm64` architecture `lipo` guard and explicit ad-hoc signing to ensure reliable Apple Silicon builds.

## [1.0.12] - 2026-12-28

### Added
- **Built-in Panvo AI Assistant (Voice, Skills & Animated Avatar)**: Added AI voice input/speech, Skills support, and an animated avatar; upgraded the model picker (with dedicated tri-lingual i18n keys) and ThoughtChain nodes, adding opening/progress chat updates, queued message bar, multi-select history drawer, edit-and-resend, slash commands, and Markdown conversation export.
- **Multi-Page Context Citations & Compact Pill**: Added multi-page reference support with a compact single-line ellipsis pill above sent user bubbles to prevent long titles from overflowing, alongside window-focus and human-takeover loop improvements.
- **Session-Scoped Permissions & Dedicated Approval Overlay**: Added session-scoped authorization across 7 high-risk permission categories with a dedicated overlay approval prompt.
- **Extension Store Search & Install Progress Ring**: Enhanced Chrome Web Store search and added a live install progress ring.

### Changed
- **Windows Platform Enhancements**:
  - Switched to a dedicated Windows transparent-background icon, scaled main-window icons to Win32 HICON-safe **`256×256`** and tray icons to **`64×64`**, and enforced `PNG32:` 32-bit BGRA DIB frames in `scripts/build-ico.js` to eliminate blank Windows 11 taskbar placeholders.
  - Fixed Windows window-switching latency and hotkey focus loss.
  - Fixed Windows dock width calculation and dark-mode titlebar flicker.
  - Fixed Windows CI voice keep-alive tests failing on Unix shebang scripts, ensuring reliable x64/arm64 portable ZIP and NSIS installer builds.
- **New Squircle Icons & Relief Controls**: Replaced light/dark app icons with a new squircle design; added embossed relief styling to window toolbar icons and the navigation capsule alongside DESIGN V2.1 polish and adaptive window-bar tinting.
- **AI Panel & Multi-Tab Refinements**: Refined default AI window placement, blurred header styling, white panel frame, and skeuomorphic bubbles; isolated multi-tab and toolbar zones with smooth scrolling, enabled AI same-site tab reuse, preserved titles on tab sleep, and prioritized colored SVG and brand vector icons over proxy PNGs.

### Fixed
- **Extension Popups & Translator Compatibility**: Fixed standard extension popups losing their window frame, traffic lights, and reload bar after login; fixed translator extension compatibility, link handling, and locale adaptation alongside third-party assistant status and overlay refactoring.
- **Dark-Mode Flicker & AI Drawer Reliability**: Fixed dark-mode flicker, animation shadow snaps, light-page tab tint overrides, and history scroll restoration; fixed desktop-to-drawer PiP bounds/zoom, silent-wake races, screenshot retries, and stale PiP zoom or timers when AI windows sleep in the drawer.
- **Settings Layout & CI Unit-Test Hang**: Moved AI connection-test status below its label to prevent button wrapping; isolated Windows icon unit tests in a child process and cleaned up lingering timers in `ext-side-panel.js` and keep-alive sockets in `local-cmd.js` to eliminate cross-platform CI test hangs.

## [1.0.10] - 2026-12-25

### Added
- **Built-in Panvo AI Personal Assistant**: Ready-to-use Liquid Glass floating mini-window and desktop capsule launcher with BYO API keys (encrypted via OS `safeStorage` with per-provider key isolation), presets for DeepSeek, OpenAI, Anthropic, Gemini, Ollama, and custom OpenAI-compatible relays, live `/models` discovery, streaming thought chains, single-shot current-page citation, custom persona/name/avatar, unlimited execution steps, and silent background-drawer MCP orchestration.
- **One-Click Chrome Web Store Install & Rebuilt Panvo Store**: Native top-bar **Install to Panvo** button on Chrome Web Store detail pages supporting CRX3/CRX2 direct install while preserving official extension IDs; rebuilt Launchpad **Panvo Store** and Settings extension center with category filtering, official HD icon caching, true uninstall with Trash restore, and live cross-window sync.
- **Universal MV3 Compatibility Layer & Multi-Assistant Dock**: Removed the bundled forked extension in favor of stock store installs powered by a generic MV3 preload and dedicated Service Worker IPC bridge (`action.onClicked`, dynamic `setPopup`, real `chrome.downloads`, `contextMenus`, toolbar badges, isolated-world `chrome.scripting`, and cross-context `storage.session`); added a multi-assistant side-panel dock so multiple third-party AI extensions (Muse, Sider, Nanobrowser, etc.) run and minimize into independent orbs concurrently.
- **Network Privacy Controls (DoH & HTTPS-First)**: Added DNS over HTTPS (DoH) and HTTPS-First upgrade settings under **Settings → Browser & Network**.
- **Full Tri-Lingual i18n & System Locale Sync**: Migrated all renderer modules and `index.html` to a key-first tri-lingual architecture (`zh-CN` / `zh-TW` / `en-US`) with live system-locale switching and a zero-hardcoded-CJK CI gate.
- **Anti-Bot & Login Compatibility (Phase 1 & Phase 2)**: Added `src/main/anti-bot.js` covering major challenge and high-risk login/OAuth hosts, HTTPS-scoped Chrome `Sec-CH-UA*` Client Hints, cross-platform `navigator.userAgentData` alignment, and full CDP attach guards (`ANTI_BOT_CDP_BLOCKED`) across `local-cmd`, MCP, and the extension bridge.
- **AI Extension Role Isolation & Cross-Container Policy**: Automatically routes AI-role extensions into isolated containers, forbids fabricated `tabId`s (`R-ID-01`), supports single-shot explicit page snapshots, and enforces read-only cross-AI inspection with mandatory confirmation popups for writes while blocking personal/incognito access.

### Changed
- **UI Craft Pass Across 11 Built-in Apps**: Polished built-in apps, extension panels, fixed-size floating orbs (hover marquee scrolling & auto-dimming), top-bar AI button contrast, Dock animations, extension menu convergence, and standard extension popup frames.
- **OAuth Popups & Silent Background Drawer Execution**: Allowed OAuth/SSO popups in AI-managed windows to preserve `window.opener` and `postMessage`; defaulted built-in AI assistant windows to silent background drawer mode on both open and reuse, and hardened HUD overlays (skipping non-HTML/sleeping drawers, CSP `adoptedStyleSheets`, and always excluding HUD nodes from AX snapshots).
- **Gateway Snapshot/Read Slimming & Timeout Fast-Fallback**: Slimmed `/page/snapshot` and `/page/read` by filtering footer/ICP/SEO noise and defaulting to interactive viewport nodes, with fast timeout fallback on snapshots and screenshots.
- **Engineering Gates & Cross-Platform CI**: Added `AI_RULES` standards checks, visual pixel-diff baselines, `withNodeKeepAlive` (`R-TEST-01`) enforcement, and `windows-latest` CI matrix; updated `scripts/gen-release-notes.js` to prefer matching bilingual `CHANGELOG` sections.

### Fixed
- **Built-in AI Mini-Window & Sheet Interactions**: Fixed settings sheet button jitter, upward chat scroll fighting streaming deltas, orb dragging, and concurrent multi-slot side-panel close morph animations swallowing `onCommit`.
- **Extension Compatibility & Popup Stability**: Fixed MV3 extension click blanking, side-panel loading-veil stuck state, popup follow-window resize/zoom races, router destroy races, live locale drift, and CSP `frame-ancestors` blocking extension subframes.
- **HUD "Takeover" Button & Cross-Platform Unit Tests**: Fixed the `__PANVO_HUD_ACT__` console-message bridge with PiP wheel guard sync, and fixed cross-platform CI test assertions on Windows and Ubuntu.

## [1.0.9] - 2026-12-22

### Added
- **Theme Sweep Overlay & Synchronized Dark-Adapt Wipe**: Added a top-level `WebContentsView` theme-switch glow sweep (~1.2s, without freezing or blurring foreground web pages) synchronized with a top-down GPU wipe transition for webpage dark adaptation.
- **macOS-Style Frosted Muse Unread Banner**: Upgraded Muse unread alerts to a top-most frosted banner with smooth notification queuing.
- **Address Bar Autocomplete, Progress Bar & Tab Preview**: Added history/bookmark autocomplete in `.addr`, a smooth top loading progress bar, foreground/background tab open distinction, and hover link preview.
- **Windows Dual-Mode E2E Smoke Suite**: Added Windows iGPU real-device and CI Playwright Electron E2E smoke tests (`scripts/win-e2e-smoke.js`, `scripts/run-win-test.bat`, `.github/workflows/win-e2e.yml`).
- **Windows Tray Tips & Menu**: Added Windows minimize-to-tray notifications and tray menu actions.

### Changed
- **Default-On Web Dark Adaptation**: Enabled automatic webpage dark adaptation (`darkAdapt`) by default with improved native dark-site detection to avoid double inversion.
- **MCP Action Cache & Performance**: Hardened L1 per-site action cache (`mcp-action-cache.js`) with partition isolation, strict-match drift verification, audit stats isolation, `0o600` persistence, and container cleanup; narrowed `webRequest` interception for extensions without `webRequest` permissions, expanded preconnect/tracking rules, and cached zoom measurements.
- **Window & Renderer Modularization**: Split `src/main/windows.js` into `muse-drawer.js`, `win-fit.js`, and `win-tray.js`, and extracted `src/renderer/window-pop.js` from `renderer/windows.js`.
- **Locale-Aware Release Notes & Simplified READMEs**: **Settings → About → Current Version Release Notes** now prefers `CHANGELOG.zh-CN.md` for Chinese locales (falling back to `CHANGELOG.md` for English) and bundles both files into macOS and Windows installers; removed hardcoded version numbers from `README.md` and `README.zh-CN.md` in favor of wildcard download guidance.

### Fixed
- **Mini-Window Focus & IME Preservation**: Preserved mini-window focus and IME composition state during AI browser operations.
- **Muse Unread Alerts & Unified `.panvo-alert` UI**: Restored minimized Muse unread tracking via `MutationObserver` (`mutSeq` consumption and clean disconnect on `stopMuseOrbPoll`), and unified in-app unread alert cards with the standard `.panvo-alert` style.
- **GLSL `#define` Escaping & Window Switcher Icons**: Fixed GLSL `#define` newline escaping in the `themeSweepView` inline script, eliminated foreground webpage freeze during theme switching, and unified window switcher icon sources.
- **Cold-Start IPC Deadlock & AI Window Guards**: Fixed the 30-second cold-start delay caused by unhandled MV3 Service Worker `crx-i18n-bundle` sync IPC, hardened Muse Gateway attach and dual-platform patch bundling, and unified AI small-window action interception with isolated site preferences.
- **CI & Cross-Platform Tests**: Installed dependencies via `npm ci` before running unit tests in CI, and guarded POSIX `0600` file mode assertions on `win32`.

## [1.0.8] - 2026-12-21

### Added
- **Built-in Muse Assistant (Zero-Config, Login-to-Use)**: Bundled the Muse assistant extension (`extensions/muse-panvo-mod`) directly into both macOS and Windows installers with automatic startup loading—just sign in to your Muse account to invoke all browser collaboration tools immediately without manual MCP token or bridge configuration.
- **MCP Batching, Caching & Multi-AI Scoping**: Added `browser_batch` multi-step execution, DOM-epoch `browser_snapshot` caching (`forceRefresh` + compact unchanged `diff`), `browser_click` occlusion warnings (filtering internal `__panvo_*` overlays via `elementsFromPoint`), `browser_restore_windows` cap & drawer overflow, and `browser_list_windows({ onlyMine: true })`.
- **Native Top-Most Toast Overlay**: Upgraded bottom toast notifications (`toast()`) to a native transparent `WebContentsView` (`ctx.toastView`) pinned at the top of `raiseSystemOverlays()` so webpage windows never cover or clip toast pills.

### Fixed
- **Local Release Notes & Packaging**: Fixed regex escaping bug in `readCurrentReleaseNotes()` (`src/main/ipc-system.js`) and bundled `CHANGELOG.md` into macOS & Windows app packages so **Settings → About → Current Version Release Notes** displays reliably.
- **Muse Stability & Cold-Start**: Added cold-start gateway auto-rebind and automatic command-channel view rotation on `tabId` conflict.
- **MCP Approval & Screenshot Reliability**: Added pre-ask parameter validation, `browser_screenshot` `fromSurface: true` with `2800ms` timeout `capturePage()` fallback, and `mcp.test.js` server teardown plus GitHub Actions workflow timeout/concurrency guards.

## [1.0.7] - 2026-12-19

### Added
- **AI PiP Side Drawer & Liquid Glass UI**: Added `window-surface.js`, `ai-notify.js`, `ai-drawer.js`, `ai-animations.js`, `window-elements.js`, and `ai-drawer.css` with Liquid Glass styling, single-line drawer header, full-card click-to-expand, and 11 regression tests (`tests/ai-drawer.test.js`).
- **Smooth AI Window Choreography**: Replaced CRT power-off effect with pure GPU `transform + opacity` shrink-and-glide (`animateSmoothShrink`), added ribbon extract/collapse transitions, drawer card FLIP reflow, HTML diff caching with `is-entering` anti-flash arrival, and module-level `activeGlideMap` for concurrent PiP glides.

### Fixed
- **Desktop PiP Body Click-to-Expand**: Decoupled `ai-pip-clicked` (real `mouseDown` inside AI bounds via `input-event`) from `wc.on('focus')` so clicking a desktop PiP web body expands smoothly without triggering text selection or violating focus-isolation guards.
- **Takeover & Drawer Decoupling**: Decoupled drawer collapse from active pending takeovers (keeping `humanTakeover` / privacy lock active until explicit completion/cancel), fixed stale `is-fullscreen` class cleanup to `win-fs`, guarded `_layoutViewsNow` against `_pipFlipping`, and highlighted `eval` permission card primary buttons based on `mode`.

## [1.0.6] - 2026-12-19

### Changed
- **IPC & Test Suite Modularization**: Split monolithic `src/main/ipc.js` into 6 focused modules (`ipc-icons.js`, `ipc-widgets.js`, `ipc-settings.js`, `ipc-windows.js`, `ipc-extensions.js`, `ipc-system.js`) and split `tests/unit.test.js` into 5 modular test suites (`_electron-mock.js`, `core.test.js`, `mcp.test.js`, `main-boot.test.js`, `renderer.test.js`; 42 tests).
- **Desktop Context Menu Refresh**: Changed desktop right-click **Refresh** to reload only desktop UI data (widgets, pinned extension bars, and desktop icons) without closing open user or AI windows, skipping disabled calendar/weather widgets with async rejection guards.
- **Settings Feedback Contact**: Added feedback email entry in **Settings → About**.

### Fixed
- **macOS & Windows QA Audit (14 Fixes)**:
  - **P0**: Fixed macOS Settings → Permissions `ReferenceError: calCache is not defined` in `ipc-settings.js`; fixed Windows Chrome extension unzip path-traversal regex (`\\.\\.`) that falsely rejected valid extensions.
  - **P1**: Strictly isolated AI window `site:pref:set` / `site:pref:reset` from user site preferences; kept `pwdPromptView` and `extPopupView` overlays above always-on-top AI PiP supervisor windows; prevented repeated `powershell.exe` spawning on batteryless Windows desktops or network-stat timeouts; stored logical URLs instead of `data:text/html` error pages in `savedAiWindows`; cleaned up orphan windows and backfilled `winId`/`alias` audit fields when `browser_open` fails to load.
  - **P2**: Returned logical URLs in `browser_snapshot`/`browser_screenshot` on error pages; aligned Windows LAN error button target to `windowsdefender://network/`; bypassed cross-site interception when reloading from built-in error pages; protected async-mounted SPAs from HTTP ≥ 400 blank-page false positives; clamped `#panvo-alerts` offset on narrow viewports; made Windows extension install path matching case-insensitive; improved Windows packaging (`scripts/build-ico.js` cross-platform fallback, NSIS `PerMonitorV2` DPI, `APP_VI_VERSION` numeric version, and `app:drag` multi-DPI bounds preservation).
- **Error Pages & AI Window Isolation**: Added friendly diagnostic error pages for unreachable/failing sites, isolated AI windows from user window reuse and session snapshots, kept AI PiP supervisor windows above user web views, and unified level-1/level-2 context menu glass backdrop rendering (moving `.ctx-sub` blur to `::after` and syncing Dock submenu padding/radius).

## [1.0.5] - 2026-12-18

### Added
- **Windows x64 / arm64 Support**: Added Windows build pipeline (`scripts/build-win.js`, `scripts/build-ico.js`, `build/installer.nsi`), Windows system stats/proxy/shortcut adaptation, and unified GitHub Actions release workflow with bilingual release notes.
- **Per-Window Zoom Isolation & Settings Release Notes**: Isolated zoom levels per window and added safe Markdown rendering with full scrolling for GitHub release notes in **Settings → About**.

### Changed & Fixed
- **MCP Security & Modularization**: Split MCP into `mcp-auth.js`, `mcp-network.js`, `mcp-replay.js`, `mcp-tools.js`, `mcp-ax.js`, `mcp-recorder.js`, hardened upload/restore/auth/eval, and fixed 10 MCP QA issues plus blank-window CDP hang/crash.
- **Windows Stability & Polish**: Fixed main-process TDZ crash on Windows external URL launch, optimized Windows open/close animations and shortcuts, enlarged Windows icon fill, and fixed NSIS UTF-8 mojibake & HiDPI font.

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

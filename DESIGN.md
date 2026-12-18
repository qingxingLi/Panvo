# Panvo Design System (V1.0)

This document defines the visual language and interaction principles for **Panvo**, a macOS spatial Web OS browser.

## 1. Visual Direction
- **Spatial Desktop Canvas**: Web apps live as first-class icons and folders on a full-bleed macOS desktop backed by adaptive wallpapers (curated coastal/island wallpapers, Bing daily wallpapers, or user-selected local images).
- **Liquid Glass Surfaces**: Floating shells (Dock, top status bar, command palette, widgets, settings panels, and AI PiP chrome) use translucent frosted glass (`backdrop-filter: blur(...)`) with subtle specular borders and elevation shadows that adapt cleanly to both **Light** and **Dark** macOS appearances.
- **Typography**: macOS system stack (`-apple-system`, `SF Pro Display`, `PingFang SC`) with tabular numerals (`font-variant-numeric: tabular-nums`) for clocks, gauges, download speeds, and counters.

## 2. Core Surfaces & Layout
- **Desktop Grid**: Free-placement grid supporting single web app tiles, folder stacks, and live widgets (Clock & Calendar, Weather, System Monitor, Media Controls, Pomodoro, Sticky Notes, Workspaces, Recent Sites).
- **Floating Dock**: Centered bottom glass bar with configurable icon scale (`36px–64px`), live unread badges, running-window indicators, and quick system app triggers (Launchpad, Web Store, History, Downloads, Settings, Trash).
- **Web Windows**: Chromeless frameless-style macOS window chrome inside the spatial shell with multi-tab strip, compact URL bar, per-site controls (mobile/desktop/reader mode, proxy routing, extension pins, zoom), and keyboard tiling (`⌃ ⌥ ← / → / ↑ / ↓`).
- **Launchpad**: Fullscreen frosted overlay with instant search, custom bookmark folders, and passcode / Touch ID protected Privacy Vault.

## 3. AI Collaboration & Privacy UI
- **Non-Intrusive PiP**: AI-driven windows open in a compact top-right Picture-in-Picture container with a clear status pill and one-click **Focus / Take Over** controls.
- **Privacy Lock**: When login forms, 2FA prompts, or CAPTCHAs are detected, the window expands with an explicit human-takeover banner and blocks AI capture/input until the user clicks **Return Control to AI**.

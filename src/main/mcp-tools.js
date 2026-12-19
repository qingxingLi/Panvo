'use strict';

// AI-optimized MCP Tool Definitions, Scope Mapping, and Live HUD Labels for Panvo.
// Every tool description explicitly states WHEN to use it, WHEN NOT to use it,
// and concrete parameter examples so AI agents make accurate tool choices.

const TOOL_SCOPES = {
  // Read-only tools
  browser_list_windows: 'read',
  browser_snapshot: 'read',
  browser_screenshot: 'read',
  browser_get_logs: 'read',
  browser_task_status: 'read',
  browser_poll_events: 'read',
  browser_get_audit_logs: 'read',
  // Interactive tools
  browser_open: 'interact',
  browser_navigate: 'interact',
  browser_close: 'interact',
  browser_rename_window: 'interact',
  browser_set_window_location: 'interact',
  browser_restore_windows: 'interact',
  browser_release_window: 'interact',
  browser_click: 'interact',
  browser_type: 'interact',
  browser_paste: 'interact',
  browser_upload_file: 'interact',
  browser_key: 'interact',
  browser_scroll: 'interact',
  browser_wait: 'interact',
  browser_request_takeover: 'interact',
  browser_request_eval_permission: 'interact',
  browser_task_cancel: 'interact',
  browser_start_recording: 'interact',
  browser_stop_recording: 'interact',
  browser_replay_recording: 'interact',
  browser_subscribe_changes: 'interact',
  // Privileged / specialized scopes
  browser_eval: 'eval',
  browser_get_network: 'network',
  browser_intercept_network: 'network',
  browser_list_downloads: 'downloads',
};

// Tools that mutate or interact with a specific window and therefore enforce Window Ownership Lock
const WRITE_TOOLS = new Set([
  'browser_navigate',
  'browser_close',
  'browser_rename_window',
  'browser_set_window_location',
  'browser_click',
  'browser_type',
  'browser_paste',
  'browser_upload_file',
  'browser_key',
  'browser_scroll',
  'browser_eval',
  'browser_request_takeover',
  'browser_intercept_network',
  'browser_start_recording',
  'browser_stop_recording',
  'browser_replay_recording',
]);

const ALL_SCOPES = ['read', 'interact', 'eval', 'network', 'downloads', 'admin'];

const TOOL_DEFINITIONS = [
  {
    name: 'browser_list_windows',
    description:
      'List all open AI collaboration windows in Panvo, including each window\'s winId, alias, owner AI client, URL, title, container partition, display mode (pip/normal), location (desktop/drawer), rendering state (boolean), takeover status, and recording state. ' +
      'OWNERSHIP LOCK: Read-only tools (browser_list_windows, browser_snapshot, browser_screenshot, browser_get_logs, browser_get_network) can inspect any AI window; all write/mutating tools (navigate, click, type, paste, close, eval, upload, etc.) are strictly locked to the window\'s owner client unless released via browser_release_window. ' +
      'WHEN TO USE: Call this first at the start of a session to see if a window you need is already open (especially by alias) before calling browser_open. ' +
      'WHEN NOT TO USE: Do not poll this repeatedly to detect page changes — use browser_subscribe_changes + browser_poll_events instead.',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'browser_open',
    description:
      'Open a URL in a new AI collaboration window (isolated in your AI client\'s own cookie/session container) or focus/reuse an existing window matching the given alias. ' +
      'WHEN TO USE: Starting a new web task, opening a site, or naming a reusable workspace window via `alias` (e.g. `{"url": "https://github.com", "alias": "github"}`). ' +
      'WHEN NOT TO USE: If you already have a winId/alias and just want to change its URL, use browser_navigate.',
    inputSchema: {
      type: 'object',
      properties: {
        url: { type: 'string', description: 'URL to open (e.g. "https://github.com/pulls"). Defaults to "about:blank".' },
        alias: { type: 'string', description: 'Optional persistent name for this window (e.g. "github", "jira"). Can be passed in place of winId to all other tools and survives restarts.' },
        newWindow: { type: 'boolean', description: 'Force opening a new AI window instead of reusing an existing window owned by this client (default false).' },
        waitForLoad: { type: 'boolean', description: 'Wait for initial page load before returning (default true).' },
        timeoutMs: { type: 'number', description: 'Optional load timeout in ms (default 15000).' },
        width: { type: 'number', description: 'Optional window width in px (used when expanded out of PiP).' },
        height: { type: 'number', description: 'Optional window height in px.' },
        mode: { type: 'string', enum: ['pip', 'normal'], description: 'Initial display mode: "pip" (compact corner card, default) or "normal" (full desktop window).' },
      },
    },
  },
  {
    name: 'browser_navigate',
    description:
      'Navigate an existing AI window to a new URL, or trigger history back, forward, or reload. ' +
      'WHEN TO USE: Moving to a different page inside a window you own (example: `{"winId": "github", "url": "https://github.com/notifications"}` or `{"winId": "github", "action": "reload"}`). ' +
      'WHEN NOT TO USE: To click in-page SPA links/buttons, prefer browser_click so client-side state is preserved.',
    inputSchema: {
      type: 'object',
      properties: {
        winId: { type: 'string', description: 'Target window ID or alias.' },
        url: { type: 'string', description: 'Destination URL (required when action is omitted or "goto").' },
        action: { type: 'string', enum: ['goto', 'back', 'forward', 'reload'], description: 'Navigation action (default "goto").' },
      },
      required: ['winId'],
    },
  },
  {
    name: 'browser_close',
    description:
      'Close an AI collaboration window that you own. ' +
      'WHEN TO USE: Cleaning up temporary windows after finishing a task. ' +
      'WHEN NOT TO USE: Do not close windows owned by another AI client (will be rejected by ownership lock) or persistent aliased windows the user wants kept.',
    inputSchema: {
      type: 'object',
      properties: {
        winId: { type: 'string', description: 'Target window ID or alias.' },
      },
      required: ['winId'],
    },
  },
  {
    name: 'browser_rename_window',
    description:
      'Assign or update a persistent human-readable alias for an AI window so it can be referenced by name across turns and restored after Panvo restarts. ' +
      'Example: `{"winId": "w_123", "alias": "docs"}`.',
    inputSchema: {
      type: 'object',
      properties: {
        winId: { type: 'string', description: 'Current window ID or existing alias.' },
        alias: { type: 'string', description: 'New short alias (letters, numbers, hyphens, underscores, or Chinese characters).' },
      },
      required: ['winId', 'alias'],
    },
  },
  {
    name: 'browser_set_window_location',
    description:
      'Move an AI collaboration window between "desktop" (pinned on desktop, actively rendering) and "drawer" (stored in the side drawer, non-rendering sleep while keeping page state and CDP active). ' +
      'Example: `{"winId": "github", "location": "drawer"}`.',
    inputSchema: {
      type: 'object',
      properties: {
        winId: { type: 'string', description: 'Target window ID or alias.' },
        location: { type: 'string', enum: ['desktop', 'drawer'], description: 'Target container: "desktop" (pinned & rendering) or "drawer" (sleeping in side drawer).' },
      },
      required: ['winId', 'location'],
    },
  },
  {
    name: 'browser_restore_windows',
    description:
      'Reopen recently closed AI windows (within 24h, max 3 by default) that belong to YOUR AI client and are NOT already open. ' +
      'Stale entries older than 24 hours are automatically pruned. Use `listOnly: true` to inspect saved windows and `aliases` to pick specific ones. ' +
      'Parameters: `aliases` (array of alias names), `limit` (max recent windows to restore, default 3, max 10), `listOnly: true` (inspect without opening), `all: true` (cross-client restore; requires `admin` scope and preserves original window ownership), `clear: true` (wipe your own saved history; combine with `all: true` and `admin` scope to clear all clients). ' +
      'Examples: `{"listOnly": true}`, `{"aliases": ["github"]}`, `{"limit": 2}`, `{"clear": true}`.',
    inputSchema: {
      type: 'object',
      properties: {
        aliases: {
          type: 'array',
          items: { type: 'string' },
          description: 'Optional subset of aliases to restore selectively.',
        },
        limit: { type: 'number', description: 'Max recent closed windows to restore by default (default 3, max 10; windows older than 24h are pruned unless aliases or all: true is specified).' },
        all: { type: 'boolean', description: 'Include saved windows from other AI clients/partitions (requires `admin` scope; preserves original client ownership; default false).' },
        listOnly: { type: 'boolean', description: 'Return the list of saved windows without opening them (default false).' },
        clear: { type: 'boolean', description: 'Clear your own saved AI window records (or all clients when combined with `all: true` and `admin` scope; default false).' },
      },
    },
  },
  {
    name: 'browser_release_window',
    description:
      'Release your ownership lock on an AI window so other AI clients can interact with it, or claim an unlocked window. ' +
      'WHEN TO USE: Handing off a window in multi-AI collaboration (e.g. `{"winId": "github", "action": "release"}` or `{"winId": "github", "action": "claim"}`).',
    inputSchema: {
      type: 'object',
      properties: {
        winId: { type: 'string', description: 'Target window ID or alias.' },
        action: { type: 'string', enum: ['release', 'claim'], description: '"release" to unlock (default), or "claim" to take ownership of an unlocked window.' },
      },
      required: ['winId'],
    },
  },
  {
    name: 'browser_snapshot',
    description:
      'Capture a structured Accessibility Tree snapshot of the page with stable element refs (e1, e2, ...), roles, names, states, and optional diff against the previous snapshot. ' +
      'WHEN TO USE: Always call this BEFORE clicking or typing so you can pass reliable `ref` IDs to browser_click/browser_type/browser_paste (immune to SPA layout shifts). Pass `diff: true` after an action to see only what was added, removed, or changed. ' +
      'WHEN NOT TO USE: If you need to inspect visual layout, images, charts, or canvas content, use browser_screenshot instead.',
    inputSchema: {
      type: 'object',
      properties: {
        winId: { type: 'string', description: 'Target window ID or alias.' },
        diff: { type: 'boolean', description: 'If true, return a compact diff (added/removed/changed refs) compared to the last snapshot of this window.' },
        includeText: { type: 'boolean', description: 'Include a readable plain-text excerpt of the page (default true).' },
        maxNodes: { type: 'number', description: 'Maximum AX nodes to include (default 250, max 600).' },
      },
      required: ['winId'],
    },
  },
  {
    name: 'browser_screenshot',
    description:
      'Capture a screenshot of the AI window\'s visible viewport (default format: "jpeg", quality 80; pass `format: "png"` for lossless PNG) and return exact image metadata (`format`, `mimeType`, `width`, `height`, `viewport`, `devicePixelRatio`, `zoomFactor`) for accurate coordinate mapping. ' +
      'WHEN TO USE: Inspecting visual styling, charts, canvas, CAPTCHAs, or verifying visual layout when browser_snapshot is not enough. ' +
      'WHEN NOT TO USE: Do not use screenshots just to find button coordinates — use browser_snapshot + `ref` instead (faster, cheaper, and immune to reflow).',
    inputSchema: {
      type: 'object',
      properties: {
        winId: { type: 'string', description: 'Target window ID or alias.' },
        format: { type: 'string', enum: ['jpeg', 'png'], description: 'Image format: "jpeg" (default, smaller) or "png" (lossless).' },
        quality: { type: 'number', description: 'JPEG quality 10–100 (default 80; ignored for PNG).' },
        fullPage: { type: 'boolean', description: 'Capture beyond viewport (default false).' },
      },
      required: ['winId'],
    },
  },
  {
    name: 'browser_click',
    description:
      'Click an element in an AI window. Prefer `ref` from the latest browser_snapshot (resolves the live DOM node even if the SPA reflowed), falling back to CSS `selector` or viewport `x`/`y`. ' +
      'High-risk actions (submit, pay, checkout, delete, publish) automatically pause for user confirmation unless disabled in Settings; when confirmation is triggered, returns a `taskId` you can poll with browser_task_status. ' +
      'Example: `{"winId": "github", "ref": "e14"}`.',
    inputSchema: {
      type: 'object',
      properties: {
        winId: { type: 'string', description: 'Target window ID or alias.' },
        ref: { type: 'string', description: 'Stable element ref from browser_snapshot (e.g. "e14"). Preferred.' },
        selector: { type: 'string', description: 'CSS selector fallback (e.g. "button[type=submit]").' },
        x: { type: 'number', description: 'Viewport X coordinate fallback.' },
        y: { type: 'number', description: 'Viewport Y coordinate fallback.' },
        button: { type: 'string', enum: ['left', 'right', 'middle'], description: 'Mouse button (default "left").' },
        clickCount: { type: 'number', description: '1 for single click (default), 2 for double click.' },
        requireConfirm: { type: 'boolean', description: 'Force user confirmation before clicking even if not auto-detected as dangerous.' },
        confirmReason: { type: 'string', description: 'Optional human-readable explanation shown in the confirmation prompt.' },
        async: { type: 'boolean', description: 'If confirmation is required, return a taskId immediately (default true) instead of blocking.' },
      },
      required: ['winId'],
    },
  },
  {
    name: 'browser_type',
    description:
      'Focus an input element (by `ref` or `selector`) and type short text into it, optionally clearing existing text or pressing Enter to submit. ' +
      'WHEN TO USE: Short inputs like search boxes, usernames, filter fields (example: `{"winId": "github", "ref": "e6", "text": "panvo", "clear": true, "submit": true}`). ' +
      'WHEN NOT TO USE: For multi-line text, code blocks, Markdown, or rich-text editors (Monaco, CodeMirror, Notion, Slack), use browser_paste instead — it is instant and avoids editor auto-indent glitches.',
    inputSchema: {
      type: 'object',
      properties: {
        winId: { type: 'string', description: 'Target window ID or alias.' },
        ref: { type: 'string', description: 'Element ref from browser_snapshot. Preferred.' },
        selector: { type: 'string', description: 'CSS selector fallback.' },
        text: { type: 'string', description: 'Text to type.' },
        clear: { type: 'boolean', description: 'Select-all and clear existing text before typing (default false).' },
        submit: { type: 'boolean', description: 'Press Enter after typing (default false).' },
      },
      required: ['winId', 'text'],
    },
  },
  {
    name: 'browser_paste',
    description:
      'Instantly paste multi-line text, code, JSON, or rich text into the focused element or a target `ref`/`selector` using native paste / insertText semantics. ' +
      'WHEN TO USE: Code editors (Monaco, CodeMirror, Ace), rich-text editors (ProseMirror, Quill, Notion, Gmail compose), or any text longer than ~50 characters. ' +
      'Example: `{"winId": "editor", "ref": "e9", "text": "function hello() {\\n  return 42;\\n}", "clear": true}`.',
    inputSchema: {
      type: 'object',
      properties: {
        winId: { type: 'string', description: 'Target window ID or alias.' },
        ref: { type: 'string', description: 'Optional element ref from browser_snapshot to focus before pasting.' },
        selector: { type: 'string', description: 'Optional CSS selector to focus before pasting.' },
        text: { type: 'string', description: 'Text or code content to paste.' },
        clear: { type: 'boolean', description: 'Select-all and delete existing content before pasting (default false).' },
      },
      required: ['winId', 'text'],
    },
  },
  {
    name: 'browser_upload_file',
    description:
      'Upload one or more local files directly to a web page `<input type="file">` element via Chrome DevTools Protocol (no native OS file dialog needed, works on hidden file inputs too). ' +
      'SECURITY: Only files inside ~/Downloads (including the AI download directory) or system temporary directories (os.tmpdir / /tmp) are allowed; Documents, Desktop, media folders, and credential files (SSH/GPG/AWS keys, `.env*`, Keychains, Panvo/Cayo config & MCP tokens, browser Cookies/Login Data) are always blocked. ' +
      'Example: `{"winId": "colab", "files": ["/Users/me/Downloads/demo.wav"], "selector": "input[type=\\"file\\"]"}` or `{"winId": "colab", "ref": "e14", "files": ["/Users/me/Downloads/report.pdf"]}`.',
    inputSchema: {
      type: 'object',
      properties: {
        winId: { type: 'string', description: 'Target window ID or alias.' },
        files: { type: 'array', items: { type: 'string' }, description: 'Array of absolute local file paths to upload.' },
        filePath: { type: 'string', description: 'Single absolute local file path (shorthand for files: [filePath]).' },
        ref: { type: 'string', description: 'Optional element ref from browser_snapshot pointing to an <input type="file">.' },
        selector: { type: 'string', description: 'Optional CSS selector for the file input (defaults to `input[type="file"]`).' },
      },
      required: ['winId'],
    },
  },
  {
    name: 'browser_key',
    description:
      'Send a keyboard key or shortcut combination to the AI window. ' +
      'Supports single keys ("Enter", "Escape", "Tab", "Backspace", "ArrowDown") and modifier combos ("Meta+a", "Meta+k", "Control+Enter", "Shift+Tab"). ' +
      'Example: `{"winId": "github", "key": "Meta+k"}`.',
    inputSchema: {
      type: 'object',
      properties: {
        winId: { type: 'string', description: 'Target window ID or alias.' },
        key: { type: 'string', description: 'Key name or modifier combo (e.g. "Enter", "Escape", "Meta+a", "Control+s").' },
      },
      required: ['winId', 'key'],
    },
  },
  {
    name: 'browser_scroll',
    description:
      'Scroll the viewport or a specific scrollable container (`ref`/`selector`). ' +
      'Example: `{"winId": "docs", "deltaY": 600}` or `{"winId": "docs", "to": "bottom"}`.',
    inputSchema: {
      type: 'object',
      properties: {
        winId: { type: 'string', description: 'Target window ID or alias.' },
        ref: { type: 'string', description: 'Optional scrollable container ref.' },
        selector: { type: 'string', description: 'Optional scrollable container CSS selector.' },
        deltaX: { type: 'number', description: 'Horizontal scroll delta in px (default 0).' },
        deltaY: { type: 'number', description: 'Vertical scroll delta in px (positive = down, negative = up, default 500).' },
        to: { type: 'string', enum: ['top', 'bottom'], description: 'Jump directly to top or bottom of page/container.' },
      },
      required: ['winId'],
    },
  },
  {
    name: 'browser_wait',
    description:
      'Wait for a CSS selector, visible text, URL substring, or fixed milliseconds. ' +
      'WHEN TO USE: Short waits after clicks/navigations (1–10s). For long-running waits (>10s), pass `async: true` to get a `taskId` immediately and poll via browser_task_status, or use browser_subscribe_changes. ' +
      'Example: `{"winId": "github", "text": "Merge pull request", "timeoutMs": 8000}`.',
    inputSchema: {
      type: 'object',
      properties: {
        winId: { type: 'string', description: 'Target window ID or alias.' },
        selector: { type: 'string', description: 'Wait until this CSS selector exists in the DOM.' },
        text: { type: 'string', description: 'Wait until this substring appears in visible page text.' },
        urlIncludes: { type: 'string', description: 'Wait until the window URL contains this substring.' },
        ms: { type: 'number', description: 'Fixed delay in milliseconds (capped at 30000).' },
        timeoutMs: { type: 'number', description: 'Timeout in ms when waiting for a condition (default 10000, max 60000).' },
        async: { type: 'boolean', description: 'If true, return a taskId immediately and run the wait in the background.' },
      },
      required: ['winId'],
    },
  },
  {
    name: 'browser_eval',
    description:
      'Evaluate a JavaScript expression inside the AI window and return its JSON-serializable result. ' +
      'WHEN TO USE: Extracting structured data tables, reading custom DOM attributes, or running page diagnostics that browser_snapshot cannot express. ' +
      'WHEN NOT TO USE: Do not use eval for normal clicking/typing — use browser_click/browser_type/browser_paste. ' +
      'REQUIRES PERMISSION: Needs permanent `eval` scope OR an active temporary grant obtained via browser_request_eval_permission.',
    inputSchema: {
      type: 'object',
      properties: {
        winId: { type: 'string', description: 'Target window ID or alias.' },
        expression: { type: 'string', description: 'JS expression or IIFE to evaluate (supports async/await).' },
      },
      required: ['winId', 'expression'],
    },
  },
  {
    name: 'browser_request_eval_permission',
    description:
      'Request temporary JavaScript `eval` permission from the user when permanent `eval` is disabled or not in your token scopes. ' +
      'Shows an approval card in Panvo (Allow Once / Allow 5 min / Deny). ' +
      'PREFER ASYNC FOR LONG WAITS: Default `wait: false` returns a `taskId` immediately for polling via `browser_task_status(waitMs: 5000..15000)` so slow user responses do not hit MCP client timeouts or leave orphan pending tasks. ' +
      'Pass `wait: true` only for quick approvals (defaults to `timeoutSec: 45` when omitted) to block synchronously and return `{approved: true|false, status, mode, durationSec, ...}` reflecting the user\'s actual choice. ' +
      'Example: `{"winId": "app", "reason": "提取表格中隐藏的订单编号", "mode": "timed", "durationSec": 300, "wait": false}`.',
    inputSchema: {
      type: 'object',
      properties: {
        winId: { type: 'string', description: 'Target window ID or alias.' },
        reason: { type: 'string', description: 'Clear explanation shown to the user of why eval is needed.' },
        mode: { type: 'string', enum: ['once', 'timed'], description: '"once" for a single browser_eval call, or "timed" for a temporary time window (default "timed").' },
        durationSec: { type: 'number', description: 'Grant duration in seconds when mode is "timed" (default 300, max 1800).' },
        wait: { type: 'boolean', description: 'Wait synchronously until user approves, denies, or times out (default false; prefer false + browser_task_status polling when approval may take >45s).' },
        timeoutSec: { type: 'number', description: 'Wait timeout in seconds (defaults to 45 when wait: true, 300 when wait: false; max 600).' },
        async: { type: 'boolean', description: 'Legacy alias (inverse of wait). Prefer `wait: false` + browser_task_status for long waits.' },
      },
      required: ['winId', 'reason'],
    },
  },
  {
    name: 'browser_request_takeover',
    description:
      'Temporarily hand control of an AI window to the human user (expanding it to a full window and pausing CDP) for login, 2FA, CAPTCHA, or sensitive steps. ' +
      'PREFER ASYNC FOR LOGIN/2FA: Default `wait: false` returns a `taskId` immediately for polling via `browser_task_status(waitMs: 5000..15000)` so multi-step logins (>45s) do not trigger MCP client timeouts or leave orphan pending tasks. ' +
      'Pass `wait: true` only for short handoffs (defaults to `timeoutSec: 45` when omitted) to wait synchronously and return `{status: "completed"|"cancelled"|"timeout", winId, durationMs, url, title, annotations}`. If `status === "cancelled"`, do NOT re-prompt the user. ' +
      'Example: `{"winId": "douyin", "reason": "请点击获取验证码并完成登录", "wait": false}`.',
    inputSchema: {
      type: 'object',
      properties: {
        winId: { type: 'string', description: 'Target window ID or alias.' },
        reason: { type: 'string', description: 'Clear instruction shown to the user (e.g. "请完成登录和验证码").' },
        wait: { type: 'boolean', description: 'Wait synchronously until user completes, cancels, or times out (default false; prefer false + browser_task_status polling for flows >45s).' },
        timeoutSec: { type: 'number', description: 'Timeout in seconds (defaults to 45 when wait: true, 300 when wait: false; max 600).' },
        onTimeout: { type: 'string', enum: ['return', 'keep'], description: 'Action on timeout: "return" (default) returns window control to AI; "keep" keeps human takeover active.' },
        async: { type: 'boolean', description: 'Legacy alias (inverse of wait). Prefer `wait: false` + browser_task_status for long waits.' },
        timeoutMs: { type: 'number', description: 'Legacy timeout in ms (prefer `timeoutSec`).' },
      },
      required: ['winId', 'reason'],
    },
  },
  {
    name: 'browser_task_status',
    description:
      'Check the current status and result of an asynchronous task (`taskId`) returned by browser_request_takeover, browser_request_eval_permission, browser_click (dangerous confirmation), or browser_wait(async=true). ' +
      'Optional `waitMs` (0–15000) lets you long-poll cleanly without busy-looping. ' +
      'Example: `{"taskId": "task_1", "waitMs": 5000}`.',
    inputSchema: {
      type: 'object',
      properties: {
        taskId: { type: 'string', description: 'Task ID returned by an async tool call. Omit to list recent tasks.' },
        waitMs: { type: 'number', description: 'Optional long-poll wait in ms (default 0, max 15000) until status changes.' },
      },
    },
  },
  {
    name: 'browser_task_cancel',
    description:
      'Cancel a pending or running async task (e.g. an abandoned takeover request, approval prompt, or background wait).',
    inputSchema: {
      type: 'object',
      properties: {
        taskId: { type: 'string', description: 'Task ID to cancel.' },
      },
      required: ['taskId'],
    },
  },
  {
    name: 'browser_get_logs',
    description:
      'Read captured browser console logs (log/warn/error) and uncaught JavaScript exceptions from an AI window. ' +
      'WHEN TO USE: Debugging frontend errors after an interaction or page load.',
    inputSchema: {
      type: 'object',
      properties: {
        winId: { type: 'string', description: 'Target window ID or alias.' },
        level: { type: 'string', enum: ['all', 'error', 'warn', 'log'], description: 'Filter by log level (default "all").' },
        limit: { type: 'number', description: 'Max entries to return (default 50).' },
        clear: { type: 'boolean', description: 'Clear buffered logs after reading (default false).' },
      },
      required: ['winId'],
    },
  },
  {
    name: 'browser_get_network',
    description:
      'Inspect captured HTTP/XHR/Fetch network requests and responses (method, URL, status, duration, mimeType, headers, optional response body) without opening DevTools. ' +
      'WHEN TO USE: Debugging API failures (4xx/5xx), checking payloads, or verifying backend calls after clicking a button. ' +
      'Example: `{"winId": "app", "urlIncludes": "/api/", "statusMin": 400, "includeBody": true}`.',
    inputSchema: {
      type: 'object',
      properties: {
        winId: { type: 'string', description: 'Target window ID or alias.' },
        urlIncludes: { type: 'string', description: 'Filter requests whose URL contains this substring.' },
        method: { type: 'string', description: 'Filter by HTTP method (e.g. "POST", "GET").' },
        statusMin: { type: 'number', description: 'Filter by minimum HTTP status code (e.g. 400 for errors only).' },
        includeBody: { type: 'boolean', description: 'Fetch response body for matched requests (up to 16KB each, default false).' },
        limit: { type: 'number', description: 'Max requests to return (default 40, max 200).' },
        clear: { type: 'boolean', description: 'Clear captured network log after reading (default false).' },
      },
      required: ['winId'],
    },
  },
  {
    name: 'browser_intercept_network',
    description:
      'Add, list, or clear CDP Fetch network interception rules on an AI window to block matching URLs or return mocked HTTP responses. ' +
      'WHEN TO USE: Testing error states, mocking backend APIs, or blocking noisy trackers/analytics. ' +
      'Example: `{"winId": "app", "action": "add", "urlPattern": "*api/v1/user*", "mock": {"status": 200, "contentType": "application/json", "body": "{\\"ok\\":true}"}}`.',
    inputSchema: {
      type: 'object',
      properties: {
        winId: { type: 'string', description: 'Target window ID or alias.' },
        action: { type: 'string', enum: ['add', 'list', 'clear'], description: 'Operation to perform (default "list").' },
        urlPattern: { type: 'string', description: 'Wildcard URL pattern to match (e.g. "*api/orders*"). Required for action="add".' },
        block: { type: 'boolean', description: 'If true, fail matching requests immediately.' },
        mock: {
          type: 'object',
          description: 'Custom mocked response when block is false.',
          properties: {
            status: { type: 'number' },
            contentType: { type: 'string' },
            body: { type: 'string' },
          },
        },
      },
      required: ['winId'],
    },
  },
  {
    name: 'browser_start_recording',
    description:
      'Start recording the human user\'s clicks, inputs, key presses, and navigations inside an AI window so the AI can learn and replay the workflow later. ' +
      'WHEN TO USE: When the user wants to demonstrate a multi-step UI flow once for you to automate.',
    inputSchema: {
      type: 'object',
      properties: {
        winId: { type: 'string', description: 'Target window ID or alias.' },
        name: { type: 'string', description: 'Optional label for this recording session (e.g. "export-weekly-report").' },
      },
      required: ['winId'],
    },
  },
  {
    name: 'browser_stop_recording',
    description:
      'Stop an active recording on an AI window, persist the captured semantic steps under `name`, and return the recorded workflow.',
    inputSchema: {
      type: 'object',
      properties: {
        winId: { type: 'string', description: 'Target window ID or alias.' },
        name: { type: 'string', description: 'Name to save the recording under (overrides start name if provided).' },
      },
      required: ['winId'],
    },
  },
  {
    name: 'browser_replay_recording',
    description:
      'Replay a previously saved user recording by `name` (or an explicit `steps` array) inside an AI window, optionally substituting `{{var}}` placeholders via `variables`. ' +
      'Example: `{"winId": "erp", "name": "export-weekly-report", "variables": {"month": "2026-12"}}`.',
    inputSchema: {
      type: 'object',
      properties: {
        winId: { type: 'string', description: 'Target window ID or alias.' },
        name: { type: 'string', description: 'Saved recording name to replay (omit to list available recordings if steps not given).' },
        steps: { type: 'array', description: 'Optional inline step array instead of a saved recording name.' },
        variables: { type: 'object', description: 'Optional key-value map to substitute {{key}} placeholders in input steps.' },
        stepDelayMs: { type: 'number', description: 'Delay between replayed steps in ms (default 350).' },
      },
      required: ['winId'],
    },
  },
  {
    name: 'browser_subscribe_changes',
    description:
      'Subscribe to live page change events on an AI window (`url`, `title`, `load`, `dom`, `console`, `network`, `download`, `takeover`, or `*`). ' +
      'DOM EVENTS: `dom` emits separate `form_input`/`form_change` events for form controls and `mutation` events with both `sample` (latest) and `samples` (up to 10 distinct text/visibility changes per ~400ms window). For waiting on a specific completion text, selector, or URL, prefer `browser_wait` (`text` / `selector` / `urlIncludes`). ' +
      'Events are pushed to SSE clients connected to `GET /mcp` and buffered for `browser_poll_events`. ' +
      'Example: `{"winId": "app", "events": ["url", "dom", "download"]}`.',
    inputSchema: {
      type: 'object',
      properties: {
        winId: { type: 'string', description: 'Target window ID or alias.' },
        events: {
          type: 'array',
          items: { type: 'string', enum: ['url', 'title', 'load', 'dom', 'console', 'network', 'download', 'takeover', '*'] },
          description: 'Event types to watch (default ["url", "title", "load", "dom", "console", "network", "download", "takeover"]).',
        },
        action: { type: 'string', enum: ['subscribe', 'unsubscribe', 'list'], description: 'Action (default "subscribe").' },
        subId: { type: 'string', description: 'Subscription ID when action is "unsubscribe".' },
      },
      required: ['winId'],
    },
  },
  {
    name: 'browser_poll_events',
    description:
      'Drain queued page-change events for a subscription (`subId`) or window (`winId`). ' +
      'Supports optional `waitMs` (0–15000) for clean long-polling until an event arrives.',
    inputSchema: {
      type: 'object',
      properties: {
        subId: { type: 'string', description: 'Subscription ID returned by browser_subscribe_changes.' },
        winId: { type: 'string', description: 'Optional window ID/alias if polling all subscriptions on a window.' },
        waitMs: { type: 'number', description: 'Optional long-poll wait in ms (default 0, max 15000).' },
      },
    },
  },
  {
    name: 'browser_list_downloads',
    description:
      'List files downloaded from AI windows, including each file\'s exact local `savePath`, filename, state (progressing/completed/interrupted), receivedBytes, totalBytes, mimeType, and source URL. ' +
      'WHEN TO USE: Right after clicking an export/download button so you know the exact local file path without guessing.',
    inputSchema: {
      type: 'object',
      properties: {
        winId: { type: 'string', description: 'Optional window ID/alias filter.' },
        limit: { type: 'number', description: 'Max downloads to return (default 20).' },
      },
    },
  },
  {
    name: 'browser_get_audit_logs',
    description:
      'Retrieve recent AI operation audit logs showing which AI client called which tool on which window, with status and duration.',
    inputSchema: {
      type: 'object',
      properties: {
        clientName: { type: 'string', description: 'Optional filter by AI client name.' },
        winId: { type: 'string', description: 'Optional filter by window ID or alias.' },
        tool: { type: 'string', description: 'Optional filter by tool name.' },
        limit: { type: 'number', description: 'Max log entries to return (default 50, max 200).' },
      },
    },
  },
];

function shortText(s, max = 18) {
  const t = String(s || '').replace(/\s+/g, ' ').trim();
  return t.length > max ? t.slice(0, max) + '…' : t;
}

function hostOf(u) {
  try { return new URL(u).hostname.replace(/^www\./, ''); } catch { return shortText(u, 22); }
}

function formatHudAction(toolName, args = {}, refMeta = null) {
  const label = refMeta?.name || refMeta?.text || args.ref || args.selector || '';
  switch (toolName) {
    case 'browser_open': return `正在打开 ${hostOf(args.url || 'about:blank')}`;
    case 'browser_navigate':
      if (args.action === 'back') return '正在返回上一页';
      if (args.action === 'forward') return '正在前进到下一页';
      if (args.action === 'reload') return '正在刷新页面';
      return `正在前往 ${hostOf(args.url)}`;
    case 'browser_snapshot': return args.diff ? '正在比对页面变化' : '正在读取页面结构';
    case 'browser_screenshot': return '正在截取画面';
    case 'browser_click': return label ? `正在点击「${shortText(label)}」` : '正在点击页面';
    case 'browser_type': return `正在输入文本 (${String(args.text || '').length}字)`;
    case 'browser_paste': return `正在粘贴文本 (${String(args.text || '').length}字)`;
    case 'browser_upload_file': return `正在上传 ${(Array.isArray(args.files) ? args.files.length : (args.filePath ? 1 : 0)) || 1} 个文件`;
    case 'browser_key': return `正在按键 ${args.key || ''}`;
    case 'browser_scroll': return '正在滚动页面';
    case 'browser_wait': return args.text ? `等待「${shortText(args.text, 14)}」` : '正在等待页面就绪';
    case 'browser_eval': return '正在执行页面脚本';
    case 'browser_request_eval_permission': return args.wait ? 'AI 等待你操作' : '正在申请脚本执行权限';
    case 'browser_request_takeover': return 'AI 等待你操作';
    case 'browser_get_network': return '正在查看网络请求';
    case 'browser_intercept_network': return '正在配置网络拦截';
    case 'browser_start_recording': return '正在录制你的操作';
    case 'browser_stop_recording': return '已停止录制';
    case 'browser_replay_recording': return `正在回放「${shortText(args.name || '流程', 14)}」`;
    case 'browser_set_window_location': return args.location === 'drawer' ? '正在收进抽屉' : '正在固定到桌面';
    case 'browser_subscribe_changes': return '已开启页面变化监听';
    case 'browser_list_downloads': return '正在检查下载文件';
    default: return `正在执行 ${toolName.replace(/^browser_/, '')}`;
  }
}

module.exports = {
  TOOL_DEFINITIONS,
  TOOL_SCOPES,
  WRITE_TOOLS,
  ALL_SCOPES,
  formatHudAction,
};

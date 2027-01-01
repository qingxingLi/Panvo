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
  browser_set_window_mode: 'interact',
  browser_set_window_location: 'interact',
  browser_restore_windows: 'interact',
  browser_release_window: 'interact',
  browser_click: 'interact',
  browser_type: 'interact',
  browser_paste: 'interact',
  browser_upload_file: 'interact',
  browser_key: 'interact',
  browser_scroll: 'interact',
  browser_batch: 'interact',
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
  // Controlled local command & workspace file tools (default deny, container-scoped)
  local_run_shell: 'local_exec',
  local_run_code: 'local_exec',
  local_workspace_file: 'local_exec',
};

const LOCAL_EXEC_TOOLS = new Set([
  'local_run_shell',
  'local_run_code',
  'local_workspace_file',
]);

// Tools that mutate or interact with a specific window and therefore enforce Window Ownership Lock
const WRITE_TOOLS = new Set([
  'browser_navigate',
  'browser_close',
  'browser_rename_window',
  'browser_set_window_mode',
  'browser_set_window_location',
  'browser_click',
  'browser_type',
  'browser_paste',
  'browser_upload_file',
  'browser_key',
  'browser_scroll',
  'browser_batch',
  'browser_eval',
  'browser_request_takeover',
  'browser_intercept_network',
  'browser_start_recording',
  'browser_stop_recording',
  'browser_replay_recording',
]);

const ALL_SCOPES = ['read', 'interact', 'eval', 'network', 'downloads', 'local_exec', 'admin'];

const TOOL_DEFINITIONS = [
  {
    name: 'browser_list_windows',
    description:
      'List all open AI collaboration windows and tabs in Panvo, including each tab\'s winId, alias, owner AI client, URL, title, container partition, display mode (pip/normal), location (desktop/drawer), rendering state (boolean), takeover status, and recording state. ' +
      'MULTI-TAB MODEL: Panvo AI windows natively support multiple tabs; each tab has its own `winId` (and optional `alias`) that you can target directly. ' +
      'OWNERSHIP LOCK: Read-only tools (browser_list_windows, browser_snapshot, browser_screenshot, browser_get_logs, browser_get_network) can inspect any AI window; all write/mutating tools (navigate, click, type, paste, close, eval, upload, etc.) are strictly locked to the window\'s owner client unless released via browser_release_window. ' +
      'WHEN TO USE: Call this first at the start of a session to see if a window/tab you need is already open (especially by alias) before calling browser_open. ' +
      'WHEN NOT TO USE: Do not poll this repeatedly to detect page changes — use browser_subscribe_changes + browser_poll_events instead.',
    inputSchema: {
      type: 'object',
      properties: {
        onlyMine: { type: 'boolean', description: 'Only return AI windows owned by the current client (default false).' },
      },
    },
  },
  {
    name: 'browser_open',
    description:
      'Open a URL in a new AI collaboration window/tab (isolated in your AI client\'s own cookie/session container) or focus/reuse an existing tab matching the given alias. ' +
      'MULTI-TAB SUPPORT: Panvo AI windows natively support multiple tabs! Calling `browser_open` with `newWindow: true` or a new unique `alias` (e.g. `{"url": "https://github.com/org/repo/issues", "alias": "github-issues"}`) for another URL on the SAME site automatically opens it as a new tab inside the same site\'s AI window. To explicitly open a new tab inside a specific existing AI window (even for a different site), pass `inWindow` (that window\'s `winId` or `alias`). Each tab gets its own `winId` that you can inspect, navigate, or switch to. ' +
      'WHEN TO USE: Starting a new web task, opening additional tabs in an AI window, or naming reusable tabs via `alias`. ' +
      'WHEN NOT TO USE: If you already have a winId/alias and just want to change its URL in-place, use browser_navigate. Never use browser_key("Meta+t"/"Control+t") to open tabs — always use browser_open.',
    inputSchema: {
      type: 'object',
      properties: {
        url: { type: 'string', description: 'URL to open (e.g. "https://github.com/pulls", or a local file:// URL / path inside this container\'s authorized workspace folders). Defaults to "about:blank".' },
        alias: { type: 'string', description: 'Optional persistent name for this window/tab (e.g. "github", "github-issues", "jira"). Passing a new alias on the same site opens a new tab in that site\'s window.' },
        newWindow: { type: 'boolean', description: 'Open a new tab/window instead of reusing an existing window owned by this client (same-site URLs automatically group as tabs in the same AI window; default false).' },
        inWindow: { type: 'string', description: 'Optional existing AI window ID or alias to explicitly attach this URL as a new tab inside that window (works across different sites too).' },
        waitForLoad: { type: 'boolean', description: 'Wait for initial page load before returning (default true).' },
        timeoutMs: { type: 'number', description: 'Optional load timeout in ms (default 15000).' },
        width: { type: 'number', description: 'Optional window width in px (used when expanded out of PiP).' },
        height: { type: 'number', description: 'Optional window height in px.' },
        mode: { type: 'string', enum: ['pip', 'normal'], description: 'Initial display mode: "pip" (compact corner card, default) or "normal" (full desktop window).' },
        temporary: { type: 'boolean', description: 'Set true when opening a temporary lookup/helper window solely to finish an intermediate step; close it via browser_close once done (also enables faster 2-minute idle auto-cleanup).' },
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
      'WHEN TO USE: Mandatory for cleaning up temporary lookup/helper windows once a task completes so idle AI windows do not consume memory. ' +
      'WHEN NOT TO USE: Do not close windows owned by another AI client (will be rejected by ownership lock), windows awaiting human takeover, or deliverable windows the user explicitly asked to keep open.',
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
    name: 'browser_set_window_mode',
    description:
      'Switch an existing AI collaboration window between compact PiP card ("pip") and full normal desktop window ("normal"). ' +
      'WHEN TO USE: Expanding a floating PiP AI window to a full desktop window (or shrinking it back to PiP) when the user asks to enlarge/expand/restore the window. ' +
      'Example: `{"winId": "github", "mode": "normal"}`.',
    inputSchema: {
      type: 'object',
      properties: {
        winId: { type: 'string', description: 'Target window ID or alias.' },
        mode: { type: 'string', enum: ['pip', 'normal'], description: 'Target display mode: "normal" (expanded desktop window) or "pip" (compact corner card).' },
      },
      required: ['winId', 'mode'],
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
      'Capture a structured page snapshot with stable element refs (e1, e2, ...), roles, names, states, and optional diff against the previous snapshot. ' +
      'FAST SCOPING FOR HEAVY SPAs: On complex pages (e.g. Douyin, SaaS dashboards), pass `query` (e.g. `"发布"` or `"封面"` for instant ~20ms in-page text/role lookup), `viewportOnly: true`, `interactiveOnly: true`, or a CSS `selector` (e.g. `"main"`, `"form"`) to use the fast DOM channel instead of scanning the entire document. When a visible modal dialog is open and no `selector` is given, `focusModal: true` (default) automatically scopes to the topmost modal and merges new refs into existing page refs without discarding prior refs. With `diff: true`, unchanged pages hit an in-page DOM epoch cache and return `unchanged: true` immediately. ' +
      'WHEN TO USE: Call before interacting with a new page or modal, or use `query` to find a specific control fast. ' +
      'WHEN NOT TO USE: Do NOT re-snapshot after every single input field in a same-page form — reuse existing refs or batch them with `browser_batch`. For visual layout/charts/canvas, use browser_screenshot.',
    inputSchema: {
      type: 'object',
      properties: {
        winId: { type: 'string', description: 'Target window ID or alias.' },
        diff: { type: 'boolean', description: 'If true, return a compact diff (added/removed/changed refs) compared to the last snapshot of this window (skips innerText and returns unchanged: true immediately if DOM epoch did not change).' },
        query: { type: 'string', description: 'Fast in-page text/role/placeholder filter (e.g. "发布", "封面", "标题"). Routes directly to the fast DOM channel (~20ms) and merges matched refs into existing same-page refs.' },
        selector: { type: 'string', description: 'Optional CSS selector to scope the snapshot to a specific container (e.g. "main", "form", "[role=dialog]"). Merges new refs with existing same-page refs.' },
        viewportOnly: { type: 'boolean', description: 'Only include elements currently visible in the viewport (fast path for heavy SPAs, default false).' },
        interactiveOnly: { type: 'boolean', description: 'Only include interactive controls (buttons, links, inputs, tabs, etc.), omitting static headings/regions (default false).' },
        focusModal: { type: 'boolean', description: 'Automatically focus only the topmost visible modal dialog when present and no selector is specified (default true).' },
        includeText: { type: 'boolean', description: 'Include a readable plain-text excerpt of the page (default true; ignored when diff or query is set).' },
        forceRefresh: { type: 'boolean', description: 'Bypass the in-page DOM epoch cache and force a fresh snapshot (default false).' },
        maxNodes: { type: 'number', description: 'Maximum nodes to include (default 250, max 600).' },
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
      'Click an element in an AI window. Prefer `ref` from the latest browser_snapshot (resolves the live DOM node and auto-heals across React/Vue re-renders), falling back to CSS `selector` or viewport `x`/`y`. ' +
      'Returns lightweight `pageChanges` (`urlChanged`, `domChanged`, `modalOpen`, `toasts`) so you immediately see navigation, modal opens, or toast notices without blind re-snapshots. For multi-step sequences (e.g. click + type + click), prefer `browser_batch`. ' +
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
      'WHEN TO USE: Single short input like a search box or filter field (example: `{"winId": "github", "ref": "e6", "text": "panvo", "clear": true, "submit": true}`). Existing same-page refs stay valid after typing, so do not re-snapshot between fields. ' +
      'WHEN NOT TO USE: For filling multiple form fields at once, use `browser_batch`. For multi-line text, code blocks, Markdown, or rich-text editors, use `browser_paste`.',
    inputSchema: {
      type: 'object',
      properties: {
        winId: { type: 'string', description: 'Target window ID or alias.' },
        ref: { type: 'string', description: 'Element ref from browser_snapshot. Preferred.' },
        selector: { type: 'string', description: 'CSS selector fallback.' },
        text: { type: 'string', description: 'Text to type.' },
        clear: { type: 'boolean', description: 'Select-all and clear existing text before typing (default false).' },
        submit: { type: 'boolean', description: 'Press Enter after typing (default false).' },
        requireConfirm: { type: 'boolean', description: 'Force user confirmation before typing.' },
        confirmReason: { type: 'string', description: 'Optional reason shown in the confirmation prompt.' },
      },
      required: ['winId', 'text'],
    },
  },
  {
    name: 'browser_paste',
    description:
      'Instantly paste multi-line text, code, JSON, or rich text into the focused element or a target `ref`/`selector` using native paste / insertText semantics. ' +
      'WHEN TO USE: Code editors (Monaco, CodeMirror, Ace), rich-text editors (ProseMirror, Quill, Notion, Gmail compose), or any text longer than ~50 characters. Existing same-page refs stay valid after pasting; for multi-field forms, prefer `browser_batch`. ' +
      'Example: `{"winId": "editor", "ref": "e9", "text": "function hello() {\\n  return 42;\\n}", "clear": true}`.',
    inputSchema: {
      type: 'object',
      properties: {
        winId: { type: 'string', description: 'Target window ID or alias.' },
        ref: { type: 'string', description: 'Optional element ref from browser_snapshot to focus before pasting.' },
        selector: { type: 'string', description: 'Optional CSS selector to focus before pasting.' },
        text: { type: 'string', description: 'Text or code content to paste.' },
        clear: { type: 'boolean', description: 'Select-all and delete existing content before pasting (default false).' },
        requireConfirm: { type: 'boolean', description: 'Force user confirmation before pasting.' },
        confirmReason: { type: 'string', description: 'Optional reason shown in the confirmation prompt.' },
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
      'Send a keyboard key or shortcut combination to the webpage inside an AI window. ' +
      'Supports single keys ("Enter", "Escape", "Tab", "Backspace", "ArrowDown") and modifier combos ("Meta+a", "Meta+k", "Control+Enter", "Shift+Tab"). ' +
      'WHEN NOT TO USE: Browser-chrome shortcuts like Meta+t / Control+t will NOT open new tabs — use `browser_open` (with `newWindow: true`, a new `alias`, or `inWindow`) to open new tabs. ' +
      'Example: `{"winId": "github", "key": "Meta+k"}`.',
    inputSchema: {
      type: 'object',
      properties: {
        winId: { type: 'string', description: 'Target window ID or alias.' },
        key: { type: 'string', description: 'Key name or modifier combo (e.g. "Enter", "Escape", "Meta+a", "Control+s").' },
        requireConfirm: { type: 'boolean', description: 'Force user confirmation before pressing the key.' },
        confirmReason: { type: 'string', description: 'Optional reason shown in the confirmation prompt.' },
      },
      required: ['winId', 'key'],
    },
  },
  {
    name: 'browser_scroll',
    description:
      'Scroll the viewport or a specific scrollable container (`ref`/`selector`). ' +
      'Returns `moved`, `position`, `delta`, `atTop`, `atBottom`, `progressPct`, `hint`, and lightweight `pageChanges` so you know immediately whether scrolling moved or reached the boundary without blind repeated `browser_snapshot` calls. ' +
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
        requireConfirm: { type: 'boolean', description: 'Force user confirmation before scrolling.' },
        confirmReason: { type: 'string', description: 'Optional reason shown in the confirmation prompt.' },
      },
      required: ['winId'],
    },
  },
  {
    name: 'browser_batch',
    description:
      'Execute a sequence of up to 25 interactive steps (`click`, `type`, `paste`, `key`, `scroll`, `wait`, `navigate`) in a single tool call with zero extra LLM round-trips (auto-reuses verified per-site action cache for `query` steps), optionally capturing a compact snapshot at the end. ' +
      'WHEN TO USE: Filling multi-field forms (title + description + tags), clicking a button then waiting and typing, or any deterministic multi-step UI flow on heavy SPAs (e.g. Douyin Creator, SaaS consoles). ' +
      'SAFETY: Enforces window ownership lock, tool permissions, and dangerous-action confirmation on every `click` step (pauses cleanly if a dangerous button is reached). ' +
      'Example: `{"winId": "douyin", "steps": [{"action": "type", "ref": "e12", "text": "标题", "clear": true}, {"action": "paste", "ref": "e15", "text": "正文内容"}, {"action": "click", "ref": "e20"}], "snapshotAfter": true, "snapshotOptions": {"viewportOnly": true, "interactiveOnly": true}}`.',
    inputSchema: {
      type: 'object',
      properties: {
        winId: { type: 'string', description: 'Target window ID or alias.' },
        steps: {
          type: 'array',
          description: 'Ordered list of steps (1–25). Each step requires `action` ("click" | "type" | "paste" | "key" | "scroll" | "wait" | "navigate") plus that action\'s parameters.',
          items: {
            type: 'object',
            properties: {
              action: { type: 'string', enum: ['click', 'type', 'paste', 'key', 'scroll', 'wait', 'navigate'] },
              url: { type: 'string', description: 'Target URL when action is "navigate" (also useful inside a fallback step).' },
              ref: { type: 'string' },
              selector: { type: 'string' },
              query: { type: 'string', description: 'Fast in-page text/role lookup (with clickable-card fallback) to target an element directly without a prior browser_snapshot.' },
              visibleOnly: { type: 'boolean', description: 'Prefer visible in-viewport elements when resolving query (default true).' },
              x: { type: 'number' },
              y: { type: 'number' },
              button: { type: 'string', enum: ['left', 'right', 'middle'] },
              clickCount: { type: 'number' },
              text: { type: 'string' },
              clear: { type: 'boolean' },
              submit: { type: 'boolean' },
              key: { type: 'string' },
              modifiers: { type: 'array', items: { type: 'string' } },
              deltaX: { type: 'number' },
              deltaY: { type: 'number' },
              to: { type: 'string', enum: ['top', 'bottom'] },
              ms: { type: 'number' },
              waitForChange: { type: 'boolean', description: 'For wait steps: return immediately as soon as the URL or DOM epoch changes after the previous step (default timeoutMs 2000).' },
              waitForUrlChange: { type: 'boolean', description: 'For wait steps: return immediately as soon as the URL changes after the previous step (default timeoutMs 2000).' },
              urlIncludes: { type: 'string' },
              timeoutMs: { type: 'number' },
              requireConfirm: { type: 'boolean' },
              confirmReason: { type: 'string' },
              sensitive: { type: 'boolean', description: 'Mark sensitive/irreversible steps (e.g. password, OTP, payment): disables fallback and immediately aborts with a live viewport snapshot if it fails or times out.' },
              onError: { type: 'string', enum: ['abort', 'continue'], description: 'Per-step error policy. "abort" disables fallback and stops immediately.' },
              fallback: { type: 'object', description: 'Optional single-layer Plan B step executed locally if this step fails or times out (ignored when sensitive=true or onError="abort"; nested fallbacks are ignored).' },
            },
            required: ['action'],
          },
        },
        stopOnError: { type: 'boolean', description: 'Stop executing remaining steps if a step fails (default true).' },
        stepDelayMs: { type: 'number', description: 'Delay in ms between steps (default 40, max 2000).' },
        snapshotAfter: { type: 'boolean', description: 'Capture a compact snapshot right after the batch finishes and include it in the response (default false).' },
        snapshotOptions: {
          type: 'object',
          description: 'Optional snapshot parameters when snapshotAfter is true (`diff`, `selector`, `viewportOnly`, `interactiveOnly`, `focusModal`, `includeText`, `maxNodes`).',
        },
      },
      required: ['winId', 'steps'],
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
      'Retrieve recent AI operation audit logs and aggregated performance metrics (`totalCalls`, `avgDurationMs`, `p95DurationMs`, `slowCalls`, `snapshotCacheHitRate`, `actionCacheHitRate`, `healedRefs`, `topSlowTools`) showing which AI client called which tool on which window, with per-phase timing breakdown.',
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
  {
    name: 'local_run_shell',
    description:
      'Execute a local shell command strictly inside the authorized workspace folder(s) bound to this AI container in Panvo Settings -> Multi-Account Containers -> AI Permissions. ' +
      'SECURITY: Disabled (deny) by default and fail-closed when no workspace folder is bound; blocks sensitive credential/system paths, scrubs secrets from output, and always requires user approval for high-risk commands even if set to allow. ' +
      'Example: `{"command": "git status", "cwd": "/path/to/repo", "timeoutMs": 15000}`.',
    inputSchema: {
      type: 'object',
      properties: {
        command: { type: 'string', description: 'Shell command to execute inside an authorized workspace folder.' },
        cwd: { type: 'string', description: 'Optional working directory inside this container\'s authorized workspace folders (defaults to the first bound folder).' },
        timeoutMs: { type: 'number', description: 'Execution timeout in milliseconds (default 30000, max 120000).' },
      },
      required: ['command'],
    },
  },
  {
    name: 'local_run_code',
    description:
      'Run a local script in JavaScript (Node.js), Python, or Shell strictly inside the authorized workspace folder(s) bound to this AI container. Temporary script files are cleaned up automatically. ' +
      'SECURITY: Disabled (deny) by default and fail-closed without bound workspace folders; blocks sensitive paths, scrubs secrets, and forces user approval on high-risk scripts. ' +
      'Example: `{"language": "node", "code": "console.log(process.cwd())"}`.',
    inputSchema: {
      type: 'object',
      properties: {
        language: {
          type: 'string',
          enum: ['javascript', 'node', 'python', 'shell'],
          description: 'Runtime language: "javascript", "node", "python", or "shell".',
        },
        code: { type: 'string', description: 'Source code to execute.' },
        cwd: { type: 'string', description: 'Optional working directory inside this container\'s authorized workspace folders (defaults to the first bound folder).' },
        timeoutMs: { type: 'number', description: 'Execution timeout in milliseconds (default 30000, max 120000).' },
      },
      required: ['language', 'code'],
    },
  },
  {
    name: 'local_workspace_file',
    description:
      'Read, write, list, or stat local files and directories strictly inside the authorized workspace folder(s) bound to this AI container. ' +
      'SECURITY: Disabled (deny) by default and fail-closed without bound workspace folders; blocks path traversal outside bound folders and sensitive credential/system paths (e.g. ~/.ssh, ~/.aws, .env, Keychains, Panvo userData). ' +
      'Example: `{"action": "read", "path": "README.md"}` or `{"action": "list", "path": "."}`.',
    inputSchema: {
      type: 'object',
      properties: {
        action: {
          type: 'string',
          enum: ['read', 'write', 'list', 'stat'],
          description: 'File operation: "read", "write", "list", or "stat".',
        },
        path: { type: 'string', description: 'Target file or directory path (relative to the first bound folder or absolute path inside bound workspace folders).' },
        content: { type: 'string', description: 'Text content to write (required when action is "write").' },
        append: { type: 'boolean', description: 'Append instead of overwriting when action is "write" (default false).' },
        maxBytes: { type: 'number', description: 'Max bytes to read when action is "read" (default 131072, max 524288).' },
        maxEntries: { type: 'number', description: 'Max directory entries to return when action is "list" (default 200, max 1000).' },
      },
      required: ['action', 'path'],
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
    case 'browser_batch': return `正在批量执行 ${Array.isArray(args.steps) ? args.steps.length : 0} 步操作`;
    case 'browser_wait': return args.text ? `等待「${shortText(args.text, 14)}」` : '正在等待页面就绪';
    case 'browser_eval': return '正在执行页面脚本';
    case 'browser_request_eval_permission': return args.wait ? 'AI 等待你操作' : '正在申请脚本执行权限';
    case 'browser_request_takeover': return 'AI 等待你操作';
    case 'browser_get_network': return '正在查看网络请求';
    case 'browser_intercept_network': return '正在配置网络拦截';
    case 'browser_start_recording': return '正在录制你的操作';
    case 'browser_stop_recording': return '已停止录制';
    case 'browser_replay_recording': return `正在回放「${shortText(args.name || '流程', 14)}」`;
    case 'browser_set_window_mode': return args.mode === 'normal' ? '正在切换为正常窗口' : '正在收起为悬浮小窗';
    case 'browser_set_window_location': return args.location === 'drawer' ? '正在收进抽屉' : '正在固定到桌面';
    case 'browser_subscribe_changes': return '已开启页面变化监听';
    case 'browser_list_downloads': return '正在检查下载文件';
    case 'local_run_shell': return args.command ? `正在执行本机命令「${shortText(args.command, 18)}」` : '正在执行本机命令';
    case 'local_run_code': return `正在运行 ${shortText(args.language || '本地', 12)} 脚本`;
    case 'local_workspace_file': {
      const act = args.action === 'write' ? '写入' : args.action === 'list' ? '列举' : args.action === 'stat' ? '查看' : '读取';
      return args.path ? `正在${act}工作区「${shortText(args.path, 18)}」` : `正在${act}工作区文件`;
    }
    default: return `正在执行 ${toolName.replace(/^(?:browser_|local_)/, '')}`;
  }
}

const TOOL_PERMISSION_STATES = ['deny', 'ask', 'allow'];

const TOOL_PERMISSION_GROUPS = [
  {
    id: 'read',
    title: '只读与状态查询',
    desc: '查看窗口列表、页面结构、截图、控制台与审计日志',
    tools: [
      { name: 'browser_list_windows', label: '列出 AI 窗口', desc: '列出打开的 AI 协作窗口及状态', defaultState: 'allow' },
      { name: 'browser_snapshot', label: '页面结构快照', desc: '获取无障碍树结构快照（含 ref 与 diff）', defaultState: 'allow' },
      { name: 'browser_screenshot', label: '截取页面画面', desc: '截取当前视口截图', defaultState: 'allow' },
      { name: 'browser_get_logs', label: '读取控制台日志', desc: '读取 console 日志与未捕获异常', defaultState: 'allow' },
      { name: 'browser_task_status', label: '查询任务状态', desc: '轮询异步任务进度与结果', defaultState: 'allow' },
      { name: 'browser_poll_events', label: '拉取页面事件', desc: '读取已订阅的页面变化事件队列', defaultState: 'allow' },
      { name: 'browser_get_audit_logs', label: '读取审计日志', desc: '查看 AI 操作历史审计记录', defaultState: 'allow' },
    ],
  },
  {
    id: 'window',
    title: '窗口管理',
    desc: '创建、跳转、重命名、移动、恢复或关闭 AI 窗口',
    tools: [
      { name: 'browser_open', label: '打开或复用窗口', desc: '打开新 AI 窗口或复用指定别名窗口', defaultState: 'allow' },
      { name: 'browser_navigate', label: '页面跳转与刷新', desc: '跳转 URL、前进、后退或刷新（写锁）', defaultState: 'allow' },
      { name: 'browser_close', label: '关闭 AI 窗口', desc: '关闭当前 AI 协作窗口（写锁）', defaultState: 'ask' },
      { name: 'browser_rename_window', label: '重命名窗口别名', desc: '设置或更新持久别名（写锁）', defaultState: 'allow' },
      { name: 'browser_set_window_mode', label: '切换小窗/正常窗口', desc: '在悬浮小窗 (PiP) 与正常大窗之间切换（写锁）', defaultState: 'allow' },
      { name: 'browser_set_window_location', label: '切换桌面/抽屉', desc: '在桌面与侧边抽屉之间移动窗口（写锁）', defaultState: 'allow' },
      { name: 'browser_restore_windows', label: '恢复已关闭窗口', desc: '恢复近期关闭的 AI 窗口或管理记录', defaultState: 'ask' },
      { name: 'browser_release_window', label: '释放/认领窗口锁', desc: '跨 AI 交接窗口所有权锁', defaultState: 'ask' },
    ],
  },
  {
    id: 'interact',
    title: '页面交互与输入',
    desc: '点击、输入、粘贴、上传文件、按键、滚动与等待',
    tools: [
      { name: 'browser_click', label: '点击页面元素', desc: '点击元素（写锁，已自带高危操作确认）', defaultState: 'allow' },
      { name: 'browser_type', label: '输入短文本', desc: '向输入框键入文本（写锁）', defaultState: 'allow' },
      { name: 'browser_paste', label: '粘贴长文本/代码', desc: '批量粘贴多行内容或富文本（写锁）', defaultState: 'allow' },
      { name: 'browser_upload_file', label: '上传本地文件', desc: '仅限 ~/Downloads 与临时目录（写锁）', defaultState: 'ask' },
      { name: 'browser_key', label: '发送按键/快捷键', desc: '发送单个按键或组合键（写锁）', defaultState: 'allow' },
      { name: 'browser_scroll', label: '滚动页面', desc: '滚动视口或指定容器（写锁）', defaultState: 'allow' },
      { name: 'browser_batch', label: '批量执行多步操作', desc: '一次连续执行多步点击/填表/粘贴/按键/滚动/等待（写锁，保留危险确认）', defaultState: 'allow' },
      { name: 'browser_wait', label: '等待页面就绪', desc: '等待选择器、文本、URL 或固定延时', defaultState: 'allow' },
    ],
  },
  {
    id: 'collab',
    title: '协同接管与任务控制',
    desc: '请求人工接管、申请临时脚本权限与取消异步任务',
    tools: [
      { name: 'browser_request_takeover', label: '请求人工接管', desc: '登录/验证码等场景弹窗请你操作（写锁）', defaultState: 'allow' },
      { name: 'browser_request_eval_permission', label: '申请脚本权限', desc: '弹窗申请临时执行 JS 的授权卡片', defaultState: 'allow' },
      { name: 'browser_task_cancel', label: '取消异步任务', desc: '取消等待中或运行中的任务', defaultState: 'allow' },
    ],
  },
  {
    id: 'record',
    title: '录制与事件监听',
    desc: '录制或回放用户操作流程，以及订阅页面变化事件',
    tools: [
      { name: 'browser_start_recording', label: '开始录制操作', desc: '记录你的点击、输入与跳转（写锁）', defaultState: 'ask' },
      { name: 'browser_stop_recording', label: '停止并保存录制', desc: '结束录制并保存操作流程（写锁）', defaultState: 'allow' },
      { name: 'browser_replay_recording', label: '回放录制流程', desc: '自动重放已保存的操作步骤（写锁）', defaultState: 'ask' },
      { name: 'browser_subscribe_changes', label: '订阅页面变化', desc: '监听 DOM/URL/网络/下载等实时事件', defaultState: 'allow' },
    ],
  },
  {
    id: 'privileged',
    title: '高权限、网络与下载',
    desc: '页面脚本执行、网络请求查看/拦截与下载文件查询',
    tools: [
      { name: 'browser_eval', label: '执行页面脚本 (JS)', desc: '在页面执行任意 JS（写锁，支持临时授权）', defaultState: 'deny' },
      { name: 'browser_get_network', label: '查看网络请求', desc: '读取 HTTP/XHR/Fetch 请求与响应内容', defaultState: 'ask' },
      { name: 'browser_intercept_network', label: '拦截或 Mock 网络', desc: '配置 CDP 网络拦截与模拟响应（写锁）', defaultState: 'deny' },
      { name: 'ai_download_file', label: '下载文件到本地', desc: 'AI 窗口触发文件下载时保存至 AI 下载目录', defaultState: 'ask' },
      { name: 'browser_list_downloads', label: '查看 AI 下载列表', desc: '读取 AI 窗口下载文件及本地路径', defaultState: 'allow' },
      { name: 'agent_manage_skills', label: '安装或修改 AI 技能', desc: '允许内置 AI 助手在对话中安装、开关或删除本地 Skills', defaultState: 'ask' },
    ],
  },
  {
    id: 'local',
    title: '本机命令与工作区文件',
    desc: '仅限当前隔离容器已授权的本地目录内执行命令、脚本与读写文件（默认全关闭）',
    tools: [
      { name: 'local_run_shell', label: '执行本机 Shell 命令', desc: '在已授权工作区目录内执行本机终端命令（高危命令强制审批）', defaultState: 'deny' },
      { name: 'local_run_code', label: '运行本地脚本代码', desc: '在已授权工作区目录内运行 JavaScript/Node、Python 或 Shell 脚本', defaultState: 'deny' },
      { name: 'local_workspace_file', label: '读写工作区本地文件', desc: '在已授权工作区目录内读取、写入、列举或查看文件信息', defaultState: 'deny' },
    ],
  },
];

const DEFAULT_TOOL_PERMISSIONS = Object.freeze(
  TOOL_PERMISSION_GROUPS.reduce((acc, g) => {
    for (const t of g.tools) acc[t.name] = t.defaultState;
    return acc;
  }, {})
);

function formatActionResultSummary(toolName, args = {}, parsed = null, refMeta = null) {
  const data = (parsed && typeof parsed === 'object') ? parsed : {};
  const label = data.target?.name || refMeta?.name || refMeta?.text || args.ref || args.selector || '';
  switch (toolName) {
    case 'browser_open': {
      const host = hostOf(data.url || args.url || 'about:blank');
      const title = shortText(data.title || '', 18);
      return title ? `打开了 ${host}（${title}）` : `打开了 ${host}`;
    }
    case 'browser_navigate': {
      if (args.action === 'back') return '返回了上一页';
      if (args.action === 'forward') return '前进了下一页';
      if (args.action === 'reload') return '刷新了当前页面';
      const host = hostOf(data.url || args.url || '');
      const title = shortText(data.title || '', 18);
      return title ? `跳转到 ${host}（${title}）` : `跳转到 ${host || '目标页面'}`;
    }
    case 'browser_snapshot': {
      if (data.unchanged) return '比对页面变化（无变化）';
      if (args.query) {
        const cnt = Number(data.elementCount) || 0;
        return `查找「${shortText(args.query, 14)}」（命中 ${cnt} 个元素）`;
      }
      if (args.diff) return `比对页面变化（${shortText(data.diff?.summary || '已更新', 24)}）`;
      const cnt = Number(data.elementCount) || 0;
      return `读取了页面结构（${cnt} 个元素）`;
    }
    case 'browser_screenshot':
      return '截取了当前页面画面';
    case 'browser_click': {
      const base = label ? `点击了「${shortText(label, 18)}」` : '点击了页面元素';
      const pc = data.pageChanges || {};
      if (pc.urlChanged || data.navigatedSameWindow) return `${base}（页面已跳转）`;
      if (pc.modalOpen) return `${base}（打开了弹窗${pc.modalLabel ? `「${shortText(pc.modalLabel, 12)}」` : ''}）`;
      if (pc.domChanged) return `${base}（页面内容已更新）`;
      if (data.requiresConfirmation) return `等待确认点击「${shortText(data.label || label, 16)}」`;
      return base;
    }
    case 'browser_type': {
      const len = Number(data.length ?? String(args.text ?? '').length) || 0;
      return data.submitted ? `输入了文本（${len}字）并提交` : `输入了文本（${len}字）`;
    }
    case 'browser_paste': {
      const len = Number(data.length ?? String(args.text ?? '').length) || 0;
      return `粘贴了文本（${len}字）`;
    }
    case 'browser_key':
      return `按下了 ${args.key || data.pressed || '按键'}`;
    case 'browser_scroll': {
      if (data.scrolledTo) {
        const targetName = typeof data.scrolledTo === 'string' ? data.scrolledTo : (data.scrolledTo.name || '');
        return targetName ? `滚动定位到「${shortText(targetName, 16)}」` : '滚动定位到目标元素';
      }
      const dir = data.direction || args.to || args.direction || (Number(args.deltaY) < 0 ? 'up' : 'down');
      const dirLabel = dir === 'top' ? '顶部' : dir === 'bottom' ? '底部' : dir === 'up' ? '向上' : dir === 'left' ? '向左' : dir === 'right' ? '向右' : '向下';
      if (data.moved === false) return `滚动页面（未产生位移${data.atBottom ? '，已到底部' : data.atTop ? '，已到顶部' : ''}）`;
      if (data.atBottom) return `${dirLabel}滚动页面（已到底部）`;
      if (data.atTop) return `${dirLabel}滚动页面（已到顶部）`;
      if (typeof data.progressPct === 'number') return `${dirLabel}滚动页面（进度 ${data.progressPct}%）`;
      return `${dirLabel}滚动了页面`;
    }
    case 'browser_batch': {
      const done = Number(data.completedCount) || 0;
      const total = Number(data.totalSteps) || (Array.isArray(args.steps) ? args.steps.length : 0);
      if (data.requiresConfirmation) return `批量操作在第 ${(data.pausedAtStepIndex ?? done) + 1} 步等待确认`;
      return `批量执行了 ${done}/${total} 步操作`;
    }
    case 'browser_wait':
      return args.text ? `等待「${shortText(args.text, 14)}」就绪` : '等待页面条件就绪';
    case 'browser_list_windows': {
      const cnt = Array.isArray(data.windows) ? data.windows.length : 0;
      return `查看了 ${cnt} 个 AI 窗口`;
    }
    case 'browser_close':
      return '关闭了 AI 窗口';
    case 'browser_request_takeover':
      return '请求人工接管页面';
    case 'local_run_shell': {
      const cmd = shortText(args.command || data.command || '', 18);
      const code = data.exitCode !== undefined && data.exitCode !== null ? `（退出码 ${data.exitCode}）` : '';
      return cmd ? `执行了本机命令「${cmd}」${code}` : `执行了本机命令${code}`;
    }
    case 'local_run_code': {
      const lang = shortText(args.language || data.language || '本地', 12);
      const code = data.exitCode !== undefined && data.exitCode !== null ? `（退出码 ${data.exitCode}）` : '';
      return `运行了 ${lang} 脚本${code}`;
    }
    case 'local_workspace_file': {
      const act = args.action === 'write' ? '写入了' : args.action === 'list' ? '列举了' : args.action === 'stat' ? '查看了' : '读取了';
      const target = shortText(args.path || data.path || '', 20);
      return target ? `${act}工作区「${target}」` : `${act}工作区文件`;
    }
    default:
      return formatHudAction(toolName, args, refMeta).replace(/^正在/, '已');
  }
}

module.exports = {
  TOOL_DEFINITIONS,
  TOOL_SCOPES,
  WRITE_TOOLS,
  LOCAL_EXEC_TOOLS,
  ALL_SCOPES,
  TOOL_PERMISSION_STATES,
  TOOL_PERMISSION_GROUPS,
  DEFAULT_TOOL_PERMISSIONS,
  formatHudAction,
  formatActionResultSummary,
};

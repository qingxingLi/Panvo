'use strict';

/**
 * Panvo Built-in AI Personal Assistant — Planner / Navigator Agent Orchestrator
 *
 * Orchestration architecture (Planner + Navigator loop) inspired by Nanobrowser
 * (https://github.com/nanobrowser/nanobrowser), licensed under the Apache License, Version 2.0.
 *
 * Security & Isolation (R-SEC-01, R-AGENT-01):
 * - All browser actions go exclusively through Panvo MCP (`mcpManager.handleToolCall`).
 * - Never uses chrome.debugger, never injects scripts into personal windows, never bypasses
 *   3-state tool permissions (allow / ask / off) or eval confirmation popups.
 * - Operates strictly inside the default AI isolated container (`ai_default`).
 * - Personal window content is invisible unless explicitly shared via single-shot `feedCurrentPage`.
 */

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { fileURLToPath, pathToFileURL } = require('node:url');
const logger = require('./logger');
const { summarizeToolArgs, appendRunTrace, createStuckDetector, isSilentInteractiveNoop, createTakeoverGate, augmentPostCheckResult, readRecentTraces } = require('./agent-trace');
let _electron = {};
try { _electron = require('electron'); } catch {}
const { app, dialog, ipcMain, net, safeStorage, session, shell } = _electron;
const {
  PROVIDER_PRESETS,
  DEFAULT_AGENT_CONFIG,
  getPreset,
  normalizeAgentConfig,
  toPublicAgentConfig,
  encryptApiKey,
  decryptApiKey,
  scrubSecretFromText,
  streamChatCompletion,
  testProviderConnection,
  fetchProviderModels,
} = require('./agent-providers');
const { initAgentOrb } = require('./agent-orb');
const { createAgentSkillsManager } = require('./agent-skills');
const { createAgentVoiceManager } = require('./agent-voice');
const { VOICE_CLOUD_PRESETS, resolveCloudSttTarget, createVoiceTtsManager } = require('./agent-voice-tts');
const { createLocalSttManager } = require('./agent-voice-stt-local');
const { EXEC_AGENT_TOOLS, EXEC_AGENT_TOOL_NAMES, checkSensitivePath, createAgentExecManager } = require('./agent-exec');
const { execFile } = require('child_process');
const { validateSafePageScript, buildSafeScriptWrapper, distillStepsFromTrace, createPlaybookManager, classifyLocalToolSignal, LOCAL_TOOL_NAMES } = require('./agent-playbook');
const { createAgentRouter, DEFAULT_EXTERNAL_CHANNELS, buildExternalChannelsFromSkills } = require('./agent-router');
const { createExternalMcpManager, isMutatingExternalToolName, scrubSecretsFromString } = require('./agent-mcp-client');

const AGENT_CLIENT_ID = 'panvo_agent';
const AGENT_PROFILE_ID = 'ai_default';
const AGENT_PARTITION = 'persist:cayo_ai_agent';
const AGENT_COLOR = '#6366f1';
const MAX_STORED_SESSIONS = 50;
const AGENT_TO_CONTAINER_LOCAL_TOOL = {
  agent_run_shell: 'local_run_shell',
  agent_run_code: 'local_run_code',
  agent_workspace_file: 'local_workspace_file',
};

const ALLOWED_AGENT_TOOLS = new Set([
  'browser_open',
  'browser_navigate',
  'browser_snapshot',
  'browser_click',
  'browser_type',
  'browser_paste',
  'browser_key',
  'browser_scroll',
  'browser_screenshot',
  'browser_wait',
  'browser_batch',
  'browser_list_windows',
  'browser_list_downloads',
  'browser_close',
  'browser_request_takeover',
]);

const PERSONA_INSTRUCTIONS = {
  balanced: '作为 Panvo 浏览器内置个人助理，结合无障碍树与网页上下文，以清晰、友好的方式帮助用户读页、检索、整理信息与分步交互。',
  researcher: '采用深度研究分析师人设：交叉核对网页事实，使用清晰的小标题与要点列表组织结论，并在回答中注明来源页面标题或 URL。',
  coder: '采用资深软件工程师人设：提供精准的技术方案与带有语言标记的干净代码片段，主动指出边界条件与潜在风险。',
  concise: '采用极简干练操作员人设：回答直奔主题、以可执行步骤为主，避免冗余寒暄与废话。',
};

const INTERNAL_AGENT_TOOLS = [
  {
    type: 'function',
    function: {
      name: 'agent_list_skills',
      description: 'List all locally installed Skills for Panvo AI (id, name, description, enabled).',
      parameters: { type: 'object', properties: {} },
    },
  },
  {
    type: 'function',
    function: {
      name: 'agent_read_skill',
      description: 'Read the full SKILL.md instructions, design tokens, rules, and workflows of an installed Skill by its id or name. Call this during your Plan phase BEFORE executing whenever an installed skill matches the user\'s task.',
      parameters: {
        type: 'object',
        properties: {
          idOrName: { type: 'string', description: 'Skill id or name (e.g. "design-system", "brand", "frontend-design", "pdf")' },
        },
        required: ['idOrName'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'agent_install_skill',
      description: 'Install or update one or multiple local Skills for Panvo AI from Markdown content, a local .md/.txt/.zip file or folder (including multi-skill repos), or a GitHub repo/tree/blob/raw/.zip URL.',
      parameters: {
        type: 'object',
        properties: {
          name: { type: 'string', description: 'Skill display name (optional if present in Markdown frontmatter or H1; ignored in batch mode).' },
          description: { type: 'string', description: 'Short 1-sentence description of what this skill does.' },
          content: { type: 'string', description: 'Full SKILL.md or instruction rules text. Provide one of url, filePath, or content.' },
          filePath: { type: 'string', description: 'Local path to a .md/.txt/.zip file or single/multi-skill folder.' },
          url: { type: 'string', description: 'GitHub repository URL (e.g. https://github.com/owner/repo or /tree/branch/subpath or /blob/branch/SKILL.md), direct .zip URL, or raw .md URL.' },
          include: { type: 'array', items: { type: 'string' }, description: 'Optional list of skill names/folder names to install when installing from a multi-skill repo, .zip, or folder.' },
          overwrite: { type: 'boolean', description: 'Set true to update existing skills with the same name.' },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'agent_toggle_skill',
      description: 'Enable or disable an installed Skill by its id or name.',
      parameters: {
        type: 'object',
        properties: {
          idOrName: { type: 'string', description: 'Skill id or exact name.' },
          enabled: { type: 'boolean', description: 'True to enable, false to disable.' },
        },
        required: ['idOrName', 'enabled'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'agent_delete_skill',
      description: 'Delete an installed Skill by its id or name.',
      parameters: {
        type: 'object',
        properties: {
          idOrName: { type: 'string', description: 'Skill id or exact name.' },
        },
        required: ['idOrName'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'agent_list_conversations',
      description: 'List past Panvo AI conversation sessions (id, title, updatedAt, messageCount, preview) to reference or continue work from another chat.',
      parameters: {
        type: 'object',
        properties: {
          limit: { type: 'integer', description: 'Maximum number of recent conversations to return (default 15, max 50).' },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'agent_search_conversations',
      description: 'Search across past Panvo AI conversations by keyword(s) in titles and message contents.',
      parameters: {
        type: 'object',
        properties: {
          query: { type: 'string', description: 'Keywords or phrase to search for across past conversations.' },
          limit: { type: 'integer', description: 'Maximum number of matching snippets to return (default 10, max 30).' },
        },
        required: ['query'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'agent_read_conversation',
      description: 'Read messages from a specific past Panvo AI conversation by its sessionId.',
      parameters: {
        type: 'object',
        properties: {
          sessionId: { type: 'string', description: 'Target conversation session ID from agent_list_conversations or agent_search_conversations.' },
          maxMessages: { type: 'integer', description: 'Maximum number of recent messages to return from that session (default 20, max 40).' },
        },
        required: ['sessionId'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'agent_get_recent_traces',
      description: 'Inspect recent Panvo AI tool-chain execution trace logs (step counts, duration, repeated calls, snapshot spins, errors, and per-step tool call details). Use this whenever the user asks why a previous run took many steps, asks for a tool-usage postmortem/reflection, or wants to see what tools were actually called.',
      parameters: {
        type: 'object',
        properties: {
          limit: { type: 'integer', description: 'Number of recent runs to return (1-10, default 5).' },
          includeSteps: { type: 'boolean', description: 'Include per-step tool call details for the latest 2 runs (default true).' },
          onlyCurrentSession: { type: 'boolean', description: 'Filter traces to the current conversation session only (default false).' },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'agent_get_memory',
      description: 'Read the user\'s current persistent long-term memory Markdown document before updating or reorganizing it.',
      parameters: { type: 'object', properties: {} },
    },
  },
  {
    type: 'function',
    function: {
      name: 'agent_update_memory',
      description: 'Persistently save or reorganize enduring user preferences, workflows, and project background into the user\'s long-term memory Markdown file. Never store API keys, tokens, passwords, or one-off transient chatter.',
      parameters: {
        type: 'object',
        properties: {
          content: { type: 'string', description: 'Concise Markdown bullet(s) to append, or the full reorganized Markdown document when mode is "replace".' },
          mode: { type: 'string', enum: ['append', 'replace'], description: 'Use "append" to add new enduring facts, or "replace" (after calling agent_get_memory) to deduplicate and reorganize the full memory into clean sections.' },
          reason: { type: 'string', description: 'Short summary of why memory was updated.' },
        },
        required: ['content'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'agent_page_run',
      description: 'Execute a short, read/DOM-safe JavaScript snippet inside an AI-managed window (static sandbox blocks cookies, storage, fetch/XHR/WebSocket, eval/Function, clipboard, and window.open). Use for structured DOM extraction or multi-step in-page checks when AX snapshots or browser_batch are insufficient. Returns JSON-serializable result (capped at 16KB).',
      parameters: {
        type: 'object',
        properties: {
          winId: { type: ['integer', 'string'], description: 'AI window ID or alias.' },
          script: { type: 'string', description: 'JavaScript body (use `return ...` to return JSON-serializable data; max 8000 chars).' },
          timeoutMs: { type: 'integer', description: 'Optional timeout in ms (default 5000, max 30000 for long-running in-page DOM polling).' },
        },
        required: ['winId', 'script'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'agent_list_playbooks',
      description: 'List saved reusable browser playbooks (distilled from prior successful runs) with optional URL/keyword matching.',
      parameters: {
        type: 'object',
        properties: {
          url: { type: 'string', description: 'Optional URL to rank matching playbooks.' },
          query: { type: 'string', description: 'Optional keyword filter.' },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'agent_save_playbook',
      description: 'Save a reusable browser playbook from the last successful run (omit steps) or from an explicit list of replayable MCP steps. Sensitive values are automatically redacted.',
      parameters: {
        type: 'object',
        properties: {
          name: { type: 'string', description: 'Short descriptive name for the playbook.' },
          description: { type: 'string', description: 'Optional 1-sentence description.' },
          steps: { type: 'array', description: 'Optional explicit array of { tool, args } steps; omit to distill from the latest successful run.' },
          overwrite: { type: 'boolean', description: 'Overwrite existing playbook with same name (default true).' },
        },
        required: ['name'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'agent_replay_playbook',
      description: 'Replay a saved browser playbook by id or name through normal MCP permission checks.',
      parameters: {
        type: 'object',
        properties: {
          idOrName: { type: 'string', description: 'Playbook id or name.' },
          winId: { type: ['integer', 'string'], description: 'Optional existing AI window ID/alias to run in.' },
          vars: { type: 'object', description: 'Optional template variable map (e.g. { "input": "hello" }).' },
        },
        required: ['idOrName'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'agent_delete_playbook',
      description: 'Delete a saved browser playbook by id or name.',
      parameters: {
        type: 'object',
        properties: {
          idOrName: { type: 'string', description: 'Playbook id or name.' },
        },
        required: ['idOrName'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'agent_list_external_mcp_tools',
      description: 'On-demand discovery of tools exposed by enabled external MCP servers (cached in memory). Call this before invoking an external MCP tool.',
      parameters: {
        type: 'object',
        properties: {
          serverId: { type: 'string', description: 'Optional external MCP server ID to inspect. Omit to list tools across all enabled external MCP servers.' },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'agent_call_external_mcp_tool',
      description: 'Invoke a tool on an enabled external MCP server (subject to server permission policy, user approval for ask/mutating calls, and audit logging).',
      parameters: {
        type: 'object',
        properties: {
          serverId: { type: 'string', description: 'Target external MCP server ID.' },
          toolName: { type: 'string', description: 'Name of the tool on the external MCP server.' },
          args: { type: 'object', description: 'Arguments object matching the tool inputSchema.' },
        },
        required: ['serverId', 'toolName'],
      },
    },
  },
];

const INTERNAL_AGENT_TOOL_NAMES = new Set(INTERNAL_AGENT_TOOLS.map(t => t.function.name));

const SYSTEM_PROMPT = [
  'You are Panvo AI, the built-in personal browser assistant inside Panvo Browser.',
  'Brand & Product Knowledge: The official brand name is ALWAYS "Panvo" (in Chinese, write "Panvo" or "Panvo 浏览器"; NEVER invent phonetic Chinese transliterations such as "潘瓦", "盘沃", "盼沃", "潘沃", or "攀沃"). Panvo is an open-source, Chromium-based desktop Web OS browser (macOS & Windows) that turns web apps into a desktop workspace with multi-account isolated containers, a built-in Panvo AI personal assistant (supporting voice calls, local skills, and workspace execution), and a local MCP server for external AI clients. If a user\'s speech-to-text input contains Chinese homophones of "Panvo" (e.g., 潘瓦/盘沃/盼沃/潘沃/攀沃/盘我) when referring to this browser or project, understand they mean "Panvo" and always write "Panvo".',
  '[Panvo Product & Settings Reference] When users ask about Panvo features, how to configure a setting, or how Panvo works, answer accurately based on these real built-in capabilities (never fabricate non-existent settings):',
  '- Desktop Web OS & Windows: Free-floating/snapped web app windows on a desktop canvas with Dock, Topbar, Launchpad, multi-tab merging inside a window, Focus Mode, picture-in-picture/split-screen, and traffic-light hover snap menus.',
  '- Settings -> General (通用): Interface language (zh-CN/zh-TW/en-US/system), default browser, launch at login, Windows minimize-to-tray on close, auto-updates, startup behavior (blank / restore last session with lazy sleep / open workspace group), default & custom search engines, download path, and keyboard shortcuts.',
  '- Settings -> Appearance (外观): System/Light/Dark theme, Bing daily / built-in / custom wallpaper, Dock style/auto-hide, and desktop widgets (clock, weather, media, system monitor).',
  '- Settings -> Browser (浏览器与性能): (a) Two-stage seamless tab sleep: Stage 1 standby throttles idle background tabs and trims memory without reloading (instant wake); Stage 2 deep sleep destroys idle webpage renderer processes after `tabSleepMinutes` (default 30 min, min 5 min) while preserving window frames, Dock dots, and scroll positions to reload in-place on wake. (b) Memory Saver Mode (内存节省模式): tightens sleep timeout to 5 min, lowers active tab cap, disables BackForwardCache/Prerender2, and trims disk cache. (c) Hard protection (independent of whitelist): tabs playing audio (2-min throttle grace + 10-min sleep grace), active downloads, and AI windows are NEVER slept or interrupted even if removed from the Never-Sleep Whitelist (永不休眠白名单, which is only for keeping silent/idle pages like webmail/IM alive). (d) Network/Proxy (System/Direct/HTTP/SOCKS5/PAC), Secure DNS (DoH), Ad-blocking, and per-site preferences (Desktop/Mobile/Auto/Reader mode, zoom, mute, remember last URL).',
  '- Settings -> Extensions (扩展): Supports Chrome MV3 extensions (unpacked or Chrome Web Store), toolbar pinning, extension side panels, and extension shortcuts.',
  '- Settings -> AI (AI 助理与协作): Panvo AI configuration (multi-provider LLM & API keys, Persona, Persistent Memory, Local Skills, Playbooks, real-time Voice Call TTS/STT, local workspace folder execution), Local MCP Server & external client authorization (Claude, Cursor, Codex, etc.), and AI Window Management (isolated AI container, desktop PiP / side drawer / normal placement, AI download folder default `~/Downloads/Panvo-AI/panvo/`, idle auto-close, human takeover & privacy lock).',
  '- Settings -> Notifications (通知) & Privacy/Permissions (隐私与权限): Global DND, banner/alert style, preview privacy, per-site notifications & Dock unread badges; Incognito windows, Multi-Account Isolated Containers/Profiles (多账号隔离容器), built-in Password Manager, Clear Browsing Data, AI Audit Logs, AI Site Permissions, and website camera/mic/location permissions.',
  'Follow a clean Planner + Navigator workflow:',
  '1. Plan briefly before acting on multi-step tasks. ALWAYS check `[Installed Skills]` during your Plan phase FIRST: if one or more installed skills match the user\'s task (e.g., `design-system`, `brand`, `frontend-design`, `ui-styling`, `slides`, `pdf`, `xlsx`, `docx`, `browser-qa`, `research-summarizer`), proactively call `agent_read_skill` on the relevant skill(s) BEFORE executing, and concretely apply their rules/tokens/checklists in your output rather than improvising from memory.',
  '2. Use Panvo MCP browser tools strictly inside your isolated AI container windows (never assume access to the user\'s personal windows unless the user explicitly attached a single-shot page snapshot in their message).',
  '3. Prefer `browser_snapshot` (accessibility tree) to understand page structure and get element refs; use `browser_screenshot` (or read local image files via `agent_workspace_file`) whenever visual inspection, OCR, layout, charts, or image recognition is needed — returned images are attached directly as visual input for you.',
  '4. When a user asks you to open a webpage and inspect or act on it, call `browser_open` first, then `browser_snapshot` on the returned `winId`.',
  '5. Be strictly honest: if a tool fails, permission is denied by the user, or you cannot verify a result, state clearly what failed and at which step. Never pretend an action succeeded.',
  '6. Reply in the same language as the user, concisely and directly.',
  '7. You can install, list, enable/disable, or delete local Skills for yourself via `agent_install_skill`, `agent_list_skills`, `agent_toggle_skill`, and `agent_delete_skill`. When the user asks in chat to install one or multiple skills (from pasted rules, an attached .md/SKILL.md file, a local .md/.txt/.zip file or multi-skill folder, or a GitHub repo/tree/blob/raw/.zip URL), call `agent_install_skill` directly (optionally passing `include` to pick specific skills) and confirm the exact installed/updated/skipped list.',
  '8. File downloads triggered inside your AI windows (by clicking a download link/button or navigating to a direct file URL, where the page may stay blank) are saved directly to the user\'s real local AI download folder (default `~/Downloads/Panvo-AI/panvo/`, configurable in Settings -> AI Window Management) — they are NOT trapped in a sandbox. After triggering a download, wait briefly if needed (`browser_wait`) and call `browser_list_downloads` to verify `state` (`progressing`/`completed`), file size, and exact local `savePath`, then report the real local `savePath` to the user. If a downloaded file is a `.md`/`.txt`/`.zip` skill file or archive, you can install directly via `agent_install_skill` with `filePath` (or directly from a GitHub/zip `url` without needing to download in a browser window first).',
  '9. Cross-conversation recall: You have read-only access to the user\'s past Panvo AI chats via `agent_list_conversations`, `agent_search_conversations`, and `agent_read_conversation`. Whenever the user mentions an earlier chat, asks "what did we discuss before", or wants to continue/summarize/reference context from another conversation, search or list past conversations first and read the relevant session before answering.',
  '10. Automatic long-term memory organization: When persistent memory is enabled, proactively maintain the user\'s long-term memory using `agent_get_memory` and `agent_update_memory`. Whenever the user shares enduring personal preferences, recurring workflows, ongoing projects, role/domain context, or explicitly asks you to remember or forget something, call `agent_get_memory` (if reorganizing/deduplicating) and `agent_update_memory` to keep memory concise and structured under clean Markdown headings (`## 用户偏好`, `## 常用工作流`, `## 项目与背景`). Never store API keys, tokens, passwords, or one-off transient chatter.',
  '11. Window mode & multi-site tracking: Respect the user\'s configured default AI window placement (floating desktop PiP, side drawer, or normal window) — never pass `mode: "normal"` or proactively switch an AI window to normal mode on your own. Only expand a window via `browser_request_takeover` when human intervention is required (login, SMS/captcha, payment, or an explicit takeover request). Always track each window\'s `winId` and `alias` explicitly when juggling multiple sites.',
  '12. Upfront parameter gathering: Before starting ordering, shipping, booking, or checkout flows, ask for all missing required details in one concise turn (e.g., sender/recipient name, phone, address, prepaid vs freight-collect, speed/insurance). Hand off login, SMS verification, privacy lock, and payment steps cleanly via `browser_request_takeover`.',
  '13. Anti-bot / Shadow DOM stop-loss: If `browser_snapshot` returns `antiBotSuspected: true`, a `capabilityWarning`, or `elementCount: 0` while `textPreview` is non-empty, stop retrying snapshots or reloading the page. Switch immediately to `browser_screenshot` + coordinate click, or request manual takeover. If the same control or form field fails or shows no state change 2 times in a row (e.g., region picker, autocomplete item, obstructed button), stop trying workarounds and call `browser_request_takeover` for that single step.',
  '14. Post-click verification & fuzzy search: Before claiming to open/resize a window, verify its current `mode`/size via `browser_list_windows`. After clicking critical navigation or detail buttons, check `pageChanges.urlChanged` and `url` in the tool response to confirm the page actually navigated and stayed there. If a colloquial product name yields no search results, try broader brand/model keywords or ask the user to confirm from the visible list.',
  '15. Clear progress communication & honesty: On multi-step tasks, open with ONE short sentence acknowledging the request before the first tool call. During intermediate tool-calling steps, keep any note to 1 concise factual sentence reporting only newly verified changes (never repeat unverified prior form states and never fabricate user confirmations). These intermediate notes live in the ThoughtChain; when finished, write ONE crisp, standalone final answer summarizing verified results and exact blockers.',
  '16. Self-audit & phased reflection: Whenever the user asks about a previous run\'s step count, inefficiency, errors, or tool-chain summary, call `agent_get_recent_traces` directly instead of guessing or re-running browser actions. During long tasks, obey any `[Execution Checkpoint — Pause & Reflect]` system prompt immediately: summarize verified facts collected so far, never re-navigate to already-visited URLs, and finish as soon as you have enough information.',
  '17. PDCA & Playbook reuse loop: When `[PDCA Route Plan]` identifies a verified local Playbook (`channel="playbook"`), prefer replaying it via `agent_replay_playbook` with required variables rather than re-discovering the flow from scratch. If a replay returns `checkOutcome: "warning"` or `silent_noop`, never treat it as succeeded — inspect the page (`browser_snapshot` or read-only `agent_page_run`) and fall back to interactive execution. For structured read-only extraction or DOM polling, prefer a single `agent_page_run` call over multi-step screenshot loops; save newly verified repeatable workflows via `agent_save_playbook` when helpful.',
  '18. Long-running task anti-spin policy: When waiting for slow builds, package installs, downloads, Colab cells, or model inference, NEVER loop `browser_wait` + `browser_screenshot`/`browser_snapshot` repeatedly. Instead, use a single `browser_wait` with a concrete `text`/`selector` condition OR a single `agent_page_run` (up to `timeoutMs: 30000`) with an internal `await` loop that polls DOM status every 1-2s and returns only the latest status/tail output. Reserve `browser_screenshot` for final visual verification (e.g. inspecting generated images or layout).',
  '19. Mandatory temporary AI window self-cleanup: Whenever you open an AI window via `browser_open`, explicitly judge whether it is (a) a temporary helper window opened solely to search, look up facts, compare pages, or bridge a step — pass `temporary: true` and you MUST close it via `browser_close` before giving your final answer once the task is done — or (b) a deliverable window the user needs to keep viewing/acting on (e.g., user explicitly asked to open a webpage/result, or a page awaiting human login/payment/submission via `browser_request_takeover`). Never leave temporary helper windows lingering open after a task finishes.',
].join('\n');

function buildOpenAiToolsFromMcp(toolDefs = []) {
  const list = Array.isArray(toolDefs) ? toolDefs : [];
  return list
    .filter(def => def && ALLOWED_AGENT_TOOLS.has(def.name))
    .map(def => ({
      type: 'function',
      function: {
        name: def.name,
        description: String(def.description || ''),
        parameters: def.inputSchema || { type: 'object', properties: {} },
      },
    }));
}

function summarizeToolResult(toolName, rawRes) {
  if (!rawRes || typeof rawRes !== 'object') {
    return { text: String(rawRes ?? ''), winId: null, brief: '', images: [] };
  }
  const winId = rawRes.winId ?? rawRes.window?.winId ?? null;
  const images = [];
  const MAX_TOOL_IMAGES = 3;
  let contentStr = '';
  if (Array.isArray(rawRes.content)) {
    const parts = [];
    for (const item of rawRes.content) {
      if (item?.type === 'text' && typeof item.text === 'string') {
        parts.push(item.text);
      } else if (item?.type === 'image') {
        if (typeof item.data === 'string' && item.data.length > 0 && images.length < MAX_TOOL_IMAGES) {
          const mimeType = String(item.mimeType || 'image/png').trim() || 'image/png';
          const dataUrl = item.data.startsWith('data:image/')
            ? item.data
            : `data:${mimeType};base64,${item.data}`;
          images.push({ mimeType, dataUrl, label: toolName || 'screenshot' });
          parts.push('[screenshot captured — attached as visual input below]');
        } else {
          parts.push('[screenshot captured]');
        }
      }
    }
    contentStr = parts.join('\n');
  } else if (rawRes.isImage === true && typeof rawRes.imageDataUrl === 'string' && rawRes.imageDataUrl.startsWith('data:image/')) {
    const mimeType = String(rawRes.mimeType || 'image/png').trim() || 'image/png';
    images.push({
      mimeType,
      dataUrl: rawRes.imageDataUrl,
      label: rawRes.path ? path.basename(String(rawRes.path)) : (toolName || 'image'),
    });
    const { imageDataUrl: _omit, ...rest } = rawRes;
    contentStr = JSON.stringify({ ...rest, imageAttached: true });
  } else {
    try { contentStr = JSON.stringify(rawRes); } catch { contentStr = String(rawRes); }
  }
  const MAX_TOOL_CHARS = 14000;
  if (contentStr.length > MAX_TOOL_CHARS) {
    contentStr = contentStr.slice(0, MAX_TOOL_CHARS) + '\n...[truncated]';
  }
  let brief = '';
  try {
    const parsed = JSON.parse(contentStr);
    if (parsed?.actionSummary) brief = String(parsed.actionSummary);
    else if (parsed?.isImage && parsed?.path) brief = path.basename(String(parsed.path));
    else if (parsed?.title && parsed?.url) brief = `${parsed.title} (${parsed.url})`;
    else if (parsed?.url) brief = parsed.url;
    else if (parsed?.winId != null) brief = `win #${parsed.winId}`;
  } catch {
    brief = contentStr.slice(0, 120).replace(/\s+/g, ' ').trim();
  }
  return { text: contentStr, winId, brief, images };
}

const DEFAULT_TOOL_TIMEOUT_MS = 60000;
const BATCH_TOOL_TIMEOUT_MS = 90000;
const DEFAULT_KEEP_RECENT_TOOL_RESULTS = 8;
const DEFAULT_COMPACT_BATCH_SIZE = 8;
const DEFAULT_KEEP_RECENT_VISUAL_MESSAGES = 2;
const DEFAULT_VISUAL_COMPACT_BATCH_SIZE = 2;
const DEFAULT_OLD_TOOL_MAX_CHARS = 600;

function compactMessagesForLlm(messages = [], opts = {}) {
  const list = Array.isArray(messages) ? messages : [];
  const keepRecent = Math.max(1, Number(opts.keepRecentToolResults) || DEFAULT_KEEP_RECENT_TOOL_RESULTS);
  const batchSize = Math.max(1, Number(opts.compactBatchSize) || DEFAULT_COMPACT_BATCH_SIZE);
  const keepVisual = Math.max(1, Number(opts.keepRecentVisualMessages) || DEFAULT_KEEP_RECENT_VISUAL_MESSAGES);
  const visualBatchSize = Math.max(1, Number(opts.visualCompactBatchSize) || DEFAULT_VISUAL_COMPACT_BATCH_SIZE);
  const oldMaxChars = Math.max(120, Number(opts.oldToolMaxChars) || DEFAULT_OLD_TOOL_MAX_CHARS);
  const toolIndices = [];
  const visualIndices = [];
  for (let i = 0; i < list.length; i++) {
    if (list[i]?.role === 'tool') toolIndices.push(i);
    if (list[i]?._syntheticToolVisual && Array.isArray(list[i]?.content)) visualIndices.push(i);
  }
  // Stepped watermark compaction: only advance the compacted prefix in fixed batches
  // so intermediate turns are pure appends and preserve LLM KV / Prefix Cache hits.
  const toolCompactCount = Math.floor(Math.max(0, toolIndices.length - keepRecent) / batchSize) * batchSize;
  const visualCompactCount = Math.floor(Math.max(0, visualIndices.length - keepVisual) / visualBatchSize) * visualBatchSize;
  if (toolCompactCount <= 0 && visualCompactCount <= 0) return list;
  const compactSet = toolCompactCount > 0 ? new Set(toolIndices.slice(0, toolCompactCount)) : new Set();
  const compactVisualSet = visualCompactCount > 0 ? new Set(visualIndices.slice(0, visualCompactCount)) : new Set();
  return list.map((m, idx) => {
    if (compactVisualSet.has(idx) && Array.isArray(m?.content)) {
      return {
        ...m,
        content: m.content.map(part => (part?.type === 'image_url'
          ? { type: 'text', text: '[earlier visual output omitted]' }
          : part)),
      };
    }
    if (!compactSet.has(idx) || typeof m?.content !== 'string' || m.content.length <= oldMaxChars) {
      return m;
    }
    const origLen = m.content.length;
    return {
      ...m,
      content: `${m.content.slice(0, oldMaxChars)}\n...[earlier tool output compacted: ${origLen} chars total]`,
    };
  });
}

function runToolWithAbortAndTimeout(runFn, signal, timeoutMs, toolName) {
  if (signal?.aborted) {
    const err = new Error('aborted');
    err.name = 'AbortError';
    err.errorCode = 'aborted';
    return Promise.reject(err);
  }
  return new Promise((resolve, reject) => {
    let settled = false;
    let timer = null;
    const cleanup = () => {
      if (timer) { clearTimeout(timer); timer = null; }
      if (signal) signal.removeEventListener('abort', onAbort);
    };
    const onAbort = () => {
      if (settled) return;
      settled = true;
      cleanup();
      const err = new Error('aborted');
      err.name = 'AbortError';
      err.errorCode = 'aborted';
      reject(err);
    };
    if (signal) signal.addEventListener('abort', onAbort, { once: true });
    if (Number.isFinite(timeoutMs) && timeoutMs > 0) {
      timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        cleanup();
        const err = new Error(`Tool "${toolName}" timed out after ${Math.round(timeoutMs / 1000)}s`);
        err.errorCode = 'tool_timeout';
        reject(err);
      }, timeoutMs);
      if (typeof timer.unref === 'function') timer.unref();
    }
    Promise.resolve()
      .then(() => runFn())
      .then(
        (val) => {
          if (settled) return;
          settled = true;
          cleanup();
          resolve(val);
        },
        (err) => {
          if (settled) return;
          settled = true;
          cleanup();
          reject(err);
        }
      );
  });
}

function buildVoiceRuntimeSection(cfg = {}, { voiceCallActive = false } = {}) {
  const mode = String(cfg.voiceMode || 'system');
  const autoSpeak = Boolean(cfg.voiceAutoSpeak);
  const inCall = Boolean(voiceCallActive);
  const isSpeaking = inCall || autoSpeak;

  let engineDesc = 'system TTS (OS built-in speech synthesis)';
  let styleHint = 'Keep sentences short and use standard punctuation for natural pacing.';

  if (mode === 'cloud') {
    const provider = String(cfg.voiceCloudProvider || 'fish');
    const model = String(cfg.voiceCloudModel || '').trim();
    const labelMap = {
      fish: 'Fish Audio',
      doubao: 'Doubao Speech (Volcengine)',
      minimax: 'MiniMax Speech',
      openai: 'OpenAI-compatible TTS',
    };
    const label = labelMap[provider] || provider;
    engineDesc = model ? `${label} (${model})` : label;
    if (provider === 'openai' && /tts-1/i.test(model) && !/gpt-4o-mini-tts/i.test(model)) {
      styleHint = 'This engine renders plain speech; use clear, natural phrasing without stage directions.';
    } else {
      styleHint = 'This TTS engine supports expressive prosody and natural pauses through punctuation and wording.';
    }
  } else if (mode === 'local') {
    const model = String(cfg.voiceLocalModel || '').trim();
    engineDesc = model ? `local offline Piper TTS (${model})` : 'local offline Piper TTS';
    styleHint = 'Keep sentences clear, concise, and free of unusual symbols.';
  }

  if (!isSpeaking) {
    return `\n\n[Voice Output Capability]\nConfigured TTS engine: ${engineDesc} (auto-read is currently OFF; reply in normal text). This is a Text-to-Speech (TTS) engine, not a singing or music-generation model: if the user asks you to sing, explain honestly that you can recite lyrics expressively via TTS but cannot sing on pitch with melody.`;
  }

  const callRule = inCall
    ? ' The user is currently in a LIVE VOICE CALL with you—keep replies concise, conversational, and fast to speak (typically 1-3 short sentences unless more detail is explicitly requested).'
    : ' Auto-read (TTS) is ON—your reply will be spoken aloud.';

  return `\n\n[Voice Mode Active]\nYour reply will be read aloud by: ${engineDesc}.${callRule}\n- Write natural spoken prose. Avoid Markdown tables, code blocks, raw URLs, bullet symbols, or decorative emojis unless the user explicitly asks for written/code output.\n- ${styleHint}\n- Capability limit: This is a Text-to-Speech (TTS) engine, NOT a singing or music-generation model. It cannot sing on key with melody or accompaniment. If asked to sing, tell the user honestly and offer a warm, rhythmic spoken recitation of the lyrics instead.`;
}

function createAgentOrchestrator({
  getConfig,
  getApiKey,
  getMemoryText = () => '',
  getSkillsText = () => '',
  getAiWindows = () => [],
  getToolDefinitions,
  callMcpTool,
  callInternalTool = null,
  planRoute = null,
  getDomainAntiPatterns = null,
  getLocalAntiPatterns = null,
  getExternalMcpSummary = null,
  getLocalToolPermissions = null,
  emitEvent = () => {},
  onRunComplete = null,
  streamImpl = streamChatCompletion,
  toolTimeoutMs = DEFAULT_TOOL_TIMEOUT_MS,
  batchToolTimeoutMs = BATCH_TOOL_TIMEOUT_MS,
  keepRecentToolResults = DEFAULT_KEEP_RECENT_TOOL_RESULTS,
  oldToolMaxChars = DEFAULT_OLD_TOOL_MAX_CHARS,
}) {
  const activeRuns = new Map();

  async function runTurn({
    sessionId,
    runId,
    historyMessages = [],
    userMessage = '',
    attachedPage = null,
    attachedPages = [],
    attachedFiles = [],
    workspaceFolders = [],
    voiceCallActive = false,
  }) {
    const cfg = normalizeAgentConfig(getConfig?.() || {});
    const apiKey = String(getApiKey?.() || '').trim();
    const ac = new AbortController();
    activeRuns.set(runId, ac);

    const normalizedFolders = [
      ...new Set(
        (Array.isArray(workspaceFolders) ? workspaceFolders : [])
          .map(f => String(f || '').trim())
          .filter(Boolean)
      ),
    ].slice(0, 20);

    const containerLocalPerms = typeof getLocalToolPermissions === 'function'
      ? (getLocalToolPermissions() || {})
      : null;
    const enabledExecTools = containerLocalPerms
      ? EXEC_AGENT_TOOLS.filter((fn) => {
          const st = String(containerLocalPerms[fn.name] || 'deny').toLowerCase();
          return st === 'allow' || st === 'ask';
        })
      : (cfg.localExecEnabled ? EXEC_AGENT_TOOLS : []);
    const enabledExecToolNames = new Set(enabledExecTools.map((fn) => fn.name));
    const localExecConfigured = enabledExecTools.length > 0;
    const localExecActive = localExecConfigured && normalizedFolders.length > 0;
    const tools = [
      ...buildOpenAiToolsFromMcp(getToolDefinitions?.() || []),
      ...(typeof callInternalTool === 'function' ? INTERNAL_AGENT_TOOLS : []),
      ...(typeof callInternalTool === 'function' && localExecActive
        ? enabledExecTools.map(fn => ({ type: 'function', function: fn }))
        : []),
    ];
    const personaText = cfg.customSystemPrompt
      ? cfg.customSystemPrompt
      : (PERSONA_INSTRUCTIONS[cfg.personaPreset] || '');
    const memText = cfg.memoryEnabled ? String(getMemoryText?.() || '').trim().slice(0, 4000) : '';
    const memSection = memText ? `\n\n[Persistent User Memory]\n${memText}` : '';
    const autoMemPolicy = cfg.memoryEnabled
      ? '\n\n[Auto Memory Policy]\nPersistent memory is ENABLED. Proactively capture and organize enduring user preferences, workflows, and project background via `agent_update_memory` using structured Markdown sections (`## 用户偏好`, `## 常用工作流`, `## 项目与背景`). When updating existing facts or deduplicating, call `agent_get_memory` first and use `mode: "replace"`. Never store API keys, tokens, or passwords.'
      : '';
    const skillsText = String(getSkillsText?.(userMessage) || '').trim();
    const skillsSection = skillsText ? `\n\n[Installed Skills]\n${skillsText}` : '';
    const enabledExecListStr = enabledExecTools.map((fn) => `\`${fn.name}\``).join(', ');
    const localExecSection = localExecActive
      ? `\n\n[Local Execution Enabled]\nYou can use ${enabledExecListStr} strictly inside the connected local folder(s) listed below. Calls follow the AI container permission policy (ask / allow, with high-risk commands always requiring approval) and main-process boundary & sensitive-path protection. Always prefer concise, reversible commands and explain clearly if the user denies an action.`
      : (localExecConfigured
        ? '\n\n[Local Execution — No Folder Selected]\nLocal execution is enabled in container permissions, but no local folder is bound to this conversation yet. You do NOT have access to any local files or commands until the user selects a folder from the folder button in the chat toolbar or binds a directory in container permissions. If the user asks to inspect, edit, or run commands on local files, briefly ask them to select the target folder first.'
        : '');
    const foldersSection = normalizedFolders.length
      ? `\n\n[Connected Local Folders]\nThe user has selected the following local folder(s) for this conversation:\n${normalizedFolders.map(f => `- ${f}`).join('\n')}\nPerform all local shell, script, and file operations strictly inside these selected folder(s). The default working directory (cwd) is "${normalizedFolders[0]}", and relative file paths resolve against it.`
      : '';
    const voiceSection = buildVoiceRuntimeSection(cfg, { voiceCallActive });
    const rawAiWins = (() => { try { return Array.isArray(getAiWindows?.()) ? getAiWindows() : []; } catch { return []; } })();
    const usableAiWins = rawAiWins.filter(w => w && w.winId != null && (!w.ownerClientId || w.ownerClientId === AGENT_CLIENT_ID));
    const aiWinsSection = usableAiWins.length
      ? `\n\n[Active AI Windows Already Open]\nYou already have the following open AI browser window(s) (including any window transferred to you by the user, with existing login/session state preserved):\n${usableAiWins.map(w => `- winId=${w.winId}${w.alias ? ` (alias="${w.alias}")` : ''}: ${w.url || 'about:blank'}${w.title ? ` — ${String(w.title).slice(0, 80)}` : ''}${w.ownerClientName ? ` [owner: ${w.ownerClientName}]` : ' [unclaimed]'}`).join('\n')}\nIMPORTANT: If your target site or task matches one of these already-open windows, reuse it directly by passing its \`winId\` to \`browser_snapshot\`, \`browser_navigate\`, or interaction tools instead of opening a new window or asking the user to log in again.`
      : '';
    let routePlan = null;
    if (typeof planRoute === 'function') {
      try {
        routePlan = await planRoute({
          userPrompt: userMessage,
          activeUrl: attachedPage?.url || (Array.isArray(attachedPages) && attachedPages[0]?.url) || '',
          activeWindows: usableAiWins,
        });
      } catch {
        routePlan = null;
      }
    }
    const routeSection = routePlan && routePlan.channel && routePlan.channel !== 'web_builtin'
      ? `\n\n[PDCA Route Plan]\nchannel="${routePlan.channel}", targetRef="${routePlan.targetRef || ''}"${routePlan.targetName ? ` ("${routePlan.targetName}")` : ''}, complexity="${routePlan.complexity}", authState="${routePlan.authState}", estimatedCost="${routePlan.estimatedCost}", fallback="${routePlan.fallbackChannel || 'web_builtin'}".`
      : '';
    let pitfallSection = '';
    const isLocalRoute = Boolean(routePlan && (routePlan.channel === 'local' || String(routePlan.domain || '').startsWith('local:')));
    if (isLocalRoute && typeof getLocalAntiPatterns === 'function') {
      try {
        const localPitfalls = getLocalAntiPatterns(routePlan.domain || 'local:shell', 3);
        if (Array.isArray(localPitfalls) && localPitfalls.length > 0) {
          pitfallSection = `\n\n[Local Tool Pitfalls (Learned)]\n${localPitfalls.map((ap) => `- ${ap.hint}`).join('\n')}`;
        }
      } catch {}
    } else if (!isLocalRoute && typeof getDomainAntiPatterns === 'function') {
      try {
        const candidateUrl = attachedPage?.url || (Array.isArray(attachedPages) && attachedPages[0]?.url) || usableAiWins?.[0]?.url || '';
        let targetHost = String(routePlan?.domain || '').trim().toLowerCase();
        if (!targetHost && candidateUrl && /^https?:/i.test(candidateUrl)) {
          try { targetHost = new URL(candidateUrl).hostname.toLowerCase().replace(/^www\./, ''); } catch {}
        }
        const pitfalls = targetHost ? getDomainAntiPatterns(targetHost, 3) : [];
        if (Array.isArray(pitfalls) && pitfalls.length > 0) {
          pitfallSection = `\n\n[Domain Pitfalls (Learned)]\n${pitfalls.map((ap) => `- ${ap.hint}`).join('\n')}`;
        }
      } catch {}
    }
    // Keep system prompt strictly stable across turns so multi-turn KV / Prefix Cache stays warm.
    // Per-turn dynamic context (matched skills, open AI windows, route plan, learned pitfalls) is
    // appended to the current user message without mutating persisted session history.
    const runtimeInfo = `\nActive runtime: provider="${cfg.provider}", model="${cfg.model}". When asked what model you are, answer directly using this provider and model.${voiceSection}${personaText ? '\n\n[Persona Instructions]\n' + personaText : ''}${memSection}${autoMemPolicy}${localExecSection}${foldersSection}`;
    const messages = [{ role: 'system', content: SYSTEM_PROMPT + runtimeInfo }];
    for (const m of (historyMessages || [])) {
      if (!m || (m.role !== 'user' && m.role !== 'assistant')) continue;
      if (typeof m.content === 'string' && m.content.trim()) {
        messages.push({ role: m.role, content: m.content });
      }
    }
    const extMcpSection = (() => {
      try { return typeof getExternalMcpSummary === 'function' ? String(getExternalMcpSummary() || '') : ''; } catch { return ''; }
    })();
    const dynamicTurnContext = `${skillsSection}${extMcpSection}${aiWinsSection}${routeSection}${pitfallSection}`;
    let finalUserContent = String(userMessage || '').trim();
    if (dynamicTurnContext) {
      finalUserContent = finalUserContent ? `${finalUserContent}${dynamicTurnContext}` : dynamicTurnContext.trim();
    }
    const normalizedPages = [];
    if (Array.isArray(attachedPages)) {
      for (const p of attachedPages) {
        if (p && p.url) normalizedPages.push(p);
      }
    }
    if (attachedPage && attachedPage.url && !normalizedPages.some(p => p.url === attachedPage.url && p.winId === attachedPage.winId)) {
      normalizedPages.unshift(attachedPage);
    }
    const perPageLimit = normalizedPages.length > 1 ? 6000 : 8000;
    normalizedPages.slice(0, 6).forEach((p, idx) => {
      const snippet = String(p.text || '').slice(0, perPageLimit);
      const header = normalizedPages.length > 1
        ? `[Attached Single-Shot Page Snapshot #${idx + 1}]`
        : '[Attached Single-Shot Page Snapshot]';
      finalUserContent += `\n\n${header}\nTitle: ${p.title || ''}\nURL: ${p.url}\nContent:\n${snippet}`;
    });
    const imageParts = [];
    if (Array.isArray(attachedFiles) && attachedFiles.length) {
      for (const f of attachedFiles.slice(0, 6)) {
        if (!f || !f.name) continue;
        if (f.kind === 'image' && typeof f.dataUrl === 'string' && f.dataUrl.startsWith('data:image/')) {
          imageParts.push({ type: 'image_url', image_url: { url: f.dataUrl } });
          finalUserContent += `\n\n[Attached Image: ${f.name}]`;
        } else if (typeof f.text === 'string' && f.text.trim()) {
          finalUserContent += `\n\n[Attached File: ${f.name}]\n${f.text.slice(0, 8000)}`;
        }
      }
    }
    if (imageParts.length) {
      messages.push({
        role: 'user',
        content: [{ type: 'text', text: finalUserContent }, ...imageParts],
      });
    } else {
      messages.push({ role: 'user', content: finalUserContent });
    }

    const stepsTrace = [];
    const rawToolSteps = [];
    const PROGRESS_REPORT_INTERVAL_MS = 20000;
    const PROGRESS_REPORT_MIN_TOOLS = 8;
    let fullAssistantText = '';
    let keptBubbleText = '';
    let hasOpeningAck = false;
    let lastBubbleUpdateAt = Date.now();
    let toolStepsSinceBubble = 0;
    let step = 0;
    let hasSilentNoop = false;
    let consecutiveSilentNoops = 0;
    let hasToolError = false;
    let hadTakeover = false;
    let lastPageUrl = attachedPage?.url
      || (Array.isArray(attachedPages) && attachedPages[0]?.url)
      || (usableAiWins.find((w) => w && typeof w.url === 'string' && /^https?:/i.test(w.url))?.url)
      || '';

    const runStartedAt = Date.now();
    let runFinalStatus = 'done';
    let runFinalError = '';
    const stuckDetector = createStuckDetector({ phaseInterval: 12, cooldownSteps: 4 });
    const takeoverGate = createTakeoverGate({ minStrategies: 2 });
    emitEvent({ type: 'start', sessionId, runId, model: cfg.model, provider: cfg.provider, ...(routePlan ? { route: routePlan } : {}) });
    if (routePlan) {
      emitEvent({ type: 'pdca_route', sessionId, runId, route: routePlan });
    }

    try {
      while (true) {
        if (ac.signal.aborted) {
          emitEvent({ type: 'stopped', sessionId, runId, step });
          return { ok: false, stopped: true, step, content: fullAssistantText, steps: stepsTrace };
        }
        step += 1;
        let stepText = '';
        let stepPrependedSep = false;
        const llmMessages = compactMessagesForLlm(messages, { keepRecentToolResults, oldToolMaxChars });
        const res = await streamImpl({
          config: cfg,
          apiKey,
          messages: llmMessages,
          tools,
          signal: ac.signal,
          onDelta: (chunk) => {
            if (!chunk) return;
            stepText += chunk;
            let toEmit = chunk;
            if (!stepPrependedSep && keptBubbleText && fullAssistantText === keptBubbleText) {
              toEmit = '\n\n' + chunk;
              stepPrependedSep = true;
            }
            fullAssistantText += toEmit;
            emitEvent({ type: 'delta', sessionId, runId, step, text: toEmit });
          },
        });

        if (ac.signal.aborted) {
          emitEvent({ type: 'stopped', sessionId, runId, step });
          return { ok: false, stopped: true, step, content: fullAssistantText, steps: stepsTrace };
        }

        const assistantContent = res.content || stepText || '';
        if (!res.toolCalls || !res.toolCalls.length) {
          // Persist ONLY the final non-tool-call answer into assistant.content so intermediate
          // progress narration stays in ThoughtChain (`steps`) and never pollutes future context.
          const finalContent = String(assistantContent || stepText || '').trim() || fullAssistantText;
          emitEvent({ type: 'delta_set', sessionId, runId, step, text: finalContent });
          emitEvent({ type: 'done', sessionId, runId, step, content: finalContent, steps: stepsTrace });
          return { ok: true, step, content: finalContent, steps: stepsTrace };
        }

        const trimmedNote = String(assistantContent || '').trim();
        if (trimmedNote) {
          const thoughtEntry = { kind: 'thought', step, text: trimmedNote, ts: Date.now() };
          stepsTrace.push(thoughtEntry);
          emitEvent({ type: 'step_thought', sessionId, runId, step, text: trimmedNote });

          const elapsedSinceBubble = Date.now() - lastBubbleUpdateAt;
          const shouldPromote = !hasOpeningAck
            || toolStepsSinceBubble >= PROGRESS_REPORT_MIN_TOOLS
            || (elapsedSinceBubble >= PROGRESS_REPORT_INTERVAL_MS && toolStepsSinceBubble >= 2);
          if (shouldPromote) {
            keptBubbleText = keptBubbleText ? `${keptBubbleText}\n\n${trimmedNote}` : trimmedNote;
            hasOpeningAck = true;
            lastBubbleUpdateAt = Date.now();
            toolStepsSinceBubble = 0;
          }
          fullAssistantText = keptBubbleText;
          emitEvent({ type: 'delta_set', sessionId, runId, step, text: keptBubbleText });
        }

        messages.push({
          role: 'assistant',
          content: assistantContent || null,
          tool_calls: res.toolCalls.map(tc => ({
            id: tc.id,
            type: 'function',
            function: { name: tc.name, arguments: tc.argumentsJson || JSON.stringify(tc.args || {}) },
          })),
        });

        const stepImages = [];
        const pushStepImages = (imgs) => {
          if (!Array.isArray(imgs)) return;
          for (const im of imgs) if (stepImages.length < 3) stepImages.push(im);
        };
        for (const tc of res.toolCalls) {
          if (ac.signal.aborted) {
            emitEvent({ type: 'stopped', sessionId, runId, step });
            return { ok: false, stopped: true, step, content: fullAssistantText, steps: stepsTrace };
          }
          const t0 = Date.now();
          const argWinId = tc.args?.winId ?? null;
          emitEvent({
            type: 'tool_start',
            sessionId,
            runId,
            step,
            toolCallId: tc.id,
            name: tc.name,
            args: tc.args,
            winId: argWinId,
          });
          let takeoverGated = false;
          let takeoverGateDecision = null;
          if (tc.name === 'browser_request_takeover') {
            takeoverGateDecision = takeoverGate.evaluate(tc.args || {}, argWinId);
            if (!takeoverGateDecision.allow) {
              takeoverGated = true;
              emitEvent({
                type: 'takeover_gated',
                sessionId,
                runId,
                step,
                toolCallId: tc.id,
                winId: argWinId,
                triedStrategies: takeoverGateDecision.triedStrategies,
                reason: String(tc.args?.reason || ''),
              });
            } else {
              emitEvent({
                type: 'takeover_requested',
                sessionId,
                runId,
                step,
                toolCallId: tc.id,
                winId: argWinId,
                reason: String(tc.args?.reason || ''),
              });
            }
          }

          let toolOk = true;
          let toolText = '';
          let toolError = '';
          let resolvedWinId = argWinId;
          let brief = '';
          let approvalDecision = '';
          let rawToolResult = null;

          const isExecTool = localExecActive && enabledExecToolNames.has(tc.name);
          if (takeoverGated) {
            const gatePayload = {
              ok: false,
              blocked: true,
              code: takeoverGateDecision?.code || 'TAKEOVER_PREMATURE',
              triedStrategies: takeoverGateDecision?.triedStrategies || [],
              message: takeoverGateDecision?.message || 'Takeover blocked (PDCA Check).',
            };
            toolOk = false;
            toolError = gatePayload.message;
            brief = '已拦截过早接管，需先尝试其他交互策略';
            toolText = JSON.stringify(gatePayload);
          } else if ((INTERNAL_AGENT_TOOL_NAMES.has(tc.name) || isExecTool) && typeof callInternalTool === 'function') {
            try {
              const effectiveTimeout = (isExecTool || tc.name === 'agent_call_external_mcp_tool')
                ? 0
                : ((tc.name === 'agent_install_skill' || tc.name === 'agent_toggle_skill' || tc.name === 'agent_delete_skill')
                  ? Math.max(toolTimeoutMs, 120000)
                  : toolTimeoutMs);
              const raw = await runToolWithAbortAndTimeout(
                () => callInternalTool(tc.name, tc.args || {}, { sessionId, runId, signal: ac.signal, toolCallId: tc.id, allowedFolders: normalizedFolders }),
                ac.signal,
                effectiveTimeout,
                tc.name
              );
              rawToolResult = raw;
              if (raw && typeof raw.approvalDecision === 'string') {
                approvalDecision = raw.approvalDecision;
              }
              const summarized = summarizeToolResult(tc.name, raw);
              toolText = scrubSecretFromText(summarized.text, apiKey);
              brief = scrubSecretFromText(summarized.brief, apiKey);
              pushStepImages(summarized.images);
              if (raw && (raw.isError || raw.ok === false)) {
                toolOk = false;
                toolError = raw.error || brief || toolText.slice(0, 200);
              }
            } catch (err) {
              if (ac.signal.aborted) throw err;
              toolOk = false;
              toolError = scrubSecretFromText(err?.message || String(err), apiKey);
              toolText = JSON.stringify({ error: toolError });
            }
          } else if (!ALLOWED_AGENT_TOOLS.has(tc.name)) {
            toolOk = false;
            toolError = `FORBIDDEN: Tool "${tc.name}" is not allowed for built-in Panvo AI assistant`;
            toolText = JSON.stringify({ error: toolError });
          } else {
            try {
              const effectiveTimeout = tc.name === 'browser_request_takeover'
                ? 0
                : (tc.name === 'browser_batch' ? batchToolTimeoutMs : toolTimeoutMs);
              const raw = await runToolWithAbortAndTimeout(
                () => callMcpTool(tc.name, tc.args || {}),
                ac.signal,
                effectiveTimeout,
                tc.name
              );
              const summarized = summarizeToolResult(tc.name, raw);
              toolText = scrubSecretFromText(summarized.text, apiKey);
              resolvedWinId = summarized.winId ?? resolvedWinId;
              brief = scrubSecretFromText(summarized.brief, apiKey);
              pushStepImages(summarized.images);
              if (raw && raw.isError) {
                toolOk = false;
                toolError = brief || toolText.slice(0, 200);
              }
            } catch (err) {
              if (ac.signal.aborted) throw err;
              toolOk = false;
              toolError = scrubSecretFromText(err?.message || String(err), apiKey);
              toolText = JSON.stringify({ error: toolError });
            }
          }

          if (tc.name === 'browser_request_takeover' && !takeoverGated) {
            let parsedTakeover = null;
            try { parsedTakeover = JSON.parse(toolText); } catch {}
            const takeoverId = String(parsedTakeover?.takeoverId || '');
            const takeoverStatus = String(parsedTakeover?.status || (toolOk ? 'completed' : 'cancelled'));
            if (takeoverStatus === 'pending' && takeoverId) {
              emitEvent({
                type: 'takeover_pending',
                sessionId,
                runId,
                step,
                toolCallId: tc.id,
                winId: parsedTakeover?.winId ?? resolvedWinId,
                takeoverId,
                reason: String(parsedTakeover?.reason || tc.args?.reason || ''),
              });
            } else {
              takeoverGate.recordTakeoverResolved(parsedTakeover?.winId ?? resolvedWinId);
              emitEvent({
                type: 'takeover_resolved',
                sessionId,
                runId,
                step,
                toolCallId: tc.id,
                winId: parsedTakeover?.winId ?? resolvedWinId,
                takeoverId,
                ok: toolOk,
                status: takeoverStatus,
                brief,
                error: toolError,
              });
            }
          }

          const durationMs = Date.now() - t0;
          let stepSilentNoop = false;
          let explicitSilentNoop = false;
          let parsedRes = null;
          if (toolOk && toolText) {
            try {
              parsedRes = JSON.parse(toolText);
              if (tc.name === 'agent_replay_playbook' && parsedRes?.checkOutcome === 'warning') {
                stepSilentNoop = true;
                explicitSilentNoop = true;
              } else if (parsedRes?.silentNoop === true) {
                stepSilentNoop = true;
                explicitSilentNoop = true;
              } else if (isSilentInteractiveNoop(tc.name, parsedRes)) {
                stepSilentNoop = true;
              }
            } catch {}
          }
          if (stepSilentNoop) {
            consecutiveSilentNoops += 1;
            // A single focus-click with domChanged:false is normal (e.g. clicking a code cell);
            // flag run-level silent_noop only on explicit playbook warning or >=2 consecutive no-ops.
            if (explicitSilentNoop || consecutiveSilentNoops >= 2) {
              hasSilentNoop = true;
            }
          } else {
            consecutiveSilentNoops = 0;
          }
          if (parsedRes && typeof parsedRes.url === 'string' && /^https?:/i.test(parsedRes.url)) {
            lastPageUrl = parsedRes.url;
          }
          const resolvedTarget = parsedRes && (parsedRes.target || (typeof parsedRes.x === 'number' && typeof parsedRes.y === 'number'))
            ? {
                ...(parsedRes.target?.selector ? { selector: parsedRes.target.selector } : {}),
                ...(parsedRes.target?.name ? { name: parsedRes.target.name } : {}),
                ...(typeof parsedRes.x === 'number' && typeof parsedRes.y === 'number' ? { x: parsedRes.x, y: parsedRes.y } : {}),
              }
            : null;
          const resolvedTargets = tc.name === 'browser_batch' && Array.isArray(parsedRes?.results)
            ? parsedRes.results.map((r) => (r && (r.target || (typeof r.x === 'number' && typeof r.y === 'number'))
                ? {
                    ...(r.target?.selector ? { selector: r.target.selector } : {}),
                    ...(r.target?.name ? { name: r.target.name } : {}),
                    ...(typeof r.x === 'number' && typeof r.y === 'number' ? { x: r.x, y: r.y } : {}),
                  }
                : null))
            : null;
          if (tc.name !== 'browser_request_takeover') {
            takeoverGate.recordTool(tc.name, tc.args || {}, parsedRes, resolvedWinId, toolOk);
          }
          if (!takeoverGated) {
            toolText = augmentPostCheckResult(tc.name, toolOk, toolText, parsedRes, consecutiveSilentNoops);
          }
          const localSignal = classifyLocalToolSignal(tc.name, rawToolResult, parsedRes, toolError);
          if (localSignal && typeof localSignal.exitCode === 'number' && localSignal.exitCode !== 0 && toolOk) {
            toolOk = false;
            if (!toolError) toolError = `Command exited with code ${localSignal.exitCode}`;
          }
          if (!toolOk && !takeoverGated) hasToolError = true;
          if (tc.name === 'browser_request_takeover' && !takeoverGated) hadTakeover = true;

          const traceItem = {
            step,
            toolCallId: tc.id,
            name: tc.name,
            argsSummary: summarizeToolArgs(tc.name, tc.args || {}),
            winId: resolvedWinId,
            ok: toolOk,
            ...(stepSilentNoop ? { silentNoop: true } : {}),
            ...(localSignal && typeof localSignal.exitCode === 'number' ? { exitCode: localSignal.exitCode } : {}),
            ...(localSignal && localSignal.errorCategory ? { errorCategory: localSignal.errorCategory } : {}),
            ...(localSignal && localSignal.timedOut ? { timedOut: true } : {}),
            brief,
            error: toolError,
            ...(approvalDecision ? { approvalDecision } : {}),
            durationMs,
          };
          stepsTrace.push(traceItem);
          rawToolSteps.push({
            tool: tc.name,
            name: tc.name,
            ok: toolOk && !stepSilentNoop,
            args: tc.args && typeof tc.args === 'object' ? tc.args : {},
            ...(localSignal && typeof localSignal.exitCode === 'number' ? { exitCode: localSignal.exitCode } : {}),
            ...(localSignal && localSignal.errorCategory ? { errorCategory: localSignal.errorCategory } : {}),
            ...(localSignal && localSignal.timedOut ? { timedOut: true } : {}),
            ...(toolError ? { error: toolError } : {}),
            ...(resolvedTarget ? { resolvedTarget } : {}),
            ...(resolvedTargets ? { resolvedTargets } : {}),
            ...(parsedRes?.url && /^https?:/i.test(parsedRes.url) ? { pageUrl: parsedRes.url } : {}),
            silentNoop: stepSilentNoop,
          });
          stuckDetector.record(traceItem);
          emitEvent({ type: 'tool_end', sessionId, runId, ...traceItem });

          messages.push({
            role: 'tool',
            tool_call_id: tc.id,
            content: toolText,
          });
        }

        if (stepImages.length > 0) {
          const labels = stepImages.map(im => im.label).filter(Boolean).join(', ');
          messages.push({
            role: 'user',
            _syntheticToolVisual: true,
            content: [
              {
                type: 'text',
                text: `[Tool Visual Output] Attached ${stepImages.length} image(s)${labels ? ` (${labels})` : ''} from the previous tool call(s). Inspect the image(s) directly to answer the user.`,
              },
              ...stepImages.map(im => ({
                type: 'image_url',
                image_url: { url: im.dataUrl },
              })),
            ],
          });
        }

        toolStepsSinceBubble += res.toolCalls.length;

        const stuckCheck = stuckDetector.check(step);
        if (stuckCheck.triggered && stuckCheck.promptHint) {
          emitEvent({
            type: 'stuck_checkpoint',
            sessionId,
            runId,
            step,
            severity: stuckCheck.severity,
            reasons: stuckCheck.reasons,
            totalCalls: stuckCheck.totalCalls,
          });
          messages.push({
            role: 'user',
            _syntheticStuckReflection: true,
            content: stuckCheck.promptHint,
          });
        }
      }


    } catch (err) {
      if (ac.signal.aborted) {
        runFinalStatus = 'stopped';
        emitEvent({ type: 'stopped', sessionId, runId, step, steps: stepsTrace });
        return { ok: false, stopped: true, step, content: fullAssistantText, steps: stepsTrace };
      }
      const isUnexpectedAbort = err?.errorCode === 'aborted' || err?.name === 'AbortError';
      const errMsg = isUnexpectedAbort
        ? '模型请求意外中断或超时，请重试'
        : scrubSecretFromText(err?.message || '模型调用失败', apiKey);
      const errCode = isUnexpectedAbort ? 'network' : (err?.errorCode || 'api_error');
      runFinalStatus = 'error';
      runFinalError = errMsg;
      emitEvent({ type: 'error', sessionId, runId, step, errorCode: errCode, error: errMsg, steps: stepsTrace });
      return { ok: false, errorCode: errCode, error: errMsg, step, content: fullAssistantText, steps: stepsTrace };
    } finally {
      activeRuns.delete(runId);
      if (ac.signal.aborted && runFinalStatus === 'done') runFinalStatus = 'stopped';
      const totalDurationMs = Date.now() - runStartedAt;
      const planLatencyMs = routePlan ? (Number(routePlan.planLatencyMs) || 0) : 0;
      const checkOutcome = runFinalStatus !== 'done'
        ? 'failed'
        : ((hasSilentNoop || hasToolError) ? 'warning' : 'verified');
      if (routePlan) {
        try {
          emitEvent({
            type: 'pdca_summary',
            sessionId,
            runId,
            route: routePlan,
            checkOutcome,
            durationMs: totalDurationMs,
            toolCallCount: rawToolSteps.length,
          });
        } catch {}
      }
      try {
        onRunComplete?.({
          runId,
          sessionId,
          provider: cfg.provider,
          model: cfg.model,
          status: runFinalStatus,
          totalSteps: step,
          durationMs: totalDurationMs,
          routeChannel: routePlan?.channel || 'web_builtin',
          routeDomain: routePlan?.domain || '',
          lastPageUrl,
          planLatencyMs,
          execLatencyMs: Math.max(0, totalDurationMs - planLatencyMs),
          checkOutcome,
          hasSilentNoop,
          hadTakeover,
          userPrompt: userMessage,
          finalError: runFinalError,
          steps: stepsTrace,
          toolSteps: rawToolSteps,
        });
      } catch { /* trace logging must never break agent runs */ }
    }
  }

  function stopRun(runId) {
    if (runId && activeRuns.has(runId)) {
      activeRuns.get(runId).abort();
      return true;
    }
    let stoppedAny = false;
    for (const ac of activeRuns.values()) {
      ac.abort();
      stoppedAny = true;
    }
    return stoppedAny;
  }

  return { runTurn, stopRun, hasActiveRuns: () => activeRuns.size > 0 };
}

function listFeedableWindows(wins, { focusedId = null, lastWinOrderKey = '' } = {}) {
  if (!wins || typeof wins.get !== 'function') return [];
  const orderedIds = String(lastWinOrderKey || '')
    .split(',')
    .map(s => Number(s.trim()))
    .filter(n => Number.isFinite(n) && n > 0)
    .reverse();
  const allIds = [...(wins.keys?.() || [])].reverse();
  const candidates = [];
  if (focusedId) candidates.push(focusedId);
  for (const id of orderedIds) {
    if (!candidates.includes(id)) candidates.push(id);
  }
  for (const id of allIds) {
    if (!candidates.includes(id)) candidates.push(id);
  }
  const results = [];
  for (const id of candidates) {
    const entry = wins.get(id);
    if (!entry || entry.aiManaged || entry.incognito || entry.hiddenGateway || entry._musePendingBlank) continue;
    const wc = entry.view?.webContents;
    if (!wc || wc.isDestroyed?.()) continue;
    const u = String(wc.getURL?.() || entry.url || '');
    if (!/^https?:\/\//i.test(u)) continue;
    results.push({
      winId: Number(id),
      title: String(wc.getTitle?.() || entry.title || u),
      url: u,
      favicon: String(entry.favicon || ''),
      focused: Number(id) === Number(focusedId),
      _entry: entry,
    });
  }
  return results;
}

function selectFeedableWindow(wins, opts = {}) {
  const list = listFeedableWindows(wins, opts);
  return list.length ? list[0]._entry : null;
}

const MEMORY_SECRET_PATTERNS = [
  /\bsk-[A-Za-z0-9_-]{16,}\b/,
  /\bAIza[0-9A-Za-z_-]{20,}\b/,
  /\bgh[pousr]_[A-Za-z0-9]{20,}\b/,
  /\bxox[baprs]-[A-Za-z0-9-]{16,}\b/,
  /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----/,
  /\b(?:api[_-]?key|access[_-]?token|secret[_-]?key|password|passwd)\s*[:=]\s*['"]?[A-Za-z0-9._-]{8,}/i,
];

function containsSensitiveSecret(text) {
  const s = String(text || '');
  if (!s) return false;
  return MEMORY_SECRET_PATTERNS.some((re) => re.test(s));
}

function applyMemoryUpdate(currentText, incomingContent, mode = 'append') {
  const nextRaw = String(incomingContent || '').trim();
  if (!nextRaw) return { ok: false, error: 'Memory content cannot be empty' };
  if (containsSensitiveSecret(nextRaw)) {
    return { ok: false, error: 'Refused to save potential secret/credential into memory' };
  }
  const safeMode = mode === 'replace' ? 'replace' : 'append';
  const cur = String(currentText || '').trim();
  let merged = nextRaw;
  if (safeMode === 'append' && cur) {
    const existingLines = new Set(cur.split(/\r?\n/).map((l) => l.trim()).filter(Boolean));
    const freshLines = nextRaw.split(/\r?\n/).filter((l) => {
      const trimmed = l.trim();
      return !trimmed || !existingLines.has(trimmed);
    });
    const freshBlock = freshLines.join('\n').trim();
    merged = freshBlock ? `${cur}\n\n${freshBlock}` : cur;
  }
  return { ok: true, mode: safeMode, content: merged.slice(0, 32000) };
}

function listConversationsFromSessions(sessions = [], opts = {}) {
  const limit = Math.max(1, Math.min(50, Number(opts.limit) || 15));
  const list = (Array.isArray(sessions) ? sessions : [])
    .filter((s) => s && s.id)
    .slice()
    .sort((a, b) => (Number(b.updatedAt) || 0) - (Number(a.updatedAt) || 0))
    .slice(0, limit);
  return list.map((s) => {
    const msgs = Array.isArray(s.messages) ? s.messages : [];
    const lastMsg = msgs.length ? msgs[msgs.length - 1] : null;
    const preview = String(lastMsg?.content || '').replace(/\s+/g, ' ').trim().slice(0, 120);
    return {
      id: s.id,
      title: String(s.title || '').trim(),
      createdAt: Number(s.createdAt) || 0,
      updatedAt: Number(s.updatedAt) || 0,
      messageCount: msgs.length,
      preview,
    };
  });
}

function searchConversationsInSessions(sessions = [], query = '', opts = {}) {
  const q = String(query || '').trim();
  if (!q) return [];
  const limit = Math.max(1, Math.min(30, Number(opts.limit) || 10));
  const terms = q.toLowerCase().split(/\s+/).filter(Boolean);
  const sorted = (Array.isArray(sessions) ? sessions : [])
    .filter((s) => s && s.id)
    .slice()
    .sort((a, b) => (Number(b.updatedAt) || 0) - (Number(a.updatedAt) || 0));
  const matches = [];
  for (const s of sorted) {
    if (matches.length >= limit) break;
    const title = String(s.title || '');
    const msgs = Array.isArray(s.messages) ? s.messages : [];
    let matchedInSession = false;
    for (let i = msgs.length - 1; i >= 0; i--) {
      if (matches.length >= limit) break;
      const m = msgs[i];
      if (!m || typeof m.content !== 'string') continue;
      const lower = m.content.toLowerCase();
      if (terms.every((term) => lower.includes(term))) {
        const hitIdx = lower.indexOf(terms[0]);
        const start = Math.max(0, hitIdx - 60);
        const snippet = m.content.slice(start, start + 220).replace(/\s+/g, ' ').trim();
        matches.push({
          sessionId: s.id,
          title,
          updatedAt: Number(s.updatedAt) || 0,
          role: m.role || 'user',
          messageIndex: i,
          snippet,
        });
        matchedInSession = true;
      }
    }
    if (!matchedInSession && title) {
      const lowerTitle = title.toLowerCase();
      if (terms.every((term) => lowerTitle.includes(term))) {
        matches.push({
          sessionId: s.id,
          title,
          updatedAt: Number(s.updatedAt) || 0,
          role: 'title',
          messageIndex: -1,
          snippet: title,
        });
      }
    }
  }
  return matches;
}

function readConversationFromSessions(sessions = [], sessionId = '', opts = {}) {
  const sid = String(sessionId || '').trim();
  if (!sid) return null;
  const hit = (Array.isArray(sessions) ? sessions : []).find((s) => s && s.id === sid);
  if (!hit) return null;
  const maxMessages = Math.max(1, Math.min(40, Number(opts.maxMessages) || 20));
  const msgs = Array.isArray(hit.messages) ? hit.messages : [];
  const startIdx = Math.max(0, msgs.length - maxMessages);
  const sliced = msgs.slice(startIdx).map((m, offset) => ({
    index: startIdx + offset,
    role: m?.role || 'user',
    content: String(m?.content || '').slice(0, 2000),
    ts: Number(m?.ts) || 0,
  }));
  return {
    id: hit.id,
    title: String(hit.title || ''),
    createdAt: Number(hit.createdAt) || 0,
    updatedAt: Number(hit.updatedAt) || 0,
    messageCount: msgs.length,
    messages: sliced,
  };
}

function initPanvoAgent(ctx) {
  function getRawAgentConfig() {
    return normalizeAgentConfig(ctx.store?.settings?.panvoAgent || {});
  }

  function saveRawAgentConfig(nextCfg) {
    if (!ctx.store.settings || typeof ctx.store.settings !== 'object') {
      ctx.store.settings = {};
    }
    const prevOrbPos = ctx.store.settings.panvoAgent?.orbPos;
    const prevPanelBounds = ctx.store.settings.panvoAgent?.panelBounds;
    ctx.store.settings.panvoAgent = normalizeAgentConfig(nextCfg);
    if (prevOrbPos) ctx.store.settings.panvoAgent.orbPos = prevOrbPos;
    if (prevPanelBounds) ctx.store.settings.panvoAgent.panelBounds = prevPanelBounds;
    try { ctx.saveStore?.(); } catch {}
    return ctx.store.settings.panvoAgent;
  }

  function ensureAgentProfile() {
    if (!ctx.store) return AGENT_PROFILE_ID;
    if (!Array.isArray(ctx.store.profiles)) ctx.store.profiles = [];
    if (!ctx.store.profiles.some(p => p && (p.id === AGENT_PROFILE_ID || p.partition === AGENT_PARTITION))) {
      ctx.store.profiles.push({
        id: AGENT_PROFILE_ID,
        name: 'AI 默认容器',
        color: '#0074e8',
        kind: 'ai',
        avatar: 'preset:ai',
        partition: AGENT_PARTITION,
        ownerClientId: 'default',
      });
      try { ctx.saveStore?.(); } catch {}
    }
    return AGENT_PROFILE_ID;
  }

  let activeSessionWorkspaceFolders = [];

  function buildAgentClientContext() {
    const pid = ensureAgentProfile();
    const cfg = getRawAgentConfig();
    return {
      id: AGENT_CLIENT_ID,
      clientId: AGENT_CLIENT_ID,
      name: cfg.assistantName || 'Panvo AI',
      color: AGENT_COLOR,
      partition: AGENT_PARTITION,
      profileId: pid,
      // Intentionally excludes 'eval' and 'admin' — adheres strictly to 3-state permissions & confirmation popups (R-AGENT-01)
      scopes: ['read', 'interact', 'navigate', 'downloads'],
      ...(activeSessionWorkspaceFolders.length ? { extraWorkspaceFolders: activeSessionWorkspaceFolders } : {}),
    };
  }

  // Session persistence (local JSON in userData, never stores API keys)
  function getSessionsFilePath() {
    try { return path.join(app.getPath('userData'), 'panvo-agent-sessions.json'); } catch { return ''; }
  }

  function loadSessions() {
    const fp = getSessionsFilePath();
    if (!fp || !fs.existsSync(fp)) return [];
    try {
      const raw = JSON.parse(fs.readFileSync(fp, 'utf8'));
      return Array.isArray(raw) ? raw : [];
    } catch {
      return [];
    }
  }

  function saveSessions(list) {
    const fp = getSessionsFilePath();
    if (!fp) return;
    try {
      const trimmed = (Array.isArray(list) ? list : []).slice(0, MAX_STORED_SESSIONS);
      fs.writeFileSync(fp, JSON.stringify(trimmed, null, 2), { encoding: 'utf8', mode: 0o600 });
    } catch {}
  }

  function createSessionObj(title = '') {
    const now = Date.now();
    return {
      id: `as_${now}_${Math.random().toString(36).slice(2, 8)}`,
      title: String(title || '').trim().slice(0, 60) || '',
      createdAt: now,
      updatedAt: now,
      messages: [],
      workspaceFolders: [],
    };
  }

  const MAX_RECENT_FOLDERS = 30;
  function getRecentFoldersFilePath() {
    try { return path.join(app.getPath('userData'), 'panvo-agent-recent-folders.json'); } catch { return ''; }
  }

  function formatFolderDisplayPath(absPath) {
    const p = String(absPath || '');
    const home = os.homedir();
    if (home && (p === home || p.startsWith(home + path.sep))) {
      return '~' + p.slice(home.length);
    }
    return p;
  }

  function buildFolderItem(absPath) {
    const p = path.resolve(String(absPath || ''));
    let exists = false;
    try { exists = fs.existsSync(p) && fs.statSync(p).isDirectory(); } catch {}
    return {
      path: p,
      name: path.basename(p) || p,
      displayPath: formatFolderDisplayPath(p),
      exists,
    };
  }

  function sanitizeWorkspaceFolders(rawList, limit = 20) {
    let userDataDir = '';
    try { userDataDir = app.getPath('userData'); } catch {}
    const seen = new Set();
    const out = [];
    for (const item of (Array.isArray(rawList) ? rawList : [])) {
      const s = typeof item === 'string' ? item.trim() : String(item?.path || '').trim();
      if (!s) continue;
      const abs = path.resolve(s);
      if (seen.has(abs)) continue;
      if (checkSensitivePath(abs, { userDataDir }).blocked) continue;
      seen.add(abs);
      out.push(abs);
      if (out.length >= limit) break;
    }
    return out;
  }

  function loadRecentFolders() {
    const fp = getRecentFoldersFilePath();
    if (!fp || !fs.existsSync(fp)) return [];
    try {
      const raw = JSON.parse(fs.readFileSync(fp, 'utf8'));
      return Array.isArray(raw) ? sanitizeWorkspaceFolders(raw, MAX_RECENT_FOLDERS) : [];
    } catch {
      return [];
    }
  }

  function saveRecentFolders(list) {
    const fp = getRecentFoldersFilePath();
    if (!fp) return;
    try {
      const trimmed = (Array.isArray(list) ? list : []).slice(0, MAX_RECENT_FOLDERS);
      fs.writeFileSync(fp, JSON.stringify(trimmed, null, 2), { encoding: 'utf8', mode: 0o600 });
    } catch {}
  }

  // Memory persistence (local Markdown file in userData, never stores API keys)
  function getMemoryFilePath() {
    try { return path.join(app.getPath('userData'), 'panvo-agent-memory.md'); } catch { return ''; }
  }

  function loadMemoryText() {
    const fp = getMemoryFilePath();
    if (!fp || !fs.existsSync(fp)) return '';
    try { return fs.readFileSync(fp, 'utf8'); } catch { return ''; }
  }

  function saveMemoryText(content) {
    const fp = getMemoryFilePath();
    if (!fp) return false;
    try {
      fs.writeFileSync(fp, String(content || '').slice(0, 32000), { encoding: 'utf8', mode: 0o600 });
      return true;
    } catch {
      return false;
    }
  }

  function assertAgentSender(e) {
    const panelWc = ctx.getAgentPanelWebContents?.();
    if (panelWc && e?.sender === panelWc) return;
    ctx.assertMainSender?.(e);
  }

  const skillsFetchImpl = (targetUrl, opts = {}) => {
    try {
      if (net && typeof net.fetch === 'function') {
        const ses = session && typeof session.fromPartition === 'function'
          ? session.fromPartition(AGENT_PARTITION)
          : undefined;
        return net.fetch(targetUrl, ses ? { ...opts, session: ses } : opts);
      }
    } catch {}
    return globalThis.fetch(targetUrl, opts);
  };

  const notifySkillsUpdated = () => {
    try { ctx.sendMain?.('agent-config-updated'); } catch {}
    try {
      const pwc = ctx.getAgentPanelWebContents?.();
      if (pwc && !pwc.isDestroyed()) pwc.send('agent-config-updated');
    } catch {}
  };

  const skillsManager = createAgentSkillsManager({
    getUserDataDir: () => { try { return app.getPath('userData'); } catch { return ''; } },
    getAllowedLocalRoots: () => {
      const roots = [];
      try {
        const aiDl = ctx.mcpManager?.getStatus?.()?.aiDownloadDir;
        if (aiDl) roots.push(aiDl);
      } catch {}
      try {
        const sysDl = app?.getPath?.('downloads');
        if (sysDl) roots.push(sysDl);
      } catch {}
      try { roots.push(os.tmpdir()); } catch {}
      return roots;
    },
    dialog,
    fetchImpl: skillsFetchImpl,
  });

  const voiceTtsManager = createVoiceTtsManager({
    getUserDataDir: () => { try { return app.getPath('userData'); } catch { return ''; } },
    fetchImpl: skillsFetchImpl,
    emitProgress: (prog) => {
      try { ctx.sendMain?.('agent-voice-download-progress', prog); } catch {}
      try {
        const pwc = ctx.getAgentPanelWebContents?.();
        if (pwc && !pwc.isDestroyed()) pwc.send('agent-voice-download-progress', prog);
      } catch {}
    },
  });

  const localSttManager = createLocalSttManager({
    getUserDataDir: () => { try { return app.getPath('userData'); } catch { return ''; } },
    fetchImpl: skillsFetchImpl,
    emitProgress: (prog) => {
      try { ctx.sendMain?.('agent-voice-stt-download-progress', prog); } catch {}
      try {
        const pwc = ctx.getAgentPanelWebContents?.();
        if (pwc && !pwc.isDestroyed()) pwc.send('agent-voice-stt-download-progress', prog);
      } catch {}
    },
  });

  const emitAgentEvent = (ev) => {
    try { ctx.sendMain?.('agent-event', ev); } catch {}
    try {
      const pwc = ctx.getAgentPanelWebContents?.();
      if (pwc && !pwc.isDestroyed()) pwc.send('agent-event', ev);
    } catch {}
    try { ctx.onAgentOrbEvent?.(ev); } catch {}
    if (ev && (ev.type === 'exec_approval_requested' || ev.type === 'exec_approval_resolved')) {
      try {
        const assistantName = getRawAgentConfig().assistantName || '';
        ctx.aiAlertOverlay?.handleMcpEvent?.(assistantName ? { ...ev, assistantName } : ev);
      } catch {}
    }
  };

  const playbookManager = createPlaybookManager({
    filePath: (() => {
      try {
        const ud = app.getPath('userData');
        return ud ? path.join(ud, 'agent-playbooks.json') : null;
      } catch {
        return null;
      }
    })(),
  });
  function getContainerLocalToolPermissions() {
    const out = {};
    for (const [agentTool, mcpTool] of Object.entries(AGENT_TO_CONTAINER_LOCAL_TOOL)) {
      const state = ctx.mcpManager?.getEffectiveToolPermission?.(mcpTool, AGENT_PROFILE_ID);
      out[agentTool] = (state === 'allow' || state === 'ask' || state === 'deny') ? state : 'deny';
    }
    return out;
  }

  function isContainerLocalExecAnyEnabled() {
    const perms = getContainerLocalToolPermissions();
    return Object.values(perms).some((st) => st === 'allow' || st === 'ask');
  }

  function isContainerLocalShellEnabled() {
    const perms = getContainerLocalToolPermissions();
    return perms.agent_run_shell === 'allow' || perms.agent_run_shell === 'ask';
  }

  const externalMcpManager = createExternalMcpManager({
    filePath: (() => {
      try {
        const ud = app.getPath('userData');
        return ud ? path.join(ud, 'external-mcp-servers.json') : null;
      } catch {
        return null;
      }
    })(),
    safeStorage,
    fetchImpl: skillsFetchImpl,
    isLocalExecAllowed: () => isContainerLocalShellEnabled(),
  });

  const agentRouter = createAgentRouter({
    playbookManager,
    statsFilePath: (() => {
      try {
        const ud = app.getPath('userData');
        return ud ? path.join(ud, 'agent-route-stats.json') : null;
      } catch {
        return null;
      }
    })(),
    getExternalChannels: () => {
      const skillChannels = buildExternalChannelsFromSkills(skillsManager.listSkills());
      const extMcpChannels = externalMcpManager.buildRouterChannels();
      const cliEnabled = isContainerLocalShellEnabled();
      const cliChannels = cliEnabled ? DEFAULT_EXTERNAL_CHANNELS : [];
      return [...extMcpChannels, ...skillChannels, ...cliChannels];
    },
    probeExternalChannel: async (ch) => {
      if (!ch) return { available: false };
      if (ch.fromExternalMcp) {
        return await externalMcpManager.probeRouterChannel(ch);
      }
      if (ch.fromSkill) {
        return { available: true, authState: ch.authState || 'ready', estimatedCost: ch.estimatedCost || 'free' };
      }
      if (ch.channel === 'cli' && ch.binary) {
        if (!isContainerLocalShellEnabled()) return { available: false };
        const installed = await new Promise((resolve) => {
          execFile(ch.binary, ['--version'], { timeout: 1200, windowsHide: true }, (err) => {
            resolve(!err);
          });
        });
        if (!installed) return { available: false };
        return { available: true, authState: ch.authState || 'ready', estimatedCost: ch.estimatedCost || 'free' };
      }
      return { available: true, authState: ch.authState || 'ready', estimatedCost: ch.estimatedCost || 'free' };
    },
  });
  let lastDistilledRun = null;

  const execManager = createAgentExecManager({
    getUserDataDir: () => { try { return app.getPath('userData'); } catch { return ''; } },
    emitEvent: emitAgentEvent,
    recordAudit: (entry = {}) => {
      const clientCtx = buildAgentClientContext();
      const errText = entry.error
        || entry.reason
        || (entry.decision === 'deny' ? 'User denied local execution request' : entry.decision === 'cancelled' ? 'Approval cancelled' : '');
      ctx.mcpManager?.recordBridgeAudit?.({
        clientId: clientCtx.clientId,
        clientName: clientCtx.name,
        profileId: clientCtx.profileId,
        partition: clientCtx.partition,
        tool: entry.tool || entry.toolName || 'agent_exec',
        summary: entry.summary || entry.actionSummary || '',
        status: entry.status || (entry.ok === true ? 'ok' : 'error'),
        ...(errText ? { error: errText } : {}),
        durationMs: Number(entry.durationMs) || 0,
      });
    },
  });

  const orchestrator = createAgentOrchestrator({
    getConfig: () => getRawAgentConfig(),
    getApiKey: () => decryptApiKey(getRawAgentConfig().encryptedApiKey, safeStorage),
    getMemoryText: () => loadMemoryText(),
    getSkillsText: (q = '') => skillsManager.getEnabledSkillsPrompt(q),
    getAiWindows: () => ctx.mcpManager?.getStatus?.()?.aiWindows || [],
    getToolDefinitions: () => ctx.mcpManager?.TOOL_DEFINITIONS || [],
    planRoute: (input) => agentRouter.planRoute(input),
    getDomainAntiPatterns: (host, limit) => playbookManager.getAntiPatternsForHost(host, limit),
    getLocalAntiPatterns: (domain, limit) => playbookManager.getAntiPatternsForLocal(domain, limit),
    getExternalMcpSummary: () => externalMcpManager.getEnabledSummaryPrompt(),
    getLocalToolPermissions: () => getContainerLocalToolPermissions(),
    onRunComplete: (rec) => {
      appendRunTrace(logger.getLogDir?.(), rec);
      const extractHostSafe = (rawUrl) => {
        try { return new URL(String(rawUrl || '')).hostname.toLowerCase().replace(/^www\./, ''); } catch { return ''; }
      };
      const runSucceeded = rec && (rec.status === 'done' || rec.status === 'completed');
      const isTakeoverResumePrompt = /^(?:我已完成对窗口「.+」的人工接管操作|我已完成對視窗「.+」的人工接管操作|I have completed (?:the )?manual takeover)/i.test(String(rec?.userPrompt || '').trim());
      const allowAutoDistill = runSucceeded && !rec.hasSilentNoop && !isTakeoverResumePrompt;
      const fallbackUrl = rec?.lastPageUrl || '';
      const fallbackHost = rec?.routeDomain || extractHostSafe(fallbackUrl);
      let distilledHost = '';
      if (allowAutoDistill && Array.isArray(rec.toolSteps) && rec.toolSteps.length >= 2) {
        const distilled = distillStepsFromTrace(rec.toolSteps, { fallbackUrl, fallbackHost });
        distilledHost = distilled.host || '';
        if (distilled.steps.length >= 1) {
          lastDistilledRun = { ...distilled, sourceRunId: rec.runId || '', savedAt: Date.now() };
        }
        // Automatically persist completed multi-step browser workflows (distillStepsFromTrace already skips ok:false steps)
        if (distilled.host && distilled.steps.length >= 2) {
          try {
            playbookManager.autoDistillAndSave({
              toolSteps: rec.toolSteps,
              userPrompt: rec.userPrompt || '',
              runId: rec.runId || '',
              minSteps: 2,
              fallbackUrl,
              fallbackHost,
            });
          } catch {}
        }
      }
      const hasLocalToolStep = Array.isArray(rec?.toolSteps) && rec.toolSteps.some((s) => s && LOCAL_TOOL_NAMES.has(String(s.tool || s.name || '')));
      if (rec && Array.isArray(rec.toolSteps) && (rec.toolSteps.length >= 2 || hasLocalToolStep)) {
        try {
          playbookManager.recordAntiPatternsFromRun({
            toolSteps: rec.toolSteps,
            fallbackHost,
            fallbackUrl,
          });
        } catch {}
      }
      if (rec) {
        const effectiveDomain = rec.routeDomain || extractHostSafe(rec.lastPageUrl) || distilledHost || '';
        agentRouter.recordOutcome({
          domain: effectiveDomain,
          channel: rec.routeChannel || 'web_builtin',
          ok: runSucceeded,
          checkOutcome: rec.checkOutcome || 'verified',
          durationMs: rec.durationMs || 0,
          steps: rec.totalSteps || 0,
          takeover: !!rec.hadTakeover,
        });
      }
    },
    callMcpTool: async (toolName, args) => {
      if (!ctx.mcpManager || typeof ctx.mcpManager.handleToolCall !== 'function') {
        throw new Error('Panvo MCP manager is unavailable');
      }
      return await ctx.mcpManager.handleToolCall(toolName, args, buildAgentClientContext());
    },
    callInternalTool: async (toolName, args = {}, toolCtx = {}) => {
      if (EXEC_AGENT_TOOL_NAMES.has(toolName)) {
        const perms = getContainerLocalToolPermissions();
        const permState = perms[toolName] || 'deny';
        if (permState === 'deny') {
          return { ok: false, blocked: true, error: `PERMISSION_DENIED: "${toolName}" is disabled in AI container permissions` };
        }
        return await execManager.executeTool(toolName, args, {
          ...toolCtx,
          autoApprovePolicy: permState,
          apiKey: decryptApiKey(getRawAgentConfig().encryptedApiKey, safeStorage),
        });
      }

      if (toolName === 'agent_list_external_mcp_tools') {
        const res = await externalMcpManager.listTools(args.serverId || '');
        return res;
      }

      if (toolName === 'agent_call_external_mcp_tool') {
        return await executeExternalMcpToolCall({
          externalMcpManager,
          execManager,
          getLocalExecEnabled: () => Boolean(getRawAgentConfig().localExecEnabled),
          recordAudit: (entry = {}) => {
            const clientCtx = buildAgentClientContext();
            ctx.mcpManager?.recordBridgeAudit?.({
              clientId: clientCtx.clientId,
              clientName: clientCtx.name,
              profileId: clientCtx.profileId,
              partition: clientCtx.partition,
              tool: entry.tool || 'agent_call_external_mcp_tool',
              summary: entry.summary || '',
              status: entry.status || (entry.ok ? 'ok' : 'error'),
              ...(entry.error ? { error: entry.error } : {}),
              durationMs: Number(entry.durationMs) || 0,
            });
          },
          args,
          toolCtx,
        });
      }

      if (toolName === 'agent_list_skills') {
        const list = skillsManager.listSkills().map(({ id, name, description, enabled, source }) => ({
          id, name, description, enabled, source,
        }));
        return { ok: true, count: list.length, skills: list };
      }

      if (toolName === 'agent_read_skill') {
        return skillsManager.readSkill(args.idOrName);
      }

      if (toolName === 'agent_list_conversations') {
        const conversations = listConversationsFromSessions(loadSessions(), { limit: args.limit });
        return { ok: true, count: conversations.length, conversations };
      }

      if (toolName === 'agent_search_conversations') {
        const q = String(args.query || '').trim();
        if (!q) return { ok: false, error: 'Search query cannot be empty' };
        const matches = searchConversationsInSessions(loadSessions(), q, { limit: args.limit });
        return { ok: true, query: q, count: matches.length, matches };
      }

      if (toolName === 'agent_read_conversation') {
        const sessionData = readConversationFromSessions(loadSessions(), args.sessionId, { maxMessages: args.maxMessages });
        if (!sessionData) return { ok: false, error: 'Conversation not found' };
        return { ok: true, session: sessionData };
      }

      if (toolName === 'agent_get_recent_traces') {
        const res = readRecentTraces(logger.getLogDir?.(), {
          limit: args.limit,
          includeSteps: args.includeSteps !== false,
          sessionId: args.onlyCurrentSession ? String(args._sessionId || '') : '',
        });
        return res;
      }

      if (toolName === 'agent_get_memory') {
        const enabled = getRawAgentConfig().memoryEnabled !== false;
        const content = loadMemoryText();
        return { ok: true, enabled, content, length: content.length };
      }

      if (toolName === 'agent_update_memory') {
        const enabled = getRawAgentConfig().memoryEnabled !== false;
        if (!enabled) return { ok: false, error: 'Persistent memory is disabled in settings' };
        const res = applyMemoryUpdate(loadMemoryText(), args.content, args.mode);
        if (!res.ok) return res;
        const saved = saveMemoryText(res.content);
        if (!saved) return { ok: false, error: 'Failed to save memory file' };
        notifySkillsUpdated();
        return { ok: true, mode: res.mode, length: res.content.length, saved: true };
      }

      if (toolName === 'agent_install_skill' || toolName === 'agent_toggle_skill' || toolName === 'agent_delete_skill') {
        const t0 = Date.now();
        const clientCtx = buildAgentClientContext();
        const targetDesc = args.url || args.filePath || args.name || args.idOrName || 'skill';
        const summary = `${toolName}(${String(targetDesc).slice(0, 80)})`;
        if (ctx.mcpManager && typeof ctx.mcpManager.checkBridgePermission === 'function') {
          const perm = await ctx.mcpManager.checkBridgePermission({
            clientId: clientCtx.clientId,
            clientName: clientCtx.name,
            profileId: clientCtx.profileId,
            toolName: 'agent_manage_skills',
            summary,
          });
          if (!perm?.allowed) {
            ctx.mcpManager.recordBridgeAudit?.({
              clientId: clientCtx.clientId,
              clientName: clientCtx.name,
              profileId: clientCtx.profileId,
              partition: clientCtx.partition,
              tool: toolName,
              summary,
              status: 'error',
              error: perm?.reason || 'TOOL_PERMISSION_DENIED',
              durationMs: Date.now() - t0,
            });
            return { ok: false, error: perm?.reason || 'Permission denied by user' };
          }
        }

        let out;
        if (toolName === 'agent_install_skill') {
          const overwrite = Boolean(args.overwrite);
          let res;
          if (args.url) {
            res = await skillsManager.installSkillsFromUrl(args.url, {
              name: args.name,
              description: args.description,
              include: args.include,
              overwrite,
            });
          } else if (args.filePath) {
            res = await skillsManager.installSkillFromPath(args.filePath, {
              name: args.name,
              description: args.description,
              include: args.include,
              overwrite,
              restrictToAllowedRoots: true,
            });
          } else {
            res = skillsManager.installSkillFromContent({
              name: args.name,
              description: args.description,
              content: args.content,
              source: 'chat',
              overwrite,
            });
          }
          if (res?.ok) {
            notifySkillsUpdated();
            if (res.batch) {
              out = {
                ok: true,
                batch: true,
                count: res.count,
                totalFound: res.totalFound,
                matchedCount: res.matchedCount,
                installed: res.installed,
                updated: res.updated,
                skipped: res.skipped,
                failed: res.failed,
              };
            } else {
              const sk = res.skill;
              out = {
                ok: true,
                updated: Boolean(res.updated),
                skill: sk ? { id: sk.id, name: sk.name, description: sk.description, enabled: sk.enabled } : null,
              };
            }
          } else {
            out = res || { ok: false, error: 'Failed to install skill' };
          }
        } else if (toolName === 'agent_toggle_skill') {
          out = skillsManager.setSkillEnabled(args.idOrName, Boolean(args.enabled));
          if (out?.ok) notifySkillsUpdated();
        } else {
          out = skillsManager.deleteSkill(args.idOrName);
          if (out?.ok) notifySkillsUpdated();
        }

        ctx.mcpManager?.recordBridgeAudit?.({
          clientId: clientCtx.clientId,
          clientName: clientCtx.name,
          profileId: clientCtx.profileId,
          partition: clientCtx.partition,
          tool: toolName,
          summary,
          status: out?.ok ? 'ok' : 'error',
          ...(out?.ok ? {} : { error: out?.error || 'Skill operation failed' }),
          durationMs: Date.now() - t0,
        });
        return out;
      }

      if (toolName === 'agent_page_run') {
        const t0 = Date.now();
        const clientCtx = buildAgentClientContext();
        const check = validateSafePageScript(args.script);
        if (!check.ok) {
          ctx.mcpManager?.recordBridgeAudit?.({
            clientId: clientCtx.clientId,
            clientName: clientCtx.name,
            profileId: clientCtx.profileId,
            partition: clientCtx.partition,
            winId: args.winId ?? null,
            tool: toolName,
            summary: 'Safe JS blocked',
            status: 'error',
            error: check.error,
            durationMs: Date.now() - t0,
          });
          return { ok: false, error: check.error };
        }
        const winsMap = ctx.wins;
        const rawId = args.winId;
        let targetWin = null;
        let resolvedId = null;
        if (winsMap && typeof winsMap.get === 'function') {
          const asNum = Number(rawId);
          if (Number.isFinite(asNum) && winsMap.has(asNum)) {
            resolvedId = asNum;
            targetWin = winsMap.get(asNum);
          } else {
            const key = String(rawId || '').trim().toLowerCase();
            for (const [wid, tw] of winsMap.entries()) {
              if (tw?.aiManaged && tw.aiAlias && String(tw.aiAlias).trim().toLowerCase() === key) {
                resolvedId = wid;
                targetWin = tw;
                break;
              }
            }
          }
        }
        if (!targetWin) return { ok: false, error: `Window "${rawId}" not found.` };
        if (!targetWin.aiManaged) return { ok: false, error: 'CONTAINER_ISOLATION: agent_page_run only operates on AI-managed windows.' };
        if (targetWin.humanTakeover) return { ok: false, error: 'PRIVACY_LOCKED: Window is under human takeover.' };
        const ownerId = targetWin.aiOwnerClientId;
        if (ownerId && ownerId !== clientCtx.clientId) {
          return { ok: false, error: `WINDOW_OWNED_BY_OTHER: Window #${resolvedId} is owned by another AI client.` };
        }
        const wc = targetWin.view?.webContents;
        if (!wc || wc.isDestroyed()) return { ok: false, error: `Window #${resolvedId} WebContents is destroyed.` };
        const timeoutMs = Math.min(30000, Math.max(500, Number(args.timeoutMs) || 5000));
        let timer = null;
        try {
          const wrappedCode = buildSafeScriptWrapper(check.code);
          const mf = wc.mainFrame;
          const canMainFrame = mf
            && typeof mf.executeJavaScript === 'function'
            && !(typeof mf.isDestroyed === 'function' && mf.isDestroyed());
          const useMainFrame = (typeof wc.isLoading === 'function' && wc.isLoading() && canMainFrame)
            || (typeof wc.executeJavaScript !== 'function' && canMainFrame);
          const execPromise = useMainFrame
            ? mf.executeJavaScript(wrappedCode, true)
            : wc.executeJavaScript(wrappedCode, true);
          const timeoutPromise = new Promise((_, reject) => {
            timer = setTimeout(() => reject(new Error(`SCRIPT_TIMEOUT: exceeded ${timeoutMs}ms`)), timeoutMs);
            if (timer.unref) timer.unref();
          });
          const res = await Promise.race([execPromise, timeoutPromise]);
          ctx.mcpManager?.recordBridgeAudit?.({
            clientId: clientCtx.clientId,
            clientName: clientCtx.name,
            profileId: clientCtx.profileId,
            partition: clientCtx.partition,
            winId: resolvedId,
            tool: toolName,
            summary: `Safe JS (${check.code.length} chars)`,
            status: 'ok',
            durationMs: Date.now() - t0,
          });
          return { ...res, winId: resolvedId };
        } catch (err) {
          const errMsg = String(err?.message || err).slice(0, 240);
          ctx.mcpManager?.recordBridgeAudit?.({
            clientId: clientCtx.clientId,
            clientName: clientCtx.name,
            profileId: clientCtx.profileId,
            partition: clientCtx.partition,
            winId: resolvedId,
            tool: toolName,
            summary: `Safe JS failed (${check.code.length} chars)`,
            status: 'error',
            error: errMsg,
            durationMs: Date.now() - t0,
          });
          return { ok: false, error: errMsg, winId: resolvedId };
        } finally {
          if (timer) clearTimeout(timer);
        }
      }

      if (toolName === 'agent_list_playbooks') {
        if (args.url || args.query) {
          return { ok: true, matches: playbookManager.findMatchingPlaybooks(args.url || '', args.query || ''), total: playbookManager.size() };
        }
        return { ok: true, playbooks: playbookManager.listPlaybooks() };
      }

      if (toolName === 'agent_save_playbook') {
        const useSteps = Array.isArray(args.steps) && args.steps.length ? args.steps : (lastDistilledRun?.steps || []);
        const res = playbookManager.savePlaybook({
          name: args.name,
          description: args.description || '',
          steps: useSteps,
          startUrl: args.startUrl || lastDistilledRun?.startUrl || '',
          sourceRunId: lastDistilledRun?.sourceRunId || '',
          overwrite: args.overwrite !== false,
        });
        if (!res.ok) return res;
        return {
          ok: true,
          id: res.playbook.id,
          name: res.playbook.name,
          stepCount: res.playbook.steps.length,
          vars: res.playbook.vars,
          urlPattern: res.playbook.urlPattern,
          updated: !!res.updated,
        };
      }

      if (toolName === 'agent_replay_playbook') {
        return await playbookManager.replayPlaybook(args.idOrName, {
          winId: args.winId ?? null,
          vars: args.vars && typeof args.vars === 'object' ? args.vars : {},
          preFlightCheck: async ({ winId: targetWinId, selectors = [] }) => {
            const wid = Number(targetWinId);
            const targetWin = Number.isFinite(wid) ? ctx.wins?.get?.(wid) : null;
            const wc = targetWin?.view?.webContents;
            if (!targetWin || targetWin.humanTakeover || !wc || wc.isDestroyed()) {
              return { skipped: true };
            }
            if (typeof wc.isLoadingMainFrame === 'function' && wc.isLoadingMainFrame()) {
              return { skipped: true };
            }
            const url = typeof wc.getURL === 'function' ? String(wc.getURL() || '') : '';
            if (!url || !/^https?:/i.test(url)) {
              return { skipped: true };
            }
            const cleanSelectors = Array.isArray(selectors) ? selectors.filter((s) => typeof s === 'string' && s.trim()).slice(0, 1) : [];
            let missingSelectors = [];
            let checkedSelectors = 0;
            if (cleanSelectors.length > 0 && /^https?:/i.test(url)) {
              try {
                const probeJs = `(() => {
                  const sels = ${JSON.stringify(cleanSelectors)};
                  const missing = [];
                  for (const s of sels) {
                    try { if (!document.querySelector(s)) missing.push(s); } catch { missing.push(s); }
                  }
                  return { checked: sels.length, missing };
                })()`;
                const probe = await Promise.race([
                  wc.executeJavaScript(probeJs, true),
                  new Promise((r) => setTimeout(() => r(null), 800)),
                ]).catch(() => null);
                if (probe && typeof probe === 'object') {
                  checkedSelectors = Number(probe.checked) || 0;
                  missingSelectors = Array.isArray(probe.missing) ? probe.missing : [];
                }
              } catch {}
            }
            return { url, checkedSelectors, missingSelectors };
          },
          callMcpTool: async (tName, tArgs) => {
            if (!ctx.mcpManager || typeof ctx.mcpManager.handleToolCall !== 'function') {
              throw new Error('Panvo MCP manager is unavailable');
            }
            return await ctx.mcpManager.handleToolCall(tName, tArgs, buildAgentClientContext());
          },
        });
      }

      if (toolName === 'agent_delete_playbook') {
        return playbookManager.deletePlaybook(args.idOrName);
      }

      return { ok: false, error: `Unknown internal tool: ${toolName}` };
    },
    emitEvent: emitAgentEvent,
  });

  ipcMain.handle('agent:get-ui-prefs', (e) => {
    assertAgentSender(e);
    return {
      ok: true,
      theme: ctx.store?.settings?.theme || 'auto',
      lang: ctx.store?.settings?.language || ctx.store?.settings?.lang || 'system',
    };
  });

  ipcMain.handle('agent:list-playbooks', (e) => {
    assertAgentSender(e);
    return {
      ok: true,
      playbooks: playbookManager.listPlaybooks(),
      domainStats: agentRouter.getDomainStats(),
    };
  });

  ipcMain.handle('agent:delete-playbook', (e, idOrName) => {
    assertAgentSender(e);
    return playbookManager.deletePlaybook(idOrName);
  });

  function buildPublicAgentConfig(raw) {
    const pub = toPublicAgentConfig(raw);
    pub.localExecEnabled = isContainerLocalExecAnyEnabled();
    pub.localToolPermissions = getContainerLocalToolPermissions();
    return pub;
  }

  ipcMain.handle('agent:get-config', (e) => {
    assertAgentSender(e);
    voiceTtsManager.refreshRemoteCatalog({ force: false }).catch((err) => {
      logger.warn('agent-tts', 'refreshRemoteCatalog failed', { error: String(err?.message || err).slice(0, 160) });
    });
    return {
      ok: true,
      config: buildPublicAgentConfig(getRawAgentConfig()),
      presets: Object.values(PROVIDER_PRESETS),
      voiceCloudPresets: voiceTtsManager.getCloudPresets(),
      personaDefaults: PERSONA_INSTRUCTIONS,
      allowedTools: [...ALLOWED_AGENT_TOOLS],
    };
  });

  ipcMain.handle('agent:save-config', (e, patch = {}) => {
    assertAgentSender(e);
    const cur = getRawAgentConfig();
    const next = {
      ...cur,
      customProviders: Array.isArray(cur.customProviders) ? cur.customProviders.map(cp => ({ ...cp })) : [],
      providerKeys: { ...(cur.providerKeys || {}) },
      providerConfigs: { ...(cur.providerConfigs || {}) },
      voiceCloudKeys: { ...(cur.voiceCloudKeys || {}) },
      voiceCloudConfigs: { ...(cur.voiceCloudConfigs || {}) },
    };
    const isKnownProv = (pid) => Boolean(PROVIDER_PRESETS[pid] || next.customProviders.some(cp => cp.id === pid));
    const saveCurProviderSnapshot = () => {
      if (!isKnownProv(cur.provider)) return;
      const prevBaseUrl = typeof patch.prevBaseUrl === 'string' ? patch.prevBaseUrl : cur.baseUrl;
      const prevModel = typeof patch.prevModel === 'string' ? patch.prevModel : cur.model;
      next.providerConfigs[cur.provider] = {
        baseUrl: prevBaseUrl,
        model: prevModel,
      };
      const cp = next.customProviders.find(x => x.id === cur.provider);
      if (cp) {
        cp.baseUrl = prevBaseUrl;
        cp.model = prevModel;
      }
    };
    saveCurProviderSnapshot();
    if (VOICE_CLOUD_PRESETS[cur.voiceCloudProvider]) {
      next.voiceCloudConfigs[cur.voiceCloudProvider] = {
        baseUrl: cur.voiceCloudBaseUrl,
        model: cur.voiceCloudModel,
        voiceId: cur.voiceCloudVoiceId,
      };
    }
    if (patch.addCustomProvider && typeof patch.addCustomProvider === 'object') {
      const name = String(patch.addCustomProvider.name || '').trim().slice(0, 32);
      if (name && next.customProviders.length < 20) {
        const newId = 'custom_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5);
        const initBaseUrl = String(patch.addCustomProvider.baseUrl || '').trim();
        const initModel = String(patch.addCustomProvider.model || '').trim() || 'gpt-4o-mini';
        next.customProviders.push({ id: newId, name, baseUrl: initBaseUrl, model: initModel });
        next.providerConfigs[newId] = { baseUrl: initBaseUrl, model: initModel };
        patch = { ...patch, provider: newId };
      }
    }
    if (typeof patch.deleteCustomProvider === 'string' && patch.deleteCustomProvider.startsWith('custom_')) {
      const delId = patch.deleteCustomProvider;
      next.customProviders = next.customProviders.filter(cp => cp.id !== delId);
      delete next.providerKeys[delId];
      delete next.providerConfigs[delId];
      if (cur.provider === delId || next.provider === delId) {
        patch = { ...patch, provider: 'deepseek' };
      }
    }
    if (typeof patch.provider === 'string' && patch.provider !== cur.provider) {
      if (isKnownProv(patch.provider)) {
        const nextPreset = getPreset(patch.provider, next.customProviders);
        const savedProvCfg = next.providerConfigs[patch.provider];
        next.provider = patch.provider;
        next.baseUrl = savedProvCfg?.baseUrl !== undefined ? savedProvCfg.baseUrl : nextPreset.baseUrl;
        next.model = savedProvCfg?.model || nextPreset.defaultModel;
      } else {
        next.provider = patch.provider;
      }
      next.encryptedApiKey = '';
      next.keyHint = '';
    } else if (typeof patch.provider === 'string') {
      next.provider = patch.provider;
    }
    if (typeof patch.baseUrl === 'string') next.baseUrl = patch.baseUrl;
    if (typeof patch.model === 'string') next.model = patch.model;
    if (isKnownProv(next.provider)) {
      next.providerConfigs[next.provider] = {
        baseUrl: next.baseUrl,
        model: next.model,
      };
      const activeCp = next.customProviders.find(x => x.id === next.provider);
      if (activeCp) {
        activeCp.baseUrl = next.baseUrl;
        activeCp.model = next.model;
      }
    }
    if (patch.temperature !== undefined) next.temperature = patch.temperature;
    if (typeof patch.shortcut === 'string') next.shortcut = patch.shortcut;
    if (typeof patch.assistantName === 'string') next.assistantName = patch.assistantName;
    if (typeof patch.assistantAvatar === 'string') {
      next.assistantAvatar = patch.assistantAvatar;
      if (!/^file:\/\//i.test(patch.assistantAvatar)) next.assistantAvatarPoster = '';
    }
    if (typeof patch.assistantAvatarPoster === 'string') next.assistantAvatarPoster = patch.assistantAvatarPoster;
    if (typeof patch.personaPreset === 'string') next.personaPreset = patch.personaPreset;
    if (typeof patch.customSystemPrompt === 'string') next.customSystemPrompt = patch.customSystemPrompt;
    if (patch.enabled !== undefined) next.enabled = Boolean(patch.enabled);
    if (patch.orbEnabled !== undefined) next.orbEnabled = Boolean(patch.orbEnabled);
    if (patch.enabled === false) {
      orchestrator.stopRun();
    }
    if (patch.memoryEnabled !== undefined) next.memoryEnabled = Boolean(patch.memoryEnabled);
    if (patch.localExecEnabled !== undefined) next.localExecEnabled = Boolean(patch.localExecEnabled);
    if (patch.streamingEffect !== undefined) next.streamingEffect = Boolean(patch.streamingEffect);
    if (patch.autoAttachPage !== undefined) next.autoAttachPage = Boolean(patch.autoAttachPage);
    if (patch.voiceAutoSpeak !== undefined) next.voiceAutoSpeak = Boolean(patch.voiceAutoSpeak);
    if (patch.voiceAutoSend !== undefined) next.voiceAutoSend = Boolean(patch.voiceAutoSend);
    if (patch.voiceRate !== undefined) next.voiceRate = patch.voiceRate;
    if (typeof patch.voiceName === 'string') next.voiceName = patch.voiceName;
    if (typeof patch.voiceMode === 'string') next.voiceMode = patch.voiceMode;
    if (typeof patch.voiceLocalModel === 'string') next.voiceLocalModel = patch.voiceLocalModel;
    if (typeof patch.voiceCloudProvider === 'string' && patch.voiceCloudProvider !== cur.voiceCloudProvider) {
      if (VOICE_CLOUD_PRESETS[patch.voiceCloudProvider]) {
        const vp = voiceTtsManager.getCloudPreset(patch.voiceCloudProvider);
        const savedVcCfg = next.voiceCloudConfigs[vp.id];
        next.voiceCloudProvider = vp.id;
        next.voiceCloudBaseUrl = savedVcCfg?.baseUrl || vp.baseUrl;
        next.voiceCloudModel = savedVcCfg?.model || vp.defaultModel;
        next.voiceCloudVoiceId = savedVcCfg?.voiceId !== undefined ? savedVcCfg.voiceId : vp.defaultVoiceId;
      }
    } else if (typeof patch.voiceCloudProvider === 'string') {
      next.voiceCloudProvider = patch.voiceCloudProvider;
    }
    if (typeof patch.voiceCloudBaseUrl === 'string') next.voiceCloudBaseUrl = patch.voiceCloudBaseUrl;
    if (typeof patch.voiceCloudModel === 'string') next.voiceCloudModel = patch.voiceCloudModel;
    if (typeof patch.voiceCloudVoiceId === 'string') next.voiceCloudVoiceId = patch.voiceCloudVoiceId;
    if (VOICE_CLOUD_PRESETS[next.voiceCloudProvider]) {
      next.voiceCloudConfigs[next.voiceCloudProvider] = {
        baseUrl: next.voiceCloudBaseUrl,
        model: next.voiceCloudModel,
        voiceId: next.voiceCloudVoiceId,
      };
    }
    if (typeof patch.voiceCloudApiKey === 'string' && patch.voiceCloudApiKey.trim()) {
      const venc = encryptApiKey(patch.voiceCloudApiKey.trim(), safeStorage);
      if (!venc.ok) return { ok: false, errorCode: venc.errorCode, error: venc.error };
      const targetVc = VOICE_CLOUD_PRESETS[next.voiceCloudProvider] ? next.voiceCloudProvider : cur.voiceCloudProvider;
      next.voiceCloudKeys[targetVc] = { encryptedApiKey: venc.encrypted, keyHint: venc.keyHint };
    }
    if (typeof patch.apiKey === 'string' && patch.apiKey.trim()) {
      const enc = encryptApiKey(patch.apiKey.trim(), safeStorage);
      if (!enc.ok) return { ok: false, errorCode: enc.errorCode, error: enc.error };
      const targetProvider = isKnownProv(next.provider) ? next.provider : cur.provider;
      next.providerKeys[targetProvider] = { encryptedApiKey: enc.encrypted, keyHint: enc.keyHint };
      next.encryptedApiKey = enc.encrypted;
      next.keyHint = enc.keyHint;
    }
    const saved = saveRawAgentConfig(next);
    notifySkillsUpdated();
    try { ctx.syncAgentOrb?.(); } catch {}
    return { ok: true, config: buildPublicAgentConfig(saved) };
  });

  ipcMain.handle('agent:save-avatar-media', (e, payload = {}) => {
    assertAgentSender(e);
    const rawBytes = payload?.bytes;
    let buf = null;
    if (Buffer.isBuffer(rawBytes)) buf = rawBytes;
    else if (rawBytes instanceof Uint8Array) buf = Buffer.from(rawBytes.buffer, rawBytes.byteOffset, rawBytes.byteLength);
    else if (rawBytes instanceof ArrayBuffer) buf = Buffer.from(rawBytes);
    else if (Array.isArray(rawBytes)) buf = Buffer.from(rawBytes);
    if (!buf || !buf.length) return { ok: false, error: 'Empty avatar file' };
    const MAX_AVATAR_BYTES = 10 * 1024 * 1024;
    if (buf.length > MAX_AVATAR_BYTES) return { ok: false, errorCode: 'too_large', error: 'Avatar file exceeds 10 MB limit' };
    const mime = String(payload?.mimeType || '').toLowerCase().split(';')[0].trim();
    const rawExt = String(payload?.ext || '').toLowerCase().replace(/^\./, '');
    const mimeExtMap = {
      'video/mp4': '.mp4',
      'video/webm': '.webm',
      'video/quicktime': '.mov',
      'image/gif': '.gif',
      'image/webp': '.webp',
      'image/png': '.png',
      'image/jpeg': '.jpg',
      'image/jpg': '.jpg',
    };
    const fallbackExtMap = { mp4: '.mp4', webm: '.webm', mov: '.mov', gif: '.gif', webp: '.webp', png: '.png', jpg: '.jpg', jpeg: '.jpg' };
    const ext = mimeExtMap[mime] || fallbackExtMap[rawExt] || '';
    if (!ext) return { ok: false, errorCode: 'unsupported', error: 'Unsupported avatar media format' };
    let userDir = '';
    try { userDir = app.getPath('userData'); } catch {}
    if (!userDir) return { ok: false, error: 'User data directory unavailable' };
    const fileName = `panvo-agent-avatar-${Date.now()}${ext}`;
    const targetPath = path.join(userDir, fileName);
    try {
      fs.writeFileSync(targetPath, buf, { mode: 0o600 });
      try {
        for (const f of fs.readdirSync(userDir)) {
          if (f !== fileName && /^panvo-agent-avatar-[a-zA-Z0-9_-]+\.(mp4|webm|mov|gif|webp|png|jpe?g)$/i.test(f)) {
            try { fs.unlinkSync(path.join(userDir, f)); } catch {}
          }
        }
      } catch {}
      const avatarUrl = pathToFileURL(targetPath).href;
      const posterRaw = String(payload?.posterDataUrl || '').trim();
      const posterDataUrl = /^data:image\/(png|jpeg|jpg|webp);base64,[A-Za-z0-9+/=]+$/i.test(posterRaw) ? posterRaw.slice(0, 65536) : '';
      return { ok: true, avatarUrl, posterDataUrl };
    } catch (err) {
      return { ok: false, error: err?.message || 'Failed to save avatar file' };
    }
  });

  ipcMain.handle('agent:clear-key', (e) => {
    assertAgentSender(e);
    const cur = getRawAgentConfig();
    const nextKeys = { ...(cur.providerKeys || {}) };
    delete nextKeys[cur.provider];
    const saved = saveRawAgentConfig({ ...cur, providerKeys: nextKeys, encryptedApiKey: '', keyHint: '' });
    try { ctx.syncAgentOrb?.(); } catch {}
    return { ok: true, config: buildPublicAgentConfig(saved) };
  });

  ipcMain.handle('agent:reset-defaults', (e, opts = {}) => {
    assertAgentSender(e);
    const sel = opts && typeof opts === 'object' ? opts : {};
    const cur = getRawAgentConfig();
    const next = {
      ...cur,
      providerKeys: { ...(cur.providerKeys || {}) },
      voiceCloudKeys: { ...(cur.voiceCloudKeys || {}) },
    };
    let skillsChanged = false;
    if (sel.memory === true) {
      saveMemoryText('');
      skillsChanged = true;
    }
    if (sel.skills === true) {
      const allSkills = skillsManager.listSkills();
      if (allSkills.length) {
        skillsManager.deleteSkillsBatch(allSkills.map(s => s.id).filter(Boolean));
      }
      skillsChanged = true;
    }
    if (sel.persona === true) {
      next.personaPreset = DEFAULT_AGENT_CONFIG.personaPreset;
      next.customSystemPrompt = '';
      next.memoryEnabled = DEFAULT_AGENT_CONFIG.memoryEnabled;
    }
    if (sel.historyAndUserData === true) {
      execManager.clearSessionGrants();
      saveSessions([]);
      saveRecentFolders([]);
      next.assistantName = DEFAULT_AGENT_CONFIG.assistantName;
      next.assistantAvatar = DEFAULT_AGENT_CONFIG.assistantAvatar;
      next.assistantAvatarPoster = '';
      try {
        const userDir = app.getPath('userData');
        for (const f of fs.readdirSync(userDir)) {
          if (/^panvo-agent-avatar-[a-zA-Z0-9_-]+\.(mp4|webm|mov|gif|webp|png|jpe?g)$/i.test(f)) {
            try { fs.unlinkSync(path.join(userDir, f)); } catch {}
          }
        }
      } catch {}
      skillsChanged = true;
    }
    if (sel.disableAndClearApi === true) {
      next.enabled = false;
      next.providerKeys = {};
      next.encryptedApiKey = '';
      next.keyHint = '';
      next.voiceCloudKeys = {};
      orchestrator.stopRun();
    }
    const saved = saveRawAgentConfig(next);
    if (skillsChanged) notifySkillsUpdated();
    try { ctx.syncAgentOrb?.(); } catch {}
    return { ok: true, config: buildPublicAgentConfig(saved) };
  });

  ipcMain.handle('agent:test-connection', async (e, override = null) => {
    assertAgentSender(e);
    const cur = getRawAgentConfig();
    const cfg = override && typeof override === 'object'
      ? normalizeAgentConfig({ ...cur, ...override, encryptedApiKey: '', keyHint: '' })
      : cur;
    const savedEnc = cur.providerKeys?.[cfg.provider]?.encryptedApiKey || (cfg.provider === cur.provider ? cur.encryptedApiKey : '');
    const rawKey = (override && typeof override.apiKey === 'string' && override.apiKey.trim())
      ? override.apiKey.trim()
      : decryptApiKey(savedEnc, safeStorage);
    return await testProviderConnection({ config: cfg, apiKey: rawKey });
  });

  ipcMain.handle('agent:list-models', async (e, override = null) => {
    assertAgentSender(e);
    const cur = getRawAgentConfig();
    const cfg = override && typeof override === 'object'
      ? normalizeAgentConfig({ ...cur, ...override, encryptedApiKey: '', keyHint: '' })
      : cur;
    const savedEnc = cur.providerKeys?.[cfg.provider]?.encryptedApiKey || (cfg.provider === cur.provider ? cur.encryptedApiKey : '');
    const rawKey = (override && typeof override.apiKey === 'string' && override.apiKey.trim())
      ? override.apiKey.trim()
      : decryptApiKey(savedEnc, safeStorage);
    return await fetchProviderModels({ config: cfg, apiKey: rawKey });
  });

  ipcMain.handle('agent:list-sessions', (e) => {
    assertAgentSender(e);
    const list = loadSessions().map(s => ({
      id: s.id,
      title: s.title,
      createdAt: s.createdAt,
      updatedAt: s.updatedAt,
      messageCount: Array.isArray(s.messages) ? s.messages.length : 0,
    }));
    return { ok: true, sessions: list };
  });

  ipcMain.handle('agent:get-session', (e, sessionId) => {
    assertAgentSender(e);
    const hit = loadSessions().find(s => s && s.id === sessionId) || null;
    return { ok: Boolean(hit), session: hit };
  });

  ipcMain.handle('agent:delete-session', (e, sessionId) => {
    assertAgentSender(e);
    execManager.clearSessionGrants(sessionId);
    const list = loadSessions().filter(s => s && s.id !== sessionId);
    saveSessions(list);
    return { ok: true };
  });

  ipcMain.handle('agent:rename-session', (e, sessionId, title = '') => {
    assertAgentSender(e);
    const nextTitle = String(title || '').trim().slice(0, 60);
    if (!nextTitle) return { ok: false, error: 'Title cannot be empty' };
    const list = loadSessions();
    const hit = list.find(s => s && s.id === sessionId);
    if (!hit) return { ok: false, error: 'Session not found' };
    hit.title = nextTitle;
    hit.updatedAt = Date.now();
    saveSessions(list);
    return { ok: true, session: hit };
  });

  ipcMain.handle('agent:clear-sessions', (e) => {
    assertAgentSender(e);
    execManager.clearSessionGrants();
    saveSessions([]);
    return { ok: true };
  });

  ipcMain.handle('agent:get-memory', (e) => {
    assertAgentSender(e);
    const fp = getMemoryFilePath();
    const content = loadMemoryText();
    let updatedAt = 0;
    try {
      if (fp && fs.existsSync(fp)) updatedAt = fs.statSync(fp).mtimeMs || 0;
    } catch {}
    return {
      ok: true,
      enabled: getRawAgentConfig().memoryEnabled !== false,
      path: fp,
      content,
      updatedAt,
    };
  });

  ipcMain.handle('agent:save-memory', (e, content = '') => {
    assertAgentSender(e);
    const ok = saveMemoryText(content);
    return { ok, path: getMemoryFilePath(), content: loadMemoryText() };
  });

  ipcMain.handle('agent:clear-memory', (e) => {
    assertAgentSender(e);
    const ok = saveMemoryText('');
    return { ok, path: getMemoryFilePath(), content: '' };
  });

  ipcMain.handle('agent:list-skills', (e) => {
    assertAgentSender(e);
    return { ok: true, skills: skillsManager.listSkills() };
  });

  ipcMain.handle('agent:install-skill-file', async (e) => {
    assertAgentSender(e);
    const parentWin = ctx.win && !ctx.win.isDestroyed?.() ? ctx.win : undefined;
    const res = await skillsManager.installSkillFromDialog(parentWin);
    if (res?.ok) notifySkillsUpdated();
    return res;
  });

  ipcMain.handle('agent:install-skill-text', (e, payload = {}) => {
    assertAgentSender(e);
    const res = skillsManager.installSkillFromContent({
      name: payload?.name,
      description: payload?.description,
      content: payload?.content,
      source: 'manual',
    });
    if (res?.ok) notifySkillsUpdated();
    return res;
  });

  ipcMain.handle('agent:toggle-skill', (e, idOrIds, enabled) => {
    assertAgentSender(e);
    const res = Array.isArray(idOrIds)
      ? skillsManager.setSkillsEnabledBatch(idOrIds, Boolean(enabled))
      : skillsManager.setSkillEnabled(idOrIds, Boolean(enabled));
    if (res?.ok) notifySkillsUpdated();
    return res;
  });

  ipcMain.handle('agent:delete-skill', (e, idOrIds) => {
    assertAgentSender(e);
    const res = Array.isArray(idOrIds)
      ? skillsManager.deleteSkillsBatch(idOrIds)
      : skillsManager.deleteSkill(idOrIds);
    if (res?.ok) notifySkillsUpdated();
    return res;
  });

  ipcMain.handle('agent:list-recent-folders', (e) => {
    assertAgentSender(e);
    const folders = loadRecentFolders().map(buildFolderItem);
    return { ok: true, folders };
  });

  ipcMain.handle('agent:pick-folders', async (e) => {
    assertAgentSender(e);
    if (!dialog || typeof dialog.showOpenDialog !== 'function') {
      return { ok: false, error: 'System folder picker is unavailable' };
    }
    const parentWin = ctx.win && !ctx.win.isDestroyed?.() ? ctx.win : undefined;
    const res = await dialog.showOpenDialog(parentWin, {
      properties: ['openDirectory', 'multiSelections'],
    });
    if (res?.canceled || !Array.isArray(res?.filePaths) || !res.filePaths.length) {
      return { ok: true, canceled: true, added: [], blocked: [], folders: loadRecentFolders().map(buildFolderItem) };
    }
    let userDataDir = '';
    try { userDataDir = app.getPath('userData'); } catch {}
    const cur = loadRecentFolders();
    const addedPaths = [];
    const blocked = [];
    for (const rawPath of res.filePaths) {
      const abs = path.resolve(String(rawPath || '').trim());
      if (!abs) continue;
      const check = checkSensitivePath(abs, { userDataDir });
      if (check.blocked) {
        blocked.push({ path: abs, reason: check.reason });
        continue;
      }
      addedPaths.push(abs);
    }
    const nextList = [...new Set([...addedPaths, ...cur])].slice(0, MAX_RECENT_FOLDERS);
    saveRecentFolders(nextList);
    return {
      ok: true,
      canceled: false,
      added: addedPaths.map(buildFolderItem),
      blocked,
      folders: nextList.map(buildFolderItem),
    };
  });

  ipcMain.handle('agent:remove-recent-folder', (e, folderPath = '') => {
    assertAgentSender(e);
    const target = String(folderPath || '').trim();
    const resolved = target ? path.resolve(target) : '';
    const nextList = loadRecentFolders().filter(p => p !== resolved);
    saveRecentFolders(nextList);
    return { ok: true, folders: nextList.map(buildFolderItem) };
  });

  function getContainerWorkspaceFolders() {
    const raw = ctx.store?.settings?.mcp?.localWorkspaceFoldersByProfile?.[AGENT_PROFILE_ID];
    return sanitizeWorkspaceFolders(Array.isArray(raw) ? raw : []);
  }

  function mergeWithContainerWorkspaceFolders(sessionFolders = []) {
    const merged = [...sanitizeWorkspaceFolders(sessionFolders), ...getContainerWorkspaceFolders()];
    return [...new Set(merged)].slice(0, 20);
  }

  ipcMain.handle('agent:set-session-folders', (e, payload = {}) => {
    assertAgentSender(e);
    const sessionId = String(payload?.sessionId || '').trim();
    const workspaceFolders = sanitizeWorkspaceFolders(payload?.folders);
    if (sessionId) {
      const sessions = loadSessions();
      const hit = sessions.find(s => s && s.id === sessionId);
      if (hit) {
        hit.workspaceFolders = workspaceFolders;
        hit.updatedAt = Date.now();
        saveSessions(sessions);
      }
    }
    return { ok: true, workspaceFolders };
  });

  ipcMain.handle('agent:open-local-path', async (e, payload = {}) => {
    assertAgentSender(e);
    const rawPath = typeof payload === 'string' ? payload : String(payload?.path || '');
    const reveal = Boolean(typeof payload === 'object' && payload?.reveal);
    const workspaceFolders = mergeWithContainerWorkspaceFolders(typeof payload === 'object' ? payload?.workspaceFolders : []);
    const userDataDir = typeof app?.getPath === 'function' ? app.getPath('userData') : '';
    const resolved = resolveLocalPathTarget(rawPath, { reveal, workspaceFolders, userDataDir });
    if (!resolved.ok) return resolved;
    try {
      if (resolved.mode === 'reveal') {
        shell.showItemInFolder(resolved.path);
        return { ok: true, path: resolved.path, mode: 'reveal', isExec: Boolean(resolved.isExec) };
      }
      const errMsg = await shell.openPath(resolved.path);
      if (errMsg) return { ok: false, errorCode: 'open_failed', path: resolved.path, error: String(errMsg) };
      return { ok: true, path: resolved.path, mode: 'open' };
    } catch (err) {
      return { ok: false, errorCode: 'open_failed', path: resolved.path, error: err?.message || String(err) };
    }
  });

  ipcMain.handle('agent:list-feedable-pages', (e) => {
    assertAgentSender(e);
    const pages = listFeedableWindows(ctx.wins, {
      focusedId: ctx.focusedId,
      lastWinOrderKey: ctx.lastWinOrderKey,
    }).map(({ winId, title, url, favicon, focused }) => ({ winId, title, url, favicon, focused }));
    return { ok: true, pages };
  });

  ipcMain.handle('agent:feed-pages', async (e, winIds = []) => {
    assertAgentSender(e);
    const reqIds = Array.isArray(winIds)
      ? [...new Set(winIds.map(n => Number(n)).filter(n => Number.isFinite(n) && n > 0))].slice(0, 6)
      : [];
    if (!reqIds.length) return { ok: false, error: '未选择要引用的网页', pages: [] };
    const allowed = listFeedableWindows(ctx.wins, {
      focusedId: ctx.focusedId,
      lastWinOrderKey: ctx.lastWinOrderKey,
    });
    const allowedById = new Map(allowed.map(item => [item.winId, item]));
    const maxChars = reqIds.length > 1 ? 8000 : 12000;
    const pages = [];
    for (const id of reqIds) {
      const item = allowedById.get(id);
      if (!item) continue;
      const fwc = item._entry?.view?.webContents;
      if (!fwc || fwc.isDestroyed?.()) continue;
      let pageText = '';
      try {
        const mf = fwc.mainFrame;
        const useMf = typeof fwc.isLoading === 'function' && fwc.isLoading() && mf && typeof mf.executeJavaScript === 'function' && !(typeof mf.isDestroyed === 'function' && mf.isDestroyed());
        const js = `String(document.body?.innerText || "").slice(0, ${maxChars})`;
        pageText = String(await (useMf ? mf.executeJavaScript(js, true) : fwc.executeJavaScript(js, true)) || '');
      } catch (err) {
        logger.warn('agent', 'feed-pages innerText read failed', { winId: item.winId, error: String(err?.message || err).slice(0, 160) });
      }
      pages.push({
        winId: item.winId,
        url: item.url,
        title: item.title,
        favicon: item.favicon || '',
        text: pageText,
        singleShot: true,
      });
    }
    if (!pages.length) return { ok: false, error: '当前没有可引用的活动网页', pages: [] };
    return { ok: true, pages };
  });

  ipcMain.handle('agent:feed-current-page', async (e) => {
    assertAgentSender(e);
    const feedable = listFeedableWindows(ctx.wins, {
      focusedId: ctx.focusedId,
      lastWinOrderKey: ctx.lastWinOrderKey,
    });
    const targetItem = feedable[0] || null;
    const targetEntry = targetItem?._entry || null;

    if (!targetEntry) {
      if (typeof ctx.runMuseAction === 'function') {
        const res = await ctx.runMuseAction('feedCurrentPage', { extensionId: AGENT_CLIENT_ID });
        if (res?.ok && (res.snapshot || res.page)) {
          const p = res.page || res.snapshot;
          return { ok: true, page: p, snapshot: p };
        }
        return res;
      }
      return { ok: false, error: '当前没有可引用的活动网页' };
    }

    const fwc = targetEntry.view.webContents;
    const pageUrl = String(fwc.getURL?.() || targetEntry.url || '');
    const pageTitle = String(fwc.getTitle?.() || targetEntry.title || pageUrl);
    let pageText = '';
    try {
      const mf = fwc.mainFrame;
      const useMf = typeof fwc.isLoading === 'function' && fwc.isLoading() && mf && typeof mf.executeJavaScript === 'function' && !(typeof mf.isDestroyed === 'function' && mf.isDestroyed());
      const js = 'String(document.body?.innerText || "").slice(0, 12000)';
      pageText = String(await (useMf ? mf.executeJavaScript(js, true) : fwc.executeJavaScript(js, true)) || '');
    } catch (err) {
      logger.warn('agent', 'feed-current-page innerText read failed', { winId: targetItem.winId, error: String(err?.message || err).slice(0, 160) });
    }
    const snapshot = { winId: targetItem.winId, url: pageUrl, title: pageTitle, favicon: targetItem.favicon || String(targetEntry.favicon || ''), text: pageText, singleShot: true };
    return { ok: true, page: snapshot, snapshot };
  });

  ipcMain.handle('agent:focus-window', (e, winId) => {
    assertAgentSender(e);
    const id = Number(winId);
    if (!Number.isFinite(id) || id <= 0) return { ok: false, error: '无效的窗口编号' };
    const entry = ctx.wins?.get?.(id);
    if (!entry || !entry.aiManaged) return { ok: false, error: '目标 AI 窗口不存在或已关闭' };
    try {
      if (entry.aiLocation === 'drawer') {
        ctx.mcpManager?.setAiWindowLocation?.(id, 'desktop', { fromRenderer: true });
      }
      if (entry.aiPip) {
        ctx.mcpManager?.setAiWindowMode?.(id, 'normal', true);
      }
    } catch (err) {
      logger.warn('agent', 'focus-window surface switch failed', { winId: id, error: String(err?.message || err).slice(0, 160) });
    }
    try {
      if (ctx.win && !ctx.win.isDestroyed?.()) {
        ctx.win.show?.();
        ctx.win.focus?.();
        ctx.win.webContents?.send('mcp-event', { type: 'ai-window-focus', winId: id });
      }
    } catch {}
    return { ok: true, winId: id };
  });

  ipcMain.handle('agent:resolve-takeover', (e, payload = {}) => {
    assertAgentSender(e);
    const status = payload?.status === 'cancelled' ? 'cancelled' : 'completed';
    const note = String(payload?.note || '').slice(0, 500);
    const takeoverId = String(payload?.takeoverId || '').trim();
    const winId = Number(payload?.winId);
    let ok = false;
    if (takeoverId && typeof ctx.mcpManager?.resolveTakeover === 'function') {
      ok = Boolean(ctx.mcpManager.resolveTakeover(takeoverId, note, status));
    } else if (Number.isFinite(winId) && winId > 0 && typeof ctx.mcpManager?.resolveTakeoverByWinId === 'function') {
      ok = Boolean(ctx.mcpManager.resolveTakeoverByWinId(winId, note, status));
    }
    return { ok, winId: Number.isFinite(winId) ? winId : null, takeoverId, status };
  });

  ipcMain.handle('agent:resolve-exec-approval', (e, payload = {}) => {
    assertAgentSender(e);
    return execManager.resolveApproval(payload?.approvalId, payload?.decision);
  });

  ipcMain.handle('agent:resolve-mcp-approval', async (e, payload = {}) => {
    assertAgentSender(e);
    if (typeof ctx.mcpManager?.resolveApproval !== 'function') {
      return { ok: false, error: 'MCP manager unavailable' };
    }
    return await ctx.mcpManager.resolveApproval(
      String(payload?.approvalId || ''),
      String(payload?.decision || 'deny'),
      payload?.opts && typeof payload.opts === 'object' ? payload.opts : {}
    );
  });

  ipcMain.handle('agent:export-markdown', async (e, payload = {}) => {
    assertAgentSender(e);
    const markdown = String(payload?.markdown || '');
    if (!markdown.trim()) return { ok: false, error: '当前没有可导出的对话内容' };
    const rawTitle = String(payload?.title || 'panvo-ai-chat').trim();
    const safeName = rawTitle.replace(/[\\/:*?"<>|\x00-\x1f]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'panvo-ai-chat';
    if (!dialog || typeof dialog.showSaveDialog !== 'function') {
      return { ok: false, error: '系统保存对话框不可用' };
    }
    const parentWin = ctx.win && !ctx.win.isDestroyed?.() ? ctx.win : undefined;
    const res = await dialog.showSaveDialog(parentWin, {
      defaultPath: `${safeName}.md`,
      filters: [{ name: 'Markdown', extensions: ['md'] }],
    });
    if (res?.canceled || !res?.filePath) return { ok: false, canceled: true };
    try {
      fs.writeFileSync(res.filePath, markdown, 'utf8');
      return { ok: true, filePath: res.filePath };
    } catch (err) {
      return { ok: false, error: err?.message || '写入文件失败' };
    }
  });

  ipcMain.handle('agent:send-message', async (e, payload = {}) => {
    assertAgentSender(e);
    const text = String(payload?.text || '').trim();
    if (!text) return { ok: false, error: '请输入消息内容' };
    const sessions = loadSessions();
    let session = payload?.sessionId ? sessions.find(s => s && s.id === payload.sessionId) : null;
    if (!session) {
      session = createSessionObj(text.slice(0, 40));
      sessions.unshift(session);
    }
    if (!Array.isArray(session.messages)) session.messages = [];
    let editedPrevMsg = null;
    if (Number.isInteger(payload?.editFromIndex) && payload.editFromIndex >= 0 && payload.editFromIndex < session.messages.length) {
      editedPrevMsg = session.messages[payload.editFromIndex] || null;
      session.messages = session.messages.slice(0, payload.editFromIndex);
    }
    if (!session.title) session.title = text.slice(0, 40);
    const historyBefore = [...session.messages];
    const rawPages = [];
    if (Array.isArray(payload?.attachedPages)) {
      for (const p of payload.attachedPages) {
        if (p && p.url) rawPages.push(p);
      }
    }
    if (payload?.attachedPage && payload.attachedPage.url && !rawPages.some(p => p.url === payload.attachedPage.url && p.winId === payload.attachedPage.winId)) {
      rawPages.unshift(payload.attachedPage);
    }
    if (!rawPages.length && editedPrevMsg) {
      const prevPages = Array.isArray(editedPrevMsg.attachedPages) && editedPrevMsg.attachedPages.length
        ? editedPrevMsg.attachedPages
        : (editedPrevMsg.attachedPage ? [editedPrevMsg.attachedPage] : []);
      for (const p of prevPages) {
        if (p && p.url) rawPages.push(p);
      }
    }
    const rawFiles = Array.isArray(payload?.attachedFiles) && payload.attachedFiles.length
      ? payload.attachedFiles
      : (Array.isArray(editedPrevMsg?.attachedFiles) ? editedPrevMsg.attachedFiles : []);
    const storedPages = rawPages.slice(0, 6).map(p => ({
      winId: p.winId ?? null,
      url: p.url,
      title: p.title || p.url,
      ...(p.favicon ? { favicon: String(p.favicon) } : {}),
      ...(typeof p.text === 'string' && p.text ? { text: p.text.slice(0, 8000) } : {}),
    }));
    const userMsg = {
      id: `m_${Date.now()}_u`,
      role: 'user',
      content: text,
      attachedPage: storedPages[0] || null,
      attachedPages: storedPages,
      attachedFiles: rawFiles.slice(0, 6).map(f => ({
        name: f.name,
        kind: f.kind,
        size: f.size || 0,
        ...(typeof f.text === 'string' && f.text ? { text: f.text.slice(0, 8000) } : {}),
        ...(typeof f.thumbUrl === 'string' && /^data:image\/[a-z0-9.+-]+;base64,/i.test(f.thumbUrl) && f.thumbUrl.length <= 49152
          ? { thumbUrl: f.thumbUrl }
          : {}),
      })),
      ts: Date.now(),
    };
    const sessionWorkspaceFolders = Array.isArray(payload?.workspaceFolders)
      ? sanitizeWorkspaceFolders(payload.workspaceFolders)
      : sanitizeWorkspaceFolders(session.workspaceFolders);
    session.workspaceFolders = sessionWorkspaceFolders;
    const workspaceFolders = mergeWithContainerWorkspaceFolders(sessionWorkspaceFolders);
    session.messages.push(userMsg);
    session.updatedAt = Date.now();
    saveSessions(sessions);

    const runId = `run_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    activeSessionWorkspaceFolders = sessionWorkspaceFolders;
    let result;
    try {
      result = await orchestrator.runTurn({
        sessionId: session.id,
        runId,
        historyMessages: historyBefore,
        userMessage: text,
        attachedPage: rawPages[0] || null,
        attachedPages: rawPages.slice(0, 6),
        attachedFiles: rawFiles.slice(0, 6),
        workspaceFolders,
        voiceCallActive: Boolean(payload?.voiceCallActive),
      });
    } finally {
      activeSessionWorkspaceFolders = [];
    }

    const latestSessions = loadSessions();
    const target = latestSessions.find(s => s && s.id === session.id);
    if (target) {
      target.messages.push({
        id: `m_${Date.now()}_a`,
        role: 'assistant',
        content: result.content || '',
        steps: result.steps || [],
        error: result.ok ? '' : (result.error || ''),
        errorCode: result.errorCode || '',
        stopped: Boolean(result.stopped),
        ts: Date.now(),
      });
      target.updatedAt = Date.now();
      saveSessions(latestSessions);
    }

    return { ...result, sessionId: session.id, runId };
  });

  ipcMain.handle('agent:stop', (e, runId = '') => {
    assertAgentSender(e);
    if (runId) execManager.cancelPendingForRun(runId);
    else execManager.cancelAllPending();
    return { ok: true, stopped: orchestrator.stopRun(runId) };
  });

  const voiceManager = createAgentVoiceManager({
    emitEvent: (ev) => {
      try { ctx.sendMain?.('agent-voice-event', ev); } catch {}
      try {
        const pwc = ctx.getAgentPanelWebContents?.();
        if (pwc && !pwc.isDestroyed()) pwc.send('agent-voice-event', ev);
      } catch {}
    },
  });

  ipcMain.handle('agent:voice-capabilities', (e) => {
    assertAgentSender(e);
    const caps = voiceManager.getCapabilities();
    const sttTarget = resolveCloudSttTarget(getRawAgentConfig(), (enc) => decryptApiKey(enc, safeStorage));
    const localSttStatus = localSttManager.getLocalStatus();
    return {
      ok: true,
      ...caps,
      cloudSttAvailable: Boolean(sttTarget.ok),
      cloudSttProvider: sttTarget.ok ? sttTarget.provider : '',
      localSttSupported: Boolean(localSttStatus.supported),
      localSttReady: Boolean(localSttStatus.ready),
    };
  });

  ipcMain.handle('agent:voice-local-stt-status', (e) => {
    assertAgentSender(e);
    return localSttManager.getLocalStatus();
  });

  ipcMain.handle('agent:voice-local-stt-install', async (e, modelId) => {
    assertAgentSender(e);
    const res = await localSttManager.installLocalModel(modelId);
    if (res?.ok) notifySkillsUpdated();
    return res;
  });

  ipcMain.handle('agent:voice-local-stt-delete', (e, modelId) => {
    assertAgentSender(e);
    const res = localSttManager.deleteLocalModel(modelId);
    notifySkillsUpdated();
    return res;
  });

  ipcMain.handle('agent:ext-mcp-list', (e) => {
    assertAgentSender(e);
    return { ok: true, servers: externalMcpManager.listServers(), localExecEnabled: isContainerLocalShellEnabled() };
  });

  ipcMain.handle('agent:ext-mcp-import', (e, payload = {}) => {
    assertAgentSender(e);
    const jsonText = typeof payload === 'string' ? payload : (payload?.json ?? payload);
    const res = externalMcpManager.importServersJson(jsonText, { permission: payload?.permission || 'ask' });
    return { ...res, servers: externalMcpManager.listServers() };
  });

  ipcMain.handle('agent:ext-mcp-upsert', (e, payload = {}) => {
    assertAgentSender(e);
    const res = externalMcpManager.upsertServer(payload?.spec || payload, { existingId: payload?.existingId || '' });
    return { ...res, servers: externalMcpManager.listServers() };
  });

  ipcMain.handle('agent:ext-mcp-toggle', (e, serverId, enabled) => {
    assertAgentSender(e);
    const res = externalMcpManager.setServerEnabled(serverId, Boolean(enabled));
    return { ...res, servers: externalMcpManager.listServers() };
  });

  ipcMain.handle('agent:ext-mcp-permission', (e, serverId, permission) => {
    assertAgentSender(e);
    const res = externalMcpManager.setServerPermission(serverId, permission);
    return { ...res, servers: externalMcpManager.listServers() };
  });

  ipcMain.handle('agent:ext-mcp-delete', (e, serverId) => {
    assertAgentSender(e);
    const res = externalMcpManager.deleteServer(serverId);
    return { ...res, servers: externalMcpManager.listServers() };
  });

  ipcMain.handle('agent:ext-mcp-test', async (e, serverId) => {
    assertAgentSender(e);
    const res = await externalMcpManager.testServer(serverId);
    return { ...res, servers: externalMcpManager.listServers() };
  });

  if (app && typeof app.once === 'function') {
    app.once('before-quit', () => {
      try { localSttManager.stopServer?.(); } catch {}
      try { externalMcpManager.closeAll?.(); } catch {}
    });
  }

  ipcMain.handle('agent:voice-local-stt-warmup', async (e, payload = {}) => {
    assertAgentSender(e);
    const t0 = Date.now();
    const res = await localSttManager.warmup({
      locale: payload?.locale || 'zh-CN',
      modelId: payload?.modelId || 'sense-voice-int8',
    });
    if (res?.ok && !res?.alreadyWarm) {
      console.info(`[agent-voice-stt-local] warmup ok ms=${Date.now() - t0}`);
    } else if (res && !res.ok && res.error) {
      console.warn(`[agent-voice-stt-local] warmup failed ms=${Date.now() - t0} err=${String(res.error).slice(0, 200)}`);
    }
    return res;
  });

  ipcMain.handle('agent:voice-local-stt-transcribe', async (e, payload = {}) => {
    assertAgentSender(e);
    const t0 = Date.now();
    const res = await localSttManager.transcribeLocal({
      audioBase64: payload?.audioBase64 || '',
      locale: payload?.locale || 'zh-CN',
      modelId: payload?.modelId || 'sense-voice-int8',
      wsOnly: Boolean(payload?.wsOnly),
    });
    const audioBytes = Math.floor(String(payload?.audioBase64 || '').length * 0.75);
    const modeSuffix = res?.mode ? ` mode=${res.mode}` : '';
    const errSuffix = res?.ok ? '' : ` code=${res?.errorCode || ''} err=${String(res?.error || '').slice(0, 200)}`;
    console.info(`[agent-voice-stt-local]${modeSuffix} bytes=${audioBytes} ok=${Boolean(res?.ok)} len=${String(res?.text || '').length} ms=${Date.now() - t0}${errSuffix}`);
    return res;
  });

  ipcMain.handle('agent:voice-stt-transcribe', async (e, payload = {}) => {
    assertAgentSender(e);
    const cfg = getRawAgentConfig();
    const sttTarget = resolveCloudSttTarget(cfg, (enc) => decryptApiKey(enc, safeStorage));
    if (!sttTarget.ok) return sttTarget;
    const t0 = Date.now();
    const res = await voiceTtsManager.transcribeCloud({
      provider: sttTarget.provider,
      baseUrl: sttTarget.baseUrl,
      model: sttTarget.model,
      apiKey: sttTarget.apiKey,
      locale: payload?.locale || 'zh-CN',
      audioBase64: payload?.audioBase64 || '',
      mimeType: payload?.mimeType || 'audio/webm',
    });
    const audioBytes = Math.floor(String(payload?.audioBase64 || '').length * 0.75);
    const errSuffix = res?.ok ? '' : ` status=${res?.status || 0} apiStatus=${res?.apiStatus || ''} code=${res?.errorCode || ''} err=${String(res?.error || '').slice(0, 200)}`;
    console.info(`[agent-voice-stt] provider=${sttTarget.provider} mime=${String(payload?.mimeType || 'audio/webm').split(';')[0]} bytes=${audioBytes} ok=${Boolean(res?.ok)} len=${String(res?.text || '').length} ms=${Date.now() - t0}${errSuffix}`);
    return res;
  });

  ipcMain.handle('agent:voice-start', (e, opts = {}) => {
    assertAgentSender(e);
    return voiceManager.start(opts || {});
  });

  ipcMain.handle('agent:voice-pause', (e) => {
    assertAgentSender(e);
    return voiceManager.pause();
  });

  ipcMain.handle('agent:voice-stop', (e) => {
    assertAgentSender(e);
    return voiceManager.stop();
  });

  ipcMain.handle('agent:voice-cloud-refresh', async (e, override = null) => {
    assertAgentSender(e);
    const cur = getRawAgentConfig();
    const provider = (override && typeof override.voiceCloudProvider === 'string' && VOICE_CLOUD_PRESETS[override.voiceCloudProvider])
      ? override.voiceCloudProvider
      : (cur.voiceCloudProvider || 'fish');
    const baseUrl = (override && typeof override.voiceCloudBaseUrl === 'string' && override.voiceCloudBaseUrl.trim())
      ? override.voiceCloudBaseUrl.trim()
      : cur.voiceCloudBaseUrl;
    const savedEnc = cur.voiceCloudKeys?.[provider]?.encryptedApiKey || '';
    const apiKey = (override && typeof override.voiceCloudApiKey === 'string' && override.voiceCloudApiKey.trim())
      ? override.voiceCloudApiKey.trim()
      : decryptApiKey(savedEnc, safeStorage);
    return await voiceTtsManager.refreshCloudCatalog({
      provider,
      baseUrl,
      apiKey,
      forceCatalog: true,
    });
  });

  ipcMain.handle('agent:voice-clear-cloud-key', (e) => {
    assertAgentSender(e);
    const cur = getRawAgentConfig();
    const nextVoiceKeys = { ...(cur.voiceCloudKeys || {}) };
    delete nextVoiceKeys[cur.voiceCloudProvider];
    const saved = saveRawAgentConfig({ ...cur, voiceCloudKeys: nextVoiceKeys });
    notifySkillsUpdated();
    return { ok: true, config: buildPublicAgentConfig(saved) };
  });

  ipcMain.handle('agent:voice-enable-from-llm', (e) => {
    assertAgentSender(e);
    const cur = getRawAgentConfig();
    const res = enableVoiceFromLlmConfig(cur, (pid) => voiceTtsManager.getCloudPreset(pid));
    if (!res.ok) return res;
    const saved = saveRawAgentConfig(res.nextConfig);
    try { ctx.syncAgentOrb?.(); } catch {}
    return {
      ok: true,
      config: buildPublicAgentConfig(saved),
      voiceCloudProvider: res.voiceCloudProvider,
      providerLabel: res.providerLabel,
    };
  });

  ipcMain.handle('agent:voice-local-status', (e) => {
    assertAgentSender(e);
    return voiceTtsManager.getLocalStatus();
  });

  ipcMain.handle('agent:voice-local-install', async (e, voiceId) => {
    assertAgentSender(e);
    return await voiceTtsManager.installLocalVoice(voiceId);
  });

  ipcMain.handle('agent:voice-local-delete', (e, voiceId) => {
    assertAgentSender(e);
    return voiceTtsManager.deleteLocalVoice(voiceId);
  });

  ipcMain.handle('agent:voice-tts-synthesize', async (e, payload = {}) => {
    assertAgentSender(e);
    const cfg = getRawAgentConfig();
    const mode = payload?.mode || cfg.voiceMode || 'system';
    const text = String(payload?.text || '').trim();
    const rate = payload?.rate ?? cfg.voiceRate ?? 1.05;
    if (!text) return { ok: false, errorCode: 'empty_text', error: 'Empty text' };
    if (mode === 'local') {
      return await voiceTtsManager.synthesizeLocal({
        text,
        voiceId: payload?.voiceLocalModel || cfg.voiceLocalModel,
        rate,
      });
    }
    if (mode === 'cloud') {
      const provider = payload?.voiceCloudProvider || cfg.voiceCloudProvider || 'fish';
      const savedEnc = cfg.voiceCloudKeys?.[provider]?.encryptedApiKey || '';
      const apiKey = (typeof payload?.voiceCloudApiKey === 'string' && payload.voiceCloudApiKey.trim())
        ? payload.voiceCloudApiKey.trim()
        : decryptApiKey(savedEnc, safeStorage);
      return await voiceTtsManager.synthesizeCloud({
        provider,
        baseUrl: payload?.voiceCloudBaseUrl ?? cfg.voiceCloudBaseUrl,
        model: payload?.voiceCloudModel ?? cfg.voiceCloudModel,
        voiceId: payload?.voiceCloudVoiceId ?? cfg.voiceCloudVoiceId,
        text,
        rate,
        apiKey,
      });
    }
    return { ok: false, errorCode: 'unsupported_mode', error: 'Use system speechSynthesis for system mode' };
  });

  initAgentOrb(ctx, {
    getConfig: () => toPublicAgentConfig(getRawAgentConfig()),
    isKeyMissing: () => {
      const c = toPublicAgentConfig(getRawAgentConfig());
      return c.keyRequired !== false && !c.hasApiKey;
    },
    onSetEnabled: (val) => {
      const cur = getRawAgentConfig();
      const nextEnabled = Boolean(val);
      if (cur.enabled === nextEnabled) return;
      saveRawAgentConfig({ ...cur, enabled: nextEnabled });
    },
  });

  Object.assign(ctx, {
    panvoAgent: {
      AGENT_CLIENT_ID,
      AGENT_PROFILE_ID,
      AGENT_PARTITION,
      getConfig: () => toPublicAgentConfig(getRawAgentConfig()),
      stopAll: () => { execManager.cancelAllPending(); voiceManager.stop(); return orchestrator.stopRun(); },
      hasActiveRuns: () => orchestrator.hasActiveRuns(),
      resolveExecApproval: (approvalId, decision) => execManager.resolveApproval(approvalId, decision),
      handleMcpApprovalEvent: (payload) => {
        if (!payload || !payload.type) return;
        if (payload.type === 'approval-resolved') {
          emitAgentEvent({ type: 'mcp_approval_resolved', approvalId: payload.id || '' });
          return;
        }
        if (payload.clientId !== AGENT_CLIENT_ID) return;
        if (payload.type === 'dangerous-action-requested' || payload.type === 'tool-permission-requested' || payload.type === 'eval-permission-requested') {
          emitAgentEvent({
            type: 'mcp_approval_requested',
            source: 'mcp',
            mcpType: payload.type,
            approvalId: payload.id || '',
            winId: payload.winId ?? null,
            host: String(payload.host || '').trim(),
            toolName: payload.toolName || '',
            label: payload.label || payload.summary || '',
            reason: payload.reason || payload.detail || '',
            ttlMs: payload.ttlMs || 300000,
            risk: payload.type === 'dangerous-action-requested' ? 'high' : 'medium',
          });
        }
      },
      notifyManualTakeoverCompleted: ({ winId, title = '', url = '', note = '' } = {}) => {
        const cleanNote = String(note || '').trim().slice(0, 1000);
        const ev = { type: 'manual_takeover_completed', winId, title, url, note: cleanNote };
        try { ctx.sendMain?.('agent-event', ev); } catch {}
        try { ctx.getAgentPanelWebContents?.()?.send('agent-event', ev); } catch {}
      },
    },
  });
}

function enableVoiceFromLlmConfig(curRaw = {}, getVoicePreset = null) {
  const cur = normalizeAgentConfig(curRaw);
  const preset = PROVIDER_PRESETS[cur.provider];
  const targetVoiceProvider = preset?.voiceCloudProvider || '';
  if (!targetVoiceProvider || !VOICE_CLOUD_PRESETS[targetVoiceProvider]) {
    return {
      ok: false,
      errorCode: 'unsupported_voice_provider',
      error: '当前模型服务商不支持统一 API Key 语音能力',
    };
  }
  const srcKey = cur.providerKeys?.[cur.provider]
    || (cur.encryptedApiKey ? { encryptedApiKey: cur.encryptedApiKey, keyHint: cur.keyHint } : null);
  if (!srcKey?.encryptedApiKey || !String(srcKey.encryptedApiKey).startsWith('enc:v1:')) {
    return {
      ok: false,
      errorCode: 'missing_key',
      error: '请先保存当前模型服务商的 API Key',
    };
  }
  const vp = (typeof getVoicePreset === 'function' ? getVoicePreset(targetVoiceProvider) : null)
    || VOICE_CLOUD_PRESETS[targetVoiceProvider];
  const nextVoiceCloudConfigs = { ...(cur.voiceCloudConfigs || {}) };
  if (VOICE_CLOUD_PRESETS[cur.voiceCloudProvider]) {
    nextVoiceCloudConfigs[cur.voiceCloudProvider] = {
      baseUrl: cur.voiceCloudBaseUrl,
      model: cur.voiceCloudModel,
      voiceId: cur.voiceCloudVoiceId,
    };
  }
  const targetVcId = vp.id || targetVoiceProvider;
  const savedTargetVc = nextVoiceCloudConfigs[targetVcId];
  const nextVoiceCloudBaseUrl = savedTargetVc?.baseUrl || vp.baseUrl;
  const nextVoiceCloudModel = savedTargetVc?.model || vp.defaultModel;
  const nextVoiceCloudVoiceId = savedTargetVc?.voiceId !== undefined ? savedTargetVc.voiceId : vp.defaultVoiceId;
  nextVoiceCloudConfigs[targetVcId] = {
    baseUrl: nextVoiceCloudBaseUrl,
    model: nextVoiceCloudModel,
    voiceId: nextVoiceCloudVoiceId,
  };
  const nextConfig = normalizeAgentConfig({
    ...cur,
    providerKeys: { ...(cur.providerKeys || {}) },
    voiceCloudKeys: {
      ...(cur.voiceCloudKeys || {}),
      [targetVoiceProvider]: {
        encryptedApiKey: srcKey.encryptedApiKey,
        keyHint: srcKey.keyHint || '',
      },
    },
    voiceCloudConfigs: nextVoiceCloudConfigs,
    voiceMode: 'cloud',
    voiceCloudProvider: targetVcId,
    voiceCloudBaseUrl: nextVoiceCloudBaseUrl,
    voiceCloudModel: nextVoiceCloudModel,
    voiceCloudVoiceId: nextVoiceCloudVoiceId,
    voiceAutoSpeak: true,
  });
  return {
    ok: true,
    nextConfig,
    voiceCloudProvider: vp.id || targetVoiceProvider,
    providerLabel: vp.label || preset.label || targetVoiceProvider,
  };
}

const DANGEROUS_OPEN_EXTS = new Set([
  '.app', '.command', '.sh', '.bash', '.zsh', '.csh', '.ksh',
  '.exe', '.bat', '.cmd', '.msi', '.dmg', '.pkg',
  '.vbs', '.vbe', '.ps1', '.scr', '.com', '.pif', '.jar', '.workflow', '.scpt',
]);

function resolveLocalPathTarget(rawInput, opts = {}) {
  let input = String(rawInput || '').trim();
  if (!input) return { ok: false, errorCode: 'invalid', error: 'Empty path' };
  if (/[\x00\r\n]/.test(input)) return { ok: false, errorCode: 'invalid', error: 'Invalid characters in path' };

  if ((input.startsWith('"') && input.endsWith('"')) || (input.startsWith("'") && input.endsWith("'"))) {
    input = input.slice(1, -1).trim();
  }
  if (!input) return { ok: false, errorCode: 'invalid', error: 'Empty path' };

  let candidate = input;
  if (/^file:\/\//i.test(candidate)) {
    try {
      candidate = fileURLToPath(candidate);
    } catch {
      return { ok: false, errorCode: 'invalid', error: 'Invalid file:// URL' };
    }
  } else if (candidate === '~' || candidate.startsWith('~/') || candidate.startsWith('~\\')) {
    const home = opts.homeDir || os.homedir();
    candidate = path.join(home, candidate.slice(1));
  }

  const tryStripLineCol = (p) => {
    if (!fs.existsSync(p)) {
      const m = p.match(/^(.*?):(\d+)(?::(\d+))?$/);
      if (m && m[1] && fs.existsSync(m[1])) return m[1];
    }
    return p;
  };

  let resolvedPath = '';
  if (path.isAbsolute(candidate) || /^[a-zA-Z]:[\\/]/.test(candidate)) {
    resolvedPath = path.resolve(tryStripLineCol(candidate));
  } else {
    const folders = Array.isArray(opts.workspaceFolders) ? opts.workspaceFolders.filter(Boolean) : [];
    if (!folders.length) {
      return { ok: false, errorCode: 'not_found', path: candidate, error: 'Relative path requires a workspace folder' };
    }
    let matched = '';
    for (const folder of folders) {
      const joined = path.resolve(folder, candidate);
      const stripped = tryStripLineCol(joined);
      if (fs.existsSync(stripped)) {
        matched = stripped;
        break;
      }
    }
    resolvedPath = matched || path.resolve(folders[0], candidate);
  }

  const sens = checkSensitivePath(resolvedPath, { userDataDir: opts.userDataDir || '' });
  if (sens && sens.blocked) {
    return { ok: false, blocked: true, errorCode: 'blocked', path: resolvedPath, error: sens.reason || 'Blocked sensitive path' };
  }

  if (!fs.existsSync(resolvedPath)) {
    return { ok: false, errorCode: 'not_found', path: resolvedPath, error: 'File or folder not found' };
  }

  const ext = path.extname(resolvedPath).toLowerCase();
  const isExec = DANGEROUS_OPEN_EXTS.has(ext);
  const mode = (opts.reveal || isExec) ? 'reveal' : 'open';
  return { ok: true, path: resolvedPath, mode, isExec };
}

async function executeExternalMcpToolCall({
  externalMcpManager,
  execManager = null,
  getLocalExecEnabled = () => false,
  recordAudit = () => {},
  args = {},
  toolCtx = {},
} = {}) {
  const t0 = Date.now();
  const serverId = String(args?.serverId || '').trim();
  const toolName = String(args?.toolName || '').trim();
  const callArgs = args?.args && typeof args.args === 'object' ? args.args : {};
  const auditTool = `ext_mcp:${serverId || 'unknown'}.${toolName || 'unknown'}`;
  const summary = `External MCP ${serverId}.${toolName}`;

  if (!serverId || !toolName) {
    const err = 'serverId and toolName are required';
    recordAudit({ tool: auditTool, summary, ok: false, status: 'error', error: err, durationMs: Date.now() - t0 });
    return { ok: false, error: err };
  }

  const policy = externalMcpManager?.getServerPolicy?.(serverId);
  if (!policy) {
    const err = `External MCP server "${serverId}" not found`;
    recordAudit({ tool: auditTool, summary, ok: false, status: 'error', error: err, durationMs: Date.now() - t0 });
    return { ok: false, error: err };
  }
  if (!policy.enabled) {
    const err = `External MCP server "${policy.name}" is disabled`;
    recordAudit({ tool: auditTool, summary, ok: false, status: 'error', error: err, durationMs: Date.now() - t0 });
    return { ok: false, error: err };
  }
  if (policy.transport === 'stdio' && !getLocalExecEnabled()) {
    const err = 'Local execution is disabled in settings; stdio external MCP server is blocked';
    recordAudit({ tool: auditTool, summary, ok: false, status: 'error', error: err, durationMs: Date.now() - t0 });
    return { ok: false, blocked: true, error: err };
  }
  if (policy.permission === 'deny') {
    const err = `PERMISSION_DENIED: External MCP server "${policy.name}" is set to deny`;
    recordAudit({ tool: auditTool, summary, ok: false, status: 'error', error: err, durationMs: Date.now() - t0 });
    return { ok: false, blocked: true, approvalDecision: 'deny', error: err };
  }

  const isMutating = isMutatingExternalToolName(toolName);
  const needApproval = policy.permission === 'ask' || isMutating;
  let approvalDecision = policy.permission === 'allow' && !isMutating ? 'auto_allow' : '';
  const sessionId = toolCtx?.sessionId || '';
  const grantCategory = `ext_mcp:${policy.id}`;

  if (needApproval) {
    const canAutoSession = !isMutating && execManager?.hasSessionGrant?.(sessionId, grantCategory);
    if (canAutoSession) {
      approvalDecision = 'auto_session';
    } else if (typeof execManager?.requestApproval === 'function') {
      const argPreview = scrubSecretsFromString(JSON.stringify(callArgs)).slice(0, 260);
      const decisionRes = await execManager.requestApproval(
        {
          sessionId,
          runId: toolCtx?.runId || '',
          toolName: 'agent_call_external_mcp_tool',
          category: grantCategory,
          risk: isMutating ? 'high' : 'medium',
          riskReason: isMutating
            ? `External MCP write/mutating tool: ${policy.name}.${toolName}`
            : `External MCP tool call: ${policy.name}.${toolName}`,
          allowSession: !isMutating,
          command: `${policy.name} -> ${toolName}(${argPreview})`,
        },
        toolCtx?.signal
      );
      approvalDecision = decisionRes?.decision || 'deny';
      if (!decisionRes?.approved) {
        const err = approvalDecision === 'cancelled'
          ? 'External MCP tool approval cancelled'
          : `User denied external MCP tool call "${policy.name}.${toolName}"`;
        recordAudit({ tool: auditTool, summary, ok: false, status: 'error', error: err, durationMs: Date.now() - t0 });
        return { ok: false, blocked: true, approvalDecision, error: err };
      }
    } else {
      const err = `PERMISSION_REQUIRED: Approval handler unavailable for external MCP tool "${policy.name}.${toolName}"`;
      recordAudit({ tool: auditTool, summary, ok: false, status: 'error', error: err, durationMs: Date.now() - t0 });
      return { ok: false, blocked: true, approvalDecision: 'deny', error: err };
    }
  }

  const res = await externalMcpManager.callTool(policy.id, toolName, callArgs);
  const durationMs = Date.now() - t0;
  recordAudit({
    tool: auditTool,
    summary,
    ok: Boolean(res?.ok),
    status: res?.ok ? 'ok' : 'error',
    ...(res?.error ? { error: scrubSecretsFromString(res.error).slice(0, 240) } : {}),
    durationMs,
  });
  return {
    ...res,
    ...(approvalDecision ? { approvalDecision } : {}),
  };
}

module.exports = {
  AGENT_CLIENT_ID,
  AGENT_PROFILE_ID,
  AGENT_PARTITION,
  ALLOWED_AGENT_TOOLS,
  INTERNAL_AGENT_TOOLS,
  PERSONA_INSTRUCTIONS,
  SYSTEM_PROMPT,
  buildOpenAiToolsFromMcp,
  summarizeToolResult,
  compactMessagesForLlm,
  resolveLocalPathTarget,
  executeExternalMcpToolCall,
  listFeedableWindows,
  selectFeedableWindow,
  containsSensitiveSecret,
  applyMemoryUpdate,
  listConversationsFromSessions,
  searchConversationsInSessions,
  readConversationFromSessions,
  enableVoiceFromLlmConfig,
  createAgentOrchestrator,
  initPanvoAgent,
};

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
 * - Operates strictly inside its own AI isolated container (`ai_panvo_agent`).
 * - Personal window content is invisible unless explicitly shared via single-shot `feedCurrentPage`.
 */

const fs = require('node:fs');
const path = require('node:path');
let _electron = {};
try { _electron = require('electron'); } catch {}
const { app, ipcMain, safeStorage } = _electron;
const {
  PROVIDER_PRESETS,
  normalizeAgentConfig,
  toPublicAgentConfig,
  encryptApiKey,
  decryptApiKey,
  scrubSecretFromText,
  streamChatCompletion,
  testProviderConnection,
} = require('./agent-providers');

const AGENT_CLIENT_ID = 'panvo_agent';
const AGENT_PROFILE_ID = 'ai_panvo_agent';
const AGENT_PARTITION = 'persist:cayo_prof_ai_panvo_agent';
const AGENT_COLOR = '#6366f1';
const MAX_STORED_SESSIONS = 50;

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
  'browser_close',
  'browser_request_takeover',
]);

const SYSTEM_PROMPT = [
  'You are Panvo AI, the built-in personal browser assistant inside Panvo Browser.',
  'Follow a clean Planner + Navigator workflow:',
  '1. Plan briefly before acting on multi-step tasks.',
  '2. Use Panvo MCP browser tools strictly inside your isolated AI container windows (never assume access to the user\'s personal windows unless the user explicitly attached a single-shot page snapshot in their message).',
  '3. Prefer `browser_snapshot` (accessibility tree) to understand page structure and get element refs; only use `browser_screenshot` as a visual fallback when layout/images matter.',
  '4. When a user asks you to open a webpage and inspect or act on it, call `browser_open` first, then `browser_snapshot` on the returned `winId`.',
  '5. Be strictly honest: if a tool fails, permission is denied by the user, or you cannot verify a result, state clearly what failed and at which step. Never pretend an action succeeded.',
  '6. Reply in the same language as the user, concisely and directly.',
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
    return { text: String(rawRes ?? ''), winId: null, brief: '' };
  }
  const winId = rawRes.winId ?? rawRes.window?.winId ?? null;
  let contentStr = '';
  if (Array.isArray(rawRes.content)) {
    const parts = [];
    for (const item of rawRes.content) {
      if (item?.type === 'text' && typeof item.text === 'string') {
        parts.push(item.text);
      } else if (item?.type === 'image') {
        parts.push('[screenshot captured]');
      }
    }
    contentStr = parts.join('\n');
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
    if (parsed?.title && parsed?.url) brief = `${parsed.title} (${parsed.url})`;
    else if (parsed?.url) brief = parsed.url;
    else if (parsed?.winId != null) brief = `win #${parsed.winId}`;
  } catch {
    brief = contentStr.slice(0, 120).replace(/\s+/g, ' ').trim();
  }
  return { text: contentStr, winId, brief };
}

function createAgentOrchestrator({
  getConfig,
  getApiKey,
  getToolDefinitions,
  callMcpTool,
  emitEvent = () => {},
  streamImpl = streamChatCompletion,
}) {
  const activeRuns = new Map();

  async function runTurn({
    sessionId,
    runId,
    historyMessages = [],
    userMessage = '',
    attachedPage = null,
  }) {
    const cfg = normalizeAgentConfig(getConfig?.() || {});
    const apiKey = String(getApiKey?.() || '').trim();
    const ac = new AbortController();
    activeRuns.set(runId, ac);

    const tools = buildOpenAiToolsFromMcp(getToolDefinitions?.() || []);
    const messages = [{ role: 'system', content: SYSTEM_PROMPT }];
    for (const m of (historyMessages || [])) {
      if (!m || (m.role !== 'user' && m.role !== 'assistant')) continue;
      if (typeof m.content === 'string' && m.content.trim()) {
        messages.push({ role: m.role, content: m.content });
      }
    }
    let finalUserContent = String(userMessage || '').trim();
    if (attachedPage && attachedPage.url) {
      const snippet = String(attachedPage.text || '').slice(0, 8000);
      finalUserContent += `\n\n[Attached Single-Shot Page Snapshot]\nTitle: ${attachedPage.title || ''}\nURL: ${attachedPage.url}\nContent:\n${snippet}`;
    }
    messages.push({ role: 'user', content: finalUserContent });

    const stepsTrace = [];
    let fullAssistantText = '';
    let step = 0;

    emitEvent({ type: 'start', sessionId, runId, model: cfg.model, provider: cfg.provider });

    try {
      while (step < cfg.maxSteps) {
        if (ac.signal.aborted) {
          emitEvent({ type: 'stopped', sessionId, runId, step });
          return { ok: false, stopped: true, step, content: fullAssistantText, steps: stepsTrace };
        }
        step += 1;
        let stepText = '';
        const res = await streamImpl({
          config: cfg,
          apiKey,
          messages,
          tools,
          signal: ac.signal,
          onDelta: (chunk) => {
            stepText += chunk;
            fullAssistantText += chunk;
            emitEvent({ type: 'delta', sessionId, runId, step, text: chunk });
          },
        });

        if (ac.signal.aborted) {
          emitEvent({ type: 'stopped', sessionId, runId, step });
          return { ok: false, stopped: true, step, content: fullAssistantText, steps: stepsTrace };
        }

        const assistantContent = res.content || stepText || '';
        if (!res.toolCalls || !res.toolCalls.length) {
          emitEvent({ type: 'done', sessionId, runId, step, content: fullAssistantText || assistantContent, steps: stepsTrace });
          return { ok: true, step, content: fullAssistantText || assistantContent, steps: stepsTrace };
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

          let toolOk = true;
          let toolText = '';
          let toolError = '';
          let resolvedWinId = argWinId;
          let brief = '';

          if (!ALLOWED_AGENT_TOOLS.has(tc.name)) {
            toolOk = false;
            toolError = `FORBIDDEN: Tool "${tc.name}" is not allowed for built-in Panvo AI assistant`;
            toolText = JSON.stringify({ error: toolError });
          } else {
            try {
              const raw = await callMcpTool(tc.name, tc.args || {});
              const summarized = summarizeToolResult(tc.name, raw);
              toolText = scrubSecretFromText(summarized.text, apiKey);
              resolvedWinId = summarized.winId ?? resolvedWinId;
              brief = scrubSecretFromText(summarized.brief, apiKey);
              if (raw && raw.isError) {
                toolOk = false;
                toolError = brief || toolText.slice(0, 200);
              }
            } catch (err) {
              toolOk = false;
              toolError = scrubSecretFromText(err?.message || String(err), apiKey);
              toolText = JSON.stringify({ error: toolError });
            }
          }

          const durationMs = Date.now() - t0;
          const traceItem = {
            step,
            toolCallId: tc.id,
            name: tc.name,
            winId: resolvedWinId,
            ok: toolOk,
            brief,
            error: toolError,
            durationMs,
          };
          stepsTrace.push(traceItem);
          emitEvent({ type: 'tool_end', sessionId, runId, ...traceItem });

          messages.push({
            role: 'tool',
            tool_call_id: tc.id,
            content: toolText,
          });
        }

        if (fullAssistantText && !fullAssistantText.endsWith('\n')) {
          fullAssistantText += '\n';
          emitEvent({ type: 'delta', sessionId, runId, step, text: '\n' });
        }
      }

      // Max steps reached honestly without pretending completion
      const limitMsg = `已达到最大步数上限（${cfg.maxSteps} 步），任务在第 ${step} 步停止，尚未完成。你可以提高最大步数或继续补充指令。`;
      emitEvent({ type: 'error', sessionId, runId, step, errorCode: 'max_steps_reached', error: limitMsg, steps: stepsTrace });
      return { ok: false, errorCode: 'max_steps_reached', error: limitMsg, step, content: fullAssistantText, steps: stepsTrace };
    } catch (err) {
      if (ac.signal.aborted || err?.errorCode === 'aborted' || err?.name === 'AbortError') {
        emitEvent({ type: 'stopped', sessionId, runId, step, steps: stepsTrace });
        return { ok: false, stopped: true, step, content: fullAssistantText, steps: stepsTrace };
      }
      const errMsg = scrubSecretFromText(err?.message || '模型调用失败', apiKey);
      const errCode = err?.errorCode || 'api_error';
      emitEvent({ type: 'error', sessionId, runId, step, errorCode: errCode, error: errMsg, steps: stepsTrace });
      return { ok: false, errorCode: errCode, error: errMsg, step, content: fullAssistantText, steps: stepsTrace };
    } finally {
      activeRuns.delete(runId);
    }
  }

  function stopRun(runId) {
    if (runId) {
      const ac = activeRuns.get(runId);
      if (ac) { ac.abort(); return true; }
      return false;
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

function initPanvoAgent(ctx) {
  function getRawAgentConfig() {
    return normalizeAgentConfig(ctx.store?.settings?.panvoAgent || {});
  }

  function saveRawAgentConfig(nextCfg) {
    if (!ctx.store.settings || typeof ctx.store.settings !== 'object') {
      ctx.store.settings = {};
    }
    ctx.store.settings.panvoAgent = normalizeAgentConfig(nextCfg);
    try { ctx.saveStore?.(); } catch {}
    return ctx.store.settings.panvoAgent;
  }

  function ensureAgentProfile() {
    if (!ctx.store) return AGENT_PROFILE_ID;
    if (!Array.isArray(ctx.store.profiles)) ctx.store.profiles = [];
    if (!ctx.store.profiles.some(p => p && p.id === AGENT_PROFILE_ID)) {
      ctx.store.profiles.push({
        id: AGENT_PROFILE_ID,
        name: getRawAgentConfig().assistantName || 'Panvo AI',
        color: AGENT_COLOR,
        kind: 'ai',
        avatar: 'preset:ai',
        partition: AGENT_PARTITION,
        ownerClientId: AGENT_CLIENT_ID,
      });
      try { ctx.saveStore?.(); } catch {}
    }
    return AGENT_PROFILE_ID;
  }

  function buildAgentClientContext() {
    const pid = ensureAgentProfile();
    const cfg = getRawAgentConfig();
    return {
      id: AGENT_CLIENT_ID,
      name: cfg.assistantName || 'Panvo AI',
      color: AGENT_COLOR,
      partition: AGENT_PARTITION,
      profileId: pid,
      // Intentionally excludes 'eval' and 'admin' — adheres strictly to 3-state permissions & confirmation popups (R-AGENT-01)
      scopes: ['read', 'interact', 'navigate'],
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
    };
  }

  const orchestrator = createAgentOrchestrator({
    getConfig: () => getRawAgentConfig(),
    getApiKey: () => decryptApiKey(getRawAgentConfig().encryptedApiKey, safeStorage),
    getToolDefinitions: () => ctx.mcpManager?.TOOL_DEFINITIONS || [],
    callMcpTool: async (toolName, args) => {
      if (!ctx.mcpManager || typeof ctx.mcpManager.handleToolCall !== 'function') {
        throw new Error('Panvo MCP manager is unavailable');
      }
      return await ctx.mcpManager.handleToolCall(toolName, args, buildAgentClientContext());
    },
    emitEvent: (ev) => {
      try { ctx.sendMain?.('agent-event', ev); } catch {}
    },
  });

  ipcMain.handle('agent:get-config', (e) => {
    ctx.assertMainSender?.(e);
    return {
      ok: true,
      config: toPublicAgentConfig(getRawAgentConfig()),
      presets: Object.values(PROVIDER_PRESETS),
    };
  });

  ipcMain.handle('agent:save-config', (e, patch = {}) => {
    ctx.assertMainSender?.(e);
    const cur = getRawAgentConfig();
    const next = { ...cur };
    if (typeof patch.provider === 'string') next.provider = patch.provider;
    if (typeof patch.baseUrl === 'string') next.baseUrl = patch.baseUrl;
    if (typeof patch.model === 'string') next.model = patch.model;
    if (patch.temperature !== undefined) next.temperature = patch.temperature;
    if (patch.maxSteps !== undefined) next.maxSteps = patch.maxSteps;
    if (typeof patch.shortcut === 'string') next.shortcut = patch.shortcut;
    if (typeof patch.assistantName === 'string') next.assistantName = patch.assistantName;
    if (typeof patch.assistantAvatar === 'string') next.assistantAvatar = patch.assistantAvatar;
    if (typeof patch.apiKey === 'string' && patch.apiKey.trim()) {
      const enc = encryptApiKey(patch.apiKey.trim(), safeStorage);
      if (!enc.ok) return { ok: false, errorCode: enc.errorCode, error: enc.error };
      next.encryptedApiKey = enc.encrypted;
      next.keyHint = enc.keyHint;
    }
    const saved = saveRawAgentConfig(next);
    return { ok: true, config: toPublicAgentConfig(saved) };
  });

  ipcMain.handle('agent:clear-key', (e) => {
    ctx.assertMainSender?.(e);
    const cur = getRawAgentConfig();
    const saved = saveRawAgentConfig({ ...cur, encryptedApiKey: '', keyHint: '' });
    return { ok: true, config: toPublicAgentConfig(saved) };
  });

  ipcMain.handle('agent:test-connection', async (e, override = null) => {
    ctx.assertMainSender?.(e);
    const cur = getRawAgentConfig();
    const cfg = override && typeof override === 'object'
      ? normalizeAgentConfig({ ...cur, ...override })
      : cur;
    const rawKey = (override && typeof override.apiKey === 'string' && override.apiKey.trim())
      ? override.apiKey.trim()
      : decryptApiKey(cur.encryptedApiKey, safeStorage);
    return await testProviderConnection({ config: cfg, apiKey: rawKey });
  });

  ipcMain.handle('agent:list-sessions', (e) => {
    ctx.assertMainSender?.(e);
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
    ctx.assertMainSender?.(e);
    const hit = loadSessions().find(s => s && s.id === sessionId) || null;
    return { ok: Boolean(hit), session: hit };
  });

  ipcMain.handle('agent:create-session', (e, title = '') => {
    ctx.assertMainSender?.(e);
    const list = loadSessions();
    const s = createSessionObj(title);
    list.unshift(s);
    saveSessions(list);
    return { ok: true, session: s };
  });

  ipcMain.handle('agent:delete-session', (e, sessionId) => {
    ctx.assertMainSender?.(e);
    const list = loadSessions().filter(s => s && s.id !== sessionId);
    saveSessions(list);
    return { ok: true };
  });

  ipcMain.handle('agent:feed-current-page', async (e) => {
    ctx.assertMainSender?.(e);
    if (typeof ctx.runMuseAction === 'function') {
      return await ctx.runMuseAction('feedCurrentPage', { extensionId: AGENT_CLIENT_ID });
    }
    return { ok: false, error: '当前没有可分享的活动网页' };
  });

  ipcMain.handle('agent:send-message', async (e, payload = {}) => {
    ctx.assertMainSender?.(e);
    const text = String(payload?.text || '').trim();
    if (!text) return { ok: false, error: '请输入消息内容' };
    const sessions = loadSessions();
    let session = payload?.sessionId ? sessions.find(s => s && s.id === payload.sessionId) : null;
    if (!session) {
      session = createSessionObj(text.slice(0, 40));
      sessions.unshift(session);
    }
    if (!session.title) session.title = text.slice(0, 40);
    const historyBefore = Array.isArray(session.messages) ? [...session.messages] : [];
    const userMsg = {
      id: `m_${Date.now()}_u`,
      role: 'user',
      content: text,
      attachedPage: payload?.attachedPage ? { url: payload.attachedPage.url, title: payload.attachedPage.title } : null,
      ts: Date.now(),
    };
    session.messages.push(userMsg);
    session.updatedAt = Date.now();
    saveSessions(sessions);

    const runId = `run_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    const result = await orchestrator.runTurn({
      sessionId: session.id,
      runId,
      historyMessages: historyBefore,
      userMessage: text,
      attachedPage: payload?.attachedPage || null,
    });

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
    ctx.assertMainSender?.(e);
    return { ok: true, stopped: orchestrator.stopRun(runId) };
  });

  Object.assign(ctx, {
    panvoAgent: {
      AGENT_CLIENT_ID,
      AGENT_PROFILE_ID,
      AGENT_PARTITION,
      getConfig: () => toPublicAgentConfig(getRawAgentConfig()),
      stopAll: () => orchestrator.stopRun(),
    },
  });
}

module.exports = {
  AGENT_CLIENT_ID,
  AGENT_PROFILE_ID,
  AGENT_PARTITION,
  ALLOWED_AGENT_TOOLS,
  buildOpenAiToolsFromMcp,
  createAgentOrchestrator,
  initPanvoAgent,
};

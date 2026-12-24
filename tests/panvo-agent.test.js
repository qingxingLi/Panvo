'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const {
  PROVIDER_PRESETS,
  normalizeAgentConfig,
  toPublicAgentConfig,
  encryptApiKey,
  decryptApiKey,
  scrubSecretFromText,
  classifyProviderError,
  convertMessagesToAnthropic,
  testProviderConnection,
} = require('../src/main/agent-providers');
const {
  ALLOWED_AGENT_TOOLS,
  selectFeedableWindow,
  createAgentOrchestrator,
} = require('../src/main/panvo-agent');

test('R-SEC-01: API key encryption uses safeStorage, refuses plaintext fallback, and scrubs secrets', () => {
  const fakeSafeStorage = {
    isEncryptionAvailable: () => true,
    encryptString: (str) => Buffer.from('ENC::' + str, 'utf8'),
    decryptString: (buf) => {
      const s = Buffer.from(buf).toString('utf8');
      return s.startsWith('ENC::') ? s.slice(5) : '';
    },
  };
  const secret = 'sk-deepseek-secret-9988776655';
  const enc = encryptApiKey(secret, fakeSafeStorage);
  assert.equal(enc.ok, true);
  assert.ok(enc.encrypted.startsWith('enc:v1:'));
  assert.ok(!enc.encrypted.includes(secret), 'encrypted payload must not contain raw secret');
  assert.ok(!enc.keyHint.includes('secret'), 'keyHint must be masked');
  assert.equal(decryptApiKey(enc.encrypted, fakeSafeStorage), secret);

  const pub = toPublicAgentConfig({ provider: 'deepseek', encryptedApiKey: enc.encrypted, keyHint: enc.keyHint });
  assert.equal(pub.hasApiKey, true);
  assert.equal(pub.encryptedApiKey, undefined);
  assert.ok(!JSON.stringify(pub).includes(secret), 'public config must never contain raw secret');

  // Refuse plaintext storage when safeStorage is unavailable
  const unavailable = { isEncryptionAvailable: () => false };
  const denied = encryptApiKey(secret, unavailable);
  assert.equal(denied.ok, false);
  assert.equal(denied.errorCode, 'encryption_unavailable');

  // Secret scrubbing from error strings / logs
  const scrubbed = scrubSecretFromText(`Error with Bearer ${secret} and key ${secret}`, secret);
  assert.ok(!scrubbed.includes(secret));
  assert.ok(scrubbed.includes('[REDACTED]'));
});

test('testProviderConnection: sends real minimal request and classifies auth / quota / network / model errors honestly', async () => {
  const cfg = normalizeAgentConfig({ provider: 'deepseek', model: 'deepseek-chat' });

  // 1. Missing key
  const noKey = await testProviderConnection({ config: cfg, apiKey: '' });
  assert.equal(noKey.ok, false);
  assert.equal(noKey.errorCode, 'missing_key');

  // 2. Auth 401
  const authFail = await testProviderConnection({
    config: cfg,
    apiKey: 'sk-bad-key-123456',
    fetchImpl: async () => ({ ok: false, status: 401, text: async () => 'invalid_api_key' }),
  });
  assert.equal(authFail.ok, false);
  assert.equal(authFail.errorCode, 'auth');

  // 3. Quota 402
  const quotaFail = await testProviderConnection({
    config: cfg,
    apiKey: 'sk-quota-key-123456',
    fetchImpl: async () => ({ ok: false, status: 402, text: async () => 'insufficient_balance' }),
  });
  assert.equal(quotaFail.ok, false);
  assert.equal(quotaFail.errorCode, 'quota');

  // 4. Model 404
  const modelFail = await testProviderConnection({
    config: cfg,
    apiKey: 'sk-model-key-123456',
    fetchImpl: async () => ({ ok: false, status: 404, text: async () => 'model_not_found' }),
  });
  assert.equal(modelFail.ok, false);
  assert.equal(modelFail.errorCode, 'model');

  // 5. Network failure
  const netFail = await testProviderConnection({
    config: cfg,
    apiKey: 'sk-net-key-123456',
    fetchImpl: async () => { throw new Error('fetch failed: ENOTFOUND api.deepseek.com'); },
  });
  assert.equal(netFail.ok, false);
  assert.equal(netFail.errorCode, 'network');

  // 6. Real success
  let capturedBody = null;
  const okRes = await testProviderConnection({
    config: cfg,
    apiKey: 'sk-valid-key-123456',
    fetchImpl: async (_url, init) => {
      capturedBody = JSON.parse(init.body);
      return { ok: true, status: 200, json: async () => ({ id: 'cmpl_1' }) };
    },
  });
  assert.equal(okRes.ok, true);
  assert.equal(capturedBody.max_tokens, 1);
  assert.equal(okRes.model, 'deepseek-chat');
});

test('Agent orchestrator: Planner/Navigator MCP tool-call loop (browser_open + browser_snapshot -> answer)', async () => {
  const mcpCalls = [];
  const events = [];
  let turn = 0;

  const orch = createAgentOrchestrator({
    getConfig: () => ({ provider: 'deepseek', model: 'deepseek-chat', maxSteps: 6 }),
    getApiKey: () => 'sk-test-loop-key-9999',
    getToolDefinitions: () => [
      { name: 'browser_open', description: 'Open URL in AI window', inputSchema: { type: 'object' } },
      { name: 'browser_snapshot', description: 'Capture accessibility snapshot', inputSchema: { type: 'object' } },
      { name: 'browser_eval', description: 'Forbidden eval', inputSchema: { type: 'object' } },
    ],
    callMcpTool: async (name, args) => {
      mcpCalls.push({ name, args });
      if (name === 'browser_open') {
        return { winId: 42, content: [{ type: 'text', text: JSON.stringify({ winId: 42, url: args.url, title: 'Example Domain' }) }] };
      }
      if (name === 'browser_snapshot') {
        return { winId: 42, content: [{ type: 'text', text: JSON.stringify({ winId: 42, title: 'Example Domain', url: 'https://example.com' }) }] };
      }
      return { content: [{ type: 'text', text: '{}' }] };
    },
    emitEvent: (ev) => events.push(ev),
    streamImpl: async ({ tools, onDelta }) => {
      // R-AGENT-01: browser_eval must NEVER be exposed in allowed built-in agent tools
      assert.equal(tools.some(t => t.function.name === 'browser_eval'), false);
      assert.equal(ALLOWED_AGENT_TOOLS.has('browser_eval'), false);
      turn += 1;
      if (turn === 1) {
        return {
          content: '',
          toolCalls: [{ id: 'tc_1', name: 'browser_open', args: { url: 'https://example.com' } }],
        };
      }
      if (turn === 2) {
        return {
          content: '',
          toolCalls: [{ id: 'tc_2', name: 'browser_snapshot', args: { winId: 42 } }],
        };
      }
      onDelta('页面标题是 **Example Domain**。');
      return { content: '页面标题是 **Example Domain**。', toolCalls: [] };
    },
  });

  const res = await orch.runTurn({
    sessionId: 's1',
    runId: 'r1',
    userMessage: '打开 example.com 并告诉我标题',
  });

  assert.equal(res.ok, true);
  assert.equal(res.step, 3);
  assert.equal(mcpCalls.length, 2);
  assert.equal(mcpCalls[0].name, 'browser_open');
  assert.equal(mcpCalls[1].name, 'browser_snapshot');
  assert.equal(mcpCalls[1].args.winId, 42);
  assert.ok(res.content.includes('Example Domain'));
  assert.ok(events.some(e => e.type === 'tool_start' && e.name === 'browser_open'));
  assert.ok(events.some(e => e.type === 'tool_end' && e.name === 'browser_snapshot' && e.winId === 42 && e.ok === true));
  assert.ok(events.some(e => e.type === 'done'));
});

test('Agent orchestrator: honest max-steps stop, tool failure reporting, and user abort', async () => {
  // 1. Max steps reached
  const orchMax = createAgentOrchestrator({
    getConfig: () => ({ provider: 'deepseek', model: 'deepseek-chat', maxSteps: 2 }),
    getApiKey: () => 'sk-max-steps-key-1111',
    getToolDefinitions: () => [{ name: 'browser_list_windows', description: 'List', inputSchema: { type: 'object' } }],
    callMcpTool: async () => ({ content: [{ type: 'text', text: '[]' }] }),
    streamImpl: async () => ({
      content: '',
      toolCalls: [{ id: 'tc_loop', name: 'browser_list_windows', args: {} }],
    }),
  });
  const maxRes = await orchMax.runTurn({ sessionId: 's2', runId: 'r2', userMessage: 'loop' });
  assert.equal(maxRes.ok, false);
  assert.equal(maxRes.errorCode, 'max_steps_reached');
  assert.equal(maxRes.step, 2);

  // 2. Forbidden tool call blocked + tool failure surfaced honestly
  let stepN = 0;
  const orchFail = createAgentOrchestrator({
    getConfig: () => ({ provider: 'deepseek', model: 'deepseek-chat', maxSteps: 4 }),
    getApiKey: () => 'sk-fail-key-2222',
    getToolDefinitions: () => [{ name: 'browser_click', description: 'Click', inputSchema: { type: 'object' } }],
    callMcpTool: async () => { throw new Error('User denied confirmation popup'); },
    streamImpl: async ({ messages, onDelta }) => {
      stepN += 1;
      if (stepN === 1) {
        return {
          content: '',
          toolCalls: [
            { id: 'tc_e', name: 'browser_eval', args: { expression: '1+1' } },
            { id: 'tc_c', name: 'browser_click', args: { winId: 7, ref: 'e1' } },
          ],
        };
      }
      const toolMsgs = messages.filter(m => m.role === 'tool');
      assert.equal(toolMsgs.length, 2);
      assert.ok(toolMsgs[0].content.includes('FORBIDDEN'));
      assert.ok(toolMsgs[1].content.includes('User denied confirmation popup'));
      onDelta('工具执行失败，已停止。');
      return { content: '工具执行失败，已停止。', toolCalls: [] };
    },
  });
  const failRes = await orchFail.runTurn({ sessionId: 's3', runId: 'r3', userMessage: 'click' });
  assert.equal(failRes.ok, true);
  assert.equal(failRes.steps[0].ok, false);
  assert.equal(failRes.steps[1].ok, false);

  // 3. User stop / abort
  let orchStop;
  orchStop = createAgentOrchestrator({
    getConfig: () => ({ provider: 'deepseek', model: 'deepseek-chat', maxSteps: 4 }),
    getApiKey: () => 'sk-stop-key-3333',
    getToolDefinitions: () => [],
    callMcpTool: async () => ({}),
    streamImpl: async ({ signal }) => {
      orchStop.stopRun('r4');
      assert.equal(signal.aborted, true);
      const err = new Error('aborted');
      err.name = 'AbortError';
      throw err;
    },
  });
  const stopRes = await orchStop.runTurn({ sessionId: 's4', runId: 'r4', userMessage: 'stop me' });
  assert.equal(stopRes.ok, false);
  assert.equal(stopRes.stopped, true);
});

test('Provider presets include DeepSeek, OpenAI, Anthropic, Gemini, Ollama, Custom', () => {
  for (const id of ['deepseek', 'openai', 'anthropic', 'gemini', 'ollama', 'custom']) {
    assert.ok(PROVIDER_PRESETS[id], `missing preset ${id}`);
  }
  assert.equal(classifyProviderError(401, 'unauthorized').errorCode, 'auth');
  assert.equal(classifyProviderError(429, 'rate_limit').errorCode, 'quota');

  const normalized = normalizeAgentConfig({
    provider: 'openai',
    personaPreset: 'coder',
    customSystemPrompt: 'Always explain edge cases.',
    memoryEnabled: false,
    streamingEffect: false,
    autoAttachPage: true,
    assistantAvatar: 'robot',
  });
  assert.equal(normalized.personaPreset, 'coder');
  assert.equal(normalized.customSystemPrompt, 'Always explain edge cases.');
  assert.equal(normalized.memoryEnabled, false);
  assert.equal(normalized.streamingEffect, false);
  assert.equal(normalized.autoAttachPage, true);
  assert.equal(normalized.assistantAvatar, 'robot');
});

test('Per-provider API key isolation: switching provider does not leak previous provider key', () => {
  const fakeSafeStorage = {
    isEncryptionAvailable: () => true,
    encryptString: (str) => Buffer.from('ENC::' + str, 'utf8'),
    decryptString: (buf) => Buffer.from(buf).toString('utf8').replace(/^ENC::/, ''),
  };
  const dsEnc = encryptApiKey('sk-deepseek-11112222', fakeSafeStorage);
  const oaEnc = encryptApiKey('sk-openai-33334444', fakeSafeStorage);

  const cfgDeepseek = normalizeAgentConfig({
    provider: 'deepseek',
    providerKeys: { deepseek: { encryptedApiKey: dsEnc.encrypted, keyHint: dsEnc.keyHint } },
  });
  assert.equal(toPublicAgentConfig(cfgDeepseek).hasApiKey, true);
  assert.equal(toPublicAgentConfig(cfgDeepseek).providerKeys, undefined);

  // Switching to OpenAI must NOT inherit DeepSeek key
  const cfgOpenAiEmpty = normalizeAgentConfig({
    ...cfgDeepseek,
    provider: 'openai',
    encryptedApiKey: '',
    keyHint: '',
  });
  assert.equal(cfgOpenAiEmpty.encryptedApiKey, '');
  assert.equal(toPublicAgentConfig(cfgOpenAiEmpty).hasApiKey, false);

  // Adding OpenAI key preserves DeepSeek key independently
  const cfgBoth = normalizeAgentConfig({
    ...cfgOpenAiEmpty,
    providerKeys: {
      ...cfgOpenAiEmpty.providerKeys,
      openai: { encryptedApiKey: oaEnc.encrypted, keyHint: oaEnc.keyHint },
    },
  });
  assert.equal(decryptApiKey(cfgBoth.encryptedApiKey, fakeSafeStorage), 'sk-openai-33334444');
  const switchedBack = normalizeAgentConfig({ ...cfgBoth, provider: 'deepseek', encryptedApiKey: '', keyHint: '' });
  assert.equal(decryptApiKey(switchedBack.encryptedApiKey, fakeSafeStorage), 'sk-deepseek-11112222');
});

test('Anthropic adapter: merges consecutive tool_result blocks and converts attached images', async () => {
  const conv = convertMessagesToAnthropic([
    { role: 'system', content: 'sys' },
    {
      role: 'user',
      content: [
        { type: 'text', text: 'Describe this screenshot' },
        { type: 'image_url', image_url: { url: 'data:image/png;base64,iVBORw0KGgo=' } },
      ],
    },
    {
      role: 'assistant',
      content: '',
      tool_calls: [
        { id: 'tc_1', type: 'function', function: { name: 'browser_open', arguments: '{"url":"https://example.com"}' } },
        { id: 'tc_2', type: 'function', function: { name: 'browser_snapshot', arguments: '{"winId":1}' } },
      ],
    },
    { role: 'tool', tool_call_id: 'tc_1', content: '{"winId":1}' },
    { role: 'tool', tool_call_id: 'tc_2', content: '{"title":"Example"}' },
  ]);

  assert.equal(conv.system, 'sys');
  assert.deepEqual(conv.messages.map(m => m.role), ['user', 'assistant', 'user']);
  assert.equal(conv.messages[0].content[1].type, 'image');
  assert.equal(conv.messages[0].content[1].source.media_type, 'image/png');
  assert.equal(conv.messages[0].content[1].source.data, 'iVBORw0KGgo=');
  assert.equal(conv.messages[2].content.length, 2);
  assert.equal(conv.messages[2].content[0].type, 'tool_result');
  assert.equal(conv.messages[2].content[1].tool_use_id, 'tc_2');

  // Orchestrator must pass image parts for Anthropic too
  let seenUserMsg = null;
  const orch = createAgentOrchestrator({
    getConfig: () => ({ provider: 'anthropic', model: 'claude-3-5-sonnet-latest' }),
    getApiKey: () => 'sk-ant-test-9999',
    getToolDefinitions: () => [],
    callMcpTool: async () => ({}),
    streamImpl: async ({ messages }) => {
      seenUserMsg = messages.find(m => m.role === 'user');
      return { content: 'ok', toolCalls: [] };
    },
  });
  await orch.runTurn({
    sessionId: 's_img',
    runId: 'r_img',
    userMessage: 'look',
    attachedFiles: [{ name: 'a.png', kind: 'image', dataUrl: 'data:image/png;base64,AAAA' }],
  });
  assert.ok(Array.isArray(seenUserMsg.content));
  assert.equal(seenUserMsg.content.some(p => p.type === 'image_url'), true);
});

test('selectFeedableWindow: skips aiManaged and incognito windows', () => {
  const makeWin = (url, flags = {}) => ({
    url,
    ...flags,
    view: { webContents: { isDestroyed: () => false, getURL: () => url } },
  });
  const wins = new Map([
    [1, makeWin('https://example.com/normal')],
    [2, makeWin('https://example.com/private', { incognito: true })],
    [3, makeWin('https://example.com/ai', { aiManaged: true })],
  ]);
  const picked = selectFeedableWindow(wins, { focusedId: 3, lastWinOrderKey: '1,2,3' });
  assert.equal(picked?.url, 'https://example.com/normal');

  const onlyPrivate = new Map([
    [2, makeWin('https://example.com/private', { incognito: true })],
    [3, makeWin('https://example.com/ai', { aiManaged: true })],
  ]);
  assert.equal(selectFeedableWindow(onlyPrivate, { focusedId: 2, lastWinOrderKey: '2,3' }), null);
});

test('Renderer hygiene & Markdown renderer: tables, h4, XSS safety, and zero window.prompt/confirm', () => {
  const sidebarSrc = fs.readFileSync(path.join(__dirname, '../src/renderer/ai-agent-sidebar.js'), 'utf8');
  assert.equal(/window\.(prompt|confirm)\s*\(/.test(sidebarSrc), false, 'Electron renderer must not call window.prompt/confirm');

  const mdSrc = fs.readFileSync(path.join(__dirname, '../src/renderer/ai-agent-markdown.js'), 'utf8');
  const sandbox = { window: {} };
  vm.runInNewContext(mdSrc, sandbox);
  const md = sandbox.window.PanvoAgentMarkdown;
  const html = md.renderMarkdown('#### Subheading\n\n| Name | Score |\n| --- | --- |\n| Alpha | 95 |\n\n<script>alert(1)</script> [bad](javascript:alert(1))');
  assert.ok(html.includes('<h6 class="ag-md-h">Subheading</h6>'));
  assert.ok(html.includes('<table class="ag-md-table">'));
  assert.ok(html.includes('<th>Name</th>'));
  assert.ok(html.includes('<td>Alpha</td>'));
  assert.equal(html.includes('<script>'), false);
  assert.equal(html.includes('<a '), false);
});

test('Mini-window chat scrolling: upward wheel locks scroll, streaming updates in-place, CSS avoids containment/flex shrink', () => {
  const sidebarSrc = fs.readFileSync(path.join(__dirname, '../src/renderer/ai-agent-sidebar.js'), 'utf8');
  const cssSrc = fs.readFileSync(path.join(__dirname, '../src/styles/ai-agent-sidebar.css'), 'utf8');

  // 1. Streaming deltas must schedule incremental in-place bubble updates, not wipe msgBox.innerHTML
  assert.ok(sidebarSrc.includes('scheduleStreamingUpdate()'), 'delta events should use rAF-throttled incremental update');
  assert.ok(sidebarSrc.includes('updateStreamingBubble()'), 'streaming bubble should update in place');
  assert.ok(sidebarSrc.includes('prevScrollTop = msgBox.scrollTop'), 'full re-renders must preserve scrollTop when user scrolled up');

  // 2. Immediate upward wheel & touch intent detection cancels pending auto-scroll
  assert.ok(/addEventListener\('wheel'/.test(sidebarSrc), 'must listen to wheel events for immediate upward-scroll detection');
  assert.ok(sidebarSrc.includes('if (ev.deltaY < 0)'), 'upward wheel must immediately set userScrolledUp');
  assert.ok(sidebarSrc.includes('cancelAutoScroll()'), 'must cancel pending auto-scroll rAF on upward scroll');

  // 3. CSS scroll container must not use contain:layout style or allow .ag-msg flex shrinking
  assert.equal(/\.ag-messages\{[^}]*contain\s*:/s.test(cssSrc), false, '.ag-messages should not set CSS contain');
  assert.equal(/\.ag-msg\{[^}]*contain\s*:/s.test(cssSrc), false, '.ag-msg should not set CSS contain');
  assert.ok(/\.ag-msg\{[^}]*flex-shrink\s*:\s*0/s.test(cssSrc), '.ag-msg must set flex-shrink: 0');
  assert.ok(/\.ag-messages\{[^}]*overflow-anchor\s*:\s*none/s.test(cssSrc), '.ag-messages should set overflow-anchor: none');
});

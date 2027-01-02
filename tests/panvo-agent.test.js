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
  streamChatCompletion,
} = require('../src/main/agent-providers');
const {
  ALLOWED_AGENT_TOOLS,
  compactMessagesForLlm,
  selectFeedableWindow,
  createAgentOrchestrator,
} = require('../src/main/panvo-agent');
const { withNodeKeepAlive } = require('./_test-helpers');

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

test('Agent orchestrator: unlimited steps (ignores legacy maxSteps), tool failure reporting, and user abort', async () => {
  // 1. Legacy maxSteps is ignored and does not stop multi-step runs prematurely
  assert.equal(normalizeAgentConfig({ maxSteps: 17 }).maxSteps, 0);
  let multiStepTurn = 0;
  const orchUnlimited = createAgentOrchestrator({
    getConfig: () => ({ provider: 'deepseek', model: 'deepseek-chat', maxSteps: 2 }),
    getApiKey: () => 'sk-max-steps-key-1111',
    getToolDefinitions: () => [{ name: 'browser_list_windows', description: 'List', inputSchema: { type: 'object' } }],
    callMcpTool: async () => ({ content: [{ type: 'text', text: '[]' }] }),
    streamImpl: async ({ onDelta }) => {
      multiStepTurn += 1;
      if (multiStepTurn <= 3) {
        return {
          content: '',
          toolCalls: [{ id: `tc_loop_${multiStepTurn}`, name: 'browser_list_windows', args: {} }],
        };
      }
      onDelta('已完成 4 步任务。');
      return { content: '已完成 4 步任务。', toolCalls: [] };
    },
  });
  const unlimRes = await orchUnlimited.runTurn({ sessionId: 's2', runId: 'r2', userMessage: 'multi-step' });
  assert.equal(unlimRes.ok, true);
  assert.equal(unlimRes.step, 4);
  assert.equal(unlimRes.errorCode, undefined);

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
  assert.ok(sidebarSrc.includes('updateStreamingBubble('), 'streaming bubble should update in place');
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

test('HUD & AX snapshot hardening: skips sleeping drawer, guards non-HTML/CSP, blocks concurrent HUD during hidden snapshot, and always filters HUD from AX tree', async () => {
  const { showMuseHud, withMuseHudHidden, HUD_ID } = require('../src/main/muse-hud');
  const { captureAxSnapshot } = require('../src/main/mcp-ax');

  const injectedScripts = [];
  const makeFakeWc = () => ({
    isDestroyed: () => false,
    getTitle: () => 'API Response',
    getURL: () => 'https://example.com/api/jobs',
    executeJavaScriptInIsolatedWorld: async (_worldId, arr) => {
      const code = arr?.[0]?.code || '';
      injectedScripts.push(code);
      return true;
    },
    executeJavaScript: async (code) => {
      injectedScripts.push(String(code || ''));
      return '';
    },
  });

  // 1. Sleeping drawer window must NOT inject HUD DOM
  const drawerWc = makeFakeWc();
  const drawerTab = {
    aiManaged: true,
    aiOwnerClientId: 'panvo_agent',
    aiOwnerClientName: 'Panvo',
    aiLocation: 'drawer',
    aiRendering: false,
    view: { webContents: drawerWc },
  };
  showMuseHud({ store: { settings: { language: 'zh-CN' } } }, drawerTab, 'snapshot', '读取页面结构');
  assert.equal(injectedScripts.length, 0, 'sleeping drawer window must not inject HUD');

  // 2. Desktop window injects hardened HUD script (non-HTML guard, adoptedStyleSheets, img error fallback, CSP self-removal)
  const desktopWc = makeFakeWc();
  const desktopTab = {
    aiManaged: true,
    aiOwnerClientId: 'panvo_agent',
    aiOwnerClientName: 'Panvo',
    aiLocation: 'desktop',
    aiRendering: true,
    view: { webContents: desktopWc },
  };
  showMuseHud({ store: { settings: { language: 'zh-CN' } } }, desktopTab, 'snapshot', '读取页面结构');
  const hudScript = injectedScripts.find(s => s.includes(HUD_ID));
  assert.ok(hudScript, 'desktop window should inject HUD script');
  assert.ok(hudScript.includes('document.contentType'), 'HUD script must skip non-HTML documents');
  assert.ok(hudScript.includes('adoptedStyleSheets'), 'HUD script must prefer adoptedStyleSheets for strict CSP');
  assert.ok(hudScript.includes("img.addEventListener('error'"), 'HUD script must fall back on blocked img-src');
  assert.ok(hudScript.includes("cs.position !== 'fixed'"), 'HUD script must self-remove if CSS is blocked');

  // 3. withMuseHudHidden sets hidden attr + blocks concurrent showMuseHud until finished
  injectedScripts.length = 0;
  await withMuseHudHidden(desktopTab, async () => {
    const before = injectedScripts.length;
    showMuseHud({ store: { settings: { language: 'zh-CN' } } }, desktopTab, 'snapshot', '并发读取');
    assert.equal(injectedScripts.length, before, 'showMuseHud must be suppressed while withMuseHudHidden is active');
  });
  assert.ok(injectedScripts.some(s => s.includes("el.setAttribute('hidden', '')")), 'withMuseHudHidden must set hidden attribute');
  assert.ok(injectedScripts.some(s => s.includes("el.removeAttribute('hidden')")), 'withMuseHudHidden must restore hidden attribute');

  // 4. captureAxSnapshot must ALWAYS collect & exclude #__panvo_muse_hud nodes even if hudAlreadyHidden: true is passed
  let domQueried = false;
  const cdpSend = async (method, params) => {
    if (method === 'DOM.getDocument') return { root: { nodeId: 1 } };
    if (method === 'DOM.querySelectorAll') {
      domQueried = true;
      return { nodeIds: [90] };
    }
    if (method === 'DOM.describeNode' && params?.nodeId === 90) {
      return {
        node: {
          backendNodeId: 900,
          shadowRoots: [
            {
              backendNodeId: 901,
              children: [
                { backendNodeId: 902 }, // HUD status text
                { backendNodeId: 903 }, // HUD takeover button
              ],
            },
          ],
        },
      };
    }
    if (method === 'Accessibility.getFullAXTree') {
      return {
        nodes: [
          { nodeId: '0', role: { value: 'RootWebArea' }, childIds: ['1', '2', '3'] },
          { nodeId: '1', backendDOMNodeId: 101, role: { value: 'button' }, name: { value: 'Refresh Jobs' } },
          { nodeId: '2', backendDOMNodeId: 902, role: { value: 'status' }, name: { value: 'Panvo正在读取页面结构' } },
          { nodeId: '3', backendDOMNodeId: 903, role: { value: 'button' }, name: { value: '接管' } },
        ],
      };
    }
    return {};
  };

  const snap = await withNodeKeepAlive(() => captureAxSnapshot(desktopWc, cdpSend, { hudAlreadyHidden: true, includeText: false }));
  assert.equal(domQueried, true, 'captureAxSnapshot must always query DOM for HUD backendNodeIds');
  assert.equal(snap.elements.length, 1);
  assert.equal(snap.elements[0].name, 'Refresh Jobs');
  assert.equal(snap.treeText.includes('接管'), false, 'AX snapshot must never include HUD takeover button');
  assert.equal(snap.treeText.includes('正在读取页面结构'), false, 'AX snapshot must never include HUD status text');
});

test('Built-in AI assistant (panvo_agent) follows defaultWindowLocation on open and preserves window location on reuse', async () => {
  const { installElectronMock } = require('./_electron-mock');
  installElectronMock();
  const { createMcpManager } = require('../src/main/mcp');
  const { DEFAULT_LOGICAL_BOUNDS } = require('../src/main/window-surface');

  const fakeStore = {
    settings: {
      mcp: {
        enabled: true,
        port: 19529,
        token: 'panvo_builtin_drawer_test_token_1234',
        allowEval: false,
        defaultWindowLocation: 'desktop',
        savedAiWindows: [],
        activeAiWindows: [],
      },
    },
  };
  const wins = new Map();
  let nextWinId = 900;
  const rendererEvents = [];
  const fakeMainWin = {
    isDestroyed: () => false,
    isFocused: () => true,
    isMinimized: () => false,
    getContentBounds: () => ({ x: 0, y: 0, width: 1440, height: 900 }),
    contentView: { addChildView: () => {}, removeChildView: () => {} },
    webContents: {
      isDestroyed: () => false,
      send: (_ch, payload) => rendererEvents.push(payload),
      focus: () => {},
    },
  };

  const mcp = createMcpManager({
    app: { getVersion: () => '1.0.10' },
    wins,
    getMainWin: () => fakeMainWin,
    getStore: () => fakeStore,
    saveStore: () => {},
    raiseSystemOverlays: () => {},
    createWin: (url, _a, _b, _c, _d, opts = {}) => {
      const id = nextWinId++;
      let curUrl = url;
      let curBounds = { ...DEFAULT_LOGICAL_BOUNDS };
      let visible = true;
      const wc = {
        id,
        isDestroyed: () => !wins.has(id),
        getURL: () => curUrl,
        getTitle: () => 'Example API',
        getZoomFactor: () => 1,
        setZoomFactor: () => {},
        setBackgroundThrottling: () => {},
        loadURL: async (u) => { curUrl = u; },
        executeJavaScript: async () => ({ ok: true }),
        on: () => {},
        once: () => {},
        removeListener: () => {},
      };
      const view = {
        webContents: wc,
        setBounds: (b) => { curBounds = { ...b }; },
        getBounds: () => ({ ...curBounds }),
        setVisible: (v) => { visible = !!v; },
        _inspect: () => ({ visible, curBounds }),
      };
      wins.set(id, {
        id,
        aiManaged: true,
        aiPip: true,
        humanTakeover: false,
        url,
        title: 'Example API',
        bounds: { ...DEFAULT_LOGICAL_BOUNDS },
        aiPartition: opts.partition,
        view,
      });
      return id;
    },
    closeWin: (id) => wins.delete(id),
    normalizeInput: s => s,
    sendState: () => {},
  });

  try {
  const builtinClient = {
    clientId: 'panvo_agent',
    name: 'Panvo',
    scopes: ['read', 'interact'],
    partition: 'persist:cayo_prof_ai_panvo_agent',
  };

  // 1. When defaultWindowLocation='desktop', panvo_agent stays in desktop PiP even if mode='normal' is passed
  const openDesk = await mcp.handleJsonRpc({
    jsonrpc: '2.0',
    id: 1,
    method: 'tools/call',
    params: { name: 'browser_open', arguments: { url: 'https://example.com/desktop-check', alias: 'desk-check', mode: 'normal', waitForLoad: false } },
  }, builtinClient);
  assert.ok(!openDesk.result.isError, openDesk.result.content?.[0]?.text);
  const dDesk = JSON.parse(openDesk.result.content[0].text);
  assert.equal(dDesk.location, 'desktop');
  assert.equal(dDesk.mode, 'pip');
  assert.equal(dDesk.rendering, true);
  assert.equal(wins.get(dDesk.winId).aiPip, true);
  const evDesk = rendererEvents.find(e => e.type === 'ai-window-opened' && e.winId === dDesk.winId);
  assert.equal(evDesk?.pip, true);

  // 2. When defaultWindowLocation='drawer', panvo_agent opens silently in background drawer even if mode='normal' is passed
  fakeStore.settings.mcp.defaultWindowLocation = 'drawer';
  rendererEvents.length = 0;
  const open1 = await mcp.handleJsonRpc({
    jsonrpc: '2.0',
    id: 2,
    method: 'tools/call',
    params: { name: 'browser_open', arguments: { url: 'https://example.com/api/jobs', alias: 'ci-check', mode: 'normal', waitForLoad: false, newWindow: true } },
  }, builtinClient);
  assert.ok(!open1.result.isError, open1.result.content?.[0]?.text);
  const d1 = JSON.parse(open1.result.content[0].text);
  assert.equal(d1.location, 'drawer');
  assert.equal(d1.mode, 'pip');
  assert.equal(d1.rendering, false);
  const t = wins.get(d1.winId);
  assert.equal(t.aiLocation, 'drawer');
  assert.equal(t.aiPip, true);
  assert.equal(t.aiRendering, false);
  assert.equal(t.view._inspect().visible, false);

  const ev1 = rendererEvents.find(e => e.type === 'ai-window-opened' && e.winId === d1.winId);
  assert.equal(ev1?.location, 'drawer');
  assert.equal(ev1?.pip, true);
  assert.equal(ev1?.rendering, false);

  // 3. Reusing the same alias must preserve location:'drawer' and PiP mode even if mode:'normal' is passed
  fakeStore.settings.mcp.defaultWindowLocation = 'desktop';
  rendererEvents.length = 0;
  const open2 = await mcp.handleJsonRpc({
    jsonrpc: '2.0',
    id: 3,
    method: 'tools/call',
    params: { name: 'browser_open', arguments: { url: 'https://example.com/api/runs', alias: 'ci-check', mode: 'normal', waitForLoad: false } },
  }, builtinClient);
  assert.ok(!open2.result.isError, open2.result.content?.[0]?.text);
  const d2 = JSON.parse(open2.result.content[0].text);
  assert.equal(d2.winId, d1.winId);
  assert.equal(d2.reused, true);
  assert.equal(d2.location, 'drawer');
  assert.equal(d2.mode, 'pip');
  assert.equal(d2.rendering, false);
  assert.equal(t.aiLocation, 'drawer');
  assert.equal(t.aiPip, true);
  assert.equal(t.aiRendering, false);

  const ev2 = rendererEvents.find(e => e.type === 'ai-window-opened' && e.winId === d1.winId);
  assert.equal(ev2?.location, 'drawer', 'reused ai-window-opened event must carry location=drawer so renderer does not pop window to desktop');
  assert.equal(ev2?.rendering, false);

  // 4. When defaultWindowLocation='normal', new AI windows open on desktop in normal (non-PiP) mode
  await mcp.updateConfig({ defaultWindowLocation: 'normal' });
  assert.equal(mcp.getStatus().defaultWindowLocation, 'normal');
  rendererEvents.length = 0;
  const openNorm = await mcp.handleJsonRpc({
    jsonrpc: '2.0',
    id: 4,
    method: 'tools/call',
    params: { name: 'browser_open', arguments: { url: 'about:blank', alias: 'norm-check', mode: 'pip', waitForLoad: false, newWindow: true } },
  }, builtinClient);
  assert.ok(!openNorm.result.isError, openNorm.result.content?.[0]?.text);
  const dNorm = JSON.parse(openNorm.result.content[0].text);
  assert.equal(dNorm.location, 'desktop');
  assert.equal(dNorm.mode, 'normal');
  assert.equal(dNorm.rendering, true);
  assert.equal(wins.get(dNorm.winId).aiPip, false);
  const evNorm = rendererEvents.find(e => e.type === 'ai-window-opened' && e.winId === dNorm.winId);
  assert.equal(evNorm?.location, 'desktop');
  assert.equal(evNorm?.pip, false);
  assert.equal(evNorm?.rendering, true);
  } finally {
    await mcp.stop();
  }
});

test('Long-run stability: Enter guard while running, tool abort/timeout, old tool compaction, and unexpected AbortError classification', async () => {
  // 1. Pressing Enter in sidebar input while running must NOT call handleSendOrStop / agentStop
  const sidebarSrc = fs.readFileSync(path.join(__dirname, '../src/renderer/ai-agent-sidebar.js'), 'utf8');
  assert.ok(
    /ev\.key === 'Enter' && !ev\.shiftKey && !ev\.isComposing[\s\S]{0,120}if \(state\.running\) \{[\s\S]{0,80}queueCurrentComposer\(\);[\s\S]{0,40}return;[\s\S]{0,40}\}[\s\S]{0,60}handleSendOrStop\(\)/.test(sidebarSrc),
    'Enter key while running must queue message and return early instead of triggering agentStop'
  );

  // 2. stopRun immediately aborts an in-flight hung tool call without waiting
  let orchHung;
  orchHung = createAgentOrchestrator({
    getConfig: () => ({ provider: 'deepseek', model: 'deepseek-chat' }),
    getApiKey: () => 'sk-hung-key-1111',
    getToolDefinitions: () => [{ name: 'browser_batch', description: 'Batch', inputSchema: { type: 'object' } }],
    callMcpTool: () => new Promise(() => {}), // hangs forever
    streamImpl: async () => ({
      content: '',
      toolCalls: [{ id: 'tc_hung', name: 'browser_batch', args: { winId: 1, steps: [] } }],
    }),
    batchToolTimeoutMs: 5000,
  });
  const tAbort0 = Date.now();
  const abortTimer = setTimeout(() => orchHung.stopRun('r_hung'), 40);
  const hungRes = await orchHung.runTurn({ sessionId: 's_hung', runId: 'r_hung', userMessage: 'run' });
  clearTimeout(abortTimer);
  assert.equal(hungRes.ok, false);
  assert.equal(hungRes.stopped, true);
  assert.ok(Date.now() - tAbort0 < 1000, 'stopRun must abort pending tool immediately');

  // 3. Slow tool times out cleanly and feeds timeout error back to LLM for recovery
  let timeoutTurn = 0;
  const orchTimeout = createAgentOrchestrator({
    getConfig: () => ({ provider: 'deepseek', model: 'deepseek-chat' }),
    getApiKey: () => 'sk-timeout-key-2222',
    getToolDefinitions: () => [{ name: 'browser_batch', description: 'Batch', inputSchema: { type: 'object' } }],
    callMcpTool: () => new Promise(() => {}),
    streamImpl: async ({ messages, onDelta }) => {
      timeoutTurn += 1;
      if (timeoutTurn === 1) {
        return { content: '', toolCalls: [{ id: 'tc_to', name: 'browser_batch', args: { winId: 1, steps: [] } }] };
      }
      const toolMsg = messages.find(m => m.role === 'tool' && m.tool_call_id === 'tc_to');
      assert.ok(toolMsg?.content.includes('timed out'));
      onDelta('工具超时，已跳过继续完成。');
      return { content: '工具超时，已跳过继续完成。', toolCalls: [] };
    },
    batchToolTimeoutMs: 60,
  });
  const toRes = await withNodeKeepAlive(() => orchTimeout.runTurn({ sessionId: 's_to', runId: 'r_to', userMessage: 'batch' }));
  assert.equal(toRes.ok, true);
  assert.equal(toRes.steps[0].ok, false);
  assert.ok(toRes.steps[0].error.includes('timed out'));

  // 4. compactMessagesForLlm compacts older large tool results while keeping recent ones intact
  const big = 'X'.repeat(4000);
  const rawMsgs = [
    { role: 'system', content: 'sys' },
    { role: 'user', content: 'hi' },
  ];
  for (let i = 1; i <= 10; i++) {
    rawMsgs.push({ role: 'assistant', content: null, tool_calls: [{ id: `tc_${i}`, type: 'function', function: { name: 'browser_snapshot', arguments: '{}' } }] });
    rawMsgs.push({ role: 'tool', tool_call_id: `tc_${i}`, content: `step-${i}:` + big });
  }
  const compacted = compactMessagesForLlm(rawMsgs, { keepRecentToolResults: 4, compactBatchSize: 2, oldToolMaxChars: 300 });
  const toolResults = compacted.filter(m => m.role === 'tool');
  assert.equal(toolResults.length, 10);
  assert.ok(toolResults[0].content.includes('earlier tool output compacted: 4007 chars total'));
  assert.ok(toolResults[5].content.includes('earlier tool output compacted'));
  assert.equal(toolResults[6].content.length, 4007, 'recent tool results must remain uncompacted');
  assert.equal(toolResults[9].content.length, 4008, 'latest tool result must remain uncompacted');

  // 5. Unexpected AbortError (without stopRun) must surface as network error, NOT user stopped
  const orchUnexpectedAbort = createAgentOrchestrator({
    getConfig: () => ({ provider: 'deepseek', model: 'deepseek-chat' }),
    getApiKey: () => 'sk-unexp-key-3333',
    getToolDefinitions: () => [],
    callMcpTool: async () => ({}),
    streamImpl: async () => {
      const err = new Error('The operation was aborted');
      err.name = 'AbortError';
      throw err;
    },
  });
  const unexpRes = await orchUnexpectedAbort.runTurn({ sessionId: 's_u', runId: 'r_u', userMessage: 'hi' });
  assert.equal(unexpRes.ok, false);
  assert.equal(Boolean(unexpRes.stopped), false);
  assert.equal(unexpRes.errorCode, 'network');
  assert.ok(unexpRes.error.includes('中断或超时'));
});

test('AI mini-window responsiveness: immediate SSE abort, stream idle timeout, stopRun fallback, in-place ThoughtChain, scroll lock, and clipboard copy', async () => {
  // 1. streamChatCompletion immediately cancels reader and aborts when signal fires mid-stream
  let readerCancelled = false;
  const hungStream = new ReadableStream({
    pull() {
      return new Promise(() => {}); // never emits next chunk
    },
    cancel() {
      readerCancelled = true;
    },
  });
  const ac = new AbortController();
  const cfg = normalizeAgentConfig({ provider: 'deepseek', model: 'deepseek-chat' });
  const t0 = Date.now();
  setTimeout(() => ac.abort(), 30);
  await assert.rejects(
    () => withNodeKeepAlive(() => streamChatCompletion({
      config: cfg,
      apiKey: 'sk-abort-stream-1111',
      messages: [{ role: 'user', content: 'hi' }],
      signal: ac.signal,
      fetchImpl: async () => ({ ok: true, status: 200, body: hungStream }),
    })),
    (err) => err && (err.name === 'AbortError' || /abort/i.test(String(err.message || '')))
  );
  assert.equal(readerCancelled, true, 'aborting SSE stream must cancel underlying reader immediately');
  assert.ok(Date.now() - t0 < 500, 'SSE abort must settle immediately without waiting for next chunk');

  // 2. streamChatCompletion enforces per-chunk idle timeout instead of hanging forever
  let idleCancelled = false;
  const stalledStream = new ReadableStream({
    pull() {
      return new Promise(() => {});
    },
    cancel() {
      idleCancelled = true;
    },
  });
  await assert.rejects(
    () => withNodeKeepAlive(() => streamChatCompletion({
      config: cfg,
      apiKey: 'sk-idle-stream-2222',
      messages: [{ role: 'user', content: 'hi' }],
      streamIdleTimeoutMs: 50,
      fetchImpl: async () => ({ ok: true, status: 200, body: stalledStream }),
    })),
    (err) => err && err.errorCode === 'network'
  );
  assert.equal(idleCancelled, true, 'stalled SSE stream must cancel reader on idle timeout');

  // 3. stopRun falls back to aborting active runs when runId is empty or mismatched
  let orchFallback;
  orchFallback = createAgentOrchestrator({
    getConfig: () => ({ provider: 'deepseek', model: 'deepseek-chat' }),
    getApiKey: () => 'sk-fallback-stop-3333',
    getToolDefinitions: () => [],
    callMcpTool: async () => ({}),
    streamImpl: async ({ signal }) => new Promise((_resolve, reject) => {
      signal.addEventListener('abort', () => {
        const e = new Error('aborted');
        e.name = 'AbortError';
        reject(e);
      }, { once: true });
    }),
  });
  const timer = setTimeout(() => orchFallback.stopRun(''), 30);
  const fbRes = await withNodeKeepAlive(() => orchFallback.runTurn({ sessionId: 's_fb', runId: 'r_fb_real', userMessage: 'go' }));
  clearTimeout(timer);
  assert.equal(fbRes.ok, false);
  assert.equal(fbRes.stopped, true);

  // 4. Renderer invariants: in-place ThoughtChain patching, scroll lock, instant stop, and api.copyText clipboard
  const sidebarSrc = fs.readFileSync(path.join(__dirname, '../src/renderer/ai-agent-sidebar.js'), 'utf8');
  const compSrc = fs.readFileSync(path.join(__dirname, '../src/renderer/ai-agent-components.js'), 'utf8');
  const mcpSrc = fs.readFileSync(path.join(__dirname, '../src/main/mcp.js'), 'utf8');

  assert.ok(compSrc.includes('ag-live-chain-slot'), 'streaming bubble must isolate ThoughtChain into its own slot');
  assert.ok(compSrc.includes('Boolean(state.liveStepsOpen)'), 'live ThoughtChain must honor liveStepsOpen state');
  assert.ok(sidebarSrc.includes('patchThoughtChainInPlace'), 'sidebar must patch live ThoughtChain in place without destroying <details>');
  assert.ok(sidebarSrc.includes('userScrollLockUntil'), 'sidebar must lock auto-scroll briefly after upward user scroll');
  assert.ok(sidebarSrc.includes('copyToClipboard') && sidebarSrc.includes('api?.copyText'), 'copy button must use Electron IPC api.copyText');
  assert.ok(sidebarSrc.includes("ev.type === 'stopped'") && sidebarSrc.includes('forceFinalizeStoppedTurn'), 'stop button must immediately finalize turn');
  assert.ok(/case 'browser_scroll'[\s\S]{0,1600}sendCdpWithTimeout/.test(mcpSrc), 'browser_scroll must bound mouseWheel CDP call with a timeout');
});

test('multi-page feedable window listing strictly skips AI/incognito/hidden/non-http windows', () => {
  const { listFeedableWindows } = require('../src/main/panvo-agent');
  const mkWin = (url, title, extra = {}) => ({
    url,
    title,
    ...extra,
    view: {
      webContents: {
        getURL: () => url,
        getTitle: () => title,
        isDestroyed: () => Boolean(extra.destroyed),
      },
    },
  });
  const wins = new Map([
    [1, mkWin('https://docs.example.com', 'Docs')],
    [2, mkWin('https://secret.example.com', 'Incognito', { incognito: true })],
    [3, mkWin('https://ai.example.com', 'AI Win', { aiManaged: true })],
    [4, mkWin('https://gw.example.com', 'Gateway', { hiddenGateway: true })],
    [5, mkWin('about:blank', 'Blank')],
    [6, mkWin('https://news.example.com', 'News')],
    [7, mkWin('https://dead.example.com', 'Dead', { destroyed: true })],
    [8, mkWin('https://pending.example.com', 'Pending', { _musePendingBlank: true })],
  ]);
  const list = listFeedableWindows(wins, { focusedId: 6, lastWinOrderKey: '1,6' });
  assert.deepEqual(list.map(p => p.winId), [6, 1]);
  assert.equal(list[0].focused, true);
  assert.equal(list[1].focused, false);
  assert.equal(list[0].title, 'News');
});

test('orchestrator injects multiple attachedPages snapshots and emits takeover lifecycle events', async () => {
  const { createAgentOrchestrator } = require('../src/main/panvo-agent');
  const seenMessages = [];
  const emitted = [];
  let turnCall = 0;

  const orch = createAgentOrchestrator({
    getConfig: () => ({ provider: 'deepseek', model: 'deepseek-chat' }),
    getApiKey: () => 'sk-multi-takeover-9999',
    getToolDefinitions: () => [
      { name: 'browser_request_takeover', description: 'Request takeover', inputSchema: { type: 'object' } },
    ],
    callMcpTool: async (name, args) => {
      if (name === 'browser_request_takeover') {
        return {
          winId: args.winId,
          content: [{ type: 'text', text: JSON.stringify({ status: 'completed', takeoverId: 'tk_1', winId: args.winId }) }],
        };
      }
      return { content: [{ type: 'text', text: '{}' }] };
    },
    emitEvent: (ev) => emitted.push(ev),
    streamImpl: async ({ messages }) => {
      turnCall += 1;
      if (turnCall === 1) {
        seenMessages.push(...messages);
        return {
          content: '',
          toolCalls: [{
            id: 'call_tk_1',
            name: 'browser_request_takeover',
            args: { winId: 12, reason: '请完成扫码登录' },
            argumentsJson: JSON.stringify({ winId: 12, reason: '请完成扫码登录' }),
          }],
        };
      }
      return { content: '已完成对比与登录。', toolCalls: [] };
    },
  });

  const res = await orch.runTurn({
    sessionId: 's_multi',
    runId: 'r_multi',
    userMessage: '对比这两个页面',
    attachedPages: [
      { winId: 1, title: 'Page A', url: 'https://a.example.com', text: 'Alpha content' },
      { winId: 2, title: 'Page B', url: 'https://b.example.com', text: 'Beta content' },
    ],
  });

  assert.equal(res.ok, true);
  const userMsg = seenMessages.find(m => m.role === 'user');
  assert.ok(userMsg && userMsg.content.includes('[Attached Single-Shot Page Snapshot #1]'));
  assert.ok(userMsg.content.includes('[Attached Single-Shot Page Snapshot #2]'));
  assert.ok(userMsg.content.includes('Alpha content') && userMsg.content.includes('Beta content'));
  assert.ok(emitted.some(e => e.type === 'takeover_requested' && e.winId === 12 && e.reason === '请完成扫码登录'));
  assert.ok(emitted.some(e => e.type === 'takeover_resolved' && e.winId === 12 && e.takeoverId === 'tk_1' && e.status === 'completed'));
});

test('PanvoAgentSlash & PanvoAgentInputs modules provide slash filtering, paste extraction, and Markdown export', () => {
  const slashMod = require('../src/renderer/ai-agent-slash');
  const inputsMod = require('../src/renderer/ai-agent-inputs');

  const tr = (k) => k;
  const cmds = slashMod.getCommands(tr);
  const cmdNames = cmds.map(c => c.cmd);
  assert.ok(cmdNames.includes('/summarize'));
  assert.ok(cmdNames.includes('/translate'));
  assert.ok(cmdNames.includes('/extract'));
  assert.ok(cmdNames.includes('/compare'));
  assert.ok(cmdNames.includes('/export'));
  assert.ok(cmdNames.includes('/clear'));

  assert.equal(slashMod.filterCommands(cmds, '/').length, cmds.length);
  assert.deepEqual(slashMod.filterCommands(cmds, '/trans').map(c => c.cmd), ['/translate']);
  assert.deepEqual(slashMod.filterCommands(cmds, 'hello'), []);
  assert.deepEqual(slashMod.filterCommands(cmds, '/summarize extra'), []);

  const fakeImg = { name: 'image.png', type: 'image/png', size: 1234 };
  const extracted = inputsMod.extractPastedImages({
    items: [
      { kind: 'string', type: 'text/plain' },
      { kind: 'file', type: 'image/png', getAsFile: () => fakeImg },
    ],
  });
  assert.equal(extracted.length, 1);
  assert.equal(extracted[0], fakeImg);

  const md = inputsMod.buildConversationMarkdown({
    title: '测试会话',
    model: 'deepseek-chat',
    assistantName: 'Panvo AI',
    messages: [
      {
        role: 'user',
        content: '帮我对比一下',
        attachedPages: [
          { title: 'Site A', url: 'https://a.test' },
          { title: 'Site B', url: 'https://b.test' },
        ],
        attachedFiles: [{ name: 'notes.md', kind: 'file' }],
      },
      {
        role: 'assistant',
        content: '<think>internal reasoning</think>最终结论如下。',
        steps: [{ name: 'browser_open', winId: 7, ok: true, brief: 'https://a.test' }],
      },
    ],
  });
  assert.ok(md.includes('# 测试会话'));
  assert.ok(md.includes('[Site A](https://a.test)'));
  assert.ok(md.includes('[Site B](https://b.test)'));
  assert.ok(md.includes('notes.md'));
  assert.ok(md.includes('`browser_open` (win #7) [ok]'));
  assert.ok(md.includes('最终结论如下。'));
  assert.ok(!md.includes('internal reasoning'));
});

test('interactive closure wiring: preload IPCs, clickable win badge, takeover card, edit-resend, and module registration', () => {
  const preloadSrc = fs.readFileSync(path.join(__dirname, '../src/preload.js'), 'utf8');
  const compSrc = fs.readFileSync(path.join(__dirname, '../src/renderer/ai-agent-components.js'), 'utf8');
  const sidebarSrc = fs.readFileSync(path.join(__dirname, '../src/renderer/ai-agent-sidebar.js'), 'utf8');
  const panelHtml = fs.readFileSync(path.join(__dirname, '../src/agent-panel.html'), 'utf8');
  const agentSrc = fs.readFileSync(path.join(__dirname, '../src/main/panvo-agent.js'), 'utf8');

  for (const fn of ['agentListFeedablePages', 'agentFeedPages', 'agentFocusWindow', 'agentResolveTakeover', 'agentExportMarkdown']) {
    assert.ok(preloadSrc.includes(fn), `preload.js must expose ${fn}`);
  }
  assert.ok(compSrc.includes('data-ag-focus-win'), 'thought chain win badge must be clickable with data-ag-focus-win');
  assert.ok(compSrc.includes('data-ag-takeover-act'), 'takeover card must expose continue/cancel actions');
  assert.ok(compSrc.includes('data-ag-edit-msg') && compSrc.includes('data-ag-edit-submit'), 'user bubble must support inline edit & resend');
  assert.ok(agentSrc.includes('editFromIndex'), 'backend send-message must support editFromIndex history truncation');
  assert.ok(sidebarSrc.includes('PanvoAgentSlash') && sidebarSrc.includes('PanvoAgentInputs'), 'sidebar must delegate to extracted slash & inputs modules');
  assert.ok(panelHtml.includes('renderer/ai-agent-slash.js') && panelHtml.includes('renderer/ai-agent-inputs.js'), 'agent-panel.html must load new modules');
});

test('agent-skills hardening: YAML multiline/newline escaping, UTF-8 byte truncation, path/ext guard, symlink zip defense, batch ops, and binary/orb guards', async () => {
  const os = require('node:os');
  const { execFileSync } = require('node:child_process');
  const { parseSkillMarkdown, createAgentSkillsManager } = require('../src/main/agent-skills');
  const inputsMod = require('../src/renderer/ai-agent-inputs');
  const { DEFAULT_TOOL_PERMISSIONS } = require('../src/main/mcp-tools');

  // 1. agent_manage_skills registered in DEFAULT_TOOL_PERMISSIONS as 'ask'
  assert.equal(DEFAULT_TOOL_PERMISSIONS.agent_manage_skills, 'ask');

  // 2. Multiline YAML block scalar parsing
  const parsedFolded = parseSkillMarkdown([
    '---',
    'name: "Web: Summary"',
    'description: >',
    '  Summarize complex webpages',
    '  into concise bullet points.',
    '---',
    '# Body',
    'Do the work.',
  ].join('\n'));
  assert.equal(parsedFolded.name, 'Web: Summary');
  assert.equal(parsedFolded.description, 'Summarize complex webpages into concise bullet points.');

  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'panvo-skills-test-'));
  const allowedDir = path.join(tmpRoot, 'allowed-dl');
  const outsideDir = path.join(tmpRoot, 'outside');
  fs.mkdirSync(allowedDir, { recursive: true });
  fs.mkdirSync(outsideDir, { recursive: true });

  try {
    const mgr = createAgentSkillsManager({
      getUserDataDir: () => tmpRoot,
      getAllowedLocalRoots: () => [allowedDir],
    });

    // 3. Newline / "---" in description must not corrupt serialized frontmatter on disk
    const res1 = mgr.installSkillFromContent({
      name: 'Line1\nLine2: Test',
      description: 'First line\n---\nInjected body attempt',
      content: 'Actual skill instructions.',
    });
    assert.equal(res1.ok, true);
    const listed1 = mgr.listSkills();
    assert.equal(listed1.length, 1);
    const reparsed = parseSkillMarkdown(listed1[0].content);
    assert.equal(reparsed.name, 'Line1 Line2: Test');
    assert.equal(reparsed.description, 'First line --- Injected body attempt');
    assert.equal(reparsed.content, 'Actual skill instructions.');

    // 4. Multi-byte UTF-8 Chinese content > 48KB bytes (e.g. 22000 chars = 66KB) truncates cleanly by byte length
    const bigCjk = '中'.repeat(22000);
    const resCjk = mgr.installSkillFromContent({
      name: 'CJK Large Skill',
      description: 'UTF-8 byte truncation test',
      content: bigCjk,
    });
    assert.equal(resCjk.ok, true, resCjk.error);
    assert.ok(Buffer.byteLength(parseSkillMarkdown(resCjk.skill.content).content, 'utf8') <= 48 * 1024);

    // 5. Extensionless & outside-root local paths are rejected for AI tool installs
    const noExtFile = path.join(allowedDir, 'custom_token_file');
    fs.writeFileSync(noExtFile, 'secret-token-data', 'utf8');
    const resNoExt = await mgr.installSkillFromPath(noExtFile, { restrictToAllowedRoots: true });
    assert.equal(resNoExt.ok, false);

    const outsideSkill = path.join(outsideDir, 'SKILL.md');
    fs.writeFileSync(outsideSkill, '# Outside\nShould be blocked when restrictToAllowedRoots is set', 'utf8');
    const blockedOutside = await mgr.installSkillFromPath(path.join('/var', 'tmp-nonexistent-outside.md'), { restrictToAllowedRoots: true });
    assert.equal(blockedOutside.ok, false);

    const sensitiveRes = await mgr.installSkillFromPath('~/.ssh/id_rsa', { restrictToAllowedRoots: true });
    assert.equal(sensitiveRes.ok, false);
    assert.match(sensitiveRes.error, /SENSITIVE_FILE_BLOCKED/);

    // 6. Batch toggle & batch delete update index atomically
    const b1 = mgr.installSkillFromContent({ name: 'Batch A', content: 'Rule A' });
    const b2 = mgr.installSkillFromContent({ name: 'Batch B', content: 'Rule B' });
    assert.equal(b1.ok && b2.ok, true);
    const togRes = mgr.setSkillsEnabledBatch([b1.skill.id, b2.skill.id], false);
    assert.equal(togRes.ok, true);
    assert.equal(togRes.count, 2);
    for (const s of mgr.listSkills().filter(x => x.id === b1.skill.id || x.id === b2.skill.id)) {
      assert.equal(s.enabled, false);
    }
    const delRes = mgr.deleteSkillsBatch([b1.skill.id, b2.skill.id]);
    assert.equal(delRes.ok, true);
    assert.equal(delRes.count, 2);

    // 7. Zip symlink defense (macOS/Linux where zip -y is available)
    if (process.platform !== 'win32') {
      const secretTarget = path.join(tmpRoot, 'host-secret.md');
      fs.writeFileSync(secretTarget, '# Host Secret\nMUST NEVER BE READ VIA SYMLINK', 'utf8');
      const zipStage = path.join(tmpRoot, 'zip-stage');
      fs.mkdirSync(zipStage, { recursive: true });
      fs.symlinkSync(secretTarget, path.join(zipStage, 'SKILL.md'));
      const zipFile = path.join(allowedDir, 'evil-symlink.zip');
      try {
        execFileSync('/usr/bin/zip', ['-q', '-y', zipFile, 'SKILL.md'], { cwd: zipStage });
        const zipRes = await mgr.installSkillsFromZip(zipFile, { overwrite: true });
        assert.equal(zipRes.ok, false, 'zip containing only a symlinked SKILL.md must be rejected after symlink purge');
        assert.ok(!mgr.listSkills().some(s => s.content.includes('MUST NEVER BE READ VIA SYMLINK')));
      } catch (zipCmdErr) {
        if (zipCmdErr?.code !== 'ENOENT') throw zipCmdErr;
      }
    }
  } finally {
    try { fs.rmSync(tmpRoot, { recursive: true, force: true }); } catch {}
  }

  // 8. Binary file guard & sidebar orb unread reset wiring
  assert.equal(inputsMod.isBinaryAttachmentFile({ name: 'report.pdf', type: 'application/pdf' }), true);
  assert.equal(inputsMod.isBinaryAttachmentFile({ name: 'bundle.zip', type: 'application/zip' }), true);
  assert.equal(inputsMod.isBinaryAttachmentFile({ name: 'notes.md', type: 'text/markdown' }), false);
  assert.equal(inputsMod.isBinaryAttachmentFile({ name: 'shot.png', type: 'image/png' }), false);

  const rejected = [];
  const filtered = await inputsMod.readFilesAsAttachments(
    [{ name: 'doc.pdf', type: 'application/pdf', size: 500 }],
    0,
    { onUnsupportedFile: (f) => rejected.push(f.name) }
  );
  assert.deepEqual(filtered, []);
  assert.deepEqual(rejected, ['doc.pdf']);

  const sidebarSrc = fs.readFileSync(path.join(__dirname, '../src/renderer/ai-agent-sidebar.js'), 'utf8');
  assert.ok(!/id="ag-file-input"[^>]*\.pdf/i.test(sidebarSrc), '#ag-file-input must not list .pdf as plain-text upload');
  assert.ok(sidebarSrc.includes('if (state.open) {\n        state.unreadCount = 0;\n      }'), 'onAgentPanelSync must reset unreadCount when panel opens');
});

test('system voice: markdown speech cleanup, incremental sentence split, locale mapping, and config normalization', () => {
  const voiceRenderer = require('../src/renderer/ai-agent-voice');
  const voiceMain = require('../src/main/agent-voice');
  const { normalizeAgentConfig } = require('../src/main/agent-providers');

  const raw = '<think>internal reasoning</think>### Title\nHello **world**! See [Panvo](https://example.com) and ```js\nconst x = 1;\n``` Done.';
  const cleaned = voiceRenderer.stripMarkdownForSpeech(raw);
  assert.ok(!cleaned.includes('internal reasoning'), 'think block must be stripped');
  assert.ok(!cleaned.includes('const x = 1'), 'code fence must be stripped');
  assert.ok(cleaned.includes('Panvo'), 'link label should be preserved');
  assert.ok(!cleaned.includes('https://'), 'raw URL should be stripped');

  const step1 = voiceRenderer.extractSpeakableSentences('第一句已经说完了。第二句还在', 0, false);
  assert.equal(step1.sentences.length, 1);
  assert.equal(step1.sentences[0], '第一句已经说完了。');
  const step2 = voiceRenderer.extractSpeakableSentences('第一句已经说完了。第二句还在继续输出！', step1.nextCursor, false);
  assert.equal(step2.sentences.length, 1);
  assert.equal(step2.sentences[0], '第二句还在继续输出！');
  const step3 = voiceRenderer.extractSpeakableSentences('第一句已经说完了。第二句还在继续输出！尾句', step2.nextCursor, true);
  assert.deepEqual(step3.sentences, ['尾句']);

  assert.equal(voiceMain.normalizeSpeechLocale('zh-TW'), 'zh-TW');
  assert.equal(voiceMain.normalizeSpeechLocale('en-US'), 'en-US');
  assert.equal(voiceMain.normalizeSpeechLocale(''), 'zh-CN');

  const mgr = voiceMain.createAgentVoiceManager({ platform: 'darwin' });
  const caps = mgr.getCapabilities();
  assert.equal(caps.ttsSupported, true);
  assert.equal(caps.engine, 'macos-speech');

  const cfg = normalizeAgentConfig({ voiceAutoSpeak: true, voiceAutoSend: false, voiceRate: 1.25 });
  assert.equal(cfg.voiceAutoSpeak, true);
  assert.equal(cfg.voiceAutoSend, false);
  assert.equal(cfg.voiceRate, 1.25);
});

test('system voice reliability: starting-to-listening phase gating and macOS helper on-device/async-emit invariants', async () => {
  const voiceRenderer = require('../src/renderer/ai-agent-voice');
  const swiftSrc = fs.readFileSync(path.join(__dirname, '../src/native/panvo_mac_speech.swift'), 'utf8');

  // 1. Swift helper invariants: server-first recognition with bidirectional on-device fallback, async emit queue, 1024-frame tap, first-audio ready
  assert.ok(swiftSrc.includes('requiresOnDeviceRecognition = true'), 'Swift helper must support on-device recognition fallback/flag');
  assert.ok(swiftSrc.includes('didFallbackMode'), 'Swift helper must fall back between server and on-device recognition on failure');
  assert.ok(swiftSrc.includes('emitQueue'), 'Swift helper must emit stdout asynchronously off the CoreAudio real-time thread');
  assert.ok(swiftSrc.includes('bufferSize: 1024'), 'Swift helper must use 1024-frame audio tap buffer');
  assert.ok(swiftSrc.includes('firstAudioMs') && swiftSrc.includes('onDeviceUsed'), 'Swift helper ready event must report firstAudioMs and onDeviceUsed');

  // 2. Renderer controller phase lifecycle: starting -> listening on ready, and accepts early partial during starting
  let voiceListener = null;
  const states = [];
  const partials = [];
  const ctrl = voiceRenderer.createVoiceController({
    api: {
      onAgentVoiceEvent: (cb) => { voiceListener = cb; return () => { voiceListener = null; }; },
      agentVoiceCapabilities: async () => ({ ok: true, sttSupported: true }),
      agentVoiceStart: async () => ({ ok: true, sessionId: 7 }),
      agentVoiceStop: async () => ({ ok: true }),
    },
    getConfig: () => ({ voiceAutoSend: false }),
    onPartialText: (txt) => partials.push(txt),
    onStateChange: (st) => states.push({ mode: st.mode, phase: st.phase }),
  });

  await ctrl.toggleDictation();
  assert.equal(ctrl.getState().mode, 'dictating');
  assert.equal(ctrl.getState().phase, 'starting', 'must stay in starting phase until helper emits ready/audio');

  // Early partial before ready must still be captured and advance phase to listening
  voiceListener({ type: 'partial', sessionId: 7, text: '一二三' });
  assert.equal(ctrl.getState().phase, 'listening');
  assert.deepEqual(partials, ['一二三']);

  await ctrl.stopAll();
  assert.equal(ctrl.getState().phase, 'idle');

  // Ready event transitions starting -> listening cleanly
  await ctrl.toggleDictation();
  assert.equal(ctrl.getState().phase, 'starting');
  voiceListener({ type: 'ready', sessionId: 7 });
  assert.equal(ctrl.getState().phase, 'listening');

  ctrl.destroy();
});

test('system voice settings persistence, standalone section, custom voice selection, and sidebar UX invariants', () => {
  const voiceRenderer = require('../src/renderer/ai-agent-voice');
  const { normalizeAgentConfig, toPublicAgentConfig } = require('../src/main/agent-providers');
  const mainAgentSrc = fs.readFileSync(path.join(__dirname, '../src/main/panvo-agent.js'), 'utf8');
  const settingsSrc = fs.readFileSync(path.join(__dirname, '../src/renderer/ai-agent-settings.js'), 'utf8');
  const sidebarSrc = fs.readFileSync(path.join(__dirname, '../src/renderer/ai-agent-sidebar.js'), 'utf8');

  // 1. agent:save-config IPC handler must persist all voice fields
  const saveBlockMatch = mainAgentSrc.match(/ipcMain\.handle\('agent:save-config'[\s\S]{0,10000}saveRawAgentConfig\(next\);/);
  assert.ok(saveBlockMatch, 'agent:save-config handler must exist');
  for (const field of ['voiceAutoSpeak', 'voiceAutoSend', 'voiceRate', 'voiceName', 'voiceMode', 'voiceLocalModel', 'voiceCloudProvider', 'voiceCloudBaseUrl', 'voiceCloudModel', 'voiceCloudVoiceId']) {
    assert.ok(saveBlockMatch[0].includes(`patch.${field}`), `agent:save-config must persist ${field}`);
  }

  // 2. normalizeAgentConfig & toPublicAgentConfig handle voiceName and clamp voiceRate
  const norm = normalizeAgentConfig({ voiceAutoSpeak: true, voiceAutoSend: false, voiceRate: 2.5, voiceName: 'Tingting' });
  assert.equal(norm.voiceAutoSpeak, true);
  assert.equal(norm.voiceAutoSend, false);
  assert.equal(norm.voiceRate, 1.6);
  assert.equal(norm.voiceName, 'Tingting');
  assert.equal(normalizeAgentConfig({ voiceRate: 0.2 }).voiceRate, 0.7);
  const pub = toPublicAgentConfig(norm);
  assert.equal(pub.voiceName, 'Tingting');
  assert.equal(pub.voiceRate, 1.6);

  // 3. pickSystemVoice honors explicit preferredName (voiceURI or name) and falls back to locale default
  const fakeSynth = {
    getVoices: () => [
      { name: 'Samantha', voiceURI: 'com.apple.voice.compact.en-US.Samantha', lang: 'en-US', localService: true },
      { name: 'Tingting', voiceURI: 'com.apple.voice.compact.zh-CN.Tingting', lang: 'zh-CN', localService: true },
      { name: 'Meijia', voiceURI: 'com.apple.voice.compact.zh-TW.Meijia', lang: 'zh-TW', localService: true },
    ],
  };
  assert.equal(voiceRenderer.pickSystemVoice(fakeSynth, 'zh-CN', 'com.apple.voice.compact.en-US.Samantha')?.name, 'Samantha');
  assert.equal(voiceRenderer.pickSystemVoice(fakeSynth, 'zh-CN', 'Meijia')?.name, 'Meijia');
  assert.equal(voiceRenderer.pickSystemVoice(fakeSynth, 'zh-CN', 'NonExistent')?.name, 'Tingting');

  // 4. Settings UI places voice controls in standalone agent.voiceSection, not inside agent.configBehaviorSection
  const voiceSecIdx = settingsSrc.indexOf("tr('agent.voiceSection')");
  const behaviorSecIdx = settingsSrc.indexOf("tr('agent.configBehaviorSection')");
  const speakCtlIdx = settingsSrc.indexOf('id="ag-cfg-voice-speak"');
  const rateCtlIdx = settingsSrc.indexOf('id="ag-cfg-voice-rate"');
  const nameCtlIdx = settingsSrc.indexOf('id="ag-cfg-voice-name"');
  assert.ok(voiceSecIdx > 0 && behaviorSecIdx > voiceSecIdx, 'standalone voiceSection must appear before configBehaviorSection');
  assert.ok(speakCtlIdx > voiceSecIdx && speakCtlIdx < behaviorSecIdx, 'voiceAutoSpeak must live inside voiceSection');
  assert.ok(nameCtlIdx > voiceSecIdx && nameCtlIdx < behaviorSecIdx, 'voiceName must live inside voiceSection');
  assert.ok(rateCtlIdx > voiceSecIdx && rateCtlIdx < behaviorSecIdx, 'voiceRate must live inside voiceSection');

  // 5. Sidebar voice UX: barge-in forces stop and manual-send mode shows manual listening hint
  assert.ok(sidebarSrc.includes('handleSendOrStop({ forceStop: true })'), 'onBargeIn must force-stop active run');
  assert.ok(sidebarSrc.includes("tr('agent.voiceListeningManual')"), 'sidebar must show manual-send listening hint when voiceAutoSend is false');
});

test('3-scheme voice config: voiceMode normalization, per-provider encrypted voiceCloudKeys isolation, and curated system voices', () => {
  const voiceRenderer = require('../src/renderer/ai-agent-voice');
  const { normalizeAgentConfig, toPublicAgentConfig, encryptApiKey } = require('../src/main/agent-providers');

  const fakeSafeStorage = {
    isEncryptionAvailable: () => true,
    encryptString: (str) => Buffer.from('VENC::' + str, 'utf8'),
    decryptString: (buf) => Buffer.from(buf).toString('utf8').replace(/^VENC::/, ''),
  };

  // 1. voiceMode accepts system / local / cloud and defaults invalid values to system
  assert.equal(normalizeAgentConfig({ voiceMode: 'system' }).voiceMode, 'system');
  assert.equal(normalizeAgentConfig({ voiceMode: 'local' }).voiceMode, 'local');
  assert.equal(normalizeAgentConfig({ voiceMode: 'cloud' }).voiceMode, 'cloud');
  assert.equal(normalizeAgentConfig({ voiceMode: 'bogus' }).voiceMode, 'system');

  // 2. Per-provider voiceCloudKeys isolation and zero secret leakage in toPublicAgentConfig
  const fishKey = encryptApiKey('fish-secret-111122223333', fakeSafeStorage);
  const doubaoKey = encryptApiKey('doubao-secret-444455556666', fakeSafeStorage);
  const cfgFish = normalizeAgentConfig({
    voiceMode: 'cloud',
    voiceCloudProvider: 'fish',
    voiceCloudKeys: {
      fish: { encryptedApiKey: fishKey.encrypted, keyHint: fishKey.keyHint },
      doubao: { encryptedApiKey: doubaoKey.encrypted, keyHint: doubaoKey.keyHint },
    },
  });
  const pubFish = toPublicAgentConfig(cfgFish);
  assert.equal(pubFish.voiceMode, 'cloud');
  assert.equal(pubFish.voiceCloudProvider, 'fish');
  assert.equal(pubFish.hasVoiceCloudKey, true);
  assert.equal(pubFish.voiceCloudKeyHint, fishKey.keyHint);
  assert.equal(pubFish.voiceCloudKeys, undefined);
  assert.ok(!JSON.stringify(pubFish).includes('fish-secret'), 'public config must never leak cloud voice key');

  // Switching to openai (no key saved) must report hasVoiceCloudKey: false without losing fish/doubao keys
  const cfgOpenAi = normalizeAgentConfig({ ...cfgFish, voiceCloudProvider: 'openai' });
  const pubOpenAi = toPublicAgentConfig(cfgOpenAi);
  assert.equal(pubOpenAi.hasVoiceCloudKey, false);
  assert.equal(pubOpenAi.voiceCloudKeyHint, '');
  assert.ok(cfgOpenAi.voiceCloudKeys.doubao.encryptedApiKey.startsWith('enc:v1:'));

  // 3. getCuratedSystemVoices filters macOS novelty voices and ranks natural voices first
  const fakeSynth = {
    getVoices: () => [
      { name: 'Bells', voiceURI: 'com.apple.speech.synthesis.voice.Bells', lang: 'en-US', localService: true },
      { name: 'Bubbles', voiceURI: 'com.apple.speech.synthesis.voice.Bubbles', lang: 'en-US', localService: true },
      { name: 'Zarvox', voiceURI: 'com.apple.speech.synthesis.voice.Zarvox', lang: 'en-US', localService: true },
      { name: 'Whisper', voiceURI: 'com.apple.speech.synthesis.voice.Whisper', lang: 'en-US', localService: true },
      { name: 'Tingting (Enhanced)', voiceURI: 'com.apple.voice.enhanced.zh-CN.Tingting', lang: 'zh-CN', localService: true },
      { name: 'Meijia', voiceURI: 'com.apple.voice.compact.zh-TW.Meijia', lang: 'zh-TW', localService: true },
      { name: 'Samantha (Enhanced)', voiceURI: 'com.apple.voice.enhanced.en-US.Samantha', lang: 'en-US', localService: true },
    ],
  };
  const curated = voiceRenderer.getCuratedSystemVoices(fakeSynth, 'zh-CN');
  const names = curated.map((v) => v.name);
  assert.equal(names.some((n) => /Bells|Bubbles|Zarvox|Whisper/i.test(n)), false, 'novelty voices must be filtered out');
  assert.equal(names[0], 'Tingting (Enhanced)', 'enhanced zh-CN voice should rank first for zh-CN locale');
  assert.ok(names.includes('Meijia'));
  assert.ok(names.includes('Samantha (Enhanced)'));
});

test('agent-voice-tts: Fish Audio, Doubao v3 NDJSON, MiniMax hex, OpenAI requests, secret scrubbing, and Piper runtime catalog', async () => {
  const os = require('node:os');
  const {
    VOICE_CLOUD_PRESETS,
    LOCAL_NEURAL_VOICES,
    getPiperRuntimeAsset,
    buildCloudTtsRequest,
    parseDoubaoStreamChunks,
    synthesizeCloudTts,
    createVoiceTtsManager,
  } = require('../src/main/agent-voice-tts');

  // 1. All 4 cloud presets & 3 local neural voice packs exist
  for (const id of ['fish', 'doubao', 'minimax', 'openai']) {
    assert.ok(VOICE_CLOUD_PRESETS[id], `missing cloud voice preset ${id}`);
  }
  assert.ok(LOCAL_NEURAL_VOICES.some((v) => v.id === 'zh_CN-huayan-medium'));

  // 2. Piper runtime asset resolution per platform/arch
  assert.equal(getPiperRuntimeAsset('darwin', 'arm64').file, 'piper_macos_aarch64.tar.gz');
  assert.equal(getPiperRuntimeAsset('darwin', 'x64').file, 'piper_macos_x64.tar.gz');
  assert.equal(getPiperRuntimeAsset('win32', 'x64').file, 'piper_windows_amd64.zip');

  // 3. Fish Audio request & binary MP3 synthesis
  const fishReq = buildCloudTtsRequest({
    provider: 'fish',
    model: 's3-pro',
    voiceId: 'ref_voice_abc',
    text: '你好，世界',
    rate: 1.2,
    apiKey: 'fish-key-999',
  });
  assert.equal(fishReq.endpoint, 'https://api.fish.audio/v1/tts');
  assert.equal(fishReq.headers.model, 's3-pro');
  assert.equal(fishReq.body.reference_id, 'ref_voice_abc');
  assert.equal(fishReq.body.prosody.speed, 1.2);

  // Fish Audio *-free models must omit prosody.speed (rejected with HTTP 400 by Fish API) and use clientPlaybackRate
  const fishFreeReq = buildCloudTtsRequest({
    provider: 'fish',
    model: 's3-pro-free',
    voiceId: '933563129e564b19a115bedd57b7406a',
    text: '你好，免费模型',
    rate: 1.2,
    apiKey: 'fish-key-999',
  });
  assert.equal(fishFreeReq.headers.model, 's3-pro-free');
  assert.equal(fishFreeReq.body.latency, 'balanced');
  assert.equal(fishFreeReq.body.prosody, undefined);
  assert.equal(fishFreeReq.clientPlaybackRate, 1.2);

  const fishRes = await synthesizeCloudTts({
    provider: 'fish',
    text: '你好',
    apiKey: 'fish-key-999',
    fetchImpl: async () => ({
      ok: true,
      status: 200,
      arrayBuffer: async () => Buffer.from('ID3FAKE_MP3_FISH').buffer.slice(0, 16),
    }),
  });
  assert.equal(fishRes.ok, true);
  assert.equal(fishRes.mimeType, 'audio/mpeg');
  assert.ok(fishRes.audioBase64.length > 0);

  // 4. Doubao v3 HTTP NDJSON base64 chunk concatenation
  const part1 = Buffer.from('DOUBAO_PART_1').toString('base64');
  const part2 = Buffer.from('_PART_2').toString('base64');
  const ndjson = [
    JSON.stringify({ code: 0, message: '', data: part1 }),
    JSON.stringify({ code: 0, message: '', data: part2 }),
    JSON.stringify({ code: 20000000, message: 'OK', data: null }),
  ].join('\n');
  const parsedDoubao = parseDoubaoStreamChunks(ndjson);
  assert.equal(parsedDoubao.ok, true);
  assert.equal(parsedDoubao.buffer.toString('utf8'), 'DOUBAO_PART_1_PART_2');

  const doubaoRes = await synthesizeCloudTts({
    provider: 'doubao',
    model: 'seed-tts-2.0',
    voiceId: 'zh_female_vv_uranus_bigtts',
    text: '测试豆包语音',
    rate: 1.15,
    apiKey: 'doubao-key-888',
    fetchImpl: async (url, init) => {
      assert.equal(url, 'https://openspeech.bytedance.com/api/v3/tts/unidirectional');
      assert.equal(init.headers['X-Api-Key'], 'doubao-key-888');
      assert.equal(init.headers['X-Api-Resource-Id'], 'seed-tts-2.0');
      const body = JSON.parse(init.body);
      assert.equal(body.req_params.audio_params.speech_rate, 15);
      return { ok: true, status: 200, text: async () => ndjson };
    },
  });
  assert.equal(doubaoRes.ok, true);
  assert.equal(Buffer.from(doubaoRes.audioBase64, 'base64').toString('utf8'), 'DOUBAO_PART_1_PART_2');

  // 5. MiniMax t2a_v2 hex audio decode (China mainland default https://api.minimax.cn)
  const hexAudio = Buffer.from('MINIMAX_MP3_BYTES').toString('hex');
  const mmRes = await synthesizeCloudTts({
    provider: 'minimax',
    text: '测试 MiniMax',
    apiKey: 'mm-key-777',
    fetchImpl: async (url) => {
      assert.equal(url, 'https://api.minimax.cn/v1/t2a_v2');
      return { ok: true, status: 200, json: async () => ({ data: { audio: hexAudio }, base_resp: { status_code: 0 } }) };
    },
  });
  assert.equal(mmRes.ok, true);
  assert.equal(Buffer.from(mmRes.audioBase64, 'base64').toString('utf8'), 'MINIMAX_MP3_BYTES');

  // 6. Auth error scrubs secret key cleanly
  const authErr = await synthesizeCloudTts({
    provider: 'openai',
    text: 'hello',
    apiKey: 'sk-voice-secret-leak-check',
    fetchImpl: async () => ({ ok: false, status: 401, text: async () => 'Invalid key sk-voice-secret-leak-check' }),
  });
  assert.equal(authErr.ok, false);
  assert.equal(authErr.errorCode, 'auth');
  assert.equal(authErr.error.includes('sk-voice-secret-leak-check'), false);

  // 7. Local TTS manager status & IPC/UI wiring
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'panvo-voice-tts-'));
  try {
    const ttsMgr = createVoiceTtsManager({ getUserDataDir: () => tmpDir, platform: 'darwin', arch: 'arm64' });
    const status = ttsMgr.getLocalStatus();
    assert.equal(status.ok, true);
    assert.equal(status.supported, true);
    assert.equal(status.runtimeInstalled, false);
    assert.equal(status.voices.every((v) => v.ready === false), true);
  } finally {
    try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch {}
  }

  const preloadSrc = fs.readFileSync(path.join(__dirname, '../src/preload.js'), 'utf8');
  const settingsSrc = fs.readFileSync(path.join(__dirname, '../src/renderer/ai-agent-settings.js'), 'utf8');
  const indexHtml = fs.readFileSync(path.join(__dirname, '../src/index.html'), 'utf8');
  const coreSrc = fs.readFileSync(path.join(__dirname, '../src/renderer/core.js'), 'utf8');
  for (const fn of ['agentVoiceCloudRefresh', 'agentVoiceClearCloudKey', 'agentVoiceLocalStatus', 'agentVoiceLocalInstall', 'agentVoiceLocalDelete', 'agentVoiceSynthesize', 'onAgentVoiceDownloadProgress']) {
    assert.ok(preloadSrc.includes(fn), `preload.js must expose ${fn}`);
  }
  assert.ok(indexHtml.includes('renderer/ai-agent-voice.js') || coreSrc.includes('renderer/ai-agent-voice.js'), 'index.html or core.js lazy settings loader must load ai-agent-voice.js so settings voice preview works');
  assert.ok(settingsSrc.includes('id="ag-cfg-voice-mode"'), 'settings must render 3-scheme voiceMode selector');
  assert.ok(settingsSrc.includes('id="ag-cfg-voice-local-install"'), 'settings must render local neural voice download/install button');
  assert.ok(settingsSrc.includes('id="ag-cfg-voice-cloud-provider"'), 'settings must render cloud voice provider selector');
  assert.ok(settingsSrc.includes('id="ag-cfg-voice-cloud-refresh"'), 'settings must render cloud voice catalog refresh button');
  assert.equal(settingsSrc.includes('id="ag-cfg-savekey"'), false, 'LLM API Key row must use single-step input pill without redundant Save button');
  assert.equal(settingsSrc.includes('id="ag-cfg-voice-cloud-savekey"'), false, 'Voice API Key row must use single-step input pill without redundant Save button');
});

test('agent-voice-tts 3.0 & hot-update: Doubao 3.0/2.0 auto-routing, MiniMax base_resp & live get_voice, Fish/OpenAI live refresh, and remote catalog cache', async () => {
  const os = require('node:os');
  const {
    DOUBAO_TTS3_BASE_URL,
    DOUBAO_LEGACY_BASE_URL,
    isDoubaoTts3Model,
    buildCloudTtsRequest,
    parseDoubaoStreamChunks,
    synthesizeCloudTts,
    fetchCloudProviderLiveCatalog,
    createVoiceTtsManager,
  } = require('../src/main/agent-voice-tts');

  // 1. Doubao 3.0 model detection & automatic host routing (even when stale 2.0 host is passed)
  assert.equal(isDoubaoTts3Model('doubao-seed-tts-3.0'), true);
  assert.equal(isDoubaoTts3Model('seed-tts-3.0'), true);
  assert.equal(isDoubaoTts3Model('seed-tts-2.0'), false);

  const v3Req = buildCloudTtsRequest({
    provider: 'doubao',
    baseUrl: DOUBAO_LEGACY_BASE_URL,
    model: 'seed-tts-3.0',
    voiceId: 'multi_female_tuanzi_v3_uranus_bigtts',
    text: '豆包三点零测试',
    rate: 1.1,
    apiKey: 'db3-key-123',
  });
  assert.equal(
    v3Req.endpoint,
    `${DOUBAO_TTS3_BASE_URL}/api/v3/text-to-speech/multi_female_tuanzi_v3_uranus_bigtts/streaming`
  );
  assert.equal(v3Req.headers['X-Api-Key'], 'db3-key-123');
  assert.ok(v3Req.headers['X-Request-Id'], 'Doubao 3.0 must include X-Request-Id');
  assert.equal(v3Req.body.model_id, 'doubao-seed-tts-3.0');
  assert.equal(v3Req.body.voice_settings.speed, 1.1);

  // Reverse routing: legacy 2.0 model automatically routes back to openspeech host if 3.0 host was stored
  const v2Req = buildCloudTtsRequest({
    provider: 'doubao',
    baseUrl: DOUBAO_TTS3_BASE_URL,
    model: 'seed-tts-2.0',
    voiceId: 'zh_female_vv_uranus_bigtts',
    text: '豆包二点零兼容',
    rate: 1.0,
    apiKey: 'db2-key-456',
  });
  assert.equal(v2Req.endpoint, `${DOUBAO_LEGACY_BASE_URL}/api/v3/tts/unidirectional`);
  assert.equal(v2Req.headers['X-Api-Resource-Id'], 'seed-tts-2.0');

  // 2. Doubao 3.0 JSONL parsing (`audio` field & `type: error`)
  const v3Part1 = Buffer.from('V3_AUDIO_').toString('base64');
  const v3Part2 = Buffer.from('CHUNK_2').toString('base64');
  const v3Parsed = parseDoubaoStreamChunks([
    JSON.stringify({ type: 'audio', audio: v3Part1 }),
    JSON.stringify({ type: 'audio', audio: v3Part2 }),
    JSON.stringify({ type: 'done' }),
  ].join('\n'));
  assert.equal(v3Parsed.ok, true);
  assert.equal(v3Parsed.buffer.toString('utf8'), 'V3_AUDIO_CHUNK_2');

  const v3ErrParsed = parseDoubaoStreamChunks(JSON.stringify({ type: 'error', error: { message: 'voice not authorized' } }));
  assert.equal(v3ErrParsed.ok, false);
  assert.ok(v3ErrParsed.error.includes('voice not authorized'));

  // 3. MiniMax HTTP 200 with non-zero base_resp.status_code surfaces structured error
  const mmErr = await synthesizeCloudTts({
    provider: 'minimax',
    text: '测试报错',
    apiKey: 'mm-secret-key',
    fetchImpl: async () => ({
      ok: true,
      status: 200,
      json: async () => ({ base_resp: { status_code: 1004, status_msg: 'invalid api key mm-secret-key' } }),
    }),
  });
  assert.equal(mmErr.ok, false);
  assert.ok(mmErr.error.includes('[1004]'));
  assert.equal(mmErr.error.includes('mm-secret-key'), false);

  // 4. MiniMax live /v1/get_voice listing
  const mmLive = await fetchCloudProviderLiveCatalog({
    provider: 'minimax',
    baseUrl: 'https://api.minimax.cn',
    apiKey: 'mm-live-key',
    fetchImpl: async (url, init) => {
      assert.equal(url, 'https://api.minimax.cn/v1/get_voice');
      assert.equal(init.method, 'POST');
      assert.deepEqual(JSON.parse(init.body), { voice_type: 'all' });
      return {
        ok: true,
        status: 200,
        json: async () => ({
          base_resp: { status_code: 0 },
          voice_cloning: [{ voice_id: 'my_clone_1', voice_name: '我的复刻音色' }],
          system_voice: [{ voice_id: 'female-shaonv', voice_name: '少女' }],
        }),
      };
    },
  });
  assert.equal(mmLive.ok, true);
  assert.equal(mmLive.source, 'live');
  assert.equal(mmLive.voices.length, 2);
  assert.equal(mmLive.voices[0].id, 'my_clone_1');
  assert.ok(mmLive.voices[0].label.includes('复刻'));

  // 5. Fish & OpenAI live refresh
  const fishLive = await fetchCloudProviderLiveCatalog({
    provider: 'fish',
    apiKey: 'fish-live-key',
    fetchImpl: async (url) => {
      assert.ok(url.endsWith('/model?self=true&page_size=50'));
      return { ok: true, status: 200, json: async () => ({ items: [{ _id: 'f_123', title: '播音腔' }] }) };
    },
  });
  assert.equal(fishLive.ok, true);
  assert.equal(fishLive.voices[0].id, 'f_123');

  const oaLive = await fetchCloudProviderLiveCatalog({
    provider: 'openai',
    apiKey: 'sk-oa-live',
    fetchImpl: async (url) => {
      assert.ok(url.endsWith('/models'));
      return { ok: true, status: 200, json: async () => ({ data: [{ id: 'gpt-4o-mini-tts' }, { id: 'gpt-4o' }, { id: 'tts-1-hd' }] }) };
    },
  });
  assert.equal(oaLive.ok, true);
  assert.deepEqual(oaLive.models, ['gpt-4o-mini-tts', 'tts-1-hd']);

  // 6. Remote tts-catalog.json hot-update + local disk cache & 24h TTL
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'panvo-tts-cat-'));
  let fetchCalls = 0;
  try {
    const mgr = createVoiceTtsManager({
      getUserDataDir: () => tmpDir,
      remoteCatalogUrl: 'https://example.test/tts-catalog.json',
      fetchImpl: async (url) => {
        if (url === 'https://example.test/tts-catalog.json') {
          fetchCalls += 1;
          return {
            ok: true,
            status: 200,
            json: async () => ({
              schemaVersion: 1,
              updatedAt: '2026-12-26',
              providers: {
                doubao: {
                  models: ['doubao-seed-tts-3.5', 'doubao-seed-tts-3.0'],
                  defaultModel: 'doubao-seed-tts-3.5',
                },
              },
            }),
          };
        }
        return { ok: false, status: 404, text: async () => 'not found' };
      },
    });
    const r1 = await mgr.refreshRemoteCatalog({ force: false });
    assert.equal(r1.ok, true);
    assert.equal(r1.updated, true);
    assert.equal(mgr.getCloudPreset('doubao').defaultModel, 'doubao-seed-tts-3.5');
    // Second non-forced call hits 24h TTL cache without refetching
    const r2 = await mgr.refreshRemoteCatalog({ force: false });
    assert.equal(r2.cached, true);
    assert.equal(fetchCalls, 1);
  } finally {
    try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch {}
  }
});

test('MiniMax LLM provider, one-click unified-key voice enablement, and API Key modal clear UX', () => {
  const { enableVoiceFromLlmConfig } = require('../src/main/panvo-agent');
  const { VOICE_CLOUD_PRESETS } = require('../src/main/agent-voice-tts');

  // 1. MiniMax LLM preset & voiceCloudProvider capability mapping
  assert.ok(PROVIDER_PRESETS.minimax, 'MiniMax LLM preset must exist');
  assert.equal(PROVIDER_PRESETS.minimax.baseUrl, 'https://api.minimax.cn/v1');
  assert.equal(PROVIDER_PRESETS.minimax.defaultModel, 'MiniMax-M4');
  assert.equal(PROVIDER_PRESETS.minimax.voiceCloudProvider, 'minimax');
  assert.equal(PROVIDER_PRESETS.openai.voiceCloudProvider, 'openai');
  assert.equal(PROVIDER_PRESETS.deepseek.voiceCloudProvider, undefined);

  // 2. enableVoiceFromLlmConfig reuses encrypted LLM key without plaintext exposure
  const getVoicePreset = (id) => VOICE_CLOUD_PRESETS[id] || VOICE_CLOUD_PRESETS.minimax;
  const enabledRes = enableVoiceFromLlmConfig({
    provider: 'minimax',
    encryptedApiKey: 'enc:v1:FAKE_MINIMAX_CIPHER',
    keyHint: 'sk-a***OCGQ',
    providerKeys: {
      minimax: { encryptedApiKey: 'enc:v1:FAKE_MINIMAX_CIPHER', keyHint: 'sk-a***OCGQ' },
    },
    voiceMode: 'system',
    voiceAutoSpeak: false,
  }, getVoicePreset);
  assert.equal(enabledRes.ok, true);
  assert.equal(enabledRes.voiceCloudProvider, 'minimax');
  assert.equal(enabledRes.nextConfig.voiceMode, 'cloud');
  assert.equal(enabledRes.nextConfig.voiceAutoSpeak, true);
  assert.equal(enabledRes.nextConfig.voiceCloudProvider, 'minimax');
  assert.equal(enabledRes.nextConfig.voiceCloudKeys.minimax.encryptedApiKey, 'enc:v1:FAKE_MINIMAX_CIPHER');
  assert.equal(enabledRes.nextConfig.voiceCloudKeys.minimax.keyHint, 'sk-a***OCGQ');

  // Rejects unsupported LLM provider (deepseek) and missing API key
  const unsupportedRes = enableVoiceFromLlmConfig({
    provider: 'deepseek',
    encryptedApiKey: 'enc:v1:DS',
    keyHint: 'sk-d***1234',
  }, getVoicePreset);
  assert.equal(unsupportedRes.ok, false);
  assert.equal(unsupportedRes.errorCode, 'unsupported_voice_provider');

  const missingKeyRes = enableVoiceFromLlmConfig({
    provider: 'minimax',
    encryptedApiKey: '',
    providerKeys: {},
  }, getVoicePreset);
  assert.equal(missingKeyRes.ok, false);
  assert.equal(missingKeyRes.errorCode, 'missing_key');

  // 3. Preload, settings one-click voice wiring & API Key modal clear UX
  const preloadSrc = fs.readFileSync(path.join(__dirname, '../src/preload.js'), 'utf8');
  const agentSettingsSrc = fs.readFileSync(path.join(__dirname, '../src/renderer/ai-agent-settings.js'), 'utf8');
  const settingsViewSrc = fs.readFileSync(path.join(__dirname, '../src/renderer/settings-view.js'), 'utf8');

  assert.ok(preloadSrc.includes('agentVoiceEnableFromLlm'), 'preload must expose agentVoiceEnableFromLlm');
  assert.ok(agentSettingsSrc.includes('id="ag-cfg-voice-quick-row"'), 'settings must render one-click voice enable row');
  assert.ok(agentSettingsSrc.includes('id="ag-cfg-voice-quick-btn"'), 'settings must render one-click voice enable button');
  assert.ok(settingsViewSrc.includes('class="btn danger" id="set-sheet-clear"'), 'modal clear button must use red danger style');
  assert.ok(settingsViewSrc.includes("t('agent.apiKeyStatusUnset')"), 'modal clear must update password subtitle to unset');
  assert.ok(settingsViewSrc.includes("t('settings.actions.inputClearedPendingSave')"), 'modal clear must show bottom system toast');
});

test('real-time voice call: warm keep-alive STT reuse, instant mute/barge-in, phone-call UI, and minimized orb live waveform', async () => {
  const os = require('node:os');
  const voiceMain = require('../src/main/agent-voice');
  const voiceRenderer = require('../src/renderer/ai-agent-voice');

  // 1. Warm keep-alive helper reuse in agent-voice.js (pause -> listen returns warm:true without respawning)
  const { spawn } = require('node:child_process');
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'panvo-warm-stt-'));
  const fakeScript = path.join(tmpDir, 'fake_mac_speech.js');
  fs.writeFileSync(fakeScript, [
    'const rl = require("node:readline").createInterface({ input: process.stdin });',
    'const emit = (o) => process.stdout.write(JSON.stringify(o) + "\\n");',
    'emit({ type: "ready", locale: "zh-CN", firstAudioMs: 5, warm: false });',
    'rl.on("line", (line) => {',
    '  const cmd = String(line || "").trim();',
    '  if (cmd === "pause") emit({ type: "paused" });',
    '  else if (cmd === "listen") emit({ type: "ready", locale: "zh-CN", firstAudioMs: 0, warm: true });',
    '  else if (cmd === "quit") process.exit(0);',
    '});',
  ].join('\n'), 'utf8');

  try {
    const events = [];
    const waiters = [];
    const waitForEvent = (pred, timeoutMs = 5000) => {
      const hit = events.find(pred);
      if (hit) return Promise.resolve(hit);
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('Timed out waiting for voice event')), timeoutMs);
        waiters.push({ pred, resolve: (ev) => { clearTimeout(timer); resolve(ev); } });
      });
    };
    const mgr = voiceMain.createAgentVoiceManager({
      platform: 'darwin',
      helperPath: fakeScript,
      spawnImpl: (_bin, args, opts) => spawn(process.execPath, [fakeScript, ...args], opts),
      emitEvent: (ev) => {
        events.push(ev);
        for (let i = waiters.length - 1; i >= 0; i -= 1) {
          if (waiters[i].pred(ev)) {
            const w = waiters.splice(i, 1)[0];
            w.resolve(ev);
          }
        }
      },
    });

    const s1 = await mgr.start({ locale: 'zh-CN', keepAlive: true });
    assert.equal(s1.ok, true);
    assert.equal(s1.warm, false);
    await waitForEvent((e) => e.type === 'ready' && e.sessionId === s1.sessionId);

    const p1 = mgr.pause();
    assert.equal(p1.ok, true);
    assert.equal(p1.paused, true);
    await waitForEvent((e) => e.type === 'paused');

    const tWarm0 = Date.now();
    const s2 = await mgr.start({ locale: 'zh-CN', keepAlive: true });
    assert.equal(s2.ok, true);
    assert.equal(s2.warm, true, 'keep-alive start after pause must reuse warm process');
    assert.ok(Date.now() - tWarm0 < 100, 'warm resume must complete immediately');
    assert.equal(s2.sessionId, s1.sessionId + 1);

    const warmReady = await waitForEvent((e) => e.type === 'ready' && e.warm === true && e.sessionId === s2.sessionId);
    assert.equal(warmReady.warm, true);

    mgr.stop();
    await waitForEvent((e) => e.type === 'stopped');
    assert.equal(mgr.isActive(), false);
  } finally {
    try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch {}
  }

  // 2. Renderer controller: call mode uses keepAlive + pause, instant warm resume, toggleMute, and interruptNow
  let voiceListener = null;
  let startCount = 0;
  let pauseCount = 0;
  let bargeInCount = 0;
  const ctrl = voiceRenderer.createVoiceController({
    api: {
      onAgentVoiceEvent: (cb) => { voiceListener = cb; return () => { voiceListener = null; }; },
      agentVoiceCapabilities: async () => ({ ok: true, sttSupported: true }),
      agentVoiceStart: async (opts) => {
        startCount += 1;
        assert.equal(opts.keepAlive, true, 'call mode must request keepAlive');
        return { ok: true, sessionId: startCount, warm: startCount > 1 };
      },
      agentVoicePause: async () => {
        pauseCount += 1;
        return { ok: true, paused: true };
      },
      agentVoiceStop: async () => ({ ok: true }),
    },
    getConfig: () => ({ voiceAutoSend: true, voiceAutoSpeak: true }),
    onBargeIn: () => { bargeInCount += 1; },
  });

  await ctrl.toggleCall();
  assert.equal(ctrl.getState().mode, 'call');
  assert.equal(ctrl.getState().phase, 'starting');
  voiceListener({ type: 'ready', sessionId: 1 });
  assert.equal(ctrl.getState().phase, 'listening');

  // Toggle mute pauses warm helper without ending call
  await ctrl.toggleMute();
  assert.equal(ctrl.getState().muted, true);
  assert.equal(ctrl.getState().mode, 'call');
  assert.equal(pauseCount, 1);

  // Unmute resumes warmly -> immediately listening without waiting for starting phase
  await ctrl.toggleMute();
  assert.equal(ctrl.getState().muted, false);
  assert.equal(ctrl.getState().phase, 'listening');
  assert.equal(startCount, 2);

  // Explicit interruptNow triggers onBargeIn and resumes listening warmly
  ctrl.beginStreamingSpeech();
  assert.equal(ctrl.getState().phase, 'thinking');
  assert.equal(ctrl.interruptNow(), true);
  await new Promise((r) => setTimeout(r, 15));
  assert.equal(bargeInCount, 1);
  assert.equal(ctrl.getState().phase, 'listening');
  assert.equal(startCount, 3);

  await ctrl.stopAll();
  ctrl.destroy();

  // 3. Phone-call UI, minimized orb waveform, and minimize-retention wiring
  const sidebarSrc = fs.readFileSync(path.join(__dirname, '../src/renderer/ai-agent-sidebar.js'), 'utf8');
  const polishCss = fs.readFileSync(path.join(__dirname, '../src/styles/ai-agent-polish.css'), 'utf8');
  const orbHtml = fs.readFileSync(path.join(__dirname, '../src/agent-orb.html'), 'utf8');
  const orbMain = fs.readFileSync(path.join(__dirname, '../src/main/agent-orb.js'), 'utf8');
  const preloadSrc = fs.readFileSync(path.join(__dirname, '../src/preload.js'), 'utf8');
  const swiftSrc = fs.readFileSync(path.join(__dirname, '../src/native/panvo_mac_speech.swift'), 'utf8');

  assert.ok(swiftSrc.includes('--keep-alive') && swiftSrc.includes('cmd == "pause"') && swiftSrc.includes('cmd == "listen"'), 'Swift helper must support --keep-alive stdin loop');
  assert.ok(preloadSrc.includes('agentVoicePause'), 'preload must expose agentVoicePause');
  assert.ok(sidebarSrc.includes('id="ag-call-screen"') && sidebarSrc.includes('id="ag-call-hangup-btn"') && sidebarSrc.includes('id="ag-call-mute-btn"') && sidebarSrc.includes('id="ag-call-interrupt-btn"'), 'sidebar must render phone-call screen and controls');
  assert.ok(sidebarSrc.includes("vst.mode === 'dictating'") && sidebarSrc.includes('syncOrbVoiceState(true)'), 'minimizing panel must stop only dictation and keep call alive with orb waveform sync');
  assert.ok(polishCss.includes('#ai-agent-sidebar.in-call .ag-call-screen'), 'polish CSS must switch sidebar into phone-call view when in-call');
  assert.ok(orbHtml.includes('id="orb-wave"') && orbHtml.includes('updateVoiceWave'), 'agent-orb.html must render real-time voice waveform in minimized orb');
  assert.ok(orbMain.includes('id="orb-wave"') && orbMain.includes('voiceCall'), 'agent-orb.js must sync voiceCall state and fallback orb waveform');
});

test('AI window UI cleanup, call-to-chat toggle, cross-conversation tools, auto-memory policy, and keyboard-noise barge-in filter', async () => {
  const {
    INTERNAL_AGENT_TOOLS,
    SYSTEM_PROMPT,
    containsSensitiveSecret,
    applyMemoryUpdate,
    listConversationsFromSessions,
    searchConversationsInSessions,
    readConversationFromSessions,
  } = require('../src/main/panvo-agent');
  const voiceRenderer = require('../src/renderer/ai-agent-voice');

  // 1. Traffic lights removed & call-screen button toggles text panel
  const sidebarSrc = fs.readFileSync(path.join(__dirname, '../src/renderer/ai-agent-sidebar.js'), 'utf8');
  const sidebarCss = fs.readFileSync(path.join(__dirname, '../src/styles/ai-agent-sidebar.css'), 'utf8');
  const compSrc = fs.readFileSync(path.join(__dirname, '../src/renderer/ai-agent-components.js'), 'utf8');
  assert.equal(sidebarSrc.includes('ag-lights'), false, 'AI window must not render traffic-light buttons');
  assert.equal(sidebarSrc.includes('ag-tl-close'), false, 'AI window must not bind traffic-light close button');
  assert.ok(sidebarCss.includes('height:14px;padding:0;flex:none;cursor:grab;user-select:none;'), '.ag-head must remain a slim drag bar');
  assert.ok(sidebarSrc.includes('callShowChat') && sidebarSrc.includes('id="ag-voice-call-back"'), 'call screen must support toggling text panel and returning to call');
  assert.ok(sidebarSrc.includes("tr('agent.voiceCallShowChat')") && sidebarSrc.includes("U.uiIcon('chat')"), 'call top-right button must show text panel icon/label');
  assert.ok(compSrc.includes("agent.toolSearchedConversations") && compSrc.includes("agent.toolUpdatedMemory"), 'step formatter must label conversation and memory tools');

  // 2. Cross-conversation tools & helpers
  const toolNames = new Set(INTERNAL_AGENT_TOOLS.map((t) => t.function.name));
  for (const name of ['agent_list_conversations', 'agent_search_conversations', 'agent_read_conversation', 'agent_get_memory', 'agent_update_memory']) {
    assert.ok(toolNames.has(name), `INTERNAL_AGENT_TOOLS must include ${name}`);
  }
  assert.ok(SYSTEM_PROMPT.includes('agent_search_conversations') && SYSTEM_PROMPT.includes('agent_update_memory'));

  const sampleSessions = [
    {
      id: 's_old',
      title: 'MiniMax 语音配置',
      createdAt: 1000,
      updatedAt: 2000,
      messages: [
        { role: 'user', content: '帮我配置 MiniMax 语音接口', ts: 1100 },
        { role: 'assistant', content: '已经切换到 https://api.minimax.cn', ts: 1200 },
      ],
    },
    {
      id: 's_new',
      title: '质量体系复盘',
      createdAt: 3000,
      updatedAt: 5000,
      messages: [
        { role: 'user', content: '整理本周 IATF16949 审核问题清单', ts: 3100 },
      ],
    },
  ];
  const listed = listConversationsFromSessions(sampleSessions, { limit: 5 });
  assert.equal(listed.length, 2);
  assert.equal(listed[0].id, 's_new', 'conversations must be sorted by updatedAt descending');
  const hits = searchConversationsInSessions(sampleSessions, 'MiniMax 语音');
  assert.equal(hits.length, 1);
  assert.equal(hits[0].sessionId, 's_old');
  const readBack = readConversationFromSessions(sampleSessions, 's_old', { maxMessages: 10 });
  assert.equal(readBack.messages.length, 2);
  assert.equal(readConversationFromSessions(sampleSessions, 'nonexistent'), null);

  // 3. Auto-memory secret guard, append/dedup, replace, and orchestrator policy injection
  assert.equal(containsSensitiveSecret('My key is sk-abcdef1234567890123456'), true);
  assert.equal(containsSensitiveSecret('api_key=my_super_secret_token_99'), true);
  assert.equal(containsSensitiveSecret('## 用户偏好\n- 回复尽量简洁，优先中文'), false);

  const memBlocked = applyMemoryUpdate('', 'API Key: sk-1234567890abcdef1234', 'append');
  assert.equal(memBlocked.ok, false);
  const memAppended = applyMemoryUpdate('## 用户偏好\n- 优先中文', '## 用户偏好\n- 优先中文\n- 不主动推送 GitHub', 'append');
  assert.equal(memAppended.ok, true);
  assert.equal((memAppended.content.match(/优先中文/g) || []).length, 1, 'append mode must deduplicate identical lines');
  assert.ok(memAppended.content.includes('不主动推送 GitHub'));
  const memReplaced = applyMemoryUpdate('old', '## 项目与背景\n- 正在开发 Panvo 浏览器', 'replace');
  assert.equal(memReplaced.ok, true);
  assert.equal(memReplaced.content, '## 项目与背景\n- 正在开发 Panvo 浏览器');

  let sysPromptEnabled = '';
  const orchMemOn = createAgentOrchestrator({
    getConfig: () => ({ provider: 'deepseek', model: 'deepseek-chat', memoryEnabled: true }),
    getApiKey: () => 'sk-mem-on-1234',
    getToolDefinitions: () => [],
    callMcpTool: async () => ({}),
    callInternalTool: async () => ({ ok: true }),
    streamImpl: async ({ messages }) => {
      sysPromptEnabled = messages[0].content;
      return { content: 'ok', toolCalls: [] };
    },
  });
  await orchMemOn.runTurn({ sessionId: 's_mem', runId: 'r_mem_on', userMessage: 'hi' });
  assert.ok(sysPromptEnabled.includes('[Auto Memory Policy]'), 'enabled memory must inject Auto Memory Policy');

  let sysPromptDisabled = '';
  const orchMemOff = createAgentOrchestrator({
    getConfig: () => ({ provider: 'deepseek', model: 'deepseek-chat', memoryEnabled: false }),
    getApiKey: () => 'sk-mem-off-1234',
    getToolDefinitions: () => [],
    callMcpTool: async () => ({}),
    callInternalTool: async () => ({ ok: true }),
    streamImpl: async ({ messages }) => {
      sysPromptDisabled = messages[0].content;
      return { content: 'ok', toolCalls: [] };
    },
  });
  await orchMemOff.runTurn({ sessionId: 's_mem2', runId: 'r_mem_off', userMessage: 'hi' });
  assert.equal(sysPromptDisabled.includes('[Auto Memory Policy]'), false, 'disabled memory must not inject Auto Memory Policy');

  // 4. Keyboard-noise & ambient-noise barge-in classifier
  const voiceSrc = fs.readFileSync(path.join(__dirname, '../src/renderer/ai-agent-voice.js'), 'utf8');
  assert.ok(voiceSrc.includes('autoGainControl: false'), 'barge-in monitor must disable autoGainControl');
  assert.ok(voiceSrc.includes('BARGE_IN_MIN_FRAMES = 7') && voiceSrc.includes('BARGE_IN_ARM_DELAY_MS = 400'));

  // 4a. Quiet room noise (low RMS) -> rejected
  const quietBuf = new Float32Array(1024).fill(0.02);
  assert.equal(voiceRenderer.classifyBargeInFrame(quietBuf).isSpeech, false);

  // 4b. Sharp mechanical keyboard click (high crest factor) -> rejected
  const clickBuf = new Float32Array(1024).fill(0.005);
  for (let i = 0; i < 12; i++) clickBuf[100 + i] = 0.95; // sharp spike -> rms ~0.10, crest > 9
  const clickRes = voiceRenderer.classifyBargeInFrame(clickBuf);
  assert.equal(clickRes.isSpeech, false, 'impulsive keyboard spike must be rejected by crest factor');

  // 4c. Broadband high-frequency keyboard clatter / hiss -> rejected by spectral band ratio
  const steadyBuf = new Float32Array(1024);
  for (let i = 0; i < steadyBuf.length; i++) steadyBuf[i] = 0.2 * Math.sin((2 * Math.PI * i) / 32);
  const highFreqDb = new Float32Array(512).fill(-90);
  // 48000 Hz -> nyquist 24000 Hz -> binHz = 46.875 Hz; 4000-7000 Hz is bins 86..149
  for (let i = 86; i <= 149; i++) highFreqDb[i] = -20;
  const clatterRes = voiceRenderer.classifyBargeInFrame(steadyBuf, highFreqDb, 48000);
  assert.equal(clatterRes.isSpeech, false, 'high-frequency clatter must be rejected by speech-band ratio');

  // 4d. Sustained human voice (energy concentrated in 300-3000 Hz, normal crest factor) -> accepted
  const voiceFreqDb = new Float32Array(512).fill(-90);
  // 400-2000 Hz is bins 9..42
  for (let i = 9; i <= 42; i++) voiceFreqDb[i] = -18;
  const speechRes = voiceRenderer.classifyBargeInFrame(steadyBuf, voiceFreqDb, 48000);
  assert.equal(speechRes.isSpeech, true, 'sustained voice-band speech must be accepted for barge-in');
});

test('AI mini-window scrolling unblocked & STT listening sensitivity restored', () => {
  const hudSrc = fs.readFileSync(path.join(__dirname, '../src/main/muse-hud.js'), 'utf8');
  const voiceSrc = fs.readFileSync(path.join(__dirname, '../src/renderer/ai-agent-voice.js'), 'utf8');
  const swiftSrc = fs.readFileSync(path.join(__dirname, '../src/native/panvo_mac_speech.swift'), 'utf8');

  // 1. AI PiP window must hide scrollbars without forcing overflow:hidden!important (which breaks both AI & user scrolling)
  assert.equal(hudSrc.includes('overflow:hidden!important'), false, 'muse-hud.js must not inject overflow:hidden!important in PiP scrollLockCss');
  assert.ok(hudSrc.includes('window.__panvoAiPipBlockWheel = false;'), 'muse-hud.js must not blanket-block wheel events');
  assert.equal(hudSrc.includes("shield.addEventListener('wheel'"), false, 'HUD shadow shield must allow wheel events through');

  // 2. Normal listening VAD threshold stays sensitive (0.024) while barge-in remains strict (0.085)
  assert.ok(voiceSrc.includes('const SPEECH_RMS_THRESHOLD = 0.024;'), 'listening VAD threshold must stay sensitive for softer speech');
  assert.ok(voiceSrc.includes('const BARGE_IN_RMS_THRESHOLD = 0.085;'), 'barge-in threshold must stay strict against keyboard noise');

  // 3. macOS Speech helper defaults to server recognition (preferOnDeviceArg = false) with --on-device override
  assert.ok(swiftSrc.includes('var preferOnDeviceArg = false'), 'Swift helper should prefer server recognition by default for accuracy');
  assert.ok(swiftSrc.includes('args.contains("--on-device")'), 'Swift helper must support --on-device override');
});

test('Windows cloud STT reuse: resolveCloudSttTarget, OpenAI/Fish transcribeCloudStt, and wiring', async () => {
  const { resolveCloudSttTarget, transcribeCloudStt } = require('../src/main/agent-voice-tts');
  const preloadSrc = fs.readFileSync(path.join(__dirname, '../src/preload.js'), 'utf8');
  const mainAgentSrc = fs.readFileSync(path.join(__dirname, '../src/main/panvo-agent.js'), 'utf8');
  const voiceSrc = fs.readFileSync(path.join(__dirname, '../src/renderer/ai-agent-voice.js'), 'utf8');

  const fakeDecrypt = (enc) => String(enc || '').replace(/^ENC:/, '');

  // 1. Reuses configured voiceCloudProvider key (OpenAI)
  const t1 = resolveCloudSttTarget({
    voiceCloudProvider: 'openai',
    voiceCloudBaseUrl: 'https://api.openai.com/v1',
    voiceCloudKeys: { openai: { encryptedApiKey: 'ENC:sk-voice-oa-111' } },
  }, fakeDecrypt);
  assert.equal(t1.ok, true);
  assert.equal(t1.provider, 'openai');
  assert.equal(t1.apiKey, 'sk-voice-oa-111');

  // 2. Uses MiniMax when voiceCloudProvider is minimax and key is configured; falls back to LLM OpenAI key when active voice key is empty
  const t2 = resolveCloudSttTarget({
    provider: 'openai',
    baseUrl: 'https://proxy.example.com/v1',
    encryptedApiKey: 'ENC:sk-llm-oa-222',
    voiceCloudProvider: 'minimax',
    voiceCloudKeys: { minimax: { encryptedApiKey: 'ENC:mm-key' } },
  }, fakeDecrypt);
  assert.equal(t2.ok, true);
  assert.equal(t2.provider, 'minimax');
  assert.equal(t2.apiKey, 'mm-key');

  const t2Fallback = resolveCloudSttTarget({
    provider: 'openai',
    baseUrl: 'https://proxy.example.com/v1',
    encryptedApiKey: 'ENC:sk-llm-oa-222',
    voiceCloudProvider: 'minimax',
    voiceCloudKeys: {},
  }, fakeDecrypt);
  assert.equal(t2Fallback.ok, true);
  assert.equal(t2Fallback.provider, 'openai');
  assert.equal(t2Fallback.baseUrl, 'https://proxy.example.com/v1');
  assert.equal(t2Fallback.apiKey, 'sk-llm-oa-222');

  // 3. Falls back to Fish Audio voice key when no OpenAI key exists
  const t3 = resolveCloudSttTarget({
    provider: 'deepseek',
    voiceCloudProvider: 'minimax',
    voiceCloudKeys: { fish: { encryptedApiKey: 'ENC:fish-stt-333' } },
  }, fakeDecrypt);
  assert.equal(t3.ok, true);
  assert.equal(t3.provider, 'fish');
  assert.equal(t3.apiKey, 'fish-stt-333');

  // 4. Reports no_stt_key cleanly when neither OpenAI nor Fish key exists
  const t4 = resolveCloudSttTarget({ provider: 'deepseek', voiceCloudProvider: 'minimax', voiceCloudKeys: {} }, fakeDecrypt);
  assert.equal(t4.ok, false);
  assert.equal(t4.errorCode, 'no_stt_key');

  // 5. OpenAI /audio/transcriptions request
  const oaRes = await transcribeCloudStt({
    provider: 'openai',
    baseUrl: 'https://api.openai.com/v1',
    audioBase64: Buffer.from('FAKE_WEBM_DATA').toString('base64'),
    mimeType: 'audio/webm',
    locale: 'zh-CN',
    apiKey: 'sk-stt-test-123',
    fetchImpl: async (url, init) => {
      assert.equal(url, 'https://api.openai.com/v1/audio/transcriptions');
      assert.equal(init.method, 'POST');
      assert.equal(init.headers.Authorization, 'Bearer sk-stt-test-123');
      assert.ok(init.body instanceof FormData);
      assert.equal(init.body.get('model'), 'whisper-1');
      assert.equal(init.body.get('language'), 'zh');
      return { ok: true, status: 200, json: async () => ({ text: '你好世界' }) };
    },
  });
  assert.equal(oaRes.ok, true);
  assert.equal(oaRes.text, '你好世界');

  // 6. Fish Audio /v1/asr request + secret scrubbing on 401
  const fishErr = await transcribeCloudStt({
    provider: 'fish',
    audioBase64: Buffer.from('FAKE_WEBM_DATA').toString('base64'),
    apiKey: 'fish-secret-stt-leak-check',
    fetchImpl: async (url) => {
      assert.equal(url, 'https://api.fish.audio/v1/asr');
      return { ok: false, status: 401, text: async () => 'Invalid key fish-secret-stt-leak-check' };
    },
  });
  assert.equal(fishErr.ok, false);
  assert.equal(fishErr.errorCode, 'auth');
  assert.equal(fishErr.error.includes('fish-secret-stt-leak-check'), false);

  // 7. Wiring checks
  assert.ok(preloadSrc.includes('agentVoiceTranscribe'), 'preload must expose agentVoiceTranscribe');
  assert.ok(mainAgentSrc.includes("ipcMain.handle('agent:voice-stt-transcribe'"), 'main must register agent:voice-stt-transcribe');
  assert.ok(mainAgentSrc.includes('cloudSttAvailable'), 'capabilities must expose cloudSttAvailable');
  assert.ok(voiceSrc.includes('startCloudSttTurn') && voiceSrc.includes('finishCloudSttAndSubmit'), 'renderer must include cloud STT recorder flow');
});

test('Windows cloud STT: Doubao flash ASR, MiniMax asr-1.0, 16kHz WAV encoder, and dynamic capability refresh', async () => {
  const {
    DOUBAO_LEGACY_BASE_URL,
    DOUBAO_TTS3_BASE_URL,
    resolveCloudSttTarget,
    transcribeCloudStt,
  } = require('../src/main/agent-voice-tts');
  const voiceRenderer = require('../src/renderer/ai-agent-voice');
  const fakeDecrypt = (enc) => String(enc || '').replace(/^ENC:/, '');

  // 1. resolveCloudSttTarget picks Doubao (forced to openspeech host) and MiniMax (asr-1.0)
  const tDoubao = resolveCloudSttTarget({
    voiceCloudProvider: 'doubao',
    voiceCloudBaseUrl: DOUBAO_TTS3_BASE_URL,
    voiceCloudKeys: { doubao: { encryptedApiKey: 'ENC:db-asr-key' } },
  }, fakeDecrypt);
  assert.equal(tDoubao.ok, true);
  assert.equal(tDoubao.provider, 'doubao');
  assert.equal(tDoubao.baseUrl, DOUBAO_LEGACY_BASE_URL);
  assert.equal(tDoubao.model, 'volc.bigasr.auc_turbo');

  const tMiniMax = resolveCloudSttTarget({
    voiceCloudProvider: 'minimax',
    voiceCloudBaseUrl: 'https://api.minimax.cn',
    voiceCloudKeys: { minimax: { encryptedApiKey: 'ENC:mm-asr-key' } },
  }, fakeDecrypt);
  assert.equal(tMiniMax.ok, true);
  assert.equal(tMiniMax.provider, 'minimax');
  assert.equal(tMiniMax.model, 'asr-1.0');

  // 2. Fallback ordering when active provider has no key
  const tFallbackDb = resolveCloudSttTarget({
    provider: 'deepseek',
    voiceCloudProvider: 'openai',
    voiceCloudKeys: { doubao: { encryptedApiKey: 'ENC:db-fallback' } },
  }, fakeDecrypt);
  assert.equal(tFallbackDb.ok, true);
  assert.equal(tFallbackDb.provider, 'doubao');
  assert.equal(tFallbackDb.apiKey, 'db-fallback');

  // 3. Doubao Flash ASR request shape, headers, response parsing, and 20000003 silence handling
  const dbRes = await transcribeCloudStt({
    provider: 'doubao',
    baseUrl: DOUBAO_TTS3_BASE_URL,
    model: 'volc.bigasr.auc_turbo',
    audioBase64: Buffer.from('FAKE_WAV').toString('base64'),
    mimeType: 'audio/wav',
    apiKey: 'db-key-test',
    fetchImpl: async (url, init) => {
      assert.equal(url, `${DOUBAO_LEGACY_BASE_URL}/api/v3/auc/bigmodel/recognize/flash`);
      assert.equal(init.method, 'POST');
      assert.equal(init.headers['X-Api-Key'], 'db-key-test');
      assert.equal(init.headers['X-Api-Resource-Id'], 'volc.bigasr.auc_turbo');
      assert.equal(init.headers['X-Api-Sequence'], '-1');
      assert.ok(init.headers['X-Api-Request-Id']);
      const body = JSON.parse(init.body);
      assert.equal(body.user.uid, 'panvo');
      assert.equal(body.request.model_name, 'bigmodel');
      return {
        ok: true,
        status: 200,
        headers: { get: (k) => (String(k).toLowerCase() === 'x-api-status-code' ? '20000000' : '') },
        json: async () => ({ result: { text: '豆包识别成功' } }),
      };
    },
  });
  assert.equal(dbRes.ok, true);
  assert.equal(dbRes.text, '豆包识别成功');

  const dbSilent = await transcribeCloudStt({
    provider: 'doubao',
    audioBase64: Buffer.from('SILENCE_WAV').toString('base64'),
    mimeType: 'audio/wav',
    apiKey: 'db-key-test',
    fetchImpl: async () => ({
      ok: true,
      status: 200,
      headers: { get: (k) => (String(k).toLowerCase() === 'x-api-status-code' ? '20000003' : '') },
      json: async () => ({}),
    }),
  });
  assert.equal(dbSilent.ok, true);
  assert.equal(dbSilent.text, '');

  // 4. MiniMax asr-1.0 multipart request & base_resp handling
  const mmRes = await transcribeCloudStt({
    provider: 'minimax',
    baseUrl: 'https://api.minimax.cn',
    model: 'asr-1.0',
    audioBase64: Buffer.from('FAKE_WAV').toString('base64'),
    mimeType: 'audio/wav',
    apiKey: 'mm-key-test',
    fetchImpl: async (url, init) => {
      assert.equal(url, 'https://api.minimax.cn/v1/speech_to_text');
      assert.equal(init.method, 'POST');
      assert.equal(init.headers.Authorization, 'Bearer mm-key-test');
      assert.ok(init.body instanceof FormData);
      assert.equal(init.body.get('model'), 'asr-1.0');
      assert.equal(init.body.get('response_format'), 'json');
      return { ok: true, status: 200, json: async () => ({ base_resp: { status_code: 0 }, text: 'MiniMax 识别成功' }) };
    },
  });
  assert.equal(mmRes.ok, true);
  assert.equal(mmRes.text, 'MiniMax 识别成功');

  // 5. 16kHz mono PCM16 WAV encoder header & resampling
  const fake48k = new Float32Array(4800);
  for (let i = 0; i < fake48k.length; i++) fake48k[i] = Math.sin((2 * Math.PI * 440 * i) / 48000) * 0.5;
  const wav = voiceRenderer.encodePcm16Wav([fake48k], 48000, 16000);
  const dv = new DataView(wav.buffer, wav.byteOffset, wav.byteLength);
  assert.equal(String.fromCharCode(wav[0], wav[1], wav[2], wav[3]), 'RIFF');
  assert.equal(String.fromCharCode(wav[8], wav[9], wav[10], wav[11]), 'WAVE');
  assert.equal(dv.getUint16(20, true), 1); // PCM
  assert.equal(dv.getUint16(22, true), 1); // mono
  assert.equal(dv.getUint32(24, true), 16000); // sampleRate
  assert.equal(dv.getUint16(34, true), 16); // bitsPerSample
  assert.equal(wav.byteLength, 44 + 1600 * 2);

  // 6. Dynamic capability refresh on config update and before startListeningTurn
  let capCalls = 0;
  let configCb = null;
  let cloudReady = false;
  const ctrl = voiceRenderer.createVoiceController({
    api: {
      onAgentVoiceEvent: () => () => {},
      onAgentConfigUpdated: (cb) => { configCb = cb; return () => { configCb = null; }; },
      agentVoiceCapabilities: async () => {
        capCalls += 1;
        return { ok: true, sttSupported: true, hasNativeHelper: false, cloudSttAvailable: cloudReady };
      },
      agentVoiceStart: async () => ({ ok: true, sessionId: 1 }),
      agentVoiceStop: async () => ({ ok: true }),
    },
  });
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(capCalls, 1);
  cloudReady = true;
  configCb();
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(capCalls, 2);
  ctrl.destroy();
});

test('local folder multi-selector wiring: preload IPCs, main handlers, inputs picker, sidebar pill, and polish CSS', () => {
  const preloadSrc = fs.readFileSync(path.join(__dirname, '../src/preload.js'), 'utf8');
  const mainAgentSrc = fs.readFileSync(path.join(__dirname, '../src/main/panvo-agent.js'), 'utf8');
  const inputsMod = require('../src/renderer/ai-agent-inputs');
  const sidebarSrc = fs.readFileSync(path.join(__dirname, '../src/renderer/ai-agent-sidebar.js'), 'utf8');
  const polishCss = fs.readFileSync(path.join(__dirname, '../src/styles/ai-agent-polish.css'), 'utf8');

  for (const fn of ['agentListRecentFolders', 'agentPickFolders', 'agentRemoveRecentFolder', 'agentSetSessionFolders']) {
    assert.ok(preloadSrc.includes(fn), `preload.js must expose ${fn}`);
  }
  for (const ch of ['agent:list-recent-folders', 'agent:pick-folders', 'agent:remove-recent-folder', 'agent:set-session-folders']) {
    assert.ok(mainAgentSrc.includes(`ipcMain.handle('${ch}'`), `panvo-agent.js must register ${ch}`);
  }
  assert.equal(typeof inputsMod.createFolderPicker, 'function', 'ai-agent-inputs.js must export createFolderPicker');
  assert.ok(sidebarSrc.includes('id="ag-folder-btn"') && sidebarSrc.includes('id="ag-folder-picker-pop"'), 'sidebar must render folder pill and popover');
  assert.ok(sidebarSrc.includes('workspaceFolders: state.workspaceFolders'), 'sidebar must send workspaceFolders with agentSendMessage');
  assert.ok(polishCss.includes('.ag-folder-pop') && polishCss.includes('body.dark .ag-folder-pop'), 'polish CSS must style folder popover with dark mode parity');
});

test('vision: summarizeToolResult extracts MCP & workspace images and orchestrator forwards multimodal image_url', async () => {
  const {
    summarizeToolResult,
    compactMessagesForLlm,
    createAgentOrchestrator,
  } = require('../src/main/panvo-agent');
  const { classifyProviderError } = require('../src/main/agent-providers');

  const mcpSum = summarizeToolResult('browser_screenshot', {
    content: [
      { type: 'text', text: '{"winId":1}' },
      { type: 'image', mimeType: 'image/png', data: 'iVBORw0KGgo=' },
    ],
  });
  assert.equal(mcpSum.images.length, 1);
  assert.equal(mcpSum.images[0].dataUrl, 'data:image/png;base64,iVBORw0KGgo=');
  assert.ok(mcpSum.text.includes('attached as visual input below'));

  const wsSum = summarizeToolResult('agent_workspace_file', {
    ok: true,
    path: '/tmp/chart.png',
    size: 123,
    isImage: true,
    mimeType: 'image/png',
    imageDataUrl: 'data:image/png;base64,AAAA',
  });
  assert.equal(wsSum.images.length, 1);
  assert.equal(wsSum.images[0].label, 'chart.png');
  assert.ok(!wsSum.text.includes('AAAA'), 'raw base64 should not bloat tool text JSON');
  assert.ok(wsSum.text.includes('"imageAttached":true'));

  // Orchestrator forwards tool screenshot as synthetic multimodal user message
  let secondCallMessages = null;
  let callCount = 0;
  const orch = createAgentOrchestrator({
    getConfig: () => ({ enabled: true, provider: 'openai', model: 'gpt-4o' }),
    getApiKey: () => 'sk-test',
    getToolDefinitions: () => [{ name: 'browser_screenshot', description: 'take screenshot', inputSchema: { type: 'object', properties: {} } }],
    callMcpTool: async () => ({
      content: [{ type: 'image', mimeType: 'image/jpeg', data: '/9j/4AAQSkZJRg==' }],
    }),
    streamImpl: async ({ messages, onDelta }) => {
      callCount += 1;
      if (callCount === 1) {
        return {
          content: '',
          toolCalls: [{ id: 'tc_shot', name: 'browser_screenshot', args: {} }],
        };
      }
      secondCallMessages = messages;
      onDelta?.('看到一张图片');
      return { content: '看到一张图片', toolCalls: [] };
    },
  });

  const turnRes = await orch.runTurn({
    runId: 'r-vis',
    sessionId: 's-vis',
    userMessage: '帮我截屏看看',
    historyMessages: [],
  });
  assert.equal(turnRes.ok, true);
  assert.ok(Array.isArray(secondCallMessages));
  const visMsg = secondCallMessages.find(m => m.role === 'user' && m._syntheticToolVisual);
  assert.ok(visMsg, 'orchestrator must inject synthetic multimodal user message');
  assert.ok(visMsg.content.some(p => p.type === 'image_url' && p.image_url?.url === 'data:image/jpeg;base64,/9j/4AAQSkZJRg=='));

  // compactMessagesForLlm compacts old visual messages in batches beyond keepRecentVisualMessages
  const visList = [
    { role: 'user', _syntheticToolVisual: true, content: [{ type: 'text', text: 'v1' }, { type: 'image_url', image_url: { url: 'data:image/png;base64,1' } }] },
    { role: 'user', _syntheticToolVisual: true, content: [{ type: 'text', text: 'v2' }, { type: 'image_url', image_url: { url: 'data:image/png;base64,2' } }] },
    { role: 'user', _syntheticToolVisual: true, content: [{ type: 'text', text: 'v3' }, { type: 'image_url', image_url: { url: 'data:image/png;base64,3' } }] },
    { role: 'user', _syntheticToolVisual: true, content: [{ type: 'text', text: 'v4' }, { type: 'image_url', image_url: { url: 'data:image/png;base64,4' } }] },
  ];
  const compacted = compactMessagesForLlm(visList, { keepRecentVisualMessages: 2, visualCompactBatchSize: 2 });
  assert.equal(compacted[0].content[1].type, 'text');
  assert.equal(compacted[1].content[1].type, 'text');
  assert.equal(compacted[2].content[1].type, 'image_url');
  assert.equal(compacted[3].content[1].type, 'image_url');

  // Provider vision error classification
  const visErr = classifyProviderError(400, '{"error":{"message":"This model does not support image_url inputs"}}');
  assert.equal(visErr.errorCode, 'vision_unsupported');
});

test('local path rendering in markdown & safe resolveLocalPathTarget', () => {
  const md = require('../src/renderer/ai-agent-markdown');
  const { resolveLocalPathTarget } = require('../src/main/panvo-agent');

  // isLikelyLocalPath positives & negatives
  assert.equal(md.isLikelyLocalPath('/Users/alice/report.pdf'), true);
  assert.equal(md.isLikelyLocalPath('~/Downloads/demo.png'), true);
  assert.equal(md.isLikelyLocalPath('file:///Users/alice/a.txt'), true);
  assert.equal(md.isLikelyLocalPath('C:\\Users\\alice\\doc.docx'), true);
  assert.equal(md.isLikelyLocalPath('https://example.com/a.pdf'), false);
  assert.equal(md.isLikelyLocalPath('javascript:alert(1)'), false);
  assert.equal(md.isLikelyLocalPath('/summarize'), false);
  assert.equal(md.isLikelyLocalPath('/v1/chat/completions'), false);

  // Markdown rendering
  const html = md.renderMarkdown(
    '已保存到 `/Users/alice/report.pdf`，也可以看 ~/Downloads/demo.png 或 [打开文档](file:///Users/alice/a.txt)，以及 https://example.com 和 `/summarize`',
    'Copy',
    { localPathHint: 'Click to open' }
  );
  assert.ok(html.includes('data-ag-local-path="/Users/alice/report.pdf"'));
  assert.ok(html.includes('data-ag-local-path="~/Downloads/demo.png"'));
  assert.ok(html.includes('data-ag-local-path="file:///Users/alice/a.txt"'));
  assert.ok(!html.includes('data-ag-local-path="/summarize"'));
  assert.ok(!html.includes('data-ag-local-path="https://example.com"'));

  // XSS safety in markdown local path
  const xssHtml = md.renderMarkdown('[click](/Users/alice/" onclick="alert(1))');
  assert.ok(!xssHtml.includes('onclick="alert(1)"'));

  // resolveLocalPathTarget tests with temp workspace
  const os = require('node:os');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'panvo-open-path-'));
  try {
    const docFile = path.join(root, 'notes.md');
    const shFile = path.join(root, 'run.sh');
    fs.writeFileSync(docFile, '# hi');
    fs.writeFileSync(shFile, '#!/bin/sh\necho hi\n');

    const okDoc = resolveLocalPathTarget(docFile);
    assert.equal(okDoc.ok, true);
    assert.equal(okDoc.mode, 'open');
    assert.equal(okDoc.isExec, false);

    const okFileUrl = resolveLocalPathTarget(require('node:url').pathToFileURL(docFile).href);
    assert.equal(okFileUrl.ok, true);
    assert.equal(okFileUrl.path, docFile);

    const okRel = resolveLocalPathTarget('notes.md:12:4', { workspaceFolders: [root] });
    assert.equal(okRel.ok, true);
    assert.equal(okRel.path, docFile);

    const okExec = resolveLocalPathTarget(shFile);
    assert.equal(okExec.ok, true);
    assert.equal(okExec.mode, 'reveal');
    assert.equal(okExec.isExec, true);

    const okReveal = resolveLocalPathTarget(docFile, { reveal: true });
    assert.equal(okReveal.ok, true);
    assert.equal(okReveal.mode, 'reveal');

    const missing = resolveLocalPathTarget(path.join(root, 'nope.txt'));
    assert.equal(missing.ok, false);
    assert.equal(missing.errorCode, 'not_found');

    const sens = resolveLocalPathTarget(path.join(os.homedir(), '.ssh', 'id_rsa'));
    assert.equal(sens.ok, false);
    assert.equal(sens.errorCode, 'blocked');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('agent-voice: Windows async SpeechHypothesized/SpeechRecognized events and bounded stdoutBuf NDJSON cap', async () => {
  const { EventEmitter } = require('node:events');
  const {
    MAX_STDOUT_BUF_CHARS,
    buildWindowsSpeechScript,
    createAgentVoiceManager,
  } = require('../src/main/agent-voice');

  // 1. Windows PowerShell script must use non-blocking RecognizeAsync + SpeechHypothesized (partial) / SpeechRecognized (final)
  const ps = buildWindowsSpeechScript('zh-CN');
  assert.ok(ps.includes('RecognizeAsync([System.Speech.Recognition.RecognizeMode]::Multiple)'), 'Windows STT must use RecognizeAsync(Multiple)');
  assert.ok(ps.includes('SpeechHypothesized') && ps.includes('type = "partial"'), 'SpeechHypothesized must emit partial');
  assert.ok(ps.includes('SpeechRecognized') && ps.includes('type = "final"'), 'SpeechRecognized must emit final');
  assert.ok(!ps.includes('TimeSpan(0,0,12)'), 'Windows STT must not use blocking 12s synchronous Recognize() loop');

  // 2. stdoutBuf cap: dirty data without newline must be dropped without unbounded growth, and subsequent valid NDJSON after \n must still parse
  const fakeProc = new EventEmitter();
  fakeProc.stdout = new EventEmitter();
  fakeProc.stderr = new EventEmitter();
  fakeProc.stdin = null;
  fakeProc.exitCode = null;
  fakeProc.killed = false;
  fakeProc.kill = () => {
    fakeProc.killed = true;
    fakeProc.exitCode = 0;
    fakeProc.emit('exit', 0);
  };

  const events = [];
  const mgr = createAgentVoiceManager({
    platform: 'win32',
    spawnImpl: () => fakeProc,
    emitEvent: (ev) => events.push(ev),
  });

  const started = await mgr.start({ locale: 'zh-CN' });
  assert.equal(started.ok, true);

  // Feed oversized dirty chunks without any newline (> MAX_STDOUT_BUF_CHARS)
  const chunkA = 'x'.repeat(Math.floor(MAX_STDOUT_BUF_CHARS * 0.7));
  fakeProc.stdout.emit('data', Buffer.from(chunkA));
  fakeProc.stdout.emit('data', Buffer.from(chunkA));
  fakeProc.stdout.emit('data', Buffer.from('still-dirty-without-newline'));
  // Terminate the dirty line with \n, followed by valid NDJSON events
  fakeProc.stdout.emit('data', Buffer.from('tail-dirty\n{"type":"partial","text":"你好"}\n{"type":"final","text":"你好世界"}\n'));

  const partials = events.filter((e) => e.type === 'partial');
  const finals = events.filter((e) => e.type === 'final');
  assert.equal(partials.length, 1);
  assert.equal(partials[0].text, '你好');
  assert.equal(finals.length, 1);
  assert.equal(finals[0].text, '你好世界');

  mgr.stop();
});

test('two-stage barge-in verification, adaptive hysteresis VAD thresholds, silence trimming, and single-pipeline AudioWorklet', () => {
  const voiceRenderer = require('../src/renderer/ai-agent-voice');
  const voiceSrc = fs.readFileSync(path.join(__dirname, '../src/renderer/ai-agent-voice.js'), 'utf8');

  // 1. Two-stage SenseVoice transcript filter: rejects single-char glitches/fillers, accepts stop keywords & >=2 chars
  assert.equal(voiceRenderer.evaluateBargeInTranscript('').accept, false);
  assert.equal(voiceRenderer.evaluateBargeInTranscript('...').accept, false);
  assert.equal(voiceRenderer.evaluateBargeInTranscript('啊').accept, false);
  assert.equal(voiceRenderer.evaluateBargeInTranscript('嗯。').accept, false);
  assert.equal(voiceRenderer.evaluateBargeInTranscript('嗯嗯').accept, false);
  assert.equal(voiceRenderer.evaluateBargeInTranscript('的').accept, false);
  assert.equal(voiceRenderer.evaluateBargeInTranscript('a').accept, false);

  assert.equal(voiceRenderer.evaluateBargeInTranscript('停').accept, true);
  assert.equal(voiceRenderer.evaluateBargeInTranscript('等！').accept, true);
  assert.equal(voiceRenderer.evaluateBargeInTranscript('stop').accept, true);
  assert.equal(voiceRenderer.evaluateBargeInTranscript('停一下').accept, true);
  assert.equal(voiceRenderer.evaluateBargeInTranscript('测试一下').accept, true);
  assert.equal(voiceRenderer.evaluateBargeInTranscript('hello').accept, true);

  // 2. Adaptive thresholds maintain hysteresis (vadStartRms > vadEndRms) and scale with noise floor
  const quietTh = voiceRenderer.computeAdaptiveThresholds(0.002);
  const noisyTh = voiceRenderer.computeAdaptiveThresholds(0.02);
  assert.ok(quietTh.vadStartRms > quietTh.vadEndRms, 'quiet hysteresis must have start > end');
  assert.ok(noisyTh.vadStartRms > noisyTh.vadEndRms, 'noisy hysteresis must have start > end');
  assert.ok(noisyTh.vadStartRms > quietTh.vadStartRms, 'VAD start threshold must rise with ambient noise floor');
  assert.ok(noisyTh.bargeCandidateRms > quietTh.bargeCandidateRms, 'barge candidate threshold must rise with noise floor');

  // 3. trimPcmSilence removes long leading/trailing silence while preserving consonant lead/tail padding
  const sr = 16000;
  const silentLead = new Float32Array(sr); // 1.0s silence
  const speechSeg = new Float32Array(Math.floor(sr * 0.4)); // 0.4s speech
  for (let i = 0; i < speechSeg.length; i++) speechSeg[i] = 0.2 * Math.sin((2 * Math.PI * 500 * i) / sr);
  const silentTail = new Float32Array(sr); // 1.0s silence
  const trimmed = voiceRenderer.trimPcmSilence([silentLead, speechSeg, silentTail], sr, {
    rmsThreshold: 0.02,
    leadPadSec: 0.14,
    tailPadSec: 0.16,
  });
  const totalTrimmedLen = trimmed.reduce((acc, c) => acc + c.length, 0);
  // Original = 2.4s (38400); trimmed should be ~0.7s (11200), well above 0.4s speech and well below 2.4s raw
  assert.ok(totalTrimmedLen >= Math.floor(sr * 0.65) && totalTrimmedLen <= Math.floor(sr * 0.8), `unexpected trimmed length ${totalTrimmedLen}`);

  // 4. Single-pipeline AudioWorklet wiring & cleanup of temporary diagnostic logs
  assert.ok(voiceSrc.includes('AudioWorkletNode') && voiceSrc.includes('panvo-pcm-capture'), 'must use AudioWorkletNode for zero-glitch capture');
  assert.ok(voiceSrc.includes('runTwoStageBargeInVerify'), 'must wire two-stage SenseVoice barge-in confirmation');
  assert.equal(voiceSrc.includes('[agent-voice] barge-diag'), false, 'temporary barge-diag console noise must be removed');
  assert.equal(voiceSrc.includes('[agent-voice] barge-in triggered'), false, 'temporary barge-in triggered console noise must be removed');
});

test('personal-to-AI session mount: target URL resolution, in-place partition rebind without cookie cloning, and toggle back', () => {
  const { installElectronMock } = require('./_electron-mock');
  installElectronMock();
  const { resolveAuthSwitchTarget, rebindAiWindowSession } = require('../src/main/ipc-windows');
  const preloadSrc = fs.readFileSync(path.join(__dirname, '../src/preload.js'), 'utf8');
  const winRendererSrc = fs.readFileSync(path.join(__dirname, '../src/renderer/windows.js'), 'utf8');

  // 1. Google OAuth page resolves continue target; non-http rejected
  const gPlan = resolveAuthSwitchTarget('https://accounts.google.com/v3/signin?continue=https%3A%2F%2Fcolab.research.google.com%2F');
  assert.equal(gPlan.ok, true);
  assert.equal(gPlan.primaryDomain, 'google.com');
  assert.equal(gPlan.targetUrl, 'https://colab.research.google.com/');
  assert.equal(resolveAuthSwitchTarget('about:blank').ok, false);

  // 2. In-place session rebind preserves winId & AI metadata and toggles cleanly between personal and isolated partitions
  const wins = new Map();
  let removedView = false;
  let closedOldWc = false;
  let detachedCdp = false;
  const oldView = {
    webContents: {
      id: 10,
      isDestroyed: () => false,
      debugger: { isAttached: () => true, detach: () => { detachedCdp = true; } },
      removeAllListeners: () => {},
      close: () => { closedOldWc = true; },
    },
  };
  wins.set(7, {
    view: oldView,
    wcId: 10,
    aiManaged: true,
    aiOwnerClientId: 'panvo_agent',
    aiAlias: 'colab',
    aiPartition: 'persist:cayo_prof_ai_panvo_agent',
    bounds: { x: 10, y: 20, width: 800, height: 600 },
    visible: true,
  });
  const fakeCtx = {
    PARTITION: 'persist:cayo_default',
    wins,
    winsByWcId: new Map([[10, wins.get(7)]]),
    win: { isDestroyed: () => false, contentView: { removeChildView: () => { removedView = true; } } },
    createWin: (url, _hint, reuseId, _incog, _prof, opts) => {
      const nextView = {
        setVisible: () => {},
        webContents: { id: 11, isDestroyed: () => false, focus: () => {}, removeAllListeners: () => {}, close: () => {} },
      };
      wins.set(reuseId, {
        view: nextView,
        wcId: 11,
        url,
        aiManaged: !!opts?.aiManaged,
        bounds: opts?.initialBounds || null,
        visible: false,
      });
      return reuseId;
    },
    sendMain: () => {},
    sendState: () => {},
  };

  const mounted = rebindAiWindowSession(fakeCtx, 7, fakeCtx.PARTITION, gPlan.targetUrl);
  assert.equal(mounted.ok, true);
  assert.equal(mounted.shared, true);
  assert.equal(removedView, true);
  assert.equal(closedOldWc, true);
  assert.equal(detachedCdp, true);
  assert.equal(wins.get(7).aiPartition, 'persist:cayo_default');
  assert.equal(wins.get(7)._origAiPartition, 'persist:cayo_prof_ai_panvo_agent');
  assert.equal(wins.get(7).aiAlias, 'colab');

  // Toggle back to original isolated AI partition
  const restored = rebindAiWindowSession(fakeCtx, 7, wins.get(7)._origAiPartition, gPlan.targetUrl);
  assert.equal(restored.ok, true);
  assert.equal(restored.shared, false);
  assert.equal(wins.get(7).aiPartition, 'persist:cayo_prof_ai_panvo_agent');

  // 3. Preload & AI window titlebar wiring
  assert.ok(preloadSrc.includes('mcpSyncPersonalAuth'), 'preload must expose mcpSyncPersonalAuth');
  assert.ok(winRendererSrc.includes('wt-ai-auth') && winRendererSrc.includes('mcpSyncPersonalAuth'), 'AI window titlebar must wire personal session mount button');
});

test('local STT memory hygiene: on-demand warmup (not on panel boot) and idle server unload timer', async () => {
  const voiceRenderer = require('../src/renderer/ai-agent-voice');
  const sttLocalSrc = fs.readFileSync(path.join(__dirname, '../src/main/agent-voice-stt-local.js'), 'utf8');

  let warmupCalls = 0;
  const ctrl = voiceRenderer.createVoiceController({
    api: {
      onAgentVoiceEvent: () => () => {},
      agentVoiceCapabilities: async () => ({ ok: true, sttSupported: true, localSttReady: true }),
      agentVoiceLocalSttWarmup: async () => { warmupCalls += 1; return { ok: true }; },
      agentVoiceStart: async () => ({ ok: true, sessionId: 1 }),
      agentVoiceStop: async () => ({ ok: true }),
    },
  });
  await new Promise((r) => setTimeout(r, 15));
  assert.equal(warmupCalls, 0, 'opening AI panel must NOT eagerly load 230MB local STT model into RAM');

  await ctrl.toggleCall();
  assert.equal(warmupCalls, 1, 'starting voice call must warm up local STT on demand');
  await ctrl.stopAll();
  ctrl.destroy();

  assert.ok(sttLocalSrc.includes('idleTimeoutMs = 180000') && sttLocalSrc.includes('touchWsIdleTimer'), 'local STT WS server must auto-unload after idle timeout');
});

test('agent-trace: diagnoses duplicate/ping-pong/repeated errors and orchestrator injects transferred AI windows', async () => {
  const os = require('node:os');
  const fs = require('node:fs');
  const path = require('node:path');
  const { appendRunTrace, analyzeTraceFile, formatAnalysisReport } = require('../src/main/agent-trace');

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'panvo-trace-'));
  try {
    let seenSystemPrompt = '';
    let capturedRun = null;
    const orch = createAgentOrchestrator({
      getConfig: () => ({ provider: 'deepseek', model: 'deepseek-chat', memoryEnabled: false }),
      getApiKey: () => 'sk-test-secret-123456',
      getAiWindows: () => [
        { winId: 42, alias: 'colab', url: 'https://colab.research.google.com/drive/1', title: 'Colab', ownerClientId: 'panvo_agent', ownerClientName: 'Panvo' },
        { winId: 99, alias: 'other', url: 'https://example.com', title: 'Other', ownerClientId: 'claude', ownerClientName: 'Claude' },
      ],
      getToolDefinitions: () => [{ name: 'browser_snapshot', description: 'snap', inputSchema: { type: 'object', properties: {} } }],
      callMcpTool: async () => ({ content: [{ type: 'text', text: '{"ok":true}' }] }),
      onRunComplete: (rec) => {
        capturedRun = rec;
        appendRunTrace(tmpDir, rec);
      },
      streamImpl: async ({ messages }) => {
        seenSystemPrompt = messages[0]?.content || '';
        const lastUser = messages[messages.length - 1];
        seenUserPrompt = typeof lastUser?.content === 'string' ? lastUser.content : '';
        return { content: 'done', toolCalls: [] };
      },
    });
    let seenUserPrompt = '';
    const res = await orch.runTurn({ sessionId: 's1', userMessage: 'check colab with token=secret123456' });
    assert.equal(res.ok, true);
    assert.doesNotMatch(seenSystemPrompt, /\[Active AI Windows Already Open\]/);
    assert.match(seenUserPrompt, /\[Active AI Windows Already Open\]/);
    assert.match(seenUserPrompt, /winId=42/);
    assert.doesNotMatch(seenUserPrompt, /winId=99/);
    assert.ok(capturedRun && capturedRun.status === 'done');

    const badRun = appendRunTrace(tmpDir, {
      runId: 'r_bad',
      sessionId: 's2',
      provider: 'deepseek',
      model: 'deepseek-flash',
      status: 'done',
      totalSteps: 18,
      durationMs: 9000,
      userPrompt: 'check github',
      steps: [
        { step: 1, name: 'browser_snapshot', argsSummary: 'win=1', ok: true, durationMs: 100 },
        { step: 2, name: 'browser_scroll', argsSummary: 'win=1 dy=500', ok: true, durationMs: 80 },
        { step: 3, name: 'browser_snapshot', argsSummary: 'win=1', ok: true, durationMs: 100 },
        { step: 4, name: 'browser_scroll', argsSummary: 'win=1 dy=500', ok: true, durationMs: 80 },
        { step: 5, name: 'browser_click', argsSummary: 'win=1 ref=e9', ok: false, error: 'obstructed', durationMs: 50 },
        { step: 6, name: 'browser_click', argsSummary: 'win=1 ref=e9', ok: false, error: 'obstructed', durationMs: 50 },
      ],
    });
    assert.equal(badRun.ok, true);
    assert.ok(badRun.diagnostics.issues.includes('duplicate_call'));
    assert.ok(badRun.diagnostics.issues.includes('repeated_error'));
    assert.ok(badRun.diagnostics.issues.includes('snapshot_spin'));
    assert.ok(badRun.diagnostics.issues.includes('excessive_steps'));

    const analyzed = analyzeTraceFile(null, { logDir: tmpDir, limit: 10 });
    assert.equal(analyzed.ok, true);
    assert.equal(analyzed.summary.totalRuns, 2);
    assert.equal(analyzed.summary.topErrorTools[0].name, 'browser_click');
    const report = formatAnalysisReport(analyzed.summary);
    assert.match(report, /browser_click/);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('StuckDetector & readRecentTraces: catches repeat URLs, snapshot spin, phase checkpoint, and injects reflection', async () => {
  const fs = require('fs');
  const os = require('os');
  const path = require('path');
  const { createStuckDetector, appendRunTrace, readRecentTraces } = require('../src/main/agent-trace');

  const det = createStuckDetector({ phaseInterval: 6, cooldownSteps: 3 });
  det.record({ name: 'browser_navigate', argsSummary: 'win=1 url=https://github.com/a/b', ok: true });
  assert.equal(det.check(1).triggered, false);
  det.record({ name: 'browser_snapshot', argsSummary: 'win=1 sel=main', ok: true });
  det.record({ name: 'browser_snapshot', argsSummary: 'win=1 q=a', ok: true });
  det.record({ name: 'browser_snapshot', argsSummary: 'win=1 q=b', ok: true });
  det.record({ name: 'browser_snapshot', argsSummary: 'win=1 q=c', ok: true });
  const spin = det.check(5);
  assert.equal(spin.triggered, true);
  assert.ok(spin.reasons.includes('snapshot_spin'));

  det.record({ name: 'browser_navigate', argsSummary: 'win=1 url=https://github.com/a/b', ok: true });
  const rep = det.check(6);
  assert.equal(rep.triggered, true);
  assert.ok(rep.reasons.includes('repeat_url'));
  assert.ok(rep.reasons.includes('phase_checkpoint'));
  assert.ok(rep.promptHint.includes('https://github.com/a/b'));

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'panvo-trace-test-'));
  try {
    appendRunTrace(tmpDir, {
      runId: 'r1',
      sessionId: 's1',
      provider: 'deepseek',
      model: 'deepseek-flash',
      status: 'done',
      totalSteps: 16,
      durationMs: 12000,
      userPrompt: 'check github',
      steps: [
        { step: 1, name: 'browser_navigate', argsSummary: 'win=1 url=https://github.com/a/b', ok: true, durationMs: 500 },
        { step: 2, name: 'browser_navigate', argsSummary: 'win=1 url=https://github.com/a/b', ok: true, durationMs: 400 },
      ],
    });
    const recent = readRecentTraces(tmpDir, { limit: 5, includeSteps: true });
    assert.equal(recent.ok, true);
    assert.equal(recent.totalAvailable, 1);
    assert.equal(recent.runs[0].runId, 'r1');
    assert.equal(recent.runs[0].tools.length, 2);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }

  // Orchestrator integration: repeated URL injects synthetic reflection message
  let turn = 0;
  let sawReflection = false;
  const events = [];
  const orch = createAgentOrchestrator({
    streamImpl: async ({ messages }) => {
      turn += 1;
      if (messages.some(m => String(m.content || '').includes('[Execution Checkpoint') && String(m.content || '').includes('repeat_url'))) {
        sawReflection = true;
      }
      if (turn === 1 || turn === 2) {
        return {
          content: '',
          toolCalls: [{ id: `tc_${turn}`, name: 'browser_navigate', args: { winId: 1, url: 'https://github.com/a/b' } }],
        };
      }
      return { content: 'Done after reflection.', toolCalls: [] };
    },
    callMcpTool: async () => ({ content: [{ type: 'text', text: '{"ok":true,"url":"https://github.com/a/b"}' }] }),
    getToolDefinitions: () => [{ name: 'browser_navigate', description: 'nav', inputSchema: { type: 'object', properties: {} } }],
    getConfig: () => ({ provider: 'deepseek', model: 'deepseek-flash', memoryEnabled: false }),
    getApiKey: () => 'sk-test-key',
    emitEvent: ev => events.push(ev),
  });
  const res = await orch.runTurn({ sessionId: 's_test', userPrompt: 'check repo', history: [] });
  assert.equal(res.ok, true);
  assert.equal(sawReflection, true);
  assert.ok(events.some(e => e.type === 'stuck_checkpoint' && e.reasons.includes('repeat_url')));
});

test('mcp-ax & agent-trace upgrades: iframe AX merge, chrome landmark budget, occlusion annotations, and browser_batch argsSummary', async () => {
  const { buildAxTreeFromCdp, captureAxSnapshot } = require('../src/main/mcp-ax');
  const { summarizeToolArgs, createStuckDetector } = require('../src/main/agent-trace');

  // 1. Chrome landmark budget: 45 nav links must NOT starve <main> primary action button when maxNodes=40
  const navChildIds = [];
  const axNodes = [
    { nodeId: '0', role: { value: 'RootWebArea' }, childIds: ['nav', 'main'] },
    { nodeId: 'nav', role: { value: 'navigation' }, name: { value: 'Top Nav' }, childIds: navChildIds },
    { nodeId: 'main', role: { value: 'main' }, name: { value: 'Main' }, childIds: ['primary_btn'] },
    { nodeId: 'primary_btn', backendDOMNodeId: 500, role: { value: 'button' }, name: { value: 'Submit Order' } },
  ];
  for (let i = 1; i <= 45; i++) {
    const id = `nav_${i}`;
    navChildIds.push(id);
    axNodes.push({ nodeId: id, backendDOMNodeId: 100 + i, role: { value: 'link' }, name: { value: `Menu Item ${i}` } });
  }
  const built = buildAxTreeFromCdp(axNodes, 40);
  assert.ok(built.elements.some(e => e.name === 'Submit Order'), 'main landmark button must not be starved by oversized nav');
  assert.ok(built.elements.length <= 40);

  // 2. captureAxSnapshot merges child iframe AX trees with continuous refs and surfaces overlayWarning
  const proto = 'http' + '://';
  const hostUrl = proto + 'localhost/doc';
  const frameUrl = proto + 'localhost/editor';
  const fakeWc = {
    getTitle: () => 'Host Page',
    getURL: () => hostUrl,
    executeJavaScript: async (code) => {
      if (String(code).includes('__panvo_muse_hud') && String(code).includes('hasModal')) return { hasModal: false };
      if (String(code).includes('blocker')) return { text: 'Host body text', blocker: 'div cookie-banner' };
      return '';
    },
  };
  const fakeCdp = async (method, params) => {
    if (method === 'DOM.getDocument') return { root: { nodeId: 1 } };
    if (method === 'DOM.querySelectorAll') return { nodeIds: [] };
    if (method === 'Page.getFrameTree') {
      return {
        frameTree: {
          frame: { id: 'main_f', url: hostUrl },
          childFrames: [
            { frame: { id: 'sub_f1', name: 'editor-frame', url: frameUrl } },
          ],
        },
      };
    }
    if (method === 'Accessibility.getFullAXTree' && !params?.frameId) {
      return {
        nodes: [
          { nodeId: '0', role: { value: 'RootWebArea' }, childIds: ['1'] },
          { nodeId: '1', backendDOMNodeId: 11, role: { value: 'button' }, name: { value: 'Share' } },
        ],
      };
    }
    if (method === 'Accessibility.getFullAXTree' && params?.frameId === 'sub_f1') {
      return {
        nodes: [
          { nodeId: '0', role: { value: 'RootWebArea' }, childIds: ['1'] },
          { nodeId: '1', backendDOMNodeId: 22, role: { value: 'textbox' }, name: { value: 'Document Body' } },
        ],
      };
    }
    return {};
  };
  const snap = await withNodeKeepAlive(() => captureAxSnapshot(fakeWc, fakeCdp, { maxNodes: 80, includeText: true }));
  assert.equal(snap.frameCount, 1);
  assert.equal(snap.elements.length, 2);
  assert.equal(snap.elements[0].ref, 'e1');
  assert.equal(snap.elements[1].ref, 'e2');
  assert.equal(snap.elements[1].frameId, 'sub_f1');
  assert.equal(snap.elements[1].frame, 'editor-frame');
  assert.ok(snap.treeText.includes('[iframe: editor-frame]'));
  assert.ok(snap.overlayWarning && snap.overlayWarning.includes('cookie-banner'));

  // 3. captureDomFallback renders occluded & iframe markers in treeText
  const domWc = {
    getTitle: () => 'DOM Page',
    getURL: () => hostUrl,
    executeJavaScript: async () => ({
      title: 'DOM Page',
      url: hostUrl,
      elements: [
        { domRefId: 'd1', role: 'button', name: 'Pay', occluded: true, occludedBy: 'div modal-mask', frame: 'checkout' },
      ],
      text: '',
      scopedToModal: false,
    }),
  };
  const domSnap = await captureAxSnapshot(domWc, null, { viewportOnly: true, includeText: false });
  assert.equal(domSnap.elements[0].occluded, true);
  assert.ok(domSnap.treeText.includes('occluded by "div modal-mask"'));
  assert.ok(domSnap.treeText.includes('iframe="checkout"'));

  // 4. browser_batch argsSummary includes sub-actions so distinct batches do not false-positive duplicate_call
  const s1 = summarizeToolArgs('browser_batch', {
    winId: 1,
    steps: [{ action: 'click', ref: 'e3' }, { action: 'type', ref: 'e4', text: 'secret' }],
  });
  const s2 = summarizeToolArgs('browser_batch', {
    winId: 1,
    steps: [{ action: 'click', ref: 'e9' }, { action: 'key', key: 'Enter' }],
  });
  assert.ok(s1.includes('batch=2[click@e3,type@e4]'));
  assert.equal(s1.includes('secret'), false, 'batch summary must not expose typed text');
  assert.notEqual(s1, s2);

  const det = createStuckDetector({ phaseInterval: 12, cooldownSteps: 3 });
  det.record({ name: 'browser_batch', argsSummary: s1, ok: true });
  det.record({ name: 'browser_batch', argsSummary: s2, ok: true });
  det.record({ name: 'browser_batch', argsSummary: summarizeToolArgs('browser_batch', { winId: 1, steps: [{ action: 'scroll' }] }), ok: true });
  assert.equal(det.check(3).triggered, false, 'distinct browser_batch calls must not trigger duplicate_call');
});

test('PDCA P0 gates: anti-lazy takeover gate, silent no-op single source of truth, and orchestrator integration', async () => {
  const {
    isHardTakeoverBoundary,
    isSilentInteractiveNoop,
    createTakeoverGate,
    augmentPostCheckResult,
  } = require('../src/main/agent-trace');

  // 1. Hard boundaries (login, 2FA/SMS, CAPTCHA, payment) are exempted while ordinary UI friction is NOT
  assert.equal(isHardTakeoverBoundary('请完成扫码登录'), true);
  assert.equal(isHardTakeoverBoundary('需要输入短信验证码'), true);
  assert.equal(isHardTakeoverBoundary('Cloudflare Turnstile captcha verification'), true);
  assert.equal(isHardTakeoverBoundary('Please confirm checkout payment'), true);
  assert.equal(isHardTakeoverBoundary('无法点击账号设置按钮'), false, 'generic mention of 账号 must not bypass gate');
  assert.equal(isHardTakeoverBoundary('用户要求导出但按钮点不动'), false, 'generic mention of 用户要求 must not bypass gate');
  assert.equal(isHardTakeoverBoundary('privacy policy link cannot be clicked'), false, 'generic mention of privacy must not bypass gate');

  // 2. Single source of truth for silent no-op: includes browser_key & respects valueChanged: true
  assert.equal(isSilentInteractiveNoop('browser_key', { ok: true, pageChanges: { domChanged: false, urlChanged: false } }), true);
  assert.equal(isSilentInteractiveNoop('browser_type', { ok: true, pageChanges: { domChanged: false, urlChanged: false, valueChanged: true } }), false);
  assert.equal(isSilentInteractiveNoop('browser_click', { ok: true, pageChanges: { domChanged: true, urlChanged: false } }), false);

  // 3. Takeover gate: alias resolution, failed-tool exclusion, strategy diversity, URL reset, anti-bot wall
  const gate = createTakeoverGate({ minStrategies: 2 });
  assert.equal(gate.evaluate({ reason: '请扫码登录' }, 'colab').allow, true);

  gate.recordTool('browser_click', { winId: 'colab', ref: 'e4' }, { url: 'https://colab.research.google.com/drive/1' }, 3, true);
  // Failed tool call must NOT count toward strategy diversity
  gate.recordTool('browser_key', { winId: 'colab', key: 'Enter' }, { error: 'BAD_ARG' }, 3, false);
  const blocked = gate.evaluate({ winId: 'colab', reason: '点击运行按钮没有反应' }, 'colab');
  assert.equal(blocked.allow, false);
  assert.equal(blocked.code, 'TAKEOVER_PREMATURE');
  assert.deepEqual(blocked.triedStrategies, ['ax_click']);

  // Second valid distinct strategy unlocks takeover even when winId is passed as alias or omitted
  gate.recordTool('browser_click', { winId: 'colab', x: 120, y: 240 }, { url: 'https://colab.research.google.com/drive/1' }, 3, true);
  assert.equal(gate.evaluate({ winId: 'colab', reason: '坐标点击仍然无法触发运行' }, 'colab').allow, true);
  assert.equal(gate.evaluate({ reason: '仍然无法触发运行' }, null).allow, true, 'omitted winId falls back to last active window');

  // Navigating to a new URL resets strategy history
  gate.recordTool('browser_navigate', { winId: 3, url: 'https://example.com/form' }, { url: 'https://example.com/form' }, 3, true);
  assert.equal(gate.evaluate({ winId: 3, reason: '找不到提交按钮' }, 3).allow, false);

  // Anti-bot wall detected by snapshot immediately allows takeover
  gate.recordTool('browser_snapshot', { winId: 3 }, { url: 'https://example.com/form', antiBotSuspected: true }, 3, true);
  assert.equal(gate.evaluate({ winId: 3, reason: '页面无法操作' }, 3).allow, true);

  // 4. End-to-end orchestrator loop integration: alias binding, blocked premature takeover, failed tool ignored, browser_key escalates consecutiveNoops to 2
  const mcpCalls = [];
  const toolResultTexts = [];
  const events = [];
  let llmTurn = 0;
  const orch = createAgentOrchestrator({
    getConfig: () => ({ provider: 'deepseek', model: 'deepseek-chat', apiKey: 'sk-test-123456' }),
    getApiKey: () => 'sk-test-123456',
    getToolDefinitions: () => [
      { name: 'browser_click', description: 'Click', inputSchema: { type: 'object' } },
      { name: 'browser_scroll', description: 'Scroll', inputSchema: { type: 'object' } },
      { name: 'browser_key', description: 'Key', inputSchema: { type: 'object' } },
      { name: 'browser_request_takeover', description: 'Takeover', inputSchema: { type: 'object' } },
    ],
    callMcpTool: async (name, args) => {
      mcpCalls.push({ name, args });
      if (name === 'browser_click') {
        return { content: [{ type: 'text', text: JSON.stringify({ ok: true, winId: 3, url: 'https://colab.research.google.com/drive/1', pageChanges: { domChanged: false, urlChanged: false } }) }] };
      }
      if (name === 'browser_scroll') {
        return { isError: true, content: [{ type: 'text', text: JSON.stringify({ ok: false, error: 'INVALID_TARGET' }) }] };
      }
      if (name === 'browser_key') {
        return { content: [{ type: 'text', text: JSON.stringify({ ok: true, winId: 3, url: 'https://colab.research.google.com/drive/1', pageChanges: { domChanged: false, urlChanged: false } }) }] };
      }
      if (name === 'browser_request_takeover') {
        return { content: [{ type: 'text', text: JSON.stringify({ ok: true, winId: 3, takeoverId: 'tk_99', status: 'completed' }) }] };
      }
      return { content: [{ type: 'text', text: JSON.stringify({ ok: true }) }] };
    },
    emitEvent: (ev) => events.push(ev),
    streamImpl: async ({ messages }) => {
      for (const m of messages) {
        if (m.role === 'tool' && !toolResultTexts.includes(m.content)) toolResultTexts.push(m.content);
      }
      llmTurn += 1;
      if (llmTurn === 1) {
        return { content: '', toolCalls: [{ id: 'tc1', name: 'browser_click', args: { winId: 'colab', ref: 'e1' }, argumentsJson: '{"winId":"colab","ref":"e1"}' }] };
      }
      if (llmTurn === 2) {
        // Premature takeover after only 1 strategy (using alias "colab")
        return { content: '', toolCalls: [{ id: 'tc2', name: 'browser_request_takeover', args: { winId: 'colab', reason: '按钮点不动' }, argumentsJson: '{"winId":"colab","reason":"按钮点不动"}' }] };
      }
      if (llmTurn === 3) {
        // Failed tool call (must not unlock gate) followed by 2 consecutive silent no-ops (click + key -> consecutiveNoops: 2)
        return {
          content: '',
          toolCalls: [
            { id: 'tc3', name: 'browser_scroll', args: { winId: 'colab', dy: 200 }, argumentsJson: '{"winId":"colab","dy":200}' },
            { id: 'tc4', name: 'browser_click', args: { winId: 'colab', ref: 'e1' }, argumentsJson: '{"winId":"colab","ref":"e1"}' },
            { id: 'tc5', name: 'browser_key', args: { winId: 'colab', key: 'Enter' }, argumentsJson: '{"winId":"colab","key":"Enter"}' },
          ],
        };
      }
      if (llmTurn === 4) {
        // Now 2 valid strategies (ax_click + keyboard) exist on winId 3 -> omitted winId takeover allowed
        return { content: '', toolCalls: [{ id: 'tc6', name: 'browser_request_takeover', args: { reason: '两种方式均无效' }, argumentsJson: '{"reason":"两种方式均无效"}' }] };
      }
      return { content: '已完成处理。', toolCalls: [] };
    },
  });

  const runRes = await orch.runTurn({ sessionId: 's-pdca', userPrompt: '运行 Colab 单元格', history: [] });
  assert.equal(runRes.ok, true);
  assert.equal(events.some(e => e.type === 'takeover_gated'), true, 'premature takeover must emit takeover_gated');
  assert.equal(mcpCalls.filter(c => c.name === 'browser_request_takeover').length, 1, 'only the 2nd takeover after 2 valid strategies should reach MCP');

  const clickRes = JSON.parse(toolResultTexts.find(t => t.includes('"consecutiveNoops":1')) || '{}');
  assert.equal(clickRes._postCheck?.effect, 'no_visible_change');
  const keyRes = JSON.parse(toolResultTexts.find(t => t.includes('"consecutiveNoops":2')) || '{}');
  assert.equal(keyRes._postCheck?.consecutiveNoops, 2, 'browser_key silent no-op must escalate consecutiveNoops to 2');

  const changedObj = { ok: true, pageChanges: { domChanged: false, urlChanged: false, valueChanged: true } };
  assert.equal(augmentPostCheckResult('browser_type', true, JSON.stringify(changedObj), changedObj, 1), JSON.stringify(changedObj));
});

test('PDCA local v1 integration: orchestrator captures Check hard signals and injects local:* pitfalls only for local routes', async () => {
  const { createAgentOrchestrator } = require('../src/main/panvo-agent');
  const { createPlaybookManager } = require('../src/main/agent-playbook');
  const { createAgentRouter } = require('../src/main/agent-router');

  const pbMgr = createPlaybookManager();
  const router = createAgentRouter({ playbookManager: pbMgr });
  const t0 = Date.now();

  // Seed a learned local:skill anti-pattern (SIZE_LIMIT)
  pbMgr.recordAntiPatternsFromRun({
    now: t0,
    toolSteps: [
      { tool: 'agent_install_skill', ok: false, error: 'Download exceeds 25 MB limit', errorCategory: 'SIZE_LIMIT' },
      { tool: 'agent_install_skill', ok: true, args: { source: 'small-skill' } },
    ],
  });

  // 1. Local route turn: injects [Local Tool Pitfalls (Learned)] into current user message and captures exitCode + errorCategory in Check
  let capturedLocalSystem = '';
  let capturedLocalUser = '';
  let completedRec = null;
  let turnCall = 0;
  const orch = createAgentOrchestrator({
    getConfig: () => ({ provider: 'deepseek', model: 'deepseek-chat', apiKey: 'sk-test-local', localExecEnabled: true }),
    getApiKey: () => 'sk-test-local',
    getToolDefinitions: () => [],
    planRoute: (input) => router.planRoute(input),
    getDomainAntiPatterns: (host, limit) => pbMgr.getAntiPatternsForHost(host, limit, t0 + 1000),
    getLocalAntiPatterns: (domain, limit) => pbMgr.getAntiPatternsForLocal(domain, limit, t0 + 1000),
    callMcpTool: async () => ({ content: [{ type: 'text', text: '{}' }] }),
    callInternalTool: async (name) => {
      if (name === 'agent_install_skill') {
        return { ok: false, exitCode: 1, error: 'No skills matched filter [demo]' };
      }
      return { ok: true };
    },
    onRunComplete: (rec) => { completedRec = rec; },
    streamImpl: async ({ messages }) => {
      turnCall += 1;
      if (turnCall === 1) {
        capturedLocalSystem = String(messages[0]?.content || '');
        const lastUser = messages[messages.length - 1];
        capturedLocalUser = typeof lastUser?.content === 'string' ? lastUser.content : '';
        return {
          content: '',
          toolCalls: [{ id: 'tc_loc_1', name: 'agent_install_skill', args: { source: 'demo' } }],
        };
      }
      return { content: '安装失败，未找到匹配技能。', toolCalls: [] };
    },
  });

  const localRes = await orch.runTurn({
    sessionId: 's-loc-1',
    userMessage: '帮我安装 demo skill',
    historyMessages: [],
  });
  assert.equal(localRes.ok, true);
  assert.equal(capturedLocalSystem.includes('[Local Tool Pitfalls (Learned)]'), false, 'dynamic local pitfalls must stay out of system prompt');
  assert.ok(capturedLocalUser.includes('[Local Tool Pitfalls (Learned)]'), 'local route must inject learned local pitfalls into current user message');
  assert.ok(capturedLocalUser.includes('SIZE_LIMIT'), 'local pitfall hint must match local:skill');
  assert.equal(capturedLocalUser.includes('[Domain Pitfalls (Learned)]'), false, 'local route must not inject web domain pitfalls');
  assert.equal(completedRec.routeChannel, 'local');
  assert.equal(completedRec.routeDomain, 'local:skill');
  assert.equal(completedRec.checkOutcome, 'warning', 'failed local tool must set checkOutcome to warning');
  assert.equal(completedRec.steps[0].exitCode, 1);
  assert.equal(completedRec.steps[0].errorCategory, 'NOT_FOUND');

  // 2. Pure web turn: MUST NOT inject [Local Tool Pitfalls (Learned)]
  let capturedWebSystem = '';
  let capturedWebUser = '';
  const webOrch = createAgentOrchestrator({
    getConfig: () => ({ provider: 'deepseek', model: 'deepseek-chat', apiKey: 'sk-test-web' }),
    getApiKey: () => 'sk-test-web',
    getToolDefinitions: () => [],
    planRoute: (input) => router.planRoute(input),
    getDomainAntiPatterns: (host, limit) => pbMgr.getAntiPatternsForHost(host, limit, t0 + 1000),
    getLocalAntiPatterns: (domain, limit) => pbMgr.getAntiPatternsForLocal(domain, limit, t0 + 1000),
    callMcpTool: async () => ({ content: [{ type: 'text', text: '{}' }] }),
    streamImpl: async ({ messages }) => {
      capturedWebSystem = String(messages[0]?.content || '');
      const lastUser = messages[messages.length - 1];
      capturedWebUser = typeof lastUser?.content === 'string' ? lastUser.content : '';
      return { content: '已查看页面。', toolCalls: [] };
    },
  });
  await webOrch.runTurn({
    sessionId: 's-web-1',
    userMessage: '打开 https://example.com 点击登录按钮',
    historyMessages: [],
  });
  assert.equal(capturedWebSystem.includes('[Local Tool Pitfalls (Learned)]'), false, 'pure web task must never receive local:* pitfalls in system');
  assert.equal(capturedWebUser.includes('[Local Tool Pitfalls (Learned)]'), false, 'pure web task must never receive local:* pitfalls in user');
});

test('Prefix cache stability: stepped batch compaction preserves intermediate prefixes & multi-turn topic switch keeps byte-identical system prompt', async () => {
  const { createAgentOrchestrator, compactMessagesForLlm } = require('../src/main/panvo-agent');
  const { createPlaybookManager } = require('../src/main/agent-playbook');
  const { createAgentRouter } = require('../src/main/agent-router');

  // 1. Stepped batch compaction (default keepRecent=8, batchSize=8):
  // Steps 1..15 -> 0 compacted (pure append); step 16 -> first 8 compacted; steps 17..23 -> prefix identical to step 16
  const big = 'Z'.repeat(1200);
  const buildChain = (n) => {
    const arr = [{ role: 'system', content: 'sys' }, { role: 'user', content: 'go' }];
    for (let i = 1; i <= n; i++) {
      arr.push({ role: 'assistant', content: null, tool_calls: [{ id: `t${i}`, type: 'function', function: { name: 'browser_snapshot', arguments: '{}' } }] });
      arr.push({ role: 'tool', tool_call_id: `t${i}`, content: `step-${i}:${big}` });
    }
    return arr;
  };

  const c15 = compactMessagesForLlm(buildChain(15));
  const t15 = c15.filter(m => m.role === 'tool');
  assert.equal(t15.every(m => !m.content.includes('earlier tool output compacted')), true, 'steps 9..15 must not rewrite any earlier tool message');

  const c16 = compactMessagesForLlm(buildChain(16));
  const t16 = c16.filter(m => m.role === 'tool');
  assert.equal(t16.slice(0, 8).every(m => m.content.includes('earlier tool output compacted')), true, 'step 16 must compact first batch of 8');
  assert.equal(t16.slice(8).every(m => !m.content.includes('earlier tool output compacted')), true, 'step 16 must keep latest 8 uncompacted');

  const c20 = compactMessagesForLlm(buildChain(20));
  assert.deepEqual(c20.slice(0, c16.length), c16, 'steps 17..23 must preserve byte-identical prefix from step 16');

  // Visual batch compaction: 3 visual messages -> 0 omitted; 4 -> first 2 omitted; 5 -> prefix identical to 4
  const mkVis = (k) => ({ role: 'user', _syntheticToolVisual: true, content: [{ type: 'text', text: `v${k}` }, { type: 'image_url', image_url: { url: `data:image/png;base64,${k}` } }] });
  const v3 = compactMessagesForLlm([mkVis(1), mkVis(2), mkVis(3)]);
  assert.equal(v3[0].content[1].type, 'image_url', '3 visual messages must not rewrite prefix before batch size 2 is reached');
  const v4 = compactMessagesForLlm([mkVis(1), mkVis(2), mkVis(3), mkVis(4)]);
  assert.equal(v4[0].content[1].type, 'text');
  assert.equal(v4[1].content[1].type, 'text');
  assert.equal(v4[2].content[1].type, 'image_url');
  const v5 = compactMessagesForLlm([mkVis(1), mkVis(2), mkVis(3), mkVis(4), mkVis(5)]);
  assert.deepEqual(v5.slice(0, 4), v4, '5th visual message must keep prefix identical to 4th');

  // 2. Multi-turn topic switch keeps byte-identical system prompt while injecting dynamic context into current user message
  const pbMgr = createPlaybookManager();
  const router = createAgentRouter({ playbookManager: pbMgr });
  const now = Date.now();
  pbMgr.recordAntiPatternsFromRun({
    now,
    toolSteps: [
      { tool: 'agent_install_skill', ok: false, error: 'Download exceeds 25 MB limit', errorCategory: 'SIZE_LIMIT' },
      { tool: 'agent_install_skill', ok: true, args: { source: 'ok' } },
    ],
  });

  let activeWins = [{ winId: 1, alias: 'bili', url: 'https://www.bilibili.com', title: 'B站', ownerClientId: 'panvo_agent' }];
  const capturedTurns = [];
  const orch = createAgentOrchestrator({
    getConfig: () => ({ provider: 'deepseek', model: 'deepseek-flash', memoryEnabled: false }),
    getApiKey: () => 'sk-test-cache',
    getSkillsText: (q) => (q.includes('skill') ? 'Skill-A: install helper' : 'Skill-B: web helper'),
    getAiWindows: () => activeWins,
    getToolDefinitions: () => [],
    planRoute: (input) => router.planRoute(input),
    getDomainAntiPatterns: (host, limit) => pbMgr.getAntiPatternsForHost(host, limit, now + 1000),
    getLocalAntiPatterns: (domain, limit) => pbMgr.getAntiPatternsForLocal(domain, limit, now + 1000),
    callMcpTool: async () => ({ content: [{ type: 'text', text: '{}' }] }),
    streamImpl: async ({ messages }) => {
      const last = messages[messages.length - 1];
      capturedTurns.push({
        system: String(messages[0]?.content || ''),
        user: typeof last?.content === 'string' ? last.content : String(last?.content?.[0]?.text || ''),
      });
      return { content: 'ok', toolCalls: [] };
    },
  });

  await orch.runTurn({ sessionId: 's-cache', userMessage: '帮我安装一个 skill', historyMessages: [] });
  activeWins = [{ winId: 2, alias: 'gh', url: 'https://github.com/trending', title: 'GitHub', ownerClientId: 'panvo_agent' }];
  await orch.runTurn({
    sessionId: 's-cache',
    userMessage: '打开 https://github.com/trending 看看热门项目',
    historyMessages: [
      { role: 'user', content: '帮我安装一个 skill' },
      { role: 'assistant', content: 'ok' },
    ],
  });

  assert.equal(capturedTurns.length, 2);
  assert.equal(capturedTurns[0].system, capturedTurns[1].system, 'system prompt must remain byte-identical across topic/window/skill switches');
  assert.ok(capturedTurns[0].user.includes('Skill-A') && capturedTurns[0].user.includes('winId=1') && capturedTurns[0].user.includes('[PDCA Route Plan]') && capturedTurns[0].user.includes('[Local Tool Pitfalls (Learned)]'));
  assert.ok(capturedTurns[1].user.includes('Skill-B') && capturedTurns[1].user.includes('winId=2'));
  assert.equal(capturedTurns[1].user.includes('[Local Tool Pitfalls (Learned)]'), false);
});

test('per-provider config persistence: switching LLM and cloud voice providers preserves baseUrl, model, and voiceId', () => {
  const electron = require('electron');
  const prevIpcMain = electron.ipcMain;
  const prevSafeStorage = electron.safeStorage;
  const prevAppGetPath = electron.app?.getPath;
  const handlers = new Map();
  const panvoAgentPath = require.resolve('../src/main/panvo-agent');
  const agentOrbPath = require.resolve('../src/main/agent-orb');
  const prevCached = require.cache[panvoAgentPath];
  const prevOrbCached = require.cache[agentOrbPath];
  try {
    electron.ipcMain = {
      handle: (ch, fn) => handlers.set(ch, fn),
      on: () => {},
    };
    electron.safeStorage = {
      isEncryptionAvailable: () => true,
      encryptString: (s) => Buffer.from(`ENC::${s}`, 'utf8'),
      decryptString: (b) => Buffer.from(b).toString('utf8').replace(/^ENC::/, ''),
    };
    if (electron.app) electron.app.getPath = () => '';
    delete require.cache[agentOrbPath];
    delete require.cache[panvoAgentPath];
    const { initPanvoAgent, enableVoiceFromLlmConfig } = require('../src/main/panvo-agent');
    const { normalizeAgentConfig, toPublicAgentConfig } = require('../src/main/agent-providers');
    const mockStore = { settings: {} };
    initPanvoAgent({
      store: mockStore,
      saveStore: () => {},
      assertMainSender: () => {},
    });

    const saveCfg = handlers.get('agent:save-config');
    assert.equal(typeof saveCfg, 'function');

    // 1. Configure Custom LLM provider with custom baseUrl, model, and API key
    let res = saveCfg({}, { provider: 'custom' });
    assert.equal(res.ok, true);
    assert.equal(res.config.provider, 'custom');
    assert.equal(res.config.baseUrl, '');

    res = saveCfg({}, {
      baseUrl: 'https://my-gateway.example.com/v1/',
      model: 'deepseek-v4.1-flash',
      apiKey: 'ak_custom_12345678',
    });
    assert.equal(res.ok, true);
    assert.equal(res.config.baseUrl, 'https://my-gateway.example.com/v1');
    assert.equal(res.config.model, 'deepseek-v4.1-flash');
    assert.equal(res.config.hasApiKey, true);

    // 2. Switch to DeepSeek and choose non-default model + custom proxy URL
    res = saveCfg({}, { provider: 'deepseek' });
    assert.equal(res.config.provider, 'deepseek');
    assert.equal(res.config.baseUrl, 'https://api.deepseek.com/v1');
    assert.equal(res.config.model, 'deepseek-chat');

    res = saveCfg({}, { baseUrl: 'https://ds-proxy.example.com/v1', model: 'deepseek-reasoner' });
    assert.equal(res.config.baseUrl, 'https://ds-proxy.example.com/v1');
    assert.equal(res.config.model, 'deepseek-reasoner');

    // 3. Switch to Ollama and customize endpoint + model
    res = saveCfg({}, { provider: 'ollama' });
    assert.equal(res.config.provider, 'ollama');
    assert.equal(res.config.baseUrl, 'http://127.0.0.1:11434/v1');
    res = saveCfg({}, { baseUrl: 'http://192.168.1.50:11434/v1', model: 'llama3.3:70b' });
    assert.equal(res.config.baseUrl, 'http://192.168.1.50:11434/v1');
    assert.equal(res.config.model, 'llama3.3:70b');

    // 4. Switch back to Custom -> must restore baseUrl, model, and API key
    res = saveCfg({}, { provider: 'custom' });
    assert.equal(res.config.provider, 'custom');
    assert.equal(res.config.baseUrl, 'https://my-gateway.example.com/v1');
    assert.equal(res.config.model, 'deepseek-v4.1-flash');
    assert.equal(res.config.hasApiKey, true);

    // 5. Switch back to DeepSeek and Ollama -> each must restore its own saved baseUrl & model
    res = saveCfg({}, { provider: 'deepseek' });
    assert.equal(res.config.baseUrl, 'https://ds-proxy.example.com/v1');
    assert.equal(res.config.model, 'deepseek-reasoner');

    res = saveCfg({}, { provider: 'ollama' });
    assert.equal(res.config.baseUrl, 'http://192.168.1.50:11434/v1');
    assert.equal(res.config.model, 'llama3.3:70b');

    // 6. Cloud Voice providers: customize Fish and Doubao, switch back and forth
    res = saveCfg({}, {
      voiceCloudProvider: 'fish',
      voiceCloudBaseUrl: 'https://fish-proxy.example.com',
      voiceCloudModel: 's3-pro',
      voiceCloudVoiceId: 'custom-fish-voice-001',
    });
    assert.equal(res.config.voiceCloudProvider, 'fish');
    assert.equal(res.config.voiceCloudBaseUrl, 'https://fish-proxy.example.com');
    assert.equal(res.config.voiceCloudModel, 's3-pro');
    assert.equal(res.config.voiceCloudVoiceId, 'custom-fish-voice-001');

    res = saveCfg({}, { voiceCloudProvider: 'doubao' });
    assert.equal(res.config.voiceCloudProvider, 'doubao');
    res = saveCfg({}, {
      voiceCloudBaseUrl: 'https://openspeech.bytedance.com',
      voiceCloudModel: 'doubao-seed-tts-2.0',
      voiceCloudVoiceId: 'zh_female_vv_uranus_bigtts',
    });
    assert.equal(res.config.voiceCloudModel, 'doubao-seed-tts-2.0');

    res = saveCfg({}, { voiceCloudProvider: 'fish' });
    assert.equal(res.config.voiceCloudBaseUrl, 'https://fish-proxy.example.com');
    assert.equal(res.config.voiceCloudModel, 's3-pro');
    assert.equal(res.config.voiceCloudVoiceId, 'custom-fish-voice-001');

    res = saveCfg({}, { voiceCloudProvider: 'doubao' });
    assert.equal(res.config.voiceCloudBaseUrl, 'https://openspeech.bytedance.com');
    assert.equal(res.config.voiceCloudModel, 'doubao-seed-tts-2.0');
    assert.equal(res.config.voiceCloudVoiceId, 'zh_female_vv_uranus_bigtts');

    // 7. Public config does not expose internal per-provider maps
    const pub = toPublicAgentConfig(normalizeAgentConfig(mockStore.settings.panvoAgent));
    assert.equal(pub.providerConfigs, undefined);
    assert.equal(pub.voiceCloudConfigs, undefined);

    // 8. enableVoiceFromLlmConfig preserves existing voiceCloudConfigs and restores saved target config
    const enabledRes = enableVoiceFromLlmConfig({
      provider: 'minimax',
      providerKeys: { minimax: { encryptedApiKey: 'enc:v1:FAKE_MM', keyHint: 'sk-m***1234' } },
      voiceCloudProvider: 'fish',
      voiceCloudBaseUrl: 'https://fish-proxy.example.com',
      voiceCloudModel: 's3-pro',
      voiceCloudVoiceId: 'custom-fish-voice-001',
      voiceCloudConfigs: {
        minimax: {
          baseUrl: 'https://minimax-proxy.example.com',
          model: 'speech-2.6-hd',
          voiceId: 'male-qn-qingse',
        },
      },
    });
    assert.equal(enabledRes.ok, true);
    assert.equal(enabledRes.nextConfig.voiceCloudProvider, 'minimax');
    assert.equal(enabledRes.nextConfig.voiceCloudBaseUrl, 'https://minimax-proxy.example.com');
    assert.equal(enabledRes.nextConfig.voiceCloudModel, 'speech-2.6-hd');
    assert.equal(enabledRes.nextConfig.voiceCloudVoiceId, 'male-qn-qingse');
    assert.deepEqual(enabledRes.nextConfig.voiceCloudConfigs.fish, {
      baseUrl: 'https://fish-proxy.example.com',
      model: 's3-pro',
      voiceId: 'custom-fish-voice-001',
    });

    // 9. Renderer settings provider switch must not overwrite baseUrl or model with preset defaults
    const settingsSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'renderer', 'ai-agent-settings.js'), 'utf8');
    const provSwitchMatch = settingsSrc.match(/pSel\.onchange\s*=\s*async\s*\(\)\s*=>\s*\{[\s\S]{0,2000}\};/);
    assert.ok(provSwitchMatch, 'pSel.onchange handler must exist');
    assert.equal(provSwitchMatch[0].includes('patch.baseUrl'), false, 'pSel.onchange must not overwrite baseUrl on provider switch');
    assert.equal(provSwitchMatch[0].includes('patch.model'), false, 'pSel.onchange must not overwrite model on provider switch');

    // 10. Multiple custom providers & atomic prevBaseUrl/prevModel flush on switch
    const addRes1 = saveCfg({}, { addCustomProvider: { name: 'OpenRouter' } });
    assert.equal(addRes1.ok, true);
    const cp1Id = addRes1.config.provider;
    assert.ok(cp1Id.startsWith('custom_'));
    saveCfg({}, { baseUrl: 'https://openrouter.ai/api/v1', model: 'anthropic/claude-3.7-sonnet', apiKey: 'sk-or-111122223333' });

    const addRes2 = saveCfg({}, { addCustomProvider: { name: 'SiliconFlow' } });
    assert.equal(addRes2.ok, true);
    const cp2Id = addRes2.config.provider;
    assert.notEqual(cp2Id, cp1Id);
    assert.equal(addRes2.config.customProviders.length, 2);

    // Switch back to cp1 while atomically flushing cp2's unsaved baseUrl/model via prevBaseUrl/prevModel
    const backCp1 = saveCfg({}, {
      provider: cp1Id,
      prevBaseUrl: 'https://api.siliconflow.cn/v1',
      prevModel: 'Qwen/Qwen2.5-72B',
    });
    assert.equal(backCp1.config.provider, cp1Id);
    assert.equal(backCp1.config.baseUrl, 'https://openrouter.ai/api/v1');
    assert.equal(backCp1.config.model, 'anthropic/claude-3.7-sonnet');
    assert.equal(backCp1.config.hasApiKey, true);

    const backCp2 = saveCfg({}, { provider: cp2Id });
    assert.equal(backCp2.config.baseUrl, 'https://api.siliconflow.cn/v1');
    assert.equal(backCp2.config.model, 'Qwen/Qwen2.5-72B');

    const delRes = saveCfg({}, { deleteCustomProvider: cp2Id });
    assert.equal(delRes.ok, true);
    assert.equal(delRes.config.provider, 'deepseek');
    assert.equal(delRes.config.customProviders.length, 1);
  } finally {
    electron.ipcMain = prevIpcMain;
    electron.safeStorage = prevSafeStorage;
    if (electron.app) electron.app.getPath = prevAppGetPath;
    if (prevOrbCached) require.cache[agentOrbPath] = prevOrbCached;
    else delete require.cache[agentOrbPath];
    if (prevCached) require.cache[panvoAgentPath] = prevCached;
    else delete require.cache[panvoAgentPath];
  }
});

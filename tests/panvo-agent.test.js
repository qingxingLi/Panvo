'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  PROVIDER_PRESETS,
  normalizeAgentConfig,
  toPublicAgentConfig,
  encryptApiKey,
  decryptApiKey,
  scrubSecretFromText,
  classifyProviderError,
  testProviderConnection,
} = require('../src/main/agent-providers');
const {
  ALLOWED_AGENT_TOOLS,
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

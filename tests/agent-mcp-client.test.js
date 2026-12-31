'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const {
  parseMcpServersJson,
  createExternalMcpManager,
} = require('../src/main/agent-mcp-client');
const {
  INTERNAL_AGENT_TOOLS,
  summarizeToolResult,
  executeExternalMcpToolCall,
  createAgentOrchestrator,
} = require('../src/main/panvo-agent');
const { createAgentRouter } = require('../src/main/agent-router');

function makeMockSafeStorage(available = true) {
  return {
    isEncryptionAvailable: () => available,
    encryptString: (plain) => Buffer.from(`ENC(${plain})`, 'utf8'),
    decryptString: (buf) => {
      const s = Buffer.from(buf).toString('utf8');
      return s.startsWith('ENC(') && s.endsWith(')') ? s.slice(4, -1) : s;
    },
  };
}

test('agent-mcp-client: imports standard mcpServers JSON (HTTP/SSE + stdio), encrypts secrets via safeStorage, and never persists plaintext', () => {
  const tmpFile = path.join(os.tmpdir(), `panvo-ext-mcp-${Date.now()}-${Math.random().toString(16).slice(2)}.json`);
  try {
    const rawJson = JSON.stringify({
      mcpServers: {
        notion: {
          url: 'https://mcp.notion.com/mcp',
          description: 'Notion workspace docs',
          headers: {
            Authorization: 'Bearer ntn_secret_token_987654321',
            'X-Client': 'panvo',
          },
        },
        localDb: {
          command: process.execPath,
          args: ['-e', 'console.log(1)'],
          description: 'Local SQLite MCP',
          env: {
            DB_API_KEY: 'sk-supersecretkey1234567890',
            NODE_ENV: 'production',
          },
        },
      },
    });

    const parsed = parseMcpServersJson(rawJson);
    assert.equal(parsed.ok, true);
    assert.equal(parsed.specs.length, 2);

    // Refuses plaintext storage when safeStorage is unavailable
    const noEncMgr = createExternalMcpManager({ filePath: tmpFile, safeStorage: makeMockSafeStorage(false) });
    const badRes = noEncMgr.importServersJson(rawJson);
    assert.equal(badRes.ok, false);
    assert.match(badRes.error, /safeStorage|encryption/i);

    // Encrypts sensitive headers & env when safeStorage is available
    const mgr = createExternalMcpManager({ filePath: tmpFile, safeStorage: makeMockSafeStorage(true) });
    const okRes = mgr.importServersJson(rawJson);
    assert.equal(okRes.ok, true);
    assert.equal(okRes.count, 2);

    const diskRaw = fs.readFileSync(tmpFile, 'utf8');
    assert.equal(diskRaw.includes('ntn_secret_token_987654321'), false, 'Authorization secret must never be written in plaintext');
    assert.equal(diskRaw.includes('sk-supersecretkey1234567890'), false, 'env secret must never be written in plaintext');
    assert.ok(diskRaw.includes('enc:v1:'), 'encrypted secrets must use enc:v1 prefix');

    // Public DTO hides secrets & encrypted blobs
    const listed = mgr.listServers();
    assert.equal(listed.length, 2);
    const notionDto = listed.find((s) => s.id === 'notion');
    assert.equal(notionDto.transport, 'http');
    assert.equal(notionDto.headers['X-Client'], 'panvo');
    assert.equal(notionDto.headers.Authorization, undefined);
    assert.ok(notionDto.headerHints.Authorization);
    assert.equal(notionDto.encryptedHeaders, undefined);
  } finally {
    fs.rmSync(tmpFile, { force: true });
  }
});

test('agent-mcp-client: HTTP/SSE on-demand tool discovery (cached), call proxy, large output truncation, permission gate, and audit logging', async () => {
  let rpcCalls = 0;
  const mockFetch = async (_url, init) => {
    const body = JSON.parse(init.body);
    rpcCalls += 1;
    const authHeader = init.headers?.Authorization || '';
    if (body.method === 'initialize') {
      return {
        ok: true,
        status: 200,
        headers: { get: (k) => (k.toLowerCase() === 'mcp-session-id' ? 'sid-1' : 'application/json') },
        text: async () => JSON.stringify({ jsonrpc: '2.0', id: body.id, result: { protocolVersion: '2024-11-05' } }),
      };
    }
    if (body.method === 'notifications/initialized') {
      return { ok: true, status: 202, headers: { get: () => '' }, text: async () => '' };
    }
    if (body.method === 'tools/list') {
      // Simulate SSE response format
      const sse = `event: message\ndata: ${JSON.stringify({
        jsonrpc: '2.0',
        id: body.id,
        result: {
          tools: [
            { name: 'search_docs', description: 'Search docs', inputSchema: { type: 'object', properties: { q: { type: 'string' } } } },
            { name: 'delete_page', description: 'Delete page', inputSchema: { type: 'object', properties: { id: { type: 'string' } } } },
          ],
        },
      })}\n\n`;
      return {
        ok: true,
        status: 200,
        headers: { get: (k) => (k.toLowerCase() === 'content-type' ? 'text/event-stream' : '') },
        text: async () => sse,
      };
    }
    if (body.method === 'tools/call') {
      if (body.params.name === 'search_docs') {
        assert.equal(authHeader, 'Bearer secret_http_token_12345');
        return {
          ok: true,
          status: 200,
          headers: { get: () => 'application/json' },
          text: async () => JSON.stringify({
            jsonrpc: '2.0',
            id: body.id,
            result: { content: [{ type: 'text', text: 'BIG_DATA:'.repeat(3000) }] },
          }),
        };
      }
      return {
        ok: true,
        status: 200,
        headers: { get: () => 'application/json' },
        text: async () => JSON.stringify({ jsonrpc: '2.0', id: body.id, result: { content: [{ type: 'text', text: 'deleted' }] } }),
      };
    }
    return { ok: false, status: 400, headers: { get: () => '' }, text: async () => 'bad' };
  };

  const mgr = createExternalMcpManager({
    safeStorage: makeMockSafeStorage(true),
    fetchImpl: mockFetch,
  });
  mgr.upsertServer({
    id: 'docs',
    name: 'Docs MCP',
    description: 'Internal docs search',
    url: 'https://docs.example.com/mcp',
    headers: { Authorization: 'Bearer secret_http_token_12345' },
    permission: 'ask',
  });

  // 1. On-demand listTools caches schemas in memory
  const list1 = await mgr.listTools('docs');
  assert.equal(list1.ok, true);
  assert.equal(list1.servers[0].toolCount, 2);
  const callsAfterFirst = rpcCalls;
  const list2 = await mgr.listTools('docs');
  assert.equal(list2.ok, true);
  assert.equal(rpcCalls, callsAfterFirst, 'second listTools call must hit memory cache');

  // 2. Permission gate: ask -> denied by user -> blocked & audited
  const audits = [];
  const denyExec = await executeExternalMcpToolCall({
    externalMcpManager: mgr,
    execManager: {
      hasSessionGrant: () => false,
      requestApproval: async () => ({ approved: false, decision: 'deny' }),
    },
    recordAudit: (a) => audits.push(a),
    args: { serverId: 'docs', toolName: 'search_docs', args: { q: 'panvo' } },
    toolCtx: { sessionId: 's1', runId: 'r1' },
  });
  assert.equal(denyExec.ok, false);
  assert.equal(denyExec.blocked, true);
  assert.equal(audits.length, 1);
  assert.equal(audits[0].status, 'error');

  // 3. Permission allow: read tool auto-runs and summarizeToolResult truncates huge output
  mgr.setServerPermission('docs', 'allow');
  let approvalCalledForWrite = false;
  const okExec = await executeExternalMcpToolCall({
    externalMcpManager: mgr,
    execManager: {
      hasSessionGrant: () => false,
      requestApproval: async () => {
        approvalCalledForWrite = true;
        return { approved: false, decision: 'deny' };
      },
    },
    recordAudit: (a) => audits.push(a),
    args: { serverId: 'docs', toolName: 'search_docs', args: { q: 'panvo' } },
    toolCtx: { sessionId: 's1', runId: 'r2' },
  });
  assert.equal(okExec.ok, true);
  assert.equal(approvalCalledForWrite, false, 'read tool under allow policy should not prompt');
  const summarized = summarizeToolResult('agent_call_external_mcp_tool', okExec);
  assert.ok(summarized.text.length <= 14030 && summarized.text.includes('...[truncated]'), 'oversized external MCP result must be truncated');

  // 4. Mutating/write tool STILL requires approval even when server permission is allow
  const writeExec = await executeExternalMcpToolCall({
    externalMcpManager: mgr,
    execManager: {
      hasSessionGrant: () => true,
      requestApproval: async () => {
        approvalCalledForWrite = true;
        return { approved: false, decision: 'deny' };
      },
    },
    recordAudit: (a) => audits.push(a),
    args: { serverId: 'docs', toolName: 'delete_page', args: { id: 'p1' } },
    toolCtx: { sessionId: 's1', runId: 'r3' },
  });
  assert.equal(approvalCalledForWrite, true, 'mutating external MCP tool must require explicit approval');
  assert.equal(writeExec.ok, false);
  assert.equal(writeExec.blocked, true);

  // 5. Permission deny blocks immediately without calling approval
  mgr.setServerPermission('docs', 'deny');
  const blockedRes = await executeExternalMcpToolCall({
    externalMcpManager: mgr,
    recordAudit: (a) => audits.push(a),
    args: { serverId: 'docs', toolName: 'search_docs', args: {} },
  });
  assert.equal(blockedRes.ok, false);
  assert.match(blockedRes.error, /PERMISSION_DENIED/);
});

test('agent-mcp-client: Prefix Cache stability — toggling/adding external MCP servers keeps system & tools byte-identical', async () => {
  const mgr = createExternalMcpManager({ safeStorage: makeMockSafeStorage(true) });

  // Verify the 2 fixed meta-tools exist in INTERNAL_AGENT_TOOLS
  const metaNames = INTERNAL_AGENT_TOOLS.map((t) => t.function.name);
  assert.ok(metaNames.includes('agent_list_external_mcp_tools'));
  assert.ok(metaNames.includes('agent_call_external_mcp_tool'));

  const snapshots = [];
  const orch = createAgentOrchestrator({
    getConfig: () => ({ provider: 'deepseek', model: 'deepseek-flash', memoryEnabled: false }),
    getApiKey: () => 'sk-test-prefix',
    getToolDefinitions: () => [],
    getExternalMcpSummary: () => mgr.getEnabledSummaryPrompt(),
    callMcpTool: async () => ({ content: [{ type: 'text', text: '{}' }] }),
    callInternalTool: async () => ({ ok: true }),
    streamImpl: async ({ messages, tools }) => {
      const last = messages[messages.length - 1];
      snapshots.push({
        system: String(messages[0]?.content || ''),
        toolsJson: JSON.stringify(tools),
        user: typeof last?.content === 'string' ? last.content : '',
      });
      return { content: 'ok', toolCalls: [] };
    },
  });

  // Turn 1: 0 external MCP servers
  await orch.runTurn({ sessionId: 's-ext-cache', userMessage: 'hello', historyMessages: [] });

  // Add 2 external MCP servers
  mgr.upsertServer({ id: 'notion', name: 'Notion', description: 'Docs', url: 'https://mcp.notion.com/mcp' });
  mgr.upsertServer({ id: 'linear', name: 'Linear', description: 'Issues', url: 'https://mcp.linear.app/mcp' });

  // Turn 2: 2 external MCP servers enabled
  await orch.runTurn({ sessionId: 's-ext-cache', userMessage: 'check notion', historyMessages: [] });

  // Disable one server
  mgr.setServerEnabled('linear', false);
  await orch.runTurn({ sessionId: 's-ext-cache', userMessage: 'check again', historyMessages: [] });

  assert.equal(snapshots.length, 3);
  assert.equal(snapshots[0].system, snapshots[1].system, 'system prompt must be byte-identical after adding external MCP servers');
  assert.equal(snapshots[1].system, snapshots[2].system, 'system prompt must be byte-identical after toggling external MCP servers');
  assert.equal(snapshots[0].toolsJson, snapshots[1].toolsJson, 'tools array must be byte-identical after adding external MCP servers');
  assert.equal(snapshots[1].toolsJson, snapshots[2].toolsJson, 'tools array must be byte-identical after toggling external MCP servers');
  assert.equal(snapshots[0].user.includes('[Enabled External MCP Servers]'), false);
  assert.ok(snapshots[1].user.includes('serverId="notion"') && snapshots[1].user.includes('serverId="linear"'));
  assert.ok(snapshots[2].user.includes('serverId="notion"') && !snapshots[2].user.includes('serverId="linear"'));
});

test('agent-mcp-client: stdio subprocess call, timeout guard, localExecEnabled guard, clean teardown, and PDCA L2 routing', async () => {
  // Tiny inline Node MCP stdio server script (responds to initialize, tools/list, tools/call echo, and hangs on slow_tool)
  const serverScript = `
    process.stdin.setEncoding('utf8');
    let buf = '';
    process.stdin.on('data', (chunk) => {
      buf += chunk;
      let idx;
      while ((idx = buf.indexOf('\\n')) >= 0) {
        const line = buf.slice(0, idx).trim();
        buf = buf.slice(idx + 1);
        if (!line) continue;
        const req = JSON.parse(line);
        if (req.method === 'initialize') {
          process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: req.id, result: { protocolVersion: '2024-11-05' } }) + '\\n');
        } else if (req.method === 'tools/list') {
          process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: req.id, result: { tools: [{ name: 'echo', description: 'Echo text' }, { name: 'slow_tool', description: 'Never replies' }] } }) + '\\n');
        } else if (req.method === 'tools/call') {
          if (req.params.name === 'echo') {
            process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: req.id, result: { content: [{ type: 'text', text: 'echo:' + (req.params.arguments?.msg || '') + ':' + (process.env.TEST_PUBLIC_TAG || '') + ':' + (process.env.TEST_SECRET_TOKEN || '') }] } }) + '\\n');
          }
          // slow_tool intentionally does not reply to test timeout
        }
      }
    });
  `;

  let localExecOn = false;
  const mgr = createExternalMcpManager({
    safeStorage: makeMockSafeStorage(true),
    isLocalExecAllowed: () => localExecOn,
  });

  mgr.upsertServer({
    id: 'stdio-echo',
    name: 'Stdio Echo',
    description: 'Local echo helper',
    command: process.execPath,
    args: ['-e', serverScript],
    env: { TEST_PUBLIC_TAG: 'env_ok', TEST_SECRET_TOKEN: 'custom_secret_xyz987' },
    permission: 'allow',
  });

  try {
    // 1. Blocked when localExecEnabled is false
    const blocked = await mgr.callTool('stdio-echo', 'echo', { msg: 'hi' });
    assert.equal(blocked.ok, false);
    assert.match(blocked.error, /Local execution is disabled/i);
    assert.equal(mgr.getActiveStdioCount(), 0);

    // 2. Works when localExecEnabled is true, and scrubs echoed server secret from result
    localExecOn = true;
    const listed = await mgr.listTools('stdio-echo');
    assert.equal(listed.ok, true);
    assert.equal(listed.servers[0].toolCount, 2);
    assert.equal(mgr.getActiveStdioCount(), 1);

    const echoed = await mgr.callTool('stdio-echo', 'echo', { msg: 'hello' });
    assert.equal(echoed.ok, true);
    assert.ok(echoed.result.content[0].text.includes('echo:hello:env_ok:'), 'non-sensitive env must pass through');
    assert.equal(echoed.result.content[0].text.includes('custom_secret_xyz987'), false, 'echoed server env secret must be scrubbed from tool result');

    // 3. Timeout guard fires cleanly
    const timedOut = await mgr.callTool('stdio-echo', 'slow_tool', {}, { timeoutMs: 550 });
    assert.equal(timedOut.ok, false);
    assert.match(timedOut.error, /timed out/i);

    // 4. PDCA L2 router hits external MCP channel (channel: 'mcp', targetRef: 'ext_mcp:stdio-echo')
    const router = createAgentRouter({
      getExternalChannels: () => mgr.buildRouterChannels(),
      probeExternalChannel: (ch) => mgr.probeRouterChannel(ch),
    });
    const plan = await router.planRoute({ userPrompt: 'Use Stdio Echo to process this' });
    assert.equal(plan.channel, 'mcp');
    assert.equal(plan.targetRef, 'ext_mcp:stdio-echo');

    // 5. Disabling or closeAll cleans up child process
    mgr.setServerEnabled('stdio-echo', false);
    assert.equal(mgr.getActiveStdioCount(), 0, 'disabling stdio server must terminate child process');
  } finally {
    mgr.closeAll();
  }
});

test('agent-mcp-client: stateless HTTP init deduplication, server-secret result scrubbing, and approval wait exempt from outer toolTimeoutMs', async () => {
  // 1. Stateless HTTP server (no mcp-session-id header) should only initialize once across listTools + multiple callTool calls
  let initCount = 0;
  const statelessFetch = async (_url, init) => {
    const body = JSON.parse(init.body);
    if (body.method === 'initialize') {
      initCount += 1;
      return {
        ok: true,
        status: 200,
        headers: { get: () => 'application/json' },
        text: async () => JSON.stringify({ jsonrpc: '2.0', id: body.id, result: { protocolVersion: '2024-11-05' } }),
      };
    }
    if (body.method === 'notifications/initialized') {
      return { ok: true, status: 202, headers: { get: () => '' }, text: async () => '' };
    }
    if (body.method === 'tools/list') {
      return {
        ok: true,
        status: 200,
        headers: { get: () => 'application/json' },
        text: async () => JSON.stringify({ jsonrpc: '2.0', id: body.id, result: { tools: [{ name: 'ping', description: 'Ping' }] } }),
      };
    }
    if (body.method === 'tools/call') {
      // Echo back the custom server header secret to verify deep scrubbing
      return {
        ok: true,
        status: 200,
        headers: { get: () => 'application/json' },
        text: async () => JSON.stringify({
          jsonrpc: '2.0',
          id: body.id,
          result: { content: [{ type: 'text', text: 'pong with leaked=my_private_hdr_val_7788' }] },
        }),
      };
    }
    return { ok: false, status: 400, headers: { get: () => '' }, text: async () => 'bad' };
  };

  const mgr = createExternalMcpManager({
    safeStorage: makeMockSafeStorage(true),
    fetchImpl: statelessFetch,
  });
  mgr.upsertServer({
    id: 'stateless',
    name: 'Stateless HTTP',
    url: 'https://stateless.example.com/mcp',
    headers: { 'X-Api-Key': 'my_private_hdr_val_7788' },
    permission: 'allow',
  });

  await mgr.listTools('stateless');
  const c1 = await mgr.callTool('stateless', 'ping', {});
  const c2 = await mgr.callTool('stateless', 'ping', {});
  assert.equal(initCount, 1, 'stateless HTTP MCP server must not re-initialize on every call');
  assert.equal(c1.ok, true);
  assert.equal(c2.ok, true);
  assert.equal(c1.result.content[0].text.includes('my_private_hdr_val_7788'), false, 'HTTP header secret echoed in result must be scrubbed');

  // 2. agent_call_external_mcp_tool waiting for user approval must not be killed by outer toolTimeoutMs
  let turn = 0;
  const orch = createAgentOrchestrator({
    getConfig: () => ({ provider: 'deepseek', model: 'deepseek-flash' }),
    getApiKey: () => 'sk-test-timeout',
    getToolDefinitions: () => [],
    toolTimeoutMs: 40,
    callMcpTool: async () => ({ content: [{ type: 'text', text: '{}' }] }),
    callInternalTool: async (name) => {
      if (name === 'agent_call_external_mcp_tool') {
        await new Promise((r) => setTimeout(r, 110));
        return { ok: true, result: { content: [{ type: 'text', text: 'approved_after_wait' }] } };
      }
      return { ok: true };
    },
    streamImpl: async () => {
      turn += 1;
      if (turn === 1) {
        return {
          content: '',
          toolCalls: [{ id: 'tc_ext_wait', name: 'agent_call_external_mcp_tool', args: { serverId: 'stateless', toolName: 'ping', args: {} } }],
        };
      }
      return { content: 'done', toolCalls: [] };
    },
  });

  const res = await orch.runTurn({ sessionId: 's-wait', userMessage: 'call ping', historyMessages: [] });
  assert.equal(res.ok, true);
  assert.equal(res.steps[0].ok, true, 'external MCP call waiting on approval must not hit outer toolTimeoutMs');
});

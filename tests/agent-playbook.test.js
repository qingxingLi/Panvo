'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');

const {
  MAX_SCRIPT_CHARS,
  MAX_RESULT_BYTES,
  validateSafePageScript,
  buildSafeScriptWrapper,
  distillStepsFromTrace,
  classifyLocalToolSignal,
  sanitizeLocalHint,
  createPlaybookManager,
} = require('../src/main/agent-playbook');

const HTTPS = 'https' + '://';

test('agent-playbook: validateSafePageScript allows safe DOM scripts and blocks unsafe APIs', () => {
  assert.equal(validateSafePageScript('return Array.from(document.querySelectorAll("h1")).map(h => h.textContent);').ok, true);
  assert.equal(validateSafePageScript('').ok, false);
  assert.match(validateSafePageScript('x'.repeat(MAX_SCRIPT_CHARS + 1)).error, /SCRIPT_TOO_LARGE/);

  for (const bad of [
    'return document.cookie;',
    'return localStorage.getItem("tok");',
    'return sessionStorage.length;',
    'return indexedDB.databases();',
    'return fetch("/api/steal");',
    'return new XMLHttpRequest();',
    'return new WebSocket("ws://localhost:9999");',
    'return new EventSource("/sse");',
    'navigator.sendBeacon("/log", "x");',
    'return navigator.clipboard.readText();',
    'return eval("1+1");',
    'return new Function("return 1")();',
    'return import("./bad.js");',
    'window.open("/popup");',
    'document.write("<p>x</p>");',
  ]) {
    const r = validateSafePageScript(bad);
    assert.equal(r.ok, false, `Expected blocked script: ${bad}`);
    assert.match(r.error, /SCRIPT_UNSAFE/);
  }
});

test('agent-playbook: buildSafeScriptWrapper serializes and caps large outputs', async () => {
  const okRes = await vm.runInNewContext(buildSafeScriptWrapper('return { count: 3, items: ["a", "b"] };'), { JSON, String });
  assert.equal(okRes.ok, true);
  assert.equal(okRes.truncated, false);
  assert.deepEqual(okRes.value, { count: 3, items: ['a', 'b'] });

  const bigRes = await vm.runInNewContext(buildSafeScriptWrapper(`return "x".repeat(${MAX_RESULT_BYTES + 200});`), { JSON, String });
  assert.equal(bigRes.ok, true);
  assert.equal(bigRes.truncated, true);
  assert.equal(bigRes.originalLength, MAX_RESULT_BYTES + 200);
  assert.equal(bigRes.value.length, MAX_RESULT_BYTES);
  assert.equal(bigRes.value[0], 'x');
  assert.deepEqual(Object.keys(bigRes), ['ok', 'truncated', 'originalLength', 'value']);

  const circRes = await vm.runInNewContext(buildSafeScriptWrapper('const o = { a: 1 }; o.self = o; return o;'), { JSON, String });
  assert.equal(circRes.ok, false);
  assert.match(circRes.error, /SCRIPT_RESULT_NOT_SERIALIZABLE/);

  const undefRes = await vm.runInNewContext(buildSafeScriptWrapper('const a = 1;'), { JSON, String });
  assert.equal(undefRes.ok, true);
  assert.equal(undefRes.value, null);
});

test('agent-playbook: distillStepsFromTrace drops inspections, expands browser_batch, and redacts secrets', () => {
  const { steps, vars, host, pathPrefix } = distillStepsFromTrace([
    { tool: 'browser_open', ok: true, args: { url: HTTPS + 'demo.local/user/123456', alias: 'demo' } },
    { tool: 'browser_snapshot', ok: true, args: { winId: 1 } },
    { tool: 'browser_screenshot', ok: true, args: { winId: 1 } },
    {
      tool: 'browser_batch',
      ok: true,
      args: {
        winId: 1,
        steps: [
          { action: 'click', selector: '.edit-btn' },
          { action: 'type', selector: '#bio', text: 'Panvo test note', clear: true },
          { action: 'type', selector: '#api', text: 'sk-1234567890abcdefghijklmnop' },
          { action: 'paste', selector: '#pw', text: 'password=supersecret99' },
        ],
      },
    },
    { tool: 'browser_click', ok: false, args: { selector: '.broken' } },
  ]);

  assert.equal(host, 'demo.local');
  assert.equal(pathPrefix, '/user');
  assert.equal(steps.length, 5);
  assert.equal(steps[0].tool, 'browser_open');
  assert.equal(steps[1].tool, 'browser_click');
  assert.equal(steps[2].args.text, 'Panvo test note');
  assert.equal(steps[3].args.text, '{{input}}');
  assert.equal(steps[3].args.redacted, true);
  assert.equal(steps[4].args.text, '{{input}}');
  assert.equal(steps[4].args.redacted, true);
  assert.deepEqual(vars, ['input']);
});

test('agent-playbook: persistence (0600), matching, variable check, and permission-preserving replay', async () => {
  const tmpFile = path.join(os.tmpdir(), `panvo-playbooks-${Date.now()}-${Math.random().toString(16).slice(2)}.json`);
  try {
    const mgr = createPlaybookManager({ filePath: tmpFile });
    const saved = mgr.savePlaybook({
      name: 'TinyMCE Fill',
      description: 'Open TinyMCE and type text into iframe',
      steps: [
        { tool: 'browser_open', args: { url: HTTPS + 'editor.local/iframe', alias: 'tiny' } },
        { tool: 'browser_paste', args: { selector: '#tinymce', text: '{{input}}', clear: true } },
      ],
    });
    assert.equal(saved.ok, true);
    assert.equal(saved.created, true);
    assert.deepEqual(saved.playbook.vars, ['input']);
    if (process.platform !== 'win32') {
      assert.equal(fs.statSync(tmpFile).mode & 0o777, 0o600);
    }

    // Reload from disk
    const mgr2 = createPlaybookManager({ filePath: tmpFile });
    assert.equal(mgr2.size(), 1);
    const matches = mgr2.findMatchingPlaybooks(HTTPS + 'editor.local/iframe', 'tinymce');
    assert.equal(matches.length, 1);
    assert.equal(matches[0].name, 'TinyMCE Fill');

    // Missing var returns MISSING_VARS without calling tools
    const calls = [];
    const callMcpTool = async (tool, args) => {
      calls.push({ tool, args });
      if (tool === 'browser_open') return { content: [{ type: 'text', text: JSON.stringify({ winId: 77 }) }] };
      return { content: [{ type: 'text', text: JSON.stringify({ pasted: true }) }] };
    };
    const missRes = await mgr2.replayPlaybook('TinyMCE Fill', { callMcpTool });
    assert.equal(missRes.ok, false);
    assert.match(missRes.error, /MISSING_VARS/);
    assert.equal(calls.length, 0);

    // Replay with var propagates winId from browser_open and increments successCount
    const okRes = await mgr2.replayPlaybook('TinyMCE Fill', { vars: { input: 'Hello Playbook' }, callMcpTool });
    assert.equal(okRes.ok, true);
    assert.equal(okRes.winId, 77);
    assert.equal(okRes.completedSteps, 2);
    assert.equal(calls[1].args.winId, 77);
    assert.equal(calls[1].args.text, 'Hello Playbook');
    assert.equal(mgr2.listPlaybooks()[0].successCount, 1);

    // Delete works
    const del = mgr2.deletePlaybook(saved.playbook.id);
    assert.equal(del.ok, true);
    assert.equal(mgr2.size(), 0);
  } finally {
    fs.rmSync(tmpFile, { force: true });
  }
});

test('agent-playbook: Check detects silent_noop, prevents successCount increment, auto-degrades after 2 failures, and recovers on verified replay', async () => {
  const tmpFile = path.join(os.tmpdir(), `panvo-playbooks-check-${Date.now()}-${Math.random().toString(16).slice(2)}.json`);
  try {
    const mgr = createPlaybookManager({ filePath: tmpFile });
    const saved = mgr.savePlaybook({
      name: 'Iframe Click Flow',
      steps: [
        { tool: 'browser_open', args: { url: HTTPS + 'editor.local/demo' } },
        { tool: 'browser_click', args: { selector: '#missing-btn' } },
      ],
    });
    assert.equal(saved.ok, true);

    // 1st replay: click returns ok:true from MCP but domChanged:false & urlChanged:false -> silent_noop warning
    const noopTool = async (tool) => {
      if (tool === 'browser_open') return { content: [{ type: 'text', text: JSON.stringify({ winId: 12 }) }] };
      return { content: [{ type: 'text', text: JSON.stringify({ clicked: true, pageChanges: { domChanged: false, urlChanged: false } }) }] };
    };
    const r1 = await mgr.replayPlaybook(saved.playbook.id, { callMcpTool: noopTool });
    assert.equal(r1.ok, true);
    assert.equal(r1.checkOutcome, 'warning');
    assert.equal(r1.warnings.length, 1);
    assert.equal(r1.warnings[0].code, 'silent_noop');
    assert.equal(r1.degraded, false);
    assert.equal(mgr.listPlaybooks()[0].successCount, 0);
    assert.equal(mgr.listPlaybooks()[0].failCount, 1);

    // 2nd consecutive silent_noop -> auto-degrades the playbook
    const r2 = await mgr.replayPlaybook(saved.playbook.id, { callMcpTool: noopTool });
    assert.equal(r2.checkOutcome, 'warning');
    assert.equal(r2.degraded, true);
    assert.equal(mgr.listPlaybooks()[0].degraded, true);
    assert.equal(mgr.findL1Candidate(HTTPS + 'editor.local/demo', 'iframe'), null);

    // Verified replay recovers from degraded state and increments successCount
    const goodTool = async (tool) => {
      if (tool === 'browser_open') return { content: [{ type: 'text', text: JSON.stringify({ winId: 12 }) }] };
      return { content: [{ type: 'text', text: JSON.stringify({ clicked: true, pageChanges: { domChanged: true, urlChanged: false } }) }] };
    };
    const r3 = await mgr.replayPlaybook(saved.playbook.id, { callMcpTool: goodTool });
    assert.equal(r3.checkOutcome, 'verified');
    assert.equal(r3.degraded, false);
    assert.equal(mgr.listPlaybooks()[0].successCount, 1);
    assert.equal(mgr.listPlaybooks()[0].consecutiveFailures, 0);
  } finally {
    fs.rmSync(tmpFile, { force: true });
  }
});

test('agent-playbook: autoDistillAndSave persists verified multi-step runs and promotes L1 candidates', () => {
  const tmpFile = path.join(os.tmpdir(), `panvo-playbooks-auto-${Date.now()}-${Math.random().toString(16).slice(2)}.json`);
  try {
    const mgr = createPlaybookManager({ filePath: tmpFile });
    const toolSteps = [
      { tool: 'browser_open', ok: true, args: { url: HTTPS + 'books.toscrape.com/catalogue/page-1.html' } },
      { tool: 'browser_click', ok: true, args: { selector: '.next a' } },
    ];
    const first = mgr.autoDistillAndSave({ toolSteps, userPrompt: 'Browse books', runId: 'run_1' });
    assert.equal(first.ok, true);
    assert.equal(first.playbook.autoDistilled, true);
    assert.equal(first.playbook.successCount, 1);
    // Not yet L1 candidate until successCount >= 2
    assert.equal(mgr.findL1Candidate(HTTPS + 'books.toscrape.com/catalogue/page-2.html', 'books'), null);

    // 2nd verified run promotes it to L1 candidate
    const second = mgr.autoDistillAndSave({ toolSteps, userPrompt: 'Browse books', runId: 'run_2' });
    assert.equal(second.ok, true);
    assert.equal(second.updated, true);
    assert.equal(second.playbook.successCount, 2);
    const l1 = mgr.findL1Candidate(HTTPS + 'books.toscrape.com/catalogue/page-3.html', 'books');
    assert.ok(l1);
    assert.equal(l1.id, second.playbook.id);
  } finally {
    fs.rmSync(tmpFile, { force: true });
  }
});

test('agent-playbook: SPA same-host distinct tasks do not overwrite each other, and reused-window ref clicks distill via fallbackHost + resolvedTarget', () => {
  const tmpFile = path.join(os.tmpdir(), `panvo-playbooks-spa-${Date.now()}-${Math.random().toString(16).slice(2)}.json`);
  try {
    const mgr = createPlaybookManager({ filePath: tmpFile });
    // Reused window (no browser_open/browser_navigate) + ref-based clicks enriched via resolvedTarget
    const taskA = [
      { tool: 'browser_click', ok: true, args: { ref: 'e12' }, resolvedTarget: { selector: '#create-issue', name: 'New Issue' } },
      { tool: 'browser_type', ok: true, args: { ref: 'e15', text: 'Bug report' }, resolvedTarget: { selector: '#issue-title', name: 'Title' } },
    ];
    const taskB = [
      { tool: 'browser_click', ok: true, args: { ref: 'e44' }, resolvedTarget: { selector: '#export-csv', name: 'Export CSV' } },
      { tool: 'browser_click', ok: true, args: { ref: 'e45' }, resolvedTarget: { name: 'Confirm Export', x: 320, y: 180 } },
    ];

    const a1 = mgr.autoDistillAndSave({ toolSteps: taskA, userPrompt: 'Create issue', runId: 'r_a1', fallbackHost: 'spa.example' });
    assert.equal(a1.ok, true);
    assert.equal(a1.playbook.host, 'spa.example');
    assert.equal(a1.playbook.steps.length, 2);
    assert.equal(a1.playbook.steps[0].args.selector, '#create-issue');
    assert.equal(a1.playbook.successCount, 1);

    // Different task on the same SPA host & '/' path must create a separate playbook, NOT overwrite taskA or bump successCount to 2
    const b1 = mgr.autoDistillAndSave({ toolSteps: taskB, userPrompt: 'Export CSV report', runId: 'r_b1', fallbackUrl: HTTPS + 'spa.example/' });
    assert.equal(b1.ok, true);
    assert.equal(b1.created, true);
    assert.notEqual(b1.playbook.id, a1.playbook.id);
    assert.equal(b1.playbook.successCount, 1);
    assert.equal(b1.playbook.steps[1].args.query, undefined);
    assert.equal(b1.playbook.steps[1].args.x, 320);
    assert.equal(b1.playbook.steps[1].args.y, 180);
    assert.equal(mgr.size(), 2);

    // Repeating taskA merges into taskA and bumps ONLY taskA's successCount to 2
    const a2 = mgr.autoDistillAndSave({ toolSteps: taskA, userPrompt: 'Create issue', runId: 'r_a2', fallbackHost: 'spa.example' });
    assert.equal(a2.updated, true);
    assert.equal(a2.playbook.id, a1.playbook.id);
    assert.equal(a2.playbook.successCount, 2);
    assert.equal(mgr.size(), 2);
  } finally {
    fs.rmSync(tmpFile, { force: true });
  }
});

test('PDCA P1 pre-flight state alignment: aborts replay on auth redirect or DOM drift and falls back cleanly', async () => {
  const { extractPreFlightExpectations, evaluatePreFlightAlignment, createPlaybookManager } = require('../src/main/agent-playbook');
  const tmpFile = path.join(os.tmpdir(), `panvo-pb-p1-${Date.now()}.json`);
  try {
    const mgr = createPlaybookManager({ filePath: tmpFile });
    const saved = mgr.savePlaybook({
      name: 'Colab Run All',
      host: 'colab.research.google.com',
      pathPrefix: '/drive',
      startUrl: 'https://colab.research.google.com/drive/abc',
      steps: [
        { tool: 'browser_open', args: { url: 'https://colab.research.google.com/drive/abc' } },
        { tool: 'browser_click', args: { selector: '#runtime-menu' } },
        { tool: 'browser_click', args: { selector: '#run-all-btn' } },
      ],
    });
    assert.equal(saved.ok, true);

    const exp = extractPreFlightExpectations(saved.playbook, {});
    assert.equal(exp.checkBeforeIndex, 1, 'checks right after browser_open and before first mutating step');
    assert.deepEqual(exp.selectors, ['#runtime-menu'], 'only extracts first mutating step selector, never looks ahead into modal/menu step 2');

    // Step 1 with coordinate click (no selector) must NOT peek into step 2's modal selector
    const expCoord = extractPreFlightExpectations({
      host: 'app.example.com',
      pathPrefix: '/app',
      steps: [
        { tool: 'browser_scroll', args: { dy: 200 } },
        { tool: 'browser_click', args: { x: 100, y: 200 } },
        { tool: 'browser_click', args: { selector: '#modal-confirm' } },
      ],
    }, {});
    assert.equal(expCoord.checkBeforeIndex, 1);
    assert.deepEqual(expCoord.selectors, [], 'must not collect downstream modal selector when first mutating step has no selector');

    // 1. Auth redirect: aborts before mutating clicks, returns fallbackToDynamicPlan, does NOT increment failCount
    const callsAuth = [];
    const resAuth = await mgr.replayPlaybook(saved.playbook.id, {
      callMcpTool: async (tool, args) => {
        callsAuth.push(tool);
        if (tool === 'browser_open') return { content: [{ type: 'text', text: JSON.stringify({ ok: true, winId: 7 }) }] };
        return { content: [{ type: 'text', text: JSON.stringify({ ok: true }) }] };
      },
      preFlightCheck: async () => ({
        url: 'https://accounts.google.com/v3/signin',
        checkedSelectors: 1,
        missingSelectors: ['#runtime-menu'],
      }),
    });
    assert.equal(resAuth.ok, false);
    assert.equal(resAuth.checkOutcome, 'state_mismatch');
    assert.equal(resAuth.fallbackToDynamicPlan, true);
    assert.equal(resAuth.isAuthRedirect, true);
    assert.deepEqual(callsAuth, ['browser_open'], 'must abort before mutating browser_click');
    assert.equal(mgr.getPlaybook(saved.playbook.id).consecutiveFailures || 0, 0, 'auth redirect must not penalize playbook health');

    // 2. DOM drift on expected host/path: aborts before mutating clicks and increments consecutiveFailures
    const callsDrift = [];
    const resDrift = await mgr.replayPlaybook(saved.playbook.id, {
      callMcpTool: async (tool) => {
        callsDrift.push(tool);
        if (tool === 'browser_open') return { content: [{ type: 'text', text: JSON.stringify({ ok: true, winId: 7 }) }] };
        return { content: [{ type: 'text', text: JSON.stringify({ ok: true }) }] };
      },
      preFlightCheck: async () => ({
        url: 'https://colab.research.google.com/drive/abc',
        checkedSelectors: 1,
        missingSelectors: ['#runtime-menu'],
      }),
    });
    assert.equal(resDrift.ok, false);
    assert.equal(resDrift.checkOutcome, 'state_mismatch');
    assert.equal(resDrift.fallbackToDynamicPlan, true);
    assert.equal(resDrift.isAuthRedirect, false);
    assert.deepEqual(callsDrift, ['browser_open'], 'must abort before mutating browser_click on DOM drift');
    assert.equal(mgr.getPlaybook(saved.playbook.id).consecutiveFailures, 1);

    // 3. Aligned page: completes all steps and resets consecutiveFailures
    const callsOk = [];
    const resOk = await mgr.replayPlaybook(saved.playbook.id, {
      callMcpTool: async (tool) => {
        callsOk.push(tool);
        if (tool === 'browser_open') return { content: [{ type: 'text', text: JSON.stringify({ ok: true, winId: 7 }) }] };
        return { content: [{ type: 'text', text: JSON.stringify({ ok: true, pageChanges: { domChanged: true } }) }] };
      },
      preFlightCheck: async () => ({
        url: 'https://colab.research.google.com/drive/abc',
        checkedSelectors: 1,
        missingSelectors: [],
      }),
    });
    assert.equal(resOk.ok, true);
    assert.equal(resOk.checkOutcome, 'verified');
    assert.deepEqual(callsOk, ['browser_open', 'browser_click', 'browser_click']);
    assert.equal(mgr.getPlaybook(saved.playbook.id).consecutiveFailures, 0);

    // 4. Direct evaluatePreFlightAlignment edge checks: path segment boundary & pagination ?next=2
    const pathBoundaryMis = evaluatePreFlightAlignment(
      { host: 'example.com', pathPrefix: '/app', selectors: [] },
      { url: 'https://example.com/application/home', checkedSelectors: 0, missingSelectors: [] }
    );
    assert.equal(pathBoundaryMis.aligned, false, '/app must not match /application');
    assert.match(pathBoundaryMis.reason, /path_mismatch/);

    const paginationOk = evaluatePreFlightAlignment(
      { host: 'example.com', pathPrefix: '/app', selectors: [] },
      { url: 'https://example.com/app/list?next=2', checkedSelectors: 0, missingSelectors: [] }
    );
    assert.equal(paginationOk.aligned, true, 'pagination ?next=2 must not trigger auth redirect');
  } finally {
    fs.rmSync(tmpFile, { force: true });
  }
});

test('PDCA P2 Anti-Pattern memory: high-threshold extraction, persistence, auto-decay, TTL, and targeted prompt injection', async () => {
  const { extractAntiPatternsFromTrace, createPlaybookManager } = require('../src/main/agent-playbook');
  const { createAgentOrchestrator } = require('../src/main/panvo-agent');
  const tmpFile = path.join(os.tmpdir(), `panvo-pb-p2-${Date.now()}.json`);
  try {
    // 1. Single one-off failure must NOT be recorded as an anti-pattern
    const oneOff = extractAntiPatternsFromTrace([
      { tool: 'browser_click', ok: false, args: { ref: 'e1' }, pageUrl: 'https://colab.research.google.com/drive/1' },
      { tool: 'browser_click', ok: true, args: { x: 100, y: 200 }, pageUrl: 'https://colab.research.google.com/drive/1' },
      { tool: 'browser_key', ok: true, args: { key: 'Enter' }, pageUrl: 'https://colab.research.google.com/drive/1' },
    ]);
    assert.equal(oneOff.discovered.length, 0, 'single transient failure must not create an anti-pattern');

    // 2. >=2 consecutive ax_click failures/no-ops (even with neutral scroll in between) + coord_click recovery creates a high-confidence anti-pattern
    const mgr = createPlaybookManager({ filePath: tmpFile });
    const t0 = Date.now();
    const recRes = mgr.recordAntiPatternsFromRun({
      now: t0,
      fallbackUrl: 'https://www.colab.research.google.com/drive/1',
      toolSteps: [
        { tool: 'browser_click', ok: true, silentNoop: true, args: { ref: 'e1' } },
        { tool: 'browser_scroll', ok: true, args: { dy: 200 } },
        { tool: 'browser_click', ok: false, args: { ref: 'e1' } },
        { tool: 'browser_click', ok: true, args: { x: 140, y: 260 } },
      ],
    });
    assert.equal(recRes.added, 1);
    assert.equal(recRes.total, 1);

    // Persists across reload and matches ONLY target domain
    const mgr2 = createPlaybookManager({ filePath: tmpFile });
    const colabHits = mgr2.getAntiPatternsForHost('colab.research.google.com', 3, t0 + 1000);
    assert.equal(colabHits.length, 1);
    assert.equal(colabHits[0].avoidStrategy, 'ax_click');
    assert.equal(colabHits[0].preferStrategy, 'coord_click');
    assert.equal(mgr2.getAntiPatternsForHost('github.com', 3, t0 + 1000).length, 0, 'unrelated domain must receive 0 pitfalls');

    // 3. Targeted prompt injection in createAgentOrchestrator (injected into current user message, keeping system stable)
    let capturedSystem = '';
    let capturedUser = '';
    const orch = createAgentOrchestrator({
      getConfig: () => ({ provider: 'deepseek', model: 'deepseek-chat', apiKey: 'sk-test-123456' }),
      getApiKey: () => 'sk-test-123456',
      getToolDefinitions: () => [],
      callMcpTool: async () => ({ content: [{ type: 'text', text: '{}' }] }),
      getDomainAntiPatterns: (host, limit) => mgr2.getAntiPatternsForHost(host, limit, t0 + 1000),
      streamImpl: async ({ messages }) => {
        capturedSystem = String(messages[0]?.content || '');
        const lastUser = messages[messages.length - 1];
        capturedUser = typeof lastUser?.content === 'string' ? lastUser.content : '';
        return { content: 'ok', toolCalls: [] };
      },
    });
    await orch.runTurn({
      sessionId: 's-p2',
      userPrompt: '运行单元格',
      attachedPage: { winId: 1, url: 'https://colab.research.google.com/drive/1', title: 'Colab' },
    });
    assert.equal(capturedSystem.includes('[Domain Pitfalls (Learned)]'), false, 'dynamic pitfalls must stay out of system prompt');
    assert.ok(capturedUser.includes('[Domain Pitfalls (Learned)]') && capturedUser.includes('coord_click'), 'matching domain gets targeted pitfall hint in user turn');

    await orch.runTurn({
      sessionId: 's-p2-other',
      userPrompt: '查看仓库',
      attachedPage: { winId: 2, url: 'https://github.com/org/repo', title: 'GitHub' },
    });
    assert.equal(capturedUser.includes('[Domain Pitfalls (Learned)]'), false, 'non-matching domain gets zero pitfall bloat');

    // 4. Auto-decay: a clean 2-step run (browser_open + ax_click) decrements hits -> prunes obsolete anti-pattern
    mgr2.recordAntiPatternsFromRun({
      now: t0 + 2000,
      fallbackHost: 'www.colab.research.google.com',
      toolSteps: [
        { tool: 'browser_open', ok: true, args: { url: 'https://colab.research.google.com/drive/1' } },
        { tool: 'browser_click', ok: true, args: { ref: 'e2' } },
      ],
    });
    assert.equal(mgr2.getAntiPatternsForHost('colab.research.google.com', 3, t0 + 3000).length, 0, 'obsolete anti-pattern must auto-decay on clean 2-step run');

    // 5. 14-day TTL prunes stale entries
    mgr2.recordAntiPatternsFromRun({
      now: t0,
      fallbackHost: 'legacy.example.com',
      toolSteps: [
        { tool: 'browser_type', ok: false, args: { ref: 'e1', text: 'a' } },
        { tool: 'browser_type', ok: false, args: { ref: 'e1', text: 'a' } },
        { tool: 'browser_key', ok: true, args: { key: 'Enter' } },
      ],
    });
    assert.equal(mgr2.getAntiPatternsForHost('legacy.example.com', 3, t0 + 1000).length, 1);
    assert.equal(mgr2.getAntiPatternsForHost('legacy.example.com', 3, t0 + 15 * 24 * 60 * 60 * 1000).length, 0, 'entries older than 14 days must expire');
  } finally {
    fs.rmSync(tmpFile, { force: true });
  }
});

test('PDCA local v1: local error classification, local:<tool> anti-pattern learning, redaction, TTL, auto-decay, and replay refusal', () => {
  // 1. Structured local error classification
  assert.equal(classifyLocalToolSignal('agent_install_skill', { ok: false, error: 'Download exceeds 25 MB limit' }).errorCategory, 'SIZE_LIMIT');
  assert.equal(classifyLocalToolSignal('agent_install_skill', { ok: false, error: 'No skills matched filter [foo]' }).errorCategory, 'NOT_FOUND');
  assert.equal(classifyLocalToolSignal('agent_workspace_file', { ok: false, error: 'File not found: /Users/alice/a.txt' }).errorCategory, 'ENOENT');
  assert.equal(classifyLocalToolSignal('agent_run_shell', { ok: false, exitCode: 127, error: 'zsh: command not found: mineru' }).errorCategory, 'COMMAND_NOT_FOUND');
  assert.equal(classifyLocalToolSignal('agent_run_shell', { ok: false, exitCode: 126, error: 'EACCES: permission denied' }).errorCategory, 'EACCES');
  assert.equal(classifyLocalToolSignal('agent_run_shell', { ok: false, timedOut: true, error: 'Execution timed out after 30000ms' }).errorCategory, 'TIMEOUT');
  assert.equal(classifyLocalToolSignal('agent_run_code', { ok: false, error: 'Unsupported language: ruby' }).errorCategory, 'INVALID_ARGS');
  assert.equal(classifyLocalToolSignal('agent_run_shell', { ok: false, exitCode: 2 }).errorCategory, 'NONZERO_EXIT');

  // Redaction strips absolute paths & secrets
  const scrubbed = sanitizeLocalHint('Failed at /Users/alice/secret/project with Bearer abcdef123456 and sk-1234567890abcdef and C:\\Users\\alice\\key.pem');
  assert.ok(!scrubbed.includes('/Users/alice'));
  assert.ok(!scrubbed.includes('sk-1234567890abcdef'));
  assert.ok(!scrubbed.includes('abcdef123456'));
  assert.ok(!scrubbed.includes('C:\\Users\\alice'));

  const tmpFile = path.join(os.tmpdir(), `panvo-local-ap-${Date.now()}-${Math.random().toString(16).slice(2)}.json`);
  try {
    const mgr = createPlaybookManager({ filePath: tmpFile });
    const t0 = Date.now() - 10_000;

    // 2. Local anti-pattern learning: fail -> adjust -> succeed on same local tool (no web host needed)
    const r1 = mgr.recordAntiPatternsFromRun({
      now: t0,
      toolSteps: [
        { tool: 'agent_install_skill', ok: false, args: { source: 'https://github.com/org/big-repo', token: 'sk-secret9999999999' }, error: 'Download exceeds 25 MB limit', errorCategory: 'SIZE_LIMIT' },
        { tool: 'agent_install_skill', ok: true, args: { source: 'https://github.com/org/small-skill' } },
      ],
    });
    assert.equal(r1.added, 1);

    // Also learn from repeated (>=2) same errorCategory even without recovery
    const r2 = mgr.recordAntiPatternsFromRun({
      now: t0 + 500,
      toolSteps: [
        { tool: 'agent_run_shell', ok: false, exitCode: 127, args: { command: 'ffmpeg -i /Users/alice/in.mp4 /Users/alice/out.mp4' }, error: 'command not found: ffmpeg', errorCategory: 'COMMAND_NOT_FOUND' },
        { tool: 'agent_run_shell', ok: false, exitCode: 127, args: { command: 'ffmpeg -version' }, error: 'command not found: ffmpeg', errorCategory: 'COMMAND_NOT_FOUND' },
      ],
    });
    assert.equal(r2.added, 1);

    // Reload and verify isolation: local:* hits only local queries, never web host queries
    const mgr2 = createPlaybookManager({ filePath: tmpFile });
    const skillHints = mgr2.getAntiPatternsForLocal('local:skill', 3, t0 + 1000);
    assert.equal(skillHints.length, 1);
    assert.equal(skillHints[0].host, 'local:agent_install_skill');
    assert.equal(skillHints[0].errorCategory, 'SIZE_LIMIT');
    assert.ok(!skillHints[0].hint.includes('sk-secret'), 'hint must not leak secrets');
    assert.ok(!skillHints[0].hint.includes('/Users/'), 'hint must not leak absolute paths');

    const ffmpegHints = mgr2.getAntiPatternsForLocal('local:ffmpeg', 3, t0 + 1000);
    assert.equal(ffmpegHints.length, 1);
    assert.equal(ffmpegHints[0].host, 'local:ffmpeg');
    assert.equal(ffmpegHints[0].errorCategory, 'COMMAND_NOT_FOUND');
    assert.ok(!ffmpegHints[0].hint.includes('/Users/alice'), 'hint must not leak command paths');

    assert.equal(mgr2.getAntiPatternsForHost('local:ffmpeg', 3, t0 + 1000).length, 0, 'web host lookup must never return local:* pitfalls');
    assert.equal(mgr2.getAntiPatternsForHost('github.com', 3, t0 + 1000).length, 0);

    // 3. Auto-decay on clean local run
    mgr2.recordAntiPatternsFromRun({
      now: t0 + 2000,
      toolSteps: [
        { tool: 'agent_install_skill', ok: true, args: { source: 'https://github.com/org/ok-skill' } },
      ],
    });
    assert.equal(mgr2.getAntiPatternsForLocal('local:skill', 3, t0 + 2500).length, 0, 'clean local success must auto-decay obsolete pitfall');

    // 4. 14-day TTL expiration
    assert.equal(mgr2.getAntiPatternsForLocal('local:ffmpeg', 3, t0 + 15 * 24 * 60 * 60 * 1000).length, 0, 'local anti-patterns older than 14 days must expire');

    // 5. Security redline: autoDistillAndSave & distillStepsFromTrace MUST refuse local shell/code/file tools
    const distilled = distillStepsFromTrace([
      { tool: 'agent_run_shell', ok: true, args: { command: 'rm -rf /tmp/demo' } },
      { tool: 'agent_run_code', ok: true, args: { language: 'javascript', code: 'console.log(1)' } },
      { tool: 'agent_workspace_file', ok: true, args: { action: 'write', path: 'a.txt', content: 'hi' } },
    ]);
    assert.equal(distilled.steps.length, 0, 'distillStepsFromTrace must drop all local exec/file tools');
    const autoSave = mgr2.autoDistillAndSave({
      toolSteps: [
        { tool: 'agent_run_shell', ok: true, args: { command: 'ls -la' } },
        { tool: 'agent_run_shell', ok: true, args: { command: 'pwd' } },
      ],
      userPrompt: 'list files in shell',
      fallbackHost: 'local:shell',
    });
    assert.equal(autoSave.ok, false, 'autoDistillAndSave must never persist local shell workflows');
    assert.equal(mgr2.size(), 0);
  } finally {
    fs.rmSync(tmpFile, { force: true });
  }
});

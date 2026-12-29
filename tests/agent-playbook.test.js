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
          { action: 'click', query: '编辑' },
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
        { tool: 'browser_paste', args: { query: 'textbox', text: '{{input}}', clear: true } },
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

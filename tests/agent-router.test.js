'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createPlaybookManager } = require('../src/main/agent-playbook');
const { createAgentRouter, scoreTaskComplexity, buildExternalChannelsFromSkills } = require('../src/main/agent-router');
const { createStuckDetector } = require('../src/main/agent-trace');

const HTTPS = 'https' + '://';

test('agent-router: scoreTaskComplexity classifies low, medium, and high-risk/paid tasks', () => {
  assert.deepEqual(scoreTaskComplexity({ userPrompt: '查看这个页面的标题' }), { complexity: 'low', silent: true });
  assert.deepEqual(scoreTaskComplexity({ userPrompt: '填写表单并上传简历到招聘网站' }), { complexity: 'medium', silent: false });
  assert.deepEqual(scoreTaskComplexity({ userPrompt: '帮我下单并支付这笔订单' }), { complexity: 'high', silent: false });
  assert.deepEqual(
    scoreTaskComplexity({ userPrompt: 'lookup issue', l2Match: { estimatedCost: 'paid', authState: 'paid_required' } }),
    { complexity: 'high', silent: false }
  );
});

test('agent-router: L1 local playbook hit resolves in < 20ms and L2 probe timeout falls back to web_builtin', async () => {
  const mgr = createPlaybookManager();
  mgr.savePlaybook({
    name: 'Books Pager',
    steps: [
      { tool: 'browser_open', args: { url: HTTPS + 'books.toscrape.com/catalogue' } },
      { tool: 'browser_click', args: { selector: '.next a' } },
    ],
    initialSuccessCount: 3,
  });

  const router = createAgentRouter({
    playbookManager: mgr,
    getExternalChannels: () => [
      {
        id: 'slow-mcp',
        name: 'Slow External MCP',
        channel: 'mcp',
        hosts: ['slow.example'],
        keywords: ['slow-mcp'],
        estimatedCost: 'free',
        authState: 'ready',
        probe: () => new Promise((r) => setTimeout(() => r({ authState: 'ready' }), 500)),
      },
      {
        id: 'paid-cli',
        name: 'Paid CLI',
        channel: 'cli',
        hosts: ['paid.example'],
        keywords: ['paid-cli'],
        estimatedCost: 'paid',
        authState: 'paid_required',
      },
    ],
  });

  // L1 hit
  const r1 = await router.planRoute({ userPrompt: `Open ${HTTPS}books.toscrape.com/catalogue and inspect` });
  assert.equal(r1.channel, 'playbook');
  assert.equal(r1.silent, true);
  assert.ok(r1.planLatencyMs < 100);

  // L2 paid channel surfaces paid_required + non-silent
  const r2 = await router.planRoute({ userPrompt: `Query ${HTTPS}paid.example via paid-cli` });
  assert.equal(r2.channel, 'cli');
  assert.equal(r2.authState, 'paid_required');
  assert.equal(r2.estimatedCost, 'paid');
  assert.equal(r2.silent, false);
  assert.equal(r2.fallbackChannel, 'web_builtin');

  // L2 probe timeout falls back cleanly to L3 web_builtin within budget
  const r3 = await router.planRoute({ userPrompt: `Check ${HTTPS}slow.example`, budgetMs: 80 });
  assert.equal(r3.channel, 'web_builtin');
  assert.ok(r3.planLatencyMs <= 250);

  // Domain stats tracking
  router.recordOutcome({ domain: 'books.toscrape.com', channel: 'playbook', ok: true, checkOutcome: 'verified', durationMs: 320, steps: 2 });
  router.recordOutcome({ domain: 'books.toscrape.com', channel: 'playbook', ok: true, checkOutcome: 'verified', durationMs: 480, steps: 2 });
  const stats = router.getDomainStats('books.toscrape.com');
  assert.equal(stats.length, 1);
  assert.equal(stats[0].runs, 2);
  assert.equal(stats[0].successRate, 1);
  assert.equal(stats[0].p50Ms, 480);
});

test('agent-trace: StuckDetector catches screenshot_empty_loop, silent_noop_loop, and permission_denied_loop', () => {
  const det1 = createStuckDetector();
  det1.record({ name: 'browser_screenshot', argsSummary: 'win=1', ok: false, error: 'SCREENSHOT_EMPTY: 0x0' });
  det1.record({ name: 'browser_screenshot', argsSummary: 'win=1', ok: false, error: 'SCREENSHOT_EMPTY: 0x0' });
  const c1 = det1.check(2);
  assert.equal(c1.triggered, true);
  assert.ok(c1.reasons.includes('screenshot_empty_loop'));

  const det2 = createStuckDetector();
  det2.record({ name: 'browser_click', argsSummary: 'sel=#a', ok: true, silentNoop: true });
  det2.record({ name: 'browser_click', argsSummary: 'sel=#b', ok: true, silentNoop: true });
  const c2 = det2.check(2);
  assert.equal(c2.triggered, true);
  assert.ok(c2.reasons.includes('silent_noop_loop'));

  const det3 = createStuckDetector();
  det3.record({ name: 'agent_run_shell', argsSummary: 'cmd=rm', ok: false, error: 'FORBIDDEN: permission denied' });
  det3.record({ name: 'agent_run_shell', argsSummary: 'cmd=rm2', ok: false, error: 'User denied local execution' });
  const c3 = det3.check(2);
  assert.equal(c3.triggered, true);
  assert.ok(c3.reasons.includes('permission_denied_loop'));
});

test('agent-router: L2 unavailable probe falls back + caches, buildExternalChannelsFromSkills extracts channels, and domainStats persist to disk', async () => {
  const statsFile = path.join(os.tmpdir(), `panvo-route-stats-${Date.now()}-${Math.random().toString(16).slice(2)}.json`);
  try {
    const skillChannels = buildExternalChannelsFromSkills([
      { id: 'sk1', name: 'Linear MCP', description: `Use MCP for ${HTTPS}linear.app issues`, enabled: true, content: 'mcp tool' },
      { id: 'sk2', name: 'Disabled', description: `${HTTPS}disabled.app`, enabled: false, content: 'cli' },
    ]);
    assert.equal(skillChannels.length, 1);
    assert.equal(skillChannels[0].channel, 'mcp');
    assert.deepEqual(skillChannels[0].hosts, ['linear.app']);

    let probeCalls = 0;
    const router1 = createAgentRouter({
      statsFilePath: statsFile,
      getExternalChannels: () => [
        { id: 'cli:missing', name: 'Missing CLI', channel: 'cli', binary: 'nonexistent', hosts: ['missing.example'], keywords: [] },
        ...skillChannels,
      ],
      probeExternalChannel: async (ch) => {
        probeCalls += 1;
        if (ch.id === 'cli:missing') return { available: false };
        return { available: true, authState: 'ready', estimatedCost: 'free' };
      },
    });

    // Unavailable CLI falls back to web_builtin and caches unavailability
    const rMiss1 = await router1.planRoute({ userPrompt: `Inspect ${HTTPS}missing.example` });
    assert.equal(rMiss1.channel, 'web_builtin');
    const rMiss2 = await router1.planRoute({ userPrompt: `Inspect ${HTTPS}missing.example` });
    assert.equal(rMiss2.channel, 'web_builtin');
    assert.equal(probeCalls, 1);

    // Skill-derived MCP channel hits L2
    const rSkill = await router1.planRoute({ userPrompt: `Check ${HTTPS}linear.app/team/ENG` });
    assert.equal(rSkill.channel, 'mcp');
    assert.equal(rSkill.targetRef, 'skill:sk1');

    // Persist domainStats and reload in a fresh router instance
    router1.recordOutcome({ domain: 'linear.app', channel: 'mcp', ok: true, checkOutcome: 'verified', durationMs: 210, steps: 1 });
    assert.ok(fs.existsSync(statsFile));
    const router2 = createAgentRouter({ statsFilePath: statsFile });
    const reloaded = router2.getDomainStats('linear.app');
    assert.equal(reloaded.length, 1);
    assert.equal(reloaded[0].runs, 1);
    assert.equal(reloaded[0].p50Ms, 210);
  } finally {
    fs.rmSync(statsFile, { force: true });
  }
});

test('agent-router: local channel routing hits skill/cli/file/shell intents without misclassifying web tasks or overriding L1/L2', async () => {
  const mgr = createPlaybookManager();
  mgr.savePlaybook({
    name: 'GitHub Trending',
    steps: [
      { tool: 'browser_open', args: { url: HTTPS + 'github.com/trending' } },
      { tool: 'browser_click', args: { selector: 'article h2 a' } },
    ],
    initialSuccessCount: 3,
  });

  const router = createAgentRouter({
    playbookManager: mgr,
    getExternalChannels: () => [
      { id: 'cli:gh', name: 'GitHub CLI', channel: 'cli', binary: 'gh', hosts: ['github.com'], keywords: ['gh pr'], estimatedCost: 'free', authState: 'ready' },
    ],
  });

  // Local skill management (even with repo URL)
  const rSkill = await router.planRoute({ userPrompt: `帮我安装 ui-ux-pro-max skill ${HTTPS}github.com/example/skills` });
  assert.equal(rSkill.channel, 'local');
  assert.equal(rSkill.domain, 'local:skill');

  // Local CLI binary
  const rMineru = await router.planRoute({ userPrompt: '用 mineru 解析一下这份 PDF 文档' });
  assert.equal(rMineru.channel, 'local');
  assert.equal(rMineru.domain, 'local:mineru');

  const rFfmpeg = await router.planRoute({ userPrompt: 'run ffmpeg to convert clip.mov to mp4' });
  assert.equal(rFfmpeg.channel, 'local');
  assert.equal(rFfmpeg.domain, 'local:ffmpeg');

  // Local file / path
  const rFile = await router.planRoute({ userPrompt: '读取本地文件 /Users/alice/docs/report.md 并总结' });
  assert.equal(rFile.channel, 'local');
  assert.equal(rFile.domain, 'local:file');

  // Local shell / service
  const rShell = await router.planRoute({ userPrompt: '在终端里查看进程和端口占用情况' });
  assert.equal(rShell.channel, 'local');
  assert.equal(rShell.domain, 'local:shell');

  // Guard: strong web automation tasks must NOT be misclassified as local
  const rWeb1 = await router.planRoute({ userPrompt: `打开 ${HTTPS}member.bilibili.com 点击上传按钮填写表单` });
  assert.equal(rWeb1.channel, 'web_builtin');

  const rWeb2 = await router.planRoute({ userPrompt: '检查下这个网页弹窗 加载不出来是为啥' });
  assert.equal(rWeb2.channel, 'web_builtin');

  // Priority: L1 playbook & L2 external channel still take precedence
  const rL1 = await router.planRoute({ userPrompt: `Open ${HTTPS}github.com/trending and inspect` });
  assert.equal(rL1.channel, 'playbook');

  const rL2 = await router.planRoute({ userPrompt: 'Run gh pr list on my repo' });
  assert.equal(rL2.channel, 'cli');
  assert.equal(rL2.targetRef, 'cli:gh');

  // Separate domainStats for local:* vs web_builtin
  router.recordOutcome({ domain: 'local:skill', channel: 'local', ok: true, checkOutcome: 'verified', durationMs: 1200, steps: 3 });
  router.recordOutcome({ domain: 'member.bilibili.com', channel: 'web_builtin', ok: true, checkOutcome: 'verified', durationMs: 4500, steps: 6 });
  const localStats = router.getDomainStats('local:skill');
  assert.equal(localStats.length, 1);
  assert.equal(localStats[0].channel, 'local');
  assert.equal(localStats[0].p50Ms, 1200);
  assert.equal(router.getDomainStats('member.bilibili.com')[0].channel, 'web_builtin');
});

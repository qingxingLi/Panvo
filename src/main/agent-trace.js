'use strict';

const fs = require('fs');
const path = require('path');
const logger = require('./logger');

const TRACE_FILENAME = 'agent-tool-trace.jsonl';
const MAX_TRACE_BYTES = 5 * 1024 * 1024;
const MAX_ROTATED_FILES = 5;
const EXCESSIVE_STEP_THRESHOLD = 15;
const PASSIVE_TOOLS = new Set(['browser_snapshot', 'browser_scroll', 'browser_wait', 'browser_list_windows', 'browser_screenshot']);

function clip(val, max = 140) {
  const s = String(val ?? '').replace(/\s+/g, ' ').trim();
  if (!s) return '';
  return s.length > max ? s.slice(0, max) + '…' : s;
}

function summarizeToolArgs(toolName, args) {
  if (!args || typeof args !== 'object') return '';
  const parts = [];
  if (args.winId != null) parts.push(`win=${args.winId}`);
  if (args.alias) parts.push(`alias=${clip(args.alias, 32)}`);
  if (args.url) parts.push(`url=${clip(args.url, 120)}`);
  if (args.ref) parts.push(`ref=${clip(args.ref, 24)}`);
  if (args.selector) parts.push(`sel=${clip(args.selector, 60)}`);
  if (args.query) parts.push(`q=${clip(args.query, 48)}`);
  if (args.key) parts.push(`key=${clip(args.key, 24)}`);
  if (args.to) parts.push(`to=${clip(args.to, 16)}`);
  if (args.deltaY != null) parts.push(`dy=${args.deltaY}`);
  if (args.text != null) parts.push(`textLen=${String(args.text).length}`);
  if (args.command) parts.push(`cmd=${clip(args.command, 90)}`);
  if (args.path || args.filePath) parts.push(`path=${clip(args.path || args.filePath, 80)}`);
  if (args.action) parts.push(`act=${clip(args.action, 24)}`);
  if (Array.isArray(args.steps)) {
    const stepBrief = args.steps.slice(0, 6).map((st) => {
      if (!st || typeof st !== 'object') return '?';
      const act = clip(st.action || st.type || st.tool || '?', 16);
      const target = st.ref ? `@${clip(st.ref, 12)}`
        : (st.key ? `:${clip(st.key, 12)}`
          : (st.url ? `:${clip(st.url, 32)}`
            : (st.selector ? `@${clip(st.selector, 20)}` : '')));
      return `${act}${target}`;
    }).join(',');
    parts.push(`batch=${args.steps.length}${stepBrief ? `[${stepBrief}${args.steps.length > 6 ? ',…' : ''}]` : ''}`);
  }
  if (args.reason) parts.push(`reason=${clip(args.reason, 60)}`);
  return logger.redactSensitive(parts.join(' '));
}

function diagnoseRunTrace(toolSteps = [], totalSteps = 0) {
  const steps = Array.isArray(toolSteps) ? toolSteps.filter(x => x && x.name) : [];
  const sigCounts = new Map();
  let duplicateCalls = 0;
  let repeatedErrors = 0;
  let consecutiveErrTool = '';
  let consecutiveErrCount = 0;
  const errorSamples = [];
  let passiveStreak = 0;
  let maxPassiveStreak = 0;
  let pingPongCount = 0;

  const sigs = [];
  for (let i = 0; i < steps.length; i++) {
    const s = steps[i];
    const sig = `${s.name}|${s.argsSummary || ''}`;
    sigs.push(sig);
    const prevCount = sigCounts.get(sig) || 0;
    if (prevCount >= 1) duplicateCalls += 1;
    sigCounts.set(sig, prevCount + 1);

    if (s.ok === false) {
      if (consecutiveErrTool === s.name) {
        consecutiveErrCount += 1;
      } else {
        consecutiveErrTool = s.name;
        consecutiveErrCount = 1;
      }
      if (consecutiveErrCount >= 2) repeatedErrors += 1;
      if (errorSamples.length < 5) {
        errorSamples.push({
          step: s.step,
          name: s.name,
          ...(typeof s.exitCode === 'number' ? { exitCode: s.exitCode } : {}),
          ...(s.errorCategory ? { errorCategory: String(s.errorCategory) } : {}),
          error: clip(s.error || '', 120),
        });
      }
    } else {
      consecutiveErrTool = '';
      consecutiveErrCount = 0;
    }

    if (PASSIVE_TOOLS.has(s.name)) {
      passiveStreak += 1;
      if (passiveStreak > maxPassiveStreak) maxPassiveStreak = passiveStreak;
    } else {
      passiveStreak = 0;
    }

    if (i >= 3 && sigs[i] === sigs[i - 2] && sigs[i - 1] === sigs[i - 3] && sigs[i] !== sigs[i - 1]) {
      pingPongCount += 1;
    }
  }

  const issues = [];
  if (duplicateCalls >= 2) issues.push('duplicate_call');
  if (repeatedErrors >= 1) issues.push('repeated_error');
  if (pingPongCount >= 2) issues.push('ping_pong');
  if (maxPassiveStreak >= 4) issues.push('snapshot_spin');
  if (Number(totalSteps) >= EXCESSIVE_STEP_THRESHOLD) issues.push('excessive_steps');

  return {
    duplicateCalls,
    repeatedErrors,
    pingPongCount,
    maxPassiveStreak,
    excessiveSteps: Number(totalSteps) >= EXCESSIVE_STEP_THRESHOLD,
    issues,
    errorSamples,
  };
}

function getTraceFilePath(logDir) {
  const dir = logDir || logger.getLogDir?.() || '';
  if (!dir) return '';
  return path.join(dir, TRACE_FILENAME);
}

function rotateIfNeeded(filePath) {
  try {
    if (!fs.existsSync(filePath)) return;
    const st = fs.statSync(filePath);
    if (st.size < MAX_TRACE_BYTES) return;
    for (let i = MAX_ROTATED_FILES - 1; i >= 1; i--) {
      const src = `${filePath}.${i}`;
      const dst = `${filePath}.${i + 1}`;
      if (fs.existsSync(src)) fs.renameSync(src, dst);
    }
    fs.renameSync(filePath, `${filePath}.1`);
  } catch { /* ignore rotation errors */ }
}

function appendRunTrace(logDir, payload = {}) {
  const filePath = getTraceFilePath(logDir);
  if (!filePath) return { ok: false, reason: 'no_log_dir' };
  try {
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    rotateIfNeeded(filePath);
    const rawTools = Array.isArray(payload.steps) ? payload.steps : [];
    const tools = rawTools
      .filter(s => s && s.name && s.kind !== 'thought')
      .map(s => ({
        step: Number(s.step) || 0,
        name: String(s.name),
        argsSummary: clip(s.argsSummary || '', 180),
        winId: s.winId ?? null,
        ok: s.ok !== false,
        ...(typeof s.exitCode === 'number' ? { exitCode: s.exitCode } : {}),
        ...(s.errorCategory ? { errorCategory: String(s.errorCategory) } : {}),
        error: s.ok === false ? clip(logger.redactSensitive(s.error || ''), 180) : '',
        durationMs: Math.max(0, Number(s.durationMs) || 0),
      }));
    const totalSteps = Number(payload.totalSteps) || 0;
    const diagnostics = diagnoseRunTrace(tools, totalSteps);
    const entry = {
      ts: new Date().toISOString(),
      runId: String(payload.runId || ''),
      sessionId: String(payload.sessionId || ''),
      provider: String(payload.provider || ''),
      model: String(payload.model || ''),
      status: String(payload.status || 'done'),
      totalSteps,
      toolCallCount: tools.length,
      durationMs: Math.max(0, Number(payload.durationMs) || 0),
      ...(payload.routeChannel ? { routeChannel: String(payload.routeChannel) } : {}),
      ...(payload.planLatencyMs != null ? { planLatencyMs: Math.max(0, Number(payload.planLatencyMs) || 0) } : {}),
      ...(payload.execLatencyMs != null ? { execLatencyMs: Math.max(0, Number(payload.execLatencyMs) || 0) } : {}),
      ...(payload.checkOutcome ? { checkOutcome: String(payload.checkOutcome) } : {}),
      userPrompt: clip(logger.redactSensitive(payload.userPrompt || ''), 200),
      finalError: payload.finalError ? clip(logger.redactSensitive(payload.finalError), 200) : '',
      diagnostics,
      tools,
    };
    fs.appendFileSync(filePath, JSON.stringify(entry) + '\n', 'utf8');
    return { ok: true, filePath, diagnostics };
  } catch (err) {
    return { ok: false, error: String(err?.message || err) };
  }
}

function analyzeTraceRecords(records = [], opts = {}) {
  const limit = Math.max(1, Number(opts.limit) || 50);
  const recent = records.slice(-limit);
  if (!recent.length) {
    return {
      totalRuns: 0,
      avgSteps: 0,
      p90Steps: 0,
      avgToolCalls: 0,
      issueCounts: {},
      topErrorTools: [],
      topHighStepRuns: [],
      topDuplicateRuns: [],
    };
  }
  const stepsArr = recent.map(r => Number(r.totalSteps) || 0).sort((a, b) => a - b);
  const sumSteps = stepsArr.reduce((a, b) => a + b, 0);
  const sumTools = recent.reduce((a, r) => a + (Number(r.toolCallCount) || 0), 0);
  const p90Idx = Math.min(stepsArr.length - 1, Math.floor(stepsArr.length * 0.9));

  const issueCounts = {};
  const errByTool = new Map();
  for (const r of recent) {
    const diag = r.diagnostics || diagnoseRunTrace(r.tools || [], r.totalSteps || 0);
    for (const tag of (diag.issues || [])) {
      issueCounts[tag] = (issueCounts[tag] || 0) + 1;
    }
    for (const t of (r.tools || [])) {
      if (t && t.ok === false) {
        const cur = errByTool.get(t.name) || { name: t.name, count: 0, samples: [] };
        cur.count += 1;
        if (t.error && cur.samples.length < 3 && !cur.samples.includes(t.error)) {
          cur.samples.push(t.error);
        }
        errByTool.set(t.name, cur);
      }
    }
  }

  const topErrorTools = [...errByTool.values()].sort((a, b) => b.count - a.count).slice(0, 8);
  const topHighStepRuns = recent
    .slice()
    .sort((a, b) => (Number(b.totalSteps) || 0) - (Number(a.totalSteps) || 0))
    .slice(0, 5)
    .map(r => ({
      ts: r.ts,
      model: r.model,
      status: r.status,
      totalSteps: r.totalSteps,
      toolCallCount: r.toolCallCount,
      durationMs: r.durationMs,
      issues: r.diagnostics?.issues || [],
      userPrompt: r.userPrompt,
    }));

  const topDuplicateRuns = recent
    .filter(r => (r.diagnostics?.duplicateCalls || 0) > 0)
    .sort((a, b) => (b.diagnostics?.duplicateCalls || 0) - (a.diagnostics?.duplicateCalls || 0))
    .slice(0, 5)
    .map(r => ({
      ts: r.ts,
      model: r.model,
      duplicateCalls: r.diagnostics?.duplicateCalls || 0,
      repeatedErrors: r.diagnostics?.repeatedErrors || 0,
      totalSteps: r.totalSteps,
      userPrompt: r.userPrompt,
    }));

  return {
    totalRuns: recent.length,
    avgSteps: Number((sumSteps / recent.length).toFixed(1)),
    p90Steps: stepsArr[p90Idx],
    avgToolCalls: Number((sumTools / recent.length).toFixed(1)),
    issueCounts,
    topErrorTools,
    topHighStepRuns,
    topDuplicateRuns,
  };
}

function analyzeTraceFile(filePath, opts = {}) {
  const target = filePath || getTraceFilePath(opts.logDir);
  if (!target || !fs.existsSync(target)) {
    return { ok: false, filePath: target || '', error: 'trace_file_not_found', summary: analyzeTraceRecords([], opts) };
  }
  const raw = fs.readFileSync(target, 'utf8');
  const records = [];
  for (const line of raw.split('\n')) {
    const s = line.trim();
    if (!s) continue;
    try { records.push(JSON.parse(s)); } catch { /* skip malformed line */ }
  }
  return { ok: true, filePath: target, summary: analyzeTraceRecords(records, opts) };
}

function formatAnalysisReport(summary) {
  if (!summary || !summary.totalRuns) {
    return '暂无 AI 工具链调用记录。运行几次 AI 助理任务后再执行分析。';
  }
  const lines = [
    `共分析最近 ${summary.totalRuns} 次运行 | 平均步数 ${summary.avgSteps}（P90: ${summary.p90Steps}）| 平均工具调用 ${summary.avgToolCalls} 次`,
  ];
  const issueEntries = Object.entries(summary.issueCounts || {});
  if (issueEntries.length) {
    lines.push('异常模式分布：' + issueEntries.map(([k, v]) => `${k}=${v}`).join('，'));
  }
  if (summary.topErrorTools?.length) {
    lines.push('高频报错工具：');
    for (const item of summary.topErrorTools.slice(0, 5)) {
      lines.push(`  - ${item.name}（${item.count} 次）：${item.samples[0] || ''}`);
    }
  }
  if (summary.topHighStepRuns?.length) {
    lines.push('高步数任务 Top 5：');
    for (const r of summary.topHighStepRuns) {
      lines.push(`  - ${r.totalSteps} 步 / ${r.toolCallCount} 次调用 [${r.model || 'unknown'}] (${(r.issues || []).join(',') || 'ok'})：${r.userPrompt || '(empty)'}`);
    }
  }
  return lines.join('\n');
}


function extractUrlFromArgsSummary(argsSummary) {
  const m = String(argsSummary || '').match(/(?:^|\s)url=(\S+)/);
  if (!m) return '';
  return m[1].replace(/#.*$/, '').replace(/\/$/, '');
}

function createStuckDetector(opts = {}) {
  const phaseInterval = Math.max(6, Number(opts.phaseInterval) || 12);
  const cooldownSteps = Math.max(2, Number(opts.cooldownSteps) || 4);
  const sigCounts = new Map();
  const urlCounts = new Map();
  const visitedUrls = [];
  const recentSigs = [];
  let totalCalls = 0;
  let passiveStreak = 0;
  let consecutiveErrTool = '';
  let consecutiveErrCount = 0;
  let screenshotEmptyStreak = 0;
  let silentNoopStreak = 0;
  let permissionDeniedStreak = 0;
  let lastTriggerStep = -999;
  let lastPhaseBucket = 0;
  let lastReasonsKey = '';

  function record(traceItem = {}) {
    if (!traceItem || !traceItem.name) return;
    totalCalls += 1;
    const name = String(traceItem.name);
    const argsSummary = String(traceItem.argsSummary || '');
    const sig = `${name}|${argsSummary}`;
    recentSigs.push(sig);
    if (recentSigs.length > 8) recentSigs.shift();
    sigCounts.set(sig, (sigCounts.get(sig) || 0) + 1);

    if (name === 'browser_navigate' || name === 'browser_open') {
      const u = extractUrlFromArgsSummary(argsSummary);
      if (u) {
        const next = (urlCounts.get(u) || 0) + 1;
        urlCounts.set(u, next);
        if (next === 1) visitedUrls.push(u);
      }
    }

    if (traceItem.ok === false) {
      if (consecutiveErrTool === name) consecutiveErrCount += 1;
      else {
        consecutiveErrTool = name;
        consecutiveErrCount = 1;
      }
      const errStr = String(traceItem.error || '');
      if (name === 'browser_screenshot' && /SCREENSHOT_EMPTY/i.test(errStr)) {
        screenshotEmptyStreak += 1;
      } else {
        screenshotEmptyStreak = 0;
      }
      if (/(?:denied|forbidden|permission)/i.test(errStr)) {
        permissionDeniedStreak += 1;
      } else {
        permissionDeniedStreak = 0;
      }
    } else {
      consecutiveErrTool = '';
      consecutiveErrCount = 0;
      screenshotEmptyStreak = 0;
      permissionDeniedStreak = 0;
    }

    if (traceItem.silentNoop === true) silentNoopStreak += 1;
    else silentNoopStreak = 0;

    if (PASSIVE_TOOLS.has(name)) passiveStreak += 1;
    else passiveStreak = 0;
  }

  function check(currentStep = 0) {
    const reasons = [];
    const details = [];

    const repeatedUrls = [...urlCounts.entries()].filter(([, c]) => c >= 2);
    if (repeatedUrls.length > 0) {
      const latestSig = recentSigs[recentSigs.length - 1] || '';
      const latestUrl = extractUrlFromArgsSummary(latestSig.split('|').slice(1).join('|'));
      if (latestUrl && (urlCounts.get(latestUrl) || 0) >= 2) {
        reasons.push('repeat_url');
        details.push(`URL "${latestUrl}" has already been opened/navigated ${urlCounts.get(latestUrl)} times in this run.`);
      }
    }

    const latestSig = recentSigs[recentSigs.length - 1] || '';
    const latestSigCount = latestSig ? (sigCounts.get(latestSig) || 0) : 0;
    if (latestSigCount >= 3) {
      reasons.push('duplicate_call');
      details.push(`Identical tool call "${latestSig.replace('|', ' ')}" has been repeated ${latestSigCount} times.`);
    }

    if (consecutiveErrCount >= 2) {
      reasons.push('repeated_error');
      details.push(`Tool "${consecutiveErrTool}" failed ${consecutiveErrCount} times in a row.`);
    }

    if (screenshotEmptyStreak >= 2) {
      reasons.push('screenshot_empty_loop');
      details.push(`browser_screenshot returned SCREENSHOT_EMPTY ${screenshotEmptyStreak} times in a row; switch to browser_snapshot or agent_page_run DOM/AX read-only verification instead of retrying screenshots.`);
    }

    if (silentNoopStreak >= 2) {
      reasons.push('silent_noop_loop');
      details.push(`${silentNoopStreak} consecutive interactive actions produced no DOM or state change (silent_noop). Re-inspect selectors/iframe focus or request manual takeover.`);
    }

    if (permissionDeniedStreak >= 2) {
      reasons.push('permission_denied_loop');
      details.push(`Tool calls were blocked by permission/policy ${permissionDeniedStreak} times in a row. Stop retrying blocked actions and inform the user.`);
    }

    if (passiveStreak >= 4) {
      reasons.push('snapshot_spin');
      details.push(`${passiveStreak} consecutive read-only/passive calls (snapshot/scroll/wait/screenshot) without advancing the task. If waiting on a slow build/install/Colab cell/inference, STOP repeating browser_wait + browser_screenshot loops; use one agent_page_run (up to timeoutMs: 30000) with an internal await loop to poll DOM state and return tail logs, or browser_wait with a concrete text/selector condition.`);
    }

    const n = recentSigs.length;
    if (n >= 4 && recentSigs[n - 1] === recentSigs[n - 3] && recentSigs[n - 2] === recentSigs[n - 4] && recentSigs[n - 1] !== recentSigs[n - 2]) {
      reasons.push('ping_pong');
      details.push('Detected alternating ping-pong tool loop between two calls.');
    }

    const phaseBucket = Math.floor(totalCalls / phaseInterval);
    if (phaseBucket > lastPhaseBucket && totalCalls >= phaseInterval) {
      reasons.push('phase_checkpoint');
      details.push(`Reached ${totalCalls} tool calls in this run.`);
      lastPhaseBucket = phaseBucket;
    }

    if (!reasons.length) {
      return { triggered: false, reasons: [], totalCalls, visitedUrls: visitedUrls.slice() };
    }

    const reasonsKey = reasons.join(',');
    const isPhase = reasons.includes('phase_checkpoint');
    const isUrgent = reasons.includes('repeated_error')
      || reasons.includes('ping_pong')
      || reasons.includes('screenshot_empty_loop')
      || reasons.includes('silent_noop_loop')
      || reasons.includes('permission_denied_loop');
    if (!isPhase && !isUrgent && (currentStep - lastTriggerStep) < cooldownSteps && reasonsKey === lastReasonsKey) {
      return { triggered: false, reasons: [], totalCalls, visitedUrls: visitedUrls.slice() };
    }

    lastTriggerStep = currentStep;
    lastReasonsKey = reasonsKey;

    const visitedBlock = visitedUrls.length
      ? `Already visited URLs (DO NOT re-open or re-navigate unless genuinely changed): ${visitedUrls.slice(-12).join(', ')}`
      : '';

    const promptHint = [
      `[Execution Checkpoint — Pause & Reflect (${reasons.join(', ')})]`,
      ...details.map(d => `- ${d}`),
      visitedBlock,
      'Before calling any more tools:',
      '1. Consolidate the verified facts you have ALREADY collected into a brief bullet summary in your thought/response (older tool outputs get compacted after 8 steps, so summarizing prevents forgetting and re-visiting pages).',
      '2. If you already have enough verified information to answer the user, STOP calling tools and deliver your final answer now.',
      '3. Otherwise, change strategy (do NOT repeat the same failing call, do NOT re-navigate to an already-visited URL, and avoid chained single-keyword browser_snapshot guesses). If blocked on login/captcha/UI control, call browser_request_takeover.',
    ].filter(Boolean).join('\n');

    return {
      triggered: true,
      severity: isUrgent ? 'pause' : 'warn',
      reasons,
      totalCalls,
      visitedUrls: visitedUrls.slice(),
      promptHint,
    };
  }

  return { record, check };
}

function readRecentTraces(logDir, opts = {}) {
  const filePath = getTraceFilePath(logDir);
  if (!filePath || !fs.existsSync(filePath)) {
    return { ok: true, filePath: filePath || '', totalAvailable: 0, runs: [], summary: analyzeTraceRecords([]) };
  }
  const limit = Math.max(1, Math.min(15, Number(opts.limit) || 5));
  const includeSteps = opts.includeSteps !== false;
  const filterSession = String(opts.sessionId || '').trim();
  const raw = fs.readFileSync(filePath, 'utf8');
  const all = [];
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    try {
      const rec = JSON.parse(trimmed);
      if (filterSession && String(rec.sessionId || '') !== filterSession) continue;
      all.push(rec);
    } catch { /* skip malformed line */ }
  }
  const recent = all.slice(-limit);
  const runs = recent.map((r, idx) => {
    const isLatestTwo = idx >= recent.length - 2;
    const tools = Array.isArray(r.tools) ? r.tools : [];
    const base = {
      ts: r.ts,
      runId: r.runId,
      sessionId: r.sessionId,
      provider: r.provider,
      model: r.model,
      status: r.status,
      totalSteps: r.totalSteps,
      toolCallCount: r.toolCallCount,
      durationMs: r.durationMs,
      userPrompt: r.userPrompt,
      finalError: r.finalError || '',
      diagnostics: r.diagnostics || {},
    };
    if (includeSteps && isLatestTwo) {
      base.tools = tools.slice(-80);
    }
    return base;
  });
  return {
    ok: true,
    filePath,
    totalAvailable: all.length,
    runs,
    summary: analyzeTraceRecords(all, { limit: Math.max(limit, 20) }),
  };
}

const HARD_TAKEOVER_BOUNDARY_RE = /(?:登录|登入|扫码|账号密码|登录账号|密码|验证码|短信|二次验证|双因素|人脸|实名|人机|滑块|拼图|点选|支付|付款|结算|下单|转账|充值|银行卡|信用卡|隐私授权|隐私锁|人工确认|用户明确要求接管|login|log\s*in|sign[\s-]?in|oauth|sso|passkey|password|2fa|mfa|otp|sms|verification\s*code|captcha|turnstile|recaptcha|hcaptcha|geetest|cloudflare|anti[\s-]?bot|verify\s+you\s+are\s+human|pay(?:ment)?|checkout|billing|purchase|confirm\s+order|delete\s+account|privacy\s*(?:lock|consent|auth)|manual\s+confirm)/i;

const INTERACTIVE_POST_CHECK_TOOLS = new Set([
  'browser_click',
  'browser_type',
  'browser_paste',
  'browser_key',
  'browser_select',
]);

function isHardTakeoverBoundary(reason = '') {
  return HARD_TAKEOVER_BOUNDARY_RE.test(String(reason || ''));
}

function isSilentInteractiveNoop(toolName, parsedRes) {
  if (!INTERACTIVE_POST_CHECK_TOOLS.has(String(toolName || ''))) return false;
  if (!parsedRes || typeof parsedRes !== 'object' || Array.isArray(parsedRes)) return false;
  const pc = parsedRes.pageChanges;
  if (!pc || typeof pc !== 'object') return false;
  return pc.domChanged === false && !pc.urlChanged && pc.valueChanged !== true;
}

function classifyInteractionStrategy(toolName, args = {}) {
  const n = String(toolName || '');
  if (n === 'browser_click') {
    if (typeof args.x === 'number' && typeof args.y === 'number') return 'coord_click';
    return 'ax_click';
  }
  if (n === 'browser_type' || n === 'browser_paste') return 'type_or_paste';
  if (n === 'browser_key') return 'keyboard';
  if (n === 'browser_select') return 'select';
  if (n === 'browser_scroll' || n === 'browser_wait') return 'scroll_or_wait';
  if (n === 'browser_screenshot') return 'visual_inspect';
  if (n === 'agent_page_run' || n === 'browser_batch') return 'dom_script';
  return '';
}

function createTakeoverGate(opts = {}) {
  const minStrategies = Math.max(1, Number(opts.minStrategies) || 2);
  const byWin = new Map(); // winKey -> { url, strategies: Set<string>, antiBotWall: boolean, blockedOnce: boolean, attemptsSinceBlock: number }
  const aliasToWinKey = new Map(); // raw argWinId string -> resolved winKey string
  let lastActiveWinKey = '';

  function resolveKey(winId, args = null) {
    const raw = winId != null ? winId : (args?.winId != null ? args.winId : null);
    if (raw != null && String(raw).trim() !== '') {
      const k = String(raw).trim();
      return aliasToWinKey.get(k) || k;
    }
    return lastActiveWinKey || '__default__';
  }

  function getState(winKey) {
    const key = winKey || '__default__';
    let st = byWin.get(key);
    if (!st) {
      st = { url: '', strategies: new Set(), antiBotWall: false, blockedOnce: false, attemptsSinceBlock: 0 };
      byWin.set(key, st);
    }
    return st;
  }

  function bindAlias(argWinId, resolvedWinId) {
    if (argWinId == null || resolvedWinId == null) return;
    const ak = String(argWinId).trim();
    const rk = String(resolvedWinId).trim();
    if (!ak || !rk || ak === rk) return;
    aliasToWinKey.set(ak, rk);
    const oldSt = byWin.get(ak);
    if (oldSt) {
      const target = getState(rk);
      for (const s of oldSt.strategies) target.strategies.add(s);
      if (oldSt.antiBotWall) target.antiBotWall = true;
      if (oldSt.blockedOnce) target.blockedOnce = true;
      target.attemptsSinceBlock += oldSt.attemptsSinceBlock;
      if (!target.url && oldSt.url) target.url = oldSt.url;
      byWin.delete(ak);
    }
  }

  function recordTool(toolName, args = {}, parsedRes = null, resolvedWinId = null, toolOk = true) {
    if (args?.winId != null && resolvedWinId != null) {
      bindAlias(args.winId, resolvedWinId);
    }
    const key = resolveKey(resolvedWinId, args);
    if (key !== '__default__') lastActiveWinKey = key;
    const st = getState(key);

    const nextUrl = typeof parsedRes?.url === 'string' ? parsedRes.url.split('#')[0] : '';
    if (nextUrl && st.url && nextUrl !== st.url) {
      st.strategies.clear();
      st.antiBotWall = false;
      st.blockedOnce = false;
      st.attemptsSinceBlock = 0;
    }
    if (nextUrl) st.url = nextUrl;

    if (toolOk && toolName === 'browser_snapshot' && parsedRes) {
      if (parsedRes.antiBotSuspected === true || (parsedRes.elementCount === 0 && String(parsedRes.textPreview || '').trim().length > 20)) {
        st.antiBotWall = true;
      }
    }

    if (!toolOk) return;
    const strat = classifyInteractionStrategy(toolName, args);
    if (strat) {
      st.strategies.add(strat);
      if (st.blockedOnce) st.attemptsSinceBlock += 1;
    }
  }

  function recordTakeoverResolved(winId = null) {
    const key = resolveKey(winId);
    const st = getState(key);
    st.strategies.clear();
    st.antiBotWall = false;
    st.blockedOnce = false;
    st.attemptsSinceBlock = 0;
  }

  function evaluate(args = {}, winId = null) {
    const reason = String(args?.reason || '').trim();
    if (isHardTakeoverBoundary(reason)) {
      return { allow: true, reason: 'hard_boundary' };
    }
    const key = resolveKey(winId, args);
    const st = getState(key);
    if (st.antiBotWall) {
      return { allow: true, reason: 'anti_bot_wall' };
    }
    if (st.strategies.size >= minStrategies) {
      return { allow: true, reason: 'strategies_exhausted', triedStrategies: [...st.strategies] };
    }
    if (st.blockedOnce && st.attemptsSinceBlock >= 1) {
      return { allow: true, reason: 'retried_after_gate', triedStrategies: [...st.strategies] };
    }
    st.blockedOnce = true;
    const tried = [...st.strategies];
    return {
      allow: false,
      code: 'TAKEOVER_PREMATURE',
      triedStrategies: tried,
      minStrategies,
      message: `Takeover blocked (PDCA Check): only ${tried.length} interaction strategy tried on this page (${tried.join(', ') || 'none'}). Before requesting human takeover for non-auth/non-payment UI issues, try at least ${minStrategies} distinct strategies (e.g., scroll + re-snapshot, browser_screenshot + coordinate click, browser_key, or agent_page_run). If this IS login, 2FA/SMS, CAPTCHA, or payment, state that explicitly in reason.`,
    };
  }

  return { recordTool, recordTakeoverResolved, evaluate };
}

function augmentPostCheckResult(toolName, toolOk, toolText, parsedRes, consecutiveSilentNoops) {
  if (!toolOk || !isSilentInteractiveNoop(toolName, parsedRes)) {
    return toolText;
  }
  const count = Math.max(1, Number(consecutiveSilentNoops) || 1);
  const augmented = {
    ...parsedRes,
    _postCheck: {
      effect: 'no_visible_change',
      consecutiveNoops: count,
      hint: count >= 2
        ? `${count} consecutive actions caused no visible DOM/URL change. Stop repeating the same interaction — switch strategy immediately (scroll + re-snapshot, screenshot + coordinate click, or keyboard navigation).`
        : 'Action returned ok but produced no visible DOM/URL change. Verify target focus/state before assuming this step succeeded.',
    },
  };
  try {
    return JSON.stringify(augmented);
  } catch {
    return toolText;
  }
}

module.exports = {
  TRACE_FILENAME,
  summarizeToolArgs,
  diagnoseRunTrace,
  getTraceFilePath,
  appendRunTrace,
  analyzeTraceRecords,
  analyzeTraceFile,
  formatAnalysisReport,
  createStuckDetector,
  isHardTakeoverBoundary,
  isSilentInteractiveNoop,
  classifyInteractionStrategy,
  createTakeoverGate,
  augmentPostCheckResult,
  readRecentTraces,
};

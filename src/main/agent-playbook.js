'use strict';

// Panvo Agent Playbook Engine (Step 3)
// 1. Safe in-page JS orchestration guard (`validateSafePageScript` + `buildSafeScriptWrapper`)
// 2. Post-success run distillation (`distillStepsFromTrace`) with secret redaction
// 3. Persistent playbook store (`0600` mode) & permission-preserving replay via MCP tool calls

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { normalizePathPrefix } = require('./mcp-action-cache');
const { substituteVars } = require('./mcp-recorder');
const { classifyInteractionStrategy } = require('./agent-trace');

const MAX_SCRIPT_CHARS = 8000;
const MAX_RESULT_BYTES = 12000;
const MAX_PLAYBOOKS = 100;
const MAX_PLAYBOOK_STEPS = 40;
const MAX_ANTI_PATTERNS = 60;
const MAX_ANTI_PATTERNS_PER_HOST = 8;
const ANTI_PATTERN_TTL_MS = 14 * 24 * 60 * 60 * 1000;

const UNSAFE_JS_PATTERNS = [
  { re: /\bdocument\s*\.\s*cookie\b/i, reason: 'cookie access (document.cookie) is blocked' },
  { re: /\b(?:localStorage|sessionStorage|indexedDB)\b/i, reason: 'browser storage access is blocked' },
  { re: /\bfetch\s*\(/i, reason: 'outbound fetch() is blocked in safe page script' },
  { re: /\bXMLHttpRequest\b/i, reason: 'XMLHttpRequest is blocked in safe page script' },
  { re: /\bWebSocket\b/i, reason: 'WebSocket is blocked in safe page script' },
  { re: /\bEventSource\b/i, reason: 'EventSource is blocked in safe page script' },
  { re: /\bnavigator\s*\.\s*sendBeacon\b/i, reason: 'sendBeacon is blocked in safe page script' },
  { re: /\bnavigator\s*\.\s*clipboard\b/i, reason: 'clipboard access is blocked in safe page script' },
  { re: /\b(?:eval|Function)\s*\(/i, reason: 'dynamic code evaluation (eval/Function) is blocked' },
  { re: /\bimport\s*\(/i, reason: 'dynamic import() is blocked' },
  { re: /\bwindow\s*\.\s*open\s*\(/i, reason: 'window.open() is blocked' },
  { re: /\bglobalThis\s*\[\s*['"](?:fetch|eval|Function|XMLHttpRequest)/i, reason: 'obfuscated global access is blocked' },
  { re: /\bdocument\s*\.\s*write(?:ln)?\s*\(/i, reason: 'document.write() is blocked' },
];

const SECRET_TEXT_PATTERNS = [
  /sk-[a-zA-Z0-9_-]{16,}/,
  /panvo_[a-zA-Z0-9_-]{12,}/,
  /(?:password|passwd|pwd|secret|api[_-]?key|access[_-]?token|bearer\s+)[=:\s]+\S{6,}/i,
];

const REPLAYABLE_TOOLS = new Set([
  'browser_open',
  'browser_navigate',
  'browser_click',
  'browser_type',
  'browser_paste',
  'browser_key',
  'browser_scroll',
  'browser_wait',
  'browser_batch',
]);

const MUTATING_REPLAY_TOOLS = new Set([
  'browser_click',
  'browser_type',
  'browser_paste',
  'browser_key',
]);

const DEGRADE_FAILURE_THRESHOLD = 2;
const AUTH_REDIRECT_RE = /(?:\/(?:login|signin|sign-in|auth|oauth|passport|sso)(?:\/|$|\?)|accounts\.google\.com|login\.microsoftonline\.com|appleid\.apple\.com|auth\.openai\.com)/i;

function extractPreFlightExpectations(pb, vars = {}) {
  const selectors = [];
  const steps = Array.isArray(pb?.steps) ? pb.steps : [];
  let firstMutatingIdx = -1;
  for (let i = 0; i < steps.length; i++) {
    const st = steps[i];
    if (!st || !st.tool) continue;
    if (st.tool === 'browser_open' || st.tool === 'browser_navigate' || st.tool === 'browser_wait' || st.tool === 'browser_scroll') continue;
    firstMutatingIdx = i;
    const resolved = applyVarsDeep(st.args || {}, vars);
    if (typeof resolved.selector === 'string' && resolved.selector.trim()) {
      selectors.push(resolved.selector.trim());
    }
    // Never look ahead into subsequent steps whose elements may only exist after step[firstMutatingIdx] opens a menu/modal.
    break;
  }
  return {
    host: String(pb?.host || '').toLowerCase(),
    pathPrefix: String(pb?.pathPrefix || ''),
    selectors,
    checkBeforeIndex: firstMutatingIdx >= 0 ? firstMutatingIdx : 0,
  };
}

function matchesPathSegmentPrefix(pathname, expPathPrefix) {
  const normExp = String(expPathPrefix || '/').replace(/\/+$/, '') || '/';
  if (normExp === '/') return true;
  const normPath = String(pathname || '/').replace(/\/+$/, '') || '/';
  return normPath === normExp || normPath.startsWith(normExp + '/');
}

function evaluatePreFlightAlignment(expectations, observation = {}) {
  const actualUrl = String(observation?.url || '').trim();
  const expHost = String(expectations?.host || '').toLowerCase();
  const expPathPrefix = String(expectations?.pathPrefix || '');
  if (actualUrl && /^https?:/i.test(actualUrl)) {
    try {
      const u = new URL(actualUrl);
      const actualHost = u.hostname.toLowerCase();
      const hostMatches = !expHost || actualHost === expHost || actualHost.endsWith('.' + expHost) || expHost.endsWith('.' + actualHost);
      if (!hostMatches) {
        const isAuth = AUTH_REDIRECT_RE.test(actualUrl);
        return {
          aligned: false,
          isAuthRedirect: isAuth,
          actualUrl,
          reason: isAuth
            ? `redirected_to_auth (${actualHost})`
            : `host_mismatch (expected ${expHost}, got ${actualHost})`,
        };
      }
      if (AUTH_REDIRECT_RE.test(actualUrl) && (!expPathPrefix || !AUTH_REDIRECT_RE.test(expPathPrefix))) {
        return {
          aligned: false,
          isAuthRedirect: true,
          actualUrl,
          reason: `redirected_to_auth (${u.pathname})`,
        };
      }
      if (expPathPrefix && expPathPrefix !== '/') {
        const rawPath = u.pathname || '/';
        const actualPrefix = normalizePathPrefix(rawPath);
        if (!matchesPathSegmentPrefix(rawPath, expPathPrefix) && !matchesPathSegmentPrefix(actualPrefix, expPathPrefix)) {
          return {
            aligned: false,
            isAuthRedirect: false,
            actualUrl,
            reason: `path_mismatch (expected ${expPathPrefix}, got ${rawPath})`,
          };
        }
      }
    } catch {}
  }
  const missingSelectors = Array.isArray(observation?.missingSelectors) ? observation.missingSelectors.filter(Boolean) : [];
  const totalChecked = Number(observation?.checkedSelectors) || 0;
  if (totalChecked > 0 && missingSelectors.length >= totalChecked) {
    return {
      aligned: false,
      isAuthRedirect: false,
      actualUrl,
      missingSelectors,
      reason: `selectors_missing (${missingSelectors.join(', ')})`,
    };
  }
  return { aligned: true, isAuthRedirect: false, actualUrl, reason: '' };
}

function inspectReplayStepEffect(tool, parsed) {
  if (!MUTATING_REPLAY_TOOLS.has(tool)) return { silentNoop: false, reason: '' };
  if (!parsed || typeof parsed !== 'object') return { silentNoop: false, reason: '' };
  const pc = parsed.pageChanges && typeof parsed.pageChanges === 'object' ? parsed.pageChanges : null;
  const domChanged = parsed.domChanged !== undefined ? parsed.domChanged : pc?.domChanged;
  const urlChanged = parsed.urlChanged !== undefined ? parsed.urlChanged : pc?.urlChanged;
  const activeTag = String(parsed.activeTag || parsed.activeElement || pc?.activeTag || '').toUpperCase();

  if (parsed.silentNoop === true || parsed.noop === true) {
    return { silentNoop: true, reason: String(parsed.reason || `${tool} reported silent_noop`) };
  }
  if (tool === 'browser_type' || tool === 'browser_paste') {
    if (parsed.typed === false || parsed.pasted === false || parsed.inserted === false || parsed.valueChanged === false) {
      return { silentNoop: true, reason: `${tool} did not modify target input value` };
    }
    if (domChanged === false && !urlChanged && parsed.pasted !== true && parsed.typed !== true) {
      return { silentNoop: true, reason: `${tool} produced no DOM or value change` };
    }
    if (activeTag === 'BODY' && domChanged !== true && !urlChanged && parsed.pasted !== true && parsed.typed !== true) {
      return { silentNoop: true, reason: `${tool} left focus on BODY with no DOM change` };
    }
    return { silentNoop: false, reason: '' };
  }
  if (tool === 'browser_click' || tool === 'browser_key') {
    if (parsed.changed === false || parsed.valueChanged === false) {
      return { silentNoop: true, reason: `${tool} reported no state change` };
    }
    if (domChanged === false && !urlChanged && parsed.changed !== true && !parsed.dialogOpened && !parsed.downloadStarted) {
      return { silentNoop: true, reason: `${tool} produced no DOM or URL change (silent_noop)` };
    }
    if (activeTag === 'BODY' && domChanged === false && !urlChanged) {
      return { silentNoop: true, reason: `${tool} left focus on BODY with no page change` };
    }
  }
  return { silentNoop: false, reason: '' };
}

function validateSafePageScript(script) {
  const code = String(script ?? '').trim();
  if (!code) return { ok: false, error: 'SCRIPT_EMPTY: script must be a non-empty string.' };
  if (code.length > MAX_SCRIPT_CHARS) {
    return { ok: false, error: `SCRIPT_TOO_LARGE: script length ${code.length} exceeds limit of ${MAX_SCRIPT_CHARS} chars.` };
  }
  for (const rule of UNSAFE_JS_PATTERNS) {
    if (rule.re.test(code)) {
      return { ok: false, error: `SCRIPT_UNSAFE: ${rule.reason}.` };
    }
  }
  return { ok: true, code };
}

function buildSafeScriptWrapper(code) {
  return `(async () => {
    const __res = await (async (fetch, XMLHttpRequest, WebSocket, EventSource, localStorage, sessionStorage, indexedDB, open) => {
      ${code}
    })(undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined);
    if (__res === undefined) return { ok: true, truncated: false, value: null };
    if (typeof __res === 'string') {
      if (__res.length > ${MAX_RESULT_BYTES}) {
        return { ok: true, truncated: true, originalLength: __res.length, value: __res.slice(0, ${MAX_RESULT_BYTES}) };
      }
      return { ok: true, truncated: false, value: __res };
    }
    let json;
    try {
      json = JSON.stringify(__res);
    } catch (err) {
      return { ok: false, error: 'SCRIPT_RESULT_NOT_SERIALIZABLE: ' + String(err && err.message ? err.message : err) };
    }
    if (json === undefined) return { ok: true, truncated: false, value: null };
    if (json.length > ${MAX_RESULT_BYTES}) {
      return { ok: true, truncated: true, originalLength: json.length, value: json.slice(0, ${MAX_RESULT_BYTES}) };
    }
    return { ok: true, truncated: false, value: JSON.parse(json) };
  })()`;
}

function isSensitiveText(val) {
  const s = String(val ?? '');
  if (!s) return false;
  return SECRET_TEXT_PATTERNS.some((re) => re.test(s));
}

function extractHostAndPath(rawUrl) {
  try {
    const u = new URL(String(rawUrl || ''));
    return {
      host: u.hostname.toLowerCase().replace(/^www\./, ''),
      pathPrefix: normalizePathPrefix(u.pathname || '/'),
    };
  } catch {
    return { host: '', pathPrefix: '/' };
  }
}

function normalizeStepArgs(tool, args, resolved = null) {
  if (!args || typeof args !== 'object') return null;
  const out = {};
  const resTarget = (resolved && typeof resolved === 'object' ? resolved : null)
    || (args._resolvedTarget && typeof args._resolvedTarget === 'object' ? args._resolvedTarget : null);
  const resolvedSel = resTarget?.selector ? String(resTarget.selector).slice(0, 200) : '';
  if (tool === 'browser_open' || tool === 'browser_navigate') {
    if (!args.url || typeof args.url !== 'string') return null;
    if (/^data:|^javascript:|^file:/i.test(args.url)) return null;
    out.url = args.url;
    if (args.alias) out.alias = String(args.alias).slice(0, 40);
    return out;
  }
  if (tool === 'browser_click') {
    // MCP browser_click schema accepts selector or x/y (NOT query)
    if (args.selector) out.selector = String(args.selector).slice(0, 200);
    else if (resolvedSel) out.selector = resolvedSel;
    else if (typeof args.x === 'number' && typeof args.y === 'number') {
      out.x = Math.round(args.x);
      out.y = Math.round(args.y);
    } else if (typeof resTarget?.x === 'number' && typeof resTarget?.y === 'number') {
      out.x = Math.round(resTarget.x);
      out.y = Math.round(resTarget.y);
    } else return null;
    if (args.button) out.button = String(args.button);
    if (args.clickCount) out.clickCount = Number(args.clickCount);
    return out;
  }
  if (tool === 'browser_type' || tool === 'browser_paste') {
    // MCP browser_type / browser_paste schemas accept selector (NOT query; browser_paste does not accept submit)
    const sel = args.selector ? String(args.selector).slice(0, 200) : resolvedSel;
    const allowSubmit = tool === 'browser_type';
    if (args.sensitive === true || isSensitiveText(args.text)) {
      return {
        ...(sel ? { selector: sel } : {}),
        text: '{{input}}',
        redacted: true,
        ...(args.clear ? { clear: true } : {}),
        ...(allowSubmit && args.submit ? { submit: true } : {}),
      };
    }
    if (sel) out.selector = sel;
    out.text = String(args.text ?? '').slice(0, 2000);
    if (args.clear) out.clear = true;
    if (allowSubmit && args.submit) out.submit = true;
    return out;
  }
  if (tool === 'browser_key') {
    if (!args.key) return null;
    out.key = String(args.key).slice(0, 40);
    if (Array.isArray(args.modifiers) && args.modifiers.length) out.modifiers = args.modifiers.map(String).slice(0, 4);
    return out;
  }
  if (tool === 'browser_scroll') {
    if (args.to) out.to = String(args.to);
    if (typeof args.deltaY === 'number') out.deltaY = Math.round(args.deltaY);
    if (typeof args.deltaX === 'number') out.deltaX = Math.round(args.deltaX);
    if (!out.to && out.deltaY === undefined && out.deltaX === undefined) out.deltaY = 500;
    return out;
  }
  if (tool === 'browser_wait') {
    if (args.selector) out.selector = String(args.selector).slice(0, 200);
    if (args.text) out.text = String(args.text).slice(0, 120);
    if (args.urlIncludes) out.urlIncludes = String(args.urlIncludes).slice(0, 120);
    if (typeof args.ms === 'number') out.ms = Math.min(10000, Math.max(50, Math.round(args.ms)));
    if (!Object.keys(out).length) return null;
    return out;
  }
  return null;
}

function computeStepFingerprint(steps = []) {
  const sig = (Array.isArray(steps) ? steps : []).map((s) => {
    if (!s || !s.tool) return '';
    const a = s.args && typeof s.args === 'object' ? s.args : {};
    if (s.tool === 'browser_open' || s.tool === 'browser_navigate') {
      const { host, pathPrefix } = extractHostAndPath(a.url || '');
      return `${s.tool}:${host}${pathPrefix}`;
    }
    if (s.tool === 'browser_click') {
      return `${s.tool}:${a.selector || (a.x != null ? `${Math.round(a.x / 20)}x${Math.round(a.y / 20)}` : '')}`;
    }
    if (s.tool === 'browser_type' || s.tool === 'browser_paste') {
      return `${s.tool}:${a.selector || ''}:${a.submit ? '1' : '0'}`;
    }
    if (s.tool === 'browser_key') return `${s.tool}:${a.key || ''}`;
    if (s.tool === 'browser_scroll') return `${s.tool}:${a.to || (a.deltaY > 0 ? 'down' : 'up')}`;
    if (s.tool === 'browser_wait') return `${s.tool}:${a.selector || a.urlIncludes || a.text || 'ms'}`;
    return s.tool;
  }).filter(Boolean).join('|');
  return crypto.createHash('sha1').update(sig || 'empty').digest('hex').slice(0, 6);
}

function distillStepsFromTrace(toolSteps = [], opts = {}) {
  const steps = [];
  let startUrl = '';
  for (const item of (Array.isArray(toolSteps) ? toolSteps : [])) {
    if (!item || item.ok === false || item.status === 'error') continue;
    const tool = String(item.tool || item.name || '').trim();
    if (!REPLAYABLE_TOOLS.has(tool)) continue;
    const args = item.args && typeof item.args === 'object' ? item.args : null;
    if (!args) continue;

    if (tool === 'browser_batch' && Array.isArray(args.steps)) {
      const resolvedList = Array.isArray(item.resolvedTargets) ? item.resolvedTargets : [];
      for (let idx = 0; idx < args.steps.length; idx++) {
        const bStep = args.steps[idx];
        if (!bStep || !bStep.action) continue;
        const mappedTool = `browser_${bStep.action}`;
        if (!REPLAYABLE_TOOLS.has(mappedTool)) continue;
        const normArgs = normalizeStepArgs(mappedTool, bStep, resolvedList[idx] || null);
        if (!normArgs) continue;
        if (!startUrl && normArgs.url) startUrl = normArgs.url;
        steps.push({ tool: mappedTool, args: normArgs });
        if (steps.length >= MAX_PLAYBOOK_STEPS) break;
      }
    } else {
      const normArgs = normalizeStepArgs(tool, args, item.resolvedTarget || null);
      if (!normArgs) continue;
      if (!startUrl && normArgs.url) startUrl = normArgs.url;
      steps.push({ tool, args: normArgs });
    }
    if (!startUrl && item.pageUrl && /^https?:/i.test(item.pageUrl)) {
      startUrl = item.pageUrl;
    }
    if (steps.length >= MAX_PLAYBOOK_STEPS) break;
  }

  if (!startUrl && opts && typeof opts.fallbackUrl === 'string' && /^https?:/i.test(opts.fallbackUrl)) {
    startUrl = opts.fallbackUrl;
  }

  const vars = new Set();
  for (const s of steps) {
    const raw = JSON.stringify(s.args);
    const matches = raw.match(/\{\{([a-zA-Z0-9_]+)\}\}/g) || [];
    for (const m of matches) vars.add(m.slice(2, -2));
  }
  const parsed = extractHostAndPath(startUrl);
  const host = parsed.host || String(opts?.fallbackHost || '').toLowerCase().replace(/^www\./, '').trim();
  const pathPrefix = parsed.host ? parsed.pathPrefix : (opts?.fallbackPathPrefix || '/');
  return {
    steps,
    vars: [...vars],
    startUrl,
    host,
    pathPrefix,
    stepFingerprint: computeStepFingerprint(steps),
  };
}

function applyVarsDeep(obj, vars = {}) {
  if (typeof obj === 'string') return substituteVars(obj, vars);
  if (Array.isArray(obj)) return obj.map((v) => applyVarsDeep(v, vars));
  if (obj && typeof obj === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(obj)) out[k] = applyVarsDeep(v, vars);
    return out;
  }
  return obj;
}

const STRATEGY_LABELS = {
  ax_click: 'ax_click (ref/selector click)',
  coord_click: 'coord_click (screenshot + x/y)',
  type_or_paste: 'type_or_paste',
  keyboard: 'keyboard (browser_key)',
  select: 'select',
  scroll_or_wait: 'scroll_or_wait',
  dom_script: 'dom_script (agent_page_run/batch)',
};

function hostFromUrlSafe(rawUrl) {
  if (!rawUrl || typeof rawUrl !== 'string') return '';
  try { return new URL(rawUrl).hostname.toLowerCase().replace(/^www\./, ''); } catch { return ''; }
}

const LOCAL_TOOL_NAMES = new Set([
  'agent_run_shell',
  'agent_run_code',
  'agent_workspace_file',
  'agent_install_skill',
  'agent_list_skills',
  'agent_read_skill',
  'agent_toggle_skill',
  'agent_delete_skill',
]);

const KNOWN_LOCAL_CLIS = new Set([
  'mineru', 'ffmpeg', 'ffprobe', 'yt-dlp', 'pandoc', 'sqlite3',
  'uv', 'pip', 'pip3', 'npm', 'npx', 'pnpm', 'yarn', 'brew',
  'git', 'docker', 'python', 'python3', 'node', 'cargo', 'jq', 'rg', 'rsync', 'tar', 'unzip',
]);

function extractCliBinaryFromCommand(command = '') {
  const raw = String(command || '').trim();
  if (!raw) return '';
  // Skip leading env assignments or cd/export prefixes
  const segments = raw.split(/(?:&&|\|\||;|\|)/);
  for (const seg of segments) {
    const tokens = seg.trim().split(/\s+/).filter(Boolean);
    for (const tok of tokens) {
      if (/^[A-Za-z_][A-Za-z0-9_]*=/.test(tok)) continue;
      if (tok === 'cd' || tok === 'export') break;
      if (tok === 'env' || tok === 'sudo' || tok === 'time' || tok === 'nohup') continue;
      const base = tok.replace(/^["']|["']$/g, '').split('/').pop().toLowerCase();
      if (KNOWN_LOCAL_CLIS.has(base)) return base;
      break;
    }
  }
  return '';
}

function resolveLocalScopeKey(toolName = '', args = {}) {
  const tool = String(toolName || '').trim();
  if (!LOCAL_TOOL_NAMES.has(tool)) return '';
  if (tool === 'agent_run_shell') {
    const cli = extractCliBinaryFromCommand(args?.command || '');
    if (cli) return `local:${cli}`;
  }
  return `local:${tool}`;
}

function classifyLocalToolSignal(toolName = '', rawResult = null, parsedRes = null, errorText = '') {
  const tool = String(toolName || '').trim();
  if (!LOCAL_TOOL_NAMES.has(tool)) return null;
  const src = (rawResult && typeof rawResult === 'object') ? rawResult : ((parsedRes && typeof parsedRes === 'object') ? parsedRes : {});
  const exitCodeRaw = src.exitCode !== undefined ? src.exitCode : parsedRes?.exitCode;
  const exitCode = (typeof exitCodeRaw === 'number' && Number.isFinite(exitCodeRaw)) ? exitCodeRaw : null;
  const timedOut = Boolean(src.timedOut || parsedRes?.timedOut);
  const spawnCode = String(src.spawnErrorCode || parsedRes?.spawnErrorCode || '').toUpperCase();
  const msg = String(errorText || src.error || parsedRes?.error || src.stderr || parsedRes?.stderr || '').trim();
  const failed = src.ok === false || src.isError === true || parsedRes?.ok === false || (exitCode !== null && exitCode !== 0) || timedOut || Boolean(errorText);

  let errorCategory = '';
  if (failed) {
    if (timedOut || /\bETIMEDOUT\b|timed?\s*out|timeout/i.test(msg)) {
      errorCategory = 'TIMEOUT';
    } else if (/exceeds?\s+\d+\s*(?:mb|kb|gb|bytes?)\s*limit|too\s+large|maxBuffer|EFBIG|SIZE_LIMIT|file\s+size\s+limit/i.test(msg)) {
      errorCategory = 'SIZE_LIMIT';
    } else if (exitCode === 127 || /command\s+not\s+found|not\s+recognized\s+as\s+an\s+internal|spawn\s+\S+\s+ENOENT/i.test(msg)) {
      errorCategory = 'COMMAND_NOT_FOUND';
    } else if (spawnCode === 'EACCES' || spawnCode === 'EPERM' || exitCode === 126 || /\b(?:EACCES|EPERM)\b|permission\s+denied|access\s+denied|outside\s+allowed|sensitive\s+path|blocked/i.test(msg)) {
      errorCategory = 'EACCES';
    } else if (spawnCode === 'ENOENT' || /\bENOENT\b|no\s+such\s+file\s+or\s+directory|(?:file|directory|working\s+directory)\s+(?:not\s+found|does\s+not\s+exist)/i.test(msg)) {
      errorCategory = 'ENOENT';
    } else if (/no\s+skills?\s+matched|not\s+found|\b404\b|could\s+not\s+find|cannot\s+find/i.test(msg)) {
      errorCategory = 'NOT_FOUND';
    } else if (/is\s+required|unsupported\s+(?:language|action)|invalid\s+(?:arg|option|flag|parameter|path|json)|unknown\s+(?:option|flag|action|tool)|syntax\s*error/i.test(msg)) {
      errorCategory = 'INVALID_ARGS';
    } else if (exitCode !== null && exitCode !== 0) {
      errorCategory = 'NONZERO_EXIT';
    } else {
      errorCategory = 'LOCAL_ERROR';
    }
  }

  return {
    isLocal: true,
    ...(exitCode !== null ? { exitCode } : {}),
    ...(timedOut ? { timedOut: true } : {}),
    ...(errorCategory ? { errorCategory } : {}),
  };
}

function sanitizeLocalHint(text = '') {
  let s = String(text || '').replace(/\s+/g, ' ').trim();
  if (!s) return '';
  // Strip secrets / tokens
  s = s.replace(/\b(?:Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{6,}/gi, '[REDACTED]');
  s = s.replace(/\b(?:sk-[A-Za-z0-9_-]{12,}|panvo_[A-Za-z0-9_-]{8,}|ghp_[A-Za-z0-9]{12,}|gho_[A-Za-z0-9]{12,})\b/g, '[REDACTED]');
  s = s.replace(/(?:password|passwd|pwd|secret|api[_-]?key|access[_-]?token|token)\s*[=:]\s*\S+/gi, '[REDACTED]');
  // Strip absolute Unix/macOS paths, home tilde paths, and Windows paths
  s = s.replace(/(?:~\/|\/(?:Users|home|tmp|var|etc|opt|Applications|Volumes|Library|System|private)\/[^\s"'`,;)]+)/g, '<path>');
  s = s.replace(/[A-Za-z]:\\[^\s"'`,;)]+/g, '<path>');
  return s.slice(0, 220);
}

function buildLocalAntiPatternHint(scopeKey, errorCategory) {
  const scope = String(scopeKey || 'local:shell');
  const cat = String(errorCategory || 'LOCAL_ERROR');
  if (scope === 'local:agent_install_skill' || scope === 'local:skill') {
    if (cat === 'SIZE_LIMIT') {
      return sanitizeLocalHint(`For ${scope} (SIZE_LIMIT): inspect repository structure and package size first, or install a targeted skill subdirectory instead of downloading an oversized archive.`);
    }
    if (cat === 'NOT_FOUND') {
      return sanitizeLocalHint(`For ${scope} (NOT_FOUND): verify the exact skill name or list available skills in the source repository before installing.`);
    }
  }
  const templates = {
    SIZE_LIMIT: `For ${scope} (SIZE_LIMIT): check target archive/file size before downloading or reading, and narrow scope to a smaller subset.`,
    NOT_FOUND: `For ${scope} (NOT_FOUND): verify the exact target identifier or list available items before retrying.`,
    ENOENT: `For ${scope} (ENOENT): verify target file or directory existence (list/stat) before reading, writing, or executing.`,
    EACCES: `For ${scope} (EACCES): verify workspace folder boundaries and permissions before retrying.`,
    COMMAND_NOT_FOUND: `For ${scope} (COMMAND_NOT_FOUND): check binary availability in PATH before invoking the CLI, or fall back to an available tool.`,
    TIMEOUT: `For ${scope} (TIMEOUT): narrow command scope, avoid interactive/blocking operations, or split into smaller steps.`,
    INVALID_ARGS: `For ${scope} (INVALID_ARGS): verify required parameters, supported actions, and CLI flags before retrying.`,
    NONZERO_EXIT: `For ${scope} (NONZERO_EXIT): inspect stderr and preconditions, then adjust flags or inputs before retrying the same command.`,
    LOCAL_ERROR: `For ${scope} (LOCAL_ERROR): verify preconditions and adjust parameters instead of repeating the same failing call.`,
  };
  return sanitizeLocalHint(templates[cat] || templates.LOCAL_ERROR);
}

function extractLocalAntiPatternsFromTrace(toolSteps = []) {
  if (!Array.isArray(toolSteps) || toolSteps.length === 0) return { discovered: [], recoveredScopes: [] };
  const statsByScope = new Map(); // scopeKey -> { okCount, failCount, categories: Map<cat, { count, recovered }> }

  for (const st of toolSteps) {
    if (!st) continue;
    const tool = String(st.tool || st.name || '');
    if (!LOCAL_TOOL_NAMES.has(tool)) continue;
    const args = st.args && typeof st.args === 'object' ? st.args : {};
    const scopeKey = resolveLocalScopeKey(tool, args);
    if (!scopeKey) continue;

    let entry = statsByScope.get(scopeKey);
    if (!entry) {
      entry = { tool, okCount: 0, failCount: 0, categories: new Map(), pendingFailCats: new Set() };
      statsByScope.set(scopeKey, entry);
    }

    const failed = st.ok === false || (typeof st.exitCode === 'number' && st.exitCode !== 0);
    if (failed) {
      const cat = String(st.errorCategory || classifyLocalToolSignal(tool, st, null, st.error || '')?.errorCategory || 'LOCAL_ERROR');
      entry.failCount += 1;
      entry.pendingFailCats.add(cat);
      const curCat = entry.categories.get(cat) || { count: 0, recovered: false };
      curCat.count += 1;
      entry.categories.set(cat, curCat);
    } else {
      entry.okCount += 1;
      if (entry.pendingFailCats.size > 0) {
        for (const cat of entry.pendingFailCats) {
          const curCat = entry.categories.get(cat);
          if (curCat) curCat.recovered = true;
        }
        entry.pendingFailCats.clear();
      }
    }
  }

  const discovered = [];
  const recoveredScopes = [];

  for (const [scopeKey, entry] of statsByScope.entries()) {
    if (entry.failCount === 0 && entry.okCount > 0) {
      recoveredScopes.push(scopeKey);
      continue;
    }
    for (const [cat, info] of entry.categories.entries()) {
      // Trigger when: (a) local tool hit errorCategory and then succeeded after adjustment, OR (b) repeated >= 2 hits of same errorCategory
      if (info.recovered || info.count >= 2) {
        discovered.push({
          scope: 'local',
          host: scopeKey,
          tool: entry.tool,
          errorCategory: cat,
          avoidStrategy: `local:${cat}`,
          preferStrategy: 'local:mitigated',
          hint: buildLocalAntiPatternHint(scopeKey, cat),
        });
      }
    }
  }

  return { discovered, recoveredScopes };
}

function getLocalScopeCandidates(routeDomain = '') {
  const key = String(routeDomain || '').trim().toLowerCase();
  if (!key || !key.startsWith('local:')) return [];
  const sub = key.slice('local:'.length);
  if (sub === 'skill') {
    return ['local:skill', 'local:agent_install_skill', 'local:agent_read_skill', 'local:agent_list_skills', 'local:agent_toggle_skill', 'local:agent_delete_skill'];
  }
  if (sub === 'file') {
    return ['local:file', 'local:agent_workspace_file'];
  }
  if (sub === 'shell') {
    return ['local:shell', 'local:agent_run_shell', 'local:agent_run_code'];
  }
  if (sub.startsWith('agent_')) {
    return [key];
  }
  // Specific CLI like local:ffmpeg / local:mineru -> exact match plus generic shell pitfalls
  return [key, 'local:agent_run_shell'];
}

function extractAntiPatternsFromTrace(toolSteps = [], { fallbackHost = '', fallbackUrl = '' } = {}) {
  if (!Array.isArray(toolSteps) || toolSteps.length === 0) return { discovered: [], recoveredStrategies: [] };
  let curHost = String(fallbackHost || hostFromUrlSafe(fallbackUrl) || '').toLowerCase().replace(/^www\./, '');
  const discovered = [];
  const seenKeys = new Set();
  const succeededByHost = new Map(); // host -> Set<strategy>
  const failedByHost = new Map(); // host -> Set<strategy>

  let failStrat = '';
  let failHost = '';
  let failStreak = 0;

  for (let i = 0; i < toolSteps.length; i++) {
    const st = toolSteps[i];
    if (!st) continue;
    const tool = String(st.tool || st.name || '');
    const args = st.args && typeof st.args === 'object' ? st.args : {};
    const stepHost = hostFromUrlSafe(st.pageUrl || args.url || '');
    if (stepHost) curHost = stepHost;
    const strat = classifyInteractionStrategy(tool, args);
    // Treat passive inspection and scroll/wait as neutral so they neither break a failure streak nor become a preferStrategy
    if (!strat || strat === 'visual_inspect' || strat === 'scroll_or_wait' || !curHost) continue;

    const failedOrNoop = st.ok === false || st.silentNoop === true;
    if (failedOrNoop) {
      if (!failedByHost.has(curHost)) failedByHost.set(curHost, new Set());
      failedByHost.get(curHost).add(strat);
      if (strat === failStrat && curHost === failHost) {
        failStreak += 1;
      } else {
        failStrat = strat;
        failHost = curHost;
        failStreak = 1;
      }
    } else {
      if (!succeededByHost.has(curHost)) succeededByHost.set(curHost, new Set());
      succeededByHost.get(curHost).add(strat);
      // Only record high-confidence structural recovery: >=2 consecutive fails/no-ops of strategy A followed by success of distinct strategy B on same host
      if (failStreak >= 2 && failStrat && failHost === curHost && strat !== failStrat) {
        const key = `${curHost}|${failStrat}|${strat}`;
        if (!seenKeys.has(key)) {
          seenKeys.add(key);
          const avoidLbl = STRATEGY_LABELS[failStrat] || failStrat;
          const prefLbl = STRATEGY_LABELS[strat] || strat;
          discovered.push({
            host: curHost,
            avoidStrategy: failStrat,
            preferStrategy: strat,
            hint: `On ${curHost}, ${avoidLbl} failed/no-oped repeatedly; prefer ${prefLbl} instead.`,
          });
        }
      }
      failStrat = '';
      failHost = '';
      failStreak = 0;
    }
  }

  // Strategies that succeeded cleanly on a host with ZERO failures/no-ops in this run (used for auto-decay)
  const recoveredStrategies = [];
  for (const [host, okSet] of succeededByHost.entries()) {
    const badSet = failedByHost.get(host);
    for (const strat of okSet) {
      if (!badSet || !badSet.has(strat)) {
        recoveredStrategies.push({ host, strategy: strat });
      }
    }
  }
  return { discovered, recoveredStrategies };
}

function createPlaybookManager({ filePath = null, maxPlaybooks = MAX_PLAYBOOKS } = {}) {
  let playbooks = [];
  let antiPatterns = [];

  function pruneAntiPatterns(now = Date.now()) {
    antiPatterns = antiPatterns.filter((ap) => ap && ap.host && ap.avoidStrategy && ap.preferStrategy && (ap.hits || 0) > 0 && (now - (ap.lastSeenAt || 0) <= ANTI_PATTERN_TTL_MS));
    // Enforce per-host cap (keep highest hits, then most recent)
    const byHost = new Map();
    for (const ap of antiPatterns) {
      const h = ap.host.toLowerCase();
      if (!byHost.has(h)) byHost.set(h, []);
      byHost.get(h).push(ap);
    }
    const kept = [];
    for (const list of byHost.values()) {
      list.sort((a, b) => (b.hits - a.hits) || ((b.lastSeenAt || 0) - (a.lastSeenAt || 0)));
      kept.push(...list.slice(0, MAX_ANTI_PATTERNS_PER_HOST));
    }
    kept.sort((a, b) => ((b.lastSeenAt || 0) - (a.lastSeenAt || 0)));
    antiPatterns = kept.slice(0, MAX_ANTI_PATTERNS);
  }

  function load() {
    if (!filePath) return;
    try {
      if (!fs.existsSync(filePath)) return;
      const raw = JSON.parse(fs.readFileSync(filePath, 'utf8'));
      if (raw && raw.version === 1 && Array.isArray(raw.playbooks)) {
        playbooks = raw.playbooks.filter((p) => p && typeof p.id === 'string' && Array.isArray(p.steps));
      }
      if (raw && Array.isArray(raw.antiPatterns)) {
        antiPatterns = raw.antiPatterns.filter((ap) => ap && typeof ap.id === 'string' && ap.host && ap.avoidStrategy && ap.preferStrategy);
        pruneAntiPatterns();
      }
    } catch {
      playbooks = [];
      antiPatterns = [];
    }
  }

  function persist() {
    if (!filePath) return false;
    try {
      fs.mkdirSync(path.dirname(filePath), { recursive: true });
      const tmp = `${filePath}.${process.pid}.tmp`;
      const data = JSON.stringify({ version: 1, updatedAt: Date.now(), playbooks, antiPatterns }, null, 2);
      fs.writeFileSync(tmp, data, { encoding: 'utf8', mode: 0o600 });
      fs.renameSync(tmp, filePath);
      if (process.platform !== 'win32') {
        try { fs.chmodSync(filePath, 0o600); } catch {}
      }
      return true;
    } catch {
      return false;
    }
  }

  function recordAntiPatternsFromRun({ toolSteps = [], fallbackHost = '', fallbackUrl = '', now = Date.now() } = {}) {
    const { discovered, recoveredStrategies } = extractAntiPatternsFromTrace(toolSteps, { fallbackHost, fallbackUrl });
    const localRes = extractLocalAntiPatternsFromTrace(toolSteps);
    const allDiscovered = [...discovered, ...localRes.discovered];
    let changed = false;

    for (const item of allDiscovered) {
      const idSource = item.scope === 'local'
        ? `${item.host}|${item.errorCategory}`
        : `${item.host}|${item.avoidStrategy}|${item.preferStrategy}`;
      const id = 'ap_' + crypto.createHash('sha1').update(idSource).digest('hex').slice(0, 12);
      const existing = antiPatterns.find((ap) => ap.id === id);
      if (existing) {
        existing.hits = Math.min(20, (existing.hits || 0) + 1);
        existing.lastSeenAt = now;
        existing.hint = item.hint;
      } else {
        antiPatterns.push({
          id,
          ...(item.scope === 'local' ? { scope: 'local', tool: item.tool, errorCategory: item.errorCategory } : {}),
          host: item.host,
          avoidStrategy: item.avoidStrategy,
          preferStrategy: item.preferStrategy,
          hint: item.hint,
          hits: 1,
          createdAt: now,
          lastSeenAt: now,
        });
      }
      changed = true;
    }

    // Auto-decay obsolete web pitfalls when the previously-avoided strategy now succeeds cleanly on that host
    for (const rec of recoveredStrategies) {
      for (const ap of antiPatterns) {
        if (ap.scope !== 'local' && ap.host === rec.host && ap.avoidStrategy === rec.strategy) {
          ap.hits = (ap.hits || 1) - 1;
          changed = true;
        }
      }
    }

    // Auto-decay obsolete local pitfalls when that local:<tool|cli> scope succeeds cleanly with zero failures
    for (const scopeKey of localRes.recoveredScopes) {
      for (const ap of antiPatterns) {
        if ((ap.scope === 'local' || String(ap.host || '').startsWith('local:')) && ap.host === scopeKey) {
          ap.hits = (ap.hits || 1) - 1;
          changed = true;
        }
      }
    }

    if (changed) {
      pruneAntiPatterns(now);
      persist();
    }
    return { added: allDiscovered.length, total: antiPatterns.length };
  }

  function getAntiPatternsForHost(host, limit = 3, now = Date.now()) {
    const target = String(host || '').trim().toLowerCase().replace(/^www\./, '');
    if (!target || target.startsWith('local:')) return [];
    pruneAntiPatterns(now);
    const matched = antiPatterns.filter((ap) => ap.scope !== 'local' && !String(ap.host || '').startsWith('local:') && (ap.host === target || target.endsWith('.' + ap.host)));
    matched.sort((a, b) => (b.hits - a.hits) || ((b.lastSeenAt || 0) - (a.lastSeenAt || 0)));
    return matched.slice(0, Math.max(1, Math.min(5, Number(limit) || 3)));
  }

  function getAntiPatternsForLocal(routeDomain = '', limit = 3, now = Date.now()) {
    const candidates = getLocalScopeCandidates(routeDomain);
    if (!candidates.length) return [];
    pruneAntiPatterns(now);
    const candidateSet = new Set(candidates);
    const exactKey = candidates[0];
    const matched = antiPatterns.filter((ap) => (ap.scope === 'local' || String(ap.host || '').startsWith('local:')) && candidateSet.has(String(ap.host || '').toLowerCase()));
    matched.sort((a, b) => {
      const aExact = String(a.host || '').toLowerCase() === exactKey ? 1 : 0;
      const bExact = String(b.host || '').toLowerCase() === exactKey ? 1 : 0;
      return (bExact - aExact) || (b.hits - a.hits) || ((b.lastSeenAt || 0) - (a.lastSeenAt || 0));
    });
    return matched.slice(0, Math.max(1, Math.min(5, Number(limit) || 3)));
  }

  function listAntiPatterns() {
    pruneAntiPatterns();
    return antiPatterns.map((ap) => ({ ...ap }));
  }

  function listPlaybooks() {
    return playbooks.map((p) => ({
      id: p.id,
      name: p.name,
      description: p.description || '',
      host: p.host || '',
      pathPrefix: p.pathPrefix || '/',
      urlPattern: p.urlPattern || '',
      stepCount: p.steps.length,
      vars: Array.isArray(p.vars) ? p.vars : [],
      successCount: p.successCount || 0,
      failCount: p.failCount || 0,
      consecutiveFailures: p.consecutiveFailures || 0,
      degraded: !!p.degraded,
      lastCheckOutcome: p.lastCheckOutcome || '',
      lastFailureReason: p.lastFailureReason || '',
      autoDistilled: !!p.autoDistilled,
      lastRunAt: p.lastRunAt || null,
      updatedAt: p.updatedAt || p.createdAt,
    }));
  }

  function getPlaybook(idOrName) {
    const key = String(idOrName || '').trim().toLowerCase();
    if (!key) return null;
    return playbooks.find((p) => p.id.toLowerCase() === key || p.name.toLowerCase() === key) || null;
  }

  function savePlaybook(input = {}) {
    const name = String(input.name || '').trim().slice(0, 80);
    if (!name) return { ok: false, error: 'Playbook name is required.' };
    const rawSteps = Array.isArray(input.steps) ? input.steps : [];
    const cleanSteps = [];
    for (const s of rawSteps) {
      if (!s || !REPLAYABLE_TOOLS.has(s.tool)) continue;
      const normArgs = normalizeStepArgs(s.tool, s.args);
      if (!normArgs) continue;
      cleanSteps.push({ tool: s.tool, args: normArgs });
      if (cleanSteps.length >= MAX_PLAYBOOK_STEPS) break;
    }
    if (!cleanSteps.length) return { ok: false, error: 'No valid replayable steps to save.' };

    const vars = new Set();
    for (const s of cleanSteps) {
      const matches = JSON.stringify(s.args).match(/\{\{([a-zA-Z0-9_]+)\}\}/g) || [];
      for (const m of matches) vars.add(m.slice(2, -2));
    }
    const { host, pathPrefix } = extractHostAndPath(input.startUrl || cleanSteps.find((s) => s.args?.url)?.args?.url || '');
    const stepFingerprint = input.stepFingerprint || computeStepFingerprint(cleanSteps);
    const now = Date.now();
    const existingIdx = playbooks.findIndex((p) => p.name.toLowerCase() === name.toLowerCase());
    if (existingIdx >= 0 && input.overwrite !== false) {
      const prev = playbooks[existingIdx];
      playbooks[existingIdx] = {
        ...prev,
        description: String(input.description ?? prev.description ?? '').trim().slice(0, 240),
        host: input.host || host || prev.host,
        pathPrefix: input.pathPrefix || pathPrefix || prev.pathPrefix,
        urlPattern: input.urlPattern || (host ? `${host}${pathPrefix}` : prev.urlPattern),
        steps: cleanSteps,
        stepFingerprint,
        vars: [...vars],
        degraded: false,
        consecutiveFailures: 0,
        lastFailureReason: '',
        ...(input.autoDistilled !== undefined ? { autoDistilled: !!input.autoDistilled } : {}),
        ...(input.initialSuccessCount ? { successCount: Math.max(prev.successCount || 0, Number(input.initialSuccessCount) || 0) } : {}),
        updatedAt: now,
      };
      persist();
      return { ok: true, updated: true, playbook: playbooks[existingIdx] };
    }

    const id = 'pb_' + crypto.randomBytes(6).toString('hex');
    const rec = {
      id,
      name,
      description: String(input.description || '').trim().slice(0, 240),
      host: input.host || host,
      pathPrefix: input.pathPrefix || pathPrefix,
      urlPattern: input.urlPattern || (host ? `${host}${pathPrefix}` : ''),
      steps: cleanSteps,
      stepFingerprint,
      vars: [...vars],
      successCount: Math.max(0, Number(input.initialSuccessCount) || 0),
      failCount: 0,
      consecutiveFailures: 0,
      degraded: false,
      lastCheckOutcome: input.initialSuccessCount ? 'verified' : '',
      lastFailureReason: '',
      autoDistilled: !!input.autoDistilled,
      createdAt: now,
      updatedAt: now,
      lastRunAt: null,
      ...(input.sourceRunId ? { sourceRunId: String(input.sourceRunId) } : {}),
    };
    playbooks.unshift(rec);
    if (playbooks.length > maxPlaybooks) playbooks.length = maxPlaybooks;
    persist();
    return { ok: true, created: true, playbook: rec };
  }

  function deletePlaybook(idOrName) {
    const key = String(idOrName || '').trim().toLowerCase();
    const idx = playbooks.findIndex((p) => p.id.toLowerCase() === key || p.name.toLowerCase() === key);
    if (idx < 0) return { ok: false, error: `Playbook "${idOrName}" not found.` };
    const [removed] = playbooks.splice(idx, 1);
    persist();
    return { ok: true, deleted: removed.id, name: removed.name };
  }

  function findMatchingPlaybooks(url = '', hint = '') {
    const { host, pathPrefix } = extractHostAndPath(url);
    const q = String(hint || '').trim().toLowerCase();
    const qTokens = q.split(/[\s,，。！？!?:/]+/).filter((w) => w.length >= 2).slice(0, 8);
    return playbooks
      .map((p) => {
        let score = 0;
        let hintScore = 0;
        if (host && p.host === host) {
          score += 5;
          if (p.pathPrefix && pathPrefix.startsWith(p.pathPrefix)) score += 3;
        }
        if (q) {
          const hay = `${p.name} ${p.description || ''} ${p.urlPattern || ''}`.toLowerCase();
          if (hay.includes(q)) {
            hintScore += 4;
          } else if (qTokens.length) {
            const hits = qTokens.filter((tok) => hay.includes(tok)).length;
            if (hits > 0) hintScore += Math.min(4, hits * 2);
          }
          score += hintScore;
        }
        if (p.degraded) score = Math.max(0, score - 2);
        return { p, score, hintScore };
      })
      .filter((x) => x.score > 0)
      .sort((a, b) => Number(!!a.p.degraded) - Number(!!b.p.degraded) || b.score - a.score || ((b.p.successCount || 0) - (a.p.successCount || 0)))
      .slice(0, 5)
      .map(({ p, hintScore }) => ({
        id: p.id,
        name: p.name,
        description: p.description,
        host: p.host || '',
        pathPrefix: p.pathPrefix || '/',
        urlPattern: p.urlPattern,
        stepCount: p.steps.length,
        vars: p.vars,
        successCount: p.successCount || 0,
        failCount: p.failCount || 0,
        degraded: !!p.degraded,
        lastCheckOutcome: p.lastCheckOutcome || '',
        hintScore,
      }));
  }

  function findL1Candidate(url = '', hint = '') {
    const matches = findMatchingPlaybooks(url, hint);
    const healthyEligible = matches.filter((m) => {
      if (m.degraded) return false;
      const total = (m.successCount || 0) + (m.failCount || 0);
      if ((m.successCount || 0) < 2) return false;
      const failRate = total > 0 ? (m.failCount || 0) / total : 0;
      return failRate < 0.2;
    });
    if (!healthyEligible.length) return null;
    // When multiple distinct playbooks exist for the same host (e.g. SPA tasks),
    // require a positive intent/hint match so unrelated tasks do not cross-trigger.
    const sameHostCount = healthyEligible.filter((m) => m.host && m.host === healthyEligible[0].host).length;
    if (sameHostCount > 1 && String(hint || '').trim()) {
      const withHint = healthyEligible.find((m) => (m.hintScore || 0) > 0);
      return withHint || null;
    }
    return healthyEligible[0];
  }

  function autoDistillAndSave({
    toolSteps = [],
    userPrompt = '',
    runId = '',
    minSteps = 2,
    fallbackUrl = '',
    fallbackHost = '',
    fallbackPathPrefix = '/',
  } = {}) {
    const distilled = distillStepsFromTrace(toolSteps, { fallbackUrl, fallbackHost, fallbackPathPrefix });
    if (!distilled.host || distilled.steps.length < Math.max(1, Number(minSteps) || 2)) {
      return { ok: false, skipped: true, reason: 'insufficient_reusable_steps' };
    }
    const fp = distilled.stepFingerprint || computeStepFingerprint(distilled.steps);
    const pathPart = distilled.pathPrefix === '/' ? '' : distilled.pathPrefix;
    const baseName = `auto:${distilled.host}${pathPart}#${fp}`.slice(0, 80);
    const desc = String(userPrompt || '').replace(/\s+/g, ' ').trim().slice(0, 180)
      || `Auto-distilled flow for ${distilled.host}${distilled.pathPrefix}`;
    // Only merge & increment successCount when host, pathPrefix, AND stepFingerprint match
    const existing = playbooks.find((p) => (
      p.autoDistilled
      && p.host === distilled.host
      && (p.pathPrefix || '/') === distilled.pathPrefix
      && (p.stepFingerprint || computeStepFingerprint(p.steps)) === fp
    )) || playbooks.find((p) => p.name.toLowerCase() === baseName.toLowerCase());
    const nextSuccess = existing ? (existing.successCount || 0) + 1 : 1;
    return savePlaybook({
      name: existing ? existing.name : baseName,
      description: desc,
      steps: distilled.steps,
      stepFingerprint: fp,
      startUrl: distilled.startUrl,
      host: distilled.host,
      pathPrefix: distilled.pathPrefix,
      sourceRunId: runId,
      autoDistilled: true,
      initialSuccessCount: nextSuccess,
      overwrite: true,
    });
  }

  async function replayPlaybook(idOrName, { winId = null, vars = {}, callMcpTool, verifyStep = null, preFlightCheck = null } = {}) {
    const pb = getPlaybook(idOrName);
    if (!pb) return { ok: false, error: `Playbook "${idOrName}" not found.` };
    if (typeof callMcpTool !== 'function') return { ok: false, error: 'MCP tool caller unavailable.' };

    const missingVars = (pb.vars || []).filter((v) => vars[v] === undefined || vars[v] === null);
    if (missingVars.length) {
      return { ok: false, error: `MISSING_VARS: Playbook "${pb.name}" requires variable(s): ${missingVars.join(', ')}` };
    }

    const preFlightExp = extractPreFlightExpectations(pb, vars);
    let preFlightChecked = false;
    let curWinId = winId;
    const results = [];
    const warnings = [];
    let failedAt = null;
    for (let i = 0; i < pb.steps.length; i++) {
      const step = pb.steps[i];
      if (!preFlightChecked && typeof preFlightCheck === 'function' && i === preFlightExp.checkBeforeIndex && curWinId != null) {
        preFlightChecked = true;
        try {
          const obs = await preFlightCheck({
            winId: curWinId,
            expectedHost: preFlightExp.host,
            expectedPathPrefix: preFlightExp.pathPrefix,
            selectors: preFlightExp.selectors,
          });
          if (obs && !obs.skipped) {
            const alignment = evaluatePreFlightAlignment(preFlightExp, obs);
            if (!alignment.aligned) {
              pb.lastRunAt = Date.now();
              pb.lastCheckOutcome = 'state_mismatch';
              if (!alignment.isAuthRedirect) {
                pb.failCount = (pb.failCount || 0) + 1;
                pb.consecutiveFailures = (pb.consecutiveFailures || 0) + 1;
                pb.lastFailureReason = String(alignment.reason || 'state_mismatch').slice(0, 200);
                if (pb.consecutiveFailures >= DEGRADE_FAILURE_THRESHOLD) pb.degraded = true;
              }
              persist();
              return {
                ok: false,
                checkOutcome: 'state_mismatch',
                fallbackToDynamicPlan: true,
                isAuthRedirect: !!alignment.isAuthRedirect,
                mismatchReason: alignment.reason,
                expected: { host: preFlightExp.host, pathPrefix: preFlightExp.pathPrefix, selectors: preFlightExp.selectors },
                actualUrl: alignment.actualUrl || '',
                degraded: !!pb.degraded,
                playbookId: pb.id,
                name: pb.name,
                winId: curWinId,
                completedSteps: results.filter((r) => r.ok && !r.silentNoop).length,
                totalSteps: pb.steps.length,
                results,
                message: `Playbook "${pb.name}" aborted before step ${i + 1} due to page state mismatch (${alignment.reason}). Fall back to dynamic planning (inspect current page with browser_snapshot or handle login/redirect).`,
              };
            }
          }
        } catch {}
      }
      const stepArgs = applyVarsDeep(step.args, vars);
      if (step.tool !== 'browser_open' && curWinId != null && stepArgs.winId === undefined) {
        stepArgs.winId = curWinId;
      }
      try {
        const res = await callMcpTool(step.tool, stepArgs);
        if (res?.isError) {
          const errText = res?.content?.[0]?.text || 'Tool returned error';
          results.push({ index: i, tool: step.tool, ok: false, error: String(errText).slice(0, 200) });
          failedAt = i;
          break;
        }
        let parsed = null;
        try {
          parsed = JSON.parse(res?.content?.[0]?.text || '{}');
        } catch {}
        if (step.tool === 'browser_open' && parsed && parsed.winId != null) {
          curWinId = parsed.winId;
        }
        let effect = inspectReplayStepEffect(step.tool, parsed);
        if (!effect.silentNoop && MUTATING_REPLAY_TOOLS.has(step.tool) && typeof verifyStep === 'function') {
          try {
            const vRes = await verifyStep({ index: i, step, stepArgs, winId: curWinId, parsed });
            if (vRes && vRes.changed === false) {
              effect = { silentNoop: true, reason: String(vRes.reason || `${step.tool} post-check detected no change`) };
            }
          } catch {}
        }
        if (effect.silentNoop) {
          const warnEntry = { index: i, tool: step.tool, code: 'silent_noop', reason: effect.reason };
          warnings.push(warnEntry);
          results.push({ index: i, tool: step.tool, ok: true, silentNoop: true, warning: effect.reason });
        } else {
          results.push({ index: i, tool: step.tool, ok: true });
        }
      } catch (err) {
        results.push({ index: i, tool: step.tool, ok: false, error: String(err?.message || err).slice(0, 200) });
        failedAt = i;
        break;
      }
    }

    const ok = failedAt === null;
    const checkOutcome = !ok ? 'failed' : (warnings.length > 0 ? 'warning' : 'verified');
    pb.lastRunAt = Date.now();
    pb.lastCheckOutcome = checkOutcome;
    if (checkOutcome === 'verified') {
      pb.successCount = (pb.successCount || 0) + 1;
      pb.consecutiveFailures = 0;
      pb.degraded = false;
      pb.lastFailureReason = '';
    } else {
      pb.failCount = (pb.failCount || 0) + 1;
      pb.consecutiveFailures = (pb.consecutiveFailures || 0) + 1;
      pb.lastFailureReason = !ok
        ? String(results[failedAt]?.error || 'step_failed').slice(0, 200)
        : String(warnings[0]?.reason || 'silent_noop').slice(0, 200);
      if (pb.consecutiveFailures >= DEGRADE_FAILURE_THRESHOLD) {
        pb.degraded = true;
      }
    }
    persist();

    return {
      ok,
      checkOutcome,
      warnings,
      degraded: !!pb.degraded,
      playbookId: pb.id,
      name: pb.name,
      winId: curWinId,
      completedSteps: results.filter((r) => r.ok && !r.silentNoop).length,
      totalSteps: pb.steps.length,
      ...(failedAt !== null ? { failedStepIndex: failedAt } : {}),
      results,
    };
  }

  load();

  return {
    listPlaybooks,
    getPlaybook,
    savePlaybook,
    deletePlaybook,
    findMatchingPlaybooks,
    findL1Candidate,
    autoDistillAndSave,
    replayPlaybook,
    recordAntiPatternsFromRun,
    getAntiPatternsForHost,
    getAntiPatternsForLocal,
    listAntiPatterns,
    distillStepsFromTrace,
    persist,
    size: () => playbooks.length,
  };
}

module.exports = {
  MAX_SCRIPT_CHARS,
  MAX_RESULT_BYTES,
  DEGRADE_FAILURE_THRESHOLD,
  validateSafePageScript,
  buildSafeScriptWrapper,
  isSensitiveText,
  inspectReplayStepEffect,
  extractPreFlightExpectations,
  evaluatePreFlightAlignment,
  extractAntiPatternsFromTrace,
  extractLocalAntiPatternsFromTrace,
  classifyLocalToolSignal,
  resolveLocalScopeKey,
  sanitizeLocalHint,
  LOCAL_TOOL_NAMES,
  computeStepFingerprint,
  distillStepsFromTrace,
  createPlaybookManager,
};

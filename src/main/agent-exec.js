'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { spawn } = require('child_process');

const DEFAULT_TIMEOUT_MS = 30000;
const MAX_TIMEOUT_MS = 120000;
const MAX_OUTPUT_BYTES = 64 * 1024;
const DEFAULT_READ_BYTES = 128 * 1024;
const MAX_READ_BYTES = 512 * 1024;
const MAX_IMAGE_READ_BYTES = 5 * 1024 * 1024;
const DEFAULT_LIST_ENTRIES = 200;
const MAX_LIST_ENTRIES = 1000;

const IMAGE_MIME_BY_EXT = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
};

const EXEC_AGENT_TOOLS = [
  {
    name: 'agent_run_shell',
    description:
      'Execute a local shell command strictly inside the selected workspace folder(s) for this conversation. Always requires user approval (or session grant for non-high-risk commands) and blocks access to sensitive credential/system paths.',
    parameters: {
      type: 'object',
      properties: {
        command: { type: 'string', description: 'Shell command to execute' },
        cwd: { type: 'string', description: 'Working directory inside selected workspace folder(s) (defaults to the first selected folder)' },
        timeoutMs: { type: 'number', description: 'Execution timeout in milliseconds (default 30000, max 120000)' },
      },
      required: ['command'],
    },
  },
  {
    name: 'agent_run_code',
    description:
      'Run a local script in JavaScript (Node.js), Python, or Shell strictly inside the selected workspace folder(s). Temporary script files are cleaned up automatically.',
    parameters: {
      type: 'object',
      properties: {
        language: {
          type: 'string',
          enum: ['javascript', 'node', 'python', 'shell'],
          description: 'Runtime language: javascript/node, python, or shell',
        },
        code: { type: 'string', description: 'Source code to execute' },
        cwd: { type: 'string', description: 'Working directory inside selected workspace folder(s) (defaults to the first selected folder)' },
        timeoutMs: { type: 'number', description: 'Execution timeout in milliseconds (default 30000, max 120000)' },
      },
      required: ['language', 'code'],
    },
  },
  {
    name: 'agent_workspace_file',
    description:
      'Read, write, list, or inspect local files and directories strictly inside the selected workspace folder(s) for this conversation. Reading local image files (.png, .jpg, .jpeg, .webp, .gif up to 5MB) returns visual image input directly for vision inspection.',
    parameters: {
      type: 'object',
      properties: {
        action: {
          type: 'string',
          enum: ['read', 'write', 'list', 'stat'],
          description: 'File operation: read, write, list, or stat',
        },
        path: { type: 'string', description: 'Target file or directory path inside selected workspace folder(s)' },
        content: { type: 'string', description: 'Text content to write (required for action="write")' },
        append: { type: 'boolean', description: 'Append instead of overwriting when action="write"' },
        maxBytes: { type: 'number', description: 'Max bytes to read (default 131072, max 524288)' },
        maxEntries: { type: 'number', description: 'Max directory entries to list (default 200, max 1000)' },
      },
      required: ['action', 'path'],
    },
  },
];

const NO_WORKSPACE_FOLDER_ERROR = 'No workspace folder selected for this conversation. Ask the user to select a folder first.';

const EXEC_AGENT_TOOL_NAMES = new Set(EXEC_AGENT_TOOLS.map(t => t.name));

const SENSITIVE_DIR_SEGMENTS = new Set([
  '.ssh',
  '.aws',
  '.gnupg',
  '.kube',
  '.docker',
  '.terraform.d',
  '.azure',
  '.gcloud',
  'keychains',
]);

const SENSITIVE_FILENAMES = new Set([
  '.npmrc',
  '.netrc',
  '.git-credentials',
  '.pypirc',
  '.env',
  'id_rsa',
  'id_ed25519',
  'id_ecdsa',
  'id_dsa',
  'credentials.json',
  'shadow',
  'sudoers',
]);

const SENSITIVE_FILE_EXTENSIONS = new Set([
  '.pem',
  '.key',
  '.p12',
  '.pfx',
  '.kdbx',
  '.jks',
]);

const ENV_ALLOWLIST_SUFFIXES = ['.example', '.sample', '.template', '.dist'];

const HIGH_RISK_SHELL_PATTERNS = [
  { re: /\brm\s+-[a-zA-Z]*[rf][a-zA-Z]*\b/, reason: 'Recursive or forced file deletion (rm -r/-f)' },
  { re: /\b(?:rmdir\s+\/s|del\s+\/[fqs]|Remove-Item\b[^\n]*-Recurse)/i, reason: 'Recursive deletion command' },
  { re: /\b(?:shred|srm|wipe)\b/, reason: 'Destructive file wiping command' },
  { re: /(?:^|[;&|]\s*)(?:sudo|su|doas|pkexec)\b/, reason: 'Privilege escalation command' },
  { re: /\b(?:chmod|chown)\s+-R\b/, reason: 'Recursive permission/ownership change' },
  { re: /\bchmod\s+777\b/, reason: 'World-writable permission change (chmod 777)' },
  { re: /\b(?:mkfs|fdisk|parted|diskutil\s+(?:erase|partition)|dd\s+if=)\b/i, reason: 'Low-level disk or filesystem mutation' },
  { re: /\b(?:shutdown|reboot|halt|poweroff|init\s+[06])\b/, reason: 'System power/shutdown command' },
  { re: /\b(?:launchctl\s+(?:unload|bootout|remove)|systemctl\s+(?:stop|disable|mask))\b/, reason: 'System service modification' },
  { re: /\b(?:curl|wget)\b[^\n|]*\|\s*(?:ba|z|da|k|c)?sh\b/, reason: 'Remote script piped directly to shell' },
  { re: /\bgit\s+push\b[^\n]*(?:--force|-f\b|--force-with-lease)/, reason: 'Force-pushing git history' },
  { re: /\bgit\s+reset\s+--hard\b/, reason: 'Hard resetting git working tree' },
  { re: /\bgit\s+clean\s+-[a-zA-Z]*f/, reason: 'Force-deleting untracked git files' },
  { re: /\bsecurity\s+find-(?:generic|internet)-password\b/, reason: 'Reading macOS Keychain credentials' },
  { re: /(?:~\/|\/)\.(?:ssh|aws|gnupg|kube|docker|npmrc|netrc|git-credentials)\b/, reason: 'Accessing sensitive credential path' },
  { re: /(?:^|\s|\/)\.env(?:\.[a-zA-Z0-9_-]+)?(?:\s|$|['"`])/, reason: 'Accessing .env secrets file' },
  { re: /\/(?:private\/)?etc\/(?:passwd|shadow|sudoers|hosts)\b/, reason: 'Accessing sensitive system file under /etc' },
  { re: /\bLibrary\/Keychains\b/i, reason: 'Accessing macOS Keychains' },
];

const LOW_RISK_SIMPLE_COMMANDS = new Set([
  'ls', 'll', 'pwd', 'whoami', 'uname', 'date', 'echo', 'printf',
  'cat', 'head', 'tail', 'wc', 'stat', 'file', 'which', 'where',
  'dirname', 'basename', 'realpath', 'readlink', 'du', 'df',
  'env', 'printenv', 'id', 'hostname', 'uptime', 'tree',
]);

const HIGH_RISK_WRITE_FILENAMES = new Set([
  '.zshrc', '.bashrc', '.bash_profile', '.zprofile', '.profile',
  '.gitconfig', '.ssh/config', 'authorized_keys',
]);

function expandHome(inputPath) {
  const raw = String(inputPath || '').trim();
  if (!raw) return os.homedir();
  if (raw === '~') return os.homedir();
  if (raw.startsWith('~/') || raw.startsWith('~\\')) {
    return path.join(os.homedir(), raw.slice(2));
  }
  return raw;
}

function resolveRealPathBestEffort(targetPath) {
  const resolved = path.resolve(expandHome(targetPath));
  try {
    return fs.realpathSync(resolved);
  } catch {
    // Walk up to the nearest existing ancestor to catch symlinked parent directories.
    const tail = [];
    let cur = resolved;
    for (let i = 0; i < 64; i++) {
      const parent = path.dirname(cur);
      if (parent === cur) break;
      tail.unshift(path.basename(cur));
      cur = parent;
      try {
        const realAncestor = fs.realpathSync(cur);
        return path.join(realAncestor, ...tail);
      } catch {
        // continue climbing
      }
    }
    return resolved;
  }
}

function isPathInside(candidate, root) {
  if (!candidate || !root) return false;
  const normCand = process.platform === 'win32' ? candidate.toLowerCase() : candidate;
  const normRoot = process.platform === 'win32' ? root.toLowerCase() : root;
  const rel = path.relative(normRoot, normCand);
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

function normalizeAllowedFolders(folders) {
  if (!Array.isArray(folders) || !folders.length) return [];
  const seen = new Set();
  const out = [];
  for (const raw of folders) {
    const s = String(raw || '').trim();
    if (!s) continue;
    const abs = path.resolve(expandHome(s));
    if (!seen.has(abs)) {
      seen.add(abs);
      out.push(abs);
    }
  }
  return out;
}

function resolveWorkspaceTargetPath(rawPath, allowedFolders = []) {
  const s = String(rawPath || '').trim();
  if (!s) return '';
  if (s === '~' || s.startsWith('~/') || s.startsWith('~\\') || path.isAbsolute(s)) {
    return path.resolve(expandHome(s));
  }
  const normalized = normalizeAllowedFolders(allowedFolders);
  if (normalized.length) {
    return path.resolve(normalized[0], s);
  }
  return path.resolve(s);
}

function checkAllowedFolders(targetPath, allowedFolders = []) {
  const normalized = normalizeAllowedFolders(allowedFolders);
  if (!normalized.length) {
    return {
      allowed: false,
      matchedFolder: '',
      reason: NO_WORKSPACE_FOLDER_ERROR,
    };
  }
  const expanded = path.resolve(expandHome(targetPath));
  const real = resolveRealPathBestEffort(expanded);
  for (const folder of normalized) {
    const folderReal = resolveRealPathBestEffort(folder);
    if (isPathInside(real, folderReal)) {
      return { allowed: true, reason: '', matchedFolder: folderReal };
    }
  }
  return {
    allowed: false,
    matchedFolder: '',
    reason: `Access outside selected workspace folders is blocked: ${real}`,
  };
}

function checkSinglePathSensitive(p, userDataDir) {
  const normalized = path.resolve(p);
  const lower = normalized.toLowerCase();

  // Block Panvo's own userData directory (encrypted API keys, cookies, session partitions).
  if (userDataDir) {
    const resolvedUserData = resolveRealPathBestEffort(userDataDir);
    if (isPathInside(normalized, resolvedUserData) || isPathInside(normalized, path.resolve(userDataDir))) {
      return { blocked: true, reason: 'Access to Panvo internal userData directory is blocked' };
    }
  }

  // Block system directories
  if (process.platform !== 'win32') {
    if (
      normalized === '/etc' || normalized.startsWith('/etc/') ||
      normalized === '/private/etc' || normalized.startsWith('/private/etc/') ||
      normalized === '/System' || normalized.startsWith('/System/')
    ) {
      return { blocked: true, reason: `Access to protected system path (${normalized}) is blocked` };
    }
  } else {
    if (lower.startsWith('c:\\windows\\system32\\config') || lower.startsWith('c:\\windows\\system32\\drivers\\etc')) {
      return { blocked: true, reason: `Access to protected system path (${normalized}) is blocked` };
    }
  }

  const segments = normalized.split(path.sep).filter(Boolean);
  for (const seg of segments) {
    const segLower = seg.toLowerCase();
    if (SENSITIVE_DIR_SEGMENTS.has(segLower)) {
      return { blocked: true, reason: `Access to sensitive directory "${seg}" is blocked` };
    }
  }

  const base = path.basename(normalized);
  const baseLower = base.toLowerCase();
  if (SENSITIVE_FILENAMES.has(baseLower)) {
    return { blocked: true, reason: `Access to sensitive file "${base}" is blocked` };
  }

  // Block .env.* unless it is clearly a template/example file
  if (baseLower.startsWith('.env.')) {
    const isAllowedTemplate = ENV_ALLOWLIST_SUFFIXES.some(suf => baseLower.endsWith(suf));
    if (!isAllowedTemplate) {
      return { blocked: true, reason: `Access to environment secrets file "${base}" is blocked` };
    }
  }

  const ext = path.extname(baseLower);
  if (SENSITIVE_FILE_EXTENSIONS.has(ext)) {
    return { blocked: true, reason: `Access to private key/certificate file "${base}" is blocked` };
  }

  if (baseLower.startsWith('service-account') && baseLower.endsWith('.json')) {
    return { blocked: true, reason: `Access to service account credentials "${base}" is blocked` };
  }

  return { blocked: false, reason: '' };
}

function checkSensitivePath(targetPath, opts = {}) {
  const userDataDir = opts.userDataDir || '';
  const expanded = path.resolve(expandHome(targetPath));
  const checkRaw = checkSinglePathSensitive(expanded, userDataDir);
  if (checkRaw.blocked) return { ...checkRaw, resolvedPath: expanded };

  const real = resolveRealPathBestEffort(expanded);
  if (real !== expanded) {
    const checkReal = checkSinglePathSensitive(real, userDataDir);
    if (checkReal.blocked) {
      return {
        blocked: true,
        reason: `${checkReal.reason} (via symlink)`,
        resolvedPath: real,
      };
    }
  }
  return { blocked: false, reason: '', resolvedPath: real };
}

function classifyCommandRisk(command) {
  const cmd = String(command || '').trim();
  if (!cmd) return { risk: 'low', reason: '', allowSession: true };

  for (const rule of HIGH_RISK_SHELL_PATTERNS) {
    if (rule.re.test(cmd)) {
      return { risk: 'high', reason: rule.reason, allowSession: false };
    }
  }

  // Pure single read-only command with no pipes, redirects, subshells, or command chaining
  const hasShellMeta = /[;&|><`$()\n\r]/.test(cmd);
  if (!hasShellMeta) {
    const parts = cmd.split(/\s+/);
    const bin = path.basename(parts[0] || '');
    if (LOW_RISK_SIMPLE_COMMANDS.has(bin)) {
      return { risk: 'low', reason: '', allowSession: true };
    }
    if (bin === 'git' && ['status', 'log', 'diff', 'branch', 'show', 'rev-parse', 'remote'].includes(parts[1])) {
      return { risk: 'low', reason: '', allowSession: true };
    }
    if ((bin === 'node' || bin === 'python3' || bin === 'python' || bin === 'npm' || bin === 'git') && (parts[1] === '-v' || parts[1] === '--version')) {
      return { risk: 'low', reason: '', allowSession: true };
    }
  }

  return { risk: 'medium', reason: '', allowSession: true };
}

function classifyToolCallRisk(toolName, args = {}) {
  if (toolName === 'agent_run_shell' || toolName === 'local_run_shell') {
    const c = classifyCommandRisk(args.command);
    return { ...c, category: 'shell' };
  }
  if (toolName === 'agent_run_code' || toolName === 'local_run_code') {
    const lang = String(args.language || '').toLowerCase();
    const code = String(args.code || '');
    if (lang === 'shell') {
      const c = classifyCommandRisk(code);
      return { ...c, category: 'code' };
    }
    // Check for destructive or sensitive patterns in script code
    if (/\b(?:rm\s+-rf|shutil\.rmtree|fs\.rmSync\s*\([^)]*recursive\s*:\s*true|child_process|os\.system|subprocess\.)/.test(code)) {
      // Check specifically for high-risk credential/destructive combos
      if (/\.(?:ssh|aws|gnupg|env)\b|Keychains|rm\s+-rf/.test(code)) {
        return {
          risk: 'high',
          reason: 'Script references sensitive paths or destructive deletion',
          allowSession: false,
          category: 'code',
        };
      }
    }
    return { risk: 'medium', reason: '', allowSession: true, category: 'code' };
  }
  if (toolName === 'agent_workspace_file' || toolName === 'local_workspace_file') {
    const action = String(args.action || '').toLowerCase();
    if (action === 'write') {
      const base = path.basename(String(args.path || ''));
      if (HIGH_RISK_WRITE_FILENAMES.has(base)) {
        return {
          risk: 'high',
          reason: `Modifying shell/system configuration file "${base}"`,
          allowSession: false,
          category: 'file_write',
        };
      }
      return { risk: 'medium', reason: '', allowSession: true, category: 'file_write' };
    }
    return { risk: 'low', reason: '', allowSession: true, category: 'file_read' };
  }
  return { risk: 'medium', reason: '', allowSession: true, category: 'other' };
}

function scrubSecrets(text, extraSecrets = []) {
  let out = String(text || '');
  if (!out) return out;
  for (const sec of extraSecrets) {
    if (typeof sec === 'string' && sec.length >= 6) {
      out = out.split(sec).join('[REDACTED]');
    }
  }
  // Redact common API key token patterns
  out = out
    .replace(/\bsk-[A-Za-z0-9_-]{20,}\b/g, '[REDACTED_KEY]')
    .replace(/\bAIza[0-9A-Za-z_-]{30,}\b/g, '[REDACTED_KEY]')
    .replace(/\bgh[pousr]_[A-Za-z0-9]{20,}\b/g, '[REDACTED_TOKEN]')
    .replace(/\bxox[baprs]-[A-Za-z0-9-]{10,}\b/g, '[REDACTED_TOKEN]');
  return out;
}

function buildChildEnv(extraEnv = {}) {
  const env = { ...process.env, ...extraEnv };
  // On macOS packaged .app, PATH is often minimal; ensure common user tool paths are included.
  if (process.platform === 'darwin') {
    const curPath = env.PATH || '/usr/bin:/bin:/usr/sbin:/sbin';
    const parts = curPath.split(':');
    for (const p of ['/opt/homebrew/bin', '/opt/homebrew/sbin', '/usr/local/bin']) {
      if (!parts.includes(p)) parts.unshift(p);
    }
    env.PATH = parts.join(':');
  }
  return env;
}

function resolveShellBinary() {
  if (process.platform === 'win32') {
    return { bin: process.env.ComSpec || 'cmd.exe', argsFor: cmd => ['/d', '/s', '/c', cmd] };
  }
  if (process.platform === 'darwin') {
    const bin = fs.existsSync('/bin/zsh') ? '/bin/zsh' : '/bin/sh';
    return { bin, argsFor: cmd => ['-lc', cmd] };
  }
  const bin = fs.existsSync('/bin/bash') ? '/bin/bash' : '/bin/sh';
  return { bin, argsFor: cmd => ['-c', cmd] };
}

function killProcessTree(child) {
  if (!child || !child.pid) return;
  try {
    if (process.platform === 'win32') {
      spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
    } else {
      try {
        process.kill(-child.pid, 'SIGTERM');
      } catch {
        try { child.kill('SIGTERM'); } catch {}
      }
      const killTimer = setTimeout(() => {
        try { process.kill(-child.pid, 'SIGKILL'); } catch {
          try { child.kill('SIGKILL'); } catch {}
        }
      }, 1500);
      killTimer.unref?.();
    }
  } catch {
    try { child.kill('SIGKILL'); } catch {}
  }
}

function spawnWithLimits(bin, spawnArgs, { cwd, env, timeoutMs, signal, extraSecrets = [] }) {
  return new Promise((resolve) => {
    const start = Date.now();
    let stdout = '';
    let stderr = '';
    let stdoutTruncated = false;
    let stderrTruncated = false;
    let timedOut = false;
    let aborted = false;
    let settled = false;

    const child = spawn(bin, spawnArgs, {
      cwd,
      env,
      detached: process.platform !== 'win32',
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    });

    const finish = (payload) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      if (signal && onAbort) {
        try { signal.removeEventListener('abort', onAbort); } catch {}
      }
      resolve({
        ...payload,
        stdout: scrubSecrets(stdout, extraSecrets) + (stdoutTruncated ? '\n...[stdout truncated]' : ''),
        stderr: scrubSecrets(stderr, extraSecrets) + (stderrTruncated ? '\n...[stderr truncated]' : ''),
        durationMs: Date.now() - start,
        timedOut,
        aborted,
      });
    };

    const onAbort = () => {
      aborted = true;
      killProcessTree(child);
    };
    if (signal) {
      if (signal.aborted) {
        onAbort();
      } else {
        signal.addEventListener('abort', onAbort, { once: true });
      }
    }

    const effTimeout = Math.max(1000, Math.min(MAX_TIMEOUT_MS, Number(timeoutMs) || DEFAULT_TIMEOUT_MS));
    const timer = setTimeout(() => {
      timedOut = true;
      killProcessTree(child);
    }, effTimeout);
    timer.unref?.();

    child.stdout?.on('data', (chunk) => {
      const s = chunk.toString('utf8');
      if (stdout.length < MAX_OUTPUT_BYTES) {
        stdout += s.slice(0, MAX_OUTPUT_BYTES - stdout.length);
      }
      if (stdout.length >= MAX_OUTPUT_BYTES) stdoutTruncated = true;
    });

    child.stderr?.on('data', (chunk) => {
      const s = chunk.toString('utf8');
      if (stderr.length < MAX_OUTPUT_BYTES) {
        stderr += s.slice(0, MAX_OUTPUT_BYTES - stderr.length);
      }
      if (stderr.length >= MAX_OUTPUT_BYTES) stderrTruncated = true;
    });

    child.on('error', (err) => {
      finish({ ok: false, exitCode: null, error: err?.message || String(err), spawnErrorCode: err?.code });
    });

    child.on('close', (code, sig) => {
      if (aborted) {
        finish({ ok: false, exitCode: code, signal: sig, error: 'Execution aborted by user' });
      } else if (timedOut) {
        finish({ ok: false, exitCode: code, signal: sig, error: `Execution timed out after ${effTimeout}ms` });
      } else {
        finish({ ok: code === 0, exitCode: code, signal: sig });
      }
    });
  });
}

function resolveAndGuardCwd(rawCwd, allowedFolders = [], opts = {}) {
  const normalizedAllowed = normalizeAllowedFolders(allowedFolders);
  if (!normalizedAllowed.length) {
    return { ok: false, blocked: true, error: NO_WORKSPACE_FOLDER_ERROR };
  }
  const target = rawCwd ? expandHome(rawCwd) : normalizedAllowed[0];
  const check = checkSensitivePath(target, { userDataDir: opts.userDataDir || '' });
  if (check.blocked) return { ok: false, blocked: true, error: check.reason };
  const boundary = checkAllowedFolders(target, normalizedAllowed);
  if (!boundary.allowed) return { ok: false, blocked: true, error: boundary.reason };
  const resolved = check.resolvedPath;
  if (!fs.existsSync(resolved) || !fs.statSync(resolved).isDirectory()) {
    return { ok: false, error: `Working directory does not exist or is not a directory: ${resolved}` };
  }
  return { ok: true, cwd: resolved };
}

async function runShell(args = {}, ctx = {}) {
  const command = String(args.command || '').trim();
  if (!command) return { ok: false, error: 'command is required' };
  const cwdRes = resolveAndGuardCwd(args.cwd, ctx.allowedFolders, { userDataDir: ctx.userDataDir || '' });
  if (!cwdRes.ok) return cwdRes;

  const { bin, argsFor } = resolveShellBinary();
  const res = await spawnWithLimits(bin, argsFor(command), {
    cwd: cwdRes.cwd,
    env: buildChildEnv(),
    timeoutMs: args.timeoutMs,
    signal: ctx.signal,
    extraSecrets: Array.isArray(ctx.extraSecrets) ? ctx.extraSecrets : (ctx.apiKey ? [ctx.apiKey] : []),
  });
  return { ...res, cwd: cwdRes.cwd, command };
}

async function runCode(args = {}, ctx = {}) {
  const language = String(args.language || '').toLowerCase().trim();
  const code = String(args.code || '');
  if (!code.trim()) return { ok: false, error: 'code is required' };
  if (!['javascript', 'node', 'python', 'shell'].includes(language)) {
    return { ok: false, error: `Unsupported language: ${language}` };
  }
  const cwdRes = resolveAndGuardCwd(args.cwd, ctx.allowedFolders, { userDataDir: ctx.userDataDir || '' });
  if (!cwdRes.ok) return cwdRes;

  if (language === 'shell') {
    return runShell({ command: code, cwd: cwdRes.cwd, timeoutMs: args.timeoutMs }, ctx);
  }

  const ext = language === 'python' ? '.py' : '.js';
  const tmpFile = path.join(os.tmpdir(), `panvo-agent-${crypto.randomBytes(6).toString('hex')}${ext}`);
  fs.writeFileSync(tmpFile, code, 'utf8');

  try {
    const extraSecrets = Array.isArray(ctx.extraSecrets) ? ctx.extraSecrets : (ctx.apiKey ? [ctx.apiKey] : []);
    if (language === 'javascript' || language === 'node') {
      const extraEnv = process.versions.electron ? { ELECTRON_RUN_AS_NODE: '1' } : {};
      const res = await spawnWithLimits(process.execPath, [tmpFile], {
        cwd: cwdRes.cwd,
        env: buildChildEnv(extraEnv),
        timeoutMs: args.timeoutMs,
        signal: ctx.signal,
        extraSecrets,
      });
      return { ...res, cwd: cwdRes.cwd, language };
    }

    // Python: prefer python3, fallback to python
    let res = await spawnWithLimits('python3', [tmpFile], {
      cwd: cwdRes.cwd,
      env: buildChildEnv(),
      timeoutMs: args.timeoutMs,
      signal: ctx.signal,
      extraSecrets,
    });
    if (!res.ok && res.spawnErrorCode === 'ENOENT') {
      res = await spawnWithLimits('python', [tmpFile], {
        cwd: cwdRes.cwd,
        env: buildChildEnv(),
        timeoutMs: args.timeoutMs,
        signal: ctx.signal,
        extraSecrets,
      });
    }
    return { ...res, cwd: cwdRes.cwd, language };
  } finally {
    try { fs.unlinkSync(tmpFile); } catch {}
  }
}

async function runWorkspaceFile(args = {}, ctx = {}) {
  const action = String(args.action || '').toLowerCase().trim();
  const rawPath = String(args.path || '').trim();
  if (!rawPath) return { ok: false, error: 'path is required' };
  if (!['read', 'write', 'list', 'stat'].includes(action)) {
    return { ok: false, error: `Unsupported action: ${action}` };
  }

  const normalizedAllowed = normalizeAllowedFolders(ctx.allowedFolders);
  if (!normalizedAllowed.length) {
    return { ok: false, blocked: true, error: NO_WORKSPACE_FOLDER_ERROR };
  }
  const effectivePath = resolveWorkspaceTargetPath(rawPath, normalizedAllowed);
  const check = checkSensitivePath(effectivePath, { userDataDir: ctx.userDataDir || '' });
  if (check.blocked) return { ok: false, blocked: true, error: check.reason };
  const boundary = checkAllowedFolders(effectivePath, normalizedAllowed);
  if (!boundary.allowed) return { ok: false, blocked: true, error: boundary.reason };
  const targetPath = check.resolvedPath;

  try {
    if (action === 'stat') {
      if (!fs.existsSync(targetPath)) return { ok: true, exists: false, path: targetPath };
      const st = fs.statSync(targetPath);
      return {
        ok: true,
        exists: true,
        path: targetPath,
        isFile: st.isFile(),
        isDirectory: st.isDirectory(),
        size: st.size,
        mtime: st.mtime.toISOString(),
      };
    }

    if (action === 'list') {
      if (!fs.existsSync(targetPath)) return { ok: false, error: `Directory not found: ${targetPath}` };
      const st = fs.statSync(targetPath);
      if (!st.isDirectory()) return { ok: false, error: `Not a directory: ${targetPath}` };
      const maxEntries = Math.max(1, Math.min(MAX_LIST_ENTRIES, Number(args.maxEntries) || DEFAULT_LIST_ENTRIES));
      const dirents = fs.readdirSync(targetPath, { withFileTypes: true });
      const entries = dirents.slice(0, maxEntries).map((d) => ({
        name: d.name,
        type: d.isDirectory() ? 'dir' : d.isSymbolicLink() ? 'symlink' : 'file',
      }));
      return {
        ok: true,
        path: targetPath,
        total: dirents.length,
        truncated: dirents.length > maxEntries,
        entries,
      };
    }

    if (action === 'read') {
      if (!fs.existsSync(targetPath)) return { ok: false, error: `File not found: ${targetPath}` };
      const st = fs.statSync(targetPath);
      if (!st.isFile()) return { ok: false, error: `Not a regular file: ${targetPath}` };
      const ext = path.extname(targetPath).toLowerCase();
      const imageMime = IMAGE_MIME_BY_EXT[ext] || '';
      if (imageMime) {
        if (st.size > MAX_IMAGE_READ_BYTES) {
          return {
            ok: false,
            path: targetPath,
            size: st.size,
            error: `Image file too large (${st.size} bytes; max ${MAX_IMAGE_READ_BYTES} bytes)`,
          };
        }
        const imgBuf = fs.readFileSync(targetPath);
        return {
          ok: true,
          path: targetPath,
          size: st.size,
          isImage: true,
          mimeType: imageMime,
          imageDataUrl: `data:${imageMime};base64,${imgBuf.toString('base64')}`,
        };
      }
      const maxBytes = Math.max(1024, Math.min(MAX_READ_BYTES, Number(args.maxBytes) || DEFAULT_READ_BYTES));
      const fd = fs.openSync(targetPath, 'r');
      try {
        const toRead = Math.min(st.size, maxBytes);
        const buf = Buffer.alloc(toRead);
        const bytesRead = fs.readSync(fd, buf, 0, toRead, 0);
        const extraSecrets = Array.isArray(ctx.extraSecrets) ? ctx.extraSecrets : (ctx.apiKey ? [ctx.apiKey] : []);
        const content = scrubSecrets(buf.slice(0, bytesRead).toString('utf8'), extraSecrets);
        return {
          ok: true,
          path: targetPath,
          size: st.size,
          bytesRead,
          truncated: st.size > maxBytes,
          content,
        };
      } finally {
        fs.closeSync(fd);
      }
    }

    if (action === 'write') {
      const content = args.content === undefined ? '' : String(args.content);
      const dir = path.dirname(targetPath);
      fs.mkdirSync(dir, { recursive: true });
      if (args.append) {
        fs.appendFileSync(targetPath, content, 'utf8');
      } else {
        fs.writeFileSync(targetPath, content, 'utf8');
      }
      return {
        ok: true,
        path: targetPath,
        bytesWritten: Buffer.byteLength(content, 'utf8'),
        append: Boolean(args.append),
      };
    }
  } catch (err) {
    return { ok: false, path: targetPath, error: err?.message || String(err) };
  }
  return { ok: false, error: 'Unknown file action' };
}

function createAgentExecManager(deps = {}) {
  const getUserDataDir = typeof deps.getUserDataDir === 'function' ? deps.getUserDataDir : () => '';
  const emitEvent = typeof deps.emitEvent === 'function' ? deps.emitEvent : () => {};
  const recordAudit = typeof deps.recordAudit === 'function' ? deps.recordAudit : () => {};

  const pendingApprovals = new Map(); // approvalId -> { resolve, sessionId, runId, category, allowSession, cleanup }
  const sessionGrants = new Map(); // sessionId -> Set<category>

  function hasSessionGrant(sessionId, category) {
    if (!sessionId || !category) return false;
    return Boolean(sessionGrants.get(sessionId)?.has(category));
  }

  function grantSession(sessionId, category) {
    if (!sessionId || !category) return;
    if (!sessionGrants.has(sessionId)) sessionGrants.set(sessionId, new Set());
    sessionGrants.get(sessionId).add(category);
  }

  function clearSessionGrants(sessionId) {
    if (!sessionId) {
      sessionGrants.clear();
    } else {
      sessionGrants.delete(sessionId);
    }
  }

  function requestApproval(info, signal) {
    return new Promise((resolve) => {
      const approvalId = `exec_${crypto.randomBytes(6).toString('hex')}`;
      if (signal?.aborted) {
        resolve({ approved: false, decision: 'cancelled' });
        return;
      }

      const cleanup = () => {
        if (signal && onAbort) {
          try { signal.removeEventListener('abort', onAbort); } catch {}
        }
      };

      const onAbort = () => {
        if (!pendingApprovals.has(approvalId)) return;
        pendingApprovals.delete(approvalId);
        cleanup();
        emitEvent({
          type: 'exec_approval_resolved',
          sessionId: info.sessionId || '',
          runId: info.runId || '',
          approvalId,
          decision: 'cancelled',
        });
        resolve({ approved: false, decision: 'cancelled' });
      };

      if (signal) {
        signal.addEventListener('abort', onAbort, { once: true });
      }

      pendingApprovals.set(approvalId, {
        resolve,
        sessionId: info.sessionId || '',
        runId: info.runId || '',
        category: info.category,
        allowSession: info.allowSession !== false,
        cleanup,
      });

      emitEvent({
        type: 'exec_approval_requested',
        sessionId: info.sessionId || '',
        runId: info.runId || '',
        approvalId,
        toolName: info.toolName,
        category: info.category,
        risk: info.risk,
        riskReason: info.riskReason || '',
        allowSession: info.allowSession !== false,
        cwd: info.cwd || '',
        command: info.command || '',
        language: info.language || '',
        code: info.code || '',
        filePath: info.filePath || '',
        fileAction: info.fileAction || '',
      });
    });
  }

  function resolveApproval(approvalId, decision) {
    const entry = pendingApprovals.get(approvalId);
    if (!entry) return { ok: false, error: 'Approval request not found or already resolved' };
    pendingApprovals.delete(approvalId);
    entry.cleanup();

    const normalized =
      decision === 'allow_session'
        ? (entry.allowSession ? 'allow_session' : 'allow_once')
        : decision === 'allow_once'
          ? 'allow_once'
          : 'deny';

    if (normalized === 'allow_session' && entry.sessionId) {
      grantSession(entry.sessionId, entry.category);
    }

    emitEvent({
      type: 'exec_approval_resolved',
      sessionId: entry.sessionId,
      runId: entry.runId,
      approvalId,
      decision: normalized,
    });

    entry.resolve({
      approved: normalized === 'allow_once' || normalized === 'allow_session',
      decision: normalized,
    });
    return { ok: true, decision: normalized };
  }

  function cancelPendingForRun(runId) {
    if (!runId) return;
    for (const [id, entry] of pendingApprovals.entries()) {
      if (entry.runId === runId) {
        pendingApprovals.delete(id);
        entry.cleanup();
        emitEvent({
          type: 'exec_approval_resolved',
          sessionId: entry.sessionId,
          runId: entry.runId,
          approvalId: id,
          decision: 'cancelled',
        });
        entry.resolve({ approved: false, decision: 'cancelled' });
      }
    }
  }

  function cancelAllPending() {
    for (const [id, entry] of pendingApprovals.entries()) {
      pendingApprovals.delete(id);
      entry.cleanup();
      emitEvent({
        type: 'exec_approval_resolved',
        sessionId: entry.sessionId,
        runId: entry.runId,
        approvalId: id,
        decision: 'cancelled',
      });
      entry.resolve({ approved: false, decision: 'cancelled' });
    }
  }

  function buildActionSummary(toolName, args = {}, extraSecrets = []) {
    let raw = '';
    if (toolName === 'agent_run_shell') {
      raw = String(args.command || '').split(/\r?\n/).find(l => l.trim()) || '';
    } else if (toolName === 'agent_run_code') {
      const lang = String(args.language || 'code').trim();
      const firstLine = String(args.code || '').split(/\r?\n/).find(l => l.trim()) || '';
      raw = firstLine ? `${lang} · ${firstLine.trim()}` : lang;
    } else if (toolName === 'agent_workspace_file') {
      const act = String(args.action || 'file').trim();
      const p = String(args.path || '').trim();
      raw = p ? `${act} ${p}` : act;
    }
    const clean = scrubSecrets(raw.trim(), extraSecrets);
    return clean.length > 96 ? clean.slice(0, 95) + '…' : clean;
  }

  async function executeTool(toolName, args = {}, ctx = {}) {
    if (!EXEC_AGENT_TOOL_NAMES.has(toolName)) {
      return { ok: false, error: `Unknown local exec tool: ${toolName}` };
    }

    const extraSecrets = ctx.apiKey ? [ctx.apiKey] : [];
    const actionSummary = buildActionSummary(toolName, args, extraSecrets);
    const normalizedAllowed = normalizeAllowedFolders(ctx.allowedFolders);

    // 0. Fail-closed: require at least one bound workspace folder before allowing any local tool
    if (!normalizedAllowed.length) {
      recordAudit({ toolName, actionSummary, blocked: true, reason: NO_WORKSPACE_FOLDER_ERROR });
      return {
        ok: false,
        blocked: true,
        approvalDecision: 'blocked',
        actionSummary,
        error: NO_WORKSPACE_FOLDER_ERROR,
      };
    }

    // 1. Pre-flight sensitive path & selected workspace folder boundary guard BEFORE requesting user approval
    if (toolName === 'agent_workspace_file' && args.path) {
      const effectivePath = resolveWorkspaceTargetPath(args.path, normalizedAllowed);
      const check = checkSensitivePath(effectivePath, { userDataDir: getUserDataDir() });
      if (check.blocked) {
        recordAudit({ toolName, actionSummary, blocked: true, reason: check.reason, path: args.path });
        return { ok: false, blocked: true, approvalDecision: 'blocked', actionSummary, error: check.reason };
      }
      const boundary = checkAllowedFolders(effectivePath, normalizedAllowed);
      if (!boundary.allowed) {
        recordAudit({ toolName, actionSummary, blocked: true, reason: boundary.reason, path: args.path });
        return { ok: false, blocked: true, approvalDecision: 'blocked', actionSummary, error: boundary.reason };
      }
    } else if (toolName === 'agent_run_shell' || toolName === 'agent_run_code') {
      const targetCwd = args.cwd ? expandHome(args.cwd) : normalizedAllowed[0];
      const check = checkSensitivePath(targetCwd, { userDataDir: getUserDataDir() });
      if (check.blocked) {
        recordAudit({ toolName, actionSummary, blocked: true, reason: check.reason, cwd: targetCwd });
        return { ok: false, blocked: true, approvalDecision: 'blocked', actionSummary, error: check.reason };
      }
      const boundary = checkAllowedFolders(targetCwd, normalizedAllowed);
      if (!boundary.allowed) {
        recordAudit({ toolName, actionSummary, blocked: true, reason: boundary.reason, cwd: targetCwd });
        return { ok: false, blocked: true, approvalDecision: 'blocked', actionSummary, error: boundary.reason };
      }
    }

    // 2. Classify risk & check session grant / container allow policy
    const riskInfo = classifyToolCallRisk(toolName, args);
    const sessionId = ctx.sessionId || '';
    const policyAllow = ctx.autoApprovePolicy === 'allow';
    const autoGranted = riskInfo.allowSession && (policyAllow || hasSessionGrant(sessionId, riskInfo.category));
    let approvalDecision = autoGranted ? (policyAllow ? 'auto_allow' : 'auto_session') : '';

    if (!autoGranted) {
      const resolvedCwd = args.cwd ? expandHome(args.cwd) : normalizedAllowed[0];
      const resolvedFilePath = toolName === 'agent_workspace_file'
        ? resolveWorkspaceTargetPath(args.path || '', normalizedAllowed)
        : '';
      const decisionRes = await requestApproval(
        {
          sessionId,
          runId: ctx.runId || '',
          toolName,
          category: riskInfo.category,
          risk: riskInfo.risk,
          riskReason: riskInfo.reason,
          allowSession: riskInfo.allowSession,
          cwd: toolName === 'agent_workspace_file' ? '' : resolvedCwd,
          command: toolName === 'agent_run_shell' ? String(args.command || '') : '',
          language: toolName === 'agent_run_code' ? String(args.language || '') : '',
          code: toolName === 'agent_run_code' ? String(args.code || '').slice(0, 4000) : '',
          filePath: resolvedFilePath,
          fileAction: toolName === 'agent_workspace_file' ? String(args.action || '') : '',
        },
        ctx.signal
      );

      approvalDecision = decisionRes.decision || (decisionRes.approved ? 'allow_once' : 'deny');

      if (!decisionRes.approved) {
        recordAudit({ toolName, actionSummary, decision: decisionRes.decision, risk: riskInfo.risk });
        return {
          ok: false,
          denied: true,
          decision: decisionRes.decision,
          approvalDecision,
          actionSummary,
          error: decisionRes.decision === 'cancelled'
            ? 'Approval cancelled'
            : 'User denied local execution request',
        };
      }
    }

    // 3. Execute
    const execCtx = { ...ctx, userDataDir: ctx.userDataDir ?? getUserDataDir() };
    let result;
    if (toolName === 'agent_run_shell') {
      result = await runShell(args, execCtx);
    } else if (toolName === 'agent_run_code') {
      result = await runCode(args, execCtx);
    } else {
      result = await runWorkspaceFile(args, execCtx);
    }

    recordAudit({
      toolName,
      actionSummary,
      ok: Boolean(result?.ok),
      error: result?.error || '',
      risk: riskInfo.risk,
      autoGranted,
      decision: approvalDecision,
      exitCode: result?.exitCode,
      durationMs: result?.durationMs,
    });
    return { ...result, approvalDecision, actionSummary };
  }

  return {
    executeTool,
    requestApproval,
    resolveApproval,
    cancelPendingForRun,
    cancelAllPending,
    clearSessionGrants,
    hasSessionGrant,
    getPendingCount: () => pendingApprovals.size,
  };
}

module.exports = {
  EXEC_AGENT_TOOLS,
  EXEC_AGENT_TOOL_NAMES,
  expandHome,
  normalizeAllowedFolders,
  resolveWorkspaceTargetPath,
  resolveAndGuardCwd,
  checkSensitivePath,
  checkAllowedFolders,
  isPathInside,
  resolveRealPathBestEffort,
  classifyCommandRisk,
  classifyToolCallRisk,
  scrubSecrets,
  runShell,
  runCode,
  runWorkspaceFile,
  createAgentExecManager,
};

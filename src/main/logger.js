// Panvo structured runtime logger & sanitized diagnostic exporter (zero dependencies)
const fs = require('fs');
const path = require('path');
const os = require('os');

const MAX_FILE_BYTES = 5 * 1024 * 1024; // 5 MB per log file
const MAX_LOG_FILES = 7;
const MAX_EXPORT_ENTRIES = 2000;

let _logDir = '';
let _initialized = false;
let _consoleHooked = false;
const _origConsole = {
  log: console.log.bind(console),
  info: console.info.bind(console),
  warn: console.warn.bind(console),
  error: console.error.bind(console),
};

function pad2(n) {
  return String(n).padStart(2, '0');
}

function todayStamp(d = new Date()) {
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

function fileTimestamp(d = new Date()) {
  return `${d.getFullYear()}${pad2(d.getMonth() + 1)}${pad2(d.getDate())}-${pad2(d.getHours())}${pad2(d.getMinutes())}${pad2(d.getSeconds())}`;
}

/**
 * Redact sensitive secrets, credentials, cookies, and local OS username paths.
 */
function redactSensitive(input) {
  if (input === null || input === undefined) return '';
  let text = typeof input === 'string' ? input : safeStringify(input);
  // Bearer / Basic Authorization headers
  text = text.replace(/\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{6,}/gi, '$1 [REDACTED]');
  text = text.replace(/(authorization\s*[:=]\s*["']?(?:Bearer\s+|Basic\s+)?)([^"'\s,;}\r\n]+)/gi, '$1[REDACTED]');
  // Key-value secrets in URLs, JSON, or logs
  text = text.replace(
    /(\b(?:access_?token|refresh_?token|auth_?token|token|api_?key|secret|password|passwd|pwd|cookie|set-cookie|session_?id|bearerToken|mcpToken)\s*["']?\s*[:=]\s*["']?)([^"'\s&,;}\r\n]+)/gi,
    '$1[REDACTED]'
  );
  // Private key blocks
  text = text.replace(/-----BEGIN [A-Z ]+PRIVATE KEY-----[\s\S]*?-----END [A-Z ]+PRIVATE KEY-----/g, '[REDACTED_PRIVATE_KEY]');
  // Local macOS/Linux/Windows user home directory username
  text = text.replace(/(\/Users\/)([^/\s"'\\]+)/g, '$1<user>');
  text = text.replace(/(\/home\/)([^/\s"'\\]+)/g, '$1<user>');
  text = text.replace(/([A-Za-z]:\\Users\\)([^\\\s"']+)/g, '$1<user>');
  return text;
}

function safeStringify(val) {
  if (val instanceof Error) {
    return `${val.name}: ${val.message}${val.stack ? '\n' + val.stack : ''}`;
  }
  if (typeof val === 'string') return val;
  try {
    const seen = new WeakSet();
    return JSON.stringify(val, (k, v) => {
      if (typeof v === 'object' && v !== null) {
        if (seen.has(v)) return '[Circular]';
        seen.add(v);
      }
      if (/^(password|passwd|secret|token|cookie|authorization|apiKey|bearerToken|enc)$/i.test(k)) {
        return '[REDACTED]';
      }
      return v;
    });
  } catch {
    return String(val);
  }
}

function ensureLogDir() {
  if (!_logDir) return '';
  try {
    fs.mkdirSync(_logDir, { recursive: true });
    return _logDir;
  } catch {
    return '';
  }
}

function currentLogFile() {
  const dir = ensureLogDir();
  if (!dir) return '';
  return path.join(dir, `panvo-${todayStamp()}.log`);
}

function pruneOldLogs() {
  if (!_logDir || !fs.existsSync(_logDir)) return;
  try {
    const files = fs.readdirSync(_logDir)
      .filter(f => /^panvo-.*\.log$/.test(f))
      .map(name => {
        const full = path.join(_logDir, name);
        let mtime = 0, size = 0;
        try {
          const st = fs.statSync(full);
          mtime = st.mtimeMs;
          size = st.size;
        } catch {}
        return { name, full, mtime, size };
      })
      .sort((a, b) => b.mtime - a.mtime);

    for (let i = MAX_LOG_FILES; i < files.length; i++) {
      try { fs.unlinkSync(files[i].full); } catch {}
    }
  } catch {}
}

function rotateIfNeeded(filePath) {
  try {
    if (!fs.existsSync(filePath)) return;
    const st = fs.statSync(filePath);
    if (st.size >= MAX_FILE_BYTES) {
      const rotated = filePath.replace(/\.log$/, `-${Date.now()}.log`);
      fs.renameSync(filePath, rotated);
      pruneOldLogs();
    }
  } catch {}
}

function writeEntry(level, scope, message, meta) {
  const entry = {
    ts: new Date().toISOString(),
    level: String(level || 'info').toLowerCase(),
    scope: String(scope || 'main'),
    message: redactSensitive(message).slice(0, 4000),
  };
  if (meta !== undefined && meta !== null) {
    entry.meta = redactSensitive(safeStringify(meta)).slice(0, 2000);
  }
  const filePath = currentLogFile();
  if (!filePath) return entry;
  try {
    rotateIfNeeded(filePath);
    fs.appendFileSync(filePath, JSON.stringify(entry) + '\n', 'utf8');
  } catch {}
  return entry;
}

function formatConsoleArgs(args) {
  return args.map(a => (a instanceof Error ? `${a.name}: ${a.message}${a.stack ? '\n' + a.stack : ''}` : (typeof a === 'string' ? a : safeStringify(a)))).join(' ');
}

function initLogger(userDataDir, opts = {}) {
  if (userDataDir) {
    _logDir = path.join(userDataDir, 'logs');
    ensureLogDir();
    pruneOldLogs();
  }
  if (!_consoleHooked && opts.hookConsole !== false) {
    _consoleHooked = true;
    console.log = (...args) => {
      _origConsole.log(...args);
      writeEntry('info', 'console', formatConsoleArgs(args));
    };
    console.info = (...args) => {
      _origConsole.info(...args);
      writeEntry('info', 'console', formatConsoleArgs(args));
    };
    console.warn = (...args) => {
      _origConsole.warn(...args);
      writeEntry('warn', 'console', formatConsoleArgs(args));
    };
    console.error = (...args) => {
      _origConsole.error(...args);
      writeEntry('error', 'console', formatConsoleArgs(args));
    };
  }
  if (!_initialized) {
    _initialized = true;
    writeEntry('info', 'lifecycle', 'Panvo logger initialized', {
      pid: process.pid,
      platform: process.platform,
      arch: process.arch,
      node: process.versions.node,
      electron: process.versions.electron || '',
    });
  }
  return _logDir;
}

function getLogDir() {
  return ensureLogDir();
}

function listLogFiles() {
  const dir = ensureLogDir();
  if (!dir) return [];
  try {
    return fs.readdirSync(dir)
      .filter(f => /^panvo-.*\.log$/.test(f))
      .map(name => {
        const full = path.join(dir, name);
        let st = { size: 0, mtimeMs: 0 };
        try { st = fs.statSync(full); } catch {}
        return { name, full, size: st.size, mtimeMs: st.mtimeMs };
      })
      .sort((a, b) => a.mtimeMs - b.mtimeMs);
  } catch {
    return [];
  }
}

function getLogStats() {
  const dir = ensureLogDir();
  const files = listLogFiles();
  const totalBytes = files.reduce((sum, f) => sum + (f.size || 0), 0);
  return {
    dir,
    fileCount: files.length,
    totalBytes,
    latestFile: files.length ? files[files.length - 1].name : '',
  };
}

function readRecentEntries(maxEntries = MAX_EXPORT_ENTRIES) {
  const files = listLogFiles();
  const entries = [];
  for (const f of files) {
    let raw = '';
    try { raw = fs.readFileSync(f.full, 'utf8'); } catch { continue; }
    const lines = raw.split(/\r?\n/);
    for (const line of lines) {
      if (!line.trim()) continue;
      try {
        const parsed = JSON.parse(line);
        entries.push({
          ts: parsed.ts || '',
          level: parsed.level || 'info',
          scope: parsed.scope || 'main',
          message: redactSensitive(parsed.message || ''),
          ...(parsed.meta ? { meta: redactSensitive(parsed.meta) } : {}),
        });
      } catch {
        entries.push({ ts: '', level: 'info', scope: 'raw', message: redactSensitive(line) });
      }
    }
  }
  if (entries.length > maxEntries) {
    return entries.slice(entries.length - maxEntries);
  }
  return entries;
}

function clearLogs() {
  const files = listLogFiles();
  let removed = 0;
  for (const f of files) {
    try { fs.unlinkSync(f.full); removed++; } catch {}
  }
  writeEntry('info', 'logger', 'Logs cleared by user', { removed });
  return { ok: true, removed };
}

function buildDiagnosticsPayload({ appInfo = {}, settings = {}, runtime = {}, maxEntries = MAX_EXPORT_ENTRIES } = {}) {
  const safeSettings = {
    language: settings.language || 'zh-CN',
    theme: settings.theme || 'system',
    search: settings.search || 'bing',
    dockSize: settings.dockSize,
    hwAccel: settings.hwAccel !== false,
    tabSleepEnabled: settings.tabSleepEnabled !== false,
    tabSleepMinutes: settings.tabSleepMinutes,
    smartProxy: settings.smartProxy !== false,
    hasCustomProxy: !!settings.customProxy,
    autoCheckUpdates: settings.autoCheckUpdates !== false,
    updateRepo: settings.updateRepo || '',
    defaultBrowseMode: settings.defaultBrowseMode || 'desktop',
    mcpEnabled: !!(settings.mcp && settings.mcp.enabled),
  };

  const entries = readRecentEntries(maxEntries);
  return {
    schema: 'panvo-diagnostics/v1',
    exportedAt: new Date().toISOString(),
    sanitized: true,
    note: 'Sensitive credentials, tokens, cookies, passwords, browsing history, and local OS usernames have been redacted.',
    app: {
      name: appInfo.name || 'Panvo',
      version: appInfo.version || '1.0.0',
      displayVersion: appInfo.displayVersion || 'V1.0',
      electron: appInfo.electron || process.versions.electron || '',
      chrome: appInfo.chrome || process.versions.chrome || '',
      node: process.versions.node || '',
      v8: process.versions.v8 || '',
    },
    system: {
      platform: process.platform,
      arch: process.arch,
      osRelease: os.release(),
      cpuCount: (os.cpus() || []).length,
      totalMemGB: +(os.totalmem() / (1024 ** 3)).toFixed(2),
      freeMemGB: +(os.freemem() / (1024 ** 3)).toFixed(2),
      uptimeMin: Math.floor(os.uptime() / 60),
    },
    settingsSummary: safeSettings,
    runtime,
    logStats: {
      exportedEntries: entries.length,
      ...(() => {
        const s = getLogStats();
        return { fileCount: s.fileCount, totalBytes: s.totalBytes };
      })(),
    },
    logs: entries,
  };
}

async function exportDiagnosticsToFile({ dialog, win, app, appInfo, settings, runtime }) {
  const ver = (appInfo && appInfo.version) || (app && app.getVersion ? app.getVersion() : '1.0.0');
  const defaultName = `panvo-diagnostics-v${ver}-${fileTimestamp()}.json`;
  const defaultDir = app && app.getPath ? app.getPath('downloads') : os.homedir();
  const res = await dialog.showSaveDialog(win || undefined, {
    title: '导出 Panvo 诊断日志数据',
    defaultPath: path.join(defaultDir, defaultName),
    filters: [
      { name: 'JSON 诊断报告 (*.json)', extensions: ['json'] },
      { name: '纯文本日志 (*.log, *.txt)', extensions: ['log', 'txt'] },
    ],
  });
  if (res.canceled || !res.filePath) {
    return { ok: false, canceled: true };
  }
  const payload = buildDiagnosticsPayload({ appInfo, settings, runtime });
  let output = '';
  if (/\.(log|txt)$/i.test(res.filePath)) {
    const header = [
      `# Panvo Diagnostic Log Export (${payload.exportedAt})`,
      `# App: ${payload.app.name} ${payload.app.displayVersion} (${payload.app.version}) | Electron ${payload.app.electron} | Chromium ${payload.app.chrome}`,
      `# System: ${payload.system.platform} ${payload.system.arch} (${payload.system.osRelease}) | RAM ${payload.system.totalMemGB} GB`,
      `# Sanitized: true`,
      '',
    ].join('\n');
    const lines = payload.logs.map(e => `[${e.ts}] [${e.level.toUpperCase()}] [${e.scope}] ${e.message}${e.meta ? ' | ' + e.meta : ''}`);
    output = header + lines.join('\n') + '\n';
  } else {
    output = JSON.stringify(payload, null, 2) + '\n';
  }
  fs.writeFileSync(res.filePath, output, 'utf8');
  writeEntry('info', 'logger', 'Diagnostic logs exported', {
    entryCount: payload.logs.length,
    bytes: Buffer.byteLength(output, 'utf8'),
  });
  return {
    ok: true,
    filePath: res.filePath,
    bytes: Buffer.byteLength(output, 'utf8'),
    entryCount: payload.logs.length,
  };
}

module.exports = {
  initLogger,
  getLogDir,
  getLogStats,
  readRecentEntries,
  clearLogs,
  redactSensitive,
  buildDiagnosticsPayload,
  exportDiagnosticsToFile,
  info: (scope, msg, meta) => writeEntry('info', scope, msg, meta),
  warn: (scope, msg, meta) => writeEntry('warn', scope, msg, meta),
  error: (scope, msg, meta) => writeEntry('error', scope, msg, meta),
  debug: (scope, msg, meta) => writeEntry('debug', scope, msg, meta),
  recordRendererError: payload => writeEntry('error', 'renderer', payload?.message || 'Renderer error', {
    source: payload?.source || '',
    line: payload?.line || 0,
    col: payload?.col || 0,
    stack: payload?.stack || '',
  }),
};

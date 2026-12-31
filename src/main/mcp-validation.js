// Panvo — MCP tool argument validation, audit summary sanitization, upload path guard & click occlusion check (extracted from mcp.js)

const os = require('os');
const path = require('path');
const fs = require('fs');

const LEGACY_ALLOWED_ARGS = {
  browser_set_window_mode: ['winId', 'mode'],
  browser_snapshot: ['maxElements'],
};

const SENSITIVE_UPLOAD_PATTERNS = [
  /(^|\/)\.(ssh|gnupg|aws|kube|docker)(\/|$)/i,
  /(^|\/)\.config\/(cayo-browser|panvo)(\/|$)/i,
  /\/Library\/Keychains(\/|$)/i,
  /\/Library\/Application Support\/(Panvo|cayo-browser|Google\/Chrome|Chromium|Microsoft Edge|BraveSoftware|Arc|Firefox)(\/|$)/i,
  /\/AppData\/(Roaming|Local)\/(Panvo|cayo-browser|Google\/Chrome|Chromium|Microsoft\/Edge|BraveSoftware|Mozilla\/Firefox)(\/|$)/i,
  /^[a-z]:\/Windows\/(System32|SysWOW64)\/config\/(SAM|SYSTEM|SECURITY)(\/|$)/i,
  /\/NTUSER\.DAT$/i,
  /(^|\/)(Cookies|Login Data|Local State|Web Data|store\.json|mcp-token|id_rsa|id_ed25519|id_ecdsa|credentials|\.npmrc|\.pypirc|\.netrc)$/i,
  /(^|\/)\.env(\.[^/]+)?$/i,
  /^(?:[a-z]:)?\/etc\/(shadow|passwd|sudoers)$/i,
];

function describeJsType(v) {
  if (v === null) return 'null';
  if (Array.isArray(v)) return 'array';
  if (typeof v === 'number' && !Number.isFinite(v)) return 'non-finite number';
  return typeof v;
}

function createMcpValidation({
  TOOL_DEFINITIONS,
  scrubSecrets,
  getConfig,
  network,
  cdpEval,
}) {
  const toolSchemaMap = new Map(TOOL_DEFINITIONS.map(t => [t.name, t.inputSchema]));

  function validateToolArgs(name, args) {
    if (!args || typeof args !== 'object' || Array.isArray(args)) return;
    const schema = toolSchemaMap.get(name);
    if (!schema || !schema.properties) return;
    const allowed = new Set([...Object.keys(schema.properties), ...(LEGACY_ALLOWED_ARGS[name] || [])]);
    const unknown = Object.keys(args).filter(k => !allowed.has(k));
    if (unknown.length) {
      throw new Error(`INVALID_ARGUMENTS: Unknown parameter(s) for ${name}: ${unknown.join(', ')}. Allowed parameters: ${[...allowed].join(', ')}.`);
    }
    for (const k of Object.keys(args)) {
      const val = args[k];
      if (val === undefined) continue;
      const prop = schema.properties[k];
      if (!prop) continue;
      if (prop.type) {
        let ok = true;
        let expected = prop.type;
        if (prop.type === 'boolean') {
          ok = typeof val === 'boolean';
        } else if (prop.type === 'number') {
          ok = typeof val === 'number' && Number.isFinite(val);
        } else if (prop.type === 'string') {
          if (k === 'winId' || k === 'inWindow') {
            ok = typeof val === 'string' || (typeof val === 'number' && Number.isFinite(val));
            expected = 'string or number';
          } else {
            ok = typeof val === 'string';
          }
        } else if (prop.type === 'array') {
          ok = Array.isArray(val);
          if (ok && prop.items && prop.items.type) {
            const itemType = prop.items.type;
            for (let idx = 0; idx < val.length; idx++) {
              const it = val[idx];
              const itemOk = itemType === 'string' ? typeof it === 'string'
                : itemType === 'number' ? (typeof it === 'number' && Number.isFinite(it))
                : itemType === 'boolean' ? typeof it === 'boolean'
                : itemType === 'object' ? (it !== null && typeof it === 'object' && !Array.isArray(it))
                : true;
              if (!itemOk) {
                throw new Error(`INVALID_ARGUMENTS: Invalid type for parameter "${k}[${idx}]" in ${name}: expected ${itemType}, got ${describeJsType(it)}.`);
              }
            }
          }
        } else if (prop.type === 'object') {
          ok = val !== null && typeof val === 'object' && !Array.isArray(val);
        }
        if (!ok) {
          throw new Error(`INVALID_ARGUMENTS: Invalid type for parameter "${k}" in ${name}: expected ${expected}, got ${describeJsType(val)}.`);
        }
      }
      if (Array.isArray(prop.enum) && !prop.enum.includes(val)) {
        throw new Error(`INVALID_ARGUMENTS: Invalid value for parameter "${k}" in ${name}: expected one of [${prop.enum.join(', ')}], got ${JSON.stringify(val)}.`);
      }
    }
  }

  function sanitizeAuditSummary(name, args, hudText) {
    if (name === 'browser_type') return `输入文本 [已脱敏, ${String(args.text ?? '').length}字]`;
    if (name === 'browser_paste') return `粘贴文本 [已脱敏, ${String(args.text ?? '').length}字]`;
    if (name === 'browser_eval') return `执行脚本 [已脱敏, ${String(args.expression ?? '').length}字]`;
    if (name === 'browser_batch') return `批量执行 ${Array.isArray(args.steps) ? args.steps.length : 0} 步操作 [已脱敏]`;
    if (name === 'local_run_shell') return scrubSecrets(hudText);
    if (name === 'local_run_code') return `运行 ${String(args.language || '本地')} 脚本 [${String(args.code ?? '').length}字]`;
    if (name === 'local_workspace_file') return scrubSecrets(hudText);
    return hudText;
  }

  function validateUploadFilePaths(args) {
    const rawFiles = Array.isArray(args.files) ? args.files : (args.filePath ? [args.filePath] : []);
    if (!rawFiles.length) throw new Error('files (array of absolute paths) or filePath is required.');
    const isSensitivePath = (p) => {
      const norm = String(p || '').replace(/\\/g, '/');
      return SENSITIVE_UPLOAD_PATTERNS.some(re => re.test(norm));
    };
    const cfg = getConfig();
    const home = os.homedir();
    // 默认上传白名单仅放行 Downloads、AI 下载目录与系统临时目录，防止 Documents 等工作目录被误传
    const rawRoots = [
      path.join(home, 'Downloads'),
      cfg.aiDownloadDir ? cfg.aiDownloadDir.trim() : '',
      network.defaultAiDownloadBaseDir(),
      os.tmpdir(),
      ...(process.platform !== 'win32' ? ['/tmp', '/private/tmp'] : []),
    ].filter(Boolean);
    const allowedRoots = new Set();
    for (const r of rawRoots) {
      const resolved = path.resolve(r);
      allowedRoots.add(resolved);
      try { allowedRoots.add(fs.realpathSync(resolved)); } catch { /* directory may not exist yet */ }
    }
    const isAllowedPath = (p) => {
      const isWin = process.platform === 'win32';
      const pCmp = isWin ? p.toLowerCase() : p;
      for (const root of allowedRoots) {
        const rCmp = isWin ? root.toLowerCase() : root;
        if (pCmp === rCmp || pCmp.startsWith(rCmp + path.sep)) return true;
      }
      return false;
    };
    const resolvedFiles = [];
    for (const fp of rawFiles) {
      const rawStr = String(fp || '').trim();
      const expanded = rawStr.startsWith('~/') ? path.join(home, rawStr.slice(2)) : rawStr;
      const abs = path.resolve(expanded);
      if (isSensitivePath(abs)) throw new Error(`SENSITIVE_FILE_BLOCKED: Blocked sensitive file path: ${abs}`);
      let real = abs;
      try { real = fs.realpathSync(abs); } catch { /* file existence checked below */ }
      if (isSensitivePath(real)) throw new Error(`SENSITIVE_FILE_BLOCKED: Blocked sensitive file path: ${real}`);
      if (!isAllowedPath(real)) {
        throw new Error(`UPLOAD_PATH_NOT_ALLOWED: File path is outside allowed upload directories (Downloads, AI download folder, temp): ${abs}`);
      }
      if (!fs.existsSync(real) || !fs.statSync(real).isFile()) {
        throw new Error(`File not found or not a regular file: ${abs}`);
      }
      resolvedFiles.push(real);
    }
    return resolvedFiles;
  }

  async function checkClickOcclusion(wc, x, y, selector, targetMeta, winId) {
    const expr = `(() => {
      const x = ${JSON.stringify(x)}, y = ${JSON.stringify(y)};
      const sel = ${JSON.stringify(String(selector || ''))};
      const expectedTag = ${JSON.stringify(String(targetMeta?.tag || '').toLowerCase())};
      const expectedRole = ${JSON.stringify(String(targetMeta?.role || '').toLowerCase())};
      const expectedName = ${JSON.stringify(String(targetMeta?.name || '').trim().toLowerCase().slice(0, 80))};
      const isPanvoOverlay = (el) => {
        if (!el || el.nodeType !== 1) return false;
        let cur = el;
        while (cur && cur.nodeType === 1) {
          if ((cur.id && String(cur.id).startsWith('__panvo_')) || (cur.hasAttribute && cur.hasAttribute('data-panvo-hud'))) return true;
          cur = cur.parentElement;
        }
        return false;
      };
      const stack = (typeof document.elementsFromPoint === 'function' ? document.elementsFromPoint(x, y) : [document.elementFromPoint(x, y)]).filter(Boolean);
      const hit = stack.find(el => !isPanvoOverlay(el)) || null;
      if (!hit) return null;
      if (sel) {
        let target = null;
        try { target = document.querySelector(sel); } catch {}
        if (target && (hit === target || target.contains(hit) || hit.contains(target))) return { occluded: false };
      } else {
        const hitTag = (hit.tagName || '').toLowerCase();
        const hitRole = (hit.getAttribute && (hit.getAttribute('role') || '') || '').toLowerCase();
        const hitText = ((hit.getAttribute && hit.getAttribute('aria-label')) || hit.innerText || hit.textContent || '').trim().toLowerCase().slice(0, 120);
        if ((expectedTag && hitTag === expectedTag) || (expectedRole && hitRole === expectedRole)) return { occluded: false };
        if (expectedName && hitText && (hitText.includes(expectedName) || expectedName.includes(hitText))) return { occluded: false };
        const interactiveParent = hit.closest ? hit.closest('a,button,input,select,textarea,[role="button"],[role="link"],[role="menuitem"],[role="tab"],[tabindex]') : null;
        if (interactiveParent && expectedName) {
          const pText = ((interactiveParent.getAttribute && interactiveParent.getAttribute('aria-label')) || interactiveParent.innerText || interactiveParent.textContent || '').trim().toLowerCase().slice(0, 120);
          if (pText && (pText.includes(expectedName) || expectedName.includes(pText))) return { occluded: false };
        }
        if (!expectedTag && !expectedRole && !expectedName) return { occluded: false };
      }
      return {
        occluded: true,
        occludedBy: {
          tag: (hit.tagName || '').toLowerCase(),
          id: hit.id || null,
          className: typeof hit.className === 'string' ? hit.className.trim().slice(0, 80) : null,
          role: hit.getAttribute ? (hit.getAttribute('role') || null) : null,
          text: String(hit.innerText || hit.textContent || '').trim().slice(0, 80) || null,
        },
      };
    })()`;
    return await cdpEval(wc, expr, false, winId);
  }

  return {
    validateToolArgs,
    sanitizeAuditSummary,
    validateUploadFilePaths,
    checkClickOcclusion,
  };
}

module.exports = { createMcpValidation, describeJsType, LEGACY_ALLOWED_ARGS };

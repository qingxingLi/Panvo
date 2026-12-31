'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');

const execFileAsync = promisify(execFile);

const MAX_SKILL_BYTES = 48 * 1024;
const MAX_ZIP_BYTES = 25 * 1024 * 1024;
const MAX_ZIP_ENTRIES = 5000;
const MAX_BATCH_SKILLS = 120;
const DOWNLOAD_TIMEOUT_MS = 30000;
const MAX_TOTAL_PROMPT_CHARS = 8000;

const SKIP_DIR_NAMES = new Set([
  'node_modules',
  '__macosx',
  '.git',
  '.github',
  '.changeset',
  '.agents',
  '.vscode',
  '.idea',
  'dist',
  'build',
]);

const SKIP_DOC_BASENAMES = new Set([
  'readme.md',
  'license.md',
  'changelog.md',
  'contributing.md',
  'code_of_conduct.md',
  'security.md',
]);

function sanitizeSlug(raw) {
  const s = String(raw || '')
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}_-]+/gu, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  return s || `skill-${Date.now()}`;
}

function expandHomePath(rawPath) {
  const s = String(rawPath || '').trim();
  if (!s) return '';
  if (s === '~') return os.homedir();
  if (s.startsWith('~/') || s.startsWith('~\\')) {
    return path.join(os.homedir(), s.slice(2));
  }
  return s;
}

function sliceUtf8ByBytes(raw, maxBytes) {
  const s = String(raw || '');
  if (!s || maxBytes <= 0) return '';
  if (Buffer.byteLength(s, 'utf8') <= maxBytes) return s;
  let lo = 0;
  let hi = Math.min(s.length, maxBytes);
  while (lo < hi) {
    const mid = (lo + hi + 1) >>> 1;
    if (Buffer.byteLength(s.slice(0, mid), 'utf8') <= maxBytes) lo = mid;
    else hi = mid - 1;
  }
  if (lo > 0) {
    const code = s.charCodeAt(lo - 1);
    if (code >= 0xd800 && code <= 0xdbff) lo -= 1;
  }
  return s.slice(0, lo);
}

function sanitizeSingleLine(raw, maxLen) {
  const cleaned = String(raw ?? '')
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return maxLen ? cleaned.slice(0, maxLen) : cleaned;
}

function unquoteYamlScalar(raw) {
  const s = String(raw ?? '').trim();
  if (!s) return '';
  if (s.length >= 2 && s.startsWith('"') && s.endsWith('"')) {
    try { return JSON.parse(s); } catch { return s.slice(1, -1); }
  }
  if (s.length >= 2 && s.startsWith("'") && s.endsWith("'")) {
    return s.slice(1, -1).replace(/''/g, "'");
  }
  return s;
}

function formatYamlScalar(raw) {
  const s = sanitizeSingleLine(raw);
  if (!s) return '""';
  if (/[:#[\]{}&*!|>'"%@`]|^[-?]|\s$|^\s/.test(s)) {
    return JSON.stringify(s);
  }
  return s;
}

function parseYamlFrontmatterField(fm, key) {
  const lines = String(fm || '').split('\n');
  const keyRe = new RegExp(`^${key}\\s*:\\s*(.*)$`);
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].match(keyRe);
    if (!m) continue;
    const rest = m[1].trim();
    if (/^[|>][-+]?$/.test(rest)) {
      const blockLines = [];
      for (let j = i + 1; j < lines.length; j++) {
        const ln = lines[j];
        if (!ln.trim()) {
          blockLines.push('');
          continue;
        }
        if (/^[ \t]+/.test(ln)) {
          blockLines.push(ln.trim());
        } else {
          break;
        }
      }
      const sep = rest.startsWith('|') ? ' ' : ' ';
      return blockLines.join(sep).replace(/\s+/g, ' ').trim();
    }
    return unquoteYamlScalar(rest);
  }
  return undefined;
}

function isSensitiveSkillPath(absPath) {
  const norm = String(absPath || '').replace(/\\/g, '/').toLowerCase();
  return /(?:^|\/)(?:\.ssh|\.aws|\.gnupg|\.kube|\.docker|\.npmrc|\.netrc|\.git-credentials|\.env(?:\.[^/]+)?|id_rsa|id_ed25519|known_hosts|authorized_keys|shadow|passwd)(?:\/|$)/.test(norm)
    || /\/library\/keychains(?:\/|$)/.test(norm)
    || /^\/(?:etc|private\/etc|var\/db)(?:\/|$)/.test(norm);
}

function purgeSymlinksRecursive(rootDir) {
  let entries = [];
  try {
    entries = fs.readdirSync(rootDir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const ent of entries) {
    if (!ent || !ent.name) continue;
    const full = path.join(rootDir, ent.name);
    let lst;
    try { lst = fs.lstatSync(full); } catch { continue; }
    if (lst.isSymbolicLink()) {
      try { fs.rmSync(full, { recursive: true, force: true }); } catch {}
      continue;
    }
    if (lst.isDirectory()) {
      purgeSymlinksRecursive(full);
    }
  }
}

function parseSkillMarkdown(rawText, fallbackName = '') {
  const text = String(rawText || '').replace(/\r\n/g, '\n');
  let name = sanitizeSingleLine(fallbackName);
  let description = '';
  let body = text.trim();

  const fmMatch = text.match(/^---\n([\s\S]*?)\n---\n?([\s\S]*)$/);
  if (fmMatch) {
    const fm = fmMatch[1];
    body = fmMatch[2].trim();
    const parsedName = parseYamlFrontmatterField(fm, 'name');
    const parsedDesc = parseYamlFrontmatterField(fm, 'description');
    if (parsedName) name = sanitizeSingleLine(parsedName);
    if (parsedDesc !== undefined) description = sanitizeSingleLine(parsedDesc);
  }

  if (!name) {
    const h1 = body.match(/^#\s+(.+)$/m);
    if (h1) name = sanitizeSingleLine(h1[1]);
  }
  return {
    name: sanitizeSingleLine(name || 'Untitled Skill', 60),
    description: sanitizeSingleLine(description || '', 180),
    content: sliceUtf8ByBytes(body, MAX_SKILL_BYTES),
  };
}

function normalizeIncludeFilters(include) {
  if (!include) return [];
  const rawList = Array.isArray(include)
    ? include
    : String(include).split(/[\n,]+/);
  return rawList
    .map(s => String(s || '').trim().toLowerCase())
    .filter(Boolean);
}

function matchesIncludeFilters(filters, { name = '', folderName = '', relPath = '' }) {
  if (!filters || !filters.length) return true;
  const n = String(name || '').trim().toLowerCase();
  const f = String(folderName || '').trim().toLowerCase();
  const r = String(relPath || '').replace(/\\/g, '/').toLowerCase();
  const segments = r.split('/').filter(Boolean);
  return filters.some(q => (
    n === q
    || f === q
    || segments.includes(q)
    || (n && n.includes(q))
    || (f && f.includes(q))
  ));
}

function resolveSkillUrl(rawUrl) {
  const input = String(rawUrl || '').trim();
  if (!input) return { ok: false, error: 'URL is required' };
  let u;
  try {
    u = new URL(input);
  } catch {
    return { ok: false, error: `Invalid URL: ${input}` };
  }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') {
    return { ok: false, error: 'Only http:// and https:// URLs are supported' };
  }

  const host = u.hostname.toLowerCase();
  const cleanPath = u.pathname.replace(/\/+$/, '');
  const parts = cleanPath.split('/').filter(Boolean);

  if (host === 'raw.githubusercontent.com') {
    const fileName = parts[parts.length - 1] || 'SKILL.md';
    return {
      ok: true,
      kind: fileName.toLowerCase().endsWith('.zip') ? 'zip' : 'file',
      url: u.toString(),
      fallbackUrls: [],
      subpath: '',
      sourceLabel: parts.slice(0, 2).join('/') || host,
    };
  }

  if (host === 'codeload.github.com') {
    return {
      ok: true,
      kind: 'zip',
      url: u.toString(),
      fallbackUrls: [],
      subpath: '',
      sourceLabel: parts.slice(0, 2).join('/') || host,
    };
  }

  if (host === 'github.com' || host === 'www.github.com') {
    if (parts.length >= 2) {
      const owner = parts[0];
      const repo = parts[1].replace(/\.git$/i, '');
      const repoLabel = `${owner}/${repo}`;

      if (parts.length >= 5 && parts[2] === 'blob') {
        const branch = parts[3];
        const filePath = parts.slice(4).join('/');
        return {
          ok: true,
          kind: filePath.toLowerCase().endsWith('.zip') ? 'zip' : 'file',
          url: `https://raw.githubusercontent.com/${owner}/${repo}/${branch}/${filePath}`,
          fallbackUrls: [],
          subpath: '',
          sourceLabel: `${repoLabel}/${filePath}`,
        };
      }

      if (parts.length >= 4 && parts[2] === 'tree') {
        const branch = parts[3];
        const subpath = parts.slice(4).join('/');
        return {
          ok: true,
          kind: 'zip',
          url: `https://codeload.github.com/${owner}/${repo}/zip/refs/heads/${branch}`,
          fallbackUrls: [`https://codeload.github.com/${owner}/${repo}/zip/${branch}`],
          subpath,
          sourceLabel: subpath ? `${repoLabel}/${subpath}` : repoLabel,
        };
      }

      if (parts.length >= 3 && parts[2] === 'archive' && cleanPath.toLowerCase().endsWith('.zip')) {
        return {
          ok: true,
          kind: 'zip',
          url: u.toString(),
          fallbackUrls: [],
          subpath: '',
          sourceLabel: repoLabel,
        };
      }

      if (parts.length === 2) {
        return {
          ok: true,
          kind: 'zip',
          url: `https://codeload.github.com/${owner}/${repo}/zip/refs/heads/main`,
          fallbackUrls: [`https://codeload.github.com/${owner}/${repo}/zip/refs/heads/master`],
          subpath: '',
          sourceLabel: repoLabel,
        };
      }
    }
  }

  if (cleanPath.toLowerCase().endsWith('.zip')) {
    return {
      ok: true,
      kind: 'zip',
      url: u.toString(),
      fallbackUrls: [],
      subpath: '',
      sourceLabel: path.basename(cleanPath) || host,
    };
  }

  return {
    ok: true,
    kind: 'auto',
    url: u.toString(),
    fallbackUrls: [],
    subpath: '',
    sourceLabel: path.basename(cleanPath) || host,
  };
}

async function extractZipSafely(zipPath, destDir) {
  const st = fs.statSync(zipPath);
  if (!st.isFile()) throw new Error('Archive path is not a file');
  if (st.size > MAX_ZIP_BYTES) {
    throw new Error(`Archive exceeds ${Math.round(MAX_ZIP_BYTES / (1024 * 1024))} MB limit`);
  }

  fs.mkdirSync(destDir, { recursive: true, mode: 0o700 });

  if (process.platform === 'win32') {
    const psQuote = (s) => `'${String(s).replace(/'/g, "''")}'`;
    const script = [
      'Add-Type -AssemblyName System.IO.Compression.FileSystem;',
      `$z = [System.IO.Compression.ZipFile]::OpenRead(${psQuote(zipPath)});`,
      'try {',
      `  if ($z.Entries.Count -gt ${MAX_ZIP_ENTRIES}) { throw "Archive has too many entries"; }`,
      '  foreach ($e in $z.Entries) {',
      '    $n = $e.FullName;',
      '    if ($n.StartsWith("/") -or $n.StartsWith("\\") -or $n -match "^[A-Za-z]:" -or $n -match "(^|[/\\\\])\\.\\.([/\\\\]|$)") {',
      '      throw "Unsafe zip entry: $n";',
      '    }',
      '  }',
      '} finally { $z.Dispose(); }',
      `Expand-Archive -LiteralPath ${psQuote(zipPath)} -DestinationPath ${psQuote(destDir)} -Force;`,
    ].join(' ');
    await execFileAsync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { timeout: 30000 });
    return;
  }

  const { stdout } = await execFileAsync('/usr/bin/unzip', ['-Z1', zipPath], {
    timeout: 15000,
    maxBuffer: 8 * 1024 * 1024,
  });
  const entries = String(stdout || '').split(/\r?\n/).filter(Boolean);
  if (entries.length > MAX_ZIP_ENTRIES) {
    throw new Error(`Archive contains too many entries (${entries.length})`);
  }
  for (const entry of entries) {
    if (
      entry.startsWith('/')
      || entry.startsWith('\\')
      || /^[A-Za-z]:/.test(entry)
      || /(^|[\\/])\.\.([\\/]|$)/.test(entry)
    ) {
      throw new Error(`Unsafe zip entry: ${entry}`);
    }
  }

  if (process.platform === 'darwin') {
    try {
      await execFileAsync('/usr/bin/ditto', ['-xk', zipPath, destDir], { timeout: 30000 });
      purgeSymlinksRecursive(destDir);
      return;
    } catch {
      // Fall through to unzip if ditto is unavailable or fails
    }
  }
  await execFileAsync('/usr/bin/unzip', ['-o', '-q', zipPath, '-d', destDir], { timeout: 30000 });
  purgeSymlinksRecursive(destDir);
}

function findSkillFilesRecursive(rootDir, { maxDepth = 6, maxFiles = MAX_BATCH_SKILLS } = {}) {
  const skillMdFiles = [];
  const fallbackFiles = [];

  function walk(dir, depth) {
    if (depth > maxDepth || skillMdFiles.length >= maxFiles) return;
    let entries = [];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const ent of entries) {
      if (skillMdFiles.length >= maxFiles) break;
      if (!ent || !ent.name || ent.isSymbolicLink()) continue;
      const lower = ent.name.toLowerCase();
      if (ent.isDirectory()) {
        if (ent.name.startsWith('.') || SKIP_DIR_NAMES.has(lower)) continue;
        walk(path.join(dir, ent.name), depth + 1);
      } else if (ent.isFile()) {
        const fullPath = path.join(dir, ent.name);
        if (lower === 'skill.md') {
          skillMdFiles.push(fullPath);
        } else if (
          depth === 0
          && (lower.endsWith('.md') || lower.endsWith('.txt'))
          && !SKIP_DOC_BASENAMES.has(lower)
        ) {
          fallbackFiles.push(fullPath);
        }
      }
    }
  }

  walk(rootDir, 0);
  if (skillMdFiles.length > 0) return skillMdFiles.slice(0, maxFiles);
  return fallbackFiles.slice(0, maxFiles);
}

function unwrapSingleRootDir(extractDir) {
  let entries = [];
  try {
    entries = fs.readdirSync(extractDir, { withFileTypes: true });
  } catch {
    return extractDir;
  }
  const visible = entries.filter(e => e && !e.name.startsWith('.') && e.name !== '__MACOSX');
  if (visible.length === 1 && visible[0].isDirectory()) {
    return path.join(extractDir, visible[0].name);
  }
  return extractDir;
}

function createAgentSkillsManager({ getUserDataDir, getAllowedLocalRoots = null, dialog, fetchImpl = null } = {}) {
  function getSkillsDir() {
    const base = typeof getUserDataDir === 'function' ? getUserDataDir() : '';
    return base ? path.join(base, 'panvo-agent-skills') : '';
  }

  function ensureDir() {
    const dir = getSkillsDir();
    if (!dir) return '';
    try { fs.mkdirSync(dir, { recursive: true, mode: 0o700 }); } catch {}
    return dir;
  }

  function getIndexPath() {
    const dir = getSkillsDir();
    return dir ? path.join(dir, 'index.json') : '';
  }

  function loadIndex() {
    const fp = getIndexPath();
    if (!fp || !fs.existsSync(fp)) return [];
    try {
      const data = JSON.parse(fs.readFileSync(fp, 'utf8'));
      return Array.isArray(data) ? data : [];
    } catch {
      return [];
    }
  }

  function saveIndex(items) {
    ensureDir();
    const fp = getIndexPath();
    if (!fp) return false;
    try {
      fs.writeFileSync(fp, JSON.stringify(items, null, 2), { encoding: 'utf8', mode: 0o600 });
      return true;
    } catch {
      return false;
    }
  }

  function readSkillBody(item) {
    const dir = getSkillsDir();
    if (!dir || !item?.fileName) return '';
    const fp = path.join(dir, path.basename(item.fileName));
    if (!fs.existsSync(fp)) return '';
    try { return fs.readFileSync(fp, 'utf8'); } catch { return ''; }
  }

  function findSkillInList(items, idOrName) {
    const q = String(idOrName || '').trim();
    if (!q) return null;
    const lower = q.toLowerCase();
    return items.find(it => it && (it.id === q || String(it.name || '').trim().toLowerCase() === lower)) || null;
  }

  function listSkills() {
    const items = loadIndex();
    return items.map(it => ({
      id: it.id,
      name: it.name,
      description: it.description || '',
      enabled: it.enabled !== false,
      source: it.source || 'local',
      size: it.size || 0,
      createdAt: it.createdAt || 0,
      updatedAt: it.updatedAt || 0,
      content: readSkillBody(it),
    }));
  }

  function installSkillFromContent({ name, description, content, source = 'manual', overwrite = false }) {
    const dir = ensureDir();
    if (!dir) return { ok: false, error: 'Skills directory unavailable' };
    const rawContentStr = String(content || '');
    if (Buffer.byteLength(rawContentStr.trim(), 'utf8') > MAX_SKILL_BYTES * 4) {
      return { ok: false, error: `Skill content exceeds ${Math.round((MAX_SKILL_BYTES * 4) / 1024)} KB input limit` };
    }
    const parsed = parseSkillMarkdown(rawContentStr, name);
    const finalName = sanitizeSingleLine(name || parsed.name || '', 60);
    const finalDesc = sanitizeSingleLine(description !== undefined && description !== '' ? description : parsed.description, 180);
    const finalBody = sliceUtf8ByBytes(String(parsed.content || '').trim(), MAX_SKILL_BYTES);
    if (!finalName) return { ok: false, error: 'Skill name is required' };
    if (!finalBody) return { ok: false, error: 'Skill content cannot be empty' };

    const items = loadIndex();
    const now = Date.now();
    const existing = findSkillInList(items, finalName);
    if (existing && !overwrite) {
      return {
        ok: false,
        exists: true,
        existingId: existing.id,
        existingName: existing.name,
        error: `Skill "${existing.name}" already exists. Pass overwrite: true to update it.`,
      };
    }

    const id = existing ? existing.id : `sk_${sanitizeSlug(finalName)}_${now.toString(36).slice(-4)}`;
    const fileName = existing?.fileName ? path.basename(existing.fileName) : `${id}.md`;
    const filePath = path.join(dir, fileName);
    const serialized = `---\nname: ${formatYamlScalar(finalName)}\ndescription: ${formatYamlScalar(finalDesc)}\n---\n\n${finalBody}\n`;

    try {
      fs.writeFileSync(filePath, serialized, { encoding: 'utf8', mode: 0o600 });
    } catch (err) {
      return { ok: false, error: err?.message || 'Failed to write skill file' };
    }

    if (existing) {
      existing.name = finalName;
      existing.description = finalDesc;
      existing.source = source || existing.source;
      existing.size = Buffer.byteLength(finalBody, 'utf8');
      existing.updatedAt = now;
      saveIndex(items);
      return { ok: true, updated: true, skill: { ...existing, content: serialized } };
    }

    const entry = {
      id,
      name: finalName,
      description: finalDesc,
      fileName,
      enabled: true,
      source,
      size: Buffer.byteLength(finalBody, 'utf8'),
      createdAt: now,
      updatedAt: now,
    };
    items.unshift(entry);
    saveIndex(items);
    return { ok: true, skill: { ...entry, content: serialized } };
  }

  function installSkillsFromDirectory(dirPath, { include = null, overwrite = false, sourcePrefix = '' } = {}) {
    const allFiles = findSkillFilesRecursive(dirPath);
    if (!allFiles.length) {
      return { ok: false, error: 'No SKILL.md or skill Markdown files found in folder/archive' };
    }

    const filters = normalizeIncludeFilters(include);
    const installed = [];
    const updated = [];
    const skipped = [];
    const failed = [];
    let firstSkill = null;
    let matchedCount = 0;

    for (const filePath of allFiles) {
      const relPath = path.relative(dirPath, filePath).replace(/\\/g, '/');
      const baseLower = path.basename(filePath).toLowerCase();
      const folderName = baseLower === 'skill.md'
        ? path.basename(path.dirname(filePath))
        : path.basename(filePath, path.extname(filePath));
      let raw = '';
      try {
        raw = fs.readFileSync(filePath, 'utf8');
      } catch (err) {
        failed.push({ file: relPath, error: err?.message || 'Failed to read file' });
        continue;
      }

      const parsed = parseSkillMarkdown(raw, folderName);
      if (!matchesIncludeFilters(filters, { name: parsed.name, folderName, relPath })) {
        continue;
      }
      matchedCount += 1;

      const source = sourcePrefix ? `${sourcePrefix}:${relPath}` : relPath;
      const res = installSkillFromContent({
        name: parsed.name || folderName,
        description: parsed.description,
        content: raw,
        source,
        overwrite,
      });

      if (res.ok && res.skill) {
        if (!firstSkill) firstSkill = res.skill;
        const summary = {
          id: res.skill.id,
          name: res.skill.name,
          description: res.skill.description || '',
        };
        if (res.updated) updated.push(summary);
        else installed.push(summary);
      } else if (res.exists) {
        skipped.push({ name: res.existingName || parsed.name || folderName, reason: 'already_exists' });
      } else {
        failed.push({ file: relPath, name: parsed.name || folderName, error: res.error || 'Install failed' });
      }
    }

    if (filters.length && matchedCount === 0) {
      const available = allFiles.slice(0, 20).map(fp => {
        const base = path.basename(fp).toLowerCase();
        return base === 'skill.md' ? path.basename(path.dirname(fp)) : path.basename(fp, path.extname(fp));
      });
      return {
        ok: false,
        totalFound: allFiles.length,
        matchedCount: 0,
        available,
        error: `No skills matched filter [${filters.join(', ')}]. Found ${allFiles.length} skill(s) such as: ${available.slice(0, 10).join(', ')}`,
      };
    }

    const totalApplied = installed.length + updated.length;
    if (totalApplied === 0) {
      const reason = skipped.length
        ? `All ${skipped.length} matched skill(s) already exist. Pass overwrite: true to update them.`
        : (failed[0]?.error || 'No skills could be installed');
      return {
        ok: false,
        batch: true,
        count: 0,
        totalFound: allFiles.length,
        matchedCount,
        installed,
        updated,
        skipped,
        failed,
        error: reason,
      };
    }

    return {
      ok: true,
      batch: true,
      count: totalApplied,
      totalFound: allFiles.length,
      matchedCount,
      installed,
      updated,
      skipped,
      failed,
      skill: firstSkill,
    };
  }

  async function installSkillsFromZip(zipPath, { include = null, overwrite = false, sourceLabel = '', subpath = '' } = {}) {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'panvo-skills-'));
    try {
      await extractZipSafely(zipPath, tmpDir);
      purgeSymlinksRecursive(tmpDir);
      const realTmp = fs.realpathSync(tmpDir);
      let scanRoot = unwrapSingleRootDir(tmpDir);
      if (subpath) {
        const candidate = path.resolve(scanRoot, subpath);
        const rel = path.relative(scanRoot, candidate);
        if (rel.startsWith('..') || path.isAbsolute(rel) || !fs.existsSync(candidate)) {
          return { ok: false, error: `Subpath "${subpath}" not found inside archive` };
        }
        scanRoot = candidate;
      }
      const lst = fs.lstatSync(scanRoot);
      if (lst.isSymbolicLink()) {
        return { ok: false, error: 'Unsafe symbolic link inside skill archive' };
      }
      const realScan = fs.realpathSync(scanRoot);
      if (realScan !== realTmp && !realScan.startsWith(realTmp + path.sep)) {
        return { ok: false, error: 'Skill archive path escaped extraction root' };
      }
      if (lst.isFile()) {
        const raw = fs.readFileSync(scanRoot, 'utf8');
        const fallbackName = path.basename(scanRoot).toLowerCase() === 'skill.md'
          ? path.basename(path.dirname(scanRoot))
          : path.basename(scanRoot, path.extname(scanRoot));
        return installSkillFromContent({
          name: fallbackName,
          content: raw,
          source: sourceLabel || path.basename(zipPath),
          overwrite,
        });
      }
      return installSkillsFromDirectory(scanRoot, {
        include,
        overwrite,
        sourcePrefix: sourceLabel || path.basename(zipPath),
      });
    } catch (err) {
      return { ok: false, error: err?.message || 'Failed to extract skill archive' };
    } finally {
      try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch {}
    }
  }

  async function downloadBuffer(url) {
    const fn = typeof fetchImpl === 'function' ? fetchImpl : globalThis.fetch;
    if (typeof fn !== 'function') {
      throw new Error('HTTP fetch is unavailable in this runtime');
    }
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), DOWNLOAD_TIMEOUT_MS);
    if (typeof timer.unref === 'function') timer.unref();
    try {
      const res = await fn(url, {
        method: 'GET',
        redirect: 'follow',
        signal: ac.signal,
        headers: {
          'User-Agent': 'Panvo-Browser/1.0',
          Accept: '*/*',
        },
      });
      if (!res || !res.ok) {
        const status = res?.status || 0;
        const err = new Error(`HTTP ${status} while downloading ${url}`);
        err.status = status;
        throw err;
      }
      const contentLength = Number(res.headers?.get?.('content-length') || 0);
      if (contentLength > MAX_ZIP_BYTES) {
        throw new Error(`Download exceeds ${Math.round(MAX_ZIP_BYTES / (1024 * 1024))} MB limit`);
      }
      const ab = await res.arrayBuffer();
      const buf = Buffer.from(ab);
      if (buf.length > MAX_ZIP_BYTES) {
        throw new Error(`Download exceeds ${Math.round(MAX_ZIP_BYTES / (1024 * 1024))} MB limit`);
      }
      const contentType = String(res.headers?.get?.('content-type') || '').toLowerCase();
      return { buf, contentType, finalUrl: res.url || url };
    } finally {
      clearTimeout(timer);
    }
  }

  async function installSkillsFromUrl(rawUrl, { name, description, include = null, overwrite = false } = {}) {
    const resolved = resolveSkillUrl(rawUrl);
    if (!resolved.ok) return { ok: false, error: resolved.error };

    const urlsToTry = [resolved.url, ...(resolved.fallbackUrls || [])];
    let downloaded = null;
    let lastErr = null;
    for (const candidateUrl of urlsToTry) {
      try {
        downloaded = await downloadBuffer(candidateUrl);
        break;
      } catch (err) {
        lastErr = err;
        if (err?.status !== 404 && urlsToTry.length > 1) {
          // Only fall back to secondary branch on 404; still try if status is 0/network? Keep 404 fallback strict.
          break;
        }
      }
    }
    if (!downloaded) {
      return { ok: false, error: lastErr?.message || 'Failed to download skill URL' };
    }

    const { buf, contentType, finalUrl } = downloaded;
    const isZipMagic = buf.length >= 4 && buf[0] === 0x50 && buf[1] === 0x4b && (buf[2] === 0x03 || buf[2] === 0x05);
    const isZip = resolved.kind === 'zip'
      || isZipMagic
      || contentType.includes('application/zip')
      || contentType.includes('application/x-zip');

    if (isZip) {
      const tmpZip = path.join(os.tmpdir(), `panvo-skill-dl-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.zip`);
      try {
        fs.writeFileSync(tmpZip, buf, { mode: 0o600 });
        return await installSkillsFromZip(tmpZip, {
          include,
          overwrite,
          sourceLabel: resolved.sourceLabel || finalUrl,
          subpath: resolved.subpath || '',
        });
      } finally {
        try { if (fs.existsSync(tmpZip)) fs.unlinkSync(tmpZip); } catch {}
      }
    }

    const text = buf.toString('utf8');
    if (contentType.includes('text/html') || /^\s*<!doctype html|^\s*<html[\s>]/i.test(text)) {
      return {
        ok: false,
        error: 'URL returned an HTML webpage instead of a SKILL.md file or .zip archive. Pass a GitHub repo URL, raw file URL, or .zip link.',
      };
    }

    let fallbackName = name || '';
    if (!fallbackName) {
      try {
        const p = new URL(finalUrl).pathname;
        const base = path.basename(p);
        fallbackName = base.toLowerCase() === 'skill.md'
          ? path.basename(path.dirname(p))
          : path.basename(p, path.extname(p));
      } catch {}
    }

    return installSkillFromContent({
      name: fallbackName,
      description,
      content: text,
      source: resolved.sourceLabel || finalUrl,
      overwrite,
    });
  }

  function isWithinAllowedRoots(realTarget) {
    const rawRoots = [];
    if (typeof getAllowedLocalRoots === 'function') {
      try {
        const extra = getAllowedLocalRoots();
        if (Array.isArray(extra)) rawRoots.push(...extra);
      } catch {}
    }
    try { rawRoots.push(path.join(os.homedir(), 'Downloads')); } catch {}
    try { rawRoots.push(os.tmpdir()); } catch {}
    const isWin = process.platform === 'win32';
    const targetCmp = isWin ? realTarget.toLowerCase() : realTarget;
    for (const r of rawRoots) {
      if (!r) continue;
      let realRoot = '';
      try {
        const expanded = expandHomePath(r);
        realRoot = fs.existsSync(expanded) ? fs.realpathSync(expanded) : path.resolve(expanded);
      } catch {
        continue;
      }
      if (!realRoot) continue;
      const rootCmp = isWin ? realRoot.toLowerCase() : realRoot;
      if (targetCmp === rootCmp || targetCmp.startsWith(rootCmp + path.sep)) return true;
    }
    return false;
  }

  async function installSkillFromPath(rawPath, { name, description, include = null, overwrite = false, restrictToAllowedRoots = false } = {}) {
    const expanded = expandHomePath(rawPath);
    if (!expanded) {
      return { ok: false, error: 'Path is required' };
    }
    const resolved = path.resolve(expanded);
    if (isSensitiveSkillPath(resolved)) {
      return { ok: false, error: `SENSITIVE_FILE_BLOCKED: Blocked sensitive path: ${rawPath}` };
    }
    if (!fs.existsSync(resolved)) {
      return { ok: false, error: `Path not found: ${rawPath}` };
    }
    let realResolved = resolved;
    try { realResolved = fs.realpathSync(resolved); } catch {}
    if (isSensitiveSkillPath(realResolved)) {
      return { ok: false, error: `SENSITIVE_FILE_BLOCKED: Blocked sensitive path: ${rawPath}` };
    }
    if (restrictToAllowedRoots && !isWithinAllowedRoots(realResolved)) {
      return {
        ok: false,
        error: `SKILL_PATH_NOT_ALLOWED: For security, AI chat can only install local files from Downloads or the AI download folder (${rawPath}). Use Settings -> AI Assistant -> Skills -> Import File for arbitrary local folders.`,
      };
    }
    try {
      const stat = fs.statSync(realResolved);
      if (stat.isDirectory()) {
        const directSkill = path.join(realResolved, 'SKILL.md');
        const filters = normalizeIncludeFilters(include);
        if (fs.existsSync(directSkill) && !filters.length && !fs.lstatSync(directSkill).isSymbolicLink()) {
          const raw = fs.readFileSync(directSkill, 'utf8');
          return installSkillFromContent({
            name: name || path.basename(realResolved),
            description,
            content: raw,
            source: path.basename(realResolved),
            overwrite,
          });
        }
        return installSkillsFromDirectory(realResolved, {
          include,
          overwrite,
          sourcePrefix: path.basename(realResolved),
        });
      }

      const ext = path.extname(realResolved).toLowerCase();
      if (ext === '.zip') {
        return await installSkillsFromZip(realResolved, {
          include,
          overwrite,
          sourceLabel: path.basename(realResolved),
        });
      }
      if (ext !== '.md' && ext !== '.txt') {
        return { ok: false, error: 'Only .md, .txt, .zip files or folders containing SKILL.md are supported' };
      }

      const raw = fs.readFileSync(realResolved, 'utf8');
      const fallbackName = path.basename(realResolved).toLowerCase() === 'skill.md'
        ? path.basename(path.dirname(realResolved))
        : path.basename(realResolved, path.extname(realResolved));
      return installSkillFromContent({
        name: name || fallbackName,
        description,
        content: raw,
        source: path.basename(realResolved),
        overwrite,
      });
    } catch (err) {
      return { ok: false, error: err?.message || 'Failed to read skill file' };
    }
  }

  async function installSkillFromDialog(parentWin) {
    if (!dialog || typeof dialog.showOpenDialog !== 'function') {
      return { ok: false, error: 'File dialog unavailable' };
    }
    const res = await dialog.showOpenDialog(parentWin, {
      properties: ['openFile', 'openDirectory'],
      filters: [{ name: 'Skills (.md, .txt, .zip)', extensions: ['md', 'txt', 'zip'] }],
    });
    if (res?.canceled || !res?.filePaths?.length) {
      return { ok: false, canceled: true };
    }
    return await installSkillFromPath(res.filePaths[0], { overwrite: true });
  }

  function setSkillEnabled(idOrName, enabled) {
    const items = loadIndex();
    const hit = findSkillInList(items, idOrName);
    if (!hit) return { ok: false, error: 'Skill not found' };
    hit.enabled = Boolean(enabled);
    hit.updatedAt = Date.now();
    saveIndex(items);
    return { ok: true, id: hit.id, name: hit.name, enabled: hit.enabled };
  }

  function deleteSkill(idOrName) {
    const dir = getSkillsDir();
    const items = loadIndex();
    const hit = findSkillInList(items, idOrName);
    if (!hit) return { ok: false, error: 'Skill not found' };
    const next = items.filter(it => it && it.id !== hit.id);
    saveIndex(next);
    if (dir && hit.fileName) {
      const fp = path.join(dir, path.basename(hit.fileName));
      try { if (fs.existsSync(fp)) fs.unlinkSync(fp); } catch {}
    }
    return { ok: true, id: hit.id, name: hit.name };
  }

  function readSkill(idOrName) {
    const q = String(idOrName || '').trim();
    if (!q) return { ok: false, error: 'idOrName is required' };
    const items = loadIndex();
    const hit = findSkillInList(items, q);
    if (!hit) return { ok: false, error: `Skill not found: ${q}` };
    const raw = readSkillBody(hit);
    if (!raw) return { ok: false, error: `Skill content unavailable: ${hit.name}` };
    const parsed = parseSkillMarkdown(raw, hit.name);
    const maxChars = 24000;
    const body = String(parsed.content || '');
    const truncated = body.length > maxChars;
    return {
      ok: true,
      id: hit.id,
      name: hit.name,
      description: parsed.description || hit.description || '',
      enabled: hit.enabled !== false,
      truncated,
      content: truncated ? (body.slice(0, maxChars) + '\n...[truncated]') : body,
    };
  }

  function scoreSkillRelevance(it, query) {
    const q = String(query || '').toLowerCase().trim();
    if (!q) return 0;
    const name = String(it.name || '').toLowerCase();
    const desc = String(it.description || '').toLowerCase();
    const hay = `${name} ${desc}`;
    let score = 0;
    if (name && q.includes(name)) score += 12;
    const enTokens = q.match(/[a-z0-9][a-z0-9_-]{1,}/g) || [];
    for (const tok of new Set(enTokens)) {
      if (name.includes(tok)) score += 5;
      else if (desc.includes(tok)) score += 2;
    }
    const cues = [
      { qRe: /首页|官网|网页|页面|前端|界面|排版|样式|html|css|landing|web/i, sRe: /frontend|design|ui|styling|brand|web|html/i, w: 4 },
      { qRe: /设计系统|规范|配色|字体|token|视觉|品牌/i, sRe: /design-system|brand|design|ui-styling/i, w: 5 },
      { qRe: /幻灯片|演示|ppt|slides|deck/i, sRe: /slide|pptx|presentation/i, w: 5 },
      { qRe: /海报|横幅|banner|封面/i, sRe: /banner|poster|cover|design/i, w: 5 },
      { qRe: /表格|excel|xlsx|csv|数据表/i, sRe: /excel|xlsx|sheet|spreadsheet/i, w: 5 },
      { qRe: /文档|word|docx|报告/i, sRe: /docx|word|doc|report/i, w: 4 },
      { qRe: /pdf/i, sRe: /pdf/i, w: 5 },
      { qRe: /调研|总结|研究|对比/i, sRe: /research|summar/i, w: 4 },
      { qRe: /测试|质检|回归|qa/i, sRe: /qa|test|browser-qa/i, w: 4 },
    ];
    for (const cue of cues) {
      if (cue.qRe.test(q) && cue.sRe.test(hay)) score += cue.w;
    }
    return score;
  }

  function getEnabledSkillsPrompt(query = '') {
    const enabled = loadIndex().filter(it => it && it.enabled !== false);
    if (!enabled.length) return '';

    const catalogLines = enabled.map(it => {
      const desc = String(it.description || '').replace(/\s+/g, ' ').trim();
      const shortDesc = desc.length > 140 ? desc.slice(0, 139) + '…' : desc;
      return shortDesc
        ? `- \`${it.name}\` (id: \`${it.id}\`): ${shortDesc}`
        : `- \`${it.name}\` (id: \`${it.id}\`)`;
    });
    const catalogHeader =
      'Available enabled skills (call `agent_read_skill({ idOrName })` during your Plan phase to read full instructions for any relevant skill before executing):\n' +
      catalogLines.join('\n');

    const ranked = query
      ? enabled
        .map((it, idx) => ({ it, idx, score: scoreSkillRelevance(it, query) }))
        .sort((a, b) => b.score - a.score || a.idx - b.idx)
      : enabled.map((it, idx) => ({ it, idx, score: 0 }));

    const inlined = [];
    const inlineBudget = Math.max(2000, MAX_TOTAL_PROMPT_CHARS - Math.min(catalogHeader.length, 4500));
    let used = 0;
    let inlinedCount = 0;
    for (const { it, score } of ranked) {
      if (query && score <= 0 && inlinedCount > 0) break;
      if (inlinedCount >= 2 && enabled.length > 3) break;
      const raw = readSkillBody(it);
      if (!raw) continue;
      const parsed = parseSkillMarkdown(raw, it.name);
      const header = parsed.description
        ? `### ${it.name} (${parsed.description})`
        : `### ${it.name}`;
      const block = `${header}\n${parsed.content}`;
      if (used + block.length > inlineBudget) {
        const remain = inlineBudget - used;
        if (remain > 300 && inlinedCount === 0) {
          inlined.push(block.slice(0, remain) + '\n...[truncated — call `agent_read_skill` for full text]');
          inlinedCount += 1;
        }
        break;
      }
      inlined.push(block);
      used += block.length + 2;
      inlinedCount += 1;
    }

    if (!inlined.length) return catalogHeader;
    return `${catalogHeader}\n\n[Preloaded Relevant Skill Instructions]\n${inlined.join('\n\n')}`;
  }

  function setSkillsEnabledBatch(ids, enabled) {
    const targets = Array.isArray(ids) ? ids.map(x => String(x || '').trim()).filter(Boolean) : [];
    if (!targets.length) return { ok: false, error: 'No skills specified' };
    const items = loadIndex();
    const nextEnabled = Boolean(enabled);
    const now = Date.now();
    let updated = 0;
    for (const q of targets) {
      const hit = findSkillInList(items, q);
      if (hit) {
        hit.enabled = nextEnabled;
        hit.updatedAt = now;
        updated += 1;
      }
    }
    if (!updated) return { ok: false, error: 'Skill not found' };
    saveIndex(items);
    return { ok: true, count: updated, enabled: nextEnabled };
  }

  function deleteSkillsBatch(ids) {
    const targets = Array.isArray(ids) ? ids.map(x => String(x || '').trim()).filter(Boolean) : [];
    if (!targets.length) return { ok: false, error: 'No skills specified' };
    const dir = getSkillsDir();
    const items = loadIndex();
    const toRemove = new Map();
    for (const q of targets) {
      const hit = findSkillInList(items, q);
      if (hit) toRemove.set(hit.id, hit);
    }
    if (!toRemove.size) return { ok: false, error: 'Skill not found' };
    const next = items.filter(it => it && !toRemove.has(it.id));
    saveIndex(next);
    if (dir) {
      for (const hit of toRemove.values()) {
        if (!hit.fileName) continue;
        const fp = path.join(dir, path.basename(hit.fileName));
        try { if (fs.existsSync(fp)) fs.unlinkSync(fp); } catch {}
      }
    }
    return { ok: true, count: toRemove.size };
  }

  return {
    listSkills,
    readSkill,
    installSkillFromContent,
    installSkillFromPath,
    installSkillsFromUrl,
    installSkillFromDialog,
    installSkillsFromZip,
    setSkillEnabled,
    setSkillsEnabledBatch,
    deleteSkill,
    deleteSkillsBatch,
    getEnabledSkillsPrompt,
  };
}

module.exports = {
  sliceUtf8ByBytes,
  parseSkillMarkdown,
  resolveSkillUrl,
  createAgentSkillsManager,
};

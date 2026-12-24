#!/usr/bin/env node
'use strict';

const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const LOCALES_DIR = path.join(ROOT, 'src', 'locales');
const BASE_LOCALE = 'zh-CN';
const PLURAL_SUFFIX_RE = /_(zero|one|two|few|many|other)$/;
const PLACEHOLDER_RE = /\{([a-zA-Z0-9_]+)\}/g;
const CJK_RE = /[\u4e00-\u9fff]/;

const errors = [];
const warnings = [];

function flattenObject(obj, prefix = '', out = {}) {
  for (const [k, v] of Object.entries(obj || {})) {
    const nextKey = prefix ? `${prefix}.${k}` : k;
    if (v && typeof v === 'object' && !Array.isArray(v)) {
      flattenObject(v, nextKey, out);
    } else {
      out[nextKey] = v;
    }
  }
  return out;
}

function extractPlaceholders(str) {
  const set = new Set();
  if (typeof str !== 'string') return set;
  let m;
  PLACEHOLDER_RE.lastIndex = 0;
  while ((m = PLACEHOLDER_RE.exec(str))) set.add(m[1]);
  return set;
}

function walkFiles(dirRel, exts, out = []) {
  const full = path.join(ROOT, dirRel);
  if (!fs.existsSync(full)) return out;
  for (const ent of fs.readdirSync(full, { withFileTypes: true })) {
    const childRel = path.posix.join(dirRel, ent.name);
    if (ent.isDirectory()) {
      if (ent.name === 'node_modules' || ent.name === 'dist') continue;
      walkFiles(childRel, exts, out);
    } else if (ent.isFile() && exts.some(ext => ent.name.endsWith(ext))) {
      out.push(childRel);
    }
  }
  return out;
}

// 1. Load & validate all locale JSON files
if (!fs.existsSync(LOCALES_DIR)) {
  console.error('check-i18n FAILED: src/locales directory not found');
  process.exit(1);
}

const localeFiles = fs.readdirSync(LOCALES_DIR).filter(f => f.endsWith('.json')).sort();
if (!localeFiles.includes(`${BASE_LOCALE}.json`)) {
  errors.push(`缺少基准语言包 src/locales/${BASE_LOCALE}.json`);
}

const catalogs = {};
for (const file of localeFiles) {
  const locale = file.replace(/\.json$/, '');
  const full = path.join(LOCALES_DIR, file);
  try {
    const raw = fs.readFileSync(full, 'utf8');
    const parsed = JSON.parse(raw);
    catalogs[locale] = flattenObject(parsed);
  } catch (e) {
    errors.push(`src/locales/${file} JSON 解析失败: ${e.message}`);
  }
}

const baseFlat = catalogs[BASE_LOCALE] || {};

// Separate non-plural keys and plural base keys
function splitKeys(flatMap) {
  const regular = new Set();
  const pluralBases = new Map(); // base -> Set(suffix)
  for (const k of Object.keys(flatMap)) {
    const m = k.match(PLURAL_SUFFIX_RE);
    if (m) {
      const base = k.slice(0, -m[0].length);
      if (!pluralBases.has(base)) pluralBases.set(base, new Set());
      pluralBases.get(base).add(m[1]);
    } else {
      regular.add(k);
    }
  }
  return { regular, pluralBases };
}

const baseSplit = splitKeys(baseFlat);

// 2. Check key parity, plural rules, placeholder parity, and untranslated CJK in en-*
for (const [locale, flat] of Object.entries(catalogs)) {
  const curSplit = splitKeys(flat);

  if (locale !== BASE_LOCALE) {
    for (const k of baseSplit.regular) {
      if (!curSplit.regular.has(k)) {
        errors.push(`[${locale}] 缺少键名: ${k}`);
      }
    }
    for (const k of curSplit.regular) {
      if (!baseSplit.regular.has(k)) {
        errors.push(`[${locale}] 存在基准语言包未定义的冗余键名: ${k}`);
      }
    }
    for (const base of baseSplit.pluralBases.keys()) {
      const forms = curSplit.pluralBases.get(base);
      if (!forms || !forms.has('other')) {
        errors.push(`[${locale}] 缺少复数键 ${base}_other`);
      }
      if (locale.startsWith('en') && (!forms || !forms.has('one'))) {
        errors.push(`[${locale}] 英语复数键必须同时提供 ${base}_one 与 ${base}_other`);
      }
    }
    for (const base of curSplit.pluralBases.keys()) {
      if (!baseSplit.pluralBases.has(base)) {
        errors.push(`[${locale}] 存在基准语言包未定义的复数键: ${base}`);
      }
    }
  }

  const ALLOW_NATIVE_SCRIPT_KEYS = new Set([
    'settings.general.langZhCN',
    'settings.general.langZhTW',
  ]);
  for (const [k, val] of Object.entries(flat)) {
    if (typeof val !== 'string' || !val.trim()) {
      errors.push(`[${locale}] 键 ${k} 的值必须为非空字符串`);
      continue;
    }
    if (locale.startsWith('en') && !ALLOW_NATIVE_SCRIPT_KEYS.has(k) && CJK_RE.test(val)) {
      errors.push(`[${locale}] 英文语言包键 ${k} 包含未翻译中文: "${val}"`);
    }

    // Placeholder parity against base locale
    const baseRefKey = Object.prototype.hasOwnProperty.call(baseFlat, k)
      ? k
      : (PLURAL_SUFFIX_RE.test(k) ? k.replace(PLURAL_SUFFIX_RE, '_other') : null);
    if (baseRefKey && typeof baseFlat[baseRefKey] === 'string') {
      const basePh = extractPlaceholders(baseFlat[baseRefKey]);
      const curPh = extractPlaceholders(val);
      for (const ph of basePh) {
        if (!curPh.has(ph)) {
          errors.push(`[${locale}] 键 ${k} 缺少占位符 {${ph}}`);
        }
      }
      for (const ph of curPh) {
        if (!basePh.has(ph)) {
          errors.push(`[${locale}] 键 ${k} 出现多余占位符 {${ph}}`);
        }
      }
    }
  }
}

// 3. Scan source code for t('dotted.key') and data-i18n* references
const keyLikeRe = /^[a-z][a-z0-9_]*(\.[a-zA-Z0-9_]+)+$/;
const tCallRe = /\bt\(\s*['"]([a-z][a-z0-9_]*(?:\.[a-zA-Z0-9_]+)+)['"]/g;
const attrRe = /data-i18n(?:-[a-z]+)?=["']([a-z][a-z0-9_]*(?:\.[a-zA-Z0-9_]+)+)["']/g;

const codeFiles = [
  ...walkFiles('src/renderer', ['.js']),
  ...walkFiles('src/shared', ['.js']),
];
if (fs.existsSync(path.join(ROOT, 'src/index.html'))) codeFiles.push('src/index.html');

let checkedKeyRefs = 0;
function hasKeyInBase(key) {
  return (
    Object.prototype.hasOwnProperty.call(baseFlat, key) ||
    Object.prototype.hasOwnProperty.call(baseFlat, `${key}_other`)
  );
}

const LITERAL_PLACEHOLDER_KEYS = new Set([
  'settings.general.engineUrlPlaceholder',
]);

for (const fileRel of codeFiles) {
  const src = fs.readFileSync(path.join(ROOT, fileRel), 'utf8');
  let m;
  tCallRe.lastIndex = 0;
  while ((m = tCallRe.exec(src))) {
    const key = m[1];
    if (!keyLikeRe.test(key)) continue;
    checkedKeyRefs++;
    if (!hasKeyInBase(key)) {
      errors.push(`[missing-key] ${fileRel} 引用了未定义的 i18n 键: t('${key}')`);
      continue;
    }
    if (!LITERAL_PLACEHOLDER_KEYS.has(key)) {
      const baseVal = Object.prototype.hasOwnProperty.call(baseFlat, key)
        ? baseFlat[key]
        : baseFlat[`${key}_other`];
      const reqPh = extractPlaceholders(baseVal);
      if (reqPh.size > 0) {
        const afterKey = src.slice(m.index + m[0].length, m.index + m[0].length + 40);
        if (/^\s*\)/.test(afterKey)) {
          const lineNo = src.slice(0, m.index).split(/\r?\n/).length;
          errors.push(`[missing-placeholder-arg] ${fileRel}:${lineNo} 调用 t('${key}') 缺少占位符参数 (${[...reqPh].map(p => `{${p}}`).join(', ')})`);
        }
      }
    }
  }
  attrRe.lastIndex = 0;
  while ((m = attrRe.exec(src))) {
    const key = m[1];
    if (!keyLikeRe.test(key)) continue;
    checkedKeyRefs++;
    if (!hasKeyInBase(key)) {
      errors.push(`[missing-key] ${fileRel} 引用了未定义的 data-i18n 键: "${key}"`);
    }
  }
}

// 4. Anti-regression guard: block hardcoded Chinese UI literals in src/renderer/*.js (except i18n.js) and src/index.html
const RENDERER_CJK_EXEMPT_FILES = new Set([
  'src/renderer/i18n.js',
]);

function stripJsCommentsPreserveLines(srcText) {
  let out = '';
  let i = 0;
  let inSingle = false;
  let inDouble = false;
  let inTemplate = false;
  let inBlock = false;
  let inLine = false;
  while (i < srcText.length) {
    const ch = srcText[i];
    const next = srcText[i + 1];
    if (inLine) {
      if (ch === '\n') { inLine = false; out += '\n'; }
      i++;
      continue;
    }
    if (inBlock) {
      if (ch === '*' && next === '/') { inBlock = false; i += 2; }
      else { if (ch === '\n') out += '\n'; i++; }
      continue;
    }
    if (inSingle) {
      out += ch;
      if (ch === '\\' && i + 1 < srcText.length) { out += next; i += 2; continue; }
      if (ch === "'" || ch === '\n') inSingle = false;
      i++;
      continue;
    }
    if (inDouble) {
      out += ch;
      if (ch === '\\' && i + 1 < srcText.length) { out += next; i += 2; continue; }
      if (ch === '"' || ch === '\n') inDouble = false;
      i++;
      continue;
    }
    if (inTemplate) {
      out += ch;
      if (ch === '\\' && i + 1 < srcText.length) { out += next; i += 2; continue; }
      if (ch === '`') inTemplate = false;
      i++;
      continue;
    }
    if (ch === '/' && next === '/') { inLine = true; i += 2; continue; }
    if (ch === '/' && next === '*') { inBlock = true; i += 2; continue; }
    if (ch === "'") inSingle = true;
    else if (ch === '"') inDouble = true;
    else if (ch === '`') inTemplate = true;
    out += ch;
    i++;
  }
  return out;
}

const rendererJsFiles = walkFiles('src/renderer', ['.js']);
for (const fileRel of rendererJsFiles) {
  if (RENDERER_CJK_EXEMPT_FILES.has(fileRel)) continue;
  const raw = fs.readFileSync(path.join(ROOT, fileRel), 'utf8');
  const rawLines = raw.split(/\r?\n/);
  const strippedLines = stripJsCommentsPreserveLines(raw).split(/\r?\n/);
  for (let i = 0; i < strippedLines.length; i++) {
    if (rawLines[i] && rawLines[i].includes('i18n-ignore')) continue;
    const codeLine = strippedLines[i];
    if (CJK_RE.test(codeLine)) {
      errors.push(`[hardcoded-cjk] ${fileRel}:${i + 1} 存在未迁 t() 的硬编码中文: ${codeLine.trim().slice(0, 90)}`);
    }
  }
}

if (fs.existsSync(path.join(ROOT, 'src/index.html'))) {
  const htmlLines = fs.readFileSync(path.join(ROOT, 'src/index.html'), 'utf8').split(/\r?\n/);
  for (let i = 0; i < htmlLines.length; i++) {
    const line = htmlLines[i];
    if (line.includes('i18n-ignore')) continue;
    const noComment = line.replace(/<!--.*?-->/g, '');
    if (CJK_RE.test(noComment) && !/data-i18n/.test(noComment)) {
      errors.push(`[hardcoded-cjk] src/index.html:${i + 1} 存在缺少 data-i18n* 的硬编码中文: ${noComment.trim().slice(0, 90)}`);
    }
  }
}

// 5. Ratchet: warn/block newly added hardcoded Chinese UI literals in migrated shared files (git diff)
const MIGRATED_RATCHET_FILES = [
  'src/shared/i18n-core.js',
];
try {
  const diffOut = execFileSync('git', ['diff', '-U0', '--', ...MIGRATED_RATCHET_FILES], {
    cwd: ROOT,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'ignore'],
  });
  let curFile = '';
  for (const line of diffOut.split(/\r?\n/)) {
    if (line.startsWith('+++ b/')) {
      curFile = line.slice(6);
      continue;
    }
    if (!line.startsWith('+') || line.startsWith('+++')) continue;
    const body = line.slice(1).trim();
    if (!body || body.startsWith('//') || body.startsWith('*') || body.startsWith('/*')) continue;
    if (CJK_RE.test(body)) {
      errors.push(`[ratchet] 已迁移文件 ${curFile} 新增了硬编码中文: ${body.slice(0, 80)}`);
    }
  }
} catch {}

console.log(
  `check-i18n: validated ${localeFiles.length} locales (${Object.keys(baseFlat).length} base keys), ${checkedKeyRefs} key references, ${rendererJsFiles.length - RENDERER_CJK_EXEMPT_FILES.size} renderer JS + index.html (0 hardcoded UI CJK).`
);
for (const w of warnings) console.warn(`  [WARN] ${w}`);
if (errors.length) {
  console.error(`\ncheck-i18n FAILED (${errors.length} issue${errors.length > 1 ? 's' : ''}):`);
  for (const e of errors) console.error(`  - ${e}`);
  process.exit(1);
}
console.log('check-i18n PASSED');

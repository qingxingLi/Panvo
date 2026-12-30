#!/usr/bin/env node
'use strict';

const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const errors = [];
const warnings = [];
const notes = [];

function rel(p) {
  return path.relative(ROOT, p).split(path.sep).join('/');
}

function readText(relPath) {
  const full = path.join(ROOT, relPath);
  if (!fs.existsSync(full)) return null;
  return fs.readFileSync(full, 'utf8');
}

function walkJs(dirRel, out = []) {
  const full = path.join(ROOT, dirRel);
  if (!fs.existsSync(full)) return out;
  for (const ent of fs.readdirSync(full, { withFileTypes: true })) {
    const childRel = path.posix.join(dirRel, ent.name);
    if (ent.isDirectory()) {
      if (ent.name === 'node_modules' || ent.name === 'dist' || ent.name === '.git') continue;
      walkJs(childRel, out);
    } else if (ent.isFile() && ent.name.endsWith('.js')) {
      out.push(childRel);
    }
  }
  return out;
}

const REQUIRED_RULE_IDS = [
  'R-UI-01',
  'R-MAC-01',
  'R-MV3-01',
  'R-I18N-01',
  'R-BRAND-01',
  'R-SYNTAX-01',
  'R-TEST-01',
];

const PROTECTED_GUARDS = [
  {
    ruleId: 'R-MAC-01',
    file: 'src/main/ai-assistant-dock.js',
    invariant: /setBorderRadius\s*\(\s*14\s*\)/,
    invariantDesc: 'AI 助理小窗必须保留 setBorderRadius(14) 圆角护栏',
    testFile: 'tests/muse-multi-assistant.test.js',
  },
  {
    ruleId: 'R-MAC-01',
    file: 'src/main/ext-side-panel.js',
    invariant: /setBorderRadius\s*\(\s*14\s*\)/,
    invariantDesc: '插件侧边面板窗口必须保留 setBorderRadius(14) 圆角护栏',
    testFile: 'tests/mv3-compat.test.js',
  },
  {
    ruleId: 'R-MV3-01',
    file: 'src/mv3-compat-preload.js',
    invariant: /ext:tabs-query[\s\S]*hostTabs|hostTabs[\s\S]*ext:tabs-query/,
    invariantDesc: 'MV3 preload 必须保留 ext:tabs-query 宿主 Tab 查询兜底',
    testFile: 'tests/mv3-compat.test.js',
  },
  {
    ruleId: 'R-I18N-01',
    file: 'src/shared/i18n-core.js',
    invariant: /Intl\.PluralRules[\s\S]*isRtlLocale|isRtlLocale[\s\S]*Intl\.PluralRules/,
    invariantDesc: 'i18n 核心模块必须保留 Intl.PluralRules 与 RTL 判断',
    testFile: 'tests/i18n-core.test.js',
  },
  {
    ruleId: 'R-I18N-01',
    file: 'src/styles/i18n-layout.css',
    invariant: /html\[dir="rtl"\]/,
    invariantDesc: 'i18n 布局样式表必须保留 html[dir="rtl"] 镜像规则',
    testFile: 'tests/i18n-core.test.js',
  },
  {
    ruleId: 'R-TEST-01',
    file: 'tests/_test-helpers.js',
    invariant: /function\s+withNodeKeepAlive[\s\S]*clearInterval/,
    invariantDesc: 'tests/_test-helpers.js 必须导出带 clearInterval 清理的 withNodeKeepAlive 保活工具',
    testFile: 'tests/local-cmd.test.js',
  },
];

// 1. Verify AI_RULES.md rule IDs when the internal red-line doc is present.
//    AI_RULES.md is a local-only internal document (git-ignored, not published), so a
//    fresh clone / CI checkout legitimately has no such file: skip only the doc check
//    there and keep enforcing every code-level guard below.
const rulesDoc = readText('AI_RULES.md');
if (!rulesDoc) {
  notes.push('[AI_RULES] AI_RULES.md 为本地内部文档（未随仓库发布），跳过红线编号校验');
} else {
  for (const id of REQUIRED_RULE_IDS) {
    if (!rulesDoc.includes(id)) {
      errors.push(`[AI_RULES] AI_RULES.md 缺少规则编号 ${id}`);
    }
  }
}

// 2. Load package.json
const pkgText = readText('package.json');
let pkg = null;
try {
  pkg = JSON.parse(pkgText || '{}');
} catch (e) {
  errors.push(`[package.json] JSON 解析失败: ${e.message}`);
}

const testCmd = String(pkg?.scripts?.test || '');
const lintCmd = String(pkg?.scripts?.['lint:syntax'] || '');

// 3. Enforce PROTECTED_GUARDS invariants and test wiring
for (const guard of PROTECTED_GUARDS) {
  const src = readText(guard.file);
  if (src == null) {
    errors.push(`[${guard.ruleId}] 受保护文件缺失: ${guard.file}`);
    continue;
  }
  if (!guard.invariant.test(src)) {
    errors.push(`[${guard.ruleId}] ${guard.file} 违反不变量: ${guard.invariantDesc}`);
  }
  if (guard.testFile) {
    if (!fs.existsSync(path.join(ROOT, guard.testFile))) {
      errors.push(`[${guard.ruleId}] 绑定的回归测试文件缺失: ${guard.testFile}`);
    } else if (!testCmd.includes(guard.testFile)) {
      errors.push(`[${guard.ruleId}] 回归测试 ${guard.testFile} 未挂载到 package.json scripts.test`);
    }
  }
}

// 4. R-UI-01: .setrow single-line ratchet (no new <small> inside .setrow)
const settingsView = readText('src/renderer/settings-view.js') || '';
const setrowSmallMatches = settingsView.match(/class="setrow"[\s\S]{0,260}?<small\b/g) || [];
const MAX_LEGACY_SETROW_SMALL = 1; // legacy exception: privacy-ai-perms overview row only
if (setrowSmallMatches.length > MAX_LEGACY_SETROW_SMALL) {
  errors.push(
    `[R-UI-01] src/renderer/settings-view.js 中 .setrow 内出现 ${setrowSmallMatches.length} 处 <small> 备注（历史上限 ${MAX_LEGACY_SETROW_SMALL}），禁止新增小字备注`
  );
}
const netSectionMatch = settingsView.match(/if\(setTab==='network'\)\{[\s\S]*?\n  \}/);
if (netSectionMatch && /<small\b/i.test(netSectionMatch[0])) {
  errors.push('[R-UI-01] 设置页「网络与连接」面板禁止包含 <small> 小字备注');
}

// 5. R-BRAND-01: Zero forbidden legacy assistant names
const FORBIDDEN_PATTERNS = [
  { label: 'legacy-cn-hans', re: /\u5c0f\u7075/g },
  { label: 'legacy-cn-hant', re: /\u5c0f\u9748/g },
  { label: 'legacy-pinyin', re: new RegExp('xiao' + 'ling', 'gi') },
];
const scanFiles = [...walkJs('src'), ...walkJs('scripts'), ...walkJs('tests')];
const htmlFile = 'src/index.html';
if (fs.existsSync(path.join(ROOT, htmlFile))) scanFiles.push(htmlFile);
for (const fileRel of scanFiles) {
  if (fileRel === 'scripts/check-standards.js') continue;
  const content = readText(fileRel);
  if (!content) continue;
  for (const pat of FORBIDDEN_PATTERNS) {
    if (pat.re.test(content)) {
      errors.push(`[R-BRAND-01] ${fileRel} 包含已废弃的历史助理名称 (${pat.label})`);
    }
    pat.re.lastIndex = 0;
  }
}

// 6. R-SYNTAX-01: Every src/**/*.js must be covered by package.json lint:syntax
const allSrcJs = walkJs('src').sort();
for (const jsRel of allSrcJs) {
  if (!lintCmd.includes(jsRel)) {
    errors.push(`[R-SYNTAX-01] ${jsRel} 未加入 package.json scripts["lint:syntax"]`);
  }
}

// 6b. R-TEST-01: Any test file invoking unref'd timeout paths or stalled promises must use withNodeKeepAlive
const UNREF_TIMEOUT_RE = /\b(?:withCmdTimeout|capturePageSnapshot|captureAxSnapshot)\b|new\s+Promise\s*\(\s*\(\s*\)\s*=>\s*\{\s*\}\s*\)/;
const allTestJs = walkJs('tests').filter(f => f.endsWith('.test.js')).sort();
for (const testRel of allTestJs) {
  const content = readText(testRel);
  if (!content) continue;
  if (UNREF_TIMEOUT_RE.test(content) && !/\bwithNodeKeepAlive\s*\(/.test(content)) {
    errors.push(
      `[R-TEST-01] ${testRel} 调用了 withCmdTimeout/capturePageSnapshot/captureAxSnapshot 或永不 resolve 的 Promise，必须使用 tests/_test-helpers.js 的 withNodeKeepAlive() 保活`
    );
  }
}

// 6c. R-ID-01: Forbid fabricated tabId/winId (Date.now(), Math.random(), -1) masked as ok:true
for (const fileRel of ['src/main/ipc-extensions.js', 'src/main.js']) {
  const content = readText(fileRel);
  if (!content) continue;
  if (/tab\s*:\s*\{\s*id\s*:\s*(?:Date\.now\s*\(|Math\.random\s*\(|-1\b)/.test(content)) {
    errors.push(`[R-ID-01] ${fileRel} 禁止返回伪造 tabId（Date.now()/Math.random()/-1）伪装成功，无法拿到真实 webContents.id 时必须明确报错`);
  }
}

// 6d. .gitattributes must exist and enforce *.js text eol=lf
const gitattributes = readText('.gitattributes');
if (!gitattributes || !/^\*\.js\s+text\s+eol=lf\b/m.test(gitattributes)) {
  errors.push('[CI-EOL] 仓库根目录必须存在 .gitattributes 且锁定 `*.js text eol=lf`，防止 Windows 检出 CRLF 破坏正则测试');
}

// 7. Git-diff awareness: detect modified protected files and report active rule obligations
function getChangedFiles() {
  const files = new Set();
  const tryGit = (args) => {
    try {
      const out = execFileSync('git', args, { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
      out.split(/\r?\n/).map(s => s.trim()).filter(Boolean).forEach(f => files.add(f));
    } catch {}
  };
  tryGit(['diff', '--name-only']);
  tryGit(['diff', '--cached', '--name-only']);
  if (process.env.GITHUB_BASE_REF) {
    tryGit(['diff', '--name-only', `origin/${process.env.GITHUB_BASE_REF}...HEAD`]);
  }
  return [...files];
}

const changedFiles = getChangedFiles();
if (changedFiles.length) {
  const triggered = new Map();
  for (const f of changedFiles) {
    for (const g of PROTECTED_GUARDS) {
      if (g.file === f) {
        if (!triggered.has(g.ruleId)) triggered.set(g.ruleId, new Set());
        triggered.get(g.ruleId).add(`${f} -> ${g.testFile}`);
      }
    }
    if (f === 'src/renderer/settings-view.js' || f === 'src/renderer/settings-actions.js') {
      if (!triggered.has('R-UI-01')) triggered.set('R-UI-01', new Set());
      triggered.get('R-UI-01').add(`${f} -> scripts/smoke-visual.js`);
    }
  }
  for (const [ruleId, items] of triggered.entries()) {
    notes.push(`变更命中红线 ${ruleId}: ${[...items].join(', ')}`);
  }
}

// 8. Verify CI & Release workflows enforce `npm run check` and cross-platform matrix
for (const wf of ['.github/workflows/ci.yml', '.github/workflows/release.yml']) {
  const txt = readText(wf);
  if (txt && !txt.includes('npm run check')) {
    warnings.push(`[CI] ${wf} 尚未切换为 npm run check`);
  }
}
const ciWf = readText('.github/workflows/ci.yml') || '';
if (ciWf && !ciWf.includes('windows-latest')) {
  warnings.push('[CI] .github/workflows/ci.yml 尚未包含 windows-latest 矩阵');
}

console.log(`check-standards: scanned ${allSrcJs.length} src JS files, ${PROTECTED_GUARDS.length} protected guards, ${allTestJs.length} test files.`);
for (const n of notes) console.log(`  [INFO] ${n}`);
for (const w of warnings) console.warn(`  [WARN] ${w}`);
if (errors.length) {
  console.error(`\ncheck-standards FAILED (${errors.length} issue${errors.length > 1 ? 's' : ''}):`);
  for (const e of errors) console.error(`  - ${e}`);
  process.exit(1);
}
console.log('check-standards PASSED');

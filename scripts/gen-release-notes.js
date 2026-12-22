#!/usr/bin/env node
'use strict';

const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const ROOT = path.join(__dirname, '..');

function parseArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--tag' && argv[i + 1]) out.tag = argv[++i];
    else if (a === '--prev-tag' && argv[i + 1]) out.prevTag = argv[++i];
    else if (a === '--out' && argv[i + 1]) out.out = argv[++i];
    else if (a === '--repo' && argv[i + 1]) out.repo = argv[++i];
  }
  return out;
}

function git(args) {
  return execFileSync('git', args, {
    cwd: ROOT,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trim();
}

function resolveRepo(cliRepo) {
  if (cliRepo) return cliRepo;
  if (process.env.GITHUB_REPOSITORY) return process.env.GITHUB_REPOSITORY;
  try {
    const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
    if (typeof pkg.repository === 'string' && pkg.repository.includes('/')) return pkg.repository;
    if (pkg.repository && typeof pkg.repository.url === 'string') {
      const m = pkg.repository.url.match(/github\.com[/:]([^/]+\/[^/.]+)/i);
      if (m) return m[1];
    }
  } catch {}
  return 'qingxingLi/Panvo';
}

function resolveCurrentTag(cliTag) {
  if (cliTag) return cliTag;
  const ref = process.env.GITHUB_REF || '';
  if (ref.startsWith('refs/tags/')) return ref.slice('refs/tags/'.length);
  try {
    return git(['describe', '--tags', '--exact-match']);
  } catch {
    try {
      const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
      return `v${pkg.version}`;
    } catch {
      return 'HEAD';
    }
  }
}

function resolvePrevTag(curTag, cliPrev) {
  if (cliPrev) return cliPrev;
  try {
    const tags = git(['tag', '--list', 'v*', '--sort=-version:refname'])
      .split('\n')
      .map(s => s.trim())
      .filter(Boolean);
    const idx = tags.indexOf(curTag);
    if (idx >= 0 && idx + 1 < tags.length) return tags[idx + 1];
    if (idx === -1 && tags.length > 0) return tags[0];
  } catch {}
  return '';
}

function splitBilingual(text) {
  const s = String(text || '').trim();
  const sep = s.includes(' | ') ? ' | ' : (s.includes(' / ') ? ' / ' : '');
  if (!sep) return { zh: s, en: s };
  const idx = s.indexOf(sep);
  const left = s.slice(0, idx).trim();
  const right = s.slice(idx + sep.length).trim();
  if (!left || !right) return { zh: s, en: s };
  const hasCjk = str => /[\u4e00-\u9fff]/.test(str);
  if (hasCjk(left) && !hasCjk(right)) return { zh: left, en: right };
  if (!hasCjk(left) && hasCjk(right)) return { zh: right, en: left };
  return { zh: left, en: right };
}

function classifyCommit(subject) {
  const s = String(subject || '').trim();
  if (!s) return null;
  if (/^Merge (branch|pull request|remote-tracking)/i.test(s)) return null;
  if (/^v?\d+\.\d+\.\d+$/.test(s)) return null;

  const m = s.match(/^([a-zA-Z]+)(?:\(([^)]+)\))?(!)?:\s*(.+)$/);
  if (!m) {
    const { zh, en } = splitBilingual(s);
    return { bucket: 'other', scope: '', zh, en, breaking: false };
  }
  const type = m[1].toLowerCase();
  const scope = (m[2] || '').trim();
  const breaking = !!m[3];
  const { zh, en } = splitBilingual(m[4].trim());

  if (type === 'feat') return { bucket: 'feat', scope, zh, en, breaking };
  if (type === 'fix') return { bucket: 'fix', scope, zh, en, breaking };
  if (type === 'security' || type === 'sec' || type === 'perf') return { bucket: 'secperf', scope, zh, en, breaking };
  if (type === 'chore' || type === 'ci' || type === 'style' || type === 'test') {
    return { bucket: 'chore', scope, zh, en, breaking };
  }
  return { bucket: 'other', scope, zh, en, breaking };
}

function formatLine(item, shortHash, repo, lang) {
  const isZh = lang === 'zh';
  const prefix = item.breaking ? (isZh ? '**[破坏性变更]** ' : '**[Breaking]** ') : '';
  const scope = item.scope ? (isZh ? `**${item.scope}**：` : `**${item.scope}**: `) : '';
  const body = isZh ? item.zh : item.en;
  const ref = repo ? ` ([\`${shortHash}\`](https://github.com/${repo}/commit/${shortHash}))` : ` (\`${shortHash}\`)`;
  return `- ${prefix}${scope}${body}${ref}`;
}

function extractChangelogSection(fileName, tag) {
  const ver = String(tag || '').trim().replace(/^v/i, '');
  if (!ver) return '';
  try {
    const raw = fs.readFileSync(path.join(ROOT, fileName), 'utf8').replace(/\r\n/g, '\n');
    const escaped = ver.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const re = new RegExp(`^## \\[${escaped}\\][^\\n]*\\n([\\s\\S]*?)(?=^## \\[|(?![\\s\\S]))`, 'm');
    const m = raw.match(re);
    return m ? m[1].trim() : '';
  } catch {
    return '';
  }
}

function renderLangBlock({ tag, buckets, repo, lang, changelogBody = '' }) {
  const isZh = lang === 'zh';
  const lines = [];
  lines.push(isZh ? `## Panvo ${tag} 更新说明` : `## Panvo ${tag} Release Notes`);
  lines.push('');
  if (changelogBody) {
    lines.push(changelogBody);
    lines.push('');
  }

  const sections = isZh
    ? [
        ['### ✨ 新功能', buckets.feat],
        ['### 🐛 问题修复', buckets.fix],
        ['### 🔒 安全与性能', buckets.secperf],
        ['### 🔧 优化与改进', buckets.other],
      ]
    : [
        ['### ✨ New Features', buckets.feat],
        ['### 🐛 Bug Fixes', buckets.fix],
        ['### 🔒 Security & Performance', buckets.secperf],
        ['### 🔧 Improvements', buckets.other],
      ];

  if (!changelogBody) {
    let hasMain = false;
    for (const [title, items] of sections) {
      if (!items.length) continue;
      hasMain = true;
      lines.push(title);
      for (const entry of items) lines.push(formatLine(entry.info, entry.shortHash, repo, lang));
      lines.push('');
    }

    if (!hasMain && buckets.chore.length) {
      lines.push(isZh ? '### 🛠️ 工程与维护' : '### 🛠️ Maintenance');
      for (const entry of buckets.chore) lines.push(formatLine(entry.info, entry.shortHash, repo, lang));
      lines.push('');
    } else if (!hasMain) {
      lines.push(isZh ? '- 常规版本发布与打包更新。' : '- Routine release and packaging updates.');
      lines.push('');
    }
  }

  if (isZh) {
    lines.push('### 📦 下载说明');
    lines.push('- **macOS (Apple Silicon)**：`Panvo-*-arm64.dmg`');
    lines.push('- **Windows 64 位 (x64)**：`Panvo-Setup-*-win-x64.exe`（安装版）或 `Panvo-*-win-x64-portable.zip`（便携版）');
    lines.push('- **Windows ARM64**：`Panvo-Setup-*-win-arm64.exe`（安装版）或 `Panvo-*-win-arm64-portable.zip`（便携版）');
    lines.push('- 每个安装包均附带同名 `.sha256` 校验文件，供自动更新与手动验签使用。');
  } else {
    lines.push('### 📦 Downloads');
    lines.push('- **macOS (Apple Silicon)**: `Panvo-*-arm64.dmg`');
    lines.push('- **Windows 64-bit (x64)**: `Panvo-Setup-*-win-x64.exe` (Installer) or `Panvo-*-win-x64-portable.zip` (Portable)');
    lines.push('- **Windows ARM64**: `Panvo-Setup-*-win-arm64.exe` (Installer) or `Panvo-*-win-arm64-portable.zip` (Portable)');
    lines.push('- Each package includes a matching `.sha256` checksum file for auto-updater and manual verification.');
  }
  lines.push('');
  return lines;
}

function generateNotes({ tag, prevTag, repo }) {
  const range = prevTag ? `${prevTag}..HEAD` : 'HEAD';
  let raw = '';
  try {
    raw = git(['log', range, '--no-merges', '--pretty=format:%h%x1f%s%x1e']);
  } catch {
    raw = '';
  }

  const buckets = {
    feat: [],
    fix: [],
    secperf: [],
    other: [],
    chore: [],
  };

  for (const rec of raw.split('\x1e')) {
    const trimmed = rec.trim();
    if (!trimmed) continue;
    const [shortHash, subject] = trimmed.split('\x1f');
    const info = classifyCommit(subject);
    if (!info) continue;
    buckets[info.bucket].push({ info, shortHash });
  }

  const zhChangelog = extractChangelogSection('CHANGELOG.zh-CN.md', tag);
  const enChangelog = extractChangelogSection('CHANGELOG.md', tag);
  const lines = [
    ...renderLangBlock({ tag, buckets, repo, lang: 'zh', changelogBody: zhChangelog }),
    ...renderLangBlock({ tag, buckets, repo, lang: 'en', changelogBody: enChangelog }),
  ];

  if (prevTag && tag && prevTag !== tag) {
    lines.push(`**完整变更对比 / Full Changelog**: [${prevTag}...${tag}](https://github.com/${repo}/compare/${prevTag}...${tag})`);
    lines.push('');
  }

  return lines.join('\n');
}

if (require.main === module) {
  const args = parseArgs(process.argv.slice(2));
  const repo = resolveRepo(args.repo);
  const tag = resolveCurrentTag(args.tag);
  const prevTag = resolvePrevTag(tag, args.prevTag);
  const md = generateNotes({ tag, prevTag, repo });
  if (args.out) {
    const outPath = path.resolve(ROOT, args.out);
    fs.mkdirSync(path.dirname(outPath), { recursive: true });
    fs.writeFileSync(outPath, md, 'utf8');
    console.log(`Release notes generated: ${outPath} (${prevTag || 'initial'} -> ${tag})`);
  } else {
    process.stdout.write(md);
  }
}

module.exports = { splitBilingual, classifyCommit, extractChangelogSection, generateNotes };

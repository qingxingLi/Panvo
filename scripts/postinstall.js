#!/usr/bin/env node
// Applies Panvo's local compatibility patches to electron-chrome-extensions after `npm install`.
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const PATCH_DIR = path.join(ROOT, 'patches', 'electron-chrome-extensions');
const TARGET_DIR = path.join(ROOT, 'node_modules', 'electron-chrome-extensions', 'dist');

const FILES = [
  ['cjs/index.js', 'cjs/index.js'],
  ['chrome-extension-api.preload.js', 'chrome-extension-api.preload.js'],
];

if (!fs.existsSync(TARGET_DIR)) {
  console.log('[postinstall] electron-chrome-extensions not installed, skipping patch.');
  process.exit(0);
}

let applied = 0;
for (const [srcRel, dstRel] of FILES) {
  const src = path.join(PATCH_DIR, srcRel);
  const dst = path.join(TARGET_DIR, dstRel);
  if (!fs.existsSync(src)) continue;
  fs.mkdirSync(path.dirname(dst), { recursive: true });
  fs.copyFileSync(src, dst);
  applied++;
}
console.log(`[postinstall] Applied ${applied} electron-chrome-extensions compatibility patch file(s).`);

#!/usr/bin/env node
'use strict';
/**
 * Generate Windows multi-resolution build/icon.ico from src/app-icon-light.png
 * Zero external npm dependencies. Uses macOS `sips` when available to generate
 * crisp 16/24/32/48/64/128/256 PNG frames; falls back to embedding the source
 * PNG directly in standard Vista+ PNG-in-ICO format on Windows/Linux.
 */
const fs = require('fs');
const path = require('path');
const os = require('os');
const { execFileSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const SRC_PNG = path.join(ROOT, 'src', 'app-icon-light.png');
const OUT_ICO = path.join(ROOT, 'build', 'icon.ico');
const SIZES = [16, 24, 32, 48, 64, 128, 256];

function readPngDims(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 24) return null;
  const sig = buf.subarray(0, 8);
  if (!sig.equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return null;
  return { w: buf.readUInt32BE(16), h: buf.readUInt32BE(20) };
}

function buildIcoBuffer(entries) {
  const count = entries.length;
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0);     // Reserved
  header.writeUInt16LE(1, 2);     // Type: 1 = ICO
  header.writeUInt16LE(count, 4); // Image count

  const dirEntries = [];
  let offset = 6 + count * 16;
  for (const { size, data } of entries) {
    const e = Buffer.alloc(16);
    e.writeUInt8(size >= 256 ? 0 : size, 0); // Width (0 = 256)
    e.writeUInt8(size >= 256 ? 0 : size, 1); // Height (0 = 256)
    e.writeUInt8(0, 2);                      // Color palette
    e.writeUInt8(0, 3);                      // Reserved
    e.writeUInt16LE(1, 4);                   // Color planes
    e.writeUInt16LE(32, 6);                  // Bits per pixel
    e.writeUInt32LE(data.length, 8);         // Image data size
    e.writeUInt32LE(offset, 12);             // Offset in file
    dirEntries.push(e);
    offset += data.length;
  }
  return Buffer.concat([header, ...dirEntries, ...entries.map(x => x.data)]);
}

function tryCrossPlatformResize(srcPng, tmpDir) {
  const srcDims = readPngDims(fs.readFileSync(srcPng));
  const shouldCrop = !!(srcDims && srcDims.w === 1024 && srcDims.h === 1024);
  // 1) Try Python Pillow (common on Windows/Linux CI and dev machines)
  for (const py of (process.platform === 'win32' ? ['python', 'python3'] : ['python3', 'python'])) {
    try {
      const script = [
        'import sys, os; from PIL import Image;',
        'im = Image.open(sys.argv[1]).convert("RGBA");',
        shouldCrop ? 'im = im.crop((100, 100, 100 + 824, 100 + 824));' : '',
        `for sz in ${JSON.stringify(SIZES)}:`,
        '  im.resize((sz, sz), Image.LANCZOS).save(os.path.join(sys.argv[2], f"icon-{sz}.png"))',
      ].filter(Boolean).join('\n');
      execFileSync(py, ['-c', script, srcPng, tmpDir], { stdio: 'ignore' });
      return SIZES.map(sz => ({ size: sz, data: fs.readFileSync(path.join(tmpDir, `icon-${sz}.png`)) }));
    } catch {}
  }
  // 2) Try ImageMagick (`magick` or `convert`)
  for (const bin of ['magick', 'convert']) {
    try {
      let workSrc = srcPng;
      if (shouldCrop) {
        const cropped = path.join(tmpDir, 'cropped.png');
        execFileSync(bin, [srcPng, '-crop', '824x824+100+100', '+repage', cropped], { stdio: 'ignore' });
        workSrc = cropped;
      }
      return SIZES.map(sz => {
        const out = path.join(tmpDir, `icon-${sz}.png`);
        execFileSync(bin, [workSrc, '-resize', `${sz}x${sz}`, out], { stdio: 'ignore' });
        return { size: sz, data: fs.readFileSync(out) };
      });
    } catch {}
  }
  return null;
}

function generateFrames(srcPng) {
  const frames = [];
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'panvo-ico-'));
  try {
    if (process.platform === 'darwin') {
      // macOS app icons carry ~100px transparent margin per Apple's Big Sur+ grid (824x824 visible body).
      // Crop tightly to the visible icon body for Windows so it fills the taskbar slot optically
      // matching native Windows icons (Edge, Outlook, Chrome).
      let workSrc = srcPng;
      const srcDims = readPngDims(fs.readFileSync(srcPng));
      if (srcDims && srcDims.w === 1024 && srcDims.h === 1024) {
        const cropped = path.join(tmpDir, 'cropped.png');
        execFileSync('/usr/bin/sips', ['--cropOffset', '100', '100', '-c', '824', '824', srcPng, '--out', cropped], { stdio: 'ignore' });
        workSrc = cropped;
      }
      for (const sz of SIZES) {
        const out = path.join(tmpDir, `icon-${sz}.png`);
        execFileSync('/usr/bin/sips', ['-z', String(sz), String(sz), workSrc, '--out', out], { stdio: 'ignore' });
        const data = fs.readFileSync(out);
        frames.push({ size: sz, data });
      }
      return frames;
    }
    const xFrames = tryCrossPlatformResize(srcPng, tmpDir);
    if (xFrames && xFrames.length === SIZES.length) return xFrames;
  } catch {
    // Fall through to raw PNG fallback
  } finally {
    try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch {}
  }
  const raw = fs.readFileSync(srcPng);
  const dims = readPngDims(raw);
  if (!dims) throw new Error('Invalid PNG source: ' + srcPng);
  return [{ size: Math.min(256, Math.max(dims.w, dims.h)), data: raw }];
}

function readIcoFrameCount(filePath) {
  try {
    const buf = fs.readFileSync(filePath);
    if (buf.length >= 6 && buf.readUInt16LE(0) === 0 && buf.readUInt16LE(2) === 1) {
      return buf.readUInt16LE(4);
    }
  } catch {}
  return 0;
}

function main() {
  if (!fs.existsSync(SRC_PNG)) {
    throw new Error('Source icon not found: ' + SRC_PNG);
  }
  fs.mkdirSync(path.dirname(OUT_ICO), { recursive: true });
  const force = process.argv.includes('--force');
  const frames = generateFrames(SRC_PNG);
  if (frames.length === 1 && !force && readIcoFrameCount(OUT_ICO) > 1) {
    console.log(`[build:ico] Keeping existing multi-frame ${path.relative(ROOT, OUT_ICO)} (no local crop/resize tool found; pass --force to overwrite)`);
    return;
  }
  const ico = buildIcoBuffer(frames);
  fs.writeFileSync(OUT_ICO, ico);
  console.log(`[build:ico] Generated ${path.relative(ROOT, OUT_ICO)} (${frames.length} sizes: ${frames.map(f => f.size).join(', ')}px, ${(ico.length / 1024).toFixed(1)} KB)`);
}

if (require.main === module) {
  main();
}

module.exports = { buildIcoBuffer, readPngDims };

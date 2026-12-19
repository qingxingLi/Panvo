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

function generateFrames(srcPng) {
  const frames = [];
  if (process.platform === 'darwin') {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'panvo-ico-'));
    try {
      // macOS app icons carry ~10% transparent margin per Apple's Big Sur+ grid (~80% fill).
      // Crop the excess padding for Windows so the icon fills ~94.5% of the canvas and matches
      // native Windows desktop/taskbar icons (Edge, Chrome, etc.) in optical size.
      let workSrc = srcPng;
      const srcDims = readPngDims(fs.readFileSync(srcPng));
      if (srcDims && srcDims.w === 1024 && srcDims.h === 1024) {
        const cropped = path.join(tmpDir, 'cropped.png');
        execFileSync('/usr/bin/sips', ['--cropOffset', '82', '80', '-c', '864', '864', srcPng, '--out', cropped], { stdio: 'ignore' });
        workSrc = cropped;
      }
      for (const sz of SIZES) {
        const out = path.join(tmpDir, `icon-${sz}.png`);
        execFileSync('/usr/bin/sips', ['-z', String(sz), String(sz), workSrc, '--out', out], { stdio: 'ignore' });
        const data = fs.readFileSync(out);
        frames.push({ size: sz, data });
      }
      return frames;
    } catch {
      // Fall through to raw PNG fallback
    } finally {
      try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch {}
    }
  }
  const raw = fs.readFileSync(srcPng);
  const dims = readPngDims(raw);
  if (!dims) throw new Error('Invalid PNG source: ' + srcPng);
  return [{ size: Math.min(256, Math.max(dims.w, dims.h)), data: raw }];
}

function main() {
  if (!fs.existsSync(SRC_PNG)) {
    throw new Error('Source icon not found: ' + SRC_PNG);
  }
  fs.mkdirSync(path.dirname(OUT_ICO), { recursive: true });
  const frames = generateFrames(SRC_PNG);
  const ico = buildIcoBuffer(frames);
  fs.writeFileSync(OUT_ICO, ico);
  console.log(`[build:ico] Generated ${path.relative(ROOT, OUT_ICO)} (${frames.length} sizes: ${frames.map(f => f.size).join(', ')}px, ${(ico.length / 1024).toFixed(1)} KB)`);
}

if (require.main === module) {
  main();
}

module.exports = { buildIcoBuffer, readPngDims };

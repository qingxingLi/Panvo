#!/usr/bin/env node
'use strict';
/**
 * Generate Windows multi-resolution build/icon.ico from src/app-icon-win.png
 * (falling back to src/app-icon-light.png if absent).
 * Zero external npm dependencies. Uses macOS `sips` (or Python Pillow / ImageMagick
 * on Windows/Linux) to generate crisp 16/24/32/48/64/128px 32-bit BGRA DIB frames
 * plus a 256px PNG frame.
 */
const fs = require('fs');
const path = require('path');
const os = require('os');
const zlib = require('zlib');
const { execFileSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const SRC_WIN_PNG = path.join(ROOT, 'src', 'app-icon-win.png');
const SRC_FALLBACK_PNG = path.join(ROOT, 'src', 'app-icon-light.png');
const OUT_ICO = path.join(ROOT, 'build', 'icon.ico');
const SIZES = [16, 24, 32, 48, 64, 128, 256];

function readPngDims(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 24) return null;
  const sig = buf.subarray(0, 8);
  if (!sig.equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return null;
  return { w: buf.readUInt32BE(16), h: buf.readUInt32BE(20) };
}

function paethPredictor(a, b, c) {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  if (pb <= pc) return b;
  return c;
}

/**
 * Decode a non-interlaced 8-bit RGBA/RGB PNG buffer into a bottom-up 32-bit BGRA
 * ICO DIB (BITMAPINFOHEADER + XOR pixel data + 1-bit AND mask).
 * Small Windows ICO frames (< 256px) should use DIB rather than PNG so legacy
 * HICON / LoadImage / taskbar APIs always render them cleanly.
 */
function pngToIcoDib(pngBuf) {
  if (!readPngDims(pngBuf)) return null;
  let offset = 8;
  let width = 0;
  let height = 0;
  let bitDepth = 0;
  let colorType = 0;
  let interlace = 0;
  const idatChunks = [];
  while (offset + 8 <= pngBuf.length) {
    const len = pngBuf.readUInt32BE(offset);
    const type = pngBuf.subarray(offset + 4, offset + 8).toString('ascii');
    const dataStart = offset + 8;
    const dataEnd = dataStart + len;
    if (dataEnd + 4 > pngBuf.length) return null;
    if (type === 'IHDR') {
      width = pngBuf.readUInt32BE(dataStart);
      height = pngBuf.readUInt32BE(dataStart + 4);
      bitDepth = pngBuf[dataStart + 8];
      colorType = pngBuf[dataStart + 9];
      interlace = pngBuf[dataStart + 12];
    } else if (type === 'IDAT') {
      idatChunks.push(pngBuf.subarray(dataStart, dataEnd));
    } else if (type === 'IEND') {
      break;
    }
    offset = dataEnd + 4;
  }
  if (!width || !height || bitDepth !== 8 || interlace !== 0) return null;
  const bpp = colorType === 6 ? 4 : (colorType === 2 ? 3 : 0);
  if (!bpp || !idatChunks.length) return null;

  const inflated = zlib.inflateSync(Buffer.concat(idatChunks));
  const stride = width * bpp;
  if (inflated.length < height * (stride + 1)) return null;

  const raw = Buffer.alloc(height * stride);
  for (let y = 0; y < height; y++) {
    const filter = inflated[y * (stride + 1)];
    const srcRow = y * (stride + 1) + 1;
    const dstRow = y * stride;
    const prevRow = (y - 1) * stride;
    for (let x = 0; x < stride; x++) {
      const val = inflated[srcRow + x];
      const a = x >= bpp ? raw[dstRow + x - bpp] : 0;
      const b = y > 0 ? raw[prevRow + x] : 0;
      const c = (x >= bpp && y > 0) ? raw[prevRow + x - bpp] : 0;
      let out = val;
      if (filter === 1) out = (val + a) & 0xff;
      else if (filter === 2) out = (val + b) & 0xff;
      else if (filter === 3) out = (val + ((a + b) >> 1)) & 0xff;
      else if (filter === 4) out = (val + paethPredictor(a, b, c)) & 0xff;
      raw[dstRow + x] = out;
    }
  }

  const headerSize = 40;
  const xorSize = width * height * 4;
  const andRowBytes = Math.ceil(width / 32) * 4;
  const andSize = andRowBytes * height;
  const dib = Buffer.alloc(headerSize + xorSize + andSize);
  dib.writeUInt32LE(headerSize, 0);   // biSize
  dib.writeInt32LE(width, 4);         // biWidth
  dib.writeInt32LE(height * 2, 8);    // biHeight (XOR + AND)
  dib.writeUInt16LE(1, 12);           // biPlanes
  dib.writeUInt16LE(32, 14);          // biBitCount
  dib.writeUInt32LE(0, 16);           // biCompression (BI_RGB)
  dib.writeUInt32LE(xorSize + andSize, 20); // biSizeImage

  for (let y = 0; y < height; y++) {
    const srcY = height - 1 - y; // bottom-up
    const srcRow = srcY * stride;
    const dstRow = headerSize + y * width * 4;
    const andRow = headerSize + xorSize + y * andRowBytes;
    for (let x = 0; x < width; x++) {
      const sp = srcRow + x * bpp;
      const dp = dstRow + x * 4;
      const r = raw[sp];
      const g = raw[sp + 1];
      const b = raw[sp + 2];
      const a = bpp === 4 ? raw[sp + 3] : 255;
      dib[dp] = b;
      dib[dp + 1] = g;
      dib[dp + 2] = r;
      dib[dp + 3] = a;
      if (a === 0) {
        dib[andRow + (x >> 3)] |= (0x80 >> (x & 7));
      }
    }
  }
  return dib;
}

function buildIcoBuffer(entries) {
  const encoded = entries.map(({ size, data }) => {
    if (size < 256) {
      const dib = pngToIcoDib(data);
      if (dib) return { size, data: dib };
    }
    return { size, data };
  });
  const count = encoded.length;
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0);     // Reserved
  header.writeUInt16LE(1, 2);     // Type: 1 = ICO
  header.writeUInt16LE(count, 4); // Image count

  const dirEntries = [];
  let offset = 6 + count * 16;
  for (const { size, data } of encoded) {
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
  return Buffer.concat([header, ...dirEntries, ...encoded.map(x => x.data)]);
}

function tryCrossPlatformResize(srcPng, tmpDir, cropBigSur = false) {
  const srcDims = readPngDims(fs.readFileSync(srcPng));
  const shouldCrop = !!(cropBigSur && srcDims && srcDims.w === 1024 && srcDims.h === 1024);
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
        execFileSync(bin, [workSrc, '-resize', `${sz}x${sz}`, `PNG32:${out}`], { stdio: 'ignore' });
        return { size: sz, data: fs.readFileSync(out) };
      });
    } catch {}
  }
  return null;
}

function generateFrames(srcPng, { cropBigSur = false } = {}) {
  const frames = [];
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'panvo-ico-'));
  try {
    if (process.platform === 'darwin') {
      // Only crop the ~100px Apple Big Sur margin when falling back to macOS app-icon-light.png.
      // Dedicated src/app-icon-win.png is already framed for Windows full-bleed transparency.
      let workSrc = srcPng;
      const srcDims = readPngDims(fs.readFileSync(srcPng));
      if (cropBigSur && srcDims && srcDims.w === 1024 && srcDims.h === 1024) {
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
    const xFrames = tryCrossPlatformResize(srcPng, tmpDir, cropBigSur);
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
  const useDedicatedWin = fs.existsSync(SRC_WIN_PNG);
  const srcPng = useDedicatedWin ? SRC_WIN_PNG : SRC_FALLBACK_PNG;
  if (!fs.existsSync(srcPng)) {
    throw new Error('Source icon not found: ' + srcPng);
  }
  fs.mkdirSync(path.dirname(OUT_ICO), { recursive: true });
  const force = process.argv.includes('--force');
  const frames = generateFrames(srcPng, { cropBigSur: !useDedicatedWin });
  if (frames.length === 1 && !force && readIcoFrameCount(OUT_ICO) > 1) {
    console.log(`[build:ico] Keeping existing multi-frame ${path.relative(ROOT, OUT_ICO)} (no local crop/resize tool found; pass --force to overwrite)`);
    return;
  }
  const ico = buildIcoBuffer(frames);
  fs.writeFileSync(OUT_ICO, ico);
  console.log(`[build:ico] Generated ${path.relative(ROOT, OUT_ICO)} from ${path.relative(ROOT, srcPng)} (${frames.length} sizes: ${frames.map(f => f.size).join(', ')}px, ${(ico.length / 1024).toFixed(1)} KB)`);
}

if (require.main === module) {
  main();
}

module.exports = { buildIcoBuffer, readPngDims };

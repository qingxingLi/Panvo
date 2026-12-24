#!/usr/bin/env node
'use strict';

const zlib = require('zlib');

const PNG_SIG = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

// Precompute CRC32 table for PNG chunk encoding
const CRC_TABLE = new Uint32Array(256);
for (let n = 0; n < 256; n++) {
  let c = n;
  for (let k = 0; k < 8; k++) {
    c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
  }
  CRC_TABLE[n] = c >>> 0;
}

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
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

function decodePng(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 33 || !buf.subarray(0, 8).equals(PNG_SIG)) {
    throw new Error('Invalid PNG signature');
  }
  let pos = 8;
  let width = 0;
  let height = 0;
  let bitDepth = 0;
  let colorType = 0;
  const idatChunks = [];

  while (pos + 8 <= buf.length) {
    const len = buf.readUInt32BE(pos);
    const type = buf.subarray(pos + 4, pos + 8).toString('ascii');
    const dataStart = pos + 8;
    const dataEnd = dataStart + len;
    if (dataEnd + 4 > buf.length) break;

    if (type === 'IHDR') {
      width = buf.readUInt32BE(dataStart);
      height = buf.readUInt32BE(dataStart + 4);
      bitDepth = buf[dataStart + 8];
      colorType = buf[dataStart + 9];
    } else if (type === 'IDAT') {
      idatChunks.push(buf.subarray(dataStart, dataEnd));
    } else if (type === 'IEND') {
      break;
    }
    pos = dataEnd + 4;
  }

  if (!width || !height) throw new Error('Missing PNG IHDR');
  if (bitDepth !== 8) throw new Error(`Unsupported PNG bitDepth: ${bitDepth}`);
  if (colorType !== 2 && colorType !== 6) {
    throw new Error(`Unsupported PNG colorType: ${colorType} (expected 2 RGB or 6 RGBA)`);
  }

  const bpp = colorType === 6 ? 4 : 3;
  const stride = width * bpp;
  const raw = zlib.inflateSync(Buffer.concat(idatChunks));
  const expectedLen = height * (stride + 1);
  if (raw.length < expectedLen) {
    throw new Error(`Truncated PNG IDAT: got ${raw.length}, expected ${expectedLen}`);
  }

  const recon = new Uint8Array(height * stride);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)];
    const rowIn = y * (stride + 1) + 1;
    const rowOut = y * stride;
    const prevOut = (y - 1) * stride;

    for (let i = 0; i < stride; i++) {
      const x = raw[rowIn + i];
      const a = i >= bpp ? recon[rowOut + i - bpp] : 0;
      const b = y > 0 ? recon[prevOut + i] : 0;
      const c = (y > 0 && i >= bpp) ? recon[prevOut + i - bpp] : 0;

      let v;
      if (filter === 0) v = x;
      else if (filter === 1) v = (x + a) & 0xff;
      else if (filter === 2) v = (x + b) & 0xff;
      else if (filter === 3) v = (x + ((a + b) >> 1)) & 0xff;
      else if (filter === 4) v = (x + paethPredictor(a, b, c)) & 0xff;
      else throw new Error(`Unsupported PNG filter: ${filter}`);

      recon[rowOut + i] = v;
    }
  }

  if (colorType === 6) {
    return { width, height, data: recon };
  }

  const rgba = new Uint8Array(width * height * 4);
  for (let i = 0, j = 0; i < recon.length; i += 3, j += 4) {
    rgba[j] = recon[i];
    rgba[j + 1] = recon[i + 1];
    rgba[j + 2] = recon[i + 2];
    rgba[j + 3] = 255;
  }
  return { width, height, data: rgba };
}

function makeChunk(type, data) {
  const typeBuf = Buffer.from(type, 'ascii');
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(data.length, 0);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
}

function encodePng({ width, height, data }) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const stride = width * 4;
  const raw = Buffer.alloc(height * (stride + 1));
  for (let y = 0; y < height; y++) {
    raw[y * (stride + 1)] = 0; // filter None
    Buffer.from(data.buffer, data.byteOffset + y * stride, stride).copy(raw, y * (stride + 1) + 1);
  }
  const compressed = zlib.deflateSync(raw, { level: 6 });

  return Buffer.concat([
    PNG_SIG,
    makeChunk('IHDR', ihdr),
    makeChunk('IDAT', compressed),
    makeChunk('IEND', Buffer.alloc(0)),
  ]);
}

function diffPngBuffers(bufA, bufB, opts = {}) {
  const channelThreshold = Number.isFinite(opts.channelThreshold) ? opts.channelThreshold : 12;
  const maxAllowedRatio = Number.isFinite(opts.maxAllowedRatio) ? opts.maxAllowedRatio : 0.015;

  const imgA = decodePng(bufA);
  const imgB = decodePng(bufB);

  if (imgA.width !== imgB.width || imgA.height !== imgB.height) {
    return {
      width: imgB.width,
      height: imgB.height,
      totalPixels: imgB.width * imgB.height,
      diffPixels: imgB.width * imgB.height,
      diffRatio: 1,
      maxAllowedRatio,
      passed: false,
      diffPngBuffer: null,
      reason: `size-mismatch (${imgA.width}x${imgA.height} vs ${imgB.width}x${imgB.height})`,
    };
  }

  const { width, height } = imgA;
  const totalPixels = width * height;
  const diffData = new Uint8Array(totalPixels * 4);
  let diffPixels = 0;

  for (let i = 0; i < totalPixels; i++) {
    const p = i * 4;
    const dr = Math.abs(imgA.data[p] - imgB.data[p]);
    const dg = Math.abs(imgA.data[p + 1] - imgB.data[p + 1]);
    const db = Math.abs(imgA.data[p + 2] - imgB.data[p + 2]);
    const da = Math.abs(imgA.data[p + 3] - imgB.data[p + 3]);

    if (dr > channelThreshold || dg > channelThreshold || db > channelThreshold || da > channelThreshold) {
      diffPixels++;
      diffData[p] = 255;
      diffData[p + 1] = 0;
      diffData[p + 2] = 127;
      diffData[p + 3] = 255;
    } else {
      const lum = Math.round((imgB.data[p] * 0.299 + imgB.data[p + 1] * 0.587 + imgB.data[p + 2] * 0.114) * 0.45);
      diffData[p] = lum;
      diffData[p + 1] = lum;
      diffData[p + 2] = lum;
      diffData[p + 3] = 255;
    }
  }

  const diffRatio = totalPixels ? diffPixels / totalPixels : 0;
  return {
    width,
    height,
    totalPixels,
    diffPixels,
    diffRatio,
    maxAllowedRatio,
    passed: diffRatio <= maxAllowedRatio,
    diffPngBuffer: encodePng({ width, height, data: diffData }),
    reason: diffRatio <= maxAllowedRatio ? 'ok' : 'threshold-exceeded',
  };
}

/**
 * Detect whether a captured window image has rounded bottom corners (vs square 0px corners).
 * Works for transparent captures (alpha < 128 at outer corner) and composited captures
 * (outer corner pixel significantly differs from interior corner pixel at radius offset).
 */
function inspectBottomCorners(pngBuf, opts = {}) {
  const img = decodePng(pngBuf);
  const radius = Number.isFinite(opts.radius) ? opts.radius : 14;
  const colorDeltaThreshold = Number.isFinite(opts.colorDeltaThreshold) ? opts.colorDeltaThreshold : 24;

  const pxAt = (x, y) => {
    const cx = Math.max(0, Math.min(img.width - 1, x));
    const cy = Math.max(0, Math.min(img.height - 1, y));
    const p = (cy * img.width + cx) * 4;
    return [img.data[p], img.data[p + 1], img.data[p + 2], img.data[p + 3]];
  };

  const checkCorner = (outerX, outerY, innerX, innerY) => {
    const outer = pxAt(outerX, outerY);
    const inner = pxAt(innerX, innerY);
    const alphaCut = outer[3] < 128 && inner[3] >= 200;
    const delta = Math.abs(outer[0] - inner[0]) + Math.abs(outer[1] - inner[1]) + Math.abs(outer[2] - inner[2]);
    const colorCut = delta >= colorDeltaThreshold;
    return {
      rounded: alphaCut || colorCut,
      alphaCut,
      colorDelta: delta,
      outer,
      inner,
    };
  };

  const bl = checkCorner(1, img.height - 2, Math.min(radius, img.width - 1), Math.max(0, img.height - 1 - radius));
  const br = checkCorner(
    img.width - 2,
    img.height - 2,
    Math.max(0, img.width - 1 - radius),
    Math.max(0, img.height - 1 - radius)
  );

  return {
    width: img.width,
    height: img.height,
    bottomLeftRounded: bl.rounded,
    bottomRightRounded: br.rounded,
    bothRounded: bl.rounded && br.rounded,
    details: { bl, br },
  };
}

module.exports = {
  decodePng,
  encodePng,
  diffPngBuffers,
  inspectBottomCorners,
};

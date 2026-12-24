'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { encodePng, decodePng, diffPngBuffers, inspectBottomCorners } = require('../scripts/pixel-diff');

function makeSolidImage(width, height, rgba) {
  const data = new Uint8Array(width * height * 4);
  for (let i = 0; i < width * height; i++) {
    data[i * 4] = rgba[0];
    data[i * 4 + 1] = rgba[1];
    data[i * 4 + 2] = rgba[2];
    data[i * 4 + 3] = rgba[3];
  }
  return { width, height, data };
}

test('pixel-diff: encodePng -> decodePng round-trip preserves dimensions and pixels', () => {
  const img = makeSolidImage(32, 24, [12, 128, 240, 255]);
  const buf = encodePng(img);
  const decoded = decodePng(buf);
  assert.equal(decoded.width, 32);
  assert.equal(decoded.height, 24);
  assert.deepEqual([...decoded.data.subarray(0, 4)], [12, 128, 240, 255]);
});

test('pixel-diff: identical PNGs produce 0 diff pixels and pass', () => {
  const bufA = encodePng(makeSolidImage(40, 40, [255, 255, 255, 255]));
  const bufB = encodePng(makeSolidImage(40, 40, [255, 255, 255, 255]));
  const res = diffPngBuffers(bufA, bufB);
  assert.equal(res.passed, true);
  assert.equal(res.diffPixels, 0);
  assert.equal(res.diffRatio, 0);
  assert.ok(Buffer.isBuffer(res.diffPngBuffer));
});

test('pixel-diff: modified region triggers failure and outputs valid diff PNG', () => {
  const imgA = makeSolidImage(40, 40, [240, 240, 240, 255]);
  const imgB = makeSolidImage(40, 40, [240, 240, 240, 255]);
  // Paint a 10x10 red square (100 / 1600 = 6.25% > 1.5%)
  for (let y = 5; y < 15; y++) {
    for (let x = 5; x < 15; x++) {
      const p = (y * 40 + x) * 4;
      imgB.data[p] = 255;
      imgB.data[p + 1] = 0;
      imgB.data[p + 2] = 0;
    }
  }
  const res = diffPngBuffers(encodePng(imgA), encodePng(imgB), { maxAllowedRatio: 0.015 });
  assert.equal(res.passed, false);
  assert.equal(res.diffPixels, 100);
  assert.equal(res.reason, 'threshold-exceeded');
  const diffImg = decodePng(res.diffPngBuffer);
  assert.equal(diffImg.width, 40);
  assert.equal(diffImg.height, 40);
});

test('pixel-diff: inspectBottomCorners distinguishes rounded 14px corners from square corners', () => {
  // Square window: opaque white all the way to (1, h-2) and (w-2, h-2)
  const squareBuf = encodePng(makeSolidImage(80, 80, [250, 250, 250, 255]));
  const sqRes = inspectBottomCorners(squareBuf, { radius: 14 });
  assert.equal(sqRes.bothRounded, false);

  // Rounded window: bottom corners clipped to transparent outside 14px radius
  const rounded = makeSolidImage(80, 80, [250, 250, 250, 255]);
  const r = 14;
  for (let y = 80 - r; y < 80; y++) {
    for (let x = 0; x < 80; x++) {
      const dxL = r - x;
      const dxR = x - (79 - r);
      const dy = y - (79 - r);
      if ((x < r && dxL * dxL + dy * dy > r * r) || (x > 79 - r && dxR * dxR + dy * dy > r * r)) {
        const p = (y * 80 + x) * 4;
        rounded.data[p + 3] = 0;
      }
    }
  }
  const rdRes = inspectBottomCorners(encodePng(rounded), { radius: 14 });
  assert.equal(rdRes.bottomLeftRounded, true);
  assert.equal(rdRes.bottomRightRounded, true);
  assert.equal(rdRes.bothRounded, true);
});

'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const {
  CWS_ID_RE,
  EXT_STORE_CATEGORIES,
  CURATED_CWS_CATALOG,
  extractCwsExtensionId,
  buildCwsCrxDownloadUrl,
  stripCrxHeader,
  getSidePanelPathFromManifest,
} = require('../src/main/cws-crx');

test('cws-crx: extractCwsExtensionId parses bare IDs and Chrome Web Store URLs', () => {
  const sampleId = 'jnakhhjmpmoohbjgfccbccfoifnmbdjd';
  const HTTPS = 'https' + '://';
  assert.equal(extractCwsExtensionId(sampleId), sampleId);
  assert.equal(extractCwsExtensionId(sampleId.toUpperCase()), sampleId);
  assert.equal(
    extractCwsExtensionId(HTTPS + ['chromewebstore', 'google', 'com'].join('.') + '/detail/sample-ext/' + sampleId + '?hl=zh-CN'),
    sampleId
  );
  assert.equal(
    extractCwsExtensionId(HTTPS + ['chrome', 'google', 'com'].join('.') + '/webstore/detail/' + sampleId),
    sampleId
  );
  assert.equal(extractCwsExtensionId('not-a-valid-id'), '');
  assert.equal(extractCwsExtensionId(HTTPS + ['example', 'com'].join('.') + '/detail/' + sampleId), '');
});

test('cws-crx: buildCwsCrxDownloadUrl & stripCrxHeader handle CRX3, CRX2, raw ZIP, and invalid inputs', () => {
  const sampleId = 'ddkjiahejlhfcafbddmgiahcphecmpfh';
  const url = buildCwsCrxDownloadUrl(sampleId, '136.0.7103.48');
  assert.ok(url.includes('prodversion=136.0.7103.48'));
  assert.ok(url.includes('acceptformat=crx2,crx3'));
  assert.ok(url.includes(sampleId));

  const fakeZip = Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x14, 0x00, 0x00, 0x00]);
  assert.deepEqual(stripCrxHeader(fakeZip), fakeZip);

  // Build synthetic CRX3: "Cr24" + version(3) + headerLen(8) + 8-byte header + ZIP
  const crx3Header = Buffer.alloc(12 + 8);
  crx3Header.write('Cr24', 0, 'ascii');
  crx3Header.writeUInt32LE(3, 4);
  crx3Header.writeUInt32LE(8, 8);
  const crx3 = Buffer.concat([crx3Header, fakeZip]);
  assert.deepEqual(stripCrxHeader(crx3), fakeZip);

  // Build synthetic CRX2: "Cr24" + version(2) + pubLen(4) + sigLen(4) + 8 bytes + ZIP
  const crx2Header = Buffer.alloc(16 + 8);
  crx2Header.write('Cr24', 0, 'ascii');
  crx2Header.writeUInt32LE(2, 4);
  crx2Header.writeUInt32LE(4, 8);
  crx2Header.writeUInt32LE(4, 12);
  const crx2 = Buffer.concat([crx2Header, fakeZip]);
  assert.deepEqual(stripCrxHeader(crx2), fakeZip);

  assert.throws(() => stripCrxHeader(Buffer.from('not-a-crx-or-zip')), /无效/);
});

test('cws-crx: curated catalog & categories integrity and sidePanel manifest extraction', () => {
  const catIds = new Set(EXT_STORE_CATEGORIES.map((c) => c.id));
  assert.ok(catIds.has('all') && catIds.has('featured') && catIds.has('ai') && catIds.has('translate'));
  assert.ok(CURATED_CWS_CATALOG.length >= 8);
  for (const item of CURATED_CWS_CATALOG) {
    assert.ok(CWS_ID_RE.test(item.cwsId), `Invalid CWS ID for ${item.id}`);
    assert.equal(item.source, 'chrome-web-store');
    assert.ok(catIds.has(item.category), `Unknown category ${item.category} for ${item.id}`);
    assert.ok(item.name && item.desc);
  }
  assert.equal(getSidePanelPathFromManifest({ side_panel: { default_path: '/panel/index.html' } }), 'panel/index.html');
  assert.equal(getSidePanelPathFromManifest({}), '');
});

test('mv3-compat-preload.js: generic MV3 shims, zero Muse-private coupling, and host wiring', () => {
  const preloadSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'mv3-compat-preload.js'), 'utf8');
  const mainSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'main.js'), 'utf8');
  const rendererPreloadSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'preload.js'), 'utf8');
  const ipcExtSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'main', 'ipc-extensions.js'), 'utf8');

  assert.ok(!/muse\.ai|muse\.pairing|hatch\/extension-pairing/i.test(preloadSrc), 'mv3-compat-preload.js must stay 100% generic with no Muse-private endpoints');
  for (const api of ['sidePanel', 'tabGroups', 'debugger', 'contextMenus', 'declarativeNetRequest', 'commands', 'management', 'permissions', 'webNavigation']) {
    assert.ok(preloadSrc.includes(`'${api}'`), `mv3-compat-preload.js must provide ${api} shim`);
  }
  assert.ok(mainSrc.includes("type: 'service-worker', filePath: mv3CompatPreload"), 'main.js must register mv3-compat-preload.js for service-worker');
  assert.ok(mainSrc.includes("type: 'frame', filePath: mv3CompatPreload"), 'main.js must register mv3-compat-preload.js for frame');
  assert.ok(rendererPreloadSrc.includes("ipcRenderer.invoke('ext:install-cws'"), 'preload.js must expose installCwsExt');
  assert.ok(rendererPreloadSrc.includes("ipcRenderer.invoke('ext:open-side-panel'"), 'preload.js must expose openExtSidePanel');
  assert.ok(ipcExtSrc.includes("ipcMain.handle('ext:install-cws'"), 'ipc-extensions.js must handle ext:install-cws');
  assert.ok(ipcExtSrc.includes("ipcMain.handle('ext:open-side-panel'"), 'ipc-extensions.js must handle ext:open-side-panel');
});

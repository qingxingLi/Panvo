'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');

const {
  normalizeSiteHost,
  normalizeSiteList,
  normalizeShortcutString,
  normalizeCommandsOverrides,
  resolveExtCommands,
  normalizeExtPolicy,
  siteMatchesList,
  isExtActiveOnSite,
  isExtPinnedOnSite,
  migrateLegacyPinState,
  isDisabledExtPath,
} = require('../src/main/ext-policy');
const { CURATED_CWS_CATALOG } = require('../src/main/cws-crx');

test('ext-policy: normalizeSiteHost & normalizeSiteList', () => {
  assert.equal(normalizeSiteHost('https://www.GitHub.com/owner/repo'), 'github.com');
  assert.equal(normalizeSiteHost('www.youtube.com'), 'youtube.com');
  assert.equal(normalizeSiteHost('sub.example.org:8443/path'), 'sub.example.org');
  assert.equal(normalizeSiteHost('  '), '');
  assert.deepEqual(
    normalizeSiteList(['https://www.github.com/a', 'GITHUB.COM', 'docs.google.com', '']),
    ['github.com', 'docs.google.com'],
  );
});

test('ext-policy: normalizeShortcutString', () => {
  assert.equal(normalizeShortcutString('cmd+shift+m'), 'CommandOrControl+Shift+M');
  assert.equal(normalizeShortcutString('Ctrl+Alt+K'), 'CommandOrControl+Alt+K');
  assert.equal(normalizeShortcutString('Option+Shift+S'), 'Alt+Shift+S');
  assert.equal(normalizeShortcutString('MacCtrl+Shift+P'), 'Control+Shift+P');
  assert.equal(normalizeShortcutString('Alt+Period'), 'Alt+.');
  assert.equal(normalizeShortcutString('F8'), 'F8');
  assert.equal(normalizeShortcutString(''), '');
});

test('ext-policy: normalizeCommandsOverrides & resolveExtCommands', () => {
  const overrides = normalizeCommandsOverrides({
    toggle_translate: { shortcut: 'Option+A', scope: 'global' },
    open_sidebar: { shortcut: '', scope: 'in_app' },
    '': { shortcut: 'Alt+X' },
  });
  assert.deepEqual(overrides, {
    toggle_translate: { shortcut: 'Alt+A', scope: 'global' },
    open_sidebar: { shortcut: '', scope: 'in_app' },
  });

  const manifestCommands = [
    { name: '_execute_action', description: '激活该扩展程序', suggestedKey: '' },
    { name: 'open_sidebar', description: '打开侧边栏', suggestedKey: 'Alt+S' },
    { name: 'toggle_translate', description: '翻译网页/显示原文', suggestedKey: 'Alt+A' },
  ];
  const pol = normalizeExtPolicy({
    shortcut: 'Cmd+Shift+E',
    shortcutScope: 'in_app',
    commands: {
      open_sidebar: { shortcut: '', scope: 'in_app' },
      toggle_translate: { shortcut: 'Alt+Shift+T', scope: 'global' },
    },
  });
  const resolved = resolveExtCommands(manifestCommands, pol);
  assert.equal(resolved.length, 3);
  assert.equal(resolved[0].name, '_execute_action');
  assert.equal(resolved[0].isAction, true);
  assert.equal(resolved[0].shortcut, 'CommandOrControl+Shift+E');
  assert.equal(resolved[0].scope, 'in_app');

  assert.equal(resolved[1].name, 'open_sidebar');
  assert.equal(resolved[1].suggestedKey, 'Alt+S');
  assert.equal(resolved[1].shortcut, '');

  assert.equal(resolved[2].name, 'toggle_translate');
  assert.equal(resolved[2].shortcut, 'Alt+Shift+T');
  assert.equal(resolved[2].scope, 'global');

  const defaultResolved = resolveExtCommands(manifestCommands, normalizeExtPolicy({}));
  assert.equal(defaultResolved[1].shortcut, 'Alt+S');
  assert.equal(defaultResolved[2].shortcut, 'Alt+A');
});

test('ext-policy: siteMatchesList matches exact host and subdomains', () => {
  assert.equal(siteMatchesList('github.com', ['github.com']), true);
  assert.equal(siteMatchesList('gist.github.com', ['github.com']), true);
  assert.equal(siteMatchesList('www.github.com', ['github.com']), true);
  assert.equal(siteMatchesList('notgithub.com', ['github.com']), false);
  assert.equal(siteMatchesList('google.com', []), false);
});

test('ext-policy: isExtActiveOnSite enforces enabled & permMode & allowIncognito', () => {
  const globalPol = normalizeExtPolicy({ enabled: true, permMode: 'all' });
  assert.equal(isExtActiveOnSite(globalPol, 'google.com'), true);
  assert.equal(isExtActiveOnSite(globalPol, ''), true);
  assert.equal(isExtActiveOnSite(globalPol, 'google.com', { incognito: true }), false);

  const incogPol = normalizeExtPolicy({ enabled: true, permMode: 'all', allowIncognito: true });
  assert.equal(isExtActiveOnSite(incogPol, 'google.com', { incognito: true }), true);

  const disabledPol = normalizeExtPolicy({ enabled: false, permMode: 'all' });
  assert.equal(isExtActiveOnSite(disabledPol, 'google.com'), false);

  const sitePol = normalizeExtPolicy({ enabled: true, permMode: 'sites', permSites: ['github.com'] });
  assert.equal(isExtActiveOnSite(sitePol, 'github.com'), true);
  assert.equal(isExtActiveOnSite(sitePol, 'api.github.com'), true);
  assert.equal(isExtActiveOnSite(sitePol, 'google.com'), false);
});

test('ext-policy: isExtPinnedOnSite enforces activeOnSite + pinMode + allowIncognito', () => {
  const gPin = normalizeExtPolicy({ enabled: true, permMode: 'all', pinMode: 'global' });
  assert.equal(isExtPinnedOnSite(gPin, 'google.com'), true);
  assert.equal(isExtPinnedOnSite(gPin, 'github.com'), true);
  assert.equal(isExtPinnedOnSite(gPin, 'google.com', { incognito: true }), false);

  const gPinIncog = normalizeExtPolicy({ enabled: true, permMode: 'all', pinMode: 'global', allowIncognito: true });
  assert.equal(isExtPinnedOnSite(gPinIncog, 'google.com', { incognito: true }), true);

  const sitePermGlobalPin = normalizeExtPolicy({
    enabled: true,
    permMode: 'sites',
    permSites: ['github.com'],
    pinMode: 'global',
  });
  assert.equal(isExtPinnedOnSite(sitePermGlobalPin, 'github.com'), true);
  assert.equal(isExtPinnedOnSite(sitePermGlobalPin, 'google.com'), false);

  const sitePin = normalizeExtPolicy({
    enabled: true,
    permMode: 'all',
    pinMode: 'sites',
    pinSites: ['youtube.com'],
  });
  assert.equal(isExtPinnedOnSite(sitePin, 'youtube.com'), true);
  assert.equal(isExtPinnedOnSite(sitePin, 'github.com'), false);

  const nonePin = normalizeExtPolicy({ enabled: true, permMode: 'all', pinMode: 'none' });
  assert.equal(isExtPinnedOnSite(nonePin, 'github.com'), false);
});

test('ext-policy: migrateLegacyPinState migrates global and per-site pins', () => {
  const legacyStore1 = {
    pinnedExtensions: ['ext-a'],
    settings: { extPinGlobalDefault: true },
    sitePrefs: {},
  };
  assert.deepEqual(migrateLegacyPinState(legacyStore1, 'ext-a'), { pinMode: 'global', pinSites: [] });

  const legacyStore2 = {
    pinnedExtensions: [],
    settings: { extPinGlobalDefault: false },
    sitePrefs: {
      'github.com': { pinnedExtensions: ['ext-b'] },
      'youtube.com': { pinnedExtensions: ['ext-b', 'ext-c'] },
    },
  };
  assert.deepEqual(migrateLegacyPinState(legacyStore2, 'ext-b'), {
    pinMode: 'sites',
    pinSites: ['github.com', 'youtube.com'],
  });
});

test('ext-policy: isDisabledExtPath detects disabled extension directory', () => {
  const targetDir = path.resolve('/tmp/panvo-test-ext');
  const store = {
    extPolicies: {
      ext1: { enabled: false, path: targetDir },
      ext2: { enabled: true, path: '/tmp/panvo-test-ext-2' },
    },
  };
  assert.equal(isDisabledExtPath(store, targetDir), true);
  assert.equal(isDisabledExtPath(store, '/tmp/panvo-test-ext-2'), false);
});

test('cws-crx: curated catalog includes verified MV3 extensions and excludes delisted HTTP-204 IDs', () => {
  const ids = new Set(CURATED_CWS_CATALOG.map(x => x.cwsId));
  assert.equal(ids.has('nffaoalbilbmmfgbnbgppjihopabppdk'), true); // Video Speed Controller
  assert.equal(ids.has('imbddededgmcgfhfpcjmijokokekbkal'), true); // Nanobrowser
  assert.equal(ids.has('onepmapfbjohnegdmfhndpefjkppbjkm'), false); // SuperCopy (CWS 204)
  assert.equal(ids.has('gbmdgpbipfallnflgajpaliibnhdgobh'), false); // JSON Viewer (CWS 204)
});

test('cws-crx: getSidePanelPathFromManifest detects dynamic sidePanel entry on disk', () => {
  const fs = require('fs');
  const os = require('os');
  const { getSidePanelPathFromManifest } = require('../src/main/cws-crx');
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'panvo-dyn-sp-'));
  try {
    fs.writeFileSync(path.join(tmpDir, 'sidepanel.html'), '<html></html>');
    const dynManifest = { manifest_version: 3, permissions: ['sidePanel', 'tabs'] };
    assert.equal(getSidePanelPathFromManifest(dynManifest), '');
    assert.equal(getSidePanelPathFromManifest(dynManifest, tmpDir), 'sidepanel.html');
    assert.equal(getSidePanelPathFromManifest({ permissions: ['tabs'] }, tmpDir), '');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('muse-assistant: normalizeMuseConfig preserves extensionId and profileId', () => {
  const Module = require('module');
  const origLoad = Module._load;
  Module._load = function (request, parent, isMain) {
    if (request === 'electron') {
      return { ipcMain: { handle() {} }, session: { fromPartition: () => ({}) } };
    }
    return origLoad.call(this, request, parent, isMain);
  };
  try {
    delete require.cache[require.resolve('../src/main/muse-assistant')];
    const { normalizeMuseConfig } = require('../src/main/muse-assistant');
    const def = normalizeMuseConfig({});
    assert.equal(def.extensionId, '');
    assert.equal(def.profileId, '');
    assert.equal(def.configured, false);

    const custom = normalizeMuseConfig({
      configured: true,
      extensionId: '  abcdef123456  ',
      profileId: ' ai_ext_abcdef123456 ',
      useIsolatedContainer: true,
    });
    assert.equal(custom.configured, true);
    assert.equal(custom.extensionId, 'abcdef123456');
    assert.equal(custom.profileId, 'ai_ext_abcdef123456');
    assert.equal(custom.useIsolatedContainer, true);
  } finally {
    Module._load = origLoad;
  }
});

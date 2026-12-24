'use strict';
const path = require('path');
const fs = require('fs');

function normalizeSiteHost(raw) {
  let s = String(raw || '').trim().toLowerCase();
  if (!s) return '';
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(s)) {
    try { s = new URL(s).hostname.toLowerCase(); } catch {}
  } else {
    s = s.split(/[/?#]/)[0].replace(/:\d+$/, '');
  }
  s = s.replace(/^www\./, '').replace(/^\.+|\.+$/g, '');
  if (!s || /[^a-z0-9.-]/.test(s)) return '';
  return s;
}

function normalizeSiteList(list) {
  if (!Array.isArray(list)) return [];
  const out = [];
  const seen = new Set();
  for (const item of list) {
    const h = normalizeSiteHost(item);
    if (h && !seen.has(h)) {
      seen.add(h);
      out.push(h);
    }
  }
  return out;
}

const ACTION_CMD_NAMES = new Set(['_execute_action', '_execute_browser_action', '_execute_page_action']);

function normalizeShortcutString(raw) {
  const s = String(raw || '').trim();
  if (!s) return '';
  if (/[^\x20-\x7E]/.test(s)) return '';
  const parts = s.split('+').map(p => p.trim()).filter(Boolean);
  if (!parts.length) return '';
  const mods = [];
  let key = '';
  const modSet = new Set();
  const keyAliases = { period: '.', comma: ',', space: 'Space', up: 'Up', down: 'Down', left: 'Left', right: 'Right', home: 'Home', end: 'End', pageup: 'PageUp', pagedown: 'PageDown', insert: 'Insert', delete: 'Delete' };
  for (const p of parts) {
    const low = p.toLowerCase();
    if (low === 'cmdorctrl' || low === 'commandorcontrol' || low === 'cmd' || low === 'command' || low === 'meta' || low === 'super' || low === 'ctrl') {
      if (!modSet.has('CommandOrControl')) { modSet.add('CommandOrControl'); mods.push('CommandOrControl'); }
    } else if (low === 'macctrl' || low === 'control') {
      if (!modSet.has('Control')) { modSet.add('Control'); mods.push('Control'); }
    } else if (low === 'alt' || low === 'option') {
      if (!modSet.has('Alt')) { modSet.add('Alt'); mods.push('Alt'); }
    } else if (low === 'shift') {
      if (!modSet.has('Shift')) { modSet.add('Shift'); mods.push('Shift'); }
    } else if (keyAliases[low]) {
      key = keyAliases[low];
    } else if (/^f([1-9]|1[0-2])$/i.test(low)) {
      key = low.toUpperCase();
    } else {
      key = p.length === 1 ? p.toUpperCase() : p;
    }
  }
  const isFnKey = /^F([1-9]|1[0-2])$/.test(key);
  if (!key || (!mods.length && !isFnKey)) return '';
  return [...mods, key].join('+');
}

function normalizeCommandsOverrides(raw) {
  const out = {};
  if (!raw || typeof raw !== 'object') return out;
  for (const [cmdName, val] of Object.entries(raw)) {
    const name = String(cmdName || '').trim();
    if (!name || !val || typeof val !== 'object') continue;
    const entry = {};
    if (Object.prototype.hasOwnProperty.call(val, 'shortcut')) {
      entry.shortcut = val.shortcut ? normalizeShortcutString(val.shortcut) : '';
    }
    entry.scope = val.scope === 'global' ? 'global' : 'in_app';
    out[name] = entry;
  }
  return out;
}

function resolveExtCommands(manifestCommands, policy) {
  const list = Array.isArray(manifestCommands) ? manifestCommands : [];
  const overrides = policy && typeof policy.commands === 'object' ? policy.commands : {};
  const legacyShortcut = policy?.shortcut ? normalizeShortcutString(policy.shortcut) : '';
  const legacyScope = policy?.shortcutScope === 'global' ? 'global' : 'in_app';
  return list.map((cmd) => {
    const name = String(cmd?.name || '').trim();
    const isAction = Boolean(cmd?.isAction || ACTION_CMD_NAMES.has(name));
    const suggestedKey = normalizeShortcutString(cmd?.suggestedKey || '');
    const ov = overrides[name];
    let shortcut = suggestedKey;
    let scope = 'in_app';
    if (ov) {
      if (Object.prototype.hasOwnProperty.call(ov, 'shortcut')) shortcut = ov.shortcut ? normalizeShortcutString(ov.shortcut) : '';
      scope = ov.scope === 'global' ? 'global' : 'in_app';
    } else if (isAction && legacyShortcut) {
      shortcut = legacyShortcut;
      scope = legacyScope;
    }
    return {
      name,
      description: String(cmd?.description || (isAction ? '激活该扩展程序' : name)),
      suggestedKey,
      shortcut,
      scope,
      isAction,
    };
  });
}

function guessExtRoleFromManifest(manifest, meta = {}) {
  if (meta && meta.isMuse) return 'ai_isolated';
  const m = manifest && typeof manifest === 'object' ? manifest : {};
  const perms = new Set([
    ...(Array.isArray(m.permissions) ? m.permissions : []),
    ...(Array.isArray(m.optional_permissions) ? m.optional_permissions : []),
  ].map(p => String(p || '').trim()));
  const hasDebugger = perms.has('debugger');
  const hasSidePanel = Boolean(m.side_panel?.default_path || m.sidebar_action?.default_panel || perms.has('sidePanel') || meta?.hasSidePanel);
  if (hasDebugger) return 'ai_isolated';
  if (hasSidePanel && perms.has('scripting') && perms.has('tabs')) return 'ai_isolated';
  return 'standard';
}

function normalizeExtPolicy(raw, fallbackMeta = {}) {
  const src = (raw && typeof raw === 'object') ? raw : {};
  const meta = (fallbackMeta && typeof fallbackMeta === 'object') ? fallbackMeta : {};
  const permMode = src.permMode === 'sites' ? 'sites' : 'all';
  const pinMode = (src.pinMode === 'global' || src.pinMode === 'sites' || src.pinMode === 'none')
    ? src.pinMode
    : 'none';
  const role = (src.role === 'ai_isolated' || src.role === 'standard') ? src.role : 'auto';
  const shortcutScope = src.shortcutScope === 'global' ? 'global' : 'in_app';
  const manifestCommands = Array.isArray(meta.manifestCommands)
    ? meta.manifestCommands
    : (Array.isArray(src.manifestCommands) ? src.manifestCommands : []);
  return {
    enabled: src.enabled !== false,
    role,
    permMode,
    permSites: normalizeSiteList(src.permSites),
    pinMode,
    pinSites: normalizeSiteList(src.pinSites),
    shortcut: normalizeShortcutString(src.shortcut || ''),
    shortcutScope,
    commands: normalizeCommandsOverrides(src.commands),
    manifestCommands,
    allowIncognito: Boolean(src.allowIncognito),
    path: String(src.path || meta.path || ''),
    name: String(src.name || meta.name || ''),
    version: String(src.version || meta.version || ''),
    icon: String(src.icon || meta.icon || ''),
    description: String(src.description || meta.description || ''),
    hasAction: src.hasAction !== undefined ? Boolean(src.hasAction) : Boolean(meta.hasAction),
    hasSidePanel: src.hasSidePanel !== undefined ? Boolean(src.hasSidePanel) : Boolean(meta.hasSidePanel),
    optionsUrl: String(src.optionsUrl || meta.optionsUrl || ''),
    popupUrl: String(src.popupUrl || meta.popupUrl || ''),
    homepageUrl: String(src.homepageUrl || meta.homepageUrl || ''),
    cwsId: String(src.cwsId || meta.cwsId || ''),
  };
}

function siteMatchesList(siteKey, list) {
  const host = normalizeSiteHost(siteKey);
  if (!host || !Array.isArray(list) || !list.length) return false;
  for (const item of list) {
    const target = normalizeSiteHost(item);
    if (!target) continue;
    if (host === target || host.endsWith('.' + target)) return true;
  }
  return false;
}

function isExtActiveOnSite(policy, siteKey, opts = {}) {
  if (!policy || policy.enabled === false) return false;
  if (opts && opts.incognito && !policy.allowIncognito) return false;
  if (policy.permMode === 'sites') {
    if (!siteKey) return false;
    return siteMatchesList(siteKey, policy.permSites);
  }
  return true;
}

function isExtPinnedOnSite(policy, siteKey, opts = {}) {
  if (!isExtActiveOnSite(policy, siteKey, opts)) return false;
  if (policy.pinMode === 'global') return true;
  if (policy.pinMode === 'sites') {
    if (!siteKey) return false;
    return siteMatchesList(siteKey, policy.pinSites);
  }
  return false;
}

function migrateLegacyPinState(store, extId) {
  const id = String(extId || '').trim();
  if (!id || !store) return { pinMode: 'none', pinSites: [] };
  const globalPins = Array.isArray(store.pinnedExtensions) ? store.pinnedExtensions : [];
  const globalDefaultOn = store.settings?.extPinGlobalDefault !== false;
  const sitePinHosts = [];
  for (const [sk, pref] of Object.entries(store.sitePrefs || {})) {
    if (Array.isArray(pref?.pinnedExtensions) && pref.pinnedExtensions.includes(id)) {
      const h = normalizeSiteHost(sk);
      if (h && !sitePinHosts.includes(h)) sitePinHosts.push(h);
    }
  }
  if (globalDefaultOn && globalPins.includes(id)) {
    return { pinMode: 'global', pinSites: sitePinHosts };
  }
  if (sitePinHosts.length > 0) {
    return { pinMode: 'sites', pinSites: sitePinHosts };
  }
  return { pinMode: 'none', pinSites: [] };
}

function isDisabledExtPath(store, dirPath) {
  if (!store || !store.extPolicies || !dirPath) return false;
  const norm = (p) => {
    try {
      const r = path.resolve(String(p));
      return process.platform === 'win32' ? r.toLowerCase() : r;
    } catch { return String(p || ''); }
  };
  const target = norm(dirPath);
  for (const pol of Object.values(store.extPolicies)) {
    if (pol && pol.enabled === false && pol.path && norm(pol.path) === target) {
      return true;
    }
  }
  return false;
}

function initExtPolicy(ctx) {
  const electron = require('electron');
  const { session, globalShortcut } = electron;
  const registeredGlobalAccels = new Map(); // accel -> extId

  function ensurePoliciesMap() {
    ctx.store = ctx.store || {};
    ctx.store.extPolicies = ctx.store.extPolicies && typeof ctx.store.extPolicies === 'object'
      ? ctx.store.extPolicies
      : {};
    return ctx.store.extPolicies;
  }

  function getExtPolicy(extId, fallbackMeta = {}) {
    const id = String(extId || '').trim();
    if (!id) return normalizeExtPolicy(null, fallbackMeta);
    const map = ensurePoliciesMap();
    if (!map[id]) {
      const legacy = migrateLegacyPinState(ctx.store, id);
      return normalizeExtPolicy(legacy, fallbackMeta);
    }
    return normalizeExtPolicy(map[id], fallbackMeta);
  }

  function syncLegacyPinnedArray(extId, policy) {
    ctx.store.pinnedExtensions = Array.isArray(ctx.store.pinnedExtensions) ? ctx.store.pinnedExtensions : [];
    const idx = ctx.store.pinnedExtensions.indexOf(extId);
    if (policy.enabled && policy.pinMode === 'global') {
      if (idx < 0) ctx.store.pinnedExtensions.push(extId);
    } else if (idx >= 0) {
      ctx.store.pinnedExtensions.splice(idx, 1);
    }
  }

  function updateExtPolicy(extId, patch = {}, meta = {}) {
    const id = String(extId || '').trim();
    if (!id) return null;
    const map = ensurePoliciesMap();
    const prev = getExtPolicy(id, meta);
    const pObj = (patch && typeof patch === 'object') ? { ...patch } : {};
    let assignedAccel = '';
    let assignedCmd = '';
    if (pObj.commandUpdate && typeof pObj.commandUpdate === 'object') {
      const cu = pObj.commandUpdate;
      delete pObj.commandUpdate;
      const cmdName = String(cu.name || '').trim();
      if (cmdName) {
        const nextCmds = { ...(prev.commands || {}) };
        const prevOv = nextCmds[cmdName] || {};
        const nextOv = { ...prevOv };
        if (Object.prototype.hasOwnProperty.call(cu, 'shortcut')) {
          nextOv.shortcut = cu.shortcut ? normalizeShortcutString(cu.shortcut) : '';
          assignedAccel = nextOv.shortcut;
          assignedCmd = cmdName;
        }
        if (cu.scope === 'global' || cu.scope === 'in_app') {
          nextOv.scope = cu.scope;
        } else if (!nextOv.scope) {
          nextOv.scope = 'in_app';
        }
        nextCmds[cmdName] = nextOv;
        pObj.commands = nextCmds;
      }
    }
    const merged = { ...prev, ...pObj };
    if (meta && typeof meta === 'object') {
      if (meta.path && !merged.path) merged.path = meta.path;
      if (meta.name && !merged.name) merged.name = meta.name;
      if (meta.version && !merged.version) merged.version = meta.version;
      if (meta.icon && !merged.icon) merged.icon = meta.icon;
      if (meta.hasAction !== undefined) merged.hasAction = Boolean(meta.hasAction);
      if (meta.hasSidePanel !== undefined) merged.hasSidePanel = Boolean(meta.hasSidePanel);
      if (meta.optionsUrl) merged.optionsUrl = meta.optionsUrl;
      if (meta.popupUrl) merged.popupUrl = meta.popupUrl;
      if (meta.cwsId) merged.cwsId = meta.cwsId;
      if (Array.isArray(meta.manifestCommands)) merged.manifestCommands = meta.manifestCommands;
    }
    const next = normalizeExtPolicy(merged, meta);

    const dedupeTarget = assignedAccel || next.shortcut;
    if (dedupeTarget) {
      for (const [otherId, otherRaw] of Object.entries(map)) {
        if (!otherRaw) continue;
        if (otherId !== id && normalizeShortcutString(otherRaw.shortcut) === dedupeTarget) {
          map[otherId] = { ...otherRaw, shortcut: '' };
        }
        if (otherRaw.commands && typeof otherRaw.commands === 'object') {
          let changed = false;
          const updatedCmds = { ...otherRaw.commands };
          for (const [cName, cVal] of Object.entries(updatedCmds)) {
            if (otherId === id && cName === assignedCmd) continue;
            if (cVal && normalizeShortcutString(cVal.shortcut) === dedupeTarget) {
              updatedCmds[cName] = { ...cVal, shortcut: '' };
              changed = true;
            }
          }
          if (changed) map[otherId] = { ...otherRaw, commands: updatedCmds };
        }
      }
      if (assignedCmd && next.commands) {
        for (const [cName, cVal] of Object.entries(next.commands)) {
          if (cName !== assignedCmd && cVal && normalizeShortcutString(cVal.shortcut) === dedupeTarget) {
            next.commands[cName] = { ...cVal, shortcut: '' };
          }
        }
      }
    }

    map[id] = next;
    syncLegacyPinnedArray(id, next);
    ctx.saveStore?.();
    syncGlobalExtShortcuts();
    ctx.emitExtChanged?.('policy-update', id);
    return next;
  }

  function toggleExtPinForSite(extId, siteKey) {
    const id = String(extId || '').trim();
    if (!id) return { ok: false, pinned: false };
    const cur = getExtPolicy(id);
    const host = normalizeSiteHost(siteKey);
    let nextPatch;
    let pinned = false;
    if (host) {
      if (cur.pinMode === 'global') {
        nextPatch = { pinMode: 'none' };
        pinned = false;
      } else if (cur.pinMode === 'sites') {
        const list = cur.pinSites.slice();
        const idx = list.indexOf(host);
        if (idx >= 0) {
          list.splice(idx, 1);
          nextPatch = list.length ? { pinMode: 'sites', pinSites: list } : { pinMode: 'none', pinSites: [] };
          pinned = false;
        } else {
          list.push(host);
          nextPatch = { pinMode: 'sites', pinSites: list };
          pinned = true;
        }
      } else {
        nextPatch = { pinMode: 'sites', pinSites: [host] };
        pinned = true;
      }
    } else {
      if (cur.pinMode === 'global') {
        nextPatch = { pinMode: 'none' };
        pinned = false;
      } else {
        nextPatch = { pinMode: 'global' };
        pinned = true;
      }
    }
    const updated = updateExtPolicy(id, nextPatch);
    return {
      ok: true,
      pinned,
      siteKey: host || '',
      policy: updated,
      pinnedExtensions: ctx.store.pinnedExtensions || [],
    };
  }

  async function setExtEnabled(extId, enabled) {
    const id = String(extId || '').trim();
    if (!id) return { ok: false, error: '无效的扩展 ID' };
    const flag = Boolean(enabled);
    const ses = session.fromPartition(ctx.PARTITION);
    const extApi = ses?.extensions || ses;
    if (!extApi) return { ok: false, error: '扩展子系统未就绪' };

    const loadedList = extApi.getAllExtensions ? extApi.getAllExtensions() : [];
    const hit = loadedList.find(x => x && x.id === id) || null;
    const prevPol = getExtPolicy(id);

    if (!flag) {
      // Cache display metadata before unloading so the disabled extension stays visible in settings
      const cachedMeta = hit && typeof ctx.buildExtPolicyMeta === 'function'
        ? ctx.buildExtPolicyMeta(hit)
        : {
          path: hit?.path || prevPol.path,
          name: hit?.name || prevPol.name,
          version: hit?.version || prevPol.version,
        };
      if (hit && extApi.removeExtension) {
        try { extApi.removeExtension(id); } catch {}
      }
      if (ctx.extPopupMeta && ctx.extPopupMeta.extId === id) {
        try { ctx.closeExtPopupView?.(); } catch {}
      }
      const next = updateExtPolicy(id, { enabled: false }, cachedMeta);
      try { ctx.refreshNetAdBlockSessions?.(); } catch {}
      return { ok: true, enabled: false, policy: next };
    }

    // Re-enable: reload from stored path if not already loaded
    let targetPath = prevPol.path || '';
    if (!targetPath && Array.isArray(ctx.store?.chromeExtensions)) {
      targetPath = ctx.store.chromeExtensions.find(p => p && p.includes(id)) || '';
    }
    if (!hit) {
      const dir = (typeof ctx.findManifestDir === 'function' && targetPath)
        ? (ctx.findManifestDir(targetPath) || targetPath)
        : targetPath;
      if (!dir || !fs.existsSync(dir)) {
        return { ok: false, error: '扩展目录不存在，无法重新启用' };
      }
      try {
        const loaded = await extApi.loadExtension(dir, { allowFileAccess: true });
        const newMeta = typeof ctx.buildExtPolicyMeta === 'function'
          ? ctx.buildExtPolicyMeta(loaded)
          : { path: loaded.path || dir, name: loaded.name || prevPol.name, version: loaded.version || prevPol.version };
        if (loaded.id && loaded.id !== id) {
          // Migrate policy key if Chromium derived a different ID
          const map = ensurePoliciesMap();
          map[loaded.id] = normalizeExtPolicy({ ...prevPol, enabled: true }, newMeta);
          delete map[id];
          ctx.saveStore?.();
          syncGlobalExtShortcuts();
          ctx.emitExtChanged?.('set-enabled', loaded.id);
          return { ok: true, enabled: true, id: loaded.id, policy: map[loaded.id] };
        }
        const next = updateExtPolicy(id, { enabled: true }, newMeta);
        try { ctx.refreshNetAdBlockSessions?.(); } catch {}
        return { ok: true, enabled: true, id, policy: next };
      } catch (err) {
        return { ok: false, error: err?.message || '重新启用扩展失败' };
      }
    }

    const next = updateExtPolicy(id, { enabled: true });
    try { ctx.refreshNetAdBlockSessions?.(); } catch {}
    return { ok: true, enabled: true, id, policy: next };
  }

  function triggerExtensionAction(extId, preferredWinId) {
    const id = String(extId || '').trim();
    if (!id) return false;
    const pol = getExtPolicy(id);
    if (!pol.enabled) return false;
    const targetWinId = preferredWinId || ctx.focusedId || '';
    const targetWin = targetWinId && ctx.wins ? ctx.wins.get(targetWinId) : null;
    if (targetWin && targetWin.incognito && !pol.allowIncognito) return false;
    const ses = session.fromPartition(ctx.PARTITION);
    const extApi = ses?.extensions || ses;
    const loaded = extApi?.getAllExtensions ? extApi.getAllExtensions() : [];
    const hit = loaded.find(x => x && x.id === id);
    if (!hit) return false;

    const item = typeof ctx.buildExtListItem === 'function'
      ? ctx.buildExtListItem(hit, new Set(), new Set())
      : null;

    // Bring main Panvo window to front when triggered from a global shortcut
    if (ctx.win && !ctx.win.isDestroyed()) {
      if (ctx.win.isMinimized()) ctx.win.restore();
      ctx.win.show();
      ctx.win.focus();
    }

    if (item && item.hasSidePanel && item.sidePanelEnabled && typeof ctx.openExtSidePanel === 'function') {
      ctx.openExtSidePanel(id, { forceOpen: false, toggle: true, name: item.name }).catch(() => {});
      return true;
    }

    const winId = preferredWinId || ctx.focusedId || '';
    const wb = ctx.win && !ctx.win.isDestroyed() ? ctx.win.getContentBounds() : { width: 1200, height: 800 };
    const anchorRect = { x: Math.max(40, wb.width - 390), y: 54, w: 32, h: 32 };
    if (typeof ctx.openExtPopupView === 'function') {
      ctx.openExtPopupView({
        extId: id,
        winId,
        url: item?.popupUrl || item?.optionsUrl || '',
        name: item?.name || hit.name || '',
        hasAction: Boolean(item?.hasAction),
        anchorRect,
      });
      return true;
    }
    return false;
  }

  function unregisterExtGlobalShortcuts() {
    if (!globalShortcut || typeof globalShortcut.unregister !== 'function') return;
    for (const accel of registeredGlobalAccels.keys()) {
      try { globalShortcut.unregister(accel); } catch {}
    }
    registeredGlobalAccels.clear();
  }

  function getActiveExtCommandEntries() {
    const out = [];
    try {
      const ses = session.fromPartition(ctx.PARTITION);
      const extApi = ses?.extensions || ses;
      const loaded = extApi?.getAllExtensions ? extApi.getAllExtensions() : [];
      for (const x of loaded) {
        const pol = getExtPolicy(x.id);
        if (!pol.enabled) continue;
        const manifestCmds = typeof ctx.getExtManifestCommands === 'function'
          ? ctx.getExtManifestCommands(x)
          : (pol.manifestCommands || []);
        const resolved = resolveExtCommands(manifestCmds, pol);
        for (const cmd of resolved) {
          if (cmd.shortcut) out.push({ extId: x.id, cmd });
        }
      }
    } catch {}
    return out;
  }

  function triggerExtensionCommand(extId, cmdName, preferredWinId) {
    const pol = getExtPolicy(extId);
    const targetWinId = preferredWinId || ctx.focusedId || '';
    const targetWin = targetWinId && ctx.wins ? ctx.wins.get(targetWinId) : null;
    if (targetWin && targetWin.incognito && !pol.allowIncognito) return false;
    if (ACTION_CMD_NAMES.has(cmdName)) {
      return triggerExtensionAction(extId, preferredWinId);
    }
    if (typeof ctx.dispatchExtCommand === 'function') {
      return ctx.dispatchExtCommand(extId, cmdName, preferredWinId);
    }
    return false;
  }

  function syncGlobalExtShortcuts() {
    unregisterExtGlobalShortcuts();
    if (!globalShortcut || typeof globalShortcut.register !== 'function') return;
    for (const { extId, cmd } of getActiveExtCommandEntries()) {
      if (cmd.scope !== 'global' || !cmd.shortcut) continue;
      if (registeredGlobalAccels.has(cmd.shortcut)) continue;
      try {
        const ok = globalShortcut.register(cmd.shortcut, () => {
          triggerExtensionCommand(extId, cmd.name, ctx.focusedId);
        });
        if (ok) registeredGlobalAccels.set(cmd.shortcut, `${extId}:${cmd.name}`);
      } catch {}
    }
  }

  function handleExtInAppShortcut(input, winId) {
    if (!input || input.type !== 'keyDown' || input.isAutoRepeat) return false;
    if (typeof ctx.matchAccelerator !== 'function') return false;
    for (const { extId, cmd } of getActiveExtCommandEntries()) {
      if (cmd.scope === 'global' || !cmd.shortcut) continue;
      if (ctx.matchAccelerator(input, cmd.shortcut)) {
        return triggerExtensionCommand(extId, cmd.name, winId);
      }
    }
    return false;
  }

  function resolveExtRole(extId, manifestOverride = null) {
    const id = String(extId || '').trim();
    if (!id) return 'standard';
    const pol = getExtPolicy(id);
    if (pol.role === 'ai_isolated' || pol.role === 'standard') return pol.role;
    const museId = String(ctx.findMuseExtension?.()?.id || '').trim();
    if (museId && museId.toLowerCase() === id.toLowerCase()) return 'ai_isolated';
    const mCfg = ctx.getMuseConfig?.() || ctx.store?.settings?.museAssistant || {};
    const assts = Array.isArray(mCfg.assistants) ? mCfg.assistants : [];
    const hitAsst = assts.find(a => a && String(a.extensionId || '').toLowerCase() === id.toLowerCase());
    if (hitAsst && hitAsst.enabled !== false) return 'ai_isolated';
    let manifest = manifestOverride;
    if (!manifest) {
      try {
        const ext = typeof ctx.findInstalledExtensionById === 'function'
          ? ctx.findInstalledExtensionById(id)
          : null;
        if (ext?.manifest) manifest = ext.manifest;
      } catch {}
    }
    return guessExtRoleFromManifest(manifest, { hasSidePanel: pol.hasSidePanel });
  }

  function isIsolatedAiExtension(extId, manifestOverride = null) {
    return resolveExtRole(extId, manifestOverride) === 'ai_isolated';
  }

  Object.assign(ctx, {
    getExtPolicy,
    updateExtPolicy,
    toggleExtPinForSite,
    setExtEnabled,
    resolveExtCommands,
    guessExtRoleFromManifest,
    resolveExtRole,
    isIsolatedAiExtension,
    isExtActiveOnSite: (extId, siteKey, opts) => isExtActiveOnSite(getExtPolicy(extId), siteKey, opts),
    isExtPinnedOnSite: (extId, siteKey, opts) => isExtPinnedOnSite(getExtPolicy(extId), siteKey, opts),
    isDisabledExtPath: (dirPath) => isDisabledExtPath(ctx.store, dirPath),
    triggerExtensionAction,
    triggerExtensionCommand,
    syncGlobalExtShortcuts,
    unregisterExtGlobalShortcuts,
    handleExtInAppShortcut,
  });
}

module.exports = {
  ACTION_CMD_NAMES,
  normalizeSiteHost,
  normalizeSiteList,
  normalizeShortcutString,
  normalizeCommandsOverrides,
  resolveExtCommands,
  guessExtRoleFromManifest,
  normalizeExtPolicy,
  siteMatchesList,
  isExtActiveOnSite,
  isExtPinnedOnSite,
  migrateLegacyPinState,
  isDisabledExtPath,
  initExtPolicy,
};

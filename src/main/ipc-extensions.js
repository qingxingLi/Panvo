'use strict';
const { app, ipcMain, session, dialog, net, shell, webContents } = require('electron');
const path = require('path');
const fs = require('fs');
const { execFile } = require('child_process');
const { registerExtMcpBridge } = require('./ext-mcp-bridge');
const {
  CWS_ID_RE,
  KNOWN_CWS_PUBLIC_KEYS,
  EXT_STORE_CATEGORIES,
  CURATED_CWS_CATALOG,
  extractCwsExtensionId,
  buildCwsCrxDownloadUrl,
  stripCrxHeader,
  extractCrxPublicKey,
  injectManifestKeyIfMissing,
  getSidePanelPathFromManifest,
  getLocalePriorityList,
  extractZipBuffer,
} = require('./cws-crx');
const {
  isStrictlyInsideDir,
  moveManagedExtToTrash,
  restoreManagedExtFromTrash,
  purgeManagedExtFiles,
  purgeExtensionStorage,
  readCachedCwsIconDataUrl,
  warmCwsCatalogIcons,
} = require('./ext-storage-clean');
const { isMuseExtensionObj } = require('./muse-side-panel-ui');
const { initExtPolicy, ACTION_CMD_NAMES, normalizeShortcutString, resolveExtCommands } = require('./ext-policy');

const MUSE_CWS_ID = 'jnakhhjmpmoohbjgfccbccfoifnmbdjd';

const EXT_SCHEME = 'chrome-extension' + '://';

function registerExtensionsIpc(ctx) {
  registerExtMcpBridge(ctx);
  initExtPolicy(ctx);

  function emitExtChanged(reason, id = '') {
    try {
      if (ctx.win && !ctx.win.isDestroyed() && ctx.win.webContents && !ctx.win.webContents.isDestroyed()) {
        ctx.win.webContents.send('ext:changed', { reason: String(reason || ''), id: String(id || '') });
      }
    } catch {}
  }

  const activeExtInstalls = new Map();
  function emitExtInstallProgress(payload) {
    try {
      if (ctx.win && !ctx.win.isDestroyed() && ctx.win.webContents && !ctx.win.webContents.isDestroyed()) {
        ctx.win.webContents.send('ext:install-progress', payload);
      }
    } catch {}
  }
  ipcMain.handle('ext:install-state', () => {
    return Array.from(activeExtInstalls.values()).map(({ promise: _p, ...rest }) => rest);
  });

  function resolveExtMessage(x, raw, fallback = '') {
    const str = String(raw || '').trim();
    const m = str.match(/^__MSG_(.+)__$/);
    if (!m || !x?.path) return str || fallback;
    const key = m[1];
    const defLoc = x?.manifest?.default_locale || 'en';
    const panvoLang = ctx.store?.settings?.language || process.env.PANVO_UI_LANG || 'system';
    const osLoc = typeof app?.getPreferredSystemLanguages === 'function'
      ? (app.getPreferredSystemLanguages()[0] || (typeof app?.getLocale === 'function' ? app.getLocale() : ''))
      : (typeof app?.getLocale === 'function' ? app.getLocale() : '');
    const locales = getLocalePriorityList(panvoLang, defLoc, osLoc);
    for (const loc of locales) {
      if (!loc) continue;
      const f = path.join(x.path, '_locales', loc, 'messages.json');
      if (!fs.existsSync(f)) continue;
      try {
        const dict = JSON.parse(fs.readFileSync(f, 'utf8'));
        const hit = dict[key] || dict[Object.keys(dict).find(k => k.toLowerCase() === key.toLowerCase())];
        if (hit?.message) return String(hit.message).trim();
      } catch {}
    }
    return fallback || str;
  }

  function readDiskManifest(x) {
    if (x?.path) {
      try { return JSON.parse(fs.readFileSync(path.join(x.path, 'manifest.json'), 'utf8')); } catch {}
    }
    return readExtManifest(x);
  }

  function resolveExtDisplayName(x) {
    let raw = String(x?.manifest?.name || x?.name || '').trim();
    if (x?.path && !/^__MSG_.+__$/.test(raw)) {
      const dm = readDiskManifest(x);
      if (typeof dm?.name === 'string' && /^__MSG_.+__$/.test(dm.name.trim())) {
        raw = dm.name.trim();
      }
    }
    return resolveExtMessage(x, raw, String(x?.name || raw || path.basename(x?.path || '扩展')).trim());
  }

  function extractExtManifestCommands(x) {
    const dm = readDiskManifest(x);
    const m = readExtManifest(x);
    const cmdsObj = (dm && typeof dm.commands === 'object' && dm.commands) || (m && typeof m.commands === 'object' && m.commands) || {};
    const platKey = process.platform === 'darwin' ? 'mac' : (process.platform === 'win32' ? 'windows' : 'linux');
    const out = [];
    let hasActionCmd = false;
    for (const [cmdName, def] of Object.entries(cmdsObj)) {
      if (!cmdName || !def || typeof def !== 'object') continue;
      const isAction = ACTION_CMD_NAMES.has(cmdName);
      if (isAction) hasActionCmd = true;
      const sk = def.suggested_key && typeof def.suggested_key === 'object' ? def.suggested_key : {};
      const rawKey = sk[platKey] || sk.default || '';
      const rawDesc = def.description || '';
      const desc = rawDesc ? resolveExtMessage(x, rawDesc, rawDesc) : (isAction ? '激活该扩展程序' : cmdName);
      out.push({
        name: cmdName,
        description: desc,
        suggestedKey: normalizeShortcutString(rawKey),
        isAction,
      });
    }
    const hasAction = Boolean(m.action || m.browser_action || m.page_action || getSidePanelPathFromManifest(m, x?.path));
    if (hasAction && !hasActionCmd) {
      out.unshift({
        name: '_execute_action',
        description: '激活该扩展程序',
        suggestedKey: '',
        isAction: true,
      });
    }
    return out;
  }

  function resolveExtIconDataUrl(x) {
    if (!x?.path) return '';
    const m = readExtManifest(x);
    const pickLargestExisting = (obj) => {
      if (!obj) return '';
      const candidates = [];
      if (typeof obj === 'string') {
        candidates.push(obj);
      } else if (typeof obj === 'object') {
        const numKeys = Object.keys(obj).map(Number).filter(n => Number.isFinite(n)).sort((a, b) => b - a);
        for (const k of numKeys) candidates.push(obj[String(k)]);
        for (const v of Object.values(obj)) {
          if (typeof v === 'string' && !candidates.includes(v)) candidates.push(v);
        }
      }
      for (const rel of candidates) {
        if (!rel || typeof rel !== 'string') continue;
        const full = path.join(x.path, rel.replace(/^\/+/, ''));
        if (fs.existsSync(full)) return full;
      }
      return '';
    };
    const full = pickLargestExisting(m.icons)
      || pickLargestExisting(m.action?.default_icon)
      || pickLargestExisting(m.browser_action?.default_icon);
    if (!full) return '';
    try {
      const ext = path.extname(full).toLowerCase();
      const mime = ext === '.svg' ? 'image/svg+xml' : ext === '.jpg' || ext === '.jpeg' ? 'image/jpeg' : ext === '.webp' ? 'image/webp' : 'image/png';
      return `data:${mime};base64,${fs.readFileSync(full).toString('base64')}`;
    } catch { return ''; }
  }

  function getEffectivePinnedExts(siteKey) {
    const sitePins = siteKey && ctx.store?.sitePrefs?.[siteKey]?.pinnedExtensions;
    if (Array.isArray(sitePins)) return sitePins;
    if (ctx.store?.settings?.extPinGlobalDefault !== false) return Array.isArray(ctx.store?.pinnedExtensions) ? ctx.store.pinnedExtensions : [];
    return [];
  }

  function readExtManifest(x) {
    if (x?.manifest && typeof x.manifest === 'object') return x.manifest;
    if (x?.path) {
      try { return JSON.parse(fs.readFileSync(path.join(x.path, 'manifest.json'), 'utf8')); } catch {}
    }
    return {};
  }

  function inferCwsId(extId, extPath) {
    if (extId && CWS_ID_RE.test(String(extId).toLowerCase())) return String(extId).toLowerCase();
    const base = path.basename(String(extPath || ''));
    const m = base.match(/^cws-([a-p]{32})$/i);
    if (m) return m[1].toLowerCase();
    return '';
  }

  function buildExtPolicyMeta(x) {
    const m = readExtManifest(x);
    const dm = readDiskManifest(x);
    const sidePanelPath = getSidePanelPathFromManifest(m, x?.path);
    const hasAction = Boolean(m.action || m.browser_action || m.page_action);
    const rawPopup = m.action?.default_popup || m.browser_action?.default_popup || m.page_action?.default_popup || sidePanelPath || '';
    const rawOpts = m.options_ui?.page || m.options_page || '';
    const toUrl = p => p ? `${EXT_SCHEME}${x.id}/${String(p).replace(/^\/+/, '')}` : '';
    const rawDesc = dm?.description || m.description || '';
    return {
      name: resolveExtDisplayName(x),
      version: x.version || m.version || '',
      path: x.path || '',
      icon: resolveExtIconDataUrl(x),
      description: resolveExtMessage(x, rawDesc, String(m.description || '').trim()),
      cwsId: inferCwsId(x.id, x.path),
      hasAction,
      hasSidePanel: Boolean(sidePanelPath),
      popupUrl: toUrl(rawPopup),
      optionsUrl: toUrl(rawOpts),
      homepageUrl: String(m.homepage_url || '').trim(),
      manifestCommands: extractExtManifestCommands(x),
    };
  }

  function buildExtListItem(x, siteKey) {
    const sk = typeof siteKey === 'string' ? siteKey : '';
    const meta = buildExtPolicyMeta(x);
    const sidePanelMap = ctx.store?.extSidePanelEnabled || {};
    const isMuse = isMuseExtensionObj(x, MUSE_CWS_ID);
    const spEnabled = Boolean(meta.hasSidePanel) && (
      Object.prototype.hasOwnProperty.call(sidePanelMap, x.id)
        ? Boolean(sidePanelMap[x.id])
        : (isMuse ? ctx.getMuseConfig?.().enabled !== false : false)
    );
    const pol = ctx.getExtPolicy?.(x.id, meta) || {
      enabled: true, permMode: 'all', permSites: [], pinMode: 'none', pinSites: [], shortcut: '', shortcutScope: 'in_app', commands: {}, allowIncognito: false,
    };
    const activeOnSite = ctx.isExtActiveOnSite?.(x.id, sk, pol) !== false;
    const pinned = Boolean(ctx.isExtPinnedOnSite?.(x.id, sk, pol));
    const commands = resolveExtCommands(meta.manifestCommands, pol);
    return {
      id: x.id,
      name: meta.name,
      version: meta.version,
      path: meta.path,
      icon: meta.icon,
      description: meta.description,
      cwsId: meta.cwsId,
      hasAction: meta.hasAction,
      hasSidePanel: meta.hasSidePanel,
      sidePanelEnabled: spEnabled,
      popupUrl: meta.popupUrl,
      optionsUrl: meta.optionsUrl,
      homepageUrl: meta.homepageUrl,
      enabled: true,
      role: typeof ctx.resolveExtRole === 'function' ? ctx.resolveExtRole(x.id, x.manifest) : 'standard',
      policyRole: pol.role || 'auto',
      guessedRole: typeof ctx.guessExtRoleFromManifest === 'function' ? ctx.guessExtRoleFromManifest(x.manifest, { hasSidePanel: meta.hasSidePanel }) : 'standard',
      permMode: pol.permMode,
      permSites: pol.permSites,
      pinMode: pol.pinMode,
      pinSites: pol.pinSites,
      shortcut: pol.shortcut,
      shortcutScope: pol.shortcutScope,
      commands,
      allowIncognito: pol.allowIncognito,
      activeOnSite,
      pinned,
      globalPinned: pol.pinMode === 'global',
    };
  }

  function buildDisabledExtListItem(id, pol) {
    const meta = pol?.meta || {};
    const sidePanelMap = ctx.store?.extSidePanelEnabled || {};
    const hasSidePanel = Boolean(pol?.hasSidePanel ?? meta.hasSidePanel);
    const spEnabled = hasSidePanel && Boolean(sidePanelMap[id]);
    const manifestCmds = Array.isArray(pol?.manifestCommands) ? pol.manifestCommands : (Array.isArray(meta.manifestCommands) ? meta.manifestCommands : []);
    const commands = resolveExtCommands(manifestCmds, pol);
    const extPath = pol?.path || meta.path || '';
    return {
      id,
      name: pol?.name || meta.name || id,
      version: pol?.version || meta.version || '',
      path: extPath,
      icon: pol?.icon || meta.icon || '',
      description: pol?.description || meta.description || '',
      cwsId: pol?.cwsId || meta.cwsId || inferCwsId(id, extPath),
      hasAction: Boolean(pol?.hasAction ?? meta.hasAction),
      hasSidePanel,
      sidePanelEnabled: spEnabled,
      popupUrl: pol?.popupUrl || meta.popupUrl || '',
      optionsUrl: pol?.optionsUrl || meta.optionsUrl || '',
      homepageUrl: pol?.homepageUrl || meta.homepageUrl || '',
      enabled: false,
      permMode: pol.permMode || 'all',
      permSites: Array.isArray(pol.permSites) ? pol.permSites : [],
      pinMode: pol.pinMode || 'none',
      pinSites: Array.isArray(pol.pinSites) ? pol.pinSites : [],
      shortcut: pol.shortcut || '',
      shortcutScope: pol.shortcutScope || 'in_app',
      commands,
      allowIncognito: Boolean(pol.allowIncognito),
      activeOnSite: false,
      pinned: false,
      globalPinned: pol.pinMode === 'global',
    };
  }

  function cleanupExtConfigRefs(id, extPath) {
    const resolvedTarget = extPath ? path.resolve(String(extPath)) : '';
    if (extPath) {
      ctx.store.chromeExtensions = (ctx.store.chromeExtensions || []).filter((p) => {
        if (p === extPath) return false;
        try { return path.resolve(String(p)) !== resolvedTarget; } catch { return true; }
      });
    }
    if (id) {
      ctx.store.pinnedExtensions = (ctx.store.pinnedExtensions || []).filter(x => x !== id);
      for (const pref of Object.values(ctx.store.sitePrefs || {})) {
        if (Array.isArray(pref?.pinnedExtensions)) {
          pref.pinnedExtensions = pref.pinnedExtensions.filter(x => x !== id);
        }
      }
      if (ctx.store.extSidePanelEnabled && Object.prototype.hasOwnProperty.call(ctx.store.extSidePanelEnabled, id)) {
        delete ctx.store.extSidePanelEnabled[id];
      }
      if (ctx.store.extPolicies && Object.prototype.hasOwnProperty.call(ctx.store.extPolicies, id)) {
        delete ctx.store.extPolicies[id];
      }
      try { ctx.syncGlobalExtShortcuts?.(); } catch {}
    }
  }

  ipcMain.handle('ext:list', async (e, siteKey) => {
    const ses = session.fromPartition(ctx.PARTITION);
    ctx.DESKTOP_UA = ses.getUserAgent().replace(/\s*Electron\/[^\s]+/g, '').replace(/\s*(?:panvo|(?:perch|cayo)-browser)\/[^\s]+/gi, '');
    ses.setUserAgent(ctx.DESKTOP_UA, ctx.getAcceptLanguages());
    const extApi = ses.extensions || ses;
    if (extApi && extApi.getAllExtensions && extApi.loadExtension) {
      const loadedPaths = new Set(extApi.getAllExtensions().map(x => path.resolve(x.path || '')));
      const allowExternalMuse = process.env.PANVO_EXTERNAL_MUSE === '1';
      const hasLoadedMuse = Boolean(ctx.findMuseExtension?.());
      const isMuseDir = (dir) => {
        if (typeof ctx.isMuseExtDir === 'function') return ctx.isMuseExtDir(dir);
        if (/muse[-_]?panvo/i.test(String(dir || ''))) return true;
        try {
          const m = JSON.parse(fs.readFileSync(path.join(dir, 'manifest.json'), 'utf8'));
          const nm = String(m?.name || '');
          return /\bmuse\b/i.test(nm) && /panvo/i.test(nm);
        } catch {
          return false;
        }
      };
      for (const rawDir of ctx.store.chromeExtensions || []) {
        const dir = findManifestDir(rawDir) || rawDir;
        if (!dir || !fs.existsSync(dir) || loadedPaths.has(path.resolve(dir))) continue;
        if (ctx.isDisabledExtPath?.(dir)) continue;
        if (hasLoadedMuse && !allowExternalMuse && isMuseDir(dir)) continue;
        try {
          await extApi.loadExtension(dir, { allowFileAccess: true });
          loadedPaths.add(path.resolve(dir));
        } catch (err) {
          logger.warn('ext', 'loadExtension failed during ext:list', { dir, error: String(err?.message || err).slice(0, 160) });
        }
      }
    }
    const loaded = extApi && extApi.getAllExtensions
      ? extApi.getAllExtensions().map(x => buildExtListItem(x, siteKey))
      : [];
    const loadedIds = new Set(loaded.map(x => x.id));
    for (const [id, pol] of Object.entries(ctx.store?.extPolicies || {})) {
      if (!pol || pol.enabled !== false || loadedIds.has(id)) continue;
      loaded.push(buildDisabledExtListItem(id, pol));
    }
    return loaded;
  });

  ipcMain.handle('ext:set-side-panel', (e, extId, enabled) => {
    if (typeof ctx.assertMainSender === 'function') ctx.assertMainSender(e);
    const id = String(extId || '').trim();
    if (!id) return { ok: false, enabled: false };
    ctx.store.extSidePanelEnabled = ctx.store.extSidePanelEnabled && typeof ctx.store.extSidePanelEnabled === 'object'
      ? ctx.store.extSidePanelEnabled
      : {};
    const flag = Boolean(enabled);
    ctx.store.extSidePanelEnabled[id] = flag;
    ctx.saveStore?.();
    try { ctx.onExtSidePanelToggleChanged?.(id, flag); } catch {}
    emitExtChanged('set-side-panel', id);
    return { ok: true, enabled: flag };
  });

  ipcMain.handle('ext:set-role', (e, extId, roleRaw) => {
    if (typeof ctx.assertMainSender === 'function') ctx.assertMainSender(e);
    const id = String(extId || '').trim();
    if (!id) return { ok: false, error: 'Missing extension id' };
    const role = (roleRaw === 'ai_isolated' || roleRaw === 'standard') ? roleRaw : 'auto';
    if (typeof ctx.updateExtPolicy === 'function') {
      ctx.updateExtPolicy(id, { role });
    }
    const resolved = typeof ctx.resolveExtRole === 'function' ? ctx.resolveExtRole(id) : role;
    emitExtChanged('set-role', id);
    return { ok: true, role: resolved, policyRole: role };
  });

  ipcMain.handle('ext:toggle-pin', (e, extId, siteKey) => {
    if (!extId) return { ok: false, pinned: false };
    const res = ctx.toggleExtPinForSite ? ctx.toggleExtPinForSite(extId, siteKey) : { ok: false, pinned: false };
    if (res?.ok) emitExtChanged('toggle-pin', extId);
    return res;
  });

  ipcMain.handle('ext:update-policy', (e, extId, patch) => {
    ctx.assertMainSender(e);
    if (!ctx.updateExtPolicy) return { ok: false, error: 'unavailable' };
    const policy = ctx.updateExtPolicy(extId, patch);
    return policy ? { ok: true, policy } : { ok: false, error: 'invalid_id' };
  });

  ipcMain.handle('ext:set-enabled', async (e, extId, enabled) => {
    ctx.assertMainSender(e);
    return ctx.setExtEnabled ? await ctx.setExtEnabled(extId, enabled) : { ok: false, error: 'unavailable' };
  });

  ipcMain.handle('ext:open-details', async (e, extId) => {
    ctx.assertMainSender(e);
    const id = String(extId || '').trim();
    if (!id) return { ok: false };
    const ses = session.fromPartition(ctx.PARTITION);
    const extApi = ses?.extensions || ses;
    const loaded = extApi?.getAllExtensions?.().find(x => x.id === id);
    const pol = ctx.store?.extPolicies?.[id] || null;
    const meta = loaded ? buildExtPolicyMeta(loaded) : (pol?.meta || {});
    const openInPanvo = (url) => {
      if (!url) return false;
      try {
        if (ctx.win && !ctx.win.isDestroyed()) {
          ctx.win.webContents.send('open-window', { url, forceNew: true });
          return true;
        }
      } catch {}
      return false;
    };
    if (meta.optionsUrl && loaded && openInPanvo(meta.optionsUrl)) return { ok: true, target: 'options' };
    const cwsId = meta.cwsId || inferCwsId(id, meta.path);
    if (cwsId && openInPanvo(`https://chromewebstore.google.com/detail/${cwsId}`)) return { ok: true, target: 'cws' };
    if (meta.homepageUrl && /^https?:\/\//i.test(meta.homepageUrl) && openInPanvo(meta.homepageUrl)) return { ok: true, target: 'homepage' };
    if (meta.path && fs.existsSync(meta.path)) {
      await shell.openPath(meta.path);
      return { ok: true, target: 'folder' };
    }
    return { ok: false, error: 'no_details' };
  });

  ipcMain.handle('ext:open-popup', async (e, opts = {}) => {
    const nextOpts = { ...(opts || {}) };
    if (!nextOpts.name && nextOpts.extId) {
      try {
        const ses = session.fromPartition(ctx.PARTITION);
        const extApi = ses?.extensions || ses;
        const hit = extApi?.getExtension?.(nextOpts.extId)
          || (extApi?.getAllExtensions?.() || []).find(x => x && x.id === nextOpts.extId);
        if (hit) nextOpts.name = resolveExtDisplayName(hit);
      } catch {}
    }
    const res = ctx.openExtPopupView(nextOpts);
    const ok = Boolean(res);
    const dispatchedAction = Boolean(res && typeof res === 'object' && res.dispatchedAction);
    return { ok, nativePopup: ok, dispatchedAction };
  });
  ipcMain.handle('ext:action-state', () => {
    try {
      return ctx.getExtActionStateSnapshot?.() || { byWin: {}, global: {} };
    } catch {
      return { byWin: {}, global: {} };
    }
  });
  ipcMain.on('ext:close-popup', () => (ctx.dismissExtPopupView ? ctx.dismissExtPopupView() : ctx.closeExtPopupView()));
  ipcMain.on('ext:popup-follow-bounds', (_e, winId, rect) => {
    try { ctx.followExtPopupBounds?.(winId, rect); } catch {}
  });
  ipcMain.handle('ext:toggle-drawer', (e, opts = {}) => ctx.toggleExtDrawer(opts || {}));
  ipcMain.handle('ext:send-context-to-muse', (e, opts = {}) => ctx.sendContextToMuse(opts || {}));

  ipcMain.handle('ext:load-dir', async (e) => {
    ctx.assertMainSender(e);
    const r = await dialog.showOpenDialog(ctx.win, { title: '选择解压后的 Chrome 扩展目录（含 manifest.json）', properties: ['openDirectory'] });
    if (r.canceled || !r.filePaths[0]) return { ok: false };
    const dir = findManifestDir(r.filePaths[0]) || r.filePaths[0];
    try {
      const ses = session.fromPartition(ctx.PARTITION);
      ctx.DESKTOP_UA = ses.getUserAgent().replace(/\s*Electron\/[^\s]+/g, '').replace(/\s*(?:panvo|(?:perch|cayo)-browser)\/[^\s]+/gi, '');
      ses.setUserAgent(ctx.DESKTOP_UA, ctx.getAcceptLanguages());
      const extApi = ses.extensions || ses;
      if (!extApi || !extApi.loadExtension) return { ok: false, error: '当前内核不支持扩展加载' };
      const ext = await extApi.loadExtension(dir, { allowFileAccess: true });
      if (!ctx.store.chromeExtensions.includes(dir)) { ctx.store.chromeExtensions.push(dir); ctx.saveStore(); }
      ctx.refreshNetAdBlockSessions?.();
      emitExtChanged('load-dir', ext.id);
      return { ok: true, name: resolveExtDisplayName(ext), id: ext.id };
    } catch (err) {
      return { ok: false, error: err.message || '加载失败' };
    }
  });

  ipcMain.handle('ext:remove', async (e, id, extPath) => {
    ctx.assertMainSender(e);
    try {
      const ses = session.fromPartition(ctx.PARTITION);
      const extApi = ses.extensions || ses;
      const loadedList = extApi && extApi.getAllExtensions ? extApi.getAllExtensions() : [];
      const hit = loadedList.find(x => (id && x.id === id) || (extPath && x.path && path.resolve(x.path) === path.resolve(extPath))) || null;
      const targetId = String(id || hit?.id || '').trim();
      const origPath = String(extPath || hit?.path || '').trim();
      const extName = hit ? resolveExtDisplayName(hit) : (origPath ? path.basename(origPath) : targetId || '扩展');
      const extVersion = hit?.version || readExtManifest(hit).version || '';
      const extIcon = hit ? resolveExtIconDataUrl(hit) : '';
      const cwsId = inferCwsId(targetId, origPath);

      if (extApi && extApi.removeExtension && targetId) extApi.removeExtension(targetId);
      if (targetId) swLifecycleFired.delete(targetId);
      if (targetId && ctx.extPopupMeta && ctx.extPopupMeta.extId === targetId) ctx.closeExtPopupView?.();

      const userDataDir = app.getPath('userData');
      const preferredTrashName = path.basename(origPath || targetId || 'ext');
      const moveRes = moveManagedExtToTrash(origPath, userDataDir, preferredTrashName);

      ctx.store.trash = Array.isArray(ctx.store.trash) ? ctx.store.trash : [];
      const trashItem = {
        trashId: `ext_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`,
        type: 'extension',
        id: targetId,
        cwsId,
        name: extName,
        version: extVersion,
        icon: extIcon,
        origPath,
        trashPath: moveRes.trashPath,
        managed: moveRes.managed,
        deletedAt: Date.now(),
      };
      ctx.store.trash.unshift(trashItem);

      cleanupExtConfigRefs(targetId, origPath);
      ctx.saveStore?.();
      ctx.refreshNetAdBlockSessions?.();
      emitExtChanged('remove', targetId);
      return { ok: true, trashed: true, trashItem, pinnedExtensions: ctx.store.pinnedExtensions };
    } catch (err) {
      return { ok: false, error: err.message || '移除失败' };
    }
  });

  ipcMain.handle('ext:restore-trash', async (e, trashId) => {
    ctx.assertMainSender(e);
    try {
      const list = Array.isArray(ctx.store.trash) ? ctx.store.trash : [];
      const idx = list.findIndex(x => x && x.type === 'extension' && (x.trashId === trashId || x.id === trashId));
      if (idx < 0) return { ok: false, error: '回收站中未找到该扩展' };
      const item = list[idx];
      const userDataDir = app.getPath('userData');

      let loadDir = '';
      if (item.managed && item.trashPath) {
        const res = restoreManagedExtFromTrash(item.trashPath, item.origPath, userDataDir);
        if (!res.ok) return { ok: false, error: res.error || '恢复扩展目录失败' };
        loadDir = res.restoredPath;
      } else {
        loadDir = String(item.origPath || '').trim();
        if (!loadDir || !fs.existsSync(loadDir)) {
          return { ok: false, error: '原扩展目录已不存在，无法恢复' };
        }
      }

      const manifestDir = findManifestDir(loadDir) || loadDir;
      const ses = session.fromPartition(ctx.PARTITION);
      const extApi = ses.extensions || ses;
      if (!extApi || !extApi.loadExtension) return { ok: false, error: '当前内核不支持扩展加载' };
      const ext = await extApi.loadExtension(manifestDir, { allowFileAccess: true });

      ctx.store.chromeExtensions = Array.isArray(ctx.store.chromeExtensions) ? ctx.store.chromeExtensions : [];
      if (!ctx.store.chromeExtensions.includes(manifestDir)) {
        ctx.store.chromeExtensions.push(manifestDir);
      }
      ctx.store.trash.splice(idx, 1);
      ctx.saveStore?.();
      ctx.refreshNetAdBlockSessions?.();
      emitExtChanged('restore-trash', ext.id);

      return { ok: true, ext: buildExtListItem(ext, '') };
    } catch (err) {
      return { ok: false, error: err?.message || '恢复失败' };
    }
  });

  ipcMain.handle('ext:purge-trash', async (e, trashId) => {
    ctx.assertMainSender(e);
    try {
      const list = Array.isArray(ctx.store.trash) ? ctx.store.trash : [];
      const idx = list.findIndex(x => x && x.type === 'extension' && (x.trashId === trashId || x.id === trashId));
      if (idx < 0) return { ok: false, error: '回收站中未找到该扩展' };
      const item = list[idx];
      const userDataDir = app.getPath('userData');

      let purgedFiles = false;
      if (item.managed === true) {
        purgedFiles = purgeManagedExtFiles(item.trashPath || item.origPath, userDataDir);
      }

      const ses = session.fromPartition(ctx.PARTITION);
      const clearedStorage = await purgeExtensionStorage(item.id, userDataDir, [ses]);

      ctx.store.trash.splice(idx, 1);
      cleanupExtConfigRefs(item.id, item.origPath);
      ctx.saveStore?.();
      ctx.refreshNetAdBlockSessions?.();
      emitExtChanged('purge-trash', item.id || '');
      return { ok: true, purgedFiles, clearedStorage };
    } catch (err) {
      return { ok: false, error: err?.message || '彻底删除失败' };
    }
  });

  function findManifestDir(rootDir, depth = 3) {
    if (!fs.existsSync(rootDir)) return '';
    if (fs.existsSync(path.join(rootDir, 'manifest.json'))) return rootDir;
    if (depth <= 0) return '';
    try {
      for (const ent of fs.readdirSync(rootDir, { withFileTypes: true })) {
        if (ent.isDirectory() && !ent.name.startsWith('__MACOSX') && !ent.name.startsWith('.')) {
          const hit = findManifestDir(path.join(rootDir, ent.name), depth - 1);
          if (hit) return hit;
        }
      }
    } catch {}
    return '';
  }

  function unzipArchive(zipPath, destDir) {
    return new Promise((resolve, reject) => {
      if (process.platform === 'win32') {
        const ps = [
          'Add-Type -AssemblyName System.IO.Compression.FileSystem;',
          '$zip = [System.IO.Compression.ZipFile]::OpenRead($env:PANVO_ZIP_PATH);',
          'try {',
          '  foreach ($e in $zip.Entries) {',
          '    $n = $e.FullName;',
          '    if ($n.StartsWith("/") -or $n.StartsWith("\\") -or $n -match "^[A-Za-z]:" -or $n -match "(^|[\\\\/])\\.\\.([\\\\/]|$)") { throw ("UNSAFE_PATH:" + $n) }',
          '  }',
          '} finally { $zip.Dispose() }',
          'if (Test-Path -LiteralPath $env:PANVO_DEST_DIR) { Remove-Item -LiteralPath $env:PANVO_DEST_DIR -Recurse -Force }',
          'New-Item -ItemType Directory -Path $env:PANVO_DEST_DIR -Force | Out-Null;',
          'Expand-Archive -LiteralPath $env:PANVO_ZIP_PATH -DestinationPath $env:PANVO_DEST_DIR -Force;'
        ].join(' ');
        execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps], {
          timeout: 30000,
          windowsHide: true,
          env: { ...process.env, PANVO_ZIP_PATH: zipPath, PANVO_DEST_DIR: destDir },
        }, (err, _out, stderr) => {
          if (!err) return resolve();
          const detail = String(stderr || err.message || '');
          if (detail.includes('UNSAFE_PATH:')) return reject(new Error('压缩包包含不安全路径'));
          reject(err);
        });
        return;
      }
      execFile('/usr/bin/unzip', ['-Z1', zipPath], { timeout: 15000, maxBuffer: 8 * 1024 * 1024 }, (listErr, stdout) => {
        if (listErr || !stdout) return reject(new Error('无法校验压缩包内容'));
        const entries = String(stdout).split(/\r?\n/).filter(Boolean);
        for (const entry of entries) {
          if (entry.startsWith('/') || entry.startsWith('\\') || /(^|[\/\\])\.\.([\/\\]|$)/.test(entry)) {
            return reject(new Error('压缩包包含不安全路径: ' + entry.slice(0, 80)));
          }
        }
        fs.rmSync(destDir, { recursive: true, force: true });
        fs.mkdirSync(destDir, { recursive: true });
        execFile('/usr/bin/ditto', ['-xk', zipPath, destDir], { timeout: 30000 }, err => {
          if (!err) return resolve();
          execFile('/usr/bin/unzip', ['-o', '-q', zipPath, '-d', destDir], { timeout: 30000 }, err2 => {
            if (!err2) resolve(); else reject(err2);
          });
        });
      });
    });
  }

  ipcMain.handle('ext:categories', () => EXT_STORE_CATEGORIES);
  ipcMain.handle('ext:catalog', () => {
    const ses = session.fromPartition(ctx.PARTITION);
    const extApi = ses.extensions || ses;
    const loaded = extApi && extApi.getAllExtensions ? extApi.getAllExtensions() : [];
    const userDataDir = app.getPath('userData');
    const extRoot = path.join(userDataDir, 'extensions');

    warmCwsCatalogIcons(CURATED_CWS_CATALOG, userDataDir, () => {
      emitExtChanged('icon-cache', '');
    }, {
      fetchImpl: (url, init) => net.fetch(url, { ...(init || {}), session: ses }),
    });

    const normPath = p => {
      const resolved = path.resolve(String(p || ''));
      return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
    };

    return CURATED_CWS_CATALOG.map(item => {
      const dirPrefix = normPath(path.join(extRoot, item.id));
      const cwsDirPrefix = item.cwsId ? normPath(path.join(extRoot, 'cws-' + item.cwsId)) : '';
      const hit = loaded.find(x => {
        if (item.cwsId && x.id && x.id.toLowerCase() === item.cwsId.toLowerCase()) return true;
        if (x.path) {
          const xp = normPath(x.path);
          if (xp === dirPrefix || xp.startsWith(dirPrefix + path.sep)) return true;
          if (cwsDirPrefix && (xp === cwsDirPrefix || xp.startsWith(cwsDirPrefix + path.sep))) return true;
        }
        return !!(x.name && x.name.toLowerCase().includes(item.name.split('（')[0].toLowerCase()));
      });
      const localIcon = hit ? resolveExtIconDataUrl(hit) : '';
      const iconDataUrl = localIcon || readCachedCwsIconDataUrl(item.cwsId, userDataDir) || '';
      const hasSidePanel = hit
        ? Boolean(getSidePanelPathFromManifest(readExtManifest(hit), hit.path))
        : Boolean(item.supportsSidePanel);
      return {
        ...item,
        source: 'chrome-web-store',
        hasSidePanel,
        iconDataUrl,
        installed: !!hit,
        loadedId: hit?.id || '',
        loadedPath: hit?.path || '',
        version: hit?.version || '',
      };
    });
  });

  ipcMain.handle('ext:install-cws', async (e, idOrUrl) => {
    ctx.assertMainSender(e);
    const extId = extractCwsExtensionId(idOrUrl);
    if (!extId) {
      return { ok: false, error: '请输入有效的 Chrome 应用商店链接或 32 位扩展 ID' };
    }
    if (activeExtInstalls.has(extId)) {
      return await activeExtInstalls.get(extId).promise;
    }
    const state = {
      cwsId: extId,
      stage: 'downloading',
      percent: 0,
      receivedBytes: 0,
      totalBytes: 0,
      startedAt: Date.now(),
    };
    const updateState = (patch) => {
      Object.assign(state, patch);
      const entry = activeExtInstalls.get(extId);
      if (entry) Object.assign(entry, state);
      emitExtInstallProgress({ ...state });
    };
    const runInstall = (async () => {
      try {
        const ses = session.fromPartition(ctx.PARTITION);
        const crxUrl = buildCwsCrxDownloadUrl(extId, process.versions.chrome || '136.0.0.0');
        const dlRes = await net.fetch(crxUrl, {
          session: ses,
          headers: {
            'User-Agent': ctx.DESKTOP_UA || 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/136.0.0.0 Safari/537.36',
          },
        });
        if (!dlRes.ok || dlRes.status === 204) {
          throw new Error(dlRes.status === 204
            ? 'Chrome 商店未提供该扩展的可用安装包（可能已下架或暂不支持当前内核）'
            : `Chrome 商店下载失败 HTTP ${dlRes.status}（请检查网络或代理设置）`);
        }
        const totalBytes = Number(dlRes.headers?.get?.('content-length') || 0) || 0;
        updateState({ stage: 'downloading', percent: 2, receivedBytes: 0, totalBytes });

        let rawBuf;
        if (dlRes.body && typeof dlRes.body.getReader === 'function') {
          const reader = dlRes.body.getReader();
          const chunks = [];
          let received = 0;
          let lastEmit = 0;
          while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            if (value && value.byteLength) {
              chunks.push(Buffer.from(value.buffer, value.byteOffset, value.byteLength));
              received += value.byteLength;
              const now = Date.now();
              if (now - lastEmit >= 80) {
                lastEmit = now;
                const pct = totalBytes > 0
                  ? Math.min(72, Math.max(2, Math.round(2 + (received / totalBytes) * 70)))
                  : Math.min(68, Math.max(2, Math.round(2 + 66 * (1 - Math.exp(-received / (1.5 * 1024 * 1024))))));
                updateState({ stage: 'downloading', percent: pct, receivedBytes: received, totalBytes });
              }
            }
          }
          rawBuf = Buffer.concat(chunks);
          updateState({ stage: 'downloading', percent: 72, receivedBytes: rawBuf.length, totalBytes: totalBytes || rawBuf.length });
        } else {
          rawBuf = Buffer.from(await dlRes.arrayBuffer());
          updateState({ stage: 'downloading', percent: 72, receivedBytes: rawBuf.length, totalBytes: totalBytes || rawBuf.length });
        }

        const pubKey = extractCrxPublicKey(rawBuf, extId) || KNOWN_CWS_PUBLIC_KEYS[extId] || '';
        const zipBuf = stripCrxHeader(rawBuf);
        const extRoot = path.join(app.getPath('userData'), 'extensions');
        fs.mkdirSync(extRoot, { recursive: true });
        const destDir = path.join(extRoot, `cws-${extId}`);
        updateState({ stage: 'extracting', percent: 74 });
        try {
          await extractZipBuffer(zipBuf, destDir, ({ done, total }) => {
            const pct = total > 0 ? Math.min(92, Math.max(74, Math.round(74 + (done / total) * 18))) : 92;
            updateState({ stage: 'extracting', percent: pct });
          });
        } catch (zipErr) {
          if (zipErr?.code !== 'UNSUPPORTED_ZIP_METHOD') throw zipErr;
          const zipPath = path.join(extRoot, `cws-${extId}.zip`);
          fs.writeFileSync(zipPath, zipBuf);
          try {
            await unzipArchive(zipPath, destDir);
          } finally {
            try { fs.unlinkSync(zipPath); } catch {}
          }
        }

        updateState({ stage: 'loading', percent: 94 });
        const manifestDir = findManifestDir(destDir);
        if (!manifestDir) throw new Error('扩展包中未找到 manifest.json');
        if (pubKey) injectManifestKeyIfMissing(manifestDir, pubKey);
        let manifest = {};
        try { manifest = JSON.parse(fs.readFileSync(path.join(manifestDir, 'manifest.json'), 'utf8')); } catch {}
        const extApi = ses.extensions || ses;
        const ext = await extApi.loadExtension(manifestDir, { allowFileAccess: true });
        ctx.wireExtCompatServiceWorkers?.();
        setTimeout(() => ctx.wireExtCompatServiceWorkers?.(), 250);
        if (!ctx.store.chromeExtensions.includes(manifestDir)) {
          ctx.store.chromeExtensions.push(manifestDir);
          ctx.saveStore();
        }
        ctx.refreshNetAdBlockSessions?.();
        activeExtInstalls.delete(extId);
        emitExtInstallProgress({ cwsId: extId, stage: 'done', percent: 100 });
        emitExtChanged('install-cws', ext.id);
        const sidePanelPath = getSidePanelPathFromManifest(manifest, manifestDir);
        return {
          ok: true,
          id: ext.id,
          cwsId: extId,
          name: resolveExtDisplayName(ext),
          version: ext.version || manifest.version || '',
          path: manifestDir,
          sidePanelPath,
        };
      } catch (err) {
        const errMsg = err?.message || 'Chrome 商店扩展安装失败（请检查网络或代理设置）';
        activeExtInstalls.delete(extId);
        emitExtInstallProgress({ cwsId: extId, stage: 'error', percent: 0, error: errMsg });
        return {
          ok: false,
          error: errMsg,
        };
      }
    })();
    activeExtInstalls.set(extId, { ...state, promise: runInstall });
    emitExtInstallProgress({ ...state });
    return await runInstall;
  });

  ipcMain.handle('ext:list-side-panel', () => {
    const ses = session.fromPartition(ctx.PARTITION);
    const extApi = ses.extensions || ses;
    const loaded = extApi && extApi.getAllExtensions ? extApi.getAllExtensions() : [];
    const out = [];
    for (const x of loaded) {
      const manifest = readExtManifest(x);
      const sp = getSidePanelPathFromManifest(manifest, x.path);
      if (!sp) continue;
      const sidePanelMap = ctx.store?.extSidePanelEnabled || {};
      const isMuse = isMuseExtensionObj(x, MUSE_CWS_ID);
      const spEnabled = Object.prototype.hasOwnProperty.call(sidePanelMap, x.id)
        ? Boolean(sidePanelMap[x.id])
        : (isMuse ? ctx.getMuseConfig?.().enabled !== false : false);
      out.push({
        id: x.id,
        name: resolveExtDisplayName(x),
        version: x.version || manifest?.version || '',
        sidePanelPath: sp,
        sidePanelUrl: `${EXT_SCHEME}${x.id}/${sp}`,
        path: x.path || '',
        sidePanelEnabled: spEnabled,
      });
    }
    return out;
  });

  async function handleOpenSidePanel(_e, extId, opts = {}) {
    const ses = session.fromPartition(ctx.PARTITION);
    const extApi = ses.extensions || ses;
    const loaded = extApi && extApi.getAllExtensions ? extApi.getAllExtensions() : [];
    const targetId = String(extId || '').trim();
    const hit = loaded.find((x) => x.id === targetId) || null;
    if (!hit) return { ok: false, error: '未找到对应的已安装扩展' };
    const manifest = readExtManifest(hit);
    const relPath = String(opts?.path || getSidePanelPathFromManifest(manifest, hit.path) || 'panel/index.html').replace(/^\/+/, '');
    const panelUrl = `${EXT_SCHEME}${hit.id}/${relPath}`;
    const sidePanelMap = ctx.store?.extSidePanelEnabled || {};
    if (Object.prototype.hasOwnProperty.call(sidePanelMap, hit.id) && sidePanelMap[hit.id] === false) {
      if (ctx.extPopupView && ctx.extPopupMeta?.extId === hit.id) {
        return { ok: true, id: hit.id, url: panelUrl, sidePanelDisabled: true };
      }
      if (typeof ctx.openExtPopupView === 'function') {
        const ok = Boolean(ctx.openExtPopupView({ winId: ctx.focusedId || null, extId: hit.id, url: panelUrl, name: resolveExtDisplayName(hit) }));
        return { ok, id: hit.id, url: panelUrl, sidePanelDisabled: true };
      }
      return { ok: false, error: '该扩展已关闭扩展小窗' };
    }
    if (typeof ctx.openExtSidePanel === 'function') {
      await ctx.openExtSidePanel(hit.id, { ...opts, url: panelUrl, path: relPath, name: resolveExtDisplayName(hit) });
      return { ok: true, id: hit.id, url: panelUrl };
    }
    if (typeof ctx.toggleExtDrawer === 'function') {
      await ctx.toggleExtDrawer({ extId: hit.id, url: panelUrl, forceOpen: true });
      return { ok: true, id: hit.id, url: panelUrl };
    }
    if (typeof ctx.openMuseDrawer === 'function') {
      await ctx.openMuseDrawer();
      return { ok: true, id: hit.id, url: panelUrl };
    }
    return { ok: false, error: '宿主侧边栏尚未就绪' };
  }
  ipcMain.handle('ext:open-side-panel', handleOpenSidePanel);

  const extSessionStorage = new Map();
  function broadcastExtSessionStorageChanged(extId, changes, originId) {
    if (!extId || !changes || !Object.keys(changes).length) return;
    const prefix = `${EXT_SCHEME}${String(extId).toLowerCase()}/`;
    const payload = { extId, changes, originId: originId || '' };
    try {
      for (const wc of webContents.getAllWebContents?.() || []) {
        if (!wc || wc.isDestroyed()) continue;
        if (String(wc.getURL?.() || '').toLowerCase().startsWith(prefix)) {
          try { wc.send('ext:session-storage-changed', payload); } catch {}
        }
      }
    } catch {}
    try {
      const ses = session.fromPartition(ctx.PARTITION);
      const running = ses?.serviceWorkers?.getAllRunning?.();
      if (running && typeof running === 'object') {
        for (const vid of Object.keys(running)) {
          const sw = ses.serviceWorkers.getWorkerFromVersionID?.(Number(vid));
          const swScope = String(sw?.scope || running[vid]?.scope || '').toLowerCase();
          if (swScope.startsWith(prefix) && typeof sw?.ipc?.send === 'function') {
            try { sw.ipc.send('ext:session-storage-changed', payload); } catch {}
          }
        }
      }
    } catch {}
  }
  function handleSessionStorage(_e, payload = {}) {
    const extId = String(payload.extId || 'default');
    const originId = String(payload.originId || '');
    if (!extSessionStorage.has(extId)) extSessionStorage.set(extId, new Map());
    const store = extSessionStorage.get(extId);
    const op = payload.op;
    if (op === 'get') {
      const keys = payload.keys;
      const res = {};
      if (keys == null) {
        for (const [k, v] of store.entries()) res[k] = v;
      } else if (typeof keys === 'string') {
        if (store.has(keys)) res[keys] = store.get(keys);
      } else if (Array.isArray(keys)) {
        for (const k of keys) if (store.has(k)) res[k] = store.get(k);
      } else if (typeof keys === 'object') {
        for (const [k, defVal] of Object.entries(keys)) res[k] = store.has(k) ? store.get(k) : defVal;
      }
      return res;
    }
    if (op === 'set') {
      const changes = {};
      const items = payload.items && typeof payload.items === 'object' ? payload.items : {};
      for (const [k, v] of Object.entries(items)) {
        changes[k] = { oldValue: store.get(k), newValue: v };
        store.set(k, v);
      }
      broadcastExtSessionStorageChanged(extId, changes, originId);
      return changes;
    }
    if (op === 'remove') {
      const list = Array.isArray(payload.keys) ? payload.keys : [payload.keys];
      const changes = {};
      for (const k of list) {
        if (store.has(k)) {
          changes[k] = { oldValue: store.get(k), newValue: undefined };
          store.delete(k);
        }
      }
      broadcastExtSessionStorageChanged(extId, changes, originId);
      return changes;
    }
    if (op === 'clear') {
      const changes = {};
      for (const [k, v] of store.entries()) {
        changes[k] = { oldValue: v, newValue: undefined };
      }
      store.clear();
      broadcastExtSessionStorageChanged(extId, changes, originId);
      return changes;
    }
    return {};
  }
  ipcMain.handle('ext:session-storage', handleSessionStorage);

  const isHttpWebUrl = (u) => /^https?:\/\//i.test(String(u || ''));
  function resolveCallerExtId(e, fallbackExtId = '') {
    try {
      const rawUrl = String(
        e?.senderFrame?.url
        || (typeof e?.sender?.getURL === 'function' ? e.sender.getURL() : '')
        || e?.serviceWorker?.scope
        || e?.sender?.scope
        || ''
      ).trim();
      const m = rawUrl.match(/^chrome-extension:\/\/([a-z0-9_-]{8,64})(?:\/|$)/i);
      if (m) return m[1];
    } catch {}
    return String(fallbackExtId || '').trim();
  }
  function getUsableHttpWebEntries(scopeOpts = {}) {
    if (!ctx.wins || typeof ctx.wins.entries !== 'function') return [];
    const isolatedAiExtId = String(scopeOpts?.isolatedAiExtId || '').trim();
    let wantPid = '';
    let wantOwner = '';
    if (isolatedAiExtId) {
      const asstCtx = ctx.resolveAssistantContext?.(isolatedAiExtId) || null;
      wantPid = String(asstCtx?.profileId || '').trim();
      wantOwner = String(asstCtx?.ownerClientId || '').trim().toLowerCase();
    }
    const list = [];
    for (const [winId, entry] of ctx.wins.entries()) {
      if (!entry || entry.sleeping) continue;
      if (isolatedAiExtId) {
        if (!entry.aiManaged) continue;
        const matchPid = wantPid && entry.profileId === wantPid;
        const matchOwner = wantOwner && String(entry.aiOwnerClientId || '').toLowerCase() === wantOwner;
        if (!matchPid && !matchOwner) continue;
      } else if (entry.aiManaged) {
        continue;
      }
      const wc = entry.view?.webContents;
      if (!wc || wc.isDestroyed()) continue;
      if (ctx.win && !ctx.win.isDestroyed() && wc === ctx.win.webContents) continue;
      if (ctx.extPopupView && !ctx.extPopupView.webContents?.isDestroyed?.() && wc === ctx.extPopupView.webContents) continue;
      const url = String(wc.getURL?.() || entry.url || '');
      if (!isolatedAiExtId && !isHttpWebUrl(url)) continue;
      if (isolatedAiExtId && !isHttpWebUrl(url) && url !== 'about:blank') continue;
      list.push({ winId, entry });
    }
    return list;
  }
  function resolveActiveHttpWebEntry(entries) {
    const list = entries || getUsableHttpWebEntries();
    if (!list.length) return null;
    const lookupById = (id) => {
      if (id == null || id === '') return null;
      return list.find(item => item.winId === id || String(item.winId) === String(id) || item.entry.id === id || String(item.entry.id) === String(id)) || null;
    };
    const byPopup = lookupById(ctx.extPopupMeta?.winId);
    if (byPopup) return byPopup;
    const byFocus = lookupById(ctx.focusedId);
    if (byFocus) return byFocus;
    const visible = list.filter(item => item.entry.visible !== false && !item.entry.minimized && !item.entry.incognito);
    const pool = (visible.length ? visible : list).slice();
    pool.sort((a, b) => (Number(b.entry.lastActiveAt) || Number(b.entry.z) || 0) - (Number(a.entry.lastActiveAt) || Number(a.entry.z) || 0));
    return pool[0] || null;
  }
  function toChromeTabDetails(item, index, isActive) {
    const entry = item?.entry || item;
    const wc = entry.view.webContents;
    const committedUrl = String(wc.getURL?.() || '');
    const url = committedUrl || String(entry.url || '');
    const pendingUrl = entry.loading
      ? String(entry.pendingUrl || (entry.url && committedUrl && entry.url !== committedUrl ? entry.url : '')).trim()
      : '';
    return {
      id: wc.id,
      windowId: ctx.win && !ctx.win.isDestroyed() ? ctx.win.id : 1,
      index,
      active: Boolean(isActive),
      highlighted: Boolean(isActive),
      selected: Boolean(isActive),
      pinned: false,
      incognito: Boolean(entry.incognito),
      url,
      ...(pendingUrl ? { pendingUrl } : {}),
      title: String(wc.getTitle?.() || entry.title || ''),
      favIconUrl: String(entry.favicon || ''),
      status: entry.loading ? 'loading' : 'complete',
      audible: Boolean(entry.audible),
      mutedInfo: { muted: Boolean(entry.muted) },
      width: Number(entry.bounds?.width) || 1280,
      height: Number(entry.bounds?.height) || 800,
    };
  }
  function matchTabUrlPattern(url, patterns) {
    const list = Array.isArray(patterns) ? patterns : [patterns];
    return list.some((pat) => {
      const p = String(pat || '').trim();
      if (!p || p === '<all_urls>' || p === '*://*/*') return true;
      try {
        const escaped = p.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*');
        return new RegExp('^' + escaped + '$', 'i').test(url);
      } catch {
        return url.includes(p);
      }
    });
  }
  const PANVO_FALLBACK_TAB_ID = 900001;
  function buildFallbackTabDetails() {
    return {
      id: PANVO_FALLBACK_TAB_ID,
      windowId: ctx.win && !ctx.win.isDestroyed() ? ctx.win.id : 1,
      index: 0,
      active: true,
      highlighted: true,
      selected: true,
      pinned: false,
      incognito: false,
      url: 'about:blank',
      title: '新标签页',
      favIconUrl: '',
      status: 'complete',
      audible: false,
      mutedInfo: { muted: false },
      width: 1280,
      height: 800,
    };
  }
  function handleTabsQuery(_e, queryInfo = {}) {
    const q = queryInfo && typeof queryInfo === 'object' ? queryInfo : {};
    const callerExtId = resolveCallerExtId(_e, q.extId);
    const isIsolatedAi = Boolean(callerExtId && typeof ctx.isIsolatedAiExtension === 'function' && ctx.isIsolatedAiExtension(callerExtId));
    let entries = getUsableHttpWebEntries(isIsolatedAi ? { isolatedAiExtId: callerExtId } : {});
    if (!entries.length && isIsolatedAi && q.active !== false && typeof ctx.ensureIsolatedAiBlankTab === 'function') {
      ctx.ensureIsolatedAiBlankTab(callerExtId);
      entries = getUsableHttpWebEntries({ isolatedAiExtId: callerExtId });
    }
    if (!entries.length) {
      if (isIsolatedAi) return [];
      if (q.active === false || q.highlighted === false || q.audible === true) return [];
      if (q.status && q.status !== 'complete') return [];
      const fb = buildFallbackTabDetails();
      if (q.url && !matchTabUrlPattern(fb.url, q.url)) return [];
      return [fb];
    }
    const activeItem = resolveActiveHttpWebEntry(entries);
    let tabs = entries.map((item, idx) => toChromeTabDetails(item, idx, item === activeItem));
    if (q.active === true) tabs = tabs.filter(t => t.active);
    else if (q.active === false) tabs = tabs.filter(t => !t.active);
    if (q.highlighted === true) tabs = tabs.filter(t => t.highlighted);
    else if (q.highlighted === false) tabs = tabs.filter(t => !t.highlighted);
    if (q.audible === true) tabs = tabs.filter(t => t.audible);
    else if (q.audible === false) tabs = tabs.filter(t => !t.audible);
    if (q.url) tabs = tabs.filter(t => matchTabUrlPattern(t.url, q.url));
    if (q.status) tabs = tabs.filter(t => t.status === q.status);
    tabs.sort((a, b) => (b.active ? 1 : 0) - (a.active ? 1 : 0));
    return tabs;
  }
  function handleTabsGet(_e, tabId) {
    const callerExtId = resolveCallerExtId(_e);
    const isIsolatedAi = Boolean(callerExtId && typeof ctx.isIsolatedAiExtension === 'function' && ctx.isIsolatedAiExtension(callerExtId));
    const entries = getUsableHttpWebEntries(isIsolatedAi ? { isolatedAiExtId: callerExtId } : {});
    const numId = Number(tabId);
    if (!entries.length) {
      if (isIsolatedAi) return null;
      return numId === PANVO_FALLBACK_TAB_ID ? buildFallbackTabDetails() : null;
    }
    const hit = entries.find(item => item.entry.view?.webContents?.id === numId || item.winId === tabId || String(item.winId) === String(tabId) || item.entry.id === tabId || String(item.entry.id) === String(tabId));
    if (!hit) return null;
    const activeItem = resolveActiveHttpWebEntry(entries);
    return toChromeTabDetails(hit, entries.indexOf(hit), hit === activeItem);
  }
  async function handleScriptingExec(_e, payload = {}) {
    const op = String(payload.op || 'executeScript');
    const target = payload.target && typeof payload.target === 'object' ? payload.target : {};
    const callerExtId = resolveCallerExtId(_e, payload.extId);
    const isIsolatedAi = Boolean(callerExtId && typeof ctx.isIsolatedAiExtension === 'function' && ctx.isIsolatedAiExtension(callerExtId));
    const entries = getUsableHttpWebEntries(isIsolatedAi ? { isolatedAiExtId: callerExtId } : {});
    let hit = null;
    if (target.tabId != null) {
      const numId = Number(target.tabId);
      hit = entries.find(item => item.entry.view?.webContents?.id === numId || item.winId === target.tabId || item.entry.id === target.tabId) || null;
    } else {
      hit = resolveActiveHttpWebEntry(entries);
    }
    const entry = hit?.entry || null;
    const wc = entry?.view?.webContents;
    if (!wc || wc.isDestroyed()) {
      return {
        ok: false,
        error: isIsolatedAi
          ? 'FORBIDDEN: AI 隔离扩展仅允许访问自身隔离容器内的标签页，禁止访问个人窗口'
          : 'Cannot access target tab: no active HTTP(S) web page',
      };
    }
    const targetUrl = String(wc.getURL?.() || entry.url || '');
    if (!isHttpWebUrl(targetUrl)) {
      return { ok: false, error: 'Cannot access a non-http(s) URL' };
    }
    const readExtFiles = (files) => {
      if (!Array.isArray(files) || !files.length) return [];
      const ses = session.fromPartition(ctx.PARTITION);
      const extApi = ses.extensions || ses;
      const all = extApi && extApi.getAllExtensions ? extApi.getAllExtensions() : [];
      const extObj = all.find(x => x.id === payload.extId) || null;
      if (!extObj || !extObj.path) throw new Error('Extension not found for file injection');
      const contents = [];
      for (const rel of files) {
        const cleanRel = String(rel || '').replace(/^\/+/, '');
        const full = path.resolve(extObj.path, cleanRel);
        if (!isStrictlyInsideDir(full, extObj.path) || !fs.existsSync(full)) {
          throw new Error(`Extension asset not found: ${cleanRel}`);
        }
        contents.push(fs.readFileSync(full, 'utf8'));
      }
      return contents;
    };
    try {
      if (op === 'insertCSS') {
        const parts = [];
        if (typeof payload.css === 'string' && payload.css) parts.push(payload.css);
        if (Array.isArray(payload.files) && payload.files.length) parts.push(...readExtFiles(payload.files));
        for (const css of parts) { await wc.insertCSS(css); }
        return { ok: true };
      }
      if (op === 'removeCSS') {
        return { ok: true };
      }
      const world = String(payload.world || 'ISOLATED').toUpperCase();
      if (world !== 'MAIN') {
        return { ok: false, error: 'Fallback scripting.executeScript cannot execute ISOLATED extension scripts in MAIN world' };
      }
      const scripts = [];
      if (typeof payload.funcSource === 'string' && payload.funcSource.trim()) {
        const argsJson = JSON.stringify(Array.isArray(payload.args) ? payload.args : []);
        scripts.push(`((...__panvoArgs) => (${payload.funcSource})(...__panvoArgs))(...${argsJson})`);
      } else if (Array.isArray(payload.files) && payload.files.length) {
        scripts.push(...readExtFiles(payload.files));
      } else if (typeof payload.code === 'string' && payload.code) {
        scripts.push(payload.code);
      }
      if (!scripts.length) return { ok: true, results: [] };
      const frames = [];
      if (target.allFrames && wc.mainFrame?.framesInSubtree) {
        for (const f of wc.mainFrame.framesInSubtree) {
          try {
            if (f && !f.isDestroyed() && isHttpWebUrl(f.url)) frames.push(f);
          } catch {}
        }
      }
      const results = [];
      if (frames.length) {
        for (let i = 0; i < frames.length; i++) {
          let lastRes;
          for (const src of scripts) lastRes = await frames[i].executeJavaScript(src, true);
          results.push({ frameId: i, result: lastRes });
        }
      } else {
        let lastRes;
        for (const src of scripts) lastRes = await wc.executeJavaScript(src, true);
        results.push({ frameId: 0, result: lastRes });
      }
      return { ok: true, results };
    } catch (err) {
      return { ok: false, error: err?.message || 'Scripting execution failed' };
    }
  }
  async function handleTabsCreate(_e, payload = {}) {
    const extId = resolveCallerExtId(_e, payload?.extId);
    const rawUrl = String(payload?.url || '').trim();
    const active = payload?.active !== false;
    let resolvedUrl = rawUrl;
    if (rawUrl) {
      try {
        const base = extId ? `${EXT_SCHEME}${extId}/` : 'https://localhost/';
        resolvedUrl = new URL(rawUrl, base).href;
      } catch {
        return { ok: false, error: 'Invalid URL' };
      }
      if (!/^(?:https?:|chrome-extension:)\/\//i.test(resolvedUrl)) {
        return { ok: false, error: 'Blocked URL protocol' };
      }
    } else {
      resolvedUrl = 'about:blank';
    }
    try {
      if (typeof ctx.openExtensionUrlTab !== 'function') {
        return { ok: false, error: 'Host tab creator unavailable (cannot obtain real webContents.id)' };
      }
      const tab = await ctx.openExtensionUrlTab(resolvedUrl, { active, extId, sender: _e?.sender });
      if (!tab || !Number.isInteger(tab.id) || tab.id <= 0) {
        return { ok: false, error: 'Failed to create tab with real webContents.id' };
      }
      ctx.logger?.info?.('ext', 'tabs-create ok', { extId, url: resolvedUrl, tabId: tab.id });
      return { ok: true, tab };
    } catch (err) {
      ctx.logger?.warn?.('ext', 'tabs-create failed', { extId, url: resolvedUrl, error: String(err?.message || err) });
      return { ok: false, error: err?.message || 'tabs.create failed' };
    }
  }
  async function handleOpenOptions(_e, extIdRaw = '') {
    const extId = resolveCallerExtId(_e, extIdRaw);
    if (!extId) return { ok: false, error: 'Missing extension id' };
    try {
      const ses = session.fromPartition(ctx.PARTITION);
      const extApi = ses?.extensions || ses;
      const ext = extApi?.getExtension?.(extId)
        || (extApi?.getAllExtensions?.() || []).find(x => x && x.id === extId);
      if (!ext) return { ok: false, error: 'Extension not found' };
      const manifest = readExtManifest(ext);
      const rawPage = manifest?.options_ui?.page || manifest?.options_page || '';
      if (!rawPage) return { ok: false, error: 'No options page declared' };
      const cleanPage = String(rawPage).replace(/^(?:\.\/|\/)+/, '');
      const url = `${EXT_SCHEME}${ext.id}/${cleanPage}`;
      ctx.logger?.info?.('ext', 'open-options ok', { extId, url });
      if (ctx.win && !ctx.win.isDestroyed()) {
        ctx.win.webContents.send('open-window', { url, forceNew: true });
        setTimeout(() => { ctx.closeUnpinnedExtPopup?.(); }, 80);
      } else if (typeof ctx.openExtensionUrlTab === 'function') {
        await ctx.openExtensionUrlTab(url, { active: true });
      }
      return { ok: true, url };
    } catch (err) {
      ctx.logger?.warn?.('ext', 'open-options failed', { extId, error: String(err?.message || err) });
      return { ok: false, error: err?.message || 'openOptionsPage failed' };
    }
  }
  // Real chrome.downloads implementation for extensions (SingleFile, etc.)
  let nextExtDownloadId = 1;
  const extDownloadsMap = new Map();
  function resolveDefaultDownloadDir() {
    const customDir = String(ctx.store?.settings?.downloadDir || '').trim();
    if (customDir && fs.existsSync(customDir)) return customDir;
    try { return app.getPath('downloads'); } catch { return app.getPath('userData'); }
  }
  function sanitizeDownloadRelPath(rawName, fallbackUrl, mimeType) {
    let raw = String(rawName || '').trim().replace(/\\/g, '/').replace(/^\/+/, '');
    if (!raw) {
      try {
        if (/^https?:\/\//i.test(String(fallbackUrl || ''))) {
          const u = new URL(fallbackUrl);
          raw = decodeURIComponent(path.basename(u.pathname || '') || '');
        }
      } catch {}
    }
    const segs = raw.split('/').map(s => s.replace(/[<>:"|?*\x00-\x1f]/g, '_').trim()).filter(s => s && s !== '.' && s !== '..');
    let rel = segs.join(path.sep);
    if (!rel) {
      const ext = /html/i.test(String(mimeType || '')) ? '.html'
        : /json/i.test(String(mimeType || '')) ? '.json'
        : /pdf/i.test(String(mimeType || '')) ? '.pdf'
        : /png/i.test(String(mimeType || '')) ? '.png'
        : /jpe?g/i.test(String(mimeType || '')) ? '.jpg'
        : /plain|text/i.test(String(mimeType || '')) ? '.txt'
        : '';
      rel = `download-${Date.now()}${ext}`;
    }
    return rel;
  }
  function allocateDownloadPath(baseDir, relPath, conflictAction = 'uniquify') {
    const abs = path.resolve(baseDir, relPath);
    const rootWithSep = path.resolve(baseDir) + path.sep;
    const safeAbs = (abs === path.resolve(baseDir) || abs.startsWith(rootWithSep))
      ? abs
      : path.join(baseDir, path.basename(relPath) || `download-${Date.now()}`);
    fs.mkdirSync(path.dirname(safeAbs), { recursive: true });
    if (conflictAction === 'overwrite' || !fs.existsSync(safeAbs)) return safeAbs;
    const dir = path.dirname(safeAbs);
    const ext = path.extname(safeAbs);
    const stem = path.basename(safeAbs, ext);
    let n = 1;
    let candidate = path.join(dir, `${stem} (${n})${ext}`);
    while (fs.existsSync(candidate) && n < 9999) {
      candidate = path.join(dir, `${stem} (${++n})${ext}`);
    }
    return candidate;
  }
  function decodeDataUrl(dataUrl) {
    const str = String(dataUrl || '');
    const commaIdx = str.indexOf(',');
    if (!str.startsWith('data:') || commaIdx < 0) throw new Error('Invalid data URL');
    const meta = str.slice(5, commaIdx);
    const body = str.slice(commaIdx + 1);
    const isBase64 = /;base64$/i.test(meta) || meta.toLowerCase().includes(';base64;');
    const mime = meta.split(';')[0] || 'application/octet-stream';
    const buf = isBase64 ? Buffer.from(body, 'base64') : Buffer.from(decodeURIComponent(body), 'utf8');
    return { buf, mime };
  }
  function broadcastExtDownloadEvent(eventName, payload) {
    try {
      for (const wc of webContents.getAllWebContents?.() || []) {
        if (!wc || wc.isDestroyed()) continue;
        if (String(wc.getURL?.() || '').startsWith(EXT_SCHEME)) {
          try { wc.send('ext:downloads-event', { eventName, payload }); } catch {}
        }
      }
    } catch {}
    try {
      const ses = session.fromPartition(ctx.PARTITION);
      const running = ses?.serviceWorkers?.getAllRunning?.();
      if (running && typeof running === 'object') {
        for (const vid of Object.keys(running)) {
          const sw = ses.serviceWorkers.getWorkerFromVersionID?.(Number(vid));
          const swScope = String(sw?.scope || running[vid]?.scope || '');
          if (swScope.startsWith(EXT_SCHEME) && typeof sw?.ipc?.send === 'function') {
            try { sw.ipc.send('ext:downloads-event', { eventName, payload }); } catch {}
          }
        }
      }
    } catch {}
  }
  const swLifecycleFired = new Set();
  function handleSwLifecycle(_e, payload = {}) {
    const extId = String(payload?.extId || '').trim();
    if (!extId) return { ok: false, shouldFire: false };
    if (swLifecycleFired.has(extId)) return { ok: true, shouldFire: false };
    swLifecycleFired.add(extId);
    const curVersion = String(payload?.version || '').trim();
    let reason = 'chrome_update';
    let previousVersion = '';
    if (ctx.store) {
      ctx.store.extInstalledVersions = ctx.store.extInstalledVersions && typeof ctx.store.extInstalledVersions === 'object'
        ? ctx.store.extInstalledVersions
        : {};
      const prev = ctx.store.extInstalledVersions[extId];
      if (!prev) {
        reason = 'install';
      } else if (curVersion && prev !== curVersion) {
        reason = 'update';
        previousVersion = String(prev);
      } else {
        reason = 'chrome_update';
      }
      if (curVersion && prev !== curVersion) {
        ctx.store.extInstalledVersions[extId] = curVersion;
        try { ctx.saveStore?.(); } catch {}
      }
    }
    return { ok: true, shouldFire: true, reason, previousVersion };
  }
  async function readBlobFromMatchingWebContents(blobUrl) {
    let targetOrigin = '';
    try {
      const inner = String(blobUrl || '').slice(5);
      targetOrigin = new URL(inner).origin;
    } catch {
      return null;
    }
    if (!targetOrigin || targetOrigin === 'null') return null;
    const candidates = [];
    if (ctx.wins && typeof ctx.wins.values === 'function') {
      for (const entry of ctx.wins.values()) {
        const wc = entry?.view?.webContents;
        if (wc && !wc.isDestroyed()) candidates.push(wc);
      }
    }
    try {
      for (const wc of webContents.getAllWebContents?.() || []) {
        if (wc && !wc.isDestroyed() && !candidates.includes(wc)) candidates.push(wc);
      }
    } catch {}
    for (const wc of candidates) {
      let wcOrigin = '';
      try { wcOrigin = new URL(String(wc.getURL?.() || '')).origin; } catch {}
      if (wcOrigin !== targetOrigin) continue;
      try {
        const res = await wc.executeJavaScript(`(async () => {
          try {
            const resp = await fetch(${JSON.stringify(blobUrl)});
            if (!resp.ok) return null;
            const ab = await resp.arrayBuffer();
            const u8 = new Uint8Array(ab);
            const chunk = 8192;
            let bin = '';
            for (let i = 0; i < u8.length; i += chunk) {
              bin += String.fromCharCode.apply(null, u8.subarray(i, i + chunk));
            }
            return { base64: btoa(bin), mime: resp.headers.get('content-type') || '' };
          } catch { return null; }
        })()`, true);
        if (res && typeof res.base64 === 'string' && res.base64.length > 0) {
          return { buf: Buffer.from(res.base64, 'base64'), mime: String(res.mime || '') };
        }
      } catch {}
    }
    return null;
  }
  async function handleDownloadsDownload(_e, payload = {}) {
    const url = String(payload?.url || '').trim();
    const blobBase64 = typeof payload?.blobBase64 === 'string' ? payload.blobBase64 : '';
    const mimeHint = String(payload?.mimeType || '').trim();
    const conflictAction = String(payload?.conflictAction || 'uniquify');
    if (!url && !blobBase64) return { ok: false, error: 'Missing download url' };
    if (!blobBase64 && !/^(?:https?:|data:|blob:)/i.test(url)) {
      return { ok: false, error: 'Unsupported download URL scheme' };
    }
    const baseDir = resolveDefaultDownloadDir();
    const relPath = sanitizeDownloadRelPath(payload?.filename, url, mimeHint);
    let targetPath = allocateDownloadPath(baseDir, relPath, conflictAction);
    const askSaveAs = payload?.saveAs === true || (payload?.saveAs !== false && ctx.store?.settings?.downloadAsk === true);
    if (askSaveAs && typeof dialog?.showSaveDialog === 'function') {
      try {
        const picked = await dialog.showSaveDialog(ctx.win && !ctx.win.isDestroyed() ? ctx.win : undefined, {
          defaultPath: targetPath,
        });
        if (picked.canceled || !picked.filePath) {
          return { ok: false, error: 'USER_CANCELED' };
        }
        targetPath = picked.filePath;
        fs.mkdirSync(path.dirname(targetPath), { recursive: true });
      } catch (err) {
        return { ok: false, error: err?.message || 'Save dialog failed' };
      }
    }
    const id = nextExtDownloadId++;
    const nowIso = new Date().toISOString();
    const rec = {
      id,
      url: url || 'blob:extension',
      finalUrl: url || 'blob:extension',
      filename: targetPath,
      mime: mimeHint || 'application/octet-stream',
      state: 'in_progress',
      paused: false,
      canResume: false,
      bytesReceived: 0,
      totalBytes: -1,
      fileSize: -1,
      exists: false,
      startTime: nowIso,
      endTime: '',
      danger: 'safe',
      byExtensionId: String(payload?.extId || ''),
    };
    extDownloadsMap.set(id, rec);

    try {
      let buf;
      let resolvedMime = rec.mime;
      if (blobBase64) {
        buf = Buffer.from(blobBase64, 'base64');
      } else if (url.startsWith('blob:')) {
        const blobRes = await readBlobFromMatchingWebContents(url);
        if (!blobRes || !blobRes.buf) throw new Error('Unable to read blob URL from source page');
        buf = blobRes.buf;
        if (blobRes.mime) resolvedMime = blobRes.mime;
      } else if (url.startsWith('data:')) {
        const dec = decodeDataUrl(url);
        buf = dec.buf;
        if (dec.mime) resolvedMime = dec.mime;
      } else {
        const ses = session.fromPartition(ctx.PARTITION);
        const resp = await net.fetch(url, { session: ses });
        if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
        const ct = resp.headers?.get?.('content-type');
        if (ct) resolvedMime = ct.split(';')[0].trim();
        buf = Buffer.from(await resp.arrayBuffer());
      }
      fs.writeFileSync(targetPath, buf);
      rec.mime = resolvedMime;
      rec.bytesReceived = buf.length;
      rec.totalBytes = buf.length;
      rec.fileSize = buf.length;
      rec.state = 'complete';
      rec.exists = true;
      rec.endTime = new Date().toISOString();
      if (ctx.store) {
        ctx.store.downloads = Array.isArray(ctx.store.downloads) ? ctx.store.downloads : [];
        ctx.store.downloads.unshift({
          id: `ext-${id}-${Date.now()}`,
          name: path.basename(targetPath),
          url: /^https?:\/\//i.test(url) ? url : `ext://${path.basename(targetPath)}`,
          state: 'completed',
          paused: false,
          canResume: false,
          received: buf.length,
          total: buf.length,
          speed: 0,
          path: targetPath,
          time: Date.now(),
        });
        ctx.saveStore?.();
        if (ctx.win && !ctx.win.isDestroyed()) {
          try { ctx.win.webContents.send('downloads', ctx.store.downloads); } catch {}
        }
      }
      // Emit onCreated & onChanged AFTER returning { ok: true, id } so extensions like SingleFile
      // have already recorded downloadId in their pending queue before completion arrives.
      setTimeout(() => broadcastExtDownloadEvent('onCreated', { ...rec, state: 'in_progress' }), 5);
      setTimeout(() => {
        broadcastExtDownloadEvent('onChanged', {
          id,
          filename: { current: targetPath },
          state: { previous: 'in_progress', current: 'complete' },
          endTime: { current: rec.endTime },
          exists: { previous: false, current: true },
        });
      }, 55);
      return { ok: true, id, filename: targetPath };
    } catch (err) {
      rec.state = 'interrupted';
      rec.error = String(err?.message || 'NETWORK_FAILED');
      rec.endTime = new Date().toISOString();
      setTimeout(() => broadcastExtDownloadEvent('onCreated', { ...rec, state: 'in_progress' }), 5);
      setTimeout(() => {
        broadcastExtDownloadEvent('onChanged', {
          id,
          state: { previous: 'in_progress', current: 'interrupted' },
          error: { current: rec.error },
        });
      }, 55);
      return { ok: false, error: rec.error };
    }
  }
  function handleDownloadsSearch(_e, query = {}) {
    const q = query && typeof query === 'object' ? query : {};
    let items = [...extDownloadsMap.values()].map(rec => ({
      ...rec,
      exists: rec.filename ? fs.existsSync(rec.filename) : false,
    }));
    if (q.id != null) items = items.filter(it => it.id === Number(q.id));
    if (q.url) items = items.filter(it => it.url === q.url || it.finalUrl === q.url);
    if (q.filename) items = items.filter(it => it.filename === q.filename);
    if (q.state) items = items.filter(it => it.state === q.state);
    if (typeof q.exists === 'boolean') items = items.filter(it => it.exists === q.exists);
    if (typeof q.limit === 'number' && q.limit > 0) items = items.slice(0, q.limit);
    return { ok: true, items };
  }
  function handleDownloadsShow(_e, downloadId) {
    const rec = extDownloadsMap.get(Number(downloadId));
    if (rec?.filename && fs.existsSync(rec.filename)) {
      try { shell.showItemInFolder(rec.filename); return { ok: true }; } catch {}
    }
    return { ok: false };
  }
  function handleDownloadsShowDefaultFolder() {
    try { shell.openPath(resolveDefaultDownloadDir()); return { ok: true }; } catch { return { ok: false }; }
  }
  function handleDownloadsOpen(_e, downloadId) {
    const rec = extDownloadsMap.get(Number(downloadId));
    if (rec?.filename && fs.existsSync(rec.filename)) {
      try { shell.openPath(rec.filename); return { ok: true }; } catch {}
    }
    return { ok: false };
  }
  function handleDownloadsCancel(_e, downloadId) {
    const rec = extDownloadsMap.get(Number(downloadId));
    if (rec && rec.state === 'in_progress') {
      rec.state = 'interrupted';
      rec.error = 'USER_CANCELED';
      broadcastExtDownloadEvent('onChanged', { id: rec.id, state: { previous: 'in_progress', current: 'interrupted' }, error: { current: 'USER_CANCELED' } });
    }
    return { ok: true };
  }
  function handleDownloadsErase(_e, query = {}) {
    const matched = handleDownloadsSearch(null, query).items || [];
    const ids = [];
    for (const it of matched) {
      extDownloadsMap.delete(it.id);
      ids.push(it.id);
      broadcastExtDownloadEvent('onErased', it.id);
    }
    return { ok: true, ids };
  }

  function handleCommandsGetAll(_e, extId) {
    const id = String(extId || '').trim();
    if (!id) return [];
    const ses = session.fromPartition(ctx.PARTITION);
    const extApi = ses?.extensions || ses;
    const hit = extApi?.getAllExtensions?.().find(x => x.id === id);
    if (!hit) return [];
    const manifestCmds = extractExtManifestCommands(hit);
    const pol = ctx.getExtPolicy?.(id) || {};
    return resolveExtCommands(manifestCmds, pol).map(c => ({
      name: c.name,
      description: c.description,
      shortcut: c.shortcut,
    }));
  }

  function dispatchExtCommand(extId, command, preferredWinId) {
    const id = String(extId || '').trim();
    const cmd = String(command || '').trim();
    if (!id || !cmd) return false;
    const prefix = `${EXT_SCHEME}${id}/`;
    const t = (preferredWinId != null ? ctx.wins?.get?.(preferredWinId) : null) || (ctx.focusedId != null ? ctx.wins?.get?.(ctx.focusedId) : null);
    const wcTab = t?.view?.webContents;
    const tabInfo = (wcTab && !wcTab.isDestroyed()) ? {
      id: wcTab.id,
      url: t.url || wcTab.getURL?.() || '',
      title: t.title || wcTab.getTitle?.() || '',
      active: true,
    } : undefined;
    const payload = { extId: id, command: cmd, tab: tabInfo };
    let sent = false;
    try {
      for (const wc of webContents.getAllWebContents?.() || []) {
        if (!wc || wc.isDestroyed()) continue;
        if (String(wc.getURL?.() || '').startsWith(prefix)) {
          try { wc.send('ext:command-triggered', payload); sent = true; } catch {}
        }
      }
    } catch {}
    try {
      const ses = session.fromPartition(ctx.PARTITION);
      const running = ses?.serviceWorkers?.getAllRunning?.();
      if (running && typeof running === 'object') {
        for (const vid of Object.keys(running)) {
          const sw = ses.serviceWorkers.getWorkerFromVersionID?.(Number(vid));
          const swScope = String(sw?.scope || running[vid]?.scope || '');
          if (swScope.startsWith(prefix) && typeof sw?.ipc?.send === 'function') {
            try { sw.ipc.send('ext:command-triggered', payload); sent = true; } catch {}
          }
        }
      }
    } catch {}
    return sent;
  }

  ipcMain.handle('ext:tabs-query', handleTabsQuery);
  ipcMain.handle('ext:tabs-get', handleTabsGet);
  ipcMain.handle('ext:tabs-create', handleTabsCreate);
  ipcMain.handle('ext:open-options', handleOpenOptions);
  ipcMain.handle('ext:sw-lifecycle', handleSwLifecycle);
  ipcMain.handle('ext:scripting-exec', handleScriptingExec);
  ipcMain.handle('ext:downloads-download', handleDownloadsDownload);
  ipcMain.handle('ext:downloads-search', handleDownloadsSearch);
  ipcMain.handle('ext:downloads-show', handleDownloadsShow);
  ipcMain.handle('ext:downloads-show-default-folder', handleDownloadsShowDefaultFolder);
  ipcMain.handle('ext:downloads-open', handleDownloadsOpen);
  ipcMain.handle('ext:downloads-cancel', handleDownloadsCancel);
  ipcMain.handle('ext:downloads-erase', handleDownloadsErase);
  ipcMain.handle('ext:commands-get-all', handleCommandsGetAll);

  // Electron 35+ MV3 Service Worker runs on its own sw.ipc channel; mirror compat IPC handlers there.
  const hookedCompatSw = new WeakSet();
  function wireCompatServiceWorkerIpc(sw) {
    if (!sw || hookedCompatSw.has(sw) || typeof sw.ipc?.handle !== 'function') return;
    hookedCompatSw.add(sw);
    try { sw.ipc.handle('ext:open-side-panel', handleOpenSidePanel); } catch {}
    try { sw.ipc.handle('ext:session-storage', handleSessionStorage); } catch {}
    try { sw.ipc.handle('ext:tabs-query', handleTabsQuery); } catch {}
    try { sw.ipc.handle('ext:tabs-get', handleTabsGet); } catch {}
    try { sw.ipc.handle('ext:tabs-create', handleTabsCreate); } catch {}
    try { sw.ipc.handle('ext:open-options', handleOpenOptions); } catch {}
    try { sw.ipc.handle('ext:sw-lifecycle', handleSwLifecycle); } catch {}
    try { sw.ipc.handle('ext:scripting-exec', handleScriptingExec); } catch {}
    try { sw.ipc.handle('ext:downloads-download', handleDownloadsDownload); } catch {}
    try { sw.ipc.handle('ext:downloads-search', handleDownloadsSearch); } catch {}
    try { sw.ipc.handle('ext:downloads-show', handleDownloadsShow); } catch {}
    try { sw.ipc.handle('ext:downloads-show-default-folder', handleDownloadsShowDefaultFolder); } catch {}
    try { sw.ipc.handle('ext:downloads-open', handleDownloadsOpen); } catch {}
    try { sw.ipc.handle('ext:downloads-cancel', handleDownloadsCancel); } catch {}
    try { sw.ipc.handle('ext:downloads-erase', handleDownloadsErase); } catch {}
    try { sw.ipc.handle('ext:commands-get-all', handleCommandsGetAll); } catch {}
  }
  const ensureCompatSwIpcWired = () => {
    try {
      if (typeof app?.isReady === 'function' && !app.isReady()) {
        if (!ensureCompatSwIpcWired._waiting) {
          ensureCompatSwIpcWired._waiting = true;
          app.whenReady().then(() => {
            ensureCompatSwIpcWired._waiting = false;
            ensureCompatSwIpcWired();
          }).catch(() => { ensureCompatSwIpcWired._waiting = false; });
        }
        return;
      }
      const ses = session.fromPartition(ctx.PARTITION);
      if (!ses?.serviceWorkers || ses._panvoExtCompatSwWired) return;
      ses._panvoExtCompatSwWired = true;
      const resolveSwByVersionId = (versionId) => {
        const vid = Number(versionId);
        if (!Number.isFinite(vid)) return null;
        try {
          if (typeof ses.serviceWorkers.getWorkerFromVersionID === 'function') {
            const w = ses.serviceWorkers.getWorkerFromVersionID(vid);
            if (w && typeof w.ipc?.handle === 'function') return w;
          }
        } catch {}
        try {
          if (typeof ses.serviceWorkers.getFromVersionID === 'function') {
            const w = ses.serviceWorkers.getFromVersionID(vid);
            if (w && typeof w.ipc?.handle === 'function') return w;
          }
        } catch {}
        return null;
      };
      const wireByVersionId = (versionId) => {
        const sw = resolveSwByVersionId(versionId);
        if (sw) wireCompatServiceWorkerIpc(sw);
      };
      const wireAllRunningSw = () => {
        try {
          const running = typeof ses.serviceWorkers.getAllRunning === 'function' ? ses.serviceWorkers.getAllRunning() : null;
          if (running && typeof running === 'object') {
            for (const vid of Object.keys(running)) wireByVersionId(vid);
          }
        } catch {}
      };
      ctx.wireExtCompatServiceWorkers = wireAllRunningSw;
      wireAllRunningSw();
      if (typeof ses.serviceWorkers.on === 'function') {
        const onSwEvent = (a, b) => {
          const details = (b && typeof b === 'object' && b.versionId != null) ? b : a;
          if (details && details.versionId != null) wireByVersionId(details.versionId);
          wireAllRunningSw();
        };
        ses.serviceWorkers.on('running-status-changed', onSwEvent);
        ses.serviceWorkers.on('registration-completed', onSwEvent);
      }
    } catch {}
  };
  ensureCompatSwIpcWired();

  function extractPackageData(filePath) {
    const rawBuf = fs.readFileSync(filePath);
    return { zipBuf: stripCrxHeader(rawBuf), pubKey: extractCrxPublicKey(rawBuf) };
  }

  ipcMain.handle('ext:install-zip', async (e) => {
    ctx.assertMainSender(e);
    const r = await dialog.showOpenDialog(ctx.win, {
      title: '选择 Chrome 扩展安装包（.zip / .crx）',
      properties: ['openFile'],
      filters: [{ name: 'Chrome 扩展包 (.zip, .crx)', extensions: ['zip', 'crx'] }],
    });
    if (r.canceled || !r.filePaths[0]) return { ok: false, canceled: true };
    try {
      const srcPath = r.filePaths[0];
      const stem = path.basename(srcPath, path.extname(srcPath)).replace(/[^a-zA-Z0-9_-]/g, '_') + '_' + Date.now().toString(36);
      const extRoot = path.join(app.getPath('userData'), 'extensions');
      fs.mkdirSync(extRoot, { recursive: true });
      const destDir = path.join(extRoot, stem);
      const { zipBuf, pubKey } = extractPackageData(srcPath);
      try {
        await extractZipBuffer(zipBuf, destDir);
      } catch (zipErr) {
        if (zipErr?.code !== 'UNSUPPORTED_ZIP_METHOD') throw zipErr;
        const tmpZip = path.join(extRoot, stem + '.zip');
        fs.writeFileSync(tmpZip, zipBuf);
        try {
          await unzipArchive(tmpZip, destDir);
        } finally {
          try { fs.unlinkSync(tmpZip); } catch {}
        }
      }
      const manifestDir = findManifestDir(destDir);
      if (!manifestDir) throw new Error('扩展包中未找到 manifest.json');
      if (pubKey) injectManifestKeyIfMissing(manifestDir, pubKey);
      const ses = session.fromPartition(ctx.PARTITION);
      const extApi = ses.extensions || ses;
      const ext = await extApi.loadExtension(manifestDir, { allowFileAccess: true });
      ctx.wireExtCompatServiceWorkers?.();
      setTimeout(() => ctx.wireExtCompatServiceWorkers?.(), 250);
      if (!ctx.store.chromeExtensions.includes(manifestDir)) { ctx.store.chromeExtensions.push(manifestDir); ctx.saveStore(); }
      ctx.refreshNetAdBlockSessions?.();
      emitExtChanged('install-zip', ext.id);
      return { ok: true, id: ext.id, name: resolveExtDisplayName(ext), version: ext.version || '' };
    } catch (err) {
      return { ok: false, error: err?.message || '解压或加载失败' };
    }
  });

  let extLangReloadRunning = false;
  let extLangReloadPending = null;
  async function reloadExtensionsForLanguage(normLang) {
    if (extLangReloadRunning) {
      extLangReloadPending = normLang;
      return { ok: true, queued: true };
    }
    extLangReloadRunning = true;
    try {
      const ses = session.fromPartition(ctx.PARTITION);
      const extApi = ses.extensions || ses;
      if (!extApi || typeof extApi.getAllExtensions !== 'function' || typeof extApi.removeExtension !== 'function' || typeof extApi.loadExtension !== 'function') {
        return { ok: false, error: 'extension reload API unavailable' };
      }
      const loaded = extApi.getAllExtensions() || [];
      const targets = loaded
        .filter(x => x && x.id && x.path && fs.existsSync(x.path))
        .map(x => ({ id: x.id, path: x.path }));
      if (!targets.length) {
        emitExtChanged('language-reload', '');
        return { ok: true, reloaded: 0 };
      }

      const prevPopup = ctx.extPopupMeta ? { ...ctx.extPopupMeta } : null;
      const openExtTabs = [];
      for (const t of ctx.wins.values()) {
        const wc = t?.view?.webContents;
        if (!wc || wc.isDestroyed()) continue;
        const u = String(wc.getURL?.() || t.url || '');
        if (u.startsWith(EXT_SCHEME)) openExtTabs.push({ wc, url: u });
      }
      if (ctx.extPopupView) {
        try { ctx.closeExtPopupView?.(); } catch {}
      }

      for (const item of targets) {
        swLifecycleFired.delete(item.id);
        try { extApi.removeExtension(item.id); } catch {}
      }
      await new Promise(r => setTimeout(r, 80));

      let reloaded = 0;
      for (const item of targets) {
        try {
          await extApi.loadExtension(item.path, { allowFileAccess: true });
          reloaded++;
        } catch (err) {
          console.warn('[ext] language reload failed:', item.path, err?.message || err);
        }
      }

      try { ctx.refreshNetAdBlockSessions?.(); } catch {}
      ensureCompatSwIpcWired();

      for (const tab of openExtTabs) {
        if (tab.wc && !tab.wc.isDestroyed()) {
          try { tab.wc.loadURL(tab.url).catch(() => {}); } catch {}
        }
      }

      if (prevPopup && prevPopup.pinned && prevPopup.extId && prevPopup.isSidePanel) {
        setTimeout(() => {
          try { ctx.openExtSidePanel?.(prevPopup.extId, { forceOpen: true }); } catch {}
        }, 160);
      }

      emitExtChanged('language-reload', '');
      return { ok: true, reloaded };
    } finally {
      extLangReloadRunning = false;
      if (extLangReloadPending) {
        const next = extLangReloadPending;
        extLangReloadPending = null;
        reloadExtensionsForLanguage(next).catch(() => {});
      }
    }
  }

  function findInstalledExtensionById(extId) {
    const id = String(extId || '').trim();
    if (!id) return null;
    try {
      const ses = session.fromPartition(ctx.PARTITION);
      const extApi = ses?.extensions || ses;
      const all = typeof extApi?.getAllExtensions === 'function' ? extApi.getAllExtensions() : [];
      const hit = all.find(x => x && x.id === id);
      if (hit) return hit;
    } catch {}
    return null;
  }

  Object.assign(ctx, { findManifestDir, findInstalledExtensionById, reloadExtensionsForLanguage, emitExtChanged, buildExtPolicyMeta, buildExtListItem, getExtManifestCommands: extractExtManifestCommands, dispatchExtCommand });
}

module.exports = { registerExtensionsIpc };

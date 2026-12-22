'use strict';
const { app, ipcMain, session, dialog, net } = require('electron');
const path = require('path');
const fs = require('fs');
const { execFile } = require('child_process');
const { registerExtMcpBridge } = require('./ext-mcp-bridge');
const {
  EXT_STORE_CATEGORIES,
  CURATED_CWS_CATALOG,
  extractCwsExtensionId,
  buildCwsCrxDownloadUrl,
  stripCrxHeader,
  getSidePanelPathFromManifest,
} = require('./cws-crx');

function registerExtensionsIpc(ctx) {
  registerExtMcpBridge(ctx);
  function resolveExtDisplayName(x) {
    const raw = String(x?.name || x?.manifest?.name || '').trim();
    const m = raw.match(/^__MSG_(.+)__$/);
    if (!m || !x?.path) return raw || path.basename(x?.path || '扩展');
    const key = m[1];
    const defLoc = x?.manifest?.default_locale || 'en';
    const locales = ['zh_CN', 'zh-CN', 'zh', defLoc, 'en', 'en_US'];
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
    return raw;
  }
  function resolveExtIconDataUrl(x) {
    if (!x?.path) return '';
    const m = x.manifest || {};
    const pick = (obj) => {
      if (!obj) return '';
      if (typeof obj === 'string') return obj;
      const keys = Object.keys(obj).map(Number).filter(n => !isNaN(n)).sort((a, b) => Math.abs(a - 32) - Math.abs(b - 32));
      return keys.length ? obj[String(keys[0])] : Object.values(obj)[0] || '';
    };
    const rel = pick(m.action?.default_icon) || pick(m.browser_action?.default_icon) || pick(m.icons);
    if (!rel) return '';
    const full = path.join(x.path, String(rel).replace(/^\/+/, ''));
    if (!fs.existsSync(full)) return '';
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
        // Never overwrite an already-loaded bundled Muse extension with a stale external copy from data.json
        if (hasLoadedMuse && !allowExternalMuse && isMuseDir(dir)) continue;
        try { await extApi.loadExtension(dir, { allowFileAccess: true }); loadedPaths.add(path.resolve(dir)); } catch {}
      }
    }
    const pinnedSet = new Set(getEffectivePinnedExts(siteKey));
    const globalSet = new Set(ctx.store.pinnedExtensions || []);
    const loaded = extApi && extApi.getAllExtensions ? extApi.getAllExtensions().map(x => {
      const m = x.manifest || {};
      const rawPopup = m.action?.default_popup || m.browser_action?.default_popup || m.page_action?.default_popup || m.side_panel?.default_path || '';
      const rawOpts = m.options_ui?.page || m.options_page || '';
      const toUrl = p => p ? `chrome-extension://${x.id}/${String(p).replace(/^\/+/, '')}` : '';
      return {
        id: x.id,
        name: resolveExtDisplayName(x),
        version: x.version,
        path: x.path,
        icon: resolveExtIconDataUrl(x),
        pinned: pinnedSet.has(x.id),
        globalPinned: globalSet.has(x.id),
        popupUrl: toUrl(rawPopup),
        optionsUrl: toUrl(rawOpts),
      };
    }) : [];
    return loaded;
  });
  ipcMain.handle('ext:toggle-pin', (e, extId, siteKey) => {
    if (!extId) return { ok: false, pinned: false };
    if (siteKey) {
      const cur = getEffectivePinnedExts(siteKey).slice();
      const idx = cur.indexOf(extId);
      let pinned = false;
      if (idx >= 0) { cur.splice(idx, 1); pinned = false; }
      else { cur.push(extId); pinned = true; }
      ctx.patchSitePref(siteKey, { pinnedExtensions: cur });
      return { ok: true, pinned, siteKey, pinnedExtensions: cur };
    }
    ctx.store.pinnedExtensions = Array.isArray(ctx.store.pinnedExtensions) ? ctx.store.pinnedExtensions : [];
    const idx = ctx.store.pinnedExtensions.indexOf(extId);
    let pinned = false;
    if (idx >= 0) { ctx.store.pinnedExtensions.splice(idx, 1); pinned = false; }
    else { ctx.store.pinnedExtensions.push(extId); pinned = true; }
    ctx.saveStore();
    return { ok: true, pinned, pinnedExtensions: ctx.store.pinnedExtensions };
  });
  ipcMain.handle('ext:set-site-pins', (e, siteKey, extIds) => {
    if (!siteKey) return { ok: false };
    ctx.store.sitePrefs = ctx.store.sitePrefs || {};
    if (extIds === null) {
      if (ctx.store.sitePrefs[siteKey]) {
        delete ctx.store.sitePrefs[siteKey].pinnedExtensions;
        ctx.saveStore();
      }
      return { ok: true, pinnedExtensions: null };
    }
    const list = Array.isArray(extIds) ? [...new Set(extIds.filter(Boolean))] : [];
    ctx.patchSitePref(siteKey, { pinnedExtensions: list });
    return { ok: true, pinnedExtensions: list };
  });
  ipcMain.handle('ext:open-popup', async (e, opts = {}) => {
    const ok = ctx.openExtPopupView(opts || {});
    return { ok, nativePopup: ok };
  });
  ipcMain.on('ext:close-popup', () => (ctx.dismissExtPopupView ? ctx.dismissExtPopupView() : ctx.closeExtPopupView()));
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
      ctx.refreshNetAdBlockSessions();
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
      if (extApi && extApi.removeExtension && id) extApi.removeExtension(id);
      if (extPath) ctx.store.chromeExtensions = (ctx.store.chromeExtensions || []).filter(p => p !== extPath);
      if (id) {
        ctx.store.pinnedExtensions = (ctx.store.pinnedExtensions || []).filter(x => x !== id);
        for (const pref of Object.values(ctx.store.sitePrefs || {})) {
          if (Array.isArray(pref?.pinnedExtensions)) {
            pref.pinnedExtensions = pref.pinnedExtensions.filter(x => x !== id);
          }
        }
        if (ctx.extPopupMeta && ctx.extPopupMeta.extId === id) ctx.closeExtPopupView();
      }
      ctx.saveStore();
      ctx.refreshNetAdBlockSessions();
      return { ok: true, pinnedExtensions: ctx.store.pinnedExtensions };
    } catch (err) {
      return { ok: false, error: err.message || '移除失败' };
    }
  });
  const OPEN_EXTENSIONS_CATALOG = [
    { id: 'ubol', name: 'uBlock Origin Lite', repo: 'uBlockOrigin/uBOL-home', tag: '广告拦截', icon: 'shield', color: '#e11d48', desc: '轻量级 MV3 开源广告与追踪器拦截器，低内存高性能', assetRe: 'chromium.*\\.zip$', home: 'https://github.com/uBlockOrigin/uBOL-home' },
    { id: 'darkreader', name: 'Dark Reader', repo: 'darkreader/darkreader', tag: '深色护眼', icon: 'moon', color: '#6366f1', desc: '为任意网站实时生成舒适的暗黑护眼阅读主题', assetRe: 'darkreader-chrome\\.zip$', home: 'https://github.com/darkreader/darkreader' },
    { id: 'violentmonkey', name: 'Violentmonkey（暴力猴）', repo: 'violentmonkey/violentmonkey', tag: '用户脚本', icon: 'code-2', color: '#8b5cf6', desc: '开源用户脚本管理器，兼容 GreasyFork 海量增强脚本', assetRe: 'violentmonkey-webext-.*\\.zip$', home: 'https://github.com/violentmonkey/violentmonkey' },
    { id: 'singlefile', name: 'SingleFile', repo: 'gildas-lormeau/SingleFile', tag: '离线保存', icon: 'file-down', color: '#0ea5e9', desc: '一键将完整网页（含图片样式）保存为单个离线 HTML 文件', assetRe: '(chrome|chromium|singlefile).*\\.zip$', home: 'https://github.com/gildas-lormeau/SingleFile' },
    { id: 'privacybadger', name: 'Privacy Badger', repo: 'EFForg/privacybadger', tag: '隐私保护', icon: 'lock', color: '#f59e0b', desc: 'EFF 出品智能反追踪插件，自动识别并拦截隐形跟踪器', assetRe: 'chrome.*\\.zip$', home: 'https://github.com/EFForg/privacybadger' },
    { id: 'bitwarden', name: 'Bitwarden 密码库', repo: 'bitwarden/clients', tag: '密码管理', icon: 'shield', color: '#2563eb', desc: '知名开源跨平台密码管理器，端到端加密自动填充', assetRe: 'dist-chrome-.*\\.zip$', home: 'https://github.com/bitwarden/clients' },
    { id: 'vimium', name: 'Vimium', repo: 'philc/vimium', tag: '键盘效率', icon: 'sliders-horizontal', color: '#10b981', desc: '黑客级全键盘快捷键浏览网页，双手不离键盘', assetRe: 'vimium.*\\.zip$', home: 'https://github.com/philc/vimium' },
    { id: 'vuedevtools', name: 'Vue.js DevTools', repo: 'vuejs/devtools', tag: '开发调试', icon: 'code-2', color: '#16a34a', desc: 'Vue 官方开源开发者工具，实时检查组件树与状态', assetRe: 'chrome.*\\.zip$', home: 'https://github.com/vuejs/devtools' },
  ];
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
  const EXT_CACHE_FILE = () => path.join(app.getPath('userData'), 'ext-catalog-cache.json');
  function readExtCache() {
    try {
      const raw = JSON.parse(fs.readFileSync(EXT_CACHE_FILE(), 'utf8'));
      if (raw && Array.isArray(raw.items)) return raw;
    } catch {}
    return { updatedAt: 0, items: [] };
  }
  function inferExtTag(topics, desc) {
    const s = ((topics || []).join(' ') + ' ' + (desc || '')).toLowerCase();
    if (/adblock|privacy|track|cookie|security/.test(s)) return '隐私与拦截';
    if (/dark|theme|reader|font|style/.test(s)) return '外观与阅读';
    if (/dev|react|vue|json|debug|github|code/.test(s)) return '开发调试';
    if (/video|youtube|music|media|audio/.test(s)) return '影音增强';
    if (/translate|dict|ai|gpt|llm|chat/.test(s)) return 'AI 与翻译';
    if (/tab|bookmark|vim|keyboard|note|save|download/.test(s)) return '效率工具';
    if (/password|vault|auth|2fa/.test(s)) return '密码安全';
    return '开源扩展';
  }
  const EXT_PALETTE = ['#0ea5e9', '#6366f1', '#10b981', '#f59e0b', '#ec4899', '#8b5cf6', '#14b8a6', '#3b82f6'];
  async function syncUpstreamExtCatalog(force = false) {
    const cached = readExtCache();
    if (!force && cached.items.length >= 20 && Date.now() - (cached.updatedAt || 0) < 24 * 3600e3) {
      return { ok: true, cached: true, updatedAt: cached.updatedAt, count: cached.items.length };
    }
    try {
      const ses = session.fromPartition(ctx.PARTITION);
      const url = 'https://api.github.com/search/repositories?q=topic:chrome-extension+stars:>600+archived:false&sort=stars&order=desc&per_page=100';
      const res = await net.fetch(url, {
        session: ses,
        headers: { 'Accept': 'application/vnd.github+json', 'User-Agent': 'Panvo/1.0' },
      });
      if (!res.ok) throw new Error(`GitHub API HTTP ${res.status}`);
      const data = await res.json();
      const seen = new Set(OPEN_EXTENSIONS_CATALOG.map(x => x.repo.toLowerCase()));
      const items = [];
      for (const r of (data.items || [])) {
        const repo = String(r.full_name || '');
        if (!repo || seen.has(repo.toLowerCase())) continue;
        seen.add(repo.toLowerCase());
        const slug = repo.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 42);
        const tag = inferExtTag(r.topics, r.description);
        items.push({
          id: 'gh-' + slug,
          name: r.name || repo.split('/')[1],
          repo,
          tag,
          icon: tag === '隐私与拦截' ? 'shield' : tag === '开发调试' ? 'code-2' : tag === '外观与阅读' ? 'moon' : 'puzzle',
          color: EXT_PALETTE[items.length % EXT_PALETTE.length],
          desc: String(r.description || 'GitHub 开源 Chromium 浏览器扩展').slice(0, 120),
          stars: Number(r.stargazers_count) || 0,
          assetRe: '(chrome|chromium|mv3|webext).*\\.zip$',
          home: r.html_url || ('https://github.com/' + repo),
          upstream: true,
        });
      }
      const payload = { updatedAt: Date.now(), items };
      fs.writeFileSync(EXT_CACHE_FILE(), JSON.stringify(payload));
      return { ok: true, updatedAt: payload.updatedAt, count: items.length };
    } catch (err) {
      return { ok: false, error: err?.message || '上游拉取失败', count: cached.items.length };
    }
  }
  function inferCategoryForGithubExt(item) {
    if (item.category) return item.category;
    const t = String(item.tag || '');
    if (/广告|隐私/.test(t)) return 'privacy';
    if (/深色|脚本|主题/.test(t)) return 'appearance';
    if (/翻译|离线|阅读/.test(t)) return 'translate';
    if (/开发|调试/.test(t)) return 'devtools';
    return 'productivity';
  }
  function getMergedExtCatalog() {
    const cached = readExtCache();
    const ghItems = [...OPEN_EXTENSIONS_CATALOG, ...(cached.items || [])].map((x) => ({
      ...x,
      source: x.source || 'github',
      category: inferCategoryForGithubExt(x),
      supportsSidePanel: Boolean(x.supportsSidePanel),
    }));
    return [...CURATED_CWS_CATALOG, ...ghItems];
  }
  ipcMain.handle('ext:categories', () => EXT_STORE_CATEGORIES);
  ipcMain.handle('ext:catalog', () => {
    const ses = session.fromPartition(ctx.PARTITION);
    const extApi = ses.extensions || ses;
    const loaded = extApi && extApi.getAllExtensions ? extApi.getAllExtensions() : [];
    const extRoot = path.join(app.getPath('userData'), 'extensions');
    const cached = readExtCache();
    const merged = getMergedExtCatalog();
    if (!cached.items.length || Date.now() - (cached.updatedAt || 0) >= 24 * 3600e3) {
      syncUpstreamExtCatalog(false).catch(() => {});
    }
    const normPath = p => {
      const resolved = path.resolve(String(p || ''));
      return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
    };
    return merged.map(item => {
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
      return { ...item, installed: !!hit, loadedId: hit?.id || '', loadedPath: hit?.path || '', version: hit?.version || '' };
    });
  });
  ipcMain.handle('ext:sync-upstream', () => syncUpstreamExtCatalog(true));
  ipcMain.handle('ext:install-cws', async (e, idOrUrl) => {
    ctx.assertMainSender(e);
    const extId = extractCwsExtensionId(idOrUrl);
    if (!extId) {
      return { ok: false, error: '请输入有效的 Chrome 应用商店链接或 32 位扩展 ID' };
    }
    try {
      const ses = session.fromPartition(ctx.PARTITION);
      const crxUrl = buildCwsCrxDownloadUrl(extId, process.versions.chrome || '136.0.0.0');
      const dlRes = await net.fetch(crxUrl, {
        session: ses,
        headers: {
          'User-Agent': ctx.DESKTOP_UA || 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/136.0.0.0 Safari/537.36',
        },
      });
      if (!dlRes.ok) {
        throw new Error(`Chrome 商店下载失败 HTTP ${dlRes.status}（请检查网络或代理设置）`);
      }
      const rawBuf = Buffer.from(await dlRes.arrayBuffer());
      const zipBuf = stripCrxHeader(rawBuf);
      const extRoot = path.join(app.getPath('userData'), 'extensions');
      fs.mkdirSync(extRoot, { recursive: true });
      const zipPath = path.join(extRoot, `cws-${extId}.zip`);
      const destDir = path.join(extRoot, `cws-${extId}`);
      fs.writeFileSync(zipPath, zipBuf);
      try {
        await unzipArchive(zipPath, destDir);
      } finally {
        try { fs.unlinkSync(zipPath); } catch {}
      }
      const manifestDir = findManifestDir(destDir);
      if (!manifestDir) throw new Error('扩展包中未找到 manifest.json');
      let manifest = {};
      try { manifest = JSON.parse(fs.readFileSync(path.join(manifestDir, 'manifest.json'), 'utf8')); } catch {}
      const extApi = ses.extensions || ses;
      const ext = await extApi.loadExtension(manifestDir, { allowFileAccess: true });
      if (!ctx.store.chromeExtensions.includes(manifestDir)) {
        ctx.store.chromeExtensions.push(manifestDir);
        ctx.saveStore();
      }
      ctx.refreshNetAdBlockSessions();
      const sidePanelPath = getSidePanelPathFromManifest(manifest);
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
      return {
        ok: false,
        error: err?.message || 'Chrome 商店扩展安装失败（请检查网络或代理设置）',
      };
    }
  });
  ipcMain.handle('ext:list-side-panel', () => {
    const ses = session.fromPartition(ctx.PARTITION);
    const extApi = ses.extensions || ses;
    const loaded = extApi && extApi.getAllExtensions ? extApi.getAllExtensions() : [];
    const out = [];
    for (const x of loaded) {
      let manifest = x.manifest || null;
      if (!manifest && x.path) {
        try { manifest = JSON.parse(fs.readFileSync(path.join(x.path, 'manifest.json'), 'utf8')); } catch {}
      }
      const sp = getSidePanelPathFromManifest(manifest);
      if (!sp) continue;
      out.push({
        id: x.id,
        name: resolveExtDisplayName(x),
        version: x.version || manifest?.version || '',
        sidePanelPath: sp,
        sidePanelUrl: `chrome-extension://${x.id}/${sp}`,
        path: x.path || '',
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
    let manifest = hit.manifest || null;
    if (!manifest && hit.path) {
      try { manifest = JSON.parse(fs.readFileSync(path.join(hit.path, 'manifest.json'), 'utf8')); } catch {}
    }
    const relPath = String(opts?.path || getSidePanelPathFromManifest(manifest) || 'panel/index.html').replace(/^\/+/, '');
    const panelUrl = `chrome-extension://${hit.id}/${relPath}`;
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
  function handleSessionStorage(_e, payload = {}) {
    const extId = String(payload.extId || 'default');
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
      return changes;
    }
    if (op === 'clear') {
      store.clear();
      return {};
    }
    return {};
  }
  ipcMain.handle('ext:session-storage', handleSessionStorage);
  // Electron 35+ MV3 Service Worker runs on its own sw.ipc channel; mirror compat IPC handlers there.
  const hookedCompatSw = new WeakSet();
  function wireCompatServiceWorkerIpc(sw) {
    if (!sw || hookedCompatSw.has(sw) || typeof sw.ipc?.handle !== 'function') return;
    hookedCompatSw.add(sw);
    try { sw.ipc.handle('ext:open-side-panel', handleOpenSidePanel); } catch {}
    try { sw.ipc.handle('ext:session-storage', handleSessionStorage); } catch {}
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
      const wireByVersionId = (versionId) => {
        try {
          const sw = typeof ses.serviceWorkers.getFromVersionID === 'function'
            ? ses.serviceWorkers.getFromVersionID(Number(versionId))
            : null;
          if (sw) wireCompatServiceWorkerIpc(sw);
        } catch {}
      };
      const running = typeof ses.serviceWorkers.getAllRunning === 'function' ? ses.serviceWorkers.getAllRunning() : null;
      if (running && typeof running === 'object') {
        for (const vid of Object.keys(running)) wireByVersionId(vid);
      }
      if (typeof ses.serviceWorkers.on === 'function') {
        ses.serviceWorkers.on('running-status-changed', (details) => {
          if (details && details.versionId != null) wireByVersionId(details.versionId);
        });
        ses.serviceWorkers.on('registration-completed', (details) => {
          if (details && details.versionId != null) wireByVersionId(details.versionId);
        });
      }
    } catch {}
  };
  ensureCompatSwIpcWired();
  ipcMain.handle('ext:install-github', async (e, catId) => {
    ctx.assertMainSender(e);
    const item = getMergedExtCatalog().find(x => x.id === catId);
    if (!item) return { ok: false, error: '未找到该插件配置' };
    try {
      const ses = session.fromPartition(ctx.PARTITION);
      const apiRes = await net.fetch(`https://api.github.com/repos/${item.repo}/releases/latest`, {
        session: ses,
        headers: { 'Accept': 'application/vnd.github+json', 'User-Agent': 'Panvo/1.0' },
      });
      if (!apiRes.ok) throw new Error(`GitHub API HTTP ${apiRes.status}`);
      const rel = await apiRes.json();
      const assets = Array.isArray(rel.assets) ? rel.assets : [];
      const re = new RegExp(item.assetRe, 'i');
      let asset = assets.find(a => re.test(a.name || ''));
      if (!asset) asset = assets.find(a => /chrome|chromium/i.test(a.name || '') && /\.(zip|crx)$/i.test(a.name || ''));
      if (!asset) asset = assets.find(a => /\.(zip|crx)$/i.test(a.name || '') && !/firefox|safari|edge|source/i.test(a.name || ''));
      if (!asset || !asset.browser_download_url) {
        return { ok: false, needManual: true, url: rel.html_url || `${item.home}/releases`, error: '该版本未提供直接的 Chrome 安装包，已可前往 GitHub Releases 手动下载' };
      }
      const dlRes = await net.fetch(asset.browser_download_url, { session: ses, headers: { 'User-Agent': 'Panvo/1.0' } });
      if (!dlRes.ok) throw new Error(`下载失败 HTTP ${dlRes.status}`);
      const rawBuf = Buffer.from(await dlRes.arrayBuffer());
      const extRoot = path.join(app.getPath('userData'), 'extensions');
      fs.mkdirSync(extRoot, { recursive: true });
      const rawPath = path.join(extRoot, item.id + '.pkg');
      const zipPath = path.join(extRoot, item.id + '.zip');
      const destDir = path.join(extRoot, item.id);
      fs.writeFileSync(rawPath, rawBuf);
      try {
        const zipBuf = extractZipBufferFromPackage(rawPath);
        fs.writeFileSync(zipPath, zipBuf);
        await unzipArchive(zipPath, destDir);
      } finally {
        try { fs.unlinkSync(rawPath); } catch {}
        try { fs.unlinkSync(zipPath); } catch {}
      }
      const manifestDir = findManifestDir(destDir);
      if (!manifestDir) throw new Error('压缩包中未找到 manifest.json');
      const extApi = ses.extensions || ses;
      const ext = await extApi.loadExtension(manifestDir, { allowFileAccess: true });
      if (!ctx.store.chromeExtensions.includes(manifestDir)) { ctx.store.chromeExtensions.push(manifestDir); ctx.saveStore(); }
      ctx.refreshNetAdBlockSessions();
      return { ok: true, id: ext.id, name: ext.name || item.name, version: ext.version || rel.tag_name || '', path: manifestDir };
    } catch (err) {
      return { ok: false, error: err?.message || '安装失败（请检查网络或代理设置）', url: `${item.home}/releases` };
    }
  });
  function extractZipBufferFromPackage(filePath) {
    return stripCrxHeader(fs.readFileSync(filePath));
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
      const tmpZip = path.join(extRoot, stem + '.zip');
      const zipBuf = extractZipBufferFromPackage(srcPath);
      fs.writeFileSync(tmpZip, zipBuf);
      try {
        await unzipArchive(tmpZip, destDir);
      } finally {
        try { fs.unlinkSync(tmpZip); } catch {}
      }
      const manifestDir = findManifestDir(destDir);
      if (!manifestDir) throw new Error('扩展包中未找到 manifest.json');
      const ses = session.fromPartition(ctx.PARTITION);
      const extApi = ses.extensions || ses;
      const ext = await extApi.loadExtension(manifestDir, { allowFileAccess: true });
      if (!ctx.store.chromeExtensions.includes(manifestDir)) { ctx.store.chromeExtensions.push(manifestDir); ctx.saveStore(); }
      ctx.refreshNetAdBlockSessions();
      return { ok: true, id: ext.id, name: ext.name, version: ext.version || '' };
    } catch (err) {
      return { ok: false, error: err?.message || '解压或加载失败' };
    }
  });

  Object.assign(ctx, { findManifestDir });
}

module.exports = { registerExtensionsIpc };

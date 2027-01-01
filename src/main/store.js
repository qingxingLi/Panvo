'use strict';
const { app, safeStorage } = require('electron');
const path = require('path');
const fs = require('fs');
const { normalizeInputWith } = require('./utils');
const { normHostOf, rootDomainOf, resolveSiteKey } = require('../shared/site-key');
const logger = require('./logger');

const SRC_DIR = path.join(__dirname, '..');

function initStore(ctx) {
  const DEFAULT_SITE_PREF = {
    zoom: 1,
    autoFit: true,
    rememberLastUrl: false,
    lastUrl: '',
    muted: false,
    browseMode: 'desktop', // 'desktop' | 'mobile' | 'reader'
    incognito: false,
    proxyMode: 'auto', // 'auto' | 'direct' | 'proxy'
    width: 1160,
    height: 720,
    extensions: { adBlock: true, allowCopy: false, darkAdapt: true, videoBoost: false, pageTranslate: false },
  };
  let knownSubdomainApps = null;
  let multiProductRoots = null;
  function ensureSubdomainCatalog() {
    if (knownSubdomainApps && multiProductRoots) return;
    knownSubdomainApps = new Set();
    const rootSubMap = new Map();
    const addHost = (h) => {
      if (!h) return;
      const root = rootDomainOf('https://' + h);
      if (!root || h === root) return;
      knownSubdomainApps.add(h);
      if (!rootSubMap.has(root)) rootSubMap.set(root, new Set());
      rootSubMap.get(root).add(h);
    };
    try {
      const sites = JSON.parse(fs.readFileSync(path.join(SRC_DIR, 'store.json'), 'utf8')).sites || [];
      for (const s of sites) if (s && s.url) addHost(normHostOf(s.url));
    } catch {}
    try {
      if (typeof ctx.DASH_MAP === 'object' && ctx.DASH_MAP) {
        for (const k of Object.keys(ctx.DASH_MAP)) addHost(k.toLowerCase().replace(/^www\./, ''));
      }
    } catch {}
    multiProductRoots = new Set();
    for (const [r, set] of rootSubMap.entries()) {
      if (set.size >= 2) multiProductRoots.add(r);
    }
  }
  function siteKeyOf(rawUrl) {
    ensureSubdomainCatalog();
    return resolveSiteKey(rawUrl, {
      hasBookmarkHost: h => (ctx.store?.bookmarks || []).some(b => normHostOf(b?.url) === h),
      knownSubdomainApps,
      multiProductRoots,
    });
  }
  function getSitePref(siteKey) {
    const saved = (siteKey && ctx.store?.sitePrefs?.[siteKey]) || {};
    const defaultMuted = saved.muted !== undefined ? !!saved.muted : ctx.VIDEO_SITES.has(siteKey);
    const defMode = ctx.store?.settings?.defaultBrowseMode || DEFAULT_SITE_PREF.browseMode;
    const defExt = { ...DEFAULT_SITE_PREF.extensions, ...(ctx.store?.settings?.globalExtDefaults || {}) };
    return {
      ...DEFAULT_SITE_PREF,
      browseMode: defMode,
      ...saved,
      muted: defaultMuted,
      extensions: { ...defExt, ...(saved.extensions || {}) },
    };
  }
  function getAiDefaultSitePref() {
    return {
      ...DEFAULT_SITE_PREF,
      browseMode: 'desktop',
      incognito: false,
      muted: false,
      rememberLastUrl: false,
      extensions: { ...DEFAULT_SITE_PREF.extensions, darkAdapt: false },
    };
  }
  function getWinSitePref(t) {
    if (t && t.aiManaged) {
      const base = getAiDefaultSitePref();
      const saved = (t.aiSitePref && typeof t.aiSitePref === 'object') ? t.aiSitePref : {};
      return {
        ...base,
        ...saved,
        incognito: false,
        rememberLastUrl: false,
        zoom: t.aiNormalZoom || saved.zoom || base.zoom,
        autoFit: t.aiAutoFit !== undefined ? !!t.aiAutoFit : (saved.autoFit !== false),
        muted: !!t.muted,
        extensions: { ...base.extensions, ...(saved.extensions || {}) },
      };
    }
    return getSitePref(t?.siteKey);
  }
  function patchSitePref(siteKey, patch) {
    if (!siteKey || !ctx.store) return DEFAULT_SITE_PREF;
    ctx.store.sitePrefs = ctx.store.sitePrefs || {};
    const rawSaved = ctx.store.sitePrefs[siteKey] || {};
    const nextSaved = { ...rawSaved, ...patch };
    if (patch.extensions) {
      nextSaved.extensions = { ...(rawSaved.extensions || {}), ...patch.extensions };
    } else if (rawSaved.extensions) {
      nextSaved.extensions = { ...rawSaved.extensions };
    }
    ctx.store.sitePrefs[siteKey] = nextSaved;
    saveStoreSoon(800);
    return getSitePref(siteKey);
  }
  function loadStore() {
    try { ctx.store = JSON.parse(fs.readFileSync(ctx.dataFile(), 'utf8')); } catch { ctx.store = null; }
    if (!ctx.store) ctx.store = { bookmarks: defaultBookmarks(), history: [], downloads: [], settings: { search: 'bing', theme: 'system', bingIdx: 0, dockSize: 54, permissionsAllow: true, iconStyle: 'adaptive', weatherCity: '' }, dockPins: [], trash: [], sitePrefs: {}, chromeExtensions: [], widgets: null, todos: [], gridLayout: {} };
    ctx.store.trash = ctx.store.trash || []; ctx.store.dockPins = ctx.store.dockPins || [];
    ctx.store.sysDockHidden = Array.isArray(ctx.store.sysDockHidden) ? ctx.store.sysDockHidden.filter(id => id !== 'downloads' && id !== 'trash') : [];
    ctx.store.sysDesktop = Array.isArray(ctx.store.sysDesktop) ? ctx.store.sysDesktop : [];
    ctx.store.downloads = Array.isArray(ctx.store.downloads) ? ctx.store.downloads : [];
    ctx.store.downloads.forEach(d => {
      if (d && (d.state === 'progressing' || d.state === 'paused')) {
        d.state = 'interrupted'; d.paused = false; d.canResume = false; d.speed = 0;
      }
    });
    ctx.store.sitePrefs = ctx.store.sitePrefs || {}; ctx.store.chromeExtensions = ctx.store.chromeExtensions || []; ctx.store.pinnedExtensions = Array.isArray(ctx.store.pinnedExtensions) ? ctx.store.pinnedExtensions : [];
    ctx.store.extPolicies = ctx.store.extPolicies && typeof ctx.store.extPolicies === 'object' ? ctx.store.extPolicies : {};
    ctx.store.todos = ctx.store.todos || [];
    ctx.store.badgeBgSites = ctx.store.badgeBgSites || {};
    ctx.store.siteBadges = ctx.store.siteBadges || {};
    ctx.store.notifySites = ctx.store.notifySites && typeof ctx.store.notifySites === 'object' ? ctx.store.notifySites : {};
    for (const [k, v] of Object.entries(ctx.store.siteBadges)) {
      if (v && (v.count > 0 || v.dot)) ctx.siteBadges.set(k, { count: Number(v.count) || 0, dot: !!v.dot });
    }
    ctx.store.gridLayout = ctx.store.gridLayout || {};
    ctx.store.desktopFolders = Array.isArray(ctx.store.desktopFolders) ? ctx.store.desktopFolders : [];
    ctx.store.customSites = Array.isArray(ctx.store.customSites) ? ctx.store.customSites : [];
    scrubPrivateHistory(false);
    ctx.store.siteHealth = ctx.store.siteHealth && typeof ctx.store.siteHealth === 'object' ? ctx.store.siteHealth : {};
    ctx.store.settings = Object.assign({ search: 'bing', theme: 'system', bingIdx: 0, dockSize: 48, permissionsAllow: true, sitePermRules: { camera: 'ask', microphone: 'ask', geolocation: 'ask', notifications: 'allow', clipboard: 'ask', mediaKeySystem: 'allow' }, notifications: { enabled: true, dnd: false, style: 'banner', sound: true, preview: 'always', badge: true, unreadFallback: true, cooldownSec: 12 }, passwordSave: true, passwordAutofill: true, passwordKeychainSync: true, downloadDir: '', downloadAsk: false, language: 'zh-CN', fontFamily: 'system', fontSize: 16, globalExtDefaults: { adBlock: true, allowCopy: false, darkAdapt: true, videoBoost: false }, extPinGlobalDefault: true, extAllowInAiContainer: false, tabSleepEnabled: true, tabSleepMinutes: 30, memorySaverMode: false, tabSleepWhitelist: 'music.163.com, y.qq.com, qq.com, bilibili.com, qiye.163.com, 163.com, 126.com, yeah.net, exmail.qq.com, mail.google.com, outlook.live.com, outlook.office.com, mail.139.com', perfPreconnect: true, hwAccel: true, startupBehavior: 'blank', startupWorkspaceId: '', winCloseAction: 'ask', defaultBrowseMode: 'desktop', autoMobileWidth: 560, iconStyle: 'adaptive', weatherCity: '', smartProxy: false, customProxy: '', secureDnsMode: 'system', secureDnsCustomUrl: '', httpsFirst: true, storeFeedUrl: '', hideDeadSites: false, weatherFields: { hiLo: true, feels: true, humidity: true, wind: false, uv: false, visibility: false }, customEngines: [], autoCheckUpdates: true, updateRepo: '', skippedUpdateVersion: '' }, ctx.store.settings);
    ctx.store.passwords = Array.isArray(ctx.store.passwords) ? ctx.store.passwords : [];
    ctx.store.passwordNeverHosts = Array.isArray(ctx.store.passwordNeverHosts) ? ctx.store.passwordNeverHosts : [];
    if (safeStorage.isEncryptionAvailable()) {
      let pwdMigrated = false;
      ctx.store.passwords.forEach(p => {
        if (p && !p.enc && p.password) {
          try { p.enc = safeStorage.encryptString(String(p.password)).toString('base64'); delete p.password; pwdMigrated = true; } catch {}
        }
      });
      if (pwdMigrated) saveStore();
    }
    ctx.store.lastSessionWindows = Array.isArray(ctx.store.lastSessionWindows) ? ctx.store.lastSessionWindows : [];
    if (!Array.isArray(ctx.store.profiles) || !ctx.store.profiles.length) {
      ctx.store.profiles = [
        { id: 'work', name: '工作号', color: '#007aff' },
        { id: 'personal', name: '个人号', color: '#34c759' },
      ];
    }
    const museProf = ctx.store.profiles.find(p => p && p.id === 'muse');
    if (museProf) {
      if (!museProf.kind) museProf.kind = 'ai';
      if (!museProf.avatar) museProf.avatar = 'preset:muse';
      if (!museProf.ownerClientId) museProf.ownerClientId = 'muse';
    }
    ctx.store.settings.sitePermRules = Object.assign({ camera: 'ask', microphone: 'ask', geolocation: 'ask', notifications: 'allow', clipboard: 'ask', mediaKeySystem: 'allow' }, ctx.store.settings.sitePermRules || {});
    ctx.store.settings.notifications = Object.assign({ enabled: true, dnd: false, style: 'banner', sound: true, preview: 'always', badge: true, unreadFallback: true, cooldownSec: 12 }, ctx.store.settings.notifications || {});
    ctx.store.settings.globalExtDefaults = Object.assign({ adBlock: true, allowCopy: false, darkAdapt: true, videoBoost: false, pageTranslate: false }, ctx.store.settings.globalExtDefaults || {});
    ctx.store.settings.weatherFields = Object.assign({ hiLo: true, feels: true, humidity: true, wind: false, uv: false, visibility: false }, ctx.store.settings.weatherFields || {});
    ctx.store.settings.mcp = Object.assign({ enabled: true, port: 19527, token: '' }, ctx.store.settings.mcp || {});
    if (!ctx.store.profiles.some(p => p && (p.id === 'ai_default' || p.partition === 'persist:cayo_ai_agent'))) {
      ctx.store.profiles.push({ id: 'ai_default', name: 'AI 默认容器', color: '#0074e8', kind: 'ai', avatar: 'preset:ai', partition: 'persist:cayo_ai_agent', ownerClientId: 'default' });
    }
    if (!ctx.store._migAgentToDefaultContainer) {
      const legacyIdx = ctx.store.profiles.findIndex(p => p && p.id === 'ai_panvo_agent');
      if (legacyIdx >= 0) {
        ctx.store.profiles.splice(legacyIdx, 1);
      }
      const mcpCfg = ctx.store.settings.mcp;
      if (mcpCfg && typeof mcpCfg === 'object') {
        if (mcpCfg.toolPermissionsByProfile && mcpCfg.toolPermissionsByProfile.ai_panvo_agent) {
          mcpCfg.toolPermissionsByProfile.ai_default = Object.assign(
            {},
            mcpCfg.toolPermissionsByProfile.ai_panvo_agent,
            mcpCfg.toolPermissionsByProfile.ai_default || {}
          );
          delete mcpCfg.toolPermissionsByProfile.ai_panvo_agent;
        }
        if (mcpCfg.localWorkspaceFoldersByProfile && Array.isArray(mcpCfg.localWorkspaceFoldersByProfile.ai_panvo_agent)) {
          const merged = [
            ...(Array.isArray(mcpCfg.localWorkspaceFoldersByProfile.ai_default) ? mcpCfg.localWorkspaceFoldersByProfile.ai_default : []),
            ...mcpCfg.localWorkspaceFoldersByProfile.ai_panvo_agent,
          ];
          mcpCfg.localWorkspaceFoldersByProfile.ai_default = [...new Set(merged)];
          delete mcpCfg.localWorkspaceFoldersByProfile.ai_panvo_agent;
        }
      }
      ctx.store._migAgentToDefaultContainer = true;
      saveStore();
    }
    if (Array.isArray(ctx.store.settings.mcp.clients)) {
      for (const c of ctx.store.settings.mcp.clients) {
        if (!c || !c.id) continue;
        const part = c.partition || ('persist:ai_' + (c.slug || c.id));
        const existing = ctx.store.profiles.find(p => p && (p.id === c.profileId || p.ownerClientId === c.id || p.partition === part));
        if (!existing) {
          const pid = c.profileId || ('ai_' + String(c.slug || c.id).replace(/[^a-zA-Z0-9_-]/g, ''));
          ctx.store.profiles.push({ id: pid, name: c.name || c.slug || 'AI', color: c.color || '#0074e8', kind: 'ai', avatar: c.avatar || '', partition: part, ownerClientId: c.id });
          c.profileId = pid;
        } else {
          if (!existing.kind) existing.kind = 'ai';
          if (!existing.ownerClientId) existing.ownerClientId = c.id;
          if (!existing.partition) existing.partition = part;
          c.profileId = existing.id;
        }
      }
    }
    ctx.store.settings.customEngines = Array.isArray(ctx.store.settings.customEngines) ? ctx.store.settings.customEngines : [];
    if (!['system', 'light', 'dark'].includes(ctx.store.settings.theme)) ctx.store.settings.theme = 'system';
    (ctx.store.bookmarks || []).forEach(b => { if (b.url === 'https://www.bing.com' || b.url === 'https://www.bing.com/') b.url = 'https://cn.bing.com'; });
    Object.values(ctx.store.sitePrefs || {}).forEach(p => { if (p && String(p.lastUrl || '').startsWith('data:')) p.lastUrl = ''; });
    if (!ctx.store._migRemLastOff) {
      Object.values(ctx.store.sitePrefs || {}).forEach(p => { if (p) p.rememberLastUrl = false; });
      ctx.store._migRemLastOff = true;
      saveStore();
    }
    if (!ctx.store._migSleepMail) {
      const cur = String(ctx.store.settings.tabSleepWhitelist || '').split(/[,，\s]+/).map(x => x.trim().toLowerCase()).filter(Boolean);
      const mailDefaults = ['qiye.163.com', '163.com', '126.com', 'yeah.net', 'exmail.qq.com', 'mail.google.com', 'outlook.live.com', 'outlook.office.com', 'mail.139.com'];
      for (const d of mailDefaults) { if (!cur.includes(d)) cur.push(d); }
      ctx.store.settings.tabSleepWhitelist = cur.join(', ');
      ctx.store._migSleepMail = true;
      saveStore();
    }
    if (!ctx.store._migClipboardAsk) {
      if (ctx.store.settings?.sitePermRules?.clipboard === 'allow') {
        ctx.store.settings.sitePermRules.clipboard = 'ask';
      }
      ctx.store._migClipboardAsk = true;
      saveStore();
    }
    if (!ctx.store._migDarkAdaptDefaultOn) {
      if (!ctx.store.settings.darkAdaptUserSet && ctx.store.settings.globalExtDefaults.darkAdapt === false) {
        ctx.store.settings.globalExtDefaults.darkAdapt = true;
      }
      ctx.store._migDarkAdaptDefaultOn = true;
      saveStore();
    }
    return ctx.store;
  }
  let saveStoreTimer = null;
  let _storeDirty = false;
  let _storeWriteChain = Promise.resolve();
  let _storeWriteGen = 0;
  let _storePendingAsync = 0;
  function saveStore(flushSync = false) {
    if (saveStoreTimer) { clearTimeout(saveStoreTimer); saveStoreTimer = null; }
    _storeDirty = false;
    let json;
    try { json = JSON.stringify(ctx.store, null, 1); } catch (e) { console.error(e); return; }
    const gen = ++_storeWriteGen;
    const file = ctx.dataFile();
    const tmp = `${file}.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2, 6)}.tmp`;
    if (flushSync) {
      try {
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(tmp, json);
        fs.renameSync(tmp, file);
      } catch (e) { console.error(e); }
      return;
    }
    _storePendingAsync++;
    _storeWriteChain = _storeWriteChain.then(async () => {
      try {
        if (gen !== _storeWriteGen) return;
        await fs.promises.mkdir(path.dirname(file), { recursive: true });
        await fs.promises.writeFile(tmp, json);
        if (gen !== _storeWriteGen) {
          await fs.promises.unlink(tmp).catch(() => {});
          return;
        }
        await fs.promises.rename(tmp, file);
      } catch (e) { console.error(e); }
      finally { _storePendingAsync = Math.max(0, _storePendingAsync - 1); }
    });
  }
  function saveStoreSoon(delay = 800) {
    _storeDirty = true;
    if (saveStoreTimer) clearTimeout(saveStoreTimer);
    saveStoreTimer = setTimeout(() => { saveStoreTimer = null; saveStore(false); }, delay);
  }
  function flushStoreSave() { if (saveStoreTimer || _storeDirty || _storePendingAsync > 0) saveStore(true); }
  function defaultBookmarks() {
    return [['DeepSeek','https://chat.deepseek.com'],['必应','https://cn.bing.com'],['哔哩哔哩','https://www.bilibili.com'],
      ['GitHub','https://github.com'],['知乎','https://www.zhihu.com'],['淘宝','https://www.taobao.com'],
      ['京东','https://www.jd.com']]
      .map(([title, url], i) => ({ id: 'd' + i, title, url, onDesktop: true, addedAt: Date.now() }));
  }

  const BUILTIN_SEARCH_URLS = {
    bing: 'https://cn.bing.com/search?q={q}&form=QBLH',
    google: 'https://www.google.com/search?q={q}',
    baidu: 'https://www.baidu.com/s?wd={q}',
    sogou: 'https://www.sogou.com/web?query={q}',
    zhihu: 'https://www.zhihu.com/search?type=content&q={q}',
    bili: 'https://search.bilibili.com/all?keyword={q}',
    github: 'https://github.com/search?q={q}',
    xhs: 'https://www.xiaohongshu.com/search_result?keyword={q}',
    ddg: 'https://duckduckgo.com/?q={q}',
    perplexity: 'https://www.perplexity.ai/search?q={q}',
    metaso: 'https://metaso.cn/?q={q}',
  };
  function normalizeInput(text) {
    return normalizeInputWith(text, ctx.store?.settings?.search || 'bing', ctx.store?.settings?.customEngines || [], BUILTIN_SEARCH_URLS);
  }

  function isPrivateSiteUrl(rawUrl) {
    if (!rawUrl || !ctx.store || !Array.isArray(ctx.store.bookmarks)) return false;
    const privBms = ctx.store.bookmarks.filter(b => b && b.private && b.url);
    if (!privBms.length) return false;
    const norm = u => {
      try {
        const p = new URL(String(u || ''));
        return (p.hostname.toLowerCase().replace(/^www\./, '') + p.pathname.replace(/\/+$/, '')).toLowerCase();
      } catch { return String(u || '').trim().toLowerCase().replace(/\/+$/, ''); }
    };
    const hostOf = u => { try { return new URL(String(u || '')).hostname.toLowerCase().replace(/^www\./, ''); } catch { return ''; } };
    const uNorm = norm(rawUrl), uHost = hostOf(rawUrl);
    return privBms.some(b => {
      if (uNorm && norm(b.url) === uNorm) return true;
      const bh = hostOf(b.url);
      return !!(uHost && bh && (uHost === bh || uHost.endsWith('.' + bh)));
    });
  }
  function scrubPrivateHistory(persist = true) {
    if (!ctx.store || !Array.isArray(ctx.store.history) || !ctx.store.history.length) return;
    const before = ctx.store.history.length;
    ctx.store.history = ctx.store.history.filter(h => !isPrivateSiteUrl(h && h.url));
    if (persist && ctx.store.history.length !== before) saveStore();
  }
  function addHistory(url, title, meta = {}) {
    if (!url || !/^https?:\/\//i.test(url) || isPrivateSiteUrl(url)) return;
    const isAi = !!meta.aiManaged;
    const profId = !isAi && meta.profileId ? String(meta.profileId) : '';
    const accountKey = isAi ? 'ai' : (profId ? ('prof:' + profId) : 'default');
    let accountLabel = '个人默认';
    if (isAi) {
      accountLabel = meta.aiClientName ? ('AI · ' + String(meta.aiClientName).slice(0, 24)) : 'AI 协同';
    } else if (profId) {
      const prof = (ctx.store?.profiles || []).find(p => p && p.id === profId);
      accountLabel = prof?.name || '自定义账号';
    }
    ctx.store.history = ctx.store.history.filter(h => !(h.url === url && (h.accountKey || 'default') === accountKey));
    ctx.store.history.unshift({
      url,
      title: title || url,
      time: Date.now(),
      accountKey,
      accountLabel,
      ...(profId ? { profileId: profId } : {}),
      ...(isAi ? { aiManaged: true } : {}),
    });
    ctx.store.history = ctx.store.history.slice(0, 800); saveStoreSoon();
  }
  Object.assign(ctx, { DEFAULT_SITE_PREF, siteKeyOf, getSitePref, getAiDefaultSitePref, getWinSitePref, patchSitePref, loadStore, saveStore, saveStoreSoon, flushStoreSave, normalizeInput, addHistory, isPrivateSiteUrl, scrubPrivateHistory });
}

module.exports = { initStore };

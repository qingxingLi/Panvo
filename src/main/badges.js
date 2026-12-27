'use strict';
const { WebContentsView, Notification, nativeImage, net, session } = require('electron');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const { normHostOf } = require('../shared/site-key');

const SRC_DIR = path.join(__dirname, '..');

function decodeXmlEntities(str) {
  return String(str || '')
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .replace(/\s+/g, ' ').trim();
}

function parseUnreadFromTitle(rawTitle) {
  const title = String(rawTitle || '').trim();
  if (!title) return { count: 0, dot: false };
  const reList = [
    /^\s*[(\[【]\s*(\d{1,4})\+?\s*[)\]】]/,
    /(?:收件箱|Inbox|未读|Unread|消息|Messages|Mail|邮件|通知|Notifications)\s*[(\[【]\s*(\d{1,4})\+?\s*[)\]】]/i,
    /(\d{1,4})\s*(?:封未读|条未读|条新消息|个未读|unread)/i,
    /[(\[【]\s*(\d{1,3})\+?\s*[)\]】]/,
  ];
  for (const re of reList) {
    const m = title.match(re);
    if (m) {
      const n = parseInt(m[1], 10);
      if (n > 0 && !(n >= 1900 && n <= 2099)) return { count: Math.min(999, n), dot: false };
    }
  }
  if (/^[•●*]\s+/.test(title)) return { count: 0, dot: true };
  return { count: 0, dot: false };
}

function initBadges(ctx) {
  const GMAIL_HOST = ['mail', 'google', 'com'].join('.');
  const GITHUB_HOST = ['github', 'com'].join('.');
  const siteBadges = new Map(); // siteKey -> { count: number, dot: boolean }
  const bgMonitors = new Map(); // siteKey -> { view, url, siteKey, title, badgeCount, badgeDot, appBadge, notifyCount }
  let gmailPolledCount = null;
  let gmailFeedSeeded = false;
  let githubPolledCount = null;
  let githubFeedSeeded = false;
  const githubSeenIds = new Set();
  const gmailSeenIds = new Set();
  let lastBadgeSig = '';
  const lastNotifyAt = new Map();
  const prevKnownBadgeCount = new Map();
  const prevKnownBadgeDot = new Map();
  const activeOsNotifications = new Set();
  const DEFAULT_NOTIFY_CFG = { enabled: true, dnd: false, style: 'banner', sound: true, preview: 'always', badge: true, unreadFallback: true, cooldownSec: 12 };
  function getNotifyCfg() {
    return Object.assign({}, DEFAULT_NOTIFY_CFG, ctx.store?.settings?.notifications || {});
  }
  function getEffectiveSiteNotify(siteKey) {
    const g = getNotifyCfg();
    const s = siteKey && ctx.store?.notifySites ? ctx.store.notifySites[siteKey] : null;
    const enabled = g.enabled && (!s || s.enabled !== false);
    const style = (s && s.style && s.style !== 'inherit') ? s.style : g.style;
    const sound = (s && typeof s.sound === 'boolean') ? s.sound : !!g.sound;
    const badge = !!g.badge && (s && typeof s.badge === 'boolean' ? s.badge : true);
    const preview = (s && s.preview && s.preview !== 'inherit') ? s.preview : g.preview;
    return { enabled, dnd: !!g.dnd, style, sound, badge, preview, unreadFallback: !!g.unreadFallback, cooldownSec: Math.max(0, Number(g.cooldownSec) || 0), custom: !!s };
  }
  function resolveSiteMeta(siteKey, fallbackUrl, fallbackTitle) {
    const s = siteKey && ctx.store?.notifySites ? ctx.store.notifySites[siteKey] : null;
    const bm = (ctx.store?.bookmarks || []).find(b => ctx.siteKeyOf(b?.url) === siteKey);
    const bg = ctx.store?.badgeBgSites?.[siteKey];
    const url = fallbackUrl || s?.url || bm?.url || bg?.url || (siteKey ? ('https://' + siteKey) : '');
    const title = fallbackTitle || s?.title || bm?.title || bg?.title || siteKey || 'Panvo';
    return { url, title };
  }
  function getCachedSiteIconImage(siteKey, url) {
    try {
      const host = normHostOf(url) || String(siteKey || '').split('/')[0];
      if (!host) return null;
      const dir = ctx.iconCacheDir();
      const key = crypto.createHash('sha1').update(host).digest('hex').slice(0, 16);
      const metaFile = path.join(dir, key + '.json');
      if (!fs.existsSync(metaFile)) return null;
      const meta = JSON.parse(fs.readFileSync(metaFile, 'utf8'));
      if (!meta?.file || /\.svg$/i.test(meta.file)) return null;
      const fp = path.join(dir, meta.file);
      if (!fs.existsSync(fp)) return null;
      const img = nativeImage.createFromPath(fp);
      return img && !img.isEmpty() ? img : null;
    } catch { return null; }
  }

  function dispatchSiteNotification(opts = {}) {
    const siteKey = opts.siteKey || ctx.siteKeyOf(opts.url) || '';
    const eff = getEffectiveSiteNotify(siteKey);
    const bypass = !!opts.bypassCooldown;
    if (!bypass) {
      if (!eff.enabled) return { ok: false, suppressed: true, reason: 'disabled' };
      if (eff.dnd) return { ok: false, suppressed: true, reason: 'dnd' };
      if (eff.style === 'none') return { ok: false, suppressed: true, reason: 'style-none' };
      const cdMs = eff.cooldownSec * 1000;
      if (cdMs > 0 && siteKey) {
        const prevAt = lastNotifyAt.get(siteKey) || 0;
        if (Date.now() - prevAt < cdMs) return { ok: false, suppressed: true, reason: 'cooldown' };
      }
    } else if (eff.style === 'none') {
      return { ok: false, suppressed: true, reason: 'style-none' };
    }
    if (siteKey && !bypass) lastNotifyAt.set(siteKey, Date.now());
    const meta = resolveSiteMeta(siteKey, opts.url, opts.siteTitle);
    const siteLabel = String(meta.title || siteKey || 'Panvo').trim();
    const rawTitle = String(opts.title || '').trim();
    const rawBody = String(opts.body || '').replace(/\s+/g, ' ').trim();
    const title = (rawTitle || siteLabel).slice(0, 96);
    const subtitle = (rawTitle && rawTitle.toLowerCase() !== siteLabel.toLowerCase()) ? siteLabel.slice(0, 64) : '';
    const winFocused = !!(ctx.win && !ctx.win.isDestroyed() && ctx.win.isFocused());
    let displayBody = rawBody;
    if (eff.preview === 'never') displayBody = '您有一条新消息（已隐藏预览）';
    else if (eff.preview === 'whenActive' && !winFocused) displayBody = '您有一条新消息（窗口未激活时已隐藏预览）';
    else if (!displayBody) displayBody = '来自 ' + siteLabel + ' 的新消息';
    displayBody = displayBody.slice(0, 180);
    const isSilent = opts.silent === true || !eff.sound;
    const onActivate = () => {
      try {
        if (ctx.win && !ctx.win.isDestroyed()) {
          if (ctx.win.isMinimized()) ctx.win.restore();
          ctx.win.show();
          ctx.win.focus();
          if (meta.url) ctx.win.webContents.send('notify:focus-site', { siteKey, url: meta.url, title: siteLabel });
        }
      } catch {}
    };
    let osSent = false;
    try {
      if (Notification && Notification.isSupported()) {
        const nOpts = {
          title,
          subtitle: subtitle || undefined,
          body: displayBody,
          silent: isSilent,
          timeoutType: eff.style === 'alert' ? 'never' : 'default',
        };
        const ic = getCachedSiteIconImage(siteKey, meta.url);
        if (ic) nOpts.icon = ic;
        const n = new Notification(nOpts);
        activeOsNotifications.add(n);
        n.on('click', () => { onActivate(); activeOsNotifications.delete(n); });
        n.on('close', () => { activeOsNotifications.delete(n); });
        n.show();
        osSent = true;
      }
    } catch (e) { console.warn('[notify] OS notification failed:', e.message); }
    if (eff.style === 'alert' && ctx.win && !ctx.win.isDestroyed()) {
      ctx.win.webContents.send('notify:inapp-alert', {
        id: 'al-' + Date.now() + '-' + Math.random().toString(36).slice(2, 7),
        siteKey,
        url: meta.url,
        siteTitle: siteLabel,
        title,
        subtitle,
        body: displayBody,
        sticky: true,
        ts: Date.now(),
      });
    }
    return { ok: osSent || eff.style === 'alert', style: eff.style, silent: isSilent, preview: eff.preview, osSent };
  }

  const BADGE_HOOK_JS = String.raw`((__NONCE__) => {
    if (window.__panvoBadgeHooked) return;
    window.__panvoBadgeHooked = true;
    const emit = (payload) => {
      try { console.debug('__PANVO_BADGE__:' + __NONCE__ + ':' + JSON.stringify(payload)); } catch {}
    };
    try {
      const origSet = navigator.setAppBadge ? navigator.setAppBadge.bind(navigator) : null;
      const origClr = navigator.clearAppBadge ? navigator.clearAppBadge.bind(navigator) : null;
      navigator.setAppBadge = function(n) {
        if (n === undefined || n === null) emit({ appBadge: -1 });
        else emit({ appBadge: Math.max(0, Math.min(999, Number(n) || 0)) });
        return origSet ? origSet(n) : Promise.resolve();
      };
      navigator.clearAppBadge = function() {
        emit({ appBadge: 0 });
        return origClr ? origClr() : Promise.resolve();
      };
    } catch {}
    try {
      const OrigNotif = window.Notification;
      if (OrigNotif && !OrigNotif.__panvoWrapped) {
        const WrappedNotif = function(title, opts) {
          const o = opts && typeof opts === 'object' ? opts : {};
          emit({
            notify: {
              title: String(title || '').slice(0, 120),
              body: String(o.body || '').slice(0, 240),
              tag: String(o.tag || '').slice(0, 80),
              silent: !!o.silent,
            }
          });
          const shim = Object.create(WrappedNotif.prototype);
          shim.title = String(title || '');
          shim.body = String(o.body || '');
          shim.tag = String(o.tag || '');
          shim.icon = String(o.icon || '');
          shim.data = o.data ?? null;
          shim.silent = !!o.silent;
          shim.onclick = null; shim.onclose = null; shim.onerror = null; shim.onshow = null;
          shim.close = () => { try { if (typeof shim.onclose === 'function') shim.onclose(new Event('close')); } catch {} };
          shim.addEventListener = () => {};
          shim.removeEventListener = () => {};
          shim.dispatchEvent = () => true;
          setTimeout(() => { try { if (typeof shim.onshow === 'function') shim.onshow(new Event('show')); } catch {} }, 0);
          return shim;
        };
        WrappedNotif.prototype = OrigNotif.prototype;
        Object.defineProperty(WrappedNotif, 'permission', { get: () => OrigNotif.permission });
        if (OrigNotif.requestPermission) WrappedNotif.requestPermission = OrigNotif.requestPermission.bind(OrigNotif);
        WrappedNotif.__panvoWrapped = true;
        window.Notification = WrappedNotif;
      }
    } catch {}
    try {
      const hn = (location.hostname || '').toLowerCase();
      const isDouyin = hn === 'douyin.com' || hn.endsWith('.douyin.com');
      const isBili = hn === 'bilibili.com' || hn.endsWith('.bilibili.com');
      if (isDouyin || isBili) {
        let lastSig = '';
        const scanDomBadge = () => {
          if (document.hidden) return;
          let count = 0, dot = false;
          if (isDouyin) {
            const headerRoot = document.querySelector('#douyin-header, header, [data-e2e="douyin-header"]');
            if (!headerRoot) return;
            const candSet = new Set();
            if (headerRoot) {
              headerRoot.querySelectorAll('[data-e2e*="im"],[data-e2e*="notice"],[data-e2e*="message"],[aria-label*="私信"],[aria-label*="通知"],[aria-label*="消息"]').forEach(el => candSet.add(el));
              headerRoot.querySelectorAll('a,button,div,span,p,li').forEach(el => {
                if (el.children.length > 2) return;
                const txt = (el.getAttribute('aria-label') || el.textContent || '').trim();
                if (!txt || txt.length > 16 || !/^(私信|通知|消息)$/.test(txt.replace(/\d+\+?/g, '').trim())) return;
                let box = el;
                for (let k = 0; k < 3 && box.parentElement; k++) {
                  const pr = box.parentElement.getBoundingClientRect();
                  if (pr.width > 0 && pr.width <= 140 && pr.height > 0 && pr.height <= 96) box = box.parentElement;
                  else break;
                }
                candSet.add(box);
              });
            }
            candSet.forEach(scope => {
              scope.querySelectorAll('span,div,sup,i,em,p').forEach(b => {
                if (b.children.length > 0) return;
                const r = b.getBoundingClientRect();
                if (r.width === 0 || r.height === 0 || r.width > 64 || r.height > 44) return;
                const bt = (b.textContent || '').trim();
                if (/^\d{1,3}\+?$/.test(bt)) {
                  const n = Math.min(999, parseInt(bt, 10) || 0);
                  if (n > 0) count = Math.max(count, n);
                } else if (!bt) {
                  const cs = getComputedStyle(b);
                  const w = parseFloat(cs.width) || 0, h = parseFloat(cs.height) || 0;
                  const m = (cs.backgroundColor || '').match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/);
                  if (w >= 4 && w <= 16 && h >= 4 && h <= 16 && m && +m[1] >= 170 && +m[2] <= 115 && +m[3] <= 135) dot = true;
                }
              });
            });
          } else if (isBili) {
            const links = document.querySelectorAll('a[href*="message.bilibili.com"],.header-entry-mini');
            links.forEach(el => {
              const nums = el.querySelectorAll('.num,.red-num,.bili-badge,[class*="num"]');
              nums.forEach(nEl => {
                const bt = (nEl.textContent || '').trim();
                if (/^\d{1,3}\+?$/.test(bt)) {
                  const n = Math.min(999, parseInt(bt, 10) || 0);
                  if (n > 0) count = Math.max(count, n);
                }
              });
            });
          }
          const sig = count + ':' + (dot ? 1 : 0);
          if (sig !== lastSig) { lastSig = sig; emit({ domBadge: count, domDot: dot }); }
        };
        const runIdleScan = () => {
          if (document.hidden) return;
          if (typeof requestIdleCallback === 'function') requestIdleCallback(scanDomBadge, { timeout: 1500 });
          else scanDomBadge();
        };
        setInterval(runIdleScan, 5000);
        setTimeout(runIdleScan, 3500);
      }
    } catch {}
  })`;
  function getBadgesPayload() {
    const badges = {};
    for (const [k, v] of siteBadges.entries()) {
      if (v && (v.count > 0 || v.dot) && getEffectiveSiteNotify(k).badge) {
        badges[k] = { count: v.count || 0, dot: !!v.dot };
      }
    }
    return { badges, bgSites: ctx.store?.badgeBgSites || {}, notifySites: ctx.store?.notifySites || {} };
  }
  function broadcastBadges(force = false) {
    if (!ctx.win || ctx.win.isDestroyed()) return;
    const payload = getBadgesPayload();
    const sig = JSON.stringify(payload);
    if (!force && sig === lastBadgeSig) return;
    lastBadgeSig = sig;
    ctx.win.webContents.send('badges-updated', payload);
  }
  function persistSiteBadge(siteKey, val) {
    if (!ctx.store) return;
    ctx.store.siteBadges = ctx.store.siteBadges || {};
    const prev = ctx.store.siteBadges[siteKey];
    if (val && (val.count > 0 || val.dot)) {
      if (!prev || prev.count !== val.count || !!prev.dot !== !!val.dot) {
        ctx.store.siteBadges[siteKey] = { count: val.count || 0, dot: !!val.dot };
        (ctx.saveStoreSoon || ctx.saveStore)();
      }
    } else if (prev) {
      delete ctx.store.siteBadges[siteKey];
      (ctx.saveStoreSoon || ctx.saveStore)();
    }
  }
  function recomputeSiteBadge(siteKey) {
    if (!siteKey) return;
    let bestCount = 0, hasDot = false, hasLiveSource = false, isSiteFocused = false;
    for (const t of ctx.wins.values()) {
      if (t.incognito || t.aiManaged || t.siteKey !== siteKey) continue;
      hasLiveSource = true;
      if (t.id === ctx.focusedId && ctx.win && !ctx.win.isDestroyed() && ctx.win.isFocused()) isSiteFocused = true;
      if (typeof t.appBadge === 'number' && t.appBadge > 0) bestCount = Math.max(bestCount, t.appBadge);
      else if (t.appBadge === -1) hasDot = true;
      if (t.badgeCount > 0) bestCount = Math.max(bestCount, t.badgeCount);
      if (t.domBadge > 0) bestCount = Math.max(bestCount, t.domBadge);
      if (t.apiBadge > 0) bestCount = Math.max(bestCount, t.apiBadge);
      if (t.badgeDot || t.domDot) hasDot = true;
      if (t.notifyCount > 0) bestCount = Math.max(bestCount, t.notifyCount);
    }
    if (siteKey === GITHUB_HOST && typeof githubPolledCount === 'number') {
      hasLiveSource = true;
      bestCount = Math.max(bestCount, githubPolledCount);
    }
    if (!hasLiveSource) {
      const bg = bgMonitors.get(siteKey);
      if (bg && bg._loaded) {
        hasLiveSource = true;
        if (typeof bg.appBadge === 'number' && bg.appBadge > 0) bestCount = Math.max(bestCount, bg.appBadge);
        else if (bg.appBadge === -1) hasDot = true;
        if (bg.badgeCount > 0) bestCount = Math.max(bestCount, bg.badgeCount);
        if (bg.domBadge > 0) bestCount = Math.max(bestCount, bg.domBadge);
        if (bg.badgeDot || bg.domDot) hasDot = true;
        if (bg.notifyCount > 0) bestCount = Math.max(bestCount, bg.notifyCount);
      } else if (siteKey === GMAIL_HOST && typeof gmailPolledCount === 'number') {
        hasLiveSource = true;
        bestCount = Math.max(bestCount, gmailPolledCount);
      } else if (siteKey === GITHUB_HOST && typeof githubPolledCount === 'number') {
        hasLiveSource = true;
        bestCount = Math.max(bestCount, githubPolledCount);
      } else {
        const cached = ctx.store?.siteBadges?.[siteKey];
        if (cached && (cached.count > 0 || cached.dot)) {
          siteBadges.set(siteKey, { count: Number(cached.count) || 0, dot: !!cached.dot });
        }
        broadcastBadges();
        return;
      }
    }
    const hadPrev = prevKnownBadgeCount.has(siteKey);
    const prevCount = hadPrev ? prevKnownBadgeCount.get(siteKey) : bestCount;
    const prevDot = prevKnownBadgeDot.has(siteKey) ? prevKnownBadgeDot.get(siteKey) : hasDot;
    prevKnownBadgeCount.set(siteKey, bestCount);
    prevKnownBadgeDot.set(siteKey, hasDot);
    const countUp = hadPrev && bestCount > prevCount;
    const dotUp = hadPrev && !prevDot && hasDot && bestCount === 0;
    if ((countUp || dotUp) && !isSiteFocused) {
      const eff = getEffectiveSiteNotify(siteKey);
      if (eff.unreadFallback) {
        const delta = countUp ? (bestCount - prevCount) : 1;
        dispatchSiteNotification({
          siteKey,
          title: resolveSiteMeta(siteKey).title,
          body: countUp ? ('新增 ' + delta + ' 条未读消息（当前共 ' + bestCount + ' 条）') : '收到新的未读消息提醒',
          source: 'unread-delta',
        });
      }
    }
    if (bestCount > 0 || hasDot) {
      const val = { count: bestCount, dot: bestCount === 0 && hasDot };
      siteBadges.set(siteKey, val);
      persistSiteBadge(siteKey, val);
    } else {
      siteBadges.delete(siteKey);
      persistSiteBadge(siteKey, null);
    }
    broadcastBadges();
  }
  function attachBadgeHooks(wc, targetObj, getSiteKey, isFocusedFn) {
    if (targetObj?.aiManaged) return;
    const hookNonce = crypto.randomBytes(8).toString('hex');
    const pwdPrefix = `__PANVO_PWD__:${hookNonce}:`;
    const badgePrefix = `__PANVO_BADGE__:${hookNonce}:`;
    try {
      const skInit = getSiteKey();
      if (skInit && (skInit.includes('douyin.com') || skInit.includes('bilibili.com') || bgMonitors.has(skInit))) {
        wc.setBackgroundThrottling(false);
      }
    } catch {}
    wc.on('dom-ready', () => {
      if ('_loaded' in targetObj) targetObj._loaded = true;
      wc.executeJavaScript(`(${BADGE_HOOK_JS})(${JSON.stringify(hookNonce)});`).catch(() => {});
      if (ctx.store?.settings?.passwordSave !== false && !targetObj.incognito && !targetObj.aiManaged) {
        wc.executeJavaScript(`(${ctx.PWD_CAPTURE_JS})(${JSON.stringify(hookNonce)});`).catch(() => {});
      }
      const parsed = parseUnreadFromTitle(wc.getTitle());
      targetObj.badgeCount = parsed.count;
      targetObj.badgeDot = parsed.dot;
      recomputeSiteBadge(getSiteKey());
    });
    wc.on('console-message', (ev, level, msg) => {
      const text = typeof ev === 'object' && ev && typeof ev.message === 'string' ? ev.message : String(msg || '');
      if (text.startsWith(pwdPrefix)) {
        if (ctx.store?.settings?.passwordSave === false || targetObj.incognito || targetObj.aiManaged) return;
        try { ctx.handleCapturedPassword(JSON.parse(text.slice(pwdPrefix.length)), wc); } catch {}
        return;
      }
      if (!text.startsWith(badgePrefix)) return;
      try {
        const d = JSON.parse(text.slice(badgePrefix.length));
        const sk = getSiteKey();
        if ('_loaded' in targetObj) targetObj._loaded = true;
        if (typeof d.appBadge === 'number') targetObj.appBadge = d.appBadge;
        if (typeof d.domBadge === 'number') targetObj.domBadge = d.domBadge;
        if (typeof d.domDot === 'boolean') targetObj.domDot = d.domDot;
        if (d.notify) {
          const focused = isFocusedFn() && !!(ctx.win && !ctx.win.isDestroyed() && ctx.win.isFocused());
          if (!focused) targetObj.notifyCount = Math.min(99, (targetObj.notifyCount || 0) + 1);
          const payload = typeof d.notify === 'object' ? d.notify : { title: '', body: '' };
          let curUrl = targetObj.url || '';
          try { if (!wc.isDestroyed()) curUrl = wc.getURL() || curUrl; } catch {}
          dispatchSiteNotification({
            siteKey: sk,
            url: curUrl,
            siteTitle: targetObj.title || '',
            title: payload.title,
            body: payload.body,
            tag: payload.tag,
            silent: !!payload.silent,
            source: 'web-notification',
          });
        }
        recomputeSiteBadge(sk);
      } catch {}
    });
  }


  function stopBgMonitor(siteKey) {
    const bg = bgMonitors.get(siteKey);
    if (!bg) return;
    bgMonitors.delete(siteKey);
    try { if (ctx.win && !ctx.win.isDestroyed() && bg.view) ctx.win.contentView.removeChildView(bg.view); } catch {}
    try {
      if (bg.view?.webContents && !bg.view.webContents.isDestroyed()) {
        bg.view.webContents.removeAllListeners();
        bg.view.webContents.close();
      }
    } catch {}
    bg.view = null;
  }
  function startBgMonitor(siteKey, url) {
    if (!siteKey || !url || bgMonitors.has(siteKey) || !ctx.win || ctx.win.isDestroyed()) return;
    const view = new WebContentsView({ webPreferences: { partition: ctx.PARTITION, contextIsolation: true, nodeIntegration: false, sandbox: true, backgroundThrottling: false } });
    view.setVisible(false);
    view.setBounds({ x: -2000, y: -2000, width: 1024, height: 700 });
    ctx.win.contentView.addChildView(view);
    const wc = view.webContents;
    try { wc.setAudioMuted(true); } catch {}
    const bg = { view, url, siteKey, title: '', badgeCount: 0, badgeDot: false, appBadge: null, notifyCount: 0, _loaded: false };
    bgMonitors.set(siteKey, bg);
    attachBadgeHooks(wc, bg, () => bg.siteKey, () => false);
    wc.on('did-finish-load', () => { bg._loaded = true; recomputeSiteBadge(bg.siteKey); });
    wc.on('page-title-updated', (e, title) => {
      bg._loaded = true;
      bg.title = title;
      const parsed = parseUnreadFromTitle(title);
      bg.badgeCount = parsed.count;
      bg.badgeDot = parsed.dot;
      recomputeSiteBadge(bg.siteKey);
    });
    wc.loadURL(ctx.normalizeInput(url)).catch(() => {});
  }
  function syncBgMonitors() {
    const wanted = ctx.store?.badgeBgSites || {};
    const openKeys = new Set([...ctx.wins.values()].filter(t => !t.incognito && !t.aiManaged && t.siteKey).map(t => t.siteKey));
    for (const sk of [...bgMonitors.keys()]) {
      if (!wanted[sk] || openKeys.has(sk)) stopBgMonitor(sk);
    }
    for (const [sk, info] of Object.entries(wanted)) {
      if (!openKeys.has(sk) && info?.url) startBgMonitor(sk, info.url);
    }
  }
  async function pollGmailUnread() {
    const hasGmailBm = (ctx.store?.bookmarks || []).some(b => normHostOf(b?.url) === GMAIL_HOST) || !!ctx.store?.notifySites?.[GMAIL_HOST];
    if (!hasGmailBm) { if (gmailPolledCount) { gmailPolledCount = 0; recomputeSiteBadge(GMAIL_HOST); } return; }
    const openGmail = [...ctx.wins.values()].some(t => !t.incognito && !t.aiManaged && t.siteKey === GMAIL_HOST);
    if (openGmail || bgMonitors.has(GMAIL_HOST)) return;
    try {
      const ses = session.fromPartition(ctx.PARTITION);
      const fetcher = typeof ses.fetch === 'function' ? ses.fetch.bind(ses) : null;
      if (!fetcher) return;
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 8000);
      const res = await fetcher('https://' + GMAIL_HOST + '/mail/feed/atom', { signal: ctrl.signal, redirect: 'follow' });
      clearTimeout(timer);
      if (!res.ok) return;
      const xml = await res.text();
      const entries = [];
      const entryRe = /<entry>([\s\S]*?)<\/entry>/gi;
      let em;
      while ((em = entryRe.exec(xml)) !== null) {
        const block = em[1];
        const idM = block.match(/<id>([\s\S]*?)<\/id>/i);
        const titleM = block.match(/<title>([\s\S]*?)<\/title>/i);
        const sumM = block.match(/<summary>([\s\S]*?)<\/summary>/i);
        const authM = block.match(/<author>[\s\S]*?<name>([\s\S]*?)<\/name>[\s\S]*?<\/author>/i);
        const eid = decodeXmlEntities(idM?.[1] || '');
        if (eid) entries.push({ id: eid, title: decodeXmlEntities(titleM?.[1] || '新邮件'), summary: decodeXmlEntities(sumM?.[1] || ''), author: decodeXmlEntities(authM?.[1] || '') });
      }
      if (!gmailFeedSeeded) {
        entries.forEach(it => gmailSeenIds.add(it.id));
        gmailFeedSeeded = true;
      } else {
        const fresh = entries.filter(it => !gmailSeenIds.has(it.id));
        fresh.forEach(it => gmailSeenIds.add(it.id));
        if (gmailSeenIds.size > 200) {
          const keep = [...gmailSeenIds].slice(-120);
          gmailSeenIds.clear(); keep.forEach(k => gmailSeenIds.add(k));
        }
        fresh.slice(0, 2).forEach((it, idx) => {
          dispatchSiteNotification({
            siteKey: GMAIL_HOST,
            url: 'https://' + GMAIL_HOST,
            siteTitle: 'Gmail',
            title: it.author ? (it.author + ' · ' + it.title) : it.title,
            body: it.summary || '您收到一封新邮件',
            source: 'gmail-atom',
            bypassCooldown: idx > 0,
          });
        });
      }
      const m = xml.match(/<fullcount>(\d+)<\/fullcount>/i);
      if (m) {
        const n = Math.min(999, parseInt(m[1], 10) || 0);
        if (n !== gmailPolledCount) { gmailPolledCount = n; recomputeSiteBadge(GMAIL_HOST); }
      }
    } catch {}
  }
  const BILI_HOST = ['bilibili', 'com'].join('.');
  const BILI_API_HOST = ['api', 'bilibili', 'com'].join('.');
  const BILI_VC_HOST = ['api', 'vc', 'bilibili', 'com'].join('.');
  let biliPrevCounts = null;
  async function pollOpenBilibiliUnread() {
    const biliWins = [...ctx.wins.values()].filter(t => !t.incognito && !t.aiManaged && !t.sleeping && (t.siteKey === BILI_HOST || String(t.siteKey || '').endsWith('.' + BILI_HOST)));
    if (!biliWins.length) { biliPrevCounts = null; return; }
    try {
      const ses = session.fromPartition(ctx.PARTITION);
      const fetcher = typeof ses.fetch === 'function' ? ses.fetch.bind(ses) : null;
      if (!fetcher) return;
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 7000);
      const [r1, r2] = await Promise.all([
        fetcher('https://' + BILI_API_HOST + '/x/msgfeed/unread', { signal: ctrl.signal }).then(r => r.ok ? r.json() : null).catch(() => null),
        fetcher('https://' + BILI_VC_HOST + '/session_svr/v1/session_svr/single_unread', { signal: ctrl.signal }).then(r => r.ok ? r.json() : null).catch(() => null),
      ]);
      clearTimeout(timer);
      const d1 = r1?.code === 0 ? (r1.data || {}) : null;
      const d2 = r2?.code === 0 ? (r2.data || {}) : null;
      if (!d1 && !d2) return;
      const dm = (Number(d2?.unfollow_unread) || 0) + (Number(d2?.follow_unread) || 0);
      const replyAt = (Number(d1?.reply) || 0) + (Number(d1?.at) || 0) + (Number(d1?.sys_msg) || 0);
      const likeCnt = Number(d1?.like) || 0;
      const total = Math.min(999, dm + replyAt + likeCnt);
      const anyFocused = biliWins.some(t => t.id === ctx.focusedId && ctx.win && !ctx.win.isDestroyed() && ctx.win.isFocused());
      if (biliPrevCounts && !anyFocused) {
        const newDm = dm - biliPrevCounts.dm;
        const newReply = replyAt - biliPrevCounts.replyAt;
        if (newDm > 0 || newReply > 0) {
          const parts = [];
          if (newDm > 0) parts.push(newDm + ' 条新私信');
          if (newReply > 0) parts.push(newReply + ' 条回复/@提醒');
          dispatchSiteNotification({
            siteKey: biliWins[0].siteKey,
            url: biliWins[0].url || ('https://www.' + BILI_HOST),
            siteTitle: '哔哩哔哩',
            title: '哔哩哔哩 · 新消息提醒',
            body: '收到 ' + parts.join('、') + '（当前共 ' + total + ' 条未读）',
            source: 'bili-open-poll',
          });
        }
      }
      biliPrevCounts = { dm, replyAt, total };
      const keys = new Set();
      biliWins.forEach(t => { t.apiBadge = total; if (t.siteKey) keys.add(t.siteKey); });
      keys.forEach(sk => recomputeSiteBadge(sk));
    } catch {}
  }
  async function pollGithubUnread() {
    const hasGh = (ctx.store?.bookmarks || []).some(b => normHostOf(b?.url) === GITHUB_HOST) || !!ctx.store?.notifySites?.[GITHUB_HOST] || [...ctx.wins.values()].some(t => !t.incognito && !t.aiManaged && t.siteKey === GITHUB_HOST);
    if (!hasGh) { if (githubPolledCount) { githubPolledCount = 0; recomputeSiteBadge(GITHUB_HOST); } return; }
    try {
      const ses = session.fromPartition(ctx.PARTITION);
      const fetcher = typeof ses.fetch === 'function' ? ses.fetch.bind(ses) : null;
      if (!fetcher) return;
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 9000);
      const res = await fetcher('https://' + GITHUB_HOST + '/notifications?query=is%3Aunread', { signal: ctrl.signal, redirect: 'follow' });
      clearTimeout(timer);
      if (!res.ok) return;
      if (String(res.url || '').includes('/login')) return;
      const html = await res.text();
      if (!html || (/Sign in to GitHub/i.test(html) && !/notifications-list/i.test(html))) return;
      const items = [];
      const itemRe = /<li[^>]*data-notification-id="(\d+)"[^>]*>([\s\S]*?)<\/li>/gi;
      let m;
      while ((m = itemRe.exec(html)) !== null) {
        const nid = m[1];
        const block = m[2];
        const hrefM = block.match(/<a[^>]*class="[^"]*notification-list-item-link[^"]*"[^>]*href="([^"]+)"/i) || block.match(/href="(\/[^"\s]+\/(?:issues|pull|discussions|releases|commit)\/[^"\s]+)"/i);
        const rawHref = hrefM ? decodeXmlEntities(hrefM[1]) : '/notifications';
        const itemUrl = rawHref.startsWith('http') ? rawHref : ('https://' + GITHUB_HOST + rawHref);
        const repoM = rawHref.match(/^\/([^/]+\/[^/]+)\//);
        const repo = repoM ? repoM[1] : '';
        const titleM = block.match(/<(?:p|span)[^>]*class="[^"]*markdown-title[^"]*"[^>]*>([\s\S]*?)<\/(?:p|span)>/i);
        const rawTitle = titleM ? titleM[1].replace(/<[^>]+>/g, ' ') : '';
        const title = decodeXmlEntities(rawTitle) || '您有一条新的 GitHub 通知';
        items.push({ id: nid, url: itemUrl, repo, title });
      }
      let unreadCount = items.length;
      const cntM = html.match(/Inbox[\s\S]{0,240}?<span[^>]*class="[^"]*Counter[^"]*"[^>]*>\s*(\d+)\+?\s*<\/span>/i) || html.match(/aria-label="(\d+) unread notification/i);
      if (cntM) unreadCount = Math.max(unreadCount, Math.min(999, parseInt(cntM[1], 10) || 0));
      if (/All caught up|No unread notifications/i.test(html) && !items.length) unreadCount = 0;
      const anyGhFocused = [...ctx.wins.values()].some(t => !t.incognito && !t.aiManaged && t.siteKey === GITHUB_HOST && t.id === ctx.focusedId && ctx.win && !ctx.win.isDestroyed() && ctx.win.isFocused());
      if (!githubFeedSeeded) {
        items.forEach(it => githubSeenIds.add(it.id));
        githubFeedSeeded = true;
      } else if (!anyGhFocused) {
        const fresh = items.filter(it => !githubSeenIds.has(it.id));
        fresh.forEach(it => githubSeenIds.add(it.id));
        if (githubSeenIds.size > 300) {
          const keep = [...githubSeenIds].slice(-180);
          githubSeenIds.clear(); keep.forEach(k => githubSeenIds.add(k));
        }
        fresh.slice(0, 2).forEach((it, idx) => {
          dispatchSiteNotification({
            siteKey: GITHUB_HOST,
            url: it.url,
            siteTitle: 'GitHub',
            title: it.repo ? ('GitHub · ' + it.repo) : 'GitHub 新通知',
            body: it.title,
            source: 'github-poll',
            bypassCooldown: idx > 0,
          });
        });
      } else {
        items.forEach(it => githubSeenIds.add(it.id));
      }
      if (unreadCount !== githubPolledCount) {
        githubPolledCount = unreadCount;
        recomputeSiteBadge(GITHUB_HOST);
      }
    } catch {}
  }
  Object.assign(ctx, { GMAIL_HOST, GITHUB_HOST, siteBadges, bgMonitors, prevKnownBadgeCount, resolveSiteMeta, dispatchSiteNotification, parseUnreadFromTitle, getBadgesPayload, broadcastBadges, recomputeSiteBadge, attachBadgeHooks, stopBgMonitor, syncBgMonitors, pollGmailUnread, pollOpenBilibiliUnread, pollGithubUnread });
}

module.exports = { initBadges, parseUnreadFromTitle, decodeXmlEntities };

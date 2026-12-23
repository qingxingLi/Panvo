'use strict';
const { nativeTheme } = require('electron');

function initWinFit(ctx) {
  function isMobileActive(t, pref) {
    const p = pref || ctx.getWinSitePref(t);
    if (t?.aiManaged) return p.browseMode === 'mobile';
    return p.browseMode === 'mobile' || (p.browseMode === 'auto' && t?.autoMode === 'mobile');
  }
  function calcAiPipZoom(t, availW) {
    const w = Math.max(120, Number(availW || t?.bounds?.width || 240));
    const basePipZoom = Math.max(0.24, Math.min(0.36, +(w / 760).toFixed(3)));
    if (t && t.pipContentW && t.pipContentW > 300 && t.pipContentW * basePipZoom > w + 8) {
      return Math.max(0.18, Math.min(basePipZoom, +((w - 2) / t.pipContentW).toFixed(3)));
    }
    return basePipZoom;
  }
  function applyInstantFit(t, availW) {
    if (!t || !t.view || t.view.webContents.isDestroyed()) return;
    if (t.aiManaged && t.aiPip) {
      if (availW < 80) return;
      const targetZoom = calcAiPipZoom(t, availW);
      t.zoom = targetZoom;
      t.effectiveZoom = targetZoom;
      try {
        if (Math.abs((t.view.webContents.getZoomFactor() || 1) - targetZoom) >= 0.01) {
          t.view.webContents.setZoomFactor(targetZoom);
        }
      } catch {}
      return;
    }
    if (availW < 200) return;
    const isAiExpanded = !!(t.aiManaged && !t.aiPip);
    const pref = isAiExpanded ? { autoFit: t.aiAutoFit !== false, zoom: t.aiNormalZoom || 1, browseMode: 'desktop' } : ctx.getSitePref(t.siteKey);
    const autoFit = isAiExpanded ? (t.aiAutoFit !== false) : (t.autoFit !== false);
    if (!autoFit) return;
    const baseZoom = Math.min(2.5, Math.max(0.5, Number(isAiExpanded ? (t.aiNormalZoom || 1) : (t.zoom || 1)) || 1));
    if (!isAiExpanded && isMobileActive(t, pref) && t.isMobileViewport) {
      if (Math.abs((t.effectiveZoom || t.zoom || 1) - baseZoom) >= 0.015) {
        t.effectiveZoom = baseZoom;
        try { t.view.webContents.setZoomFactor(baseZoom); } catch {}
      }
      return;
    }
    if (!t.naturalContentW) {
      if (isAiExpanded && (t.view.webContents.getZoomFactor() || 1) < 0.5) {
        t.zoom = baseZoom;
        t.effectiveZoom = baseZoom;
        try { t.view.webContents.setZoomFactor(baseZoom); } catch {}
      }
      return;
    }
    const neededW = t.naturalContentW * baseZoom;
    const targetZoom = neededW > availW + 12
      ? Math.max(0.58, Math.min(baseZoom, +((availW - 4) / t.naturalContentW).toFixed(2)))
      : baseZoom;
    if (Math.abs((t.effectiveZoom || t.zoom || 1) - targetZoom) >= 0.015) {
      t.effectiveZoom = targetZoom;
      try { t.view.webContents.setZoomFactor(targetZoom); } catch {}
    }
  }
  function buildMeasureContentWJs(skipScanOnMobileVp = false) {
    return `(() => {
    const vw = window.innerWidth || 0;
    const vpMeta = document.querySelector('meta[name="viewport"]')?.getAttribute('content') || '';
    const hasMobileVp = /width\\s*=\\s*device-width/i.test(vpMeta);
    if (vw <= 120 || (${skipScanOnMobileVp ? 'true' : 'false'} && hasMobileVp)) {
      return { vw, sw: vw, contentW: 0, hasMobileVp };
    }
    const de = document.documentElement, bd = document.body;
    const deOx = de ? getComputedStyle(de).overflowX : '';
    const bdOx = bd ? getComputedStyle(bd).overflowX : '';
    const rootClipped = deOx === 'hidden' || deOx === 'clip' || bdOx === 'hidden' || bdOx === 'clip';
    const rawSw = Math.max(de ? de.scrollWidth : 0, bd ? bd.scrollWidth : 0);
    const rawSh = Math.max(de ? de.scrollHeight : 0, bd ? bd.scrollHeight : 0);
    const appEl = document.getElementById('app') || document.getElementById('root') || document.getElementById('i_cecream');
    const sig = vw + '|' + (rootClipped ? 1 : 0) + '|' + rawSw + '|' + rawSh + '|' + (bd ? bd.childElementCount : 0) + '|' + (appEl ? appEl.childElementCount : 0) + '|' + (hasMobileVp ? 1 : 0) + '|' + location.href;
    const prev = window.__panvoFitCache;
    if (prev && prev.sig === sig) {
      return { vw: prev.vw, sw: prev.sw, contentW: prev.contentW, hasMobileVp: prev.hasMobileVp };
    }
    let sw = rootClipped ? vw : rawSw;
    let contentW = 0;
    const sels = 'body > *, #app > *, #i_cecream > *, header, nav, main, [class*="header"], [class*="layout"], [class*="container"], [class*="wrapper"]';
    const nodes = document.querySelectorAll(sels);
    const cap = Math.min(nodes.length, 60);
    const clippedCache = new WeakMap();
    const isAncestorClipped = (el) => {
      const p = el.parentElement;
      if (!p || p === de || p === bd) return false;
      const hit = clippedCache.get(p);
      if (hit !== undefined) return hit;
      const ox = getComputedStyle(p).overflowX;
      const res = (ox === 'hidden' || ox === 'clip' || ox === 'auto' || ox === 'scroll') || isAncestorClipped(p);
      clippedCache.set(p, res);
      return res;
    };
    for (let i = 0; i < cap; i++) {
      const el = nodes[i];
      const r = el.getBoundingClientRect();
      if (r.width < 200 || r.height < 20) continue;
      if (r.right <= 0 || r.left >= vw) continue;
      const st = getComputedStyle(el);
      if (st.display === 'none' || st.visibility === 'hidden' || parseFloat(st.opacity) === 0) continue;
      if (st.position === 'fixed' && r.width <= vw) continue;
      if (st.position === 'absolute' && r.width > vw * 1.8) continue;
      if (isAncestorClipped(el)) continue;
      const mw = parseFloat(st.minWidth) || 0;
      const validMw = (mw > 200 && mw <= 2200) ? Math.ceil(mw) : 0;
      if (!rootClipped) sw = Math.max(sw, Math.ceil(r.right), validMw);
      else if (validMw > vw) sw = Math.max(sw, validMw);
      if (validMw) contentW = Math.max(contentW, validMw);
      if (r.width < vw - 16) contentW = Math.max(contentW, Math.ceil(r.width));
    }
    window.__panvoFitCache = { sig, vw, sw, contentW, hasMobileVp };
    return { vw, sw, contentW, hasMobileVp };
  })()`;
  }
  const MEASURE_CONTENT_W_JS = buildMeasureContentWJs(false);
  const MEASURE_CONTENT_W_MOBILE_JS = buildMeasureContentWJs(true);
  async function applyAutoFit(t) {
    if (!t || !t.view || t.view.webContents.isDestroyed()) return;
    if (t._autoFitRunning) {
      t._autoFitPending = true;
      return;
    }
    t._autoFitRunning = true;
    t._autoFitPending = false;
    const wc = t.view.webContents;
    try {
      if (t.aiManaged && t.aiPip) {
        const availW = t.bounds?.width || 0;
        if (availW < 80) {
          const z = calcAiPipZoom(t, 240);
          t.zoom = z; t.effectiveZoom = z;
          try { if (Math.abs((wc.getZoomFactor() || 1) - z) >= 0.01) wc.setZoomFactor(z); } catch {}
          return;
        }
        try {
          let curZoom = wc.getZoomFactor() || 1;
          if (curZoom > 0.45) {
            const initZ = calcAiPipZoom(t, availW);
            curZoom = initZ;
            t.zoom = initZ; t.effectiveZoom = initZ;
            wc.setZoomFactor(initZ);
          }
          const m = await wc.executeJavaScript(MEASURE_CONTENT_W_JS).catch(() => null);
          if (t._closed || !t.aiPip || wc.isDestroyed()) return;
          if (m && m.vw > 120) {
            if (m.sw > m.vw + 12) t.pipContentW = Math.ceil(m.sw);
            else if (t.pipContentW && m.vw >= t.pipContentW && curZoom >= calcAiPipZoom({ pipContentW: 0 }, availW) - 0.01) t.pipContentW = 0;
            t._lastFitW = availW;
          }
          const nextZoom = calcAiPipZoom(t, availW);
          t.zoom = nextZoom; t.effectiveZoom = nextZoom;
          if (Math.abs(nextZoom - (wc.getZoomFactor() || 1)) >= 0.015) {
            wc.setZoomFactor(nextZoom);
          }
          ctx.sendState();
        } catch {}
        return;
      }
      const isAiExpanded = !!(t.aiManaged && !t.aiPip);
      const pref = isAiExpanded ? { autoFit: t.aiAutoFit !== false, zoom: t.aiNormalZoom || 1, browseMode: 'desktop' } : ctx.getSitePref(t.siteKey);
      const autoFit = isAiExpanded ? (t.aiAutoFit !== false) : (t.autoFit !== false);
      const baseZoom = Math.min(2.5, Math.max(0.5, Number(isAiExpanded ? (t.aiNormalZoom || 1) : (t.zoom || 1)) || 1));
      if (!autoFit || !t.bounds || t.bounds.width < 200) {
        t.effectiveZoom = baseZoom;
        try { wc.setZoomFactor(baseZoom); } catch {}
        ctx.sendState();
        return;
      }
      try {
        let curZoom = wc.getZoomFactor() || 1;
        if (isAiExpanded && curZoom < 0.5) {
          curZoom = baseZoom;
          t.zoom = baseZoom;
          t.effectiveZoom = baseZoom;
          try { wc.setZoomFactor(baseZoom); } catch {}
        }
        const mobileModeActive = !isAiExpanded && isMobileActive(t, pref);
        const m = await wc.executeJavaScript(mobileModeActive ? MEASURE_CONTENT_W_MOBILE_JS : MEASURE_CONTENT_W_JS).catch(() => null);
        if (t._closed || (t.aiManaged && t.aiPip) || wc.isDestroyed()) return;
        if (m && m.vw > 200) {
          t.isMobileViewport = !!m.hasMobileVp;
          if (mobileModeActive && m.hasMobileVp) {
            t.naturalContentW = 0;
            if (Math.abs(curZoom - baseZoom) >= 0.02) {
              t.effectiveZoom = baseZoom;
              wc.setZoomFactor(baseZoom);
            }
            ctx.sendState();
            return;
          }
          const availW = t.bounds.width;
          if (m.sw > m.vw + 12) {
            t.naturalContentW = Math.ceil(m.sw);
          } else if (t.naturalContentW) {
            const cw = Number(m.contentW) || 0;
            if (cw > 200 && cw + 12 < t.naturalContentW) {
              t.naturalContentW = cw * baseZoom <= availW + 12 ? 0 : Math.ceil(cw);
            } else if (m.vw >= t.naturalContentW && availW >= t.naturalContentW * baseZoom - 12) {
              t.naturalContentW = 0;
            } else if (cw === 0 && curZoom < baseZoom - 0.03 && (t._fitResetCount || 0) < 2) {
              t._fitResetCount = (t._fitResetCount || 0) + 1;
              t.naturalContentW = 0;
            }
          }
          t._lastFitW = availW;
          const neededW = (t.naturalContentW || 0) * baseZoom;
          if (t.naturalContentW && neededW > availW + 12) {
            const nextZoom = Math.max(0.58, Math.min(baseZoom, +((availW - 4) / t.naturalContentW).toFixed(2)));
            if (Math.abs(nextZoom - curZoom) >= 0.03) {
              t.effectiveZoom = nextZoom;
              wc.setZoomFactor(nextZoom);
            }
          } else if (Math.abs(curZoom - baseZoom) >= 0.03) {
            t.effectiveZoom = baseZoom;
            wc.setZoomFactor(baseZoom);
          }
        }
        ctx.sendState();
      } catch {}
    } finally {
      t._autoFitRunning = false;
      if (t._autoFitPending && !t._closed && t.view && !t.view.webContents.isDestroyed()) {
        t._autoFitPending = false;
        setImmediate(() => applyAutoFit(t));
      }
    }
  }
  async function applySiteExtensions(t, opts = {}) {
    if (!t || !t.view || t.view.webContents.isDestroyed()) return;
    const wc = t.view.webContents;
    const pref = ctx.getWinSitePref(t);
    const ext = pref.extensions || {};
    const animateSweep = !!(opts && opts.animateSweep && t.visible);
    const prevCssKeys = [...(t.cssKeys || [])];
    t.cssKeys = [];
    const injectCSS = async css => { try { const k = await wc.insertCSS(css); if (k) t.cssKeys.push(k); } catch {} };
    await injectCSS('::-webkit-scrollbar{width:8px;height:8px}::-webkit-scrollbar-thumb{background:rgba(128,128,128,.35);border-radius:99px}');
    await ctx.applyWebTypographyToWC(wc);
    const museProfId = ctx.getMuseProfileId?.() || 'muse';
    if (ctx.store?.settings?.passwordAutofill !== false && !t.incognito && !t.aiManaged && t.profileId !== museProfId && t.url && /^(https:\/\/|http:\/\/(localhost|127\.0\.0\.1)(:|\/|$))/i.test(t.url)) {
      let curHost = '';
      try { curHost = new URL(t.url).hostname.toLowerCase(); } catch {}
      const cred = curHost && ctx.publicPwdList().find(p => String(p.host || '').toLowerCase() === curHost);
      if (cred && cred.username && cred.password) {
        const uJson = JSON.stringify(cred.username), pJson = JSON.stringify(cred.password);
        wc.executeJavaScript(`(() => {
          const tryFill = () => {
            const pw = document.querySelector('input[type="password"]:not([disabled])');
            if (!pw || pw.value) return false;
            const form = pw.closest('form') || document;
            const inputs = [...form.querySelectorAll('input:not([type="hidden"]):not([type="submit"]):not([type="button"]):not([type="checkbox"]):not([type="radio"])')];
            const idx = inputs.indexOf(pw);
            const userIn = inputs.slice(0, idx).reverse().find(el => /text|email|tel/i.test(el.type || 'text') && !el.disabled);
            const setVal = (el, val) => {
              const desc = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value');
              desc?.set?.call(el, val);
              el.dispatchEvent(new Event('input', { bubbles: true }));
              el.dispatchEvent(new Event('change', { bubbles: true }));
            };
            if (userIn && !userIn.value) setVal(userIn, ${uJson});
            setVal(pw, ${pJson});
            return true;
          };
          if (!tryFill()) setTimeout(tryFill, 450);
        })()`).catch(() => {});
      }
    }
    if (ext.adBlock) {
      await injectCSS('[id*="ad-banner"],[class*="ad-banner"],[class*="google-auto-placed"],ins.adsbygoogle,[data-ad-slot]{display:none!important}');
    }
    if (ext.allowCopy) {
      await injectCSS('*{user-select:text!important;-webkit-user-select:text!important}');
      wc.executeJavaScript('document.oncopy=null;document.oncontextmenu=null;document.onselectstart=null;').catch(() => {});
    }
    const dark = nativeTheme.shouldUseDarkColors;
    const sweepHelper = `const runSweep = (fn) => {
      if (!${animateSweep ? 'true' : 'false'} || document.hidden || typeof document.startViewTransition !== 'function') { fn(); return; }
      try {
        let st = document.getElementById('__panvo_sweep_vt');
        if (!st) {
          st = document.createElement('style');
          st.id = '__panvo_sweep_vt';
          st.textContent = '::view-transition-old(root),::view-transition-new(root){animation:none!important;mix-blend-mode:normal!important}::view-transition-new(root){animation:__panvo_vt_wipe 520ms cubic-bezier(.16,1,.3,1) both!important}@keyframes __panvo_vt_wipe{from{clip-path:inset(0 0 100% 0)}to{clip-path:inset(0 0 0% 0)}}';
          (document.head || document.documentElement).appendChild(st);
        }
        const vt = document.startViewTransition(() => fn());
        vt.finished.catch(() => {}).finally(() => { document.getElementById('__panvo_sweep_vt')?.remove(); });
      } catch {
        document.getElementById('__panvo_sweep_vt')?.remove();
        fn();
      }
    };`;
    if (ext.darkAdapt) {
      await injectCSS('html[data-panvo-dark-adapt="1"]{color-scheme:dark!important;filter:invert(.92) hue-rotate(180deg)!important;background:#111!important}html[data-panvo-dark-adapt="1"] img,html[data-panvo-dark-adapt="1"] video,html[data-panvo-dark-adapt="1"] picture,html[data-panvo-dark-adapt="1"] canvas,html[data-panvo-dark-adapt="1"] svg,html[data-panvo-dark-adapt="1"] iframe{filter:invert(1) hue-rotate(180deg)!important}');
    }
    if (ext.darkAdapt && dark) {
      wc.executeJavaScript(`(() => {
        const root = document.documentElement;
        if (!root) return;
        ${sweepHelper}
        const hadDark = root.getAttribute('data-panvo-dark-adapt') === '1';
        root.removeAttribute('data-panvo-video-dark');
        if (hadDark) return;
        const lum = el => {
          if (!el) return null;
          const bg = getComputedStyle(el).backgroundColor;
          const m = bg && bg.match(/rgba?\\((\\d+),\\s*(\\d+),\\s*(\\d+)(?:,\\s*([\\d.]+))?\\)/);
          if (!m || (m[4] !== undefined && parseFloat(m[4]) < 0.1)) return null;
          return (0.299 * +m[1] + 0.587 * +m[2] + 0.114 * +m[3]) / 255;
        };
        const l = lum(document.body) ?? lum(root);
        if (l !== null && l <= 0.45) return;
        if (l === null) {
          const isDarkOnly = s => /^\\s*(?:only\\s+)?dark\\s*$/.test(String(s || '').toLowerCase());
          const metaCs = document.querySelector('meta[name="color-scheme"]')?.getAttribute('content') || '';
          const rootCs = getComputedStyle(root).colorScheme || '';
          const bodyCs = document.body ? (getComputedStyle(document.body).colorScheme || '') : '';
          if (isDarkOnly(metaCs) || isDarkOnly(rootCs) || isDarkOnly(bodyCs)) return;
        }
        runSweep(() => root.setAttribute('data-panvo-dark-adapt', '1'));
      })()`).catch(() => {});
    } else if (ctx.VIDEO_SITES.has(t.siteKey)) {
      if (dark) {
        await injectCSS('html[data-panvo-video-dark="1"]{filter:invert(.92) hue-rotate(180deg)!important;background:#111!important;color-scheme:dark!important}html[data-panvo-video-dark="1"] img,html[data-panvo-video-dark="1"] video,html[data-panvo-video-dark="1"] picture,html[data-panvo-video-dark="1"] canvas,html[data-panvo-video-dark="1"] svg,html[data-panvo-video-dark="1"] iframe{filter:invert(1) hue-rotate(180deg)!important}');
      }
      const isYt = t.siteKey === 'youtube.com';
      wc.executeJavaScript(`(() => {
        const root = document.documentElement;
        if (!root) return;
        ${sweepHelper}
        root.removeAttribute('data-panvo-dark-adapt');
        const dark = ${dark ? 'true' : 'false'};
        const applyVideo = () => {
          root.style.colorScheme = dark ? 'dark' : 'light';
          ${isYt ? "if (dark) root.setAttribute('dark', ''); else root.removeAttribute('dark');" : ''}
          if (!dark) { root.removeAttribute('data-panvo-video-dark'); return; }
          const lum = el => {
            if (!el) return null;
            const bg = getComputedStyle(el).backgroundColor;
            const m = bg && bg.match(/rgba?\\((\\d+),\\s*(\\d+),\\s*(\\d+)(?:,\\s*([\\d.]+))?\\)/);
            if (!m || (m[4] !== undefined && parseFloat(m[4]) < 0.1)) return null;
            return (0.299 * +m[1] + 0.587 * +m[2] + 0.114 * +m[3]) / 255;
          };
          const l = lum(document.body) ?? lum(root);
          if (l === null || l > 0.55) root.setAttribute('data-panvo-video-dark', '1');
          else root.removeAttribute('data-panvo-video-dark');
        };
        runSweep(applyVideo);
      })()`).catch(() => {});
    } else {
      wc.executeJavaScript(`(() => {
        const root = document.documentElement;
        if (!root) return;
        ${sweepHelper}
        const changed = root.hasAttribute('data-panvo-dark-adapt') || root.hasAttribute('data-panvo-video-dark') || root.style.colorScheme === 'dark';
        if (!changed) return;
        runSweep(() => {
          root.removeAttribute('data-panvo-video-dark');
          root.removeAttribute('data-panvo-dark-adapt');
          if (root.style.colorScheme === 'dark') root.style.colorScheme = '';
        });
      })()`).catch(() => {});
    }
    for (const key of prevCssKeys) { try { await wc.removeInsertedCSS(key); } catch {} }
    if (ext.videoBoost) {
      wc.executeJavaScript(`(() => {
        if (window.__perchVideoBoost) return; window.__perchVideoBoost = true;
        document.addEventListener('keydown', e => {
          if (e.target && /INPUT|TEXTAREA/.test(e.target.tagName)) return;
          const v = document.querySelector('video'); if (!v) return;
          if (e.key === ']') v.playbackRate = Math.min(4, +(v.playbackRate + 0.25).toFixed(2));
          if (e.key === '[') v.playbackRate = Math.max(0.25, +(v.playbackRate - 0.25).toFixed(2));
          if (e.key === 'p' && e.altKey && document.pictureInPictureEnabled) {
            document.pictureInPictureElement ? document.exitPictureInPicture() : v.requestPictureInPicture().catch(()=>{});
          }
        });
      })()`).catch(() => {});
    }
    if (ext.pageTranslate) {
      await injectCSS('.panvo-tr-line{display:block!important;margin-top:4px!important;padding-left:8px!important;border-left:2px solid rgba(14,165,233,.48)!important;font-size:.94em!important;line-height:1.55!important;opacity:.88!important;font-weight:400!important;}');
      const targetLang = ctx.store?.settings?.language === 'en' ? 'en' : (ctx.store?.settings?.language === 'zh-TW' ? 'zh-TW' : 'zh-CN');
      wc.executeJavaScript(`(() => {
        if (window.__panvoPageTr?.active) return;
        const TARGET = ${JSON.stringify(targetLang)};
        const isTargetChinese = TARGET.startsWith('zh');
        const SKIP_TAGS = new Set(['SCRIPT','STYLE','NOSCRIPT','CODE','PRE','KBD','SAMP','TEXTAREA','INPUT','SELECT','OPTION','SVG','MATH','CANVAS','AUDIO','VIDEO','IFRAME']);
        const SEL = 'p,h1,h2,h3,h4,h5,h6,li,blockquote,td,th,figcaption,dt,dd,summary';
        const needsTranslate = txt => {
          const s = String(txt || '').trim();
          if (s.length < 3 || s.length > 1500) return false;
          if (/^[\d\s\p{P}\p{S}]+$/u.test(s)) return false;
          const cjk = (s.match(/[\u4e00-\u9fff]/g) || []).length;
          if (isTargetChinese && cjk / s.length > 0.35) return false;
          if (!isTargetChinese && cjk === 0 && /^[\x00-\x7F]+$/.test(s)) return false;
          return true;
        };
        const canTranslateEl = el => {
          if (!el || el.nodeType !== 1 || el.dataset.panvoTr) return false;
          if (SKIP_TAGS.has(el.tagName)) return false;
          if (el.closest('[translate="no"],.notranslate,code,pre,nav,header,footer,aside[role="navigation"],.panvo-tr-line')) return false;
          if (el.querySelector(SEL)) return false;
          const txt = (el.innerText || '').trim();
          return needsTranslate(txt);
        };
        let queue = [], flushing = false, active = true;
        const flush = async () => {
          if (flushing || !active || !queue.length || !window.__panvoTr?.batch) return;
          flushing = true;
          try {
            while (queue.length && active) {
              const batch = [];
              let chars = 0;
              while (queue.length && batch.length < 12 && chars < 1400) {
                const el = queue.shift();
                if (!el || !el.isConnected || el.dataset.panvoTr === 'done') continue;
                const txt = (el.innerText || '').trim();
                if (!needsTranslate(txt)) { el.dataset.panvoTr = 'skip'; continue; }
                batch.push({ el, txt });
                chars += txt.length;
              }
              if (!batch.length) continue;
              const res = await window.__panvoTr.batch(batch.map(b => b.txt), TARGET).catch(() => null);
              if (!active || !res || !Array.isArray(res.items)) continue;
              batch.forEach((b, idx) => {
                const tr = String(res.items[idx] || '').trim();
                if (!tr || tr.toLowerCase() === b.txt.toLowerCase()) { b.el.dataset.panvoTr = 'skip'; return; }
                b.el.dataset.panvoTr = 'done';
                const old = b.el.querySelector(':scope > .panvo-tr-line');
                if (old) old.remove();
                const span = document.createElement('span');
                span.className = 'panvo-tr-line';
                span.setAttribute('translate', 'no');
                span.textContent = tr;
                b.el.appendChild(span);
              });
            }
          } finally { flushing = false; }
        };
        const io = new IntersectionObserver(entries => {
          if (!active) return;
          let added = false;
          for (const en of entries) {
            if (!en.isIntersecting) continue;
            io.unobserve(en.target);
            if (en.target.dataset.panvoTr === 'queued') {
              queue.push(en.target); added = true;
            }
          }
          if (added) flush();
        }, { rootMargin: '220px 0px' });
        const scan = (root = document.body) => {
          if (!root || !active) return;
          const list = root.querySelectorAll ? root.querySelectorAll(SEL) : [];
          for (const el of list) {
            if (canTranslateEl(el)) {
              el.dataset.panvoTr = 'queued';
              io.observe(el);
            }
          }
        };
        let mutTimer = null;
        const mo = new MutationObserver(() => {
          if (!active) return;
          clearTimeout(mutTimer);
          mutTimer = setTimeout(() => scan(document.body), 500);
        });
        if (document.body) { scan(document.body); mo.observe(document.body, { childList: true, subtree: true }); }
        window.__panvoPageTr = {
          active: true,
          destroy() {
            active = false; this.active = false; queue = [];
            try { io.disconnect(); mo.disconnect(); clearTimeout(mutTimer); } catch {}
            document.querySelectorAll('.panvo-tr-line').forEach(n => n.remove());
            document.querySelectorAll('[data-panvo-tr]').forEach(n => delete n.dataset.panvoTr);
          },
        };
      })()`).catch(() => {});
    } else {
      wc.executeJavaScript('try { window.__panvoPageTr?.destroy?.(); } catch {}').catch(() => {});
    }
  }

  async function applyReaderMode(t, enable) {
    if (!t || !t.view || t.view.webContents.isDestroyed()) return;
    const wc = t.view.webContents;
    if (!enable) {
      wc.executeJavaScript('document.getElementById("__perch_reader")?.remove();document.documentElement.style.overflow="";').catch(() => {});
      return;
    }
    const dark = nativeTheme.shouldUseDarkColors;
    wc.executeJavaScript(`(() => {
      document.getElementById('__perch_reader')?.remove();
      const title = (document.querySelector('h1')?.innerText || document.title || '').trim();
      const cand = document.querySelector('article, main, [role="main"], .article, .post-content, #content') || document.body;
      const blocks = [...cand.querySelectorAll('h1,h2,h3,p,blockquote,pre,li,img')].filter(el => {
        if (el.tagName === 'IMG') return el.naturalWidth > 220 && el.naturalHeight > 120;
        const tx = (el.innerText || '').trim();
        return tx.length > 18;
      }).slice(0, 120);
      const wrap = document.createElement('div');
      wrap.id = '__perch_reader';
      wrap.style.cssText = 'position:fixed;inset:0;z-index:2147483647;overflow-y:auto;padding:56px 24px 96px;'
        + 'background:${dark ? '#16171b' : '#fbfaf8'};color:${dark ? '#ececef' : '#1d1d1f'};'
        + 'font-family:-apple-system,"SF Pro Text","Segoe UI Variable","Segoe UI","PingFang SC","Microsoft YaHei UI","Microsoft YaHei",serif;line-height:1.85;font-size:17px;';
      const inner = document.createElement('div');
      inner.style.cssText = 'max-width:720px;margin:0 auto;';
      const h = document.createElement('h1');
      h.textContent = title;
      h.style.cssText = 'font-size:28px;line-height:1.35;margin:0 0 24px;font-weight:700;letter-spacing:-.01em;';
      inner.appendChild(h);
      if (!blocks.length) {
        const p = document.createElement('p');
        p.textContent = (document.body?.innerText || '').slice(0, 6000);
        p.style.whiteSpace = 'pre-wrap';
        inner.appendChild(p);
      } else {
        for (const b of blocks) {
          if (b.tagName === 'IMG') {
            const im = document.createElement('img'); im.src = b.src;
            im.style.cssText = 'max-width:100%;border-radius:12px;margin:18px 0;display:block;';
            inner.appendChild(im);
          } else {
            const el = document.createElement(b.tagName === 'LI' ? 'p' : b.tagName);
            el.textContent = b.innerText.trim();
            el.style.margin = '0 0 14px';
            inner.appendChild(el);
          }
        }
      }
      wrap.appendChild(inner);
      document.documentElement.appendChild(wrap);
      document.documentElement.style.overflow = 'hidden';
    })()`).catch(() => {});
  }

  function resolveAutoBrowseMode(t, width) {
    const w = Number(width) || 1160;
    const th = Math.min(720, Math.max(460, Number(ctx.store?.settings?.autoMobileWidth) || 560));
    if (w <= th) return 'mobile';
    if (w >= th + 60) return 'desktop';
    return t?.autoMode || (w <= th + 20 ? 'mobile' : 'desktop');
  }
  function syncAutoBrowseMode(t, width, allowReload = true) {
    if (!t || t._closed || t.aiManaged || !t.view || !t.view.webContents || t.view.webContents.isDestroyed()) return false;
    const pref = ctx.getSitePref(t.siteKey);
    if (pref.browseMode !== 'auto') return;
    const target = resolveAutoBrowseMode(t, width);
    const changed = t.autoMode !== target;
    t.autoMode = target;
    const wc = t.view.webContents;
    applyReaderMode(t, false);
    const wantUA = target === 'mobile' ? ctx.MOBILE_UA : ctx.DESKTOP_UA;
    let reloaded = false;
    if (wantUA && wc.getUserAgent() !== wantUA) {
      t.naturalContentW = 0;
      const baseZoom = Math.min(2.5, Math.max(0.5, Number(pref.zoom) || 1));
      t.effectiveZoom = baseZoom;
      try { wc.setZoomFactor(baseZoom); } catch {}
      wc.setUserAgent(wantUA);
      const now = Date.now();
      if (allowReload && t.url && !t.url.startsWith('about:') && now - (t._lastAutoModeReloadAt || 0) >= 1500) {
        t._lastAutoModeReloadAt = now;
        wc.reload();
        reloaded = true;
      }
    }
    if (changed) ctx.sendState();
    return reloaded;
  }

  Object.assign(ctx, {
    isMobileActive,
    calcAiPipZoom,
    applyInstantFit,
    applyAutoFit,
    applySiteExtensions,
    applyReaderMode,
    resolveAutoBrowseMode,
    syncAutoBrowseMode,
  });
}

module.exports = { initWinFit };

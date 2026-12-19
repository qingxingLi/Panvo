'use strict';
const { app, BrowserWindow, WebContentsView, ipcMain, session, Menu, shell, clipboard, screen, nativeImage, dialog, nativeTheme, net, safeStorage, systemPreferences, ShareMenu } = require('electron');
const path = require('path');
const fs = require('fs');
const os = require('os');
const dns = require('dns');
const crypto = require('crypto');
const { execFile } = require('child_process');
const { AI_PARTITION } = require('./mcp');
const { normHostOf, rootDomainOf } = require('../shared/site-key');
const { decodeHtmlEntities, escapeHtmlAttr, parseNetscapeBookmarksHtml } = require('./bookmarks-io');
const { sanitizePopHtml } = require('./utils');
const logger = require('./logger');
const { formatDisplayVersion, parseGitHubRepo } = require('./updater');

const SRC_DIR = path.join(__dirname, '..');

function initIpc(ctx) {
  const _trCache = new Map();
  async function translateTextsViaFreeApi(texts, targetLang = 'zh-CN') {
    const tl = ['zh-CN', 'zh-TW', 'en', 'ja', 'ko'].includes(targetLang) ? targetLang : 'zh-CN';
    const out = new Array(texts.length).fill('');
    const missingIdx = [];
    const missingTexts = [];
    for (let i = 0; i < texts.length; i++) {
      const raw = String(texts[i] || '').trim().slice(0, 1600);
      if (!raw) continue;
      const ck = tl + '|' + raw;
      if (_trCache.has(ck)) out[i] = _trCache.get(ck);
      else { missingIdx.push(i); missingTexts.push(raw); }
    }
    if (!missingTexts.length) return out;
    const SEP = '\n⟪P⟫\n';
    const joined = missingTexts.join(SEP);
    let translated = null;
    try {
      const u = 'https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto&tl=' + encodeURIComponent(tl) + '&dt=t&q=' + encodeURIComponent(joined);
      const resp = await net.fetch(u, { signal: AbortSignal.timeout(7000) });
      if (resp.ok) {
        const data = await resp.json();
        if (Array.isArray(data?.[0])) {
          translated = data[0].map(seg => (Array.isArray(seg) && seg[0]) ? seg[0] : '').join('');
        }
      }
    } catch {}
    if (translated) {
      const parts = translated.split(/\s*⟪\s*P\s*⟫\s*/);
      if (parts.length === missingTexts.length) {
        parts.forEach((p, k) => {
          const val = String(p || '').trim();
          out[missingIdx[k]] = val;
          if (val) {
            if (_trCache.size >= 1500) _trCache.delete(_trCache.keys().next().value);
            _trCache.set(tl + '|' + missingTexts[k], val);
          }
        });
        return out;
      }
    }
    // Fallback: translate individually if delimiter split mismatched
    for (let k = 0; k < missingTexts.length; k++) {
      try {
        const u = 'https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto&tl=' + encodeURIComponent(tl) + '&dt=t&q=' + encodeURIComponent(missingTexts[k]);
        const resp = await net.fetch(u, { signal: AbortSignal.timeout(5000) });
        if (!resp.ok) continue;
        const data = await resp.json();
        const val = Array.isArray(data?.[0]) ? data[0].map(seg => (Array.isArray(seg) && seg[0]) ? seg[0] : '').join('').trim() : '';
        if (val) {
          out[missingIdx[k]] = val;
          if (_trCache.size >= 1500) _trCache.delete(_trCache.keys().next().value);
          _trCache.set(tl + '|' + missingTexts[k], val);
        }
      } catch {}
    }
    return out;
  }
  ipcMain.handle('panvo:translate-batch', async (e, payload) => {
    const senderId = e?.sender?.id;
    let allowed = false;
    for (const t of ctx.wins.values()) {
      if (t && t.wcId === senderId) {
        const pref = ctx.getSitePref(t.siteKey);
        allowed = !!pref?.extensions?.pageTranslate;
        break;
      }
    }
    if (!allowed) return { ok: false, items: [] };
    const texts = Array.isArray(payload?.texts) ? payload.texts.slice(0, 16) : [];
    if (!texts.length) return { ok: true, items: [] };
    const items = await translateTextsViaFreeApi(texts, payload?.tl || 'zh-CN');
    return { ok: true, items };
  });

  const { pathToFileURL, fileURLToPath } = require('url');
  const ICON_UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36';
  const DASH_CDN = 'https://cdn.jsdelivr.net/gh/homarr-labs/dashboard-icons';
  const DASH_MAP = { 'youtu.be':'youtube','twitter.com':'x','t.me':'telegram','mail.google.com':'gmail',
    'drive.google.com':'google-drive','calendar.google.com':'google-calendar','music.youtube.com':'youtube-music',
    'gemini.google.com':'google-gemini','chat.deepseek.com':'deepseek','claude.ai':'claude-ai',
    'chat.openai.com':'chatgpt','bing.com':'microsoft-bing','cn.bing.com':'microsoft-bing',
    'douyin.com':'tiktok','mi.com':'xiaomi-global','vmall.com':'huawei','huggingface.co':'hugging-face',
    'kimi.com':'kimi-ai','vuejs.org':'vue-js','react.dev':'reactjs','tailwindcss.com':'tailwind',
    'typescriptlang.org':'typescript','brew.sh':'homebrew','store.steampowered.com':'steam',
    'epicgames.com':'epic-games','npmjs.com':'npm','developer.mozilla.org':'firefox',
    'addons.mozilla.org':'firefox','outlook.live.com':'microsoft-outlook','learn.microsoft.com':'microsoft',
    'marketplace.visualstudio.com':'visual-studio-code','wise.com':'wise-moneytransfer',
    '7-zip.org':'7zip','audacityteam.org':'audacity','feishu.cn':'lark' };
  const iconMem = new Map(); // host -> Promise<result|null>
  function dashNameFor(host) {
    const h = host.toLowerCase().replace(/^www\./, '');
    if (DASH_MAP[h]) return DASH_MAP[h];
    const p = h.split('.'), cc = new Set(['com.cn','net.cn','org.cn','co.uk','com.tw','com.hk','co.jp']);
    let apex = '';
    if (p.length === 2) apex = p[0];
    else if (p.length === 3 && cc.has(p[1] + '.' + p[2])) apex = p[0];
    else return null;
    return /^[a-z0-9][a-z0-9-]*$/.test(apex) ? apex : null;
  }
  async function fetchBuf(url, timeout = 5500) {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), timeout);
    try {
      const fetcher = (app.isReady() && net && typeof net.fetch === 'function') ? net.fetch.bind(net) : fetch;
      const r = await fetcher(url, { signal: ctrl.signal, redirect: 'follow', headers: { 'user-agent': ICON_UA } });
      if (!r.ok) return null;
      const buf = Buffer.from(await r.arrayBuffer());
      return buf.length >= 60 && buf.length <= 3 * 1024 * 1024 ? buf : null;
    } catch { return null; } finally { clearTimeout(t); }
  }
  function imageSize(buf) {
    try {
      if (buf.length > 24 && buf.readUInt32BE(0) === 0x89504e47)
        return { w: buf.readUInt32BE(16), h: buf.readUInt32BE(20), kind: 'png' };
      if (buf.length > 10 && buf.toString('ascii', 0, 6).startsWith('GIF'))
        return { w: buf.readUInt16LE(6), h: buf.readUInt16LE(8), kind: 'gif' };
      if (buf.length > 30 && buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') {
        const fmt = buf.toString('ascii', 12, 16);
        if (fmt === 'VP8X') return { w: buf.readUIntLE(24, 3) + 1, h: buf.readUIntLE(27, 3) + 1, kind: 'webp' };
        if (fmt === 'VP8L') { const b = buf.readUInt32LE(21); return { w: (b & 0x3fff) + 1, h: ((b >> 14) & 0x3fff) + 1, kind: 'webp' }; }
        if (fmt === 'VP8 ') return { w: buf.readUInt16LE(26) & 0x3fff, h: buf.readUInt16LE(28) & 0x3fff, kind: 'webp' };
      }
      if (buf.length > 6 && buf.readUInt16LE(0) === 0 && buf.readUInt16LE(2) === 1) { // ICO：取最大条目
        const n = buf.readUInt16LE(4); let best = null;
        for (let i = 0; i < n && 6 + i * 16 + 16 <= buf.length; i++) {
          const w = buf[6 + i * 16] || 256, h = buf[7 + i * 16] || 256;
          if (!best || w * h > best.w * best.h) best = { w, h, kind: 'ico' };
        }
        return best;
      }
      if (buf[0] === 0xff && buf[1] === 0xd8) { // JPEG SOF
        let i = 2;
        while (i + 9 < buf.length) {
          if (buf[i] !== 0xff) { i++; continue; }
          const m = buf[i + 1], len = buf.readUInt16BE(i + 2);
          if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc)
            return { w: buf.readUInt16BE(i + 7), h: buf.readUInt16BE(i + 5), kind: 'jpg' };
          i += 2 + len;
        }
      }
      const head = buf.toString('utf8', 0, Math.min(buf.length, 4096));
      if (/^\s*<(?:!doctype|html)\b/i.test(head)) return null;
      if (/<svg[\s>]/i.test(head)) {
        const vb = head.match(/viewBox\s*=\s*["']\s*[\d.]+\s+[\d.]+\s+([\d.]+)\s+([\d.]+)/i);
        if (vb) return { w: +vb[1], h: +vb[2], kind: 'svg' };
        const wm = head.match(/<svg[^>]*\swidth\s*=\s*["']?([\d.]+)/i), hm = head.match(/<svg[^>]*\sheight\s*=\s*["']?([\d.]+)/i);
        return { w: wm ? +wm[1] : 512, h: hm ? +hm[1] : 512, kind: 'svg' };
      }
    } catch {}
    return null;
  }
  function iconCacheDir() {
    const d = path.join(app.getPath('userData'), 'icon-cache');
    fs.mkdirSync(d, { recursive: true }); return d;
  }
  async function siteIconCandidates(pageUrl) {
    const out = [];
    let origin, host;
    try { const u = new URL(pageUrl); origin = u.origin; host = u.hostname; } catch { return out; }
    const common = ['apple-touch-icon.png','android-chrome-512x512.png','android-chrome-192x192.png',
      'favicon-192x192.png','favicon-180x180.png','apple-touch-icon-precomposed.png'];
    for (const f of common) out.push({ href: `${origin}/${f}`, area: /512/.test(f) ? 512*512 : /192/.test(f) ? 192*192 : 180*180 });
    const htmlBuf = await fetchBuf(pageUrl, 4000);
    if (htmlBuf) {
      const html = htmlBuf.toString('utf8', 0, 512 * 1024);
      for (const tag of html.match(/<link[^>]+>/gi) || []) {
        if (!/rel\s*=\s*["'][^"']*(icon|apple-touch)[^"']*["']/i.test(tag)) continue;
        const href = (tag.match(/href\s*=\s*["']([^"']+)["']/i) || [])[1];
        if (!href) continue;
        const sizes = (tag.match(/sizes\s*=\s*["']([^"']+)["']/i) || [])[1] || '';
        let area = /apple-touch/i.test(tag) ? 180 * 180 : /\.svg/i.test(href) ? 512 * 512 : 0;
        for (const m of sizes.matchAll(/(\d+)x(\d+)/g)) area = Math.max(area, +m[1] * +m[2]);
        try { out.push({ href: new URL(href, pageUrl).href, area }); } catch {}
      }
      const manHref = (html.match(/<link[^>]+rel\s*=\s*["']manifest["'][^>]*>/i) || [])[0];
      const manUrl = manHref && (manHref.match(/href\s*=\s*["']([^"']+)["']/i) || [])[1];
      for (const cand of [manUrl, '/manifest.json', '/manifest.webmanifest'].filter(Boolean)) {
        try {
          const mBuf = await fetchBuf(new URL(cand, pageUrl).href, 3000);
          if (!mBuf) continue;
          const man = JSON.parse(mBuf.toString('utf8'));
          for (const ic of man.icons || []) {
            let area = 192 * 192;
            for (const m of String(ic.sizes || '').matchAll(/(\d+)x(\d+)/g)) area = Math.max(area, +m[1] * +m[2]);
            if (/any/i.test(ic.sizes || '')) area = 512 * 512;
            out.push({ href: new URL(ic.src, pageUrl).href, area });
          }
          break;
        } catch {}
      }
    }
    if (!USE_SITE_NATIVE_ICONS_ONLY) {
      out.push({ href: `https://t1.gstatic.cn/faviconV2?client=SOCIAL&type=FAVICON&fallback_opts=TYPE,SIZE,URL&url=${encodeURIComponent(pageUrl)}&size=256`, area: 128 * 128 });
      out.push({ href: `https://www.google.com/s2/favicons?domain=${host}&sz=256`, area: 96 * 96 });
    }
    out.push({ href: `${origin}/favicon.ico`, area: 32 * 32 });
    return out.sort((a, b) => b.area - a.area);
  }
  const iconVisualCache = new Map();
  function rgbToHsl(r, g, b) {
    r /= 255; g /= 255; b /= 255;
    const max = Math.max(r, g, b), min = Math.min(r, g, b), l = (max + min) / 2;
    if (max === min) return [0, 0, l];
    const d = max - min, s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    let h = 0;
    if (max === r) h = (g - b) / d + (g < b ? 6 : 0);
    else if (max === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
    return [Math.round(h * 60) % 360, s, l];
  }
  const NAMED_RGB = {
    white: [255, 255, 255], black: [0, 0, 0], red: [239, 68, 68], blue: [59, 130, 246],
    green: [34, 197, 94], orange: [249, 115, 22], yellow: [234, 179, 8], purple: [168, 85, 247],
    pink: [236, 72, 153], cyan: [6, 182, 212], teal: [20, 184, 166], indigo: [99, 102, 241],
    navy: [30, 58, 138], gray: [107, 114, 128], grey: [107, 114, 128], gold: [234, 179, 8],
    crimson: [220, 38, 38], coral: [249, 115, 22], lime: [132, 204, 22], violet: [139, 92, 246],
  };
  function parseColorStr(str) {
    const s = String(str || '').trim().toLowerCase();
    if (!s || s === 'none' || s === 'transparent' || s.startsWith('url(') || s === 'currentcolor') return null;
    if (NAMED_RGB[s]) return NAMED_RGB[s];
    let m = s.match(/^#([0-9a-f]{3})$/);
    if (m) return [parseInt(m[1][0] + m[1][0], 16), parseInt(m[1][1] + m[1][1], 16), parseInt(m[1][2] + m[1][2], 16)];
    m = s.match(/^#([0-9a-f]{6})/);
    if (m) return [parseInt(m[1].slice(0, 2), 16), parseInt(m[1].slice(2, 4), 16), parseInt(m[1].slice(4, 6), 16)];
    m = s.match(/^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/);
    if (m) return [+m[1], +m[2], +m[3]];
    return null;
  }
  function analyzeSvgVisual(filePath) {
    try {
      const txt = fs.readFileSync(filePath, 'utf8').slice(0, 65536);
      const colors = [];
      const re = /(?:fill|stop-color|stroke)\s*[:=]\s*["']?([^"';)}\s]+)/gi;
      let m;
      while ((m = re.exec(txt)) !== null) {
        const rgb = parseColorStr(m[1]);
        if (rgb) colors.push(rgb);
      }
      const shapeTags = txt.match(/<(?:path|circle|ellipse|polygon|rect)\b[^>]*>/gi) || [];
      const hasImplicitBlack = !/<svg[^>]+fill\s*=/i.test(txt) && shapeTags.some(t => !/(?:fill\s*[:=])/i.test(t));
      const hasBgRect = /<rect[^>]+(?:width\s*=\s*["']100%["']|width\s*=\s*["']512["'][^>]+height\s*=\s*["']512["'])/i.test(txt);
      if (!colors.length) return { mode: 'contain', surface: 'light', hue: null, pad: 15 };
      let nonWhite = hasImplicitBlack ? 1 : 0, bestHue = null, bestSat = 0, lumSum = 0;
      for (const [r, g, b] of colors) {
        const [h, s, l] = rgbToHsl(r, g, b);
        lumSum += l;
        if (l < 0.92 || s > 0.12) nonWhite++;
        if (s > 0.22 && l > 0.14 && l < 0.86 && s > bestSat) { bestSat = s; bestHue = h; }
      }
      const avgLum = lumSum / colors.length;
      if (nonWhite === 0 && avgLum > 0.9) return { mode: 'contain', surface: 'dark', hue: null, pad: 15 };
      if (hasBgRect && bestSat > 0.2) return { mode: 'cover', surface: 'full', hue: bestHue, pad: 0 };
      if (bestHue !== null) return { mode: 'contain', surface: 'tinted', hue: bestHue, pad: 14 };
      return { mode: 'contain', surface: 'light', hue: null, pad: 15 };
    } catch {
      return { mode: 'contain', surface: 'light', hue: null, pad: 14 };
    }
  }
  function autoCropCardIcon(buf, size) {
    if (!buf || !size || size.kind === 'svg') return { buf, size };
    try {
      const img = nativeImage.createFromBuffer(buf);
      if (img.isEmpty()) return { buf, size };
      const orig = img.getSize();
      if (!orig.width || !orig.height || orig.width < 24 || orig.height < 24) return { buf, size };
      const S = 48;
      const bmp = img.resize({ width: S, height: S, quality: 'good' }).toBitmap();
      if (!bmp || bmp.length < S * S * 4) return { buf, size };
      const px = (x, y) => {
        const i = (y * S + x) * 4;
        return [bmp[i + 2], bmp[i + 1], bmp[i], bmp[i + 3]]; // r,g,b,a
      };
      const isNearWhite = (r, g, b, a) => a < 40 || (r > 238 && g > 238 && b > 238);
      const corners = [px(0, 0), px(S - 1, 0), px(0, S - 1), px(S - 1, S - 1)];
      const outerLightOrTrans = corners.every(([r, g, b, a]) => isNearWhite(r, g, b, a));
      if (!outerLightOrTrans) return { buf, size };

      let minX = S, maxX = -1, minY = S, maxY = -1;
      for (let y = 0; y < S; y++) {
        for (let x = 0; x < S; x++) {
          const [r, g, b, a] = px(x, y);
          if (!isNearWhite(r, g, b, a)) {
            if (x < minX) minX = x; if (x > maxX) maxX = x;
            if (y < minY) minY = y; if (y > maxY) maxY = y;
          }
        }
      }
      const bw = maxX - minX + 1, bh = maxY - minY + 1;
      if (bw < S * 0.52 || bh < S * 0.52) return { buf, size };
      const ratio = bw / Math.max(1, bh);
      if (ratio < 0.78 || ratio > 1.28) return { buf, size };

      const insetX = Math.max(2, Math.round(bw * 0.14));
      const insetY = Math.max(2, Math.round(bh * 0.14));
      const samples = [];
      for (let k = 0; k < 5; k++) {
        const t = 0.25 + k * 0.125;
        const sx = Math.min(S - 1, Math.max(0, Math.round(minX + bw * t)));
        const sy = Math.min(S - 1, Math.max(0, Math.round(minY + bh * t)));
        samples.push(px(sx, Math.min(S - 1, minY + insetY)));
        samples.push(px(sx, Math.max(0, maxY - insetY)));
        samples.push(px(Math.min(S - 1, minX + insetX), sy));
        samples.push(px(Math.max(0, maxX - insetX), sy));
      }
      const solidHits = samples.filter(([r, g, b, a]) => a > 210 && !(r > 235 && g > 235 && b > 235)).length;
      if (solidHits / samples.length < 0.75) return { buf, size };

      const shave = Math.max(1, Math.round(Math.min(bw, bh) * 0.035));
      const cx0 = Math.max(0, Math.floor(((minX + shave) / S) * orig.width));
      const cy0 = Math.max(0, Math.floor(((minY + shave) / S) * orig.height));
      const cx1 = Math.min(orig.width, Math.ceil(((maxX + 1 - shave) / S) * orig.width));
      const cy1 = Math.min(orig.height, Math.ceil(((maxY + 1 - shave) / S) * orig.height));
      const cw = cx1 - cx0, ch = cy1 - cy0;
      if (cw < 20 || ch < 20) return { buf, size };
      const cropped = img.crop({ x: cx0, y: cy0, width: cw, height: ch });
      if (cropped.isEmpty()) return { buf, size };
      const pngBuf = cropped.toPNG();
      return { buf: pngBuf, size: { w: cw, h: ch, kind: 'png' } };
    } catch {
      return { buf, size };
    }
  }

  function analyzeRasterVisual(filePath, fallbackMode) {
    try {
      const img = nativeImage.createFromPath(filePath);
      if (img.isEmpty()) return { mode: fallbackMode || 'contain', surface: 'light', hue: null, pad: 10 };
      const S = 24;
      const bmp = img.resize({ width: S, height: S, quality: 'good' }).toBitmap();
      if (!bmp || bmp.length < S * S * 4) return { mode: fallbackMode || 'contain', surface: 'light', hue: null, pad: 10 };
      let edgeTotal = 0, edgeOpaque = 0, edgeWhite = 0, edgeR = 0, edgeG = 0, edgeB = 0;
      let sideTotal = 0, sideColored = 0, sideR = 0, sideG = 0, sideB = 0;
      let opqCount = 0, lumSum = 0, hueCos = 0, hueSin = 0, satWeight = 0;
      let minX = S, maxX = -1, minY = S, maxY = -1;
      for (let y = 0; y < S; y++) {
        for (let x = 0; x < S; x++) {
          const i = (y * S + x) * 4;
          const b = bmp[i], g = bmp[i + 1], r = bmp[i + 2], a = bmp[i + 3];
          const isEdge = x <= 1 || x >= S - 2 || y <= 1 || y >= S - 2;
          if (isEdge) {
            edgeTotal++;
            if (a > 215) {
              edgeOpaque++;
              edgeR += r; edgeG += g; edgeB += b;
              if (r > 236 && g > 236 && b > 236) edgeWhite++;
            }
          }
          const isMidSide = ((y === 1 || y === S - 2) && x >= 6 && x <= S - 7) ||
                            ((x === 1 || x === S - 2) && y >= 6 && y <= S - 7);
          if (isMidSide) {
            sideTotal++;
            if (a > 210 && !(r > 236 && g > 236 && b > 236)) {
              sideColored++;
              sideR += r; sideG += g; sideB += b;
            }
          }
          if (a > 40) {
            if (x < minX) minX = x; if (x > maxX) maxX = x;
            if (y < minY) minY = y; if (y > maxY) maxY = y;
            const [h, s, l] = rgbToHsl(r, g, b);
            opqCount++; lumSum += l;
            if (s > 0.2 && l > 0.12 && l < 0.88) {
              const w = s * (1 - Math.abs(l - 0.5) * 1.4);
              hueCos += Math.cos(h * Math.PI / 180) * w;
              hueSin += Math.sin(h * Math.PI / 180) * w;
              satWeight += w;
            }
          }
        }
      }
      const domHue = satWeight > 0.8 ? (Math.round(Math.atan2(hueSin, hueCos) * 180 / Math.PI) + 360) % 360 : null;
      const edgeOpqRatio = edgeOpaque / Math.max(1, edgeTotal);
      const edgeWhiteRatio = edgeWhite / Math.max(1, edgeOpaque);
      if (edgeOpqRatio > 0.72 && edgeWhiteRatio <= 0.72) {
        const er = Math.round(edgeR / edgeOpaque), eg = Math.round(edgeG / edgeOpaque), eb = Math.round(edgeB / edgeOpaque);
        return { mode: 'cover', surface: 'full', hue: domHue, pad: 0, bg: `rgb(${er},${eg},${eb})` };
      }
      if (sideColored / Math.max(1, sideTotal) >= 0.78) {
        const er = Math.round(sideR / sideColored), eg = Math.round(sideG / sideColored), eb = Math.round(sideB / sideColored);
        return { mode: 'cover', surface: 'full', hue: domHue, pad: 0, bg: `rgb(${er},${eg},${eb})` };
      }
      if (edgeOpqRatio > 0.72 && edgeWhiteRatio > 0.72) {
        return { mode: 'contain', surface: 'light', hue: domHue, pad: 6 };
      }
      const avgLum = lumSum / Math.max(1, opqCount);
      const fillSpan = maxX >= minX ? Math.max(maxX - minX + 1, maxY - minY + 1) / S : 1;
      const pad = fillSpan > 0.88 ? 11 : fillSpan > 0.72 ? 8 : 4;
      if (avgLum > 0.84 && satWeight < 1.2) return { mode: 'contain', surface: 'dark', hue: null, pad };
      if (domHue !== null) return { mode: 'contain', surface: 'tinted', hue: domHue, pad };
      return { mode: 'contain', surface: 'light', hue: null, pad };
    } catch {
      return { mode: fallbackMode || 'contain', surface: 'light', hue: null, pad: 10 };
    }
  }
  function analyzeIconVisual(filePath, fallbackMode) {
    if (iconVisualCache.has(filePath)) return iconVisualCache.get(filePath);
    const res = /\.svg$/i.test(filePath) ? analyzeSvgVisual(filePath) : analyzeRasterVisual(filePath, fallbackMode);
    if (iconVisualCache.size >= 400) iconVisualCache.delete(iconVisualCache.keys().next().value);
    iconVisualCache.set(filePath, res);
    return res;
  }

  const USE_SITE_NATIVE_ICONS_ONLY = false; // 默认优先使用高清内置/矢量图标，同时支持右键单站自由更换为网站原生或自定义图标
  const ICON_CACHE_VER = 9;
  let bundledManifest = null;
  function customIconDir() {
    const d = path.join(app.getPath('userData'), 'custom-icons');
    fs.mkdirSync(d, { recursive: true });
    return d;
  }
  function getCustomIcon(host) {
    try {
      const dir = customIconDir();
      const tries = [...new Set([host, host.replace(/^www\./, '')].filter(Boolean))];
      for (const h of tries) {
        const key = crypto.createHash('sha1').update(h).digest('hex').slice(0, 16);
        const metaFile = path.join(dir, key + '.json');
        if (!fs.existsSync(metaFile)) continue;
        const meta = JSON.parse(fs.readFileSync(metaFile, 'utf8'));
        const fp = meta.file ? path.join(dir, meta.file) : '';
        if (!fp || !fs.existsSync(fp)) continue;
        const vis = analyzeIconVisual(fp, meta.mode);
        return { src: pathToFileURL(fp).href + '?t=' + (meta.at || 0), mode: vis.mode, surface: vis.surface, hue: vis.hue, pad: vis.pad, bg: vis.bg || null, w: meta.w, h: meta.h, source: 'user-custom' };
      }
      return null;
    } catch { return null; }
  }
  function saveCustomIconBuffer(host, rawBuf, rawSize, sourceLabel = 'user-custom') {
    const { buf, size } = autoCropCardIcon(rawBuf, rawSize);
    const dir = customIconDir();
    const key = crypto.createHash('sha1').update(host).digest('hex').slice(0, 16);
    const ext = size.kind === 'jpg' ? 'jpg' : size.kind;
    const file = `${key}.${ext}`;
    const fp = path.join(dir, file);
    const metaFile = path.join(dir, key + '.json');
    fs.writeFileSync(fp, buf);
    const aspect = size.w / Math.max(1, size.h);
    const fallbackMode = size.kind !== 'svg' && aspect > 0.82 && aspect < 1.22 && size.w >= 128 ? 'cover' : 'contain';
    iconVisualCache.delete(fp);
    const vis = analyzeIconVisual(fp, fallbackMode);
    const at = Date.now();
    fs.writeFileSync(metaFile, JSON.stringify({ at, file, mode: vis.mode, w: size.w, h: size.h, source: sourceLabel }));
    iconMem.delete(host);
    if (ctx.win && !ctx.win.isDestroyed()) ctx.win.webContents.send('icon:updated', host);
    return { ok: true, icon: { src: pathToFileURL(fp).href + '?t=' + at, mode: vis.mode, surface: vis.surface, hue: vis.hue, pad: vis.pad, bg: vis.bg || null, w: size.w, h: size.h, source: 'user-custom' } };
  }
  function clearCustomIcon(host) {
    try {
      const dir = customIconDir();
      const key = crypto.createHash('sha1').update(host).digest('hex').slice(0, 16);
      const metaFile = path.join(dir, key + '.json');
      if (fs.existsSync(metaFile)) {
        const meta = JSON.parse(fs.readFileSync(metaFile, 'utf8'));
        if (meta.file) { try { fs.unlinkSync(path.join(dir, meta.file)); } catch {} }
        try { fs.unlinkSync(metaFile); } catch {}
      }
    } catch {}
    iconMem.delete(host);
    if (ctx.win && !ctx.win.isDestroyed()) ctx.win.webContents.send('icon:updated', host);
    return { ok: true };
  }
  function bundledIcon(host, allowFallback = false) {
    if (USE_SITE_NATIVE_ICONS_ONLY && !allowFallback) return null;
    if (!bundledManifest) {
      try { bundledManifest = JSON.parse(fs.readFileSync(path.join(SRC_DIR, 'icons', 'manifest.json'), 'utf8')); }
      catch { bundledManifest = {}; }
    }
    const bare = host.replace(/^www\./, '');
    const root = rootDomainOf('https://' + host);
    const m = bundledManifest[host] || bundledManifest[bare] || (allowFallback && root && bundledManifest[root]);
    if (!m) return null;
    const file = path.join(SRC_DIR, 'icons', m.file);
    if (!fs.existsSync(file)) return null;
    if (m.source === 'curated-brand') {
      return { src: pathToFileURL(file).href, mode: 'cover', surface: 'full', hue: null, pad: 0, bg: null, w: m.w, h: m.h, source: 'bundled:curated-brand' };
    }
    const vis = analyzeIconVisual(file, m.mode);
    return { src: pathToFileURL(file).href, mode: vis.mode, surface: vis.surface, hue: vis.hue, pad: vis.pad, bg: vis.bg || null, w: m.w, h: m.h, source: 'bundled:' + m.source };
  }
  function iconKeyForUrl(pageUrl) {
    try {
      const u = new URL(pageUrl);
      const h = u.hostname.toLowerCase();
      if (!h) return '';
      const p = u.port;
      if (p && !((u.protocol === 'http:' && p === '80') || (u.protocol === 'https:' && p === '443'))) return `${h}:${p}`;
      return h;
    } catch { return ''; }
  }
  async function resolveIcon(pageUrl) {
    let host;
    try { host = new URL(pageUrl).hostname.toLowerCase(); } catch { return null; }
    if (!host || host === 'localhost') return null;
    const cacheKey = iconKeyForUrl(pageUrl) || host;
    const custom = getCustomIcon(cacheKey) || (cacheKey === host ? null : getCustomIcon(host));
    if (custom) return custom;
    const bundled = cacheKey === host ? bundledIcon(host) : null;
    if (bundled) return bundled;
    if (iconMem.has(cacheKey)) return iconMem.get(cacheKey);
    const job = (async () => {
      const dir = iconCacheDir();
      const key = crypto.createHash('sha1').update(cacheKey).digest('hex').slice(0, 16);
      const metaFile = path.join(dir, key + '.json');
      try {
        const meta = JSON.parse(fs.readFileSync(metaFile, 'utf8'));
        const age = Date.now() - meta.at;
        const fp = meta.file ? path.join(dir, meta.file) : '';
        if (meta.v === ICON_CACHE_VER && meta.file && age < 30 * 864e5 && fs.existsSync(fp)) {
          const vis = analyzeIconVisual(fp, meta.mode);
          return { src: pathToFileURL(fp).href, mode: vis.mode, surface: vis.surface, hue: vis.hue, pad: vis.pad, bg: vis.bg || null, w: meta.w, h: meta.h, source: meta.source };
        }
        if (!meta.file && meta.v === ICON_CACHE_VER && age < 864e5) return null;
      } catch {}
      const save = (rawBuf, rawSize, source) => {
        const { buf, size } = autoCropCardIcon(rawBuf, rawSize);
        const ext = size.kind === 'jpg' ? 'jpg' : size.kind;
        const file = `${key}.${ext}`;
        const fp = path.join(dir, file);
        fs.writeFileSync(fp, buf);
        const aspect = size.w / Math.max(1, size.h);
        const fallbackMode = size.kind !== 'svg' && aspect > 0.82 && aspect < 1.22 && size.w >= 128 ? 'cover' : 'contain';
        iconVisualCache.delete(fp);
        const vis = analyzeIconVisual(fp, fallbackMode);
        fs.writeFileSync(metaFile, JSON.stringify({ v: ICON_CACHE_VER, at: Date.now(), file, mode: vis.mode, w: size.w, h: size.h, source }));
        return { src: pathToFileURL(fp).href, mode: vis.mode, surface: vis.surface, hue: vis.hue, pad: vis.pad, bg: vis.bg || null, w: size.w, h: size.h, source };
      };
      const accept = async (url, source, minSide) => {
        const buf = await fetchBuf(url, 4000);
        if (!buf) return null;
        const size = imageSize(buf);
        if (!size) return null;
        if (size.kind !== 'svg' && Math.min(size.w, size.h) < minSide) return null; // 小图不放大
        return save(buf, size, source);
      };
      const cands = (await siteIconCandidates(pageUrl).catch(() => [])).slice(0, 16);
      const tries = cands.map(cand => (async () => {
        const buf = await fetchBuf(cand.href, 3500);
        if (!buf) return null;
        const size = imageSize(buf);
        if (!size || (size.kind !== 'svg' && Math.min(size.w, size.h) < 16)) return null;
        const side = size.kind === 'svg' ? 512 : Math.min(size.w, size.h);
        return { buf, size, side };
      })());
      let fallbackHit = null;
      for (const t of tries) {
        const hit = await t;
        if (!hit) continue;
        if (hit.side >= 96) return save(hit.buf, hit.size, 'site');
        if (!fallbackHit || hit.side > fallbackHit.side) fallbackHit = hit;
      }
      const name = dashNameFor(host);
      if (name) {
        const svg = await accept(`${DASH_CDN}/svg/${name}.svg`, 'dashboard-svg', 0);
        if (svg) return svg;
        const png = await accept(`${DASH_CDN}/png/${name}.png`, 'dashboard-png', 96);
        if (png) return png;
      }
      const hdFallbacks = [
        `https://t1.gstatic.cn/faviconV2?client=SOCIAL&type=FAVICON&fallback_opts=TYPE,SIZE,URL&url=${encodeURIComponent(pageUrl)}&size=256`,
        `https://www.google.com/s2/favicons?domain=${host}&sz=256`,
      ];
      for (const u of hdFallbacks) {
        const hd = await accept(u, 'hd-fallback', 96);
        if (hd) return hd;
      }
      const bundledFallback = bundledIcon(host, true);
      if (bundledFallback) return bundledFallback;
      if (fallbackHit) return save(fallbackHit.buf, fallbackHit.size, 'site-sd');
      try { fs.writeFileSync(metaFile, JSON.stringify({ v: ICON_CACHE_VER, at: Date.now(), file: null })); } catch {}
      return null;
    })();
    if (iconMem.size >= 400) iconMem.delete(iconMem.keys().next().value);
    iconMem.set(cacheKey, job);
    job.catch(() => iconMem.delete(cacheKey));
    return job;
  }
  async function cachePageFavicon(pageUrl, favUrls) {
    let host;
    try { host = new URL(pageUrl).hostname.toLowerCase(); } catch { return; }
    const cacheKey = iconKeyForUrl(pageUrl) || host;
    if (!host || host === 'localhost' || getCustomIcon(cacheKey) || (cacheKey === host && bundledIcon(host))) return;
    const dir = iconCacheDir();
    const key = crypto.createHash('sha1').update(cacheKey).digest('hex').slice(0, 16);
    const metaFile = path.join(dir, key + '.json');
    try {
      const meta = JSON.parse(fs.readFileSync(metaFile, 'utf8'));
      if (meta.v === ICON_CACHE_VER && meta.file && fs.existsSync(path.join(dir, meta.file))) return;
    } catch {}
    for (const rawUrl of (favUrls || []).slice(0, 4)) {
      let buf = null;
      const sUrl = String(rawUrl || '');
      if (sUrl.startsWith('data:image/')) {
        const mb = sUrl.match(/^data:image\/[^;]+;base64,(.+)$/i);
        if (mb) buf = Buffer.from(mb[1], 'base64');
        else {
          const comma = sUrl.indexOf(',');
          if (comma > 0) { try { buf = Buffer.from(decodeURIComponent(sUrl.slice(comma + 1)), 'utf8'); } catch {} }
        }
      } else {
        buf = await fetchBuf(sUrl, 5000);
      }
      if (!buf) continue;
      const rawSize = imageSize(buf);
      if (!rawSize || (rawSize.kind !== 'svg' && Math.min(rawSize.w, rawSize.h) < 16)) continue;
      const cropped = autoCropCardIcon(buf, rawSize);
      const size = cropped.size;
      const ext = size.kind === 'jpg' ? 'jpg' : size.kind;
      const file = `${key}.${ext}`;
      const fp = path.join(dir, file);
      fs.writeFileSync(fp, cropped.buf);
      const aspect = size.w / Math.max(1, size.h);
      const fallbackMode = size.kind !== 'svg' && aspect > 0.82 && aspect < 1.22 && size.w >= 128 ? 'cover' : 'contain';
      const vis = analyzeIconVisual(fp, fallbackMode);
      fs.writeFileSync(metaFile, JSON.stringify({ v: ICON_CACHE_VER, at: Date.now(), file, mode: vis.mode, w: size.w, h: size.h, source: 'page-live' }));
      iconMem.delete(cacheKey);
      iconVisualCache.delete(fp);
      if (ctx.win && !ctx.win.isDestroyed()) ctx.win.webContents.send('icon:updated', cacheKey);
      return;
    }
  }
  ipcMain.handle('icon:resolve', (e, url) => resolveIcon(String(url || '')).catch(() => null));
  ipcMain.handle('icon:candidates', async (e, pageUrl) => {
    let host;
    try { host = new URL(String(pageUrl || '')).hostname.toLowerCase(); } catch { return []; }
    if (!host) return [];
    const items = [];
    const seen = new Set();
    const pushBuf = (buf, size, label, detail, kindTag) => {
      const hash = crypto.createHash('sha1').update(buf).digest('hex').slice(0, 12);
      if (seen.has(hash)) return;
      seen.add(hash);
      const mime = size.kind === 'svg' ? 'image/svg+xml' : size.kind === 'jpg' ? 'image/jpeg' : size.kind === 'webp' ? 'image/webp' : size.kind === 'ico' ? 'image/x-icon' : 'image/png';
      const dataUrl = `data:${mime};base64,${buf.toString('base64')}`;
      items.push({ id: hash, label, detail, dataUrl, kindTag, w: size.w, h: size.h });
    };
    const b = bundledIcon(host, true);
    if (b && b.src) {
      try {
        const fp = fileURLToPath(b.src);
        const buf = fs.readFileSync(fp);
        const sz = imageSize(buf) || { w: b.w || 512, h: b.h || 512, kind: /\.svg$/i.test(fp) ? 'svg' : 'png' };
        pushBuf(buf, sz, '内置高清', sz.kind === 'svg' ? 'SVG 矢量' : `${sz.w}×${sz.h}`, 'bundled');
      } catch {}
    }
    const dname = dashNameFor(host);
    if (dname) {
      const dbuf = await fetchBuf(`${DASH_CDN}/svg/${dname}.svg`, 3000);
      if (dbuf) {
        const sz = imageSize(dbuf);
        if (sz) pushBuf(dbuf, sz, '开源矢量库', 'SVG 矢量', 'dashboard');
      }
    }
    const cands = (await siteIconCandidates(String(pageUrl || '')).catch(() => [])).slice(0, 10);
    const fetched = await Promise.all(cands.map(async cand => {
      const buf = await fetchBuf(cand.href, 3500);
      if (!buf) return null;
      const sz = imageSize(buf);
      if (!sz || (sz.kind !== 'svg' && Math.min(sz.w, sz.h) < 16)) return null;
      const isProxy = /gstatic\.|favicon\.im|google\.com\/s2/.test(cand.href);
      return { buf, sz, label: isProxy ? '网络高清源' : '网站原生', detail: sz.kind === 'svg' ? 'SVG 矢量' : `${sz.w}×${sz.h}`, kindTag: isProxy ? 'remote' : 'site' };
    }));
    for (const hit of fetched) {
      if (hit) pushBuf(hit.buf, hit.sz, hit.label, hit.detail, hit.kindTag);
    }
    return items;
  });
  ipcMain.handle('icon:set-custom', async (e, pageUrl, payload) => {
    let host;
    try { host = new URL(String(pageUrl || '')).hostname.toLowerCase(); } catch { return { ok: false, error: '无效网址' }; }
    if (!host) return { ok: false, error: '无效域名' };
    if (!payload || payload.kind === 'reset') return clearCustomIcon(host);
    if (payload.kind === 'file') {
      const r = await dialog.showOpenDialog(ctx.win, {
        title: '选择自定义图标图片',
        properties: ['openFile'],
        filters: [{ name: '图片文件', extensions: ['png', 'jpg', 'jpeg', 'svg', 'webp', 'ico'] }],
      });
      if (r.canceled || !r.filePaths?.[0]) return { ok: false, canceled: true };
      try {
        const buf = fs.readFileSync(r.filePaths[0]);
        const sz = imageSize(buf);
        if (!sz) return { ok: false, error: '无法识别该图片格式' };
        return saveCustomIconBuffer(host, buf, sz, 'user-file');
      } catch (err) { return { ok: false, error: err.message }; }
    }
    if (payload.kind === 'dataUrl') {
      const s = String(payload.dataUrl || '');
      const m = s.match(/^data:image\/[^;]+;base64,(.+)$/i);
      if (!m) return { ok: false, error: '无效图标数据' };
      const buf = Buffer.from(m[1], 'base64');
      const sz = imageSize(buf);
      if (!sz) return { ok: false, error: '无法解析图标' };
      return saveCustomIconBuffer(host, buf, sz, 'user-picked');
    }
    if (payload.kind === 'url') {
      const raw = String(payload.url || '').trim();
      if (!/^https?:\/\//i.test(raw)) return { ok: false, error: '请输入以 http:// 或 https:// 开头的图片链接' };
      const buf = await fetchBuf(raw, 6000);
      if (!buf) return { ok: false, error: '图片下载失败' };
      const sz = imageSize(buf);
      if (!sz) return { ok: false, error: '链接不是有效的图片文件' };
      return saveCustomIconBuffer(host, buf, sz, 'user-url');
    }
    return { ok: false, error: '不支持的操作' };
  });

  let bingListCache = null;
  let bingListAt = 0;
  function wallpaperCacheDir() {
    const d = path.join(app.getPath('userData'), 'wallpaper-cache');
    fs.mkdirSync(d, { recursive: true });
    return d;
  }
  async function fetchBingList(force = false) {
    if (!force && bingListCache && Date.now() - bingListAt < 3 * 3600e3) return bingListCache;
    const urls = [
      'https://cn.bing.com/HPImageArchive.aspx?format=js&idx=0&n=8&mkt=zh-CN',
      'https://www.bing.com/HPImageArchive.aspx?format=js&idx=0&n=8&mkt=en-US',
    ];
    for (const api of urls) {
      const buf = await fetchBuf(api, 7000);
      if (!buf) continue;
      try {
        const data = JSON.parse(buf.toString('utf8'));
        const imgs = (data.images || []).filter(x => x.url).map(x => {
          const base = api.startsWith('https://cn.') ? 'https://cn.bing.com' : 'https://www.bing.com';
          const uhdPath = x.urlbase ? `${x.urlbase}_UHD.jpg` : x.url;
          return {
            id: x.startdate || x.hsh || String(Math.random()),
            url: new URL(uhdPath, base).href,
            fallbackUrl: new URL(x.url, base).href,
            title: x.title || (x.copyright || '').split('(')[0].trim() || '必应每日壁纸',
            copyright: x.copyright || '',
            date: x.startdate || '',
          };
        });
        if (imgs.length) {
          bingListCache = imgs;
          bingListAt = Date.now();
          try { fs.writeFileSync(path.join(wallpaperCacheDir(), 'meta.json'), JSON.stringify(imgs, null, 1)); } catch {}
          return imgs;
        }
      } catch {}
    }
    try {
      const saved = JSON.parse(fs.readFileSync(path.join(wallpaperCacheDir(), 'meta.json'), 'utf8'));
      if (Array.isArray(saved) && saved.length) { bingListCache = saved; return saved; }
    } catch {}
    return [];
  }
  async function getBingWallpaper(idx = 0, force = false) {
    const list = await fetchBingList(force);
    const dir = wallpaperCacheDir();
    if (!list.length) {
      try {
        const jpgs = fs.readdirSync(dir).filter(f => f.endsWith('.jpg')).sort().reverse();
        if (jpgs.length) return { src: pathToFileURL(path.join(dir, jpgs[0])).href, title: '必应壁纸（离线缓存）', copyright: '', idx: 0, total: 1 };
      } catch {}
      return null;
    }
    const safeIdx = ((Number(idx) || 0) % list.length + list.length) % list.length;
    const item = list[safeIdx];
    const file = path.join(dir, `bing-${item.id.replace(/[^a-z0-9_-]/gi, '')}.jpg`);
    if (!fs.existsSync(file)) {
      const buf = (await fetchBuf(item.url, 12000)) || (await fetchBuf(item.fallbackUrl, 12000));
      if (buf) fs.writeFileSync(file, buf);
    }
    const src = fs.existsSync(file) ? pathToFileURL(file).href : item.fallbackUrl;
    return { src, title: item.title, copyright: item.copyright, date: item.date, idx: safeIdx, total: list.length };
  }
  let weatherMem = null;
  function weatherCacheFile() { return path.join(app.getPath('userData'), 'weather-cache.json'); }
  function weatherKindFromCode(code) {
    const c = Number(code) || 113;
    if (c === 113) return 'sun';
    if ([116, 119, 122, 143, 248, 260].includes(c)) return 'cloud';
    if ([179, 182, 227, 230, 323, 326, 329, 332, 335, 338, 368, 371, 392, 395].includes(c)) return 'snow';
    return 'rain';
  }
  async function fetchWeather(cityInput, force = false) {
    const city = String(cityInput !== undefined ? cityInput : (ctx.store?.settings?.weatherCity || '')).trim();
    const cacheKey = city || '__auto__';
    if (!force && weatherMem && weatherMem.key === cacheKey && weatherMem.data?.hourly && Date.now() - weatherMem.at < 30 * 60e3) {
      return weatherMem.data;
    }
    if (!force) {
      try {
        const disk = JSON.parse(fs.readFileSync(weatherCacheFile(), 'utf8'));
        if (disk && disk.key === cacheKey && disk.data?.hourly && Date.now() - disk.at < 30 * 60e3) {
          weatherMem = disk; return disk.data;
        }
      } catch {}
    }
    const target = city ? encodeURIComponent(city) : '';
    const urls = [
      `https://wttr.in/${target}?format=j1&lang=zh-cn`,
      `https://wttr.in/${target || 'Beijing'}?format=j1&lang=zh-cn`,
    ];
    for (const url of urls) {
      const buf = await fetchBuf(url, 8000);
      if (!buf) continue;
      try {
        const d = JSON.parse(buf.toString('utf8'));
        const cur = d.current_condition?.[0];
        const day = d.weather?.[0];
        const area = d.nearest_area?.[0];
        if (!cur) continue;
        const areaName = city || area?.areaName?.[0]?.value || area?.region?.[0]?.value || '当前城市';
        const desc = cur.lang_zh?.[0]?.value || cur['lang_zh-cn']?.[0]?.value || cur.weatherDesc?.[0]?.value || '晴';
        const hourly = (day?.hourly || []).slice(0, 8).map(h => {
          const hr = Math.floor(Number(h.time || 0) / 100);
          return {
            hour: String(hr).padStart(2, '0') + '时',
            temp: Number(h.tempC ?? cur.temp_C ?? 20),
            kind: weatherKindFromCode(h.weatherCode),
          };
        });
        const dayLabels = ['今天', '明天', '后天'];
        const days = (d.weather || []).slice(0, 3).map((wday, idx) => ({
          label: dayLabels[idx] || (wday.date || '').slice(5),
          high: Number(wday.maxtempC ?? 22),
          low: Number(wday.mintempC ?? 14),
          kind: weatherKindFromCode(wday.hourly?.[4]?.weatherCode || wday.hourly?.[0]?.weatherCode || cur.weatherCode),
        }));
        const data = {
          city: areaName,
          temp: Number(cur.temp_C ?? 20),
          feels: Number(cur.FeelsLikeC ?? cur.temp_C ?? 20),
          humidity: Number(cur.humidity ?? 50),
          wind: Number(cur.windspeedKmph ?? 0),
          uv: Number(cur.uvIndex ?? 0),
          visibility: Number(cur.visibility ?? 10),
          desc: String(desc).trim(),
          high: Number(day?.maxtempC ?? cur.temp_C ?? 22),
          low: Number(day?.mintempC ?? cur.temp_C ?? 14),
          kind: weatherKindFromCode(cur.weatherCode),
          hourly,
          days,
          updatedAt: Date.now(),
        };
        weatherMem = { key: cacheKey, at: Date.now(), data };
        try { fs.writeFileSync(weatherCacheFile(), JSON.stringify(weatherMem)); } catch {}
        return data;
      } catch {}
    }
    try {
      const disk = JSON.parse(fs.readFileSync(weatherCacheFile(), 'utf8'));
      if (disk?.data && disk.key === cacheKey) return disk.data;
    } catch {}
    return { city: city || '未连接网络', temp: '--', feels: '--', humidity: '--', wind: '--', uv: '--', visibility: '--', desc: '点击刷新获取天气', high: '--', low: '--', kind: 'cloud', updatedAt: Date.now() };
  }
  let calCache = null;
  function fetchSystemCalendarToday(force = false) {
    if (!force && calCache && Date.now() - calCache.at < 10 * 60e3) return Promise.resolve(calCache.data);
    if (process.platform !== 'darwin') return Promise.resolve({ ok: false, events: [], reason: 'unsupported' });
    const jxa = `
      const app = Application('Calendar');
      const now = new Date();
      const s = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0);
      const e = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 0, 0, 0);
      const out = [];
      const cals = app.calendars();
      for (let i = 0; i < cals.length; i++) {
        const cal = cals[i];
        let cname = '';
        try { cname = cal.name(); } catch {}
        let evs = [];
        try {
          evs = cal.events.whose({ _and: [{ startDate: { _greaterThanEquals: s } }, { startDate: { _lessThan: e } }] })();
        } catch { continue; }
        for (let j = 0; j < evs.length; j++) {
          try {
            const ev = evs[j];
            const sd = ev.startDate();
            const allDay = !!ev.alldayEvent();
            const hh = String(sd.getHours()).padStart(2, '0');
            const mm = String(sd.getMinutes()).padStart(2, '0');
            out.push({
              title: String(ev.summary() || '日程'),
              time: allDay ? '全天' : (hh + ':' + mm),
              ts: allDay ? 0 : sd.getTime(),
              calendar: cname,
              allDay,
            });
          } catch {}
        }
      }
      out.sort((a, b) => a.ts - b.ts);
      JSON.stringify(out.slice(0, 12));
    `;
    return new Promise(resolve => {
      execFile('osascript', ['-l', 'JavaScript', '-e', jxa], { timeout: 4500 }, (err, stdout) => {
        if (err) {
          const res = { ok: false, events: [], reason: String(err.message || '') };
          calCache = { at: Date.now(), data: res };
          resolve(res);
          return;
        }
        try {
          const events = JSON.parse(String(stdout || '[]').trim() || '[]');
          const res = { ok: true, events: Array.isArray(events) ? events : [] };
          calCache = { at: Date.now(), data: res };
          resolve(res);
        } catch {
          resolve({ ok: false, events: [] });
        }
      });
    });
  }
  ipcMain.handle('calendar:today', (e, force) => fetchSystemCalendarToday(!!force).catch(() => ({ ok: false, events: [] })));
  const MEDIA_ADAPTERS = [
    {
      match: '5sing.kugou.com', name: '5sing',
      title: ['.p_name a', '.song_name', '.jp-title', 'h1'],
      artist: ['.p_singer a', '.singer_name', '.user_name'],
      art: ['.p_img img', '.song_img img', '.user_pic img'],
      play: ['.w_play_btn', '.jp-play', '.jp-pause', '.play_btn'],
      playingSel: ['.w_play_pause', '.jp-state-playing', '.play_btn.pause'],
      prev: ['.w_prev', '.jp-previous', '.prev_btn'],
      next: ['.w_next', '.jp-next', '.next_btn'],
      time: ['.w_time', '.jp-current-time'],
      lyric: ['.lrc_box .on', '.lyric .cur'],
    },
    {
      match: '163.com', name: '网易云音乐',
      title: ['.m-playbar .fc1', '.m-playbar .name'],
      artist: ['.m-playbar .by a', '.m-playbar .by'],
      art: ['.m-playbar .head img'],
      play: ['.m-playbar .ply'],
      playingSel: ['.m-playbar .ply.pas'],
      prev: ['.m-playbar .prv'],
      next: ['.m-playbar .nxt'],
      time: ['.m-playbar .time'],
      bar: ['.m-playbar .m-pbar .barbg'],
      lyric: ['.m-playbar .listlyric .z-sel'],
    },
    {
      match: 'qq.com', name: 'QQ音乐',
      title: ['.player_music__info a:first-child', '.player_music__info a', '.songlist__item--playing .songlist__songname_txt a', '.song_name', '.song_info__name a'],
      artist: ['.player_music__info .singer_name', '.songlist__item--playing .songlist__artist a', '.singer_name', '.song_info__singer a'],
      art: ['.song_info__pic', '.player_music__pic img', 'img[src*="T002R"]', 'img[src*="photo_new"]'],
      play: ['.btn_big_play', '[class*="btn_big_play"]'],
      playingSel: ['.btn_big_play--pause', '[class*="btn_big_play--pause"]'],
      prev: ['.btn_big_prev', '[class*="btn_big_prev"]'],
      next: ['.btn_big_next', '[class*="btn_big_next"]'],
      time: ['.player_music__time', '[class*="player_music__time"]'],
      bar: ['.player_progress__inner', '.player_progress', '[class*="player_progress"]'],
      lyric: ['.song_info__lyric_inner .on', '.qrc_ctn .on', '.lyric__item--active', '[class*="lyric"] .on'],
    },
    {
      match: 'kugou.com', name: '酷狗音乐',
      title: ['#songName', '.songName', '.audioName', '.song_name'],
      artist: ['#singerName', '.singerName a', '.singerName', '.singer_name'],
      art: ['#albumImg', '.albumImg img', '.song_img img', 'img[src*="stdmusic"]'],
      play: ['#toggle', '.icon-playbar-play', '.icon-playbar-pause', '.btn_play', '.btn_pause'],
      playingSel: ['#toggle.icon-playbar-pause', '.icon-playbar-pause', '.btn_pause'],
      prev: ['#prev', '.icon-playbar-prev', '.btn_prev'],
      next: ['#next', '.icon-playbar-next', '.btn_next'],
      time: ['.change-time', '.time', '.play_time'],
      bar: ['#bar', '.bar', '.progress_bar'],
      lyric: ['.jspPane .playOver', '.displayNone .playOver', '.lrc_item.active', '.playOver'],
    },
    {
      match: 'kuwo.cn', name: '酷我音乐',
      title: ['.song_name', '.control_info .name', '.songName'],
      artist: ['.artist', '.control_info .artist', '.singer'],
      art: ['.song_img', '.control_img img', '.album_img img', 'img[src*="kuwo"]'],
      play: ['.play_btn', '.icon-bar_icon_play_', '.icon-bar_icon_pause_', '.play'],
      playingSel: ['.icon-bar_icon_pause_', '.play_btn.playing', '.pause'],
      prev: ['.prev_btn', '.icon-bar_icon_pre_', '.prev'],
      next: ['.next_btn', '.icon-bar_icon_next_', '.next'],
      time: ['.time_current', '.time'],
      bar: ['.progress_bar', '.process'],
      lyric: ['.lrcItem.active', '.lyric .active'],
    },
    {
      match: 'migu.cn', name: '咪咕音乐',
      title: ['.song-name', '.player-song-name', '.title-name'],
      artist: ['.singer-name', '.player-singer-name', '.artist-name'],
      art: ['.song-pic img', '.player-cover img', '.cover img'],
      play: ['.play-btn', '.btn-play', '.icon-play', '.icon-pause'],
      playingSel: ['.play-btn.playing', '.btn-pause', '.icon-pause'],
      prev: ['.prev-btn', '.btn-prev', '.icon-prev'],
      next: ['.next-btn', '.btn-next', '.icon-next'],
      time: ['.player-time', '.time'],
      bar: ['.progress-bar', '.player-progress'],
      lyric: ['.lyric-item.active', '.lrc-active'],
    },
    {
      match: 'taihe.com', name: '千千音乐',
      title: ['.song-title', '.music-name', '.title a'],
      artist: ['.author', '.artist a', '.singer'],
      art: ['.album-pic img', '.cover img', '.pic img'],
      play: ['.play-btn', '.btn-play', '.icon-play', '.icon-pause'],
      playingSel: ['.play-btn.pause', '.playing', '.icon-pause'],
      prev: ['.prev-btn', '.btn-prev'],
      next: ['.next-btn', '.btn-next'],
      time: ['.time', '.play-time'],
      bar: ['.progress-bar', '.bar'],
      lyric: ['.lrc-item.on', '.lyric .active'],
    },
    {
      match: 'ximalaya.com', name: '喜马拉雅',
      title: ['.track-title', '.title-text', '.sound-title', 'h1.title'],
      artist: ['.anchor-name', '.album-title', '.user-name'],
      art: ['.track-cover img', '.cover-img img', '.album-cover img', 'img[src*="xmcdn"]'],
      play: ['.play-btn', '.xm-player-play', '[class*="playBtn"]', '[class*="play-btn"]'],
      playingSel: ['.play-btn.playing', '[class*="pause"]', '.is-playing'],
      prev: ['.prev-btn', '[class*="prev"]'],
      next: ['.next-btn', '[class*="next"]'],
      time: ['.time-info', '[class*="time"]'],
      bar: ['.progress-bar', '[class*="progress"]'],
      lyric: [],
    },
    {
      match: 'lizhi.fm', name: '荔枝',
      title: ['.voice-title', '.audio-name', '.player-title', 'h1'],
      artist: ['.radio-name', '.user-name', '.author'],
      art: ['.voice-cover img', '.player-cover img', '.cover img'],
      play: ['.play-btn', '.js-play', '.btn-play'],
      playingSel: ['.play-btn.pause', '.playing', '.is-play'],
      prev: ['.prev-btn', '.js-prev'],
      next: ['.next-btn', '.js-next'],
      time: ['.time', '.audio-time'],
      bar: ['.progress', '.bar'],
      lyric: [],
    },
    {
      match: 'qingting.fm', name: '蜻蜓FM',
      title: ['.program-name', '.title', '.channel-name', 'h1'],
      artist: ['.channel-title', '.podcaster', '.author'],
      art: ['.cover img', '.thumb img', 'img[src*="qingting"]'],
      play: ['.play-btn', '[class*="play"]', '.btn-play'],
      playingSel: ['[class*="pause"]', '.playing'],
      prev: ['.prev-btn', '[class*="prev"]'],
      next: ['.next-btn', '[class*="next"]'],
      time: ['.time', '[class*="time"]'],
      bar: ['.progress', '[class*="progress"]'],
      lyric: [],
    },
    {
      match: 'spotify.com', name: 'Spotify',
      title: ['[data-testid="context-item-link"]', '[data-testid="nowplaying-track-link"]'],
      artist: ['[data-testid="context-item-info-subtitles"] a', '[data-testid="context-item-info-artist"]'],
      art: ['[data-testid="cover-art-image"]', '[data-testid="now-playing-widget"] img'],
      play: ['[data-testid="control-button-playpause"]'],
      playingAttr: { sel: '[data-testid="control-button-playpause"]', attr: 'aria-label', re: 'pause|暂停' },
      prev: ['[data-testid="control-button-skip-back"]'],
      next: ['[data-testid="control-button-skip-forward"]'],
      time: ['[data-testid="playback-position"]'],
      durSel: ['[data-testid="playback-duration"]'],
      bar: ['[data-testid="playback-progressbar"]'],
      lyric: ['[data-testid="fullscreen-lyric"]'],
    },
    {
      match: 'music.apple.com', name: 'Apple Music',
      title: ['.lcd-meta-line__fragment', '.song-name', '[data-testid="lcd-song-name"]'],
      artist: ['.lcd-meta__secondary .lcd-meta-line__fragment', '[data-testid="lcd-artist-name"]'],
      art: ['.artwork-component img', 'amp-lcd img', 'picture img'],
      play: ['[aria-label="Play"]', '[aria-label="Pause"]', '[aria-label="播放"]', '[aria-label="暂停"]', '.playback-play__play', '.playback-play__pause'],
      playingSel: ['[aria-label="Pause"]', '[aria-label="暂停"]', '.playback-play__pause'],
      prev: ['[aria-label="Previous"]', '[aria-label="上一首"]', '.playback-play__previous'],
      next: ['[aria-label="Next"]', '[aria-label="下一首"]', '.playback-play__next'],
      time: ['.lcd-progress__time--elapsed'],
      durSel: ['.lcd-progress__time--remaining'],
      bar: ['.lcd-progress__slider', 'input[type="range"]'],
      lyric: ['.lyrics-line.is-active', '.lyric-line.active'],
    },
    {
      match: 'changba.com', name: '唱吧',
      title: ['.title', '.work-title', '.song-name', 'h1'],
      artist: ['.uname', '.author', '.user-name'],
      art: ['.poster img', '.cover img', '.user-head img'],
      play: ['.play-btn', '.btn-play', '.audio-play'],
      playingSel: ['.play-btn.pause', '.playing'],
      prev: ['.prev-btn'],
      next: ['.next-btn'],
      time: ['.time', '.cur-time'],
      bar: ['.progress-bar', '.progress'],
      lyric: ['.lrc .cur', '.lyric .active'],
    },
  ];
  function buildMediaProbeJS() {
    return `(() => {
      try {
        const ADAPTERS = ${JSON.stringify(MEDIA_ADAPTERS)};
        const qDeep = (sel, root = document) => {
          if (!sel || !root) return null;
          try { const hit = root.querySelector(sel); if (hit) return hit; } catch {}
          const all = root.querySelectorAll ? root.querySelectorAll('*') : [];
          for (let i = 0; i < all.length && i < 240; i++) {
            if (all[i].shadowRoot) { const hit = qDeep(sel, all[i].shadowRoot); if (hit) return hit; }
          }
          return null;
        };
        const firstEl = sels => { for (const s of (sels || [])) { const el = qDeep(s); if (el) return el; } return null; };
        const firstText = sels => { const el = firstEl(sels); return el ? (el.textContent || '').trim() : ''; };
        const parseTime = str => {
          const m = String(str || '').match(/(\\d{1,2}):(\\d{2})/);
          return m ? (+m[1]) * 60 + (+m[2]) : 0;
        };
        const getImgSrc = sels => {
          const el = firstEl(sels);
          if (!el) return '';
          let src = el.currentSrc || el.src || el.getAttribute?.('data-src') || '';
          if (!src) {
            const bg = getComputedStyle(el).backgroundImage || '';
            const m = bg.match(/url\\(["']?([^"')]+)["']?\\)/);
            if (m) src = m[1];
          }
          if (src && src.startsWith('//')) src = 'https:' + src;
          return src;
        };
        const ms = navigator.mediaSession;
        const md = ms && ms.metadata;
        const list = [...document.querySelectorAll('video, audio')];
        const m = list.find(x => !x.paused && x.readyState >= 2) || list.find(x => x.duration > 0) || list[0] || null;
        const host = location.hostname.replace(/^www\\./, '');
        const ad = ADAPTERS.find(a => host.includes(a.match));
        let playing = m ? !m.paused : (ms && ms.playbackState === 'playing');
        let cur = (m && Number.isFinite(m.currentTime)) ? m.currentTime : 0;
        let dur = (m && Number.isFinite(m.duration) && m.duration > 0) ? m.duration : 0;
        let title = (md && md.title) || '';
        let artist = (md && md.artist) || '';
        let artwork = (md && md.artwork && md.artwork.length) ? md.artwork[md.artwork.length - 1].src : '';
        let domLyric = '', domPrev = '', domNext = '', domNext2 = '';
        if (ad) {
          if (ad.playingAttr) {
            const pe = qDeep(ad.playingAttr.sel);
            if (pe) playing = new RegExp(ad.playingAttr.re, 'i').test(pe.getAttribute(ad.playingAttr.attr) || '');
          } else if (ad.playingSel?.length) {
            const pe = firstEl(ad.play);
            if (pe) playing = !!firstEl(ad.playingSel);
          }
          if (!title) title = firstText(ad.title);
          if (!artist) artist = firstText(ad.artist);
          if (!artwork) artwork = getImgSrc(ad.art);
          if (!dur && ad.time?.length) {
            const tStr = firstText(ad.time);
            if (tStr.includes('/')) {
              const parts = tStr.split('/');
              cur = parseTime(parts[0]); dur = parseTime(parts[1]);
            } else if (ad.durSel?.length) {
              cur = parseTime(tStr); dur = parseTime(firstText(ad.durSel));
            }
          }
          const lEl = firstEl(ad.lyric);
          if (lEl) {
            domLyric = (lEl.textContent || '').trim();
            const sib = (el, dir) => {
              let curEl = el;
              for (let k = 0; k < 4; k++) {
                curEl = dir < 0 ? curEl?.previousElementSibling : curEl?.nextElementSibling;
                if (!curEl) return '';
                const txt = (curEl.textContent || '').trim();
                if (txt) return txt;
              }
              return '';
            };
            domPrev = sib(lEl, -1);
            const n1 = lEl.nextElementSibling;
            domNext = sib(lEl, 1);
            if (n1) domNext2 = sib(n1, 1);
          }
        }
        if (!title && m) title = document.title || '';
        if (!m && !title) return null;
        return { title: title || document.title || host, artist: artist || (ad ? ad.name : host), siteName: ad ? ad.name : host, artwork, playing: !!playing, currentTime: cur, duration: dur, host, domLyric, domPrev, domNext, domNext2 };
      } catch { return null; }
    })()`;
  }
  const MEDIA_PROBE_JS = buildMediaProbeJS();
  const lyricCache = new Map(); // key -> Promise<{lines:Array<{t,text}>, cover?:string}>
  function parseLrc(lrc) {
    const out = [];
    for (const line of String(lrc || '').split(/\r?\n/)) {
      const matches = [...line.matchAll(/\[(\d{1,2}):(\d{2})(?:\.(\d{1,3}))?\]/g)];
      if (!matches.length) continue;
      const text = line.replace(/\[[^\]]+\]/g, '').trim();
      if (!text) continue;
      for (const m of matches) {
        const t = (+m[1]) * 60 + (+m[2]) + (m[3] ? Number('0.' + m[3]) : 0);
        out.push({ t, text });
      }
    }
    return out.sort((a, b) => a.t - b.t);
  }
  async function fetchLyricsForTrack(title, artist) {
    const cleanTitle = String(title || '').replace(/\s*[-–—(（\[【].*$/, '').trim() || String(title || '').trim();
    const cleanArtist = String(artist || '').split(/[\/,&、]/)[0].trim();
    if (!cleanTitle) return { lines: [], cover: '' };
    const key = (cleanTitle + '|' + cleanArtist).toLowerCase();
    if (lyricCache.has(key)) return lyricCache.get(key);
    const job = (async () => {
      let lines = [], cover = '';
      try {
        const s = encodeURIComponent(cleanTitle + (cleanArtist && !cleanArtist.includes('.') ? ' ' + cleanArtist : ''));
        const sbuf = await fetchBuf(`https://music.163.com/api/search/get/web?s=${s}&type=1&limit=3`, 4500);
        if (sbuf) {
          const sd = JSON.parse(sbuf.toString('utf8'));
          const song = sd?.result?.songs?.[0];
          if (song?.album?.picUrl) cover = String(song.album.picUrl).replace(/^http:/, 'https:');
          if (song?.id) {
            const lbuf = await fetchBuf(`https://music.163.com/api/song/lyric?id=${song.id}&lv=1&tv=-1`, 4500);
            if (lbuf) {
              const ld = JSON.parse(lbuf.toString('utf8'));
              const parsed = parseLrc(ld?.lrc?.lyric || '');
              if (parsed.length) lines = parsed;
            }
          }
        }
      } catch {}
      if (!lines.length) {
        try {
          const q = encodeURIComponent(cleanTitle + (cleanArtist && !cleanArtist.includes('.') ? ' ' + cleanArtist : ''));
          const buf = await fetchBuf(`https://lrclib.net/api/search?q=${q}`, 4500);
          if (buf) {
            const arr = JSON.parse(buf.toString('utf8'));
            if (Array.isArray(arr) && arr.length) {
              const hit = arr.find(x => x.syncedLyrics) || arr[0];
              if (hit?.syncedLyrics) {
                const parsed = parseLrc(hit.syncedLyrics);
                if (parsed.length) lines = parsed;
              } else if (hit?.plainLyrics) {
                lines = hit.plainLyrics.split(/\r?\n/).map(s => s.trim()).filter(Boolean).slice(0, 40).map((text, i) => ({ t: i * 4, text }));
              }
            }
          }
        } catch {}
      }
      return { lines, cover };
    })();
    if (lyricCache.size >= 200) lyricCache.delete(lyricCache.keys().next().value);
    lyricCache.set(key, job);
    return job;
  }
  function getLyricSlice(lines, curSec, r) {
    if (r?.domLyric && (r.domPrev || r.domNext)) {
      return { prev: r.domPrev || '', cur: r.domLyric, next: r.domNext || '', next2: r.domNext2 || '' };
    }
    if (Array.isArray(lines) && lines.length) {
      let idx = 0;
      for (let i = 0; i < lines.length; i++) {
        if (lines[i].t <= curSec + 0.35) idx = i; else break;
      }
      return {
        prev: idx > 0 ? lines[idx - 1].text : '',
        cur: lines[idx]?.text || '',
        next: idx + 1 < lines.length ? lines[idx + 1].text : '',
        next2: idx + 2 < lines.length ? lines[idx + 2].text : '',
      };
    }
    if (r?.domLyric) return { prev: '', cur: r.domLyric, next: '', next2: '' };
    return { prev: '', cur: '', next: '', next2: '' };
  }
  let lastMediaWinId = null;
  let _lastSilentMediaProbeAt = 0;
  const mediaClock = new Map(); // winId -> { trackKey, baseCur, baseTs, lastDomCur }
  ipcMain.handle('media:state', async () => {
    const candidates = [...ctx.wins.entries()].filter(([, t]) => t && !t.view.webContents.isDestroyed() && t.url && !t.url.startsWith('about:'));
    if (!candidates.length) return { active: false };
    const isAud = t => !!(t.audible || t.view.webContents.isCurrentlyAudible?.());
    const hasAudible = candidates.some(([, t]) => isAud(t));
    const hasLastMedia = !!(lastMediaWinId && candidates.some(([id]) => id === lastMediaWinId));
    if (!hasAudible && !hasLastMedia) {
      const now = Date.now();
      if (now - _lastSilentMediaProbeAt < 2500) return { active: false };
      _lastSilentMediaProbeAt = now;
    }
    candidates.sort(([idA, a], [idB, b]) => {
      const audA = isAud(a);
      const audB = isAud(b);
      const score = (id, aud) => (aud ? 100 : 0) + (id === lastMediaWinId ? 40 : 0) + (id === ctx.focusedId ? 10 : 0);
      return score(idB, audB) - score(idA, audA);
    });
    const probeList = candidates.filter(([id, t]) => isAud(t) || id === lastMediaWinId || (!hasAudible && id === ctx.focusedId)).slice(0, 3);
    if (!probeList.length) return { active: false };
    let fallback = null;
    for (const [id, t] of probeList) {
      try {
        let r = await t.view.webContents.executeJavaScript(MEDIA_PROBE_JS, true);
        const liveAudible = !!(t.view.webContents.isCurrentlyAudible?.() || t.audible);
        if (!r) {
          if (!liveAudible) continue;
          const cleanTitle = String(t.title || '').replace(/\s*[-–—|·]\s*(?:QQ音乐|网易云音乐|酷狗音乐|酷我音乐|Spotify|YouTube).*$/i, '').trim() || t.siteKey || '正在播放';
          r = {
            title: cleanTitle,
            artist: '',
            art: '',
            playing: true,
            currentTime: 0,
            duration: 0,
            site: t.siteKey || '',
            lyric: '',
            source: 'audible-fallback',
          };
        }
        const isPlaying = !!(r.playing || liveAudible);
        const key = (String(r.title || '').replace(/\s*[-–—(（\[【].*$/, '').trim() + '|' + String(r.artist || '').split(/[\/,&、]/)[0].trim()).toLowerCase();
        if (!lyricCache.has(key)) fetchLyricsForTrack(r.title, r.artist).catch(() => {});
        let lrcPack = { lines: [], cover: '' };
        try {
          const p = lyricCache.get(key);
          if (p) lrcPack = await Promise.race([p, new Promise(res => setTimeout(() => res({ lines: [], cover: '' }), 40))]);
        } catch {}
        const now = Date.now();
        let ck = mediaClock.get(id);
        const rawCur = Number(r.currentTime) || 0;
        const dur = Number(r.duration) || 0;
        let effectiveCur = rawCur, domStale = false;
        if (!ck || ck.trackKey !== key) {
          ck = { trackKey: key, baseCur: rawCur, baseTs: now, lastDomCur: rawCur };
          mediaClock.set(id, ck);
        } else if (rawCur !== ck.lastDomCur) {
          ck.baseCur = rawCur; ck.baseTs = now; ck.lastDomCur = rawCur;
        } else if (isPlaying) {
          const elapsed = (now - ck.baseTs) / 1000;
          if (!t.visible || elapsed > 1.4) {
            domStale = true;
            effectiveCur = dur > 0 ? Math.min(dur, ck.baseCur + elapsed) : (ck.baseCur + elapsed);
          }
        } else {
          ck.baseCur = rawCur; ck.baseTs = now;
        }
        const lyric = getLyricSlice(lrcPack.lines, effectiveCur, domStale ? null : r);
        const art = r.artwork || lrcPack.cover || t.favicon || '';
        const item = {
          active: true, winId: id, site: r.siteName || t.siteKey || r.host,
          title: r.title, artist: r.artist, artwork: art,
          playing: isPlaying, currentTime: effectiveCur, duration: dur,
          muted: !!t.muted, url: t.url, lyric,
        };
        if (item.playing) { lastMediaWinId = id; return item; }
        if (!fallback) fallback = item;
      } catch {}
    }
    if (fallback) { lastMediaWinId = fallback.winId; return fallback; }
    return { active: false };
  });
  ipcMain.handle('media:control', async (e, winId, cmd, val) => {
    const t = ctx.wins.get(winId);
    if (!t || t.view.webContents.isDestroyed()) return { ok: false };
    const wc = t.view.webContents;
    if (cmd === 'mute') {
      t.muted = !t.muted;
      wc.setAudioMuted(t.muted);
      ctx.sendState();
      return { ok: true, muted: t.muted };
    }
    const host = (() => { try { return new URL(t.url || '').hostname.replace(/^www\./, ''); } catch { return ''; } })();
    const ad = MEDIA_ADAPTERS.find(a => host.includes(a.match));
    const qDeepDef = `const qDeep=(s,r=document)=>{if(!s||!r)return null;try{const h=r.querySelector(s);if(h)return h}catch{}const a=r.querySelectorAll?r.querySelectorAll('*'):[];for(let i=0;i<a.length&&i<240;i++){if(a[i].shadowRoot){const h=qDeep(s,a[i].shadowRoot);if(h)return h}}return null};`;
    if (cmd === 'seek' && typeof val === 'number') {
      const barSels = ad?.bar || [];
      const timeSels = ad?.time || [];
      await wc.executeJavaScript(`(() => {
        ${qDeepDef}
        const m = [...document.querySelectorAll('video,audio')].find(x => x.duration > 0);
        if (m) { m.currentTime = ${Number(val)}; return; }
        const bar = (${JSON.stringify(barSels)}).map(s => qDeep(s)).find(Boolean);
        const tmEl = (${JSON.stringify(timeSels)}).map(s => qDeep(s)).find(Boolean);
        if (bar && tmEl) {
          const parts = (tmEl.textContent || '').split('/');
          const mm = String(parts[1] || parts[0] || '').match(/(\\d{1,2}):(\\d{2})/);
          const dur = mm ? (+mm[1]) * 60 + (+mm[2]) : 0;
          if (dur > 0) {
            const r = bar.getBoundingClientRect();
            const x = r.left + r.width * Math.max(0, Math.min(1, ${Number(val)} / dur));
            const y = r.top + r.height / 2;
            bar.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, clientX: x, clientY: y }));
            bar.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: x, clientY: y }));
            window.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, clientX: x, clientY: y }));
          }
        }
      })()`, true).catch(() => {});
      return { ok: true };
    }
    if (cmd === 'toggle') {
      const playSels = [...(ad?.play || []), '.bpx-player-ctrl-play', '.ytp-play-button', '#play-pause-button', '[aria-label*="播放"]', '[aria-label*="暂停"]', '[aria-label*="Play" i]', '[aria-label*="Pause" i]'];
      await wc.executeJavaScript(`(() => {
        ${qDeepDef}
        for (const s of ${JSON.stringify(playSels)}) {
          const btn = qDeep(s);
          if (btn) { btn.click(); return; }
        }
        const m = [...document.querySelectorAll('video,audio')].find(x => !x.paused) || document.querySelector('video,audio');
        if (m) { m.paused ? m.play().catch(()=>{}) : m.pause(); }
      })()`, true).catch(() => {});
      return { ok: true };
    }
    if (cmd === 'prev' || cmd === 'next') {
      const sels = cmd === 'prev'
        ? [...(ad?.prev || []), '.previous-button', '.ytp-prev-button', '[aria-label*="上一"]', '[title*="上一"]', '[aria-label*="Previous" i]']
        : [...(ad?.next || []), '.next-button', '.ytp-next-button', '.bpx-player-ctrl-next', '[aria-label*="下一"]', '[title*="下一"]', '[aria-label*="Next" i]'];
      await wc.executeJavaScript(`(() => {
        ${qDeepDef}
        for (const s of ${JSON.stringify(sels)}) {
          const el = qDeep(s);
          if (el) { el.click(); return true; }
        }
        return false;
      })()`, true).catch(() => {});
      return { ok: true };
    }
    return { ok: false };
  });
  ipcMain.handle('weather:get', (e, city, force) => fetchWeather(city, !!force).catch(() => null));
  ipcMain.handle('wallpaper:bing', (e, idx, force) => getBingWallpaper(idx, !!force).catch(() => null));
  ipcMain.handle('wallpaper:pick-local', async () => {
    try {
      const r = await dialog.showOpenDialog(ctx.win, {
        title: '选择本地桌面壁纸',
        properties: ['openFile'],
        filters: [{ name: '图片', extensions: ['jpg', 'jpeg', 'png', 'webp', 'heic', 'bmp'] }],
      });
      if (r.canceled || !r.filePaths?.length) return { ok: false, canceled: true };
      const srcPath = r.filePaths[0];
      const ext = (path.extname(srcPath) || '.jpg').toLowerCase();
      const dir = wallpaperCacheDir();
      const dest = path.join(dir, 'custom-wallpaper' + ext);
      fs.copyFileSync(srcPath, dest);
      return { ok: true, src: pathToFileURL(dest).href + '?t=' + Date.now(), name: path.basename(srcPath) };
    } catch (err) {
      return { ok: false, error: err.message };
    }
  });
  ipcMain.handle('clipboard:read-text', () => {
    try { return (clipboard.readText() || '').trim(); } catch { return ''; }
  });
  ipcMain.handle('privacy:auth-system', async (e, reason) => {
    if (process.platform !== 'darwin') return { ok: false, unsupported: true, error: '当前系统不支持本机生物识别验证' };
    try {
      if (systemPreferences.canPromptTouchID && systemPreferences.canPromptTouchID()) {
        await systemPreferences.promptTouchID(reason || '验证机主身份以重置隐私空间密码');
        return { ok: true, method: 'touchid' };
      }
    } catch (err) {
      const msg = String(err?.message || '');
      if (/cancel/i.test(msg)) return { ok: false, canceled: true };
    }
    return new Promise(resolve => {
      execFile('/usr/bin/osascript', ['-e', 'do shell script "true" with administrator privileges with prompt "Panvo 需要验证您的 macOS 系统密码以重置隐私空间密码。"'], (err) => {
        if (!err) resolve({ ok: true, method: 'password' });
        else resolve({ ok: false, canceled: /cancel|-128/i.test(String(err.message || '')), error: '身份验证未通过' });
      });
    });
  });
  const MAC_PRIVACY_PANES = {
    localNetwork: 'x-apple.systempreferences:com.apple.preference.security?Privacy_LocalNetwork',
    calendar: 'x-apple.systempreferences:com.apple.preference.security?Privacy_Calendars',
    camera: 'x-apple.systempreferences:com.apple.preference.security?Privacy_Camera',
    microphone: 'x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone',
    screen: 'x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture',
    files: 'x-apple.systempreferences:com.apple.preference.security?Privacy_FilesAndFolders',
    notifications: 'x-apple.systempreferences:com.apple.Notifications-Settings.extension',
  };
  const WIN_PRIVACY_PANES = {
    localNetwork: 'ms-settings:network',
    calendar: 'ms-settings:privacy-calendar',
    camera: 'ms-settings:privacy-webcam',
    microphone: 'ms-settings:privacy-microphone',
    files: 'ms-settings:privacy-broadfilesystemaccess',
    notifications: 'ms-settings:notifications',
  };
  function probeLocalNetworkPerm() {
    return new Promise(resolve => {
      if (process.platform !== 'darwin') return resolve('unsupported');
      let gw = '';
      try {
        const ifaces = os.networkInterfaces();
        for (const list of Object.values(ifaces)) {
          for (const it of list || []) {
            if (it.family === 'IPv4' && !it.internal && /^(192\.168\.|10\.|172\.(1[6-9]|2\d|3[01])\.)/.test(it.address)) {
              const p = it.address.split('.');
              gw = `${p[0]}.${p[1]}.${p[2]}.1`;
              break;
            }
          }
          if (gw) break;
        }
      } catch {}
      if (!gw) return resolve('system');
      const netMod = require('net');
      const sock = new netMod.Socket();
      let done = false;
      const fin = st => { if (done) return; done = true; try { sock.destroy(); } catch {} resolve(st); };
      sock.setTimeout(650);
      sock.once('connect', () => fin('granted'));
      sock.once('timeout', () => fin('granted'));
      sock.once('error', err => {
        const c = err?.code || '';
        if (c === 'EHOSTUNREACH' || c === 'ENETUNREACH' || c === 'EPERM' || c === 'EACCES') fin('denied');
        else fin('granted'); // ECONNREFUSED 说明内核已放行局域网通信，只是目标 80 端口未监听
      });
      try { sock.connect(80, gw); } catch { fin('system'); }
    });
  }
  function probeCalendarPerm() {
    return new Promise(resolve => {
      if (process.platform !== 'darwin') return resolve('unsupported');
      if (calCache?.data?.ok) return resolve('granted');
      execFile('/usr/bin/osascript', ['-l', 'JavaScript', '-e', "ObjC.import('EventKit'); String($.EKEventStore.authorizationStatusForEntityType(0));"], { timeout: 1500 }, (err, out) => {
        if (err) return resolve('system');
        const code = parseInt(String(out || '').trim(), 10);
        if (code === 3 || code === 4) resolve('granted');
        else if (code === 1 || code === 2) resolve('denied');
        else if (code === 0) resolve('not-determined');
        else resolve('system');
      });
    });
  }
  ipcMain.handle('sys:perms:status', async () => {
    if (process.platform === 'win32') {
      return {
        platform: process.platform,
        camera: 'system',
        microphone: 'system',
        screen: 'unsupported',
        touchId: 'unsupported',
        localNetwork: 'system',
        calendar: 'system',
        notifications: 'system',
        files: 'system',
      };
    }
    const media = k => {
      if (!ctx.isMac || !systemPreferences.getMediaAccessStatus) return 'unsupported';
      try { return systemPreferences.getMediaAccessStatus(k) || 'not-determined'; } catch { return 'unknown'; }
    };
    let touchId = 'unsupported';
    if (ctx.isMac && systemPreferences.canPromptTouchID) {
      try { touchId = systemPreferences.canPromptTouchID() ? 'available' : 'unavailable'; } catch { touchId = 'unavailable'; }
    }
    const [localNetwork, calendar] = await Promise.all([probeLocalNetworkPerm(), probeCalendarPerm()]);
    return {
      platform: process.platform,
      camera: media('camera'),
      microphone: media('microphone'),
      screen: media('screen'),
      touchId,
      localNetwork,
      calendar,
      notifications: ctx.isMac ? 'system' : 'unsupported',
      files: ctx.isMac ? 'system' : 'unsupported',
    };
  });
  ipcMain.handle('sys:perms:request', async (e, kind) => {
    if (process.platform === 'win32') {
      const uri = WIN_PRIVACY_PANES[kind];
      if (uri) {
        await shell.openExternal(uri).catch(() => {});
        return { ok: true, opened: true };
      }
      return { ok: false, unsupported: true };
    }
    if (!ctx.isMac) return { ok: false, unsupported: true };
    if (kind === 'camera' || kind === 'microphone') {
      const cur = systemPreferences.getMediaAccessStatus?.(kind);
      if (cur === 'not-determined' && systemPreferences.askForMediaAccess) {
        try {
          const granted = await systemPreferences.askForMediaAccess(kind);
          return { ok: true, status: granted ? 'granted' : 'denied' };
        } catch {}
      }
      await shell.openExternal(MAC_PRIVACY_PANES[kind]).catch(() => {});
      return { ok: true, opened: true, status: systemPreferences.getMediaAccessStatus?.(kind) || 'unknown' };
    }
    if (kind === 'touchId') {
      if (systemPreferences.canPromptTouchID?.()) {
        try {
          await systemPreferences.promptTouchID('验证 Panvo 的 Touch ID 系统认证');
          return { ok: true, status: 'verified' };
        } catch (err) {
          return { ok: false, canceled: /cancel/i.test(String(err?.message || '')) };
        }
      }
      return { ok: false, status: 'unavailable' };
    }
    const uri = MAC_PRIVACY_PANES[kind];
    if (uri) {
      await shell.openExternal(uri).catch(() => {});
      return { ok: true, opened: true };
    }
    return { ok: false };
  });
  ipcMain.handle('sys:open-data-dir', async () => {
    try { await shell.openPath(app.getPath('userData')); return { ok: true, path: app.getPath('userData') }; }
    catch (e) { return { ok: false, error: String(e?.message || e) }; }
  });
  ipcMain.handle('sys:clear-cache', async () => {
    try { await session.fromPartition(ctx.PARTITION).clearCache(); return { ok: true }; }
    catch (e) { return { ok: false, error: String(e?.message || e) }; }
  });
  async function dirSizeBytes(dir, maxDepth = 3) {
    let total = 0;
    try {
      const entries = await fs.promises.readdir(dir, { withFileTypes: true });
      const jobs = entries.map(async ent => {
        const full = path.join(dir, ent.name);
        try {
          if (ent.isFile()) return (await fs.promises.stat(full)).size;
          if (ent.isDirectory() && maxDepth > 0) return await dirSizeBytes(full, maxDepth - 1);
        } catch {}
        return 0;
      });
      const sizes = await Promise.all(jobs);
      for (const s of sizes) total += s;
    } catch {}
    return total;
  }
  ipcMain.handle('sys:site-data:list', async () => {
    const ses = session.fromPartition(ctx.PARTITION);
    const partDir = path.join(app.getPath('userData'), 'Partitions', 'main');
    const [cacheBytes, lsBytes, idbBytes, swBytes, cookies] = await Promise.all([
      dirSizeBytes(path.join(partDir, 'Cache'), 2),
      dirSizeBytes(path.join(partDir, 'Local Storage'), 2),
      dirSizeBytes(path.join(partDir, 'IndexedDB'), 2),
      dirSizeBytes(path.join(partDir, 'Service Worker'), 2),
      ses.cookies.get({}).catch(() => []),
    ]);
    const storageBytes = lsBytes + idbBytes + swBytes;
    const byHost = new Map();
    for (const c of cookies) {
      const raw = String(c.domain || '').replace(/^\./, '').toLowerCase();
      if (!raw) continue;
      const key = rootDomainOf('https://' + raw) || raw;
      if (!byHost.has(key)) byHost.set(key, { domain: key, cookies: 0, bytes: 0 });
      const g = byHost.get(key);
      g.cookies += 1;
      g.bytes += (c.name?.length || 0) + (c.value?.length || 0) + 64;
    }
    const sites = [...byHost.values()].sort((a, b) => b.bytes - a.bytes || b.cookies - a.cookies).slice(0, 80);
    return { totalCookies: cookies.length, cacheBytes, storageBytes, sites };
  });
  ipcMain.handle('sys:site-data:clear', async (e, opts = {}) => {
    const ses = session.fromPartition(ctx.PARTITION);
    try {
      if (opts.domain) {
        const dom = String(opts.domain).toLowerCase();
        const cookies = await ses.cookies.get({}).catch(() => []);
        for (const c of cookies) {
          const cd = String(c.domain || '').replace(/^\./, '').toLowerCase();
          if (cd === dom || cd.endsWith('.' + dom)) {
            const scheme = c.secure ? 'https' : 'http';
            await ses.cookies.remove(`${scheme}://${cd}${c.path || '/'}`, c.name).catch(() => {});
          }
        }
        await ses.clearStorageData({ origin: 'https://' + dom }).catch(() => {});
        await ses.clearStorageData({ origin: 'http://' + dom }).catch(() => {});
        return { ok: true };
      }
      if (opts.cache) await ses.clearCache().catch(() => {});
      const storages = [];
      if (opts.cookies) storages.push('cookies');
      if (opts.storage) storages.push('localstorage', 'indexdb', 'websql', 'serviceworkers', 'cachestorage');
      if (storages.length) await ses.clearStorageData({ storages }).catch(() => {});
      if (opts.history) { ctx.store.history = []; ctx.saveStore(); }
      return { ok: true };
    } catch (err) {
      return { ok: false, error: String(err?.message || err) };
    }
  });
  ipcMain.handle('sys:pick-download-dir', async () => {
    const r = await dialog.showOpenDialog(ctx.win, { title: '选择默认下载保存目录', properties: ['openDirectory', 'createDirectory'] });
    if (r.canceled || !r.filePaths[0]) return { ok: false, canceled: true };
    ctx.store.settings.downloadDir = r.filePaths[0];
    ctx.saveStore();
    return { ok: true, dir: r.filePaths[0] };
  });
  ipcMain.handle('sys:open-download-dir', async () => {
    const dir = (ctx.store.settings.downloadDir && fs.existsSync(ctx.store.settings.downloadDir)) ? ctx.store.settings.downloadDir : app.getPath('downloads');
    await shell.openPath(dir).catch(() => {});
    return { ok: true, dir };
  });
  ipcMain.handle('sys:default-download-dir', () => app.getPath('downloads'));
  ipcMain.handle('pwd:list', (e) => { ctx.assertMainSender(e); return ctx.publicPwdMetaList(); });
  ipcMain.handle('pwd:reveal', async (e, id) => {
    ctx.assertMainSender(e);
    const hit = (ctx.store?.passwords || []).find(x => x && x.id === id);
    if (!hit) return { ok: false, error: '未找到该密码记录' };
    if (ctx.isMac && systemPreferences?.canPromptTouchID?.()) {
      try {
        await systemPreferences.promptTouchID('查看或复制已保存的网站密码');
      } catch {
        return { ok: false, canceled: true };
      }
    }
    return { ok: true, password: ctx.decPwd(hit) };
  });
  ipcMain.handle('pwd:info', (e) => { ctx.assertMainSender(e); return { safeStorage: safeStorage.isEncryptionAvailable(), isMac: ctx.isMac }; });
  ipcMain.handle('pwd:save', (e, item) => { ctx.assertMainSender(e); return ctx.upsertPassword(item || {}); });
  ipcMain.handle('pwd:keychain-find', async (e, host) => { ctx.assertMainSender(e); return ctx.findInMacKeychain(host); });
  ipcMain.handle('pwd:delete', (e, id) => {
    ctx.assertMainSender(e);
    const target = (ctx.store.passwords || []).find(x => x.id === id);
    if (target && target.keychain) ctx.deleteMacKeychain(target.host, target.username);
    ctx.store.passwords = (ctx.store.passwords || []).filter(x => x.id !== id);
    ctx.saveStore();
    return { ok: true, list: ctx.publicPwdMetaList() };
  });
  ipcMain.handle('sys:default-browser:status', () => ({
    isDefault: app.isDefaultProtocolClient('http') || app.isDefaultProtocolClient('https'),
  }));
  ipcMain.handle('sys:default-browser:set', async () => {
    try {
      const a = app.setAsDefaultProtocolClient('http');
      const b = app.setAsDefaultProtocolClient('https');
      const isDefault = app.isDefaultProtocolClient('http') || app.isDefaultProtocolClient('https');
      if (process.platform === 'win32' && !isDefault) {
        await shell.openExternal('ms-settings:defaultapps').catch(() => {});
        return { ok: true, openedSettings: true, isDefault: false };
      }
      return { ok: a || b, isDefault };
    } catch (err) {
      return { ok: false, error: String(err?.message || err) };
    }
  });
  ipcMain.handle('sys:drain-external-urls', () => {
    ctx.rendererExternalUrlReady = true;
    const list = ctx.pendingExternalUrls.slice();
    ctx.pendingExternalUrls = [];
    return list;
  });
  ipcMain.handle('site:pref:delete', (e, siteKey) => {
    if (siteKey && ctx.store?.sitePrefs?.[siteKey]) {
      delete ctx.store.sitePrefs[siteKey];
      ctx.saveStore();
    }
    return ctx.store.sitePrefs || {};
  });
  ipcMain.handle('site:pref:clear-all', () => {
    ctx.store.sitePrefs = {};
    ctx.saveStore();
    return {};
  });
  // Bookmark HTML helpers imported from ./main/bookmarks-io
  ipcMain.handle('bookmarks:import-html', async () => {
    try {
      const r = await dialog.showOpenDialog(ctx.win, {
        title: '导入 HTML 书签',
        properties: ['openFile'],
        filters: [{ name: 'HTML 书签文件', extensions: ['html', 'htm'] }],
      });
      if (r.canceled || !r.filePaths?.length) return { ok: false, canceled: true };
      const fp = r.filePaths[0];
      const html = fs.readFileSync(fp, 'utf8');
      const parsed = parseNetscapeBookmarksHtml(html);
      return { ok: true, items: parsed.items, folders: parsed.folders, fileName: path.basename(fp) };
    } catch (err) {
      return { ok: false, error: err.message };
    }
  });
  ipcMain.handle('bookmarks:export-html', async (e, payload) => {
    try {
      const d = new Date();
      const stamp = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;
      const r = await dialog.showSaveDialog(ctx.win, {
        title: '导出为 HTML 书签',
        defaultPath: `Panvo-Bookmarks-${stamp}.html`,
        filters: [{ name: 'HTML 书签文件', extensions: ['html'] }],
      });
      if (r.canceled || !r.filePath) return { ok: false, canceled: true };
      const nowSec = Math.floor(Date.now() / 1000);
      const groups = Array.isArray(payload?.groups) ? payload.groups : [];
      let count = 0;
      const lines = [
        '<!DOCTYPE NETSCAPE-Bookmark-file-1>',
        '<!-- This is an automatically generated file by Panvo. -->',
        '<META HTTP-EQUIV="Content-Type" CONTENT="text/html; charset=UTF-8">',
        '<TITLE>Panvo Bookmarks</TITLE>',
        '<H1>Panvo 书签</H1>',
        '<DL><p>',
      ];
      for (const g of groups) {
        const list = Array.isArray(g.items) ? g.items : [];
        if (!list.length) continue;
        lines.push(`    <DT><H3 ADD_DATE="${nowSec}" LAST_MODIFIED="${nowSec}">${escapeHtmlAttr(g.name || '其他')}</H3>`);
        lines.push('    <DL><p>');
        for (const it of list) {
          if (!it || !it.url) continue;
          count++;
          lines.push(`        <DT><A HREF="${escapeHtmlAttr(it.url)}" ADD_DATE="${nowSec}">${escapeHtmlAttr(it.title || it.url)}</A>`);
        }
        lines.push('    </DL><p>');
      }
      lines.push('</DL><p>');
      fs.writeFileSync(r.filePath, lines.join('\n') + '\n', 'utf8');
      return { ok: true, filePath: r.filePath, count };
    } catch (err) {
      return { ok: false, error: err.message };
    }
  });
  ipcMain.handle('theme:get', () => ({ mode: nativeTheme.themeSource, dark: nativeTheme.shouldUseDarkColors }));


  ipcMain.handle('store:get', (e) => { ctx.assertMainSender(e); return { ...ctx.store, passwords: [] }; });

  const STORE_SET_WHITELIST = new Set([
    'bookmarks', 'dockPins', 'trash', 'widgets', 'todos', 'gridLayout',
    'desktopFolders', 'workspaceGroups', 'searchHistory', 'profiles',
    'history', 'lastSessionWindows', 'notifySites',
  ]);
  ipcMain.handle('store:set', (e, patch) => {
    ctx.assertMainSender(e);
    const prevGext = { ...ctx.DEFAULT_SITE_PREF.extensions, ...(ctx.store?.settings?.globalExtDefaults || {}) };
    const prevSettings = ctx.store.settings || {};
    if (patch && typeof patch === 'object') {
      const { settings: patchSettings, ...restPatch } = patch;
      for (const [k, v] of Object.entries(restPatch)) {
        if (STORE_SET_WHITELIST.has(k)) ctx.store[k] = v;
      }
      if (patchSettings && typeof patchSettings === 'object') {
        const { mcp: _ignoreMcp, ...safeSettings } = patchSettings;
        ctx.store.settings = Object.assign({}, prevSettings, safeSettings);
        if (!('storeFeedUrl' in safeSettings) && prevSettings.storeFeedUrl) {
          ctx.store.settings.storeFeedUrl = prevSettings.storeFeedUrl;
        }
        if (prevSettings.mcp) ctx.store.settings.mcp = prevSettings.mcp;
      }
    }
    const nextGext = { ...ctx.DEFAULT_SITE_PREF.extensions, ...(ctx.store?.settings?.globalExtDefaults || {}) };
    const changedExtKeys = Object.keys(nextGext).filter(k => !!prevGext[k] !== !!nextGext[k]);
    if (changedExtKeys.length) {
      for (const p of Object.values(ctx.store.sitePrefs || {})) {
        if (p && p.extensions) {
          for (const k of changedExtKeys) delete p.extensions[k];
        }
      }
    }
    ctx.saveStore();
    if (patch && patch.settings && patch.settings.theme) ctx.applyNativeTheme();
    if (patch && patch.settings && ('smartProxy' in patch.settings || 'customProxy' in patch.settings)) ctx.applyProxyRules();
    if (patch && patch.settings && 'shortcuts' in patch.settings) ctx.buildMenu();
    if (patch && patch.settings && ('fontSize' in patch.settings || 'fontFamily' in patch.settings)) ctx.broadcastWebTypography();
    if (patch && patch.settings && 'language' in patch.settings) { ctx.applyWebLanguage(); ctx.buildMenu(); }
    if (patch && ((patch.settings && 'notifications' in patch.settings) || 'notifySites' in patch)) ctx.broadcastBadges(true);
    if (changedExtKeys.length) {
      for (const t of ctx.wins.values()) ctx.applySiteExtensions(t);
      ctx.sendState();
    }
    return { ...ctx.store, passwords: [] };
  });
  ipcMain.handle('proxy:status', () => ctx.applyProxyRules());
  ipcMain.handle('proxy:refresh', () => ctx.applyProxyRules());
  let _catalogCache = null;
  function mergedStoreCatalog() {
    const basePath = path.join(SRC_DIR, 'store.json');
    const remotePath = path.join(app.getPath('userData'), 'store-remote.json');
    let baseMtime = 0, remoteMtime = 0;
    try { baseMtime = fs.statSync(basePath).mtimeMs; } catch {}
    try { remoteMtime = fs.statSync(remotePath).mtimeMs; } catch {}
    const custom = Array.isArray(ctx.store?.customSites) ? ctx.store.customSites : [];
    if (!_catalogCache || _catalogCache.baseMtime !== baseMtime || _catalogCache.remoteMtime !== remoteMtime || _catalogCache.customRef !== custom || _catalogCache.customLen !== custom.length) {
      let base = [];
      try { base = JSON.parse(fs.readFileSync(basePath, 'utf8')).sites || []; } catch {}
      let remote = [];
      try {
        if (remoteMtime) {
          const parsed = JSON.parse(fs.readFileSync(remotePath, 'utf8'));
          remote = Array.isArray(parsed) ? parsed : (parsed.sites || []);
        }
      } catch {}
      const map = new Map();
      const norm = u => String(u || '').trim().replace(/\/+$/, '').toLowerCase();
      const put = (s, tag) => {
        if (!s || !s.url || !s.name) return;
        const k = norm(s.url);
        if (!k) return;
        map.set(k, {
          name: String(s.name).trim(),
          url: String(s.url).trim(),
          categoryName: String(s.categoryName || s.category || '其他').trim(),
          description: String(s.description || '').trim(),
          vpn: !!s.vpn,
          custom: tag === 'custom',
        });
      };
      base.forEach(s => put(s, 'base'));
      remote.forEach(s => put(s, 'remote'));
      custom.forEach(s => put(s, 'custom'));
      _catalogCache = {
        baseMtime,
        remoteMtime,
        customRef: custom,
        customLen: custom.length,
        sites: [...map.values()],
        remoteCount: remote.length,
      };
    }
    return {
      sites: _catalogCache.sites,
      health: ctx.store?.siteHealth || {},
      customCount: custom.length,
      remoteCount: _catalogCache.remoteCount,
      feedUrl: ctx.store?.settings?.storeFeedUrl || '',
      hideDeadSites: !!ctx.store?.settings?.hideDeadSites,
    };
  }
  async function probeUrlHealth(rawUrl) {
    const t0 = Date.now();
    const PROBE_HEADERS = {
      'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/136.0.0.0 Safari/537.36',
      'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
      'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.8',
    };
    const tryFetch = async (method, timeoutMs) => {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), timeoutMs);
      try {
        const res = await net.fetch(rawUrl, { method, redirect: 'follow', headers: PROBE_HEADERS, signal: ctrl.signal });
        clearTimeout(timer);
        const srv = (res.headers.get('server') || '').toLowerCase();
        const hasWaf = /safeline|cloudflare|aliyun|waf|tengine/i.test(srv)
          || !!res.headers.get('cf-mitigated')
          || !!res.headers.get('x-safeline-status')
          || [...res.headers.keys()].some(k => /safeline/i.test(k));
        return { code: res.status, hasWaf };
      } catch {
        clearTimeout(timer);
        return { code: 0, hasWaf: false };
      }
    };
    let r = await tryFetch('HEAD', 4500);
    if (!r.code || r.code === 405 || r.code === 400 || r.code === 403 || r.code === 468 || r.code === 501) {
      const g = await tryFetch('GET', 5500);
      if (g.code) r = g;
    }
    const ms = Date.now() - t0;
    const code = r.code;
    const wafAliveCodes = new Set([401, 403, 405, 406, 407, 418, 429, 468]);
    const ok = code > 0 && (code < 400 || wafAliveCodes.has(code) || (r.hasWaf && code !== 404 && code !== 410));
    return { status: ok ? 'ok' : 'dead', code, ms, at: Date.now() };
  }
  let healthChecking = false;
  ipcMain.handle('store-data', () => mergedStoreCatalog());
  ipcMain.handle('store:check-health', async (e, urls) => {
    if (healthChecking) return { ok: false, error: '正在检测中，请稍候' };
    const list = [...new Set((Array.isArray(urls) ? urls : []).filter(Boolean))];
    if (!list.length) return { ok: true, checked: 0, health: ctx.store.siteHealth || {} };
    healthChecking = true;
    ctx.store.siteHealth = ctx.store.siteHealth || {};
    let idx = 0, done = 0;
    const total = list.length;
    const worker = async () => {
      while (idx < total) {
        const u = list[idx++];
        const res = await probeUrlHealth(u);
        ctx.store.siteHealth[u] = res;
        done++;
        if (ctx.win && !ctx.win.isDestroyed()) {
          ctx.win.webContents.send('store:health-progress', { done, total, url: u, result: res });
        }
      }
    };
    try {
      await Promise.all(Array.from({ length: Math.min(16, total) }, worker));
      ctx.saveStore();
      return { ok: true, checked: done, health: ctx.store.siteHealth };
    } finally {
      healthChecking = false;
    }
  });
  ipcMain.handle('store:clear-health', () => {
    ctx.store.siteHealth = {};
    ctx.saveStore();
    return { ok: true };
  });
  ipcMain.handle('store:add-site', (e, site) => {
    const name = String(site?.name || '').trim();
    let url = String(site?.url || '').trim();
    if (!name || !url) return { ok: false, error: '请填写网站名称和网址' };
    if (!/^https?:\/\//i.test(url)) url = 'https://' + url;
    try { new URL(url); } catch { return { ok: false, error: '网址格式不正确' }; }
    const entry = {
      name,
      url,
      categoryName: String(site?.categoryName || '其他').trim() || '其他',
      description: String(site?.description || '').trim(),
      vpn: !!site?.vpn,
    };
    ctx.store.customSites = (ctx.store.customSites || []).filter(s => s.url !== url);
    ctx.store.customSites.unshift(entry);
    ctx.saveStore();
    return { ok: true, catalog: mergedStoreCatalog() };
  });
  ipcMain.handle('store:remove-site', (e, url) => {
    ctx.store.customSites = (ctx.store.customSites || []).filter(s => s.url !== url);
    ctx.saveStore();
    return { ok: true, catalog: mergedStoreCatalog() };
  });
  function parseWebStackYaml(txt) {
    const out = [];
    let curCat = '推荐', curItem = null;
    const flush = () => {
      if (curItem && curItem.name && curItem.url) {
        let u = curItem.url.trim();
        if (/^https?:\/\//i.test(u)) {
          out.push({ name: curItem.name.trim(), url: u, categoryName: curCat || '推荐', description: (curItem.description || '').trim(), vpn: false });
        }
      }
      curItem = null;
    };
    const cleanVal = s => String(s || '').trim().replace(/^["']|["']$/g, '').trim();
    for (const rawLine of String(txt || '').split(/\r?\n/)) {
      const line = rawLine.replace(/\t/g, '  ');
      const mTax = line.match(/^\s*-?\s*(?:taxonomy|term)\s*:\s*(.+)$/);
      if (mTax) { flush(); curCat = cleanVal(mTax[1]) || '推荐'; continue; }
      const mTitle = line.match(/^\s*-\s*title\s*:\s*(.+)$/);
      if (mTitle) { flush(); curItem = { name: cleanVal(mTitle[1]), url: '', description: '' }; continue; }
      if (!curItem) continue;
      const mUrl = line.match(/^\s*url\s*:\s*(.+)$/);
      if (mUrl) { curItem.url = cleanVal(mUrl[1]); continue; }
      const mDesc = line.match(/^\s*description\s*:\s*(.+)$/);
      if (mDesc) { curItem.description = cleanVal(mDesc[1]); continue; }
    }
    flush();
    return out;
  }
  function parseRemoteCatalogText(text) {
    const trimmed = String(text || '').trim();
    if (!trimmed) return [];
    if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
      try {
        const parsed = JSON.parse(trimmed);
        const out = [];
        const walk = (node, cat) => {
          if (!node) return;
          if (Array.isArray(node)) { node.forEach(x => walk(x, cat)); return; }
          if (typeof node !== 'object') return;
          const nextCat = (typeof node.categoryName === 'string' && node.categoryName)
            || (typeof node.category === 'string' && node.category)
            || (typeof node.taxonomy === 'string' && node.taxonomy)
            || ((node.nav || node.children || node.links || node.items || node.sites) && (node.title || node.name))
            || cat;
          if (node.url && (node.name || node.title)) {
            let u = String(node.url).trim();
            if (!/^https?:\/\//i.test(u) && /^[\w.-]+\.[a-z]{2,}/i.test(u)) u = 'https://' + u;
            if (/^https?:\/\//i.test(u)) {
              out.push({
                name: String(node.name || node.title).trim(),
                url: u,
                categoryName: String(nextCat || '其他').trim(),
                description: String(node.description || node.desc || '').trim(),
                vpn: !!node.vpn,
              });
            }
          }
          for (const k of ['sites', 'nav', 'children', 'links', 'items', 'list', 'categories', 'data']) {
            if (Array.isArray(node[k])) walk(node[k], nextCat);
          }
        };
        walk(parsed, '精选');
        if (out.length) return out;
      } catch {}
    }
    return parseWebStackYaml(trimmed);
  }
  ipcMain.handle('store:sync-remote', async (e, feedUrl) => {
    const raw = String(feedUrl || '').trim();
    ctx.store.settings.storeFeedUrl = raw;
    ctx.saveStore();
    if (!raw) {
      try { fs.unlinkSync(path.join(app.getPath('userData'), 'store-remote.json')); } catch {}
      return { ok: true, added: 0, catalog: mergedStoreCatalog(), msg: '已清空远程源，恢复内置目录' };
    }
    if (!/^https?:\/\//i.test(raw)) return { ok: false, error: '订阅源必须以 http:// 或 https:// 开头' };
    let buf = await fetchBuf(raw, 10000);
    if (!buf && /raw\.githubusercontent\.com\/[^/]+\/[^/]+\/main\//.test(raw)) {
      buf = await fetchBuf(raw.replace('/main/', '/master/'), 10000);
    }
    if (!buf) return { ok: false, error: '无法拉取远程目录，请检查网络或代理设置' };
    const arr = parseRemoteCatalogText(buf.toString('utf8'));
    if (!arr.length) return { ok: false, error: '未从远程目录解析到有效网站（支持 JSON 与 WebStack YAML）' };
    fs.writeFileSync(path.join(app.getPath('userData'), 'store-remote.json'), JSON.stringify({ updatedAt: Date.now(), sites: arr }, null, 1));
    return { ok: true, added: arr.length, catalog: mergedStoreCatalog(), msg: `已同步上游目录 ${arr.length} 个网站` };
  });
  ipcMain.handle('store:export-json', async () => {
    const r = await dialog.showSaveDialog(ctx.win, {
      title: '导出网页商店目录 JSON',
      defaultPath: 'panvo-webstore.json',
      filters: [{ name: 'JSON', extensions: ['json'] }],
    });
    if (r.canceled || !r.filePath) return { ok: false, canceled: true };
    const cat = mergedStoreCatalog();
    fs.writeFileSync(r.filePath, JSON.stringify({ exportedAt: Date.now(), sites: cat.sites }, null, 2));
    return { ok: true, count: cat.sites.length };
  });
  ipcMain.handle('store:import-json', async () => {
    const r = await dialog.showOpenDialog(ctx.win, {
      title: '导入网站目录 JSON',
      properties: ['openFile'],
      filters: [{ name: 'JSON', extensions: ['json'] }],
    });
    if (r.canceled || !r.filePaths?.[0]) return { ok: false, canceled: true };
    try {
      const parsed = JSON.parse(fs.readFileSync(r.filePaths[0], 'utf8'));
      const arr = (Array.isArray(parsed) ? parsed : (parsed.sites || [])).filter(s => s && s.name && s.url);
      if (!arr.length) return { ok: false, error: '文件中没有有效网站条目' };
      const cur = new Map((ctx.store.customSites || []).map(s => [s.url, s]));
      arr.forEach(s => {
        let u = String(s.url).trim();
        if (!/^https?:\/\//i.test(u)) u = 'https://' + u;
        cur.set(u, { name: String(s.name).trim(), url: u, categoryName: String(s.categoryName || s.category || '其他').trim(), description: String(s.description || '').trim(), vpn: !!s.vpn });
      });
      ctx.store.customSites = [...cur.values()];
      ctx.saveStore();
      return { ok: true, count: arr.length, catalog: mergedStoreCatalog() };
    } catch (err) {
      return { ok: false, error: '解析 JSON 失败：' + err.message };
    }
  });
  ipcMain.handle('win:create', (e, url, siteKeyHint, opts) => ctx.createWin(url, siteKeyHint, undefined, !!opts?.incognito, opts?.profileId || '', opts?.initialBounds ? { initialBounds: opts.initialBounds } : undefined));
  ipcMain.on('net:preconnect', (e, url) => {
    if (ctx.store?.settings?.perfPreconnect === false || !url) return;
    try { ctx.preconnectForUrl(session.fromPartition(ctx.PARTITION), url); } catch {}
  });
  ipcMain.handle('profile:clear', async (e, id) => {
    ctx.assertMainSender(e);
    const cleanId = String(id || '').replace(/[^a-zA-Z0-9_-]/g, '');
    if (!cleanId) return { ok: false };
    try {
      // Keep legacy persist:cayo_prof_* partition prefix for backward compatibility
      await session.fromPartition('persist:cayo_prof_' + cleanId).clearStorageData();
      return { ok: true };
    } catch (err) { return { ok: false, error: err?.message || '清理失败' }; }
  });
  ipcMain.handle('mcp:status', (e) => { ctx.assertMainSender(e); return ctx.mcpManager ? ctx.mcpManager.getStatus() : { enabled: false, running: false, aiWindows: [], pendingTakeovers: [], pendingApprovals: [], clients: [] }; });
  ipcMain.handle('mcp:update', (e, patch) => { ctx.assertMainSender(e); return ctx.mcpManager ? ctx.mcpManager.updateConfig(patch) : { enabled: false, running: false }; });
  ipcMain.handle('mcp:regen-token', (e) => { ctx.assertMainSender(e); return ctx.mcpManager ? ctx.mcpManager.regenerateToken() : { enabled: false, running: false }; });
  ipcMain.handle('mcp:clear-data', (e, partition) => { ctx.assertMainSender(e); return ctx.mcpManager ? ctx.mcpManager.clearAiContainerData(partition) : { ok: false }; });
  ipcMain.handle('mcp:takeover-done', (e, id, note, status) => { ctx.assertMainSender(e); return ctx.mcpManager ? ctx.mcpManager.resolveTakeover(id, note, status) : { ok: false }; });
  ipcMain.handle('mcp:add-client', (e, payload) => { ctx.assertMainSender(e); return ctx.mcpManager ? ctx.mcpManager.addClient(payload) : { ok: false }; });
  ipcMain.handle('mcp:update-client', (e, id, patch) => { ctx.assertMainSender(e); return ctx.mcpManager ? ctx.mcpManager.updateClient(id, patch) : { ok: false }; });
  ipcMain.handle('mcp:delete-client', (e, id) => { ctx.assertMainSender(e); return ctx.mcpManager ? ctx.mcpManager.deleteClient(id) : { ok: false }; });
  ipcMain.handle('mcp:release-owner', (e, winId) => { ctx.assertMainSender(e); return ctx.mcpManager ? ctx.mcpManager.releaseWindowOwnership(winId) : { ok: false }; });
  ipcMain.handle('mcp:approval-resolve', (e, id, decision, opts) => { ctx.assertMainSender(e); return ctx.mcpManager ? ctx.mcpManager.resolveApproval(id, decision, opts) : { ok: false }; });
  ipcMain.handle('mcp:audit-logs', (e, filter) => { ctx.assertMainSender(e); return ctx.mcpManager ? ctx.mcpManager.getAuditLogs(filter) : []; });
  ipcMain.handle('mcp:pick-download-dir', async (e) => {
    ctx.assertMainSender(e);
    if (!ctx.mcpManager) return { ok: false };
    const r = await dialog.showOpenDialog(ctx.win, { title: '选择 AI 下载保存目录', properties: ['openDirectory', 'createDirectory'] });
    if (r.canceled || !r.filePaths?.[0]) return { ok: false, canceled: true };
    const dir = r.filePaths[0];
    ctx.mcpManager.updateConfig({ aiDownloadDir: dir });
    return { ok: true, dir };
  });
  ipcMain.handle('mcp:focus-win', (e, winId) => {
    if (ctx.win && !ctx.win.isDestroyed()) ctx.win.webContents.send('mcp-event', { type: 'ai-window-focus', winId: Number(winId) });
    return { ok: true };
  });
  ipcMain.handle('mcp:close-win', (e, winId) => {
    const id = Number(winId);
    const t = ctx.wins.get(id);
    if (t && t.aiManaged) {
      ctx.closeWin(id);
      if (ctx.win && !ctx.win.isDestroyed()) ctx.win.webContents.send('mcp-event', { type: 'ai-window-closed', winId: id });
      return { ok: true };
    }
    return { ok: false };
  });
  ipcMain.handle('mcp:set-mode', (e, winId, mode, bounds) => {
    if (!ctx.mcpManager) return { ok: false };
    try { return ctx.mcpManager.setAiWindowMode(winId, mode, true, bounds || null); } catch (err) { return { ok: false, error: String(err?.message || err) }; }
  });
  ipcMain.on('win:close', (e, id) => ctx.closeWin(id));
  ipcMain.handle('win:hide-now', (e, ids, detach = false) => {
    const list = Array.isArray(ids) ? ids : [ids];
    for (const id of list) {
      const t = ctx.wins.get(id);
      if (t && t.view && !t._closed) {
        try {
          if (detach) t._closing = true;
          t.view.setVisible(false);
          t.visible = false;
          if (detach && ctx.win && !ctx.win.isDestroyed()) {
            try { ctx.win.contentView.removeChildView(t.view); } catch {}
          }
          if ((detach || !t.aiManaged) && t.view.webContents && !t.view.webContents.isDestroyed()) {
            t.view.webContents.setBackgroundThrottling(true);
          }
        } catch {}
      }
    }
    return true;
  });
  ipcMain.on('win:focus', (e, id) => {
    const t = ctx.wins.get(id);
    if (t && (t._closed || t._closing)) return;
    ctx.focusedId = id;
    if (t) {
      t.lastActiveAt = Date.now();
      if (t.sleeping && t.sleepingUrl && t.view && !t.view.webContents.isDestroyed()) {
        const wakeUrl = t.sleepingUrl;
        t.sleeping = false;
        t.sleepingUrl = '';
        t.view.webContents.loadURL(wakeUrl).catch(() => {});
      }
      if (t.view && !t.view.webContents.isDestroyed()) {
        try { t.view.webContents.setBackgroundThrottling(false); } catch {}
      }
      if (ctx.chromeExts && !t.incognito && !String(t.url || '').startsWith('chrome-extension://') && t.view && !t.view.webContents.isDestroyed()) {
        try { ctx.chromeExts.selectTab(t.view.webContents); } catch {}
      }
      t.view?.webContents?.focus();
      if (t.notifyCount) { t.notifyCount = 0; ctx.recomputeSiteBadge(t.siteKey); }
    }
    ctx.sendState();
  });
  ipcMain.handle('badges:get', () => ctx.getBadgesPayload());
  ipcMain.handle('badges:toggle-bg', (e, url, title) => {
    const sk = ctx.siteKeyOf(url);
    if (!sk) return { ok: false };
    ctx.store.badgeBgSites = ctx.store.badgeBgSites || {};
    let enabled = false;
    if (ctx.store.badgeBgSites[sk]) {
      delete ctx.store.badgeBgSites[sk];
      ctx.stopBgMonitor(sk);
    } else {
      ctx.store.badgeBgSites[sk] = { url, title: title || sk, addedAt: Date.now() };
      enabled = true;
      ctx.syncBgMonitors();
    }
    ctx.saveStore();
    ctx.recomputeSiteBadge(sk);
    ctx.broadcastBadges(true);
    return { ok: true, enabled, siteKey: sk, ...ctx.getBadgesPayload() };
  });
  ipcMain.handle('notify:set-site', (e, siteKey, patch) => {
    const sk = String(siteKey || '').trim() || ctx.siteKeyOf(patch?.url || '');
    if (!sk) return { ok: false };
    ctx.store.notifySites = ctx.store.notifySites || {};
    const prev = ctx.store.notifySites[sk] || { url: patch?.url || ('https://' + sk), title: patch?.title || sk, enabled: true, style: 'inherit', sound: 'inherit', badge: 'inherit', preview: 'inherit' };
    const next = Object.assign({}, prev, patch || {}, { updatedAt: Date.now() });
    if ('bgMonitor' in next) {
      const wantBg = !!next.bgMonitor;
      delete next.bgMonitor;
      ctx.store.badgeBgSites = ctx.store.badgeBgSites || {};
      if (wantBg) ctx.store.badgeBgSites[sk] = { url: next.url || ('https://' + sk), title: next.title || sk, addedAt: Date.now() };
      else { delete ctx.store.badgeBgSites[sk]; ctx.stopBgMonitor(sk); }
      ctx.syncBgMonitors();
    }
    ctx.store.notifySites[sk] = next;
    ctx.saveStore();
    ctx.recomputeSiteBadge(sk);
    ctx.broadcastBadges(true);
    return { ok: true, siteKey: sk, site: next, ...ctx.getBadgesPayload() };
  });
  ipcMain.handle('notify:remove-site', (e, siteKey) => {
    const sk = String(siteKey || '').trim();
    if (!sk) return { ok: false };
    if (ctx.store?.notifySites?.[sk]) delete ctx.store.notifySites[sk];
    if (ctx.store?.badgeBgSites?.[sk]) { delete ctx.store.badgeBgSites[sk]; ctx.stopBgMonitor(sk); }
    ctx.saveStore();
    ctx.recomputeSiteBadge(sk);
    ctx.broadcastBadges(true);
    return { ok: true, siteKey: sk, ...ctx.getBadgesPayload() };
  });
  ipcMain.handle('notify:test', (e, opts) => {
    const o = opts && typeof opts === 'object' ? opts : {};
    const sk = o.siteKey || ctx.siteKeyOf(o.url || '') || '';
    return ctx.dispatchSiteNotification({
      siteKey: sk,
      url: o.url || '',
      siteTitle: o.siteTitle || 'Panvo',
      title: o.title || (sk ? (ctx.resolveSiteMeta(sk, o.url, o.siteTitle).title + ' · 测试通知') : 'Panvo · 测试通知'),
      body: o.body || '这是一条实时通知测试消息，点击可直接跳转到对应网站窗口。',
      bypassCooldown: true,
      source: 'test',
    });
  });
  ipcMain.handle('notify:clear-badge', (e, siteKey) => {
    const sk = String(siteKey || '').trim();
    if (!sk) return { ok: false };
    ctx.siteBadges.delete(sk);
    if (ctx.store?.siteBadges?.[sk]) delete ctx.store.siteBadges[sk];
    for (const t of ctx.wins.values()) { if (t.siteKey === sk) { t.notifyCount = 0; t.badgeCount = 0; t.badgeDot = false; t.appBadge = 0; } }
    const bg = ctx.bgMonitors.get(sk); if (bg) { bg.notifyCount = 0; bg.badgeCount = 0; bg.badgeDot = false; bg.appBadge = 0; }
    ctx.prevKnownBadgeCount.set(sk, 0);
    ctx.saveStore();
    ctx.broadcastBadges(true);
    return { ok: true, ...ctx.getBadgesPayload() };
  });

  ipcMain.on('win:pre-adapt', (e, id, b, opts = {}) => {
    if (ctx.htmlFsId && !ctx.wins.has(ctx.htmlFsId)) ctx.htmlFsId = null;
    if (ctx.htmlFsId || !b) return;
    const t = ctx.wins.get(id);
    if (!t || t._closed || t._closing || !t.view || !t.view.webContents || t.view.webContents.isDestroyed()) return;
    const nb = { x: Math.round(b.x), y: Math.round(b.y), width: Math.max(0, Math.round(b.width)), height: Math.max(0, Math.round(b.height)) };
    if (nb.width < 120 || nb.height < 80) return;
    const ob = t.bounds;
    if (t.aiManaged) {
      clearTimeout(t._aiZoomFallbackTimer);
      clearTimeout(t._aiPipZoomTimer);
      clearTimeout(t.autoModeTimer);
      clearTimeout(t.fitTimer);
      try { t.view.webContents.setBackgroundThrottling(false); } catch {}
      const widthChanged = !ob || ob.width !== nb.width;
      if (!t.aiPip && widthChanged) ctx.applyInstantFit(t, nb.width);
      if (!ob || ob.x !== nb.x || ob.y !== nb.y || ob.width !== nb.width || ob.height !== nb.height) {
        t.view.setBounds(nb);
        t.bounds = nb;
      }
      if (t.aiPip) {
        const pipZ = ctx.calcAiPipZoom(t, nb.width);
        t.zoom = pipZ;
        t.effectiveZoom = pipZ;
        try {
          if (Math.abs((t.view.webContents.getZoomFactor() || 1) - pipZ) >= 0.01) {
            t.view.webContents.setZoomFactor(pipZ);
          }
        } catch {}
        t.fitTimer = setTimeout(() => ctx.applyAutoFit(t), opts.immediate ? 60 : 140);
      } else {
        const baseZ = Math.min(2.5, Math.max(0.5, Number(t.aiNormalZoom) || 1));
        if ((t.view.webContents.getZoomFactor() || 1) < 0.5) {
          const z = (t.effectiveZoom && t.effectiveZoom >= 0.58) ? t.effectiveZoom : baseZ;
          t.zoom = baseZ;
          t.effectiveZoom = z;
          try { t.view.webContents.setZoomFactor(z); } catch {}
        }
        t.fitTimer = setTimeout(() => ctx.applyAutoFit(t), opts.immediate ? 60 : 140);
      }
      t.preAdaptedW = nb.width;
      t.preAdaptedAt = Date.now();
      ctx.sendState();
      return;
    }
    const widthChanged = !ob || ob.width !== nb.width;
    const pref = ctx.getSitePref(t.siteKey);
    if (widthChanged) ctx.applyInstantFit(t, nb.width);
    if (!ob || ob.x !== nb.x || ob.y !== nb.y || ob.width !== nb.width || ob.height !== nb.height) {
      t.view.setBounds(nb);
      t.bounds = nb;
    }
    let reloaded = false;
    if (pref.browseMode === 'auto' && opts.allowReload !== false) {
      clearTimeout(t.autoModeTimer);
      reloaded = !!ctx.syncAutoBrowseMode(t, nb.width, true);
      if (reloaded) {
        try { t.view.webContents.setBackgroundThrottling(false); } catch {}
      }
    }
    if (pref.autoFit && !reloaded) {
      clearTimeout(t.fitTimer);
      t.fitTimer = setTimeout(() => ctx.applyAutoFit(t), opts.immediate ? 60 : 140);
    }
    t.preAdaptedW = nb.width;
    t.preAdaptedAt = Date.now();
  });
  ipcMain.on('win:bounds', (e, id, b) => {
    if (ctx.htmlFsId && !ctx.wins.has(ctx.htmlFsId)) ctx.htmlFsId = null;
    if (ctx.htmlFsId) return; // 视频全屏播放期间由主进程独占全屏 bounds，不被渲染层覆盖
    const t = ctx.wins.get(id);
    if (!t || t._closed || t._closing || !t.view || !t.view.webContents || t.view.webContents.isDestroyed()) return;
    if (!b || ctx.viewsHidden) {
      if (t.visible) {
        t.view.setVisible(false);
        t.visible = false;
        if (!t.audible && !t.aiManaged) {
          try { t.view.webContents.setBackgroundThrottling(true); } catch {}
        }
      }
      return;
    }
    const nb = { x: Math.round(b.x), y: Math.round(b.y), width: Math.max(0, Math.round(b.width)), height: Math.max(0, Math.round(b.height)) };
    const ob = t.bounds;
    const widthChanged = !ob || ob.width !== nb.width;
    const recentlyPreAdapted = !!(t.preAdaptedAt && (Date.now() - t.preAdaptedAt < 650) && Math.abs((t.preAdaptedW || 0) - nb.width) <= 4);
    if (widthChanged) {
      ctx.applyInstantFit(t, nb.width);
    }
    const wasHidden = !t.visible;
    if (wasHidden) {
      t.view.setVisible(true);
      t.visible = true;
      try { t.view.webContents.setBackgroundThrottling(false); } catch {}
    }
    if (wasHidden || !ob || ob.x !== nb.x || ob.y !== nb.y || ob.width !== nb.width || ob.height !== nb.height) {
      t.view.setBounds(nb);
      t.bounds = nb;
    }
    if (t.aiManaged) {
      const wc = t.view.webContents;
      if (t.aiPip) {
        const pipZ = ctx.calcAiPipZoom(t, nb.width);
        t.zoom = pipZ;
        t.effectiveZoom = pipZ;
        try {
          if (Math.abs((wc.getZoomFactor() || 1) - pipZ) >= 0.01) wc.setZoomFactor(pipZ);
        } catch {}
        if (wasHidden || widthChanged) {
          clearTimeout(t._aiPipZoomTimer);
          t._aiPipZoomTimer = setTimeout(() => {
            if (!t._closed && t.aiPip && t.view && !t.view.webContents.isDestroyed()) {
              const z2 = ctx.calcAiPipZoom(t, t.bounds?.width || nb.width);
              t.zoom = z2;
              t.effectiveZoom = z2;
              try {
                if (Math.abs((t.view.webContents.getZoomFactor() || 1) - z2) >= 0.01) {
                  t.view.webContents.setZoomFactor(z2);
                }
              } catch {}
            }
          }, 120);
          clearTimeout(t.fitTimer);
          t.fitTimer = setTimeout(() => ctx.applyAutoFit(t), wasHidden ? 140 : 220);
        }
      } else if (wasHidden || widthChanged) {
        const baseZ = Math.min(2.5, Math.max(0.5, Number(t.aiNormalZoom) || 1));
        try {
          if ((wc.getZoomFactor() || 1) < 0.5) {
            const z = (t.effectiveZoom && t.effectiveZoom >= 0.58) ? t.effectiveZoom : baseZ;
            t.zoom = baseZ;
            t.effectiveZoom = z;
            wc.setZoomFactor(z);
          }
        } catch {}
        if (wasHidden) {
          wc.executeJavaScript('try{window.dispatchEvent(new Event("resize"))}catch{}').catch(() => {});
        }
        clearTimeout(t.fitTimer);
        t.fitTimer = setTimeout(() => ctx.applyAutoFit(t), wasHidden ? 120 : 280);
        if (wasHidden) {
          clearTimeout(t.fitTimer2);
          t.fitTimer2 = setTimeout(() => ctx.applyAutoFit(t), 480);
        }
      }
      return;
    }
    if (!t.aiManaged && widthChanged && !recentlyPreAdapted && nb.width > 0 && ctx.getSitePref(t.siteKey).browseMode === 'auto') {
      clearTimeout(t.autoModeTimer);
      if (ctx.resolveAutoBrowseMode(t, nb.width) !== t.autoMode) {
        ctx.syncAutoBrowseMode(t, nb.width, true);
      } else {
        t.autoModeTimer = setTimeout(() => ctx.syncAutoBrowseMode(t, nb.width, true), 220);
      }
    }
    if (!t.aiManaged && widthChanged && !recentlyPreAdapted && ctx.getSitePref(t.siteKey).autoFit) {
      clearTimeout(t.fitTimer);
      t.fitTimer = setTimeout(() => ctx.applyAutoFit(t), 380);
    }
  });
  ipcMain.on('views:hidden', (e, hidden) => {
    ctx.viewsHidden = !!hidden;
    if (ctx.viewsHidden) for (const t of ctx.wins.values()) { if (t.visible) { t.view.setVisible(false); t.visible = false; } }
    else ctx.sendMain('relayout');
  });
  ipcMain.on('win:navigate', (e, id, text) => {
    const t = ctx.wins.get(id); if (!t || !t.view?.webContents || t.view.webContents.isDestroyed()) return;
    t._allowCrossNavUntil = Date.now() + 2500;
    const u = ctx.normalizeInput(text);
    const k = ctx.siteKeyOf(u);
    if (k) t.siteKey = k;
    t.view.webContents.loadURL(u).catch(() => {});
  });
  ipcMain.on('win:back', (e, id) => {
    const t = ctx.wins.get(id); if (!t || !t.view?.webContents || t.view.webContents.isDestroyed()) return;
    t._allowCrossNavUntil = Date.now() + 2500;
    t.view.webContents.navigationHistory.goBack();
  });
  ipcMain.on('win:fwd', (e, id) => {
    const t = ctx.wins.get(id); if (!t || !t.view?.webContents || t.view.webContents.isDestroyed()) return;
    t._allowCrossNavUntil = Date.now() + 2500;
    t.view.webContents.navigationHistory.goForward();
  });
  ipcMain.on('win:reload', (e, id) => { const wc = ctx.wins.get(id)?.view?.webContents; if (wc && !wc.isDestroyed()) wc.reload(); });
  ipcMain.on('win:stop', (e, id) => { const wc = ctx.wins.get(id)?.view?.webContents; if (wc && !wc.isDestroyed()) wc.stop(); });
  ipcMain.on('win:mute', (e, id, muted) => {
    const t = ctx.wins.get(id); if (!t || !t.view?.webContents || t.view.webContents.isDestroyed()) return;
    t.muted = muted !== undefined ? !!muted : !t.muted;
    t.view.webContents.setAudioMuted(t.muted);
    ctx.sendState();
  });
  ipcMain.on('win:zoom', (e, id, d, abs) => ctx.setZoom(id, d, d === 0 && abs === undefined, abs));
  ipcMain.handle('site:pref:set', (e, id, patch) => {
    const t = ctx.wins.get(id);
    const key = (t && t.siteKey) || ctx.siteKeyOf(t?.url);
    if (!key) return null;
    const isAi = !!(t && t.aiManaged);
    const sitePatch = isAi ? { ...patch } : patch;
    if (isAi) { delete sitePatch.zoom; delete sitePatch.autoFit; }
    const next = Object.keys(sitePatch).length ? ctx.patchSitePref(key, sitePatch) : ctx.getSitePref(key);
    if (t && t.view?.webContents && !t.view.webContents.isDestroyed()) {
      if (patch.muted !== undefined) { t.muted = !!next.muted; t.view.webContents.setAudioMuted(t.muted); }
      if (isAi) {
        if (!t.aiPip) {
          if (patch.zoom !== undefined) {
            const nz = Math.min(2.5, Math.max(0.5, Number(patch.zoom) || 1));
            t.aiNormalZoom = nz; t.zoom = nz; t.effectiveZoom = nz;
            t.view.webContents.setZoomFactor(nz);
          }
          if (patch.autoFit !== undefined) { t.aiAutoFit = !!patch.autoFit; ctx.applyAutoFit(t); }
        }
      } else {
        if (patch.zoom !== undefined) { t.zoom = next.zoom; t.effectiveZoom = next.zoom; t.view.webContents.setZoomFactor(t.zoom); }
        if (patch.autoFit !== undefined) { t.autoFit = !!next.autoFit; ctx.applyAutoFit(t); }
      }
      if (patch.extensions) ctx.applySiteExtensions(t);
      if (patch.proxyMode !== undefined) {
        ctx.applyProxyRules().then(() => {
          if (t.view && !t.view.webContents.isDestroyed()) t.view.webContents.reload();
        });
      }
      if (patch.incognito !== undefined) {
        const wantIncog = !!next.incognito;
        if (wantIncog !== !!t.incognito) {
          const curUrl = t.url || 'about:blank';
          const oldBounds = t.bounds, wasVisible = t.visible, oldView = t.view, oldKey = t.siteKey;
          if (oldView?.webContents) ctx.winsByWcId.delete(oldView.webContents.id);
          try { ctx.win.contentView.removeChildView(oldView); oldView.webContents.destroy(); } catch {}
          ctx.createWin(curUrl, oldKey, id);
          const nt = ctx.wins.get(id);
          if (nt && oldBounds) {
            nt.bounds = oldBounds;
            nt.view.setBounds(oldBounds);
            nt.visible = wasVisible;
            if (wasVisible && !ctx.viewsHidden) nt.view.setVisible(true);
          }
          if (ctx.popOpenState && ctx.popView && ctx.win && !ctx.win.isDestroyed()) {
            try { ctx.win.contentView.addChildView(ctx.popView); ctx.popView.setVisible(true); } catch {}
          }
          ctx.sendState();
          return next;
        }
      }
      if (patch.browseMode !== undefined) {
        const wc = t.view.webContents;
        if (next.browseMode === 'reader') {
          ctx.applyReaderMode(t, true);
        } else if (next.browseMode === 'auto') {
          ctx.syncAutoBrowseMode(t, t.bounds?.width || 1160, true);
        } else {
          ctx.applyReaderMode(t, false);
          const wantUA = next.browseMode === 'mobile' ? ctx.MOBILE_UA : ctx.DESKTOP_UA;
          if (wantUA && wc.getUserAgent() !== wantUA) {
            t.naturalContentW = 0;
            const baseZoom = Math.min(2.5, Math.max(0.5, Number(next.zoom) || 1));
            t.effectiveZoom = baseZoom;
            try { wc.setZoomFactor(baseZoom); } catch {}
            wc.setUserAgent(wantUA);
            wc.reload();
          }
        }
      }
      ctx.sendState();
    }
    return next;
  });
  ipcMain.handle('win:action', async (e, id, act) => {
    const t = ctx.wins.get(id);
    if (!t || t.view.webContents.isDestroyed()) return { ok: false };
    const wc = t.view.webContents;
    const safeName = (t.title || 'page').replace(/[\\/:*?"<>|]/g, '_').slice(0, 60);
    if (act === 'print') {
      wc.print({ silent: false, printBackground: true });
      return { ok: true };
    }
    if (act === 'pdf') {
      const r = await dialog.showSaveDialog(ctx.win, { title: '另存为 PDF', defaultPath: safeName + '.pdf', filters: [{ name: 'PDF', extensions: ['pdf'] }] });
      if (r.canceled || !r.filePath) return { ok: false };
      try {
        const pdf = await wc.printToPDF({ printBackground: true, pageSize: 'A4' });
        fs.writeFileSync(r.filePath, pdf);
        shell.showItemInFolder(r.filePath);
        return { ok: true, msg: 'PDF 已保存' };
      } catch (err) { return { ok: false, error: err.message }; }
    }
    if (act === 'html') {
      const r = await dialog.showSaveDialog(ctx.win, { title: '保存 HTML 网页', defaultPath: safeName + '.html', filters: [{ name: 'HTML', extensions: ['html'] }] });
      if (r.canceled || !r.filePath) return { ok: false };
      try {
        await wc.savePage(r.filePath, 'HTMLComplete');
        shell.showItemInFolder(r.filePath);
        return { ok: true, msg: '网页已保存' };
      } catch (err) { return { ok: false, error: err.message }; }
    }
    if (act === 'share') {
      try {
        if (process.platform === 'darwin' && ShareMenu) {
          new ShareMenu({ urls: [t.url], texts: [t.title || t.url] }).popup({ window: ctx.win });
          return { ok: true };
        }
      } catch {}
      clipboard.writeText(t.url || '');
      return { ok: true, msg: '链接已复制' };
    }
    if (act === 'cast') {
      const hit = await wc.executeJavaScript(`(() => {
        const v = document.querySelector('video');
        if (v && v.webkitShowPlaybackTargetPicker) { v.webkitShowPlaybackTargetPicker(); return 'airplay'; }
        if (v && document.pictureInPictureEnabled) { v.requestPictureInPicture().catch(()=>{}); return 'pip'; }
        return 'none';
      })()`).catch(() => 'none');
      const isWin = process.platform === 'win32';
      return { ok: true, msg: hit === 'airplay' ? '已打开隔空播放选择' : hit === 'pip' ? (isWin ? '已开启画中画（可按 Win+K 进行无线投屏）' : '已开启画中画（可在 macOS 控制中心投屏）') : (isWin ? '请按 Win+K 打开 Windows 无线投屏菜单' : '请在 macOS 顶部控制中心选择「屏幕镜像」投屏') };
    }
    return { ok: false };
  });
  ipcMain.handle('site:pref:reset', (e, id) => {
    const t = ctx.wins.get(id);
    const key = (t && t.siteKey) || ctx.siteKeyOf(t?.url);
    if (key && ctx.store.sitePrefs) { delete ctx.store.sitePrefs[key]; ctx.saveStore(); }
    if (t) {
      t.muted = false;
      t.view.webContents.setAudioMuted(false);
      if (t.aiManaged && t.aiPip) {
        t.pipContentW = 0;
        const pipZ = ctx.calcAiPipZoom(t, t.bounds?.width);
        t.zoom = pipZ; t.effectiveZoom = pipZ;
        t.view.webContents.setZoomFactor(pipZ);
      } else {
        if (t.aiManaged) { t.aiNormalZoom = 1; t.aiAutoFit = true; }
        else { t.autoFit = true; }
        t.zoom = 1; t.effectiveZoom = 1;
        t.view.webContents.setZoomFactor(1);
      }
      ctx.applySiteExtensions(t);
      ctx.applyAutoFit(t);
      ctx.sendState();
    }
    return ctx.getSitePref(key);
  });
  ipcMain.on('win:devtools', (e, id) => {
    const wc = ctx.wins.get(id)?.view?.webContents;
    if (wc && !wc.isDestroyed()) wc.isDevToolsOpened() ? wc.closeDevTools() : wc.openDevTools({ mode: 'detach' });
  });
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
      for (const rawDir of ctx.store.chromeExtensions || []) {
        const dir = findManifestDir(rawDir) || rawDir;
        if (dir && fs.existsSync(dir) && !loadedPaths.has(path.resolve(dir))) {
          try { await extApi.loadExtension(dir, { allowFileAccess: true }); loadedPaths.add(path.resolve(dir)); } catch {}
        }
      }
    }
    const pinnedSet = new Set(getEffectivePinnedExts(siteKey));
    const globalSet = new Set(ctx.store.pinnedExtensions || []);
    const loaded = extApi && extApi.getAllExtensions ? extApi.getAllExtensions().map(x => {
      const m = x.manifest || {};
      const rawPopup = m.action?.default_popup || m.browser_action?.default_popup || m.page_action?.default_popup || '';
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
  ipcMain.on('ext:close-popup', () => ctx.closeExtPopupView());
  ipcMain.handle('ext:load-dir', async () => {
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
          '    if ($n.StartsWith("/") -or $n.StartsWith("\\") -or $n -match "^[A-Za-z]:" -or $n -match "(^|[\\/])\.\.([\\/]|$)") { throw ("UNSAFE_PATH:" + $n) }',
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
  function getMergedExtCatalog() {
    const cached = readExtCache();
    return [...OPEN_EXTENSIONS_CATALOG, ...(cached.items || [])];
  }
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
    return merged.map(item => {
      const dirPrefix = path.join(extRoot, item.id);
      const hit = loaded.find(x => (x.path && x.path.startsWith(dirPrefix)) || (x.name && x.name.toLowerCase().includes(item.name.split('（')[0].toLowerCase())));
      return { ...item, installed: !!hit, loadedId: hit?.id || '', loadedPath: hit?.path || '', version: hit?.version || '' };
    });
  });
  ipcMain.handle('ext:sync-upstream', () => syncUpstreamExtCatalog(true));
  ipcMain.handle('ext:install-github', async (e, catId) => {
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
    const buf = fs.readFileSync(filePath);
    if (buf.length >= 16 && buf.slice(0, 4).toString('ascii') === 'Cr24') {
      const ver = buf.readUInt32LE(4);
      let offset = -1;
      if (ver === 2) {
        const pubLen = buf.readUInt32LE(8);
        const sigLen = buf.readUInt32LE(12);
        offset = 16 + pubLen + sigLen;
      } else if (ver === 3) {
        const headerLen = buf.readUInt32LE(8);
        offset = 12 + headerLen;
      }
      if (offset > 0 && offset < buf.length && buf[offset] === 0x50 && buf[offset + 1] === 0x4b) {
        return buf.subarray(offset);
      }
      const pk = buf.indexOf(Buffer.from([0x50, 0x4b, 0x03, 0x04]));
      if (pk >= 0) return buf.subarray(pk);
      throw new Error('无效的 CRX 扩展包格式');
    }
    return buf;
  }
  ipcMain.handle('ext:install-zip', async () => {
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
  ipcMain.on('find', (e, id, text, opts) => { const wc = ctx.wins.get(id)?.view.webContents; if (!wc) return; if (!text) wc.stopFindInPage('clearSelection'); else wc.findInPage(text, opts || {}); });
  ipcMain.on('copy-text', (e, t) => clipboard.writeText(String(t || '')));

  ipcMain.on('switcher:show', (e, payload) => {
    if (!ctx.win || ctx.win.isDestroyed() || !payload) return;
    if (payload.idxOnly) {
      if (ctx.switcherView && ctx.switcherReady) {
        ctx.switcherView.webContents.executeJavaScript(`window.__setSwIdx && window.__setSwIdx(${payload.idx | 0})`).catch(() => {});
      }
      return;
    }
    if (!Array.isArray(payload.items) || !payload.items.length) return;
    const sv = ctx.ensureSwitcherView();
    const cb = ctx.win.getContentBounds();
    const count = payload.items.length;
    const w = Math.min(cb.width - 48, Math.max(220, count * 102 + 28));
    const h = 114;
    const x = Math.round((cb.width - w) / 2);
    const y = Math.round((cb.height - h) / 2);
    const bKey = `${x},${y},${w},${h}`;
    if (bKey !== ctx.lastSwBoundsKey) {
      ctx.lastSwBoundsKey = bKey;
      sv.setBounds({ x, y, width: w, height: h });
    }
    const sameSig = ctx.switcherReady && payload.sig === ctx.lastSwSig;
    if (!sameSig) {
      ctx.lastSwSig = payload.sig;
      const items = payload.items.map(it => ({ ...it, icon: ctx.fileUrlToDataUrl(it.icon) }));
      const fixedPayload = { ...payload, items };
      const run = () => sv.webContents.executeJavaScript(`window.__renderSw && window.__renderSw(${JSON.stringify(fixedPayload)})`).catch(() => {});
      if (ctx.switcherReady) run();
      else sv.webContents.once('did-finish-load', run);
    } else {
      sv.webContents.executeJavaScript(`window.__setSwIdx && window.__setSwIdx(${payload.idx | 0})`).catch(() => {});
    }
    if (!ctx.switcherVisible) {
      ctx.win.contentView.addChildView(sv);
      sv.setVisible(true);
      ctx.switcherVisible = true;
    }
    ctx.switcherArmed = true;
  });
  ipcMain.on('switcher:hide', () => {
    ctx.stopSwitcherModWatch?.();
    ctx.switcherArmed = false;
    ctx.switcherVisible = false;
    if (ctx.switcherView) ctx.switcherView.setVisible(false);
  });

  ipcMain.on('dock-tip:show', (e, payload) => {
    if (!ctx.win || ctx.win.isDestroyed() || !payload || !payload.text) return;
    const tv = ctx.ensureDockTipView();
    if (!tv) return;
    const text = String(payload.text).trim();
    if (!text) return;
    const dark = payload.dark !== undefined ? !!payload.dark : nativeTheme.shouldUseDarkColors;
    const cb = ctx.win.getContentBounds();
    const w = ctx.estimateDockTipWidth(text);
    const h = 44;
    const cx = Number(payload.cx) || cb.width / 2;
    const bottomY = Number(payload.bottomY) || (cb.height - 76);
    const x = Math.round(Math.max(8, Math.min(cb.width - w - 8, cx - w / 2)));
    const y = Math.round(Math.max(36, bottomY - h));
    const bKey = `${x},${y},${w},${h}`;
    if (bKey !== ctx.lastDockTipBounds) {
      ctx.lastDockTipBounds = bKey;
      tv.setBounds({ x, y, width: w, height: h });
    }
    if (text !== ctx.lastDockTipText || dark !== ctx.lastDockTipDark) {
      ctx.lastDockTipText = text;
      ctx.lastDockTipDark = dark;
      const run = () => tv.webContents.executeJavaScript(`window.__setDockTip && window.__setDockTip(${JSON.stringify(text)}, ${dark ? 'true' : 'false'})`).catch(() => {});
      if (ctx.dockTipReady) run();
      else tv.webContents.once('did-finish-load', run);
    }
    if (!ctx.dockTipVisible) {
      ctx.win.contentView.addChildView(tv);
      tv.setVisible(true);
      ctx.dockTipVisible = true;
    }
  });
  ipcMain.on('dock-tip:hide', () => {
    ctx.dockTipVisible = false;
    if (ctx.dockTipView) ctx.dockTipView.setVisible(false);
  });
  ipcMain.on('edge:target', (e, t) => {
    const same = ctx.edgeTarget && t && ctx.edgeTarget.id === t.id;
    const prevRevealed = same ? !!ctx.edgeTarget._revealed : false;
    const prevHoverAt = same ? (ctx.edgeTarget._topHoverAt || 0) : 0;
    ctx.edgeTarget = t ? { ...t, _revealed: t.revealed !== undefined ? !!t.revealed : prevRevealed, _topHoverAt: prevHoverAt } : null;
  });

  let lastWinOrderIds = [];
  ipcMain.on('win:order', (e, ids) => {
    if (ctx.htmlFsId && !ctx.wins.has(ctx.htmlFsId)) ctx.htmlFsId = null;
    if (ctx.htmlFsId) return;
    const list = Array.isArray(ids) ? ids : [];
    const key = list.join(',');
    if (key === ctx.lastWinOrderKey) return;
    if (!ctx.win || ctx.win.isDestroyed()) return;
    const raiseOverlays = () => {
      if (ctx.edgeView) ctx.win.contentView.addChildView(ctx.edgeView);
      if (ctx.findView) ctx.win.contentView.addChildView(ctx.findView);
      if (ctx.popView) ctx.win.contentView.addChildView(ctx.popView);
      if (ctx.switcherView) ctx.win.contentView.addChildView(ctx.switcherView);
      if (ctx.dockTipView) ctx.win.contentView.addChildView(ctx.dockTipView);
    };
    const topId = list[list.length - 1];
    const isSingleRaise =
      !!ctx.lastWinOrderKey &&
      list.length > 0 &&
      list.length === lastWinOrderIds.length &&
      topId !== lastWinOrderIds[lastWinOrderIds.length - 1] &&
      lastWinOrderIds.filter(x => x !== topId).every((x, i) => x === list[i]);
    ctx.lastWinOrderKey = key;
    lastWinOrderIds = list.slice();
    if (isSingleRaise) {
      const t = ctx.wins.get(topId);
      if (t && t.view && !t._closed && !t._closing) ctx.win.contentView.addChildView(t.view);
      raiseOverlays();
      return;
    }
    for (const id of list) {
      const t = ctx.wins.get(id);
      if (t && t.view && !t._closed && !t._closing) ctx.win.contentView.addChildView(t.view);
    }
    raiseOverlays();
  });
  ipcMain.on('find:open', (e, id, bounds) => {
    if (!ctx.findView || !id) return;
    ctx.findTargetId = id;
    const dark = nativeTheme.shouldUseDarkColors;
    const b = bounds || { x: 200, y: 60, width: 300, height: 38 };
    ctx.findView.setBounds({ x: Math.round(b.x), y: Math.round(b.y), width: Math.round(b.width), height: Math.round(b.height) });
    ctx.win.contentView.addChildView(ctx.findView);
    ctx.findView.webContents.once('did-finish-load', () => {
      if (ctx.findTargetId === id) { ctx.findView.setVisible(true); ctx.findView.webContents.focus(); }
    });
    ctx.findView.webContents.loadURL(ctx.findHTML(dark)).catch(() => {});
  });
  ipcMain.on('find:close', () => ctx.closeFindView());
  // sanitizePopHtml imported from ./main/utils
  ipcMain.on('pop:open', async (e, payload) => {
    if (!ctx.popView || !payload) return;
    const dark = nativeTheme.shouldUseDarkColors;
    const b = payload.bounds || { x: 100, y: 80, width: 316, height: 240 };
    const html = sanitizePopHtml(payload.html);
    const wasOpen = !!ctx.popOpenState && ctx.popLoadedDark === dark;
    ctx.popOpenState = payload;
    if (wasOpen) {
      try { ctx.win.contentView.addChildView(ctx.popView); ctx.popView.setVisible(true); } catch {}
      await ctx.popView.webContents.executeJavaScript(`(() => { const c = document.getElementById('card'); if (c) c.innerHTML = ${JSON.stringify(html)}; })()`).catch(() => {});
      ctx.resizePopToContent(b);
      return;
    }
    ctx.popLoadedDark = dark;
    ctx.popView.setBounds({ x: Math.round(b.x), y: Math.round(b.y), width: Math.round(b.width), height: Math.round(b.height) });
    ctx.win.contentView.addChildView(ctx.popView);
    ctx.popView.webContents.once('did-finish-load', () => {
      if (ctx.popOpenState) { ctx.popView.setVisible(true); ctx.resizePopToContent(b); }
    });
    ctx.popView.webContents.loadURL(ctx.popHTML(html, dark)).catch(() => {});
  });
  ipcMain.on('pop:close', () => ctx.closePopView());
  let _captureActive = 0;
  const _captureMax = 2;
  ipcMain.handle('win:capture', async (e, id, fast) => {
    const t = ctx.wins.get(id); if (!t || !t.visible || t.view.webContents.isDestroyed()) return '';
    if (fast && _captureActive >= _captureMax) return '';
    _captureActive++;
    try {
      let img = await t.view.webContents.capturePage();
      if (img.isEmpty()) return '';
      if (fast) {
        const sz = img.getSize();
        if (sz.width > 960) img = img.resize({ width: 960, quality: 'good' });
      }
      const buf = img.toJPEG(fast ? 62 : 88);
      return 'data:image/jpeg;base64,' + buf.toString('base64');
    } catch { return ''; }
    finally { _captureActive = Math.max(0, _captureActive - 1); }
  });
  const menuIconCache = new Map();
  function buildMenuIcon(dataUrl) {
    if (!dataUrl || typeof dataUrl !== 'string') return undefined;
    if (menuIconCache.has(dataUrl)) return menuIconCache.get(dataUrl);
    try {
      const m = dataUrl.match(/^data:image\/png;base64,(.+)$/);
      if (!m) return undefined;
      const buf = Buffer.from(m[1], 'base64');
      const img = nativeImage.createEmpty();
      img.addRepresentation({ scaleFactor: 2.0, buffer: buf });
      img.setTemplateImage(true);
      if (!img.isEmpty()) {
        if (menuIconCache.size >= 100) menuIconCache.delete(menuIconCache.keys().next().value);
        menuIconCache.set(dataUrl, img);
        return img;
      }
    } catch {}
    return undefined;
  }
  ipcMain.handle('native-menu', (e, items, pos) => new Promise(resolve => {
    let done = false;
    const build = arr => (arr || []).map((it, i) => {
      if (it === '-') return { type: 'separator' };
      const icon = buildMenuIcon(it.icon);
      if (Array.isArray(it.submenu)) {
        const item = { label: it.label, submenu: build(it.submenu) };
        if (icon) item.icon = icon;
        return item;
      }
      const ret = it.idx !== undefined ? it.idx : i;
      const item = { label: it.label, enabled: it.enabled !== false, click: () => { done = true; resolve(ret); } };
      if (icon) item.icon = icon;
      return item;
    });
    const popupOpts = { window: ctx.win, callback: () => { if (!done) resolve(-1); } };
    if (pos && typeof pos.x === 'number' && typeof pos.y === 'number') {
      popupOpts.x = Math.round(pos.x + 2);
      popupOpts.y = Math.round(pos.y + 2);
    }
    Menu.buildFromTemplate(build(items)).popup(popupOpts);
  }));
  const ipCache = new Map();
  ipcMain.handle('host:ip', async (e, rawUrl) => {
    try {
      const u = new URL(String(rawUrl || ''));
      const host = u.hostname;
      if (!host) return null;
      if (/^(\d{1,3}\.){3}\d{1,3}$/.test(host) || host.includes(':')) {
        return { host, ip: host, family: host.includes(':') ? 6 : 4, protocol: u.protocol.replace(':', '').toUpperCase() };
      }
      const cached = ipCache.get(host);
      if (cached && Date.now() - cached.at < 5 * 60e3) {
        return { ...cached.data, protocol: u.protocol.replace(':', '').toUpperCase() };
      }
      const res = await Promise.race([
        dns.promises.lookup(host, { family: 0 }),
        new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), 3000)),
      ]);
      const data = { host, ip: res.address, family: res.family };
      if (ipCache.size >= 200) ipCache.delete(ipCache.keys().next().value);
      ipCache.set(host, { at: Date.now(), data });
      return { ...data, protocol: u.protocol.replace(':', '').toUpperCase() };
    } catch {
      return null;
    }
  });
  ipcMain.handle('app-info', () => {
    const version = app.getVersion() || ctx.pkgMeta.version || '1.0.0';
    const defaultRepo = parseGitHubRepo(ctx.pkgMeta.repository);
    const repo = ctx.appUpdater ? ctx.appUpdater.getEffectiveRepo() : (parseGitHubRepo(ctx.store?.settings?.updateRepo) || defaultRepo);
    return {
      electron: process.versions.electron,
      chrome: process.versions.chrome,
      node: process.versions.node,
      version,
      displayVersion: formatDisplayVersion(version),
      platform: process.platform,
      arch: process.arch,
      osRelease: os.release(),
      defaultRepo,
      repo,
    };
  });
  ipcMain.handle('app:check-update', async (e, opts) => {
    ctx.assertMainSender(e);
    if (!ctx.appUpdater) return { status: 'error', error: '更新服务尚未初始化' };
    return ctx.appUpdater.checkForUpdates({
      manual: opts?.manual !== false,
      repoOverride: typeof opts?.repo === 'string' ? opts.repo : '',
    });
  });
  ipcMain.handle('app:update-state', e => {
    ctx.assertMainSender(e);
    return ctx.appUpdater ? ctx.appUpdater.getState() : { status: 'idle' };
  });
  ipcMain.handle('app:skip-update', (e, ver) => {
    ctx.assertMainSender(e);
    if (ctx.store && ctx.store.settings) {
      ctx.store.settings.skippedUpdateVersion = String(ver || '').trim();
      ctx.saveStore();
    }
    return { ok: true, skipped: ctx.store?.settings?.skippedUpdateVersion || '' };
  });
  ipcMain.handle('app:open-external', async (e, rawUrl) => {
    ctx.assertMainSender(e);
    const u = String(rawUrl || '').trim();
    if (!/^https?:\/\//i.test(u)) return { ok: false, error: 'Invalid URL' };
    await shell.openExternal(u);
    return { ok: true };
  });
  ipcMain.handle('sys:log-stats', e => {
    ctx.assertMainSender(e);
    return logger.getLogStats();
  });
  ipcMain.handle('sys:export-logs', async e => {
    ctx.assertMainSender(e);
    const version = app.getVersion() || ctx.pkgMeta.version || '1.0.0';
    return logger.exportDiagnosticsToFile({
      dialog,
      win: ctx.win,
      app,
      appInfo: {
        name: 'Panvo',
        version,
        displayVersion: formatDisplayVersion(version),
        electron: process.versions.electron,
        chrome: process.versions.chrome,
      },
      settings: ctx.store?.settings || {},
      runtime: {
        openWindowCount: ctx.wins.size,
        extensionCount: Array.isArray(ctx.store?.chromeExtensions) ? ctx.store.chromeExtensions.length : 0,
        bookmarkCount: Array.isArray(ctx.store?.bookmarks) ? ctx.store.bookmarks.length : 0,
        updateState: ctx.appUpdater ? ctx.appUpdater.getState() : null,
      },
    });
  });
  ipcMain.handle('sys:open-logs-dir', async e => {
    ctx.assertMainSender(e);
    const dir = logger.getLogDir();
    if (!dir) return { ok: false };
    await shell.openPath(dir);
    return { ok: true, dir };
  });
  ipcMain.handle('sys:clear-logs', e => {
    ctx.assertMainSender(e);
    return logger.clearLogs();
  });
  ipcMain.on('sys:renderer-error', (e, payload) => {
    try { ctx.assertMainSender(e); } catch { return; }
    logger.recordRendererError(payload);
  });
  ipcMain.on('app:win', (e, act) => {
    if (!ctx.win || ctx.win.isDestroyed()) return;
    if (act === 'close') ctx.win.close();
    else if (act === 'min') ctx.win.minimize();
    else if (act === 'max') ctx.win.isMaximized() ? ctx.win.unmaximize() : ctx.win.maximize();
  });
  ipcMain.on('app:hard-reload', () => {
    if (!ctx.win || ctx.win.isDestroyed()) return;
    ctx.closePopView();
    ctx.closeFindView();
    ctx.htmlFsId = null;
    ctx.viewsHidden = false;
    for (const id of [...ctx.wins.keys()]) ctx.closeWin(id);
    ctx.win.webContents.reloadIgnoringCache();
  });
  let resizeLocked = false, unlockTimer = null;
  ipcMain.on('app:lock-resize', (e, locked) => {
    if (!ctx.win || ctx.win.isDestroyed()) return;
    clearTimeout(unlockTimer);
    if (locked) {
      resizeLocked = true;
      ctx.win.setMaximizable(false);
      ctx.win.setResizable(false);
    } else {
      unlockTimer = setTimeout(() => {
        if (!ctx.win || ctx.win.isDestroyed()) return;
        resizeLocked = false;
        ctx.win.setMaximizable(true);
        ctx.win.setResizable(true);
      }, 350);
    }
  });
  let appDragState = null;
  ipcMain.on('app:drag', (e, phase) => {
    if (!ctx.win || ctx.win.isDestroyed()) return;
    if (phase === 'start') {
      const p = screen.getCursorScreenPoint();
      const [wx, wy] = ctx.win.getPosition();
      appDragState = { px: p.x, py: p.y, wx, wy };
    } else if (phase === 'move' && appDragState) {
      const p = screen.getCursorScreenPoint();
      ctx.win.setPosition(Math.round(appDragState.wx + (p.x - appDragState.px)), Math.round(appDragState.wy + (p.y - appDragState.py)), false);
    } else if (phase === 'end') {
      appDragState = null;
    }
  });

  let prevCpu = null, battCache = { at: 0, pct: null, charging: false };
  function readCpuPct() {
    const cpus = os.cpus();
    let idle = 0, total = 0;
    for (const c of cpus) {
      idle += c.times.idle;
      total += c.times.user + c.times.nice + c.times.sys + c.times.idle + c.times.irq;
    }
    if (!prevCpu) { prevCpu = { idle, total }; return 12; }
    const dIdle = idle - prevCpu.idle, dTot = total - prevCpu.total;
    prevCpu = { idle, total };
    if (dTot <= 0) return 0;
    return Math.max(0, Math.min(100, Math.round((1 - dIdle / dTot) * 100)));
  }
  let _battPending = null;
  function readBattery() {
    if (process.platform !== 'darwin' && process.platform !== 'win32') return Promise.resolve({ pct: null, charging: false });
    if (Date.now() - battCache.at < 60e3) return Promise.resolve({ pct: battCache.pct, charging: battCache.charging });
    if (_battPending) return _battPending;
    if (process.platform === 'win32') {
      _battPending = new Promise(resolve => {
        execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', 'Get-CimInstance Win32_Battery | Select-Object -First 1 EstimatedChargeRemaining,BatteryStatus | ConvertTo-Json -Compress'], { timeout: 2500, windowsHide: true }, (err, out) => {
          _battPending = null;
          if (err || !String(out || '').trim()) { resolve({ pct: battCache.pct, charging: battCache.charging }); return; }
          try {
            const raw = JSON.parse(String(out).trim());
            const item = Array.isArray(raw) ? raw[0] : raw;
            const pct = Number.isFinite(Number(item?.EstimatedChargeRemaining)) ? Math.min(100, Math.max(0, Number(item.EstimatedChargeRemaining))) : null;
            const st = Number(item?.BatteryStatus);
            const charging = [2, 6, 7, 8, 9].includes(st);
            battCache = { at: Date.now(), pct, charging };
            resolve({ pct, charging });
          } catch {
            resolve({ pct: battCache.pct, charging: battCache.charging });
          }
        });
      });
      return _battPending;
    }
    _battPending = new Promise(resolve => {
      execFile('pmset', ['-g', 'batt'], { timeout: 1500 }, (err, out) => {
        _battPending = null;
        if (err) { resolve({ pct: battCache.pct, charging: battCache.charging }); return; }
        const s = String(out || '');
        const m = s.match(/(\d{1,3})%/);
        const pct = m ? Math.min(100, +m[1]) : null;
        const charging = /charging|AC Power/i.test(s) && !/discharging/i.test(s);
        battCache = { at: Date.now(), pct, charging };
        resolve({ pct, charging });
      });
    });
    return _battPending;
  }
  let memCache = { at: 0, used: null, cached: 0 };
  let _memPending = null;
  function readMacMemoryStats(totalMem) {
    if (process.platform !== 'darwin') return Promise.resolve({ used: Math.max(0, totalMem - os.freemem()), cached: 0 });
    if (memCache.used !== null && Date.now() - memCache.at < 10e3) return Promise.resolve({ used: memCache.used, cached: memCache.cached });
    if (_memPending) return _memPending;
    _memPending = new Promise(resolve => {
      execFile('/usr/bin/vm_stat', [], { timeout: 1500 }, (err, out) => {
        _memPending = null;
        if (err) { resolve({ used: Math.max(0, totalMem - os.freemem()), cached: 0 }); return; }
        const s = String(out || '');
        const psM = s.match(/page size of\s+(\d+)\s+bytes/i);
        const pageSize = psM ? parseInt(psM[1], 10) : 16384;
        const grab = (label) => {
          const m = s.match(new RegExp(`${label}:\\s+(\\d+)`, 'i'));
          return m ? parseInt(m[1], 10) : 0;
        };
        const anon = grab('Anonymous pages');
        const purgeable = grab('Pages purgeable');
        const wired = grab('Pages wired down');
        const compressed = grab('Pages occupied by compressor');
        const fileBacked = grab('File-backed pages');
        const used = Math.min(totalMem, (Math.max(0, anon - purgeable) + wired + compressed) * pageSize);
        const cached = (fileBacked + purgeable) * pageSize;
        if (used > 0) {
          memCache = { at: Date.now(), used, cached };
          resolve({ used, cached });
        } else {
          resolve({ used: Math.max(0, totalMem - os.freemem()), cached: 0 });
        }
      });
    });
    return _memPending;
  }
  let diskCache = { at: 0, pct: 0, usedGB: 0, totalGB: 0, freeGB: 0 };
  let _diskPending = null;
  function readDiskStats() {
    if (Date.now() - diskCache.at < 60e3 && diskCache.totalGB > 0) return Promise.resolve(diskCache);
    if (typeof fs.statfsSync === 'function') {
      try {
        const target = process.platform === 'win32' ? ((process.env.SystemDrive || 'C:') + '\\') : '/';
        const st = fs.statfsSync(target);
        const totalBytes = Number(st.blocks) * Number(st.bsize);
        const availBytes = Number(st.bavail) * Number(st.bsize);
        if (totalBytes > 0) {
          const usedBytes = Math.max(0, totalBytes - availBytes);
          diskCache = {
            at: Date.now(),
            pct: Math.round((usedBytes / totalBytes) * 100),
            usedGB: Math.round(usedBytes / 1073741824),
            totalGB: Math.round(totalBytes / 1073741824),
            freeGB: Math.round(availBytes / 1073741824),
          };
          return Promise.resolve(diskCache);
        }
      } catch {}
    }
    if (process.platform === 'win32') return Promise.resolve(diskCache);
    if (_diskPending) return _diskPending;
    _diskPending = new Promise(resolve => {
      execFile('/bin/df', ['-k', '/'], { timeout: 1500 }, (err, out) => {
        _diskPending = null;
        if (err) { resolve(diskCache); return; }
        const lines = String(out || '').trim().split('\n');
        const cols = (lines[lines.length - 1] || '').trim().split(/\s+/);
        const totalKB = parseInt(cols[1], 10) || 0;
        const availKB = parseInt(cols[3], 10) || 0;
        if (totalKB > 0) {
          const usedKB = Math.max(0, totalKB - availKB);
          diskCache = {
            at: Date.now(),
            pct: Math.round((usedKB / totalKB) * 100),
            usedGB: Math.round(usedKB / 1048576),
            totalGB: Math.round(totalKB / 1048576),
            freeGB: Math.round(availKB / 1048576),
          };
        }
        resolve(diskCache);
      });
    });
    return _diskPending;
  }
  let prevNet = null, netCache = { at: 0, rxKB: 0, txKB: 0 };
  let _netPending = null;
  function readNetStats() {
    if (process.platform !== 'darwin' && process.platform !== 'win32') return Promise.resolve(netCache);
    if (Date.now() - netCache.at < 8000) return Promise.resolve(netCache);
    if (_netPending) return _netPending;
    if (process.platform === 'win32') {
      _netPending = new Promise(resolve => {
        execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', '(Get-NetAdapterStatistics | Measure-Object -Property ReceivedBytes,SentBytes -Sum) | Select-Object Property,Sum | ConvertTo-Json -Compress'], { timeout: 2500, windowsHide: true }, (err, out) => {
          _netPending = null;
          if (err || !String(out || '').trim()) { resolve(netCache); return; }
          try {
            const parsed = JSON.parse(String(out).trim());
            const list = Array.isArray(parsed) ? parsed : [parsed];
            let rx = 0, tx = 0;
            for (const row of list) {
              if (row?.Property === 'ReceivedBytes') rx = Number(row.Sum) || 0;
              if (row?.Property === 'SentBytes') tx = Number(row.Sum) || 0;
            }
            const now = Date.now();
            if (prevNet && now > prevNet.at) {
              const dt = (now - prevNet.at) / 1000;
              netCache = {
                at: now,
                rxKB: Math.max(0, Math.round((rx - prevNet.rx) / 1024 / dt)),
                txKB: Math.max(0, Math.round((tx - prevNet.tx) / 1024 / dt)),
              };
            } else {
              netCache = { at: now, rxKB: 0, txKB: 0 };
            }
            prevNet = { at: now, rx, tx };
            resolve(netCache);
          } catch { resolve(netCache); }
        });
      });
      return _netPending;
    }
    _netPending = new Promise(resolve => {
      execFile('/usr/sbin/netstat', ['-ibn'], { timeout: 1500 }, (err, out) => {
        _netPending = null;
        if (err) { resolve(netCache); return; }
        let rx = 0, tx = 0;
        for (const line of String(out || '').split('\n')) {
          if (!/^en\d+\s/.test(line) || !line.includes('<Link#')) continue;
          const c = line.trim().split(/\s+/);
          const ib = parseInt(c[6], 10), ob = parseInt(c[9], 10);
          if (Number.isFinite(ib)) rx += ib;
          if (Number.isFinite(ob)) tx += ob;
        }
        const now = Date.now();
        if (prevNet && now > prevNet.at) {
          const dt = (now - prevNet.at) / 1000;
          netCache = {
            at: now,
            rxKB: Math.max(0, Math.round((rx - prevNet.rx) / 1024 / dt)),
            txKB: Math.max(0, Math.round((tx - prevNet.tx) / 1024 / dt)),
          };
        } else {
          netCache = { at: now, rxKB: 0, txKB: 0 };
        }
        prevNet = { at: now, rx, tx };
        resolve(netCache);
      });
    });
    return _netPending;
  }
  function getLocalIp() {
    const ifaces = os.networkInterfaces();
    for (const name of Object.keys(ifaces)) {
      for (const ni of ifaces[name] || []) {
        if (ni.family === 'IPv4' && !ni.internal) return ni.address;
      }
    }
    return '127.0.0.1';
  }
  ipcMain.handle('sys:stats', async () => {
    const cpu = readCpuPct();
    const totalMem = os.totalmem();
    const [mem, batt, disk, net] = await Promise.all([
      readMacMemoryStats(totalMem),
      readBattery(),
      readDiskStats(),
      readNetStats(),
    ]);
    const memPct = Math.round((mem.used / Math.max(1, totalMem)) * 100);
    const cpus = os.cpus();
    const rawModel = (cpus[0]?.model || '').replace(/\s+/g, ' ').trim();
    const chip = rawModel.replace(/\(R\)|\(TM\)|CPU.*/gi, '').trim().slice(0, 18) || process.arch;
    const loads = os.loadavg().map(v => +v.toFixed(1));
    return {
      cpu,
      chip,
      load1: loads[0],
      load5: loads[1],
      load15: loads[2],
      memPct,
      memUsedGB: +(mem.used / 1073741824).toFixed(1),
      memCachedGB: +(mem.cached / 1073741824).toFixed(1),
      memTotalGB: Math.round(totalMem / 1073741824),
      diskPct: disk.pct,
      diskUsedGB: disk.usedGB,
      diskTotalGB: disk.totalGB,
      diskFreeGB: disk.freeGB,
      netRxKB: net.rxKB,
      netTxKB: net.txKB,
      localIp: getLocalIp(),
      battPct: batt.pct,
      charging: batt.charging,
      uptimeMin: Math.floor(os.uptime() / 60),
      cores: cpus.length,
      arch: process.arch,
    };
  });
  Object.assign(ctx, { DASH_MAP, iconCacheDir, cachePageFavicon, mediaClock, findManifestDir });
}

module.exports = { initIpc };

'use strict';
const { app, ipcMain, nativeImage, dialog } = require('electron');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const { pathToFileURL, fileURLToPath } = require('url');
const { rootDomainOf } = require('../shared/site-key');

const SRC_DIR = path.join(__dirname, '..');

function registerIconsIpc(ctx, { fetchBuf }) {
  const DASH_CDN = 'https://cdn.jsdelivr.net/gh/homarr-labs/dashboard-icons';
  const DASH_MAP = { 'youtu.be':'youtube','twitter.com':'x','t.me':'telegram','mail.google.com':'gmail',
    'drive.google.com':'google-drive','calendar.google.com':'google-calendar','music.youtube.com':'youtube-music',
    'gemini.google.com':'google-gemini','chat.deepseek.com':'deepseek','platform.deepseek.com':'deepseek',
    'api-docs.deepseek.com':'deepseek','claude.ai':'claude-ai',
    'chat.openai.com':'chatgpt','bing.com':'microsoft-bing','cn.bing.com':'microsoft-bing',
    'douyin.com':'tiktok','mi.com':'xiaomi-global','vmall.com':'huawei','huggingface.co':'hugging-face',
    'kimi.com':'kimi-ai','vuejs.org':'vue-js','react.dev':'reactjs','tailwindcss.com':'tailwind',
    'typescriptlang.org':'typescript','brew.sh':'homebrew','store.steampowered.com':'steam',
    'epicgames.com':'epic-games','npmjs.com':'npm','developer.mozilla.org':'firefox',
    'addons.mozilla.org':'firefox','outlook.live.com':'microsoft-outlook','learn.microsoft.com':'microsoft',
    'marketplace.visualstudio.com':'visual-studio-code','wise.com':'wise-moneytransfer',
    '7-zip.org':'7zip','audacityteam.org':'audacity','feishu.cn':'lark' };
  const SUB_ALIAS_PREFIX = /^(?:platform|api|api-docs|docs|console|dev|developer|app|cloud|studio|open)\./;
  const iconMem = new Map(); // host -> Promise<result|null>
  function dashNameFor(host) {
    const h = host.toLowerCase().replace(/^www\./, '');
    if (DASH_MAP[h]) return DASH_MAP[h];
    const root = rootDomainOf('https://' + h);
    if (root && DASH_MAP[root]) return DASH_MAP[root];
    if (root && DASH_MAP['chat.' + root]) return DASH_MAP['chat.' + root];
    const p = h.split('.'), cc = new Set(['com.cn','net.cn','org.cn','co.uk','com.tw','com.hk','co.jp']);
    let apex = '';
    if (p.length === 2) apex = p[0];
    else if (p.length === 3 && cc.has(p[1] + '.' + p[2])) apex = p[0];
    else if (SUB_ALIAS_PREFIX.test(h) && root) apex = root.split('.')[0];
    else return null;
    return /^[a-z0-9][a-z0-9-]*$/.test(apex) ? apex : null;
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
        const isSvg = /\.svg(?:$|[?#])/i.test(href) || /image\/svg\+xml/i.test(tag);
        let area = /apple-touch/i.test(tag) ? 180 * 180 : isSvg ? 512 * 512 : 0;
        for (const m of sizes.matchAll(/(\d+)x(\d+)/g)) area = Math.max(area, +m[1] * +m[2]);
        try { out.push({ href: new URL(href, pageUrl).href, area, isSvg }); } catch {}
      }
      const manHref = (html.match(/<link[^>]+rel\s*=\s*["']manifest["'][^>]*>/i) || [])[0];
      const manUrl = manHref && (manHref.match(/href\s*=\s*["']([^"']+)["']/i) || [])[1];
      for (const cand of [manUrl, '/manifest.json', '/manifest.webmanifest'].filter(Boolean)) {
        try {
          const mBuf = await fetchBuf(new URL(cand, pageUrl).href, 3000);
          if (!mBuf) continue;
          const man = JSON.parse(mBuf.toString('utf8'));
          for (const ic of man.icons || []) {
            const isSvg = /\.svg(?:$|[?#])/i.test(String(ic.src || '')) || /image\/svg\+xml/i.test(String(ic.type || ''));
            let area = isSvg ? 512 * 512 : 192 * 192;
            for (const m of String(ic.sizes || '').matchAll(/(\d+)x(\d+)/g)) area = Math.max(area, +m[1] * +m[2]);
            if (/any/i.test(ic.sizes || '')) area = 512 * 512;
            out.push({ href: new URL(ic.src, pageUrl).href, area, isSvg });
          }
          break;
        } catch {}
      }
    }
    out.push({ href: `${origin}/favicon.ico`, area: 32 * 32, isSvg: false });
    return out.sort((a, b) => (!!b.isSvg - !!a.isSvg) || (b.area - a.area));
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
  const ICON_CACHE_VER = 10;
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
    const m = bundledManifest[host] || bundledManifest[bare] || (allowFallback && root && (bundledManifest[root] || bundledManifest['chat.' + root]));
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
      const isMonoSvg = (buf) => {
        try {
          const txt = buf.toString('utf8', 0, 65536);
          const re = /(?:fill|stop-color|stroke)\s*[:=]\s*["']?([^"';)}\s]+)/gi;
          let m;
          while ((m = re.exec(txt)) !== null) {
            const rgb = parseColorStr(m[1]);
            if (!rgb) continue;
            const [, s, l] = rgbToHsl(rgb[0], rgb[1], rgb[2]);
            if (s > 0.2 && l > 0.1 && l < 0.9) return false;
          }
          return true;
        } catch { return false; }
      };
      const cands = (await siteIconCandidates(pageUrl).catch(() => [])).slice(0, 16);
      const results = await Promise.all(cands.map(async cand => {
        const buf = await fetchBuf(cand.href, 3500);
        if (!buf) return null;
        const size = imageSize(buf);
        if (!size || (size.kind !== 'svg' && Math.min(size.w, size.h) < 16)) return null;
        const side = size.kind === 'svg' ? 512 : Math.min(size.w, size.h);
        return { buf, size, side };
      }));
      let bestSiteSvg = null, bestSiteHd = null, fallbackHit = null;
      for (const hit of results) {
        if (!hit) continue;
        if (hit.size.kind === 'svg') {
          if (!bestSiteSvg || (isMonoSvg(bestSiteSvg.buf) && !isMonoSvg(hit.buf))) bestSiteSvg = hit;
        } else if (hit.side >= 96) {
          if (!bestSiteHd || hit.side > bestSiteHd.side) bestSiteHd = hit;
        } else if (!fallbackHit || hit.side > fallbackHit.side) {
          fallbackHit = hit;
        }
      }
      if (bestSiteSvg && !isMonoSvg(bestSiteSvg.buf)) return save(bestSiteSvg.buf, bestSiteSvg.size, 'site');
      const bundledFallback = bundledIcon(host, true);
      if (bundledFallback && bundledFallback.source !== 'bundled:site') return bundledFallback;
      const name = dashNameFor(host);
      if (name) {
        const svg = await accept(`${DASH_CDN}/svg/${name}.svg`, 'dashboard-svg', 0);
        if (svg) return svg;
        const png = await accept(`${DASH_CDN}/png/${name}.png`, 'dashboard-png', 96);
        if (png) return png;
      }
      if (bestSiteSvg) return save(bestSiteSvg.buf, bestSiteSvg.size, 'site');
      if (bestSiteHd) return save(bestSiteHd.buf, bestSiteHd.size, 'site');
      if (bundledFallback) return bundledFallback;
      const hdFallbacks = [
        `https://t1.gstatic.cn/faviconV2?client=SOCIAL&type=FAVICON&fallback_opts=TYPE,SIZE,URL&url=${encodeURIComponent(pageUrl)}&size=256`,
        `https://www.google.com/s2/favicons?domain=${host}&sz=256`,
      ];
      for (const u of hdFallbacks) {
        const hd = await accept(u, 'hd-fallback', 96);
        if (hd) return hd;
      }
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

  Object.assign(ctx, { DASH_MAP, iconCacheDir, cachePageFavicon });
}

module.exports = { registerIconsIpc };

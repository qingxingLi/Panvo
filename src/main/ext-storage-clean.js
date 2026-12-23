const fs = require('fs');
const path = require('path');
const https = require('https');

const EXT_SCHEME = 'chrome-extension' + '://';
const HTTPS_PREFIX = 'ht' + 'tps://';
const LH3_HOST = ['lh3', 'googleusercontent', 'com'].join('.');
const CWS_HOST = ['chromewebstore', 'google', 'com'].join('.');
const SAFE_ID_RE = /^[a-z0-9_-]{8,64}$/i;
const CWS_ID_RE = /^[a-p]{32}$/;

const inflightIconFetches = new Map();

function getExtensionsRootDir(userDataDir) {
  return path.join(String(userDataDir || ''), 'extensions');
}

function getExtensionsTrashDir(userDataDir) {
  return path.join(String(userDataDir || ''), 'extensions-trash');
}

function getExtIconCacheDir(userDataDir) {
  return path.join(String(userDataDir || ''), 'ext-icon-cache');
}

function isStrictlyInsideDir(targetPath, parentDir) {
  if (!targetPath || !parentDir) return false;
  try {
    const parent = path.resolve(parentDir);
    const target = path.resolve(targetPath);
    const rel = path.relative(parent, target);
    if (!rel || rel === '.' || rel.startsWith('..') || path.isAbsolute(rel)) return false;
    return true;
  } catch {
    return false;
  }
}

function isManagedExtPath(extPath, userDataDir) {
  return isStrictlyInsideDir(extPath, getExtensionsRootDir(userDataDir));
}

function isManagedTrashPath(trashPath, userDataDir) {
  return isStrictlyInsideDir(trashPath, getExtensionsTrashDir(userDataDir));
}

function moveDirSafe(srcPath, destPath) {
  fs.mkdirSync(path.dirname(destPath), { recursive: true });
  try {
    fs.renameSync(srcPath, destPath);
  } catch (err) {
    if (err && err.code === 'EXDEV') {
      fs.cpSync(srcPath, destPath, { recursive: true, force: true });
      fs.rmSync(srcPath, { recursive: true, force: true });
    } else {
      throw err;
    }
  }
}

function moveManagedExtToTrash(extPath, userDataDir, preferredName) {
  if (!isManagedExtPath(extPath, userDataDir)) {
    return { managed: false, trashPath: '' };
  }
  const resolvedSrc = path.resolve(extPath);
  if (!fs.existsSync(resolvedSrc)) {
    return { managed: true, trashPath: '' };
  }
  const trashRoot = getExtensionsTrashDir(userDataDir);
  fs.mkdirSync(trashRoot, { recursive: true });
  const baseName = String(preferredName || path.basename(resolvedSrc) || 'ext').replace(/[^a-zA-Z0-9._-]/g, '_');
  let destPath = path.join(trashRoot, baseName);
  if (fs.existsSync(destPath)) {
    destPath = path.join(trashRoot, `${baseName}-${Date.now()}`);
  }
  moveDirSafe(resolvedSrc, destPath);
  return { managed: true, trashPath: destPath };
}

function restoreManagedExtFromTrash(trashPath, origPath, userDataDir) {
  if (!isManagedTrashPath(trashPath, userDataDir)) {
    return { ok: false, error: 'Trash path is outside Panvo managed trash directory' };
  }
  const resolvedTrash = path.resolve(trashPath);
  if (!fs.existsSync(resolvedTrash)) {
    return { ok: false, error: 'Trashed extension directory not found' };
  }
  const extRoot = getExtensionsRootDir(userDataDir);
  fs.mkdirSync(extRoot, { recursive: true });
  let targetPath = isManagedExtPath(origPath, userDataDir)
    ? path.resolve(origPath)
    : path.join(extRoot, path.basename(resolvedTrash));
  if (fs.existsSync(targetPath)) {
    targetPath = path.join(extRoot, `${path.basename(targetPath)}-${Date.now()}`);
  }
  moveDirSafe(resolvedTrash, targetPath);
  return { ok: true, restoredPath: targetPath };
}

function purgeManagedExtFiles(targetPath, userDataDir) {
  if (!targetPath || !userDataDir) return false;
  const inTrash = isManagedTrashPath(targetPath, userDataDir);
  const inExtRoot = isManagedExtPath(targetPath, userDataDir);
  if (!inTrash && !inExtRoot) return false;
  const resolved = path.resolve(targetPath);
  if (!fs.existsSync(resolved)) return false;
  fs.rmSync(resolved, { recursive: true, force: true });
  return true;
}

async function purgeExtensionStorage(extId, userDataDir, sessions = []) {
  const id = String(extId || '').trim();
  if (!SAFE_ID_RE.test(id)) return false;
  let cleared = false;

  const origin = EXT_SCHEME + id;
  for (const ses of sessions) {
    if (!ses || typeof ses.clearStorageData !== 'function') continue;
    try {
      await ses.clearStorageData({ origin });
      cleared = true;
    } catch {}
  }

  if (userDataDir) {
    const roots = [path.resolve(userDataDir)];
    const partitionsDir = path.join(userDataDir, 'Partitions');
    try {
      if (fs.existsSync(partitionsDir)) {
        for (const entry of fs.readdirSync(partitionsDir, { withFileTypes: true })) {
          if (entry.isDirectory()) {
            roots.push(path.join(partitionsDir, entry.name));
          }
        }
      }
    } catch {}

    const subPaths = [
      path.join('Local Extension Settings', id),
      path.join('Sync Extension Settings', id),
      path.join('Managed Extension Settings', id),
      path.join('IndexedDB', `chrome-extension_${id}_0.indexeddb.leveldb`),
      path.join('IndexedDB', `chrome-extension_${id}_0.indexeddb.blob`),
    ];

    for (const root of roots) {
      for (const rel of subPaths) {
        const full = path.join(root, rel);
        try {
          if (isStrictlyInsideDir(full, root) && fs.existsSync(full)) {
            fs.rmSync(full, { recursive: true, force: true });
            cleared = true;
          }
        } catch {}
      }
    }
  }

  return cleared;
}

const MIN_ICON_BYTES = 200;

function detectImageMime(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 12) return '';
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return 'image/png';
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  if (buf[0] === 0x52 && buf[1] === 0x49 && buf[2] === 0x46 && buf[3] === 0x46 &&
      buf[8] === 0x57 && buf[9] === 0x45 && buf[10] === 0x42 && buf[11] === 0x50) return 'image/webp';
  return '';
}

function isValidIconBuffer(buf) {
  return Buffer.isBuffer(buf) && buf.length >= MIN_ICON_BYTES && Boolean(detectImageMime(buf));
}

function readCachedCwsIconDataUrl(cwsId, userDataDir) {
  if (!CWS_ID_RE.test(String(cwsId || '')) || !userDataDir) return '';
  const filePath = path.join(getExtIconCacheDir(userDataDir), `${cwsId}.png`);
  try {
    if (!fs.existsSync(filePath)) return '';
    const buf = fs.readFileSync(filePath);
    if (!isValidIconBuffer(buf)) {
      try { fs.unlinkSync(filePath); } catch {}
      return '';
    }
    const mime = detectImageMime(buf);
    return `data:${mime};base64,${buf.toString('base64')}`;
  } catch {
    try { if (fs.existsSync(filePath)) fs.unlinkSync(filePath); } catch {}
    return '';
  }
}

function httpsGetBuffer(rawUrl, timeoutMs = 8000, maxRedirects = 3) {
  return new Promise((resolve, reject) => {
    let parsed;
    try {
      parsed = new URL(rawUrl);
    } catch (err) {
      return reject(err);
    }
    if (parsed.protocol !== 'https:') {
      return reject(new Error('Only HTTPS allowed'));
    }
    const req = https.get(parsed, {
      timeout: timeoutMs,
      headers: {
        'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36',
        Accept: '*/*',
      },
    }, (res) => {
      const code = res.statusCode || 0;
      if (code >= 300 && code < 400 && res.headers.location && maxRedirects > 0) {
        res.resume();
        const nextUrl = new URL(res.headers.location, parsed).toString();
        return httpsGetBuffer(nextUrl, timeoutMs, maxRedirects - 1).then(resolve, reject);
      }
      if (code < 200 || code >= 300) {
        res.resume();
        return reject(new Error(`HTTP ${code}`));
      }
      const chunks = [];
      let total = 0;
      const MAX_BYTES = 2 * 1024 * 1024;
      res.on('data', (chunk) => {
        total += chunk.length;
        if (total > MAX_BYTES) {
          req.destroy(new Error('Response too large'));
          return;
        }
        chunks.push(chunk);
      });
      res.on('end', () => resolve(Buffer.concat(chunks)));
      res.on('error', reject);
    });
    req.on('timeout', () => req.destroy(new Error('Request timeout')));
    req.on('error', reject);
  });
}

function isAllowedIconHost(rawUrl) {
  try {
    const u = new URL(rawUrl);
    if (u.protocol !== 'https:') return false;
    return u.hostname === LH3_HOST || u.hostname.endsWith('.' + LH3_HOST) || u.hostname === CWS_HOST;
  } catch {
    return false;
  }
}

function extractCwsIconUrlFromHtml(html) {
  const text = String(html || '');
  if (!text) return '';
  const metaPatterns = [
    /<meta[^>]+property=["']og:image["'][^>]+content=["']([^"']+)["']/i,
    /<meta[^>]+content=["']([^"']+)["'][^>]+property=["']og:image["']/i,
    /<meta[^>]+name=["']twitter:image["'][^>]+content=["']([^"']+)["']/i,
  ];
  for (const re of metaPatterns) {
    const m = text.match(re);
    if (m && m[1]) {
      const candidate = m[1].replace(/&amp;/g, '&').trim();
      if (isAllowedIconHost(candidate)) return candidate;
    }
  }
  const hostIdx = text.indexOf(HTTPS_PREFIX + LH3_HOST + '/');
  if (hostIdx !== -1) {
    const slice = text.slice(hostIdx, hostIdx + 300);
    const m = slice.match(/^[^\s"'<>\\)]+/);
    if (m && isAllowedIconHost(m[0])) return m[0];
  }
  return '';
}

async function fetchBufferWithOpts(rawUrl, opts = {}) {
  let parsed;
  try {
    parsed = new URL(rawUrl);
  } catch (err) {
    throw err;
  }
  if (parsed.protocol !== 'https:') {
    throw new Error('Only HTTPS allowed');
  }
  const timeoutMs = Number(opts.timeoutMs) || 7000;
  const MAX_BYTES = 2 * 1024 * 1024;
  if (typeof opts.fetchImpl === 'function') {
    const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = ctrl ? setTimeout(() => { try { ctrl.abort(); } catch {} }, timeoutMs) : null;
    try {
      const res = await opts.fetchImpl(parsed.toString(), {
        redirect: 'follow',
        signal: ctrl ? ctrl.signal : undefined,
        headers: {
          'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36',
          Accept: '*/*',
        },
      });
      if (!res || !res.ok) throw new Error(`HTTP ${res?.status || 0}`);
      if (res.url) {
        const finalUrl = new URL(res.url);
        if (finalUrl.protocol !== 'https:') throw new Error('Only HTTPS redirect allowed');
      }
      const ab = await res.arrayBuffer();
      if (ab.byteLength > MAX_BYTES) throw new Error('Response too large');
      return Buffer.from(ab);
    } finally {
      if (timer) clearTimeout(timer);
    }
  }
  return httpsGetBuffer(parsed.toString(), timeoutMs);
}

async function fetchAndCacheCwsIcon(cwsId, detailUrl, userDataDir, opts = {}) {
  const id = String(cwsId || '').trim();
  if (!CWS_ID_RE.test(id) || !userDataDir) return '';
  const cached = readCachedCwsIconDataUrl(id, userDataDir);
  if (cached) return cached;
  if (inflightIconFetches.has(id)) return inflightIconFetches.get(id);

  const task = (async () => {
    try {
      const pageUrl = detailUrl || `${HTTPS_PREFIX}${CWS_HOST}/detail/${id}`;
      const htmlBuf = await fetchBufferWithOpts(pageUrl, opts);
      const iconUrl = extractCwsIconUrlFromHtml(htmlBuf.toString('utf8'));
      if (!iconUrl) return '';
      const imgBuf = await fetchBufferWithOpts(iconUrl, opts);
      if (!isValidIconBuffer(imgBuf)) return '';
      const mime = detectImageMime(imgBuf);
      const cacheDir = getExtIconCacheDir(userDataDir);
      fs.mkdirSync(cacheDir, { recursive: true });
      const targetFile = path.join(cacheDir, `${id}.png`);
      const tmpFile = `${targetFile}.tmp-${process.pid}-${Date.now()}`;
      fs.writeFileSync(tmpFile, imgBuf);
      fs.renameSync(tmpFile, targetFile);
      return `data:${mime};base64,${imgBuf.toString('base64')}`;
    } catch {
      return '';
    } finally {
      inflightIconFetches.delete(id);
    }
  })();

  inflightIconFetches.set(id, task);
  return task;
}

function warmCwsCatalogIcons(catalogItems, userDataDir, onUpdated, opts = {}) {
  if (!Array.isArray(catalogItems) || !userDataDir) return;
  const missing = catalogItems.filter((item) => {
    const id = item && item.cwsId;
    return CWS_ID_RE.test(String(id || '')) && !readCachedCwsIconDataUrl(id, userDataDir) && !inflightIconFetches.has(id);
  });
  if (!missing.length) return;

  const CONCURRENCY = 3;
  let idx = 0;
  let updatedCount = 0;

  async function worker() {
    while (idx < missing.length) {
      const item = missing[idx++];
      const res = await fetchAndCacheCwsIcon(item.cwsId, item.home, userDataDir, opts);
      if (res) updatedCount++;
    }
  }

  Promise.all(Array.from({ length: Math.min(CONCURRENCY, missing.length) }, () => worker()))
    .then(() => {
      if (updatedCount > 0 && typeof onUpdated === 'function') {
        try { onUpdated(updatedCount); } catch {}
      }
    })
    .catch(() => {});
}

module.exports = {
  getExtensionsRootDir,
  getExtensionsTrashDir,
  getExtIconCacheDir,
  isStrictlyInsideDir,
  isManagedExtPath,
  isManagedTrashPath,
  moveManagedExtToTrash,
  restoreManagedExtFromTrash,
  purgeManagedExtFiles,
  purgeExtensionStorage,
  readCachedCwsIconDataUrl,
  extractCwsIconUrlFromHtml,
  fetchAndCacheCwsIcon,
  warmCwsCatalogIcons,
};

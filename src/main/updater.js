// Panvo GitHub Releases update checker & auto-notification helper (zero dependencies)
const crypto = require('crypto');
const fs = require('fs');

const PLACEHOLDER_OWNERS = new Set([
  'your-username',
  'your_username',
  'your-github-username',
  'your_github_username',
  'owner',
  'example',
]);

/**
 * Normalize a version string like "V1.0", "v1.0.0", "1.2.3-beta.1" into comparable parts.
 */
function parseVersion(raw) {
  const cleaned = String(raw || '').trim().replace(/^[vV]\s*/, '');
  const m = cleaned.match(/^(\d+)(?:\.(\d+))?(?:\.(\d+))?(?:-([0-9A-Za-z.-]+))?/);
  if (!m) return null;
  return {
    major: Number(m[1]) || 0,
    minor: Number(m[2] ?? 0) || 0,
    patch: Number(m[3] ?? 0) || 0,
    prerelease: m[4] ? m[4].split('.') : [],
    normalized: `${Number(m[1]) || 0}.${Number(m[2] ?? 0) || 0}.${Number(m[3] ?? 0) || 0}${m[4] ? '-' + m[4] : ''}`,
  };
}

/**
 * Format a semver version for user-facing display (e.g., "1.0.0" -> "V1.0", "1.0.2" -> "V1.0.2").
 */
function formatDisplayVersion(raw) {
  const p = parseVersion(raw);
  if (!p) return raw ? `V${String(raw).replace(/^[vV]/, '')}` : 'V1.0';
  const base = p.patch === 0 ? `V${p.major}.${p.minor}` : `V${p.major}.${p.minor}.${p.patch}`;
  return p.prerelease.length ? `${base}-${p.prerelease.join('.')}` : base;
}

/**
 * Compare two versions: returns 1 if a > b, -1 if a < b, 0 if equal.
 */
function compareVersions(a, b) {
  const pa = parseVersion(a);
  const pb = parseVersion(b);
  if (!pa && !pb) return 0;
  if (!pa) return -1;
  if (!pb) return 1;
  if (pa.major !== pb.major) return pa.major > pb.major ? 1 : -1;
  if (pa.minor !== pb.minor) return pa.minor > pb.minor ? 1 : -1;
  if (pa.patch !== pb.patch) return pa.patch > pb.patch ? 1 : -1;
  if (pa.prerelease.length === 0 && pb.prerelease.length === 0) return 0;
  if (pa.prerelease.length === 0) return 1;
  if (pb.prerelease.length === 0) return -1;
  const len = Math.max(pa.prerelease.length, pb.prerelease.length);
  for (let i = 0; i < len; i++) {
    const sa = pa.prerelease[i];
    const sb = pb.prerelease[i];
    if (sa === undefined) return -1;
    if (sb === undefined) return 1;
    const na = /^\d+$/.test(sa) ? Number(sa) : null;
    const nb = /^\d+$/.test(sb) ? Number(sb) : null;
    if (na !== null && nb !== null) {
      if (na !== nb) return na > nb ? 1 : -1;
    } else if (sa !== sb) {
      return sa > sb ? 1 : -1;
    }
  }
  return 0;
}

/**
 * Parse "owner/repo" from a GitHub slug or URL.
 */
function parseGitHubRepo(raw) {
  if (!raw) return '';
  const input = typeof raw === 'object' ? (raw.url || '') : String(raw);
  const trimmed = input.trim();
  if (!trimmed) return '';
  const slugMatch = trimmed.match(/^([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+?)(?:\.git)?\/?$/);
  if (slugMatch) return `${slugMatch[1]}/${slugMatch[2]}`;
  const urlMatch = trimmed.match(/github\.com[:/]([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+?)(?:\.git)?(?:[/?#].*)?$/i);
  if (urlMatch) return `${urlMatch[1]}/${urlMatch[2]}`;
  return '';
}

function isPlaceholderRepo(slug) {
  if (!slug) return true;
  const [owner] = slug.split('/');
  return !owner || PLACEHOLDER_OWNERS.has(owner.toLowerCase());
}

function pickMacDownloadAsset(assets, arch = process.arch) {
  if (!Array.isArray(assets) || !assets.length) return '';
  const macAssets = assets.filter(a => a && a.browser_download_url && /\.(dmg|zip|pkg)$/i.test(a.name || '') && !/win(?:32|64)?[-_.]/i.test(a.name || ''));
  if (!macAssets.length) return '';
  const archPatterns = arch === 'arm64'
    ? [/arm64|apple-?silicon|aarch64/i, /universal/i]
    : [/x64|x86_64|intel/i, /universal/i];
  for (const rx of archPatterns) {
    const dmg = macAssets.find(a => /\.dmg$/i.test(a.name) && rx.test(a.name));
    if (dmg) return dmg.browser_download_url;
    const any = macAssets.find(a => rx.test(a.name));
    if (any) return any.browser_download_url;
  }
  const anyDmg = macAssets.find(a => /\.dmg$/i.test(a.name));
  return (anyDmg || macAssets[0]).browser_download_url || '';
}

function pickWinDownloadAsset(assets, arch = process.arch) {
  if (!Array.isArray(assets) || !assets.length) return '';
  const winAssets = assets.filter(a => {
    const n = a && a.browser_download_url ? String(a.name || '') : '';
    if (!n || /\.(dmg|pkg)$/i.test(n)) return false;
    if (/\.(exe|msi)$/i.test(n)) return true;
    return /\.zip$/i.test(n) && /win(?:32|64)?|windows/i.test(n);
  });
  if (!winAssets.length) return '';
  const archPatterns = arch === 'arm64'
    ? [/arm64|aarch64/i]
    : [/x64|win64|x86_64|amd64/i];
  for (const rx of archPatterns) {
    const inst = winAssets.find(a => /\.(exe|msi)$/i.test(a.name) && rx.test(a.name));
    if (inst) return inst.browser_download_url;
    const zip = winAssets.find(a => /\.zip$/i.test(a.name) && rx.test(a.name));
    if (zip) return zip.browser_download_url;
  }
  const compatible = arch === 'arm64'
    ? winAssets
    : winAssets.filter(a => !/arm64|aarch64/i.test(a.name || ''));
  if (!compatible.length) return '';
  const anyInst = compatible.find(a => /\.(exe|msi)$/i.test(a.name));
  return (anyInst || compatible[0]).browser_download_url || '';
}

function pickDownloadAsset(assets, { platform = process.platform, arch = process.arch } = {}) {
  if (platform === 'win32') return pickWinDownloadAsset(assets, arch);
  return pickMacDownloadAsset(assets, arch);
}

function pickChecksumAsset(assets, downloadUrl = '') {
  if (!Array.isArray(assets) || !assets.length) return '';
  const dlName = downloadUrl ? decodeURIComponent(downloadUrl.split('/').pop() || '') : '';
  if (dlName) {
    const exact = assets.find(a => a && a.browser_download_url && a.name === `${dlName}.sha256`);
    if (exact) return exact.browser_download_url;
  }
  const generic = assets.find(a => a && a.browser_download_url && /(?:sha256sums|\.sha256(?:sum)?)$/i.test(a.name || ''));
  return generic ? generic.browser_download_url : '';
}

function verifyFileSha256(filePath, expectedHex) {
  const expected = String(expectedHex || '').trim().toLowerCase().split(/\s+/)[0];
  if (!/^[a-f0-9]{64}$/.test(expected)) {
    return { ok: false, actual: '', expected, error: 'Invalid SHA-256 digest format' };
  }
  const actual = crypto.createHash('sha256').update(fs.readFileSync(filePath)).digest('hex');
  return { ok: actual === expected, actual, expected };
}

function createUpdater({ currentVersion, defaultRepo, fetchImpl, logger, getStore, onUpdateAvailable }) {
  const parsedDefault = parseGitHubRepo(defaultRepo);
  let _checking = false;
  let _state = {
    status: 'idle', // idle | checking | available | up-to-date | unconfigured | error
    currentVersion: currentVersion || '1.0.0',
    displayVersion: formatDisplayVersion(currentVersion || '1.0.0'),
    latestVersion: '',
    latestDisplayVersion: '',
    tagName: '',
    releaseName: '',
    releaseNotes: '',
    releaseUrl: '',
    downloadUrl: '',
    checksumUrl: '',
    publishedAt: '',
    repo: parsedDefault,
    checkedAt: 0,
    error: '',
  };

  function getEffectiveRepo(override) {
    const storeRepo = getStore ? parseGitHubRepo(getStore()?.settings?.updateRepo) : '';
    return parseGitHubRepo(override) || storeRepo || parsedDefault;
  }

  function getState() {
    const repo = getEffectiveRepo();
    return { ..._state, repo };
  }

  async function fetchJson(url, timeoutMs = 10000) {
    const fn = fetchImpl || globalThis.fetch;
    if (typeof fn !== 'function') throw new Error('Network fetch unavailable');
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
    try {
      const res = await fn(url, {
        headers: {
          'Accept': 'application/vnd.github+json',
          'User-Agent': `Panvo/${currentVersion || '1.0.0'}`,
          'X-GitHub-Api-Version': '2022-11-28',
        },
        signal: controller ? controller.signal : undefined,
      });
      const text = await res.text();
      let data = null;
      try { data = text ? JSON.parse(text) : null; } catch {}
      return { ok: res.ok, status: res.status, data, statusText: res.statusText };
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  async function checkForUpdates({ manual = false, repoOverride = '' } = {}) {
    const repo = getEffectiveRepo(repoOverride);
    if (!repo || isPlaceholderRepo(repo)) {
      _state = {
        ..._state,
        status: 'unconfigured',
        repo: repo || '',
        checkedAt: Date.now(),
        error: '尚未配置有效的 GitHub 仓库地址（owner/repo），请在下方填写后再检查更新。',
      };
      return getState();
    }
    if (_checking) return getState();
    _checking = true;
    _state = { ..._state, status: 'checking', repo, error: '' };
    logger?.info?.('updater', 'Checking GitHub for updates', { repo, manual, currentVersion });

    try {
      let release = null;
      let fallbackTag = null;
      const latestRes = await fetchJson(`https://api.github.com/repos/${repo}/releases/latest`);
      if (latestRes.ok && latestRes.data && latestRes.data.tag_name) {
        release = latestRes.data;
      } else if (latestRes.status === 404) {
        const listRes = await fetchJson(`https://api.github.com/repos/${repo}/releases?per_page=1`);
        if (listRes.ok && Array.isArray(listRes.data) && listRes.data.length > 0 && listRes.data[0].tag_name) {
          release = listRes.data[0];
        } else {
          const tagsRes = await fetchJson(`https://api.github.com/repos/${repo}/tags?per_page=1`);
          if (tagsRes.ok && Array.isArray(tagsRes.data) && tagsRes.data.length > 0 && tagsRes.data[0].name) {
            fallbackTag = tagsRes.data[0];
          } else if (tagsRes.status === 404) {
            throw new Error(`未找到 GitHub 仓库 ${repo}（请确认仓库为公开仓库且名称正确）`);
          } else {
            throw new Error(`仓库 ${repo} 尚未发布任何 Release 或版本 Tag`);
          }
        }
      } else if (latestRes.status === 403) {
        throw new Error('GitHub API 请求频率受限，请稍后再试');
      } else {
        throw new Error(`GitHub API 返回异常 (${latestRes.status})`);
      }

      const tagName = release ? release.tag_name : fallbackTag.name;
      const parsedLatest = parseVersion(tagName);
      if (!parsedLatest) {
        throw new Error(`无法解析 GitHub 版本标签：${tagName}`);
      }
      const latestVersion = parsedLatest.normalized;
      const latestDisplayVersion = formatDisplayVersion(latestVersion);
      const releaseUrl = release?.html_url || `https://github.com/${repo}/releases/tag/${encodeURIComponent(tagName)}`;
      const downloadUrl = (release && pickDownloadAsset(release.assets)) || releaseUrl;
      const checksumUrl = (release && pickChecksumAsset(release.assets, downloadUrl)) || '';
      const rawNotes = (release && typeof release.body === 'string') ? release.body.trim() : '';
      const releaseNotes = rawNotes.length > 8000 ? rawNotes.slice(0, 8000).trim() + '\n…' : rawNotes;
      const hasUpdate = compareVersions(latestVersion, currentVersion) > 0;

      _state = {
        status: hasUpdate ? 'available' : 'up-to-date',
        currentVersion,
        displayVersion: formatDisplayVersion(currentVersion),
        latestVersion,
        latestDisplayVersion,
        tagName,
        releaseName: release?.name || `Panvo ${latestDisplayVersion}`,
        releaseNotes,
        releaseUrl,
        downloadUrl,
        checksumUrl,
        publishedAt: release?.published_at || '',
        repo,
        checkedAt: Date.now(),
        error: '',
      };

      logger?.info?.('updater', 'Update check completed', {
        status: _state.status,
        currentVersion,
        latestVersion,
        repo,
      });

      const skipped = getStore ? String(getStore()?.settings?.skippedUpdateVersion || '') : '';
      if (hasUpdate && (manual || skipped !== latestVersion)) {
        if (!manual && typeof onUpdateAvailable === 'function') {
          onUpdateAvailable(getState());
        }
      }
      return getState();
    } catch (err) {
      const msg = err?.name === 'AbortError'
        ? '连接 GitHub 超时，请检查网络或代理设置'
        : (err?.message || '检查更新失败');
      _state = {
        ..._state,
        status: 'error',
        repo,
        checkedAt: Date.now(),
        error: msg,
      };
      logger?.warn?.('updater', 'Update check failed', { repo, error: msg });
      return getState();
    } finally {
      _checking = false;
    }
  }

  let _startupTimer = null;
  let _intervalTimer = null;

  function startAutoSchedule() {
    stopAutoSchedule();
    const runIfEnabled = () => {
      const s = getStore ? getStore()?.settings : null;
      if (s && s.autoCheckUpdates === false) return;
      const repo = getEffectiveRepo();
      if (!repo || isPlaceholderRepo(repo)) return;
      checkForUpdates({ manual: false }).catch(() => {});
    };
    _startupTimer = setTimeout(runIfEnabled, 12000);
    _intervalTimer = setInterval(runIfEnabled, 6 * 60 * 60 * 1000);
  }

  function stopAutoSchedule() {
    if (_startupTimer) { clearTimeout(_startupTimer); _startupTimer = null; }
    if (_intervalTimer) { clearInterval(_intervalTimer); _intervalTimer = null; }
  }

  return {
    getState,
    getEffectiveRepo,
    checkForUpdates,
    startAutoSchedule,
    stopAutoSchedule,
  };
}

module.exports = {
  parseVersion,
  formatDisplayVersion,
  compareVersions,
  parseGitHubRepo,
  isPlaceholderRepo,
  pickMacDownloadAsset,
  pickWinDownloadAsset,
  pickDownloadAsset,
  pickChecksumAsset,
  verifyFileSha256,
  createUpdater,
};

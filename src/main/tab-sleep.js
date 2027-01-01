'use strict';

const os = require('os');

const DEFAULT_SLEEP_MINUTES = 30;
const MIN_SLEEP_MINUTES = 5;
const AUDIO_THROTTLE_GRACE_MS = 2 * 60 * 1000;
const AUDIO_SLEEP_GRACE_MS = 10 * 60 * 1000;
const STANDBY_SLEEP_DELAY_MS = 30 * 1000;
const MINIMIZED_TAB_SLEEP_DELAY_MS = 3 * 60 * 1000;
const FOREGROUND_IDLE_THROTTLE_MS = 2 * 60 * 1000;
const FOREGROUND_IDLE_THROTTLE_SAVER_MS = 60 * 1000;

function resolveMaxActiveTabs(totalMemBytes = os.totalmem(), settings = null) {
  const custom = Number(settings?.maxActiveTabs);
  if (Number.isFinite(custom) && custom >= 2) return Math.floor(custom);
  const gb = (Number(totalMemBytes) || 0) / (1024 * 1024 * 1024);
  if (settings?.memorySaverMode) {
    if (gb > 0 && gb <= 8.5) return 3;
    if (gb > 0 && gb <= 16.5) return 4;
    return 5;
  }
  if (gb > 0 && gb <= 8.5) return 4;
  if (gb > 0 && gb <= 16.5) return 6;
  return 8;
}

function getStandbySleepDelayMs(settings = null) {
  return settings?.memorySaverMode ? 15 * 1000 : STANDBY_SLEEP_DELAY_MS;
}

function getMinimizedTabSleepDelayMs(settings = null) {
  return settings?.memorySaverMode ? 90 * 1000 : MINIMIZED_TAB_SLEEP_DELAY_MS;
}

function getForegroundIdleThrottleMs(settings = null) {
  return settings?.memorySaverMode ? FOREGROUND_IDLE_THROTTLE_SAVER_MS : FOREGROUND_IDLE_THROTTLE_MS;
}

function isTabDownloadProtected(t, hasActiveDownloadForWc) {
  if (!t || typeof hasActiveDownloadForWc !== 'function') return false;
  const wcId = Number(t.wcId) || Number(t.view?.webContents?.id) || 0;
  return wcId > 0 && Boolean(hasActiveDownloadForWc(wcId));
}

function isTabEligibleForSleep(t, { now, whitelist, siteKeyOf, hasActiveDownloadForWc }) {
  if (!t || t._closed || t.sleeping || t.aiManaged || t.hiddenGateway) return false;
  if (!t.url || t.url.startsWith('about:') || t.url.startsWith('data:')) return false;
  if (isTabAudioProtected(t, now, AUDIO_SLEEP_GRACE_MS)) return false;
  if (isTabDownloadProtected(t, hasActiveDownloadForWc)) return false;
  const host = typeof siteKeyOf === 'function' ? String(siteKeyOf(t.url) || '') : '';
  if (isWhitelistedForSleep(t.url, host, whitelist)) return false;
  return true;
}

function evaluateEventDrivenSleep({
  trigger,
  entries,
  focusedId,
  settings,
  siteKeyOf,
  hasActiveDownloadForWc,
  mainWindowHidden = false,
  now = Date.now(),
  targetId = null,
  totalMemBytes = os.totalmem(),
  maxActiveTabs,
}) {
  const sleepEnabled = settings?.tabSleepEnabled !== false;
  if (!sleepEnabled) return { toSleepIds: [], toThrottleIds: [] };

  const whitelist = parseSleepWhitelist(settings?.tabSleepWhitelist);
  const list = Array.from(entries || []);
  const toSleepIds = [];
  const toThrottleIds = [];

  if (trigger === 'standby') {
    for (const [id, t] of list) {
      if (!t || t._closed || t.sleeping || t.aiManaged) continue;
      if (!isTabAudioProtected(t, now, AUDIO_THROTTLE_GRACE_MS) && !isTabDownloadProtected(t, hasActiveDownloadForWc)) {
        toThrottleIds.push(id);
      }
    }
    return { toSleepIds, toThrottleIds };
  }

  if (trigger === 'suspend') {
    for (const [id, t] of list) {
      if (!t || t._closed || t.sleeping || t.aiManaged) continue;
      if (isTabEligibleForSleep(t, { now, whitelist, siteKeyOf, hasActiveDownloadForWc })) {
        toSleepIds.push(id);
      } else if (!isTabAudioProtected(t, now, AUDIO_THROTTLE_GRACE_MS) && !isTabDownloadProtected(t, hasActiveDownloadForWc)) {
        toThrottleIds.push(id);
      }
    }
    return { toSleepIds, toThrottleIds };
  }

  if (trigger === 'lock-screen') {
    for (const [id, t] of list) {
      if (!t || t._closed || t.sleeping || t.aiManaged) continue;
      const isForeground = !mainWindowHidden && Boolean(t.visible || id === focusedId);
      if (isForeground) continue;
      if (isTabEligibleForSleep(t, { now, whitelist, siteKeyOf, hasActiveDownloadForWc })) {
        toSleepIds.push(id);
      }
    }
    return { toSleepIds, toThrottleIds };
  }

  if (trigger === 'window-hidden') {
    if (targetId == null) return { toSleepIds, toThrottleIds };
    const found = list.find(([id]) => id === targetId);
    if (!found) return { toSleepIds, toThrottleIds };
    const [id, t] = found;
    const isForeground = Boolean(t?.visible || id === focusedId);
    if (!isForeground && isTabEligibleForSleep(t, { now, whitelist, siteKeyOf, hasActiveDownloadForWc })) {
      toSleepIds.push(id);
    }
    return { toSleepIds, toThrottleIds };
  }

  if (trigger === 'overflow') {
    const limit = Number.isFinite(Number(maxActiveTabs)) && Number(maxActiveTabs) >= 2
      ? Math.floor(Number(maxActiveTabs))
      : resolveMaxActiveTabs(totalMemBytes, settings);
    let activeCount = 0;
    const candidates = [];
    for (const [id, t] of list) {
      if (!t || t._closed || t.sleeping || t.aiManaged || t.hiddenGateway) continue;
      if (!t.url || t.url.startsWith('about:') || t.url.startsWith('data:')) continue;
      activeCount++;
      const isForeground = Boolean(t.visible || id === focusedId);
      if (isForeground) continue;
      if (!isTabEligibleForSleep(t, { now, whitelist, siteKeyOf, hasActiveDownloadForWc })) continue;
      candidates.push({ id, lastActiveAt: Number(t.lastActiveAt) || 0 });
    }
    const excess = activeCount - limit;
    if (excess > 0 && candidates.length > 0) {
      candidates.sort((a, b) => a.lastActiveAt - b.lastActiveAt);
      for (const c of candidates.slice(0, excess)) toSleepIds.push(c.id);
    }
    return { toSleepIds, toThrottleIds };
  }

  return { toSleepIds, toThrottleIds };
}

function isWebContentsAudible(t) {
  if (!t) return false;
  try {
    const wc = t.view && t.view.webContents;
    if (wc && !wc.isDestroyed?.() && typeof wc.isCurrentlyAudible === 'function') {
      if (wc.isCurrentlyAudible()) return true;
    }
  } catch {}
  return Boolean(t.audible);
}

function isTabAudioProtected(t, now = Date.now(), graceMs = AUDIO_SLEEP_GRACE_MS) {
  if (!t) return false;
  if (isWebContentsAudible(t)) return true;
  const lastAudibleAt = Number(t.lastAudibleAt) || 0;
  return lastAudibleAt > 0 && (now - lastAudibleAt) < graceMs;
}

function parseSleepWhitelist(raw) {
  return String(raw || '')
    .split(/[,，\s]+/)
    .map(x => x.trim().toLowerCase())
    .filter(Boolean);
}

function isWhitelistedForSleep(url, host, whitelist) {
  if (!Array.isArray(whitelist) || whitelist.length === 0) return false;
  const normHost = String(host || '').trim().toLowerCase();
  const normUrl = String(url || '').trim().toLowerCase();
  return whitelist.some(w => normHost === w || (normHost && normHost.endsWith('.' + w)) || (normUrl && normUrl.includes(w)));
}

function getSleepThresholdMs(settings) {
  const raw = Number(settings?.tabSleepMinutes);
  const mins = Number.isFinite(raw) && raw > 0 ? Math.max(MIN_SLEEP_MINUTES, raw) : DEFAULT_SLEEP_MINUTES;
  if (settings?.memorySaverMode) return Math.min(mins, MIN_SLEEP_MINUTES) * 60000;
  return mins * 60000;
}

function evaluateTabSleepTick({ entries, focusedId, settings, siteKeyOf, hasActiveDownloadForWc, mainWindowHidden = false, systemIdleMs = 0, now = Date.now() }) {
  const sleepEnabled = settings?.tabSleepEnabled !== false;
  const thresholdMs = getSleepThresholdMs(settings);
  const fgIdleThrottleMs = getForegroundIdleThrottleMs(settings);
  const idleMsNow = Math.max(0, Number(systemIdleMs) || 0);
  const foregroundIdleStage1 = !mainWindowHidden && idleMsNow >= fgIdleThrottleMs;
  const whitelist = parseSleepWhitelist(settings?.tabSleepWhitelist);

  const touchActiveIds = [];
  const touchAudibleIds = [];
  const toThrottleIds = [];
  const toUnthrottleIds = [];
  const candidates = [];

  for (const [id, t] of entries || []) {
    if (!t || t._closed) continue;
    const isForeground = !mainWindowHidden && !foregroundIdleStage1 && Boolean(t.visible || id === focusedId);
    const audibleNow = isWebContentsAudible(t);

    if (audibleNow) {
      touchAudibleIds.push(id);
      touchActiveIds.push(id);
    } else if (isForeground) {
      touchActiveIds.push(id);
    }

    const effectiveLastActiveAt = (isForeground || audibleNow) ? now : (Number(t.lastActiveAt) || 0);
    const effectiveLastAudibleAt = audibleNow ? now : (Number(t.lastAudibleAt) || 0);
    const audioProtectedForThrottle = audibleNow || (effectiveLastAudibleAt > 0 && (now - effectiveLastAudibleAt) < AUDIO_THROTTLE_GRACE_MS);
    const audioProtectedForSleep = audibleNow || (effectiveLastAudibleAt > 0 && (now - effectiveLastAudibleAt) < AUDIO_SLEEP_GRACE_MS);

    if (!t.sleeping && !t.aiManaged) {
      if (!isForeground && !audioProtectedForThrottle) {
        toThrottleIds.push(id);
      } else if (isForeground || audioProtectedForThrottle) {
        toUnthrottleIds.push(id);
      }
    }

    if (!sleepEnabled) continue;
    if (t.sleeping || t.aiManaged || t.hiddenGateway) continue;
    if (!t.url || t.url.startsWith('about:') || t.url.startsWith('data:')) continue;
    if (isForeground) continue;
    if (audioProtectedForSleep) continue;
    if (isTabDownloadProtected(t, hasActiveDownloadForWc)) continue;

    const idleMs = now - effectiveLastActiveAt;
    if (idleMs < thresholdMs) continue;

    const host = typeof siteKeyOf === 'function' ? String(siteKeyOf(t.url) || '') : '';
    if (isWhitelistedForSleep(t.url, host, whitelist)) continue;

    candidates.push({ id, lastActiveAt: effectiveLastActiveAt });
  }

  candidates.sort((a, b) => a.lastActiveAt - b.lastActiveAt);

  return {
    foregroundIdleStage1,
    touchActiveIds,
    touchAudibleIds,
    toThrottleIds,
    toUnthrottleIds,
    toSleepIds: candidates.map(c => c.id),
  };
}

module.exports = {
  DEFAULT_SLEEP_MINUTES,
  MIN_SLEEP_MINUTES,
  AUDIO_THROTTLE_GRACE_MS,
  AUDIO_SLEEP_GRACE_MS,
  STANDBY_SLEEP_DELAY_MS,
  MINIMIZED_TAB_SLEEP_DELAY_MS,
  FOREGROUND_IDLE_THROTTLE_MS,
  FOREGROUND_IDLE_THROTTLE_SAVER_MS,
  getStandbySleepDelayMs,
  getMinimizedTabSleepDelayMs,
  getForegroundIdleThrottleMs,
  resolveMaxActiveTabs,
  isWebContentsAudible,
  isTabAudioProtected,
  parseSleepWhitelist,
  isWhitelistedForSleep,
  getSleepThresholdMs,
  evaluateTabSleepTick,
  evaluateEventDrivenSleep,
};

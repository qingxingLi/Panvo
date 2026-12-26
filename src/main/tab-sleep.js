'use strict';

const DEFAULT_SLEEP_MINUTES = 30;
const MIN_SLEEP_MINUTES = 5;
const AUDIO_THROTTLE_GRACE_MS = 2 * 60 * 1000;
const AUDIO_SLEEP_GRACE_MS = 10 * 60 * 1000;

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
  return mins * 60000;
}

function evaluateTabSleepTick({ entries, focusedId, settings, siteKeyOf, now = Date.now() }) {
  const sleepEnabled = settings?.tabSleepEnabled !== false;
  const thresholdMs = getSleepThresholdMs(settings);
  const whitelist = parseSleepWhitelist(settings?.tabSleepWhitelist);

  const touchActiveIds = [];
  const touchAudibleIds = [];
  const toThrottleIds = [];
  const toUnthrottleIds = [];
  const candidates = [];

  for (const [id, t] of entries || []) {
    if (!t || t._closed) continue;
    const isForeground = Boolean(t.visible || id === focusedId);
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

    const idleMs = now - effectiveLastActiveAt;
    if (idleMs < thresholdMs) continue;

    const host = typeof siteKeyOf === 'function' ? String(siteKeyOf(t.url) || '') : '';
    if (isWhitelistedForSleep(t.url, host, whitelist)) continue;

    candidates.push({ id, lastActiveAt: effectiveLastActiveAt });
  }

  candidates.sort((a, b) => a.lastActiveAt - b.lastActiveAt);

  return {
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
  isWebContentsAudible,
  isTabAudioProtected,
  parseSleepWhitelist,
  isWhitelistedForSleep,
  getSleepThresholdMs,
  evaluateTabSleepTick,
};

'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  AUDIO_THROTTLE_GRACE_MS,
  AUDIO_SLEEP_GRACE_MS,
  resolveMaxActiveTabs,
  isTabAudioProtected,
  getSleepThresholdMs,
  evaluateTabSleepTick,
  evaluateEventDrivenSleep,
} = require('../src/main/tab-sleep');

const mkUrl = (host, path = '/') => ['https', '://', host, path].join('');

function makeTab(overrides = {}) {
  const liveAudible = overrides.liveAudible ?? false;
  return {
    url: mkUrl('example.local', '/article'),
    title: 'Example',
    visible: false,
    audible: false,
    lastAudibleAt: 0,
    lastActiveAt: 0,
    sleeping: false,
    aiManaged: false,
    hiddenGateway: false,
    view: {
      webContents: {
        isDestroyed: () => false,
        isCurrentlyAudible: () => liveAudible,
      },
    },
    ...overrides,
  };
}

function siteKeyOf(url) {
  try { return new URL(url).hostname.replace(/^www\./, '').toLowerCase(); } catch { return ''; }
}

test('strictly respects configured 30-minute tabSleepMinutes even with many open tabs', () => {
  const now = 1_000_000_000;
  const entries = [];
  for (let i = 1; i <= 12; i++) {
    entries.push([i, makeTab({ url: mkUrl(`site${i}.local`), lastActiveAt: now - 29 * 60_000 })]);
  }
  const plan29 = evaluateTabSleepTick({
    entries,
    focusedId: 99,
    settings: { tabSleepEnabled: true, tabSleepMinutes: 30, tabSleepWhitelist: '' },
    siteKeyOf,
    now,
  });
  assert.deepEqual(plan29.toSleepIds, []);

  entries[0][1].lastActiveAt = now - 31 * 60_000;
  entries[5][1].lastActiveAt = now - 30 * 60_000;
  const plan30 = evaluateTabSleepTick({
    entries,
    focusedId: 99,
    settings: { tabSleepEnabled: true, tabSleepMinutes: 30, tabSleepWhitelist: '' },
    siteKeyOf,
    now,
  });
  assert.deepEqual(plan30.toSleepIds, [1, 6]);
});

test('never sleeps background tabs playing audio (flag or live webContents) and disables throttling', () => {
  const now = 2_000_000_000;
  const entries = [
    [1, makeTab({ url: mkUrl('player1.local', '/playlist/1'), audible: true, lastActiveAt: now - 120 * 60_000 })],
    [2, makeTab({ url: mkUrl('player2.local', '/watch?v=1'), audible: false, liveAudible: true, lastActiveAt: now - 120 * 60_000 })],
    [3, makeTab({ url: mkUrl('news.local'), audible: false, lastActiveAt: now - 120 * 60_000 })],
  ];

  const plan = evaluateTabSleepTick({
    entries,
    focusedId: 99,
    settings: { tabSleepEnabled: true, tabSleepMinutes: 30, tabSleepWhitelist: '' },
    siteKeyOf,
    now,
  });

  assert.deepEqual(plan.toSleepIds, [3]);
  assert.deepEqual(plan.touchAudibleIds.sort(), [1, 2]);
  assert.deepEqual(plan.touchActiveIds.sort(), [1, 2]);
  assert.ok(plan.toUnthrottleIds.includes(1));
  assert.ok(plan.toUnthrottleIds.includes(2));
  assert.ok(!plan.toThrottleIds.includes(1));
  assert.ok(!plan.toThrottleIds.includes(2));
  assert.ok(plan.toThrottleIds.includes(3));
});

test('protects background music tabs during track-switch / buffering gaps', () => {
  const now = 3_000_000_000;
  const switchingTab = makeTab({
    url: mkUrl('radio.local', '/album/1'),
    audible: false,
    lastAudibleAt: now - 30_000,
    lastActiveAt: now - 40 * 60_000,
  });
  const pausedTab = makeTab({
    url: mkUrl('podcast.local', '/track/1'),
    audible: false,
    lastAudibleAt: now - 5 * 60_000,
    lastActiveAt: now - 40 * 60_000,
  });

  assert.equal(isTabAudioProtected(switchingTab, now, AUDIO_THROTTLE_GRACE_MS), true);
  assert.equal(isTabAudioProtected(pausedTab, now, AUDIO_THROTTLE_GRACE_MS), false);
  assert.equal(isTabAudioProtected(pausedTab, now, AUDIO_SLEEP_GRACE_MS), true);

  const plan = evaluateTabSleepTick({
    entries: [[1, switchingTab], [2, pausedTab]],
    focusedId: 99,
    settings: { tabSleepEnabled: true, tabSleepMinutes: 30, tabSleepWhitelist: '' },
    siteKeyOf,
    now,
  });

  assert.deepEqual(plan.toSleepIds, []);
  assert.ok(plan.toUnthrottleIds.includes(1));
  assert.ok(plan.toThrottleIds.includes(2));
});

test('keeps visible and focused windows active so idle time starts only after going to background', () => {
  const now = 4_000_000_000;
  const visibleTab = makeTab({ url: mkUrl('docs.local'), visible: true, lastActiveAt: now - 90 * 60_000 });
  const focusedTab = makeTab({ url: mkUrl('mail.local'), visible: false, lastActiveAt: now - 90 * 60_000 });

  const plan = evaluateTabSleepTick({
    entries: [[1, visibleTab], [2, focusedTab]],
    focusedId: 2,
    settings: { tabSleepEnabled: true, tabSleepMinutes: 30, tabSleepWhitelist: '' },
    siteKeyOf,
    now,
  });

  assert.deepEqual(plan.toSleepIds, []);
  assert.deepEqual(plan.touchActiveIds.sort(), [1, 2]);
  assert.deepEqual(plan.toThrottleIds, []);
});

test('honors disabled switch, whitelist, AI windows, and minimum 5-minute floor', () => {
  const now = 5_000_000_000;
  assert.equal(getSleepThresholdMs({ tabSleepMinutes: 1 }), 5 * 60_000);
  assert.equal(getSleepThresholdMs({ tabSleepMinutes: 30 }), 30 * 60_000);

  const entries = [
    [1, makeTab({ url: mkUrl('music.site.local', '/#/song'), lastActiveAt: now - 90 * 60_000 })],
    [2, makeTab({ url: mkUrl('sub.video.site.local', '/watch/1'), lastActiveAt: now - 90 * 60_000 })],
    [3, makeTab({ url: mkUrl('ai.local'), aiManaged: true, lastActiveAt: now - 90 * 60_000 })],
    [4, makeTab({ url: mkUrl('regular.local'), lastActiveAt: now - 90 * 60_000 })],
  ];

  const enabledPlan = evaluateTabSleepTick({
    entries,
    focusedId: 99,
    settings: { tabSleepEnabled: true, tabSleepMinutes: 30, tabSleepWhitelist: 'music.site.local, video.site.local' },
    siteKeyOf,
    now,
  });
  assert.deepEqual(enabledPlan.toSleepIds, [4]);

  const disabledPlan = evaluateTabSleepTick({
    entries,
    focusedId: 99,
    settings: { tabSleepEnabled: false, tabSleepMinutes: 30, tabSleepWhitelist: '' },
    siteKeyOf,
    now,
  });
  assert.deepEqual(disabledPlan.toSleepIds, []);
});

test('event-driven standby and lock-screen sleep respect audio, AI, and whitelist guards', () => {
  const now = 6_000_000_000;
  const entries = [
    [1, makeTab({ url: mkUrl('docs.local'), visible: true, lastActiveAt: now })],
    [2, makeTab({ url: mkUrl('music.local'), visible: false, audible: true, lastActiveAt: now })],
    [3, makeTab({ url: mkUrl('ai.local'), visible: false, aiManaged: true, lastActiveAt: now })],
    [4, makeTab({ url: mkUrl('vip.local'), visible: false, lastActiveAt: now })],
    [5, makeTab({ url: mkUrl('news.local'), visible: false, lastActiveAt: now })],
  ];

  // standby sleeps even previously visible tabs (main window is hidden/minimized), except audio/AI/whitelist
  const standbyPlan = evaluateEventDrivenSleep({
    trigger: 'standby',
    entries,
    focusedId: 1,
    settings: { tabSleepEnabled: true, tabSleepWhitelist: 'vip.local' },
    siteKeyOf,
    now,
  });
  assert.deepEqual(standbyPlan.toSleepIds, [1, 5]);

  // lock-screen only sleeps background tabs, keeping visible/focused tab ready on unlock
  const lockPlan = evaluateEventDrivenSleep({
    trigger: 'lock-screen',
    entries,
    focusedId: 1,
    settings: { tabSleepEnabled: true, tabSleepWhitelist: 'vip.local' },
    siteKeyOf,
    now,
  });
  assert.deepEqual(lockPlan.toSleepIds, [5]);
});

test('event-driven window-hidden sleeps only if target tab remains hidden and unprotected', () => {
  const now = 7_000_000_000;
  const entries = [
    [1, makeTab({ url: mkUrl('a.local'), visible: false, lastActiveAt: now - 180_000 })],
    [2, makeTab({ url: mkUrl('b.local'), visible: true, lastActiveAt: now })],
  ];
  const hiddenPlan = evaluateEventDrivenSleep({
    trigger: 'window-hidden',
    targetId: 1,
    entries,
    focusedId: 2,
    settings: { tabSleepEnabled: true },
    siteKeyOf,
    now,
  });
  assert.deepEqual(hiddenPlan.toSleepIds, [1]);

  const visiblePlan = evaluateEventDrivenSleep({
    trigger: 'window-hidden',
    targetId: 2,
    entries,
    focusedId: 2,
    settings: { tabSleepEnabled: true },
    siteKeyOf,
    now,
  });
  assert.deepEqual(visiblePlan.toSleepIds, []);
});

test('event-driven overflow evicts oldest background tabs (LRU) according to RAM tier', () => {
  const now = 8_000_000_000;
  assert.equal(resolveMaxActiveTabs(8 * 1024 ** 3), 4);
  assert.equal(resolveMaxActiveTabs(16 * 1024 ** 3), 6);
  assert.equal(resolveMaxActiveTabs(32 * 1024 ** 3), 10);

  const entries = [
    [1, makeTab({ url: mkUrl('oldest.local'), visible: false, lastActiveAt: now - 50_000 })],
    [2, makeTab({ url: mkUrl('older.local'), visible: false, lastActiveAt: now - 40_000 })],
    [3, makeTab({ url: mkUrl('recent-bg.local'), visible: false, lastActiveAt: now - 10_000 })],
    [4, makeTab({ url: mkUrl('audio-bg.local'), visible: false, audible: true, lastActiveAt: now - 90_000 })],
    [5, makeTab({ url: mkUrl('active1.local'), visible: true, lastActiveAt: now })],
    [6, makeTab({ url: mkUrl('active2.local'), visible: true, lastActiveAt: now })],
  ];
  // 6 active tabs, limit 4 => evict 2 oldest eligible background tabs (1 and 2; never audio tab 4 or visible 5/6)
  const overflowPlan = evaluateEventDrivenSleep({
    trigger: 'overflow',
    entries,
    focusedId: 5,
    settings: { tabSleepEnabled: true },
    siteKeyOf,
    now,
    maxActiveTabs: 4,
  });
  assert.deepEqual(overflowPlan.toSleepIds, [1, 2]);
});

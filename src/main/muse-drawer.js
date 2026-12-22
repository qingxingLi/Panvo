'use strict';
const { app, WebContentsView, webFrameMain, session, Menu, MenuItem, shell, clipboard, screen, nativeImage, nativeTheme, Notification } = require('electron');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const { CMD_HOST, getLocalCmdBootTag, getLocalCmdBootAt, getLocalCmdPort, isLocalCmdUrl, isLocalCmdLoopbackUrl, getLocalCmdRedirectUrl, startLocalCmdServer } = require('./local-cmd');
const { refreshAllMuseHuds, getMuseAvatarDataUrl, resolveAvatarByKey } = require('./muse-hud');
const { getSidePanelPathFromManifest } = require('./cws-crx');
const logger = require('./logger');

const SRC_DIR = path.join(__dirname, '..');

function normalizeMuseMessageText(raw) {
  return String(raw || '').replace(/\s+/g, ' ').trim();
}

function diffMuseAppendedMessages(prevSeq, curSeq) {
  const prev = Array.isArray(prevSeq) ? prevSeq : [];
  const cur = Array.isArray(curSeq) ? curSeq : [];
  if (!cur.length) return [];
  if (!prev.length) return cur.slice();
  const maxK = Math.min(prev.length, cur.length);
  for (let k = maxK; k >= 1; k--) {
    let ok = true;
    for (let i = 0; i < k; i++) {
      if (prev[prev.length - k + i] !== cur[i]) { ok = false; break; }
    }
    if (ok) return cur.slice(k);
  }
  if (cur.length > prev.length) return cur.slice(prev.length);
  if (cur.length === 1 && cur[0] !== prev[prev.length - 1]) return cur.slice();
  return [];
}

function createMuseUnreadTracker() {
  let seeded = false;
  let isPrewarm = false;
  let baseline = [];
  let busyStartSeq = null;
  let unreadCount = 0;
  let pendingSig = '';
  let pendingMsgs = [];
  let pendingStableTicks = 0;
  let lastActiveTasks = 0;
  let lastMsgCommitAt = 0;

  return {
    getUnreadCount() {
      return unreadCount;
    },
    beginMinimize({ prewarm = false } = {}) {
      seeded = false;
      isPrewarm = Boolean(prewarm);
      baseline = [];
      busyStartSeq = null;
      pendingSig = '';
      pendingMsgs = [];
      pendingStableTicks = 0;
      lastActiveTasks = 0;
      if (isPrewarm) unreadCount = 0;
    },
    reset() {
      seeded = false;
      isPrewarm = false;
      baseline = [];
      busyStartSeq = null;
      unreadCount = 0;
      pendingSig = '';
      pendingMsgs = [];
      pendingStableTicks = 0;
      lastActiveTasks = 0;
      lastMsgCommitAt = 0;
    },
    observe({ messages = [], busy = false, activeTasks = 0, now = Date.now() } = {}) {
      const cur = (Array.isArray(messages) ? messages : [])
        .map(normalizeMuseMessageText)
        .filter(t => t.length >= 2)
        .slice(-12);
      const liveTasks = Math.max(0, Number(activeTasks) || 0);
      const taskJustFinished = lastActiveTasks > 0 && liveTasks === 0;
      lastActiveTasks = liveTasks;
      // Only use UI streaming state (busy) to debounce replies; persistent Gateway activeTasks
      // must never deadlock unread detection or prewarm baseline seeding.
      const isStreaming = Boolean(busy);

      if (!seeded) {
        if (isPrewarm) {
          // Cold-start prewarm: wait until not streaming & rendered, then silently seed baseline (never notify on history)
          if (isStreaming) return { unreadCount, delta: 0, notify: null };
          const sig = cur.join('\u0001');
          if (sig !== pendingSig) {
            pendingSig = sig;
            pendingStableTicks = 1;
            return { unreadCount, delta: 0, notify: null };
          }
          pendingStableTicks++;
          if (pendingStableTicks >= 2) {
            baseline = cur.slice();
            seeded = true;
            pendingSig = '';
            pendingStableTicks = 0;
          }
          return { unreadCount, delta: 0, notify: null };
        }
        if (isStreaming) {
          // User minimized right while Muse was already replying: capture pre-reply baseline so the finished reply counts as +1
          if (busyStartSeq === null) {
            busyStartSeq = cur.slice();
          } else if (cur.length > busyStartSeq.length) {
            baseline = busyStartSeq.slice();
            seeded = true;
            busyStartSeq = null;
          } else if (
            cur.length > 0
            && cur.length === busyStartSeq.length
            && cur[cur.length - 1] !== busyStartSeq[busyStartSeq.length - 1]
          ) {
            baseline = busyStartSeq.slice(0, -1);
            seeded = true;
            busyStartSeq = null;
          }
          return { unreadCount, delta: 0, notify: null };
        }
        if (busyStartSeq !== null) {
          // Finished replying between minimize and first idle tick
          const lastChanged = cur.length > 0
            && cur.length === busyStartSeq.length
            && cur[cur.length - 1] !== busyStartSeq[busyStartSeq.length - 1];
          baseline = lastChanged ? busyStartSeq.slice(0, -1) : busyStartSeq.slice();
          seeded = true;
          busyStartSeq = null;
          // Fall through to evaluate `cur` against `baseline`
        } else {
          baseline = cur.slice();
          seeded = true;
          return { unreadCount, delta: 0, notify: null };
        }
      }

      if (!cur.length) {
        if (taskJustFinished && !isPrewarm && now - lastMsgCommitAt > 3000) {
          return { unreadCount, delta: 0, notify: { reason: 'task_done', delta: 0, unreadCount, preview: '' } };
        }
        return { unreadCount, delta: 0, notify: null };
      }

      const appended = diffMuseAppendedMessages(baseline, cur);
      if (!appended.length) {
        pendingSig = '';
        pendingMsgs = [];
        pendingStableTicks = 0;
        if (taskJustFinished && !isPrewarm && now - lastMsgCommitAt > 3000) {
          return { unreadCount, delta: 0, notify: { reason: 'task_done', delta: 0, unreadCount, preview: cur[cur.length - 1] || '' } };
        }
        return { unreadCount, delta: 0, notify: null };
      }

      // When a new message arrives while earlier pending messages were already waiting to stabilize,
      // commit those earlier finished messages immediately so rapid bursts never starve notifications.
      if (appended.length > 1 && pendingMsgs.length > 0 && appended.length > pendingMsgs.length) {
        const completed = appended.slice(0, -1);
        const latest = appended[appended.length - 1];
        const delta = completed.length;
        baseline = cur.slice(0, cur.length - 1);
        unreadCount = Math.min(999, unreadCount + delta);
        pendingSig = latest;
        pendingMsgs = [latest];
        pendingStableTicks = 1;
        lastMsgCommitAt = now;
        return {
          unreadCount,
          delta,
          notify: {
            reason: 'message',
            delta,
            unreadCount,
            preview: completed[completed.length - 1] || '',
            messages: completed.slice(),
          },
        };
      }

      const sig = appended.join('\u0001');
      if (sig === pendingSig) {
        pendingStableTicks++;
      } else {
        pendingSig = sig;
        pendingMsgs = appended;
        pendingStableTicks = 1;
      }

      // Commit after 2 identical ticks (~1.6s) when idle, or 4 identical ticks (~3.2s)
      // even if busy stays stuck while the reply text itself has stopped changing.
      const requiredStableTicks = isStreaming ? 4 : 2;
      if (pendingStableTicks < requiredStableTicks) {
        return { unreadCount, delta: 0, notify: null };
      }

      const delta = pendingMsgs.length;
      const preview = pendingMsgs[pendingMsgs.length - 1] || '';
      const committedMsgs = pendingMsgs.slice();
      baseline = cur.slice();
      unreadCount = Math.min(999, unreadCount + delta);
      pendingSig = '';
      pendingMsgs = [];
      pendingStableTicks = 0;
      lastMsgCommitAt = now;
      return {
        unreadCount,
        delta,
        notify: {
          reason: taskJustFinished ? 'task_done' : 'message',
          delta,
          unreadCount,
          preview,
          messages: committedMsgs,
        },
      };
    },
  };
}

function initMuseDrawer(ctx) {
  let extShellView = null;
  let extPopupView = null;
  let extAvatarView = null;
  let extMorphView = null;
  let extMorphReady = false;
  let extMorphToken = 0;
  let extMorphTimer = null;
  let extLastSnapshotUrl = '';
  let extPopupPinned = false;
  let extPopupMinimized = false;
  let extPopupPrewarmed = false;
  let extPopupContentReady = false;
  let extDrawerCompact = true;
  let extDrawerPos = null;
  let extDrawerSize = { width: 328, height: 480 };
  let extDragTimer = null;
  let extDragOrigin = null;
  let extAvatarUrl = '';
  let extAvatarPos = null;
  let extAvatarDragTimer = null;
  let extAvatarDragOrigin = null;
  let extAvatarDragged = false;
  const MUSE_SHELL_HEADER_H = 34;
  const MUSE_AVATAR_SIZE = 44;
  const MUSE_ORB_H = 52;
  const MUSE_ORB_RADIUS = 26;
  const MUSE_HOST_RE = new RegExp('^https?:\\/\\/([^/]+\\.)?(' + ['muse', 'ai'].join('\\.') + '|' + ['museai', 'com'].join('\\.') + ')(\\/|$)', 'i');
  const MUSE_CWS_ID = 'jnakhhjmpmoohbjgfccbccfoifnmbdjd';
  let activeSidePanelMeta = null;
  let lastSidePanelExtId = '';
  let extShellGuideMode = false;
  let extShellPendingHeader = { title: 'Muse', items: [], activeId: '' };
  let extOrbName = 'Muse';
  let extOrbActivity = '';
  let extOrbPollTimer = null;
  let extOrbPollBusy = false;
  let extOrbDirectUntil = 0;
  let extOrbClearTimer = null;
  const museUnreadTracker = createMuseUnreadTracker();
  let museUnreadLoggedSeed = false;
  const activeMuseNotifications = new Set();
  let lastMuseOsNotifyAt = 0;
  function getMuseOrbLabel() {
    return (extOrbActivity || '').trim() || (extOrbName || 'Muse').trim() || 'Muse';
  }
  function getMuseOrbWidth() {
    const txt = getMuseOrbLabel();
    let px = 0;
    for (const ch of txt) { px += ch.charCodeAt(0) > 255 ? 15 : 8.5; }
    return Math.max(118, Math.min(224, Math.round(74 + px)));
  }
  function stopMuseOrbPoll({ teardownObserver = true } = {}) {
    if (extOrbPollTimer) { clearInterval(extOrbPollTimer); extOrbPollTimer = null; }
    if (!teardownObserver) return;
    try {
      const pwc = extPopupView?.webContents;
      if (pwc && !pwc.isDestroyed()) {
        const frames = pwc.mainFrame?.framesInSubtree || [];
        for (const f of frames) {
          if (f && !f.isDestroyed() && MUSE_HOST_RE.test(String(f.url || ''))) {
            f.executeJavaScript('try{window.__panvoMuseChatObs?.obs?.disconnect?.();delete window.__panvoMuseChatObs;}catch{}', false).catch(() => {});
          }
        }
      }
    } catch {}
  }
  function pushMuseOrbUnread(count = museUnreadTracker.getUnreadCount()) {
    const n = Math.max(0, Math.min(999, Number(count) || 0));
    if (extAvatarView?.webContents && !extAvatarView.webContents.isDestroyed()) {
      extAvatarView.webContents.executeJavaScript(`window.__setMuseUnread?.(${n})`).catch(() => {});
    }
  }
  function closeMuseNotifications() {
    for (const n of [...activeMuseNotifications]) {
      activeMuseNotifications.delete(n);
      try { n.close(); } catch {}
    }
  }
  function clearMuseUnread() {
    museUnreadTracker.reset();
    museUnreadLoggedSeed = false;
    pushMuseOrbUnread(0);
    closeMuseNotifications();
    try { ctx.hideMuseAlertOverlay?.(); } catch {}
    try { ctx.sendMain?.('muse-setup-event', { type: 'muse-unread-clear' }); } catch {}
  }
  function beginMuseMinimizeTracking({ prewarm = false } = {}) {
    museUnreadTracker.beginMinimize({ prewarm });
    museUnreadLoggedSeed = false;
    pushMuseOrbUnread(museUnreadTracker.getUnreadCount());
  }
  function sendMuseSystemNotification({ reason = 'message', delta = 1, unreadCount = 1, preview = '', messages = null } = {}) {
    const notifyCfg = Object.assign(
      { enabled: true, dnd: false, sound: true, preview: 'always', cooldownSec: 6 },
      ctx.store?.settings?.notifications || {}
    );
    if (notifyCfg.enabled === false || notifyCfg.dnd === true) return { ok: false, osSent: false, inAppSent: false };
    const now = Date.now();
    const cooldownMs = Math.min(30000, Math.max(3000, (Number(notifyCfg.cooldownSec) || 6) * 1000));
    const allowOsNotify = (now - lastMuseOsNotifyAt) >= cooldownMs;
    const lang = ctx.store?.settings?.language || 'zh-CN';
    const isEn = lang === 'en-US';
    const isTw = lang === 'zh-TW';
    const name = (extOrbName || 'Muse').trim() || 'Muse';
    const title = reason === 'task_done'
      ? (isEn ? `${name} · Task Completed` : (isTw ? `${name} · 瀏覽器任務已完成` : `${name} · 浏览器任务已完成`))
      : (unreadCount > 1
        ? (isEn ? `${name} (${unreadCount} unread)` : (isTw ? `${name}（${unreadCount} 則未讀）` : `${name}（${unreadCount} 条未读）`))
        : name);
    const mainFocused = Boolean(ctx.win && !ctx.win.isDestroyed() && ctx.win.isFocused());
    const hidePreview = notifyCfg.preview === 'never' || (notifyCfg.preview === 'unlocked' && !mainFocused);
    const cleanPreview = normalizeMuseMessageText(preview).slice(0, 96);
    const fallbackBody = reason === 'task_done'
      ? (isEn ? 'Browser task finished. Click to view.' : (isTw ? '任務已完成，點擊展開查看' : '任务已完成，点击展开查看'))
      : (isEn
        ? `Received ${Math.max(1, delta)} new message${delta > 1 ? 's' : ''}`
        : (isTw ? `收到 ${Math.max(1, delta)} 則新訊息` : `收到 ${Math.max(1, delta)} 条新消息`));
    const body = (!hidePreview && cleanPreview) ? cleanPreview : fallbackBody;
    let avatarSrc = '';
    let icon = undefined;
    try {
      const avSrc = resolveMuseOrbAvatar();
      if (avSrc && avSrc.startsWith('data:image/')) {
        avatarSrc = avSrc;
        const img = nativeImage.createFromDataURL(avSrc);
        if (img && !img.isEmpty()) icon = img;
      }
    } catch {}
    // Render Muse unread alerts in the top-most native overlay (same layer as Dock tip/toast).
    // Enqueue each newly committed message so rapid consecutive messages glide in one by one without drops.
    let nativeOverlay = false;
    try {
      const rawItems = (!hidePreview && Array.isArray(messages) && messages.length > 1)
        ? messages.map(m => normalizeMuseMessageText(m).slice(0, 96)).filter(Boolean)
        : [body];
      const baseUnread = Math.max(1, unreadCount - rawItems.length + 1);
      for (let i = 0; i < rawItems.length; i++) {
        const res = ctx.showMuseAlertOverlay?.({
          title,
          body: rawItems[i],
          unreadCount: Math.min(999, baseUnread + i),
          delta: 1,
          reason: (i === rawItems.length - 1) ? reason : 'message',
          avatarSrc,
          ts: now + i,
        });
        if (res?.ok) nativeOverlay = true;
      }
    } catch {}
    // Always emit an in-app notification event so listeners stay synced and non-native fallback environments still show cards.
    let inAppSent = nativeOverlay;
    try {
      if (typeof ctx.sendMain === 'function') {
        ctx.sendMain('muse-setup-event', {
          type: 'muse-unread-alert',
          title,
          body,
          unreadCount,
          delta,
          reason,
          avatarSrc,
          nativeOverlay,
          ts: now,
        });
        inAppSent = true;
      }
    } catch {}
    let osSent = false;
    if (allowOsNotify && Notification && typeof Notification.isSupported === 'function' && Notification.isSupported()) {
      try {
        lastMuseOsNotifyAt = now;
        closeMuseNotifications();
        const n = new Notification({
          title,
          body,
          silent: notifyCfg.sound === false,
          ...(icon ? { icon } : {}),
        });
        activeMuseNotifications.add(n);
        n.on('click', () => {
          activeMuseNotifications.delete(n);
          try {
            if (ctx.win && !ctx.win.isDestroyed()) {
              if (ctx.win.isMinimized()) ctx.win.restore();
              ctx.win.show();
              ctx.win.focus();
            }
            toggleExtDrawer({ forceOpen: true });
          } catch {}
        });
        n.on('close', () => { activeMuseNotifications.delete(n); });
        n.show();
        osSent = true;
        if (process.platform === 'darwin' && !mainFocused) {
          try { app.dock?.bounce?.('informational'); } catch {}
        }
      } catch (err) {
        logger.debug('muse', 'OS notification failed', { error: String(err?.message || err) });
      }
    }
    return { ok: osSent || inAppSent, osSent, inAppSent };
  }
  function pushMuseOrbStatus() {
    const labelJson = JSON.stringify(getMuseOrbLabel());
    const nmJson = JSON.stringify(extOrbName || 'Muse');
    const actJson = JSON.stringify(extOrbActivity || '');
    if (extAvatarView?.webContents && !extAvatarView.webContents.isDestroyed()) {
      extAvatarView.webContents.executeJavaScript(`window.__setMuseOrbStatus?.(${nmJson}, ${actJson}, ${labelJson})`).catch(() => {});
    }
    pushMuseOrbUnread();
    if (extPopupMinimized) positionExtAvatar();
  }
  function setMuseOrbActivity(text, holdMs = 7000) {
    const next = String(text || '').trim().slice(0, 32);
    if (extOrbClearTimer) { clearTimeout(extOrbClearTimer); extOrbClearTimer = null; }
    if (next) {
      extOrbActivity = next;
      extOrbDirectUntil = Date.now() + Math.max(1500, holdMs);
      pushMuseOrbStatus();
      extOrbClearTimer = setTimeout(() => {
        extOrbClearTimer = null;
        if (Date.now() >= extOrbDirectUntil) {
          extOrbDirectUntil = 0;
          if (extOrbActivity === next) {
            extOrbActivity = '';
            pushMuseOrbStatus();
          }
        }
      }, Math.max(1500, holdMs) + 120);
    } else {
      extOrbDirectUntil = 0;
      if (extOrbActivity) {
        extOrbActivity = '';
        pushMuseOrbStatus();
      }
    }
  }
  let extAvatarLastCheckAt = 0;
  async function pollMuseActivityOnce(view) {
    if (!extPopupMinimized || extOrbPollBusy || !view?.webContents || view.webContents.isDestroyed()) return;
    extOrbPollBusy = true;
    try {
      const frames = view.webContents.mainFrame?.framesInSubtree || [];
      const mf = frames.find(f => f && !f.isDestroyed() && MUSE_HOST_RE.test(String(f.url || '')));
      if (!mf) return;
      const res = await mf.executeJavaScript(`(() => {
        const vw = window.innerWidth || 360;
        const vh = window.innerHeight || 480;
        const NOISE_RE = /^(打开标签页|开启标签页|Open Tab|新对话|开启新对话|New Chat|消息|发送|Send|菜单|Menu|设置|Settings|历史记录|History|首页|Home|复制|Copy|重试|Retry|取消|Cancel|关闭|Close|浏览器|Browser|礼物|Gift)$/i;
        const ACTIVE_RE = /^(正在.{1,24}|思考中|深度思考|分析中|搜索中|检索中|读取中|处理中|执行中|生成中|回复中|浏览中|操作中|加载中|连接中|等待中|规划中|编写中|Thinking|Searching|Reading|Working|Running|Generating|Browsing|Loading|Analyzing|Processing|Planning)/i;
        const REPLY_QUOTE_RE = /^(?:正在回复(?!\\s*(?:中(?:\\s*(?:…|\\.{3})|$)|…|\\.{3}|$))[\\s@:：]*[^\\n·…]{1,24}|Replying\\s+to\\b.+)/i;
        const isVisible = el => {
          if (!el) return false;
          const st = getComputedStyle(el);
          if (st.display === 'none' || st.visibility === 'hidden' || parseFloat(st.opacity) < 0.1) return false;
          const r = el.getBoundingClientRect();
          return r.width >= 10 && r.height >= 10 && r.bottom > 0 && r.top < vh;
        };
        const els = document.querySelectorAll('div,button,header,section,span,p');
        let nameEl = null;
        let nameRect = null;
        let nameTxt = '';
        for (let i = 0; i < els.length; i++) {
          const el = els[i];
          if (el.children.length > 1) continue;
          if (el.closest('[data-panvo-tab-chip="1"],[data-panvo-status-bar="1"]')) continue;
          const r = el.getBoundingClientRect();
          if (r.width < 16 || r.height < 12 || r.height > 44 || r.top < 6 || r.top > 240) continue;
          const raw = (el.innerText || '').trim();
          if (/^Muse$/i.test(raw)) {
            if (!nameRect || r.height < nameRect.height) { nameEl = el; nameRect = r; nameTxt = raw; }
          }
        }
        // Locate floating mascot widget & composer subtrees first so bubble/status scanning excludes them
        let widgetRoot = null;
        if (nameEl) {
          widgetRoot = nameEl.parentElement;
          let cur = widgetRoot;
          for (let i = 0; i < 4 && cur && cur !== document.body; i++) {
            const pr = cur.getBoundingClientRect();
            if (pr.width <= vw * 0.72 && pr.height <= 210) {
              widgetRoot = cur;
              cur = cur.parentElement;
            } else {
              break;
            }
          }
          if (widgetRoot === document.body) widgetRoot = null;
        }
        let composerRoot = null;
        const compInp = document.querySelector('textarea, [contenteditable="true"], [role="textbox"]');
        if (compInp) {
          let cur = compInp.parentElement;
          for (let i = 0; i < 6 && cur && cur.parentElement && cur.parentElement !== document.body; i++) {
            if (cur.parentElement.getBoundingClientRect().height > 260) break;
            cur = cur.parentElement;
          }
          composerRoot = cur;
        }
        // Install lightweight in-iframe MutationObserver while minimized so idle ticks skip full-DOM scans
        let obsState = window.__panvoMuseChatObs?.state || null;
        if (!obsState && document.body && typeof MutationObserver !== 'undefined') {
          obsState = { mutSeq: 0, lastMutAt: 0, lastScannedMutSeq: -1, lastScanAt: 0, lastMessages: null };
          const obs = new MutationObserver((muts) => {
            for (let i = 0; i < muts.length; i++) {
              const t = muts[i].target;
              const el = t && t.nodeType === 1 ? t : t?.parentElement;
              if (!el) continue;
              if (el.closest('textarea, input, [contenteditable="true"], [role="textbox"], [data-panvo-tab-chip="1"], [data-panvo-status-bar="1"]')) continue;
              obsState.mutSeq++;
              obsState.lastMutAt = Date.now();
              break;
            }
          });
          obs.observe(document.body, { childList: true, subtree: true, characterData: true });
          window.__panvoMuseChatObs = { obs, state: obsState };
        }
        // Collect assistant-side reply messages using a two-tier strategy:
        // Tier 1: semantic/bubble/markdown blocks inside the chat scroll container (excluding right-aligned user bubbles)
        // Tier 2: left-aligned prose fallback (<p>/<li>/<pre>/<blockquote>) if Muse renders unboxed text
        const collectAssistantMessages = () => {
          const TASK_CARD_RE = /^(?:浏览器(?:\\s*·|\\s+(?:正在|已完成|失败|已取消|等待|即将))|Browser(?:\\s*·|\\s+(?:Starting|Running|Completed|Failed|Cancelled|Waiting))|\\d+\\s*条(?:新)?消息|\\d+\\s+new\\s+messages?$|让\\s*Muse\\s*控制此标签页|Panvo\\s+Local\\s+Command)/i;
          const TIME_DIVIDER_RE = /^(?:今天|昨天|前天|Today|Yesterday|\\d{1,2}:\\d{2}(?:\\s*[AP]M)?|(?:上午|下午|凌晨|晚上)\\s*\\d{1,2}:\\d{2}|\\d{4}[/-]\\d{1,2}[/-]\\d{1,2})$/i;
          const isUserAligned = (r) => {
            const leftGap = r.left;
            const rightGap = vw - r.right;
            return rightGap >= -4 && rightGap <= vw * 0.24 && leftGap > rightGap + 18 && r.width <= vw * 0.86;
          };
          const isLeftOrFlowAligned = (r) => r.left >= -4 && r.left <= vw * 0.28 && !isUserAligned(r);
          const isExcludedEl = (el) => {
            if (!el) return true;
            if (composerRoot && composerRoot.contains(el)) return true;
            if (widgetRoot && widgetRoot.contains(el)) return true;
            if (el.closest('header, nav, aside, button, textarea, input, [contenteditable="true"], [role="textbox"], [data-panvo-tab-chip="1"], [data-panvo-status-bar="1"]')) return true;
            return false;
          };
          // Find primary scrollable chat thread container so we ignore outer chrome
          let chatRoot = document.querySelector('main, [role="log"], [role="feed"]') || document.body;
          let bestScrollArea = 0;
          const scrollCands = document.querySelectorAll('main, section, div');
          for (let i = 0; i < scrollCands.length; i++) {
            const sc = scrollCands[i];
            if (isExcludedEl(sc)) continue;
            const st = getComputedStyle(sc);
            if (!/(auto|scroll)/i.test(st.overflowY || '')) continue;
            if (sc.scrollHeight <= sc.clientHeight + 20 || sc.clientHeight < 120) continue;
            const area = sc.clientWidth * sc.clientHeight;
            if (area > bestScrollArea) {
              bestScrollArea = area;
              chatRoot = sc;
            }
          }
          const isNoiseText = (txt) => !txt || txt.length < 2 || txt.length > 2400 || txt === nameTxt || NOISE_RE.test(txt) || ACTIVE_RE.test(txt) || REPLY_QUOTE_RE.test(txt) || TASK_CARD_RE.test(txt) || TIME_DIVIDER_RE.test(txt);
          const nodes = chatRoot.querySelectorAll('article, [role="article"], [role="listitem"], [data-role*="assistant" i], [data-sender*="assistant" i], [data-author*="assistant" i], [data-message-author-role="assistant"], div, section, li');
          const cands = [];
          for (let i = 0; i < nodes.length; i++) {
            const el = nodes[i];
            if (el === chatRoot || isExcludedEl(el)) continue;
            const st = getComputedStyle(el);
            if (st.display === 'none' || st.visibility === 'hidden' || parseFloat(st.opacity) < 0.1) continue;
            if (st.position === 'fixed' || st.position === 'sticky') continue;
            const r = el.getBoundingClientRect();
            if (r.width < 28 || r.height < 18 || r.height > Math.max(vh * 2.2, 1200)) continue;
            if (r.width > vw * 0.96) continue;
            if (!isLeftOrFlowAligned(r)) continue;
            const bg = st.backgroundColor || '';
            const hasBubbleBg = Boolean(bg && bg !== 'transparent' && bg !== 'rgba(0, 0, 0, 0)' && !/^rgba\\(\\s*0\\s*,\\s*0\\s*,\\s*0\\s*,\\s*0\\s*\\)$/.test(bg));
            const hasBubbleBox = Boolean((st.backgroundImage && st.backgroundImage !== 'none') || (st.boxShadow && st.boxShadow !== 'none') || ((parseFloat(st.borderTopWidth) || 0) >= 1 && st.borderTopStyle !== 'none'));
            const maxRadius = Math.max(
              parseFloat(st.borderTopLeftRadius) || 0,
              parseFloat(st.borderTopRightRadius) || 0,
              parseFloat(st.borderBottomLeftRadius) || 0,
              parseFloat(st.borderBottomRightRadius) || 0
            );
            const isExplicitAssistant = el.matches('article, [role="article"], [data-role*="assistant" i], [data-sender*="assistant" i], [data-author*="assistant" i], [data-message-author-role="assistant"]');
            const isStyledBubble = (hasBubbleBg || hasBubbleBox) && maxRadius >= 6;
            const isMessageClass = el.matches('[class*="markdown" i], [class*="prose" i], [class*="assistant" i], [class*="message" i], [class*="bubble" i]') && r.height <= Math.max(vh * 1.6, 800);
            if (!isExplicitAssistant && !isStyledBubble && !isMessageClass) continue;
            const txt = (el.innerText || '').trim().replace(/\\s+/g, ' ');
            if (isNoiseText(txt)) continue;
            cands.push({ el, text: txt.slice(0, 240) });
          }
          // Prefer innermost bubble/message elements so outer thread wrappers never swallow individual replies
          let leaf = cands.filter(c => !cands.some(other => other !== c && c.el.contains(other.el)));
          // Tier 2 fallback: plain left-aligned prose blocks if Tier 1 matched nothing
          if (!leaf.length) {
            const proseNodes = chatRoot.querySelectorAll('p, li, pre, blockquote');
            const proseCands = [];
            for (let i = 0; i < proseNodes.length; i++) {
              const el = proseNodes[i];
              if (isExcludedEl(el)) continue;
              const st = getComputedStyle(el);
              if (st.display === 'none' || st.visibility === 'hidden' || parseFloat(st.opacity) < 0.1) continue;
              const r = el.getBoundingClientRect();
              if (r.width < 24 || r.height < 16 || r.height > Math.max(vh * 1.8, 900) || r.width > vw * 0.96) continue;
              if (!isLeftOrFlowAligned(r)) continue;
              const txt = (el.innerText || '').trim().replace(/\\s+/g, ' ');
              if (isNoiseText(txt)) continue;
              proseCands.push({ el, text: txt.slice(0, 240) });
            }
            leaf = proseCands.filter(c => !proseCands.some(other => other !== c && c.el.contains(other.el)));
          }
          return leaf.slice(-12).map(item => item.text);
        };
        let messages;
        const nowMs = Date.now();
        const canReuseCache = Boolean(
          obsState
          && Array.isArray(obsState.lastMessages)
          && obsState.lastMessages.length > 0
          && obsState.lastScannedMutSeq === obsState.mutSeq
          && (nowMs - (obsState.lastScanAt || 0)) < 2400
        );
        if (canReuseCache) {
          messages = obsState.lastMessages;
        } else {
          messages = collectAssistantMessages();
          if (obsState) {
            obsState.lastScannedMutSeq = obsState.mutSeq;
            obsState.lastScanAt = nowMs;
            obsState.lastMessages = messages;
          }
        }
        let actText = '';
        let busy = false;
        // 1. Only inspect status text strictly inside the compact floating mascot widget container (never scrolled chat bubbles underneath)
        if (widgetRoot) {
          const wNodes = widgetRoot.querySelectorAll('div,span,p,button');
          for (let i = 0; i < wNodes.length; i++) {
            const el = wNodes[i];
            if (el === nameEl || el.children.length > 1 || !isVisible(el)) continue;
            const raw = (el.innerText || '').trim().replace(/\\s+/g, ' ');
            if (!raw || raw === nameTxt || raw.length < 2 || raw.length > 28 || NOISE_RE.test(raw) || REPLY_QUOTE_RE.test(raw)) continue;
            if (ACTIVE_RE.test(raw)) { actText = raw; busy = true; break; }
          }
        }
        // 2. Check explicit active-progress phrases in the viewport (strictly matching ACTIVE_RE, never composer reply-quote banners or chat messages)
        if (!actText) {
          let bestActive = null;
          for (let i = 0; i < els.length; i++) {
            const el = els[i];
            if (el.children.length > 1 || !isVisible(el)) continue;
            if (composerRoot && composerRoot.contains(el)) continue;
            if (el.closest('textarea, input, [contenteditable="true"], [role="textbox"], [data-panvo-tab-chip="1"], [data-panvo-status-bar="1"]')) continue;
            const r = el.getBoundingClientRect();
            if (r.height > 44) continue;
            const raw = (el.innerText || '').trim();
            if (!raw || raw.includes('\\n') || raw.length < 2 || raw.length > 28 || NOISE_RE.test(raw) || REPLY_QUOTE_RE.test(raw)) continue;
            if (ACTIVE_RE.test(raw)) {
              if (!bestActive || r.top > bestActive.top) bestActive = { text: raw, top: r.top };
            }
          }
          if (bestActive) { actText = bestActive.text; busy = true; }
        }
        // 3. Visible stop-generating button indicates Muse is actively replying
        if (!actText) {
          const stopBtn = document.querySelector('button[aria-label*="停止"], button[aria-label*="stop" i], button[title*="停止"], button[title*="stop" i]');
          if (stopBtn && isVisible(stopBtn)) {
            actText = '正在回复…';
            busy = true;
          }
        }
        // 4. Hidden internal status bar only when explicitly running in tabs
        if (!actText) {
          const sb = document.querySelector('[data-panvo-status-bar="1"]');
          const stTxt = (sb?.textContent || '').trim();
          if (stTxt && /(正在\\s*\\d+\\s*个标签页|is running in)/i.test(stTxt)) {
            actText = stTxt.slice(0, 28);
            busy = true;
          }
        }
        return { name: nameTxt || 'Muse', activity: actText, busy, messages };
      })()`, false).catch(() => null);
      let nextName = '';
      let nextAct = '';
      let isBusy = false;
      let assistantMessages = null;
      if (Array.isArray(res) && res.length > 0) {
        nextName = (res[0] || '').slice(0, 18) || extOrbName;
        nextAct = (res.slice(1).join(' · ') || '').slice(0, 32);
        isBusy = Boolean(nextAct);
      } else if (res && typeof res === 'object') {
        nextName = String(res.name || '').slice(0, 18) || extOrbName;
        nextAct = String(res.activity || '').slice(0, 32);
        isBusy = Boolean(res.busy || nextAct);
        if (Array.isArray(res.messages)) assistantMessages = res.messages;
      }
      if (nextName) {
        if (!nextAct && Date.now() < extOrbDirectUntil) {
          if (nextName !== extOrbName) {
            extOrbName = nextName;
            pushMuseOrbStatus();
          }
        } else if (nextName !== extOrbName || nextAct !== extOrbActivity) {
          extOrbName = nextName;
          extOrbActivity = nextAct;
          pushMuseOrbStatus();
        }
      }
      if (assistantMessages !== null) {
        let activeTasks = 0;
        try {
          const st = await view.webContents.executeJavaScript(`(async () => {
            try {
              const r = await chrome?.storage?.session?.get?.('muse.status');
              return Number(r?.['muse.status']?.node?.activeTasks) || 0;
            } catch { return 0; }
          })()`, false).catch(() => 0);
          activeTasks = Number(st) || 0;
        } catch {}
        const prevUnread = museUnreadTracker.getUnreadCount();
        const obs = museUnreadTracker.observe({
          messages: assistantMessages,
          busy: isBusy,
          activeTasks,
        });
        if (!museUnreadLoggedSeed && assistantMessages.length > 0) {
          museUnreadLoggedSeed = true;
          const lastMsg = String(assistantMessages[assistantMessages.length - 1] || '');
          const lastHash = crypto.createHash('sha256').update(lastMsg).digest('hex').slice(0, 8);
          logger.info('muse-unread', 'poll-sample', { msgCount: assistantMessages.length, busy: isBusy, activeTasks, lastLen: lastMsg.length, lastHash });
        }
        if (obs.unreadCount !== prevUnread) {
          pushMuseOrbUnread(obs.unreadCount);
        }
        if (obs.notify) {
          const notifyRes = sendMuseSystemNotification(obs.notify);
          logger.info('muse-unread', 'notify', {
            unreadCount: obs.unreadCount,
            delta: obs.delta,
            reason: obs.notify.reason,
            sent: Boolean(notifyRes?.ok),
            osSent: Boolean(notifyRes?.osSent),
            inAppSent: Boolean(notifyRes?.inAppSent),
          });
        }
      }
      const now = Date.now();
      if (!extAvatarUrl || now - extAvatarLastCheckAt > 6000) {
        extAvatarLastCheckAt = now;
        captureMuseAvatar(view).catch(() => {});
      }
    } catch {} finally {
      extOrbPollBusy = false;
    }
  }
  function startMuseOrbPoll(view) {
    stopMuseOrbPoll({ teardownObserver: false });
    pollMuseActivityOnce(view);
    extOrbPollTimer = setInterval(() => {
      if (!extPopupMinimized || !extPopupView || extPopupView.webContents.isDestroyed()) {
        stopMuseOrbPoll();
        return;
      }
      pollMuseActivityOnce(extPopupView);
    }, 800);
  }
  function getActiveOrbView() {
    if (extAvatarView && !extAvatarView.webContents.isDestroyed()) return extAvatarView;
    return null;
  }
  function applyMuseZoom() {
    if (extPopupView?.webContents && !extPopupView.webContents.isDestroyed()) {
      try { extPopupView.webContents.setZoomFactor(extDrawerCompact ? 0.86 : 1.0); } catch {}
    }
  }
  function loadSavedExtDrawerPos() {
    if (extDrawerPos) return extDrawerPos;
    try {
      const p = ctx.getMuseConfig?.().drawerPos;
      if (p && Number.isFinite(Number(p.x)) && Number.isFinite(Number(p.y))) {
        extDrawerPos = { x: Math.round(Number(p.x)), y: Math.round(Number(p.y)) };
      }
    } catch {}
    return extDrawerPos;
  }
  function saveExtDrawerPos(pos) {
    if (!pos || !Number.isFinite(Number(pos.x)) || !Number.isFinite(Number(pos.y))) return;
    const nextPos = { x: Math.round(Number(pos.x)), y: Math.round(Number(pos.y)) };
    extDrawerPos = nextPos;
    try {
      if (ctx.store) {
        if (!ctx.store.settings || typeof ctx.store.settings !== 'object') ctx.store.settings = {};
        const cur = ctx.getMuseConfig?.() || {};
        ctx.store.settings.museAssistant = { ...cur, drawerPos: nextPos };
        ctx.saveStoreSoon?.();
      }
    } catch {}
  }
  function stopExtDrawerDrag() {
    const hadDrag = Boolean(extDragOrigin);
    if (extDragTimer) { clearInterval(extDragTimer); extDragTimer = null; }
    extDragOrigin = null;
    if (hadDrag && extDrawerPos) saveExtDrawerPos(extDrawerPos);
  }
  const MUSE_SHELL_PAD_X = 16;
  const MUSE_SHELL_PAD_TOP = 12;
  const MUSE_SHELL_PAD_BOTTOM = 22;
  function getExtShellLogicalBounds() {
    if (!extShellView || extShellView.webContents.isDestroyed()) return null;
    const raw = extShellView.getBounds();
    if (!raw || raw.width <= MUSE_SHELL_PAD_X * 2) return null;
    return {
      x: raw.x + MUSE_SHELL_PAD_X,
      y: raw.y + MUSE_SHELL_PAD_TOP,
      width: raw.width - MUSE_SHELL_PAD_X * 2,
      height: raw.height - MUSE_SHELL_PAD_TOP - MUSE_SHELL_PAD_BOTTOM,
    };
  }
  function startExtDrawerDrag() {
    cancelExtMorph();
    stopExtDrawerDrag();
    if (!ctx.win || ctx.win.isDestroyed() || !extShellView || extShellView.webContents.isDestroyed()) return;
    const pt0 = screen.getCursorScreenPoint();
    const cur = getExtShellLogicalBounds() || extShellView.getBounds();
    const pw = cur.width || extDrawerSize.width || 328;
    const ph = cur.height || extDrawerSize.height || 480;
    extDragOrigin = { sx: pt0.x, sy: pt0.y, x: cur.x, y: cur.y, pw, ph };
    extDragTimer = setInterval(() => {
      if (!extDragOrigin || !ctx.win || ctx.win.isDestroyed() || !extShellView || extShellView.webContents.isDestroyed()) {
        stopExtDrawerDrag();
        return;
      }
      const pt = screen.getCursorScreenPoint();
      const b = ctx.win.getContentBounds();
      const maxX = Math.max(8, b.width - extDragOrigin.pw - 8);
      const maxY = Math.max(36, b.height - extDragOrigin.ph - 8);
      const nx = Math.max(8, Math.min(maxX, Math.round(extDragOrigin.x + (pt.x - extDragOrigin.sx))));
      const ny = Math.max(36, Math.min(maxY, Math.round(extDragOrigin.y + (pt.y - extDragOrigin.sy))));
      if (!extDrawerPos || extDrawerPos.x !== nx || extDrawerPos.y !== ny) {
        extDrawerPos = { x: nx, y: ny };
        layoutMuseViews(nx, ny, extDragOrigin.pw, extDragOrigin.ph);
      }
    }, 16);
  }
  function loadSavedExtAvatarPos() {
    if (extAvatarPos) return extAvatarPos;
    try {
      const p = ctx.getMuseConfig?.().orbPos;
      if (p && Number.isFinite(Number(p.x)) && Number.isFinite(Number(p.y))) {
        extAvatarPos = { x: Math.round(Number(p.x)), y: Math.round(Number(p.y)) };
      }
    } catch {}
    return extAvatarPos;
  }
  function saveExtAvatarPos(pos) {
    if (!pos || !Number.isFinite(Number(pos.x)) || !Number.isFinite(Number(pos.y))) return;
    const nextPos = { x: Math.round(Number(pos.x)), y: Math.round(Number(pos.y)) };
    extAvatarPos = nextPos;
    try {
      if (ctx.store) {
        if (!ctx.store.settings || typeof ctx.store.settings !== 'object') ctx.store.settings = {};
        const cur = ctx.getMuseConfig?.() || {};
        ctx.store.settings.museAssistant = { ...cur, orbPos: nextPos };
        ctx.saveStoreSoon?.();
      }
    } catch {}
  }
  function getExtAvatarBounds(b) {
    const w = getMuseOrbWidth();
    const h = MUSE_ORB_H;
    const minX = 8;
    const maxX = Math.max(minX, b.width - w - 8);
    const minY = 36;
    const maxY = Math.max(minY, b.height - h - 16);
    const saved = loadSavedExtAvatarPos();
    const rawX = saved ? saved.x : Math.max(12, b.width - w - 12);
    const rawY = saved ? saved.y : Math.max(44, Math.min(maxY, Math.round(b.height * 0.42)));
    const px = Math.max(minX, Math.min(maxX, Math.round(rawX)));
    const py = Math.max(minY, Math.min(maxY, Math.round(rawY)));
    return { x: px, y: py, width: w, height: h };
  }
  function positionExtAvatar() {
    const orbView = getActiveOrbView();
    if (!orbView || !ctx.win || ctx.win.isDestroyed()) return;
    const b = ctx.win.getContentBounds();
    const rect = getExtAvatarBounds(b);
    orbView.setBounds(rect);
  }
  function stopExtAvatarDrag(commit = true) {
    if (extAvatarDragTimer) { clearInterval(extAvatarDragTimer); extAvatarDragTimer = null; }
    const wasDragged = extAvatarDragged;
    const origin = extAvatarDragOrigin;
    extAvatarDragOrigin = null;
    extAvatarDragged = false;
    if (!commit || !origin) return;
    if (!wasDragged) {
      toggleExtDrawer({ forceOpen: true });
      return;
    }
    const orbView = getActiveOrbView();
    if (orbView && ctx.win && !ctx.win.isDestroyed()) {
      const b = ctx.win.getContentBounds();
      const cur = orbView.getBounds();
      const w = getMuseOrbWidth();
      const h = MUSE_ORB_H;
      const nx = Math.max(8, Math.min(Math.max(8, b.width - w - 8), Math.round(cur.x)));
      const ny = Math.max(36, Math.min(Math.max(36, b.height - h - 16), Math.round(cur.y)));
      saveExtAvatarPos({ x: nx, y: ny });
      positionExtAvatar();
    }
  }
  function startExtAvatarDrag() {
    cancelExtMorph();
    stopExtAvatarDrag(false);
    const orbView = getActiveOrbView();
    if (!ctx.win || ctx.win.isDestroyed() || !orbView) return;
    const pt0 = screen.getCursorScreenPoint();
    const cur = orbView.getBounds();
    extAvatarDragged = false;
    extAvatarDragOrigin = { sx: pt0.x, sy: pt0.y, x: cur.x, y: cur.y };
    extAvatarDragTimer = setInterval(() => {
      const liveOrb = getActiveOrbView();
      if (!extAvatarDragOrigin || !ctx.win || ctx.win.isDestroyed() || !liveOrb) {
        stopExtAvatarDrag(false);
        return;
      }
      const pt = screen.getCursorScreenPoint();
      const dx = pt.x - extAvatarDragOrigin.sx;
      const dy = pt.y - extAvatarDragOrigin.sy;
      if (!extAvatarDragged && Math.hypot(dx, dy) > 4) extAvatarDragged = true;
      if (!extAvatarDragged) return;
      const b = ctx.win.getContentBounds();
      const w = getMuseOrbWidth();
      const h = MUSE_ORB_H;
      const nx = Math.max(8, Math.min(Math.max(8, b.width - w - 8), Math.round(extAvatarDragOrigin.x + dx)));
      const ny = Math.max(36, Math.min(Math.max(36, b.height - h - 16), Math.round(extAvatarDragOrigin.y + dy)));
      liveOrb.setBounds({ x: nx, y: ny, width: w, height: h });
    }, 16);
  }
  function resolveMuseOrbAvatar() {
    if (extAvatarUrl) return extAvatarUrl;
    try {
      const cached = ctx.getMuseConfig?.().cachedAvatar;
      if (typeof cached === 'string' && cached.startsWith('data:image/')) {
        extAvatarUrl = cached;
        return cached;
      }
    } catch {}
    try {
      const profiles = ctx.store?.profiles;
      if (Array.isArray(profiles)) {
        const musePid = ctx.getMuseProfileId?.() || 'muse';
        const mp = profiles.find(p => p && (p.id === musePid || p.id === 'muse' || p.ownerClientId === 'muse'));
        if (mp && typeof mp.avatar === 'string' && mp.avatar.startsWith('data:image/')) {
          return mp.avatar;
        }
      }
    } catch {}
    try {
      const local = getMuseAvatarDataUrl(ctx);
      if (local) return local;
    } catch {}
    try {
      const preset = resolveAvatarByKey(ctx, 'preset:muse');
      if (preset) return preset;
    } catch {}
    return '';
  }
  function updateExtAvatarImage() {
    if (!extAvatarView?.webContents || extAvatarView.webContents.isDestroyed()) return;
    const srcJson = JSON.stringify(resolveMuseOrbAvatar());
    extAvatarView.webContents.executeJavaScript(`window.__setMuseAvatar?.(${srcJson})`).catch(() => {});
    pushMuseOrbStatus();
  }
  function museAvatarHTML(dark, avatarSrc, initUnread = 0) {
    const initSrc = JSON.stringify(avatarSrc || '');
    const initLbl = JSON.stringify(getMuseOrbLabel());
    const initCount = Math.max(0, Math.min(999, Number(initUnread) || 0));
    return 'data:text/html;charset=utf-8,' + encodeURIComponent(`<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><style>
      *{box-sizing:border-box;margin:0;padding:0;-webkit-user-select:none;font-family:-apple-system,"SF Pro Text","PingFang SC","Microsoft YaHei UI",sans-serif}
      html,body{width:100%;height:100%;overflow:hidden;background:transparent}
      .pill{position:relative;width:100%;height:100%;border-radius:26px;cursor:pointer;
        display:flex;align-items:center;gap:10px;padding:4px 16px 4px 4px;
        background:rgba(58,54,48,.86);backdrop-filter:blur(22px) saturate(1.4);-webkit-backdrop-filter:blur(22px) saturate(1.4);
        border:1px solid rgba(255,255,255,.22);box-shadow:inset 0 1px 0 rgba(255,255,255,.16);transition:background .15s}
      .pill:hover{background:rgba(68,64,58,.92)}
      .orb-wrap{position:relative;width:44px;height:44px;flex:none}
      .orb{width:44px;height:44px;border-radius:50%;background:#fff;
        display:flex;align-items:center;justify-content:center;overflow:hidden}
      .orb img{width:100%;height:100%;object-fit:cover;object-position:center top;display:none;-webkit-user-drag:none;user-select:none;pointer-events:none}
      .orb.has-img img{display:block}
      .orb .fb{color:#4f46e5;font-size:18px;font-weight:700}
      .orb.has-img .fb{display:none}
      .badge{position:absolute;top:-2px;right:-4px;min-width:18px;height:18px;padding:0 5px;border-radius:9px;
        background:#ff3b30;color:#fff;font-size:11px;font-weight:700;line-height:15px;
        display:none;align-items:center;justify-content:center;text-align:center;
        border:1.5px solid rgba(58,54,48,.94);box-shadow:0 1px 4px rgba(0,0,0,.35);
        pointer-events:none;z-index:2;transform-origin:center}
      .badge.show{display:flex}
      .badge.pop{animation:badgePop .32s cubic-bezier(.34,1.56,.64,1)}
      @keyframes badgePop{0%{transform:scale(.5)}100%{transform:scale(1)}}
      .lbl{flex:1;min-width:0;font-size:14.5px;font-weight:500;color:#fff;letter-spacing:.01em;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
    </style></head><body class="${dark ? 'dark' : ''}">
      <div class="pill" id="wrap" title="点击展开 Muse（可自由拖动位置）">
        <div class="orb-wrap">
          <div class="orb" id="orb"><img id="av" alt="Muse" draggable="false"><span class="fb">M</span></div>
          <span class="badge" id="badge"></span>
        </div>
        <div class="lbl" id="lbl"></div>
      </div>
    <script>
      const wrap = document.getElementById('wrap');
      const orb = document.getElementById('orb');
      const av = document.getElementById('av');
      const lbl = document.getElementById('lbl');
      const badge = document.getElementById('badge');
      let activeSrc = '';
      let prevUnread = 0;
      window.__setMuseAvatar = src => {
        const next = String(src || '').trim();
        if (!next) {
          if (!activeSrc) { orb.classList.remove('has-img'); av.removeAttribute('src'); }
          return;
        }
        if (next === activeSrc && orb.classList.contains('has-img')) return;
        const probe = new Image();
        probe.onload = () => {
          if (probe.naturalWidth > 16 && probe.naturalHeight > 16) {
            activeSrc = next;
            av.src = next;
            orb.classList.add('has-img');
          }
        };
        probe.onerror = () => {
          if (!activeSrc) orb.classList.remove('has-img');
        };
        probe.src = next;
      };
      window.__setMuseOrbStatus = (name, activity, label) => {
        lbl.textContent = label || activity || name || 'Muse';
      };
      window.__setMuseUnread = count => {
        const n = Math.max(0, Math.min(999, Number(count) || 0));
        if (n > 0) {
          badge.textContent = n > 99 ? '99+' : String(n);
          badge.classList.add('show');
          wrap.title = 'Muse（' + n + ' 条未读消息，点击展开）';
          if (n > prevUnread) {
            badge.classList.remove('pop');
            void badge.offsetWidth;
            badge.classList.add('pop');
          }
        } else {
          badge.textContent = '';
          badge.classList.remove('show', 'pop');
          wrap.title = '点击展开 Muse（可自由拖动位置）';
        }
        prevUnread = n;
      };
      window.__setMuseAvatar(${initSrc});
      window.__setMuseOrbStatus('', '', ${initLbl});
      window.__setMuseUnread(${initCount});
      let down = false;
      const finish = () => {
        if (!down) return;
        down = false;
        location.href = 'panvo-ext://avatar-drag-end';
      };
      wrap.addEventListener('dragstart', e => e.preventDefault());
      wrap.addEventListener('pointerdown', e => {
        if (e.button !== 0) return;
        e.preventDefault();
        down = true;
        try { wrap.setPointerCapture(e.pointerId); } catch {}
        location.href = 'panvo-ext://avatar-drag-start';
      });
      wrap.addEventListener('pointerup', finish);
      wrap.addEventListener('pointercancel', finish);
      wrap.addEventListener('lostpointercapture', finish);
      window.addEventListener('blur', finish);
    </script></body></html>`);
  }
  function ensureExtAvatarView() {
    if (extAvatarView?.webContents && !extAvatarView.webContents.isDestroyed()) {
      updateExtAvatarImage();
      return extAvatarView;
    }
    if (!ctx.win || ctx.win.isDestroyed()) return null;
    const view = new WebContentsView({
      webPreferences: { partition: ctx.PARTITION, contextIsolation: true, nodeIntegration: false, sandbox: true },
    });
    extAvatarView = view;
    try { view.setBackgroundColor('#00000000'); } catch {}
    view.setBorderRadius(MUSE_ORB_RADIUS);
    view.setVisible(false);
    ctx.win.contentView.addChildView(view);
    ensureExtMorphView();
    const awc = view.webContents;
    awc.on('will-navigate', (ev, navUrl) => {
      const target = String(navUrl || '');
      if (target.startsWith('panvo-ext://avatar-drag-start')) {
        ev.preventDefault();
        startExtAvatarDrag();
      } else if (target.startsWith('panvo-ext://avatar-drag-end')) {
        ev.preventDefault();
        stopExtAvatarDrag(true);
      }
    });
    awc.on('before-input-event', (ev, input) => {
      if (isMuseDrawerShortcut(input)) { ev.preventDefault(); toggleExtDrawer(); }
    });
    awc.once('destroyed', () => {
      stopExtAvatarDrag(false);
      if (extAvatarView === view) extAvatarView = null;
    });
    awc.on('did-finish-load', () => {
      pushMuseOrbUnread();
    });
    awc.loadURL(museAvatarHTML(nativeTheme.shouldUseDarkColors, resolveMuseOrbAvatar(), museUnreadTracker.getUnreadCount())).catch(() => {});
    return view;
  }
  function formatMuseAccelBadge(accel) {
    const raw = String(accel || 'Alt+Shift+M');
    if (!ctx.isMac) {
      return raw.replace(/CmdOrCtrl\+|Cmd\+|Command\+|Control\+|Ctrl\+/gi, 'Ctrl+');
    }
    return raw
      .replace(/CmdOrCtrl\+|Cmd\+|Command\+/gi, '⌘')
      .replace(/Control\+|Ctrl\+/gi, '⌃')
      .replace(/Alt\+|Option\+/gi, '⌥')
      .replace(/Shift\+/gi, '⇧');
  }
  function museShellHTML(dark) {
    const badge = formatMuseAccelBadge(ctx.getMuseConfig?.().shortcut || 'Alt+Shift+M');
    return 'data:text/html;charset=utf-8,' + encodeURIComponent(`<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><style>
      *{box-sizing:border-box;margin:0;padding:0;font-family:-apple-system,BlinkMacSystemFont,"SF Pro Display","Segoe UI Variable","Segoe UI","PingFang SC","Microsoft YaHei UI","Microsoft YaHei",sans-serif;-webkit-user-select:none}
      html,body{width:100%;height:100%;overflow:hidden;background:transparent}
      body{padding:${MUSE_SHELL_PAD_TOP}px ${MUSE_SHELL_PAD_X}px ${MUSE_SHELL_PAD_BOTTOM}px ${MUSE_SHELL_PAD_X}px}
      .shell{width:100%;height:100%;border-radius:16px;display:flex;flex-direction:column;overflow:hidden;
        background:rgba(247,248,252,.97);border:1px solid rgba(15,23,42,.24);
        box-shadow:0 12px 26px -4px rgba(15,23,42,.22),0 4px 10px -1px rgba(15,23,42,.14),0 0 0 .5px rgba(15,23,42,.12),inset 0 1px 0 rgba(255,255,255,.95);
        backdrop-filter:blur(24px);-webkit-backdrop-filter:blur(24px);color:#1d1d1f}
      body.dark .shell{background:rgba(26,28,36,.95);border-color:rgba(255,255,255,.18);
        box-shadow:0 14px 28px -4px rgba(0,0,0,.55),0 4px 12px rgba(0,0,0,.36),0 0 0 .5px rgba(255,255,255,.08),inset 0 1px 0 rgba(255,255,255,.14);color:#f5f5f7}
      .hd{position:relative;height:34px;display:flex;align-items:center;justify-content:space-between;padding:0 10px 0 12px;flex:none;
        cursor:grab;border-bottom:1px solid rgba(15,23,42,.07)}
      .hd:active{cursor:grabbing}
      body.dark .hd{border-bottom-color:rgba(255,255,255,.08)}
      .lights{display:flex;align-items:center;gap:7px;z-index:1}
      .tl{width:12px;height:12px;border-radius:50%;display:inline-flex;align-items:center;justify-content:center;
        text-decoration:none;cursor:pointer;position:relative;transition:filter .12s,transform .1s}
      .tl:active{transform:scale(.9);filter:brightness(.88)}
      .tl.red{background:#ff5f57;border:.5px solid rgba(224,68,62,.85)}
      .tl.yel{background:#febc2e;border:.5px solid rgba(216,158,36,.85)}
      .tl.grn{background:#28c840;border:.5px solid rgba(26,171,41,.85)}
      .tl svg{width:7px;height:7px;stroke:rgba(70,12,8,.78);stroke-width:2.2;stroke-linecap:round;stroke-linejoin:round;fill:none;opacity:0;transition:opacity .12s}
      .tl.yel svg{stroke:rgba(120,72,0,.82)}
      .tl.grn svg{stroke:rgba(0,82,16,.82)}
      .lights:hover .tl svg{opacity:1}
      .brand{position:absolute;left:50%;transform:translateX(-50%);display:flex;align-items:center;gap:6px;pointer-events:none;max-width:48%;overflow:hidden}
      .dot{width:7px;height:7px;border-radius:50%;background:linear-gradient(135deg,#38bdf8,#6366f1);box-shadow:0 0 0 2.5px rgba(99,102,241,.16);flex:none}
      .title{font-size:12.5px;font-weight:600;letter-spacing:-.01em;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
      .hd-right{display:flex;align-items:center;gap:6px;z-index:2}
      .ext-sw{display:none;max-width:112px;height:22px;padding:0 18px 0 7px;border-radius:999px;font-size:11px;font-weight:500;
        color:inherit;background:rgba(15,23,42,.06);border:1px solid rgba(15,23,42,.12);outline:none;cursor:pointer;
        text-overflow:ellipsis;overflow:hidden;white-space:nowrap}
      body.dark .ext-sw{background:rgba(255,255,255,.08);border-color:rgba(255,255,255,.14)}
      .ext-sw:hover{border-color:rgba(99,102,241,.45)}
      .body-slot{flex:1;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:10px;opacity:.72}
      .spin{width:20px;height:20px;border-radius:50%;border:2px solid rgba(99,102,241,.22);border-top-color:#6366f1;animation:sp .8s linear infinite}
      body.dark .spin{border-color:rgba(255,255,255,.16);border-top-color:#818cf8}
      .load-txt{font-size:12px;font-weight:500;opacity:.7}
      .login-slot,.guide-slot{flex:1;display:none;flex-direction:column;align-items:center;justify-content:center;gap:12px;padding:24px;text-align:center}
      .lg-badge{width:54px;height:54px;border-radius:16px;display:flex;align-items:center;justify-content:center;
        background:linear-gradient(135deg,#6366f1,#8b5cf6);color:#fff;font-size:24px;font-weight:700;
        box-shadow:0 10px 24px rgba(99,102,241,.28)}
      .lg-title{font-size:16px;font-weight:600;letter-spacing:-.01em}
      .lg-sub{font-size:12.5px;opacity:.68;line-height:1.55;max-width:260px}
      .lg-btn{margin-top:6px;display:inline-flex;align-items:center;justify-content:center;min-width:148px;height:36px;padding:0 18px;
        border-radius:999px;background:linear-gradient(135deg,#4f46e5,#6366f1);color:#fff;font-size:13px;font-weight:600;
        text-decoration:none;box-shadow:0 6px 16px rgba(79,70,229,.28);transition:transform .12s,filter .12s}
      .lg-btn:hover{filter:brightness(1.06)}
      .lg-btn:active{transform:scale(.97)}
      .lg-btn-sec{display:inline-flex;align-items:center;justify-content:center;min-width:148px;height:34px;padding:0 16px;
        border-radius:999px;border:1px solid rgba(15,23,42,.16);background:rgba(15,23,42,.04);color:inherit;font-size:12.5px;font-weight:500;
        text-decoration:none;transition:background .12s,border-color .12s}
      body.dark .lg-btn-sec{border-color:rgba(255,255,255,.18);background:rgba(255,255,255,.06)}
      .lg-btn-sec:hover{border-color:rgba(99,102,241,.45)}
      .guide-tip{font-size:11.5px;opacity:.58;line-height:1.5;max-width:260px}
      .lg-retry{font-size:12px;opacity:.62;color:inherit;text-decoration:none;padding:4px 8px;border-radius:8px;transition:opacity .12s}
      .lg-retry:hover{opacity:.95}
      @keyframes sp{to{transform:rotate(360deg)}}
    </style></head><body class="${dark ? 'dark' : ''}"><div class="shell">
      <div class="hd" id="hd" title="按住拖动移动窗口">
        <div class="lights">
          <a class="tl red" href="panvo-ext://close" title="关闭窗口"><svg viewBox="0 0 12 12"><path d="M3 3l6 6M9 3l-6 6"/></svg></a>
          <a class="tl yel" id="tl-min" href="panvo-ext://minimize" title="最小化到顶部 (${badge})"><svg viewBox="0 0 12 12"><path d="M2.5 6h7"/></svg></a>
          <a class="tl grn" href="panvo-ext://toggle-size" title="切换迷你/标准尺寸"><svg viewBox="0 0 12 12"><path d="M3 7.5V9h1.5M9 4.5V3H7.5M3 9l6-6"/></svg></a>
        </div>
        <div class="brand"><span class="dot"></span><span class="title" id="shell-title">Muse</span></div>
        <div class="hd-right">
          <select class="ext-sw" id="ext-switcher" title="切换侧边栏扩展"></select>
        </div>
      </div>
      <div class="body-slot" id="loading-slot">
        <div class="spin"></div>
        <div class="load-txt" id="load-txt">正在加载侧边栏…</div>
        <div id="loading-slow" style="display:none;flex-direction:column;align-items:center;gap:8px;margin-top:8px">
          <div style="font-size:11.5px;opacity:.62;max-width:230px;line-height:1.45" id="slow-hint">扩展响应较慢，可重试或直接打开网页</div>
          <div style="display:flex;gap:8px;margin-top:2px">
            <a class="lg-btn" style="min-width:96px;height:30px;font-size:12px;margin-top:0;padding:0 14px" href="panvo-ext://reload">重新加载</a>
            <a class="lg-retry" style="display:inline-flex;align-items:center;height:30px;padding:0 10px;border:1px solid rgba(128,128,128,.28);border-radius:999px;opacity:.85" href="panvo-ext://signin">打开网页</a>
          </div>
        </div>
      </div>
      <div class="login-slot" id="login-slot">
        <div class="lg-badge">M</div>
        <div class="lg-title">登录 Muse</div>
        <div class="lg-sub">登录账号后即可在侧边栏使用 Muse</div>
        <a class="lg-btn" href="panvo-ext://signin">登录 Muse</a>
        <a class="lg-retry" href="panvo-ext://reload">已登录？刷新重试</a>
      </div>
      <div class="guide-slot" id="guide-slot">
        <div class="lg-badge">AI</div>
        <div class="lg-title">安装侧边栏 AI 扩展</div>
        <div class="lg-sub">当前尚未安装 AI 或侧边栏扩展。前往 Panvo 商店「AI 与侧边栏」分类安装原版扩展，或复制本地 MCP 配置接入外部 AI 客户端。</div>
        <a class="lg-btn" href="panvo-ext://open-store-ai">前往 Panvo 商店</a>
        <a class="lg-btn-sec" id="guide-copy-mcp" href="panvo-ext://copy-mcp">复制本地 MCP 配置</a>
        <div class="guide-tip" id="guide-tip">支持任意声明了 side_panel 的 Chrome 扩展</div>
      </div>
    </div><script>
      window.__setMuseShortcut = txt => {
        const m = document.getElementById('tl-min'); if (m) m.title = '最小化到顶部 (' + txt + ')';
      };
      window.__setShellHeader = (title, items, activeId) => {
        const t = document.getElementById('shell-title');
        const name = String(title || '侧边栏').trim() || '侧边栏';
        if (t) t.textContent = name;
        const lt = document.getElementById('load-txt');
        if (lt) lt.textContent = '正在连接 ' + name + '…';
        const sw = document.getElementById('ext-switcher');
        if (sw) {
          const list = Array.isArray(items) ? items : [];
          if (list.length >= 2) {
            sw.innerHTML = '';
            for (const it of list) {
              const opt = document.createElement('option');
              opt.value = String(it.id || '');
              opt.textContent = String(it.name || it.id || '扩展');
              if (opt.value && opt.value === String(activeId || '')) opt.selected = true;
              sw.appendChild(opt);
            }
            sw.style.display = 'inline-block';
          } else {
            sw.style.display = 'none';
          }
        }
      };
      const swEl = document.getElementById('ext-switcher');
      if (swEl) {
        swEl.addEventListener('change', () => {
          const id = String(swEl.value || '').trim();
          if (id) location.href = 'panvo-ext://switch-ext?id=' + encodeURIComponent(id);
        });
      }
      let slowTm = null;
      const armSlowTimer = () => {
        if (slowTm) clearTimeout(slowTm);
        slowTm = setTimeout(() => {
          const ld = document.getElementById('loading-slot');
          if (ld && getComputedStyle(ld).display !== 'none') {
            window.__setMuseLoadingSlow?.(true, '正在同步登录态，若未登录可直接打开网页');
          }
        }, 2000);
      };
      window.__setMuseShellState = mode => {
        const ld = document.getElementById('loading-slot');
        const lg = document.getElementById('login-slot');
        const gd = document.getElementById('guide-slot');
        const sl = document.getElementById('loading-slow');
        const isLogin = mode === 'login';
        const isGuide = mode === 'guide';
        const isReady = mode === 'ready';
        if (ld) ld.style.display = (!isLogin && !isGuide && !isReady) ? 'flex' : 'none';
        if (lg) lg.style.display = isLogin ? 'flex' : 'none';
        if (gd) gd.style.display = isGuide ? 'flex' : 'none';
        if (sl && (isLogin || isGuide || isReady)) sl.style.display = 'none';
        if (isLogin || isGuide || isReady) { if (slowTm) { clearTimeout(slowTm); slowTm = null; } }
        else armSlowTimer();
      };
      window.__setMuseLoadingSlow = (show, msg) => {
        const sl = document.getElementById('loading-slow');
        const hint = document.getElementById('slow-hint');
        if (hint && msg) hint.textContent = msg;
        if (sl) sl.style.display = show ? 'flex' : 'none';
      };
      armSlowTimer();
      const hd = document.getElementById('hd');
      let dragging = false;
      const endDrag = () => {
        if (!dragging) return;
        dragging = false;
        location.href = 'panvo-ext://drag-end';
      };
      hd.addEventListener('pointerdown', e => {
        if (e.button !== 0 || e.target.closest('a,button,select,option')) return;
        dragging = true;
        try { hd.setPointerCapture(e.pointerId); } catch {}
        location.href = 'panvo-ext://drag-start';
      });
      hd.addEventListener('pointerup', endDrag);
      hd.addEventListener('pointercancel', endDrag);
      hd.addEventListener('lostpointercapture', endDrag);
      window.addEventListener('blur', endDrag);
    </script></body></html>`);
  }
  function ensureExtShellView() {
    if (extShellView?.webContents && !extShellView.webContents.isDestroyed()) {
      return extShellView;
    }
    if (!ctx.win || ctx.win.isDestroyed()) return null;
    const view = new WebContentsView({
      webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true },
    });
    extShellView = view;
    try { view.setBackgroundColor('#00000000'); } catch {}
    view.setBorderRadius(0);
    view.setVisible(false);
    ctx.win.contentView.addChildView(view);
    const swc = view.webContents;
    swc.on('will-navigate', (ev, navUrl) => {
      const target = String(navUrl || '');
      if (target.startsWith('panvo-ext://close')) {
        ev.preventDefault();
        if (extShellGuideMode || (ctx.extPopupMeta && !ctx.extPopupMeta.isMuse)) {
          closeExtPopupView();
        } else {
          minimizeExtPopupView();
        }
      } else if (target.startsWith('panvo-ext://minimize')) {
        ev.preventDefault();
        if (extShellGuideMode) closeExtPopupView();
        else minimizeExtPopupView();
      } else if (target.startsWith('panvo-ext://toggle-size')) {
        ev.preventDefault();
        extDrawerCompact = !extDrawerCompact;
        applyMuseZoom();
        positionExtDrawer();
      } else if (target.startsWith('panvo-ext://switch-ext')) {
        ev.preventDefault();
        try {
          const u = new URL(target);
          const nextId = String(u.searchParams.get('id') || '').trim();
          if (nextId) openExtSidePanel(nextId, { forceOpen: true });
        } catch {}
      } else if (target.startsWith('panvo-ext://open-store-ai')) {
        ev.preventDefault();
        try {
          ctx.sendMain?.('muse-setup-event', { type: 'open-ext-store-category', category: 'ai' });
        } catch {}
        if (extShellGuideMode) closeExtPopupView();
      } else if (target.startsWith('panvo-ext://copy-mcp')) {
        ev.preventDefault();
        try {
          clipboard.writeText(buildLocalMcpConfigJson());
          ctx.sendMain?.('muse-setup-event', { type: 'mcp-config-copied' });
        } catch {}
      } else if (target.startsWith('panvo-ext://drag-start')) {
        ev.preventDefault();
        startExtDrawerDrag();
      } else if (target.startsWith('panvo-ext://drag-end')) {
        ev.preventDefault();
        stopExtDrawerDrag();
      } else if (target.startsWith('panvo-ext://signin')) {
        ev.preventDefault();
        const loginUrl = 'https://' + ['muse', 'ai'].join('.');
        if (ctx.win && !ctx.win.isDestroyed()) {
          ctx.win.webContents.send('open-window', { url: loginUrl, profileId: '', forceNew: true });
        }
        startMuseShellLoginPoll();
      } else if (target.startsWith('panvo-ext://reload')) {
        ev.preventDefault();
        if (ctx.extPopupMeta && !ctx.extPopupMeta.isMuse && extPopupView && !extPopupView.webContents.isDestroyed()) {
          setMuseShellState('loading');
          try { extPopupView.webContents.reload(); } catch {}
          return;
        }
        setMuseShellState('loading');
        Promise.resolve(ctx.hasMuseAuthSession?.()).catch(() => false).then(signedIn => {
          if (signedIn) {
            ctx._museAllowSubFrame = true;
            stopMuseShellLoginPoll();
            const ext = findMuseExtension();
            if (ext) {
              closeExtPopupView();
              openExtPopupView({ winId: null, extId: ext.id, url: ext.url, pinned: true, useCmdChannel: true, isSidePanel: true, name: ext.name });
            }
          } else {
            ctx._museAllowSubFrame = false;
            setMuseShellState('login');
          }
        });
      }
    });
    swc.on('before-input-event', (ev, input) => {
      if (isMuseDrawerShortcut(input)) { ev.preventDefault(); toggleExtDrawer(); return; }
      if (input.type === 'keyDown' && input.key === 'Escape' && (!extPopupPinned || extShellGuideMode)) { ev.preventDefault(); closeExtPopupView(); }
    });
    swc.once('destroyed', () => {
      stopExtDrawerDrag();
      stopMuseShellLoginPoll();
      if (extShellView === view) extShellView = null;
    });
    swc.once('did-finish-load', () => {
      if (extShellPendingMode) setMuseShellState(extShellPendingMode);
      if (extShellPendingHeader) {
        const h = extShellPendingHeader;
        view.webContents.executeJavaScript(
          `window.__setShellHeader?.(${JSON.stringify(h.title)}, ${JSON.stringify(h.items)}, ${JSON.stringify(h.activeId)})`
        ).catch(() => {});
      }
    });
    swc.loadURL(museShellHTML(nativeTheme.shouldUseDarkColors)).catch(() => {});
    ensureExtMorphView();
    return view;
  }
  let extShellPendingMode = 'loading';
  let extShellLoginPollTimer = null;
  function setMuseShellState(mode) {
    const normalized = (mode === 'login' || mode === 'guide' || mode === 'ready') ? mode : 'loading';
    extShellPendingMode = normalized;
    if (extShellView?.webContents && !extShellView.webContents.isDestroyed()) {
      extShellView.webContents.executeJavaScript(`window.__setMuseShellState?.(${JSON.stringify(extShellPendingMode)})`).catch(() => {});
    }
  }
  function syncExtShellHeader(title, activeId) {
    const items = listSidePanelExtensions().map(x => ({ id: x.id, name: x.name }));
    const header = { title: String(title || '侧边栏').trim() || '侧边栏', items, activeId: String(activeId || '') };
    extShellPendingHeader = header;
    if (extShellView?.webContents && !extShellView.webContents.isDestroyed()) {
      extShellView.webContents.executeJavaScript(
        `window.__setShellHeader?.(${JSON.stringify(header.title)}, ${JSON.stringify(header.items)}, ${JSON.stringify(header.activeId)})`
      ).catch(() => {});
    }
  }
  function stopMuseShellLoginPoll() {
    if (extShellLoginPollTimer) { clearInterval(extShellLoginPollTimer); extShellLoginPollTimer = null; }
  }
  function startMuseShellLoginPoll() {
    if (extShellLoginPollTimer) return;
    const startedAt = Date.now();
    let checking = false;
    let lastSyncAt = 0;
    let webSignedInSince = 0;
    let didFallbackReload = false;
    extShellLoginPollTimer = setInterval(async () => {
      if (checking) return;
      if (Date.now() - startedAt > 10 * 60 * 1000) { stopMuseShellLoginPoll(); return; }
      if (!extPopupView || !extShellView) { stopMuseShellLoginPoll(); return; }
      checking = true;
      try {
        const drawerSignedIn = Boolean(await isMuseDrawerSignedIn().catch(() => false));
        if (drawerSignedIn) {
          stopMuseShellLoginPoll();
          try { ctx.onMuseAuthVerified?.(); } catch {}
          return;
        }
        const webSignedIn = Boolean(await isMuseWebWindowSignedIn().catch(() => false));
        if (webSignedIn) {
          const now = Date.now();
          if (!webSignedInSince) webSignedInSince = now;
          if (now - lastSyncAt > 2200) {
            lastSyncAt = now;
            await triggerMuseAuthSync();
          }
          if (!didFallbackReload && now - webSignedInSince > 4500) {
            didFallbackReload = true;
            ctx._museAllowSubFrame = true;
            setMuseShellState('loading');
            try { await session.fromPartition(ctx.PARTITION)?.cookies?.flushStore?.(); } catch {}
            const ext = findMuseExtension();
            if (ext && extPopupView) {
              const wasMin = extPopupMinimized;
              closeExtPopupView();
              openExtPopupView({ winId: null, extId: ext.id, url: ext.url, pinned: !wasMin, useCmdChannel: true });
            }
          }
        } else {
          webSignedInSince = 0;
        }
      } catch {} finally { checking = false; }
    }, 1000);
  }
  function museMorphHTML() {
    return 'data:text/html;charset=utf-8,' + encodeURIComponent(`<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><style>
      *{box-sizing:border-box;margin:0;padding:0;user-select:none;pointer-events:none;font-family:-apple-system,"SF Pro Text","PingFang SC","Microsoft YaHei UI",sans-serif}
      html,body{width:100%;height:100%;overflow:hidden;background:transparent}
      #card{position:fixed;left:0;top:0;width:0;height:0;overflow:hidden;opacity:0;will-change:left,top,width,height,border-radius,opacity,box-shadow}
      .layer{position:absolute;inset:0;width:100%;height:100%}
      .layer-pill{display:flex;align-items:center;gap:10px;padding:4px 16px 4px 4px;background:rgba(58,54,48,.88);border:1px solid rgba(255,255,255,.22);box-shadow:inset 0 1px 0 rgba(255,255,255,.16);border-radius:inherit}
      .p-orb{width:44px;height:44px;border-radius:50%;flex:none;background:#fff;display:flex;align-items:center;justify-content:center;overflow:hidden}
      .p-orb img{width:100%;height:100%;object-fit:cover;object-position:center top;display:none}
      .p-orb.has-img img{display:block}
      .p-orb .fb{color:#4f46e5;font-size:18px;font-weight:700}
      .p-orb.has-img .fb{display:none}
      .p-lbl{flex:1;min-width:0;font-size:14.5px;font-weight:500;color:#fff;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
      .layer-win{display:flex;flex-direction:column;background:rgba(248,249,252,.96);border:1px solid rgba(15,23,42,.20);border-radius:inherit;transform-origin:center center}
      body.dark .layer-win{background:rgba(28,30,36,.94);border-color:rgba(255,255,255,.14)}
      .w-hdr{height:34px;flex:none;display:flex;align-items:center;justify-content:center;position:relative;border-bottom:1px solid rgba(15,23,42,.08);padding:0 12px}
      body.dark .w-hdr{border-bottom-color:rgba(255,255,255,.08)}
      .w-dots{position:absolute;left:12px;display:flex;gap:7px}
      .w-dots i{width:11px;height:11px;border-radius:50%;display:block}
      .w-dots i:nth-child(1){background:#ff5f57}
      .w-dots i:nth-child(2){background:#febc2e}
      .w-dots i:nth-child(3){background:#28c840}
      .w-title{font-size:12.5px;font-weight:600;color:rgba(15,23,42,.82);display:flex;align-items:center;gap:6px}
      body.dark .w-title{color:rgba(255,255,255,.88)}
      .w-title b{width:7px;height:7px;border-radius:50%;background:#3b82f6;display:inline-block}
      .w-body{flex:1;min-height:0;position:relative;overflow:hidden;background:transparent}
      .w-body img{width:100%;height:100%;object-fit:cover;object-position:top left;display:none}
      .w-body.has-snap img{display:block}
    </style></head><body>
      <div id="card">
        <div class="layer layer-win" id="l-win">
          <div class="w-hdr"><div class="w-dots"><i></i><i></i><i></i></div><div class="w-title"><b></b>Muse</div></div>
          <div class="w-body" id="w-body"><img id="w-snap" alt=""></div>
        </div>
        <div class="layer layer-pill" id="l-pill">
          <div class="p-orb" id="p-orb"><img id="p-av" alt=""><span class="fb">M</span></div>
          <div class="p-lbl" id="p-lbl">Muse</div>
        </div>
      </div>
    <script>
      const card = document.getElementById('card');
      const lWin = document.getElementById('l-win');
      const lPill = document.getElementById('l-pill');
      const pOrb = document.getElementById('p-orb');
      const pAv = document.getElementById('p-av');
      const pLbl = document.getElementById('p-lbl');
      const wBody = document.getElementById('w-body');
      const wSnap = document.getElementById('w-snap');
      let activeAnims = [];
      const cancelAll = () => { for (const a of activeAnims) { try { a.cancel(); } catch {} } activeAnims = []; };
      window.__cancelMuseMorph = () => { cancelAll(); card.style.opacity = '0'; };
      window.__playMuseMorph = cfg => new Promise(resolve => {
        cancelAll();
        if (!cfg || !cfg.from || !cfg.to) { resolve(); return; }
        if (typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches) { resolve(); return; }
        document.body.classList.toggle('dark', !!cfg.dark);
        pLbl.textContent = cfg.label || 'Muse';
        if (cfg.avatarSrc) { pAv.src = cfg.avatarSrc; pOrb.classList.add('has-img'); } else { pOrb.classList.remove('has-img'); pAv.removeAttribute('src'); }
        if (cfg.snapshotSrc) { wSnap.src = cfg.snapshotSrc; wBody.classList.add('has-snap'); } else { wBody.classList.remove('has-snap'); wSnap.removeAttribute('src'); }
        const isOpen = cfg.dir === 'open';
        const dur = Math.max(160, Math.min(480, Number(cfg.duration) || (isOpen ? 310 : 270)));
        const ease = isOpen ? 'cubic-bezier(0.16, 1, 0.3, 1)' : 'cubic-bezier(0.22, 1, 0.36, 1)';
        const f = cfg.from, t = cfg.to;
        const rFrom = (isOpen ? 26 : 16) + 'px';
        const rTo = (isOpen ? 16 : 26) + 'px';
        const shPill = '0 8px 24px rgba(0,0,0,.22)';
        const shWin = '0 18px 48px rgba(0,0,0,.26)';
        card.style.opacity = '1';
        card.style.left = f.x + 'px';
        card.style.top = f.y + 'px';
        card.style.width = f.width + 'px';
        card.style.height = f.height + 'px';
        card.style.borderRadius = rFrom;
        const aCard = card.animate([
          { left: f.x + 'px', top: f.y + 'px', width: f.width + 'px', height: f.height + 'px', borderRadius: rFrom, boxShadow: isOpen ? shPill : shWin },
          { left: t.x + 'px', top: t.y + 'px', width: t.width + 'px', height: t.height + 'px', borderRadius: rTo, boxShadow: isOpen ? shWin : shPill },
        ], { duration: dur, easing: ease, fill: 'forwards' });
        const aPill = lPill.animate(isOpen
          ? [{ opacity: 1, offset: 0 }, { opacity: 0, offset: 0.45 }, { opacity: 0, offset: 1 }]
          : [{ opacity: 0, offset: 0 }, { opacity: 0, offset: 0.42 }, { opacity: 1, offset: 1 }],
          { duration: dur, easing: 'ease-out', fill: 'forwards' }
        );
        const aWin = lWin.animate(isOpen
          ? [{ opacity: 0, transform: 'scale(0.96)', offset: 0 }, { opacity: 0.35, transform: 'scale(0.985)', offset: 0.25 }, { opacity: 1, transform: 'scale(1)', offset: 1 }]
          : [{ opacity: 1, transform: 'scale(1)', offset: 0 }, { opacity: 0.25, transform: 'scale(0.97)', offset: 0.55 }, { opacity: 0, transform: 'scale(0.94)', offset: 1 }],
          { duration: dur, easing: ease, fill: 'forwards' }
        );
        activeAnims = [aCard, aPill, aWin];
        aCard.onfinish = () => resolve();
        aCard.oncancel = () => resolve();
      });
    </script></body></html>`);
  }
  function ensureExtMorphView() {
    if (extMorphView?.webContents && !extMorphView.webContents.isDestroyed()) return extMorphView;
    if (!ctx.win || ctx.win.isDestroyed()) return null;
    const view = new WebContentsView({
      webPreferences: { partition: ctx.PARTITION, contextIsolation: true, nodeIntegration: false, sandbox: true },
    });
    extMorphView = view;
    extMorphReady = false;
    try { view.setBackgroundColor('#00000000'); } catch {}
    view.setVisible(false);
    ctx.win.contentView.addChildView(view);
    const mwc = view.webContents;
    mwc.once('did-finish-load', () => { if (extMorphView === view) extMorphReady = true; });
    mwc.once('destroyed', () => { if (extMorphView === view) { extMorphView = null; extMorphReady = false; } });
    mwc.loadURL(museMorphHTML()).catch(() => {});
    return view;
  }
  function cancelExtMorph() {
    extMorphToken++;
    if (extMorphTimer) { clearTimeout(extMorphTimer); extMorphTimer = null; }
    if (extMorphView && !extMorphView.webContents.isDestroyed()) {
      try { extMorphView.setVisible(false); } catch {}
      try { extMorphView.webContents.executeJavaScript('window.__cancelMuseMorph?.()').catch(() => {}); } catch {}
    }
  }
  async function captureMuseSnapshotQuick(view, timeoutMs = 45) {
    try {
      const pwc = view?.webContents;
      if (!pwc || pwc.isDestroyed()) return extLastSnapshotUrl || '';
      const snap = await Promise.race([
        pwc.capturePage().then(img => {
          if (!img || img.isEmpty()) return '';
          const sz = img.getSize();
          const resized = sz.width > 380 ? img.resize({ width: 380, quality: 'good' }) : img;
          return 'data:image/jpeg;base64,' + resized.toJPEG(82).toString('base64');
        }).catch(() => ''),
        new Promise(r => setTimeout(() => r(''), timeoutMs)),
      ]);
      if (snap) extLastSnapshotUrl = snap;
      return snap || extLastSnapshotUrl || '';
    } catch {
      return extLastSnapshotUrl || '';
    }
  }
  function runMuseMorph({ dir, from, to, snapshotSrc = '', onCommit }) {
    cancelExtMorph();
    const token = extMorphToken;
    const commit = () => {
      if (token !== extMorphToken) return;
      try { onCommit?.(); } catch {}
    };
    const mv = ensureExtMorphView();
    if (!mv || !extMorphReady || !ctx.win || ctx.win.isDestroyed() || !from || !to) {
      commit();
      return;
    }
    const b = ctx.win.getContentBounds();
    const dur = dir === 'open' ? 310 : 270;
    try {
      mv.setBounds({ x: 0, y: 0, width: Math.max(1, b.width), height: Math.max(1, b.height) });
      ctx.win.contentView.addChildView(mv);
      mv.setVisible(true);
    } catch {
      commit();
      return;
    }
    let finished = false;
    const done = () => {
      if (finished) return;
      finished = true;
      if (extMorphTimer) { clearTimeout(extMorphTimer); extMorphTimer = null; }
      if (token !== extMorphToken) return;
      commit();
      setTimeout(() => {
        if (token === extMorphToken && extMorphView && !extMorphView.webContents.isDestroyed()) {
          try { extMorphView.setVisible(false); } catch {}
        }
      }, 28);
    };
    extMorphTimer = setTimeout(done, dur + 120);
    const payload = {
      dir,
      from,
      to,
      duration: dur,
      dark: nativeTheme.shouldUseDarkColors,
      avatarSrc: resolveMuseOrbAvatar(),
      label: getMuseOrbLabel(),
      snapshotSrc: snapshotSrc || extLastSnapshotUrl || '',
    };
    mv.webContents.executeJavaScript(`window.__playMuseMorph?.(${JSON.stringify(payload)})`).then(done).catch(done);
  }
  function layoutMuseViews(px, py, pw, ph) {
    extDrawerSize = { width: pw, height: ph };
    if (extShellView && !extShellView.webContents.isDestroyed()) {
      extShellView.setBounds({
        x: px - MUSE_SHELL_PAD_X,
        y: py - MUSE_SHELL_PAD_TOP,
        width: pw + MUSE_SHELL_PAD_X * 2,
        height: ph + MUSE_SHELL_PAD_TOP + MUSE_SHELL_PAD_BOTTOM,
      });
      if (extPopupView && !extPopupView.webContents.isDestroyed()) {
        extPopupView.setBounds({
          x: px + 1,
          y: py + MUSE_SHELL_HEADER_H,
          width: Math.max(200, pw - 2),
          height: Math.max(200, ph - MUSE_SHELL_HEADER_H - 1),
        });
      }
    } else if (extPopupView && !extPopupView.webContents.isDestroyed()) {
      extPopupView.setBounds({ x: px, y: py, width: pw, height: ph });
    }
  }
  function resolveExtDisplayName(ext) {
    const raw = String(ext?.name || ext?.manifest?.name || '').trim();
    if (raw && !/^__MSG_/.test(raw)) return raw;
    if (ext?.path && /^__MSG_(.+)__$/.test(raw)) {
      const key = raw.slice(6, -2);
      const locs = [ext?.manifest?.default_locale, 'zh_CN', 'en'].filter(Boolean);
      for (const loc of locs) {
        try {
          const p = path.join(ext.path, '_locales', loc, 'messages.json');
          if (!fs.existsSync(p)) continue;
          const msgs = JSON.parse(fs.readFileSync(p, 'utf8'));
          const hit = msgs?.[key]?.message || msgs?.[key.toLowerCase()]?.message;
          if (hit) return String(hit).trim();
        } catch {}
      }
    }
    return raw || ext?.id || '扩展';
  }
  function isMuseExtensionObj(x) {
    if (!x) return false;
    if (String(x.id || '').toLowerCase() === MUSE_CWS_ID) return true;
    const name = String(x?.name || x?.manifest?.name || '');
    const desc = String(x?.manifest?.description || '');
    const p = String(x?.path || '');
    return /\bmuse\b|muse\s*(ai|assistant|extension|panvo)/i.test(name)
      || /muse\.ai|museai\.com|muse-panvo/i.test(desc + ' ' + p);
  }
  function isMuseExtIdOrUrl(extId, url) {
    const idStr = String(extId || '');
    const urlStr = String(url || '');
    if (/muse/i.test(idStr) || idStr.toLowerCase() === MUSE_CWS_ID || new RegExp(MUSE_CWS_ID, 'i').test(urlStr)) return true;
    const museExt = findMuseExtension();
    return Boolean(museExt && museExt.id === idStr);
  }
  function findMuseExtension() {
    try {
      const ses = session.fromPartition(ctx.PARTITION);
      const extApi = ses.extensions || ses;
      const list = extApi && extApi.getAllExtensions ? extApi.getAllExtensions() : [];
      const hit = list.find(isMuseExtensionObj);
      if (!hit) return null;
      const m = hit.manifest || {};
      const rel = getSidePanelPathFromManifest(m) || m.action?.default_popup || '';
      if (!rel) return null;
      return {
        id: hit.id,
        name: resolveExtDisplayName(hit) || 'Muse',
        version: m.version || hit.version || '',
        path: hit.path || '',
        url: `chrome-extension://${hit.id}/${String(rel).replace(/^\/+/, '')}`,
        isMuse: true,
      };
    } catch { return null; }
  }
  function listSidePanelExtensions() {
    try {
      const ses = session.fromPartition(ctx.PARTITION);
      const extApi = ses.extensions || ses;
      const list = extApi && extApi.getAllExtensions ? extApi.getAllExtensions() : [];
      const out = [];
      for (const x of list) {
        const m = x?.manifest || {};
        const isMuse = isMuseExtensionObj(x);
        const rel = getSidePanelPathFromManifest(m) || (isMuse ? (m.action?.default_popup || '') : '');
        if (!rel) continue;
        out.push({
          id: x.id,
          name: resolveExtDisplayName(x),
          version: m.version || x.version || '',
          path: String(rel).replace(/^\/+/, ''),
          url: `chrome-extension://${x.id}/${String(rel).replace(/^\/+/, '')}`,
          isMuse,
        });
      }
      out.sort((a, b) => (b.isMuse ? 1 : 0) - (a.isMuse ? 1 : 0) || a.name.localeCompare(b.name));
      return out;
    } catch { return []; }
  }
  function buildLocalMcpConfigJson() {
    const port = Number(ctx.mcpPort || 19280) || 19280;
    const proto = ['ht', 'tp://'].join('');
    const host = ['127', '0', '0', '1'].join('.');
    const endpoint = `${proto}${host}:${port}/mcp`;
    return JSON.stringify({
      mcpServers: {
        panvo: {
          type: 'http',
          url: endpoint,
        },
      },
    }, null, 2);
  }
  function openEmptySidePanelGuide() {
    if (!ctx.win || ctx.win.isDestroyed()) return { ok: false, error: '主窗口不可用' };
    closeExtPopupView();
    const shell = ensureExtShellView();
    if (!shell) return { ok: false, error: '侧边栏宿主创建失败' };
    extShellGuideMode = true;
    extPopupPinned = true;
    extPopupMinimized = false;
    extPopupPrewarmed = false;
    activeSidePanelMeta = null;
    syncExtShellHeader('侧边栏扩展', '');
    setMuseShellState('guide');
    positionExtDrawer();
    shell.setVisible(true);
    try { ctx.win.contentView.addChildView(shell); } catch {}
    try { shell.webContents.focus(); } catch {}
    return { ok: true, open: true, guide: true };
  }
  function openExtSidePanel(extId, opts = {}) {
    if (!ctx.win || ctx.win.isDestroyed()) return { ok: false, error: '主窗口不可用' };
    const all = listSidePanelExtensions();
    const targetId = String(extId || '').trim();
    let hit = targetId ? all.find(x => x.id === targetId) : null;
    if (!hit && targetId && opts.url) {
      const isMuse = isMuseExtIdOrUrl(targetId, opts.url);
      hit = {
        id: targetId,
        name: String(opts.name || (isMuse ? 'Muse' : '扩展侧边栏')).trim() || '扩展侧边栏',
        url: String(opts.url),
        isMuse,
      };
    }
    if (!hit && !targetId) {
      if (lastSidePanelExtId) hit = all.find(x => x.id === lastSidePanelExtId) || null;
      if (!hit) hit = all[0] || null;
    }
    if (!hit) {
      return openEmptySidePanelGuide();
    }
    if (hit.isMuse) {
      lastSidePanelExtId = hit.id;
      return toggleExtDrawer({ ...opts, extId: hit.id, url: hit.url, forceOpen: opts.forceOpen !== false, allowWhenDisabled: true });
    }
    lastSidePanelExtId = hit.id;
    if (extPopupView && ctx.extPopupMeta?.extId === hit.id && !opts.forceOpen && !extPopupMinimized) {
      return minimizeExtPopupView();
    }
    const ok = openExtPopupView({
      winId: opts.winId || null,
      extId: hit.id,
      url: opts.url || hit.url,
      pinned: true,
      useCmdChannel: false,
      isSidePanel: true,
      name: opts.name || hit.name,
    });
    return { ok, open: ok, extId: hit.id, name: opts.name || hit.name, pinned: ok, minimized: false };
  }
  function getExtDrawerBounds(b) {
    const defaultPy = 42;
    const pw = extDrawerCompact
      ? Math.max(300, Math.min(332, Math.round(b.width * 0.23), b.width - 24))
      : Math.max(360, Math.min(410, Math.round(b.width * 0.30), b.width - 24));
    const ph = extDrawerCompact
      ? Math.max(380, Math.min(490, Math.round(b.height * 0.58), b.height - defaultPy - 24))
      : Math.max(460, Math.min(640, Math.round(b.height * 0.80), b.height - defaultPy - 24));
    const maxX = Math.max(8, b.width - pw - 8);
    const maxY = Math.max(36, b.height - ph - 8);
    const saved = loadSavedExtDrawerPos();
    let px;
    let py;
    if (saved) {
      px = Math.max(8, Math.min(maxX, saved.x));
      py = Math.max(36, Math.min(maxY, saved.y));
    } else if (!ctx.getMuseConfig?.().configured) {
      px = Math.max(8, b.width - pw - 12);
      py = Math.max(36, Math.min(maxY, defaultPy));
    } else {
      const orb = getExtAvatarBounds(b);
      const gap = 10;
      const leftX = orb.x - pw - gap;
      const rightX = orb.x + orb.width + gap;
      const preferLeft = (orb.x + orb.width / 2) >= b.width / 2;
      if (preferLeft && leftX >= 8) {
        px = leftX;
        py = Math.max(36, Math.min(maxY, orb.y));
      } else if (!preferLeft && rightX <= maxX) {
        px = rightX;
        py = Math.max(36, Math.min(maxY, orb.y));
      } else if (leftX >= 8) {
        px = leftX;
        py = Math.max(36, Math.min(maxY, orb.y));
      } else if (rightX <= maxX) {
        px = rightX;
        py = Math.max(36, Math.min(maxY, orb.y));
      } else {
        px = Math.max(8, Math.min(maxX, orb.x));
        const belowY = orb.y + orb.height + gap;
        const aboveY = orb.y - ph - gap;
        if (belowY <= maxY) py = belowY;
        else if (aboveY >= 36) py = aboveY;
        else py = Math.max(36, Math.min(maxY, orb.y));
      }
    }
    return { x: px, y: py, width: pw, height: ph };
  }
  function positionExtDrawer() {
    if ((!extPopupView && !(extShellGuideMode && extShellView)) || !ctx.win || ctx.win.isDestroyed()) return;
    const b = ctx.win.getContentBounds();
    const rect = getExtDrawerBounds(b);
    if (extPopupPrewarmed) {
      // Keep prewarmed Muse off-screen (clipped outside window) with full logical size
      // so Chromium renders BeginMainFrame/rAF inside the cross-origin muse.ai iframe.
      try {
        extPopupView.setBounds({
          x: -20000,
          y: -20000,
          width: Math.max(200, rect.width - 2),
          height: Math.max(200, rect.height - MUSE_SHELL_HEADER_H - 1),
        });
      } catch {}
      return;
    }
    if (extDrawerPos) extDrawerPos = { x: rect.x, y: rect.y };
    layoutMuseViews(rect.x, rect.y, rect.width, rect.height);
  }
  let extAvatarFetchCacheSrc = '';
  let extAvatarFetchCacheData = '';
  let extAvatarLastLogKey = '';
  let extAvatarLastLogAt = 0;
  function logMuseAvatar(level, msg, meta = {}, throttleMs = 15000) {
    const key = `${level}:${msg}:${meta.reason || ''}:${meta.source || ''}`;
    const now = Date.now();
    if (key === extAvatarLastLogKey && now - extAvatarLastLogAt < throttleMs) return;
    extAvatarLastLogKey = key;
    extAvatarLastLogAt = now;
    const fn = level === 'warn' ? logger.warn : logger.info;
    try { fn('muse-avatar', msg, meta); } catch {}
  }
  async function fetchMuseAvatarViaSession(pwc, url, referer, diag = null) {
    const setDiag = (patch) => { if (diag && typeof diag === 'object') Object.assign(diag, patch); };
    if (!url || !pwc || pwc.isDestroyed()) {
      setDiag({ reason: 'invalid-target' });
      return '';
    }
    if (url === extAvatarFetchCacheSrc && extAvatarFetchCacheData) {
      setDiag({ reason: 'cache-hit' });
      return extAvatarFetchCacheData;
    }
    try {
      const ses = pwc.session;
      if (!ses || typeof ses.fetch !== 'function') {
        setDiag({ reason: 'no-session-fetch' });
        return '';
      }
      const resp = await ses.fetch(url, referer ? { headers: { Referer: referer } } : undefined);
      if (!resp || !resp.ok) {
        setDiag({ reason: 'http-not-ok', status: resp ? resp.status : 0 });
        return '';
      }
      const ct = String(resp.headers?.get?.('content-type') || '').toLowerCase();
      if (ct && !ct.startsWith('image/')) {
        setDiag({ reason: 'non-image-ct', status: resp.status, ct: ct.slice(0, 60) });
        return '';
      }
      const ab = await resp.arrayBuffer();
      const buf = Buffer.from(ab);
      if (!buf || buf.length < 120 || buf.length > 3 * 1024 * 1024) {
        setDiag({ reason: 'bad-size', status: resp.status, ct: ct.slice(0, 60), bytes: buf ? buf.length : 0 });
        return '';
      }
      const mime = ct.startsWith('image/') ? ct.split(';')[0].trim() : 'image/png';
      if (!mime.includes('svg')) {
        const ni = nativeImage.createFromBuffer(buf);
        if (!ni || ni.isEmpty()) {
          setDiag({ reason: 'decode-empty', status: resp.status, ct: mime, bytes: buf.length });
          return '';
        }
        const sz = ni.getSize();
        if (sz.width < 24 || sz.height < 24) {
          setDiag({ reason: 'too-small', status: resp.status, ct: mime, bytes: buf.length, size: `${sz.width}x${sz.height}` });
          return '';
        }
      }
      const dataUrl = `data:${mime};base64,${buf.toString('base64')}`;
      extAvatarFetchCacheSrc = url;
      extAvatarFetchCacheData = dataUrl;
      setDiag({ reason: 'ok', status: resp.status, ct: mime, bytes: buf.length });
      return dataUrl;
    } catch (err) {
      setDiag({ reason: 'fetch-error', error: String(err?.message || err).slice(0, 140) });
      return '';
    }
  }
  async function captureMuseAvatar(view, opts = {}) {
    try {
      const pwc = view?.webContents;
      if (!pwc || pwc.isDestroyed() || extPopupView !== view) {
        logMuseAvatar('info', 'capture skipped', { reason: 'view-invalid', hasPwc: !!pwc, sameView: extPopupView === view }, 30000);
        return '';
      }
      const frames = pwc.mainFrame?.framesInSubtree || pwc.mainFrame?.frames || [];
      const childFrame = frames.find(f => {
        try { return !f.isDestroyed() && MUSE_HOST_RE.test(String(f.url || '')); } catch { return false; }
      });
      if (!childFrame) {
        const frameUrls = frames.slice(0, 6).map(f => {
          try { return String(f.url || '').slice(0, 100); } catch { return '<err>'; }
        });
        logMuseAvatar('warn', 'capture missed', { reason: 'no-child-frame', frameCount: frames.length, frameUrls, allowPageCrop: !!opts.allowPageCrop }, 20000);
        return '';
      }
      const frameUrlShort = String(childFrame.url || '').slice(0, 100);
      let jsError = '';
      const captured = await childFrame.executeJavaScript(`(() => {
        const vw = window.innerWidth || 360;
        const isVisible = el => {
          if (!el) return false;
          const st = getComputedStyle(el);
          if (st.display === 'none' || st.visibility === 'hidden' || parseFloat(st.opacity) < 0.1) return false;
          const r = el.getBoundingClientRect();
          return r.width >= 20 && r.height >= 20 && r.bottom > 0 && r.right > 0;
        };
        const isScreenshotLike = (el, src) => {
          const attr = ((el.className || '') + ' ' + (el.id || '') + ' ' + (el.getAttribute?.('alt') || '') + ' ' + (src || '')).toLowerCase();
          if (/screenshot|screen-shot|capture|snapshot|preview|thumb|webpage|tab-preview|attachment|banner|cover/.test(attr)) return true;
          let p = el.parentElement;
          for (let i = 0; i < 4 && p && p !== document.body; i++) {
            const pt = (p.innerText || '').trim();
            if (pt.length <= 240 && /(打开标签页|开启标签页|Open Tab|浏览器\\s*[\\n·]|失败\\s*·)/i.test(pt)) return true;
            p = p.parentElement;
          }
          return false;
        };
        const drawToDataUrl = (source, sw, sh) => {
          try {
            const size = 96;
            const c = document.createElement('canvas');
            c.width = size; c.height = size;
            const g = c.getContext('2d', { willReadFrequently: true });
            if (!g) return '';
            const scale = Math.max(size / sw, size / sh);
            const dw = sw * scale, dh = sh * scale;
            const dx = (size - dw) / 2, dy = Math.min(0, (size - dh) * 0.15);
            g.drawImage(source, dx, dy, dw, dh);
            const data = g.getImageData(0, 0, size, size).data;
            let nonEmpty = 0, firstR = -1, firstG = -1, firstB = -1, colorDiff = 0;
            for (let i = 0; i < data.length; i += 16) {
              const a = data[i + 3];
              if (a > 24) {
                nonEmpty++;
                if (firstR === -1) { firstR = data[i]; firstG = data[i + 1]; firstB = data[i + 2]; }
                else if (Math.abs(data[i] - firstR) + Math.abs(data[i + 1] - firstG) + Math.abs(data[i + 2] - firstB) > 24) {
                  colorDiff++;
                }
              }
            }
            if (nonEmpty < 32 || colorDiff < 6) return '';
            return c.toDataURL('image/png');
          } catch {
            return '';
          }
        };
        const queryAllDeep = (root, sel) => {
          const out = [];
          const seen = new Set();
          const walk = node => {
            if (!node || seen.has(node)) return;
            seen.add(node);
            try {
              if (typeof node.querySelectorAll === 'function') {
                for (const el of node.querySelectorAll(sel)) out.push(el);
                for (const host of node.querySelectorAll('*')) {
                  if (host.shadowRoot) walk(host.shadowRoot);
                }
              }
            } catch {}
          };
          walk(root);
          return out;
        };
        const collectFromRoot = (root, isWidgetScope) => {
          const out = [];
          if (!root) return out;
          for (const img of queryAllDeep(root, 'img')) {
            if (!img.complete || img.naturalWidth < 24 || img.naturalHeight < 24) continue;
            if (!isVisible(img)) continue;
            const r = img.getBoundingClientRect();
            if (r.width < 22 || r.height < 22 || r.width > 180 || r.height > 220) continue;
            if (r.width / r.height > 1.35 || r.height / r.width > 2.4) continue;
            const src = img.currentSrc || img.src || '';
            if (!src || (src.startsWith('data:image/svg+xml') && r.width < 32)) continue;
            if (!isWidgetScope && isScreenshotLike(img, src)) continue;
            out.push({ type: 'img', el: img, src, rect: { x: r.left, y: r.top, width: r.width, height: r.height }, area: r.width * r.height });
          }
          for (const el of queryAllDeep(root, 'svg image')) {
            if (!isVisible(el)) continue;
            const r = el.getBoundingClientRect();
            if (r.width < 22 || r.height < 22 || r.width > 180 || r.height > 220) continue;
            if (r.width / r.height > 1.35 || r.height / r.width > 2.4) continue;
            const src = el.getAttribute('href') || el.getAttribute('xlink:href') || '';
            if (!src) continue;
            if (!isWidgetScope && isScreenshotLike(el, src)) continue;
            out.push({ type: 'bg', src, rect: { x: r.left, y: r.top, width: r.width, height: r.height }, area: r.width * r.height });
          }
          for (const el of queryAllDeep(root, 'canvas, video')) {
            if (!isVisible(el)) continue;
            const r = el.getBoundingClientRect();
            const maxW = isWidgetScope ? Math.max(240, vw * 0.95) : 240;
            const maxH = isWidgetScope ? 320 : 260;
            const maxAR = isWidgetScope ? 2.6 : 1.85;
            if (r.width < 24 || r.height < 24 || r.width > maxW || r.height > maxH) continue;
            if (r.width / r.height > maxAR || r.height / r.width > 2.8) continue;
            const isVideo = el.tagName === 'VIDEO';
            const poster = isVideo ? String(el.getAttribute('poster') || el.poster || '').trim() : '';
            if (!isWidgetScope && isScreenshotLike(el, poster)) continue;
            const sw = isVideo ? (el.videoWidth || 0) : (el.width || 0);
            const sh = isVideo ? (el.videoHeight || 0) : (el.height || 0);
            if (!isVideo && (!sw || !sh || sw < 24 || sh < 24)) continue;
            out.push({ type: 'media', el, sw, sh, poster, rect: { x: r.left, y: r.top, width: r.width, height: r.height }, area: r.width * r.height });
          }
          for (const el of queryAllDeep(root, 'div, span, a, button')) {
            if (!isVisible(el)) continue;
            const st = getComputedStyle(el);
            const bg = st.backgroundImage || '';
            if (!bg || bg === 'none' || !bg.includes('url(')) continue;
            const m = bg.match(/url\\(["']?([^"')]+)["']?\\)/i);
            if (!m || !m[1]) continue;
            const r = el.getBoundingClientRect();
            if (r.width < 24 || r.height < 24 || r.width > 180 || r.height > 220) continue;
            if (r.width / r.height > 1.35 || r.height / r.width > 2.4) continue;
            if (!isWidgetScope && isScreenshotLike(el, m[1])) continue;
            out.push({ type: 'bg', src: m[1], rect: { x: r.left, y: r.top, width: r.width, height: r.height }, area: r.width * r.height });
          }
          return out;
        };
        const extractCandidate = item => {
          if (item.type === 'img') {
            const snap = drawToDataUrl(item.el, item.el.naturalWidth, item.el.naturalHeight);
            if (snap) return { dataUrl: snap };
            if (item.src.startsWith('data:image/')) return { dataUrl: item.src };
            if (/^(https?:|chrome-extension:)/i.test(item.src)) return { url: item.src, rect: item.rect };
            return { rect: item.rect };
          }
          if (item.type === 'media') {
            if (item.sw >= 24 && item.sh >= 24) {
              const snap = drawToDataUrl(item.el, item.sw, item.sh);
              if (snap) return { dataUrl: snap };
            }
            if (item.poster) {
              if (item.poster.startsWith('data:image/')) return { dataUrl: item.poster };
              if (/^(https?:|chrome-extension:)/i.test(item.poster)) return { url: item.poster, rect: item.rect };
            }
            return { rect: item.rect };
          }
          if (item.type === 'bg') {
            if (item.src.startsWith('data:image/')) return { dataUrl: item.src };
            if (/^(https?:|chrome-extension:)/i.test(item.src)) return { url: item.src, rect: item.rect };
            return { rect: item.rect };
          }
          return null;
        };
        // 1. Anchor to the \"Muse\" badge and inspect its floating mascot container first
        let nameEl = null;
        let nameRect = null;
        const textEls = queryAllDeep(document, 'div,span,p,button,header');
        for (let i = 0; i < textEls.length; i++) {
          const el = textEls[i];
          if (el.children.length > 1) continue;
          const r = el.getBoundingClientRect();
          if (r.width < 16 || r.height < 12 || r.height > 44 || r.top < 6 || r.top > 260) continue;
          const txt = (el.innerText || el.textContent || '').trim();
          if (/^Muse$/i.test(txt)) {
            if (!nameRect || r.height < nameRect.height) { nameEl = el; nameRect = r; }
          }
        }
        if (nameEl) {
          let cur = nameEl.parentElement || (nameEl.getRootNode?.().host || null);
          for (let i = 0; i < 6 && cur && cur !== document.body; i++) {
            const pr = cur.getBoundingClientRect();
            if (pr.width <= vw * 0.96 && pr.height <= 320) {
              const found = collectFromRoot(cur, true);
              if (found.length > 0) {
                found.sort((a, b) => b.area - a.area);
                for (const item of found) {
                  const res = extractCandidate(item);
                  if (res && (res.dataUrl || res.url || res.rect)) return res;
                }
              }
            } else {
              break;
            }
            cur = cur.parentElement || (cur.getRootNode?.().host || null);
          }
          // 2. If mascot media is in a sibling floating layer directly overlapping/above nameRect
          const allNear = collectFromRoot(document, true).filter(item => {
            const r = item.rect;
            const cx = r.x + r.width / 2;
            const nameCx = nameRect.left + nameRect.width / 2;
            const alignedX = Math.abs(cx - nameCx) <= Math.max(80, r.width * 1.15);
            const aboveOrOver = r.y <= nameRect.bottom + 24 && (r.y + r.height) >= nameRect.top - 120;
            return alignedX && aboveOrOver;
          });
          allNear.sort((a, b) => b.area - a.area);
          for (const item of allNear) {
            const res = extractCandidate(item);
            if (res && (res.dataUrl || res.url || res.rect)) return res;
          }
        }
        // 3. Last resort: top-center compact portrait/square avatar (never wide chat screenshots)
        const topCenter = collectFromRoot(document, false).filter(item => {
          const r = item.rect;
          const cx = r.x + r.width / 2;
          return r.y >= 0 && r.y <= 180 && r.width >= 28 && r.width <= 200 && Math.abs(cx - vw / 2) <= vw * 0.28;
        });
        topCenter.sort((a, b) => b.area - a.area);
        for (const item of topCenter) {
          const res = extractCandidate(item);
          if (res && (res.dataUrl || res.url || res.rect)) return res;
        }
        // 4. Compact square top-center avatar fallback (handles animated VIDEO mascots without "Muse" text node)
        const topSquare = collectFromRoot(document, true).filter(item => {
          const r = item.rect;
          const cx = r.x + r.width / 2;
          return r.y >= 0 && r.y <= 100 && r.width >= 32 && r.width <= 120 && Math.abs(r.width - r.height) <= 12 && Math.abs(cx - vw / 2) <= vw * 0.25;
        });
        topSquare.sort((a, b) => b.area - a.area);
        for (const item of topSquare) {
          const res = extractCandidate(item);
          if (res && (res.dataUrl || res.url || res.rect)) return res;
        }
        const rawImgs = queryAllDeep(document, 'img');
        const rawMedia = queryAllDeep(document, 'canvas, video');
        const sampleEl = el => {
          try {
            const r = el.getBoundingClientRect();
            const st = getComputedStyle(el);
            const rawSrc = el.tagName === 'IMG' ? String(el.currentSrc || el.src || '') : '';
            const src = rawSrc ? rawSrc.split('?')[0].split('#')[0].slice(0, 60) : '';
            return {
              tag: el.tagName,
              x: Math.round(r.left),
              y: Math.round(r.top),
              w: Math.round(r.width),
              h: Math.round(r.height),
              sw: el.tagName === 'IMG' ? el.naturalWidth : (el.tagName === 'VIDEO' ? el.videoWidth : el.width),
              sh: el.tagName === 'IMG' ? el.naturalHeight : (el.tagName === 'VIDEO' ? el.videoHeight : el.height),
              op: st.opacity,
              disp: st.display,
              vis: st.visibility,
              ...(src ? { src } : {}),
            };
          } catch { return { tag: el?.tagName || '?' }; }
        };
        return {
          _miss: true,
          vw,
          vh: window.innerHeight || 0,
          nameFound: !!nameEl,
          nameRect: nameRect ? { x: Math.round(nameRect.left), y: Math.round(nameRect.top), w: Math.round(nameRect.width), h: Math.round(nameRect.height) } : null,
          imgCount: rawImgs.length,
          mediaCount: rawMedia.length,
          samples: [...rawMedia.slice(0, 2), ...rawImgs.slice(0, 2)].map(sampleEl),
        };
      })()`).catch(err => {
        jsError = String(err?.message || err).slice(0, 140);
        return null;
      });
      if (jsError) {
        logMuseAvatar('warn', 'capture missed', { reason: 'js-error', error: jsError, frameUrl: frameUrlShort }, 15000);
        return '';
      }
      let valid = '';
      let source = '';
      let fetchDiag = null;
      let cropError = '';
      if (captured && typeof captured === 'object' && !captured._miss) {
        if (typeof captured.dataUrl === 'string' && /^data:image\//i.test(captured.dataUrl.trim())) {
          valid = captured.dataUrl.trim();
          source = 'dataUrl';
        } else if (typeof captured.url === 'string' && /^(https?|chrome-extension):\/\//i.test(captured.url.trim())) {
          // Convert to data: URL because extAvatarView loads from an opaque data:text/html origin
          fetchDiag = {};
          valid = await fetchMuseAvatarViaSession(pwc, captured.url.trim(), String(childFrame.url || ''), fetchDiag);
          if (valid) source = 'fetch';
        }
        // Fallback for WebGL/Live2D canvases, blob media, or blocked fetches: crop the exact DOM-verified rect from a live capturePage
        if (!valid && opts.allowPageCrop && captured.rect && !pwc.isDestroyed()) {
          try {
            const frameOff = await pwc.executeJavaScript(`(() => {
              const f = document.querySelector('iframe.panel-frame, iframe[src*="muse"]');
              if (!f) return { x: 0, y: 0 };
              const r = f.getBoundingClientRect();
              return { x: r.left || 0, y: r.top || 0 };
            })()`).catch(() => ({ x: 0, y: 0 }));
            const zoom = pwc.getZoomFactor?.() || 1;
            const r = captured.rect;
            const side = Math.max(28, Math.min(r.width, r.height));
            const cx = Math.max(0, Math.round((frameOff.x + r.x + (r.width - side) / 2) * zoom));
            const cy = Math.max(0, Math.round((frameOff.y + r.y) * zoom));
            const cw = Math.max(24, Math.round(side * zoom));
            const ch = Math.max(24, Math.round(side * zoom));
            const shot = await pwc.capturePage({ x: cx, y: cy, width: cw, height: ch });
            if (shot && !shot.isEmpty()) {
              const resized = shot.resize({ width: 96, height: 96, quality: 'good' });
              valid = 'data:image/png;base64,' + resized.toPNG().toString('base64');
              source = 'crop';
            }
          } catch (err) {
            cropError = String(err?.message || err).slice(0, 140);
          }
        }
      }
      if (valid && valid !== extAvatarUrl) {
        extAvatarUrl = valid;
        try {
          if (valid.length < 300000 && ctx.getMuseConfig?.().cachedAvatar !== valid) {
            ctx.updateMuseConfig?.({ cachedAvatar: valid });
          }
        } catch {}
        updateExtAvatarImage();
        logMuseAvatar('info', 'capture ok', { source, len: valid.length, frameUrl: frameUrlShort }, 5000);
      } else if (!valid && !extAvatarUrl) {
        const reason = captured?._miss ? 'no-candidate' : (fetchDiag?.reason || (cropError ? 'crop-error' : (opts.allowPageCrop ? 'crop-miss' : 'no-data-crop-disabled')));
        logMuseAvatar('warn', 'capture missed', {
          reason,
          vw: captured?._miss ? captured.vw : undefined,
          vh: captured?._miss ? captured.vh : undefined,
          nameFound: captured?._miss ? captured.nameFound : undefined,
          nameRect: captured?._miss ? captured.nameRect : undefined,
          imgCount: captured?._miss ? captured.imgCount : undefined,
          mediaCount: captured?._miss ? captured.mediaCount : undefined,
          samples: captured?._miss ? captured.samples : undefined,
          hasUrl: !!captured?.url,
          urlPrefix: captured?.url ? String(captured.url).slice(0, 80) : undefined,
          hasRect: !!captured?.rect,
          allowPageCrop: !!opts.allowPageCrop,
          fetchDiag: fetchDiag || undefined,
          cropError: cropError || undefined,
          frameUrl: frameUrlShort,
        }, 15000);
      }
      return valid;
    } catch (err) {
      logMuseAvatar('warn', 'capture error', { reason: 'unexpected', error: String(err?.message || err).slice(0, 140) }, 15000);
      return '';
    }
  }
  function minimizeExtPopupView() {
    stopExtDrawerDrag();
    if (!extPopupView) return { ok: false, minimized: false };
    const viewRef = extPopupView;
    const isMuseActive = Boolean(ctx.extPopupMeta?.isMuse);
    const wasMinimized = extPopupMinimized;
    const b = ctx.win && !ctx.win.isDestroyed() ? ctx.win.getContentBounds() : null;
    let fromRect = null;
    if (b && !wasMinimized) {
      try {
        const live = getExtShellLogicalBounds();
        if (live && live.width > 120 && live.height > 120) fromRect = live;
      } catch {}
      if (!fromRect) fromRect = getExtDrawerBounds(b);
      saveExtDrawerPos({ x: fromRect.x, y: fromRect.y });
    }
    const toRect = b ? getExtAvatarBounds(b) : null;
    const focusUnderlying = () => {
      try {
        const ft = ctx.focusedId ? ctx.wins.get(ctx.focusedId) : null;
        const fwc = ft?.view?.webContents;
        if (fwc && !fwc.isDestroyed()) fwc.focus();
        else if (ctx.win && !ctx.win.isDestroyed()) ctx.win.webContents.focus();
      } catch {}
    };
    extPopupMinimized = true;
    extPopupPinned = true;
    if (ctx.extPopupMeta) ctx.extPopupMeta.pinned = true;
    if (!isMuseActive) {
      extOrbName = String(ctx.extPopupMeta?.name || '侧边栏').trim() || '侧边栏';
      extOrbActivity = '';
    }
    const av = ensureExtAvatarView();
    if (av) {
      updateExtAvatarImage();
      if (!isMuseActive) pushMuseOrbStatus();
      positionExtAvatar();
      try { ctx.win.contentView.addChildView(av); } catch {}
    }
    const commitMinimize = () => {
      if (!extPopupMinimized || extPopupView !== viewRef) return;
      try { viewRef.setVisible(false); } catch {}
      try { extShellView?.setVisible(false); } catch {}
      if (av && !av.webContents.isDestroyed()) {
        positionExtAvatar();
        try { ctx.win.contentView.addChildView(av); } catch {}
        try { av.setVisible(true); } catch {}
      }
      focusUnderlying();
    };
    const avatarRace = (!wasMinimized && isMuseActive)
      ? Promise.race([captureMuseAvatar(viewRef, { allowPageCrop: true }).catch(() => ''), new Promise(r => setTimeout(() => r(''), 220))])
      : Promise.resolve('');
    if (!wasMinimized && fromRect && toRect && extMorphReady) {
      Promise.all([captureMuseSnapshotQuick(viewRef, 45), avatarRace]).then(([snap]) => {
        if (!extPopupMinimized || extPopupView !== viewRef) return;
        try { viewRef.setVisible(false); } catch {}
        try { extShellView?.setVisible(false); } catch {}
        try { av?.setVisible(false); } catch {}
        runMuseMorph({ dir: 'close', from: fromRect, to: toRect, snapshotSrc: snap, onCommit: commitMinimize });
      }).catch(() => {
        try { viewRef.setVisible(false); } catch {}
        try { extShellView?.setVisible(false); } catch {}
        commitMinimize();
      });
    } else if (!wasMinimized && isMuseActive && !extAvatarUrl) {
      avatarRace.finally(() => {
        if (!extPopupMinimized || extPopupView !== viewRef) return;
        try { viewRef.setVisible(false); } catch {}
        try { extShellView?.setVisible(false); } catch {}
        commitMinimize();
      });
    } else {
      try { viewRef.setVisible(false); } catch {}
      try { extShellView?.setVisible(false); } catch {}
      commitMinimize();
    }
    if (isMuseActive) {
      if (!wasMinimized) beginMuseMinimizeTracking({ prewarm: false });
      startMuseOrbPoll(viewRef);
      if (wasMinimized) captureMuseAvatar(viewRef).catch(() => {});
    }
    return { ok: true, open: false, pinned: true, minimized: true };
  }
  function dismissExtPopupView() {
    if (extShellGuideMode) { closeExtPopupView(); return; }
    if (!extPopupView || extPopupMinimized) return;
    if (extPopupPinned) {
      if (ctx.getMuseConfig?.().minimizeOnBlankClick === false) return;
      minimizeExtPopupView();
    } else {
      closeExtPopupView();
    }
  }
  function cleanContextUrl(rawUrl) {
    const s = String(rawUrl || '').trim();
    if (!s || s.startsWith('chrome-extension://')) return '';
    try {
      const u = new URL(s);
      const drop = new Set(['sxsrf','ved','ei','gs_lcrp','opi','sa','aqs','sourceid','oq','uact','iflsig','bih','biw','dpr','sca_esv','fbclid','gclid','spm','vd_source','client']);
      for (const k of [...u.searchParams.keys()]) {
        if (drop.has(k.toLowerCase()) || k.toLowerCase().startsWith('utm_')) u.searchParams.delete(k);
      }
      const cleaned = u.toString();
      return cleaned.length > 180 ? cleaned.slice(0, 179) + '…' : cleaned;
    } catch {
      return s.length > 180 ? s.slice(0, 179) + '…' : s;
    }
  }
  function isMuseGatewayLocked() {
    return Boolean(
      extPopupView && !extPopupView.webContents.isDestroyed()
      && ctx.extPopupMeta?.useCmdChannel
      && ctx.cmdChannelView?.webContents && !ctx.cmdChannelView.webContents.isDestroyed()
    );
  }
  function ensureCmdChannelView() {
    if (ctx.cmdChannelView && ctx.cmdChannelView.webContents && !ctx.cmdChannelView.webContents.isDestroyed()) {
      return ctx.cmdChannelView;
    }
    if (!ctx.win || ctx.win.isDestroyed()) return null;
    const view = new WebContentsView({
      webPreferences: {
        partition: ctx.PARTITION,
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
      },
    });
    ctx.cmdChannelView = view;
    const cwc = view.webContents;
    try { cwc.setMaxListeners?.(30); } catch {}
    ctx.installSessionHandlers(cwc.session);
    ctx.installLanCertTrust(cwc.session);
    ctx.installNetAdBlock(cwc.session);
    try { cwc.setBackgroundThrottling(false); } catch {}
    view.setVisible(false);
    view.setBounds({ x: 0, y: 0, width: 800, height: 600 });
    try { ctx.win.contentView.addChildView(view, 0); } catch { try { ctx.win.contentView.addChildView(view); } catch {} }
    ctx.raiseSystemOverlays?.();
    cwc.on('will-navigate', (ev, navUrl) => {
      if (isLocalCmdUrl(navUrl) || isLocalCmdLoopbackUrl(navUrl)) return;
      ev.preventDefault();
    });
    cwc.setWindowOpenHandler(({ url: cu }) => {
      if (isLocalCmdUrl(cu) || isLocalCmdLoopbackUrl(cu)) {
        const target = getLocalCmdRedirectUrl(cu) || cu;
        if (!cwc.isDestroyed()) cwc.loadURL(target).catch(() => {});
        return { action: 'deny' };
      }
      if (cu && /^https?:/i.test(cu) && ctx.win && !ctx.win.isDestroyed()) {
        ctx.win.webContents.send('open-window', { url: cu });
      }
      return { action: 'deny' };
    });
    cwc.once('destroyed', () => {
      if (ctx.cmdChannelView === view) ctx.cmdChannelView = null;
    });
    if (ctx.chromeExts && ctx.win && !ctx.win.isDestroyed()) {
      try {
        if (ctx.chromeExts.ctx?.store) {
          ctx.chromeExts.ctx.store.addWindow(ctx.win);
          ctx.chromeExts.ctx.store.lastFocusedWindowId = ctx.win.id;
          ctx.chromeExts.ctx.store.windowDetailsCache?.delete?.(ctx.win.id);
        }
        if (!ctx.chromeExts.ctx?.store?.getTabById?.(cwc.id)) ctx.chromeExts.addTab(cwc, ctx.win);
        ctx.chromeExts.api?.tabs?.createTabDetails?.(cwc);
      } catch (err) { console.warn('[cmd-channel] addTab:', err?.message || err); }
    }
    let cmdFailRetries = 0;
    let cmdStallRetries = 0;
    let cmdLoadWatchTimer = null;
    const clearCmdLoadWatch = () => {
      if (cmdLoadWatchTimer) { clearTimeout(cmdLoadWatchTimer); cmdLoadWatchTimer = null; }
    };
    const getCmdHomeUrl = () => getLocalCmdRedirectUrl('https' + '://' + CMD_HOST + '/') || ('https' + '://' + CMD_HOST + '/');
    const loadCmdHome = (forceReload = false) => {
      if (ctx.cmdChannelView !== view || cwc.isDestroyed()) return;
      const u = cwc.getURL() || '';
      if (!forceReload && (isLocalCmdUrl(u) || isLocalCmdLoopbackUrl(u))) return;
      const target = getCmdHomeUrl();
      cwc._cmdLoadStartedAt = Date.now();
      clearCmdLoadWatch();
      cmdLoadWatchTimer = setTimeout(() => {
        cmdLoadWatchTimer = null;
        if (ctx.cmdChannelView !== view || cwc.isDestroyed()) return;
        const curU = cwc.getURL() || '';
        if (isLocalCmdUrl(curU) || isLocalCmdLoopbackUrl(curU)) return;
        cmdStallRetries++;
        logger.warn('cmd-channel', 'load-stalled', { tabId: cwc.id, url: curU, target, isLoading: cwc.isLoading(), stallRetries: cmdStallRetries });
        try { cwc.stop(); } catch {}
        if (cmdStallRetries <= 2) {
          startLocalCmdServer(ctx).then(() => loadCmdHome(true)).catch(() => loadCmdHome(true));
        } else {
          recreateCmdChannelView();
        }
      }, 1500);
      cwc.loadURL(target).catch((err) => {
        logger.warn('cmd-channel', 'loadURL-error', { tabId: cwc.id, target, error: String(err?.message || err).slice(0, 140) });
      });
    };
    cwc.once('destroyed', clearCmdLoadWatch);
    cwc.on('did-finish-load', () => {
      if (ctx.cmdChannelView !== view || cwc.isDestroyed()) return;
      const cur = cwc.getURL() || '';
      if (!isLocalCmdUrl(cur) && !isLocalCmdLoopbackUrl(cur)) return;
      clearCmdLoadWatch();
      cmdFailRetries = 0;
      cmdStallRetries = 0;
      logger.info('cmd-channel', 'ready', { tabId: cwc.id, url: cur });
      if (ctx.chromeExts && ctx.win && !ctx.win.isDestroyed()) {
        try {
          if (ctx.chromeExts.ctx?.store) {
            ctx.chromeExts.ctx.store.addWindow(ctx.win);
            ctx.chromeExts.ctx.store.lastFocusedWindowId = ctx.win.id;
            ctx.chromeExts.ctx.store.windowDetailsCache?.delete?.(ctx.win.id);
          }
          if (!ctx.chromeExts.ctx?.store?.getTabById?.(cwc.id)) ctx.chromeExts.addTab(cwc, ctx.win);
          ctx.chromeExts.api?.tabs?.createTabDetails?.(cwc);
        } catch {}
      }
      if (extPopupView && ctx.extPopupMeta?.useCmdChannel && !cwc.debugger?.isAttached?.()) {
        try { extPopupView._ensureGatewayAttached?.(); } catch {}
      }
    });
    cwc.on('did-fail-load', (_ev, code, desc, failedUrl, isMainFrame) => {
      if (!isMainFrame || code === -3) return;
      clearCmdLoadWatch();
      logger.warn('cmd-channel', 'did-fail-load', { code, desc, url: failedUrl, retries: cmdFailRetries });
      if (cmdFailRetries >= 4) return;
      cmdFailRetries++;
      const delay = cmdFailRetries * 500;
      setTimeout(() => startLocalCmdServer(ctx).then(() => loadCmdHome(true)).catch(() => loadCmdHome(true)), delay);
    });
    cwc.on('render-process-gone', (_ev, details) => {
      if (ctx.cmdChannelView !== view || cwc.isDestroyed()) return;
      clearCmdLoadWatch();
      logger.warn('[cmd-channel] render-process-gone:', details?.reason || 'unknown');
      setTimeout(() => {
        if (ctx.cmdChannelView !== view || cwc.isDestroyed()) return;
        startLocalCmdServer(ctx)
          .then(() => loadCmdHome(true))
          .catch(() => loadCmdHome(true));
      }, 300);
    });
    startLocalCmdServer(ctx).then(() => loadCmdHome(false)).catch(() => loadCmdHome(false));
    return view;
  }
  function teardownCmdChannelView() {
    if (extPopupView && !extPopupView.webContents.isDestroyed() && ctx.extPopupMeta?.useCmdChannel) {
      try { extPopupView._dismissGatewayChipsForQuit?.(); } catch {}
    }
    const old = ctx.cmdChannelView;
    if (!old) return;
    ctx.cmdChannelView = null;
    const owc = old.webContents;
    try {
      if (owc && !owc.isDestroyed() && owc.debugger?.isAttached?.()) {
        owc.debugger.detach();
      }
    } catch {}
    try {
      if (ctx.chromeExts && owc && !owc.isDestroyed()) {
        ctx.chromeExts.removeTab?.(owc);
        if (ctx.win && !ctx.win.isDestroyed()) {
          ctx.chromeExts.ctx?.store?.windowDetailsCache?.delete?.(ctx.win.id);
        }
      }
    } catch {}
    try {
      if (ctx.win && !ctx.win.isDestroyed()) ctx.win.contentView.removeChildView(old);
    } catch {}
    try {
      if (owc && !owc.isDestroyed()) {
        owc.removeAllListeners();
        owc.close();
      }
    } catch {}
  }
  function recreateCmdChannelView() {
    const old = ctx.cmdChannelView;
    if (old) {
      ctx.cmdChannelView = null;
      const owc = old.webContents;
      try {
        if (ctx.chromeExts && owc && !owc.isDestroyed()) {
          ctx.chromeExts.removeTab?.(owc);
          if (ctx.win && !ctx.win.isDestroyed()) {
            ctx.chromeExts.ctx?.store?.windowDetailsCache?.delete?.(ctx.win.id);
          }
        }
      } catch {}
      try {
        if (ctx.win && !ctx.win.isDestroyed()) ctx.win.contentView.removeChildView(old);
      } catch {}
      try {
        if (owc && !owc.isDestroyed()) {
          if (owc.debugger?.isAttached?.()) owc.debugger.detach();
          owc.removeAllListeners();
          owc.close();
        }
      } catch {}
    }
    return ensureCmdChannelView();
  }
  function prewarmMuseDrawer() {
    if (extPopupView || !ctx.win || ctx.win.isDestroyed()) return false;
    const mcfg = ctx.getMuseConfig?.();
    if (!mcfg || mcfg.enabled === false || mcfg.prewarmOnStartup === false) return false;
    const ext = findMuseExtension();
    if (!ext) return false;
    ensureCmdChannelView();
    return openExtPopupView({
      winId: null,
      extId: ext.id,
      url: ext.url,
      pinned: true,
      useCmdChannel: true,
      prewarm: true,
    });
  }
  function toggleExtDrawer(opts = {}) {
    if (extShellGuideMode && !opts.forceOpen && !opts.extId && !opts.url) {
      closeExtPopupView();
      return { ok: true, open: false, guide: false };
    }
    if (opts.extId && !opts.url) {
      return openExtSidePanel(opts.extId, opts);
    }
    const museDisabled = !opts.url && !opts.allowWhenDisabled && ctx.getMuseConfig?.().enabled === false;
    let ext = opts.url ? { id: opts.extId || 'drawer', url: opts.url, name: opts.name || '侧边栏', isMuse: isMuseExtIdOrUrl(opts.extId, opts.url) } : null;
    if (!ext) {
      const museExt = museDisabled ? null : findMuseExtension();
      if (museExt) {
        ext = museExt;
      } else {
        const allSp = listSidePanelExtensions().filter(x => !museDisabled || !x.isMuse);
        const fallback = (lastSidePanelExtId && allSp.find(x => x.id === lastSidePanelExtId)) || allSp[0] || null;
        if (fallback) {
          return openExtSidePanel(fallback.id, opts);
        }
        if (museDisabled && findMuseExtension()) {
          return { ok: false, disabled: true, error: 'Muse 已在设置中关闭' };
        }
        return openEmptySidePanelGuide();
      }
    }
    if (!ext.isMuse) {
      return openExtSidePanel(ext.id, { ...opts, url: ext.url, name: ext.name });
    }
    const useCmdChannel = !opts.winId;
    if (useCmdChannel) ensureCmdChannelView();
    if (extPopupView && (!ctx.extPopupMeta || ctx.extPopupMeta.extId === ext.id)) {
      if (extPopupMinimized || extPopupPrewarmed || opts.forceOpen) {
        const wasHidden = extPopupMinimized || extPopupPrewarmed;
        const b = ctx.win && !ctx.win.isDestroyed() ? ctx.win.getContentBounds() : null;
        let fromRect = null;
        if (b && wasHidden) {
          try {
            const liveAv = extAvatarView && !extAvatarView.webContents.isDestroyed() ? extAvatarView.getBounds() : null;
            if (liveAv && liveAv.width > 40 && liveAv.height > 24) fromRect = liveAv;
          } catch {}
          if (!fromRect) fromRect = getExtAvatarBounds(b);
        }
        extPopupPrewarmed = false;
        extPopupMinimized = false;
        extPopupPinned = true;
        if (ctx.extPopupMeta) ctx.extPopupMeta.pinned = true;
        syncExtShellHeader(ext.name || 'Muse', ext.id);
        stopMuseOrbPoll();
        clearMuseUnread();
        try { extAvatarView?.setVisible(false); } catch {}
        const toRect = b ? getExtDrawerBounds(b) : null;
        positionExtDrawer();
        // Keep Gateway locked as active extension tab for Muse; only fall back to underlying web page when not using Gateway
        const cwcRestore = useCmdChannel ? ctx.cmdChannelView?.webContents : null;
        if (useCmdChannel && ctx.chromeExts && cwcRestore && !cwcRestore.isDestroyed()) {
          try { ctx.chromeExts.selectTab(cwcRestore); } catch {}
        } else {
          const ft = ctx.focusedId ? ctx.wins.get(ctx.focusedId) : null;
          const fwc = ft?.view?.webContents;
          if (ctx.chromeExts && fwc && !fwc.isDestroyed() && !ft.incognito && !ft.aiManaged) {
            try { ctx.chromeExts.selectTab(fwc); } catch {}
          }
        }
        const viewRef = extPopupView;
        if (useCmdChannel && viewRef && !viewRef.webContents.isDestroyed()) {
          try { viewRef._ensureAttached?.(); } catch {}
        }
        const commitOpen = () => {
          if (extPopupMinimized || extPopupView !== viewRef) return;
          if (extShellView && !extShellView.webContents.isDestroyed()) {
            extShellView.setVisible(true);
            try { ctx.win.contentView.addChildView(extShellView); } catch {}
          }
          if (extPopupView && !extPopupView.webContents.isDestroyed()) {
            if (!useCmdChannel || extPopupContentReady) {
              extPopupView.setVisible(true);
              try { ctx.win.contentView.addChildView(extPopupView); } catch {}
              try { extPopupView.webContents.focus(); } catch {}
            }
            try { if (useCmdChannel) extPopupView._ensureAttached?.(); } catch {}
          }
        };
        if (wasHidden && fromRect && toRect && extMorphReady) {
          runMuseMorph({ dir: 'open', from: fromRect, to: toRect, snapshotSrc: extLastSnapshotUrl, onCommit: commitOpen });
        } else {
          commitOpen();
        }
        return { ok: true, open: true, pinned: true, minimized: false };
      }
      return minimizeExtPopupView();
    }
    const ok = openExtPopupView({
      winId: opts.winId || null,
      extId: ext.id,
      url: ext.url,
      pinned: true,
      useCmdChannel,
      isSidePanel: true,
      name: ext.name || 'Muse',
    });
    return { ok, open: ok, pinned: ok, minimized: false };
  }
  function sendContextToMuse({ winId, selectionText } = {}) {
    const ext = findMuseExtension();
    if (!ext) return { ok: false, error: '未找到 Muse 扩展' };
    const t = (winId && ctx.wins.get(winId)) || (ctx.focusedId && ctx.wins.get(ctx.focusedId)) || null;
    const wc = t?.view?.webContents;
    const pageTitle = (t?.title || (wc && !wc.isDestroyed() ? wc.getTitle() : '') || '').trim();
    const pageUrl = (t?.url || (wc && !wc.isDestroyed() ? wc.getURL() : '') || '').trim();
    const sel = String(selectionText || '').trim();
    const parts = [];
    if (pageTitle) parts.push(`页面：${pageTitle}`);
    const cleanUrl = cleanContextUrl(pageUrl);
    if (cleanUrl) parts.push(`网址：${cleanUrl}`);
    if (sel) parts.push(`选中内容：\n${sel}`);
    const payload = parts.join('\n').trim();
    if (payload) clipboard.writeText(payload);
    const open = openExtPopupView({
      winId: winId || ctx.focusedId || null,
      extId: ext.id,
      url: ext.url,
      pinned: true,
    });
    if (payload) {
      ctx.sendMain('notify:inapp-alert', {
        title: 'Muse 上下文已就绪',
        body: sel ? '已复制选中文本与页面信息，按 ⌘V 发送给 Muse' : '已复制当前页面标题与网址，按 ⌘V 发送给 Muse',
      });
    }
    return { ok: open, copied: Boolean(payload) };
  }

  function closeExtPopupView() {
    stopExtDrawerDrag();
    stopExtAvatarDrag(false);
    stopMuseOrbPoll();
    clearMuseUnread();
    cancelExtMorph();
    extShellGuideMode = false;
    activeSidePanelMeta = null;
    extPopupPinned = false;
    extPopupMinimized = false;
    extPopupPrewarmed = false;
    ctx.extPopupMeta = null;
    if (extPopupView) {
      try { if (ctx.win && !ctx.win.isDestroyed()) ctx.win.contentView.removeChildView(extPopupView); } catch {}
      try { extPopupView.webContents.destroy(); } catch {}
      extPopupView = null;
      ctx.extPopupView = null;
    }
    if (extShellView) {
      try { if (ctx.win && !ctx.win.isDestroyed()) ctx.win.contentView.removeChildView(extShellView); } catch {}
      try { extShellView.webContents.destroy(); } catch {}
      extShellView = null;
    }
    if (extAvatarView) {
      try { if (ctx.win && !ctx.win.isDestroyed()) ctx.win.contentView.removeChildView(extAvatarView); } catch {}
      try { extAvatarView.webContents.destroy(); } catch {}
      extAvatarView = null;
    }
    if (extMorphView) {
      try { if (ctx.win && !ctx.win.isDestroyed()) ctx.win.contentView.removeChildView(extMorphView); } catch {}
      try { extMorphView.webContents.destroy(); } catch {}
      extMorphView = null;
      extMorphReady = false;
    }
  }
  function openExtPopupView({ winId, extId, url, anchor, pinned, useCmdChannel, prewarm, isSidePanel, name }) {
    if (!ctx.win || ctx.win.isDestroyed() || !url) return false;
    if (ctx.extPopupMeta && ctx.extPopupMeta.extId === extId && !pinned && ctx.extPopupMeta.winId === winId) {
      closeExtPopupView();
      return true;
    }
    if (pinned && extPopupView && ctx.extPopupMeta?.extId === extId) {
      extPopupPrewarmed = false;
      extPopupPinned = true;
      extPopupMinimized = false;
      if (ctx.extPopupMeta) ctx.extPopupMeta.pinned = true;
      if (ctx.extPopupMeta?.isMuse || ctx.extPopupMeta?.isSidePanel) {
        syncExtShellHeader(name || ctx.extPopupMeta?.name || '侧边栏', extId);
      }
      stopMuseOrbPoll();
      clearMuseUnread();
      try { extAvatarView?.setVisible(false); } catch {}
      positionExtDrawer();
      if (ctx.extPopupMeta?.useCmdChannel) {
        const cwcRestore = ensureCmdChannelView()?.webContents;
        if (ctx.chromeExts && cwcRestore && !cwcRestore.isDestroyed()) {
          try { ctx.chromeExts.selectTab(cwcRestore); } catch {}
        }
      }
      if (extShellView) {
        extShellView.setVisible(true);
        try { ctx.win.contentView.addChildView(extShellView); } catch {}
      }
      extPopupView.setVisible(true);
      try { ctx.win.contentView.addChildView(extPopupView); } catch {}
      try { if (ctx.extPopupMeta?.useCmdChannel) extPopupView._ensureAttached?.(); } catch {}
      return true;
    }
    closeExtPopupView();
    const isMuse = isMuseExtIdOrUrl(extId, url);
    const useHostShell = isMuse || Boolean(isSidePanel);
    const resolvedName = String(name || (isMuse ? 'Muse' : '扩展侧边栏')).trim() || '扩展侧边栏';
    if (useHostShell) extDrawerCompact = ctx.getMuseConfig?.().defaultSize !== 'standard';
    const bindCmdChannel = isMuse && (useCmdChannel || !winId);
    const cmdView = bindCmdChannel ? ensureCmdChannelView() : null;
    const t = bindCmdChannel ? null : (winId ? ctx.wins.get(winId) : (ctx.focusedId ? ctx.wins.get(ctx.focusedId) : null));
    const wc = bindCmdChannel ? cmdView?.webContents : t?.view?.webContents;
    const tabId = wc && !wc.isDestroyed() ? wc.id : -1;
    if (ctx.chromeExts && wc && !wc.isDestroyed() && (bindCmdChannel || !t?.incognito)) {
      try {
        if (ctx.chromeExts.ctx?.store) {
          ctx.chromeExts.ctx.store.addWindow(ctx.win);
          ctx.chromeExts.ctx.store.lastFocusedWindowId = ctx.win.id;
          ctx.chromeExts.ctx.store.windowDetailsCache?.delete?.(ctx.win.id);
        }
        if (!ctx.chromeExts.ctx?.store?.getTabById?.(wc.id)) ctx.chromeExts.addTab(wc, ctx.win);
        ctx.chromeExts.selectTab(wc);
        ctx.chromeExts.api?.tabs?.createTabDetails?.(wc);
      } catch {}
    }
    let targetUrl = String(url);
    if (tabId >= 0 || isMuse) {
      try {
        const u = new URL(targetUrl);
        if (tabId >= 0 && !u.searchParams.has('tabId')) u.searchParams.set('tabId', String(tabId));
        if (isMuse && !u.searchParams.has('panvoBootAt')) u.searchParams.set('panvoBootAt', String(getLocalCmdBootAt()));
        targetUrl = u.toString();
      } catch {}
    }
    let extPreload = undefined;
    try {
      extPreload = require.resolve('electron-chrome-extensions/preload');
      if (!fs.existsSync(extPreload)) extPreload = undefined;
    } catch {}
    const view = new WebContentsView({
      webPreferences: { partition: ctx.PARTITION, contextIsolation: true, nodeIntegration: false, sandbox: true, ...(extPreload ? { preload: extPreload } : {}) },
    });
    if (useHostShell) {
      ensureExtShellView();
      syncExtShellHeader(resolvedName, extId);
    }
    extPopupView = view;
    ctx.extPopupView = view;
    extPopupPinned = Boolean(pinned);
    extPopupPrewarmed = Boolean(prewarm);
    extPopupMinimized = Boolean(prewarm);
    extPopupContentReady = false;
    ctx.extPopupMeta = {
      extId,
      winId,
      anchor,
      pinned: extPopupPinned,
      useCmdChannel: bindCmdChannel,
      isMuse,
      isSidePanel: Boolean(isSidePanel),
      name: resolvedName,
    };
    activeSidePanelMeta = useHostShell ? { extId, name: resolvedName, isMuse, url: targetUrl } : null;
    view.setBorderRadius(useHostShell ? 0 : 14);
    try { view.setBackgroundColor(isMuse ? '#00000000' : (nativeTheme.shouldUseDarkColors ? '#1e2028' : '#ffffff')); } catch {}
    const cb = ctx.win.getContentBounds();
    const initW = useHostShell ? (extDrawerCompact ? 328 : 390) : 420, initH = useHostShell ? (extDrawerCompact ? 480 : 580) : 600;
    const ax = anchor && typeof anchor.x === 'number' ? anchor.x + (anchor.width || 28) : (cb.width - 12);
    const ay = anchor && typeof anchor.y === 'number' ? anchor.y + (anchor.height || 28) + 6 : 44;
    let curW = 0, curH = 0, shown = false;
    const place = (w, h, force = false) => {
      if (extPopupView !== view || !ctx.win || ctx.win.isDestroyed()) return;
      if (extPopupPinned) { positionExtDrawer(); return; }
      const b = ctx.win.getContentBounds();
      const pw = Math.max(useHostShell ? 300 : 340, Math.min(useHostShell ? (extDrawerCompact ? 332 : 430) : 560, Math.round(w || initW), b.width - 20));
      const maxH = useHostShell ? Math.min(extDrawerCompact ? 490 : 640, Math.round(b.height * (extDrawerCompact ? 0.58 : 0.80)), b.height - ay - 16) : Math.min(720, b.height - ay - 16);
      const ph = Math.max(useHostShell ? 380 : 220, Math.min(maxH, Math.round(h || initH)));
      if (!force && curW && Math.abs(pw - curW) <= 8 && Math.abs(ph - curH) <= 8) return;
      curW = pw; curH = ph;
      // Anchor side-panel popup neatly toward the right side instead of overlapping page center
      const px = useHostShell
        ? Math.max(8, b.width - pw - 8)
        : Math.max(12, Math.min(b.width - pw - 12, Math.round(ax - pw)));
      const py = Math.max(40, Math.min(b.height - ph - 12, Math.round(ay)));
      if (useHostShell) layoutMuseViews(px, py, pw, ph);
      else view.setBounds({ x: px, y: py, width: pw, height: ph });
    };
    const reveal = () => {
      if (extPopupPrewarmed || shown || extPopupView !== view || !ctx.win || ctx.win.isDestroyed()) return;
      if (!curW) place(initW, initH, true);
      shown = true;
      try { extAvatarView?.setVisible(false); } catch {}
      if (useHostShell && extShellView && !extShellView.webContents.isDestroyed()) {
        if (!isMuse) setMuseShellState('ready');
        extShellView.setVisible(true);
        try { ctx.win.contentView.addChildView(extShellView); } catch {}
      }
      view.setVisible(true);
      try { ctx.win.contentView.addChildView(view); } catch {}
    };
    const pwc = view.webContents;
    if (isMuse) { try { pwc.setBackgroundThrottling(false); } catch {} }
    if (useHostShell && extShellView && !extShellView.webContents.isDestroyed()) {
      extShellView.setVisible(false);
    }
    ctx.win.contentView.addChildView(view);
    place(initW, initH, true);
    if (isMuse && prewarm) {
      // Off-screen visible prewarm keeps Chromium's compositor active for the cross-origin muse.ai iframe
      // so panel.ready and Gateway attachment complete in the background before the user opens Muse.
      view.setVisible(true);
    } else {
      view.setVisible(false);
    }
    if (isMuse && prewarm && ctx.getMuseConfig?.().configured) {
      const av = ensureExtAvatarView();
      if (av) {
        updateExtAvatarImage();
        positionExtAvatar();
        try { ctx.win.contentView.addChildView(av); } catch {}
        try { av.setVisible(true); } catch {}
      }
      beginMuseMinimizeTracking({ prewarm: true });
      startMuseOrbPoll(view);
    }
    const isMuseFrameUrl = u => /^https?:\/\/([^/]+\.)?(muse\.ai|museai\.com)(\/|$)/i.test(String(u || ''));
    const isCmdChannelReadyUrl = u => isLocalCmdUrl(u) || isLocalCmdLoopbackUrl(u);
    const ensureCmdChannelReady = () => {
      if (!isMuse || !bindCmdChannel) return -1;
      const cv = ensureCmdChannelView();
      const cwc = cv?.webContents;
      if (!cwc || cwc.isDestroyed()) return -1;
      if (ctx.chromeExts && ctx.win && !ctx.win.isDestroyed()) {
        try {
          if (ctx.chromeExts.ctx?.store) {
            ctx.chromeExts.ctx.store.addWindow(ctx.win);
            ctx.chromeExts.ctx.store.lastFocusedWindowId = ctx.win.id;
            ctx.chromeExts.ctx.store.windowDetailsCache?.delete?.(ctx.win.id);
          }
          if (!ctx.chromeExts.ctx?.store?.getTabById?.(cwc.id)) ctx.chromeExts.addTab(cwc, ctx.win);
          ctx.chromeExts.selectTab(cwc);
          ctx.chromeExts.api?.tabs?.createTabDetails?.(cwc);
        } catch {}
      }
      const curUrl = cwc.getURL() || '';
      const loadStalled = cwc.isLoading() && !isCmdChannelReadyUrl(curUrl) && cwc._cmdLoadStartedAt && (Date.now() - cwc._cmdLoadStartedAt > 1800);
      if (loadStalled) {
        try { cwc.stop(); } catch {}
      }
      if ((!cwc.isLoading() || loadStalled) && !isCmdChannelReadyUrl(curUrl)) {
        startLocalCmdServer(ctx).then(() => {
          if (cwc.isDestroyed()) return;
          const nowUrl = cwc.getURL() || '';
          if (isCmdChannelReadyUrl(nowUrl)) return;
          const directHome = getLocalCmdRedirectUrl('https' + '://' + CMD_HOST + '/') || ('https' + '://' + CMD_HOST + '/');
          cwc._cmdLoadStartedAt = Date.now();
          cwc.loadURL(directHome).catch(() => {});
        }).catch(() => {});
      }
      return cwc.id;
    };
    const isMusePanelReady = async () => {
      if (extPopupView !== view || pwc.isDestroyed()) return false;
      return pwc.executeJavaScript(`document.querySelector('.panel-chat')?.getAttribute('data-ready') === 'true'`).catch(() => false);
    };
    const getMuseBridgeState = async () => {
      if (extPopupView !== view || pwc.isDestroyed()) return null;
      return pwc.executeJavaScript(`(async () => {
        try {
          if (!chrome?.storage?.session?.get) return null;
          const res = await chrome.storage.session.get('muse.status');
          const st = res && res['muse.status'];
          if (!st) return null;
          return {
            browserCore: st.browserCore?.state || null,
            conn: st.connection?.state || null,
            connError: st.connection?.lastError || null,
            welcomed: Boolean(st.node?.welcomed),
            registered: Boolean(st.node?.registered),
            nodeError: st.node?.lastError || null,
            connGen: st.node?.connectionGeneration ?? null,
            activeTasks: Number(st.node?.activeTasks) || 0,
            workingTabs: Number(st.node?.workingTabs) || 0,
            tabTasks: st.node?.tabTasks || {},
          };
        } catch { return null; }
      })()`).catch(() => null);
    };
    // Require a live registered cloud bridge (conn==='connected' && welcomed && registered)
    // before minting a tab.grant; attaching before registration produces an unreachable chip
    // where Muse reports the tab is attached in UI but cannot be controlled from the cloud VM.
    const isMuseBridgeReadyForGrant = (bs) => Boolean(
      bs
      && bs.welcomed
      && bs.registered
      && bs.conn === 'connected'
    );
    const settlePrewarmVisibilityAfterAttach = () => {
      if (!isMuse || !extPopupPrewarmed || !extPopupMinimized || extPopupView !== view) return;
      setTimeout(() => {
        if (extPopupView === view && extPopupPrewarmed && extPopupMinimized) {
          try { view.setVisible(false); } catch {}
        }
      }, 400);
    };
    const museBootAt = Date.now();
    let everAttached = false;
    let boundInThisSession = false;
    let coldStartStaleDismissed = false;
    let lastStaleDismissAt = 0;
    let composerWaitStartAt = 0;
    let intentInFlight = false;
    let lastIntentFiredAt = 0;
    let nextIntentAllowedAt = 0;
    let lastIntentTabId = -1;
    let intentAttemptsOnSameTab = 0;
    let lastCmdRotateAt = 0;
    let staleDismissInFlight = false;
    let lastBridgeWakeAt = 0;
    let bridgeRecoverCount = 0;
    let settingUpSince = 0;
    let wasRegistered = false;
    let lastIntentBlockSig = '';
    let lastWatchErrAt = 0;
    const logIntentBlocked = (reason, extra = {}) => {
      const sig = `${reason}|${extra.liveTabId ?? ''}|${extra.cwcUrl || ''}`;
      if (sig === lastIntentBlockSig) return;
      lastIntentBlockSig = sig;
      logger.info('muse-gw', 'intentBlocked', { reason, elapsedMs: Date.now() - museBootAt, ...extra });
    };
    const recoverMuseBridgeIfNeeded = async (bs) => {
      if (!bs || bs.registered) {
        settingUpSince = 0;
        return;
      }
      const now = Date.now();
      if (bs.conn === 'settingUp') {
        if (!settingUpSince) settingUpSince = now;
        if (now - settingUpSince < 10000) return;
      } else {
        settingUpSince = 0;
        if (bs.conn !== 'idle' && bs.conn !== 'error' && bs.conn !== 'unpaired') return;
      }
      if (extPopupView !== view || pwc.isDestroyed()) return;
      const minGapMs = bs.conn === 'settingUp' ? 8000 : ((bs.conn === 'error' && bridgeRecoverCount === 0) ? 1200 : 4000);
      if (now - lastBridgeWakeAt < minGapMs) return;
      lastBridgeWakeAt = now;
      bridgeRecoverCount++;
      logger.info('muse-gw', 'bridgeRecover', { conn: bs.conn, connError: bs.connError || null, nodeError: bs.nodeError || null, elapsedMs: now - museBootAt });
      await pwc.executeJavaScript(`(() => {
        try {
          if (typeof chrome !== 'undefined' && chrome.runtime) {
            if (!window.__panvoMuseUiPort && typeof chrome.runtime.connect === 'function') {
              const p = chrome.runtime.connect({ name: 'muse-ui' });
              window.__panvoMuseUiPort = p;
              p.onDisconnect?.addListener?.(() => {
                if (window.__panvoMuseUiPort === p) window.__panvoMuseUiPort = null;
              });
            }
            if (typeof chrome.runtime.sendMessage === 'function') {
              chrome.runtime.sendMessage({ type: 'connect' }, () => { void chrome.runtime?.lastError; });
            }
          }
        } catch {}
      })()`).catch(() => {});
    };
    const clearStaleGatewayChipIfNeeded = async ({ allowUntagged = false, rotateChannel = true, hasActiveMuseTask = false, recentRealCmd = false } = {}) => {
      if (staleDismissInFlight || hasActiveMuseTask || recentRealCmd) return { dismissed: 0, rotated: false };
      if (extPopupView !== view || pwc.isDestroyed()) return { dismissed: 0, rotated: false };
      const now = Date.now();
      if (now - lastStaleDismissAt < 1500) return { dismissed: 0, rotated: false };
      staleDismissInFlight = true;
      try {
        lastStaleDismissAt = now;
        if (allowUntagged) coldStartStaleDismissed = true;
        const dis = await dismissStaleGatewayChips({ allowUntagged });
        if (!dis || dis.dismissed <= 0) return { dismissed: 0, rotated: false };
        let rotated = false;
        const cwcLive = ctx.cmdChannelView?.webContents;
        const canRotate = rotateChannel && !(
          cwcLive && !cwcLive.isDestroyed() && (
            cwcLive.debugger?.isAttached?.()
            || hasActiveMuseTask
            || recentRealCmd
          )
        );
        if (canRotate) {
          // Electron restarts recycle the same low webContents.id (e.g. tabId=5);
          // proactively rotate in parallel with chip unmount so the first panelIntent never collides.
          lastCmdRotateAt = Date.now();
          rotated = true;
          recreateCmdChannelView();
          const freshId = ensureCmdChannelReady();
          if (freshId >= 0) {
            lastIntentTabId = freshId;
            intentAttemptsOnSameTab = 0;
          }
        }
        logger.info('muse-gw', 'dismissedStaleChip', { ...dis, rotated, elapsedMs: Date.now() - museBootAt });
        await new Promise(res => setTimeout(res, 110));
        return { dismissed: dis.dismissed, rotated };
      } finally {
        staleDismissInFlight = false;
      }
    };
    const isMuseCmdAttached = async (bridgeStateHint = null) => {
      if (extPopupView !== view || pwc.isDestroyed()) return true;
      const frames = (pwc.mainFrame?.framesInSubtree || pwc.mainFrame?.frames || []).filter(f => {
        try { return !f.isDestroyed() && isMuseFrameUrl(f.url); } catch { return false; }
      });
      if (!frames.length) {
        view._lastMuseAttachDiag = { attached: false, reason: 'no_frame', url: '' };
        return false;
      }
      const curBootTag = getLocalCmdBootTag ? String(getLocalCmdBootTag() || '') : '';
      const curPort = getLocalCmdPort ? Number(getLocalCmdPort() || 0) : 0;
      const allowUnverifiedStale = !boundInThisSession && !coldStartStaleDismissed;
      for (const f of frames) {
        const res = await f.executeJavaScript(`(() => {
          const loopback = ['127','0','0','1'].join('.');
          const cmdHost = 'cmd.' + 'panvo.local';
          const bootTag = ${JSON.stringify(curBootTag ? `[${curBootTag}]` : '')};
          const curPortHost = ${JSON.stringify(curPort ? `127.0.0.1:${curPort}` : '')};
          const allowUnverifiedStale = ${allowUnverifiedStale ? 'true' : 'false'};
          const isCmdText = s => /Panvo Local Command|MCP Gateway/i.test(s) || s.includes(cmdHost) || s.includes(loopback);
          const isPromptText = s => /让\\s*Muse\\s*控制|Allow\\s+Muse/i.test(s);
          const isTaskRunningText = s => /浏览器\\s*·\\s*(即将开始|正在|运行中|处理中|执行中)|正在启动浏览器|Browser\\s*·\\s*(Starting|Running|Working)|Starting\\s+browser/i.test(s);
          const classifyCmd = (s) => {
            if (!isCmdText(s)) return 'none';
            if ((bootTag && s.includes(bootTag)) || (curPortHost && s.includes(curPortHost))) return 'current';
            const tm = s.match(/\\[([0-9a-f]{6})\\]/i);
            if (tm && bootTag && ('[' + tm[1].toLowerCase() + ']') !== bootTag.toLowerCase()) return 'stale_explicit';
            const pm = s.match(/127\\.0\\.0\\.1:(\\d{2,5})/);
            if (pm && curPortHost && ('127.0.0.1:' + pm[1]) !== curPortHost) return 'stale_explicit';
            return 'untagged';
          };
          const inp = document.querySelector('textarea, [contenteditable="true"], [role="textbox"]');
          if (!inp) return { attached: false, reason: 'no_input', url: location.href };
          let composer = inp.parentElement;
          for (let i = 0; i < 6 && composer && composer.parentElement && composer.parentElement !== document.body; i++) {
            const pr = composer.parentElement.getBoundingClientRect();
            if (pr.height > 260) break;
            composer = composer.parentElement;
          }
          if (!composer) return { attached: false, reason: 'no_composer', url: location.href };
          const getCardMetaText = (el) => {
            if (!el) return '';
            const parts = [
              el.innerText || '',
              el.textContent || '',
              el.getAttribute?.('title') || '',
              el.getAttribute?.('aria-label') || '',
            ];
            for (const sub of el.querySelectorAll?.('[title],[aria-label]') || []) {
              const t = sub.getAttribute('title');
              const a = sub.getAttribute('aria-label');
              if (t) parts.push(t);
              if (a) parts.push(a);
            }
            return parts.join(' ').trim();
          };
          const chips = [...composer.querySelectorAll('[data-panvo-tab-chip="1"]')];
          let untaggedChipText = '';
          let staleChipText = '';
          for (const el of chips) {
            const ct = getCardMetaText(el);
            if (!ct || isPromptText(ct)) continue;
            const kind = classifyCmd(ct);
            if (kind === 'current') {
              return { attached: true, reason: 'chip_current', url: location.href, txt: ct.slice(0, 120) };
            }
            if (kind === 'stale_explicit') staleChipText = ct;
            else if (kind === 'untagged') untaggedChipText = ct;
          }
          if (staleChipText) {
            return { attached: false, reason: 'stale_chip', staleKind: 'explicit', url: location.href, txt: staleChipText.slice(0, 120) };
          }
          if (untaggedChipText) {
            if (allowUnverifiedStale) {
              return { attached: false, reason: 'stale_chip', staleKind: 'cold_start_unverified', url: location.href, txt: untaggedChipText.slice(0, 120) };
            }
            return { attached: true, reason: 'chip', url: location.href, txt: untaggedChipText.slice(0, 120) };
          }
          const txt = (composer.innerText || '').trim();
          if (isPromptText(txt)) return { attached: false, reason: 'prompt_banner', url: location.href, txt: txt.slice(0, 120) };
          if (isTaskRunningText(txt)) return { attached: true, reason: 'task_running', url: location.href, txt: txt.slice(0, 120) };
          const txtKind = classifyCmd(txt);
          if (txtKind === 'current') return { attached: true, reason: 'composer_txt_current', url: location.href, txt: txt.slice(0, 120) };
          if (txtKind === 'stale_explicit') return { attached: false, reason: 'stale_chip', staleKind: 'explicit', url: location.href, txt: txt.slice(0, 120) };
          if (txtKind === 'untagged') {
            if (allowUnverifiedStale) {
              return { attached: false, reason: 'stale_chip', staleKind: 'cold_start_unverified', url: location.href, txt: txt.slice(0, 120) };
            }
            return { attached: true, reason: 'composer_txt', url: location.href, txt: txt.slice(0, 120) };
          }
          return { attached: false, reason: 'not_found', url: location.href, txt: txt.slice(0, 120) };
        })()`).catch(() => ({ attached: false, reason: 'eval_err' }));
        if (res && res.attached) {
          if (res.reason === 'chip_current' || res.reason === 'composer_txt_current') {
            boundInThisSession = true;
          }
          view._lastMuseAttachDiag = res;
          return true;
        }
        view._lastMuseAttachDiag = res;
      }
      const cwcLive = ctx.cmdChannelView?.webContents;
      const diagReason = view._lastMuseAttachDiag?.reason || '';
      const hasActiveTaskOrCmd = Boolean(
        (bridgeStateHint && (bridgeStateHint.activeTasks > 0 || bridgeStateHint.workingTabs > 0))
        || (Date.now() - (ctx._lastLocalCmdAt || 0) < 15000)
      );
      if (diagReason !== 'prompt_banner' && diagReason !== 'no_input' && diagReason !== 'stale_chip' && cwcLive && !cwcLive.isDestroyed() && cwcLive.debugger?.isAttached?.() && hasActiveTaskOrCmd) {
        view._lastMuseAttachDiag = { attached: true, reason: 'cdp_attached', url: cwcLive.getURL() || '' };
        return true;
      }
      return false;
    };
    const dismissStaleGatewayChips = async ({ allowUntagged = false, dismissAll = false } = {}) => {
      if (extPopupView !== view || pwc.isDestroyed()) return { dismissed: 0 };
      const frames = (pwc.mainFrame?.framesInSubtree || pwc.mainFrame?.frames || []).filter(f => {
        try { return !f.isDestroyed() && isMuseFrameUrl(f.url); } catch { return false; }
      });
      const curBootTag = getLocalCmdBootTag ? String(getLocalCmdBootTag() || '') : '';
      const curPort = getLocalCmdPort ? Number(getLocalCmdPort() || 0) : 0;
      let totalDismissed = 0;
      const details = [];
      for (const f of frames) {
        const r = await f.executeJavaScript(`(() => {
          const loopback = ['127','0','0','1'].join('.');
          const cmdHost = 'cmd.' + 'panvo.local';
          const bootTag = ${JSON.stringify(curBootTag ? `[${curBootTag}]` : '')};
          const curPortHost = ${JSON.stringify(curPort ? `127.0.0.1:${curPort}` : '')};
          const allowUntagged = ${allowUntagged ? 'true' : 'false'};
          const dismissAll = ${dismissAll ? 'true' : 'false'};
          const isCmdText = s => /Panvo Local Command|MCP Gateway/i.test(s) || s.includes(cmdHost) || s.includes(loopback);
          const isPromptText = s => /让\\s*Muse\\s*控制|Allow\\s+Muse/i.test(s);
          const isTaskRunningText = s => /浏览器\\s*·\\s*(即将开始|正在|运行中|处理中|执行中)|正在启动浏览器|Browser\\s*·\\s*(Starting|Running|Working)|Starting\\s+browser/i.test(s);
          const hasInput = n => Boolean(n && n.querySelector && n.querySelector('textarea, input, [contenteditable="true"], [role="textbox"], form'));
          const shouldDismissText = (s) => {
            if (!isCmdText(s) || isPromptText(s) || isTaskRunningText(s)) return false;
            if (dismissAll) return true;
            if ((bootTag && s.includes(bootTag)) || (curPortHost && s.includes(curPortHost))) return false;
            const tm = s.match(/\\[([0-9a-f]{6})\\]/i);
            if (tm && bootTag && ('[' + tm[1].toLowerCase() + ']') !== bootTag.toLowerCase()) return true;
            const pm = s.match(/127\\.0\\.0\\.1:(\\d{2,5})/);
            if (pm && curPortHost && ('127.0.0.1:' + pm[1]) !== curPortHost) return true;
            return allowUntagged;
          };
          const closeRe = /close|remove|dismiss|detach|关闭|移除|取消|断开|×|✕|✖/i;
          const pickCloseBtn = (card) => {
            const btns = [...card.querySelectorAll('button, [role="button"]')].filter(b => !b.disabled);
            if (!btns.length) return null;
            const labeled = btns.find(b => closeRe.test(
              (b.getAttribute('aria-label') || '') + ' ' + (b.getAttribute('title') || '') + ' ' + (b.innerText || b.textContent || '')
            ));
            if (labeled) return labeled;
            if (btns.length === 1) return btns[0];
            const svgBtn = btns.slice().reverse().find(b => Boolean(b.querySelector('svg')));
            return svgBtn || btns[btns.length - 1];
          };
          const getCardMetaText = (el) => {
            if (!el) return '';
            const parts = [
              el.innerText || '',
              el.textContent || '',
              el.getAttribute?.('title') || '',
              el.getAttribute?.('aria-label') || '',
            ];
            for (const sub of el.querySelectorAll?.('[title],[aria-label]') || []) {
              const t = sub.getAttribute('title');
              const a = sub.getAttribute('aria-label');
              if (t) parts.push(t);
              if (a) parts.push(a);
            }
            return parts.join(' ').trim();
          };
          const cards = new Set();
          for (const el of document.querySelectorAll('[data-panvo-tab-chip="1"]')) {
            if (!hasInput(el) && shouldDismissText(getCardMetaText(el))) {
              cards.add(el);
            }
          }
          const inp = document.querySelector('textarea, [contenteditable="true"], [role="textbox"]');
          let composer = inp ? inp.parentElement : null;
          for (let i = 0; i < 6 && composer && composer.parentElement && composer.parentElement !== document.body; i++) {
            const pr = composer.parentElement.getBoundingClientRect();
            if (pr.height > 260) break;
            composer = composer.parentElement;
          }
          const scanRoots = [];
          if (composer) scanRoots.push(composer);
          for (const bar of document.querySelectorAll('header, [role="toolbar"], [role="banner"], [data-panvo-status-bar="1"]')) {
            if (!scanRoots.includes(bar)) scanRoots.push(bar);
          }
          const vh = window.innerHeight || 600;
          const collectFromRoot = (root, requireEdgeBand) => {
            const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
            let node;
            while ((node = walker.nextNode())) {
              if (node.parentElement?.closest('textarea, input, [contenteditable="true"], [role="textbox"]')) continue;
              const txt = (node.nodeValue || '').trim();
              if (!txt || !isCmdText(txt)) continue;
              let el = node.parentElement;
              for (let i = 0; i < 6 && el && el !== root && el !== document.body; i++) {
                if (hasInput(el)) break;
                const full = getCardMetaText(el);
                const rect = el.getBoundingClientRect();
                const inEdgeBand = !requireEdgeBand || rect.top < 120 || rect.bottom > vh - 320;
                const sizeOk = el.dataset?.panvoTabChip === '1' || (inEdgeBand && rect.height >= 16 && rect.height <= 96 && rect.width >= 60);
                if (sizeOk && el.querySelector('button, [role="button"]') && shouldDismissText(full)) {
                  cards.add(el);
                  break;
                }
                el = el.parentElement;
              }
            }
          };
          for (const root of scanRoots) collectFromRoot(root, false);
          if (!cards.size && document.body) collectFromRoot(document.body, true);
          let dismissed = 0;
          const clicked = [];
          for (const card of cards) {
            const btn = pickCloseBtn(card);
            if (!btn) continue;
            try {
              if (card.dataset && card.dataset.panvoTabChip === '1') delete card.dataset.panvoTabChip;
              btn.click();
              dismissed++;
              clicked.push(String(card.innerText || card.textContent || '').trim().slice(0, 80));
            } catch {}
          }
          return { dismissed, clicked };
        })()`).catch(() => ({ dismissed: 0, clicked: [] }));
        if (r && r.dismissed > 0) {
          totalDismissed += r.dismissed;
          details.push(...(r.clicked || []));
        }
      }
      return { dismissed: totalDismissed, clicked: details };
    };
    view._dismissGatewayChipsForQuit = () => {
      try {
        dismissStaleGatewayChips({ allowUntagged: true, dismissAll: true }).catch(() => {});
        if (!pwc.isDestroyed()) {
          // Preserve muse.pairing so next cold start skips HTTP re-pairing; clear ephemeral per-process session keys.
          pwc.executeJavaScript(`try { chrome?.storage?.session?.remove?.(['muse.status', 'muse.panelIntent', 'muse.tabGrants']); } catch {}`).catch(() => {});
        }
      } catch {}
    };
    const waitForCmdChannelUrlReady = (cwc, timeoutMs = 2500) => {
      if (!cwc || cwc.isDestroyed()) return Promise.resolve(false);
      const cur = cwc.getURL() || '';
      if (!cwc.isLoading() && isCmdChannelReadyUrl(cur)) return Promise.resolve(true);
      return new Promise((resolve) => {
        let settled = false;
        let timer = null;
        const finish = () => {
          if (settled) return;
          settled = true;
          if (timer) { clearTimeout(timer); timer = null; }
          try { cwc.removeListener('did-finish-load', onFinishLoad); } catch {}
          try { cwc.removeListener('destroyed', onDestroyed); } catch {}
          if (cwc.isDestroyed()) return resolve(false);
          resolve(isCmdChannelReadyUrl(cwc.getURL() || ''));
        };
        const onFinishLoad = () => setTimeout(finish, 20);
        const onDestroyed = () => finish();
        cwc.once('did-finish-load', onFinishLoad);
        cwc.once('destroyed', onDestroyed);
        timer = setTimeout(finish, timeoutMs);
      });
    };
    const isComposerReadyForIntent = () => {
      const reason = view._lastMuseAttachDiag?.reason || '';
      if (reason === 'no_frame') return false;
      if (reason === 'no_input') {
        if (!composerWaitStartAt) composerWaitStartAt = Date.now();
        return Date.now() - composerWaitStartAt >= 8000;
      }
      composerWaitStartAt = 0;
      return true;
    };
    const fireMusePanelIntent = async (force = false, bridgeStateHint = null) => {
      if (!isMuse || !bindCmdChannel || intentInFlight) return false;
      if (extPopupView !== view || pwc.isDestroyed()) return false;
      intentInFlight = true;
      try {
        let liveTabId = ensureCmdChannelReady();
        if (liveTabId < 0) {
          logIntentBlocked('no_cmd_channel', { liveTabId });
          return false;
        }
        const bridgeState = bridgeStateHint || await getMuseBridgeState();
        if (!isMuseBridgeReadyForGrant(bridgeState)) {
          return false;
        }
        if (!force && await isMuseCmdAttached(bridgeState)) {
          everAttached = true;
          intentAttemptsOnSameTab = 0;
          return true;
        }
        // Muse 仅允许每个 tabId 归属单个对话；新建对话若沿用已被旧对话持有的 cwc.id，
        // panel-DtN64NyU 会走 panel.reply_to_task 或 grants.mint 返回 { refused: 'owned' }。
        // 检测到旧 tabId 已被占用或同 tabId 重试未挂上时，轮换为全新 tabId 的 Gateway 通道页。
        // 但若通道页当前正在被 CDP 调试、正在加载、有活跃任务或 15 秒内刚执行过真实本地指令，
        // 仅禁止销毁重建（绝不阻断正常的 muse.panelIntent 挂载，避免冷启动丢通道页）。
        const now = Date.now();
        const cwcLive = ctx.cmdChannelView?.webContents;
        const hasActiveMuseTask = Boolean(bridgeState.activeTasks > 0 || bridgeState.workingTabs > 0);
        const recentRealCmd = Boolean(ctx._lastLocalCmdAt && (now - ctx._lastLocalCmdAt < 15000));
        const isActivelyRunningCdp = Boolean(
          cwcLive && !cwcLive.isDestroyed()
          && cwcLive.debugger?.isAttached?.()
          && (hasActiveMuseTask || recentRealCmd)
        );
        if (isActivelyRunningCdp) {
          return true;
        }
        const cwcLiveUrl = cwcLive && !cwcLive.isDestroyed() ? (cwcLive.getURL() || '') : '';
        const cmdBusyForRotate = Boolean(
          cwcLive && !cwcLive.isDestroyed() && (
            cwcLive.debugger?.isAttached?.()
            || (cwcLive.isLoading() && isCmdChannelReadyUrl(cwcLiveUrl))
            || hasActiveMuseTask
            || recentRealCmd
          )
        );
        const diag = view._lastMuseAttachDiag || {};
        const diagReason = diag.reason || '';
        // 冷启动后若 Muse 聊天中残留了上一次进程未退出的旧 Gateway 标签页，先自动关闭该旧标签页并并行轮换新 tabId 再挂载
        const needColdStartStaleSweep = !boundInThisSession && !coldStartStaleDismissed;
        const needExplicitStaleDismiss = diagReason === 'stale_chip' && now - lastStaleDismissAt >= 1500;
        let rotated = false;
        if ((needColdStartStaleSweep || needExplicitStaleDismiss) && !hasActiveMuseTask && !recentRealCmd) {
          const allowUntagged = needColdStartStaleSweep || diag.staleKind === 'cold_start_unverified';
          const dis = await clearStaleGatewayChipIfNeeded({
            allowUntagged,
            rotateChannel: !cmdBusyForRotate,
            hasActiveMuseTask,
            recentRealCmd,
          });
          if (extPopupView !== view || pwc.isDestroyed()) return false;
          if (dis.rotated) {
            rotated = true;
            liveTabId = ensureCmdChannelReady();
            if (liveTabId < 0) return false;
          }
        }
        const tabOwnedByPrevThread = Boolean(bridgeState.tabTasks && bridgeState.tabTasks[liveTabId] != null);
        const minAttemptsBeforeRotate = everAttached ? 2 : 1;
        const minRotateCooldownMs = everAttached ? 8000 : 2500;
        const staleSameTab = Boolean(bridgeState.registered) && diagReason !== 'no_input' && diagReason !== 'no_frame' && lastIntentTabId === liveTabId && intentAttemptsOnSameTab >= minAttemptsBeforeRotate;
        if (!rotated && !cmdBusyForRotate && (tabOwnedByPrevThread || staleSameTab) && now - lastCmdRotateAt >= minRotateCooldownMs) {
          lastCmdRotateAt = now;
          rotated = true;
          recreateCmdChannelView();
          liveTabId = ensureCmdChannelReady();
          if (liveTabId < 0) {
            logIntentBlocked('no_cmd_channel_after_rotate', { liveTabId });
            return false;
          }
          lastIntentTabId = liveTabId;
          intentAttemptsOnSameTab = 0;
        }
        const cwc = ctx.cmdChannelView?.webContents;
        if (!cwc || cwc.isDestroyed() || cwc.id !== liveTabId) {
          logIntentBlocked('cwc_mismatch', { liveTabId, cwcId: cwc && !cwc.isDestroyed() ? cwc.id : -1 });
          return false;
        }
        const readyOk = await waitForCmdChannelUrlReady(cwc, 2500);
        if (extPopupView !== view || pwc.isDestroyed()) return false;
        const cwcNow = ctx.cmdChannelView?.webContents;
        const cwcNowUrl = cwcNow && !cwcNow.isDestroyed() ? (cwcNow.getURL() || '') : '';
        if (!readyOk || !cwcNow || cwcNow.isDestroyed() || cwcNow.id !== liveTabId || !isCmdChannelReadyUrl(cwcNowUrl)) {
          logIntentBlocked('cmd_url_not_ready', {
            liveTabId,
            cwcId: cwcNow && !cwcNow.isDestroyed() ? cwcNow.id : -1,
            cwcUrl: cwcNowUrl.slice(0, 120),
            isLoading: Boolean(cwcNow && !cwcNow.isDestroyed() && cwcNow.isLoading()),
            readyOk,
          });
          ensureCmdChannelReady();
          return false;
        }
        lastIntentBlockSig = '';
        if (ctx.chromeExts && ctx.win && !ctx.win.isDestroyed()) {
          try {
            if (ctx.chromeExts.ctx?.store) {
              ctx.chromeExts.ctx.store.addWindow(ctx.win);
              ctx.chromeExts.ctx.store.lastFocusedWindowId = ctx.win.id;
              ctx.chromeExts.ctx.store.windowDetailsCache?.delete?.(ctx.win.id);
            }
            if (!ctx.chromeExts.ctx?.store?.getTabById?.(cwcNow.id)) ctx.chromeExts.addTab(cwcNow, ctx.win);
            ctx.chromeExts.selectTab(cwcNow);
            ctx.chromeExts.api?.tabs?.createTabDetails?.(cwcNow);
          } catch {}
        }
        const r = await Promise.race([
          pwc.executeJavaScript(`(async () => {
            try {
              if (!chrome?.windows?.getCurrent || !chrome?.storage?.session) return { ok: false, err: 'no_api' };
              const w = await chrome.windows.getCurrent();
              if (!w || w.id == null) return { ok: false, err: 'no_win' };
              const tab = await chrome.tabs.get(${Number(liveTabId)}).catch(e => ({ err: String(e) }));
              if (!tab || tab.err || tab.id == null || tab.id < 0 || !/^https?:\\/\\//i.test(String(tab.url || ''))) {
                return { ok: false, err: 'tab_not_ready', tabId: ${Number(liveTabId)}, tabUrl: tab?.url || tab?.err || null };
              }
              await chrome.storage.session.set({
                'muse.panelIntent': { windowId: w.id, tabId: ${Number(liveTabId)}, trigger: 'strip', ts: Date.now() }
              });
              await new Promise(res => setTimeout(res, 50));
              const remain = (await chrome.storage.session.get('muse.panelIntent'))?.['muse.panelIntent'] || null;
              return {
                ok: true,
                winId: w.id,
                tabId: ${Number(liveTabId)},
                tabUrl: tab.url,
                consumedByPanel: remain == null,
                rotated: ${rotated ? 'true' : 'false'},
                tabOwnedByPrevThread: ${tabOwnedByPrevThread ? 'true' : 'false'},
              };
            } catch (e) { return { ok: false, err: String(e) }; }
          })()`).catch(e => ({ ok: false, err: String(e) })),
          new Promise(resolve => setTimeout(() => resolve({ ok: false, err: 'intent_js_timeout', tabId: liveTabId }), 4000)),
        ]);
        if (r && r.ok) {
          const sentNow = Date.now();
          lastIntentFiredAt = sentNow;
          if (r.consumedByPanel) {
            boundInThisSession = true;
            if (lastIntentTabId !== liveTabId) {
              lastIntentTabId = liveTabId;
              intentAttemptsOnSameTab = 1;
            } else {
              intentAttemptsOnSameTab++;
            }
            nextIntentAllowedAt = sentNow + (everAttached ? 1500 : 650);
          } else {
            // Panel listener not ready yet — retry quickly without burning an attempt or falsely marking bound
            nextIntentAllowedAt = sentNow + 300;
          }
          if (intentAttemptsOnSameTab <= 2 || rotated || !r.consumedByPanel) {
            logger.info('muse-gw', 'sendIntentResult', { ...r, elapsedMs: sentNow - museBootAt });
          }
          return true;
        }
        logger.info('muse-gw', 'sendIntentSkipped', r);
        return false;
      } finally {
        intentInFlight = false;
      }
    };
    let attachWatchTimer = null;
    let gatewayGuardTimer = null;
    let gatewayGuardBusy = false;
    const gatewayRecheckTimers = new Set();
    const stopAttachWatch = () => {
      if (attachWatchTimer) { clearInterval(attachWatchTimer); attachWatchTimer = null; }
    };
    const stopAllGatewayWatchers = () => {
      stopAttachWatch();
      if (gatewayGuardTimer) { clearInterval(gatewayGuardTimer); gatewayGuardTimer = null; }
      for (const tm of gatewayRecheckTimers) clearTimeout(tm);
      gatewayRecheckTimers.clear();
    };
    let lastGwLogSig = '';
    const checkAndReattachGateway = async (minCooldownMs = 1500) => {
      if (!isMuse || !bindCmdChannel || gatewayGuardBusy) return;
      if (extPopupView !== view || pwc.isDestroyed()) return;
      gatewayGuardBusy = true;
      try {
        const ready = await isMusePanelReady();
        if (!ready) {
          if (lastGwLogSig !== 'not_ready') {
            lastGwLogSig = 'not_ready';
            logger.info('muse-gw', 'panel not ready (data-ready != true)');
          }
          return;
        }
        const bs = await getMuseBridgeState();
        const attached = await isMuseCmdAttached(bs);
        const diagSig = `${attached}|${view._lastMuseAttachDiag?.reason || ''}|${view._lastMuseAttachDiag?.url || ''}|${bs?.browserCore || ''}|${bs?.conn || ''}|${bs?.connError || ''}|${bs?.registered ? 1 : 0}`;
        if (diagSig !== lastGwLogSig) {
          lastGwLogSig = diagSig;
          logger.info('muse-gw', 'state', { attached, browserCore: bs?.browserCore, conn: bs?.conn, connError: bs?.connError, nodeError: bs?.nodeError, welcomed: bs?.welcomed, registered: bs?.registered, activeTasks: bs?.activeTasks, tabTasks: bs?.tabTasks, elapsedMs: Date.now() - museBootAt, ...(view._lastMuseAttachDiag || {}) });
        }
        await recoverMuseBridgeIfNeeded(bs);
        if (bs?.registered && !wasRegistered) {
          wasRegistered = true;
          nextIntentAllowedAt = 0;
          lastIntentFiredAt = 0;
        }
        if (attached) {
          if (isMuseBridgeReadyForGrant(bs)) {
            if (!everAttached) {
              logger.info('muse-gw', 'attached', { elapsedMs: Date.now() - museBootAt, reason: view._lastMuseAttachDiag?.reason || '' });
            }
            everAttached = true;
            intentAttemptsOnSameTab = 0;
            settlePrewarmVisibilityAfterAttach();
          }
          return;
        }
        // 即使桥接尚未完成就绪，一旦发现上一次进程残留的旧芯片立即并行清理并准备好全新 tabId
        if (view._lastMuseAttachDiag?.reason === 'stale_chip') {
          const allowUntagged = view._lastMuseAttachDiag?.staleKind === 'cold_start_unverified';
          await clearStaleGatewayChipIfNeeded({ allowUntagged, rotateChannel: true });
        }
        if (!isMuseBridgeReadyForGrant(bs)) return;
        if (!isComposerReadyForIntent()) return;
        const nowTs = Date.now();
        const effectiveCooldown = everAttached ? minCooldownMs : Math.min(minCooldownMs, 650);
        if (nowTs >= nextIntentAllowedAt && nowTs - lastIntentFiredAt >= effectiveCooldown) {
          await fireMusePanelIntent(true, bs);
        }
      } catch (err) {
        const errNow = Date.now();
        if (errNow - lastWatchErrAt > 5000) {
          lastWatchErrAt = errNow;
          logger.warn('muse-gw', 'guardError', { error: String(err?.message || err).slice(0, 160) });
        }
      } finally {
        gatewayGuardBusy = false;
      }
    };
    const startGatewayGuard = () => {
      if (!isMuse || !bindCmdChannel || gatewayGuardTimer) return;
      let guardTickCount = 0;
      gatewayGuardTimer = setInterval(() => {
        if (extPopupView !== view || pwc.isDestroyed()) {
          stopAllGatewayWatchers();
          return;
        }
        guardTickCount++;
        if (extPopupMinimized) {
          // Cold-start prewarm keeps checking rapidly until Gateway attaches once, then stays idle (0% CPU).
          if (everAttached) return;
          checkAndReattachGateway(650);
          return;
        }
        if (!everAttached || guardTickCount % 2 === 0) {
          checkAndReattachGateway(everAttached ? 1800 : 650);
        }
      }, 600);
    };
    const startMuseAttachWatch = () => {
      if (!isMuse || !bindCmdChannel) return;
      stopAttachWatch();
      startGatewayGuard();
      let attempts = 0;
      let bridgeReadyAt = 0;
      let watchTickBusy = false;
      const runWatchTick = async () => {
        if (watchTickBusy) return;
        watchTickBusy = true;
        try {
          attempts++;
          if (attempts === 1) ensureCmdChannelReady();
          if (extPopupView !== view || pwc.isDestroyed() || attempts > 360) {
            stopAttachWatch();
            return;
          }
          const ready = await isMusePanelReady();
          if (!ready) return;
          const bs = await getMuseBridgeState();
          const attached = await isMuseCmdAttached(bs);
          await recoverMuseBridgeIfNeeded(bs);
          if (bs?.registered && !wasRegistered) {
            wasRegistered = true;
            nextIntentAllowedAt = 0;
            lastIntentFiredAt = 0;
          }
          if (attached) {
            if (isMuseBridgeReadyForGrant(bs)) {
              if (!everAttached) {
                logger.info('muse-gw', 'attached', { elapsedMs: Date.now() - museBootAt, reason: view._lastMuseAttachDiag?.reason || '' });
              }
              everAttached = true;
              intentAttemptsOnSameTab = 0;
              settlePrewarmVisibilityAfterAttach();
              stopAttachWatch();
            }
            return;
          }
          // 发现上次进程残留的旧芯片立即清理并轮换新 tabId，不等 SW 握手完成后再清
          if (view._lastMuseAttachDiag?.reason === 'stale_chip') {
            const allowUntagged = view._lastMuseAttachDiag?.staleKind === 'cold_start_unverified';
            await clearStaleGatewayChipIfNeeded({ allowUntagged, rotateChannel: true });
          }
          if (!isMuseBridgeReadyForGrant(bs)) return;
          if (!isComposerReadyForIntent()) return;
          const now = Date.now();
          if (!bridgeReadyAt) bridgeReadyAt = now;
          const retryCooldown = everAttached ? 1500 : 650;
          if (!lastIntentFiredAt || (now >= nextIntentAllowedAt && now - lastIntentFiredAt >= retryCooldown)) {
            await fireMusePanelIntent(true, bs);
          }
          if (now - bridgeReadyAt > 20000) stopAttachWatch();
        } catch (err) {
          const errNow = Date.now();
          if (errNow - lastWatchErrAt > 5000) {
            lastWatchErrAt = errNow;
            logger.warn('muse-gw', 'watchError', { error: String(err?.message || err).slice(0, 160) });
          }
        } finally {
          watchTickBusy = false;
        }
      };
      runWatchTick();
      attachWatchTimer = setInterval(runWatchTick, 180);
    };
    let lastInputCheckAt = 0;
    view._ensureAttached = () => startMuseAttachWatch();
    view._ensureGatewayAttached = () => {
      if (!isMuse || !bindCmdChannel || extPopupView !== view || pwc.isDestroyed()) return;
      startGatewayGuard();
      for (const delay of [350, 1100]) {
        const tm = setTimeout(() => {
          gatewayRecheckTimers.delete(tm);
          checkAndReattachGateway(1200);
        }, delay);
        gatewayRecheckTimers.add(tm);
      }
    };
    view._checkGatewayOnInput = () => {
      const now = Date.now();
      if (now - lastInputCheckAt < 1200) return;
      lastInputCheckAt = now;
      checkAndReattachGateway(1200);
    };
    pwc.once('destroyed', stopAllGatewayWatchers);
    let museSubFrameFailedAt = 0;
    if (isMuse) {
      pwc.on('did-frame-finish-load', (_ev, isMainFrame, frameProcessId, frameRoutingId) => {
        if (isMainFrame) return;
        try {
          const frame = webFrameMain.fromId(frameProcessId, frameRoutingId);
          if (!frame || frame.isDestroyed()) return;
          if (!isMuseFrameUrl(frame.url)) return;
          if (Date.now() - museSubFrameFailedAt < 1500) return;
          frame.executeJavaScript(`(() => {
            const txt = (document.body?.innerText || '').trim();
            return txt.length > 0 || Boolean(document.querySelector('textarea, [contenteditable="true"], [role="textbox"]'));
          })()`).then(hasRealFrame => {
            if (!hasRealFrame || extPopupView !== view || pwc.isDestroyed()) return;
            if (Date.now() - museSubFrameFailedAt < 1500) return;
            extPopupContentReady = true;
            if (!museContentLogged) {
              museContentLogged = true;
              logger.info(`[muse-timing] frame-ready +${Date.now() - museBootAt}ms prewarm=${!!prewarm}`);
            }
            reveal();
            if (!ctx.getMuseConfig?.().configured) {
              setTimeout(() => {
                if (extPopupView === view && !ctx.getMuseConfig?.().configured) {
                  ctx.syncMuseConfiguredFromSession?.().catch?.(() => {});
                }
              }, 1200);
            }
          }).catch(() => {});
          const tryCaptureAvatar = () => {
            if (extPopupView !== view) return;
            captureMuseAvatar(view, { allowPageCrop: !extPopupMinimized }).catch(() => {});
          };
          setTimeout(tryCaptureAvatar, 900);
          setTimeout(tryCaptureAvatar, 2600);
          setTimeout(tryCaptureAvatar, 5500);
          startMuseAttachWatch();
          const initHideStatusBar = ctx.getMuseConfig?.().hideInnerStatusBar !== false;
          frame.executeJavaScript(`(() => {
            window.__panvoHideStatusBar = ${initHideStatusBar ? 'true' : 'false'};
            if (window.__panvoHideTabChip) {
              window.__panvoSetHideStatusBar?.(window.__panvoHideStatusBar);
              return;
            }
            window.__panvoHideTabChip = true;
            const st = document.createElement('style');
            st.id = '__panvo_hide_tab_css';
            st.textContent = '[data-panvo-tab-chip="1"],[data-panvo-status-bar="1"]{display:none!important;}';
            (document.head || document.documentElement).appendChild(st);
            const loopback = ['127','0','0','1'].join('.');
            const cmdHost = 'cmd.' + 'panvo.local';
            const isCmdText = s => /Panvo Local Command|MCP Gateway/i.test(s) || s.includes(cmdHost) || s.includes(loopback);
            const isPromptText = s => /让\\s*Muse\\s*控制|Allow\\s+Muse/i.test(s);
            const isStatusBarText = s => /Muse\\s*正在\\s*\\d*\\s*个标签页|Muse\\s*可以使用这个浏览器|Muse\\s+can\\s+use\\s+this\\s+browser|Muse\\s+is\\s+running\\s+in/i.test(s);
            const hasInput = n => Boolean(n.querySelector('textarea, input, [contenteditable="true"], [role="textbox"], form'));
            const getComposerRoot = () => {
              const inp = document.querySelector('textarea, [contenteditable="true"], [role="textbox"]');
              if (!inp) return null;
              let cur = inp.parentElement;
              for (let i = 0; i < 6 && cur && cur.parentElement && cur.parentElement !== document.body; i++) {
                const pr = cur.parentElement.getBoundingClientRect();
                if (pr.height > 260) break;
                cur = cur.parentElement;
              }
              return cur;
            };
            const hideChips = () => {
              const root = getComposerRoot();
              if (!root) return;
              root.querySelectorAll('[data-panvo-tab-chip="1"]').forEach(el => {
                if (!isCmdText(el.innerText || el.textContent || '')) delete el.dataset.panvoTabChip;
              });
              const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
              let node;
              while ((node = walker.nextNode())) {
                if (node.parentElement?.closest('textarea, input, [contenteditable="true"], [role="textbox"]')) continue;
                const txt = (node.nodeValue || '').trim();
                if (!txt || !isCmdText(txt)) continue;
                let el = node.parentElement;
                let card = null;
                for (let i = 0; i < 6 && el && el !== root && el !== document.body; i++) {
                  if (hasInput(el)) break;
                  const rect = el.getBoundingClientRect();
                  if (rect.height >= 24 && rect.height <= 76 && rect.width >= 100 && el.querySelector('button') && !isPromptText(el.innerText || '')) {
                    card = el;
                    break;
                  }
                  el = el.parentElement;
                }
                if (card && card.dataset.panvoTabChip !== '1') {
                  card.dataset.panvoTabChip = '1';
                }
              }
            };
            const hideStatusBar = () => {
              if (!window.__panvoHideStatusBar) {
                document.querySelectorAll('[data-panvo-status-bar="1"]').forEach(n => delete n.dataset.panvoStatusBar);
                return;
              }
              const walker = document.createTreeWalker(document.body || document.documentElement, NodeFilter.SHOW_TEXT);
              let node;
              while ((node = walker.nextNode())) {
                const txt = (node.nodeValue || '').trim();
                if (!txt || !isStatusBarText(txt)) continue;
                let el = node.parentElement;
                let bar = null;
                for (let i = 0; i < 5 && el && el !== document.body; i++) {
                  if (hasInput(el)) break;
                  const r = el.getBoundingClientRect();
                  if (r.top >= -4 && r.top < 80 && r.height >= 24 && r.height <= 64 && r.width >= 160) {
                    bar = el;
                  }
                  el = el.parentElement;
                }
                if (bar && bar.dataset.panvoStatusBar !== '1') {
                  bar.dataset.panvoStatusBar = '1';
                }
              }
            };
            window.__panvoSetHideStatusBar = flag => {
              window.__panvoHideStatusBar = !!flag;
              hideStatusBar();
            };
            hideChips();
            hideStatusBar();
            let tm = null;
            const mo = new MutationObserver(() => {
              clearTimeout(tm);
              tm = setTimeout(() => { hideChips(); hideStatusBar(); }, 60);
            });
            mo.observe(document.body || document.documentElement, { childList: true, subtree: true });
          })()`).catch(() => {});
        } catch {}
      });
    }
    pwc.on('did-fail-load', (_e, code, desc, failedUrl, isMainFrame) => {
      console.warn('[ext-popup] did-fail-load:', extId, code, desc, failedUrl, 'main:', isMainFrame);
      if (isMuse && !isMainFrame && isMuseFrameUrl(failedUrl) && (code !== -3 || ctx._museAllowSubFrame === false)) {
        museSubFrameFailedAt = Date.now();
        if (code === -27 && !pwc.isDestroyed()) {
          pwc.executeJavaScript(`(async () => {
            try {
              const s = chrome?.storage?.session;
              if (!s) return false;
              const res = await s.get('muse.status');
              const cur = res?.['muse.status'] || {
                browserCore: { state: 'loading' },
                connection: { state: 'unpaired', origin: null, vmId: null, defaultVm: false, lastError: null },
                identity: null,
                node: { nodeId: null, welcomed: false, registered: false, connectionGeneration: null, activeTasks: 0, workingTabs: 0, tabTasks: {}, blockedTabs: {}, blockedPolicyRevision: 0, blocklistVersion: null, lastError: null },
              };
              const st = cur?.connection?.state;
              if (st === 'unpaired' || st === 'settingUp' || !st) {
                await s.set({
                  'muse.status': {
                    ...cur,
                    connection: { ...cur.connection, state: 'signedOut', origin: 'https://' + ['muse', 'ai'].join('.'), vmId: null, lastError: null },
                    identity: null,
                  },
                });
                return true;
              }
              return false;
            } catch { return false; }
          })()`).then(() => {
            if (extPopupView !== view || pwc.isDestroyed()) return;
            setTimeout(() => {
              if (extPopupView !== view || pwc.isDestroyed()) return;
              fitSize(false);
            }, 60);
          }).catch(() => {});
          return;
        }
        setTimeout(() => {
          if (extPopupView !== view || pwc.isDestroyed()) return;
          fitSize(false);
        }, 60);
      }
    });
    pwc.on('console-message', (_e, level, msg, line, srcId) => {
      if (level >= 2) console.warn('[ext-popup][console]', extId, msg, `${srcId}:${line}`);
    });
    pwc.on('render-process-gone', (_e, details) => {
      console.warn('[ext-popup] render-process-gone:', extId, details?.reason);
    });
    pwc.on('will-navigate', (ev, navUrl) => {
      const target = String(navUrl || '');
      if (target.startsWith('panvo-ext://close')) {
        ev.preventDefault();
        if (isMuse && ctx.getMuseConfig?.().enabled !== false) minimizeExtPopupView();
        else closeExtPopupView();
      } else if (target.startsWith('panvo-ext://minimize')) {
        ev.preventDefault();
        minimizeExtPopupView();
      } else if (target.startsWith('panvo-ext://avatar-drag-start')) {
        ev.preventDefault();
        startExtAvatarDrag();
      } else if (target.startsWith('panvo-ext://avatar-drag-end')) {
        ev.preventDefault();
        stopExtAvatarDrag(true);
      }
    });
    pwc.setWindowOpenHandler(({ url: cu }) => {
      if (isLocalCmdUrl(cu) || isLocalCmdLoopbackUrl(cu)) {
        startLocalCmdServer(ctx).then(() => {
          const cv = ensureCmdChannelView();
          const targetWc = cv?.webContents;
          if (cv && targetWc && !targetWc.isDestroyed()) {
            try { cv.setVisible(false); } catch {}
            targetWc.loadURL(getLocalCmdRedirectUrl(cu) || cu).catch(() => {});
          }
        }).catch(() => {});
        return { action: 'deny' };
      }
      if (cu && !cu.startsWith('javascript:') && cu !== 'about:blank' && ctx.win && !ctx.win.isDestroyed()) {
        ctx.win.webContents.send('open-window', isMuse ? { url: cu, profileId: '', forceNew: true } : { url: cu });
        if (isMuse) {
          Promise.resolve(isMuseDrawerSignedIn()).catch(() => false).then(signedIn => {
            if (!signedIn && extPopupView === view) startMuseShellLoginPoll();
          });
        }
      }
      return { action: 'deny' };
    });
    pwc.on('before-input-event', (ev, input) => {
      if (isMuseDrawerShortcut(input)) {
        ev.preventDefault(); toggleExtDrawer(); return;
      }
      if (input.type === 'keyDown' && input.key === 'Escape' && !extPopupPinned) { ev.preventDefault(); closeExtPopupView(); return; }
      if (isMuse && bindCmdChannel && (input.type === 'mouseDown' || input.type === 'keyDown')) {
        view._checkGatewayOnInput?.();
      }
    });
    let museCssInjected = false;
    let museContentLogged = false;
    const applyMuseShellCss = () => {
      if (!isMuse || museCssInjected || pwc.isDestroyed()) return;
      museCssInjected = true;
      const hideBar = ctx.getMuseConfig?.().hideInnerStatusBar !== false;
      pwc.insertCSS('html,body{padding:0!important;margin:0!important;background:transparent!important;overflow:hidden!important}#panvo-muse-shell{border:0!important;border-radius:0 0 15px 15px!important;box-shadow:none!important;background:transparent!important;overflow:hidden!important}#panvo-muse-bar{display:none!important}html.__panvo_hide_panel_bar header.panel-bar{display:none!important}.panel:not(:has(.panel-chat)) .welcome{display:flex!important;pointer-events:auto!important}').catch(() => {});
      pwc.executeJavaScript(`document.documentElement.classList.toggle('__panvo_hide_panel_bar', ${hideBar ? 'true' : 'false'})`).catch(() => {});
    };
    const fitSize = (force = false) => {
      if (extPopupView !== view || pwc.isDestroyed()) return;
      pwc.executeJavaScript(`(() => {
        const de = document.documentElement, bd = document.body;
        const isVis = (el) => el && getComputedStyle(el).display !== 'none' && getComputedStyle(el).visibility !== 'hidden' && el.getBoundingClientRect().height > 20;
        const hasFullFrame = Boolean(document.querySelector('iframe.panel-frame, .panel-chat, .panel'));
        const hasWelcome = Boolean(isVis(document.querySelector('.welcome')));
        const hasNotice = Boolean(isVis(document.querySelector('.panel-body > .panel-stage')));
        const hasUnauthStage = Boolean(de?.classList?.contains('__panvo_muse_unauth') && isVis(document.querySelector('.panel-chat > .panel-stage')));
        const hasReadyChat = Boolean(document.querySelector('.panel-chat')?.getAttribute('data-ready') === 'true');
        const hasButton = Boolean(isVis(document.querySelector('.panel-body button, .welcome button')));
        const rootTextLen = (document.getElementById('root')?.innerText || '').trim().length;
        const hasContent = Boolean(hasReadyChat || hasWelcome || hasNotice || hasUnauthStage || hasButton || rootTextLen > 0);
        const w = Math.max(de?.scrollWidth || 0, bd?.scrollWidth || 0, bd?.offsetWidth || 0);
        const h = Math.max(de?.scrollHeight || 0, bd?.scrollHeight || 0, bd?.offsetHeight || 0);
        return { w, h, hasFullFrame, hasContent, hasWelcome, hasNotice, hasReadyChat, rootTextLen };
      })()`).then(sz => {
        if (sz?.hasFullFrame) {
          place(Math.max(initW, sz.w || 0), Math.max(initH, sz.h || 0), force);
        } else if (sz && sz.w > 120 && sz.h > 80) {
          place(sz.w + 2, sz.h + 2, force);
        }
        if (sz?.hasContent) {
          extPopupContentReady = true;
          if (isMuse && sz.hasWelcome) startMuseShellLoginPoll();
          if (isMuse && !museContentLogged) {
            museContentLogged = true;
            logger.info(`[muse-timing] content-ready +${Date.now() - museBootAt}ms welcome=${!!sz.hasWelcome} notice=${!!sz.hasNotice} chat=${!!sz.hasReadyChat} textLen=${sz.rootTextLen || 0} prewarm=${!!prewarm}`);
          }
        }
        if (!isMuse || sz?.hasContent) reveal();
      }).catch(() => { if (!isMuse) reveal(); });
    };
    const fallbackTimer = isMuse ? null : setTimeout(() => {
      extPopupContentReady = true;
      reveal();
    }, 180);
    let museRevealPoll = null;
    const stopMuseRevealPoll = () => { if (museRevealPoll) { clearInterval(museRevealPoll); museRevealPoll = null; } };
    if (isMuse) {
      logger.info(`[muse-timing] start prewarm=${!!prewarm} url=${targetUrl}`);
      pwc.once('dom-ready', () => {
        logger.info(`[muse-timing] dom-ready +${Date.now() - museBootAt}ms prewarm=${!!prewarm}`);
        applyMuseShellCss();
        applyMuseZoom();
        fitSize(false);
      });
      pwc.once('destroyed', stopMuseRevealPoll);
      museRevealPoll = setInterval(() => {
        if (shown || (extPopupPrewarmed && extPopupContentReady) || extPopupView !== view || pwc.isDestroyed()) { stopMuseRevealPoll(); return; }
        fitSize(false);
      }, 150);
    }
    let museBlankRetries = 0;
    pwc.on('did-finish-load', () => {
      if (fallbackTimer) clearTimeout(fallbackTimer);
      if (isMuse) {
        logger.info(`[muse-timing] did-finish-load +${Date.now() - museBootAt}ms prewarm=${!!prewarm}`);
        applyMuseZoom();
        applyMuseShellCss();
        startMuseAttachWatch();
        syncMuseLanguage();
        if (ctx._museAllowSubFrame === false) {
          pwc.executeJavaScript(`document.documentElement.classList.add('__panvo_muse_unauth')`).catch(() => {});
          setTimeout(() => {
            if (extPopupView !== view || pwc.isDestroyed()) return;
            fitSize(false);
          }, 40);
        }
        if (museBlankRetries < 1) {
          setTimeout(() => {
            if (extPopupView !== view || pwc.isDestroyed() || pwc.isLoading()) return;
            pwc.executeJavaScript(`(() => {
              const root = document.getElementById('root');
              if (!root) return false;
              if (root.querySelector('iframe.panel-frame, .panel-chat')) return false;
              const welcome = root.querySelector('.welcome');
              if (welcome && getComputedStyle(welcome).display !== 'none' && welcome.getBoundingClientRect().height > 20) return false;
              const txt = (root.innerText || '').trim();
              return txt.length === 0;
            })()`).then(isBlank => {
              if (isBlank && extPopupView === view && !pwc.isDestroyed() && !pwc.isLoading() && museBlankRetries < 1) {
                museBlankRetries++;
                try { pwc.reload(); } catch {}
              }
            }).catch(() => {});
          }, 12000);
        }
      }
      setTimeout(() => fitSize(true), 40);
      setTimeout(() => fitSize(false), 320);
    });
    if (isMuse) {
      if (!prewarm && extShellView && !extShellView.webContents.isDestroyed()) {
        extShellView.setVisible(true);
        try { ctx.win.contentView.addChildView(extShellView); } catch {}
      }
      ctx._museAllowSubFrame = true;
      setMuseShellState('loading');
      const slowCheckTimer = setTimeout(() => {
        if (extPopupView !== view || pwc.isDestroyed() || museContentLogged) return;
        pwc.executeJavaScript(`(() => {
          const root = document.getElementById('root');
          const fr = document.querySelector('iframe.panel-frame');
          const chat = document.querySelector('.panel-chat');
          return {
            url: location.href,
            hasRoot: Boolean(root),
            rootLen: (root?.innerText || '').trim().length,
            hasChat: Boolean(chat),
            ready: chat?.getAttribute('data-ready') || '',
            hasFrame: Boolean(fr),
            frameSrc: fr?.getAttribute('src') || '',
          };
        })()`).then(diag => {
          logger.info(`[muse-timing] slow-check +${Date.now() - museBootAt}ms ${JSON.stringify(diag)}`);
        }).catch(() => {});
        if (extShellView?.webContents && !extShellView.webContents.isDestroyed()) {
          extShellView.webContents.executeJavaScript(`window.__setMuseLoadingSlow?.(true, '连接超时或扩展仍在初始化，可重试或直接打开网页')`).catch(() => {});
        }
      }, 5000);
      pwc.once('destroyed', () => clearTimeout(slowCheckTimer));
      pwc.loadURL(targetUrl).catch(() => { clearTimeout(slowCheckTimer); reveal(); });
    } else {
      if (useHostShell) {
        const DE_INERT_JS = `(() => {
          try {
            const strip = (root) => {
              if (!root || !root.querySelectorAll) return;
              if (root.hasAttribute && root.hasAttribute('inert')) { root.removeAttribute('inert'); root.inert = false; }
              root.querySelectorAll('[inert]').forEach(el => { try { el.removeAttribute('inert'); el.inert = false; } catch {} });
              if (document.body && getComputedStyle(document.body).pointerEvents === 'none') {
                document.body.style.pointerEvents = 'auto';
              }
            };
            strip(document.documentElement);
            if (!window.__panvoHostDeInertObs && document.documentElement) {
              const obs = new MutationObserver(() => strip(document.documentElement));
              obs.observe(document.documentElement, { subtree: true, attributes: true, attributeFilter: ['inert'] });
              window.__panvoHostDeInertObs = obs;
            }
          } catch {}
        })();`;
        const applySidePanelHostAdapt = () => {
          if (pwc.isDestroyed()) return;
          pwc.insertCSS('html,body{margin:0!important;padding:0!important;width:100%!important;height:100%!important;overflow-x:hidden!important}').catch(() => {});
          pwc.executeJavaScript(DE_INERT_JS).catch(() => {});
        };
        pwc.on('dom-ready', applySidePanelHostAdapt);
        pwc.on('did-finish-load', applySidePanelHostAdapt);
        pwc.on('did-frame-finish-load', applySidePanelHostAdapt);
        if (extShellView && !extShellView.webContents.isDestroyed()) {
          setMuseShellState('loading');
          extShellView.setVisible(true);
          try { ctx.win.contentView.addChildView(extShellView); } catch {}
        }
      }
      pwc.loadURL(targetUrl).catch(() => reveal());
    }
    return true;
  }


  function syncMuseLanguage(langOverride) {
    const lang = String(langOverride || ctx.store?.settings?.language || 'zh-CN');
    if (extPopupView?.webContents && !extPopupView.webContents.isDestroyed()) {
      extPopupView.webContents.executeJavaScript(`try { chrome?.storage?.local?.set?.({ 'panvo.lang': ${JSON.stringify(lang)} }); } catch {}`).catch(() => {});
    }
    refreshAllMuseHuds(ctx, lang);
  }
  function openMuseDrawer() {
    return toggleExtDrawer({ forceOpen: true, allowWhenDisabled: true });
  }
  async function getMuseExtensionAuthStatus() {
    const pwc = extPopupView?.webContents;
    if (!pwc || pwc.isDestroyed()) {
      return { available: false, state: 'unknown', signedIn: false, vmId: null, hasIdentity: false, welcomed: false };
    }
    try {
      const st = await pwc.executeJavaScript(`(async () => {
        try {
          const res = await chrome?.storage?.session?.get?.('muse.status');
          return res?.['muse.status'] || null;
        } catch { return null; }
      })()`).catch(() => null);
      if (!st || typeof st !== 'object') {
        return { available: false, state: 'unknown', signedIn: false, vmId: null, hasIdentity: false, welcomed: false };
      }
      const connState = String(st.connection?.state || 'unpaired');
      const vmId = st.connection?.vmId || null;
      const hasIdentity = Boolean(st.identity);
      const welcomed = Boolean(st.node?.welcomed);
      // Strict sign-in check: node.welcomed is only the local browserCore SDK handshake and is true
      // even when signed out. Only treat Muse as signed in when pairing produced a real vmId/identity
      // and the connection is connected (or actively connecting with a paired vmId).
      const signedIn = (connState === 'connected' || (connState === 'connecting' && Boolean(vmId)))
        && Boolean(vmId || hasIdentity);
      return { available: true, state: connState, signedIn, vmId, hasIdentity, welcomed };
    } catch {
      return { available: false, state: 'unknown', signedIn: false, vmId: null, hasIdentity: false, welcomed: false };
    }
  }
  async function triggerMuseAuthSync() {
    try { await session.fromPartition(ctx.PARTITION)?.cookies?.flushStore?.(); } catch {}
    const pwc = extPopupView?.webContents;
    if (!pwc || pwc.isDestroyed()) return false;
    try {
      return Boolean(await pwc.executeJavaScript(`(() => {
        try {
          const p = chrome?.runtime?.connect?.({ name: 'muse-ui' });
          if (p) setTimeout(() => { try { p.disconnect(); } catch {} }, 800);
          return true;
        } catch { return false; }
      })()`).catch(() => false));
    } catch { return false; }
  }
  async function isMuseDrawerSignedIn() {
    const pwc = extPopupView?.webContents;
    if (!pwc || pwc.isDestroyed()) return false;
    const extAuth = await getMuseExtensionAuthStatus();
    if (extAuth.available) {
      if (extAuth.signedIn) {
        try { ctx.markMuseConfiguredIfNeeded?.(); } catch {}
        return true;
      }
      if (extAuth.state === 'signedOut') return false;
    }
    try {
      const shellReady = await pwc.executeJavaScript(`(() => {
        const chat = document.querySelector('.panel-chat');
        if (!chat || chat.getAttribute('data-ready') !== 'true') return false;
        const r = chat.getBoundingClientRect();
        if (r.width < 120 || r.height < 120) return false;
        const welcome = document.querySelector('.welcome');
        if (welcome && getComputedStyle(welcome).display !== 'none' && welcome.getBoundingClientRect().height > 20) return false;
        return true;
      })()`).catch(() => false);
      if (!shellReady) return false;
      const frames = pwc.mainFrame?.framesInSubtree || [];
      const mf = frames.find(f => {
        try { return f && !f.isDestroyed() && MUSE_HOST_RE.test(String(f.url || '')); } catch { return false; }
      });
      if (!mf) return false;
      const frameUrl = String(mf.url || '');
      if (/\/(login|signin|sign-in|auth|oauth|sso|register|signup)(\/|\?|$)/i.test(frameUrl)) return false;
      const frameSignedIn = await mf.executeJavaScript(`(() => {
        if (document.querySelector('input[type="password"]')) return false;
        const txt = (document.body?.innerText || '').trim().slice(0, 1200);
        if (txt.length < 10) return false;
        if (/(\\b(sign in|log in|continue with google|continue with apple)\\b|立即登录|账号登录|扫码登录|登录\\s*Muse)/i.test(txt)) return false;
        const composers = [...document.querySelectorAll('textarea,[contenteditable="true"],[role="textbox"]')];
        return composers.some(el => {
          if (el.closest('form,[class*="login" i],[class*="auth" i],[class*="signin" i]')) return false;
          const r = el.getBoundingClientRect();
          return r.width > 40 && r.height > 18;
        });
      })()`).catch(() => false);
      if (frameSignedIn) {
        try { ctx.markMuseConfiguredIfNeeded?.(); } catch {}
      }
      return !!frameSignedIn;
    } catch { return false; }
  }
  async function isMuseWebWindowSignedIn() {
    if (!ctx.wins || typeof ctx.wins.values !== 'function') return false;
    for (const tab of ctx.wins.values()) {
      const wc = tab?.view?.webContents;
      if (!wc || wc.isDestroyed()) continue;
      const u = String(wc.getURL?.() || '');
      if (!MUSE_HOST_RE.test(u)) continue;
      if (/\/(login|signin|sign-in|auth|oauth|sso|register|signup)(\/|\?|$)/i.test(u)) continue;
      const ok = await wc.executeJavaScript(`(() => {
        if (document.querySelector('input[type="password"]')) return false;
        const txt = (document.body?.innerText || '').trim().slice(0, 1200);
        if (txt.length < 10) return false;
        if (/(\\b(sign in|log in|continue with google|continue with apple)\\b|立即登录|账号登录|扫码登录|登录\\s*Muse)/i.test(txt)) return false;
        const composers = [...document.querySelectorAll('textarea,[contenteditable="true"],[role="textbox"]')];
        return composers.some(el => {
          if (el.closest('form,[class*="login" i],[class*="auth" i],[class*="signin" i]')) return false;
          const r = el.getBoundingClientRect();
          return r.width > 40 && r.height > 18;
        });
      })()`).catch(() => false);
      if (ok) return true;
    }
    return false;
  }
  function getMuseDrawerWidth() {
    const b = ctx.win && !ctx.win.isDestroyed() ? ctx.win.getContentBounds() : { width: 1280 };
    const w = Math.max(480, Number(b?.width) || 1280);
    return extDrawerCompact
      ? Math.max(300, Math.min(332, Math.round(w * 0.23), w - 24))
      : Math.max(360, Math.min(410, Math.round(w * 0.30), w - 24));
  }
  function getMuseDrawerBounds() {
    const b = ctx.win && !ctx.win.isDestroyed() ? ctx.win.getContentBounds() : { width: 1280, height: 800 };
    let rect = null;
    if (extShellView && !extShellView.webContents.isDestroyed() && extPopupView && !extPopupMinimized) {
      try {
        const live = getExtShellLogicalBounds();
        if (live && live.width > 120) rect = live;
      } catch {}
    }
    if (!rect) rect = getExtDrawerBounds(b);
    return {
      x: rect.x,
      y: rect.y,
      width: rect.width,
      height: rect.height,
      rightOffset: Math.max(0, b.width - rect.x),
    };
  }
  function applyMuseUiConfig(cfg = {}) {
    if (cfg.enabled === false) {
      closeExtPopupView();
    } else if (cfg.configured && !extPopupView) {
      try { prewarmMuseDrawer(); } catch {}
    }
    extDrawerCompact = cfg.defaultSize !== 'standard';
    if (extPopupView && !extPopupMinimized && !extPopupView.webContents.isDestroyed()) {
      try { applyMuseZoom(); } catch {}
      try { positionExtDrawer(); } catch {}
    }
    if (extShellView && !extShellView.webContents.isDestroyed()) {
      const badge = formatMuseAccelBadge(cfg.shortcut || 'Alt+Shift+M');
      extShellView.webContents.executeJavaScript(`window.__setMuseShortcut?.(${JSON.stringify(badge)})`).catch(() => {});
    }
    if (extPopupView && !extPopupView.webContents.isDestroyed()) {
      try {
        const flag = cfg.hideInnerStatusBar !== false ? 'true' : 'false';
        extPopupView.webContents.executeJavaScript(`document.documentElement.classList.toggle('__panvo_hide_panel_bar', ${flag})`).catch(() => {});
        const frames = extPopupView.webContents.mainFrame?.framesInSubtree || [];
        for (const f of frames) {
          if (f && !f.isDestroyed() && MUSE_HOST_RE.test(String(f.url || ''))) {
            f.executeJavaScript(`window.__panvoSetHideStatusBar?.(${flag})`).catch(() => {});
          }
        }
      } catch {}
    }
    if (extAvatarView && !extAvatarView.webContents.isDestroyed()) updateExtAvatarImage();
    try { ctx.buildMenu?.(); } catch {}
  }

  function isMuseHostUrl(rawUrl) {
    return MUSE_HOST_RE.test(String(rawUrl || ''));
  }
  function getMuseOverlayViews() {
    return [extShellView, extPopupView, extAvatarView].filter(Boolean);
  }
  function hasFocusedExtPopup() {
    return !!(extPopupView && !extPopupView.webContents.isDestroyed() && extPopupView.webContents.isFocused());
  }
  function focusExtPopupIfAlive() {
    if (extPopupView && !extPopupView.webContents.isDestroyed()) {
      try { extPopupView.webContents.focus(); } catch {}
    }
  }
  function ensureMuseGatewayAttachedIfOpen() {
    if (extPopupView && !extPopupMinimized && ctx.extPopupMeta?.useCmdChannel) {
      try { extPopupView._ensureGatewayAttached?.(); } catch {}
    }
  }
  function repositionMuseViews() {
    if ((extPopupPinned && extPopupView && !extPopupMinimized) || (extShellGuideMode && extShellView)) positionExtDrawer();
    if (extPopupMinimized) positionExtAvatar();
  }
  function resetMuseViewsOnMainClosed() {
    stopMuseOrbPoll({ teardownObserver: false });
    extShellGuideMode = false;
    activeSidePanelMeta = null;
    extPopupMinimized = false;
    extPopupPrewarmed = false;
    for (const v of [extShellView, extPopupView, extAvatarView, extMorphView, ctx.cmdChannelView]) {
      if (v && !v.webContents.isDestroyed()) { try { v.webContents.destroy(); } catch {} }
    }
    extShellView = null;
    extPopupView = null;
    extAvatarView = null;
    extMorphView = null;
    extMorphReady = false;
    ctx.extPopupView = null;
    ctx.cmdChannelView = null;
  }
  function closeUnpinnedExtPopup() {
    if (!extPopupPinned) closeExtPopupView();
  }
  function syncMuseTheme(dark) {
    if (extShellView?.webContents && !extShellView.webContents.isDestroyed()) {
      extShellView.webContents.executeJavaScript(`document.body.classList.toggle('dark', ${dark ? 'true' : 'false'})`).catch(() => {});
    }
    if (extAvatarView?.webContents && !extAvatarView.webContents.isDestroyed()) {
      extAvatarView.webContents.executeJavaScript(`document.body.classList.toggle('dark', ${dark ? 'true' : 'false'})`).catch(() => {});
    }
  }

  Object.assign(ctx, {
    closeExtPopupView,
    dismissExtPopupView,
    openExtPopupView,
    openExtSidePanel,
    listSidePanelExtensions,
    findMuseExtension,
    ensureCmdChannelView,
    teardownCmdChannelView,
    recreateCmdChannelView,
    isMuseGatewayLocked,
    prewarmMuseDrawer,
    toggleExtDrawer,
    openMuseDrawer,
    getMuseExtensionAuthStatus,
    triggerMuseAuthSync,
    isMuseDrawerSignedIn,
    isMuseWebWindowSignedIn,
    stopMuseShellLoginPoll,
    getMuseDrawerWidth,
    getMuseDrawerBounds,
    setMuseOrbActivity,
    syncMuseLanguage,
    applyMuseUiConfig,
    sendContextToMuse,
    isMuseHostUrl,
    getMuseOverlayViews,
    hasFocusedExtPopup,
    focusExtPopupIfAlive,
    ensureMuseGatewayAttachedIfOpen,
    repositionMuseViews,
    resetMuseViewsOnMainClosed,
    closeUnpinnedExtPopup,
    syncMuseTheme,
  });
}

module.exports = { initMuseDrawer, createMuseUnreadTracker, diffMuseAppendedMessages };

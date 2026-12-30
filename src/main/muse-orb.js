'use strict';
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const { getMuseAvatarDataUrl, resolveAvatarByKey } = require('./muse-hud');
const { ORB_MARQUEE_CSS, ORB_MARQUEE_SCRIPT, clampOrbCoords, startOrbScreenDrag } = require('./orb-shared');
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


/**
 * Muse 可选增强层：悬浮球 Orb、活动轮询、头像抓取、未读追踪、Morph 动画、登录态同步与上下文发送。
 * 仅在检测到已安装 Muse 扩展或 Muse 抽屉激活时运行。
 */
function initMuseOrb(ctx, state) {
  const { app, WebContentsView, webFrameMain, session, Menu, MenuItem, shell, clipboard, screen, nativeImage, nativeTheme, Notification } = require('electron');
  function getMuseOrbLabel() {
    return (state.extOrbActivity || '').trim() || (state.extOrbName || 'Muse').trim() || 'Muse';
  }
  function getMuseOrbWidth() {
    return 108;
  }
  function stopMuseOrbPoll({ teardownObserver = true } = {}) {
    if (state.extOrbPollTimer) { clearInterval(state.extOrbPollTimer); state.extOrbPollTimer = null; }
    if (!teardownObserver) return;
    try {
      const pwc = state.extPopupView?.webContents;
      if (pwc && !pwc.isDestroyed()) {
        const frames = pwc.mainFrame?.framesInSubtree || [];
        for (const f of frames) {
          if (f && !f.isDestroyed() && state.MUSE_HOST_RE.test(String(f.url || ''))) {
            f.executeJavaScript('try{window.__panvoMuseChatObs?.obs?.disconnect?.();delete window.__panvoMuseChatObs;}catch{}', false).catch(() => {});
          }
        }
      }
    } catch {}
  }
  function pushMuseOrbUnread(count = state.museUnreadTracker.getUnreadCount()) {
    const n = Math.max(0, Math.min(999, Number(count) || 0));
    if (state.extAvatarView?.webContents && !state.extAvatarView.webContents.isDestroyed()) {
      state.extAvatarView.webContents.executeJavaScript(`window.__setMuseUnread?.(${n})`).catch(() => {});
    }
  }
  function closeMuseNotifications() {
    for (const n of [...state.activeMuseNotifications]) {
      state.activeMuseNotifications.delete(n);
      try { n.close(); } catch {}
    }
  }
  function clearMuseUnread() {
    state.museUnreadTracker.reset();
    state.museUnreadLoggedSeed = false;
    pushMuseOrbUnread(0);
    closeMuseNotifications();
    try { state.hooks.hideMuseAlertOverlay?.(); } catch {}
    try { ctx.sendMain?.('muse-setup-event', { type: 'muse-unread-clear' }); } catch {}
  }
  function beginMuseMinimizeTracking({ prewarm = false } = {}) {
    state.museUnreadTracker.beginMinimize({ prewarm });
    state.museUnreadLoggedSeed = false;
    pushMuseOrbUnread(state.museUnreadTracker.getUnreadCount());
  }
  function sendMuseSystemNotification({ reason = 'message', delta = 1, unreadCount = 1, preview = '', messages = null } = {}) {
    const notifyCfg = Object.assign(
      { enabled: true, dnd: false, sound: true, preview: 'always', cooldownSec: 6 },
      ctx.store?.settings?.notifications || {}
    );
    if (notifyCfg.enabled === false || notifyCfg.dnd === true) return { ok: false, osSent: false, inAppSent: false };
    const now = Date.now();
    const cooldownMs = Math.min(30000, Math.max(3000, (Number(notifyCfg.cooldownSec) || 6) * 1000));
    const allowOsNotify = (now - state.lastMuseOsNotifyAt) >= cooldownMs;
    const lang = ctx.store?.settings?.language || 'zh-CN';
    const isEn = lang === 'en-US';
    const isTw = lang === 'zh-TW';
    const name = (state.extOrbName || 'Muse').trim() || 'Muse';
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
        const res = state.hooks.showMuseAlertOverlay?.({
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
        state.lastMuseOsNotifyAt = now;
        closeMuseNotifications();
        const n = new Notification({
          title,
          body,
          silent: notifyCfg.sound === false,
          ...(icon ? { icon } : {}),
        });
        state.activeMuseNotifications.add(n);
        n.on('click', () => {
          state.activeMuseNotifications.delete(n);
          try {
            if (ctx.win && !ctx.win.isDestroyed()) {
              if (ctx.win.isMinimized()) ctx.win.restore();
              ctx.win.show();
              ctx.win.focus();
            }
            const museExt = state.hooks.findMuseExtension?.();
            const targetExtId = ctx.extPopupMeta?.extId || museExt?.id || '';
            const targetUrl = (targetExtId && museExt && museExt.id === targetExtId) ? museExt.url : '';
            state.hooks.toggleExtDrawer({
              ...(targetExtId ? { extId: targetExtId } : {}),
              ...(targetUrl ? { url: targetUrl, name: museExt?.name || 'Muse' } : {}),
              forceOpen: true,
            });
          } catch {}
        });
        n.on('close', () => { state.activeMuseNotifications.delete(n); });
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
    const nmJson = JSON.stringify(state.extOrbName || 'Muse');
    const actJson = JSON.stringify(state.extOrbActivity || '');
    if (state.extAvatarView?.webContents && !state.extAvatarView.webContents.isDestroyed()) {
      state.extAvatarView.webContents.executeJavaScript(`window.__setMuseOrbStatus?.(${nmJson}, ${actJson}, ${labelJson})`).catch(() => {});
    }
    pushMuseOrbUnread();
    if (state.extPopupMinimized) positionExtAvatar();
  }
  function setMuseOrbActivity(text, holdMs = 7000) {
    const next = String(text || '').trim().slice(0, 32);
    if (state.extOrbClearTimer) { clearTimeout(state.extOrbClearTimer); state.extOrbClearTimer = null; }
    if (next) {
      state.extOrbActivity = next;
      state.extOrbDirectUntil = Date.now() + Math.max(1500, holdMs);
      pushMuseOrbStatus();
      state.extOrbClearTimer = setTimeout(() => {
        state.extOrbClearTimer = null;
        if (Date.now() >= state.extOrbDirectUntil) {
          state.extOrbDirectUntil = 0;
          if (state.extOrbActivity === next) {
            state.extOrbActivity = '';
            pushMuseOrbStatus();
          }
        }
      }, Math.max(1500, holdMs) + 120);
    } else {
      state.extOrbDirectUntil = 0;
      if (state.extOrbActivity) {
        state.extOrbActivity = '';
        pushMuseOrbStatus();
      }
    }
  }
  async function pollMuseActivityOnce(view) {
    if (!state.extPopupMinimized || state.extOrbPollBusy || !view?.webContents || view.webContents.isDestroyed()) return;
    state.extOrbPollBusy = true;
    try {
      const frames = view.webContents.mainFrame?.framesInSubtree || [];
      const mf = frames.find(f => f && !f.isDestroyed() && state.MUSE_HOST_RE.test(String(f.url || '')));
      if (!mf) return;
      const res = await mf.executeJavaScript(`(() => {
        const vw = window.innerWidth || 360;
        const vh = window.innerHeight || 480;
        const NOISE_RE = /^(打开标签页|开启标签页|Open Tab|新对话|开启新对话|New Chat|消息|发送|Send|菜单|Menu|设置|Settings|历史记录|History|首页|Home|复制|Copy|重试|Retry|取消|Cancel|关闭|Close|浏览器|Browser|礼物|Gift)$/i;
        ${state.activityFilterCode}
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
        nextName = (res[0] || '').slice(0, 18) || state.extOrbName;
        nextAct = (res.slice(1).join(' · ') || '').slice(0, 32);
        isBusy = Boolean(nextAct);
      } else if (res && typeof res === 'object') {
        nextName = String(res.name || '').slice(0, 18) || state.extOrbName;
        nextAct = String(res.activity || '').slice(0, 32);
        isBusy = Boolean(res.busy || nextAct);
        if (Array.isArray(res.messages)) assistantMessages = res.messages;
      }
      if (nextName) {
        if (!nextAct && Date.now() < state.extOrbDirectUntil) {
          if (nextName !== state.extOrbName) {
            state.extOrbName = nextName;
            pushMuseOrbStatus();
          }
        } else if (nextName !== state.extOrbName || nextAct !== state.extOrbActivity) {
          state.extOrbName = nextName;
          state.extOrbActivity = nextAct;
          pushMuseOrbStatus();
        }
      }
      let activeTasks = 0;
      if (assistantMessages !== null) {
        const msgSig = assistantMessages.length + '|' + (assistantMessages[assistantMessages.length - 1] || '');
        const needTaskCheck = isBusy || msgSig !== state._lastMuseMsgSig || (Date.now() - (state._lastMuseTaskCheckAt || 0) >= 6000);
        state._lastMuseMsgSig = msgSig;
        if (needTaskCheck) {
          state._lastMuseTaskCheckAt = Date.now();
          try {
            const st = await view.webContents.executeJavaScript(`(async () => {
              try {
                const r = await chrome?.storage?.session?.get?.('muse.status');
                return Number(r?.['muse.status']?.node?.activeTasks) || 0;
              } catch { return 0; }
            })()`, false).catch(() => 0);
            activeTasks = Number(st) || 0;
            state._lastMuseActiveTasks = activeTasks;
          } catch {}
        } else {
          activeTasks = Number(state._lastMuseActiveTasks) || 0;
        }
        const prevUnread = state.museUnreadTracker.getUnreadCount();
        const obs = state.museUnreadTracker.observe({
          messages: assistantMessages,
          busy: isBusy,
          activeTasks,
        });
        if (!state.museUnreadLoggedSeed && assistantMessages.length > 0) {
          state.museUnreadLoggedSeed = true;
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
      state._lastMuseOrbActive = Boolean(isBusy || activeTasks > 0 || Date.now() < state.extOrbDirectUntil);
      const now = Date.now();
      if (!state.extAvatarUrl || now - state.extAvatarLastCheckAt > 15000) {
        state.extAvatarLastCheckAt = now;
        captureMuseAvatar(view).catch(() => {});
      }
    } catch {} finally {
      state.extOrbPollBusy = false;
    }
  }
  function startMuseOrbPoll(view) {
    stopMuseOrbPoll({ teardownObserver: false });
    const idleIntervalMs = process.platform === 'win32' ? 3500 : 2500;
    const scheduleNext = () => {
      if (!state.extPopupMinimized || !state.extPopupView || state.extPopupView.webContents.isDestroyed()) {
        stopMuseOrbPoll();
        return;
      }
      const delay = state._lastMuseOrbActive ? 800 : idleIntervalMs;
      state.extOrbPollTimer = setTimeout(async () => {
        state.extOrbPollTimer = null;
        if (!state.extPopupMinimized || !state.extPopupView || state.extPopupView.webContents.isDestroyed()) {
          stopMuseOrbPoll();
          return;
        }
        await pollMuseActivityOnce(state.extPopupView);
        scheduleNext();
      }, delay);
      state.extOrbPollTimer?.unref?.();
    };
    Promise.resolve(pollMuseActivityOnce(view)).finally(scheduleNext);
  }
  function getActiveOrbView() {
    if (state.extAvatarView && !state.extAvatarView.webContents.isDestroyed()) return state.extAvatarView;
    return null;
  }
  function loadSavedExtAvatarPos() {
    if (state.extAvatarPos) return state.extAvatarPos;
    try {
      const p = ctx.getMuseConfig?.().orbPos;
      if (p && Number.isFinite(Number(p.x)) && Number.isFinite(Number(p.y))) {
        state.extAvatarPos = { x: Math.round(Number(p.x)), y: Math.round(Number(p.y)) };
      }
    } catch {}
    return state.extAvatarPos;
  }
  function saveExtAvatarPos(pos) {
    if (!pos || !Number.isFinite(Number(pos.x)) || !Number.isFinite(Number(pos.y))) return;
    const nextPos = { x: Math.round(Number(pos.x)), y: Math.round(Number(pos.y)) };
    state.extAvatarPos = nextPos;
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
    const h = state.MUSE_ORB_H;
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
  let lastExtAvatarBoundsKey = '';
  function positionExtAvatar() {
    const orbView = getActiveOrbView();
    if (!orbView || !ctx.win || ctx.win.isDestroyed()) return;
    const b = ctx.win.getContentBounds();
    const rect = getExtAvatarBounds(b);
    const key = `${rect.x},${rect.y},${rect.width},${rect.height}`;
    if (key === lastExtAvatarBoundsKey) return;
    lastExtAvatarBoundsKey = key;
    orbView.setBounds(rect);
  }
  function stopExtAvatarDrag(commit = true, { allowClick = true } = {}) {
    if (state.extAvatarDragTimer) { clearInterval(state.extAvatarDragTimer); state.extAvatarDragTimer = null; }
    const wasDragged = state.extAvatarDragged;
    const origin = state.extAvatarDragOrigin;
    state.extAvatarDragOrigin = null;
    state.extAvatarDragged = false;
    state.extAvatarPointerDown = false;
    if (!commit || !origin) return;
    const orbView = getActiveOrbView();
    if (!wasDragged) {
      if (!allowClick) {
        if (orbView) ctx.bounceFocusFromNonFocusableWc?.(orbView.webContents);
        return;
      }
      const museExt = state.hooks.findMuseExtension?.();
      const targetExtId = ctx.extPopupMeta?.extId || museExt?.id || '';
      const targetUrl = (targetExtId && museExt && museExt.id === targetExtId) ? museExt.url : '';
      state.hooks.toggleExtDrawer({
        ...(targetExtId ? { extId: targetExtId } : {}),
        ...(targetUrl ? { url: targetUrl, name: museExt?.name || 'Muse' } : {}),
        forceOpen: true,
      });
      return;
    }
    if (orbView && ctx.win && !ctx.win.isDestroyed()) {
      const b = ctx.win.getContentBounds();
      const cur = orbView.getBounds();
      const clamped = clampOrbCoords(cur.x, cur.y, b, getMuseOrbWidth(), state.MUSE_ORB_H);
      saveExtAvatarPos(clamped);
      positionExtAvatar();
      ctx.bounceFocusFromNonFocusableWc?.(orbView.webContents);
    }
  }
  function startExtAvatarDrag() {
    cancelExtMorph();
    stopExtAvatarDrag(false);
    state.extAvatarDragged = false;
    const session = startOrbScreenDrag({
      screen,
      isReady: () => Boolean(ctx.win && !ctx.win.isDestroyed() && getActiveOrbView()),
      getContentBounds: () => ctx.win.getContentBounds(),
      getOrbView: () => getActiveOrbView(),
      getOrbSize: () => ({ width: getMuseOrbWidth(), height: state.MUSE_ORB_H }),
      onInvalid: () => stopExtAvatarDrag(false),
      onDraggedState: (d) => { state.extAvatarDragged = d; },
    });
    if (session) {
      state.extAvatarDragTimer = session.timer;
      state.extAvatarDragOrigin = session.origin;
    }
  }
  function resolveMuseOrbAvatar() {
    try {
      const cfg = ctx.getMuseConfig?.() || {};
      const activeExtId = ctx.extPopupMeta?.extId || '';
      const list = Array.isArray(cfg.assistants) ? cfg.assistants : [];
      const hitEntry = activeExtId
        ? list.find(a => a && a.extensionId === activeExtId)
        : list.find(a => a && (a.extensionId === state.MUSE_CWS_ID || /muse/i.test(String(a.name || ''))));
      if (hitEntry && typeof hitEntry.avatar === 'string' && hitEntry.avatar.startsWith('data:image/')) {
        return hitEntry.avatar;
      }
      if (activeExtId && ctx.extPopupMeta && !ctx.extPopupMeta.isMuse) {
        const { readExtIconDataUrl } = require('./muse-side-panel-ui');
        const ses = session.fromPartition(ctx.PARTITION);
        const exts = typeof ses?.extensions?.getAllExtensions === 'function' ? ses.extensions.getAllExtensions() : [];
        const rawExt = (exts || []).find(e => e && e.id === activeExtId);
        const extIcon = rawExt ? readExtIconDataUrl(rawExt) : '';
        if (extIcon) return extIcon;
      }
    } catch {}
    if (state.extAvatarUrl) return state.extAvatarUrl;
    try {
      const cached = ctx.getMuseConfig?.().cachedAvatar;
      if (typeof cached === 'string' && cached.startsWith('data:image/')) {
        state.extAvatarUrl = cached;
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
    if (!state.extAvatarView?.webContents || state.extAvatarView.webContents.isDestroyed()) return;
    const srcJson = JSON.stringify(resolveMuseOrbAvatar());
    state.extAvatarView.webContents.executeJavaScript(`window.__setMuseAvatar?.(${srcJson})`).catch(() => {});
    pushMuseOrbStatus();
  }
  function museAvatarHTML(dark, avatarSrc, initUnread = 0) {
    const isWin = process.platform === 'win32';
    const initSrc = JSON.stringify(avatarSrc || '');
    const initLbl = JSON.stringify(getMuseOrbLabel());
    const initCount = Math.max(0, Math.min(999, Number(initUnread) || 0));
    return 'data:text/html;charset=utf-8,' + encodeURIComponent(`<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><style>
      *{box-sizing:border-box;margin:0;padding:0;-webkit-user-select:none;font-family:-apple-system,"SF Pro Text","PingFang SC","Microsoft YaHei UI",sans-serif}
      html,body{width:100%;height:100%;overflow:hidden;background:transparent}
      .pill{position:relative;width:100%;height:100%;border-radius:19px;cursor:pointer;
        display:flex;align-items:center;gap:6px;padding:4px 11px 4px 4px;
        background:${isWin ? 'rgba(58,54,48,.94)' : 'rgba(58,54,48,.86)'};${isWin ? '' : 'backdrop-filter:blur(22px) saturate(1.4);-webkit-backdrop-filter:blur(22px) saturate(1.4);'}
        border:1px solid rgba(255,255,255,.22);box-shadow:inset 0 1px 0 rgba(255,255,255,.16);transition:opacity .18s ease,background .15s}
      .pill:hover{background:rgba(68,64,58,.92)}
      .pill.dimmed{opacity:.28}
      .pill.dimmed:hover{opacity:.96}
      .orb-wrap{position:relative;width:30px;height:30px;flex:none}
      .orb{width:30px;height:30px;border-radius:50%;background:#fff;
        display:flex;align-items:center;justify-content:center;overflow:hidden}
      .orb img{width:100%;height:100%;object-fit:cover;object-position:center top;display:none;-webkit-user-drag:none;user-select:none;pointer-events:none}
      .orb.has-img img{display:block}
      .orb .fb{color:#4f46e5;font-size:13px;font-weight:700}
      .orb.has-img .fb{display:none}
      .badge{position:absolute;top:-2px;right:-3px;min-width:15px;height:15px;padding:0 4px;border-radius:8px;
        background:#ff3b30;color:#fff;font-size:10px;font-weight:700;line-height:12px;
        display:none;align-items:center;justify-content:center;text-align:center;
        border:1.5px solid rgba(58,54,48,.94);box-shadow:0 1px 4px rgba(0,0,0,.35);
        pointer-events:none;z-index:2;transform-origin:center}
      .badge.show{display:flex}
      .badge.pop{animation:badgePop .32s cubic-bezier(.34,1.56,.64,1)}
      @keyframes badgePop{0%{transform:scale(.5)}100%{transform:scale(1)}}${ORB_MARQUEE_CSS}
    </style></head><body class="${dark ? 'dark' : ''}">
      <div class="pill" id="wrap" title="点击展开 Muse（可自由拖动位置）">
        <div class="orb-wrap">
          <div class="orb" id="orb"><img id="av" alt="Muse" draggable="false"><span class="fb">M</span></div>
          <span class="badge" id="badge"></span>
        </div>
        <div class="lbl" id="lbl"><span class="lbl-txt" id="lbl-txt"></span></div>
      </div>
    <script>
      const wrap = document.getElementById('wrap');
      const orb = document.getElementById('orb');
      const av = document.getElementById('av');
      const lbl = document.getElementById('lbl');
      const lblTxt = document.getElementById('lbl-txt');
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
      };${ORB_MARQUEE_SCRIPT}
      window.__setMuseOrbStatus = (name, activity, label) => {
        const txt = label || activity || name || 'Muse';
        lblTxt.textContent = txt;
        if (prevUnread <= 0) wrap.title = txt;
        requestAnimationFrame(syncOverflow);
      };
      window.__setMuseOrbDimmed = dimmed => {
        wrap.classList.toggle('dimmed', Boolean(dimmed));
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
      const finish = (allowClick = true) => {
        if (!down) return;
        down = false;
        location.href = allowClick ? 'panvo-ext://avatar-drag-end' : 'panvo-ext://avatar-drag-end?cancel=1';
      };
      wrap.addEventListener('dragstart', e => e.preventDefault());
      wrap.addEventListener('pointerdown', e => {
        if (e.button !== 0) return;
        e.preventDefault();
        down = true;
        try { wrap.setPointerCapture(e.pointerId); } catch {}
        location.href = 'panvo-ext://avatar-drag-start';
      });
      wrap.addEventListener('pointerup', () => finish(true));
      window.addEventListener('pointerup', () => finish(true));
      wrap.addEventListener('pointercancel', () => finish(false));
      wrap.addEventListener('lostpointercapture', (e) => {
        if (e && typeof e.buttons === 'number' && (e.buttons & 1)) return;
        finish(false);
      });
      window.addEventListener('blur', () => finish(false));
    </script></body></html>`);
  }
  function ensureExtAvatarView() {
    if (state.extAvatarView?.webContents && !state.extAvatarView.webContents.isDestroyed()) {
      updateExtAvatarImage();
      return state.extAvatarView;
    }
    if (!ctx.win || ctx.win.isDestroyed()) return null;
    const view = new WebContentsView({
      webPreferences: { partition: ctx.PARTITION, contextIsolation: true, nodeIntegration: false, sandbox: true },
    });
    state.extAvatarView = view;
    try { view.setBackgroundColor('#00000000'); } catch {}
    view.setBorderRadius(state.MUSE_ORB_RADIUS);
    const awc = view.webContents;
    ctx.registerNonFocusableOverlayWc?.(awc);
    awc.on('input-event', (_e, ev) => {
      if (ev?.type === 'mouseDown') state.extAvatarPointerDown = true;
      else if (ev?.type === 'mouseUp') state.extAvatarPointerDown = false;
    });
    awc.on('focus', () => {
      if (state.extAvatarDragOrigin || state.extAvatarPointerDown) return;
      setTimeout(() => {
        if (state.extAvatarDragOrigin || state.extAvatarPointerDown || awc.isDestroyed()) return;
        ctx.bounceFocusFromNonFocusableWc?.(awc);
      }, 80);
    });
    const mountAvatar = () => {
      view.setVisible(false);
      ctx.win.contentView.addChildView(view);
    };
    if (ctx.preserveFocusAcrossOverlayOp) ctx.preserveFocusAcrossOverlayOp(mountAvatar, awc);
    else mountAvatar();
    lastExtAvatarBoundsKey = '';
    ensureExtMorphView();
    awc.on('will-navigate', (ev, navUrl) => {
      const target = String(navUrl || '');
      if (target.startsWith('panvo-ext://avatar-drag-start')) {
        ev.preventDefault();
        state.extAvatarPointerDown = true;
        startExtAvatarDrag();
      } else if (target.startsWith('panvo-ext://avatar-drag-end')) {
        ev.preventDefault();
        const isCancel = target.includes('cancel=1');
        stopExtAvatarDrag(true, { allowClick: !isCancel });
      }
    });
    awc.on('before-input-event', (ev, input) => {
      if (ctx.isMuseDrawerShortcut?.(input)) { ev.preventDefault(); state.hooks.toggleExtDrawer(); }
    });
    awc.once('destroyed', () => {
      stopExtAvatarDrag(false);
      if (state.extAvatarView === view) state.extAvatarView = null;
    });
    awc.on('did-finish-load', () => {
      pushMuseOrbUnread();
      if (state.extOrbDimmed) awc.executeJavaScript('window.__setMuseOrbDimmed?.(true)').catch(() => {});
    });
    awc.loadURL(museAvatarHTML(nativeTheme.shouldUseDarkColors, resolveMuseOrbAvatar(), state.museUnreadTracker.getUnreadCount())).catch(() => {});
    return view;
  }
  function stopMuseShellLoginPoll() {
    if (state.extShellLoginPollTimer) { clearInterval(state.extShellLoginPollTimer); state.extShellLoginPollTimer = null; }
  }
  function startMuseShellLoginPoll() {
    if (state.extShellLoginPollTimer) return;
    const startedAt = Date.now();
    let checking = false;
    let lastSyncAt = 0;
    let webSignedInSince = 0;
    let didFallbackReload = false;
    state.extShellLoginPollTimer = setInterval(async () => {
      if (checking) return;
      if (Date.now() - startedAt > 10 * 60 * 1000) { stopMuseShellLoginPoll(); return; }
      if (!state.extPopupView || !state.extShellView) { stopMuseShellLoginPoll(); return; }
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
            state.hooks.setMuseShellState('loading');
            try { await session.fromPartition(ctx.PARTITION)?.cookies?.flushStore?.(); } catch {}
            const ext = state.hooks.findMuseExtension();
            if (ext && state.extPopupView) {
              const wasMin = state.extPopupMinimized;
              state.hooks.closeExtPopupView();
              state.hooks.openExtPopupView({ winId: null, extId: ext.id, url: ext.url, pinned: !wasMin, useCmdChannel: true });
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
      .layer-pill{display:flex;align-items:center;gap:6px;padding:4px 11px 4px 4px;background:rgba(58,54,48,.88);border:1px solid rgba(255,255,255,.22);box-shadow:inset 0 1px 0 rgba(255,255,255,.16);border-radius:inherit}
      .p-orb{width:30px;height:30px;border-radius:50%;flex:none;background:#fff;display:flex;align-items:center;justify-content:center;overflow:hidden}
      .p-orb img{width:100%;height:100%;object-fit:cover;object-position:center top;display:none}
      .p-orb.has-img img{display:block}
      .p-orb .fb{color:#4f46e5;font-size:13px;font-weight:700}
      .p-orb.has-img .fb{display:none}
      .p-lbl{flex:1;min-width:0;font-size:12px;font-weight:500;color:#fff;white-space:nowrap;overflow:hidden;text-overflow:clip}
      .layer-win{display:flex;flex-direction:column;background:rgba(248,249,252,.96);border:1px solid rgba(15,23,42,.20);border-radius:inherit;transform-origin:center center}
      body.dark .layer-win{background:rgba(28,30,36,.94);border-color:rgba(255,255,255,.14)}
      .w-hdr{height:34px;flex:none;display:flex;align-items:center;justify-content:center;position:relative;border-bottom:1px solid rgba(15,23,42,.07);padding:0 12px;overflow:hidden}
      body.dark .w-hdr{border-bottom-color:rgba(255,255,255,.08)}
      .w-dots{position:absolute;left:12px;display:flex;gap:7px;z-index:1}
      .w-dots i{width:12px;height:12px;border-radius:50%;display:block}
      .w-dots i:nth-child(1){background:#ff5f57;border:.5px solid rgba(224,68,62,.85)}
      .w-dots i:nth-child(2){background:#febc2e;border:.5px solid rgba(216,158,36,.85)}
      .w-dots i:nth-child(3){background:#28c840;border:.5px solid rgba(26,171,41,.85)}
      .w-title{position:absolute;left:50%;transform:translateX(-50%);max-width:56%;overflow:hidden;font-size:12.5px;font-weight:600;letter-spacing:-.01em;color:#1d1d1f;display:flex;align-items:center;gap:6px}
      body.dark .w-title{color:#f5f5f7}
      .w-title b{width:7px;height:7px;border-radius:50%;background:linear-gradient(135deg,#38bdf8,#6366f1);box-shadow:0 0 0 2.5px rgba(99,102,241,.16);display:inline-block;flex:none}
      #w-title-txt{min-width:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
      .w-body{flex:1;min-height:0;position:relative;overflow:hidden;background:transparent}
      .w-body img{width:100%;height:100%;object-fit:cover;object-position:top left;display:none}
      .w-body.has-snap img{display:block}
    </style></head><body>
      <div id="card">
        <div class="layer layer-win" id="l-win">
          <div class="w-hdr"><div class="w-dots"><i></i><i></i><i></i></div><div class="w-title"><b></b><span id="w-title-txt">Muse</span></div></div>
          <div class="w-body" id="w-body"><img id="w-snap" alt=""></div>
        </div>
        <div class="layer layer-pill" id="l-pill">
          <div class="p-orb" id="p-orb"><img id="p-av" alt=""><span class="fb" id="p-fb">M</span></div>
          <div class="p-lbl" id="p-lbl">Muse</div>
        </div>
      </div>
    <script>
      const card = document.getElementById('card');
      const lWin = document.getElementById('l-win');
      const lPill = document.getElementById('l-pill');
      const pOrb = document.getElementById('p-orb');
      const pAv = document.getElementById('p-av');
      const pFb = document.getElementById('p-fb');
      const pLbl = document.getElementById('p-lbl');
      const wTitleTxt = document.getElementById('w-title-txt');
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
        const lbl = cfg.label || 'Muse';
        pLbl.textContent = lbl;
        pFb.textContent = (lbl.trim().slice(0, 1) || 'A').toUpperCase();
        wTitleTxt.textContent = cfg.title || lbl;
        if (cfg.avatarSrc) { pAv.src = cfg.avatarSrc; pOrb.classList.add('has-img'); } else { pOrb.classList.remove('has-img'); pAv.removeAttribute('src'); }
        if (cfg.snapshotSrc) { wSnap.src = cfg.snapshotSrc; wBody.classList.add('has-snap'); } else { wBody.classList.remove('has-snap'); wSnap.removeAttribute('src'); }
        const isOpen = cfg.dir === 'open';
        const dur = Math.max(160, Math.min(480, Number(cfg.duration) || (isOpen ? 310 : 270)));
        const ease = isOpen ? 'cubic-bezier(0.16, 1, 0.3, 1)' : 'cubic-bezier(0.22, 1, 0.36, 1)';
        const f = cfg.from, t = cfg.to;
        const rFrom = (isOpen ? 19 : 16) + 'px';
        const rTo = (isOpen ? 16 : 19) + 'px';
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
  // Per-slot isolated morph animation states (prevents concurrent close/open across multiple AI assistants from cancelling each other's onCommit)
  const morphSlots = new Map();
  function getMorphSlot(slotKey = 'muse') {
    const key = String(slotKey || 'muse').trim() || 'muse';
    let entry = morphSlots.get(key);
    if (!entry) {
      entry = { key, view: null, ready: false, token: 0, timer: null, pendingCommit: null };
      morphSlots.set(key, entry);
    }
    return entry;
  }
  function syncLegacyMorphMirror(entry) {
    if (entry.key !== 'muse') return;
    state.extMorphView = entry.view;
    state.extMorphReady = entry.ready;
    state.extMorphToken = entry.token;
    state.extMorphTimer = entry.timer;
  }
  function ensureExtMorphView(slotKey = 'muse') {
    const entry = getMorphSlot(slotKey);
    if (entry.view?.webContents && !entry.view.webContents.isDestroyed()) return entry.view;
    if (!ctx.win || ctx.win.isDestroyed()) return null;
    const view = new WebContentsView({
      webPreferences: { partition: ctx.PARTITION, contextIsolation: true, nodeIntegration: false, sandbox: true },
    });
    entry.view = view;
    entry.ready = false;
    syncLegacyMorphMirror(entry);
    try { view.setBackgroundColor('#00000000'); } catch {}
    ctx.registerNonFocusableOverlayWc?.(view.webContents);
    view.webContents.on('focus', () => { ctx.bounceFocusFromNonFocusableWc?.(view.webContents); });
    const mountMorph = () => {
      try { view.setBounds({ x: 0, y: 0, width: 1, height: 1 }); } catch {}
      view.setVisible(false);
      ctx.win.contentView.addChildView(view);
    };
    if (ctx.preserveFocusAcrossOverlayOp) ctx.preserveFocusAcrossOverlayOp(mountMorph, view.webContents);
    else mountMorph();
    const mwc = view.webContents;
    mwc.once('did-finish-load', () => {
      if (entry.view === view) {
        entry.ready = true;
        syncLegacyMorphMirror(entry);
      }
    });
    mwc.once('destroyed', () => {
      if (entry.view === view) {
        entry.view = null;
        entry.ready = false;
        syncLegacyMorphMirror(entry);
      }
    });
    mwc.loadURL(museMorphHTML()).catch(() => {});
    return view;
  }
  function cancelExtMorph(slotKey = 'muse', opts = {}) {
    const entry = getMorphSlot(slotKey);
    entry.token++;
    if (entry.timer) { clearTimeout(entry.timer); entry.timer = null; }
    const pending = entry.pendingCommit;
    entry.pendingCommit = null;
    if (opts && opts.flushCommit && typeof pending === 'function') {
      try { pending(); } catch {}
    }
    if (entry.view && !entry.view.webContents.isDestroyed()) {
      try { entry.view.setVisible(false); } catch {}
      try { entry.view.webContents.executeJavaScript('window.__cancelMuseMorph?.()').catch(() => {}); } catch {}
    }
    syncLegacyMorphMirror(entry);
  }
  function destroyExtMorphView(slotKey) {
    const key = String(slotKey || '').trim();
    if (!key || key === 'muse') return;
    const entry = morphSlots.get(key);
    if (!entry) return;
    cancelExtMorph(key);
    if (entry.view) {
      try { if (ctx.win && !ctx.win.isDestroyed()) ctx.win.contentView.removeChildView(entry.view); } catch {}
      try { if (!entry.view.webContents.isDestroyed()) entry.view.webContents.destroy(); } catch {}
      entry.view = null;
      entry.ready = false;
    }
    morphSlots.delete(key);
  }
  async function captureMuseSnapshotQuick(view, timeoutMs = 45) {
    try {
      const pwc = view?.webContents;
      if (!pwc || pwc.isDestroyed()) return state.extLastSnapshotUrl || '';
      const snap = await Promise.race([
        pwc.capturePage().then(img => {
          if (!img || img.isEmpty()) return '';
          const sz = img.getSize();
          const resized = sz.width > 380 ? img.resize({ width: 380, quality: 'good' }) : img;
          return 'data:image/jpeg;base64,' + resized.toJPEG(82).toString('base64');
        }).catch(() => ''),
        new Promise(r => setTimeout(() => r(''), timeoutMs)),
      ]);
      if (snap) state.extLastSnapshotUrl = snap;
      return snap || state.extLastSnapshotUrl || '';
    } catch {
      return state.extLastSnapshotUrl || '';
    }
  }
  function runMuseMorph({ slotKey = 'muse', dir, from, to, snapshotSrc = '', avatarSrc, label, title, onCommit }) {
    const entry = getMorphSlot(slotKey);
    cancelExtMorph(entry.key, { flushCommit: true });
    const token = entry.token;
    let committed = false;
    const commit = () => {
      if (committed) return;
      committed = true;
      if (entry.pendingCommit === commit) entry.pendingCommit = null;
      try { onCommit?.(); } catch {}
    };
    entry.pendingCommit = commit;
    const mv = ensureExtMorphView(entry.key);
    if (!mv || !ctx.win || ctx.win.isDestroyed() || !from || !to) {
      commit();
      return;
    }
    const startPlay = () => {
      if (token !== entry.token) return;
      if (!entry.ready || !mv?.webContents || mv.webContents.isDestroyed() || !ctx.win || ctx.win.isDestroyed()) {
        commit();
        return;
      }
      const b = ctx.win.getContentBounds();
      const dur = dir === 'open' ? 310 : 270;
      try {
        const showMorph = () => {
          mv.setBounds({ x: 0, y: 0, width: Math.max(1, b.width), height: Math.max(1, b.height) });
          ctx.win.contentView.addChildView(mv);
          mv.setVisible(true);
        };
        if (ctx.preserveFocusAcrossOverlayOp) ctx.preserveFocusAcrossOverlayOp(showMorph, mv.webContents);
        else showMorph();
      } catch {
        commit();
        return;
      }
      let finished = false;
      const done = () => {
        if (finished) return;
        finished = true;
        if (entry.timer) { clearTimeout(entry.timer); entry.timer = null; syncLegacyMorphMirror(entry); }
        if (token !== entry.token) return;
        commit();
        setTimeout(() => {
          if (token === entry.token && entry.view && !entry.view.webContents.isDestroyed()) {
            try { entry.view.setVisible(false); } catch {}
          }
        }, 28);
      };
      entry.timer = setTimeout(done, dur + 120);
      syncLegacyMorphMirror(entry);
      const resolvedLabel = typeof label === 'string' && label ? label : getMuseOrbLabel();
      const payload = {
        dir,
        from,
        to,
        duration: dur,
        dark: nativeTheme.shouldUseDarkColors,
        avatarSrc: typeof avatarSrc === 'string' ? avatarSrc : resolveMuseOrbAvatar(),
        label: resolvedLabel,
        title: typeof title === 'string' && title ? title : resolvedLabel,
        snapshotSrc: snapshotSrc || (typeof label === 'string' ? '' : (state.extLastSnapshotUrl || '')),
      };
      mv.webContents.executeJavaScript(`window.__playMuseMorph?.(${JSON.stringify(payload)})`).then(done).catch(done);
    };
    if (entry.ready) {
      startPlay();
      return;
    }
    const mwc = mv.webContents;
    if (!mwc || mwc.isDestroyed()) {
      commit();
      return;
    }
    let settled = false;
    const onReady = () => {
      if (settled) return;
      settled = true;
      if (entry.timer) { clearTimeout(entry.timer); entry.timer = null; syncLegacyMorphMirror(entry); }
      if (entry.view === mv) { entry.ready = true; syncLegacyMorphMirror(entry); }
      startPlay();
    };
    mwc.once('did-finish-load', onReady);
    entry.timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      entry.timer = null;
      syncLegacyMorphMirror(entry);
      try { mwc.removeListener?.('did-finish-load', onReady); } catch {}
      commit();
    }, 220);
    syncLegacyMorphMirror(entry);
  }
  function logMuseAvatar(level, msg, meta = {}, throttleMs = 15000) {
    const key = `${level}:${msg}:${meta.reason || ''}:${meta.source || ''}`;
    const now = Date.now();
    if (key === state.extAvatarLastLogKey && now - state.extAvatarLastLogAt < throttleMs) return;
    state.extAvatarLastLogKey = key;
    state.extAvatarLastLogAt = now;
    const fn = level === 'warn' ? logger.warn : logger.info;
    try { fn('muse-avatar', msg, meta); } catch {}
  }
  async function fetchMuseAvatarViaSession(pwc, url, referer, diag = null) {
    const setDiag = (patch) => { if (diag && typeof diag === 'object') Object.assign(diag, patch); };
    if (!url || !pwc || pwc.isDestroyed()) {
      setDiag({ reason: 'invalid-target' });
      return '';
    }
    if (url === state.extAvatarFetchCacheSrc && state.extAvatarFetchCacheData) {
      setDiag({ reason: 'cache-hit' });
      return state.extAvatarFetchCacheData;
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
      state.extAvatarFetchCacheSrc = url;
      state.extAvatarFetchCacheData = dataUrl;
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
      if (!pwc || pwc.isDestroyed() || state.extPopupView !== view) {
        logMuseAvatar('info', 'capture skipped', { reason: 'view-invalid', hasPwc: !!pwc, sameView: state.extPopupView === view }, 30000);
        return '';
      }
      const frames = pwc.mainFrame?.framesInSubtree || pwc.mainFrame?.frames || [];
      const childFrame = frames.find(f => {
        try { return !f.isDestroyed() && state.MUSE_HOST_RE.test(String(f.url || '')); } catch { return false; }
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
          // Convert to data: URL because state.extAvatarView loads from an opaque data:text/html origin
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
      if (valid && valid !== state.extAvatarUrl) {
        state.extAvatarUrl = valid;
        try {
          if (valid.length < 300000 && ctx.getMuseConfig?.().cachedAvatar !== valid) {
            ctx.updateMuseConfig?.({ cachedAvatar: valid });
          }
        } catch {}
        updateExtAvatarImage();
        logMuseAvatar('info', 'capture ok', { source, len: valid.length, frameUrl: frameUrlShort }, 5000);
      } else if (!valid && !state.extAvatarUrl) {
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
  function prewarmMuseDrawer() {
    if (state.extPopupView || !ctx.win || ctx.win.isDestroyed()) return false;
    const mcfg = ctx.getMuseConfig?.();
    if (!mcfg || mcfg.enabled === false) return false;
    const ext = state.hooks.findMuseExtension();
    if (!ext) return false;
    const museEnabled = typeof ctx.isMuseAssistantEnabled === 'function'
      ? ctx.isMuseAssistantEnabled(mcfg, ext.id)
      : Boolean(mcfg.configured);
    if (!museEnabled) return false;
    const asstEntry = Array.isArray(mcfg.assistants) ? mcfg.assistants.find(a => a && a.extensionId === ext.id) : null;
    const allowPrewarm = asstEntry ? (asstEntry.prewarmOnStartup !== false) : (mcfg.prewarmOnStartup !== false);
    if (!allowPrewarm) return false;
    state.hooks.ensureCmdChannelView();
    return state.hooks.openExtPopupView({
      winId: null,
      extId: ext.id,
      url: ext.url,
      pinned: true,
      useCmdChannel: true,
      prewarm: true,
    });
  }
  function sendContextToMuse({ winId, selectionText } = {}) {
    const ext = state.hooks.findMuseExtension();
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
    const open = state.hooks.openExtPopupView({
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

  async function getMuseExtensionAuthStatus() {
    const pwc = state.extPopupView?.webContents;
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
    const pwc = state.extPopupView?.webContents;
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
    const pwc = state.extPopupView?.webContents;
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
        try { return f && !f.isDestroyed() && state.MUSE_HOST_RE.test(String(f.url || '')); } catch { return false; }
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
      if (!state.MUSE_HOST_RE.test(u)) continue;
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
  function isMuseHostUrl(rawUrl) {
    return state.MUSE_HOST_RE.test(String(rawUrl || ''));
  }
  function setMuseOrbDimmed(dimmed) {
    state.extOrbDimmed = Boolean(dimmed);
    if (state.extAvatarView?.webContents && !state.extAvatarView.webContents.isDestroyed()) {
      state.extAvatarView.webContents.executeJavaScript(`window.__setMuseOrbDimmed?.(${state.extOrbDimmed})`).catch(() => {});
    }
  }
  ctx.setMuseOrbDimmed = setMuseOrbDimmed;

  return {
    setMuseOrbDimmed,
    getMuseOrbLabel,
    getMuseOrbWidth,
    stopMuseOrbPoll,
    pushMuseOrbUnread,
    closeMuseNotifications,
    clearMuseUnread,
    beginMuseMinimizeTracking,
    sendMuseSystemNotification,
    pushMuseOrbStatus,
    setMuseOrbActivity,
    pollMuseActivityOnce,
    startMuseOrbPoll,
    getActiveOrbView,
    loadSavedExtAvatarPos,
    saveExtAvatarPos,
    getExtAvatarBounds,
    positionExtAvatar,
    stopExtAvatarDrag,
    startExtAvatarDrag,
    resolveMuseOrbAvatar,
    updateExtAvatarImage,
    ensureExtAvatarView,
    stopMuseShellLoginPoll,
    startMuseShellLoginPoll,
    ensureExtMorphView,
    cancelExtMorph,
    destroyExtMorphView,
    captureMuseSnapshotQuick,
    runMuseMorph,
    captureMuseAvatar,
    cleanContextUrl,
    prewarmMuseDrawer,
    sendContextToMuse,
    getMuseExtensionAuthStatus,
    triggerMuseAuthSync,
    isMuseDrawerSignedIn,
    isMuseWebWindowSignedIn,
    isMuseHostUrl,
  };
}

module.exports = {
  normalizeMuseMessageText,
  diffMuseAppendedMessages,
  createMuseUnreadTracker,
  initMuseOrb,
};

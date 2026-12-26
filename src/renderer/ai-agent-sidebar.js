// Panvo Built-in AI Personal Assistant — Muse-Style Traffic-Light AI Mini-Window
// Modularized with PanvoAgentUI (Ant Design X components) & PanvoAgentMarkdown
(() => {
  'use strict';

  const PINNED_SESSIONS_KEY = 'panvo.agent.pinnedSessions';
  function loadPinnedIds() {
    try {
      const raw = localStorage.getItem(PINNED_SESSIONS_KEY);
      const arr = raw ? JSON.parse(raw) : [];
      return new Set(Array.isArray(arr) ? arr.filter(x => typeof x === 'string' && x) : []);
    } catch {
      return new Set();
    }
  }
  function savePinnedIds(set) {
    try {
      localStorage.setItem(PINNED_SESSIONS_KEY, JSON.stringify([...set]));
    } catch {}
  }

  const state = {
    enabled: true,
    open: false,
    historyOpen: false,
    selectMode: false,
    selectedSessionIds: new Set(),
    pinnedSessionIds: loadPinnedIds(),
    tiled: false,
    compact: false,
    pos: null,
    pillPos: null,
    size: null,
    config: null,
    presets: [],
    liveModels: [],
    sessions: [],
    sessionSearch: '',
    currentSessionId: '',
    messages: [],
    attachedPage: null,
    attachedFiles: [],
    running: false,
    stopping: false,
    turnSeq: 0,
    turnFinalizedSeq: 0,
    activeRunId: '',
    liveSteps: [],
    liveStepsOpen: false,
    liveThinkOpen: undefined,
    liveText: '',
    liveError: '',
    unreadCount: 0,
    copiedMsgIdx: -1,
    feedbackMap: {},
    userScrolledUp: false,
    unsubEvent: null,
  };

  async function copyToClipboard(text) {
    const val = String(text ?? '');
    if (!val) return false;
    if (typeof api?.copyText === 'function') {
      try {
        api.copyText(val);
        return true;
      } catch {}
    }
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(val);
        return true;
      }
    } catch {}
    try {
      const ta = document.createElement('textarea');
      ta.value = val;
      ta.setAttribute('readonly', '');
      ta.style.cssText = 'position:fixed;left:-9999px;top:-9999px;opacity:0';
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand('copy');
      ta.remove();
      return Boolean(ok);
    } catch {
      return false;
    }
  }

  function tr(key, vars) {
    if (typeof t === 'function') return t(key, vars);
    return key;
  }

  function escHtml(s) {
    if (typeof esc === 'function') return esc(String(s ?? ''));
    return String(s ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function ui() {
    return window.PanvoAgentUI;
  }

  function renderDesktopPill() {
    api.agentSyncOrb?.({
      unreadCount: state.unreadCount,
      busy: state.running,
    });
    document.querySelector('#at-ai-agent')?.classList.toggle('active', state.enabled);
  }

  function getHost() {
    return document.getElementById('ai-agent-sidebar');
  }

  function isKeyMissing() {
    const cfg = state.config;
    if (!cfg) return false;
    return cfg.keyRequired !== false && !cfg.hasApiKey;
  }

  function openAgentSettings() {
    if (typeof openSystem === 'function') {
      setTab = 'ai';
      setSubPage = 'ai-agent';
      openSystem('settings');
    }
  }

  function clampPos(left, top, host) {
    const w = host?.offsetWidth || 396;
    const h = host?.offsetHeight || 590;
    const topMin = 36;
    const bottomMargin = 8;
    const maxL = Math.max(12, innerWidth - w - 12);
    const maxT = Math.max(topMin, innerHeight - h - bottomMargin);
    return {
      left: Math.max(12, Math.min(maxL, Math.round(left))),
      top: Math.max(topMin, Math.min(maxT, Math.round(top))),
    };
  }

  function applyWindowBounds() {
    const host = getHost();
    if (!host) return;
    host.classList.toggle('tiled', state.tiled && !state.compact);
    host.classList.toggle('compact', state.compact);
    host.classList.toggle('running', state.running);
    renderDesktopPill();

    const topMin = 36;
    const bottomMargin = 8;
    const maxAvailH = Math.max(380, Math.floor(innerHeight - topMin - bottomMargin));

    let w;
    let h;
    if (state.compact) {
      w = Math.min(340, innerWidth - 24);
      h = 46;
    } else if (state.tiled) {
      w = Math.min(440, innerWidth - 24);
      h = maxAvailH;
    } else {
      const baseW = state.size?.width || 396;
      const baseH = state.size?.height || 590;
      w = Math.max(340, Math.min(600, Math.min(baseW, innerWidth - 24)));
      h = Math.max(420, Math.min(maxAvailH, baseH));
    }

    host.style.width = w + 'px';
    host.style.height = h + 'px';

    const dr = window.panvoAiDrawer?.getAvoidRect?.();
    const rightAnchor = dr ? Math.max(w + 12, Math.round(dr.left) - 12) : (innerWidth - 12);
    const defLeft = rightAnchor - w;
    const defTop = (state.tiled && !state.compact)
      ? topMin
      : Math.max(topMin, Math.floor(innerHeight - h - bottomMargin));

    const p = (!state.tiled && state.pos)
      ? clampPos(state.pos.left, state.pos.top, host)
      : { left: Math.max(12, defLeft), top: Math.max(topMin, defTop) };

    host.style.left = p.left + 'px';
    host.style.top = p.top + 'px';
    host.style.right = 'auto';
    host.style.bottom = 'auto';
  }

  function wireDragAndResize(host) {
    const head = host?.querySelector('.ag-head');
    if (head && head.dataset.dragWired !== '1') {
      head.dataset.dragWired = '1';
      let dragging = false;
      head.addEventListener('pointerdown', (ev) => {
        if (ev.button !== 0) return;
        if (ev.target.closest('button, select, input, option, .ag-light')) return;
        if (state.tiled && !state.compact) return;
        dragging = true;
        host.classList.add('dragging');
        api.agentPanelAction?.('drag-start');
      });
      const endDrag = () => {
        if (!dragging) return;
        dragging = false;
        host.classList.remove('dragging');
        api.agentPanelAction?.('drag-end');
      };
      window.addEventListener('pointerup', endDrag);
      window.addEventListener('pointercancel', endDrag);
      window.addEventListener('blur', endDrag);
      head.addEventListener('dblclick', (ev) => {
        if (ev.target.closest('button, select, input, .ag-light')) return;
        api.agentPanelAction?.('tile');
      });
    }

    host.querySelectorAll('.ag-rsz[data-ag-rsz]').forEach((rszHandle) => {
      if (rszHandle.dataset.rszWired === '1') return;
      rszHandle.dataset.rszWired = '1';
      const dir = rszHandle.dataset.agRsz || '';
      let resizing = false;
      rszHandle.addEventListener('pointerdown', (ev) => {
        if (ev.button !== 0 || state.compact) return;
        ev.preventDefault();
        ev.stopPropagation();
        resizing = true;
        host.classList.add('dragging');
        api.agentPanelAction?.('resize-start', { dir });
      });
      const endRsz = () => {
        if (!resizing) return;
        resizing = false;
        host.classList.remove('dragging');
        api.agentPanelAction?.('resize-end');
      };
      window.addEventListener('pointerup', endRsz);
      window.addEventListener('pointercancel', endRsz);
      window.addEventListener('blur', endRsz);
    });
  }

  function renderHeaderAndStatus() {
    const host = getHost();
    if (!host) return;
    const cfg = state.config || {};
    const name = cfg.assistantName || tr('agent.title');
    const avKind = cfg.assistantAvatar || 'robot';
    const isCustomImg = typeof avKind === 'string' && avKind.startsWith('data:image/');

    const headTitle = host.querySelector('.ag-head-title');
    if (headTitle) headTitle.textContent = name;

    const statusWrap = host.querySelector('.ag-head-status');
    const statusDot = host.querySelector('.ag-muse-dot');
    const statusTxt = host.querySelector('.ag-muse-status-txt');
    const showStatus = state.running || isKeyMissing();
    if (statusWrap) statusWrap.classList.toggle('is-hidden', !showStatus);
    if (statusDot) {
      statusDot.classList.toggle('busy', state.running);
      statusDot.classList.toggle('warn', !state.running && isKeyMissing());
      statusDot.classList.toggle('ready', !state.running && !isKeyMissing());
    }
    if (statusTxt) {
      if (state.running) {
        statusTxt.textContent = tr('agent.museStatusRunning', { name });
      } else if (isKeyMissing()) {
        statusTxt.textContent = tr('agent.configUnconfigured');
      } else {
        statusTxt.textContent = '';
      }
    }

    const heroAv = host.querySelector('#ag-muse-avatar');
    const heroStrip = host.querySelector('.ag-muse-hero-strip');
    if (heroAv) {
      heroAv.innerHTML = ui().renderConfiguredAvatar(avKind);
    }
    if (heroStrip) {
      const isEmpty = !state.messages.length && !state.running;
      heroStrip.classList.toggle('compact-strip', !isEmpty);
      heroStrip.classList.toggle('is-empty', isEmpty);
    }

    host.classList.toggle('running', state.running);
    renderDesktopPill();

    const modelSel = host.querySelector('#ag-model-sel');
    if (modelSel) {
      const preset = (state.presets || []).find(p => p.id === (cfg.provider || 'deepseek'));
      const baseList = (Array.isArray(state.liveModels) && state.liveModels.length)
        ? state.liveModels
        : (Array.isArray(preset?.models) ? preset.models : []);
      const cur = cfg.model || '';
      const opts = baseList.length ? (baseList.includes(cur) ? baseList : (cur ? [cur, ...baseList] : baseList)) : (cur ? [cur] : []);
      if (opts.length) {
        modelSel.innerHTML = opts.map(m => `<option value="${escHtml(m)}">${escHtml(m)}</option>`).join('');
        modelSel.value = cur || opts[0];
        modelSel.disabled = opts.length <= 1;
      } else {
        modelSel.innerHTML = `<option value="">${escHtml(tr('agent.subtitle'))}</option>`;
        modelSel.disabled = true;
      }
    }
  }

  function renderConversationsDrawer() {
    const host = getHost();
    if (!host) return;
    host.classList.toggle('history-open', state.historyOpen);
    if (!state.historyOpen && state.selectMode) {
      state.selectMode = false;
      state.selectedSessionIds.clear();
    }
    const existingIds = new Set(state.sessions.map(s => s.id));
    for (const id of [...state.selectedSessionIds]) {
      if (!existingIds.has(id)) state.selectedSessionIds.delete(id);
    }

    const histPanel = host.querySelector('.ag-sessions');
    const menuBtn = host.querySelector('#ag-btn-menu');
    if (histPanel) {
      histPanel.classList.toggle('open', state.historyOpen);
      histPanel.classList.toggle('selecting', state.selectMode);
    }
    if (menuBtn) {
      menuBtn.classList.toggle('on', state.historyOpen);
      menuBtn.innerHTML = ui().uiIcon(state.historyOpen ? 'back' : 'menu');
      menuBtn.title = tr(state.historyOpen ? 'agent.backToChat' : 'agent.history');
    }
    const titleEl = host.querySelector('#ag-sessions-title');
    if (titleEl) {
      const n = state.selectedSessionIds.size;
      titleEl.textContent = state.selectMode
        ? (n > 0 ? tr('agent.selectCount', { count: n }) : tr('agent.selectSessions'))
        : tr('agent.sessionsTitle');
    }
    const pinBtn = host.querySelector('#ag-sel-pin');
    const delBtn = host.querySelector('#ag-sel-del');
    if (pinBtn && delBtn) {
      const selIds = [...state.selectedSessionIds];
      const hasSel = selIds.length > 0;
      const allPinned = hasSel && selIds.every(id => state.pinnedSessionIds.has(id));
      pinBtn.disabled = !hasSel;
      delBtn.disabled = !hasSel;
      pinBtn.innerHTML = `${ui().uiIcon('pin')}<span>${escHtml(tr(allPinned ? 'agent.sessionUnpin' : 'agent.sessionPin'))}</span>`;
      delBtn.innerHTML = `${ui().uiIcon('trash')}<span>${escHtml(tr('agent.sessionDelete'))}${hasSel ? ` (${selIds.length})` : ''}</span>`;
    }
    host.querySelector('#ag-sess-ctx')?.classList.remove('open');

    const sessListEl = host.querySelector('.ag-sessions-list');
    if (!sessListEl) return;
    sessListEl.innerHTML = ui().renderConversations(
      state.sessions,
      state.currentSessionId,
      state.sessionSearch,
      tr,
      escHtml,
      {
        selectMode: state.selectMode,
        selectedIds: state.selectedSessionIds,
        pinnedIds: state.pinnedSessionIds,
      }
    );
  }

  let autoScrollRaf = 0;
  let streamRenderRaf = 0;
  let streamRenderTimer = 0;
  let pendingStreamText = false;
  let pendingStreamSteps = false;
  let programmaticScroll = false;
  let userScrollLockUntil = 0;
  let lastScrollTop = 0;
  let stopFallbackTimer = 0;
  let copiedResetTimer = 0;

  function cancelAutoScroll() {
    if (autoScrollRaf) {
      cancelAnimationFrame(autoScrollRaf);
      autoScrollRaf = 0;
    }
  }

  function clearStreamingSchedulers() {
    if (streamRenderRaf) {
      cancelAnimationFrame(streamRenderRaf);
      streamRenderRaf = 0;
    }
    if (streamRenderTimer) {
      clearTimeout(streamRenderTimer);
      streamRenderTimer = 0;
    }
    pendingStreamText = false;
    pendingStreamSteps = false;
  }

  function scrollMessagesToBottom(msgBox) {
    if (!msgBox || state.userScrolledUp || Date.now() < userScrollLockUntil) return;
    programmaticScroll = true;
    msgBox.scrollTop = msgBox.scrollHeight;
    lastScrollTop = msgBox.scrollTop;
    programmaticScroll = false;
    cancelAutoScroll();
    autoScrollRaf = requestAnimationFrame(() => {
      autoScrollRaf = 0;
      if (!state.userScrolledUp && Date.now() >= userScrollLockUntil) {
        programmaticScroll = true;
        msgBox.scrollTop = msgBox.scrollHeight;
        lastScrollTop = msgBox.scrollTop;
        programmaticScroll = false;
      }
      updateScrollFab();
    });
  }

  function patchThoughtChainInPlace(chainSlot, chainHtml) {
    if (!chainSlot) return;
    if (!chainHtml) {
      if (chainSlot.innerHTML) chainSlot.innerHTML = '';
      return;
    }
    const tpl = document.createElement('template');
    tpl.innerHTML = chainHtml;
    const nextDetails = tpl.content.querySelector('details.ag-thought-chain');
    const curDetails = chainSlot.querySelector('details.ag-thought-chain');
    if (curDetails && nextDetails) {
      curDetails.className = nextDetails.className;
      const curSum = curDetails.querySelector('summary');
      const nextSum = nextDetails.querySelector('summary');
      if (curSum && nextSum && curSum.innerHTML !== nextSum.innerHTML) {
        curSum.innerHTML = nextSum.innerHTML;
      }
      const curList = curDetails.querySelector('.ag-tc-list');
      const nextList = nextDetails.querySelector('.ag-tc-list');
      if (curList && nextList && curList.innerHTML !== nextList.innerHTML) {
        curList.innerHTML = nextList.innerHTML;
      }
      curDetails.open = Boolean(state.liveStepsOpen);
      return;
    }
    chainSlot.innerHTML = chainHtml;
  }

  function patchThinkSlotInPlace(thinkSlot, thinkHtml) {
    if (!thinkSlot) return;
    if (!thinkHtml) {
      if (thinkSlot.innerHTML) thinkSlot.innerHTML = '';
      return;
    }
    const tpl = document.createElement('template');
    tpl.innerHTML = thinkHtml;
    const nextDetails = tpl.content.querySelector('details.ag-think');
    const curDetails = thinkSlot.querySelector('details.ag-think');
    if (curDetails && nextDetails) {
      curDetails.className = nextDetails.className;
      const curSum = curDetails.querySelector('summary');
      const nextSum = nextDetails.querySelector('summary');
      if (curSum && nextSum && curSum.innerHTML !== nextSum.innerHTML) {
        curSum.innerHTML = nextSum.innerHTML;
      }
      const curBody = curDetails.querySelector('.ag-think-body');
      const nextBody = nextDetails.querySelector('.ag-think-body');
      if (curBody && nextBody && curBody.textContent !== nextBody.textContent) {
        curBody.textContent = nextBody.textContent;
      }
      if (state.liveThinkOpen !== undefined) {
        curDetails.open = Boolean(state.liveThinkOpen);
      }
      return;
    }
    thinkSlot.innerHTML = thinkHtml;
  }

  function updateStreamingBubble(opts = {}) {
    const stepsChanged = opts.stepsChanged !== undefined ? Boolean(opts.stepsChanged) : true;
    const textChanged = opts.textChanged !== undefined ? Boolean(opts.textChanged) : true;
    clearStreamingSchedulers();
    const host = getHost();
    const msgBox = host?.querySelector('.ag-messages');
    if (!msgBox || !state.running) return;
    const liveEl = msgBox.querySelector('.ag-msg.assistant.live');
    if (!liveEl) {
      renderMessagesArea();
      return;
    }
    const chainSlot = liveEl.querySelector('.ag-live-chain-slot');
    const thinkSlot = liveEl.querySelector('.ag-live-think-slot');
    const bodySlot = liveEl.querySelector('.ag-live-body-slot');
    if (chainSlot && thinkSlot && bodySlot && typeof ui().renderStreamingParts === 'function') {
      const parts = ui().renderStreamingParts(state, tr, escHtml);
      if (stepsChanged) patchThoughtChainInPlace(chainSlot, parts.chainHtml);
      if (textChanged) {
        patchThinkSlotInPlace(thinkSlot, parts.thinkHtml);
        bodySlot.innerHTML = parts.liveBubble;
      }
    } else {
      const cfg = state.config || {};
      const tpl = document.createElement('template');
      tpl.innerHTML = ui().renderStreamingBubble(state, cfg, tr, escHtml);
      if (tpl.content.firstElementChild) liveEl.replaceWith(tpl.content.firstElementChild);
    }
    if (!state.userScrolledUp && Date.now() >= userScrollLockUntil) {
      scrollMessagesToBottom(msgBox);
    } else {
      updateScrollFab();
    }
  }

  function scheduleStreamingUpdate() {
    pendingStreamText = true;
    if (streamRenderTimer || streamRenderRaf) return;
    streamRenderTimer = setTimeout(() => {
      streamRenderTimer = 0;
      streamRenderRaf = requestAnimationFrame(() => {
        streamRenderRaf = 0;
        const sc = pendingStreamSteps;
        const tc = pendingStreamText;
        updateStreamingBubble({ stepsChanged: sc, textChanged: tc });
      });
    }, 48);
  }

  function renderMessagesArea() {
    clearStreamingSchedulers();
    const host = getHost();
    const msgBox = host?.querySelector('.ag-messages');
    if (!msgBox) return;
    const prevScrollTop = msgBox.scrollTop;
    const cfg = state.config || {};
    const chunks = [];

    if (!state.messages.length && !state.running) {
      chunks.push(ui().renderEmptyState(cfg, tr, escHtml));
    } else {
      state.messages.forEach((m, idx) => {
        chunks.push(ui().renderMessageBubble(m, idx, cfg, state, tr, escHtml));
      });
      if (state.running) {
        chunks.push(ui().renderStreamingBubble(state, cfg, tr, escHtml));
      }
    }

    msgBox.innerHTML = chunks.join('');
    if (state.userScrolledUp || Date.now() < userScrollLockUntil) {
      const maxTop = Math.max(0, msgBox.scrollHeight - msgBox.clientHeight);
      programmaticScroll = true;
      msgBox.scrollTop = Math.min(prevScrollTop, maxTop);
      lastScrollTop = msgBox.scrollTop;
      programmaticScroll = false;
    } else {
      scrollMessagesToBottom(msgBox);
    }
    updateScrollFab();
  }

  let lastFabShown = false;
  function updateScrollFab(distOverride) {
    const host = getHost();
    const fab = host?.querySelector('#ag-scroll-fab');
    if (!fab) return;
    let dist = distOverride;
    if (typeof dist !== 'number') {
      const msgBox = host?.querySelector('.ag-messages');
      if (!msgBox) return;
      dist = msgBox.scrollHeight - msgBox.scrollTop - msgBox.clientHeight;
    }
    const shouldShow = dist > 48;
    if (shouldShow !== lastFabShown) {
      lastFabShown = shouldShow;
      fab.classList.toggle('show', shouldShow);
    }
  }

  function syncSendButtonState() {
    const host = getHost();
    const sendBtn = host?.querySelector('#ag-send-btn');
    if (!sendBtn) return;
    if (state.running) {
      sendBtn.disabled = false;
      return;
    }
    const input = host?.querySelector('#ag-input');
    const hasText = Boolean(String(input?.value || '').trim());
    const hasAttachment = Boolean(state.attachedPage || state.attachedFiles.length);
    sendBtn.disabled = !hasText && !hasAttachment;
  }

  function renderSenderArea() {
    const host = getHost();
    if (!host) return;
    const attHead = host.querySelector('.ag-sender-header');
    if (attHead) {
      const html = ui().renderAttachmentsList(state.attachedPage, state.attachedFiles, tr, escHtml);
      if (html) {
        attHead.classList.add('show');
        attHead.innerHTML = html;
        attHead.querySelector('#ag-rm-att')?.addEventListener('click', () => {
          state.attachedPage = null;
          renderSenderArea();
        });
        attHead.querySelectorAll('[data-ag-rm-file]').forEach(btn => {
          btn.addEventListener('click', () => {
            const idx = Number(btn.dataset.agRmFile);
            state.attachedFiles.splice(idx, 1);
            renderSenderArea();
          });
        });
      } else {
        attHead.classList.remove('show');
        attHead.innerHTML = '';
      }
    }

    const feedBtn = host.querySelector('#ag-feed-btn');
    if (feedBtn) feedBtn.classList.toggle('active', Boolean(state.attachedPage));

    const sendBtn = host.querySelector('#ag-send-btn');
    if (sendBtn) {
      if (state.running) {
        sendBtn.classList.add('stop');
        sendBtn.title = tr('agent.stop');
        sendBtn.innerHTML = ui().uiIcon('stop');
      } else {
        sendBtn.classList.remove('stop');
        sendBtn.title = tr('agent.send');
        sendBtn.innerHTML = ui().uiIcon('send');
      }
    }
    syncSendButtonState();
  }

  function renderBody() {
    renderHeaderAndStatus();
    renderConversationsDrawer();
    renderMessagesArea();
    renderSenderArea();
  }

  async function refreshModels() {
    const cfg = state.config;
    if (!cfg || (cfg.keyRequired !== false && !cfg.hasApiKey)) {
      state.liveModels = [];
      return;
    }
    const r = await api.agentListModels?.().catch(() => null);
    if (r?.ok && Array.isArray(r.models) && r.models.length) {
      state.liveModels = r.models;
      renderHeaderAndStatus();
    }
  }

  async function refreshConfig(skipMessages = false) {
    const res = await api.agentGetConfig?.().catch(() => null);
    if (res?.ok && res.config) state.config = res.config;
    if (Array.isArray(res?.presets)) state.presets = res.presets;
    renderHeaderAndStatus();
    if (state.open && !skipMessages) renderMessagesArea();
    return res?.config || state.config;
  }

  async function refreshSessions() {
    const res = await api.agentListSessions?.().catch(() => null);
    if (res?.ok && Array.isArray(res.sessions)) state.sessions = res.sessions;
  }

  async function handleFeedCurrentPage(silent = false) {
    const res = await api.agentFeedCurrentPage?.().catch(() => null);
    const page = res?.page || res?.snapshot;
    if (res?.ok && page?.url) {
      state.attachedPage = page;
      renderSenderArea();
    } else if (!silent && typeof toast === 'function') {
      toast(res?.error || tr('agent.feedPageEmpty'));
    }
  }

  function handleFilesSelected(fileList) {
    const files = Array.from(fileList || []).slice(0, 6);
    if (!files.length) return;
    for (const file of files) {
      if (state.attachedFiles.length >= 6) break;
      const isImg = /^image\//i.test(file.type || '');
      const reader = new FileReader();
      if (isImg) {
        reader.onload = () => {
          state.attachedFiles.push({
            name: file.name,
            kind: 'image',
            size: file.size || 0,
            dataUrl: String(reader.result || ''),
          });
          renderSenderArea();
        };
        reader.readAsDataURL(file);
      } else {
        reader.onload = () => {
          state.attachedFiles.push({
            name: file.name,
            kind: 'file',
            size: file.size || 0,
            text: String(reader.result || '').slice(0, 8000),
          });
          renderSenderArea();
        };
        reader.readAsText(file);
      }
    }
  }

  function clearStopFallbackTimer() {
    if (stopFallbackTimer) {
      clearTimeout(stopFallbackTimer);
      stopFallbackTimer = 0;
    }
  }

  function forceFinalizeStoppedTurn(expectedTurn) {
    clearStopFallbackTimer();
    clearStreamingSchedulers();
    if (!state.running) return;
    if (expectedTurn && expectedTurn !== state.turnSeq) return;
    state.running = false;
    state.stopping = false;
    state.activeRunId = '';
    if (state.turnFinalizedSeq !== state.turnSeq) {
      state.turnFinalizedSeq = state.turnSeq;
      state.messages.push({
        role: 'assistant',
        content: state.liveText || '',
        steps: state.liveSteps.map(s => ({ ...s, running: false })),
        stopped: true,
        ts: Date.now(),
      });
    }
    renderBody();
  }

  async function handleSendOrStop() {
    if (state.running) {
      api.agentStop?.(state.activeRunId || '').catch(() => null);
      if (!state.stopping) {
        state.stopping = true;
        const stopTurn = state.turnSeq;
        renderHeaderAndStatus();
        renderSenderArea();
        clearStopFallbackTimer();
        stopFallbackTimer = setTimeout(() => forceFinalizeStoppedTurn(stopTurn), 650);
      }
      return;
    }
    const host = getHost();
    const input = host?.querySelector('#ag-input');
    const text = String(input?.value || '').trim();
    if (!text && !state.attachedFiles.length && !state.attachedPage) return;
    if (isKeyMissing()) {
      close();
      openAgentSettings();
      return;
    }
    const promptText = text || tr('agent.analyzeAttachmentPrompt');
    state.userScrolledUp = false;
    userScrollLockUntil = 0;
    if (state.compact) {
      state.compact = false;
      applyWindowBounds();
    }
    const attached = state.attachedPage ? { ...state.attachedPage } : null;
    const files = state.attachedFiles.map(f => ({ ...f }));
    state.attachedPage = null;
    state.attachedFiles = [];
    input.value = '';
    input.style.height = 'auto';

    state.messages.push({
      role: 'user',
      content: promptText,
      attachedPage: attached ? { title: attached.title, url: attached.url } : null,
      attachedFiles: files.map(f => ({ name: f.name, kind: f.kind, size: f.size })),
      ts: Date.now(),
    });
    clearStopFallbackTimer();
    const myTurn = ++state.turnSeq;
    state.running = true;
    state.stopping = false;
    state.liveSteps = [];
    state.liveStepsOpen = false;
    state.liveThinkOpen = undefined;
    state.liveText = '';
    state.liveError = '';
    renderHeaderAndStatus();
    renderMessagesArea();
    renderSenderArea();

    const res = await api.agentSendMessage?.({
      sessionId: state.currentSessionId || undefined,
      text: promptText,
      attachedPage: attached,
      attachedFiles: files,
    }).catch(err => ({ ok: false, error: err?.message || 'Unknown error' }));

    clearStopFallbackTimer();
    if (myTurn !== state.turnSeq) return;

    const alreadyFinalized = state.turnFinalizedSeq === myTurn;
    state.running = false;
    state.stopping = false;
    state.activeRunId = '';
    if (res?.sessionId) state.currentSessionId = res.sessionId;

    if (res?.sessionId) {
      const sRes = await api.agentGetSession?.(res.sessionId).catch(() => null);
      if (sRes?.ok && sRes.session && Array.isArray(sRes.session.messages)) {
        state.messages = sRes.session.messages;
      } else if (!alreadyFinalized) {
        state.turnFinalizedSeq = myTurn;
        state.messages.push({
          role: 'assistant',
          content: res.content || state.liveText || '',
          steps: res.steps || state.liveSteps,
          error: res.ok ? '' : (res.error || ''),
          stopped: Boolean(res.stopped),
          ts: Date.now(),
        });
      }
    } else if (!alreadyFinalized) {
      state.turnFinalizedSeq = myTurn;
      state.messages.push({
        role: 'assistant',
        content: state.liveText || '',
        steps: state.liveSteps,
        error: res?.error || 'Request failed',
        ts: Date.now(),
      });
    }
    await refreshSessions();
    renderBody();
  }

  function handleAgentEvent(ev) {
    if (!ev || !ev.type) return;
    if (ev.type === 'start') {
      state.activeRunId = ev.runId || '';
      if (!state.stopping) {
        state.running = true;
        renderHeaderAndStatus();
        renderMessagesArea();
        renderSenderArea();
      }
    } else if (ev.type === 'delta') {
      if (!state.running || state.stopping) return;
      state.liveText += String(ev.text || '');
      scheduleStreamingUpdate();
    } else if (ev.type === 'tool_start') {
      if (!state.running || state.stopping) return;
      state.liveSteps.push({
        toolCallId: ev.toolCallId,
        name: ev.name,
        winId: ev.winId ?? null,
        running: true,
      });
      updateStreamingBubble({ stepsChanged: true, textChanged: false });
    } else if (ev.type === 'tool_end') {
      if (!state.running || state.stopping) return;
      const hit = state.liveSteps.find(x => x.toolCallId === ev.toolCallId);
      if (hit) {
        hit.running = false;
        hit.ok = Boolean(ev.ok);
        hit.winId = ev.winId ?? hit.winId;
        hit.brief = ev.brief || '';
        hit.error = ev.error || '';
        hit.durationMs = ev.durationMs;
      }
      updateStreamingBubble({ stepsChanged: true, textChanged: false });
    } else if (ev.type === 'stopped') {
      forceFinalizeStoppedTurn(state.turnSeq);
    } else if ((ev.type === 'done' || ev.type === 'error') && !state.open && state.enabled) {
      state.running = false;
      state.stopping = false;
      state.unreadCount += 1;
      renderDesktopPill();
      const name = state.config?.assistantName || tr('agent.title');
      if (typeof toast === 'function') toast(tr('agent.notifyReplyReady', { name }));
    }
  }

  function startNewChat() {
    if (state.running) return;
    state.currentSessionId = '';
    state.messages = [];
    state.attachedPage = null;
    state.attachedFiles = [];
    state.historyOpen = false;
    state.compact = false;
    state.userScrolledUp = false;
    applyWindowBounds();
    renderBody();
    if (state.config?.autoAttachPage) handleFeedCurrentPage(true);
    getHost()?.querySelector('#ag-input')?.focus();
  }

  function buildShell() {
    const host = getHost();
    if (!host || host.dataset.ready === '1') return;
    host.dataset.ready = '1';
    const U = ui();
    host.innerHTML = `
      <div class="ag-rsz n" data-ag-rsz="n"></div>
      <div class="ag-rsz s" data-ag-rsz="s"></div>
      <div class="ag-rsz e" data-ag-rsz="e"></div>
      <div class="ag-rsz w" data-ag-rsz="w"></div>
      <div class="ag-rsz nw" data-ag-rsz="nw"></div>
      <div class="ag-rsz ne" data-ag-rsz="ne"></div>
      <div class="ag-rsz sw" data-ag-rsz="sw"></div>
      <div class="ag-rsz se" data-ag-rsz="se"></div>
      <div class="ag-head">
        <div class="ag-lights">
          <button type="button" class="ag-light r" id="ag-tl-close" title="${escHtml(tr('agent.close'))}">
            <svg viewBox="0 0 12 12"><path d="M3.4 3.4L8.6 8.6M8.6 3.4L3.4 8.6" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>
          </button>
          <button type="button" class="ag-light y" id="ag-tl-compact" title="${escHtml(tr('agent.compactWindow'))}">
            <svg viewBox="0 0 12 12"><path d="M2.6 6H9.4" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>
          </button>
          <button type="button" class="ag-light g" id="ag-tl-tile" title="${escHtml(tr('agent.tileWindow'))}">
            <svg viewBox="0 0 12 12"><path d="M2.8 9.2V4.9L7.1 9.2H2.8ZM9.2 2.8V7.1L4.9 2.8H9.2Z" fill="currentColor"/></svg>
          </button>
        </div>
        <div class="ag-head-center">
          <span class="ag-head-title">${escHtml(tr('agent.title'))}</span>
          <span class="ag-head-status is-hidden"><span class="ag-muse-dot ready"></span><span class="ag-muse-status-txt"></span></span>
        </div>
        <button type="button" class="ag-icon-btn ag-head-set" id="ag-btn-settings" title="${escHtml(tr('agent.settings'))}">${U.uiIcon('settings')}</button>
      </div>
      <div class="ag-stage">
        <div class="ag-sessions">
          <div class="ag-sessions-hd">
            <div class="ag-sessions-hd-l">
              <button type="button" class="ag-icon-btn" id="ag-btn-hist-back" title="${escHtml(tr('agent.backToChat'))}">${U.uiIcon('back')}</button>
              <span id="ag-sessions-title">${escHtml(tr('agent.sessionsTitle'))}</span>
            </div>
            <div class="ag-sessions-hd-acts">
              <button type="button" class="ag-icon-btn" id="ag-btn-clear-all" title="${escHtml(tr('agent.sessionsClearAll'))}">${U.uiIcon('trash')}</button>
              <button type="button" class="ag-sel-close" id="ag-sel-close" title="${escHtml(tr('common.cancel'))}">${U.uiIcon('close')}</button>
            </div>
          </div>
          <div class="ag-sessions-search-row">
            <div class="ag-sessions-search">
              ${U.uiIcon('search')}
              <input type="text" id="ag-sess-search" placeholder="${escHtml(tr('agent.sessionsSearchPlaceholder'))}">
            </div>
            <button type="button" class="ag-sessions-select-btn" id="ag-btn-select-mode" title="${escHtml(tr('agent.selectModeBtn'))}">${U.uiIcon('multiSelect')}</button>
          </div>
          <div class="ag-sessions-list"></div>
          <div class="ag-sessions-sel-bar" id="ag-sessions-sel-bar">
            <button type="button" class="ag-sel-act-btn" id="ag-sel-pin" disabled>${U.uiIcon('pin')}<span>${escHtml(tr('agent.sessionPin'))}</span></button>
            <button type="button" class="ag-sel-act-btn danger" id="ag-sel-del" disabled>${U.uiIcon('trash')}<span>${escHtml(tr('agent.sessionDelete'))}</span></button>
          </div>
          <div class="ag-sess-ctx" id="ag-sess-ctx"></div>
        </div>
        <div class="ag-chat-pane">
          <div class="ag-body">
            <div class="ag-muse-hero-strip">
              <button type="button" class="ag-circle-btn" id="ag-btn-menu" title="${escHtml(tr('agent.history'))}">${U.uiIcon('menu')}</button>
              <div class="ag-muse-avatar-wrap">
                <div class="ag-muse-avatar" id="ag-muse-avatar">${U.robotHeroSvg?.() || U.avatarSvg('robot')}</div>
              </div>
              <button type="button" class="ag-circle-btn" id="ag-btn-new-quick" title="${escHtml(tr('agent.newChat'))}">${U.uiIcon('new')}</button>
            </div>
            <div class="ag-messages"></div>
            <button type="button" class="ag-scroll-fab" id="ag-scroll-fab" title="${escHtml(tr('agent.scrollToBottom'))}">${U.uiIcon('down')}</button>
          </div>
          <div class="ag-foot">
            <div class="ag-sender">
              <div class="ag-sender-header"></div>
              <textarea class="ag-input" id="ag-input" rows="1" placeholder="${escHtml(tr('agent.museInputPlaceholder'))}"></textarea>
              <div class="ag-sender-bar">
                <div class="ag-sender-tools">
                  <div class="ag-upload-wrap">
                    <button type="button" class="ag-tool-btn ag-upload-btn" id="ag-upload-btn" title="${escHtml(tr('agent.uploadFileTitle'))}">${U.uiIcon('upload')}</button>
                    <div class="ag-upload-pop" id="ag-upload-pop">
                      <button type="button" class="ag-upload-opt" data-ag-upload="image">${U.uiIcon('image')}<span>${escHtml(tr('agent.uploadImage'))}</span></button>
                      <button type="button" class="ag-upload-opt" data-ag-upload="file">${U.uiIcon('file')}<span>${escHtml(tr('agent.uploadFile'))}</span></button>
                    </div>
                    <input type="file" id="ag-image-input" multiple accept="image/*" style="display:none">
                    <input type="file" id="ag-file-input" multiple accept=".txt,.md,.json,.csv,.js,.ts,.py,.html,.css,.log,.pdf,.xml,.yaml,.yml" style="display:none">
                  </div>
                  <button type="button" class="ag-tool-btn" id="ag-feed-btn" title="${escHtml(tr('agent.feedPageTitle'))}">${U.uiIcon('page')}<span>${escHtml(tr('agent.feedPage'))}</span></button>
                  <select class="ag-sender-model-sel" id="ag-model-sel" title="${escHtml(tr('agent.sidebarModelTitle'))}"></select>
                </div>
                <button type="button" class="ag-send-btn" id="ag-send-btn" title="${escHtml(tr('agent.send'))}" disabled>${U.uiIcon('send')}</button>
              </div>
            </div>
          </div>
          <div class="ag-chat-scrim" id="ag-chat-scrim" aria-hidden="true"></div>
        </div>
      </div>
      <div class="ag-confirm-mask" id="ag-clear-confirm" role="dialog" aria-modal="true">
        <div class="ag-confirm-box">
          <div class="ag-confirm-title" id="ag-clear-confirm-title">${escHtml(tr('agent.sessionsClearTitle'))}</div>
          <div class="ag-confirm-msg" id="ag-clear-confirm-msg"></div>
          <div class="ag-confirm-acts">
            <button type="button" class="ag-confirm-btn" id="ag-clear-cancel">${escHtml(tr('common.cancel'))}</button>
            <button type="button" class="ag-confirm-btn danger" id="ag-clear-ok">${escHtml(tr('agent.sessionsClearBtn'))}</button>
          </div>
        </div>
      </div>
    `;

    host.querySelector('#ag-tl-close')?.addEventListener('click', () => api.agentPanelAction?.('minimize'));
    host.querySelector('#ag-tl-compact')?.addEventListener('click', () => api.agentPanelAction?.('minimize'));
    host.querySelector('#ag-tl-tile')?.addEventListener('click', () => api.agentPanelAction?.('tile'));

    host.querySelector('#ag-btn-menu')?.addEventListener('click', async () => {
      state.compact = false;
      state.historyOpen = !state.historyOpen;
      renderConversationsDrawer();
      if (state.historyOpen) {
        await refreshSessions();
        renderConversationsDrawer();
      }
    });
    const sessCtx = host.querySelector('#ag-sess-ctx');
    const hideSessCtx = () => sessCtx?.classList.remove('open');

    const deleteSessionById = async (sid) => {
      if (!sid) return;
      hideSessCtx();
      await api.agentDeleteSession?.(sid).catch(() => null);
      if (state.currentSessionId === sid) {
        state.currentSessionId = '';
        state.messages = [];
      }
      await refreshSessions();
      renderBody();
    };

    const startInlineRename = (sid) => {
      if (!sid) return;
      hideSessCtx();
      const row = [...host.querySelectorAll('.ag-sess-item')].find(el => el.dataset.agSess === sid);
      const titleEl = row?.querySelector('.ag-sess-title');
      if (!row || !titleEl) return;
      const cur = state.sessions.find(x => x.id === sid)?.title || '';
      const inp = document.createElement('input');
      inp.type = 'text';
      inp.className = 'ag-sess-rename-in';
      inp.value = cur;
      inp.maxLength = 60;
      inp.setAttribute('aria-label', tr('agent.sessionRename'));
      let done = false;
      const finish = async (commit) => {
        if (done) return;
        done = true;
        const next = String(inp.value || '').trim();
        if (commit && next && next !== cur) {
          await api.agentRenameSession?.(sid, next).catch(() => null);
          await refreshSessions();
        }
        renderConversationsDrawer();
      };
      inp.addEventListener('click', (e) => e.stopPropagation());
      inp.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') { e.preventDefault(); finish(true); }
        else if (e.key === 'Escape') { e.preventDefault(); finish(false); }
      });
      inp.addEventListener('blur', () => finish(true));
      row.classList.add('renaming');
      titleEl.replaceWith(inp);
      inp.focus();
      inp.select();
    };

    const sessList = host.querySelector('.ag-sessions-list');
    sessList?.addEventListener('click', async (ev) => {
      hideSessCtx();
      if (state.selectMode) {
        const row = ev.target?.closest?.('[data-ag-sess]');
        if (!row) return;
        const sid = row.dataset.agSess;
        if (!sid) return;
        if (state.selectedSessionIds.has(sid)) state.selectedSessionIds.delete(sid);
        else state.selectedSessionIds.add(sid);
        renderConversationsDrawer();
        return;
      }
      const delBtn = ev.target?.closest?.('[data-ag-del]');
      if (delBtn) {
        ev.stopPropagation();
        await deleteSessionById(delBtn.dataset.agDel);
        return;
      }
      const renBtn = ev.target?.closest?.('[data-ag-rename]');
      if (renBtn) {
        ev.stopPropagation();
        startInlineRename(renBtn.dataset.agRename);
        return;
      }
      if (ev.target?.closest?.('.ag-sess-rename-in')) return;
      const row = ev.target?.closest?.('[data-ag-sess]');
      if (!row) return;
      const sid = row.dataset.agSess;
      if (!sid) return;
      const res = await api.agentGetSession?.(sid).catch((err) => {
        console.warn('[agent-sidebar] agentGetSession error:', err?.message || err);
        return null;
      });
      if (res?.ok && res.session) {
        state.currentSessionId = res.session.id;
        state.messages = Array.isArray(res.session.messages) ? res.session.messages : [];
        state.historyOpen = false;
        state.userScrolledUp = false;
        renderBody();
      } else {
        console.warn('[agent-sidebar] agentGetSession returned empty/failed:', sid, res);
      }
    });

    sessList?.addEventListener('contextmenu', (ev) => {
      if (state.selectMode) return;
      const row = ev.target?.closest?.('[data-ag-sess]');
      if (!row || !sessCtx) return;
      ev.preventDefault();
      const sid = row.dataset.agSess;
      if (!sid) return;
      const isPinned = state.pinnedSessionIds.has(sid);
      sessCtx.innerHTML = `
        <button type="button" class="ag-sess-ctx-item" data-ctx-act="pin">${U.uiIcon('pin')}<span>${escHtml(tr(isPinned ? 'agent.sessionUnpin' : 'agent.sessionPin'))}</span></button>
        <button type="button" class="ag-sess-ctx-item" data-ctx-act="rename">${U.uiIcon('edit')}<span>${escHtml(tr('agent.sessionRename'))}</span></button>
        <button type="button" class="ag-sess-ctx-item danger" data-ctx-act="delete">${U.uiIcon('trash')}<span>${escHtml(tr('agent.sessionDelete'))}</span></button>
      `;
      sessCtx.dataset.sid = sid;
      const panelRect = host.querySelector('.ag-sessions')?.getBoundingClientRect();
      const relX = panelRect ? (ev.clientX - panelRect.left) : 12;
      const relY = panelRect ? (ev.clientY - panelRect.top) : 60;
      const maxX = Math.max(8, (panelRect?.width || 280) - 148);
      const maxY = Math.max(48, (panelRect?.height || 460) - 122);
      sessCtx.style.left = Math.min(Math.max(8, relX), maxX) + 'px';
      sessCtx.style.top = Math.min(Math.max(44, relY), maxY) + 'px';
      sessCtx.classList.add('open');
    });

    sessCtx?.addEventListener('click', async (ev) => {
      const btn = ev.target?.closest?.('[data-ctx-act]');
      if (!btn) return;
      ev.stopPropagation();
      const sid = sessCtx.dataset.sid;
      const act = btn.dataset.ctxAct;
      hideSessCtx();
      if (act === 'pin') {
        if (state.pinnedSessionIds.has(sid)) {
          state.pinnedSessionIds.delete(sid);
          if (typeof toast === 'function') toast(tr('agent.batchUnpinnedToast', { count: 1 }));
        } else {
          state.pinnedSessionIds.add(sid);
          if (typeof toast === 'function') toast(tr('agent.batchPinnedToast', { count: 1 }));
        }
        savePinnedIds(state.pinnedSessionIds);
        renderConversationsDrawer();
      } else if (act === 'rename') startInlineRename(sid);
      else if (act === 'delete') await deleteSessionById(sid);
    });

    host.querySelector('#ag-btn-new-quick')?.addEventListener('click', startNewChat);
    host.querySelector('#ag-btn-hist-back')?.addEventListener('click', () => {
      state.historyOpen = false;
      renderConversationsDrawer();
    });
    host.querySelector('#ag-chat-scrim')?.addEventListener('click', () => {
      if (!state.historyOpen) return;
      state.historyOpen = false;
      renderConversationsDrawer();
    });

    const toggleSelectMode = (on) => {
      hideSessCtx();
      state.selectMode = typeof on === 'boolean' ? on : !state.selectMode;
      if (!state.selectMode) state.selectedSessionIds.clear();
      renderConversationsDrawer();
    };
    host.querySelector('#ag-btn-select-mode')?.addEventListener('click', () => toggleSelectMode());
    host.querySelector('#ag-sel-close')?.addEventListener('click', () => toggleSelectMode(false));

    host.querySelector('#ag-sel-pin')?.addEventListener('click', () => {
      const ids = [...state.selectedSessionIds];
      if (!ids.length) return;
      const allPinned = ids.every(id => state.pinnedSessionIds.has(id));
      if (allPinned) {
        for (const id of ids) state.pinnedSessionIds.delete(id);
        if (typeof toast === 'function') toast(tr('agent.batchUnpinnedToast', { count: ids.length }));
      } else {
        for (const id of ids) state.pinnedSessionIds.add(id);
        if (typeof toast === 'function') toast(tr('agent.batchPinnedToast', { count: ids.length }));
      }
      savePinnedIds(state.pinnedSessionIds);
      toggleSelectMode(false);
    });

    const clearMask = host.querySelector('#ag-clear-confirm');
    const clearTitle = host.querySelector('#ag-clear-confirm-title');
    const clearMsg = host.querySelector('#ag-clear-confirm-msg');
    const clearOkBtn = host.querySelector('#ag-clear-ok');
    let confirmAction = null;
    const closeClearConfirm = () => {
      clearMask?.classList.remove('open');
      confirmAction = null;
    };
    const openConfirm = ({ title, msg, okLabel, onConfirm }) => {
      hideSessCtx();
      if (clearTitle) clearTitle.textContent = title;
      if (clearMsg) clearMsg.textContent = msg;
      if (clearOkBtn) clearOkBtn.textContent = okLabel;
      confirmAction = onConfirm;
      clearMask?.classList.add('open');
    };
    host.querySelector('#ag-btn-clear-all')?.addEventListener('click', () => {
      if (!state.sessions.length) return;
      openConfirm({
        title: tr('agent.sessionsClearTitle'),
        msg: tr('agent.sessionsClearConfirmCount', { count: state.sessions.length }),
        okLabel: tr('agent.sessionsClearBtn'),
        onConfirm: async () => {
          await api.agentClearSessions?.().catch(() => null);
          state.sessions = [];
          state.currentSessionId = '';
          state.messages = [];
          state.pinnedSessionIds.clear();
          savePinnedIds(state.pinnedSessionIds);
          state.selectedSessionIds.clear();
          state.selectMode = false;
          renderBody();
          if (typeof toast === 'function') toast(tr('agent.sessionsClearedToast'));
        },
      });
    });
    host.querySelector('#ag-sel-del')?.addEventListener('click', () => {
      const ids = [...state.selectedSessionIds];
      if (!ids.length) return;
      openConfirm({
        title: tr('agent.batchDeleteConfirmTitle'),
        msg: tr('agent.batchDeleteConfirmCount', { count: ids.length }),
        okLabel: tr('agent.sessionDelete'),
        onConfirm: async () => {
          for (const id of ids) {
            await api.agentDeleteSession?.(id).catch(() => null);
            state.pinnedSessionIds.delete(id);
            if (state.currentSessionId === id) {
              state.currentSessionId = '';
              state.messages = [];
            }
          }
          savePinnedIds(state.pinnedSessionIds);
          state.selectedSessionIds.clear();
          state.selectMode = false;
          await refreshSessions();
          renderBody();
          if (typeof toast === 'function') toast(tr('agent.batchDeletedToast', { count: ids.length }));
        },
      });
    });
    host.querySelector('#ag-clear-cancel')?.addEventListener('click', closeClearConfirm);
    clearMask?.addEventListener('click', (ev) => {
      if (ev.target === clearMask) closeClearConfirm();
    });
    host.querySelector('#ag-clear-ok')?.addEventListener('click', async () => {
      const fn = confirmAction;
      closeClearConfirm();
      if (typeof fn === 'function') await fn();
    });

    host.querySelector('#ag-sess-search')?.addEventListener('input', (ev) => {
      state.sessionSearch = String(ev.target?.value || '');
      renderConversationsDrawer();
    });

    host.querySelector('#ag-model-sel')?.addEventListener('change', async (ev) => {
      const m = String(ev.target?.value || '').trim();
      if (!m) return;
      await api.agentSaveConfig?.({ model: m }).catch(() => null);
      await refreshConfig();
    });

    host.querySelector('#ag-btn-settings')?.addEventListener('click', () => {
      api.agentPanelAction?.('open-settings');
    });

    const uploadPop = host.querySelector('#ag-upload-pop');
    const imageIn = host.querySelector('#ag-image-input');
    const fileIn = host.querySelector('#ag-file-input');
    const closeUploadPop = () => uploadPop?.classList.remove('open');
    host.querySelector('#ag-upload-btn')?.addEventListener('click', (ev) => {
      ev.stopPropagation();
      uploadPop?.classList.toggle('open');
    });
    uploadPop?.addEventListener('click', (ev) => {
      const opt = ev.target?.closest?.('[data-ag-upload]');
      if (!opt) return;
      ev.stopPropagation();
      closeUploadPop();
      if (opt.dataset.agUpload === 'image') imageIn?.click();
      else fileIn?.click();
    });
    imageIn?.addEventListener('change', () => {
      handleFilesSelected(imageIn.files);
      imageIn.value = '';
    });
    fileIn?.addEventListener('change', () => {
      handleFilesSelected(fileIn.files);
      fileIn.value = '';
    });

    document.addEventListener('click', (ev) => {
      if (!ev.target?.closest?.('.ag-upload-wrap')) closeUploadPop();
      if (!ev.target?.closest?.('#ag-sess-ctx')) hideSessCtx();
    });
    document.addEventListener('keydown', (ev) => {
      if (ev.key === 'Escape') {
        closeUploadPop();
        hideSessCtx();
        closeClearConfirm();
      }
    });

    host.querySelector('#ag-feed-btn')?.addEventListener('click', () => handleFeedCurrentPage(false));
    host.querySelector('#ag-send-btn')?.addEventListener('click', handleSendOrStop);

    const msgBox = host.querySelector('.ag-messages');
    let scrollRaf = 0;
    let lastTouchY = null;
    msgBox?.addEventListener('click', async (ev) => {
      const promptBtn = ev.target?.closest?.('[data-ag-prompt]');
      if (promptBtn) {
        const promptSpecs = [
          { feed: true, text: tr('agent.quickPrompt1') },
          { feed: false, text: tr('agent.quickPrompt2') },
          { feed: true, text: tr('agent.quickPrompt3') },
          { feed: true, text: tr('agent.sugFillDesc') },
        ];
        const spec = promptSpecs[Number(promptBtn.dataset.agPrompt)];
        if (!spec) return;
        if (spec.feed && !state.attachedPage) await handleFeedCurrentPage(true);
        const inp = host.querySelector('#ag-input');
        if (!inp) return;
        inp.value = spec.text;
        handleSendOrStop();
        return;
      }

      const copyCodeBtn = ev.target?.closest?.('[data-ag-copy-code]');
      if (copyCodeBtn) {
        const codeEl = copyCodeBtn.closest('.ag-code-wrap, .ag-mermaid-card')?.querySelector('pre code');
        const txt = codeEl?.textContent || '';
        if (!txt) return;
        await copyToClipboard(txt);
        copyCodeBtn.textContent = tr('agent.actionCopied');
        copyCodeBtn.classList.add('done');
        setTimeout(() => {
          copyCodeBtn.textContent = tr('agent.actionCopyCode');
          copyCodeBtn.classList.remove('done');
        }, 2500);
        return;
      }

      const copyBtn = ev.target?.closest?.('[data-ag-copy]');
      if (copyBtn) {
        const idx = Number(copyBtn.dataset.agCopy);
        const text = state.messages[idx]?.content || '';
        if (!text) return;
        const ok = await copyToClipboard(text);
        state.copiedMsgIdx = idx;
        if (copiedResetTimer) clearTimeout(copiedResetTimer);
        msgBox.querySelectorAll('[data-ag-copy]').forEach((b) => {
          const isCur = Number(b.dataset.agCopy) === idx;
          b.classList.toggle('done', isCur);
          b.innerHTML = ui().uiIcon(isCur ? 'check' : 'copy');
          b.title = tr(isCur ? 'agent.actionCopied' : 'agent.actionCopy');
        });
        if (ok && typeof toast === 'function') toast(tr('agent.actionCopied'));
        copiedResetTimer = setTimeout(() => {
          copiedResetTimer = 0;
          if (state.copiedMsgIdx !== idx) return;
          state.copiedMsgIdx = -1;
          const curBtn = msgBox.querySelector(`[data-ag-copy="${idx}"]`);
          if (curBtn) {
            curBtn.classList.remove('done');
            curBtn.innerHTML = ui().uiIcon('copy');
            curBtn.title = tr('agent.actionCopy');
          }
        }, 2500);
        return;
      }

      const retryBtn = ev.target?.closest?.('[data-ag-retry]');
      if (retryBtn) {
        if (state.running) return;
        const idx = Number(retryBtn.dataset.agRetry);
        let lastUser = '';
        for (let i = idx - 1; i >= 0; i--) {
          if (state.messages[i]?.role === 'user') { lastUser = state.messages[i].content; break; }
        }
        if (!lastUser) return;
        const inp = host.querySelector('#ag-input');
        if (inp) {
          inp.value = lastUser;
          handleSendOrStop();
        }
        return;
      }

      const fbBtn = ev.target?.closest?.('[data-ag-fb]');
      if (fbBtn) {
        const [kind, idxStr] = String(fbBtn.dataset.agFb || '').split(':');
        const idx = Number(idxStr);
        const nextKind = state.feedbackMap[idx] === kind ? '' : kind;
        state.feedbackMap[idx] = nextKind;
        const actBar = fbBtn.closest('.ag-bubble-actions');
        if (actBar) {
          actBar.querySelector(`[data-ag-fb="up:${idx}"]`)?.classList.toggle('liked', nextKind === 'up');
          actBar.querySelector(`[data-ag-fb="down:${idx}"]`)?.classList.toggle('disliked', nextKind === 'down');
        }
      }
    });
    msgBox?.addEventListener('toggle', (ev) => {
      const target = ev.target;
      if (!target || target.tagName !== 'DETAILS') return;
      if (!target.closest?.('.ag-msg.assistant.live')) return;
      if (target.classList.contains('ag-thought-chain')) {
        state.liveStepsOpen = Boolean(target.open);
      } else if (target.classList.contains('ag-think')) {
        state.liveThinkOpen = Boolean(target.open);
      }
    }, true);
    msgBox?.addEventListener('wheel', (ev) => {
      if (ev.deltaY < 0) {
        state.userScrolledUp = true;
        userScrollLockUntil = Date.now() + 450;
        cancelAutoScroll();
        updateScrollFab();
      }
    }, { passive: true });
    msgBox?.addEventListener('touchstart', (ev) => {
      lastTouchY = ev.touches?.[0]?.clientY ?? null;
    }, { passive: true });
    msgBox?.addEventListener('touchmove', (ev) => {
      const curY = ev.touches?.[0]?.clientY;
      if (typeof curY === 'number' && typeof lastTouchY === 'number' && curY > lastTouchY) {
        state.userScrolledUp = true;
        userScrollLockUntil = Date.now() + 450;
        cancelAutoScroll();
        updateScrollFab();
      }
      if (typeof curY === 'number') lastTouchY = curY;
    }, { passive: true });
    msgBox?.addEventListener('scroll', () => {
      if (programmaticScroll) return;
      const curTop = msgBox.scrollTop;
      const delta = curTop - lastScrollTop;
      lastScrollTop = curTop;
      if (delta < -1) {
        state.userScrolledUp = true;
        userScrollLockUntil = Math.max(userScrollLockUntil, Date.now() + 350);
        cancelAutoScroll();
      }
      if (scrollRaf) return;
      scrollRaf = requestAnimationFrame(() => {
        scrollRaf = 0;
        const dist = msgBox.scrollHeight - msgBox.scrollTop - msgBox.clientHeight;
        if (dist <= 8 && delta >= 0 && Date.now() >= userScrollLockUntil) {
          state.userScrolledUp = false;
        } else if (dist > 8) {
          state.userScrolledUp = true;
          cancelAutoScroll();
        }
        updateScrollFab(dist);
      });
    }, { passive: true });
    msgBox?.addEventListener('pointerdown', (ev) => {
      if (ev.offsetX >= msgBox.clientWidth - 18) {
        userScrollLockUntil = Date.now() + 600;
      }
      if (state.historyOpen) {
        state.historyOpen = false;
        renderConversationsDrawer();
      }
    });
    host.querySelector('#ag-scroll-fab')?.addEventListener('click', () => {
      state.userScrolledUp = false;
      userScrollLockUntil = 0;
      cancelAutoScroll();
      if (msgBox) msgBox.scrollTo({ top: msgBox.scrollHeight, behavior: 'smooth' });
    });

    wireDragAndResize(host);

    const input = host.querySelector('#ag-input');
    if (input) {
      input.addEventListener('input', () => {
        input.style.height = 'auto';
        input.style.height = Math.min(108, input.scrollHeight) + 'px';
        syncSendButtonState();
      });
      input.addEventListener('keydown', (ev) => {
        if (ev.key === 'Enter' && !ev.shiftKey && !ev.isComposing) {
          ev.preventDefault();
          if (state.running) return;
          handleSendOrStop();
        }
      });
    }
  }

  async function open() {
    api.agentPanelAction?.('open');
  }

  function minimize() {
    api.agentPanelAction?.('minimize');
  }

  function close() {
    api.agentPanelAction?.('close');
  }

  function toggle() {
    api.agentPanelAction?.('toggle');
  }

  let panelAnimCleanupTimer = null;
  function playPanelAnim(kind) {
    const host = getHost();
    if (!host) return;
    if (panelAnimCleanupTimer) {
      clearTimeout(panelAnimCleanupTimer);
      panelAnimCleanupTimer = null;
    }
    host.classList.remove('ag-anim-enter', 'ag-anim-exit');
    void host.offsetWidth;
    if (kind === 'enter') {
      host.classList.add('ag-anim-enter');
      panelAnimCleanupTimer = setTimeout(() => {
        panelAnimCleanupTimer = null;
        host.classList.remove('ag-anim-enter');
      }, 280);
    } else if (kind === 'exit') {
      host.classList.add('ag-anim-exit');
    }
  }

  // Native WebContentsView Panel Entry (runs inside src/agent-panel.html)
  async function initPanel() {
    state.enabled = true;
    state.open = true;
    buildShell();
    playPanelAnim('enter');
    let initialized = false;
    const syncOnce = async () => {
      await refreshConfig();
      await refreshSessions();
      state.open = true;
      renderBody();
      initialized = true;
      refreshModels().catch(() => {});
    };
    await syncOnce();
    if (!state.unsubEvent && typeof api?.onAgentEvent === 'function') {
      state.unsubEvent = api.onAgentEvent(handleAgentEvent);
    }
    api.onAgentPanelSync?.(async (sync) => {
      const wasOpen = state.open;
      state.open = Boolean(sync?.open);
      state.tiled = Boolean(sync?.tiled);
      if (sync?.anim) playPanelAnim(sync.anim);
      if (state.open && (!initialized || !wasOpen)) {
        await refreshConfig(true);
        await refreshSessions();
        renderBody();
        if (state.config?.autoAttachPage && !state.attachedPage && !state.messages.length) {
          handleFeedCurrentPage(true);
        }
        setTimeout(() => getHost()?.querySelector('#ag-input')?.focus(), 80);
      }
    });
    api.onAgentConfigUpdated?.(() => {
      refreshConfig().then(() => {
        if (state.open) renderBody();
        refreshModels().catch(() => {});
      });
    });
  }

  // Main Window Host Controller (runs inside src/index.html)
  function topbarSparkIcon() {
    return '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9L12 3z"/><path d="M19 16l.8 2.2L22 19l-2.2.8L19 22l-.8-2.2L16 19l2.2-.8L19 16z"/></svg>';
  }

  function init() {
    const btn = document.querySelector('#at-ai-agent');
    if (btn) {
      btn.innerHTML = topbarSparkIcon();
      btn.onclick = () => toggle();
    }
    api.onAgentHostState?.((st) => {
      state.enabled = Boolean(st?.enabled);
      state.open = Boolean(st?.open);
      document.querySelector('#at-ai-agent')?.classList.toggle('active', state.enabled);
    });
    api.onAgentOpenSettings?.(() => openAgentSettings());
    api.onAgentNotifyReply?.(() => {
      const name = state.config?.assistantName || tr('agent.title');
      if (typeof toast === 'function') toast(tr('agent.notifyReplyReady', { name }));
    });
    refreshConfig().then(() => {
      api.agentPanelAction?.('get-state');
    }).catch(() => {});
    document.addEventListener('pointerdown', (ev) => {
      if (!state.open) return;
      if (ev.target?.closest?.('#at-ai-agent')) return;
      minimize();
    }, true);
  }

  window.panvoAgentSidebar = {
    init,
    initPanel,
    open,
    minimize,
    close,
    toggle,
    isOpen: () => state.open,
    getAvoidRect: () => null,
    refreshConfig: () => {
      api.agentPanelAction?.('refresh-config');
      return refreshConfig();
    },
  };
})();

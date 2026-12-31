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
    attachedPages: [],
    attachedFiles: [],
    workspaceFolders: [],
    quotedText: '',
    running: false,
    stopping: false,
    queuedMessage: null,
    turnSeq: 0,
    turnFinalizedSeq: 0,
    activeRunId: '',
    activeDraftKey: '',
    runs: new Map(),
    liveSteps: [],
    liveStepsOpen: false,
    liveThinkOpen: undefined,
    liveTakeover: null,
    liveApproval: null,
    liveText: '',
    liveError: '',
    editingMsgIdx: -1,
    editingDraft: '',
    unreadCount: 0,
    copiedMsgIdx: -1,
    speakingMsgIdx: -1,
    voiceCall: { active: false, phase: 'idle', level: 0, muted: false },
    voiceCallSessionId: '',
    voiceCallDraftKey: '',
    callShowChat: false,
    feedbackMap: {},
    openStepsMap: {},
    openThinkMap: {},
    userScrolledUp: false,
    unsubEvent: null,
  };
  let voiceCtrl = null;
  let callStartedAt = 0;
  let callTimerId = 0;
  let lastOrbVoiceSyncAt = 0;
  let lastOrbVoiceKey = '';

  function getCurrentRunKey() {
    return state.currentSessionId || state.activeDraftKey || '';
  }

  function getRunForCurrentView() {
    const key = getCurrentRunKey();
    if (!key) return null;
    return state.runs.get(key) || null;
  }

  function anyRunActive() {
    for (const r of state.runs.values()) {
      if (r && r.running) return true;
    }
    return false;
  }

  function isVoiceCallBoundToCurrentSession() {
    if (!state.voiceCall.active) return false;
    if (state.voiceCallSessionId) return state.currentSessionId === state.voiceCallSessionId;
    if (state.voiceCallDraftKey) return !state.currentSessionId && state.activeDraftKey === state.voiceCallDraftKey;
    return false;
  }

  function isRunBoundToVoiceCall(run) {
    if (!state.voiceCall.active || !run) return false;
    if (state.voiceCallSessionId && run.sessionId === state.voiceCallSessionId) return true;
    if (state.voiceCallDraftKey && run.draftKey === state.voiceCallDraftKey) return true;
    return false;
  }

  function getVoiceCallRun() {
    if (!state.voiceCall.active) return null;
    const key = state.voiceCallSessionId || state.voiceCallDraftKey;
    return key ? (state.runs.get(key) || null) : null;
  }

  function shouldDriveVoiceTts(run) {
    if (!run) return false;
    if (state.voiceCall.active) return isRunBoundToVoiceCall(run);
    return isRunVisible(run);
  }

  function isRunVisible(run) {
    if (!run) return false;
    const key = getCurrentRunKey();
    if (!key) return false;
    if (run.sessionId && run.sessionId === key) return true;
    if (run.draftKey && run.draftKey === key) return true;
    return false;
  }

  function syncViewFromCurrentRun() {
    const run = getRunForCurrentView();
    if (run && run.running) {
      state.running = true;
      state.stopping = Boolean(run.stopping);
      state.activeRunId = run.runId || '';
      state.queuedMessage = run.queuedMessage || null;
      state.liveSteps = run.liveSteps;
      state.liveStepsOpen = Boolean(run.liveStepsOpen);
      state.liveThinkOpen = run.liveThinkOpen;
      state.liveTakeover = run.liveTakeover;
      state.liveApproval = run.liveApproval;
      state.liveText = run.liveText || '';
      state.liveError = run.liveError || '';
    } else {
      state.running = false;
      state.stopping = false;
      state.activeRunId = '';
      state.queuedMessage = null;
      state.liveSteps = [];
      state.liveStepsOpen = false;
      state.liveThinkOpen = undefined;
      state.liveTakeover = null;
      state.liveApproval = null;
      state.liveText = '';
      state.liveError = '';
    }
  }

  function migrateRunSessionId(run, realSessionId) {
    if (!run || !realSessionId) return;
    const oldKey = run.sessionId || run.draftKey;
    const wasViewingOld = Boolean(oldKey && getCurrentRunKey() === oldKey);
    if (oldKey && oldKey !== realSessionId && state.runs.get(oldKey) === run) {
      state.runs.delete(oldKey);
    }
    run.sessionId = realSessionId;
    run.draftKey = '';
    state.runs.set(realSessionId, run);
    if (state.voiceCallDraftKey && oldKey === state.voiceCallDraftKey) {
      state.voiceCallSessionId = realSessionId;
      state.voiceCallDraftKey = '';
    }
    if (wasViewingOld) {
      state.currentSessionId = realSessionId;
      state.activeDraftKey = '';
    }
  }

  function findRunByEvent(ev) {
    if (!ev) return null;
    if (ev.sessionId && state.runs.has(ev.sessionId)) {
      return state.runs.get(ev.sessionId);
    }
    if (ev.runId) {
      for (const r of state.runs.values()) {
        if (r && r.runId === ev.runId) return r;
      }
    }
    // Match a newly started draft run whose real sessionId/runId hasn't arrived yet
    if (ev.type === 'start' || (!ev.sessionId && !ev.runId)) {
      const pending = [];
      for (const r of state.runs.values()) {
        if (r && r.running && !r.runId && (r.draftKey || (ev.sessionId && r.sessionId === ev.sessionId))) {
          pending.push(r);
        }
      }
      if (pending.length === 1) return pending[0];
    }
    // For global approval events without sessionId/runId (e.g. MCP approval), prefer visible running run or unique active run
    if (ev.type === 'mcp_approval_requested' || ev.type === 'mcp_approval_resolved' || ev.type === 'exec_approval_requested' || ev.type === 'exec_approval_resolved') {
      const cur = getRunForCurrentView();
      if (cur && cur.running) return cur;
      const actives = [...state.runs.values()].filter(r => r && r.running);
      if (actives.length === 1) return actives[0];
    }
    return null;
  }

  function clearRunStopTimer(run) {
    if (run && run.stopFallbackTimer) {
      clearTimeout(run.stopFallbackTimer);
      run.stopFallbackTimer = 0;
    }
  }

  function formatCallDuration(ms) {
    const total = Math.max(0, Math.floor((Number(ms) || 0) / 1000));
    const mins = Math.floor(total / 60);
    const secs = total % 60;
    return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }

  function startCallTimer() {
    if (!callStartedAt) callStartedAt = Date.now();
    const timerEl = getHost()?.querySelector('#ag-call-timer');
    if (timerEl) timerEl.textContent = formatCallDuration(Date.now() - callStartedAt);
    if (callTimerId) return;
    callTimerId = setInterval(() => {
      if (!state.voiceCall.active) {
        stopCallTimer();
        return;
      }
      const el = getHost()?.querySelector('#ag-call-timer');
      if (el) el.textContent = formatCallDuration(Date.now() - callStartedAt);
    }, 1000);
  }

  function stopCallTimer() {
    if (callTimerId) {
      clearInterval(callTimerId);
      callTimerId = 0;
    }
    callStartedAt = 0;
    const el = getHost()?.querySelector('#ag-call-timer');
    if (el) el.textContent = '00:00';
  }

  function updateCallCaptionText(overrideText) {
    const el = getHost()?.querySelector('#ag-call-caption');
    if (!el) return;
    if (typeof overrideText === 'string' && overrideText.trim()) {
      el.textContent = overrideText.replace(/\s+/g, ' ').trim();
      return;
    }
    if (state.voiceCall.muted) {
      el.textContent = tr('agent.voiceCallMutedHint');
      return;
    }
    if (state.running && state.liveText) {
      el.textContent = state.liveText.replace(/<think>[\s\S]*?(<\/think>|$)/gi, '').replace(/\s+/g, ' ').trim();
      return;
    }
    if (state.voiceCall.phase === 'speaking') {
      const lastAst = [...state.messages].reverse().find(m => m?.role === 'assistant' && m.content);
      if (lastAst?.content) {
        el.textContent = String(lastAst.content).replace(/<think>[\s\S]*?<\/think>/gi, '').replace(/\s+/g, ' ').trim();
        return;
      }
    }
    el.textContent = tr('agent.voiceCallHintListening');
  }

  function syncOrbVoiceState(force = false) {
    const vc = state.voiceCall;
    const key = `${vc.active ? 1 : 0}|${vc.phase}|${vc.muted ? 1 : 0}`;
    const now = Date.now();
    if (!force && key === lastOrbVoiceKey && (now - lastOrbVoiceSyncAt) < 65) return;
    lastOrbVoiceKey = key;
    lastOrbVoiceSyncAt = now;
    api.agentSyncOrb?.({
      unreadCount: state.unreadCount,
      busy: anyRunActive(),
      voiceCall: {
        active: Boolean(vc.active),
        phase: vc.phase || 'idle',
        level: Math.max(0, Math.min(1, Number(vc.level) || 0)),
        muted: Boolean(vc.muted),
      },
    });
  }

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

  function attachImeTracker(el) {
    let composing = false;
    let lastCompEnd = 0;
    if (el) {
      el.addEventListener('compositionstart', () => { composing = true; });
      el.addEventListener('compositionend', () => { composing = false; lastCompEnd = Date.now(); });
    }
    return (ev) => Boolean(ev?.isComposing || ev?.keyCode === 229 || composing || (Date.now() - lastCompEnd < 50));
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
    syncOrbVoiceState(true);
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

  function applyWindowBounds() {
    const host = getHost();
    if (!host) return;
    host.classList.toggle('tiled', state.tiled && !state.compact);
    host.classList.toggle('compact', state.compact);
    host.classList.toggle('running', state.running);
    renderDesktopPill();
  }

  function wireDragAndResize(host) {
    const dragTargets = [
      host?.querySelector('.ag-head'),
      host?.querySelector('.ag-muse-hero-strip'),
      host?.querySelector('.ag-sessions-hd'),
    ].filter(Boolean);
    if (dragTargets.length && host.dataset.dragWired !== '1') {
      host.dataset.dragWired = '1';
      let dragging = false;
      const INTERACTIVE_SEL = 'button, select, input, textarea, option, a, .ag-light, .ag-circle-btn, .ag-icon-btn, .ag-sel-close';
      const onDragPointerDown = (ev) => {
        if (ev.button !== 0) return;
        if (ev.target?.closest?.(INTERACTIVE_SEL)) return;
        dragging = true;
        host.classList.add('dragging');
        api.agentPanelAction?.('drag-start');
      };
      const onDragDblClick = (ev) => {
        if (ev.target?.closest?.(INTERACTIVE_SEL)) return;
        api.agentPanelAction?.('tile');
      };
      for (const el of dragTargets) {
        el.addEventListener('pointerdown', onDragPointerDown);
        el.addEventListener('dblclick', onDragDblClick);
      }
      const heroStrip = host.querySelector('.ag-muse-hero-strip');
      heroStrip?.addEventListener('wheel', (ev) => {
        const msgBox = host.querySelector('.ag-messages');
        if (msgBox && ev.deltaY) msgBox.scrollTop += ev.deltaY;
      }, { passive: true });
      const endDrag = () => {
        if (!dragging) return;
        dragging = false;
        host.classList.remove('dragging');
        api.agentPanelAction?.('drag-end');
      };
      const cancelDrag = (ev) => {
        if (!dragging || ev.key !== 'Escape') return;
        ev.preventDefault();
        ev.stopPropagation();
        dragging = false;
        host.classList.remove('dragging');
        api.agentPanelAction?.('drag-cancel');
      };
      window.addEventListener('pointerup', endDrag);
      window.addEventListener('pointercancel', endDrag);
      window.addEventListener('blur', endDrag);
      window.addEventListener('keydown', cancelDrag, true);
    }

    host.querySelectorAll('.ag-rsz[data-ag-rsz]').forEach((rszHandle) => {
      if (rszHandle.dataset.rszWired === '1') return;
      rszHandle.dataset.rszWired = '1';
      const dir = rszHandle.dataset.agRsz || '';
      let resizing = false;
      rszHandle.addEventListener('dblclick', (ev) => {
        if (state.compact) return;
        ev.preventDefault();
        ev.stopPropagation();
        api.agentPanelAction?.('resize-reset');
      });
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
      const cancelRsz = (ev) => {
        if (!resizing || ev.key !== 'Escape') return;
        ev.preventDefault();
        ev.stopPropagation();
        resizing = false;
        host.classList.remove('dragging');
        api.agentPanelAction?.('resize-cancel');
      };
      window.addEventListener('pointerup', endRsz);
      window.addEventListener('pointercancel', endRsz);
      window.addEventListener('blur', endRsz);
      window.addEventListener('keydown', cancelRsz, true);
    });
  }

  function formatPdcaChannelLabel(ch) {
    if (ch === 'playbook') return tr('agent.pdcaChannelPlaybook');
    if (ch === 'mcp') return tr('agent.pdcaChannelMcp');
    if (ch === 'cli') return tr('agent.pdcaChannelCli');
    return tr('agent.pdcaChannelWeb');
  }

  function renderPdcaStrip(run) {
    const host = getHost();
    const el = host?.querySelector('#ag-pdca-strip');
    if (!el) return;
    const route = run?.pdcaRoute || run?.pdcaSummary?.route || null;
    if (!route) {
      el.style.display = 'none';
      el.innerHTML = '';
      return;
    }
    const chLabel = formatPdcaChannelLabel(route.channel);
    if (run?.pdcaSummary) {
      const outcome = run.pdcaSummary.checkOutcome;
      const statusTxt = outcome === 'failed'
        ? tr('agent.pdcaFailed')
        : (outcome === 'warning' ? tr('agent.pdcaWarning') : tr('agent.pdcaVerified'));
      el.style.display = 'flex';
      el.innerHTML = `<span style="opacity:.85">${escHtml(tr('agent.pdcaSummaryLine', {
        channel: chLabel,
        ms: Math.max(1, Math.round(run.pdcaSummary.durationMs || 0)),
        status: statusTxt,
      }))}</span>`;
      return;
    }
    if (route.silent && route.authState === 'ready' && route.estimatedCost === 'free') {
      el.style.display = 'none';
      el.innerHTML = '';
      return;
    }
    const stage = run?.pdcaStage || 'plan';
    const order = ['plan', 'do', 'check', 'action'];
    const curIdx = order.indexOf(stage);
    const labels = [tr('agent.pdcaPlan'), tr('agent.pdcaDo'), tr('agent.pdcaCheck'), tr('agent.pdcaAction')];
    const pills = order.map((k, idx) => {
      const active = idx === curIdx;
      const done = idx < curIdx;
      const style = active
        ? 'font-weight:600;color:var(--accent,#6366f1);'
        : (done ? 'opacity:.9;' : 'opacity:.45;');
      return `<span style="${style}">${escHtml(labels[idx])}</span>`;
    }).join('<span style="opacity:.35">→</span>');
    let noticeHtml = '';
    if (route.estimatedCost === 'paid' || route.authState === 'paid_required') {
      noticeHtml = `<span style="color:#d97706">· ${escHtml(tr('agent.pdcaPaidNotice'))}</span>`;
    } else if (route.authState === 'missing_auth') {
      noticeHtml = `<span style="color:#d97706">· ${escHtml(tr('agent.pdcaAuthNotice'))}</span>`;
    }
    el.style.display = 'flex';
    el.innerHTML = `<span>${escHtml(chLabel)}</span><span style="opacity:.35">·</span>${pills}${noticeHtml}`;
  }

  function renderHeaderAndStatus() {
    const host = getHost();
    if (!host) return;
    const cfg = state.config || {};
    const name = cfg.assistantName || tr('agent.title');
    const avKind = cfg.assistantAvatar || 'robot';
    const isCustomImg = typeof avKind === 'string' && avKind.startsWith('data:image/');

    const nameTxt = host.querySelector('.ag-muse-name-txt');
    if (nameTxt) nameTxt.textContent = name;

    const namePill = host.querySelector('.ag-muse-name-pill');
    const statusDot = host.querySelector('.ag-muse-dot');
    const showStatus = state.running || isKeyMissing();
    if (statusDot) {
      statusDot.classList.toggle('is-hidden', !showStatus);
      statusDot.classList.toggle('busy', state.running);
      statusDot.classList.toggle('warn', !state.running && isKeyMissing());
      statusDot.classList.toggle('ready', !state.running && !isKeyMissing());
    }
    if (namePill) {
      if (state.running) {
        namePill.title = tr('agent.museStatusRunning', { name });
      } else if (isKeyMissing()) {
        namePill.title = tr('agent.configUnconfigured');
      } else {
        namePill.title = name;
      }
    }

    const heroAv = host.querySelector('#ag-muse-avatar');
    const heroStrip = host.querySelector('.ag-muse-hero-strip');
    const nextAvKey = `${avKind}|${cfg.assistantAvatarPoster || ''}`;
    if (heroAv) {
      if (heroAv.dataset.avKey !== nextAvKey) {
        heroAv.dataset.avKey = nextAvKey;
        heroAv.innerHTML = ui().renderConfiguredAvatar(avKind, { poster: cfg.assistantAvatarPoster });
      }
    }
    const callAv = host.querySelector('#ag-call-av');
    if (callAv && callAv.dataset.avKey !== nextAvKey) {
      callAv.dataset.avKey = nextAvKey;
      callAv.innerHTML = ui().renderConfiguredAvatar(avKind, { poster: cfg.assistantAvatarPoster });
    }
    const callName = host.querySelector('#ag-call-name');
    if (callName) callName.textContent = name;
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
  let programmaticScrollUntil = 0;
  let userScrollLockUntil = 0;
  let lastScrollTop = 0;
  let stopFallbackTimer = 0;
  let copiedResetTimer = 0;
  const inMemoryTurnAttachments = new Map(); // `${sessionId || '_draft'}:${userTurnOrdinal}` -> { pages, files }

  function countUserMessagesBefore(list, upToIdx) {
    let n = 0;
    for (let i = 0; i < upToIdx && i < list.length; i++) {
      if (list[i]?.role === 'user') n += 1;
    }
    return n;
  }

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
    programmaticScrollUntil = performance.now() + 90;
    msgBox.scrollTop = msgBox.scrollHeight;
    lastScrollTop = msgBox.scrollTop;
    cancelAutoScroll();
    autoScrollRaf = requestAnimationFrame(() => {
      autoScrollRaf = 0;
      if (!state.userScrolledUp && Date.now() >= userScrollLockUntil) {
        programmaticScrollUntil = performance.now() + 90;
        msgBox.scrollTop = msgBox.scrollHeight;
        lastScrollTop = msgBox.scrollTop;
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

  function patchStreamingBodyInPlace(bodySlot, liveBubbleHtml) {
    if (!bodySlot) return;
    if (!liveBubbleHtml) {
      if (bodySlot.innerHTML) bodySlot.innerHTML = '';
      return;
    }
    const tpl = document.createElement('template');
    tpl.innerHTML = liveBubbleHtml;
    const nextBubble = tpl.content.querySelector('.ag-bubble');
    const curBubble = bodySlot.querySelector('.ag-bubble');
    if (curBubble && nextBubble) {
      if (curBubble.className !== nextBubble.className) {
        curBubble.className = nextBubble.className;
      }
      const nextChildren = Array.from(nextBubble.children);
      if (nextChildren.length > 0) {
        while (curBubble.children.length > nextChildren.length) {
          curBubble.lastElementChild?.remove();
        }
        for (let i = 0; i < nextChildren.length; i++) {
          const nextChild = nextChildren[i];
          const curChild = curBubble.children[i];
          if (!curChild) {
            if (!nextChild.classList.contains('ag-typing')) {
              nextChild.classList.add('ag-stream-in');
            }
            curBubble.appendChild(nextChild);
          } else if (curChild.tagName !== nextChild.tagName) {
            if (!nextChild.classList.contains('ag-typing')) {
              nextChild.classList.add('ag-stream-in');
            }
            curBubble.replaceChild(nextChild, curChild);
          } else {
            const hadStreamIn = curChild.classList.contains('ag-stream-in');
            const nextCls = nextChild.className;
            const targetCls = hadStreamIn ? (nextCls ? `${nextCls} ag-stream-in` : 'ag-stream-in') : nextCls;
            if (curChild.className !== targetCls) curChild.className = targetCls;
            if (curChild.innerHTML !== nextChild.innerHTML) curChild.innerHTML = nextChild.innerHTML;
          }
        }
      } else if (curBubble.innerHTML !== nextBubble.innerHTML) {
        curBubble.innerHTML = nextBubble.innerHTML;
      }
      return;
    }
    bodySlot.innerHTML = liveBubbleHtml;
    const mounted = bodySlot.querySelector('.ag-bubble');
    if (mounted) {
      Array.from(mounted.children).forEach((ch) => {
        if (!ch.classList.contains('ag-typing')) ch.classList.add('ag-stream-in');
      });
    }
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
    const takeoverSlot = liveEl.querySelector('.ag-live-takeover-slot');
    const approvalSlot = liveEl.querySelector('.ag-live-approval-slot');
    const thinkSlot = liveEl.querySelector('.ag-live-think-slot');
    const bodySlot = liveEl.querySelector('.ag-live-body-slot');
    if (chainSlot && thinkSlot && bodySlot && typeof ui().renderStreamingParts === 'function') {
      const parts = ui().renderStreamingParts(state, tr, escHtml);
      if (stepsChanged) {
        patchThoughtChainInPlace(chainSlot, parts.chainHtml);
        if (takeoverSlot && takeoverSlot.innerHTML !== (parts.takeoverHtml || '')) {
          takeoverSlot.innerHTML = parts.takeoverHtml || '';
        }
        if (approvalSlot && approvalSlot.innerHTML !== (parts.approvalHtml || '')) {
          approvalSlot.innerHTML = parts.approvalHtml || '';
        }
      }
      if (textChanged) {
        patchThinkSlotInPlace(thinkSlot, parts.thinkHtml);
        patchStreamingBodyInPlace(bodySlot, parts.liveBubble);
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
      programmaticScrollUntil = performance.now() + 90;
      msgBox.scrollTop = Math.min(prevScrollTop, maxTop);
      lastScrollTop = msgBox.scrollTop;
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

  function composerHasDraft() {
    const host = getHost();
    const input = host?.querySelector('#ag-input');
    const hasText = Boolean(String(input?.value || '').trim());
    const hasAttachment = Boolean(state.attachedPages.length || state.attachedPage || state.attachedFiles.length || state.quotedText);
    return hasText || hasAttachment;
  }

  function syncSendButtonState() {
    const host = getHost();
    const sendBtn = host?.querySelector('#ag-send-btn');
    if (!sendBtn) return;
    const hasDraft = composerHasDraft();
    if (state.running) {
      sendBtn.disabled = false;
      if (hasDraft) {
        sendBtn.classList.remove('stop');
        sendBtn.title = tr('agent.queuedBadge');
        sendBtn.innerHTML = ui().uiIcon('send');
      } else {
        sendBtn.classList.add('stop');
        sendBtn.title = tr('agent.stop');
        sendBtn.innerHTML = ui().uiIcon('stop');
      }
      return;
    }
    sendBtn.classList.remove('stop');
    sendBtn.title = tr('agent.send');
    sendBtn.innerHTML = ui().uiIcon('send');
    sendBtn.disabled = !hasDraft;
  }

  function syncAttachedPages(pages) {
    state.attachedPages = Array.isArray(pages) ? pages.slice(0, 6) : [];
    state.attachedPage = state.attachedPages[0] || null;
  }

  function syncWorkspaceFolders(folders, persist = true) {
    const next = Array.isArray(folders)
      ? [...new Set(folders.map(x => String(x || '').trim()).filter(Boolean))]
      : [];
    state.workspaceFolders = next;
    if (persist && state.currentSessionId) {
      api.agentSetSessionFolders?.({
        sessionId: state.currentSessionId,
        folders: next,
      }).catch(() => null);
    }
  }

  function renderSenderArea() {
    const host = getHost();
    if (!host) return;
    const attHead = host.querySelector('.ag-sender-header');
    if (attHead) {
      const pages = state.attachedPages.length ? state.attachedPages : (state.attachedPage ? [state.attachedPage] : []);
      const html = ui().renderAttachmentsList(pages, state.attachedFiles, tr, escHtml, state.quotedText);
      if (html) {
        attHead.classList.add('show');
        attHead.innerHTML = html;
        attHead.querySelector('#ag-rm-quote')?.addEventListener('click', () => {
          state.quotedText = '';
          renderSenderArea();
        });
        attHead.querySelectorAll('[data-ag-rm-page]').forEach(btn => {
          btn.addEventListener('click', () => {
            const idx = Number(btn.dataset.agRmPage);
            const next = pages.filter((_, i) => i !== idx);
            syncAttachedPages(next);
            renderSenderArea();
          });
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

    const qBar = host.querySelector('#ag-queued-bar');
    if (qBar) {
      const q = state.queuedMessage;
      if (q && (q.text || (q.pages && q.pages.length) || (q.files && q.files.length))) {
        qBar.classList.add('show');
        const preview = q.text || tr('agent.analyzeAttachmentPrompt');
        qBar.innerHTML = `<div class="ag-queued-card" id="ag-queued-card" role="button" tabindex="0" title="${escHtml(tr('agent.queuedHint'))}"><span class="ag-queued-dot" aria-hidden="true"></span><div class="ag-queued-main"><div class="ag-queued-top"><span class="ag-queued-badge">${escHtml(tr('agent.queuedBadge'))}</span><span class="ag-queued-hint">${escHtml(tr('agent.queuedHint'))}</span></div><div class="ag-queued-txt">${escHtml(preview)}</div></div><button type="button" class="ag-queued-cancel" id="ag-queued-rm" title="${escHtml(tr('agent.queuedCancel'))}">${ui().uiIcon('close')}</button></div>`;
        qBar.querySelector('#ag-queued-rm')?.addEventListener('click', (e) => {
          e.stopPropagation();
          const curRun = getRunForCurrentView();
          if (curRun) curRun.queuedMessage = null;
          state.queuedMessage = null;
          renderSenderArea();
        });
        qBar.querySelector('#ag-queued-card')?.addEventListener('click', () => interruptAndSendQueued());
      } else {
        qBar.classList.remove('show');
        qBar.innerHTML = '';
      }
    }

    const feedBtn = host.querySelector('#ag-feed-btn');
    if (feedBtn) feedBtn.classList.toggle('active', state.attachedPages.length > 0 || Boolean(state.attachedPage));

    const folderBtn = host.querySelector('#ag-folder-btn');
    if (folderBtn) {
      const folders = Array.isArray(state.workspaceFolders) ? state.workspaceFolders : [];
      folderBtn.classList.toggle('active', folders.length > 0);
      const lbl = folderBtn.querySelector('.ag-folder-btn-lbl');
      const lblTxt = lbl?.querySelector('.ag-folder-btn-lbl-txt');
      if (lbl && lblTxt) {
        const base = (p) => window.PanvoAgentInputs?.folderBasenameFromPath?.(p) || p;
        if (!folders.length) lblTxt.textContent = tr('agent.folderBtn');
        else if (folders.length === 1) lblTxt.textContent = base(folders[0]);
        else lblTxt.textContent = `${base(folders[0])} +${folders.length - 1}`;
        requestAnimationFrame(syncFolderLabelOverflow);
      }
      folderBtn.title = folders.length
        ? `${tr('agent.folderCountTitle', { count: folders.length })}\n${folders.join('\n')}`
        : tr('agent.folderBtnTitle');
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
      const next = state.attachedPages.filter(p => p.url !== page.url && (page.winId == null || p.winId !== page.winId));
      next.unshift(page);
      syncAttachedPages(next);
      renderSenderArea();
    } else if (!silent && typeof toast === 'function') {
      toast(res?.error || tr('agent.feedPageEmpty'));
    }
  }

  function addAttachedFiles(items) {
    if (!Array.isArray(items) || !items.length) return;
    for (const item of items) {
      if (state.attachedFiles.length >= 6) break;
      if (item && item.name) state.attachedFiles.push(item);
    }
    renderSenderArea();
  }

  async function handleFilesSelected(fileList) {
    const notifyUnsupported = (f) => {
      if (typeof toast === 'function') {
        toast(tr('agent.unsupportedBinaryFile', { name: f?.name || 'file' }));
      }
    };
    if (window.PanvoAgentInputs?.readFilesAsAttachments) {
      const added = await window.PanvoAgentInputs.readFilesAsAttachments(fileList, state.attachedFiles.length, {
        onUnsupportedFile: notifyUnsupported,
      });
      addAttachedFiles(added);
      return;
    }
    const files = Array.from(fileList || []).slice(0, 6);
    for (const file of files) {
      if (state.attachedFiles.length >= 6) break;
      const isImg = /^image\//i.test(file.type || '');
      if (!isImg && window.PanvoAgentInputs?.isBinaryAttachmentFile?.(file)) {
        notifyUnsupported(file);
        continue;
      }
      const reader = new FileReader();
      reader.onload = () => {
        addAttachedFiles([isImg
          ? { name: file.name, kind: 'image', size: file.size || 0, dataUrl: String(reader.result || '') }
          : { name: file.name, kind: 'file', size: file.size || 0, text: String(reader.result || '').slice(0, 8000) }]);
      };
      if (isImg) reader.readAsDataURL(file); else reader.readAsText(file);
    }
  }

  async function handleExportMarkdown() {
    if (!state.messages.length) {
      if (typeof toast === 'function') toast(tr('agent.exportMdEmpty'));
      return;
    }
    const curSess = state.sessions.find(s => s.id === state.currentSessionId);
    const title = curSess?.title || state.config?.assistantName || tr('agent.title');
    const markdown = window.PanvoAgentInputs?.buildConversationMarkdown({
      title,
      messages: state.messages,
      model: state.config?.model || '',
      assistantName: state.config?.assistantName || tr('agent.title'),
    });
    if (!markdown) return;
    const res = await api.agentExportMarkdown?.({ title, markdown }).catch(err => ({ ok: false, error: err?.message }));
    if (res?.ok && typeof toast === 'function') {
      toast(tr('agent.exportMdSuccess'));
    } else if (res && !res.canceled && typeof toast === 'function') {
      toast(res.error || tr('agent.exportMdFailed'));
    }
  }

  function clearStopFallbackTimer() {
    if (stopFallbackTimer) {
      clearTimeout(stopFallbackTimer);
      stopFallbackTimer = 0;
    }
  }

  function forceFinalizeStoppedTurn(target) {
    const run = (target && typeof target === 'object')
      ? target
      : [...state.runs.values()].find(r => r && r.turnSeq === target) || getRunForCurrentView();
    clearStopFallbackTimer();
    clearRunStopTimer(run);
    if (!run || !run.running) {
      if (!state.running) return;
      state.running = false;
      state.stopping = false;
      state.activeRunId = '';
      renderBody();
      return;
    }
    const visible = isRunVisible(run);
    if (visible) clearStreamingSchedulers();
    run.running = false;
    run.stopping = false;
    run.liveTakeover = null;
    run.liveApproval = null;
    const key = run.sessionId || run.draftKey;
    if (key && state.runs.get(key) === run) state.runs.delete(key);
    if (visible && !run.turnFinalized) {
      run.turnFinalized = true;
      state.turnFinalizedSeq = run.turnSeq;
      const nextIdx = state.messages.length;
      state.messages.push({
        role: 'assistant',
        content: run.liveText || '',
        steps: run.liveSteps.map(s => ({ ...s, running: false })),
        stopped: true,
        ts: Date.now(),
      });
      if (run.liveStepsOpen) state.openStepsMap[nextIdx] = true;
      if (run.liveThinkOpen) state.openThinkMap[nextIdx] = true;
    }
    if (visible) {
      syncViewFromCurrentRun();
      renderBody();
    } else {
      renderDesktopPill();
    }
  }

  function formatPromptWithQuote(text, quotedText) {
    const q = String(quotedText || '').trim();
    const t = String(text || '').trim();
    if (q && t) return `> “${q}”\n\n${t}`;
    if (q) return `> “${q}”`;
    return t;
  }

  function queueCurrentComposer() {
    const host = getHost();
    const input = host?.querySelector('#ag-input');
    const text = formatPromptWithQuote(input?.value || '', state.quotedText);
    const curPages = state.attachedPages.length ? state.attachedPages : (state.attachedPage ? [state.attachedPage] : []);
    const curFiles = state.attachedFiles;
    if (!text && !curPages.length && !curFiles.length) return false;
    const queuedPayload = {
      text,
      pages: curPages.map(p => ({ ...p })),
      files: curFiles.map(f => ({ ...f })),
    };
    const curRun = getRunForCurrentView();
    if (curRun) curRun.queuedMessage = queuedPayload;
    state.queuedMessage = queuedPayload;
    syncAttachedPages([]);
    state.attachedFiles = [];
    state.quotedText = '';
    if (input) {
      input.value = '';
      input.style.height = 'auto';
    }
    renderSenderArea();
    return true;
  }

  function interruptAndSendQueued() {
    const curRun = getRunForCurrentView();
    const q = curRun?.queuedMessage || state.queuedMessage;
    if (!q) return;
    if (curRun) curRun.queuedMessage = null;
    state.queuedMessage = null;
    renderSenderArea();
    if (curRun && curRun.running) {
      api.agentStop?.(curRun.runId || '').catch(() => null);
      forceFinalizeStoppedTurn(curRun);
      setTimeout(() => {
        if (!getRunForCurrentView()?.running) handleSendOrStop({ directPayload: q });
      }, 60);
      return;
    }
    handleSendOrStop({ directPayload: q });
  }

  async function handleSendOrStop(opts = {}) {
    const direct = opts?.directPayload || null;
    const curRun = getRunForCurrentView();
    const curRunning = Boolean(curRun && curRun.running);
    const targetSessionOverride = opts?.sessionId ? String(opts.sessionId) : '';
    if (curRunning && !targetSessionOverride) {
      if (direct) {
        curRun.queuedMessage = direct;
        state.queuedMessage = direct;
        renderSenderArea();
        return;
      }
      if (!opts?.forceStop && composerHasDraft()) {
        queueCurrentComposer();
        return;
      }
      api.agentStop?.(curRun.runId || '').catch(() => null);
      if (!curRun.stopping) {
        curRun.stopping = true;
        state.stopping = true;
        renderHeaderAndStatus();
        renderSenderArea();
        clearRunStopTimer(curRun);
        curRun.stopFallbackTimer = setTimeout(() => forceFinalizeStoppedTurn(curRun), 650);
      }
      return;
    }
    const host = getHost();
    const input = host?.querySelector('#ag-input');
    const isEditResend = Number.isInteger(opts?.editFromIndex) && opts.editFromIndex >= 0 && opts.editFromIndex < state.messages.length;
    const rawText = direct ? String(direct.text || '').trim() : (isEditResend ? String(opts.overrideText || '').trim() : String(input?.value || '').trim());
    const activeQuote = (direct || isEditResend) ? '' : state.quotedText;
    const text = formatPromptWithQuote(rawText, activeQuote);
    const curPages = direct ? (Array.isArray(direct.pages) ? direct.pages : []) : (state.attachedPages.length ? state.attachedPages : (state.attachedPage ? [state.attachedPage] : []));
    const curFiles = direct ? (Array.isArray(direct.files) ? direct.files : []) : state.attachedFiles;
    if (!text && !curFiles.length && !curPages.length) return;
    if (isKeyMissing()) {
      close();
      openAgentSettings();
      return;
    }
    const promptText = text || tr('agent.analyzeAttachmentPrompt');
    state.userScrolledUp = false;
    userScrollLockUntil = 0;
    state.editingMsgIdx = -1;
    state.editingDraft = '';
    if (state.compact) {
      state.compact = false;
      applyWindowBounds();
    }
    let pages = [];
    let files = [];
    const userOrdinal = isEditResend
      ? countUserMessagesBefore(state.messages, opts.editFromIndex)
      : countUserMessagesBefore(state.messages, state.messages.length);
    if (isEditResend) {
      const origMsg = state.messages[opts.editFromIndex];
      const cached = inMemoryTurnAttachments.get(`${state.currentSessionId || '_draft'}:${userOrdinal}`);
      if (cached) {
        pages = Array.isArray(cached.pages) ? cached.pages.map(p => ({ ...p })) : [];
        files = Array.isArray(cached.files) ? cached.files.map(f => ({ ...f })) : [];
      } else if (origMsg) {
        const origPages = Array.isArray(origMsg.attachedPages) && origMsg.attachedPages.length
          ? origMsg.attachedPages
          : (origMsg.attachedPage ? [origMsg.attachedPage] : []);
        pages = origPages.map(p => ({ ...p }));
        files = Array.isArray(origMsg.attachedFiles) ? origMsg.attachedFiles.map(f => ({ ...f })) : [];
      }
      state.messages = state.messages.slice(0, opts.editFromIndex);
    } else if (direct) {
      pages = curPages.map(p => ({ ...p }));
      files = curFiles.map(f => ({ ...f }));
    } else {
      pages = curPages.map(p => ({ ...p }));
      files = curFiles.map(f => ({ ...f }));
      syncAttachedPages([]);
      state.attachedFiles = [];
      state.quotedText = '';
      if (input) {
        input.value = '';
        input.style.height = 'auto';
      }
    }

    if (pages.length || files.length) {
      inMemoryTurnAttachments.set(`${state.currentSessionId || '_draft'}:${userOrdinal}`, {
        pages: pages.map(p => ({ ...p })),
        files: files.map(f => ({ ...f })),
      });
    }

    state.messages.push({
      role: 'user',
      content: promptText,
      attachedPage: pages[0] ? { winId: pages[0].winId ?? null, title: pages[0].title, url: pages[0].url, favicon: pages[0].favicon || '', text: pages[0].text || '' } : null,
      attachedPages: pages.map(p => ({ winId: p.winId ?? null, title: p.title, url: p.url, favicon: p.favicon || '', text: p.text || '' })),
      attachedFiles: files.map(f => ({
        name: f.name,
        kind: f.kind,
        size: f.size,
        ...(f.text ? { text: f.text } : {}),
        ...(f.dataUrl ? { dataUrl: f.dataUrl } : {}),
        ...(f.thumbUrl ? { thumbUrl: f.thumbUrl } : {}),
      })),
      ts: Date.now(),
    });
    const myTurn = ++state.turnSeq;
    const reqSessionId = targetSessionOverride || state.currentSessionId || '';
    const reuseCallDraft = Boolean(opts?.fromVoiceCall && !reqSessionId && state.voiceCallDraftKey);
    const draftKey = reqSessionId ? '' : (reuseCallDraft ? state.voiceCallDraftKey : `_pending_${myTurn}`);
    if (draftKey && (!opts?.fromVoiceCall || isVoiceCallBoundToCurrentSession())) state.activeDraftKey = draftKey;
    const isCallTurn = Boolean(state.voiceCall.active && (opts?.fromVoiceCall || isVoiceCallBoundToCurrentSession()));
    const myRun = {
      runId: '',
      sessionId: reqSessionId,
      draftKey,
      turnSeq: myTurn,
      turnFinalized: false,
      running: true,
      stopping: false,
      queuedMessage: null,
      liveSteps: [],
      liveStepsOpen: false,
      liveThinkOpen: undefined,
      liveTakeover: null,
      liveApproval: null,
      liveText: '',
      liveError: '',
      stopFallbackTimer: 0,
    };
    state.runs.set(reqSessionId || draftKey, myRun);
    if (isRunVisible(myRun)) {
      syncViewFromCurrentRun();
      renderHeaderAndStatus();
      renderMessagesArea();
      renderSenderArea();
    } else {
      renderDesktopPill();
    }

    const res = await api.agentSendMessage?.({
      sessionId: reqSessionId || undefined,
      editFromIndex: isEditResend ? opts.editFromIndex : undefined,
      text: promptText,
      attachedPage: pages[0] || null,
      attachedPages: pages,
      attachedFiles: files,
      workspaceFolders: state.workspaceFolders,
      voiceCallActive: isCallTurn,
    }).catch(err => ({ ok: false, error: err?.message || 'Unknown error' }));

    clearRunStopTimer(myRun);
    if (res?.sessionId) {
      migrateRunSessionId(myRun, res.sessionId);
      if (pages.length || files.length) {
        inMemoryTurnAttachments.set(`${res.sessionId}:${userOrdinal}`, {
          pages: pages.map(p => ({ ...p })),
          files: files.map(f => ({ ...f })),
        });
      }
    }
    const stillVisible = isRunVisible(myRun);
    const alreadyFinalized = myRun.turnFinalized;
    myRun.running = false;
    myRun.stopping = false;
    const runKeyAfter = myRun.sessionId || myRun.draftKey;
    if (runKeyAfter && state.runs.get(runKeyAfter) === myRun) state.runs.delete(runKeyAfter);

    if (stillVisible) {
      syncViewFromCurrentRun();
      if (res?.sessionId) {
        const sRes = await api.agentGetSession?.(res.sessionId).catch(() => null);
        if (sRes?.ok && sRes.session && Array.isArray(sRes.session.messages)) {
          state.messages = sRes.session.messages;
        } else if (!alreadyFinalized) {
          myRun.turnFinalized = true;
          state.turnFinalizedSeq = myTurn;
          state.messages.push({
            role: 'assistant',
            content: res.content || myRun.liveText || '',
            steps: res.steps || myRun.liveSteps,
            error: res.ok ? '' : (res.error || ''),
            stopped: Boolean(res.stopped),
            ts: Date.now(),
          });
        }
      } else if (!alreadyFinalized) {
        myRun.turnFinalized = true;
        state.turnFinalizedSeq = myTurn;
        state.messages.push({
          role: 'assistant',
          content: myRun.liveText || '',
          steps: myRun.liveSteps,
          error: res?.error || 'Request failed',
          ts: Date.now(),
        });
      }
      const lastIdx = state.messages.length - 1;
      if (lastIdx >= 0 && state.messages[lastIdx]?.role === 'assistant') {
        if (myRun.liveStepsOpen) state.openStepsMap[lastIdx] = true;
        if (myRun.liveThinkOpen) state.openThinkMap[lastIdx] = true;
        if (shouldDriveVoiceTts(myRun)) {
          voiceCtrl?.finishStreamingSpeech?.(state.messages[lastIdx]?.content || '');
        }
      } else if (shouldDriveVoiceTts(myRun)) {
        voiceCtrl?.finishStreamingSpeech?.('');
      }
      await refreshSessions();
      renderBody();
    } else {
      if (shouldDriveVoiceTts(myRun)) {
        voiceCtrl?.finishStreamingSpeech?.(res?.content || myRun.liveText || '');
      }
      await refreshSessions();
      renderConversationsDrawer();
      renderDesktopPill();
      if (!alreadyFinalized && res?.ok && !res?.stopped && voiceCtrl?.getState?.()?.mode !== 'call') {
        const name = state.config?.assistantName || tr('agent.title');
        if (typeof toast === 'function') toast(tr('agent.notifyReplyReady', { name }));
      }
    }
    if (myRun.queuedMessage) {
      const nextQ = myRun.queuedMessage;
      myRun.queuedMessage = null;
      const nextSid = myRun.sessionId || res?.sessionId || '';
      if (stillVisible) {
        state.queuedMessage = null;
        renderSenderArea();
        setTimeout(() => {
          if (!getRunForCurrentView()?.running) handleSendOrStop({ directPayload: nextQ, sessionId: nextSid });
        }, 80);
      }
    }
  }

  function handleAgentEvent(ev) {
    if (!ev || !ev.type) return;
    if (ev.type === 'manual_takeover_completed') {
      const note = String(ev.note || '').trim();
      const label = ev.title || ev.url || (ev.winId != null ? `#${ev.winId}` : '');
      const prompt = note
        ? tr('agent.manualTakeoverWithNotePrompt', { title: label, note })
        : tr('agent.manualTakeoverResumePrompt', { title: label });
      const payload = { text: prompt, pages: [], files: [] };
      const curRun = getRunForCurrentView();
      if (curRun && curRun.running) {
        curRun.queuedMessage = payload;
        state.queuedMessage = payload;
        renderSenderArea();
      } else {
        handleSendOrStop({ directPayload: payload });
      }
      return;
    }
    const run = findRunByEvent(ev);
    if (ev.type === 'pdca_route') {
      if (run) {
        run.pdcaRoute = ev.route || null;
        run.pdcaStage = 'plan';
        run.pdcaSummary = null;
        if (isRunVisible(run)) renderPdcaStrip(run);
      }
      return;
    }
    if (ev.type === 'pdca_summary') {
      if (run) {
        run.pdcaSummary = {
          route: ev.route || run.pdcaRoute || null,
          checkOutcome: ev.checkOutcome || 'verified',
          durationMs: Number(ev.durationMs) || 0,
          toolCallCount: Number(ev.toolCallCount) || 0,
        };
        run.pdcaStage = 'action';
        if (isRunVisible(run)) renderPdcaStrip(run);
      }
      return;
    }
    if (ev.type === 'start') {
      if (!run) return;
      if (ev.runId) run.runId = ev.runId;
      if (ev.sessionId) migrateRunSessionId(run, ev.sessionId);
      if (ev.route) {
        run.pdcaRoute = ev.route;
        run.pdcaStage = 'plan';
        run.pdcaSummary = null;
      }
      if (!run.stopping) {
        run.running = true;
        if (shouldDriveVoiceTts(run)) {
          voiceCtrl?.beginStreamingSpeech?.();
        }
        if (isRunVisible(run)) {
          syncViewFromCurrentRun();
          renderHeaderAndStatus();
          renderMessagesArea();
          renderSenderArea();
        } else {
          renderDesktopPill();
        }
      }
    } else if (ev.type === 'delta') {
      if (!run || !run.running || run.stopping) return;
      run.liveText += String(ev.text || '');
      if (shouldDriveVoiceTts(run)) {
        voiceCtrl?.feedStreamingSpeech?.(run.liveText);
      }
      if (isRunBoundToVoiceCall(run)) {
        updateCallCaptionText(run.liveText);
      }
      if (isRunVisible(run)) {
        state.liveText = run.liveText;
        scheduleStreamingUpdate();
      }
    } else if (ev.type === 'delta_set') {
      if (!run || !run.running || run.stopping) return;
      run.liveText = String(ev.text || '');
      run.liveThinkOpen = undefined;
      if (shouldDriveVoiceTts(run)) {
        voiceCtrl?.syncStreamingSpeechCursor?.(run.liveText);
      }
      if (isRunBoundToVoiceCall(run)) {
        updateCallCaptionText(run.liveText);
      }
      if (isRunVisible(run)) {
        state.liveText = run.liveText;
        state.liveThinkOpen = undefined;
        updateStreamingBubble({ stepsChanged: false, textChanged: true });
      }
    } else if (ev.type === 'delta_reset') {
      if (!run || !run.running || run.stopping) return;
      run.liveText = '';
      run.liveThinkOpen = undefined;
      if (shouldDriveVoiceTts(run)) {
        voiceCtrl?.syncStreamingSpeechCursor?.('');
      }
      if (isRunBoundToVoiceCall(run)) {
        updateCallCaptionText('');
      }
      if (isRunVisible(run)) {
        state.liveText = '';
        state.liveThinkOpen = undefined;
        updateStreamingBubble({ stepsChanged: false, textChanged: true });
      }
    } else if (ev.type === 'step_thought') {
      if (!run || !run.running || run.stopping) return;
      const note = String(ev.text || '').trim();
      if (!note) return;
      run.liveSteps.push({
        kind: 'thought',
        step: ev.step,
        text: note,
      });
      if (shouldDriveVoiceTts(run)) {
        voiceCtrl?.discardQueuedStreamingSpeech?.();
      }
      if (isRunVisible(run)) {
        state.liveSteps = run.liveSteps;
        updateStreamingBubble({ stepsChanged: true, textChanged: false });
      }
    } else if (ev.type === 'tool_start') {
      if (!run || !run.running || run.stopping) return;
      run.pdcaStage = 'do';
      run.liveSteps.push({
        toolCallId: ev.toolCallId,
        name: ev.name,
        winId: ev.winId ?? null,
        running: true,
      });
      if (isRunVisible(run)) {
        state.liveSteps = run.liveSteps;
        renderPdcaStrip(run);
        updateStreamingBubble({ stepsChanged: true, textChanged: false });
      }
    } else if (ev.type === 'tool_end') {
      if (!run || !run.running || run.stopping) return;
      run.pdcaStage = 'check';
      const hit = run.liveSteps.find(x => x.toolCallId === ev.toolCallId);
      if (hit) {
        hit.running = false;
        hit.ok = Boolean(ev.ok);
        hit.winId = ev.winId ?? hit.winId;
        hit.brief = ev.brief || '';
        hit.error = ev.error || '';
        if (ev.approvalDecision) hit.approvalDecision = ev.approvalDecision;
        hit.durationMs = ev.durationMs;
      }
      if (isRunVisible(run)) {
        state.liveSteps = run.liveSteps;
        updateStreamingBubble({ stepsChanged: true, textChanged: false });
      }
    } else if (ev.type === 'takeover_requested' || ev.type === 'takeover_pending') {
      if (!run || !run.running || run.stopping) return;
      run.liveTakeover = {
        winId: ev.winId ?? null,
        takeoverId: ev.takeoverId || '',
        reason: ev.reason || '',
        resolving: false,
      };
      if (isRunVisible(run)) {
        state.liveTakeover = run.liveTakeover;
        updateStreamingBubble({ stepsChanged: true, textChanged: false });
      }
    } else if (ev.type === 'takeover_resolved') {
      if (!run) return;
      run.liveTakeover = null;
      if (isRunVisible(run)) {
        state.liveTakeover = null;
        if (run.running && !run.stopping) {
          updateStreamingBubble({ stepsChanged: true, textChanged: false });
        }
      }
    } else if (ev.type === 'exec_approval_requested' || ev.type === 'mcp_approval_requested') {
      if (!run || !run.running || run.stopping) return;
      run.liveApproval = { ...ev, resolving: false };
      if (isRunVisible(run)) {
        state.liveApproval = run.liveApproval;
        updateStreamingBubble({ stepsChanged: true, textChanged: false });
      }
    } else if (ev.type === 'exec_approval_resolved' || ev.type === 'mcp_approval_resolved') {
      if (!run) return;
      if (!run.liveApproval || !ev.approvalId || run.liveApproval.approvalId === ev.approvalId) {
        run.liveApproval = null;
        if (isRunVisible(run)) {
          state.liveApproval = null;
          if (run.running && !run.stopping) {
            updateStreamingBubble({ stepsChanged: true, textChanged: false });
          }
        }
      }
    } else if (ev.type === 'stopped') {
      if (run) forceFinalizeStoppedTurn(run);
    } else if ((ev.type === 'done' || ev.type === 'error') && !state.open && state.enabled) {
      if (run) {
        run.running = false;
        run.stopping = false;
        run.liveTakeover = null;
        run.liveApproval = null;
      }
      if (isRunVisible(run)) syncViewFromCurrentRun();
      if (voiceCtrl?.getState?.()?.mode !== 'call') {
        state.unreadCount += 1;
        renderDesktopPill();
        const name = state.config?.assistantName || tr('agent.title');
        if (typeof toast === 'function') toast(tr('agent.notifyReplyReady', { name }));
      } else {
        renderDesktopPill();
      }
    }
  }

  let folderPickerRef = null;

  function syncFolderLabelOverflow() {
    const host = getHost();
    const lbl = host?.querySelector('#ag-folder-btn .ag-folder-btn-lbl');
    const lblTxt = lbl?.querySelector('.ag-folder-btn-lbl-txt');
    if (!lbl || !lblTxt) return;
    const dist = Math.ceil(lblTxt.scrollWidth - lbl.clientWidth);
    const isOver = dist > 1;
    lbl.classList.toggle('overflow', isOver);
    if (isOver) {
      const shift = dist + 6;
      const dur = Math.max(3.2, Math.min(12, shift / 28 + 1.8));
      lbl.style.setProperty('--marquee-dist', shift + 'px');
      lbl.style.setProperty('--marquee-dur', dur.toFixed(2) + 's');
    } else {
      lbl.style.removeProperty('--marquee-dist');
      lbl.style.removeProperty('--marquee-dur');
    }
  }

  function startNewChat() {
    folderPickerRef?.close?.();
    state.currentSessionId = '';
    state.activeDraftKey = '';
    state.messages = [];
    state.openStepsMap = {};
    state.openThinkMap = {};
    syncAttachedPages([]);
    state.attachedFiles = [];
    syncWorkspaceFolders([], false);
    syncViewFromCurrentRun();
    state.editingMsgIdx = -1;
    state.editingDraft = '';
    state.historyOpen = false;
    state.compact = false;
    state.userScrolledUp = false;
    if (state.voiceCall.active) {
      state.callShowChat = true;
      updateVoiceUi(voiceCtrl?.getState?.());
    }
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
      <div class="ag-head"></div>
      <div class="ag-stage">
        <div class="ag-sessions">
          <div class="ag-sessions-hd">
            <div class="ag-sessions-hd-l">
              <button type="button" class="ag-icon-btn" id="ag-btn-hist-back" title="${escHtml(tr('agent.backToChat'))}">${U.uiIcon('back')}</button>
              <span id="ag-sessions-title">${escHtml(tr('agent.sessionsTitle'))}</span>
            </div>
            <div class="ag-sessions-hd-acts">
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
            <button type="button" class="ag-sel-act-btn danger" id="ag-btn-clear-all" title="${escHtml(tr('agent.sessionsClearAll'))}">${U.uiIcon('trash')}<span>${escHtml(tr('agent.sessionsClearBtn'))}</span></button>
          </div>
          <div class="ag-sess-ctx" id="ag-sess-ctx"></div>
        </div>
        <div class="ag-chat-pane">
          <div class="ag-body">
            <div class="ag-muse-hero-strip">
              <button type="button" class="ag-circle-btn" id="ag-btn-menu" title="${escHtml(tr('agent.history'))}">${U.uiIcon('menu')}</button>
              <div class="ag-muse-avatar-wrap">
                <div class="ag-muse-avatar" id="ag-muse-avatar">${U.robotHeroSvg?.() || U.avatarSvg('robot')}</div>
                <div class="ag-muse-name-pill"><span class="ag-muse-dot is-hidden"></span><span class="ag-muse-name-txt">${escHtml(tr('agent.title'))}</span></div>
              </div>
              <button type="button" class="ag-circle-btn" id="ag-btn-new-quick" title="${escHtml(tr('agent.newChat'))}">${U.uiIcon('new')}</button>
            </div>
            <div class="ag-messages"></div>
            <button type="button" class="ag-scroll-fab" id="ag-scroll-fab" title="${escHtml(tr('agent.scrollToBottom'))}">${U.uiIcon('down')}</button>
            <div class="ag-sess-ctx ag-msg-ctx" id="ag-msg-ctx"></div>
          </div>
          <div class="ag-foot">
            <div class="ag-voice-bar" id="ag-voice-bar">
              <span class="ag-voice-dot"></span>
              <span class="ag-voice-lbl" id="ag-voice-lbl"></span>
              <span class="ag-voice-eq" id="ag-voice-eq"><i></i><i></i><i></i><i></i></span>
              <button type="button" class="ag-voice-call-back" id="ag-voice-call-back" style="display:none">${escHtml(tr('agent.voiceCallReturn'))}</button>
              <button type="button" class="ag-voice-end" id="ag-voice-end">${escHtml(tr('agent.voiceEndBtn'))}</button>
            </div>
            <div class="ag-float-actions">
              <div class="ag-page-picker-wrap">
                <button type="button" class="ag-tool-btn ag-float-pill" id="ag-feed-btn" title="${escHtml(tr('agent.feedPageTitle'))}">${U.uiIcon('page')}<span>${escHtml(tr('agent.feedPage'))}</span></button>
                <div class="ag-upload-pop" id="ag-page-picker-pop" style="width:260px;max-width:100%;left:0;right:auto;padding:6px;"></div>
              </div>
              <div class="ag-folder-picker-wrap">
                <button type="button" class="ag-tool-btn ag-float-pill ag-folder-pill" id="ag-folder-btn" title="${escHtml(tr('agent.folderBtnTitle'))}">${U.uiIcon('folder')}<span class="ag-folder-btn-lbl"><span class="ag-folder-btn-lbl-txt">${escHtml(tr('agent.folderBtn'))}</span></span><span class="ag-folder-btn-chev">${U.uiIcon('chevronDown')}</span></button>
                <div class="ag-folder-pop" id="ag-folder-picker-pop"></div>
              </div>
            </div>
            <div class="ag-pdca-strip" id="ag-pdca-strip" style="display:none;padding:4px 12px 2px;font-size:11px;color:var(--text-sec,rgba(128,128,128,0.85));align-items:center;gap:6px;flex-wrap:wrap;"></div>
            <div class="ag-queued-bar" id="ag-queued-bar"></div>
            <div class="ag-sender" style="position:relative;">
              <div class="ag-suggestion-pop" id="ag-slash-pop"></div>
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
                    <input type="file" id="ag-file-input" multiple accept=".txt,.md,.json,.csv,.js,.ts,.py,.html,.css,.log,.xml,.yaml,.yml" style="display:none">
                  </div>
                  <select class="ag-sender-model-sel" id="ag-model-sel" title="${escHtml(tr('agent.sidebarModelTitle'))}"></select>
                </div>
                <div class="ag-sender-right">
                  <button type="button" class="ag-tool-btn" id="ag-voice-btn" title="${escHtml(tr('agent.voiceInputTitle'))}">${U.uiIcon('mic')}</button>
                  <button type="button" class="ag-tool-btn" id="ag-call-btn" title="${escHtml(tr('agent.voiceCallTitle'))}">${U.uiIcon('voiceCall')}</button>
                  <button type="button" class="ag-send-btn" id="ag-send-btn" title="${escHtml(tr('agent.send'))}" disabled>${U.uiIcon('send')}</button>
                </div>
              </div>
            </div>
          </div>
          <div class="ag-call-screen" id="ag-call-screen" aria-hidden="true">
            <div class="ag-call-top">
              <div class="ag-call-badge">
                <span class="ag-call-live-dot"></span>
                <span id="ag-call-timer">00:00</span>
              </div>
              <button type="button" class="ag-call-min-btn" id="ag-call-min-btn" title="${escHtml(tr('agent.voiceCallShowChat'))}">${U.uiIcon('chat')}</button>
            </div>
            <div class="ag-call-center">
              <div class="ag-call-av-stage" id="ag-call-av-stage">
                <span class="ag-call-ring r2"></span>
                <span class="ag-call-ring r1"></span>
                <div class="ag-call-av" id="ag-call-av">${U.robotHeroSvg?.() || U.avatarSvg('robot')}</div>
              </div>
              <div class="ag-call-name" id="ag-call-name">${escHtml(tr('agent.title'))}</div>
              <div class="ag-call-phase" id="ag-call-phase">${escHtml(tr('agent.voiceCallStarting'))}</div>
              <div class="ag-call-wave" id="ag-call-wave" aria-hidden="true"><i></i><i></i><i></i><i></i><i></i><i></i><i></i></div>
              <div class="ag-call-caption" id="ag-call-caption">${escHtml(tr('agent.voiceCallHintListening'))}</div>
            </div>
            <div class="ag-call-dock">
              <button type="button" class="ag-call-act" id="ag-call-mute-btn" title="${escHtml(tr('agent.voiceCallMute'))}">
                <span class="ag-call-act-ico">${U.uiIcon('mic')}</span>
                <span class="ag-call-act-lbl">${escHtml(tr('agent.voiceCallMute'))}</span>
              </button>
              <button type="button" class="ag-call-act hangup" id="ag-call-hangup-btn" title="${escHtml(tr('agent.voiceCallHangup'))}">
                <span class="ag-call-act-ico">${U.uiIcon('phoneOff')}</span>
                <span class="ag-call-act-lbl">${escHtml(tr('agent.voiceCallHangup'))}</span>
              </button>
              <button type="button" class="ag-call-act" id="ag-call-interrupt-btn" title="${escHtml(tr('agent.voiceCallInterrupt'))}" disabled>
                <span class="ag-call-act-ico">${U.uiIcon('stop')}</span>
                <span class="ag-call-act-lbl">${escHtml(tr('agent.voiceCallInterrupt'))}</span>
              </button>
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
        syncWorkspaceFolders([], false);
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
      const isRenameIme = attachImeTracker(inp);
      inp.addEventListener('click', (e) => e.stopPropagation());
      inp.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
          if (isRenameIme(e)) return;
          e.preventDefault();
          finish(true);
        } else if (e.key === 'Escape') {
          e.preventDefault();
          finish(false);
        }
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
        folderPickerRef?.close?.();
        state.currentSessionId = res.session.id;
        state.activeDraftKey = '';
        state.messages = Array.isArray(res.session.messages) ? res.session.messages : [];
        syncWorkspaceFolders(Array.isArray(res.session.workspaceFolders) ? res.session.workspaceFolders : [], false);
        state.openStepsMap = {};
        state.openThinkMap = {};
        syncViewFromCurrentRun();
        state.historyOpen = false;
        state.userScrolledUp = false;
        if (state.voiceCall.active) {
          state.callShowChat = !isVoiceCallBoundToCurrentSession();
          updateVoiceUi(voiceCtrl?.getState?.());
        }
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
          syncWorkspaceFolders([], false);
          state.openStepsMap = {};
          state.openThinkMap = {};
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
              syncWorkspaceFolders([], false);
              state.openStepsMap = {};
              state.openThinkMap = {};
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

    const input = host.querySelector('#ag-input');
    const uploadPop = host.querySelector('#ag-upload-pop');
    const imageIn = host.querySelector('#ag-image-input');
    const fileIn = host.querySelector('#ag-file-input');
    const closeUploadPop = () => uploadPop?.classList.remove('open');

    const pagePicker = window.PanvoAgentInputs?.createPagePicker({
      popEl: host.querySelector('#ag-page-picker-pop'),
      api,
      tr,
      escHtml,
      getAttachedPages: () => state.attachedPages,
      onConfirm: (pages) => {
        syncAttachedPages(pages);
        renderSenderArea();
      },
      onToast: (msg) => { if (typeof toast === 'function') toast(msg); },
    });

    const folderBtnEl = host.querySelector('#ag-folder-btn');
    const folderPicker = window.PanvoAgentInputs?.createFolderPicker?.({
      popEl: host.querySelector('#ag-folder-picker-pop'),
      api,
      ui,
      tr,
      escHtml,
      getSelectedFolders: () => state.workspaceFolders,
      onChange: (nextFolders) => {
        syncWorkspaceFolders(nextFolders, true);
        renderSenderArea();
        if (nextFolders.length > 0 && state.config && !state.config.localExecEnabled && !state._folderExecHintShown) {
          state._folderExecHintShown = true;
          if (typeof toast === 'function') toast(tr('agent.folderLocalExecOffHint'));
        }
      },
      onToggleOpen: (isOpen) => {
        folderBtnEl?.classList.toggle('open', Boolean(isOpen));
      },
      onToast: (msg) => { if (typeof toast === 'function') toast(msg); },
    });
    folderPickerRef = folderPicker;
    window.addEventListener('resize', syncFolderLabelOverflow);

    const slashCtrl = window.PanvoAgentSlash?.createSlashController({
      input,
      menuEl: host.querySelector('#ag-slash-pop'),
      ui,
      tr,
      escHtml,
      callbacks: {
        onClear: startNewChat,
        onExport: handleExportMarkdown,
        onPrompt: async (item) => {
          if (item.feed === 'current' && !state.attachedPages.length) {
            await handleFeedCurrentPage(true);
          }
          if (input) {
            input.value = item.prompt || '';
            syncSendButtonState();
          }
          handleSendOrStop();
        },
        onCompare: async (promptText) => {
          if (state.attachedPages.length >= 2) {
            if (input) input.value = promptText;
            handleSendOrStop();
            return;
          }
          if (pagePicker) {
            await pagePicker.toggle({
              forceOpen: true,
              selectAll: true,
              afterConfirm: () => {
                if (input) input.value = promptText;
                handleSendOrStop();
              },
            });
          }
        },
      },
    });

    window.PanvoAgentInputs?.bindPasteAndDrop({
      host,
      input,
      getAttachedCount: () => state.attachedFiles.length,
      onFilesAdded: addAttachedFiles,
      onToast: (msg) => { if (typeof toast === 'function') toast(msg); },
      tr,
      escHtml,
    });

    host.querySelector('#ag-upload-btn')?.addEventListener('click', (ev) => {
      ev.stopPropagation();
      pagePicker?.close();
      folderPicker?.close();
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
      if (!ev.target?.closest?.('.ag-page-picker-wrap')) pagePicker?.close();
      if (!ev.target?.closest?.('.ag-folder-picker-wrap')) folderPicker?.close();
      if (!ev.target?.closest?.('#ag-slash-pop') && ev.target !== input) slashCtrl?.close();
      if (!ev.target?.closest?.('#ag-sess-ctx')) hideSessCtx();
    });
    document.addEventListener('keydown', (ev) => {
      if (ev.key === 'Escape') {
        closeUploadPop();
        pagePicker?.close();
        folderPicker?.close();
        slashCtrl?.close();
        hideSessCtx();
        closeClearConfirm();
      }
    });

    host.querySelector('#ag-feed-btn')?.addEventListener('click', (ev) => {
      ev.stopPropagation();
      closeUploadPop();
      folderPicker?.close();
      if (pagePicker) pagePicker.toggle();
      else handleFeedCurrentPage(false);
    });
    folderBtnEl?.addEventListener('click', (ev) => {
      ev.stopPropagation();
      closeUploadPop();
      pagePicker?.close();
      folderPicker?.toggle();
    });
    host.querySelector('#ag-send-btn')?.addEventListener('click', () => handleSendOrStop());

    const msgBox = host.querySelector('.ag-messages');
    let scrollRaf = 0;
    let lastTouchY = null;
    msgBox?.addEventListener('click', async (ev) => {
      const focusWinBtn = ev.target?.closest?.('[data-ag-focus-win]');
      if (focusWinBtn) {
        ev.preventDefault();
        ev.stopPropagation();
        const wid = Number(focusWinBtn.dataset.agFocusWin);
        const res = await api.agentFocusWindow?.(wid).catch(() => null);
        if (!res?.ok && typeof toast === 'function') toast(res?.error || tr('agent.focusWinFailed'));
        return;
      }

      const takeoverActBtn = ev.target?.closest?.('[data-ag-takeover-act]');
      if (takeoverActBtn && state.liveTakeover) {
        ev.preventDefault();
        const status = takeoverActBtn.dataset.agTakeoverAct === 'cancelled' ? 'cancelled' : 'completed';
        state.liveTakeover.resolving = true;
        updateStreamingBubble({ stepsChanged: true, textChanged: false });
        const res = await api.agentResolveTakeover?.({
          winId: state.liveTakeover.winId,
          takeoverId: state.liveTakeover.takeoverId,
          status,
        }).catch(() => null);
        if (res?.ok) {
          state.liveTakeover = null;
          updateStreamingBubble({ stepsChanged: true, textChanged: false });
        } else {
          if (state.liveTakeover) state.liveTakeover.resolving = false;
          updateStreamingBubble({ stepsChanged: true, textChanged: false });
          if (typeof toast === 'function') toast(tr('agent.takeoverResolveFailed'));
        }
        return;
      }

      const execActBtn = ev.target?.closest?.('[data-ag-exec-act]');
      if (execActBtn && state.liveApproval) {
        ev.preventDefault();
        const decision = execActBtn.dataset.agExecAct || 'deny';
        const isMcp = state.liveApproval.source === 'mcp';
        const approvalId = state.liveApproval.approvalId;
        const opts = isMcp && decision === 'allow_timed'
          ? { durationSec: Math.round((state.liveApproval.ttlMs || 300000) / 1000) }
          : undefined;
        state.liveApproval.resolving = true;
        updateStreamingBubble({ stepsChanged: true, textChanged: false });
        const res = isMcp
          ? await api.agentResolveMcpApproval?.({ approvalId, decision, opts }).catch(() => null)
          : await api.agentResolveExecApproval?.({ approvalId, decision }).catch(() => null);
        if (res?.ok) {
          state.liveApproval = null;
          updateStreamingBubble({ stepsChanged: true, textChanged: false });
        } else {
          if (state.liveApproval) state.liveApproval.resolving = false;
          updateStreamingBubble({ stepsChanged: true, textChanged: false });
          if (typeof toast === 'function') toast(tr('agent.execResolveFailed'));
        }
        return;
      }

      const editBtn = ev.target?.closest?.('[data-ag-edit-msg]');
      if (editBtn) {
        if (state.running) return;
        const idx = Number(editBtn.dataset.agEditMsg);
        if (!state.messages[idx] || state.messages[idx].role !== 'user') return;
        state.editingMsgIdx = idx;
        state.editingDraft = state.messages[idx].content || '';
        renderMessagesArea();
        const ta = msgBox.querySelector(`[data-ag-edit-ta="${idx}"]`);
        if (ta) { ta.focus(); ta.setSelectionRange(ta.value.length, ta.value.length); }
        return;
      }

      const editCancelBtn = ev.target?.closest?.('[data-ag-edit-cancel]');
      if (editCancelBtn) {
        state.editingMsgIdx = -1;
        state.editingDraft = '';
        renderMessagesArea();
        return;
      }

      const editSubmitBtn = ev.target?.closest?.('[data-ag-edit-submit]');
      if (editSubmitBtn) {
        if (state.running) return;
        const idx = Number(editSubmitBtn.dataset.agEditSubmit);
        const ta = msgBox.querySelector(`[data-ag-edit-ta="${idx}"]`);
        const nextText = String(ta?.value || '').trim();
        if (!nextText) return;
        handleSendOrStop({ editFromIndex: idx, overrideText: nextText });
        return;
      }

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

      const localPathBtn = ev.target?.closest?.('[data-ag-local-path]');
      if (localPathBtn) {
        ev.preventDefault();
        const targetPath = localPathBtn.dataset.agLocalPath || '';
        if (!targetPath || typeof api.agentOpenLocalPath !== 'function') return;
        const reveal = Boolean(ev.altKey || ev.metaKey || ev.ctrlKey);
        localPathBtn.classList.add('is-opening');
        try {
          const res = await api.agentOpenLocalPath({
            path: targetPath,
            reveal,
            workspaceFolders: state.workspaceFolders,
          });
          if (res?.ok) {
            if (res.mode === 'reveal' && res.isExec && typeof toast === 'function') {
              toast(tr('agent.localPathRevealedExec'));
            }
          } else if (typeof toast === 'function') {
            const code = res?.errorCode || '';
            if (code === 'not_found') toast(tr('agent.localPathNotFound'));
            else if (code === 'blocked') toast(tr('agent.localPathBlocked'));
            else toast(tr('agent.localPathOpenFailed'));
          }
        } catch {
          if (typeof toast === 'function') toast(tr('agent.localPathOpenFailed'));
        } finally {
          localPathBtn.classList.remove('is-opening');
        }
        return;
      }

      const imgPreviewBtn = ev.target?.closest?.('[data-ag-img-preview]');
      if (imgPreviewBtn) {
        const src = imgPreviewBtn.dataset.agImgPreview || '';
        if (!src || !/^data:image\//i.test(src)) return;
        const name = imgPreviewBtn.dataset.agImgName || '';
        const existing = host.querySelector('.ag-img-lightbox');
        if (existing) existing.remove();
        const lb = document.createElement('div');
        lb.className = 'ag-img-lightbox';
        lb.innerHTML = `<div class="ag-img-lightbox-inner">` +
          `<img class="ag-img-lightbox-img" src="${escHtml(src)}" alt="${escHtml(name)}">` +
          `${name ? `<div class="ag-img-lightbox-cap">${escHtml(name)}</div>` : ''}` +
          `<button type="button" class="ag-img-lightbox-close" title="${escHtml(tr('agent.imagePreviewClose'))}">${ui().uiIcon('close')}</button>` +
        `</div>`;
        const closeLb = () => {
          lb.remove();
          document.removeEventListener('keydown', onEsc);
        };
        const onEsc = (kev) => { if (kev.key === 'Escape') closeLb(); };
        lb.addEventListener('click', (lev) => {
          if (lev.target === lb || lev.target?.closest?.('.ag-img-lightbox-close')) closeLb();
        });
        document.addEventListener('keydown', onEsc);
        host.appendChild(lb);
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

      const speakBtn = ev.target?.closest?.('[data-ag-speak]');
      if (speakBtn) {
        const idx = Number(speakBtn.dataset.agSpeak);
        const text = state.messages[idx]?.content || '';
        if (!text || !voiceCtrl) return;
        voiceCtrl.speakMessage(text, idx);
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
    const msgCtx = host.querySelector('#ag-msg-ctx');
    let selectedMsgText = '';
    const hideMsgCtx = () => { msgCtx?.classList.remove('open'); };
    msgBox?.addEventListener('contextmenu', (ev) => {
      if (!msgCtx) return;
      const sel = window.getSelection();
      const txt = String(sel?.toString() || '').trim();
      const anchorInBox = sel?.anchorNode && msgBox.contains(sel.anchorNode);
      const focusInBox = sel?.focusNode && msgBox.contains(sel.focusNode);
      if (!txt || (!anchorInBox && !focusInBox)) {
        hideMsgCtx();
        return;
      }
      ev.preventDefault();
      selectedMsgText = txt;
      msgCtx.innerHTML = `
        <button type="button" class="ag-sess-ctx-item" data-msg-ctx="quote">${U.uiIcon('quote')}<span>${escHtml(tr('agent.ctxQuoteSelection'))}</span></button>
        <button type="button" class="ag-sess-ctx-item" data-msg-ctx="copy">${U.uiIcon('copy')}<span>${escHtml(tr('agent.ctxCopySelection'))}</span></button>
      `;
      const bodyRect = host.querySelector('.ag-body')?.getBoundingClientRect();
      const relX = bodyRect ? (ev.clientX - bodyRect.left) : 12;
      const relY = bodyRect ? (ev.clientY - bodyRect.top) : 60;
      const maxX = Math.max(8, (bodyRect?.width || 360) - 156);
      const maxY = Math.max(8, (bodyRect?.height || 460) - 84);
      msgCtx.style.left = Math.min(Math.max(8, relX), maxX) + 'px';
      msgCtx.style.top = Math.min(Math.max(8, relY), maxY) + 'px';
      msgCtx.classList.add('open');
    });
    msgCtx?.addEventListener('click', async (ev) => {
      const btn = ev.target?.closest?.('[data-msg-ctx]');
      if (!btn) return;
      ev.stopPropagation();
      const act = btn.dataset.msgCtx;
      const txt = selectedMsgText;
      hideMsgCtx();
      if (!txt) return;
      if (act === 'quote' && input) {
        state.quotedText = txt.replace(/\s*\r?\n\s*/g, ' ').trim();
        renderSenderArea();
        input.focus();
        window.getSelection()?.removeAllRanges?.();
      } else if (act === 'copy') {
        const ok = await copyToClipboard(txt);
        if (ok && typeof toast === 'function') toast(tr('agent.actionCopied'));
      }
    });
    document.addEventListener('pointerdown', (ev) => {
      if (!ev.target?.closest?.('#ag-msg-ctx')) hideMsgCtx();
    });
    document.addEventListener('keydown', (ev) => {
      if (ev.key === 'Escape') hideMsgCtx();
    });

    msgBox?.addEventListener('toggle', (ev) => {
      const target = ev.target;
      if (!target || target.tagName !== 'DETAILS') return;
      if (target.closest?.('.ag-msg.assistant.live')) {
        const curRun = getRunForCurrentView();
        if (target.classList.contains('ag-thought-chain')) {
          state.liveStepsOpen = Boolean(target.open);
          if (curRun) curRun.liveStepsOpen = Boolean(target.open);
        } else if (target.classList.contains('ag-think')) {
          state.liveThinkOpen = Boolean(target.open);
          if (curRun) curRun.liveThinkOpen = Boolean(target.open);
        }
        return;
      }
      const msgEl = target.closest?.('.ag-msg.assistant[data-ag-msg-idx]');
      if (!msgEl) return;
      const idx = Number(msgEl.dataset.agMsgIdx);
      if (!Number.isInteger(idx)) return;
      if (target.classList.contains('ag-thought-chain')) {
        state.openStepsMap[idx] = Boolean(target.open);
      } else if (target.classList.contains('ag-think')) {
        state.openThinkMap[idx] = Boolean(target.open);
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
      hideMsgCtx();
      if (performance.now() < programmaticScrollUntil) return;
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

    if (input) {
      const isInputIme = attachImeTracker(input);
      input.addEventListener('input', () => {
        input.style.height = 'auto';
        input.style.height = Math.min(136, input.scrollHeight) + 'px';
        slashCtrl?.updateFromInput();
        syncSendButtonState();
      });
      input.addEventListener('keydown', (ev) => {
        if (slashCtrl?.handleKeydown(ev)) return;
        if (ev.key === 'Backspace' && state.quotedText && !input.value) {
          ev.preventDefault();
          state.quotedText = '';
          renderSenderArea();
          return;
        }
        if (ev.key === 'Enter' && !ev.shiftKey && !ev.isComposing && !isInputIme(ev)) {
          ev.preventDefault();
          if (state.running) {
            queueCurrentComposer();
            return;
          }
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
    state.unreadCount = 0;
    buildShell();
    playPanelAnim('enter');
    const updateVoiceUi = (vst) => {
      const host = getHost();
      if (!host || !vst) return;
      const prevSpeak = state.speakingMsgIdx;
      state.speakingMsgIdx = typeof vst.speakingMsgIdx === 'number' ? vst.speakingMsgIdx : -1;
      if (prevSpeak !== state.speakingMsgIdx) {
        host.querySelectorAll('[data-ag-speak]').forEach((b) => {
          const isCur = Number(b.dataset.agSpeak) === state.speakingMsgIdx;
          b.classList.toggle('speaking', isCur);
          b.innerHTML = ui().uiIcon(isCur ? 'volumeStop' : 'volume');
          b.title = tr(isCur ? 'agent.voiceStopSpeak' : 'agent.voiceSpeak');
        });
      }
      const voiceBtn = host.querySelector('#ag-voice-btn');
      const callBtn = host.querySelector('#ag-call-btn');
      const bar = host.querySelector('#ag-voice-bar');
      const lbl = host.querySelector('#ag-voice-lbl');
      const eq = host.querySelector('#ag-voice-eq');
      const inCall = vst.mode === 'call';
      const isMuted = Boolean(vst.muted);
      const lvl = Math.min(1, Math.max(0, Number(vst.level) || 0));
      const wasInCall = state.voiceCall.active;
      state.voiceCall = {
        active: inCall,
        phase: vst.phase || 'idle',
        level: isMuted ? 0 : lvl,
        muted: isMuted,
      };
      if (inCall && !wasInCall) {
        state.callShowChat = false;
        if (state.historyOpen) {
          state.historyOpen = false;
          renderConversationsDrawer();
        }
        startCallTimer();
        updateCallCaptionText();
      } else if (!inCall && wasInCall) {
        state.callShowChat = false;
        state.voiceCallSessionId = '';
        state.voiceCallDraftKey = '';
        stopCallTimer();
      }
      const inCallHere = inCall && isVoiceCallBoundToCurrentSession();
      const showCallScreen = inCallHere && !state.callShowChat;
      host.classList.toggle('in-call', showCallScreen);

      const callScreen = host.querySelector('#ag-call-screen');
      if (callScreen) {
        callScreen.setAttribute('aria-hidden', showCallScreen ? 'false' : 'true');
        callScreen.classList.toggle('phase-starting', inCall && !isMuted && vst.phase === 'starting');
        callScreen.classList.toggle('phase-listening', inCall && !isMuted && vst.phase === 'listening');
        callScreen.classList.toggle('phase-thinking', inCall && vst.phase === 'thinking');
        callScreen.classList.toggle('phase-speaking', inCall && vst.phase === 'speaking');
        callScreen.classList.toggle('phase-muted', inCall && isMuted);
      }
      if (inCall) {
        const avStage = host.querySelector('#ag-call-av-stage');
        if (avStage) avStage.style.setProperty('--call-level', (isMuted ? 0 : lvl).toFixed(3));
        const phaseEl = host.querySelector('#ag-call-phase');
        if (phaseEl) {
          if (isMuted) phaseEl.textContent = tr('agent.voiceCallMuted');
          else if (vst.phase === 'starting') phaseEl.textContent = tr('agent.voiceCallStarting');
          else if (vst.phase === 'listening') phaseEl.textContent = tr('agent.voiceCallListening');
          else if (vst.phase === 'thinking') phaseEl.textContent = tr('agent.voiceCallThinking');
          else if (vst.phase === 'speaking') phaseEl.textContent = tr('agent.voiceCallSpeaking');
          else phaseEl.textContent = tr('agent.voiceCallTitle');
        }
        const waveEl = host.querySelector('#ag-call-wave');
        if (waveEl) {
          const weights = [0.42, 0.72, 0.94, 1.0, 0.92, 0.7, 0.4];
          waveEl.querySelectorAll('i').forEach((barEl, i) => {
            if (isMuted) {
              barEl.style.height = '4px';
            } else if (vst.phase === 'thinking' || vst.phase === 'starting') {
              barEl.style.height = `${Math.round(7 + weights[i % weights.length] * 7)}px`;
            } else {
              const h = Math.round(5 + lvl * 22 * weights[i % weights.length]);
              barEl.style.height = `${Math.max(5, Math.min(28, h))}px`;
            }
          });
        }
        const muteBtn = host.querySelector('#ag-call-mute-btn');
        if (muteBtn) {
          muteBtn.classList.toggle('is-muted', isMuted);
          const muteLabel = tr(isMuted ? 'agent.voiceCallUnmute' : 'agent.voiceCallMute');
          muteBtn.title = muteLabel;
          const ico = muteBtn.querySelector('.ag-call-act-ico');
          const txtEl = muteBtn.querySelector('.ag-call-act-lbl');
          if (ico) ico.innerHTML = ui().uiIcon(isMuted ? 'micOff' : 'mic');
          if (txtEl) txtEl.textContent = muteLabel;
        }
        const intBtn = host.querySelector('#ag-call-interrupt-btn');
        if (intBtn) {
          const canInterrupt = vst.phase === 'speaking' || vst.phase === 'thinking' || state.running;
          intBtn.disabled = !canInterrupt;
          intBtn.classList.toggle('is-ready', canInterrupt);
        }
        if (isMuted || vst.phase === 'speaking') updateCallCaptionText();
      }
      syncOrbVoiceState(!inCall || wasInCall !== inCall);

      if (voiceBtn) voiceBtn.classList.toggle('ag-voice-active', vst.mode === 'dictating');
      if (callBtn) callBtn.classList.toggle('ag-call-active', inCallHere);
      const showCallBar = inCall && (!inCallHere || state.callShowChat);
      const showBar = vst.mode === 'dictating' || showCallBar;
      const callBackBtn = host.querySelector('#ag-voice-call-back');
      const voiceEndBtn = host.querySelector('#ag-voice-end');
      if (callBackBtn) callBackBtn.style.display = showCallBar ? '' : 'none';
      if (voiceEndBtn) voiceEndBtn.textContent = tr(showCallBar ? 'agent.voiceCallHangup' : 'agent.voiceEndBtn');
      if (bar) {
        bar.classList.toggle('open', showBar);
        bar.classList.toggle('phase-starting', vst.phase === 'starting');
        bar.classList.toggle('phase-listening', vst.phase === 'listening');
        bar.classList.toggle('phase-speaking', vst.phase === 'speaking');
      }
      if (lbl && showBar) {
        if (showCallBar) {
          if (isMuted) lbl.textContent = tr('agent.voiceCallMuted');
          else if (vst.phase === 'starting') lbl.textContent = tr('agent.voiceCallStarting');
          else if (vst.phase === 'listening') lbl.textContent = tr('agent.voiceCallListening');
          else if (vst.phase === 'thinking') lbl.textContent = tr('agent.voiceCallThinking');
          else if (vst.phase === 'speaking') lbl.textContent = tr('agent.voiceCallSpeaking');
          else lbl.textContent = tr('agent.voiceCallTitle');
        } else if (vst.phase === 'starting') lbl.textContent = tr('agent.voiceStarting');
        else if (state.config?.voiceAutoSend === false) lbl.textContent = tr('agent.voiceListeningManual');
        else lbl.textContent = tr('agent.voiceListening');
      }
      if (eq && showBar) {
        if (vst.phase === 'starting' || (showCallBar && isMuted)) {
          eq.querySelectorAll('i').forEach((el) => { el.style.height = '4px'; });
        } else {
          const mults = [0.6, 1.0, 0.85, 0.5];
          eq.querySelectorAll('i').forEach((el, i) => {
            const h = Math.round(4 + lvl * 10 * mults[i % mults.length]);
            el.style.height = `${Math.max(4, Math.min(14, h))}px`;
          });
        }
      }
    };
    if (!voiceCtrl && window.PanvoAgentVoice?.createVoiceController) {
      voiceCtrl = window.PanvoAgentVoice.createVoiceController({
        api,
        getLocale: () => document.documentElement?.lang || 'zh-CN',
        getConfig: () => state.config || {},
        onPartialText: (txt) => {
          if (state.voiceCall.active) {
            updateCallCaptionText(txt);
            return;
          }
          const inp = getHost()?.querySelector('#ag-input');
          if (!inp) return;
          inp.value = txt;
          inp.style.height = 'auto';
          inp.style.height = Math.min(136, inp.scrollHeight) + 'px';
          syncSendButtonState();
        },
        onSubmitText: (txt) => {
          if (!txt) return;
          if (state.voiceCall.active) {
            updateCallCaptionText(txt);
            const callRun = getVoiceCallRun();
            if (!callRun?.running) {
              handleSendOrStop({
                directPayload: { text: txt, pages: [], files: [] },
                targetSessionId: state.voiceCallSessionId || undefined,
                fromVoiceCall: true,
              });
            }
            return;
          }
          const inp = getHost()?.querySelector('#ag-input');
          if (!inp) return;
          inp.value = txt;
          inp.style.height = 'auto';
          inp.style.height = Math.min(136, inp.scrollHeight) + 'px';
          syncSendButtonState();
          if (!state.running) handleSendOrStop();
        },
        onBargeIn: () => {
          const callRun = getVoiceCallRun();
          if (callRun?.running) {
            handleSendOrStop({ forceStop: true, targetSessionId: callRun.sessionId || undefined });
          } else if (state.running && isVoiceCallBoundToCurrentSession()) {
            handleSendOrStop({ forceStop: true });
          }
        },
        onStateChange: updateVoiceUi,
        onError: (code) => {
          const msgKey = (code === 'not_authorized' || code === 'mic_denied' || code === 'restricted')
            ? 'agent.voicePermDenied'
            : 'agent.voiceUnavailable';
          if (typeof toast === 'function') toast(tr(msgKey));
        },
      });
    }
    getHost()?.querySelector('#ag-voice-btn')?.addEventListener('click', () => voiceCtrl?.toggleDictation?.());
    getHost()?.querySelector('#ag-call-btn')?.addEventListener('click', async () => {
      if (state.voiceCall.active && isVoiceCallBoundToCurrentSession()) {
        await voiceCtrl?.toggleCall?.();
        return;
      }
      if (state.voiceCall.active) {
        await voiceCtrl?.stopAll?.();
      }
      if (state.currentSessionId) {
        state.voiceCallSessionId = state.currentSessionId;
        state.voiceCallDraftKey = '';
      } else {
        const dk = state.activeDraftKey || `_call_draft_${Date.now()}`;
        state.activeDraftKey = dk;
        state.voiceCallDraftKey = dk;
        state.voiceCallSessionId = '';
      }
      state.callShowChat = false;
      await voiceCtrl?.toggleCall?.();
    });
    getHost()?.querySelector('#ag-voice-call-back')?.addEventListener('click', async () => {
      if (state.voiceCallSessionId && state.currentSessionId !== state.voiceCallSessionId) {
        const res = await api.agentGetSession?.(state.voiceCallSessionId).catch(() => null);
        if (res?.ok && res.session) {
          state.currentSessionId = res.session.id;
          state.activeDraftKey = '';
          state.messages = Array.isArray(res.session.messages) ? res.session.messages : [];
          syncWorkspaceFolders(Array.isArray(res.session.workspaceFolders) ? res.session.workspaceFolders : [], false);
          syncViewFromCurrentRun();
          renderBody();
        }
      }
      state.callShowChat = false;
      updateVoiceUi(voiceCtrl?.getState?.());
    });
    getHost()?.querySelector('#ag-voice-end')?.addEventListener('click', () => voiceCtrl?.stopAll?.());
    getHost()?.querySelector('#ag-call-min-btn')?.addEventListener('click', () => {
      state.callShowChat = true;
      updateVoiceUi(voiceCtrl?.getState?.());
      getHost()?.querySelector('#ag-input')?.focus();
    });
    getHost()?.querySelector('#ag-call-mute-btn')?.addEventListener('click', () => voiceCtrl?.toggleMute?.());
    getHost()?.querySelector('#ag-call-hangup-btn')?.addEventListener('click', () => voiceCtrl?.stopAll?.());
    getHost()?.querySelector('#ag-call-interrupt-btn')?.addEventListener('click', () => {
      const handled = voiceCtrl?.interruptNow?.();
      if (!handled) {
        voiceCtrl?.stopSpeaking?.();
        if (state.running) handleSendOrStop({ forceStop: true });
      }
    });
    window.addEventListener('beforeunload', () => voiceCtrl?.stopAll?.());
    let initialized = false;
    const syncOnce = async () => {
      await refreshConfig();
      await refreshSessions();
      state.open = true;
      state.unreadCount = 0;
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
      if (state.open) {
        state.unreadCount = 0;
      } else if (voiceCtrl?.getState?.()?.mode === 'dictating') {
        voiceCtrl.stopAll?.();
      } else if (state.voiceCall.active) {
        syncOrbVoiceState(true);
      }
      if (sync?.anim) playPanelAnim(sync.anim);
      if (state.open && (!initialized || !wasOpen)) {
        await refreshConfig(true);
        await refreshSessions();
        state.unreadCount = 0;
        renderBody();
        if (state.config?.autoAttachPage && !state.attachedPage && !state.messages.length) {
          handleFeedCurrentPage(true);
        }
        setTimeout(() => getHost()?.querySelector('#ag-input')?.focus(), 80);
      } else if (state.open) {
        renderDesktopPill();
      }
    });
    api.onAgentConfigUpdated?.(() => {
      const prevAvatar = state.config?.assistantAvatar;
      const prevStreaming = state.config?.streamingEffect;
      refreshConfig(true).then(() => {
        if (state.open) {
          const needMsgs = state.config?.assistantAvatar !== prevAvatar || state.config?.streamingEffect !== prevStreaming;
          if (needMsgs) renderMessagesArea();
          renderSenderArea();
        }
        refreshModels().catch(() => {});
      });
    });
    api.onAgentInjectQuote?.((payload) => {
      const text = String(payload?.text || '').replace(/\s*\r?\n\s*/g, ' ').trim().slice(0, 2000);
      if (!text) return;
      state.quotedText = text;
      renderSenderArea();
      setTimeout(() => getHost()?.querySelector('#ag-input')?.focus(), 80);
    });
  }

  window.panvoAgentSidebar = {
    initPanel,
    open,
    minimize,
    close,
    toggle,
    isOpen: () => state.open,
    getAvoidRect: () => null,
    refreshConfigLocal: (rerenderMessages = false) => refreshConfig(!rerenderMessages),
    refreshConfig: () => {
      api.agentPanelAction?.('refresh-config');
      return refreshConfig();
    },
  };
})();

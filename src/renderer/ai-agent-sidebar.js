// Panvo Built-in AI Personal Assistant Sidebar (No Floating Orb / Capsule Minimize)
(() => {
  'use strict';

  const state = {
    open: false,
    historyOpen: false,
    config: null,
    sessions: [],
    currentSessionId: '',
    messages: [],
    attachedPage: null,
    running: false,
    activeRunId: '',
    liveSteps: [],
    liveText: '',
    liveError: '',
    unsubEvent: null,
  };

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

  function renderMarkdownSafe(md) {
    const raw = String(md || '').replace(/\r\n?/g, '\n');
    if (!raw.trim()) return '';
    const blocks = [];
    const codeFenceRe = /```([a-zA-Z0-9_-]*)\n([\s\S]*?)```/g;
    let lastIdx = 0;
    let m;
    while ((m = codeFenceRe.exec(raw)) !== null) {
      if (m.index > lastIdx) blocks.push({ type: 'text', body: raw.slice(lastIdx, m.index) });
      blocks.push({ type: 'code', lang: m[1] || '', body: m[2] || '' });
      lastIdx = codeFenceRe.lastIndex;
    }
    if (lastIdx < raw.length) blocks.push({ type: 'text', body: raw.slice(lastIdx) });

    const fmtInline = (line) => {
      let s = escHtml(line);
      s = s.replace(/`([^`]+)`/g, '<code>$1</code>');
      s = s.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
      s = s.replace(/\*([^*]+)\*/g, '<em>$1</em>');
      return s;
    };

    const out = [];
    for (const blk of blocks) {
      if (blk.type === 'code') {
        out.push(`<pre><code>${escHtml(blk.body)}</code></pre>`);
        continue;
      }
      const lines = blk.body.split('\n');
      let inUl = false;
      const closeUl = () => { if (inUl) { out.push('</ul>'); inUl = false; } };
      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed) { closeUl(); continue; }
        const lm = trimmed.match(/^[-*•]\s+(.+)$/);
        if (lm) {
          if (!inUl) { out.push('<ul>'); inUl = true; }
          out.push(`<li>${fmtInline(lm[1])}</li>`);
        } else {
          closeUl();
          out.push(`<p>${fmtInline(trimmed)}</p>`);
        }
      }
      closeUl();
    }
    return out.join('');
  }

  function avatarSvg(kind) {
    if (kind === 'orbit') {
      return '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="4"/><ellipse cx="12" cy="12" rx="10" ry="4.5" transform="rotate(-28 12 12)"/></svg>';
    }
    if (kind === 'bot') {
      return '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="4" y="7" width="16" height="12" rx="3"/><path d="M12 3v4M9 13h.01M15 13h.01"/></svg>';
    }
    if (kind === 'leaf') {
      return '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M11 20A7 7 0 0 1 4 13c0-5 7-9 16-9 0 9-4 16-9 16Z"/><path d="M4 20l8-8"/></svg>';
    }
    return '<svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor"><path d="M12 2l2.4 7.6L22 12l-7.6 2.4L12 22l-2.4-7.6L2 12l7.6-2.4L12 2z"/></svg>';
  }

  function getHost() {
    return document.querySelector('#ai-agent-sidebar');
  }

  function renderStepsHtml(steps, openByDefault = false) {
    if (!Array.isArray(steps) || !steps.length) return '';
    return `<details class="ag-steps"${openByDefault ? ' open' : ''}>
      <summary>${escHtml(tr('agent.stepsCount', { count: steps.length }))}</summary>
      <div class="ag-step-list">
        ${steps.map(st => {
          const cls = st.running ? '' : (st.ok ? 'ok' : 'err');
          const statusTxt = st.running
            ? tr('agent.stepRunning')
            : (st.ok ? (st.brief || tr('agent.stepDone')) : (st.error || tr('agent.stepFailed')));
          const winTag = st.winId != null ? `<span class="ag-step-win">${escHtml(tr('agent.stepWindow', { winId: st.winId }))}</span>` : '';
          const durTag = typeof st.durationMs === 'number' ? `<span class="ag-step-dur">${st.durationMs}ms</span>` : '';
          return `<div class="ag-step-item ${cls}">
            <span class="ag-step-dot"></span>
            <span class="ag-step-name">${escHtml(st.name || '')}</span>
            ${winTag}
            <span class="ag-step-brief" title="${escHtml(statusTxt)}">${escHtml(statusTxt)}</span>
            ${durTag}
          </div>`;
        }).join('')}
      </div>
    </details>`;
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

  function renderBody() {
    const host = getHost();
    if (!host) return;
    const cfg = state.config || {};
    const name = cfg.assistantName || tr('agent.title');
    const sub = cfg.model ? `${cfg.provider || ''} · ${cfg.model}` : tr('agent.subtitle');

    const headTitle = host.querySelector('.ag-title');
    const headSub = host.querySelector('.ag-sub');
    const headAv = host.querySelector('.ag-avatar');
    if (headTitle) headTitle.textContent = name;
    if (headSub) headSub.textContent = sub;
    if (headAv) headAv.innerHTML = avatarSvg(cfg.assistantAvatar);

    const histPanel = host.querySelector('.ag-sessions');
    const histBtn = host.querySelector('#ag-btn-history');
    if (histPanel) histPanel.classList.toggle('open', state.historyOpen);
    if (histBtn) histBtn.classList.toggle('on', state.historyOpen);

    const sessListEl = host.querySelector('.ag-sessions-list');
    if (sessListEl) {
      sessListEl.innerHTML = state.sessions.length
        ? state.sessions.map(s => `
          <div class="ag-sess-item${s.id === state.currentSessionId ? ' active' : ''}" data-ag-sess="${escHtml(s.id)}">
            <span class="ag-sess-title">${escHtml(s.title || tr('agent.sessionUntitled'))}</span>
            <button type="button" class="ag-sess-del" data-ag-del="${escHtml(s.id)}" title="${escHtml(tr('agent.sessionDelete'))}">×</button>
          </div>`).join('')
        : `<div style="padding:20px;text-align:center;font-size:12px;color:var(--muted)">${escHtml(tr('agent.sessionsEmpty'))}</div>`;
      sessListEl.querySelectorAll('[data-ag-sess]').forEach(row => {
        row.onclick = async (ev) => {
          if (ev.target.closest('[data-ag-del]')) return;
          const sid = row.dataset.agSess;
          const res = await api.agentGetSession?.(sid).catch(() => null);
          if (res?.ok && res.session) {
            state.currentSessionId = res.session.id;
            state.messages = Array.isArray(res.session.messages) ? res.session.messages : [];
            state.historyOpen = false;
            renderBody();
          }
        };
      });
      sessListEl.querySelectorAll('[data-ag-del]').forEach(btn => {
        btn.onclick = async (ev) => {
          ev.stopPropagation();
          const sid = btn.dataset.agDel;
          await api.agentDeleteSession?.(sid).catch(() => null);
          if (state.currentSessionId === sid) {
            state.currentSessionId = '';
            state.messages = [];
          }
          await refreshSessions();
          renderBody();
        };
      });
    }

    const msgBox = host.querySelector('.ag-messages');
    if (msgBox) {
      const chunks = [];
      if (isKeyMissing() && !state.messages.length && !state.running) {
        chunks.push(`<div class="ag-nokey">
          <h4>${escHtml(tr('agent.noKeyTitle'))}</h4>
          <p>${escHtml(tr('agent.noKeyDesc'))}</p>
          <ul class="ag-nokey-steps">
            <li>${escHtml(tr('agent.noKeyStep1'))}</li>
            <li>${escHtml(tr('agent.noKeyStep2'))}</li>
            <li>${escHtml(tr('agent.noKeyStep3'))}</li>
          </ul>
          <div class="ag-nokey-acts">
            <button type="button" class="btn pri sm" id="ag-go-cfg">${escHtml(tr('agent.goConfigure'))}</button>
          </div>
        </div>`);
      } else if (!state.messages.length && !state.running) {
        chunks.push(`<div class="ag-empty">
          <h4>${escHtml(tr('agent.emptyTitle'))}</h4>
          <p>${escHtml(tr('agent.emptyDesc'))}</p>
        </div>`);
      } else {
        for (const m of state.messages) {
          if (m.role === 'user') {
            const att = m.attachedPage?.title || m.attachedPage?.url
              ? `<div class="ag-attached-pill"><span>${escHtml(tr('agent.feedPageAttached', { title: m.attachedPage.title || m.attachedPage.url }))}</span></div>`
              : '';
            chunks.push(`<div class="ag-msg user">${att}<div class="ag-bubble">${escHtml(m.content || '').replace(/\n/g, '<br>')}</div></div>`);
          } else {
            const stepsHtml = renderStepsHtml(m.steps, false);
            const bodyHtml = m.content ? `<div class="ag-bubble">${renderMarkdownSafe(m.content)}</div>` : '';
            const errHtml = m.error ? `<div class="ag-err-box">${escHtml(tr('agent.errorPrefix', { error: m.error }))}</div>` : '';
            const stopHtml = m.stopped ? `<div class="ag-stopped-tag">${escHtml(tr('agent.stoppedNote'))}</div>` : '';
            chunks.push(`<div class="ag-msg assistant">${stepsHtml}${bodyHtml}${errHtml}${stopHtml}</div>`);
          }
        }
        if (state.running) {
          const stepsHtml = renderStepsHtml(state.liveSteps, true);
          const bodyHtml = state.liveText ? `<div class="ag-bubble">${renderMarkdownSafe(state.liveText)}</div>` : '';
          chunks.push(`<div class="ag-msg assistant">${stepsHtml}${bodyHtml}</div>`);
        }
      }
      msgBox.innerHTML = chunks.join('');
      msgBox.querySelector('#ag-go-cfg')?.addEventListener('click', openAgentSettings);
      msgBox.scrollTop = msgBox.scrollHeight;
    }

    const attBar = host.querySelector('.ag-attach-bar');
    if (attBar) {
      const pill = state.attachedPage
        ? `<span class="ag-attached-pill"><span>${escHtml(tr('agent.feedPageAttached', { title: state.attachedPage.title || state.attachedPage.url }))}</span><button type="button" class="ag-attached-rm" id="ag-rm-att" title="${escHtml(tr('agent.feedPageRemove'))}">×</button></span>`
        : '';
      attBar.innerHTML = `<button type="button" class="ag-feed-btn" id="ag-feed-btn" title="${escHtml(tr('agent.feedPageTitle'))}">${escHtml(tr('agent.feedPage'))}</button>${pill}`;
      attBar.querySelector('#ag-feed-btn')?.addEventListener('click', handleFeedCurrentPage);
      attBar.querySelector('#ag-rm-att')?.addEventListener('click', () => {
        state.attachedPage = null;
        renderBody();
      });
    }

    const sendBtn = host.querySelector('#ag-send-btn');
    if (sendBtn) {
      if (state.running) {
        sendBtn.classList.add('stop');
        sendBtn.textContent = tr('agent.stop');
        sendBtn.disabled = false;
      } else {
        sendBtn.classList.remove('stop');
        sendBtn.textContent = tr('agent.send');
        sendBtn.disabled = false;
      }
    }
  }

  async function refreshConfig() {
    const res = await api.agentGetConfig?.().catch(() => null);
    if (res?.ok && res.config) state.config = res.config;
    renderBody();
  }

  async function refreshSessions() {
    const res = await api.agentListSessions?.().catch(() => null);
    if (res?.ok && Array.isArray(res.sessions)) state.sessions = res.sessions;
  }

  async function handleFeedCurrentPage() {
    const res = await api.agentFeedCurrentPage?.().catch(() => null);
    if (res?.ok && res.page?.url) {
      state.attachedPage = res.page;
      renderBody();
    } else if (typeof toast === 'function') {
      toast(res?.error || tr('agent.feedPageEmpty'));
    }
  }

  async function handleSendOrStop() {
    if (state.running) {
      await api.agentStop?.(state.activeRunId).catch(() => null);
      return;
    }
    const host = getHost();
    const input = host?.querySelector('#ag-input');
    const text = String(input?.value || '').trim();
    if (!text) return;
    if (isKeyMissing()) {
      openAgentSettings();
      return;
    }
    const attached = state.attachedPage ? { ...state.attachedPage } : null;
    state.attachedPage = null;
    if (input) { input.value = ''; input.style.height = 'auto'; }

    state.messages.push({
      id: 'local_' + Date.now(),
      role: 'user',
      content: text,
      attachedPage: attached ? { url: attached.url, title: attached.title } : null,
      ts: Date.now(),
    });
    state.running = true;
    state.liveSteps = [];
    state.liveText = '';
    state.liveError = '';
    renderBody();

    const res = await api.agentSendMessage?.({
      sessionId: state.currentSessionId || undefined,
      text,
      attachedPage: attached,
    }).catch(err => ({ ok: false, error: err?.message || 'Request failed' }));

    state.running = false;
    state.activeRunId = '';
    if (res?.sessionId) state.currentSessionId = res.sessionId;
    state.messages.push({
      id: 'local_a_' + Date.now(),
      role: 'assistant',
      content: res?.content || state.liveText || '',
      steps: res?.steps || state.liveSteps || [],
      error: res?.ok ? '' : (res?.error || ''),
      stopped: Boolean(res?.stopped),
      ts: Date.now(),
    });
    state.liveSteps = [];
    state.liveText = '';
    await refreshSessions();
    renderBody();
  }

  function handleAgentEvent(ev) {
    if (!ev || !ev.type) return;
    if (ev.type === 'start') {
      state.activeRunId = ev.runId || '';
      state.running = true;
      renderBody();
    } else if (ev.type === 'delta') {
      state.liveText += String(ev.text || '');
      renderBody();
    } else if (ev.type === 'tool_start') {
      state.liveSteps.push({
        toolCallId: ev.toolCallId,
        name: ev.name,
        winId: ev.winId ?? null,
        running: true,
      });
      renderBody();
    } else if (ev.type === 'tool_end') {
      const hit = state.liveSteps.find(x => x.toolCallId === ev.toolCallId);
      if (hit) {
        hit.running = false;
        hit.ok = Boolean(ev.ok);
        hit.winId = ev.winId ?? hit.winId;
        hit.brief = ev.brief || '';
        hit.error = ev.error || '';
        hit.durationMs = ev.durationMs;
      }
      renderBody();
    }
  }

  function buildShell() {
    const host = getHost();
    if (!host || host.dataset.ready === '1') return;
    host.dataset.ready = '1';
    host.innerHTML = `
      <div class="ag-head">
        <div class="ag-brand">
          <span class="ag-avatar">${avatarSvg('spark')}</span>
          <div class="ag-brand-meta">
            <span class="ag-title">${escHtml(tr('agent.title'))}</span>
            <span class="ag-sub">${escHtml(tr('agent.subtitle'))}</span>
          </div>
        </div>
        <div class="ag-head-acts">
          <button type="button" class="ag-icon-btn" id="ag-btn-new" title="${escHtml(tr('agent.newChat'))}">+</button>
          <button type="button" class="ag-icon-btn" id="ag-btn-history" title="${escHtml(tr('agent.history'))}">☰</button>
          <button type="button" class="ag-icon-btn" id="ag-btn-settings" title="${escHtml(tr('agent.settings'))}">⚙</button>
          <button type="button" class="ag-icon-btn" id="ag-btn-close" title="${escHtml(tr('agent.close'))}">×</button>
        </div>
      </div>
      <div class="ag-body">
        <div class="ag-sessions">
          <div class="ag-sessions-hd">
            <span>${escHtml(tr('agent.sessionsTitle'))}</span>
            <button type="button" class="ag-icon-btn" id="ag-btn-hist-close">×</button>
          </div>
          <div class="ag-sessions-list"></div>
        </div>
        <div class="ag-messages"></div>
      </div>
      <div class="ag-foot">
        <div class="ag-attach-bar"></div>
        <div class="ag-compose">
          <textarea class="ag-input" id="ag-input" rows="1" placeholder="${escHtml(tr('agent.inputPlaceholder'))}"></textarea>
          <button type="button" class="ag-send-btn" id="ag-send-btn">${escHtml(tr('agent.send'))}</button>
        </div>
      </div>
    `;
    host.querySelector('#ag-btn-new')?.addEventListener('click', () => {
      if (state.running) return;
      state.currentSessionId = '';
      state.messages = [];
      state.attachedPage = null;
      state.historyOpen = false;
      renderBody();
      host.querySelector('#ag-input')?.focus();
    });
    host.querySelector('#ag-btn-history')?.addEventListener('click', async () => {
      state.historyOpen = !state.historyOpen;
      if (state.historyOpen) await refreshSessions();
      renderBody();
    });
    host.querySelector('#ag-btn-hist-close')?.addEventListener('click', () => {
      state.historyOpen = false;
      renderBody();
    });
    host.querySelector('#ag-btn-settings')?.addEventListener('click', openAgentSettings);
    host.querySelector('#ag-btn-close')?.addEventListener('click', close);
    host.querySelector('#ag-send-btn')?.addEventListener('click', handleSendOrStop);
    const input = host.querySelector('#ag-input');
    if (input) {
      input.addEventListener('input', () => {
        input.style.height = 'auto';
        input.style.height = Math.min(110, input.scrollHeight) + 'px';
      });
      input.addEventListener('keydown', (ev) => {
        if (ev.key === 'Enter' && !ev.shiftKey && !ev.isComposing) {
          ev.preventDefault();
          handleSendOrStop();
        }
      });
    }
  }

  async function open() {
    buildShell();
    state.open = true;
    const host = getHost();
    if (host) host.classList.add('open');
    document.querySelector('#at-ai-agent')?.classList.add('active');
    if (typeof layoutViews === 'function') layoutViews();
    await Promise.all([refreshConfig(), refreshSessions()]);
    renderBody();
    setTimeout(() => host?.querySelector('#ag-input')?.focus(), 120);
  }

  function close() {
    state.open = false;
    state.historyOpen = false;
    const host = getHost();
    if (host) host.classList.remove('open');
    document.querySelector('#at-ai-agent')?.classList.remove('active');
    if (typeof layoutViews === 'function') layoutViews();
  }

  function toggle() {
    if (state.open) close();
    else open();
  }

  function init() {
    buildShell();
    const btn = document.querySelector('#at-ai-agent');
    if (btn) {
      btn.innerHTML = avatarSvg('spark');
      btn.onclick = () => toggle();
    }
    if (!state.unsubEvent && typeof api?.onAgentEvent === 'function') {
      state.unsubEvent = api.onAgentEvent(handleAgentEvent);
    }
    refreshConfig().catch(() => {});
  }

  window.panvoAgentSidebar = {
    init,
    open,
    close,
    toggle,
    isOpen: () => state.open,
    refreshConfig,
  };
})();

// Lightweight Main-Window Host Controller for Built-in AI Panel (runs in src/index.html)
(() => {
  'use strict';

  const hostState = {
    enabled: false,
    open: false,
    config: null,
  };

  function tr(key, vars) {
    return typeof t === 'function' ? t(key, vars) : key;
  }

  function topbarSparkIcon() {
    return '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9L12 3z"/><path d="M19 16l.8 2.2L22 19l-2.2.8L19 22l-.8-2.2L16 19l2.2-.8L19 16z"/></svg>';
  }

  function openAgentSettings() {
    if (typeof openSystem === 'function') {
      setTab = 'ai';
      setSubPage = 'ai-agent';
      openSystem('settings');
    }
  }

  async function refreshLocalConfig() {
    const res = await api.agentGetConfig?.();
    if (res?.config) {
      hostState.config = res.config;
      hostState.enabled = res.config.enabled !== false;
      document.querySelector('#at-ai-agent')?.classList.toggle('active', hostState.enabled);
    }
    return hostState.config;
  }

  const open = () => api.agentPanelAction?.('open');
  const minimize = () => api.agentPanelAction?.('minimize');
  const close = () => api.agentPanelAction?.('close');
  const toggle = () => api.agentPanelAction?.('toggle');

  function init() {
    const btn = document.querySelector('#at-ai-agent');
    if (btn) {
      btn.innerHTML = topbarSparkIcon();
      btn.onclick = () => toggle();
    }
    api.onAgentHostState?.((st) => {
      hostState.enabled = Boolean(st?.enabled);
      hostState.open = Boolean(st?.open);
      document.querySelector('#at-ai-agent')?.classList.toggle('active', hostState.enabled);
    });
    api.onAgentOpenSettings?.(() => openAgentSettings());
    api.onAgentNotifyReply?.(() => {
      const name = hostState.config?.assistantName || tr('agent.title');
      if (typeof toast === 'function') toast(tr('agent.notifyReplyReady', { name }));
    });
    refreshLocalConfig()
      .then(() => api.agentPanelAction?.('get-state'))
      .catch(() => {});
    document.addEventListener('pointerdown', (ev) => {
      if (!hostState.open) return;
      if (ev.target?.closest?.('#at-ai-agent')) return;
      minimize();
    }, true);
  }

  window.panvoAgentSidebar = {
    init,
    open,
    minimize,
    close,
    toggle,
    isOpen: () => hostState.open,
    getAvoidRect: () => null,
    refreshConfig: () => {
      api.agentPanelAction?.('refresh-config');
      return refreshLocalConfig();
    },
  };
})();

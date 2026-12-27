// Bootstrapper for native WebContentsView AI Assistant Panel (src/agent-panel.html)
(() => {
  'use strict';

  const core = window.PanvoI18nCore || {};
  let catalog = {};

  function resolveLocale(lang) {
    if (lang === 'en-US' || lang === 'zh-TW' || lang === 'zh-CN') return lang;
    const nav = String(navigator.language || 'zh-CN').toLowerCase();
    if (nav.startsWith('zh-tw') || nav.startsWith('zh-hk') || nav.includes('hant')) return 'zh-TW';
    if (nav.startsWith('en')) return 'en-US';
    return 'zh-CN';
  }

  function applyTheme(theme) {
    const dark = theme === 'dark' || (theme !== 'light' && window.matchMedia?.('(prefers-color-scheme: dark)').matches);
    document.body.classList.toggle('dark', Boolean(dark));
  }

  window.esc = function esc(s) {
    return String(s ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  };

  window.t = function t(key, vars) {
    const raw = core.resolveMessage ? core.resolveMessage(catalog, key, vars) : undefined;
    if (typeof raw === 'string') return raw;
    const parts = String(key || '').split('.');
    let cur = catalog;
    for (const p of parts) {
      if (cur && typeof cur === 'object' && p in cur) cur = cur[p];
      else { cur = undefined; break; }
    }
    if (typeof cur !== 'string') return key;
    if (!vars || typeof vars !== 'object') return cur;
    return cur.replace(/\{([a-zA-Z0-9_]+)\}/g, (_, k) => (k in vars ? String(vars[k]) : `{${k}}`));
  };

  window.toast = function toast(msg) {
    let el = document.getElementById('ag-panel-toast');
    if (!el) {
      el = document.createElement('div');
      el.id = 'ag-panel-toast';
      el.className = 'ag-panel-toast';
      document.body.appendChild(el);
    }
    el.textContent = String(msg || '');
    el.classList.add('show');
    clearTimeout(el._t);
    el._t = setTimeout(() => el.classList.remove('show'), 2200);
  };

  async function loadLocale(lang) {
    const loc = resolveLocale(lang);
    document.documentElement.lang = loc;
    if (core.isRtlLocale?.(loc)) document.documentElement.dir = 'rtl';
    else document.documentElement.dir = 'ltr';
    try {
      const resp = await fetch(`locales/${loc}.json`);
      if (resp.ok) catalog = await resp.json();
    } catch {}
  }

  async function boot() {
    if (window.api?.platform === 'win32') document.body.classList.add('platform-win');
    let prefs = {};
    try { prefs = await window.api?.agentGetUiPrefs?.() || {}; } catch {}
    applyTheme(prefs.theme || 'auto');
    let curLang = resolveLocale(prefs.lang || 'system');
    await loadLocale(prefs.lang || 'system');
    window.api?.onAgentConfigUpdated?.(() => {
      window.api?.agentGetUiPrefs?.().then((next) => {
        if (!next) return;
        applyTheme(next.theme || 'auto');
        const nextLoc = resolveLocale(next.lang || 'system');
        const langChanged = nextLoc !== curLang;
        if (langChanged) {
          curLang = nextLoc;
          loadLocale(next.lang || 'system').then(() => window.panvoAgentSidebar?.refreshConfigLocal?.(true));
        } else {
          window.panvoAgentSidebar?.refreshConfigLocal?.(false);
        }
      }).catch(() => {});
    });
    window.matchMedia?.('(prefers-color-scheme: dark)').addEventListener('change', () => {
      window.api?.agentGetUiPrefs?.().then(cur => applyTheme(cur?.theme || 'auto')).catch(() => {});
    });
    window.panvoAgentSidebar?.initPanel?.();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
})();

// Panvo Built-in AI Personal Assistant — Slash Command Controller
(() => {
  'use strict';

  function getCommands(tr) {
    return [
      {
        cmd: '/summarize',
        icon: 'doc',
        title: tr('agent.sugSummarizeTitle'),
        desc: tr('agent.sugSummarizeDesc'),
        action: 'prompt',
        feed: 'current',
        prompt: tr('agent.slashPromptSummarize'),
      },
      {
        cmd: '/translate',
        icon: 'translate',
        title: tr('agent.slashTransTitle'),
        desc: tr('agent.slashTransDesc'),
        action: 'prompt',
        feed: 'current',
        prompt: tr('agent.slashPromptTranslate'),
      },
      {
        cmd: '/extract',
        icon: 'list',
        title: tr('agent.sugExtractTitle'),
        desc: tr('agent.sugExtractDesc'),
        action: 'prompt',
        feed: 'current',
        prompt: tr('agent.slashPromptExtract'),
      },
      {
        cmd: '/compare',
        icon: 'compare',
        title: tr('agent.slashCompareTitle'),
        desc: tr('agent.slashCompareDesc'),
        action: 'compare',
        prompt: tr('agent.slashPromptCompare'),
      },
      {
        cmd: '/open',
        icon: 'globe',
        title: tr('agent.sugOpenTitle'),
        desc: tr('agent.sugOpenDesc'),
        action: 'fill',
        template: tr('agent.slashTemplateOpen'),
      },
      {
        cmd: '/export',
        icon: 'export',
        title: tr('agent.slashExportTitle'),
        desc: tr('agent.slashExportDesc'),
        action: 'export',
      },
      {
        cmd: '/clear',
        icon: 'trash',
        title: tr('agent.slashClearTitle'),
        desc: tr('agent.slashClearDesc'),
        action: 'clear',
      },
    ];
  }

  function filterCommands(commands, rawInput) {
    const val = String(rawInput || '');
    if (!val.startsWith('/')) return [];
    if (/[\s\r\n]/.test(val)) return [];
    const q = val.slice(1).trim().toLowerCase();
    if (!q) return commands;
    return commands.filter((it) => {
      const hay = `${it.cmd} ${it.title || ''} ${it.desc || ''}`.toLowerCase();
      return hay.includes(q);
    });
  }

  function createSlashController({ input, menuEl, ui, tr, escHtml, callbacks = {} }) {
    let open = false;
    let items = [];
    let activeIdx = 0;
    let composing = false;
    let lastCompEnd = 0;
    if (input && typeof input.addEventListener === 'function') {
      input.addEventListener('compositionstart', () => { composing = true; });
      input.addEventListener('compositionend', () => { composing = false; lastCompEnd = Date.now(); });
    }
    const isSlashIme = (ev) => Boolean(ev?.isComposing || ev?.keyCode === 229 || composing || (Date.now() - lastCompEnd < 50));

    function render() {
      if (!menuEl) return;
      if (!open || !items.length) {
        menuEl.classList.remove('open');
        menuEl.innerHTML = '';
        return;
      }
      const renderer = ui?.();
      if (!renderer || typeof renderer.renderSlashMenu !== 'function') return;
      menuEl.innerHTML = renderer.renderSlashMenu(items, activeIdx, tr, escHtml);
      menuEl.classList.add('open');
    }

    function close() {
      if (!open && !menuEl?.classList?.contains('open')) return;
      open = false;
      items = [];
      activeIdx = 0;
      render();
    }

    function updateFromInput() {
      if (!input) return;
      const val = String(input.value || '');
      if (!val.startsWith('/') || /[\s\r\n]/.test(val)) {
        close();
        return;
      }
      const all = getCommands(tr);
      items = filterCommands(all, val);
      if (!items.length) {
        close();
        return;
      }
      open = true;
      if (activeIdx >= items.length) activeIdx = 0;
      render();
    }

    function openPicker() {
      if (!input) return;
      input.value = '/';
      input.focus();
      activeIdx = 0;
      updateFromInput();
    }

    async function executeItem(item) {
      if (!item) return;
      close();
      if (input) {
        input.value = '';
        input.style.height = 'auto';
      }
      if (item.action === 'clear') {
        callbacks.onClear?.();
        return;
      }
      if (item.action === 'export') {
        await callbacks.onExport?.();
        return;
      }
      if (item.action === 'fill') {
        if (input) {
          input.value = item.template || '';
          input.focus();
          input.dispatchEvent(new Event('input', { bubbles: true }));
        }
        return;
      }
      if (item.action === 'compare') {
        await callbacks.onCompare?.(item.prompt || '');
        return;
      }
      if (item.action === 'prompt') {
        await callbacks.onPrompt?.(item);
      }
    }

    function handleKeydown(ev) {
      if (!open || !items.length) return false;
      if (ev.key === 'ArrowDown') {
        ev.preventDefault();
        activeIdx = (activeIdx + 1) % items.length;
        render();
        return true;
      }
      if (ev.key === 'ArrowUp') {
        ev.preventDefault();
        activeIdx = (activeIdx - 1 + items.length) % items.length;
        render();
        return true;
      }
      if (ev.key === 'Escape') {
        ev.preventDefault();
        close();
        return true;
      }
      if ((ev.key === 'Enter' || ev.key === 'Tab') && !ev.shiftKey && !ev.isComposing && !isSlashIme(ev)) {
        ev.preventDefault();
        executeItem(items[activeIdx] || items[0]);
        return true;
      }
      return false;
    }

    if (menuEl && menuEl.dataset.slashWired !== '1') {
      menuEl.dataset.slashWired = '1';
      menuEl.addEventListener('mousedown', (ev) => {
        if (ev.target?.closest?.('[data-sug-idx]')) ev.preventDefault();
      });
      menuEl.addEventListener('click', (ev) => {
        const btn = ev.target?.closest?.('[data-sug-idx]');
        if (!btn) return;
        const idx = Number(btn.dataset.sugIdx);
        executeItem(items[idx]);
      });
    }

    return {
      isOpen: () => open,
      updateFromInput,
      openPicker,
      close,
      handleKeydown,
      executeItem,
    };
  }

  const exported = {
    getCommands,
    filterCommands,
    createSlashController,
  };

  if (typeof window !== 'undefined') window.PanvoAgentSlash = exported;
  if (typeof module !== 'undefined' && module.exports) module.exports = exported;
})();

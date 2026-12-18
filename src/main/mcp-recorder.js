'use strict';

// User Action Recording & DOM Mutation Observer scripts for Panvo MCP.
// Runs entirely inside the target page with zero external dependencies and
// communicates via polled window globals so it works on any website regardless of CSP.

function buildRecorderInjectScript() {
  return `(() => {
    if (window.__panvoRecCleanup) {
      try { window.__panvoRecCleanup(); } catch {}
    }
    window.__panvoRecEvents = [];
    const MAX = 300;
    const push = (ev) => {
      if (window.__panvoRecEvents.length >= MAX) window.__panvoRecEvents.shift();
      window.__panvoRecEvents.push({ ...ev, ts: Date.now(), url: location.href });
    };
    const describeEl = (el) => {
      if (!el || el.nodeType !== 1) return null;
      const tag = el.tagName.toLowerCase();
      const id = el.id ? '#' + CSS.escape(el.id) : '';
      const testId = el.getAttribute('data-testid') || el.getAttribute('data-test') || '';
      const aria = el.getAttribute('aria-label') || '';
      const name = el.getAttribute('name') || '';
      const placeholder = el.getAttribute('placeholder') || '';
      const role = el.getAttribute('role') || '';
      const text = (el.innerText || el.value || '').replace(/\\s+/g, ' ').trim().slice(0, 80);
      let css = id;
      if (!css && testId) css = '[data-testid="' + testId.replace(/"/g, '\\\\"') + '"]';
      if (!css && name) css = tag + '[name="' + name.replace(/"/g, '\\\\"') + '"]';
      if (!css && aria) css = tag + '[aria-label="' + aria.replace(/"/g, '\\\\"') + '"]';
      if (!css && placeholder) css = tag + '[placeholder="' + placeholder.replace(/"/g, '\\\\"') + '"]';
      if (!css) {
        const cls = (typeof el.className === 'string' ? el.className.trim().split(/\\s+/).filter(Boolean).slice(0, 2) : []);
        css = tag + (cls.length ? '.' + cls.map(c => CSS.escape(c)).join('.') : '');
      }
      return { tag, css, text, ariaLabel: aria, role, placeholder, name, testId };
    };
    const onClick = (e) => {
      const target = e.target?.closest?.('a,button,input,textarea,select,[role="button"],[role="link"],[role="tab"],[role="menuitem"]') || e.target;
      const loc = describeEl(target);
      if (loc) push({ type: 'click', locator: loc });
    };
    let inputTimer = null;
    let lastInputTarget = null;
    const flushInput = () => {
      if (!lastInputTarget) return;
      const el = lastInputTarget;
      lastInputTarget = null;
      const loc = describeEl(el);
      if (!loc) return;
      const val = el.isContentEditable ? (el.innerText || '') : (el.value ?? '');
      push({ type: 'input', locator: loc, value: String(val).slice(0, 2000) });
    };
    const onInput = (e) => {
      lastInputTarget = e.target;
      clearTimeout(inputTimer);
      inputTimer = setTimeout(flushInput, 450);
    };
    const onChange = (e) => {
      if (e.target?.tagName === 'SELECT' || e.target?.type === 'checkbox' || e.target?.type === 'radio') {
        const loc = describeEl(e.target);
        if (loc) push({ type: 'change', locator: loc, value: e.target.type === 'checkbox' ? !!e.target.checked : e.target.value });
      }
    };
    const onKeyDown = (e) => {
      if (['Enter', 'Escape', 'Tab'].includes(e.key) || e.metaKey || e.ctrlKey) {
        if (e.key === 'Enter') flushInput();
        const mods = [];
        if (e.metaKey) mods.push('Meta');
        if (e.ctrlKey) mods.push('Control');
        if (e.altKey) mods.push('Alt');
        if (e.shiftKey && mods.length) mods.push('Shift');
        const key = mods.length ? mods.join('+') + '+' + e.key : e.key;
        if (!['Meta+Meta', 'Control+Control'].includes(key)) {
          push({ type: 'key', key });
        }
      }
    };
    document.addEventListener('click', onClick, true);
    document.addEventListener('input', onInput, true);
    document.addEventListener('change', onChange, true);
    document.addEventListener('keydown', onKeyDown, true);
    window.__panvoRecDrain = () => {
      flushInput();
      const list = window.__panvoRecEvents || [];
      window.__panvoRecEvents = [];
      return list;
    };
    window.__panvoRecCleanup = () => {
      clearTimeout(inputTimer);
      flushInput();
      document.removeEventListener('click', onClick, true);
      document.removeEventListener('input', onInput, true);
      document.removeEventListener('change', onChange, true);
      document.removeEventListener('keydown', onKeyDown, true);
      const rest = window.__panvoRecEvents || [];
      window.__panvoRecEvents = [];
      delete window.__panvoRecCleanup;
      delete window.__panvoRecDrain;
      return rest;
    };
    return true;
  })()`;
}

function buildMutationObserverScript() {
  return `(() => {
    if (window.__panvoDomObsActive) return true;
    window.__panvoDomObsActive = true;
    window.__panvoDomChanges = { count: 0, lastAt: 0, sample: '' };
    const obs = new MutationObserver((muts) => {
      window.__panvoDomChanges.count += muts.length;
      window.__panvoDomChanges.lastAt = Date.now();
      for (const m of muts) {
        if (m.addedNodes && m.addedNodes.length) {
          const txt = (m.addedNodes[0].textContent || '').replace(/\\s+/g, ' ').trim();
          if (txt) { window.__panvoDomChanges.sample = txt.slice(0, 120); break; }
        }
      }
    });
    if (document.body) {
      obs.observe(document.body, { childList: true, subtree: true, characterData: true });
    }
    window.__panvoDomObsDrain = () => {
      const c = window.__panvoDomChanges || { count: 0, lastAt: 0, sample: '' };
      window.__panvoDomChanges = { count: 0, lastAt: 0, sample: '' };
      return c;
    };
    return true;
  })()`;
}

function substituteVars(str, variables) {
  if (typeof str !== 'string' || !variables || typeof variables !== 'object') return str;
  return str.replace(/\{\{\s*([a-zA-Z0-9_.-]+)\s*\}\}/g, (_, k) =>
    variables[k] !== undefined ? String(variables[k]) : `{{${k}}}`
  );
}

module.exports = {
  buildRecorderInjectScript,
  buildMutationObserverScript,
  substituteVars,
};

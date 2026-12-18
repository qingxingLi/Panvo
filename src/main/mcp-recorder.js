'use strict';

// User Action Recording & DOM Mutation Observer scripts for Panvo MCP.
// Runs entirely inside the target page with zero external dependencies and
// communicates via polled window globals so it works on any website regardless of CSP.

function buildRecorderInjectScript() {
  return `(() => {
    if (window.__panvoRecActive) return true;
    window.__panvoRecActive = true;
    window.__panvoRecEvents = window.__panvoRecEvents || [];
    const MAX = 300;
    const isUnique = (sel) => {
      if (!sel) return false;
      try { return document.querySelectorAll(sel).length === 1; } catch { return false; }
    };
    const buildUniquePath = (el) => {
      const parts = [];
      let cur = el;
      let depth = 0;
      while (cur && cur.nodeType === 1 && depth < 8) {
        const tag = cur.tagName.toLowerCase();
        if (cur.id) {
          const idSel = '#' + CSS.escape(cur.id);
          if (isUnique(idSel)) { parts.unshift(idSel); break; }
        }
        let seg = tag;
        if (cur.parentElement) {
          const sibs = Array.from(cur.parentElement.children).filter(c => c.tagName === cur.tagName);
          if (sibs.length > 1) {
            seg += ':nth-of-type(' + (sibs.indexOf(cur) + 1) + ')';
          }
        }
        parts.unshift(seg);
        const candidate = parts.join(' > ');
        if (isUnique(candidate)) return candidate;
        cur = cur.parentElement;
        depth++;
      }
      return parts.join(' > ');
    };
    const getLabelText = (el) => {
      if (!el) return '';
      if (el.id) {
        const lbl = document.querySelector('label[for="' + CSS.escape(el.id) + '"]');
        if (lbl) return (lbl.innerText || lbl.textContent || '').replace(/\\s+/g, ' ').trim().slice(0, 80);
      }
      const wrap = el.closest?.('label');
      if (wrap) return (wrap.innerText || wrap.textContent || '').replace(/\\s+/g, ' ').trim().slice(0, 80);
      return '';
    };
    const describeEl = (el) => {
      if (!el || el.nodeType !== 1) return null;
      const tag = el.tagName.toLowerCase();
      const inputType = tag === 'input' ? String(el.type || 'text').toLowerCase() : '';
      const id = el.id ? String(el.id) : '';
      const testId = el.getAttribute('data-testid') || el.getAttribute('data-test') || '';
      const aria = el.getAttribute('aria-label') || '';
      const name = el.getAttribute('name') || '';
      const placeholder = el.getAttribute('placeholder') || '';
      const role = el.getAttribute('role') || '';
      const valueAttr = (inputType === 'checkbox' || inputType === 'radio') ? String(el.getAttribute('value') ?? el.value ?? '') : '';
      const labelText = getLabelText(el);
      const text = (el.innerText || (inputType === 'submit' || inputType === 'button' ? el.value : '') || '').replace(/\\s+/g, ' ').trim().slice(0, 80);

      let css = '';
      const trySel = (s) => { if (!css && s && isUnique(s)) css = s; };
      if (id) trySel('#' + CSS.escape(id));
      if (testId) trySel('[data-testid="' + testId.replace(/"/g, '\\\\"') + '"]');
      if (name && valueAttr) trySel(tag + '[name="' + name.replace(/"/g, '\\\\"') + '"][value="' + valueAttr.replace(/"/g, '\\\\"') + '"]');
      if (name) trySel(tag + '[name="' + name.replace(/"/g, '\\\\"') + '"]');
      if (aria) trySel(tag + '[aria-label="' + aria.replace(/"/g, '\\\\"') + '"]');
      if (placeholder) trySel(tag + '[placeholder="' + placeholder.replace(/"/g, '\\\\"') + '"]');
      if (!css) css = buildUniquePath(el);

      let nth = 0;
      try {
        const all = Array.from(document.querySelectorAll(css));
        const idx = all.indexOf(el);
        if (idx >= 0) nth = idx;
      } catch {}

      return { tag, inputType, css, id, text, labelText, ariaLabel: aria, role, placeholder, name, valueAttr, testId, nth };
    };
    const isTextEditable = (el) => {
      if (!el || el.nodeType !== 1) return false;
      if (el.isContentEditable) return true;
      const tag = el.tagName.toLowerCase();
      if (tag === 'textarea') return true;
      if (tag === 'input') {
        const t = String(el.type || 'text').toLowerCase();
        return !['checkbox', 'radio', 'button', 'submit', 'reset', 'file', 'image', 'range', 'color'].includes(t);
      }
      return false;
    };
    const push = (ev) => {
      if (window.__panvoRecEvents.length >= MAX) window.__panvoRecEvents.shift();
      window.__panvoRecEvents.push({ ...ev, ts: Date.now(), url: location.href });
    };
    let lastClickKey = '';
    let lastClickAt = 0;
    const onClick = (e) => {
      let target = e.target?.closest?.('a,button,input,textarea,select,label,[role="button"],[role="link"],[role="tab"],[role="menuitem"]') || e.target;
      if (!target || target.nodeType !== 1) return;
      // Clicking a <label> with a linked control triggers a synthetic click on the control; skip the label to avoid double-clicking a checkbox/radio.
      if (target.tagName.toLowerCase() === 'label' && target.control) return;
      // Skip click on <select>/<option> (handled cleanly by select step on change)
      const tag = target.tagName.toLowerCase();
      if (tag === 'select' || tag === 'option') return;
      // Skip click on text inputs if immediately followed by typing (handled by type step, which clicks/focuses before typing)
      if (isTextEditable(target)) return;
      const loc = describeEl(target);
      if (!loc) return;
      const key = loc.css + '|' + loc.nth;
      const now = Date.now();
      if (key === lastClickKey && now - lastClickAt < 120) return;
      lastClickKey = key;
      lastClickAt = now;
      push({ type: 'click', locator: loc });
    };
    const onInput = (e) => {
      const el = e.target;
      if (!isTextEditable(el)) return;
      const loc = describeEl(el);
      if (!loc) return;
      const val = el.isContentEditable ? (el.innerText || '') : (el.value ?? '');
      const strVal = String(val).slice(0, 2000);
      const list = window.__panvoRecEvents;
      const prev = list.length ? list[list.length - 1] : null;
      if (prev && prev.type === 'type' && prev.locator?.css === loc.css && prev.url === location.href) {
        prev.value = strVal;
        prev.ts = Date.now();
        return;
      }
      push({ type: 'type', locator: loc, value: strVal });
    };
    const onChange = (e) => {
      const el = e.target;
      if (!el || el.nodeType !== 1) return;
      if (el.tagName.toLowerCase() === 'select') {
        const loc = describeEl(el);
        if (loc) push({ type: 'select', locator: loc, value: String(el.value ?? '') });
      }
    };
    const onKeyDown = (e) => {
      if (['Enter', 'Escape', 'Tab'].includes(e.key) || e.metaKey || e.ctrlKey) {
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
      const list = window.__panvoRecEvents || [];
      window.__panvoRecEvents = [];
      return list;
    };
    window.__panvoRecCleanup = () => {
      document.removeEventListener('click', onClick, true);
      document.removeEventListener('input', onInput, true);
      document.removeEventListener('change', onChange, true);
      document.removeEventListener('keydown', onKeyDown, true);
      const rest = window.__panvoRecEvents || [];
      window.__panvoRecEvents = [];
      window.__panvoRecActive = false;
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
    const emptyState = () => ({ count: 0, lastAt: 0, sample: '', samples: [], formEvents: [] });
    window.__panvoDomChanges = emptyState();
    const pushSample = (raw) => {
      const s = String(raw || '').replace(/\\s+/g, ' ').trim().slice(0, 120);
      if (!s) return;
      window.__panvoDomChanges.sample = s;
      const arr = window.__panvoDomChanges.samples;
      if (arr[arr.length - 1] !== s) {
        arr.push(s);
        if (arr.length > 10) arr.shift();
      }
    };
    const obs = new MutationObserver((muts) => {
      window.__panvoDomChanges.count += muts.length;
      window.__panvoDomChanges.lastAt = Date.now();
      for (const m of muts) {
        if (m.type === 'childList' && m.addedNodes && m.addedNodes.length) {
          for (const node of m.addedNodes) {
            const txt = (node.innerText || node.textContent || '').replace(/\\s+/g, ' ').trim();
            if (txt) { pushSample(txt); break; }
          }
        } else if (m.type === 'characterData' && m.target) {
          const txt = (m.target.textContent || '').replace(/\\s+/g, ' ').trim();
          if (txt) pushSample(txt);
        } else if (m.type === 'attributes' && m.target && m.target.nodeType === 1) {
          const cs = getComputedStyle(m.target);
          if (cs.display !== 'none' && cs.visibility !== 'hidden') {
            const txt = (m.target.innerText || m.target.textContent || '').replace(/\\s+/g, ' ').trim();
            if (txt) pushSample(txt);
          }
        }
      }
    });
    const root = document.body || document.documentElement;
    if (root) {
      obs.observe(root, {
        childList: true,
        subtree: true,
        characterData: true,
        attributes: true,
        attributeFilter: ['style', 'class', 'hidden', 'aria-hidden', 'disabled', 'open', 'data-state'],
      });
    }
    const onFormChange = (e) => {
      const el = e.target;
      if (!el || el.nodeType !== 1) return;
      const tag = el.tagName.toLowerCase();
      if (tag === 'input' || tag === 'textarea' || tag === 'select' || el.isContentEditable) {
        const label = el.getAttribute('name') || el.id || tag;
        const inputType = String(el.type || tag).toLowerCase();
        const isCheck = inputType === 'checkbox' || inputType === 'radio';
        const val = isCheck ? (el.checked ? 'checked' : 'unchecked') : 'updated';
        const sample = label + ': ' + val;
        window.__panvoDomChanges.lastAt = Date.now();
        pushSample(sample);
        const fe = {
          event: e.type,
          target: label,
          inputType,
          ...(isCheck ? { checked: !!el.checked } : { valueLen: String(el.isContentEditable ? (el.innerText || '') : (el.value ?? '')).length }),
          sample,
          ts: Date.now(),
        };
        window.__panvoDomChanges.formEvents.push(fe);
        if (window.__panvoDomChanges.formEvents.length > 20) window.__panvoDomChanges.formEvents.shift();
      }
    };
    document.addEventListener('input', onFormChange, true);
    document.addEventListener('change', onFormChange, true);
    window.__panvoDomObsDrain = () => {
      const c = window.__panvoDomChanges || emptyState();
      window.__panvoDomChanges = emptyState();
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

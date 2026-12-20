'use strict';

// Accessibility Tree + Stable Ref Snapshot & Diff Engine for Panvo MCP.
// Builds Playwright-style AX snapshots with deterministic refs (e1, e2, ...),
// resolves refs directly via CDP DOM.scrollIntoViewIfNeeded + DOM.getBoxModel,
// computes structural diffs between consecutive snapshots, and detects dangerous actions.

const INTERACTIVE_ROLES = new Set([
  'button', 'link', 'textbox', 'searchbox', 'combobox', 'listbox', 'option',
  'checkbox', 'radio', 'switch', 'tab', 'menuitem', 'menuitemcheckbox',
  'menuitemradio', 'slider', 'spinbutton', 'treeitem', 'gridcell',
]);

const STRUCTURAL_ROLES = new Set([
  'heading', 'dialog', 'alertdialog', 'alert', 'navigation', 'main', 'form',
  'region', 'banner', 'complementary', 'contentinfo', 'search', 'img', 'table',
  'tabpanel', 'status',
]);

const DANGEROUS_PATTERNS = [
  /\b(delete|remove|destroy|drop|purge|erase|revoke|terminate|deactivate|close account|unsubscribe)\b/i,
  /\b(pay|pay now|checkout|purchase|buy now|place order|confirm order|complete payment|transfer|wire|send money)\b/i,
  /\b(submit|confirm|publish|deploy|merge|send|post)\b/i,
  /(永久删除|删除|清空|移除|注销|吊销|解绑|付款|支付|立即支付|去结算|结算|提交订单|确认下单|下单|转账|汇款|确认提交|提交表单|发布|群发)/,
];

function isDangerousAction(toolName, targetMeta = null, args = {}) {
  if (args.requireConfirm === true) {
    return {
      dangerous: true,
      reason: args.confirmReason || 'AI 主动请求你确认此操作',
      label: targetMeta?.name || args.ref || args.selector || toolName,
    };
  }
  if (toolName !== 'browser_click') return { dangerous: false };
  const text = [
    targetMeta?.name || '',
    targetMeta?.description || '',
    targetMeta?.value || '',
    targetMeta?.selector || '',
    args.selector || '',
  ].join(' ').trim();

  if (!text && !targetMeta?.isSubmit) return { dangerous: false };

  const role = String(targetMeta?.role || '').toLowerCase();
  const isActionRole = !role || role === 'button' || role === 'link' || role === 'menuitem' || role === 'generic' || targetMeta?.isSubmit;
  if (!isActionRole) return { dangerous: false };

  for (const re of DANGEROUS_PATTERNS) {
    const m = text.match(re);
    if (m) {
      return {
        dangerous: true,
        reason: `检测到高风险操作关键词「${m[0]}」`,
        label: targetMeta?.name || m[0],
      };
    }
  }
  if (targetMeta?.isSubmit) {
    return {
      dangerous: true,
      reason: '检测到表单提交按钮 (type="submit")',
      label: targetMeta?.name || '提交表单',
    };
  }
  return { dangerous: false };
}

function propVal(props, name) {
  if (!Array.isArray(props)) return undefined;
  const p = props.find(x => x.name === name);
  return p && p.value ? p.value.value : undefined;
}

function buildAxTreeFromCdp(nodes, maxNodes = 250, excludedBackendIds = null) {
  if (!Array.isArray(nodes) || !nodes.length) return null;
  const byId = new Map();
  for (const n of nodes) byId.set(n.nodeId, n);

  const elements = [];
  const refMap = new Map();
  const lines = [];
  let refIdx = 0;

  function walk(nodeId, depth) {
    if (elements.length >= maxNodes) return;
    const node = byId.get(nodeId);
    if (excludedBackendIds && node?.backendDOMNodeId && excludedBackendIds.has(node.backendDOMNodeId)) return;
    if (!node || node.ignored) {
      if (node && Array.isArray(node.childIds)) {
        for (const cid of node.childIds) walk(cid, depth);
      }
      return;
    }

    const role = String(node.role?.value || '').trim();
    const roleLower = role.toLowerCase();
    const name = String(node.name?.value || '').replace(/\s+/g, ' ').trim();
    const value = node.value?.value != null ? String(node.value.value).replace(/\s+/g, ' ').trim() : '';
    const desc = String(node.description?.value || '').replace(/\s+/g, ' ').trim();
    const isInteractive = INTERACTIVE_ROLES.has(roleLower);
    const isStructural = STRUCTURAL_ROLES.has(roleLower);
    const backendDOMNodeId = node.backendDOMNodeId || null;

    let emitted = false;
    if (isInteractive || (isStructural && name)) {
      refIdx++;
      const ref = `e${refIdx}`;
      const disabled = !!propVal(node.properties, 'disabled');
      const checked = propVal(node.properties, 'checked');
      const expanded = propVal(node.properties, 'expanded');
      const selected = propVal(node.properties, 'selected');
      const focused = !!propVal(node.properties, 'focused');
      const level = propVal(node.properties, 'level');

      const entry = {
        ref,
        role: roleLower,
        name: name.slice(0, 140),
        value: value ? value.slice(0, 120) : undefined,
        description: desc ? desc.slice(0, 100) : undefined,
        backendDOMNodeId,
        interactive: isInteractive,
        disabled: disabled || undefined,
        checked: checked !== undefined ? checked : undefined,
        expanded: expanded !== undefined ? expanded : undefined,
        selected: selected !== undefined ? selected : undefined,
        focused: focused || undefined,
        level: level !== undefined ? level : undefined,
      };
      elements.push(entry);
      refMap.set(ref, entry);

      const indent = '  '.repeat(Math.min(depth, 6));
      const attrs = [];
      if (level) attrs.push(`level=${level}`);
      if (value) attrs.push(`value=${JSON.stringify(value.slice(0, 60))}`);
      if (checked !== undefined && checked !== false) attrs.push(`checked=${checked}`);
      if (expanded !== undefined) attrs.push(`expanded=${expanded}`);
      if (selected) attrs.push('selected');
      if (focused) attrs.push('focused');
      if (disabled) attrs.push('disabled');
      const namePart = name ? ` ${JSON.stringify(name.slice(0, 100))}` : '';
      const attrPart = attrs.length ? ` (${attrs.join(', ')})` : '';
      lines.push(`${indent}- ${roleLower}${namePart}${attrPart} [ref=${ref}]`);
      emitted = true;
    }

    if (Array.isArray(node.childIds)) {
      const nextDepth = emitted ? depth + 1 : depth;
      for (const cid of node.childIds) walk(cid, nextDepth);
    }
  }

  walk(nodes[0].nodeId, 0);
  return { elements, refMap, treeText: lines.join('\n') };
}

async function captureDomFallback(wc, maxNodes = 250) {
  const script = `(() => {
    const sel = 'a[href],button,input,textarea,select,[role="button"],[role="link"],[role="textbox"],[role="tab"],[role="menuitem"],[role="checkbox"],[role="switch"],[contenteditable="true"],h1,h2,h3';
    const els = Array.from(document.querySelectorAll(sel));
    const out = [];
    for (const el of els) {
      if (el.closest && el.closest('#__panvo_muse_hud,[data-panvo-hud]')) continue;
      if (out.length >= ${Math.min(Math.max(Number(maxNodes) || 250, 10), 600)}) break;
      const r = el.getBoundingClientRect();
      if (r.width <= 0 || r.height <= 0) continue;
      const tag = el.tagName.toLowerCase();
      const role = el.getAttribute('role') || (
        tag === 'a' ? 'link' :
        tag === 'button' ? 'button' :
        tag === 'textarea' ? 'textbox' :
        tag === 'select' ? 'combobox' :
        tag === 'input' ? (el.type === 'checkbox' ? 'checkbox' : el.type === 'radio' ? 'radio' : (el.type === 'submit' || el.type === 'button' ? 'button' : 'textbox')) :
        /^h[1-6]$/.test(tag) ? 'heading' : 'generic'
      );
      const name = (el.getAttribute('aria-label') || el.innerText || el.value || el.placeholder || el.title || '').replace(/\\s+/g, ' ').trim().slice(0, 120);
      let css = tag;
      if (el.id) css = '#' + CSS.escape(el.id);
      else if (el.getAttribute('data-testid')) css = '[data-testid="' + el.getAttribute('data-testid').replace(/"/g, '\\\\"') + '"]';
      else if (el.name) css = tag + '[name="' + el.name.replace(/"/g, '\\\\"') + '"]';
      out.push({
        role,
        tag,
        type: el.type || '',
        isSubmit: (tag === 'button' && (!el.type || el.type === 'submit')) || (tag === 'input' && el.type === 'submit'),
        name,
        value: (tag === 'input' || tag === 'textarea' || tag === 'select') ? String(el.value || '').slice(0, 100) : undefined,
        disabled: !!el.disabled,
        selector: css,
        rect: { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2), w: Math.round(r.width), h: Math.round(r.height) },
      });
    }
    const text = (document.body?.innerText || '').replace(/\\n{3,}/g, '\\n\\n').trim().slice(0, 6000);
    return { title: document.title || '', url: location.href, elements: out, text };
  })()`;
  const data = await wc.executeJavaScript(script, true);
  const elements = [];
  const refMap = new Map();
  const lines = [];
  (data.elements || []).forEach((el, idx) => {
    const ref = `e${idx + 1}`;
    const entry = { ref, ...el, interactive: el.role !== 'heading' };
    elements.push(entry);
    refMap.set(ref, entry);
    const valPart = entry.value ? ` (value=${JSON.stringify(entry.value.slice(0, 50))})` : '';
    lines.push(`- ${entry.role} ${JSON.stringify(entry.name || '')}${valPart} [ref=${ref}]`);
  });
  return {
    title: data.title || '',
    url: data.url || '',
    elements,
    refMap,
    treeText: lines.join('\n'),
    text: data.text || '',
    source: 'dom-fallback',
  };
}

async function collectHudBackendNodeIds(cdpSend) {
  const excluded = new Set();
  if (typeof cdpSend !== 'function') return excluded;
  try {
    await cdpSend('DOM.enable').catch(() => {});
    const doc = await cdpSend('DOM.getDocument', { depth: 1 });
    const rootNodeId = doc?.root?.nodeId;
    if (!rootNodeId) return excluded;
    const matched = await cdpSend('DOM.querySelectorAll', {
      nodeId: rootNodeId,
      selector: '#__panvo_muse_hud, [data-panvo-hud]',
    });
    const nodeIds = Array.isArray(matched?.nodeIds) ? matched.nodeIds : [];
    const visit = (n) => {
      if (!n || typeof n !== 'object') return;
      if (n.backendNodeId) excluded.add(n.backendNodeId);
      if (Array.isArray(n.children)) for (const c of n.children) visit(c);
      if (Array.isArray(n.shadowRoots)) for (const sr of n.shadowRoots) visit(sr);
      if (n.contentDocument) visit(n.contentDocument);
    };
    for (const nid of nodeIds) {
      const desc = await cdpSend('DOM.describeNode', { nodeId: nid, depth: -1, pierce: true }).catch(() => null);
      if (desc?.node) visit(desc.node);
    }
  } catch {}
  return excluded;
}

async function captureAxSnapshot(wc, cdpSend, options = {}) {
  const maxNodes = Math.min(Math.max(Number(options.maxNodes) || 250, 20), 600);
  const includeText = options.includeText !== false;
  let result = null;

  if (typeof cdpSend === 'function') {
    try {
      await cdpSend('Accessibility.enable').catch(() => {});
      const [axRes, excludedIds] = await Promise.all([
        cdpSend('Accessibility.getFullAXTree'),
        collectHudBackendNodeIds(cdpSend),
      ]);
      const built = buildAxTreeFromCdp(axRes?.nodes, maxNodes, excludedIds);
      if (built && built.elements.length > 0) {
        let pageText = '';
        if (includeText && typeof wc.executeJavaScript === 'function') {
          try {
            pageText = await wc.executeJavaScript(
              `(document.body?.innerText || '').replace(/\\n{3,}/g, '\\n\\n').trim().slice(0, 6000)`,
              true
            );
          } catch {}
        }
        result = {
          title: typeof wc.getTitle === 'function' ? wc.getTitle() : '',
          url: typeof wc.getURL === 'function' ? wc.getURL() : '',
          elements: built.elements,
          refMap: built.refMap,
          treeText: built.treeText,
          text: includeText ? pageText : undefined,
          source: 'cdp-ax',
        };
      }
    } catch {}
  }

  if (!result) {
    result = await captureDomFallback(wc, maxNodes);
    if (!includeText) delete result.text;
  }

  result.timestamp = Date.now();
  return result;
}

function semanticKey(el) {
  return `${el.role}|${el.name || ''}|${el.level || ''}`;
}

function diffSnapshots(prevSnap, currSnap) {
  if (!prevSnap || !Array.isArray(prevSnap.elements)) {
    return {
      hasPrevious: false,
      urlChanged: false,
      titleChanged: false,
      added: currSnap.elements.slice(0, 60),
      removed: [],
      changed: [],
      summary: `首次快照，共 ${currSnap.elements.length} 个元素`,
    };
  }

  const prevByKey = new Map();
  for (const el of prevSnap.elements) {
    const k = semanticKey(el);
    if (!prevByKey.has(k)) prevByKey.set(k, el);
  }
  const currByKey = new Map();
  for (const el of currSnap.elements) {
    const k = semanticKey(el);
    if (!currByKey.has(k)) currByKey.set(k, el);
  }

  const added = [];
  const changed = [];
  const removed = [];

  for (const [k, el] of currByKey) {
    const old = prevByKey.get(k);
    if (!old) {
      added.push({ ref: el.ref, role: el.role, name: el.name, value: el.value });
    } else if (
      old.value !== el.value ||
      old.checked !== el.checked ||
      old.expanded !== el.expanded ||
      old.selected !== el.selected ||
      old.disabled !== el.disabled
    ) {
      changed.push({
        ref: el.ref,
        role: el.role,
        name: el.name,
        before: { value: old.value, checked: old.checked, expanded: old.expanded, disabled: old.disabled },
        after: { value: el.value, checked: el.checked, expanded: el.expanded, disabled: el.disabled },
      });
    }
  }
  for (const [k, old] of prevByKey) {
    if (!currByKey.has(k)) {
      removed.push({ prevRef: old.ref, role: old.role, name: old.name });
    }
  }

  const urlChanged = prevSnap.url !== currSnap.url;
  const titleChanged = prevSnap.title !== currSnap.title;
  return {
    hasPrevious: true,
    urlChanged,
    previousUrl: urlChanged ? prevSnap.url : undefined,
    titleChanged,
    added: added.slice(0, 80),
    removed: removed.slice(0, 80),
    changed: changed.slice(0, 80),
    summary: `新增 ${added.length}、移除 ${removed.length}、状态变化 ${changed.length}${urlChanged ? '（URL 已变更）' : ''}`,
  };
}

async function resolveRefPoint(wc, cdpSend, refEntry) {
  if (!refEntry) return null;
  if (refEntry.backendDOMNodeId && typeof cdpSend === 'function') {
    try {
      await cdpSend('DOM.enable').catch(() => {});
      await cdpSend('DOM.scrollIntoViewIfNeeded', { backendNodeId: refEntry.backendDOMNodeId }).catch(() => {});
      const box = await cdpSend('DOM.getBoxModel', { backendNodeId: refEntry.backendDOMNodeId });
      const quad = box?.model?.border || box?.model?.content;
      if (Array.isArray(quad) && quad.length >= 8) {
        const x = Math.round((quad[0] + quad[2] + quad[4] + quad[6]) / 4);
        const y = Math.round((quad[1] + quad[3] + quad[5] + quad[7]) / 4);
        return { x, y, resolvedVia: 'cdp-box-model' };
      }
    } catch {}
    try {
      const res = await cdpSend('DOM.resolveNode', { backendNodeId: refEntry.backendDOMNodeId });
      const objectId = res?.object?.objectId;
      if (objectId) {
        const evalRes = await cdpSend('Runtime.callFunctionOn', {
          objectId,
          functionDeclaration: `function() {
            this.scrollIntoView({ block: 'center', inline: 'center' });
            const r = this.getBoundingClientRect();
            return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2), isSubmit: (this.tagName === 'BUTTON' && (!this.type || this.type === 'submit')) || (this.tagName === 'INPUT' && this.type === 'submit') };
          }`,
          returnByValue: true,
        });
        const v = evalRes?.result?.value;
        if (v && Number.isFinite(v.x) && Number.isFinite(v.y)) {
          if (v.isSubmit) refEntry.isSubmit = true;
          return { x: v.x, y: v.y, resolvedVia: 'cdp-resolve-node' };
        }
      }
    } catch {}
  }
  if (refEntry.selector && typeof wc.executeJavaScript === 'function') {
    try {
      const pt = await wc.executeJavaScript(`(() => {
        const el = document.querySelector(${JSON.stringify(refEntry.selector)});
        if (!el) return null;
        el.scrollIntoView({ block: 'center', inline: 'center' });
        const r = el.getBoundingClientRect();
        return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) };
      })()`, true);
      if (pt) return { ...pt, resolvedVia: 'dom-selector' };
    } catch {}
  }
  if (refEntry.rect && Number.isFinite(refEntry.rect.x)) {
    return { x: refEntry.rect.x, y: refEntry.rect.y, resolvedVia: 'cached-rect' };
  }
  return null;
}

async function focusRefNode(wc, cdpSend, refEntry) {
  if (!refEntry) return false;
  if (refEntry.backendDOMNodeId && typeof cdpSend === 'function') {
    try {
      await cdpSend('DOM.enable').catch(() => {});
      await cdpSend('DOM.scrollIntoViewIfNeeded', { backendNodeId: refEntry.backendDOMNodeId }).catch(() => {});
      await cdpSend('DOM.focus', { backendNodeId: refEntry.backendDOMNodeId });
      return true;
    } catch {}
  }
  const pt = await resolveRefPoint(wc, cdpSend, refEntry);
  if (pt && typeof cdpSend === 'function') {
    await cdpSend('Input.dispatchMouseEvent', { type: 'mousePressed', x: pt.x, y: pt.y, button: 'left', clickCount: 1 });
    await cdpSend('Input.dispatchMouseEvent', { type: 'mouseReleased', x: pt.x, y: pt.y, button: 'left', clickCount: 1 });
    return true;
  }
  return false;
}

module.exports = {
  captureAxSnapshot,
  diffSnapshots,
  resolveRefPoint,
  focusRefNode,
  isDangerousAction,
  buildAxTreeFromCdp,
};

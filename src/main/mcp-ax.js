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
    const cleanLabel = String(targetMeta?.name || '').trim();
    const isBenignDialogBtn = /^(确定|确认|好的|好|保存|应用|完成|下一步|继续|ok|done|save|apply|next|continue)$/i.test(cleanLabel);
    if (!isBenignDialogBtn) {
      return {
        dangerous: true,
        reason: '检测到表单提交按钮 (type="submit")',
        label: cleanLabel || '提交表单',
      };
    }
  }
  return { dangerous: false };
}

function propVal(props, name) {
  if (!Array.isArray(props)) return undefined;
  const p = props.find(x => x.name === name);
  return p && p.value ? p.value.value : undefined;
}

const NOISE_IMG_NAMES = new Set(['image', 'img', 'icon', 'avatar', 'photo', 'picture', 'logo']);
const CHROME_LANDMARK_ROLES = new Set(['navigation', 'banner', 'contentinfo', 'complementary']);
const MAIN_LANDMARK_ROLES = new Set(['main', 'dialog', 'alertdialog', 'article']);

function buildAxTreeFromCdp(nodes, maxNodes = 250, excludedBackendIds = null, options = {}) {
  if (!Array.isArray(nodes) || !nodes.length) return null;
  const interactiveOnly = options.interactiveOnly === true;
  const startRefIndex = Math.max(0, Number(options.startRefIndex) || 0);
  const maxRepeat = Math.max(2, Number(options.maxRepeat) || 18);
  const frameId = options.frameId ? String(options.frameId) : '';
  const frameLabel = options.frameLabel ? String(options.frameLabel) : '';
  const byId = new Map();
  let hasMainLandmark = false;
  for (const n of nodes) {
    byId.set(n.nodeId, n);
    if (!hasMainLandmark && !n.ignored) {
      const r = String(n.role?.value || '').toLowerCase();
      if (MAIN_LANDMARK_ROLES.has(r)) hasMainLandmark = true;
    }
  }
  // When a page has a <main>/dialog landmark, cap navigation/banner/footer chrome nodes
  // so a huge top menu bar cannot starve primary page controls.
  const chromeBudget = (hasMainLandmark && maxNodes >= 40) ? Math.max(20, Math.floor(maxNodes * 0.35)) : maxNodes;
  let chromeUsed = 0;

  const elements = [];
  const refMap = new Map();
  const lines = [];
  let refIdx = startRefIndex;
  let prunedCount = 0;
  const repeatCounts = new Map();
  const repeatSummaryIdx = new Map();

  function walk(nodeId, depth, inChrome = false, inMain = false, inEditable = false) {
    if (elements.length >= maxNodes) return;
    const node = byId.get(nodeId);
    if (excludedBackendIds && node?.backendDOMNodeId && excludedBackendIds.has(node.backendDOMNodeId)) return;
    if (!node || node.ignored) {
      if (node && Array.isArray(node.childIds)) {
        for (const cid of node.childIds) walk(cid, depth, inChrome, inMain, inEditable);
      }
      return;
    }

    const role = String(node.role?.value || '').trim();
    const rawRoleLower = role.toLowerCase();
    const editable = propVal(node.properties, 'editable');
    const isEditableRaw = editable === 'richtext' || editable === 'plaintext';
    const isEditableNode = isEditableRaw && !inEditable;
    const roleLower = (isEditableNode && !INTERACTIVE_ROLES.has(rawRoleLower)) ? 'textbox' : rawRoleLower;
    const rawName = String(node.name?.value || '').replace(/\s+/g, ' ').trim();
    const name = rawName || (isEditableNode && frameLabel ? frameLabel : '');
    const value = node.value?.value != null ? String(node.value.value).replace(/\s+/g, ' ').trim() : '';
    const desc = String(node.description?.value || '').replace(/\s+/g, ' ').trim();
    const nextInMain = inMain || MAIN_LANDMARK_ROLES.has(roleLower);
    const nextInChrome = !nextInMain && (inChrome || CHROME_LANDMARK_ROLES.has(roleLower));
    const isInteractive = INTERACTIVE_ROLES.has(roleLower) || isEditableNode;
    const isStructural = !interactiveOnly && STRUCTURAL_ROLES.has(roleLower);
    const backendDOMNodeId = node.backendDOMNodeId || null;

    let emitted = false;
    const isNoisyImg = roleLower === 'img' && (!name || NOISE_IMG_NAMES.has(name.toLowerCase()) || name.length <= 1);
    const overChromeBudget = nextInChrome && chromeUsed >= chromeBudget;
    if ((isInteractive || (isStructural && name)) && !isNoisyImg && !overChromeBudget) {
      if (nextInChrome) chromeUsed++;
      const repKey = `${roleLower}|${name.toLowerCase()}|${value}`;
      const seenCount = (repeatCounts.get(repKey) || 0) + 1;
      repeatCounts.set(repKey, seenCount);
      if (seenCount > maxRepeat) {
        prunedCount++;
        const extra = seenCount - maxRepeat;
        const indent = '  '.repeat(Math.min(depth + (frameLabel ? 1 : 0), 6));
        const namePart = name ? ` ${JSON.stringify(name.slice(0, 60))}` : '';
        const summaryLine = `${indent}... (+${extra} similar ${roleLower}${namePart} pruned)`;
        if (repeatSummaryIdx.has(repKey)) {
          lines[repeatSummaryIdx.get(repKey)] = summaryLine;
        } else {
          repeatSummaryIdx.set(repKey, lines.length);
          lines.push(summaryLine);
        }
        return;
      }

      refIdx++;
      const ref = `e${refIdx}`;
      const disabled = !!propVal(node.properties, 'disabled');
      const checked = propVal(node.properties, 'checked');
      const pressed = propVal(node.properties, 'pressed');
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
        pressed: pressed !== undefined ? pressed : undefined,
        expanded: expanded !== undefined ? expanded : undefined,
        selected: selected !== undefined ? selected : undefined,
        focused: focused || undefined,
        level: level !== undefined ? level : undefined,
        ...(frameId ? { frameId } : {}),
        ...(frameLabel ? { frame: frameLabel } : {}),
      };
      elements.push(entry);
      refMap.set(ref, entry);

      const indent = '  '.repeat(Math.min(depth + (frameLabel ? 1 : 0), 6));
      const attrs = [];
      if (level) attrs.push(`level=${level}`);
      if (value) attrs.push(`value=${JSON.stringify(value.slice(0, 60))}`);
      if (checked !== undefined && checked !== false) attrs.push(`checked=${checked}`);
      if (pressed !== undefined) attrs.push(`pressed=${pressed}`);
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
      const nextInEditable = inEditable || isEditableRaw;
      for (const cid of node.childIds) walk(cid, nextDepth, nextInChrome, nextInMain, nextInEditable);
    }
  }

  walk(nodes[0].nodeId, 0, false, false);
  return { elements, refMap, treeText: lines.join('\n'), lastRefIndex: refIdx, prunedCount };
}

function withSoftTimeout(promise, ms, fallbackValue = null) {
  let timer = null;
  return Promise.race([
    Promise.resolve(promise),
    new Promise(resolve => {
      timer = setTimeout(() => resolve(fallbackValue), ms);
      if (timer.unref) timer.unref();
    }),
  ]).finally(() => { if (timer) clearTimeout(timer); });
}

function canEvalPageJs(wc) {
  if (!wc) return false;
  if (typeof wc.isDestroyed === 'function' && wc.isDestroyed()) return false;
  if (typeof wc.executeJavaScript === 'function') return true;
  const mf = wc.mainFrame;
  return !!(mf && typeof mf.executeJavaScript === 'function' && !(typeof mf.isDestroyed === 'function' && mf.isDestroyed()));
}

function evalPageJs(wc, code, userGesture = true) {
  if (!wc || (typeof wc.isDestroyed === 'function' && wc.isDestroyed())) {
    return Promise.reject(new Error('WebContents is destroyed'));
  }
  const mf = wc.mainFrame;
  const canMainFrame = mf
    && typeof mf.executeJavaScript === 'function'
    && !(typeof mf.isDestroyed === 'function' && mf.isDestroyed());
  const isLoading = typeof wc.isLoading === 'function' && wc.isLoading();
  // Electron's wc.executeJavaScript suspends until did-stop-loading; when a slow/blocked
  // subresource keeps isLoading() true after dom-ready, mainFrame.executeJavaScript runs immediately.
  if (isLoading && canMainFrame) {
    return mf.executeJavaScript(code, userGesture);
  }
  if (typeof wc.executeJavaScript === 'function') {
    return wc.executeJavaScript(code, userGesture);
  }
  if (canMainFrame) {
    return mf.executeJavaScript(code, userGesture);
  }
  return Promise.reject(new Error('executeJavaScript is unavailable'));
}

async function detectVisibleModal(wc, timeoutMs = 150) {
  if (!canEvalPageJs(wc)) return { hasModal: false };
  const script = `(() => {
    const cands = Array.from(document.querySelectorAll('dialog[open],[role="alertdialog"],[role="dialog"][aria-modal="true"]'));
    let top = null;
    for (const el of cands) {
      if (el.closest && el.closest('#__panvo_muse_hud,[data-panvo-hud]')) continue;
      const cs = getComputedStyle(el);
      if (cs.display === 'none' || cs.visibility === 'hidden' || parseFloat(cs.opacity) <= 0.01) continue;
      const r = el.getBoundingClientRect();
      if (r.width < 40 || r.height < 30) continue;
      if (r.bottom <= 0 || r.top >= window.innerHeight || r.right <= 0 || r.left >= window.innerWidth) continue;
      top = el;
    }
    if (!top) return { hasModal: false };
    const lbl = top.getAttribute('aria-label')
      || (top.getAttribute('aria-labelledby') && document.getElementById(top.getAttribute('aria-labelledby'))?.innerText)
      || top.querySelector('h1,h2,h3,[class*="title"],[class*="header"]')?.innerText
      || '';
    return { hasModal: true, modalLabel: String(lbl || '').replace(/\\s+/g, ' ').trim().slice(0, 80) };
  })()`;
  try {
    const res = await withSoftTimeout(evalPageJs(wc, script, true), timeoutMs, { hasModal: false });
    if (res && res.hasModal === true) {
      return { hasModal: true, modalLabel: String(res.modalLabel || '') };
    }
  } catch {}
  return { hasModal: false };
}

async function getDomEpoch(wc, timeoutMs = 100) {
  if (!canEvalPageJs(wc)) return null;
  const script = `(() => {
    if (window.__panvoEpochVersion !== 3) {
      if (window.__panvoEpochObserver && typeof window.__panvoEpochObserver.disconnect === 'function') {
        try { window.__panvoEpochObserver.disconnect(); } catch {}
      }
      window.__panvoEpochVersion = 3;
      window.__panvoEpochInstalled = true;
      window.__panvoEpoch = Number(window.__panvoEpoch) || 1;
      const bump = () => { window.__panvoEpoch = (window.__panvoEpoch || 0) + 1; };
      const NOISE_TAGS = { VIDEO: 1, AUDIO: 1, CANVAS: 1, SVG: 1, PATH: 1, IMG: 1, SOURCE: 1, TRACK: 1 };
      const isHudNode = (n) => {
        if (!n || n.nodeType !== 1) return false;
        if (n.id === '__panvo_muse_hud' || (n.hasAttribute && n.hasAttribute('data-panvo-hud'))) return true;
        return !!(n.closest && n.closest('#__panvo_muse_hud,[data-panvo-hud]'));
      };
      const hasElementChange = (list) => {
        if (!list || !list.length) return false;
        for (let j = 0; j < list.length; j++) {
          const n = list[j];
          if (n && n.nodeType === 1 && !NOISE_TAGS[n.tagName] && !isHudNode(n)) return true;
        }
        return false;
      };
      try {
        const mo = new MutationObserver((muts) => {
          for (let i = 0; i < muts.length; i++) {
            const m = muts[i];
            const t = m.target;
            if (t && t.closest && t.closest('#__panvo_muse_hud,[data-panvo-hud]')) continue;
            if (t && t.tagName && NOISE_TAGS[t.tagName]) continue;
            if (m.type === 'childList' && !hasElementChange(m.addedNodes) && !hasElementChange(m.removedNodes)) continue;
            bump();
            break;
          }
        });
        window.__panvoEpochObserver = mo;
        if (document.documentElement) {
          mo.observe(document.documentElement, {
            childList: true,
            subtree: true,
            attributes: true,
            attributeFilter: ['disabled', 'aria-expanded', 'aria-selected', 'aria-checked', 'aria-hidden', 'aria-disabled', 'open', 'hidden', 'value', 'role'],
          });
        }
      } catch {}
      if (!window.__panvoEpochInputBound) {
        window.__panvoEpochInputBound = true;
        try {
          document.addEventListener('input', bump, { capture: true, passive: true });
          document.addEventListener('change', bump, { capture: true, passive: true });
        } catch {}
      }
    }
    const modals = document.querySelectorAll('dialog[open],[role="alertdialog"],[role="dialog"][aria-modal="true"]');
    let visModals = 0;
    for (let i = 0; i < modals.length; i++) {
      const m = modals[i];
      if (m.closest && m.closest('#__panvo_muse_hud,[data-panvo-hud]')) continue;
      const r = m.getBoundingClientRect();
      if (r.width >= 40 && r.height >= 30) visModals++;
    }
    return {
      __panvoEpochProbe: true,
      epoch: Number(window.__panvoEpoch) || 1,
      scrollY: Math.round(window.scrollY || 0),
      modalSig: String(visModals),
    };
  })()`;
  try {
    const res = await withSoftTimeout(evalPageJs(wc, script, true), timeoutMs, null);
    if (res && res.__panvoEpochProbe === true && typeof res.epoch === 'number') {
      return { epoch: res.epoch, scrollY: Number(res.scrollY) || 0, modalSig: String(res.modalSig || '0') };
    }
  } catch {}
  return null;
}

async function probePageState(wc, timeoutMs = 150) {
  if (!canEvalPageJs(wc)) return { hasModal: false, toasts: [] };
  const script = `(() => {
    const cands = Array.from(document.querySelectorAll('dialog[open],[role="alertdialog"],[role="dialog"][aria-modal="true"]'));
    let top = null;
    for (const el of cands) {
      if (el.closest && el.closest('#__panvo_muse_hud,[data-panvo-hud]')) continue;
      const cs = getComputedStyle(el);
      if (cs.display === 'none' || cs.visibility === 'hidden' || parseFloat(cs.opacity) <= 0.01) continue;
      const r = el.getBoundingClientRect();
      if (r.width < 40 || r.height < 30) continue;
      if (r.bottom <= 0 || r.top >= window.innerHeight || r.right <= 0 || r.left >= window.innerWidth) continue;
      top = el;
    }
    let modalLabel = '';
    if (top) {
      const lbl = top.getAttribute('aria-label')
        || (top.getAttribute('aria-labelledby') && document.getElementById(top.getAttribute('aria-labelledby'))?.innerText)
        || top.querySelector('h1,h2,h3,[class*="title"],[class*="header"]')?.innerText
        || '';
      modalLabel = String(lbl || '').replace(/\\s+/g, ' ').trim().slice(0, 80);
    }
    const toastSel = '[role="alert"],[role="status"],[aria-live="assertive"],[class*="toast"],[class*="semi-toast"],[class*="arco-message"],[class*="ant-message"]';
    const toasts = [];
    const seen = new Set();
    try {
      const tNodes = document.querySelectorAll(toastSel);
      for (let i = 0; i < tNodes.length && toasts.length < 3; i++) {
        const el = tNodes[i];
        if (el.closest && el.closest('#__panvo_muse_hud,[data-panvo-hud]')) continue;
        const r = el.getBoundingClientRect();
        if (r.width <= 0 || r.height <= 0) continue;
        const cs = getComputedStyle(el);
        if (cs.display === 'none' || cs.visibility === 'hidden' || parseFloat(cs.opacity) <= 0.05) continue;
        const txt = String(el.innerText || el.textContent || '').replace(/\\s+/g, ' ').trim().slice(0, 120);
        if (txt && !seen.has(txt)) { seen.add(txt); toasts.push(txt); }
      }
    } catch {}
    return {
      __panvoProbe: true,
      hasModal: !!top,
      modalLabel,
      toasts,
      epoch: typeof window.__panvoEpoch === 'number' ? window.__panvoEpoch : null,
    };
  })()`;
  try {
    const res = await withSoftTimeout(evalPageJs(wc, script, true), timeoutMs, null);
    if (res && res.__panvoProbe === true) {
      return {
        hasModal: res.hasModal === true,
        modalLabel: String(res.modalLabel || ''),
        toasts: Array.isArray(res.toasts) ? res.toasts.filter(Boolean).slice(0, 3) : [],
        epoch: typeof res.epoch === 'number' ? res.epoch : null,
      };
    }
    if (res && res.hasModal === true) {
      return { hasModal: true, modalLabel: String(res.modalLabel || ''), toasts: [], epoch: null };
    }
  } catch {}
  return { hasModal: false, modalLabel: '', toasts: [], epoch: null };
}

async function captureDomFallback(wc, maxNodesOrOpts = 250) {
  const opts = (maxNodesOrOpts && typeof maxNodesOrOpts === 'object') ? maxNodesOrOpts : { maxNodes: maxNodesOrOpts };
  const maxNodes = Math.min(Math.max(Number(opts.maxNodes) || 250, 10), 600);
  const selector = opts.selector ? String(opts.selector).trim() : '';
  const query = opts.query ? String(opts.query).trim() : '';
  const viewportOnly = opts.viewportOnly === true;
  const interactiveOnly = opts.interactiveOnly === true;
  const focusModal = opts.focusModal !== false;
  const includeText = opts.includeText !== false;
  const startRefIndex = Math.max(0, Number(opts.startRefIndex) || 0);
  const preserveExistingDomRefs = opts.preserveExistingDomRefs === true;
  const gen = Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 6);

  const script = `(() => {
    const scopeSel = ${JSON.stringify(selector)};
    const queryStr = ${JSON.stringify(query)};
    const queryTokens = queryStr ? queryStr.toLowerCase().split(/\\s+/).filter(Boolean) : [];
    const viewportOnly = ${JSON.stringify(viewportOnly)};
    const interactiveOnly = ${JSON.stringify(interactiveOnly)};
    const focusModal = ${JSON.stringify(focusModal)};
    const includeText = ${JSON.stringify(includeText)};
    const preserveRefs = ${JSON.stringify(preserveExistingDomRefs)};
    const gen = ${JSON.stringify(gen)};
    const maxN = ${maxNodes};

    let root = document;
    let scopedToModal = false;
    let modalLabel = '';
    let scopeNotFound = '';

    if (scopeSel) {
      try {
        const found = document.querySelector(scopeSel);
        if (!found) {
          scopeNotFound = scopeSel;
          return { title: document.title || '', url: location.href, elements: [], text: '', scopeNotFound };
        }
        root = found;
      } catch (e) {
        return { error: 'Invalid CSS selector "' + scopeSel + '": ' + String(e && e.message ? e.message : e) };
      }
    } else if (focusModal) {
      const modals = Array.from(document.querySelectorAll('dialog[open],[role="alertdialog"],[role="dialog"][aria-modal="true"]'));
      let topModal = null;
      for (const m of modals) {
        if (m.closest && m.closest('#__panvo_muse_hud,[data-panvo-hud]')) continue;
        const cs = getComputedStyle(m);
        if (cs.display === 'none' || cs.visibility === 'hidden' || parseFloat(cs.opacity) <= 0.01) continue;
        const r = m.getBoundingClientRect();
        if (r.width < 40 || r.height < 30) continue;
        if (r.bottom <= 0 || r.top >= window.innerHeight || r.right <= 0 || r.left >= window.innerWidth) continue;
        topModal = m;
      }
      if (topModal) {
        root = topModal;
        scopedToModal = true;
        const lbl = topModal.getAttribute('aria-label')
          || (topModal.getAttribute('aria-labelledby') && document.getElementById(topModal.getAttribute('aria-labelledby'))?.innerText)
          || topModal.querySelector('h1,h2,h3,[class*="title"],[class*="header"]')?.innerText
          || '';
        modalLabel = String(lbl || '').replace(/\\s+/g, ' ').trim().slice(0, 80);
      }
    }

    if (!preserveRefs || !(window.__panvoDomRefs instanceof Map)) {
      window.__panvoDomRefs = new Map();
    } else if (window.__panvoDomRefs.size > 1500) {
      window.__panvoDomRefs.clear();
    }

    const baseSel = 'a[href],button,input,textarea,select,[role="button"],[role="link"],[role="textbox"],[role="searchbox"],[role="combobox"],[role="option"],[role="tab"],[role="menuitem"],[role="checkbox"],[role="radio"],[role="switch"],[contenteditable="true"],[contenteditable=""],[contenteditable="plaintext-only"]';
    const sel = interactiveOnly ? baseSel : (baseSel + ',h1,h2,h3,[role="heading"],[role="dialog"],[role="alertdialog"]');
    const iframeTexts = [];
    let iframeCounter = 0;
    const queryAllDeep = (startRoot, s, depth = 0, outArr = [], ox = 0, oy = 0, frameLabel = '') => {
      if (!startRoot || depth > 6 || outArr.length >= maxN * 4) return outArr;
      if (startRoot.tagName === 'IFRAME' && depth < 3) {
        try {
          const fr = startRoot.getBoundingClientRect();
          if (fr.width >= 20 && fr.height >= 20) {
            const fDoc = startRoot.contentDocument;
            if (fDoc && fDoc.body) {
              iframeCounter++;
              const fLbl = String(startRoot.getAttribute('title') || startRoot.getAttribute('aria-label') || startRoot.id || startRoot.name || ('iframe#' + iframeCounter)).replace(/\\s+/g, ' ').trim().slice(0, 40);
              if (includeText && !queryTokens.length && iframeTexts.length < 4) {
                const ft = String(fDoc.body.innerText || '').replace(/\\n{3,}/g, '\\n\\n').trim().slice(0, 1200);
                if (ft) iframeTexts.push('[iframe ' + fLbl + '] ' + ft);
              }
              queryAllDeep(fDoc, s, depth + 1, outArr, ox + fr.left, oy + fr.top, fLbl);
            }
          }
        } catch {}
        return outArr;
      }
      try {
        const direct = startRoot.querySelectorAll(s);
        for (let i = 0; i < direct.length; i++) outArr.push({ el: direct[i], ox, oy, frameLabel });
        const all = startRoot.querySelectorAll('*');
        for (let i = 0; i < all.length; i++) {
          const n = all[i];
          if (n.closest && n.closest('#__panvo_muse_hud,[data-panvo-hud]')) continue;
          if (n.shadowRoot) {
            queryAllDeep(n.shadowRoot, s, depth + 1, outArr, ox, oy, frameLabel);
          } else if (n.tagName === 'IFRAME' && depth < 3) {
            queryAllDeep(n, s, depth, outArr, ox, oy, frameLabel);
          }
        }
      } catch {}
      return outArr;
    };
    const rawItems = queryAllDeep(root, sel);
    const vw = window.innerWidth || 1280;
    const vh = window.innerHeight || 800;
    const candidates = [];
    const candLimit = maxN * 3;
    let occlusionChecks = 0;
    const describeCover = (hit) => {
      if (!hit || hit.nodeType !== 1) return '';
      const role = hit.getAttribute('role') || hit.tagName.toLowerCase();
      const lbl = (hit.getAttribute('aria-label') || hit.id || (typeof hit.className === 'string' ? hit.className.split(/\\s+/).slice(0, 2).join('.') : '') || '').replace(/\\s+/g, ' ').trim().slice(0, 36);
      return lbl ? (role + ' ' + lbl) : role;
    };
    for (let idx = 0; idx < rawItems.length && candidates.length < candLimit; idx++) {
      const { el, ox, oy, frameLabel } = rawItems[idx];
      if (el.closest && el.closest('#__panvo_muse_hud,[data-panvo-hud]')) continue;
      const r = el.getBoundingClientRect();
      if (r.width <= 0 || r.height <= 0) continue;
      const topLeft = r.left + ox;
      const topTop = r.top + oy;
      const topRight = r.right + ox;
      const topBottom = r.bottom + oy;
      const inViewport = topBottom > 0 && topTop < vh && topRight > 0 && topLeft < vw;
      if (viewportOnly && !inViewport) continue;
      const winView = el.ownerDocument?.defaultView || window;
      const cs = winView.getComputedStyle(el);
      if (cs.display === 'none' || cs.visibility === 'hidden' || parseFloat(cs.opacity) <= 0.01) continue;
      const tag = el.tagName.toLowerCase();
      const ceAttr = String(el.getAttribute('contenteditable') || '').toLowerCase();
      const isCe = ceAttr === 'true' || ceAttr === 'plaintext-only' || (el.hasAttribute && el.hasAttribute('contenteditable') && ceAttr === '') || (tag === 'body' && String(el.ownerDocument?.designMode || '').toLowerCase() === 'on');
      const role = (el.getAttribute('role') || (
        tag === 'a' ? 'link' :
        tag === 'button' ? 'button' :
        tag === 'textarea' ? 'textbox' :
        tag === 'select' ? 'combobox' :
        tag === 'input' ? (el.type === 'checkbox' ? 'checkbox' : el.type === 'radio' ? 'radio' : (el.type === 'submit' || el.type === 'button' ? 'button' : 'textbox')) :
        isCe ? 'textbox' :
        /^h[1-6]$/.test(tag) ? 'heading' : 'generic'
      )).toLowerCase();
      const name = (el.getAttribute('aria-label') || el.innerText || el.value || el.placeholder || el.getAttribute('data-placeholder') || el.title || '').replace(/\\s+/g, ' ').trim().slice(0, 120);
      if (queryTokens.length) {
        const hay = (name + ' ' + role + ' ' + (el.placeholder || '') + ' ' + (el.getAttribute('data-placeholder') || '') + ' ' + (el.getAttribute('aria-label') || '') + ' ' + (el.value || '')).toLowerCase();
        let allMatch = true;
        for (let t = 0; t < queryTokens.length; t++) {
          if (!hay.includes(queryTokens[t])) { allMatch = false; break; }
        }
        if (!allMatch) continue;
      }
      const inMain = !!(el.closest && el.closest('main,[role="main"],article,[role="dialog"],[role="alertdialog"],dialog[open]'));
      const inChrome = !inMain && !!(el.closest && el.closest('header,footer,nav,[role="navigation"],[role="banner"],[role="contentinfo"],aside,[role="complementary"]'));
      const prio = inViewport ? (inMain ? 0 : (inChrome ? 2 : 1)) : (inMain ? 3 : 4);
      const isInter = role !== 'heading' && role !== 'dialog' && role !== 'alertdialog';
      let occluded = false;
      let occludedBy = '';
      if (inViewport && isInter && occlusionChecks < 120) {
        const ownerDoc = el.ownerDocument || document;
        const localCx = r.left + r.width / 2;
        const localCy = r.top + r.height / 2;
        const localVw = winView.innerWidth || vw;
        const localVh = winView.innerHeight || vh;
        if (localCx > 1 && localCy > 1 && localCx < localVw - 1 && localCy < localVh - 1 && typeof ownerDoc.elementFromPoint === 'function') {
          occlusionChecks++;
          try {
            const hit = ownerDoc.elementFromPoint(localCx, localCy);
            if (hit && hit !== el && !el.contains(hit) && !hit.contains(el)) {
              const isHud = !!(hit.closest && hit.closest('#__panvo_muse_hud,[data-panvo-hud]'));
              const isLabelFor = hit.tagName === 'LABEL' && el.id && hit.getAttribute('for') === el.id;
              if (!isHud && !isLabelFor) {
                occluded = true;
                occludedBy = describeCover(hit);
              }
            }
          } catch {}
        }
      }
      candidates.push({ idx, prio, el, ox, oy, frameLabel, r, topLeft, topTop, inViewport, tag, role, name, isCe, occluded, occludedBy });
    }
    let chosen = candidates;
    if (candidates.length > maxN) {
      chosen = candidates.slice().sort((a, b) => (a.prio - b.prio) || (a.idx - b.idx)).slice(0, maxN).sort((a, b) => a.idx - b.idx);
    }
    const out = [];
    for (let i = 0; i < chosen.length; i++) {
      const c = chosen[i];
      const el = c.el;
      let css = c.tag;
      if (el.id) css = '#' + CSS.escape(el.id);
      else if (el.getAttribute('data-testid')) css = '[data-testid="' + el.getAttribute('data-testid').replace(/"/g, '\\\\"') + '"]';
      else if (el.name) css = c.tag + '[name="' + el.name.replace(/"/g, '\\\\"') + '"]';
      const domRefId = gen + '_' + out.length;
      window.__panvoDomRefs.set(domRefId, el);
      const ariaPressed = el.getAttribute('aria-pressed');
      const ariaSelected = el.getAttribute('aria-selected');
      const ariaChecked = el.getAttribute('aria-checked');
      const ariaExpanded = el.getAttribute('aria-expanded');
      out.push({
        domRefId,
        role: c.role,
        tag: c.tag,
        type: el.type || '',
        isSubmit: (c.tag === 'button' && (!el.type || el.type === 'submit')) || (c.tag === 'input' && el.type === 'submit'),
        name: c.name,
        value: (c.tag === 'input' || c.tag === 'textarea' || c.tag === 'select') ? String(el.value || '').slice(0, 100) : (c.isCe ? String(el.innerText || el.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 120) : undefined),
        checked: (c.tag === 'input' && (el.type === 'checkbox' || el.type === 'radio')) ? !!el.checked : (ariaChecked === 'true' ? true : (ariaChecked === 'false' ? false : undefined)),
        pressed: ariaPressed === 'true' ? true : (ariaPressed === 'false' ? false : (ariaPressed || undefined)),
        selected: ariaSelected === 'true' ? true : (ariaSelected === 'false' ? false : undefined),
        expanded: ariaExpanded === 'true' ? true : (ariaExpanded === 'false' ? false : undefined),
        disabled: !!el.disabled || el.getAttribute('aria-disabled') === 'true',
        inViewport: c.inViewport,
        occluded: c.occluded || undefined,
        occludedBy: c.occludedBy || undefined,
        frame: c.frameLabel || undefined,
        selector: css,
        rect: { x: Math.round(c.topLeft + c.r.width / 2), y: Math.round(c.topTop + c.r.height / 2), w: Math.round(c.r.width), h: Math.round(c.r.height) },
      });
    }
    const textRoot = root === document ? document.body : root;
    let text = (includeText && !queryTokens.length) ? (textRoot?.innerText || '').replace(/\\n{3,}/g, '\\n\\n').trim().slice(0, 5200) : '';
    if (includeText && !queryTokens.length && iframeTexts.length) {
      text = (text ? text + '\\n\\n' : '') + iframeTexts.join('\\n\\n');
      text = text.slice(0, 6000);
    }
    return {
      title: document.title || '',
      url: location.href,
      elements: out,
      text,
      scopedToModal,
      modalLabel,
    };
  })()`;
  const domTimeoutMs = Math.min(20000, Math.max(2000, Number(opts.timeoutMs) || 12000));
  let domTimer = null;
  const data = await Promise.race([
    evalPageJs(wc, script, true),
    new Promise((_, reject) => {
      domTimer = setTimeout(() => reject(new Error(`DOM_SNAPSHOT_TIMEOUT: exceeded ${domTimeoutMs}ms`)), domTimeoutMs);
      if (domTimer.unref) domTimer.unref();
    }),
  ]).finally(() => { if (domTimer) clearTimeout(domTimer); });
  if (data && data.error) throw new Error(data.error);
  const elements = [];
  const refMap = new Map();
  const lines = [];
  let refIdx = startRefIndex;
  (data?.elements || []).forEach((el) => {
    refIdx++;
    const ref = `e${refIdx}`;
    const entry = { ref, ...el, interactive: el.role !== 'heading' && el.role !== 'dialog' && el.role !== 'alertdialog' };
    elements.push(entry);
    refMap.set(ref, entry);
    const attrs = [];
    if (entry.value) attrs.push(`value=${JSON.stringify(entry.value.slice(0, 50))}`);
    if (entry.checked) attrs.push('checked=true');
    if (entry.pressed !== undefined) attrs.push(`pressed=${entry.pressed}`);
    if (entry.expanded !== undefined) attrs.push(`expanded=${entry.expanded}`);
    if (entry.selected) attrs.push('selected');
    if (entry.disabled) attrs.push('disabled');
    if (entry.occluded) attrs.push(entry.occludedBy ? `occluded by ${JSON.stringify(entry.occludedBy)}` : 'occluded');
    if (entry.frame) attrs.push(`iframe=${JSON.stringify(entry.frame)}`);
    const attrPart = attrs.length ? ` (${attrs.join(', ')})` : '';
    lines.push(`- ${entry.role} ${JSON.stringify(entry.name || '')}${attrPart} [ref=${ref}]`);
  });
  return {
    title: data?.title || (typeof wc.getTitle === 'function' ? wc.getTitle() : ''),
    url: data?.url || (typeof wc.getURL === 'function' ? wc.getURL() : ''),
    elements,
    refMap,
    treeText: lines.join('\n'),
    text: (includeText && !query) ? (data?.text || '') : undefined,
    source: selector || viewportOnly || query || data?.scopedToModal ? 'dom-fast' : 'dom-fallback',
    scopedToModal: !!data?.scopedToModal,
    modalLabel: data?.modalLabel || undefined,
    scope: query ? `query:${query}` : (selector || (data?.scopedToModal ? 'modal' : (viewportOnly ? 'viewport' : 'full'))),
    scopeNotFound: data?.scopeNotFound || undefined,
    lastRefIndex: refIdx,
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

function parseCdpAttributes(attrArr) {
  const map = {};
  if (!Array.isArray(attrArr)) return map;
  for (let i = 0; i + 1 < attrArr.length; i += 2) {
    map[String(attrArr[i]).toLowerCase()] = String(attrArr[i + 1] ?? '');
  }
  return map;
}

function collectCdpNodeText(node, depth = 0) {
  if (!node || depth > 4) return '';
  if (node.nodeType === 3 && node.nodeValue) return String(node.nodeValue);
  const parts = [];
  if (Array.isArray(node.children)) {
    for (const c of node.children) parts.push(collectCdpNodeText(c, depth + 1));
  }
  if (Array.isArray(node.shadowRoots)) {
    for (const sr of node.shadowRoots) parts.push(collectCdpNodeText(sr, depth + 1));
  }
  return parts.join(' ').replace(/\s+/g, ' ').trim();
}

async function captureCdpPierceSnapshot(cdpSend, options = {}) {
  if (typeof cdpSend !== 'function') return null;
  const maxNodes = Math.min(Math.max(Number(options.maxNodes) || 250, 10), 600);
  const interactiveOnly = options.interactiveOnly === true;
  const startRefIndex = Math.max(0, Number(options.startRefIndex) || 0);
  const excludedIds = options.excludedBackendIds instanceof Set ? options.excludedBackendIds : new Set();

  await cdpSend('DOM.enable').catch(() => {});
  const doc = await cdpSend('DOM.getDocument', { depth: -1, pierce: true }).catch(() => null);
  const rootNode = doc?.root;
  if (!rootNode) return null;

  const elements = [];
  const refMap = new Map();
  const lines = [];
  const textParts = [];
  let refIdx = startRefIndex;

  const ROLE_FROM_TAG = {
    a: 'link',
    button: 'button',
    textarea: 'textbox',
    select: 'combobox',
    h1: 'heading',
    h2: 'heading',
    h3: 'heading',
    h4: 'heading',
  };
  const INTERACTIVE_TAGS = new Set(['a', 'button', 'input', 'textarea', 'select']);
  const SKIP_TAGS = new Set(['script', 'style', 'noscript', 'svg', 'path', 'meta', 'link', 'head']);

  function isHudNode(node, attrs) {
    if (node.backendNodeId && excludedIds.has(node.backendNodeId)) return true;
    if (attrs.id === '__panvo_muse_hud' || Object.prototype.hasOwnProperty.call(attrs, 'data-panvo-hud')) return true;
    return false;
  }

  function visit(node, depth) {
    if (!node || typeof node !== 'object') return;
    if (node.nodeType === 3) {
      const t = String(node.nodeValue || '').replace(/\s+/g, ' ').trim();
      if (t && textParts.length < 300) textParts.push(t);
      return;
    }
    const tag = String(node.localName || node.nodeName || '').toLowerCase();
    if (SKIP_TAGS.has(tag)) return;
    const attrs = parseCdpAttributes(node.attributes);
    if (isHudNode(node, attrs)) return;

    if (elements.length < maxNodes) {
      const explicitRole = String(attrs.role || '').toLowerCase();
      let role = explicitRole || ROLE_FROM_TAG[tag] || '';
      if (!role && tag === 'input') {
        const typ = String(attrs.type || '').toLowerCase();
        if (typ === 'hidden') role = '';
        else if (typ === 'checkbox') role = 'checkbox';
        else if (typ === 'radio') role = 'radio';
        else if (typ === 'submit' || typ === 'button') role = 'button';
        else role = 'textbox';
      }
      if (!role && attrs.contenteditable === 'true') role = 'textbox';

      const isInteractive = INTERACTIVE_ROLES.has(role) || (INTERACTIVE_TAGS.has(tag) && role !== '');
      const isStructural = !interactiveOnly && STRUCTURAL_ROLES.has(role);
      const isHidden = Object.prototype.hasOwnProperty.call(attrs, 'hidden') || attrs['aria-hidden'] === 'true';

      if ((isInteractive || isStructural) && !isHidden && node.backendNodeId) {
        const label = (
          attrs['aria-label'] ||
          collectCdpNodeText(node) ||
          attrs.value ||
          attrs.placeholder ||
          attrs.title ||
          ''
        ).replace(/\s+/g, ' ').trim().slice(0, 120);

        if (isInteractive || label) {
          refIdx++;
          const ref = `e${refIdx}`;
          const disabled = Object.prototype.hasOwnProperty.call(attrs, 'disabled') || attrs['aria-disabled'] === 'true';
          const entry = {
            ref,
            role: role || 'generic',
            name: label,
            value: attrs.value ? attrs.value.slice(0, 100) : undefined,
            backendDOMNodeId: node.backendNodeId,
            interactive: isInteractive,
            disabled: disabled || undefined,
            isSubmit: (tag === 'button' && (!attrs.type || attrs.type === 'submit')) || (tag === 'input' && attrs.type === 'submit') || undefined,
          };
          elements.push(entry);
          refMap.set(ref, entry);
          const attrList = [];
          if (entry.value) attrList.push(`value=${JSON.stringify(entry.value.slice(0, 50))}`);
          if (entry.disabled) attrList.push('disabled');
          const attrPart = attrList.length ? ` (${attrList.join(', ')})` : '';
          lines.push(`${'  '.repeat(Math.min(depth, 6))}- ${entry.role} ${JSON.stringify(label)}${attrPart} [ref=${ref}]`);
        }
      }
    }

    if (Array.isArray(node.children)) {
      for (const c of node.children) visit(c, depth + 1);
    }
    if (Array.isArray(node.shadowRoots)) {
      for (const sr of node.shadowRoots) visit(sr, depth + 1);
    }
    if (node.contentDocument) {
      visit(node.contentDocument, depth + 1);
    }
  }

  visit(rootNode, 0);
  if (!elements.length) return null;
  return {
    elements,
    refMap,
    treeText: lines.join('\n'),
    text: textParts.join(' ').slice(0, 6000),
    source: 'cdp-pierce',
    lastRefIndex: refIdx,
  };
}

function annotateCapabilityProbe(res, pageText = '') {
  if (!res || typeof res !== 'object') return res;
  const textSample = String(pageText || res.text || '').trim();
  const elemCount = Array.isArray(res.elements) ? res.elements.length : 0;
  if (elemCount === 0 && textSample.length >= 20 && !res.scopeNotFound) {
    res.antiBotSuspected = true;
    res.capabilityWarning = '页面存在可见文字但 AX/DOM/CDP 均返回 0 个可交互元素（可能为反爬屏蔽元素查询、重 Shadow DOM 或纯 div 渲染）。请立即切换为 browser_screenshot + 坐标点击，或调用 browser_request_takeover，不要反复重试快照或刷新。';
  }
  return res;
}

async function captureAxSnapshot(wc, cdpSend, options = {}) {
  const maxNodes = Math.min(Math.max(Number(options.maxNodes) || 250, 20), 600);
  const includeText = options.includeText !== false;
  const selector = options.selector ? String(options.selector).trim() : '';
  const query = options.query ? String(options.query).trim() : '';
  const viewportOnly = options.viewportOnly === true;
  const interactiveOnly = options.interactiveOnly === true;
  const focusModal = options.focusModal !== false;
  const startRefIndex = Math.max(0, Number(options.startRefIndex) || 0);
  const axTimeoutMs = Math.min(10000, Math.max(500, Number(options.axTimeoutMs) || 2500));
  let result = null;

  const useFastDom = !!(selector || viewportOnly || query);
  let modalDetected = false;
  if (!useFastDom && focusModal && canEvalPageJs(wc)) {
    const m = await detectVisibleModal(wc, 150);
    if (m.hasModal) modalDetected = true;
  }

  if (useFastDom || modalDetected) {
    result = await captureDomFallback(wc, {
      maxNodes,
      selector,
      query,
      viewportOnly,
      interactiveOnly,
      focusModal,
      includeText,
      startRefIndex,
      preserveExistingDomRefs: true,
    });
    if (result.elements.length === 0 && !selector && !query && typeof cdpSend === 'function') {
      const excludedIds = await collectHudBackendNodeIds(cdpSend).catch(() => new Set());
      const pierced = await captureCdpPierceSnapshot(cdpSend, {
        maxNodes,
        interactiveOnly,
        startRefIndex,
        excludedBackendIds: excludedIds,
      }).catch(() => null);
      if (pierced && pierced.elements.length > 0) {
        result = {
          ...result,
          ...pierced,
          text: includeText ? (result.text || pierced.text) : undefined,
        };
      }
    }
    if (!includeText || query) delete result.text;
    annotateCapabilityProbe(result, result.text);
    result.timestamp = Date.now();
    return result;
  }

  if (typeof cdpSend === 'function') {
    try {
      const axPromise = (async () => {
        await cdpSend('Accessibility.enable').catch(() => {});
        return Promise.all([
          cdpSend('Accessibility.getFullAXTree'),
          collectHudBackendNodeIds(cdpSend),
          cdpSend('Page.getFrameTree').catch(() => null),
        ]);
      })();
      const timed = await withSoftTimeout(axPromise, axTimeoutMs, null);
      if (timed) {
        const [axRes, excludedIds, frameTreeRes] = timed;
        const built = buildAxTreeFromCdp(axRes?.nodes, maxNodes, excludedIds, { interactiveOnly, startRefIndex: 0, maxRepeat: options.maxRepeat });
        if (built && built.elements.length > 0) {
          const mergedElements = built.elements.slice();
          const mergedRefMap = new Map(built.refMap);
          const treeBlocks = [built.treeText];
          let curRefIdx = built.lastRefIndex;
          let totalPruned = built.prunedCount || 0;
          let frameCount = 0;
          const childFrames = [];
          const collectFrames = (node) => {
            if (!node || typeof node !== 'object') return;
            const kids = Array.isArray(node.childFrames) ? node.childFrames : [];
            for (const kid of kids) {
              if (childFrames.length >= 6) break;
              const f = kid?.frame;
              const fu = String(f?.url || '').trim();
              if (f?.id && (!fu || /^https?:\/\//i.test(fu) || fu === 'about:blank' || fu === 'about:srcdoc')) {
                childFrames.push(f);
              }
              collectFrames(kid);
            }
          };
          if (frameTreeRes?.frameTree) collectFrames(frameTreeRes.frameTree);
          const remainingBudget = maxNodes - mergedElements.length;
          if (childFrames.length > 0 && remainingBudget >= 8) {
            const subResults = await withSoftTimeout(
              Promise.all(childFrames.map(f => cdpSend('Accessibility.getFullAXTree', { frameId: f.id }).then(r => ({ frame: f, nodes: r?.nodes })).catch(() => null))),
              Math.min(1000, Math.floor(axTimeoutMs * 0.4)),
              []
            );
            for (const sub of (Array.isArray(subResults) ? subResults : [])) {
              if (!sub || !Array.isArray(sub.nodes) || !sub.nodes.length) continue;
              const budget = maxNodes - mergedElements.length;
              if (budget < 4) break;
              let label = String(sub.frame.name || '').trim();
              if (!label) {
                const rawFu = String(sub.frame.url || '').trim();
                if (!rawFu || rawFu === 'about:blank' || rawFu === 'about:srcdoc') {
                  label = rawFu || `frame:${String(sub.frame.id).slice(0, 12)}`;
                } else {
                  try {
                    const u = new URL(rawFu);
                    label = (u.host + u.pathname).slice(0, 48);
                  } catch { label = rawFu.slice(0, 48); }
                }
              }
              const subBuilt = buildAxTreeFromCdp(sub.nodes, budget, excludedIds, {
                interactiveOnly,
                startRefIndex: curRefIdx,
                maxRepeat: options.maxRepeat,
                frameId: sub.frame.id,
                frameLabel: label,
              });
              if (subBuilt && subBuilt.elements.length > 0) {
                frameCount++;
                curRefIdx = subBuilt.lastRefIndex;
                totalPruned += subBuilt.prunedCount || 0;
                for (const el of subBuilt.elements) {
                  mergedElements.push(el);
                  mergedRefMap.set(el.ref, el);
                }
                treeBlocks.push(`[iframe: ${label}]\n${subBuilt.treeText}`);
              }
            }
          }
          let pageText = '';
          let overlayWarning = '';
          if (includeText && canEvalPageJs(wc)) {
            try {
              const probe = await withSoftTimeout(evalPageJs(wc, `(() => {
                let text = (document.body?.innerText || '').replace(/\\n{3,}/g, '\\n\\n').trim().slice(0, 5200);
                try {
                  const iframes = document.querySelectorAll('iframe');
                  const fTexts = [];
                  for (let i = 0; i < iframes.length && fTexts.length < 4; i++) {
                    const f = iframes[i];
                    const fr = f.getBoundingClientRect();
                    if (fr.width < 20 || fr.height < 20) continue;
                    try {
                      const ft = (f.contentDocument?.body?.innerText || '').replace(/\\n{3,}/g, '\\n\\n').trim().slice(0, 1200);
                      if (ft) {
                        const lbl = String(f.getAttribute('title') || f.getAttribute('aria-label') || f.id || f.name || ('iframe#' + (i + 1))).trim().slice(0, 40);
                        fTexts.push('[iframe ' + lbl + '] ' + ft);
                      }
                    } catch {}
                  }
                  if (fTexts.length) text = (text ? text + '\\n\\n' : '') + fTexts.join('\\n\\n');
                } catch {}
                text = text.slice(0, 6000);
                let blocker = '';
                try {
                  const vw = window.innerWidth || 1280;
                  const vh = window.innerHeight || 800;
                  const hit = document.elementFromPoint(Math.floor(vw / 2), Math.floor(vh / 2));
                  if (hit && !(hit.closest && hit.closest('#__panvo_muse_hud,[data-panvo-hud]'))) {
                    let cur = hit;
                    for (let d = 0; d < 6 && cur && cur !== document.body; d++, cur = cur.parentElement) {
                      const cs = getComputedStyle(cur);
                      const zi = parseInt(cs.zIndex, 10) || 0;
                      if ((cs.position === 'fixed' || cs.position === 'sticky') && zi >= 100) {
                        const r = cur.getBoundingClientRect();
                        if (r.width >= vw * 0.35 && r.height >= vh * 0.25) {
                          const role = cur.getAttribute('role') || cur.tagName.toLowerCase();
                          const lbl = (cur.getAttribute('aria-label') || cur.id || '').slice(0, 40);
                          blocker = lbl ? (role + ' ' + lbl) : role;
                          break;
                        }
                      }
                    }
                  }
                } catch {}
                return { text, blocker };
              })()`, true), 250, null);
              if (probe && typeof probe === 'object') {
                pageText = String(probe.text || '');
                if (probe.blocker) overlayWarning = `页面中央检测到高层级浮层遮挡（${probe.blocker}），若点击目标失败请先关闭弹窗或遮罩`;
              }
            } catch {}
          }
          result = {
            title: typeof wc.getTitle === 'function' ? wc.getTitle() : '',
            url: typeof wc.getURL === 'function' ? wc.getURL() : '',
            elements: mergedElements,
            refMap: mergedRefMap,
            treeText: treeBlocks.join('\n'),
            text: includeText ? pageText : undefined,
            source: 'cdp-ax',
            scope: 'full',
            scopedToModal: false,
            lastRefIndex: curRefIdx,
            ...(frameCount > 0 ? { frameCount } : {}),
            ...(overlayWarning ? { overlayWarning } : {}),
            ...(totalPruned > 0 ? { prunedCount: totalPruned } : {}),
          };
        }
      }
    } catch {}
  }

  if (!result) {
    result = await captureDomFallback(wc, {
      maxNodes,
      interactiveOnly,
      focusModal: false,
      includeText,
      startRefIndex,
      preserveExistingDomRefs: startRefIndex > 0,
    });
    if (result.elements.length === 0 && typeof cdpSend === 'function') {
      const excludedIds = await collectHudBackendNodeIds(cdpSend).catch(() => new Set());
      const pierced = await captureCdpPierceSnapshot(cdpSend, {
        maxNodes,
        interactiveOnly,
        startRefIndex,
        excludedBackendIds: excludedIds,
      }).catch(() => null);
      if (pierced && pierced.elements.length > 0) {
        result = {
          title: result.title || (typeof wc.getTitle === 'function' ? wc.getTitle() : ''),
          url: result.url || (typeof wc.getURL === 'function' ? wc.getURL() : ''),
          ...pierced,
          text: includeText ? (result.text || pierced.text) : undefined,
          scope: 'full',
          scopedToModal: false,
        };
      }
    }
    if (!includeText) delete result.text;
  }

  annotateCapabilityProbe(result, result.text);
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
      old.pressed !== el.pressed ||
      old.expanded !== el.expanded ||
      old.selected !== el.selected ||
      old.disabled !== el.disabled
    ) {
      changed.push({
        ref: el.ref,
        role: el.role,
        name: el.name,
        before: { value: old.value, checked: old.checked, pressed: old.pressed, expanded: old.expanded, disabled: old.disabled, selected: old.selected },
        after: { value: el.value, checked: el.checked, pressed: el.pressed, expanded: el.expanded, disabled: el.disabled, selected: el.selected },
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

async function healRefInDom(wc, refEntry, doFocus = false) {
  if (!canEvalPageJs(wc) || !refEntry || !refEntry.name) return null;
  const targetName = String(refEntry.name || '').replace(/\s+/g, ' ').trim();
  if (!targetName) return null;
  const targetRole = String(refEntry.role || '').toLowerCase();
  const bindKey = refEntry.domRefId || ('heal_' + (refEntry.ref || Date.now().toString(36)));
  try {
    const res = await evalPageJs(wc, `(() => {
      const wantName = ${JSON.stringify(targetName.toLowerCase())};
      const wantRole = ${JSON.stringify(targetRole)};
      const doFocus = ${JSON.stringify(!!doFocus)};
      const bindKey = ${JSON.stringify(bindKey)};
      const baseSel = 'a[href],button,input,textarea,select,[role="button"],[role="link"],[role="textbox"],[role="searchbox"],[role="combobox"],[role="option"],[role="tab"],[role="menuitem"],[role="checkbox"],[role="radio"],[role="switch"],[contenteditable="true"]';
      const modals = Array.from(document.querySelectorAll('dialog[open],[role="alertdialog"],[role="dialog"][aria-modal="true"]'))
        .filter(m => {
          if (m.closest && m.closest('#__panvo_muse_hud,[data-panvo-hud]')) return false;
          const r = m.getBoundingClientRect();
          return r.width >= 40 && r.height >= 30;
        });
      const root = modals.length ? modals[modals.length - 1] : document;
      const queryAllDeep = (startRoot, s, depth = 0, outArr = []) => {
        if (!startRoot || depth > 6) return outArr;
        try {
          const direct = startRoot.querySelectorAll(s);
          for (let i = 0; i < direct.length; i++) outArr.push(direct[i]);
          const all = startRoot.querySelectorAll('*');
          for (let i = 0; i < all.length; i++) {
            const n = all[i];
            if (n.shadowRoot && !(n.closest && n.closest('#__panvo_muse_hud,[data-panvo-hud]'))) {
              queryAllDeep(n.shadowRoot, s, depth + 1, outArr);
            }
          }
        } catch {}
        return outArr;
      };
      const els = queryAllDeep(root, baseSel);
      const exact = [];
      for (const el of els) {
        if (el.closest && el.closest('#__panvo_muse_hud,[data-panvo-hud]')) continue;
        const r = el.getBoundingClientRect();
        if (r.width <= 0 || r.height <= 0) continue;
        const cs = getComputedStyle(el);
        if (cs.display === 'none' || cs.visibility === 'hidden' || parseFloat(cs.opacity) <= 0.01) continue;
        const tag = el.tagName.toLowerCase();
        const role = (el.getAttribute('role') || (
          tag === 'a' ? 'link' :
          tag === 'button' ? 'button' :
          tag === 'textarea' ? 'textbox' :
          tag === 'select' ? 'combobox' :
          tag === 'input' ? (el.type === 'checkbox' ? 'checkbox' : el.type === 'radio' ? 'radio' : (el.type === 'submit' || el.type === 'button' ? 'button' : 'textbox')) :
          'generic'
        )).toLowerCase();
        if (wantRole && role !== wantRole && !(wantRole === 'generic')) continue;
        const n = (el.getAttribute('aria-label') || el.innerText || el.value || el.placeholder || el.getAttribute('data-placeholder') || el.title || '').replace(/\\s+/g, ' ').trim().toLowerCase();
        if (n === wantName) exact.push(el);
      }
      if (!exact.length) return null;
      const vw = window.innerWidth || 1280;
      const vh = window.innerHeight || 800;
      const inVp = exact.filter(el => {
        const r = el.getBoundingClientRect();
        return r.bottom > 0 && r.top < vh && r.right > 0 && r.left < vw;
      });
      const chosen = inVp.length === 1 ? inVp[0] : (exact.length === 1 ? exact[0] : null);
      if (!chosen) return null;
      if (!(window.__panvoDomRefs instanceof Map)) window.__panvoDomRefs = new Map();
      window.__panvoDomRefs.set(bindKey, chosen);
      try { chosen.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' }); } catch {}
      if (doFocus && typeof chosen.focus === 'function') chosen.focus();
      const r = chosen.getBoundingClientRect();
      return {
        __panvoHealed: true,
        bindKey,
        focused: doFocus ? (document.activeElement === chosen || (chosen.getRootNode && chosen.getRootNode().activeElement === chosen)) : false,
        x: Math.round(r.x + r.width / 2),
        y: Math.round(r.y + r.height / 2),
      };
    })()`, true);
    if (res && res.__panvoHealed === true && Number.isFinite(res.x) && Number.isFinite(res.y)) {
      refEntry.domRefId = res.bindKey || bindKey;
      return res;
    }
  } catch {}
  return null;
}

async function resolveRefPoint(wc, cdpSend, refEntry) {
  if (!refEntry) return null;
  if (refEntry.domRefId && canEvalPageJs(wc)) {
    try {
      const pt = await evalPageJs(wc, `(() => {
        const el = window.__panvoDomRefs && window.__panvoDomRefs.get(${JSON.stringify(refEntry.domRefId)});
        if (!el || !el.isConnected) return null;
        try { el.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' }); } catch {}
        const r = el.getBoundingClientRect();
        if (r.width <= 0 && r.height <= 0) return null;
        let ox = 0, oy = 0;
        try {
          let w = el.ownerDocument && el.ownerDocument.defaultView;
          while (w && w !== window && w.frameElement) {
            const fr = w.frameElement.getBoundingClientRect();
            ox += fr.left;
            oy += fr.top;
            w = w.parent;
          }
        } catch {}
        return { x: Math.round(ox + r.x + r.width / 2), y: Math.round(oy + r.y + r.height / 2) };
      })()`, true);
      if (pt && Number.isFinite(pt.x) && Number.isFinite(pt.y)) {
        return { ...pt, resolvedVia: 'dom-ref' };
      }
    } catch {}
  }
  if (refEntry.backendDOMNodeId && typeof cdpSend === 'function') {
    try {
      await cdpSend('DOM.enable').catch(() => {});
      await cdpSend('DOM.scrollIntoViewIfNeeded', { backendNodeId: refEntry.backendDOMNodeId }).catch(() => {});
      try {
        const quadsRes = await cdpSend('DOM.getContentQuads', { backendNodeId: refEntry.backendDOMNodeId });
        const quads = Array.isArray(quadsRes?.quads) ? quadsRes.quads : [];
        for (const q of quads) {
          if (!Array.isArray(q) || q.length < 8) continue;
          const minX = Math.min(q[0], q[2], q[4], q[6]);
          const maxX = Math.max(q[0], q[2], q[4], q[6]);
          const minY = Math.min(q[1], q[3], q[5], q[7]);
          const maxY = Math.max(q[1], q[3], q[5], q[7]);
          if (maxX - minX >= 2 && maxY - minY >= 2) {
            const x = Math.round((q[0] + q[2] + q[4] + q[6]) / 4);
            const y = Math.round((q[1] + q[3] + q[5] + q[7]) / 4);
            if (x >= 0 && y >= 0) {
              return { x, y, resolvedVia: 'cdp-content-quad' };
            }
          }
        }
      } catch {}
      const box = await cdpSend('DOM.getBoxModel', { backendNodeId: refEntry.backendDOMNodeId });
      const quad = box?.model?.border || box?.model?.content;
      if (Array.isArray(quad) && quad.length >= 8) {
        const x = Math.round((quad[0] + quad[2] + quad[4] + quad[6]) / 4);
        const y = Math.round((quad[1] + quad[3] + quad[5] + quad[7]) / 4);
        if (x >= 0 && y >= 0) {
          return { x, y, resolvedVia: 'cdp-box-model' };
        }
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
  const healed = await healRefInDom(wc, refEntry, false);
  if (healed) return { x: healed.x, y: healed.y, resolvedVia: 'semantic-heal' };
  if (refEntry.selector && canEvalPageJs(wc)) {
    try {
      const pt = await evalPageJs(wc, `(() => {
        const el = document.querySelector(${JSON.stringify(refEntry.selector)});
        if (!el) return null;
        el.scrollIntoView({ block: 'center', inline: 'center' });
        const r = el.getBoundingClientRect();
        return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) };
      })()`, true);
      if (pt && Number.isFinite(pt.x) && Number.isFinite(pt.y)) return { ...pt, resolvedVia: 'dom-selector' };
    } catch {}
  }
  if (refEntry.rect && Number.isFinite(refEntry.rect.x)) {
    return { x: refEntry.rect.x, y: refEntry.rect.y, resolvedVia: 'cached-rect' };
  }
  return null;
}

async function focusRefNode(wc, cdpSend, refEntry) {
  if (!refEntry) return false;
  if (refEntry.domRefId && canEvalPageJs(wc)) {
    try {
      const focused = await evalPageJs(wc, `(() => {
        const el = window.__panvoDomRefs && window.__panvoDomRefs.get(${JSON.stringify(refEntry.domRefId)});
        if (!el || !el.isConnected) return false;
        try { el.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' }); } catch {}
        if (typeof el.focus === 'function') el.focus();
        return document.activeElement === el || (el.getRootNode && el.getRootNode().activeElement === el);
      })()`, true);
      if (focused === true) return true;
    } catch {}
  }
  if (refEntry.backendDOMNodeId && typeof cdpSend === 'function') {
    try {
      await cdpSend('DOM.enable').catch(() => {});
      await cdpSend('DOM.scrollIntoViewIfNeeded', { backendNodeId: refEntry.backendDOMNodeId }).catch(() => {});
      await cdpSend('DOM.focus', { backendNodeId: refEntry.backendDOMNodeId });
      return true;
    } catch {}
  }
  const healed = await healRefInDom(wc, refEntry, true);
  if (healed && healed.focused) return true;
  const pt = healed || (await resolveRefPoint(wc, cdpSend, refEntry));
  if (pt && typeof cdpSend === 'function') {
    await cdpSend('Input.dispatchMouseEvent', { type: 'mousePressed', x: pt.x, y: pt.y, button: 'left', clickCount: 1 });
    await cdpSend('Input.dispatchMouseEvent', { type: 'mouseReleased', x: pt.x, y: pt.y, button: 'left', clickCount: 1 });
    return true;
  }
  return false;
}

module.exports = {
  captureAxSnapshot,
  captureCdpPierceSnapshot,
  detectVisibleModal,
  getDomEpoch,
  probePageState,
  diffSnapshots,
  resolveRefPoint,
  focusRefNode,
  isDangerousAction,
  buildAxTreeFromCdp,
};

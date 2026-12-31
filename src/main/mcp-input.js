// Panvo — MCP CDP input, clipboard & editor verification helpers (extracted from mcp.js)

const KEY_DEFS = {
  Enter: { key: 'Enter', code: 'Enter', keyCode: 13, text: '\r' },
  Tab: { key: 'Tab', code: 'Tab', keyCode: 9 },
  Escape: { key: 'Escape', code: 'Escape', keyCode: 27 },
  Backspace: { key: 'Backspace', code: 'Backspace', keyCode: 8 },
  Delete: { key: 'Delete', code: 'Delete', keyCode: 46 },
  Space: { key: ' ', code: 'Space', keyCode: 32, text: ' ' },
  ' ': { key: ' ', code: 'Space', keyCode: 32, text: ' ' },
  ArrowUp: { key: 'ArrowUp', code: 'ArrowUp', keyCode: 38 },
  ArrowDown: { key: 'ArrowDown', code: 'ArrowDown', keyCode: 40 },
  ArrowLeft: { key: 'ArrowLeft', code: 'ArrowLeft', keyCode: 37 },
  ArrowRight: { key: 'ArrowRight', code: 'ArrowRight', keyCode: 39 },
  Home: { key: 'Home', code: 'Home', keyCode: 36 },
  End: { key: 'End', code: 'End', keyCode: 35 },
  PageUp: { key: 'PageUp', code: 'PageUp', keyCode: 33 },
  PageDown: { key: 'PageDown', code: 'PageDown', keyCode: 34 },
};

const MODIFIER_BITS = { Alt: 1, Control: 2, Ctrl: 2, Meta: 4, Command: 4, Cmd: 4, Shift: 8 };

function createMcpInput({
  electron,
  ensureDebugger,
  withAiFocusPreserved,
  withAiCdpInputBypass,
  cdpEval,
  sleep,
  logger,
}) {
  async function dispatchMouseClick(wc, x, y, button = 'left', clickCount = 1, winId = null) {
    const dbg = await ensureDebugger(wc, winId);
    const btn = ['left', 'right', 'middle'].includes(button) ? button : 'left';
    const count = Math.min(3, Math.max(1, Number(clickCount) || 1));
    await withAiFocusPreserved(wc, () => withAiCdpInputBypass(wc, async () => {
      await dbg.sendCommand('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y, button: 'none', clickCount: 0 });
      for (let i = 1; i <= count; i++) {
        await dbg.sendCommand('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: btn, clickCount: i });
        await dbg.sendCommand('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: btn, clickCount: i });
      }
    }));
  }

  function nativeVkField(keyCode) {
    // On macOS, CDP nativeVirtualKeyCode expects Carbon kVK_* hardware scan codes,
    // NOT Windows VK / ASCII codes (e.g. '+'=43 is kVK_ANSI_Comma, '`'=96 is kVK_F5/Dictation,
    // '6'/'7'=54/55 are kVK_RightCommand/kVK_Command). Omitting it on darwin lets Chromium
    // derive the proper macOS key event from key/code/windowsVirtualKeyCode.
    return process.platform === 'darwin' ? {} : { nativeVirtualKeyCode: keyCode };
  }

  async function dispatchKey(wc, keySpec, modifiers = [], winId = null) {
    const dbg = await ensureDebugger(wc, winId);
    let mods = Array.isArray(modifiers) ? [...modifiers] : [];
    let keyName = String(keySpec || '');
    if (keyName.includes('+') && keyName.length > 1) {
      const parts = keyName.split('+');
      keyName = parts.pop();
      mods = mods.concat(parts);
    }
    let modMask = 0;
    for (const m of mods) modMask |= (MODIFIER_BITS[m] || 0);
    const def = KEY_DEFS[keyName];
    const key = def ? def.key : keyName;
    const code = def ? def.code : (key.length === 1 && /[a-zA-Z]/.test(key) ? 'Key' + key.toUpperCase() : '');
    const keyCode = def ? def.keyCode : (key.length === 1 ? key.toUpperCase().charCodeAt(0) : 0);
    const text = def?.text || (key.length === 1 && !modMask ? key : undefined);
    const nativeVk = nativeVkField(keyCode);
    await withAiFocusPreserved(wc, () => withAiCdpInputBypass(wc, async () => {
      await dbg.sendCommand('Input.dispatchKeyEvent', {
        type: text ? 'keyDown' : 'rawKeyDown',
        key, code,
        windowsVirtualKeyCode: keyCode,
        ...nativeVk,
        modifiers: modMask,
        ...(text ? { text, unmodifiedText: text } : {}),
      });
      await dbg.sendCommand('Input.dispatchKeyEvent', {
        type: 'keyUp',
        key, code,
        windowsVirtualKeyCode: keyCode,
        ...nativeVk,
        modifiers: modMask,
      });
    }));
  }

  let clipboardPasteQueue = Promise.resolve();
  function withClipboardLock(fn) {
    const next = clipboardPasteQueue.then(fn, fn);
    clipboardPasteQueue = next.catch(() => {});
    return next;
  }

  function getClipboard() {
    return electron.clipboard || null;
  }

  function snapshotUserClipboard() {
    const cb = getClipboard();
    if (!cb || typeof cb.writeText !== 'function') return null;
    try {
      const snap = {};
      if (typeof cb.readText === 'function') {
        const t = cb.readText();
        if (t) snap.text = t;
      }
      if (typeof cb.readHTML === 'function') {
        const h = cb.readHTML();
        if (h) snap.html = h;
      }
      if (typeof cb.readRTF === 'function') {
        const r = cb.readRTF();
        if (r) snap.rtf = r;
      }
      if (typeof cb.readImage === 'function') {
        const img = cb.readImage();
        if (img && typeof img.isEmpty === 'function' && !img.isEmpty()) snap.image = img;
      }
      return snap;
    } catch {
      return null;
    }
  }

  function restoreUserClipboard(snap) {
    const cb = getClipboard();
    if (!snap || !cb) return;
    const writeFallback = () => {
      try {
        let p = null;
        if (snap.image && typeof cb.writeImage === 'function') {
          p = cb.writeImage(snap.image);
        } else if (snap.text && typeof cb.writeText === 'function') {
          p = cb.writeText(snap.text);
        } else if (snap.html && typeof cb.writeHTML === 'function') {
          p = cb.writeHTML(snap.html);
        } else if (snap.rtf && typeof cb.writeRTF === 'function') {
          p = cb.writeRTF(snap.rtf);
        } else if (typeof cb.clear === 'function') {
          p = cb.clear();
        }
        if (p && typeof p.catch === 'function') p.catch(() => {});
      } catch { /* ignore */ }
    };
    try {
      // Electron 45+ exposes W3C-style clipboard.write(ClipboardItem[]) for atomic multi-format restore.
      const ClipboardItemCtor = electron.ClipboardItem;
      if (!snap.image && (snap.html || snap.rtf) && snap.text && typeof ClipboardItemCtor === 'function' && typeof cb.write === 'function') {
        const mimeMap = { 'text/plain': snap.text };
        if (snap.html) mimeMap['text/html'] = snap.html;
        if (snap.rtf) mimeMap['text/rtf'] = snap.rtf;
        const p = cb.write([new ClipboardItemCtor(mimeMap)]);
        if (p && typeof p.catch === 'function') p.catch(() => writeFallback());
        return;
      }
      if (!snap.image && (snap.html || snap.rtf) && snap.text && typeof ClipboardItemCtor !== 'function' && typeof cb.write === 'function') {
        const data = { text: snap.text };
        if (snap.html) data.html = snap.html;
        if (snap.rtf) data.rtf = snap.rtf;
        const p = cb.write(data);
        if (p && typeof p.catch === 'function') p.catch(() => writeFallback());
        return;
      }
      writeFallback();
    } catch {
      writeFallback();
    }
  }

  async function inspectFocusedEditor(wc, winId = null) {
    try {
      const res = await cdpEval(wc, `(() => {
        let doc = document;
        let el = doc.activeElement;
        let inIframe = false;
        let depth = 0;
        while (el && el.tagName === 'IFRAME' && depth < 4) {
          try {
            const innerDoc = el.contentDocument;
            if (!innerDoc) break;
            inIframe = true;
            doc = innerDoc;
            el = doc.activeElement;
            depth++;
          } catch { break; }
        }
        const formulaEl = document.querySelector('#t-formula-bar-input .cell-input, #t-formula-bar-input [contenteditable="true"], [data-testid="formula-bar-input"]');
        const formulaText = formulaEl ? String(formulaEl.innerText || formulaEl.textContent || formulaEl.value || '').slice(0, 4000) : null;
        const hasLargeCanvas = !!document.querySelector('.docs-texteventtarget-iframe, #waffle-grid-container, canvas') && Array.from(document.querySelectorAll('canvas')).some(c => {
          const r = c.getBoundingClientRect();
          return r.width >= 200 && r.height >= 150;
        });
        const hasDocsProxy = !!document.querySelector('.docs-texteventtarget-iframe, #waffle-grid-container');
        if (!el || el === doc.body || el === doc.documentElement) {
          if (inIframe && doc.body && doc.body.isContentEditable) {
            el = doc.body;
          } else {
            return { kind: (hasLargeCanvas || hasDocsProxy) ? 'canvas_proxy' : 'none', value: '', len: 0, formulaText, hasLargeCanvas: hasLargeCanvas || hasDocsProxy };
          }
        }
        const tag = (el.tagName || '').toLowerCase();
        const rect = typeof el.getBoundingClientRect === 'function' ? el.getBoundingClientRect() : { width: 0, height: 0, left: 0, top: 0 };
        const frameEl = inIframe ? doc.defaultView?.frameElement : null;
        const frameRect = frameEl && typeof frameEl.getBoundingClientRect === 'function' ? frameEl.getBoundingClientRect() : null;
        const isTinyOrOffscreen = (rect.width <= 4 || rect.height <= 4 || rect.left < -100 || rect.top < -100)
          || (frameRect && (frameRect.width <= 4 || frameRect.height <= 4 || frameRect.left < -100 || frameRect.top < -100));
        const isDocsEventFrame = !!(frameEl && String(frameEl.className || '').includes('docs-texteventtarget'));
        if (isDocsEventFrame || ((hasLargeCanvas || hasDocsProxy) && isTinyOrOffscreen)) {
          const v = String((tag === 'input' || tag === 'textarea') ? (el.value || '') : (el.innerText || el.textContent || '')).slice(0, 4000);
          return { kind: 'canvas_proxy', value: v, len: v.length, formulaText, hasLargeCanvas: true };
        }
        if (tag === 'input' || tag === 'textarea') {
          const v = String(el.value || '').slice(0, 4000);
          return { kind: tag, value: v, len: v.length, formulaText, hasLargeCanvas: hasLargeCanvas || hasDocsProxy };
        }
        if (el.isContentEditable) {
          const v = String(el.innerText || el.textContent || '').slice(0, 4000);
          return { kind: 'contenteditable', value: v, len: v.length, formulaText, hasLargeCanvas: hasLargeCanvas || hasDocsProxy };
        }
        return { kind: (hasLargeCanvas || hasDocsProxy) ? 'canvas_proxy' : 'none', value: '', len: 0, formulaText, hasLargeCanvas: hasLargeCanvas || hasDocsProxy };
      })()`, false, winId);
      return (res && typeof res === 'object' && typeof res.kind === 'string') ? res : null;
    } catch {
      return null;
    }
  }

  function evaluateWriteVerification(beforeState, afterState, text) {
    if (!text || !beforeState || !afterState) return {};
    if (afterState.formulaText !== null && beforeState.formulaText !== null && afterState.formulaText !== beforeState.formulaText) {
      return { verified: true };
    }
    if (afterState.kind === 'input' || afterState.kind === 'textarea' || afterState.kind === 'contenteditable') {
      const changed = afterState.value !== beforeState.value || afterState.len !== beforeState.len;
      if (changed) return { verified: true };
      return { verified: false, warning: 'Focused input value did not change after write; target may have lost focus or rejected input.' };
    }
    if (afterState.kind === 'none') {
      return { verified: false, warning: 'No editable element was focused during text write.' };
    }
    return {};
  }

  async function dispatchCharKey(dbg, ch) {
    if (ch === '\n' || ch === '\r') {
      const def = KEY_DEFS.Enter;
      const nativeVk = nativeVkField(def.keyCode);
      await dbg.sendCommand('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: def.key, code: def.code, windowsVirtualKeyCode: def.keyCode, ...nativeVk, text: def.text, unmodifiedText: def.text });
      await dbg.sendCommand('Input.dispatchKeyEvent', { type: 'keyUp', key: def.key, code: def.code, windowsVirtualKeyCode: def.keyCode, ...nativeVk });
      return;
    }
    if (ch === '\t') {
      const def = KEY_DEFS.Tab;
      const nativeVk = nativeVkField(def.keyCode);
      await dbg.sendCommand('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: def.key, code: def.code, windowsVirtualKeyCode: def.keyCode, ...nativeVk });
      await dbg.sendCommand('Input.dispatchKeyEvent', { type: 'keyUp', key: def.key, code: def.code, windowsVirtualKeyCode: def.keyCode, ...nativeVk });
      return;
    }
    const isAsciiLetter = ch.length === 1 && /[a-zA-Z]/.test(ch);
    const isAsciiDigit = ch.length === 1 && /[0-9]/.test(ch);
    const code = isAsciiLetter ? ('Key' + ch.toUpperCase()) : (isAsciiDigit ? ('Digit' + ch) : (ch === ' ' ? 'Space' : ''));
    const keyCode = (isAsciiLetter || isAsciiDigit || ch === ' ') ? ch.toUpperCase().charCodeAt(0) : 0;
    const nativeVk = nativeVkField(keyCode);
    await dbg.sendCommand('Input.dispatchKeyEvent', {
      type: 'keyDown',
      key: ch,
      ...(code ? { code } : {}),
      windowsVirtualKeyCode: keyCode,
      ...nativeVk,
      text: ch,
      unmodifiedText: ch,
    });
    await dbg.sendCommand('Input.dispatchKeyEvent', {
      type: 'keyUp',
      key: ch,
      ...(code ? { code } : {}),
      windowsVirtualKeyCode: keyCode,
      ...nativeVk,
    });
  }

  async function dispatchCharSequence(wc, text, winId = null) {
    const dbg = await ensureDebugger(wc, winId);
    const chars = Array.from(String(text || '').replace(/\r\n/g, '\n'));
    if (!chars.length) return;
    await withAiFocusPreserved(wc, () => withAiCdpInputBypass(wc, async () => {
      if (chars.length <= 200) {
        for (const ch of chars) { await dispatchCharKey(dbg, ch); }
      } else {
        await dispatchCharKey(dbg, chars[0]);
        const rest = chars.slice(1).join('');
        if (rest) await dbg.sendCommand('Input.insertText', { text: rest });
      }
    }));
  }

  async function dispatchTypeText(wc, text, winId = null, opts = {}) {
    if (!text) return { method: 'noop' };
    const dbg = await ensureDebugger(wc, winId);
    const beforeState = await inspectFocusedEditor(wc, winId);
    const useKeySeq = opts.byKey === true || beforeState?.kind === 'canvas_proxy';
    let method = useKeySeq ? 'key_sequence' : 'insert_text';
    if (useKeySeq) {
      await dispatchCharSequence(wc, text, winId);
    } else {
      await withAiFocusPreserved(wc, () => withAiCdpInputBypass(wc, () => dbg.sendCommand('Input.insertText', { text })));
    }
    let afterState = await inspectFocusedEditor(wc, winId);
    let verify = evaluateWriteVerification(beforeState, afterState, text);
    if (!useKeySeq && verify.verified === false && (beforeState?.kind === 'contenteditable' || beforeState?.hasLargeCanvas)) {
      await dispatchCharSequence(wc, text, winId);
      method = 'key_sequence_fallback';
      afterState = await inspectFocusedEditor(wc, winId);
      verify = evaluateWriteVerification(beforeState, afterState, text);
    }
    return { method, ...verify };
  }

  async function dispatchPasteText(wc, text, winId = null) {
    if (!text) return { method: 'noop' };
    const dbg = await ensureDebugger(wc, winId);
    const beforeState = await inspectFocusedEditor(wc, winId);
    const cb = getClipboard();
    let method = 'insert_text';
    if (cb && typeof cb.writeText === 'function') {
      let pastedViaClipboard = false;
      await withClipboardLock(async () => {
        const prevClip = snapshotUserClipboard();
        try {
          cb.writeText(text);
          const modMask = process.platform === 'darwin' ? MODIFIER_BITS.Meta : MODIFIER_BITS.Control;
          await withAiFocusPreserved(wc, () => withAiCdpInputBypass(wc, async () => {
            const nativeVk = nativeVkField(86);
            await dbg.sendCommand('Input.dispatchKeyEvent', {
              type: 'rawKeyDown',
              key: 'v',
              code: 'KeyV',
              windowsVirtualKeyCode: 86,
              ...nativeVk,
              modifiers: modMask,
              commands: ['paste'],
            });
            await dbg.sendCommand('Input.dispatchKeyEvent', {
              type: 'keyUp',
              key: 'v',
              code: 'KeyV',
              windowsVirtualKeyCode: 86,
              ...nativeVk,
              modifiers: modMask,
            });
            await sleep(80);
          }));
          pastedViaClipboard = true;
          method = 'clipboard_paste';
        } catch {
          pastedViaClipboard = false;
        } finally {
          restoreUserClipboard(prevClip);
        }
      });
      if (!pastedViaClipboard) {
        await withAiFocusPreserved(wc, () => withAiCdpInputBypass(wc, () => dbg.sendCommand('Input.insertText', { text })));
      }
    } else {
      await withAiFocusPreserved(wc, () => withAiCdpInputBypass(wc, () => dbg.sendCommand('Input.insertText', { text })));
    }
    const afterState = await inspectFocusedEditor(wc, winId);
    const verify = evaluateWriteVerification(beforeState, afterState, text);
    return { method, ...verify };
  }

  async function clearFocusedInput(wc, winId = null) {
    try {
      const cleared = await cdpEval(wc, `(() => {
        let doc = document;
        let el = doc.activeElement;
        let depth = 0;
        while (el && el.tagName === 'IFRAME' && depth < 4) {
          try {
            const innerDoc = el.contentDocument;
            if (!innerDoc) break;
            doc = innerDoc;
            el = doc.activeElement;
            depth++;
          } catch {
            break;
          }
        }
        if (!el || el === doc.body || el === doc.documentElement) {
          if (doc !== document && doc.body && doc.body.isContentEditable) {
            el = doc.body;
          } else {
            return false;
          }
        }
        const win = doc.defaultView || window;
        const tag = (el.tagName || '').toLowerCase();
        if (tag === 'input' || tag === 'textarea') {
          const proto = tag === 'textarea' ? win.HTMLTextAreaElement.prototype : win.HTMLInputElement.prototype;
          const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
          if (setter) setter.call(el, '');
          else el.value = '';
          el.dispatchEvent(new win.Event('input', { bubbles: true }));
          el.dispatchEvent(new win.Event('change', { bubbles: true }));
          return true;
        }
        if (el.isContentEditable) {
          if (typeof doc.execCommand === 'function') {
            try {
              const sel = win.getSelection && win.getSelection();
              if (sel) {
                const range = doc.createRange();
                range.selectNodeContents(el);
                sel.removeAllRanges();
                sel.addRange(range);
              }
              if (doc.execCommand('delete', false, null)) {
                el.dispatchEvent(new win.Event('input', { bubbles: true }));
                return true;
              }
            } catch {}
          }
          el.textContent = '';
          el.dispatchEvent(new win.Event('input', { bubbles: true }));
          return true;
        }
        return false;
      })()`, false, winId);
      if (cleared) return true;
    } catch (err) {
      logger.debug('mcp', 'clearFocusedInput fallback to select-all+backspace', { winId, error: String(err?.message || err) });
    }
    await dispatchKey(wc, 'a', [process.platform === 'darwin' ? 'Meta' : 'Control'], winId);
    await dispatchKey(wc, 'Backspace', [], winId);
    return false;
  }

  return {
    dispatchMouseClick,
    dispatchKey,
    dispatchTypeText,
    dispatchPasteText,
    clearFocusedInput,
  };
}

module.exports = { createMcpInput, KEY_DEFS, MODIFIER_BITS };

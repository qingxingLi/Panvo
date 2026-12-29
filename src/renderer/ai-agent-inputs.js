// Panvo Built-in AI Personal Assistant — Input Closure (Paste/Drop), Multi-Page Picker & Markdown Export
(() => {
  'use strict';

  const MAX_ATTACHED_FILES = 6;
  const MAX_TEXT_FILE_CHARS = 8000;
  const BINARY_ATTACHMENT_EXT_RE = /\.(?:pdf|zip|tar|gz|tgz|bz2|xz|7z|rar|exe|dll|so|dylib|dmg|pkg|msi|app|icns|ico|doc|docx|xls|xlsx|ppt|pptx|odt|ods|odp|epub|mobi|mp3|wav|ogg|flac|m4a|mp4|mov|avi|mkv|webm|wasm|bin|dat|sqlite|db)$/i;
  const BINARY_ATTACHMENT_MIME_RE = /^(?:application\/(?:pdf|zip|x-zip|x-rar|x-7z|x-tar|gzip|octet-stream|msword|vnd\.ms-|vnd\.openxmlformats-)|audio\/|video\/)/i;

  function isBinaryAttachmentFile(file) {
    if (!file) return false;
    const type = String(file.type || '').trim();
    if (/^image\//i.test(type)) return false;
    if (type && BINARY_ATTACHMENT_MIME_RE.test(type)) return true;
    const name = String(file.name || '').trim();
    if (name && BINARY_ATTACHMENT_EXT_RE.test(name)) return true;
    return false;
  }

  function extractPastedImages(clipboardData) {
    if (!clipboardData) return [];
    const files = [];
    const items = clipboardData.items ? Array.from(clipboardData.items) : [];
    for (const item of items) {
      if (item && item.kind === 'file' && /^image\//i.test(item.type || '')) {
        const f = typeof item.getAsFile === 'function' ? item.getAsFile() : null;
        if (f) files.push(f);
      }
    }
    if (!files.length && clipboardData.files) {
      for (const f of Array.from(clipboardData.files)) {
        if (f && /^image\//i.test(f.type || '')) files.push(f);
      }
    }
    return files;
  }

  function normalizeImageName(file, idx) {
    const raw = String(file?.name || '').trim();
    if (raw && raw.toLowerCase() !== 'image.png') return raw;
    const extMatch = String(file?.type || 'image/png').match(/image\/([a-z0-9]+)/i);
    const ext = (extMatch ? extMatch[1].toLowerCase() : 'png').replace('jpeg', 'jpg');
    const stamp = new Date().toISOString().replace(/[-:T.Z]/g, '').slice(0, 14);
    return `screenshot-${stamp}${idx > 0 ? `-${idx + 1}` : ''}.${ext}`;
  }

  const MAX_VISION_IMAGE_EDGE = 1600;
  const IMAGE_COMPRESS_THRESHOLD_BYTES = 350 * 1024;
  const THUMB_MAX_EDGE = 240;

  function compressImageDataUrl(dataUrl, mimeType = '') {
    return new Promise((resolve) => {
      const fallback = { dataUrl, thumbUrl: '' };
      if (!dataUrl || typeof Image === 'undefined' || typeof document === 'undefined') {
        resolve(fallback);
        return;
      }
      const isGif = /image\/gif/i.test(mimeType) || /^data:image\/gif/i.test(dataUrl);
      const img = new Image();
      img.onerror = () => resolve(fallback);
      img.onload = () => {
        try {
          const w = img.naturalWidth || img.width || 0;
          const h = img.naturalHeight || img.height || 0;
          if (!w || !h) { resolve(fallback); return; }

          let outUrl = dataUrl;
          const approxBytes = Math.floor(dataUrl.length * 0.75);
          if (!isGif && (w > MAX_VISION_IMAGE_EDGE || h > MAX_VISION_IMAGE_EDGE || approxBytes > IMAGE_COMPRESS_THRESHOLD_BYTES)) {
            const scale = Math.min(1, MAX_VISION_IMAGE_EDGE / Math.max(w, h));
            const tw = Math.max(1, Math.round(w * scale));
            const th = Math.max(1, Math.round(h * scale));
            const canvas = document.createElement('canvas');
            canvas.width = tw;
            canvas.height = th;
            const ctx = canvas.getContext('2d');
            if (ctx) {
              ctx.drawImage(img, 0, 0, tw, th);
              const compressed = canvas.toDataURL('image/jpeg', 0.85);
              if (compressed && compressed.length < dataUrl.length) {
                outUrl = compressed;
              }
            }
          }

          let thumbUrl = '';
          const tScale = Math.min(1, THUMB_MAX_EDGE / Math.max(w, h));
          const thumbW = Math.max(1, Math.round(w * tScale));
          const thumbH = Math.max(1, Math.round(h * tScale));
          const tCanvas = document.createElement('canvas');
          tCanvas.width = thumbW;
          tCanvas.height = thumbH;
          const tCtx = tCanvas.getContext('2d');
          if (tCtx) {
            tCtx.drawImage(img, 0, 0, thumbW, thumbH);
            const tUrl = tCanvas.toDataURL('image/jpeg', 0.72);
            if (tUrl && tUrl.length <= 49152) thumbUrl = tUrl;
          }
          resolve({ dataUrl: outUrl, thumbUrl });
        } catch {
          resolve(fallback);
        }
      };
      img.src = dataUrl;
    });
  }

  function readSingleFile(file, idx, fromPaste = false, onUnsupportedFile = null) {
    return new Promise((resolve) => {
      if (!file) { resolve(null); return; }
      const isImg = /^image\//i.test(file.type || '');
      if (!isImg && isBinaryAttachmentFile(file)) {
        onUnsupportedFile?.(file);
        resolve(null);
        return;
      }
      const reader = new FileReader();
      reader.onerror = () => resolve(null);
      if (isImg) {
        reader.onload = async () => {
          const rawUrl = String(reader.result || '');
          const { dataUrl, thumbUrl } = await compressImageDataUrl(rawUrl, file.type || '');
          resolve({
            name: fromPaste ? normalizeImageName(file, idx) : (file.name || normalizeImageName(file, idx)),
            kind: 'image',
            size: file.size || 0,
            dataUrl,
            ...(thumbUrl ? { thumbUrl } : {}),
          });
        };
        reader.readAsDataURL(file);
      } else {
        reader.onload = () => {
          const rawText = String(reader.result || '');
          if (/\x00/.test(rawText.slice(0, 2048))) {
            onUnsupportedFile?.(file);
            resolve(null);
            return;
          }
          resolve({
            name: file.name || `file-${idx + 1}.txt`,
            kind: 'file',
            size: file.size || 0,
            text: rawText.slice(0, MAX_TEXT_FILE_CHARS),
          });
        };
        reader.readAsText(file);
      }
    });
  }

  async function readFilesAsAttachments(fileList, existingCount = 0, opts = {}) {
    const maxFiles = Math.max(1, Number(opts.maxFiles) || MAX_ATTACHED_FILES);
    const remaining = Math.max(0, maxFiles - Number(existingCount || 0));
    if (!remaining) return [];
    const onUnsupported = typeof opts.onUnsupportedFile === 'function' ? opts.onUnsupportedFile : null;
    const candidates = [];
    for (const f of Array.from(fileList || [])) {
      if (!f) continue;
      if (!/^image\//i.test(f.type || '') && isBinaryAttachmentFile(f)) {
        onUnsupported?.(f);
        continue;
      }
      candidates.push(f);
      if (candidates.length >= remaining) break;
    }
    if (!candidates.length) return [];
    const results = await Promise.all(
      candidates.map((f, idx) => readSingleFile(f, idx, Boolean(opts.fromPaste), onUnsupported))
    );
    return results.filter(Boolean);
  }

  function bindPasteAndDrop({ host, input, getAttachedCount, onFilesAdded, onToast, tr, escHtml }) {
    if (input && input.dataset.pasteWired !== '1') {
      input.dataset.pasteWired = '1';
      input.addEventListener('paste', async (ev) => {
        const imgs = extractPastedImages(ev.clipboardData);
        if (!imgs.length) return;
        ev.preventDefault();
        const curCount = typeof getAttachedCount === 'function' ? getAttachedCount() : 0;
        const added = await readFilesAsAttachments(imgs, curCount, { fromPaste: true });
        if (added.length) onFilesAdded?.(added);
      });
    }

    if (!host || host.dataset.dropWired === '1') return;
    host.dataset.dropWired = '1';

    let overlay = host.querySelector('#ag-drop-overlay');
    if (!overlay) {
      overlay = document.createElement('div');
      overlay.id = 'ag-drop-overlay';
      overlay.style.cssText = [
        'display:none',
        'position:absolute',
        'inset:8px',
        'z-index:40',
        'border-radius:14px',
        'border:2px dashed var(--accent,#6366f1)',
        'background:rgba(99,102,241,0.10)',
        'backdrop-filter:blur(4px)',
        'align-items:center',
        'justify-content:center',
        'pointer-events:none',
        'font-size:13px',
        'font-weight:600',
        'color:var(--text,#1f2937)',
      ].join(';');
      overlay.innerHTML = `<span>${escHtml(tr('agent.dropFilesHint'))}</span>`;
      host.appendChild(overlay);
    }

    let dragDepth = 0;
    const setOverlay = (show) => {
      overlay.style.display = show ? 'flex' : 'none';
    };
    const hasFiles = (ev) => {
      const types = ev.dataTransfer?.types;
      if (!types) return false;
      return Array.from(types).includes('Files');
    };

    host.addEventListener('dragenter', (ev) => {
      if (!hasFiles(ev)) return;
      ev.preventDefault();
      dragDepth += 1;
      setOverlay(true);
    });
    host.addEventListener('dragover', (ev) => {
      if (!hasFiles(ev)) return;
      ev.preventDefault();
      if (ev.dataTransfer) ev.dataTransfer.dropEffect = 'copy';
      setOverlay(true);
    });
    host.addEventListener('dragleave', (ev) => {
      if (!hasFiles(ev)) return;
      dragDepth = Math.max(0, dragDepth - 1);
      if (dragDepth === 0) setOverlay(false);
    });
    host.addEventListener('drop', async (ev) => {
      dragDepth = 0;
      setOverlay(false);
      if (!hasFiles(ev)) return;
      ev.preventDefault();
      const files = ev.dataTransfer?.files;
      if (!files || !files.length) return;
      const curCount = typeof getAttachedCount === 'function' ? getAttachedCount() : 0;
      const added = await readFilesAsAttachments(files, curCount, {
        fromPaste: false,
        onUnsupportedFile: (f) => onToast?.(tr('agent.unsupportedBinaryFile', { name: f?.name || 'file' })),
      });
      if (added.length) onFilesAdded?.(added);
    });
  }

  function createPagePicker({ popEl, api, tr, escHtml, getAttachedPages, onConfirm, onToast }) {
    let open = false;
    let candidates = [];
    let selectedIds = new Set();
    let pendingAfterConfirm = null;

    function close() {
      open = false;
      pendingAfterConfirm = null;
      if (popEl) {
        popEl.classList.remove('open');
        popEl.innerHTML = '';
      }
    }

    function render() {
      if (!popEl) return;
      if (!open) {
        popEl.classList.remove('open');
        popEl.innerHTML = '';
        return;
      }
      const listHtml = candidates.length
        ? candidates.map((p) => {
          const checked = selectedIds.has(p.winId);
          let host = '';
          try { host = new URL(p.url).hostname; } catch { host = p.url; }
          return `<label style="display:flex;align-items:center;gap:8px;padding:6px 8px;border-radius:8px;cursor:pointer;font-size:12px;">
            <input type="checkbox" data-ag-page-chk="${p.winId}"${checked ? ' checked' : ''} style="margin:0;flex:0 0 auto;">
            ${window.PanvoAgentUI?.renderPageFavicon?.(p, escHtml) || ''}
            <span style="min-width:0;flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">
              <strong style="font-weight:500;">${escHtml(p.title || host)}</strong>
              <span style="display:block;font-size:11px;opacity:.65;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escHtml(host)}</span>
            </span>
          </label>`;
        }).join('')
        : `<div style="padding:10px 8px;font-size:12px;opacity:.7;text-align:center;">${escHtml(tr('agent.feedPageEmpty'))}</div>`;

      const count = selectedIds.size;
      popEl.innerHTML = `
        <div style="display:flex;align-items:center;justify-content:space-between;padding:4px 8px 6px;border-bottom:1px solid rgba(128,128,128,.16);font-size:11px;font-weight:600;opacity:.85;">
          <span>${escHtml(tr('agent.pagePickerTitle'))}</span>
          ${candidates.length > 1 ? `<button type="button" data-ag-page-all="1" style="border:none;background:none;color:var(--accent,#6366f1);cursor:pointer;font-size:11px;padding:0;">${escHtml(count === candidates.length ? tr('agent.pagePickerClearAll') : tr('agent.pagePickerSelectAll'))}</button>` : ''}
        </div>
        <div style="max-height:190px;overflow-y:auto;padding:4px 0;">${listHtml}</div>
        ${candidates.length ? `<div style="display:flex;justify-content:flex-end;gap:6px;padding:6px 8px 2px;border-top:1px solid rgba(128,128,128,.16);">
          <button type="button" data-ag-page-cancel="1" style="border:none;background:transparent;color:inherit;opacity:.75;font-size:11px;padding:4px 8px;border-radius:6px;cursor:pointer;">${escHtml(tr('common.cancel'))}</button>
          <button type="button" data-ag-page-ok="1"${count ? '' : ' disabled'} style="border:none;background:var(--accent,#6366f1);color:#fff;font-size:11px;font-weight:600;padding:4px 10px;border-radius:6px;cursor:pointer;${count ? '' : 'opacity:.45;cursor:not-allowed;'}">${escHtml(tr('agent.pagePickerConfirm', { count }))}</button>
        </div>` : ''}
      `;
      popEl.classList.add('open');
    }

    async function toggle(opts = {}) {
      if (open && !opts.forceOpen) {
        close();
        return;
      }
      pendingAfterConfirm = typeof opts.afterConfirm === 'function' ? opts.afterConfirm : null;
      const res = await api?.agentListFeedablePages?.().catch(() => null);
      if (!res?.ok || !Array.isArray(res.pages) || !res.pages.length) {
        close();
        onToast?.(tr('agent.feedPageEmpty'));
        return;
      }
      candidates = res.pages.slice(0, 12);
      const existing = typeof getAttachedPages === 'function' ? getAttachedPages() : [];
      selectedIds = new Set();
      if (opts.selectAll) {
        candidates.slice(0, 6).forEach(p => selectedIds.add(p.winId));
      } else if (existing.length) {
        existing.forEach(p => { if (p.winId) selectedIds.add(Number(p.winId)); });
      }
      if (!selectedIds.size && candidates[0]) {
        selectedIds.add(candidates[0].winId);
      }
      open = true;
      render();
    }

    if (popEl && popEl.dataset.pickerWired !== '1') {
      popEl.dataset.pickerWired = '1';
      popEl.addEventListener('change', (ev) => {
        const chk = ev.target?.closest?.('[data-ag-page-chk]');
        if (!chk) return;
        const id = Number(chk.dataset.agPageChk);
        if (chk.checked) {
          if (selectedIds.size >= 6) {
            chk.checked = false;
            onToast?.(tr('agent.pagePickerMaxLimit', { max: 6 }));
            return;
          }
          selectedIds.add(id);
        } else {
          selectedIds.delete(id);
        }
        render();
      });
      popEl.addEventListener('click', async (ev) => {
        ev.stopPropagation();
        if (ev.target?.closest?.('[data-ag-page-all]')) {
          if (selectedIds.size === candidates.length) selectedIds.clear();
          else candidates.slice(0, 6).forEach(p => selectedIds.add(p.winId));
          render();
          return;
        }
        if (ev.target?.closest?.('[data-ag-page-cancel]')) {
          close();
          return;
        }
        if (ev.target?.closest?.('[data-ag-page-ok]')) {
          const ids = [...selectedIds];
          const after = pendingAfterConfirm;
          close();
          if (!ids.length) return;
          const feedRes = await api?.agentFeedPages?.(ids).catch(() => null);
          if (feedRes?.ok && Array.isArray(feedRes.pages) && feedRes.pages.length) {
            onConfirm?.(feedRes.pages);
            if (after) await after(feedRes.pages);
          } else {
            onToast?.(feedRes?.error || tr('agent.feedPageEmpty'));
          }
        }
      });
    }

    return {
      isOpen: () => open,
      toggle,
      close,
    };
  }

  function folderBasenameFromPath(p) {
    const clean = String(p || '').replace(/[\\/]+$/, '');
    if (!clean) return String(p || '');
    const parts = clean.split(/[\\/]/);
    return parts[parts.length - 1] || clean;
  }

  function createFolderPicker({ popEl, api, ui, tr, escHtml, getSelectedFolders, onChange, onToggleOpen, onToast }) {
    let open = false;
    let recentFolders = [];
    let searchQuery = '';

    function getSelectedList() {
      const list = typeof getSelectedFolders === 'function' ? getSelectedFolders() : [];
      return Array.isArray(list) ? list.filter(x => typeof x === 'string' && x) : [];
    }

    function getDisplayItems() {
      const selected = getSelectedList();
      const map = new Map();
      for (const item of recentFolders) {
        if (item && item.path) map.set(item.path, item);
      }
      for (const p of selected) {
        if (!map.has(p)) {
          map.set(p, {
            path: p,
            name: folderBasenameFromPath(p),
            displayPath: p,
            exists: true,
          });
        }
      }
      const selectedSet = new Set(selected);
      const all = [...map.values()].sort((a, b) => {
        const aSel = selectedSet.has(a.path) ? 0 : 1;
        const bSel = selectedSet.has(b.path) ? 0 : 1;
        return aSel - bSel;
      });
      const q = searchQuery.trim().toLowerCase();
      if (!q) return all;
      return all.filter(it =>
        String(it.name || '').toLowerCase().includes(q)
        || String(it.displayPath || '').toLowerCase().includes(q)
        || String(it.path || '').toLowerCase().includes(q)
      );
    }

    function renderListOnly() {
      if (!popEl || !open) return;
      const listEl = popEl.querySelector('.ag-folder-list');
      if (!listEl) return;
      const U = typeof ui === 'function' ? ui() : window.PanvoAgentUI;
      const selectedSet = new Set(getSelectedList());
      const items = getDisplayItems();
      if (!items.length) {
        const emptyMsg = searchQuery.trim() ? tr('agent.folderNoMatch') : tr('agent.folderEmpty');
        listEl.innerHTML = `<div class="ag-folder-empty">${escHtml(emptyMsg)}</div>`;
        return;
      }
      listEl.innerHTML = items.map((f) => {
        const active = selectedSet.has(f.path);
        const titleStr = f.path || f.displayPath || f.name;
        return `<div class="ag-folder-item${active ? ' active' : ''}" role="option" aria-selected="${active ? 'true' : 'false'}" data-ag-folder-path="${escHtml(f.path)}" title="${escHtml(titleStr)}">
          <span class="ag-folder-ico">${U?.uiIcon?.('folder') || ''}</span>
          <span class="ag-folder-meta">
            <span class="ag-folder-name">${escHtml(f.name || folderBasenameFromPath(f.path))}</span>
            <span class="ag-folder-path">${escHtml(f.displayPath || f.path)}</span>
          </span>
          <span class="ag-folder-check">${U?.uiIcon?.('check') || ''}</span>
          <button type="button" class="ag-folder-rm" data-ag-folder-rm="${escHtml(f.path)}" title="${escHtml(tr('agent.folderRemoveRecent'))}">${U?.uiIcon?.('close') || ''}</button>
        </div>`;
      }).join('');
    }

    function close() {
      if (!open) return;
      open = false;
      searchQuery = '';
      if (popEl) {
        popEl.classList.remove('open');
        popEl.innerHTML = '';
      }
      onToggleOpen?.(false);
    }

    function renderShell() {
      if (!popEl) return;
      if (!open) {
        popEl.classList.remove('open');
        popEl.innerHTML = '';
        return;
      }
      const U = typeof ui === 'function' ? ui() : window.PanvoAgentUI;
      popEl.innerHTML = `
        <div class="ag-folder-search">
          ${U?.uiIcon?.('search') || ''}
          <input type="search" class="ag-folder-search-in" data-ag-folder-search="1" value="${escHtml(searchQuery)}" placeholder="${escHtml(tr('agent.folderSearchPlaceholder'))}" autocomplete="off" spellcheck="false">
        </div>
        <div class="ag-folder-list" role="listbox" aria-multiselectable="true"></div>
        <div class="ag-folder-footer">
          <button type="button" class="ag-folder-add-btn" data-ag-folder-add="1">${U?.uiIcon?.('upload') || ''}<span>${escHtml(tr('agent.folderAddNew'))}</span></button>
        </div>
      `;
      popEl.classList.add('open');
      renderListOnly();
    }

    async function toggle() {
      if (open) {
        close();
        return;
      }
      const res = await api?.agentListRecentFolders?.().catch(() => null);
      recentFolders = Array.isArray(res?.folders) ? res.folders : [];
      searchQuery = '';
      open = true;
      renderShell();
      onToggleOpen?.(true);
      setTimeout(() => popEl?.querySelector('[data-ag-folder-search]')?.focus(), 20);
    }

    if (popEl && popEl.dataset.folderPickerWired !== '1') {
      popEl.dataset.folderPickerWired = '1';
      popEl.addEventListener('input', (ev) => {
        const inp = ev.target?.closest?.('[data-ag-folder-search]');
        if (!inp) return;
        searchQuery = String(inp.value || '');
        renderListOnly();
      });
      popEl.addEventListener('click', async (ev) => {
        ev.stopPropagation();
        const rmBtn = ev.target?.closest?.('[data-ag-folder-rm]');
        if (rmBtn) {
          const targetPath = rmBtn.dataset.agFolderRm || '';
          if (!targetPath) return;
          const res = await api?.agentRemoveRecentFolder?.(targetPath).catch(() => null);
          if (Array.isArray(res?.folders)) {
            recentFolders = res.folders;
          } else {
            recentFolders = recentFolders.filter(f => f.path !== targetPath);
          }
          const cur = getSelectedList();
          if (cur.includes(targetPath)) {
            onChange?.(cur.filter(p => p !== targetPath));
          }
          renderListOnly();
          return;
        }
        const addBtn = ev.target?.closest?.('[data-ag-folder-add]');
        if (addBtn) {
          addBtn.disabled = true;
          try {
            const res = await api?.agentPickFolders?.().catch(() => null);
            if (Array.isArray(res?.folders)) {
              recentFolders = res.folders;
            }
            if (Array.isArray(res?.blocked) && res.blocked.length) {
              onToast?.(tr('agent.folderBlockedToast', { path: res.blocked[0].path || '' }));
            }
            if (res?.ok && !res.canceled && Array.isArray(res.added) && res.added.length) {
              const cur = getSelectedList();
              const addedPaths = res.added.map(it => it.path).filter(Boolean);
              const merged = [...new Set([...addedPaths, ...cur])];
              onChange?.(merged);
            }
          } finally {
            addBtn.disabled = false;
          }
          renderListOnly();
          return;
        }
        const row = ev.target?.closest?.('[data-ag-folder-path]');
        if (row) {
          const p = row.dataset.agFolderPath || '';
          if (!p) return;
          const cur = getSelectedList();
          const next = cur.includes(p) ? cur.filter(x => x !== p) : [p, ...cur];
          onChange?.(next);
          renderListOnly();
        }
      });
    }

    return {
      isOpen: () => open,
      toggle,
      close,
      refresh: renderListOnly,
    };
  }

  function buildConversationMarkdown({ title, messages = [], model = '', assistantName = 'Panvo AI' } = {}) {
    const list = Array.isArray(messages) ? messages : [];
    if (!list.length) return '';
    const heading = String(title || assistantName || 'Panvo AI').trim();
    const lines = [`# ${heading}`, ''];
    const meta = [];
    meta.push(`Exported: ${new Date().toISOString()}`);
    if (model) meta.push(`Model: ${model}`);
    lines.push(`> ${meta.join(' | ')}`, '');

    for (const m of list) {
      if (!m || (m.role !== 'user' && m.role !== 'assistant')) continue;
      const roleTitle = m.role === 'user' ? 'User' : (assistantName || 'Panvo AI');
      lines.push(`## ${roleTitle}`, '');
      if (m.role === 'user') {
        const pages = Array.isArray(m.attachedPages) && m.attachedPages.length
          ? m.attachedPages
          : (m.attachedPage ? [m.attachedPage] : []);
        if (pages.length) {
          for (const p of pages) {
            if (p?.url) lines.push(`- Referenced Page: [${p.title || p.url}](${p.url})`);
          }
          lines.push('');
        }
        if (Array.isArray(m.attachedFiles) && m.attachedFiles.length) {
          lines.push(`- Attached Files: ${m.attachedFiles.map(f => f.name).join(', ')}`, '');
        }
      }
      if (Array.isArray(m.steps) && m.steps.length) {
        lines.push('<details>', '<summary>Tool Steps</summary>', '');
        for (const st of m.steps) {
          const winTag = st.winId != null ? ` (win #${st.winId})` : '';
          const status = st.ok === false ? 'failed' : 'ok';
          const desc = st.ok === false ? (st.error || '') : (st.brief || '');
          lines.push(`- \`${st.name || 'tool'}\`${winTag} [${status}]${desc ? `: ${desc}` : ''}`);
        }
        lines.push('', '</details>', '');
      }
      const body = String(m.content || '').replace(/<think>[\s\S]*?<\/think>/gi, '').trim();
      if (body) lines.push(body, '');
      if (m.error) lines.push(`> Error: ${m.error}`, '');
      if (m.stopped) lines.push('> *(Stopped)*', '');
    }
    return lines.join('\n').trim() + '\n';
  }

  const exported = {
    MAX_ATTACHED_FILES,
    isBinaryAttachmentFile,
    extractPastedImages,
    readFilesAsAttachments,
    bindPasteAndDrop,
    createPagePicker,
    createFolderPicker,
    folderBasenameFromPath,
    buildConversationMarkdown,
  };

  if (typeof window !== 'undefined') window.PanvoAgentInputs = exported;
  if (typeof module !== 'undefined' && module.exports) module.exports = exported;
})();

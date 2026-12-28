// Panvo Built-in AI Personal Assistant — Rich Markdown & <think> Reasoning Parser
(() => {
  'use strict';

  function escHtml(s) {
    if (typeof esc === 'function') return esc(String(s ?? ''));
    return String(s ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function splitThinkBlocks(raw) {
    const src = String(raw || '');
    const thinkParts = [];
    let thinkingOpen = false;
    let cleaned = src.replace(/<think>([\s\S]*?)<\/think>/gi, (_, inner) => {
      const trimmed = String(inner || '').trim();
      if (trimmed) thinkParts.push(trimmed);
      return '';
    });
    const openIdx = cleaned.search(/<think>/i);
    if (openIdx !== -1) {
      thinkingOpen = true;
      const tail = cleaned.slice(openIdx + 7).trim();
      if (tail) thinkParts.push(tail);
      cleaned = cleaned.slice(0, openIdx);
    }
    return {
      thinkText: thinkParts.join('\n\n'),
      thinkingOpen,
      bodyText: cleaned.trim(),
    };
  }

  const NON_LOCAL_PROTO_RE = /^(?:https?|mailto|tel|javascript|data|blob|about|chrome|panvo|ws|wss|ftp):/i;
  const UNIX_ROOT_PREFIX_RE = /^\/(?:Users|home|Volumes|tmp|var|private|opt|etc|Applications|Library|System|mnt|media|root|srv|Desktop|Documents|Downloads)\b/;
  const SLASH_CMD_RE = /^\/[a-zA-Z0-9_-]+$/;
  const FILE_EXT_RE = /\.[a-zA-Z0-9]{1,10}(?::\d+(?::\d+)?)?$/;

  function isLikelyLocalPath(raw) {
    const s = String(raw || '').trim();
    if (!s || s.length < 2 || s.length > 512) return false;
    if (/[<>"'\r\n\x00]/.test(s)) return false;
    if (/^file:\/\/\//i.test(s)) return true;
    if (NON_LOCAL_PROTO_RE.test(s)) return false;
    if (s.startsWith('//')) return false;
    if (s === '~' || /^~[\\/]/.test(s)) return s.length >= 2;
    if (/^[a-zA-Z]:[\\/]/.test(s)) return true;
    if (s.startsWith('/')) {
      if (SLASH_CMD_RE.test(s)) return false;
      if (UNIX_ROOT_PREFIX_RE.test(s)) return true;
      // Only treat other rooted paths as local if they have >= 2 segments and end with a file extension
      const parts = s.split('/').filter(Boolean);
      if (parts.length >= 2 && FILE_EXT_RE.test(parts[parts.length - 1])) return true;
      return false;
    }
    return false;
  }

  function renderMarkdown(md, copyLabel = 'Copy', opts = {}) {
    const src = String(md || '');
    if (!src.trim()) return '';
    const localPathHint = typeof opts?.localPathHint === 'string' && opts.localPathHint
      ? opts.localPathHint
      : '';
    const blocks = [];
    const codeSafe = src.replace(/```([a-zA-Z0-9_+-]*)\n?([\s\S]*?)```/g, (_, lang, code) => {
      const idx = blocks.length;
      const cleanCode = code.replace(/\n$/, '');
      const langLabel = String(lang || 'text').trim().toLowerCase() || 'text';
      if (langLabel === 'mermaid') {
        blocks.push(
          `<div class="ag-mermaid-card">` +
            `<div class="ag-code-hd">` +
              `<span class="ag-code-lang">mermaid</span>` +
              `<button type="button" class="ag-code-copy" data-ag-copy-code="${idx}">${escHtml(copyLabel)}</button>` +
            `</div>` +
            `<pre class="ag-mermaid-src"><code>${escHtml(cleanCode)}</code></pre>` +
          `</div>`
        );
      } else {
        blocks.push(
          `<div class="ag-code-wrap">` +
            `<div class="ag-code-hd">` +
              `<span class="ag-code-lang">${escHtml(langLabel)}</span>` +
              `<button type="button" class="ag-code-copy" data-ag-copy-code="${idx}">${escHtml(copyLabel)}</button>` +
            `</div>` +
            `<pre><code>${escHtml(cleanCode)}</code></pre>` +
          `</div>`
        );
      }
      return `\u0000BLOCK_${idx}\u0000`;
    });

    const buildLocalPathButton = (rawPath, displayHtml, isCode = false) => {
      const titleText = localPathHint ? `${rawPath} — ${localPathHint}` : rawPath;
      const cls = isCode ? 'ag-local-path is-code' : 'ag-local-path';
      return `<button type="button" class="${cls}" data-ag-local-path="${escHtml(rawPath)}" title="${escHtml(titleText)}">${displayHtml}</button>`;
    };

    const BARE_PATH_RE = /(^|[\s([（【：:,;])((?:file:\/\/\/[^\s<>()[\]'"`，。；！？）】]+)|(?:~\/[^\s<>()[\]'"`，。；！？）】]+)|(?:\/(?:Users|home|Volumes|tmp|var|private|opt|Applications|Library|Desktop|Documents|Downloads)\/[^\s<>()[\]'"`，。；！？）】]+)|(?:[A-Za-z]:\\[^\s<>()[\]'"`，。；！？）】]+))/g;

    const inline = (line) => {
      const tokens = [];
      const stash = (html) => {
        const id = tokens.length;
        tokens.push(html);
        return `\u0001TOK_${id}\u0001`;
      };

      // 1. Inline code spans (preserve raw path before escaping)
      let work = String(line || '').replace(/`([^`]+)`/g, (_, rawCode) => {
        const trimmed = rawCode.trim();
        if (isLikelyLocalPath(trimmed)) {
          return stash(buildLocalPathButton(trimmed, `<code>${escHtml(rawCode)}</code>`, true));
        }
        return stash(`<code>${escHtml(rawCode)}</code>`);
      });

      // 2. Markdown links: http(s) -> <a>, local path -> clickable local path button
      work = work.replace(/\[([^\]]+)\]\(([^)\r\n]+)\)/g, (full, label, target) => {
        const t = String(target || '').trim();
        if (/^https?:\/\/[^\s)]+$/i.test(t)) {
          return stash(`<a href="${escHtml(t)}" target="_blank" rel="noopener noreferrer">${escHtml(label)}</a>`);
        }
        if (isLikelyLocalPath(t)) {
          return stash(buildLocalPathButton(t, escHtml(label), false));
        }
        return full;
      });

      // 3. Bare local file paths in plain text
      work = work.replace(BARE_PATH_RE, (full, prefix, rawPath) => {
        let cleaned = rawPath;
        let trailing = '';
        while (cleaned.length > 1 && /[.,;:!?)]$/.test(cleaned)) {
          trailing = cleaned.slice(-1) + trailing;
          cleaned = cleaned.slice(0, -1);
        }
        if (!isLikelyLocalPath(cleaned)) return full;
        return `${prefix}${stash(buildLocalPathButton(cleaned, escHtml(cleaned), false))}${trailing}`;
      });

      // 4. Escape remaining plain text and apply bold / italic
      let html = escHtml(work)
        .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
        .replace(/\*([^*]+)\*/g, '<em>$1</em>');

      // 5. Restore stashed HTML tokens
      html = html.replace(/\u0001TOK_(\d+)\u0001/g, (_, idx) => tokens[Number(idx)] ?? '');
      return html;
    };

    const lines = codeSafe.split('\n');
    const out = [];
    let listMode = '';
    const closeList = () => {
      if (listMode) {
        out.push(listMode === 'ul' ? '</ul>' : '</ol>');
        listMode = '';
      }
    };
    const isTableSep = (s) => /^\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)+\|?$/.test(s.trim());
    const splitCells = (s) => s.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map(c => c.trim());

    for (let i = 0; i < lines.length; i++) {
      const raw = lines[i];
      const tLine = raw.trim();
      if (!tLine) { closeList(); continue; }
      const bMatch = tLine.match(/^\u0000BLOCK_(\d+)\u0000$/);
      if (bMatch) { closeList(); out.push(blocks[Number(bMatch[1])]); continue; }
      if (/^---+$/.test(tLine) || /^\*\*\*+$/.test(tLine)) {
        closeList();
        out.push('<hr class="ag-md-hr">');
        continue;
      }
      if (tLine.includes('|') && i + 1 < lines.length && isTableSep(lines[i + 1])) {
        closeList();
        const headers = splitCells(tLine);
        const rows = [];
        i += 1;
        while (i + 1 < lines.length) {
          const nextLine = lines[i + 1].trim();
          if (!nextLine || !nextLine.includes('|') || /^\u0000BLOCK_\d+\u0000$/.test(nextLine)) break;
          rows.push(splitCells(nextLine));
          i += 1;
        }
        const thead = `<thead><tr>${headers.map(h => `<th>${inline(h)}</th>`).join('')}</tr></thead>`;
        const tbody = rows.length
          ? `<tbody>${rows.map(r => `<tr>${headers.map((_, ci) => `<td>${inline(r[ci] || '')}</td>`).join('')}</tr>`).join('')}</tbody>`
          : '';
        out.push(`<div class="ag-md-table-wrap"><table class="ag-md-table">${thead}${tbody}</table></div>`);
        continue;
      }
      const bqM = raw.match(/^\s*>\s?(.*)$/);
      if (bqM) {
        closeList();
        out.push(`<blockquote>${inline(bqM[1])}</blockquote>`);
        continue;
      }
      const ulM = raw.match(/^\s*[-*]\s+(.*)$/);
      if (ulM) {
        if (listMode !== 'ul') { closeList(); out.push('<ul>'); listMode = 'ul'; }
        out.push(`<li>${inline(ulM[1])}</li>`);
        continue;
      }
      const olM = raw.match(/^\s*\d+\.\s+(.*)$/);
      if (olM) {
        if (listMode !== 'ol') { closeList(); out.push('<ol>'); listMode = 'ol'; }
        out.push(`<li>${inline(olM[1])}</li>`);
        continue;
      }
      closeList();
      const hM = raw.match(/^(#{1,4})\s+(.*)$/);
      if (hM) {
        const lvl = Math.min(6, hM[1].length + 2);
        out.push(`<h${lvl} class="ag-md-h">${inline(hM[2])}</h${lvl}>`);
      } else {
        out.push(`<p>${inline(raw)}</p>`);
      }
    }
    closeList();
    return out.join('');
  }

  const exported = {
    isLikelyLocalPath,
    splitThinkBlocks,
    renderMarkdown,
  };
  if (typeof window !== 'undefined') {
    window.PanvoAgentMarkdown = exported;
  }
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = exported;
  }
})();

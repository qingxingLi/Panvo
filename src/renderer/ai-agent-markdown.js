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

  function renderMarkdown(md, copyLabel = 'Copy') {
    const src = String(md || '');
    if (!src.trim()) return '';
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

    const inline = (line) => escHtml(line)
      .replace(/`([^`]+)`/g, '<code>$1</code>')
      .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
      .replace(/\*([^*]+)\*/g, '<em>$1</em>')
      .replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>');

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

  window.PanvoAgentMarkdown = {
    splitThinkBlocks,
    renderMarkdown,
  };
})();

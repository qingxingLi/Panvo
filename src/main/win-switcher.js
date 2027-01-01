'use strict';
const { WebContentsView: DefaultWebContentsView } = require('electron');
const fs = require('fs');
const path = require('path');
const { fileURLToPath } = require('url');

function initSwitcher(ctx, deps = {}) {
  const {
    WebContentsView: injectedWebContentsView,
    stopSwitcherModWatch,
    startSwitcherModWatch,
    isSwitcherCommitKeyUp,
    getShortcut,
    matchAccelerator,
    isBackquoteSwitch,
    winSwRegisteredAccels,
    warnErr,
  } = deps;
  const ViewCtor = injectedWebContentsView || DefaultWebContentsView;

  const swIconDataCache = new Map();
  function fileUrlToDataUrl(raw) {
    if (!raw || !String(raw).startsWith('file://')) return raw || '';
    if (swIconDataCache.has(raw)) return swIconDataCache.get(raw);
    try {
      const fp = fileURLToPath(raw);
      if (!fs.existsSync(fp)) return '';
      const buf = fs.readFileSync(fp);
      const ext = path.extname(fp).toLowerCase();
      const mime = ext === '.svg' ? 'image/svg+xml' : ext === '.ico' ? 'image/x-icon' : ext === '.webp' ? 'image/webp' : ext === '.jpg' || ext === '.jpeg' ? 'image/jpeg' : 'image/png';
      const durl = `data:${mime};base64,${buf.toString('base64')}`;
      if (swIconDataCache.size >= 100) swIconDataCache.delete(swIconDataCache.keys().next().value);
      swIconDataCache.set(raw, durl);
      return durl;
    } catch { return ''; }
  }
  function ensureSwitcherView() {
    if (ctx.switcherView) return ctx.switcherView;
    ctx.switcherView = new ViewCtor({ webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true } });
    ctx.switcherView.setBackgroundColor('#00000000');
    if (ctx.switcherView.setBorderRadius) ctx.switcherView.setBorderRadius(22);
    ctx.win.contentView.addChildView(ctx.switcherView);
    ctx.switcherView.setVisible(false);
    ctx.switcherView.webContents.on('before-input-event', (e, input) => {
      if (input.type === 'keyUp' && (ctx.switcherArmed || ctx.switcherVisible) && isSwitcherCommitKeyUp(input)) {
        stopSwitcherModWatch();
        ctx.switcherArmed = false;
        ctx.win?.webContents?.send('menu-action', 'switch-win-commit');
        return;
      }
      if (input.type !== 'keyDown' || !(ctx.switcherArmed || ctx.switcherVisible)) return;
      const k = (input.key || '').toLowerCase();
      if (k === 'escape') { e.preventDefault(); stopSwitcherModWatch(); ctx.switcherArmed = false; ctx.win?.webContents?.send('menu-action', 'switch-win-cancel'); }
      else if (k === 'enter' || k === ' ') { e.preventDefault(); stopSwitcherModWatch(); ctx.switcherArmed = false; ctx.win?.webContents?.send('menu-action', 'switch-win-commit'); }
      else if (k === 'arrowright') { e.preventDefault(); ctx.win?.webContents?.send('menu-action', 'switch-win-next'); }
      else if (k === 'arrowleft') { e.preventDefault(); ctx.win?.webContents?.send('menu-action', 'switch-win-prev'); }
      else {
        const swAccel = getShortcut('switch-window');
        if (matchAccelerator(input, swAccel) || (swAccel && matchAccelerator({ ...input, shift: false }, swAccel) && input.shift) || isBackquoteSwitch(input, k)) {
          e.preventDefault();
          if (winSwRegisteredAccels.has(swAccel) && !isBackquoteSwitch(input, k)) return;
          ctx.switcherArmed = true;
          startSwitcherModWatch();
          ctx.win?.webContents?.send('menu-action', input.shift ? 'switch-win-prev' : 'switch-win-next');
        }
      }
    });
    ctx.switcherView.webContents.on('will-navigate', (e, url) => {
      e.preventDefault();
      if (url.startsWith('panvo-sw://pick?idx=')) {
        const idx = parseInt(url.slice('panvo-sw://pick?idx='.length), 10);
        if (!Number.isNaN(idx)) ctx.win?.webContents?.send('menu-action', 'switch-win-pick-' + idx);
      }
    });
    const html = `<!doctype html><html><head><meta charset="utf-8"><style>
      *{box-sizing:border-box;margin:0;font-family:-apple-system,"SF Pro Display","Segoe UI Variable","Segoe UI","PingFang SC","Microsoft YaHei UI","Microsoft YaHei",sans-serif;user-select:none}
      html,body{width:100%;height:100%;overflow:hidden;background:transparent}
      #box{width:100%;height:100%;padding:12px 14px;border-radius:22px;display:flex;align-items:center;justify-content:safe center;gap:10px;
        overflow-x:auto;overflow-y:hidden;scrollbar-width:none;
        background:linear-gradient(180deg,rgba(255,255,255,.94),rgba(240,244,252,.9));
        border:1px solid rgba(0,0,0,.1);box-shadow:inset 0 1px 0 #fff}
      #box::-webkit-scrollbar{display:none}
      body.dark #box{background:linear-gradient(180deg,rgba(42,45,56,.94),rgba(24,26,34,.92));
        border-color:rgba(255,255,255,.16);box-shadow:inset 0 1px 0 rgba(255,255,255,.14)}
      .it{width:92px;flex:none;display:flex;flex-direction:column;align-items:center;gap:6px;padding:9px 6px 7px;border-radius:15px;
        text-decoration:none;border:2px solid transparent;cursor:pointer;transition:background .06s,border-color .06s}
      .it.on{background:rgba(0,122,255,.15);border-color:#007aff}
      body.dark .it.on{background:rgba(10,132,255,.26);border-color:#3898ff}
      .ic{width:50px;height:50px;border-radius:13px;overflow:hidden;display:flex;align-items:center;justify-content:center;
        font-size:21px;font-weight:700;color:#fff;box-shadow:0 4px 12px rgba(0,0,0,.16);position:relative;flex:none}
      .ic svg{width:100%;height:100%;display:block}
      .ic img{width:100%;height:100%;object-fit:contain;background:#fff;padding:5px}
      .ic img.cov{object-fit:cover;padding:0;background:transparent}
      .t{width:100%;text-align:center;font-size:12px;font-weight:500;color:#1d1d1f;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
      body.dark .t{color:#f5f5f7}
      .it.on .t{font-weight:700;color:#007aff}
      body.dark .it.on .t{color:#7dd3fc}
    </style></head><body><div id="box"></div><script>
      function ensureSwVisible(idx){
        var box = document.getElementById('box');
        if (!box) return;
        var el = box.querySelectorAll('.it')[idx];
        if (!el) return;
        if (box.scrollWidth <= box.clientWidth) { box.scrollLeft = 0; return; }
        var target = el.offsetLeft - (box.clientWidth - el.offsetWidth) / 2;
        box.scrollLeft = Math.max(0, Math.min(box.scrollWidth - box.clientWidth, target));
      }
      window.__setSwIdx = function(idx){
        var els = document.getElementById('box').querySelectorAll('.it');
        for (var j = 0; j < els.length; j++) els[j].classList.toggle('on', j === idx);
        ensureSwVisible(idx);
      };
      document.getElementById('box').addEventListener('wheel', function(e){
        if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) { this.scrollLeft += e.deltaY; e.preventDefault(); }
      }, { passive: false });
      function esc(s){return String(s==null?'':s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;').replace(/'/g,'&#39;');}
      function safeSvg(raw){return typeof raw==='string'&&/^\\s*<svg\\b/i.test(raw)?raw.replace(/<script\\b[\\s\\S]*?<\\/script>/gi,'').replace(/\\son[a-z]+\\s*=\\s*(?:"[^"]*"|'[^']*'|[^\\s>]+)/gi,'').replace(/javascript:/gi,''):'';}
      function safeBg(raw){var s=String(raw||'');return /[;{}<>]|url\\s*\\(/i.test(s)?'#4f46e5':s;}
      window.__renderSw = function(data){
        document.body.classList.toggle('dark', !!data.dark);
        var box = document.getElementById('box');
        if (box.dataset.sig !== data.sig) {
          box.dataset.sig = data.sig;
          var fallbackBg = 'linear-gradient(135deg,#38bdf8,#0284c7)';
          box.innerHTML = data.items.map(function(it, i){
            var icUrl = typeof it.icon === 'string' && /^(data:image\\/|https?:\\/\\/)/i.test(it.icon) ? esc(it.icon) : '';
            var svgHtml = it.svg ? safeSvg(it.svg) : '';
            var ic = svgHtml ? svgHtml : (icUrl ? '<img class="' + (it.cover ? 'cov' : '') + '" src="' + icUrl + '" data-lt="' + esc(it.letter) + '">' : '<span>' + esc(it.letter) + '</span>');
            return '<a class="it' + (i === data.idx ? ' on' : '') + '" href="panvo-sw://pick?idx=' + i + '">'
              + '<div class="ic" style="background:' + esc(safeBg(icUrl || svgHtml ? it.bg : fallbackBg)) + '">' + ic + '</div>'
              + '<div class="t">' + esc(it.title) + '</div></a>';
          }).join('');
          var imgs = box.querySelectorAll('.ic img');
          for (var k = 0; k < imgs.length; k++) {
            var fallbackImg = function(){
              var p = this.parentElement;
              if (p) p.style.background = fallbackBg;
              var sp = document.createElement('span');
              sp.textContent = this.dataset.lt || 'W';
              this.replaceWith(sp);
            };
            imgs[k].addEventListener('error', fallbackImg);
            imgs[k].addEventListener('load', function(){
              if (this.naturalWidth < 2 || this.naturalHeight < 2) fallbackImg.call(this);
            });
          }
          ensureSwVisible(data.idx);
        } else {
          window.__setSwIdx(data.idx);
        }
      };
    </script></body></html>`;
    ctx.switcherView.webContents.once('did-finish-load', () => { ctx.switcherReady = true; });
    ctx.switcherView.webContents.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(html)).catch(warnErr('overlay', 'switcherView loadURL failed'));
    return ctx.switcherView;
  }



  return {
    fileUrlToDataUrl,
    ensureSwitcherView,
  };
}

module.exports = { initSwitcher };

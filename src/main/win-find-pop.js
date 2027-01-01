'use strict';
const { WebContentsView: DefaultWebContentsView } = require('electron');
const crypto = require('crypto');
const logger = require('./logger');

function initFindPop(ctx, deps = {}) {
  const {
    WebContentsView: injectedWebContentsView,
    scheduleOverlayRecycle,
  } = deps;
  const ViewCtor = injectedWebContentsView || DefaultWebContentsView;

  function initFindView() {
    ctx.findView = new ViewCtor({ webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true } });
    ctx.findView.setBackgroundColor('#00000000');
    ctx.findView.setBorderRadius(99);
    ctx.win.contentView.addChildView(ctx.findView);
    ctx.findView.setVisible(false);
    ctx.findView.webContents.on('will-navigate', (e, url) => {
      e.preventDefault();
      if (!url.startsWith('perch-find://')) return;
      const u = new URL(url);
      const act = u.hostname, q = u.searchParams.get('q') || '';
      const wc = ctx.findTargetId && ctx.wins.get(ctx.findTargetId)?.view.webContents;
      if (act === 'close') { closeFindView(); return; }
      if (!wc || wc.isDestroyed()) return;
      if (act === 'query') {
        if (!q) { wc.stopFindInPage('clearSelection'); ctx.findView.webContents.executeJavaScript('document.getElementById("cnt").textContent=""').catch(()=>{}); }
        else wc.findInPage(q);
      } else if (act === 'next' && q) wc.findInPage(q, { findNext: true, forward: true });
      else if (act === 'prev' && q) wc.findInPage(q, { findNext: true, forward: false });
    });
  }
  function closeFindView() {
    if (ctx.findTargetId) {
      const wc = ctx.wins.get(ctx.findTargetId)?.view.webContents;
      if (wc && !wc.isDestroyed()) wc.stopFindInPage('clearSelection');
    }
    ctx.findTargetId = null;
    if (ctx.findView) ctx.findView.setVisible(false);
    scheduleOverlayRecycle('findView', 30000, () => !ctx.findTargetId);
  }
  function findHTML(dark) {
    return 'data:text/html;charset=utf-8,' + encodeURIComponent(`<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><style>
      *{box-sizing:border-box;margin:0;font-family:-apple-system,"SF Pro Display","Segoe UI Variable","Segoe UI","PingFang SC","Microsoft YaHei UI","Microsoft YaHei",sans-serif}
      html,body{width:100%;height:100%;background:transparent;overflow:hidden}
      .bar{width:100%;height:100%;display:flex;align-items:center;gap:4px;padding:0 8px 0 12px;border-radius:999px;
        background:${dark ? 'rgba(38,40,48,.96)' : 'rgba(255,255,255,.96)'};
        border:1px solid ${dark ? 'rgba(255,255,255,.16)' : 'rgba(0,0,0,.11)'};
        color:${dark ? '#f5f5f7' : '#111114'};animation:in .2s cubic-bezier(.22,1.25,.36,1)}
      @keyframes in{from{opacity:0;transform:translateY(-6px) scale(.94)}to{opacity:1;transform:none}}
      input{flex:1;min-width:80px;background:transparent;border:0;outline:0;color:inherit;font-size:13px}
      #cnt{font-size:11.5px;opacity:.55;font-variant-numeric:tabular-nums;white-space:nowrap;padding:0 4px}
      button{width:24px;height:24px;border-radius:50%;border:0;background:transparent;color:inherit;cursor:pointer;display:flex;align-items:center;justify-content:center;opacity:.75}
      button:hover{background:${dark ? 'rgba(255,255,255,.12)' : 'rgba(0,0,0,.07)'};opacity:1}
    </style></head><body><div class="bar">
      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" style="opacity:.55;flex:none"><circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/></svg>
      <input id="q" placeholder="页内查找…" autofocus>
      <span id="cnt"></span>
      <button id="prev" title="上一个"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="m18 15-6-6-6 6"/></svg></button>
      <button id="next" title="下一个"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="m6 9 6 6 6-6"/></svg></button>
      <button id="cls" title="关闭 (Esc)"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M18 6 6 18M6 6l12 12"/></svg></button>
    </div><script>
      const q=document.getElementById('q');
      const go=(a)=>{location.href='perch-find://'+a+'?q='+encodeURIComponent(q.value)};
      q.addEventListener('input',()=>go('query'));
      q.addEventListener('keydown',e=>{if(e.key==='Enter')go(e.shiftKey?'prev':'next');if(e.key==='Escape')go('close')});
      document.getElementById('prev').onclick=()=>go('prev');
      document.getElementById('next').onclick=()=>go('next');
      document.getElementById('cls').onclick=()=>go('close');
      setTimeout(()=>q.focus(),30);
    </script></body></html>`);
  }

  function initPopView() {
    ctx.popView = new ViewCtor({ webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true } });
    ctx.popView.setBackgroundColor('#00000000');
    ctx.popView.setBorderRadius(18);
    ctx.win.contentView.addChildView(ctx.popView);
    ctx.popView.setVisible(false);
    ctx.popView.webContents.on('will-navigate', (e, url) => {
      e.preventDefault();
      if (!url.startsWith('perch-pop://')) return;
      const u = new URL(url);
      const act = u.hostname;
      const wid = Number(u.searchParams.get('id') || 0);
      const k = u.searchParams.get('k') || '';
      const v = u.searchParams.get('v') || '';
      ctx.win?.webContents.send('pop-action', { act, id: wid, k, v });
    });
  }
  function closePopView() {
    ctx.closeUnpinnedExtPopup?.();
    if (!ctx.popOpenState) return;
    ctx.popOpenState = null;
    if (ctx.popView) ctx.popView.setVisible(false);
    ctx.win?.webContents.send('pop-closed');
    scheduleOverlayRecycle('popView', 30000, () => !ctx.popOpenState);
  }

  function popHTML(bodyHtml, dark) {
    const nonce = crypto.randomBytes(8).toString('hex');
    return 'data:text/html;charset=utf-8,' + encodeURIComponent(`<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'nonce-${nonce}'; style-src 'unsafe-inline'; img-src data: https: http:; font-src data:;"><style>
      *{box-sizing:border-box;margin:0;font-family:-apple-system,"SF Pro Display","Segoe UI Variable","Segoe UI","PingFang SC","Microsoft YaHei UI","Microsoft YaHei",sans-serif;-webkit-user-select:none}
      html,body{width:100%;height:100%;background:transparent;overflow:hidden;overscroll-behavior:none;padding:0;margin:0}
      .card{width:100%;height:100%;border-radius:18px;padding:13px 14px;overflow-y:auto;overscroll-behavior:none;
        background:${dark ? 'rgba(34,36,44,.97)' : 'rgba(252,252,254,.97)'};
        border:1px solid ${dark ? 'rgba(255,255,255,.15)' : 'rgba(20,24,40,.12)'};
        color:${dark ? '#f5f5f7' : '#111114'};
        box-shadow:${dark ? 'inset 0 1px 0 rgba(255,255,255,.14)' : 'inset 0 1px 0 #fff'};
        animation:in .2s cubic-bezier(.22,1.2,.36,1)}
      .card::-webkit-scrollbar{width:4px} .card::-webkit-scrollbar-thumb{background:rgba(128,128,128,.35);border-radius:99px}
      @keyframes in{from{opacity:0;transform:translateY(-4px) scale(.98)}to{opacity:1;transform:none}}
      .hd{display:flex;align-items:center;justify-content:space-between;margin-bottom:9px;padding:0 2px}
      .hd b{font-size:13.5px} .hd span{font-size:11.5px;opacity:.56;max-width:155px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
      .row{display:flex;align-items:center;justify-content:space-between;gap:10px;padding:7px 6px;border-radius:11px;font-size:13px;text-decoration:none;color:inherit;transition:background .14s}
      .row.act{cursor:pointer} .row.act:hover{background:${dark ? 'rgba(255,255,255,.09)' : 'rgba(0,0,0,.055)'}}
      .row .rl{display:flex;align-items:center;gap:9px;min-width:0;flex:1}
      .row .ic{width:16px;height:16px;flex:none;display:inline-flex;align-items:center;justify-content:center;opacity:.82}
      .row small{display:block;font-size:11.5px;opacity:.56;margin-top:1px}
      .div{height:1px;background:${dark ? 'rgba(255,255,255,.11)' : 'rgba(0,0,0,.08)'};margin:6px 2px}
      .zbox{display:flex;align-items:center;gap:6px;padding:2px 2px 6px}
      .zpill-in{flex:1;min-width:0;text-align:center;font-size:13px;font-weight:600;font-variant-numeric:tabular-nums;padding:6px 8px;border-radius:999px;
        border:1px solid transparent;outline:0;background:${dark ? 'rgba(255,255,255,.1)' : 'rgba(0,0,0,.055)'};color:inherit;
        -webkit-user-select:text;transition:background .15s,border-color .15s}
      .zpill-in:hover{background:${dark ? 'rgba(255,255,255,.15)' : 'rgba(0,0,0,.09)'}}
      .zpill-in:focus{background:${dark ? 'rgba(255,255,255,.18)' : '#fff'};border-color:${dark ? 'rgba(255,255,255,.28)' : 'rgba(0,0,0,.22)'}}
      .zpresets{display:flex;gap:4px;padding:0 2px 8px}
      .zpresets a{flex:1;text-align:center;font-size:11.5px;font-weight:500;font-variant-numeric:tabular-nums;padding:4px 0;border-radius:999px;
        text-decoration:none;color:inherit;opacity:.7;background:${dark ? 'rgba(255,255,255,.06)' : 'rgba(0,0,0,.04)'};transition:background .14s,opacity .14s}
      .zpresets a:hover,.zpresets a.on{opacity:1;background:${dark ? 'rgba(255,255,255,.16)' : 'rgba(0,0,0,.09)'};font-weight:600}
      .zstep{width:30px;height:30px;border-radius:999px;border:1px solid ${dark ? 'rgba(255,255,255,.16)' : 'rgba(0,0,0,.09)'};
        background:${dark ? 'rgba(255,255,255,.12)' : 'rgba(255,255,255,.85)'};color:inherit;text-decoration:none;
        display:flex;align-items:center;justify-content:center;font-size:16px;font-weight:500}
      .zstep:hover{transform:scale(1.06)}
      .seg{display:flex;gap:3px;padding:3px;border-radius:999px;background:${dark ? 'rgba(255,255,255,.09)' : 'rgba(0,0,0,.055)'};margin:2px 0 4px}
      .seg a{flex:1;display:flex;align-items:center;justify-content:center;gap:4px;padding:5px 0;border-radius:999px;font-size:12px;font-weight:500;
        text-decoration:none;color:inherit;opacity:.68;transition:background .16s,opacity .16s}
      .seg a.on{background:${dark ? 'rgba(255,255,255,.2)' : '#fff'};opacity:1;font-weight:600;box-shadow:0 2px 6px rgba(0,0,0,.14)}
      .sw{position:relative;width:46px;height:24px;border-radius:999px;flex:none;display:block;
        background:${dark ? 'linear-gradient(180deg,rgba(255,255,255,.16),rgba(255,255,255,.11))' : 'linear-gradient(180deg,rgba(120,128,144,.26),rgba(120,128,144,.18))'};
        border:1px solid ${dark ? 'rgba(255,255,255,.14)' : 'rgba(0,0,0,.08)'};
        box-shadow:inset 0 1.5px 3px rgba(0,0,0,${dark ? '.32' : '.12'});transition:background .22s,border-color .22s,box-shadow .22s}
      .sw.on{background:${dark ? 'linear-gradient(180deg,rgba(48,184,88,.86),rgba(36,162,74,.92))' : 'linear-gradient(180deg,rgba(52,186,92,.9),rgba(40,167,76,.94))'};
        border-color:${dark ? 'rgba(64,196,104,.32)' : 'rgba(40,167,76,.35)'};
        box-shadow:inset 0 1.5px 3px rgba(0,0,0,.12),0 2px 8px rgba(40,167,76,.22)}
      .sw i{position:absolute;top:2px;left:2px;width:24px;height:18px;border-radius:999px;
        background:linear-gradient(180deg,#ffffff 0%,#f5f7fb 100%);
        box-shadow:0 2px 5px rgba(0,0,0,.22),inset 0 1px 0 #fff;transition:transform .24s cubic-bezier(.22,1.28,.36,1)}
      .sw.on i{transform:translateX(16px)}
      .ic-pill{width:22px;height:22px;border-radius:6px;display:inline-flex;align-items:center;justify-content:center;color:#fff;flex:none;box-shadow:0 1px 3px rgba(0,0,0,.14)}
      .btn{display:flex;align-items:center;justify-content:center;gap:6px;width:100%;padding:7px 12px;border-radius:999px;font-size:12.5px;font-weight:600;text-decoration:none;
        background:${dark ? 'rgba(255,255,255,.12)' : 'rgba(0,0,0,.06)'};color:inherit;border:1px solid ${dark ? 'rgba(255,255,255,.14)' : 'rgba(0,0,0,.07)'}}
      .btn:hover{background:${dark ? 'rgba(255,255,255,.18)' : 'rgba(0,0,0,.1)'}}
      .danger{color:#ff453a}
    </style></head><body><div class="card" id="card">${bodyHtml}</div><script nonce="${nonce}">
      document.addEventListener('focusin', e => {
        const inp = e.target.closest?.('.zpill-in');
        if (!inp) return;
        inp.value = inp.value.replace(/%/g, '').trim();
        setTimeout(() => inp.select(), 0);
      });
      function commitZoom(inp) {
        const raw = parseFloat(String(inp.value || '').replace(/[^0-9.]/g, ''));
        if (!isNaN(raw) && raw >= 50 && raw <= 250) {
          const pct = Math.round(raw);
          inp.value = pct + '%';
          location.href = 'perch-pop://zoom?id=' + inp.dataset.id + '&k=set&v=' + pct;
        } else {
          inp.value = (inp.dataset.cur || '100') + '%';
        }
      }
      document.addEventListener('keydown', e => {
        const inp = e.target.closest?.('.zpill-in');
        if (!inp) return;
        if (e.key === 'Enter') { e.preventDefault(); commitZoom(inp); inp.blur(); }
        if (e.key === 'Escape') { inp.value = (inp.dataset.cur || '100') + '%'; inp.blur(); }
      });
      document.addEventListener('focusout', e => {
        const inp = e.target.closest?.('.zpill-in');
        if (inp) commitZoom(inp);
      });
    </script></body></html>`);
  }
  async function resizePopToContent(b) {
    if (!ctx.popView || !ctx.popOpenState) return;
    try {
      const sh = await ctx.popView.webContents.executeJavaScript('(() => { const c = document.getElementById("card"); if (!c) return 0; c.style.height = "auto"; const h = Math.ceil(c.scrollHeight); c.style.height = "100%"; return h; })()').catch(() => 0);
      if (sh > 60 && ctx.popOpenState) {
        const cb = ctx.win.getContentBounds();
        const screenMaxH = Math.max(160, cb.height - Math.round(b.y) - 12);
        const reqMaxH = Number(b.maxHeight);
        const maxH = (Number.isFinite(reqMaxH) && reqMaxH >= 160) ? Math.min(screenMaxH, Math.round(reqMaxH)) : screenMaxH;
        const nh = Math.min(maxH, sh + 2);
        ctx.popView.setBounds({ x: Math.round(b.x), y: Math.round(b.y), width: Math.round(b.width), height: nh });
      }
    } catch (err) {
      logger.warn('pop', 'resizePopToContent failed', { error: String(err?.message || err).slice(0, 160) });
    }
  }


  return {
    initFindView,
    closeFindView,
    findHTML,
    initPopView,
    closePopView,
    popHTML,
    resizePopToContent,
  };
}

module.exports = { initFindPop };

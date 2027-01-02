'use strict';
const { WebContentsView: DefaultWebContentsView, nativeTheme: defaultNativeTheme } = require('electron');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

function initWinOverlays(ctx, deps = {}) {
  const {
    WebContentsView: injectedWebContentsView,
    nativeTheme: injectedNativeTheme,
    SRC_DIR,
    cancelOverlayRecycle,
    scheduleOverlayRecycle,
    raiseSystemOverlays,
    warnErr,
  } = deps;
  const ViewCtor = injectedWebContentsView || DefaultWebContentsView;
  const themeRef = injectedNativeTheme || defaultNativeTheme;

  function ctxMenuHTML() {
    const nonce = crypto.randomBytes(8).toString('hex');
    return 'data:text/html;charset=utf-8,' + encodeURIComponent(`<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'nonce-${nonce}'; style-src 'unsafe-inline'; img-src data:;"><style>
      *{box-sizing:border-box;user-select:none;-webkit-user-select:none}
      html,body{margin:0;width:100%;height:100%;background:transparent;overflow:hidden;font-family:-apple-system,BlinkMacSystemFont,"SF Pro Text","PingFang SC","Microsoft YaHei",sans-serif}
      #backdrop{position:fixed;inset:0;background:transparent}
      #menu,.sub{position:fixed;min-width:186px;max-width:290px;padding:5px;border-radius:12px;
        background:rgba(248,250,254,.94);border:1px solid rgba(15,23,42,.12);
        box-shadow:0 16px 42px rgba(15,23,42,.22),0 3px 10px rgba(15,23,42,.1),inset 0 1px 0 rgba(255,255,255,.92);
        color:#1d1d1f;opacity:0;transform:scale(.96) translateY(-3px);transform-origin:top left;
        transition:opacity .12s cubic-bezier(.22,1,.36,1),transform .14s cubic-bezier(.22,1,.36,1);z-index:2}
      body.mac #menu,body.mac .sub{background:rgba(248,250,254,.84);backdrop-filter:blur(26px) saturate(1.8);-webkit-backdrop-filter:blur(26px) saturate(1.8)}
      body.dark #menu,body.dark .sub{background:rgba(36,38,46,.95);border-color:rgba(255,255,255,.15);color:#f5f5f7;
        box-shadow:0 20px 50px rgba(0,0,0,.56),0 4px 14px rgba(0,0,0,.32),inset 0 1px 0 rgba(255,255,255,.14)}
      body.mac.dark #menu,body.mac.dark .sub{background:rgba(36,38,46,.84)}
      #menu.show,.sub.show{opacity:1;transform:none}
      .it{position:relative;display:flex;align-items:center;gap:8px;min-height:28px;padding:4px 10px;border-radius:7px;font-size:13px;font-weight:480;cursor:default;white-space:nowrap}
      .it:not(.dis):hover,.it.act:not(.dis){background:#007aff;color:#fff}
      .it.danger{color:#ff3b30}
      .it.danger:not(.dis):hover,.it.danger.act:not(.dis){background:#ff3b30;color:#fff}
      .it.dis{opacity:.38;pointer-events:none}
      .ic{width:15px;height:15px;display:inline-flex;align-items:center;justify-content:center;flex:none;opacity:.85}
      .ic svg{width:14px;height:14px;display:block}
      .lbl{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis}
      .kbd{font-size:11.5px;opacity:.55;margin-left:14px;flex:none}
      .it:hover .kbd,.it.act .kbd{opacity:.88}
      .arr{width:13px;height:13px;display:inline-flex;align-items:center;justify-content:center;opacity:.55;margin-left:8px;flex:none}
      .it:hover .arr,.it.act .arr{opacity:.92}
      .sep{height:1px;background:rgba(15,23,42,.1);margin:4px 8px}
      body.dark .sep{background:rgba(255,255,255,.12)}
      .sub{display:none;z-index:4}
      .sub.open{display:block}
    </style></head><body><div id="backdrop"></div><div id="menu" role="menu"></div><script nonce="${nonce}">
      const menu = document.getElementById('menu');
      const backdrop = document.getElementById('backdrop');
      const send = (obj) => { console.log('__PANVO_CTX__:' + JSON.stringify(obj)); };
      let armed = false, originX = 0, originY = 0, curSeq = 0;
      const closeAll = () => send({ type: 'close', seq: curSeq });
      backdrop.addEventListener('pointerdown', (e) => { e.preventDefault(); closeAll(); });
      backdrop.addEventListener('contextmenu', (e) => { e.preventDefault(); closeAll(); });
      document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') { e.preventDefault(); closeAll(); return; }
        const rows = [...menu.querySelectorAll(':scope > .it:not(.dis)')];
        if (!rows.length) return;
        if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
          e.preventDefault(); armed = true;
          let cur = rows.findIndex(r => r.classList.contains('act'));
          rows.forEach(r => r.classList.remove('act'));
          cur = e.key === 'ArrowDown' ? (cur + 1) % rows.length : (cur <= 0 ? rows.length - 1 : cur - 1);
          rows[cur].classList.add('act');
        } else if (e.key === 'Enter') {
          const act = menu.querySelector(':scope > .it.act:not(.dis)');
          if (act) { e.preventDefault(); act.click(); }
        }
      });
      document.addEventListener('pointermove', (e) => {
        if (!armed && Math.hypot(e.clientX - originX, e.clientY - originY) >= 3) armed = true;
      });
      function buildRows(container, list) {
        container.innerHTML = '';
        let openSub = null;
        for (const it of (list || [])) {
          if (it.sep) {
            const s = document.createElement('div'); s.className = 'sep'; container.appendChild(s); continue;
          }
          const row = document.createElement('div');
          row.className = 'it' + (it.enabled === false ? ' dis' : '') + (it.danger ? ' danger' : '');
          const ic = document.createElement('span'); ic.className = 'ic';
          if (it.iconSvg) ic.innerHTML = it.iconSvg;
          row.appendChild(ic);
          const lbl = document.createElement('span'); lbl.className = 'lbl'; lbl.textContent = it.label || '';
          row.appendChild(lbl);
          if (Array.isArray(it.sub) && it.sub.length) {
            const arr = document.createElement('span'); arr.className = 'arr';
            arr.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m9 18 6-6-6-6"/></svg>';
            row.appendChild(arr);
            const sub = document.createElement('div'); sub.className = 'sub';
            buildRows(sub, it.sub);
            document.body.appendChild(sub);
            row.addEventListener('pointerenter', () => {
              if (!armed) return;
              if (openSub && openSub !== sub) { openSub.classList.remove('open', 'show'); }
              openSub = sub;
              const rr = row.getBoundingClientRect();
              sub.classList.add('open');
              const sw = sub.offsetWidth || 190, sh = sub.offsetHeight || 120;
              let sx = rr.right + 4, sy = rr.top - 5;
              if (sx + sw + 8 > innerWidth) sx = Math.max(8, rr.left - sw - 4);
              if (sy + sh + 8 > innerHeight) sy = Math.max(8, innerHeight - sh - 8);
              sub.style.left = Math.round(sx) + 'px';
              sub.style.top = Math.round(sy) + 'px';
              requestAnimationFrame(() => sub.classList.add('show'));
            });
          } else {
            if (it.kbd) {
              const k = document.createElement('span'); k.className = 'kbd'; k.textContent = it.kbd; row.appendChild(k);
            }
            row.addEventListener('pointerenter', () => {
              if (openSub) { openSub.classList.remove('open', 'show'); openSub = null; }
            });
            if (it.enabled !== false) {
              row.addEventListener('click', (e) => {
                e.stopPropagation();
                send({ type: 'pick', id: String(it.id), seq: curSeq });
              });
            }
          }
          container.appendChild(row);
        }
      }
      window.__openCtx = (p) => {
        document.querySelectorAll('.sub').forEach(n => n.remove());
        document.body.classList.toggle('dark', !!p.dark);
        document.body.classList.toggle('mac', !p.isWin);
        armed = false; originX = Number(p.ox) || 0; originY = Number(p.oy) || 0; curSeq = Number(p.seq) || 0;
        menu.classList.remove('show');
        buildRows(menu, p.items || []);
        menu.style.left = '-9999px'; menu.style.top = '-9999px';
        const rect = menu.getBoundingClientRect();
        const mw = rect.width || 190, mh = rect.height || 140;
        let x = Number(p.x) || 0, y = Number(p.y) || 0;
        if (p.above) {
          x = (Number(p.anchorX) || x) - mw / 2;
          y = (Number(p.anchorY) || y) - mh - 8;
        }
        if (x + mw + 10 > innerWidth) x = Math.max(10, p.above ? innerWidth - mw - 10 : (Number(p.ox) || x) - mw - 2);
        if (x < 10) x = 10;
        if (y + mh + 10 > innerHeight) y = Math.max(34, innerHeight - mh - 10);
        if (y < 34) y = 34;
        menu.style.left = Math.round(x) + 'px';
        menu.style.top = Math.round(y) + 'px';
        menu.style.transformOrigin = p.above ? 'bottom center' : 'top left';
        requestAnimationFrame(() => menu.classList.add('show'));
      };
    </script></body></html>`);
  }
  function closeCtxMenuView(silent, seq) {
    ctx.ctxMenuOpen = false;
    if (ctx.ctxMenuView && !ctx.ctxMenuView.webContents.isDestroyed()) {
      try { ctx.ctxMenuView.setVisible(false); } catch {}
    }
    if (!silent && ctx.win && !ctx.win.isDestroyed()) {
      ctx.win.webContents.send('ctx-menu:action', { type: 'close', seq: seq || 0 });
    }
    scheduleOverlayRecycle('ctxMenuView', 30000, () => !ctx.ctxMenuOpen, () => { ctx.ctxMenuReady = false; });
  }
  function ensureCtxMenuView() {
    if (!ctx.win || ctx.win.isDestroyed()) return null;
    if (!ctx.ctxMenuView) {
      ctx.ctxMenuView = new ViewCtor({ webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true } });
      ctx.ctxMenuView.setBackgroundColor('#00000000');
      ctx.win.contentView.addChildView(ctx.ctxMenuView);
      ctx.ctxMenuView.setVisible(false);
      ctx.ctxMenuReady = false;
      ctx.ctxMenuView.webContents.on('did-finish-load', () => { ctx.ctxMenuReady = true; });
      ctx.ctxMenuView.webContents.on('console-message', (ev, _level, legacyMsg) => {
        const text = (ev && typeof ev === 'object' && typeof ev.message === 'string') ? ev.message : String(legacyMsg || '');
        if (!text.startsWith('__PANVO_CTX__:')) return;
        let msg = null;
        try { msg = JSON.parse(text.slice('__PANVO_CTX__:'.length)); } catch { return; }
        if (!msg || typeof msg !== 'object') return;
        if (msg.type === 'close') {
          closeCtxMenuView(false, msg.seq);
          return;
        }
        if (msg.type === 'pick') {
          closeCtxMenuView(true, msg.seq);
          if (ctx.win && !ctx.win.isDestroyed()) {
            ctx.win.webContents.send('ctx-menu:action', { type: 'pick', id: String(msg.id || ''), seq: msg.seq || 0 });
          }
        }
      });
      ctx.ctxMenuView.webContents.loadURL(ctxMenuHTML()).catch(warnErr('ctx-menu', 'loadURL failed'));
    }
    return ctx.ctxMenuView;
  }
  function openCtxMenuView(payload) {
    if (!ctx.win || ctx.win.isDestroyed() || !payload || !Array.isArray(payload.items)) return;
    cancelOverlayRecycle('ctxMenuView');
    const cv = ensureCtxMenuView();
    if (!cv) return;
    const cb = ctx.win.getContentBounds();
    try { cv.setBounds({ x: 0, y: 0, width: Math.max(1, Math.round(cb.width)), height: Math.max(1, Math.round(cb.height)) }); } catch {}
    const run = () => {
      cv.webContents.executeJavaScript(`window.__openCtx && window.__openCtx(${JSON.stringify(payload)})`).catch(() => {});
      try { cv.setVisible(true); } catch {}
      ctx.ctxMenuOpen = true;
      raiseSystemOverlays();
      try { cv.webContents.focus(); } catch {}
    };
    if (ctx.ctxMenuReady) run();
    else cv.webContents.once('did-finish-load', run);
  }

  let _aiDrawerHideTimer = null;
  function aiDrawerHTML() {
    const nonce = crypto.randomBytes(8).toString('hex');
    let drawerCss = '';
    try { drawerCss = fs.readFileSync(path.join(SRC_DIR, 'styles', 'ai-drawer.css'), 'utf8'); } catch {}
    return 'data:text/html;charset=utf-8,' + encodeURIComponent(`<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'nonce-${nonce}'; style-src 'unsafe-inline'; img-src data: https: http: file:;"><style>
      *{box-sizing:border-box;user-select:none;-webkit-user-select:none}
      html,body{margin:0;width:100%;height:100%;background:transparent;overflow:hidden;font-family:-apple-system,BlinkMacSystemFont,"SF Pro Text","PingFang SC","Microsoft YaHei",sans-serif}
      #backdrop{position:fixed;inset:0;background:transparent}
      ${drawerCss}
      body.platform-win #ai-drawer{backdrop-filter:none!important;-webkit-backdrop-filter:none!important;background:rgba(248,250,254,.96)!important}
      body.platform-win.dark #ai-drawer{background:rgba(28,32,44,.96)!important}
    </style></head><body><div id="backdrop"></div><div id="ai-drawer" role="dialog"></div><script nonce="${nonce}">
      const drawer = document.getElementById('ai-drawer');
      const backdrop = document.getElementById('backdrop');
      const send = (obj) => { console.log('__PANVO_AID__:' + JSON.stringify(obj)); };
      let activeDrag = null;
      let dragSuppressedUntil = 0;
      const cancelDrag = () => {
        if (!activeDrag) return;
        const d = activeDrag;
        activeDrag = null;
        window.removeEventListener('pointermove', d.onMove, true);
        window.removeEventListener('pointerup', d.onUp, true);
        window.removeEventListener('pointercancel', d.onCancel, true);
        if (d.ghost) d.ghost.remove();
        if (d.card) d.card.classList.remove('dragging');
        drawer.classList.remove('drag-out');
      };
      backdrop.addEventListener('pointerdown', (e) => { e.preventDefault(); cancelDrag(); send({ type: 'close' }); });
      document.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.preventDefault(); cancelDrag(); send({ type: 'close' }); } });
      drawer.addEventListener('pointerdown', (e) => {
        if (e.button !== 0 || e.target.closest('button')) return;
        const card = e.target.closest('.aid-card');
        if (!card) return;
        cancelDrag();
        const winId = card.getAttribute('data-win-id') || '';
        if (!winId) return;
        const startX = e.clientX, startY = e.clientY;
        const titleEl = card.querySelector('.aid-card-title');
        const label = (titleEl && titleEl.textContent ? titleEl.textContent.trim() : '') || ('AI #' + winId);
        const state = { card, started: false, ghost: null, onMove: null, onUp: null, onCancel: null };
        state.onMove = (ev) => {
          if (activeDrag !== state) return;
          const dx = ev.clientX - startX, dy = ev.clientY - startY;
          if (!state.started) {
            if (Math.hypot(dx, dy) < 6) return;
            state.started = true;
            card.classList.add('dragging');
            drawer.classList.add('drag-out');
            const g = document.createElement('div');
            g.className = 'ai-drag-ghost';
            g.textContent = label;
            document.body.appendChild(g);
            state.ghost = g;
          }
          if (state.ghost) {
            state.ghost.style.left = (ev.clientX + 12) + 'px';
            state.ghost.style.top = (ev.clientY - 16) + 'px';
          }
        };
        state.onUp = (ev) => {
          const wasStarted = state.started;
          cancelDrag();
          if (!wasStarted) return;
          dragSuppressedUntil = Date.now() + 260;
          const dr = drawer.getBoundingClientRect();
          const droppedOutside = !dr || ev.clientX < dr.left - 12 || ev.clientY < dr.top - 12 || ev.clientY > dr.bottom + 12;
          if (droppedOutside) {
            send({ type: 'drop-to-desktop', winId, clientX: Math.round(ev.clientX), clientY: Math.round(ev.clientY) });
          }
        };
        state.onCancel = () => cancelDrag();
        activeDrag = state;
        window.addEventListener('pointermove', state.onMove, true);
        window.addEventListener('pointerup', state.onUp, true);
        window.addEventListener('pointercancel', state.onCancel, true);
      });
      drawer.addEventListener('click', (e) => {
        if (e.target.closest('#aid-close')) { e.stopPropagation(); send({ type: 'close' }); return; }
        if (e.target.closest('#aid-batch-toggle')) { e.stopPropagation(); send({ type: 'batch' }); return; }
        const closeBtn = e.target.closest('[data-aid-close]');
        if (closeBtn) { e.stopPropagation(); send({ type: 'close-win', winId: closeBtn.getAttribute('data-aid-close') }); return; }
        if (dragSuppressedUntil > Date.now()) return;
        const card = e.target.closest('.aid-card');
        if (card) { e.stopPropagation(); send({ type: 'expand', key: card.getAttribute('data-win-key') || '', winId: card.getAttribute('data-win-id') || '' }); }
      });
      window.__syncAiDrawer = (p) => {
        document.body.classList.toggle('dark', !!p.dark);
        document.body.classList.toggle('platform-win', !!p.isWin);
        if (typeof p.html === 'string' && drawer.dataset.lastHtml !== p.html) {
          cancelDrag();
          drawer.dataset.lastHtml = p.html;
          drawer.innerHTML = p.html;
        }
        if (p.open) {
          requestAnimationFrame(() => drawer.classList.add('open'));
        } else {
          cancelDrag();
          drawer.classList.remove('open');
        }
      };
    </script></body></html>`);
  }
  function closeAiDrawerView(silent) {
    clearTimeout(_aiDrawerHideTimer); _aiDrawerHideTimer = null;
    const wasOpen = !!ctx.aiDrawerOpen;
    ctx.aiDrawerOpen = false;
    if (ctx.aiDrawerView && !ctx.aiDrawerView.webContents.isDestroyed()) {
      ctx.aiDrawerView.webContents.executeJavaScript('window.__syncAiDrawer && window.__syncAiDrawer({ open: false })').catch(() => {});
      _aiDrawerHideTimer = setTimeout(() => {
        _aiDrawerHideTimer = null;
        if (!ctx.aiDrawerOpen && ctx.aiDrawerView && !ctx.aiDrawerView.webContents.isDestroyed()) {
          try { ctx.aiDrawerView.setVisible(false); } catch {}
        }
      }, 280);
    }
    if (!silent && wasOpen && ctx.win && !ctx.win.isDestroyed()) {
      ctx.win.webContents.send('ai-drawer:action', { type: 'close' });
    }
    scheduleOverlayRecycle('aiDrawerView', 30000, () => !ctx.aiDrawerOpen, () => { ctx.aiDrawerReady = false; });
  }
  function ensureAiDrawerView() {
    if (!ctx.win || ctx.win.isDestroyed()) return null;
    if (!ctx.aiDrawerView) {
      ctx.aiDrawerView = new ViewCtor({ webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true } });
      ctx.aiDrawerView.setBackgroundColor('#00000000');
      ctx.win.contentView.addChildView(ctx.aiDrawerView);
      ctx.aiDrawerView.setVisible(false);
      ctx.aiDrawerReady = false;
      ctx.aiDrawerView.webContents.on('did-finish-load', () => { ctx.aiDrawerReady = true; });
      ctx.aiDrawerView.webContents.on('console-message', (ev, _level, legacyMsg) => {
        const text = (ev && typeof ev === 'object' && typeof ev.message === 'string') ? ev.message : String(legacyMsg || '');
        if (!text.startsWith('__PANVO_AID__:')) return;
        let msg = null;
        try { msg = JSON.parse(text.slice('__PANVO_AID__:'.length)); } catch { return; }
        if (!msg || typeof msg !== 'object') return;
        if (msg.type === 'close') {
          closeAiDrawerView(false);
          return;
        }
        if (ctx.win && !ctx.win.isDestroyed()) {
          ctx.win.webContents.send('ai-drawer:action', msg);
        }
      });
      ctx.aiDrawerView.webContents.loadURL(aiDrawerHTML()).catch(warnErr('ai-drawer', 'loadURL failed'));
    }
    return ctx.aiDrawerView;
  }
  let _resizeVeilFadeT = null;
  let _resizeVeilSettleT = null;
  let _resizeVeilHideT = null;
  let _resizeVeilRevealT = null;
  let _resizeVeilLoadT = null;
  function resizeVeilHTML() {
    const nonce = crypto.randomBytes(8).toString('hex');
    return 'data:text/html;charset=utf-8,' + encodeURIComponent(`<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'nonce-${nonce}'; style-src 'unsafe-inline'; img-src data:;"><style>
      *{box-sizing:border-box;margin:0;padding:0}
      html,body{width:100%;height:100%;overflow:hidden;background:transparent;pointer-events:none;user-select:none}
      #wrap{position:fixed;inset:0;overflow:hidden;opacity:1;background:linear-gradient(180deg,rgba(246,248,252,.9),rgba(234,238,248,.86))}
      body.dark #wrap{background:linear-gradient(180deg,rgba(32,34,42,.92),rgba(22,24,30,.88))}
      #im{position:absolute;inset:0;width:100%;height:100%;object-fit:cover;object-position:top left;filter:blur(18px) saturate(1.16);transform:scale(1.06);display:none}
      #im.has{display:block}
      #tint{position:absolute;inset:0;background:rgba(255,255,255,.16)}
      body.dark #tint{background:rgba(16,18,24,.22)}
    </style></head><body><div id="wrap"><img id="im" alt=""><div id="tint"></div></div><script nonce="${nonce}">
      window.__showVeil = (src, dark) => new Promise((resolve) => {
        document.body.classList.toggle('dark', !!dark);
        const w = document.getElementById('wrap');
        const im = document.getElementById('im');
        const done = () => requestAnimationFrame(() => resolve(true));
        if (w) { w.style.transition = 'none'; w.style.opacity = '1'; }
        if (im) {
          if (src) {
            im.src = src;
            im.classList.add('has');
            if (typeof im.decode === 'function') im.decode().catch(() => {}).finally(done);
            else done();
            return;
          }
          im.removeAttribute('src');
          im.classList.remove('has');
        }
        done();
      });
      window.__resetVeil = () => {
        const w = document.getElementById('wrap');
        if (w) { w.style.transition = 'none'; w.style.opacity = '1'; }
      };
      window.__fadeVeil = () => {
        const w = document.getElementById('wrap');
        if (w) { w.style.transition = 'opacity .1s ease-out'; w.style.opacity = '0'; }
      };
    </script></body></html>`);
  }
  function ensureResizeVeilView() {
    if (!ctx.win || ctx.win.isDestroyed()) return null;
    if (!ctx.resizeVeilView) {
      ctx.resizeVeilView = new ViewCtor({ webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true } });
      ctx.resizeVeilView.setBackgroundColor('#00000000');
      ctx.win.contentView.addChildView(ctx.resizeVeilView);
      ctx.resizeVeilView.setVisible(false);
      ctx.resizeVeilReady = false;
      ctx.resizeVeilView.webContents.on('did-finish-load', () => { ctx.resizeVeilReady = true; });
      ctx.resizeVeilView.webContents.loadURL(resizeVeilHTML()).catch(warnErr('resize-veil', 'loadURL failed'));
    }
    return ctx.resizeVeilView;
  }
  function hideResizeVeilView(immediate = false) {
    clearTimeout(_resizeVeilFadeT); _resizeVeilFadeT = null;
    clearTimeout(_resizeVeilSettleT); _resizeVeilSettleT = null;
    clearTimeout(_resizeVeilHideT); _resizeVeilHideT = null;
    ctx._resizeVeilTarget = null;
    const vv = ctx.resizeVeilView;
    if (immediate) {
      ctx._resizeVeilGen = (ctx._resizeVeilGen || 0) + 1;
      clearTimeout(_resizeVeilRevealT); _resizeVeilRevealT = null;
      clearTimeout(_resizeVeilLoadT); _resizeVeilLoadT = null;
      ctx.resizeVeilOpen = false;
      if (vv && !vv.webContents.isDestroyed()) {
        try { vv.setVisible(false); } catch {}
        try { vv.webContents.setBackgroundThrottling?.(true); } catch {}
      }
      return;
    }
    if (!vv || vv.webContents.isDestroyed()) { ctx.resizeVeilOpen = false; return; }
    try { vv.webContents.executeJavaScript('window.__fadeVeil && window.__fadeVeil()').catch(() => {}); } catch {}
    _resizeVeilHideT = setTimeout(() => {
      _resizeVeilHideT = null;
      ctx.resizeVeilOpen = false;
      try { ctx.resizeVeilView?.setVisible(false); } catch {}
      try { ctx.resizeVeilView?.webContents?.setBackgroundThrottling?.(true); } catch {}
      try { ctx.resizeVeilView?.webContents?.executeJavaScript('window.__resetVeil && window.__resetVeil()').catch(() => {}); } catch {}
    }, 110);
  }
  function notifyResizeVeilViewport(tabId, iw, ih) {
    const tgt = ctx._resizeVeilTarget;
    if (!ctx.resizeVeilOpen || !tgt || tgt.tabId !== tabId) return;
    const t = ctx.wins.get(tabId);
    if (!t || !t.view || t.view.webContents.isDestroyed()) return;
    if (t._autoFitRunning || t.fitTimer) return;
    let zf = 1;
    try { zf = t.view.webContents.getZoomFactor() || 1; } catch {}
    const expW = Math.round(tgt.w / zf);
    const expH = Math.round(tgt.h / zf);
    if (Math.abs(iw - expW) <= 12 && Math.abs(ih - expH) <= 12) {
      if (_resizeVeilSettleT) return;
      const myGen = ctx._resizeVeilGen;
      _resizeVeilSettleT = setTimeout(() => {
        _resizeVeilSettleT = null;
        if (ctx._resizeVeilGen !== myGen || !ctx.resizeVeilOpen) return;
        const curT = ctx.wins.get(tabId);
        if (curT && (curT._autoFitRunning || curT.fitTimer)) return;
        hideResizeVeilView(false);
      }, process.platform === 'win32' ? 90 : 32);
    }
  }
  function showResizeVeilView(tabId, nb, thumb, radius = 12, maxHoldMs = 750, onPainted = null) {
    if (!ctx.win || ctx.win.isDestroyed() || !nb || nb.width < 80 || nb.height < 60) {
      if (typeof onPainted === 'function') onPainted();
      return;
    }
    clearTimeout(_resizeVeilFadeT); _resizeVeilFadeT = null;
    clearTimeout(_resizeVeilSettleT); _resizeVeilSettleT = null;
    clearTimeout(_resizeVeilHideT); _resizeVeilHideT = null;
    clearTimeout(_resizeVeilRevealT); _resizeVeilRevealT = null;
    clearTimeout(_resizeVeilLoadT); _resizeVeilLoadT = null;
    cancelOverlayRecycle('resizeVeilView');
    const vv = ensureResizeVeilView();
    if (!vv) {
      if (typeof onPainted === 'function') onPainted();
      return;
    }
    const dark = !!themeRef.shouldUseDarkColors;
    try { vv.webContents.setBackgroundThrottling?.(false); } catch {}
    const myGen = (ctx._resizeVeilGen = (ctx._resizeVeilGen || 0) + 1);
    ctx._resizeVeilTarget = { tabId, w: nb.width, h: nb.height, shownAt: Date.now() };
    try { vv.setBorderRadius?.(radius); } catch {}
    try { vv.setBounds(nb); } catch {}
    let released = false;
    const releaseUnderlying = () => {
      if (released) return;
      released = true;
      if (ctx._resizeVeilGen !== myGen) return;
      if (typeof onPainted === 'function') onPainted();
    };
    const paint = () => {
      if (ctx._resizeVeilGen !== myGen || !ctx.win || ctx.win.isDestroyed()) return;
      const paintDone = vv.webContents.executeJavaScript(`window.__showVeil ? window.__showVeil(${JSON.stringify(String(thumb || ''))}, ${dark}) : true`).catch(() => false);
      Promise.race([paintDone, new Promise(r => setTimeout(r, 80))]).then(() => {
        if (ctx._resizeVeilGen !== myGen || !ctx.win || ctx.win.isDestroyed()) return;
        try { ctx.win.contentView.addChildView(vv); } catch {}
        try { vv.setVisible(true); } catch {}
        ctx.resizeVeilOpen = true;
        raiseSystemOverlays();
        // Reveal underlying WebContentsView on next tick strictly AFTER veil is visible & painted on top.
        _resizeVeilRevealT = setTimeout(() => {
          _resizeVeilRevealT = null;
          if (ctx._resizeVeilGen !== myGen) return;
          releaseUnderlying();
          _resizeVeilFadeT = setTimeout(() => {
            _resizeVeilFadeT = null;
            if (ctx._resizeVeilGen !== myGen) return;
            hideResizeVeilView(false);
          }, Math.max(300, Math.min(1200, Number(maxHoldMs) || 900)));
        }, process.platform === 'win32' ? 32 : 16);
      });
    };
    if (ctx.resizeVeilReady) {
      paint();
    } else {
      const onReady = () => {
        clearTimeout(_resizeVeilLoadT); _resizeVeilLoadT = null;
        paint();
      };
      vv.webContents.once('did-finish-load', onReady);
      _resizeVeilLoadT = setTimeout(() => {
        _resizeVeilLoadT = null;
        try { vv.webContents.removeListener('did-finish-load', onReady); } catch {}
        releaseUnderlying();
      }, 180);
    }
  }
  function syncAiDrawerView(payload) {
    if (!ctx.win || ctx.win.isDestroyed() || !payload) return;
    if (!payload.open) {
      closeAiDrawerView(true);
      return;
    }
    clearTimeout(_aiDrawerHideTimer); _aiDrawerHideTimer = null;
    cancelOverlayRecycle('aiDrawerView');
    const dv = ensureAiDrawerView();
    if (!dv) return;
    const cb = ctx.win.getContentBounds();
    try { dv.setBounds({ x: 0, y: 0, width: Math.max(1, Math.round(cb.width)), height: Math.max(1, Math.round(cb.height)) }); } catch {}
    const run = () => {
      dv.webContents.executeJavaScript(`window.__syncAiDrawer && window.__syncAiDrawer(${JSON.stringify(payload)})`).catch(() => {});
      try { dv.setVisible(true); } catch {}
      ctx.aiDrawerOpen = true;
      raiseSystemOverlays();
    };
    if (ctx.aiDrawerReady) run();
    else dv.webContents.once('did-finish-load', run);
  }

  return {
    ctxMenuHTML,
    closeCtxMenuView,
    ensureCtxMenuView,
    openCtxMenuView,
    aiDrawerHTML,
    closeAiDrawerView,
    ensureAiDrawerView,
    syncAiDrawerView,
    resizeVeilHTML,
    ensureResizeVeilView,
    hideResizeVeilView,
    notifyResizeVeilViewport,
    showResizeVeilView,
  };
}

module.exports = { initWinOverlays };

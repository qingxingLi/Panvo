const { webFrame, contextBridge, ipcRenderer } = require('electron');

function isAntiBotChallengeFrame() {
  try {
    const host = String(window.location?.hostname || '').toLowerCase();
    const pathname = String(window.location?.pathname || '').toLowerCase();
    if (!host) return false;
    if (
      host === 'challenges.cloudflare.com'
      || host.endsWith('.challenges.cloudflare.com')
      || host === 'turnstile.cloudflare.com'
      || host.endsWith('.turnstile.cloudflare.com')
      || host === 'hcaptcha.com'
      || host.endsWith('.hcaptcha.com')
      || host === 'recaptcha.net'
      || host.endsWith('.recaptcha.net')
      || host === 'datadome.co'
      || host.endsWith('.datadome.co')
      || host === 'captcha-delivery.com'
      || host.endsWith('.captcha-delivery.com')
      || host === 'awswaf.com'
      || host.endsWith('.awswaf.com')
      || host === 'perimeterx.net'
      || host.endsWith('.perimeterx.net')
      || host === 'px-cdn.net'
      || host.endsWith('.px-cdn.net')
      || host === 'px-cloud.net'
      || host.endsWith('.px-cloud.net')
      || host === 'geetest.com'
      || host.endsWith('.geetest.com')
      || host === 'turing.captcha.qcloud.com'
      || host === 't.captcha.qq.com'
      || host === 'arkoselabs.com'
      || host.endsWith('.arkoselabs.com')
      || host === 'funcaptcha.com'
      || host.endsWith('.funcaptcha.com')
    ) return true;
    if (pathname.includes('/cdn-cgi/challenge-platform')) return true;
    if ((host === 'www.google.com' || host === 'google.com') && pathname.startsWith('/recaptcha')) return true;
  } catch {}
  return false;
}

const SKIP_CHALLENGE_PATCH = isAntiBotChallengeFrame();

function isHighRiskAuthFrame() {
  try {
    const host = String(window.location?.hostname || '').toLowerCase();
    return (
      host === 'accounts.google.com'
      || host === 'accounts.youtube.com'
      || host === 'appleid.apple.com'
      || host === 'idmsa.apple.com'
      || host === 'login.microsoftonline.com'
      || host === 'login.live.com'
      || host === 'auth.openai.com'
      || host === 'auth0.openai.com'
    );
  } catch {}
  return false;
}

const SKIP_AUTH_UI_HOOKS = SKIP_CHALLENGE_PATCH || isHighRiskAuthFrame();

if (!SKIP_AUTH_UI_HOOKS) {
  try {
    contextBridge.exposeInMainWorld('__panvoTr', {
      batch: (texts, tl) => ipcRenderer.invoke('panvo:translate-batch', { texts, tl }),
    });
  } catch {}
}

// 跨平台对齐 JS 层 navigator.userAgentData 品牌与版本，与 HTTP Sec-CH-UA 请求头保持一致；
// 反自动化验证框架及高风险登录页（Google/Apple/Microsoft/OpenAI）跳过任何原生 API 改写，避免 BotGuard 拦截。
if (!SKIP_CHALLENGE_PATCH && !isHighRiskAuthFrame()) {
  try {
    webFrame.executeJavaScript(`(() => {
      try {
        const uad = navigator.userAgentData;
        if (!uad || uad.__panvoUadPatched) return;
        const origBrands = Array.isArray(uad.brands) ? uad.brands : [];
        if (origBrands.some((b) => b && b.brand === 'Google Chrome')) return;
        const m = String(navigator.userAgent || '').match(/Chrome\\/(\\d+)(?:\\.(\\d+\\.\\d+\\.\\d+))?/);
        const major = m ? m[1] : '136';
        const fullVersion = m && m[2] ? m[1] + '.' + m[2] : major + '.0.0.0';
        const patchedBrands = [
          { brand: 'Chromium', version: major },
          { brand: 'Google Chrome', version: major },
          { brand: 'Not.A/Brand', version: '99' },
        ];
        const patchedFullList = [
          { brand: 'Chromium', version: fullVersion },
          { brand: 'Google Chrome', version: fullVersion },
          { brand: 'Not.A/Brand', version: '99.0.0.0' },
        ];
        Object.defineProperty(uad, '__panvoUadPatched', { value: true, configurable: false, enumerable: false });
        Object.defineProperty(uad, 'brands', {
          get() { return patchedBrands.map((b) => ({ ...b })); },
          configurable: true,
        });
        const origGetHigh = typeof uad.getHighEntropyValues === 'function' ? uad.getHighEntropyValues.bind(uad) : null;
        if (origGetHigh) {
          Object.defineProperty(uad, 'getHighEntropyValues', {
            value: function getHighEntropyValues(hints) {
              return Promise.resolve(origGetHigh(hints)).then((res) => {
                const out = Object.assign({}, res || {});
                const list = Array.isArray(hints) ? hints : [];
                if (list.includes('brands') || 'brands' in out) {
                  out.brands = patchedBrands.map((b) => ({ ...b }));
                }
                if (list.includes('fullVersionList') || 'fullVersionList' in out) {
                  out.fullVersionList = patchedFullList.map((b) => ({ ...b }));
                }
                if (list.includes('uaFullVersion') || 'uaFullVersion' in out) {
                  out.uaFullVersion = fullVersion;
                }
                return out;
              });
            },
            configurable: true,
          });
        }
      } catch {}
    })()`).catch(() => {});
  } catch {}
}

// 在网页任何脚本执行前（document_start）运行：
// macOS 上 Electron 无法为任意第三方网站弹出系统的 Passkey/Touch ID 安全窗口（Apple AuthenticationServices
// 要求逐域名配置 associated-domains 权限）。main.js 已通过 --disable-blink-features=WebAuthentication
// 在内核层关闭；此处仅在非高风险登录/反自动化验证帧且内核仍暴露 PublicKeyCredential 时兜底。
if (!SKIP_CHALLENGE_PATCH && process.platform === 'darwin') {
  if (!isHighRiskAuthFrame()) {
    try {
      webFrame.executeJavaScript(`(() => {
        if (typeof window.PublicKeyCredential === 'undefined') return;
        try {
          Object.defineProperty(window, 'PublicKeyCredential', {
            value: undefined,
            configurable: true,
            writable: true,
          });
        } catch {
          try { delete window.PublicKeyCredential; } catch {}
        }
        try {
          if (navigator.credentials) {
            for (const m of ['get', 'create']) {
              const orig = navigator.credentials[m];
              if (typeof orig === 'function') {
                navigator.credentials[m] = function(opts) {
                  if (opts && opts.publicKey) {
                    return Promise.reject(new DOMException('Passkey is not supported in this browser', 'NotAllowedError'));
                  }
                  return orig.apply(this, arguments);
                };
              }
            }
          }
        } catch {}
      })()`).catch(() => {});
    } catch {}
  }
}

// 网页划词快问悬浮胶囊（Shadow DOM 隔离，仅在 http/https 页面且非反自动化验证/高风险登录帧内启用）
if (!SKIP_AUTH_UI_HOOKS) {
  (() => {
    try {
      if (!/^https?:$/i.test(String(window.location?.protocol || ''))) return;
    } catch {
      return;
    }

    let host = null;
    let shadow = null;
    let pillBtn = null;
    let labelEl = null;
    let currentText = '';
    let showTimer = 0;
    let reqSeq = 0;

    function ensurePill() {
      if (pillBtn && host && host.isConnected) return true;
      const root = document.documentElement;
      if (!root) return false;
      host = document.createElement('div');
      host.style.cssText = 'position:fixed;left:0;top:0;width:0;height:0;z-index:2147483647;pointer-events:none;';
      shadow = host.attachShadow({ mode: 'closed' });
      const style = document.createElement('style');
      style.textContent = `
        :host { all: initial; }
        .pill {
          position: fixed;
          left: 0;
          top: 0;
          display: inline-flex;
          align-items: center;
          gap: 6px;
          padding: 7px 14px;
          border-radius: 999px;
          background: rgba(28, 28, 32, 0.78);
          backdrop-filter: blur(18px) saturate(160%);
          -webkit-backdrop-filter: blur(18px) saturate(160%);
          border: 1px solid rgba(255, 255, 255, 0.16);
          box-shadow: 0 8px 24px rgba(0, 0, 0, 0.32), inset 0 1px 0 rgba(255, 255, 255, 0.12);
          color: #f5f5f7;
          font: 500 13px/1 -apple-system, BlinkMacSystemFont, "SF Pro Text", "PingFang SC", "Microsoft YaHei", sans-serif;
          letter-spacing: 0.01em;
          white-space: nowrap;
          cursor: pointer;
          pointer-events: auto;
          user-select: none;
          -webkit-user-select: none;
          opacity: 0;
          transform: translateY(4px) scale(0.96);
          transition: opacity 0.14s ease, transform 0.16s cubic-bezier(0.22, 1, 0.36, 1), background-color 0.14s ease, border-color 0.14s ease;
          visibility: hidden;
        }
        .pill.show {
          opacity: 1;
          transform: translateY(0) scale(1);
          visibility: visible;
        }
        .pill:hover {
          background: rgba(42, 42, 48, 0.88);
          border-color: rgba(255, 255, 255, 0.28);
        }
        .pill:active {
          transform: scale(0.97);
        }
        .ico {
          width: 14px;
          height: 14px;
          flex: none;
          opacity: 0.92;
        }
      `;
      pillBtn = document.createElement('button');
      pillBtn.type = 'button';
      pillBtn.className = 'pill';
      pillBtn.innerHTML = '<svg class="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 6v5a4 4 0 0 0 4 4h10"/><polyline points="15 11 19 15 15 19"/></svg><span class="lbl"></span>';
      labelEl = pillBtn.querySelector('.lbl');

      const keepSelection = (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
      };
      pillBtn.addEventListener('pointerdown', keepSelection);
      pillBtn.addEventListener('mousedown', keepSelection);
      pillBtn.addEventListener('click', (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        const text = currentText;
        hidePill();
        if (text) {
          try { ipcRenderer.send('agent:quick-ask', { text }); } catch {}
        }
      });

      shadow.appendChild(style);
      shadow.appendChild(pillBtn);
      root.appendChild(host);
      return true;
    }

    function hidePill() {
      if (showTimer) {
        clearTimeout(showTimer);
        showTimer = 0;
      }
      reqSeq += 1;
      currentText = '';
      if (pillBtn) pillBtn.classList.remove('show');
    }

    function isEditableNode(node) {
      let el = node && node.nodeType === 1 ? node : node?.parentElement;
      while (el && el.tagName) {
        const tag = el.tagName.toUpperCase();
        if (tag === 'INPUT' || tag === 'TEXTAREA') return true;
        if (el.isContentEditable) return true;
        el = el.parentElement;
      }
      return false;
    }

    function getValidSelection() {
      const sel = window.getSelection?.();
      if (!sel || sel.isCollapsed || sel.rangeCount === 0) return null;
      if (isEditableNode(sel.anchorNode) || isEditableNode(sel.focusNode)) return null;
      if (isEditableNode(document.activeElement)) return null;
      const text = String(sel.toString() || '').replace(/\s*\r?\n\s*/g, ' ').trim();
      if (text.length < 2) return null;
      const range = sel.getRangeAt(0);
      const rect = range.getBoundingClientRect();
      if (!rect || (rect.width === 0 && rect.height === 0)) return null;
      return { text: text.slice(0, 2000), rect };
    }

    function positionPill(rect) {
      if (!pillBtn) return;
      const vw = window.innerWidth || document.documentElement?.clientWidth || 1024;
      const vh = window.innerHeight || document.documentElement?.clientHeight || 768;
      const pad = 8;
      const gap = 8;
      const pw = Math.max(96, pillBtn.offsetWidth || 120);
      const ph = Math.max(30, pillBtn.offsetHeight || 34);
      let left = rect.left + (rect.width - pw) / 2;
      left = Math.max(pad, Math.min(vw - pw - pad, left));
      let top = rect.bottom + gap;
      if (top + ph + pad > vh) {
        top = rect.top - ph - gap;
      }
      top = Math.max(pad, Math.min(vh - ph - pad, top));
      pillBtn.style.left = `${Math.round(left)}px`;
      pillBtn.style.top = `${Math.round(top)}px`;
    }

    function scheduleShow() {
      if (showTimer) clearTimeout(showTimer);
      showTimer = setTimeout(() => {
        showTimer = 0;
        const info = getValidSelection();
        if (!info) {
          hidePill();
          return;
        }
        const seq = ++reqSeq;
        ipcRenderer.invoke('agent:quick-ask-meta').then((meta) => {
          if (seq !== reqSeq) return;
          if (!meta || meta.enabled === false) {
            hidePill();
            return;
          }
          const latest = getValidSelection();
          if (!latest || !ensurePill()) {
            hidePill();
            return;
          }
          currentText = latest.text;
          if (labelEl) labelEl.textContent = String(meta.label || 'Ask Panvo');
          pillBtn.classList.remove('show');
          positionPill(latest.rect);
          requestAnimationFrame(() => {
            if (seq !== reqSeq || !pillBtn) return;
            positionPill(latest.rect);
            pillBtn.classList.add('show');
          });
        }).catch(() => {
          if (seq === reqSeq) hidePill();
        });
      }, 80);
    }

    document.addEventListener('mouseup', (ev) => {
      if (host && ev.target === host) return;
      scheduleShow();
    }, true);

    document.addEventListener('pointerdown', (ev) => {
      if (host && ev.target === host) return;
      hidePill();
    }, true);

    document.addEventListener('keydown', (ev) => {
      if (ev.key === 'Escape') hidePill();
    }, true);

    window.addEventListener('scroll', hidePill, true);
    window.addEventListener('resize', hidePill, true);
  })();
}

// macOS 触控板双指左右滑动：前进 / 后退（带边缘滑入过渡动画，仅在 http/https 页面且非反自动化验证/高风险登录帧内启用）
if (!SKIP_AUTH_UI_HOOKS && process.platform === 'darwin') {
  (() => {
    try {
      if (!/^https?:$/i.test(String(window.location?.protocol || ''))) return;
    } catch {
      return;
    }
    let accX = 0;
    let accY = 0;
    let lastTs = 0;
    let lockedUntil = 0;
    let retractTimer = 0;
    let activeDir = '';
    const THRESHOLD = 115;
    const SHOW_MIN = 12;
    const RESET_MS = 180;
    const COOLDOWN_MS = 650;

    let hudHost = null;
    let hudBadge = null;
    let hudSvg = null;

    function ensureHud() {
      if (hudBadge && hudHost && hudHost.isConnected) return true;
      const root = document.documentElement;
      if (!root) return false;
      hudHost = document.createElement('div');
      hudHost.style.cssText = 'position:fixed;inset:0;z-index:2147483646;pointer-events:none;overflow:hidden;';
      const shadow = hudHost.attachShadow({ mode: 'closed' });
      const style = document.createElement('style');
      style.textContent = `
        :host { all: initial; }
        .badge {
          position: fixed;
          top: 50%;
          width: 44px;
          height: 44px;
          margin-top: -22px;
          border-radius: 999px;
          display: flex;
          align-items: center;
          justify-content: center;
          background: rgba(255, 255, 255, 0.82);
          color: #1d1d1f;
          border: 1px solid rgba(0, 0, 0, 0.08);
          box-shadow: 0 10px 28px rgba(0, 0, 0, 0.16), inset 0 1px 0 rgba(255, 255, 255, 0.9);
          backdrop-filter: blur(18px) saturate(160%);
          -webkit-backdrop-filter: blur(18px) saturate(160%);
          opacity: 0;
          will-change: transform, opacity, background-color, color;
          transition: background-color 0.14s ease, color 0.14s ease, border-color 0.14s ease;
        }
        @media (prefers-color-scheme: dark) {
          .badge {
            background: rgba(32, 34, 42, 0.84);
            color: #f5f5f7;
            border-color: rgba(255, 255, 255, 0.14);
            box-shadow: 0 12px 30px rgba(0, 0, 0, 0.42), inset 0 1px 0 rgba(255, 255, 255, 0.12);
          }
        }
        .badge.left { left: 0; }
        .badge.right { right: 0; }
        .badge.retract {
          transition: transform 0.22s cubic-bezier(0.22, 1, 0.36, 1), opacity 0.2s ease, background-color 0.14s ease, color 0.14s ease;
        }
        .badge.armed {
          background: #0a84ff;
          color: #ffffff;
          border-color: rgba(255, 255, 255, 0.32);
          box-shadow: 0 10px 28px rgba(10, 132, 255, 0.42), inset 0 1px 0 rgba(255, 255, 255, 0.28);
        }
        .badge svg {
          width: 22px;
          height: 22px;
          display: block;
        }
      `;
      hudBadge = document.createElement('div');
      hudBadge.className = 'badge left';
      hudBadge.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m15 18-6-6 6-6"/></svg>';
      hudSvg = hudBadge.querySelector('svg');
      shadow.appendChild(style);
      shadow.appendChild(hudBadge);
      root.appendChild(hudHost);
      return true;
    }

    function updateHud(dir, progress, armed, kind = 'nav') {
      if (!ensureHud()) return;
      const p = Math.max(0, Math.min(1, progress));
      const isLeft = dir === 'back' || dir === 'prev';
      const sig = `${kind}:${dir}`;
      if (activeDir !== sig) {
        activeDir = sig;
        hudBadge.classList.toggle('left', isLeft);
        hudBadge.classList.toggle('right', !isLeft);
        if (hudSvg) {
          if (kind === 'win') {
            hudSvg.innerHTML = isLeft
              ? '<rect x="3" y="5" width="18" height="14" rx="2.5"/><path d="M12.5 9.5 10 12l2.5 2.5"/>'
              : '<rect x="3" y="5" width="18" height="14" rx="2.5"/><path d="M11.5 9.5 14 12l-2.5 2.5"/>';
          } else {
            hudSvg.innerHTML = isLeft ? '<path d="m15 18-6-6 6-6"/>' : '<path d="m9 18 6-6-6-6"/>';
          }
        }
      }
      hudBadge.classList.remove('retract');
      hudBadge.classList.toggle('armed', !!armed);
      const offset = isLeft ? (-48 + 70 * p) : (48 - 70 * p);
      const scale = armed ? 1.08 : (0.82 + 0.18 * p);
      hudBadge.style.transform = `translate3d(${offset.toFixed(1)}px, 0, 0) scale(${scale.toFixed(3)})`;
      hudBadge.style.opacity = (armed ? 1 : Math.min(1, 0.15 + 0.85 * p)).toFixed(3);
    }

    function retractHud(delayMs) {
      if (retractTimer) clearTimeout(retractTimer);
      retractTimer = setTimeout(() => {
        retractTimer = 0;
        if (!hudBadge) return;
        const isLeft = !activeDir || activeDir.endsWith(':back') || activeDir.endsWith(':prev');
        hudBadge.classList.add('retract');
        hudBadge.classList.remove('armed');
        hudBadge.style.transform = `translate3d(${isLeft ? -52 : 52}px, 0, 0) scale(0.8)`;
        hudBadge.style.opacity = '0';
        activeDir = '';
      }, delayMs || 0);
    }

    function canScrollHorizontally(startEl, deltaX) {
      let el = startEl && startEl.nodeType === 1 ? startEl : startEl?.parentElement;
      while (el && el !== document.body && el !== document.documentElement) {
        try {
          if (el.scrollWidth > el.clientWidth + 2) {
            const st = window.getComputedStyle(el);
            const ox = st ? st.overflowX : '';
            if (ox === 'auto' || ox === 'scroll' || ox === 'overlay') {
              if (deltaX < 0 && el.scrollLeft > 1) return true;
              if (deltaX > 0 && el.scrollLeft + el.clientWidth < el.scrollWidth - 1) return true;
            }
          }
        } catch {}
        el = el.parentElement;
      }
      const root = document.scrollingElement || document.documentElement;
      if (root && root.scrollWidth > root.clientWidth + 2) {
        if (deltaX < 0 && root.scrollLeft > 1) return true;
        if (deltaX > 0 && root.scrollLeft + root.clientWidth < root.scrollWidth - 1) return true;
      }
      return false;
    }

    window.addEventListener('wheel', (ev) => {
      if (ev.ctrlKey) return;
      const dx = Number(ev.deltaX) || 0;
      const dy = Number(ev.deltaY) || 0;
      const now = Date.now();
      if (now < lockedUntil) return;
      if (now - lastTs > RESET_MS) {
        accX = 0;
        accY = 0;
      }
      lastTs = now;
      if (Math.abs(dx) < 0.5 && Math.abs(dy) < 0.5) return;
      if (dx !== 0 && accX !== 0 && Math.sign(dx) !== Math.sign(accX)) {
        accX = 0;
        accY = 0;
        retractHud(0);
      }
      if (canScrollHorizontally(ev.target, dx)) {
        accX = 0;
        accY = 0;
        retractHud(0);
        return;
      }
      accX += dx;
      accY += dy;
      const absX = Math.abs(accX);
      const absY = Math.abs(accY);
      const isHoriz = absX >= SHOW_MIN && absX > absY * 1.25;
      if (isHoriz) {
        // macOS 自然滚动下：手指向右轻扫 deltaX < 0（后退），向左轻扫 deltaX > 0（前进）
        const dir = accX < 0 ? 'back' : 'forward';
        const progress = Math.min(1, absX / THRESHOLD);
        if (absX >= THRESHOLD && absX > absY * 1.6) {
          updateHud(dir, 1, true, 'nav');
          accX = 0;
          accY = 0;
          lockedUntil = now + COOLDOWN_MS;
          retractHud(260);
          try { ipcRenderer.send('nav:swipe-gesture', { dir }); } catch {}
        } else {
          updateHud(dir, progress, false, 'nav');
          retractHud(RESET_MS + 40);
        }
      }
    }, { passive: true, capture: true });
  })();
}

// 用户在网页内执行复制（Cmd/Ctrl+C、右键复制、execCommand('copy')、navigator.clipboard.writeText）时通知主进程弹出底部提示
if (!SKIP_CHALLENGE_PATCH) {
  try {
    document.addEventListener('copy', () => {
      try { ipcRenderer.send('web:user-copied'); } catch {}
    }, true);
    window.addEventListener('message', (ev) => {
      if (ev.source === window && ev.data && ev.data.__panvoUserCopy === 1) {
        try { ipcRenderer.send('web:user-copied'); } catch {}
      }
    });
    if (!SKIP_AUTH_UI_HOOKS) {
      webFrame.executeJavaScript(`(() => {
        try {
          const cb = navigator.clipboard;
          if (!cb || cb.__panvoCopyHooked) return;
          Object.defineProperty(cb, '__panvoCopyHooked', { value: true, configurable: false, enumerable: false });
          const notify = () => { try { window.postMessage({ __panvoUserCopy: 1 }, '*'); } catch {} };
          if (typeof cb.writeText === 'function') {
            const origWT = cb.writeText.bind(cb);
            cb.writeText = function (...args) {
              const p = origWT(...args);
              if (p && typeof p.then === 'function') p.then(notify, () => {});
              else notify();
              return p;
            };
          }
          if (typeof cb.write === 'function') {
            const origW = cb.write.bind(cb);
            cb.write = function (...args) {
              const p = origW(...args);
              if (p && typeof p.then === 'function') p.then(notify, () => {});
              else notify();
              return p;
            };
          }
        } catch {}
      })()`).catch(() => {});
    }
  } catch {}
}

if (process.platform === 'win32' && window === window.top) {
  try {
    let lastTopIn = false;
    let lastTopSentAt = 0;
    const sendTopHover = (inTop, y) => {
      const now = Date.now();
      if (inTop === lastTopIn && now - lastTopSentAt < (inTop ? 60 : 120)) return;
      lastTopIn = inTop;
      lastTopSentAt = now;
      try { ipcRenderer.send('web:top-hover', { inTop: !!inTop, y: Math.round(y) }); } catch {}
    };
    window.addEventListener('mousemove', (e) => {
      const y = e.clientY;
      if (y >= 0 && y <= 10) sendTopHover(true, y);
      else if (y > 10) sendTopHover(false, y);
    }, { capture: true, passive: true });
    let settleRaf1 = 0;
    let settleRaf2 = 0;
    const reportViewportSettled = () => {
      if (settleRaf1) cancelAnimationFrame(settleRaf1);
      if (settleRaf2) cancelAnimationFrame(settleRaf2);
      settleRaf1 = requestAnimationFrame(() => {
        settleRaf1 = 0;
        settleRaf2 = requestAnimationFrame(() => {
          settleRaf2 = 0;
          try {
            ipcRenderer.send('web:viewport-settled', {
              iw: Math.round(window.innerWidth || 0),
              ih: Math.round(window.innerHeight || 0),
            });
          } catch {}
        });
      });
    };
    window.addEventListener('resize', reportViewportSettled, { passive: true });
  } catch {}
}

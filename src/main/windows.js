'use strict';
const { app, BrowserWindow, WebContentsView, webFrameMain, session, Menu, MenuItem, shell, clipboard, screen, nativeImage, nativeTheme, ShareMenu, Notification, globalShortcut, dialog } = require('electron');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const { fileURLToPath, pathToFileURL } = require('url');
const { AI_PARTITION } = require('./mcp');
const { sanitizePopHtml } = require('./utils');
const { normHostOf, rootDomainOf } = require('../shared/site-key');
const { CMD_HOST, getLocalCmdBootTag, getLocalCmdBootAt, getLocalCmdPort, isLocalCmdUrl, isLocalCmdLoopbackUrl, getLocalCmdRedirectUrl, startLocalCmdServer } = require('./local-cmd');
const { showMuseHud, showMuseTakeoverHud, hideMuseHud, flashMuseHudHint, syncAiPipWheelGuard, forceReleaseCdpInputIgnore, isCdpInputActive, syncMuseHudOnLoad, refreshAllMuseHuds, clearMuseHudTimer, getMuseAvatarDataUrl, resolveAvatarByKey } = require('./muse-hud');
const logger = require('./logger');
const { initWinFit } = require('./win-fit');
const { initMuseDrawer, createMuseUnreadTracker, diffMuseAppendedMessages } = require('./muse-drawer');
const { shouldDetachDebuggerForUrl, isAuthUrl, isCrossSiteAuthOrPay } = require('./anti-bot');
const { AUDIO_THROTTLE_GRACE_MS, isTabAudioProtected } = require('./tab-sleep');
const { resolveDefaultFontSize } = require('./sessions');
const { createWinModWatch } = require('./win-mod-watch');
const { initHudOverlay, formatLinkPreviewUrl, estimateLinkPreviewWidth } = require('./hud-overlay');
const { initAiHudPill } = require('./ai-hud-pill');

const SRC_DIR = path.join(__dirname, '..');
const CONNECT_TIMEOUT_MS = 15000;

function normalizeHexColor(raw) {
  const s = String(raw || '').trim().toLowerCase();
  if (!s || s === 'transparent') return '';
  let m = s.match(/^#([0-9a-f]{3})$/);
  if (m) {
    const [r, g, b] = m[1];
    return `#${r}${r}${g}${g}${b}${b}`;
  }
  m = s.match(/^#([0-9a-f]{6})([0-9a-f]{2})?$/);
  if (m) {
    if (m[2] && parseInt(m[2], 16) < 217) return ''; // alpha < ~0.85
    return `#${m[1]}`;
  }
  m = s.match(/^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)(?:\s*,\s*([\d.]+))?\s*\)$/);
  if (m) {
    const a = m[4] === undefined ? 1 : parseFloat(m[4]);
    if (!Number.isFinite(a) || a < 0.85) return '';
    const toHex = v => Math.max(0, Math.min(255, Math.round(parseFloat(v) || 0))).toString(16).padStart(2, '0');
    return `#${toHex(m[1])}${toHex(m[2])}${toHex(m[3])}`;
  }
  return '';
}

function themeColorPrefKey() {
  return nativeTheme.shouldUseDarkColors ? 'lastThemeColorDark' : 'lastThemeColorLight';
}

function describeLoadError(code, desc, opts = {}) {
  const isLan = !!opts.isLan;
  const platform = opts.platform || process.platform;
  const httpStatus = Number(opts.httpStatus) || 0;
  const httpStatusText = String(opts.httpStatusText || '').trim();
  const rawDesc = String(desc || '').trim();

  if (httpStatus >= 400) {
    const suffix = httpStatusText ? `（${httpStatusText}）` : '';
    if (httpStatus === 401) {
      return { title: '需要身份验证（HTTP 401）', reason: '该网站要求登录或认证后才能访问，且未返回可显示的页面内容', codeLabel: `HTTP ${httpStatus}`, showProxyBtn: false, showLanBtn: false };
    }
    if (httpStatus === 403) {
      return { title: '访问被拒绝（HTTP 403）', reason: '服务器拒绝了当前访问请求（可能受地区、IP 或权限限制）', codeLabel: `HTTP ${httpStatus}`, showProxyBtn: true, showLanBtn: false };
    }
    if (httpStatus === 404) {
      return { title: '页面不存在（HTTP 404）', reason: '请求的页面不存在或已被移除，且服务器未返回页面内容', codeLabel: `HTTP ${httpStatus}`, showProxyBtn: false, showLanBtn: false };
    }
    if (httpStatus === 429) {
      return { title: '请求过于频繁（HTTP 429）', reason: '当前请求频率过高，被网站临时限流，请稍后再试', codeLabel: `HTTP ${httpStatus}`, showProxyBtn: false, showLanBtn: false };
    }
    if (httpStatus >= 500) {
      return { title: `服务器异常（HTTP ${httpStatus}）`, reason: `目标网站服务器返回错误状态${suffix}，请稍后重试`, codeLabel: `HTTP ${httpStatus}`, showProxyBtn: false, showLanBtn: false };
    }
    return { title: `页面加载异常（HTTP ${httpStatus}）`, reason: `服务器返回异常状态码${suffix}，未返回可显示的内容`, codeLabel: `HTTP ${httpStatus}`, showProxyBtn: false, showLanBtn: false };
  }

  const c = Number(code);
  const codeLabel = rawDesc || (Number.isFinite(c) ? `ERR_CODE_${c}` : '');
  if (c === -106) {
    return { title: '无法打开此网页', reason: '当前设备似乎未连接互联网，请检查 Wi-Fi 或网络连接', codeLabel: codeLabel || 'ERR_INTERNET_DISCONNECTED', showProxyBtn: false, showLanBtn: false };
  }
  if (c === -105) {
    return { title: '无法打开此网页', reason: '无法解析该网站域名，请检查网址拼写、DNS 或代理设置', codeLabel: codeLabel || 'ERR_NAME_NOT_RESOLVED', showProxyBtn: true, showLanBtn: false };
  }
  if (c === -109 && isLan) {
    const reason = platform === 'win32'
      ? 'Windows 防火墙或网络策略拦截了本地网络访问（ERR_ADDRESS_UNREACHABLE）：请打开「Windows 设置 → 隐私和安全性 → Windows 安全中心 → 防火墙和网络保护」允许 Panvo，再点击重新加载'
      : 'macOS 拦截了本地网络访问（ERR_ADDRESS_UNREACHABLE）：请打开「系统设置 → 隐私与安全性 → 本地网络」允许 Panvo，再点击重新加载';
    return { title: '无法访问本地网络', reason, codeLabel: codeLabel || 'ERR_ADDRESS_UNREACHABLE', showProxyBtn: false, showLanBtn: true };
  }
  if (c === -109) {
    return { title: '无法打开此网页', reason: '无法访问该网络地址，请检查当前网络或代理设置', codeLabel: codeLabel || 'ERR_ADDRESS_UNREACHABLE', showProxyBtn: true, showLanBtn: false };
  }
  if (c === -118 || c === -7) {
    return { title: '连接超时', reason: '连接该网站超时，网站无响应或部分海外站点需要配置代理', codeLabel: codeLabel || 'ERR_CONNECTION_TIMED_OUT', showProxyBtn: true, showLanBtn: false };
  }
  if (c === -102) {
    return { title: '连接被拒绝', reason: '目标服务器拒绝了连接，请确认服务已启动或检查代理端口设置', codeLabel: codeLabel || 'ERR_CONNECTION_REFUSED', showProxyBtn: true, showLanBtn: false };
  }
  if (c === -101 || c === -100 || c === -104) {
    return { title: '连接已中断', reason: '与服务器的连接被重置或意外关闭，部分海外或受限站点可能需要配置代理', codeLabel: codeLabel || 'ERR_CONNECTION_RESET', showProxyBtn: true, showLanBtn: false };
  }
  if (c === -111 || c === -130 || c === -131) {
    return { title: '代理连接失败', reason: '无法通过当前代理服务器连接，请检查代理软件是否正在运行或调整代理设置', codeLabel: codeLabel || 'ERR_PROXY_CONNECTION_FAILED', showProxyBtn: true, showLanBtn: false };
  }
  if (c <= -200 && c >= -218) {
    return { title: '安全证书异常', reason: '该网站的 SSL/TLS 安全证书验证失败，请检查系统时间或证书配置', codeLabel: codeLabel || 'ERR_CERT_INVALID', showProxyBtn: false, showLanBtn: false };
  }
  if (c === -310) {
    return { title: '重定向次数过多', reason: '该网站产生了过多重定向循环，建议清除站点 Cookie 或稍后重试', codeLabel: codeLabel || 'ERR_TOO_MANY_REDIRECTS', showProxyBtn: false, showLanBtn: false };
  }
  if (c === -324) {
    return { title: '服务器无响应数据', reason: '服务器未返回任何内容，请稍后重试或检查代理设置', codeLabel: codeLabel || 'ERR_EMPTY_RESPONSE', showProxyBtn: true, showLanBtn: false };
  }
  if (c === -21) {
    return { title: '网络已切换', reason: '检测到网络环境发生变化导致连接中断，请点击重新加载', codeLabel: codeLabel || 'ERR_NETWORK_CHANGED', showProxyBtn: false, showLanBtn: false };
  }
  if (c === -27 || c === -20) {
    return { title: '请求已被拦截', reason: '该页面的加载被安全策略或浏览器扩展拦截', codeLabel: codeLabel || 'ERR_BLOCKED_BY_RESPONSE', showProxyBtn: false, showLanBtn: false };
  }
  return {
    title: '无法打开此网页',
    reason: `无法连接到该网站${codeLabel ? `（${codeLabel}）` : ''}`,
    codeLabel,
    showProxyBtn: true,
    showLanBtn: false,
  };
}

function buildErrorPageHtml(opts = {}) {
  const failedUrl = String(opts.failedUrl || '');
  const dark = !!opts.dark;
  const info = describeLoadError(opts.code, opts.desc, {
    isLan: opts.isLan,
    platform: opts.platform,
    httpStatus: opts.httpStatus,
    httpStatusText: opts.httpStatusText,
  });
  const escH = s => String(s || '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const safeReloadHref = /^https?:\/\//i.test(failedUrl) ? escH(failedUrl) : 'about:blank';
  const extraBtns = [
    info.showLanBtn ? '<a class="sec" href="panvo-sys://open-local-network">前往系统设置</a>' : '',
    info.showProxyBtn ? '<a class="sec" href="panvo-sys://open-proxy-settings">网络与连接设置</a>' : '',
  ].filter(Boolean).join('');
  const codeBadge = info.codeLabel ? `<div class="code">${escH(info.codeLabel)}</div>` : '';
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>${escH(info.title)}</title><style>
    *{box-sizing:border-box;margin:0;font-family:-apple-system,"SF Pro Display","Segoe UI Variable","Segoe UI","PingFang SC","Microsoft YaHei UI","Microsoft YaHei",sans-serif}
    body{height:100vh;display:flex;align-items:center;justify-content:center;padding:24px;
      background:${dark ? '#16171b' : '#f5f6f9'};color:${dark ? '#f5f5f7' : '#1d1d1f'}}
    .box{max-width:420px;width:100%;text-align:center;padding:34px 28px;border-radius:26px;
      background:${dark ? 'rgba(38,40,48,.9)' : 'rgba(255,255,255,.92)'};
      border:1px solid ${dark ? 'rgba(255,255,255,.12)' : 'rgba(0,0,0,.08)'};
      box-shadow:0 20px 50px rgba(0,0,0,${dark ? '.42' : '.08'})}
    .ic{width:52px;height:52px;border-radius:16px;margin:0 auto 16px;display:flex;align-items:center;justify-content:center;
      background:${dark ? 'rgba(255,255,255,.08)' : 'rgba(0,0,0,.05)'}}
    h3{font-size:17px;font-weight:600;margin-bottom:8px}
    p{font-size:13px;opacity:.68;line-height:1.58;margin-bottom:8px;word-break:break-word}
    .u{font-size:11.5px;opacity:.45;margin-bottom:8px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
    .code{font-size:11px;opacity:.38;font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;margin-bottom:20px}
    .acts{display:flex;gap:10px;justify-content:center;flex-wrap:wrap;margin-top:16px}
    a{display:inline-flex;align-items:center;justify-content:center;padding:9px 22px;border-radius:999px;font-size:13.5px;font-weight:600;
      text-decoration:none;background:${dark ? '#f5f5f7' : '#1d1d1f'};color:${dark ? '#111' : '#fff'}}
    a.sec{background:${dark ? 'rgba(255,255,255,.12)' : 'rgba(0,0,0,.07)'};color:${dark ? '#f5f5f7' : '#1d1d1f'}}
    a:hover{opacity:.88}
  </style></head><body><div class="box">
    <div class="ic"><svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20h.01"/><path d="M8.5 16.429a5 5 0 0 1 7 0"/><path d="M5 12.859a10 10 0 0 1 5.17-2.69"/><path d="M19 12.859a10 10 0 0 0-2.007-1.523"/><path d="M2 8.82a15 15 0 0 1 4.177-2.643"/><path d="M22 8.82a15 15 0 0 0-11.288-3.764"/><path d="m2 2 20 20"/></svg></div>
    <h3>${escH(info.title)}</h3>
    <p>${escH(info.reason)}</p>
    <div class="u" title="${escH(failedUrl)}">${escH(failedUrl)}</div>
    ${codeBadge}
    <div class="acts"><a href="${safeReloadHref}">重新加载</a>${extraBtns}</div>
  </div></body></html>`;
}

function classifyWindowOpen(url, disposition, features, opts = {}) {
  const raw = String(url || '').trim();
  if (raw && /^javascript:/i.test(raw)) return { mode: 'deny', background: false };
  const disp = String(disposition || '').trim().toLowerCase();
  const background = disp === 'background-tab';
  const hasFeatures = !!(features && /(?:width|height|popup|left|top)\s*=/i.test(String(features)));
  const isAuth = typeof opts.isAuthUrl === 'function' ? !!opts.isAuthUrl(raw) : false;
  const isCrossAuthOrPay = typeof opts.isCrossSiteAuthOrPay === 'function' ? !!opts.isCrossSiteAuthOrPay(raw) : false;
  if (opts.aiManaged) {
    if (isAuth || isCrossAuthOrPay || (hasFeatures && (!raw || raw === 'about:blank'))) {
      return { mode: 'popup', background: false, hasFeatures, initialBlank: !raw || raw === 'about:blank' };
    }
    return { mode: 'ai-inplace', background: false };
  }
  if (hasFeatures) return { mode: 'popup', background: false, hasFeatures: true, initialBlank: false };
  if (!raw || raw === 'about:blank') return { mode: 'popup', background: false, hasFeatures: false, initialBlank: true };
  if (!background && (isAuth || isCrossAuthOrPay)) return { mode: 'popup', background: false, hasFeatures: false, initialBlank: false };
  return { mode: 'tab', background };
}

function resolveWinWindowIcon(electronNativeImage = nativeImage) {
  // On Windows, nativeImage.createFromPath decodes PNG reliably (unlike .ico which can return empty),
  // and Win32 CreateHICONFromSkBitmap / Taskbar rejects oversized (>256px) bitmaps with a blank page icon.
  const pngCandidates = [
    path.join(SRC_DIR, 'app-icon-win.png'),
    path.join(SRC_DIR, 'app-icon-light.png'),
  ];
  for (const p of pngCandidates) {
    try {
      if (!fs.existsSync(p)) continue;
      let img = electronNativeImage.createFromPath(p);
      if (!img || (img.isEmpty && img.isEmpty())) continue;
      const sz = typeof img.getSize === 'function' ? img.getSize() : null;
      if ((!sz || sz.width > 256 || sz.height > 256) && typeof img.resize === 'function') {
        img = img.resize({ width: 256, height: 256, quality: 'best' });
      }
      return img;
    } catch {}
  }
  const icoPath = path.join(SRC_DIR, '..', 'build', 'icon.ico');
  if (fs.existsSync(icoPath)) return icoPath;
  return undefined;
}

function initWindows(ctx) {
  const winsByWcId = new Map();
  initWinFit(ctx);
  initMuseDrawer(ctx);
  const { isMobileActive, calcAiPipZoom, applyInstantFit, applyAutoFit, applySiteExtensions, applyReaderMode, resolveAutoBrowseMode, syncAutoBrowseMode } = ctx;
  const { closeExtPopupView, dismissExtPopupView, openExtPopupView, findMuseExtension, ensureCmdChannelView, teardownCmdChannelView, recreateCmdChannelView, isMuseGatewayLocked, prewarmMuseDrawer, toggleExtDrawer, openMuseDrawer, getMuseExtensionAuthStatus, triggerMuseAuthSync, isMuseDrawerSignedIn, isMuseWebWindowSignedIn, stopMuseShellLoginPoll, getMuseDrawerWidth, getMuseDrawerBounds, setMuseOrbActivity, syncMuseLanguage, applyMuseUiConfig, sendContextToMuse } = ctx;
  let htmlFsEnteredAt = 0;
  let htmlFsWatchTimer = null;
  let htmlFsWatchChecking = false;
  const _overlayIdleTimers = new Map();
  function cancelOverlayRecycle(key) {
    const tm = _overlayIdleTimers.get(key);
    if (tm) { clearTimeout(tm); _overlayIdleTimers.delete(key); }
  }
  function disposeOverlayView(key, resetFlags) {
    cancelOverlayRecycle(key);
    const v = ctx[key];
    ctx[key] = null;
    if (resetFlags) resetFlags();
    if (!v) return;
    try { ctx.win?.contentView?.removeChildView?.(v); } catch {}
    try {
      if (v.webContents && !v.webContents.isDestroyed()) v.webContents.close?.();
    } catch (err) {
      logger.warn('pop', 'resizePopToContent failed', { error: String(err?.message || err).slice(0, 160) });
    }
  }
  function scheduleOverlayRecycle(key, delayMs, isStillHidden, resetFlags) {
    if (process.platform !== 'win32') return;
    cancelOverlayRecycle(key);
    if (!ctx[key]) return;
    const tm = setTimeout(() => {
      _overlayIdleTimers.delete(key);
      if (isStillHidden && !isStillHidden()) return;
      disposeOverlayView(key, resetFlags);
    }, delayMs);
    tm.unref?.();
    _overlayIdleTimers.set(key, tm);
  }
  ctx.cancelOverlayRecycle = cancelOverlayRecycle;
  ctx.scheduleOverlayRecycle = scheduleOverlayRecycle;
  initHudOverlay(ctx);
  initAiHudPill(ctx);
  const { ensureHudView, hideLinkPreview, updateLinkPreview, syncHudTheme, disposeHudOverlay } = ctx;
  const warnErr = (scope, action) => (err) => {
    logger.warn(scope, action, { error: String(err?.message || err || '').slice(0, 160) });
  };
  function cancelBgThrottle(t) {
    if (t && t._bgThrottleTimer) {
      clearTimeout(t._bgThrottleTimer);
      t._bgThrottleTimer = null;
    }
  }
  function scheduleBgThrottle(t, delayMs = 3000) {
    if (!t || t._closed || t.aiManaged || t.visible) return;
    cancelBgThrottle(t);
    const wait = Math.max(0, Number(delayMs) || 0);
    t._bgThrottleTimer = setTimeout(() => {
      t._bgThrottleTimer = null;
      if (!t || t._closed || t.visible || t.aiManaged || t.sleeping) return;
      if (isTabAudioProtected(t, Date.now(), AUDIO_THROTTLE_GRACE_MS)) return;
      const wc = t.view?.webContents;
      if (wc && !wc.isDestroyed()) {
        try { wc.setBackgroundThrottling(true); } catch {}
      }
    }, wait);
    t._bgThrottleTimer?.unref?.();
  }
  let htmlFsPollTimer = null;
  let htmlFsFocusTimers = [];
  function clearHtmlFsTimers() {
    if (htmlFsPollTimer) { clearInterval(htmlFsPollTimer); htmlFsPollTimer = null; }
    if (htmlFsWatchTimer) { clearInterval(htmlFsWatchTimer); htmlFsWatchTimer = null; }
    if (htmlFsFocusTimers.length) {
      htmlFsFocusTimers.forEach(t => clearTimeout(t));
      htmlFsFocusTimers = [];
    }
    htmlFsWatchChecking = false;
  }
  function focusHtmlFsView(id) {
    if (!id || ctx.htmlFsId !== id || !ctx.win || ctx.win.isDestroyed()) return;
    const item = ctx.wins.get(id);
    const targetWc = item?.view?.webContents;
    if (!targetWc || targetWc.isDestroyed()) return;
    try { if (!ctx.win.isFocused()) ctx.win.focus(); } catch {}
    try { targetWc.focus(); } catch {}
  }
  function checkHtmlFsAlive(id, forceExitIfStillFs = false) {
    if (!id || ctx.htmlFsId !== id) return;
    if (!forceExitIfStillFs && htmlFsWatchChecking) return;
    const t = ctx.wins.get(id);
    const wc = t?.view?.webContents;
    if (!t || !wc || wc.isDestroyed()) { exitHtmlFullscreen(id, { reason: 'missing-view' }); return; }
    if (forceExitIfStillFs) {
      exitHtmlFullscreen(id, { exitDom: true, reason: 'force-exit' });
      return;
    }
    htmlFsWatchChecking = true;
    wc.executeJavaScript('Boolean(document.fullscreenElement || document.webkitFullscreenElement)')
      .then(inDomFs => {
        htmlFsWatchChecking = false;
        if (ctx.htmlFsId !== id) return;
        if (!inDomFs && Date.now() - htmlFsEnteredAt > 600) {
          exitHtmlFullscreen(id, { reason: 'dom-fs-ended' });
        }
      })
      .catch(() => { htmlFsWatchChecking = false; });
  }
  function startHtmlFsWatch(id) {
    if (htmlFsWatchTimer) { clearInterval(htmlFsWatchTimer); htmlFsWatchTimer = null; }
    htmlFsWatchTimer = setInterval(() => {
      if (ctx.htmlFsId !== id) { clearHtmlFsTimers(); return; }
      checkHtmlFsAlive(id, false);
    }, 300);
  }
  function exitHtmlFullscreen(id, opts = {}) {
    const targetId = id || ctx.htmlFsId;
    if (!targetId) return;
    const wasActive = ctx.htmlFsId === targetId;
    if (!wasActive && opts.reason === 'leave-html-full-screen') {
      ctx.sendMain('html-fullscreen', { id: targetId, full: false, leavingWinFs: false });
      ctx.sendMain('relayout');
      return;
    }
    if (wasActive || !id) {
      ctx.htmlFsId = null;
      clearHtmlFsTimers();
      try { ctx.macDragGuard?.setHtmlFsAutoResize?.(false); } catch {}
    }
    ctx.lastWinOrderKey = '';
    ctx.viewsHidden = false;
    const leavingWinFs = !opts.fromLeaveWinFs && ctx.win && !ctx.win.isDestroyed() && ctx.win.isFullScreen() && !ctx.winWasFullScreenBeforeHtmlFs;
    ctx.winWasFullScreenBeforeHtmlFs = false;
    const t = ctx.wins.get(targetId);
    const rawPre = (t && t._preFsBounds && t._preFsBounds.width >= 100 && t._preFsBounds.height >= 80)
      ? { ...t._preFsBounds }
      : null;
    const preBounds = (leavingWinFs && t?._lastWindowedBounds && t._lastWindowedBounds.width >= 100 && t._lastWindowedBounds.height >= 80)
      ? { ...t._lastWindowedBounds }
      : rawPre;
    if (t && t.view && !t.view.webContents.isDestroyed()) {
      t._htmlFsExitNoReloadUntil = Date.now() + 1800;
      if (preBounds) {
        t.preAdaptedW = preBounds.width;
        t.preAdaptedAt = Date.now();
      }
      // Step 1: Switch exiting video into temporary in-page web-fullscreen so it covers surrounding page reflow/loading,
      // then automatically release back to the embedded player box once settled.
      ctx.holdWebFsInView?.(t, leavingWinFs ? 480 : 340);
      if (t._preFsZoom && Number.isFinite(t._preFsZoom) && Math.abs((t.view.webContents.getZoomFactor() || 1) - t._preFsZoom) >= 0.01) {
        try { t.view.webContents.setZoomFactor(t._preFsZoom); } catch {}
      }
      t._preFsZoom = null;
      try { t.view.setBorderRadius(12); t._borderRadius = 12; } catch {}
      if (preBounds) {
        try { t.view.setBounds(preBounds); } catch {}
      }
      t._preFsBounds = null;
      t.bounds = preBounds ? { ...preBounds } : null;
      if (opts.exitDom) ctx.exitHtmlFsInView(t);
    }
    try {
      ctx.win?.setBackgroundColor?.(nativeTheme.shouldUseDarkColors ? '#111216' : '#e8ecf2');
    } catch {}
    syncMacTrafficLights();
    ctx.sendMain('html-fullscreen', { id: targetId, full: false, leavingWinFs: !!leavingWinFs });
    if (leavingWinFs) {
      ctx.win.setFullScreen(false);
      // Defer relayout until OS fullscreen-exit settles so background windows/Dock don't flicker mid-transition.
      setTimeout(() => ctx.sendMain('relayout'), 380);
    } else {
      ctx.sendMain('relayout');
      setTimeout(() => ctx.sendMain('relayout'), 260);
    }
  }


  function createWin(url, siteKeyHint, reuseId, forceIncognito, profileId, opts) {
    const id = reuseId || ctx.nextId++;
    const initialKey = siteKeyHint || ctx.siteKeyOf(url);
    const isAi = !!opts?.aiManaged;
    const pref = isAi ? ctx.getAiDefaultSitePref() : ctx.getSitePref(initialKey);
    const isIncog = !isAi && (!!forceIncognito || !!pref.incognito || pref.browseMode === 'incognito');
    const profId = (!isIncog && profileId && profileId !== 'default') ? String(profileId).replace(/[^a-zA-Z0-9_-]/g, '') : '';
    const profObj = profId ? (ctx.store?.profiles || []).find(p => p && p.id === profId) : null;
    const profPart = profObj?.partition || (profId ? ('persist:cayo_prof_' + profId) : '');
    // Keep legacy persist:cayo_prof_* and AI_PARTITION (persist:cayo_ai_agent) names unchanged for backward compatibility (avoiding session/cookie loss)
    const part = isAi ? (opts?.partition || profPart || AI_PARTITION) : (isIncog ? ('incognito-' + id + '-' + Date.now()) : (profPart || ctx.PARTITION));
    const isExtUrl = String(url || '').startsWith('chrome-extension://');
    const winPreload = isExtUrl ? undefined : path.join(SRC_DIR, 'web-preload.js');
    const initDefaultFontSize = resolveDefaultFontSize(ctx.store?.settings);
    const view = new WebContentsView({ webPreferences: { partition: part, contextIsolation: true, nodeIntegration: false, sandbox: true, zoomMode: 'isolated', defaultFontSize: initDefaultFontSize, ...(winPreload ? { preload: winPreload } : {}) } });
    ctx.installSessionHandlers(view.webContents.session);
    ctx.installLanCertTrust(view.webContents.session);
    ctx.installNetAdBlock(view.webContents.session);
    if (part !== ctx.PARTITION) ctx.applyProxyToSession(view.webContents.session);
    const wc = view.webContents;
    wc._panvoInitDefaultFontSize = initDefaultFontSize;
    try { if (typeof wc.setZoomMode === 'function') wc.setZoomMode('isolated'); } catch {}
    const initZoom = isAi ? 1 : (pref.zoom || 1);
    const initHiddenGateway = !!opts?.hiddenGateway || isLocalCmdUrl(url) || isLocalCmdLoopbackUrl(url);
    const savedThemeColor = (!isAi && !isIncog && initialKey) ? normalizeHexColor(pref[themeColorPrefKey()]) : '';
    const t = {
      id, view, wcId: wc.id, url: String(url || ''), title: isAi ? 'AI 协同窗口' : '新窗口', favicon: '', loading: false, canBack: false, canFwd: false,
      themeColor: savedThemeColor, _metaThemeColor: '', _sampledBgColor: '',
      zoom: initZoom, effectiveZoom: initZoom, autoFit: isAi ? true : (pref.autoFit !== false),
      aiNormalZoom: 1, aiAutoFit: true, pipContentW: 0,
      muted: isAi ? false : !!pref.muted, audible: false, lastAudibleAt: 0,
      incognito: isIncog, profileId: profId, aiManaged: isAi, lastActiveAt: Date.now(), sleeping: false, sleepingUrl: '', sleepingTitle: '', sleepingFavicon: '',
      siteKey: initialKey, visible: false, bounds: null, cssKeys: [], fitTimer: null,
      hiddenGateway: initHiddenGateway, _musePendingBlank: !!opts?.musePendingBlank, _museWantReveal: !!opts?.museWantReveal, _museWantAiWindow: !!opts?.museWantAiWindow,
    };
    ctx.wins.set(id, t);
    winsByWcId.set(wc.id, t);
    if (isAi && profId && profId === (ctx.getMuseProfileId?.() || 'muse')) {
      t._museHudState = { actionKey: 'open', detail: '' };
      t._museHudActiveUntil = Date.now() + 8000;
    }
    view.setBorderRadius(12); // 与渲染层内嵌网页卡片圆角（12px）严格同心对齐
    const initNativeBg = savedThemeColor || (nativeTheme.shouldUseDarkColors ? '#18191d' : '#ffffff');
    t._lastNativeBg = initNativeBg;
    try { view.setBackgroundColor(initNativeBg); } catch {}
    view.setVisible(false);
    preserveFocusAcrossOverlayOp(() => {
      try { ctx.win.contentView.addChildView(view, 0); } catch { ctx.win.contentView.addChildView(view); }
      ctx.lastWinOrderKey = '';
      raiseSystemOverlays();
    }, wc);
    if (opts?.initialBounds && opts.initialBounds.width >= 200 && opts.initialBounds.height >= 160) {
      const ib = {
        x: Math.round(opts.initialBounds.x || 0),
        y: Math.round(opts.initialBounds.y || 0),
        width: Math.round(opts.initialBounds.width),
        height: Math.round(opts.initialBounds.height),
      };
      try { view.setBounds(ib); t.bounds = ib; } catch {}
    }
    if (t.muted) wc.setAudioMuted(true);
    const autoTh = Math.min(720, Math.max(460, Number(ctx.store?.settings?.autoMobileWidth) || 560));
    if (!isAi && (pref.browseMode === 'mobile' || (pref.browseMode === 'auto' && (pref.width || 1160) <= autoTh))) {
      t.autoMode = 'mobile';
      wc.setUserAgent(ctx.MOBILE_UA, ctx.getAcceptLanguages());
    } else {
      t.autoMode = 'desktop';
      if (ctx.DESKTOP_UA) wc.setUserAgent(ctx.DESKTOP_UA, ctx.getAcceptLanguages());
    }
    if (ctx.store?.settings?.perfPreconnect !== false) ctx.preconnectForUrl(wc.session, url);
    try { wc.setBackgroundThrottling(false); } catch {}
    const sync = () => {
      const raw = wc.getURL();
      if (t.sleeping && (!raw || raw === 'about:blank')) {
        if (t.sleepingUrl) t.url = t.sleepingUrl;
        if (t.sleepingTitle) t.title = t.sleepingTitle;
        if (t.sleepingFavicon) t.favicon = t.sleepingFavicon;
        t.loading = false;
        ctx.sendState();
        return;
      }
      t.url = raw.startsWith('data:text/html') && t.failedUrl ? t.failedUrl : raw;
      if (!raw.startsWith('data:text/html')) t.failedUrl = '';
      t.title = wc.getTitle() || t.url || '新窗口';
      if (t.title.startsWith('data:text/html')) t.title = '无法打开此网页';
      t.canBack = wc.navigationHistory.canGoBack(); t.canFwd = wc.navigationHistory.canGoForward();
      if (wc.isCurrentlyAudible) {
        const liveAudible = !!wc.isCurrentlyAudible();
        t.audible = liveAudible;
        if (liveAudible) {
          const now = Date.now();
          t.lastAudibleAt = now;
          t.lastActiveAt = now;
        }
      }
      const k = ctx.siteKeyOf(t.url);
      if (k && (!t.siteKey || (t._allowCrossNavUntil && Date.now() < t._allowCrossNavUntil))) {
        t.siteKey = k;
        if (!t.aiManaged) {
          const p0 = ctx.getSitePref(k);
          if (p0.muted && !t.muted) { t.muted = true; wc.setAudioMuted(true); }
        }
      }
      if (!t.incognito && !t.aiManaged && t.siteKey && t.url && !t.url.startsWith('about:')) {
        const p = ctx.getSitePref(t.siteKey);
        if (p.rememberLastUrl) ctx.patchSitePref(t.siteKey, { lastUrl: t.url });
      }
      ctx.sendState();
    };
    wc.on('audio-state-changed', (e, audible) => {
      const now = Date.now();
      t.audible = !!audible;
      t.lastAudibleAt = now;
      t.lastActiveAt = now;
      if (t.audible) { try { wc.setBackgroundThrottling(false); } catch {} }
      ctx.sendState();
    });
    wc.on('did-start-loading', () => {
      if (t.sleeping) return;
      t.loading = true;
      try { wc.setBackgroundThrottling(false); } catch {}
      ctx.sendState();
    });
    const clearLoadWatch = () => {
      if (t._loadWatchTimer) { clearTimeout(t._loadWatchTimer); t._loadWatchTimer = null; }
    };
    const showLoadErrorPage = (failedUrl, errOpts = {}) => {
      if (!failedUrl || String(failedUrl).startsWith('data:')) return;
      clearLoadWatch();
      t.loading = false;
      t.failedUrl = failedUrl;
      ctx.sendState();
      const gen = t._navGen || 0;
      let isLan = false;
      try { isLan = ctx.isPrivateLanHost(new URL(failedUrl).hostname); } catch {}
      const html = buildErrorPageHtml({
        failedUrl,
        code: errOpts.code,
        desc: errOpts.desc,
        httpStatus: errOpts.httpStatus,
        httpStatusText: errOpts.httpStatusText,
        dark: nativeTheme.shouldUseDarkColors,
        isLan,
      });
      setImmediate(() => {
        if (t._closed || wc.isDestroyed() || (t._navGen || 0) !== gen) return;
        wc.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(html)).catch(warnErr('nav', 'errorPage loadURL failed'));
      });
    };
    // Raise listener ceiling on tab WebContents so concurrent executeJavaScript / waitForPageLoad
    // listeners on did-stop-loading do not trigger MaxListenersExceededWarning.
    if (typeof wc.setMaxListeners === 'function') {
      try { wc.setMaxListeners(30); } catch {}
    }
    wc.on('did-stop-loading', () => {
      clearLoadWatch();
      t.loading = false;
      if (!t.visible && !t.aiManaged && !isTabAudioProtected(t, Date.now(), AUDIO_THROTTLE_GRACE_MS)) {
        if (process.platform === 'win32') scheduleBgThrottle(t, 3000);
        else { try { wc.setBackgroundThrottling(true); } catch {} }
      } else if (t.aiManaged && t.aiInHost) {
        if (t.aiPip && t.aiLocation !== 'drawer') {
          try { ctx.mcpManager?.windowSurface?.schedulePipPreview?.(id, 180); } catch {}
        }
        const wakeCount = ctx.mcpManager?.windowSurface?.getWakeCount?.(id) || 0;
        if (wakeCount === 0 && !t.humanTakeover && !isTabAudioProtected(t, Date.now(), AUDIO_THROTTLE_GRACE_MS)) {
          try { wc.setBackgroundThrottling(true); } catch {}
        }
      }
      sync();
    });
    wc.on('dom-ready', () => {
      if (!t._navDomReadyAt) t._navDomReadyAt = Date.now();
      if (t.aiManaged) {
        syncMuseHudOnLoad(ctx, t);
        syncAiPipWheelGuard(t);
      }
      samplePageBgColor(t);
    });
    wc.on('did-frame-finish-load', () => {
      if (t.aiManaged) syncAiPipWheelGuard(t);
    });
    const applyPageTint = (tab, forceClear = false) => {
      if (!tab || tab._closed || tab.sleeping) return;
      const rawUrl = String(tab.url || '');
      const skip = !rawUrl || /^(?:about|data|chrome-extension|javascript):/i.test(rawUrl);
      const candidate = skip ? '' : (tab._sampledBgColor || tab._metaThemeColor || '');
      if (!skip && !candidate && !forceClear && tab.themeColor) return;
      const next = candidate;
      if (next === (tab.themeColor || '')) return;
      tab.themeColor = next;
      if (next && !tab.incognito && !tab.aiManaged && tab.siteKey) {
        const pk = themeColorPrefKey();
        const curPref = ctx.getSitePref(tab.siteKey);
        if (curPref?.[pk] !== next) ctx.patchSitePref(tab.siteKey, { [pk]: next });
      }
      const bg = next || (nativeTheme.shouldUseDarkColors ? '#18191d' : '#ffffff');
      if (tab._lastNativeBg !== bg) {
        tab._lastNativeBg = bg;
        try {
          if (tab.view && !tab.view.webContents.isDestroyed()) tab.view.setBackgroundColor(bg);
        } catch {}
      }
      ctx.sendState();
    };
    const samplePageBgColor = (tab) => {
      if (!tab || tab._closed || tab.sleeping || !tab.view || wc.isDestroyed()) return;
      const curUrl = (() => { try { return wc.getURL() || ''; } catch { return ''; } })();
      if (!curUrl || /^(?:about|data|chrome-extension|javascript):/i.test(curUrl)) {
        tab._sampledBgColor = '';
        tab._metaThemeColor = '';
        applyPageTint(tab);
        return;
      }
      const gen = tab._navGen || 0;
      wc.executeJavaScript(`(() => {
        const parse = (el) => {
          if (!el) return '';
          const c = getComputedStyle(el).backgroundColor || '';
          if (!c || c === 'transparent' || c === 'rgba(0, 0, 0, 0)') return '';
          return c;
        };
        const bg = parse(document.body) || parse(document.documentElement);
        if (bg) return { bg, meta: '' };
        const m = document.querySelector('meta[name="theme-color"]');
        return { bg: '', meta: m ? (m.getAttribute('content') || '') : '' };
      })()`, true).then((res) => {
        if (tab._closed || tab.sleeping || wc.isDestroyed() || (tab._navGen || 0) !== gen || !res) return;
        const nextSampled = normalizeHexColor(res.bg);
        if (nextSampled) {
          tab._sampledBgColor = nextSampled;
        } else if (res.meta) {
          const nextMeta = normalizeHexColor(res.meta);
          if (nextMeta && !tab._metaThemeColor) tab._metaThemeColor = nextMeta;
        }
        applyPageTint(tab);
      }).catch(() => {});
    };
    t._samplePageBgColor = () => samplePageBgColor(t);
    wc.on('did-change-theme-color', (_e, color) => {
      if (t._closed || t.sleeping) return;
      t._metaThemeColor = normalizeHexColor(color);
      applyPageTint(t);
    });
    wc.on('did-finish-load', () => {
      clearLoadWatch();
      if (t.loading) {
        t.loading = false;
        ctx.sendState();
      }
      if (!t.aiManaged && t._navStartedAt) {
        const finishMs = Date.now() - t._navStartedAt;
        if (finishMs >= 2500) {
          const domReadyMs = t._navDomReadyAt ? Math.max(0, t._navDomReadyAt - t._navStartedAt) : 0;
          const loadUrl = (() => { try { return wc.getURL() || ''; } catch { return ''; } })();
          try { logger.info('perf', 'slow-load', { url: loadUrl.slice(0, 120), domReadyMs, finishMs, httpStatus: t._lastHttpStatus || 0 }); } catch {}
        }
        t._navStartedAt = 0;
      }
      applySiteExtensions(t);
      syncMuseHudOnLoad(ctx, t);
      syncAiPipWheelGuard(t);
      if (t.aiManaged && t.aiInHost && t.aiPip && t.aiLocation !== 'drawer') {
        try { ctx.mcpManager?.windowSurface?.schedulePipPreview?.(id, 120); } catch {}
      }
      samplePageBgColor(t);
      clearTimeout(t._bgSampleTimer);
      t._bgSampleTimer = setTimeout(() => samplePageBgColor(t), 350);
      if (!t.aiManaged && !t.incognito && ctx.isMuseHostUrl?.(wc.getURL())) {
        try { ctx.onMuseWebTabLoaded?.(wc); } catch {}
      }
      if (ctx.getWinSitePref(t).browseMode === 'reader') applyReaderMode(t, true);
      clearTimeout(t.fitTimer);
      t.fitTimer = setTimeout(() => applyAutoFit(t), 200);
      clearTimeout(t.fitTimer2);
      t.fitTimer2 = setTimeout(() => applyAutoFit(t), 1100);
      if (!t.aiManaged && t._lastHttpStatus >= 400) {
        const curUrl = wc.getURL() || '';
        const status = t._lastHttpStatus;
        const statusText = t._lastHttpStatusText || '';
        const gen = t._navGen || 0;
        clearTimeout(t._httpErrTimer);
        if (/^https?:/i.test(curUrl)) {
          t._httpErrTimer = setTimeout(() => {
            if (t._closed || wc.isDestroyed() || (t._navGen || 0) !== gen) return;
            wc.executeJavaScript(`(() => {
              const textLen = (document.body?.innerText || '').trim().length;
              const imgs = document.querySelectorAll('img,canvas,video,svg').length;
              const frames = document.querySelectorAll('iframe,webview').length;
              const inputs = document.querySelectorAll('input:not([type="hidden"]),textarea,select,button,a[href]').length;
              const hasSpaRoot = !!document.querySelector('#app,#root,#__next,#__nuxt,[data-reactroot]') && document.querySelectorAll('script[src],script[type="module"]').length > 0;
              return { textLen, imgs, frames, inputs, hasSpaRoot };
            })()`).then(info => {
              if (t._closed || wc.isDestroyed() || (t._navGen || 0) !== gen) return;
              if (info && !info.hasSpaRoot && info.textLen === 0 && info.imgs === 0 && info.frames === 0 && info.inputs === 0) {
                showLoadErrorPage(curUrl, { httpStatus: status, httpStatusText: statusText });
              }
            }).catch(() => {});
          }, 900);
        }
      }
    });
    wc.on('did-navigate', (e, u, httpResponseCode, httpStatusText) => {
      clearLoadWatch();
      if (ctx.linkPreviewOwnerId === id) hideLinkPreview(true, id);
      t._navCommitted = true;
      t._lastHttpStatus = Number(httpResponseCode) || 0;
      t._lastHttpStatusText = String(httpStatusText || '');
      t._metaThemeColor = '';
      t._sampledBgColor = '';
      const isSpecialNav = !u || /^(?:about|data|chrome-extension|javascript):/i.test(String(u));
      const navSiteKey = isSpecialNav ? '' : ctx.siteKeyOf(u);
      if (isSpecialNav || (navSiteKey && t.siteKey && navSiteKey !== t.siteKey)) {
        applyPageTint(t, true);
      }
      t.naturalContentW = 0; t.pipContentW = 0; t._lastFitW = 0; t._fitResetCount = 0; t.isMobileViewport = false;
      if (isLocalCmdUrl(u) || isLocalCmdLoopbackUrl(u)) {
        markTabHiddenGateway(id);
      } else if (t._musePendingBlank && u && u !== 'about:blank' && !String(u).startsWith('javascript:')) {
        t._musePendingBlank = false;
        if (t._museWantAiWindow && !t.hiddenGateway) {
          t._museWantAiWindow = false;
          t._museWantReveal = false;
          ctx.promoteMuseAiWindow?.(id, u);
        } else if (t._museWantReveal && !t.hiddenGateway) {
          t._museWantReveal = false;
          setTimeout(() => { ctx.closeUnpinnedExtPopup?.(); }, 40);
          ctx.revealExtTab?.(wc, true);
        }
      }
      sync();
      if (t.aiManaged) {
        syncMuseHudOnLoad(ctx, t);
        syncAiPipWheelGuard(t);
      }
      if (!t.incognito && !t.hiddenGateway && !(t.sleeping && (!u || u === 'about:blank'))) ctx.addHistory(u, wc.getTitle(), { aiManaged: !!t.aiManaged, aiClientName: t.aiOwnerClientName || '', profileId: t.profileId || '' });
    });
    wc.on('update-target-url', (_e, targetUrl) => {
      updateLinkPreview(id, targetUrl);
    });
    wc.on('did-navigate-in-page', () => {
      sync();
      if (t.aiManaged && t.aiInHost && t.aiPip && t.aiLocation !== 'drawer') {
        try { ctx.mcpManager?.windowSurface?.schedulePipPreview?.(id, 220); } catch {}
      }
      clearTimeout(t._bgSampleTimer2);
      t._bgSampleTimer2 = setTimeout(() => samplePageBgColor(t), 220);
      if (!t.naturalContentW || !t.bounds || t._lastFitW !== t.bounds.width) {
        clearTimeout(t.fitTimer);
        t.fitTimer = setTimeout(() => applyAutoFit(t), 300);
      }
    });
    if (!t.aiManaged) ctx.attachBadgeHooks(wc, t, () => t.siteKey, () => ctx.focusedId === id && ctx.win && !ctx.win.isDestroyed() && ctx.win.isFocused());
    wc.on('page-title-updated', (e, title) => {
      if (t.sleeping && (!title || title === 'about:blank')) return;
      t.title = title;
      if (t.aiManaged && t.aiInHost && t.aiPip && t.aiLocation !== 'drawer') {
        try { ctx.mcpManager?.windowSurface?.schedulePipPreview?.(id, 300); } catch {}
      }
      if (!t.incognito) {
        if (!t.aiManaged) {
          const parsed = ctx.parseUnreadFromTitle(title);
          t.badgeCount = parsed.count;
          t.badgeDot = parsed.dot;
          ctx.recomputeSiteBadge(t.siteKey);
        }
        const h = ctx.store.history.find(x => x.url === wc.getURL()); if (h && title) { h.title = title; ctx.saveStoreSoon(); }
      }
      ctx.sendState();
    });
    wc.on('page-favicon-updated', (e, f) => {
      if (t.sleeping) return;
      const score = u => { const m = String(u).match(/(\d{2,4})x\1|sz=(\d+)|size=(\d+)/); return m ? +(m[1]||m[2]||m[3]) : (/apple-touch/.test(u) ? 180 : /\.svg/.test(u) ? 512 : 32); };
      const sorted = [...(f||[])].sort((a,b)=>score(b)-score(a));
      t.favicon = sorted[0] || ''; ctx.sendState();
      if (sorted.length) ctx.cachePageFavicon(wc.getURL(), sorted).catch(() => {});
    });
    wc.on('did-fail-load', async (e, code, desc, failedUrl, isMainFrame) => {
      if (!isMainFrame || code === -3 || !failedUrl || failedUrl.startsWith('data:')) return;
      clearLoadWatch();
      const fallbackHttp = !t.aiManaged ? ctx.consumeHttpsFirstFallback?.(failedUrl) : '';
      if (fallbackHttp) {
        wc.loadURL(fallbackHttp).catch(() => {});
        return;
      }
      if (code === -107 && /^https:\/\//i.test(failedUrl) && !t._httpFallbackTried && ctx.store?.settings?.lanHttpFallback === true) {
        try {
          if (ctx.isPrivateLanHost(new URL(failedUrl).hostname)) {
            t._httpFallbackTried = true;
            setTimeout(() => { t._httpFallbackTried = false; }, 10000);
            wc.loadURL(failedUrl.replace(/^https:\/\//i, 'http://')).catch(() => {});
            return;
          }
        } catch {}
      }
      if (code === -310 && !t._redirectHealed) {
        t._redirectHealed = true;
        setTimeout(() => { t._redirectHealed = false; }, 10000);
        try {
          const u = new URL(failedUrl);
          const dom = rootDomainOf(failedUrl) || u.hostname;
          const ses = wc.session;
          const cks = await ses.cookies.get({ domain: dom }).catch(() => []);
          for (const c of cks) {
            const proto = c.secure ? 'https://' : 'http://';
            const host = (c.domain || dom).replace(/^\./, '');
            await ses.cookies.remove(proto + host + (c.path || '/'), c.name).catch(() => {});
          }
          const fallbackHost = ctx.REDIRECT_LOOP_HOST_FALLBACKS[u.hostname];
          let retryUrl = fallbackHost ? failedUrl.replace('://' + u.hostname, '://' + fallbackHost) : failedUrl;
          if (fallbackHost && u.pathname === '/' && u.searchParams.has('q')) {
            const nu = new URL(retryUrl);
            nu.pathname = '/search';
            retryUrl = nu.href;
          }
          wc.loadURL(retryUrl).catch(() => {});
          return;
        } catch {}
      }
      showLoadErrorPage(failedUrl, { code, desc });
    });
    const isMetaMuseSsoHost = (u) => {
      try {
        const h = new URL(u).hostname.toLowerCase();
        return /(?:^|\.)(?:muse\.ai|museai\.com|ecto1\.ai|meta\.com|facebook\.com|instagram\.com)$/i.test(h);
      } catch { return false; }
    };
    let lastCrossNavKey = '', lastCrossNavAt = 0;
    const handleCrossSiteNav = (e, navUrl, isMainFrame = true, isRedirect = false) => {
      if (isRedirect && isMetaMuseSsoHost(t.url || ('https://' + (t.siteKey || ''))) && isMetaMuseSsoHost(navUrl)) return false;
      if (isLocalCmdUrl(navUrl) || isLocalCmdLoopbackUrl(navUrl)) return false;
      if (t.aiManaged) return false;
      if (!isMainFrame || !navUrl || !/^https?:/i.test(navUrl)) return false;
      if (t._allowCrossNavUntil && Date.now() < t._allowCrossNavUntil) return false;
      const liveUrl = (() => { try { return wc.getURL() || ''; } catch { return ''; } })();
      if (!t.siteKey || t.url === 'about:blank' || String(t.url || '').startsWith('data:') || liveUrl.startsWith('data:') || (t.failedUrl && navUrl === t.failedUrl)) return false;
      const curRoot = rootDomainOf(t.url || ('https://' + t.siteKey));
      const nextRoot = rootDomainOf(navUrl);
      if (curRoot && nextRoot && curRoot === nextRoot) return false;
      const targetKey = ctx.siteKeyOf(navUrl);
      if (targetKey && targetKey !== t.siteKey && !isCrossSiteAuthOrPay(navUrl)) {
        e.preventDefault();
        const now = Date.now();
        if (lastCrossNavKey === targetKey && now - lastCrossNavAt < 800) return true;
        lastCrossNavKey = targetKey;
        lastCrossNavAt = now;
        const histLen = wc.navigationHistory?.length?.() ?? 0;
        const canCloseTempTab = !t.url || histLen <= 1;
        if (ctx.win && !ctx.win.isDestroyed()) {
          ctx.win.webContents.send('open-window', {
            url: navUrl,
            fromId: id,
            closeFromId: canCloseTempTab ? id : undefined,
          });
        }
        return true;
      }
      return false;
    };
    const handleMuseHudAction = (hudAct, hudNonce, meta = null) => {
      if (!t._museHudNonce || !hudNonce || hudNonce !== t._museHudNonce) return;
      if (hudAct === 'takeover') {
        if (t.humanTakeover) {
          Promise.resolve(forceReleaseCdpInputIgnore(wc)).finally(() => {
            try { if (wc && !wc.isDestroyed() && wc.debugger?.isAttached?.()) wc.debugger.detach(); } catch {}
          });
          showMuseTakeoverHud(ctx, t);
          return;
        }
        t.humanTakeover = true;
        syncAiPipWheelGuard(t);
        Promise.resolve(forceReleaseCdpInputIgnore(wc)).finally(() => {
          try { if (wc && !wc.isDestroyed() && wc.debugger?.isAttached?.()) wc.debugger.detach(); } catch {}
        });
        if (t.aiManaged && t.aiPip) {
          try { ctx.mcpManager?.setAiWindowMode?.(id, 'normal', true); } catch {}
        }
        try { t.view?.setBorderRadius?.(12); } catch {}
        showMuseTakeoverHud(ctx, t);
        ctx.focusedId = id;
        if (ctx.win && !ctx.win.isDestroyed()) {
          ctx.win.webContents.send('win-focused', id);
          ctx.win.webContents.send('mcp-event', { type: 'ai-window-mode', winId: id, mode: 'normal' });
          ctx.win.webContents.send('mcp-event', { type: 'ai-takeover-state', winId: id, active: true });
        }
        return;
      }
      if (hudAct === 'resume') {
        t.humanTakeover = false;
        t.aiReturnLocation = null;
        const userNote = String(meta?.note || '').trim().slice(0, 1000);
        let res = null;
        try {
          res = ctx.mcpManager?.resolveTakeoverByWinId?.(
            id,
            userNote || 'User completed manual action.',
            'completed',
            { keepExpanded: true }
          );
        } catch {}
        try { ctx.aiAlertOverlay?.dismissForWin?.(id); } catch {}
        // Notify Panvo AI whenever manual takeover finishes (with or without a note) so it knows
        // the user handed control back and can resume handling the window.
        if (!res?.ok && (!t.aiOwnerClientId || t.aiOwnerClientId === 'panvo_agent')) {
          try {
            ctx.panvoAgent?.notifyManualTakeoverCompleted?.({
              winId: id,
              title: t.title || '',
              url: t.url || '',
              note: userNote,
            });
          } catch {}
        }
        if (ctx.win && !ctx.win.isDestroyed()) {
          if (!res?.ok) {
            ctx.win.webContents.send('mcp-event', { type: 'takeover-resolved', id: '', winId: id, status: 'completed' });
          }
          ctx.win.webContents.send('mcp-event', { type: 'ai-takeover-state', winId: id, active: false });
        }
        // Keep expanded AI window in place after handback (do not auto-minimize to PiP/drawer)
        if (t.aiManaged && !t.aiPip && t.aiLocation !== 'drawer') {
          showMuseHud(ctx, t, { actionKey: 'default', watchOnly: true, holdMs: 0 });
        } else {
          hideMuseHud(ctx, t);
        }
        syncAiPipWheelGuard(t);
        try { t.view?.setBorderRadius?.(t.aiPip ? 11 : 12); } catch {}
      }
    };
    t._triggerHudAction = (act, meta = null) => {
      if (!t._museHudNonce) t._museHudNonce = crypto.randomBytes(16).toString('hex');
      handleMuseHudAction(String(act || ''), t._museHudNonce, meta);
      return { ok: true };
    };

    wc.on('console-message', (ev, _level, legacyMsg) => {
      const text = (ev && typeof ev === 'object' && typeof ev.message === 'string') ? ev.message : String(legacyMsg || '');
      if (!text.startsWith('__PANVO_HUD_ACT__:')) return;
      const parts = text.slice('__PANVO_HUD_ACT__:'.length).split(':');
      if (parts.length >= 2) handleMuseHudAction(parts[0], parts[1]);
    });
    wc.on('will-navigate', (e, navUrl) => {
      if (isLocalCmdUrl(navUrl) || isLocalCmdLoopbackUrl(navUrl)) {
        markTabHiddenGateway(id);
        return;
      }
      if (navUrl === 'panvo-sys://open-local-network') {
        e.preventDefault();
        if (process.platform === 'win32') {
          shell.openExternal('windowsdefender://network/').catch(() => shell.openExternal('ms-settings:network').catch(() => {}));
        } else {
          shell.openExternal('x-apple.systempreferences:com.apple.preference.security?Privacy_LocalNetwork').catch(() => {});
        }
        return;
      }
      if (navUrl === 'panvo-sys://open-proxy-settings') {
        e.preventDefault();
        ctx.sendMain('menu-action', 'settings-network');
        return;
      }
      if (!t.aiManaged && /^http:\/\//i.test(String(navUrl || ''))) {
        const upgraded = ctx.maybeUpgradeHttpsFirst?.(navUrl);
        if (upgraded && upgraded !== navUrl) {
          e.preventDefault();
          wc.loadURL(upgraded).catch(() => {});
          return;
        }
      }
      handleCrossSiteNav(e, navUrl, true);
    });
    wc.on('will-redirect', (e, navUrl, isInPlace, isMainFrame) => {
      if (isMainFrame !== false && (isLocalCmdUrl(navUrl) || isLocalCmdLoopbackUrl(navUrl))) {
        markTabHiddenGateway(id);
        return;
      }
      handleCrossSiteNav(e, navUrl, isMainFrame !== false, true);
    });
    wc.on('found-in-page', (e, res) => {
      if (ctx.findView && ctx.findTargetId === id && res) {
        const txt = res.matches ? `${res.activeMatchOrdinal} / ${res.matches}` : '0 / 0';
        ctx.findView.webContents.executeJavaScript(`(() => { const c = document.getElementById('cnt'); if (c) c.textContent = ${JSON.stringify(txt)}; })()`).catch(() => {});
      }
    });
    wc.on('enter-html-full-screen', () => {
      clearHtmlFsTimers();
      clearTimeout(t.fitTimer); t.fitTimer = null;
      clearTimeout(t.fitTimer2); t.fitTimer2 = null;
      clearTimeout(t.autoModeTimer); t.autoModeTimer = null;
      if (ctx.htmlFsId !== id) ctx.winWasFullScreenBeforeHtmlFs = !!(ctx.win && !ctx.win.isDestroyed() && ctx.win.isFullScreen());
      if (!t._preFsBounds && t.bounds && t.bounds.width >= 100 && t.bounds.height >= 80) {
        t._preFsBounds = { ...t.bounds };
      }
      ctx.htmlFsId = id;
      htmlFsEnteredAt = Date.now();
      ctx.viewsHidden = false;
      closePopView();
      closeCtxMenuView();
      closeAiDrawerView(false);
      hideResizeVeilView(true);
      closeFindView();
      stopThemeSweep();
      hideLinkPreview(true);
      ctx.destroyAllAiHudPills?.({ keepState: true });
      if (ctx.edgeView) ctx.edgeView.setVisible(false);
      ctx.markHtmlFsElInView?.(t);
      try { ctx.win?.setBackgroundColor?.('#000000'); } catch {}
      syncMacTrafficLights();
      for (const [wid, item] of ctx.wins.entries()) {
        if (wid !== id && item.visible) { item.view.setVisible(false); item.visible = false; }
      }
      if (!t._preFsZoom) {
        try { t._preFsZoom = wc.getZoomFactor() || 1; } catch { t._preFsZoom = 1; }
      }
      if (Math.abs((wc.getZoomFactor() || 1) - 1) >= 0.01) {
        try { wc.setZoomFactor(1); } catch {}
      }
      t.view.setBorderRadius(0);
      t._borderRadius = 0;
      ctx.win.contentView.addChildView(t.view);
      if (!t.visible) { t.view.setVisible(true); t.visible = true; }
      const applyFullBounds = () => {
        if (ctx.htmlFsId !== id || !ctx.win || ctx.win.isDestroyed()) return;
        const cvb = ctx.win.contentView?.getBounds?.() || ctx.win.getContentBounds();
        const nb = { x: 0, y: 0, width: Math.max(1, Math.round(cvb.width)), height: Math.max(1, Math.round(cvb.height)) };
        if (!t.bounds || t.bounds.x !== nb.x || t.bounds.y !== nb.y || t.bounds.width !== nb.width || t.bounds.height !== nb.height) {
          t.view.setBounds(nb);
          t.bounds = nb;
        }
        if (!t.visible) { t.view.setVisible(true); t.visible = true; }
      };
      applyFullBounds();
      focusHtmlFsView(id);
      htmlFsFocusTimers.push(setTimeout(() => focusHtmlFsView(id), 120));
      htmlFsFocusTimers.push(setTimeout(() => focusHtmlFsView(id), 320));
      try { ctx.macDragGuard?.setHtmlFsAutoResize?.(true); } catch {}
      // Track macOS/Windows fullscreen transition frame-by-frame (16ms) so t.view never lags behind contentView's expanding height.
      let pollTicks = 0;
      htmlFsPollTimer = setInterval(() => {
        pollTicks++;
        if (ctx.htmlFsId !== id || !ctx.win || ctx.win.isDestroyed() || pollTicks > 60) {
          if (htmlFsPollTimer) { clearInterval(htmlFsPollTimer); htmlFsPollTimer = null; }
          return;
        }
        applyFullBounds();
      }, 16);
      startHtmlFsWatch(id);
      ctx.sendMain('html-fullscreen', { id, full: true });
    });
    wc.on('leave-html-full-screen', () => {
      exitHtmlFullscreen(id, { reason: 'leave-html-full-screen' });
    });
    wc.on('render-process-gone', (e, details) => {
      if (details?.reason && details.reason !== 'clean-exit') {
        console.error('[render-process-gone]', id, details.reason, t.url);
        if (t.url && !t.url.startsWith('data:')) {
          const now = Date.now();
          t._crashTimes = (t._crashTimes || []).filter(ts => now - ts < 15000);
          t._crashTimes.push(now);
          if (t._crashTimes.length <= 2) {
            const delay = t._crashTimes.length === 1 ? 400 : 1200;
            setTimeout(() => { try { if (!t._closed && !wc.isDestroyed()) wc.reload(); } catch {} }, delay);
          } else {
            const dark = nativeTheme.shouldUseDarkColors;
            const failedUrl = t.url;
            t.loading = false; t.failedUrl = failedUrl; ctx.sendState();
            const escH = s => String(s || '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
            const html = `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>页面渲染异常</title><style>*{box-sizing:border-box;margin:0;font-family:-apple-system,"SF Pro Display","Segoe UI Variable","Segoe UI","PingFang SC","Microsoft YaHei UI","Microsoft YaHei",sans-serif}body{height:100vh;display:flex;align-items:center;justify-content:center;padding:24px;background:${dark ? '#16171b' : '#f5f6f9'};color:${dark ? '#f5f5f7' : '#1d1d1f'}}.box{max-width:400px;width:100%;text-align:center;padding:32px 26px;border-radius:24px;background:${dark ? 'rgba(38,40,48,.92)' : 'rgba(255,255,255,.94)'};border:1px solid ${dark ? 'rgba(255,255,255,.12)' : 'rgba(0,0,0,.08)'}}h3{font-size:17px;font-weight:600;margin-bottom:8px}p{font-size:13px;opacity:.65;line-height:1.55;margin-bottom:18px}a{display:inline-flex;align-items:center;justify-content:center;padding:9px 22px;border-radius:999px;font-size:13.5px;font-weight:600;text-decoration:none;background:${dark ? '#f5f5f7' : '#1d1d1f'};color:${dark ? '#111' : '#fff'}}</style></head><body><div class="box"><h3>页面渲染进程异常</h3><p>该网页连续崩溃已暂停自动刷新（${escH(details.reason)}），请点击下方按钮手动重新加载。</p><a href="${escH(failedUrl)}">重新加载</a></div></body></html>`;
            wc.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(html)).catch(warnErr('renderer', 'crashPage loadURL failed'));
          }
        }
      }
    });
    let pendingPopupMeta = null;
    wc.setWindowOpenHandler(({ url: u, disposition, features }) => {
      if (isLocalCmdUrl(u) || isLocalCmdLoopbackUrl(u)) {
        startLocalCmdServer(ctx).catch(() => {});
        const cv = ensureCmdChannelView();
        const cwc = cv?.webContents;
        if (cv && cwc && !cwc.isDestroyed()) {
          try { cv.setVisible(false); } catch {}
          const target = getLocalCmdRedirectUrl(u) || u;
          cwc.loadURL(target).catch(() => {});
        }
        return { action: 'deny' };
      }
      const decision = classifyWindowOpen(u, disposition, features, {
        aiManaged: t.aiManaged,
        isAuthUrl,
        isCrossSiteAuthOrPay,
      });
      if (decision.mode === 'deny') return { action: 'deny' };
      if (decision.mode === 'ai-inplace') {
        if (u && /^https?:/i.test(u)) wc.loadURL(u).catch(() => {});
        return { action: 'deny' };
      }
      if (decision.mode === 'popup') {
        pendingPopupMeta = { initialBlank: !!decision.initialBlank, hasFeatures: !!decision.hasFeatures };
        const wm = String(features || '').match(/(?:^|,)\s*width\s*=\s*(\d+)/i);
        const hm = String(features || '').match(/(?:^|,)\s*height\s*=\s*(\d+)/i);
        const pw = wm ? Math.max(360, Math.min(960, +wm[1])) : 520;
        const ph = hm ? Math.max(420, Math.min(900, +hm[1])) : 680;
        const parentIsFs = !!(process.platform === 'darwin' && ctx.win && !ctx.win.isDestroyed() && ctx.win.isFullScreen());
        return {
          action: 'allow',
          overrideBrowserWindowOptions: {
            parent: (!parentIsFs && ctx.win && !ctx.win.isDestroyed()) ? ctx.win : undefined,
            width: pw,
            height: ph,
            center: true,
            show: !decision.initialBlank,
            modal: false,
            fullscreen: false,
            simpleFullscreen: false,
            fullscreenable: false,
            maximizable: false,
            minimizable: !parentIsFs,
            alwaysOnTop: parentIsFs,
            autoHideMenuBar: true,
            backgroundColor: nativeTheme.shouldUseDarkColors ? '#18191d' : '#ffffff',
            webPreferences: {
              partition: part,
              preload: path.join(SRC_DIR, 'web-preload.js'),
              contextIsolation: true,
              nodeIntegration: false,
              sandbox: true,
            },
          },
        };
      }
      if (u && ctx.win && !ctx.win.isDestroyed()) {
        const payload = decision.background ? { url: u, fromId: id, noFocus: true } : { url: u, fromId: id };
        ctx.win.webContents.send('open-window', payload);
      }
      return { action: 'deny' };
    });
    wc.on('did-create-window', (childWin) => {
      const meta = pendingPopupMeta;
      pendingPopupMeta = null;
      let showTimer = null;
      let popupLoadTimer = null;
      let popupNavGen = 0;
      let popupCommitted = false;
      let redirectedToTab = false;
      const clearPopupWatch = () => {
        if (popupLoadTimer) { clearTimeout(popupLoadTimer); popupLoadTimer = null; }
      };
      const showPopupError = (failedUrl, errOpts = {}) => {
        if (!failedUrl || String(failedUrl).startsWith('data:') || childWin.isDestroyed()) return;
        clearPopupWatch();
        if (showTimer) { clearTimeout(showTimer); showTimer = null; }
        if (!childWin.isVisible()) childWin.show();
        const gen = popupNavGen;
        let isLan = false;
        try { isLan = ctx.isPrivateLanHost(new URL(failedUrl).hostname); } catch {}
        const html = buildErrorPageHtml({
          failedUrl,
          code: errOpts.code,
          desc: errOpts.desc,
          httpStatus: errOpts.httpStatus,
          httpStatusText: errOpts.httpStatusText,
          dark: nativeTheme.shouldUseDarkColors,
          isLan,
        });
        setImmediate(() => {
          if (childWin.isDestroyed() || childWin.webContents.isDestroyed() || popupNavGen !== gen) return;
          childWin.webContents.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(html)).catch(() => {});
        });
      };
      try {
        childWin.setMenuBarVisibility(false);
        if (process.platform === 'darwin') {
          childWin.setFullScreenable(false);
          if (ctx.win && !ctx.win.isDestroyed() && ctx.win.isFullScreen()) {
            childWin.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true, skipTransformProcessType: true });
            childWin.setAlwaysOnTop(true, 'floating');
            childWin.center();
          }
          try { app.dock?.show(); } catch {}
        }
        if (ctx.DESKTOP_UA) childWin.webContents.setUserAgent(ctx.DESKTOP_UA, ctx.getAcceptLanguages());
        const cwc = childWin.webContents;
        cwc.on('before-input-event', (e, input) => {
          if (input.type === 'keyUp') {
            if ((ctx.switcherArmed || ctx.switcherVisible) && isSwitcherCommitKeyUp(input)) {
              stopSwitcherModWatch();
              ctx.switcherArmed = false;
              ctx.win?.webContents?.send('menu-action', 'switch-win-commit');
            }
            return;
          }
          if (input.type !== 'keyDown') return;
          const k = (input.key || '').toLowerCase();
          if ((ctx.switcherArmed || ctx.switcherVisible) && k === 'escape') { e.preventDefault(); stopSwitcherModWatch(); ctx.switcherArmed = false; ctx.win?.webContents?.send('menu-action', 'switch-win-cancel'); return; }
          if ((ctx.switcherArmed || ctx.switcherVisible) && (k === 'enter' || k === ' ')) { e.preventDefault(); stopSwitcherModWatch(); ctx.switcherArmed = false; ctx.win?.webContents?.send('menu-action', 'switch-win-commit'); return; }
          if ((ctx.switcherArmed || ctx.switcherVisible) && k === 'arrowright') { e.preventDefault(); ctx.win?.webContents?.send('menu-action', 'switch-win-next'); return; }
          if ((ctx.switcherArmed || ctx.switcherVisible) && k === 'arrowleft') { e.preventDefault(); ctx.win?.webContents?.send('menu-action', 'switch-win-prev'); return; }
          const swAccel = getShortcut('switch-window');
          if (matchAccelerator(input, swAccel) || (swAccel && matchAccelerator({ ...input, shift: false }, swAccel) && input.shift) || isBackquoteSwitch(input, k)) {
            e.preventDefault();
            ctx.switcherArmed = true;
            startSwitcherModWatch();
            if (ctx.win && !ctx.win.isDestroyed()) {
              try { ctx.win.focus(); } catch {}
              ctx.win.webContents.send('menu-action', input.shift ? 'switch-win-prev' : 'switch-win-next');
            }
          }
        });
        cwc.on('will-navigate', (e, navUrl) => {
          if (navUrl === 'panvo-sys://open-local-network') {
            e.preventDefault();
            if (process.platform === 'win32') {
              shell.openExternal('windowsdefender://network/').catch(() => shell.openExternal('ms-settings:network').catch(() => {}));
            } else {
              shell.openExternal('x-apple.systempreferences:com.apple.preference.security?Privacy_LocalNetwork').catch(() => {});
            }
            return;
          }
          if (navUrl === 'panvo-sys://open-proxy-settings') {
            e.preventDefault();
            ctx.sendMain('menu-action', 'settings-network');
            if (ctx.win && !ctx.win.isDestroyed()) ctx.win.focus();
            return;
          }
        });
        cwc.on('did-start-navigation', (e, navUrl, isInPlace, isMainFrame) => {
          if (shouldDetachDebuggerForUrl(navUrl)) {
            try { if (cwc.debugger?.isAttached?.()) cwc.debugger.detach(); } catch {}
          }
          if (!isMainFrame || isInPlace) return;
          clearPopupWatch();
          if (navUrl && /^https?:/i.test(navUrl)) {
            popupNavGen++;
            popupCommitted = false;
            const gen = popupNavGen;
            popupLoadTimer = setTimeout(() => {
              popupLoadTimer = null;
              if (childWin.isDestroyed() || cwc.isDestroyed() || popupNavGen !== gen || popupCommitted) return;
              if (!cwc.isLoading()) return;
              try { cwc.stop(); } catch {}
              showPopupError(navUrl, { code: -118, desc: 'ERR_CONNECTION_TIMED_OUT' });
            }, CONNECT_TIMEOUT_MS);
          }
        });
        cwc.on('did-navigate', () => { clearPopupWatch(); popupCommitted = true; });
        cwc.on('did-finish-load', () => { clearPopupWatch(); });
        cwc.on('did-stop-loading', () => { clearPopupWatch(); });
        cwc.on('did-fail-load', (e, code, desc, failedUrl, isMainFrame) => {
          if (!isMainFrame || code === -3 || !failedUrl || failedUrl.startsWith('data:')) return;
          showPopupError(failedUrl, { code, desc });
        });
        if (meta?.initialBlank && !meta.hasFeatures) {
          showTimer = setTimeout(() => {
            showTimer = null;
            if (!childWin.isDestroyed() && !redirectedToTab) childWin.show();
          }, 280);
          const handleBlankNav = (e, navUrl) => {
            const target = String(navUrl || '').trim();
            if (!target || target === 'about:blank' || target.startsWith('javascript:')) return;
            if (showTimer) { clearTimeout(showTimer); showTimer = null; }
            if (/^https?:/i.test(target) && !isAuthUrl(target) && !isCrossSiteAuthOrPay(target)) {
              redirectedToTab = true;
              try { e?.preventDefault?.(); } catch {}
              if (ctx.win && !ctx.win.isDestroyed()) ctx.win.webContents.send('open-window', { url: target, fromId: id });
              if (!childWin.isDestroyed()) childWin.destroy();
              return;
            }
            if (!childWin.isDestroyed() && !childWin.isVisible()) childWin.show();
          };
          cwc.on('will-navigate', handleBlankNav);
          cwc.on('did-navigate', handleBlankNav);
        }
        cwc.setWindowOpenHandler(({ url: cu, disposition: cDisp }) => {
          if (cu && !cu.startsWith('javascript:') && cu !== 'about:blank' && ctx.win && !ctx.win.isDestroyed()) {
            const payload = String(cDisp || '').trim().toLowerCase() === 'background-tab'
              ? { url: cu, fromId: id, noFocus: true }
              : { url: cu, fromId: id };
            ctx.win.webContents.send('open-window', payload);
          }
          return { action: 'deny' };
        });
        childWin.on('closed', () => {
          if (showTimer) { clearTimeout(showTimer); showTimer = null; }
          clearPopupWatch();
          if (redirectedToTab) return;
          try {
            if (process.platform === 'darwin') {
              try { app.dock?.show(); } catch {}
              try { app.focus({ steal: true }); } catch {}
            }
            if (ctx.win && !ctx.win.isDestroyed()) {
              if (!ctx.win.isVisible()) ctx.win.show();
              ctx.win.focus();
              ctx.sendMain('relayout');
            }
            if (!wc.isDestroyed()) wc.focus();
          } catch {}
        });
      } catch {}
    });
    wc.on('context-menu', (e, p) => contextMenu(id, wc, p));
    wc.on('devtools-opened', () => {
      const dtWc = wc.devToolsWebContents;
      if (!dtWc || dtWc.isDestroyed() || customDevToolsWc.has(dtWc)) return;
      setTimeout(() => syncDevToolsExtensions(wc), 450);
    });
    wc.on('before-input-event', (e, input) => {
      if (process.platform === 'darwin' && t.aiManaged && input.type === 'keyDown') {
        const dk = String(input.key || '').toLowerCase();
        const dc = String(input.code || '').toLowerCase();
        if (dk === 'f5' || dk === 'dictation' || dc === 'f5') {
          e.preventDefault();
          return;
        }
      }
      // Never route AI synthetic CDP keystrokes through Panvo host shortcuts.
      if (t.aiManaged && isCdpInputActive(wc)) return;
      handleShortcut(e, input, id);
      if (!e.defaultPrevented && t.aiManaged && !t.humanTakeover && !isCdpInputActive(wc)) {
        if (!t.aiPip && input.type === 'keyDown') {
          const k = String(input.key || '').toLowerCase();
          if (k === 'escape' && !input.meta && !input.control && !input.alt && !input.shift && t._museHudNonce) {
            e.preventDefault();
            handleMuseHudAction('takeover', t._museHudNonce);
            return;
          }
          if (!['shift', 'control', 'alt', 'meta', 'capslock'].includes(k)) {
            flashMuseHudHint(wc);
          }
        }
        e.preventDefault();
      }
    });
    wc.on('close', () => {
      if (t._closed || !ctx.wins.has(id)) return;
      closeWin(id);
      if (ctx.win && !ctx.win.isDestroyed() && ctx.win.webContents && !ctx.win.webContents.isDestroyed()) {
        ctx.win.webContents.send('close-window', id);
      }
    });
    t._isAuthTemp = isAuthUrl(url) && ctx.wins.size > 1;
    wc.on('did-start-navigation', (e, navUrl, isInPlace, isMainFrame) => {
      if (isMainFrame && (isLocalCmdUrl(navUrl) || isLocalCmdLoopbackUrl(navUrl))) {
        markTabHiddenGateway(id);
      }
      if (t.aiManaged && shouldDetachDebuggerForUrl(navUrl)) {
        try { if (wc.debugger?.isAttached?.()) wc.debugger.detach(); } catch {}
      }
      if (isMainFrame) clearTimeout(t._authCloseTimer);
      if (!isMainFrame || isInPlace) return;
      clearLoadWatch();
      if (navUrl && /^https?:/i.test(navUrl)) {
        t._navGen = (t._navGen || 0) + 1;
        t._navCommitted = false;
        t._navStartedAt = Date.now();
        t._navDomReadyAt = 0;
        t._lastHttpStatus = 0;
        t._lastHttpStatusText = '';
        if (!t.aiManaged) {
          const gen = t._navGen;
          t._loadWatchTimer = setTimeout(() => {
            t._loadWatchTimer = null;
            if (t._closed || wc.isDestroyed() || t._navGen !== gen || t._navCommitted) return;
            if (!wc.isLoading()) return;
            try { wc.stop(); } catch {}
            showLoadErrorPage(navUrl, { code: -118, desc: 'ERR_CONNECTION_TIMED_OUT' });
          }, CONNECT_TIMEOUT_MS);
        }
      }
    });
    wc.on('did-finish-load', () => {
      if (!t._isAuthTemp || t._closed || t.aiManaged || ctx.wins.size <= 1) return;
      clearTimeout(t._authCloseTimer);
      t._authCloseTimer = setTimeout(async () => {
        if (t._closed || !ctx.wins.has(id) || wc.isDestroyed() || wc.isLoading() || ctx.wins.size <= 1) return;
        try {
          const curUrl = wc.getURL() || '';
          const curTitle = (wc.getTitle() || '').trim();
          if (curUrl && curUrl !== 'about:blank' && !isAuthUrl(curUrl) && !/\/auth\/|oauth|signin|login|passport/i.test(curUrl)) {
            t._isAuthTemp = false;
            return;
          }
          const isBlankTemp = await wc.executeJavaScript(`(() => {
            const text = (document.body?.innerText || '').trim();
            const inputs = document.querySelectorAll('input:not([type="hidden"]),textarea,select,button,[role="button"],a[href]').length;
            const frames = document.querySelectorAll('iframe,webview').length;
            const imgs = document.querySelectorAll('img,canvas,video,svg').length;
            return { textLen: text.length, inputs, frames, imgs };
          })()`).catch(() => null);
          if (!isBlankTemp) return;
          const looksEmpty = isBlankTemp.textLen === 0 && isBlankTemp.inputs === 0 && isBlankTemp.frames === 0 && isBlankTemp.imgs === 0;
          const looksContinue = /^(继续|Continue|正在重定向|Redirecting|登录成功|Signed in|Closing|Close)$/i.test(curTitle) && isBlankTemp.inputs === 0 && isBlankTemp.textLen <= 24;
          if (looksEmpty || looksContinue || curUrl === 'about:blank') {
            closeWin(id);
            if (ctx.win && !ctx.win.isDestroyed() && ctx.win.webContents && !ctx.win.webContents.isDestroyed()) {
              ctx.win.webContents.send('close-window', id);
            }
          }
        } catch {}
      }, 2600);
    });
    let lastMouseDownEv = null;
    const isCursorInAiBounds = () => {
      try {
        if (!ctx.win || ctx.win.isDestroyed() || !t.bounds) return false;
        const cb = ctx.win.getContentBounds(), p = screen.getCursorScreenPoint();
        const rx = p.x - cb.x, ry = p.y - cb.y;
        const pad = process.platform === 'win32' ? 16 : 4;
        if (rx >= t.bounds.x - pad && rx <= t.bounds.x + t.bounds.width + pad && ry >= t.bounds.y - pad && ry <= t.bounds.y + t.bounds.height + pad) {
          return true;
        }
        // Fallback for Windows fractional DPI scaling where getCursorScreenPoint/getContentBounds may drift from view DIP bounds
        const ev = lastMouseDownEv;
        if (ev && Number.isFinite(ev.x) && Number.isFinite(ev.y)) {
          return ev.x >= 0 && ev.y >= 0 && ev.x <= t.bounds.width + pad && ev.y <= t.bounds.height + pad;
        }
        return false;
      } catch { return false; }
    };
    wc.on('input-event', (_e, ev) => {
      if (t.visible && !t._closed && (ev?.type === 'mouseDown' || ev?.type === 'keyDown' || ev?.type === 'mouseWheel')) {
        t.lastActiveAt = Date.now();
      }
      if (ev?.type === 'mouseDown' && t.visible && !t._closed) {
        if (isCdpInputActive(wc)) return;
        lastMouseDownEv = ev;
        t._lastMouseDownAt = Date.now();
        ctx.dismissAgentPanelIfOutside?.();
        if (t.aiManaged && (t.aiPip || t.aiLocation === 'drawer')) {
          if (t.aiPip && t.aiLocation !== 'drawer' && isCursorInAiBounds()) {
            closePopView();
            wc.executeJavaScript('window.getSelection?.()?.removeAllRanges?.();document.activeElement?.blur?.()').catch(() => {});
            ctx.win.webContents.send('mcp-event', { type: 'ai-pip-clicked', winId: id });
          }
          return;
        }
        closePopView();
        if (ctx.focusedId !== id) ctx.win.webContents.send('win-focused', id);
      }
    });
    wc.on('focus', () => {
      if (t._closed || t._closing || t.hiddenGateway) return;
      if (t.aiManaged && (t.aiPip || t.aiLocation === 'drawer')) {
        if (!t.humanTakeover && !isCdpInputActive(wc) && isMainWindowForeground()) {
          setImmediate(() => {
            try {
              if (!t.aiManaged || t.humanTakeover || isCdpInputActive(wc) || wc.isDestroyed() || !wc.isFocused?.()) return;
              if (!isMainWindowForeground()) return;
              restoreUserFocusTarget(null, wc);
            } catch {}
          });
        }
        return;
      }
      if (!t.visible) return;
      if (ctx.edgeTarget && !edgeGuideTimer) startEdgeGuideLoop();
      const now = Date.now();
      if (now - (t._hiddenAt || 0) < 350) return;
      if (now - (t._focusFromRendererAt || 0) < 500) return;
      const recentClick = now - (t._lastMouseDownAt || 0) < 400;
      if (ctx.focusedId !== id && !recentClick) return;
      ctx._lastUserFocusWc = wc;
      if (recentClick) closePopView();
      if (ctx.chromeExts && !isMuseGatewayLocked() && !t.incognito && !t.aiManaged && !String(t.url || '').startsWith('chrome-extension://')) {
        try { ctx.chromeExts.selectTab(wc); } catch {}
      }
      ctx.win.webContents.send('win-focused', id);
    });
    t.extBackground = !!opts?.extBackground || t.hiddenGateway;
    if (!isAi && !t.extBackground && !t.hiddenGateway) ctx.focusedId = id;
    const isExtPage = String(url || '').startsWith('chrome-extension://');
    if (ctx.chromeExts && !isIncog && !isAi && !isExtPage && ctx.win && !ctx.win.isDestroyed()) {
      t._addingToExt = true;
      try {
        ctx.chromeExts.addTab(wc, ctx.win);
        if (!t.extBackground && !isMuseGatewayLocked()) ctx.chromeExts.selectTab(wc);
      } catch (err) {
        console.warn('[ext] addTab:', err.message);
      } finally {
        t._addingToExt = false;
      }
      ctx.ensureMuseGatewayAttachedIfOpen?.();
    }
    if (!isIncog && !isAi && initialKey && ctx.bgMonitors.has(initialKey)) ctx.stopBgMonitor(initialKey);
    if (!opts?.deferLoad) {
      const initTarget = ctx.normalizeInput(url || 'about:blank');
      const finalTarget = isAi ? initTarget : (ctx.maybeUpgradeHttpsFirst?.(initTarget) || initTarget);
      wc.loadURL(finalTarget).catch(() => {});
    }
    ctx.sendState();
    return id;
  }
  function reloadWinContents(id, ignoreCache = false) {
    const t = ctx.wins.get(id);
    const wc = t?.view?.webContents;
    if (!t || !wc || wc.isDestroyed()) return;
    if (t.sleeping && t.sleepingUrl) {
      const wakeUrl = t.sleepingUrl;
      t.sleeping = false;
      t.sleepingUrl = '';
      t.sleepingTitle = '';
      t.sleepingFavicon = '';
      t.lastActiveAt = Date.now();
      wc.loadURL(wakeUrl).catch(() => {});
      return;
    }
    const raw = wc.getURL() || '';
    if (raw.startsWith('data:text/html') && t.failedUrl) {
      t._allowCrossNavUntil = Date.now() + 2500;
      wc.loadURL(t.failedUrl).catch(() => {});
      return;
    }
    if (ignoreCache) wc.reloadIgnoringCache();
    else wc.reload();
  }
  function markTabHiddenGateway(idOrWc) {
    let id = null;
    let t = null;
    if (typeof idOrWc === 'number') {
      id = idOrWc;
      t = ctx.wins.get(id);
    } else if (idOrWc && typeof idOrWc === 'object') {
      for (const [wid, tw] of ctx.wins.entries()) {
        if (tw?.view?.webContents === idOrWc) { id = wid; t = tw; break; }
      }
    }
    if (!t || t._closed) return false;
    const wasExposed = !t.hiddenGateway;
    t.hiddenGateway = true;
    t.extBackground = true;
    t._musePendingBlank = false;
    t._museWantReveal = false;
    if (t.view && !t.view.webContents?.isDestroyed?.()) {
      try { t.view.setVisible(false); } catch {}
    }
    t.visible = false;
    if (ctx.focusedId === id) {
      const fallback = [...ctx.wins.entries()].reverse().find(([wid, tw]) => wid !== id && !tw?._closed && !tw?.hiddenGateway);
      ctx.focusedId = fallback ? fallback[0] : null;
    }
    if (wasExposed && ctx.win && !ctx.win.isDestroyed() && ctx.win.webContents && !ctx.win.webContents.isDestroyed()) {
      t._detachingGatewayCard = true;
      clearTimeout(t._detachGatewayTimer);
      t._detachGatewayTimer = setTimeout(() => { t._detachingGatewayCard = false; }, 1500);
      ctx.win.webContents.send('close-window', id);
    }
    ctx.sendState();
    return true;
  }
  function closeWin(id) {
    const t = ctx.wins.get(id); if (!t) return;
    clearTimeout(t.autoModeTimer); clearTimeout(t.fitTimer); clearTimeout(t.fitTimer2); clearTimeout(t._authCloseTimer); clearTimeout(t._aiZoomFallbackTimer); clearTimeout(t._aiPipZoomTimer); clearTimeout(t._loadWatchTimer); clearTimeout(t._detachGatewayTimer); clearTimeout(t._bgSampleTimer); clearTimeout(t._bgSampleTimer2);
    clearMuseHudTimer(t);
    ctx.destroyAiHudPill?.(id, { clearState: true });
    t._closed = true;
    const closedKey = t.siteKey;
    ctx.wins.delete(id);
    ctx.mediaClock.delete(id);
    if (t.wcId) winsByWcId.delete(t.wcId);
    if (ctx.htmlFsId === id) {
      exitHtmlFullscreen(id, { reason: 'close-win' });
    }
    if (ctx.linkPreviewOwnerId === id) hideLinkPreview(true, id);
    if (ctx.findTargetId === id) closeFindView();
    if (ctx.popOpenState) closePopView();
    if (ctx.extPopupMeta && !ctx.extPopupMeta.pinned && String(ctx.extPopupMeta.winId) === String(id)) {
      ctx.closeUnpinnedExtPopup?.();
    }
    const closingView = t.view;
    try { ctx.mcpManager?.onWindowClosed?.(id, closingView); } catch {}
    const viewWc = closingView?.webContents || null;
    preserveFocusAcrossOverlayOp(() => {
      try { if (ctx.win && !ctx.win.isDestroyed() && closingView) ctx.win.contentView.removeChildView(closingView); } catch {}
      try {
        const hw = ctx.mcpManager?.windowSurface?.getHostWindow?.();
        if (hw && !hw.isDestroyed?.() && closingView) hw.contentView?.removeChildView?.(closingView);
      } catch {}
      try {
        if (viewWc && !viewWc.isDestroyed()) {
          viewWc.removeAllListeners();
          viewWc.close();
        }
      } catch {}
    }, viewWc);
    t.view = null;
    if (ctx.focusedId === id) ctx.focusedId = ctx.wins.size ? [...ctx.wins.keys()][ctx.wins.size - 1] : null;
    if (!t.aiManaged && closedKey && ctx.win && !ctx.win.isDestroyed()) {
      ctx.syncBgMonitors();
      ctx.recomputeSiteBadge(closedKey);
      if (closedKey === ctx.GMAIL_HOST) setTimeout(() => ctx.pollGmailUnread(), 1200);
      if (closedKey === ctx.GITHUB_HOST) setTimeout(() => ctx.pollGithubUnread(), 1200);
    }
    ctx.sendState();
  }

  const devToolsWinByWc = new WeakMap();
  const syncedDevToolsWc = new WeakSet();
  const customDevToolsWc = new WeakSet();
  function buildDevToolsExtensionInfos(targetSes) {
    const out = [];
    const seen = new Set();
    const collect = (sesObj) => {
      if (!sesObj) return;
      const extApi = sesObj.extensions || sesObj;
      const list = typeof extApi?.getAllExtensions === 'function' ? extApi.getAllExtensions() : [];
      for (const ext of list) {
        const rawPage = ext?.manifest?.devtools_page;
        if (!ext?.id || !rawPage || seen.has(ext.id)) continue;
        seen.add(ext.id);
        const cleanPage = String(rawPage).replace(/^(?:\.\/|\/)+/, '');
        out.push({
          startPage: `chrome-extension://${ext.id}/${cleanPage}`,
          name: String(ext.name || ext.manifest?.name || ext.id),
          exposeExperimentalAPIs: false,
          hostsPolicy: { runtimeAllowedHosts: ['<all_urls>'], runtimeBlockedHosts: [] },
        });
      }
    };
    try { collect(targetSes); } catch {}
    if (!out.length && targetSes?.isPersistent?.()) {
      try { collect(session.fromPartition(ctx.PARTITION)); } catch {}
    }
    return out;
  }
  function syncDevToolsExtensions(wc) {
    if (!wc || wc.isDestroyed()) return;
    const dtWc = wc.devToolsWebContents;
    if (!dtWc || dtWc.isDestroyed() || syncedDevToolsWc.has(dtWc)) return;
    const extInfos = buildDevToolsExtensionInfos(wc.session);
    if (!extInfos.length) return;
    syncedDevToolsWc.add(dtWc);
    const payloadJson = JSON.stringify(extInfos);
    const injectScript = `(() => {
      if (window.__panvoDtExtSyncRunning) return;
      window.__panvoDtExtSyncRunning = true;
      const infos = ${payloadJson};
      let tries = 0;
      const run = () => {
        if (!window.DevToolsAPI || typeof window.DevToolsAPI.addExtensions !== 'function') {
          if (++tries < 20) setTimeout(run, 150);
          return;
        }
        window.__panvoAddedDtExtPages = window.__panvoAddedDtExtPages || new Set();
        const existingSrcs = new Set(Array.from(document.querySelectorAll('iframe')).map(f => String(f.src || '')));
        const missing = infos.filter(info => {
          if (!info || !info.startPage) return false;
          if (window.__panvoAddedDtExtPages.has(info.startPage)) return false;
          const prefix = info.startPage.split('/').slice(0, 3).join('/') + '/';
          for (const src of existingSrcs) {
            if (src === info.startPage || src.startsWith(prefix)) {
              window.__panvoAddedDtExtPages.add(info.startPage);
              return false;
            }
          }
          window.__panvoAddedDtExtPages.add(info.startPage);
          return true;
        });
        if (missing.length) {
          try { window.DevToolsAPI.addExtensions(missing); } catch {}
        }
      };
      setTimeout(run, 150);
    })()`;
    try { dtWc.executeJavaScript(injectScript).catch(() => {}); } catch {}
  }
  function openDevToolsForWebContents(wc, opts = {}) {
    if (!wc || wc.isDestroyed()) return false;
    const existingWin = devToolsWinByWc.get(wc);
    if (opts.toggle && wc.isDevToolsOpened()) {
      try { wc.closeDevTools(); } catch {}
      if (existingWin && !existingWin.isDestroyed()) {
        try { existingWin.close(); } catch {}
      }
      devToolsWinByWc.delete(wc);
      return true;
    }
    if (wc.isDevToolsOpened()) {
      if (existingWin && !existingWin.isDestroyed()) {
        try { existingWin.show(); existingWin.focus(); } catch {}
      }
      if (opts.inspectPoint) {
        try { wc.inspectElement(opts.inspectPoint.x, opts.inspectPoint.y); } catch {}
      }
      return true;
    }
    const targetSes = wc.session || session.fromPartition(ctx.PARTITION);
    const pageTitle = String(wc.getTitle?.() || wc.getURL?.() || 'Panvo').slice(0, 60);
    const dtWin = new BrowserWindow({
      width: 1080,
      height: 740,
      minWidth: 520,
      minHeight: 360,
      title: `DevTools - ${pageTitle}`,
      autoHideMenuBar: true,
      webPreferences: {
        session: targetSes,
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
      },
    });
    try { dtWin.setMenuBarVisibility(false); } catch {}
    devToolsWinByWc.set(wc, dtWin);
    const dtWc = dtWin.webContents;
    customDevToolsWc.add(dtWc);
    dtWc.once('did-finish-load', () => {
      setTimeout(() => syncDevToolsExtensions(wc), 450);
    });
    dtWin.on('closed', () => {
      if (devToolsWinByWc.get(wc) === dtWin) devToolsWinByWc.delete(wc);
      if (!wc.isDestroyed() && wc.isDevToolsOpened()) {
        try { wc.closeDevTools(); } catch {}
      }
    });
    wc.once('destroyed', () => {
      if (devToolsWinByWc.get(wc) === dtWin) devToolsWinByWc.delete(wc);
      if (!dtWin.isDestroyed()) {
        try { dtWin.destroy(); } catch {}
      }
    });
    wc.setDevToolsWebContents(dtWc);
    wc.openDevTools({ mode: 'detach', activate: true });
    if (opts.inspectPoint) {
      setTimeout(() => {
        if (!wc.isDestroyed()) {
          try { wc.inspectElement(opts.inspectPoint.x, opts.inspectPoint.y); } catch {}
        }
      }, 90);
    }
    return true;
  }
  function contextMenu(id, wc, p) {
    const items = [];
    if (p.linkURL) items.push(
      { label: '在新窗口打开链接', click: () => ctx.win.webContents.send('open-window', { url: p.linkURL, fromId: id }) },
      { label: '在后台打开链接', click: () => ctx.win.webContents.send('open-window', { url: p.linkURL, fromId: id, noFocus: true }) },
      { label: '复制链接地址', click: () => { clipboard.writeText(p.linkURL); showCopyToast('link'); } }, { type: 'separator' });
    if (p.mediaType === 'image' && p.srcURL) items.push(
      { label: '在新窗口打开图片', click: () => ctx.win.webContents.send('open-window', p.srcURL) },
      { label: '图片另存为…', click: () => wc.downloadURL(p.srcURL) }, { type: 'separator' });
    if (p.isEditable) items.push({ role: 'undo', label: '撤销' }, { role: 'redo', label: '重做' }, { type: 'separator' },
      { role: 'cut', label: '剪切' }, { label: '复制', click: () => { wc.copy(); showCopyToast('default'); } }, { role: 'paste', label: '粘贴' }, { role: 'selectAll', label: '全选' });
    else if (p.selectionText) items.push({ label: '复制', click: () => { wc.copy(); showCopyToast('default'); } },
      { label: '搜索“' + p.selectionText.slice(0, 20) + '”', click: () => ctx.win.webContents.send('open-window', p.selectionText) });
    const museExt = findMuseExtension();
    if (museExt) {
      if (p.selectionText) {
        items.push({ label: '发送选中内容到 Muse', click: () => sendContextToMuse({ winId: id, selectionText: p.selectionText }) });
      }
      items.push({ label: '发送当前页面到 Muse', click: () => sendContextToMuse({ winId: id }) });
    }
    items.push({ type: 'separator' },
      { label: '后退', enabled: wc.navigationHistory.canGoBack(), click: () => wc.navigationHistory.goBack() },
      { label: '前进', enabled: wc.navigationHistory.canGoForward(), click: () => wc.navigationHistory.goForward() },
      { label: '重新加载', click: () => reloadWinContents(id, false) },
      { label: '检查元素', click: () => openDevToolsForWebContents(wc, { inspectPoint: { x: p.x, y: p.y } }) });
    const menu = Menu.buildFromTemplate(items);
    if (ctx.chromeExts && typeof ctx.chromeExts.getContextMenuItems === 'function') {
      try {
        try { ctx.chromeExts.api?.tabs?.createTabDetails?.(wc); } catch {}
        const extItems = ctx.chromeExts.getContextMenuItems(wc, p);
        if (Array.isArray(extItems) && extItems.length) {
          menu.append(new MenuItem({ type: 'separator' }));
          for (const mi of extItems) {
            try { menu.append(mi); } catch {}
          }
        }
      } catch (err) {
        console.warn('[ext] getContextMenuItems failed:', err?.message || err);
      }
    }
    menu.popup({ window: ctx.win });
  }
  const isWinPlatform = process.platform === 'win32';
  const DEFAULT_SHORTCUTS = {
    'cmd-palette': 'CmdOrCtrl+K',
    'focus-address': 'CmdOrCtrl+L',
    'new-window': 'CmdOrCtrl+N',
    'close-window': 'CmdOrCtrl+W',
    'close-all-windows': 'Shift+CmdOrCtrl+W',
    'switch-window': isWinPlatform ? 'CmdOrCtrl+Tab' : 'Alt+Tab',
    'back': isWinPlatform ? 'Alt+ArrowLeft' : 'CmdOrCtrl+[',
    'forward': isWinPlatform ? 'Alt+ArrowRight' : 'CmdOrCtrl+]',
    'reload': 'CmdOrCtrl+R',
    'hard-reload': 'Shift+CmdOrCtrl+R',
    'toggle-focus-mode': 'Shift+CmdOrCtrl+F',
    'star-current': 'CmdOrCtrl+D',
    'reopen-tab': 'Shift+CmdOrCtrl+T',
    'find': 'CmdOrCtrl+F',
  };
  function getShortcut(id) {
    return (ctx.store?.settings?.shortcuts && ctx.store.settings.shortcuts[id]) || DEFAULT_SHORTCUTS[id] || '';
  }
  const CODE_TO_KEY = { Backquote: '`', BracketLeft: '[', BracketRight: ']', Minus: '-', Equal: '=', Comma: ',', Period: '.', Slash: '/', Backslash: '\\', Semicolon: ';', Quote: "'", Tab: 'tab', Space: 'space' };
  function matchAccelerator(input, accel) {
    if (!accel) return false;
    const parts = String(accel).split('+').map(p => p.trim()).filter(Boolean);
    if (!parts.length) return false;
    const keyPart = parts.pop().toLowerCase();
    const mods = new Set(parts.map(m => m.toLowerCase()));
    const wantCmd = mods.has('cmdorctrl') || mods.has('cmd') || mods.has('command') || mods.has('meta');
    const wantCtrl = mods.has('ctrl') || mods.has('control');
    const wantShift = mods.has('shift');
    const wantAlt = mods.has('alt') || mods.has('option');
    const wantCtrlMod = ctx.isMac ? wantCtrl : (wantCmd || wantCtrl);
    const wantMetaMod = ctx.isMac ? wantCmd : false;
    if (wantMetaMod !== !!input.meta || wantCtrlMod !== !!input.control || wantShift !== !!input.shift || wantAlt !== !!input.alt) return false;
    const ik = (input.key || '').toLowerCase();
    if (ik === keyPart || (keyPart === 'space' && ik === ' ')) return true;
    const ic = String(input.code || '');
    if (!ic) return false;
    if (CODE_TO_KEY[ic] === keyPart) return true;
    if (/^Key[A-Z]$/.test(ic) && ic.slice(3).toLowerCase() === keyPart) return true;
    if (/^Digit[0-9]$/.test(ic) && ic.slice(5) === keyPart) return true;
    return false;
  }
  function isMuseDrawerShortcut(input) {
    void input;
    return false;
  }
  let switcherModTimer = null;
  const winModWatch = createWinModWatch({
    onRelease() {
      if (!ctx.switcherArmed && !ctx.switcherVisible) return;
      if (!ctx.win || ctx.win.isDestroyed()) return;
      ctx.switcherArmed = false;
      ctx.win.webContents.send('menu-action', 'switch-win-commit');
    },
  });
  const winSwRegisteredAccels = new Set();
  function unregisterWinSwGlobal() {
    if (!winSwRegisteredAccels.size) return;
    for (const acc of winSwRegisteredAccels) {
      try { globalShortcut.unregister(acc); } catch {}
    }
    winSwRegisteredAccels.clear();
  }
  function triggerSwitcherStep(dir) {
    if (!ctx.win || ctx.win.isDestroyed()) return;
    ctx.switcherArmed = true;
    startSwitcherModWatch();
    ctx.win.webContents.send('menu-action', dir === 'prev' ? 'switch-win-prev' : 'switch-win-next');
  }
  function syncWinSwGlobal() {
    if (process.platform !== 'win32') return;
    unregisterWinSwGlobal();
    if (!ctx.win || ctx.win.isDestroyed() || !ctx.win.isFocused()) return;
    const raw = String(getShortcut('switch-window') || '').trim();
    if (!raw || /^alt+tab$/i.test(raw)) return;
    try {
      if (globalShortcut.register(raw, () => triggerSwitcherStep('next'))) {
        winSwRegisteredAccels.add(raw);
      }
      if (!/shift/i.test(raw)) {
        const rev = 'Shift+' + raw;
        if (globalShortcut.register(rev, () => triggerSwitcherStep('prev'))) {
          winSwRegisteredAccels.add(rev);
        }
      }
    } catch (err) {
      logger.warn('pop', 'resizePopToContent failed', { error: String(err?.message || err).slice(0, 160) });
    }
  }
  function stopSwitcherModWatch() {
    if (switcherModTimer) { clearInterval(switcherModTimer); switcherModTimer = null; }
    winModWatch.disarm();
  }
  function startSwitcherModWatch() {
    if (process.platform === 'win32') {
      winModWatch.arm();
      return;
    }
    if (!ctx.macDragGuard || typeof ctx.macDragGuard.getModifierFlags !== 'function') return;
    if (switcherModTimer) return;
    switcherModTimer = setInterval(() => {
      if (!ctx.switcherArmed && !ctx.switcherVisible) { stopSwitcherModWatch(); return; }
      if (!ctx.win || ctx.win.isDestroyed()) { stopSwitcherModWatch(); return; }
      try {
        const f = ctx.macDragGuard.getModifierFlags();
        if (f && !f.alt && !f.meta && !f.control) {
          stopSwitcherModWatch();
          ctx.switcherArmed = false;
          ctx.win.webContents.send('menu-action', 'switch-win-commit');
        }
      } catch { stopSwitcherModWatch(); }
    }, 16);
  }
  function isSwitcherCommitKeyUp(input) {
    if (input.type !== 'keyUp') return false;
    const k = String(input.key || '').toLowerCase();
    if (k === 'alt' || k === 'altgraph' || k === 'meta' || k === 'control') return true;
    return !input.alt && !input.meta && !input.control;
  }
  function isBackquoteSwitch(input, k) {
    const mod = process.platform === 'darwin' ? input.meta : input.control;
    return !!(mod && !input.alt && (k === '`' || k === '~' || input.code === 'Backquote'));
  }
  function handleShortcut(e, input, id) {
    if (input.type === 'keyUp') {
      if ((ctx.switcherArmed || ctx.switcherVisible) && isSwitcherCommitKeyUp(input)) {
        stopSwitcherModWatch();
        ctx.switcherArmed = false;
        ctx.win?.webContents?.send('menu-action', 'switch-win-commit');
      }
      return;
    }
    if (input.type !== 'keyDown') return;
    const k = (input.key || '').toLowerCase(), wc = ctx.wins.get(id)?.view.webContents;
    const act = fn => { e.preventDefault(); fn(); };
    if ((ctx.switcherArmed || ctx.switcherVisible) && k === 'escape') return act(() => { stopSwitcherModWatch(); ctx.switcherArmed = false; ctx.win.webContents.send('menu-action', 'switch-win-cancel'); });
    if (ctx.htmlFsId && k === 'escape' && !input.shift && !input.alt && !input.meta && !input.control) {
      return act(() => exitHtmlFullscreen(ctx.htmlFsId, { exitDom: true, reason: 'escape-key' }));
    }
    if (!ctx.htmlFsId && ctx.edgeTarget?.fullscreen && ctx.edgeTarget.id === id && k === 'escape' && !input.shift && !input.alt && !input.meta && !input.control) {
      return act(() => ctx.win.webContents.send('menu-action', 'exit-fullscreen'));
    }
    if (!ctx.htmlFsId && ctx.edgeTarget?.focusMode && ctx.edgeTarget.id === id && k === 'escape' && !input.shift && !input.alt && !input.meta && !input.control) {
      return act(() => ctx.win.webContents.send('menu-action', 'exit-focus-mode'));
    }
    if (k === 'f11' && !input.shift && !input.alt && !input.meta && !input.control) {
      return act(() => ctx.win.webContents.send('menu-action', 'toggle-fullscreen'));
    }
    if ((ctx.switcherArmed || ctx.switcherVisible) && (k === 'enter' || k === ' ')) return act(() => { stopSwitcherModWatch(); ctx.switcherArmed = false; ctx.win.webContents.send('menu-action', 'switch-win-commit'); });
    if ((ctx.switcherArmed || ctx.switcherVisible) && k === 'arrowright') return act(() => ctx.win.webContents.send('menu-action', 'switch-win-next'));
    if ((ctx.switcherArmed || ctx.switcherVisible) && k === 'arrowleft') return act(() => ctx.win.webContents.send('menu-action', 'switch-win-prev'));
    const swAccel = getShortcut('switch-window');
    const mod = process.platform === 'darwin' ? input.meta : input.control;
    if (mod && !input.shift && !input.alt && k === 'c') {
      const tab = ctx.wins.get(id);
      if (!tab?.aiManaged || tab.humanTakeover) {
        showCopyToast('default', { deferMs: 40 });
      }
      return;
    }
    if (matchAccelerator(input, swAccel) || (swAccel && matchAccelerator({ ...input, shift: false }, swAccel) && input.shift) || isBackquoteSwitch(input, k)) {
      if (winSwRegisteredAccels.has(swAccel) && !isBackquoteSwitch(input, k)) return act(() => {});
      ctx.switcherArmed = true;
      startSwitcherModWatch();
      return act(() => ctx.win.webContents.send('menu-action', input.shift ? 'switch-win-prev' : 'switch-win-next'));
    }
    if (input.control && input.alt && ['arrowleft', 'arrowright', 'arrowup', 'arrowdown'].includes(k)) {
      const map = { arrowleft: 'tile-left', arrowright: 'tile-right', arrowup: 'tile-fill', arrowdown: 'tile-restore' };
      return act(() => ctx.win.webContents.send('menu-action', map[k]));
    }
    if (isMuseDrawerShortcut(input)) return act(() => toggleExtDrawer());
    if (ctx.handleExtInAppShortcut?.(input, id)) return act(() => {});
    if (matchAccelerator(input, getShortcut('reopen-tab'))) return act(() => ctx.win.webContents.send('menu-action', 'reopen-tab'));
    if (matchAccelerator(input, getShortcut('toggle-focus-mode'))) return act(() => ctx.win.webContents.send('menu-action', 'toggle-focus-mode'));
    if (matchAccelerator(input, getShortcut('cmd-palette'))) return act(() => ctx.win.webContents.send('menu-action', 'cmd-palette'));
    if (matchAccelerator(input, getShortcut('focus-address'))) return act(() => ctx.win.webContents.send('focus-address', id));
    if (matchAccelerator(input, getShortcut('star-current'))) return act(() => ctx.win.webContents.send('star-current', id));
    if (matchAccelerator(input, getShortcut('hard-reload'))) return act(() => reloadWinContents(id, true));
    if (matchAccelerator(input, getShortcut('back'))) return act(() => wc?.navigationHistory.goBack());
    if (matchAccelerator(input, getShortcut('forward'))) return act(() => wc?.navigationHistory.goForward());
    if (k === 'f12' && !input.shift && !input.alt && !input.meta && !input.control) {
      return act(() => openDevToolsForWebContents(wc, { toggle: true }));
    }
    if (!mod) return;
    if (k === 'i' && (process.platform === 'darwin' ? (input.alt && !input.shift) : (input.shift && !input.alt))) {
      return act(() => openDevToolsForWebContents(wc, { toggle: true }));
    }
    if (/^[1-9]$/.test(k) && !input.shift && !input.alt) return act(() => ctx.win.webContents.send('menu-action', 'focus-win-' + k));
    if (k === 'p' && !input.shift && !input.alt) act(() => ctx.win.webContents.send('menu-action', 'print'));
  }
  function setZoom(id, delta, reset, absolute) {
    const t = ctx.wins.get(id); if (!t || !t.view?.webContents || t.view.webContents.isDestroyed()) return;
    if (t.aiManaged && t.aiPip) return;
    const baseCur = t.aiManaged ? (Number(t.aiNormalZoom) || 1) : (Number(t.zoom) || 1);
    const nextZoom = reset ? 1 : (typeof absolute === 'number' ? Math.min(2.5, Math.max(0.5, +absolute.toFixed(2))) : Math.min(2.5, Math.max(0.5, +(baseCur + delta).toFixed(2))));
    if (t.aiManaged) {
      t.aiNormalZoom = nextZoom;
      t.aiAutoFit = !!reset;
      t.zoom = nextZoom;
      t.effectiveZoom = nextZoom;
      t.view.webContents.setZoomFactor(nextZoom);
      if (reset) applyAutoFit(t);
      else ctx.sendState();
      return;
    }
    t.zoom = nextZoom;
    t.autoFit = !!reset;
    t.effectiveZoom = nextZoom;
    t.view.webContents.setZoomFactor(nextZoom);
    if (t.siteKey) ctx.patchSitePref(t.siteKey, { zoom: nextZoom, autoFit: !!reset });
    if (reset) applyAutoFit(t);
    else ctx.sendState();
  }
  function createWindow() {
    const isWin = process.platform === 'win32';
    const isMac = process.platform === 'darwin';
    const winIcon = isWin ? resolveWinWindowIcon(nativeImage) : undefined;
    ctx.win = new BrowserWindow({
      width: 1440, height: 900, minWidth: 900, minHeight: 600,
      title: 'Panvo',
      titleBarStyle: (isMac || isWin) ? 'hidden' : 'default',
      autoHideMenuBar: !isMac,
      ...(isMac ? { trafficLightPosition: { x: 14, y: 10 } } : {}),
      ...(isWin && winIcon ? { icon: winIcon } : {}),
      roundedCorners: true,
      hasShadow: true,
      fullscreenable: true,
      backgroundColor: nativeTheme.shouldUseDarkColors ? '#111216' : '#e8ecf2',
      webPreferences: { preload: path.join(SRC_DIR, 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: true, backgroundThrottling: false },
    });
    if (isWin) {
      try { ctx.win.setMenuBarVisibility(false); } catch {}
      if (winIcon) { try { ctx.win.setIcon(winIcon); } catch {} }
    }
    ctx.win.webContents.on('will-navigate', (ev, navUrl) => {
      try {
        const u = new URL(navUrl);
        if (u.protocol !== 'file:') { ev.preventDefault(); return; }
        const fp = path.resolve(fileURLToPath(u));
        const root = path.resolve(SRC_DIR);
        const ok = isWin
          ? fp.toLowerCase().startsWith(root.toLowerCase())
          : fp.startsWith(root);
        if (!ok) {
          ev.preventDefault();
          if (/\.(?:html?|xhtml|mhtml|svg|pdf|txt|md|json|xml|png|jpe?g|webp|gif)$/i.test(fp) && fs.existsSync(fp)) {
            if (ctx.win && !ctx.win.isDestroyed()) {
              ctx.win.webContents.send('open-window', u.href);
            }
          }
        }
      } catch { ev.preventDefault(); }
    });
    ctx.win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    let lastThreeFingerSwipeAt = 0;
    const handleThreeFingerSwipe = (dir, source) => {
      if (process.platform !== 'darwin') return;
      if (dir !== 'left' && dir !== 'right') return;
      const now = Date.now();
      if (now - lastThreeFingerSwipeAt < 300) return;
      lastThreeFingerSwipeAt = now;
      const mode = ctx.store?.settings?.macThreeFingerSwipe || 'switch-window';
      try { logger.info('gesture', 'swipe', { dir, source, mode }); } catch {}
      if (mode === 'off') return;
      if (mode === 'history') {
        const wc = ctx.wins.get(ctx.focusedId)?.view?.webContents;
        if (!wc || wc.isDestroyed()) return;
        if (dir === 'right' && wc.navigationHistory.canGoBack()) wc.navigationHistory.goBack();
        if (dir === 'left' && wc.navigationHistory.canGoForward()) wc.navigationHistory.goForward();
        return;
      }
      if (!ctx.win || ctx.win.isDestroyed()) return;
      if (dir === 'right') ctx.win.webContents.send('menu-action', 'switch-win-step-prev');
      else if (dir === 'left') ctx.win.webContents.send('menu-action', 'switch-win-step-next');
    };
    ctx._handleThreeFingerSwipe = handleThreeFingerSwipe;
    if (process.platform === 'darwin') {
      const bindMacTextCursor = (wc) => {
        if (!wc || wc.isDestroyed?.() || wc._panvoTextCursorBound) return;
        wc._panvoTextCursorBound = true;
        wc.on('cursor-changed', (_e, type) => {
          const isText = type === 'text' || type === 'vertical-text';
          ctx._macTextCursor = isText;
          try { ctx.macDragGuard?.setMtTextCursor?.(isText); } catch {}
        });
      };
      bindMacTextCursor(ctx.win.webContents);
      if (!ctx._macCursorWatcherBound) {
        ctx._macCursorWatcherBound = true;
        app.on('web-contents-created', (_e, wc) => bindMacTextCursor(wc));
      }
      try {
        const dragGuard = require(path.join(SRC_DIR, 'native', 'perch_mac_drag_guard.node'));
        ctx.macDragGuard = dragGuard;
        dragGuard.install(ctx.win.getNativeWindowHandle(), 32);
        if (typeof dragGuard.installSwipeMonitor === 'function') {
          const ok = dragGuard.installSwipeMonitor((dir) => {
            if (ctx._macTextCursor) return;
            handleThreeFingerSwipe(dir, 'native');
          });
          try { logger.info('gesture', 'native-swipe-monitor', { ok: !!ok }); } catch {}
        }
        if (typeof dragGuard.installMtSwipeMonitor === 'function') {
          const initMode = ctx.store?.settings?.macThreeFingerSwipe || 'switch-window';
          let mtIgnoredForText = false;
          const mtRes = dragGuard.installMtSwipeMonitor((ev) => {
            if (!ev || !ev.phase || !ctx.win || ctx.win.isDestroyed()) return;
            const mode = ctx.store?.settings?.macThreeFingerSwipe || 'switch-window';
            if (mode === 'off') return;
            if (ev.phase === 'start' && ctx._macTextCursor) {
              mtIgnoredForText = true;
              return;
            }
            if (mtIgnoredForText) {
              if (ev.phase === 'commit' || ev.phase === 'cancel') mtIgnoredForText = false;
              return;
            }
            const step = Number(ev.step) || 0;
            if (ev.phase === 'start' || ev.phase === 'commit' || ev.phase === 'cancel') {
              try { logger.info('gesture', 'mt-swipe', { phase: ev.phase, step, mode }); } catch {}
            }
            if (mode === 'history') {
              if (ev.phase === 'start') handleThreeFingerSwipe(step > 0 ? 'right' : 'left', 'mt');
              return;
            }
            ctx.win.webContents.send('menu-action', `switch-drag:${ev.phase}:${step}`);
          });
          dragGuard.setMtSwipeState?.(ctx.win.isFocused(), initMode !== 'off');
          dragGuard.setMtTextCursor?.(!!ctx._macTextCursor);
          try { logger.info('gesture', 'mt-swipe-monitor', mtRes || {}); } catch {}
        }
      } catch (e) { console.error('[perch_mac_drag_guard]', e.message); }
    }
    let _lastWillResizeSentAt = 0;
    let _winResizeActive = false;
    ctx.win.on('will-resize', (_e, newBounds) => {
      if (ctx.htmlFsId || !ctx.win || ctx.win.isDestroyed()) return;
      const now = Date.now();
      if (!_winResizeActive || now - _lastWillResizeSentAt >= 48) {
        _winResizeActive = true;
        _lastWillResizeSentAt = now;
        try {
          ctx.win.webContents.send('app-resize-state', {
            resizing: true,
            width: Math.max(1, Math.round(newBounds?.width || 0)),
            height: Math.max(1, Math.round(newBounds?.height || 0)),
          });
        } catch {}
      }
    });
    ctx.win.on('resized', () => {
      if (!_winResizeActive) return;
      _winResizeActive = false;
      if (ctx.htmlFsId || !ctx.win || ctx.win.isDestroyed()) return;
      try {
        const cb = ctx.win.getContentBounds();
        ctx.win.webContents.send('app-resize-state', {
          resizing: false,
          width: Math.max(1, Math.round(cb?.width || 0)),
          height: Math.max(1, Math.round(cb?.height || 0)),
        });
      } catch {}
    });
    ctx.win.on('resize', () => {
      ctx.repositionMuseViews?.();
      if (ctx.museAlertVisible) positionMuseAlertView();
      ctx.aiAlertOverlay?.positionView?.();
      if ((ctx.aiDrawerOpen && ctx.aiDrawerView && !ctx.aiDrawerView.webContents.isDestroyed())
        || (ctx.ctxMenuOpen && ctx.ctxMenuView && !ctx.ctxMenuView.webContents.isDestroyed())) {
        const cb = ctx.win.getContentBounds();
        const full = { x: 0, y: 0, width: Math.max(1, Math.round(cb.width)), height: Math.max(1, Math.round(cb.height)) };
        if (ctx.aiDrawerOpen && ctx.aiDrawerView && !ctx.aiDrawerView.webContents.isDestroyed()) {
          try { ctx.aiDrawerView.setBounds(full); } catch {}
        }
        if (ctx.ctxMenuOpen && ctx.ctxMenuView && !ctx.ctxMenuView.webContents.isDestroyed()) {
          try { ctx.ctxMenuView.setBounds(full); } catch {}
        }
      }
      if (ctx.themeSweepVisible && ctx.themeSweepView && !ctx.themeSweepView.webContents.isDestroyed()) {
        const cb = ctx.win.getContentBounds();
        try { ctx.themeSweepView.setBounds({ x: 0, y: 0, width: Math.max(1, Math.round(cb.width)), height: Math.max(1, Math.round(cb.height)) }); } catch {}
      }
      if (ctx.htmlFsId && ctx.wins.has(ctx.htmlFsId)) {
        if (!ctx.win.isFullScreen() && Date.now() - htmlFsEnteredAt > 600) {
          checkHtmlFsAlive(ctx.htmlFsId, false);
          return;
        }
        const t = ctx.wins.get(ctx.htmlFsId);
        const cvb = ctx.win.contentView?.getBounds?.() || ctx.win.getContentBounds();
        const nb = { x: 0, y: 0, width: Math.max(1, Math.round(cvb.width)), height: Math.max(1, Math.round(cvb.height)) };
        t.view.setBounds(nb);
        t.bounds = nb;
      }
    });
    ctx.win.on('enter-full-screen', () => {
      syncMacTrafficLights();
      if (htmlFsPollTimer) { clearInterval(htmlFsPollTimer); htmlFsPollTimer = null; }
      if (ctx.htmlFsId && ctx.wins.has(ctx.htmlFsId)) {
        const t = ctx.wins.get(ctx.htmlFsId);
        const cvb = ctx.win.contentView?.getBounds?.() || ctx.win.getContentBounds();
        const nb = { x: 0, y: 0, width: Math.max(1, Math.round(cvb.width)), height: Math.max(1, Math.round(cvb.height)) };
        t.view.setBounds(nb);
        t.bounds = nb;
        if (!t.visible) { t.view.setVisible(true); t.visible = true; }
        focusHtmlFsView(ctx.htmlFsId);
      }
    });
    ctx.win.on('leave-full-screen', () => {
      if (ctx.htmlFsId) {
        exitHtmlFullscreen(ctx.htmlFsId, { fromLeaveWinFs: true, exitDom: true });
        return;
      }
      try {
        ctx.win?.setBackgroundColor?.(nativeTheme.shouldUseDarkColors ? '#111216' : '#e8ecf2');
      } catch {}
      syncMacTrafficLights();
      ctx.winWasFullScreenBeforeHtmlFs = false;
      const targetFt = ctx.focusedId ? ctx.wins.get(ctx.focusedId) : null;
      ctx.exitHtmlFsInView(targetFt);
      ctx.sendMain('html-fullscreen', { id: ctx.focusedId || 0, full: false, leavingWinFs: false });
      ctx.lastWinOrderKey = '';
      setTimeout(() => ctx.sendMain('relayout'), 60);
      setTimeout(() => ctx.sendMain('relayout'), 260);
    });
    ctx.rendererExternalUrlReady = false;
    ctx.win.on('blur', () => {
      ctx._macTextCursor = false;
      try { ctx.macDragGuard?.setMtTextCursor?.(false); } catch {}
      try { ctx.macDragGuard?.setMtSwipeState?.(false, (ctx.store?.settings?.macThreeFingerSwipe || 'switch-window') !== 'off'); } catch {}
      unregisterWinSwGlobal();
      ctx.stopExtDrags?.();
      hideLinkPreview(true);
      closeCtxMenuView();
      closeAiDrawerView(false);
      try { ctx.edgeView?.setVisible(false); } catch {}
      edgeDir = null;
      setTimeout(() => {
        if (!isMainWinOrChildFocused()) {
          stopEdgeGuideLoop();
          if (ctx.edgeTarget?._revealed) {
            ctx.edgeTarget._revealed = false;
            ctx.edgeTarget._topHoverAt = 0;
            ctx.edgeTarget._topLeaveAt = 0;
            try { ctx.win?.webContents?.send('focus-reveal', { id: ctx.edgeTarget.id, show: false }); } catch {}
          }
        }
      }, 60);
      if (ctx.switcherArmed || ctx.switcherVisible) {
        stopSwitcherModWatch();
        ctx.switcherArmed = false;
        ctx.switcherVisible = false;
        try { ctx.switcherView?.setVisible(false); } catch {}
        if (ctx.win && !ctx.win.isDestroyed() && ctx.win.webContents && !ctx.win.webContents.isDestroyed()) {
          ctx.win.webContents.send('menu-action', 'switch-win-cancel');
        }
      }
    });
    ctx.win.on('focus', () => {
      try { ctx.macDragGuard?.setMtSwipeState?.(true, (ctx.store?.settings?.macThreeFingerSwipe || 'switch-window') !== 'off'); } catch {}
      syncWinSwGlobal();
      if (ctx.edgeTarget && !edgeGuideTimer) startEdgeGuideLoop();
    });
    ctx.win.on('close', (ev) => {
      ctx.handleWinClose?.(ev);
    });
    if (process.platform === 'win32') {
      ctx.ensureWinTray?.();
      setTimeout(() => {
        if (ctx.win && !ctx.win.isDestroyed() && !ctx.resizeVeilView) ensureResizeVeilView();
      }, 1500);
    }
    if (process.platform === 'win32') syncWinSwGlobal();
    app.once?.('will-quit', () => {
      try { ctx.macDragGuard?.uninstallMtSwipeMonitor?.(); } catch {}
      unregisterWinSwGlobal();
      winModWatch.dispose();
    });
    ctx.win.on('closed', () => {
      try { ctx.macDragGuard?.uninstallMtSwipeMonitor?.(); } catch {}
      try { ctx.macDragGuard?.uninstallSwipeMonitor?.(); } catch {}
      unregisterWinSwGlobal();
      winModWatch.dispose();
      ctx.rendererExternalUrlReady = false;
      clearHtmlFsTimers();
      stopSwitcherModWatch();
      for (const tm of _overlayIdleTimers.values()) clearTimeout(tm);
      _overlayIdleTimers.clear();
      ctx.resetMuseViewsOnMainClosed?.();
      if (edgeGuideTimer) { clearInterval(edgeGuideTimer); edgeGuideTimer = null; }
      ctx.flushStoreSave();
      try { teardownCmdChannelView(); } catch {}
      for (const id of [...ctx.wins.keys()]) closeWin(id);
      try { ctx.mcpManager?.windowSurface?.destroyHostWindow?.(); } catch {}
      ctx.destroyAllAiHudPills?.({ clearState: true });
      disposeHudOverlay();
      if (ctx.museAlertTimer) { clearTimeout(ctx.museAlertTimer); ctx.museAlertTimer = null; }
      if (ctx.museAlertHideTimer) { clearTimeout(ctx.museAlertHideTimer); ctx.museAlertHideTimer = null; }
      if (ctx.museAlertNextTimer) { clearTimeout(ctx.museAlertNextTimer); ctx.museAlertNextTimer = null; }
      ctx.museAlertQueue = [];
      if (ctx.themeSweepTimer) { clearTimeout(ctx.themeSweepTimer); ctx.themeSweepTimer = null; }
      ctx.aiAlertOverlay?.reset?.();
      for (const v of [ctx.edgeView, ctx.findView, ctx.popView, ctx.ctxMenuView, ctx.aiDrawerView, ctx.resizeVeilView, ctx.pwdPromptView, ctx.switcherView, ctx.museAlertView, ctx.aiAlertView, ctx.themeSweepView]) {
        try { if (v?.webContents && !v.webContents.isDestroyed()) v.webContents.close(); } catch {}
      }
      ctx.edgeView = null; ctx.findView = null; ctx.popView = null; ctx.ctxMenuView = null; ctx.aiDrawerView = null; ctx.resizeVeilView = null; ctx.pwdPromptView = null; ctx.switcherView = null; ctx.museAlertView = null; ctx.aiAlertView = null; ctx.themeSweepView = null;
      ctx.ctxMenuReady = false; ctx.ctxMenuOpen = false; ctx.aiDrawerReady = false; ctx.aiDrawerOpen = false; ctx.resizeVeilReady = false; ctx.resizeVeilOpen = false;
      ctx.switcherReady = false; ctx.museAlertReady = false; ctx.themeSweepReady = false; ctx.switcherVisible = false; ctx.switcherArmed = false; ctx.popOpenState = null; ctx.extPopupMeta = null;
      ctx.lastSwBoundsKey = ''; ctx.lastSwSig = '';
      ctx.museAlertVisible = false; ctx.lastMuseAlertPayload = null;
      ctx.themeSweepVisible = false;
      ctx.popLoadedDark = null; ctx.lastWinOrderKey = '';
    });
    ctx.win.loadFile(path.join(SRC_DIR, 'index.html'));
    ctx.win.webContents.once('did-finish-load', () => {
      try { ensureCmdChannelView(); } catch {}
      setTimeout(() => {
        if (!ctx.win || ctx.win.isDestroyed()) return;
        if (process.platform !== 'win32') {
          initPopView();
          initFindView();
          ctx.initPwdPromptView();
        }
        ensureCmdChannelView();
      }, 140);
      setTimeout(() => {
        if (!ctx.win || ctx.win.isDestroyed()) return;
        if (process.platform !== 'win32') {
          startEdgeGuide();
          ensureSwitcherView();
          ensureHudView();
          ensureThemeSweepView();
        }
      }, 420);
    });
    ctx.win.webContents.on('input-event', (_e, ev) => {
      if (ev?.type === 'mouseDown') ctx.dismissAgentPanelIfOutside?.();
    });
    ctx.win.webContents.on('before-input-event', (e, input) => {
      if (input.type === 'keyUp') {
        if ((ctx.switcherArmed || ctx.switcherVisible) && isSwitcherCommitKeyUp(input)) {
          stopSwitcherModWatch();
          ctx.switcherArmed = false;
          ctx.win.webContents.send('menu-action', 'switch-win-commit');
        }
        return;
      }
      if (input.type !== 'keyDown') return;
      const k = (input.key || '').toLowerCase();
      if (ctx.htmlFsId && k === 'escape' && !input.shift && !input.alt && !input.meta && !input.control) { e.preventDefault(); exitHtmlFullscreen(ctx.htmlFsId, { exitDom: true, reason: 'escape-key' }); return; }
      if (ctx.htmlFsId && (k === ' ' || input.code === 'Space') && !input.shift && !input.alt && !input.meta && !input.control) {
        e.preventDefault();
        focusHtmlFsView(ctx.htmlFsId);
        const fsWc = ctx.wins.get(ctx.htmlFsId)?.view?.webContents;
        if (fsWc && !fsWc.isDestroyed()) {
          try {
            fsWc.sendInputEvent({ type: 'keyDown', keyCode: 'Space' });
            fsWc.sendInputEvent({ type: 'keyUp', keyCode: 'Space' });
          } catch {}
        }
        return;
      }
      if (k === 'f11' && !input.shift && !input.alt && !input.meta && !input.control) { e.preventDefault(); ctx.win.webContents.send('menu-action', 'toggle-fullscreen'); return; }
      const modKey = process.platform === 'darwin' ? input.meta : input.control;
      if (modKey && !input.shift && !input.alt && k === 'c') {
        showCopyToast('default', { deferMs: 40 });
      }
      if (isMuseDrawerShortcut(input)) { e.preventDefault(); toggleExtDrawer(); return; }
      if (ctx.handleExtInAppShortcut?.(input, ctx.focusedId)) { e.preventDefault(); return; }
      if ((ctx.switcherArmed || ctx.switcherVisible) && k === 'escape') { e.preventDefault(); stopSwitcherModWatch(); ctx.switcherArmed = false; ctx.win.webContents.send('menu-action', 'switch-win-cancel'); return; }
      if ((ctx.switcherArmed || ctx.switcherVisible) && (k === 'enter' || k === ' ')) { e.preventDefault(); stopSwitcherModWatch(); ctx.switcherArmed = false; ctx.win.webContents.send('menu-action', 'switch-win-commit'); return; }
      if ((ctx.switcherArmed || ctx.switcherVisible) && k === 'arrowright') { e.preventDefault(); ctx.win.webContents.send('menu-action', 'switch-win-next'); return; }
      if ((ctx.switcherArmed || ctx.switcherVisible) && k === 'arrowleft') { e.preventDefault(); ctx.win.webContents.send('menu-action', 'switch-win-prev'); return; }
      const swAccel = getShortcut('switch-window');
      if (matchAccelerator(input, swAccel) || (swAccel && matchAccelerator({ ...input, shift: false }, swAccel) && input.shift) || isBackquoteSwitch(input, k)) {
        e.preventDefault();
        if (winSwRegisteredAccels.has(swAccel) && !isBackquoteSwitch(input, k)) return;
        ctx.switcherArmed = true;
        startSwitcherModWatch();
        ctx.win.webContents.send('menu-action', input.shift ? 'switch-win-prev' : 'switch-win-next');
      }
    });
    ctx.win.on('swipe', (e, dir) => {
      handleThreeFingerSwipe(dir, 'electron');
    });
  }

  function initFindView() {
    ctx.findView = new WebContentsView({ webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true } });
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
    ctx.popView = new WebContentsView({ webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true } });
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

  function isMainWindowForeground() {
    if (!ctx.win || ctx.win.isDestroyed()) return false;
    if (typeof ctx.win.isFocused === 'function') return !!ctx.win.isFocused();
    return true;
  }

  const nonFocusableOverlayWcs = new WeakSet();
  function registerNonFocusableOverlayWc(wc) {
    if (wc && typeof wc === 'object') nonFocusableOverlayWcs.add(wc);
  }
  function isNonFocusableAlertWc(wc) {
    if (!wc) return false;
    if (nonFocusableOverlayWcs.has(wc)) return true;
    if (ctx.museAlertView?.webContents === wc) return true;
    if (ctx.aiAlertView?.webContents === wc) return true;
    if (ctx.hudView?.webContents === wc) return true;
    if (ctx.edgeView?.webContents === wc) return true;
    if (ctx.cmdChannelView?.webContents === wc) return true;
    return false;
  }
  function bounceFocusFromNonFocusableWc(wc) {
    if (!wc || wc.isDestroyed?.()) return;
    setImmediate(() => {
      try {
        if (!wc || wc.isDestroyed?.() || !wc.isFocused?.()) return;
        restoreUserFocusTarget(null, wc);
      } catch {}
    });
  }

  function captureActiveUserFocusWc(excludeWc = null) {
    try {
      if (!isMainWindowForeground()) return null;
      const agentWc = ctx.getAgentPanelWebContents?.();
      if (agentWc && agentWc !== excludeWc && !agentWc.isDestroyed() && agentWc.isFocused?.()) {
        ctx._lastUserFocusWc = agentWc;
        return agentWc;
      }
      for (const mv of (ctx.getMuseOverlayViews?.() || [])) {
        const mwc = mv?.webContents;
        if (!mwc || mwc === excludeWc || mwc.isDestroyed() || isNonFocusableAlertWc(mwc)) continue;
        if (typeof mv.getVisible === 'function' && !mv.getVisible()) continue;
        if (mwc.isFocused?.()) {
          ctx._lastUserFocusWc = mwc;
          return mwc;
        }
      }
      for (const [, tab] of ctx.wins.entries()) {
        const twc = tab?.view?.webContents;
        if (!twc || twc === excludeWc || twc.isDestroyed() || tab._closed) continue;
        if (tab.aiManaged && (tab.aiPip || tab.aiLocation === 'drawer') && !tab.humanTakeover) continue;
        if (twc.isFocused?.()) {
          ctx._lastUserFocusWc = twc;
          return twc;
        }
      }
      const mwc = ctx.win?.webContents;
      if (mwc && mwc !== excludeWc && !mwc.isDestroyed() && mwc.isFocused?.()) {
        ctx._lastUserFocusWc = mwc;
        return mwc;
      }
      return null;
    } catch {
      return null;
    }
  }

  function restoreUserFocusTarget(prevWc = null, excludeWc = null) {
    try {
      if (!isMainWindowForeground()) return;
      if (ctx.hasFocusedExtPopup?.()) return;
      let target = prevWc;
      if (!target || target === excludeWc || isNonFocusableAlertWc(target) || target.isDestroyed?.()) {
        const cached = ctx._lastUserFocusWc;
        if (cached && cached !== excludeWc && !isNonFocusableAlertWc(cached) && !cached.isDestroyed?.()) {
          target = cached;
        } else {
          const ft = ctx.focusedId ? ctx.wins.get(ctx.focusedId) : null;
          const fwc = ft && !ft._closed && ft.visible && !ft.aiManaged ? ft.view?.webContents : null;
          target = (fwc && !fwc.isDestroyed()) ? fwc : ctx.win?.webContents;
        }
      }
      if (!target || target === excludeWc || target.isDestroyed?.()) return;
      if (typeof target.isFocused === 'function' && target.isFocused()) return;
      target.focus();
    } catch {}
  }

  function preserveFocusAcrossOverlayOp(fn, excludeWc = null) {
    const prevWc = captureActiveUserFocusWc(excludeWc);
    const res = fn();
    if (prevWc && isMainWindowForeground()) {
      const checkAndRestore = () => {
        try {
          if (!isMainWindowForeground() || prevWc.isDestroyed?.()) return;
          if (typeof prevWc.isFocused === 'function' && !prevWc.isFocused()) {
            prevWc.focus();
          }
        } catch {}
      };
      checkAndRestore();
      setImmediate(checkAndRestore);
    }
    return res;
  }

  async function withOverlayFocusPreservedAsync(fn, excludeWc = null) {
    const prevWc = captureActiveUserFocusWc(excludeWc);
    try {
      return await fn();
    } finally {
      if (prevWc && isMainWindowForeground()) {
        const checkAndRestore = () => {
          try {
            if (!isMainWindowForeground() || prevWc.isDestroyed?.()) return;
            if (typeof prevWc.isFocused === 'function' && !prevWc.isFocused()) {
              prevWc.focus();
            }
          } catch {}
        };
        checkAndRestore();
        setImmediate(checkAndRestore);
      }
    }
  }

  function raiseSystemOverlays() {
    if (!ctx.win || ctx.win.isDestroyed()) return;
    const overlays = [ctx.resizeVeilView, ...(ctx.getAiHudPillViews?.() || []), ctx.edgeView, ctx.findView, ctx.popView, ctx.aiDrawerView, ctx.ctxMenuView, ctx.pwdPromptView, ...(ctx.getMuseOverlayViews?.() || []), ...(ctx.getAgentOverlayViews?.() || []), ctx.switcherView, ctx.hudView, ctx.museAlertView, ctx.aiAlertView, ctx.themeSweepView].filter(Boolean);
    if (!overlays.length) return;
    const overlaySet = new Set(overlays);
    const children = ctx.win.contentView.children || [];
    let highestNonOverlay = -1;
    for (let i = 0; i < children.length; i++) {
      if (!overlaySet.has(children[i])) highestNonOverlay = i;
    }
    let prevIdx = highestNonOverlay;
    let alreadyOrdered = true;
    for (const v of overlays) {
      const idx = children.indexOf(v);
      if (idx <= prevIdx) { alreadyOrdered = false; break; }
      prevIdx = idx;
    }
    if (alreadyOrdered) return;
    const hadExtFocus = !!ctx.hasFocusedExtPopup?.();
    // Never disturb already-mounted interactive overlays (Muse drawer, AI assistant panel)
    // that are already above all webpage views, so macOS IME/NSResponder is never reset.
    const protectedSet = new Set([
      ...(ctx.getMuseOverlayViews?.() || []),
      ...(ctx.getAgentOverlayViews?.() || []),
    ]);
    const hasProtectedAbove = [...protectedSet].some(v => {
      const i = children.indexOf(v);
      return i > highestNonOverlay;
    });
    preserveFocusAcrossOverlayOp(() => {
      if (hasProtectedAbove) {
        let insertPos = highestNonOverlay + 1;
        for (const v of overlays) {
          if (protectedSet.has(v) && children.indexOf(v) > highestNonOverlay) continue;
          if (typeof v.getVisible === 'function' && !v.getVisible() && children.indexOf(v) > highestNonOverlay) continue;
          const curIdx = children.indexOf(v);
          if (curIdx > highestNonOverlay) continue;
          const targetIdx = (curIdx >= 0 && curIdx < insertPos) ? Math.max(0, insertPos - 1) : insertPos;
          try { ctx.win.contentView.addChildView(v, targetIdx); } catch { try { ctx.win.contentView.addChildView(v); } catch {} }
          if (curIdx < 0) insertPos++;
        }
        return;
      }
      for (const v of overlays) {
        if (typeof v.getVisible === 'function' && !v.getVisible()) continue;
        try { ctx.win.contentView.addChildView(v); } catch {}
      }
    });
    if (hadExtFocus && !hasProtectedAbove) ctx.focusExtPopupIfAlive?.();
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


  let edgeDir = null;
  function edgeHTML(dir) {
    const d = dir === 'back' ? 'm15 18-6-6 6-6' : 'm9 18 6-6-6-6'; // Lucide chevron
    return 'data:text/html;charset=utf-8,' + encodeURIComponent(`<!doctype html><style>
      html,body{margin:0;width:100%;height:100%;background:transparent;overflow:hidden;display:flex;align-items:center;justify-content:center}
      a{display:flex;align-items:center;justify-content:center;width:42px;height:42px;border-radius:50%;
        background:linear-gradient(180deg,rgba(255,255,255,.94),rgba(246,247,250,.88));
        border:1px solid rgba(0,0,0,.1);
        box-shadow:0 2px 8px rgba(0,0,0,.1),0 1px 2px rgba(0,0,0,.06),inset 0 1px 0 rgba(255,255,255,.95);
        transition:transform .22s cubic-bezier(.34,1.56,.64,1),box-shadow .2s ease;
        animation:in .28s cubic-bezier(.22,1.28,.36,1)}
      a:hover{transform:scale(1.06);box-shadow:0 4px 10px rgba(0,0,0,.14),0 1px 3px rgba(0,0,0,.08),inset 0 1px 0 #fff}
      a:active{transform:scale(.92);transition-duration:.08s}
      svg{width:20px;height:20px;fill:none;stroke:#1d1d1f;stroke-width:2.2;stroke-linecap:round;stroke-linejoin:round}
      @keyframes in{from{opacity:0;transform:scale(.6) translateX(${dir === 'back' ? '-10px' : '10px'})}to{opacity:1;transform:none}}
      </style><a href="perch://${dir}"><svg viewBox="0 0 24 24"><path d="${d}"/></svg></a>`);
  }
  let edgeGuideTimer = null;
  let winTopRevealTimer = null;
  let winTopHideTimer = null;
  function clearWinTopEdgeTimers() {
    if (winTopRevealTimer) { clearTimeout(winTopRevealTimer); winTopRevealTimer = null; }
    if (winTopHideTimer) { clearTimeout(winTopHideTimer); winTopHideTimer = null; }
  }
  function handleWinTopHover(targetId, payload) {
    if (process.platform !== 'win32' || ctx.htmlFsId || !payload) { clearWinTopEdgeTimers(); return; }
    const et = ctx.edgeTarget;
    if (!et || et.id !== targetId || !et.focusMode || !ctx.win || ctx.win.isDestroyed()) {
      clearWinTopEdgeTimers();
      return;
    }
    const t = ctx.wins.get(targetId);
    const wrY = Number(et.winRect?.y) || 0;
    const barIsOpen = Boolean((t?.bounds?.y || 0) > wrY + 12);
    const y = Number(payload.y);
    if (!barIsOpen) {
      if (winTopHideTimer) { clearTimeout(winTopHideTimer); winTopHideTimer = null; }
      if (payload.inTop) {
        if (!winTopRevealTimer) {
          winTopRevealTimer = setTimeout(() => {
            winTopRevealTimer = null;
            const cur = ctx.edgeTarget;
            if (!cur || cur.id !== targetId || !cur.focusMode || ctx.htmlFsId) return;
            cur._revealed = true;
            cur._topLeaveAt = 0;
            try { ctx.win?.webContents?.send('focus-reveal', { id: cur.id, show: true }); } catch {}
          }, 65);
        }
      } else if (winTopRevealTimer) {
        clearTimeout(winTopRevealTimer);
        winTopRevealTimer = null;
      }
    } else {
      if (winTopRevealTimer) { clearTimeout(winTopRevealTimer); winTopRevealTimer = null; }
      if (Number.isFinite(y) && y >= 10 && !ctx.popOpenState) {
        if (!winTopHideTimer) {
          winTopHideTimer = setTimeout(() => {
            winTopHideTimer = null;
            const cur = ctx.edgeTarget;
            if (!cur || cur.id !== targetId || ctx.popOpenState) return;
            cur._revealed = false;
            cur._topHoverAt = 0;
            cur._topLeaveAt = 0;
            try { ctx.win?.webContents?.send('focus-reveal', { id: cur.id, show: false }); } catch {}
          }, 150);
        }
      } else if (winTopHideTimer) {
        clearTimeout(winTopHideTimer);
        winTopHideTimer = null;
      }
    }
  }
  function ensureEdgeView() {
    if (!ctx.win || ctx.win.isDestroyed()) return null;
    if (!ctx.edgeView) {
      ctx.edgeView = new WebContentsView({ webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true } });
      ctx.edgeView.setBackgroundColor('#00000000');
      ctx.win.contentView.addChildView(ctx.edgeView);
      ctx.edgeView.setVisible(false);
      ctx.edgeView.webContents.on('will-navigate', (e, url) => {
        e.preventDefault();
        if (!ctx.edgeTarget) return;
        const t = ctx.wins.get(ctx.edgeTarget.id);
        if (!t || !t.view || t.view.webContents.isDestroyed()) return;
        t._allowCrossNavUntil = Date.now() + 2500;
        if (url === 'perch://back') t.view.webContents.navigationHistory.goBack();
        else if (url === 'perch://fwd') t.view.webContents.navigationHistory.goForward();
      });
    }
    return ctx.edgeView;
  }
  function startEdgeGuide() {
    if (!ctx.win || ctx.win.isDestroyed()) return;
    ensureEdgeView();
    startEdgeGuideLoop();
  }
  function stopEdgeGuideLoop() {
    clearWinTopEdgeTimers();
    if (edgeGuideTimer) {
      clearInterval(edgeGuideTimer);
      edgeGuideTimer = null;
    }
  }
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
      ctx.ctxMenuView = new WebContentsView({ webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true } });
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
      ctx.aiDrawerView = new WebContentsView({ webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true } });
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
      ctx.resizeVeilView = new WebContentsView({ webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true } });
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
    if (Math.abs(iw - expW) <= 16 && Math.abs(ih - expH) <= 16) {
      hideResizeVeilView(false);
    }
  }
  function showResizeVeilView(tabId, nb, thumb, radius = 12, maxHoldMs = 750, onPainted = null) {
    if (!ctx.win || ctx.win.isDestroyed() || !nb || nb.width < 80 || nb.height < 60) {
      if (typeof onPainted === 'function') onPainted();
      return;
    }
    clearTimeout(_resizeVeilFadeT); _resizeVeilFadeT = null;
    clearTimeout(_resizeVeilHideT); _resizeVeilHideT = null;
    clearTimeout(_resizeVeilRevealT); _resizeVeilRevealT = null;
    clearTimeout(_resizeVeilLoadT); _resizeVeilLoadT = null;
    cancelOverlayRecycle('resizeVeilView');
    const vv = ensureResizeVeilView();
    if (!vv) {
      if (typeof onPainted === 'function') onPainted();
      return;
    }
    const dark = !!nativeTheme.shouldUseDarkColors;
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
          }, Math.max(260, Math.min(1000, Number(maxHoldMs) || 750)));
        }, 16);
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

  let _lastCopyToastAt = 0;
  let _pendingCopyToastT = null;
  function cancelPendingCopyToast() {
    if (_pendingCopyToastT) { clearTimeout(_pendingCopyToastT); _pendingCopyToastT = null; }
  }
  function showCopyToast(kind = 'default', opts = {}) {
    if (!ctx.win || ctx.win.isDestroyed()) return;
    const now = Date.now();
    if (!opts.force && now - _lastCopyToastAt < 350) return;
    cancelPendingCopyToast();
    const fire = () => {
      _pendingCopyToastT = null;
      _lastCopyToastAt = Date.now();
      const lang = ctx.store?.settings?.language || 'zh-CN';
      const text = kind === 'link'
        ? (lang === 'en-US' ? 'Link copied' : lang === 'zh-TW' ? '連結已複製' : '链接已复制')
        : (lang === 'en-US' ? 'Copied' : lang === 'zh-TW' ? '已複製' : '已复制');
      ctx.showToastHud?.({ text, durationMs: 1600 });
    };
    if (opts.deferMs > 0) {
      _pendingCopyToastT = setTimeout(fire, opts.deferMs);
    } else {
      fire();
    }
  }

  function syncMacTrafficLights() {
    if (process.platform !== 'darwin' || !ctx.win || ctx.win.isDestroyed()) return;
    if (typeof ctx.win.setWindowButtonVisibility !== 'function') return;
    const osFs = Boolean(ctx.win.isFullScreen?.());
    // In macOS native fullscreen, keep native traffic lights enabled so the system dropdown menu bar can still exit fullscreen.
    const shouldShow = osFs ? true : (!ctx._winFsActive && !ctx.htmlFsId);
    if (ctx._macWindowButtonsVisible === shouldShow) return;
    ctx._macWindowButtonsVisible = shouldShow;
    try { ctx.win.setWindowButtonVisibility(shouldShow); } catch {}
  }
  function setWinFullscreenActive(active) {
    ctx._winFsActive = !!active;
    syncMacTrafficLights();
  }

  function isMainWinOrChildFocused() {
    if (!ctx.win || ctx.win.isDestroyed()) return false;
    if (ctx.win.isFocused()) return true;
    try { if (ctx.win.webContents?.isFocused?.()) return true; } catch {}
    for (const item of ctx.wins.values()) {
      try {
        if (item.visible && item.view?.webContents && !item.view.webContents.isDestroyed() && item.view.webContents.isFocused()) return true;
      } catch {}
    }
    return false;
  }
  let _lastEdgePx = NaN, _lastEdgePy = NaN;
  function startEdgeGuideLoop() {
    if (edgeGuideTimer) return;
    if (!ctx.win || ctx.win.isDestroyed() || !ctx.edgeTarget) return;
    const tickMs = process.platform === 'win32' ? 60 : 50;
    edgeGuideTimer = setInterval(() => {
      if (!ctx.win || ctx.win.isDestroyed() || !ctx.edgeTarget) {
        try { ctx.edgeView?.setVisible(false); } catch {}
        edgeDir = null;
        _lastEdgePx = NaN;
        _lastEdgePy = NaN;
        stopEdgeGuideLoop();
        return;
      }
      if (!isMainWinOrChildFocused()) {
        if (edgeDir) { try { ctx.edgeView?.setVisible(false); } catch {} edgeDir = null; }
        return;
      }
      const t = ctx.wins.get(ctx.edgeTarget.id);
      if (!t) {
        try { ctx.edgeView?.setVisible(false); } catch {}
        edgeDir = null;
        return;
      }
      const needFocusTop = Boolean(ctx.edgeTarget.focusMode && ctx.edgeTarget.winRect && !ctx.htmlFsId);
      const needNavEdge = Boolean(t.canBack || t.canFwd);
      if (!needFocusTop && !needNavEdge) {
        if (edgeDir) { try { ctx.edgeView?.setVisible(false); } catch {} edgeDir = null; }
        return;
      }
      const p = screen.getCursorScreenPoint();
      if (!needFocusTop && p.x === _lastEdgePx && p.y === _lastEdgePy) return;
      _lastEdgePx = p.x;
      _lastEdgePy = p.y;
      const cb = ctx.win.getContentBounds();
      const r = ctx.edgeTarget.rect;
      const x = p.x - cb.x, y = p.y - cb.y;
      if (needFocusTop) {
        const wr = ctx.edgeTarget.winRect;
        const isWin = process.platform === 'win32';
        if (isWin) {
          // On Windows, top-edge reveal/hide is driven by exact local input-event coordinates (handleWinTopEdgeMove)
          // to avoid getContentBounds() DWM/DPI offsets; here we only auto-hide if cursor leaves the OS window entirely.
          if (ctx.edgeTarget._revealed && !ctx.popOpenState) {
            const wb = ctx.win.getBounds();
            const inOsWin = p.x >= wb.x && p.x <= wb.x + wb.width && p.y >= wb.y && p.y <= wb.y + wb.height;
            const now = Date.now();
            if (inOsWin) {
              ctx.edgeTarget._topLeaveAt = 0;
            } else {
              if (!ctx.edgeTarget._topLeaveAt) ctx.edgeTarget._topLeaveAt = now;
              if (now - ctx.edgeTarget._topLeaveAt >= 160) {
                ctx.edgeTarget._topHoverAt = 0;
                ctx.edgeTarget._topLeaveAt = 0;
                ctx.edgeTarget._revealed = false;
                clearWinTopEdgeTimers();
                ctx.win.webContents.send('focus-reveal', { id: ctx.edgeTarget.id, show: false });
              }
            }
          }
        } else {
          const winPadX = 4;
          const dwellMs = 70;
          const leaveGraceMs = 160;
          const inX = x >= wr.x - winPadX && x <= wr.x + wr.width + winPadX;
          // macOS: cursor moves out above the top edge of the current window.
          const outAboveTop = inX && y <= wr.y + 1 && y >= wr.y - 16;
          const inBar = inX && y >= wr.y - 16 && y <= wr.y + 52;
          const now = Date.now();
          if (outAboveTop && !ctx.edgeTarget._revealed) {
            ctx.edgeTarget._topLeaveAt = 0;
            if (!ctx.edgeTarget._topHoverAt) ctx.edgeTarget._topHoverAt = now;
            if (now - ctx.edgeTarget._topHoverAt >= dwellMs) {
              ctx.edgeTarget._revealed = true;
              ctx.win.webContents.send('focus-reveal', { id: ctx.edgeTarget.id, show: true });
            }
          } else if (!outAboveTop && !ctx.edgeTarget._revealed) {
            ctx.edgeTarget._topHoverAt = 0;
          } else if (ctx.edgeTarget._revealed) {
            if (inBar || ctx.popOpenState) {
              ctx.edgeTarget._topLeaveAt = 0;
            } else {
              if (!ctx.edgeTarget._topLeaveAt) ctx.edgeTarget._topLeaveAt = now;
              if (now - ctx.edgeTarget._topLeaveAt >= leaveGraceMs) {
                ctx.edgeTarget._topHoverAt = 0;
                ctx.edgeTarget._topLeaveAt = 0;
                ctx.edgeTarget._revealed = false;
                ctx.win.webContents.send('focus-reveal', { id: ctx.edgeTarget.id, show: false });
              }
            }
          }
        }
      }
      const inY = y > r.y + 30 && y < r.y + r.height - 30;
      let dir = null;
      if (inY && x >= r.x && x < r.x + 30 && t.canBack) dir = 'back';
      if (inY && x <= r.x + r.width && x > r.x + r.width - 30 && t.canFwd) dir = 'fwd';
      if (!dir && edgeDir && ctx.edgeView) {
        const b = ctx.edgeView.getBounds();
        const cx = b.x + b.width / 2, cy = b.y + b.height / 2;
        if (Math.hypot(x - cx, y - cy) <= 26) dir = edgeDir;
      }
      if (!dir) { if (edgeDir) { edgeDir = null; try { ctx.edgeView?.setVisible(false); } catch {} } return; }
      if (dir !== edgeDir) {
        const ev = ensureEdgeView();
        if (!ev) return;
        edgeDir = dir;
        ev.webContents.loadURL(edgeHTML(dir)).catch(warnErr('edge', 'loadURL failed'));
        ev.setBounds({ x: Math.round(dir === 'back' ? r.x : r.x + r.width - 72),
          y: Math.round(r.y + r.height / 2 - 36), width: 72, height: 72 });
        ctx.win.contentView.addChildView(ev); // 保持在网页视图之上
        ev.setVisible(true);
      }
    }, tickMs);
  }
  function buildMenu() {
    const act = a => () => ctx.win?.webContents.send('menu-action', a);
    const lang = ctx.store?.settings?.language || 'zh-CN';
    const M = lang === 'en-US' ? {
      about:'About Panvo', settings:'Settings…', hide:'Hide Panvo', hideOthers:'Hide Others', unhide:'Show All', quit:'Quit Panvo',
      file:'File', newWin:'New Window', openFile:'Open Local File…', reopen:'Reopen Closed Tab', closeWin:'Close Window / Tab',
      edit:'Edit', undo:'Undo', redo:'Redo', cut:'Cut', copy:'Copy', paste:'Paste', selectAll:'Select All', find:'Find in Page',
      view:'View', reload:'Reload', hardReload:'Hard Reload (Ignore Cache)', focus:'Focus Mode', cmd:'Search / Command Palette',
      actual:'Actual Size', zoomIn:'Zoom In', zoomOut:'Zoom Out', launchpad:'Launchpad', store:'Web Store',
      window:'Window', nextWin:'Next Window', min:'Minimize', fill:'Fill', left:'Tile Left Half', right:'Tile Right Half',
      history:'History', downloads:'Downloads', front:'Bring All to Front',
    } : lang === 'zh-TW' ? {
      about:'關於 Panvo', settings:'設定…', hide:'隱藏 Panvo', hideOthers:'隱藏其他', unhide:'顯示全部', quit:'結束 Panvo',
      file:'檔案', newWin:'新增視窗', openFile:'開啟本機檔案…', reopen:'重新開啟關閉的分頁', closeWin:'關閉視窗 / 分頁',
      edit:'編輯', undo:'還原', redo:'重做', cut:'剪下', copy:'拷貝', paste:'貼上', selectAll:'全選', find:'頁內尋找',
      view:'檢視', reload:'重新載入', hardReload:'強制重新整理（忽略快取）', focus:'專注模式', cmd:'聚焦搜尋 / 指令面板',
      actual:'實際大小', zoomIn:'放大', zoomOut:'縮小', launchpad:'啟動台', store:'網頁商店',
      window:'視窗', nextWin:'切換下一個視窗', min:'最小化', fill:'填滿', left:'左半分割', right:'右半分割',
      history:'歷史記錄', downloads:'下載', front:'將所有視窗移至最前',
    } : {
      about:'关于 Panvo', settings:'设置…', hide:'隐藏 Panvo', hideOthers:'隐藏其他', unhide:'全部显示', quit:'退出 Panvo',
      file:'文件', newWin:'新建窗口', openFile:'打开本地文件…', reopen:'重新打开关闭的标签', closeWin:'关闭窗口 / 标签', closeAllWin:'关闭所有窗口',
      edit:'编辑', undo:'撤销', redo:'重做', cut:'剪切', copy:'复制', paste:'粘贴', selectAll:'全选', find:'页内查找',
      view:'视图', reload:'重新加载', hardReload:'强制刷新（忽略缓存）', focus:'专注模式', cmd:'聚焦搜索 / 命令面板',
      actual:'实际大小', zoomIn:'放大', zoomOut:'缩小', launchpad:'启动台', store:'Panvo 商店',
      window:'窗口', nextWin:'切换下一个窗口', min:'最小化', fill:'填充', left:'左半屏平铺', right:'右半屏平铺',
      history:'历史记录', downloads:'下载', front:'前置全部窗口',
    };
    const isMac = process.platform === 'darwin';
    const tpl = [
      ...(isMac ? [{ label: 'Panvo', submenu: [
        { label: M.about, click: act('about') },
        { type: 'separator' },
        { label: M.settings, accelerator: 'CmdOrCtrl+,', click: () => { logger.info('shortcut', 'Application menu settings triggered', { focusedId: ctx.focusedId }); act('settings')(); } },
        { type: 'separator' },
        { role: 'hide', label: M.hide },
        { role: 'hideOthers', label: M.hideOthers },
        { role: 'unhide', label: M.unhide },
        { type: 'separator' },
        { role: 'quit', label: M.quit },
      ]}] : []),
      { label: M.file, submenu: [
        { label: M.newWin, accelerator: getShortcut('new-window'), click: act('new-window') },
        { label: M.openFile || 'Open Local File…', accelerator: 'CmdOrCtrl+O', click: async () => {
          if (!ctx.win || ctx.win.isDestroyed()) return;
          try {
            const r = await dialog.showOpenDialog(ctx.win, {
              properties: ['openFile', 'multiSelections'],
              filters: [
                { name: 'HTML / Web Files', extensions: ['html', 'htm', 'xhtml', 'mhtml', 'svg', 'pdf'] },
                { name: 'All Files', extensions: ['*'] },
              ],
            });
            if (r.canceled || !Array.isArray(r.filePaths) || !r.filePaths.length) return;
            for (const fp of r.filePaths) {
              ctx.win.webContents.send('open-window', pathToFileURL(path.resolve(fp)).href);
            }
          } catch {}
        }},
        { label: M.reopen, accelerator: getShortcut('reopen-tab'), click: act('reopen-tab') },
        { label: M.closeWin, accelerator: getShortcut('close-window'), click: act('close-window') },
        { label: M.closeAllWin || 'Close All Windows', accelerator: getShortcut('close-all-windows'), click: act('close-all-windows') },
        ...(!isMac ? [
          { type: 'separator' },
          { label: M.settings, accelerator: 'CmdOrCtrl+,', click: () => { logger.info('shortcut', 'Application menu settings triggered', { focusedId: ctx.focusedId }); act('settings')(); } },
          { label: M.about, click: act('about') },
          { type: 'separator' },
          { role: 'quit', label: M.quit },
        ] : []),
      ]},
      { label: M.edit, submenu: [
        { role: 'undo', label: M.undo }, { role: 'redo', label: M.redo },
        { type: 'separator' },
        { role: 'cut', label: M.cut }, { role: 'copy', label: M.copy },
        { role: 'paste', label: M.paste }, { role: 'selectAll', label: M.selectAll },
        { type: 'separator' },
        { label: M.find, accelerator: getShortcut('find'), click: act('find') },
      ]},
      { label: M.view, submenu: [
        { label: M.reload, accelerator: getShortcut('reload'), click: act('reload') },
        { label: M.hardReload, accelerator: getShortcut('hard-reload'), click: () => reloadWinContents(ctx.focusedId, true) },
        { type: 'separator' },
        { label: M.focus, accelerator: getShortcut('toggle-focus-mode'), click: act('toggle-focus-mode') },
        { label: M.cmd, accelerator: getShortcut('cmd-palette'), click: act('cmd-palette') },
        { type: 'separator' },
        { label: M.actual, accelerator: 'CmdOrCtrl+0', click: act('zoom-reset') },
        { label: M.zoomIn, accelerator: 'CmdOrCtrl+=', click: act('zoom-in') },
        { label: M.zoomOut, accelerator: 'CmdOrCtrl+-', click: act('zoom-out') },
        { type: 'separator' },
        { label: M.launchpad, click: act('launchpad') },
        { label: M.store, click: act('store') },
      ]},
      { label: M.window, submenu: [
        { label: M.nextWin, click: act('switch-win-next') },
        { label: 'AI 插件侧边栏', click: () => toggleExtDrawer() },
        { label: M.min, ...(isMac ? { accelerator: 'CmdOrCtrl+M' } : {}), click: act('minimize') },
        { type: 'separator' },
        { label: M.fill, click: act('tile-fill') },
        { label: M.left, click: act('tile-left') },
        { label: M.right, click: act('tile-right') },
        { type: 'separator' },
        { label: M.history, click: act('history') },
        { label: M.downloads, click: act('downloads') },
        ...(isMac ? [{ type: 'separator' }, { role: 'front', label: M.front }] : []),
      ]},
    ];
    Menu.setApplicationMenu(Menu.buildFromTemplate(tpl));
    syncWinSwGlobal();
  }
  function syncViewsBackground(dark) {
    const fallbackBg = dark ? '#18191d' : '#ffffff';
    for (const t of ctx.wins.values()) {
      const bg = t.themeColor || fallbackBg;
      if (t._lastNativeBg === bg) continue;
      t._lastNativeBg = bg;
      try { if (t.view && !t.view.webContents.isDestroyed()) t.view.setBackgroundColor(bg); } catch {}
    }
  }
  function syncAllTabsTheme(dark, opts = {}) {
    for (const t of ctx.wins.values()) {
      if (!t || t._closed || t.sleeping || !t.view || t.view.webContents.isDestroyed()) continue;
      applySiteExtensions(t, opts);
      if (typeof t._samplePageBgColor === 'function') {
        clearTimeout(t._bgSampleTimer);
        t._bgSampleTimer = setTimeout(() => t._samplePageBgColor(), 40);
        clearTimeout(t._bgSampleTimer2);
        t._bgSampleTimer2 = setTimeout(() => t._samplePageBgColor(), 220);
      }
    }
  }
  function syncDockIcon(dark) {
    if (!ctx.isMac || !app.dock || typeof app.dock.setIcon !== 'function') return;
    try {
      const p = path.join(SRC_DIR, dark ? 'app-icon-dark.png' : 'app-icon-light.png');
      if (fs.existsSync(p)) {
        const img = nativeImage.createFromPath(p);
        if (img && !img.isEmpty()) app.dock.setIcon(img);
      }
    } catch (err) {
      logger.warn('pop', 'resizePopToContent failed', { error: String(err?.message || err).slice(0, 160) });
    }
  }
  function applyNativeTheme() {
    const mode = ctx.store?.settings?.theme || 'system';
    nativeTheme.themeSource = ['system', 'light', 'dark'].includes(mode) ? mode : 'system';
    const dark = nativeTheme.shouldUseDarkColors;
    syncDockIcon(dark);
    syncViewsBackground(dark);
    ctx.syncMuseTheme?.(dark);
    ctx.aiAlertOverlay?.syncTheme?.();
    syncHudTheme(dark);
    if (ctx._lastSyncedThemeDark !== dark) {
      const animateSweep = ctx._lastSyncedThemeDark !== undefined;
      ctx._lastSyncedThemeDark = dark;
      syncAllTabsTheme(dark, { animateSweep });
    }
    if (ctx.win && !ctx.win.isDestroyed()) {
      ctx.win.setBackgroundColor(dark ? '#111216' : '#e8ecf2');
      ctx.sendMain('theme-changed', { mode: nativeTheme.themeSource, dark });
    }
  }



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
    ctx.switcherView = new WebContentsView({ webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true } });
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



  // macOS-style notification banner geometry:
  // Outer WebContentsView canvas includes generous transparent padding so drop shadow fades naturally
  // with zero rectangular clipping edge. Never apply setBorderRadius on the outer WebContentsView.
  const MUSE_ALERT_CARD_W = 332;
  const MUSE_ALERT_CARD_H = 74;
  const MUSE_ALERT_PAD_X = 22;
  const MUSE_ALERT_PAD_TOP = 14;
  const MUSE_ALERT_PAD_BOTTOM = 28;
  const MUSE_ALERT_W = MUSE_ALERT_CARD_W + MUSE_ALERT_PAD_X * 2;
  const MUSE_ALERT_H = MUSE_ALERT_CARD_H + MUSE_ALERT_PAD_TOP + MUSE_ALERT_PAD_BOTTOM;
  const MUSE_ALERT_MIN_SHOW_MS = 1400;
  const MUSE_ALERT_AUTO_HIDE_MS = 8500;

  function positionMuseAlertView() {
    if (!ctx.win || ctx.win.isDestroyed() || !ctx.museAlertView) return;
    try {
      const [cw] = ctx.win.getContentSize();
      const w = Math.min(MUSE_ALERT_W, Math.max(260, cw - 8));
      // Align visible card right edge to 14px from window right edge, card top to 40px from window top
      const x = Math.max(0, Math.round(cw - w + (MUSE_ALERT_PAD_X - 14)));
      const y = Math.max(0, 40 - MUSE_ALERT_PAD_TOP);
      ctx.museAlertView.setBounds({ x, y, width: w, height: MUSE_ALERT_H });
    } catch (err) {
      logger.warn('pop', 'resizePopToContent failed', { error: String(err?.message || err).slice(0, 160) });
    }
  }
  function pushMuseAlertToDom(payload) {
    if (!ctx.museAlertView || !ctx.museAlertView.webContents || ctx.museAlertView.webContents.isDestroyed()) return;
    const dark = !!nativeTheme.shouldUseDarkColors;
    const js = `window.__pushMuseAlert&&window.__pushMuseAlert(${JSON.stringify(payload || null)},${dark ? 'true' : 'false'})`;
    ctx.museAlertView.webContents.executeJavaScript(js, true).catch(() => {});
  }
  function scheduleMuseAlertAutoHide(delayMs = MUSE_ALERT_AUTO_HIDE_MS) {
    if (ctx.museAlertTimer) { clearTimeout(ctx.museAlertTimer); ctx.museAlertTimer = null; }
    if (!ctx.museAlertVisible || ctx.museAlertHover) return;
    ctx.museAlertTimer = setTimeout(() => {
      ctx.museAlertTimer = null;
      if (ctx.museAlertHover) return;
      if (Array.isArray(ctx.museAlertQueue) && ctx.museAlertQueue.length > 0) {
        drainMuseAlertQueue();
      } else {
        hideMuseAlertOverlay({ immediate: false });
      }
    }, delayMs);
  }
  function drainMuseAlertQueue() {
    if (ctx.museAlertNextTimer) { clearTimeout(ctx.museAlertNextTimer); ctx.museAlertNextTimer = null; }
    if (!Array.isArray(ctx.museAlertQueue) || ctx.museAlertQueue.length === 0) return;
    const next = ctx.museAlertQueue.shift();
    if (!next) return;
    presentMuseAlertNow(next);
    if (ctx.museAlertQueue.length > 0) {
      ctx.museAlertNextTimer = setTimeout(() => {
        ctx.museAlertNextTimer = null;
        drainMuseAlertQueue();
      }, MUSE_ALERT_MIN_SHOW_MS);
    }
  }
  function presentMuseAlertNow(payload) {
    if (!ctx.win || ctx.win.isDestroyed() || !payload) return false;
    if (ctx.aiAlertOverlay && typeof ctx.aiAlertOverlay.pushNotice === 'function') {
      if (ctx.museAlertView) {
        try { ctx.museAlertView.setVisible(false); } catch {}
      }
      ctx.museAlertVisible = false;
      ctx.lastMuseAlertPayload = payload;
      ctx.museAlertShownAt = Date.now();
      return ctx.aiAlertOverlay.pushNotice(payload);
    }
    const v = ensureMuseAlertView();
    if (!v) return false;
    if (ctx.museAlertHideTimer) { clearTimeout(ctx.museAlertHideTimer); ctx.museAlertHideTimer = null; }
    ctx.museAlertGen = (ctx.museAlertGen || 0) + 1;
    ctx.lastMuseAlertPayload = payload;
    ctx.museAlertShownAt = Date.now();
    ctx.museAlertVisible = true;
    preserveFocusAcrossOverlayOp(() => {
      positionMuseAlertView();
      raiseSystemOverlays();
      try { v.setVisible(true); } catch {}
    }, v.webContents);
    if (ctx.museAlertReady) pushMuseAlertToDom(payload);
    scheduleMuseAlertAutoHide();
    return true;
  }
  function hideMuseAlertOverlay({ immediate = true } = {}) {
    if (ctx.museAlertTimer) { clearTimeout(ctx.museAlertTimer); ctx.museAlertTimer = null; }
    if (ctx.museAlertNextTimer) { clearTimeout(ctx.museAlertNextTimer); ctx.museAlertNextTimer = null; }
    if (ctx.museAlertHideTimer) { clearTimeout(ctx.museAlertHideTimer); ctx.museAlertHideTimer = null; }
    ctx.museAlertQueue = [];
    ctx.museAlertHover = false;
    ctx.museAlertVisible = false;
    ctx.lastMuseAlertPayload = null;
    ctx.museAlertGen = (ctx.museAlertGen || 0) + 1;
    try { ctx.aiAlertOverlay?.dismissNotices?.(); } catch {}
    const gen = ctx.museAlertGen;
    if (!ctx.museAlertView) return;
    try {
      if (ctx.museAlertView.webContents && !ctx.museAlertView.webContents.isDestroyed()) {
        ctx.museAlertView.webContents.executeJavaScript('window.__clearMuseAlert&&window.__clearMuseAlert()', true).catch(() => {});
      }
      if (immediate) {
        ctx.museAlertView.setVisible(false);
      } else {
        ctx.museAlertHideTimer = setTimeout(() => {
          ctx.museAlertHideTimer = null;
          if (ctx.museAlertGen !== gen || ctx.museAlertVisible) return;
          try { ctx.museAlertView?.setVisible(false); } catch {}
        }, 230);
      }
    } catch (err) {
      logger.warn('pop', 'resizePopToContent failed', { error: String(err?.message || err).slice(0, 160) });
    }
  }
  function ensureMuseAlertView() {
    if (!ctx.win || ctx.win.isDestroyed()) return null;
    if (ctx.museAlertView && ctx.museAlertView.webContents && !ctx.museAlertView.webContents.isDestroyed()) return ctx.museAlertView;
    ctx.museAlertView = new WebContentsView({ webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true } });
    ctx.museAlertView.setBackgroundColor('#00000000');
    const alertWc = ctx.museAlertView.webContents;
    registerNonFocusableOverlayWc(alertWc);
    alertWc.on('focus', () => { bounceFocusFromNonFocusableWc(alertWc); });
    preserveFocusAcrossOverlayOp(() => {
      try { ctx.museAlertView.setBounds({ x: 0, y: 0, width: 1, height: 1 }); } catch {}
      ctx.museAlertView.setVisible(false);
      ctx.win.contentView.addChildView(ctx.museAlertView);
    }, alertWc);
    ctx.museAlertReady = false;
    ctx.museAlertQueue = [];
    ctx.museAlertHover = false;
    const isWinAlert = process.platform === 'win32';
    const html = `<!doctype html><html><head><meta charset="utf-8"><style>
      *{box-sizing:border-box;margin:0;padding:0;user-select:none}
      html,body{width:100%;height:100%;overflow:hidden;background:transparent;font-family:-apple-system,BlinkMacSystemFont,"SF Pro Text","Segoe UI Variable","Segoe UI","PingFang SC","Microsoft YaHei UI","Microsoft YaHei",sans-serif}
      #stage{position:relative;width:100%;height:100%;padding:${MUSE_ALERT_PAD_TOP}px ${MUSE_ALERT_PAD_X}px ${MUSE_ALERT_PAD_BOTTOM}px;pointer-events:none}
      .card{position:absolute;left:${MUSE_ALERT_PAD_X}px;right:${MUSE_ALERT_PAD_X}px;top:${MUSE_ALERT_PAD_TOP}px;height:${MUSE_ALERT_CARD_H}px;
        pointer-events:auto;cursor:pointer;display:flex;align-items:center;gap:11px;padding:10px 14px;border-radius:18px;
        background:${isWinAlert ? 'rgba(248,249,253,.96)' : 'rgba(246,247,251,.78)'};
        ${isWinAlert ? '' : 'backdrop-filter:blur(34px) saturate(1.9);-webkit-backdrop-filter:blur(34px) saturate(1.9);'}
        border:0.5px solid rgba(255,255,255,.72);
        box-shadow:0 6px 16px rgba(0,0,0,.13),0 1px 4px rgba(0,0,0,.06),0 0 0 0.5px rgba(0,0,0,.06),inset 0 0.5px 0 rgba(255,255,255,.92);
        opacity:0;transform:translate3d(42px,0,0) scale(.96);
        transition:transform .28s cubic-bezier(.22,1,.36,1),opacity .2s ease}
      .card.show{opacity:1;transform:translate3d(0,0,0) scale(1)}
      .card.exit{opacity:0;transform:translate3d(38px,0,0) scale(.95);pointer-events:none;
        transition:transform .19s cubic-bezier(.4,0,1,1),opacity .16s ease}
      .card:active{transform:translate3d(0,0,0) scale(.985)}
      body.dark .card{background:${isWinAlert ? 'rgba(34,36,44,.96)' : 'rgba(36,38,46,.80)'};
        border-color:rgba(255,255,255,.18);
        box-shadow:0 8px 18px rgba(0,0,0,.40),0 2px 6px rgba(0,0,0,.24),0 0 0 0.5px rgba(0,0,0,.35),inset 0 0.5px 0 rgba(255,255,255,.16)}
      .close-x{position:absolute;top:-6px;left:-6px;width:20px;height:20px;border-radius:50%;border:0.5px solid rgba(0,0,0,.10);
        background:rgba(248,249,252,.94);color:rgba(29,29,31,.68);font-size:12px;line-height:1;display:flex;align-items:center;justify-content:center;
        cursor:pointer;opacity:0;transform:scale(.85);transition:opacity .15s ease,transform .15s ease;box-shadow:0 2px 6px rgba(0,0,0,.16)}
      .card:hover .close-x{opacity:1;transform:scale(1)}
      .close-x:hover{background:#fff;color:#1d1d1f}
      body.dark .close-x{background:rgba(52,54,64,.96);color:rgba(245,245,247,.78);border-color:rgba(255,255,255,.16)}
      body.dark .close-x:hover{background:rgba(68,70,82,1);color:#fff}
      .ic{width:38px;height:38px;border-radius:11px;overflow:hidden;flex:none;display:flex;align-items:center;justify-content:center;
        background:linear-gradient(135deg,#06b6d4,#6366f1);color:#fff;font-weight:700;font-size:15px;
        box-shadow:0 2px 8px rgba(0,0,0,.14)}
      .ic img{width:100%;height:100%;object-fit:cover;display:block}
      .txt{flex:1;min-width:0;display:flex;flex-direction:column;gap:2.5px}
      .head{display:flex;align-items:center;justify-content:space-between;gap:6px}
      .name-wrap{display:flex;align-items:center;gap:6px;min-width:0}
      .name{font-weight:600;color:#1d1d1f;font-size:13px;line-height:1.2;letter-spacing:-0.01em}
      body.dark .name{color:#f5f5f7}
      .pill{font-size:10px;font-weight:600;padding:1px 6px;border-radius:999px;background:rgba(0,0,0,.065);color:rgba(29,29,31,.72);white-space:nowrap}
      body.dark .pill{background:rgba(255,255,255,.12);color:rgba(245,245,247,.82)}
      .time{font-size:11px;color:rgba(29,29,31,.46);flex:none}
      body.dark .time{color:rgba(245,245,247,.50)}
      .body{font-size:12.5px;line-height:1.36;color:rgba(29,29,31,.88);display:-webkit-box;-webkit-line-clamp:2;overflow:hidden;-webkit-box-orient:vertical;word-break:break-word}
      body.dark .body{color:rgba(245,245,247,.88)}
    </style></head><body><div id="stage"></div><script>
      const stage = document.getElementById('stage');
      let swapTimer = null;
      function dismissExisting() {
        const oldCards = stage.querySelectorAll('.card:not(.exit)');
        oldCards.forEach(old => {
          old.classList.remove('show');
          old.classList.add('exit');
          setTimeout(() => { try { old.remove(); } catch {} }, 210);
        });
        return oldCards.length > 0;
      }
      function mountCard(d) {
        const card = document.createElement('div');
        card.className = 'card';
        const closeBtn = document.createElement('button');
        closeBtn.type = 'button';
        closeBtn.className = 'close-x';
        closeBtn.textContent = '×';
        const srcType = d.source === 'agent' ? 'agent' : 'muse';
        const emitEvt = (act) => {
          try { console.debug('__PANVO_MUSE_ALERT__:' + JSON.stringify({ act, source: srcType })); } catch {}
        };
        closeBtn.addEventListener('click', e => {
          e.stopPropagation();
          emitEvt('close');
        });
        const ic = document.createElement('div');
        ic.className = 'ic';
        const senderName = String(d.senderName || (srcType === 'agent' ? 'Panvo' : 'Muse'));
        if (typeof d.avatarSrc === 'string' && d.avatarSrc.startsWith('data:image/')) {
          const img = document.createElement('img');
          img.src = d.avatarSrc;
          img.alt = senderName;
          ic.appendChild(img);
        } else {
          ic.textContent = String(d.fallbackChar || senderName.slice(0, 1).toUpperCase() || 'M');
        }
        const txt = document.createElement('div');
        txt.className = 'txt';
        const head = document.createElement('div');
        head.className = 'head';
        const nw = document.createElement('span');
        nw.className = 'name-wrap';
        const name = document.createElement('span');
        name.className = 'name';
        name.textContent = senderName;
        const pill = document.createElement('span');
        pill.className = 'pill';
        const n = Number.isFinite(Number(d.unreadCount)) ? Math.max(0, Math.floor(Number(d.unreadCount))) : 0;
        pill.textContent = d.reason === 'error' ? '任务异常' : (d.reason === 'task_done' ? '任务完成' : (n > 1 ? Math.min(999, n) + ' 条未读' : (n === 1 ? '1 条未读' : '新消息')));
        nw.appendChild(name);
        nw.appendChild(pill);
        const tm = document.createElement('span');
        tm.className = 'time';
        tm.textContent = '刚刚';
        head.appendChild(nw);
        head.appendChild(tm);
        const body = document.createElement('div');
        body.className = 'body';
        body.textContent = String(d.body || '收到新消息');
        txt.appendChild(head);
        txt.appendChild(body);
        card.appendChild(closeBtn);
        card.appendChild(ic);
        card.appendChild(txt);
        card.addEventListener('click', () => emitEvt('open'));
        card.addEventListener('mouseenter', () => emitEvt('hover-in'));
        card.addEventListener('mouseleave', () => emitEvt('hover-out'));
        stage.appendChild(card);
        requestAnimationFrame(() => requestAnimationFrame(() => card.classList.add('show')));
      }
      window.__pushMuseAlert = (d, dark) => {
        document.body.classList.toggle('dark', !!dark);
        if (swapTimer) { clearTimeout(swapTimer); swapTimer = null; }
        const hadOld = dismissExisting();
        if (!d) return;
        if (hadOld) {
          swapTimer = setTimeout(() => { swapTimer = null; mountCard(d); }, 85);
        } else {
          mountCard(d);
        }
      };
      window.__clearMuseAlert = () => {
        if (swapTimer) { clearTimeout(swapTimer); swapTimer = null; }
        dismissExisting();
      };
    </script></body></html>`;
    const awc = ctx.museAlertView.webContents;
    awc.on('focus', () => {
      // Notification toast has no text input; immediately bounce focus back so typing is never interrupted.
      setImmediate(() => {
        try {
          if (!awc.isDestroyed() && awc.isFocused?.()) restoreUserFocusTarget(null, awc);
        } catch {}
      });
    });
    const dispatchMuseAlertAction = (act, source = 'muse') => {
      if (act === 'close') {
        hideMuseAlertOverlay({ immediate: false });
      } else if (act === 'open') {
        hideMuseAlertOverlay({ immediate: true });
        if (source === 'agent') {
          try { ctx.openAgentPanel?.(); } catch {}
        } else {
          try { ctx.toggleExtDrawer?.({ forceOpen: true }); } catch {}
        }
      } else if (act === 'hover-in') {
        ctx.museAlertHover = true;
        if (ctx.museAlertTimer) { clearTimeout(ctx.museAlertTimer); ctx.museAlertTimer = null; }
      } else if (act === 'hover-out') {
        ctx.museAlertHover = false;
        scheduleMuseAlertAutoHide(4500);
      }
    };
    awc.on('console-message', (e, _lvl, legacyMsg) => {
      const msg = typeof legacyMsg === 'string' ? legacyMsg : String(e?.message || '');
      if (!msg.startsWith('__PANVO_MUSE_ALERT__:')) return;
      try {
        const parsed = JSON.parse(msg.slice('__PANVO_MUSE_ALERT__:'.length));
        dispatchMuseAlertAction(parsed.act, parsed.source || 'muse');
      } catch {}
    });
    awc.on('will-navigate', (e, url) => {
      e.preventDefault();
      const src = ctx.lastMuseAlertPayload?.source === 'agent' ? 'agent' : 'muse';
      if (url === 'panvo-muse-alert://close') dispatchMuseAlertAction('close', src);
      else if (url === 'panvo-muse-alert://open') dispatchMuseAlertAction('open', src);
      else if (url === 'panvo-muse-alert://hover-in') dispatchMuseAlertAction('hover-in', src);
      else if (url === 'panvo-muse-alert://hover-out') dispatchMuseAlertAction('hover-out', src);
    });
    awc.once('did-finish-load', () => {
      ctx.museAlertReady = true;
      if (ctx.museAlertVisible && ctx.lastMuseAlertPayload) pushMuseAlertToDom(ctx.lastMuseAlertPayload);
    });
    awc.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(html)).catch(warnErr('overlay', 'museAlertView loadURL failed'));
    return ctx.museAlertView;
  }
  function showMuseAlertOverlay(payload) {
    if (!ctx.win || ctx.win.isDestroyed() || !payload) return { ok: false };
    ensureMuseAlertView();
    if (!Array.isArray(ctx.museAlertQueue)) ctx.museAlertQueue = [];
    const now = Date.now();
    const elapsed = ctx.museAlertVisible ? (now - (ctx.museAlertShownAt || 0)) : Infinity;
    if (ctx.museAlertVisible && (elapsed < MUSE_ALERT_MIN_SHOW_MS || ctx.museAlertQueue.length > 0)) {
      ctx.museAlertQueue.push(payload);
      if (ctx.museAlertQueue.length > 6) ctx.museAlertQueue.splice(0, ctx.museAlertQueue.length - 6);
      if (!ctx.museAlertNextTimer) {
        const waitMs = Math.max(120, MUSE_ALERT_MIN_SHOW_MS - elapsed);
        ctx.museAlertNextTimer = setTimeout(() => {
          ctx.museAlertNextTimer = null;
          drainMuseAlertQueue();
        }, waitMs);
      }
      return { ok: true, queued: true };
    }
    const ok = presentMuseAlertNow(payload);
    return { ok };
  }



  function ensureThemeSweepView() {
    if (!ctx.win || ctx.win.isDestroyed()) return null;
    cancelOverlayRecycle('themeSweepView');
    if (ctx.themeSweepView && !ctx.themeSweepView.webContents.isDestroyed()) return ctx.themeSweepView;
    ctx.themeSweepReady = false;
    ctx.themeSweepVisible = false;
    ctx.themeSweepView = new WebContentsView({ webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true } });
    ctx.themeSweepView.setBackgroundColor('#00000000');
    ctx.win.contentView.addChildView(ctx.themeSweepView);
    ctx.themeSweepView.setVisible(false);
    try { ctx.themeSweepView.setBounds({ x: 0, y: 0, width: 0, height: 0 }); } catch {}
    const wc = ctx.themeSweepView.webContents;
    wc.on('will-navigate', (e, url) => {
      e.preventDefault();
      if (String(url || '').startsWith('panvo-sweep://done')) stopThemeSweep();
    });
    wc.on('before-input-event', (_e, input) => {
      if (input?.type === 'keyDown' && ctx.themeSweepVisible) stopThemeSweep();
    });
    wc.on('input-event', (_e, ev) => {
      if (ctx.themeSweepVisible && (ev?.type === 'mouseDown' || ev?.type === 'mouseWheel')) stopThemeSweep();
    });
    const html = `<!doctype html><html><head><meta charset="utf-8"><style>
      *{box-sizing:border-box;margin:0;padding:0;user-select:none;pointer-events:none}
      html,body{width:100%;height:100%;overflow:hidden;background:transparent}
      canvas{position:fixed;inset:0;width:100%;height:100%;display:block}
    </style></head><body><canvas id="c"></canvas><script>
      const cv = document.getElementById('c');
      let rafId = 0, glCtx = null, mode = 'none', born = performance.now(), hue = Math.random() * 0.4;
      function initGl() {
        if (mode !== 'none') return mode;
        const gl = cv.getContext('webgl', { alpha: true, antialias: false, premultipliedAlpha: true });
        if (gl) {
          const vs = 'attribute vec2 a;void main(){gl_Position=vec4(a,0.0,1.0);}';
          const fs = 'precision mediump float;uniform vec2 uRes;uniform float uTime;uniform float uProgress;uniform float uAlpha;uniform float uTight;uniform vec2 uTravel;uniform vec2 uOrigin;uniform float uDusk;uniform float uTones;uniform float uHue;uniform float uBrightness;uniform float uSwell;uniform float uCurve;uniform float uCenter;uniform vec3 uPalA;uniform vec3 uPalB;uniform vec3 uPalC;uniform vec3 uPalD;\\n#define PI 3.14159265359\\nvec3 pal(float t){return uPalA+uPalB*cos(2.0*PI*(uPalC*t+uPalD));}vec4 dusked(vec4 c){if(uDusk<=0.0)return c;vec2 at=vec2(gl_FragCoord.x,uRes.y-gl_FragCoord.y);float near=exp(-distance(at,uOrigin)/(0.45*min(uRes.x,uRes.y)));return vec4(c.rgb,c.a+(1.0-c.a)*uDusk*(1.0-near));}void main(){vec2 uv=gl_FragCoord.xy/uRes;vec2 s=vec2(uv.x,1.0-uv.y);float pos=uTravel.x+uProgress*(uTravel.y-uTravel.x);float cross=s.x;float axis=s.y;float shape=uRes.y/uRes.x;float c=(cross-uCenter)/0.5;float cc=clamp(c,-1.0,1.0);float d=axis-pos+uCurve*cc*cc;float bend=2.0*uCurve*cc/0.5*(1.0-smoothstep(1.0,1.5,abs(c)))*shape;d/=sqrt(1.0+bend*bend);float band=exp(-d*d*uTight);float slope=-2.0*d*uTight*band;vec3 N=normalize(vec3(0.0,-slope*0.18,1.0));float behind=max(-d,0.0);float trail=smoothstep(0.0,0.08,behind)*(1.0-smoothstep(0.12,0.65,behind))*0.10;float halo=exp(-d*d*2.5)*0.05*4.0*uProgress*(1.0-uProgress);float intensity=clamp(max(band,trail)+halo*(1.0-band),0.0,1.0);float ripple=sin(cross*12.0+uv.y*3.0+uTime*0.40)*0.015;float t=N.y*0.08+uv.y*0.90+cross*0.16+ripple+uHue+uTime*0.04;t+=uTones*(d*2.4+sin(cross*2.0*PI*2.0+uTime*0.30)*0.14+sin(cross*2.0*PI*5.0-uTime*0.22)*0.06);float near=mix(0.18,0.05,clamp(uTones,0.0,1.0));vec3 col=(pal(t)*0.50+pal(t-near)*0.25+pal(t+near)*0.25)*uBrightness;vec3 H=normalize(normalize(vec3(0.35,0.55,0.9))+vec3(0.0,0.0,1.0));float fresnel=pow(1.0-clamp(N.z,0.0,1.0),3.0);float spec=pow(clamp(dot(N,H),0.0,1.0),80.0);float entry=mix(0.2,1.0,4.0*uProgress*(1.0-uProgress));float bodyA=intensity*uAlpha*entry;float high=band*uAlpha*entry*uSwell;vec3 emit=(col*fresnel*0.55+vec3(spec)*1.1)*high;gl_FragColor=dusked(vec4(col*bodyA+emit,min(bodyA+(fresnel*0.4+spec*0.9)*high,1.0)));}';
          const compile = (type, src) => { const sh = gl.createShader(type); if (!sh) return null; gl.shaderSource(sh, src); gl.compileShader(sh); return gl.getShaderParameter(sh, gl.COMPILE_STATUS) ? sh : null; };
          const vsh = compile(gl.VERTEX_SHADER, vs), fsh = compile(gl.FRAGMENT_SHADER, fs), prog = gl.createProgram();
          if (vsh && fsh && prog) {
            gl.attachShader(prog, vsh); gl.attachShader(prog, fsh); gl.linkProgram(prog);
            if (gl.getProgramParameter(prog, gl.LINK_STATUS)) {
              gl.useProgram(prog);
              gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
              gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1,-1,1,-1,-1,1,1,1]), gl.STATIC_DRAW);
              const loc = gl.getAttribLocation(prog, 'a'); gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
              const at = {};
              for (const n of ['uRes','uTime','uProgress','uAlpha','uTight','uTravel','uOrigin','uDusk','uTones','uHue','uBrightness','uSwell','uCurve','uCenter','uPalA','uPalB','uPalC','uPalD']) at[n] = gl.getUniformLocation(prog, n);
              glCtx = { gl, at };
              mode = 'webgl';
              return mode;
            }
          }
        }
        const c2d = cv.getContext('2d');
        if (c2d) { glCtx = { c2d }; mode = '2d'; return mode; }
        return 'none';
      }
      window.__stopThemeSweep = () => {
        if (rafId) { cancelAnimationFrame(rafId); rafId = 0; }
        if (mode === 'webgl' && glCtx?.gl) { glCtx.gl.clearColor(0,0,0,0); glCtx.gl.clear(glCtx.gl.COLOR_BUFFER_BIT); }
        else if (mode === '2d' && glCtx?.c2d) { glCtx.c2d.clearRect(0, 0, cv.width, cv.height); }
      };
      window.__playThemeSweep = (cfg) => {
        window.__stopThemeSweep();
        const m = initGl();
        if (m === 'none') { location.href = 'panvo-sweep://done'; return false; }
        const S = Object.assign({ gather: 220, run: 950, release: 160, ramp: 110, peek: 0.08, tight: 28, curve: 0.12, alpha: 1.05, brightness: 1.15, dim: 1.15, swell: 0.15, tones: 0, dusk: 0.06 }, cfg?.turn || {});
        const pal = cfg?.palette || (cfg?.dark
          ? { a: [0.6845,0.4668,0.5485], b: [0.3523,0.3275,0.4449], c: [0.5,0.5,0.5], d: [0.8777,0.2144,0.525] }
          : { a: [0.2145,0.5587,0.8347], b: [0.258,0.2285,0.173], c: [0.5,0.5,0.5], d: [0.3511,0.9302,0.6401] });
        const cl = (v, lo = 0, hi = 1) => Math.min(hi, Math.max(lo, v));
        const smooth = t => t * t * (3 - 2 * t);
        const W = Math.max(1, Number(cfg?.width) || window.innerWidth || 1280);
        const H = Math.max(1, Number(cfg?.height) || window.innerHeight || 800);
        const dpr = Math.min(2, window.devicePixelRatio || 1);
        const ox = typeof cfg?.ox === 'number' ? cfg.ox : W - 60;
        const oy = typeof cfg?.oy === 'number' ? cfg.oy : 20;
        const center = cl(ox / W);
        const tail = Math.max(0.2, Math.sqrt(4.6 / S.tight));
        const travel = { start: -0.2, end: 1 + tail + S.curve };
        cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr);
        if (m === 'webgl') {
          const { gl, at } = glCtx;
          gl.viewport(0, 0, cv.width, cv.height);
          gl.uniform2f(at.uRes, cv.width, cv.height);
          gl.uniform1f(at.uTight, S.tight);
          gl.uniform2f(at.uTravel, travel.start, travel.end);
          gl.uniform1f(at.uHue, hue);
          gl.uniform1f(at.uBrightness, cfg?.dark ? S.dim : S.brightness);
          gl.uniform1f(at.uSwell, S.swell);
          gl.uniform1f(at.uCurve, S.curve);
          gl.uniform1f(at.uCenter, center);
          gl.uniform2f(at.uOrigin, ox * dpr, oy * dpr);
          gl.uniform1f(at.uTones, S.tones);
          gl.uniform3f(at.uPalA, pal.a[0], pal.a[1], pal.a[2]);
          gl.uniform3f(at.uPalB, pal.b[0], pal.b[1], pal.b[2]);
          gl.uniform3f(at.uPalC, pal.c[0], pal.c[1], pal.c[2]);
          gl.uniform3f(at.uPalD, pal.d[0], pal.d[1], pal.d[2]);
          gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
        }
        let phase = 'waiting', runAt = 0, rampFrom = 1, breakFrom = 1;
        let st = { gather: 0, progress: 0, strength: 0 };
        const began = performance.now();
        const step = (time) => {
          let { gather, progress, strength } = st;
          if (phase === 'waiting') {
            const pull = cl((time - began) / S.gather);
            gather = smooth(pull) * pull;
            strength = smooth(pull);
            progress = S.peek * smooth(pull);
            if (pull >= 1) { phase = 'run'; runAt = time; rampFrom = strength; breakFrom = gather; }
          } else {
            const since = time - runAt;
            const k = cl(since / S.run);
            const go = Math.max(0, 1 - since / S.release) ** 2;
            gather = breakFrom * go;
            progress = S.peek + (1 - S.peek) * (1 - (1 - k) ** 2.4);
            strength = ((1 - k) ** 1.2) * (rampFrom + (1 - rampFrom) * smooth(cl(since / S.ramp)));
            if (k >= 1) {
              window.__stopThemeSweep();
              location.href = 'panvo-sweep://done';
              return;
            }
          }
          st = { gather, progress, strength };
          if (m === 'webgl') {
            const { gl, at } = glCtx;
            gl.uniform1f(at.uTime, (time - born) / 1000);
            gl.uniform1f(at.uProgress, progress);
            gl.uniform1f(at.uAlpha, cl(strength * S.alpha, 0, 1.5));
            gl.uniform1f(at.uDusk, cl(S.dusk) * cl(gather));
            gl.clear(gl.COLOR_BUFFER_BIT);
            gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
          } else {
            const c2d = glCtx.c2d;
            c2d.clearRect(0, 0, cv.width, cv.height);
            const pos = (travel.start + progress * (travel.end - travel.start)) * cv.height;
            const bandH = cv.height * 0.28;
            const a = cl(strength * 0.42, 0, 0.55);
            const grad = c2d.createLinearGradient(0, pos - bandH, 0, pos + bandH);
            const rgb = cfg?.dark ? '156,118,245' : '96,178,255';
            grad.addColorStop(0, 'rgba(' + rgb + ',0)');
            grad.addColorStop(0.5, 'rgba(' + rgb + ',' + a.toFixed(3) + ')');
            grad.addColorStop(1, 'rgba(' + rgb + ',0)');
            c2d.fillStyle = grad;
            c2d.fillRect(0, 0, cv.width, cv.height);
          }
          rafId = requestAnimationFrame(step);
        };
        rafId = requestAnimationFrame(step);
        return true;
      };
    </script></body></html>`;
    wc.once('did-finish-load', () => { ctx.themeSweepReady = true; });
    wc.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(html)).catch(warnErr('overlay', 'themeSweepView loadURL failed'));
    return ctx.themeSweepView;
  }
  function stopThemeSweep() {
    if (ctx.themeSweepTimer) { clearTimeout(ctx.themeSweepTimer); ctx.themeSweepTimer = null; }
    ctx.themeSweepVisible = false;
    const sv = ctx.themeSweepView;
    if (!sv) return;
    try {
      if (sv.webContents && !sv.webContents.isDestroyed()) {
        sv.webContents.executeJavaScript('window.__stopThemeSweep && window.__stopThemeSweep()').catch(() => {});
      }
    } catch {}
    try { sv.setVisible(false); } catch {}
    try { sv.setBounds({ x: 0, y: 0, width: 0, height: 0 }); } catch {}
    scheduleOverlayRecycle('themeSweepView', 15000, () => !ctx.themeSweepVisible, () => {
      ctx.themeSweepReady = false;
      ctx.themeSweepVisible = false;
    });
  }
  function playThemeSweep(payload = {}) {
    if (!ctx.win || ctx.win.isDestroyed()) return { ok: false };
    const sv = ensureThemeSweepView();
    if (!sv || !ctx.themeSweepReady || !sv.webContents || sv.webContents.isDestroyed()) return { ok: false };
    try {
      const cb = ctx.win.getContentBounds();
      const w = Math.max(1, Math.round(cb.width));
      const h = Math.max(1, Math.round(cb.height));
      const cfg = { ...(payload || {}), width: w, height: h };
      sv.setBounds({ x: 0, y: 0, width: w, height: h });
      raiseSystemOverlays();
      sv.setVisible(true);
      ctx.themeSweepVisible = true;
      const gather = Math.max(60, Number(cfg?.turn?.gather) || 220);
      const run = Math.max(200, Number(cfg?.turn?.run) || 950);
      if (ctx.themeSweepTimer) clearTimeout(ctx.themeSweepTimer);
      ctx.themeSweepTimer = setTimeout(() => { ctx.themeSweepTimer = null; stopThemeSweep(); }, gather + run + 260);
      ctx.themeSweepTimer?.unref?.();
      sv.webContents.executeJavaScript(`Boolean(window.__playThemeSweep && window.__playThemeSweep(${JSON.stringify(cfg)}))`)
        .then(started => { if (!started) stopThemeSweep(); })
        .catch((err) => { warnErr('overlay', 'playThemeSweep failed')(err); stopThemeSweep(); });
      return { ok: true };
    } catch (err) {
      warnErr('overlay', 'playThemeSweep error')(err);
      stopThemeSweep();
      return { ok: false };
    }
  }

  Object.assign(ctx, { winsByWcId, cancelBgThrottle, scheduleBgThrottle, cancelOverlayRecycle, scheduleOverlayRecycle, startEdgeGuideLoop, handleWinTopHover, setWinFullscreenActive, openCtxMenuView, closeCtxMenuView, syncAiDrawerView, closeAiDrawerView, showResizeVeilView, hideResizeVeilView, notifyResizeVeilViewport, showCopyToast, cancelPendingCopyToast, isMobileActive, calcAiPipZoom, applyInstantFit, applyAutoFit, applySiteExtensions, createWin, markTabHiddenGateway, closeWin, reloadWinContents, setZoom, createWindow, openDevToolsForWebContents, syncDevToolsExtensions, buildDevToolsExtensionInfos, initFindView, closeFindView, findHTML, initPopView, closePopView, popHTML, resizePopToContent, closeExtPopupView, dismissExtPopupView, openExtPopupView, findMuseExtension, ensureCmdChannelView, teardownCmdChannelView, recreateCmdChannelView, isMuseGatewayLocked, prewarmMuseDrawer, toggleExtDrawer, openMuseDrawer, getMuseExtensionAuthStatus, triggerMuseAuthSync, isMuseDrawerSignedIn, isMuseWebWindowSignedIn, stopMuseShellLoginPoll, getMuseDrawerWidth, getMuseDrawerBounds, setMuseOrbActivity, syncMuseLanguage, applyMuseUiConfig, sendContextToMuse, raiseSystemOverlays, preserveFocusAcrossOverlayOp, withOverlayFocusPreservedAsync, restoreUserFocusTarget, captureActiveUserFocusWc, registerNonFocusableOverlayWc, bounceFocusFromNonFocusableWc, applyReaderMode, startEdgeGuide, buildMenu, syncViewsBackground, syncAllTabsTheme, syncDockIcon, applyNativeTheme, resolveAutoBrowseMode, syncAutoBrowseMode, fileUrlToDataUrl, ensureSwitcherView, ensureMuseAlertView, showMuseAlertOverlay, hideMuseAlertOverlay, stopSwitcherModWatch, ensureThemeSweepView, playThemeSweep, stopThemeSweep, matchAccelerator });
}

module.exports = { initWindows, resolveWinWindowIcon, CONNECT_TIMEOUT_MS, describeLoadError, buildErrorPageHtml, classifyWindowOpen, formatLinkPreviewUrl, estimateLinkPreviewWidth, shouldDetachDebuggerForUrl, isAuthUrl, isCrossSiteAuthOrPay, createMuseUnreadTracker, diffMuseAppendedMessages };

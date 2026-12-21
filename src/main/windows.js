'use strict';
const { app, BrowserWindow, WebContentsView, webFrameMain, session, Menu, MenuItem, shell, clipboard, screen, nativeImage, nativeTheme, ShareMenu, Notification } = require('electron');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const { fileURLToPath } = require('url');
const { AI_PARTITION } = require('./mcp');
const { sanitizePopHtml } = require('./utils');
const { normHostOf, rootDomainOf } = require('../shared/site-key');
const { CMD_HOST, getLocalCmdBootTag, getLocalCmdBootAt, getLocalCmdPort, isLocalCmdUrl, isLocalCmdLoopbackUrl, getLocalCmdRedirectUrl, startLocalCmdServer } = require('./local-cmd');
const { showMuseHud, showMuseTakeoverHud, hideMuseHud, syncAiPipWheelGuard, isCdpInputActive, syncMuseHudOnLoad, refreshAllMuseHuds, clearMuseHudTimer, getMuseAvatarDataUrl, resolveAvatarByKey } = require('./muse-hud');
const logger = require('./logger');

const SRC_DIR = path.join(__dirname, '..');
const CONNECT_TIMEOUT_MS = 15000;

function normalizeMuseMessageText(raw) {
  return String(raw || '').replace(/\s+/g, ' ').trim();
}

function diffMuseAppendedMessages(prevSeq, curSeq) {
  const prev = Array.isArray(prevSeq) ? prevSeq : [];
  const cur = Array.isArray(curSeq) ? curSeq : [];
  if (!cur.length) return [];
  if (!prev.length) return cur.slice();
  const maxK = Math.min(prev.length, cur.length);
  for (let k = maxK; k >= 1; k--) {
    let ok = true;
    for (let i = 0; i < k; i++) {
      if (prev[prev.length - k + i] !== cur[i]) { ok = false; break; }
    }
    if (ok) return cur.slice(k);
  }
  if (cur.length > prev.length) return cur.slice(prev.length);
  if (cur.length === 1 && cur[0] !== prev[prev.length - 1]) return cur.slice();
  return [];
}

function createMuseUnreadTracker() {
  let seeded = false;
  let isPrewarm = false;
  let baseline = [];
  let busyStartSeq = null;
  let unreadCount = 0;
  let pendingSig = '';
  let pendingMsgs = [];
  let pendingStableTicks = 0;
  let lastActiveTasks = 0;
  let lastMsgCommitAt = 0;

  return {
    getUnreadCount() {
      return unreadCount;
    },
    beginMinimize({ prewarm = false } = {}) {
      seeded = false;
      isPrewarm = Boolean(prewarm);
      baseline = [];
      busyStartSeq = null;
      pendingSig = '';
      pendingMsgs = [];
      pendingStableTicks = 0;
      lastActiveTasks = 0;
      if (isPrewarm) unreadCount = 0;
    },
    reset() {
      seeded = false;
      isPrewarm = false;
      baseline = [];
      busyStartSeq = null;
      unreadCount = 0;
      pendingSig = '';
      pendingMsgs = [];
      pendingStableTicks = 0;
      lastActiveTasks = 0;
      lastMsgCommitAt = 0;
    },
    observe({ messages = [], busy = false, activeTasks = 0, now = Date.now() } = {}) {
      const cur = (Array.isArray(messages) ? messages : [])
        .map(normalizeMuseMessageText)
        .filter(t => t.length >= 2)
        .slice(-12);
      const liveTasks = Math.max(0, Number(activeTasks) || 0);
      const taskJustFinished = lastActiveTasks > 0 && liveTasks === 0;
      lastActiveTasks = liveTasks;
      const effBusy = Boolean(busy) || liveTasks > 0;

      if (!seeded) {
        if (isPrewarm) {
          // Cold-start prewarm: wait until idle & rendered, then silently seed baseline (never notify on history)
          if (effBusy) return { unreadCount, delta: 0, notify: null };
          const sig = cur.join('\u0001');
          if (sig !== pendingSig) {
            pendingSig = sig;
            pendingStableTicks = 1;
            return { unreadCount, delta: 0, notify: null };
          }
          pendingStableTicks++;
          if (pendingStableTicks >= 2) {
            baseline = cur.slice();
            seeded = true;
            pendingSig = '';
            pendingStableTicks = 0;
          }
          return { unreadCount, delta: 0, notify: null };
        }
        if (effBusy) {
          // User minimized right while Muse was already replying: capture pre-reply baseline so the finished reply counts as +1
          if (busyStartSeq === null) {
            busyStartSeq = cur.slice();
          } else if (cur.length > busyStartSeq.length) {
            baseline = busyStartSeq.slice();
            seeded = true;
            busyStartSeq = null;
          } else if (
            cur.length > 0
            && cur.length === busyStartSeq.length
            && cur[cur.length - 1] !== busyStartSeq[busyStartSeq.length - 1]
          ) {
            baseline = busyStartSeq.slice(0, -1);
            seeded = true;
            busyStartSeq = null;
          }
          return { unreadCount, delta: 0, notify: null };
        }
        if (busyStartSeq !== null) {
          // Finished replying between minimize and first idle tick
          const lastChanged = cur.length > 0
            && cur.length === busyStartSeq.length
            && cur[cur.length - 1] !== busyStartSeq[busyStartSeq.length - 1];
          baseline = lastChanged ? busyStartSeq.slice(0, -1) : busyStartSeq.slice();
          seeded = true;
          busyStartSeq = null;
          // Fall through to evaluate `cur` against `baseline`
        } else {
          baseline = cur.slice();
          seeded = true;
          return { unreadCount, delta: 0, notify: null };
        }
      }

      if (!cur.length) {
        if (taskJustFinished && !isPrewarm && now - lastMsgCommitAt > 3000) {
          return { unreadCount, delta: 0, notify: { reason: 'task_done', delta: 0, unreadCount, preview: '' } };
        }
        return { unreadCount, delta: 0, notify: null };
      }

      const appended = diffMuseAppendedMessages(baseline, cur);
      if (!appended.length) {
        pendingSig = '';
        pendingMsgs = [];
        pendingStableTicks = 0;
        if (taskJustFinished && !isPrewarm && now - lastMsgCommitAt > 3000) {
          return { unreadCount, delta: 0, notify: { reason: 'task_done', delta: 0, unreadCount, preview: cur[cur.length - 1] || '' } };
        }
        return { unreadCount, delta: 0, notify: null };
      }

      if (effBusy) {
        // Still streaming / running browser task: wait until settled before counting or notifying
        pendingSig = appended.join('\u0001');
        pendingMsgs = appended;
        pendingStableTicks = 0;
        return { unreadCount, delta: 0, notify: null };
      }

      const sig = appended.join('\u0001');
      if (sig === pendingSig) {
        pendingStableTicks++;
      } else {
        pendingSig = sig;
        pendingMsgs = appended;
        pendingStableTicks = 1;
      }

      if (pendingStableTicks < 2) {
        return { unreadCount, delta: 0, notify: null };
      }

      const delta = pendingMsgs.length;
      const preview = pendingMsgs[pendingMsgs.length - 1] || '';
      baseline = cur.slice();
      unreadCount = Math.min(999, unreadCount + delta);
      pendingSig = '';
      pendingMsgs = [];
      pendingStableTicks = 0;
      lastMsgCommitAt = now;
      return {
        unreadCount,
        delta,
        notify: {
          reason: taskJustFinished ? 'task_done' : 'message',
          delta,
          unreadCount,
          preview,
        },
      };
    },
  };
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
    info.showProxyBtn ? '<a class="sec" href="panvo-sys://open-proxy-settings">网络与代理设置</a>' : '',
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

function initWindows(ctx) {
  const winsByWcId = new Map();
  let htmlFsEnteredAt = 0;
  let htmlFsApplyTimers = [];
  let htmlFsWatchTimer = null;
  let htmlFsWatchChecking = false;
  function clearHtmlFsTimers() {
    for (const tm of htmlFsApplyTimers) clearTimeout(tm);
    htmlFsApplyTimers = [];
    if (htmlFsWatchTimer) { clearInterval(htmlFsWatchTimer); htmlFsWatchTimer = null; }
    htmlFsWatchChecking = false;
  }
  function checkHtmlFsAlive(id, forceExitIfStillFs = false) {
    if (!id || ctx.htmlFsId !== id || htmlFsWatchChecking) return;
    const t = ctx.wins.get(id);
    const wc = t?.view?.webContents;
    if (!t || !wc || wc.isDestroyed()) { exitHtmlFullscreen(id, { reason: 'missing-view' }); return; }
    htmlFsWatchChecking = true;
    wc.executeJavaScript('Boolean(document.fullscreenElement || document.webkitFullscreenElement)')
      .then(inDomFs => {
        htmlFsWatchChecking = false;
        if (ctx.htmlFsId !== id) return;
        if (!inDomFs && (Date.now() - htmlFsEnteredAt > 600 || forceExitIfStillFs)) {
          exitHtmlFullscreen(id, { reason: 'dom-fs-ended' });
        } else if (inDomFs && forceExitIfStillFs) {
          ctx.exitHtmlFsInView(t);
          setTimeout(() => checkHtmlFsAlive(id, false), 180);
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
    if (wasActive || !id) {
      ctx.htmlFsId = null;
      clearHtmlFsTimers();
    }
    ctx.lastWinOrderKey = '';
    ctx.viewsHidden = false;
    const t = ctx.wins.get(targetId);
    if (t && t.view && !t.view.webContents.isDestroyed()) {
      try { t.view.setBorderRadius(12); } catch {}
      if (t._preFsBounds && t._preFsBounds.width >= 100 && t._preFsBounds.height >= 80) {
        try { t.view.setBounds(t._preFsBounds); } catch {}
      }
      t._preFsBounds = null;
      t.bounds = null;
      if (opts.exitDom) ctx.exitHtmlFsInView(t);
    }
    ctx.sendMain('html-fullscreen', { id: targetId, full: false });
    if (!opts.fromLeaveWinFs && ctx.win && !ctx.win.isDestroyed() && ctx.win.isFullScreen() && !ctx.winWasFullScreenBeforeHtmlFs) {
      ctx.winWasFullScreenBeforeHtmlFs = false;
      ctx.win.setFullScreen(false);
    } else {
      ctx.winWasFullScreenBeforeHtmlFs = false;
    }
    ctx.sendMain('relayout');
    setTimeout(() => ctx.sendMain('relayout'), 80);
    setTimeout(() => ctx.sendMain('relayout'), 260);
    setTimeout(() => ctx.sendMain('relayout'), 600);
  }

  function isMobileActive(t, pref) {
    const p = pref || ctx.getWinSitePref(t);
    if (t?.aiManaged) return p.browseMode === 'mobile';
    return p.browseMode === 'mobile' || (p.browseMode === 'auto' && t?.autoMode === 'mobile');
  }
  function calcAiPipZoom(t, availW) {
    const w = Math.max(120, Number(availW || t?.bounds?.width || 240));
    const basePipZoom = Math.max(0.24, Math.min(0.36, +(w / 760).toFixed(3)));
    if (t && t.pipContentW && t.pipContentW > 300 && t.pipContentW * basePipZoom > w + 8) {
      return Math.max(0.18, Math.min(basePipZoom, +((w - 2) / t.pipContentW).toFixed(3)));
    }
    return basePipZoom;
  }
  function applyInstantFit(t, availW) {
    if (!t || !t.view || t.view.webContents.isDestroyed()) return;
    if (t.aiManaged && t.aiPip) {
      if (availW < 80) return;
      const targetZoom = calcAiPipZoom(t, availW);
      t.zoom = targetZoom;
      t.effectiveZoom = targetZoom;
      try {
        if (Math.abs((t.view.webContents.getZoomFactor() || 1) - targetZoom) >= 0.01) {
          t.view.webContents.setZoomFactor(targetZoom);
        }
      } catch {}
      return;
    }
    if (availW < 200) return;
    const isAiExpanded = !!(t.aiManaged && !t.aiPip);
    const pref = isAiExpanded ? { autoFit: t.aiAutoFit !== false, zoom: t.aiNormalZoom || 1, browseMode: 'desktop' } : ctx.getSitePref(t.siteKey);
    const autoFit = isAiExpanded ? (t.aiAutoFit !== false) : (t.autoFit !== false);
    if (!autoFit) return;
    const baseZoom = Math.min(2.5, Math.max(0.5, Number(isAiExpanded ? (t.aiNormalZoom || 1) : (t.zoom || 1)) || 1));
    if (!isAiExpanded && isMobileActive(t, pref) && t.isMobileViewport) {
      if (Math.abs((t.effectiveZoom || t.zoom || 1) - baseZoom) >= 0.015) {
        t.effectiveZoom = baseZoom;
        try { t.view.webContents.setZoomFactor(baseZoom); } catch {}
      }
      return;
    }
    if (!t.naturalContentW) {
      if (isAiExpanded && (t.view.webContents.getZoomFactor() || 1) < 0.5) {
        t.zoom = baseZoom;
        t.effectiveZoom = baseZoom;
        try { t.view.webContents.setZoomFactor(baseZoom); } catch {}
      }
      return;
    }
    const neededW = t.naturalContentW * baseZoom;
    const targetZoom = neededW > availW + 12
      ? Math.max(0.58, Math.min(baseZoom, +((availW - 4) / t.naturalContentW).toFixed(2)))
      : baseZoom;
    if (Math.abs((t.effectiveZoom || t.zoom || 1) - targetZoom) >= 0.015) {
      t.effectiveZoom = targetZoom;
      try { t.view.webContents.setZoomFactor(targetZoom); } catch {}
    }
  }
  const MEASURE_CONTENT_W_JS = `(() => {
    const vw = window.innerWidth || 0;
    const de = document.documentElement, bd = document.body;
    const vpMeta = document.querySelector('meta[name="viewport"]')?.getAttribute('content') || '';
    const hasMobileVp = /width\\s*=\\s*device-width/i.test(vpMeta);
    const deOx = de ? getComputedStyle(de).overflowX : '';
    const bdOx = bd ? getComputedStyle(bd).overflowX : '';
    const rootClipped = deOx === 'hidden' || deOx === 'clip' || bdOx === 'hidden' || bdOx === 'clip';
    let sw = rootClipped ? vw : Math.max(de ? de.scrollWidth : 0, bd ? bd.scrollWidth : 0);
    let contentW = 0;
    const sels = 'body > *, #app > *, #i_cecream > *, header, nav, main, [class*="header"], [class*="layout"], [class*="container"], [class*="wrapper"]';
    const nodes = document.querySelectorAll(sels);
    const cap = Math.min(nodes.length, 60);
    for (let i = 0; i < cap; i++) {
      const el = nodes[i];
      const st = getComputedStyle(el);
      if (st.display === 'none' || st.visibility === 'hidden' || parseFloat(st.opacity) === 0) continue;
      const r = el.getBoundingClientRect();
      if (r.width < 200 || r.height < 20) continue;
      if (r.right <= 0 || r.left >= vw) continue;
      if (st.position === 'fixed' && r.width <= vw) continue;
      if (st.position === 'absolute' && r.width > vw * 1.8) continue;
      let clipped = false, p = el.parentElement;
      while (p && p !== de && p !== bd) {
        const ox = getComputedStyle(p).overflowX;
        if (ox === 'hidden' || ox === 'clip' || ox === 'auto' || ox === 'scroll') { clipped = true; break; }
        p = p.parentElement;
      }
      if (clipped) continue;
      const mw = parseFloat(st.minWidth) || 0;
      const validMw = (mw > 200 && mw <= 2200) ? Math.ceil(mw) : 0;
      if (!rootClipped) sw = Math.max(sw, Math.ceil(r.right), validMw);
      else if (validMw > vw) sw = Math.max(sw, validMw);
      if (validMw) contentW = Math.max(contentW, validMw);
      if (r.width < vw - 16) contentW = Math.max(contentW, Math.ceil(r.width));
    }
    return { vw, sw, contentW, hasMobileVp };
  })()`;
  async function applyAutoFit(t) {
    if (!t || !t.view || t.view.webContents.isDestroyed()) return;
    const wc = t.view.webContents;
    if (t.aiManaged && t.aiPip) {
      const availW = t.bounds?.width || 0;
      if (availW < 80) {
        const z = calcAiPipZoom(t, 240);
        t.zoom = z; t.effectiveZoom = z;
        try { if (Math.abs((wc.getZoomFactor() || 1) - z) >= 0.01) wc.setZoomFactor(z); } catch {}
        return;
      }
      try {
        let curZoom = wc.getZoomFactor() || 1;
        if (curZoom > 0.45) {
          const initZ = calcAiPipZoom(t, availW);
          curZoom = initZ;
          t.zoom = initZ; t.effectiveZoom = initZ;
          wc.setZoomFactor(initZ);
        }
        const m = await wc.executeJavaScript(MEASURE_CONTENT_W_JS).catch(() => null);
        if (t._closed || !t.aiPip || wc.isDestroyed()) return;
        if (m && m.vw > 120) {
          if (m.sw > m.vw + 12) t.pipContentW = Math.ceil(m.sw);
          else if (t.pipContentW && m.vw >= t.pipContentW && curZoom >= calcAiPipZoom({ pipContentW: 0 }, availW) - 0.01) t.pipContentW = 0;
          t._lastFitW = availW;
        }
        const nextZoom = calcAiPipZoom(t, availW);
        t.zoom = nextZoom; t.effectiveZoom = nextZoom;
        if (Math.abs(nextZoom - (wc.getZoomFactor() || 1)) >= 0.015) {
          wc.setZoomFactor(nextZoom);
        }
        ctx.sendState();
      } catch {}
      return;
    }
    const isAiExpanded = !!(t.aiManaged && !t.aiPip);
    const pref = isAiExpanded ? { autoFit: t.aiAutoFit !== false, zoom: t.aiNormalZoom || 1, browseMode: 'desktop' } : ctx.getSitePref(t.siteKey);
    const autoFit = isAiExpanded ? (t.aiAutoFit !== false) : (t.autoFit !== false);
    const baseZoom = Math.min(2.5, Math.max(0.5, Number(isAiExpanded ? (t.aiNormalZoom || 1) : (t.zoom || 1)) || 1));
    if (!autoFit || !t.bounds || t.bounds.width < 200) {
      t.effectiveZoom = baseZoom;
      try { wc.setZoomFactor(baseZoom); } catch {}
      ctx.sendState();
      return;
    }
    try {
      let curZoom = wc.getZoomFactor() || 1;
      if (isAiExpanded && curZoom < 0.5) {
        curZoom = baseZoom;
        t.zoom = baseZoom;
        t.effectiveZoom = baseZoom;
        try { wc.setZoomFactor(baseZoom); } catch {}
      }
      const m = await wc.executeJavaScript(MEASURE_CONTENT_W_JS).catch(() => null);
      if (t._closed || (t.aiManaged && t.aiPip) || wc.isDestroyed()) return;
      if (m && m.vw > 200) {
        t.isMobileViewport = !!m.hasMobileVp;
        if (!isAiExpanded && isMobileActive(t, pref) && m.hasMobileVp) {
          t.naturalContentW = 0;
          if (Math.abs(curZoom - baseZoom) >= 0.02) {
            t.effectiveZoom = baseZoom;
            wc.setZoomFactor(baseZoom);
          }
          ctx.sendState();
          return;
        }
        const availW = t.bounds.width;
        if (m.sw > m.vw + 12) {
          t.naturalContentW = Math.ceil(m.sw);
        } else if (t.naturalContentW) {
          const cw = Number(m.contentW) || 0;
          if (cw > 200 && cw + 12 < t.naturalContentW) {
            t.naturalContentW = cw * baseZoom <= availW + 12 ? 0 : Math.ceil(cw);
          } else if (m.vw >= t.naturalContentW && availW >= t.naturalContentW * baseZoom - 12) {
            t.naturalContentW = 0;
          } else if (cw === 0 && curZoom < baseZoom - 0.03 && (t._fitResetCount || 0) < 2) {
            t._fitResetCount = (t._fitResetCount || 0) + 1;
            t.naturalContentW = 0;
          }
        }
        t._lastFitW = availW;
        const neededW = (t.naturalContentW || 0) * baseZoom;
        if (t.naturalContentW && neededW > availW + 12) {
          const nextZoom = Math.max(0.58, Math.min(baseZoom, +((availW - 4) / t.naturalContentW).toFixed(2)));
          if (Math.abs(nextZoom - curZoom) >= 0.03) {
            t.effectiveZoom = nextZoom;
            wc.setZoomFactor(nextZoom);
          }
        } else if (Math.abs(curZoom - baseZoom) >= 0.03) {
          t.effectiveZoom = baseZoom;
          wc.setZoomFactor(baseZoom);
        }
      }
      ctx.sendState();
    } catch {}
  }
  async function applySiteExtensions(t) {
    if (!t || !t.view || t.view.webContents.isDestroyed()) return;
    const wc = t.view.webContents;
    const pref = ctx.getWinSitePref(t);
    const ext = pref.extensions || {};
    for (const key of t.cssKeys || []) { try { await wc.removeInsertedCSS(key); } catch {} }
    t.cssKeys = [];
    const injectCSS = async css => { try { const k = await wc.insertCSS(css); if (k) t.cssKeys.push(k); } catch {} };
    await injectCSS('::-webkit-scrollbar{width:8px;height:8px}::-webkit-scrollbar-thumb{background:rgba(128,128,128,.35);border-radius:99px}');
    await ctx.applyWebTypographyToWC(wc);
    const museProfId = ctx.getMuseProfileId?.() || 'muse';
    if (ctx.store?.settings?.passwordAutofill !== false && !t.incognito && !t.aiManaged && t.profileId !== museProfId && t.url && /^(https:\/\/|http:\/\/(localhost|127\.0\.0\.1)(:|\/|$))/i.test(t.url)) {
      let curHost = '';
      try { curHost = new URL(t.url).hostname.toLowerCase(); } catch {}
      const cred = curHost && ctx.publicPwdList().find(p => String(p.host || '').toLowerCase() === curHost);
      if (cred && cred.username && cred.password) {
        const uJson = JSON.stringify(cred.username), pJson = JSON.stringify(cred.password);
        wc.executeJavaScript(`(() => {
          const tryFill = () => {
            const pw = document.querySelector('input[type="password"]:not([disabled])');
            if (!pw || pw.value) return false;
            const form = pw.closest('form') || document;
            const inputs = [...form.querySelectorAll('input:not([type="hidden"]):not([type="submit"]):not([type="button"]):not([type="checkbox"]):not([type="radio"])')];
            const idx = inputs.indexOf(pw);
            const userIn = inputs.slice(0, idx).reverse().find(el => /text|email|tel/i.test(el.type || 'text') && !el.disabled);
            const setVal = (el, val) => {
              const desc = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value');
              desc?.set?.call(el, val);
              el.dispatchEvent(new Event('input', { bubbles: true }));
              el.dispatchEvent(new Event('change', { bubbles: true }));
            };
            if (userIn && !userIn.value) setVal(userIn, ${uJson});
            setVal(pw, ${pJson});
            return true;
          };
          if (!tryFill()) setTimeout(tryFill, 450);
        })()`).catch(() => {});
      }
    }
    if (ext.adBlock) {
      await injectCSS('[id*="ad-banner"],[class*="ad-banner"],[class*="google-auto-placed"],ins.adsbygoogle,[data-ad-slot]{display:none!important}');
    }
    if (ext.allowCopy) {
      await injectCSS('*{user-select:text!important;-webkit-user-select:text!important}');
      wc.executeJavaScript('document.oncopy=null;document.oncontextmenu=null;document.onselectstart=null;').catch(() => {});
    }
    const dark = nativeTheme.shouldUseDarkColors;
    if (ext.darkAdapt && dark) {
      await injectCSS(':root{color-scheme:dark!important}html{filter:invert(.92) hue-rotate(180deg)!important;background:#111!important}img,video,picture,canvas,svg,iframe{filter:invert(1) hue-rotate(180deg)!important}');
      wc.executeJavaScript("document.documentElement?.removeAttribute('data-panvo-video-dark')").catch(() => {});
    } else if (ctx.VIDEO_SITES.has(t.siteKey)) {
      if (dark) {
        await injectCSS('html[data-panvo-video-dark="1"]{filter:invert(.92) hue-rotate(180deg)!important;background:#111!important;color-scheme:dark!important}html[data-panvo-video-dark="1"] img,html[data-panvo-video-dark="1"] video,html[data-panvo-video-dark="1"] picture,html[data-panvo-video-dark="1"] canvas,html[data-panvo-video-dark="1"] svg,html[data-panvo-video-dark="1"] iframe{filter:invert(1) hue-rotate(180deg)!important}');
      }
      const isYt = t.siteKey === 'youtube.com';
      wc.executeJavaScript(`(() => {
        const root = document.documentElement;
        if (!root) return;
        const dark = ${dark ? 'true' : 'false'};
        root.style.colorScheme = dark ? 'dark' : 'light';
        ${isYt ? "if (dark) root.setAttribute('dark', ''); else root.removeAttribute('dark');" : ''}
        if (!dark) { root.removeAttribute('data-panvo-video-dark'); return; }
        const lum = el => {
          if (!el) return null;
          const bg = getComputedStyle(el).backgroundColor;
          const m = bg && bg.match(/rgba?\\((\\d+),\\s*(\\d+),\\s*(\\d+)(?:,\\s*([\\d.]+))?\\)/);
          if (!m || (m[4] !== undefined && parseFloat(m[4]) < 0.1)) return null;
          return (0.299 * +m[1] + 0.587 * +m[2] + 0.114 * +m[3]) / 255;
        };
        const l = lum(document.body) ?? lum(root);
        if (l === null || l > 0.55) root.setAttribute('data-panvo-video-dark', '1');
        else root.removeAttribute('data-panvo-video-dark');
      })()`).catch(() => {});
    } else {
      wc.executeJavaScript("document.documentElement?.removeAttribute('data-panvo-video-dark')").catch(() => {});
    }
    if (ext.videoBoost) {
      wc.executeJavaScript(`(() => {
        if (window.__perchVideoBoost) return; window.__perchVideoBoost = true;
        document.addEventListener('keydown', e => {
          if (e.target && /INPUT|TEXTAREA/.test(e.target.tagName)) return;
          const v = document.querySelector('video'); if (!v) return;
          if (e.key === ']') v.playbackRate = Math.min(4, +(v.playbackRate + 0.25).toFixed(2));
          if (e.key === '[') v.playbackRate = Math.max(0.25, +(v.playbackRate - 0.25).toFixed(2));
          if (e.key === 'p' && e.altKey && document.pictureInPictureEnabled) {
            document.pictureInPictureElement ? document.exitPictureInPicture() : v.requestPictureInPicture().catch(()=>{});
          }
        });
      })()`).catch(() => {});
    }
    if (ext.pageTranslate) {
      await injectCSS('.panvo-tr-line{display:block!important;margin-top:4px!important;padding-left:8px!important;border-left:2px solid rgba(14,165,233,.48)!important;font-size:.94em!important;line-height:1.55!important;opacity:.88!important;font-weight:400!important;}');
      const targetLang = ctx.store?.settings?.language === 'en' ? 'en' : (ctx.store?.settings?.language === 'zh-TW' ? 'zh-TW' : 'zh-CN');
      wc.executeJavaScript(`(() => {
        if (window.__panvoPageTr?.active) return;
        const TARGET = ${JSON.stringify(targetLang)};
        const isTargetChinese = TARGET.startsWith('zh');
        const SKIP_TAGS = new Set(['SCRIPT','STYLE','NOSCRIPT','CODE','PRE','KBD','SAMP','TEXTAREA','INPUT','SELECT','OPTION','SVG','MATH','CANVAS','AUDIO','VIDEO','IFRAME']);
        const SEL = 'p,h1,h2,h3,h4,h5,h6,li,blockquote,td,th,figcaption,dt,dd,summary';
        const needsTranslate = txt => {
          const s = String(txt || '').trim();
          if (s.length < 3 || s.length > 1500) return false;
          if (/^[\d\s\p{P}\p{S}]+$/u.test(s)) return false;
          const cjk = (s.match(/[\u4e00-\u9fff]/g) || []).length;
          if (isTargetChinese && cjk / s.length > 0.35) return false;
          if (!isTargetChinese && cjk === 0 && /^[\x00-\x7F]+$/.test(s)) return false;
          return true;
        };
        const canTranslateEl = el => {
          if (!el || el.nodeType !== 1 || el.dataset.panvoTr) return false;
          if (SKIP_TAGS.has(el.tagName)) return false;
          if (el.closest('[translate="no"],.notranslate,code,pre,nav,header,footer,aside[role="navigation"],.panvo-tr-line')) return false;
          if (el.querySelector(SEL)) return false;
          const txt = (el.innerText || '').trim();
          return needsTranslate(txt);
        };
        let queue = [], flushing = false, active = true;
        const flush = async () => {
          if (flushing || !active || !queue.length || !window.__panvoTr?.batch) return;
          flushing = true;
          try {
            while (queue.length && active) {
              const batch = [];
              let chars = 0;
              while (queue.length && batch.length < 12 && chars < 1400) {
                const el = queue.shift();
                if (!el || !el.isConnected || el.dataset.panvoTr === 'done') continue;
                const txt = (el.innerText || '').trim();
                if (!needsTranslate(txt)) { el.dataset.panvoTr = 'skip'; continue; }
                batch.push({ el, txt });
                chars += txt.length;
              }
              if (!batch.length) continue;
              const res = await window.__panvoTr.batch(batch.map(b => b.txt), TARGET).catch(() => null);
              if (!active || !res || !Array.isArray(res.items)) continue;
              batch.forEach((b, idx) => {
                const tr = String(res.items[idx] || '').trim();
                if (!tr || tr.toLowerCase() === b.txt.toLowerCase()) { b.el.dataset.panvoTr = 'skip'; return; }
                b.el.dataset.panvoTr = 'done';
                const old = b.el.querySelector(':scope > .panvo-tr-line');
                if (old) old.remove();
                const span = document.createElement('span');
                span.className = 'panvo-tr-line';
                span.setAttribute('translate', 'no');
                span.textContent = tr;
                b.el.appendChild(span);
              });
            }
          } finally { flushing = false; }
        };
        const io = new IntersectionObserver(entries => {
          if (!active) return;
          let added = false;
          for (const en of entries) {
            if (!en.isIntersecting) continue;
            io.unobserve(en.target);
            if (en.target.dataset.panvoTr === 'queued') {
              queue.push(en.target); added = true;
            }
          }
          if (added) flush();
        }, { rootMargin: '220px 0px' });
        const scan = (root = document.body) => {
          if (!root || !active) return;
          const list = root.querySelectorAll ? root.querySelectorAll(SEL) : [];
          for (const el of list) {
            if (canTranslateEl(el)) {
              el.dataset.panvoTr = 'queued';
              io.observe(el);
            }
          }
        };
        let mutTimer = null;
        const mo = new MutationObserver(() => {
          if (!active) return;
          clearTimeout(mutTimer);
          mutTimer = setTimeout(() => scan(document.body), 500);
        });
        if (document.body) { scan(document.body); mo.observe(document.body, { childList: true, subtree: true }); }
        window.__panvoPageTr = {
          active: true,
          destroy() {
            active = false; this.active = false; queue = [];
            try { io.disconnect(); mo.disconnect(); clearTimeout(mutTimer); } catch {}
            document.querySelectorAll('.panvo-tr-line').forEach(n => n.remove());
            document.querySelectorAll('[data-panvo-tr]').forEach(n => delete n.dataset.panvoTr);
          },
        };
      })()`).catch(() => {});
    } else {
      wc.executeJavaScript('try { window.__panvoPageTr?.destroy?.(); } catch {}').catch(() => {});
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
    let winPreload = path.join(SRC_DIR, 'web-preload.js');
    if (isExtUrl) {
      try {
        const extPre = require.resolve('electron-chrome-extensions/preload');
        if (fs.existsSync(extPre)) winPreload = extPre;
      } catch {}
    }
    const view = new WebContentsView({ webPreferences: { partition: part, contextIsolation: true, nodeIntegration: false, sandbox: true, zoomMode: 'isolated', preload: winPreload } });
    ctx.installSessionHandlers(view.webContents.session);
    ctx.installLanCertTrust(view.webContents.session);
    ctx.installNetAdBlock(view.webContents.session);
    if (part !== ctx.PARTITION) ctx.applyProxyToSession(view.webContents.session);
    const wc = view.webContents;
    try { if (typeof wc.setZoomMode === 'function') wc.setZoomMode('isolated'); } catch {}
    const initZoom = isAi ? 1 : (pref.zoom || 1);
    const t = {
      view, wcId: wc.id, url: '', title: isAi ? 'AI 协同窗口' : '新窗口', favicon: '', loading: false, canBack: false, canFwd: false,
      zoom: initZoom, effectiveZoom: initZoom, autoFit: isAi ? true : (pref.autoFit !== false),
      aiNormalZoom: 1, aiAutoFit: true, pipContentW: 0,
      muted: isAi ? false : !!pref.muted, audible: false,
      incognito: isIncog, profileId: profId, aiManaged: isAi, lastActiveAt: Date.now(), sleeping: false, sleepingUrl: '',
      siteKey: initialKey, visible: false, bounds: null, cssKeys: [], fitTimer: null,
    };
    ctx.wins.set(id, t);
    winsByWcId.set(wc.id, t);
    if (isAi && profId && profId === (ctx.getMuseProfileId?.() || 'muse')) {
      t._museHudState = { actionKey: 'open', detail: '' };
      t._museHudActiveUntil = Date.now() + 8000;
    }
    view.setBorderRadius(12); // 与渲染层内嵌网页卡片圆角（12px）严格同心对齐
    try { view.setBackgroundColor(nativeTheme.shouldUseDarkColors ? '#18191d' : '#ffffff'); } catch {}
    ctx.win.contentView.addChildView(view);
    ctx.lastWinOrderKey = '';
    raiseSystemOverlays();
    view.setVisible(false);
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
      t.url = raw.startsWith('data:text/html') && t.failedUrl ? t.failedUrl : raw;
      if (!raw.startsWith('data:text/html')) t.failedUrl = '';
      t.title = wc.getTitle() || t.url || '新窗口';
      if (t.title.startsWith('data:text/html')) t.title = '无法打开此网页';
      t.canBack = wc.navigationHistory.canGoBack(); t.canFwd = wc.navigationHistory.canGoForward();
      if (wc.isCurrentlyAudible) t.audible = wc.isCurrentlyAudible();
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
      t.audible = !!audible;
      if (t.audible) { try { wc.setBackgroundThrottling(false); } catch {} }
      ctx.sendState();
    });
    wc.on('did-start-loading', () => {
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
        wc.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(html)).catch(() => {});
      });
    };
    wc.on('did-stop-loading', () => {
      clearLoadWatch();
      t.loading = false;
      if (!t.visible && !t.aiManaged && !t.audible) { try { wc.setBackgroundThrottling(true); } catch {} }
      sync();
    });
    wc.on('dom-ready', () => {
      if (t.aiManaged) syncAiPipWheelGuard(t);
    });
    wc.on('did-frame-finish-load', () => {
      if (t.aiManaged) syncAiPipWheelGuard(t);
    });
    wc.on('did-finish-load', () => {
      clearLoadWatch();
      applySiteExtensions(t);
      syncMuseHudOnLoad(ctx, t);
      syncAiPipWheelGuard(t);
      if (!t.aiManaged && !t.incognito && MUSE_HOST_RE.test(String(wc.getURL() || ''))) {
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
      t._navCommitted = true;
      t._lastHttpStatus = Number(httpResponseCode) || 0;
      t._lastHttpStatusText = String(httpStatusText || '');
      t.naturalContentW = 0; t.pipContentW = 0; t._lastFitW = 0; t._fitResetCount = 0; t.isMobileViewport = false;
      sync();
      if (t.aiManaged) syncAiPipWheelGuard(t);
      if (!t.incognito) ctx.addHistory(u, wc.getTitle(), { aiManaged: !!t.aiManaged, aiClientName: t.aiOwnerClientName || '', profileId: t.profileId || '' });
    });
    wc.on('did-navigate-in-page', () => {
      sync();
      if (!t.naturalContentW || !t.bounds || t._lastFitW !== t.bounds.width) {
        clearTimeout(t.fitTimer);
        t.fitTimer = setTimeout(() => applyAutoFit(t), 300);
      }
    });
    if (!t.aiManaged) ctx.attachBadgeHooks(wc, t, () => t.siteKey, () => ctx.focusedId === id && ctx.win && !ctx.win.isDestroyed() && ctx.win.isFocused());
    wc.on('page-title-updated', (e, title) => {
      t.title = title;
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
      const score = u => { const m = String(u).match(/(\d{2,4})x\1|sz=(\d+)|size=(\d+)/); return m ? +(m[1]||m[2]||m[3]) : (/apple-touch/.test(u) ? 180 : /\.svg/.test(u) ? 512 : 32); };
      const sorted = [...(f||[])].sort((a,b)=>score(b)-score(a));
      t.favicon = sorted[0] || ''; ctx.sendState();
      if (sorted.length) ctx.cachePageFavicon(wc.getURL(), sorted).catch(() => {});
    });
    wc.on('did-fail-load', async (e, code, desc, failedUrl, isMainFrame) => {
      if (!isMainFrame || code === -3 || !failedUrl || failedUrl.startsWith('data:')) return;
      clearLoadWatch();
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
    const isCrossSiteAuthOrPay = (u) => {
      try {
        const parsed = new URL(u);
        const h = parsed.hostname.toLowerCase();
        const p = parsed.pathname.toLowerCase();
        if (/^(?:accounts?|login|auth|passport|sso|oauth\d*|signup)\./i.test(h)) return true;
        if (/^(accounts\.google\.com|appleid\.apple\.com|login\.microsoftonline\.com|login\.live\.com|account\.live\.com|signup\.live\.com|open\.weixin\.qq\.com|graph\.qq\.com|passport\.weibo\.com|api\.weibo\.com|qr\.alipay\.com|excashier\.alipay\.com|pay\.weixin\.qq\.com|wx\.tenpay\.com|checkout\.stripe\.com|www\.paypal\.com|auth\.meta\.com|accountscenter\.meta\.com|accountscenter\.facebook\.com|accountscenter\.instagram\.com)$/.test(h)) return true;
        if (/(?:^|\/)(?:oauth2?|authorize|sso|saml|cas|gsi\/select|signin\/oauth|auth\/callback|dialog\/oauth|accounts?\/login|auth\/platform|login\/device-based)(?:\/|$)/i.test(p)) return true;
      } catch {}
      return false;
    };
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
    wc.on('will-navigate', (e, navUrl) => {
      if (isLocalCmdUrl(navUrl) || isLocalCmdLoopbackUrl(navUrl)) {
        return;
      }
      if (String(navUrl || '').startsWith('panvo-muse-hud://')) {
        e.preventDefault();
        let hudAct = '';
        let hudNonce = '';
        try {
          const u = new URL(navUrl);
          hudAct = u.hostname;
          hudNonce = u.searchParams.get('nonce') || '';
        } catch {}
        if (!t._museHudNonce || !hudNonce || hudNonce !== t._museHudNonce) return;
        t._museHudNonce = null;
        if (hudAct === 'takeover') {
          t.humanTakeover = true;
          syncAiPipWheelGuard(t);
          try { if (wc.debugger?.isAttached?.()) wc.debugger.detach(); } catch {}
          if (t.aiManaged && t.aiPip) {
            try { ctx.mcpManager?.setAiWindowMode?.(id, 'normal', true); } catch {}
          }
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
          let res = null;
          try { res = ctx.mcpManager?.resolveTakeoverByWinId?.(id, 'User completed manual action.', 'completed'); } catch {}
          hideMuseHud(ctx, t);
          if (ctx.win && !ctx.win.isDestroyed()) {
            ctx.win.webContents.send('mcp-event', { type: 'ai-takeover-state', winId: id, active: false });
          }
          if (t.aiManaged && !t.aiPip && !res?.returnedToDrawer) {
            if (t.aiReturnLocation === 'drawer') {
              t.aiPip = true;
              t.aiReturnLocation = null;
              syncAiPipWheelGuard(t);
              try { ctx.mcpManager?.windowSurface?.setLocation?.(id, 'drawer'); } catch {}
            } else {
              t.aiPip = true;
              syncAiPipWheelGuard(t);
              if (ctx.win && !ctx.win.isDestroyed()) {
                ctx.win.webContents.send('mcp-event', { type: 'ai-window-mode', winId: id, mode: 'pip' });
              }
            }
          } else {
            syncAiPipWheelGuard(t);
          }
          return;
        }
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
      handleCrossSiteNav(e, navUrl, true);
    });
    wc.on('will-redirect', (e, navUrl, isInPlace, isMainFrame) => {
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
      if (ctx.htmlFsId !== id) ctx.winWasFullScreenBeforeHtmlFs = !!(ctx.win && !ctx.win.isDestroyed() && ctx.win.isFullScreen());
      if (!t._preFsBounds && t.bounds && t.bounds.width >= 100 && t.bounds.height >= 80) {
        t._preFsBounds = { ...t.bounds };
      }
      ctx.htmlFsId = id;
      htmlFsEnteredAt = Date.now();
      ctx.viewsHidden = false;
      closePopView();
      closeFindView();
      if (ctx.edgeView) ctx.edgeView.setVisible(false);
      for (const [wid, item] of ctx.wins.entries()) {
        if (wid !== id && item.visible) { item.view.setVisible(false); item.visible = false; }
      }
      t.view.setBorderRadius(0);
      ctx.win.contentView.addChildView(t.view);
      if (!t.visible) { t.view.setVisible(true); t.visible = true; }
      const applyFullBounds = () => {
        if (ctx.htmlFsId !== id || !ctx.win || ctx.win.isDestroyed()) return;
        const cb = ctx.win.getContentBounds();
        const nb = { x: 0, y: 0, width: cb.width, height: cb.height };
        if (!t.bounds || t.bounds.x !== nb.x || t.bounds.y !== nb.y || t.bounds.width !== nb.width || t.bounds.height !== nb.height) {
          t.view.setBounds(nb);
          t.bounds = nb;
        }
        if (!t.visible) { t.view.setVisible(true); t.visible = true; }
      };
      applyFullBounds();
      htmlFsApplyTimers.push(setTimeout(applyFullBounds, 120), setTimeout(applyFullBounds, 450));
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
            wc.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(html)).catch(() => {});
          }
        }
      }
    });
    const isAuthUrl = (u) => {
      const raw = String(u || '').trim();
      if (!raw) return false;
      try {
        const parsed = new URL(raw);
        const h = parsed.hostname.toLowerCase();
        const p = parsed.pathname.toLowerCase();
        if (/^(accounts\.google\.com|appleid\.apple\.com|login\.microsoftonline\.com|login\.live\.com|login\.microsoft\.com|account\.live\.com|open\.weixin\.qq\.com|graph\.qq\.com|oauth\.|sso\.|passport\.|auth\.)/.test(h)) return true;
        if ((h === 'github.com' && p.startsWith('/login/oauth')) || (h === 'api.weibo.com' && p.startsWith('/oauth2'))) return true;
        if (/\/(?:fd\/auth|secure\/passport|oauth2?|authorize|gsi\/select|signin\/oauth|auth\/callback|sso\/callback|login\/callback)(?:\/|$|\.)/i.test(p)) return true;
      } catch {}
      return false;
    };
    const hasPopupFeatures = (features) => !!(features && /(?:width|height|popup|left|top)\s*=/i.test(features));
    const isAuthPopup = (u, disposition, features) => {
      if (hasPopupFeatures(features)) return true;
      const raw = String(u || '').trim();
      if (!raw || raw === 'about:blank') return true;
      if (isAuthUrl(raw)) return true;
      if (isCrossSiteAuthOrPay(raw)) return true;
      return false;
    };
    let pendingPopupMeta = null;
    wc.setWindowOpenHandler(({ url: u, disposition, features }) => {
      if (u && u.startsWith('javascript:')) return { action: 'deny' };
      if (t.aiManaged) {
        if (u && /^https?:/i.test(u)) wc.loadURL(u).catch(() => {});
        return { action: 'deny' };
      }
      if (isAuthPopup(u, disposition, features)) {
        const raw = String(u || '').trim();
        const withFeatures = hasPopupFeatures(features);
        const initialBlank = (!raw || raw === 'about:blank') && !withFeatures;
        pendingPopupMeta = { initialBlank, hasFeatures: withFeatures };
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
            show: !initialBlank,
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
              contextIsolation: true,
              nodeIntegration: false,
              sandbox: true,
            },
          },
        };
      }
      if (u) ctx.win.webContents.send('open-window', { url: u, fromId: id });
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
        if (ctx.DESKTOP_UA) childWin.webContents.setUserAgent(ctx.DESKTOP_UA);
        const cwc = childWin.webContents;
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
        cwc.setWindowOpenHandler(({ url: cu }) => {
          if (cu && !cu.startsWith('javascript:') && cu !== 'about:blank' && ctx.win && !ctx.win.isDestroyed()) {
            ctx.win.webContents.send('open-window', { url: cu, fromId: id });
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
    wc.on('before-input-event', (e, input) => handleShortcut(e, input, id));
    wc.on('close', () => {
      if (t._closed || !ctx.wins.has(id)) return;
      closeWin(id);
      if (ctx.win && !ctx.win.isDestroyed() && ctx.win.webContents && !ctx.win.webContents.isDestroyed()) {
        ctx.win.webContents.send('close-window', id);
      }
    });
    t._isAuthTemp = isAuthUrl(url) && ctx.wins.size > 1;
    wc.on('did-start-navigation', (e, navUrl, isInPlace, isMainFrame) => {
      if (isMainFrame) clearTimeout(t._authCloseTimer);
      if (!isMainFrame || isInPlace) return;
      clearLoadWatch();
      if (navUrl && /^https?:/i.test(navUrl)) {
        t._navGen = (t._navGen || 0) + 1;
        t._navCommitted = false;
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
    const isCursorInAiBounds = () => {
      try {
        if (!ctx.win || ctx.win.isDestroyed() || !t.bounds) return false;
        const cb = ctx.win.getContentBounds(), p = screen.getCursorScreenPoint();
        const rx = p.x - cb.x, ry = p.y - cb.y;
        return rx >= t.bounds.x && rx <= t.bounds.x + t.bounds.width && ry >= t.bounds.y && ry <= t.bounds.y + t.bounds.height;
      } catch { return false; }
    };
    wc.on('input-event', (_e, ev) => {
      if (ev?.type === 'mouseDown' && t.visible && !t._closed) {
        if (isCdpInputActive(wc)) return;
        t._lastMouseDownAt = Date.now();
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
      if (!t.visible || t._closed) return;
      if (t.aiManaged && (t.aiPip || t.aiLocation === 'drawer')) return;
      const recentClick = Date.now() - (t._lastMouseDownAt || 0) < 400;
      if (ctx.focusedId !== id && !recentClick) return;
      if (recentClick) closePopView();
      if (ctx.chromeExts && !isMuseGatewayLocked() && !t.incognito && !t.aiManaged && !String(t.url || '').startsWith('chrome-extension://')) {
        try { ctx.chromeExts.selectTab(wc); } catch {}
      }
      ctx.win.webContents.send('win-focused', id);
    });
    t.extBackground = !!opts?.extBackground;
    if (!isAi && !t.extBackground) ctx.focusedId = id;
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
      if (extPopupView && !extPopupMinimized && ctx.extPopupMeta?.useCmdChannel) {
        try { extPopupView._ensureGatewayAttached?.(); } catch {}
      }
    }
    if (!isIncog && !isAi && initialKey && ctx.bgMonitors.has(initialKey)) ctx.stopBgMonitor(initialKey);
    if (!opts?.deferLoad) wc.loadURL(ctx.normalizeInput(url || 'about:blank')).catch(() => {});
    ctx.sendState();
    return id;
  }
  function reloadWinContents(id, ignoreCache = false) {
    const t = ctx.wins.get(id);
    const wc = t?.view?.webContents;
    if (!t || !wc || wc.isDestroyed()) return;
    const raw = wc.getURL() || '';
    if (raw.startsWith('data:text/html') && t.failedUrl) {
      t._allowCrossNavUntil = Date.now() + 2500;
      wc.loadURL(t.failedUrl).catch(() => {});
      return;
    }
    if (ignoreCache) wc.reloadIgnoringCache();
    else wc.reload();
  }
  function closeWin(id) {
    const t = ctx.wins.get(id); if (!t) return;
    clearTimeout(t.autoModeTimer); clearTimeout(t.fitTimer); clearTimeout(t.fitTimer2); clearTimeout(t._authCloseTimer); clearTimeout(t._aiZoomFallbackTimer); clearTimeout(t._aiPipZoomTimer); clearTimeout(t._loadWatchTimer);
    clearMuseHudTimer(t);
    t._closed = true;
    const closedKey = t.siteKey;
    ctx.wins.delete(id);
    ctx.mediaClock.delete(id);
    if (t.wcId) winsByWcId.delete(t.wcId);
    if (ctx.htmlFsId === id) {
      exitHtmlFullscreen(id, { reason: 'close-win' });
    }
    if (ctx.findTargetId === id) closeFindView();
    if (ctx.popOpenState) closePopView();
    try { ctx.mcpManager?.onWindowClosed?.(id); } catch {}
    try { if (ctx.win && !ctx.win.isDestroyed() && t.view) ctx.win.contentView.removeChildView(t.view); } catch {}
    try {
      if (t.view?.webContents && !t.view.webContents.isDestroyed()) {
        t.view.webContents.removeAllListeners();
        t.view.webContents.close();
      }
    } catch {}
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

  function contextMenu(id, wc, p) {
    const items = [];
    if (p.linkURL) items.push(
      { label: '在新窗口打开链接', click: () => ctx.win.webContents.send('open-window', p.linkURL) },
      { label: '复制链接地址', click: () => clipboard.writeText(p.linkURL) }, { type: 'separator' });
    if (p.mediaType === 'image' && p.srcURL) items.push(
      { label: '在新窗口打开图片', click: () => ctx.win.webContents.send('open-window', p.srcURL) },
      { label: '图片另存为…', click: () => wc.downloadURL(p.srcURL) }, { type: 'separator' });
    if (p.isEditable) items.push({ role: 'undo', label: '撤销' }, { role: 'redo', label: '重做' }, { type: 'separator' },
      { role: 'cut', label: '剪切' }, { role: 'copy', label: '复制' }, { role: 'paste', label: '粘贴' }, { role: 'selectAll', label: '全选' });
    else if (p.selectionText) items.push({ role: 'copy', label: '复制' },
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
      { label: '检查元素', click: () => wc.inspectElement(p.x, p.y) });
    const menu = Menu.buildFromTemplate(items);
    if (ctx.chromeExts) {
      try {
        const extItems = ctx.chromeExts.getContextMenuItems(wc, p);
        if (Array.isArray(extItems) && extItems.length) {
          menu.append(new MenuItem({ type: 'separator' }));
          extItems.forEach(mi => menu.append(mi));
        }
      } catch {}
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
    const hasCmd = ctx.isMac ? !!input.meta : !!input.control;
    const hasCtrl = ctx.isMac ? !!input.control : false;
    if (wantCmd !== hasCmd || wantCtrl !== hasCtrl || wantShift !== !!input.shift || wantAlt !== !!input.alt) return false;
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
    if (!input || input.type !== 'keyDown') return false;
    const accel = ctx.getMuseConfig?.().shortcut || 'Alt+Shift+M';
    if (matchAccelerator(input, accel)) return true;
    if (accel === 'Alt+Shift+M') {
      const hasCmd = ctx.isMac ? !!input.meta : !!input.control;
      const hasCtrl = ctx.isMac ? !!input.control : false;
      if (!hasCmd && !hasCtrl && input.alt && input.shift) {
        return String(input.code || '') === 'KeyM' || String(input.key || '').toLowerCase() === 'm';
      }
    }
    return false;
  }
  let switcherModTimer = null;
  function stopSwitcherModWatch() {
    if (switcherModTimer) { clearInterval(switcherModTimer); switcherModTimer = null; }
  }
  function startSwitcherModWatch() {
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
    if (input.key === 'Alt' || input.key === 'Meta' || input.key === 'Control') return true;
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
    if (ctx.htmlFsId === id && k === 'escape') {
      setTimeout(() => checkHtmlFsAlive(id, true), 180);
    }
    if ((ctx.switcherArmed || ctx.switcherVisible) && (k === 'enter' || k === ' ')) return act(() => { stopSwitcherModWatch(); ctx.switcherArmed = false; ctx.win.webContents.send('menu-action', 'switch-win-commit'); });
    if ((ctx.switcherArmed || ctx.switcherVisible) && k === 'arrowright') return act(() => ctx.win.webContents.send('menu-action', 'switch-win-next'));
    if ((ctx.switcherArmed || ctx.switcherVisible) && k === 'arrowleft') return act(() => ctx.win.webContents.send('menu-action', 'switch-win-prev'));
    const swAccel = getShortcut('switch-window');
    const mod = process.platform === 'darwin' ? input.meta : input.control;
    if (matchAccelerator(input, swAccel) || (swAccel && matchAccelerator({ ...input, shift: false }, swAccel) && input.shift) || isBackquoteSwitch(input, k)) {
      ctx.switcherArmed = true;
      startSwitcherModWatch();
      return act(() => ctx.win.webContents.send('menu-action', input.shift ? 'switch-win-prev' : 'switch-win-next'));
    }
    if (input.control && input.alt && ['arrowleft', 'arrowright', 'arrowup', 'arrowdown'].includes(k)) {
      const map = { arrowleft: 'tile-left', arrowright: 'tile-right', arrowup: 'tile-fill', arrowdown: 'tile-restore' };
      return act(() => ctx.win.webContents.send('menu-action', map[k]));
    }
    if (isMuseDrawerShortcut(input)) return act(() => toggleExtDrawer());
    if (matchAccelerator(input, getShortcut('reopen-tab'))) return act(() => ctx.win.webContents.send('menu-action', 'reopen-tab'));
    if (matchAccelerator(input, getShortcut('toggle-focus-mode'))) return act(() => ctx.win.webContents.send('menu-action', 'toggle-focus-mode'));
    if (matchAccelerator(input, getShortcut('cmd-palette'))) return act(() => ctx.win.webContents.send('menu-action', 'cmd-palette'));
    if (matchAccelerator(input, getShortcut('focus-address'))) return act(() => ctx.win.webContents.send('focus-address', id));
    if (matchAccelerator(input, getShortcut('star-current'))) return act(() => ctx.win.webContents.send('star-current', id));
    if (matchAccelerator(input, getShortcut('hard-reload'))) return act(() => reloadWinContents(id, true));
    if (matchAccelerator(input, getShortcut('back'))) return act(() => wc?.navigationHistory.goBack());
    if (matchAccelerator(input, getShortcut('forward'))) return act(() => wc?.navigationHistory.goForward());
    if (!mod) return;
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
    const winIconIco = path.join(SRC_DIR, '..', 'build', 'icon.ico');
    const winIconFallback = path.join(SRC_DIR, 'app-icon-light.png');
    ctx.win = new BrowserWindow({
      width: 1440, height: 900, minWidth: 900, minHeight: 600,
      title: 'Panvo',
      titleBarStyle: (isMac || isWin) ? 'hidden' : 'default',
      autoHideMenuBar: !isMac,
      ...(isMac ? { trafficLightPosition: { x: 14, y: 10 } } : {}),
      ...(isWin ? { icon: fs.existsSync(winIconIco) ? winIconIco : winIconFallback } : {}),
      roundedCorners: true,
      hasShadow: true,
      fullscreenable: true,
      backgroundColor: nativeTheme.shouldUseDarkColors ? '#111216' : '#e8ecf2',
      webPreferences: { preload: path.join(SRC_DIR, 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: true },
    });
    if (isWin) { try { ctx.win.setMenuBarVisibility(false); } catch {} }
    ctx.win.webContents.on('will-navigate', (ev, navUrl) => {
      try {
        const u = new URL(navUrl);
        if (u.protocol !== 'file:') { ev.preventDefault(); return; }
        const fp = path.resolve(fileURLToPath(u));
        const root = path.resolve(SRC_DIR);
        const ok = isWin
          ? fp.toLowerCase().startsWith(root.toLowerCase())
          : fp.startsWith(root);
        if (!ok) ev.preventDefault();
      } catch { ev.preventDefault(); }
    });
    ctx.win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    if (process.platform === 'darwin') {
      try {
        const dragGuard = require(path.join(SRC_DIR, 'native', 'perch_mac_drag_guard.node'));
        ctx.macDragGuard = dragGuard;
        dragGuard.install(ctx.win.getNativeWindowHandle(), 32);
      } catch (e) { console.error('[perch_mac_drag_guard]', e.message); }
    }
    ctx.win.on('resize', () => {
      if (extPopupPinned && extPopupView && !extPopupMinimized) positionExtDrawer();
      if (extPopupMinimized) positionExtAvatar();
      if (ctx.htmlFsId && ctx.wins.has(ctx.htmlFsId)) {
        if (!ctx.win.isFullScreen() && Date.now() - htmlFsEnteredAt > 600) {
          checkHtmlFsAlive(ctx.htmlFsId, false);
          return;
        }
        const t = ctx.wins.get(ctx.htmlFsId);
        const cb = ctx.win.getContentBounds();
        t.view.setBounds({ x: 0, y: 0, width: cb.width, height: cb.height });
        t.bounds = { x: 0, y: 0, width: cb.width, height: cb.height };
      }
    });
    ctx.win.on('enter-full-screen', () => {
      if (ctx.htmlFsId && ctx.wins.has(ctx.htmlFsId)) {
        const t = ctx.wins.get(ctx.htmlFsId);
        const cb = ctx.win.getContentBounds();
        t.view.setBounds({ x: 0, y: 0, width: cb.width, height: cb.height });
        t.bounds = { x: 0, y: 0, width: cb.width, height: cb.height };
        if (!t.visible) { t.view.setVisible(true); t.visible = true; }
      }
    });
    ctx.win.on('leave-full-screen', () => {
      if (ctx.htmlFsId) {
        exitHtmlFullscreen(ctx.htmlFsId, { fromLeaveWinFs: true, exitDom: true });
        return;
      }
      ctx.winWasFullScreenBeforeHtmlFs = false;
      const targetFt = ctx.focusedId ? ctx.wins.get(ctx.focusedId) : null;
      ctx.exitHtmlFsInView(targetFt);
      ctx.lastWinOrderKey = '';
      setTimeout(() => ctx.sendMain('relayout'), 60);
      setTimeout(() => ctx.sendMain('relayout'), 260);
    });
    ctx.rendererExternalUrlReady = false;
    ctx.win.on('blur', () => {
      stopExtDrawerDrag();
      stopExtAvatarDrag(false);
      if (edgeGuideTimer) { clearInterval(edgeGuideTimer); edgeGuideTimer = null; }
      try { ctx.edgeView?.setVisible(false); } catch {}
      edgeDir = null;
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
    ctx.win.on('focus', () => { if (ctx.edgeView && !edgeGuideTimer) startEdgeGuideLoop(); });
    ctx.win.on('close', (ev) => {
      ctx.handleWinClose?.(ev);
    });
    if (process.platform === 'win32') {
      ctx.ensureWinTray?.();
    }
    ctx.win.on('closed', () => {
      ctx.rendererExternalUrlReady = false;
      clearHtmlFsTimers();
      stopSwitcherModWatch();
      stopExtDrawerDrag();
      stopExtAvatarDrag(false);
      cancelExtMorph();
      extDrawerPos = null;
      extPopupMinimized = false;
      extPopupPrewarmed = false;
      if (edgeGuideTimer) { clearInterval(edgeGuideTimer); edgeGuideTimer = null; }
      ctx.flushStoreSave();
      try { teardownCmdChannelView(); } catch {}
      for (const id of [...ctx.wins.keys()]) closeWin(id);
      if (ctx.toastTimer) { clearTimeout(ctx.toastTimer); ctx.toastTimer = null; }
      if (ctx.toastHideTimer) { clearTimeout(ctx.toastHideTimer); ctx.toastHideTimer = null; }
      for (const v of [ctx.edgeView, ctx.findView, ctx.popView, ctx.pwdPromptView, extShellView, extPopupView, extAvatarView, extMorphView, ctx.cmdChannelView, ctx.switcherView, ctx.dockTipView, ctx.toastView]) {
        try { if (v?.webContents && !v.webContents.isDestroyed()) v.webContents.close(); } catch {}
      }
      ctx.edgeView = null; ctx.findView = null; ctx.popView = null; ctx.pwdPromptView = null; extShellView = null; extPopupView = null; extAvatarView = null; extMorphView = null; extMorphReady = false; ctx.extPopupView = null; ctx.cmdChannelView = null; ctx.switcherView = null; ctx.dockTipView = null; ctx.toastView = null;
      ctx.switcherReady = false; ctx.dockTipReady = false; ctx.toastReady = false; ctx.switcherVisible = false; ctx.switcherArmed = false; ctx.popOpenState = null; ctx.extPopupMeta = null;
      ctx.lastSwBoundsKey = ''; ctx.lastSwSig = '';
      ctx.dockTipVisible = false; ctx.lastDockTipBounds = ''; ctx.lastDockTipText = ''; ctx.lastDockTipDark = null;
      ctx.toastVisible = false; ctx.lastToastBounds = '';
      ctx.popLoadedDark = null; ctx.lastWinOrderKey = '';
    });
    ctx.win.loadFile(path.join(SRC_DIR, 'index.html'));
    ctx.win.webContents.once('did-finish-load', () => {
      try { ensureCmdChannelView(); } catch {}
      setTimeout(() => {
        if (!ctx.win || ctx.win.isDestroyed()) return;
        initPopView();
        initFindView();
        ctx.initPwdPromptView();
        ensureCmdChannelView();
      }, 140);
      setTimeout(() => {
        if (!ctx.win || ctx.win.isDestroyed()) return;
        startEdgeGuide();
        ensureSwitcherView();
        ensureDockTipView();
      }, 420);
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
      if (isMuseDrawerShortcut(input)) { e.preventDefault(); toggleExtDrawer(); return; }
      if ((ctx.switcherArmed || ctx.switcherVisible) && k === 'escape') { e.preventDefault(); stopSwitcherModWatch(); ctx.switcherArmed = false; ctx.win.webContents.send('menu-action', 'switch-win-cancel'); return; }
      if ((ctx.switcherArmed || ctx.switcherVisible) && (k === 'enter' || k === ' ')) { e.preventDefault(); stopSwitcherModWatch(); ctx.switcherArmed = false; ctx.win.webContents.send('menu-action', 'switch-win-commit'); return; }
      if ((ctx.switcherArmed || ctx.switcherVisible) && k === 'arrowright') { e.preventDefault(); ctx.win.webContents.send('menu-action', 'switch-win-next'); return; }
      if ((ctx.switcherArmed || ctx.switcherVisible) && k === 'arrowleft') { e.preventDefault(); ctx.win.webContents.send('menu-action', 'switch-win-prev'); return; }
      const swAccel = getShortcut('switch-window');
      if (matchAccelerator(input, swAccel) || (swAccel && matchAccelerator({ ...input, shift: false }, swAccel) && input.shift) || isBackquoteSwitch(input, k)) {
        e.preventDefault();
        ctx.switcherArmed = true;
        startSwitcherModWatch();
        ctx.win.webContents.send('menu-action', input.shift ? 'switch-win-prev' : 'switch-win-next');
      }
    });
    ctx.win.on('swipe', (e, dir) => {
      const wc = ctx.wins.get(ctx.focusedId)?.view.webContents; if (!wc) return;
      if (dir === 'right') wc.navigationHistory.goBack();
      if (dir === 'left') wc.navigationHistory.goForward();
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
    if (!extPopupPinned) closeExtPopupView();
    if (!ctx.popOpenState) return;
    ctx.popOpenState = null;
    if (ctx.popView) ctx.popView.setVisible(false);
    ctx.win?.webContents.send('pop-closed');
  }
  let extShellView = null;
  let extPopupView = null;
  let extAvatarView = null;
  let extMorphView = null;
  let extMorphReady = false;
  let extMorphToken = 0;
  let extMorphTimer = null;
  let extLastSnapshotUrl = '';
  let extPopupPinned = false;
  let extPopupMinimized = false;
  let extPopupPrewarmed = false;
  let extPopupContentReady = false;
  let extDrawerCompact = true;
  let extDrawerPos = null;
  let extDrawerSize = { width: 328, height: 480 };
  let extDragTimer = null;
  let extDragOrigin = null;
  let extAvatarUrl = '';
  let extAvatarPos = null;
  let extAvatarDragTimer = null;
  let extAvatarDragOrigin = null;
  let extAvatarDragged = false;
  const MUSE_SHELL_HEADER_H = 34;
  const MUSE_AVATAR_SIZE = 44;
  const MUSE_ORB_H = 52;
  const MUSE_ORB_RADIUS = 26;
  const MUSE_HOST_RE = new RegExp('^https?:\\/\\/([^/]+\\.)?(' + ['muse', 'ai'].join('\\.') + '|' + ['museai', 'com'].join('\\.') + ')(\\/|$)', 'i');
  let extOrbName = 'Muse';
  let extOrbActivity = '';
  let extOrbPollTimer = null;
  let extOrbPollBusy = false;
  let extOrbDirectUntil = 0;
  let extOrbClearTimer = null;
  const museUnreadTracker = createMuseUnreadTracker();
  let museUnreadLoggedSeed = false;
  const activeMuseNotifications = new Set();
  let lastMuseOsNotifyAt = 0;
  function getMuseOrbLabel() {
    return (extOrbActivity || '').trim() || (extOrbName || 'Muse').trim() || 'Muse';
  }
  function getMuseOrbWidth() {
    const txt = getMuseOrbLabel();
    let px = 0;
    for (const ch of txt) { px += ch.charCodeAt(0) > 255 ? 15 : 8.5; }
    return Math.max(118, Math.min(224, Math.round(74 + px)));
  }
  function stopMuseOrbPoll() {
    if (extOrbPollTimer) { clearInterval(extOrbPollTimer); extOrbPollTimer = null; }
  }
  function pushMuseOrbUnread(count = museUnreadTracker.getUnreadCount()) {
    const n = Math.max(0, Math.min(999, Number(count) || 0));
    if (extAvatarView?.webContents && !extAvatarView.webContents.isDestroyed()) {
      extAvatarView.webContents.executeJavaScript(`window.__setMuseUnread?.(${n})`).catch(() => {});
    }
  }
  function closeMuseNotifications() {
    for (const n of [...activeMuseNotifications]) {
      activeMuseNotifications.delete(n);
      try { n.close(); } catch {}
    }
  }
  function clearMuseUnread() {
    museUnreadTracker.reset();
    museUnreadLoggedSeed = false;
    pushMuseOrbUnread(0);
    closeMuseNotifications();
  }
  function beginMuseMinimizeTracking({ prewarm = false } = {}) {
    museUnreadTracker.beginMinimize({ prewarm });
    museUnreadLoggedSeed = false;
    pushMuseOrbUnread(museUnreadTracker.getUnreadCount());
  }
  function sendMuseSystemNotification({ reason = 'message', delta = 1, unreadCount = 1, preview = '' } = {}) {
    const notifyCfg = Object.assign(
      { enabled: true, dnd: false, sound: true, preview: 'always', cooldownSec: 6 },
      ctx.store?.settings?.notifications || {}
    );
    if (notifyCfg.enabled === false || notifyCfg.dnd === true) return false;
    const now = Date.now();
    const cooldownMs = Math.min(30000, Math.max(3000, (Number(notifyCfg.cooldownSec) || 6) * 1000));
    if (now - lastMuseOsNotifyAt < cooldownMs) return false;
    if (!Notification || typeof Notification.isSupported !== 'function' || !Notification.isSupported()) return false;
    const lang = ctx.store?.settings?.language || 'zh-CN';
    const isEn = lang === 'en-US';
    const isTw = lang === 'zh-TW';
    const name = (extOrbName || 'Muse').trim() || 'Muse';
    const title = reason === 'task_done'
      ? (isEn ? `${name} · Task Completed` : (isTw ? `${name} · 瀏覽器任務已完成` : `${name} · 浏览器任务已完成`))
      : (unreadCount > 1
        ? (isEn ? `${name} (${unreadCount} unread)` : (isTw ? `${name}（${unreadCount} 則未讀）` : `${name}（${unreadCount} 条未读）`))
        : name);
    const mainFocused = Boolean(ctx.win && !ctx.win.isDestroyed() && ctx.win.isFocused());
    const hidePreview = notifyCfg.preview === 'never' || (notifyCfg.preview === 'unlocked' && !mainFocused);
    const cleanPreview = normalizeMuseMessageText(preview).slice(0, 96);
    const fallbackBody = reason === 'task_done'
      ? (isEn ? 'Browser task finished. Click to view.' : (isTw ? '任務已完成，點擊展開查看' : '任务已完成，点击展开查看'))
      : (isEn
        ? `Received ${Math.max(1, delta)} new message${delta > 1 ? 's' : ''}`
        : (isTw ? `收到 ${Math.max(1, delta)} 則新訊息` : `收到 ${Math.max(1, delta)} 条新消息`));
    const body = (!hidePreview && cleanPreview) ? cleanPreview : fallbackBody;
    let icon = undefined;
    try {
      const avSrc = resolveMuseOrbAvatar();
      if (avSrc && avSrc.startsWith('data:image/')) {
        const img = nativeImage.createFromDataURL(avSrc);
        if (img && !img.isEmpty()) icon = img;
      }
    } catch {}
    try {
      const n = new Notification({
        title,
        body,
        silent: notifyCfg.sound === false,
        ...(icon ? { icon } : {}),
      });
      lastMuseOsNotifyAt = now;
      activeMuseNotifications.add(n);
      n.on('click', () => {
        activeMuseNotifications.delete(n);
        try {
          if (ctx.win && !ctx.win.isDestroyed()) {
            if (ctx.win.isMinimized()) ctx.win.restore();
            ctx.win.show();
            ctx.win.focus();
          }
          toggleExtDrawer({ forceOpen: true });
        } catch {}
      });
      n.on('close', () => { activeMuseNotifications.delete(n); });
      n.show();
      if (process.platform === 'darwin' && !mainFocused) {
        try { app.dock?.bounce?.('informational'); } catch {}
      }
      return true;
    } catch (err) {
      logger.debug('muse', 'OS notification failed', { error: String(err?.message || err) });
      return false;
    }
  }
  function pushMuseOrbStatus() {
    const labelJson = JSON.stringify(getMuseOrbLabel());
    const nmJson = JSON.stringify(extOrbName || 'Muse');
    const actJson = JSON.stringify(extOrbActivity || '');
    if (extAvatarView?.webContents && !extAvatarView.webContents.isDestroyed()) {
      extAvatarView.webContents.executeJavaScript(`window.__setMuseOrbStatus?.(${nmJson}, ${actJson}, ${labelJson})`).catch(() => {});
    }
    pushMuseOrbUnread();
    if (extPopupMinimized) positionExtAvatar();
  }
  function setMuseOrbActivity(text, holdMs = 7000) {
    const next = String(text || '').trim().slice(0, 32);
    if (extOrbClearTimer) { clearTimeout(extOrbClearTimer); extOrbClearTimer = null; }
    if (next) {
      extOrbActivity = next;
      extOrbDirectUntil = Date.now() + Math.max(1500, holdMs);
      pushMuseOrbStatus();
      extOrbClearTimer = setTimeout(() => {
        extOrbClearTimer = null;
        if (Date.now() >= extOrbDirectUntil) {
          extOrbDirectUntil = 0;
          if (extOrbActivity === next) {
            extOrbActivity = '';
            pushMuseOrbStatus();
          }
        }
      }, Math.max(1500, holdMs) + 120);
    } else {
      extOrbDirectUntil = 0;
      if (extOrbActivity) {
        extOrbActivity = '';
        pushMuseOrbStatus();
      }
    }
  }
  let extAvatarLastCheckAt = 0;
  async function pollMuseActivityOnce(view) {
    if (!extPopupMinimized || extOrbPollBusy || !view?.webContents || view.webContents.isDestroyed()) return;
    extOrbPollBusy = true;
    try {
      const frames = view.webContents.mainFrame?.framesInSubtree || [];
      const mf = frames.find(f => f && !f.isDestroyed() && MUSE_HOST_RE.test(String(f.url || '')));
      if (!mf) return;
      const res = await mf.executeJavaScript(`(() => {
        const vw = window.innerWidth || 360;
        const vh = window.innerHeight || 480;
        const NOISE_RE = /^(打开标签页|开启标签页|Open Tab|新对话|开启新对话|New Chat|消息|发送|Send|菜单|Menu|设置|Settings|历史记录|History|首页|Home|复制|Copy|重试|Retry|取消|Cancel|关闭|Close|浏览器|Browser|礼物|Gift)$/i;
        const ACTIVE_RE = /^(正在.{1,24}|思考中|深度思考|分析中|搜索中|检索中|读取中|处理中|执行中|生成中|回复中|浏览中|操作中|加载中|连接中|等待中|规划中|编写中|Thinking|Searching|Reading|Working|Running|Generating|Browsing|Loading|Analyzing|Processing|Planning)/i;
        const REPLY_QUOTE_RE = /^(?:正在回复(?!\\s*(?:中(?:\\s*(?:…|\\.{3})|$)|…|\\.{3}|$))[\\s@:：]*[^\\n·…]{1,24}|Replying\\s+to\\b.+)/i;
        const isVisible = el => {
          if (!el) return false;
          const st = getComputedStyle(el);
          if (st.display === 'none' || st.visibility === 'hidden' || parseFloat(st.opacity) < 0.1) return false;
          const r = el.getBoundingClientRect();
          return r.width >= 10 && r.height >= 10 && r.bottom > 0 && r.top < vh;
        };
        const els = document.querySelectorAll('div,button,header,section,span,p');
        let nameEl = null;
        let nameRect = null;
        let nameTxt = '';
        for (let i = 0; i < els.length; i++) {
          const el = els[i];
          if (el.children.length > 1) continue;
          if (el.closest('[data-panvo-tab-chip="1"],[data-panvo-status-bar="1"]')) continue;
          const r = el.getBoundingClientRect();
          if (r.width < 16 || r.height < 12 || r.height > 44 || r.top < 6 || r.top > 240) continue;
          const raw = (el.innerText || '').trim();
          if (/^Muse$/i.test(raw)) {
            if (!nameRect || r.height < nameRect.height) { nameEl = el; nameRect = r; nameTxt = raw; }
          }
        }
        // Locate floating mascot widget & composer subtrees first so bubble/status scanning excludes them
        let widgetRoot = null;
        if (nameEl) {
          widgetRoot = nameEl.parentElement;
          let cur = widgetRoot;
          for (let i = 0; i < 4 && cur && cur !== document.body; i++) {
            const pr = cur.getBoundingClientRect();
            if (pr.width <= vw * 0.72 && pr.height <= 210) {
              widgetRoot = cur;
              cur = cur.parentElement;
            } else {
              break;
            }
          }
          if (widgetRoot === document.body) widgetRoot = null;
        }
        let composerRoot = null;
        const compInp = document.querySelector('textarea, [contenteditable="true"], [role="textbox"]');
        if (compInp) {
          let cur = compInp.parentElement;
          for (let i = 0; i < 6 && cur && cur.parentElement && cur.parentElement !== document.body; i++) {
            if (cur.parentElement.getBoundingClientRect().height > 260) break;
            cur = cur.parentElement;
          }
          composerRoot = cur;
        }
        // Collect assistant-side reply bubbles (left-aligned rounded bubbles anywhere in chat DOM, including off-fold while hidden)
        const collectAssistantMessages = () => {
          const TASK_CARD_RE = /^(?:浏览器\\s*·|Browser\\s*·|\\d+\\s*条(?:新)?消息|\\d+\\s+new\\s+messages?$|让\\s*Muse\\s*控制此标签页|Panvo\\s+Local\\s+Command)/i;
          const nodes = document.querySelectorAll('article, [role="article"], [data-role*="assistant" i], [data-sender*="assistant" i], div');
          const cands = [];
          for (let i = 0; i < nodes.length; i++) {
            const el = nodes[i];
            if (composerRoot && composerRoot.contains(el)) continue;
            if (widgetRoot && widgetRoot.contains(el)) continue;
            if (el.closest('header, nav, button, textarea, input, [contenteditable="true"], [role="textbox"], [data-panvo-tab-chip="1"], [data-panvo-status-bar="1"]')) continue;
            const st = getComputedStyle(el);
            if (st.display === 'none' || st.visibility === 'hidden' || parseFloat(st.opacity) < 0.1) continue;
            if (st.position === 'fixed' || st.position === 'sticky') continue;
            const r = el.getBoundingClientRect();
            if (r.width < 32 || r.height < 22 || r.height > Math.max(vh * 1.8, 900)) continue;
            if (r.width > vw * 0.90) continue;
            const leftGap = r.left;
            const rightGap = vw - r.right;
            // Left-aligned assistant bubble: hugged near left edge and strictly closer to left than right
            if (leftGap < -4 || leftGap > vw * 0.22 || leftGap + 2 >= rightGap) continue;
            const bg = st.backgroundColor || '';
            const hasBubbleBg = bg && bg !== 'transparent' && bg !== 'rgba(0, 0, 0, 0)';
            // Grouped chat bubbles often have small 4px left corners and 18px right corners; inspect max across all 4 corners
            const maxRadius = Math.max(
              parseFloat(st.borderTopLeftRadius) || 0,
              parseFloat(st.borderTopRightRadius) || 0,
              parseFloat(st.borderBottomLeftRadius) || 0,
              parseFloat(st.borderBottomRightRadius) || 0
            );
            const isExplicitAssistant = el.matches('article, [role="article"], [data-role*="assistant" i], [data-sender*="assistant" i]');
            if (!isExplicitAssistant && !(hasBubbleBg && maxRadius >= 8)) continue;
            const txt = (el.innerText || '').trim().replace(/\\s+/g, ' ');
            if (!txt || txt.length < 2 || txt.length > 2000) continue;
            if (txt === nameTxt || NOISE_RE.test(txt) || ACTIVE_RE.test(txt) || REPLY_QUOTE_RE.test(txt) || TASK_CARD_RE.test(txt)) continue;
            cands.push({ el, text: txt.slice(0, 240) });
          }
          // Prefer innermost bubble elements so an outer rounded container never swallows individual replies
          const leaf = cands.filter(c => !cands.some(other => other !== c && c.el.contains(other.el)));
          return leaf.slice(-12).map(item => item.text);
        };
        const messages = collectAssistantMessages();
        let actText = '';
        let busy = false;
        // 1. Only inspect status text strictly inside the compact floating mascot widget container (never scrolled chat bubbles underneath)
        if (widgetRoot) {
          const wNodes = widgetRoot.querySelectorAll('div,span,p,button');
          for (let i = 0; i < wNodes.length; i++) {
            const el = wNodes[i];
            if (el === nameEl || el.children.length > 1 || !isVisible(el)) continue;
            const raw = (el.innerText || '').trim().replace(/\\s+/g, ' ');
            if (!raw || raw === nameTxt || raw.length < 2 || raw.length > 28 || NOISE_RE.test(raw) || REPLY_QUOTE_RE.test(raw)) continue;
            if (ACTIVE_RE.test(raw)) { actText = raw; busy = true; break; }
          }
        }
        // 2. Check explicit active-progress phrases in the viewport (strictly matching ACTIVE_RE, never composer reply-quote banners or chat messages)
        if (!actText) {
          let bestActive = null;
          for (let i = 0; i < els.length; i++) {
            const el = els[i];
            if (el.children.length > 1 || !isVisible(el)) continue;
            if (composerRoot && composerRoot.contains(el)) continue;
            if (el.closest('textarea, input, [contenteditable="true"], [role="textbox"], [data-panvo-tab-chip="1"], [data-panvo-status-bar="1"]')) continue;
            const r = el.getBoundingClientRect();
            if (r.height > 44) continue;
            const raw = (el.innerText || '').trim();
            if (!raw || raw.includes('\\n') || raw.length < 2 || raw.length > 28 || NOISE_RE.test(raw) || REPLY_QUOTE_RE.test(raw)) continue;
            if (ACTIVE_RE.test(raw)) {
              if (!bestActive || r.top > bestActive.top) bestActive = { text: raw, top: r.top };
            }
          }
          if (bestActive) { actText = bestActive.text; busy = true; }
        }
        // 3. Visible stop-generating button indicates Muse is actively replying
        if (!actText) {
          const stopBtn = document.querySelector('button[aria-label*="停止"], button[aria-label*="stop" i], button[title*="停止"], button[title*="stop" i]');
          if (stopBtn && isVisible(stopBtn)) {
            actText = '正在回复…';
            busy = true;
          }
        }
        // 4. Hidden internal status bar only when explicitly running in tabs
        if (!actText) {
          const sb = document.querySelector('[data-panvo-status-bar="1"]');
          const stTxt = (sb?.textContent || '').trim();
          if (stTxt && /(正在\\s*\\d+\\s*个标签页|is running in)/i.test(stTxt)) {
            actText = stTxt.slice(0, 28);
            busy = true;
          }
        }
        return { name: nameTxt || 'Muse', activity: actText, busy, messages };
      })()`, false).catch(() => null);
      let nextName = '';
      let nextAct = '';
      let isBusy = false;
      let assistantMessages = null;
      if (Array.isArray(res) && res.length > 0) {
        nextName = (res[0] || '').slice(0, 18) || extOrbName;
        nextAct = (res.slice(1).join(' · ') || '').slice(0, 32);
        isBusy = Boolean(nextAct);
      } else if (res && typeof res === 'object') {
        nextName = String(res.name || '').slice(0, 18) || extOrbName;
        nextAct = String(res.activity || '').slice(0, 32);
        isBusy = Boolean(res.busy || nextAct);
        if (Array.isArray(res.messages)) assistantMessages = res.messages;
      }
      if (nextName) {
        if (!nextAct && Date.now() < extOrbDirectUntil) {
          if (nextName !== extOrbName) {
            extOrbName = nextName;
            pushMuseOrbStatus();
          }
        } else if (nextName !== extOrbName || nextAct !== extOrbActivity) {
          extOrbName = nextName;
          extOrbActivity = nextAct;
          pushMuseOrbStatus();
        }
      }
      if (assistantMessages !== null) {
        let activeTasks = 0;
        try {
          const st = await view.webContents.executeJavaScript(`(async () => {
            try {
              const r = await chrome?.storage?.session?.get?.('muse.status');
              return Number(r?.['muse.status']?.node?.activeTasks) || 0;
            } catch { return 0; }
          })()`, false).catch(() => 0);
          activeTasks = Number(st) || 0;
        } catch {}
        const prevUnread = museUnreadTracker.getUnreadCount();
        const obs = museUnreadTracker.observe({
          messages: assistantMessages,
          busy: isBusy,
          activeTasks,
        });
        if (!museUnreadLoggedSeed && assistantMessages.length > 0) {
          museUnreadLoggedSeed = true;
          logger.info('muse-unread', 'poll-sample', { msgCount: assistantMessages.length, busy: isBusy, activeTasks, last: (assistantMessages[assistantMessages.length - 1] || '').slice(0, 48) });
        }
        if (obs.unreadCount !== prevUnread) {
          pushMuseOrbUnread(obs.unreadCount);
        }
        if (obs.notify) {
          const sent = sendMuseSystemNotification(obs.notify);
          logger.info('muse-unread', 'notify', { unreadCount: obs.unreadCount, delta: obs.delta, reason: obs.notify.reason, sent });
        }
      }
      const now = Date.now();
      if (!extAvatarUrl || now - extAvatarLastCheckAt > 6000) {
        extAvatarLastCheckAt = now;
        captureMuseAvatar(view).catch(() => {});
      }
    } catch {} finally {
      extOrbPollBusy = false;
    }
  }
  function startMuseOrbPoll(view) {
    stopMuseOrbPoll();
    pollMuseActivityOnce(view);
    extOrbPollTimer = setInterval(() => {
      if (!extPopupMinimized || !extPopupView || extPopupView.webContents.isDestroyed()) {
        stopMuseOrbPoll();
        return;
      }
      pollMuseActivityOnce(extPopupView);
    }, 800);
  }
  function getActiveOrbView() {
    if (extAvatarView && !extAvatarView.webContents.isDestroyed()) return extAvatarView;
    return null;
  }
  function applyMuseZoom() {
    if (extPopupView?.webContents && !extPopupView.webContents.isDestroyed()) {
      try { extPopupView.webContents.setZoomFactor(extDrawerCompact ? 0.86 : 1.0); } catch {}
    }
  }
  function loadSavedExtDrawerPos() {
    if (extDrawerPos) return extDrawerPos;
    try {
      const p = ctx.getMuseConfig?.().drawerPos;
      if (p && Number.isFinite(Number(p.x)) && Number.isFinite(Number(p.y))) {
        extDrawerPos = { x: Math.round(Number(p.x)), y: Math.round(Number(p.y)) };
      }
    } catch {}
    return extDrawerPos;
  }
  function saveExtDrawerPos(pos) {
    if (!pos || !Number.isFinite(Number(pos.x)) || !Number.isFinite(Number(pos.y))) return;
    const nextPos = { x: Math.round(Number(pos.x)), y: Math.round(Number(pos.y)) };
    extDrawerPos = nextPos;
    try {
      if (ctx.store) {
        if (!ctx.store.settings || typeof ctx.store.settings !== 'object') ctx.store.settings = {};
        const cur = ctx.getMuseConfig?.() || {};
        ctx.store.settings.museAssistant = { ...cur, drawerPos: nextPos };
        ctx.saveStoreSoon?.();
      }
    } catch {}
  }
  function stopExtDrawerDrag() {
    const hadDrag = Boolean(extDragOrigin);
    if (extDragTimer) { clearInterval(extDragTimer); extDragTimer = null; }
    extDragOrigin = null;
    if (hadDrag && extDrawerPos) saveExtDrawerPos(extDrawerPos);
  }
  const MUSE_SHELL_PAD_X = 16;
  const MUSE_SHELL_PAD_TOP = 12;
  const MUSE_SHELL_PAD_BOTTOM = 22;
  function getExtShellLogicalBounds() {
    if (!extShellView || extShellView.webContents.isDestroyed()) return null;
    const raw = extShellView.getBounds();
    if (!raw || raw.width <= MUSE_SHELL_PAD_X * 2) return null;
    return {
      x: raw.x + MUSE_SHELL_PAD_X,
      y: raw.y + MUSE_SHELL_PAD_TOP,
      width: raw.width - MUSE_SHELL_PAD_X * 2,
      height: raw.height - MUSE_SHELL_PAD_TOP - MUSE_SHELL_PAD_BOTTOM,
    };
  }
  function startExtDrawerDrag() {
    cancelExtMorph();
    stopExtDrawerDrag();
    if (!ctx.win || ctx.win.isDestroyed() || !extShellView || extShellView.webContents.isDestroyed()) return;
    const pt0 = screen.getCursorScreenPoint();
    const cur = getExtShellLogicalBounds() || extShellView.getBounds();
    const pw = cur.width || extDrawerSize.width || 328;
    const ph = cur.height || extDrawerSize.height || 480;
    extDragOrigin = { sx: pt0.x, sy: pt0.y, x: cur.x, y: cur.y, pw, ph };
    extDragTimer = setInterval(() => {
      if (!extDragOrigin || !ctx.win || ctx.win.isDestroyed() || !extShellView || extShellView.webContents.isDestroyed()) {
        stopExtDrawerDrag();
        return;
      }
      const pt = screen.getCursorScreenPoint();
      const b = ctx.win.getContentBounds();
      const maxX = Math.max(8, b.width - extDragOrigin.pw - 8);
      const maxY = Math.max(36, b.height - extDragOrigin.ph - 8);
      const nx = Math.max(8, Math.min(maxX, Math.round(extDragOrigin.x + (pt.x - extDragOrigin.sx))));
      const ny = Math.max(36, Math.min(maxY, Math.round(extDragOrigin.y + (pt.y - extDragOrigin.sy))));
      if (!extDrawerPos || extDrawerPos.x !== nx || extDrawerPos.y !== ny) {
        extDrawerPos = { x: nx, y: ny };
        layoutMuseViews(nx, ny, extDragOrigin.pw, extDragOrigin.ph);
      }
    }, 16);
  }
  function loadSavedExtAvatarPos() {
    if (extAvatarPos) return extAvatarPos;
    try {
      const p = ctx.getMuseConfig?.().orbPos;
      if (p && Number.isFinite(Number(p.x)) && Number.isFinite(Number(p.y))) {
        extAvatarPos = { x: Math.round(Number(p.x)), y: Math.round(Number(p.y)) };
      }
    } catch {}
    return extAvatarPos;
  }
  function saveExtAvatarPos(pos) {
    if (!pos || !Number.isFinite(Number(pos.x)) || !Number.isFinite(Number(pos.y))) return;
    const nextPos = { x: Math.round(Number(pos.x)), y: Math.round(Number(pos.y)) };
    extAvatarPos = nextPos;
    try {
      if (ctx.store) {
        if (!ctx.store.settings || typeof ctx.store.settings !== 'object') ctx.store.settings = {};
        const cur = ctx.getMuseConfig?.() || {};
        ctx.store.settings.museAssistant = { ...cur, orbPos: nextPos };
        ctx.saveStoreSoon?.();
      }
    } catch {}
  }
  function getExtAvatarBounds(b) {
    const w = getMuseOrbWidth();
    const h = MUSE_ORB_H;
    const minX = 8;
    const maxX = Math.max(minX, b.width - w - 8);
    const minY = 36;
    const maxY = Math.max(minY, b.height - h - 16);
    const saved = loadSavedExtAvatarPos();
    const rawX = saved ? saved.x : Math.max(12, b.width - w - 12);
    const rawY = saved ? saved.y : Math.max(44, Math.min(maxY, Math.round(b.height * 0.42)));
    const px = Math.max(minX, Math.min(maxX, Math.round(rawX)));
    const py = Math.max(minY, Math.min(maxY, Math.round(rawY)));
    return { x: px, y: py, width: w, height: h };
  }
  function positionExtAvatar() {
    const orbView = getActiveOrbView();
    if (!orbView || !ctx.win || ctx.win.isDestroyed()) return;
    const b = ctx.win.getContentBounds();
    const rect = getExtAvatarBounds(b);
    orbView.setBounds(rect);
  }
  function stopExtAvatarDrag(commit = true) {
    if (extAvatarDragTimer) { clearInterval(extAvatarDragTimer); extAvatarDragTimer = null; }
    const wasDragged = extAvatarDragged;
    const origin = extAvatarDragOrigin;
    extAvatarDragOrigin = null;
    extAvatarDragged = false;
    if (!commit || !origin) return;
    if (!wasDragged) {
      toggleExtDrawer({ forceOpen: true });
      return;
    }
    const orbView = getActiveOrbView();
    if (orbView && ctx.win && !ctx.win.isDestroyed()) {
      const b = ctx.win.getContentBounds();
      const cur = orbView.getBounds();
      const w = getMuseOrbWidth();
      const h = MUSE_ORB_H;
      const nx = Math.max(8, Math.min(Math.max(8, b.width - w - 8), Math.round(cur.x)));
      const ny = Math.max(36, Math.min(Math.max(36, b.height - h - 16), Math.round(cur.y)));
      saveExtAvatarPos({ x: nx, y: ny });
      positionExtAvatar();
    }
  }
  function startExtAvatarDrag() {
    cancelExtMorph();
    stopExtAvatarDrag(false);
    const orbView = getActiveOrbView();
    if (!ctx.win || ctx.win.isDestroyed() || !orbView) return;
    const pt0 = screen.getCursorScreenPoint();
    const cur = orbView.getBounds();
    extAvatarDragged = false;
    extAvatarDragOrigin = { sx: pt0.x, sy: pt0.y, x: cur.x, y: cur.y };
    extAvatarDragTimer = setInterval(() => {
      const liveOrb = getActiveOrbView();
      if (!extAvatarDragOrigin || !ctx.win || ctx.win.isDestroyed() || !liveOrb) {
        stopExtAvatarDrag(false);
        return;
      }
      const pt = screen.getCursorScreenPoint();
      const dx = pt.x - extAvatarDragOrigin.sx;
      const dy = pt.y - extAvatarDragOrigin.sy;
      if (!extAvatarDragged && Math.hypot(dx, dy) > 4) extAvatarDragged = true;
      if (!extAvatarDragged) return;
      const b = ctx.win.getContentBounds();
      const w = getMuseOrbWidth();
      const h = MUSE_ORB_H;
      const nx = Math.max(8, Math.min(Math.max(8, b.width - w - 8), Math.round(extAvatarDragOrigin.x + dx)));
      const ny = Math.max(36, Math.min(Math.max(36, b.height - h - 16), Math.round(extAvatarDragOrigin.y + dy)));
      liveOrb.setBounds({ x: nx, y: ny, width: w, height: h });
    }, 16);
  }
  function resolveMuseOrbAvatar() {
    if (extAvatarUrl) return extAvatarUrl;
    try {
      const cached = ctx.getMuseConfig?.().cachedAvatar;
      if (typeof cached === 'string' && cached.startsWith('data:image/')) {
        extAvatarUrl = cached;
        return cached;
      }
    } catch {}
    try {
      const profiles = ctx.store?.profiles;
      if (Array.isArray(profiles)) {
        const musePid = ctx.getMuseProfileId?.() || 'muse';
        const mp = profiles.find(p => p && (p.id === musePid || p.id === 'muse' || p.ownerClientId === 'muse'));
        if (mp && typeof mp.avatar === 'string' && mp.avatar.startsWith('data:image/')) {
          return mp.avatar;
        }
      }
    } catch {}
    try {
      const local = getMuseAvatarDataUrl(ctx);
      if (local) return local;
    } catch {}
    try {
      const preset = resolveAvatarByKey(ctx, 'preset:muse');
      if (preset) return preset;
    } catch {}
    return '';
  }
  function updateExtAvatarImage() {
    if (!extAvatarView?.webContents || extAvatarView.webContents.isDestroyed()) return;
    const srcJson = JSON.stringify(resolveMuseOrbAvatar());
    extAvatarView.webContents.executeJavaScript(`window.__setMuseAvatar?.(${srcJson})`).catch(() => {});
    pushMuseOrbStatus();
  }
  function museAvatarHTML(dark, avatarSrc, initUnread = 0) {
    const initSrc = JSON.stringify(avatarSrc || '');
    const initLbl = JSON.stringify(getMuseOrbLabel());
    const initCount = Math.max(0, Math.min(999, Number(initUnread) || 0));
    return 'data:text/html;charset=utf-8,' + encodeURIComponent(`<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><style>
      *{box-sizing:border-box;margin:0;padding:0;-webkit-user-select:none;font-family:-apple-system,"SF Pro Text","PingFang SC","Microsoft YaHei UI",sans-serif}
      html,body{width:100%;height:100%;overflow:hidden;background:transparent}
      .pill{position:relative;width:100%;height:100%;border-radius:26px;cursor:pointer;
        display:flex;align-items:center;gap:10px;padding:4px 16px 4px 4px;
        background:rgba(58,54,48,.86);backdrop-filter:blur(22px) saturate(1.4);-webkit-backdrop-filter:blur(22px) saturate(1.4);
        border:1px solid rgba(255,255,255,.22);box-shadow:inset 0 1px 0 rgba(255,255,255,.16);transition:background .15s}
      .pill:hover{background:rgba(68,64,58,.92)}
      .orb-wrap{position:relative;width:44px;height:44px;flex:none}
      .orb{width:44px;height:44px;border-radius:50%;background:#fff;
        display:flex;align-items:center;justify-content:center;overflow:hidden}
      .orb img{width:100%;height:100%;object-fit:cover;object-position:center top;display:none;-webkit-user-drag:none;user-select:none;pointer-events:none}
      .orb.has-img img{display:block}
      .orb .fb{color:#4f46e5;font-size:18px;font-weight:700}
      .orb.has-img .fb{display:none}
      .badge{position:absolute;top:-2px;right:-4px;min-width:18px;height:18px;padding:0 5px;border-radius:9px;
        background:#ff3b30;color:#fff;font-size:11px;font-weight:700;line-height:15px;
        display:none;align-items:center;justify-content:center;text-align:center;
        border:1.5px solid rgba(58,54,48,.94);box-shadow:0 1px 4px rgba(0,0,0,.35);
        pointer-events:none;z-index:2;transform-origin:center}
      .badge.show{display:flex}
      .badge.pop{animation:badgePop .32s cubic-bezier(.34,1.56,.64,1)}
      @keyframes badgePop{0%{transform:scale(.5)}100%{transform:scale(1)}}
      .lbl{flex:1;min-width:0;font-size:14.5px;font-weight:500;color:#fff;letter-spacing:.01em;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
    </style></head><body class="${dark ? 'dark' : ''}">
      <div class="pill" id="wrap" title="点击展开 Muse（可自由拖动位置）">
        <div class="orb-wrap">
          <div class="orb" id="orb"><img id="av" alt="Muse" draggable="false"><span class="fb">M</span></div>
          <span class="badge" id="badge"></span>
        </div>
        <div class="lbl" id="lbl"></div>
      </div>
    <script>
      const wrap = document.getElementById('wrap');
      const orb = document.getElementById('orb');
      const av = document.getElementById('av');
      const lbl = document.getElementById('lbl');
      const badge = document.getElementById('badge');
      let activeSrc = '';
      let prevUnread = 0;
      window.__setMuseAvatar = src => {
        const next = String(src || '').trim();
        if (!next) {
          if (!activeSrc) { orb.classList.remove('has-img'); av.removeAttribute('src'); }
          return;
        }
        if (next === activeSrc && orb.classList.contains('has-img')) return;
        const probe = new Image();
        probe.onload = () => {
          if (probe.naturalWidth > 16 && probe.naturalHeight > 16) {
            activeSrc = next;
            av.src = next;
            orb.classList.add('has-img');
          }
        };
        probe.onerror = () => {
          if (!activeSrc) orb.classList.remove('has-img');
        };
        probe.src = next;
      };
      window.__setMuseOrbStatus = (name, activity, label) => {
        lbl.textContent = label || activity || name || 'Muse';
      };
      window.__setMuseUnread = count => {
        const n = Math.max(0, Math.min(999, Number(count) || 0));
        if (n > 0) {
          badge.textContent = n > 99 ? '99+' : String(n);
          badge.classList.add('show');
          wrap.title = 'Muse（' + n + ' 条未读消息，点击展开）';
          if (n > prevUnread) {
            badge.classList.remove('pop');
            void badge.offsetWidth;
            badge.classList.add('pop');
          }
        } else {
          badge.textContent = '';
          badge.classList.remove('show', 'pop');
          wrap.title = '点击展开 Muse（可自由拖动位置）';
        }
        prevUnread = n;
      };
      window.__setMuseAvatar(${initSrc});
      window.__setMuseOrbStatus('', '', ${initLbl});
      window.__setMuseUnread(${initCount});
      let down = false;
      const finish = () => {
        if (!down) return;
        down = false;
        location.href = 'panvo-ext://avatar-drag-end';
      };
      wrap.addEventListener('dragstart', e => e.preventDefault());
      wrap.addEventListener('pointerdown', e => {
        if (e.button !== 0) return;
        e.preventDefault();
        down = true;
        try { wrap.setPointerCapture(e.pointerId); } catch {}
        location.href = 'panvo-ext://avatar-drag-start';
      });
      wrap.addEventListener('pointerup', finish);
      wrap.addEventListener('pointercancel', finish);
      wrap.addEventListener('lostpointercapture', finish);
      window.addEventListener('blur', finish);
    </script></body></html>`);
  }
  function ensureExtAvatarView() {
    if (extAvatarView?.webContents && !extAvatarView.webContents.isDestroyed()) {
      updateExtAvatarImage();
      return extAvatarView;
    }
    if (!ctx.win || ctx.win.isDestroyed()) return null;
    const view = new WebContentsView({
      webPreferences: { partition: ctx.PARTITION, contextIsolation: true, nodeIntegration: false, sandbox: true },
    });
    extAvatarView = view;
    try { view.setBackgroundColor('#00000000'); } catch {}
    view.setBorderRadius(MUSE_ORB_RADIUS);
    view.setVisible(false);
    ctx.win.contentView.addChildView(view);
    ensureExtMorphView();
    const awc = view.webContents;
    awc.on('will-navigate', (ev, navUrl) => {
      const target = String(navUrl || '');
      if (target.startsWith('panvo-ext://avatar-drag-start')) {
        ev.preventDefault();
        startExtAvatarDrag();
      } else if (target.startsWith('panvo-ext://avatar-drag-end')) {
        ev.preventDefault();
        stopExtAvatarDrag(true);
      }
    });
    awc.on('before-input-event', (ev, input) => {
      if (isMuseDrawerShortcut(input)) { ev.preventDefault(); toggleExtDrawer(); }
    });
    awc.once('destroyed', () => {
      stopExtAvatarDrag(false);
      if (extAvatarView === view) extAvatarView = null;
    });
    awc.on('did-finish-load', () => {
      pushMuseOrbUnread();
    });
    awc.loadURL(museAvatarHTML(nativeTheme.shouldUseDarkColors, resolveMuseOrbAvatar(), museUnreadTracker.getUnreadCount())).catch(() => {});
    return view;
  }
  function formatMuseAccelBadge(accel) {
    const raw = String(accel || 'Alt+Shift+M');
    if (!ctx.isMac) {
      return raw.replace(/CmdOrCtrl\+|Cmd\+|Command\+|Control\+|Ctrl\+/gi, 'Ctrl+');
    }
    return raw
      .replace(/CmdOrCtrl\+|Cmd\+|Command\+/gi, '⌘')
      .replace(/Control\+|Ctrl\+/gi, '⌃')
      .replace(/Alt\+|Option\+/gi, '⌥')
      .replace(/Shift\+/gi, '⇧');
  }
  function museShellHTML(dark) {
    const badge = formatMuseAccelBadge(ctx.getMuseConfig?.().shortcut || 'Alt+Shift+M');
    return 'data:text/html;charset=utf-8,' + encodeURIComponent(`<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><style>
      *{box-sizing:border-box;margin:0;padding:0;font-family:-apple-system,BlinkMacSystemFont,"SF Pro Display","Segoe UI Variable","Segoe UI","PingFang SC","Microsoft YaHei UI","Microsoft YaHei",sans-serif;-webkit-user-select:none}
      html,body{width:100%;height:100%;overflow:hidden;background:transparent}
      body{padding:${MUSE_SHELL_PAD_TOP}px ${MUSE_SHELL_PAD_X}px ${MUSE_SHELL_PAD_BOTTOM}px ${MUSE_SHELL_PAD_X}px}
      .shell{width:100%;height:100%;border-radius:16px;display:flex;flex-direction:column;overflow:hidden;
        background:rgba(247,248,252,.97);border:1px solid rgba(15,23,42,.24);
        box-shadow:0 12px 26px -4px rgba(15,23,42,.22),0 4px 10px -1px rgba(15,23,42,.14),0 0 0 .5px rgba(15,23,42,.12),inset 0 1px 0 rgba(255,255,255,.95);
        backdrop-filter:blur(24px);-webkit-backdrop-filter:blur(24px);color:#1d1d1f}
      body.dark .shell{background:rgba(26,28,36,.95);border-color:rgba(255,255,255,.18);
        box-shadow:0 14px 28px -4px rgba(0,0,0,.55),0 4px 12px rgba(0,0,0,.36),0 0 0 .5px rgba(255,255,255,.08),inset 0 1px 0 rgba(255,255,255,.14);color:#f5f5f7}
      .hd{position:relative;height:34px;display:flex;align-items:center;justify-content:space-between;padding:0 10px 0 12px;flex:none;
        cursor:grab;border-bottom:1px solid rgba(15,23,42,.07)}
      .hd:active{cursor:grabbing}
      body.dark .hd{border-bottom-color:rgba(255,255,255,.08)}
      .lights{display:flex;align-items:center;gap:7px;z-index:1}
      .tl{width:12px;height:12px;border-radius:50%;display:inline-flex;align-items:center;justify-content:center;
        text-decoration:none;cursor:pointer;position:relative;transition:filter .12s,transform .1s}
      .tl:active{transform:scale(.9);filter:brightness(.88)}
      .tl.red{background:#ff5f57;border:.5px solid rgba(224,68,62,.85)}
      .tl.yel{background:#febc2e;border:.5px solid rgba(216,158,36,.85)}
      .tl.grn{background:#28c840;border:.5px solid rgba(26,171,41,.85)}
      .tl svg{width:7px;height:7px;stroke:rgba(70,12,8,.78);stroke-width:2.2;stroke-linecap:round;stroke-linejoin:round;fill:none;opacity:0;transition:opacity .12s}
      .tl.yel svg{stroke:rgba(120,72,0,.82)}
      .tl.grn svg{stroke:rgba(0,82,16,.82)}
      .lights:hover .tl svg{opacity:1}
      .brand{position:absolute;left:50%;transform:translateX(-50%);display:flex;align-items:center;gap:6px;pointer-events:none}
      .dot{width:7px;height:7px;border-radius:50%;background:linear-gradient(135deg,#38bdf8,#6366f1);box-shadow:0 0 0 2.5px rgba(99,102,241,.16);flex:none}
      .title{font-size:12.5px;font-weight:600;letter-spacing:-.01em}
      .body-slot{flex:1;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:10px;opacity:.72}
      .spin{width:20px;height:20px;border-radius:50%;border:2px solid rgba(99,102,241,.22);border-top-color:#6366f1;animation:sp .8s linear infinite}
      body.dark .spin{border-color:rgba(255,255,255,.16);border-top-color:#818cf8}
      .load-txt{font-size:12px;font-weight:500;opacity:.7}
      .login-slot{flex:1;display:none;flex-direction:column;align-items:center;justify-content:center;gap:12px;padding:24px;text-align:center}
      .lg-badge{width:54px;height:54px;border-radius:16px;display:flex;align-items:center;justify-content:center;
        background:linear-gradient(135deg,#6366f1,#8b5cf6);color:#fff;font-size:24px;font-weight:700;
        box-shadow:0 10px 24px rgba(99,102,241,.28)}
      .lg-title{font-size:16px;font-weight:600;letter-spacing:-.01em}
      .lg-sub{font-size:12.5px;opacity:.68;line-height:1.5;max-width:240px}
      .lg-btn{margin-top:6px;display:inline-flex;align-items:center;justify-content:center;min-width:148px;height:36px;padding:0 18px;
        border-radius:999px;background:linear-gradient(135deg,#4f46e5,#6366f1);color:#fff;font-size:13px;font-weight:600;
        text-decoration:none;box-shadow:0 6px 16px rgba(79,70,229,.28);transition:transform .12s,filter .12s}
      .lg-btn:hover{filter:brightness(1.06)}
      .lg-btn:active{transform:scale(.97)}
      .lg-retry{font-size:12px;opacity:.62;color:inherit;text-decoration:none;padding:4px 8px;border-radius:8px;transition:opacity .12s}
      .lg-retry:hover{opacity:.95}
      @keyframes sp{to{transform:rotate(360deg)}}
    </style></head><body class="${dark ? 'dark' : ''}"><div class="shell">
      <div class="hd" id="hd" title="按住拖动移动窗口">
        <div class="lights">
          <a class="tl red" href="panvo-ext://close" title="关闭窗口（Muse 保持最小化运行，可在设置中退出）"><svg viewBox="0 0 12 12"><path d="M3 3l6 6M9 3l-6 6"/></svg></a>
          <a class="tl yel" id="tl-min" href="panvo-ext://minimize" title="最小化到顶部 (${badge})"><svg viewBox="0 0 12 12"><path d="M2.5 6h7"/></svg></a>
          <a class="tl grn" href="panvo-ext://toggle-size" title="切换迷你/标准尺寸"><svg viewBox="0 0 12 12"><path d="M3 7.5V9h1.5M9 4.5V3H7.5M3 9l6-6"/></svg></a>
        </div>
        <div class="brand"><span class="dot"></span><span class="title">Muse</span></div>
      </div>
      <div class="body-slot" id="loading-slot">
        <div class="spin"></div>
        <div class="load-txt" id="load-txt">正在连接 Muse…</div>
        <div id="loading-slow" style="display:none;flex-direction:column;align-items:center;gap:8px;margin-top:8px">
          <div style="font-size:11.5px;opacity:.62;max-width:230px;line-height:1.45" id="slow-hint">扩展响应较慢，可重试或直接打开网页</div>
          <div style="display:flex;gap:8px;margin-top:2px">
            <a class="lg-btn" style="min-width:96px;height:30px;font-size:12px;margin-top:0;padding:0 14px" href="panvo-ext://reload">重新加载</a>
            <a class="lg-retry" style="display:inline-flex;align-items:center;height:30px;padding:0 10px;border:1px solid rgba(128,128,128,.28);border-radius:999px;opacity:.85" href="panvo-ext://signin">打开网页</a>
          </div>
        </div>
      </div>
      <div class="login-slot" id="login-slot">
        <div class="lg-badge">M</div>
        <div class="lg-title">登录 Muse</div>
        <div class="lg-sub">登录账号后即可在侧边栏使用 Muse</div>
        <a class="lg-btn" href="panvo-ext://signin">登录 Muse</a>
        <a class="lg-retry" href="panvo-ext://reload">已登录？刷新重试</a>
      </div>
    </div><script>
      window.__setMuseShortcut = txt => {
        const m = document.getElementById('tl-min'); if (m) m.title = '最小化到顶部 (' + txt + ')';
      };
      let slowTm = null;
      const armSlowTimer = () => {
        if (slowTm) clearTimeout(slowTm);
        slowTm = setTimeout(() => {
          const ld = document.getElementById('loading-slot');
          if (ld && getComputedStyle(ld).display !== 'none') {
            window.__setMuseLoadingSlow?.(true, '正在同步登录态，若未登录可直接打开网页');
          }
        }, 2000);
      };
      window.__setMuseShellState = mode => {
        const ld = document.getElementById('loading-slot');
        const lg = document.getElementById('login-slot');
        const sl = document.getElementById('loading-slow');
        const isLogin = mode === 'login';
        if (ld) ld.style.display = isLogin ? 'none' : 'flex';
        if (lg) lg.style.display = isLogin ? 'flex' : 'none';
        if (sl && !isLogin) sl.style.display = 'none';
        if (isLogin) { if (slowTm) { clearTimeout(slowTm); slowTm = null; } }
        else armSlowTimer();
      };
      window.__setMuseLoadingSlow = (show, msg) => {
        const sl = document.getElementById('loading-slow');
        const hint = document.getElementById('slow-hint');
        if (hint && msg) hint.textContent = msg;
        if (sl) sl.style.display = show ? 'flex' : 'none';
      };
      armSlowTimer();
      const hd = document.getElementById('hd');
      let dragging = false;
      const endDrag = () => {
        if (!dragging) return;
        dragging = false;
        location.href = 'panvo-ext://drag-end';
      };
      hd.addEventListener('pointerdown', e => {
        if (e.button !== 0 || e.target.closest('a,button')) return;
        dragging = true;
        try { hd.setPointerCapture(e.pointerId); } catch {}
        location.href = 'panvo-ext://drag-start';
      });
      hd.addEventListener('pointerup', endDrag);
      hd.addEventListener('pointercancel', endDrag);
      hd.addEventListener('lostpointercapture', endDrag);
      window.addEventListener('blur', endDrag);
    </script></body></html>`);
  }
  function ensureExtShellView() {
    if (extShellView?.webContents && !extShellView.webContents.isDestroyed()) {
      return extShellView;
    }
    if (!ctx.win || ctx.win.isDestroyed()) return null;
    const view = new WebContentsView({
      webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true },
    });
    extShellView = view;
    try { view.setBackgroundColor('#00000000'); } catch {}
    view.setBorderRadius(0);
    view.setVisible(false);
    ctx.win.contentView.addChildView(view);
    const swc = view.webContents;
    swc.on('will-navigate', (ev, navUrl) => {
      const target = String(navUrl || '');
      if (target.startsWith('panvo-ext://close')) {
        ev.preventDefault();
        minimizeExtPopupView();
      } else if (target.startsWith('panvo-ext://minimize')) {
        ev.preventDefault();
        minimizeExtPopupView();
      } else if (target.startsWith('panvo-ext://toggle-size')) {
        ev.preventDefault();
        extDrawerCompact = !extDrawerCompact;
        applyMuseZoom();
        positionExtDrawer();
      } else if (target.startsWith('panvo-ext://drag-start')) {
        ev.preventDefault();
        startExtDrawerDrag();
      } else if (target.startsWith('panvo-ext://drag-end')) {
        ev.preventDefault();
        stopExtDrawerDrag();
      } else if (target.startsWith('panvo-ext://signin')) {
        ev.preventDefault();
        const loginUrl = 'https://' + ['muse', 'ai'].join('.');
        if (ctx.win && !ctx.win.isDestroyed()) {
          ctx.win.webContents.send('open-window', { url: loginUrl, profileId: '', forceNew: true });
        }
        startMuseShellLoginPoll();
      } else if (target.startsWith('panvo-ext://reload')) {
        ev.preventDefault();
        setMuseShellState('loading');
        Promise.resolve(ctx.hasMuseAuthSession?.()).catch(() => false).then(signedIn => {
          if (signedIn) {
            ctx._museAllowSubFrame = true;
            stopMuseShellLoginPoll();
            const ext = findMuseExtension();
            if (ext) {
              closeExtPopupView();
              openExtPopupView({ winId: null, extId: ext.id, url: ext.url, pinned: true, useCmdChannel: true });
            }
          } else {
            ctx._museAllowSubFrame = false;
            setMuseShellState('login');
          }
        });
      }
    });
    swc.on('before-input-event', (ev, input) => {
      if (isMuseDrawerShortcut(input)) { ev.preventDefault(); toggleExtDrawer(); return; }
      if (input.type === 'keyDown' && input.key === 'Escape' && !extPopupPinned) { ev.preventDefault(); closeExtPopupView(); }
    });
    swc.once('destroyed', () => {
      stopExtDrawerDrag();
      stopMuseShellLoginPoll();
      if (extShellView === view) extShellView = null;
    });
    swc.once('did-finish-load', () => {
      if (extShellPendingMode) setMuseShellState(extShellPendingMode);
    });
    swc.loadURL(museShellHTML(nativeTheme.shouldUseDarkColors)).catch(() => {});
    ensureExtMorphView();
    return view;
  }
  let extShellPendingMode = 'loading';
  let extShellLoginPollTimer = null;
  function setMuseShellState(mode) {
    extShellPendingMode = mode === 'login' ? 'login' : 'loading';
    if (extShellView?.webContents && !extShellView.webContents.isDestroyed()) {
      extShellView.webContents.executeJavaScript(`window.__setMuseShellState?.(${JSON.stringify(extShellPendingMode)})`).catch(() => {});
    }
  }
  function stopMuseShellLoginPoll() {
    if (extShellLoginPollTimer) { clearInterval(extShellLoginPollTimer); extShellLoginPollTimer = null; }
  }
  function startMuseShellLoginPoll() {
    if (extShellLoginPollTimer) return;
    const startedAt = Date.now();
    let checking = false;
    let lastSyncAt = 0;
    let webSignedInSince = 0;
    let didFallbackReload = false;
    extShellLoginPollTimer = setInterval(async () => {
      if (checking) return;
      if (Date.now() - startedAt > 10 * 60 * 1000) { stopMuseShellLoginPoll(); return; }
      if (!extPopupView || !extShellView) { stopMuseShellLoginPoll(); return; }
      checking = true;
      try {
        const drawerSignedIn = Boolean(await isMuseDrawerSignedIn().catch(() => false));
        if (drawerSignedIn) {
          stopMuseShellLoginPoll();
          try { ctx.onMuseAuthVerified?.(); } catch {}
          return;
        }
        const webSignedIn = Boolean(await isMuseWebWindowSignedIn().catch(() => false));
        if (webSignedIn) {
          const now = Date.now();
          if (!webSignedInSince) webSignedInSince = now;
          if (now - lastSyncAt > 2200) {
            lastSyncAt = now;
            await triggerMuseAuthSync();
          }
          if (!didFallbackReload && now - webSignedInSince > 4500) {
            didFallbackReload = true;
            ctx._museAllowSubFrame = true;
            setMuseShellState('loading');
            try { await session.fromPartition(ctx.PARTITION)?.cookies?.flushStore?.(); } catch {}
            const ext = findMuseExtension();
            if (ext && extPopupView) {
              const wasMin = extPopupMinimized;
              closeExtPopupView();
              openExtPopupView({ winId: null, extId: ext.id, url: ext.url, pinned: !wasMin, useCmdChannel: true });
            }
          }
        } else {
          webSignedInSince = 0;
        }
      } catch {} finally { checking = false; }
    }, 1000);
  }
  function museMorphHTML() {
    return 'data:text/html;charset=utf-8,' + encodeURIComponent(`<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><style>
      *{box-sizing:border-box;margin:0;padding:0;user-select:none;pointer-events:none;font-family:-apple-system,"SF Pro Text","PingFang SC","Microsoft YaHei UI",sans-serif}
      html,body{width:100%;height:100%;overflow:hidden;background:transparent}
      #card{position:fixed;left:0;top:0;width:0;height:0;overflow:hidden;opacity:0;will-change:left,top,width,height,border-radius,opacity,box-shadow}
      .layer{position:absolute;inset:0;width:100%;height:100%}
      .layer-pill{display:flex;align-items:center;gap:10px;padding:4px 16px 4px 4px;background:rgba(58,54,48,.88);border:1px solid rgba(255,255,255,.22);box-shadow:inset 0 1px 0 rgba(255,255,255,.16);border-radius:inherit}
      .p-orb{width:44px;height:44px;border-radius:50%;flex:none;background:#fff;display:flex;align-items:center;justify-content:center;overflow:hidden}
      .p-orb img{width:100%;height:100%;object-fit:cover;object-position:center top;display:none}
      .p-orb.has-img img{display:block}
      .p-orb .fb{color:#4f46e5;font-size:18px;font-weight:700}
      .p-orb.has-img .fb{display:none}
      .p-lbl{flex:1;min-width:0;font-size:14.5px;font-weight:500;color:#fff;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
      .layer-win{display:flex;flex-direction:column;background:rgba(248,249,252,.96);border:1px solid rgba(15,23,42,.20);border-radius:inherit;transform-origin:center center}
      body.dark .layer-win{background:rgba(28,30,36,.94);border-color:rgba(255,255,255,.14)}
      .w-hdr{height:34px;flex:none;display:flex;align-items:center;justify-content:center;position:relative;border-bottom:1px solid rgba(15,23,42,.08);padding:0 12px}
      body.dark .w-hdr{border-bottom-color:rgba(255,255,255,.08)}
      .w-dots{position:absolute;left:12px;display:flex;gap:7px}
      .w-dots i{width:11px;height:11px;border-radius:50%;display:block}
      .w-dots i:nth-child(1){background:#ff5f57}
      .w-dots i:nth-child(2){background:#febc2e}
      .w-dots i:nth-child(3){background:#28c840}
      .w-title{font-size:12.5px;font-weight:600;color:rgba(15,23,42,.82);display:flex;align-items:center;gap:6px}
      body.dark .w-title{color:rgba(255,255,255,.88)}
      .w-title b{width:7px;height:7px;border-radius:50%;background:#3b82f6;display:inline-block}
      .w-body{flex:1;min-height:0;position:relative;overflow:hidden;background:transparent}
      .w-body img{width:100%;height:100%;object-fit:cover;object-position:top left;display:none}
      .w-body.has-snap img{display:block}
    </style></head><body>
      <div id="card">
        <div class="layer layer-win" id="l-win">
          <div class="w-hdr"><div class="w-dots"><i></i><i></i><i></i></div><div class="w-title"><b></b>Muse</div></div>
          <div class="w-body" id="w-body"><img id="w-snap" alt=""></div>
        </div>
        <div class="layer layer-pill" id="l-pill">
          <div class="p-orb" id="p-orb"><img id="p-av" alt=""><span class="fb">M</span></div>
          <div class="p-lbl" id="p-lbl">Muse</div>
        </div>
      </div>
    <script>
      const card = document.getElementById('card');
      const lWin = document.getElementById('l-win');
      const lPill = document.getElementById('l-pill');
      const pOrb = document.getElementById('p-orb');
      const pAv = document.getElementById('p-av');
      const pLbl = document.getElementById('p-lbl');
      const wBody = document.getElementById('w-body');
      const wSnap = document.getElementById('w-snap');
      let activeAnims = [];
      const cancelAll = () => { for (const a of activeAnims) { try { a.cancel(); } catch {} } activeAnims = []; };
      window.__cancelMuseMorph = () => { cancelAll(); card.style.opacity = '0'; };
      window.__playMuseMorph = cfg => new Promise(resolve => {
        cancelAll();
        if (!cfg || !cfg.from || !cfg.to) { resolve(); return; }
        if (typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches) { resolve(); return; }
        document.body.classList.toggle('dark', !!cfg.dark);
        pLbl.textContent = cfg.label || 'Muse';
        if (cfg.avatarSrc) { pAv.src = cfg.avatarSrc; pOrb.classList.add('has-img'); } else { pOrb.classList.remove('has-img'); pAv.removeAttribute('src'); }
        if (cfg.snapshotSrc) { wSnap.src = cfg.snapshotSrc; wBody.classList.add('has-snap'); } else { wBody.classList.remove('has-snap'); wSnap.removeAttribute('src'); }
        const isOpen = cfg.dir === 'open';
        const dur = Math.max(160, Math.min(480, Number(cfg.duration) || (isOpen ? 310 : 270)));
        const ease = isOpen ? 'cubic-bezier(0.16, 1, 0.3, 1)' : 'cubic-bezier(0.22, 1, 0.36, 1)';
        const f = cfg.from, t = cfg.to;
        const rFrom = (isOpen ? 26 : 16) + 'px';
        const rTo = (isOpen ? 16 : 26) + 'px';
        const shPill = '0 8px 24px rgba(0,0,0,.22)';
        const shWin = '0 18px 48px rgba(0,0,0,.26)';
        card.style.opacity = '1';
        card.style.left = f.x + 'px';
        card.style.top = f.y + 'px';
        card.style.width = f.width + 'px';
        card.style.height = f.height + 'px';
        card.style.borderRadius = rFrom;
        const aCard = card.animate([
          { left: f.x + 'px', top: f.y + 'px', width: f.width + 'px', height: f.height + 'px', borderRadius: rFrom, boxShadow: isOpen ? shPill : shWin },
          { left: t.x + 'px', top: t.y + 'px', width: t.width + 'px', height: t.height + 'px', borderRadius: rTo, boxShadow: isOpen ? shWin : shPill },
        ], { duration: dur, easing: ease, fill: 'forwards' });
        const aPill = lPill.animate(isOpen
          ? [{ opacity: 1, offset: 0 }, { opacity: 0, offset: 0.45 }, { opacity: 0, offset: 1 }]
          : [{ opacity: 0, offset: 0 }, { opacity: 0, offset: 0.42 }, { opacity: 1, offset: 1 }],
          { duration: dur, easing: 'ease-out', fill: 'forwards' }
        );
        const aWin = lWin.animate(isOpen
          ? [{ opacity: 0, transform: 'scale(0.96)', offset: 0 }, { opacity: 0.35, transform: 'scale(0.985)', offset: 0.25 }, { opacity: 1, transform: 'scale(1)', offset: 1 }]
          : [{ opacity: 1, transform: 'scale(1)', offset: 0 }, { opacity: 0.25, transform: 'scale(0.97)', offset: 0.55 }, { opacity: 0, transform: 'scale(0.94)', offset: 1 }],
          { duration: dur, easing: ease, fill: 'forwards' }
        );
        activeAnims = [aCard, aPill, aWin];
        aCard.onfinish = () => resolve();
        aCard.oncancel = () => resolve();
      });
    </script></body></html>`);
  }
  function ensureExtMorphView() {
    if (extMorphView?.webContents && !extMorphView.webContents.isDestroyed()) return extMorphView;
    if (!ctx.win || ctx.win.isDestroyed()) return null;
    const view = new WebContentsView({
      webPreferences: { partition: ctx.PARTITION, contextIsolation: true, nodeIntegration: false, sandbox: true },
    });
    extMorphView = view;
    extMorphReady = false;
    try { view.setBackgroundColor('#00000000'); } catch {}
    view.setVisible(false);
    ctx.win.contentView.addChildView(view);
    const mwc = view.webContents;
    mwc.once('did-finish-load', () => { if (extMorphView === view) extMorphReady = true; });
    mwc.once('destroyed', () => { if (extMorphView === view) { extMorphView = null; extMorphReady = false; } });
    mwc.loadURL(museMorphHTML()).catch(() => {});
    return view;
  }
  function cancelExtMorph() {
    extMorphToken++;
    if (extMorphTimer) { clearTimeout(extMorphTimer); extMorphTimer = null; }
    if (extMorphView && !extMorphView.webContents.isDestroyed()) {
      try { extMorphView.setVisible(false); } catch {}
      try { extMorphView.webContents.executeJavaScript('window.__cancelMuseMorph?.()').catch(() => {}); } catch {}
    }
  }
  async function captureMuseSnapshotQuick(view, timeoutMs = 45) {
    try {
      const pwc = view?.webContents;
      if (!pwc || pwc.isDestroyed()) return extLastSnapshotUrl || '';
      const snap = await Promise.race([
        pwc.capturePage().then(img => {
          if (!img || img.isEmpty()) return '';
          const sz = img.getSize();
          const resized = sz.width > 380 ? img.resize({ width: 380, quality: 'good' }) : img;
          return 'data:image/jpeg;base64,' + resized.toJPEG(82).toString('base64');
        }).catch(() => ''),
        new Promise(r => setTimeout(() => r(''), timeoutMs)),
      ]);
      if (snap) extLastSnapshotUrl = snap;
      return snap || extLastSnapshotUrl || '';
    } catch {
      return extLastSnapshotUrl || '';
    }
  }
  function runMuseMorph({ dir, from, to, snapshotSrc = '', onCommit }) {
    cancelExtMorph();
    const token = extMorphToken;
    const commit = () => {
      if (token !== extMorphToken) return;
      try { onCommit?.(); } catch {}
    };
    const mv = ensureExtMorphView();
    if (!mv || !extMorphReady || !ctx.win || ctx.win.isDestroyed() || !from || !to) {
      commit();
      return;
    }
    const b = ctx.win.getContentBounds();
    const dur = dir === 'open' ? 310 : 270;
    try {
      mv.setBounds({ x: 0, y: 0, width: Math.max(1, b.width), height: Math.max(1, b.height) });
      ctx.win.contentView.addChildView(mv);
      mv.setVisible(true);
    } catch {
      commit();
      return;
    }
    let finished = false;
    const done = () => {
      if (finished) return;
      finished = true;
      if (extMorphTimer) { clearTimeout(extMorphTimer); extMorphTimer = null; }
      if (token !== extMorphToken) return;
      commit();
      setTimeout(() => {
        if (token === extMorphToken && extMorphView && !extMorphView.webContents.isDestroyed()) {
          try { extMorphView.setVisible(false); } catch {}
        }
      }, 28);
    };
    extMorphTimer = setTimeout(done, dur + 120);
    const payload = {
      dir,
      from,
      to,
      duration: dur,
      dark: nativeTheme.shouldUseDarkColors,
      avatarSrc: resolveMuseOrbAvatar(),
      label: getMuseOrbLabel(),
      snapshotSrc: snapshotSrc || extLastSnapshotUrl || '',
    };
    mv.webContents.executeJavaScript(`window.__playMuseMorph?.(${JSON.stringify(payload)})`).then(done).catch(done);
  }
  function layoutMuseViews(px, py, pw, ph) {
    extDrawerSize = { width: pw, height: ph };
    if (extShellView && !extShellView.webContents.isDestroyed()) {
      extShellView.setBounds({
        x: px - MUSE_SHELL_PAD_X,
        y: py - MUSE_SHELL_PAD_TOP,
        width: pw + MUSE_SHELL_PAD_X * 2,
        height: ph + MUSE_SHELL_PAD_TOP + MUSE_SHELL_PAD_BOTTOM,
      });
      if (extPopupView && !extPopupView.webContents.isDestroyed()) {
        extPopupView.setBounds({
          x: px + 1,
          y: py + MUSE_SHELL_HEADER_H,
          width: Math.max(200, pw - 2),
          height: Math.max(200, ph - MUSE_SHELL_HEADER_H - 1),
        });
      }
    } else if (extPopupView && !extPopupView.webContents.isDestroyed()) {
      extPopupView.setBounds({ x: px, y: py, width: pw, height: ph });
    }
  }
  function findMuseExtension() {
    try {
      const ses = session.fromPartition(ctx.PARTITION);
      const extApi = ses.extensions || ses;
      const list = extApi && extApi.getAllExtensions ? extApi.getAllExtensions() : [];
      const hit = list.find(x => {
        const name = String(x?.name || x?.manifest?.name || '');
        const desc = String(x?.manifest?.description || '');
        const p = String(x?.path || '');
        return /\bmuse\b|muse\s*(ai|assistant|extension|panvo)/i.test(name)
          || /muse\.ai|museai\.com|muse-panvo/i.test(desc + ' ' + p);
      });
      if (!hit) return null;
      const m = hit.manifest || {};
      const rel = m.side_panel?.default_path || m.action?.default_popup || '';
      if (!rel) return null;
      return {
        id: hit.id,
        name: hit.name || m.name || 'Muse',
        version: m.version || hit.version || '',
        path: hit.path || '',
        url: `chrome-extension://${hit.id}/${String(rel).replace(/^\/+/, '')}`,
      };
    } catch { return null; }
  }
  function getExtDrawerBounds(b) {
    const defaultPy = 42;
    const pw = extDrawerCompact
      ? Math.max(300, Math.min(332, Math.round(b.width * 0.23), b.width - 24))
      : Math.max(360, Math.min(410, Math.round(b.width * 0.30), b.width - 24));
    const ph = extDrawerCompact
      ? Math.max(380, Math.min(490, Math.round(b.height * 0.58), b.height - defaultPy - 24))
      : Math.max(460, Math.min(640, Math.round(b.height * 0.80), b.height - defaultPy - 24));
    const maxX = Math.max(8, b.width - pw - 8);
    const maxY = Math.max(36, b.height - ph - 8);
    const saved = loadSavedExtDrawerPos();
    let px;
    let py;
    if (saved) {
      px = Math.max(8, Math.min(maxX, saved.x));
      py = Math.max(36, Math.min(maxY, saved.y));
    } else if (!ctx.getMuseConfig?.().configured) {
      px = Math.max(8, b.width - pw - 12);
      py = Math.max(36, Math.min(maxY, defaultPy));
    } else {
      const orb = getExtAvatarBounds(b);
      const gap = 10;
      const leftX = orb.x - pw - gap;
      const rightX = orb.x + orb.width + gap;
      const preferLeft = (orb.x + orb.width / 2) >= b.width / 2;
      if (preferLeft && leftX >= 8) {
        px = leftX;
        py = Math.max(36, Math.min(maxY, orb.y));
      } else if (!preferLeft && rightX <= maxX) {
        px = rightX;
        py = Math.max(36, Math.min(maxY, orb.y));
      } else if (leftX >= 8) {
        px = leftX;
        py = Math.max(36, Math.min(maxY, orb.y));
      } else if (rightX <= maxX) {
        px = rightX;
        py = Math.max(36, Math.min(maxY, orb.y));
      } else {
        px = Math.max(8, Math.min(maxX, orb.x));
        const belowY = orb.y + orb.height + gap;
        const aboveY = orb.y - ph - gap;
        if (belowY <= maxY) py = belowY;
        else if (aboveY >= 36) py = aboveY;
        else py = Math.max(36, Math.min(maxY, orb.y));
      }
    }
    return { x: px, y: py, width: pw, height: ph };
  }
  function positionExtDrawer() {
    if (!extPopupView || !ctx.win || ctx.win.isDestroyed()) return;
    const b = ctx.win.getContentBounds();
    const rect = getExtDrawerBounds(b);
    if (extPopupPrewarmed) {
      // Keep prewarmed Muse off-screen (clipped outside window) with full logical size
      // so Chromium renders BeginMainFrame/rAF inside the cross-origin muse.ai iframe.
      try {
        extPopupView.setBounds({
          x: -20000,
          y: -20000,
          width: Math.max(200, rect.width - 2),
          height: Math.max(200, rect.height - MUSE_SHELL_HEADER_H - 1),
        });
      } catch {}
      return;
    }
    if (extDrawerPos) extDrawerPos = { x: rect.x, y: rect.y };
    layoutMuseViews(rect.x, rect.y, rect.width, rect.height);
  }
  let extAvatarFetchCacheSrc = '';
  let extAvatarFetchCacheData = '';
  let extAvatarLastLogKey = '';
  let extAvatarLastLogAt = 0;
  function logMuseAvatar(level, msg, meta = {}, throttleMs = 15000) {
    const key = `${level}:${msg}:${meta.reason || ''}:${meta.source || ''}`;
    const now = Date.now();
    if (key === extAvatarLastLogKey && now - extAvatarLastLogAt < throttleMs) return;
    extAvatarLastLogKey = key;
    extAvatarLastLogAt = now;
    const fn = level === 'warn' ? logger.warn : logger.info;
    try { fn('muse-avatar', msg, meta); } catch {}
  }
  async function fetchMuseAvatarViaSession(pwc, url, referer, diag = null) {
    const setDiag = (patch) => { if (diag && typeof diag === 'object') Object.assign(diag, patch); };
    if (!url || !pwc || pwc.isDestroyed()) {
      setDiag({ reason: 'invalid-target' });
      return '';
    }
    if (url === extAvatarFetchCacheSrc && extAvatarFetchCacheData) {
      setDiag({ reason: 'cache-hit' });
      return extAvatarFetchCacheData;
    }
    try {
      const ses = pwc.session;
      if (!ses || typeof ses.fetch !== 'function') {
        setDiag({ reason: 'no-session-fetch' });
        return '';
      }
      const resp = await ses.fetch(url, referer ? { headers: { Referer: referer } } : undefined);
      if (!resp || !resp.ok) {
        setDiag({ reason: 'http-not-ok', status: resp ? resp.status : 0 });
        return '';
      }
      const ct = String(resp.headers?.get?.('content-type') || '').toLowerCase();
      if (ct && !ct.startsWith('image/')) {
        setDiag({ reason: 'non-image-ct', status: resp.status, ct: ct.slice(0, 60) });
        return '';
      }
      const ab = await resp.arrayBuffer();
      const buf = Buffer.from(ab);
      if (!buf || buf.length < 120 || buf.length > 3 * 1024 * 1024) {
        setDiag({ reason: 'bad-size', status: resp.status, ct: ct.slice(0, 60), bytes: buf ? buf.length : 0 });
        return '';
      }
      const mime = ct.startsWith('image/') ? ct.split(';')[0].trim() : 'image/png';
      if (!mime.includes('svg')) {
        const ni = nativeImage.createFromBuffer(buf);
        if (!ni || ni.isEmpty()) {
          setDiag({ reason: 'decode-empty', status: resp.status, ct: mime, bytes: buf.length });
          return '';
        }
        const sz = ni.getSize();
        if (sz.width < 24 || sz.height < 24) {
          setDiag({ reason: 'too-small', status: resp.status, ct: mime, bytes: buf.length, size: `${sz.width}x${sz.height}` });
          return '';
        }
      }
      const dataUrl = `data:${mime};base64,${buf.toString('base64')}`;
      extAvatarFetchCacheSrc = url;
      extAvatarFetchCacheData = dataUrl;
      setDiag({ reason: 'ok', status: resp.status, ct: mime, bytes: buf.length });
      return dataUrl;
    } catch (err) {
      setDiag({ reason: 'fetch-error', error: String(err?.message || err).slice(0, 140) });
      return '';
    }
  }
  async function captureMuseAvatar(view, opts = {}) {
    try {
      const pwc = view?.webContents;
      if (!pwc || pwc.isDestroyed() || extPopupView !== view) {
        logMuseAvatar('info', 'capture skipped', { reason: 'view-invalid', hasPwc: !!pwc, sameView: extPopupView === view }, 30000);
        return '';
      }
      const frames = pwc.mainFrame?.framesInSubtree || pwc.mainFrame?.frames || [];
      const childFrame = frames.find(f => {
        try { return !f.isDestroyed() && MUSE_HOST_RE.test(String(f.url || '')); } catch { return false; }
      });
      if (!childFrame) {
        const frameUrls = frames.slice(0, 6).map(f => {
          try { return String(f.url || '').slice(0, 100); } catch { return '<err>'; }
        });
        logMuseAvatar('warn', 'capture missed', { reason: 'no-child-frame', frameCount: frames.length, frameUrls, allowPageCrop: !!opts.allowPageCrop }, 20000);
        return '';
      }
      const frameUrlShort = String(childFrame.url || '').slice(0, 100);
      let jsError = '';
      const captured = await childFrame.executeJavaScript(`(() => {
        const vw = window.innerWidth || 360;
        const isVisible = el => {
          if (!el) return false;
          const st = getComputedStyle(el);
          if (st.display === 'none' || st.visibility === 'hidden' || parseFloat(st.opacity) < 0.1) return false;
          const r = el.getBoundingClientRect();
          return r.width >= 20 && r.height >= 20 && r.bottom > 0 && r.right > 0;
        };
        const isScreenshotLike = (el, src) => {
          const attr = ((el.className || '') + ' ' + (el.id || '') + ' ' + (el.getAttribute?.('alt') || '') + ' ' + (src || '')).toLowerCase();
          if (/screenshot|screen-shot|capture|snapshot|preview|thumb|webpage|tab-preview|attachment|banner|cover/.test(attr)) return true;
          let p = el.parentElement;
          for (let i = 0; i < 4 && p && p !== document.body; i++) {
            const pt = (p.innerText || '').trim();
            if (pt.length <= 240 && /(打开标签页|开启标签页|Open Tab|浏览器\\s*[\\n·]|失败\\s*·)/i.test(pt)) return true;
            p = p.parentElement;
          }
          return false;
        };
        const drawToDataUrl = (source, sw, sh) => {
          try {
            const size = 96;
            const c = document.createElement('canvas');
            c.width = size; c.height = size;
            const g = c.getContext('2d', { willReadFrequently: true });
            if (!g) return '';
            const scale = Math.max(size / sw, size / sh);
            const dw = sw * scale, dh = sh * scale;
            const dx = (size - dw) / 2, dy = Math.min(0, (size - dh) * 0.15);
            g.drawImage(source, dx, dy, dw, dh);
            const data = g.getImageData(0, 0, size, size).data;
            let nonEmpty = 0, firstR = -1, firstG = -1, firstB = -1, colorDiff = 0;
            for (let i = 0; i < data.length; i += 16) {
              const a = data[i + 3];
              if (a > 24) {
                nonEmpty++;
                if (firstR === -1) { firstR = data[i]; firstG = data[i + 1]; firstB = data[i + 2]; }
                else if (Math.abs(data[i] - firstR) + Math.abs(data[i + 1] - firstG) + Math.abs(data[i + 2] - firstB) > 24) {
                  colorDiff++;
                }
              }
            }
            if (nonEmpty < 32 || colorDiff < 6) return '';
            return c.toDataURL('image/png');
          } catch {
            return '';
          }
        };
        const queryAllDeep = (root, sel) => {
          const out = [];
          const seen = new Set();
          const walk = node => {
            if (!node || seen.has(node)) return;
            seen.add(node);
            try {
              if (typeof node.querySelectorAll === 'function') {
                for (const el of node.querySelectorAll(sel)) out.push(el);
                for (const host of node.querySelectorAll('*')) {
                  if (host.shadowRoot) walk(host.shadowRoot);
                }
              }
            } catch {}
          };
          walk(root);
          return out;
        };
        const collectFromRoot = (root, isWidgetScope) => {
          const out = [];
          if (!root) return out;
          for (const img of queryAllDeep(root, 'img')) {
            if (!img.complete || img.naturalWidth < 24 || img.naturalHeight < 24) continue;
            if (!isVisible(img)) continue;
            const r = img.getBoundingClientRect();
            if (r.width < 22 || r.height < 22 || r.width > 180 || r.height > 220) continue;
            if (r.width / r.height > 1.35 || r.height / r.width > 2.4) continue;
            const src = img.currentSrc || img.src || '';
            if (!src || (src.startsWith('data:image/svg+xml') && r.width < 32)) continue;
            if (!isWidgetScope && isScreenshotLike(img, src)) continue;
            out.push({ type: 'img', el: img, src, rect: { x: r.left, y: r.top, width: r.width, height: r.height }, area: r.width * r.height });
          }
          for (const el of queryAllDeep(root, 'svg image')) {
            if (!isVisible(el)) continue;
            const r = el.getBoundingClientRect();
            if (r.width < 22 || r.height < 22 || r.width > 180 || r.height > 220) continue;
            if (r.width / r.height > 1.35 || r.height / r.width > 2.4) continue;
            const src = el.getAttribute('href') || el.getAttribute('xlink:href') || '';
            if (!src) continue;
            if (!isWidgetScope && isScreenshotLike(el, src)) continue;
            out.push({ type: 'bg', src, rect: { x: r.left, y: r.top, width: r.width, height: r.height }, area: r.width * r.height });
          }
          for (const el of queryAllDeep(root, 'canvas, video')) {
            if (!isVisible(el)) continue;
            const r = el.getBoundingClientRect();
            const maxW = isWidgetScope ? Math.max(240, vw * 0.95) : 240;
            const maxH = isWidgetScope ? 320 : 260;
            const maxAR = isWidgetScope ? 2.6 : 1.85;
            if (r.width < 24 || r.height < 24 || r.width > maxW || r.height > maxH) continue;
            if (r.width / r.height > maxAR || r.height / r.width > 2.8) continue;
            const isVideo = el.tagName === 'VIDEO';
            const poster = isVideo ? String(el.getAttribute('poster') || el.poster || '').trim() : '';
            if (!isWidgetScope && isScreenshotLike(el, poster)) continue;
            const sw = isVideo ? (el.videoWidth || 0) : (el.width || 0);
            const sh = isVideo ? (el.videoHeight || 0) : (el.height || 0);
            if (!isVideo && (!sw || !sh || sw < 24 || sh < 24)) continue;
            out.push({ type: 'media', el, sw, sh, poster, rect: { x: r.left, y: r.top, width: r.width, height: r.height }, area: r.width * r.height });
          }
          for (const el of queryAllDeep(root, 'div, span, a, button')) {
            if (!isVisible(el)) continue;
            const st = getComputedStyle(el);
            const bg = st.backgroundImage || '';
            if (!bg || bg === 'none' || !bg.includes('url(')) continue;
            const m = bg.match(/url\\(["']?([^"')]+)["']?\\)/i);
            if (!m || !m[1]) continue;
            const r = el.getBoundingClientRect();
            if (r.width < 24 || r.height < 24 || r.width > 180 || r.height > 220) continue;
            if (r.width / r.height > 1.35 || r.height / r.width > 2.4) continue;
            if (!isWidgetScope && isScreenshotLike(el, m[1])) continue;
            out.push({ type: 'bg', src: m[1], rect: { x: r.left, y: r.top, width: r.width, height: r.height }, area: r.width * r.height });
          }
          return out;
        };
        const extractCandidate = item => {
          if (item.type === 'img') {
            const snap = drawToDataUrl(item.el, item.el.naturalWidth, item.el.naturalHeight);
            if (snap) return { dataUrl: snap };
            if (item.src.startsWith('data:image/')) return { dataUrl: item.src };
            if (/^(https?:|chrome-extension:)/i.test(item.src)) return { url: item.src, rect: item.rect };
            return { rect: item.rect };
          }
          if (item.type === 'media') {
            if (item.sw >= 24 && item.sh >= 24) {
              const snap = drawToDataUrl(item.el, item.sw, item.sh);
              if (snap) return { dataUrl: snap };
            }
            if (item.poster) {
              if (item.poster.startsWith('data:image/')) return { dataUrl: item.poster };
              if (/^(https?:|chrome-extension:)/i.test(item.poster)) return { url: item.poster, rect: item.rect };
            }
            return { rect: item.rect };
          }
          if (item.type === 'bg') {
            if (item.src.startsWith('data:image/')) return { dataUrl: item.src };
            if (/^(https?:|chrome-extension:)/i.test(item.src)) return { url: item.src, rect: item.rect };
            return { rect: item.rect };
          }
          return null;
        };
        // 1. Anchor to the \"Muse\" badge and inspect its floating mascot container first
        let nameEl = null;
        let nameRect = null;
        const textEls = queryAllDeep(document, 'div,span,p,button,header');
        for (let i = 0; i < textEls.length; i++) {
          const el = textEls[i];
          if (el.children.length > 1) continue;
          const r = el.getBoundingClientRect();
          if (r.width < 16 || r.height < 12 || r.height > 44 || r.top < 6 || r.top > 260) continue;
          const txt = (el.innerText || el.textContent || '').trim();
          if (/^Muse$/i.test(txt)) {
            if (!nameRect || r.height < nameRect.height) { nameEl = el; nameRect = r; }
          }
        }
        if (nameEl) {
          let cur = nameEl.parentElement || (nameEl.getRootNode?.().host || null);
          for (let i = 0; i < 6 && cur && cur !== document.body; i++) {
            const pr = cur.getBoundingClientRect();
            if (pr.width <= vw * 0.96 && pr.height <= 320) {
              const found = collectFromRoot(cur, true);
              if (found.length > 0) {
                found.sort((a, b) => b.area - a.area);
                for (const item of found) {
                  const res = extractCandidate(item);
                  if (res && (res.dataUrl || res.url || res.rect)) return res;
                }
              }
            } else {
              break;
            }
            cur = cur.parentElement || (cur.getRootNode?.().host || null);
          }
          // 2. If mascot media is in a sibling floating layer directly overlapping/above nameRect
          const allNear = collectFromRoot(document, true).filter(item => {
            const r = item.rect;
            const cx = r.x + r.width / 2;
            const nameCx = nameRect.left + nameRect.width / 2;
            const alignedX = Math.abs(cx - nameCx) <= Math.max(80, r.width * 1.15);
            const aboveOrOver = r.y <= nameRect.bottom + 24 && (r.y + r.height) >= nameRect.top - 120;
            return alignedX && aboveOrOver;
          });
          allNear.sort((a, b) => b.area - a.area);
          for (const item of allNear) {
            const res = extractCandidate(item);
            if (res && (res.dataUrl || res.url || res.rect)) return res;
          }
        }
        // 3. Last resort: top-center compact portrait/square avatar (never wide chat screenshots)
        const topCenter = collectFromRoot(document, false).filter(item => {
          const r = item.rect;
          const cx = r.x + r.width / 2;
          return r.y >= 0 && r.y <= 180 && r.width >= 28 && r.width <= 200 && Math.abs(cx - vw / 2) <= vw * 0.28;
        });
        topCenter.sort((a, b) => b.area - a.area);
        for (const item of topCenter) {
          const res = extractCandidate(item);
          if (res && (res.dataUrl || res.url || res.rect)) return res;
        }
        // 4. Compact square top-center avatar fallback (handles animated VIDEO mascots without "Muse" text node)
        const topSquare = collectFromRoot(document, true).filter(item => {
          const r = item.rect;
          const cx = r.x + r.width / 2;
          return r.y >= 0 && r.y <= 100 && r.width >= 32 && r.width <= 120 && Math.abs(r.width - r.height) <= 12 && Math.abs(cx - vw / 2) <= vw * 0.25;
        });
        topSquare.sort((a, b) => b.area - a.area);
        for (const item of topSquare) {
          const res = extractCandidate(item);
          if (res && (res.dataUrl || res.url || res.rect)) return res;
        }
        const rawImgs = queryAllDeep(document, 'img');
        const rawMedia = queryAllDeep(document, 'canvas, video');
        const sampleEl = el => {
          try {
            const r = el.getBoundingClientRect();
            const st = getComputedStyle(el);
            const rawSrc = el.tagName === 'IMG' ? String(el.currentSrc || el.src || '') : '';
            const src = rawSrc ? rawSrc.split('?')[0].split('#')[0].slice(0, 60) : '';
            return {
              tag: el.tagName,
              x: Math.round(r.left),
              y: Math.round(r.top),
              w: Math.round(r.width),
              h: Math.round(r.height),
              sw: el.tagName === 'IMG' ? el.naturalWidth : (el.tagName === 'VIDEO' ? el.videoWidth : el.width),
              sh: el.tagName === 'IMG' ? el.naturalHeight : (el.tagName === 'VIDEO' ? el.videoHeight : el.height),
              op: st.opacity,
              disp: st.display,
              vis: st.visibility,
              ...(src ? { src } : {}),
            };
          } catch { return { tag: el?.tagName || '?' }; }
        };
        return {
          _miss: true,
          vw,
          vh: window.innerHeight || 0,
          nameFound: !!nameEl,
          nameRect: nameRect ? { x: Math.round(nameRect.left), y: Math.round(nameRect.top), w: Math.round(nameRect.width), h: Math.round(nameRect.height) } : null,
          imgCount: rawImgs.length,
          mediaCount: rawMedia.length,
          samples: [...rawMedia.slice(0, 2), ...rawImgs.slice(0, 2)].map(sampleEl),
        };
      })()`).catch(err => {
        jsError = String(err?.message || err).slice(0, 140);
        return null;
      });
      if (jsError) {
        logMuseAvatar('warn', 'capture missed', { reason: 'js-error', error: jsError, frameUrl: frameUrlShort }, 15000);
        return '';
      }
      let valid = '';
      let source = '';
      let fetchDiag = null;
      let cropError = '';
      if (captured && typeof captured === 'object' && !captured._miss) {
        if (typeof captured.dataUrl === 'string' && /^data:image\//i.test(captured.dataUrl.trim())) {
          valid = captured.dataUrl.trim();
          source = 'dataUrl';
        } else if (typeof captured.url === 'string' && /^(https?|chrome-extension):\/\//i.test(captured.url.trim())) {
          // Convert to data: URL because extAvatarView loads from an opaque data:text/html origin
          fetchDiag = {};
          valid = await fetchMuseAvatarViaSession(pwc, captured.url.trim(), String(childFrame.url || ''), fetchDiag);
          if (valid) source = 'fetch';
        }
        // Fallback for WebGL/Live2D canvases, blob media, or blocked fetches: crop the exact DOM-verified rect from a live capturePage
        if (!valid && opts.allowPageCrop && captured.rect && !pwc.isDestroyed()) {
          try {
            const frameOff = await pwc.executeJavaScript(`(() => {
              const f = document.querySelector('iframe.panel-frame, iframe[src*="muse"]');
              if (!f) return { x: 0, y: 0 };
              const r = f.getBoundingClientRect();
              return { x: r.left || 0, y: r.top || 0 };
            })()`).catch(() => ({ x: 0, y: 0 }));
            const zoom = pwc.getZoomFactor?.() || 1;
            const r = captured.rect;
            const side = Math.max(28, Math.min(r.width, r.height));
            const cx = Math.max(0, Math.round((frameOff.x + r.x + (r.width - side) / 2) * zoom));
            const cy = Math.max(0, Math.round((frameOff.y + r.y) * zoom));
            const cw = Math.max(24, Math.round(side * zoom));
            const ch = Math.max(24, Math.round(side * zoom));
            const shot = await pwc.capturePage({ x: cx, y: cy, width: cw, height: ch });
            if (shot && !shot.isEmpty()) {
              const resized = shot.resize({ width: 96, height: 96, quality: 'good' });
              valid = 'data:image/png;base64,' + resized.toPNG().toString('base64');
              source = 'crop';
            }
          } catch (err) {
            cropError = String(err?.message || err).slice(0, 140);
          }
        }
      }
      if (valid && valid !== extAvatarUrl) {
        extAvatarUrl = valid;
        try {
          if (valid.length < 300000 && ctx.getMuseConfig?.().cachedAvatar !== valid) {
            ctx.updateMuseConfig?.({ cachedAvatar: valid });
          }
        } catch {}
        updateExtAvatarImage();
        logMuseAvatar('info', 'capture ok', { source, len: valid.length, frameUrl: frameUrlShort }, 5000);
      } else if (!valid && !extAvatarUrl) {
        const reason = captured?._miss ? 'no-candidate' : (fetchDiag?.reason || (cropError ? 'crop-error' : (opts.allowPageCrop ? 'crop-miss' : 'no-data-crop-disabled')));
        logMuseAvatar('warn', 'capture missed', {
          reason,
          vw: captured?._miss ? captured.vw : undefined,
          vh: captured?._miss ? captured.vh : undefined,
          nameFound: captured?._miss ? captured.nameFound : undefined,
          nameRect: captured?._miss ? captured.nameRect : undefined,
          imgCount: captured?._miss ? captured.imgCount : undefined,
          mediaCount: captured?._miss ? captured.mediaCount : undefined,
          samples: captured?._miss ? captured.samples : undefined,
          hasUrl: !!captured?.url,
          urlPrefix: captured?.url ? String(captured.url).slice(0, 80) : undefined,
          hasRect: !!captured?.rect,
          allowPageCrop: !!opts.allowPageCrop,
          fetchDiag: fetchDiag || undefined,
          cropError: cropError || undefined,
          frameUrl: frameUrlShort,
        }, 15000);
      }
      return valid;
    } catch (err) {
      logMuseAvatar('warn', 'capture error', { reason: 'unexpected', error: String(err?.message || err).slice(0, 140) }, 15000);
      return '';
    }
  }
  function minimizeExtPopupView() {
    stopExtDrawerDrag();
    if (!extPopupView) return { ok: false, minimized: false };
    const viewRef = extPopupView;
    const wasMinimized = extPopupMinimized;
    const b = ctx.win && !ctx.win.isDestroyed() ? ctx.win.getContentBounds() : null;
    let fromRect = null;
    if (b && !wasMinimized) {
      try {
        const live = getExtShellLogicalBounds();
        if (live && live.width > 120 && live.height > 120) fromRect = live;
      } catch {}
      if (!fromRect) fromRect = getExtDrawerBounds(b);
      saveExtDrawerPos({ x: fromRect.x, y: fromRect.y });
    }
    const toRect = b ? getExtAvatarBounds(b) : null;
    const focusUnderlying = () => {
      try {
        const ft = ctx.focusedId ? ctx.wins.get(ctx.focusedId) : null;
        const fwc = ft?.view?.webContents;
        if (fwc && !fwc.isDestroyed()) fwc.focus();
        else if (ctx.win && !ctx.win.isDestroyed()) ctx.win.webContents.focus();
      } catch {}
    };
    extPopupMinimized = true;
    extPopupPinned = true;
    if (ctx.extPopupMeta) ctx.extPopupMeta.pinned = true;
    const av = ensureExtAvatarView();
    if (av) {
      updateExtAvatarImage();
      positionExtAvatar();
      try { ctx.win.contentView.addChildView(av); } catch {}
    }
    const commitMinimize = () => {
      if (!extPopupMinimized || extPopupView !== viewRef) return;
      try { viewRef.setVisible(false); } catch {}
      try { extShellView?.setVisible(false); } catch {}
      if (av && !av.webContents.isDestroyed()) {
        positionExtAvatar();
        try { ctx.win.contentView.addChildView(av); } catch {}
        try { av.setVisible(true); } catch {}
      }
      focusUnderlying();
    };
    const avatarRace = !wasMinimized
      ? Promise.race([captureMuseAvatar(viewRef, { allowPageCrop: true }).catch(() => ''), new Promise(r => setTimeout(() => r(''), 220))])
      : Promise.resolve('');
    if (!wasMinimized && fromRect && toRect && extMorphReady) {
      Promise.all([captureMuseSnapshotQuick(viewRef, 45), avatarRace]).then(([snap]) => {
        if (!extPopupMinimized || extPopupView !== viewRef) return;
        try { viewRef.setVisible(false); } catch {}
        try { extShellView?.setVisible(false); } catch {}
        try { av?.setVisible(false); } catch {}
        runMuseMorph({ dir: 'close', from: fromRect, to: toRect, snapshotSrc: snap, onCommit: commitMinimize });
      }).catch(() => {
        try { viewRef.setVisible(false); } catch {}
        try { extShellView?.setVisible(false); } catch {}
        commitMinimize();
      });
    } else if (!wasMinimized && !extAvatarUrl) {
      avatarRace.finally(() => {
        if (!extPopupMinimized || extPopupView !== viewRef) return;
        try { viewRef.setVisible(false); } catch {}
        try { extShellView?.setVisible(false); } catch {}
        commitMinimize();
      });
    } else {
      try { viewRef.setVisible(false); } catch {}
      try { extShellView?.setVisible(false); } catch {}
      commitMinimize();
    }
    if (!wasMinimized) beginMuseMinimizeTracking({ prewarm: false });
    startMuseOrbPoll(viewRef);
    if (wasMinimized) captureMuseAvatar(viewRef).catch(() => {});
    return { ok: true, open: false, pinned: true, minimized: true };
  }
  function dismissExtPopupView() {
    if (!extPopupView || extPopupMinimized) return;
    if (extPopupPinned) {
      if (ctx.getMuseConfig?.().minimizeOnBlankClick === false) return;
      minimizeExtPopupView();
    } else {
      closeExtPopupView();
    }
  }
  function cleanContextUrl(rawUrl) {
    const s = String(rawUrl || '').trim();
    if (!s || s.startsWith('chrome-extension://')) return '';
    try {
      const u = new URL(s);
      const drop = new Set(['sxsrf','ved','ei','gs_lcrp','opi','sa','aqs','sourceid','oq','uact','iflsig','bih','biw','dpr','sca_esv','fbclid','gclid','spm','vd_source','client']);
      for (const k of [...u.searchParams.keys()]) {
        if (drop.has(k.toLowerCase()) || k.toLowerCase().startsWith('utm_')) u.searchParams.delete(k);
      }
      const cleaned = u.toString();
      return cleaned.length > 180 ? cleaned.slice(0, 179) + '…' : cleaned;
    } catch {
      return s.length > 180 ? s.slice(0, 179) + '…' : s;
    }
  }
  function isMuseGatewayLocked() {
    return Boolean(
      extPopupView && !extPopupView.webContents.isDestroyed()
      && ctx.extPopupMeta?.useCmdChannel
      && ctx.cmdChannelView?.webContents && !ctx.cmdChannelView.webContents.isDestroyed()
    );
  }
  function ensureCmdChannelView() {
    if (ctx.cmdChannelView && ctx.cmdChannelView.webContents && !ctx.cmdChannelView.webContents.isDestroyed()) {
      return ctx.cmdChannelView;
    }
    if (!ctx.win || ctx.win.isDestroyed()) return null;
    const view = new WebContentsView({
      webPreferences: {
        partition: ctx.PARTITION,
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
      },
    });
    ctx.cmdChannelView = view;
    const cwc = view.webContents;
    try { cwc.setMaxListeners?.(30); } catch {}
    ctx.installSessionHandlers(cwc.session);
    ctx.installLanCertTrust(cwc.session);
    ctx.installNetAdBlock(cwc.session);
    try { cwc.setBackgroundThrottling(false); } catch {}
    view.setVisible(false);
    view.setBounds({ x: 0, y: 0, width: 800, height: 600 });
    try { ctx.win.contentView.addChildView(view); } catch {}
    raiseSystemOverlays();
    cwc.on('will-navigate', (ev, navUrl) => {
      if (isLocalCmdUrl(navUrl) || isLocalCmdLoopbackUrl(navUrl)) return;
      ev.preventDefault();
    });
    cwc.setWindowOpenHandler(({ url: cu }) => {
      if (cu && /^https?:/i.test(cu) && ctx.win && !ctx.win.isDestroyed()) {
        ctx.win.webContents.send('open-window', { url: cu });
      }
      return { action: 'deny' };
    });
    cwc.once('destroyed', () => {
      if (ctx.cmdChannelView === view) ctx.cmdChannelView = null;
    });
    if (ctx.chromeExts && ctx.win && !ctx.win.isDestroyed()) {
      try {
        if (ctx.chromeExts.ctx?.store) {
          ctx.chromeExts.ctx.store.addWindow(ctx.win);
          ctx.chromeExts.ctx.store.lastFocusedWindowId = ctx.win.id;
          ctx.chromeExts.ctx.store.windowDetailsCache?.delete?.(ctx.win.id);
        }
        if (!ctx.chromeExts.ctx?.store?.getTabById?.(cwc.id)) ctx.chromeExts.addTab(cwc, ctx.win);
        ctx.chromeExts.api?.tabs?.createTabDetails?.(cwc);
      } catch (err) { console.warn('[cmd-channel] addTab:', err?.message || err); }
    }
    let cmdFailRetries = 0;
    let cmdStallRetries = 0;
    let cmdLoadWatchTimer = null;
    const clearCmdLoadWatch = () => {
      if (cmdLoadWatchTimer) { clearTimeout(cmdLoadWatchTimer); cmdLoadWatchTimer = null; }
    };
    const getCmdHomeUrl = () => getLocalCmdRedirectUrl('https' + '://' + CMD_HOST + '/') || ('https' + '://' + CMD_HOST + '/');
    const loadCmdHome = (forceReload = false) => {
      if (ctx.cmdChannelView !== view || cwc.isDestroyed()) return;
      const u = cwc.getURL() || '';
      if (!forceReload && (isLocalCmdUrl(u) || isLocalCmdLoopbackUrl(u))) return;
      const target = getCmdHomeUrl();
      cwc._cmdLoadStartedAt = Date.now();
      clearCmdLoadWatch();
      cmdLoadWatchTimer = setTimeout(() => {
        cmdLoadWatchTimer = null;
        if (ctx.cmdChannelView !== view || cwc.isDestroyed()) return;
        const curU = cwc.getURL() || '';
        if (isLocalCmdUrl(curU) || isLocalCmdLoopbackUrl(curU)) return;
        cmdStallRetries++;
        logger.warn('cmd-channel', 'load-stalled', { tabId: cwc.id, url: curU, target, isLoading: cwc.isLoading(), stallRetries: cmdStallRetries });
        try { cwc.stop(); } catch {}
        if (cmdStallRetries <= 2) {
          startLocalCmdServer(ctx).then(() => loadCmdHome(true)).catch(() => loadCmdHome(true));
        } else {
          recreateCmdChannelView();
        }
      }, 1500);
      cwc.loadURL(target).catch((err) => {
        logger.warn('cmd-channel', 'loadURL-error', { tabId: cwc.id, target, error: String(err?.message || err).slice(0, 140) });
      });
    };
    cwc.once('destroyed', clearCmdLoadWatch);
    cwc.on('did-finish-load', () => {
      if (ctx.cmdChannelView !== view || cwc.isDestroyed()) return;
      const cur = cwc.getURL() || '';
      if (!isLocalCmdUrl(cur) && !isLocalCmdLoopbackUrl(cur)) return;
      clearCmdLoadWatch();
      cmdFailRetries = 0;
      cmdStallRetries = 0;
      logger.info('cmd-channel', 'ready', { tabId: cwc.id, url: cur });
      if (ctx.chromeExts && ctx.win && !ctx.win.isDestroyed()) {
        try {
          if (ctx.chromeExts.ctx?.store) {
            ctx.chromeExts.ctx.store.addWindow(ctx.win);
            ctx.chromeExts.ctx.store.lastFocusedWindowId = ctx.win.id;
            ctx.chromeExts.ctx.store.windowDetailsCache?.delete?.(ctx.win.id);
          }
          if (!ctx.chromeExts.ctx?.store?.getTabById?.(cwc.id)) ctx.chromeExts.addTab(cwc, ctx.win);
          ctx.chromeExts.api?.tabs?.createTabDetails?.(cwc);
        } catch {}
      }
      if (extPopupView && ctx.extPopupMeta?.useCmdChannel && !cwc.debugger?.isAttached?.()) {
        try { extPopupView._ensureGatewayAttached?.(); } catch {}
      }
    });
    cwc.on('did-fail-load', (_ev, code, desc, failedUrl, isMainFrame) => {
      if (!isMainFrame || code === -3) return;
      clearCmdLoadWatch();
      logger.warn('cmd-channel', 'did-fail-load', { code, desc, url: failedUrl, retries: cmdFailRetries });
      if (cmdFailRetries >= 4) return;
      cmdFailRetries++;
      const delay = cmdFailRetries * 500;
      setTimeout(() => startLocalCmdServer(ctx).then(() => loadCmdHome(true)).catch(() => loadCmdHome(true)), delay);
    });
    cwc.on('render-process-gone', (_ev, details) => {
      if (ctx.cmdChannelView !== view || cwc.isDestroyed()) return;
      clearCmdLoadWatch();
      logger.warn('[cmd-channel] render-process-gone:', details?.reason || 'unknown');
      setTimeout(() => {
        if (ctx.cmdChannelView !== view || cwc.isDestroyed()) return;
        startLocalCmdServer(ctx)
          .then(() => loadCmdHome(true))
          .catch(() => loadCmdHome(true));
      }, 300);
    });
    startLocalCmdServer(ctx).then(() => loadCmdHome(false)).catch(() => loadCmdHome(false));
    return view;
  }
  function teardownCmdChannelView() {
    if (extPopupView && !extPopupView.webContents.isDestroyed() && ctx.extPopupMeta?.useCmdChannel) {
      try { extPopupView._dismissGatewayChipsForQuit?.(); } catch {}
    }
    const old = ctx.cmdChannelView;
    if (!old) return;
    ctx.cmdChannelView = null;
    const owc = old.webContents;
    try {
      if (owc && !owc.isDestroyed() && owc.debugger?.isAttached?.()) {
        owc.debugger.detach();
      }
    } catch {}
    try {
      if (ctx.chromeExts && owc && !owc.isDestroyed()) {
        ctx.chromeExts.removeTab?.(owc);
        if (ctx.win && !ctx.win.isDestroyed()) {
          ctx.chromeExts.ctx?.store?.windowDetailsCache?.delete?.(ctx.win.id);
        }
      }
    } catch {}
    try {
      if (ctx.win && !ctx.win.isDestroyed()) ctx.win.contentView.removeChildView(old);
    } catch {}
    try {
      if (owc && !owc.isDestroyed()) {
        owc.removeAllListeners();
        owc.close();
      }
    } catch {}
  }
  function recreateCmdChannelView() {
    const old = ctx.cmdChannelView;
    if (old) {
      ctx.cmdChannelView = null;
      const owc = old.webContents;
      try {
        if (ctx.chromeExts && owc && !owc.isDestroyed()) {
          ctx.chromeExts.removeTab?.(owc);
          if (ctx.win && !ctx.win.isDestroyed()) {
            ctx.chromeExts.ctx?.store?.windowDetailsCache?.delete?.(ctx.win.id);
          }
        }
      } catch {}
      try {
        if (ctx.win && !ctx.win.isDestroyed()) ctx.win.contentView.removeChildView(old);
      } catch {}
      try {
        if (owc && !owc.isDestroyed()) {
          if (owc.debugger?.isAttached?.()) owc.debugger.detach();
          owc.removeAllListeners();
          owc.close();
        }
      } catch {}
    }
    return ensureCmdChannelView();
  }
  function prewarmMuseDrawer() {
    if (extPopupView || !ctx.win || ctx.win.isDestroyed()) return false;
    const mcfg = ctx.getMuseConfig?.();
    if (!mcfg || mcfg.enabled === false || mcfg.prewarmOnStartup === false) return false;
    const ext = findMuseExtension();
    if (!ext) return false;
    ensureCmdChannelView();
    return openExtPopupView({
      winId: null,
      extId: ext.id,
      url: ext.url,
      pinned: true,
      useCmdChannel: true,
      prewarm: true,
    });
  }
  function toggleExtDrawer(opts = {}) {
    if (!opts.url && !opts.allowWhenDisabled && ctx.getMuseConfig?.().enabled === false) {
      return { ok: false, disabled: true, error: 'Muse 已在设置中关闭' };
    }
    const ext = opts.url ? { id: opts.extId || 'drawer', url: opts.url } : findMuseExtension();
    if (!ext) return { ok: false, error: '未找到 Muse 或侧边栏扩展' };
    const useCmdChannel = !opts.winId;
    if (useCmdChannel) ensureCmdChannelView();
    if (extPopupView && (!ctx.extPopupMeta || ctx.extPopupMeta.extId === ext.id)) {
      if (extPopupMinimized || extPopupPrewarmed || opts.forceOpen) {
        const wasHidden = extPopupMinimized || extPopupPrewarmed;
        const b = ctx.win && !ctx.win.isDestroyed() ? ctx.win.getContentBounds() : null;
        let fromRect = null;
        if (b && wasHidden) {
          try {
            const liveAv = extAvatarView && !extAvatarView.webContents.isDestroyed() ? extAvatarView.getBounds() : null;
            if (liveAv && liveAv.width > 40 && liveAv.height > 24) fromRect = liveAv;
          } catch {}
          if (!fromRect) fromRect = getExtAvatarBounds(b);
        }
        extPopupPrewarmed = false;
        extPopupMinimized = false;
        extPopupPinned = true;
        if (ctx.extPopupMeta) ctx.extPopupMeta.pinned = true;
        stopMuseOrbPoll();
        clearMuseUnread();
        try { extAvatarView?.setVisible(false); } catch {}
        const toRect = b ? getExtDrawerBounds(b) : null;
        positionExtDrawer();
        // Keep Gateway locked as active extension tab for Muse; only fall back to underlying web page when not using Gateway
        const cwcRestore = useCmdChannel ? ctx.cmdChannelView?.webContents : null;
        if (useCmdChannel && ctx.chromeExts && cwcRestore && !cwcRestore.isDestroyed()) {
          try { ctx.chromeExts.selectTab(cwcRestore); } catch {}
        } else {
          const ft = ctx.focusedId ? ctx.wins.get(ctx.focusedId) : null;
          const fwc = ft?.view?.webContents;
          if (ctx.chromeExts && fwc && !fwc.isDestroyed() && !ft.incognito && !ft.aiManaged) {
            try { ctx.chromeExts.selectTab(fwc); } catch {}
          }
        }
        const viewRef = extPopupView;
        if (useCmdChannel && viewRef && !viewRef.webContents.isDestroyed()) {
          try { viewRef._ensureAttached?.(); } catch {}
        }
        const commitOpen = () => {
          if (extPopupMinimized || extPopupView !== viewRef) return;
          if (extShellView && !extShellView.webContents.isDestroyed()) {
            extShellView.setVisible(true);
            try { ctx.win.contentView.addChildView(extShellView); } catch {}
          }
          if (extPopupView && !extPopupView.webContents.isDestroyed()) {
            if (!useCmdChannel || extPopupContentReady) {
              extPopupView.setVisible(true);
              try { ctx.win.contentView.addChildView(extPopupView); } catch {}
              try { extPopupView.webContents.focus(); } catch {}
            }
            try { if (useCmdChannel) extPopupView._ensureAttached?.(); } catch {}
          }
        };
        if (wasHidden && fromRect && toRect && extMorphReady) {
          runMuseMorph({ dir: 'open', from: fromRect, to: toRect, snapshotSrc: extLastSnapshotUrl, onCommit: commitOpen });
        } else {
          commitOpen();
        }
        return { ok: true, open: true, pinned: true, minimized: false };
      }
      return minimizeExtPopupView();
    }
    const ok = openExtPopupView({
      winId: opts.winId || null,
      extId: ext.id,
      url: ext.url,
      pinned: true,
      useCmdChannel,
    });
    return { ok, open: ok, pinned: ok, minimized: false };
  }
  function sendContextToMuse({ winId, selectionText } = {}) {
    const ext = findMuseExtension();
    if (!ext) return { ok: false, error: '未找到 Muse 扩展' };
    const t = (winId && ctx.wins.get(winId)) || (ctx.focusedId && ctx.wins.get(ctx.focusedId)) || null;
    const wc = t?.view?.webContents;
    const pageTitle = (t?.title || (wc && !wc.isDestroyed() ? wc.getTitle() : '') || '').trim();
    const pageUrl = (t?.url || (wc && !wc.isDestroyed() ? wc.getURL() : '') || '').trim();
    const sel = String(selectionText || '').trim();
    const parts = [];
    if (pageTitle) parts.push(`页面：${pageTitle}`);
    const cleanUrl = cleanContextUrl(pageUrl);
    if (cleanUrl) parts.push(`网址：${cleanUrl}`);
    if (sel) parts.push(`选中内容：\n${sel}`);
    const payload = parts.join('\n').trim();
    if (payload) clipboard.writeText(payload);
    const open = openExtPopupView({
      winId: winId || ctx.focusedId || null,
      extId: ext.id,
      url: ext.url,
      pinned: true,
    });
    if (payload) {
      ctx.sendMain('notify:inapp-alert', {
        title: 'Muse 上下文已就绪',
        body: sel ? '已复制选中文本与页面信息，按 ⌘V 发送给 Muse' : '已复制当前页面标题与网址，按 ⌘V 发送给 Muse',
      });
    }
    return { ok: open, copied: Boolean(payload) };
  }
  function raiseSystemOverlays() {
    if (!ctx.win || ctx.win.isDestroyed()) return;
    const overlays = [ctx.edgeView, ctx.findView, ctx.popView, ctx.pwdPromptView, extShellView, extPopupView, extAvatarView, ctx.switcherView, ctx.dockTipView, ctx.toastView].filter(Boolean);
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
    const hadExtFocus = !!(extPopupView && !extPopupView.webContents.isDestroyed() && extPopupView.webContents.isFocused());
    for (const v of overlays) {
      try { ctx.win.contentView.addChildView(v); } catch {}
    }
    if (hadExtFocus && extPopupView && !extPopupView.webContents.isDestroyed()) {
      try { extPopupView.webContents.focus(); } catch {}
    }
  }
  function closeExtPopupView() {
    stopExtDrawerDrag();
    stopExtAvatarDrag(false);
    stopMuseOrbPoll();
    clearMuseUnread();
    cancelExtMorph();
    extPopupPinned = false;
    extPopupMinimized = false;
    extPopupPrewarmed = false;
    ctx.extPopupMeta = null;
    if (extPopupView) {
      try { if (ctx.win && !ctx.win.isDestroyed()) ctx.win.contentView.removeChildView(extPopupView); } catch {}
      try { extPopupView.webContents.destroy(); } catch {}
      extPopupView = null;
      ctx.extPopupView = null;
    }
    if (extShellView) {
      try { if (ctx.win && !ctx.win.isDestroyed()) ctx.win.contentView.removeChildView(extShellView); } catch {}
      try { extShellView.webContents.destroy(); } catch {}
      extShellView = null;
    }
    if (extAvatarView) {
      try { if (ctx.win && !ctx.win.isDestroyed()) ctx.win.contentView.removeChildView(extAvatarView); } catch {}
      try { extAvatarView.webContents.destroy(); } catch {}
      extAvatarView = null;
    }
    if (extMorphView) {
      try { if (ctx.win && !ctx.win.isDestroyed()) ctx.win.contentView.removeChildView(extMorphView); } catch {}
      try { extMorphView.webContents.destroy(); } catch {}
      extMorphView = null;
      extMorphReady = false;
    }
  }
  function openExtPopupView({ winId, extId, url, anchor, pinned, useCmdChannel, prewarm }) {
    if (!ctx.win || ctx.win.isDestroyed() || !url) return false;
    if (ctx.extPopupMeta && ctx.extPopupMeta.extId === extId && !pinned && ctx.extPopupMeta.winId === winId) {
      closeExtPopupView();
      return true;
    }
    if (pinned && extPopupView && ctx.extPopupMeta?.extId === extId) {
      extPopupPrewarmed = false;
      extPopupPinned = true;
      extPopupMinimized = false;
      if (ctx.extPopupMeta) ctx.extPopupMeta.pinned = true;
      stopMuseOrbPoll();
      clearMuseUnread();
      try { extAvatarView?.setVisible(false); } catch {}
      positionExtDrawer();
      if (ctx.extPopupMeta?.useCmdChannel) {
        const cwcRestore = ensureCmdChannelView()?.webContents;
        if (ctx.chromeExts && cwcRestore && !cwcRestore.isDestroyed()) {
          try { ctx.chromeExts.selectTab(cwcRestore); } catch {}
        }
      }
      if (extShellView) {
        extShellView.setVisible(true);
        try { ctx.win.contentView.addChildView(extShellView); } catch {}
      }
      extPopupView.setVisible(true);
      try { ctx.win.contentView.addChildView(extPopupView); } catch {}
      try { if (ctx.extPopupMeta?.useCmdChannel) extPopupView._ensureAttached?.(); } catch {}
      return true;
    }
    closeExtPopupView();
    const isMuse = /muse/i.test(String(extId || '')) || /jnakhhjmpmoohbjgfccbccfoifnmbdjd/i.test(String(url || ''));
    if (isMuse) extDrawerCompact = ctx.getMuseConfig?.().defaultSize !== 'standard';
    const bindCmdChannel = isMuse && (useCmdChannel || !winId);
    const cmdView = bindCmdChannel ? ensureCmdChannelView() : null;
    const t = bindCmdChannel ? null : (winId ? ctx.wins.get(winId) : (ctx.focusedId ? ctx.wins.get(ctx.focusedId) : null));
    const wc = bindCmdChannel ? cmdView?.webContents : t?.view?.webContents;
    const tabId = wc && !wc.isDestroyed() ? wc.id : -1;
    if (ctx.chromeExts && wc && !wc.isDestroyed() && (bindCmdChannel || !t?.incognito)) {
      try {
        if (ctx.chromeExts.ctx?.store) {
          ctx.chromeExts.ctx.store.addWindow(ctx.win);
          ctx.chromeExts.ctx.store.lastFocusedWindowId = ctx.win.id;
          ctx.chromeExts.ctx.store.windowDetailsCache?.delete?.(ctx.win.id);
        }
        if (!ctx.chromeExts.ctx?.store?.getTabById?.(wc.id)) ctx.chromeExts.addTab(wc, ctx.win);
        ctx.chromeExts.selectTab(wc);
        ctx.chromeExts.api?.tabs?.createTabDetails?.(wc);
      } catch {}
    }
    let targetUrl = String(url);
    if (tabId >= 0 || isMuse) {
      try {
        const u = new URL(targetUrl);
        if (tabId >= 0 && !u.searchParams.has('tabId')) u.searchParams.set('tabId', String(tabId));
        if (isMuse && !u.searchParams.has('panvoBootAt')) u.searchParams.set('panvoBootAt', String(getLocalCmdBootAt()));
        targetUrl = u.toString();
      } catch {}
    }
    let extPreload = undefined;
    try {
      extPreload = require.resolve('electron-chrome-extensions/preload');
      if (!fs.existsSync(extPreload)) extPreload = undefined;
    } catch {}
    const view = new WebContentsView({
      webPreferences: { partition: ctx.PARTITION, contextIsolation: true, nodeIntegration: false, sandbox: true, ...(extPreload ? { preload: extPreload } : {}) },
    });
    if (isMuse) ensureExtShellView();
    extPopupView = view;
    ctx.extPopupView = view;
    extPopupPinned = Boolean(pinned);
    extPopupPrewarmed = Boolean(prewarm);
    extPopupMinimized = Boolean(prewarm);
    extPopupContentReady = false;
    ctx.extPopupMeta = { extId, winId, anchor, pinned: extPopupPinned, useCmdChannel: bindCmdChannel };
    view.setBorderRadius(isMuse ? 0 : 14);
    try { view.setBackgroundColor(isMuse ? '#00000000' : (nativeTheme.shouldUseDarkColors ? '#1e2028' : '#ffffff')); } catch {}
    const cb = ctx.win.getContentBounds();
    const initW = isMuse ? (extDrawerCompact ? 328 : 390) : 420, initH = isMuse ? (extDrawerCompact ? 480 : 580) : 600;
    const ax = anchor && typeof anchor.x === 'number' ? anchor.x + (anchor.width || 28) : (cb.width - 12);
    const ay = anchor && typeof anchor.y === 'number' ? anchor.y + (anchor.height || 28) + 6 : 44;
    let curW = 0, curH = 0, shown = false;
    const place = (w, h, force = false) => {
      if (extPopupView !== view || !ctx.win || ctx.win.isDestroyed()) return;
      if (extPopupPinned) { positionExtDrawer(); return; }
      const b = ctx.win.getContentBounds();
      const pw = Math.max(isMuse ? 300 : 340, Math.min(isMuse ? (extDrawerCompact ? 332 : 430) : 560, Math.round(w || initW), b.width - 20));
      const maxH = isMuse ? Math.min(extDrawerCompact ? 490 : 640, Math.round(b.height * (extDrawerCompact ? 0.58 : 0.80)), b.height - ay - 16) : Math.min(720, b.height - ay - 16);
      const ph = Math.max(isMuse ? 380 : 220, Math.min(maxH, Math.round(h || initH)));
      if (!force && curW && Math.abs(pw - curW) <= 8 && Math.abs(ph - curH) <= 8) return;
      curW = pw; curH = ph;
      // Anchor Muse popup neatly toward the right side instead of overlapping page center
      const px = isMuse
        ? Math.max(8, b.width - pw - 8)
        : Math.max(12, Math.min(b.width - pw - 12, Math.round(ax - pw)));
      const py = Math.max(40, Math.min(b.height - ph - 12, Math.round(ay)));
      if (isMuse) layoutMuseViews(px, py, pw, ph);
      else view.setBounds({ x: px, y: py, width: pw, height: ph });
    };
    const reveal = () => {
      if (extPopupPrewarmed || shown || extPopupView !== view || !ctx.win || ctx.win.isDestroyed()) return;
      if (!curW) place(initW, initH, true);
      shown = true;
      try { extAvatarView?.setVisible(false); } catch {}
      if (isMuse && extShellView && !extShellView.webContents.isDestroyed()) {
        extShellView.setVisible(true);
        try { ctx.win.contentView.addChildView(extShellView); } catch {}
      }
      view.setVisible(true);
      try { ctx.win.contentView.addChildView(view); } catch {}
    };
    const pwc = view.webContents;
    if (isMuse) { try { pwc.setBackgroundThrottling(false); } catch {} }
    if (isMuse && extShellView && !extShellView.webContents.isDestroyed()) {
      extShellView.setVisible(false);
    }
    ctx.win.contentView.addChildView(view);
    place(initW, initH, true);
    if (isMuse && prewarm) {
      // Off-screen visible prewarm keeps Chromium's compositor active for the cross-origin muse.ai iframe
      // so panel.ready and Gateway attachment complete in the background before the user opens Muse.
      view.setVisible(true);
    } else {
      view.setVisible(false);
    }
    if (isMuse && prewarm && ctx.getMuseConfig?.().configured) {
      const av = ensureExtAvatarView();
      if (av) {
        updateExtAvatarImage();
        positionExtAvatar();
        try { ctx.win.contentView.addChildView(av); } catch {}
        try { av.setVisible(true); } catch {}
      }
      beginMuseMinimizeTracking({ prewarm: true });
      startMuseOrbPoll(view);
    }
    const isMuseFrameUrl = u => /^https?:\/\/([^/]+\.)?(muse\.ai|museai\.com)(\/|$)/i.test(String(u || ''));
    const isCmdChannelReadyUrl = u => isLocalCmdUrl(u) || isLocalCmdLoopbackUrl(u);
    const ensureCmdChannelReady = () => {
      if (!isMuse || !bindCmdChannel) return -1;
      const cv = ensureCmdChannelView();
      const cwc = cv?.webContents;
      if (!cwc || cwc.isDestroyed()) return -1;
      if (ctx.chromeExts && ctx.win && !ctx.win.isDestroyed()) {
        try {
          if (ctx.chromeExts.ctx?.store) {
            ctx.chromeExts.ctx.store.addWindow(ctx.win);
            ctx.chromeExts.ctx.store.lastFocusedWindowId = ctx.win.id;
            ctx.chromeExts.ctx.store.windowDetailsCache?.delete?.(ctx.win.id);
          }
          if (!ctx.chromeExts.ctx?.store?.getTabById?.(cwc.id)) ctx.chromeExts.addTab(cwc, ctx.win);
          ctx.chromeExts.selectTab(cwc);
          ctx.chromeExts.api?.tabs?.createTabDetails?.(cwc);
        } catch {}
      }
      const curUrl = cwc.getURL() || '';
      const loadStalled = cwc.isLoading() && !isCmdChannelReadyUrl(curUrl) && cwc._cmdLoadStartedAt && (Date.now() - cwc._cmdLoadStartedAt > 1800);
      if (loadStalled) {
        try { cwc.stop(); } catch {}
      }
      if ((!cwc.isLoading() || loadStalled) && !isCmdChannelReadyUrl(curUrl)) {
        startLocalCmdServer(ctx).then(() => {
          if (cwc.isDestroyed()) return;
          const nowUrl = cwc.getURL() || '';
          if (isCmdChannelReadyUrl(nowUrl)) return;
          const directHome = getLocalCmdRedirectUrl('https' + '://' + CMD_HOST + '/') || ('https' + '://' + CMD_HOST + '/');
          cwc._cmdLoadStartedAt = Date.now();
          cwc.loadURL(directHome).catch(() => {});
        }).catch(() => {});
      }
      return cwc.id;
    };
    const isMusePanelReady = async () => {
      if (extPopupView !== view || pwc.isDestroyed()) return false;
      return pwc.executeJavaScript(`document.querySelector('.panel-chat')?.getAttribute('data-ready') === 'true'`).catch(() => false);
    };
    const getMuseBridgeState = async () => {
      if (extPopupView !== view || pwc.isDestroyed()) return null;
      return pwc.executeJavaScript(`(async () => {
        try {
          if (!chrome?.storage?.session?.get) return null;
          const res = await chrome.storage.session.get('muse.status');
          const st = res && res['muse.status'];
          if (!st) return null;
          return {
            browserCore: st.browserCore?.state || null,
            conn: st.connection?.state || null,
            connError: st.connection?.lastError || null,
            welcomed: Boolean(st.node?.welcomed),
            registered: Boolean(st.node?.registered),
            nodeError: st.node?.lastError || null,
            connGen: st.node?.connectionGeneration ?? null,
            activeTasks: Number(st.node?.activeTasks) || 0,
            workingTabs: Number(st.node?.workingTabs) || 0,
            tabTasks: st.node?.tabTasks || {},
          };
        } catch { return null; }
      })()`).catch(() => null);
    };
    // Require a live registered cloud bridge (conn==='connected' && welcomed && registered)
    // before minting a tab.grant; attaching before registration produces an unreachable chip
    // where Muse reports the tab is attached in UI but cannot be controlled from the cloud VM.
    const isMuseBridgeReadyForGrant = (bs) => Boolean(
      bs
      && bs.welcomed
      && bs.registered
      && bs.conn === 'connected'
    );
    const settlePrewarmVisibilityAfterAttach = () => {
      if (!isMuse || !extPopupPrewarmed || !extPopupMinimized || extPopupView !== view) return;
      setTimeout(() => {
        if (extPopupView === view && extPopupPrewarmed && extPopupMinimized) {
          try { view.setVisible(false); } catch {}
        }
      }, 400);
    };
    const museBootAt = Date.now();
    let everAttached = false;
    let boundInThisSession = false;
    let coldStartStaleDismissed = false;
    let lastStaleDismissAt = 0;
    let composerWaitStartAt = 0;
    let intentInFlight = false;
    let lastIntentFiredAt = 0;
    let nextIntentAllowedAt = 0;
    let lastIntentTabId = -1;
    let intentAttemptsOnSameTab = 0;
    let lastCmdRotateAt = 0;
    let staleDismissInFlight = false;
    let lastBridgeWakeAt = 0;
    let bridgeRecoverCount = 0;
    let settingUpSince = 0;
    let wasRegistered = false;
    let lastIntentBlockSig = '';
    let lastWatchErrAt = 0;
    const logIntentBlocked = (reason, extra = {}) => {
      const sig = `${reason}|${extra.liveTabId ?? ''}|${extra.cwcUrl || ''}`;
      if (sig === lastIntentBlockSig) return;
      lastIntentBlockSig = sig;
      logger.info('muse-gw', 'intentBlocked', { reason, elapsedMs: Date.now() - museBootAt, ...extra });
    };
    const recoverMuseBridgeIfNeeded = async (bs) => {
      if (!bs || bs.registered) {
        settingUpSince = 0;
        return;
      }
      const now = Date.now();
      if (bs.conn === 'settingUp') {
        if (!settingUpSince) settingUpSince = now;
        if (now - settingUpSince < 10000) return;
      } else {
        settingUpSince = 0;
        if (bs.conn !== 'idle' && bs.conn !== 'error' && bs.conn !== 'unpaired') return;
      }
      if (extPopupView !== view || pwc.isDestroyed()) return;
      const minGapMs = bs.conn === 'settingUp' ? 8000 : ((bs.conn === 'error' && bridgeRecoverCount === 0) ? 1200 : 4000);
      if (now - lastBridgeWakeAt < minGapMs) return;
      lastBridgeWakeAt = now;
      bridgeRecoverCount++;
      logger.info('muse-gw', 'bridgeRecover', { conn: bs.conn, connError: bs.connError || null, nodeError: bs.nodeError || null, elapsedMs: now - museBootAt });
      await pwc.executeJavaScript(`(() => {
        try {
          if (typeof chrome !== 'undefined' && chrome.runtime) {
            if (!window.__panvoMuseUiPort && typeof chrome.runtime.connect === 'function') {
              const p = chrome.runtime.connect({ name: 'muse-ui' });
              window.__panvoMuseUiPort = p;
              p.onDisconnect?.addListener?.(() => {
                if (window.__panvoMuseUiPort === p) window.__panvoMuseUiPort = null;
              });
            }
            if (typeof chrome.runtime.sendMessage === 'function') {
              chrome.runtime.sendMessage({ type: 'connect' }, () => { void chrome.runtime?.lastError; });
            }
          }
        } catch {}
      })()`).catch(() => {});
    };
    const clearStaleGatewayChipIfNeeded = async ({ allowUntagged = false, rotateChannel = true, hasActiveMuseTask = false, recentRealCmd = false } = {}) => {
      if (staleDismissInFlight || hasActiveMuseTask || recentRealCmd) return { dismissed: 0, rotated: false };
      if (extPopupView !== view || pwc.isDestroyed()) return { dismissed: 0, rotated: false };
      const now = Date.now();
      if (now - lastStaleDismissAt < 1500) return { dismissed: 0, rotated: false };
      staleDismissInFlight = true;
      try {
        lastStaleDismissAt = now;
        if (allowUntagged) coldStartStaleDismissed = true;
        const dis = await dismissStaleGatewayChips({ allowUntagged });
        if (!dis || dis.dismissed <= 0) return { dismissed: 0, rotated: false };
        let rotated = false;
        const cwcLive = ctx.cmdChannelView?.webContents;
        const canRotate = rotateChannel && !(
          cwcLive && !cwcLive.isDestroyed() && (
            cwcLive.debugger?.isAttached?.()
            || hasActiveMuseTask
            || recentRealCmd
          )
        );
        if (canRotate) {
          // Electron restarts recycle the same low webContents.id (e.g. tabId=5);
          // proactively rotate in parallel with chip unmount so the first panelIntent never collides.
          lastCmdRotateAt = Date.now();
          rotated = true;
          recreateCmdChannelView();
          const freshId = ensureCmdChannelReady();
          if (freshId >= 0) {
            lastIntentTabId = freshId;
            intentAttemptsOnSameTab = 0;
          }
        }
        logger.info('muse-gw', 'dismissedStaleChip', { ...dis, rotated, elapsedMs: Date.now() - museBootAt });
        await new Promise(res => setTimeout(res, 110));
        return { dismissed: dis.dismissed, rotated };
      } finally {
        staleDismissInFlight = false;
      }
    };
    const isMuseCmdAttached = async (bridgeStateHint = null) => {
      if (extPopupView !== view || pwc.isDestroyed()) return true;
      const frames = (pwc.mainFrame?.framesInSubtree || pwc.mainFrame?.frames || []).filter(f => {
        try { return !f.isDestroyed() && isMuseFrameUrl(f.url); } catch { return false; }
      });
      if (!frames.length) {
        view._lastMuseAttachDiag = { attached: false, reason: 'no_frame', url: '' };
        return false;
      }
      const curBootTag = getLocalCmdBootTag ? String(getLocalCmdBootTag() || '') : '';
      const curPort = getLocalCmdPort ? Number(getLocalCmdPort() || 0) : 0;
      const allowUnverifiedStale = !boundInThisSession && !coldStartStaleDismissed;
      for (const f of frames) {
        const res = await f.executeJavaScript(`(() => {
          const loopback = ['127','0','0','1'].join('.');
          const cmdHost = 'cmd.' + 'panvo.local';
          const bootTag = ${JSON.stringify(curBootTag ? `[${curBootTag}]` : '')};
          const curPortHost = ${JSON.stringify(curPort ? `127.0.0.1:${curPort}` : '')};
          const allowUnverifiedStale = ${allowUnverifiedStale ? 'true' : 'false'};
          const isCmdText = s => /Panvo Local Command|MCP Gateway/i.test(s) || s.includes(cmdHost) || s.includes(loopback);
          const isPromptText = s => /让\\s*Muse\\s*控制|Allow\\s+Muse/i.test(s);
          const isTaskRunningText = s => /浏览器\\s*·\\s*(即将开始|正在|运行中|处理中|执行中)|正在启动浏览器|Browser\\s*·\\s*(Starting|Running|Working)|Starting\\s+browser/i.test(s);
          const classifyCmd = (s) => {
            if (!isCmdText(s)) return 'none';
            if ((bootTag && s.includes(bootTag)) || (curPortHost && s.includes(curPortHost))) return 'current';
            const tm = s.match(/\\[([0-9a-f]{6})\\]/i);
            if (tm && bootTag && ('[' + tm[1].toLowerCase() + ']') !== bootTag.toLowerCase()) return 'stale_explicit';
            const pm = s.match(/127\\.0\\.0\\.1:(\\d{2,5})/);
            if (pm && curPortHost && ('127.0.0.1:' + pm[1]) !== curPortHost) return 'stale_explicit';
            return 'untagged';
          };
          const inp = document.querySelector('textarea, [contenteditable="true"], [role="textbox"]');
          if (!inp) return { attached: false, reason: 'no_input', url: location.href };
          let composer = inp.parentElement;
          for (let i = 0; i < 6 && composer && composer.parentElement && composer.parentElement !== document.body; i++) {
            const pr = composer.parentElement.getBoundingClientRect();
            if (pr.height > 260) break;
            composer = composer.parentElement;
          }
          if (!composer) return { attached: false, reason: 'no_composer', url: location.href };
          const getCardMetaText = (el) => {
            if (!el) return '';
            const parts = [
              el.innerText || '',
              el.textContent || '',
              el.getAttribute?.('title') || '',
              el.getAttribute?.('aria-label') || '',
            ];
            for (const sub of el.querySelectorAll?.('[title],[aria-label]') || []) {
              const t = sub.getAttribute('title');
              const a = sub.getAttribute('aria-label');
              if (t) parts.push(t);
              if (a) parts.push(a);
            }
            return parts.join(' ').trim();
          };
          const chips = [...composer.querySelectorAll('[data-panvo-tab-chip="1"]')];
          let untaggedChipText = '';
          let staleChipText = '';
          for (const el of chips) {
            const ct = getCardMetaText(el);
            if (!ct || isPromptText(ct)) continue;
            const kind = classifyCmd(ct);
            if (kind === 'current') {
              return { attached: true, reason: 'chip_current', url: location.href, txt: ct.slice(0, 120) };
            }
            if (kind === 'stale_explicit') staleChipText = ct;
            else if (kind === 'untagged') untaggedChipText = ct;
          }
          if (staleChipText) {
            return { attached: false, reason: 'stale_chip', staleKind: 'explicit', url: location.href, txt: staleChipText.slice(0, 120) };
          }
          if (untaggedChipText) {
            if (allowUnverifiedStale) {
              return { attached: false, reason: 'stale_chip', staleKind: 'cold_start_unverified', url: location.href, txt: untaggedChipText.slice(0, 120) };
            }
            return { attached: true, reason: 'chip', url: location.href, txt: untaggedChipText.slice(0, 120) };
          }
          const txt = (composer.innerText || '').trim();
          if (isPromptText(txt)) return { attached: false, reason: 'prompt_banner', url: location.href, txt: txt.slice(0, 120) };
          if (isTaskRunningText(txt)) return { attached: true, reason: 'task_running', url: location.href, txt: txt.slice(0, 120) };
          const txtKind = classifyCmd(txt);
          if (txtKind === 'current') return { attached: true, reason: 'composer_txt_current', url: location.href, txt: txt.slice(0, 120) };
          if (txtKind === 'stale_explicit') return { attached: false, reason: 'stale_chip', staleKind: 'explicit', url: location.href, txt: txt.slice(0, 120) };
          if (txtKind === 'untagged') {
            if (allowUnverifiedStale) {
              return { attached: false, reason: 'stale_chip', staleKind: 'cold_start_unverified', url: location.href, txt: txt.slice(0, 120) };
            }
            return { attached: true, reason: 'composer_txt', url: location.href, txt: txt.slice(0, 120) };
          }
          return { attached: false, reason: 'not_found', url: location.href, txt: txt.slice(0, 120) };
        })()`).catch(() => ({ attached: false, reason: 'eval_err' }));
        if (res && res.attached) {
          if (res.reason === 'chip_current' || res.reason === 'composer_txt_current') {
            boundInThisSession = true;
          }
          view._lastMuseAttachDiag = res;
          return true;
        }
        view._lastMuseAttachDiag = res;
      }
      const cwcLive = ctx.cmdChannelView?.webContents;
      const diagReason = view._lastMuseAttachDiag?.reason || '';
      const hasActiveTaskOrCmd = Boolean(
        (bridgeStateHint && (bridgeStateHint.activeTasks > 0 || bridgeStateHint.workingTabs > 0))
        || (Date.now() - (ctx._lastLocalCmdAt || 0) < 15000)
      );
      if (diagReason !== 'prompt_banner' && diagReason !== 'no_input' && diagReason !== 'stale_chip' && cwcLive && !cwcLive.isDestroyed() && cwcLive.debugger?.isAttached?.() && hasActiveTaskOrCmd) {
        view._lastMuseAttachDiag = { attached: true, reason: 'cdp_attached', url: cwcLive.getURL() || '' };
        return true;
      }
      return false;
    };
    const dismissStaleGatewayChips = async ({ allowUntagged = false, dismissAll = false } = {}) => {
      if (extPopupView !== view || pwc.isDestroyed()) return { dismissed: 0 };
      const frames = (pwc.mainFrame?.framesInSubtree || pwc.mainFrame?.frames || []).filter(f => {
        try { return !f.isDestroyed() && isMuseFrameUrl(f.url); } catch { return false; }
      });
      const curBootTag = getLocalCmdBootTag ? String(getLocalCmdBootTag() || '') : '';
      const curPort = getLocalCmdPort ? Number(getLocalCmdPort() || 0) : 0;
      let totalDismissed = 0;
      const details = [];
      for (const f of frames) {
        const r = await f.executeJavaScript(`(() => {
          const loopback = ['127','0','0','1'].join('.');
          const cmdHost = 'cmd.' + 'panvo.local';
          const bootTag = ${JSON.stringify(curBootTag ? `[${curBootTag}]` : '')};
          const curPortHost = ${JSON.stringify(curPort ? `127.0.0.1:${curPort}` : '')};
          const allowUntagged = ${allowUntagged ? 'true' : 'false'};
          const dismissAll = ${dismissAll ? 'true' : 'false'};
          const isCmdText = s => /Panvo Local Command|MCP Gateway/i.test(s) || s.includes(cmdHost) || s.includes(loopback);
          const isPromptText = s => /让\\s*Muse\\s*控制|Allow\\s+Muse/i.test(s);
          const isTaskRunningText = s => /浏览器\\s*·\\s*(即将开始|正在|运行中|处理中|执行中)|正在启动浏览器|Browser\\s*·\\s*(Starting|Running|Working)|Starting\\s+browser/i.test(s);
          const hasInput = n => Boolean(n && n.querySelector && n.querySelector('textarea, input, [contenteditable="true"], [role="textbox"], form'));
          const shouldDismissText = (s) => {
            if (!isCmdText(s) || isPromptText(s) || isTaskRunningText(s)) return false;
            if (dismissAll) return true;
            if ((bootTag && s.includes(bootTag)) || (curPortHost && s.includes(curPortHost))) return false;
            const tm = s.match(/\\[([0-9a-f]{6})\\]/i);
            if (tm && bootTag && ('[' + tm[1].toLowerCase() + ']') !== bootTag.toLowerCase()) return true;
            const pm = s.match(/127\\.0\\.0\\.1:(\\d{2,5})/);
            if (pm && curPortHost && ('127.0.0.1:' + pm[1]) !== curPortHost) return true;
            return allowUntagged;
          };
          const closeRe = /close|remove|dismiss|detach|关闭|移除|取消|断开|×|✕|✖/i;
          const pickCloseBtn = (card) => {
            const btns = [...card.querySelectorAll('button, [role="button"]')].filter(b => !b.disabled);
            if (!btns.length) return null;
            const labeled = btns.find(b => closeRe.test(
              (b.getAttribute('aria-label') || '') + ' ' + (b.getAttribute('title') || '') + ' ' + (b.innerText || b.textContent || '')
            ));
            if (labeled) return labeled;
            if (btns.length === 1) return btns[0];
            const svgBtn = btns.slice().reverse().find(b => Boolean(b.querySelector('svg')));
            return svgBtn || btns[btns.length - 1];
          };
          const getCardMetaText = (el) => {
            if (!el) return '';
            const parts = [
              el.innerText || '',
              el.textContent || '',
              el.getAttribute?.('title') || '',
              el.getAttribute?.('aria-label') || '',
            ];
            for (const sub of el.querySelectorAll?.('[title],[aria-label]') || []) {
              const t = sub.getAttribute('title');
              const a = sub.getAttribute('aria-label');
              if (t) parts.push(t);
              if (a) parts.push(a);
            }
            return parts.join(' ').trim();
          };
          const cards = new Set();
          for (const el of document.querySelectorAll('[data-panvo-tab-chip="1"]')) {
            if (!hasInput(el) && shouldDismissText(getCardMetaText(el))) {
              cards.add(el);
            }
          }
          const inp = document.querySelector('textarea, [contenteditable="true"], [role="textbox"]');
          let composer = inp ? inp.parentElement : null;
          for (let i = 0; i < 6 && composer && composer.parentElement && composer.parentElement !== document.body; i++) {
            const pr = composer.parentElement.getBoundingClientRect();
            if (pr.height > 260) break;
            composer = composer.parentElement;
          }
          const scanRoots = [];
          if (composer) scanRoots.push(composer);
          for (const bar of document.querySelectorAll('header, [role="toolbar"], [role="banner"], [data-panvo-status-bar="1"]')) {
            if (!scanRoots.includes(bar)) scanRoots.push(bar);
          }
          const vh = window.innerHeight || 600;
          const collectFromRoot = (root, requireEdgeBand) => {
            const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
            let node;
            while ((node = walker.nextNode())) {
              if (node.parentElement?.closest('textarea, input, [contenteditable="true"], [role="textbox"]')) continue;
              const txt = (node.nodeValue || '').trim();
              if (!txt || !isCmdText(txt)) continue;
              let el = node.parentElement;
              for (let i = 0; i < 6 && el && el !== root && el !== document.body; i++) {
                if (hasInput(el)) break;
                const full = getCardMetaText(el);
                const rect = el.getBoundingClientRect();
                const inEdgeBand = !requireEdgeBand || rect.top < 120 || rect.bottom > vh - 320;
                const sizeOk = el.dataset?.panvoTabChip === '1' || (inEdgeBand && rect.height >= 16 && rect.height <= 96 && rect.width >= 60);
                if (sizeOk && el.querySelector('button, [role="button"]') && shouldDismissText(full)) {
                  cards.add(el);
                  break;
                }
                el = el.parentElement;
              }
            }
          };
          for (const root of scanRoots) collectFromRoot(root, false);
          if (!cards.size && document.body) collectFromRoot(document.body, true);
          let dismissed = 0;
          const clicked = [];
          for (const card of cards) {
            const btn = pickCloseBtn(card);
            if (!btn) continue;
            try {
              if (card.dataset && card.dataset.panvoTabChip === '1') delete card.dataset.panvoTabChip;
              btn.click();
              dismissed++;
              clicked.push(String(card.innerText || card.textContent || '').trim().slice(0, 80));
            } catch {}
          }
          return { dismissed, clicked };
        })()`).catch(() => ({ dismissed: 0, clicked: [] }));
        if (r && r.dismissed > 0) {
          totalDismissed += r.dismissed;
          details.push(...(r.clicked || []));
        }
      }
      return { dismissed: totalDismissed, clicked: details };
    };
    view._dismissGatewayChipsForQuit = () => {
      try {
        dismissStaleGatewayChips({ allowUntagged: true, dismissAll: true }).catch(() => {});
        if (!pwc.isDestroyed()) {
          // Preserve muse.pairing so next cold start skips HTTP re-pairing; clear ephemeral per-process session keys.
          pwc.executeJavaScript(`try { chrome?.storage?.session?.remove?.(['muse.status', 'muse.panelIntent', 'muse.tabGrants']); } catch {}`).catch(() => {});
        }
      } catch {}
    };
    const waitForCmdChannelUrlReady = (cwc, timeoutMs = 2500) => {
      if (!cwc || cwc.isDestroyed()) return Promise.resolve(false);
      const cur = cwc.getURL() || '';
      if (!cwc.isLoading() && isCmdChannelReadyUrl(cur)) return Promise.resolve(true);
      return new Promise((resolve) => {
        let settled = false;
        let timer = null;
        const finish = () => {
          if (settled) return;
          settled = true;
          if (timer) { clearTimeout(timer); timer = null; }
          try { cwc.removeListener('did-finish-load', onFinishLoad); } catch {}
          try { cwc.removeListener('destroyed', onDestroyed); } catch {}
          if (cwc.isDestroyed()) return resolve(false);
          resolve(isCmdChannelReadyUrl(cwc.getURL() || ''));
        };
        const onFinishLoad = () => setTimeout(finish, 20);
        const onDestroyed = () => finish();
        cwc.once('did-finish-load', onFinishLoad);
        cwc.once('destroyed', onDestroyed);
        timer = setTimeout(finish, timeoutMs);
      });
    };
    const isComposerReadyForIntent = () => {
      const reason = view._lastMuseAttachDiag?.reason || '';
      if (reason === 'no_frame') return false;
      if (reason === 'no_input') {
        if (!composerWaitStartAt) composerWaitStartAt = Date.now();
        return Date.now() - composerWaitStartAt >= 8000;
      }
      composerWaitStartAt = 0;
      return true;
    };
    const fireMusePanelIntent = async (force = false, bridgeStateHint = null) => {
      if (!isMuse || !bindCmdChannel || intentInFlight) return false;
      if (extPopupView !== view || pwc.isDestroyed()) return false;
      intentInFlight = true;
      try {
        let liveTabId = ensureCmdChannelReady();
        if (liveTabId < 0) {
          logIntentBlocked('no_cmd_channel', { liveTabId });
          return false;
        }
        const bridgeState = bridgeStateHint || await getMuseBridgeState();
        if (!isMuseBridgeReadyForGrant(bridgeState)) {
          return false;
        }
        if (!force && await isMuseCmdAttached(bridgeState)) {
          everAttached = true;
          intentAttemptsOnSameTab = 0;
          return true;
        }
        // Muse 仅允许每个 tabId 归属单个对话；新建对话若沿用已被旧对话持有的 cwc.id，
        // panel-DtN64NyU 会走 panel.reply_to_task 或 grants.mint 返回 { refused: 'owned' }。
        // 检测到旧 tabId 已被占用或同 tabId 重试未挂上时，轮换为全新 tabId 的 Gateway 通道页。
        // 但若通道页当前正在被 CDP 调试、正在加载、有活跃任务或 15 秒内刚执行过真实本地指令，
        // 仅禁止销毁重建（绝不阻断正常的 muse.panelIntent 挂载，避免冷启动丢通道页）。
        const now = Date.now();
        const cwcLive = ctx.cmdChannelView?.webContents;
        const hasActiveMuseTask = Boolean(bridgeState.activeTasks > 0 || bridgeState.workingTabs > 0);
        const recentRealCmd = Boolean(ctx._lastLocalCmdAt && (now - ctx._lastLocalCmdAt < 15000));
        const isActivelyRunningCdp = Boolean(
          cwcLive && !cwcLive.isDestroyed()
          && cwcLive.debugger?.isAttached?.()
          && (hasActiveMuseTask || recentRealCmd)
        );
        if (isActivelyRunningCdp) {
          return true;
        }
        const cwcLiveUrl = cwcLive && !cwcLive.isDestroyed() ? (cwcLive.getURL() || '') : '';
        const cmdBusyForRotate = Boolean(
          cwcLive && !cwcLive.isDestroyed() && (
            cwcLive.debugger?.isAttached?.()
            || (cwcLive.isLoading() && isCmdChannelReadyUrl(cwcLiveUrl))
            || hasActiveMuseTask
            || recentRealCmd
          )
        );
        const diag = view._lastMuseAttachDiag || {};
        const diagReason = diag.reason || '';
        // 冷启动后若 Muse 聊天中残留了上一次进程未退出的旧 Gateway 标签页，先自动关闭该旧标签页并并行轮换新 tabId 再挂载
        const needColdStartStaleSweep = !boundInThisSession && !coldStartStaleDismissed;
        const needExplicitStaleDismiss = diagReason === 'stale_chip' && now - lastStaleDismissAt >= 1500;
        let rotated = false;
        if ((needColdStartStaleSweep || needExplicitStaleDismiss) && !hasActiveMuseTask && !recentRealCmd) {
          const allowUntagged = needColdStartStaleSweep || diag.staleKind === 'cold_start_unverified';
          const dis = await clearStaleGatewayChipIfNeeded({
            allowUntagged,
            rotateChannel: !cmdBusyForRotate,
            hasActiveMuseTask,
            recentRealCmd,
          });
          if (extPopupView !== view || pwc.isDestroyed()) return false;
          if (dis.rotated) {
            rotated = true;
            liveTabId = ensureCmdChannelReady();
            if (liveTabId < 0) return false;
          }
        }
        const tabOwnedByPrevThread = Boolean(bridgeState.tabTasks && bridgeState.tabTasks[liveTabId] != null);
        const minAttemptsBeforeRotate = everAttached ? 2 : 1;
        const minRotateCooldownMs = everAttached ? 8000 : 2500;
        const staleSameTab = Boolean(bridgeState.registered) && diagReason !== 'no_input' && diagReason !== 'no_frame' && lastIntentTabId === liveTabId && intentAttemptsOnSameTab >= minAttemptsBeforeRotate;
        if (!rotated && !cmdBusyForRotate && (tabOwnedByPrevThread || staleSameTab) && now - lastCmdRotateAt >= minRotateCooldownMs) {
          lastCmdRotateAt = now;
          rotated = true;
          recreateCmdChannelView();
          liveTabId = ensureCmdChannelReady();
          if (liveTabId < 0) {
            logIntentBlocked('no_cmd_channel_after_rotate', { liveTabId });
            return false;
          }
          lastIntentTabId = liveTabId;
          intentAttemptsOnSameTab = 0;
        }
        const cwc = ctx.cmdChannelView?.webContents;
        if (!cwc || cwc.isDestroyed() || cwc.id !== liveTabId) {
          logIntentBlocked('cwc_mismatch', { liveTabId, cwcId: cwc && !cwc.isDestroyed() ? cwc.id : -1 });
          return false;
        }
        const readyOk = await waitForCmdChannelUrlReady(cwc, 2500);
        if (extPopupView !== view || pwc.isDestroyed()) return false;
        const cwcNow = ctx.cmdChannelView?.webContents;
        const cwcNowUrl = cwcNow && !cwcNow.isDestroyed() ? (cwcNow.getURL() || '') : '';
        if (!readyOk || !cwcNow || cwcNow.isDestroyed() || cwcNow.id !== liveTabId || !isCmdChannelReadyUrl(cwcNowUrl)) {
          logIntentBlocked('cmd_url_not_ready', {
            liveTabId,
            cwcId: cwcNow && !cwcNow.isDestroyed() ? cwcNow.id : -1,
            cwcUrl: cwcNowUrl.slice(0, 120),
            isLoading: Boolean(cwcNow && !cwcNow.isDestroyed() && cwcNow.isLoading()),
            readyOk,
          });
          ensureCmdChannelReady();
          return false;
        }
        lastIntentBlockSig = '';
        if (ctx.chromeExts && ctx.win && !ctx.win.isDestroyed()) {
          try {
            if (ctx.chromeExts.ctx?.store) {
              ctx.chromeExts.ctx.store.addWindow(ctx.win);
              ctx.chromeExts.ctx.store.lastFocusedWindowId = ctx.win.id;
              ctx.chromeExts.ctx.store.windowDetailsCache?.delete?.(ctx.win.id);
            }
            if (!ctx.chromeExts.ctx?.store?.getTabById?.(cwcNow.id)) ctx.chromeExts.addTab(cwcNow, ctx.win);
            ctx.chromeExts.selectTab(cwcNow);
            ctx.chromeExts.api?.tabs?.createTabDetails?.(cwcNow);
          } catch {}
        }
        const r = await Promise.race([
          pwc.executeJavaScript(`(async () => {
            try {
              if (!chrome?.windows?.getCurrent || !chrome?.storage?.session) return { ok: false, err: 'no_api' };
              const w = await chrome.windows.getCurrent();
              if (!w || w.id == null) return { ok: false, err: 'no_win' };
              const tab = await chrome.tabs.get(${Number(liveTabId)}).catch(e => ({ err: String(e) }));
              if (!tab || tab.err || tab.id == null || tab.id < 0 || !/^https?:\\/\\//i.test(String(tab.url || ''))) {
                return { ok: false, err: 'tab_not_ready', tabId: ${Number(liveTabId)}, tabUrl: tab?.url || tab?.err || null };
              }
              await chrome.storage.session.set({
                'muse.panelIntent': { windowId: w.id, tabId: ${Number(liveTabId)}, trigger: 'strip', ts: Date.now() }
              });
              await new Promise(res => setTimeout(res, 50));
              const remain = (await chrome.storage.session.get('muse.panelIntent'))?.['muse.panelIntent'] || null;
              return {
                ok: true,
                winId: w.id,
                tabId: ${Number(liveTabId)},
                tabUrl: tab.url,
                consumedByPanel: remain == null,
                rotated: ${rotated ? 'true' : 'false'},
                tabOwnedByPrevThread: ${tabOwnedByPrevThread ? 'true' : 'false'},
              };
            } catch (e) { return { ok: false, err: String(e) }; }
          })()`).catch(e => ({ ok: false, err: String(e) })),
          new Promise(resolve => setTimeout(() => resolve({ ok: false, err: 'intent_js_timeout', tabId: liveTabId }), 4000)),
        ]);
        if (r && r.ok) {
          const sentNow = Date.now();
          lastIntentFiredAt = sentNow;
          if (r.consumedByPanel) {
            boundInThisSession = true;
            if (lastIntentTabId !== liveTabId) {
              lastIntentTabId = liveTabId;
              intentAttemptsOnSameTab = 1;
            } else {
              intentAttemptsOnSameTab++;
            }
            nextIntentAllowedAt = sentNow + (everAttached ? 1500 : 650);
          } else {
            // Panel listener not ready yet — retry quickly without burning an attempt or falsely marking bound
            nextIntentAllowedAt = sentNow + 300;
          }
          if (intentAttemptsOnSameTab <= 2 || rotated || !r.consumedByPanel) {
            logger.info('muse-gw', 'sendIntentResult', { ...r, elapsedMs: sentNow - museBootAt });
          }
          return true;
        }
        logger.info('muse-gw', 'sendIntentSkipped', r);
        return false;
      } finally {
        intentInFlight = false;
      }
    };
    let attachWatchTimer = null;
    let gatewayGuardTimer = null;
    let gatewayGuardBusy = false;
    const gatewayRecheckTimers = new Set();
    const stopAttachWatch = () => {
      if (attachWatchTimer) { clearInterval(attachWatchTimer); attachWatchTimer = null; }
    };
    const stopAllGatewayWatchers = () => {
      stopAttachWatch();
      if (gatewayGuardTimer) { clearInterval(gatewayGuardTimer); gatewayGuardTimer = null; }
      for (const tm of gatewayRecheckTimers) clearTimeout(tm);
      gatewayRecheckTimers.clear();
    };
    let lastGwLogSig = '';
    const checkAndReattachGateway = async (minCooldownMs = 1500) => {
      if (!isMuse || !bindCmdChannel || gatewayGuardBusy) return;
      if (extPopupView !== view || pwc.isDestroyed()) return;
      gatewayGuardBusy = true;
      try {
        const ready = await isMusePanelReady();
        if (!ready) {
          if (lastGwLogSig !== 'not_ready') {
            lastGwLogSig = 'not_ready';
            logger.info('muse-gw', 'panel not ready (data-ready != true)');
          }
          return;
        }
        const bs = await getMuseBridgeState();
        const attached = await isMuseCmdAttached(bs);
        const diagSig = `${attached}|${view._lastMuseAttachDiag?.reason || ''}|${view._lastMuseAttachDiag?.url || ''}|${bs?.browserCore || ''}|${bs?.conn || ''}|${bs?.connError || ''}|${bs?.registered ? 1 : 0}`;
        if (diagSig !== lastGwLogSig) {
          lastGwLogSig = diagSig;
          logger.info('muse-gw', 'state', { attached, browserCore: bs?.browserCore, conn: bs?.conn, connError: bs?.connError, nodeError: bs?.nodeError, welcomed: bs?.welcomed, registered: bs?.registered, activeTasks: bs?.activeTasks, tabTasks: bs?.tabTasks, elapsedMs: Date.now() - museBootAt, ...(view._lastMuseAttachDiag || {}) });
        }
        await recoverMuseBridgeIfNeeded(bs);
        if (bs?.registered && !wasRegistered) {
          wasRegistered = true;
          nextIntentAllowedAt = 0;
          lastIntentFiredAt = 0;
        }
        if (attached) {
          if (isMuseBridgeReadyForGrant(bs)) {
            if (!everAttached) {
              logger.info('muse-gw', 'attached', { elapsedMs: Date.now() - museBootAt, reason: view._lastMuseAttachDiag?.reason || '' });
            }
            everAttached = true;
            intentAttemptsOnSameTab = 0;
            settlePrewarmVisibilityAfterAttach();
          }
          return;
        }
        // 即使桥接尚未完成就绪，一旦发现上一次进程残留的旧芯片立即并行清理并准备好全新 tabId
        if (view._lastMuseAttachDiag?.reason === 'stale_chip') {
          const allowUntagged = view._lastMuseAttachDiag?.staleKind === 'cold_start_unverified';
          await clearStaleGatewayChipIfNeeded({ allowUntagged, rotateChannel: true });
        }
        if (!isMuseBridgeReadyForGrant(bs)) return;
        if (!isComposerReadyForIntent()) return;
        const nowTs = Date.now();
        const effectiveCooldown = everAttached ? minCooldownMs : Math.min(minCooldownMs, 650);
        if (nowTs >= nextIntentAllowedAt && nowTs - lastIntentFiredAt >= effectiveCooldown) {
          await fireMusePanelIntent(true, bs);
        }
      } catch (err) {
        const errNow = Date.now();
        if (errNow - lastWatchErrAt > 5000) {
          lastWatchErrAt = errNow;
          logger.warn('muse-gw', 'guardError', { error: String(err?.message || err).slice(0, 160) });
        }
      } finally {
        gatewayGuardBusy = false;
      }
    };
    const startGatewayGuard = () => {
      if (!isMuse || !bindCmdChannel || gatewayGuardTimer) return;
      let guardTickCount = 0;
      gatewayGuardTimer = setInterval(() => {
        if (extPopupView !== view || pwc.isDestroyed()) {
          stopAllGatewayWatchers();
          return;
        }
        guardTickCount++;
        if (extPopupMinimized) {
          // Cold-start prewarm keeps checking rapidly until Gateway attaches once, then stays idle (0% CPU).
          if (everAttached) return;
          checkAndReattachGateway(650);
          return;
        }
        if (!everAttached || guardTickCount % 2 === 0) {
          checkAndReattachGateway(everAttached ? 1800 : 650);
        }
      }, 600);
    };
    const startMuseAttachWatch = () => {
      if (!isMuse || !bindCmdChannel) return;
      stopAttachWatch();
      startGatewayGuard();
      let attempts = 0;
      let bridgeReadyAt = 0;
      let watchTickBusy = false;
      const runWatchTick = async () => {
        if (watchTickBusy) return;
        watchTickBusy = true;
        try {
          attempts++;
          if (attempts === 1) ensureCmdChannelReady();
          if (extPopupView !== view || pwc.isDestroyed() || attempts > 360) {
            stopAttachWatch();
            return;
          }
          const ready = await isMusePanelReady();
          if (!ready) return;
          const bs = await getMuseBridgeState();
          const attached = await isMuseCmdAttached(bs);
          await recoverMuseBridgeIfNeeded(bs);
          if (bs?.registered && !wasRegistered) {
            wasRegistered = true;
            nextIntentAllowedAt = 0;
            lastIntentFiredAt = 0;
          }
          if (attached) {
            if (isMuseBridgeReadyForGrant(bs)) {
              if (!everAttached) {
                logger.info('muse-gw', 'attached', { elapsedMs: Date.now() - museBootAt, reason: view._lastMuseAttachDiag?.reason || '' });
              }
              everAttached = true;
              intentAttemptsOnSameTab = 0;
              settlePrewarmVisibilityAfterAttach();
              stopAttachWatch();
            }
            return;
          }
          // 发现上次进程残留的旧芯片立即清理并轮换新 tabId，不等 SW 握手完成后再清
          if (view._lastMuseAttachDiag?.reason === 'stale_chip') {
            const allowUntagged = view._lastMuseAttachDiag?.staleKind === 'cold_start_unverified';
            await clearStaleGatewayChipIfNeeded({ allowUntagged, rotateChannel: true });
          }
          if (!isMuseBridgeReadyForGrant(bs)) return;
          if (!isComposerReadyForIntent()) return;
          const now = Date.now();
          if (!bridgeReadyAt) bridgeReadyAt = now;
          const retryCooldown = everAttached ? 1500 : 650;
          if (!lastIntentFiredAt || (now >= nextIntentAllowedAt && now - lastIntentFiredAt >= retryCooldown)) {
            await fireMusePanelIntent(true, bs);
          }
          if (now - bridgeReadyAt > 20000) stopAttachWatch();
        } catch (err) {
          const errNow = Date.now();
          if (errNow - lastWatchErrAt > 5000) {
            lastWatchErrAt = errNow;
            logger.warn('muse-gw', 'watchError', { error: String(err?.message || err).slice(0, 160) });
          }
        } finally {
          watchTickBusy = false;
        }
      };
      runWatchTick();
      attachWatchTimer = setInterval(runWatchTick, 180);
    };
    let lastInputCheckAt = 0;
    view._ensureAttached = () => startMuseAttachWatch();
    view._ensureGatewayAttached = () => {
      if (!isMuse || !bindCmdChannel || extPopupView !== view || pwc.isDestroyed()) return;
      startGatewayGuard();
      for (const delay of [350, 1100]) {
        const tm = setTimeout(() => {
          gatewayRecheckTimers.delete(tm);
          checkAndReattachGateway(1200);
        }, delay);
        gatewayRecheckTimers.add(tm);
      }
    };
    view._checkGatewayOnInput = () => {
      const now = Date.now();
      if (now - lastInputCheckAt < 1200) return;
      lastInputCheckAt = now;
      checkAndReattachGateway(1200);
    };
    pwc.once('destroyed', stopAllGatewayWatchers);
    let museSubFrameFailedAt = 0;
    if (isMuse) {
      pwc.on('did-frame-finish-load', (_ev, isMainFrame, frameProcessId, frameRoutingId) => {
        if (isMainFrame) return;
        try {
          const frame = webFrameMain.fromId(frameProcessId, frameRoutingId);
          if (!frame || frame.isDestroyed()) return;
          if (!isMuseFrameUrl(frame.url)) return;
          if (Date.now() - museSubFrameFailedAt < 1500) return;
          frame.executeJavaScript(`(() => {
            const txt = (document.body?.innerText || '').trim();
            return txt.length > 0 || Boolean(document.querySelector('textarea, [contenteditable="true"], [role="textbox"]'));
          })()`).then(hasRealFrame => {
            if (!hasRealFrame || extPopupView !== view || pwc.isDestroyed()) return;
            if (Date.now() - museSubFrameFailedAt < 1500) return;
            extPopupContentReady = true;
            if (!museContentLogged) {
              museContentLogged = true;
              logger.info(`[muse-timing] frame-ready +${Date.now() - museBootAt}ms prewarm=${!!prewarm}`);
            }
            reveal();
            if (!ctx.getMuseConfig?.().configured) {
              setTimeout(() => {
                if (extPopupView === view && !ctx.getMuseConfig?.().configured) {
                  ctx.syncMuseConfiguredFromSession?.().catch?.(() => {});
                }
              }, 1200);
            }
          }).catch(() => {});
          const tryCaptureAvatar = () => {
            if (extPopupView !== view) return;
            captureMuseAvatar(view, { allowPageCrop: !extPopupMinimized }).catch(() => {});
          };
          setTimeout(tryCaptureAvatar, 900);
          setTimeout(tryCaptureAvatar, 2600);
          setTimeout(tryCaptureAvatar, 5500);
          startMuseAttachWatch();
          const initHideStatusBar = ctx.getMuseConfig?.().hideInnerStatusBar !== false;
          frame.executeJavaScript(`(() => {
            window.__panvoHideStatusBar = ${initHideStatusBar ? 'true' : 'false'};
            if (window.__panvoHideTabChip) {
              window.__panvoSetHideStatusBar?.(window.__panvoHideStatusBar);
              return;
            }
            window.__panvoHideTabChip = true;
            const st = document.createElement('style');
            st.id = '__panvo_hide_tab_css';
            st.textContent = '[data-panvo-tab-chip="1"],[data-panvo-status-bar="1"]{display:none!important;}';
            (document.head || document.documentElement).appendChild(st);
            const loopback = ['127','0','0','1'].join('.');
            const cmdHost = 'cmd.' + 'panvo.local';
            const isCmdText = s => /Panvo Local Command|MCP Gateway/i.test(s) || s.includes(cmdHost) || s.includes(loopback);
            const isPromptText = s => /让\\s*Muse\\s*控制|Allow\\s+Muse/i.test(s);
            const isStatusBarText = s => /Muse\\s*正在\\s*\\d*\\s*个标签页|Muse\\s*可以使用这个浏览器|Muse\\s+can\\s+use\\s+this\\s+browser|Muse\\s+is\\s+running\\s+in/i.test(s);
            const hasInput = n => Boolean(n.querySelector('textarea, input, [contenteditable="true"], [role="textbox"], form'));
            const getComposerRoot = () => {
              const inp = document.querySelector('textarea, [contenteditable="true"], [role="textbox"]');
              if (!inp) return null;
              let cur = inp.parentElement;
              for (let i = 0; i < 6 && cur && cur.parentElement && cur.parentElement !== document.body; i++) {
                const pr = cur.parentElement.getBoundingClientRect();
                if (pr.height > 260) break;
                cur = cur.parentElement;
              }
              return cur;
            };
            const hideChips = () => {
              const root = getComposerRoot();
              if (!root) return;
              root.querySelectorAll('[data-panvo-tab-chip="1"]').forEach(el => {
                if (!isCmdText(el.innerText || el.textContent || '')) delete el.dataset.panvoTabChip;
              });
              const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
              let node;
              while ((node = walker.nextNode())) {
                if (node.parentElement?.closest('textarea, input, [contenteditable="true"], [role="textbox"]')) continue;
                const txt = (node.nodeValue || '').trim();
                if (!txt || !isCmdText(txt)) continue;
                let el = node.parentElement;
                let card = null;
                for (let i = 0; i < 6 && el && el !== root && el !== document.body; i++) {
                  if (hasInput(el)) break;
                  const rect = el.getBoundingClientRect();
                  if (rect.height >= 24 && rect.height <= 76 && rect.width >= 100 && el.querySelector('button') && !isPromptText(el.innerText || '')) {
                    card = el;
                    break;
                  }
                  el = el.parentElement;
                }
                if (card && card.dataset.panvoTabChip !== '1') {
                  card.dataset.panvoTabChip = '1';
                }
              }
            };
            const hideStatusBar = () => {
              if (!window.__panvoHideStatusBar) {
                document.querySelectorAll('[data-panvo-status-bar="1"]').forEach(n => delete n.dataset.panvoStatusBar);
                return;
              }
              const walker = document.createTreeWalker(document.body || document.documentElement, NodeFilter.SHOW_TEXT);
              let node;
              while ((node = walker.nextNode())) {
                const txt = (node.nodeValue || '').trim();
                if (!txt || !isStatusBarText(txt)) continue;
                let el = node.parentElement;
                let bar = null;
                for (let i = 0; i < 5 && el && el !== document.body; i++) {
                  if (hasInput(el)) break;
                  const r = el.getBoundingClientRect();
                  if (r.top >= -4 && r.top < 80 && r.height >= 24 && r.height <= 64 && r.width >= 160) {
                    bar = el;
                  }
                  el = el.parentElement;
                }
                if (bar && bar.dataset.panvoStatusBar !== '1') {
                  bar.dataset.panvoStatusBar = '1';
                }
              }
            };
            window.__panvoSetHideStatusBar = flag => {
              window.__panvoHideStatusBar = !!flag;
              hideStatusBar();
            };
            hideChips();
            hideStatusBar();
            let tm = null;
            const mo = new MutationObserver(() => {
              clearTimeout(tm);
              tm = setTimeout(() => { hideChips(); hideStatusBar(); }, 60);
            });
            mo.observe(document.body || document.documentElement, { childList: true, subtree: true });
          })()`).catch(() => {});
        } catch {}
      });
    }
    pwc.on('did-fail-load', (_e, code, desc, failedUrl, isMainFrame) => {
      console.warn('[ext-popup] did-fail-load:', extId, code, desc, failedUrl, 'main:', isMainFrame);
      if (isMuse && !isMainFrame && isMuseFrameUrl(failedUrl) && (code !== -3 || ctx._museAllowSubFrame === false)) {
        museSubFrameFailedAt = Date.now();
        if (code === -27 && !pwc.isDestroyed()) {
          pwc.executeJavaScript(`(async () => {
            try {
              const s = chrome?.storage?.session;
              if (!s) return false;
              const res = await s.get('muse.status');
              const cur = res?.['muse.status'] || {
                browserCore: { state: 'loading' },
                connection: { state: 'unpaired', origin: null, vmId: null, defaultVm: false, lastError: null },
                identity: null,
                node: { nodeId: null, welcomed: false, registered: false, connectionGeneration: null, activeTasks: 0, workingTabs: 0, tabTasks: {}, blockedTabs: {}, blockedPolicyRevision: 0, blocklistVersion: null, lastError: null },
              };
              const st = cur?.connection?.state;
              if (st === 'unpaired' || st === 'settingUp' || !st) {
                await s.set({
                  'muse.status': {
                    ...cur,
                    connection: { ...cur.connection, state: 'signedOut', origin: 'https://' + ['muse', 'ai'].join('.'), vmId: null, lastError: null },
                    identity: null,
                  },
                });
                return true;
              }
              return false;
            } catch { return false; }
          })()`).then(() => {
            if (extPopupView !== view || pwc.isDestroyed()) return;
            setTimeout(() => {
              if (extPopupView !== view || pwc.isDestroyed()) return;
              fitSize(false);
            }, 60);
          }).catch(() => {});
          return;
        }
        setTimeout(() => {
          if (extPopupView !== view || pwc.isDestroyed()) return;
          fitSize(false);
        }, 60);
      }
    });
    pwc.on('console-message', (_e, level, msg, line, srcId) => {
      if (level >= 2) console.warn('[ext-popup][console]', extId, msg, `${srcId}:${line}`);
    });
    pwc.on('render-process-gone', (_e, details) => {
      console.warn('[ext-popup] render-process-gone:', extId, details?.reason);
    });
    pwc.on('will-navigate', (ev, navUrl) => {
      const target = String(navUrl || '');
      if (target.startsWith('panvo-ext://close')) {
        ev.preventDefault();
        if (isMuse && ctx.getMuseConfig?.().enabled !== false) minimizeExtPopupView();
        else closeExtPopupView();
      } else if (target.startsWith('panvo-ext://minimize')) {
        ev.preventDefault();
        minimizeExtPopupView();
      } else if (target.startsWith('panvo-ext://avatar-drag-start')) {
        ev.preventDefault();
        startExtAvatarDrag();
      } else if (target.startsWith('panvo-ext://avatar-drag-end')) {
        ev.preventDefault();
        stopExtAvatarDrag(true);
      }
    });
    pwc.setWindowOpenHandler(({ url: cu }) => {
      if (cu && !cu.startsWith('javascript:') && cu !== 'about:blank' && ctx.win && !ctx.win.isDestroyed()) {
        ctx.win.webContents.send('open-window', isMuse ? { url: cu, profileId: '', forceNew: true } : { url: cu });
        if (isMuse) {
          Promise.resolve(isMuseDrawerSignedIn()).catch(() => false).then(signedIn => {
            if (!signedIn && extPopupView === view) startMuseShellLoginPoll();
          });
        }
      }
      return { action: 'deny' };
    });
    pwc.on('before-input-event', (ev, input) => {
      if (isMuseDrawerShortcut(input)) {
        ev.preventDefault(); toggleExtDrawer(); return;
      }
      if (input.type === 'keyDown' && input.key === 'Escape' && !extPopupPinned) { ev.preventDefault(); closeExtPopupView(); return; }
      if (isMuse && bindCmdChannel && (input.type === 'mouseDown' || input.type === 'keyDown')) {
        view._checkGatewayOnInput?.();
      }
    });
    let museCssInjected = false;
    let museContentLogged = false;
    const applyMuseShellCss = () => {
      if (!isMuse || museCssInjected || pwc.isDestroyed()) return;
      museCssInjected = true;
      const hideBar = ctx.getMuseConfig?.().hideInnerStatusBar !== false;
      pwc.insertCSS('html,body{padding:0!important;margin:0!important;background:transparent!important;overflow:hidden!important}#panvo-muse-shell{border:0!important;border-radius:0 0 15px 15px!important;box-shadow:none!important;background:transparent!important;overflow:hidden!important}#panvo-muse-bar{display:none!important}html.__panvo_hide_panel_bar header.panel-bar{display:none!important}.panel:not(:has(.panel-chat)) .welcome{display:flex!important;pointer-events:auto!important}').catch(() => {});
      pwc.executeJavaScript(`document.documentElement.classList.toggle('__panvo_hide_panel_bar', ${hideBar ? 'true' : 'false'})`).catch(() => {});
    };
    const fitSize = (force = false) => {
      if (extPopupView !== view || pwc.isDestroyed()) return;
      pwc.executeJavaScript(`(() => {
        const de = document.documentElement, bd = document.body;
        const isVis = (el) => el && getComputedStyle(el).display !== 'none' && getComputedStyle(el).visibility !== 'hidden' && el.getBoundingClientRect().height > 20;
        const hasFullFrame = Boolean(document.querySelector('iframe.panel-frame, .panel-chat, .panel'));
        const hasWelcome = Boolean(isVis(document.querySelector('.welcome')));
        const hasNotice = Boolean(isVis(document.querySelector('.panel-body > .panel-stage')));
        const hasUnauthStage = Boolean(de?.classList?.contains('__panvo_muse_unauth') && isVis(document.querySelector('.panel-chat > .panel-stage')));
        const hasReadyChat = Boolean(document.querySelector('.panel-chat')?.getAttribute('data-ready') === 'true');
        const hasButton = Boolean(isVis(document.querySelector('.panel-body button, .welcome button')));
        const rootTextLen = (document.getElementById('root')?.innerText || '').trim().length;
        const hasContent = Boolean(hasReadyChat || hasWelcome || hasNotice || hasUnauthStage || hasButton || rootTextLen > 0);
        const w = Math.max(de?.scrollWidth || 0, bd?.scrollWidth || 0, bd?.offsetWidth || 0);
        const h = Math.max(de?.scrollHeight || 0, bd?.scrollHeight || 0, bd?.offsetHeight || 0);
        return { w, h, hasFullFrame, hasContent, hasWelcome, hasNotice, hasReadyChat, rootTextLen };
      })()`).then(sz => {
        if (sz?.hasFullFrame) {
          place(Math.max(initW, sz.w || 0), Math.max(initH, sz.h || 0), force);
        } else if (sz && sz.w > 120 && sz.h > 80) {
          place(sz.w + 2, sz.h + 2, force);
        }
        if (sz?.hasContent) {
          extPopupContentReady = true;
          if (isMuse && sz.hasWelcome) startMuseShellLoginPoll();
          if (isMuse && !museContentLogged) {
            museContentLogged = true;
            logger.info(`[muse-timing] content-ready +${Date.now() - museBootAt}ms welcome=${!!sz.hasWelcome} notice=${!!sz.hasNotice} chat=${!!sz.hasReadyChat} textLen=${sz.rootTextLen || 0} prewarm=${!!prewarm}`);
          }
        }
        if (!isMuse || sz?.hasContent) reveal();
      }).catch(() => { if (!isMuse) reveal(); });
    };
    const fallbackTimer = isMuse ? null : setTimeout(() => {
      extPopupContentReady = true;
      reveal();
    }, 180);
    let museRevealPoll = null;
    const stopMuseRevealPoll = () => { if (museRevealPoll) { clearInterval(museRevealPoll); museRevealPoll = null; } };
    if (isMuse) {
      logger.info(`[muse-timing] start prewarm=${!!prewarm} url=${targetUrl}`);
      try {
        if (pwc.debugger && typeof pwc.debugger.sendCommand === 'function' && typeof pwc.debugger.on === 'function' && !pwc.debugger.isAttached()) {
          pwc.debugger.attach('1.3');
          let netLogs = 0;
          const netCap = 120;
          const reqMeta = new Map();
          const cleanUrl = (u) => {
            const s = String(u || '');
            const q = s.indexOf('?');
            return (q >= 0 ? s.slice(0, q) : s).slice(0, 160);
          };
          const logNet = (kind, meta) => {
            if (netLogs >= netCap) return;
            netLogs++;
            logger.info('muse-net', kind, meta);
          };
          pwc.debugger.on('message', (_ev, method, params, sessionId) => {
            if (method === 'Target.attachedToTarget' && params?.sessionId) {
              const sid = params.sessionId;
              const tUrl = cleanUrl(params?.targetInfo?.url);
              logNet('target-attached', { type: params?.targetInfo?.type, url: tUrl });
              pwc.debugger.sendCommand('Network.enable', {}, sid).catch(() => {});
              pwc.debugger.sendCommand('Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: false, flatten: true }, sid).catch(() => {});
            } else if (method === 'Network.webSocketCreated') {
              logNet('ws-open', { url: cleanUrl(params?.url), hasSid: !!sessionId });
            } else if (method === 'Network.webSocketFrameReceived') {
              const op = params?.response?.opcode;
              const payload = String(params?.response?.payloadData || '');
              logNet('ws-recv', { op, len: payload.length, preview: payload.slice(0, 260) });
            } else if (method === 'Network.eventSourceMessageReceived') {
              const data = String(params?.data || '');
              logNet('sse-recv', { eventName: params?.eventName, len: data.length, preview: data.slice(0, 260) });
            } else if (method === 'Network.responseReceived') {
              const rType = String(params?.type || '');
              const rawUrl = String(params?.response?.url || '');
              const mime = String(params?.response?.mimeType || '');
              if ((rType === 'Fetch' || rType === 'XHR' || rType === 'EventSource' || /stream|event-stream|json/i.test(mime)) && !/\.(js|css|png|jpg|jpeg|svg|woff2?|ico|wasm)(\?|$)/i.test(rawUrl)) {
                const cUrl = cleanUrl(rawUrl);
                logNet('http-resp', { type: rType, status: params?.response?.status, mime: mime.slice(0, 48), url: cUrl });
                if (params?.requestId && (/json|event-stream|text/i.test(mime))) {
                  reqMeta.set(`${sessionId || ''}:${params.requestId}`, { url: cUrl, sid: sessionId || '' });
                  if (reqMeta.size > 200) reqMeta.delete(reqMeta.keys().next().value);
                }
              }
            } else if (method === 'Network.loadingFinished' && params?.requestId) {
              const key = `${sessionId || ''}:${params.requestId}`;
              const meta = reqMeta.get(key);
              if (meta) {
                reqMeta.delete(key);
                if (netLogs < netCap) {
                  pwc.debugger.sendCommand('Network.getResponseBody', { requestId: params.requestId }, meta.sid || undefined)
                    .then((res) => {
                      const body = String(res?.body || '');
                      logNet('http-body', { url: meta.url, b64: !!res?.base64Encoded, len: body.length, preview: body.slice(0, 260) });
                    })
                    .catch(() => {});
                }
              }
            }
          });
          pwc.debugger.sendCommand('Network.enable', {}).catch(() => {});
          pwc.debugger.sendCommand('Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: false, flatten: true }).catch(() => {});
        }
      } catch (err) {
        logger.warn('muse-net', 'probe-attach-failed', { error: String(err?.message || err) });
      }
      pwc.once('dom-ready', () => {
        logger.info(`[muse-timing] dom-ready +${Date.now() - museBootAt}ms prewarm=${!!prewarm}`);
        applyMuseShellCss();
        applyMuseZoom();
        fitSize(false);
      });
      pwc.once('destroyed', stopMuseRevealPoll);
      museRevealPoll = setInterval(() => {
        if (shown || (extPopupPrewarmed && extPopupContentReady) || extPopupView !== view || pwc.isDestroyed()) { stopMuseRevealPoll(); return; }
        fitSize(false);
      }, 150);
    }
    let museBlankRetries = 0;
    pwc.on('did-finish-load', () => {
      if (fallbackTimer) clearTimeout(fallbackTimer);
      if (isMuse) {
        logger.info(`[muse-timing] did-finish-load +${Date.now() - museBootAt}ms prewarm=${!!prewarm}`);
        applyMuseZoom();
        applyMuseShellCss();
        startMuseAttachWatch();
        syncMuseLanguage();
        if (ctx._museAllowSubFrame === false) {
          pwc.executeJavaScript(`document.documentElement.classList.add('__panvo_muse_unauth')`).catch(() => {});
          setTimeout(() => {
            if (extPopupView !== view || pwc.isDestroyed()) return;
            fitSize(false);
          }, 40);
        }
        if (museBlankRetries < 1) {
          setTimeout(() => {
            if (extPopupView !== view || pwc.isDestroyed() || pwc.isLoading()) return;
            pwc.executeJavaScript(`(() => {
              const root = document.getElementById('root');
              if (!root) return false;
              if (root.querySelector('iframe.panel-frame, .panel-chat')) return false;
              const welcome = root.querySelector('.welcome');
              if (welcome && getComputedStyle(welcome).display !== 'none' && welcome.getBoundingClientRect().height > 20) return false;
              const txt = (root.innerText || '').trim();
              return txt.length === 0;
            })()`).then(isBlank => {
              if (isBlank && extPopupView === view && !pwc.isDestroyed() && !pwc.isLoading() && museBlankRetries < 1) {
                museBlankRetries++;
                try { pwc.reload(); } catch {}
              }
            }).catch(() => {});
          }, 12000);
        }
      }
      setTimeout(() => fitSize(true), 40);
      setTimeout(() => fitSize(false), 320);
    });
    if (isMuse) {
      if (!prewarm && extShellView && !extShellView.webContents.isDestroyed()) {
        extShellView.setVisible(true);
        try { ctx.win.contentView.addChildView(extShellView); } catch {}
      }
      ctx._museAllowSubFrame = true;
      setMuseShellState('loading');
      const slowCheckTimer = setTimeout(() => {
        if (extPopupView !== view || pwc.isDestroyed() || museContentLogged) return;
        pwc.executeJavaScript(`(() => {
          const root = document.getElementById('root');
          const fr = document.querySelector('iframe.panel-frame');
          const chat = document.querySelector('.panel-chat');
          return {
            url: location.href,
            hasRoot: Boolean(root),
            rootLen: (root?.innerText || '').trim().length,
            hasChat: Boolean(chat),
            ready: chat?.getAttribute('data-ready') || '',
            hasFrame: Boolean(fr),
            frameSrc: fr?.getAttribute('src') || '',
          };
        })()`).then(diag => {
          logger.info(`[muse-timing] slow-check +${Date.now() - museBootAt}ms ${JSON.stringify(diag)}`);
        }).catch(() => {});
        if (extShellView?.webContents && !extShellView.webContents.isDestroyed()) {
          extShellView.webContents.executeJavaScript(`window.__setMuseLoadingSlow?.(true, '连接超时或扩展仍在初始化，可重试或直接打开网页')`).catch(() => {});
        }
      }, 5000);
      pwc.once('destroyed', () => clearTimeout(slowCheckTimer));
      pwc.loadURL(targetUrl).catch(() => { clearTimeout(slowCheckTimer); reveal(); });
    } else {
      pwc.loadURL(targetUrl).catch(() => reveal());
    }
    return true;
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
      .sw.on{background:${dark ? 'linear-gradient(180deg,rgba(48,209,88,.92),rgba(34,197,94,.96))' : 'linear-gradient(180deg,rgba(52,211,102,.96),rgba(38,192,86,.98))'};
        border-color:${dark ? 'rgba(74,222,128,.4)' : 'rgba(34,197,94,.45)'};
        box-shadow:inset 0 1.5px 3px rgba(0,0,0,.14),0 3px 10px rgba(48,209,88,.34)}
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
        const maxH = Math.max(180, cb.height - Math.round(b.y) - 12);
        const nh = Math.min(maxH, sh + 2);
        ctx.popView.setBounds({ x: Math.round(b.x), y: Math.round(b.y), width: Math.round(b.width), height: nh });
      }
    } catch {}
  }
  async function applyReaderMode(t, enable) {
    if (!t || !t.view || t.view.webContents.isDestroyed()) return;
    const wc = t.view.webContents;
    if (!enable) {
      wc.executeJavaScript('document.getElementById("__perch_reader")?.remove();document.documentElement.style.overflow="";').catch(() => {});
      return;
    }
    const dark = nativeTheme.shouldUseDarkColors;
    wc.executeJavaScript(`(() => {
      document.getElementById('__perch_reader')?.remove();
      const title = (document.querySelector('h1')?.innerText || document.title || '').trim();
      const cand = document.querySelector('article, main, [role="main"], .article, .post-content, #content') || document.body;
      const blocks = [...cand.querySelectorAll('h1,h2,h3,p,blockquote,pre,li,img')].filter(el => {
        if (el.tagName === 'IMG') return el.naturalWidth > 220 && el.naturalHeight > 120;
        const tx = (el.innerText || '').trim();
        return tx.length > 18;
      }).slice(0, 120);
      const wrap = document.createElement('div');
      wrap.id = '__perch_reader';
      wrap.style.cssText = 'position:fixed;inset:0;z-index:2147483647;overflow-y:auto;padding:56px 24px 96px;'
        + 'background:${dark ? '#16171b' : '#fbfaf8'};color:${dark ? '#ececef' : '#1d1d1f'};'
        + 'font-family:-apple-system,"SF Pro Text","Segoe UI Variable","Segoe UI","PingFang SC","Microsoft YaHei UI","Microsoft YaHei",serif;line-height:1.85;font-size:17px;';
      const inner = document.createElement('div');
      inner.style.cssText = 'max-width:720px;margin:0 auto;';
      const h = document.createElement('h1');
      h.textContent = title;
      h.style.cssText = 'font-size:28px;line-height:1.35;margin:0 0 24px;font-weight:700;letter-spacing:-.01em;';
      inner.appendChild(h);
      if (!blocks.length) {
        const p = document.createElement('p');
        p.textContent = (document.body?.innerText || '').slice(0, 6000);
        p.style.whiteSpace = 'pre-wrap';
        inner.appendChild(p);
      } else {
        for (const b of blocks) {
          if (b.tagName === 'IMG') {
            const im = document.createElement('img'); im.src = b.src;
            im.style.cssText = 'max-width:100%;border-radius:12px;margin:18px 0;display:block;';
            inner.appendChild(im);
          } else {
            const el = document.createElement(b.tagName === 'LI' ? 'p' : b.tagName);
            el.textContent = b.innerText.trim();
            el.style.margin = '0 0 14px';
            inner.appendChild(el);
          }
        }
      }
      wrap.appendChild(inner);
      document.documentElement.appendChild(wrap);
      document.documentElement.style.overflow = 'hidden';
    })()`).catch(() => {});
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
  function startEdgeGuide() {
    if (!ctx.win || ctx.win.isDestroyed()) return;
    if (!ctx.edgeView) {
      ctx.edgeView = new WebContentsView({ webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true, backgroundThrottling: false } });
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
    startEdgeGuideLoop();
  }
  function startEdgeGuideLoop() {
    if (edgeGuideTimer) return;
    edgeGuideTimer = setInterval(() => {
      if (!ctx.win || ctx.win.isDestroyed() || !ctx.edgeView || !ctx.edgeTarget || !ctx.win.isFocused()) {
        ctx.edgeView.setVisible(false); edgeDir = null; return;
      }
      const t = ctx.wins.get(ctx.edgeTarget.id);
      if (!t) { ctx.edgeView.setVisible(false); return; }
      const cb = ctx.win.getContentBounds(), p = screen.getCursorScreenPoint();
      const r = ctx.edgeTarget.rect;
      const x = p.x - cb.x, y = p.y - cb.y;
      if (ctx.edgeTarget.focusMode && ctx.edgeTarget.winRect && !ctx.htmlFsId) {
        const wr = ctx.edgeTarget.winRect;
        const inX = x >= wr.x && x <= wr.x + wr.width;
        const nearTop = inX && y >= wr.y - 4 && y <= wr.y + 18;
        const inBar = inX && y >= wr.y - 4 && y <= wr.y + 60;
        if (nearTop && !ctx.edgeTarget._revealed) {
          if (!ctx.edgeTarget._topHoverAt) ctx.edgeTarget._topHoverAt = Date.now();
          if (Date.now() - ctx.edgeTarget._topHoverAt >= 420) {
            ctx.edgeTarget._revealed = true;
            ctx.win.webContents.send('focus-reveal', { id: ctx.edgeTarget.id, show: true });
          }
        } else if (!nearTop && !ctx.edgeTarget._revealed) {
          ctx.edgeTarget._topHoverAt = 0;
        } else if (!inBar && ctx.edgeTarget._revealed && !ctx.popOpenState) {
          ctx.edgeTarget._topHoverAt = 0;
          ctx.edgeTarget._revealed = false;
          ctx.win.webContents.send('focus-reveal', { id: ctx.edgeTarget.id, show: false });
        }
      }
      const inY = y > r.y + 30 && y < r.y + r.height - 30;
      let dir = null;
      if (inY && x >= r.x && x < r.x + 30 && t.canBack) dir = 'back';
      if (inY && x <= r.x + r.width && x > r.x + r.width - 30 && t.canFwd) dir = 'fwd';
      if (!dir && edgeDir) {
        const b = ctx.edgeView.getBounds();
        const cx = b.x + b.width / 2, cy = b.y + b.height / 2;
        if (Math.hypot(x - cx, y - cy) <= 26) dir = edgeDir;
      }
      if (!dir) { if (edgeDir) { edgeDir = null; ctx.edgeView.setVisible(false); } return; }
      if (dir !== edgeDir) {
        edgeDir = dir;
        ctx.edgeView.webContents.loadURL(edgeHTML(dir)).catch(() => {});
        ctx.edgeView.setBounds({ x: Math.round(dir === 'back' ? r.x : r.x + r.width - 72),
          y: Math.round(r.y + r.height / 2 - 36), width: 72, height: 72 });
        ctx.win.contentView.addChildView(ctx.edgeView); // 保持在网页视图之上
        ctx.edgeView.setVisible(true);
      }
    }, 70);
  }
  function buildMenu() {
    const act = a => () => ctx.win?.webContents.send('menu-action', a);
    const lang = ctx.store?.settings?.language || 'zh-CN';
    const M = lang === 'en-US' ? {
      about:'About Panvo', settings:'Settings…', hide:'Hide Panvo', hideOthers:'Hide Others', unhide:'Show All', quit:'Quit Panvo',
      file:'File', newWin:'New Window', reopen:'Reopen Closed Tab', closeWin:'Close Window / Tab',
      edit:'Edit', undo:'Undo', redo:'Redo', cut:'Cut', copy:'Copy', paste:'Paste', selectAll:'Select All', find:'Find in Page',
      view:'View', reload:'Reload', hardReload:'Hard Reload (Ignore Cache)', focus:'Focus Mode', cmd:'Search / Command Palette',
      actual:'Actual Size', zoomIn:'Zoom In', zoomOut:'Zoom Out', launchpad:'Launchpad', store:'Web Store',
      window:'Window', nextWin:'Next Window', min:'Minimize', fill:'Fill', left:'Tile Left Half', right:'Tile Right Half',
      history:'History', downloads:'Downloads', front:'Bring All to Front',
    } : lang === 'zh-TW' ? {
      about:'關於 Panvo', settings:'設定…', hide:'隱藏 Panvo', hideOthers:'隱藏其他', unhide:'顯示全部', quit:'結束 Panvo',
      file:'檔案', newWin:'新增視窗', reopen:'重新開啟關閉的分頁', closeWin:'關閉視窗 / 分頁',
      edit:'編輯', undo:'還原', redo:'重做', cut:'剪下', copy:'拷貝', paste:'貼上', selectAll:'全選', find:'頁內尋找',
      view:'檢視', reload:'重新載入', hardReload:'強制重新整理（忽略快取）', focus:'專注模式', cmd:'聚焦搜尋 / 指令面板',
      actual:'實際大小', zoomIn:'放大', zoomOut:'縮小', launchpad:'啟動台', store:'網頁商店',
      window:'視窗', nextWin:'切換下一個視窗', min:'最小化', fill:'填滿', left:'左半分割', right:'右半分割',
      history:'歷史記錄', downloads:'下載', front:'將所有視窗移至最前',
    } : {
      about:'关于 Panvo', settings:'设置…', hide:'隐藏 Panvo', hideOthers:'隐藏其他', unhide:'全部显示', quit:'退出 Panvo',
      file:'文件', newWin:'新建窗口', reopen:'重新打开关闭的标签', closeWin:'关闭窗口 / 标签', closeAllWin:'关闭所有窗口',
      edit:'编辑', undo:'撤销', redo:'重做', cut:'剪切', copy:'复制', paste:'粘贴', selectAll:'全选', find:'页内查找',
      view:'视图', reload:'重新加载', hardReload:'强制刷新（忽略缓存）', focus:'专注模式', cmd:'聚焦搜索 / 命令面板',
      actual:'实际大小', zoomIn:'放大', zoomOut:'缩小', launchpad:'启动台', store:'网页商店',
      window:'窗口', nextWin:'切换下一个窗口', min:'最小化', fill:'填充', left:'左半屏平铺', right:'右半屏平铺',
      history:'历史记录', downloads:'下载', front:'前置全部窗口',
    };
    const isMac = process.platform === 'darwin';
    const tpl = [
      ...(isMac ? [{ label: 'Panvo', submenu: [
        { label: M.about, click: act('about') },
        { type: 'separator' },
        { label: M.settings, accelerator: 'CmdOrCtrl+,', click: act('settings') },
        { type: 'separator' },
        { role: 'hide', label: M.hide },
        { role: 'hideOthers', label: M.hideOthers },
        { role: 'unhide', label: M.unhide },
        { type: 'separator' },
        { role: 'quit', label: M.quit },
      ]}] : []),
      { label: M.file, submenu: [
        { label: M.newWin, accelerator: getShortcut('new-window'), click: act('new-window') },
        { label: M.reopen, accelerator: getShortcut('reopen-tab'), click: act('reopen-tab') },
        { label: M.closeWin, accelerator: getShortcut('close-window'), click: act('close-window') },
        { label: M.closeAllWin || 'Close All Windows', accelerator: getShortcut('close-all-windows'), click: act('close-all-windows') },
        ...(!isMac ? [
          { type: 'separator' },
          { label: M.settings, accelerator: 'CmdOrCtrl+,', click: act('settings') },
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
        { label: 'Muse 侧边抽屉', accelerator: ctx.getMuseConfig?.().shortcut || 'Alt+Shift+M', click: () => toggleExtDrawer() },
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
  }
  function syncViewsBackground(dark) {
    const bg = dark ? '#18191d' : '#ffffff';
    for (const t of ctx.wins.values()) {
      try { if (t.view && !t.view.webContents.isDestroyed()) t.view.setBackgroundColor(bg); } catch {}
    }
  }
  function syncAllTabsTheme() {
    for (const t of ctx.wins.values()) {
      if (!t || t._closed || t.sleeping || !t.view || t.view.webContents.isDestroyed()) continue;
      applySiteExtensions(t);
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
    } catch {}
  }
  function applyNativeTheme() {
    const mode = ctx.store?.settings?.theme || 'system';
    nativeTheme.themeSource = ['system', 'light', 'dark'].includes(mode) ? mode : 'system';
    const dark = nativeTheme.shouldUseDarkColors;
    syncDockIcon(dark);
    syncViewsBackground(dark);
    if (extShellView?.webContents && !extShellView.webContents.isDestroyed()) {
      extShellView.webContents.executeJavaScript(`document.body.classList.toggle('dark', ${dark ? 'true' : 'false'})`).catch(() => {});
    }
    if (extAvatarView?.webContents && !extAvatarView.webContents.isDestroyed()) {
      extAvatarView.webContents.executeJavaScript(`document.body.classList.toggle('dark', ${dark ? 'true' : 'false'})`).catch(() => {});
    }
    if (ctx._lastSyncedThemeDark !== dark) {
      ctx._lastSyncedThemeDark = dark;
      syncAllTabsTheme(dark);
    }
    if (ctx.win && !ctx.win.isDestroyed()) {
      ctx.win.setBackgroundColor(dark ? '#111216' : '#e8ecf2');
      ctx.sendMain('theme-changed', { mode: nativeTheme.themeSource, dark });
    }
  }

  function resolveAutoBrowseMode(t, width) {
    const w = Number(width) || 1160;
    const th = Math.min(720, Math.max(460, Number(ctx.store?.settings?.autoMobileWidth) || 560));
    if (w <= th) return 'mobile';
    if (w >= th + 60) return 'desktop';
    return t?.autoMode || (w <= th + 20 ? 'mobile' : 'desktop');
  }
  function syncAutoBrowseMode(t, width, allowReload = true) {
    if (!t || t._closed || t.aiManaged || !t.view || !t.view.webContents || t.view.webContents.isDestroyed()) return false;
    const pref = ctx.getSitePref(t.siteKey);
    if (pref.browseMode !== 'auto') return;
    const target = resolveAutoBrowseMode(t, width);
    const changed = t.autoMode !== target;
    t.autoMode = target;
    const wc = t.view.webContents;
    applyReaderMode(t, false);
    const wantUA = target === 'mobile' ? ctx.MOBILE_UA : ctx.DESKTOP_UA;
    let reloaded = false;
    if (wantUA && wc.getUserAgent() !== wantUA) {
      t.naturalContentW = 0;
      const baseZoom = Math.min(2.5, Math.max(0.5, Number(pref.zoom) || 1));
      t.effectiveZoom = baseZoom;
      try { wc.setZoomFactor(baseZoom); } catch {}
      wc.setUserAgent(wantUA);
      const now = Date.now();
      if (allowReload && t.url && !t.url.startsWith('about:') && now - (t._lastAutoModeReloadAt || 0) >= 1500) {
        t._lastAutoModeReloadAt = now;
        wc.reload();
        reloaded = true;
      }
    }
    if (changed) ctx.sendState();
    return reloaded;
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
    ctx.switcherView = new WebContentsView({ webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true, backgroundThrottling: false } });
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
    ctx.switcherView.webContents.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(html)).catch(() => {});
    return ctx.switcherView;
  }

  function ensureDockTipView() {
    if (!ctx.win || ctx.win.isDestroyed()) return null;
    if (ctx.dockTipView) return ctx.dockTipView;
    ctx.dockTipView = new WebContentsView({ webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true, backgroundThrottling: false } });
    ctx.dockTipView.setBackgroundColor('#00000000');
    ctx.win.contentView.addChildView(ctx.dockTipView);
    ctx.dockTipView.setVisible(false);
    const html = `<!doctype html><html><head><meta charset="utf-8"><style>
      *{box-sizing:border-box;margin:0;padding:0;user-select:none}
      html,body{width:100%;height:100%;overflow:hidden;background:transparent;display:flex;align-items:flex-end;justify-content:center;padding-bottom:8px;font-family:-apple-system,BlinkMacSystemFont,"SF Pro Text","Segoe UI Variable","Segoe UI","PingFang SC","Microsoft YaHei UI","Microsoft YaHei",sans-serif}
      #tip{position:relative;max-width:calc(100% - 16px);padding:5px 12px;border-radius:8px;font-size:12px;font-weight:500;line-height:1.3;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;
        background:rgba(255,255,255,.94);color:#1d1d1f;border:1px solid rgba(0,0,0,.1);box-shadow:0 6px 18px rgba(0,0,0,.16)}
      #tip::after{content:"";position:absolute;top:100%;left:50%;transform:translateX(-50%);border:5px solid transparent;border-top-color:rgba(255,255,255,.94);filter:drop-shadow(0 1px 0 rgba(0,0,0,.08))}
      body.dark #tip{background:rgba(36,38,46,.95);color:#f5f5f7;border-color:rgba(255,255,255,.16);box-shadow:0 8px 22px rgba(0,0,0,.42)}
      body.dark #tip::after{border-top-color:rgba(36,38,46,.95);filter:drop-shadow(0 1px 0 rgba(255,255,255,.14))}
    </style></head><body><div id="tip"></div><script>
      window.__setDockTip = (text, dark) => {
        document.body.classList.toggle('dark', !!dark);
        const el = document.getElementById('tip');
        if (el) el.textContent = String(text || '');
      };
    </script></body></html>`;
    ctx.dockTipView.webContents.once('did-finish-load', () => { ctx.dockTipReady = true; });
    ctx.dockTipView.webContents.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(html)).catch(() => {});
    return ctx.dockTipView;
  }
  function estimateDockTipWidth(text) {
    let w = 0;
    for (const ch of String(text || '')) {
      const code = ch.charCodeAt(0);
      w += code > 255 ? 12.6 : (/[A-ZMW@]/.test(ch) ? 8.6 : 7.2);
    }
    return Math.max(56, Math.min(300, Math.ceil(w) + 46));
  }
  function ensureToastView() {
    if (!ctx.win || ctx.win.isDestroyed()) return null;
    if (ctx.toastView) return ctx.toastView;
    ctx.toastView = new WebContentsView({ webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true, backgroundThrottling: false } });
    ctx.toastView.setBackgroundColor('#00000000');
    ctx.win.contentView.addChildView(ctx.toastView);
    ctx.toastView.setVisible(false);
    const html = `<!doctype html><html><head><meta charset="utf-8"><style>
      *{box-sizing:border-box;margin:0;padding:0;user-select:none}
      html,body{width:100%;height:100%;overflow:hidden;background:transparent;display:flex;align-items:center;justify-content:center;pointer-events:none;font-family:-apple-system,BlinkMacSystemFont,"SF Pro Text","Segoe UI Variable","Segoe UI","PingFang SC","Microsoft YaHei UI","Microsoft YaHei",sans-serif}
      #t{max-width:calc(100% - 28px);padding:10px 22px;border-radius:999px;font-size:13.5px;font-weight:500;line-height:1.3;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;
        background:linear-gradient(180deg,rgba(255,255,255,.94),rgba(242,245,250,.90));color:#1d1d1f;border:1px solid rgba(20,24,40,.11);
        box-shadow:0 12px 30px rgba(24,30,52,.18),0 3px 10px rgba(24,30,52,.08),inset 0 1px 0 rgba(255,255,255,.98);
        opacity:0;transform:translateY(10px) scale(.94);transition:opacity .2s ease,transform .32s cubic-bezier(.22,1.32,.36,1)}
      #t.show{opacity:1;transform:translateY(0) scale(1)}
      body.dark #t{background:linear-gradient(180deg,rgba(46,48,58,.94),rgba(30,32,40,.92));color:#f5f5f7;border-color:rgba(255,255,255,.16);
        box-shadow:0 14px 36px rgba(0,0,0,.48),inset 0 1px 0 rgba(255,255,255,.2)}
    </style></head><body><div id="t"></div><script>
      window.__setToast = (text, dark, show) => {
        document.body.classList.toggle('dark', !!dark);
        const el = document.getElementById('t');
        if (!el) return;
        if (typeof text === 'string') el.textContent = text;
        if (show) { el.classList.remove('show'); void el.offsetWidth; el.classList.add('show'); }
        else el.classList.remove('show');
      };
    </script></body></html>`;
    ctx.toastView.webContents.once('did-finish-load', () => { ctx.toastReady = true; });
    ctx.toastView.webContents.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(html)).catch(() => {});
    return ctx.toastView;
  }
  function estimateToastWidth(text) {
    let w = 0;
    for (const ch of String(text || '')) {
      const code = ch.charCodeAt(0);
      w += code > 255 ? 14.2 : (/[A-ZMW@]/.test(ch) ? 9.5 : 8.0);
    }
    return Math.max(108, Math.min(540, Math.ceil(w) + 84));
  }
  function syncMuseLanguage(langOverride) {
    const lang = String(langOverride || ctx.store?.settings?.language || 'zh-CN');
    if (extPopupView?.webContents && !extPopupView.webContents.isDestroyed()) {
      extPopupView.webContents.executeJavaScript(`try { chrome?.storage?.local?.set?.({ 'panvo.lang': ${JSON.stringify(lang)} }); } catch {}`).catch(() => {});
    }
    refreshAllMuseHuds(ctx, lang);
  }
  function openMuseDrawer() {
    return toggleExtDrawer({ forceOpen: true, allowWhenDisabled: true });
  }
  async function getMuseExtensionAuthStatus() {
    const pwc = extPopupView?.webContents;
    if (!pwc || pwc.isDestroyed()) {
      return { available: false, state: 'unknown', signedIn: false, vmId: null, hasIdentity: false, welcomed: false };
    }
    try {
      const st = await pwc.executeJavaScript(`(async () => {
        try {
          const res = await chrome?.storage?.session?.get?.('muse.status');
          return res?.['muse.status'] || null;
        } catch { return null; }
      })()`).catch(() => null);
      if (!st || typeof st !== 'object') {
        return { available: false, state: 'unknown', signedIn: false, vmId: null, hasIdentity: false, welcomed: false };
      }
      const connState = String(st.connection?.state || 'unpaired');
      const vmId = st.connection?.vmId || null;
      const hasIdentity = Boolean(st.identity);
      const welcomed = Boolean(st.node?.welcomed);
      // Strict sign-in check: node.welcomed is only the local browserCore SDK handshake and is true
      // even when signed out. Only treat Muse as signed in when pairing produced a real vmId/identity
      // and the connection is connected (or actively connecting with a paired vmId).
      const signedIn = (connState === 'connected' || (connState === 'connecting' && Boolean(vmId)))
        && Boolean(vmId || hasIdentity);
      return { available: true, state: connState, signedIn, vmId, hasIdentity, welcomed };
    } catch {
      return { available: false, state: 'unknown', signedIn: false, vmId: null, hasIdentity: false, welcomed: false };
    }
  }
  async function triggerMuseAuthSync() {
    try { await session.fromPartition(ctx.PARTITION)?.cookies?.flushStore?.(); } catch {}
    const pwc = extPopupView?.webContents;
    if (!pwc || pwc.isDestroyed()) return false;
    try {
      return Boolean(await pwc.executeJavaScript(`(() => {
        try {
          const p = chrome?.runtime?.connect?.({ name: 'muse-ui' });
          if (p) setTimeout(() => { try { p.disconnect(); } catch {} }, 800);
          return true;
        } catch { return false; }
      })()`).catch(() => false));
    } catch { return false; }
  }
  async function isMuseDrawerSignedIn() {
    const pwc = extPopupView?.webContents;
    if (!pwc || pwc.isDestroyed()) return false;
    const extAuth = await getMuseExtensionAuthStatus();
    if (extAuth.available) {
      if (extAuth.signedIn) {
        try { ctx.markMuseConfiguredIfNeeded?.(); } catch {}
        return true;
      }
      if (extAuth.state === 'signedOut') return false;
    }
    try {
      const shellReady = await pwc.executeJavaScript(`(() => {
        const chat = document.querySelector('.panel-chat');
        if (!chat || chat.getAttribute('data-ready') !== 'true') return false;
        const r = chat.getBoundingClientRect();
        if (r.width < 120 || r.height < 120) return false;
        const welcome = document.querySelector('.welcome');
        if (welcome && getComputedStyle(welcome).display !== 'none' && welcome.getBoundingClientRect().height > 20) return false;
        return true;
      })()`).catch(() => false);
      if (!shellReady) return false;
      const frames = pwc.mainFrame?.framesInSubtree || [];
      const mf = frames.find(f => {
        try { return f && !f.isDestroyed() && MUSE_HOST_RE.test(String(f.url || '')); } catch { return false; }
      });
      if (!mf) return false;
      const frameUrl = String(mf.url || '');
      if (/\/(login|signin|sign-in|auth|oauth|sso|register|signup)(\/|\?|$)/i.test(frameUrl)) return false;
      const frameSignedIn = await mf.executeJavaScript(`(() => {
        if (document.querySelector('input[type="password"]')) return false;
        const txt = (document.body?.innerText || '').trim().slice(0, 1200);
        if (txt.length < 10) return false;
        if (/(\\b(sign in|log in|continue with google|continue with apple)\\b|立即登录|账号登录|扫码登录|登录\\s*Muse)/i.test(txt)) return false;
        const composers = [...document.querySelectorAll('textarea,[contenteditable="true"],[role="textbox"]')];
        return composers.some(el => {
          if (el.closest('form,[class*="login" i],[class*="auth" i],[class*="signin" i]')) return false;
          const r = el.getBoundingClientRect();
          return r.width > 40 && r.height > 18;
        });
      })()`).catch(() => false);
      if (frameSignedIn) {
        try { ctx.markMuseConfiguredIfNeeded?.(); } catch {}
      }
      return !!frameSignedIn;
    } catch { return false; }
  }
  async function isMuseWebWindowSignedIn() {
    if (!ctx.wins || typeof ctx.wins.values !== 'function') return false;
    for (const tab of ctx.wins.values()) {
      const wc = tab?.view?.webContents;
      if (!wc || wc.isDestroyed()) continue;
      const u = String(wc.getURL?.() || '');
      if (!MUSE_HOST_RE.test(u)) continue;
      if (/\/(login|signin|sign-in|auth|oauth|sso|register|signup)(\/|\?|$)/i.test(u)) continue;
      const ok = await wc.executeJavaScript(`(() => {
        if (document.querySelector('input[type="password"]')) return false;
        const txt = (document.body?.innerText || '').trim().slice(0, 1200);
        if (txt.length < 10) return false;
        if (/(\\b(sign in|log in|continue with google|continue with apple)\\b|立即登录|账号登录|扫码登录|登录\\s*Muse)/i.test(txt)) return false;
        const composers = [...document.querySelectorAll('textarea,[contenteditable="true"],[role="textbox"]')];
        return composers.some(el => {
          if (el.closest('form,[class*="login" i],[class*="auth" i],[class*="signin" i]')) return false;
          const r = el.getBoundingClientRect();
          return r.width > 40 && r.height > 18;
        });
      })()`).catch(() => false);
      if (ok) return true;
    }
    return false;
  }
  function getMuseDrawerWidth() {
    const b = ctx.win && !ctx.win.isDestroyed() ? ctx.win.getContentBounds() : { width: 1280 };
    const w = Math.max(480, Number(b?.width) || 1280);
    return extDrawerCompact
      ? Math.max(300, Math.min(332, Math.round(w * 0.23), w - 24))
      : Math.max(360, Math.min(410, Math.round(w * 0.30), w - 24));
  }
  function getMuseDrawerBounds() {
    const b = ctx.win && !ctx.win.isDestroyed() ? ctx.win.getContentBounds() : { width: 1280, height: 800 };
    let rect = null;
    if (extShellView && !extShellView.webContents.isDestroyed() && extPopupView && !extPopupMinimized) {
      try {
        const live = getExtShellLogicalBounds();
        if (live && live.width > 120) rect = live;
      } catch {}
    }
    if (!rect) rect = getExtDrawerBounds(b);
    return {
      x: rect.x,
      y: rect.y,
      width: rect.width,
      height: rect.height,
      rightOffset: Math.max(0, b.width - rect.x),
    };
  }
  function applyMuseUiConfig(cfg = {}) {
    if (cfg.enabled === false) {
      closeExtPopupView();
    } else if (cfg.configured && !extPopupView) {
      try { prewarmMuseDrawer(); } catch {}
    }
    extDrawerCompact = cfg.defaultSize !== 'standard';
    if (extPopupView && !extPopupMinimized && !extPopupView.webContents.isDestroyed()) {
      try { applyMuseZoom(); } catch {}
      try { positionExtDrawer(); } catch {}
    }
    if (extShellView && !extShellView.webContents.isDestroyed()) {
      const badge = formatMuseAccelBadge(cfg.shortcut || 'Alt+Shift+M');
      extShellView.webContents.executeJavaScript(`window.__setMuseShortcut?.(${JSON.stringify(badge)})`).catch(() => {});
    }
    if (extPopupView && !extPopupView.webContents.isDestroyed()) {
      try {
        const flag = cfg.hideInnerStatusBar !== false ? 'true' : 'false';
        extPopupView.webContents.executeJavaScript(`document.documentElement.classList.toggle('__panvo_hide_panel_bar', ${flag})`).catch(() => {});
        const frames = extPopupView.webContents.mainFrame?.framesInSubtree || [];
        for (const f of frames) {
          if (f && !f.isDestroyed() && MUSE_HOST_RE.test(String(f.url || ''))) {
            f.executeJavaScript(`window.__panvoSetHideStatusBar?.(${flag})`).catch(() => {});
          }
        }
      } catch {}
    }
    if (extAvatarView && !extAvatarView.webContents.isDestroyed()) updateExtAvatarImage();
    try { buildMenu(); } catch {}
  }
  Object.assign(ctx, { winsByWcId, isMobileActive, calcAiPipZoom, applyInstantFit, applyAutoFit, applySiteExtensions, createWin, closeWin, reloadWinContents, setZoom, createWindow, initFindView, closeFindView, findHTML, initPopView, closePopView, popHTML, resizePopToContent, closeExtPopupView, dismissExtPopupView, openExtPopupView, findMuseExtension, ensureCmdChannelView, teardownCmdChannelView, recreateCmdChannelView, isMuseGatewayLocked, prewarmMuseDrawer, toggleExtDrawer, openMuseDrawer, getMuseExtensionAuthStatus, triggerMuseAuthSync, isMuseDrawerSignedIn, isMuseWebWindowSignedIn, stopMuseShellLoginPoll, getMuseDrawerWidth, getMuseDrawerBounds, setMuseOrbActivity, syncMuseLanguage, applyMuseUiConfig, sendContextToMuse, raiseSystemOverlays, applyReaderMode, startEdgeGuide, buildMenu, syncViewsBackground, syncAllTabsTheme, syncDockIcon, applyNativeTheme, resolveAutoBrowseMode, syncAutoBrowseMode, fileUrlToDataUrl, ensureSwitcherView, ensureDockTipView, estimateDockTipWidth, ensureToastView, estimateToastWidth, stopSwitcherModWatch });
}

module.exports = { initWindows, CONNECT_TIMEOUT_MS, describeLoadError, buildErrorPageHtml, createMuseUnreadTracker, diffMuseAppendedMessages };

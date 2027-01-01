'use strict';
const path = require('path');
const fs = require('fs');
const { nativeImage, nativeTheme } = require('electron');

const SRC_DIR = path.join(__dirname, '..');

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

module.exports = {
  normalizeHexColor,
  themeColorPrefKey,
  describeLoadError,
  buildErrorPageHtml,
  classifyWindowOpen,
  resolveWinWindowIcon,
};

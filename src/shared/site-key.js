'use strict';
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    Object.assign(root, factory());
  }
}(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  const CC_TLDS = new Set([
    'com.cn', 'net.cn', 'org.cn', 'gov.cn', 'edu.cn',
    'co.uk', 'co.jp', 'com.tw', 'com.hk', 'com.au', 'co.kr', 'com.sg',
  ]);
  const NON_PRODUCT_SUBPREFIXES = new Set([
    'www', 'm', 'mobile', 'wap', 'accounts', 'account', 'login', 'auth',
    'passport', 'sso', 'id', 'myaccount', 'support', 'help', 'about',
    'static', 'cdn', 'img', 'assets', 'api', 'apis',
  ]);

  function normHostOf(rawUrl) {
    try {
      return new URL(String(rawUrl || '')).hostname.toLowerCase().replace(/^www\./, '');
    } catch {
      return '';
    }
  }

  function rootDomainOf(rawUrl) {
    try {
      const h = normHostOf(rawUrl);
      if (!h) return '';
      if (/^(\d{1,3}\.){3}\d{1,3}$/.test(h) || h === 'localhost') return h;
      const p = h.split('.');
      if (p.length >= 3 && CC_TLDS.has(p.slice(-2).join('.'))) return p.slice(-3).join('.');
      return p.length >= 2 ? p.slice(-2).join('.') : h;
    } catch {
      return '';
    }
  }

  function resolveSiteKey(rawUrl, opts = {}) {
    const h = normHostOf(rawUrl);
    if (!h) return '';
    const rootDomain = rootDomainOf(rawUrl);
    if (!rootDomain || h === rootDomain) return rootDomain || h;
    if (typeof opts.hasBookmarkHost === 'function' && opts.hasBookmarkHost(h)) return h;
    if (opts.knownSubdomainApps && opts.knownSubdomainApps.has(h)) return h;
    if (opts.multiProductRoots && opts.multiProductRoots.has(rootDomain)) {
      const sub = h.slice(0, h.length - rootDomain.length - 1);
      const firstLabel = sub.split('.')[0];
      if (sub && !NON_PRODUCT_SUBPREFIXES.has(sub) && !NON_PRODUCT_SUBPREFIXES.has(firstLabel)) return h;
    }
    return rootDomain;
  }

  return {
    CC_TLDS,
    NON_PRODUCT_SUBPREFIXES,
    normHostOf,
    rootDomainOf,
    resolveSiteKey,
  };
}));

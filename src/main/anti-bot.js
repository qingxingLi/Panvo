'use strict';

const ANTI_BOT_CDP_BLOCKED_ERR =
  'ANTI_BOT_CDP_BLOCKED: 当前页面为反自动化验证或高风险登录页，已暂停 CDP 附加，请通过 /page/takeover 或人工接管操作';

const CHALLENGE_DOMAINS = [
  'challenges.cloudflare.com',
  'turnstile.cloudflare.com',
  'hcaptcha.com',
  'recaptcha.net',
  'arkoselabs.com',
  'funcaptcha.com',
  'datadome.co',
  'captcha-delivery.com',
  'awswaf.com',
  'perimeterx.net',
  'px-cdn.net',
  'px-cloud.net',
  'geetest.com',
  'turing.captcha.qcloud.com',
  't.captcha.qq.com',
];

const HIGH_RISK_LOGIN_HOSTS = new Set([
  'accounts.google.com',
  'accounts.youtube.com',
  'appleid.apple.com',
  'idmsa.apple.com',
  'login.microsoftonline.com',
  'login.live.com',
  'auth.openai.com',
  'auth0.openai.com',
]);

const CROSS_SITE_AUTH_OR_PAY_HOSTS = new Set([
  'accounts.google.com',
  'appleid.apple.com',
  'login.microsoftonline.com',
  'login.live.com',
  'account.live.com',
  'signup.live.com',
  'open.weixin.qq.com',
  'graph.qq.com',
  'passport.weibo.com',
  'api.weibo.com',
  'qr.alipay.com',
  'excashier.alipay.com',
  'pay.weixin.qq.com',
  'wx.tenpay.com',
  'checkout.stripe.com',
  'www.paypal.com',
  'auth.meta.com',
  'accountscenter.meta.com',
  'accountscenter.facebook.com',
  'accountscenter.instagram.com',
]);

function parseUrl(rawUrl) {
  if (!rawUrl) return null;
  try {
    return new URL(String(rawUrl));
  } catch {
    return null;
  }
}

function hostMatches(host, domain) {
  return host === domain || host.endsWith('.' + domain);
}

function isAntiBotChallengeUrl(rawUrl) {
  const u = parseUrl(rawUrl);
  if (!u) return false;
  const h = u.hostname.toLowerCase();
  const p = u.pathname.toLowerCase();
  if (CHALLENGE_DOMAINS.some((d) => hostMatches(h, d))) return true;
  if ((h === 'google.com' || h === 'www.google.com') && p.startsWith('/recaptcha')) return true;
  if (p.includes('/cdn-cgi/challenge-platform')) return true;
  return false;
}

function isHighRiskLoginUrl(rawUrl) {
  const u = parseUrl(rawUrl);
  if (!u) return false;
  const h = u.hostname.toLowerCase();
  const p = u.pathname.toLowerCase();
  if (HIGH_RISK_LOGIN_HOSTS.has(h)) return true;
  if (h === 'github.com' && (p === '/login' || p.startsWith('/login/') || p === '/sessions' || p.startsWith('/sessions/'))) {
    return true;
  }
  if ((h === 'reddit.com' || h === 'www.reddit.com') && (p === '/login' || p.startsWith('/login/') || p === '/register' || p.startsWith('/register/'))) {
    return true;
  }
  if ((h === 'x.com' || h === 'twitter.com') && p.startsWith('/i/flow/login')) {
    return true;
  }
  if (h === 'claude.ai' && (p === '/login' || p.startsWith('/login/'))) {
    return true;
  }
  return false;
}

function shouldDetachDebuggerForUrl(rawUrl) {
  return isAntiBotChallengeUrl(rawUrl) || isHighRiskLoginUrl(rawUrl);
}

function isAuthUrl(rawUrl) {
  const u = parseUrl(rawUrl);
  if (!u) return false;
  const h = u.hostname.toLowerCase();
  const p = u.pathname.toLowerCase();
  if (
    /^(accounts\.google\.com|accounts\.youtube\.com|appleid\.apple\.com|idmsa\.apple\.com|login\.microsoftonline\.com|login\.live\.com|login\.microsoft\.com|account\.live\.com|open\.weixin\.qq\.com|graph\.qq\.com|auth\.openai\.com|auth0\.openai\.com|identity\.x\.com|api\.x\.com|api\.twitter\.com|account\.aliyun\.com|signin\.aliyun\.com|open\.feishu\.cn|open\.dingtalk\.com|login\.dingtalk\.com|challenges\.cloudflare\.com|turnstile\.cloudflare\.com|oauth\.|sso\.|passport\.|auth\.)/.test(h)
  ) {
    return true;
  }
  if (
    h.endsWith('.auth0.com') ||
    h.endsWith('.okta.com') ||
    h.endsWith('.clerk.accounts.dev') ||
    h.endsWith('.challenges.cloudflare.com')
  ) {
    return true;
  }
  if (
    (h === 'github.com' && p.startsWith('/login/oauth')) ||
    (h === 'api.weibo.com' && p.startsWith('/oauth2')) ||
    (h === 'discord.com' && p.startsWith('/oauth2')) ||
    (h === 'slack.com' && p.startsWith('/oauth'))
  ) {
    return true;
  }
  if (/\/(?:fd\/auth|secure\/passport|oauth2?|authorize|gsi\/select|signin\/oauth|auth\/callback|sso\/callback|login\/callback)(?:\/|$|\.)/i.test(p)) {
    return true;
  }
  return false;
}

function isCrossSiteAuthOrPay(rawUrl) {
  const u = parseUrl(rawUrl);
  if (!u) return false;
  const h = u.hostname.toLowerCase();
  const p = u.pathname.toLowerCase();
  if (CROSS_SITE_AUTH_OR_PAY_HOSTS.has(h)) return true;
  if (/^(?:accounts?|login|auth|passport|sso|oauth\d*|signup)\./i.test(h)) return true;
  if (/(?:^|\/)(?:oauth2?|authorize|sso|saml|cas|gsi\/select|signin\/oauth|auth\/callback|dialog\/oauth|accounts?\/login|auth\/platform|login\/device-based)(?:\/|$)/i.test(p)) {
    return true;
  }
  return isAuthUrl(rawUrl);
}

module.exports = {
  ANTI_BOT_CDP_BLOCKED_ERR,
  isAntiBotChallengeUrl,
  isHighRiskLoginUrl,
  shouldDetachDebuggerForUrl,
  isAuthUrl,
  isCrossSiteAuthOrPay,
};

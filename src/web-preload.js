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

if (!SKIP_CHALLENGE_PATCH) {
  try {
    contextBridge.exposeInMainWorld('__panvoTr', {
      batch: (texts, tl) => ipcRenderer.invoke('panvo:translate-batch', { texts, tl }),
    });
  } catch {}
}

// 跨平台对齐 JS 层 navigator.userAgentData 品牌与版本，与 HTTP Sec-CH-UA 请求头保持一致；
// 反自动化验证框架内跳过任何原生 API 改写，避免触发验证失败。
if (!SKIP_CHALLENGE_PATCH) {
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
        const proto = Object.getPrototypeOf(uad) || uad;
        Object.defineProperty(uad, 'brands', {
          get: () => patchedBrands.map((b) => ({ ...b })),
          configurable: true,
        });
        const origGetHigh = typeof uad.getHighEntropyValues === 'function'
          ? uad.getHighEntropyValues.bind(uad)
          : (typeof proto.getHighEntropyValues === 'function' ? proto.getHighEntropyValues.bind(uad) : null);
        if (origGetHigh) {
          Object.defineProperty(uad, 'getHighEntropyValues', {
            value: function(hints) {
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
        Object.defineProperty(uad, '__panvoUadPatched', { value: true, configurable: false });
      } catch {}
    })()`).catch(() => {});
  } catch {}
}

// 在网页任何脚本执行前（document_start）运行：
// macOS 上 Electron 无法为任意第三方网站弹出系统的 Passkey/Touch ID 安全窗口（Apple AuthenticationServices
// 要求逐域名配置 associated-domains 权限）。在 macOS 上隐藏 PublicKeyCredential 并拦截 publicKey 调用，
// 让微软/Google/GitHub 等站点直接走密码、邮箱验证码或 Authenticator 登录，避免无限卡在「正在打开安全窗口」。
// 跳过 Cloudflare Turnstile / hCaptcha / reCAPTCHA 等反自动化验证框架，避免原生 API 改写触发验证失败。
if (!SKIP_CHALLENGE_PATCH && process.platform === 'darwin') {
  try {
    webFrame.executeJavaScript(`(() => {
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
        if (navigator.credentials && !navigator.credentials.__panvoPasskeyGuard) {
          navigator.credentials.__panvoPasskeyGuard = true;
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

const { webFrame, contextBridge, ipcRenderer } = require('electron');

try {
  contextBridge.exposeInMainWorld('__panvoTr', {
    batch: (texts, tl) => ipcRenderer.invoke('panvo:translate-batch', { texts, tl }),
  });
} catch {}

// 在网页任何脚本执行前（document_start）运行：
// macOS 上 Electron 无法为任意第三方网站弹出系统的 Passkey/Touch ID 安全窗口（Apple AuthenticationServices
// 要求逐域名配置 associated-domains 权限）。在 macOS 上隐藏 PublicKeyCredential 并拦截 publicKey 调用，
// 让微软/Google/GitHub 等站点直接走密码、邮箱验证码或 Authenticator 登录，避免无限卡在「正在打开安全窗口」。
if (process.platform === 'darwin') {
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

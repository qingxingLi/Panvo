'use strict';
const { app, dialog } = require('electron');
const path = require('path');
const SRC_DIR = path.join(__dirname, '..');

function isPrivateLanHost(hostname) {
  const h = String(hostname || '').toLowerCase().replace(/^\[|\]$/g, '');
  if (!h) return false;
  if (h === 'localhost' || h === '::1' || h.endsWith('.local') || h.endsWith('.lan') || h.endsWith('.home') || h.endsWith('.internal')) return true;
  if (/^(127\.|10\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.)/.test(h)) return true;
  return false;
}

function initCertTrust(ctx) {
  const lanCertPromptPending = new Map();
  function isLanCertTrusted(host, cert) {
    const fp = cert?.fingerprint;
    if (!host || !fp) return false;
    const map = ctx.store?.trustedLanCerts;
    return !!(map && map[`${String(host).toLowerCase()}|${fp}`]);
  }
  function installLanCertTrust(ses) {
    if (!ses || ses._lanCertTrusted) return;
    ses._lanCertTrusted = true;
    ses.setCertificateVerifyProc((req, cb) => {
      if (isPrivateLanHost(req.hostname) && isLanCertTrusted(req.hostname, req.certificate)) return cb(0);
      cb(-3);
    });
  }
  app.on('certificate-error', (event, webContents, url, error, certificate, callback) => {
    try {
      const u = new URL(url);
      const host = String(u.hostname || '').toLowerCase();
      const fp = certificate?.fingerprint || '';
      if (isPrivateLanHost(host) && fp) {
        if (isLanCertTrusted(host, certificate)) {
          event.preventDefault();
          callback(true);
          return;
        }
        event.preventDefault();
        const key = `${host}|${fp}`;
        if (lanCertPromptPending.has(key)) {
          lanCertPromptPending.get(key).then(ok => callback(ok));
          return;
        }
        const p = (ctx.win && !ctx.win.isDestroyed()
          ? dialog.showMessageBox(ctx.win, {
              type: 'warning',
              buttons: ['取消', '信任此证书'],
              defaultId: 0,
              cancelId: 0,
              title: '局域网证书验证提示',
              message: `网站 ${host} 使用了未受信任的自签名证书 (${error})`,
              detail: `证书指纹：${fp}\n仅在确认该设备属于您的可信局域网环境时选择继续。`,
            })
          : Promise.resolve({ response: 0 })
        ).then(r => {
          const ok = r.response === 1;
          if (ok) {
            ctx.store.trustedLanCerts = ctx.store.trustedLanCerts || {};
            ctx.store.trustedLanCerts[key] = { host, fp, at: Date.now() };
            ctx.saveStoreSoon();
          }
          lanCertPromptPending.delete(key);
          return ok;
        }).catch(() => { lanCertPromptPending.delete(key); return false; });
        lanCertPromptPending.set(key, p);
        p.then(ok => callback(ok));
        return;
      }
    } catch {}
    callback(false);
  });
  Object.assign(ctx, { isPrivateLanHost, isLanCertTrusted, installLanCertTrust });
}

module.exports = { initCertTrust, isPrivateLanHost };

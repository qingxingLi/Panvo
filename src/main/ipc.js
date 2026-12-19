'use strict';
const { app, net } = require('electron');
const { registerIconsIpc } = require('./ipc-icons');
const { registerWidgetsIpc } = require('./ipc-widgets');
const { registerSettingsIpc } = require('./ipc-settings');
const { registerWindowsIpc } = require('./ipc-windows');
const { registerExtensionsIpc } = require('./ipc-extensions');
const { registerSystemIpc } = require('./ipc-system');

const ICON_UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36';

async function fetchBuf(url, timeout = 5500) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeout);
  try {
    const fetcher = (app.isReady() && net && typeof net.fetch === 'function') ? net.fetch.bind(net) : fetch;
    const r = await fetcher(url, { signal: ctrl.signal, redirect: 'follow', headers: { 'user-agent': ICON_UA } });
    if (!r.ok) return null;
    const buf = Buffer.from(await r.arrayBuffer());
    return buf.length >= 60 && buf.length <= 3 * 1024 * 1024 ? buf : null;
  } catch { return null; } finally { clearTimeout(t); }
}

function initIpc(ctx) {
  const helpers = { fetchBuf };
  registerIconsIpc(ctx, helpers);
  registerWidgetsIpc(ctx, helpers);
  registerSettingsIpc(ctx, helpers);
  registerWindowsIpc(ctx);
  registerExtensionsIpc(ctx);
  registerSystemIpc(ctx);
}

module.exports = { initIpc };

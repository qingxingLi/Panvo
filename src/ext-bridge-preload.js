'use strict';
// Sandboxed preload bridge exposed ONLY inside chrome-extension:// pages.
// Lets extension shims route chrome.debugger calls through Panvo's MCP permission & audit layer.
const { contextBridge, ipcRenderer } = require('electron');

if (typeof location !== 'undefined' && location.protocol === 'chrome-extension:') {
  contextBridge.exposeInMainWorld('__panvoExtCdp', {
    attach: (target, protocolVersion) => ipcRenderer.invoke('ext:cdp-attach', target, protocolVersion),
    detach: (target) => ipcRenderer.invoke('ext:cdp-detach', target),
    getTargets: () => ipcRenderer.invoke('ext:cdp-get-targets'),
    sendCommand: (target, method, commandParams) => ipcRenderer.invoke('ext:cdp-send-command', target, method, commandParams),
    onEvent: (fn) => {
      if (typeof fn !== 'function') return;
      ipcRenderer.on('ext:cdp-event', (_e, data) => fn(data));
    },
    onDetach: (fn) => {
      if (typeof fn !== 'function') return;
      ipcRenderer.on('ext:cdp-detach', (_e, data) => fn(data));
    },
  });
}

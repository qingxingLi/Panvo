'use strict';

const Module = require('node:module');

let patched = false;
function installElectronMock() {
  if (patched) return;
  patched = true;
  const origLoad = Module._load;
  Module._load = function patchedLoad(request, parent, isMain) {
    if (request === 'electron') {
      return {
        app: { getVersion: () => '1.0.0' },
        session: { fromPartition: () => ({ clearStorageData: async () => {}, clearCache: async () => {} }) },
        Notification: { isSupported: () => false },
        nativeImage: { createFromBuffer: () => ({ getSize: () => ({ width: 800, height: 600 }) }) },
      };
    }
    return origLoad.apply(this, arguments);
  };
}

module.exports = { installElectronMock, Module };

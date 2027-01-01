'use strict';
const { app, ipcMain, shell, session } = require('electron');
const path = require('path');
const fs = require('fs');

const SRC_DIR = path.join(__dirname, '..');

function initDownloads(ctx) {
  const activeDownloads = new Map(); // id -> Electron.DownloadItem
  const activeDownloadWcCounts = new Map(); // wcId -> active count
  function bumpWcDownload(wcId, delta) {
    if (!Number.isInteger(wcId) || wcId <= 0) return;
    const next = (activeDownloadWcCounts.get(wcId) || 0) + delta;
    if (next <= 0) activeDownloadWcCounts.delete(wcId);
    else activeDownloadWcCounts.set(wcId, next);
  }
  ctx.hasActiveDownloadForWc = (wcId) => (activeDownloadWcCounts.get(wcId) || 0) > 0;
  function pushDownloads() {
    if (ctx.win && !ctx.win.isDestroyed()) ctx.win.webContents.send('downloads', ctx.store.downloads);
  }

  function attachDownloadHandler(ses) {
    ses.on('will-download', (e, item, wc) => {
      const aiWin = [...ctx.wins.values()].find(w => w.aiManaged && w.view?.webContents === wc);
      if (aiWin && ctx.mcpManager && typeof ctx.mcpManager.handleAiDownload === 'function') {
        ctx.mcpManager.handleAiDownload(aiWin, item);
      } else {
        const customDir = ctx.store.settings.downloadDir;
        if (!ctx.store.settings.downloadAsk && customDir && fs.existsSync(customDir)) {
          const base = item.getFilename() || 'download';
          const ext = path.extname(base), stem = path.basename(base, ext);
          let target = path.join(customDir, base), n = 1;
          while (fs.existsSync(target) && n < 999) { target = path.join(customDir, `${stem} (${n++})${ext}`); }
          item.setSavePath(target);
        }
      }
      const srcWcId = wc && !wc.isDestroyed?.() ? wc.id : 0;
      bumpWcDownload(srcWcId, 1);
      item.once('done', () => bumpWcDownload(srcWcId, -1));
      const isIncog = !ses.isPersistent() || [...ctx.wins.values()].some(w => w.incognito && w.view?.webContents === wc);
      if (isIncog) return;
      const id = Date.now() + '-' + Math.random().toString(36).slice(2, 6);
      const rec = {
        id,
        name: item.getFilename() || '未命名文件',
        url: item.getURL(),
        state: 'progressing',
        paused: false,
        canResume: false,
        received: 0,
        total: item.getTotalBytes(),
        speed: 0,
        path: item.getSavePath() || '',
        time: Date.now(),
      };
      activeDownloads.set(id, item);
      ctx.store.downloads.unshift(rec);
      ctx.saveStore();
      pushDownloads();
      let lastBytes = 0, lastTs = Date.now(), lastPush = 0;
      item.on('updated', (ev, state) => {
        const now = Date.now();
        const recv = item.getReceivedBytes();
        const dt = (now - lastTs) / 1000;
        const isPaused = item.isPaused();
        const prevState = rec.state;
        const prevPaused = rec.paused;
        rec.received = recv;
        rec.total = item.getTotalBytes() || rec.total;
        rec.paused = isPaused;
        rec.canResume = item.canResume();
        rec.path = item.getSavePath() || rec.path;
        rec.state = isPaused ? 'paused' : (state === 'interrupted' ? 'interrupted' : 'progressing');
        if (isPaused || state === 'interrupted') {
          rec.speed = 0;
          lastBytes = recv;
          lastTs = now;
        } else if (dt >= 0.35) {
          const inst = Math.max(0, (recv - lastBytes) / dt);
          rec.speed = rec.speed > 0 ? Math.round(rec.speed * 0.6 + inst * 0.4) : Math.round(inst);
          lastBytes = recv;
          lastTs = now;
        }
        if (rec.state !== prevState || rec.paused !== prevPaused || now - lastPush >= 220) {
          lastPush = now;
          pushDownloads();
        }
      });
      item.once('done', (ev, state) => {
        activeDownloads.delete(id);
        rec.state = state;
        rec.paused = false;
        rec.canResume = false;
        rec.speed = 0;
        rec.path = item.getSavePath() || rec.path;
        rec.received = item.getReceivedBytes();
        rec.total = item.getTotalBytes() || rec.total;
        ctx.saveStore();
        pushDownloads();
      });
    });
  }

  function isAllowedLocalOpenPath(filePath) {
    if (typeof filePath !== 'string' || !path.isAbsolute(filePath) || !fs.existsSync(filePath)) return false;
    try {
      const resolved = fs.realpathSync(path.resolve(filePath));
      if ((ctx.store.downloads || []).some(d => d?.path && path.resolve(d.path) === path.resolve(filePath))) return true;
      const allowedRoots = ['downloads', 'desktop', 'documents', 'userData'].map(k => {
        try { return fs.realpathSync(app.getPath(k)); } catch { return ''; }
      }).filter(Boolean);
      return allowedRoots.some(root => resolved === root || resolved.startsWith(root + path.sep));
    } catch { return false; }
  }
  ipcMain.on('show-file', (e, p) => { try { ctx.assertMainSender(e); } catch { return; } if (isAllowedLocalOpenPath(p)) shell.showItemInFolder(p); });
  ipcMain.handle('download:pause', (e, id) => {
    ctx.assertMainSender(e);
    const item = activeDownloads.get(String(id));
    const rec = (ctx.store.downloads || []).find(d => String(d.id) === String(id));
    if (item && !item.isPaused()) {
      try { item.pause(); } catch {}
      if (rec) { rec.paused = true; rec.canResume = item.canResume(); rec.state = 'paused'; rec.speed = 0; }
      pushDownloads();
      return { ok: true };
    }
    return { ok: false };
  });
  ipcMain.handle('download:resume', (e, id) => {
    ctx.assertMainSender(e);
    const key = String(id);
    const item = activeDownloads.get(key);
    const rec = (ctx.store.downloads || []).find(d => String(d.id) === key);
    if (item) {
      try {
        if (item.canResume()) {
          item.resume();
          if (rec) { rec.paused = false; rec.state = 'progressing'; }
          pushDownloads();
          return { ok: true, mode: 'resumed' };
        }
      } catch {}
    }
    if (rec && rec.url && /^https?:\/\//i.test(rec.url)) {
      try {
        const ses = session.fromPartition(ctx.PARTITION);
        ses.downloadURL(rec.url);
        return { ok: true, mode: 'restarted' };
      } catch (err) {
        return { ok: false, error: err?.message || String(err) };
      }
    }
    return { ok: false };
  });
  ipcMain.handle('download:cancel', (e, id) => {
    ctx.assertMainSender(e);
    const key = String(id);
    const item = activeDownloads.get(key);
    const rec = (ctx.store.downloads || []).find(d => String(d.id) === key);
    if (item) {
      try { item.cancel(); } catch {}
      activeDownloads.delete(key);
    }
    if (rec) {
      rec.state = 'cancelled';
      rec.paused = false;
      rec.canResume = false;
      rec.speed = 0;
      ctx.saveStore();
      pushDownloads();
    }
    return { ok: true };
  });
  const fileIconCache = new Map(); // resolvedPath -> dataUrl
  ipcMain.handle('download:file-icon', async (e, filePath) => {
    ctx.assertMainSender(e);
    if (typeof filePath !== 'string' || !path.isAbsolute(filePath)) return '';
    let key = '';
    try {
      key = path.resolve(filePath);
      if (!isAllowedLocalOpenPath(key)) return '';
    } catch { return ''; }
    if (fileIconCache.has(key)) return fileIconCache.get(key);
    try {
      const img = await app.getFileIcon(key, { size: 'normal' });
      const dataUrl = img && !img.isEmpty() ? img.toDataURL() : '';
      if (fileIconCache.size >= 200) {
        const firstKey = fileIconCache.keys().next().value;
        if (firstKey !== undefined) fileIconCache.delete(firstKey);
      }
      fileIconCache.set(key, dataUrl);
      return dataUrl;
    } catch {
      return '';
    }
  });
  ipcMain.handle('download:open', async (e, filePath) => {
    ctx.assertMainSender(e);
    if (!isAllowedLocalOpenPath(filePath)) return { ok: false, error: '文件不存在、已被移动或不在允许的目录中' };
    const err = await shell.openPath(filePath);
    return err ? { ok: false, error: err } : { ok: true };
  });
  ipcMain.handle('download:remove', async (e, id, deleteFile = false) => {
    ctx.assertMainSender(e);
    const key = String(id);
    const item = activeDownloads.get(key);
    if (item) {
      try { item.cancel(); } catch {}
      activeDownloads.delete(key);
    }
    const rec = (ctx.store.downloads || []).find(d => String(d.id) === key);
    let fileDeleted = false;
    if (deleteFile && rec?.path && fs.existsSync(rec.path)) {
      try {
        await shell.trashItem(rec.path);
        fileDeleted = true;
      } catch (err) {
        return { ok: false, error: '移至废纸篓失败：' + (err?.message || String(err)) };
      }
    }
    ctx.store.downloads = (ctx.store.downloads || []).filter(d => String(d.id) !== key);
    ctx.saveStore();
    pushDownloads();
    return { ok: true, fileDeleted };
  });
  ipcMain.handle('download:clear', () => {
    ctx.store.downloads = (ctx.store.downloads || []).filter(d => activeDownloads.has(String(d.id)));
    ctx.saveStore();
    pushDownloads();
    return { ok: true };
  });
  Object.assign(ctx, { activeDownloads, pushDownloads, attachDownloadHandler, isAllowedLocalOpenPath });
}

module.exports = { initDownloads };

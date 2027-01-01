'use strict';
const { app, Tray, Menu, dialog, nativeImage } = require('electron');
const path = require('path');
const fs = require('fs');

const SRC_DIR = path.join(__dirname, '..');
const VALID_WIN_CLOSE_ACTIONS = new Set(['ask', 'tray', 'quit']);

function normalizeWinCloseAction(val) {
  const s = String(val || '').trim().toLowerCase();
  return VALID_WIN_CLOSE_ACTIONS.has(s) ? s : 'ask';
}

function getWinTrayCopy(lang) {
  const code = String(lang || 'zh-CN').toLowerCase();
  if (code === 'zh-tw' || code === 'zh-hk' || code.includes('hant')) {
    return {
      tooltip: 'Panvo',
      dialogTitle: '關閉 Panvo',
      dialogMessage: '要最小化到系統托盤在背景執行，還是直接退出 Panvo？',
      dialogDetail: '最小化到背景後，可點選右下角托盤圖示恢復視窗，或右鍵選擇退出與修改關閉行為。',
      btnTray: '最小化到背景',
      btnQuit: '直接退出 Panvo',
      btnCancel: '取消',
      rememberLabel: '記住我的選擇（可在「設定 → 通用」或托盤右鍵選單中修改）',
      balloonTitle: 'Panvo 已最小化到系統托盤',
      balloonContent: '按一下或按兩下托盤圖示即可恢復主視窗，右鍵可退出或變更關閉行為。',
      menuShow: '顯示 Panvo 主視窗',
      menuMuse: '開啟 Muse 助理',
      menuSettings: '設定…',
      menuCloseAction: '關閉主視窗時',
      menuCloseAsk: '每次詢問',
      menuCloseTray: '最小化到背景托盤',
      menuCloseQuit: '直接退出 Panvo',
      menuCheckUpdate: '檢查更新',
      menuQuit: '退出 Panvo',
    };
  }
  if (code.startsWith('en')) {
    return {
      tooltip: 'Panvo',
      dialogTitle: 'Close Panvo',
      dialogMessage: 'Minimize Panvo to the system tray in the background, or quit completely?',
      dialogDetail: 'While running in the background, click the tray icon to restore Panvo or right-click to quit or change this behavior.',
      btnTray: 'Minimize to Tray',
      btnQuit: 'Quit Panvo',
      btnCancel: 'Cancel',
      rememberLabel: 'Remember my choice (changeable in Settings → General or the tray menu)',
      balloonTitle: 'Panvo is running in the system tray',
      balloonContent: 'Click the tray icon to restore Panvo, or right-click it to quit or change close behavior.',
      menuShow: 'Show Panvo',
      menuMuse: 'Open Muse Assistant',
      menuSettings: 'Settings…',
      menuCloseAction: 'When Closing Window',
      menuCloseAsk: 'Ask Every Time',
      menuCloseTray: 'Minimize to System Tray',
      menuCloseQuit: 'Quit Panvo',
      menuCheckUpdate: 'Check for Updates',
      menuQuit: 'Quit Panvo',
    };
  }
  return {
    tooltip: 'Panvo',
    dialogTitle: '关闭 Panvo',
    dialogMessage: '要最小化到系统托盘在后台运行，还是直接退出 Panvo？',
    dialogDetail: '最小化到后台后，点击右下角托盘图标可随时恢复主窗口，右键可退出软件或修改关闭行为。',
    btnTray: '最小化到后台',
    btnQuit: '直接退出 Panvo',
    btnCancel: '取消',
    rememberLabel: '记住我的选择（可在「设置 → 通用」或托盘右键菜单中修改）',
    balloonTitle: 'Panvo 已最小化到系统托盘',
    balloonContent: '点击或双击托盘图标可恢复主窗口，右键可退出软件或修改关闭行为。',
    menuShow: '显示 Panvo 主窗口',
    menuMuse: '打开 Muse 助理',
    menuSettings: '设置…',
    menuCloseAction: '关闭主窗口时',
    menuCloseAsk: '每次询问',
    menuCloseTray: '最小化到后台托盘',
    menuCloseQuit: '直接退出 Panvo',
    menuCheckUpdate: '检查更新',
    menuQuit: '退出 Panvo',
  };
}

function resolveWinTrayIcon(electronNativeImage = nativeImage) {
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
      if (sz && (sz.width > 64 || sz.height > 64) && typeof img.resize === 'function') {
        img = img.resize({ width: 64, height: 64, quality: 'best' });
      }
      return img;
    } catch {}
  }
  const icoPath = path.join(SRC_DIR, '..', 'build', 'icon.ico');
  try {
    if (fs.existsSync(icoPath)) {
      const img = electronNativeImage.createFromPath(icoPath);
      if (img && (!img.isEmpty || !img.isEmpty())) return img;
    }
  } catch {}
  try {
    return electronNativeImage.createEmpty();
  } catch {
    return null;
  }
}

function initWinTray(ctx, deps = {}) {
  const platform = deps.platform || process.platform;
  const electronApp = deps.app || app;
  const TrayCtor = deps.Tray || Tray;
  const electronMenu = deps.Menu || Menu;
  const electronDialog = deps.dialog || dialog;
  const electronNativeImage = deps.nativeImage || nativeImage;

  let winTray = null;
  let winClosePromptOpen = false;
  let shownTrayBalloon = false;

  function getCopy() {
    return getWinTrayCopy(ctx.store?.settings?.language || 'zh-CN');
  }

  function getCloseAction() {
    return normalizeWinCloseAction(ctx.store?.settings?.winCloseAction);
  }

  function setWinCloseAction(nextAction) {
    const normalized = normalizeWinCloseAction(nextAction);
    if (ctx.store) {
      ctx.store.settings = ctx.store.settings || {};
      ctx.store.settings.winCloseAction = normalized;
      try { ctx.saveStore?.(); } catch {}
    }
    rebuildWinTrayMenu();
    try { ctx.sendMain?.('menu-action', 'win-close-action-sync'); } catch {}
    return normalized;
  }

  function showMainFromTray() {
    if (!ctx.win || ctx.win.isDestroyed?.()) {
      try { ctx.createWindow?.(); } catch {}
    }
    if (!ctx.win || ctx.win.isDestroyed?.()) return false;
    try { ctx.win.webContents?.setBackgroundThrottling?.(false); } catch {}
    try {
      if (platform === 'win32' && typeof ctx.win.setSkipTaskbar === 'function') {
        ctx.win.setSkipTaskbar(false);
      }
    } catch {}
    try {
      if (ctx.win.isMinimized?.()) ctx.win.restore();
    } catch {}
    try { ctx.exitIdleStandby?.(); } catch {}
    try { ctx.win.show(); } catch {}
    try { ctx.win.focus(); } catch {}
    return true;
  }

  function quitAppFromTray() {
    ctx.isQuitting = true;
    try { destroyWinTray(); } catch {}
    try { electronApp.quit(); } catch {}
  }

  function buildWinTrayMenuTemplate() {
    const t = getCopy();
    const curAction = getCloseAction();
    const hasMuse = !!(ctx.findMuseExtension?.() && ctx.getMuseConfig?.()?.enabled !== false);
    const template = [
      {
        label: t.menuShow,
        click: () => showMainFromTray(),
      },
    ];
    if (hasMuse) {
      template.push({
        label: t.menuMuse,
        click: () => {
          showMainFromTray();
          try { ctx.toggleExtDrawer?.({ forceOpen: true }); } catch {}
        },
      });
    }
    template.push(
      {
        label: t.menuSettings,
        click: () => {
          showMainFromTray();
          try { ctx.sendMain?.('menu-action', 'settings'); } catch {}
        },
      },
      { type: 'separator' },
      {
        label: t.menuCloseAction,
        submenu: [
          {
            label: t.menuCloseAsk,
            type: 'radio',
            checked: curAction === 'ask',
            click: () => setWinCloseAction('ask'),
          },
          {
            label: t.menuCloseTray,
            type: 'radio',
            checked: curAction === 'tray',
            click: () => setWinCloseAction('tray'),
          },
          {
            label: t.menuCloseQuit,
            type: 'radio',
            checked: curAction === 'quit',
            click: () => setWinCloseAction('quit'),
          },
        ],
      },
      { type: 'separator' },
      {
        label: t.menuCheckUpdate,
        click: () => {
          showMainFromTray();
          try { ctx.sendMain?.('menu-action', 'about'); } catch {}
          try { ctx.appUpdater?.checkForUpdates?.({ manual: true }); } catch {}
        },
      },
      {
        label: t.menuQuit,
        click: () => quitAppFromTray(),
      },
    );
    return template;
  }

  function rebuildWinTrayMenu() {
    if (platform !== 'win32' || !winTray || winTray.isDestroyed?.()) return false;
    try {
      const menu = electronMenu.buildFromTemplate(buildWinTrayMenuTemplate());
      winTray.setContextMenu(menu);
      winTray.setToolTip?.(getCopy().tooltip);
      return true;
    } catch {
      return false;
    }
  }

  function ensureWinTray() {
    if (platform !== 'win32') return null;
    if (winTray && !winTray.isDestroyed?.()) {
      rebuildWinTrayMenu();
      return winTray;
    }
    try {
      const icon = resolveWinTrayIcon(electronNativeImage);
      winTray = new TrayCtor(icon);
      winTray.setToolTip?.(getCopy().tooltip);
      winTray.on?.('click', () => showMainFromTray());
      winTray.on?.('double-click', () => showMainFromTray());
      rebuildWinTrayMenu();
      return winTray;
    } catch (err) {
      console.warn('[win-tray] failed to create system tray:', err?.message || err);
      winTray = null;
      return null;
    }
  }

  function hideMainToTray(opts = {}) {
    if (platform !== 'win32') return false;
    ensureWinTray();
    if (!ctx.win || ctx.win.isDestroyed?.()) return false;
    try {
      if (typeof ctx.win.setSkipTaskbar === 'function') {
        ctx.win.setSkipTaskbar(true);
      }
    } catch {}
    try { ctx.win.hide(); } catch {}
    try { ctx.win.webContents?.setBackgroundThrottling?.(true); } catch {}
    try { ctx.enterIdleStandby?.(); } catch {}
    const shouldBalloon = opts.showBalloon !== false && !shownTrayBalloon;
    if (shouldBalloon && winTray && !winTray.isDestroyed?.() && typeof winTray.displayBalloon === 'function') {
      shownTrayBalloon = true;
      const t = getCopy();
      try {
        winTray.displayBalloon({
          title: t.balloonTitle,
          content: t.balloonContent,
          iconType: 'info',
        });
      } catch {}
    }
    return true;
  }

  function destroyWinTray() {
    if (!winTray) return;
    try {
      if (!winTray.isDestroyed?.()) winTray.destroy();
    } catch {}
    winTray = null;
  }

  function handleWinClose(ev) {
    if (platform !== 'win32' || ctx.isQuitting) return false;
    const action = getCloseAction();
    if (action === 'quit') {
      ctx.isQuitting = true;
      return false;
    }
    ev?.preventDefault?.();
    if (action === 'tray') {
      hideMainToTray({ showBalloon: true });
      return true;
    }
    if (winClosePromptOpen) return true;
    winClosePromptOpen = true;
    const t = getCopy();
    const parentWin = (ctx.win && !ctx.win.isDestroyed?.()) ? ctx.win : undefined;
    Promise.resolve()
      .then(() => electronDialog.showMessageBox(parentWin, {
        type: 'question',
        buttons: [t.btnTray, t.btnQuit, t.btnCancel],
        defaultId: 0,
        cancelId: 2,
        noLink: true,
        title: t.dialogTitle,
        message: t.dialogMessage,
        detail: t.dialogDetail,
        checkboxLabel: t.rememberLabel,
        checkboxChecked: false,
      }))
      .then((res) => {
        if (!res) return;
        if (res.response === 0) {
          if (res.checkboxChecked) setWinCloseAction('tray');
          hideMainToTray({ showBalloon: true });
        } else if (res.response === 1) {
          if (res.checkboxChecked) setWinCloseAction('quit');
          quitAppFromTray();
        }
      })
      .catch(() => {})
      .finally(() => {
        winClosePromptOpen = false;
      });
    return true;
  }

  const api = {
    normalizeWinCloseAction,
    setWinCloseAction,
    showMainFromTray,
    hideMainToTray,
    ensureWinTray,
    rebuildWinTrayMenu,
    destroyWinTray,
    buildWinTrayMenuTemplate,
    handleWinClose,
    quitAppFromTray,
  };
  Object.assign(ctx, api);
  return api;
}

module.exports = {
  normalizeWinCloseAction,
  getWinTrayCopy,
  resolveWinTrayIcon,
  initWinTray,
};

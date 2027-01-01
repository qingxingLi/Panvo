'use strict';
const { Menu: DefaultMenu, dialog: defaultDialog } = require('electron');
const path = require('path');
const { pathToFileURL } = require('url');
const logger = require('./logger');

function initWinMenu(ctx, deps = {}) {
  const {
    Menu: injectedMenu,
    dialog: injectedDialog,
    getShortcut,
    reloadWinContents,
    toggleExtDrawer,
    syncWinSwGlobal,
  } = deps;
  const MenuRef = injectedMenu || DefaultMenu;
  const dialogRef = injectedDialog || defaultDialog;

  function buildMenu() {
    const act = a => () => ctx.win?.webContents.send('menu-action', a);
    const lang = ctx.store?.settings?.language || 'zh-CN';
    const M = lang === 'en-US' ? {
      about:'About Panvo', settings:'Settings…', hide:'Hide Panvo', hideOthers:'Hide Others', unhide:'Show All', quit:'Quit Panvo',
      file:'File', newWin:'New Window', openFile:'Open Local File…', reopen:'Reopen Closed Tab', closeWin:'Close Window / Tab',
      edit:'Edit', undo:'Undo', redo:'Redo', cut:'Cut', copy:'Copy', paste:'Paste', selectAll:'Select All', find:'Find in Page',
      view:'View', reload:'Reload', hardReload:'Hard Reload (Ignore Cache)', focus:'Focus Mode', cmd:'Search / Command Palette',
      actual:'Actual Size', zoomIn:'Zoom In', zoomOut:'Zoom Out', launchpad:'Launchpad', store:'Web Store',
      window:'Window', nextWin:'Next Window', min:'Minimize', fill:'Fill', left:'Tile Left Half', right:'Tile Right Half',
      history:'History', downloads:'Downloads', front:'Bring All to Front',
    } : lang === 'zh-TW' ? {
      about:'關於 Panvo', settings:'設定…', hide:'隱藏 Panvo', hideOthers:'隱藏其他', unhide:'顯示全部', quit:'結束 Panvo',
      file:'檔案', newWin:'新增視窗', openFile:'開啟本機檔案…', reopen:'重新開啟關閉的分頁', closeWin:'關閉視窗 / 分頁',
      edit:'編輯', undo:'還原', redo:'重做', cut:'剪下', copy:'拷貝', paste:'貼上', selectAll:'全選', find:'頁內尋找',
      view:'檢視', reload:'重新載入', hardReload:'強制重新整理（忽略快取）', focus:'專注模式', cmd:'聚焦搜尋 / 指令面板',
      actual:'實際大小', zoomIn:'放大', zoomOut:'縮小', launchpad:'啟動台', store:'網頁商店',
      window:'視窗', nextWin:'切換下一個視窗', min:'最小化', fill:'填滿', left:'左半分割', right:'右半分割',
      history:'歷史記錄', downloads:'下載', front:'將所有視窗移至最前',
    } : {
      about:'关于 Panvo', settings:'设置…', hide:'隐藏 Panvo', hideOthers:'隐藏其他', unhide:'全部显示', quit:'退出 Panvo',
      file:'文件', newWin:'新建窗口', openFile:'打开本地文件…', reopen:'重新打开关闭的标签', closeWin:'关闭窗口 / 标签', closeAllWin:'关闭所有窗口',
      edit:'编辑', undo:'撤销', redo:'重做', cut:'剪切', copy:'复制', paste:'粘贴', selectAll:'全选', find:'页内查找',
      view:'视图', reload:'重新加载', hardReload:'强制刷新（忽略缓存）', focus:'专注模式', cmd:'聚焦搜索 / 命令面板',
      actual:'实际大小', zoomIn:'放大', zoomOut:'缩小', launchpad:'启动台', store:'Panvo 商店',
      window:'窗口', nextWin:'切换下一个窗口', min:'最小化', fill:'填充', left:'左半屏平铺', right:'右半屏平铺',
      history:'历史记录', downloads:'下载', front:'前置全部窗口',
    };
    const isMac = process.platform === 'darwin';
    const tpl = [
      ...(isMac ? [{ label: 'Panvo', submenu: [
        { label: M.about, click: act('about') },
        { type: 'separator' },
        { label: M.settings, accelerator: 'CmdOrCtrl+,', click: () => { logger.info('shortcut', 'Application menu settings triggered', { focusedId: ctx.focusedId }); act('settings')(); } },
        { type: 'separator' },
        { role: 'hide', label: M.hide },
        { role: 'hideOthers', label: M.hideOthers },
        { role: 'unhide', label: M.unhide },
        { type: 'separator' },
        { role: 'quit', label: M.quit },
      ]}] : []),
      { label: M.file, submenu: [
        { label: M.newWin, accelerator: getShortcut('new-window'), click: act('new-window') },
        { label: M.openFile || 'Open Local File…', accelerator: 'CmdOrCtrl+O', click: async () => {
          if (!ctx.win || ctx.win.isDestroyed()) return;
          try {
            const r = await dialogRef.showOpenDialog(ctx.win, {
              properties: ['openFile', 'multiSelections'],
              filters: [
                { name: 'HTML / Web Files', extensions: ['html', 'htm', 'xhtml', 'mhtml', 'svg', 'pdf'] },
                { name: 'All Files', extensions: ['*'] },
              ],
            });
            if (r.canceled || !Array.isArray(r.filePaths) || !r.filePaths.length) return;
            for (const fp of r.filePaths) {
              ctx.win.webContents.send('open-window', pathToFileURL(path.resolve(fp)).href);
            }
          } catch {}
        }},
        { label: M.reopen, accelerator: getShortcut('reopen-tab'), click: act('reopen-tab') },
        { label: M.closeWin, accelerator: getShortcut('close-window'), click: act('close-window') },
        { label: M.closeAllWin || 'Close All Windows', accelerator: getShortcut('close-all-windows'), click: act('close-all-windows') },
        ...(!isMac ? [
          { type: 'separator' },
          { label: M.settings, accelerator: 'CmdOrCtrl+,', click: () => { logger.info('shortcut', 'Application menu settings triggered', { focusedId: ctx.focusedId }); act('settings')(); } },
          { label: M.about, click: act('about') },
          { type: 'separator' },
          { role: 'quit', label: M.quit },
        ] : []),
      ]},
      { label: M.edit, submenu: [
        { role: 'undo', label: M.undo }, { role: 'redo', label: M.redo },
        { type: 'separator' },
        { role: 'cut', label: M.cut }, { role: 'copy', label: M.copy },
        { role: 'paste', label: M.paste }, { role: 'selectAll', label: M.selectAll },
        { type: 'separator' },
        { label: M.find, accelerator: getShortcut('find'), click: act('find') },
      ]},
      { label: M.view, submenu: [
        { label: M.reload, accelerator: getShortcut('reload'), click: act('reload') },
        { label: M.hardReload, accelerator: getShortcut('hard-reload'), click: () => reloadWinContents(ctx.focusedId, true) },
        { type: 'separator' },
        { label: M.focus, accelerator: getShortcut('toggle-focus-mode'), click: act('toggle-focus-mode') },
        { label: M.cmd, accelerator: getShortcut('cmd-palette'), click: act('cmd-palette') },
        { type: 'separator' },
        { label: M.actual, accelerator: 'CmdOrCtrl+0', click: act('zoom-reset') },
        { label: M.zoomIn, accelerator: 'CmdOrCtrl+=', click: act('zoom-in') },
        { label: M.zoomOut, accelerator: 'CmdOrCtrl+-', click: act('zoom-out') },
        { type: 'separator' },
        { label: M.launchpad, click: act('launchpad') },
        { label: M.store, click: act('store') },
      ]},
      { label: M.window, submenu: [
        { label: M.nextWin, click: act('switch-win-next') },
        { label: 'AI 插件侧边栏', click: () => toggleExtDrawer() },
        { label: M.min, ...(isMac ? { accelerator: 'CmdOrCtrl+M' } : {}), click: act('minimize') },
        { type: 'separator' },
        { label: M.fill, click: act('tile-fill') },
        { label: M.left, click: act('tile-left') },
        { label: M.right, click: act('tile-right') },
        { type: 'separator' },
        { label: M.history, click: act('history') },
        { label: M.downloads, click: act('downloads') },
        ...(isMac ? [{ type: 'separator' }, { role: 'front', label: M.front }] : []),
      ]},
    ];
    MenuRef.setApplicationMenu(MenuRef.buildFromTemplate(tpl));
    syncWinSwGlobal();
  }

  return { buildMenu };
}

module.exports = { initWinMenu };

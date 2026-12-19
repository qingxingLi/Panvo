'use strict';

// AI Collaboration Notification & Takeover Focus Manager.
// Provides dual-channel delivery: OS Notification + in-app alert fallback,
// so macOS DND / Windows Focus Assist never silently drops human takeover requests.

function createAiNotify(deps) {
  const {
    appRef,
    Notification,
    getMainWin,
    getStore,
    emitToRenderer,
    logger,
  } = deps;

  const activeNotifications = new Set();
  const keyedNotifications = new Map(); // takeoverId / approvalId -> Notification

  function focusAiWindowFromOs(winId) {
    const mainWin = getMainWin?.();
    if (mainWin && !mainWin.isDestroyed()) {
      if (mainWin.isMinimized()) mainWin.restore();
      mainWin.show();
      mainWin.focus();
    }
    emitToRenderer?.({ type: 'ai-window-focus', winId });
  }

  function closeNotification(id) {
    const n = keyedNotifications.get(id);
    if (n) {
      keyedNotifications.delete(id);
      activeNotifications.delete(n);
      try { n.close(); } catch { /* notification already closed */ }
    }
  }

  function bounceDockIfUnfocused() {
    const mw = getMainWin?.();
    if (mw && !mw.isDestroyed() && !mw.isFocused()) {
      try { appRef?.dock?.bounce?.('informational'); } catch {}
    }
  }

  function notifyTakeover({ takeoverId, winId, client, reason, title, onReturnToAi }) {
    const lang = getStore?.()?.settings?.language || 'zh-CN';
    const displayName = client?.clientId === 'default'
      ? (lang === 'en-US' ? 'Master Token' : (lang === 'zh-TW' ? '主權杖' : '主令牌'))
      : (client?.name || 'AI');
    const nTitle = lang === 'en-US'
      ? `Panvo · ${displayName} Requests Takeover`
      : (lang === 'zh-TW' ? `Panvo · ${displayName} 請求人工接管` : `Panvo · ${displayName} 请求人工接管`);
    const nSub = title || (lang === 'en-US' ? 'AI Collab Window' : (lang === 'zh-TW' ? 'AI 協同視窗' : 'AI 协同窗口'));

    // In-app interactive card (#panvo-alerts) + drawer badge are rendered by mcp.js takeover-requested;

    if (Notification && typeof Notification.isSupported === 'function' && Notification.isSupported()) {
      try {
        const n = new Notification({
          title: nTitle,
          subtitle: nSub,
          body: reason,
          ...(process.platform === 'darwin' ? {
            actions: [
              { type: 'button', text: lang === 'en-US' ? 'Take Over' : '前往接管' },
              { type: 'button', text: lang === 'en-US' ? 'Done, Return to AI' : (lang === 'zh-TW' ? '已完成，交還 AI' : '已完成，交还 AI') },
            ],
            closeButtonText: lang === 'en-US' ? 'Close' : (lang === 'zh-TW' ? '關閉' : '关闭'),
          } : {}),
        });
        activeNotifications.add(n);
        keyedNotifications.set(takeoverId, n);
        n.on('click', () => focusAiWindowFromOs(winId));
        n.on('action', (_ev, index) => {
          if (index === 1 && typeof onReturnToAi === 'function') {
            onReturnToAi();
          } else {
            focusAiWindowFromOs(winId);
          }
        });
        n.on('close', () => {
          activeNotifications.delete(n);
          if (keyedNotifications.get(takeoverId) === n) keyedNotifications.delete(takeoverId);
        });
        n.show();
        bounceDockIfUnfocused();
      } catch (err) {
        logger?.debug?.('mcp', 'Takeover notification failed', { takeoverId, error: String(err?.message || err) });
      }
    }
  }

  function notifyApproval({ approvalId, winId, kind, client, reason, label, title }) {
    const lang = getStore?.()?.settings?.language || 'zh-CN';
    const displayName = client?.clientId === 'default'
      ? (lang === 'en-US' ? 'Master Token' : (lang === 'zh-TW' ? '主權杖' : '主令牌'))
      : (client?.name || 'AI');
    const nTitle = kind === 'eval'
      ? (lang === 'en-US' ? `Panvo · ${displayName} Requests Script Access` : (lang === 'zh-TW' ? `Panvo · ${displayName} 申請暫時指令碼權限` : `Panvo · ${displayName} 申请临时脚本权限`))
      : (lang === 'en-US' ? `Panvo · ${displayName} Requests Action Confirmation` : (lang === 'zh-TW' ? `Panvo · ${displayName} 請求危險操作確認` : `Panvo · ${displayName} 请求危险操作确认`));
    const nBody = `${label ? (lang === 'en-US' ? `[${label}] ` : `「${label}」`) : ''}${reason}`;

    // In-app interactive card (#panvo-alerts) is rendered by mcp.js eval-permission-requested / dangerous-action-requested;

    if (Notification && typeof Notification.isSupported === 'function' && Notification.isSupported()) {
      try {
        const n = new Notification({
          title: nTitle,
          subtitle: title || (lang === 'en-US' ? 'AI Collab Window' : (lang === 'zh-TW' ? 'AI 協同視窗' : 'AI 协同窗口')),
          body: nBody,
        });
        activeNotifications.add(n);
        keyedNotifications.set(approvalId, n);
        n.on('click', () => focusAiWindowFromOs(winId));
        n.on('close', () => {
          activeNotifications.delete(n);
          if (keyedNotifications.get(approvalId) === n) keyedNotifications.delete(approvalId);
        });
        n.show();
        bounceDockIfUnfocused();
      } catch (err) {
        logger?.debug?.('mcp', 'Approval notification failed', { approvalId, error: String(err?.message || err) });
      }
    }
  }

  function notifyLoginDetected({ winId, title }) {
    const lang = getStore?.()?.settings?.language || 'zh-CN';
    const nTitle = lang === 'en-US' ? 'Panvo AI Collab Detected Login Page' : (lang === 'zh-TW' ? 'Panvo AI 協同偵測到登入頁面' : 'Panvo AI 协同检测到登录页面');
    const nBody = lang === 'en-US' ? 'Login form detected. Click to take over with Privacy Lock enabled.' : (lang === 'zh-TW' ? '偵測到帳號/密碼登入框，點擊前往接管並自動開啟隱私鎖。' : '检测到账号/密码登录框，点击前往接管并自动开启隐私锁。');

    if (Notification && typeof Notification.isSupported === 'function' && Notification.isSupported()) {
      try {
        const n = new Notification({
          title: nTitle,
          subtitle: title || (lang === 'en-US' ? 'Manual sign-in required' : (lang === 'zh-TW' ? '需要人工輸入帳號密碼' : '需要人工输入账号密码')),
          body: nBody,
          ...(process.platform === 'darwin' ? {
            actions: [{ type: 'button', text: lang === 'en-US' ? 'Take Over' : '前往接管' }],
            closeButtonText: lang === 'en-US' ? 'Ignore' : '忽略',
          } : {}),
        });
        activeNotifications.add(n);
        n.on('click', () => { activeNotifications.delete(n); focusAiWindowFromOs(winId); });
        n.on('action', () => { activeNotifications.delete(n); focusAiWindowFromOs(winId); });
        n.on('close', () => activeNotifications.delete(n));
        n.show();
        bounceDockIfUnfocused();
      } catch (err) {
        logger?.debug?.('mcp', 'Login notification display failed', { winId, error: String(err?.message || err) });
      }
    }
  }

  function closeAll() {
    for (const id of [...keyedNotifications.keys()]) closeNotification(id);
    for (const n of [...activeNotifications]) {
      try { n.close(); } catch {}
    }
    activeNotifications.clear();
  }

  return {
    focusAiWindowFromOs,
    closeNotification,
    notifyTakeover,
    notifyApproval,
    notifyLoginDetected,
    closeAll,
  };
}

module.exports = { createAiNotify };

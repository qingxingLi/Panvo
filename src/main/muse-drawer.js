'use strict';
const { initExtCmdChannel } = require('./ext-cmd-channel');
const { initExtSidePanel } = require('./ext-side-panel');
const { initAiAssistantDock } = require('./ai-assistant-dock');
const {
  createMuseUnreadTracker,
  diffMuseAppendedMessages,
  initMuseOrb,
} = require('./muse-orb');

// 供 muse-orb.js 活动轮询注入消费的共享状态过滤规则（排除输入框回复引用条）
const MUSE_ACTIVITY_FILTER_CODE = `const ACTIVE_RE = /^(正在.{1,24}|思考中|深度思考|分析中|搜索中|检索中|读取中|处理中|执行中|生成中|回复中|浏览中|操作中|加载中|连接中|等待中|规划中|编写中|Thinking|Searching|Reading|Working|Running|Generating|Browsing|Loading|Analyzing|Processing|Planning)/i;
        const REPLY_QUOTE_RE = /^(?:正在回复(?!\\s*(?:中(?:\\s*(?:…|\\.{3})|$)|…|\\.{3}|$))[\\s@:：]*[^\\n·…]{1,24}|Replying\\s+to\\b.+)/i;`;

// 保留 composer 子树跳过守卫供 muse-orb.js 与静态单测共享校验
const MUSE_COMPOSER_GUARD_LINE = 'if (composerRoot && composerRoot.contains(el)) continue;';

function createSharedDrawerState() {
  return {
    extShellView: null,
    extPopupView: null,
    extAvatarView: null,
    extMorphView: null,
    extMorphReady: false,
    extMorphToken: 0,
    extMorphTimer: null,
    extLastSnapshotUrl: '',
    extPopupPinned: false,
    extPopupMinimized: false,
    extPopupPrewarmed: false,
    extPopupContentReady: false,
    extDrawerCompact: true,
    extDrawerPos: null,
    extDrawerSize: { width: 328, height: 480 },
    extDragTimer: null,
    extDragOrigin: null,
    extAvatarUrl: '',
    extAvatarPos: null,
    extAvatarDragTimer: null,
    extAvatarDragOrigin: null,
    extAvatarDragged: false,
    extAvatarLastCheckAt: 0,
    extAvatarFetchCacheSrc: '',
    extAvatarFetchCacheData: '',
    extAvatarLastLogKey: '',
    extAvatarLastLogAt: 0,
    activeSidePanelMeta: null,
    lastSidePanelExtId: '',
    extShellGuideMode: false,
    extShellPendingHeader: { title: 'Muse', items: [], activeId: '' },
    extShellPendingMode: 'loading',
    extShellLoginPollTimer: null,
    extOrbName: 'Muse',
    extOrbActivity: '',
    extOrbPollTimer: null,
    extOrbPollBusy: false,
    extOrbDirectUntil: 0,
    extOrbClearTimer: null,
    museUnreadTracker: createMuseUnreadTracker(),
    museUnreadLoggedSeed: false,
    activeMuseNotifications: new Set(),
    lastMuseOsNotifyAt: 0,
    MUSE_SHELL_HEADER_H: 34,
    MUSE_SHELL_PAD_X: 16,
    MUSE_SHELL_PAD_TOP: 12,
    MUSE_SHELL_PAD_BOTTOM: 22,
    MUSE_AVATAR_SIZE: 30,
    MUSE_ORB_H: 38,
    MUSE_ORB_RADIUS: 19,
    MUSE_HOST_RE: new RegExp('^https?:\\/\\/([^/]+\\.)?(' + ['muse', 'ai'].join('\\.') + '|' + ['museai', 'com'].join('\\.') + ')(\\/|$)', 'i'),
    MUSE_CWS_ID: 'jnakhhjmpmoohbjgfccbccfoifnmbdjd',
    activityFilterCode: MUSE_ACTIVITY_FILTER_CODE,
    composerGuardLine: MUSE_COMPOSER_GUARD_LINE,
    hooks: {},
  };
}

/**
 * 侧边栏与 Muse 助理薄编排门面：
 * - ext-cmd-channel.js：通用隐藏 Gateway 命令通道
 * - ext-side-panel.js：通用 side_panel 扩展侧边栏小窗宿主
 * - muse-orb.js：可选 Muse 增强层（悬浮球、未读追踪、头像、Morph 动画、登录态与上下文）
 */
function initMuseDrawer(ctx) {
  const state = createSharedDrawerState();

  const cmdChannel = initExtCmdChannel(ctx, state);
  const sidePanel = initExtSidePanel(ctx, state);
  const museOrb = initMuseOrb(ctx, state);
  const aiDock = initAiAssistantDock(ctx, {
    ensureExtMorphView: museOrb.ensureExtMorphView,
    cancelExtMorph: museOrb.cancelExtMorph,
    destroyExtMorphView: museOrb.destroyExtMorphView,
    runMuseMorph: museOrb.runMuseMorph,
    isMorphReady: () => Boolean(state.extMorphReady),
    syncActiveTabForExt: sidePanel.syncActiveTabForExt,
  });

  Object.assign(state.hooks, cmdChannel, sidePanel, museOrb, {
    showMuseAlertOverlay: (payload) => ctx.showMuseAlertOverlay?.(payload),
    hideMuseAlertOverlay: () => ctx.hideMuseAlertOverlay?.(),
  });

  Object.assign(ctx, {
    closeExtPopupView: sidePanel.closeExtPopupView,
    dismissExtPopupView: () => { sidePanel.dismissExtPopupView(); aiDock.dismissAll(); },
    openExtPopupView: sidePanel.openExtPopupView,
    openExtSidePanel: sidePanel.openExtSidePanel,
    openAiAssistantSlot: aiDock.openAssistant,
    closeAiAssistantSlot: aiDock.closeAssistant,
    applyAssistantUiConfig: (extId, entry) => {
      aiDock.applyAssistantConfig(extId, entry);
      const museExt = sidePanel.findMuseExtension?.();
      if (museExt && museExt.id === extId) {
        sidePanel.applyMuseUiConfig?.(ctx.getMuseConfig?.());
      }
    },
    onAiExtNotification: aiDock.onExtensionNotification,
    listSidePanelExtensions: sidePanel.listSidePanelExtensions,
    onExtSidePanelToggleChanged: sidePanel.onExtSidePanelToggleChanged,
    findMuseExtension: sidePanel.findMuseExtension,
    ensureCmdChannelView: cmdChannel.ensureCmdChannelView,
    teardownCmdChannelView: cmdChannel.teardownCmdChannelView,
    recreateCmdChannelView: cmdChannel.recreateCmdChannelView,
    isMuseGatewayLocked: cmdChannel.isMuseGatewayLocked,
    prewarmMuseDrawer: museOrb.prewarmMuseDrawer,
    prewarmAiAssistants: aiDock.prewarmAll,
    toggleExtDrawer: sidePanel.toggleExtDrawer,
    openMuseDrawer: sidePanel.openMuseDrawer,
    getMuseExtensionAuthStatus: museOrb.getMuseExtensionAuthStatus,
    triggerMuseAuthSync: museOrb.triggerMuseAuthSync,
    isMuseDrawerSignedIn: museOrb.isMuseDrawerSignedIn,
    isMuseWebWindowSignedIn: museOrb.isMuseWebWindowSignedIn,
    stopMuseShellLoginPoll: museOrb.stopMuseShellLoginPoll,
    getMuseDrawerWidth: sidePanel.getMuseDrawerWidth,
    getMuseDrawerBounds: sidePanel.getMuseDrawerBounds,
    setMuseOrbActivity: museOrb.setMuseOrbActivity,
    syncMuseLanguage: sidePanel.syncMuseLanguage,
    applyMuseUiConfig: (cfg) => {
      sidePanel.applyMuseUiConfig(cfg);
      if (cfg && cfg.enabled === false) {
        aiDock.closeAll();
      } else if (cfg && cfg.enabled !== false) {
        const list = Array.isArray(cfg.assistants) ? cfg.assistants : [];
        for (const item of list) {
          if (item && item.extensionId && item.enabled === false) {
            aiDock.closeAssistant(item.extensionId);
          }
        }
        aiDock.prewarmAll();
      }
    },
    stopExtDrags: () => {
      sidePanel.stopExtDrawerDrag?.();
      museOrb.stopExtAvatarDrag?.(false);
      aiDock.stopAllDrags?.();
    },
    sendContextToMuse: museOrb.sendContextToMuse,
    isMuseHostUrl: museOrb.isMuseHostUrl,
    getMuseOverlayViews: () => [...sidePanel.getMuseOverlayViews(), ...aiDock.getOverlayViews()],
    hasFocusedExtPopup: () => sidePanel.hasFocusedExtPopup() || aiDock.hasFocused(),
    getActiveAiSlotExtId: aiDock.getActiveSlotExtId,
    focusExtPopupIfAlive: sidePanel.focusExtPopupIfAlive,
    ensureMuseGatewayAttachedIfOpen: cmdChannel.ensureMuseGatewayAttachedIfOpen,
    repositionMuseViews: () => { sidePanel.repositionMuseViews(); aiDock.repositionAll(); },
    followExtPopupBounds: sidePanel.followExtPopupBounds,
    resetMuseViewsOnMainClosed: () => { sidePanel.resetMuseViewsOnMainClosed(); aiDock.resetOnMainClosed(); },
    closeUnpinnedExtPopup: sidePanel.closeUnpinnedExtPopup,
    syncMuseTheme: (dark) => { sidePanel.syncMuseTheme(dark); aiDock.syncTheme(dark); },
  });
}

module.exports = {
  initMuseDrawer,
  createMuseUnreadTracker,
  diffMuseAppendedMessages,
};

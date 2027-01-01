const { contextBridge, ipcRenderer, webUtils, webFrame } = require('electron');
ipcRenderer.on('app-standby-purge', () => {
  try { webFrame?.clearCache?.(); } catch {}
  try { if (typeof globalThis.gc === 'function') globalThis.gc(); } catch {}
});
contextBridge.exposeInMainWorld('api', {
  platform: process.platform,
  getPathForFile: file => { try { return webUtils?.getPathForFile?.(file) || ''; } catch { return ''; } },
  openLocalFilePath: fp => ipcRenderer.invoke('sys:open-local-file', fp),
  getI18nBundleSync: () => ipcRenderer.sendSync('i18n:get-bundle-sync'),
  getStore: () => ipcRenderer.invoke('store:get'),
  setStore: p => ipcRenderer.invoke('store:set', p),
  getTheme: () => ipcRenderer.invoke('theme:get'),
  onThemeChanged: fn => ipcRenderer.on('theme-changed', (e, d) => fn(d)),
  playThemeSweep: payload => ipcRenderer.invoke('theme:sweep', payload),
  stopThemeSweep: () => ipcRenderer.send('theme:sweep-stop'),
  bingWallpaper: (idx, force) => ipcRenderer.invoke('wallpaper:bing', idx, !!force),
  pickLocalWallpaper: () => ipcRenderer.invoke('wallpaper:pick-local'),
  getWeather: (city, force) => ipcRenderer.invoke('weather:get', city, !!force),
  getCalendarToday: force => ipcRenderer.invoke('calendar:today', !!force),
  getMediaState: () => ipcRenderer.invoke('media:state'),
  controlMedia: (winId, cmd, val) => ipcRenderer.invoke('media:control', winId, cmd, val),
  getSysStats: () => ipcRenderer.invoke('sys:stats'),
  getProxyStatus: () => ipcRenderer.invoke('proxy:status'),
  refreshProxy: () => ipcRenderer.invoke('proxy:refresh'),
  storeData: () => ipcRenderer.invoke('store-data'),
  fetchSiteMeta: (url) => ipcRenderer.invoke('site:fetch-meta', url),
  storeCheckHealth: urls => ipcRenderer.invoke('store:check-health', urls),
  storeClearHealth: () => ipcRenderer.invoke('store:clear-health'),
  storeRemoveSite: url => ipcRenderer.invoke('store:remove-site', url),
  storeSyncRemote: feedUrl => ipcRenderer.invoke('store:sync-remote', feedUrl),
  storeExportJson: () => ipcRenderer.invoke('store:export-json'),
  storeImportJson: () => ipcRenderer.invoke('store:import-json'),
  importHtmlBookmarks: () => ipcRenderer.invoke('bookmarks:import-html'),
  exportHtmlBookmarks: payload => ipcRenderer.invoke('bookmarks:export-html', payload),
  authSystemPrivacy: reason => ipcRenderer.invoke('privacy:auth-system', reason),
  getSysPerms: () => ipcRenderer.invoke('sys:perms:status'),
  requestSysPerm: kind => ipcRenderer.invoke('sys:perms:request', kind),
  openDataDir: () => ipcRenderer.invoke('sys:open-data-dir'),
  clearHttpCache: () => ipcRenderer.invoke('sys:clear-cache'),
  listSiteData: () => ipcRenderer.invoke('sys:site-data:list'),
  clearSiteData: opts => ipcRenderer.invoke('sys:site-data:clear', opts),
  pickDownloadDir: () => ipcRenderer.invoke('sys:pick-download-dir'),
  openDownloadDir: () => ipcRenderer.invoke('sys:open-download-dir'),
  listPasswords: () => ipcRenderer.invoke('pwd:list'),
  revealPassword: id => ipcRenderer.invoke('pwd:reveal', id),
  savePassword: item => ipcRenderer.invoke('pwd:save', item),
  findKeychainPassword: host => ipcRenderer.invoke('pwd:keychain-find', host),
  deletePassword: id => ipcRenderer.invoke('pwd:delete', id),
  clearProfileData: id => ipcRenderer.invoke('profile:clear', id),
  onPasswordUpdated: fn => { const h = () => fn(); ipcRenderer.on('pwd-updated', h); return () => ipcRenderer.removeListener('pwd-updated', h); },
  getDefaultBrowser: () => ipcRenderer.invoke('sys:default-browser:status'),
  setDefaultBrowser: () => ipcRenderer.invoke('sys:default-browser:set'),
  drainExternalUrls: () => ipcRenderer.invoke('sys:drain-external-urls'),
  deleteSitePref: siteKey => ipcRenderer.invoke('site:pref:delete', siteKey),
  clearAllSitePrefs: () => ipcRenderer.invoke('site:pref:clear-all'),
  removeExtension: (id, extPath) => ipcRenderer.invoke('ext:remove', id, extPath),
  restoreTrashedExt: trashId => ipcRenderer.invoke('ext:restore-trash', trashId),
  purgeTrashedExt: trashId => ipcRenderer.invoke('ext:purge-trash', trashId),
  setExtSidePanelEnabled: (extId, enabled) => ipcRenderer.invoke('ext:set-side-panel', extId, !!enabled),
  setExtRole: (extId, role) => ipcRenderer.invoke('ext:set-role', extId, role),
  onExtChanged: fn => {
    const h = (_e, d) => fn(d);
    ipcRenderer.on('ext:changed', h);
    return () => ipcRenderer.removeListener('ext:changed', h);
  },
  listExtCatalog: () => ipcRenderer.invoke('ext:catalog'),
  listExtCategories: () => ipcRenderer.invoke('ext:categories'),
  installCwsExt: idOrUrl => ipcRenderer.invoke('ext:install-cws', idOrUrl),
  getExtInstallState: () => ipcRenderer.invoke('ext:install-state'),
  onExtInstallProgress: fn => {
    const h = (_e, d) => fn(d);
    ipcRenderer.on('ext:install-progress', h);
    return () => ipcRenderer.removeListener('ext:install-progress', h);
  },
  installZipExt: () => ipcRenderer.invoke('ext:install-zip'),
  listSidePanelExts: () => ipcRenderer.invoke('ext:list-side-panel'),
  openExtSidePanel: (extId, opts) => ipcRenderer.invoke('ext:open-side-panel', extId, opts),
  onStoreHealthProgress: fn => ipcRenderer.on('store:health-progress', (_, d) => fn(d)),
  appInfo: () => ipcRenderer.invoke('app-info'),
  appWin: act => ipcRenderer.send('app:win', act),
  hardReload: () => ipcRenderer.send('app:hard-reload'),
  resolveHostIp: url => ipcRenderer.invoke('host:ip', url),
  resolveIcon: url => ipcRenderer.invoke('icon:resolve', url),
  listIconCandidates: url => ipcRenderer.invoke('icon:candidates', url),
  setCustomIcon: (url, payload) => ipcRenderer.invoke('icon:set-custom', url, payload),
  onIconUpdated: fn => ipcRenderer.on('icon:updated', (_, host) => fn(host)),
  createWin: (url, siteKeyHint, opts) => ipcRenderer.invoke('win:create', url, siteKeyHint, opts),
  preconnect: url => ipcRenderer.send('net:preconnect', url),
  closeWin: id => ipcRenderer.send('win:close', id),
  hideWinNow: (ids, detach) => ipcRenderer.invoke('win:hide-now', ids, !!detach),
  focusWin: id => ipcRenderer.send('win:focus', id),
  winBounds: (id, b) => ipcRenderer.send('win:bounds', id, b),
  winPreAdapt: (id, b, opts) => ipcRenderer.send('win:pre-adapt', id, b, opts),
  viewsHidden: h => ipcRenderer.send('views:hidden', h),
  navigate: (id, t) => ipcRenderer.send('win:navigate', id, t),
  back: id => ipcRenderer.send('win:back', id),
  fwd: id => ipcRenderer.send('win:fwd', id),
  reload: id => ipcRenderer.send('win:reload', id),
  stop: id => ipcRenderer.send('win:stop', id),
  muteTab: (id, muted) => ipcRenderer.send('win:mute', id, muted),
  zoom: (id, d, abs) => ipcRenderer.send('win:zoom', id, d, abs),
  setSitePref: (id, patch) => ipcRenderer.invoke('site:pref:set', id, patch),
  resetSitePref: id => ipcRenderer.invoke('site:pref:reset', id),
  devtools: id => ipcRenderer.send('win:devtools', id),
  winAction: (id, act) => ipcRenderer.invoke('win:action', id, act),
  listExtensions: siteKey => ipcRenderer.invoke('ext:list', siteKey),
  getExtActionState: () => ipcRenderer.invoke('ext:action-state'),
  onExtActionState: fn => {
    const h = (_e, d) => fn(d);
    ipcRenderer.on('ext-action-state', h);
    return () => ipcRenderer.removeListener('ext-action-state', h);
  },
  openExtPopup: opts => ipcRenderer.invoke('ext:open-popup', opts),
  closeExtPopup: () => ipcRenderer.send('ext:close-popup'),
  syncExtPopupBounds: (winId, rect) => ipcRenderer.send('ext:popup-follow-bounds', winId, rect),
  onExtPopupState: fn => {
    const h = (_e, d) => fn(d);
    ipcRenderer.on('ext-popup-state', h);
    return () => ipcRenderer.removeListener('ext-popup-state', h);
  },
  toggleExtDrawer: opts => ipcRenderer.invoke('ext:toggle-drawer', opts),
  sendContextToMuse: opts => ipcRenderer.invoke('ext:send-context-to-muse', opts),
  togglePinExtension: (id, siteKey) => ipcRenderer.invoke('ext:toggle-pin', id, siteKey),
  updateExtPolicy: (extId, patch) => ipcRenderer.invoke('ext:update-policy', extId, patch),
  setExtEnabled: (extId, enabled) => ipcRenderer.invoke('ext:set-enabled', extId, !!enabled),
  openExtDetails: extId => ipcRenderer.invoke('ext:open-details', extId),
  loadExtensionDir: () => ipcRenderer.invoke('ext:load-dir'),
  openPop: p => ipcRenderer.send('pop:open', p),
  closePop: () => ipcRenderer.send('pop:close'),
  onPopAction: fn => ipcRenderer.on('pop-action', (e, d) => fn(d)),
  onPopClosed: fn => ipcRenderer.on('pop-closed', () => fn()),
  openFindPop: (id, bounds) => ipcRenderer.send('find:open', id, bounds),
  closeFindPop: () => ipcRenderer.send('find:close'),
  showSwitcher: payload => ipcRenderer.send('switcher:show', payload),
  hideSwitcher: () => ipcRenderer.send('switcher:hide'),
  showDockTip: payload => ipcRenderer.send('dock-tip:show', payload),
  hideDockTip: () => ipcRenderer.send('dock-tip:hide'),
  showToast: payload => ipcRenderer.send('toast:show', payload),
  onHtmlFullscreen: fn => ipcRenderer.on('html-fullscreen', (e, d) => fn(d)),
  onFocusReveal: fn => ipcRenderer.on('focus-reveal', (e, d) => fn(d)),
  onAppResizeState: fn => ipcRenderer.on('app-resize-state', (_e, d) => fn(d)),
  copyText: t => ipcRenderer.send('copy-text', t),
  readClipboardText: () => ipcRenderer.invoke('clipboard:read-text'),
  edgeTarget: t => ipcRenderer.send('edge:target', t),
  setWinFullscreenActive: active => ipcRenderer.send('win:fs-active', Boolean(active)),
  openCtxMenu: payload => ipcRenderer.send('ctx-menu:open', payload),
  closeCtxMenu: () => ipcRenderer.send('ctx-menu:close'),
  onCtxMenuAction: fn => ipcRenderer.on('ctx-menu:action', (_e, d) => fn(d)),
  syncAiDrawerOverlay: payload => ipcRenderer.send('ai-drawer:sync', payload),
  onAiDrawerOverlayAction: fn => ipcRenderer.on('ai-drawer:action', (_e, d) => fn(d)),
  showFile: p => ipcRenderer.send('show-file', p),
  downloadPause: id => ipcRenderer.invoke('download:pause', id),
  downloadResume: id => ipcRenderer.invoke('download:resume', id),
  downloadCancel: id => ipcRenderer.invoke('download:cancel', id),
  downloadOpen: p => ipcRenderer.invoke('download:open', p),
  downloadFileIcon: p => ipcRenderer.invoke('download:file-icon', p),
  downloadRemove: (id, deleteFile) => ipcRenderer.invoke('download:remove', id, !!deleteFile),
  downloadClear: () => ipcRenderer.invoke('download:clear'),
  onWins: fn => ipcRenderer.on('wins', (e, d) => fn(d)),
  onWinSleepSnapshot: fn => ipcRenderer.on('win-sleep-snapshot', (e, d) => fn(d)),
  onAppStandby: fn => ipcRenderer.on('app-standby', (e, active) => fn(!!active)),
  onDownloads: fn => ipcRenderer.on('downloads', (e, d) => fn(d)),
  onOpenWindow: fn => ipcRenderer.on('open-window', (e, u) => fn(u)),
  onCloseWindow: fn => ipcRenderer.on('close-window', (e, id) => fn(id)),
  onMinimizeWindow: fn => ipcRenderer.on('minimize-window', (e, id) => fn(id)),
  onFocusAddress: fn => ipcRenderer.on('focus-address', (e, id) => fn(id)),
  onOpenFind: fn => ipcRenderer.on('open-find', (e, id) => fn(id)),
  onStar: fn => ipcRenderer.on('star-current', (e, id) => fn(id)),
  onRelayout: fn => ipcRenderer.on('relayout', fn),
  winOrder: ids => ipcRenderer.send('win:order', ids),
  capture: (id, fast) => ipcRenderer.invoke('win:capture', id, !!fast),
  onMenuAction: fn => ipcRenderer.on('menu-action', (e, a) => fn(a)),
  onWinFocused: fn => ipcRenderer.on('win-focused', (e, id) => fn(id)),
  getBadges: () => ipcRenderer.invoke('badges:get'),
  toggleBgBadge: (url, title) => ipcRenderer.invoke('badges:toggle-bg', url, title),
  onBadgesUpdated: fn => ipcRenderer.on('badges-updated', (e, d) => fn(d)),
  setSiteNotify: (siteKey, patch) => ipcRenderer.invoke('notify:set-site', siteKey, patch),
  removeSiteNotify: siteKey => ipcRenderer.invoke('notify:remove-site', siteKey),
  testNotification: opts => ipcRenderer.invoke('notify:test', opts),
  clearSiteBadge: siteKey => ipcRenderer.invoke('notify:clear-badge', siteKey),
  onNotifyFocusSite: fn => ipcRenderer.on('notify:focus-site', (e, d) => fn(d)),
  onInAppAlert: fn => ipcRenderer.on('notify:inapp-alert', (e, d) => fn(d)),
  mcpStatus: () => ipcRenderer.invoke('mcp:status'),
  mcpUpdate: patch => ipcRenderer.invoke('mcp:update', patch),
  mcpRegenToken: () => ipcRenderer.invoke('mcp:regen-token'),
  mcpClearData: partition => ipcRenderer.invoke('mcp:clear-data', partition),
  mcpTakeoverDone: (id, note, status) => ipcRenderer.invoke('mcp:takeover-done', id, note, status),
  mcpAddClient: payload => ipcRenderer.invoke('mcp:add-client', payload),
  mcpUpdateClient: (id, patch) => ipcRenderer.invoke('mcp:update-client', id, patch),
  mcpDeleteClient: id => ipcRenderer.invoke('mcp:delete-client', id),
  mcpReleaseOwner: winId => ipcRenderer.invoke('mcp:release-owner', winId),
  mcpTransferOwner: (winId, targetClientId) => ipcRenderer.invoke('mcp:transfer-owner', winId, targetClientId),
  mcpConvertToPersonal: (winId, profileId) => ipcRenderer.invoke('mcp:convert-to-personal', winId, profileId),
  mcpResolveApproval: (id, decision, opts) => ipcRenderer.invoke('mcp:approval-resolve', id, decision, opts),
  mcpAuditLogs: filter => ipcRenderer.invoke('mcp:audit-logs', filter),
  mcpPickDownloadDir: () => ipcRenderer.invoke('mcp:pick-download-dir'),
  mcpPickWorkspaceFolders: profileId => ipcRenderer.invoke('mcp:pick-workspace-folders', profileId),
  mcpFocusAiWin: winId => ipcRenderer.invoke('mcp:focus-win', winId),
  mcpCloseAiWin: winId => ipcRenderer.invoke('mcp:close-win', winId),
  mcpSetMode: (winId, mode, bounds, opts) => ipcRenderer.invoke('mcp:set-mode', winId, mode, bounds, opts),
  mcpSetLocation: (winId, location, desktopBounds, opts) => ipcRenderer.invoke('mcp:set-location', winId, location, desktopBounds, opts),
  mcpBatchLocation: (winIds, location) => ipcRenderer.invoke('mcp:batch-location', winIds, location),
  mcpRestoreActive: () => ipcRenderer.invoke('mcp:restore-active'),
  mcpSyncPersonalAuth: (winId, opts) => ipcRenderer.invoke('mcp:sync-personal-auth', winId, opts),
  museStatus: () => ipcRenderer.invoke('muse:status'),
  museUpdate: patch => ipcRenderer.invoke('muse:update', patch),
  museAction: (action, payload) => ipcRenderer.invoke('muse:action', action, payload),
  onMuseSetupEvent: fn => {
    const h = (_e, d) => fn(d);
    ipcRenderer.on('muse-setup-event', h);
    return () => ipcRenderer.removeListener('muse-setup-event', h);
  },
  focusDesktop: () => ipcRenderer.send('desktop:focus'),
  onMcpEvent: fn => {
    const h = (_e, d) => fn(d);
    ipcRenderer.on('mcp-event', h);
    return () => ipcRenderer.removeListener('mcp-event', h);
  },
  agentGetUiPrefs: () => ipcRenderer.invoke('agent:get-ui-prefs'),
  agentGetConfig: () => ipcRenderer.invoke('agent:get-config'),
  agentSaveConfig: patch => ipcRenderer.invoke('agent:save-config', patch),
  agentSaveAvatarMedia: payload => ipcRenderer.invoke('agent:save-avatar-media', payload),
  agentClearKey: () => ipcRenderer.invoke('agent:clear-key'),
  agentResetDefaults: (opts) => ipcRenderer.invoke('agent:reset-defaults', opts),
  agentTestConnection: override => ipcRenderer.invoke('agent:test-connection', override),
  agentListModels: override => ipcRenderer.invoke('agent:list-models', override),
  agentListSessions: () => ipcRenderer.invoke('agent:list-sessions'),
  agentGetSession: sessionId => ipcRenderer.invoke('agent:get-session', sessionId),
  agentDeleteSession: sessionId => ipcRenderer.invoke('agent:delete-session', sessionId),
  agentRenameSession: (sessionId, title) => ipcRenderer.invoke('agent:rename-session', sessionId, title),
  agentClearSessions: () => ipcRenderer.invoke('agent:clear-sessions'),
  agentGetMemory: () => ipcRenderer.invoke('agent:get-memory'),
  agentSaveMemory: content => ipcRenderer.invoke('agent:save-memory', content),
  agentClearMemory: () => ipcRenderer.invoke('agent:clear-memory'),
  agentListSkills: () => ipcRenderer.invoke('agent:list-skills'),
  agentInstallSkillFile: () => ipcRenderer.invoke('agent:install-skill-file'),
  agentInstallSkillText: payload => ipcRenderer.invoke('agent:install-skill-text', payload),
  agentToggleSkill: (id, enabled) => ipcRenderer.invoke('agent:toggle-skill', id, Boolean(enabled)),
  agentDeleteSkill: id => ipcRenderer.invoke('agent:delete-skill', id),
  agentListPlaybooks: () => ipcRenderer.invoke('agent:list-playbooks'),
  agentDeletePlaybook: idOrName => ipcRenderer.invoke('agent:delete-playbook', idOrName),
  agentExtMcpList: () => ipcRenderer.invoke('agent:ext-mcp-list'),
  agentExtMcpImport: payload => ipcRenderer.invoke('agent:ext-mcp-import', payload),
  agentExtMcpUpsert: payload => ipcRenderer.invoke('agent:ext-mcp-upsert', payload),
  agentExtMcpToggle: (serverId, enabled) => ipcRenderer.invoke('agent:ext-mcp-toggle', serverId, Boolean(enabled)),
  agentExtMcpPermission: (serverId, permission) => ipcRenderer.invoke('agent:ext-mcp-permission', serverId, permission),
  agentExtMcpDelete: serverId => ipcRenderer.invoke('agent:ext-mcp-delete', serverId),
  agentExtMcpTest: serverId => ipcRenderer.invoke('agent:ext-mcp-test', serverId),
  agentFeedCurrentPage: () => ipcRenderer.invoke('agent:feed-current-page'),
  agentListFeedablePages: () => ipcRenderer.invoke('agent:list-feedable-pages'),
  agentFeedPages: winIds => ipcRenderer.invoke('agent:feed-pages', winIds),
  agentListRecentFolders: () => ipcRenderer.invoke('agent:list-recent-folders'),
  agentPickFolders: () => ipcRenderer.invoke('agent:pick-folders'),
  agentRemoveRecentFolder: folderPath => ipcRenderer.invoke('agent:remove-recent-folder', folderPath),
  agentSetSessionFolders: payload => ipcRenderer.invoke('agent:set-session-folders', payload),
  agentOpenLocalPath: payload => ipcRenderer.invoke('agent:open-local-path', payload),
  agentFocusWindow: winId => ipcRenderer.invoke('agent:focus-window', winId),
  agentResolveTakeover: payload => ipcRenderer.invoke('agent:resolve-takeover', payload),
  agentResolveExecApproval: payload => ipcRenderer.invoke('agent:resolve-exec-approval', payload),
  agentResolveMcpApproval: payload => ipcRenderer.invoke('agent:resolve-mcp-approval', payload),
  agentExportMarkdown: payload => ipcRenderer.invoke('agent:export-markdown', payload),
  agentSendMessage: payload => ipcRenderer.invoke('agent:send-message', payload),
  agentStop: runId => ipcRenderer.invoke('agent:stop', runId),
  agentVoiceCapabilities: () => ipcRenderer.invoke('agent:voice-capabilities'),
  agentVoiceStart: opts => ipcRenderer.invoke('agent:voice-start', opts),
  agentVoicePause: () => ipcRenderer.invoke('agent:voice-pause'),
  agentVoiceStop: () => ipcRenderer.invoke('agent:voice-stop'),
  agentVoiceClearCloudKey: () => ipcRenderer.invoke('agent:voice-clear-cloud-key'),
  agentVoiceEnableFromLlm: () => ipcRenderer.invoke('agent:voice-enable-from-llm'),
  agentVoiceCloudRefresh: override => ipcRenderer.invoke('agent:voice-cloud-refresh', override),
  agentVoiceLocalStatus: () => ipcRenderer.invoke('agent:voice-local-status'),
  agentVoiceLocalInstall: voiceId => ipcRenderer.invoke('agent:voice-local-install', voiceId),
  agentVoiceLocalDelete: voiceId => ipcRenderer.invoke('agent:voice-local-delete', voiceId),
  agentVoiceSynthesize: payload => ipcRenderer.invoke('agent:voice-tts-synthesize', payload),
  agentVoiceTranscribe: payload => ipcRenderer.invoke('agent:voice-stt-transcribe', payload),
  agentVoiceLocalSttStatus: () => ipcRenderer.invoke('agent:voice-local-stt-status'),
  agentVoiceLocalSttInstall: modelId => ipcRenderer.invoke('agent:voice-local-stt-install', modelId),
  agentVoiceLocalSttDelete: modelId => ipcRenderer.invoke('agent:voice-local-stt-delete', modelId),
  agentVoiceLocalSttWarmup: payload => ipcRenderer.invoke('agent:voice-local-stt-warmup', payload),
  agentVoiceLocalSttTranscribe: payload => ipcRenderer.invoke('agent:voice-local-stt-transcribe', payload),
  agentSyncOrb: payload => ipcRenderer.send('agent:sync-orb', payload),
  agentPanelAction: (action, data) => ipcRenderer.send('agent:panel-action', action, data),
  setSystemAppActive: active => ipcRenderer.send('orb:sys-app-active', Boolean(active)),
  onAgentPanelSync: fn => {
    const h = (_e, d) => fn(d);
    ipcRenderer.on('agent-panel-sync', h);
    return () => ipcRenderer.removeListener('agent-panel-sync', h);
  },
  onAgentConfigUpdated: fn => {
    const h = () => fn();
    ipcRenderer.on('agent-config-updated', h);
    return () => ipcRenderer.removeListener('agent-config-updated', h);
  },
  onAgentInjectQuote: fn => {
    const h = (_e, d) => fn(d);
    ipcRenderer.on('agent-inject-quote', h);
    return () => ipcRenderer.removeListener('agent-inject-quote', h);
  },
  onAgentHostState: fn => {
    const h = (_e, d) => fn(d);
    ipcRenderer.on('agent-host-state', h);
    return () => ipcRenderer.removeListener('agent-host-state', h);
  },
  onAgentOpenSettings: fn => {
    const h = () => fn();
    ipcRenderer.on('agent-open-settings', h);
    return () => ipcRenderer.removeListener('agent-open-settings', h);
  },
  onAgentNotifyReply: fn => {
    const h = (_e, d) => fn(d);
    ipcRenderer.on('agent-notify-reply', h);
    return () => ipcRenderer.removeListener('agent-notify-reply', h);
  },
  onAgentEvent: fn => {
    const h = (_e, d) => fn(d);
    ipcRenderer.on('agent-event', h);
    return () => ipcRenderer.removeListener('agent-event', h);
  },
  onAgentVoiceEvent: fn => {
    const h = (_e, d) => fn(d);
    ipcRenderer.on('agent-voice-event', h);
    return () => ipcRenderer.removeListener('agent-voice-event', h);
  },
  onAgentVoiceDownloadProgress: fn => {
    const h = (_e, d) => fn(d);
    ipcRenderer.on('agent-voice-download-progress', h);
    return () => ipcRenderer.removeListener('agent-voice-download-progress', h);
  },
  onAgentVoiceSttDownloadProgress: fn => {
    const h = (_e, d) => fn(d);
    ipcRenderer.on('agent-voice-stt-download-progress', h);
    return () => ipcRenderer.removeListener('agent-voice-stt-download-progress', h);
  },
  checkUpdate: opts => ipcRenderer.invoke('app:check-update', opts),
  getUpdateState: () => ipcRenderer.invoke('app:update-state'),
  skipUpdateVersion: ver => ipcRenderer.invoke('app:skip-update', ver),
  onUpdateAvailable: fn => ipcRenderer.on('app:update-available', (e, d) => fn(d)),
  openExternal: url => ipcRenderer.invoke('app:open-external', url),
  relaunchApp: () => ipcRenderer.invoke('app:relaunch'),
  getLogStats: () => ipcRenderer.invoke('sys:log-stats'),
  exportLogs: () => ipcRenderer.invoke('sys:export-logs'),
  openLogsDir: () => ipcRenderer.invoke('sys:open-logs-dir'),
  clearLogs: () => ipcRenderer.invoke('sys:clear-logs'),
  reportRendererError: payload => ipcRenderer.send('sys:renderer-error', payload),
});

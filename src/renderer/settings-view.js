// System apps: Settings state, metadata & HTML templates
setTab=setTab||'general';
setSubPage=setSubPage||'';
let setSubReturnScroll=0;
let aiPermProfileId='';
let mcpCfgMode='stdio';
let notifyOpenKey='';
let setSearchQuery='';
const _isWinPlatform=typeof api!=='undefined'&&api?.platform==='win32';
const _isMacPlatform=typeof api!=='undefined'&&api?.platform==='darwin';
const SHORTCUT_DEFS=[
  ['cmd-palette','settings.shortcuts.items.cmd-palette','CmdOrCtrl+K'],
  ['focus-address','settings.shortcuts.items.focus-address','CmdOrCtrl+L'],
  ['new-window','settings.shortcuts.items.new-window','CmdOrCtrl+N'],
  ['close-window','settings.shortcuts.items.close-window','CmdOrCtrl+W'],
  ['switch-window','settings.shortcuts.items.switch-window',_isWinPlatform?'CmdOrCtrl+Tab':'Alt+Tab'],
  ['back','settings.shortcuts.items.back',_isWinPlatform?'Alt+ArrowLeft':'CmdOrCtrl+['],
  ['forward','settings.shortcuts.items.forward',_isWinPlatform?'Alt+ArrowRight':'CmdOrCtrl+]'],
  ['reload','settings.shortcuts.items.reload','CmdOrCtrl+R'],
  ['hard-reload','settings.shortcuts.items.hard-reload','Shift+CmdOrCtrl+R'],
  ['toggle-focus-mode','settings.shortcuts.items.toggle-focus-mode','Shift+CmdOrCtrl+F'],
  ['star-current','settings.shortcuts.items.star-current','CmdOrCtrl+D'],
  ['reopen-tab','settings.shortcuts.items.reopen-tab','Shift+CmdOrCtrl+T'],
  ['find','settings.shortcuts.items.find','CmdOrCtrl+F'],
  ['toggle-ai-agent','settings.shortcuts.items.toggle-ai-agent','Shift+CmdOrCtrl+A'],
];
function formatAccelDisplay(accel){
  if(!accel)return t('settings.shortcuts.unset');
  if(api?.platform==='win32'){
    return String(accel)
      .replace(/CmdOrCtrl\+|Cmd\+|Command\+|Control\+|Ctrl\+/gi,'Ctrl+')
      .replace(/Alt\+|Option\+/gi,'Alt+')
      .replace(/Shift\+/gi,'Shift+')
      .replace(/ArrowUp/gi,'↑').replace(/ArrowDown/gi,'↓').replace(/ArrowLeft/gi,'←').replace(/ArrowRight/gi,'→');
  }
  return String(accel)
    .replace(/CmdOrCtrl\+|Cmd\+|Command\+/gi,'⌘')
    .replace(/Shift\+/gi,'⇧')
    .replace(/Control\+|Ctrl\+/gi,'⌃')
    .replace(/Alt\+|Option\+/gi,'⌥')
    .replace(/ArrowUp/gi,'↑').replace(/ArrowDown/gi,'↓').replace(/ArrowLeft/gi,'←').replace(/ArrowRight/gi,'→');
}
const SYSTEM_RESERVED_ACCELS=_isWinPlatform?{
  'alt+tab':'settings.shortcuts.reserved.alt+tab','alt+f4':'settings.shortcuts.reserved.alt+f4','alt+space':'settings.shortcuts.reserved.alt+space',
  'cmdorctrl+c':'settings.shortcuts.reserved.cmdorctrl+c','cmdorctrl+v':'settings.shortcuts.reserved.cmdorctrl+v','cmdorctrl+x':'settings.shortcuts.reserved.cmdorctrl+x',
  'cmdorctrl+z':'settings.shortcuts.reserved.cmdorctrl+z','cmdorctrl+a':'settings.shortcuts.reserved.cmdorctrl+a','cmdorctrl+,':'settings.shortcuts.reserved.cmdorctrl+,',
  'cmdorctrl+p':'settings.shortcuts.reserved.cmdorctrl+p',
}:{
  'cmdorctrl+q':'settings.shortcuts.reserved.cmdorctrl+q','cmdorctrl+h':'settings.shortcuts.reserved.cmdorctrl+h','cmdorctrl+tab':'settings.shortcuts.reserved.cmdorctrl+tab',
  'cmdorctrl+space':'settings.shortcuts.reserved.cmdorctrl+space','cmdorctrl+c':'settings.shortcuts.reserved.cmdorctrl+c','cmdorctrl+v':'settings.shortcuts.reserved.cmdorctrl+v',
  'cmdorctrl+x':'settings.shortcuts.reserved.cmdorctrl+x','cmdorctrl+z':'settings.shortcuts.reserved.cmdorctrl+z','cmdorctrl+a':'settings.shortcuts.reserved.cmdorctrl+a',
  'cmdorctrl+m':'settings.shortcuts.reserved.cmdorctrl+m','cmdorctrl+,':'settings.shortcuts.reserved.cmdorctrl+,','cmdorctrl+p':'settings.shortcuts.reserved.cmdorctrl+p',
};
function checkShortcutOccupancy(id,accel,curMap){
  const norm=String(accel||'').toLowerCase();
  if(!norm)return null;
  if(SYSTEM_RESERVED_ACCELS[norm])return {type:'system',reason:t('settings.shortcuts.occupiedBySystem',{reason:t(SYSTEM_RESERVED_ACCELS[norm])})};
  const dup=SHORTCUT_DEFS.find(([oid,,def])=>oid!==id&&((curMap?.[oid]||def).toLowerCase()===norm));
  if(dup)return {type:'internal',reason:t('settings.shortcuts.conflictWith',{label:t(dup[1])})};
  return null;
}
function eventToAccel(e){
  const k=e.key;
  if(['Meta','Control','Shift','Alt','CapsLock'].includes(k))return null;
  if(!e.metaKey&&!e.ctrlKey&&!e.altKey)return null;
  const isWin=api?.platform==='win32';
  const parts=[];
  if(isWin){
    if(e.ctrlKey)parts.push('CmdOrCtrl');
    if(e.altKey)parts.push('Alt');
    if(e.shiftKey)parts.push('Shift');
  }else{
    if(e.ctrlKey)parts.push('Control');
    if(e.altKey)parts.push('Alt');
    if(e.shiftKey)parts.push('Shift');
    if(e.metaKey)parts.push('CmdOrCtrl');
  }
  if(!parts.length)return null;
  let key=k.length===1?k.toUpperCase():k;
  if(key===' ')key='Space';
  parts.push(key);
  return parts.join('+');
}
const SET_GROUPS=[
  [
    {id:'general',icon:'settings',bg:'linear-gradient(155deg,#9a9ca2 0%,#6e7076 58%,#4c4e54 100%)'},
    {id:'appearance',icon:'sun',bg:'linear-gradient(155deg,#ffd447 0%,#f59e0b 58%,#d97706 100%)'},
  ],
  [
    {id:'browser',icon:'monitor',bg:'linear-gradient(155deg,#fb923c 0%,#ff6b1a 58%,#c2410c 100%)'},
    {id:'extensions',icon:'puzzle',bg:'linear-gradient(155deg,#34d399 0%,#10b981 58%,#047857 100%)'},
    {id:'ai',icon:'sparkles',bg:'linear-gradient(155deg,#ff6b8b 0%,#f43f5e 58%,#be123c 100%)'},
  ],
  [
    {id:'notifications',icon:'bell',bg:'linear-gradient(155deg,#ff6259 0%,#ef4444 58%,#c81e1e 100%)'},
    {id:'privacy',icon:'lock',bg:'linear-gradient(155deg,#5a5a60 0%,#3a3a40 58%,#222226 100%)'},
    {id:'permissions',icon:'shield',bg:'linear-gradient(155deg,#fb923c 0%,#ea580c 58%,#c2410c 100%)'},
  ],
  [
    {id:'about',icon:'info',bg:'linear-gradient(155deg,#787a82 0%,#52545c 58%,#36383e 100%)'},
  ],
];
const SET_SEARCH_INDEX=[
  {tab:'general',id:'gen-eng'},
  {tab:'general',id:'gen-start'},
  {tab:'general',id:'gen-dl'},
  {tab:'general',id:'gen-lang'},
  {tab:'general',id:'gen-kbd'},
  {tab:'appearance',id:'app-theme'},
  {tab:'appearance',id:'app-wall'},
  {tab:'appearance',id:'desk-dock'},
  {tab:'appearance',id:'desk-widgets'},
  {tab:'browser',id:'net-proxy'},
  {tab:'browser',id:'net-dns'},
  {tab:'browser',id:'net-https'},
  {tab:'browser',id:'br-sleep'},
  {tab:'browser',id:'br-sites'},
  {tab:'browser',id:'br-kernel'},
  {tab:'extensions',id:'ext-mgr'},
  {tab:'ai',sub:'ai-agent',id:'ai-agent'},
  {tab:'ai',sub:'ai-mcp',id:'ai-mcp'},
  {tab:'ai',sub:'ai-muse',id:'ai-muse'},
  {tab:'ai',sub:'ai-win-mgr',id:'ai-win-mgr'},
  {tab:'notifications',id:'not-global'},
  {tab:'notifications',id:'not-sites'},
  {tab:'privacy',sub:'privacy-profiles',id:'priv-aiperms'},
  {tab:'privacy',sub:'privacy-ai-audit',id:'priv-audit'},
  {tab:'privacy',id:'priv-data'},
  {tab:'privacy',id:'priv-perms'},
  {tab:'privacy',id:'priv-pwd'},
  {tab:'privacy',id:'priv-pin'},
  {tab:'permissions',id:'perm-lan'},
  {tab:'permissions',id:'perm-sys'},
  {tab:'about',id:'about-panvo'},
];
function setTabLabel(id,fallback){
  const k='settings.tabs.'+id;
  if(typeof t==='function'){
    const v=t(k);
    if(v&&v!==k)return v;
  }
  return fallback||id;
}
function getSettingsPageTitle(){
  if(setSearchQuery.trim())return t('settings.searchResults');
  if(setSubPage){
    if(setSubPage==='general-engines')return t('settings.general.customEnginesTitle');
    if(setSubPage==='general-shortcuts')return t('settings.shortcuts.manageTitle');
    if(setSubPage==='browser-whitelist')return t('settings.browser.whitelistTitle');
    if(setSubPage==='browser-sites')return t('settings.browser.sitesTitle');
    if(setSubPage==='ai-agent')return t('agent.configTitle');
    if(setSubPage==='ai-mcp')return t('settings.ai.mcpSubTitle');
    if(setSubPage==='ai-muse')return t('settings.muse.title');
    if(setSubPage==='ai-win-mgr')return t('settings.ai.winMgrTitle');
    if(setSubPage==='ai-windows')return t('settings.ai.activeWindowsTitle');
    if(setSubPage==='ai-clients')return t('settings.ai.clientsTitle');
    if(setSubPage==='notify-sites')return t('settings.notifications.sitesTitle');
    if(setSubPage==='privacy-sites')return t('settings.privacy.sitesTitle');
    if(setSubPage==='privacy-passwords')return t('settings.privacy.passwordsTitle');
    if(setSubPage==='privacy-profiles')return t('settings.privacy.profilesTitle');
    if(setSubPage==='privacy-ai-audit')return t('settings.privacy.auditTitle');
    if(setSubPage==='privacy-ai-perms'){
      const aiProf=aiPermProfileId&&typeof findProfile==='function'?findProfile(aiPermProfileId):null;
      return aiProf?t('settings.aiPerms.titleScoped',{name:aiProf.name}):t('settings.aiPerms.title');
    }
  }
  if(setTab==='network')return setTabLabel('browser');
  if(setTab==='appearance'||setTab==='wallpaper'||setTab==='desktop')return setTabLabel('appearance');
  return setTabLabel(setTab);
}
function settingsHTML(){
  const sideHTML=SET_GROUPS.map(grp=>grp.map(it=>
    `<div class="setitem ${(setTab===it.id||(it.id==='appearance'&&(setTab==='wallpaper'||setTab==='desktop'))||(it.id==='browser'&&setTab==='network'))?'on':''}" data-tab="${it.id}">
      <span class="set-ic${it.light?' is-light':''}" style="background:${it.bg}${it.fg?';color:'+it.fg:''}">${svg(it.icon,13)}</span>
      <span>${esc(setTabLabel(it.id))}</span>
    </div>`
  ).join('')).join('<div class="set-sep"></div>');
  return `<div class="settings">
   <div class="setside">
     <div class="me" id="set-me" title="${esc(t('app.aboutPanvo'))}">${tileHTML('Panvo',null,'app-window')}<div><b>Panvo</b><small>${esc(t('app.subtitle'))}</small></div></div>
     <div class="set-search">${svg('search',13)}<input id="set-q" value="${esc(setSearchQuery)}" placeholder="${esc(t('settings.searchPlaceholder'))}"></div>
     ${sideHTML}
   </div>
   <div class="setmain-col">
     <div class="set-nav-bar" id="set-nav-bar">
       <div class="set-nav-pill" role="group">
         <button type="button" class="set-nav-btn" id="set-nav-back" title="${esc(t('settings.shortcuts.items.back'))}" aria-label="${esc(t('settings.shortcuts.items.back'))}" disabled>${svg('chevron-left',16)}</button>
         <button type="button" class="set-nav-btn" id="set-nav-fwd" title="${esc(t('settings.shortcuts.items.forward'))}" aria-label="${esc(t('settings.shortcuts.items.forward'))}" disabled>${svg('chevron-right',16)}</button>
       </div>
       <h3 class="set-nav-title" id="set-nav-title">${esc(getSettingsPageTitle())}</h3>
       <span class="set-nav-meta" id="set-nav-meta"></span>
     </div>
     <div class="setmain" id="setmain"><div class="set-inner setmain-anim">${settingsPane()}</div></div>
   </div>
  </div>`;
}
function setSubHeader(){
  return '';
}
function settingsPane(){
  const s=store.settings;
  const q=setSearchQuery.trim().toLowerCase();
  if(q){
    const hits=SET_SEARCH_INDEX.map(it=>{
      const title=t(`settings.searchIndex.${it.id}.title`);
      const desc=t(`settings.searchIndex.${it.id}.desc`);
      const kw=t(`settings.searchIndex.${it.id}.kw`);
      return {...it,title,desc,kw};
    }).filter(it=>it.title.toLowerCase().includes(q)||it.desc.toLowerCase().includes(q)||it.kw.toLowerCase().includes(q));
    return `
      ${hits.length?`<div class="set-sres">${hits.map(it=>{
        const meta=SET_GROUPS.flat().find(g=>g.id===it.tab);
        return `<div class="set-srow" data-jump="${it.tab}"${it.sub?` data-jump-sub="${it.sub}"`:''}>
          <span class="set-ic${meta?.light?' is-light':''}" style="width:26px;height:26px;border-radius:7.5px;display:flex;align-items:center;justify-content:center;color:${meta?.fg||'#fff'};background:${meta?.bg||'linear-gradient(155deg,#9a9ca2,#6e7076)'}">${svg(meta?.icon||'settings',14)}</span>
          <span class="set-lbl" style="font-weight:500">${esc(it.title)}</span>
          <span class="set-val">${esc(setTabLabel(it.tab))}</span>
          <span class="chev">${svg('chevron-right',14)}</span>
        </div>`;
      }).join('')}</div>`:`<div class="setgroup"><div class="setrow" style="justify-content:center;color:var(--muted)">${esc(t('settings.noSearchMatch',{query:setSearchQuery}))}</div></div>`}`;
  }

  if(setTab==='general'){
    const pubCount=(store.bookmarks||[]).filter(b=>!b.private).length;
    const allEngs=getAllEngines(),curEngId=getActiveEngine().id;
    const customEngs=Array.isArray(s.customEngines)?s.customEngines:[];
    if(setSubPage==='general-engines'){
      return `${setSubHeader(setTabLabel('general'),t('settings.general.customEnginesTitle'))}
        <div class="set-sec">${esc(t('settings.general.addedEngines'))}</div>
        <div class="setgroup">
          ${customEngs.length?customEngs.map(en=>`
            <div class="setrow">
              <span class="set-lbl">${esc(en.name)}</span>
              <div class="sp"></div>
              <div class="set-ctl">
                ${en.id===curEngId?`<span class="perm-st ok">${esc(t('settings.general.currentDefault'))}</span>`:''}
                <select class="set-sel" data-eng-act="${esc(en.id)}" data-gs-action="1">
                  <option value="">${esc(t('settings.general.actionPlaceholder'))}</option>
                  ${en.id===curEngId?'':`<option value="default">${esc(t('settings.general.setDefault'))}</option>`}
                  <option value="delete">${esc(t('settings.general.deleteEngine'))}</option>
                </select>
              </div>
            </div>`).join(''):`<div class="setrow" style="color:var(--muted)">${esc(t('settings.general.noCustomEngines'))}</div>`}
        </div>
        <div class="set-sec">${esc(t('settings.general.addNewEngine'))}</div>
        <div class="setgroup">
          <div class="set-eng-add">
            <input class="set-in" id="set-eng-name" placeholder="${esc(t('settings.general.engineNamePlaceholder'))}" style="width:140px">
            <input class="set-in" id="set-eng-url" placeholder="${esc(t('settings.general.engineUrlPlaceholder'))}" style="flex:1;min-width:180px">
            <button class="btn pri sm" id="set-eng-addbtn">${esc(t('settings.general.addEngineBtn'))}</button>
          </div>
        </div>`;
    }
    if(setSubPage==='general-shortcuts'){
      return `${setSubHeader(setTabLabel('general'),t('settings.shortcuts.manageTitle'))}
        <div class="set-sec">${esc(t('settings.shortcuts.listSec'))}</div>
        <div class="setgroup">
          <div class="set-kbd-grid" id="set-kbd-grid">
            ${SHORTCUT_DEFS.map(([id,labelKey,def])=>{
              const val=(s.shortcuts&&s.shortcuts[id])||def;
              return `<div class="set-kbd" data-sc-id="${id}" title="${esc(t('settings.shortcuts.recordHint'))}"><span>${esc(t(labelKey))}</span><kbd>${esc(formatAccelDisplay(val))}</kbd></div>`;
            }).join('')}
          </div>
          <div class="setrow">
            <span class="set-lbl" id="set-kbd-status">${esc(t('settings.shortcuts.maintenance'))}</span>
            <div class="sp"></div>
            <div class="set-ctl">
              <select class="set-sel" id="set-kbd-act" data-gs-action="1">
                <option value="">${esc(t('settings.shortcuts.chooseAction'))}</option>
                <option value="check">${esc(t('settings.shortcuts.checkConflict'))}</option>
                <option value="reset">${esc(t('settings.shortcuts.resetAll'))}</option>
              </select>
            </div>
          </div>
        </div>`;
    }
    return `<div class="set-sec">${esc(t('settings.general.secSearchEngine'))}</div>
      <div class="setgroup">
        <div class="setrow">
          <span class="set-lbl">${esc(t('settings.general.defaultSearchEngine'))}</span><div class="sp"></div>
          <div class="set-ctl">
            <select class="set-sel" id="set-eng-sel">
              ${allEngs.map(en=>`<option value="${esc(en.id)}"${en.id===curEngId?' selected':''}>${esc(en.name)}</option>`).join('')}
            </select>
          </div>
        </div>
        <div class="setrow link" data-sub="general-engines">
          <span class="set-lbl">${esc(t('settings.general.customEnginesTitle'))}</span><div class="sp"></div>
          <div class="set-ctl"><span class="set-val">${esc(t('settings.general.countItems',{count:customEngs.length}))}</span><span class="chev">${svg('chevron-right',15)}</span></div>
        </div>
      </div>
      <div class="set-sec">${esc(t('settings.general.secStartupMode'))}</div>
      <div class="setgroup">
        <div class="setrow">
          <span class="set-lbl">${esc(t('settings.general.startupBehavior'))}</span><div class="sp"></div>
          <div class="set-ctl">
            <select class="set-sel" id="set-startup">
              <option value="blank"${(s.startupBehavior||'blank')==='blank'?' selected':''}>${esc(t('settings.general.startupBlank'))}</option>
              <option value="restore"${s.startupBehavior==='restore'?' selected':''}>${esc(t('settings.general.startupRestore'))}</option>
              <option value="workspace"${s.startupBehavior==='workspace'?' selected':''}>${esc(t('settings.general.startupWorkspace'))}</option>
            </select>
          </div>
        </div>
        ${s.startupBehavior==='workspace'?`
        <div class="setrow">
          <span class="set-lbl">${esc(t('settings.general.startupWorkspaceSuite'))}</span><div class="sp"></div>
          <div class="set-ctl">
            <select class="set-sel" id="set-startup-ws">
              ${getWorkspaceGroups().map(g=>`<option value="${esc(g.id)}"${(s.startupWorkspaceId||getWorkspaceGroups()[0]?.id)===g.id?' selected':''}>${esc(g.name)} (${g.sites.length})</option>`).join('')}
            </select>
          </div>
        </div>`:''}
        ${_isWinPlatform?`
        <div class="setrow">
          <span class="set-lbl">${esc(t('settings.general.winCloseAction'))}</span><div class="sp"></div>
          <div class="set-ctl">
            <select class="set-sel" id="set-win-close-action">
              <option value="ask"${(!s.winCloseAction||s.winCloseAction==='ask')?' selected':''}>${esc(t('settings.general.winCloseAsk'))}</option>
              <option value="tray"${s.winCloseAction==='tray'?' selected':''}>${esc(t('settings.general.winCloseTray'))}</option>
              <option value="quit"${s.winCloseAction==='quit'?' selected':''}>${esc(t('settings.general.winCloseQuit'))}</option>
            </select>
          </div>
        </div>`:''}
        <div class="setrow">
          <span class="set-lbl">${esc(t('settings.general.newWindowPage'))}</span><div class="sp"></div>
          <div class="set-ctl">
            <select class="set-sel" id="set-newwin">
              <option value="newtab"${(!s.newWindowBehavior||s.newWindowBehavior==='newtab')?' selected':''}>${esc(t('settings.general.newWindowNewtab'))}</option>
              <option value="search"${s.newWindowBehavior==='search'?' selected':''}>${esc(t('settings.general.newWindowSearch'))}</option>
              <option value="custom"${s.newWindowBehavior==='custom'?' selected':''}>${esc(t('settings.general.newWindowCustom'))}</option>
            </select>
          </div>
        </div>
        ${s.newWindowBehavior==='custom'?`
        <div class="setrow">
          <span class="set-lbl">${esc(t('settings.general.newWindowUrl'))}</span><div class="sp"></div>
          <div class="set-ctl">
            <input class="set-in" id="set-newwin-url" style="width:220px" placeholder="${esc(t('settings.general.newWindowUrlPlaceholder'))}" value="${esc(s.newWindowUrl||'')}">
          </div>
        </div>`:''}
        <div class="setrow">
          <span class="set-lbl">${esc(t('settings.general.defaultBrowseMode'))}</span><div class="sp"></div>
          <div class="set-ctl">
            <select class="set-sel" id="set-def-mode">
              <option value="auto"${s.defaultBrowseMode==='auto'?' selected':''}>${esc(t('settings.general.modeAuto'))}</option>
              <option value="desktop"${(!s.defaultBrowseMode||s.defaultBrowseMode==='desktop')?' selected':''}>${esc(t('settings.general.modeDesktop'))}</option>
              <option value="mobile"${s.defaultBrowseMode==='mobile'?' selected':''}>${esc(t('settings.general.modeMobile'))}</option>
            </select>
          </div>
        </div>
        <div class="setrow">
          <span class="set-lbl">${esc(t('settings.general.mobileWidthThreshold'))}</span><div class="sp"></div>
          <div class="set-ctl">
            <input type="range" id="set-auto-w" min="460" max="720" step="10" value="${s.autoMobileWidth||560}" style="width:130px">
            <span id="set-auto-w-v" class="set-val" style="width:42px;text-align:right;font-variant-numeric:tabular-nums">${s.autoMobileWidth||560}px</span>
          </div>
        </div>
        <div class="setrow">
          <span class="set-lbl">${esc(t('settings.general.systemDefaultBrowser'))}</span><div class="sp"></div>
          <div class="set-ctl">
            <span class="set-val" id="set-defbr-txt">${esc(t('common.checking'))}</span>
            <button class="btn sm" id="set-defbr-btn">${esc(t('settings.general.setAsDefault'))}</button>
          </div>
        </div>
      </div>
      <div class="set-sec">${esc(t('settings.general.secDownloads'))}</div>
      <div class="setgroup">
        <div class="setrow">
          <span class="set-lbl">${esc(t('settings.general.downloadLocation'))}</span><div class="sp"></div>
          <div class="set-ctl">
            <span class="set-val" id="set-dl-path">${esc(s.downloadDir||'~/Downloads')}</span>
            <select class="set-sel" id="set-dl-act" data-gs-action="1">
              <option value="">${esc(t('settings.general.dirActions'))}</option>
              <option value="pick">${esc(t('settings.general.changeDownloadDir'))}</option>
              <option value="open">${esc(api?.platform==='win32'?t('settings.general.openInExplorer'):t('settings.general.openInFinder'))}</option>
            </select>
          </div>
        </div>
        <div class="setrow">
          <span class="set-lbl">${esc(t('settings.general.downloadAsk'))}</span><div class="sp"></div>
          <div class="set-ctl"><div class="gswitch ${s.downloadAsk?'on':''}" id="sw-dl-ask" role="switch" aria-checked="${!!s.downloadAsk}"><i></i></div></div>
        </div>
      </div>
      <div class="set-sec">${esc(t('settings.general.languageAndFonts'))}</div>
      <div class="setgroup">
        <div class="setrow">
          <span class="set-lbl">${esc(t('settings.general.interfaceLanguage'))}</span><div class="sp"></div>
          <div class="set-ctl">
            <select class="set-sel" id="set-lang">
              <option value="system"${(!s.language||s.language==='system')?' selected':''}>${esc(t('settings.general.langSystem'))}</option>
              <option value="zh-CN"${s.language==='zh-CN'?' selected':''}>${esc(t('settings.general.langZhCN'))}</option>
              <option value="zh-TW"${s.language==='zh-TW'?' selected':''}>${esc(t('settings.general.langZhTW'))}</option>
              <option value="en-US"${s.language==='en-US'?' selected':''}>${esc(t('settings.general.langEnUS'))}</option>
            </select>
          </div>
        </div>
        <div class="setrow" id="set-lang-restart-row" style="display:none;background:rgba(0,122,255,.06)">
          <span class="set-lbl" style="font-size:12px;color:var(--muted)">${esc(t('settings.general.langLiveApplied'))}</span><div class="sp"></div>
          <div class="set-ctl"><button class="btn sm" id="set-lang-relaunch">${esc(t('settings.general.restartNow'))}</button></div>
        </div>
        <div class="setrow">
          <span class="set-lbl">${esc(t('settings.general.defaultWebFont'))}</span><div class="sp"></div>
          <div class="set-ctl">
            <select class="set-sel" id="set-font-family">
              <option value="system"${(!s.fontFamily||s.fontFamily==='system')?' selected':''}>${esc(t('settings.general.fontSystem'))}</option>
              <option value="-apple-system, 'PingFang SC', sans-serif"${s.fontFamily==="-apple-system, 'PingFang SC', sans-serif"?' selected':''}>${esc(t('settings.general.fontSans'))}</option>
              <option value="'Songti SC', Georgia, serif"${s.fontFamily==="'Songti SC', Georgia, serif"?' selected':''}>${esc(t('settings.general.fontSerif'))}</option>
              <option value="'SF Mono', Menlo, monospace"${s.fontFamily==="'SF Mono', Menlo, monospace"?' selected':''}>${esc(t('settings.general.fontMono'))}</option>
            </select>
          </div>
        </div>
        <div class="setrow">
          <span class="set-lbl">${esc(t('settings.general.defaultFontSize'))}</span><div class="sp"></div>
          <div class="set-ctl">
            <input type="range" id="set-font-size" min="13" max="22" value="${s.fontSize||16}" style="width:130px">
            <span id="set-font-size-v" class="set-val" style="width:36px;text-align:right;font-variant-numeric:tabular-nums">${s.fontSize||16}px</span>
          </div>
        </div>
      </div>
      ${_isMacPlatform?`
      <div class="set-sec">${esc(t('settings.general.secTrackpadGestures'))}</div>
      <div class="setgroup">
        <div class="setrow">
          <div class="set-lbl-col">
            <span class="set-lbl">${esc(t('settings.general.macSwipeNavLabel'))}</span>
            <span class="set-sub">${esc(t('settings.general.macSwipeNavSub'))}</span>
          </div><div class="sp"></div>
          <div class="set-ctl"><div class="gswitch ${s.macSwipeNav!==false?'on':''}" id="sw-mac-swipe-nav" role="switch" aria-checked="${s.macSwipeNav!==false}"><i></i></div></div>
        </div>
        <div class="setrow">
          <div class="set-lbl-col">
            <span class="set-lbl">${esc(t('settings.general.macThreeFingerLabel'))}</span>
            <span class="set-sub">${esc(t('settings.general.macThreeFingerSub'))}</span>
          </div><div class="sp"></div>
          <div class="set-ctl">
            <select class="set-sel" id="set-mac-three-swipe">
              <option value="switch-window"${(!s.macThreeFingerSwipe||s.macThreeFingerSwipe==='switch-window')?' selected':''}>${esc(t('settings.general.macThreeFingerSwitch'))}</option>
              <option value="history"${s.macThreeFingerSwipe==='history'?' selected':''}>${esc(t('settings.general.macThreeFingerHistory'))}</option>
              <option value="off"${s.macThreeFingerSwipe==='off'?' selected':''}>${esc(t('settings.general.macThreeFingerOff'))}</option>
            </select>
          </div>
        </div>
        <div class="setrow">
          <div class="set-lbl-col">
            <span class="set-lbl">${esc(t('settings.general.macAxRowLabel'))}</span>
            <span class="set-sub">${esc(t('settings.general.macAxRowSub'))}</span>
          </div><div class="sp"></div>
          <div class="set-ctl">
            <span class="perm-st sys" id="pst-mac-ax">${esc(t('common.checking'))}</span>
            <button type="button" class="btn sm pri" id="btn-mac-ax-enable">${esc(t('settings.general.macAxEnableBtn'))}</button>
          </div>
        </div>
      </div>`:''}
      <div class="set-sec">${esc(t('settings.general.secDataShortcuts'))}</div>
      <div class="setgroup">
        <div class="setrow link" id="set-open-lp">
          <span class="set-lbl">${esc(t('settings.general.bookmarkedSites'))}</span><div class="sp"></div>
          <div class="set-ctl"><span class="chev">${svg('chevron-right',15)}</span></div>
        </div>
        <div class="setrow link" id="set-open-hist">
          <span class="set-lbl">${esc(t('settings.general.browsingHistory'))}</span><div class="sp"></div>
          <div class="set-ctl"><span class="chev">${svg('chevron-right',15)}</span></div>
        </div>
        <div class="setrow link" data-sub="general-shortcuts">
          <span class="set-lbl">${esc(t('settings.general.customShortcuts'))}</span><div class="sp"></div>
          <div class="set-ctl"><span class="chev">${svg('chevron-right',15)}</span></div>
        </div>
      </div>`;
  }

  if(setTab==='appearance'||setTab==='wallpaper'||setTab==='desktop'){
    const th=s.theme||'system';
    const ds=Math.min(64,Math.max(36,s.dockSize||48));
    const cw=String(s.customWallpaper||'');
    const isBuiltin=cw.startsWith('builtin:');
    const curBuiltinId=isBuiltin?cw.slice(8):'';
    const curBuiltin=isBuiltin?findPanvoWallpaper(curBuiltinId):null;
    const isRemote=/^https?:\/\//i.test(cw);
    const hasCustom=!!cw&&!isBuiltin;
    const thumbSrc=curBuiltin?panvoWallpaperDataUri(curBuiltin.id):(hasCustom?cw:(bingWall?.src||''));
    const curTitle=curBuiltin?curBuiltin.name:(isRemote?t('settings.appearance.customNetWallpaper'):(hasCustom?t('settings.appearance.localCustomWallpaper'):(bingWall?.title||t('settings.appearance.bingDailyWallpaper'))));
    return `<div class="set-sec">${esc(t('settings.appearance.secDayNight'))}</div>
      <div class="setgroup">
        <div class="theme-cards" id="theme-cards">
          <div class="theme-card ${th==='light'?'on':''}" data-v="light"><div class="tc-prev tc-light"><div class="tc-win"></div><div class="tc-dock"></div></div><span>${esc(t('settings.appearance.light'))}</span></div>
          <div class="theme-card ${th==='dark'?'on':''}" data-v="dark"><div class="tc-prev tc-dark"><div class="tc-win"></div><div class="tc-dock"></div></div><span>${esc(t('settings.appearance.dark'))}</span></div>
          <div class="theme-card ${th==='system'?'on':''}" data-v="system"><div class="tc-prev tc-auto"><div class="tc-win"></div><div class="tc-dock"></div></div><span>${esc(t('common.followSystem'))}</span></div>
        </div>
      </div>
      <div class="set-sec">${esc(t('settings.appearance.secCurrentWallpaper'))}</div>
      <div class="setgroup">
        <div class="setrow">
          <div class="wall-card" style="padding:4px 0;flex:1;align-items:center">
            <div class="wall-thumb" id="bing-thumb" style="${thumbSrc?`background-image:url('${esc(thumbSrc)}')`:''}"></div>
            <div class="wall-meta" style="display:flex;align-items:center;justify-content:space-between;gap:12px">
              <b id="bing-title" style="font-size:13.5px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(curTitle)}</b>
              <div class="set-ctl">
                <select class="set-sel" id="wall-act" data-gs-action="1">
                  <option value="">${esc(t('settings.appearance.changeWallpaper'))}</option>
                  <option value="next">${esc(t('settings.appearance.nextBingWallpaper'))}</option>
                  <option value="today">${esc(t('settings.appearance.restoreTodayBing'))}</option>
                  <option value="local">${esc(t('settings.appearance.chooseLocalImage'))}</option>
                </select>
              </div>
            </div>
          </div>
        </div>
      </div>
      <div class="set-sec">${esc(t('settings.appearance.secBuiltinWallpapers'))}</div>
      <div class="setgroup">
        <div class="wall-gallery">
          ${PANVO_WALLPAPERS.map(w=>`
            <div class="wall-opt${curBuiltinId===w.id?' on':''}" data-panvo-wall="${w.id}">
              <div class="wo-img" style="background-image:url('${esc(panvoWallpaperDataUri(w.id))}')"></div>
              <div class="wo-meta"><span>${esc(w.name)}</span></div>
            </div>`).join('')}
        </div>
      </div>
      <div class="set-sec">${esc(t('settings.desktop.secDock'))}</div>
      <div class="setgroup">
        <div class="setrow">
          <span class="set-lbl">${esc(t('settings.desktop.dockIconSize'))}</span><div class="sp"></div>
          <div class="set-ctl">
            <div class="set-range-wrap">
              <span class="set-range-end">${esc(t('settings.desktop.sizeSmall'))}</span>
              <input type="range" id="dock-size" min="36" max="64" value="${ds}" style="width:140px">
              <span class="set-range-end">${esc(t('settings.desktop.sizeLarge'))}</span>
            </div>
          </div>
        </div>
      </div>
      <div class="set-sec">${esc(t('settings.desktop.secGridWidgets'))}</div>
      <div class="setgroup">
        <div class="setrow link" id="set-open-widgets">
          <span class="set-lbl">${esc(t('settings.desktop.manageWidgets'))}</span><div class="sp"></div>
          <div class="set-ctl"><span class="chev">${svg('chevron-right',15)}</span></div>
        </div>
        <div class="setrow">
          <span class="set-lbl">${esc(t('settings.desktop.desktopLayout'))}</span><div class="sp"></div>
          <div class="set-ctl">
            <select class="set-sel" id="set-desk-act" data-gs-action="1">
              <option value="">${esc(t('settings.desktop.layoutActionPlaceholder'))}</option>
              <option value="reset">${esc(t('settings.desktop.resetDefaultLayout'))}</option>
              <option value="clear">${esc(t('settings.desktop.clearDesktop'))}</option>
            </select>
          </div>
        </div>
      </div>`;
  }

  if(setTab==='browser'||setTab==='network'){
    const dnsMode=String(s.secureDnsMode||'system');
    const httpsFirstOn=s.httpsFirst!==false;
    const spEntries=Object.entries(store.sitePrefs||{}).filter(([k,p])=>{
      if(!k||!p)return false;
      return (p.browseMode&&p.browseMode!=='desktop')||(p.proxyMode&&p.proxyMode!=='auto')||(p.zoom&&Math.abs(p.zoom-1)>=0.02)||p.muted||p.incognito||p.rememberLastUrl;
    });
    const wlList=[...new Set(String(s.tabSleepWhitelist||'').split(/[,，\s]+/).map(x=>x.trim().toLowerCase()).filter(Boolean))];
    const badgeOf=p=>{
      const tags=[];
      if(p.browseMode==='auto')tags.push(`<span class="perm-st ok">${esc(t('settings.browser.badgeAuto'))}</span>`);
      else if(p.browseMode==='mobile')tags.push(`<span class="perm-st sys">${esc(t('settings.browser.badgeMobile'))}</span>`);
      else if(p.browseMode==='reader')tags.push(`<span class="perm-st warn">${esc(t('settings.browser.badgeReader'))}</span>`);
      if(p.proxyMode==='direct')tags.push(`<span class="perm-st ok">${esc(t('settings.browser.badgeDirect'))}</span>`);
      else if(p.proxyMode==='proxy')tags.push(`<span class="perm-st warn">${esc(t('settings.browser.badgeProxy'))}</span>`);
      if(p.zoom&&Math.abs(p.zoom-1)>=0.02)tags.push(`<span class="perm-st sys">${Math.round(p.zoom*100)}%</span>`);
      if(p.muted)tags.push(`<span class="perm-st sys">${esc(t('settings.browser.badgeMuted'))}</span>`);
      if(p.incognito)tags.push(`<span class="perm-st err">${esc(t('settings.browser.badgeIncognito'))}</span>`);
      return tags.join(' ');
    };
    if(setSubPage==='browser-whitelist'){
      return `${setSubHeader(setTabLabel('browser'),t('settings.browser.whitelistTitle'))}
        <div class="set-sec">${esc(t('settings.browser.secAddDomain'))}</div>
        <div class="setgroup">
          <div class="set-eng-add">
            <input class="set-in" id="in-sleep-add" placeholder="${esc(t('settings.browser.addDomainPlaceholder'))}" style="flex:1;min-width:180px">
            <button class="btn pri sm" id="btn-sleep-add">${esc(t('settings.browser.addDomainBtn'))}</button>
          </div>
          <div class="setrow">
            <span class="set-lbl">${esc(t('settings.browser.mailPresetLabel'))}</span><div class="sp"></div>
            <div class="set-ctl"><button class="btn sm" id="btn-sleep-mail-preset">${esc(t('settings.browser.mailPresetBtn'))}</button></div>
          </div>
        </div>
        <div class="set-sec">${esc(t('settings.browser.secWhitelistCount',{count:wlList.length}))}</div>
        <div class="setgroup">
          <div class="wl-tags" id="sleep-wl-tags" style="padding:12px 15px">
            ${wlList.length?wlList.map(d=>`<span class="wl-tag"><span>${esc(d)}</span><button type="button" data-rm-wl="${esc(d)}" title="${esc(t('settings.browser.removeTitle'))}">×</button></span>`).join(''):`<span style="font-size:12.5px;color:var(--muted)">${esc(t('settings.browser.noWhitelistDomains'))}</span>`}
          </div>
        </div>`;
    }
    if(setSubPage==='browser-sites'){
      return `${setSubHeader(setTabLabel('browser'),t('settings.browser.sitesTitle'))}
        <div class="set-sec">${esc(t('settings.browser.secCustomSitesCount',{count:spEntries.length}))}</div>
        <div class="setgroup">
          ${spEntries.length?spEntries.map(([k,p])=>`
            <div class="setrow">
              <span class="set-lbl">${esc(k)}</span>
              <div class="sp"></div>
              <div class="set-ctl">
                ${badgeOf(p)}
                <button class="btn sm" data-reset-sp="${esc(k)}">${esc(t('settings.browser.resetBtn'))}</button>
              </div>
            </div>`).join(''):`<div class="setrow" style="color:var(--muted)">${esc(t('settings.browser.noCustomSites'))}</div>`}
          ${spEntries.length?`<div class="setrow"><span class="set-lbl">${esc(t('settings.browser.resetAllSitesLabel'))}</span><div class="sp"></div><div class="set-ctl"><button class="btn danger sm" id="btn-reset-all-sp">${esc(t('settings.browser.resetAllSitesBtn'))}</button></div></div>`:''}
        </div>`;
    }
    const sleepCnt=winState.filter(x=>x.sleeping).length;
    return `<div class="set-sec">${esc(t('settings.browser.secPerf'))}</div>
      <div class="setgroup">
        <div class="setrow">
          <div class="set-lbl-col">
            <span class="set-lbl">${esc(t('settings.browser.autoSleep'))}</span>
            <span class="set-sub">${esc(t('settings.browser.sleepingSubtitle',{count:sleepCnt}))}</span>
          </div><div class="sp"></div>
          <div class="set-ctl">
            <div class="gswitch ${s.tabSleepEnabled!==false?'on':''}" id="sw-sleep" role="switch" aria-checked="${s.tabSleepEnabled!==false}"><i></i></div>
          </div>
        </div>
        <div class="setrow">
          <div class="set-lbl-col">
            <span class="set-lbl">${esc(t('settings.browser.memorySaver'))}</span>
            <span class="set-sub">${esc(t('settings.browser.memorySaverSub'))}</span>
          </div><div class="sp"></div>
          <div class="set-ctl">
            <div class="gswitch ${s.memorySaverMode?'on':''}" id="sw-mem-saver" role="switch" aria-checked="${!!s.memorySaverMode}"><i></i></div>
          </div>
        </div>
        <div class="setrow">
          <span class="set-lbl">${esc(t('settings.browser.idleSleepTime'))}</span><div class="sp"></div>
          <div class="set-ctl">
            <select class="set-sel" id="set-sleep-min">
              <option value="15"${Number(s.tabSleepMinutes)===15?' selected':''}>${esc(t('settings.browser.min15'))}</option>
              <option value="30"${(!s.tabSleepMinutes||Number(s.tabSleepMinutes)===30)?' selected':''}>${esc(t('settings.browser.min30'))}</option>
              <option value="60"${Number(s.tabSleepMinutes)===60?' selected':''}>${esc(t('settings.browser.min60'))}</option>
              <option value="120"${Number(s.tabSleepMinutes)===120?' selected':''}>${esc(t('settings.browser.hour2'))}</option>
            </select>
          </div>
        </div>
        <div class="setrow link" data-sub="browser-whitelist">
          <span class="set-lbl">${esc(t('settings.browser.whitelistTitle'))}</span><div class="sp"></div>
          <div class="set-ctl"><span class="set-val">${esc(t('settings.general.countItems',{count:wlList.length}))}</span><span class="chev">${svg('chevron-right',15)}</span></div>
        </div>
        <div class="setrow">
          <span class="set-lbl">${esc(t('settings.browser.preloadFrequent'))}</span><div class="sp"></div>
          <div class="set-ctl"><div class="gswitch ${s.perfPreconnect!==false?'on':''}" id="sw-preconnect" role="switch" aria-checked="${s.perfPreconnect!==false}"><i></i></div></div>
        </div>
      </div>
      <div class="set-sec">${esc(t('settings.browser.secSiteCache'))}</div>
      <div class="setgroup">
        <div class="setrow link" data-sub="browser-sites">
          <span class="set-lbl">${esc(t('settings.browser.sitesTitle'))}</span><div class="sp"></div>
          <div class="set-ctl"><span class="set-val">${esc(t('settings.general.countItems',{count:spEntries.length}))}</span><span class="chev">${svg('chevron-right',15)}</span></div>
        </div>
        <div class="setrow">
          <span class="set-lbl">${esc(t('settings.browser.diskCache'))}</span><div class="sp"></div>
          <div class="set-ctl">
            <span class="set-val" id="br-cache-size"></span>
            <button class="btn sm" id="btn-clear-cache">${esc(t('settings.browser.clearCacheBtn'))}</button>
          </div>
        </div>
      </div>
      <div class="set-sec">${esc(t('settings.network.proxySection'))}</div>
      <div class="setgroup">
        <div class="setrow">
          <div class="set-lbl-col" style="flex:1 1 180px;min-width:0">
            <span class="set-lbl">${esc(t('settings.network.currentProxyStatus'))}</span>
            <span class="set-sub" id="proxy-status-txt" style="white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(t('common.checking'))}</span>
          </div>
          <div class="set-ctl">
            <button class="btn sm" id="btn-proxy-ref">${esc(t('settings.network.recheck'))}</button>
            <button class="btn sm" id="btn-sys-net">${esc(t('settings.network.systemNetworkSettings'))}</button>
          </div>
        </div>
        <div class="setrow">
          <div class="set-lbl-col">
            <span class="set-lbl">${esc(t('settings.network.customProxyAddress'))}</span>
            <span class="set-sub">${esc(t('settings.network.customProxySubtitle'))}</span>
          </div><div class="sp"></div>
          <div class="set-ctl">
            <input class="set-in" id="in-customproxy" value="${esc(s.customProxy||'')}" placeholder="${esc(t('settings.network.customProxyExample'))}" style="width:240px">
          </div>
        </div>
      </div>
      <div class="set-sec">${esc(t('settings.network.securitySection'))}</div>
      <div class="setgroup">
        <div class="setrow">
          <span class="set-lbl">${esc(t('settings.network.secureDns'))}</span><div class="sp"></div>
          <div class="set-ctl">
            <select class="set-sel" id="set-dns-mode">
              <option value="system"${dnsMode==='system'?' selected':''}>${esc(t('settings.network.dnsSystem'))}</option>
              <option value="alidns"${dnsMode==='alidns'?' selected':''}>${esc(t('settings.network.dnsAli'))}</option>
              <option value="dnspod"${dnsMode==='dnspod'?' selected':''}>${esc(t('settings.network.dnsDnspod'))}</option>
              <option value="cloudflare"${dnsMode==='cloudflare'?' selected':''}>${esc(t('settings.network.dnsCloudflare'))}</option>
              <option value="custom"${dnsMode==='custom'?' selected':''}>${esc(t('settings.network.dnsCustom'))}</option>
            </select>
          </div>
        </div>
        ${dnsMode==='custom'?`
        <div class="setrow">
          <span class="set-lbl">${esc(t('settings.network.customDohUrl'))}</span><div class="sp"></div>
          <div class="set-ctl">
            <input class="set-in" id="in-dns-custom" value="${esc(s.secureDnsCustomUrl||'')}" placeholder="https://dns.alidns.com/dns-query" style="width:260px">
          </div>
        </div>`:''}
        <div class="setrow">
          <span class="set-lbl">${esc(t('settings.network.httpsFirst'))}</span><div class="sp"></div>
          <div class="set-ctl"><div class="gswitch ${httpsFirstOn?'on':''}" id="sw-https-first" role="switch" aria-checked="${httpsFirstOn}"><i></i></div></div>
        </div>
      </div>`;
  }

  if(setTab==='extensions'){
    if(typeof window.renderExtSettingsPane==='function')return window.renderExtSettingsPane();
    return `<div class="setgroup"><div class="setrow" style="color:var(--muted)">${esc(t('common.loading'))}</div></div>`;
  }

  if(setTab==='ai'){
    if(setSubPage==='ai-muse'&&typeof renderMuseSettingsSubPage==='function')return renderMuseSettingsSubPage();
    if(setSubPage==='ai-win-mgr'){
      return `<div class="set-sec">${esc(t('settings.ai.secWindowDownloadContainer'))}</div>
      <div class="setgroup">
        <div class="setrow link" data-sub="ai-windows">
          <span class="set-lbl">${esc(t('settings.ai.activeWindowsTitle'))}</span><div class="sp"></div>
          <div class="set-ctl"><span class="set-val" id="mcp-ai-cnt">${esc(t('settings.general.countItems',{count:0}))}</span><span class="chev">${svg('chevron-right',15)}</span></div>
        </div>
        <div class="setrow">
          <span class="set-lbl">${esc(t('settings.ai.aiDownloadDir'))}</span><div class="sp"></div>
          <div class="set-ctl">
            <span class="set-val" id="mcp-dl-dir" style="max-width:190px">~/Downloads/Panvo-AI</span>
            <button class="btn sm" id="mcp-pick-dl">${esc(t('settings.ai.chooseDirBtn'))}</button>
          </div>
        </div>
        <div class="setrow">
          <span class="set-lbl">${esc(t('settings.ai.defaultWindowPos'))}</span><div class="sp"></div>
          <div class="set-ctl">
            <select class="set-sel" id="mcp-default-location">
              <option value="desktop">${esc(t('settings.ai.posDesktop'))}</option>
              <option value="drawer">${esc(t('settings.ai.posDrawer'))}</option>
              <option value="normal">${esc(t('settings.ai.posNormal'))}</option>
            </select>
          </div>
        </div>
        <div class="setrow">
          <span class="set-lbl">${esc(t('settings.ai.idleAutoClose'))}</span><div class="sp"></div>
          <div class="set-ctl">
            <select class="set-sel" id="mcp-idle-close">
              <option value="0">${esc(t('settings.ai.neverAutoClose'))}</option>
              <option value="5">${esc(t('settings.ai.min5'))}</option>
              <option value="10">${esc(t('settings.ai.min10'))}</option>
              <option value="15">${esc(t('settings.ai.min15'))}</option>
              <option value="30">${esc(t('settings.ai.min30'))}</option>
              <option value="60">${esc(t('settings.ai.hour1'))}</option>
            </select>
          </div>
        </div>
        <div class="setrow">
          <span class="set-lbl">${esc(t('settings.ai.defaultAiContainerData'))}</span><div class="sp"></div>
          <div class="set-ctl"><button class="btn danger sm" id="mcp-clear-data">${esc(t('settings.ai.clearNowBtn'))}</button></div>
        </div>
      </div>`;
    }
    if(setSubPage==='ai-windows'){
      return `${setSubHeader(setTabLabel('ai'),t('settings.ai.activeWindowsTitle'))}
        <div class="set-sec">${esc(t('settings.ai.secRunningWindows'))}</div>
        <div class="setgroup" id="mcp-ai-wins">
          <div class="setrow" style="color:var(--muted)">${esc(t('common.loading'))}</div>
        </div>`;
    }
    if(setSubPage==='ai-clients'){
      return `${setSubHeader(setTabLabel('ai'),t('settings.ai.clientsTitle'))}
        <div class="setgroup">
          <div class="setrow">
            <span class="set-lbl">${esc(t('settings.ai.addTokenLabel'))}</span><div class="sp"></div>
            <div class="set-ctl"><button class="btn pri sm" id="mcp-open-add-dlg">${esc(t('settings.ai.addTokenBtn'))}</button></div>
          </div>
        </div>
        <div class="set-sec">${esc(t('settings.ai.secCreatedTokens'))}</div>
        <div class="setgroup ai-tok-panel" id="mcp-clients-list">
          <div style="font-size:12px;color:var(--muted)">${esc(t('common.loading'))}</div>
        </div>`;
    }
    if(setSubPage==='ai-agent'){
      return typeof window.renderPanvoAgentInline==='function'?window.renderPanvoAgentInline(s):'';
    }
    if(setSubPage==='ai-mcp'){
      return `<div class="set-sec">${esc(t('settings.ai.secLocalMcp'))}</div>
      <div class="setgroup">
        <div class="setrow">
          <div class="set-lbl-col">
            <span class="set-lbl">${esc(t('settings.ai.enableLocalMcp'))}</span>
            <span class="set-sub">${esc(t('settings.ai.secLocalMcpDesc'))}</span>
          </div><div class="sp"></div>
          <div class="set-ctl"><div class="gswitch" id="mcp-enable" role="switch" aria-checked="false"><i></i></div></div>
        </div>
        <div class="setrow">
          <span class="set-lbl">${esc(t('settings.ai.serviceStatus'))}</span><div class="sp"></div>
          <div class="set-ctl">
            <span class="set-val" id="mcp-status-val">${esc(t('common.loading'))}</span>
            <button type="button" class="btn sm" id="mcp-btn-details">${esc(t('settings.ai.connDetailsBtn'))}</button>
            <button type="button" class="btn sm" id="mcp-btn-adv">${esc(t('settings.ai.advancedBtn'))}</button>
          </div>
        </div>
        <div class="setrow">
          <span class="set-lbl">${esc(t('settings.ai.masterToken'))}</span><div class="sp"></div>
          <div class="set-ctl">
            <span class="set-val" id="mcp-token-txt">${esc(t('settings.ai.tokenGenerated'))}</span>
            <button type="button" class="btn sm" id="mcp-btn-token">${esc(t('settings.ai.tokenManageBtn'))}</button>
          </div>
        </div>
        <div class="setrow link" data-sub="ai-clients">
          <span class="set-lbl">${esc(t('settings.ai.aiTokensRow'))}</span><div class="sp"></div>
          <div class="set-ctl"><span class="set-val" id="mcp-clients-cnt">${esc(t('settings.general.countItems',{count:0}))}</span><span class="chev">${svg('chevron-right',15)}</span></div>
        </div>
      </div>
      <div class="set-sec">${esc(t('settings.ai.secExternalMcp'))}</div>
      <div class="setgroup">
        <div class="setrow">
          <div class="set-lbl-col" style="min-width:0;flex:1">
            <span class="set-lbl">${esc(t('settings.ai.secExternalMcp'))}</span>
            <span class="set-sub">${esc(t('settings.ai.secExternalMcpDesc'))}</span>
          </div>
          <div class="set-ctl">
            <button type="button" class="btn sm" id="ext-mcp-import-btn">${esc(t('settings.ai.extMcpImportBtn'))}</button>
            <button type="button" class="btn pri sm" id="ext-mcp-add-btn">${esc(t('settings.ai.extMcpAddBtn'))}</button>
          </div>
        </div>
        <div id="ext-mcp-list" class="ext-mcp-list">
          <div class="setrow ext-mcp-empty"><span class="set-sub">${esc(t('common.loading'))}</span></div>
        </div>
      </div>`;
    }
    return `<div class="setgroup">
        <div class="setrow link" data-sub="ai-agent">
          <div class="set-lbl-col">
            <span class="set-lbl">${esc(t('agent.configTitle'))}</span>
            <span class="set-sub">${esc(t('settings.ai.agentEntryDesc'))}</span>
          </div><div class="sp"></div>
          <div class="set-ctl">
            <span class="set-val" id="ag-entry-status">${esc(t('agent.statusUnconfiguredShort'))}</span>
            <span class="chev">${svg('chevron-right',15)}</span>
          </div>
        </div>
        <div class="setrow link" data-sub="ai-mcp">
          <div class="set-lbl-col">
            <span class="set-lbl">${esc(t('settings.ai.mcpSubTitle'))}</span>
            <span class="set-sub">${esc(t('settings.ai.mcpEntryDesc'))}</span>
          </div><div class="sp"></div>
          <div class="set-ctl">
            <span class="set-val" id="mcp-entry-status">${esc(t('common.loading'))}</span>
            <span class="chev">${svg('chevron-right',15)}</span>
          </div>
        </div>
        <div class="setrow link" id="muse-entry-row">
          <div class="set-lbl-col">
            <span class="set-lbl nowrap">${esc(t('settings.muse.title'))}</span>
            <span class="set-sub">${esc(t('settings.ai.museEntryDesc'))}</span>
          </div><div class="sp"></div>
          <div class="set-ctl">
            <span class="set-val" id="muse-brief-status">${esc(t('settings.muse.unconfigured'))}</span>
            <button type="button" class="btn sm" id="muse-entry-cancel" style="display:none">${esc(t('common.cancel'))}</button>
            <span class="chev" id="muse-entry-chev">${svg('chevron-right',15)}</span>
          </div>
        </div>
      </div>
      <div class="setgroup" style="margin-top:12px">
        <div class="setrow link" data-sub="ai-win-mgr">
          <div class="set-lbl-col">
            <span class="set-lbl">${esc(t('settings.ai.winMgrTitle'))}</span>
            <span class="set-sub">${esc(t('settings.ai.winMgrDesc'))}</span>
          </div><div class="sp"></div>
          <div class="set-ctl">
            <span class="set-val" id="mcp-ai-cnt">${esc(t('settings.general.countItems',{count:0}))}</span>
            <span class="chev">${svg('chevron-right',15)}</span>
          </div>
        </div>
      </div>
      <div class="setgroup" style="margin-top:12px">
        <div class="setrow link" data-jump="privacy" data-jump-sub="privacy-profiles">
          <div class="set-lbl-col">
            <span class="set-lbl">${esc(t('settings.ai.privacyTitle'))}</span>
            <span class="set-sub">${esc(t('settings.muse.permsLink'))}</span>
          </div><div class="sp"></div>
          <div class="set-ctl">
            <span class="chev">${svg('chevron-right',15)}</span>
          </div>
        </div>
      </div>`;
  }

  if(setTab==='notifications'){
    const nc=Object.assign({enabled:true,dnd:false,style:'banner',sound:true,preview:'always',badge:true,unreadFallback:true,cooldownSec:12},s.notifications||{});
    const nSites=store.notifySites||{};
    const bgSites=badgeBgSites||{};
    const siteMap=new Map();
    const addCand=(url,title,prio)=>{
      const sk=siteKeyOf(url);if(!sk)return;
      const prev=siteMap.get(sk);
      if(!prev||prio>prev.prio)siteMap.set(sk,{siteKey:sk,url:url||prev?.url||('https://'+sk),title:title||prev?.title||sk,prio});
    };
    (store.bookmarks||[]).forEach(b=>addCand(b.url,b.title,2));
    [...windows.values()].forEach(w=>{if(w.kind==='web'&&w.url)addCand(w.url,w.title,1)});
    Object.entries(bgSites).forEach(([sk,v])=>addCand(v?.url||('https://'+sk),v?.title||sk,3));
    Object.entries(nSites).forEach(([sk,v])=>addCand(v?.url||('https://'+sk),v?.title||sk,4));
    const allSites=[...siteMap.values()].sort((a,b)=>{
      const ac=(nSites[a.siteKey]?2:0)+(bgSites[a.siteKey]?1:0);
      const bc=(nSites[b.siteKey]?2:0)+(bgSites[b.siteKey]?1:0);
      if(bc!==ac)return bc-ac;
      return (a.title||a.siteKey).localeCompare(b.title||b.siteKey,'zh-CN');
    });
    const styleLabel=v=>v==='alert'?t('settings.notifications.styleAlert'):v==='none'?t('settings.notifications.styleNone'):t('settings.notifications.styleBanner');
    if(setSubPage==='notify-sites'){
      const siteRowsHTML=allSites.length?allSites.map(item=>{
        const sk=item.siteKey,cfg=nSites[sk]||null;
        const isOn=!cfg||cfg.enabled!==false;
        const isBg=!!bgSites[sk];
        const bdg=siteBadges[sk];
        const bdgTxt=bdg?(bdg.count>0?(bdg.count>99?'99+':String(bdg.count)):'•'):'';
        const expanded=notifyOpenKey===sk;
        const stVal=cfg?.style||'inherit';
        const sndVal=cfg&&typeof cfg.sound==='boolean'?String(cfg.sound):'inherit';
        const bdgVal=cfg&&typeof cfg.badge==='boolean'?String(cfg.badge):'inherit';
        const prvVal=cfg?.preview||'inherit';
        return `<div class="nsite-item" data-nsk="${esc(sk)}">
          <div class="nsite-head" data-nexp="${esc(sk)}">
            <div class="nsite-ic">${tileHTML(item.title,item.url)}</div>
            <div class="nsite-meta">
              <div class="nsite-name"><span>${esc(item.title)}</span>${bdgTxt?`<span class="nsite-pill">${esc(bdgTxt)}</span>`:''}${isBg?`<span class="nsite-pill bg">${esc(t('settings.notifications.keepAliveBadge'))}</span>`:''}</div>
            </div>
            <span class="gswitch ${isOn?'on':''}" data-nsite-toggle="${esc(sk)}" data-nurl="${esc(item.url)}" data-ntitle="${esc(item.title)}" role="switch" aria-checked="${isOn}"><i></i></span>
            <span class="chev" style="transform:${expanded?'rotate(90deg)':'none'};transition:transform .16s">${svg('chevron-right',14)}</span>
          </div>
          ${expanded?`<div class="nsite-cfg">
            <div class="setrow" style="padding:8px 0">
              <span class="set-lbl">${esc(t('settings.notifications.alertStyle'))}</span><div class="sp"></div>
              <div class="set-ctl"><select class="set-sel" data-ncfg="style" data-nsk="${esc(sk)}" data-nurl="${esc(item.url)}" data-ntitle="${esc(item.title)}">
                <option value="inherit"${stVal==='inherit'?' selected':''}>${esc(t('settings.notifications.followGlobalStyle',{style:styleLabel(nc.style)}))}</option>
                <option value="banner"${stVal==='banner'?' selected':''}>${esc(t('settings.notifications.styleBanner'))}</option>
                <option value="alert"${stVal==='alert'?' selected':''}>${esc(t('settings.notifications.styleAlert'))}</option>
                <option value="none"${stVal==='none'?' selected':''}>${esc(t('settings.notifications.styleNone'))}</option>
              </select></div>
            </div>
            <div class="setrow" style="padding:8px 0">
              <span class="set-lbl">${esc(t('settings.notifications.sound'))}</span><div class="sp"></div>
              <div class="set-ctl"><select class="set-sel" data-ncfg="sound" data-nsk="${esc(sk)}" data-nurl="${esc(item.url)}" data-ntitle="${esc(item.title)}">
                <option value="inherit"${sndVal==='inherit'?' selected':''}>${esc(t('settings.notifications.followGlobal'))}</option>
                <option value="true"${sndVal==='true'?' selected':''}>${esc(t('settings.notifications.soundOn'))}</option>
                <option value="false"${sndVal==='false'?' selected':''}>${esc(t('settings.notifications.soundMute'))}</option>
              </select></div>
            </div>
            <div class="setrow" style="padding:8px 0">
              <span class="set-lbl">${esc(t('settings.notifications.iconBadge'))}</span><div class="sp"></div>
              <div class="set-ctl"><select class="set-sel" data-ncfg="badge" data-nsk="${esc(sk)}" data-nurl="${esc(item.url)}" data-ntitle="${esc(item.title)}">
                <option value="inherit"${bdgVal==='inherit'?' selected':''}>${esc(t('settings.notifications.followGlobal'))}</option>
                <option value="true"${bdgVal==='true'?' selected':''}>${esc(t('settings.notifications.show'))}</option>
                <option value="false"${bdgVal==='false'?' selected':''}>${esc(t('settings.notifications.hide'))}</option>
              </select></div>
            </div>
            <div class="setrow" style="padding:8px 0">
              <span class="set-lbl">${esc(t('settings.notifications.msgPreview'))}</span><div class="sp"></div>
              <div class="set-ctl"><select class="set-sel" data-ncfg="preview" data-nsk="${esc(sk)}" data-nurl="${esc(item.url)}" data-ntitle="${esc(item.title)}">
                <option value="inherit"${prvVal==='inherit'?' selected':''}>${esc(t('settings.notifications.followGlobal'))}</option>
                <option value="always"${prvVal==='always'?' selected':''}>${esc(t('settings.notifications.previewAlways'))}</option>
                <option value="whenActive"${prvVal==='whenActive'?' selected':''}>${esc(t('settings.notifications.previewWhenActive'))}</option>
                <option value="never"${prvVal==='never'?' selected':''}>${esc(t('settings.notifications.previewNever'))}</option>
              </select></div>
            </div>
            <div class="setrow" style="padding:8px 0">
              <span class="set-lbl">${esc(t('settings.notifications.bgKeepAlive'))}</span><div class="sp"></div>
              <div class="set-ctl"><span class="gswitch ${isBg?'on':''}" data-nbg-toggle="${esc(sk)}" data-nurl="${esc(item.url)}" data-ntitle="${esc(item.title)}" role="switch" aria-checked="${isBg}"><i></i></span></div>
            </div>
            <div class="setrow" style="padding:8px 0">
              <span class="set-lbl">${esc(t('settings.notifications.siteActions'))}</span><div class="sp"></div>
              <div class="set-ctl"><select class="set-sel" data-nsite-act="${esc(sk)}" data-nurl="${esc(item.url)}" data-ntitle="${esc(item.title)}" data-gs-action="1">
                <option value="">${esc(t('settings.shortcuts.chooseAction'))}</option>
                <option value="test">${esc(t('settings.notifications.sendTest'))}</option>
                <option value="open">${esc(t('settings.notifications.openSite'))}</option>
                <option value="clear">${esc(t('settings.notifications.clearUnread'))}</option>
                <option value="reset">${esc(t('settings.notifications.resetRules'))}</option>
              </select></div>
            </div>
          </div>`:''}
        </div>`;
      }).join(''):`<div class="setrow" style="color:var(--muted)">${esc(t('settings.notifications.noNotifySites'))}</div>`;
      return `${setSubHeader(setTabLabel('notifications'),t('settings.notifications.sitesTitle'))}
        <div class="set-sec">${esc(t('settings.notifications.secAddSite'))}</div>
        <div class="setgroup">
          <div class="set-eng-add">
            <input class="set-in" id="n-add-url" placeholder="${esc(t('settings.notifications.siteUrlPlaceholder'))}" style="flex:1;min-width:160px">
            <input class="set-in" id="n-add-title" placeholder="${esc(t('settings.notifications.siteTitlePlaceholder'))}" style="width:120px">
            <button class="btn pri sm" id="n-add-btn">${esc(t('settings.notifications.addSiteBtn'))}</button>
          </div>
        </div>
        <div class="set-sec">${esc(t('settings.notifications.secSiteListCount',{count:allSites.length}))}</div>
        <div class="setgroup" id="n-site-list">${siteRowsHTML}</div>`;
    }
    return `<div class="set-sec">${esc(t('settings.notifications.secGlobalAlert'))}</div>
      <div class="setgroup">
        <div class="setrow">
          <span class="set-lbl">${esc(t('settings.notifications.allowWebNotify'))}</span><div class="sp"></div>
          <div class="set-ctl"><span class="gswitch ${nc.enabled?'on':''}" id="n-sw-enabled" role="switch" aria-checked="${nc.enabled}"><i></i></span></div>
        </div>
        <div class="setrow">
          <span class="set-lbl">${esc(t('settings.notifications.dndMode'))}</span><div class="sp"></div>
          <div class="set-ctl"><span class="gswitch ${nc.dnd?'on':''}" id="n-sw-dnd" role="switch" aria-checked="${nc.dnd}"><i></i></span></div>
        </div>
        <div class="nstyle-cards">
          <div class="nstyle-card ${nc.style==='none'?'on':''}" data-nstyle="none">
            <div class="ns-prev"><div class="ns-bar"></div></div>
            <b>${esc(t('settings.notifications.styleNone'))}</b>
          </div>
          <div class="nstyle-card ${nc.style==='banner'?'on':''}" data-nstyle="banner">
            <div class="ns-prev"><div class="ns-bar"></div><div class="ns-toast"><i></i><em></em></div></div>
            <b>${esc(t('settings.notifications.styleBanner'))}</b>
          </div>
          <div class="nstyle-card ${nc.style==='alert'?'on':''}" data-nstyle="alert">
            <div class="ns-prev"><div class="ns-bar"></div><div class="ns-toast alert"><div class="ns-top"><i></i><em></em></div><div class="ns-btns"><span></span><span></span></div></div></div>
            <b>${esc(t('settings.notifications.styleAlert'))}</b>
          </div>
        </div>
        <div class="setrow">
          <span class="set-lbl">${esc(t('settings.notifications.playSound'))}</span><div class="sp"></div>
          <div class="set-ctl"><span class="gswitch ${nc.sound?'on':''}" id="n-sw-sound" role="switch" aria-checked="${nc.sound}"><i></i></span></div>
        </div>
        <div class="setrow">
          <span class="set-lbl">${esc(t('settings.notifications.showPreview'))}</span><div class="sp"></div>
          <div class="set-ctl">
            <select class="set-sel" id="n-sel-preview">
              <option value="always"${nc.preview==='always'?' selected':''}>${esc(t('settings.notifications.previewAlways'))}</option>
              <option value="whenActive"${nc.preview==='whenActive'?' selected':''}>${esc(t('settings.notifications.previewWhenWinActive'))}</option>
              <option value="never"${nc.preview==='never'?' selected':''}>${esc(t('settings.notifications.previewNever'))}</option>
            </select>
          </div>
        </div>
        <div class="setrow">
          <span class="set-lbl">${esc(t('settings.notifications.desktopDockBadge'))}</span><div class="sp"></div>
          <div class="set-ctl"><span class="gswitch ${nc.badge?'on':''}" id="n-sw-badge" role="switch" aria-checked="${nc.badge}"><i></i></span></div>
        </div>
        <div class="setrow">
          <span class="set-lbl">${esc(t('settings.notifications.unreadFallback'))}</span><div class="sp"></div>
          <div class="set-ctl"><span class="gswitch ${nc.unreadFallback?'on':''}" id="n-sw-fallback" role="switch" aria-checked="${nc.unreadFallback}"><i></i></span></div>
        </div>
        <div class="setrow">
          <span class="set-lbl">${esc(t('settings.notifications.cooldown'))}</span><div class="sp"></div>
          <div class="set-ctl">
            <select class="set-sel" id="n-sel-cd">
              <option value="0"${Number(nc.cooldownSec)===0?' selected':''}>${esc(t('settings.notifications.unlimited'))}</option>
              <option value="5"${Number(nc.cooldownSec)===5?' selected':''}>${esc(t('settings.notifications.sec5'))}</option>
              <option value="12"${Number(nc.cooldownSec)===12?' selected':''}>${esc(t('settings.notifications.sec12'))}</option>
              <option value="30"${Number(nc.cooldownSec)===30?' selected':''}>${esc(t('settings.notifications.sec30'))}</option>
              <option value="60"${Number(nc.cooldownSec)===60?' selected':''}>${esc(t('settings.notifications.sec60'))}</option>
            </select>
          </div>
        </div>
      </div>
      <div class="set-sec">${esc(t('settings.notifications.secSiteDiag'))}</div>
      <div class="setgroup">
        <div class="setrow link" data-sub="notify-sites">
          <span class="set-lbl">${esc(t('settings.notifications.sitesTitle'))}</span><div class="sp"></div>
          <div class="set-ctl"><span class="set-val">${esc(t('settings.general.countItems',{count:allSites.length}))}</span><span class="chev">${svg('chevron-right',15)}</span></div>
        </div>
        <div class="setrow">
          <span class="set-lbl">${esc(t('settings.notifications.testAndSysSettings'))}</span><div class="sp"></div>
          <div class="set-ctl">
            <select class="set-sel" id="n-quick-act" data-gs-action="1">
              <option value="">${esc(t('settings.shortcuts.chooseAction'))}</option>
              <option value="test">${esc(t('settings.notifications.sendTest'))}</option>
              <option value="mac">${esc(api?.platform==='win32'?t('settings.notifications.winNotifySettings'):t('settings.notifications.macNotifySettings'))}</option>
            </select>
          </div>
        </div>
      </div>`;
  }

  if(setTab==='privacy'){
    const hasPin=!!s.privacyPinHash;
    const privCount=(store.bookmarks||[]).filter(b=>b.private).length;
    const rules=Object.assign({camera:'ask',microphone:'ask',geolocation:'ask',notifications:'allow',clipboard:'ask',mediaKeySystem:'allow'},s.sitePermRules||{});
    const permItems=[
      ['camera',t('settings.privacy.permCamera')],
      ['microphone',t('settings.privacy.permMic')],
      ['geolocation',t('settings.privacy.permGeo')],
      ['notifications',t('settings.privacy.permNotify')],
      ['clipboard',t('settings.privacy.permClipboard')],
      ['mediaKeySystem',t('settings.privacy.permDrm')],
    ];
    const selRule=(k,v)=>`<select class="set-sel" data-prule="${k}">
      <option value="allow"${v==='allow'?' selected':''}>${esc(t('settings.privacy.ruleAllow'))}</option>
      <option value="ask"${v==='ask'?' selected':''}>${esc(t('settings.privacy.ruleAsk'))}</option>
      <option value="deny"${v==='deny'?' selected':''}>${esc(t('settings.privacy.ruleDeny'))}</option>
    </select>`;
    if(setSubPage==='privacy-sites'){
      return `${setSubHeader(setTabLabel('privacy'),t('settings.privacy.sitesTitle'))}
        <div class="set-sec">${esc(t('settings.privacy.secQuickClean'))}</div>
        <div class="setgroup">
          <div class="setrow">
            <span class="set-lbl">${esc(t('settings.privacy.storageStats'))}</span><div class="sp"></div>
            <div class="set-ctl">
              <span class="set-val" id="sd-summary">${esc(t('settings.privacy.counting'))}</span>
              <button class="btn sm" id="sd-refresh">${esc(t('settings.privacy.refresh'))}</button>
            </div>
          </div>
          <div class="sd-checks">
            <label><input type="checkbox" id="sd-c-cookie" checked> Cookie</label>
            <label><input type="checkbox" id="sd-c-cache" checked> ${esc(t('settings.privacy.webCache'))}</label>
            <label><input type="checkbox" id="sd-c-storage"> ${esc(t('settings.privacy.localStorage'))}</label>
            <label><input type="checkbox" id="sd-c-hist"> ${esc(t('settings.privacy.browsingHistory'))}</label>
            <div style="flex:1"></div>
            <button class="btn danger sm" id="sd-clear-sel">${esc(t('settings.privacy.clearSelected'))}</button>
          </div>
        </div>
        <div class="set-sec">${esc(t('settings.privacy.secSiteList'))}</div>
        <div class="setgroup" id="sd-site-list">
          <div class="setrow" style="color:var(--muted)">${esc(t('common.loading'))}</div>
        </div>`;
    }
    if(setSubPage==='privacy-passwords'){
      return `${setSubHeader(setTabLabel('privacy'),t('settings.privacy.passwordsTitle'))}
        <div class="set-sec">${esc(api?.platform==='win32'?t('settings.privacy.secAutofillWin'):t('settings.privacy.secAutofillMac'))}</div>
        <div class="setgroup">
          <div class="setrow">
            <span class="set-lbl">${esc(t('settings.privacy.allowSavePwd'))}</span><div class="sp"></div>
            <div class="set-ctl"><div class="gswitch ${s.passwordSave!==false?'on':''}" id="sw-pwd-save" role="switch" aria-checked="${s.passwordSave!==false}"><i></i></div></div>
          </div>
          <div class="setrow">
            <span class="set-lbl">${esc(t('settings.privacy.autoFillPwd'))}</span><div class="sp"></div>
            <div class="set-ctl"><div class="gswitch ${s.passwordAutofill!==false?'on':''}" id="sw-pwd-auto" role="switch" aria-checked="${s.passwordAutofill!==false}"><i></i></div></div>
          </div>
          ${api?.platform!=='win32'?`<div class="setrow">
            <span class="set-lbl">${esc(t('settings.privacy.syncKeychain'))}</span><div class="sp"></div>
            <div class="set-ctl"><div class="gswitch ${s.passwordKeychainSync!==false?'on':''}" id="sw-pwd-kc" role="switch" aria-checked="${s.passwordKeychainSync!==false}"><i></i></div></div>
          </div>`:''}
        </div>
        <div class="set-sec">${esc(t('settings.privacy.secManualAddPwd'))}</div>
        <div class="setgroup">
          <div class="set-eng-add">
            <input class="set-in" id="pwd-host" placeholder="${esc(t('settings.privacy.hostPlaceholder'))}" style="width:140px">
            <input class="set-in" id="pwd-user" placeholder="${esc(t('settings.privacy.userPlaceholder'))}" style="width:120px">
            <input class="set-in" id="pwd-pass" type="password" placeholder="${esc(t('settings.privacy.passPlaceholder'))}" style="flex:1;min-width:100px">
            <button class="btn pri sm" id="pwd-add">${esc(t('settings.privacy.savePwdBtn'))}</button>
          </div>
          ${api?.platform!=='win32'?`<div class="setrow">
            <span class="set-lbl">${esc(t('settings.privacy.importKeychain'))}</span><div class="sp"></div>
            <div class="set-ctl"><button class="btn sm" id="pwd-kc-find">${esc(t('settings.privacy.readImportBtn'))}</button></div>
          </div>`:''}
        </div>
        <div class="set-sec">${esc(t('settings.privacy.secPwdList'))}</div>
        <div class="setgroup" id="pwd-list">
          <div class="setrow" style="color:var(--muted)">${esc(t('common.loading'))}</div>
        </div>`;
    }
    if(setSubPage==='privacy-ai-perms'){
      const aiProf=aiPermProfileId&&typeof findProfile==='function'?findProfile(aiPermProfileId):null;
      const pageTitle=aiProf?t('settings.aiPerms.titleScoped',{name:aiProf.name}):t('settings.aiPerms.title');
      const overviewTitle=aiProf?t('settings.aiPerms.overviewTitleScoped',{name:aiProf.name}):t('settings.aiPerms.overviewTitle');
      const subDesc=aiProf
        ?t('settings.aiPerms.overviewDescScoped',{name:aiProf.name})
        :t('settings.aiPerms.overviewDescGlobal');
      return `${setSubHeader([{id:'set-sub-root',label:setTabLabel('privacy')},{id:'set-sub-back',label:t('settings.aiPerms.parentProfiles')}],pageTitle)}
        <div class="setgroup">
          <div class="setrow">
            <div class="set-lbl-col" style="min-width:0;flex:1">
              <span class="set-lbl">${esc(overviewTitle)}</span>
              <span class="set-sub">${esc(subDesc)}</span>
            </div>
            <div class="set-ctl"><button class="btn sm" id="ai-perms-reset">${esc(t('settings.aiPerms.resetDefault'))}</button></div>
          </div>
        </div>
        <div id="muse-perms-body"></div>
        <div id="ai-perms-body">
          <div class="setgroup"><div class="setrow" style="color:var(--muted)">${esc(t('settings.aiPerms.loadingList'))}</div></div>
        </div>`;
    }
    if(setSubPage==='privacy-ai-audit'){
      return `${setSubHeader(setTabLabel('privacy'),t('settings.privacy.auditTitle'))}
        <div class="set-sec">${esc(t('settings.privacy.secFilterContainer'))}</div>
        <div class="setgroup">
          <div class="setrow">
            <span class="set-lbl">${esc(t('settings.privacy.containerFilter'))}</span><div class="sp"></div>
            <div class="set-ctl">
              <label style="display:inline-flex;align-items:center;gap:4px;font-size:12px;color:var(--muted);cursor:pointer"><input type="checkbox" id="mcp-audit-slow-only"> ${esc(t('settings.privacy.slowOnly'))}</label>
              <select class="set-sel" id="mcp-audit-filter"><option value="">${esc(t('settings.privacy.allAiContainers'))}</option></select>
              <button class="btn sm" id="mcp-audit-refresh">${esc(t('settings.privacy.refresh'))}</button>
            </div>
          </div>
        </div>
        <div class="set-sec">${esc(t('settings.privacy.secPerfMonitor'))}</div>
        <div class="setgroup" id="mcp-perf-summary">
          <div class="setrow" style="color:var(--muted)">${esc(t('settings.privacy.counting'))}</div>
        </div>
        <div class="set-sec">${esc(t('settings.privacy.secRecentOps'))}</div>
        <div class="setgroup" id="mcp-audit-list">
          <div class="setrow" style="color:var(--muted)">${esc(t('common.loading'))}</div>
        </div>`;
    }
    if(setSubPage==='privacy-profiles'){
      return `${setSubHeader(setTabLabel('privacy'),t('settings.privacy.profilesTitle'))}
        <div class="set-sec">${esc(t('settings.privacy.secNewContainer'))}</div>
        <div class="setgroup">
          <div class="set-eng-add">
            <input class="set-in" id="prof-name" placeholder="${esc(t('settings.privacy.containerNamePlaceholder'))}" style="flex:1;min-width:120px">
            <select class="set-sel" id="prof-kind">
              <option value="human">${esc(t('settings.privacy.kindHuman'))}</option>
              <option value="ai">${esc(t('settings.privacy.kindAi'))}</option>
            </select>
            <select class="set-sel" id="prof-color">
              <option value="#007aff">${esc(t('settings.privacy.colorBlue'))}</option>
              <option value="#34c759">${esc(t('settings.privacy.colorGreen'))}</option>
              <option value="#ff9500">${esc(t('settings.privacy.colorOrange'))}</option>
              <option value="#af52de" selected>${esc(t('settings.privacy.colorPurple'))}</option>
              <option value="#ff2d55">${esc(t('settings.privacy.colorPink'))}</option>
            </select>
            <button class="btn pri sm" id="prof-add">${esc(t('settings.privacy.createContainerBtn'))}</button>
          </div>
        </div>
        <div class="set-sec">${esc(t('settings.privacy.secHumanContainers'))}</div>
        <div class="setgroup" id="prof-list-human"></div>
        <div class="set-sec">${esc(t('settings.privacy.secAiContainers'))}</div>
        <div class="setgroup" id="prof-list-ai"></div>
        <div class="set-sec">${esc(t('agent.isolationSection'))}</div>
        <div class="setgroup">
          <div class="setrow">
            <span class="set-lbl">${esc(t('agent.clearAllSessionsLabel'))}</span><div class="sp"></div>
            <div class="set-ctl"><button type="button" class="btn sm" id="priv-ag-clearsess">${esc(t('agent.sessionsClearAll'))}</button></div>
          </div>
        </div>
        <input type="file" id="prof-avatar-file" accept="image/*" style="display:none">`;
    }
    return `<div class="set-sec">${esc(t('settings.privacy.secDataAccount'))}</div>
      <div class="setgroup">
        <div class="setrow link" data-sub="privacy-sites">
          <span class="set-lbl">${esc(t('settings.privacy.sitesListRow'))}</span><div class="sp"></div>
          <div class="set-ctl"><span class="set-val" id="sd-summary-brief">${esc(t('settings.privacy.viewDetails'))}</span><span class="chev">${svg('chevron-right',15)}</span></div>
        </div>
        <div class="setrow link" data-sub="privacy-passwords">
          <span class="set-lbl">${esc(t('settings.privacy.passwordsTitle'))}</span><div class="sp"></div>
          <div class="set-ctl"><span class="set-val" id="pwd-cnt-brief">${esc(t('settings.privacy.manage'))}</span><span class="chev">${svg('chevron-right',15)}</span></div>
        </div>
        <div class="setrow link" data-sub="privacy-profiles">
          <span class="set-lbl">${esc(t('settings.privacy.profilesTitle'))}</span><div class="sp"></div>
          <div class="set-ctl"><span class="set-val">${esc(t('settings.general.countItems',{count:getProfiles().length}))}</span><span class="chev">${svg('chevron-right',15)}</span></div>
        </div>
        <div class="setrow">
          <span class="set-lbl">${esc(t('settings.privacy.privacyPinLabel'))}</span><div class="sp"></div>
          <div class="set-ctl">
            <span class="set-val">${esc(hasPin?t('settings.privacy.encryptedCount',{count:privCount}):t('settings.shortcuts.unset'))}</span>
            <button class="btn sm" id="set-priv-pin">${esc(hasPin?t('settings.privacy.changePin'):t('settings.privacy.setPin'))}</button>
          </div>
        </div>
      </div>
      <div class="set-sec">${esc(t('settings.privacy.secSecurityPerms'))}</div>
      <div class="setgroup">
        <div class="setrow link" data-sub="privacy-ai-audit">
          <span class="set-lbl">${esc(t('settings.privacy.auditTitle'))}</span><div class="sp"></div>
          <div class="set-ctl"><span class="set-val" id="mcp-audit-cnt">${esc(t('settings.privacy.view'))}</span><span class="chev">${svg('chevron-right',15)}</span></div>
        </div>
      </div>
      <div class="set-sec">${esc(t('settings.privacy.secWebPerms'))}</div>
      <div class="setgroup">
        ${permItems.map(([k,n])=>`
          <div class="setrow"><span class="set-lbl">${esc(n)}</span><div class="sp"></div><div class="set-ctl">${selRule(k,rules[k]||'ask')}</div></div>`).join('')}
      </div>`;
  }

  if(setTab==='permissions'){
    return `<div class="set-sec">${esc(t('settings.permissions.secNetCal'))}</div>
      <div class="setgroup" id="perm-grp-sys">
        <div class="setrow">
          <span class="perm-ic" style="background:linear-gradient(155deg,#4ade80 0%,#22c55e 58%,#15803d 100%)">${svg('globe',15)}</span>
          <span class="set-lbl">${esc(t('settings.permissions.localNetwork'))}</span><div class="sp"></div>
          <div class="set-ctl"><span class="perm-st sys" id="pst-localNetwork">${esc(t('settings.permissions.sysManaged'))}</span><button class="btn sm" data-preq="localNetwork">${esc(t('settings.permissions.openSettings'))}</button></div>
        </div>
        <div class="setrow">
          <span class="perm-ic" style="background:linear-gradient(155deg,#ff6b8b 0%,#f43f5e 58%,#be123c 100%)">${svg('clock-3',15)}</span>
          <span class="set-lbl">${esc(t('settings.permissions.sysCalendar'))}</span><div class="sp"></div>
          <div class="set-ctl"><span class="perm-st sys" id="pst-calendar">${esc(t('settings.permissions.sysManaged'))}</span><button class="btn sm" data-preq="calendar">${esc(t('settings.permissions.openSettings'))}</button></div>
        </div>
      </div>
      <div class="set-sec">${esc(t('settings.permissions.secAvScreen'))}</div>
      <div class="setgroup">
        <div class="setrow">
          <span class="perm-ic" style="background:linear-gradient(155deg,#34d399 0%,#10b981 58%,#047857 100%)">${svg('monitor',15)}</span>
          <span class="set-lbl">${esc(t('settings.permissions.camera'))}</span><div class="sp"></div>
          <div class="set-ctl"><span class="perm-st sys" id="pst-camera">${esc(t('common.checking'))}</span><button class="btn sm" id="pbtn-camera" data-preq="camera">${esc(t('settings.permissions.authorize'))}</button></div>
        </div>
        <div class="setrow">
          <span class="perm-ic" style="background:linear-gradient(155deg,#ff9a3c 0%,#ea580c 58%,#c2410c 100%)">${svg('volume-2',15)}</span>
          <span class="set-lbl">${esc(t('settings.permissions.microphone'))}</span><div class="sp"></div>
          <div class="set-ctl"><span class="perm-st sys" id="pst-microphone">${esc(t('common.checking'))}</span><button class="btn sm" id="pbtn-microphone" data-preq="microphone">${esc(t('settings.permissions.authorize'))}</button></div>
        </div>
        ${api?.platform!=='win32'?`<div class="setrow">
          <span class="perm-ic" style="background:linear-gradient(155deg,#ffd447 0%,#f59e0b 58%,#d97706 100%)">${svg('cast',15)}</span>
          <span class="set-lbl">${esc(t('settings.permissions.screenRecording'))}</span><div class="sp"></div>
          <div class="set-ctl"><span class="perm-st sys" id="pst-screen">${esc(t('common.checking'))}</span><button class="btn sm" data-preq="screen">${esc(t('settings.permissions.openSettings'))}</button></div>
        </div>`:''}
      </div>
      <div class="set-sec">${esc(api?.platform==='win32'?t('settings.permissions.secAuthFilesWin'):t('settings.permissions.secAuthFilesMac'))}</div>
      <div class="setgroup">
        ${api?.platform!=='win32'?`<div class="setrow">
          <span class="perm-ic" style="background:linear-gradient(155deg,#5a5a60 0%,#3a3a40 58%,#222226 100%)">${svg('shield',15)}</span>
          <span class="set-lbl">${esc(t('settings.permissions.touchId'))}</span><div class="sp"></div>
          <div class="set-ctl"><span class="perm-st sys" id="pst-touchId">${esc(t('common.checking'))}</span><button class="btn sm" data-preq="touchId">${esc(t('settings.permissions.testVerify'))}</button></div>
        </div>`:''}
        <div class="setrow">
          <span class="perm-ic" style="background:linear-gradient(155deg,#ff6259 0%,#ef4444 58%,#c81e1e 100%)">${svg('bell',15)}</span>
          <span class="set-lbl">${esc(t('settings.permissions.sysNotifications'))}</span><div class="sp"></div>
          <div class="set-ctl"><span class="perm-st sys" id="pst-notifications">${esc(t('settings.permissions.sysManaged'))}</span><button class="btn sm" data-preq="notifications">${esc(t('settings.permissions.openSettings'))}</button></div>
        </div>
        <div class="setrow">
          <span class="perm-ic" style="background:linear-gradient(155deg,#fb923c 0%,#d97706 58%,#92400e 100%)">${svg('download',15)}</span>
          <span class="set-lbl">${esc(t('settings.permissions.filesAndFolders'))}</span><div class="sp"></div>
          <div class="set-ctl"><span class="perm-st sys" id="pst-files">${esc(t('settings.permissions.sysManaged'))}</span><button class="btn sm" data-preq="files">${esc(t('settings.permissions.openSettings'))}</button></div>
        </div>
      </div>`;
  }

  const autoUpdOn=s.autoCheckUpdates!==false;
  return `<div class="setgroup">
      <div class="setrow">
        ${tileHTML('Panvo',null,'app-window')}
        <span class="set-lbl" style="font-size:15px;font-weight:700">Panvo</span>
        <div class="sp"></div>
        <div class="set-ctl">
          <span class="set-val" style="font-weight:600;font-variant-numeric:tabular-nums" id="app-ver">V1.0</span>
          <button type="button" class="btn sm" id="set-sys-info-btn">${esc(t('settings.about.systemInfo'))}</button>
        </div>
      </div>
    </div>
    <div class="set-sec">${esc(t('settings.about.secUpdates'))}</div>
    <div class="setgroup">
      <div class="setrow" id="upd-main-row">
        <div class="set-lbl-col" style="min-width:0;flex:1">
          <span class="set-lbl">${esc(t('settings.about.versionUpdate'))}</span>
          <span class="set-sub" id="upd-status-txt"></span>
        </div>
        <div class="set-ctl" style="flex-wrap:wrap;justify-content:flex-end">
          <button class="btn sm pri" id="set-download-upd" style="display:none;white-space:nowrap">${esc(t('settings.about.goDownload'))}</button>
          <button class="btn sm" id="set-cur-notes" style="white-space:nowrap">${esc(t('settings.about.currentReleaseNotes'))}</button>
          <button class="btn sm" id="set-check-upd" style="white-space:nowrap">${esc(t('settings.about.checkUpdates'))}</button>
        </div>
      </div>
      <div class="setrow" id="upd-notes-row" style="display:none;align-items:flex-start">
        <div id="upd-notes-box" class="upd-notes-md"></div>
      </div>
      <div class="setrow">
        <span class="set-lbl">${esc(t('settings.about.autoCheckUpdates'))}</span>
        <div class="sp"></div>
        <div class="set-ctl"><div class="gswitch ${autoUpdOn?'on':''}" id="set-auto-update" role="switch" aria-checked="${autoUpdOn}"><i></i></div></div>
      </div>
    </div>
    <div class="set-sec">${esc(t('settings.about.secLogsDiag'))}</div>
    <div class="setgroup">
      <div class="setrow">
        <span class="set-lbl">${esc(t('settings.about.runtimeLogs'))}</span>
        <div class="sp"></div>
        <div class="set-ctl">
          <span class="set-val" id="set-log-stats">—</span>
          <button class="btn sm pri" id="set-export-logs">${esc(t('settings.about.exportLogs'))}</button>
        </div>
      </div>
      <div class="setrow"><span class="set-lbl">${esc(t('settings.about.openLogsDir'))}</span><div class="sp"></div><div class="set-ctl"><button type="button" class="btn sm" id="set-open-logsdir">${esc(t('settings.about.openDirBtn'))}</button></div></div>
      <div class="setrow"><span class="set-lbl">${esc(t('settings.about.localDataDir'))}</span><div class="sp"></div><div class="set-ctl"><button type="button" class="btn sm" id="set-open-datadir">${esc(t('settings.about.openDirBtn'))}</button></div></div>
    </div>
    <div class="set-sec">${esc(t('settings.about.secLicenseFeedback'))}</div>
    <div class="setgroup">
      <div class="setrow"><span class="set-lbl">${esc(t('settings.about.license'))}</span><div class="sp"></div><div class="set-ctl"><span class="set-val">${esc(t('settings.about.licenseVal'))}</span></div></div>
      <div class="setrow link" id="set-open-repo"><span class="set-lbl">${esc(t('settings.about.githubRepo'))}</span><div class="sp"></div><div class="set-ctl"><span class="set-val" id="set-repo-hint"></span><span class="chev">${svg('chevron-right',15)}</span></div></div>
      <div class="setrow link" id="set-open-issues"><span class="set-lbl">${esc(t('settings.about.issues'))}</span><div class="sp"></div><div class="set-ctl"><span class="chev">${svg('chevron-right',15)}</span></div></div>
      <div class="setrow"><span class="set-lbl">${esc(t('settings.about.feedbackEmail'))}</span><div class="sp"></div><div class="set-ctl"><span class="set-val" style="user-select:text">qingxingli1219@gmail.com</span><button class="btn sm" id="set-copy-feedback-email">${esc(t('settings.about.copy'))}</button></div></div>
    </div>`;
}
function positionSegLens(seg,instant){
  let lens=seg.querySelector('.seg-lens');
  if(!lens){lens=document.createElement('i');lens.className='seg-lens';seg.prepend(lens)}
  const on=seg.querySelector('span.on');if(!on)return;
  if(instant)lens.style.transition='none';
  lens.style.width=on.offsetWidth+'px';
  lens.style.transform=`translateX(${on.offsetLeft}px)`;
  if(instant){void lens.offsetWidth;lens.style.transition=''}
}

let _activeGSelect=null;
function closeAllGlassSelects(){
  if(!_activeGSelect)return;
  const {wrap,pop,onDoc,onKey,onScr}=_activeGSelect;
  wrap?.classList.remove('open');
  pop?.remove();
  document.removeEventListener('pointerdown',onDoc,true);
  document.removeEventListener('keydown',onKey,true);
  window.removeEventListener('resize',onScr);
  _activeGSelect=null;
}
function upgradeGlassSelects(root){
  if(!root)return;
  root.querySelectorAll('select.set-sel').forEach(sel=>{
    if(sel.dataset.gsUpgraded==='1')return;
    sel.dataset.gsUpgraded='1';
    const isAction=sel.dataset.gsAction==='1';
    const wrap=document.createElement('div');
    wrap.className='gselect';
    if(sel.style.flex)wrap.style.flex=sel.style.flex;
    sel.parentNode.insertBefore(wrap,sel);
    wrap.appendChild(sel);
    const btn=document.createElement('button');
    btn.type='button';
    btn.className='gselect-btn';
    const lbl=document.createElement('span');
    lbl.className='gselect-lbl pill-clip';
    const lblTxt=document.createElement('span');
    lblTxt.className='pill-txt';
    lbl.appendChild(lblTxt);
    const chev=document.createElement('span');
    chev.className='gselect-chev';
    chev.innerHTML='<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="m6 9 6 6 6-6"/></svg>';
    btn.append(lbl,chev);
    wrap.appendChild(btn);
    const syncLabel=()=>{
      const opt=sel.options[sel.selectedIndex]||sel.options[0];
      lblTxt.textContent=opt?opt.textContent:'';
      syncPillOverflow(btn);
    };
    syncLabel();
    sel._gsSync=syncLabel;
    btn.onclick=(e)=>{
      e.stopPropagation();
      if(_activeGSelect&&_activeGSelect.wrap===wrap){closeAllGlassSelects();return;}
      closeAllGlassSelects();
      const opts=[...sel.options];
      if(!opts.length)return;
      const pop=document.createElement('div');
      pop.className='gselect-pop';
      opts.forEach((o,idx)=>{
        if(isAction&&o.value==='')return;
        const item=document.createElement('div');
        const active=!isAction&&idx===sel.selectedIndex;
        item.className='gselect-opt'+(active?' on':'');
        item.innerHTML=`<span>${esc(o.textContent)}</span>${active?'<span class="gs-chk"><svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><path d="M20 6 9 17l-5-5"/></svg></span>':''}`;
        item.onclick=(ev)=>{
          ev.stopPropagation();
          sel.value=o.value;
          if(!isAction)syncLabel();
          closeAllGlassSelects();
          sel.dispatchEvent(new Event('change',{bubbles:true}));
          if(isAction){sel.selectedIndex=0;syncLabel();}
        };
        pop.appendChild(item);
      });
      document.body.appendChild(pop);translateDOM(pop);
      const rect=btn.getBoundingClientRect();
      pop.style.minWidth=Math.max(rect.width,148)+'px';
      pop.style.width='max-content';
      pop.style.maxWidth='300px';
      const popW=pop.offsetWidth||Math.max(rect.width,148);
      const popH=pop.offsetHeight||200;
      const spaceBelow=window.innerHeight-rect.bottom-12;
      const openUp=spaceBelow<popH&&rect.top>popH+12;
      pop.classList.toggle('up',openUp);
      const top=openUp?(rect.top-popH-6):(rect.bottom+6);
      const left=Math.min(Math.max(8,rect.left),window.innerWidth-popW-8);
      pop.style.top=Math.max(8,top)+'px';
      pop.style.left=left+'px';
      wrap.classList.add('open');
      const onDoc=(ev)=>{if(!pop.contains(ev.target)&&!wrap.contains(ev.target))closeAllGlassSelects()};
      const onKey=(ev)=>{if(ev.key==='Escape')closeAllGlassSelects()};
      const onScr=()=>closeAllGlassSelects();
      document.addEventListener('pointerdown',onDoc,true);
      document.addEventListener('keydown',onKey,true);
      window.addEventListener('resize',onScr);
      _activeGSelect={wrap,pop,onDoc,onKey,onScr};
    };
  });
}

function ensurePillMarquee(el){
  if(!el||el.matches?.('[data-pick-av]'))return null;
  let clip=el.querySelector(':scope > .pill-clip');
  let txt=clip?.querySelector(':scope > .pill-txt');
  if(clip&&txt)return {clip,txt};
  if(el.classList.contains('gselect-btn')){
    clip=el.querySelector(':scope > .gselect-lbl');
    if(!clip)return null;
    clip.classList.add('pill-clip');
    txt=clip.querySelector(':scope > .pill-txt');
    if(!txt){
      const raw=clip.textContent||'';
      clip.textContent='';
      txt=document.createElement('span');
      txt.className='pill-txt';
      txt.textContent=raw;
      clip.appendChild(txt);
    }
    return {clip,txt};
  }
  if(el.children.length>0)return null;
  const raw=el.textContent||'';
  el.textContent='';
  clip=document.createElement('span');
  clip.className='pill-clip';
  txt=document.createElement('span');
  txt.className='pill-txt';
  txt.textContent=raw;
  clip.appendChild(txt);
  el.appendChild(clip);
  return {clip,txt};
}

function syncPillOverflow(el){
  if(!el||!el.isConnected)return;
  const parts=ensurePillMarquee(el);
  if(!parts)return;
  const {clip,txt}=parts;
  const cw=clip.clientWidth;
  if(!cw)return;
  const diff=Math.ceil(clip.scrollWidth-cw);
  if(diff>2){
    const shift=diff+6;
    const dur=Math.max(2.6,Math.min(8,shift/36+1.8));
    el.classList.add('is-pill-overflow');
    el.style.setProperty('--pill-shift',`-${shift}px`);
    el.style.setProperty('--pill-dur',`${dur.toFixed(2)}s`);
    const full=(txt.textContent||'').trim();
    if(full){
      el.title=full;
      el.dataset.pillAutoTitle='1';
    }
  }else{
    el.classList.remove('is-pill-overflow');
    el.style.removeProperty('--pill-shift');
    el.style.removeProperty('--pill-dur');
    if(el.dataset.pillAutoTitle==='1'){
      el.removeAttribute('title');
      delete el.dataset.pillAutoTitle;
    }
  }
}

function upgradeSettingsInputPills(root){
  if(!root)return;
  const inSetMain=root.id==='setmain'||!!root.closest?.('#setmain');
  if(!inSetMain)return;
  root.querySelectorAll('input.set-in').forEach(inp=>{
    if(inp.dataset.pillUpgraded==='1'||inp.closest('.set-sheet-modal'))return;
    const tp=(inp.type||'text').toLowerCase();
    if(['hidden','checkbox','radio','file','range','button','submit'].includes(tp))return;
    inp.dataset.pillUpgraded='1';
    const wrap=document.createElement('span');
    wrap.className='set-in-wrap';
    if(inp.style.display)wrap.style.display=inp.style.display;
    if(inp.hidden)wrap.hidden=true;
    inp.parentNode.insertBefore(wrap,inp);
    inp.classList.add('set-in-native');
    inp.tabIndex=-1;
    inp.setAttribute('aria-hidden','true');
    wrap.appendChild(inp);

    const pill=document.createElement('button');
    pill.type='button';
    pill.className='set-in-pill';
    pill.disabled=!!inp.disabled;
    const clip=document.createElement('span');
    clip.className='pill-clip';
    const txt=document.createElement('span');
    txt.className='pill-txt';
    clip.appendChild(txt);
    pill.appendChild(clip);
    wrap.appendChild(pill);

    const syncPill=()=>{
      const val=String(inp.value||'');
      const hasVal=val.length>0;
      const displayVal=hasVal?(tp==='password'?'\u2022\u2022\u2022\u2022\u2022\u2022\u2022\u2022':val):(inp.placeholder||'');
      txt.textContent=displayVal;
      pill.classList.toggle('is-empty',!hasVal);
      pill.disabled=!!inp.disabled;
      wrap.style.display=inp.style.display||'';
      wrap.hidden=!!inp.hidden;
      syncPillOverflow(pill);
    };

    const protoDesc=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value');
    if(protoDesc&&protoDesc.get&&protoDesc.set){
      Object.defineProperty(inp,'value',{
        configurable:true,
        get(){return protoDesc.get.call(this);},
        set(v){protoDesc.set.call(this,v);syncPill();},
      });
    }

    if(typeof MutationObserver==='function'){
      const mo=new MutationObserver(()=>syncPill());
      mo.observe(inp,{attributes:true,attributeFilter:['style','hidden','disabled','placeholder']});
    }

    inp.addEventListener('input',syncPill);
    inp.addEventListener('change',syncPill);
    syncPill();

    pill.onclick=(ev)=>{
      ev.stopPropagation();
      if(inp.disabled||typeof window.openSettingsSheet!=='function')return;
      const row=wrap.closest('.setrow');
      const lblEl=row?.querySelector('.set-lbl');
      const subEl=row?.querySelector('.set-sub');
      const lblTxt=lblEl?(lblEl.textContent||'').trim():'';
      const subTxt=subEl?(subEl.textContent||'').trim():'';
      const title=lblTxt||inp.placeholder||'';
      const showSub=subTxt&&subTxt!==title;
      const inputType=(tp==='password'||tp==='number'||tp==='url'||tp==='email')?tp:'text';
      window.openSettingsSheet({
        title,
        bodyHtml:`${showSub?`<div class="set-sheet-sub">${esc(subTxt)}</div>`:''}<input class="set-sheet-in" id="set-sheet-in" type="${inputType}" placeholder="${esc(inp.placeholder||'')}" autocomplete="off" spellcheck="false">`,
        footHtml:`<button type="button" class="btn danger" id="set-sheet-clear">${esc(t('common.clear'))}</button><button type="button" class="btn pri" id="set-sheet-save">${esc(t('common.save'))}</button>`,
        onMount:(modal,close)=>{
          const sheetIn=modal.querySelector('#set-sheet-in');
          const sheetSub=modal.querySelector('.set-sheet-sub');
          if(!sheetIn)return;
          sheetIn.value=inp.value;
          const commit=()=>{
            inp.value=sheetIn.value;
            inp.dispatchEvent(new Event('input',{bubbles:true}));
            inp.dispatchEvent(new Event('change',{bubbles:true}));
            close();
          };
          modal.querySelector('#set-sheet-clear')?.addEventListener('click',()=>{
            sheetIn.value='';
            if(sheetSub&&tp==='password')sheetSub.textContent=t('agent.apiKeyStatusUnset');
            if(typeof toast==='function')toast(t('settings.actions.inputClearedPendingSave'));
            sheetIn.focus();
          });
          modal.querySelector('#set-sheet-save')?.addEventListener('click',commit);
          sheetIn.addEventListener('keydown',e=>{
            if(e.key==='Enter'){e.preventDefault();commit();}
          });
          setTimeout(()=>{sheetIn.focus();sheetIn.select?.();},40);
        },
      });
    };
  });
}

function upgradeSettingsPills(root){
  if(!root)return;
  upgradeSettingsInputPills(root);
  const inSetMain=root.id==='setmain'||!!root.closest?.('#setmain');
  if(!inSetMain)return;
  const targets=root.querySelectorAll('.btn.sm:not([data-pick-av]), .gselect-btn, .set-in-pill');
  targets.forEach(el=>{
    ensurePillMarquee(el);
    syncPillOverflow(el);
  });
  const mainEl=root.id==='setmain'?root:root.closest('#setmain');
  if(mainEl&&mainEl.dataset.pillHoverWired!=='1'){
    mainEl.dataset.pillHoverWired='1';
    mainEl.addEventListener('pointerenter',ev=>{
      const el=ev.target?.closest?.('.btn.sm:not([data-pick-av]), .gselect-btn, .set-in-pill');
      if(el&&mainEl.contains(el))syncPillOverflow(el);
    },true);
    mainEl.addEventListener('focusin',ev=>{
      const el=ev.target?.closest?.('.btn.sm:not([data-pick-av]), .gselect-btn, .set-in-pill');
      if(el&&mainEl.contains(el))syncPillOverflow(el);
    });
  }
}

// Window manager & multi-tab web windows
const DOCK_SAFE=88;
const WIN_TOP_MIN=36;
const SYS_WIN_MIN={settings:{w:780,h:520},store:{w:820,h:540},widgets:{w:780,h:520},history:{w:740,h:500},downloads:{w:660,h:460},trash:{w:620,h:440}};
function getWinMinSize(key,kind){
  const availW=Math.max(480,innerWidth-24);
  const availH=Math.max(340,innerHeight-WIN_TOP_MIN-DOCK_SAFE-8);
  let base={w:480,h:340};
  if(typeof key==='string'&&key.startsWith('sys:')){
    base=SYS_WIN_MIN[key.slice(4)]||{w:680,h:480};
  }else if(kind==='dom'){
    base={w:680,h:480};
  }
  return {w:Math.min(base.w,availW),h:Math.min(base.h,availH)};
}
function runWaapi(el,keyframes,opts,{onFinish,onCancel,fallbackMs}={}){
  if(!el||typeof el.animate!=='function'){onFinish&&onFinish();return{cancel(){}}}
  const wa=el.animate(keyframes,opts);
  let settled=false,fb=null;
  const done=()=>{
    if(settled)return;settled=true;
    if(fb){clearTimeout(fb);fb=null;}
    try{wa.cancel()}catch{}
    onFinish&&onFinish();
  };
  wa.onfinish=done;
  wa.oncancel=()=>{
    if(fb){clearTimeout(fb);fb=null;}
    if(!settled){settled=true;onCancel&&onCancel();}
  };
  if(fallbackMs>0)fb=setTimeout(done,fallbackMs);
  return{cancel:()=>{settled=true;if(fb){clearTimeout(fb);fb=null;}try{wa.cancel()}catch{}}};
}
function makeWindow(key,{title,kind='web',url='',width=1160,height=720,fromEl=null,noFocus=false,onOpenDone=null}){
  const el=document.createElement('div');el.className='win';el.dataset.key=key;
  cascade=(cascade+1)%6;
  const minSz=getWinMinSize(key,kind);
  const maxW=Math.max(minSz.w,innerWidth-24);
  const maxH=Math.max(minSz.h,innerHeight-WIN_TOP_MIN-DOCK_SAFE-8);
  const w=Math.round(Math.max(minSz.w,Math.min(width,maxW))),h=Math.round(Math.max(minSz.h,Math.min(height,maxH)));
  const rawLeft=Math.round((innerWidth-w)/2+cascade*24-48);
  const left=Math.round(Math.max(12,Math.min(innerWidth-w-12,rawLeft)));
  const rawTop=Math.round((innerHeight-DOCK_SAFE-h)/2+cascade*18-32);
  const top=Math.round(Math.max(WIN_TOP_MIN,Math.min(innerHeight-DOCK_SAFE-h,rawTop)));
  const initZ=noFocus?Math.max(25,zTop-1):++zTop;
  Object.assign(el.style,{width:w+'px',height:h+'px',left:left+'px',top:top+'px',zIndex:initZ});
  el.innerHTML=`
   <div class="titlebar">
     <div class="tb-left">
       <div class="lights">
         <div class="light r" title="${esc(t('win.tb.close'))}"><svg viewBox="0 0 12 12"><path d="M3.4 3.4L8.6 8.6M8.6 3.4L3.4 8.6" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg></div>
         <div class="light y" title="${esc(t('win.tb.minimize'))}"><svg viewBox="0 0 12 12"><path d="M2.6 6H9.4" stroke="currentColor" stroke-width="1.55" stroke-linecap="round"/></svg></div>
         <div class="light g" title="${esc(t('win.tb.fullscreenHint',{key:api?.platform==='win32'?'Alt':'⌥'}))}"><svg class="g-fs" viewBox="0 0 12 12"><path d="M2.8 9.2V4.9L7.1 9.2H2.8ZM9.2 2.8V7.1L4.9 2.8H9.2Z" fill="currentColor"/></svg><svg class="g-plus" viewBox="0 0 12 12"><path d="M6 2.6V9.4M2.6 6H9.4" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg></div>
       </div>
       ${kind==='web'?`<div class="tab-scroll-wrap empty">
         <button class="ts-nav prev off" title="${esc(t('win.tb.scrollTabsLeft'))}">${svg('chevron-left',14)}</button>
         <div class="tab-strip"></div>
         <button class="ts-nav next off" title="${esc(t('win.tb.scrollTabsRight'))}">${svg('chevron-right',14)}</button>
         <button class="tab-ov-btn" title="${esc(t('win.tab.allTabsTitle'))}"></button>
       </div>`:''}
     </div>
     ${kind==='web'?`
     <div class="sitepill">
       <div class="pill-compact" title="${esc(t('win.tb.pillHint'))}"><div class="spin"></div><span class="pill-name">${esc(title)}</span></div>
       <div class="pill-expand">
         <button class="dyn-btn dyn-back" title="${esc(t('win.tb.collapse'))}">${svg('chevron-left',15)}</button>
         <input class="addr" placeholder="${esc(t('win.tb.addrPlaceholder'))}" spellcheck="false">
         <button class="dyn-btn b-copy" title="${esc(t('win.tb.copyLink'))}">${svg('copy',14)}</button>
         <button class="dyn-btn b-go" title="${esc(t('win.tb.go'))}">${svg('arrow-right',14)}</button>
       </div>
     </div>
     <div class="win-tools">
       <div class="wt-util-pill" role="group">
         <button class="tbtn wt-ai-pip" title="${esc(t('win.tb.aiHandbackTitle'))}" aria-label="${esc(t('win.tb.aiHandback'))}"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.0" stroke-linecap="round" stroke-linejoin="round"><path d="M12 8V4H8"/><rect width="16" height="12" x="4" y="8" rx="2"/><path d="M2 14h2"/><path d="M20 14h2"/><path d="M15 13v2"/><path d="M9 13v2"/></svg></button>
         <button class="tbtn wt-ai-auth" title="${esc(t('win.tb.aiSyncAuthTitle'))}" aria-label="${esc(t('win.tb.aiSyncAuth'))}"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.0" stroke-linecap="round" stroke-linejoin="round"><path d="M2.586 17.414A2 2 0 0 0 2 18.828V21a1 1 0 0 0 1 1h3a1 1 0 0 0 1-1v-1a1 1 0 0 1 1-1h1a1 1 0 0 0 1-1v-1a1 1 0 0 1 1-1h.172a2 2 0 0 0 1.414-.586l.814-.814a6.5 6.5 0 1 0-4-4z"/><circle cx="16.5" cy="7.5" r=".5" fill="currentColor"/></svg></button>
         <button class="tbtn zbtn wt-zoom" title="${esc(t('win.tb.zoomTitle'))}"><span class="zval">100%</span></button>
         <button class="tbtn wt-incog" title="${esc(t('win.tb.incognitoBtn'))}">${svg('shield',14)}</button>
         <button class="tbtn wt-focus" title="${esc(t('win.tb.exitFocusTitle',{key:api?.platform==='win32'?'Ctrl+Shift+F':'⇧⌘F'}))}">${svg('eye-off',14)}</button>
         <button class="tbtn wt-pin" title="${esc(t('win.tb.unpinTitle'))}">${svg('pin',14)}</button>
         <button class="tbtn wt-cws-install" title="${esc(t('win.tb.cwsInstallTitle'))}"><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3v12m0 0l-4-4m4 4l4-4"/><path d="M4 17v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2"/></svg><span>${esc(t('win.tb.cwsInstall'))}</span></button>
         <div class="wt-ext-pins"></div>
         <button class="tbtn wt-ext" title="${esc(t('win.tb.extensions'))}">${svg('blocks',14)}</button>
         <button class="tbtn wt-star" title="${esc(t('win.tb.starTitle',{key:api?.platform==='win32'?'Ctrl+D':'⌘D'}))}">${svg('star',14)}</button>
         <button class="tbtn wt-reload" title="${esc(t('win.tb.reloadTitle',{key:api?.platform==='win32'?'Ctrl+R':'⌘R'}))}">${svg('rotate-cw',14)}</button>
         <button class="tbtn wt-prefs" title="${esc(t('win.tb.sitePrefs'))}">${svg('tune',14)}</button>
         <button class="tbtn wt-overflow" title="${esc(t('win.tb.moreTools'))}"><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="1.4" fill="currentColor"/><circle cx="19" cy="12" r="1.4" fill="currentColor"/><circle cx="5" cy="12" r="1.4" fill="currentColor"/></svg></button>
       </div>
       <div class="wt-nav-pill" role="group">
         <button class="tbtn wt-back off" title="${esc(t('win.tb.backTitle',{key:api?.platform==='win32'?'Alt+←':'⌘['}))}">${svg('chevron-left',16)}</button>
         <button class="tbtn wt-fwd off" title="${esc(t('win.tb.fwdTitle',{key:api?.platform==='win32'?'Alt+→':'⌘]'}))}">${svg('chevron-right',16)}</button>
       </div>
     </div>`
     :`<div class="tb-sys-title">${esc(title)}</div>`}
   </div>
   ${kind==='web'?'<div class="wpop"></div>':''}
   <div class="progress"><i></i></div>
   <div class="winbody ${kind==='dom'?'dom':''}"></div>
   ${kind==='web'?`<div class="ai-pip-hud" title="${esc(t('win.ai.pipHudTitle'))}"><span class="ai-hud-dot"></span><span class="ai-hud-txt">${esc(t('win.ai.pipHudRunning'))}</span><button type="button" class="ai-hud-drawer-btn" title="${esc(t('win.ai.dockToDrawer'))}">${esc(t('win.ai.dockToDrawer'))}</button></div>`:''}
   <div class="rsz n"></div><div class="rsz s"></div><div class="rsz e"></div><div class="rsz w"></div>
   <div class="rsz nw"></div><div class="rsz ne"></div><div class="rsz sw"></div><div class="rsz se"></div>`;
  $('#winlayer').appendChild(el);
  const W={el,kind,url,dockUrl:url,title,minimized:false,maxed:false,fullscreen:false,pinned:false,focusMode:false,prev:null,id:null,tabs:[],closedTabs:[],thumb:'',animating:false,dragging:false,resizing:false,frozen:false,freezing:null,popMode:null,anim:null};
  windows.set(key,W);
  let sx=0,sy=28;
  if(fromEl&&fromEl.getBoundingClientRect){
    const fr=fromEl.getBoundingClientRect();
    const cx=left+w/2,cy=top+h/2;
    sx=Math.max(-160,Math.min(160,(fr.left+fr.width/2-cx)*0.22));
    sy=Math.max(-120,Math.min(140,(fr.top+fr.height/2-cy)*0.22));
  }
  W.animating=true;
  el.classList.add('animating');
  if(typeof el.animate==='function'){
    el.style.opacity='0';
    const startOpen=()=>{
      if(W.closing||!windows.has(key))return;
      const wa=el.animate([
        {transform:`translate3d(${Math.round(sx)}px,${Math.round(sy)}px,0) scale(.92)`,opacity:0},
        {transform:'translate3d(0,0,0) scale(1)',opacity:1}
      ],{duration:kind==='dom'?280:260,easing:'cubic-bezier(0.22, 1.04, 0.36, 1)',fill:'both'});
      let doneCalled=false;
      let fallbackT=null;
      const finishOpen=()=>{
        if(doneCalled)return;doneCalled=true;
        clearTimeout(fallbackT);
        try{wa.cancel()}catch{}
        el.classList.remove('animating');
        el.style.transform='';el.style.opacity='';
        W.animating=false;W.anim=null;
        if(!W.closing&&windows.has(key)){
          onOpenDone&&onOpenDone(W);
          layoutViews();
        }
      };
      wa.onfinish=finishOpen;
      wa.oncancel=()=>{clearTimeout(fallbackT);el.classList.remove('animating');el.style.transform='';el.style.opacity='';W.animating=false;W.anim=null};
      fallbackT=setTimeout(finishOpen,api?.platform==='win32'?480:340);
      W.anim={cancel:()=>{doneCalled=true;clearTimeout(fallbackT);try{wa.cancel()}catch{}}};
    };
    const launchOpen=()=>api?.platform==='win32'?requestAnimationFrame(startOpen):startOpen();
    freezeOverlappedWebViews({left,top,right:left+w,bottom:top+h},initZ,W).then(launchOpen);
  }else{
    el.classList.remove('animating');el.style.transform='';el.style.opacity='';W.animating=false;W.anim=null;onOpenDone&&onOpenDone(W);layoutViews();
  }
  el.addEventListener('pointerdown',e=>{if(e.target?.closest?.('.light.r'))return;if(W.aiManaged&&W.aiPip){if(e.target?.closest?.('.ai-pip-hud'))return;setAiPipMode(W,false,true);return;}if(!W.el.classList.contains('focused'))focusWindow(key)},true);
  const aiAuthBtn=el.querySelector('.wt-ai-auth');
  if(aiAuthBtn)aiAuthBtn.onclick=async e=>{
    e.stopPropagation();
    if(!W.id||typeof api?.mcpSyncPersonalAuth!=='function')return;
    aiAuthBtn.disabled=true;
    try{
      const res=await api.mcpSyncPersonalAuth(W.id,{
        confirmTitle:t('win.tb.aiMountAuthConfirmTitle'),
        confirmMessage:t('win.tb.aiMountAuthConfirmMsg',{domain:'{domain}'}),
        confirmDetail:t('win.tb.aiMountAuthConfirmDetail'),
        allowLabel:t('win.tb.aiMountAuthAllow'),
        cancelLabel:t('win.tb.aiMountAuthCancel'),
      });
      if(res?.ok){
        const shared=!!res.shared;
        aiAuthBtn.classList.toggle('active',shared);
        aiAuthBtn.title=t(shared?'win.tb.aiMountAuthActiveTitle':'win.tb.aiSyncAuthTitle');
        toast(t(shared?'win.tb.aiMountAuthOn':'win.tb.aiMountAuthOff',{domain:res.domain||''}));
      }else if(!res?.canceled){
        toast(t('win.tb.aiSyncAuthFail'));
      }
    }catch{
      toast(t('win.tb.aiSyncAuthFail'));
    }finally{
      aiAuthBtn.disabled=false;
    }
  };
  const aiPipBtn=el.querySelector('.wt-ai-pip');
  if(aiPipBtn)aiPipBtn.onclick=e=>{e.stopPropagation();setAiPipMode(W,true,true)};
  el.querySelector('.light.r').onclick=e=>{e.stopPropagation();closeWindow(key)};
  el.querySelector('.light.y').onclick=e=>{e.stopPropagation();minimizeWindow(key)};
  const green=el.querySelector('.light.g');
  green.onclick=e=>{
    e.stopPropagation();
    closeGreenPop();
    if(e.altKey)toggleMax(key);
    else toggleFullScreen(key);
  };
  let greenT=null;
  green.addEventListener('mouseenter',()=>{
    clearTimeout(greenPopHideT);
    clearTimeout(greenT);
    greenT=setTimeout(()=>openGreenPop(key,green),280);
  });
  green.addEventListener('mouseleave',()=>{
    clearTimeout(greenT);
    scheduleCloseGreenPop();
  });
  dragWindow(key);wireAiPipHud(key);resizeWindow(key);
  if(!noFocus)focusWindow(key);
  return W;
}
function bumpWinZ(W){
  if(W.aiManaged&&W.aiPip){
    if(++zAiPipTop>22){
      const aps=[...windows.values()].filter(w=>w.aiManaged&&w.aiPip).sort((a,b)=>(+a.el.style.zIndex||0)-(+b.el.style.zIndex||0));
      let z=10;aps.forEach(w=>{w.el.style.zIndex=Math.min(22,z++);});zAiPipTop=Math.min(22,z);
    }
    W.el.style.zIndex=Math.min(22,zAiPipTop);
  }else if(W.pinned){
    if(++zPinTop>255){
      const ps=[...windows.values()].filter(w=>w.pinned&&!(w.aiManaged&&w.aiPip)).sort((a,b)=>(+a.el.style.zIndex||0)-(+b.el.style.zIndex||0));
      let z=155;ps.forEach(w=>{w.el.style.zIndex=z++;});zPinTop=z;
    }
    W.el.style.zIndex=zPinTop;
  }else{
    if(++zTop>140){
      const ns=[...windows.values()].filter(w=>!w.pinned&&!(w.aiManaged&&w.aiPip)).sort((a,b)=>(+a.el.style.zIndex||0)-(+b.el.style.zIndex||0));
      let z=25;ns.forEach(w=>{w.el.style.zIndex=z++;});zTop=z;
    }
    W.el.style.zIndex=zTop;
  }
}
function dismissAiAlertsForWin(winId){
  if(winId===undefined||winId===null||winId==='')return;
  const escId=CSS.escape(String(winId));
  document.querySelectorAll(`.panvo-alert[data-login-win="${escId}"],.panvo-alert[data-takeover-win="${escId}"]`).forEach(el=>el.remove());
}
function exitFullscreenQuietly(o){
  if(!o||!o.fullscreen||o.closing)return;
  if(typeof cancelFocusBarAnim==='function')cancelFocusBarAnim(o);
  clearTimeout(o._fst);o._fst=null;
  clearTimeout(o._fsThumbT);o._fsThumbT=null;
  if(o._fsAnim){try{o._fsAnim.cancel();}catch{}o._fsAnim=null;}
  o.animating=false;
  o.frozen=false;
  o.el.style.transform='';
  o.el.style.transformOrigin='';
  o.el.style.willChange='';
  o.fullscreen=false;
  o.el.classList.remove('win-fs','focus-reveal');
  o.maxed=!!o._wasMaxedBeforeFs;
  if(o.maxed){
    o.el.style.left='6px';o.el.style.top=WIN_TOP_MIN+'px';
    o.el.style.width=(innerWidth-12)+'px';
    o.el.style.height=(innerHeight-WIN_TOP_MIN-DOCK_SAFE)+'px';
  }else if(o.prev){
    o.el.style.left=o.prev.left;o.el.style.top=o.prev.top;
    o.el.style.width=o.prev.width;o.el.style.height=o.prev.height;
  }
  o.el.classList.toggle('maxed',o.maxed);
}
function focusWindow(key,opts){
  const W=windows.get(key);if(!W)return;
  const wasFocused=W.el.classList.contains('focused');
  closeSearchHistory();closeEngineDropdown();
  if(!W.fullscreen){
    windows.forEach(o=>{if(o!==W&&o.fullscreen&&!o.closing)exitFullscreenQuietly(o);});
  }
  bumpWinZ(W);
  windows.forEach((w,k)=>w.el.classList.toggle('focused',k===key));
  if(W.kind==='web'&&W.aiManaged&&!W.aiPip&&W.id)dismissAiAlertsForWin(W.id);
  const canPop=!!(opts?.animateFocus&&!wasFocused&&!W.dragging&&!W.resizing&&!W.animating&&!W.fullscreen&&!W.aiPip&&typeof W.el.animate==='function');
  if(canPop){
    const gen=(W._animGen=(W._animGen||0)+1);
    W.anim?.cancel();W.anim=null;
    W.animating=true;W._animDir='show';
    W.el.classList.add('animating');
    W.el.style.opacity='0';
    if(W.kind==='web'&&W.id){
      if(W.thumb&&!W.el.querySelector('img.thumb')){
        setWinThumb(W,W.thumb,false);
      }
      api.winBounds(W.id,null);
    }
    const r=W.el.getBoundingClientRect(),t=dockTargetRect(key);
    const dx=Math.round(t.x-(r.left+r.width/2)),dy=Math.round(t.y-(r.top+r.height/2));
    const finishPop=()=>{
      if(W._animGen!==gen)return;
      W.animating=false;W._animDir='';W.anim=null;
      W.el.classList.remove('animating');
      W.el.style.transform='';W.el.style.opacity='';
      if(_layoutViewsRaf){cancelAnimationFrame(_layoutViewsRaf);_layoutViewsRaf=0;}
      _layoutViewsNow();
      if(W.kind==='web'&&W.id){
        api.focusWin(W.id);
        clearTimeout(W._clearThumbT);
        W._clearThumbT=setTimeout(()=>{if(!W.frozen&&!W.dragging&&!W.resizing&&!W.animating)W.el.querySelector('img.thumb')?.remove();},80);
      }else{
        api.focusWin(0);
      }
    };
    const startPop=()=>{
      if(W._animGen!==gen||W.closing||!windows.has(key))return;
      W.anim=runWaapi(W.el,[
        {transform:`translate3d(${dx}px,${dy}px,0) scale(.08,.12)`,opacity:0},
        {transform:'translate3d(0,0,0) scale(1,1)',opacity:1}
      ],{duration:290,easing:'cubic-bezier(0.22, 1.04, 0.36, 1)',fill:'both'},{
        fallbackMs:api?.platform==='win32'?480:360,
        onFinish:finishPop,
        onCancel:()=>{if(W._animGen===gen){W.animating=false;W._animDir='';W.el.classList.remove('animating');W.el.style.transform='';W.el.style.opacity='';}},
      });
    };
    const launchPop=()=>api?.platform==='win32'?requestAnimationFrame(startPop):startPop();
    freezeOverlappedWebViews(r,+W.el.style.zIndex,W).then(launchPop);
    return;
  }
  if(_layoutViewsRaf){cancelAnimationFrame(_layoutViewsRaf);_layoutViewsRaf=0;}
  const prevSwFast=window._switchFastHide;
  if(opts?.switchFast)window._switchFastHide=true;
  try{_layoutViewsNow();}finally{window._switchFastHide=prevSwFast;}
  if(W.kind==='web'&&W.id)api.focusWin(W.id);
  else api.focusWin(0);
}
function togglePinWindow(key,keepPop=false){
  const W=windows.get(key);if(!W)return;
  W.pinned=!W.pinned;
  W.el.querySelector('.wt-pin')?.classList.toggle('pinned',W.pinned);
  scheduleWinToolbarOverflow(W);
  if(keepPop){
    bumpWinZ(W);
    windows.forEach((w,k)=>w.el.classList.toggle('focused',k===key));
    layoutViews();
  }else{
    focusWindow(key);
  }
  toast(t(W.pinned?'win.toast.pinned':'win.toast.unpinned'));
}
function dockTargetEl(key){
  const W=windows.get(key);
  let el=document.querySelector(`.dockitem[data-key="${CSS.escape(key)}"]`);
  if(!el&&key.startsWith('sys:'))el=document.querySelector(`.dockitem[data-key="sysbtn:${key.slice(4)}"]`);
  if(!el&&W?.url){
    const wk=winAppKeyOf(W);
    const items=dockItems();
    el=[...document.querySelectorAll('.dockitem')].find(d=>{
      const it=items.find(i=>i&&i.key===d.dataset.key);
      return it&&(!!it.isAi===!!W.aiManaged)&&(it.url===W.url||(wk&&it.siteKey&&it.siteKey===wk));
    });
  }
  return el;
}
function dockTargetRect(key){
  const el=dockTargetEl(key);
  const r=(el||$('#dock')).getBoundingClientRect();
  return {x:r.left+r.width/2,y:r.top+r.height/2,el};
}
function animSweepRect(r,t){
  const left=Math.min(r.left,t.x-24),top=Math.min(r.top,t.y-24);
  const right=Math.max(r.right,t.x+24),bottom=Math.max(r.bottom,t.y+24);
  return {left,top,right,bottom,width:right-left,height:bottom-top};
}
async function minimizeWindow(key){
  const W=windows.get(key);if(!W||W.closing)return;
  if(W.minimized&&!W.animating)return;
  api.closeExtPopup?.();
  const gen=(W._animGen=(W._animGen||0)+1);
  W.anim?.cancel();W.anim=null;
  if(!W._animRestoreZ){bumpWinZ(W);W._animRestoreZ=W.el.style.zIndex;}
  W.el.style.zIndex=260;
  W.animating=true;W._animDir='min';
  W.el.classList.add('animating');
  if(W.kind==='web'&&W.id){
    const reuseThumb=W.thumb&&W._thumbAt&&Date.now()-W._thumbAt<1500;
    if(!reuseThumb){
      const capMs=api?.platform==='win32'?50:110;
      const snap=await Promise.race([api.capture(W.id,true),new Promise(r=>setTimeout(()=>r(''),capMs))]).catch(()=>'');
      if(W._animGen!==gen||W.closing||!windows.has(key))return;
      if(snap){W.thumb=snap;W._thumbAt=Date.now();}
    }
    if(W.thumb&&!W.el.querySelector('img.thumb')){
      const img=document.createElement('img');img.className='thumb';img.src=W.thumb;
      W.el.querySelector('.winbody').appendChild(img);
      await Promise.race([img.decode?.().catch(()=>{}),new Promise(r=>setTimeout(r,30))]);
      await new Promise(r=>requestAnimationFrame(r));
      if(W._animGen!==gen||W.closing||!windows.has(key))return;
    }
    if(api.hideWinNow)await api.hideWinNow([W.id]).catch(()=>{});
    else api.winBounds(W.id,null);
    if(W._animGen!==gen||W.closing||!windows.has(key))return;
  }
  const r=W.el.getBoundingClientRect(),t=dockTargetRect(key);
  await freezeOverlappedWebViews(animSweepRect(r,t),undefined,W);
  if(W._animGen!==gen||W.closing||!windows.has(key))return;
  const dx=Math.round(t.x-(r.left+r.width/2)),dy=Math.round(t.y-(r.top+r.height/2));
  const finishMin=()=>{
    if(W._animGen!==gen)return;
    W.minimized=true;W.animating=false;W._animDir='';W.anim=null;
    if(W._animRestoreZ){W.el.style.zIndex=W._animRestoreZ;W._animRestoreZ='';}
    W.el.classList.remove('animating');
    W.el.classList.add('minimized');
    W.el.style.transform='';W.el.style.opacity='';
    W.el.querySelector('img.thumb')?.remove();
    if(t.el){
      clearTimeout(t.el._recvT);clearTimeout(t.el._bounceT);
      t.el.classList.remove('recv','bounce');
      requestAnimationFrame(()=>{
        t.el.classList.add('recv');
        t.el._recvT=setTimeout(()=>t.el.classList.remove('recv'),420);
      });
    }
    renderDock();layoutViews();
  };
  W.anim=runWaapi(W.el,[
    {transform:'translate3d(0,0,0) scale(1,1)',opacity:1},
    {transform:`translate3d(${dx}px,${dy}px,0) scale(.08,.12)`,opacity:0}
  ],{duration:270,easing:'cubic-bezier(0.32, 0, 0.2, 1)',fill:'forwards'},{onFinish:finishMin});
}
async function freezeOverlappedWebViews(targetRect,targetZ,excludeWin){
  const jobs=[],toHide=[];
  windows.forEach(w=>{
    if(w===excludeWin||w.kind!=='web'||!w.id||w.minimized||w.closing||w.frozen)return;
    const wz=+w.el.style.zIndex||0;
    if(targetZ!==undefined&&wz>=targetZ)return;
    const r=w.el.querySelector('.winbody')?.getBoundingClientRect();
    if(!r||!rectsOverlap(targetRect,r))return;
    toHide.push(w.id);
    jobs.push(freezeWin(w,true));
  });
  if(!jobs.length)return;
  await Promise.race([Promise.all(jobs),new Promise(r=>setTimeout(r,api?.platform==='win32'?120:280))]);
  await new Promise(r=>requestAnimationFrame(r));
  if(toHide.length){
    if(api.hideWinNow)await api.hideWinNow(toHide).catch(()=>{});
    else toHide.forEach(id=>api.winBounds(id,null));
  }
}
async function showWindow(key,opts){
  const W=windows.get(key);if(!W||W.closing)return;
  const wasMin=W.minimized||W._animDir==='min';
  const gen=(W._animGen=(W._animGen||0)+1);
  W.anim?.cancel();W.anim=null;
  W.minimized=false;W.el.classList.remove('minimized');
  if(wasMin&&opts?.instant){
    W.animating=false;W._animDir='';W.el.classList.remove('animating');
    if(W._animRestoreZ){W.el.style.zIndex=W._animRestoreZ;W._animRestoreZ='';}
    W.el.style.transform='';W.el.style.opacity='';
    W.el.querySelector('img.thumb')?.remove();W.thumb='';
    focusWindow(key);renderDock();
    return;
  }
  if(wasMin){
    bumpWinZ(W);
    W._animRestoreZ=W.el.style.zIndex;
    W.el.style.zIndex=260;
    windows.forEach((w,k)=>w.el.classList.toggle('focused',k===key));
    W.animating=true;W._animDir='show';
    W.el.classList.add('animating');
    W.el.style.opacity='0';
    if(W.kind==='web'&&W.id){
      api.winBounds(W.id,null);
      if(W.thumb&&!W.el.querySelector('img.thumb')){
        const img=document.createElement('img');img.className='thumb';img.src=W.thumb;
        W.el.querySelector('.winbody').appendChild(img);
        await Promise.race([img.decode?.().catch(()=>{}),new Promise(r=>setTimeout(r,30))]);
        if(W._animGen!==gen||W.closing||!windows.has(key))return;
      }
    }
    const r=W.el.getBoundingClientRect(),t=dockTargetRect(key);
    await freezeOverlappedWebViews(animSweepRect(r,t),undefined,W);
    if(W._animGen!==gen||W.closing||!windows.has(key))return;
    const dx=Math.round(t.x-(r.left+r.width/2)),dy=Math.round(t.y-(r.top+r.height/2));
    const finishShow=()=>{
      if(W._animGen!==gen)return;
      W.animating=false;W._animDir='';W.anim=null;
      if(W._animRestoreZ){W.el.style.zIndex=W._animRestoreZ;W._animRestoreZ='';}
      W.el.classList.remove('animating');
      W.el.style.transform='';W.el.style.opacity='';
      if(W.kind==='web'&&W.id){
        api.focusWin(W.id);
        renderDock();
        _layoutViewsNow();
      }else{
        W.el.querySelector('img.thumb')?.remove();
        renderDock();layoutViews();
      }
    };
    W.anim=runWaapi(W.el,[
      {transform:`translate3d(${dx}px,${dy}px,0) scale(.08,.12)`,opacity:0},
      {transform:'translate3d(0,0,0) scale(1,1)',opacity:1}
    ],{duration:290,easing:'cubic-bezier(0.22, 1.04, 0.36, 1)',fill:'both'},{onFinish:finishShow});
  }else{
    focusWindow(key,{animateFocus:!opts?.instant});renderDock();
  }
}
function toggleWindow(key){
  const W=windows.get(key);if(!W||W.closing)return;
  if(W.animating){
    if(W._animDir==='min')showWindow(key);
    else if(W._animDir==='show')minimizeWindow(key);
    return;
  }
  if(W.minimized)showWindow(key);
  else if(W.el.classList.contains('focused'))minimizeWindow(key);
  else focusWindow(key,{animateFocus:true});
}
function persistWinSize(W,w,h){
  if(!W||W.kind!=='web'||!W.id||W.detached||W.aiManaged)return;
  const rw=Math.max(480,Math.round(w||W.el.offsetWidth||1160));
  const rh=Math.max(340,Math.round(h||W.el.offsetHeight||720));
  const sk=W.siteKey||hostKeyOf(W.url);
  if(sk){
    store.sitePrefs=store.sitePrefs||{};
    store.sitePrefs[sk]={...(store.sitePrefs[sk]||{}),width:rw,height:rh};
  }
  api.setSitePref(W.id,{width:rw,height:rh});
}
async function closeWindow(key){
  const W=windows.get(key);if(!W||W.closing||W._closingPrep)return;
  W._closingPrep=true;
  api.closeExtPopup?.();
  if(W.aiManaged&&W.aiPip)reflowAiPipWindows();
  W._freezeGen=(W._freezeGen||0)+1;W.freezing=null;
  persistWinSize(W,W.fullscreen?innerWidth:W.el.offsetWidth,W.fullscreen?(innerHeight-WIN_TOP_MIN-DOCK_SAFE):W.el.offsetHeight);
  W.anim?.cancel();
  const finishClose=()=>{
    if(W.popMode)closeWinPop(W);
    if(key==='sys:settings'&&typeof window._panvoKbdRecCleanup==='function'){try{window._panvoKbdRecCleanup()}catch{}window._panvoKbdRecCleanup=null}
    if(W.kind==='web'){
      const ids=new Set((W.tabs||[]).map(t=>t.id));
      if(W.id)ids.add(W.id);
      ids.forEach(tid=>{api.winBounds(tid,null);api.closeWin(tid);});
    }
    const wasAiPip=!!(W.aiManaged&&W.aiPip);
    const closedAiId=W.aiManaged?W.id:null;
    W.el.remove();windows.delete(key);
    const rest=[...windows.entries()].filter(([,w])=>!w.minimized&&!w.closing&&!w._closingPrep&&!(w.aiManaged&&w.aiLocation==='drawer')).sort((a,b)=>(+a[1].el.style.zIndex||0)-(+b[1].el.style.zIndex||0));
    if(rest.length)focusWindow(rest[rest.length-1][0]);
    if(closedAiId!=null)window.panvoAiDrawer?.onWindowClosed?.(closedAiId);
    if(wasAiPip)reflowAiPipWindows({animate:true});
    renderDock();layoutViews();
  };
  if(W.minimized){
    W.closing=true;
    if(W.kind==='web'){
      const ids=new Set((W.tabs||[]).map(t=>t.id));
      if(W.id)ids.add(W.id);
      ids.forEach(tid=>api.winBounds(tid,null));
    }
    finishClose();
    return;
  }
  if(W.kind==='web'&&W.id&&!W.frozen){
    const reuseThumb=W.thumb&&W._thumbAt&&Date.now()-W._thumbAt<1500;
    if(!reuseThumb){
      const capMs=api?.platform==='win32'?50:140;
      const snap=await Promise.race([api.capture(W.id,true),new Promise(r=>setTimeout(()=>r(''),capMs))]).catch(()=>'');
      if(snap){W.thumb=snap;W._thumbAt=Date.now();}
    }
    if(W.thumb&&W.el.isConnected){
      W.el.querySelector('img.thumb')?.remove();
      const img=document.createElement('img');img.className='thumb';img.src=W.thumb;
      W.el.querySelector('.winbody').appendChild(img);
      await Promise.race([img.decode?.().catch(()=>{}),new Promise(r=>setTimeout(r,35))]);
      await new Promise(r=>requestAnimationFrame(r));
    }else if(W.el.isConnected&&!W.el.querySelector('img.thumb')){
      ensureWinResizeVeil(W);
      W.el.classList.add('resizing');
    }
  }
  W.closing=true;
  if(W.kind==='web'){
    const ids=new Set((W.tabs||[]).map(t=>t.id));
    if(W.id)ids.add(W.id);
    if(ids.size){
      if(api.hideWinNow)await api.hideWinNow([...ids],true).catch(()=>{});
      else ids.forEach(tid=>api.winBounds(tid,null));
    }
    if(!W.el.isConnected){finishClose();return}
    await new Promise(r=>requestAnimationFrame(r));
    if(!W.el.isConnected){finishClose();return}
  }
  W.el.classList.add('closing','animating');
  W.anim=runWaapi(W.el,[
    {transform:'translate3d(0,0,0) scale(1)',opacity:1},
    {transform:'translate3d(0,10px,0) scale(.95)',opacity:0}
  ],{duration:220,easing:'cubic-bezier(0.32, 0, 0.2, 1)',fill:'forwards'},{fallbackMs:280,onFinish:finishClose,onCancel:finishClose});
}
function ensureWinResizeVeil(W){
  const body=W?.el?.querySelector('.winbody');
  if(body&&!body.querySelector('.win-resize-veil')){
    const v=document.createElement('div');v.className='win-resize-veil';body.appendChild(v);
  }
}
function calcBodyBounds(W,rect,isFs){
  if(isFs)return {x:0,y:0,width:innerWidth,height:innerHeight};
  const dockEl=$('#dock');
  const dockTop=dockEl?dockEl.getBoundingClientRect().top:innerHeight-DOCK_SAFE;
  const padX=W.aiPip?2:6,topOff=W.aiPip?2:(W.focusMode?6:44),botOff=W.aiPip?28:6;
  const x=Math.round(rect.l+padX),y=Math.round(rect.t+topOff);
  const w=Math.max(0,Math.round(rect.w-padX*2));
  const rawH=Math.max(0,Math.round(rect.h-topOff-botOff));
  const h=Math.max(0,Math.min(rawH,Math.round(dockTop-4-y)));
  return {x,y,width:w,height:h};
}
async function animateRect(W,to,done){
  const gen=(W._animGen=(W._animGen||0)+1);
  W.anim?.cancel();W.anim=null;
  const from={l:W.el.offsetLeft,t:W.el.offsetTop,w:Math.max(1,W.el.offsetWidth),h:Math.max(1,W.el.offsetHeight)};
  clearTimeout(W._rvt);
  ensureWinResizeVeil(W);
  W.animating=true;
  W.el.classList.add('animating','resizing');
  if(W.kind==='web'&&W.id){
    if(W.thumb&&W._thumbAt&&Date.now()-W._thumbAt<4000){
      setWinThumb(W,W.thumb,true);
    }else{
      const snap=await Promise.race([api.capture(W.id,true),new Promise(r=>setTimeout(()=>r(''),60))]).catch(()=>'');
      if(snap){W.thumb=snap;W._thumbAt=Date.now();setWinThumb(W,snap,true);}
      else if(W.thumb)setWinThumb(W,W.thumb,true);
      else W.el.querySelector('img.thumb')?.remove();
    }
    api.winBounds(W.id,null);
    api.winPreAdapt(W.id,calcBodyBounds(W,to,false),{immediate:true,allowReload:true});
  }
  const sweepRect={
    left:Math.min(from.l,to.l),top:Math.min(from.t,to.t),
    right:Math.max(from.l+from.w,to.l+to.w),bottom:Math.max(from.t+from.h,to.t+to.h),
  };
  await freezeOverlappedWebViews(sweepRect,+W.el.style.zIndex||undefined,W);
  if(W._animGen!==gen||W.closing)return;
  if(typeof W.el.animate==='function'&&to.w>0&&to.h>0){
    Object.assign(W.el.style,{
      left:Math.round(to.l)+'px',top:Math.round(to.t)+'px',
      width:Math.round(to.w)+'px',height:Math.round(to.h)+'px',
      transformOrigin:'top left'
    });
    const dx=Math.round(from.l-to.l),dy=Math.round(from.t-to.t);
    const sx=Math.max(0.05,from.w/to.w),sy=Math.max(0.05,from.h/to.h);
    const wa=W.el.animate([
      {transform:`translate3d(${dx}px,${dy}px,0) scale(${sx.toFixed(4)},${sy.toFixed(4)})`},
      {transform:'translate3d(0,0,0) scale(1,1)'}
    ],{duration:240,easing:'cubic-bezier(0.22, 1, 0.36, 1)',fill:'both'});
    let doneCalled=false;
    let fallbackT=null;
    let followRaf=0;
    const syncAnimPopup=()=>{
      if(doneCalled||!W.animating)return;
      if(W.kind==='web'&&W.id&&window._activeExtPopupWinId!=null&&String(window._activeExtPopupWinId)===String(W.id)){
        const r=W.el.getBoundingClientRect();
        if(r.width>=160&&r.height>=120){
          api.syncExtPopupBounds?.(W.id,calcBodyBounds(W,{l:r.left,t:r.top,w:r.width,h:r.height},false));
        }
        followRaf=requestAnimationFrame(syncAnimPopup);
      }
    };
    if(W.kind==='web'&&W.id&&window._activeExtPopupWinId!=null&&String(window._activeExtPopupWinId)===String(W.id)){
      followRaf=requestAnimationFrame(syncAnimPopup);
    }
    const finishRect=()=>{
      if(doneCalled)return;doneCalled=true;
      clearTimeout(fallbackT);
      if(followRaf){cancelAnimationFrame(followRaf);followRaf=0;}
      try{wa.cancel()}catch{}
      W.el.classList.remove('animating');
      W.el.style.transform='';W.el.style.transformOrigin='';
      if(W._animGen!==gen)return;
      W.animating=false;W.anim=null;
      layoutViews();done&&done();
      W._rvt=setTimeout(()=>{if(!W.resizing&&!W.animating)W.el.classList.remove('resizing')},120);
    };
    wa.onfinish=finishRect;
    wa.oncancel=()=>{clearTimeout(fallbackT);if(followRaf){cancelAnimationFrame(followRaf);followRaf=0;}W.el.classList.remove('animating');W.el.style.transform='';W.el.style.transformOrigin='';};
    fallbackT=setTimeout(finishRect,300);
    W.anim={cancel:()=>{doneCalled=true;clearTimeout(fallbackT);if(followRaf){cancelAnimationFrame(followRaf);followRaf=0;}try{wa.cancel()}catch{}W.el.classList.remove('animating');W.el.style.transform='';W.el.style.transformOrigin='';}};
  }else{
    Object.assign(W.el.style,{left:Math.round(to.l)+'px',top:Math.round(to.t)+'px',width:Math.round(to.w)+'px',height:Math.round(to.h)+'px'});
    W.el.classList.remove('animating');
    W.animating=false;W.anim=null;
    layoutViews();done&&done();
    W._rvt=setTimeout(()=>{if(!W.resizing&&!W.animating)W.el.classList.remove('resizing')},120);
  }
}
function toggleMax(key){
  const W=windows.get(key);if(!W||W.closing)return;
  if(W.fullscreen){toggleFullScreen(key);return}
  bumpWinZ(W);
  const maxW=innerWidth-12,maxH=innerHeight-WIN_TOP_MIN-DOCK_SAFE;
  const curW=parseFloat(W.el.style.width)||W.el.offsetWidth,curH=parseFloat(W.el.style.height)||W.el.offsetHeight;
  const isActuallyMaxed=curW>=maxW-24&&curH>=maxH-24;
  const fallbackRect=()=>{
    const fw=Math.min(1160,Math.max(760,innerWidth-80));
    const fh=Math.min(720,Math.max(520,innerHeight-WIN_TOP_MIN-DOCK_SAFE-40));
    return{l:Math.max(12,Math.round((innerWidth-fw)/2)),t:Math.max(WIN_TOP_MIN+8,Math.round((innerHeight-DOCK_SAFE-fh)/2)),w:fw,h:fh};
  };
  if(isActuallyMaxed){
    const prev=W.prev;W.maxed=false;W.el.classList.remove('maxed');
    const pw=prev?parseFloat(prev.width):NaN,ph=prev?parseFloat(prev.height):NaN;
    const pl=prev?parseFloat(prev.left):NaN,pt=prev?parseFloat(prev.top):NaN;
    const prevValid=Number.isFinite(pw)&&Number.isFinite(ph)&&Number.isFinite(pl)&&Number.isFinite(pt)&&(pw<maxW-24||ph<maxH-24);
    const to=prevValid?{l:pl,t:pt,w:pw,h:ph}:fallbackRect();
    persistWinSize(W,to.w,to.h);
    animateRect(W,to);
  }else{
    W.prev={left:W.el.style.left,top:W.el.style.top,width:W.el.style.width,height:W.el.style.height};
    W.maxed=true;W.el.classList.add('maxed');
    const to={l:6,t:WIN_TOP_MIN,w:maxW,h:maxH};
    persistWinSize(W,to.w,to.h);
    animateRect(W,to);
  }
  focusWindow(key);
}
async function toggleFullScreen(key){
  const W=windows.get(key);if(!W||W.closing)return;
  closeGreenPop();
  clearTimeout(W._fst);W._fst=null;
  clearTimeout(W._fsThumbT);W._fsThumbT=null;
  if(W._fsAnim){try{W._fsAnim.cancel();}catch{}W._fsAnim=null;}
  W.el.style.transform='';
  W.el.style.transformOrigin='';
  W.el.style.willChange='';

  const fromRect=W.fullscreen
    ? {left:0,top:0,width:innerWidth,height:innerHeight}
    : W.el.getBoundingClientRect();

  W.animating=true;
  cancelFocusBarAnim(W);
  W._focusBarP=0;
  ensureWinResizeVeil(W);
  W.el.classList.add('animating','resizing');
  if(W.kind==='web'&&W.id){
    const reuseThumb=W.thumb&&W._thumbAt&&Date.now()-W._thumbAt<1500;
    if(!reuseThumb){
      const capMs=api?.platform==='win32'?50:150;
      const snap=await Promise.race([api.capture(W.id,true),new Promise(r=>setTimeout(()=>r(''),capMs))]).catch(()=>'');
      if(snap){W.thumb=snap;W._thumbAt=Date.now();}
    }
    if(W.closing)return;
    if(W.thumb)setWinThumb(W,W.thumb,true);
    W.frozen=false;W.freezing=null;
    api.winBounds(W.id,null);
  }
  if(W.fullscreen){
    W.fullscreen=false;
    W.el.classList.remove('win-fs','focus-reveal');
    W.maxed=!!W._wasMaxedBeforeFs;
    if(W.maxed){
      W.el.style.left='6px';W.el.style.top=WIN_TOP_MIN+'px';
      W.el.style.width=(innerWidth-12)+'px';
      W.el.style.height=(innerHeight-WIN_TOP_MIN-DOCK_SAFE)+'px';
    }else if(W.prev){
      W.el.style.left=W.prev.left;W.el.style.top=W.prev.top;
      W.el.style.width=W.prev.width;W.el.style.height=W.prev.height;
    }
    W.el.classList.toggle('maxed',W.maxed);
    toast(t('win.toast.exitedFullscreen'));
  }else{
    W._wasMaxedBeforeFs=!!W.maxed;
    if(!W.fullscreen&&!W.maxed)W.prev={left:W.el.style.left,top:W.el.style.top,width:W.el.style.width,height:W.el.style.height};
    W.maxed=false;W.el.classList.remove('maxed');
    W.fullscreen=true;
    W.el.classList.add('win-fs');
    toast(t('win.toast.enteredFullscreen'));
  }
  W.el.classList.toggle('win-fs',W.fullscreen);
  api.setWinFullscreenActive?.(W.fullscreen);
  void W.el.offsetWidth;
  focusWindow(key);
  if(W.kind==='web'&&W.id){
    const targetB=W.fullscreen
      ? calcBodyBounds(W,null,true)
      : calcBodyBounds(W,{l:W.el.offsetLeft,t:W.el.offsetTop,w:W.el.offsetWidth,h:W.el.offsetHeight},false);
    api.winPreAdapt(W.id,targetB,{immediate:true,allowReload:true,thumb:W.thumb||''});
  }

  const finishFs=()=>{
    clearTimeout(W._fst);W._fst=null;
    W._fsAnim=null;
    W.el.style.transform='';
    W.el.style.transformOrigin='';
    W.el.style.willChange='';
    W.el.classList.remove('animating','resizing');
    W.animating=false;
    W.frozen=false;
    layoutViews();
    if(W.kind==='web'&&W.el.querySelector('img.thumb')){
      clearTimeout(W._fsThumbT);
      W._fsThumbT=setTimeout(()=>{
        W._fsThumbT=null;
        if(!W.frozen&&!W.dragging&&!W.resizing&&!W.animating){
          W.el.querySelector('img.thumb')?.remove();
        }
      },160);
    }
  };

  const toRect=W.fullscreen
    ? {left:0,top:0,width:innerWidth,height:innerHeight}
    : W.el.getBoundingClientRect();
  const reducedMotion=typeof matchMedia==='function'&&matchMedia('(prefers-reduced-motion: reduce)').matches;
  const canFlip=!reducedMotion
    && typeof W.el.animate==='function'
    && fromRect.width>40 && fromRect.height>40
    && toRect.width>40 && toRect.height>40
    && (Math.abs(fromRect.width-toRect.width)>8 || Math.abs(fromRect.height-toRect.height)>8);

  if(canFlip){
    const dx=Math.round(fromRect.left-toRect.left);
    const dy=Math.round(fromRect.top-toRect.top);
    const sx=fromRect.width/toRect.width;
    const sy=fromRect.height/toRect.height;
    const dur=W.fullscreen?200:220;
    W.el.style.transformOrigin='0 0';
    W.el.style.willChange='transform';
    const anim=W.el.animate(
      [
        {
          transform:`translate3d(${dx}px,${dy}px,0) scale(${sx.toFixed(4)},${sy.toFixed(4)})`,
          borderRadius:W.fullscreen?'12px':'0px',
        },
        {
          transform:'translate3d(0,0,0) scale(1,1)',
          borderRadius:W.fullscreen?'0px':'12px',
        },
      ],
      {duration:dur,easing:'cubic-bezier(0.22, 1, 0.36, 1)',fill:'none'}
    );
    W._fsAnim=anim;
    anim.onfinish=()=>{if(W._fsAnim===anim)finishFs();};
    anim.oncancel=()=>{if(W._fsAnim===anim){W._fsAnim=null;}};
    W._fst=setTimeout(()=>{if(W._fsAnim===anim)finishFs();},dur+60);
  }else{
    W._fst=setTimeout(finishFs,90);
  }
}
function tileWin(key,mode){
  const W=windows.get(key);if(!W||W.closing)return;
  closeGreenPop();
  if(W.fullscreen){W.fullscreen=false;W.el.classList.remove('win-fs','focus-reveal')}
  if(!W.maxed)W.prev={left:W.el.style.left,top:W.el.style.top,width:W.el.style.width,height:W.el.style.height};
  const topY=WIN_TOP_MIN,tileH=innerHeight-topY-DOCK_SAFE,hw=Math.floor(innerWidth/2),hh=Math.floor(tileH/2);
  let to;
  if(mode==='fill')to={l:6,t:WIN_TOP_MIN,w:innerWidth-12,h:innerHeight-WIN_TOP_MIN-DOCK_SAFE};
  else if(mode==='center'){
    const cw=Math.round(Math.min(innerWidth-48,Math.max(820,innerWidth*0.78)));
    const ch=Math.round(Math.min(tileH-24,Math.max(520,tileH*0.86)));
    to={l:Math.round((innerWidth-cw)/2),t:topY+Math.round((tileH-ch)/2),w:cw,h:ch};
  }else if(mode==='left')to={l:0,t:topY,w:hw,h:tileH};
  else if(mode==='right')to={l:hw,t:topY,w:innerWidth-hw,h:tileH};
  else if(mode==='top')to={l:0,t:topY,w:innerWidth,h:hh};
  else if(mode==='bottom')to={l:0,t:topY+hh,w:innerWidth,h:tileH-hh};
  else if(mode==='tl')to={l:0,t:topY,w:hw,h:hh};
  else if(mode==='tr')to={l:hw,t:topY,w:innerWidth-hw,h:hh};
  else if(mode==='bl')to={l:0,t:topY+hh,w:hw,h:tileH-hh};
  else to={l:hw,t:topY+hh,w:innerWidth-hw,h:tileH-hh};
  W.maxed=mode!=='center';W.el.classList.toggle('maxed',mode==='fill');
  persistWinSize(W,to.w,to.h);
  animateRect(W,to);focusWindow(key);
}
let greenPopHideT=null;
function closeGreenPop(){
  clearTimeout(greenPopHideT);
  const pop=$('#green-pop');
  if(pop&&pop.classList.contains('show')){pop.classList.remove('show');layoutViews();}
}
function scheduleCloseGreenPop(){
  clearTimeout(greenPopHideT);
  greenPopHideT=setTimeout(()=>closeGreenPop(),180);
}
function openGreenPop(key,anchor){
  const W=windows.get(key),pop=$('#green-pop');if(!W||!pop||!anchor)return;
  const tileBtn=(mode,tip,fillStyle)=>`<button class="gp-tile" data-gp="${mode}" title="${tip}"><span class="gp-scr"><span class="gp-fill" style="${fillStyle}"></span></span></button>`;
  pop.innerHTML=`
    <div class="gp-hd">${esc(t('win.tile.title'))}</div>
    <div class="gp-grid">
      ${tileBtn('left',esc(t('win.tile.left')),'left:2px;top:2px;bottom:2px;width:calc(50% - 3px)')}
      ${tileBtn('right',esc(t('win.tile.right')),'right:2px;top:2px;bottom:2px;width:calc(50% - 3px)')}
      ${tileBtn('top',esc(t('win.tile.top')),'left:2px;right:2px;top:2px;height:calc(50% - 3px)')}
      ${tileBtn('bottom',esc(t('win.tile.bottom')),'left:2px;right:2px;bottom:2px;height:calc(50% - 3px)')}
    </div>
    <div class="gp-grid">
      ${tileBtn('tl',esc(t('win.tile.tl')),'left:2px;top:2px;width:calc(50% - 3px);height:calc(50% - 3px)')}
      ${tileBtn('tr',esc(t('win.tile.tr')),'right:2px;top:2px;width:calc(50% - 3px);height:calc(50% - 3px)')}
      ${tileBtn('bl',esc(t('win.tile.bl')),'left:2px;bottom:2px;width:calc(50% - 3px);height:calc(50% - 3px)')}
      ${tileBtn('br',esc(t('win.tile.br')),'right:2px;bottom:2px;width:calc(50% - 3px);height:calc(50% - 3px)')}
    </div>
    <div class="gp-div"></div>
    <button class="gp-act" data-gp="fill"><span>${esc(t('win.tile.fill'))}</span><span class="gp-k">${esc(t(api?.platform==='win32'?'win.tile.fillKeyWin':'win.tile.fillKeyMac'))}</span></button>
    <button class="gp-act" data-gp="center"><span>${esc(t('win.tile.center'))}</span></button>
    <div class="gp-div"></div>
    <button class="gp-act" data-gp="fullscreen"><span>${esc(t(W.fullscreen?'win.tile.exitFullscreen':'win.tile.enterFullscreen'))}</span><span class="gp-k">${esc(t('win.tile.clickGreen'))}</span></button>`;
  const r=anchor.getBoundingClientRect();
  pop.style.left=Math.max(8,Math.min(innerWidth-236,r.left-10))+'px';
  pop.style.top=Math.min(innerHeight-240,r.bottom+8)+'px';
  pop.classList.add('show');
  layoutViews();
  pop.onmouseenter=()=>clearTimeout(greenPopHideT);
  pop.onmouseleave=()=>scheduleCloseGreenPop();
  pop.querySelectorAll('[data-gp]').forEach(btn=>btn.onclick=e=>{
    e.stopPropagation();
    const act=btn.dataset.gp;
    if(act==='fullscreen')toggleFullScreen(key);
    else tileWin(key,act);
  });
}
document.addEventListener('pointerdown',e=>{if(!e.target.closest?.('#green-pop,.light.g'))closeGreenPop()},true);
addEventListener('keydown',e=>{if(e.key==='Alt')document.body.classList.add('alt-held')});
addEventListener('keyup',e=>{if(e.key==='Alt')document.body.classList.remove('alt-held')});
addEventListener('blur',()=>document.body.classList.remove('alt-held'));
function cancelFocusBarAnim(W){
  if(!W)return;
  if(W._focusBarRaf){clearInterval(W._focusBarRaf);W._focusBarRaf=0;}
  W._focusBarTarget=null;
  W._focusBarP=0;
  W._focusBarShift=0;
  W._focusRevealing=false;
  W._focusClosing=false;
  const tb=W.el?.querySelector?.('.titlebar');
  if(tb){tb.style.transition='';tb.style.transform='';tb.style.opacity='';tb.style.pointerEvents='';}
}
function animateFocusBar(W,show){
  if(!W||W.kind!=='web'||W.closing||(!W.focusMode&&!W.fullscreen))return;
  const tb=W.el?.querySelector?.('.titlebar');
  const bodyEl=W.el?.querySelector?.('.winbody');
  if(!tb||!bodyEl)return;
  const target=show?1:0;
  if(W._focusBarTarget===target&&W._focusBarRaf)return;
  if(W._focusBarRaf){clearInterval(W._focusBarRaf);W._focusBarRaf=0;}
  clearTimeout(W._frt);W._frt=null;
  const barH=44;
  const maxShift=W.fullscreen?44:38;
  const startP=Number.isFinite(W._focusBarP)?W._focusBarP:(W.el.classList.contains('focus-reveal')?1:0);
  if(Math.abs(startP-target)<0.005){
    W._focusBarP=target;
    W._focusBarShift=Math.round(maxShift*target);
    W._focusBarTarget=null;
    W._focusRevealing=show;
    W._focusClosing=false;
    tb.style.transition='';tb.style.transform='';tb.style.opacity='';tb.style.pointerEvents='';
    W.el.classList.toggle('focus-reveal',show);
    layoutViews();
    return;
  }
  W._focusBarTarget=target;
  W._focusRevealing=show;
  W._focusClosing=!show;
  const reducedMotion=typeof matchMedia==='function'&&matchMedia('(prefers-reduced-motion: reduce)').matches;
  const dur=reducedMotion?0:(show?210:190);
  const dockEl=$('#dock');
  const dockTop=dockEl?dockEl.getBoundingClientRect().top:innerHeight-DOCK_SAFE;
  const r=bodyEl.getBoundingClientRect();
  const safeH=W.fullscreen?r.height:Math.max(0,Math.min(r.height,dockTop-4-r.top));
  const applyFrame=(p)=>{
    W._focusBarP=p;
    const shift=Math.round(maxShift*p);
    W._focusBarShift=shift;
    tb.style.transition='none';
    tb.style.transform=`translate3d(0,${Math.round((p-1)*barH)}px,0)`;
    tb.style.opacity=p.toFixed(3);
    tb.style.pointerEvents=p>0.5?'auto':'none';
    if(W.id&&!W.frozen&&!W.animating&&!W.resizing&&!W.dragging&&r.width>=120){
      api.winBounds(W.id,{x:r.left,y:r.top+shift,width:r.width,height:safeH,fullscreen:!!W.fullscreen});
    }
  };
  if(dur<=0){
    W._focusBarP=target;
    W._focusBarShift=Math.round(maxShift*target);
    W._focusBarTarget=null;
    W._focusClosing=false;
    tb.style.transition='';tb.style.transform='';tb.style.opacity='';tb.style.pointerEvents='';
    W.el.classList.toggle('focus-reveal',show);
    layoutViews();
    return;
  }
  const t0=performance.now();
  const step=()=>{
    if(W.closing||(!W.focusMode&&!W.fullscreen)){cancelFocusBarAnim(W);return;}
    const raw=Math.min(1,Math.max(0,(performance.now()-t0)/dur));
    const ease=1-Math.pow(1-raw,3);
    const p=startP+(target-startP)*ease;
    applyFrame(p);
    if(raw>=1){
      clearInterval(W._focusBarRaf);
      W._focusBarRaf=0;
      W._focusBarTarget=null;
      W._focusBarP=target;
      W._focusBarShift=Math.round(maxShift*target);
      W._focusRevealing=show;
      W._focusClosing=false;
      tb.style.transition='';tb.style.transform='';tb.style.opacity='';tb.style.pointerEvents='';
      W.el.classList.toggle('focus-reveal',show);
      _layoutViewsNow();
    }
  };
  applyFrame(startP);
  W._focusBarRaf=setInterval(step,16);
}
async function toggleFocusMode(W){
  if(!W||W.kind!=='web')return;
  clearTimeout(W._ftLeave);W._ftLeave=null;
  clearTimeout(W._frt);W._frt=null;
  cancelFocusBarAnim(W);
  W._focusBarP=0;
  W.animating=true;
  ensureWinResizeVeil(W);
  W.el.classList.add('animating','resizing');
  if(W.id){
    const reuseThumb=W.thumb&&W._thumbAt&&Date.now()-W._thumbAt<1500;
    if(!reuseThumb){
      const capMs=api?.platform==='win32'?50:150;
      const snap=await Promise.race([api.capture(W.id,true),new Promise(r=>setTimeout(()=>r(''),capMs))]).catch(()=>'');
      if(snap){W.thumb=snap;W._thumbAt=Date.now();}
    }
    if(W.thumb)setWinThumb(W,W.thumb,true);
    api.winBounds(W.id,null);
  }
  const tb=W.el.querySelector('.titlebar');
  const nextFocus=!W.focusMode;
  if(nextFocus&&tb&&typeof tb.animate==='function'){
    try{
      const fadeOut=tb.animate(
        [{opacity:1,transform:'translateY(0)'},{opacity:0,transform:'translateY(-4px)'}],
        {duration:180,easing:'cubic-bezier(0.22, 1, 0.36, 1)',fill:'forwards'}
      );
      await Promise.race([fadeOut.finished.catch(()=>{}),new Promise(r=>setTimeout(r,200))]);
      fadeOut.cancel();
    }catch{}
  }
  W.focusMode=nextFocus;
  W.el.classList.toggle('focus-mode',W.focusMode);
  if(W.id){
    const targetB=calcBodyBounds(W,{l:W.el.offsetLeft,t:W.el.offsetTop,w:W.el.offsetWidth,h:W.el.offsetHeight},!!W.fullscreen);
    api.winPreAdapt(W.id,targetB,{immediate:true,allowReload:false});
  }
  if(!W.focusMode){
    W.el.classList.remove('focus-reveal');
    if(tb&&typeof tb.animate==='function'){
      try{
        tb.animate(
          [{opacity:0,transform:'translateY(-4px)'},{opacity:1,transform:'translateY(0)'}],
          {duration:220,easing:'cubic-bezier(0.22, 1, 0.36, 1)'}
        );
      }catch{}
    }
  }
  W.el.querySelector('.wt-focus')?.classList.toggle('on',W.focusMode);
  scheduleWinToolbarOverflow(W);
  toast(W.focusMode?t('win.toast.focusOn',{key:api?.platform==='win32'?'Ctrl+Shift+F':'⇧⌘F'}):t('win.toast.focusOff'));
  clearTimeout(W._fmt);
  W._fmt=setTimeout(()=>{
    W.el.classList.remove('animating','resizing');
    W.animating=false;
    layoutViews();
  },240);
}
function openFindForWin(W){
  if(!W||W.kind!=='web'||!W.id)return;
  if(W.popMode)closeWinPop(W);
  const r=W.el.getBoundingClientRect();
  const w=304,h=38;
  const x=Math.max(12,Math.min(innerWidth-w-12,r.right-w-14));
  const y=Math.max(12,r.top+(W.focusMode?12:52));
  api.openFindPop(W.id,{x,y,width:w,height:h});
}
function hideSnapGuides(){$('#snap-gx')?.classList.remove('show');$('#snap-gy')?.classList.remove('show')}
function setWinThumb(W,src,isResize){
  if(!src||!W.el.isConnected)return null;
  clearTimeout(W._clearThumbT);
  const body=W.el.querySelector('.winbody');if(!body)return null;
  let img=body.querySelector('img.thumb');
  if(!img){img=document.createElement('img');img.className='thumb';body.appendChild(img)}
  img.classList.toggle('resizing',!!isResize);
  img.src=src;
  return img;
}
function clearWinThumb(W){clearTimeout(W._clearThumbT);W.el.querySelector('img.thumb')?.remove();if(W)W.thumb=''}
function freezeWin(W,fast=true,isResize=false){
  if(W.kind!=='web'||!W.id)return Promise.resolve();
  if(W.frozen){api.winBounds(W.id,null);return Promise.resolve()}
  W.frozen=true;
  const gen=(W._freezeGen=(W._freezeGen||0)+1);
  if(fast&&!isResize&&window._switchFastHide){
    api.winBounds(W.id,null);
    return Promise.resolve();
  }
  if(fast&&W.thumb&&W._thumbAt&&Date.now()-W._thumbAt<4000){
    setWinThumb(W,W.thumb,isResize);
    api.winBounds(W.id,null);
    return Promise.resolve();
  }
  const capMs=fast?(api?.platform==='win32'?140:240):(api?.platform==='win32'?650:520);
  W.freezing=Promise.race([api.capture(W.id,fast),new Promise(r=>setTimeout(()=>r(''),capMs))])
    .catch(()=>'')
    .then(async snap=>{
      if(W._freezeGen!==gen)return;
      W.freezing=null;
      const imgSrc=snap||W.thumb||'';
      if(snap){W.thumb=snap;W._thumbAt=Date.now();W._thumbHd=!fast;}
      if(imgSrc&&(W.frozen||W.dragging||W.resizing||W.animating)){
        const img=setWinThumb(W,imgSrc,isResize);
        if(img?.decode)await img.decode().catch(()=>{});
        if(W._freezeGen!==gen)return;
        // Wait one compositor frame so <img.thumb> is painted before hiding the native WebContentsView (prevents 1-frame flash).
        await new Promise(r=>requestAnimationFrame(r));
        if(W._freezeGen!==gen)return;
      }
      if(W.frozen||W.dragging||W.resizing||W.animating)api.winBounds(W.id,null);
    });
  return W.freezing;
}
function unfreezeWin(W,rect){
  if(W.kind!=='web'||!W.id)return;
  W._freezeGen=(W._freezeGen||0)+1;
  W.freezing=null;
  const hasThumb=!!W.el.querySelector('img.thumb');
  W.frozen=false;
  api.winBounds(W.id,rect);
  if(hasThumb){
    clearTimeout(W._clearThumbT);
    W._clearThumbT=setTimeout(()=>{
      if(!W.frozen&&!W.dragging&&!W.resizing&&!W.animating)W.el.querySelector('img.thumb')?.remove();
    },180);
  }
}
function dragWindow(key){
  const W=windows.get(key),bar=W.el.querySelector('.titlebar');
  bar.addEventListener('pointerdown',e=>{
    if(e.button!==0)return;
    if(e.target.closest('.light,.tbtn,input,.sitepill,.pill-expand,.dyn-btn,.wt-util-pill,.wt-nav-pill,.bg-tab,.ts-nav,.tab-ov-btn'))return;
    if(W.el.querySelector('.sitepill.open'))return;
    e.preventDefault();e.stopPropagation();
    window._winPointerDragging=true;
    if(typeof cancelWinSwitcher==='function')cancelWinSwitcher();
    if(W.popMode)closeWinPop(W);
    const pid=e.pointerId;
    try{bar.setPointerCapture(pid)}catch{}
    const sx=e.clientX,sy=e.clientY;
    const initLeft=W.el.offsetLeft,initTop=W.el.offsetTop,initW=W.el.offsetWidth,initH=W.el.offsetHeight,initMaxed=W.maxed;
    let ox=initLeft,oy=initTop,wasMaxed=initMaxed;
    let curX=ox,curY=oy,rafId=0;
    let winW=initW,winH=initH;
    const vw=innerWidth,vh=innerHeight;
    let maxTop=Math.max(WIN_TOP_MIN,vh-DOCK_SAFE-winH);
    const bodyEl=W.el.querySelector('.winbody');
    const wr0=W.el.getBoundingClientRect(),br0=bodyEl?bodyEl.getBoundingClientRect():wr0;
    const dockEl=$('#dock');
    const dockTop=dockEl?dockEl.getBoundingClientRect().top:vh-DOCK_SAFE;
    let bOffX=br0.left-wr0.left,bOffY=br0.top-wr0.top,bW=br0.width,bH=br0.height;
    let moved=false;
    const cleanup=()=>{
      window._winPointerDragging=false;
      window._winDragEndedAt=Date.now();
      if(rafId){cancelAnimationFrame(rafId);rafId=0}
      try{bar.releasePointerCapture(pid)}catch{}
      removeEventListener('pointermove',move);removeEventListener('pointerup',up);removeEventListener('pointercancel',up);removeEventListener('keydown',onKeyDown,true);
      if(W.aiManaged){
        window.panvoWinElements?.endDragShield?.();
        window.panvoWinElements?.setDrawerDropHighlight?.();
      }
      hideSnapGuides();
    };
    const cancelDrag=()=>{
      cleanup();
      if(!moved)return;
      W.el.style.transform='';
      Object.assign(W.el.style,{left:initLeft+'px',top:initTop+'px',width:initW+'px',height:initH+'px'});
      W.maxed=initMaxed;W.el.classList.toggle('maxed',initMaxed);
      W.dragging=false;W._dragThumbReady=false;W.el.classList.remove('dragging');
      if(W.kind==='web'&&W.id&&window._activeExtPopupWinId!=null&&String(window._activeExtPopupWinId)===String(W.id)){
        api.syncExtPopupBounds?.(W.id,calcBodyBounds(W,{l:initLeft,t:initTop,w:initW,h:initH},W.fullscreen));
      }
      layoutViews();
    };
    const onKeyDown=ev=>{
      if(ev.key==='Escape'){
        ev.preventDefault();ev.stopPropagation();
        cancelDrag();
      }
    };
    const flushFrame=()=>{
      rafId=0;
      if(!W.dragging)return;
      W.el.style.transform=`translate3d(${curX-ox}px,${curY-oy}px,0)`;
      if(W.kind==='web'&&W.id){
        const by=curY+bOffY;
        const safeH=W.fullscreen?bH:Math.max(0,Math.min(bH,dockTop-4-by));
        const liveRect={x:curX+bOffX,y:by,width:bW,height:safeH};
        if(!W._dragThumbReady)api.winBounds(W.id,liveRect);
        if(window._activeExtPopupWinId!=null&&String(window._activeExtPopupWinId)===String(W.id)){
          api.syncExtPopupBounds?.(W.id,liveRect);
        }
      }
    };
    const move=ev=>{
      const dist=Math.hypot(ev.clientX-sx,ev.clientY-sy);
      if(!moved&&dist>(wasMaxed?8:5)){
        moved=true;W.dragging=true;W.el.classList.add('dragging');
        if(W.aiManaged)window.panvoWinElements?.beginDragShield?.(()=>up());
        hideSnapGuides();
        api.edgeTarget(null);
        windows.forEach(o=>{
          if(o!==W&&o.kind==='web'&&o.id&&!o.minimized&&!o.closing&&!o.frozen)freezeWin(o,true);
        });
        if(wasMaxed){
          wasMaxed=false;W.maxed=false;W.el.classList.remove('maxed');
          const pw=Math.round(parseFloat(W.prev?.width)||1160),ph=Math.round(parseFloat(W.prev?.height)||720);
          const ratio=Math.max(0.15,Math.min(0.85,sx/Math.max(1,vw)));
          ox=Math.round(ev.clientX-pw*ratio);
          oy=Math.max(WIN_TOP_MIN,Math.round(ev.clientY-22));
          Object.assign(W.el.style,{width:pw+'px',height:ph+'px',left:ox+'px',top:oy+'px'});
          winW=pw;winH=ph;maxTop=Math.max(WIN_TOP_MIN,vh-DOCK_SAFE-winH);
          bW=Math.max(0,pw-12);bH=Math.max(0,ph-bOffY-6);
        }
        if(W.kind==='web'&&W.id){
          const freshThumbTtl=api?.platform==='win32'?60000:30000;
          const hasFreshThumb=!!(W.thumb&&W._thumbAt&&(Date.now()-W._thumbAt<freshThumbTtl));
          W._dragThumbReady=!!W.frozen;
          if(W.frozen){
            api.winBounds(W.id,null);
          }else if(hasFreshThumb){
            setWinThumb(W,W.thumb,false);
            W._dragThumbReady=true;
            api.winBounds(W.id,null);
          }else{
            const p=api.capture(W.id,true).catch(()=>'');
            p.then(async s=>{
              if(s){
                W.thumb=s;W._thumbAt=Date.now();
                if(W.dragging){
                  const img=setWinThumb(W,s,false);
                  if(img?.decode)await Promise.race([img.decode().catch(()=>{}),new Promise(r=>setTimeout(r,35))]);
                  await new Promise(r=>requestAnimationFrame(r));
                }
              }
              W._dragThumbReady=true;
              if(W.dragging)api.winBounds(W.id,null);
            });
          }
        }
      }
      if(!moved)return;
      curX=Math.round(Math.min(vw-120,Math.max(-winW+140,ox+ev.clientX-sx)));
      curY=Math.round(Math.max(WIN_TOP_MIN,Math.min(maxTop,oy+ev.clientY-sy)));
      if(W.aiManaged){
        window.panvoWinElements?.setDrawerDropHighlight?.(ev.clientX,ev.clientY);
      }
      if(!rafId)rafId=requestAnimationFrame(flushFrame);
    };
    const up=ev=>{
      cleanup();
      if(!moved)return;
      if(W.aiManaged&&ev&&window.panvoWinElements?.isPointInDrawer?.(ev.clientX,ev.clientY)){
        W.el.style.transform='';
        W.dragging=false;W._dragThumbReady=false;W.el.classList.remove('dragging');
        if(!W.aiPip){
          const nw=W.el.offsetWidth||parseFloat(W.el.style.width)||0,nh=W.el.offsetHeight||parseFloat(W.el.style.height)||0;
          if(nw>=640&&nh>=420)W._aiNormalRect={left:ox,top:oy,width:nw,height:nh};
          W.aiPip=true;W.pinned=false;W.maxed=false;W.fullscreen=false;
          W.el.classList.add('ai-pip');W.el.classList.remove('pinned','maxed','focused','win-fs');
          bumpWinZ(W);
        }
        W._customDesktopBounds=null;
        api.mcpSetLocation?.(W.id,'drawer',null).catch(()=>{});
        layoutViews();
        return;
      }
      W.el.style.transform='';
      W.el.style.left=curX+'px';
      W.el.style.top=curY+'px';
      if(W.aiManaged&&W.aiPip){
        W._customDesktopBounds={x:curX,y:curY,width:W.el.offsetWidth,height:W.el.offsetHeight};
        api.mcpSetLocation?.(W.id,'desktop',W._customDesktopBounds).catch(()=>{});
      }
      W.dragging=false;W._dragThumbReady=false;W.el.classList.remove('dragging');
      if(W.kind==='web'&&W.id&&window._activeExtPopupWinId!=null&&String(window._activeExtPopupWinId)===String(W.id)){
        api.syncExtPopupBounds?.(W.id,calcBodyBounds(W,{l:curX,t:curY,w:W.el.offsetWidth,h:W.el.offsetHeight},W.fullscreen));
      }
      layoutViews();
    };
    addEventListener('pointermove',move);addEventListener('pointerup',up);addEventListener('pointercancel',up);addEventListener('keydown',onKeyDown,true);
  });
  bar.addEventListener('dblclick',e=>{if(!e.target.closest('.light,.tbtn,input,.sitepill,.wt-util-pill,.wt-nav-pill,.bg-tab,.ts-nav,.tab-ov-btn'))toggleMax(key)});
}
function wireAiPipHud(key){
  const W=windows.get(key),hud=W?.el?.querySelector('.ai-pip-hud');
  if(!hud)return;
  const drawerBtn=hud.querySelector('.ai-hud-drawer-btn');
  if(drawerBtn){
    drawerBtn.addEventListener('pointerdown',e=>{e.stopPropagation();});
    drawerBtn.addEventListener('click',e=>{
      e.stopPropagation();e.preventDefault();
      if(!W.aiManaged||!W.id||W.closing)return;
      W._customDesktopBounds=null;
      api.mcpSetLocation?.(W.id,'drawer',null).catch(()=>{});
    });
  }
  hud.addEventListener('pointerdown',e=>{
    if(e.button!==0||!W.aiManaged||!W.aiPip||W.closing)return;
    if(e.target?.closest?.('.ai-hud-drawer-btn'))return;
    e.preventDefault();e.stopPropagation();
    const pid=e.pointerId;
    try{hud.setPointerCapture(pid)}catch{}
    const sx=e.clientX,sy=e.clientY;
    const ox=W.el.offsetLeft,oy=W.el.offsetTop;
    const winW=W.el.offsetWidth,winH=W.el.offsetHeight;
    const vw=innerWidth,vh=innerHeight;
    const maxTop=Math.max(WIN_TOP_MIN,vh-DOCK_SAFE-winH);
    let curX=ox,curY=oy,rafId=0,moved=false,done=false;
    const flushFrame=()=>{
      rafId=0;
      if(!W.dragging)return;
      W.el.style.transform=`translate3d(${curX-ox}px,${curY-oy}px,0)`;
    };
    const move=ev=>{
      const dist=Math.hypot(ev.clientX-sx,ev.clientY-sy);
      if(!moved&&dist>=5){
        moved=true;W.dragging=true;W.el.classList.add('dragging');
        bumpWinZ(W);
        window.panvoWinElements?.beginDragShield?.(()=>finish(null,true));
        api.edgeTarget(null);
        windows.forEach(o=>{
          if(o!==W&&o.kind==='web'&&o.id&&!o.minimized&&!o.closing&&!o.frozen)freezeWin(o,true);
        });
        if(W.kind==='web'&&W.id){
          const freshThumbTtl=api?.platform==='win32'?60000:30000;
          const hasFreshThumb=!!(W.thumb&&W._thumbAt&&(Date.now()-W._thumbAt<freshThumbTtl));
          W._dragThumbReady=!!W.frozen;
          if(W.frozen){
            api.winBounds(W.id,null);
          }else if(hasFreshThumb){
            setWinThumb(W,W.thumb,false);
            W._dragThumbReady=true;
            api.winBounds(W.id,null);
          }else{
            const p=api.capture(W.id,true).catch(()=>'');
            p.then(async s=>{
              if(s){
                W.thumb=s;W._thumbAt=Date.now();
                if(W.dragging){
                  const img=setWinThumb(W,s,false);
                  if(img?.decode)await Promise.race([img.decode().catch(()=>{}),new Promise(r=>setTimeout(r,35))]);
                  await new Promise(r=>requestAnimationFrame(r));
                }
              }
              W._dragThumbReady=true;
              if(W.dragging)api.winBounds(W.id,null);
            });
          }
        }
      }
      if(!moved)return;
      curX=Math.round(Math.min(vw-60,Math.max(-winW+60,ox+ev.clientX-sx)));
      curY=Math.round(Math.max(WIN_TOP_MIN,Math.min(maxTop,oy+ev.clientY-sy)));
      window.panvoWinElements?.setDrawerDropHighlight?.(ev.clientX,ev.clientY);
      if(!rafId)rafId=requestAnimationFrame(flushFrame);
    };
    const finish=(ev,cancelled)=>{
      if(done)return;done=true;
      if(rafId){cancelAnimationFrame(rafId);rafId=0}
      try{hud.releasePointerCapture(pid)}catch{}
      removeEventListener('pointermove',move);removeEventListener('pointerup',onUp);removeEventListener('pointercancel',onCancel);removeEventListener('keydown',onKeyDown,true);
      window.panvoWinElements?.endDragShield?.();
      window.panvoWinElements?.setDrawerDropHighlight?.();
      if(cancelled){
        W.el.style.transform='';
        W.dragging=false;W._dragThumbReady=false;W.el.classList.remove('dragging');
        layoutViews();return;
      }
      if(!moved){
        setAiPipMode(W,false,true);
        return;
      }
      if(ev&&window.panvoWinElements?.isPointInDrawer?.(ev.clientX,ev.clientY)){
        W.el.style.transform='';
        W.dragging=false;W._dragThumbReady=false;W.el.classList.remove('dragging');
        W._customDesktopBounds=null;
        api.mcpSetLocation?.(W.id,'drawer',null).catch(()=>{});
        layoutViews();return;
      }
      const dr=window.panvoAiDrawer?.getAvoidRect?.();
      const rightLim=dr?Math.max(240,Math.round(dr.left)-12):(vw-12);
      const finalX=Math.max(12,Math.min(Math.max(12,rightLim-winW),curX));
      const finalY=Math.max(WIN_TOP_MIN,Math.min(maxTop,curY));
      W.el.style.transform='';
      W.el.style.left=finalX+'px';
      W.el.style.top=finalY+'px';
      W._customDesktopBounds={x:finalX,y:finalY,width:winW,height:winH};
      W.dragging=false;W._dragThumbReady=false;W.el.classList.remove('dragging');
      api.mcpSetLocation?.(W.id,'desktop',W._customDesktopBounds).catch(()=>{});
      layoutViews();
    };
    const onUp=ev=>finish(ev,false);
    const onCancel=()=>finish(null,true);
    const onKeyDown=ev=>{
      if(ev.key==='Escape'){
        ev.preventDefault();ev.stopPropagation();
        finish(null,true);
      }
    };
    addEventListener('pointermove',move);addEventListener('pointerup',onUp);addEventListener('pointercancel',onCancel);addEventListener('keydown',onKeyDown,true);
  });
}
function resizeWindow(key){
  const W=windows.get(key);
  W.el.querySelectorAll('.rsz').forEach(h=>{
    h.addEventListener('dblclick',e=>{
      e.preventDefault();e.stopPropagation();
      if(W.fullscreen||W.aiPip||W.closing)return;
      const minSz=getWinMinSize(key,W.kind);
      const maxW=Math.max(minSz.w,innerWidth-24);
      const maxH=Math.max(minSz.h,innerHeight-WIN_TOP_MIN-DOCK_SAFE-8);
      const dw=Math.round(Math.max(minSz.w,Math.min(1160,maxW)));
      const dh=Math.round(Math.max(minSz.h,Math.min(720,maxH)));
      const dl=Math.round(Math.max(12,(innerWidth-dw)/2));
      const dt=Math.round(Math.max(WIN_TOP_MIN,(innerHeight-DOCK_SAFE-dh)/2));
      W.maxed=false;W.el.classList.remove('maxed');
      persistWinSize(W,dw,dh);
      animateRect(W,{l:dl,t:dt,w:dw,h:dh});
      focusWindow(key);
    });
    h.addEventListener('pointerdown',e=>{
      e.preventDefault();if(W.fullscreen)return;
      window._winPointerDragging=true;
      if(typeof cancelWinSwitcher==='function')cancelWinSwitcher();
      const wasMaxed=W.maxed;
      if(W.maxed){W.maxed=false;W.el.classList.remove('maxed')}
      if(W.popMode)closeWinPop(W);
      const cls=h.className.split(/\s+/);
      const hasE=cls.includes('e')||cls.includes('ne')||cls.includes('se');
      const hasW=cls.includes('w')||cls.includes('nw')||cls.includes('sw');
      const hasS=cls.includes('s')||cls.includes('se')||cls.includes('sw');
      const hasN=cls.includes('n')||cls.includes('ne')||cls.includes('nw');
      const sx=e.clientX,sy=e.clientY,ow=W.el.offsetWidth,oh=W.el.offsetHeight,ox=W.el.offsetLeft,oy=W.el.offsetTop;
      const body=W.el.querySelector('.winbody');
      if(body&&!body.querySelector('.win-resize-veil')){
        const v=document.createElement('div');v.className='win-resize-veil';body.appendChild(v);
      }
      clearTimeout(W._rvt);
      W.resizing=true;
      W.el.classList.add('resizing');
      if(W.kind==='web'&&W.id){
        if(W.thumb)setWinThumb(W,W.thumb,true);
        const reuseThumb=W.thumb&&W._thumbAt&&Date.now()-W._thumbAt<1500;
        if(reuseThumb){
          api.winBounds(W.id,null);
        }else{
          Promise.race([api.capture(W.id,true),new Promise(r=>setTimeout(()=>r(''),70))]).catch(()=>'').then(snap=>{
            if(snap){W.thumb=snap;W._thumbAt=Date.now();if(W.resizing)setWinThumb(W,snap,true);}
          }).finally(()=>{
            if(W.resizing)api.winBounds(W.id,null);
          });
        }
      }
      windows.forEach(o=>{
        if(o!==W&&o.kind==='web'&&o.id&&!o.minimized&&!o.closing&&!o.frozen)freezeWin(o,false);
      });
      let predTimer=null,lastPredW=ow,lastPredH=oh,rszRaf=0,lastEv=null,curW=ow,curH=oh,curL=ox,curT=oy;
      const autoTh=Math.min(720,Math.max(460,Number(store?.settings?.autoMobileWidth)||560));
      const st0=W.kind==='web'&&W.id?winState.find(x=>x.id===W.id):null;
      const startBodyW=calcBodyBounds(W,{l:ox,t:oy,w:ow,h:oh},false).width;
      let curAutoMode=st0?.autoMode||(startBodyW<=autoTh+20?'mobile':'desktop');
      const cleanup=()=>{
        window._winPointerDragging=false;
        window._winDragEndedAt=Date.now();
        if(rszRaf){cancelAnimationFrame(rszRaf);rszRaf=0;}
        clearTimeout(predTimer);
        removeEventListener('pointermove',move);removeEventListener('pointerup',up);removeEventListener('pointercancel',up);removeEventListener('keydown',onKeyDown,true);
      };
      const cancelResize=()=>{
        cleanup();
        W.resizing=false;
        Object.assign(W.el.style,{left:ox+'px',top:oy+'px',width:ow+'px',height:oh+'px'});
        W.maxed=wasMaxed;W.el.classList.toggle('maxed',wasMaxed);
        if(W.kind==='web'&&W.id){
          const origB=calcBodyBounds(W,{l:ox,t:oy,w:ow,h:oh},false);
          api.winPreAdapt(W.id,origB,{immediate:true,allowReload:false});
          if(window._activeExtPopupWinId!=null&&String(window._activeExtPopupWinId)===String(W.id)){
            api.syncExtPopupBounds?.(W.id,origB);
          }
        }
        if(W.kind==='web')updateTabScrollState(W);
        layoutViews();
        W._rvt=setTimeout(()=>{if(!W.resizing)W.el.classList.remove('resizing')},120);
      };
      const onKeyDown=ev=>{
        if(ev.key==='Escape'){
          ev.preventDefault();ev.stopPropagation();
          cancelResize();
        }
      };
      const applyFrame=()=>{rszRaf=0;if(!lastEv||!W.resizing)return;const ev=lastEv;
        const minSz=getWinMinSize(key,W.kind);
        if(hasE){curW=Math.round(Math.max(minSz.w,ow+ev.clientX-sx));W.el.style.width=curW+'px';}
        if(hasW){curW=Math.round(Math.max(minSz.w,ow-(ev.clientX-sx)));curL=ox+ow-curW;W.el.style.width=curW+'px';W.el.style.left=curL+'px';}
        if(hasS){const maxH=Math.max(minSz.h,innerHeight-DOCK_SAFE-oy);curH=Math.round(Math.min(maxH,Math.max(minSz.h,oh+ev.clientY-sy)));W.el.style.height=curH+'px';}
        if(hasN){
          const maxH=oy+oh-WIN_TOP_MIN;
          curH=Math.round(Math.min(maxH,Math.max(minSz.h,oh-(ev.clientY-sy))));curT=oy+oh-curH;
          W.el.style.height=curH+'px';W.el.style.top=curT+'px';
        }
        if(W.kind==='web'&&W.id&&window._activeExtPopupWinId!=null&&String(window._activeExtPopupWinId)===String(W.id)){
          api.syncExtPopupBounds?.(W.id,calcBodyBounds(W,{l:curL,t:curT,w:curW,h:curH},false));
        }
        if(W.kind==='web'&&W.id){
          const b=calcBodyBounds(W,{l:curL,t:curT,w:curW,h:curH},false);
          const nextAutoMode=(hasE||hasW)?(b.width<=autoTh?'mobile':(b.width>=autoTh+60?'desktop':curAutoMode)):curAutoMode;
          if(nextAutoMode!==curAutoMode){
            curAutoMode=nextAutoMode;
            lastPredW=curW;lastPredH=curH;
            clearTimeout(predTimer);
            api.winPreAdapt(W.id,b,{immediate:true,allowReload:true});
          }else if(Math.abs(curW-lastPredW)>=24||Math.abs(curH-lastPredH)>=32){
            clearTimeout(predTimer);
            predTimer=setTimeout(()=>{
              if(!W.resizing)return;
              lastPredW=curW;lastPredH=curH;
              const pb=calcBodyBounds(W,{l:curL,t:curT,w:curW,h:curH},false);
              api.winPreAdapt(W.id,pb,{immediate:true,allowReload:false});
            },100);
          }
        }
      };
      const move=ev=>{lastEv=ev;if(!rszRaf)rszRaf=requestAnimationFrame(applyFrame);};
      const up=()=>{
        if(rszRaf){cancelAnimationFrame(rszRaf);rszRaf=0;applyFrame();}
        cleanup();
        W.resizing=false;
        if(W.kind==='web'&&W.id){
          const finalB=calcBodyBounds(W,{l:W.el.offsetLeft,t:W.el.offsetTop,w:W.el.offsetWidth,h:W.el.offsetHeight},false);
          api.winPreAdapt(W.id,finalB,{immediate:true,allowReload:true,thumb:W.thumb||''});
          persistWinSize(W,W.el.offsetWidth,W.el.offsetHeight);
        }
        if(W.kind==='web')updateTabScrollState(W);
        layoutViews();
        W._rvt=setTimeout(()=>{if(!W.resizing)W.el.classList.remove('resizing')},120);
      };
      addEventListener('pointermove',move);addEventListener('pointerup',up);addEventListener('pointercancel',up);addEventListener('keydown',onKeyDown,true);
    });
  });
}
let _layoutViewsRaf=0;
function layoutViews(){
  if(_layoutViewsRaf)return;
  _layoutViewsRaf=requestAnimationFrame(()=>{
    _layoutViewsRaf=0;
    _layoutViewsNow();
  });
}
function positionAlertsHost(lay){
  const alertsEl=$('#panvo-alerts');
  if(!alertsEl)return;
  if(lay&&(lay.pips.length||lay.totalRightWidth>0)){
    const alertW=alertsEl.offsetWidth||332;
    const maxRight=Math.max(14,innerWidth-alertW-14);
    alertsEl.style.right=Math.min(lay.totalRightWidth+24,maxRight)+'px';
    alertsEl.style.top='44px';
  }else{
    alertsEl.style.right='';
    alertsEl.style.top='';
  }
}
function _layoutViewsNow(){
  positionAlertsHost(calcAiPipLayout());
  const overlayOpen=!!document.querySelector('.overlay.open');
  const modalOpen=!!document.querySelector('.modal.open');
  const floatRects=[
    ...['#sh-drop.show','#eng-drop.show','#green-pop.show','#ctx.open','#folder-pop.open','#desk-editbar.show','#muse-onboard-bubble.show'].map(sel=>$(sel)).filter(Boolean),
    ...document.querySelectorAll('#ctx.open .ctx-it.sub-open > .ctx-sub, #ctx.open .ctx-sub.show'),
    ...document.querySelectorAll('#panvo-alerts .panvo-alert'),
  ].map(el=>el.getBoundingClientRect()).filter(r=>r.width>0&&r.height>0);
  const drawerAvoid=window.panvoAiDrawer?.getAvoidRect?.();
  if(drawerAvoid&&drawerAvoid.width>0&&drawerAvoid.height>0&&typeof api?.syncAiDrawerOverlay!=='function')floatRects.push(drawerAvoid);
  const dockEl=$('#dock');
  const dockTop=dockEl?dockEl.getBoundingClientRect().top:innerHeight-DOCK_SAFE;
  const sorted=[...windows.entries()].filter(([,w])=>!w.minimized&&!w.closing&&!w._closingPrep&&!(w.aiManaged&&w.aiLocation==='drawer'))
    .sort((a,b)=>+a[1].el.style.zIndex-+b[1].el.style.zIndex);
  const topVisibleWin=sorted[sorted.length-1]?.[1]||null;
  const sysAppTop=Boolean(!overlayOpen&&!modalOpen&&topVisibleWin&&topVisibleWin.kind==='sys');
  if(sysAppTop!==window._lastSysAppTop){
    window._lastSysAppTop=sysAppTop;
    api.setSystemAppActive?.(sysAppTop);
  }
  const winFsActive=sorted.some(([,w])=>w.fullscreen&&!w.minimized&&!w.closing);
  if(winFsActive!==window._lastWinFsActive){
    window._lastWinFsActive=winFsActive;
    api.setWinFullscreenActive?.(winFsActive);
  }
  const winRects=new Map();
  sorted.forEach(([,w])=>{winRects.set(w,{z:+w.el.style.zIndex,rect:w.el.getBoundingClientRect()});});
  api.winOrder(sorted.filter(([,w])=>w.kind==='web'&&w.id).map(([,w])=>w.id));
  const draggingOrResizing=sorted.some(([,w])=>w.dragging||w.resizing);
  const aiGhostAnimating=(window._aiGhostAnimCount||0)>0||sorted.some(([,w])=>w._pipFlipping);
  const isFloatingAiPip=o=>!!(o&&o.kind==='web'&&o.aiManaged&&o.aiPip&&o.aiLocation!=='drawer'&&!o.animating&&!o.dragging&&!o.resizing);
  windows.forEach(W=>{
    if(W.kind!=='web'||!W.id)return;
    if(W.minimized||W.closing||W._closingPrep){api.winBounds(W.id,null);return}
    if(W.aiManaged&&W.aiLocation==='drawer'){api.winBounds(W.id,null);return}
    if(W._flipCapturing)return;
    if(W.resizing||W.animating||W._pipFlipping||W._glideActive||W._sweepFrozen||(W.dragging&&W._dragThumbReady!==false)){api.winBounds(W.id,null);return}
    if((draggingOrResizing||aiGhostAnimating)&&!W.dragging&&!W.resizing){freezeWin(W,false);return}
    if(overlayOpen||modalOpen){freezeWin(W,true);return}
    (W.tabs||[]).forEach(tab=>{if(tab.id!==W.id)api.winBounds(tab.id,null)});
    const r=W.el.querySelector('.winbody').getBoundingClientRect();
    const focusBarShown=(W.focusMode||W.fullscreen)&&(W._focusRevealing||W._focusClosing||W.el.classList.contains('focus-reveal'));
    const maxShift=W.fullscreen?44:38;
    const barReserve=focusBarShown?(W._focusBarRaf?Math.round(W._focusBarShift||0):maxShift):0;
    const bodyTop=r.top+barReserve;
    // Keep viewport height unchanged while floating titlebar slides down so 100vh/fixed-bottom webpages never reflow/jump.
    const safeH=W.fullscreen?r.height:Math.max(0,Math.min(r.height,dockTop-4-r.top));
    const wz=+W.el.style.zIndex;
    const fullyCovered=sorted.some(([,o])=>{if(o===W||isFloatingAiPip(o))return false;const info=winRects.get(o);return info&&info.z>wz&&rectContains(info.rect,r)});
    if(fullyCovered){
      if(!W.frozen&&!W.el.querySelector('img.thumb')){freezeWin(W,true);return}
      W.frozen=true;W._freezeGen=(W._freezeGen||0)+1;W.freezing=null;
      api.winBounds(W.id,null);
      return;
    }
    const coveredByWin=sorted.some(([,o])=>{if(o===W||isFloatingAiPip(o))return false;const info=winRects.get(o);return info&&info.z>wz&&rectsOverlap(info.rect,r)});
    const coveredByFloat=!coveredByWin&&floatRects.some(fr=>rectsOverlap(fr,r));
    if(coveredByWin||coveredByFloat){freezeWin(W,coveredByFloat);return}
    unfreezeWin(W,{x:r.left,y:bodyTop,width:r.width,height:safeH,fullscreen:!!W.fullscreen,...(W.aiManaged?{aiPip:!!W.aiPip}:{})});
  });
  const cand=sorted.filter(([,w])=>w.kind==='web'&&w.id&&!w.aiPip&&!w.dragging&&!w.resizing&&!w.animating&&(!w.frozen||((w.focusMode||w.fullscreen)&&(w._focusRevealing||w.el.classList.contains('focus-reveal'))))).pop();
  if(!overlayOpen&&!modalOpen&&cand){
    const Wc=cand[1];
    const r=Wc.el.querySelector('.winbody').getBoundingClientRect();
    const wr=Wc.el.getBoundingClientRect();
    api.edgeTarget({
      id:Wc.id,
      rect:{x:r.left,y:r.top,width:r.width,height:r.height},
      winRect:{x:wr.left,y:wr.top,width:wr.width,height:wr.height},
      focusMode:!!(Wc.focusMode||Wc.fullscreen),
      fullscreen:!!Wc.fullscreen,
      revealed:!!(Wc._focusRevealing||(!Wc._focusClosing&&Wc.el.classList.contains('focus-reveal'))),
    });return;
  }
  api.edgeTarget(null);
}
function rectsOverlap(a,b){return a.left<b.right&&a.right>b.left&&a.top<b.bottom&&a.bottom>b.top}
function rectContains(o,i){return o.left<=i.left+1&&o.right>=i.right-1&&o.top<=i.top+1&&o.bottom>=i.bottom-1}
function computeAiPipGrid({count,innerWidth:vw,innerHeight:vh,dockTop,dockSafe=DOCK_SAFE,rightOffset=0}){
  const cnt=Math.max(1,Math.floor(Number(count)||1));
  const topStart=38,gap=8,colGap=10,rightMargin=14+Math.max(0,Math.round(Number(rightOffset)||0)),leftSafe=12;
  const rawDockTop=(Number.isFinite(dockTop)&&dockTop>0)?dockTop:(vh-dockSafe);
  const safeBottom=Math.min(rawDockTop,vh-dockSafe)-8;
  const availH=Math.max(140,Math.floor(safeBottom-topStart));
  const minH=140;
  const maxPerCol=Math.max(1,Math.floor((availH+gap)/(minH+gap)));
  const cols=Math.max(1,Math.ceil(cnt/maxPerCol));
  const perCol=Math.ceil(cnt/cols);
  const baseW=Math.round(Math.min(280,Math.max(220,vw*0.15)));
  const maxAvailW=Math.max(160,vw-rightMargin-leftSafe);
  const maxWForCols=Math.floor((maxAvailW-(cols-1)*colGap)/cols);
  const w=Math.max(150,Math.min(baseW,maxWForCols));
  const slotH=Math.max(120,Math.floor((availH-gap*(perCol-1))/perCol));
  // Match hidden AI host 1280x800 (1.6:1) preview plus ~32px PiP HUD chrome
  const maxH=Math.min(240,Math.round(w*0.625)+32);
  const h=Math.min(slotH,Math.max(minH,maxH));
  const items=[];
  for(let idx=0;idx<cnt;idx++){
    const col=Math.floor(idx/perCol);
    const row=idx%perCol;
    const left=Math.max(leftSafe,vw-(col+1)*w-rightMargin-col*colGap);
    const top=topStart+row*(h+gap);
    items.push({left,top,width:w,height:h,col,row});
  }
  const totalRightWidth=cols*w+(cols-1)*colGap+rightMargin;
  return {w,h,cols,perCol,maxPerCol,availH,safeBottom,items,totalRightWidth};
}
function calcAiPipLayout(extraCount=0){
  const pips=[...windows.values()].filter(x=>x.kind==='web'&&x.aiManaged&&x.aiPip&&x.aiLocation!=='drawer'&&!x.minimized&&!x.closing&&!x._closingPrep);
  const dockEl=$('#dock');
  const dockRect=dockEl?dockEl.getBoundingClientRect():null;
  const dockTop=(dockRect&&dockRect.height>0&&dockRect.top>0)?dockRect.top:NaN;
  const dr=window.panvoAiDrawer?.getAvoidRect?.();
  const rightOffset=dr?Math.max(0,Math.round(innerWidth-dr.left)):0;
  const grid=computeAiPipGrid({count:Math.max(1,pips.length+(extraCount||0)),innerWidth,innerHeight,dockTop,dockSafe:DOCK_SAFE,rightOffset});
  const rects=new Map();
  pips.forEach((p,idx)=>{
    const it=grid.items[idx];
    if(it)rects.set(p,{left:it.left,top:it.top,width:it.width,height:it.height});
  });
  const totalRightWidth=pips.length?grid.totalRightWidth:rightOffset;
  return {pips,w:grid.w,h:grid.h,cols:grid.cols,perCol:grid.perCol,rects,items:grid.items,totalRightWidth,rightOffset};
}
function aiPipRect(targetW){
  const lay=calcAiPipLayout(targetW?0:1);
  const cb=targetW&&targetW._customDesktopBounds;
  if(cb&&Number.isFinite(cb.x)&&Number.isFinite(cb.y)&&Number.isFinite(cb.width)&&Number.isFinite(cb.height)){
    if(cb.width>=500||cb.height>=460){
      targetW._customDesktopBounds=null;
    }else{
      const rightLim=Math.max(240,innerWidth-(lay.rightOffset||0)-12);
      const w=lay.w;
      const h=lay.h;
      const l=Math.max(12,Math.min(rightLim-w,Math.round(cb.x)));
      const t=Math.max(38,Math.min(innerHeight-DOCK_SAFE-h,Math.round(cb.y)));
      return {left:l,top:t,width:w,height:h};
    }
  }
  if(targetW&&lay.rects.has(targetW))return lay.rects.get(targetW);
  const it=lay.items[lay.pips.length]||lay.items[0];
  return {left:it.left,top:it.top,width:it.width,height:it.height};
}
let _pipReflowRaf=0;
let _pipReflowPending=null;
function reflowAiPipWindows(opts){
  if(opts?.animate&&!opts?._fromRaf){
    _pipReflowPending={...opts,_fromRaf:true};
    if(!_pipReflowRaf){
      _pipReflowRaf=requestAnimationFrame(()=>{
        _pipReflowRaf=0;
        const next=_pipReflowPending;
        _pipReflowPending=null;
        if(next)reflowAiPipWindows(next);
      });
    }
    return;
  }
  const animate=!!opts?.animate;
  const skipWin=opts?.skipAnimateWin||null;
  const lay=calcAiPipLayout();
  const rightLim=Math.max(240,innerWidth-(lay.rightOffset||0)-12);
  const maxH=Math.max(140,innerHeight-DOCK_SAFE-44);
  const beforeRects=new Map();
  lay.pips.forEach(p=>{
    const l=p.el.offsetWidth>0?p.el.offsetLeft:(parseFloat(p.el.style.left)||0);
    const t=p.el.offsetHeight>0?p.el.offsetTop:(parseFloat(p.el.style.top)||0);
    const w=p.el.offsetWidth||parseFloat(p.el.style.width)||0;
    const h=p.el.offsetHeight||parseFloat(p.el.style.height)||0;
    beforeRects.set(p,{left:l,top:t,width:w,height:h});
  });
  const placed=[];
  const toBox=(l,t,w,h)=>({left:l,top:t,right:l+w,bottom:t+h});
  const overlapsPlaced=box=>placed.some(b=>rectsOverlap(b,box));
  const autoPips=[];
  const customPips=[];
  lay.pips.forEach(p=>{
    if(p.dragging||p._pipFlipping){
      const r=p.el.getBoundingClientRect();
      if(r.width>0&&r.height>0)placed.push(r);
      return;
    }
    const cb=p._customDesktopBounds;
    if(cb&&Number.isFinite(cb.x)&&Number.isFinite(cb.y)&&Number.isFinite(cb.width)&&Number.isFinite(cb.height)&&cb.width<500&&cb.height<460){
      customPips.push(p);
    }else{
      if(cb&&(cb.width>=500||cb.height>=460))p._customDesktopBounds=null;
      autoPips.push(p);
    }
  });
  const targets=new Map();
  const fallbackToGrid=[];
  customPips.forEach(p=>{
    const cb=p._customDesktopBounds;
    const w=lay.w;
    const h=lay.h;
    const l=Math.max(12,Math.min(rightLim-w,Math.round(cb.x)));
    const t=Math.max(38,Math.min(innerHeight-DOCK_SAFE-h,Math.round(cb.y)));
    const box=toBox(l,t,w,h);
    if(!overlapsPlaced(box)){
      targets.set(p,{left:l,top:t,width:w,height:h});
      placed.push(box);
    }else{
      fallbackToGrid.push(p);
    }
  });
  const needGrid=[...autoPips,...fallbackToGrid];
  let slotIdx=0;
  needGrid.forEach(p=>{
    let chosen=null;
    while(slotIdx<lay.items.length){
      const it=lay.items[slotIdx++];
      const box=toBox(it.left,it.top,it.width,it.height);
      if(!overlapsPlaced(box)){chosen=it;placed.push(box);break;}
    }
    if(!chosen){
      chosen=lay.rects.get(p)||lay.items[0];
      if(chosen)placed.push(toBox(chosen.left,chosen.top,chosen.width,chosen.height));
    }
    if(chosen){
      targets.set(p,{left:chosen.left,top:chosen.top,width:chosen.width,height:chosen.height});
    }
  });
  const transitions=[];
  targets.forEach((to,p)=>{
    const before=beforeRects.get(p);
    const moved=before&&before.width>0&&before.height>0&&(
      Math.abs(before.left-to.left)>=2||Math.abs(before.top-to.top)>=2||
      Math.abs(before.width-to.width)>=2||Math.abs(before.height-to.height)>=2
    );
    if(animate&&moved&&p!==skipWin&&!p.dragging&&!p._pipFlipping&&window.panvoAiAnim?.glidePipWindows){
      transitions.push({W:p,from:before,to});
    }else{
      Object.assign(p.el.style,{left:to.left+'px',top:to.top+'px',width:to.width+'px',height:to.height+'px'});
    }
  });
  positionAlertsHost(lay);
  if(transitions.length&&window.panvoAiAnim?.glidePipWindows){
    window.panvoAiAnim.glidePipWindows(transitions,null,()=>layoutViews());
  }else{
    layoutViews();
  }
}
function arrangeAiPipWindows(){
  windows.forEach(w=>{
    if(w&&w.kind==='web'&&w.aiManaged&&!w.closing){
      w._customDesktopBounds=null;
      if(w.id&&w.aiLocation!=='drawer'){
        api.mcpSetLocation?.(w.id,'desktop',null).catch(()=>{});
      }
    }
  });
  reflowAiPipWindows({animate:true});
}
window.panvoArrangeAiPips=arrangeAiPipWindows;
async function animateAiPipFlip(W,to,done,opts){
  if(!W||!W.el?.isConnected||W.closing)return;
  const gen=(W._animGen=(W._animGen||0)+1);
  W.anim?.cancel();W.anim=null;
  clearTimeout(W._rvt);
  const from={
    l:W.el.offsetLeft,t:W.el.offsetTop,
    w:Math.max(1,W.el.offsetWidth),h:Math.max(1,W.el.offsetHeight)
  };
  W.animating=true;
  W._pipFlipping=true;
  W._flipCapturing=false;
  W.el.classList.add('animating');
  const animBox={
    left:Math.min(from.l,to.l),
    top:Math.min(from.t,to.t),
    right:Math.max(from.l+from.w,to.l+to.w),
    bottom:Math.max(from.t+from.h,to.t+to.h),
  };
  const freezeP=freezeOverlappedWebViews(animBox,+W.el.style.zIndex,W);
  if(W.kind==='web'&&W.id){
    const reuseThumb=W.thumb&&W._thumbAt&&Date.now()-W._thumbAt<1500;
    if(!reuseThumb&&!W.frozen){
      const capMs=api?.platform==='win32'?60:140;
      const snap=await Promise.race([api.capture(W.id,true),new Promise(r=>setTimeout(()=>r(''),capMs))]).catch(()=>'');
      if(W._animGen!==gen||W.closing||!W.el.isConnected){W._pipFlipping=false;W.animating=false;return;}
      if(snap){W.thumb=snap;W._thumbAt=Date.now();}
    }
    if(W.thumb){
      setWinThumb(W,W.thumb,false);
    }else{
      ensureWinResizeVeil(W);
      W.el.classList.add('resizing');
    }
    if(api.hideWinNow)await Promise.all([api.hideWinNow([W.id]).catch(()=>{}),freezeP]);
    else{api.winBounds(W.id,null);await freezeP;}
    if(W._animGen!==gen||W.closing||!W.el.isConnected){W._pipFlipping=false;W.animating=false;return;}
    if(opts?.syncMcp&&opts?.mode){
      api.mcpSetMode?.(W.id,opts.mode,calcBodyBounds(W,to,false),opts.mcpOpts).catch(()=>{});
    }else{
      api.winPreAdapt(W.id,calcBodyBounds(W,to,false),{immediate:true,allowReload:false});
    }
  }else{
    await freezeP;
    if(W._animGen!==gen||W.closing||!W.el.isConnected){W._pipFlipping=false;W.animating=false;return;}
  }
  opts?.onBeforeMove?.();
  Object.assign(W.el.style,{
    left:Math.round(to.l)+'px',top:Math.round(to.t)+'px',
    width:Math.round(to.w)+'px',height:Math.round(to.h)+'px',
    transformOrigin:'center center'
  });
  const finishFlip=()=>{
    if(W._animGen!==gen)return;
    W.animating=false;W._pipFlipping=false;W.anim=null;
    W.el.classList.remove('animating');
    W.el.style.transform='';W.el.style.transformOrigin='';W.el.style.opacity='';
    if(W.kind==='web'&&W.id&&!W.aiPip)api.focusWin(W.id);
    _layoutViewsNow();
    W._rvt=setTimeout(()=>{
      if(!W.resizing&&!W.animating){
        W.el.classList.remove('resizing');
        if(!W.frozen)W.el.querySelector('img.thumb')?.remove();
      }
    },120);
    done&&done();
  };
  if(to.w>0&&to.h>0){
    const fromCx=from.l+from.w/2,fromCy=from.t+from.h/2;
    const toCx=to.l+to.w/2,toCy=to.t+to.h/2;
    const dx=Math.round(Math.max(-220,Math.min(220,(fromCx-toCx)*0.26)));
    const dy=Math.round(Math.max(-140,Math.min(140,(fromCy-toCy)*0.26)));
    const s=0.86;
    const anim=runWaapi(W.el,[
      {transform:`translate3d(${dx}px,${dy}px,0) scale(${s.toFixed(4)})`,opacity:0,offset:0},
      {opacity:1,offset:0.35},
      {transform:'translate3d(0,0,0) scale(1)',opacity:1,offset:1}
    ],{duration:380,easing:'cubic-bezier(0.16, 1, 0.3, 1)',fill:'both'},{fallbackMs:api?.platform==='win32'?560:520,onFinish:finishFlip});
    W.anim={cancel:()=>{W._pipFlipping=false;W.animating=false;anim.cancel();W.el.style.transform='';W.el.style.transformOrigin='';W.el.style.opacity='';}};
  }else{
    finishFlip();
  }
}
function updateAiHostHud(W,d){
  if(!W||!W.el)return;
  const el=W.el;
  const active=Boolean(d&&d.active&&W.aiManaged&&!W.aiPip&&W.aiLocation!=='drawer'&&!W.minimized);
  const mode=active?(d.mode==='takeover'?'takeover':'operating'):'idle';
  W.aiHostHudMode=mode;
  el.classList.toggle('ai-hud-operating',active&&mode==='operating');
  el.classList.toggle('ai-hud-takeover',active&&mode==='takeover');
  if(active&&d.accent)el.style.setProperty('--ai-hud-accent',String(d.accent));
  else el.style.removeProperty('--ai-hud-accent');
}
function updateAiPipPreview(W,dataUrl){
  if(!W||!W.el||!dataUrl)return;
  const body=W.el.querySelector('.winbody');
  if(!body)return;
  let img=body.querySelector('img.ai-pip-preview');
  if(!img){
    img=document.createElement('img');
    img.className='ai-pip-preview';
    img.alt='';
    img.draggable=false;
    body.appendChild(img);
  }
  img.src=dataUrl;
  W.thumb=dataUrl;
  W._thumbAt=Date.now();
}
function setAiPipMode(W,isPip,fromUser=true,opts=null){
  if(!W||!W.aiManaged||W.closing)return;
  const targetPip=!!isPip;
  if(W.aiPip===targetPip&&W._aiModeReady)return;
  W._aiModeReady=true;
  if(targetPip){
    updateAiHostHud(W,{active:false,mode:'idle'});
    if(!W.aiPip){
      const curW=W.el.offsetWidth||parseFloat(W.el.style.width)||0;
      const curH=W.el.offsetHeight||parseFloat(W.el.style.height)||0;
      if(curW>=640&&curH>=420){
        W._aiNormalRect={
          left:W.el.offsetLeft||parseFloat(W.el.style.left)||Math.max(24,Math.round((innerWidth-1120)/2)),
          top:W.el.offsetTop||parseFloat(W.el.style.top)||Math.max(48,Math.round((innerHeight-720)/2)),
          width:curW,
          height:curH,
        };
      }
    }
    if(fromUser!==false&&W.aiReturnLocation==='drawer'){
      const fromRect=W.el.getBoundingClientRect();
      const fromZ=+W.el.style.zIndex||zTop;
      const drawerOpen=!!document.getElementById('ai-drawer')?.classList.contains('open');
      const willAnimateShrink=!!(window.panvoAiAnim&&fromRect.width>0&&fromRect.height>0);
      W.aiPip=true;W.pinned=false;W.maxed=false;W.fullscreen=false;
      W.aiLocation='drawer';W.aiReturnLocation=null;
      W._enteringDrawer=drawerOpen&&willAnimateShrink;
      if(willAnimateShrink){
        const gen=(W._animGen=(W._animGen||0)+1);
        W.anim?.cancel();W.anim=null;
        W._pipFlipping=true;
        W.animating=true;
        (async()=>{
          if(W.kind==='web'&&W.id){
            const reuseThumb=W.thumb&&W._thumbAt&&Date.now()-W._thumbAt<1500;
            if(!reuseThumb){
              const capMs=api?.platform==='win32'?60:140;
              const snap=await Promise.race([api.capture(W.id,true),new Promise(r=>setTimeout(()=>r(''),capMs))]).catch(()=>'');
              if(W._animGen!==gen||W.closing||!W.el.isConnected){W._pipFlipping=false;W.animating=false;return;}
              if(snap){W.thumb=snap;W._thumbAt=Date.now();}
            }
          }
          const dest=window.panvoAiAnim.getDrawerAnchorRect(W.id);
          const animBox={
            left:Math.min(fromRect.left,dest.left),
            top:Math.min(fromRect.top,dest.top),
            right:Math.max(fromRect.right,dest.left+dest.width),
            bottom:Math.max(fromRect.bottom,dest.top+dest.height),
          };
          await Promise.all([
            freezeOverlappedWebViews(animBox,fromZ,W),
            W.id?(api.hideWinNow?api.hideWinNow([W.id]).catch(()=>{}):Promise.resolve(api.winBounds?.(W.id,null))):Promise.resolve(),
          ]);
          if(W._animGen!==gen||W.closing||!W.el.isConnected){W._pipFlipping=false;W.animating=false;return;}
          W.el.classList.add('ai-pip','in-drawer');
          W.el.classList.remove('pinned','focused','maxed','win-fs');
          bumpWinZ(W);
          window.panvoWinElements?.setElementContainer?.(W.id,'drawer');
          window.panvoAiDrawer?.syncFromWindows?.();
          renderDock();
          const shrinkFn=window.panvoAiAnim.animateSmoothShrink||window.panvoAiAnim.animateCollapseToDrawer;
          shrinkFn(fromRect,dest,{
            thumb:W.thumb||'',
            winId:W.id,
            title:W.title||W.aiAlias||'',
            pulseBtn:!drawerOpen,
            fadeTo:0,
            onDone:()=>{
              W._enteringDrawer=false;
              if(W._animGen===gen){W._pipFlipping=false;W.animating=false;}
              api.mcpSetMode?.(W.id,'pip').catch(()=>{});
              if(drawerOpen)window.panvoAiAnim.animateCardEnter(W.id,{delay:0});
              _layoutViewsNow();
              reflowAiPipWindows({animate:true});renderDock();
            },
          });
        })();
      }else{
        W.el.classList.add('ai-pip','in-drawer');
        W.el.classList.remove('pinned','focused','maxed','win-fs');
        bumpWinZ(W);
        api.winBounds?.(W.id,null);
        api.mcpSetMode?.(W.id,'pip').catch(()=>{});
        window.panvoWinElements?.setElementContainer?.(W.id,'drawer');
        window.panvoAiDrawer?.syncFromWindows?.();
        reflowAiPipWindows({animate:true});renderDock();
      }
      return;
    }
    const wasExpanded=!W.aiPip;
    const shrinkFromRect=(wasExpanded&&fromUser!==false&&!W.minimized&&W.el.offsetWidth>=10)?W.el.getBoundingClientRect():null;
    const shrinkFromZ=+W.el.style.zIndex||zTop;
    W.aiPip=true;W.pinned=false;W.maxed=false;W.fullscreen=false;
    const pr=aiPipRect(W);
    const to={l:pr.left,t:pr.top,w:pr.width,h:pr.height};
    if(W.minimized||W.el.offsetWidth<10){
      W.el.classList.add('ai-pip');
      W.el.classList.remove('pinned','focused','maxed','win-fs');
      bumpWinZ(W);
      Object.assign(W.el.style,{left:pr.left+'px',top:pr.top+'px',width:pr.width+'px',height:pr.height+'px'});
      if(fromUser!==false)api.mcpSetMode?.(W.id,'pip',calcBodyBounds(W,to,false)).catch(()=>{});
      reflowAiPipWindows({animate:true});renderDock();
    }else if(shrinkFromRect&&window.panvoAiAnim?.animateSmoothShrink){
      const gen=(W._animGen=(W._animGen||0)+1);
      W.anim?.cancel();W.anim=null;
      W._pipFlipping=true;
      W.animating=true;
      (async()=>{
        if(W.kind==='web'&&W.id){
          const reuseThumb=W.thumb&&W._thumbAt&&Date.now()-W._thumbAt<1500;
          if(!reuseThumb){
            const capMs=api?.platform==='win32'?60:140;
            const snap=await Promise.race([api.capture(W.id,true),new Promise(r=>setTimeout(()=>r(''),capMs))]).catch(()=>'');
            if(W._animGen!==gen||W.closing||!W.el.isConnected){W._pipFlipping=false;W.animating=false;return;}
            if(snap){W.thumb=snap;W._thumbAt=Date.now();}
          }
        }
        const animBox={
          left:Math.min(shrinkFromRect.left,pr.left),
          top:Math.min(shrinkFromRect.top,pr.top),
          right:Math.max(shrinkFromRect.right,pr.left+pr.width),
          bottom:Math.max(shrinkFromRect.bottom,pr.top+pr.height),
        };
        await Promise.all([
          freezeOverlappedWebViews(animBox,shrinkFromZ,W),
          W.id?(api.hideWinNow?api.hideWinNow([W.id]).catch(()=>{}):Promise.resolve(api.winBounds?.(W.id,null))):Promise.resolve(),
        ]);
        if(W._animGen!==gen||W.closing||!W.el.isConnected){W._pipFlipping=false;W.animating=false;return;}
        W.el.classList.add('ai-pip');
        W.el.classList.remove('pinned','focused','maxed','win-fs');
        bumpWinZ(W);
        W.el.style.opacity='0';
        Object.assign(W.el.style,{left:pr.left+'px',top:pr.top+'px',width:pr.width+'px',height:pr.height+'px'});
        api.mcpSetMode?.(W.id,'pip',calcBodyBounds(W,to,false)).catch(()=>{});
        window.panvoAiAnim.animateSmoothShrink(shrinkFromRect,pr,{
          thumb:W.thumb||'',
          winId:W.id,
          title:W.title||W.aiAlias||'',
          fadeTo:0,
          onDone:()=>{
            if(W._animGen!==gen||W.closing||!W.el.isConnected)return;
            W._pipFlipping=false;W.animating=false;
            W.el.style.opacity='';W.el.style.transform='';
            if(typeof W.el.animate==='function'){
              try{W.el.animate([{opacity:0},{opacity:1}],{duration:220,easing:'cubic-bezier(0.22, 1, 0.36, 1)'});}catch{}
            }
            _layoutViewsNow();
            reflowAiPipWindows({animate:true});renderDock();
          },
        });
        reflowAiPipWindows({animate:true,skipAnimateWin:W});renderDock();
      })();
    }else{
      W.el.classList.add('ai-pip');
      W.el.classList.remove('pinned','focused','maxed','win-fs');
      bumpWinZ(W);
      animateAiPipFlip(W,to,()=>{reflowAiPipWindows({animate:true});renderDock();},{mode:'pip',syncMcp:fromUser!==false});
      renderDock();
    }
  }else{
    window.panvoAiDrawer?.toggleDrawer?.(false);
    W.aiPip=false;W.pinned=false;
    const pipBtn=W.el.querySelector('.wt-ai-pip');
    if(pipBtn&&!W.aiWaitingUser){
      const lbl=t('win.ai.collapsePip');
      pipBtn.title=lbl;
      pipBtn.setAttribute('aria-label',lbl);
    }
    bumpWinZ(W);
    windows.forEach(w=>w.el.classList.toggle('focused',w===W));
    dismissAiAlertsForWin(W.id);
    const pipLay=calcAiPipLayout();
    const rightMargin=pipLay.pips.length&&innerWidth-pipLay.totalRightWidth-32>=640?(pipLay.totalRightWidth+14):12;
    const availW=Math.max(640,innerWidth-12-rightMargin);
    const maxH=Math.max(360,innerHeight-48-DOCK_SAFE);
    const defW=Math.min(1120,availW),defH=Math.min(720,maxH);
    const nr=W._aiNormalRect||{left:Math.max(12,Math.round(12+(availW-defW)/2)),top:Math.max(44,Math.round((innerHeight-DOCK_SAFE-defH)/2)),width:defW,height:defH};
    const nw=Math.min(availW,Math.max(640,nr.width));
    const nh=Math.min(maxH,Math.max(420,nr.height));
    const nl=Math.max(12,Math.min(innerWidth-rightMargin-nw,nr.left));
    const nt=Math.max(38,Math.min(innerHeight-DOCK_SAFE-nh,nr.top));
    const to={l:nl,t:nt,w:nw,h:nh};
    if(W.minimized||W.el.offsetWidth<10){
      W.el.classList.remove('ai-pip','pinned');
      Object.assign(W.el.style,{left:nl+'px',top:nt+'px',width:nw+'px',height:nh+'px'});
      if(fromUser!==false)api.mcpSetMode?.(W.id,'normal',calcBodyBounds(W,to,false),opts).catch(()=>{});
      if(fromUser!==false)api.focusWin?.(W.id);
      reflowAiPipWindows({animate:true});renderDock();
    }else{
      animateAiPipFlip(W,to,()=>{reflowAiPipWindows({animate:true});renderDock();},{mode:'normal',syncMcp:fromUser!==false,mcpOpts:opts,onBeforeMove:()=>{W.el.classList.remove('ai-pip','pinned');}});
      renderDock();
    }
  }
}
let prevVW=innerWidth,prevVH=innerHeight,appResizing=false;
function adaptWindowsOnViewportResize(){
  if(appResizing)return;
  const vw=innerWidth,vh=innerHeight;
  const maxAvailH=Math.max(340,vh-WIN_TOP_MIN-DOCK_SAFE);
  const sx=prevVW>0?vw/prevVW:1,sy=prevVH>0?vh/prevVH:1;
  windows.forEach(W=>{
    if(W.closing)return;
    if(W.aiManaged&&W.aiPip)return;
    if(W.maxed&&W.el.classList.contains('maxed')){
      Object.assign(W.el.style,{left:'0px',top:WIN_TOP_MIN+'px',width:vw+'px',height:maxAvailH+'px'});
      return;
    }
    const ol=parseFloat(W.el.style.left)||0,ot=parseFloat(W.el.style.top)||WIN_TOP_MIN;
    const ow=parseFloat(W.el.style.width)||W.el.offsetWidth||960;
    const oh=parseFloat(W.el.style.height)||W.el.offsetHeight||640;
    const minSz=getWinMinSize(W.el.dataset.key,W.kind);
    const nw=Math.round(Math.max(minSz.w,Math.min(vw-24,ow*sx)));
    const nh=Math.round(Math.max(minSz.h,Math.min(maxAvailH,oh*sy)));
    const nl=Math.round(Math.max(0,Math.min(vw-nw,ol*sx)));
    const nt=Math.round(Math.max(WIN_TOP_MIN,Math.min(vh-DOCK_SAFE-nh,ot*sy)));
    Object.assign(W.el.style,{left:nl+'px',top:nt+'px',width:nw+'px',height:nh+'px'});
  });
  prevVW=vw;prevVH=vh;
  reflowAiPipWindows();
  layoutViews();
}

function hostKeyOf(u){return siteKeyOf(u)}
function updateTabScrollState(W){
  const wrap=W.el.querySelector('.tab-scroll-wrap'),strip=W.el.querySelector('.tab-strip');
  if(!wrap||!strip)return;
  const tabEls=[...strip.querySelectorAll('.bg-tab')];
  const over=tabEls.length>1&&(wrap.classList.contains('tabs-overflow')||strip.scrollWidth>strip.clientWidth+2);
  wrap.classList.toggle('overflow',over);
  const canLeft=over&&strip.scrollLeft>2;
  const canRight=over&&(strip.scrollLeft+strip.clientWidth<strip.scrollWidth-2);
  wrap.classList.toggle('can-left',canLeft);
  wrap.classList.toggle('can-right',canRight);
  if(over){
    wrap.querySelector('.ts-nav.prev')?.classList.toggle('off',!canLeft);
    wrap.querySelector('.ts-nav.next')?.classList.toggle('off',!canRight);
    const tabOv=wrap.querySelector('.tab-ov-btn');
    if(tabOv){
      const sr=strip.getBoundingClientRect();
      let visibleCount=0;
      if(sr.width>0){
        for(const el of tabEls){
          const r=el.getBoundingClientRect();
          const visW=Math.max(0,Math.min(r.right,sr.right)-Math.max(r.left,sr.left));
          if(r.width>0&&visW>=r.width*0.55)visibleCount++;
        }
      }
      const hiddenCount=Math.max(1,tabEls.length-Math.max(1,visibleCount));
      tabOv.textContent='+'+hiddenCount;
      tabOv.title=t('win.tab.collapsedTitle',{count:hiddenCount});
    }
  }
}
function renderWinTabs(W,force=false){
  const tb=W.el.querySelector('.titlebar'),wrap=W.el.querySelector('.tab-scroll-wrap'),strip=W.el.querySelector('.tab-strip');
  if(!wrap||!strip)return;
  const all=W.tabs||[];
  const multi=all.length>1;
  if(tb)tb.classList.toggle('multi-tabs',multi);
  wrap.classList.toggle('empty',!multi);
  if(!multi){strip.innerHTML='';strip.dataset.tkey='';strip.dataset.ids='';wrap.classList.remove('overflow','tabs-overflow','tabs-collapsed','can-left','can-right');return}
  const tkey=all.map(t=>{
    const st=winState.find(x=>x.id===t.id);
    return `${t.id}|${t.id===W.id?1:0}|${st?.loading?1:0}|${st?.title||t.title||''}|${st?.favicon||t.favicon||''}|${st?.audible?1:0}|${st?.muted?1:0}|${t.unread?1:0}`;
  }).join(';;');
  if(!force&&strip.dataset.tkey===tkey){updateTabScrollState(W);scheduleWinToolbarOverflow(W);return}
  strip.dataset.tkey=tkey;
  const n=all.length;
  strip.classList.toggle('many',n>4);
  const maxW=n<=2?136:n===3?118:n===4?104:90;
  strip.style.setProperty('--tab-max',maxW+'px');
  const idsSig=all.map(t=>t.id).join(',');
  const buildInner=(tab,st,isAct)=>{
    const fullTitle=st?.title||tab.title||t('win.tab.newTab');
    const shortTitle=isAct?fullTitle:(fullTitle.replace(/\s*[-_|–—].*$/,'').trim()||fullTitle);
    let host='';try{host=new URL(st?.url||tab.url||'').hostname.replace(/^www\./,'')}catch{}
    const fav=st?.favicon||tab.favicon||'';
    const showAud=st?.audible||st?.muted;
    const audBtn=showAud?`<button class="tab-audio ${st?.muted?'muted':'playing'}" data-mute-tid="${tab.id}" title="${esc(t(st?.muted?'win.tab.unmute':'win.tab.muteTab'))}">${svg(st?.muted?'volume-x':'volume-2',11)}</button>`:'';
    return `<span class="bt-spin"></span>${fav?`<img class="bt-ic" src="${esc(fav)}">`:`<span class="bt-ic" style="display:flex;align-items:center;justify-content:center;opacity:.6">${svg('globe',13)}</span>`}${!isAct&&tab.unread?`<i class="bt-dot" title="${esc(t('win.tab.updated'))}"></i>`:''}<span class="bt-t">${esc(shortTitle)}</span>${audBtn}<button class="bt-x" data-close-tid="${tab.id}" title="${esc(t('win.tab.closeTab'))}">×</button>`;
  };
  if(strip.dataset.ids===idsSig){
    const nodes=strip.querySelectorAll('.bg-tab[data-tid]');
    if(nodes.length===all.length){
      all.forEach((tab,i)=>{
        const el=nodes[i],st=winState.find(x=>x.id===tab.id),isAct=tab.id===W.id;
        const fullTitle=st?.title||tab.title||t('win.tab.newTab');
        let host='';try{host=new URL(st?.url||tab.url||'').hostname.replace(/^www\./,'')}catch{}
        el.classList.toggle('active',isAct);
        el.classList.toggle('loading',!!st?.loading);
        el.title=isAct?t('win.tab.activeTitle',{title:fullTitle}):`${fullTitle}${host?' · '+host:''}`;
        const cSig=`${isAct?1:0}|${st?.title||tab.title||''}|${st?.favicon||tab.favicon||''}|${st?.audible?1:0}|${st?.muted?1:0}|${tab.unread?1:0}`;
        if(el.dataset.csig!==cSig){
          el.dataset.csig=cSig;
          el.innerHTML=buildInner(tab,st,isAct);
          el.querySelectorAll('img.bt-ic').forEach(img=>img.addEventListener('error',()=>{img.style.display='none'}));
        }
      });
      requestAnimationFrame(()=>{updateTabScrollState(W);scheduleWinToolbarOverflow(W);});
      return;
    }
  }
  strip.dataset.ids=idsSig;
  strip.innerHTML=all.map(tab=>{
    const st=winState.find(x=>x.id===tab.id),isAct=tab.id===W.id;
    const fullTitle=st?.title||tab.title||t('win.tab.newTab');
    let host='';try{host=new URL(st?.url||tab.url||'').hostname.replace(/^www\./,'')}catch{}
    const cSig=`${isAct?1:0}|${st?.title||tab.title||''}|${st?.favicon||tab.favicon||''}|${st?.audible?1:0}|${st?.muted?1:0}|${tab.unread?1:0}`;
    return `<div class="bg-tab${isAct?' active':''}${st?.loading?' loading':''}" data-tid="${tab.id}" data-csig="${esc(cSig)}" title="${esc(isAct?t('win.tab.activeTitle',{title:fullTitle}):`${fullTitle}${host?' · '+host:''}`)}">${buildInner(tab,st,isAct)}</div>`;
  }).join('');
  strip.querySelectorAll('img.bt-ic').forEach(img=>img.addEventListener('error',()=>{img.style.display='none'}));
  requestAnimationFrame(()=>{updateTabScrollState(W);scheduleWinToolbarOverflow(W);});
}
function switchWinTab(W,tabId,noFocus=false){
  if(!W||W.id===tabId)return;
  const tabs=W.tabs||[];
  const newIdx=tabs.findIndex(t=>t.id===tabId);
  const tab=tabs[newIdx];if(!tab)return;
  if(W.el.querySelector('.sitepill.open'))expandAddr(W,false);
  if(W.popMode)closeWinPop(W);
  if(W.id)api.winBounds(W.id,null);
  tab.unread=false;
  W.id=tabId;W.url=tab.url;W.title=tab.title;
  W._lastTabSwitchAt=Date.now();
  if(W.aiManaged)api.mcpSetMode?.(tabId,W.aiPip?'pip':'normal').catch(()=>{});
  const compact=W.el.querySelector('.pill-compact');
  if(compact)compact.dataset.pkey='';
  renderWinTabs(W,true);
  const actEl=W.el.querySelector(`.tab-strip .bg-tab[data-tid="${tabId}"]`);
  if(actEl)actEl.scrollIntoView({behavior:'smooth',block:'nearest',inline:'nearest'});
  syncWebWindows();
  if(typeof applyExtActionStateForWin==='function')applyExtActionStateForWin(W);
  if(!noFocus)focusWindow(W.el.dataset.key);else layoutViews();
}
function closeWinTab(W,tabId){
  if(!W)return;
  const idx=(W.tabs||[]).findIndex(t=>t.id===tabId);
  if(idx<0)return;
  const removed=W.tabs.splice(idx,1)[0];
  const st=winState.find(x=>x.id===tabId);
  const rec={url:st?.url||removed.url,title:st?.title||removed.title,siteKey:W.siteKey};
  if(rec.url&&!rec.url.startsWith('about:')){
    W.closedTabs=W.closedTabs||[];W.closedTabs.push(rec);if(W.closedTabs.length>20)W.closedTabs.shift();
    closedTabStack.push(rec);if(closedTabStack.length>30)closedTabStack.shift();
  }
  api.closeWin(tabId);
  if(!W.tabs.length){closeWindow(W.el.dataset.key);return}
  if(W.id===tabId){
    const next=W.tabs[Math.min(idx,W.tabs.length-1)];
    W.id=next.id;W.url=next.url;W.title=next.title;
    W.el.querySelector('.pill-compact').dataset.pkey='';
    if(W.aiManaged)api.mcpSetMode?.(next.id,W.aiPip?'pip':'normal').catch(()=>{});
    api.focusWin(W.id);
  }
  renderWinTabs(W,true);syncWebWindows();layoutViews();
}
async function reopenClosedTab(){
  const fw=focusedWin()?.[1];
  let rec=(fw?.kind==='web'&&!fw.aiManaged&&fw.closedTabs?.length)?fw.closedTabs.pop():null;
  if(rec){
    const gi=closedTabStack.lastIndexOf(rec);if(gi>=0)closedTabStack.splice(gi,1);
    await addTabToWindow(fw,rec.url,rec.title);
    toast(t('win.toast.reopenedTab',{title:(rec.title||rec.url).slice(0,22)}));
    return;
  }
  rec=closedTabStack.pop();
  if(!rec){toast(t('win.toast.noClosedTab'));return}
  await openWeb(rec.url,rec.title,true);
  toast(t('win.toast.reopenedTab',{title:(rec.title||rec.url).slice(0,22)}));
}
function detachTabToWindow(W,tabId){
  if(!W||(W.tabs||[]).length<=1)return;
  const idx=W.tabs.findIndex(t=>t.id===tabId);if(idx<0)return;
  const tab=W.tabs.splice(idx,1)[0];
  const st=winState.find(x=>x.id===tabId);
  const url=st?.url||tab.url,title=st?.title||tab.title;
  if(W.id===tabId){
    const next=W.tabs[Math.min(idx,W.tabs.length-1)];
    W.id=next.id;W.url=next.url;W.title=next.title;
    W.el.querySelector('.pill-compact').dataset.pkey='';
  }
  renderWinTabs(W,true);
  const newKey='web:'+Date.now()+Math.random().toString(36).slice(2,6);
  const W2=makeWindow(newKey,{title,kind:'web',url,width:W.el.offsetWidth||1160,height:W.el.offsetHeight||720});
  W2.siteKey=W.siteKey;W2.profileId=W.profileId||'';W2.detached=true;W2.id=tab.id;W2.tabs=[tab];
  wireWebWindow(newKey,W2);
  api.focusWin(W2.id);
  syncWebWindows();layoutViews();renderDock();
  toast(t('win.toast.detachedTab'));
}
function closeOtherTabs(W,keepTabId){
  if(!W)return;
  const others=(W.tabs||[]).filter(t=>t.id!==keepTabId&&t.id!==W.id);
  others.forEach(t=>closeWinTab(W,t.id));
}
async function addTabToWindow(W,url,title,noFocus=false){
  const same=(W.tabs||[]).find(t=>{const st=winState.find(x=>x.id===t.id);return (st?.url||t.url)===url});
  if(same){
    if(!noFocus)switchWinTab(W,same.id,false);
    return;
  }
  let targetPlayerKey='';
  try{
    const pu=new URL(url);
    if(/\/player(?:\.html)?(?:\/|$)/i.test(pu.pathname))targetPlayerKey=pu.origin+pu.pathname;
  }catch{}
  if(targetPlayerKey){
    const playerTab=(W.tabs||[]).find(t=>{
      const cur=(winState.find(x=>x.id===t.id)?.url)||t.url;
      try{const cu=new URL(cur);return cu.origin+cu.pathname===targetPlayerKey}catch{return false}
    });
    if(playerTab){
      if(!noFocus)switchWinTab(W,playerTab.id,false);
      const curUrl=(winState.find(x=>x.id===playerTab.id)?.url)||playerTab.url;
      if(curUrl!==url)api.navigate(playerTab.id,url);
      return;
    }
  }
  const cOpts={...(W.profileId?{profileId:W.profileId}:{}),...(W.aiManaged&&W.id?{parentAiWinId:W.id}:{}),...(noFocus?{extBackground:true}:{})};
  const newId=await api.createWin(url,W.siteKey,Object.keys(cOpts).length?cOpts:undefined);
  if(!W.el.isConnected||W.closing||!windows.has(W.el.dataset.key)){api.closeWin(newId);return}
  W.tabs.push({id:newId,url,title:title||url,favicon:''});
  if(noFocus&&W.id){
    renderWinTabs(W,true);
    syncWebWindows();layoutViews();renderDock();
    return;
  }
  if(W.id)api.winBounds(W.id,null);
  W.id=newId;W.url=url;W.title=title||url;
  W.el.querySelector('.pill-compact').dataset.pkey='';
  const pill=W.el.querySelector('.sitepill');
  if(pill){pill.classList.remove('slide-l','slide-r');void pill.offsetWidth;pill.classList.add('slide-l')}
  renderWinTabs(W,true);
  if(!noFocus)focusWindow(W.el.dataset.key);
  syncWebWindows();layoutViews();renderDock();
}
function isRootAppUrl(raw){
  try{
    const u=new URL(raw);
    return !u.search&&!u.hash&&(u.pathname==='/'||u.pathname==='');
  }catch{return false}
}
function getProfiles(){
  if(!Array.isArray(store.profiles)||!store.profiles.length){
    store.profiles=[{id:'work',name:t('win.profile.work'),color:'#007aff'},{id:'personal',name:t('win.profile.personal'),color:'#34c759'}];
  }
  return store.profiles;
}
function findProfile(id){return id?getProfiles().find(p=>p.id===id)||null:null}
async function convertAiWindowToPersonal(W,profileId,profName){
  if(!W||!W.aiManaged||!api?.mcpConvertToPersonal)return;
  const r=await api.mcpConvertToPersonal(W.id,profileId||'').catch(()=>null);
  if(!r?.ok){toast(t('win.badge.convertFailed'));return;}
  W.aiManaged=false;W.aiPip=false;W.aiOwnerClientId='';W.aiOwnerClientName='';W.aiOwnerColor='';
  W.aiAlias='';W.aiRecording=false;W.aiWaitingUser=false;W.aiLocation='desktop';W.profileId=r.profileId||'';
  if(W.el){
    updateAiHostHud(W,{active:false,mode:'idle'});
    W.el.classList.remove('is-ai','ai-pip','is-recording','is-waiting-user','in-drawer');
    const hud=W.el.querySelector('.ai-pip-hud');if(hud)hud.remove();
  }
  syncWebWindows();renderDock();layoutViews();
  window.panvoAiDrawer?.syncFromWindows?.();
  toast(t('win.badge.convertedPersonal',{name:profName||t('win.profile.defaultSession')}));
}
async function openAiBadgeMenu(e,W,anchorEl){
  if(!W||!W.aiManaged)return;
  const status=await api?.mcpStatus?.().catch(()=>null);
  const winEntry=(status?.aiWindows||[]).find(x=>Number(x.winId)===Number(W.id))||null;
  const curOwnerId=W.aiOwnerClientId||winEntry?.ownerClientId||'';
  const profs=getProfiles().filter(p=>p&&p.kind!=='ai'&&p.id!=='muse'&&p.id!=='ai_default');
  const personalItems=[
    [t('win.profile.defaultSession'),()=>convertAiWindowToPersonal(W,'',t('win.profile.defaultSession')),'globe'],
    ...profs.map(p=>[p.name,()=>convertAiWindowToPersonal(W,p.id,p.name),'users']),
  ];
  const seen=new Set();
  const aiTargets=[];
  const pushTarget=(id,name)=>{
    const cid=String(id||'').trim();
    if(!cid||seen.has(cid)||cid===curOwnerId)return;
    seen.add(cid);
    aiTargets.push({id:cid,name:name||cid});
  };
  pushTarget('default',t('win.badge.masterToken'));
  pushTarget('panvo_agent','Panvo');
  for(const c of (status?.clients||[])){
    if(c&&c.id)pushTarget(c.id,c.name||c.id);
  }
  const transferSub=aiTargets.length
    ?aiTargets.map(c=>[c.name,async()=>{
      const r=await api?.mcpTransferOwner?.(W.id,c.id).catch(()=>null);
      if(!r?.ok){toast(t('win.badge.transferFailed'));return;}
      W.aiOwnerClientId=r.ownerClientId||c.id;
      W.aiOwnerClientName=r.ownerClientName||c.name;
      if(r.ownerColor)W.aiOwnerColor=r.ownerColor;
      syncWebWindows();renderDock();
      window.panvoAiDrawer?.syncFromWindows?.();
      toast(t('win.badge.transferredAi',{name:W.aiOwnerClientName}));
    },'bot'])
    :[[t('win.badge.noOtherAi'),null,'']];
  const items=[
    [t('win.badge.convertPersonal'),personalItems,'user'],
    [t('win.badge.transferAi'),transferSub,'bot'],
  ];
  if(curOwnerId){
    items.push('-');
    items.push([t('win.badge.releaseOwner'),async()=>{
      const r=await api?.mcpReleaseOwner?.(W.id).catch(()=>null);
      if(!r?.ok){toast(t('win.badge.transferFailed'));return;}
      W.aiOwnerClientId='';W.aiOwnerClientName='';W.aiOwnerColor='';
      syncWebWindows();renderDock();
      window.panvoAiDrawer?.syncFromWindows?.();
      toast(t('win.badge.releasedOwner'));
    },'unlock']);
  }
  ctxMenu(e,items,false,anchorEl);
}
function buildProfileMenuItems(url,title){
  const profs=getProfiles();
  return [
    [t('win.profile.defaultSession'),()=>openWeb(url,title,false,null,null,false,{profileId:''}),'globe'],
    ...profs.map(p=>[p.name,()=>openWeb(url,title,false,null,null,false,{profileId:p.id}),'users']),
    '-',
    [t('win.profile.newContainerMenu'),()=>openCatModal(t('win.profile.newContainerTitle'),t('win.profile.newContainerPlaceholder'),name=>{
      const nm=String(name||'').trim();if(!nm)return;
      const list=getProfiles();
      let prof=list.find(x=>x.name===nm);
      if(!prof){
        const palette=['#af52de','#ff9500','#ff2d55','#5856d6','#00c7be'];
        prof={id:'p'+Date.now().toString(36).slice(-5),name:nm,color:palette[list.length%palette.length]};
        list.push(prof);store.profiles=list;save();
      }
      openWeb(url,title,false,null,null,false,{profileId:prof.id});
      toast(t('win.profile.toastOpened',{name:prof.name}));
    }),'plus'],
  ];
}
async function openWeb(url,title,forceNew,fromEl,fromId,exactUrl,opts){
  if($('#launchpad')?.classList.contains('open'))showOverlay(null);
  const noFocus=!!opts?.noFocus;
  const isIncog=!!opts?.incognito;
  let profId=isIncog?'':(opts?.profileId!==undefined?String(opts.profileId||''):undefined);
  if(profId===undefined&&fromId){
    const srcW=[...windows.values()].find(w=>w.kind==='web'&&(w.id===fromId||(w.tabs||[]).some(t=>t.id===fromId)));
    profId=srcW?.profileId||'';
  }
  profId=profId||'';
  const isStandalone=!!opts?.newWindow||isIncog;
  const sk=hostKeyOf(url);
  const isDeep=!!exactUrl||!isRootAppUrl(url);
  if(sk&&!isStandalone){
    const exist=[...windows.entries()].find(([,w])=>w.kind==='web'&&!w.closing&&!w.aiManaged&&(!w.detached||!!w.profileId)&&winAppKeyOf(w)===sk&&(w.profileId||'')===profId);
    if(exist){
      const[ek,ew]=exist;
      if(!noFocus){if(ew.minimized)showWindow(ek);else focusWindow(ek,{animateFocus:true});}
      if(fromId||forceNew||isDeep){
        await addTabToWindow(ew,url,title,noFocus);
      }
      return;
    }
  }
  const pref=(sk&&store?.sitePrefs?.[sk])||{};
  let targetUrl=url;
  if(!isStandalone&&!profId&&!fromId&&!forceNew&&!isDeep&&sk&&pref.rememberLastUrl===true&&pref.lastUrl&&hostKeyOf(pref.lastUrl)===sk){
    targetUrl=pref.lastUrl;
  }
  const key='web:'+Date.now()+Math.random().toString(36).slice(2,6);
  const W=makeWindow(key,{title:title||url,kind:'web',url:targetUrl,width:pref.width||1160,height:pref.height||720,fromEl,noFocus});
  W.siteKey=sk;
  W.profileId=profId;
  const cachedTc=(!isIncog&&!profId)?(document.body.classList.contains('dark')?pref.lastThemeColorDark:pref.lastThemeColorLight):'';
  if(cachedTc)applyWinPageTint(W,cachedTc);
  if(isStandalone||profId)W.detached=true;
  if(isIncog){W.incognito=true;W.el.classList.add('is-incog');W.el.querySelector('.wt-incog')?.classList.add('on');}
  const initRect={l:parseFloat(W.el.style.left)||0,t:parseFloat(W.el.style.top)||38,w:parseFloat(W.el.style.width)||pref.width||1160,h:parseFloat(W.el.style.height)||pref.height||720};
  const createOpts={initialBounds:calcBodyBounds(W,initRect,false)};
  if(isIncog)createOpts.incognito=true;
  if(profId)createOpts.profileId=profId;
  if(noFocus)createOpts.extBackground=true;
  if(opts?.lazySleep){
    createOpts.lazySleep=true;
    createOpts.title=title||targetUrl;
    W.minimized=true;
    W.el.classList.add('min');
  }
  W.id=await api.createWin(targetUrl,sk,createOpts);
  if(!W.el.isConnected||W.closing||!windows.has(key)){api.closeWin(W.id);return}
  W.tabs=Array.isArray(W.tabs)?W.tabs:[];
  W.tabs.unshift({id:W.id,url:targetUrl,title:title||targetUrl,favicon:''});
  wireWebWindow(key,W);
  layoutViews();renderDock();
  if(opts?.focusAddr)expandAddr(W,true,true);
}
function focusOrOpen(url,title,fromEl){openWeb(url,title,false,fromEl)}
function wireWebWindow(key,W){
  const el=W.el;
  const pill=el.querySelector('.sitepill'),compact=pill.querySelector('.pill-compact'),addr=pill.querySelector('.addr');
  const strip=el.querySelector('.tab-strip'),wrap=el.querySelector('.tab-scroll-wrap');
  let tabDragged=false;
  if(strip){
    strip.onclick=e=>{
      if(tabDragged){tabDragged=false;return}
      const muteBtn=e.target.closest('[data-mute-tid]');
      if(muteBtn){e.stopPropagation();api.muteTab(+muteBtn.dataset.muteTid);return}
      const closeBtn=e.target.closest('[data-close-tid]');
      if(closeBtn){e.stopPropagation();closeWinTab(W,+closeBtn.dataset.closeTid);return}
      const tabEl=e.target.closest('.bg-tab[data-tid]');
      if(tabEl){
        e.stopPropagation();
        const tid=+tabEl.dataset.tid;
        if(tid===W.id){if(W.popMode)closeWinPop(W);expandAddr(W,true,false);}
        else switchWinTab(W,tid);
      }
    };
    strip.oncontextmenu=e=>{
      const tabEl=e.target.closest('.bg-tab[data-tid]');if(!tabEl)return;
      e.preventDefault();e.stopPropagation();
      const tid=+tabEl.dataset.tid;
      const st=winState.find(x=>x.id===tid);
      const tab=(W.tabs||[]).find(t=>t.id===tid);
      const url=st?.url||tab?.url||'';
      const isAct=tid===W.id;
      ctxMenu(e,[
        isAct?[t('win.menu.reload'),()=>api.reload(tid)]:[t('win.menu.switchTab'),()=>switchWinTab(W,tid)],
        [t(st?.muted?'win.tab.unmute':'win.tab.muteTab'),()=>api.muteTab(tid)],
        [t('win.menu.copyLink'),()=>{url&&api.copyText(url);toast(t('win.toast.linkCopied'))}],
        ...(isAct?[[t('win.menu.starToDesktop'),()=>starWindow(tid)]]:[]),
        '-',
        [t('win.menu.detachWindow'),()=>detachTabToWindow(W,tid)],
        [t('win.menu.closeOtherTabs'),()=>closeOtherTabs(W,tid)],
        [t('win.menu.closeThisTab'),()=>closeWinTab(W,tid)],
      ]);
    };
    strip.addEventListener('pointerdown',e=>{
      if(e.button!==0||e.target.closest('.bt-x,.tab-audio'))return;
      const srcEl=e.target.closest('.bg-tab[data-tid]');if(!srcEl)return;
      const srcTid=+srcEl.dataset.tid,sx=e.clientX;
      let dragging=false,dropTarget=null,dropAfter=false;
      const clearDrop=()=>{strip.querySelectorAll('.bg-tab').forEach(x=>x.classList.remove('drop-l','drop-r','dragging'))};
      const move=ev=>{
        if(!dragging&&Math.abs(ev.clientX-sx)>6){dragging=true;tabDragged=true;srcEl.classList.add('dragging')}
        if(!dragging)return;
        clearDrop();srcEl.classList.add('dragging');
        const over=document.elementFromPoint(ev.clientX,ev.clientY)?.closest?.('.bg-tab[data-tid]');
        if(over&&+over.dataset.tid!==srcTid){
          const r=over.getBoundingClientRect();
          dropTarget=+over.dataset.tid;dropAfter=ev.clientX>r.left+r.width/2;
          over.classList.add(dropAfter?'drop-r':'drop-l');
        }else dropTarget=null;
      };
      const up=()=>{
        removeEventListener('pointermove',move);removeEventListener('pointerup',up);removeEventListener('pointercancel',up);
        clearDrop();
        if(dragging&&dropTarget!==null){
          const fi=W.tabs.findIndex(t=>t.id===srcTid);
          if(fi>=0){
            const[item]=W.tabs.splice(fi,1);
            let ti=W.tabs.findIndex(t=>t.id===dropTarget);
            if(ti>=0)W.tabs.splice(dropAfter?ti+1:ti,0,item);
            else W.tabs.push(item);
            renderWinTabs(W,true);
          }
        }
        if(dragging)setTimeout(()=>tabDragged=false,50);
      };
      addEventListener('pointermove',move);addEventListener('pointerup',up);addEventListener('pointercancel',up);
    });
    strip.addEventListener('scroll',()=>updateTabScrollState(W),{passive:true});
  }
  if(wrap&&strip){
    wrap.addEventListener('wheel',e=>{
      if(strip.scrollWidth<=strip.clientWidth+2)return;
      const useX=Math.abs(e.deltaX)>Math.abs(e.deltaY);
      const rawDelta=useX?e.deltaX:e.deltaY;
      if(!rawDelta)return;
      e.preventDefault();
      e.stopPropagation();
      const unit=e.deltaMode===1?24:(e.deltaMode===2?strip.clientWidth:1);
      const factor=useX?1.15:1.5;
      strip.scrollLeft+=rawDelta*unit*factor;
      updateTabScrollState(W);
    },{passive:false});
    wrap.querySelector('.ts-nav.prev').onclick=e=>{e.stopPropagation();strip.scrollBy({left:-180,behavior:'smooth'})};
    wrap.querySelector('.ts-nav.next').onclick=e=>{e.stopPropagation();strip.scrollBy({left:180,behavior:'smooth'})};
    const tabOv=wrap.querySelector('.tab-ov-btn');
    if(tabOv)tabOv.onclick=e=>{e.stopPropagation();api.closeExtPopup?.();openWinPop(W,'tabs');};
  }
  compact.addEventListener('pointerdown',e=>{if(e.target.closest('[data-close-tid],[data-mute-tid],[data-ai-badge]'))e.stopPropagation()});
  compact.onclick=e=>{
    const aiBadgeEl=e.target.closest('[data-ai-badge]');
    if(aiBadgeEl){e.stopPropagation();openAiBadgeMenu(e,W,aiBadgeEl);return}
    const muteBtn=e.target.closest('[data-mute-tid]');
    if(muteBtn){e.stopPropagation();api.muteTab(+muteBtn.dataset.muteTid);return}
    const closeBtn=e.target.closest('[data-close-tid]');
    if(closeBtn){e.stopPropagation();closeWinTab(W,+closeBtn.dataset.closeTid);return}
    e.stopPropagation();if(W.popMode)closeWinPop(W);expandAddr(W,true,false);
  };
  pill.oncontextmenu=e=>{e.preventDefault();const st=winState.find(x=>x.id===W.id);
    const items=[[t('win.menu.reload'),()=>api.reload(W.id)],[t('win.menu.copyLink'),()=>{st&&api.copyText(st.url);toast(t('win.toast.linkCopied'))}],
      [t('win.menu.starToDesktop'),()=>starWindow(W.id)],'-'];
    if((W.tabs||[]).length>1){
      items.push([t('win.menu.detachWindow'),()=>detachTabToWindow(W,W.id)]);
      items.push([t('win.menu.closeCurrentTab'),()=>closeWinTab(W,W.id)]);
    }
    items.push([t('win.menu.closeWindow'),()=>closeWindow(key)]);
    ctxMenu(e,items)};
  pill.querySelector('.dyn-back').onclick=e=>{e.stopPropagation();expandAddr(W,false)};
  const go=()=>{api.navigate(W.id,addr.value);expandAddr(W,false)};
  addr.addEventListener('keydown',e=>{
    if(e.key==='Enter')go();
    if(e.key==='Escape')expandAddr(W,false)});
  pill.querySelector('.b-go').onclick=e=>{e.stopPropagation();go()};
  pill.querySelector('.b-copy').onclick=e=>{e.stopPropagation();api.copyText(addr.value);toast(t('win.toast.linkCopied'))};
  el.querySelector('.wt-back').onclick=e=>{e.stopPropagation();api.back(W.id)};
  el.querySelector('.wt-fwd').onclick=e=>{e.stopPropagation();api.fwd(W.id)};
  el.querySelector('.wt-reload').onclick=e=>{e.stopPropagation();const st=winState.find(x=>x.id===W.id);st?.loading?api.stop(W.id):api.reload(W.id)};
  el.querySelector('.wt-star').onclick=e=>{e.stopPropagation();starWindow(W.id)};
  el.querySelector('.wt-incog').onclick=e=>{e.stopPropagation();openWinPop(W,'prefs')};
  el.querySelector('.wt-focus').onclick=e=>{e.stopPropagation();toggleFocusMode(W)};
  el.querySelector('.wt-pin').onclick=e=>{e.stopPropagation();togglePinWindow(key)};
  el.querySelector('.wt-zoom').onclick=e=>{e.stopPropagation();openWinPop(W,'zoom')};
  el.querySelector('.wt-cws-install').onclick=e=>{e.stopPropagation();handleCwsToolbarInstall(W)};
  el.querySelector('.wt-ext').onclick=e=>{e.stopPropagation();api.closeExtPopup?.();openWinPop(W,'ext')};
  el.querySelector('.wt-prefs').onclick=e=>{e.stopPropagation();openWinPop(W,'prefs')};
  el.querySelector('.wt-overflow').onclick=e=>{e.stopPropagation();api.closeExtPopup?.();openWinPop(W,'overflow')};
  renderPinnedExtBarForWin(W);
  attachWinToolbarObserver(W);
  const tb=el.querySelector('.titlebar');
  if(tb){
    tb.addEventListener('mouseenter',()=>{clearTimeout(W._ftLeave);W._ftLeave=null;});
    tb.addEventListener('mouseleave',()=>{
      clearTimeout(W._ftLeave);
      W._ftLeave=setTimeout(()=>{
        W._ftLeave=null;
        if((W.focusMode||W.fullscreen)&&!W.popMode&&!pill.classList.contains('open')&&!$('#green-pop')?.classList.contains('show')){
          animateFocusBar(W,false);
        }
      },140);
    });
  }
}
function isDarkHex(hex){
  const m=String(hex||'').match(/^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i);
  if(!m)return false;
  const r=parseInt(m[1],16),g=parseInt(m[2],16),b=parseInt(m[3],16);
  return (0.299*r+0.587*g+0.114*b)<138;
}
function applyWinPageTint(W,hex){
  if(!W||!W.el)return;
  const tc=(!W.aiPip&&hex&&/^#[0-9a-f]{6}$/i.test(hex))?hex.toLowerCase():'';
  if(W._lastThemeColor===tc)return;
  W._lastThemeColor=tc;
  if(tc){
    W.el.style.setProperty('--win-bg',tc);
    W.el.classList.add('has-page-tint');
    const darkTint=isDarkHex(tc);
    W.el.classList.toggle('win-tint-dark',darkTint);
    W.el.classList.toggle('win-tint-light',!darkTint);
  }else{
    W.el.style.removeProperty('--win-bg');
    W.el.classList.remove('has-page-tint','win-tint-dark','win-tint-light');
  }
}
function syncWebWindows(){
  windows.forEach(W=>{
    if(W.kind!=='web'||!W.id)return;
    const st=winState.find(s=>s.id===W.id);if(!st)return;
    const urlChanged=W.url!==st.url;
    const prevSk=W.siteKey||'';
    W.url=st.url;W.title=st.title;
    if((!W.dockUrl||W.dockUrl.startsWith('about:'))&&st.url&&!st.url.startsWith('about:')){
      W.dockUrl=st.url;
      if(!W.siteKey)W.siteKey=siteKeyOf(st.url);
    }
    if(st.siteKey&&!W.siteKey)W.siteKey=st.siteKey;
    if((W.siteKey||'')!==prevSk)renderPinnedExtBarForWin(W);
    const el=W.el,addr=el.querySelector('.addr'),pill=el.querySelector('.sitepill'),compact=pill.querySelector('.pill-compact');
    if(st.sleeping&&W.thumb&&!el.querySelector('img.thumb')){
      W._sleepThumb=true;
      setWinThumb(W,W.thumb,false);
    }else if(W._sleepThumb&&!st.sleeping&&!st.loading){
      W._sleepThumb=false;
      clearTimeout(W._clearThumbT);
      W._clearThumbT=setTimeout(()=>{
        if(!W._sleepThumb&&!W.frozen&&!W.dragging&&!W.resizing&&!W.animating){
          W.el.querySelector('img.thumb')?.remove();
        }
      },140);
    }
    applyWinPageTint(W,st.themeColor);
    if(document.activeElement!==addr)addr.value=st.url.startsWith('about:')?'':st.url;
    let host='';try{host=new URL(st.url).hostname.replace(/^www\./,'')}catch{}
    const name=st.url.startsWith('about:')?t('win.newWindow'):(st.title&&st.title!==st.url?st.title:host||st.title);
    pill.classList.toggle('loading',!!st.loading);
    const bm=(st.pref?.browseMode&&st.pref.browseMode!=='incognito')?st.pref.browseMode:'desktop';
    const am=st.autoMode||'desktop';
    const incog=!!st.pref?.incognito;
    W.incognito=incog;
    const aiManaged=!!(W.aiManaged||st.aiManaged);
    const profId=W.profileId||st.profileId||'';
    const prof=profId?findProfile(profId):null;
    const isAiExtState=aiManaged||profId==='muse'||profId==='ai_default'||prof?.kind==='ai';
    if(W._lastAiExtState!==isAiExtState||W._lastIncogExtState!==incog){W._lastAiExtState=isAiExtState;W._lastIncogExtState=incog;renderPinnedExtBarForWin(W);}
    el.classList.toggle('is-incog',incog);
    el.querySelector('.wt-incog')?.classList.toggle('on',incog);
    el.classList.toggle('is-ai',aiManaged);
    el.classList.toggle('is-recording',!!W.aiRecording);
    el.classList.toggle('is-waiting-user',!!(W.aiWaitingUser&&!W.aiPip&&W.aiLocation!=='drawer'&&!W.minimized));
    const hasMulti=(W.tabs||[]).length>1;
    const aiOwner=W.aiOwnerClientName||'';
    const aiAlias=W.aiAlias||'';
    const pillKey=(host||'')+'|'+name+'|'+(st.favicon||'')+'|'+(st.audible?1:0)+'|'+(st.muted?1:0)+'|'+bm+'|'+am+'|'+(incog?1:0)+'|'+(aiManaged?1:0)+'|'+aiOwner+'|'+aiAlias+'|'+(W.aiRecording?1:0)+'|'+(profId||'')+'|'+(prof?.name||'')+'|'+(hasMulti?1:0);
    if(compact.dataset.pkey!==pillKey&&!compact.querySelector('.pill-x:active,.tab-audio:active')){
      compact.dataset.pkey=pillKey;
      const isBlank=st.url.startsWith('about:');
      const useLiveFav=!isBlank&&!!st.favicon;
      const icHTML=isBlank?`<span class="globe">${svg('globe',16)}</span>`
        :(useLiveFav?`<img class="raw-fav" src="${esc(st.favicon)}">`
          :(host?tileHTML(name,st.url,null,'pill-ic'):`<span class="globe">${svg('globe',16)}</span>`));
      const profColor=prof?.color||'#007aff';
      const profBadge=prof?`<span class="mode-badge mb-prof" style="background:${esc(profColor)}18;color:${esc(profColor)}" title="${esc(t('win.badge.profileTitle',{name:prof.name}))}">${svg('user',11)}</span>`:'';
      const aiLabel=(aiOwner||t('win.badge.aiDefault'))+(aiAlias?' · '+aiAlias:'');
      const aiBadge=aiManaged?`<span class="mode-badge mb-ai" data-ai-badge="1" role="button" tabindex="0" title="${esc(t('win.badge.aiTitleClick',{label:aiLabel}))}"><svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><rect x="4" y="4" width="16" height="16" rx="3"/><path d="M9 9h.01M15 9h.01M9 15h6"/></svg><span class="mb-txt">${esc(aiLabel)}</span></span>`:'';
      const recBadge=W.aiRecording?`<span class="mode-badge mb-rec" title="${esc(t('win.badge.recTitle'))}"><span class="mb-txt">${esc(t('win.badge.rec'))}</span></span>`:'';
      const modeBadges=(incog?`<span class="mode-badge mb-incog" title="${esc(t('win.badge.incogTitle'))}">${svg('shield',11)}<span class="mb-txt">${esc(t('win.badge.incog'))}</span></span>`:'')
        +aiBadge+recBadge+profBadge
        +(bm==='auto'?`<span class="mode-badge mb-auto" title="${esc(t('win.badge.autoTitle'))}">${svg(am==='mobile'?'smartphone':'monitor',11)}<span class="mb-txt">${esc(t(am==='mobile'?'win.badge.autoMobile':'win.badge.auto'))}</span></span>`:'')
        +(bm==='mobile'?`<span class="mode-badge mb-mobile" title="${esc(t('win.badge.mobileTitle'))}">${svg('smartphone',11)}<span class="mb-txt">${esc(t('win.badge.mobile'))}</span></span>`:'')
        +(bm==='reader'?`<span class="mode-badge mb-reader" title="${esc(t('win.badge.readerTitle'))}">${svg('book-open',11)}<span class="mb-txt">${esc(t('win.badge.reader'))}</span></span>`:'');
      const audHTML=(st.audible||st.muted)?`<button class="tab-audio ${st.muted?'muted':'playing'}" data-mute-tid="${W.id}" title="${esc(t(st.muted?'win.tab.unmute':'win.tab.muteCurrent'))}">${svg(st.muted?'volume-x':'volume-2',11)}</button>`:'';
      const closeHTML=hasMulti?`<button class="pill-x" data-close-tid="${W.id}" title="${esc(t('win.tab.closeCurrentTitle',{key:api?.platform==='win32'?'Ctrl+W':'⌘W'}))}">×</button>`:'';
      compact.innerHTML=`<div class="spin"></div>${icHTML}<span class="pill-name">${esc(name)}</span>${modeBadges}${audHTML}${closeHTML}`;
      compact.querySelectorAll('img.raw-fav').forEach(img=>img.addEventListener('error',()=>{
        if(host){
          const wrap=document.createElement('div');
          wrap.innerHTML=tileHTML(name,st.url,null,'pill-ic');
          const tile=wrap.firstElementChild;
          if(tile){img.replaceWith(tile);hydrateIcons(compact);return}
        }
        img.style.display='none';
      }));
      if(!isBlank&&!useLiveFav&&host)hydrateIcons(compact);
    }
    if(!aiManaged&&st.siteKey&&st.pref){store.sitePrefs=store.sitePrefs||{};store.sitePrefs[st.siteKey]=st.pref}
    (W.tabs||[]).forEach(tab=>{
      const tst=winState.find(x=>x.id===tab.id);if(!tst)return;
      if(tab.id!==W.id&&tab.title&&tst.title&&tab.title!==tst.title&&!tst.loading&&!tst.sleeping)tab.unread=true;
      tab.url=tst.url;tab.title=tst.title;tab.favicon=tst.favicon;
    });
    renderWinTabs(W);
    if(urlChanged&&pill.classList.contains('open'))refreshPillIp(W);
    el.querySelector('.wt-back')?.classList.toggle('off',!st.canBack);
    el.querySelector('.wt-fwd')?.classList.toggle('off',!st.canFwd);
    el.querySelector('.wt-reload')?.classList.toggle('spin-on',!!st.loading);
    el.querySelector('.wt-star')?.classList.toggle('starred',!!findDuplicateBookmark(st.url));
    const zbtn=el.querySelector('.wt-zoom'),zv=zbtn?.querySelector('.zval');
    const zPct=Math.round((st.effectiveZoom||st.zoom||1)*100);
    if(zv)zv.textContent=zPct+'%';
    if(zbtn)zbtn.classList.toggle('zoom-changed',zPct!==100);
    syncCwsInstallBtn(W,st.url);
    scheduleWinToolbarOverflow(W);
    el.querySelector('.progress i').style.width=st.loading?'74%':'0';
  });
  renderDock();
}
function scheduleWinToolbarOverflow(W){
  if(!W||W.kind!=='web'||!W.el?.isConnected)return;
  if(W._tbOverflowRaf)return;
  W._tbOverflowRaf=requestAnimationFrame(()=>{
    W._tbOverflowRaf=0;
    syncWinToolbarOverflow(W);
  });
}
function attachWinToolbarObserver(W){
  if(!W||W.kind!=='web'||typeof ResizeObserver!=='function')return;
  const tb=W.el?.querySelector('.titlebar');
  if(!tb)return;
  try{W._tbResizeObserver?.disconnect();}catch{}
  const ro=new ResizeObserver(()=>{
    if(!W.el?.isConnected){ro.disconnect();return;}
    scheduleWinToolbarOverflow(W);
  });
  ro.observe(tb);
  W._tbResizeObserver=ro;
  scheduleWinToolbarOverflow(W);
}
function syncWinToolbarOverflow(W){
  if(!W||W.kind!=='web'||!W.el?.isConnected)return;
  const tb=W.el.querySelector('.titlebar');
  const utilPill=tb?.querySelector('.wt-util-pill');
  const navPill=tb?.querySelector('.wt-nav-pill');
  const ovBtn=utilPill?.querySelector('.wt-overflow');
  if(!tb||!utilPill||!navPill||!ovBtn)return;
  const tbW=tb.clientWidth;
  if(tbW<=0)return;
  // Reset previous overflow state before measuring natural layout
  utilPill.querySelectorAll('.wt-ov-hidden').forEach(el=>el.classList.remove('wt-ov-hidden'));
  ovBtn.classList.remove('show');
  const isMulti=tb.classList.contains('multi-tabs');
  const tbStyle=getComputedStyle(tb);
  const tbPad=(parseFloat(tbStyle.paddingLeft)||0)+(parseFloat(tbStyle.paddingRight)||0);
  const tbGap=parseFloat(tbStyle.columnGap||tbStyle.gap)||8;
  const lightsW=tb.querySelector('.lights')?.offsetWidth||54;
  const navW=navPill.offsetWidth||54;
  const aiPipEl=tb.querySelector('.wt-ai-pip');
  const aiPipW=(aiPipEl&&!aiPipEl.closest('.wt-util-pill')&&getComputedStyle(aiPipEl).display!=='none')?(aiPipEl.offsetWidth+6):0;
  const usableTbW=Math.max(120,tbW-tbPad);
  let maxRightW;
  let multiWrap=null,multiStrip=null,multiAllTabsW=0,multiTabCount=0;
  if(isMulti){
    multiWrap=tb.querySelector('.tab-scroll-wrap');
    multiStrip=tb.querySelector('.tab-strip');
    multiTabCount=(W.tabs||[]).length;
    multiWrap?.classList.remove('tabs-collapsed');
    const tabEls=multiStrip?[...multiStrip.querySelectorAll('.bg-tab')]:[];
    multiAllTabsW=tabEls.reduce((acc,el)=>acc+Math.ceil(el.offsetWidth||el.getBoundingClientRect().width)+5,8);
    const utilNaturalW=utilPill.offsetWidth;
    const rightNaturalW=utilNaturalW+navW+aiPipW+6;
    const contentW=Math.max(120,usableTbW-lightsW-28);
    if(multiAllTabsW+rightNaturalW<=contentW){
      maxRightW=rightNaturalW;
    }else{
      const minTabZoneW=Math.min(multiAllTabsW,Math.max(160,Math.min(280,Math.floor(contentW*0.56))));
      maxRightW=Math.max(navW+aiPipW+36,contentW-minTabZoneW);
    }
  }else{
    const pillEl=tb.querySelector('.sitepill');
    const rawPillW=pillEl&&!pillEl.classList.contains('open')?Math.ceil(pillEl.getBoundingClientRect().width||pillEl.offsetWidth||136):140;
    const pillW=Math.max(96,rawPillW);
    maxRightW=tbW<=720
      ?Math.max(navW+aiPipW+36,usableTbW-lightsW-pillW-tbGap*2-4)
      :Math.max(navW+aiPipW+36,Math.floor((usableTbW-Math.min(pillW,280)-tbGap*2)/2));
  }
  const maxUtilW=Math.max(32,maxRightW-navW-aiPipW-6);
  // Build ordered collapse candidates (first to collapse -> last to collapse)
  const extPins=[...utilPill.querySelectorAll('.wt-ext-pin')].reverse();
  const fixedOrder=[
    ...extPins.map(el=>({type:'ext-pin',el})),
    {type:'cws',el:utilPill.querySelector('.wt-cws-install')},
    {type:'zoom',el:utilPill.querySelector('.wt-zoom')},
    {type:'incog',el:utilPill.querySelector('.wt-incog')},
    {type:'focus',el:utilPill.querySelector('.wt-focus')},
    {type:'pin',el:utilPill.querySelector('.wt-pin')},
    {type:'ext',el:utilPill.querySelector('.wt-ext')},
    {type:'star',el:utilPill.querySelector('.wt-star')},
    {type:'reload',el:utilPill.querySelector('.wt-reload')},
    {type:'prefs',el:utilPill.querySelector('.wt-prefs')},
  ].filter(it=>it.el&&getComputedStyle(it.el).display!=='none');
  const collapsed=[];
  let curW=utilPill.offsetWidth;
  const overflowsTb=()=>tb.scrollWidth>tb.clientWidth+1;
  if((curW>maxUtilW||overflowsTb())&&fixedOrder.length){
    ovBtn.classList.add('show');
    curW=utilPill.offsetWidth;
    for(const item of fixedOrder){
      if(curW<=maxUtilW&&!overflowsTb())break;
      item.el.classList.add('wt-ov-hidden');
      collapsed.push(item);
      curW=utilPill.offsetWidth;
    }
  }
  W._overflowItems=collapsed.map(it=>{
    if(it.type==='ext-pin'){
      return {
        type:'ext-pin',
        extId:it.el.dataset.extId||'',
        extUrl:it.el.dataset.extUrl||'',
        name:it.el.dataset.extName||it.el.title||'',
        icon:it.el.querySelector('img')?.src||it.el.dataset.baseIcon||'',
        badge:it.el.querySelector('.ext-badge.show')?.textContent||'',
      };
    }
    return {type:it.type};
  });
  ovBtn.classList.toggle('show',W._overflowItems.length>0);
  if(isMulti&&multiWrap&&multiStrip){
    const tbLeft=tb.querySelector('.tb-left');
    const availTabAreaW=tbLeft
      ?Math.max(80,tbLeft.clientWidth-lightsW-10)
      :Math.max(80,usableTbW-lightsW-(utilPill.offsetWidth+navW+aiPipW+6)-28);
    const needsOverflow=multiTabCount>1&&multiAllTabsW>availTabAreaW;
    multiWrap.classList.toggle('tabs-overflow',needsOverflow);
    multiWrap.classList.toggle('overflow',needsOverflow);
    if(!needsOverflow&&multiStrip.scrollLeft>0)multiStrip.scrollLeft=0;
    updateTabScrollState(W);
  }
}
const cachedExtBySite=new Map();
const CWS_INSTALL_ICON='<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3v12m0 0l-4-4m4 4l4-4"/><path d="M4 17v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2"/></svg>';
const CWS_INSTALLED_ICON='<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg>';
function extractCwsExtIdFromUrl(rawUrl){
  const raw=String(rawUrl||'').trim();
  if(!raw)return '';
  try{
    const u=new URL(raw);
    const h=u.hostname.toLowerCase();
    const p=u.pathname;
    const isCwsDetail=(h==='chromewebstore.google.com'&&p.startsWith('/detail/'))||(h==='chrome.google.com'&&p.startsWith('/webstore/detail/'));
    if(!isCwsDetail)return '';
    const segs=p.split('/').filter(Boolean);
    for(let i=segs.length-1;i>=0;i--){
      const s=segs[i].toLowerCase();
      if(/^[a-p]{32}$/.test(s))return s;
    }
  }catch{}
  return '';
}
function isCwsExtInstalledInList(cwsId,list){
  if(!cwsId||!Array.isArray(list))return false;
  const id=cwsId.toLowerCase();
  const suffix='cws-'+id;
  return list.some(x=>{
    if(x?.id&&String(x.id).toLowerCase()===id)return true;
    if(x?.path){
      const p=String(x.path).toLowerCase().replace(/\\/g,'/');
      if(p.endsWith('/'+suffix)||p.includes('/'+suffix+'/'))return true;
    }
    return false;
  });
}
function renderCwsBtnState(btn,state){
  if(!btn)return;
  btn.classList.add('show');
  btn.classList.toggle('installing',state==='installing');
  btn.classList.toggle('installed',state==='installed');
  btn.disabled=state==='installing';
  if(state==='installing'){
    btn.title=t('win.tb.cwsInstallTitle');
    btn.innerHTML=`${CWS_INSTALL_ICON}<span>${esc(t('win.cws.installing'))}</span>`;
  }else if(state==='installed'){
    btn.title=t('win.cws.installedTitle');
    btn.innerHTML=`${CWS_INSTALLED_ICON}<span>${esc(t('win.cws.installed'))}</span>`;
  }else{
    btn.title=t('win.tb.cwsInstallTitle');
    btn.innerHTML=`${CWS_INSTALL_ICON}<span>${esc(t('win.tb.cwsInstall'))}</span>`;
  }
  if(typeof translateDOM==='function')translateDOM(btn);
}
function syncCwsInstallBtn(W,rawUrl){
  const btn=W?.el?.querySelector('.wt-cws-install');
  if(!btn)return;
  const cwsId=extractCwsExtIdFromUrl(rawUrl);
  if(!cwsId){
    if(btn.dataset.cwsId){
      delete btn.dataset.cwsId;
      btn.classList.remove('show','installing','installed');
      btn.disabled=false;
    }
    return;
  }
  if(btn.classList.contains('installing')&&btn.dataset.cwsId===cwsId)return;
  const prevId=btn.dataset.cwsId||'';
  btn.dataset.cwsId=cwsId;
  const sk=W.siteKey||hostKeyOf(rawUrl)||'';
  const cached=cachedExtBySite.get(sk)||cachedExtBySite.get('')||null;
  if(cached){
    renderCwsBtnState(btn,isCwsExtInstalledInList(cwsId,cached)?'installed':'ready');
    return;
  }
  if(prevId!==cwsId)renderCwsBtnState(btn,'ready');
  if(!W._cwsCheckPending){
    W._cwsCheckPending=true;
    api.listExtensions(sk).then(arr=>{
      W._cwsCheckPending=false;
      const list=Array.isArray(arr)?arr:[];
      cachedExtBySite.set(sk,list);
      if(!W.el?.isConnected||btn.dataset.cwsId!==cwsId||btn.classList.contains('installing'))return;
      renderCwsBtnState(btn,isCwsExtInstalledInList(cwsId,list)?'installed':'ready');
    }).catch(()=>{W._cwsCheckPending=false;});
  }
}
async function handleCwsToolbarInstall(W){
  const btn=W?.el?.querySelector('.wt-cws-install');
  if(!btn)return;
  const cwsId=btn.dataset.cwsId||extractCwsExtIdFromUrl(W?.url);
  if(!cwsId)return;
  if(btn.classList.contains('installed')){
    openWinPop(W,'ext');
    return;
  }
  if(btn.classList.contains('installing'))return;
  renderCwsBtnState(btn,'installing');
  const r=await api.installCwsExt?.(cwsId).catch(()=>null);
  if(!W.el?.isConnected||btn.dataset.cwsId!==cwsId)return;
  if(r?.ok){
    renderCwsBtnState(btn,'installed');
    toast(t('win.cws.toastInstalled',{name:r.name,ver:r.version?' v'+r.version:''}));
    if(typeof syncAllExtUiState==='function')syncAllExtUiState();
    else refreshAllPinnedExtBars();
  }else{
    renderCwsBtnState(btn,'ready');
    toast(t('win.cws.toastInstallFailed',{error:r?.error||t('win.cws.defaultError')}));
  }
}

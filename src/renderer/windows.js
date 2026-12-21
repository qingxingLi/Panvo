// Window manager & multi-tab web windows
const DOCK_SAFE=88;
function makeWindow(key,{title,kind='web',url='',width=1160,height=720,fromEl=null,noFocus=false,onOpenDone=null}){
  const el=document.createElement('div');el.className='win';el.dataset.key=key;
  cascade=(cascade+1)%6;
  const TOP_BAR=32;
  const maxW=Math.max(480,innerWidth-24);
  const maxH=Math.max(360,innerHeight-TOP_BAR-DOCK_SAFE-12);
  const w=Math.round(Math.min(width,maxW)),h=Math.round(Math.min(height,maxH));
  const rawLeft=Math.round((innerWidth-w)/2+cascade*24-48);
  const left=Math.round(Math.max(12,Math.min(innerWidth-w-12,rawLeft)));
  const rawTop=Math.round((innerHeight-DOCK_SAFE-h)/2+cascade*18-32);
  const top=Math.round(Math.max(TOP_BAR+6,Math.min(innerHeight-DOCK_SAFE-h,rawTop)));
  const initZ=noFocus?Math.max(25,zTop-1):++zTop;
  Object.assign(el.style,{width:w+'px',height:h+'px',left:left+'px',top:top+'px',zIndex:initZ});
  el.innerHTML=`
   ${kind==='web'?'<div class="focus-trigger"></div>':''}
   <div class="titlebar">
     <div class="tb-left">
       <div class="lights">
         <div class="light r" title="关闭"><svg viewBox="0 0 12 12"><path d="M3.4 3.4L8.6 8.6M8.6 3.4L3.4 8.6" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg></div>
         <div class="light y" title="最小化"><svg viewBox="0 0 12 12"><path d="M2.6 6H9.4" stroke="currentColor" stroke-width="1.55" stroke-linecap="round"/></svg></div>
         <div class="light g" title="进入全屏幕（按住 ${api?.platform==='win32'?'Alt':'⌥'} 填充，悬停平铺）"><svg class="g-fs" viewBox="0 0 12 12"><path d="M2.8 9.2V4.9L7.1 9.2H2.8ZM9.2 2.8V7.1L4.9 2.8H9.2Z" fill="currentColor"/></svg><svg class="g-plus" viewBox="0 0 12 12"><path d="M6 2.6V9.4M2.6 6H9.4" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg></div>
       </div>
       ${kind==='web'?`<div class="tab-scroll-wrap empty">
         <button class="ts-nav prev off" title="向左滚动标签">${svg('chevron-left',14)}</button>
         <div class="tab-strip"></div>
         <button class="ts-nav next off" title="向右滚动标签">${svg('chevron-right',14)}</button>
       </div>`:''}
     </div>
     ${kind==='web'?`
     <div class="sitepill">
       <div class="pill-compact" title="点击查看或修改网址"><div class="spin"></div><span class="pill-name">${esc(title)}</span></div>
       <div class="pill-expand">
         <button class="dyn-btn dyn-back" title="收起">${svg('chevron-left',15)}</button>
         <input class="addr" placeholder="输入网址或搜索" spellcheck="false">
         <button class="dyn-btn b-copy" title="复制链接">${svg('copy',14)}</button>
         <button class="dyn-btn b-go" title="前往">${svg('arrow-right',14)}</button>
       </div>
     </div>
     <div class="win-tools">
       <button class="tbtn wt-ai-pip" title="隐私接管中（AI 无法读取或截屏）；点击收起小窗并交还 AI"><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/></svg><span>交还 AI</span></button>
       <button class="tbtn zbtn wt-zoom" title="页面缩放与自适应"><span class="zval">100%</span></button>
       <button class="tbtn wt-focus" title="退出专注模式 (${api?.platform==='win32'?'Ctrl+Shift+F':'⇧⌘F'})">${svg('eye-off',15)}</button>
       <button class="tbtn wt-pin" title="取消置顶窗口">${svg('pin',15)}</button>
       <div class="wt-ext-pins"></div>
       <button class="tbtn wt-ext" title="拓展程序">${svg('blocks',15)}</button>
       <div class="tsep"></div>
       <button class="tbtn wt-star" title="收藏网页到桌面 (${api?.platform==='win32'?'Ctrl+D':'⌘D'})">${svg('star',15)}</button>
       <button class="tbtn wt-reload" title="刷新 (${api?.platform==='win32'?'Ctrl+R':'⌘R'})">${svg('rotate-cw',15)}</button>
       <button class="tbtn wt-prefs" title="网页设置">${svg('tune',15)}</button>
       <div class="tsep"></div>
       <button class="tbtn wt-back off" title="后退 (${api?.platform==='win32'?'Alt+←':'⌘['})">${svg('chevron-left',16)}</button>
       <button class="tbtn wt-fwd off" title="前进 (${api?.platform==='win32'?'Alt+→':'⌘]'})">${svg('chevron-right',16)}</button>
     </div>`
     :`<div class="tb-sys-title">${esc(title)}</div>`}
   </div>
   ${kind==='web'?'<div class="wpop"></div>':''}
   <div class="progress"><i></i></div>
   <div class="winbody ${kind==='dom'?'dom':''}"></div>
   ${kind==='web'?'<div class="ai-pip-hud" title="拖动移动小窗或拖入抽屉，点击展开大窗"><span class="ai-hud-dot"></span><span class="ai-hud-txt">AI 协同运行中</span><button type="button" class="ai-hud-drawer-btn" title="收入抽屉">收入抽屉</button></div>':''}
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
      fallbackT=setTimeout(finishOpen,340);
      W.anim={cancel:()=>{doneCalled=true;clearTimeout(fallbackT);try{wa.cancel()}catch{}}};
    };
    if(kind==='dom')freezeOverlappedWebViews({left,top,right:left+w,bottom:top+h},initZ).then(startOpen);
    else startOpen();
  }else{
    el.style.opacity='0';
    W.anim=springValues({s:.89,x:sx,y:sy,o:0},{s:1,x:0,y:0,o:1},MOTION.windowSpring,v=>{
      el.style.transform=`translate3d(${v.x}px,${v.y}px,0) scale(${v.s})`;el.style.opacity=Math.min(1,Math.max(0,v.o));
    },()=>{el.classList.remove('animating');el.style.transform='';el.style.opacity='';W.animating=false;W.anim=null;onOpenDone&&onOpenDone(W);layoutViews()});
  }
  el.addEventListener('pointerdown',e=>{if(e.target?.closest?.('.light.r'))return;if(W.aiManaged&&W.aiPip){if(e.target?.closest?.('.ai-pip-hud'))return;setAiPipMode(W,false,true);}if(!W.el.classList.contains('focused'))focusWindow(key)},true);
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
function focusWindow(key){
  const W=windows.get(key);if(!W)return;
  closeSearchHistory();closeEngineDropdown();
  bumpWinZ(W);
  windows.forEach((w,k)=>w.el.classList.toggle('focused',k===key));
  if(W.kind==='web'&&W.aiManaged&&!W.aiPip&&W.id)dismissAiAlertsForWin(W.id);
  if(_layoutViewsRaf){cancelAnimationFrame(_layoutViewsRaf);_layoutViewsRaf=0;}
  _layoutViewsNow();
  if(W.kind==='web'&&W.id)api.focusWin(W.id);
}
function togglePinWindow(key,keepPop=false){
  const W=windows.get(key);if(!W)return;
  W.pinned=!W.pinned;
  W.el.querySelector('.wt-pin')?.classList.toggle('pinned',W.pinned);
  if(keepPop){
    bumpWinZ(W);
    windows.forEach((w,k)=>w.el.classList.toggle('focused',k===key));
    layoutViews();
  }else{
    focusWindow(key);
  }
  toast(W.pinned?'窗口已置顶':'已取消置顶');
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
async function minimizeWindow(key){
  const W=windows.get(key);if(!W||W.closing)return;
  if(W.minimized&&!W.animating)return;
  const gen=(W._animGen=(W._animGen||0)+1);
  W.anim?.cancel();W.anim=null;
  W.animating=true;W._animDir='min';
  W.el.classList.add('animating');
  if(W.kind==='web'&&W.id){
    const reuseThumb=W.thumb&&W._thumbAt&&Date.now()-W._thumbAt<1500;
    if(!reuseThumb){
      const capMs=api?.platform==='win32'?220:110;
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
  const dx=Math.round(t.x-(r.left+r.width/2)),dy=Math.round(t.y-(r.top+r.height/2));
  const finishMin=()=>{
    if(W._animGen!==gen)return;
    W.minimized=true;W.animating=false;W._animDir='';W.anim=null;
    W.el.classList.remove('animating');
    W.el.classList.add('minimized');
    W.el.style.transform='';W.el.style.opacity='';
    W.el.querySelector('img.thumb')?.remove();
    if(t.el){t.el.classList.remove('recv');requestAnimationFrame(()=>t.el.classList.add('recv'))}
    renderDock();layoutViews();
  };
  if(typeof W.el.animate==='function'){
    const wa=W.el.animate([
      {transform:'translate3d(0,0,0) scale(1,1)',opacity:1},
      {transform:`translate3d(${dx}px,${dy}px,0) scale(.08,.12)`,opacity:0}
    ],{duration:270,easing:'cubic-bezier(0.32, 0, 0.2, 1)',fill:'forwards'});
    wa.onfinish=()=>{try{wa.cancel()}catch{}finishMin()};
    W.anim={cancel:()=>{try{wa.cancel()}catch{}}};
  }else{
    finishMin();
  }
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
  await Promise.race([Promise.all(jobs),new Promise(r=>setTimeout(r,110))]);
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
    W.el.style.transform='';W.el.style.opacity='';
    W.el.querySelector('img.thumb')?.remove();W.thumb='';
    focusWindow(key);renderDock();
    return;
  }
  if(wasMin){
    bumpWinZ(W);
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
    await freezeOverlappedWebViews(r,+W.el.style.zIndex);
    if(W._animGen!==gen||W.closing||!windows.has(key))return;
    const dx=Math.round(t.x-(r.left+r.width/2)),dy=Math.round(t.y-(r.top+r.height/2));
    const finishShow=()=>{
      if(W._animGen!==gen)return;
      W.animating=false;W._animDir='';W.anim=null;
      W.el.classList.remove('animating');
      W.el.style.transform='';W.el.style.opacity='';
      if(W.kind==='web'&&W.id){
        api.focusWin(W.id);
        renderDock();
        _layoutViewsNow();
      }else{
        W.el.querySelector('img.thumb')?.remove();
        W.thumb='';
        renderDock();layoutViews();
      }
    };
    if(typeof W.el.animate==='function'){
      const wa=W.el.animate([
        {transform:`translate3d(${dx}px,${dy}px,0) scale(.08,.12)`,opacity:0},
        {transform:'translate3d(0,0,0) scale(1,1)',opacity:1}
      ],{duration:290,easing:'cubic-bezier(0.22, 1.04, 0.36, 1)',fill:'both'});
      wa.onfinish=()=>{try{wa.cancel()}catch{}finishShow()};
      W.anim={cancel:()=>{try{wa.cancel()}catch{}}};
    }else{
      finishShow();
    }
  }else{
    focusWindow(key);renderDock();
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
  else focusWindow(key);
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
  if(W.aiManaged&&W.aiPip)reflowAiPipWindows();
  W._freezeGen=(W._freezeGen||0)+1;W.freezing=null;
  persistWinSize(W,W.fullscreen?innerWidth:W.el.offsetWidth,W.fullscreen?(innerHeight-34-DOCK_SAFE):W.el.offsetHeight);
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
      const capMs=api?.platform==='win32'?220:140;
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
  if(typeof W.el.animate==='function'){
    const wa=W.el.animate([
      {transform:'translate3d(0,0,0) scale(1)',opacity:1},
      {transform:'translate3d(0,10px,0) scale(.95)',opacity:0}
    ],{duration:220,easing:'cubic-bezier(0.32, 0, 0.2, 1)',fill:'forwards'});
    let closed=false;
    let fallbackT=null;
    const onDone=()=>{if(closed)return;closed=true;clearTimeout(fallbackT);finishClose()};
    wa.onfinish=onDone;
    wa.oncancel=onDone;
    fallbackT=setTimeout(onDone,280);
    W.anim={cancel:()=>{closed=true;clearTimeout(fallbackT);try{wa.cancel()}catch{}}};
  }else{
    W.anim=springValues({s:1,y:0,o:1},{s:.94,y:10,o:0},MOTION.closeSpring,v=>{
      W.el.style.transform=`translate3d(0,${v.y}px,0) scale(${v.s})`;W.el.style.opacity=Math.max(0,v.o);
    },finishClose);
  }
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
    W.el.querySelector('img.thumb')?.remove();
    api.winBounds(W.id,null);
    api.winPreAdapt(W.id,calcBodyBounds(W,to,false),{immediate:true,allowReload:true});
  }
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
    const finishRect=()=>{
      if(doneCalled)return;doneCalled=true;
      clearTimeout(fallbackT);
      try{wa.cancel()}catch{}
      W.el.classList.remove('animating');
      W.el.style.transform='';W.el.style.transformOrigin='';
      if(W._animGen!==gen)return;
      W.animating=false;W.anim=null;
      layoutViews();done&&done();
      W._rvt=setTimeout(()=>{if(!W.resizing&&!W.animating)W.el.classList.remove('resizing')},120);
    };
    wa.onfinish=finishRect;
    wa.oncancel=()=>{clearTimeout(fallbackT);W.el.classList.remove('animating');W.el.style.transform='';W.el.style.transformOrigin='';};
    fallbackT=setTimeout(finishRect,300);
    W.anim={cancel:()=>{doneCalled=true;clearTimeout(fallbackT);try{wa.cancel()}catch{}W.el.classList.remove('animating');W.el.style.transform='';W.el.style.transformOrigin='';}};
  }else{
    W.anim=springValues(from,to,MOTION.windowSpring,v=>{
      Object.assign(W.el.style,{left:Math.round(v.l)+'px',top:Math.round(v.t)+'px',width:Math.round(v.w)+'px',height:Math.round(v.h)+'px'});
    },()=>{
      W.el.classList.remove('animating');
      W.animating=false;W.anim=null;
      layoutViews();done&&done();
      W._rvt=setTimeout(()=>{if(!W.resizing&&!W.animating)W.el.classList.remove('resizing')},120);
    });
  }
}
function toggleMax(key){
  const W=windows.get(key);if(!W||W.closing)return;
  if(W.fullscreen){toggleFullScreen(key);return}
  if(W.maxed){const prev=W.prev;W.maxed=false;W.el.classList.remove('maxed');
    const to={l:parseFloat(prev.left),t:parseFloat(prev.top),w:parseFloat(prev.width),h:parseFloat(prev.height)};
    persistWinSize(W,to.w,to.h);
    animateRect(W,to)}
  else{W.prev={left:W.el.style.left,top:W.el.style.top,width:W.el.style.width,height:W.el.style.height};
    W.maxed=true;W.el.classList.add('maxed');
    const to={l:6,t:34,w:innerWidth-12,h:innerHeight-34-DOCK_SAFE};
    persistWinSize(W,to.w,to.h);
    animateRect(W,to)}
  focusWindow(key);
}
async function toggleFullScreen(key){
  const W=windows.get(key);if(!W||W.closing)return;
  closeGreenPop();
  clearTimeout(W._ftDwell);W._ftDwell=null;
  clearTimeout(W._fst);
  W.animating=true;
  if(W.kind==='web'&&W.id){
    const reuseThumb=W.thumb&&W._thumbAt&&Date.now()-W._thumbAt<1500;
    if(!reuseThumb){
      const capMs=api?.platform==='win32'?220:150;
      const snap=await Promise.race([api.capture(W.id,true),new Promise(r=>setTimeout(()=>r(''),capMs))]).catch(()=>'');
      if(snap){W.thumb=snap;W._thumbAt=Date.now();}
    }
    if(W.thumb)setWinThumb(W,W.thumb,false);
    W.frozen=false;W.freezing=null;
    api.winBounds(W.id,null);
  }
  if(W.fullscreen){
    W.fullscreen=false;
    W.el.classList.remove('win-fs','focus-reveal');
    W.maxed=!!W._wasMaxedBeforeFs;
    if(W.maxed){
      W.el.style.left='6px';W.el.style.top='34px';
      W.el.style.width=(innerWidth-12)+'px';
      W.el.style.height=(innerHeight-34-DOCK_SAFE)+'px';
    }else if(W.prev){
      W.el.style.left=W.prev.left;W.el.style.top=W.prev.top;
      W.el.style.width=W.prev.width;W.el.style.height=W.prev.height;
    }
    W.el.classList.toggle('maxed',W.maxed);
    toast('已退出全屏幕');
  }else{
    W._wasMaxedBeforeFs=!!W.maxed;
    if(!W.fullscreen&&!W.maxed)W.prev={left:W.el.style.left,top:W.el.style.top,width:W.el.style.width,height:W.el.style.height};
    W.maxed=false;W.el.classList.remove('maxed');
    W.fullscreen=true;
    W.el.classList.add('win-fs');
    toast('已进入全屏幕（鼠标移至顶边停留片刻显示标题栏，Esc 或点绿灯退出）');
  }
  W.el.classList.toggle('win-fs',W.fullscreen);
  void W.el.offsetWidth;
  focusWindow(key);
  if(W.kind==='web'&&W.id){
    const targetB=W.fullscreen
      ? calcBodyBounds(W,null,true)
      : calcBodyBounds(W,{l:W.el.offsetLeft,t:W.el.offsetTop,w:W.el.offsetWidth,h:W.el.offsetHeight},false);
    api.winPreAdapt(W.id,targetB,{immediate:true,allowReload:true});
  }
  W._fst=setTimeout(()=>{W.animating=false;W.frozen=false;layoutViews()},90);
}
function tileWin(key,mode){
  const W=windows.get(key);if(!W||W.closing)return;
  closeGreenPop();
  if(W.fullscreen){W.fullscreen=false;W.el.classList.remove('win-fs','focus-reveal')}
  if(!W.maxed)W.prev={left:W.el.style.left,top:W.el.style.top,width:W.el.style.width,height:W.el.style.height};
  const topY=32,tileH=innerHeight-topY-DOCK_SAFE,hw=Math.floor(innerWidth/2),hh=Math.floor(tileH/2);
  let to;
  if(mode==='fill')to={l:6,t:34,w:innerWidth-12,h:innerHeight-34-DOCK_SAFE};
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
    <div class="gp-hd">移动并调整大小</div>
    <div class="gp-grid">
      ${tileBtn('left','左半屏','left:2px;top:2px;bottom:2px;width:calc(50% - 3px)')}
      ${tileBtn('right','右半屏','right:2px;top:2px;bottom:2px;width:calc(50% - 3px)')}
      ${tileBtn('top','上半屏','left:2px;right:2px;top:2px;height:calc(50% - 3px)')}
      ${tileBtn('bottom','下半屏','left:2px;right:2px;bottom:2px;height:calc(50% - 3px)')}
    </div>
    <div class="gp-grid">
      ${tileBtn('tl','左上四分屏','left:2px;top:2px;width:calc(50% - 3px);height:calc(50% - 3px)')}
      ${tileBtn('tr','右上四分屏','right:2px;top:2px;width:calc(50% - 3px);height:calc(50% - 3px)')}
      ${tileBtn('bl','左下四分屏','left:2px;bottom:2px;width:calc(50% - 3px);height:calc(50% - 3px)')}
      ${tileBtn('br','右下四分屏','right:2px;bottom:2px;width:calc(50% - 3px);height:calc(50% - 3px)')}
    </div>
    <div class="gp-div"></div>
    <button class="gp-act" data-gp="fill"><span>填充</span><span class="gp-k">${api?.platform==='win32'?'Alt+点击':'⌥点击'}</span></button>
    <button class="gp-act" data-gp="center"><span>居中</span></button>
    <div class="gp-div"></div>
    <button class="gp-act" data-gp="fullscreen"><span>${W.fullscreen?'退出全屏幕':'进入全屏幕'}</span><span class="gp-k">点击绿灯</span></button>`;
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
async function toggleFocusMode(W){
  if(!W||W.kind!=='web')return;
  clearTimeout(W._ftDwell);W._ftDwell=null;
  W.animating=true;
  if(W.id){
    const reuseThumb=W.thumb&&W._thumbAt&&Date.now()-W._thumbAt<1500;
    if(!reuseThumb){
      const capMs=api?.platform==='win32'?220:150;
      const snap=await Promise.race([api.capture(W.id,true),new Promise(r=>setTimeout(()=>r(''),capMs))]).catch(()=>'');
      if(snap){W.thumb=snap;W._thumbAt=Date.now();}
    }
    if(W.thumb)setWinThumb(W,W.thumb,false);
    api.winBounds(W.id,null);
  }
  W.focusMode=!W.focusMode;
  W.el.classList.toggle('focus-mode',W.focusMode);
  if(!W.focusMode)W.el.classList.remove('focus-reveal');
  W.el.querySelector('.wt-focus')?.classList.toggle('on',W.focusMode);
  toast(W.focusMode?`已开启专注模式（移至顶边悬浮显示，${api?.platform==='win32'?'Ctrl+Shift+F':'⇧⌘F'} 退出）`:'已退出专注模式');
  clearTimeout(W._fmt);
  W._fmt=setTimeout(()=>{
    W.animating=false;
    layoutViews();
  },295);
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
  if(fast&&W.thumb&&W._thumbAt&&Date.now()-W._thumbAt<30000){
    setWinThumb(W,W.thumb,isResize);
    api.winBounds(W.id,null);
    return Promise.resolve();
  }
  const capMs=api?.platform==='win32'?(fast?90:180):(fast?45:100);
  W.freezing=Promise.race([api.capture(W.id,fast),new Promise(r=>setTimeout(()=>r(''),capMs))])
    .catch(()=>'')
    .then(async snap=>{
      if(W._freezeGen!==gen)return;
      W.freezing=null;
      if(snap){
        W.thumb=snap;W._thumbAt=Date.now();
        if(W.frozen||W.dragging||W.resizing||W.animating){
          const img=setWinThumb(W,snap,isResize);
          if(img?.decode)await img.decode().catch(()=>{});
          if(W._freezeGen!==gen)return;
        }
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
      if(!W.frozen&&!W.dragging&&!W.resizing&&!W.animating)clearWinThumb(W);
    },180);
  }
}
function dragWindow(key){
  const W=windows.get(key),bar=W.el.querySelector('.titlebar');
  bar.addEventListener('pointerdown',e=>{
    if(e.button!==0)return;
    if(e.target.closest('.light,.tbtn,input,.sitepill,.pill-expand,.dyn-btn,.win-tools,.tab-scroll-wrap'))return;
    if(W.el.querySelector('.sitepill.open'))return;
    e.preventDefault();e.stopPropagation();
    if(W.popMode)closeWinPop(W);
    const pid=e.pointerId;
    try{bar.setPointerCapture(pid)}catch{}
    const sx=e.clientX,sy=e.clientY;
    let ox=W.el.offsetLeft,oy=W.el.offsetTop,wasMaxed=W.maxed;
    let curX=ox,curY=oy,rafId=0;
    let winW=W.el.offsetWidth,winH=W.el.offsetHeight;
    const vw=innerWidth,vh=innerHeight;
    let maxTop=Math.max(32,vh-DOCK_SAFE-winH);
    const bodyEl=W.el.querySelector('.winbody');
    const wr0=W.el.getBoundingClientRect(),br0=bodyEl?bodyEl.getBoundingClientRect():wr0;
    const dockEl=$('#dock');
    const dockTop=dockEl?dockEl.getBoundingClientRect().top:vh-DOCK_SAFE;
    let bOffX=br0.left-wr0.left,bOffY=br0.top-wr0.top,bW=br0.width,bH=br0.height;
    let snapP=(W.kind==='web'&&W.id&&!W.frozen)?api.capture(W.id,true).catch(()=>''):null;
    let moved=false;
    const flushFrame=()=>{
      rafId=0;
      if(!W.dragging)return;
      W.el.style.transform=`translate3d(${curX-ox}px,${curY-oy}px,0)`;
      if(W.kind==='web'&&W.id&&!W._dragThumbReady){
        const by=curY+bOffY;
        const safeH=W.fullscreen?bH:Math.max(0,Math.min(bH,dockTop-4-by));
        api.winBounds(W.id,{x:curX+bOffX,y:by,width:bW,height:safeH});
      }
    };
    const move=ev=>{
      const dist=Math.hypot(ev.clientX-sx,ev.clientY-sy);
      if(!moved&&dist>(wasMaxed?8:2)){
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
          oy=Math.max(32,Math.round(ev.clientY-22));
          Object.assign(W.el.style,{width:pw+'px',height:ph+'px',left:ox+'px',top:oy+'px'});
          winW=pw;winH=ph;maxTop=Math.max(32,vh-DOCK_SAFE-winH);
          bW=Math.max(0,pw-12);bH=Math.max(0,ph-bOffY-6);
        }
        if(W.kind==='web'&&W.id){
          W._dragThumbReady=!!W.frozen;
          if(snapP){
            const p=snapP;snapP=null;
            p.then(async s=>{
              if(s){
                W.thumb=s;
                if(W.dragging){
                  const img=setWinThumb(W,s,false);
                  if(img?.decode)await Promise.race([img.decode().catch(()=>{}),new Promise(r=>setTimeout(r,35))]);
                  await new Promise(r=>requestAnimationFrame(r));
                }
              }
              W._dragThumbReady=true;
              if(W.dragging)api.winBounds(W.id,null);
            });
          }else{W._dragThumbReady=true;api.winBounds(W.id,null);}
        }
      }
      if(!moved)return;
      curX=Math.round(Math.min(vw-120,Math.max(-winW+140,ox+ev.clientX-sx)));
      curY=Math.round(Math.max(32,Math.min(maxTop,oy+ev.clientY-sy)));
      if(W.aiManaged){
        window.panvoWinElements?.setDrawerDropHighlight?.(ev.clientX,ev.clientY);
      }
      if(!rafId)rafId=requestAnimationFrame(flushFrame);
    };
    const up=ev=>{
      if(rafId){cancelAnimationFrame(rafId);rafId=0}
      try{bar.releasePointerCapture(pid)}catch{}
      removeEventListener('pointermove',move);removeEventListener('pointerup',up);removeEventListener('pointercancel',up);
      if(W.aiManaged){
        window.panvoWinElements?.endDragShield?.();
        window.panvoWinElements?.setDrawerDropHighlight?.();
      }
      hideSnapGuides();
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
      layoutViews();
    };
    addEventListener('pointermove',move);addEventListener('pointerup',up);addEventListener('pointercancel',up);
  });
  bar.addEventListener('dblclick',e=>{if(!e.target.closest('.light,.tbtn,input,.sitepill,.win-tools,.tab-scroll-wrap'))toggleMax(key)});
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
    const maxTop=Math.max(32,vh-DOCK_SAFE-winH);
    let curX=ox,curY=oy,rafId=0,moved=false,done=false;
    let snapP=(W.kind==='web'&&W.id&&!W.frozen)?api.capture(W.id,true).catch(()=>''):null;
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
          W._dragThumbReady=!!W.frozen;
          if(snapP){
            const p=snapP;snapP=null;
            p.then(async s=>{
              if(s){
                W.thumb=s;
                if(W.dragging){
                  const img=setWinThumb(W,s,false);
                  if(img?.decode)await Promise.race([img.decode().catch(()=>{}),new Promise(r=>setTimeout(r,35))]);
                  await new Promise(r=>requestAnimationFrame(r));
                }
              }
              W._dragThumbReady=true;
              if(W.dragging)api.winBounds(W.id,null);
            });
          }else{W._dragThumbReady=true;api.winBounds(W.id,null);}
        }
      }
      if(!moved)return;
      curX=Math.round(Math.min(vw-60,Math.max(-winW+60,ox+ev.clientX-sx)));
      curY=Math.round(Math.max(32,Math.min(maxTop,oy+ev.clientY-sy)));
      window.panvoWinElements?.setDrawerDropHighlight?.(ev.clientX,ev.clientY);
      if(!rafId)rafId=requestAnimationFrame(flushFrame);
    };
    const finish=(ev,cancelled)=>{
      if(done)return;done=true;
      if(rafId){cancelAnimationFrame(rafId);rafId=0}
      try{hud.releasePointerCapture(pid)}catch{}
      removeEventListener('pointermove',move);removeEventListener('pointerup',onUp);removeEventListener('pointercancel',onCancel);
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
      const finalY=Math.max(38,Math.min(maxTop,curY));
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
    addEventListener('pointermove',move);addEventListener('pointerup',onUp);addEventListener('pointercancel',onCancel);
  });
}
function resizeWindow(key){
  const W=windows.get(key);
  W.el.querySelectorAll('.rsz').forEach(h=>{
    h.addEventListener('pointerdown',e=>{
      e.preventDefault();if(W.fullscreen)return;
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
      if(W.kind==='web'&&W.id)api.winBounds(W.id,null);
      let predTimer=null,lastPredW=ow,rszRaf=0,lastEv=null,curW=ow,curH=oh,curL=ox,curT=oy;
      const autoTh=Math.min(720,Math.max(460,Number(store?.settings?.autoMobileWidth)||560));
      const st0=W.kind==='web'&&W.id?winState.find(x=>x.id===W.id):null;
      const startBodyW=calcBodyBounds(W,{l:ox,t:oy,w:ow,h:oh},false).width;
      let curAutoMode=st0?.autoMode||(startBodyW<=autoTh+20?'mobile':'desktop');
      const applyFrame=()=>{rszRaf=0;if(!lastEv||!W.resizing)return;const ev=lastEv;
        if(hasE){curW=Math.round(Math.max(480,ow+ev.clientX-sx));W.el.style.width=curW+'px';}
        if(hasW){curW=Math.round(Math.max(480,ow-(ev.clientX-sx)));curL=ox+ow-curW;W.el.style.width=curW+'px';W.el.style.left=curL+'px';}
        if(hasS){const maxH=Math.max(340,innerHeight-DOCK_SAFE-oy);curH=Math.round(Math.min(maxH,Math.max(340,oh+ev.clientY-sy)));W.el.style.height=curH+'px';}
        if(hasN){
          const maxH=oy+oh-32;
          curH=Math.round(Math.min(maxH,Math.max(340,oh-(ev.clientY-sy))));curT=oy+oh-curH;
          W.el.style.height=curH+'px';W.el.style.top=curT+'px';
        }
        if(W.kind==='web'&&W.id&&(hasE||hasW)){
          const b=calcBodyBounds(W,{l:curL,t:curT,w:curW,h:curH},false);
          const nextAutoMode=b.width<=autoTh?'mobile':(b.width>=autoTh+60?'desktop':curAutoMode);
          if(nextAutoMode!==curAutoMode){
            curAutoMode=nextAutoMode;
            lastPredW=curW;
            clearTimeout(predTimer);
            api.winPreAdapt(W.id,b,{immediate:true,allowReload:true});
          }else if(Math.abs(curW-lastPredW)>=24){
            clearTimeout(predTimer);
            predTimer=setTimeout(()=>{
              if(!W.resizing)return;
              lastPredW=curW;
              const pb=calcBodyBounds(W,{l:curL,t:curT,w:curW,h:curH},false);
              api.winPreAdapt(W.id,pb,{immediate:false,allowReload:false});
            },140);
          }
        }
      };
      const move=ev=>{lastEv=ev;if(!rszRaf)rszRaf=requestAnimationFrame(applyFrame);};
      const up=()=>{
        if(rszRaf){cancelAnimationFrame(rszRaf);rszRaf=0;applyFrame();}
        clearTimeout(predTimer);
        removeEventListener('pointermove',move);removeEventListener('pointerup',up);removeEventListener('pointercancel',up);
        W.resizing=false;
        if(W.kind==='web'&&W.id){
          const finalB=calcBodyBounds(W,{l:W.el.offsetLeft,t:W.el.offsetTop,w:W.el.offsetWidth,h:W.el.offsetHeight},false);
          api.winPreAdapt(W.id,finalB,{immediate:true,allowReload:true});
          persistWinSize(W,W.el.offsetWidth,W.el.offsetHeight);
        }
        if(W.kind==='web')updateTabScrollState(W);
        layoutViews();
        W._rvt=setTimeout(()=>{if(!W.resizing)W.el.classList.remove('resizing')},120);
      };
      addEventListener('pointermove',move);addEventListener('pointerup',up);addEventListener('pointercancel',up);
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
    ...document.querySelectorAll('#panvo-alerts .panvo-alert'),
  ].map(el=>el.getBoundingClientRect());
  const drawerAvoid=window.panvoAiDrawer?.getAvoidRect?.();
  const dockEl=$('#dock');
  const dockTop=dockEl?dockEl.getBoundingClientRect().top:innerHeight-DOCK_SAFE;
  const sorted=[...windows.entries()].filter(([,w])=>!w.minimized&&!w.closing&&!w._closingPrep&&!(w.aiManaged&&w.aiLocation==='drawer'))
    .sort((a,b)=>+a[1].el.style.zIndex-+b[1].el.style.zIndex);
  const winRects=new Map();
  sorted.forEach(([,w])=>{winRects.set(w,{z:+w.el.style.zIndex,rect:w.el.getBoundingClientRect()});});
  api.winOrder(sorted.filter(([,w])=>w.kind==='web'&&w.id).map(([,w])=>w.id));
  const isFloatingAiPip=o=>!!(o&&o.kind==='web'&&o.aiManaged&&o.aiPip&&o.aiLocation!=='drawer'&&!o.animating&&!o.dragging&&!o.resizing);
  windows.forEach(W=>{
    if(W.kind!=='web'||!W.id)return;
    if(W.minimized||W.closing||W._closingPrep){api.winBounds(W.id,null);return}
    if(W.aiManaged&&W.aiLocation==='drawer'){api.winBounds(W.id,null);return}
    if(W._flipCapturing)return;
    if(W.resizing||W.animating||W._pipFlipping||W._sweepFrozen||(W.dragging&&W._dragThumbReady!==false)){api.winBounds(W.id,null);return}
    if(overlayOpen||modalOpen||((W.focusMode||W.fullscreen)&&W.el.classList.contains('focus-reveal'))){freezeWin(W,true);return}
    (W.tabs||[]).forEach(tab=>{if(tab.id!==W.id)api.winBounds(tab.id,null)});
    const r=W.el.querySelector('.winbody').getBoundingClientRect();
    const safeH=W.fullscreen?r.height:Math.max(0,Math.min(r.height,dockTop-4-r.top));
    const wz=+W.el.style.zIndex;
    const fullyCovered=sorted.some(([,o])=>{if(o===W||isFloatingAiPip(o))return false;const info=winRects.get(o);return info&&info.z>wz&&rectContains(info.rect,r)});
    if(fullyCovered){
      if(!W.frozen&&!W.el.querySelector('img.thumb')){freezeWin(W,true);return}
      W.frozen=true;W._freezeGen=(W._freezeGen||0)+1;W.freezing=null;
      api.winBounds(W.id,null);
      return;
    }
    const covered=sorted.some(([,o])=>{if(o===W||isFloatingAiPip(o))return false;const info=winRects.get(o);return info&&info.z>wz&&rectsOverlap(info.rect,r)})||floatRects.some(fr=>rectsOverlap(fr,r));
    if(covered){freezeWin(W,true);return}
    let liveW=r.width;
    if(drawerAvoid&&rectsOverlap(drawerAvoid,r)){
      liveW=Math.min(r.width,Math.max(0,Math.floor(drawerAvoid.left-r.left)));
      if(liveW<120){freezeWin(W,true);return}
    }
    unfreezeWin(W,{x:r.left,y:r.top,width:liveW,height:safeH});
  });
  const cand=sorted.filter(([,w])=>w.kind==='web'&&w.id&&!w.aiPip&&!w.dragging&&!w.resizing&&!w.animating&&(!w.frozen||((w.focusMode||w.fullscreen)&&w.el.classList.contains('focus-reveal')))).pop();
  if(!overlayOpen&&!modalOpen&&cand){
    const Wc=cand[1];
    const r=Wc.el.querySelector('.winbody').getBoundingClientRect();
    const wr=Wc.el.getBoundingClientRect();
    api.edgeTarget({
      id:Wc.id,
      rect:{x:r.left,y:r.top,width:r.width,height:r.height},
      winRect:{x:wr.left,y:wr.top,width:wr.width,height:wr.height},
      focusMode:!!(Wc.focusMode||Wc.fullscreen),
      revealed:Wc.el.classList.contains('focus-reveal'),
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
  const availH=Math.max(168,Math.floor(safeBottom-topStart));
  const minH=168;
  const maxPerCol=Math.max(1,Math.floor((availH+gap)/(minH+gap)));
  const cols=Math.max(1,Math.ceil(cnt/maxPerCol));
  const perCol=Math.ceil(cnt/cols);
  const baseW=Math.round(Math.min(280,Math.max(220,vw*0.15)));
  const maxAvailW=Math.max(160,vw-rightMargin-leftSafe);
  const maxWForCols=Math.floor((maxAvailW-(cols-1)*colGap)/cols);
  const w=Math.max(150,Math.min(baseW,maxWForCols));
  const slotH=Math.max(120,Math.floor((availH-gap*(perCol-1))/perCol));
  const maxH=cnt===1?Math.min(340,Math.round(w*1.25)):Math.min(440,Math.round(w*1.65));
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
    const rightLim=Math.max(240,innerWidth-(lay.rightOffset||0)-12);
    const maxH=Math.max(140,innerHeight-DOCK_SAFE-44);
    const w=Math.max(150,Math.min(rightLim-12,Math.round(cb.width)));
    const h=Math.max(120,Math.min(maxH,Math.round(cb.height)));
    const l=Math.max(12,Math.min(rightLim-w,Math.round(cb.x)));
    const t=Math.max(38,Math.min(innerHeight-DOCK_SAFE-h,Math.round(cb.y)));
    return {left:l,top:t,width:w,height:h};
  }
  if(targetW&&lay.rects.has(targetW))return lay.rects.get(targetW);
  const it=lay.items[lay.pips.length]||lay.items[0];
  return {left:it.left,top:it.top,width:it.width,height:it.height};
}
function reflowAiPipWindows(opts){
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
    if(cb&&Number.isFinite(cb.x)&&Number.isFinite(cb.y)&&Number.isFinite(cb.width)&&Number.isFinite(cb.height)){
      customPips.push(p);
    }else{
      autoPips.push(p);
    }
  });
  const targets=new Map();
  const fallbackToGrid=[];
  customPips.forEach(p=>{
    const cb=p._customDesktopBounds;
    const w=Math.max(150,Math.min(rightLim-12,Math.round(cb.width)));
    const h=Math.max(120,Math.min(maxH,Math.round(cb.height)));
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
    window.panvoAiAnim.glidePipWindows(
      transitions,
      (W,r)=>{
        if(W.id&&!W.frozen){
          api.winBounds(W.id,calcBodyBounds(W,{l:r.left,t:r.top,w:r.width,h:r.height},false));
        }
      },
      ()=>layoutViews()
    );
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
  ensureWinResizeVeil(W);
  W.animating=true;
  W._pipFlipping=true;
  W._flipCapturing=false;
  W.el.classList.add('animating','resizing');
  const animBox={
    left:Math.min(from.l,to.l),
    top:Math.min(from.t,to.t),
    right:Math.max(from.l+from.w,to.l+to.w),
    bottom:Math.max(from.t+from.h,to.t+to.h),
  };
  const freezeP=freezeOverlappedWebViews(animBox,+W.el.style.zIndex,W);
  if(W.kind==='web'&&W.id){
    W.el.querySelector('img.thumb')?.remove();
    if(api.hideWinNow)await Promise.all([api.hideWinNow([W.id]).catch(()=>{}),freezeP]);
    else{api.winBounds(W.id,null);await freezeP;}
    if(W._animGen!==gen||W.closing||!W.el.isConnected){W._pipFlipping=false;return;}
    const targetBounds=calcBodyBounds(W,to,false);
    if(opts?.syncMcp&&opts?.mode){
      api.mcpSetMode?.(W.id,opts.mode,targetBounds,opts.mcpOpts).catch(()=>{});
    }else{
      api.winPreAdapt(W.id,targetBounds,{immediate:true,allowReload:false});
    }
  }else{
    await freezeP;
    if(W._animGen!==gen||W.closing||!W.el.isConnected){W._pipFlipping=false;return;}
  }
  Object.assign(W.el.style,{
    left:Math.round(to.l)+'px',top:Math.round(to.t)+'px',
    width:Math.round(to.w)+'px',height:Math.round(to.h)+'px',
    transformOrigin:'top left'
  });
  const finishFlip=()=>{
    if(W._animGen!==gen)return;
    W.animating=false;W._pipFlipping=false;W.anim=null;
    W.el.classList.remove('animating');
    W.el.style.transform='';W.el.style.transformOrigin='';
    if(W.kind==='web'&&W.id&&!W.aiPip)api.focusWin(W.id);
    _layoutViewsNow();
    W._rvt=setTimeout(()=>{if(!W.resizing&&!W.animating)W.el.classList.remove('resizing')},120);
    done&&done();
  };
  if(typeof W.el.animate==='function'&&to.w>0&&to.h>0){
    const dx=Math.round(from.l-to.l),dy=Math.round(from.t-to.t);
    const sx=from.w/to.w,sy=from.h/to.h;
    const wa=W.el.animate([
      {transform:`translate3d(${dx}px,${dy}px,0) scale(${sx.toFixed(4)},${sy.toFixed(4)})`},
      {transform:'translate3d(0,0,0) scale(1,1)'}
    ],{duration:340,easing:'cubic-bezier(0.22, 1, 0.36, 1)',fill:'both'});
    wa.onfinish=()=>{try{wa.cancel()}catch{}finishFlip()};
    W.anim={cancel:()=>{W._pipFlipping=false;try{wa.cancel()}catch{}W.el.style.transform='';W.el.style.transformOrigin='';}};
  }else{
    finishFlip();
  }
}
function setAiPipMode(W,isPip,fromUser=true,opts=null){
  if(!W||!W.aiManaged||W.closing)return;
  const targetPip=!!isPip;
  if(W.aiPip===targetPip&&W._aiModeReady)return;
  W._aiModeReady=true;
  if(targetPip){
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
      const drawerOpen=!!document.getElementById('ai-drawer')?.classList.contains('open');
      const willAnimateShrink=!!(window.panvoAiAnim&&fromRect.width>0&&fromRect.height>0);
      W.aiPip=true;W.pinned=false;W.maxed=false;W.fullscreen=false;
      W.aiLocation='drawer';W.aiReturnLocation=null;
      W._enteringDrawer=drawerOpen&&willAnimateShrink;
      W.el.classList.add('ai-pip','in-drawer');
      W.el.classList.remove('pinned','focused','maxed','win-fs');
      bumpWinZ(W);
      api.winBounds?.(W.id,null);
      api.mcpSetMode?.(W.id,'pip').catch(()=>{});
      window.panvoWinElements?.setElementContainer?.(W.id,'drawer');
      window.panvoAiDrawer?.syncFromWindows?.();
      if(willAnimateShrink){
        const dest=window.panvoAiAnim.getDrawerAnchorRect(W.id);
        const shrinkFn=window.panvoAiAnim.animateSmoothShrink||window.panvoAiAnim.animateCollapseToDrawer;
        shrinkFn(fromRect,dest,{
          thumb:W.thumb||'',
          winId:W.id,
          title:W.title||W.aiAlias||'',
          pulseBtn:!drawerOpen,
          fadeTo:0.12,
          onDone:()=>{
            W._enteringDrawer=false;
            if(drawerOpen)window.panvoAiAnim.animateCardEnter(W.id,{delay:0});
          },
        });
      }
      reflowAiPipWindows({animate:true});renderDock();
      return;
    }
    const wasExpanded=!W.aiPip;
    const shrinkFromRect=(wasExpanded&&fromUser!==false&&!W.minimized&&W.el.offsetWidth>=10)?W.el.getBoundingClientRect():null;
    W.aiPip=true;W.pinned=false;W.maxed=false;W.fullscreen=false;
    W.el.classList.add('ai-pip');
    W.el.classList.remove('pinned','focused','maxed','win-fs');
    bumpWinZ(W);
    const pr=aiPipRect(W);
    const to={l:pr.left,t:pr.top,w:pr.width,h:pr.height};
    if(W.minimized||W.el.offsetWidth<10){
      Object.assign(W.el.style,{left:pr.left+'px',top:pr.top+'px',width:pr.width+'px',height:pr.height+'px'});
      if(fromUser!==false)api.mcpSetMode?.(W.id,'pip',calcBodyBounds(W,to,false)).catch(()=>{});
      reflowAiPipWindows({animate:true});renderDock();
    }else if(shrinkFromRect&&window.panvoAiAnim?.animateSmoothShrink){
      const gen=(W._animGen=(W._animGen||0)+1);
      W.anim?.cancel();W.anim=null;
      W._pipFlipping=true;
      W.animating=true;
      api.winBounds?.(W.id,null);
      W.el.style.opacity='0';
      Object.assign(W.el.style,{left:pr.left+'px',top:pr.top+'px',width:pr.width+'px',height:pr.height+'px'});
      api.mcpSetMode?.(W.id,'pip',calcBodyBounds(W,to,false)).catch(()=>{});
      window.panvoAiAnim.animateSmoothShrink(shrinkFromRect,pr,{
        thumb:W.thumb||'',
        winId:W.id,
        title:W.title||W.aiAlias||'',
        fadeTo:0.95,
        onDone:()=>{
          if(W._animGen!==gen||W.closing||!W.el.isConnected)return;
          W._pipFlipping=false;W.animating=false;
          W.el.style.opacity='';W.el.style.transform='';
          _layoutViewsNow();
          reflowAiPipWindows({animate:true});renderDock();
        },
      });
      reflowAiPipWindows({animate:true,skipAnimateWin:W});renderDock();
    }else{
      animateAiPipFlip(W,to,()=>{reflowAiPipWindows({animate:true});renderDock();},{mode:'pip',syncMcp:fromUser!==false});
      reflowAiPipWindows({animate:true});renderDock();
    }
  }else{
    window.panvoAiDrawer?.toggleDrawer?.(false);
    W.aiPip=false;W.pinned=false;
    W.el.classList.remove('ai-pip','pinned');
    const pipLbl=W.el.querySelector('.wt-ai-pip span');
    if(pipLbl&&!W.aiWaitingUser)pipLbl.textContent=t('收起小窗');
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
      Object.assign(W.el.style,{left:nl+'px',top:nt+'px',width:nw+'px',height:nh+'px'});
      if(fromUser!==false)api.mcpSetMode?.(W.id,'normal',calcBodyBounds(W,to,false),opts).catch(()=>{});
      reflowAiPipWindows({animate:true});renderDock();
    }else{
      animateAiPipFlip(W,to,()=>{reflowAiPipWindows({animate:true});renderDock();},{mode:'normal',syncMcp:fromUser!==false,mcpOpts:opts});
      reflowAiPipWindows({animate:true});renderDock();
    }
  }
}
let prevVW=innerWidth,prevVH=innerHeight,appResizing=false;
function adaptWindowsOnViewportResize(){
  if(appResizing)return;
  const vw=innerWidth,vh=innerHeight;
  const maxAvailH=Math.max(340,vh-32-DOCK_SAFE);
  const sx=prevVW>0?vw/prevVW:1,sy=prevVH>0?vh/prevVH:1;
  windows.forEach(W=>{
    if(W.closing)return;
    if(W.aiManaged&&W.aiPip)return;
    if(W.maxed&&W.el.classList.contains('maxed')){
      Object.assign(W.el.style,{left:'0px',top:'32px',width:vw+'px',height:maxAvailH+'px'});
      return;
    }
    const ol=parseFloat(W.el.style.left)||0,ot=parseFloat(W.el.style.top)||32;
    const ow=parseFloat(W.el.style.width)||W.el.offsetWidth||960;
    const oh=parseFloat(W.el.style.height)||W.el.offsetHeight||640;
    const nw=Math.round(Math.max(480,Math.min(vw-24,ow*sx)));
    const nh=Math.round(Math.max(340,Math.min(maxAvailH,oh*sy)));
    const nl=Math.round(Math.max(0,Math.min(vw-nw,ol*sx)));
    const nt=Math.round(Math.max(32,Math.min(vh-DOCK_SAFE-nh,ot*sy)));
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
  const over=strip.scrollWidth>strip.clientWidth+2;
  wrap.classList.toggle('overflow',over);
  if(over){
    wrap.querySelector('.ts-nav.prev')?.classList.toggle('off',strip.scrollLeft<=2);
    wrap.querySelector('.ts-nav.next')?.classList.toggle('off',strip.scrollLeft+strip.clientWidth>=strip.scrollWidth-2);
  }
}
function renderWinTabs(W,force=false){
  const tb=W.el.querySelector('.titlebar'),wrap=W.el.querySelector('.tab-scroll-wrap'),strip=W.el.querySelector('.tab-strip');
  if(!wrap||!strip)return;
  const all=W.tabs||[];
  const multi=all.length>1;
  if(tb)tb.classList.toggle('multi-tabs',multi);
  wrap.classList.toggle('empty',!multi);
  if(!multi){strip.innerHTML='';strip.dataset.tkey='';strip.dataset.ids='';wrap.classList.remove('overflow');return}
  const tkey=all.map(t=>{
    const st=winState.find(x=>x.id===t.id);
    return `${t.id}|${t.id===W.id?1:0}|${st?.loading?1:0}|${st?.title||t.title||''}|${st?.favicon||t.favicon||''}|${st?.audible?1:0}|${st?.muted?1:0}|${t.unread?1:0}`;
  }).join(';;');
  if(!force&&strip.dataset.tkey===tkey){updateTabScrollState(W);return}
  strip.dataset.tkey=tkey;
  const n=all.length;
  strip.classList.toggle('many',n>4);
  const maxW=n<=2?136:n===3?118:n===4?104:90;
  strip.style.setProperty('--tab-max',maxW+'px');
  const idsSig=all.map(t=>t.id).join(',');
  const buildInner=(t,st,isAct)=>{
    const fullTitle=st?.title||t.title||'新标签';
    const shortTitle=isAct?fullTitle:(fullTitle.replace(/\s*[-_|–—].*$/,'').trim()||fullTitle);
    let host='';try{host=new URL(st?.url||t.url||'').hostname.replace(/^www\./,'')}catch{}
    const fav=st?.favicon||t.favicon||'';
    const showAud=st?.audible||st?.muted;
    const audBtn=showAud?`<button class="tab-audio ${st?.muted?'muted':'playing'}" data-mute-tid="${t.id}" title="${st?.muted?'取消静音':'静音此标签'}">${svg(st?.muted?'volume-x':'volume-2',11)}</button>`:'';
    return `<span class="bt-spin"></span>${fav?`<img class="bt-ic" src="${esc(fav)}">`:`<span class="bt-ic" style="display:flex;align-items:center;justify-content:center;opacity:.6">${svg('globe',13)}</span>`}${!isAct&&t.unread?'<i class="bt-dot" title="页面有更新"></i>':''}<span class="bt-t">${esc(shortTitle)}</span>${audBtn}<button class="bt-x" data-close-tid="${t.id}" title="关闭标签">×</button>`;
  };
  if(strip.dataset.ids===idsSig){
    const nodes=strip.querySelectorAll('.bg-tab[data-tid]');
    if(nodes.length===all.length){
      all.forEach((t,i)=>{
        const el=nodes[i],st=winState.find(x=>x.id===t.id),isAct=t.id===W.id;
        const fullTitle=st?.title||t.title||'新标签';
        let host='';try{host=new URL(st?.url||t.url||'').hostname.replace(/^www\./,'')}catch{}
        el.classList.toggle('active',isAct);
        el.classList.toggle('loading',!!st?.loading);
        el.title=isAct?`${fullTitle}（点击查看或修改网址）`:`${fullTitle}${host?' · '+host:''}`;
        const cSig=`${isAct?1:0}|${st?.title||t.title||''}|${st?.favicon||t.favicon||''}|${st?.audible?1:0}|${st?.muted?1:0}|${t.unread?1:0}`;
        if(el.dataset.csig!==cSig){
          el.dataset.csig=cSig;
          el.innerHTML=buildInner(t,st,isAct);
          el.querySelectorAll('img.bt-ic').forEach(img=>img.addEventListener('error',()=>{img.style.display='none'}));
        }
      });
      requestAnimationFrame(()=>updateTabScrollState(W));
      return;
    }
  }
  strip.dataset.ids=idsSig;
  strip.innerHTML=all.map(t=>{
    const st=winState.find(x=>x.id===t.id),isAct=t.id===W.id;
    const fullTitle=st?.title||t.title||'新标签';
    let host='';try{host=new URL(st?.url||t.url||'').hostname.replace(/^www\./,'')}catch{}
    const cSig=`${isAct?1:0}|${st?.title||t.title||''}|${st?.favicon||t.favicon||''}|${st?.audible?1:0}|${st?.muted?1:0}|${t.unread?1:0}`;
    return `<div class="bg-tab${isAct?' active':''}${st?.loading?' loading':''}" data-tid="${t.id}" data-csig="${esc(cSig)}" title="${esc(isAct?`${fullTitle}（点击查看或修改网址）`:`${fullTitle}${host?' · '+host:''}`)}">${buildInner(t,st,isAct)}</div>`;
  }).join('');
  strip.querySelectorAll('img.bt-ic').forEach(img=>img.addEventListener('error',()=>{img.style.display='none'}));
  requestAnimationFrame(()=>updateTabScrollState(W));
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
  const compact=W.el.querySelector('.pill-compact');
  if(compact)compact.dataset.pkey='';
  renderWinTabs(W,true);
  const actEl=W.el.querySelector(`.tab-strip .bg-tab[data-tid="${tabId}"]`);
  if(actEl)actEl.scrollIntoView({behavior:'smooth',block:'nearest',inline:'nearest'});
  syncWebWindows();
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
    toast('已恢复标签 · '+(rec.title||rec.url).slice(0,22));
    return;
  }
  rec=closedTabStack.pop();
  if(!rec){toast('暂无可恢复的关闭标签');return}
  await openWeb(rec.url,rec.title,true);
  toast('已恢复标签 · '+(rec.title||rec.url).slice(0,22));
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
  toast('已拆分为独立窗口');
}
function closeOtherTabs(W,keepTabId){
  if(!W)return;
  const others=(W.tabs||[]).filter(t=>t.id!==keepTabId&&t.id!==W.id);
  others.forEach(t=>closeWinTab(W,t.id));
}
async function addTabToWindow(W,url,title,noFocus=false){
  const same=(W.tabs||[]).find(t=>{const st=winState.find(x=>x.id===t.id);return (st?.url||t.url)===url});
  if(same){switchWinTab(W,same.id,noFocus);return}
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
      switchWinTab(W,playerTab.id,noFocus);
      const curUrl=(winState.find(x=>x.id===playerTab.id)?.url)||playerTab.url;
      if(curUrl!==url)api.navigate(playerTab.id,url);
      return;
    }
  }
  const cOpts={...(W.profileId?{profileId:W.profileId}:{}),...(noFocus?{extBackground:true}:{})};
  const newId=await api.createWin(url,W.siteKey,Object.keys(cOpts).length?cOpts:undefined);
  if(!W.el.isConnected||W.closing||!windows.has(W.el.dataset.key)){api.closeWin(newId);return}
  if(W.id)api.winBounds(W.id,null);
  W.tabs.push({id:newId,url,title:title||url,favicon:''});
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
    store.profiles=[{id:'work',name:'工作号',color:'#007aff'},{id:'personal',name:'个人号',color:'#34c759'}];
  }
  return store.profiles;
}
function findProfile(id){return id?getProfiles().find(p=>p.id===id)||null:null}
function buildProfileMenuItems(url,title){
  const profs=getProfiles();
  return [
    ['默认主会话',()=>openWeb(url,title,false,null,null,false,{profileId:''}),'globe'],
    ...profs.map(p=>[p.name,()=>openWeb(url,title,false,null,null,false,{profileId:p.id}),'users']),
    '-',
    ['新建账号容器…',()=>openCatModal('新建账号容器','输入容器名称（如：测试号 / 小号）',name=>{
      const nm=String(name||'').trim();if(!nm)return;
      const list=getProfiles();
      let prof=list.find(x=>x.name===nm);
      if(!prof){
        const palette=['#af52de','#ff9500','#ff2d55','#5856d6','#00c7be'];
        prof={id:'p'+Date.now().toString(36).slice(-5),name:nm,color:palette[list.length%palette.length]};
        list.push(prof);store.profiles=list;save();
      }
      openWeb(url,title,false,null,null,false,{profileId:prof.id});
      toast(`已在「${prof.name}」容器中打开`);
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
      if(!noFocus){if(ew.minimized)showWindow(ek);else focusWindow(ek);}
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
  if(isStandalone||profId)W.detached=true;
  if(isIncog)W.el.classList.add('is-incog');
  const initRect={l:parseFloat(W.el.style.left)||0,t:parseFloat(W.el.style.top)||38,w:parseFloat(W.el.style.width)||pref.width||1160,h:parseFloat(W.el.style.height)||pref.height||720};
  const createOpts={initialBounds:calcBodyBounds(W,initRect,false)};
  if(isIncog)createOpts.incognito=true;
  if(profId)createOpts.profileId=profId;
  if(noFocus)createOpts.extBackground=true;
  W.id=await api.createWin(targetUrl,sk,createOpts);
  if(!W.el.isConnected||W.closing||!windows.has(key)){api.closeWin(W.id);return}
  W.tabs=Array.isArray(W.tabs)?W.tabs:[];
  W.tabs.unshift({id:W.id,url:targetUrl,title:title||targetUrl,favicon:''});
  wireWebWindow(key,W);
  layoutViews();renderDock();
  if(opts?.focusAddr)expandAddr(W,true,true);
}
function focusOrOpen(url,title,fromEl){openWeb(url,title,false,fromEl)}
async function refreshPillIp(W){
  const pill=W.el.querySelector('.sitepill');
  const ipBtn=pill?.querySelector('.dyn-ip'),ipVal=pill?.querySelector('.ip-val');
  if(!ipBtn||!ipVal)return;
  const st=winState.find(x=>x.id===W.id);
  const url=st?.url||W.url||'';
  if(!url||url.startsWith('about:')){
    ipBtn.className='dyn-ip err';ipBtn.dataset.ip='';ipVal.textContent='无 IP';return;
  }
  ipBtn.className='dyn-ip loading';ipVal.textContent='解析中…';
  const info=await api.resolveHostIp(url).catch(()=>null);
  if(!ipBtn.isConnected)return;
  if(info&&info.ip){
    ipBtn.className='dyn-ip';
    ipBtn.dataset.ip=info.ip;
    ipBtn.title=`${info.host} (${info.protocol}) · 点击复制 IP`;
    ipVal.textContent=info.ip;
  }else{
    ipBtn.className='dyn-ip err';ipBtn.dataset.ip='';ipVal.textContent='未解析';
  }
}
function expandAddr(W,show,focusInput=false){
  const pill=W.el.querySelector('.sitepill');if(!pill)return;
  const isOpen=pill.classList.contains('open');
  const on=show!==undefined?show:!isOpen;
  if(on===isOpen){if(on&&focusInput){const a=pill.querySelector('.addr');a.focus();a.select()}return}
  W._pillAnim?.cancel();W._pillAnim=null;
  const runWidthTransition=(fromW,toW,onFinish)=>{
    let finished=false,fallbackT=null;
    const cleanup=()=>{
      pill.removeEventListener('transitionend',onEnd);
      clearTimeout(fallbackT);
      pill.classList.remove('pill-animating');
    };
    const done=()=>{
      if(finished)return;finished=true;
      cleanup();
      W._pillAnim=null;
      onFinish&&onFinish();
    };
    const onEnd=e=>{if(e.target===pill&&e.propertyName==='width')done()};
    pill.style.width=Math.round(fromW)+'px';
    pill.classList.add('pill-animating');
    void pill.offsetWidth;
    pill.addEventListener('transitionend',onEnd);
    pill.style.width=Math.round(toW)+'px';
    fallbackT=setTimeout(done,260);
    W._pillAnim={cancel:()=>{if(finished)return;finished=true;cleanup();}};
  };
  if(on){
    const actTab=W.el.querySelector('.tab-strip .bg-tab.active');
    const w0=pill.offsetWidth||actTab?.offsetWidth||200;
    W._compactW=w0;
    const targetW=Math.round(Math.min(580,Math.max(360,W.el.offsetWidth-180)));
    pill.classList.add('open');
    refreshPillIp(W);
    requestAnimationFrame(()=>pill.classList.add('ready'));
    runWidthTransition(Math.max(120,w0),targetW,null);
    if(focusInput){const a=pill.querySelector('.addr');setTimeout(()=>{a.focus();a.select()},40)}
  }else{
    const w0=pill.offsetWidth;
    pill.classList.remove('ready');
    const w1=Math.max(96,W._compactW||180);
    runWidthTransition(w0,Math.max(88,w1),()=>{
      pill.classList.remove('open');
      pill.style.width='';
      pill.classList.add('just-closed');
      setTimeout(()=>pill.classList.remove('just-closed'),200);
    });
  }
}
let activePopWin=null;
function closeWinPop(W){
  const target=W||activePopWin;
  if(target){
    target.popMode=null;
    target.el.querySelectorAll('.wt-zoom,.wt-ext,.wt-prefs').forEach(b=>b.classList.remove('on'));
    if((target.focusMode||target.fullscreen)&&target.el.classList.contains('focus-reveal')){
      target.el.classList.remove('focus-reveal');
      layoutViews();
    }
  }
  if(!W||W===activePopWin){activePopWin=null;api.closePop()}
}
async function openWinPop(W,mode){
  if(W.popMode===mode){closeWinPop(W);return}
  if(activePopWin&&activePopWin!==W)closeWinPop(activePopWin);
  if(W.el.querySelector('.sitepill.open'))expandAddr(W,false);
  W.popMode=mode;activePopWin=W;
  W.el.querySelectorAll('.wt-zoom,.wt-ext,.wt-prefs').forEach(b=>b.classList.remove('on'));
  W.el.querySelector('.wt-'+mode)?.classList.add('on');
  await renderWinPop(W);
}
async function renderWinPop(W){
  if(!W||!W.popMode||!W.el.isConnected)return;
  const st=winState.find(x=>x.id===W.id)||{};
  const pref=st.pref||{zoom:1,autoFit:true,rememberLastUrl:false,muted:false,browseMode:'desktop',extensions:{}};
  const siteLabel=st.siteKey||hostKeyOf(st.url||W.url)||'当前页面';
  const curZoomPct=Math.round((st.effectiveZoom||st.zoom||1)*100);
  const wid=W.id;
  const ic=n=>`<span class="ic">${svg(n,15)}</span>`;
  let html='',h=220;
  if(W.popMode==='zoom'){
    h=196;
    const presets=[75,100,125,150];
    html=`
      <div class="hd"><b>页面缩放</b><span>${esc(siteLabel)}</span></div>
      <div class="zbox">
        <a class="zstep" href="perch-pop://zoom?id=${wid}&k=out">−</a>
        <input class="zpill-in" data-id="${wid}" data-cur="${curZoomPct}" value="${curZoomPct}%" title="点击直接输入缩放比例 (50-250%)">
        <a class="zstep" href="perch-pop://zoom?id=${wid}&k=in">+</a>
      </div>
      <div class="zpresets">
        ${presets.map(p=>`<a class="${curZoomPct===p?'on':''}" href="perch-pop://zoom?id=${wid}&k=${p===100?'reset':'set'}&v=${p}">${p}%</a>`).join('')}
      </div>
      <div class="div"></div>
      <div class="row" title="自动缩放宽屏网站，防止右侧裁切">
        <div class="rl">${ic('maximize')}<span>自适应窗口宽度</span></div>
        <a class="sw ${pref.autoFit!==false?'on':''}" href="perch-pop://pref?id=${wid}&k=autoFit&v=${pref.autoFit!==false?'0':'1'}"><i></i></a>
      </div>`;
  } else if(W.popMode==='ext'){
    const ext=pref.extensions||{};
    const sk=W.siteKey||hostKeyOf(W.url);
    const chromeExts=await api.listExtensions(sk).catch(()=>[]);
    const builtins=[
      ['adBlock','shield','广告与弹窗净化','隐藏常见横幅与悬浮广告','linear-gradient(135deg,#ef4444,#dc2626)'],
      ['allowCopy','clipboard-check','解除复制限制','恢复选中文本与右键复制','linear-gradient(135deg,#3b82f6,#2563eb)'],
      ['darkAdapt','moon','网页深色阅读','智能反色适配亮色网页','linear-gradient(135deg,#6366f1,#4f46e5)'],
      ['videoBoost','play-circle','视频倍速与画中画',`[ / ] 调倍速，${api?.platform==='win32'?'Alt+P':'⌥P'} 画中画`,'linear-gradient(135deg,#10b981,#059669)'],
      ['pageTranslate','languages','网页双语翻译','自动翻译外文网页段落（双语对照）','linear-gradient(135deg,#0ea5e9,#0284c7)'],
    ];
    h=292+chromeExts.length*38;
    html=`
      <div class="hd"><b>拓展程序</b><span>${esc(siteLabel)}</span></div>
      ${builtins.map(([k,icn,n,d,bg])=>`<div class="row" title="${esc(d)}"><div class="rl"><span class="ic-pill" style="background:${bg}">${svg(icn,13)}</span><span>${n}</span></div>
        <a class="sw ${ext[k]?'on':''}" href="perch-pop://ext?id=${wid}&k=${k}&v=${ext[k]?'0':'1'}"><i></i></a></div>`).join('')}
      <div class="div"></div>
      ${chromeExts.map(x=>{
        const targetUrl=x.popupUrl||x.optionsUrl||'';
        const safeExtIcon=/^(?:data:image\/|chrome-extension:\/\/|https?:\/\/)/i.test(String(x.icon||''))?esc(x.icon):'';
        const extIc=safeExtIcon?`<img src="${safeExtIcon}" style="width:18px;height:18px;border-radius:5px;object-fit:contain;flex:none">`:ic('puzzle');
        const pinBtn=targetUrl?`<a href="perch-pop://pinext?id=${wid}&k=${encodeURIComponent(x.id)}" title="${x.pinned?'从当前网站工具栏取消固定':'固定到当前网站工具栏'}" style="width:24px;height:24px;border-radius:7px;display:inline-flex;align-items:center;justify-content:center;flex:none;color:${x.pinned?'#007aff':'inherit'};opacity:${x.pinned?'1':'.45'};background:${x.pinned?'rgba(0,122,255,.12)':'transparent'}">${svg('pin',13)}</a>`:'';
        return targetUrl
          ? `<div class="row" style="padding-right:4px" title="v${esc(x.version)} · 点击打开浮窗"><a class="rl" style="text-decoration:none;color:inherit;cursor:pointer;min-width:0;overflow:hidden" href="perch-pop://openext?id=${wid}&k=${encodeURIComponent(x.id)}&v=${encodeURIComponent(targetUrl)}">${extIc}<span style="white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(x.name)}</span></a>${pinBtn}</div>`
          : `<a class="row act" href="perch-pop://mgrext?id=${wid}" title="v${esc(x.version)} · 已启用（后台生效）"><span class="rl" style="min-width:0;overflow:hidden">${extIc}<span style="white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(x.name)}</span></span><span style="opacity:.55;font-size:11.5px;flex:none">管理 ›</span></a>`;
      }).join('')}
      <div style="padding-top:6px;display:flex;gap:6px"><a class="btn" style="flex:1" href="perch-pop://loadext?id=${wid}">${svg('plus',14)}加载本地扩展</a><a class="btn" style="flex:1" href="perch-pop://mgrext?id=${wid}">管理插件</a></div>`;
  } else if(W.popMode==='prefs'){
    const bm=(pref.browseMode&&pref.browseMode!=='incognito')?pref.browseMode:'desktop';
    const isIncog=!!pref.incognito;
    h=520;
    const pm=pref.proxyMode||'auto';
    html=`
      <div class="hd"><b>网页设置</b><span>${esc(siteLabel)}</span></div>
      <div class="seg">
        <a class="${bm==='auto'?'on':''}" href="perch-pop://mode?id=${wid}&v=auto">${svg('sliders-horizontal',12)}自动</a>
        <a class="${bm==='desktop'?'on':''}" href="perch-pop://mode?id=${wid}&v=desktop">${svg('monitor',12)}电脑</a>
        <a class="${bm==='mobile'?'on':''}" href="perch-pop://mode?id=${wid}&v=mobile">${svg('smartphone',12)}手机</a>
        <a class="${bm==='reader'?'on':''}" href="perch-pop://mode?id=${wid}&v=reader">${svg('book-open',12)}阅读</a>
      </div>
      <div class="div"></div>
      <div class="zbox" style="margin-bottom:4px">
        <a class="zstep" href="perch-pop://zoom?id=${wid}&k=out">−</a>
        <input class="zpill-in" data-id="${wid}" data-cur="${curZoomPct}" value="${curZoomPct}%" title="点击直接输入缩放比例 (50-250%)">
        <a class="zstep" href="perch-pop://zoom?id=${wid}&k=in">+</a>
      </div>
      <div class="row" title="自动缩放宽屏网站，防止右侧裁切">
        <div class="rl">${ic('maximize')}<span>自适应窗口宽度</span></div>
        <a class="sw ${pref.autoFit!==false?'on':''}" href="perch-pop://pref?id=${wid}&k=autoFit&v=${pref.autoFit!==false?'0':'1'}"><i></i></a>
      </div>
      <div class="row" title="保持此窗口始终浮在最上层">
        <div class="rl">${ic('pin')}<span>置顶窗口</span></div>
        <a class="sw ${W.pinned?'on':''}" href="perch-pop://cmd?id=${wid}&k=pin"><i></i></a>
      </div>
      <div class="row" title="内存隔离，不记录浏览历史与 Cookie">
        <div class="rl">${ic('shield')}<span>无痕模式</span></div>
        <a class="sw ${isIncog?'on':''}" href="perch-pop://pref?id=${wid}&k=incognito&v=${isIncog?'0':'1'}"><i></i></a>
      </div>
      <div class="div"></div>
      <div class="row" style="margin-bottom:2px" title="国内影音遇地区限制可切「直连」">
        <div class="rl">${ic('globe')}<span>网络代理</span></div>
      </div>
      <div class="seg" style="margin-bottom:4px">
        <a class="${pm==='auto'?'on':''}" href="perch-pop://proxy?id=${wid}&v=auto">自动分流</a>
        <a class="${pm==='direct'?'on':''}" href="perch-pop://proxy?id=${wid}&v=direct">直连</a>
        <a class="${pm==='proxy'?'on':''}" href="perch-pop://proxy?id=${wid}&v=proxy">走代理</a>
      </div>
      <div class="div"></div>
      <div class="row" title="下次打开自动回到上次页面">
        <div class="rl">${ic('history')}<span>记住上次页面</span></div>
        <a class="sw ${pref.rememberLastUrl?'on':''}" href="perch-pop://pref?id=${wid}&k=rememberLastUrl&v=${pref.rememberLastUrl?'0':'1'}"><i></i></a>
      </div>
      <div class="row" title="视频网站默认静音，可随时开启">
        <div class="rl">${ic('volume-x')}<span>静音此网站</span></div>
        <a class="sw ${pref.muted?'on':''}" href="perch-pop://pref?id=${wid}&k=muted&v=${pref.muted?'0':'1'}"><i></i></a>
      </div>
      <div class="row" title="自动隐藏标题栏，移至顶边浮现 (${api?.platform==='win32'?'Ctrl+Shift+F':'⇧⌘F'})">
        <div class="rl">${ic('eye-off')}<span>专注模式</span></div>
        <a class="sw ${W.focusMode?'on':''}" href="perch-pop://cmd?id=${wid}&k=focusmode"><i></i></a>
      </div>
      <div class="div"></div>
      <a class="row act" href="perch-pop://cmd?id=${wid}&k=print"><span class="rl">${ic('printer')}<span>打印</span></span><span style="opacity:.5;font-size:11.5px">${api?.platform==='win32'?'Ctrl+P':'⌘P'}</span></a>
      <a class="row act" href="perch-pop://cmd?id=${wid}&k=pdf"><span class="rl">${ic('file-text')}<span>另存为 PDF</span></span></a>
      <a class="row act" href="perch-pop://cmd?id=${wid}&k=html"><span class="rl">${ic('file-code')}<span>保存 HTML 网页</span></span></a>
      <a class="row act" href="perch-pop://cmd?id=${wid}&k=cast"><span class="rl">${ic('cast')}<span>投屏</span></span></a>
      <a class="row act" href="perch-pop://cmd?id=${wid}&k=share"><span class="rl">${ic('share-2')}<span>分享</span></span></a>
      <div class="div"></div>
      <a class="row act" href="perch-pop://cmd?id=${wid}&k=find"><span class="rl">${ic('search')}<span>页内查找</span></span><span style="opacity:.5;font-size:11.5px">${api?.platform==='win32'?'Ctrl+F':'⌘F'}</span></a>
      <a class="row act" href="perch-pop://cmd?id=${wid}&k=devtools"><span class="rl">${ic('code-2')}<span>开发者工具</span></span></a>
      <a class="row act danger" href="perch-pop://cmd?id=${wid}&k=reset"><span class="rl">${ic('rotate-ccw')}<span>恢复默认基础配置</span></span></a>`;
  }
  const r=W.el.getBoundingClientRect();
  const w=W.popMode==='prefs'?324:304;
  const x=Math.max(8,Math.min(innerWidth-w-8,r.right-w-8));
  const y=Math.max(44,Math.min(innerHeight-200,r.top+44));
  api.openPop({html,bounds:{x,y,width:w,height:Math.min(h,innerHeight-y-12)}});
}
api.onPopClosed(()=>{if(activePopWin)closeWinPop(activePopWin)});
api.onPopAction(async({act,id,k,v})=>{
  const W=[...windows.values()].find(w=>w.kind==='web'&&(w.id===id||(w.tabs||[]).some(t=>t.id===id)));
  if(!W)return;
  const syncLocalPref=next=>{
    if(!next)return;
    const st=winState.find(x=>x.id===W.id);
    if(st)st.pref={...(st.pref||{}),...next};
    else if(!W.aiManaged&&W.siteKey){store.sitePrefs=store.sitePrefs||{};store.sitePrefs[W.siteKey]={...(store.sitePrefs[W.siteKey]||{}),...next};}
  };
  if(act==='zoom'){
    if(k==='in')api.zoom(W.id,0.1);
    else if(k==='out')api.zoom(W.id,-0.1);
    else if(k==='set'){const pct=Math.min(250,Math.max(50,Number(v)||100));api.zoom(W.id,0,pct/100)}
    else api.zoom(W.id,0);
    setTimeout(()=>renderWinPop(W),60);
  } else if(act==='pref'){
    const next=await api.setSitePref(W.id,{[k]:v==='1'});
    syncLocalPref(next||{[k]:v==='1'});
    if(k==='incognito')toast(v==='1'?'已开启无痕模式（内存隔离，不记录历史与 Cookie）':'已退出无痕模式');
    renderWinPop(W);
  } else if(act==='mode'){
    const next=await api.setSitePref(W.id,{browseMode:v});
    syncLocalPref(next||{browseMode:v});
    toast(v==='auto'?'已开启自动模式（窄窗自动切手机版，宽窗自动切电脑版）':v==='mobile'?'已切换为手机浏览模式':v==='reader'?'已开启阅读模式':'已切换为电脑浏览模式');
    renderWinPop(W);
  } else if(act==='proxy'){
    const next=await api.setSitePref(W.id,{proxyMode:v});
    syncLocalPref(next||{proxyMode:v});
    toast(v==='direct'?'该站点已切换为直连（不走代理）并刷新':v==='proxy'?'该站点已强制走代理并刷新':'该站点已切换为智能自动分流并刷新');
    renderWinPop(W);
  } else if(act==='ext'){
    const next=await api.setSitePref(W.id,{extensions:{[k]:v==='1'}});
    syncLocalPref(next);
    renderWinPop(W);
  } else if(act==='loadext'){
    const r=await api.loadExtensionDir();
    if(r?.ok){toast('已加载扩展 · '+r.name);renderWinPop(W)}
    else if(r?.error)toast('加载失败：'+r.error);
  } else if(act==='pinext'){
    const sk=W.siteKey||hostKeyOf(W.url);
    const r=await api.togglePinExtension(k||'',sk).catch(()=>null);
    if(r?.ok){
      if(sk){store.sitePrefs=store.sitePrefs||{};store.sitePrefs[sk]={...(store.sitePrefs[sk]||{}),pinnedExtensions:r.pinnedExtensions};}
      toast(r.pinned?`已为「${sk||'当前窗口'}」固定到工具栏`:'已从当前网站工具栏取消固定');
      refreshAllPinnedExtBars();
      setTimeout(()=>renderWinPop(W),60);
    }
  } else if(act==='openext'){
    const btnRect=W.el.querySelector('.wt-ext')?.getBoundingClientRect();
    const anchor=btnRect?{x:btnRect.left,y:btnRect.top,width:btnRect.width,height:btnRect.height}:null;
    closeWinPop(W);
    const extId=k||'',extUrl=v||'';
    const res=await api.openExtPopup({winId:W.id,extId,url:extUrl,anchor}).catch(()=>null);
    if(!res?.nativePopup&&(res?.fallbackUrl||extUrl)){
      openWeb(res?.fallbackUrl||extUrl,'扩展面板',true,null,null,true,{newWindow:true});
    }
  } else if(act==='mgrext'){
    closeWinPop(W);
    setTab='extensions';openSystem('settings');
  } else if(act==='cmd'){
    if(k==='pin'){
      togglePinWindow(W.el.dataset.key,true);
      renderWinPop(W);
    } else if(k==='focusmode'){
      await toggleFocusMode(W);
      if(W.focusMode)W.el.classList.add('focus-reveal');
      renderWinPop(W);
    } else {
      closeWinPop(W);
      if(k==='find')openFindForWin(W);
      else if(k==='star')starWindow(W.id);
      else if(k==='devtools')api.devtools(W.id);
      else if(k==='reset'){await api.resetSitePref(W.id);toast('已恢复默认基础配置')}
      else if(['print','pdf','html','cast','share'].includes(k)){
        const r=await api.winAction(W.id,k);
        if(r?.msg)toast(r.msg);
        else if(r?.error)toast('操作失败：'+r.error);
      }
    }
  }
});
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
        isAct?['刷新',()=>api.reload(tid)]:['切换到此标签',()=>switchWinTab(W,tid)],
        [st?.muted?'取消静音':'静音此标签',()=>api.muteTab(tid)],
        ['复制链接',()=>{url&&api.copyText(url);toast('链接已复制')}],
        ...(isAct?[['收藏到桌面',()=>starWindow(tid)]]:[]),
        '-',
        ['拆分为独立窗口',()=>detachTabToWindow(W,tid)],
        ['关闭其他标签',()=>closeOtherTabs(W,tid)],
        ['关闭此标签',()=>closeWinTab(W,tid)],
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
    strip.addEventListener('wheel',e=>{
      if(strip.scrollWidth<=strip.clientWidth+2)return;
      e.preventDefault();
      const delta=Math.abs(e.deltaX)>Math.abs(e.deltaY)?e.deltaX:e.deltaY;
      strip.scrollLeft+=delta*1.85;
      updateTabScrollState(W);
    },{passive:false});
    strip.addEventListener('scroll',()=>updateTabScrollState(W),{passive:true});
  }
  if(wrap){
    wrap.querySelector('.ts-nav.prev').onclick=e=>{e.stopPropagation();strip.scrollBy({left:-180,behavior:'smooth'})};
    wrap.querySelector('.ts-nav.next').onclick=e=>{e.stopPropagation();strip.scrollBy({left:180,behavior:'smooth'})};
  }
  compact.addEventListener('pointerdown',e=>{if(e.target.closest('[data-close-tid],[data-mute-tid]'))e.stopPropagation()});
  compact.onclick=e=>{
    const muteBtn=e.target.closest('[data-mute-tid]');
    if(muteBtn){e.stopPropagation();api.muteTab(+muteBtn.dataset.muteTid);return}
    const closeBtn=e.target.closest('[data-close-tid]');
    if(closeBtn){e.stopPropagation();closeWinTab(W,+closeBtn.dataset.closeTid);return}
    e.stopPropagation();if(W.popMode)closeWinPop(W);expandAddr(W,true,false);
  };
  pill.oncontextmenu=e=>{e.preventDefault();const st=winState.find(x=>x.id===W.id);
    const items=[['刷新',()=>api.reload(W.id)],['复制链接',()=>{st&&api.copyText(st.url);toast('链接已复制')}],
      ['收藏到桌面',()=>starWindow(W.id)],'-'];
    if((W.tabs||[]).length>1){
      items.push(['拆分为独立窗口',()=>detachTabToWindow(W,W.id)]);
      items.push(['关闭当前标签',()=>closeWinTab(W,W.id)]);
    }
    items.push(['关闭窗口',()=>closeWindow(key)]);
    ctxMenu(e,items)};
  pill.querySelector('.dyn-back').onclick=e=>{e.stopPropagation();expandAddr(W,false)};
  const go=()=>{api.navigate(W.id,addr.value);expandAddr(W,false)};
  addr.addEventListener('keydown',e=>{
    if(e.key==='Enter')go();
    if(e.key==='Escape')expandAddr(W,false)});
  pill.querySelector('.b-go').onclick=e=>{e.stopPropagation();go()};
  pill.querySelector('.b-copy').onclick=e=>{e.stopPropagation();api.copyText(addr.value);toast('链接已复制')};
  el.querySelector('.wt-back').onclick=e=>{e.stopPropagation();api.back(W.id)};
  el.querySelector('.wt-fwd').onclick=e=>{e.stopPropagation();api.fwd(W.id)};
  el.querySelector('.wt-reload').onclick=e=>{e.stopPropagation();const st=winState.find(x=>x.id===W.id);st?.loading?api.stop(W.id):api.reload(W.id)};
  el.querySelector('.wt-star').onclick=e=>{e.stopPropagation();starWindow(W.id)};
  el.querySelector('.wt-focus').onclick=e=>{e.stopPropagation();toggleFocusMode(W)};
  el.querySelector('.wt-pin').onclick=e=>{e.stopPropagation();togglePinWindow(key)};
  el.querySelector('.wt-zoom').onclick=e=>{e.stopPropagation();openWinPop(W,'zoom')};
  el.querySelector('.wt-ext').onclick=e=>{e.stopPropagation();openWinPop(W,'ext')};
  el.querySelector('.wt-prefs').onclick=e=>{e.stopPropagation();openWinPop(W,'prefs')};
  renderPinnedExtBarForWin(W);
  const ft=el.querySelector('.focus-trigger'),tb=el.querySelector('.titlebar');
  if(ft&&tb){
    ft.addEventListener('mouseenter',()=>{
      if(!(W.focusMode||W.fullscreen))return;
      clearTimeout(W._ftDwell);
      W._ftDwell=setTimeout(()=>{
        W._ftDwell=null;
        if((W.focusMode||W.fullscreen)&&!W.closing){W.el.classList.add('focus-reveal');layoutViews();}
      },420);
    });
    ft.addEventListener('mouseleave',()=>{clearTimeout(W._ftDwell);W._ftDwell=null;});
    tb.addEventListener('mouseleave',()=>{clearTimeout(W._ftDwell);W._ftDwell=null;if((W.focusMode||W.fullscreen)&&!W.popMode&&!pill.classList.contains('open')&&!$('#green-pop')?.classList.contains('show')){W.el.classList.remove('focus-reveal');layoutViews()}});
  }
}
function normalizeBookmarkUrl(raw){
  const s=String(raw||'').trim();
  if(!s)return '';
  try{
    const u=new URL(/^https?:\/\//i.test(s)?s:'https://'+s);
    const p=u.pathname.replace(/\/+$/,'');
    return u.origin.toLowerCase()+p+u.search;
  }catch{return s.toLowerCase().replace(/\/+$/,'')}
}
function findDuplicateBookmark(url,excludeId){
  const norm=normalizeBookmarkUrl(url);
  if(!norm)return null;
  return (store?.bookmarks||[]).find(b=>b.id!==excludeId&&normalizeBookmarkUrl(b.url)===norm)||null;
}
function starWindow(id){
  const st=winState.find(s=>s.id===id);if(!st||st.url.startsWith('about:'))return;
  const targetNorm=normalizeBookmarkUrl(st.url);
  const idx=store.bookmarks.findIndex(b=>normalizeBookmarkUrl(b.url)===targetNorm);
  if(idx>=0){
    const removed=store.bookmarks.splice(idx,1)[0];
    store.dockPins=store.dockPins.filter(x=>x!==removed.id);
    save();renderDesktop();renderDock();syncWebWindows();toast('已取消收藏');
    return;
  }
  store.bookmarks.push({id:'b'+Date.now(),title:st.title||st.url,url:st.url,onDesktop:true,addedAt:Date.now()});
  save();renderDesktop();renderDock();syncWebWindows();toast('已收藏并添加到桌面');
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
    if(document.activeElement!==addr)addr.value=st.url.startsWith('about:')?'':st.url;
    let host='';try{host=new URL(st.url).hostname.replace(/^www\./,'')}catch{}
    const name=st.url.startsWith('about:')?'新窗口':(st.title&&st.title!==st.url?st.title:host||st.title);
    pill.classList.toggle('loading',!!st.loading);
    const bm=(st.pref?.browseMode&&st.pref.browseMode!=='incognito')?st.pref.browseMode:'desktop';
    const am=st.autoMode||'desktop';
    const incog=!!st.pref?.incognito;
    const aiManaged=!!(W.aiManaged||st.aiManaged);
    const profId=W.profileId||st.profileId||'';
    const prof=profId?findProfile(profId):null;
    el.classList.toggle('is-incog',incog);
    el.classList.toggle('is-ai',aiManaged);
    el.classList.toggle('is-recording',!!W.aiRecording);
    el.classList.toggle('is-waiting-user',!!W.aiWaitingUser);
    const hasMulti=(W.tabs||[]).length>1;
    const aiOwner=W.aiOwnerClientName||'';
    const aiAlias=W.aiAlias||'';
    const pillKey=(host||'')+'|'+name+'|'+(st.favicon||'')+'|'+(st.audible?1:0)+'|'+(st.muted?1:0)+'|'+bm+'|'+am+'|'+(incog?1:0)+'|'+(aiManaged?1:0)+'|'+aiOwner+'|'+aiAlias+'|'+(W.aiRecording?1:0)+'|'+(W.aiWaitingUser?1:0)+'|'+(profId||'')+'|'+(prof?.name||'')+'|'+(hasMulti?1:0);
    if(compact.dataset.pkey!==pillKey&&!compact.querySelector('.pill-x:active,.tab-audio:active')){
      compact.dataset.pkey=pillKey;
      const isBlank=st.url.startsWith('about:');
      const useLiveFav=!isBlank&&!!st.favicon;
      const icHTML=isBlank?`<span class="globe">${svg('globe',16)}</span>`
        :(useLiveFav?`<img class="raw-fav" src="${esc(st.favicon)}">`
          :(host?tileHTML(name,st.url,null,'pill-ic'):`<span class="globe">${svg('globe',16)}</span>`));
      const profColor=prof?.color||'#007aff';
      const profBadge=prof?`<span class="mode-badge mb-prof" style="background:${esc(profColor)}18;color:${esc(profColor)}" title="独立账号容器：${esc(prof.name)}">${svg('user',11)}</span>`:'';
      const aiLabel=(aiOwner||'AI 协同')+(aiAlias?' · '+aiAlias:'');
      const aiBadge=aiManaged?`<span class="mode-badge mb-ai" title="AI 隔离容器协同窗口（${esc(aiLabel)}）"><svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><rect x="4" y="4" width="16" height="16" rx="3"/><path d="M9 9h.01M15 9h.01M9 15h6"/></svg><span class="mb-txt">${esc(aiLabel)}</span></span>`:'';
      const waitBadge=W.aiWaitingUser?`<span class="mode-badge mb-wait" title="AI 正在等待你完成操作"><span class="mb-txt">AI 等待你操作</span></span>`:'';
      const recBadge=W.aiRecording?`<span class="mode-badge mb-rec" title="正在录制操作步骤"><span class="mb-txt">● 录制中</span></span>`:'';
      const modeBadges=(incog?`<span class="mode-badge mb-incog" title="当前处于无痕模式">${svg('shield',11)}<span class="mb-txt">无痕</span></span>`:'')
        +aiBadge+waitBadge+recBadge+profBadge
        +(bm==='auto'?`<span class="mode-badge mb-auto" title="自动模式：窄窗自动切手机版，宽窗自动切电脑版">${svg(am==='mobile'?'smartphone':'monitor',11)}<span class="mb-txt">${am==='mobile'?'自动·手机':'自动'}</span></span>`:'')
        +(bm==='mobile'?`<span class="mode-badge mb-mobile" title="当前处于手机浏览模式">${svg('smartphone',11)}<span class="mb-txt">手机</span></span>`:'')
        +(bm==='reader'?`<span class="mode-badge mb-reader" title="当前处于阅读模式">${svg('book-open',11)}<span class="mb-txt">阅读</span></span>`:'');
      const audHTML=(st.audible||st.muted)?`<button class="tab-audio ${st.muted?'muted':'playing'}" data-mute-tid="${W.id}" title="${st.muted?'取消静音':'静音当前标签'}">${svg(st.muted?'volume-x':'volume-2',11)}</button>`:'';
      const closeHTML=hasMulti?`<button class="pill-x" data-close-tid="${W.id}" title="关闭当前标签 (${api?.platform==='win32'?'Ctrl+W':'⌘W'})">×</button>`:'';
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
      if(tab.id!==W.id&&tab.title&&tst.title&&tab.title!==tst.title&&!tst.loading)tab.unread=true;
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
    el.querySelector('.progress i').style.width=st.loading?'74%':'0';
  });
  renderDock();
}
const cachedExtBySite=new Map();
async function refreshAllPinnedExtBars(){
  cachedExtBySite.clear();
  const webWins=[...windows.values()].filter(W=>W.kind==='web');
  await Promise.all(webWins.map(W=>renderPinnedExtBarForWin(W)));
}
async function renderPinnedExtBarForWin(W,list){
  const box=W?.el?.querySelector('.wt-ext-pins');if(!box)return;
  const sk=W.siteKey||hostKeyOf(W.url)||'';
  const render=(arr)=>{
    const pinned=(arr||[]).filter(x=>x.pinned&&(x.popupUrl||x.optionsUrl));
    box.innerHTML=pinned.map(x=>{const sic=/^(?:data:image\/|chrome-extension:\/\/|https?:\/\/)/i.test(String(x.icon||''))?esc(x.icon):'';return `<button class="tbtn wt-ext-pin" data-ext-id="${esc(x.id)}" data-ext-url="${esc(x.popupUrl||x.optionsUrl)}" title="${esc(x.name)}">${sic?`<img src="${sic}">`:svg('puzzle',14)}</button>`;}).join('');
    box.querySelectorAll('.wt-ext-pin').forEach(btn=>{
      btn.onclick=async e=>{
        e.stopPropagation();
        if(W.popMode)closeWinPop(W);
        const r=btn.getBoundingClientRect();
        await api.openExtPopup({winId:W.id,extId:btn.dataset.extId,url:btn.dataset.extUrl,anchor:{x:r.left,y:r.top,width:r.width,height:r.height}}).catch(()=>{});
      };
    });
  };
  if(list){cachedExtBySite.set(sk,list);render(list);return;}
  if(cachedExtBySite.has(sk)){render(cachedExtBySite.get(sk));return;}
  const arr=await api.listExtensions(sk).catch(()=>[]);
  cachedExtBySite.set(sk,arr||[]);
  if(W.el?.isConnected)render(arr||[]);
}
document.addEventListener('pointerdown',e=>{
  if(!e.target.closest('.wt-ext-pin,.wt-ext,#muse-onboard-bubble,#muse-wiz-wrap'))api.closeExtPopup?.();
  windows.forEach(W=>{
    if(W.kind==='web'&&W.el.querySelector('.sitepill.open')&&!e.target.closest('.sitepill'))expandAddr(W,false);
    if(W.kind==='web'&&W.popMode&&!e.target.closest('.wpop,.wt-zoom,.wt-ext,.wt-prefs'))closeWinPop(W);
  });
});

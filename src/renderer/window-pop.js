// Window popovers, address bar expansion, bookmark starring, and pinned extension bar
async function refreshPillIp(W){
  const pill=W.el.querySelector('.sitepill');
  const ipBtn=pill?.querySelector('.dyn-ip'),ipVal=pill?.querySelector('.ip-val');
  if(!ipBtn||!ipVal)return;
  const st=winState.find(x=>x.id===W.id);
  const url=st?.url||W.url||'';
  if(!url||url.startsWith('about:')){
    ipBtn.className='dyn-ip err';ipBtn.dataset.ip='';ipVal.textContent=t('winPop.ip.none');return;
  }
  ipBtn.className='dyn-ip loading';ipVal.textContent=t('winPop.ip.resolving');
  const info=await api.resolveHostIp(url).catch(()=>null);
  if(!ipBtn.isConnected)return;
  if(info&&info.ip){
    ipBtn.className='dyn-ip';
    ipBtn.dataset.ip=info.ip;
    ipBtn.title=t('winPop.ip.copyTitle',{host:info.host,protocol:info.protocol});
    ipVal.textContent=info.ip;
  }else{
    ipBtn.className='dyn-ip err';ipBtn.dataset.ip='';ipVal.textContent=t('winPop.ip.unresolved');
  }
}
let activeAddrAc=null;
function buildAddrSuggestions(rawQuery,currentUrl=''){
  const q=String(rawQuery||'').trim().toLowerCase();
  const curNorm=normalizeBookmarkUrl(currentUrl);
  const byNorm=new Map();
  const addItem=(item)=>{
    if(!item?.url||!/^https?:\/\//i.test(item.url))return;
    const norm=normalizeBookmarkUrl(item.url);
    if(!norm)return;
    if(!q&&curNorm&&norm===curNorm)return;
    const prev=byNorm.get(norm);
    if(prev){
      if(item.kind==='bm')prev.kind='bm';
      if(item.title&&(!prev.title||prev.title===prev.host))prev.title=item.title;
      if((item.at||0)>(prev.at||0))prev.at=item.at;
      return;
    }
    let host='';
    try{host=new URL(item.url).hostname.replace(/^www\./i,'')}catch{}
    byNorm.set(norm,{title:String(item.title||host||item.url),url:item.url,host,kind:item.kind,at:Number(item.at)||0});
  };
  (store?.bookmarks||[]).forEach(b=>{
    if(b&&!b.private&&b.url)addItem({title:b.title,url:b.url,kind:'bm',at:b.addedAt||0});
  });
  const isPriv=typeof isPrivateHistoryUrl==='function'?isPrivateHistoryUrl:()=>false;
  (store?.history||[]).forEach(h=>{
    if(h&&h.url&&!isPriv(h.url))addItem({title:h.title,url:h.url,kind:'hist',at:h.at||h.time||0});
  });
  const scored=[];
  const now=Date.now();
  for(const it of byNorm.values()){
    const hostL=it.host.toLowerCase(),titleL=it.title.toLowerCase(),urlL=it.url.toLowerCase();
    let score=0;
    if(!q){
      score=(it.kind==='bm'?20:10)+(it.at?Math.min(18,18/(1+Math.max(0,now-it.at)/86400000)):0);
    }else{
      if(hostL.startsWith(q))score+=120;
      else if(titleL.startsWith(q))score+=92;
      else if(urlL.startsWith(q))score+=80;
      else if(hostL.includes(q))score+=64;
      else if(titleL.includes(q))score+=48;
      else if(urlL.includes(q))score+=32;
      else continue;
      if(it.kind==='bm')score+=18;
      if(it.at)score+=Math.min(12,12/(1+Math.max(0,now-it.at)/86400000));
    }
    scored.push({...it,score});
  }
  scored.sort((a,b)=>(b.score-a.score)||(b.at-a.at));
  return scored.slice(0,8);
}
function repositionAddrAutocomplete(){
  const drop=$('#sh-drop');
  if(!drop||!drop.classList.contains('show')||drop.dataset.mode!=='addr')return;
  const ctx=activeAddrAc;
  if(!ctx||!ctx.pill?.isConnected||!ctx.pill.classList.contains('open')){closeAddrAutocomplete();return}
  const r=ctx.pill.getBoundingClientRect();
  if(r.width<=0||r.height<=0){closeAddrAutocomplete();return}
  const maxW=Math.max(240,innerWidth-16);
  const w=Math.min(maxW,Math.max(300,Math.round(r.width)));
  const left=Math.max(8,Math.min(innerWidth-w-8,Math.round(r.left)));
  const top=Math.max(44,Math.min(innerHeight-160,Math.round(r.bottom+8)));
  drop.style.left=left+'px';
  drop.style.top=top+'px';
  drop.style.width=w+'px';
  drop.style.maxHeight=Math.max(140,innerHeight-top-16)+'px';
}
function closeAddrAutocomplete(W){
  if(W&&activeAddrAc&&activeAddrAc.W!==W)return;
  const drop=$('#sh-drop');
  activeAddrAc=null;
  if(drop&&drop.dataset.mode==='addr'){
    drop.dataset.mode='';
    drop.classList.remove('show','addr-ac');
    drop.style.maxHeight='';
    layoutViews();
  }
}
function syncAddrAcActive(){
  const drop=$('#sh-drop');
  if(!drop||!activeAddrAc)return;
  drop.querySelectorAll('.addr-ac-row').forEach((el,i)=>el.classList.toggle('on',i===activeAddrAc.idx));
  drop.querySelector('.addr-ac-row.on')?.scrollIntoView({block:'nearest'});
}
function openAddrAutocomplete(W,rawQuery){
  const drop=$('#sh-drop'),pill=W?.el?.querySelector('.sitepill'),addr=pill?.querySelector('.addr');
  if(!drop||!pill||!addr||!pill.classList.contains('open'))return;
  const st=winState.find(x=>x.id===W.id);
  const curUrl=st?.url||W.url||'';
  const q=rawQuery!==undefined?rawQuery:addr.value;
  const items=buildAddrSuggestions(q,curUrl);
  if(!items.length){closeAddrAutocomplete(W);return}
  activeAddrAc={W,pill,addr,items,idx:-1};
  drop.dataset.mode='addr';
  drop.classList.add('addr-ac');
  const trimmed=String(q||'').trim();
  drop.innerHTML=`
    <div class="sh-hd"><span>${esc(trimmed?t('winPop.addrAc.hdMatch'):t('winPop.addrAc.hdRecent'))}</span></div>
    <div class="sh-list addr-ac-list">${items.map((it,i)=>{
      const dispUrl=it.url.replace(/^https?:\/\//i,'').replace(/\/$/,'');
      return `<div class="addr-ac-row" data-aci="${i}">
        ${tileHTML(it.title,it.url,null,'addr-ac-ic')}
        <div class="addr-ac-meta">
          <div class="addr-ac-t">${esc(it.title)}</div>
          <div class="addr-ac-u">${esc(dispUrl)}</div>
        </div>
        <span class="addr-ac-tag ${it.kind==='bm'?'bm':'hist'}">${esc(it.kind==='bm'?t('winPop.addrAc.bm'):t('winPop.addrAc.hist'))}</span>
      </div>`;
    }).join('')}</div>
    <div class="addr-ac-foot"><span><kbd>↑↓</kbd> ${esc(t('winPop.addrAc.hintNav'))}</span><span><kbd>Tab</kbd> ${esc(t('winPop.addrAc.hintFill'))}</span><span><kbd>↵</kbd> ${esc(t('winPop.addrAc.hintGo'))}</span></div>`;
  hydrateIcons(drop);
  drop.classList.add('show');
  repositionAddrAutocomplete();
  layoutViews();
  drop.querySelectorAll('.addr-ac-row').forEach(row=>{
    row.onmouseenter=()=>{if(!activeAddrAc)return;activeAddrAc.idx=+row.dataset.aci;syncAddrAcActive()};
    row.onpointerdown=e=>e.preventDefault();
    row.onclick=e=>{
      e.stopPropagation();
      const it=activeAddrAc?.items?.[+row.dataset.aci];
      if(!it)return;
      addr.value=it.url;
      closeAddrAutocomplete(W);
      expandAddr(W,false);
      api.nav(W.id,it.url);
    };
  });
}
function wireAddrAutocomplete(W,pill){
  if(pill._acWired)return;
  pill._acWired=true;
  const addr=pill.querySelector('.addr');
  if(!addr)return;
  const isAddrIme=attachImeGuard(addr);
  let acDebounce=null;
  addr.addEventListener('input',()=>{
    clearTimeout(acDebounce);
    acDebounce=setTimeout(()=>{
      if(pill.classList.contains('open'))openAddrAutocomplete(W,addr.value);
    },55);
  });
  pill.addEventListener('keydown',e=>{
    if(e.target!==addr)return;
    if(e.isComposing||e.keyCode===229||isAddrIme(e))return;
    const drop=$('#sh-drop');
    const isOpen=!!(drop?.classList.contains('show')&&drop.dataset.mode==='addr'&&activeAddrAc?.W===W);
    if(e.key==='ArrowDown'){
      e.preventDefault();e.stopImmediatePropagation();
      if(!isOpen){openAddrAutocomplete(W,addr.value);if(activeAddrAc?.items?.length){activeAddrAc.idx=0;syncAddrAcActive();}return}
      const len=activeAddrAc.items.length;
      if(len){activeAddrAc.idx=(activeAddrAc.idx+1)%len;syncAddrAcActive();}
    }else if(e.key==='ArrowUp'){
      if(!isOpen)return;
      e.preventDefault();e.stopImmediatePropagation();
      const len=activeAddrAc.items.length;
      if(len){activeAddrAc.idx=(activeAddrAc.idx-1+len)%len;syncAddrAcActive();}
    }else if(e.key==='Tab'&&isOpen){
      const it=activeAddrAc.items[activeAddrAc.idx>=0?activeAddrAc.idx:0];
      if(!it)return;
      e.preventDefault();e.stopImmediatePropagation();
      addr.value=it.url;
      addr.setSelectionRange(addr.value.length,addr.value.length);
      openAddrAutocomplete(W,addr.value);
    }else if(e.key==='Enter'&&isOpen&&activeAddrAc.idx>=0){
      const it=activeAddrAc.items[activeAddrAc.idx];
      if(!it)return;
      e.preventDefault();e.stopImmediatePropagation();
      addr.value=it.url;
      closeAddrAutocomplete(W);
      expandAddr(W,false);
      api.nav(W.id,it.url);
    }else if(e.key==='Escape'&&isOpen){
      e.preventDefault();e.stopImmediatePropagation();
      closeAddrAutocomplete(W);
    }
  },true);
}
function expandAddr(W,show,focusInput=false){
  const pill=W.el.querySelector('.sitepill');if(!pill)return;
  const isOpen=pill.classList.contains('open');
  const on=show!==undefined?show:!isOpen;
  if(on===isOpen){
    if(on&&focusInput){
      wireAddrAutocomplete(W,pill);
      const a=pill.querySelector('.addr');a.focus();a.select();
      openAddrAutocomplete(W,'');
    }
    return;
  }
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
    wireAddrAutocomplete(W,pill);
    const actTab=W.el.querySelector('.tab-strip .bg-tab.active');
    const w0=pill.offsetWidth||actTab?.offsetWidth||200;
    W._compactW=w0;
    const targetW=Math.round(Math.min(580,Math.max(360,W.el.offsetWidth-180)));
    pill.classList.add('open');
    refreshPillIp(W);
    requestAnimationFrame(()=>pill.classList.add('ready'));
    runWidthTransition(Math.max(120,w0),targetW,()=>{
      if(pill.classList.contains('open'))repositionAddrAutocomplete();
    });
    if(focusInput){
      const a=pill.querySelector('.addr');
      setTimeout(()=>{
        if(!pill.classList.contains('open'))return;
        a.focus();a.select();
        openAddrAutocomplete(W,'');
      },40);
    }
  }else{
    closeAddrAutocomplete(W);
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
    target.el.querySelectorAll('.wt-zoom,.wt-ext,.wt-prefs,.wt-overflow,.tab-ov-btn').forEach(b=>b.classList.remove('on'));
    if((target.focusMode||target.fullscreen)&&target.el.classList.contains('focus-reveal')){
      if(typeof cancelFocusBarAnim==='function')cancelFocusBarAnim(target);
      target.el.classList.remove('focus-reveal');
      layoutViews();
    }
  }
  if(!W||W===activePopWin){activePopWin=null;api.closePop()}
}
async function openWinPop(W,mode){
  api.closeExtPopup?.();
  if(W.popMode===mode){closeWinPop(W);return}
  if(activePopWin&&activePopWin!==W)closeWinPop(activePopWin);
  if(W.el.querySelector('.sitepill.open'))expandAddr(W,false);
  W.popMode=mode;activePopWin=W;
  W.el.querySelectorAll('.wt-zoom,.wt-ext,.wt-prefs,.wt-overflow,.tab-ov-btn').forEach(b=>b.classList.remove('on'));
  W.el.querySelector(mode==='tabs'?'.tab-ov-btn':'.wt-'+mode)?.classList.add('on');
  await renderWinPop(W);
}
async function renderWinPop(W){
  if(!W||!W.popMode||!W.el.isConnected)return;
  const st=winState.find(x=>x.id===W.id)||{};
  const pref=st.pref||{zoom:1,autoFit:true,rememberLastUrl:false,muted:false,browseMode:'desktop',extensions:{}};
  const siteLabel=st.siteKey||hostKeyOf(st.url||W.url)||t('winPop.currentPage');
  const curZoomPct=Math.round((st.effectiveZoom||st.zoom||1)*100);
  const wid=W.id;
  const ic=n=>`<span class="ic">${svg(n,15)}</span>`;
  let html='',h=220;
  if(W.popMode==='zoom'){
    h=196;
    const presets=[75,100,125,150];
    html=`
      <div class="hd"><b>${esc(t('winPop.zoom.title'))}</b><span>${esc(siteLabel)}</span></div>
      <div class="zbox">
        <a class="zstep" href="perch-pop://zoom?id=${wid}&k=out">−</a>
        <input class="zpill-in" data-id="${wid}" data-cur="${curZoomPct}" value="${curZoomPct}%" title="${esc(t('winPop.zoom.inputTitle'))}">
        <a class="zstep" href="perch-pop://zoom?id=${wid}&k=in">+</a>
      </div>
      <div class="zpresets">
        ${presets.map(p=>`<a class="${curZoomPct===p?'on':''}" href="perch-pop://zoom?id=${wid}&k=${p===100?'reset':'set'}&v=${p}">${p}%</a>`).join('')}
      </div>
      <div class="div"></div>
      <div class="row" title="${esc(t('winPop.zoom.autoFitTitle'))}">
        <div class="rl">${ic('maximize')}<span>${esc(t('winPop.zoom.autoFit'))}</span></div>
        <a class="sw ${pref.autoFit!==false?'on':''}" href="perch-pop://pref?id=${wid}&k=autoFit&v=${pref.autoFit!==false?'0':'1'}"><i></i></a>
      </div>`;
  } else if(W.popMode==='ext'){
    const aiBlocked=isAiContainerWin(W)&&store?.settings?.extAllowInAiContainer!==true;
    const incogWin=isIncogWin(W);
    const sk=W.siteKey||hostKeyOf(W.url);
    const [chromeExts,sidePanelExts]=aiBlocked?[[],[]]:await Promise.all([
      api.listExtensions(sk).catch(()=>[]),
      api.listSidePanelExts?.().catch(()=>[]),
    ]);
    const sidePanelMap=new Map((sidePanelExts||[]).map(s=>[s.id,s]));
    const activeExts=aiBlocked?[]:(chromeExts||[]).filter(x=>x.enabled!==false&&x.activeOnSite!==false&&(!incogWin||x.allowIncognito===true));
    h=Math.min(540,Math.max(142,102+Math.max(1,activeExts.length)*40));
    html=`
      <div class="hd"><b>${esc(t('winPop.ext.title'))}</b><span>${esc(siteLabel)}</span></div>
      ${activeExts.length?activeExts.map(x=>{
        const spInfo=sidePanelMap.get(x.id);
        const clickUrl=x.popupUrl||(x.hasAction?'':(x.optionsUrl||spInfo?.sidePanelUrl||''));
        const canActivate=Boolean(x.popupUrl||x.hasAction||x.optionsUrl||spInfo?.sidePanelUrl);
        const showSidePanel=Boolean(spInfo&&x.hasSidePanel===true&&x.sidePanelEnabled===true&&spInfo.sidePanelEnabled===true);
        const actState=(window._extActionState?.byWin?.[wid]?.[x.id])||(window._extActionState?.global?.[x.id])||null;
        const iconSrc=actState?.icon||x.icon||'';
        const safeExtIcon=/^(?:data:image\/|chrome-extension:\/\/|https?:\/\/)/i.test(String(iconSrc))?esc(iconSrc):'';
        const extIc=safeExtIcon?`<img src="${safeExtIcon}" style="width:18px;height:18px;border-radius:5px;object-fit:contain;flex:none">`:ic('puzzle');
        const badgePill=actState?.text?`<span style="height:16px;min-width:16px;padding:0 5px;border-radius:999px;font-size:10px;font-weight:700;line-height:16px;text-align:center;flex:none;background:${esc(actState.color||'#d93025')};color:${esc(actState.textColor||'#ffffff')}">${esc(String(actState.text).slice(0,4))}</span>`:'';
        const spBtn=showSidePanel?`<a href="perch-pop://opensidepanel?id=${wid}&k=${encodeURIComponent(x.id)}" title="${esc(t('winPop.ext.openSidePanelTitle'))}" style="height:22px;padding:0 7px;border-radius:6px;display:inline-flex;align-items:center;gap:3px;flex:none;text-decoration:none;font-size:11px;font-weight:600;color:#007aff;background:rgba(0,122,255,.12);white-space:nowrap">${esc(t('winPop.ext.openSidePanel'))}</a>`:'';
        const pinBtn=canActivate?`<a href="perch-pop://pinext?id=${wid}&k=${encodeURIComponent(x.id)}" title="${esc(x.pinned?t('winPop.ext.unpinTitle'):t('winPop.ext.pinTitle'))}" style="width:24px;height:24px;border-radius:7px;display:inline-flex;align-items:center;justify-content:center;flex:none;color:${x.pinned?'#007aff':'inherit'};opacity:${x.pinned?'1':'.45'};background:${x.pinned?'rgba(0,122,255,.12)':'transparent'}">${svg('pin',13)}</a>`:'';
        if(canActivate){
          const actionHint=x.hasAction&&!x.popupUrl?t('winPop.ext.clickRun'):t('winPop.ext.clickPopup');
          return `<div class="row" style="padding-right:4px" title="v${esc(x.version)} · ${esc(actionHint)}"><a class="rl" style="text-decoration:none;color:inherit;cursor:pointer;min-width:0;overflow:hidden" href="perch-pop://openext?id=${wid}&k=${encodeURIComponent(x.id)}&v=${encodeURIComponent(clickUrl)}">${extIc}<span style="white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(x.name)}</span></a><span style="display:inline-flex;align-items:center;gap:4px;flex:none">${badgePill}${spBtn}${pinBtn}</span></div>`;
        }
        return `<a class="row act" href="perch-pop://mgrext?id=${wid}" title="v${esc(x.version)} · ${esc(t('winPop.ext.bgActive'))}"><span class="rl" style="min-width:0;overflow:hidden">${extIc}<span style="white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(x.name)}</span></span><span style="opacity:.55;font-size:11.5px;flex:none">${esc(t('winPop.ext.manageArrow'))}</span></a>`;
      }).join(''):`<div class="row" style="opacity:.62;justify-content:center;font-size:12px">${esc(aiBlocked?t('winPop.ext.emptyAi'):(incogWin?t('winPop.ext.emptyIncog'):t('winPop.ext.emptySite')))}</div>`}
      <div style="padding-top:6px;display:flex;gap:6px"><a class="btn" style="flex:1" href="perch-pop://loadext?id=${wid}">${svg('plus',14)}${esc(t('winPop.ext.loadLocal'))}</a><a class="btn" style="flex:1" href="perch-pop://mgrext?id=${wid}">${esc(t('winPop.ext.manageBtn'))}</a></div>`;
  } else if(W.popMode==='prefs'){
    const bm=(pref.browseMode&&pref.browseMode!=='incognito')?pref.browseMode:'desktop';
    const isIncog=!!pref.incognito;
    h=540;
    const focusShortcut=api?.platform==='win32'?'Ctrl+Shift+F':'⇧⌘F';
    html=`
      <div class="hd"><b>${esc(t('winPop.prefs.title'))}</b><span>${esc(siteLabel)}</span></div>
      <div class="seg">
        <a class="${bm==='auto'?'on':''}" href="perch-pop://mode?id=${wid}&v=auto">${svg('sliders-horizontal',12)}${esc(t('winPop.prefs.modeAuto'))}</a>
        <a class="${bm==='desktop'?'on':''}" href="perch-pop://mode?id=${wid}&v=desktop">${svg('monitor',12)}${esc(t('winPop.prefs.modeDesktop'))}</a>
        <a class="${bm==='mobile'?'on':''}" href="perch-pop://mode?id=${wid}&v=mobile">${svg('smartphone',12)}${esc(t('winPop.prefs.modeMobile'))}</a>
        <a class="${bm==='reader'?'on':''}" href="perch-pop://mode?id=${wid}&v=reader">${svg('book-open',12)}${esc(t('winPop.prefs.modeReader'))}</a>
      </div>
      <div class="div"></div>
      <div class="zbox" style="margin-bottom:4px">
        <a class="zstep" href="perch-pop://zoom?id=${wid}&k=out">−</a>
        <input class="zpill-in" data-id="${wid}" data-cur="${curZoomPct}" value="${curZoomPct}%" title="${esc(t('winPop.zoom.inputTitle'))}">
        <a class="zstep" href="perch-pop://zoom?id=${wid}&k=in">+</a>
      </div>
      <div class="row" title="${esc(t('winPop.zoom.autoFitTitle'))}">
        <div class="rl">${ic('maximize')}<span>${esc(t('winPop.zoom.autoFit'))}</span></div>
        <a class="sw ${pref.autoFit!==false?'on':''}" href="perch-pop://pref?id=${wid}&k=autoFit&v=${pref.autoFit!==false?'0':'1'}"><i></i></a>
      </div>
      <div class="row" title="${esc(t('winPop.prefs.pinTitle'))}">
        <div class="rl">${ic('pin')}<span>${esc(t('winPop.prefs.pin'))}</span></div>
        <a class="sw ${W.pinned?'on':''}" href="perch-pop://cmd?id=${wid}&k=pin"><i></i></a>
      </div>
      <div class="row" title="${esc(t('winPop.prefs.incognitoTitle'))}">
        <div class="rl">${ic('shield')}<span>${esc(t('winPop.prefs.incognito'))}</span></div>
        <a class="sw ${isIncog?'on':''}" href="perch-pop://pref?id=${wid}&k=incognito&v=${isIncog?'0':'1'}"><i></i></a>
      </div>
      <div class="div"></div>
      <div class="row" title="${esc(t('winPop.prefs.rememberTitle'))}">
        <div class="rl">${ic('history')}<span>${esc(t('winPop.prefs.remember'))}</span></div>
        <a class="sw ${pref.rememberLastUrl?'on':''}" href="perch-pop://pref?id=${wid}&k=rememberLastUrl&v=${pref.rememberLastUrl?'0':'1'}"><i></i></a>
      </div>
      <div class="row" title="${esc(t('winPop.prefs.mutedTitle'))}">
        <div class="rl">${ic('volume-x')}<span>${esc(t('winPop.prefs.muted'))}</span></div>
        <a class="sw ${pref.muted?'on':''}" href="perch-pop://pref?id=${wid}&k=muted&v=${pref.muted?'0':'1'}"><i></i></a>
      </div>
      <div class="row" title="${esc(t('winPop.prefs.focusTitle',{shortcut:focusShortcut}))}">
        <div class="rl">${ic('eye-off')}<span>${esc(t('winPop.prefs.focus'))}</span></div>
        <a class="sw ${W.focusMode?'on':''}" href="perch-pop://cmd?id=${wid}&k=focusmode"><i></i></a>
      </div>
      <div class="div"></div>
      <a class="row act" href="perch-pop://cmd?id=${wid}&k=print"><span class="rl">${ic('printer')}<span>${esc(t('winPop.prefs.print'))}</span></span><span style="opacity:.5;font-size:11.5px">${api?.platform==='win32'?'Ctrl+P':'⌘P'}</span></a>
      <a class="row act" href="perch-pop://cmd?id=${wid}&k=pdf"><span class="rl">${ic('file-text')}<span>${esc(t('winPop.prefs.pdf'))}</span></span></a>
      <a class="row act" href="perch-pop://cmd?id=${wid}&k=html"><span class="rl">${ic('file-code')}<span>${esc(t('winPop.prefs.html'))}</span></span></a>
      <a class="row act" href="perch-pop://cmd?id=${wid}&k=cast"><span class="rl">${ic('cast')}<span>${esc(t('winPop.prefs.cast'))}</span></span></a>
      <a class="row act" href="perch-pop://cmd?id=${wid}&k=share"><span class="rl">${ic('share-2')}<span>${esc(t('winPop.prefs.share'))}</span></span></a>
      <div class="div"></div>
      <a class="row act" href="perch-pop://cmd?id=${wid}&k=find"><span class="rl">${ic('search')}<span>${esc(t('winPop.prefs.find'))}</span></span><span style="opacity:.5;font-size:11.5px">${api?.platform==='win32'?'Ctrl+F':'⌘F'}</span></a>
      <a class="row act" href="perch-pop://cmd?id=${wid}&k=devtools"><span class="rl">${ic('code-2')}<span>${esc(t('winPop.prefs.devtools'))}</span></span></a>
      <div class="div" style="margin:8px 2px 6px"></div>
      <a class="row act danger" style="margin-top:2px" href="perch-pop://cmd?id=${wid}&k=reset"><span class="rl">${ic('rotate-ccw')}<span>${esc(t('winPop.prefs.reset'))}</span></span></a>`;
  } else if(W.popMode==='overflow'){
    const ovItems=Array.isArray(W._overflowItems)?W._overflowItems:[];
    const rows=[];
    for(const it of ovItems){
      if(it.type==='ext-pin'){
        const safeIc=/^(?:data:image\/|chrome-extension:\/\/|https?:\/\/)/i.test(String(it.icon||''))?esc(it.icon):'';
        const extIc=safeIc?`<img src="${safeIc}" style="width:17px;height:17px;border-radius:4px;object-fit:contain;flex:none">`:ic('puzzle');
        const bdg=it.badge?`<span style="height:16px;min-width:16px;padding:0 5px;border-radius:999px;font-size:10px;font-weight:700;line-height:16px;background:#d93025;color:#fff">${esc(it.badge)}</span>`:'';
        rows.push(`<a class="row act" href="perch-pop://openext?id=${wid}&k=${encodeURIComponent(it.extId)}&v=${encodeURIComponent(it.extUrl)}"><span class="rl" style="min-width:0;overflow:hidden">${extIc}<span style="white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(it.name)}</span></span>${bdg}</a>`);
      } else if(it.type==='zoom'){
        rows.push(`<a class="row act" href="perch-pop://openpop?id=${wid}&k=zoom"><span class="rl">${ic('search')}<span>${esc(t('winPop.zoom.title'))}</span></span><span style="opacity:.65;font-size:12px;font-weight:600">${curZoomPct}%</span></a>`);
      } else if(it.type==='incog'){
        rows.push(`<a class="row act" href="perch-pop://pref?id=${wid}&k=incognito&v=${pref.incognito?'0':'1'}"><span class="rl">${ic('shield')}<span>${esc(t('win.tb.incognitoBtn'))}</span></span><span style="color:#7c3aed;font-size:11.5px;font-weight:600">ON</span></a>`);
      } else if(it.type==='focus'){
        rows.push(`<a class="row act" href="perch-pop://cmd?id=${wid}&k=focusmode"><span class="rl">${ic('eye-off')}<span>${esc(t('winPop.prefs.focus'))}</span></span></a>`);
      } else if(it.type==='pin'){
        rows.push(`<a class="row act" href="perch-pop://cmd?id=${wid}&k=pin"><span class="rl">${ic('pin')}<span>${esc(t('win.tb.unpinTitle'))}</span></span></a>`);
      } else if(it.type==='cws'){
        rows.push(`<a class="row act" href="perch-pop://cmd?id=${wid}&k=cwsinstall"><span class="rl">${ic('download')}<span>${esc(t('win.tb.cwsInstall'))}</span></span></a>`);
      } else if(it.type==='ext'){
        rows.push(`<a class="row act" href="perch-pop://openpop?id=${wid}&k=ext"><span class="rl">${ic('blocks')}<span>${esc(t('win.tb.extensions'))}</span></span></a>`);
      } else if(it.type==='star'){
        rows.push(`<a class="row act" href="perch-pop://cmd?id=${wid}&k=star"><span class="rl">${ic('star')}<span>${esc(t('win.tb.starTitle',{key:''}).replace(/\s*\(\)\s*$/,''))}</span></span></a>`);
      } else if(it.type==='reload'){
        rows.push(`<a class="row act" href="perch-pop://cmd?id=${wid}&k=reload"><span class="rl">${ic('rotate-cw')}<span>${esc(t('win.tb.reloadTitle',{key:''}).replace(/\s*\(\)\s*$/,''))}</span></span></a>`);
      } else if(it.type==='prefs'){
        rows.push(`<a class="row act" href="perch-pop://openpop?id=${wid}&k=prefs"><span class="rl">${ic('tune')}<span>${esc(t('win.tb.sitePrefs'))}</span></span></a>`);
      }
    }
    h=Math.min(480,Math.max(104,58+Math.max(1,rows.length)*38));
    html=`<div class="hd"><b>${esc(t('win.tb.moreTools'))}</b><span>${esc(siteLabel)}</span></div>${rows.join('')}`;
  } else if(W.popMode==='tabs'){
    const tabs=W.tabs||[];
    const rows=tabs.map(tab=>{
      const tst=winState.find(x=>x.id===tab.id);
      const isAct=tab.id===W.id;
      const tTitle=tst?.title||tab.title||t('win.tab.newTab');
      const fav=tst?.favicon||tab.favicon||'';
      const icHtml=fav?`<img src="${esc(fav)}" style="width:15px;height:15px;border-radius:3px;object-fit:contain;flex:none">`:`<span class="ic">${svg('globe',14)}</span>`;
      const actStyle=isAct?'background:rgba(0,122,255,.11);font-weight:600':'';
      return `<div class="row" style="padding:0 6px 0 0;gap:4px;${actStyle}">
        <a class="row act" style="flex:1;min-width:0;margin:0;padding:8px 8px 8px 10px;background:transparent" href="perch-pop://tabswitch?id=${wid}&k=${tab.id}"><span class="rl" style="min-width:0">${icHtml}<span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(tTitle)}</span></span></a>
        <a href="perch-pop://tabclose?id=${wid}&k=${tab.id}" title="${esc(t('win.tab.closeTab'))}" style="width:22px;height:22px;border-radius:50%;display:inline-flex;align-items:center;justify-content:center;color:inherit;opacity:.6;text-decoration:none;flex:none;font-size:15px">×</a>
      </div>`;
    });
    h=Math.min(440,Math.max(108,58+Math.max(1,rows.length)*40));
    html=`<div class="hd"><b>${esc(t('win.tab.tabsPopTitle'))}</b><span>${esc(t('win.tab.tabsPopCount',{count:tabs.length}))}</span></div>${rows.join('')}`;
  }
  const r=W.el.getBoundingClientRect();
  const w=W.popMode==='prefs'?324:(W.popMode==='overflow'?256:(W.popMode==='tabs'?272:304));
  let x=Math.max(8,Math.min(innerWidth-w-8,r.right-w-8));
  if(W.popMode==='tabs'){
    const ovEl=W.el.querySelector('.tab-ov-btn');
    if(ovEl){
      const br=ovEl.getBoundingClientRect();
      x=Math.max(8,Math.min(innerWidth-w-8,Math.round(br.left)));
    }
  }
  const y=Math.max(44,Math.min(innerHeight-200,r.top+44));
  const winAvailH=Math.round(r.bottom-y-10);
  const screenAvailH=Math.round(innerHeight-y-12);
  const maxH=Math.max(160,Math.min(screenAvailH,winAvailH>160?winAvailH:screenAvailH));
  if(typeof translateDOM==='function'&&(typeof getEffectiveUILanguage==='function'?getEffectiveUILanguage():(store?.settings?.language||'zh-CN'))!=='zh-CN'){
    const tmp=document.createElement('div');
    tmp.innerHTML=html;
    translateDOM(tmp);
    html=tmp.innerHTML;
  }
  api.openPop({html,bounds:{x,y,width:w,height:Math.min(h,maxH),maxHeight:maxH}});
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
    if(k==='incognito'){W.incognito=v==='1';renderPinnedExtBarForWin(W);toast(v==='1'?t('winPop.toast.incognitoOn'):t('winPop.toast.incognitoOff'));}
    renderWinPop(W);
  } else if(act==='mode'){
    const next=await api.setSitePref(W.id,{browseMode:v});
    syncLocalPref(next||{browseMode:v});
    toast(v==='auto'?t('winPop.toast.modeAuto'):v==='mobile'?t('winPop.toast.modeMobile'):v==='reader'?t('winPop.toast.modeReader'):t('winPop.toast.modeDesktop'));
    renderWinPop(W);
  } else if(act==='proxy'){
    const next=await api.setSitePref(W.id,{proxyMode:v});
    syncLocalPref(next||{proxyMode:v});
    toast(v==='direct'?t('winPop.toast.proxyDirect'):v==='proxy'?t('winPop.toast.proxyProxy'):t('winPop.toast.proxyAuto'));
    renderWinPop(W);
  } else if(act==='ext'){
    const next=await api.setSitePref(W.id,{extensions:{[k]:v==='1'}});
    syncLocalPref(next);
    renderWinPop(W);
  } else if(act==='loadext'){
    const r=await api.loadExtensionDir();
    if(r?.ok){toast(t('winPop.toast.extLoaded',{name:r.name}));renderWinPop(W)}
    else if(r?.error)toast(t('winPop.toast.extLoadFail',{error:r.error}));
  } else if(act==='pinext'){
    const sk=W.siteKey||hostKeyOf(W.url);
    const r=await api.togglePinExtension(k||'',sk).catch(()=>null);
    if(r?.ok){
      if(sk){store.sitePrefs=store.sitePrefs||{};store.sitePrefs[sk]={...(store.sitePrefs[sk]||{}),pinnedExtensions:r.pinnedExtensions};}
      toast(r.pinned?t('winPop.toast.extPinned',{site:sk||t('winPop.currentWindow')}):t('winPop.toast.extUnpinned'));
      refreshAllPinnedExtBars();
      setTimeout(()=>renderWinPop(W),60);
    }
  } else if(act==='openext'){
    const btnRect=W.el.querySelector('.wt-ext')?.getBoundingClientRect();
    const anchor=btnRect?{x:btnRect.left,y:btnRect.top,width:btnRect.width,height:btnRect.height}:null;
    closeWinPop(W);
    await new Promise(r=>setTimeout(r,20));
    if(!W.el?.isConnected)return;
    const extId=k||'',extUrl=v||'';
    const res=await api.openExtPopup({winId:W.id,extId,url:extUrl,anchor}).catch(()=>null);
    if(!res?.dispatchedAction&&!res?.nativePopup&&(res?.fallbackUrl||extUrl)){
      openWeb(res?.fallbackUrl||extUrl,t('winPop.ext.panelTitle'),true,null,null,true,{newWindow:true});
    }
  } else if(act==='opensidepanel'){
    closeWinPop(W);
    const res=await api.openExtSidePanel?.(k||'').catch(()=>null);
    if(res&&!res.ok)toast(t('winPop.toast.sidePanelFail',{error:res.error||''}));
  } else if(act==='openpop'){
    if(k==='zoom'||k==='ext'||k==='prefs'){openWinPop(W,k);}
  } else if(act==='tabswitch'){
    closeWinPop(W);
    const tid=Number(k);
    if(Number.isFinite(tid))switchWinTab(W,tid);
  } else if(act==='tabclose'){
    const tid=Number(k);
    if(Number.isFinite(tid))closeWinTab(W,tid);
    if((W.tabs||[]).length>1&&W.popMode==='tabs')renderWinPop(W);
    else closeWinPop(W);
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
      else if(k==='reload'){const st=winState.find(x=>x.id===W.id);st?.loading?api.stop(W.id):api.reload(W.id);}
      else if(k==='cwsinstall'){handleCwsToolbarInstall?.(W);}
      else if(k==='devtools')api.devtools(W.id);
      else if(k==='reset'){await api.resetSitePref(W.id);toast(t('winPop.toast.resetDone'))}
      else if(['print','pdf','html','cast','share'].includes(k)){
        const r=await api.winAction(W.id,k);
        if(r?.msg)toast(r.msg);
        else if(r?.error)toast(t('winPop.toast.actionFail',{error:r.error}));
      }
    }
  }
});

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
    save();renderDesktop();renderDock();syncWebWindows();toast(t('winPop.toast.unstarred'));
    return;
  }
  const bm={id:'b'+Date.now(),title:st.title||st.url,url:st.url,onDesktop:true,addedAt:Date.now()};
  if(typeof editBookmark==='function'){editBookmark(bm,true,{star:true});return;}
  store.bookmarks.push(bm);
  save();renderDesktop();renderDock();syncWebWindows();toast(t('winPop.toast.starred'));
}

async function refreshAllPinnedExtBars(){
  cachedExtBySite.clear();
  const webWins=[...windows.values()].filter(W=>W.kind==='web');
  await Promise.all(webWins.map(async W=>{
    await renderPinnedExtBarForWin(W);
    if(typeof syncCwsInstallBtn==='function')syncCwsInstallBtn(W,W.url);
  }));
}
async function syncAllExtUiState(){
  const st=await api.getStore?.().catch(()=>null);
  if(st){
    if(Array.isArray(st.trash))store.trash=st.trash;
    if(Array.isArray(st.pinnedExtensions))store.pinnedExtensions=st.pinnedExtensions;
  }
  await refreshAllPinnedExtBars();
  if(activePopWin&&activePopWin.popMode==='ext'){
    renderWinPop(activePopWin);
  }
  if(windows.has('sys:store')){
    const sb=windows.get('sys:store')?.el?.querySelector('.winbody');
    if(sb&&typeof renderStoreApp==='function')renderStoreApp(sb,false);
  }
  if(windows.has('sys:settings')&&setTab==='extensions'){
    window._refreshExtSettings?.();
  }
  if(windows.has('sys:trash')){
    fillSystem('trash',true);
  }
}
window.syncAllExtUiState=syncAllExtUiState;
if(!window._extChangedWired){
  window._extChangedWired=true;
  api.onExtChanged?.(()=>{syncAllExtUiState();});
}
window._extActionState=window._extActionState||{byWin:{},global:{}};
function applyExtActionStateForWin(W){
  const box=W?.el?.querySelector('.wt-ext-pins');if(!box)return;
  const st=window._extActionState||{byWin:{},global:{}};
  const winMap=W.id!=null?(st.byWin?.[W.id]||{}):{};
  const globalMap=st.global||{};
  box.querySelectorAll('.wt-ext-pin[data-ext-id]').forEach(btn=>{
    const extId=btn.dataset.extId;
    const info=winMap[extId]||globalMap[extId]||null;
    const badgeEl=btn.querySelector('.ext-badge');
    const txt=info?.text?String(info.text).slice(0,4):'';
    if(badgeEl){
      if(txt){
        badgeEl.textContent=txt;
        badgeEl.style.background=info.color||'#d93025';
        badgeEl.style.color=info.textColor||'#ffffff';
        badgeEl.classList.add('show');
      }else{
        badgeEl.textContent='';
        badgeEl.classList.remove('show');
      }
    }
    const imgEl=btn.querySelector('img');
    const nextIcon=info?.icon||btn.dataset.baseIcon||'';
    if(imgEl&&nextIcon&&imgEl.getAttribute('src')!==nextIcon){
      imgEl.setAttribute('src',nextIcon);
    }
    const nextTitle=info?.title||btn.dataset.baseTitle||'';
    if(nextTitle&&btn.title!==nextTitle)btn.title=nextTitle;
  });
}
function applyExtActionStateToAllWindows(){
  if(typeof windows==='undefined')return;
  windows.forEach(W=>{if(W.kind==='web'&&W.el?.isConnected)applyExtActionStateForWin(W);});
}
if(!window._extActionStateWired){
  window._extActionStateWired=true;
  api.getExtActionState?.().then(st=>{
    if(st&&typeof st==='object'){window._extActionState=st;applyExtActionStateToAllWindows();}
  }).catch(()=>{});
  api.onExtActionState?.(st=>{
    if(st&&typeof st==='object'){window._extActionState=st;applyExtActionStateToAllWindows();}
  });
}
function isAiContainerWin(W){
  if(!W)return false;
  if(W.aiManaged)return true;
  const st=typeof winState!=='undefined'?winState.find(x=>x.id===W.id):null;
  if(st?.aiManaged)return true;
  const pid=W.profileId||st?.profileId||'';
  if(!pid)return false;
  if(pid==='muse'||pid==='ai_default')return true;
  const prof=typeof findProfile==='function'?findProfile(pid):null;
  return prof?.kind==='ai';
}
function isIncogWin(W){
  if(!W)return false;
  if(W.incognito||W.el?.classList?.contains('is-incog'))return true;
  const st=typeof winState!=='undefined'?winState.find(x=>x.id===W.id):null;
  return Boolean(st?.pref?.incognito);
}
async function renderPinnedExtBarForWin(W,list){
  const box=W?.el?.querySelector('.wt-ext-pins');if(!box)return;
  if(isAiContainerWin(W)&&store?.settings?.extAllowInAiContainer!==true){
    box.innerHTML='';
    return;
  }
  const incogWin=isIncogWin(W);
  const sk=W.siteKey||hostKeyOf(W.url)||'';
  const render=(arr)=>{
    const pinned=(arr||[]).filter(x=>x.enabled!==false&&x.activeOnSite!==false&&(!incogWin||x.allowIncognito===true)&&x.pinned&&(x.popupUrl||x.hasAction||x.optionsUrl));
    box.innerHTML=pinned.map(x=>{
      const clickUrl=x.popupUrl||(x.hasAction?'':(x.optionsUrl||''));
      const sic=/^(?:data:image\/|chrome-extension:\/\/|https?:\/\/)/i.test(String(x.icon||''))?esc(x.icon):'';
      const useSidePanel=(x.hasSidePanel===true&&x.sidePanelEnabled===true)?'1':'0';
      return `<button class="tbtn wt-ext-pin" data-ext-id="${esc(x.id)}" data-ext-url="${esc(clickUrl)}" data-ext-name="${esc(x.name)}" data-side-panel="${useSidePanel}" data-base-icon="${sic}" data-base-title="${esc(x.name)}" title="${esc(x.name)}">${sic?`<img src="${sic}">`:svg('puzzle',14)}<span class="ext-badge"></span></button>`;
    }).join('');
    box.querySelectorAll('.wt-ext-pin').forEach(btn=>{
      btn.onclick=async e=>{
        e.stopPropagation();
        const r=btn.getBoundingClientRect();
        if(W.popMode){closeWinPop(W);await new Promise(r=>setTimeout(r,20));}
        if(!W.el?.isConnected)return;
        if(btn.dataset.sidePanel==='1'&&typeof api.openExtSidePanel==='function'){
          const res=await api.openExtSidePanel(btn.dataset.extId,{winId:W.id,name:btn.dataset.extName||'',forceOpen:false,toggle:true}).catch(()=>null);
          if(res&&!res.ok)toast(t('winPop.toast.sidePanelFail',{error:res.error||''}));
          return;
        }
        await api.openExtPopup({winId:W.id,extId:btn.dataset.extId,url:btn.dataset.extUrl||'',name:btn.dataset.extName||'',anchor:{x:r.left,y:r.top,width:r.width,height:r.height}}).catch(()=>{});
      };
    });
    applyExtActionStateForWin(W);
    if(typeof scheduleWinToolbarOverflow==='function')scheduleWinToolbarOverflow(W);
  };
  if(list){cachedExtBySite.set(sk,list);render(list);return;}
  if(cachedExtBySite.has(sk)){render(cachedExtBySite.get(sk));return;}
  const arr=await api.listExtensions(sk).catch(()=>[]);
  cachedExtBySite.set(sk,arr||[]);
  if(W.el?.isConnected)render(arr||[]);
}
const winLoadCtrl=new Map();
function syncWinLoadProgress(list){
  if(!Array.isArray(list)||typeof windows==='undefined')return;
  const activeIds=new Set();
  for(const st of list){
    if(!st||st.id==null)continue;
    activeIds.add(st.id);
    const W=[...windows.values()].find(w=>w.kind==='web'&&w.id===st.id);
    if(!W||!W.el?.isConnected)continue;
    const bar=W.el.querySelector('.progress');
    if(!bar)continue;
    let ctrl=winLoadCtrl.get(st.id);
    if(!ctrl){ctrl={loading:false,pct:0,timer:null,finishTimer:null};winLoadCtrl.set(st.id,ctrl);}
    const isLoading=!!st.loading;
    const hasRealPct=typeof st.loadProgress==='number'&&Number.isFinite(st.loadProgress);
    if(isLoading){
      if(ctrl.finishTimer){clearTimeout(ctrl.finishTimer);ctrl.finishTimer=null;}
      if(!ctrl.loading){
        ctrl.loading=true;
        ctrl.pct=hasRealPct?Math.max(12,Math.min(92,Math.round(st.loadProgress*100))):14;
        bar.classList.remove('done');
        bar.classList.add('loading');
        bar.style.setProperty('--load-p',ctrl.pct+'%');
        clearInterval(ctrl.timer);
        ctrl.timer=setInterval(()=>{
          if(!ctrl.loading||!bar.isConnected){clearInterval(ctrl.timer);ctrl.timer=null;return;}
          if(ctrl.pct>=88)return;
          ctrl.pct=Math.min(88,ctrl.pct+Math.max(0.8,(88-ctrl.pct)*0.14));
          bar.style.setProperty('--load-p',ctrl.pct.toFixed(1)+'%');
        },260);
      }else if(hasRealPct){
        ctrl.pct=Math.max(ctrl.pct,Math.min(96,Math.round(st.loadProgress*100)));
        bar.style.setProperty('--load-p',ctrl.pct+'%');
      }
    }else if(ctrl.loading){
      ctrl.loading=false;
      clearInterval(ctrl.timer);ctrl.timer=null;
      ctrl.pct=100;
      bar.style.setProperty('--load-p','100%');
      bar.classList.remove('loading');
      bar.classList.add('done');
      ctrl.finishTimer=setTimeout(()=>{
        ctrl.finishTimer=null;
        bar.classList.remove('done');
        bar.style.setProperty('--load-p','0%');
        ctrl.pct=0;
      },380);
    }
  }
  for(const [id,ctrl] of winLoadCtrl.entries()){
    if(!activeIds.has(id)){
      clearInterval(ctrl.timer);clearTimeout(ctrl.finishTimer);
      winLoadCtrl.delete(id);
    }
  }
}
api?.onWins?.(syncWinLoadProgress);
api?.onExtPopupState?.(st=>{
  window._activeExtPopupWinId=(st&&st.open&&!st.pinned)?st.winId:null;
});
document.addEventListener('pointerdown',e=>{
  const winEl=e.target.closest('.win[data-key]');
  const winObj=winEl?windows.get(winEl.dataset.key):null;
  const isPopupOwner=Boolean(winObj&&window._activeExtPopupWinId!=null&&String(winObj.id)===String(window._activeExtPopupWinId));
  const keepPopupForMoveResize=isPopupOwner&&(
    Boolean(e.target.closest('.rsz'))
    ||(Boolean(e.target.closest('.titlebar'))&&!e.target.closest('.light.r,.light.y,.tbtn,input,.sitepill,.pill-expand,.dyn-btn,.win-tools,.tab-scroll-wrap'))
  );
  if(!keepPopupForMoveResize&&!e.target.closest('.wt-ext-pin,.wt-ext,#muse-onboard-bubble,#muse-wiz-wrap'))api.closeExtPopup?.();
  windows.forEach(W=>{
    if(W.kind==='web'&&W.el.querySelector('.sitepill.open')&&!e.target.closest('.sitepill,#sh-drop'))expandAddr(W,false);
    if(W.kind==='web'&&W.popMode&&!e.target.closest('.wpop,.wt-zoom,.wt-ext,.wt-prefs,.wt-overflow,.tab-ov-btn'))closeWinPop(W);
  });
},true);

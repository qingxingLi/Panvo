// Window popovers, address bar expansion, bookmark starring, and pinned extension bar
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
const ADDR_AC_I18N={
  'zh-CN':{hdMatch:'匹配建议',hdRecent:'书签与最近访问',bm:'书签',hist:'历史',hintNav:'选择',hintFill:'补全',hintGo:'直达'},
  'zh-TW':{hdMatch:'符合建議',hdRecent:'書籤與最近造訪',bm:'書籤',hist:'歷史',hintNav:'選擇',hintFill:'補全',hintGo:'前往'},
  'en-US':{hdMatch:'Suggestions',hdRecent:'Bookmarks & Recent',bm:'Bookmark',hist:'History',hintNav:'Select',hintFill:'Complete',hintGo:'Go'},
};
function addrAcCopy(){
  const lang=store?.settings?.language||'zh-CN';
  return ADDR_AC_I18N[lang]||ADDR_AC_I18N[lang.startsWith('en')?'en-US':lang.startsWith('zh-TW')||lang.startsWith('zh-HK')?'zh-TW':'zh-CN'];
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
  const t=addrAcCopy();
  activeAddrAc={W,pill,addr,items,idx:-1};
  drop.dataset.mode='addr';
  drop.classList.add('addr-ac');
  const trimmed=String(q||'').trim();
  drop.innerHTML=`
    <div class="sh-hd"><span>${esc(trimmed?t.hdMatch:t.hdRecent)}</span></div>
    <div class="sh-list addr-ac-list">${items.map((it,i)=>{
      const dispUrl=it.url.replace(/^https?:\/\//i,'').replace(/\/$/,'');
      return `<div class="addr-ac-row" data-aci="${i}">
        ${tileHTML(it.title,it.url,null,'addr-ac-ic')}
        <div class="addr-ac-meta">
          <div class="addr-ac-t">${esc(it.title)}</div>
          <div class="addr-ac-u">${esc(dispUrl)}</div>
        </div>
        <span class="addr-ac-tag ${it.kind==='bm'?'bm':'hist'}">${esc(it.kind==='bm'?t.bm:t.hist)}</span>
      </div>`;
    }).join('')}</div>
    <div class="addr-ac-foot"><span><kbd>↑↓</kbd> ${esc(t.hintNav)}</span><span><kbd>Tab</kbd> ${esc(t.hintFill)}</span><span><kbd>↵</kbd> ${esc(t.hintGo)}</span></div>`;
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
  let acDebounce=null;
  addr.addEventListener('input',()=>{
    clearTimeout(acDebounce);
    acDebounce=setTimeout(()=>{
      if(pill.classList.contains('open'))openAddrAutocomplete(W,addr.value);
    },55);
  });
  pill.addEventListener('keydown',e=>{
    if(e.target!==addr)return;
    if(e.isComposing||e.keyCode===229)return;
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
    target.el.querySelectorAll('.wt-zoom,.wt-ext,.wt-prefs').forEach(b=>b.classList.remove('on'));
    if((target.focusMode||target.fullscreen)&&target.el.classList.contains('focus-reveal')){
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
      <div class="hd"><b>拓展程序</b><span>${esc(siteLabel)}</span></div>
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
        const spBtn=showSidePanel?`<a href="perch-pop://opensidepanel?id=${wid}&k=${encodeURIComponent(x.id)}" title="打开扩展小窗" style="height:22px;padding:0 7px;border-radius:6px;display:inline-flex;align-items:center;gap:3px;flex:none;text-decoration:none;font-size:11px;font-weight:600;color:#007aff;background:rgba(0,122,255,.12);white-space:nowrap">打开小窗</a>`:'';
        const pinBtn=canActivate?`<a href="perch-pop://pinext?id=${wid}&k=${encodeURIComponent(x.id)}" title="${x.pinned?'从当前网站工具栏取消固定':'固定到当前网站工具栏'}" style="width:24px;height:24px;border-radius:7px;display:inline-flex;align-items:center;justify-content:center;flex:none;color:${x.pinned?'#007aff':'inherit'};opacity:${x.pinned?'1':'.45'};background:${x.pinned?'rgba(0,122,255,.12)':'transparent'}">${svg('pin',13)}</a>`:'';
        if(canActivate){
          const actionHint=x.hasAction&&!x.popupUrl?'点击立即执行':'点击打开浮窗';
          return `<div class="row" style="padding-right:4px" title="v${esc(x.version)} · ${actionHint}"><a class="rl" style="text-decoration:none;color:inherit;cursor:pointer;min-width:0;overflow:hidden" href="perch-pop://openext?id=${wid}&k=${encodeURIComponent(x.id)}&v=${encodeURIComponent(clickUrl)}">${extIc}<span style="white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(x.name)}</span></a><span style="display:inline-flex;align-items:center;gap:4px;flex:none">${badgePill}${spBtn}${pinBtn}</span></div>`;
        }
        return `<a class="row act" href="perch-pop://mgrext?id=${wid}" title="v${esc(x.version)} · 已启用（后台生效）"><span class="rl" style="min-width:0;overflow:hidden">${extIc}<span style="white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(x.name)}</span></span><span style="opacity:.55;font-size:11.5px;flex:none">管理 ›</span></a>`;
      }).join(''):`<div class="row" style="opacity:.62;justify-content:center;font-size:12px">${aiBlocked?'AI 容器已关闭拓展插件':(incogWin?'无痕窗口未启用任何拓展程序':'当前网站暂无生效的拓展程序')}</div>`}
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
  if(typeof translateDOM==='function'&&(store?.settings?.language||'zh-CN')!=='zh-CN'){
    const tmp=document.createElement('div');
    tmp.innerHTML=html;
    translateDOM(tmp);
    html=tmp.innerHTML;
  }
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
    if(k==='incognito'){W.incognito=v==='1';renderPinnedExtBarForWin(W);toast(v==='1'?'已开启无痕模式（内存隔离，不记录历史与 Cookie）':'已退出无痕模式');}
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
    await new Promise(r=>setTimeout(r,20));
    if(!W.el?.isConnected)return;
    const extId=k||'',extUrl=v||'';
    const res=await api.openExtPopup({winId:W.id,extId,url:extUrl,anchor}).catch(()=>null);
    if(!res?.dispatchedAction&&!res?.nativePopup&&(res?.fallbackUrl||extUrl)){
      openWeb(res?.fallbackUrl||extUrl,'扩展面板',true,null,null,true,{newWindow:true});
    }
  } else if(act==='opensidepanel'){
    closeWinPop(W);
    const res=await api.openExtSidePanel?.(k||'').catch(()=>null);
    if(res&&!res.ok)toast('打开小窗失败：'+(res.error||''));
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
      return `<button class="tbtn wt-ext-pin" data-ext-id="${esc(x.id)}" data-ext-url="${esc(clickUrl)}" data-ext-name="${esc(x.name)}" data-base-icon="${sic}" data-base-title="${esc(x.name)}" title="${esc(x.name)}">${sic?`<img src="${sic}">`:svg('puzzle',14)}<span class="ext-badge"></span></button>`;
    }).join('');
    box.querySelectorAll('.wt-ext-pin').forEach(btn=>{
      btn.onclick=async e=>{
        e.stopPropagation();
        const r=btn.getBoundingClientRect();
        if(W.popMode){closeWinPop(W);await new Promise(r=>setTimeout(r,20));}
        if(!W.el?.isConnected)return;
        await api.openExtPopup({winId:W.id,extId:btn.dataset.extId,url:btn.dataset.extUrl||'',name:btn.dataset.extName||'',anchor:{x:r.left,y:r.top,width:r.width,height:r.height}}).catch(()=>{});
      };
    });
    applyExtActionStateForWin(W);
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
    if(W.kind==='web'&&W.popMode&&!e.target.closest('.wpop,.wt-zoom,.wt-ext,.wt-prefs'))closeWinPop(W);
  });
},true);

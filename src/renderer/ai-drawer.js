// Panvo — AI PiP Side Drawer Controller
// Two-layer semantics:
//   1. Top-right toolbar button (#at-ai-drawer) ONLY toggles the side drawer panel.
//   2. Drawer header button independently collapses desktop AI PiPs into the drawer
//      (recording preCollapseDesktopIds) and restores ONLY those previously desktop-pinned windows.
(function(){
  let drawerOpen=false;
  let drawerClosing=false;
  let drawerCloseT=null;
  let drawerOpenGen=0;
  let preCollapseDesktopIds=[]; // snapshot of desktop AI winIds before "全部收进抽屉"
  const pendingTakeoverWins=new Set();
  const workingHudText=new Map(); // winId -> string
  const lastActivityByWin=new Map(); // winId -> { text, ts }
  const thumbCapturing=new Set();

  function formatRelativeAge(ts){
    const diff=Math.max(0,Date.now()-Number(ts||0));
    if(diff<60000)return t('aiDrawer.justNow');
    const mins=Math.floor(diff/60000);
    if(mins<60)return t('aiDrawer.minsAgo',{n:mins});
    return t('aiDrawer.hoursAgo',{n:Math.floor(mins/60)});
  }

  function formatCardUrl(rawUrl){
    const s=String(rawUrl||'').trim();
    if(!s||s==='about:blank')return {host:'',display:t('aiDrawer.noUrl'),full:''};
    try{
      const u=new URL(s);
      const host=u.hostname.replace(/^www\./,'');
      const pathPart=(u.pathname&&u.pathname!=='/')?u.pathname:'';
      const display=(host+pathPart).slice(0,52)+((host+pathPart).length>52?'…':'');
      return {host,display,full:s};
    }catch{
      return {host:'',display:s.slice(0,52),full:s};
    }
  }

  function refreshDrawerThumbnails(drawerItems){
    if(!drawerOpen||typeof api==='undefined'||typeof api.capture!=='function')return;
    const now=Date.now();
    for(const {w} of drawerItems){
      if(!w||w.id==null||thumbCapturing.has(w.id))continue;
      if(w.thumb&&w._thumbAt&&(now-w._thumbAt)<8000)continue;
      thumbCapturing.add(w.id);
      api.capture(w.id,true).then(dataUrl=>{
        if(dataUrl&&typeof dataUrl==='string'&&dataUrl.startsWith('data:image/')){
          w.thumb=dataUrl;
          w._thumbAt=Date.now();
          if(drawerOpen)renderDrawer();
        }
      }).catch(()=>{}).finally(()=>{thumbCapturing.delete(w.id);});
    }
  }

  function getDrawerEl(){return document.getElementById('ai-drawer');}
  function getBtnEl(){return document.getElementById('at-ai-drawer');}

  function getAiWindowsList(){
    if(typeof windows==='undefined')return [];
    return [...windows.entries()]
      .filter(([,w])=>w&&w.kind==='web'&&w.aiManaged&&!w.closing&&!w._closingPrep)
      .map(([key,w])=>({key,w}));
  }

  function isOpen(){
    return drawerOpen;
  }

  function getAvoidRect(){
    if(!drawerOpen&&!drawerClosing)return null;
    const el=getDrawerEl();
    if(!el||(!drawerOpen&&!drawerClosing))return null;
    const w=el.offsetWidth||324;
    const maxH=Math.max(200,innerHeight-126);
    const h=Math.min(maxH,Math.max(120,el.offsetHeight||200));
    const top=40,bottom=top+h;
    return {left:innerWidth-w-12,right:innerWidth-12,top,bottom,width:w,height:h};
  }

  function pushDrawerOverlay(html){
    if(typeof api?.syncAiDrawerOverlay!=='function')return false;
    api.syncAiDrawerOverlay({
      open:drawerOpen,
      dark:document.body.classList.contains('dark'),
      isWin:api.platform==='win32',
      html:typeof html==='string'?html:(getDrawerEl()?.innerHTML||''),
    });
    return true;
  }

  function toggleDrawer(force){
    const next=typeof force==='boolean'?force:!drawerOpen;
    if(next===drawerOpen)return drawerOpen;
    clearTimeout(drawerCloseT);drawerCloseT=null;
    drawerOpen=next;
    const gen=++drawerOpenGen;
    const el=getDrawerEl();
    const btn=getBtnEl();
    if(btn)btn.classList.toggle('active',drawerOpen);
    renderDrawer();
    if(typeof api?.syncAiDrawerOverlay==='function'){
      drawerClosing=false;
      if(el)el.classList.remove('open');
      if(!drawerOpen||!el)pushDrawerOverlay();
      if(typeof reflowAiPipWindows==='function')reflowAiPipWindows({animate:true});
      return drawerOpen;
    }
    if(drawerOpen){
      drawerClosing=false;
      if(typeof _layoutViewsNow==='function')_layoutViewsNow();
      else if(typeof layoutViews==='function')layoutViews();
      const pending=(typeof windows!=='undefined'?[...windows.values()].map(w=>w.freezing).filter(Boolean):[]);
      const reveal=()=>{
        if(drawerOpenGen!==gen||!drawerOpen)return;
        if(el)requestAnimationFrame(()=>{if(drawerOpenGen===gen&&drawerOpen)el.classList.add('open');});
      };
      if(pending.length){
        Promise.race([Promise.allSettled(pending),new Promise(r=>setTimeout(r,200))]).then(reveal);
      }else{
        reveal();
      }
    }else{
      drawerClosing=true;
      if(el)el.classList.remove('open');
      drawerCloseT=setTimeout(()=>{
        drawerCloseT=null;
        drawerClosing=false;
        if(!drawerOpen&&typeof layoutViews==='function')layoutViews();
      },300);
    }
    if(typeof reflowAiPipWindows==='function')reflowAiPipWindows({animate:true});
    return drawerOpen;
  }

  function updateToolbarBadge(){
    const btn=getBtnEl();
    if(!btn)return;
    const list=getAiWindowsList();
    const drawerList=list.filter(({w})=>w.aiLocation==='drawer');
    const drawerCount=drawerList.length;
    const waitingCount=drawerList.filter(({w})=>w.aiWaitingUser||pendingTakeoverWins.has(w.id)).length;
    let badge=btn.querySelector('.at-ai-badge');
    if(!badge){
      badge=document.createElement('span');
      badge.className='at-ai-badge';
      btn.appendChild(badge);
    }
    if(waitingCount>0){
      badge.textContent=waitingCount>9?'9+':String(waitingCount);
      badge.className='at-ai-badge waiting show';
    }else if(drawerCount>0){
      badge.textContent=drawerCount>9?'9+':String(drawerCount);
      badge.className='at-ai-badge count show';
    }else{
      badge.textContent='';
      badge.className='at-ai-badge';
    }
  }

  function statusMeta(w){
    if(w.aiWaitingUser||pendingTakeoverWins.has(w.id)){
      return {cls:'waiting',label:t('aiDrawer.status.waiting')};
    }
    const hud=workingHudText.get(w.id);
    if(hud){
      return {cls:'working',label:hud};
    }
    return {cls:'idle',label:t('aiDrawer.status.idle')};
  }

  function renderDrawer(){
    updateToolbarBadge();
    const el=getDrawerEl();
    if(!el)return;
    const allAi=getAiWindowsList();
    const drawerItems=allAi.filter(({w})=>w.aiLocation==='drawer');
    const desktopItems=allAi.filter(({w})=>w.aiLocation!=='drawer');

    // Prune closed windows from preCollapseDesktopIds
    const openIds=new Set(allAi.map(({w})=>w.id));
    preCollapseDesktopIds=preCollapseDesktopIds.filter(id=>openIds.has(id));
    const canRestore=preCollapseDesktopIds.some(id=>{
      const hit=allAi.find(({w})=>w.id===id);
      return hit&&hit.w.aiLocation==='drawer';
    });
    const canCollapse=desktopItems.length>0;

    const batchLabel=canCollapse?t('aiDrawer.collapseAll'):(canRestore?t('aiDrawer.restoreDesktop'):t('aiDrawer.collapseAll'));
    const batchDisabled=!canCollapse&&!canRestore;

    const escFn=typeof esc==='function'?esc:(s=>String(s||'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])));

    const cardsHtml=drawerItems.length
      ? drawerItems.map(({key,w})=>{
          const st=statusMeta(w);
          const owner=w.aiOwnerClientName||t('aiDrawer.ownerFallback');
          const color=w.aiOwnerColor||'#06b6d4';
          const urlInfo=formatCardUrl(w.url);
          const title=(w.title&&w.title.trim())||urlInfo.host||t('aiDrawer.collabWinFallback');
          const fav=w.favicon&&/^(https?:|data:|file:)/i.test(w.favicon)
            ? `<img class="aid-fav" src="${escFn(w.favicon)}" alt="">`
            : `<span class="aid-dot" style="background:${escFn(color)}"></span>`;
          const hasThumb=typeof w.thumb==='string'&&w.thumb.startsWith('data:image/');
          const aliasTag=w.aiAlias?String(w.aiAlias).slice(0,18):`#${w.id}`;
          const lastAct=lastActivityByWin.get(w.id);
          const activityHtml=st.cls!=='working'&&lastAct&&lastAct.text
            ? `<div class="aid-card-activity" title="${escFn(lastAct.text)}"><span class="aid-act-txt">${escFn(t('aiDrawer.lastActivity',{text:lastAct.text}))}</span><span class="aid-act-age">${escFn(formatRelativeAge(lastAct.ts))}</span></div>`
            : '';
          const previewHtml=hasThumb
            ? `<div class="aid-card-preview">
                <img class="aid-thumb" src="${escFn(w.thumb)}" alt="" draggable="false">
                <span class="aid-preview-pill">${escFn(urlInfo.host||aliasTag)}</span>
              </div>`
            : '';
          return `<div class="aid-card ${st.cls}${hasThumb?' has-preview':''}${w._enteringDrawer?' is-entering':''}" data-win-id="${w.id}" data-win-key="${escFn(key)}">
            ${previewHtml}
            <div class="aid-card-top">
              <div class="aid-card-ic">${fav}</div>
              <div class="aid-card-meta">
                <div class="aid-card-title" title="${escFn(title)}">${escFn(title)}</div>
                <div class="aid-card-url" title="${escFn(urlInfo.full||urlInfo.display)}">${escFn(urlInfo.display)}</div>
              </div>
            </div>
            <div class="aid-card-sub">
              <span class="aid-owner" style="--ai-c:${escFn(color)}">${escFn(owner)}</span>
              <span class="aid-status ${st.cls}">${escFn(st.label)}</span>
              <span class="aid-win-tag">${escFn(aliasTag)}</span>
            </div>
            ${activityHtml}
            <div class="aid-card-acts">
              <button type="button" class="aid-act danger" data-aid-close="${w.id}" title="${escFn(t('aiDrawer.closeWinTitle'))}">×</button>
            </div>
          </div>`;
        }).join('')
      : `<div class="aid-empty">
          <div class="aid-empty-title">${escFn(t('aiDrawer.emptyTitle'))}</div>
          <div class="aid-empty-sub">${escFn(desktopItems.length?t('aiDrawer.emptySubDesktop',{count:desktopItems.length}):t('aiDrawer.emptySubIdle'))}</div>
        </div>`;

    const nextHtml=`
      <div class="aid-head">
        <div class="aid-title-wrap">
          <span class="aid-title">${escFn(t('aiDrawer.title'))}</span>
          <span class="aid-count">${drawerItems.length}</span>
        </div>
        <div class="aid-head-acts">
          <button type="button" class="aid-batch-btn" id="aid-batch-toggle" ${batchDisabled?'disabled':''}>${escFn(batchLabel)}</button>
          <button type="button" class="aid-close-btn" id="aid-close" title="${escFn(t('aiDrawer.closeDrawerTitle'))}">×</button>
        </div>
      </div>
      <div class="aid-list" id="aid-list">${cardsHtml}</div>`;
    if(el.dataset.lastHtml===nextHtml){
      if(drawerOpen)pushDrawerOverlay(nextHtml);
      return;
    }
    el.dataset.lastHtml=nextHtml;
    el.innerHTML=nextHtml;
    if(drawerOpen)pushDrawerOverlay(nextHtml);

    el.querySelector('#aid-close')?.addEventListener('click',()=>toggleDrawer(false));
    el.querySelector('#aid-batch-toggle')?.addEventListener('click',async()=>{
      if(canCollapse){
        const ids=desktopItems.map(({w})=>w.id);
        preCollapseDesktopIds=ids.slice();
        await api.mcpBatchLocation?.(ids,'drawer').catch(()=>{});
      }else if(canRestore){
        const ids=preCollapseDesktopIds.slice();
        preCollapseDesktopIds=[];
        await api.mcpBatchLocation?.(ids,'desktop').catch(()=>{});
      }
      renderDrawer();
    });

    el.querySelectorAll('.aid-card').forEach(card=>{
      const wid=Number(card.dataset.winId);
      const wKey=card.dataset.winKey;
      card.addEventListener('pointerdown',ev=>{
        if(ev.target.closest('button'))return;
        const entry=getAiWindowsList().find(({w})=>w.id===wid);
        window.panvoWinElements?.startDrawerCardDrag(ev,wid,card,{
          title:entry?.w?.aiAlias||entry?.w?.title||('AI #'+wid),
          onDropToDesktop:(id,dropBounds)=>{
            if(entry?.w)entry.w.aiReturnLocation=null;
            api.mcpSetLocation?.(id,'desktop',dropBounds).catch(()=>{});
          },
        });
      });
      card.addEventListener('click',ev=>{
        if(ev.target.closest('button'))return;
        if(Number(card.dataset.dragSuppressedUntil||0)>Date.now())return;
        expandFromDrawer(wid,wKey);
      });
      card.querySelector('[data-aid-close]')?.addEventListener('click',e=>{
        e.stopPropagation();
        api.mcpCloseAiWin?.(wid).catch(()=>{});
      });
    });

    if(drawerOpen&&drawerItems.length)refreshDrawerThumbnails(drawerItems);
    if(drawerOpen&&typeof layoutViews==='function')layoutViews();
  }

  async function expandFromDrawer(winId,winKey){
    const anim=window.panvoAiAnim;
    const entry=getAiWindowsList().find(({w})=>w.id===winId);
    if(!entry){
      await api.mcpSetLocation?.(winId,'desktop',{temporary:true}).catch(()=>{});
      if(winKey&&typeof focusWindow==='function')focusWindow(winKey);
      return;
    }
    const {key,w:W}=entry;
    const beforeCardRects=anim?.snapshotDrawerCardRects?.();
    const sourceCardRect=anim?.getDrawerAnchorRect?.(winId)||null;
    if(drawerOpen)toggleDrawer(false);

    // Move DOM straight from drawer to normal expanded bounds in a single step (no PiP hop)
    W.aiLocation='desktop';
    W.aiReturnLocation='drawer';
    W.aiPip=false;
    W.pinned=false;
    W.minimized=false;
    window.panvoWinElements?.setElementContainer(W.id,'desktop');
    W.el.classList.remove('in-drawer','ai-pip','pinned','minimized','maxed','win-fs');
    if(typeof api!=='undefined'&&api.winBounds)api.winBounds(W.id,null);

    const pipLay=typeof calcAiPipLayout==='function'?calcAiPipLayout():{pips:[],totalRightWidth:0};
    const rightMargin=pipLay.pips.length&&innerWidth-pipLay.totalRightWidth-32>=640?(pipLay.totalRightWidth+14):12;
    const availW=Math.max(640,innerWidth-12-rightMargin);
    const maxH=Math.max(360,innerHeight-48-(typeof DOCK_SAFE==='number'?DOCK_SAFE:88));
    const defW=Math.min(1120,availW),defH=Math.min(720,maxH);
    const nr=W._aiNormalRect||{
      left:Math.max(12,Math.round(12+(availW-defW)/2)),
      top:Math.max(44,Math.round((innerHeight-(typeof DOCK_SAFE==='number'?DOCK_SAFE:88)-defH)/2)),
      width:defW,height:defH,
    };
    const nw=Math.min(availW,Math.max(640,nr.width));
    const nh=Math.min(maxH,Math.max(420,nr.height));
    const nl=Math.max(12,Math.min(innerWidth-rightMargin-nw,nr.left));
    const nt=Math.max(38,Math.min(innerHeight-(typeof DOCK_SAFE==='number'?DOCK_SAFE:88)-nh,nr.top));
    Object.assign(W.el.style,{left:nl+'px',top:nt+'px',width:nw+'px',height:nh+'px'});

    if(typeof bumpWinZ==='function')bumpWinZ(W);
    if(typeof windows!=='undefined')windows.forEach((ow,ok)=>ow.el.classList.toggle('focused',ok===key));
    if(typeof dismissAiAlertsForWin==='function')dismissAiAlertsForWin(W.id);
    if(typeof renderDock==='function')renderDock();
    renderDrawer();
    if(beforeCardRects)anim?.animateDrawerCardsFlip?.(beforeCardRects,W.id);

    const targetBounds=typeof calcBodyBounds==='function'?calcBodyBounds(W,{l:nl,t:nt,w:nw,h:nh},false):undefined;
    const applyExpandMcp=async()=>{
      await api.mcpSetLocation?.(winId,'desktop',{temporary:true}).catch(()=>{});
      await api.mcpSetMode?.(winId,'normal',targetBounds).catch(()=>{});
      if(typeof focusWindow==='function')focusWindow(key);
      clearTimeout(W._rvt);
      W._rvt=setTimeout(()=>{
        if(!W.resizing&&!W.animating){
          W.el.classList.remove('resizing');
          if(!W.frozen)W.el.querySelector('img.thumb')?.remove();
        }
      },120);
    };
    if(sourceCardRect&&anim?.animateExtractToDesktop){
      if(W.thumb&&typeof setWinThumb==='function'){
        setWinThumb(W,W.thumb,false);
      }else if(typeof ensureWinResizeVeil==='function'){
        ensureWinResizeVeil(W);
        W.el.classList.add('resizing');
      }
      W._pipFlipping=true;
      W.animating=true;
      W.el.style.opacity='0';
      if(typeof freezeOverlappedWebViews==='function'){
        await freezeOverlappedWebViews({left:nl,top:nt,right:nl+nw,bottom:nt+nh},+W.el.style.zIndex,W);
      }
      if(W.closing||!W.el.isConnected){
        W._pipFlipping=false;W.animating=false;W.el.style.opacity='';
        return;
      }
      W.el.style.opacity='';
      anim.animateExtractToDesktop(W,sourceCardRect,()=>{
        applyExpandMcp();
      });
    }else{
      await applyExpandMcp();
    }
  }

  function applyWindowLocation(W,location,desktopBounds,returnLocation){
    if(!W)return;
    const anim=window.panvoAiAnim;
    const prevLoc=W.aiLocation||'desktop';
    const loc=location==='drawer'?'drawer':'desktop';
    const changed=prevLoc!==loc;
    const beforeCardRects=changed?anim?.snapshotDrawerCardRects?.():null;
    const sourceCardRect=(changed&&loc==='desktop')?anim?.getDrawerAnchorRect?.(W.id):null;
    let collapseFromRect=null;
    if(changed&&loc==='drawer'&&!W.el.classList.contains('in-drawer')){
      const r=W.el.getBoundingClientRect();
      if(r.width>20&&r.height>20)collapseFromRect={left:r.left,top:r.top,width:r.width,height:r.height};
    }

    W.aiLocation=loc;
    if(returnLocation!==undefined)W.aiReturnLocation=returnLocation==='drawer'?'drawer':null;
    window.panvoWinElements?.setElementContainer(W.id,loc);
    if(loc==='drawer'){
      if(!W.aiPip){
        const curW=W.el.offsetWidth||parseFloat(W.el.style.width)||0;
        const curH=W.el.offsetHeight||parseFloat(W.el.style.height)||0;
        if(curW>=640&&curH>=420){
          W._aiNormalRect={left:W.el.offsetLeft||parseFloat(W.el.style.left)||0,top:W.el.offsetTop||parseFloat(W.el.style.top)||48,width:curW,height:curH};
        }
      }
      W.aiPip=true;W.pinned=false;W.maxed=false;W.fullscreen=false;
      W.aiReturnLocation=null;
      W.el.classList.add('ai-pip','in-drawer');
      W.el.classList.remove('pinned','maxed','focused','win-fs');
      if(typeof bumpWinZ==='function')bumpWinZ(W);
      api.winBounds?.(W.id,null);
    }else{
      W.el.classList.remove('in-drawer');
      if(desktopBounds&&desktopBounds.width>=120&&desktopBounds.height>=80){
        W._customDesktopBounds={...desktopBounds};
        if(W.aiPip){
          Object.assign(W.el.style,{
            left:Math.round(desktopBounds.x)+'px',
            top:Math.round(desktopBounds.y)+'px',
            width:Math.round(desktopBounds.width)+'px',
            height:Math.round(desktopBounds.height)+'px',
          });
        }
      }else if(desktopBounds===null){
        W._customDesktopBounds=null;
      }
    }

    if(typeof renderDock==='function')renderDock();
    renderDrawer();
    if(beforeCardRects)anim?.animateDrawerCardsFlip?.(beforeCardRects,W.id);

    if(changed&&loc==='drawer'&&collapseFromRect){
      const destRect=anim?.getDrawerAnchorRect?.(W.id);
      anim?.animateCollapseToDrawer?.(collapseFromRect,destRect,{
        thumb:W.thumb||'',
        winId:W.id,
        title:W.aiAlias||W.title||('AI #'+W.id),
        pulseBtn:!drawerOpen,
        onDone:()=>{if(typeof layoutViews==='function')layoutViews();},
      });
      if(drawerOpen)anim?.animateCardEnter?.(W.id);
    }

    const shouldExtractAnim=changed&&loc==='desktop'&&W.aiPip&&W.aiReturnLocation!=='drawer'&&!!sourceCardRect;
    if(typeof reflowAiPipWindows==='function'){
      reflowAiPipWindows({animate:changed,skipAnimateWin:shouldExtractAnim?W:null});
    }else if(typeof layoutViews==='function'){
      layoutViews();
    }
    if(shouldExtractAnim){
      anim?.animateExtractToDesktop?.(W,sourceCardRect);
    }
  }

  function onLocationChanged(d){
    if(!d||d.winId==null)return;
    const entry=getAiWindowsList().find(({w})=>w.id===Number(d.winId));
    if(entry)applyWindowLocation(entry.w,d.location,d.desktopBounds||null,d.returnLocation);
    else renderDrawer();
  }

  function onActionHud(d){
    if(!d||d.winId==null)return;
    const id=Number(d.winId);
    if(d.active&&d.text){
      const txt=String(d.text).slice(0,36);
      workingHudText.set(id,txt);
      lastActivityByWin.set(id,{text:txt,ts:Date.now()});
    }else{
      workingHudText.delete(id);
    }
    if(drawerOpen)renderDrawer();
  }

  function onTakeoverRequested(d){
    if(!d||d.winId==null)return;
    pendingTakeoverWins.add(Number(d.winId));
    renderDrawer();
  }

  function onTakeoverResolved(d){
    if(!d||d.winId==null)return;
    pendingTakeoverWins.delete(Number(d.winId));
    renderDrawer();
  }

  function onWindowClosed(winId){
    const id=Number(winId);
    pendingTakeoverWins.delete(id);
    workingHudText.delete(id);
    lastActivityByWin.delete(id);
    thumbCapturing.delete(id);
    window.panvoWinElements?.unregisterElement(id);
    preCollapseDesktopIds=preCollapseDesktopIds.filter(x=>x!==id);
    renderDrawer();
  }

  let museUnreadAlertTimer=null;
  let museAlertSubscribed=false;

  function dismissMuseUnreadAlert(){
    if(museUnreadAlertTimer){clearTimeout(museUnreadAlertTimer);museUnreadAlertTimer=null;}
    const host=document.getElementById('panvo-alerts');
    const existing=host?.querySelector?.('[data-muse-unread-alert="1"]');
    if(existing){existing.remove();if(typeof layoutViews==='function')layoutViews();}
  }

  function showMuseUnreadAlert(ev){
    const host=document.getElementById('panvo-alerts');
    if(!host||!ev)return;
    dismissMuseUnreadAlert();
    const escFn=typeof esc==='function'?esc:(s=>String(s||'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])));
    const unreadNum=Number.isFinite(Number(ev.unreadCount))?Math.max(0,Math.floor(Number(ev.unreadCount))):0;
    const badgeText=ev.reason==='task_done'
      ? t('aiDrawer.alert.taskDone')
      : (unreadNum>1?t('aiDrawer.alert.unreadMany',{count:Math.min(999,unreadNum)}):(unreadNum===1?t('aiDrawer.alert.unreadOne'):t('aiDrawer.alert.newMsg')));
    const body=String(ev.body||t('aiDrawer.alert.bodyFallback'));
    const avInner=typeof ev.avatarSrc==='string'&&ev.avatarSrc.startsWith('data:image/')
      ? `<img src="${escFn(ev.avatarSrc)}" alt="Muse">`
      : `<span class="panvo-muse-fb" aria-hidden="true">M</span>`;
    const card=document.createElement('div');
    card.className='panvo-alert is-ai panvo-muse-alert';
    card.dataset.museUnreadAlert='1';
    card.innerHTML=`<div class="panvo-alert-top"><div class="panvo-alert-ic">${avInner}</div><div class="panvo-alert-txt"><div class="panvo-alert-site"><span class="panvo-muse-head"><span class="panvo-muse-name">Muse</span><span class="panvo-muse-pill">${escFn(badgeText)}</span></span><span class="panvo-muse-time">${escFn(t('aiDrawer.alert.justNow'))}</span></div><div class="panvo-alert-body">${escFn(body)}</div></div></div><div class="panvo-alert-btns"><button type="button" data-muse-alert-close="1">${escFn(t('aiDrawer.alert.close'))}</button><button type="button" class="pri" data-muse-alert-open="1">${escFn(t('aiDrawer.alert.openMuse'))}</button></div>`;
    const openMuse=()=>{
      dismissMuseUnreadAlert();
      api.toggleExtDrawer?.({forceOpen:true});
    };
    card.querySelector('[data-muse-alert-close]')?.addEventListener('click',e=>{e.stopPropagation();dismissMuseUnreadAlert();});
    card.querySelector('[data-muse-alert-open]')?.addEventListener('click',e=>{e.stopPropagation();openMuse();});
    card.querySelector('.panvo-alert-top')?.addEventListener('click',openMuse);
    host.appendChild(card);
    if(typeof layoutViews==='function')layoutViews();
    museUnreadAlertTimer=setTimeout(dismissMuseUnreadAlert,12000);
  }

  function openStoreAiCategory(){
    try{
      if(typeof storeView!=='undefined')storeView='browse';
      if(typeof storeQuery!=='undefined')storeQuery='';
      if(typeof openSystem==='function')openSystem('store');
      let tries=0;
      let clickedExtCat=false;
      const pick=()=>{
        tries++;
        const win=typeof windows!=='undefined'?windows.get('sys:store'):null;
        const root=win?.el||document;
        const subTabs=root.querySelector('#wse-cat-tabs');
        if(subTabs){
          const aiTab=subTabs.querySelector('[data-ext-cat="ai"]')
            ||[...subTabs.querySelectorAll('button,[data-ext-cat]')].find(b=>/AI\s*[与與&]\s*[侧側]?[边邊]?[栏欄]?|AI\s*&?\s*Side/i.test(b.textContent||'')); // i18n-ignore
          if(aiTab){aiTab.click();return;}
        }
        const cats=root.querySelector('#wsa-cats');
        if(cats&&!clickedExtCat){
          const btns=[...cats.querySelectorAll('.wsapp-cat')];
          const extBtn=btns.find(b=>b.dataset.cat==='浏览器插件'||b.dataset.cat==='开源插件'||/浏览器插件|瀏覽器外掛|开源插件|Extensions/i.test((b.dataset.cat||'')+' '+(b.textContent||''))); // i18n-ignore
          if(extBtn){clickedExtCat=true;extBtn.click();}
        }
        if(tries<18)setTimeout(pick,65);
      };
      setTimeout(pick,40);
    }catch{}
  }

  function getMcpCopiedToastText(){
    return t('aiDrawer.mcpCopied');
  }

  function init(){
    const btn=getBtnEl();
    if(btn){
      btn.innerHTML=`<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="16" rx="3"/><path d="M15 4v16"/><path d="M8 10h3M8 14h2"/></svg>`;
      btn.addEventListener('click',()=>toggleDrawer());
    }
    document.addEventListener('pointerdown',ev=>{
      if(!drawerOpen)return;
      const drEl=getDrawerEl(),bEl=getBtnEl();
      if(drEl&&drEl.contains(ev.target))return;
      if(bEl&&bEl.contains(ev.target))return;
      toggleDrawer(false);
    },true);
    if(!museAlertSubscribed&&typeof api!=='undefined'&&typeof api.onMuseSetupEvent==='function'){
      museAlertSubscribed=true;
      api.onMuseSetupEvent(ev=>{
        if(!ev||typeof ev!=='object')return;
        if(ev.type==='muse-unread-alert'){
          if(ev.nativeOverlay){dismissMuseUnreadAlert();return;}
          showMuseUnreadAlert(ev);
        }else if(ev.type==='muse-unread-clear')dismissMuseUnreadAlert();
        else if(ev.type==='open-ext-store-category')openStoreAiCategory();
        else if(ev.type==='mcp-config-copied'){
          if(typeof toast==='function')toast(getMcpCopiedToastText());
        }
      });
    }
    if(typeof api?.onAiDrawerOverlayAction==='function'){
      api.onAiDrawerOverlayAction(msg=>{
        if(!msg)return;
        const el=getDrawerEl();
        if(msg.type==='close'){if(drawerOpen)toggleDrawer(false);}
        else if(msg.type==='batch'){el?.querySelector('#aid-batch-toggle')?.click();}
        else if(msg.type==='close-win'&&msg.winId){
          el?.querySelector(`[data-aid-close="${CSS.escape(String(msg.winId))}"]`)?.click();
        }else if(msg.type==='expand'&&msg.key){
          el?.querySelector(`.aid-card[data-win-key="${CSS.escape(String(msg.key))}"]`)?.click();
        }else if(msg.type==='drop-to-desktop'&&msg.winId){
          const wid=Number(msg.winId);
          const entry=getAiWindowsList().find(({w})=>w.id===wid);
          const lay=typeof calcAiPipLayout==='function'?calcAiPipLayout(1):null;
          const w=Math.round(lay?.w||260),h=Math.round(lay?.h||240);
          const cx=Number.isFinite(Number(msg.clientX))?Number(msg.clientX):(innerWidth/2);
          const cy=Number.isFinite(Number(msg.clientY))?Number(msg.clientY):(innerHeight/2);
          const dropBounds={
            x:Math.round(Math.max(12,Math.min(innerWidth-w-12,cx-w/2))),
            y:Math.round(Math.max(44,Math.min(innerHeight-h-88,cy-24))),
            width:w,
            height:h,
          };
          if(entry?.w)entry.w.aiReturnLocation=null;
          api.mcpSetLocation?.(wid,'desktop',dropBounds).catch(()=>{});
        }
      });
    }
    renderDrawer();
  }

  window.panvoAiDrawer={
    init,
    isOpen,
    toggleDrawer,
    expandFromDrawer,
    getAvoidRect,
    applyWindowLocation,
    onLocationChanged,
    onActionHud,
    onTakeoverRequested,
    onTakeoverResolved,
    onWindowClosed,
    showMuseUnreadAlert,
    dismissMuseUnreadAlert,
    syncFromWindows:renderDrawer,
  };
})();

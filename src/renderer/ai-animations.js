// Panvo — AI Drawer & PiP Window Motion Choreography
// Handles:
//   1. Ribbon-line extract animation (drawer card -> thin luminous line -> desktop window unfold)
//   2. Ribbon-line suction animation (desktop window -> thin luminous line -> drawer slot / toolbar button)
//   3. Drawer card list FLIP reflow (remaining cards glide smoothly upward)
//   4. Desktop PiP lockstep glide (DOM chrome + native WebContentsView move together via rAF)
(function(){
  const EASE_OUT_EXPO=t=>t>=1?1:1-Math.pow(2,-10*t);
  const prefersReduced=()=>typeof matchMedia==='function'&&matchMedia('(prefers-reduced-motion: reduce)').matches;

  function snapshotDrawerCardRects(){
    const map=new Map();
    const list=document.getElementById('aid-list');
    if(!list)return map;
    list.querySelectorAll('.aid-card[data-win-id]').forEach(el=>{
      const id=Number(el.dataset.winId);
      const r=el.getBoundingClientRect();
      if(id&&r.width>0&&r.height>0)map.set(id,{top:r.top,left:r.left,width:r.width,height:r.height});
    });
    return map;
  }

  function animateDrawerCardsFlip(beforeRects,excludeId){
    if(prefersReduced()||!beforeRects||!beforeRects.size)return;
    const list=document.getElementById('aid-list');
    if(!list)return;
    list.querySelectorAll('.aid-card[data-win-id]').forEach(card=>{
      const id=Number(card.dataset.winId);
      if(id===excludeId)return;
      const prev=beforeRects.get(id);
      if(!prev)return;
      const next=card.getBoundingClientRect();
      const dy=Math.round(prev.top-next.top);
      const dx=Math.round(prev.left-next.left);
      if(Math.abs(dy)<2&&Math.abs(dx)<2)return;
      if(typeof card.animate!=='function')return;
      try{
        card.animate([
          {transform:`translate3d(${dx}px,${dy}px,0)`},
          {transform:'translate3d(0,0,0)'},
        ],{duration:320,easing:'cubic-bezier(0.22, 1, 0.36, 1)'});
      }catch{}
    });
  }

  function animateCardEnter(winId,opts){
    const card=document.querySelector(`#aid-list .aid-card[data-win-id="${winId}"]`);
    if(!card)return;
    card.classList.remove('is-entering');
    if(prefersReduced()||typeof card.animate!=='function')return;
    try{
      card.animate([
        {opacity:0,transform:'translate3d(18px,0,0) scale(0.96)'},
        {opacity:1,transform:'translate3d(0,0,0) scale(1)'},
      ],{duration:220,delay:opts?.delay??0,easing:'cubic-bezier(0.22, 1, 0.36, 1)',fill:'backwards'});
    }catch{}
  }

  function pulseToolbarDrawerBtn(){
    if(prefersReduced())return;
    const btn=document.getElementById('at-ai-drawer');
    if(!btn||typeof btn.animate!=='function')return;
    try{
      btn.animate([
        {transform:'scale(1)'},
        {transform:'scale(1.18)'},
        {transform:'scale(0.95)'},
        {transform:'scale(1)'},
      ],{duration:340,easing:'cubic-bezier(0.22, 1, 0.36, 1)'});
    }catch{}
  }

  function getDrawerAnchorRect(winId){
    const card=document.querySelector(`#aid-list .aid-card[data-win-id="${winId}"]`);
    if(card){
      const r=card.getBoundingClientRect();
      if(r.width>0&&r.height>0)return r;
    }
    const drawer=document.getElementById('ai-drawer');
    if(drawer&&drawer.classList.contains('open')){
      const list=document.getElementById('aid-list');
      const lr=list?.getBoundingClientRect();
      if(lr&&lr.width>0){
        return {left:lr.left+10,top:lr.top+10,width:Math.max(120,lr.width-20),height:86};
      }
    }
    const btn=document.getElementById('at-ai-drawer');
    if(btn){
      const br=btn.getBoundingClientRect();
      if(br.width>0&&br.height>0)return br;
    }
    return {left:innerWidth-48,top:10,width:32,height:24};
  }

  function beginAiGhostAnim(){
    window._aiGhostAnimCount=(window._aiGhostAnimCount||0)+1;
  }

  function endAiGhostAnim(){
    window._aiGhostAnimCount=Math.max(0,(window._aiGhostAnimCount||0)-1);
  }

  // Extract from drawer: smooth GPU translate + scale + opacity unfold without ribbon squash
  function animateExtractToDesktop(W,fromRect,onDone){
    if(!W||!W.el||prefersReduced()||typeof W.el.animate!=='function'||!fromRect||fromRect.width<=0){
      onDone?.();
      return;
    }
    const el=W.el;
    const to=el.getBoundingClientRect();
    if(to.width<=0||to.height<=0){onDone?.();return;}
    const gen=(W._drawerAnimGen=(W._drawerAnimGen||0)+1);
    W._pipFlipping=true;
    W.animating=true;
    beginAiGhostAnim();
    if(W.id)api.winBounds?.(W.id,null);
    el.classList.add('ai-ribbon-anim','animating');

    const fromCx=fromRect.left+fromRect.width/2;
    const fromCy=fromRect.top+fromRect.height/2;
    const toCx=to.left+to.width/2;
    const toCy=to.top+to.height/2;
    const dx0=Math.round(fromCx-toCx);
    const dy0=Math.round(fromCy-toCy);
    const sx0=Math.max(0.14,Math.min(1,fromRect.width/to.width));
    const sy0=Math.max(0.14,Math.min(1,fromRect.height/to.height));
    const dur=260;

    let settled=false;
    let fb=null;
    const finish=()=>{
      if(settled)return;
      settled=true;
      if(fb){clearTimeout(fb);fb=null;}
      endAiGhostAnim();
      if(W._drawerAnimGen!==gen){
        if(typeof layoutViews==='function')layoutViews();
        return;
      }
      W._pipFlipping=false;
      W.animating=false;
      el.classList.remove('ai-ribbon-anim','animating');
      el.style.transform='';
      el.style.transformOrigin='';
      onDone?.();
      if(typeof layoutViews==='function')layoutViews();
    };
    el.style.transformOrigin='center center';
    const anim=el.animate([
      {transform:`translate3d(${dx0}px,${dy0}px,0) scale(${sx0.toFixed(4)},${sy0.toFixed(4)})`,opacity:0.25},
      {transform:'translate3d(0,0,0) scale(1,1)',opacity:1},
    ],{duration:dur,easing:'cubic-bezier(0.22, 1, 0.36, 1)',fill:'none'});
    anim.onfinish=finish;
    anim.oncancel=finish;
    fb=setTimeout(finish,(typeof api!=='undefined'&&api?.platform==='win32')?480:dur+140);
  }

  // Collapse into drawer: smooth GPU translate + scale + opacity glide into drawer slot or toolbar button
  function animateCollapseToDrawer(fromRect,destRect,opts={}){
    if(prefersReduced()||!fromRect||fromRect.width<=0||fromRect.height<=0){
      if(opts.pulseBtn)pulseToolbarDrawerBtn();
      opts.onDone?.();
      return;
    }
    const ghost=document.createElement('div');
    ghost.className='ai-transfer-ghost';
    ghost.style.left=Math.round(fromRect.left)+'px';
    ghost.style.top=Math.round(fromRect.top)+'px';
    ghost.style.width=Math.round(fromRect.width)+'px';
    ghost.style.height=Math.round(fromRect.height)+'px';
    if(opts.thumb){
      const img=document.createElement('img');
      img.className='ai-shrink-thumb';
      img.src=opts.thumb;
      img.alt='';
      ghost.appendChild(img);
    }else if(opts.title){
      const lbl=document.createElement('span');
      lbl.className='ai-transfer-ghost-lbl';
      lbl.textContent=opts.title;
      ghost.appendChild(lbl);
    }
    document.body.appendChild(ghost);
    if(typeof ghost.animate!=='function'){
      ghost.remove();
      if(opts.pulseBtn)pulseToolbarDrawerBtn();
      opts.onDone?.();
      return;
    }

    const dest=destRect||getDrawerAnchorRect(opts.winId);
    const fromCx=fromRect.left+fromRect.width/2;
    const fromCy=fromRect.top+fromRect.height/2;
    const toCx=dest.left+dest.width/2;
    const toCy=dest.top+dest.height/2;
    const dxEnd=Math.round(toCx-fromCx);
    const dyEnd=Math.round(toCy-fromCy);
    const sxEnd=Math.max(0.08,Math.min(1,dest.width/fromRect.width));
    const syEnd=Math.max(0.08,Math.min(1,dest.height/fromRect.height));
    const dur=opts.duration||240;

    beginAiGhostAnim();
    let settled=false;
    let fb=null;
    const cleanup=()=>{
      if(settled)return;
      settled=true;
      if(fb){clearTimeout(fb);fb=null;}
      ghost.remove();
      endAiGhostAnim();
      if(opts.pulseBtn)pulseToolbarDrawerBtn();
      opts.onDone?.();
    };
    const anim=ghost.animate([
      {transform:'translate3d(0,0,0) scale(1,1)',opacity:0.96},
      {transform:`translate3d(${dxEnd}px,${dyEnd}px,0) scale(${sxEnd.toFixed(4)},${syEnd.toFixed(4)})`,opacity:0.08},
    ],{duration:dur,easing:'cubic-bezier(0.32, 0, 0.2, 1)',fill:'forwards'});
    anim.onfinish=cleanup;
    anim.oncancel=cleanup;
    fb=setTimeout(cleanup,dur+140);
  }

  // Rock-solid smooth GPU shrink-and-glide animation (transform + opacity only, zero filter/blend flicker)
  function animateSmoothShrink(fromRect,destRect,opts={}){
    if(prefersReduced()||!fromRect||fromRect.width<=0||fromRect.height<=0){
      if(opts.pulseBtn)pulseToolbarDrawerBtn();
      opts.onDone?.();
      return;
    }
    const ghost=document.createElement('div');
    ghost.className='ai-shrink-ghost';
    ghost.style.left=Math.round(fromRect.left)+'px';
    ghost.style.top=Math.round(fromRect.top)+'px';
    ghost.style.width=Math.round(fromRect.width)+'px';
    ghost.style.height=Math.round(fromRect.height)+'px';
    if(opts.thumb){
      const img=document.createElement('img');
      img.className='ai-shrink-thumb';
      img.src=opts.thumb;
      img.alt='';
      ghost.appendChild(img);
    }else if(opts.title){
      const lbl=document.createElement('span');
      lbl.className='ai-shrink-lbl';
      lbl.textContent=opts.title;
      ghost.appendChild(lbl);
    }
    document.body.appendChild(ghost);
    if(typeof ghost.animate!=='function'){
      ghost.remove();
      if(opts.pulseBtn)pulseToolbarDrawerBtn();
      opts.onDone?.();
      return;
    }

    const dest=destRect||getDrawerAnchorRect(opts.winId);
    const fromCx=fromRect.left+fromRect.width/2;
    const fromCy=fromRect.top+fromRect.height/2;
    const toCx=dest.left+dest.width/2;
    const toCy=dest.top+dest.height/2;
    const dxEnd=Math.round(toCx-fromCx);
    const dyEnd=Math.round(toCy-fromCy);
    const sxEnd=Math.max(0.06,Math.min(1,dest.width/fromRect.width));
    const syEnd=Math.max(0.06,Math.min(1,dest.height/fromRect.height));
    const endOpacity=opts.fadeTo===undefined?0.12:opts.fadeTo;
    const dur=opts.duration||260;

    beginAiGhostAnim();
    let done=false;
    let fb=null;
    const cleanup=()=>{
      if(done)return;
      done=true;
      if(fb){clearTimeout(fb);fb=null;}
      ghost.remove();
      endAiGhostAnim();
      if(opts.pulseBtn)pulseToolbarDrawerBtn();
      opts.onDone?.();
    };
    const anim=ghost.animate([
      {transform:'translate3d(0,0,0) scale(1,1)',opacity:1},
      {transform:`translate3d(${dxEnd}px,${dyEnd}px,0) scale(${sxEnd.toFixed(4)},${syEnd.toFixed(4)})`,opacity:endOpacity},
    ],{duration:dur,easing:'cubic-bezier(0.22, 1, 0.36, 1)',fill:'forwards'});
    anim.onfinish=cleanup;
    anim.oncancel=cleanup;
    fb=setTimeout(cleanup,dur+140);
  }

  // Single module-level glide scheduler so overlapping batches never freeze unrelated windows
  const activeGlideMap=new Map();
  let activeGlideRaf=0;

  function _runGlideTick(now){
    activeGlideRaf=0;
    const finished=[];
    activeGlideMap.forEach((tr,W)=>{
      if(!W||W.closing||W.dragging||W._pipFlipping||W.aiLocation==='drawer'||!W.aiPip){
        W&&(W._glideActive=false);
        finished.push({W,tr,snap:false});
        return;
      }
      const raw=Math.min(1,(now-tr.start)/tr.duration);
      const p=EASE_OUT_EXPO(raw);
      const l=Math.round(tr.from.left+(tr.to.left-tr.from.left)*p);
      const t=Math.round(tr.from.top+(tr.to.top-tr.from.top)*p);
      const w=Math.round(tr.from.width+(tr.to.width-tr.from.width)*p);
      const h=Math.round(tr.from.height+(tr.to.height-tr.from.height)*p);
      Object.assign(W.el.style,{left:l+'px',top:t+'px',width:w+'px',height:h+'px'});
      tr.onStep?.(W,{left:l,top:t,width:w,height:h});
      if(raw>=1){
        finished.push({W,tr,snap:true});
      }
    });
    finished.forEach(({W,tr,snap})=>{
      activeGlideMap.delete(W);
      if(W)W._glideActive=false;
      if(snap&&W&&!W.closing&&!W.dragging&&!W._pipFlipping&&W.aiLocation!=='drawer'&&W.aiPip){
        Object.assign(W.el.style,{left:tr.to.left+'px',top:tr.to.top+'px',width:tr.to.width+'px',height:tr.to.height+'px'});
      }
      tr.onDone?.();
    });
    if(activeGlideMap.size>0){
      activeGlideRaf=requestAnimationFrame(_runGlideTick);
    }
  }

  // Smoothly glide desktop PiP windows via GPU-composited WAAPI FLIP (zero per-frame IPC)
  const activeGlideAnims=new Map();
  function glidePipWindows(transitions,_onStep,onAllDone){
    if(!transitions||!transitions.length){onAllDone?.();return;}
    if(prefersReduced()||typeof Element==='undefined'||!Element.prototype.animate){
      transitions.forEach(({W,to})=>{
        if(!W||!W.el)return;
        Object.assign(W.el.style,{left:to.left+'px',top:to.top+'px',width:to.width+'px',height:to.height+'px'});
      });
      onAllDone?.();
      return;
    }
    let remaining=transitions.length;
    const handleOneDone=()=>{
      remaining--;
      if(remaining<=0)onAllDone?.();
    };
    transitions.forEach(({W,from,to})=>{
      if(!W||!W.el){handleOneDone();return;}
      const prevAnim=activeGlideAnims.get(W);
      if(prevAnim){try{prevAnim.cancel();}catch{}activeGlideAnims.delete(W);}
      const dx=Math.round((from.left-to.left)*10)/10;
      const dy=Math.round((from.top-to.top)*10)/10;
      const sx=to.width>0?(from.width/to.width):1;
      const sy=to.height>0?(from.height/to.height):1;
      if(Math.abs(dx)<1&&Math.abs(dy)<1&&Math.abs(sx-1)<0.01&&Math.abs(sy-1)<0.01){
        Object.assign(W.el.style,{left:to.left+'px',top:to.top+'px',width:to.width+'px',height:to.height+'px'});
        handleOneDone();
        return;
      }
      W._glideActive=true;
      if(W.id&&typeof api!=='undefined'&&api.winBounds){
        try{api.winBounds(W.id,null);}catch{}
      }
      Object.assign(W.el.style,{
        left:to.left+'px',
        top:to.top+'px',
        width:to.width+'px',
        height:to.height+'px',
        transformOrigin:'top left',
        willChange:'transform',
      });
      const anim=W.el.animate(
        [
          {transform:`translate3d(${dx}px,${dy}px,0) scale(${sx.toFixed(4)},${sy.toFixed(4)})`},
          {transform:'translate3d(0,0,0) scale(1,1)'},
        ],
        {duration:240,easing:'cubic-bezier(0.22, 1, 0.36, 1)'}
      );
      activeGlideAnims.set(W,anim);
      const cleanup=()=>{
        if(activeGlideAnims.get(W)===anim)activeGlideAnims.delete(W);
        W._glideActive=false;
        W.el.style.transformOrigin='';
        W.el.style.willChange='';
        handleOneDone();
      };
      anim.onfinish=cleanup;
      anim.oncancel=cleanup;
    });
  }

  window.panvoAiAnim={
    snapshotDrawerCardRects,
    animateDrawerCardsFlip,
    animateCardEnter,
    pulseToolbarDrawerBtn,
    getDrawerAnchorRect,
    animateExtractToDesktop,
    animateCollapseToDrawer,
    animateSmoothShrink,
    glidePipWindows,
  };
})();

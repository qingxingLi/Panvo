// Panvo — Window Element Registry & Cross-WebContentsView Drag-Transfer Controller
// Lays the foundation for future Window-as-Element containers (desktop / drawer / canvas).
(function(){
  const elements=new Map(); // winId -> { winId, container: 'desktop'|'drawer', meta }
  let activeDragCleanup=null;

  function registerElement(winId,container='desktop',meta={}){
    if(winId==null)return;
    elements.set(Number(winId),{winId:Number(winId),container,meta:{...meta}});
  }

  function setElementContainer(winId,container){
    const id=Number(winId);
    const cur=elements.get(id)||{winId:id,container:'desktop',meta:{}};
    cur.container=container;
    elements.set(id,cur);
  }

  function unregisterElement(winId){
    elements.delete(Number(winId));
  }

  function getElement(winId){
    return elements.get(Number(winId))||null;
  }

  // Activate #resize-veil during cross-WebContentsView drag so pointermove/pointerup
  // are never swallowed by native web views; always force-clean on blur or Escape.
  function beginDragShield(onCancel){
    endDragShield();
    const veil=document.getElementById('resize-veil');
    if(veil){
      veil.classList.add('show');
      veil.style.cursor='grabbing';
    }
    const onBlur=()=>{
      endDragShield();
      try{onCancel&&onCancel('blur');}catch{}
    };
    const onKeyDown=ev=>{
      if(ev.key==='Escape'){
        ev.preventDefault();
        endDragShield();
        try{onCancel&&onCancel('escape');}catch{}
      }
    };
    window.addEventListener('blur',onBlur);
    window.addEventListener('keydown',onKeyDown,true);
    activeDragCleanup=()=>{
      window.removeEventListener('blur',onBlur);
      window.removeEventListener('keydown',onKeyDown,true);
      if(veil){
        veil.classList.remove('show');
        veil.style.cursor='';
      }
      activeDragCleanup=null;
    };
  }

  function endDragShield(){
    if(typeof activeDragCleanup==='function'){
      activeDragCleanup();
    }
  }

  // Drag an AI card from the side drawer onto the desktop to pin it at drop coordinates.
  function startDrawerCardDrag(ev,winId,cardEl,opts={}){
    if(ev.button!==0)return;
    if(ev.target.closest('button'))return;
    const startX=ev.clientX,startY=ev.clientY;
    let started=false;
    let ghost=null;
    const drawerEl=document.getElementById('ai-drawer');

    const cleanup=()=>{
      window.removeEventListener('pointermove',onMove,true);
      window.removeEventListener('pointerup',onUp,true);
      window.removeEventListener('pointercancel',onCancel,true);
      endDragShield();
      if(ghost){ghost.remove();ghost=null;}
      cardEl.classList.remove('dragging');
      drawerEl?.classList.remove('drag-out');
    };

    const onCancel=()=>{
      cleanup();
    };

    const onMove=e=>{
      const dx=e.clientX-startX,dy=e.clientY-startY;
      if(!started){
        if(Math.hypot(dx,dy)<6)return;
        started=true;
        cardEl.classList.add('dragging');
        drawerEl?.classList.add('drag-out');
        beginDragShield(onCancel);
        ghost=document.createElement('div');
        ghost.className='ai-drag-ghost';
        ghost.textContent=opts.title||('AI #'+winId);
        document.body.appendChild(ghost);
      }
      if(ghost){
        ghost.style.left=(e.clientX+12)+'px';
        ghost.style.top=(e.clientY-16)+'px';
      }
    };

    const onUp=e=>{
      const wasStarted=started;
      cleanup();
      if(!wasStarted)return;
      cardEl.dataset.dragSuppressedUntil=String(Date.now()+260);
      const dr=drawerEl?drawerEl.getBoundingClientRect():null;
      const droppedOutside=!dr||e.clientX<dr.left-12||e.clientY<dr.top-12||e.clientY>dr.bottom+12;
      if(droppedOutside&&typeof opts.onDropToDesktop==='function'){
        const lay=typeof calcAiPipLayout==='function'?calcAiPipLayout(1):null;
        const w=Math.round(lay?.w||260),h=Math.round(lay?.h||240);
        const dropBounds={
          x:Math.round(Math.max(12,Math.min(window.innerWidth-w-12,e.clientX-w/2))),
          y:Math.round(Math.max(44,Math.min(window.innerHeight-h-88,e.clientY-24))),
          width:w,
          height:h,
        };
        opts.onDropToDesktop(winId,dropBounds);
      }
    };

    window.addEventListener('pointermove',onMove,true);
    window.addEventListener('pointerup',onUp,true);
    window.addEventListener('pointercancel',onCancel,true);
  }

  function getDrawerDropTarget(clientX,clientY){
    const drawerEl=document.getElementById('ai-drawer');
    if(drawerEl&&drawerEl.classList.contains('open')){
      const r=drawerEl.getBoundingClientRect();
      if(clientX>=r.left-16&&clientX<=r.right+8&&clientY>=r.top-8&&clientY<=r.bottom+8)return 'drawer';
    }
    const btnEl=document.getElementById('at-ai-drawer');
    if(btnEl){
      const br=btnEl.getBoundingClientRect();
      if(br.width>0&&br.height>0&&clientX>=br.left-10&&clientX<=br.right+10&&clientY>=br.top-10&&clientY<=br.bottom+10)return 'button';
    }
    return null;
  }

  function isPointInDrawer(clientX,clientY){
    return !!getDrawerDropTarget(clientX,clientY);
  }

  function setDrawerDropHighlight(clientX,clientY){
    const hit=(clientX!=null&&clientY!=null)?getDrawerDropTarget(clientX,clientY):null;
    document.getElementById('ai-drawer')?.classList.toggle('drag-over',hit==='drawer');
    document.getElementById('at-ai-drawer')?.classList.toggle('drag-over',hit==='button');
    return !!hit;
  }

  window.panvoWinElements={
    registerElement,
    setElementContainer,
    unregisterElement,
    getElement,
    beginDragShield,
    endDragShield,
    startDrawerCardDrag,
    isPointInDrawer,
    setDrawerDropHighlight,
  };
})();

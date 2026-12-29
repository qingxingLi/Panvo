// Desktop grid & Dock
const GRID_COLS=16,GRID_ROWS=8;
const GRID_CELL_W=104,GRID_CELL_H=104,GRID_GAP=11;
const GRID_LOGICAL_W=GRID_COLS*GRID_CELL_W+(GRID_COLS-1)*GRID_GAP;
const GRID_LOGICAL_H=GRID_ROWS*GRID_CELL_H+(GRID_ROWS-1)*GRID_GAP;
let gridState={cols:GRID_COLS,rows:GRID_ROWS,gs:1,items:new Map()};
let dragMoved=false;
function updateGridScale(){
  const d=$('#desktop');if(!d)return 0.82;
  const W=d.clientWidth||(innerWidth-28),H=d.clientHeight||(innerHeight-122);
  const raw=Math.min(W/GRID_LOGICAL_W,H/GRID_LOGICAL_H);
  const gs=raw<0.68?Math.max(0.5,raw):0.82;
  d.style.setProperty('--gs',gs.toFixed(3));
  gridState.gs=gs;
  return gs;
}
function getWidgetSpan(w){
  const def=WIDGET_DEFS.find(x=>x.id===w.id);
  const sz=w.size||def?.defSize||'S';
  const entry=def?.sizes?.find(s=>s.k===sz)||def?.sizes?.[0]||{k:'S',w:2,h:2};
  return entry;
}
function resolveSavedSlot(saved,w,cols){
  if(!saved)return null;
  const col=saved.fromRight!=null?Math.max(0,cols-w-saved.fromRight):saved.col;
  const row=saved.row;
  if(!Number.isFinite(col)||!Number.isFinite(row))return null;
  return {col,row};
}
function saveGridSlot(key,col,row){
  store.gridLayout[key]={col,row};
}
function isAreaFree(occ,cols,rows,c,r,w,h){
  if(!Number.isFinite(c)||!Number.isFinite(r)||c<0||r<0||c+w>cols||r+h>rows)return false;
  for(let x=c;x<c+w;x++)for(let y=r;y<r+h;y++)if(occ.has(x+','+y))return false;
  return true;
}
function markArea(occ,c,r,w,h,val){
  for(let x=c;x<c+w;x++)for(let y=r;y<r+h;y++)occ.set(x+','+y,val);
}
function findNearestFreeSlot(occ,cols,rows,pc,pr,w,h,colFirst){
  pc=Number.isFinite(pc)?Math.max(0,Math.min(cols-w,pc)):0;
  pr=Number.isFinite(pr)?Math.max(0,Math.min(rows-h,pr)):0;
  if(colFirst){
    for(let c=0;c<=cols-w;c++)for(let r=0;r<=rows-h;r++)if(isAreaFree(occ,cols,rows,c,r,w,h))return {col:c,row:r};
    return null;
  }
  if(isAreaFree(occ,cols,rows,pc,pr,w,h))return {col:pc,row:pr};
  let best=null,bestD=1e9;
  for(let r=0;r<=rows-h;r++)for(let c=0;c<=cols-w;c++){
    if(!isAreaFree(occ,cols,rows,c,r,w,h))continue;
    const d=(c-pc)*(c-pc)+(r-pr)*(r-pr);
    if(d<bestD){bestD=d;best={col:c,row:r}}
  }
  return best;
}
function defaultWidgetSlot(id,wSpan){
  if(id==='search')return {col:Math.max(3,Math.floor((GRID_COLS-wSpan)/2)),row:0};
  if(id==='clock')return {col:GRID_COLS-wSpan,row:0};
  if(id==='recent')return {col:GRID_COLS-4,row:2};
  if(id==='weather')return {col:GRID_COLS-wSpan,row:2};
  if(id==='media')return {col:GRID_COLS-wSpan,row:4};
  return {col:Math.max(4,GRID_COLS-wSpan-2),row:0};
}
function setWidgetSize(w,szKey){
  const def=WIDGET_DEFS.find(x=>x.id===w.id);
  const nextSpan=def?.sizes?.find(s=>s.k===szKey)||def?.sizes?.[0]||{k:szKey,w:2,h:2};
  const key='w:'+w.uid;
  const card=$(`#desktop .wcard[data-wuid="${w.uid}"]`);
  if(card&&gridState.items&&gridState.occ){
    const oldItem=gridState.items.get(key);
    const occ=new Map();
    gridState.items.forEach((it,k)=>{if(k!==key)markArea(occ,it.col,it.row,it.w,it.h,k)});
    const pref=w.id==='search'
      ? {col:Math.max(0,Math.floor((GRID_COLS-nextSpan.w)/2)),row:oldItem?oldItem.row:0}
      : (oldItem?{col:oldItem.col,row:oldItem.row}:defaultWidgetSlot(w.id,nextSpan.w));
    const pos=findNearestFreeSlot(occ,GRID_COLS,GRID_ROWS,pref.col,pref.row,nextSpan.w,nextSpan.h,false);
    if(!pos){
      toast(t('desktop.widget.noSpace',{label:nextSpan.label||szKey,w:nextSpan.w,h:nextSpan.h}));
      return false;
    }
    w.size=szKey;
    markArea(occ,pos.col,pos.row,nextSpan.w,nextSpan.h,key);
    gridState.occ=occ;
    if(oldItem){oldItem.col=pos.col;oldItem.row=pos.row;oldItem.w=nextSpan.w;oldItem.h=nextSpan.h}
    store.gridLayout[key]={col:pos.col,row:pos.row};
    card.dataset.size=nextSpan.k;
    card.style.gridColumn=`${pos.col+1} / span ${nextSpan.w}`;
    card.style.gridRow=`${pos.row+1} / span ${nextSpan.h}`;
    if(w.id==='clock')renderClockCard(card);
    else if(w.id==='weather')renderWeatherCard(card,w);
    else if(w.id==='recent')renderRecentCard(card);
    else if(w.id==='media')renderMediaCard(card);
    else if(w.id==='sysmon')renderSysmonCard(card);
    else if(w.id==='pomodoro')renderPomodoroCard(card);
    else if(w.id==='notes')renderNotesCard(card,w);
    else if(w.id==='workspace')renderWorkspaceCard(card,w);
    save();
    return true;
  }
  w.size=szKey;save();renderDesktop();return true;
}
function buildWidgetEl(w){
  const span=getWidgetSpan(w);
  const card=document.createElement('div');
  card.className=`wcard w-${w.id}`;
  card.dataset.wid=w.id;
  card.dataset.wuid=w.uid;
  card.dataset.size=span.k;
  if(w.id==='search'){
    const curEng=getActiveEngine();
    const engOrigin=engineOriginOf(curEng.url);
    card.innerHTML=`
      <div class="ws-bar">
        <button class="ws-eng" title="${esc(t('desktop.search.engTitle',{name:curEng.name}))}" aria-label="${esc(curEng.name)}">${tileHTML(curEng.name,engOrigin,null,'ed-ic')}</button>
        <input placeholder="${esc(t('desktop.search.placeholder'))}">
        <span class="ws-kbd" title="${esc(t('desktop.search.cmdTitle'))}">${api?.platform==='win32'?'Ctrl+K':'⌘K'}</span>
      </div>
      <div class="ws-orbs">
        <button class="ws-orb" data-sact="new" title="${esc(t('desktop.search.newPage'))}">${svg('plus',18)}</button>
        <button class="ws-orb" data-sact="history" title="${esc(t('desktop.search.history'))}">${svg('history',17)}</button>
        <button class="ws-orb" data-sact="downloads" data-wonly="1" title="${esc(t('desktop.search.downloads'))}">${svg('download',17)}</button>
        <button class="ws-orb" data-sact="store" data-wonly="1" title="${esc(t('desktop.search.store'))}">${svg('store',17)}</button>
      </div>`;
    hydrateIcons(card);
    const bar=card.querySelector('.ws-bar'),engBtn=card.querySelector('.ws-eng'),inp=card.querySelector('input');
    engBtn.onclick=e=>{
      if(document.body.classList.contains('jiggle'))return;
      e.stopPropagation();
      closeSearchHistory();
      openEngineDropdown(engBtn);
    };
    inp.onfocus=()=>{
      if(document.body.classList.contains('jiggle'))return;
      if(Date.now()-winJustFocusedAt<300)return;
      closeEngineDropdown();
      openSearchHistory(bar,inp);
    };
    inp.addEventListener('pointerdown',()=>{
      if(document.body.classList.contains('jiggle'))return;
      api.focusDesktop?.();
      closeEngineDropdown();
      openSearchHistory(bar,inp);
    });
    inp.oninput=()=>{
      if(document.body.classList.contains('jiggle'))return;
      openSearchHistory(bar,inp);
    };
    const isSearchIme=attachImeGuard(inp);
    inp.onkeydown=e=>{
      if(e.isComposing||e.keyCode===229||isSearchIme(e))return;
      const drop=$('#sh-drop');
      const isOpen=drop?.classList.contains('show');
      if(isOpen&&(e.key==='ArrowDown'||e.key==='ArrowUp')){
        e.preventDefault();
        const rows=[...drop.querySelectorAll('.sh-row')];
        if(!rows.length)return;
        let idx=rows.findIndex(r=>r.classList.contains('act'));
        rows.forEach(r=>r.classList.remove('act'));
        idx=e.key==='ArrowDown'?(idx+1)%rows.length:(idx<=0?rows.length-1:idx-1);
        rows[idx].classList.add('act');
        rows[idx].scrollIntoView({block:'nearest'});
        return;
      }
      if(e.key==='Escape'&&isOpen){e.stopPropagation();closeSearchHistory();return}
      if(e.key==='Enter'){
        const actRow=isOpen?drop.querySelector('.sh-row.act'):null;
        const raw=(actRow?actRow.dataset.q:inp.value).trim();
        const u=resolveInputToUrl(raw);if(!u)return;
        recordSearchHistory(raw);
        inp.value='';closeSearchHistory();
        openWeb(u,null,false,bar,null,true);
      }
    };
    card.querySelector('.ws-kbd').onclick=e=>{
      if(document.body.classList.contains('jiggle'))return;
      e.stopPropagation();openCmdPalette();
    };
    card.querySelectorAll('.ws-orb').forEach(btn=>btn.onclick=e=>{
      if(document.body.classList.contains('jiggle'))return;
      e.stopPropagation();
      const act=btn.dataset.sact;
      if(act==='new'){
        const nw=getNewWindowTarget();
        openWeb(nw.url,nw.title,true,btn,null,false,{newWindow:true});
      }else if(act==='history'){
        openSystem('history');
      }else if(act==='downloads'){
        openSystem('downloads');
      }else if(act==='store'){
        openSystem('store',btn);
      }
    });
  }else if(w.id==='clock'){
    renderClockCard(card);
  }else if(w.id==='weather'){
    renderWeatherCard(card,w);
  }else if(w.id==='recent'){
    renderRecentCard(card);
  }else if(w.id==='media'){
    renderMediaCard(card);
  }else if(w.id==='sysmon'){
    renderSysmonCard(card);
  }else if(w.id==='pomodoro'){
    renderPomodoroCard(card);
  }else if(w.id==='notes'){
    renderNotesCard(card,w);
  }else if(w.id==='workspace'){
    renderWorkspaceCard(card,w);
  }
  const badge=document.createElement('div');
  badge.className='badge';badge.title=t('desktop.widget.removeFromDesktop');badge.innerHTML=svg('minus',13);
  badge.onclick=e=>{e.stopPropagation();removeWidgetInstance(w)};
  card.appendChild(badge);
  card.oncontextmenu=e=>{
    e.preventDefault();e.stopPropagation();
    closeSearchHistory(true);closeEngineDropdown();
    const def=WIDGET_DEFS.find(x=>x.id===w.id);
    const curSpan=getWidgetSpan(w);
    const szItems=(def?.sizes||[]).map(s=>[
      `${s.k===curSpan.k?'✓ ':'   '}${t('desktop.widget.sizeOption',{label:s.label,w:s.w,h:s.h})}`,
      ()=>setWidgetSize(w,s.k)
    ]);
    const extra=[];
    if(w.id==='weather')extra.push([t('desktop.widget.editWeather'),()=>openWeatherSettings(w),'sliders-horizontal']);
    if(w.id==='clock')extra.push([t('desktop.widget.syncCalendar'),()=>refreshCalendar(true),'rotate-cw']);
    if(w.id==='workspace')extra.push([t('desktop.widget.editWorkspace'),()=>openWorkspaceManager(w),'layers']);
    ctxMenu(e,[
      ...szItems,
      ...(extra.length?['-',...extra]:[]),
      '-',
      [t('desktop.widget.addWidget'),WIDGET_DEFS.map(d=>[d.name,()=>addWidgetInstance(d.id)]),'plus'],
      [t('desktop.widget.editLayout'),()=>{setJiggle(true);toast(t('desktop.widget.toastEditMode'))},'move'],
      [t('desktop.widget.removeFromDesktop'),()=>removeWidgetInstance(w),'minus'],
      [t('desktop.widget.resetGrid'),()=>{store.gridLayout={};store.widgets=defaultWidgets();save();renderDesktop();refreshAllWeathers(false);toast(t('desktop.widget.toastGridReset'))},'rotate-ccw'],
      '-',
      [t('desktop.widget.manageWidgets'),()=>openWidgetManager(),'layout-grid'],
    ]);
  };
  return card;
}
const GF_BACK_PATH='M0 72A42 42 0 0 1 42 30L132 30C162 30 168 0 198 0L298 0A42 42 0 0 1 340 42L340 230A42 42 0 0 1 298 272L42 272A42 42 0 0 1 0 230Z';
const GF_FRONT_PATH='M0 40A40 40 0 0 1 40 0L114 0C144 0 150 30 180 30L298 30A42 42 0 0 1 340 72L340 156A42 42 0 0 1 298 198L42 198A42 42 0 0 1 0 156Z';
const selectedDeskIds=new Set();
let openFolderId=null,folderPopDocDown=null;
function ensureDesktopFolders(){
  if(!Array.isArray(store.desktopFolders))store.desktopFolders=[];
  const validMap=new Map((store.bookmarks||[]).filter(b=>!b.private).map(b=>[b.id,b]));
  const seen=new Set();
  const kept=[];
  store.desktopFolders.forEach(f=>{
    if(!f||!f.id)return;
    const items=(Array.isArray(f.items)?f.items:[]).filter(id=>{
      if(!validMap.has(id)||seen.has(id))return false;
      seen.add(id);return true;
    });
    if(!items.length){delete store.gridLayout?.['f:'+f.id];return;}
    f.name=(f.name||t('desktop.folder.defaultName')).trim()||t('desktop.folder.defaultName');
    f.items=items;
    kept.push(f);
  });
  store.desktopFolders=kept;
  return seen;
}
function reflowDesktopIcons(opts){
  if(!store)return;
  const byName=!!opts?.byName;
  ensureWidgets();
  store.gridLayout=store.gridLayout||{};
  const inFolderIds=ensureDesktopFolders();
  const cols=GRID_COLS,rows=GRID_ROWS;
  const occ=new Map();
  store.widgets.filter(w=>w.enabled!==false).forEach(w=>{
    const span=getWidgetSpan(w);
    const key='w:'+w.uid;
    const saved=resolveSavedSlot(store.gridLayout[key],span.w,cols);
    const pref=saved||defaultWidgetSlot(w.id,span.w);
    const pos=findNearestFreeSlot(occ,cols,rows,pref.col,pref.row,span.w,span.h,false);
    if(pos){
      markArea(occ,pos.col,pos.row,span.w,span.h,key);
      store.gridLayout[key]={col:pos.col,row:pos.row};
    }
  });
  const getOrder=key=>{
    const g=gridState?.items?.get(key);
    if(g)return g.col*100+g.row;
    const s=store.gridLayout[key];
    if(s&&Number.isFinite(s.col)&&Number.isFinite(s.row))return s.col*100+s.row;
    return 999999;
  };
  const rawEntries=[
    ...store.desktopFolders.map((f,i)=>({key:'f:'+f.id,label:f.name||'',isFolder:true,ord:getOrder('f:'+f.id),idx:i,ref:f})),
    ...(store.sysDesktop||[]).map((id,i)=>{const s=sysAppMeta(id);return s?{key:'s:'+id,label:s.title||'',isFolder:false,isSys:true,ord:getOrder('s:'+id),idx:500+i,ref:id}:null}).filter(Boolean),
    ...store.bookmarks.filter(b=>b.onDesktop&&!b.private&&!inFolderIds.has(b.id)).map((b,i)=>({key:'b:'+b.id,label:b.title||'',isFolder:false,ord:getOrder('b:'+b.id),idx:1000+i,ref:b}))
  ];
  const seenKeys=new Set();
  const entries=rawEntries.filter(e=>{if(seenKeys.has(e.key))return false;seenKeys.add(e.key);return true;});
  if(byName){
    entries.sort((a,b)=>(a.isFolder!==b.isFolder?(a.isFolder?-1:1):a.label.localeCompare(b.label,'zh-CN')));
    store.desktopFolders=entries.filter(e=>e.isFolder).map(e=>e.ref);
    const sortedDesk=entries.filter(e=>!e.isFolder&&!e.isSys).map(e=>e.ref);
    const sortedSet=new Set(sortedDesk.map(b=>b.id));
    store.bookmarks=[...sortedDesk,...store.bookmarks.filter(b=>!sortedSet.has(b.id))];
  }else{
    entries.sort((a,b)=>a.ord!==b.ord?a.ord-b.ord:a.idx-b.idx);
  }
  Object.keys(store.gridLayout).forEach(k=>{if(k.startsWith('b:')||k.startsWith('f:')||k.startsWith('s:'))delete store.gridLayout[k]});
  entries.forEach(e=>{
    const pos=findNearestFreeSlot(occ,cols,rows,0,0,1,1,true);
    if(!pos)return;
    markArea(occ,pos.col,pos.row,1,1,e.key);
    store.gridLayout[e.key]={col:pos.col,row:pos.row};
  });
}
function buildGlassFolderHTML(folder,bmList){
  const uid='gf_'+folder.id.replace(/[^a-z0-9]/gi,'');
  const peek=bmList.slice(0,3);
  const n=peek.length;
  const sheetsHtml=peek.map((b,idx)=>{
    const slot=n===1?0:(n===2?(idx===0?-0.55:0.55):(idx-1));
    const depth=idx;
    return `<div class="gf-sheet" style="--gf-slot:${slot};--gf-depth:${depth}">${tileHTML(b.title,b.url)}</div>`;
  }).join('');
  return `<div class="gf-stage">
    <svg class="gf-back-svg" viewBox="0 0 340 272" fill="none" aria-hidden="true">
      <defs>
        <linearGradient id="${uid}-bg" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="rgba(255,255,255,0.52)"/>
          <stop offset="100%" stop-color="rgba(222,232,248,0.42)"/>
        </linearGradient>
      </defs>
      <path d="${GF_BACK_PATH}" fill="url(#${uid}-bg)" stroke="rgba(255,255,255,0.68)" stroke-width="5"/>
    </svg>
    <div class="gf-sheets">${sheetsHtml}</div>
    <div class="gf-front">
      <div class="gf-front-glass">
        <div class="gf-sheen"></div>
      </div>
      <svg class="gf-front-rim" viewBox="0 0 340 198" fill="none" aria-hidden="true">
        <defs>
          <linearGradient id="${uid}-rim" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stop-color="rgba(255,255,255,0.96)"/>
            <stop offset="45%" stop-color="rgba(255,255,255,0.38)"/>
            <stop offset="100%" stop-color="rgba(255,255,255,0.14)"/>
          </linearGradient>
        </defs>
        <path d="${GF_FRONT_PATH}" stroke="url(#${uid}-rim)" stroke-width="5"/>
      </svg>
    </div>
  </div>`;
}
function bumpFolderEl(fid){
  requestAnimationFrame(()=>{
    const el=$(`#desktop .icon.is-folder[data-fid="${fid}"]`);
    if(!el)return;
    el.classList.remove('gf-bump');
    void el.offsetWidth;
    el.classList.add('gf-bump');
  });
}
function createDesktopFolder(ids,slot,name){
  const uniq=[...new Set(ids)].filter(id=>store.bookmarks.some(b=>b.id===id&&!b.private));
  if(uniq.length<2)return null;
  ensureDesktopFolders();
  store.desktopFolders.forEach(f=>{f.items=f.items.filter(id=>!uniq.includes(id))});
  uniq.forEach(id=>{
    const b=store.bookmarks.find(x=>x.id===id);
    if(b)b.onDesktop=true;
    delete store.gridLayout['b:'+id];
  });
  const folder={id:'f'+Date.now().toString(36),name:name||t('desktop.folder.newName'),items:uniq};
  store.desktopFolders.push(folder);
  if(slot)saveGridSlot('f:'+folder.id,slot.col,slot.row);
  selectedDeskIds.clear();
  reflowDesktopIcons();
  save();renderDesktop(true);updateDeskEditBar();bumpFolderEl(folder.id);
  return folder;
}
function addItemsToFolder(fid,ids){
  ensureDesktopFolders();
  const folder=store.desktopFolders.find(f=>f.id===fid);
  if(!folder)return false;
  const add=[...new Set(ids)].filter(id=>!folder.items.includes(id)&&store.bookmarks.some(b=>b.id===id&&!b.private));
  if(!add.length)return false;
  store.desktopFolders.forEach(f=>{if(f.id!==fid)f.items=f.items.filter(id=>!add.includes(id))});
  add.forEach(id=>{
    const b=store.bookmarks.find(x=>x.id===id);
    if(b)b.onDesktop=true;
    delete store.gridLayout['b:'+id];
    folder.items.push(id);
  });
  selectedDeskIds.clear();
  reflowDesktopIcons();
  save();renderDesktop(true);updateDeskEditBar();bumpFolderEl(fid);
  return true;
}
function removeItemFromFolder(fid,bid){
  ensureDesktopFolders();
  const folder=store.desktopFolders.find(f=>f.id===fid);
  if(!folder)return;
  folder.items=folder.items.filter(id=>id!==bid);
  const bm=store.bookmarks.find(b=>b.id===bid);
  if(bm)bm.onDesktop=true;
  const fSlot=store.gridLayout['f:'+fid];
  if(!folder.items.length){
    store.desktopFolders=store.desktopFolders.filter(f=>f.id!==fid);
    delete store.gridLayout['f:'+fid];
    if(fSlot)saveGridSlot('b:'+bid,fSlot.col,fSlot.row);
    closeFolderPop();
  }
  reflowDesktopIcons();
  save();renderDesktop(true);
  if(openFolderId===fid){
    const nextF=store.desktopFolders.find(f=>f.id===fid);
    if(nextF)renderFolderPopBody(nextF);
    else closeFolderPop();
  }
}
function dissolveDesktopFolder(fid){
  ensureDesktopFolders();
  const folder=store.desktopFolders.find(f=>f.id===fid);
  if(!folder)return;
  const fSlot=store.gridLayout['f:'+fid];
  folder.items.forEach((bid,i)=>{
    const bm=store.bookmarks.find(b=>b.id===bid);
    if(bm)bm.onDesktop=true;
    if(i===0&&fSlot)saveGridSlot('b:'+bid,fSlot.col,fSlot.row);
  });
  store.desktopFolders=store.desktopFolders.filter(f=>f.id!==fid);
  delete store.gridLayout['f:'+fid];
  if(openFolderId===fid)closeFolderPop();
  reflowDesktopIcons();
  save();renderDesktop(true);toast(t('desktop.folder.toastDissolved',{name:folder.name}));
}
function commitOpenFolderName(){
  if(!openFolderId)return;
  const pop=$('#folder-pop');
  const inp=pop?.querySelector('.fp-title');
  const live=(store?.desktopFolders||[]).find(f=>f.id===openFolderId);
  if(!inp||!live)return;
  const v=(inp.value||'').trim()||t('desktop.folder.defaultName');
  if(v!==live.name){
    live.name=v;
    const lbl=$(`#desktop .icon.is-folder[data-fid="${live.id}"] > span`);
    if(lbl)lbl.textContent=v;
    save();
  }
  inp.value=live.name;
}
function closeFolderPop(){
  const pop=$('#folder-pop');
  if(!pop)return;
  commitOpenFolderName();
  openFolderId=null;
  pop.classList.remove('open','show');
  if(folderPopDocDown){removeEventListener('pointerdown',folderPopDocDown,true);folderPopDocDown=null;}
  layoutViews();
}
function renderFolderPopBody(folderOrId,focusName){
  const pop=$('#folder-pop');if(!pop)return;
  const fid=typeof folderOrId==='string'?folderOrId:folderOrId?.id;
  const folder=(store?.desktopFolders||[]).find(f=>f.id===fid);
  if(!folder){closeFolderPop();return;}
  const bms=folder.items.map(id=>store.bookmarks.find(b=>b.id===id&&!b.private)).filter(Boolean);
  pop.innerHTML=`
    <div class="fp-head">
      <input class="fp-title" value="${esc(folder.name)}" maxlength="24" aria-label="${esc(t('desktop.folder.nameLabel'))}">
      <span class="fp-cnt">${esc(t('desktop.folder.itemCount',{count:bms.length}))}</span>
      <button type="button" class="fp-act" id="fp-dissolve" title="${esc(t('desktop.folder.dissolve'))}">${svg('folder-open',14)}</button>
      <button type="button" class="fp-act" id="fp-close" title="${esc(t('desktop.folder.close'))}">${svg('x',14)}</button>
    </div>
    <div class="fp-grid">${bms.map(b=>`
      <div class="fp-item" data-bid="${esc(b.id)}">
        <button type="button" class="fp-out" title="${esc(t('desktop.folder.moveOut'))}">${svg('external-link',11)}</button>
        <div class="fp-tile">${tileHTML(b.title,b.url)}</div>
        <span>${esc(b.title)}</span>
      </div>`).join('')}</div>`;
  hydrateIcons(pop);
  const inp=pop.querySelector('.fp-title');
  inp.oninput=()=>{
    const live=(store?.desktopFolders||[]).find(f=>f.id===fid);
    const v=(inp.value||'').trim();
    if(live&&v){
      live.name=v;
      const lbl=$(`#desktop .icon.is-folder[data-fid="${fid}"] > span`);
      if(lbl)lbl.textContent=v;
    }
  };
  const isFolderIme=attachImeGuard(inp);
  inp.onblur=()=>commitOpenFolderName();
  inp.onkeydown=e=>{if(e.key==='Enter'){if(isFolderIme(e))return;e.preventDefault();commitOpenFolderName();inp.blur();}else if(e.key==='Escape'){e.stopPropagation();closeFolderPop();}};
  if(focusName)setTimeout(()=>{inp.focus();inp.select();},30);
  pop.querySelector('#fp-dissolve').onclick=()=>{
    const live=(store?.desktopFolders||[]).find(f=>f.id===fid);
    if(!live)return;
    confirmDlg(t('desktop.folder.dissolve'),t('desktop.folder.dissolveConfirm',{name:live.name,count:bms.length}),()=>dissolveDesktopFolder(fid));
  };
  pop.querySelector('#fp-close').onclick=()=>closeFolderPop();
  pop.querySelectorAll('.fp-item').forEach(it=>{
    const b=bms.find(x=>x.id===it.dataset.bid);if(!b)return;
    it.querySelector('.fp-out').onclick=e=>{e.stopPropagation();removeItemFromFolder(fid,b.id);toast(t('desktop.folder.toastMovedOut',{title:b.title}));};
    it.onclick=()=>{
      closeFolderPop();
      openWeb(b.url,b.title,false,it);
    };
    it.oncontextmenu=e=>{
      e.preventDefault();e.stopPropagation();
      ctxMenu(e,[
        [t('desktop.menu.open'),()=>{closeFolderPop();openWeb(b.url,b.title)},'external-link'],
        [t('desktop.menu.openNewWindow'),()=>{closeFolderPop();openWeb(b.url,b.title,true,null,null,false,{newWindow:true})},'app-window'],
        '-',
        [t('desktop.folder.moveOut'),()=>{removeItemFromFolder(fid,b.id);toast(t('desktop.folder.toastMovedOut',{title:b.title}))},'arrow-right'],
        [t('desktop.menu.moveToTrash'),()=>{confirmDlg(t('desktop.menu.moveToTrash'),t('desktop.menu.trashConfirm',{title:b.title}),()=>{removeItemFromFolder(fid,b.id);store.trash.unshift({...b,trashedAt:Date.now(),trashSource:'desktop'});store.bookmarks=store.bookmarks.filter(x=>x.id!==b.id);delete store.gridLayout['b:'+b.id];reflowDesktopIcons();save();renderDesktop(true);renderDock();toast(t('desktop.menu.toastTrashed',{title:b.title}));})},'trash-2'],
      ]);
    };
  });
}
function openFolderPop(folderOrId,anchorEl,focusName){
  closeCtxMenu();closeSearchHistory(true);closeEngineDropdown();
  const pop=$('#folder-pop');if(!pop)return;
  const fid=typeof folderOrId==='string'?folderOrId:folderOrId?.id;
  const live=(store?.desktopFolders||[]).find(f=>f.id===fid);
  if(!live)return;
  openFolderId=fid;
  renderFolderPopBody(fid,focusName);
  pop.style.left='-9999px';pop.style.top='-9999px';
  pop.classList.remove('show');
  pop.classList.add('open');
  const pr=pop.getBoundingClientRect();
  const ar=anchorEl?anchorEl.getBoundingClientRect():{left:innerWidth/2-40,top:innerHeight/2-40,width:80,height:80};
  const pw=pr.width||304,ph=pr.height||240;
  let x=ar.left+ar.width/2-pw/2;
  let y=ar.bottom+10;
  if(y+ph+96>innerHeight)y=Math.max(40,ar.top-ph-10);
  x=Math.max(14,Math.min(innerWidth-pw-14,x));
  y=Math.max(40,Math.min(innerHeight-ph-96,y));
  pop.style.left=Math.round(x)+'px';
  pop.style.top=Math.round(y)+'px';
  requestAnimationFrame(()=>{if(pop.classList.contains('open'))pop.classList.add('show')});
  layoutViews();
  if(folderPopDocDown)removeEventListener('pointerdown',folderPopDocDown,true);
  folderPopDocDown=ev=>{
    if(ev.target.closest?.('#folder-pop,#ctx,#confirmmodal'))return;
    closeFolderPop();
  };
  setTimeout(()=>{if(openFolderId===fid)addEventListener('pointerdown',folderPopDocDown,true);},0);
}
function updateDeskEditBar(){
  const bar=$('#desk-editbar');if(!bar)return;
  const inEdit=document.body.classList.contains('jiggle');
  bar.classList.toggle('show',inEdit);
  const inFolder=ensureDesktopFolders();
  const deskIcons=(store?.bookmarks||[]).filter(b=>b.onDesktop&&!b.private&&!inFolder.has(b.id));
  [...selectedDeskIds].forEach(id=>{if(!deskIcons.some(b=>b.id===id))selectedDeskIds.delete(id)});
  const cnt=selectedDeskIds.size;
  const cEl=$('#deb-count');if(cEl)cEl.textContent=t('desktop.editBar.selectedCount',{count:cnt});
  const allBtn=$('#deb-sel-all');
  if(allBtn)allBtn.textContent=deskIcons.length&&cnt===deskIcons.length?t('desktop.editBar.deselectAll'):t('desktop.editBar.selectAll');
  const mBtn=$('#deb-merge');if(mBtn)mBtn.disabled=cnt<2;
  const rBtn=$('#deb-remove');if(rBtn)rBtn.disabled=cnt<1;
  document.querySelectorAll('#desktop .icon[data-bid]').forEach(el=>{
    el.classList.toggle('selected',selectedDeskIds.has(el.dataset.bid));
  });
  layoutViews();
}
function toggleDeskSelect(bid){
  if(selectedDeskIds.has(bid))selectedDeskIds.delete(bid);
  else selectedDeskIds.add(bid);
  updateDeskEditBar();
}
function wireDeskEditBar(){
  const bar=$('#desk-editbar');
  if(!bar||bar._wired)return;
  bar._wired=true;
  $('#deb-sel-all')?.addEventListener('click',()=>{
    const inFolder=ensureDesktopFolders();
    const deskIcons=(store?.bookmarks||[]).filter(b=>b.onDesktop&&!b.private&&!inFolder.has(b.id));
    if(selectedDeskIds.size===deskIcons.length)selectedDeskIds.clear();
    else deskIcons.forEach(b=>selectedDeskIds.add(b.id));
    updateDeskEditBar();
  });
  $('#deb-merge')?.addEventListener('click',()=>{
    if(selectedDeskIds.size<2)return;
    const ids=[...selectedDeskIds];
    const firstSlot=store.gridLayout['b:'+ids[0]]||null;
    const f=createDesktopFolder(ids,firstSlot,t('desktop.folder.newName'));
    if(f)toast(t('desktop.editBar.toastMerged',{count:ids.length,name:f.name}));
  });
  $('#deb-remove')?.addEventListener('click',()=>{
    if(!selectedDeskIds.size)return;
    const ids=[...selectedDeskIds];
    ids.forEach(id=>{
      const b=store.bookmarks.find(x=>x.id===id);
      if(b)b.onDesktop=false;
      delete store.gridLayout['b:'+id];
    });
    selectedDeskIds.clear();
    reflowDesktopIcons();
    save();renderDesktop(true);updateDeskEditBar();
    toast(t('desktop.editBar.toastRemoved',{count:ids.length}));
  });
  $('#deb-done')?.addEventListener('click',()=>setJiggle(false));
}
function resetDesktopLayout(){
  store.gridLayout={};
  store.desktopFolders=[];
  store.widgets=defaultWidgets();
  if((store.bookmarks||[]).every(b=>!b.onDesktop)){
    store.bookmarks.filter(b=>!b.private).slice(0,12).forEach(b=>{b.onDesktop=true});
  }
  selectedDeskIds.clear();
  closeFolderPop();
  setJiggle(false);
  save();renderDesktop();refreshAllWeathers(false);
  toast(t('desktop.toastLayoutReset'));
}
function clearDesktop(){
  (store.bookmarks||[]).forEach(b=>{b.onDesktop=false});
  store.sysDesktop=[];
  store.desktopFolders=[];
  store.gridLayout={};
  store.widgets=[];
  selectedDeskIds.clear();
  closeFolderPop();
  setJiggle(false);
  save();renderDesktop();
  toast(t('desktop.toastCleared'));
}
function renderDesktop(animate){
  if(!store)return;
  wireDeskEditBar();
  closeSearchHistory(true);
  closeEngineDropdown();
  ensureWidgets();
  store.gridLayout=store.gridLayout||{};
  const inFolderIds=ensureDesktopFolders();
  const d=$('#desktop');if(!d)return;
  const prevRects=animate?new Map():null;
  if(prevRects){
    d.querySelectorAll(':scope > .icon[data-gkey]').forEach(node=>{
      prevRects.set(node.dataset.gkey,node.getBoundingClientRect());
    });
  }
  const cols=GRID_COLS,rows=GRID_ROWS;
  const gs=updateGridScale();
  d.innerHTML='<div id="grid-ghost"></div>';
  const occ=new Map();
  const placed=new Map();
  store.widgets.filter(w=>w.enabled!==false).forEach(w=>{
    const span=getWidgetSpan(w);
    const key='w:'+w.uid;
    const saved=resolveSavedSlot(store.gridLayout[key],span.w,cols);
    const pref=saved||defaultWidgetSlot(w.id,span.w);
    const pos=findNearestFreeSlot(occ,cols,rows,pref.col,pref.row,span.w,span.h,false);
    if(!pos)return;
    markArea(occ,pos.col,pos.row,span.w,span.h,key);
    const item={key,kind:'widget',widget:w,col:pos.col,row:pos.row,w:span.w,h:span.h};
    placed.set(key,item);
    const card=buildWidgetEl(w);
    card.style.gridColumn=`${pos.col+1} / span ${span.w}`;
    card.style.gridRow=`${pos.row+1} / span ${span.h}`;
    attachGridItemDrag(card,item);
    d.appendChild(card);
  });
  store.desktopFolders.forEach(folder=>{
    const key='f:'+folder.id;
    const saved=resolveSavedSlot(store.gridLayout[key],1,cols);
    const pos=saved
      ?findNearestFreeSlot(occ,cols,rows,saved.col,saved.row,1,1,false)
      :findNearestFreeSlot(occ,cols,rows,0,0,1,1,true);
    if(!pos)return;
    markArea(occ,pos.col,pos.row,1,1,key);
    const item={key,kind:'folder',folder,col:pos.col,row:pos.row,w:1,h:1};
    placed.set(key,item);
    const bms=folder.items.map(id=>store.bookmarks.find(b=>b.id===id&&!b.private)).filter(Boolean);
    const el=document.createElement('div');
    el.className='icon is-folder';
    el.dataset.fid=folder.id;
    el.dataset.gkey=key;
    el.style.gridColumn=`${pos.col+1} / span 1`;
    el.style.gridRow=`${pos.row+1} / span 1`;
    el.innerHTML=`<div class="badge" title="${esc(t('desktop.folder.dissolve'))}">${svg('minus',13)}</div><div class="tile-wrap gf-wrap">${buildGlassFolderHTML(folder,bms)}</div><span>${esc(folder.name)}</span>`;
    const fid=folder.id;
    el.onclick=()=>{
      if(dragMoved)return;
      openFolderPop(fid,el,document.body.classList.contains('jiggle'));
    };
    attachGridItemDrag(el,item);
    el.querySelector('.badge').onclick=e=>{
      e.stopPropagation();
      const live=(store?.desktopFolders||[]).find(f=>f.id===fid);
      if(!live)return;
      confirmDlg(t('desktop.folder.dissolve'),t('desktop.folder.dissolveConfirm',{name:live.name,count:live.items.length}),()=>dissolveDesktopFolder(fid));
    };
    el.oncontextmenu=e=>{
      e.preventDefault();e.stopPropagation();
      const live=(store?.desktopFolders||[]).find(f=>f.id===fid);
      if(!live)return;
      ctxMenu(e,[
        [t('desktop.folder.open'),()=>openFolderPop(fid,el,false),'folder-open'],
        [t('desktop.folder.rename'),()=>openFolderPop(fid,el,true),'pencil'],
        '-',
        [t('desktop.menu.editLayout'),()=>{setJiggle(true);toast(t('desktop.menu.toastEditFolder'))},'move'],
        '-',
        [t('desktop.folder.dissolve'),()=>confirmDlg(t('desktop.folder.dissolve'),t('desktop.folder.dissolveConfirm',{name:live.name,count:live.items.length}),()=>dissolveDesktopFolder(fid)),'trash-2'],
      ]);
    };
    d.appendChild(el);
  });
  (store.sysDesktop||[]).forEach(sid=>{
    const sys=sysAppMeta(sid);if(!sys)return;
    const key='s:'+sid;
    const saved=resolveSavedSlot(store.gridLayout[key],1,cols);
    const pos=saved
      ?findNearestFreeSlot(occ,cols,rows,saved.col,saved.row,1,1,false)
      :findNearestFreeSlot(occ,cols,rows,0,0,1,1,true);
    if(!pos)return;
    markArea(occ,pos.col,pos.row,1,1,key);
    const item={key,kind:'sysicon',sysId:sid,col:pos.col,row:pos.row,w:1,h:1};
    placed.set(key,item);
    const el=document.createElement('div');
    el.className='icon is-sys';
    el.dataset.sid=sid;el.dataset.gkey=key;
    el.style.gridColumn=`${pos.col+1} / span 1`;
    el.style.gridRow=`${pos.row+1} / span 1`;
    el.innerHTML=`<div class="badge" title="${esc(t('desktop.menu.removeFromDesktop'))}">${svg('minus',13)}</div><div class="tile-wrap">${tileHTML(sys.title,null,sys.icon)}</div><span>${esc(sys.title)}</span>`;
    el.onclick=()=>{
      if(dragMoved||document.body.classList.contains('jiggle'))return;
      sys.fn(el);
    };
    attachGridItemDrag(el,item);
    el.querySelector('.badge').onclick=e=>{e.stopPropagation();setSysOnDesktop(sid,false);};
    el.oncontextmenu=e=>{
      e.preventDefault();e.stopPropagation();
      const canPinDock=SYS_LEFT.some(x=>x.id===sid)&&!SYS_DOCK_LOCKED.has(sid);
      const inDock=canPinDock&&isSysInDock(sid);
      ctxMenu(e,[
        [t('desktop.menu.open'),()=>sys.fn(el),'external-link'],
        ...(canPinDock?[[t(inDock?'launchpad.ctx.removeFromDock':'desktop.menu.pinToDock'),()=>setSysInDock(sid,!inDock),'pin']]:[]),
        '-',
        [t('desktop.menu.editLayout'),()=>{setJiggle(true);toast(t('desktop.menu.toastEditIcon'))},'move'],
        [t('desktop.menu.removeFromDesktop'),()=>setSysOnDesktop(sid,false),'minus'],
      ]);
    };
    d.appendChild(el);
  });
  store.bookmarks.filter(b=>b.onDesktop&&!b.private&&!inFolderIds.has(b.id)).forEach(b=>{
    const key='b:'+b.id;
    const saved=resolveSavedSlot(store.gridLayout[key],1,cols);
    const pos=saved
      ?findNearestFreeSlot(occ,cols,rows,saved.col,saved.row,1,1,false)
      :findNearestFreeSlot(occ,cols,rows,0,0,1,1,true);
    if(!pos)return;
    markArea(occ,pos.col,pos.row,1,1,key);
    const item={key,kind:'icon',bookmark:b,col:pos.col,row:pos.row,w:1,h:1};
    placed.set(key,item);
    const el=document.createElement('div');
    el.className='icon'+(selectedDeskIds.has(b.id)?' selected':'');
    el.dataset.bid=b.id;el.dataset.gkey=key;
    el.style.gridColumn=`${pos.col+1} / span 1`;
    el.style.gridRow=`${pos.row+1} / span 1`;
    el.innerHTML=`<div class="badge">${svg('minus',13)}</div><div class="sel-chk">${svg('check',11)}</div><div class="tile-wrap">${tileHTML(b.title,b.url)}</div><span>${esc(b.title)}</span>`;
    el.onclick=()=>{
      if(dragMoved)return;
      if(document.body.classList.contains('jiggle')){toggleDeskSelect(b.id);return;}
      openWeb(b.url,b.title,false,el);
    };
    attachGridItemDrag(el,item);
    el.querySelector('.badge').onclick=e=>{e.stopPropagation();
      confirmDlg(t('desktop.menu.moveToTrash'),t('desktop.menu.trashConfirm',{title:b.title}),()=>{
        store.trash.unshift({...b,trashedAt:Date.now(),trashSource:'desktop'});store.bookmarks=store.bookmarks.filter(x=>x.id!==b.id);
        delete store.gridLayout[key];selectedDeskIds.delete(b.id);reflowDesktopIcons();
        save();renderDesktop(true);renderDock();updateDeskEditBar();toast(t('desktop.menu.toastTrashed',{title:b.title}));});};
    el.oncontextmenu=e=>{e.preventDefault();
      const sk=siteKeyOf(b.url),bgOn=!!(sk&&badgeBgSites[sk]);
      ctxMenu(e,[
      [t('desktop.menu.open'),()=>openWeb(b.url,b.title),'external-link'],
      [t('desktop.menu.openNewWindow'),()=>openWeb(b.url,b.title,true,null,null,false,{newWindow:true}),'app-window'],
      [t('desktop.menu.multiAccount'),buildProfileMenuItems(b.url,b.title),'users'],
      [t('desktop.menu.pinToDock'),()=>{if(!store.dockPins.includes(b.id))store.dockPins.push(b.id);save();renderDock()},'pin'],
      [bgOn?t('desktop.menu.bgBadgeOn'):t('desktop.menu.bgBadgeOff'),()=>toggleBgBadgeFor(b.url,b.title),'bell'],'-',
      [t('desktop.menu.edit'),()=>editBookmark(b),'pencil'],
      [t('desktop.menu.changeIcon'),()=>openIconPicker(b),'image'],
      [t('desktop.menu.editLayout'),()=>{setJiggle(true);toast(t('desktop.menu.toastEditIcon'))},'move'],'-',
      [t('desktop.menu.removeFromDesktop'),()=>{b.onDesktop=false;delete store.gridLayout[key];reflowDesktopIcons();save();renderDesktop(true)},'minus'],
      [t('desktop.menu.moveToTrash'),()=>{store.trash.unshift({...b,trashedAt:Date.now(),trashSource:'desktop'});store.bookmarks=store.bookmarks.filter(x=>x.id!==b.id);delete store.gridLayout[key];reflowDesktopIcons();save();renderDesktop(true);renderDock()},'trash-2'],
    ])};
    d.appendChild(el);
  });
  gridState={cols,rows,gs,occ,items:placed};
  hydrateIcons(d);
  syncDesktopBadges();
  updateClockWidget();
  if(prevRects&&prevRects.size){
    const moved=[];
    d.querySelectorAll(':scope > .icon[data-gkey]').forEach(node=>{
      const oldR=prevRects.get(node.dataset.gkey);if(!oldR)return;
      const newR=node.getBoundingClientRect();
      const dx=oldR.left-newR.left,dy=oldR.top-newR.top;
      if(Math.abs(dx)>1||Math.abs(dy)>1){
        node.style.transform=`translate3d(${dx}px,${dy}px,0)`;
        moved.push(node);
      }
    });
    if(moved.length){
      requestAnimationFrame(()=>{
        moved.forEach(n=>{n.classList.add('flip');n.style.transform='';});
        setTimeout(()=>moved.forEach(n=>n.classList.remove('flip')),300);
      });
    }
  }
  if(document.body.classList.contains('jiggle'))updateDeskEditBar();
}
function setJiggle(on){
  if(on){closeSearchHistory(true);closeEngineDropdown();closeFolderPop();}
  else{selectedDeskIds.clear();}
  document.body.classList.toggle('jiggle',!!on);
  updateDeskEditBar();
}
$('#desktop').addEventListener('click',e=>{
  if(e.target.id==='desktop'){
    closeFolderPop();
    setJiggle(false);
    if(wsEditingUid){wsEditingUid=null;refreshAllWorkspaceCards()}
  }
});

function attachGridItemDrag(el,item){
  el.addEventListener('pointerdown',e=>{
    if(e.button!==0||e.target.closest('.badge'))return;
    const inEdit=document.body.classList.contains('jiggle');
    if(!inEdit&&item.kind==='widget'&&e.target.closest('input,textarea,button,.ws-eng,.ws-kbd,.ws-orb,.ww-city,.wt-chk,.wt-del,.wr-it,.wm-btn,.wm-prog,.wm-src,.wm-quick,.pm-m,.pm-btn,.pm-rst,.wn-dot,.ws-site,.ws-go,.ws-tab,.ws-add-tile,.ws-sdel,.ws-done'))return;
    const sx=e.clientX,sy=e.clientY;
    let canDrag=inEdit,active=false,clone=null,offX=0,offY=0,baseLeft=0,baseTop=0,dr=null,dockR=null,lastTarget=null,hoverDropEl=null;
    const clearHoverDrop=()=>{
      if(hoverDropEl){hoverDropEl.classList.remove('folder-drop');hoverDropEl=null;}
    };
    const pressT=inEdit?null:setTimeout(()=>{
      canDrag=true;dragMoved=true;
      setJiggle(true);
      toast(t('desktop.menu.toastEditLongPress'));
      setTimeout(()=>{if(!active)dragMoved=false},260);
    },460);
    const startDrag=ev=>{
      active=true;dragMoved=true;
      const r=el.getBoundingClientRect();
      baseLeft=r.left;baseTop=r.top;
      offX=ev.clientX-r.left;offY=ev.clientY-r.top;
      dr=$('#desktop').getBoundingClientRect();
      dockR=$('#dock').getBoundingClientRect();
      clone=el.cloneNode(true);
      clone.className=item.kind==='widget'?`wcard w-${item.widget.id} wcard-clone`:(item.kind==='folder'?'icon is-folder drag-clone':'icon drag-clone');
      clone.style.setProperty('--gs',String(gridState.gs||1));
      clone.querySelector('.badge')?.remove();
      clone.querySelector('.sel-chk')?.remove();
      if(item.kind==='icon'&&selectedDeskIds.has(item.bookmark.id)&&selectedDeskIds.size>1){
        const cnt=document.createElement('div');cnt.className='drag-multi-cnt';cnt.textContent=String(selectedDeskIds.size);
        clone.appendChild(cnt);
      }
      clone.style.width=r.width+'px';clone.style.height=r.height+'px';
      clone.style.left=baseLeft+'px';clone.style.top=baseTop+'px';
      document.body.appendChild(clone);hydrateIcons(clone);
      el.classList.add('drag-src');
    };
    const move=ev=>{
      const dist=Math.hypot(ev.clientX-sx,ev.clientY-sy);
      if(!canDrag){if(dist>8&&pressT)clearTimeout(pressT);return}
      if(!active){if(dist<6)return;startDrag(ev)}
      const tx=ev.clientX-offX-baseLeft,ty=ev.clientY-offY-baseTop;
      clone.style.transform=`translate3d(${tx}px,${ty}px,0)`;
      const ghost=$('#grid-ghost');
      if(item.kind==='icon'&&dockR){
        const overDock=ev.clientY>dockR.top-8&&ev.clientX>dockR.left&&ev.clientX<dockR.right;
        $('#dock').style.boxShadow=overDock?'0 0 0 2.5px rgba(50,145,255,.85),0 24px 70px rgba(31,38,64,.18)':'';
        if(overDock){clearHoverDrop();ghost?.classList.remove('show');lastTarget={dock:true};return}
      }
      const {cols,rows,gs,occ,items}=gridState;
      const gapPx=GRID_GAP*gs;
      const stepX=(dr.width+gapPx)/cols,stepY=(dr.height+gapPx)/rows;
      const itemLeft=ev.clientX-offX,itemTop=ev.clientY-offY;
      const tc=Math.max(0,Math.min(cols-item.w,Math.round((itemLeft-dr.left)/stepX)));
      const tr=Math.max(0,Math.min(rows-item.h,Math.round((itemTop-dr.top)/stepY)));
      const blockers=new Set();
      for(let x=tc;x<tc+item.w;x++)for(let y=tr;y<tr+item.h;y++){
        const k=occ.get(x+','+y);if(k&&k!==item.key)blockers.add(k);
      }
      const bArr=[...blockers];
      let valid=bArr.length===0,swapKey=null,toTrash=false,mergeIcon=null,intoFolder=null;
      clearHoverDrop();
      if(!valid&&item.w===1&&item.h===1&&bArr.length===1){
        const other=items.get(bArr[0]);
        if(other&&other.w===1&&other.h===1){
          if(item.kind==='icon'&&other.kind==='trash'){valid=true;toTrash=true}
          else if(item.kind==='icon'&&other.kind==='folder'){
            valid=true;intoFolder=other.folder;
            hoverDropEl=$(`#desktop .icon.is-folder[data-fid="${other.folder.id}"]`);
            hoverDropEl?.classList.add('folder-drop');
          }else if(item.kind==='icon'&&other.kind==='icon'){
            valid=true;mergeIcon=other;
            hoverDropEl=$(`#desktop .icon[data-bid="${other.bookmark.id}"]`);
            hoverDropEl?.classList.add('folder-drop');
          }else{
            valid=true;swapKey=other.key;
          }
        }
      }
      lastTarget={col:tc,row:tr,valid,swapKey,toTrash,mergeIcon,intoFolder};
      if(ghost){
        if(intoFolder||mergeIcon){
          ghost.classList.remove('show','invalid');
        }else{
          ghost.style.gridColumn=`${tc+1} / span ${item.w}`;
          ghost.style.gridRow=`${tr+1} / span ${item.h}`;
          ghost.style.borderRadius=item.widget?.id==='search'?'999px':(item.kind==='widget'?'28px':'20px');
          ghost.classList.add('show');
          ghost.classList.toggle('invalid',!valid);
        }
      }
    };
    const up=()=>{
      if(pressT)clearTimeout(pressT);
      removeEventListener('pointermove',move);removeEventListener('pointerup',up);removeEventListener('pointercancel',up);
      $('#dock').style.boxShadow='';
      clearHoverDrop();
      $('#grid-ghost')?.classList.remove('show','invalid');
      if(!active)return;
      clone?.remove();el.classList.remove('drag-src');
      setTimeout(()=>dragMoved=false,80);
      if(!lastTarget)return;
      if(lastTarget.dock&&item.kind==='icon'){
        if(!store.dockPins.includes(item.bookmark.id)){store.dockPins.push(item.bookmark.id);toast(t('desktop.dock.toastPinned',{title:item.bookmark.title}))}
        save();renderDesktop();renderDock();return;
      }
      if(lastTarget.toTrash&&item.kind==='icon'){
        const b=item.bookmark;
        store.trash.unshift({...b,trashedAt:Date.now(),trashSource:'desktop'});store.bookmarks=store.bookmarks.filter(x=>x.id!==b.id);
        delete store.gridLayout[item.key];
        reflowDesktopIcons();
        save();renderDesktop(true);renderDock();toast(t('desktop.menu.toastTrashed',{title:b.title}));return;
      }
      if(lastTarget.intoFolder&&item.kind==='icon'){
        const dragIds=(selectedDeskIds.has(item.bookmark.id)&&selectedDeskIds.size>1)?[...selectedDeskIds]:[item.bookmark.id];
        if(addItemsToFolder(lastTarget.intoFolder.id,dragIds)){
          toast(t('desktop.folder.toastAdded',{count:dragIds.length,name:lastTarget.intoFolder.name}));
        }
        return;
      }
      if(lastTarget.mergeIcon&&item.kind==='icon'){
        const dragIds=(selectedDeskIds.has(item.bookmark.id)&&selectedDeskIds.size>1)?[...selectedDeskIds]:[item.bookmark.id];
        const ids=[lastTarget.mergeIcon.bookmark.id,...dragIds.filter(id=>id!==lastTarget.mergeIcon.bookmark.id)];
        const f=createDesktopFolder(ids,{col:lastTarget.mergeIcon.col,row:lastTarget.mergeIcon.row},t('desktop.folder.newName'));
        if(f)toast(t('desktop.folder.toastMerged',{name:f.name}));
        return;
      }
      if(lastTarget.valid){
        if(lastTarget.swapKey)saveGridSlot(lastTarget.swapKey,item.col,item.row);
        saveGridSlot(item.key,lastTarget.col,lastTarget.row);
        save();renderDesktop(true);
      }
    };
    addEventListener('pointermove',move);addEventListener('pointerup',up);addEventListener('pointercancel',up);
  });
}

const SYS_LEFT=[
 {id:'launchpad',get title(){return t('desktop.dock.launchpad')},icon:'layout-grid',fn:()=>showOverlay($('#launchpad')?.classList.contains('open')?null:'launchpad')},
 {id:'store',get title(){return t('desktop.dock.store')},icon:'store',fn:el=>openSystem('store',el)},
 {id:'history',get title(){return t('desktop.dock.history')},icon:'history',fn:el=>openSystem('history',el)},
 {id:'settings',get title(){return t('desktop.dock.settings')},icon:'settings',fn:el=>openSystem('settings',el)},
];
const SYS_RIGHT=[
 {id:'downloads',get title(){return t('desktop.dock.downloads')},icon:'download',fn:el=>openSystem('downloads',el)},
 {id:'trash',get title(){return t('desktop.dock.trash')},icon:'trash-2',fn:el=>openSystem('trash',el)},
];
const knownSubdomainAppsFe=new Set();
const multiProductRootsFe=new Set();
function rebuildKnownSubdomainSets(sites){
  knownSubdomainAppsFe.clear();multiProductRootsFe.clear();
  const rootSubMap=new Map();
  for(const s of (sites||[])){
    if(!s||!s.url)continue;
    const h=normHostOf(s.url);
    const root=rootDomainOf(s.url);
    if(!h||!root||h===root)continue;
    knownSubdomainAppsFe.add(h);
    if(!rootSubMap.has(root))rootSubMap.set(root,new Set());
    rootSubMap.get(root).add(h);
  }
  for(const [r,set] of rootSubMap.entries()){
    if(set.size>=2)multiProductRootsFe.add(r);
  }
}
let _bmHostCacheRef=null,_bmHostCacheLen=-1,_bmHostCacheVer=-1,_bmHostCacheSet=new Set();
function _getBookmarkHostSet(){
  const bms=store?.bookmarks||[],ver=window._bmCacheVer||0;
  if(_bmHostCacheRef===bms&&_bmHostCacheLen===bms.length&&_bmHostCacheVer===ver)return _bmHostCacheSet;
  _bmHostCacheRef=bms;_bmHostCacheLen=bms.length;_bmHostCacheVer=ver;
  const s=new Set();
  for(const b of bms){const bh=normHostOf(b?.url);if(bh)s.add(bh);}
  _bmHostCacheSet=s;
  return s;
}
function siteKeyOf(rawUrl){
  return resolveSiteKey(rawUrl,{
    hasBookmarkHost:h=>_getBookmarkHostSet().has(h),
    knownSubdomainApps:knownSubdomainAppsFe,
    multiProductRoots:multiProductRootsFe,
  });
}
function findBookmarkForUrl(url,appKey){
  const bms=store?.bookmarks||[];
  if(!url||!bms.length)return null;
  const norm=typeof normalizeBookmarkUrl==='function'?normalizeBookmarkUrl(url):'';
  const exact=bms.find(b=>b.url===url||(norm&&normalizeBookmarkUrl(b.url)===norm));
  if(exact)return exact;
  const h=normHostOf(url);
  if(h){
    const byHost=bms.find(b=>normHostOf(b.url)===h);
    if(byHost)return byHost;
  }
  const sk=appKey||siteKeyOf(url);
  if(sk){
    const byKey=bms.find(b=>siteKeyOf(b.url)===sk);
    if(byKey)return byKey;
  }
  return null;
}
function winAppKeyOf(w){
  if(!w)return '';
  if(w.siteKey)return w.siteKey;
  const ref=(w.dockUrl&&!w.dockUrl.startsWith('about:'))?w.dockUrl:w.url;
  return siteKeyOf(ref);
}
let siteBadges={},badgeBgSites={};
function badgeTextForKey(sk){
  const info=sk&&siteBadges[sk];
  if(!info)return '';
  if(info.count>0)return info.count>99?'99+':String(info.count);
  return info.dot?'•':'';
}
function syncDesktopBadges(){
  const bms=store?.bookmarks||[];
  document.querySelectorAll('#desktop .icon[data-bid]').forEach(el=>{
    const b=bms.find(x=>x.id===el.dataset.bid);
    const txt=b?badgeTextForKey(siteKeyOf(b.url)):'';
    const hostEl=el.querySelector('.tile-wrap')||el;
    let nb=hostEl.querySelector('.nbadge');
    if(txt){
      if(!nb){nb=document.createElement('div');nb.className='nbadge';hostEl.appendChild(nb);}
      const isDot=txt==='•';
      nb.classList.toggle('dot-only',isDot);
      nb.textContent=isDot?'':txt;
    }else if(nb)nb.remove();
  });
  document.querySelectorAll('#desktop .icon.is-folder[data-fid]').forEach(el=>{
    const folder=(store?.desktopFolders||[]).find(f=>f.id===el.dataset.fid);
    let total=0,hasDot=false;
    (folder?.items||[]).forEach(id=>{
      const b=bms.find(x=>x.id===id);
      const info=b?siteBadges[siteKeyOf(b.url)]:null;
      if(info?.count>0)total+=info.count;
      else if(info?.dot)hasDot=true;
    });
    const txt=total>0?(total>99?'99+':String(total)):(hasDot?'•':'');
    const hostEl=el.querySelector('.tile-wrap')||el;
    let nb=hostEl.querySelector('.nbadge');
    if(txt){
      if(!nb){nb=document.createElement('div');nb.className='nbadge';hostEl.appendChild(nb);}
      const isDot=txt==='•';
      nb.classList.toggle('dot-only',isDot);
      nb.textContent=isDot?'':txt;
    }else if(nb)nb.remove();
  });
}
async function toggleBgBadgeFor(url,title){
  const r=await api.toggleBgBadge?.(url,title).catch(()=>null);
  if(!r?.ok)return;
  siteBadges=r.badges||{};badgeBgSites=r.bgSites||{};
  syncDesktopBadges();renderDock();
  toast(t(r.enabled?'desktop.badge.enabled':'desktop.badge.disabled',{name:title||r.siteKey}));
}
const SYS_DOCK_LOCKED=new Set(['downloads','trash']);
function sysAppMeta(id){
  return SYS_LEFT.find(x=>x.id===id)||SYS_RIGHT.find(x=>x.id===id)||(typeof SYSTEM!=='undefined'&&SYSTEM[id]?{id,title:SYSTEM[id].title,icon:SYSTEM[id].icon,fn:el=>openSystem(id,el)}:null);
}
function isSysInDock(id){
  if(SYS_DOCK_LOCKED.has(id))return true;
  return !(store?.sysDockHidden||[]).includes(id);
}
function setSysInDock(id,on){
  if(SYS_DOCK_LOCKED.has(id))return;
  store.sysDockHidden=Array.isArray(store.sysDockHidden)?store.sysDockHidden:[];
  if(on)store.sysDockHidden=store.sysDockHidden.filter(x=>x!==id);
  else if(!store.sysDockHidden.includes(id))store.sysDockHidden.push(id);
  save();renderDock();
  const s=sysAppMeta(id);
  if(s)toast(t(on?'desktop.dock.toastPinned':'launchpad.ctx.removedDock',{title:s.title}));
}
function isSysOnDesktop(id){
  return (store?.sysDesktop||[]).includes(id);
}
function setSysOnDesktop(id,on){
  store.sysDesktop=Array.isArray(store.sysDesktop)?store.sysDesktop:[];
  if(on){
    if(!store.sysDesktop.includes(id))store.sysDesktop.push(id);
  }else{
    store.sysDesktop=store.sysDesktop.filter(x=>x!==id);
    if(store.gridLayout)delete store.gridLayout['s:'+id];
  }
  reflowDesktopIcons();save();renderDesktop(true);
  const s=sysAppMeta(id);
  if(s)toast(t(on?'launchpad.ctx.addedDesktop':'launchpad.ctx.removedDesktop',{title:s.title}));
}
function dockItems(){
  const sysLeft=SYS_LEFT.filter(s=>isSysInDock(s.id)).map(s=>{
    const isRun=windows.has('sys:'+s.id);
    const onDesk=isSysOnDesktop(s.id);
    const menu=[
      [t('desktop.menu.open'),()=>s.fn()],
      ...(isRun?[[t('desktop.dock.minimize'),()=>minimizeWindow('sys:'+s.id)],[t('desktop.dock.closeWindow'),()=>closeWindow('sys:'+s.id)]]:[]),
      '-',
      [t(onDesk?'launchpad.ctx.removeFromDesktop':'launchpad.ctx.addToDesktop'),()=>setSysOnDesktop(s.id,!onDesk),'monitor'],
      ...(!SYS_DOCK_LOCKED.has(s.id)?[[t('desktop.dock.unpin'),()=>setSysInDock(s.id,false),'pin']]:[]),
    ];
    return {...s,key:'sysbtn:'+s.id,running:isRun,badge:0,menu};
  });
  const pinned=(store.dockPins||[]).map(id=>store.bookmarks.find(b=>b.id===id&&!b.private)).filter(Boolean)
    .map(b=>{const bk=siteKeyOf(b.url),bgOn=!!(bk&&badgeBgSites[bk]);
      const matchEntry=[...windows.entries()].find(([,w])=>w.kind==='web'&&!w.closing&&!w.profileId&&!w.aiManaged&&(w.url===b.url||(bk&&winAppKeyOf(w)===bk)));
      return {key:'bm'+b.id,title:b.title,url:b.url,siteKey:bk,pinnedId:b.id,canPin:true,
      badge:badgeTextForKey(bk),
      running:!!matchEntry,
      fn:el=>matchEntry?toggleWindow(matchEntry[0]):focusOrOpen(b.url,b.title,el),
      menu:[[t('desktop.menu.open'),()=>focusOrOpen(b.url,b.title)],...(matchEntry?[[t('desktop.dock.minimize'),()=>minimizeWindow(matchEntry[0])],[t('desktop.dock.closeWindow'),()=>closeWindow(matchEntry[0])]]:[]),
            [t('desktop.menu.openNewWindow'),()=>openWeb(b.url,b.title,true,null,null,false,{newWindow:true})],
            [t('desktop.menu.multiAccount'),buildProfileMenuItems(b.url,b.title),'users'],
            [bgOn?t('desktop.menu.bgBadgeOn'):t('desktop.menu.bgBadgeOff'),()=>toggleBgBadgeFor(b.url,b.title)],'-',
            [t('desktop.dock.unpin'),()=>{store.dockPins=store.dockPins.filter(x=>x!==b.id);save();renderDock()}]]}});
  const running=[...windows.entries()].filter(([k,w])=>{
      if(w.kind!=='web'||w.closing)return false;
      if(w.profileId||w.aiManaged)return true;
      const wk=winAppKeyOf(w);
      return !pinned.some(p=>p.url===w.url||(p.siteKey&&wk&&p.siteKey===wk));
    })
    .map(([k,w])=>{const st=winState.find(s=>s.id===w.id);
      const refUrl=(w.dockUrl&&!w.dockUrl.startsWith('about:'))?w.dockUrl:(w.url||st?.url);
      const appKey=winAppKeyOf(w)||siteKeyOf(refUrl);
      const bm=findBookmarkForUrl(refUrl,appKey);
      const iconUrl=bm?.url||refUrl||st?.url;
      const bgOn=!!(appKey&&badgeBgSites[appKey]);
      const prof=w.profileId?findProfile(w.profileId):null;
      const baseTitle=bm?.title||st?.title||w.title;
      if(w.aiManaged){
        return {key:k,title:`AI · ${baseTitle}`,url:iconUrl,siteKey:appKey,badge:0,running:true,isAi:true,canPin:false,
          fn:()=>{
            if(w.minimized){showWindow(k);return;}
            if(w.aiPip){setAiPipMode(w,false,true);focusWindow(k);}
            else{setAiPipMode(w,true,true);}
          },
          menu:[
            w.aiPip?[t('desktop.dock.expandNormal'),()=>{if(w.minimized)showWindow(k);setAiPipMode(w,false,true);focusWindow(k)}]:[t('desktop.dock.collapseAiPip'),()=>setAiPipMode(w,true,true)],
            [t('desktop.dock.minimize'),()=>minimizeWindow(k)],'-',
            [t('desktop.dock.closeAiWindow'),()=>closeWindow(k)]
          ]};
      }
      return {key:k,title:prof?`${baseTitle} · ${prof.name}`:baseTitle,url:iconUrl,siteKey:appKey,badge:badgeTextForKey(appKey),running:true,canPin:true,
        fn:()=>toggleWindow(k),
        menu:[[t('desktop.dock.showWindow'),()=>showWindow(k)],[t('desktop.dock.minimize'),()=>minimizeWindow(k)],
              [t('desktop.menu.openNewWindow'),()=>openWeb(iconUrl,bm?.title||st?.title||w.title,true,null,null,false,{newWindow:true})],'-',
              [t('desktop.menu.pinToDock'),()=>pinSiteToDock(iconUrl,bm?.title||st?.title||w.title)],
              [bgOn?t('desktop.menu.bgBadgeOn'):t('desktop.menu.bgBadgeOff'),()=>toggleBgBadgeFor(iconUrl,bm?.title||st?.title||w.title)],'-',
              [t('desktop.dock.closeWindow'),()=>closeWindow(k)]]};});
  const dockedSysIds=new Set([...SYS_LEFT.filter(s=>isSysInDock(s.id)),...SYS_RIGHT].map(s=>s.id));
  const runningSys=[...windows.entries()].filter(([k,w])=>k.startsWith('sys:')&&!w.closing&&!dockedSysIds.has(k.slice(4))&&SYSTEM[k.slice(4)])
    .map(([k])=>{const sid=k.slice(4),s=SYSTEM[sid];
      const canPinDock=SYS_LEFT.some(x=>x.id===sid)&&!SYS_DOCK_LOCKED.has(sid);
      const onDesk=isSysOnDesktop(sid);
      return {
      key:'sysbtn:'+sid,title:s.title,icon:s.icon,badge:0,running:true,canPin:false,
      fn:()=>toggleWindow(k),
      menu:[
        [t('desktop.dock.showWindow'),()=>showWindow(k)],
        [t('desktop.dock.minimize'),()=>minimizeWindow(k)],
        '-',
        [t(onDesk?'launchpad.ctx.removeFromDesktop':'launchpad.ctx.addToDesktop'),()=>setSysOnDesktop(sid,!onDesk),'monitor'],
        ...(canPinDock?[[t('desktop.menu.pinToDock'),()=>setSysInDock(sid,true),'pin']]:[]),
        '-',
        [t('desktop.dock.closeWindow'),()=>closeWindow(k)]
      ]
    };});
  const runningAll=[...runningSys,...running];
  const dlActive=(store.downloads||[]).filter(d=>d.state==='progressing').length;
  const trashCnt=(store.trash||[]).length;
  const sysRight=SYS_RIGHT.map(s=>{
    const onDesk=isSysOnDesktop(s.id);
    const baseMenu=s.id==='trash'&&trashCnt
      ?[[t('desktop.dock.openTrash'),()=>openSystem('trash')],[t('desktop.dock.emptyTrash'),()=>confirmDlg(t('desktop.dock.emptyTrash'),t('desktop.dock.emptyTrashConfirm',{count:trashCnt}),()=>{store.trash=[];save();renderDock();if(windows.has('sys:trash'))fillSystem('trash');toast(t('desktop.dock.toastTrashEmptied'))})]]
      :[[t('desktop.menu.open'),()=>openSystem(s.id)]];
    return {...s,key:'sysbtn:'+s.id,running:windows.has('sys:'+s.id),
      badge:s.id==='downloads'?(dlActive||0):0,
      menu:[...baseMenu,'-',[t(onDesk?'launchpad.ctx.removeFromDesktop':'launchpad.ctx.addToDesktop'),()=>setSysOnDesktop(s.id,!onDesk),'monitor']]};
  });
  const out=[...sysLeft,...pinned];
  if(runningAll.length)out.push({sep:'sep:1'},...runningAll);
  out.push({sep:'sep:2'},...sysRight);
  return out;
}
function pinSiteToDock(url,title,insertIdx){
  if(!url)return;
  let bm=findBookmarkForUrl(url);
  if(!bm){
    bm={id:'b'+Date.now(),title:title||url,url,onDesktop:false,addedAt:Date.now()};
    store.bookmarks.push(bm);
  }
  store.dockPins=store.dockPins.filter(id=>id!==bm.id);
  if(typeof insertIdx==='number'&&insertIdx>=0&&insertIdx<=store.dockPins.length){
    store.dockPins.splice(insertIdx,0,bm.id);
  }else{
    store.dockPins.push(bm.id);
  }
  save();renderDock();toast(t('desktop.dock.toastPinned',{title:bm.title||title}));
}
function wireDockPinDrag(el,it){
  if(el._pinDragWired)return;
  el._pinDragWired=true;
  el.addEventListener('pointerdown',e=>{
    if(e.button!==0||!it.canPin)return;
    const sx=e.clientX,sy=e.clientY;
    let moved=false,ghost=null,gapEl=null,dropPinIdx=-1;
    const move=ev=>{
      if(!moved&&Math.hypot(ev.clientX-sx,ev.clientY-sy)>8){
        moved=true;el._dragged=true;
        dockAmpTarget=0;dockKick();
        const r=el.getBoundingClientRect();
        ghost=el.cloneNode(true);
        ghost.style.cssText=`position:fixed;left:${r.left}px;top:${r.top}px;width:${r.width}px;height:${r.height}px;pointer-events:none;z-index:410;opacity:.92;transform:scale(1.08);transition:none;filter:drop-shadow(0 10px 22px rgba(0,0,0,.28))`;
        document.body.appendChild(ghost);
        el.style.opacity='.22';
        gapEl=document.createElement('div');
        gapEl.className='dock-drop-gap';
      }
      if(!moved||!ghost)return;
      ghost.style.left=(ev.clientX-24)+'px';
      ghost.style.top=(ev.clientY-24)+'px';
      const dock=$('#dock'),sep1=$('#dock .sep[data-key="sep:1"]')||$('#dock .sep[data-key="sep:2"]');
      if(!dock||!sep1)return;
      const dr=dock.getBoundingClientRect(),sepRect=sep1.getBoundingClientRect();
      const inPinZone=ev.clientY>=dr.top-52&&ev.clientY<=dr.bottom+36&&ev.clientX>=dr.left-24&&ev.clientX<sepRect.left+12;
      if(inPinZone){
        const pinEls=[...dock.children].filter(ch=>ch!==el&&ch.classList.contains('dockitem')&&ch.dataset.key?.startsWith('bm'));
        let beforeNode=sep1,idx=pinEls.length;
        for(let i=0;i<pinEls.length;i++){
          const pr=pinEls[i].getBoundingClientRect();
          if(ev.clientX<pr.left+pr.width/2){beforeNode=pinEls[i];idx=i;break}
        }
        dropPinIdx=idx;
        if(gapEl.nextSibling!==beforeNode){
          dock.insertBefore(gapEl,beforeNode);
          void gapEl.offsetWidth;
        }
        gapEl.classList.add('open');
      }else{
        dropPinIdx=-1;
        gapEl.classList.remove('open');
      }
    };
    const up=()=>{
      removeEventListener('pointermove',move);removeEventListener('pointerup',up);removeEventListener('pointercancel',up);
      if(ghost){ghost.remove();ghost=null}
      if(gapEl){gapEl.remove();gapEl=null}
      el.style.opacity='';
      if(moved){
        setTimeout(()=>{el._dragged=false},60);
        if(dropPinIdx>=0)pinSiteToDock(it.url,it.title,dropPinIdx);
      }
    };
    addEventListener('pointermove',move);addEventListener('pointerup',up);addEventListener('pointercancel',up);
  });
}
function renderDock(){
  const dock=$('#dock');if(!dock)return;
  const list=dockItems();
  const existing=new Map();
  [...dock.children].forEach(ch=>{
    if(ch.dataset.key&&!ch.classList.contains('leaving'))existing.set(ch.dataset.key,ch);
  });
  const nextNodes=[];
  list.forEach(it=>{
    if(it&&it.sep){
      let sepEl=existing.get(it.sep);
      if(!sepEl){sepEl=document.createElement('div');sepEl.className='sep';sepEl.dataset.key=it.sep;sepEl.title=t('desktop.dock.resizeTip');wireDockSep(sepEl);}
      nextNodes.push(sepEl);
      return;
    }
    let el=existing.get(it.key);
    const sig=(it.icon||'')+'|'+(it.url||'');
    if(!el||el.dataset.sig!==sig){
      el=document.createElement('div');
      el.className='dockitem'+(it.running?' running':'')+(it.isAi?' is-ai':'');
      el.dataset.key=it.key;
      el.dataset.sig=sig;
      el.dataset.url=it.url||'';
      const bStr=it.badge?String(it.badge):'',bDot=bStr==='•';
      el.innerHTML=`${tileHTML(it.title,it.url,it.icon)}${bStr?`<div class="cbadge${bDot?' dot-only':''}">${bDot?'':esc(bStr)}</div>`:''}<div class="docktip">${esc(it.title)}</div><div class="dot"></div>`;
    }else{
      el.classList.toggle('running',!!it.running);
      el.classList.toggle('is-ai',!!it.isAi);
      const tip=el.querySelector('.docktip');if(tip&&tip.textContent!==it.title)tip.textContent=it.title;
      let cb=el.querySelector('.cbadge');
      const bStr=it.badge?String(it.badge):'';
      if(bStr){
        if(!cb){cb=document.createElement('div');cb.className='cbadge';el.appendChild(cb);}
        const bDot=bStr==='•';
        cb.classList.toggle('dot-only',bDot);
        cb.textContent=bDot?'':bStr;
      }else if(cb)cb.remove();
    }
    el.onclick=()=>{if(el._dragged)return;
      if(!it.running){
        clearTimeout(el._bounceT);clearTimeout(el._recvT);
        el.classList.remove('bounce','recv');
        requestAnimationFrame(()=>{
          el.classList.add('bounce');
          el._bounceT=setTimeout(()=>el.classList.remove('bounce'),900);
        });
      }
      const sysId=it.key.startsWith('sysbtn:')?it.key.slice(7):null;
      if(sysId!=='launchpad'&&$('#launchpad')?.classList.contains('open'))showOverlay(null);
      if(sysId&&windows.has('sys:'+sysId))toggleWindow('sys:'+sysId);else it.fn(el)};
    el.oncontextmenu=it.menu?e=>{e.preventDefault();dockAmpTarget=0;dockRectCache=null;hideDockTip();dockKick();ctxMenu(e,it.menu,true,el)}:null;
    if(it.canPin)wireDockPinDrag(el,it);
    nextNodes.push(el);
  });
  const keepSet=new Set(nextNodes);
  const nextKeys=new Set(nextNodes.map(n=>n.dataset.key).filter(Boolean));
  [...dock.children].forEach(ch=>{
    if(keepSet.has(ch)||ch.classList.contains('leaving')||ch.classList.contains('dock-drop-gap'))return;
    if(ch.dataset.key&&nextKeys.has(ch.dataset.key)){ch.remove();return;}
    const isSep=ch.classList.contains('sep');
    const curW=isSep?1:(ch.getBoundingClientRect().width||parseFloat(ch.querySelector('.tile')?.style.width)||(store?.settings?.dockSize||48));
    ch.removeAttribute('data-key');ch.removeAttribute('data-sig');
    ch.onclick=null;ch.oncontextmenu=null;
    ch.style.width=curW+'px';ch.style.flex='none';
    ch.style.marginLeft=isSep?'5px':'0px';ch.style.marginRight=isSep?'5px':'0px';
    void ch.offsetWidth;
    ch.classList.add('leaving');
    ch.style.width='0px';ch.style.marginLeft='-5px';ch.style.marginRight='-5px';ch.style.opacity='0';
    const done=()=>{if(ch._leaveTimer){clearTimeout(ch._leaveTimer);ch._leaveTimer=null;}if(ch.parentNode===dock)ch.remove();};
    ch.addEventListener('transitionend',e=>{if(e.target===ch&&e.propertyName==='width')done()},{once:true});
    ch._leaveTimer=setTimeout(done,290);
  });
  const activeList=[...dock.children].filter(el=>!el.classList.contains('leaving')&&!el.classList.contains('dock-drop-gap'));
  let activeIdx=0;
  nextNodes.forEach(node=>{
    const cur=activeList[activeIdx];
    if(cur===node){activeIdx++;return;}
    dock.insertBefore(node,cur||null);
  });
  dockMagnify();hydrateIcons(dock);
  if(dockAmp>0){dockLastT=performance.now();dockFrame(dockLastT)}
  else syncDockFit(dock);
}
function wireDockSep(sep){
  sep.addEventListener('pointerdown',e=>{
    e.preventDefault();e.stopPropagation();
    const sy=e.clientY,orig=Math.min(64,Math.max(36,store.settings.dockSize||48));
    const move=ev=>{
      const next=Math.round(Math.min(64,Math.max(36,orig+(sy-ev.clientY)*0.5)));
      if(next!==store.settings.dockSize){
        store.settings.dockSize=next;
        document.documentElement.style.setProperty('--dock-base',next+'px');
        if(dockAmp===0)syncDockFit($('#dock'));
        else dockKick();
      }
    };
    const up=()=>{removeEventListener('pointermove',move);removeEventListener('pointerup',up);removeEventListener('pointercancel',up);save();
      if(windows.has('sys:settings')&&setTab==='appearance')fillSystem('settings')};
    addEventListener('pointermove',move);addEventListener('pointerup',up);addEventListener('pointercancel',up);
  });
}
const DOCK_MAX_SCALE=1.38,DOCK_FALLOFF=2.6;
function dockFitMetrics(items,userBase,viewportW){
  const n=items.length;
  let iconCount=0,sepCount=0;
  for(const el of items){
    if(el.classList?.contains?.('sep')||el.magnifiable===false)sepCount++;
    else iconCount++;
  }
  const gap0=12,padX0=14,sepW=11;
  const maxDockW=Math.max(320,(viewportW||innerWidth)-32);
  const magHeadroom=userBase*(DOCK_MAX_SCALE-1)*3.0;
  const naturalW=padX0*2+iconCount*userBase+sepCount*sepW+Math.max(0,n-1)*gap0;
  if(iconCount===0||naturalW+magHeadroom<=maxDockW){
    return{base:userBase,gap:gap0,padX:padX0,fitted:false};
  }
  const fixedW=sepCount*sepW;
  const scalableW=Math.max(1,(naturalW-fixedW)+magHeadroom);
  const ratio=Math.max(0.45,Math.min(1,(maxDockW-fixedW)/scalableW));
  const base=Math.max(24,Math.round(userBase*ratio*20)/20);
  const gap=Math.max(6,Math.round(gap0*ratio*10)/10);
  const padX=Math.max(8,Math.round(padX0*ratio));
  return{base,gap,padX,fitted:true};
}
function applyDockContainerMetrics(dock,m){
  if(!dock)return;
  const sig=m.fitted?`1|${m.gap}|${m.padX}|${Math.round(m.base)}`:'0';
  if(dock._lastFitSig===sig)return;
  dock._lastFitSig=sig;
  dock._lastPadGrow='';
  if(m.fitted){
    dock.style.gap=m.gap+'px';
    dock.style.paddingLeft=m.padX+'px';
    dock.style.paddingRight=m.padX+'px';
    dock.style.height=(Math.round(m.base)+22)+'px';
  }else{
    dock.style.gap='';
    dock.style.paddingLeft='';
    dock.style.paddingRight='';
    dock.style.height='';
  }
}
function syncDockFit(dock){
  dock=dock||$('#dock');if(!dock)return;
  const userBase=Math.min(64,Math.max(36,store?.settings?.dockSize||48));
  const items=[...dock.children].filter(el=>!el.classList.contains('dock-drop-gap')&&!el.classList.contains('leaving'));
  const m=dockFitMetrics(items,userBase,innerWidth);
  applyDockContainerMetrics(dock,m);
  items.forEach(el=>{
    const t=el.querySelector('.tile');
    if(t){t._lastSz=m.base;t.style.width=m.base+'px';t.style.height=m.base+'px';}
  });
  dockRectCache=null;
}
function dockLayout(slots,base,gap,padX,centerX,mouseX,amp,userBase){
  const n=slots.length,widths=slots.map(x=>x.baseWidth);
  const radius=base*DOCK_FALLOFF;
  const refBase=userBase||base;
  const peakTarget=Math.min(refBase*1.42,Math.max(base*DOCK_MAX_SCALE,Math.min(82,refBase+22)));
  const maxScale=Math.min(1.65,Math.max(DOCK_MAX_SCALE,peakTarget/Math.max(1,base)));
  const excess=(maxScale-1)*Math.min(1,Math.max(0,amp));
  const measure=w=>{
    const total=padX*2+w.reduce((a,b)=>a+b,0)+gap*Math.max(0,n-1);
    let x=centerX-total/2+padX;
    const centers=w.map(width=>{const c=x+width/2;x+=width+gap;return c});
    return{total,centers};
  };
  if(mouseX!==null&&excess>0){
    for(let iter=0;iter<8;iter++){
      const{centers}=measure(widths);let maxDelta=0;
      for(let i=0;i<n;i++){
        if(!slots[i].magnifiable)continue;
        const d=Math.abs(mouseX-centers[i]);
        const fall=d>=radius?0:.5*(1+Math.cos(Math.PI*d/radius));
        const target=slots[i].baseWidth*(1+excess*fall);
        const next=widths[i]+(target-widths[i])*.65;
        maxDelta=Math.max(maxDelta,Math.abs(next-widths[i]));widths[i]=next;
      }
      if(maxDelta<.01)break;
    }
  }
  const{total,centers}=measure(widths);
  let maxIcon=base;
  slots.forEach((sl,i)=>{if(sl.magnifiable)maxIcon=Math.max(maxIcon,widths[i])});
  return{widths,centers,totalWidth:total,maxIcon};
}
let dockMouseX=null,dockAmp=0,dockAmpTarget=0,dockRaf=null,dockLastT=0,dockHoverEl=null,dockRectCache=null,lastTipSig='',lastTipText='',lastTipCx=0,lastTipBottomY=0;
function _getDockRect(dock){
  if(document.body.classList.contains('resizing')){dockRectCache=null;return null;}
  if(dockRectCache&&dockRectCache.width>0&&dockRectCache.height>0)return dockRectCache;
  const r=dock.getBoundingClientRect();
  if(r.width>0&&r.height>0)dockRectCache=r;
  return r;
}
if(!window._dockRectInvalidator){window._dockRectInvalidator=true;window.addEventListener('resize',()=>{dockRectCache=null;if(dockAmp===0)syncDockFit($('#dock'));else dockKick();});}
function _emitDockTip(payload){
  const cx=Math.round(payload.cx),bottomY=Math.round(payload.bottomY),dark=!!payload.dark;
  const sig=`${payload.text}|${cx}|${bottomY}|${dark?1:0}`;
  if(sig===lastTipSig)return;
  const tipTol=api?.platform==='win32'?6:1;
  if(payload.text===lastTipText&&lastTipSig&&Math.abs(cx-lastTipCx)<=tipTol&&Math.abs(bottomY-lastTipBottomY)<=tipTol)return;
  lastTipSig=sig;lastTipText=payload.text;lastTipCx=cx;lastTipBottomY=bottomY;
  api.showDockTip?.({text:payload.text,cx,bottomY,dark});
}
function syncDockTip(el,optCx,optBottomY){
  if(!el||!el.isConnected||el.classList.contains('leaving')||$('#ctx')?.classList.contains('open')||document.querySelector('.overlay.open,.modal.open')){hideDockTip();return}
  const tip=el.querySelector('.docktip');
  const text=translateStr((tip?.textContent||'').trim(),typeof getEffectiveUILanguage==='function'?getEffectiveUILanguage():(store?.settings?.language||'zh-CN'));
  if(!text){hideDockTip();return}
  if(typeof optCx==='number'&&typeof optBottomY==='number'){
    _emitDockTip({text,cx:optCx,bottomY:optBottomY,dark:document.body.classList.contains('dark')});
    return;
  }
  const tile=el.querySelector('.tile')||el;
  const r=tile.getBoundingClientRect();
  if(!r.width||!r.height){hideDockTip();return}
  _emitDockTip({text,cx:r.left+r.width/2,bottomY:r.top-4,dark:document.body.classList.contains('dark')});
}
function hideDockTip(){
  dockHoverEl=null;
  if(lastTipSig){lastTipSig='';lastTipText='';api.hideDockTip?.();}
}
function dockMagnify(){
  const dock=$('#dock');
  dockRectCache=null;
  if(!dock||dock._magWired)return;
  dock._magWired=true;
  document.addEventListener('pointermove',e=>{
    if(document.body.classList.contains('resizing')||$('#ctx')?.classList.contains('open')){
      dockRectCache=null;
      if(dockAmpTarget>0||dockAmp>0){dockAmpTarget=0;dockKick()}
      hideDockTip();
      return;
    }
    if(e.buttons!==0){if(dockAmpTarget>0){dockAmpTarget=0;dockKick()}hideDockTip();return}
    const base=Math.min(64,Math.max(36,store?.settings?.dockSize||48));
    const magPadTop=Math.round(base*(DOCK_MAX_SCALE-1))+8;
    if(dockAmpTarget===0){
      if(e.clientY<innerHeight-(base+56))return;
      const r=dock.getBoundingClientRect();
      if(!r.width||!r.height)return;
      if(e.clientX>=r.left&&e.clientX<=r.right&&e.clientY>=r.top&&e.clientY<=r.bottom){
        dockRectCache=r;
        dockMouseX=e.clientX;dockAmpTarget=1;
        const item=e.target.closest?.('.dockitem');
        if(item&&!item.classList.contains('leaving'))dockHoverEl=item;
        dockKick();
      }
    }else{
      const r=_getDockRect(dock);
      if(!r||!r.width||!r.height){dockAmpTarget=0;dockRectCache=null;hideDockTip();dockKick();return}
      const outside=e.clientX<r.left-14||e.clientX>r.right+14||e.clientY<r.top-magPadTop||e.clientY>innerHeight;
      if(outside){dockAmpTarget=0;dockRectCache=null;hideDockTip();dockKick()}
      else{
        dockMouseX=e.clientX;
        const item=e.target.closest?.('.dockitem');
        if(item&&!item.classList.contains('leaving'))dockHoverEl=item;
        dockKick();
      }
    }
  },{passive:true});
  document.addEventListener('pointerdown',()=>hideDockTip(),{capture:true,passive:true});
  document.addEventListener('pointerleave',()=>{if(dockAmpTarget>0){dockAmpTarget=0;dockRectCache=null;dockKick()}hideDockTip()});
  window.addEventListener('blur',()=>{if(dockAmpTarget>0||dockAmp>0){dockAmpTarget=0;dockRectCache=null;dockKick()}hideDockTip()});
}
function dockKick(){if(!dockRaf){dockLastT=performance.now();dockRaf=requestAnimationFrame(dockFrame)}}
function dockFrame(now){
  dockRaf=null;
  const dock=$('#dock');if(!dock)return;
  const dt=dockLastT?Math.min(.04,Math.max(0,(now-dockLastT)/1000)):0;dockLastT=now;
  dockAmp+=(dockAmpTarget-dockAmp)*(1-Math.exp(-dt/.045));
  if(Math.abs(dockAmpTarget-dockAmp)<.002)dockAmp=dockAmpTarget;
  const userBase=Math.min(64,Math.max(36,store?.settings?.dockSize||48));
  const items=[...dock.children].filter(el=>!el.classList.contains('dock-drop-gap')&&!el.classList.contains('leaving'));
  const m=dockFitMetrics(items,userBase,innerWidth);
  applyDockContainerMetrics(dock,m);
  const base=m.base;
  const slots=items.map(el=>el.classList.contains('sep')
    ?{baseWidth:11,magnifiable:false}:{baseWidth:base,magnifiable:true});
  const lay=dockLayout(slots,base,m.gap,m.padX,innerWidth/2,dockAmp>0?dockMouseX:null,dockAmp,userBase);
  const restTotal=m.padX*2+slots.reduce((a,b)=>a+b.baseWidth,0)+m.gap*Math.max(0,slots.length-1);
  let rx=innerWidth/2-restTotal/2+m.padX;
  const restCenters=slots.map(sl=>{const c=rx+sl.baseWidth/2;rx+=sl.baseWidth+m.gap;return c;});
  if(api?.platform==='win32'){
    const sx=restTotal>0?Math.max(1,lay.totalWidth/restTotal):1;
    const sxSig=sx<=1.001?'':sx.toFixed(4);
    if(dock._lastScaleX!==sxSig){
      dock._lastScaleX=sxSig;
      if(sxSig)dock.style.setProperty('--dock-sx',sxSig);
      else dock.style.removeProperty('--dock-sx');
    }
  }else{
    const padGrow=Math.max(0,(lay.totalWidth-restTotal)/2);
    const padSig=padGrow<0.25?'':(m.padX+padGrow).toFixed(1);
    if(dock._lastPadGrow!==padSig){
      dock._lastPadGrow=padSig;
      if(padSig){
        dock.style.paddingLeft=padSig+'px';
        dock.style.paddingRight=padSig+'px';
      }else{
        dock.style.paddingLeft=m.fitted?m.padX+'px':'';
        dock.style.paddingRight=m.fitted?m.padX+'px':'';
      }
    }
  }
  let hoverIdx=-1;
  items.forEach((el,i)=>{
    if(el===dockHoverEl)hoverIdx=i;
    const tile=el.querySelector('.tile');if(!tile)return;
    if(tile._lastSz!==base){tile._lastSz=base;tile.style.width=base+'px';tile.style.height=base+'px';}
    const sc=lay.widths[i]/base;
    const dx=lay.centers[i]-restCenters[i];
    const elTr=Math.abs(dx)<0.25?'':`translate3d(${dx.toFixed(1)}px,0,0)`;
    const tileTr=Math.abs(sc-1)<0.002?'':`scale(${sc.toFixed(3)})`;
    if(el._lastTr!==elTr){
      el._lastTr=elTr;
      el.style.willChange=elTr?'transform':'';
      el.style.transform=elTr;
    }
    if(tile._lastTr!==tileTr){
      tile._lastTr=tileTr;
      tile.style.transformOrigin='50% 100%';
      tile.style.willChange=tileTr?'transform':'';
      tile.style.transform=tileTr;
    }
    const badge=el.querySelector('.cbadge');
    if(badge){
      const grow=lay.widths[i]-base;
      const bTr=Math.abs(grow)<0.25?'':`translate3d(${(grow*0.5).toFixed(1)}px,${(-grow).toFixed(1)}px,0)`;
      if(badge._lastTr!==bTr){
        badge._lastTr=bTr;
        badge.style.willChange=bTr?'transform':'';
        badge.style.transform=bTr;
      }
    }
  });
  if(dockHoverEl){
    if(hoverIdx>=0){
      const dr=_getDockRect(dock);
      const sz=Math.round(lay.widths[hoverIdx]*20)/20;
      const bottomY=(dr.bottom||innerHeight-10)-12-sz-4;
      syncDockTip(dockHoverEl,lay.centers[hoverIdx],bottomY);
    }else syncDockTip(dockHoverEl);
  }
  if(dockAmp!==dockAmpTarget)dockKick();
  else if(dockAmp===0){dockMouseX=null;
    items.forEach(el=>{const t=el.querySelector('.tile');
      if(t){
        t._lastSz=base;t.style.width=base+'px';t.style.height=base+'px';
        if(el._lastTr){el._lastTr='';el.style.transform='';el.style.willChange='';}
        if(t._lastTr){t._lastTr='';t.style.transform='';t.style.willChange='';}
        const b=el.querySelector('.cbadge');
        if(b&&b._lastTr){b._lastTr='';b.style.transform='';b.style.willChange='';}
      }});}
}
(() => {
  let lastPreUrl='',lastPreAt=0;
  const firePre=u=>{
    if(!u||!/^https?:\/\//i.test(u))return;
    const now=Date.now();
    if(u===lastPreUrl&&now-lastPreAt<1500)return;
    lastPreUrl=u;lastPreAt=now;
    api.preconnect(u);
  };
  const preconnectFromEl = el => {
    if (!el || !api?.preconnect) return;
    const icon = el.closest?.('#desktop .icon[data-bid]');
    if (icon) {
      const bm = (store?.bookmarks || []).find(b => b.id === icon.dataset.bid);
      if (bm?.url) firePre(bm.url);
      return;
    }
    const dockIt = el.closest?.('#dock .dockitem[data-url]');
    if (dockIt?.dataset.url) firePre(dockIt.dataset.url);
  };
  document.addEventListener('pointerover', e => preconnectFromEl(e.target), { passive: true });
  document.addEventListener('pointerdown', e => preconnectFromEl(e.target), { passive: true });
  document.addEventListener('pointerdown', e => {
    if (!document.body.classList.contains('jiggle') && e.target?.closest?.('#desktop input, #desktop textarea, #desktop [contenteditable]')) {
      api.focusDesktop?.();
    }
  }, true);
})();

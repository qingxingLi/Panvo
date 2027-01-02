// Desktop widgets & command palette
const STD_SIZES=[{k:'S',get label(){return t('widgets.size.S')},w:2,h:2},{k:'M',get label(){return t('widgets.size.M')},w:4,h:2},{k:'L',get label(){return t('widgets.size.L')},w:4,h:4}];
const WIDGET_DEFS=[
  {id:'search',get name(){return t('widgets.defs.search.name')},get desc(){return t('widgets.defs.search.desc')},defSize:'W',sizes:[{k:'M',get label(){return t('widgets.size.M')},w:6,h:1},{k:'W',get label(){return t('widgets.size.W')},w:8,h:1},{k:'XL',get label(){return t('widgets.size.XL')},w:10,h:1}]},
  {id:'clock',get name(){return t('widgets.defs.clock.name')},get desc(){return t('widgets.defs.clock.desc')},defSize:'M',sizes:STD_SIZES},
  {id:'weather',get name(){return t('widgets.defs.weather.name')},get desc(){return t('widgets.defs.weather.desc')},defSize:'S',sizes:STD_SIZES},
  {id:'media',get name(){return t('widgets.defs.media.name')},get desc(){return t('widgets.defs.media.desc')},defSize:'M',sizes:STD_SIZES},
  {id:'sysmon',get name(){return t('widgets.defs.sysmon.name')},get desc(){return t('widgets.defs.sysmon.desc')},defSize:'M',sizes:STD_SIZES},
  {id:'pomodoro',get name(){return t('widgets.defs.pomodoro.name')},get desc(){return t('widgets.defs.pomodoro.desc')},defSize:'S',sizes:STD_SIZES},
  {id:'notes',get name(){return t('widgets.defs.notes.name')},get desc(){return t('widgets.defs.notes.desc')},defSize:'S',sizes:STD_SIZES},
  {id:'workspace',get name(){return t('widgets.defs.workspace.name')},get desc(){return t('widgets.defs.workspace.desc')},defSize:'M',sizes:STD_SIZES},
  {id:'recent',get name(){return t('widgets.defs.recent.name')},get desc(){return t('widgets.defs.recent.desc')},defSize:'S',sizes:STD_SIZES},
];
const WEATHER_FIELD_DEFS=[
  {k:'hiLo',get label(){return t('widgets.weather.field.hiLo')}},
  {k:'feels',get label(){return t('widgets.weather.field.feels')}},
  {k:'humidity',get label(){return t('widgets.weather.field.humidity')}},
  {k:'wind',get label(){return t('widgets.weather.field.wind')}},
  {k:'uv',get label(){return t('widgets.weather.field.uv')}},
  {k:'visibility',get label(){return t('widgets.weather.field.visibility')}},
];
const weatherByCity=new Map();
let activeWeatherWidget=null;
let calEvents=[];
function defaultWidgets(){
  return ['search','clock','weather','recent'].map(id=>{
    const d=WIDGET_DEFS.find(x=>x.id===id);
    return {uid:d.id,id:d.id,enabled:true,size:d.defSize};
  });
}
function ensureWidgets(){
  const validIds=new Set(WIDGET_DEFS.map(d=>d.id));
  if(!Array.isArray(store.widgets)){
    store.widgets=defaultWidgets();
    return;
  }
  store.widgets=store.widgets.filter(w=>w&&validIds.has(w.id)&&w.enabled!==false);
  const seenUid=new Set();
  store.widgets.forEach((w,i)=>{
    const def=WIDGET_DEFS.find(d=>d.id===w.id);
    if(!w.uid||seenUid.has(w.uid))w.uid=seenUid.has(w.id)?`${w.id}_${i}_${Date.now().toString(36)}`:w.id;
    seenUid.add(w.uid);
    if(!w.size)w.size=def?.defSize||'S';
  });
}
function addWidgetInstance(type,clientX,clientY,opts){
  const def=WIDGET_DEFS.find(d=>d.id===type);if(!def)return;
  const uid=`${type}_${Date.now().toString(36)}${Math.random().toString(36).slice(2,4)}`;
  const w={uid,id:type,enabled:true,size:opts?.size||def.defSize};
  const span=getWidgetSpan(w);
  let pref=defaultWidgetSlot(type,span.w);
  if(typeof clientX==='number'&&typeof clientY==='number'){
    const d=$('#desktop'),dr=d?.getBoundingClientRect();
    if(dr&&dr.width>0&&dr.height>0){
      const gapPx=GRID_GAP*(gridState.gs||1);
      const stepX=(dr.width+gapPx)/GRID_COLS,stepY=(dr.height+gapPx)/GRID_ROWS;
      pref={
        col:Math.max(0,Math.min(GRID_COLS-span.w,Math.floor((clientX-dr.left)/stepX))),
        row:Math.max(0,Math.min(GRID_ROWS-span.h,Math.floor((clientY-dr.top)/stepY))),
      };
    }
  }
  const occ=gridState.occ||new Map();
  const freePos=findNearestFreeSlot(occ,GRID_COLS,GRID_ROWS,pref.col,pref.row,span.w,span.h,false);
  if(!freePos){
    toast(t('widgets.toast.noSpace',{name:def.name,w:span.w,h:span.h}));
    return;
  }
  if(type==='weather'){
    w.city=opts?.city!==undefined?opts.city:(store.settings.weatherCity||'');
    w.fields=getWeatherFields();
  }
  if(type==='notes'){
    w.tone=opts?.tone||'yellow';
    w.noteText=opts?.noteText||'';
  }
  if(type==='workspace'){
    w.wsPreset=opts?.wsPreset||'work';
  }
  store.widgets.push(w);
  store.gridLayout['w:'+uid]={col:freePos.col,row:freePos.row};
  save();renderDesktop();
  if(type==='weather')refreshWeatherFor(w,false);
  if(windows.has('sys:widgets'))fillSystem('widgets');
  toast(t('widgets.toast.added',{name:def.name}));
}
function removeWidgetInstance(w){
  if(w?.id==='search'){closeSearchHistory(true);closeEngineDropdown()}
  store.widgets=store.widgets.filter(x=>x.uid!==w.uid);
  delete store.gridLayout['w:'+w.uid];
  save();renderDesktop();
  if(windows.has('sys:widgets'))fillSystem('widgets');
  toast(t('widgets.toast.removed'));
}
const BUILTIN_ENGINES=[
  {id:'bing',get name(){return t('widgets.engines.bing')},url:'https://cn.bing.com/search?q={q}&form=QBLH'},
  {id:'google',name:'Google',url:'https://www.google.com/search?q={q}'},
  {id:'baidu',get name(){return t('widgets.engines.baidu')},url:'https://www.baidu.com/s?wd={q}'},
  {id:'sogou',get name(){return t('widgets.engines.sogou')},url:'https://www.sogou.com/web?query={q}'},
  {id:'zhihu',get name(){return t('widgets.engines.zhihu')},url:'https://www.zhihu.com/search?type=content&q={q}'},
  {id:'bili',get name(){return t('widgets.engines.bili')},url:'https://search.bilibili.com/all?keyword={q}'},
  {id:'github',name:'GitHub',url:'https://github.com/search?q={q}'},
  {id:'xhs',get name(){return t('widgets.engines.xhs')},url:'https://www.xiaohongshu.com/search_result?keyword={q}'},
  {id:'ddg',name:'DuckDuckGo',url:'https://duckduckgo.com/?q={q}'},
  {id:'perplexity',name:'Perplexity AI',url:'https://www.perplexity.ai/search?q={q}'},
  {id:'metaso',get name(){return t('widgets.engines.metaso')},url:'https://metaso.cn/?q={q}'},
];
function getAllEngines(){
  return [...BUILTIN_ENGINES,...(Array.isArray(store?.settings?.customEngines)?store.settings.customEngines:[])];
}
function getActiveEngine(){
  const id=store?.settings?.search||'bing';
  return getAllEngines().find(e=>e.id===id)||BUILTIN_ENGINES[0];
}
function engineOriginOf(u){
  try{return new URL(String(u||'')).origin}catch{return ''}
}
function getNewWindowTarget(){
  const mode=store?.settings?.newWindowBehavior||'newtab';
  const en=getActiveEngine();
  const lang=typeof getEffectiveUILanguage==='function'?getEffectiveUILanguage():(store?.settings?.language||'zh-CN');
  if(mode==='custom'){
    const raw=(store?.settings?.newWindowUrl||'').trim();
    if(raw){
      const u=/^[a-z][a-z0-9+.-]*:\/\//i.test(raw)?raw:('https://'+raw);
      let title=raw;try{title=new URL(u).hostname.replace(/^www\./,'')}catch{}
      return {url:u,title};
    }
  }
  if(mode==='search')return {url:engineOriginOf(en.url),title:en.name};
  const base=new URL('newtab.html',location.href).href;
  const allEng=getAllEngines();
  const topEng=[en,...allEng.filter(e=>e.id!==en.id)].slice(0,4).map(e=>({id:e.id,name:e.name,url:e.url}));
  const rawSites=(Array.isArray(store?.bookmarks)?store.bookmarks:[])
    .filter(b=>!b.private&&b.url&&/^https?:\/\//i.test(String(b.url)))
    .sort((a,b)=>(b.onDesktop?1:0)-(a.onDesktop?1:0))
    .slice(0,28)
    .map(b=>({t:String(b.title||'').slice(0,48),u:String(b.url).slice(0,180)}));
  const qp=new URLSearchParams({eng:en.url,engName:en.name,lang});
  try{qp.set('engines',JSON.stringify(topEng));}catch{}
  try{
    let sJson=JSON.stringify(rawSites);
    if(sJson.length>3200)sJson=JSON.stringify(rawSites.slice(0,14));
    qp.set('sites',sJson);
  }catch{}
  const title=t('widgets.newTab');
  return {url:`${base}?${qp.toString()}`,title};
}
function closeEngineDropdown(){
  const drop=$('#eng-drop');
  if(drop&&drop.classList.contains('show')){drop.classList.remove('show');layoutViews();}
}
function openEngineDropdown(anchor){
  const drop=$('#eng-drop');if(!drop)return;
  const all=getAllEngines(),curId=getActiveEngine().id;
  drop.innerHTML=all.map(en=>`
    <div class="ed-row" data-eid="${esc(en.id)}">
      ${tileHTML(en.name,engineOriginOf(en.url),null,'ed-ic')}
      <span>${esc(en.name)}</span>
      ${en.id===curId?`<span class="ed-chk">${svg('check',14)}</span>`:''}
    </div>`).join('')+`<div class="ed-div"></div><div class="ed-row" data-eadd="1"><span style="width:20px;display:inline-flex;justify-content:center">${svg('plus',14)}</span><span>${esc(t('widgets.search.customEngineMenu'))}</span></div>`;
  hydrateIcons(drop);
  const r=anchor.getBoundingClientRect();
  drop.style.left=Math.max(8,Math.min(innerWidth-224,r.left))+'px';
  drop.style.top=Math.min(innerHeight-280,r.bottom+8)+'px';
  drop.classList.add('show');
  layoutViews();
  drop.querySelectorAll('[data-eid]').forEach(row=>row.onclick=e=>{
    e.stopPropagation();
    store.settings.search=row.dataset.eid;save();closeEngineDropdown();
    const curEng=getActiveEngine(),engOrigin=engineOriginOf(curEng.url);
    document.querySelectorAll('#desktop .w-search').forEach(sc=>{
      const btn=sc.querySelector('.ws-eng'),inp=sc.querySelector('input');
      if(btn){
        btn.title=t('desktop.search.engTitle',{name:curEng.name});
        btn.setAttribute('aria-label',curEng.name);
        btn.innerHTML=`${tileHTML(curEng.name,engOrigin,null,'ed-ic')}`;
        hydrateIcons(btn);
      }
      if(inp)inp.placeholder=t('desktop.search.placeholder');
    });
    if(windows.has('sys:settings')&&setTab==='general')fillSystem('settings');
  });
  drop.querySelector('[data-eadd]')?.addEventListener('click',e=>{
    e.stopPropagation();closeEngineDropdown();openEngineManager();
  });
}
document.addEventListener('pointerdown',e=>{if(!e.target.closest?.('#eng-drop,.ws-eng'))closeEngineDropdown()},true);
let activeShAnchor=null;
function isSearchOccludedByWindow(card){
  if(!card||typeof windows==='undefined')return false;
  const r=card.getBoundingClientRect();
  if(r.width<=0||r.height<=0)return false;
  for(const W of windows.values()){
    if(!W||W.minimized||W.closing||!W.el)continue;
    const wr=W.el.getBoundingClientRect();
    if(wr.width<=0||wr.height<=0)continue;
    if(wr.left<r.right&&wr.right>r.left&&wr.top<r.bottom&&wr.bottom>r.top)return true;
  }
  return false;
}
function repositionSearchHistory(){
  const drop=$('#sh-drop');
  if(!drop||!drop.classList.contains('show'))return;
  if(drop.dataset.mode==='addr'){
    if(typeof repositionAddrAutocomplete==='function')repositionAddrAutocomplete();
    return;
  }
  if(!activeShAnchor||!activeShAnchor.isConnected||isSearchOccludedByWindow(activeShAnchor)){closeSearchHistory();return}
  const r=activeShAnchor.getBoundingClientRect();
  const w=Math.max(260,r.width);
  drop.style.left=Math.max(8,Math.min(innerWidth-w-8,r.left))+'px';
  drop.style.top=Math.min(innerHeight-280,r.bottom+8)+'px';
  drop.style.width=w+'px';
}
function closeSearchHistory(blurInput=false){
  const drop=$('#sh-drop');
  activeShAnchor=null;
  if(drop&&drop.dataset.mode==='addr'){
    if(typeof closeAddrAutocomplete==='function')closeAddrAutocomplete();
    else{drop.dataset.mode='';drop.classList.remove('show','addr-ac');layoutViews();}
    return;
  }
  if(drop&&drop.classList.contains('show')){
    drop.classList.remove('show');
    if(blurInput&&document.activeElement?.closest?.('.w-search'))document.activeElement.blur();
    layoutViews();
  }
}
function getSearchHistory(){
  if(!store)return [];
  if(!Array.isArray(store.searchHistory))store.searchHistory=[];
  return store.searchHistory;
}
function recordSearchHistory(raw){
  const q=String(raw||'').trim();if(!q)return;
  const list=getSearchHistory();
  const low=q.toLowerCase();
  const isUrl=/^https?:\/\//i.test(q)||(/^[^\s]+\.[a-z]{2,}(\/|$)/i.test(q)&&!q.includes(' '));
  const curEng=getActiveEngine();
  const filtered=list.filter(it=>String(it.q||'').toLowerCase()!==low);
  filtered.unshift({q,tag:isUrl?t('widgets.search.urlTag'):curEng.name,at:Date.now()});
  store.searchHistory=filtered.slice(0,30);
  save();
}
function openSearchHistory(card,inp){
  const drop=$('#sh-drop');if(!drop||!card)return;
  if(isSearchOccludedByWindow(card)){closeSearchHistory(false);return}
  const kw=(inp?.value||'').trim().toLowerCase();
  const all=getSearchHistory();
  const matched=kw?all.filter(it=>String(it.q||'').toLowerCase().includes(kw)):all;
  if(kw&&!matched.length){closeSearchHistory(false);return}
  activeShAnchor=card;
  drop.dataset.mode='search';
  drop.classList.remove('addr-ac');
  drop.style.maxHeight='';
  const items=matched.slice(0,5);
  const r=card.getBoundingClientRect();
  const w=Math.max(260,r.width);
  drop.style.left=Math.max(8,Math.min(innerWidth-w-8,r.left))+'px';
  drop.style.top=Math.min(innerHeight-280,r.bottom+8)+'px';
  drop.style.width=w+'px';
  if(!items.length){
    drop.innerHTML=`<div class="sh-empty">${esc(t('widgets.search.emptyHistory'))}</div><button class="sh-more" id="sh-more">${esc(t('widgets.search.openHistoryArchive'))}</button>`;
  }else{
    drop.innerHTML=`
      <div class="sh-hd"><span>${esc(kw?t('widgets.search.matchedHistory'):t('widgets.search.recentSearch'))}</span><button class="sh-clr" id="sh-clr">${esc(t('common.clear'))}</button></div>
      <div class="sh-list">${items.map(it=>`
        <div class="sh-row" data-q="${esc(it.q)}">
          <span class="sh-ic">${svg('history',13)}</span>
          <span class="sh-q">${esc(it.q)}</span>
          ${it.tag?`<span class="sh-tag">${esc(it.tag)}</span>`:''}
          <button class="sh-del" data-dq="${esc(it.q)}" title="${esc(t('widgets.search.delRecordTitle'))}">×</button>
        </div>`).join('')}</div>
      <button class="sh-more" id="sh-more">${esc(t('widgets.search.viewAllHistory'))}</button>`;
  }
  drop.classList.add('show');
  layoutViews();
  drop.querySelector('#sh-more')?.addEventListener('click',e=>{
    e.stopPropagation();
    closeSearchHistory();
    histAppTab='search';
    openSystem('history');
  });
  drop.querySelector('#sh-clr')?.addEventListener('click',e=>{
    e.stopPropagation();
    store.searchHistory=[];save();closeSearchHistory();
    toast(t('widgets.search.clearedHistoryToast'));
  });
  drop.querySelectorAll('.sh-del').forEach(btn=>btn.onclick=e=>{
    e.stopPropagation();
    const target=btn.dataset.dq;
    store.searchHistory=getSearchHistory().filter(it=>it.q!==target);
    save();
    openSearchHistory(card,inp);
  });
  drop.querySelectorAll('.sh-row').forEach(row=>row.onclick=e=>{
    if(e.target.closest('.sh-del'))return;
    e.stopPropagation();
    const q=row.dataset.q;
    const u=resolveInputToUrl(q);if(!u)return;
    recordSearchHistory(q);
    if(inp)inp.value='';
    closeSearchHistory();
    openWeb(u,null,false,card,null,true);
  });
}
let winJustFocusedAt=0;
window.addEventListener('focus',()=>{winJustFocusedAt=Date.now()});
document.addEventListener('pointerdown',e=>{
  const drop=$('#sh-drop');
  if(drop?.dataset.mode==='addr'){
    if(!e.target.closest?.('#sh-drop,.sitepill')&&typeof closeAddrAutocomplete==='function')closeAddrAutocomplete();
    return;
  }
  if(!e.target.closest?.('#sh-drop,.w-search'))closeSearchHistory(true);
},true);
window.addEventListener('blur',()=>{closeSearchHistory(true);closeEngineDropdown()});
window.addEventListener('resize',()=>repositionSearchHistory());
function openEngineManager(){
  const renderList=()=>{
    const custom=Array.isArray(store.settings.customEngines)?store.settings.customEngines:[];
    $('#eng-list').innerHTML=custom.length?custom.map(en=>`
      <div class="eng-row">
        <div style="min-width:0;flex:1"><b>${esc(en.name)}</b><div style="font-size:11.5px;color:var(--muted);white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(en.url)}</div></div>
        <button class="btn ghost" data-de="${esc(en.id)}" style="padding:4px 10px;font-size:11.5px">${esc(t('common.delete'))}</button>
      </div>`).join(''):`<div style="font-size:12.5px;color:var(--muted);padding:6px 2px">${esc(t('widgets.search.noCustomEngines'))}</div>`;
    $('#eng-list').querySelectorAll('[data-de]').forEach(btn=>btn.onclick=()=>{
      store.settings.customEngines=custom.filter(x=>x.id!==btn.dataset.de);
      if(store.settings.search===btn.dataset.de)store.settings.search='bing';
      save();renderList();renderDesktop();
    });
  };
  $('#eng-name').value='';$('#eng-url').value='';
  renderList();
  openModal('#engmodal');
  setTimeout(()=>$('#eng-name').focus(),60);
}
$('#eng-close').onclick=()=>closeModal('#engmodal');
$('#eng-add').onclick=()=>{
  const name=$('#eng-name').value.trim(),raw=$('#eng-url').value.trim();
  if(!name||!raw){toast(t('widgets.search.fillNameUrl'));return}
  let url=/^https?:\/\//i.test(raw)?raw:'https://'+raw;
  if(!url.includes('{q}'))url+=(url.includes('?')?'&q={q}':'?q={q}');
  store.settings.customEngines=Array.isArray(store.settings.customEngines)?store.settings.customEngines:[];
  const id='c'+Date.now();
  store.settings.customEngines.push({id,name,url});
  store.settings.search=id;
  save();renderDesktop();openEngineManager();
  toast(t('widgets.search.addedAndSwitched',{name}));
};
$('#engmodal').addEventListener('click',e=>{if(e.target.id==='engmodal')closeModal('#engmodal')});
function resolveInputToUrl(raw){
  const q=String(raw||'').trim();
  if(!q)return '';
  if(/^https?:\/\//i.test(q))return q;
  if(/^[a-z0-9-]+(\.[a-z0-9-]+)+(:\d+)?(\/.*)?$/i.test(q)||/^localhost(:\d+)?(\/.*)?$/i.test(q))return 'https://'+q;
  const eng=getActiveEngine();
  return eng.url.replace(/\{q\}/g,encodeURIComponent(q));
}
function weatherIconName(ic){
  if(ic==='sun')return 'sun';
  if(ic==='rain')return 'cloud-rain';
  if(ic==='snow')return 'cloud-snow';
  return 'cloud';
}
const TODO_COLORS=['#007aff','#ff5e3a','#34c759','#af52de','#ff9f0a'];
const CLOCK_WEEKDAYS=[()=>t('widgets.clock.wk0'),()=>t('widgets.clock.wk1'),()=>t('widgets.clock.wk2'),()=>t('widgets.clock.wk3'),()=>t('widgets.clock.wk4'),()=>t('widgets.clock.wk5'),()=>t('widgets.clock.wk6')];
function updateClockWidget(){
  const d=new Date();
  const hh=String(d.getHours()).padStart(2,'0'),mm=String(d.getMinutes()).padStart(2,'0');
  const wkStr=CLOCK_WEEKDAYS[d.getDay()]();
  document.querySelectorAll('#desktop .w-clock').forEach(card=>{
    const wkEl=card.querySelector('.wc-wk'),dayEl=card.querySelector('.wc-day'),tEl=card.querySelector('.wc-time'),wEl=card.querySelector('.wc-wall');
    if(wkEl)wkEl.textContent=wkStr;
    if(dayEl)dayEl.textContent=String(d.getDate());
    if(tEl)tEl.textContent=`${hh}:${mm}`;
    if(wEl)wEl.textContent=bingWall?.title?t('widgets.clock.monthWall',{m:d.getMonth()+1,title:bingWall.title}):t('widgets.clock.monthDay',{m:d.getMonth()+1,day:d.getDate()});
  });
}
let clockAddingS=false;
function renderClockCard(card){
  if(!card)return;
  const badge=card.querySelector('.badge');
  const sz=card.dataset.size||'M';
  const d=new Date();
  const hh=String(d.getHours()).padStart(2,'0'),mm=String(d.getMinutes()).padStart(2,'0');
  const wkStr=CLOCK_WEEKDAYS[d.getDay()]();
  store.todos=Array.isArray(store.todos)?store.todos:[];
  const wallTxt=bingWall?.title?t('widgets.clock.monthWall',{m:d.getMonth()+1,title:bingWall.title}):t('widgets.clock.monthDay',{m:d.getMonth()+1,day:d.getDate()});
  const submitTodo=inp=>{
    const v=(inp?.value||'').trim();if(!v)return;
    store.todos.unshift({id:'t'+Date.now(),text:v,done:false});
    if(store.todos.length>30)store.todos.length=30;
    clockAddingS=false;
    save();renderClockCard(card);
    if(sz!=='S')card.querySelector('.wt-in')?.focus();
  };
  if(sz==='S'){
    const nextTodo=store.todos.find(td=>!td.done);
    const nextEv=calEvents[0];
    let botHTML=`<div class="wc-wall">${esc(wallTxt)}</div>`;
    if(clockAddingS){
      botHTML=`<div class="wt-addrow"><input class="wt-in" placeholder="${esc(t('widgets.clock.todoPlaceholderS'))}"><button class="wt-addbtn" title="${esc(t('common.add'))}">${svg('check',11)}</button></div>`;
    }else if(nextEv){
      botHTML=`<div class="wc-peek"><span class="wt-bar" style="background:#007aff;height:calc(12px * var(--gs))"></span><span style="overflow:hidden;text-overflow:ellipsis">${esc(nextEv.time+' · '+nextEv.title)}</span></div>`;
    }else if(nextTodo){
      botHTML=`<div class="wt-item" data-tid="${esc(nextTodo.id)}" style="padding:0"><span class="wt-chk"></span><div class="wt-main"><div class="wt-txt">${esc(nextTodo.text)}</div></div></div>`;
    }
    card.innerHTML=`
      <div class="wc-top">
        <div class="wc-datehd"><span class="wc-wk">${esc(wkStr)}</span><span class="wc-day">${d.getDate()}</span></div>
        <div class="wc-acts">
          <button class="w-ibtn wc-plus" title="${esc(t('widgets.clock.addTodoTitle'))}">${svg('plus',11)}</button>
          ${api?.platform==='darwin'?`<button class="w-ibtn wc-sync" title="${esc(t('widgets.clock.syncCalTitle'))}">${svg('rotate-cw',10)}</button>`:''}
        </div>
      </div>
      <div class="wc-time">${hh}:${mm}</div>
      ${botHTML}`;
    if(badge)card.appendChild(badge);
    card.querySelector('.wc-plus')?.addEventListener('click',e=>{
      if(document.body.classList.contains('jiggle'))return;
      e.stopPropagation();clockAddingS=!clockAddingS;renderClockCard(card);
      if(clockAddingS)card.querySelector('.wt-in')?.focus();
    });
    card.querySelector('.wc-sync')?.addEventListener('click',e=>{
      if(document.body.classList.contains('jiggle'))return;
      e.stopPropagation();refreshCalendar(true);toast(t('widgets.clock.syncingCalToast'));
    });
    const inpS=card.querySelector('.wt-in');
    if(inpS){
      const isTodoSIme=attachImeGuard(inpS);
      inpS.onkeydown=e=>{if(e.isComposing||e.keyCode===229||isTodoSIme(e))return;if(e.key==='Enter')submitTodo(inpS);else if(e.key==='Escape'){clockAddingS=false;renderClockCard(card)}};
      card.querySelector('.wt-addbtn')?.addEventListener('click',e=>{e.stopPropagation();submitTodo(inpS)});
    }
    card.querySelector('.wt-chk')?.addEventListener('click',e=>{
      e.stopPropagation();
      const id=e.currentTarget.closest('.wt-item')?.dataset.tid;
      const it=store.todos.find(x=>x.id===id);
      if(it){it.done=true;save();renderClockCard(card)}
    });
    return;
  }
  const calHTML=calEvents.map((ev,i)=>`
    <div class="wt-item" title="${esc((ev.calendar?ev.calendar+' · ':'')+ev.title)}">
      <span class="wt-bar" style="background:${TODO_COLORS[i%TODO_COLORS.length]}"></span>
      <div class="wt-main"><div class="wt-txt">${esc(ev.title)}</div><div class="wt-sub">${esc(ev.time)}${ev.calendar?' · '+esc(ev.calendar):''}</div></div>
    </div>`).join('');
  const todoHTML=store.todos.map((td,i)=>`
    <div class="wt-item ${td.done?'done':''}" data-tid="${esc(td.id)}">
      <span class="wt-bar" style="background:${TODO_COLORS[(i+calEvents.length)%TODO_COLORS.length]}"></span>
      <span class="wt-chk">${td.done?svg('check',10):''}</span>
      <div class="wt-main"><div class="wt-txt" title="${esc(td.text)}">${esc(td.text)}</div></div>
      <button class="wt-del" title="${esc(t('common.delete'))}">×</button>
    </div>`).join('');
  const emptyHint=!calHTML&&!todoHTML?`<div style="font-size:calc(11.5px * var(--gs));color:#86868b;padding:6px 2px">${esc(t('widgets.clock.emptyHint'))}</div>`:'';
  const pending=calEvents.length+store.todos.filter(td=>!td.done).length;
  card.innerHTML=`
    <div class="wc-split">
      <div class="wc-left">
        <div class="wc-top"><span class="wc-wk">${esc(wkStr)}</span><span class="wc-day">${d.getDate()}</span></div>
        <div class="wc-time">${hh}:${mm}</div>
        ${sz==='M'?`<div class="wc-wall">${esc(wallTxt)}</div>`:''}
      </div>
      <div class="wc-right">
        <div class="w-hd" style="margin-bottom:calc(5px * var(--gs))">
          <span>${esc(t('widgets.clock.todayAgenda',{count:pending}))}</span>
          <div class="wc-acts">
            <button class="w-ibtn wc-plus" title="${esc(t('widgets.clock.addTodoTitle'))}">${svg('plus',11)}</button>
            ${api?.platform==='darwin'?`<button class="w-ibtn wc-sync" title="${esc(t('widgets.clock.syncSysCalTitle'))}">${svg('rotate-cw',11)}</button>`:''}
          </div>
        </div>
        <div class="wt-list">${calHTML}${todoHTML}${emptyHint}</div>
        <div class="wt-addrow"><input class="wt-in" placeholder="${esc(t('widgets.clock.todoPlaceholder'))}"><button class="wt-addbtn" title="${esc(t('widgets.clock.addTodoBtnTitle'))}">${svg('plus',12)}</button></div>
      </div>
    </div>`;
  if(badge)card.appendChild(badge);
  const inp=card.querySelector('.wt-in');
  card.querySelector('.wc-plus')?.addEventListener('click',e=>{
    if(document.body.classList.contains('jiggle'))return;
    e.stopPropagation();inp?.focus();
  });
  card.querySelector('.wc-sync')?.addEventListener('click',e=>{
    if(document.body.classList.contains('jiggle'))return;
    e.stopPropagation();refreshCalendar(true);toast(t('widgets.clock.syncingCalToast'));
  });
  card.querySelector('.wt-addbtn')?.addEventListener('click',e=>{e.stopPropagation();submitTodo(inp)});
  card.querySelectorAll('.wt-chk').forEach(el=>el.onclick=e=>{
    if(document.body.classList.contains('jiggle'))return;
    e.stopPropagation();
    const id=el.closest('.wt-item').dataset.tid;
    const it=store.todos.find(x=>x.id===id);
    if(it){it.done=!it.done;save();renderClockCard(card)}
  });
  card.querySelectorAll('.wt-del').forEach(el=>el.onclick=e=>{
    if(document.body.classList.contains('jiggle'))return;
    e.stopPropagation();
    const id=el.closest('.wt-item').dataset.tid;
    store.todos=store.todos.filter(x=>x.id!==id);
    save();renderClockCard(card);
  });
  if(inp){const isTodoIme=attachImeGuard(inp);inp.onkeydown=e=>{if(e.isComposing||e.keyCode===229||isTodoIme(e))return;if(e.key==='Enter')submitTodo(inp)};}
}
async function refreshCalendar(force){
  try{
    const res=await api.getCalendarToday(!!force);
    if(res&&Array.isArray(res.events)){
      calEvents=res.events;
      document.querySelectorAll('#desktop .w-clock').forEach(c=>renderClockCard(c));
    }
  }catch{}
}
function getWeatherFields(w){
  return Object.assign({hiLo:true,feels:true,humidity:true,wind:false,uv:false,visibility:false},store?.settings?.weatherFields||{},w?.fields||{});
}
function getWeatherCity(w){
  return String(w&&w.city!==undefined?w.city:(store?.settings?.weatherCity||'')).trim();
}
function openWeatherSettings(w){
  activeWeatherWidget=w||store.widgets.find(x=>x.id==='weather')||null;
  $('#city-in').value=getWeatherCity(activeWeatherWidget);
  const wf=getWeatherFields(activeWeatherWidget);
  const list=$('#wf-list');
  list.innerHTML=`<div style="font-size:12px;color:var(--muted);margin:4px 0 6px;font-weight:600">${esc(t('widgets.weather.fieldsTitle'))}</div>`+
    WEATHER_FIELD_DEFS.map(f=>`<div class="wf-row"><span>${f.label}</span>
      <div class="gswitch ${wf[f.k]?'on':''}" data-wf="${f.k}" role="switch" aria-checked="${!!wf[f.k]}"><i></i></div></div>`).join('');
  list.querySelectorAll('.gswitch').forEach(sw=>sw.onclick=()=>{
    const k=sw.dataset.wf;
    const target=activeWeatherWidget;
    const nextFields=getWeatherFields(target);
    nextFields[k]=!nextFields[k];
    if(target)target.fields=nextFields;
    store.settings.weatherFields=nextFields;
    sw.classList.toggle('on',nextFields[k]);
    sw.setAttribute('aria-checked',String(nextFields[k]));
    save();
    if(target){
      const card=$(`#desktop .w-weather[data-wuid="${target.uid}"]`);
      if(card)renderWeatherCard(card,target);
    }else{
      document.querySelectorAll('#desktop .w-weather').forEach(c=>{
        const wi=store.widgets.find(x=>x.uid===c.dataset.wuid);
        renderWeatherCard(c,wi);
      });
    }
  });
  openModal('#citymodal');
  setTimeout(()=>$('#city-in').focus(),60);
}
function renderWeatherCard(card,w){
  if(!card)return;
  const wi=w||store.widgets.find(x=>x.uid===card.dataset.wuid);
  const badge=card.querySelector('.badge');
  const wf=getWeatherFields(wi);
  const cityKey=getWeatherCity(wi)||'__auto__';
  const isPreview=String(wi?.uid||card.dataset.wuid||'').startsWith('pv_');
  const rawD=weatherByCity.get(cityKey)||null;
  const d=rawD||(isPreview?{
    city:getWeatherCity(wi)||t('widgets.weather.previewCity'),
    temp:22,desc:t('widgets.weather.previewDesc'),kind:'sun',high:25,low:16,
    feels:21,humidity:48,wind:12,uv:4,visibility:10,
    hourly:[
      {hour:'12:00',kind:'sun',temp:22},{hour:'14:00',kind:'sun',temp:24},
      {hour:'16:00',kind:'cloud',temp:23},{hour:'18:00',kind:'cloud',temp:20},
      {hour:'20:00',kind:'cloud',temp:18},{hour:'22:00',kind:'cloud',temp:17}
    ],
    days:[
      {label:t('widgets.weather.previewToday'),kind:'sun',low:16,high:25},
      {label:t('widgets.weather.previewTomorrow'),kind:'cloud',low:15,high:23},
      {label:t('widgets.weather.previewDay3'),kind:'sun',low:17,high:26}
    ]
  }:null);
  const city=d?.city||(getWeatherCity(wi)||t('widgets.weather.locating'));
  const temp=d?.temp!=null?`${d.temp}°`:'--°';
  const desc=d?.desc||t('widgets.weather.loading');
  const kind=d?.kind||'cloud';
  const ic=weatherIconName(kind);
  card.dataset.kind=kind;
  const sz=card.dataset.size||'S';
  const hiLoHTML=(wf.hiLo&&d?.high!=null&&d?.low!=null)?`<div class="ww-hilo">${esc(t('widgets.weather.hi'))} <span class="ww-hi">${d.high}°</span> · ${esc(t('widgets.weather.lo'))} <span class="ww-lo">${d.low}°</span></div>`:'';
  let hourlyHTML='';
  if((sz==='M'||sz==='L')&&Array.isArray(d?.hourly)&&d.hourly.length){
    const hrs=d.hourly.slice(0,6);
    hourlyHTML=`<div class="ww-hourly">${hrs.map(h=>`<div class="ww-hr"><small>${esc(h.hour)}</small><span class="ic-${esc(h.kind||'cloud')}">${svg(weatherIconName(h.kind),14)}</span><b>${h.temp}°</b></div>`).join('')}</div>`;
  }
  let daysHTML='';
  if(sz==='L'&&Array.isArray(d?.days)&&d.days.length){
    const minAll=Math.min(...d.days.map(x=>x.low)),maxAll=Math.max(...d.days.map(x=>x.high));
    const spanT=Math.max(1,maxAll-minAll);
    daysHTML=`<div class="ww-days">${d.days.map(x=>{
      const lPct=Math.round((x.low-minAll)/spanT*100);
      const wPct=Math.max(18,Math.round((x.high-x.low)/spanT*100));
      return `<div class="ww-day"><span>${esc(x.label)}</span><span class="ic-${esc(x.kind||'cloud')}">${svg(weatherIconName(x.kind),15)}</span><span class="d-lo">${x.low}°</span><div class="ww-bar"><i style="left:${lPct}%;width:${Math.min(100-lPct,wPct)}%"></i></div><span class="d-hi">${x.high}°</span></div>`;
    }).join('')}</div>`;
  }
  const cells=[];
  if(wf.feels)cells.push([t('widgets.weather.cellFeels'),d?.feels!=null&&d.feels!=='--'?`${d.feels}°`:'—']);
  if(wf.humidity)cells.push([t('widgets.weather.cellHumidity'),d?.humidity!=null&&d.humidity!=='--'?`${d.humidity}%`:'—']);
  if(wf.wind)cells.push([t('widgets.weather.cellWind'),d?.wind!=null&&d.wind!=='--'?`${d.wind}km/h`:'—']);
  if(wf.uv)cells.push([t('widgets.weather.cellUv'),d?.uv!=null&&d.uv!=='--'?`${d.uv}`:'—']);
  if(wf.visibility)cells.push([t('widgets.weather.cellVisibility'),d?.visibility!=null&&d.visibility!=='--'?`${d.visibility}km`:'—']);
  card.innerHTML=`
    <div class="ww-hd">
      <span class="ww-city" title="${esc(t('widgets.weather.cityTitle'))}">${esc(city)}</span>
      <div class="ww-acts">
        <button class="w-ibtn ww-cfg" title="${esc(t('widgets.weather.cfgTitle'))}">${svg('sliders-horizontal',11)}</button>
        <button class="w-ibtn ww-ref" title="${esc(t('widgets.weather.refTitle'))}">${svg('rotate-cw',11)}</button>
      </div>
    </div>
    <div class="ww-hero">
      <div class="ww-temp">${esc(temp)}</div>
      <div class="ww-cond">
        <div class="ww-cond-top"><span class="ww-ic">${svg(ic,18)}</span><span class="ww-desc" title="${esc(desc)}">${esc(desc)}</span></div>
        ${hiLoHTML}
      </div>
    </div>
    ${hourlyHTML}
    ${daysHTML}
    ${cells.length?`<div class="ww-grid">${cells.map(([k,v])=>`<div class="ww-cell"><span>${k}</span><b>${esc(v)}</b></div>`).join('')}</div>`:''}`;
  if(badge)card.appendChild(badge);
  card.querySelector('.ww-city').onclick=e=>{
    if(document.body.classList.contains('jiggle'))return;
    e.stopPropagation();openWeatherSettings(wi);
  };
  card.querySelector('.ww-cfg').onclick=e=>{
    if(document.body.classList.contains('jiggle'))return;
    e.stopPropagation();openWeatherSettings(wi);
  };
  card.querySelector('.ww-ref').onclick=e=>{
    if(document.body.classList.contains('jiggle'))return;
    e.stopPropagation();refreshWeatherFor(wi,true);toast(t('widgets.weather.refreshingToast'));
  };
}
async function refreshWeatherFor(w,force){
  try{
    const city=getWeatherCity(w);
    const key=city||'__auto__';
    const res=await api.getWeather(city,!!force);
    if(res&&res.city){
      weatherByCity.set(key,res);
      document.querySelectorAll('#desktop .w-weather').forEach(c=>{
        const wi=store.widgets.find(x=>x.uid===c.dataset.wuid);
        if((getWeatherCity(wi)||'__auto__')===key)renderWeatherCard(c,wi);
      });
    }
  }catch{}
}
async function refreshAllWeathers(force){
  const list=(store?.widgets||[]).filter(w=>w&&w.id==='weather'&&w.enabled!==false);
  const seen=new Set();
  for(const w of list){
    const key=getWeatherCity(w)||'__auto__';
    if(seen.has(key))continue;seen.add(key);
    Promise.resolve(refreshWeatherFor(w,force)).catch(()=>{});
  }
}
let mediaState={active:false};
const MEDIA_QUICKS=[
  [()=>t('widgets.media.quick.netease'),'https://music.163.com'],
  [()=>t('widgets.media.quick.qqmusic'),'https://y.qq.com'],
  [()=>t('widgets.media.quick.bili'),'https://www.bilibili.com'],
  [()=>'YouTube Music','https://music.youtube.com'],
];
function fmtSec(s){
  const n=Math.max(0,Math.floor(Number(s)||0));
  return `${Math.floor(n/60)}:${String(n%60).padStart(2,'0')}`;
}
function renderMediaCard(card){
  if(!card)return;
  const badge=card.querySelector('.badge');
  const sz=card.dataset.size||'M';
  const m=mediaState;
  if(!m||!m.active){
    const qList=sz==='S'?MEDIA_QUICKS.slice(0,2):MEDIA_QUICKS;
    card.innerHTML=`
      <div class="w-hd"><span>${esc(t('widgets.media.title'))}</span><span style="opacity:.7">${esc(t('widgets.media.linkedWeb'))}</span></div>
      <div class="wm-row">
        <div class="wm-art">${svg('music',sz==='L'?38:22)}</div>
        <div class="wm-info">
          <div class="wm-title">${esc(t('widgets.media.idleTitle'))}</div>
          <div class="wm-artist">${esc(t('widgets.media.idleSub'))}</div>
        </div>
      </div>
      <div class="wm-quicks">${qList.map(([nf,u])=>{const n=nf();return `<button class="wm-quick" data-mu="${esc(u)}" data-mn="${esc(n)}">${esc(n)}</button>`}).join('')}</div>`;
    if(badge)card.appendChild(badge);
    card.querySelectorAll('.wm-quick').forEach(b=>b.onclick=e=>{
      if(document.body.classList.contains('jiggle'))return;
      e.stopPropagation();openWeb(b.dataset.mu,b.dataset.mn,false,b);
    });
    return;
  }
  const pct=m.duration>0?Math.min(100,Math.max(0,(m.currentTime/m.duration)*100)):0;
  const artHTML=m.artwork?`<img src="${esc(m.artwork)}" alt="">`:svg('music',sz==='L'?30:22);
  const lrc=m.lyric||{};
  const progHTML=m.duration>0?`
    <div class="wm-prog-wrap">
      <span class="wm-tm">${fmtSec(m.currentTime)}</span>
      <div class="wm-prog" title="${esc(t('widgets.media.seekTitle'))}"><i style="width:${pct.toFixed(1)}%"></i></div>
      <span class="wm-tm">${fmtSec(m.duration)}</span>
    </div>`:'';
  const ctlsHTML=`
    <div class="wm-ctls">
      <button class="wm-btn wm-prev" title="${esc(t('widgets.media.prevTitle'))}">${svg('skip-back',13)}</button>
      <button class="wm-btn wm-play" title="${esc(m.playing?t('widgets.media.pauseTitle'):t('widgets.media.playTitle'))}">${svg(m.playing?'pause':'play',15)}</button>
      <button class="wm-btn wm-next" title="${esc(t('widgets.media.nextTitle'))}">${svg('skip-forward',13)}</button>
      ${sz!=='S'?`<button class="wm-btn wm-mute" title="${esc(m.muted?t('widgets.media.unmuteTitle'):t('widgets.media.muteTitle'))}">${svg(m.muted?'volume-x':'volume-2',13)}</button>`:''}
    </div>`;
  if(sz==='M'){
    const mLyric=lrc.cur
      ?`${lrc.prev?`<div class="wl-dim">${esc(lrc.prev)}</div>`:''}<div class="wl-cur">${esc(lrc.cur)}</div>${lrc.next?`<div class="wl-dim">${esc(lrc.next)}</div>`:''}`
      :`<div class="wl-dim">${esc(t('widgets.media.syncingLyric'))}</div>`;
    card.innerHTML=`
      <div class="wm-msplit">
        <div class="wm-mleft">
          <div class="wm-row">
            <div class="wm-art">${artHTML}</div>
            <div class="wm-info">
              <div class="wm-title" title="${esc(m.title)}">${esc(m.title)}</div>
              <div class="wm-artist" title="${esc(m.artist)}">${esc(m.artist)}</div>
              <button class="wm-src" title="${esc(t('widgets.media.switchWinTitle'))}">${esc(m.site||t('widgets.media.webMediaFallback'))}</button>
            </div>
          </div>
          <div>${progHTML}${ctlsHTML}</div>
        </div>
        <div class="wm-mright">${mLyric}</div>
      </div>`;
  }else if(sz==='L'){
    const lLyric=lrc.cur
      ?`${lrc.prev?`<div class="wl-dim">${esc(lrc.prev)}</div>`:''}<div class="wl-cur">${esc(lrc.cur)}</div>${lrc.next?`<div class="wl-dim">${esc(lrc.next)}</div>`:''}${lrc.next2?`<div class="wl-dim">${esc(lrc.next2)}</div>`:''}`
      :`<div class="wl-dim" style="text-align:center">${esc(t('widgets.media.syncingLyric'))}</div>`;
    card.innerHTML=`
      <div class="wm-row">
        <div class="wm-art">${artHTML}</div>
        <div class="wm-info">
          <div class="wm-title" title="${esc(m.title)}">${esc(m.title)}</div>
          <div class="wm-artist" title="${esc(m.artist)}">${esc(m.artist)}</div>
          <button class="wm-src" title="${esc(t('widgets.media.switchWinTitle'))}">${esc(m.site||t('widgets.media.webMediaFallback'))}</button>
        </div>
      </div>
      <div class="wm-lyric-l">${lLyric}</div>
      <div>${progHTML}${ctlsHTML}</div>`;
  }else{
    card.innerHTML=`
      <div class="wm-row">
        <div class="wm-art">${artHTML}</div>
        <div class="wm-info">
          <div class="wm-title" title="${esc(m.title)}">${esc(m.title)}</div>
          <div class="wm-artist" title="${esc(m.artist)}">${esc(m.artist)}</div>
        </div>
      </div>
      ${ctlsHTML}`;
  }
  if(badge)card.appendChild(badge);
  card.querySelectorAll('.wm-art img').forEach(img=>img.addEventListener('error',()=>img.remove()));
  const act=(cmd,val)=>async e=>{
    if(document.body.classList.contains('jiggle'))return;
    e.stopPropagation();
    await api.controlMedia(m.winId,cmd,val);
    setTimeout(pollMediaState,160);
  };
  card.querySelector('.wm-prev')?.addEventListener('click',act('prev'));
  card.querySelector('.wm-play')?.addEventListener('click',act('toggle'));
  card.querySelector('.wm-next')?.addEventListener('click',act('next'));
  card.querySelector('.wm-mute')?.addEventListener('click',act('mute'));
  card.querySelector('.wm-src')?.addEventListener('click',e=>{
    if(document.body.classList.contains('jiggle'))return;
    e.stopPropagation();
    const hit=[...windows.entries()].find(([,W])=>W.kind==='web'&&(W.id===m.winId||(W.tabs||[]).some(t=>t.id===m.winId)));
    if(hit)showWindow(hit[0]);
  });
  card.querySelector('.wm-prog')?.addEventListener('click',async e=>{
    if(document.body.classList.contains('jiggle')||!m.duration)return;
    e.stopPropagation();
    const r=e.currentTarget.getBoundingClientRect();
    const ratio=Math.max(0,Math.min(1,(e.clientX-r.left)/Math.max(1,r.width)));
    await api.controlMedia(m.winId,'seek',ratio*m.duration);
    setTimeout(pollMediaState,120);
  });
}
async function pollMediaState(){
  const cards=document.querySelectorAll('#desktop .w-media');
  if(!cards.length)return;
  if(!winState.length){
    if(mediaState.active){mediaState={active:false};cards.forEach(c=>renderMediaCard(c))}
    return;
  }
  try{
    const next=await api.getMediaState()||{active:false};
    const structSig=JSON.stringify({...next,currentTime:0});
    const fullSig=structSig+'|'+(Math.floor(next.currentTime||0));
    if(fullSig===pollMediaState._lastFullSig)return;
    pollMediaState._lastFullSig=fullSig;
    mediaState=next;
    if(structSig!==pollMediaState._lastStructSig){
      pollMediaState._lastStructSig=structSig;
      cards.forEach(c=>renderMediaCard(c));
    }else if(next.active&&next.duration>0){
      const pct=Math.max(0,Math.min(100,(next.currentTime||0)/next.duration*100));
      const curTxt=fmtSec(next.currentTime);
      cards.forEach(c=>{
        const tms=c.querySelectorAll('.wm-tm');
        if(tms[0])tms[0].textContent=curTxt;
        const bar=c.querySelector('.wm-prog i');
        if(bar)bar.style.width=pct.toFixed(1)+'%';
      });
    }
  }catch{}
}
let sysStats={cpu:14,memPct:52,memUsedGB:8.4,memTotalGB:16,battPct:86,charging:false,uptimeMin:120,cores:8,arch:'arm64'};
function ringSVG(pct,color){
  const r=26,c=2*Math.PI*r,off=c*(1-Math.max(0,Math.min(100,Number(pct)||0))/100);
  return `<svg viewBox="0 0 64 64"><circle class="bg" cx="32" cy="32" r="${r}"/><circle cx="32" cy="32" r="${r}" stroke="${color}" stroke-dasharray="${c.toFixed(1)}" stroke-dashoffset="${off.toFixed(1)}"/></svg>`;
}
function fmtNetSpeed(kb){
  const n=kb||0;
  if(n>=1024)return (n/1024).toFixed(1)+'M';
  return n+'K';
}
function renderSysmonCard(card){
  if(!card)return;
  const badge=card.querySelector('.badge');
  const sz=card.dataset.size||'M';
  const s=sysStats;
  const diskPct=s.diskPct||0;
  const bp=s.battPct!=null?s.battPct:100;
  const items=[
    {lbl:'CPU',pct:s.cpu||0,val:`${s.cpu||0}%`,col:'#0a84ff'},
    {lbl:t('widgets.sysmon.mem'),pct:s.memPct||0,val:`${s.memPct||0}%`,col:'#af52de'},
  ];
  if(sz!=='S'){
    items.push({lbl:t('widgets.sysmon.disk'),pct:diskPct,val:`${diskPct}%`,col:diskPct>85?'#ff3b30':'#ff9500'});
    items.push({lbl:s.charging?t('widgets.sysmon.charging'):t('widgets.sysmon.battery'),pct:bp,val:s.battPct!=null?`${s.battPct}%`:'AC',col:bp<20?'#ff3b30':'#34c759'});
  }
  const upH=Math.floor((s.uptimeMin||0)/60),upM=(s.uptimeMin||0)%60;
  const netStr=`↓${fmtNetSpeed(s.netRxKB)} ↑${fmtNetSpeed(s.netTxKB)}`;
  let pillsHtml='';
  if(sz==='S'){
    pillsHtml=`<div class="sm-pills">
      <div class="sm-pill"><span class="k">${esc(t('widgets.sysmon.disk'))}</span><span class="v">${diskPct}%</span></div>
      <div class="sm-pill"><span class="k">${esc(s.charging?t('widgets.sysmon.chargingShort'):t('widgets.sysmon.battery'))}</span><span class="v">${s.battPct!=null?s.battPct+'%':'AC'}</span></div>
    </div>`;
  }else if(sz==='M'){
    pillsHtml=`<div class="sm-pills">
      <div class="sm-pill"><span class="k">${esc(t('widgets.sysmon.mem'))}</span><span class="v">${s.memUsedGB||0}/${s.memTotalGB||16} GB</span></div>
      <div class="sm-pill"><span class="k">${esc(t('widgets.sysmon.disk'))}</span><span class="v">${esc(t('widgets.sysmon.diskFree',{gb:s.diskFreeGB||0}))}</span></div>
      <div class="sm-pill"><span class="k">${esc(t('widgets.sysmon.netSpeed'))}</span><span class="v">${netStr}</span></div>
      <div class="sm-pill"><span class="k">${esc(t('widgets.sysmon.uptime'))}</span><span class="v">${esc(t('widgets.sysmon.uptimeLoad',{h:upH,m:upM,load:s.load1??0}))}</span></div>
    </div>`;
  }else{
    pillsHtml=`<div class="sm-pills">
      <div class="sm-pill"><span class="k">${esc(t('widgets.sysmon.memDetail'))}</span><span class="v">${s.memUsedGB||0} / ${s.memTotalGB||16} GB</span><span class="sub">${esc(t('widgets.sysmon.fileCache',{gb:s.memCachedGB||0}))}</span></div>
      <div class="sm-pill"><span class="k">${esc(t('widgets.sysmon.diskSpace'))}</span><span class="v">${esc(t('widgets.sysmon.diskAvail',{gb:s.diskFreeGB||0}))}</span><span class="sub">${esc(t('widgets.sysmon.diskUsed',{used:s.diskUsedGB||0,total:s.diskTotalGB||0}))}</span></div>
      <div class="sm-pill"><span class="k">${esc(t('widgets.sysmon.liveNet'))}</span><span class="v">${netStr}/s</span><span class="sub">${esc(t('widgets.sysmon.lanIp',{ip:s.localIp||'127.0.0.1'}))}</span></div>
      <div class="sm-pill"><span class="k">${esc(t('widgets.sysmon.sysLoad'))}</span><span class="v">${s.load1??0} · ${s.load5??0} · ${s.load15??0}</span><span class="sub">${esc(t('widgets.sysmon.loadAvgSub'))}</span></div>
      <div class="sm-pill"><span class="k">${esc(t('widgets.sysmon.cpu'))}</span><span class="v">${esc(s.chip||s.arch||'arm64')}</span><span class="sub">${esc(t('widgets.sysmon.coresSub',{cores:s.cores||8,arch:s.arch||'arm64'}))}</span></div>
      <div class="sm-pill"><span class="k">${esc(t('widgets.sysmon.uptimePower'))}</span><span class="v">${upH}h ${upM}m</span><span class="sub">${esc(s.charging?t('widgets.sysmon.pluggedCharging'):t('widgets.sysmon.onBattery'))}${s.battPct!=null?' · '+s.battPct+'%':''}</span></div>
    </div>`;
  }
  card.innerHTML=`
    <div class="w-hd"><span>${esc(t('widgets.sysmon.title'))}</span><span>${esc(sz==='S'?t('widgets.sysmon.coresShort',{cores:s.cores||8}):t('widgets.sysmon.chipCores',{chip:s.chip||s.arch||'arm64',cores:s.cores||8}))}</span></div>
    <div class="sm-rings">${items.map(it=>`
      <div class="sm-ring">
        <div class="sm-svg">${ringSVG(it.pct,it.col)}<div class="sm-val">${esc(it.val)}</div></div>
        <span class="sm-lbl">${esc(it.lbl)}</span>
      </div>`).join('')}</div>
    ${pillsHtml}`;
  if(badge)card.appendChild(badge);
}
async function pollSysStats(){
  const cards=document.querySelectorAll('#desktop .w-sysmon');
  if(!cards.length&&!windows.has('sys:widgets'))return;
  try{
    const res=await api.getSysStats();
    if(res){sysStats=res;cards.forEach(c=>renderSysmonCard(c))}
  }catch{}
}

const POMO_MODES=[{k:'focus',get label(){return t('widgets.pomo.mode.focus')},sec:25*60},{k:'short',get label(){return t('widgets.pomo.mode.short')},sec:5*60},{k:'long',get label(){return t('widgets.pomo.mode.long')},sec:15*60}];
const pomoState={mode:'focus',left:25*60,total:25*60,running:false,doneCount:0};
let _pomoAudioCtx=null;
function beepChime(){
  try{
    const Ctx=window.AudioContext||window.webkitAudioContext;
    if(!Ctx)return;
    if(!_pomoAudioCtx||_pomoAudioCtx.state==='closed')_pomoAudioCtx=new Ctx();
    if(_pomoAudioCtx.state==='suspended')_pomoAudioCtx.resume().catch(()=>{});
    const ctx=_pomoAudioCtx;
    const o=ctx.createOscillator(),g=ctx.createGain();
    o.type='sine';o.frequency.value=660;g.gain.setValueAtTime(.14,ctx.currentTime);
    g.gain.exponentialRampToValueAtTime(.001,ctx.currentTime+.55);
    o.connect(g);g.connect(ctx.destination);o.start();o.stop(ctx.currentTime+.55);
  }catch{}
}
function renderPomodoroCard(card){
  if(!card)return;
  const sz=card.dataset.size||'S';
  const p=pomoState;
  const pct=p.total>0?((p.total-p.left)/p.total)*100:0;
  const mm=String(Math.floor(p.left/60)).padStart(2,'0'),ss=String(p.left%60).padStart(2,'0');
  const curM=POMO_MODES.find(m=>m.k===p.mode)||POMO_MODES[0];
  const r=44,c=2*Math.PI*r,off=c*(1-pct/100);
  const subTxt=`${curM.label}${p.doneCount?t('widgets.pomo.rounds',{count:p.doneCount}):''}`;
  if(card._pmBuilt===sz){
    const hdSt=card.querySelector('.w-hd span:last-child');if(hdSt)hdSt.textContent=p.running?t('widgets.pomo.running'):t('widgets.pomo.ready');
    const arc=card.querySelector('.pm-ring svg circle:not(.bg)');if(arc)arc.setAttribute('stroke-dashoffset',off.toFixed(1));
    const tmB=card.querySelector('.pm-time b');if(tmB)tmB.textContent=`${mm}:${ss}`;
    const tmS=card.querySelector('.pm-time small');if(tmS)tmS.textContent=subTxt;
    const btn=card.querySelector('.pm-btn');if(btn)btn.textContent=p.running?t('widgets.pomo.pause'):t('widgets.pomo.start');
    card.querySelectorAll('.pm-m').forEach(m=>m.classList.toggle('on',m.dataset.pm===p.mode));
    return;
  }
  const badge=card.querySelector('.badge');
  const ringHTML=`<div class="pm-ring"><svg viewBox="0 0 100 100"><circle class="bg" cx="50" cy="50" r="${r}"/><circle cx="50" cy="50" r="${r}" stroke="#ff5e3a" stroke-dasharray="${c.toFixed(1)}" stroke-dashoffset="${off.toFixed(1)}"/></svg><div class="pm-time"><b>${mm}:${ss}</b><small>${esc(subTxt)}</small></div></div>`;
  const modesHTML=sz!=='S'?`<div class="pm-modes">${POMO_MODES.map(m=>`<button class="pm-m ${m.k===p.mode?'on':''}" data-pm="${m.k}">${esc(m.label)}</button>`).join('')}</div>`:'';
  const ctlsHTML=`<div class="pm-ctls"><button class="pm-btn">${esc(p.running?t('widgets.pomo.pause'):t('widgets.pomo.start'))}</button><button class="pm-rst" title="${esc(t('widgets.pomo.resetTitle'))}">${svg('rotate-ccw',12)}</button></div>`;
  card.innerHTML=`
    <div class="w-hd"><span>${esc(t('widgets.pomo.title'))}</span><span>${esc(p.running?t('widgets.pomo.running'):t('widgets.pomo.ready'))}</span></div>
    <div class="pm-wrap">${ringHTML}<div class="pm-side">${modesHTML}${ctlsHTML}</div></div>`;
  card._pmBuilt=sz;
  if(badge)card.appendChild(badge);
  card.querySelectorAll('[data-pm]').forEach(b=>b.onclick=e=>{
    if(document.body.classList.contains('jiggle'))return;
    e.stopPropagation();
    const m=POMO_MODES.find(x=>x.k===b.dataset.pm);if(!m)return;
    p.mode=m.k;p.total=m.sec;p.left=m.sec;p.running=false;
    document.querySelectorAll('#desktop .w-pomodoro').forEach(c=>renderPomodoroCard(c));
  });
  card.querySelector('.pm-btn')?.addEventListener('click',e=>{
    if(document.body.classList.contains('jiggle'))return;
    e.stopPropagation();p.running=!p.running;
    document.querySelectorAll('#desktop .w-pomodoro').forEach(c=>renderPomodoroCard(c));
  });
  card.querySelector('.pm-rst')?.addEventListener('click',e=>{
    if(document.body.classList.contains('jiggle'))return;
    e.stopPropagation();p.left=p.total;p.running=false;
    document.querySelectorAll('#desktop .w-pomodoro').forEach(c=>renderPomodoroCard(c));
  });
}
setInterval(()=>{
  if(!pomoState.running)return;
  pomoState.left=Math.max(0,pomoState.left-1);
  if(pomoState.left===0){
    pomoState.running=false;
    if(pomoState.mode==='focus')pomoState.doneCount++;
    beepChime();toast(pomoState.mode==='focus'?t('widgets.pomo.focusDoneToast'):t('widgets.pomo.breakDoneToast'));
  }
  document.querySelectorAll('#desktop .w-pomodoro').forEach(c=>renderPomodoroCard(c));
},1000);

const NOTE_TONES=[['yellow','#ffd60a'],['pink','#ff6b9d'],['blue','#38bdf8'],['mint','#34d399']];
function renderNotesCard(card,w){
  if(!card)return;
  const wi=w||store.widgets.find(x=>x.uid===card.dataset.wuid)||{tone:'yellow',noteText:''};
  const badge=card.querySelector('.badge');
  const isPreview=String(wi.uid||'').startsWith('pv_');
  card.dataset.tone=wi.tone||'yellow';
  card.innerHTML=`
    <div class="w-hd"><span>${esc(t('widgets.notes.title'))}</span><div class="wn-dots">${NOTE_TONES.map(([k,c])=>`<span class="wn-dot" data-nt="${k}" style="background:${c}" title="${esc(t('widgets.notes.toneTitle'))}"></span>`).join('')}</div></div>
    <textarea placeholder="${esc(t('widgets.notes.placeholder'))}">${esc(wi.noteText||(isPreview?t('widgets.notes.previewSample'):''))}</textarea>`;
  if(badge)card.appendChild(badge);
  if(isPreview)return;
  card.querySelectorAll('.wn-dot').forEach(d=>d.onclick=e=>{
    if(document.body.classList.contains('jiggle'))return;
    e.stopPropagation();wi.tone=d.dataset.nt;card.dataset.tone=wi.tone;save();
  });
  let ntSaveT=null;
  card.querySelector('textarea').oninput=e=>{
    wi.noteText=e.target.value;
    clearTimeout(ntSaveT);ntSaveT=setTimeout(()=>save(),300);
  };
}

function buildDefaultWsGroups(){return [
  {id:'work',name:t('widgets.ws.defaultGroup.work'),sites:[
    ['DeepSeek','https://chat.deepseek.com'],
    ['GitHub','https://github.com'],
    [t('widgets.ws.defaultSite.zhihu'),'https://www.zhihu.com'],
    [t('widgets.ws.defaultSite.bing'),'https://cn.bing.com'],
    [t('widgets.ws.defaultSite.feishu'),'https://www.feishu.cn'],
    [t('widgets.ws.defaultSite.qqdocs'),'https://docs.qq.com'],
  ]},
  {id:'chill',name:t('widgets.ws.defaultGroup.chill'),sites:[
    [t('widgets.ws.defaultSite.bili'),'https://www.bilibili.com'],
    [t('widgets.ws.defaultSite.netease'),'https://music.163.com'],
    [t('widgets.ws.defaultSite.qqmusic'),'https://y.qq.com'],
    [t('widgets.ws.defaultSite.xhs'),'https://www.xiaohongshu.com'],
    [t('widgets.ws.defaultSite.iqiyi'),'https://www.iqiyi.com'],
    [t('widgets.ws.defaultSite.douyin'),'https://www.douyin.com'],
  ]},
  {id:'shop',name:t('widgets.ws.defaultGroup.shop'),sites:[
    [t('widgets.ws.defaultSite.taobao'),'https://www.taobao.com'],
    [t('widgets.ws.defaultSite.jd'),'https://www.jd.com'],
    [t('widgets.ws.defaultSite.xhs'),'https://www.xiaohongshu.com'],
    [t('widgets.ws.defaultSite.smzdm'),'https://www.smzdm.com'],
    [t('widgets.ws.defaultSite.pdd'),'https://www.pinduoduo.com'],
    [t('widgets.ws.defaultSite.vip'),'https://www.vip.com'],
  ]},
];}
let wsEditingUid=null;
let wsModalWidget=null;
let wsModalGroupId=null;
function getWorkspaceGroups(){
  if(!store)return buildDefaultWsGroups();
  if(!Array.isArray(store.workspaceGroups)||!store.workspaceGroups.length){
    store.workspaceGroups=buildDefaultWsGroups();
  }
  return store.workspaceGroups;
}
function refreshAllWorkspaceCards(){
  document.querySelectorAll('#desktop .wcard.w-workspace').forEach(c=>{
    const wi=store.widgets.find(x=>x.uid===c.dataset.wuid);
    if(wi)renderWorkspaceCard(c,wi);
  });
}
function renderWorkspaceCard(card,w){
  if(!card)return;
  const wi=w||store.widgets.find(x=>x.uid===card.dataset.wuid)||{wsPreset:'work'};
  const isPreview=String(wi.uid||card.dataset.wuid||'').startsWith('pv_');
  const badge=card.querySelector('.badge');
  const sz=card.dataset.size||'M';
  const groups=getWorkspaceGroups();
  const pk=wi.wsPreset||groups[0].id;
  const preset=groups.find(g=>g.id===pk)||groups[0];
  if(!isPreview&&wi.wsPreset!==preset.id)wi.wsPreset=preset.id;
  const editing=!isPreview&&wsEditingUid&&wsEditingUid===wi.uid;
  card.classList.toggle('ws-editing',!!editing);
  const limit=sz==='L'?6:sz==='M'?4:2;
  const sites=(preset.sites||[]).slice(0,limit);
  const hostOf=u=>{try{return new URL(u).hostname.replace(/^www\./,'')}catch{return ''}};
  const tabsHtml=sz==='L'
    ?`<div class="ws-tabs">${groups.map(g=>`<button class="ws-tab${g.id===preset.id?' on':''}" data-pk="${esc(g.id)}">${esc(g.name)}</button>`).join('')}</div>`
    :'';
  const hdRight=editing
    ?`<div style="display:flex;gap:calc(4px * var(--gs));align-items:center"><button class="w-ibtn ws-addbtn" title="${esc(t('widgets.ws.addSiteTitle'))}">${svg('plus',11)}</button><button class="ws-done">${esc(t('common.done'))}</button></div>`
    :`<div style="display:flex;gap:calc(4px * var(--gs));align-items:center">${sz==='L'?'':`<button class="w-ibtn ws-sw" title="${esc(t('widgets.ws.switchGroupTitle'))}">${svg('layers',11)}</button>`}<button class="w-ibtn ws-cfg" title="${esc(t('widgets.ws.cfgTitle'))}">${svg('sliders-horizontal',11)}</button></div>`;
  const showAddTile=(editing||sites.length===0)&&sites.length<limit;
  const addTileHtml=showAddTile
    ?`<div class="ws-add-tile" title="${esc(t('widgets.ws.addSiteToGroupTitle'))}"><div class="ws-plus">＋</div><span>${esc(t('widgets.ws.addSiteTitle'))}</span></div>`
    :'';
  const goBtnHtml=sites.length
    ?`<button class="ws-go">${esc(sz==='S'?t('widgets.ws.openShort',{count:sites.length}):t('widgets.ws.openAll',{count:sites.length}))}</button>`
    :`<button class="ws-go ws-go-empty" style="opacity:.7">${esc(t('widgets.ws.addSiteToNamed',{name:preset.name}))}</button>`;
  card.innerHTML=`
    <div class="w-hd"><span>${esc(sz==='L'?t('widgets.ws.title'):preset.name)}</span>${hdRight}</div>
    ${tabsHtml}
    <div class="ws-list">${sites.map(([n,u],idx)=>`<div class="ws-site" data-idx="${idx}" data-u="${esc(u)}" data-t="${esc(n)}"><button class="ws-sdel" data-didx="${idx}" title="${esc(t('widgets.ws.removeFromGroupTitle'))}">×</button>${tileHTML(n,u)}<span>${esc(n)}</span>${sz==='L'?`<small>${esc(hostOf(u))}</small>`:''}</div>`).join('')}${addTileHtml}</div>
    ${goBtnHtml}`;
  if(badge)card.appendChild(badge);
  hydrateIcons(card);
  if(isPreview)return;
  card.querySelector('.ws-sw')?.addEventListener('click',e=>{
    if(document.body.classList.contains('jiggle'))return;
    e.stopPropagation();
    const idx=groups.findIndex(g=>g.id===preset.id);
    wi.wsPreset=groups[(idx+1)%groups.length].id;
    save();renderWorkspaceCard(card,wi);
  });
  card.querySelector('.ws-cfg')?.addEventListener('click',e=>{
    if(document.body.classList.contains('jiggle'))return;
    e.stopPropagation();openWorkspaceManager(wi,false);
  });
  card.querySelector('.ws-addbtn')?.addEventListener('click',e=>{
    e.stopPropagation();openWorkspaceManager(wi,true);
  });
  card.querySelector('.ws-add-tile')?.addEventListener('click',e=>{
    e.stopPropagation();openWorkspaceManager(wi,true);
  });
  card.querySelector('.ws-done')?.addEventListener('click',e=>{
    e.stopPropagation();wsEditingUid=null;renderWorkspaceCard(card,wi);
  });
  card.querySelectorAll('.ws-tab').forEach(b=>b.onclick=e=>{
    if(document.body.classList.contains('jiggle'))return;
    e.stopPropagation();
    wi.wsPreset=b.dataset.pk;
    save();renderWorkspaceCard(card,wi);
  });
  card.querySelectorAll('.ws-sdel').forEach(b=>b.onclick=e=>{
    e.stopPropagation();
    const idx=+b.dataset.didx;
    preset.sites.splice(idx,1);
    save();refreshAllWorkspaceCards();
  });
  card.querySelectorAll('.ws-site').forEach(el=>{
    let lpTimer=null,didLP=false;
    el.addEventListener('pointerdown',e=>{
      if(e.button!==0||e.target.closest('.ws-sdel')||document.body.classList.contains('jiggle'))return;
      didLP=false;
      if(editing)return;
      const sx=e.clientX,sy=e.clientY;
      const cancel=()=>{if(lpTimer){clearTimeout(lpTimer);lpTimer=null}removeEventListener('pointermove',mv);removeEventListener('pointerup',cancel);removeEventListener('pointercancel',cancel)};
      const mv=ev=>{if(Math.hypot(ev.clientX-sx,ev.clientY-sy)>8)cancel()};
      lpTimer=setTimeout(()=>{
        didLP=true;lpTimer=null;
        wsEditingUid=wi.uid;
        refreshAllWorkspaceCards();
        toast(t('widgets.ws.editModeToast'));
      },420);
      addEventListener('pointermove',mv);addEventListener('pointerup',cancel);addEventListener('pointercancel',cancel);
    });
    el.onclick=e=>{
      if(document.body.classList.contains('jiggle')||e.target.closest('.ws-sdel'))return;
      e.stopPropagation();
      if(didLP||editing)return;
      openWeb(el.dataset.u,el.dataset.t,false,el);
    };
  });
  card.querySelector('.ws-go')?.addEventListener('click',async e=>{
    if(document.body.classList.contains('jiggle'))return;
    e.stopPropagation();
    if(!sites.length){openWorkspaceManager(wi,true);return}
    for(const [n,u] of sites)await openWeb(u,n,false,card);
    toast(t('widgets.ws.launchedToast',{name:preset.name,count:sites.length}));
  });
}
function openWorkspaceManager(w,focusAdd){
  const groups=getWorkspaceGroups();
  wsModalWidget=w||null;
  wsModalGroupId=(w?.wsPreset&&groups.some(g=>g.id===w.wsPreset))?w.wsPreset:groups[0].id;
  renderWorkspaceModal();
  openModal('#wsmodal');
  if(focusAdd)setTimeout(()=>$('#wsm-sname')?.focus(),60);
}
function renderWorkspaceModal(){
  const groups=getWorkspaceGroups();
  let cur=groups.find(g=>g.id===wsModalGroupId)||groups[0];
  wsModalGroupId=cur.id;
  const gEl=$('#wsm-groups');
  gEl.innerHTML=groups.map(g=>`<button class="wsm-pill${g.id===cur.id?' on':''}" data-gid="${esc(g.id)}">${esc(g.name)} (${g.sites.length})</button>`).join('')+`<button class="wsm-pill add" id="wsm-gnew">${esc(t('widgets.ws.newGroupBtn'))}</button>`;
  gEl.querySelectorAll('[data-gid]').forEach(b=>b.onclick=()=>{
    wsModalGroupId=b.dataset.gid;
    if(wsModalWidget){wsModalWidget.wsPreset=wsModalGroupId;save();refreshAllWorkspaceCards()}
    renderWorkspaceModal();
  });
  gEl.querySelector('#wsm-gnew').onclick=()=>{
    const id='grp_'+Date.now().toString(36);
    const name=t('widgets.ws.customGroupName',{num:groups.length+1});
    groups.push({id,name,sites:[]});
    wsModalGroupId=id;
    if(wsModalWidget)wsModalWidget.wsPreset=id;
    save();refreshAllWorkspaceCards();renderWorkspaceModal();
    setTimeout(()=>{const inp=$('#wsm-gname');inp?.focus();inp?.select()},30);
  };
  const gNameIn=$('#wsm-gname');
  gNameIn.value=cur.name;
  gNameIn.oninput=()=>{
    const v=gNameIn.value.trim();
    if(!v)return;
    cur.name=v;save();refreshAllWorkspaceCards();
    const pill=gEl.querySelector(`[data-gid="${cur.id}"]`);
    if(pill)pill.textContent=`${cur.name} (${cur.sites.length})`;
  };
  const delBtn=$('#wsm-gdel');
  delBtn.disabled=groups.length<=1;
  delBtn.style.opacity=groups.length<=1?'.45':'1';
  delBtn.onclick=()=>{
    if(groups.length<=1)return;
    const idx=groups.findIndex(g=>g.id===cur.id);
    if(idx>=0)groups.splice(idx,1);
    wsModalGroupId=groups[0].id;
    store.widgets.forEach(x=>{if(x.id==='workspace'&&x.wsPreset===cur.id)x.wsPreset=wsModalGroupId});
    save();refreshAllWorkspaceCards();renderWorkspaceModal();
    toast(t('widgets.ws.deletedGroupToast',{name:cur.name}));
  };
  const sl=$('#wsm-slist');
  sl.innerHTML=cur.sites.length?cur.sites.map(([n,u],idx)=>`
    <div class="wsm-row">${tileHTML(n,u)}<span class="wsm-n">${esc(n)}</span><span class="wsm-u">${esc(u)}</span><button class="btn danger" data-ridx="${idx}" style="padding:3px 9px;font-size:11px">${esc(t('common.delete'))}</button></div>`).join('')
    :`<div style="font-size:12px;color:var(--muted);padding:10px 4px">${esc(t('widgets.ws.emptySites'))}</div>`;
  hydrateIcons(sl);
  sl.querySelectorAll('[data-ridx]').forEach(b=>b.onclick=()=>{
    cur.sites.splice(+b.dataset.ridx,1);
    save();refreshAllWorkspaceCards();renderWorkspaceModal();
  });
  const existUrls=new Set(cur.sites.map(([,u])=>u));
  const quickPool=(store.bookmarks||[]).filter(b=>!b.private&&b.url&&!existUrls.has(b.url)).slice(0,16);
  const qEl=$('#wsm-quick');
  qEl.innerHTML=quickPool.length?quickPool.map(b=>`<button class="wsm-qchip" data-qt="${esc(b.title)}" data-qu="${esc(b.url)}">＋ ${esc(b.title)}</button>`).join('')
    :`<span style="font-size:11.5px;color:var(--muted)">${esc(t('widgets.ws.allDesktopAdded'))}</span>`;
  qEl.querySelectorAll('.wsm-qchip').forEach(b=>b.onclick=()=>{
    cur.sites.push([b.dataset.qt,b.dataset.qu]);
    save();refreshAllWorkspaceCards();renderWorkspaceModal();
  });
}
$('#wsm-sadd').onclick=()=>{
  const groups=getWorkspaceGroups();
  const cur=groups.find(g=>g.id===wsModalGroupId)||groups[0];
  const name=$('#wsm-sname').value.trim();
  let url=$('#wsm-surl').value.trim();
  if(!url){toast(t('widgets.ws.enterUrlToast'));return}
  if(!/^https?:\/\//i.test(url))url='https://'+url;
  const finalName=name||(()=>{try{return new URL(url).hostname.replace(/^www\./,'')}catch{return url}})();
  cur.sites.push([finalName,url]);
  $('#wsm-sname').value='';$('#wsm-surl').value='';
  save();refreshAllWorkspaceCards();renderWorkspaceModal();
  toast(t('widgets.ws.addedSiteToast',{site:finalName,group:cur.name}));
};
const wsmSurl=$('#wsm-surl');const isWsmIme=attachImeGuard(wsmSurl);
if(wsmSurl)wsmSurl.onkeydown=e=>{if(e.key==='Enter'&&!isWsmIme(e))$('#wsm-sadd').click()};
$('#wsm-done').onclick=()=>closeModal('#wsmodal');
$('#wsmodal').addEventListener('click',e=>{if(e.target.id==='wsmodal')closeModal('#wsmodal')});
function renderRecentCard(card){
  if(!card)return;
  const badge=card.querySelector('.badge');
  const sz=card.dataset.size||'S';
  const limit=sz==='L'?12:sz==='M'?8:4;
  const seen=new Set(),items=[];
  const pushSite=(title,url)=>{
    if(!url||!url.startsWith('http'))return;
    try{
      const host=new URL(url).hostname.replace(/^www\./,'');
      if(seen.has(host))return;seen.add(host);
      items.push({title:title||host,url});
    }catch{}
  };
  const privNormSet=new Set((store.bookmarks||[]).filter(b=>b.private).map(b=>normalizeBookmarkUrl(b.url)).filter(Boolean));
  (store.history||[]).forEach(h=>{if(items.length<limit&&!privNormSet.has(normalizeBookmarkUrl(h.url)))pushSite(h.title,h.url)});
  (store.bookmarks||[]).forEach(b=>{if(items.length<limit&&!b.private)pushSite(b.title,b.url)});
  card.innerHTML=`
    <div class="w-hd"><span>${esc(t('widgets.recent.title'))}</span><span style="opacity:.7">${esc(t('widgets.recent.sub'))}</span></div>
    <div class="wr-grid">${items.map(it=>`
      <div class="wr-it" data-u="${esc(it.url)}" data-t="${esc(it.title)}" title="${esc(it.title)}">
        ${tileHTML(it.title,it.url)}
        <span>${esc(it.title)}</span>
      </div>`).join('')}</div>`;
  if(badge)card.appendChild(badge);
  hydrateIcons(card);
  card.querySelectorAll('.wr-it').forEach(el=>el.onclick=e=>{
    if(document.body.classList.contains('jiggle'))return;
    e.stopPropagation();openWeb(el.dataset.u,el.dataset.t,false,el);
  });
}
let wgAppTab='all',wgAppQ='';
const wgPreviewSizes={search:'M',clock:'S',weather:'S',media:'S',sysmon:'M',pomodoro:'S',notes:'S',workspace:'M',recent:'S'};
const WIDGET_SIZE_TIPS={
  search:{get M(){return t('widgets.gallery.tips.search.M')},get W(){return t('widgets.gallery.tips.search.W')}},
  clock:{get S(){return t('widgets.gallery.tips.clock.S')},get M(){return t('widgets.gallery.tips.clock.M')},get L(){return t('widgets.gallery.tips.clock.L')}},
  weather:{get S(){return t('widgets.gallery.tips.weather.S')},get M(){return t('widgets.gallery.tips.weather.M')},get L(){return t('widgets.gallery.tips.weather.L')}},
  media:{get S(){return t('widgets.gallery.tips.media.S')},get M(){return t('widgets.gallery.tips.media.M')},get L(){return t('widgets.gallery.tips.media.L')}},
  sysmon:{get S(){return t('widgets.gallery.tips.sysmon.S')},get M(){return t('widgets.gallery.tips.sysmon.M')},get L(){return t('widgets.gallery.tips.sysmon.L')}},
  pomodoro:{get S(){return t('widgets.gallery.tips.pomodoro.S')},get M(){return t('widgets.gallery.tips.pomodoro.M')},get L(){return t('widgets.gallery.tips.pomodoro.L')}},
  notes:{get S(){return t('widgets.gallery.tips.notes.S')},get M(){return t('widgets.gallery.tips.notes.M')},get L(){return t('widgets.gallery.tips.notes.L')}},
  workspace:{get S(){return t('widgets.gallery.tips.workspace.S')},get M(){return t('widgets.gallery.tips.workspace.M')},get L(){return t('widgets.gallery.tips.workspace.L')}},
  recent:{get S(){return t('widgets.gallery.tips.recent.S')},get M(){return t('widgets.gallery.tips.recent.M')},get L(){return t('widgets.gallery.tips.recent.L')}},
};
function buildPreviewDims(span,scale){
  return {w:Math.round((span.w*GRID_CELL_W+(span.w-1)*GRID_GAP)*scale),h:Math.round((span.h*GRID_CELL_H+(span.h-1)*GRID_GAP)*scale)};
}
function renderWidgetGalleryApp(body){
  ensureWidgets();
  const navItems=[
    ['all',t('widgets.gallery.navAll'),'layout-panel-left',WIDGET_DEFS.length],
    ['search',t('widgets.defs.search.name'),'search',store.widgets.filter(x=>x.id==='search').length],
    ['clock',t('widgets.defs.clock.name'),'clock-3',store.widgets.filter(x=>x.id==='clock').length],
    ['weather',t('widgets.defs.weather.name'),'cloud',store.widgets.filter(x=>x.id==='weather').length],
    ['media',t('widgets.defs.media.name'),'music',store.widgets.filter(x=>x.id==='media').length],
    ['sysmon',t('widgets.defs.sysmon.name'),'cpu',store.widgets.filter(x=>x.id==='sysmon').length],
    ['pomodoro',t('widgets.defs.pomodoro.name'),'timer',store.widgets.filter(x=>x.id==='pomodoro').length],
    ['notes',t('widgets.defs.notes.name'),'sticky-note',store.widgets.filter(x=>x.id==='notes').length],
    ['workspace',t('widgets.defs.workspace.name'),'layers',store.widgets.filter(x=>x.id==='workspace').length],
    ['recent',t('widgets.defs.recent.name'),'layout-grid',store.widgets.filter(x=>x.id==='recent').length],
    ['installed',t('widgets.gallery.navInstalled'),'check',store.widgets.length],
  ];
  body.innerHTML=`
    <div class="wg-app">
      <div class="wg-side">
        <input id="wga-q" placeholder="${esc(t('widgets.gallery.searchPlaceholder'))}" value="${esc(wgAppQ)}">
        ${navItems.map(([k,n,ic,c])=>`<div class="wg-nav ${wgAppTab===k?'on':''}" data-wgt="${k}">${svg(ic,15)}<span>${n}</span>${c?`<span class="cnt">${c}</span>`:''}</div>`).join('')}
      </div>
      <div class="wg-main" id="wga-main"></div>
    </div>`;
  const main=body.querySelector('#wga-main');
  const qIn=body.querySelector('#wga-q');
  qIn.oninput=()=>{wgAppQ=qIn.value.trim().toLowerCase();renderMain()};
  body.querySelectorAll('.wg-nav').forEach(el=>el.onclick=()=>{wgAppTab=el.dataset.wgt;renderWidgetGalleryApp(body)});
  const renderMain=()=>{
    if(wgAppTab==='installed'){
      main.innerHTML=`
        <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:14px">
          <div><b style="font-size:17px">${esc(t('widgets.gallery.installedTitle'))}</b><div style="font-size:12px;color:var(--muted);margin-top:2px">${esc(t('widgets.gallery.installedSub',{count:store.widgets.length}))}</div></div>
          <button class="btn ghost" id="wga-reset" style="padding:7px 14px;font-size:12.5px">${esc(t('widgets.gallery.resetLayoutBtn'))}</button>
        </div>
        <div class="setgroup">${store.widgets.length?store.widgets.map(w=>{
          const def=WIDGET_DEFS.find(d=>d.id===w.id);
          const curSz=w.size||def?.defSize||'S';
          const szBtns=(def?.sizes||[]).map(s=>`<button class="${s.k===curSz?'on':''}" data-iu="${esc(w.uid)}" data-sz="${s.k}">${esc(s.label)}</button>`).join('');
          const sub=w.id==='weather'?t('widgets.gallery.weatherCitySub',{city:getWeatherCity(w)||t('widgets.gallery.autoLocate')}):(def?.desc||'');
          return `<div class="setrow" style="gap:10px">
            <div style="min-width:0;flex:1"><b>${esc(def?.name||w.id)}</b><small>${esc(sub)}</small></div>
            <div class="wg-sz">${szBtns}</div>
            ${w.id==='weather'?`<button class="btn ghost" data-icfg="${esc(w.uid)}" style="padding:5px 11px;font-size:11.5px">${esc(t('widgets.gallery.settingsBtn'))}</button>`:''}
            <button class="btn danger" data-idel="${esc(w.uid)}" style="padding:5px 11px;font-size:11.5px">${esc(t('widgets.gallery.removeBtn'))}</button>
          </div>`;
        }).join(''):`<div style="padding:20px;color:var(--muted);font-size:13px">${esc(t('widgets.gallery.emptyInstalled'))}</div>`}</div>`;
      main.querySelector('#wga-reset')?.addEventListener('click',()=>{
        store.gridLayout={};store.widgets=defaultWidgets();save();renderDesktop();refreshAllWeathers(false);renderWidgetGalleryApp(body);toast(t('desktop.widget.toastGridReset'));
      });
      main.querySelectorAll('.wg-sz button').forEach(b=>b.onclick=()=>{
        const w=store.widgets.find(x=>x.uid===b.dataset.iu);if(!w)return;
        setWidgetSize(w,b.dataset.sz);
        renderWidgetGalleryApp(body);
      });
      main.querySelectorAll('[data-icfg]').forEach(b=>b.onclick=()=>{
        const w=store.widgets.find(x=>x.uid===b.dataset.icfg);if(w)openWeatherSettings(w);
      });
      main.querySelectorAll('[data-idel]').forEach(b=>b.onclick=()=>{
        const w=store.widgets.find(x=>x.uid===b.dataset.idel);if(w)removeWidgetInstance(w);
      });
      return;
    }
    if(wgAppTab==='all'){
      const defs=WIDGET_DEFS.filter(d=>!wgAppQ||d.name.toLowerCase().includes(wgAppQ)||d.desc.toLowerCase().includes(wgAppQ));
      main.innerHTML=`<div style="margin-bottom:14px"><b style="font-size:17px">${esc(t('widgets.gallery.allTitle'))}</b><div style="font-size:12px;color:var(--muted);margin-top:2px">${esc(t('widgets.gallery.allSub'))}</div></div><div class="wg-grid" id="wga-grid"></div>`;
      const grid=main.querySelector('#wga-grid');
      defs.forEach(def=>{
        const minSpan=def.sizes[0];
        const scale=def.id==='search'?0.76:0.86;
        const dims=buildPreviewDims(minSpan,scale);
        const count=store.widgets.filter(x=>x.id===def.id).length;
        const tile=document.createElement('div');
        tile.className='wg-tile';
        tile.innerHTML=`
          <div class="wg-tile-pv"><div class="wg-pwrap" style="width:${dims.w}px;height:${dims.h}px;--gs:${scale}"></div></div>
          <div class="wg-tile-info">
            <div style="min-width:0"><b>${esc(def.name)}</b><small>${esc(def.sizes.map(s=>s.label).join(' / '))}${count?` · ${esc(t('widgets.gallery.desktopCount',{count}))}`:''}</small></div>
            <span style="opacity:.5;flex:none">${svg('chevron-right',16)}</span>
          </div>`;
        const pcard=buildWidgetEl({uid:'pv_min_'+def.id,id:def.id,enabled:true,size:minSpan.k,city:store.settings.weatherCity||''});
        pcard.querySelector('.badge')?.remove();
        tile.querySelector('.wg-pwrap').appendChild(pcard);
        tile.onclick=()=>{wgAppTab=def.id;wgPreviewSizes[def.id]=minSpan.k;renderWidgetGalleryApp(body)};
        grid.appendChild(tile);
      });
      return;
    }
    const def=WIDGET_DEFS.find(d=>d.id===wgAppTab)||WIDGET_DEFS[0];
    const curSz=wgPreviewSizes[def.id]||def.sizes[0].k;
    const span=def.sizes.find(s=>s.k===curSz)||def.sizes[0];
    const scale=span.h>=4?0.78:0.92;
    const dims=buildPreviewDims(span,scale);
    const count=store.widgets.filter(x=>x.id===def.id).length;
    const szBtns=def.sizes.map(s=>`<button class="${s.k===curSz?'on':''}" data-psz="${s.k}">${s.label} (${s.w}×${s.h})</button>`).join('');
    const tip=WIDGET_SIZE_TIPS[def.id]?.[curSz]||def.desc;
    const extraCtl=def.id==='weather'
      ?`<input class="wg-city-in" placeholder="${esc(t('widgets.gallery.cityInputPlaceholder'))}"><button class="btn ghost wg-ex" style="padding:7px 13px;font-size:12px">${esc(t('widgets.gallery.customFieldsBtn'))}</button>`
      :def.id==='search'?`<button class="btn ghost wg-ex" style="padding:7px 13px;font-size:12px">${esc(t('widgets.gallery.customEnginesBtn'))}</button>`
      :def.id==='workspace'?`<button class="btn ghost wg-ex" style="padding:7px 13px;font-size:12px">${esc(t('widgets.gallery.manageWsBtn'))}</button>`
      :(def.id==='clock'&&api?.platform==='darwin')?`<button class="btn ghost wg-ex" style="padding:7px 13px;font-size:12px">${esc(t('widgets.gallery.syncCalBtn'))}</button>`:'';
    main.innerHTML=`
      <div class="wg-detail">
        <button class="wg-back" id="wga-back">${svg('chevron-left',14)}${esc(t('widgets.gallery.navAll'))}</button>
        <div class="wg-stage">
          <div class="wg-pwrap" style="width:${dims.w}px;height:${dims.h}px;--gs:${scale}"></div>
        </div>
        <div class="wg-dfoot">
          <div class="wg-drow">
            <div class="wg-meta"><b>${esc(def.name)}${count?` <span style="font-size:12px;font-weight:500;color:var(--muted)">· ${esc(t('widgets.gallery.desktopCount',{count}))}</span>`:''}</b><small>${esc(tip)}</small></div>
            <div class="wg-sz">${szBtns}</div>
          </div>
          <div class="wg-drow">
            <div class="wg-ops">${extraCtl}</div>
            <button class="btn wg-add" style="padding:8px 20px;font-size:13px">${esc(t('widgets.gallery.addSizeBtn',{label:span.label}))}</button>
          </div>
        </div>
      </div>`;
    const pcard=buildWidgetEl({uid:'pv_det_'+def.id,id:def.id,enabled:true,size:curSz,city:store.settings.weatherCity||''});
    pcard.querySelector('.badge')?.remove();
    main.querySelector('.wg-pwrap').appendChild(pcard);
    main.querySelector('#wga-back').onclick=()=>{wgAppTab='all';renderWidgetGalleryApp(body)};
    main.querySelectorAll('[data-psz]').forEach(b=>b.onclick=()=>{wgPreviewSizes[def.id]=b.dataset.psz;renderMain()});
    main.querySelector('.wg-ex')?.addEventListener('click',()=>{
      if(def.id==='weather')openWeatherSettings(store.widgets.find(x=>x.id==='weather'));
      else if(def.id==='search')openEngineManager();
      else if(def.id==='workspace')openWorkspaceManager(store.widgets.find(x=>x.id==='workspace'),false);
      else if(def.id==='clock'){refreshCalendar(true);toast(t('widgets.clock.syncingCalToast'))}
    });
    main.querySelector('.wg-add').onclick=()=>{
      const cityVal=main.querySelector('.wg-city-in')?.value.trim();
      addWidgetInstance(def.id,null,null,{size:curSz,city:cityVal!==undefined&&cityVal!==''?cityVal:undefined});
    };
  };
  renderMain();
}
function openWidgetManager(){openSystem('widgets')}
$('#wg-done').onclick=()=>closeModal('#widgetmodal');
$('#wg-reset').onclick=()=>{store.gridLayout={};store.widgets=defaultWidgets();save();renderDesktop();refreshAllWeathers(false);openWidgetManager();toast(t('desktop.widget.toastGridReset'))};
$('#widgetmodal').addEventListener('click',e=>{if(e.target.id==='widgetmodal')closeModal('#widgetmodal')});

$('#city-cancel').onclick=()=>closeModal('#citymodal');
$('#city-save').onclick=async()=>{
  const city=$('#city-in').value.trim();
  if(activeWeatherWidget)activeWeatherWidget.city=city;
  store.settings.weatherCity=city;
  await save();closeModal('#citymodal');
  await refreshWeatherFor(activeWeatherWidget,true);
  toast(city?t('widgets.weather.citySwitched',{city}):t('widgets.weather.cityAuto'));
};
const cityIn=$('#city-in');const isCityIme=attachImeGuard(cityIn);
if(cityIn)cityIn.onkeydown=e=>{if(e.key==='Enter'&&!isCityIme(e))$('#city-save').click()};
$('#citymodal').addEventListener('click',e=>{if(e.target.id==='citymodal')closeModal('#citymodal')});

let cmdItems=[],cmdIdx=0;
function buildCmdList(q){
  const ql=q.trim().toLowerCase(),out=[];
  windows.forEach((W,key)=>{
    if(W.closing)return;
    const title=W.kind==='web'?(winState.find(x=>x.id===W.id)?.title||W.title||t('widgets.cmd.webWinFallback')):(W.el.querySelector('.tb-sys-title')?.textContent||t('widgets.cmd.sysWinFallback'));
    const url=W.kind==='web'?(winState.find(x=>x.id===W.id)?.url||W.url||''):'';
    if(!ql||title.toLowerCase().includes(ql)||url.toLowerCase().includes(ql)){
      out.push({title,sub:url||t('widgets.cmd.sysApp'),tag:t('widgets.cmd.tagOpen'),tagCls:'t-open',icon:W.kind==='web'?null:'app-window',url,fn:()=>showWindow(key)});
    }
  });
  const tagCmd=t('widgets.cmd.tagCmd');
  const quickCmds=[
    {title:t('widgets.cmd.newPage.title'),sub:t('widgets.cmd.newPage.sub'),tag:tagCmd,tagCls:'t-act',icon:'plus',kw:t('widgets.cmd.newPage.kw'),fn:()=>{const nw=getNewWindowTarget();openWeb(nw.url,nw.title,true,null,null,false,{newWindow:true})}},
    {title:t('widgets.cmd.toggleTheme.title'),sub:t('widgets.cmd.toggleTheme.sub'),tag:tagCmd,tagCls:'t-act',icon:'moon',kw:t('widgets.cmd.toggleTheme.kw'),fn:()=>{const next=document.body.classList.contains('dark')?'light':'dark';store.settings.theme=next;applyThemeWithSweep(next==='dark',null,false,()=>save());toast(t('theme.mode.switched',{mode:next==='dark'?t('theme.mode.dark'):t('theme.mode.light')}))}},
    {title:t('widgets.cmd.nextBing.title'),sub:t('widgets.cmd.nextBing.sub'),tag:tagCmd,tagCls:'t-act',icon:'image',kw:t('widgets.cmd.nextBing.kw'),fn:()=>nextBingWallpaper()},
    {title:t('widgets.cmd.openWidgets.title'),sub:t('widgets.cmd.openWidgets.sub'),tag:tagCmd,tagCls:'t-act',icon:'layout-panel-left',kw:t('widgets.cmd.openWidgets.kw'),fn:()=>openSystem('widgets')},
    {title:t('widgets.cmd.openHistory.title'),sub:t('widgets.cmd.openHistory.sub'),tag:tagCmd,tagCls:'t-act',icon:'history',kw:t('widgets.cmd.openHistory.kw'),fn:()=>openSystem('history')},
    {title:t('widgets.cmd.openDownloads.title'),sub:t('widgets.cmd.openDownloads.sub'),tag:tagCmd,tagCls:'t-act',icon:'download',kw:t('widgets.cmd.openDownloads.kw'),fn:()=>openSystem('downloads')},
    {title:t('widgets.cmd.openStore.title'),sub:t('widgets.cmd.openStore.sub'),tag:tagCmd,tagCls:'t-act',icon:'store',kw:t('widgets.cmd.openStore.kw'),fn:()=>openSystem('store')},
    {title:t('widgets.cmd.editLayout.title'),sub:t('widgets.cmd.editLayout.sub'),tag:tagCmd,tagCls:'t-act',icon:'layout-grid',kw:t('widgets.cmd.editLayout.kw'),fn:()=>{setJiggle(true);toast(t('widgets.cmd.editLayoutToast'))}},
    {title:t('widgets.cmd.closeAll.title'),sub:t('widgets.cmd.closeAll.sub',{key:api?.platform==='win32'?'Ctrl+Shift+W':'⇧⌘W'}),tag:tagCmd,tagCls:'t-act',icon:'x',kw:t('widgets.cmd.closeAll.kw'),fn:()=>closeAllWindows()},
    {title:t('widgets.cmd.openSettings.title'),sub:t('widgets.cmd.openSettings.sub'),tag:tagCmd,tagCls:'t-act',icon:'settings',kw:t('widgets.cmd.openSettings.kw'),fn:()=>openSystem('settings')},
  ];
  const pushQuickCmds=(maxLen)=>{
    quickCmds.forEach(c=>{
      if(out.length>=maxLen)return;
      if(!ql||c.title.toLowerCase().includes(ql)||c.sub.toLowerCase().includes(ql)||c.kw.toLowerCase().includes(ql))out.push(c);
    });
  };
  const pushRecentQuick=(maxLen)=>{
    getSearchHistory().slice(0,4).forEach(sh=>{
      if(out.length>=maxLen||!sh.q)return;
      if(!ql||String(sh.q).toLowerCase().includes(ql)){
        out.push({
          title:sh.q,sub:sh.tag?t('widgets.cmd.recentSubWithTag',{tag:sh.tag}):t('widgets.cmd.tagRecent'),tag:t('widgets.cmd.tagRecent'),tagCls:'t-sh',icon:'history',
          fn:()=>{const u=resolveInputToUrl(sh.q);if(!u)return;recordSearchHistory(sh.q);openWeb(u,null,false,null,null,true)}
        });
      }
    });
  };
  const pushBookmarks=(maxLen)=>{
    (store.bookmarks||[]).forEach(b=>{
      if(b.private||out.length>=maxLen)return;
      if(!ql||b.title.toLowerCase().includes(ql)||b.url.toLowerCase().includes(ql)){
        out.push({title:b.title,sub:b.url,tag:t('widgets.cmd.tagBm'),url:b.url,fn:()=>openWeb(b.url,b.title)});
      }
    });
  };
  if(cmdTab==='open'){
  }else if(cmdTab==='bm'){
    out.length=0;pushBookmarks(24);
  }else if(cmdTab==='cmd'){
    out.length=0;pushQuickCmds(24);
  }else{
    pushRecentQuick(8);
    pushBookmarks(13);
    pushQuickCmds(18);
  }
  if(q.trim()){
    const targetUrl=resolveInputToUrl(q);
    const isUrl=/^https?:\/\//i.test(q.trim())||/^[a-z0-9-]+(\.[a-z0-9-]+)+/i.test(q.trim());
    const eng=getActiveEngine().name;
    out.unshift({
      title:isUrl?t('widgets.cmd.openUrl',{q:q.trim()}):t('widgets.cmd.searchWith',{eng,q:q.trim()}),
      sub:targetUrl,tag:t('widgets.cmd.tagGo'),tagCls:'t-go',icon:'search',fn:()=>{recordSearchHistory(q.trim());openWeb(targetUrl,null,false,null,null,true)}
    });
  }
  cmdItems=out.slice(0,18);cmdIdx=0;
  const list=$('#cmd-list');
  const cntEl=$('#cmd-cnt');
  if(cntEl)cntEl.textContent=cmdItems.length?t('widgets.cmd.resultsCount',{count:cmdItems.length}):'';
  list.innerHTML=cmdItems.map((it,i)=>{
    const icHtml=it.url?tileHTML(it.title,it.url):`<span class="cmd-ic">${svg(it.icon||'globe',15)}</span>`;
    return `<div class="cmd-row ${i===0?'on':''}" data-ci="${i}">
      ${icHtml}
      <div style="min-width:0;flex:1">
        <div style="font-weight:500;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(it.title)}</div>
        <div style="font-size:11.5px;color:var(--muted);white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(it.sub||'')}</div>
      </div>
      <span class="cmd-tag ${it.tagCls||''}">${esc(it.tag)}</span>
    </div>`;
  }).join('')||`<div style="color:var(--muted);font-size:13px;padding:24px 10px;text-align:center">${esc(t('widgets.cmd.empty'))}</div>`;
  hydrateIcons(list);
  list.querySelectorAll('.cmd-row').forEach(r=>{
    r.onmouseenter=()=>{cmdIdx=+r.dataset.ci;syncCmdActive()};
    r.onclick=()=>{const it=cmdItems[+r.dataset.ci];closeModal('#cmdmodal');it&&it.fn()};
  });
}
function syncCmdActive(){
  $('#cmd-list').querySelectorAll('.cmd-row').forEach((r,i)=>r.classList.toggle('on',i===cmdIdx));
  $('#cmd-list .cmd-row.on')?.scrollIntoView({block:'nearest'});
}
const CMD_TABS=['all','open','bm','cmd'];
let cmdTab='all';
function syncCmdTabs(){
  $('#cmd-tabs')?.querySelectorAll('.cmd-tab').forEach(b=>b.classList.toggle('on',b.dataset.ct===cmdTab));
}
function openCmdPalette(tab){
  cmdTab=CMD_TABS.includes(tab)?tab:'all';
  const sic=$('#cmd-sic');if(sic&&!sic.innerHTML)sic.innerHTML=svg('search',18);
  syncCmdTabs();
  const inp=$('#cmd-in');
  inp.value='';buildCmdList('');
  openModal('#cmdmodal');
  setTimeout(()=>inp.focus(),50);
}
$('#cmd-tabs')?.querySelectorAll('.cmd-tab').forEach(b=>b.onclick=()=>{
  cmdTab=b.dataset.ct;syncCmdTabs();buildCmdList($('#cmd-in').value);$('#cmd-in').focus();
});
$('#cmd-esc')?.addEventListener('click',()=>closeModal('#cmdmodal'));
const cmdIn=$('#cmd-in');const isCmdIme=attachImeGuard(cmdIn);
cmdIn.oninput=e=>buildCmdList(e.target.value);
cmdIn.onkeydown=e=>{
  if(e.isComposing||e.keyCode===229||isCmdIme(e))return;
  if(e.key==='Tab'){e.preventDefault();cmdTab=CMD_TABS[(CMD_TABS.indexOf(cmdTab)+1)%CMD_TABS.length];syncCmdTabs();buildCmdList($('#cmd-in').value)}
  else if(e.key==='ArrowDown'){e.preventDefault();if(cmdItems.length){cmdIdx=(cmdIdx+1)%cmdItems.length;syncCmdActive()}}
  else if(e.key==='ArrowUp'){e.preventDefault();if(cmdItems.length){cmdIdx=(cmdIdx-1+cmdItems.length)%cmdItems.length;syncCmdActive()}}
  else if(e.key==='Enter'){e.preventDefault();const it=cmdItems[cmdIdx];closeModal('#cmdmodal');it&&it.fn()}
};
$('#cmdmodal').addEventListener('click',e=>{if(e.target.id==='cmdmodal')closeModal('#cmdmodal')});

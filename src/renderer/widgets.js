// Desktop widgets & command palette
const STD_SIZES=[{k:'S',label:'小',w:2,h:2},{k:'M',label:'中',w:4,h:2},{k:'L',label:'大',w:4,h:4}];
const WIDGET_DEFS=[
  {id:'search',name:'搜索胶囊',desc:'直达网址、多引擎下拉与自定义搜索及 ⌘K',defSize:'W',sizes:[{k:'M',label:'中',w:6,h:1},{k:'W',label:'宽',w:8,h:1},{k:'XL',label:'超大',w:10,h:1}]},
  {id:'clock',name:'时钟日程',desc:'实时时钟 + macOS 系统日历今日日程 + 轻待办',defSize:'M',sizes:STD_SIZES},
  {id:'weather',name:'实时天气',desc:'当前温度、逐小时/3天预报，支持切换城市与自定义显示项',defSize:'S',sizes:STD_SIZES},
  {id:'media',name:'媒体播放',desc:'联动 13 家音乐/视频平台，桌面直接切歌控播与滚词',defSize:'M',sizes:STD_SIZES},
  {id:'sysmon',name:'系统监控',desc:'实时 CPU、内存与电池环形仪表盘（借鉴 Widgeto / macnewtab）',defSize:'M',sizes:STD_SIZES},
  {id:'pomodoro',name:'番茄专注钟',desc:'液态玻璃环形专注倒计时，支持专注/短休/长休与完成计数',defSize:'S',sizes:STD_SIZES},
  {id:'notes',name:'灵感便签',desc:'多色磨砂桌面便签，随手记录自动保存，支持多张并存',defSize:'S',sizes:STD_SIZES},
  {id:'workspace',name:'工作区快启',desc:'把一组常用网站打包为场景套件，一键同时开启多窗口',defSize:'M',sizes:STD_SIZES},
  {id:'recent',name:'最近访问',desc:'常访网站多宫格快启入口',defSize:'S',sizes:STD_SIZES},
];
const WEATHER_FIELD_DEFS=[
  {k:'hiLo',label:'最高 / 最低温'},
  {k:'feels',label:'体感温度'},
  {k:'humidity',label:'空气湿度'},
  {k:'wind',label:'风速'},
  {k:'uv',label:'紫外线指数'},
  {k:'visibility',label:'能见度'},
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
    toast(`桌面空间不足，无法添加「${def.name} (${span.w}×${span.h})」，请先腾出空位或改用更小尺寸`);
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
  toast(`已新增「${def.name}」小组件`);
}
function removeWidgetInstance(w){
  if(w?.id==='search'){closeSearchHistory(true);closeEngineDropdown()}
  store.widgets=store.widgets.filter(x=>x.uid!==w.uid);
  delete store.gridLayout['w:'+w.uid];
  save();renderDesktop();
  if(windows.has('sys:widgets'))fillSystem('widgets');
  toast('小组件已移出桌面');
}
const BUILTIN_ENGINES=[
  {id:'bing',name:'必应',url:'https://cn.bing.com/search?q={q}'},
  {id:'google',name:'Google',url:'https://www.google.com/search?q={q}'},
  {id:'baidu',name:'百度',url:'https://www.baidu.com/s?wd={q}'},
  {id:'sogou',name:'搜狗',url:'https://www.sogou.com/web?query={q}'},
  {id:'zhihu',name:'知乎',url:'https://www.zhihu.com/search?type=content&q={q}'},
  {id:'bili',name:'B站',url:'https://search.bilibili.com/all?keyword={q}'},
  {id:'github',name:'GitHub',url:'https://github.com/search?q={q}'},
  {id:'xhs',name:'小红书',url:'https://www.xiaohongshu.com/search_result?keyword={q}'},
  {id:'ddg',name:'DuckDuckGo',url:'https://duckduckgo.com/?q={q}'},
  {id:'perplexity',name:'Perplexity AI',url:'https://www.perplexity.ai/search?q={q}'},
  {id:'metaso',name:'秘塔 AI 搜索',url:'https://metaso.cn/?q={q}'},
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
  const lang=store?.settings?.language||'zh-CN';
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
  const title=lang==='en-US'?'New Tab':lang==='zh-TW'?'新分頁':'新标签页';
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
    </div>`).join('')+`<div class="ed-div"></div><div class="ed-row" data-eadd="1"><span style="width:20px;display:inline-flex;justify-content:center">${svg('plus',14)}</span><span>自定义搜索引擎…</span></div>`;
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
        btn.title=`${curEng.name} · 下拉切换或自定义搜索引擎`;
        btn.setAttribute('aria-label',curEng.name);
        btn.innerHTML=`${tileHTML(curEng.name,engOrigin,null,'ed-ic')}`;
        hydrateIcons(btn);
      }
      if(inp)inp.placeholder='搜索内容或输入网址';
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
  filtered.unshift({q,tag:isUrl?'网址':curEng.name,at:Date.now()});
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
    drop.innerHTML=`<div class="sh-empty">暂无搜索历史，输入关键词回车后自动记录</div><button class="sh-more" id="sh-more">打开历史档案</button>`;
  }else{
    drop.innerHTML=`
      <div class="sh-hd"><span>${kw?'匹配的历史搜索':'最近搜索'}</span><button class="sh-clr" id="sh-clr">清空</button></div>
      <div class="sh-list">${items.map(it=>`
        <div class="sh-row" data-q="${esc(it.q)}">
          <span class="sh-ic">${svg('history',13)}</span>
          <span class="sh-q">${esc(it.q)}</span>
          ${it.tag?`<span class="sh-tag">${esc(it.tag)}</span>`:''}
          <button class="sh-del" data-dq="${esc(it.q)}" title="删除此条记录">×</button>
        </div>`).join('')}</div>
      <button class="sh-more" id="sh-more">查看全部历史档案</button>`;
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
    toast('已清空搜索历史');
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
        <button class="btn ghost" data-de="${esc(en.id)}" style="padding:4px 10px;font-size:11.5px">删除</button>
      </div>`).join(''):'<div style="font-size:12.5px;color:var(--muted);padding:6px 2px">暂无自定义引擎，在下方添加后即可在搜索框下拉选择</div>';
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
  if(!name||!raw){toast('请填写名称和搜索链接');return}
  let url=/^https?:\/\//i.test(raw)?raw:'https://'+raw;
  if(!url.includes('{q}'))url+=(url.includes('?')?'&q={q}':'?q={q}');
  store.settings.customEngines=Array.isArray(store.settings.customEngines)?store.settings.customEngines:[];
  const id='c'+Date.now();
  store.settings.customEngines.push({id,name,url});
  store.settings.search=id;
  save();renderDesktop();openEngineManager();
  toast('已添加并切换为 '+name);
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
function updateClockWidget(){
  const d=new Date();
  const hh=String(d.getHours()).padStart(2,'0'),mm=String(d.getMinutes()).padStart(2,'0');
  const wk=['日','一','二','三','四','五','六'][d.getDay()];
  document.querySelectorAll('#desktop .w-clock').forEach(card=>{
    const wkEl=card.querySelector('.wc-wk'),dayEl=card.querySelector('.wc-day'),tEl=card.querySelector('.wc-time'),wEl=card.querySelector('.wc-wall');
    if(wkEl)wkEl.textContent=`星期${wk}`;
    if(dayEl)dayEl.textContent=String(d.getDate());
    if(tEl)tEl.textContent=`${hh}:${mm}`;
    if(wEl)wEl.textContent=bingWall?.title?`${d.getMonth()+1}月 · ${bingWall.title}`:`${d.getMonth()+1}月${d.getDate()}日`;
  });
}
let clockAddingS=false;
function renderClockCard(card){
  if(!card)return;
  const badge=card.querySelector('.badge');
  const sz=card.dataset.size||'M';
  const d=new Date();
  const hh=String(d.getHours()).padStart(2,'0'),mm=String(d.getMinutes()).padStart(2,'0');
  const wk=['日','一','二','三','四','五','六'][d.getDay()];
  store.todos=Array.isArray(store.todos)?store.todos:[];
  const wallTxt=bingWall?.title?`${d.getMonth()+1}月 · ${bingWall.title}`:`${d.getMonth()+1}月${d.getDate()}日`;
  const submitTodo=inp=>{
    const v=(inp?.value||'').trim();if(!v)return;
    store.todos.unshift({id:'t'+Date.now(),text:v,done:false});
    if(store.todos.length>30)store.todos.length=30;
    clockAddingS=false;
    save();renderClockCard(card);
    if(sz!=='S')card.querySelector('.wt-in')?.focus();
  };
  if(sz==='S'){
    const nextTodo=store.todos.find(t=>!t.done);
    const nextEv=calEvents[0];
    let botHTML=`<div class="wc-wall">${esc(wallTxt)}</div>`;
    if(clockAddingS){
      botHTML=`<div class="wt-addrow"><input class="wt-in" placeholder="输入待办按回车…"><button class="wt-addbtn" title="添加">${svg('check',11)}</button></div>`;
    }else if(nextEv){
      botHTML=`<div class="wc-peek"><span class="wt-bar" style="background:#007aff;height:calc(12px * var(--gs))"></span><span style="overflow:hidden;text-overflow:ellipsis">${esc(nextEv.time+' · '+nextEv.title)}</span></div>`;
    }else if(nextTodo){
      botHTML=`<div class="wt-item" data-tid="${esc(nextTodo.id)}" style="padding:0"><span class="wt-chk"></span><div class="wt-main"><div class="wt-txt">${esc(nextTodo.text)}</div></div></div>`;
    }
    card.innerHTML=`
      <div class="wc-top">
        <div class="wc-datehd"><span class="wc-wk">星期${wk}</span><span class="wc-day">${d.getDate()}</span></div>
        <div class="wc-acts">
          <button class="w-ibtn wc-plus" title="新增待办">${svg('plus',11)}</button>
          <button class="w-ibtn wc-sync" title="同步 macOS 日历">${svg('rotate-cw',10)}</button>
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
      e.stopPropagation();refreshCalendar(true);toast('正在同步 macOS 日历…');
    });
    const inpS=card.querySelector('.wt-in');
    if(inpS){
      inpS.onkeydown=e=>{if(e.isComposing||e.keyCode===229)return;if(e.key==='Enter')submitTodo(inpS);else if(e.key==='Escape'){clockAddingS=false;renderClockCard(card)}};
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
  const todoHTML=store.todos.map((t,i)=>`
    <div class="wt-item ${t.done?'done':''}" data-tid="${esc(t.id)}">
      <span class="wt-bar" style="background:${TODO_COLORS[(i+calEvents.length)%TODO_COLORS.length]}"></span>
      <span class="wt-chk">${t.done?svg('check',10):''}</span>
      <div class="wt-main"><div class="wt-txt" title="${esc(t.text)}">${esc(t.text)}</div></div>
      <button class="wt-del" title="删除">×</button>
    </div>`).join('');
  const emptyHint=!calHTML&&!todoHTML?'<div style="font-size:calc(11.5px * var(--gs));color:#86868b;padding:6px 2px">今日暂无日程，下方可新增待办</div>':'';
  const pending=calEvents.length+store.todos.filter(t=>!t.done).length;
  card.innerHTML=`
    <div class="wc-split">
      <div class="wc-left">
        <div class="wc-top"><span class="wc-wk">星期${wk}</span><span class="wc-day">${d.getDate()}</span></div>
        <div class="wc-time">${hh}:${mm}</div>
        ${sz==='M'?`<div class="wc-wall">${esc(wallTxt)}</div>`:''}
      </div>
      <div class="wc-right">
        <div class="w-hd" style="margin-bottom:calc(5px * var(--gs))">
          <span>今日日程 · ${pending}</span>
          <div class="wc-acts">
            <button class="w-ibtn wc-plus" title="新增待办">${svg('plus',11)}</button>
            <button class="w-ibtn wc-sync" title="同步 macOS 系统日历">${svg('rotate-cw',11)}</button>
          </div>
        </div>
        <div class="wt-list">${calHTML}${todoHTML}${emptyHint}</div>
        <div class="wt-addrow"><input class="wt-in" placeholder="添加待办，回车保存…"><button class="wt-addbtn" title="添加待办">${svg('plus',12)}</button></div>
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
    e.stopPropagation();refreshCalendar(true);toast('正在同步 macOS 日历…');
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
  if(inp)inp.onkeydown=e=>{if(e.isComposing||e.keyCode===229)return;if(e.key==='Enter')submitTodo(inp)};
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
  list.innerHTML='<div style="font-size:12px;color:var(--muted);margin:4px 0 6px;font-weight:600">显示的天气信息</div>'+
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
  const d=weatherByCity.get(cityKey)||null;
  const city=d?.city||(getWeatherCity(wi)||'定位中…');
  const temp=d?.temp!=null?`${d.temp}°`:'--°';
  const desc=d?.desc||'获取天气中…';
  const kind=d?.kind||'cloud';
  const ic=weatherIconName(kind);
  card.dataset.kind=kind;
  const sz=card.dataset.size||'S';
  const hiLoHTML=(wf.hiLo&&d?.high!=null&&d?.low!=null)?`<div class="ww-hilo">最高 <span class="ww-hi">${d.high}°</span> · 最低 <span class="ww-lo">${d.low}°</span></div>`:'';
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
  if(wf.feels)cells.push(['体感',d?.feels!=null&&d.feels!=='--'?`${d.feels}°`:'—']);
  if(wf.humidity)cells.push(['湿度',d?.humidity!=null&&d.humidity!=='--'?`${d.humidity}%`:'—']);
  if(wf.wind)cells.push(['风速',d?.wind!=null&&d.wind!=='--'?`${d.wind}km/h`:'—']);
  if(wf.uv)cells.push(['紫外线',d?.uv!=null&&d.uv!=='--'?`${d.uv}`:'—']);
  if(wf.visibility)cells.push(['能见度',d?.visibility!=null&&d.visibility!=='--'?`${d.visibility}km`:'—']);
  card.innerHTML=`
    <div class="ww-hd">
      <span class="ww-city" title="点击修改城市与显示项">${esc(city)}</span>
      <div class="ww-acts">
        <button class="w-ibtn ww-cfg" title="天气设置（城市与显示项）">${svg('sliders-horizontal',11)}</button>
        <button class="w-ibtn ww-ref" title="刷新天气">${svg('rotate-cw',11)}</button>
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
    e.stopPropagation();refreshWeatherFor(wi,true);toast('正在刷新天气…');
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
  ['网易云音乐','https://music.163.com'],
  ['QQ音乐','https://y.qq.com'],
  ['B站','https://www.bilibili.com'],
  ['YouTube Music','https://music.youtube.com'],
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
      <div class="w-hd"><span>媒体播放</span><span style="opacity:.7">联动网页</span></div>
      <div class="wm-row">
        <div class="wm-art">${svg('music',sz==='L'?38:22)}</div>
        <div class="wm-info">
          <div class="wm-title">暂无正在播放</div>
          <div class="wm-artist">打开音乐或视频网页即可控播</div>
        </div>
      </div>
      <div class="wm-quicks">${qList.map(([n,u])=>`<button class="wm-quick" data-mu="${esc(u)}" data-mn="${esc(n)}">${esc(n)}</button>`).join('')}</div>`;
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
      <div class="wm-prog" title="点击跳转进度"><i style="width:${pct.toFixed(1)}%"></i></div>
      <span class="wm-tm">${fmtSec(m.duration)}</span>
    </div>`:'';
  const ctlsHTML=`
    <div class="wm-ctls">
      <button class="wm-btn wm-prev" title="上一首">${svg('skip-back',13)}</button>
      <button class="wm-btn wm-play" title="${m.playing?'暂停':'播放'}">${svg(m.playing?'pause':'play',15)}</button>
      <button class="wm-btn wm-next" title="下一首">${svg('skip-forward',13)}</button>
      ${sz!=='S'?`<button class="wm-btn wm-mute" title="${m.muted?'取消静音':'静音'}">${svg(m.muted?'volume-x':'volume-2',13)}</button>`:''}
    </div>`;
  if(sz==='M'){
    const mLyric=lrc.cur
      ?`${lrc.prev?`<div class="wl-dim">${esc(lrc.prev)}</div>`:''}<div class="wl-cur">${esc(lrc.cur)}</div>${lrc.next?`<div class="wl-dim">${esc(lrc.next)}</div>`:''}`
      :`<div class="wl-dim">♪ 正在同步歌词…</div>`;
    card.innerHTML=`
      <div class="wm-msplit">
        <div class="wm-mleft">
          <div class="wm-row">
            <div class="wm-art">${artHTML}</div>
            <div class="wm-info">
              <div class="wm-title" title="${esc(m.title)}">${esc(m.title)}</div>
              <div class="wm-artist" title="${esc(m.artist)}">${esc(m.artist)}</div>
              <button class="wm-src" title="切换到播放窗口">${esc(m.site||'网页媒体')}</button>
            </div>
          </div>
          <div>${progHTML}${ctlsHTML}</div>
        </div>
        <div class="wm-mright">${mLyric}</div>
      </div>`;
  }else if(sz==='L'){
    const lLyric=lrc.cur
      ?`${lrc.prev?`<div class="wl-dim">${esc(lrc.prev)}</div>`:''}<div class="wl-cur">${esc(lrc.cur)}</div>${lrc.next?`<div class="wl-dim">${esc(lrc.next)}</div>`:''}${lrc.next2?`<div class="wl-dim">${esc(lrc.next2)}</div>`:''}`
      :`<div class="wl-dim" style="text-align:center">♪ 正在同步歌词…</div>`;
    card.innerHTML=`
      <div class="wm-row">
        <div class="wm-art">${artHTML}</div>
        <div class="wm-info">
          <div class="wm-title" title="${esc(m.title)}">${esc(m.title)}</div>
          <div class="wm-artist" title="${esc(m.artist)}">${esc(m.artist)}</div>
          <button class="wm-src" title="切换到播放窗口">${esc(m.site||'网页媒体')}</button>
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
    {lbl:'内存',pct:s.memPct||0,val:`${s.memPct||0}%`,col:'#af52de'},
  ];
  if(sz!=='S'){
    items.push({lbl:'磁盘',pct:diskPct,val:`${diskPct}%`,col:diskPct>85?'#ff3b30':'#ff9500'});
    items.push({lbl:s.charging?'充电中':'电量',pct:bp,val:s.battPct!=null?`${s.battPct}%`:'AC',col:bp<20?'#ff3b30':'#34c759'});
  }
  const upH=Math.floor((s.uptimeMin||0)/60),upM=(s.uptimeMin||0)%60;
  const netStr=`↓${fmtNetSpeed(s.netRxKB)} ↑${fmtNetSpeed(s.netTxKB)}`;
  let pillsHtml='';
  if(sz==='S'){
    pillsHtml=`<div class="sm-pills">
      <div class="sm-pill"><span class="k">磁盘</span><span class="v">${diskPct}%</span></div>
      <div class="sm-pill"><span class="k">${s.charging?'充电':'电量'}</span><span class="v">${s.battPct!=null?s.battPct+'%':'AC'}</span></div>
    </div>`;
  }else if(sz==='M'){
    pillsHtml=`<div class="sm-pills">
      <div class="sm-pill"><span class="k">内存</span><span class="v">${s.memUsedGB||0}/${s.memTotalGB||16} GB</span></div>
      <div class="sm-pill"><span class="k">磁盘</span><span class="v">剩 ${s.diskFreeGB||0} GB</span></div>
      <div class="sm-pill"><span class="k">网速</span><span class="v">${netStr}</span></div>
      <div class="sm-pill"><span class="k">运行</span><span class="v">${upH}h ${upM}m · 负载 ${s.load1??0}</span></div>
    </div>`;
  }else{
    pillsHtml=`<div class="sm-pills">
      <div class="sm-pill"><span class="k">内存详情</span><span class="v">${s.memUsedGB||0} / ${s.memTotalGB||16} GB</span><span class="sub">文件缓存 ${s.memCachedGB||0} GB</span></div>
      <div class="sm-pill"><span class="k">磁盘空间</span><span class="v">可用 ${s.diskFreeGB||0} GB</span><span class="sub">已用 ${s.diskUsedGB||0} / ${s.diskTotalGB||0} GB</span></div>
      <div class="sm-pill"><span class="k">实时网速</span><span class="v">${netStr}/s</span><span class="sub">局域网 ${esc(s.localIp||'127.0.0.1')}</span></div>
      <div class="sm-pill"><span class="k">系统负载</span><span class="v">${s.load1??0} · ${s.load5??0} · ${s.load15??0}</span><span class="sub">1 / 5 / 15 分钟均值</span></div>
      <div class="sm-pill"><span class="k">处理器</span><span class="v">${esc(s.chip||s.arch||'arm64')}</span><span class="sub">${s.cores||8} 核心 · ${esc(s.arch||'arm64')}</span></div>
      <div class="sm-pill"><span class="k">运行与电源</span><span class="v">${upH}h ${upM}m</span><span class="sub">${s.charging?'已接通电源充电':'电池供电'}${s.battPct!=null?' · '+s.battPct+'%':''}</span></div>
    </div>`;
  }
  card.innerHTML=`
    <div class="w-hd"><span>系统状态</span><span>${esc(sz==='S'?`${s.cores||8} 核`:`${s.chip||s.arch||'arm64'} · ${s.cores||8} 核`)}</span></div>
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

const POMO_MODES=[{k:'focus',label:'专注',sec:25*60},{k:'short',label:'短休',sec:5*60},{k:'long',label:'长休',sec:15*60}];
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
  const subTxt=`${curM.label}${p.doneCount?` · ${p.doneCount}轮`:''}`;
  if(card._pmBuilt===sz){
    const hdSt=card.querySelector('.w-hd span:last-child');if(hdSt)hdSt.textContent=p.running?'专注中':'已就绪';
    const arc=card.querySelector('.pm-ring svg circle:not(.bg)');if(arc)arc.setAttribute('stroke-dashoffset',off.toFixed(1));
    const tmB=card.querySelector('.pm-time b');if(tmB)tmB.textContent=`${mm}:${ss}`;
    const tmS=card.querySelector('.pm-time small');if(tmS)tmS.textContent=subTxt;
    const btn=card.querySelector('.pm-btn');if(btn)btn.textContent=p.running?'暂停':'开始';
    card.querySelectorAll('.pm-m').forEach(m=>m.classList.toggle('on',m.dataset.pm===p.mode));
    return;
  }
  const badge=card.querySelector('.badge');
  const ringHTML=`<div class="pm-ring"><svg viewBox="0 0 100 100"><circle class="bg" cx="50" cy="50" r="${r}"/><circle cx="50" cy="50" r="${r}" stroke="#ff5e3a" stroke-dasharray="${c.toFixed(1)}" stroke-dashoffset="${off.toFixed(1)}"/></svg><div class="pm-time"><b>${mm}:${ss}</b><small>${subTxt}</small></div></div>`;
  const modesHTML=sz!=='S'?`<div class="pm-modes">${POMO_MODES.map(m=>`<button class="pm-m ${m.k===p.mode?'on':''}" data-pm="${m.k}">${m.label}</button>`).join('')}</div>`:'';
  const ctlsHTML=`<div class="pm-ctls"><button class="pm-btn">${p.running?'暂停':'开始'}</button><button class="pm-rst" title="重置">${svg('rotate-ccw',12)}</button></div>`;
  card.innerHTML=`
    <div class="w-hd"><span>番茄专注钟</span><span>${p.running?'专注中':'已就绪'}</span></div>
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
    beepChime();toast(pomoState.mode==='focus'?'番茄专注完成！休息一下吧':'休息结束，准备开始下一轮');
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
    <div class="w-hd"><span>灵感便签</span><div class="wn-dots">${NOTE_TONES.map(([k,c])=>`<span class="wn-dot" data-nt="${k}" style="background:${c}" title="切换便签颜色"></span>`).join('')}</div></div>
    <textarea placeholder="随手记点灵感、备忘或链接…">${esc(wi.noteText||(isPreview?'• 下午 3 点产品评审\n• 整理 Panvo 新版小组件\n• 记得同步日历':''))}</textarea>`;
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

const DEFAULT_WS_GROUPS=[
  {id:'work',name:'办公套件',sites:[
    ['DeepSeek','https://chat.deepseek.com'],
    ['GitHub','https://github.com'],
    ['知乎','https://www.zhihu.com'],
    ['必应','https://cn.bing.com'],
    ['飞书文档','https://www.feishu.cn'],
    ['腾讯文档','https://docs.qq.com'],
  ]},
  {id:'chill',name:'影音娱乐',sites:[
    ['哔哩哔哩','https://www.bilibili.com'],
    ['网易云音乐','https://music.163.com'],
    ['QQ音乐','https://y.qq.com'],
    ['小红书','https://www.xiaohongshu.com'],
    ['爱奇艺','https://www.iqiyi.com'],
    ['抖音','https://www.douyin.com'],
  ]},
  {id:'shop',name:'日常购物',sites:[
    ['淘宝','https://www.taobao.com'],
    ['京东','https://www.jd.com'],
    ['小红书','https://www.xiaohongshu.com'],
    ['什么值得买','https://www.smzdm.com'],
    ['拼多多','https://www.pinduoduo.com'],
    ['唯品会','https://www.vip.com'],
  ]},
];
let wsEditingUid=null;
let wsModalWidget=null;
let wsModalGroupId=null;
function getWorkspaceGroups(){
  if(!store)return DEFAULT_WS_GROUPS;
  if(!Array.isArray(store.workspaceGroups)||!store.workspaceGroups.length){
    store.workspaceGroups=DEFAULT_WS_GROUPS.map(g=>({id:g.id,name:g.name,sites:g.sites.map(s=>[...s])}));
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
    ?`<div style="display:flex;gap:calc(4px * var(--gs));align-items:center"><button class="w-ibtn ws-addbtn" title="添加网站">${svg('plus',11)}</button><button class="ws-done">完成</button></div>`
    :`<div style="display:flex;gap:calc(4px * var(--gs));align-items:center">${sz==='L'?'':`<button class="w-ibtn ws-sw" title="切换分组">${svg('layers',11)}</button>`}<button class="w-ibtn ws-cfg" title="自定义分组与网站">${svg('sliders-horizontal',11)}</button></div>`;
  const showAddTile=(editing||sites.length===0)&&sites.length<limit;
  const addTileHtml=showAddTile
    ?`<div class="ws-add-tile" title="添加网站到此分组"><div class="ws-plus">＋</div><span>添加网站</span></div>`
    :'';
  const goBtnHtml=sites.length
    ?`<button class="ws-go">${sz==='S'?`一键打开 (${sites.length})`:`一键打开全部 (${sites.length})`}</button>`
    :`<button class="ws-go ws-go-empty" style="opacity:.7">添加网站到「${esc(preset.name)}」</button>`;
  card.innerHTML=`
    <div class="w-hd"><span>${esc(sz==='L'?'工作区快启':preset.name)}</span>${hdRight}</div>
    ${tabsHtml}
    <div class="ws-list">${sites.map(([n,u],idx)=>`<div class="ws-site" data-idx="${idx}" data-u="${esc(u)}" data-t="${esc(n)}"><button class="ws-sdel" data-didx="${idx}" title="移出此分组">×</button>${tileHTML(n,u)}<span>${esc(n)}</span>${sz==='L'?`<small>${esc(hostOf(u))}</small>`:''}</div>`).join('')}${addTileHtml}</div>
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
        toast('已进入套件编辑模式：点 × 删除，点 ＋ 添加网站');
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
    toast(`已一键启动「${preset.name}」${sites.length} 个应用`);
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
  gEl.innerHTML=groups.map(g=>`<button class="wsm-pill${g.id===cur.id?' on':''}" data-gid="${esc(g.id)}">${esc(g.name)} (${g.sites.length})</button>`).join('')+`<button class="wsm-pill add" id="wsm-gnew">＋ 新建分组</button>`;
  gEl.querySelectorAll('[data-gid]').forEach(b=>b.onclick=()=>{
    wsModalGroupId=b.dataset.gid;
    if(wsModalWidget){wsModalWidget.wsPreset=wsModalGroupId;save();refreshAllWorkspaceCards()}
    renderWorkspaceModal();
  });
  gEl.querySelector('#wsm-gnew').onclick=()=>{
    const id='grp_'+Date.now().toString(36);
    const name=`自定义分组 ${groups.length+1}`;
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
    toast(`已删除分组「${cur.name}」`);
  };
  const sl=$('#wsm-slist');
  sl.innerHTML=cur.sites.length?cur.sites.map(([n,u],idx)=>`
    <div class="wsm-row">${tileHTML(n,u)}<span class="wsm-n">${esc(n)}</span><span class="wsm-u">${esc(u)}</span><button class="btn danger" data-ridx="${idx}" style="padding:3px 9px;font-size:11px">删除</button></div>`).join('')
    :'<div style="font-size:12px;color:var(--muted);padding:10px 4px">暂无网站，可从下方桌面应用快选或手动添加</div>';
  hydrateIcons(sl);
  sl.querySelectorAll('[data-ridx]').forEach(b=>b.onclick=()=>{
    cur.sites.splice(+b.dataset.ridx,1);
    save();refreshAllWorkspaceCards();renderWorkspaceModal();
  });
  const existUrls=new Set(cur.sites.map(([,u])=>u));
  const quickPool=(store.bookmarks||[]).filter(b=>!b.private&&b.url&&!existUrls.has(b.url)).slice(0,16);
  const qEl=$('#wsm-quick');
  qEl.innerHTML=quickPool.length?quickPool.map(b=>`<button class="wsm-qchip" data-qt="${esc(b.title)}" data-qu="${esc(b.url)}">＋ ${esc(b.title)}</button>`).join('')
    :'<span style="font-size:11.5px;color:var(--muted)">桌面应用均已加入当前分组</span>';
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
  if(!url){toast('请输入网址');return}
  if(!/^https?:\/\//i.test(url))url='https://'+url;
  const finalName=name||(()=>{try{return new URL(url).hostname.replace(/^www\./,'')}catch{return url}})();
  cur.sites.push([finalName,url]);
  $('#wsm-sname').value='';$('#wsm-surl').value='';
  save();refreshAllWorkspaceCards();renderWorkspaceModal();
  toast(`已添加「${finalName}」到「${cur.name}」`);
};
$('#wsm-surl').onkeydown=e=>{if(e.key==='Enter')$('#wsm-sadd').click()};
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
    <div class="w-hd"><span>最近访问</span><span style="opacity:.7">快启</span></div>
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
  search:{M:'标准搜索胶囊（4×1），支持下拉切换 8 家内置及自定义引擎与 ⌘K',W:'宽幅搜索胶囊（6×1），输入长网址与关键词更舒展'},
  clock:{S:'紧凑时钟卡（2×2），显示星期日期、实时时钟与快速新增待办',M:'时钟日程双栏卡（4×2），右侧同步 macOS 系统日历今日日程与待办',L:'大号日程看板（4×4），完整展示今日全部系统日程与待办列表'},
  weather:{S:'紧凑天气卡（2×2），展示当前温度、天气状态、高低温与自定义指标',M:'中号预报卡（4×2），增加今日 6 时段逐小时温度预报',L:'大号全览卡（4×4），展示逐小时预报 + 未来 3 天温差条 + 完整指标'},
  media:{S:'紧凑播放卡（2×2），展示专辑封面、歌名与播放/切歌按钮',M:'中号播放卡（4×2），左侧封面控播 + 右侧多行滚动歌词',L:'大号歌词播放卡（4×4），沉浸式多行同步歌词舞台 + 完整进度条'},
  sysmon:{S:'双环仪表盘（2×2），实时监测 CPU 与内存占用',M:'三环全览仪（4×2），实时监测 CPU、内存、电池电量与运行时长',L:'大号监控面板（4×4），清晰大环形表盘与详细硬件状态'},
  pomodoro:{S:'紧凑专注环（2×2），25 分钟专注倒计时与一键启停',M:'双栏专注钟（4×2），支持专注/短休/长休三模式切换与轮次计数',L:'大号沉浸专注钟（4×4），大环形倒计时与完成统计'},
  notes:{S:'紧凑便签（2×2），4 色磨砂随手记，自动持久化',M:'横幅便签（4×2），适合记录多行灵感或清单',L:'大号笔记卡（4×4），充足空间记录完整备忘'},
  workspace:{S:'迷你工作区（2×2），展示并一键打开 2 个核心站点',M:'横排工作区（4×2），展示并一键打开 4 个常用站点',L:'大号工作区（4×4），顶部切换办公/影音/购物套件，3×2 卡片展示并一键打开 6 个站点'},
  recent:{S:'四宫格快启（2×2），展示最近常访的 4 个网站',M:'八宫格快启（4×2），展示最近常访的 8 个网站',L:'十二宫格快启（4×4），大图标展示最近常访的 12 个网站'},
};
function buildPreviewDims(span,scale){
  return {w:Math.round((span.w*GRID_CELL_W+(span.w-1)*GRID_GAP)*scale),h:Math.round((span.h*GRID_CELL_H+(span.h-1)*GRID_GAP)*scale)};
}
function renderWidgetGalleryApp(body){
  ensureWidgets();
  const navItems=[
    ['all','全部小组件','layout-panel-left',WIDGET_DEFS.length],
    ['search','搜索胶囊','search',store.widgets.filter(x=>x.id==='search').length],
    ['clock','时钟日程','clock-3',store.widgets.filter(x=>x.id==='clock').length],
    ['weather','实时天气','cloud',store.widgets.filter(x=>x.id==='weather').length],
    ['media','媒体播放','music',store.widgets.filter(x=>x.id==='media').length],
    ['sysmon','系统监控','cpu',store.widgets.filter(x=>x.id==='sysmon').length],
    ['pomodoro','番茄专注钟','timer',store.widgets.filter(x=>x.id==='pomodoro').length],
    ['notes','灵感便签','sticky-note',store.widgets.filter(x=>x.id==='notes').length],
    ['workspace','工作区快启','layers',store.widgets.filter(x=>x.id==='workspace').length],
    ['recent','最近访问','layout-grid',store.widgets.filter(x=>x.id==='recent').length],
    ['installed','桌面上已有','check',store.widgets.length],
  ];
  body.innerHTML=`
    <div class="wg-app">
      <div class="wg-side">
        <input id="wga-q" placeholder="搜索小组件…" value="${esc(wgAppQ)}">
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
          <div><b style="font-size:17px">桌面上已添加的小组件</b><div style="font-size:12px;color:var(--muted);margin-top:2px">共 ${store.widgets.length} 个实例，可独立调整尺寸或移除</div></div>
          <button class="btn ghost" id="wga-reset" style="padding:7px 14px;font-size:12.5px">重置桌面布局</button>
        </div>
        <div class="setgroup">${store.widgets.length?store.widgets.map(w=>{
          const def=WIDGET_DEFS.find(d=>d.id===w.id);
          const curSz=w.size||def?.defSize||'S';
          const szBtns=(def?.sizes||[]).map(s=>`<button class="${s.k===curSz?'on':''}" data-iu="${esc(w.uid)}" data-sz="${s.k}">${s.label}</button>`).join('');
          const sub=w.id==='weather'?`城市：${getWeatherCity(w)||'自动定位'}`:(def?.desc||'');
          return `<div class="setrow" style="gap:10px">
            <div style="min-width:0;flex:1"><b>${esc(def?.name||w.id)}</b><small>${esc(sub)}</small></div>
            <div class="wg-sz">${szBtns}</div>
            ${w.id==='weather'?`<button class="btn ghost" data-icfg="${esc(w.uid)}" style="padding:5px 11px;font-size:11.5px">设置</button>`:''}
            <button class="btn danger" data-idel="${esc(w.uid)}" style="padding:5px 11px;font-size:11.5px">移除</button>
          </div>`;
        }).join(''):'<div style="padding:20px;color:var(--muted);font-size:13px">桌面暂无小组件，点击左侧「全部小组件」挑选并添加</div>'}</div>`;
      main.querySelector('#wga-reset')?.addEventListener('click',()=>{
        store.gridLayout={};store.widgets=defaultWidgets();save();renderDesktop();refreshAllWeathers(false);renderWidgetGalleryApp(body);toast('桌面网格布局已重置');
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
      const defs=WIDGET_DEFS.filter(d=>!wgAppQ||d.name.includes(wgAppQ)||d.desc.toLowerCase().includes(wgAppQ));
      main.innerHTML=`<div style="margin-bottom:14px"><b style="font-size:17px">全部小组件</b><div style="font-size:12px;color:var(--muted);margin-top:2px">点击任意小组件查看不同尺寸支持的内容并添加到桌面</div></div><div class="wg-grid" id="wga-grid"></div>`;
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
            <div style="min-width:0"><b>${esc(def.name)}</b><small>${esc(def.sizes.map(s=>s.label).join(' / '))} · ${count?`桌面已有 ${count} 个`:'点击查看详情'}</small></div>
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
      ?`<input class="wg-city-in" placeholder="城市(可选，留空自动)"><button class="btn ghost wg-ex" style="padding:7px 13px;font-size:12px">自定义显示项</button>`
      :def.id==='search'?`<button class="btn ghost wg-ex" style="padding:7px 13px;font-size:12px">自定义搜索引擎</button>`
      :def.id==='workspace'?`<button class="btn ghost wg-ex" style="padding:7px 13px;font-size:12px">管理分组与网站</button>`
      :def.id==='clock'?`<button class="btn ghost wg-ex" style="padding:7px 13px;font-size:12px">同步 macOS 日历</button>`:'';
    main.innerHTML=`
      <div class="wg-detail">
        <button class="wg-back" id="wga-back">${svg('chevron-left',14)}全部小组件</button>
        <div class="wg-stage">
          <div class="wg-pwrap" style="width:${dims.w}px;height:${dims.h}px;--gs:${scale}"></div>
        </div>
        <div class="wg-dfoot">
          <div class="wg-drow">
            <div class="wg-meta"><b>${esc(def.name)}${count?` <span style="font-size:12px;font-weight:500;color:var(--muted)">· 桌面已有 ${count} 个</span>`:''}</b><small>${esc(tip)}</small></div>
            <div class="wg-sz">${szBtns}</div>
          </div>
          <div class="wg-drow">
            <div class="wg-ops">${extraCtl}</div>
            <button class="btn wg-add" style="padding:8px 20px;font-size:13px">＋ 添加「${esc(span.label)}」到桌面</button>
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
      else if(def.id==='clock'){refreshCalendar(true);toast('正在同步 macOS 日历…')}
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
$('#wg-reset').onclick=()=>{store.gridLayout={};store.widgets=defaultWidgets();save();renderDesktop();refreshAllWeathers(false);openWidgetManager();toast('桌面网格布局已重置')};
$('#widgetmodal').addEventListener('click',e=>{if(e.target.id==='widgetmodal')closeModal('#widgetmodal')});

$('#city-cancel').onclick=()=>closeModal('#citymodal');
$('#city-save').onclick=async()=>{
  const city=$('#city-in').value.trim();
  if(activeWeatherWidget)activeWeatherWidget.city=city;
  store.settings.weatherCity=city;
  await save();closeModal('#citymodal');
  await refreshWeatherFor(activeWeatherWidget,true);
  toast(city?`天气城市已切换为 ${city}`:'已切换为自动定位天气');
};
$('#city-in').onkeydown=e=>{if(e.key==='Enter')$('#city-save').click()};
$('#citymodal').addEventListener('click',e=>{if(e.target.id==='citymodal')closeModal('#citymodal')});

let cmdItems=[],cmdIdx=0;
function buildCmdList(q){
  const ql=q.trim().toLowerCase(),out=[];
  windows.forEach((W,key)=>{
    if(W.closing)return;
    const title=W.kind==='web'?(winState.find(x=>x.id===W.id)?.title||W.title||'网页窗口'):(W.el.querySelector('.tb-sys-title')?.textContent||'系统窗口');
    const url=W.kind==='web'?(winState.find(x=>x.id===W.id)?.url||W.url||''):'';
    if(!ql||title.toLowerCase().includes(ql)||url.toLowerCase().includes(ql)){
      out.push({title,sub:url||'系统应用',tag:'已打开',icon:W.kind==='web'?null:'app-window',url,fn:()=>showWindow(key)});
    }
  });
  const quickCmds=[
    {title:'新建浏览器页面',sub:'按设置打开新窗口主页',tag:'快捷命令',tagCls:'t-act',icon:'plus',kw:'new tab xinjian 新建 页面',fn:()=>{const nw=getNewWindowTarget();openWeb(nw.url,nw.title,true,null,null,false,{newWindow:true})}},
    {title:'切换浅色 / 深色外观',sub:'立即切换界面主题模式',tag:'快捷命令',tagCls:'t-act',icon:'moon',kw:'dark light theme 深色 浅色 暗黑 外观',fn:()=>{const next=document.body.classList.contains('dark')?'light':'dark';store.settings.theme=next;applyThemeWithSweep(next==='dark',null,false,()=>save());toast(next==='dark'?'已切换为深色外观':'已切换为浅色外观')}},
    {title:'换一张必应每日壁纸',sub:'立即刷新桌面高清壁纸',tag:'快捷命令',tagCls:'t-act',icon:'image',kw:'wallpaper bing 壁纸 必应',fn:()=>nextBingWallpaper()},
    {title:'打开小组件库',sub:'浏览、预览并添加桌面液态玻璃小组件',tag:'快捷命令',tagCls:'t-act',icon:'layout-panel-left',kw:'widget 小组件 组件库',fn:()=>openSystem('widgets')},
    {title:'打开历史记录档案',sub:'按时间轴/网站聚合管理浏览与搜索档案',tag:'快捷命令',tagCls:'t-act',icon:'history',kw:'history 历史 档案',fn:()=>openSystem('history')},
    {title:'打开下载管理',sub:'查看已下载与进行中的文件',tag:'快捷命令',tagCls:'t-act',icon:'download',kw:'download 下载',fn:()=>openSystem('downloads')},
    {title:'打开 Panvo 商店',sub:'浏览并添加 700+ 精选网站到桌面',tag:'快捷命令',tagCls:'t-act',icon:'store',kw:'store 商店 网页 应用 panvo',fn:()=>openSystem('store')},
    {title:'编辑桌面布局',sub:'长按抖动模式，自由调整图标与小组件位置',tag:'快捷命令',tagCls:'t-act',icon:'layout-grid',kw:'edit layout 编辑 布局 桌面',fn:()=>{setJiggle(true);toast('已进入桌面编辑模式，点空白处退出')}},
    {title:'关闭所有窗口',sub:`一键关闭全部已打开的网页与系统窗口 (${api?.platform==='win32'?'Ctrl+Shift+W':'⇧⌘W'})`,tag:'快捷命令',tagCls:'t-act',icon:'x',kw:'close all 关闭 所有 全部 窗口',fn:()=>closeAllWindows()},
    {title:'打开系统设置',sub:'外观、搜索引擎与浏览器偏好设置',tag:'快捷命令',tagCls:'t-act',icon:'settings',kw:'settings 设置',fn:()=>openSystem('settings')},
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
          title:sh.q,sub:sh.tag?`${sh.tag} · 最近搜索`:'最近搜索',tag:'最近搜索',tagCls:'t-sh',icon:'history',
          fn:()=>{const u=resolveInputToUrl(sh.q);if(!u)return;recordSearchHistory(sh.q);openWeb(u,null,false,null,null,true)}
        });
      }
    });
  };
  const pushBookmarks=(maxLen)=>{
    (store.bookmarks||[]).forEach(b=>{
      if(b.private||out.length>=maxLen)return;
      if(!ql||b.title.toLowerCase().includes(ql)||b.url.toLowerCase().includes(ql)){
        out.push({title:b.title,sub:b.url,tag:'书签',url:b.url,fn:()=>openWeb(b.url,b.title)});
      }
    });
  };
  out.forEach(x=>{if(x.tag==='已打开')x.tagCls='t-open'});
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
      title:isUrl?`打开网址：${q.trim()}`:`使用 ${eng} 搜索「${q.trim()}」`,
      sub:targetUrl,tag:'回车直达',tagCls:'t-go',icon:'search',fn:()=>{recordSearchHistory(q.trim());openWeb(targetUrl,null,false,null,null,true)}
    });
  }
  cmdItems=out.slice(0,18);cmdIdx=0;
  const list=$('#cmd-list');
  const cntEl=$('#cmd-cnt');
  if(cntEl)cntEl.textContent=cmdItems.length?`${cmdItems.length} 项结果`:'';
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
  }).join('')||'<div style="color:var(--muted);font-size:13px;padding:24px 10px;text-align:center">暂无匹配内容，输入网址或关键词直接搜索…</div>';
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
$('#cmd-in').oninput=e=>buildCmdList(e.target.value);
$('#cmd-in').onkeydown=e=>{
  if(e.isComposing||e.keyCode===229)return;
  if(e.key==='Tab'){e.preventDefault();cmdTab=CMD_TABS[(CMD_TABS.indexOf(cmdTab)+1)%CMD_TABS.length];syncCmdTabs();buildCmdList($('#cmd-in').value)}
  else if(e.key==='ArrowDown'){e.preventDefault();if(cmdItems.length){cmdIdx=(cmdIdx+1)%cmdItems.length;syncCmdActive()}}
  else if(e.key==='ArrowUp'){e.preventDefault();if(cmdItems.length){cmdIdx=(cmdIdx-1+cmdItems.length)%cmdItems.length;syncCmdActive()}}
  else if(e.key==='Enter'){e.preventDefault();const it=cmdItems[cmdIdx];closeModal('#cmdmodal');it&&it.fn()}
};
$('#cmdmodal').addEventListener('click',e=>{if(e.target.id==='cmdmodal')closeModal('#cmdmodal')});

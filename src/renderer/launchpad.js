// Launchpad & bookmark manager
const LP_SMART_CATS=['效率与办公','AI 与开发','影音娱乐','搜索与资讯','购物与生活','云盘与工具','其他']; // i18n-ignore
const LP_SMART_CAT_KEY={
  '效率与办公':'productivity', // i18n-ignore
  'AI 与开发':'aiDev', // i18n-ignore
  '影音娱乐':'media', // i18n-ignore
  '搜索与资讯':'searchNews', // i18n-ignore
  '购物与生活':'shoppingLife', // i18n-ignore
  '云盘与工具':'cloudTools', // i18n-ignore
  '其他':'other', // i18n-ignore
};
function lpCatLabel(cat){
  const k=LP_SMART_CAT_KEY[cat];
  return k?t('launchpad.cats.'+k):cat;
}
function lpIsReservedCat(name){
  if(!name)return true;
  if(name==='全部'||name==='系统应用'||name==='隐私空间'||LP_SMART_CATS.includes(name))return true; // i18n-ignore
  const localized=[t('launchpad.cats.all'),t('launchpad.cats.systemApps'),t('launchpad.cats.privateSpace'),...LP_SMART_CATS.map(lpCatLabel)];
  return localized.includes(name);
}
const LP_CAT_RULES=[
  {cat:'AI 与开发',re:/github|gitlab|gitee|stackoverflow|deepseek|chatgpt|openai|claude|gemini|perplexity|hugging|vercel|cloudflare|npmjs|docker|codepen|juejin|csdn|v2ex|leetcode|cursor|kimi|doubao|tongyi|qwen|poe|midjourney|开发者|编程|代码|ai\b|gpt/i}, // i18n-ignore
  {cat:'效率与办公',re:/wps|kdocs|金山文档|notion|feishu|lark|dingtalk|腾讯文档|docs\.qq|shimo|yuque|语雀|gitmind|xmind|processon|figma|canva|trello|linear|jira|asana|slack|mail|gmail|outlook|163\.com\/mail|qq\.com\/.*mail|office|excel|word|calendar|todo|思维导图|文档|办公|邮箱|翻译|youdao|fanyi|deepl/i}, // i18n-ignore
  {cat:'影音娱乐',re:/bilibili|哔哩哔哩|douyin|抖音|tiktok|youtube|youtu\.be|netflix|iqiyi|youku|v\.qq|mango|music|qq音乐|kugou|酷狗|163\.com\/#?\/?music|spotify|apple\.com\/music|twitch|huya|douyu|steam|epicgames|pokemon|宝可梦|moyu|摸鱼|game|游戏|电影|动漫|音乐|视频/i}, // i18n-ignore
  {cat:'搜索与资讯',re:/google\.|bing\.|baidu\.|yandex\.|duckduckgo|sogou|zhihu|知乎|weibo|微博|xiaohongshu|小红书|reddit|twitter|x\.com|news|36kr|sspai|少数派|ithome|hackernews|wikipedia|维基|百科|搜索|资讯/i}, // i18n-ignore
  {cat:'购物与生活',re:/taobao|淘宝|tmall|天猫|jd\.com|京东|pinduoduo|拼多多|amazon|ebay|meituan|美团|dianping|大众点评|ctrip|携程|12306|fliggy|airbnb|booking|smzdm|值得买|ele\.me|饿了么|购物|商城|旅游|外卖/i}, // i18n-ignore
  {cat:'云盘与工具',re:/jianguoyun|坚果云|drive\.google|pan\.baidu|alipan|aliyundrive|quark|115\.com|dropbox|onedrive|icloud|nas|fnos|飞牛|synology|群晖|openlist|alist|192\.168\.|10\.0\.|localhost|127\.0\.|speedtest|tinyjpg|iloveimg|pdf|tool|网盘|云盘|云端硬盘|工具/i}, // i18n-ignore
];
let lpCat='__all__',lpEditMode=false,lpSelected=new Set(),lpPrivacyUnlocked=false,lpPendingImport=null,lpDragMoved=false;
let lpHealthMap={},lpChecking=false,lpDiagMsg='',lpDiagDeadIds=[];

function lpCustomCats(){
  if(!store)return [];
  if(!Array.isArray(store.settings.customCategories))store.settings.customCategories=[];
  return store.settings.customCategories;
}
let _storeHostCatMap=null,_storeRootCatMap=null,_storeHostCatLen=-1;
function getStoreHostCat(url){
  if(!Array.isArray(storeData)||!url)return '';
  if(!_storeHostCatMap||!_storeRootCatMap||_storeHostCatLen!==storeData.length){
    _storeHostCatMap=new Map();_storeRootCatMap=new Map();_storeHostCatLen=storeData.length;
    storeData.forEach(s=>{
      if(!s?.url||!s.categoryName)return;
      const h=hostKeyOf(s.url);
      if(h&&!_storeHostCatMap.has(h))_storeHostCatMap.set(h,s.categoryName);
      const r=(typeof rootDomainOf==='function'?rootDomainOf(s.url):'');
      if(r&&!_storeRootCatMap.has(r))_storeRootCatMap.set(r,s.categoryName);
    });
  }
  const h=hostKeyOf(url);
  if(h&&_storeHostCatMap.has(h))return _storeHostCatMap.get(h);
  const r=(typeof rootDomainOf==='function'?rootDomainOf(url):'');
  if(r&&_storeRootCatMap.has(r))return _storeRootCatMap.get(r);
  return '';
}
function smartClassifyBookmark(b,meta){
  const storeCat=getStoreHostCat(b?.url);
  const cls=window.PanvoSiteClassifier;
  if(cls&&typeof cls.classifySite==='function'){
    return cls.classifySite({
      url:b?.url||'',
      title:b?.title||meta?.title||'',
      siteName:meta?.siteName||'',
      description:meta?.description||'',
      keywords:meta?.keywords||'',
      ogType:meta?.ogType||'',
      storeCat,
    });
  }
  const text=`${b?.title||''} ${b?.url||''} ${meta?.description||''} ${meta?.keywords||''}`;
  for(const r of LP_CAT_RULES){if(r.re.test(text))return r.cat}
  if(storeCat){
    if(/AI|开发|编程|设计|代码/i.test(storeCat))return 'AI 与开发'; // i18n-ignore
    if(/办公|效率|文档|学习|翻译/i.test(storeCat))return '效率与办公'; // i18n-ignore
    if(/影音|视频|音乐|娱乐|游戏|动漫/i.test(storeCat))return '影音娱乐'; // i18n-ignore
    if(/搜索|资讯|社区|新闻|阅读/i.test(storeCat))return '搜索与资讯'; // i18n-ignore
    if(/购物|生活|出行|电商/i.test(storeCat))return '购物与生活'; // i18n-ignore
    if(/云盘|网盘|工具|存储|NAS/i.test(storeCat))return '云盘与工具'; // i18n-ignore
  }
  return '其他'; // i18n-ignore
}
function getBookmarkCategory(b){
  if(b?.private)return '__private__';
  if(b?.category&&typeof b.category==='string'&&b.category.trim())return b.category.trim();
  const ck=(b?.title||'')+'|'+(b?.url||'');
  if(b&&b._lpCatKey===ck&&b._lpCat)return b._lpCat;
  const cat=smartClassifyBookmark(b);
  if(b){b._lpCatKey=ck;b._lpCat=cat;}
  return cat;
}
function ensureCustomCat(name){
  const n=String(name||'').trim();
  if(lpIsReservedCat(n))return n;
  const list=lpCustomCats();
  if(!list.includes(n))list.push(n);
  return n;
}
async function sha256Hex(str){
  const buf=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(String(str||'')));
  return [...new Uint8Array(buf)].map(x=>x.toString(16).padStart(2,'0')).join('');
}
let pinModalMode='unlock',pinModalCb=null;
function openPinModal(mode,onSuccess){
  pinModalMode=mode;pinModalCb=onSuccess||null;
  const oldIn=$('#pin-old'),p1=$('#pin-in'),p2=$('#pin-in2'),err=$('#pin-err'),fg=$('#pin-forgot'),rec=$('#pin-recover');
  oldIn.value='';p1.value='';p2.value='';err.textContent='';
  if(rec)rec.style.display='none';
  if(fg)fg.style.display=(mode==='unlock')?'inline-block':'none';
  if(mode==='setup'){
    $('#pin-title').textContent=t('launchpad.pin.setupTitle');
    $('#pin-desc').textContent=t('launchpad.pin.setupDesc');
    oldIn.style.display='none';p1.placeholder=t('launchpad.pin.newPlaceholder');p2.style.display='block';
  }else if(mode==='reset'){
    $('#pin-title').textContent=t('launchpad.pin.resetTitle');
    $('#pin-desc').textContent=t('launchpad.pin.resetDesc');
    oldIn.style.display='none';p1.placeholder=t('launchpad.pin.newPlaceholder');p2.style.display='block';
  }else if(mode==='change'){
    $('#pin-title').textContent=t('launchpad.pin.changeTitle');
    $('#pin-desc').textContent=t('launchpad.pin.changeDesc');
    oldIn.style.display='block';p1.placeholder=t('launchpad.pin.newPlaceholder');p2.style.display='block';
  }else{
    $('#pin-title').textContent=t('launchpad.pin.unlockTitle');
    $('#pin-desc').textContent=t('launchpad.pin.unlockDesc');
    oldIn.style.display='none';p1.placeholder=t('launchpad.pin.enterPlaceholder');p2.style.display='none';
  }
  openModal('#pinmodal');
  setTimeout(()=>(mode==='change'?oldIn:p1).focus(),60);
}
async function submitPinModal(){
  const oldVal=$('#pin-old').value,v1=$('#pin-in').value,v2=$('#pin-in2').value,err=$('#pin-err');
  if(pinModalMode==='setup'||pinModalMode==='reset'){
    if(v1.length<4){err.textContent=t('launchpad.pin.errMinLen');return}
    if(v1!==v2){err.textContent=t('launchpad.pin.errMismatch');return}
    store.settings.privacyPinHash=await sha256Hex(v1);
    await save();lpPrivacyUnlocked=true;closeModal('#pinmodal');
    toast(t(pinModalMode==='reset'?'launchpad.pin.resetDone':'launchpad.pin.setupDone'));
    pinModalCb&&pinModalCb();
  }else if(pinModalMode==='change'){
    const oldH=await sha256Hex(oldVal);
    if(oldH!==store.settings.privacyPinHash){err.textContent=t('launchpad.pin.errOldWrong');return}
    if(v1.length<4){err.textContent=t('launchpad.pin.errNewMinLen');return}
    if(v1!==v2){err.textContent=t('launchpad.pin.errNewMismatch');return}
    store.settings.privacyPinHash=await sha256Hex(v1);
    await save();closeModal('#pinmodal');
    toast(t('launchpad.pin.updated'));
    pinModalCb&&pinModalCb();
  }else{
    const h=await sha256Hex(v1);
    if(h!==store.settings.privacyPinHash){err.textContent=t('launchpad.pin.errWrong');$('#pin-in').select();return}
    lpPrivacyUnlocked=true;closeModal('#pinmodal');
    pinModalCb&&pinModalCb();
  }
}
function ensurePrivacyPin(onReady){
  if(store?.settings?.privacyPinHash){onReady();return}
  openPinModal('setup',onReady);
}
let catModalCb=null;
window._openCatModalImpl = function openCatModalImpl(title,initialVal,cb){
  $('#catm-title').textContent=title||t('launchpad.catModal.newTitle');
  $('#catm-in').value=initialVal||'';
  catModalCb=cb;
  openModal('#catmodal');
  setTimeout(()=>{$('#catm-in').focus();$('#catm-in').select()},60);
}
function setLpEditMode(on){
  lpEditMode=!!on;
  if(!lpEditMode)lpSelected.clear();
  $('#launchpad')?.classList.toggle('lp-editing',lpEditMode);
  $('#lp-edit-btn')?.classList.toggle('on',lpEditMode);
  updateLpEditBar();
  renderLaunchpad($('#lp-search')?.value.trim()||'',true);
}
function updateLpEditBar(){
  const bar=$('#lp-editbar');if(!bar)return;
  bar.classList.toggle('show',lpEditMode);
  const cnt=lpSelected.size;
  $('#lp-sel-info').textContent=t('launchpad.edit.selectedCount',{count:cnt});
  $('#lp-batch-move').disabled=cnt===0;
  $('#lp-batch-del').disabled=cnt===0;
}
function moveBookmarksToCategory(ids,targetCat){
  const idSet=new Set(ids.map(String));
  const list=store.bookmarks.filter(b=>idSet.has(String(b.id)));
  if(!list.length)return;
  if(targetCat==='__private__'){
    ensurePrivacyPin(()=>{
      const movedNorms=new Set(list.map(b=>normalizeBookmarkUrl(b.url)).filter(Boolean));
      const keepIds=new Set(list.map(b=>String(b.id)));
      const dropIds=new Set();
      store.bookmarks.forEach(b=>{
        if(keepIds.has(String(b.id))){
          b.private=true;b.onDesktop=false;
          store.dockPins=(store.dockPins||[]).filter(x=>String(x)!==String(b.id));
          delete store.gridLayout?.['b:'+b.id];
        }else if(movedNorms.size&&movedNorms.has(normalizeBookmarkUrl(b.url))){
          dropIds.add(String(b.id));
          store.dockPins=(store.dockPins||[]).filter(x=>String(x)!==String(b.id));
          delete store.gridLayout?.['b:'+b.id];
        }
      });
      if(dropIds.size)store.bookmarks=store.bookmarks.filter(b=>!dropIds.has(String(b.id)));
      const movedHosts=new Set(list.map(b=>{try{return new URL(b.url).hostname.toLowerCase().replace(/^www\./,'')}catch{return ''}}).filter(Boolean));
      const beforeHistLen=(store.history||[]).length;
      store.history=(store.history||[]).filter(h=>{
        if(movedNorms.has(normalizeBookmarkUrl(h?.url)))return false;
        try{
          const hh=new URL(h?.url||'').hostname.toLowerCase().replace(/^www\./,'');
          if(hh&&movedHosts.has(hh))return false;
        }catch{}
        return true;
      });
      if(store.history.length!==beforeHistLen)api.setStore({history:store.history});
      if(Array.isArray(closedTabStack)){
        for(let i=closedTabStack.length-1;i>=0;i--){
          const cu=closedTabStack[i]?.url||'';
          let hit=movedNorms.has(normalizeBookmarkUrl(cu));
          if(!hit){try{hit=movedHosts.has(new URL(cu).hostname.toLowerCase().replace(/^www\./,''))}catch{}}
          if(hit)closedTabStack.splice(i,1);
        }
      }
      if(typeof reflowDesktopIcons==='function')reflowDesktopIcons();
      save();renderDesktop();renderDock();lpSelected.clear();updateLpEditBar();
      if(windows.has('sys:history'))fillSystem('history');
      renderLaunchpad($('#lp-search')?.value.trim()||'',true);
      toast(t('launchpad.edit.movedPrivate',{count:list.length}));
    });
    return;
  }
  const dest=targetCat==='__smart__'?'':ensureCustomCat(targetCat);
  list.forEach(b=>{b.private=false;b.category=dest});
  save();lpSelected.clear();updateLpEditBar();
  renderLaunchpad($('#lp-search')?.value.trim()||'',true);
  toast(dest?t('launchpad.edit.movedCat',{name:lpCatLabel(dest)}):t('launchpad.edit.movedSmart'));
}
function trashBookmarks(ids){
  const set=new Set(ids);
  const removed=store.bookmarks.filter(b=>set.has(b.id));
  if(!removed.length)return;
  removed.forEach(b=>{
    store.trash.unshift({...b,trashedAt:Date.now(),trashSource:'launchpad'});
    store.dockPins=(store.dockPins||[]).filter(x=>x!==b.id);
    if(store.gridLayout)delete store.gridLayout['b:'+b.id];
  });
  store.bookmarks=store.bookmarks.filter(b=>!set.has(b.id));
  ids.forEach(id=>lpSelected.delete(id));
  if(typeof reflowDesktopIcons==='function')reflowDesktopIcons();
  save();renderDesktop();renderDock();updateLpEditBar();
  if(windows.has('sys:trash'))fillSystem('trash');
  renderLaunchpad($('#lp-search')?.value.trim()||'',true);
  toast(removed.length===1?t('launchpad.edit.trashedOne',{title:removed[0].title}):t('launchpad.edit.trashedMany',{count:removed.length}));
}
function buildMoveCategoryMenuItems(ids,curCat){
  const customs=lpCustomCats();
  const items=[
    ...LP_SMART_CATS.map(c=>[`${curCat===c?'✓ ':''}${lpCatLabel(c)}`,()=>moveBookmarksToCategory(ids,c),'layers']),
    ...(customs.length?['-',...customs.map(c=>[`${curCat===c?'✓ ':''}${c}`,()=>moveBookmarksToCategory(ids,c),'layers'])]:[]),
    '-',
    [t('launchpad.catModal.newMenu'),()=>openCatModal(t('launchpad.catModal.newTitle'),'',name=>{
      const n=name.trim();if(!n)return;
      ensureCustomCat(n);moveBookmarksToCategory(ids,n);
    }),'folder-plus'],
    [t('launchpad.edit.restoreSmart'),()=>moveBookmarksToCategory(ids,'__smart__'),'rotate-ccw'],
    [t('launchpad.edit.moveToPrivate'),()=>moveBookmarksToCategory(ids,'__private__'),'lock'],
  ];
  return items;
}
function applyImportedBookmarks(parsed,keepFolders){
  if(!parsed||!Array.isArray(parsed.items))return;
  const existUrls=new Set(store.bookmarks.map(b=>normalizeBookmarkUrl(b.url)).filter(Boolean));
  let added=0,skipped=0;
  if(keepFolders&&Array.isArray(parsed.folders)){
    parsed.folders.forEach(f=>ensureCustomCat(f));
  }
  parsed.items.forEach((it,idx)=>{
    const u=String(it.url||'').trim();
    if(!u)return;
    const key=normalizeBookmarkUrl(u);
    if(!key||existUrls.has(key)){skipped++;return}
    existUrls.add(key);
    const b={
      id:'b'+Date.now()+'_'+idx+'_'+Math.random().toString(36).slice(2,5),
      title:String(it.title||u).trim().slice(0,60),
      url:u,
      onDesktop:false,
      category:keepFolders&&it.folder?it.folder:'',
    };
    store.bookmarks.push(b);
    added++;
  });
  save();
  renderLaunchpad($('#lp-search')?.value.trim()||'',true);
  const modeLabel=t(keepFolders?'launchpad.import.modeKeep':'launchpad.import.modeSmart');
  toast(skipped?t('launchpad.import.doneWithSkipped',{added,mode:modeLabel,skipped}):t('launchpad.import.done',{added,mode:modeLabel}));
}
function updateLpDiagBar(){
  const bar=$('#lp-diagbar');if(!bar)return;
  bar.classList.toggle('show',!!lpDiagMsg);
  if(lpDiagMsg)$('#lp-diag-text').textContent=lpDiagMsg;
  const selBtn=$('#lp-diag-sel');
  if(selBtn)selBtn.style.display=lpDiagDeadIds.length?'inline-block':'none';
}
async function runLaunchpadHealthCheck(){
  if(lpChecking){toast(t('launchpad.health.busy'));return}
  const targets=store.bookmarks.filter(b=>(!b.private||lpPrivacyUnlocked)&&/^https?:\/\/[^/\s]+/i.test(String(b.url||'').trim()));
  if(!targets.length){toast(t('launchpad.health.noTargets'));return}
  lpChecking=true;lpDiagMsg='';lpDiagDeadIds=[];updateLpDiagBar();
  const btn=$('#lp-check');
  if(btn)btn.innerHTML=`${svg('rotate-cw',14)}<span>${esc(t('launchpad.health.checkingProgress',{done:0,total:targets.length}))}</span>`;
  try{
    const urls=[...new Set(targets.map(b=>b.url))];
    const res=await api.storeCheckHealth(urls);
    if(!res?.ok){toast(res?.error||t('launchpad.health.failedConnect'));return}
    const map=res.health||{};
    Object.assign(lpHealthMap,map);
    const dead=targets.filter(b=>lpHealthMap[b.url]?.status==='dead');
    lpDiagDeadIds=dead.map(b=>b.id);
    lpDiagMsg=dead.length?t('launchpad.health.doneDead',{total:targets.length,dead:dead.length}):t('launchpad.health.doneAllOk',{total:targets.length});
    updateLpDiagBar();
    renderLaunchpad($('#lp-search')?.value.trim()||'',true);
    toast(lpDiagMsg);
  }catch(err){
    toast(t('launchpad.health.failed',{error:err?.message||t('launchpad.health.networkErr')}));
  }finally{
    lpChecking=false;
    if(btn)btn.innerHTML=`${svg('shield',14)}<span>${esc(t('launchpad.health.btnCheck'))}</span>`;
  }
}
function scanLaunchpadDuplicates(){
  const scope=store.bookmarks.filter(b=>!b.private||lpPrivacyUnlocked);
  const seen=new Map();
  const dupIds=[];
  scope.forEach(b=>{
    const raw=String(b.url||'').trim();
    if(!raw||/^https?:\/\/?$/i.test(raw)){dupIds.push(b.id);return}
    const norm=normalizeBookmarkUrl(raw);
    if(seen.has(norm))dupIds.push(b.id);
    else seen.set(norm,b);
  });
  if(!dupIds.length){
    lpDiagDeadIds=[];
    lpDiagMsg=t('launchpad.health.noDups');
    updateLpDiagBar();
    toast(lpDiagMsg);
    return;
  }
  const hasPubDup=scope.some(b=>dupIds.includes(b.id)&&!b.private);
  lpCat=hasPubDup?'__all__':(lpPrivacyUnlocked?'__private__':'__all__');
  const sInp=$('#lp-search');
  if(sInp&&sInp.value){sInp.value='';sInp.closest('.lg-search')?.classList.remove('hasval');}
  lpSelected=new Set(dupIds);
  lpDiagDeadIds=[];
  lpDiagMsg=t('launchpad.health.dupsDiag',{count:dupIds.length});
  setLpEditMode(true);
  updateLpDiagBar();
  toast(t('launchpad.health.dupsToast',{count:dupIds.length}));
}
async function handleImportHtmlBookmarks(){
  const res=await api.importHtmlBookmarks();
  if(!res||res.canceled)return;
  if(!res.ok){toast(t('launchpad.import.failed',{error:res.error||t('launchpad.import.errRead')}));return}
  if(!res.items?.length){toast(t('launchpad.import.noValid'));return}
  if(res.folders&&res.folders.length>0){
    lpPendingImport=res;
    $('#imp-desc').textContent=t('launchpad.import.confirmDesc',{file:res.fileName,count:res.items.length,folders:res.folders.length});
    $('#imp-folders').innerHTML=res.folders.slice(0,24).map(f=>`<span style="padding:3px 10px;border-radius:999px;background:var(--fill);font-size:12px;color:var(--ink)">${esc(f)}</span>`).join('')+(res.folders.length>24?`<span style="font-size:12px;color:var(--muted);padding:3px 4px">${esc(t('launchpad.import.moreFolders',{count:res.folders.length}))}</span>`:'');
    openModal('#importmodal');
  }else{
    applyImportedBookmarks(res,false);
  }
}
async function handleExportHtmlBookmarks(){
  const groupMap=new Map();
  const visible=store.bookmarks.filter(b=>!b.private||lpPrivacyUnlocked);
  visible.forEach(b=>{
    const cat=b.private?t('launchpad.cats.privateSpace'):lpCatLabel(getBookmarkCategory(b));
    if(!groupMap.has(cat))groupMap.set(cat,[]);
    groupMap.get(cat).push({title:b.title,url:b.url});
  });
  const groups=[...groupMap.entries()].map(([name,items])=>({name,items}));
  if(!groups.length){toast(t('launchpad.export.empty'));return}
  const res=await api.exportHtmlBookmarks({groups});
  if(res?.ok)toast(t('launchpad.export.done',{count:res.count}));
  else if(res&&!res.canceled)toast(t('launchpad.export.failed',{error:res.error||t('launchpad.export.unknownErr')}));
}
function renderLaunchpadCats(){
  const box=$('#lp-cats');if(!box)return;
  const pubBms=store.bookmarks.filter(b=>!b.private);
  const privCnt=store.bookmarks.filter(b=>b.private).length;
  const counts=new Map();
  pubBms.forEach(b=>{const c=getBookmarkCategory(b);counts.set(c,(counts.get(c)||0)+1)});
  const customs=lpCustomCats();
  const pills=[];
  pills.push({id:'__all__',label:t('launchpad.cats.all'),cnt:6+pubBms.length,droppable:false});
  pills.push({id:'__sys__',label:t('launchpad.cats.systemApps'),cnt:6,droppable:false});
  LP_SMART_CATS.forEach(c=>pills.push({id:c,label:lpCatLabel(c),cnt:counts.get(c)||0,droppable:true}));
  if(customs.length){
    pills.push({sep:true});
    customs.forEach(c=>pills.push({id:c,label:c,cnt:counts.get(c)||0,droppable:true,custom:true}));
  }
  pills.push({sep:true});
  pills.push({id:'__private__',label:t('launchpad.cats.privateSpace'),cnt:lpPrivacyUnlocked?privCnt:null,droppable:true,priv:true});

  const curLang=typeof getLang==='function'?getLang():'';
  const catsSig=[curLang,pubBms.length,privCnt,lpPrivacyUnlocked?1:0,customs.join(','),LP_SMART_CATS.map(c=>counts.get(c)||0).join(','),customs.map(c=>counts.get(c)||0).join(',')].join('#');
  if(box.dataset.catsSig===catsSig&&box.children.length){
    box.querySelectorAll('.lp-pill').forEach(btn=>btn.classList.toggle('on',btn.dataset.cat===lpCat));
    return;
  }
  box.dataset.catsSig=catsSig;
  box.innerHTML=pills.map(p=>{
    if(p.sep)return '<div class="lp-cat-sep"></div>';
    const on=lpCat===p.id?' on':'';
    const privCls=p.priv?' priv':'';
    const ic=p.priv?svg(lpPrivacyUnlocked?'unlock':'lock',13):'';
    const cntHTML=(p.cnt!==null&&p.cnt>0)?`<span class="lp-cnt">${p.cnt}</span>`:'';
    return `<button type="button" class="lp-pill${on}${privCls}" data-cat="${esc(p.id)}" data-drop="${p.droppable?'1':'0'}" data-custom="${p.custom?'1':'0'}">${ic}<span>${esc(p.label)}</span>${cntHTML}</button>`;
  }).join('');

  box.querySelectorAll('.lp-pill').forEach(btn=>{
    const cid=btn.dataset.cat;
    btn.onclick=e=>{
      e.stopPropagation();
      if(cid==='__private__'){
        if(!store.settings.privacyPinHash){
          openPinModal('setup',()=>{lpCat='__private__';renderLaunchpad($('#lp-search')?.value.trim()||'',true)});
        }else if(!lpPrivacyUnlocked){
          openPinModal('unlock',()=>{lpCat='__private__';renderLaunchpad($('#lp-search')?.value.trim()||'',true)});
        }else{
          lpCat='__private__';renderLaunchpad($('#lp-search')?.value.trim()||'',true);
        }
        return;
      }
      lpCat=cid;
      renderLaunchpad($('#lp-search')?.value.trim()||'',true);
    };
    if(btn.dataset.custom==='1'){
      btn.oncontextmenu=e=>{
        e.preventDefault();e.stopPropagation();
        ctxMenu(e,[
          [t('launchpad.catModal.renameMenu'),()=>openCatModal(t('launchpad.catModal.renameTitle'),cid,newName=>{
            const nn=newName.trim();if(!nn||nn===cid)return;
            if(lpIsReservedCat(nn)){toast(t('launchpad.catModal.reservedName'));return}
            const list=lpCustomCats();
            const idx=list.indexOf(cid);if(idx>=0)list[idx]=nn;
            store.bookmarks.forEach(b=>{if(b.category===cid)b.category=nn});
            if(lpCat===cid)lpCat=nn;
            save();renderLaunchpad($('#lp-search')?.value.trim()||'',true);
            toast(t('launchpad.catModal.renamed',{name:nn}));
          }),'pencil'],
          [t('launchpad.catModal.deleteMenu'),()=>confirmDlg(t('launchpad.catModal.deleteTitle'),t('launchpad.catModal.deleteMsg',{name:cid}),()=>{
            store.settings.customCategories=lpCustomCats().filter(x=>x!==cid);
            store.bookmarks.forEach(b=>{if(b.category===cid)b.category=''});
            if(lpCat===cid)lpCat='__all__';
            save();renderLaunchpad($('#lp-search')?.value.trim()||'',true);
            toast(t('launchpad.catModal.deleted',{name:cid}));
          }),'trash-2']
        ]);
      };
    }
  });
}
let lpSuppressOverlayClickUntil=0;
function attachLaunchpadItemDrag(el,b){
  el.addEventListener('pointerdown',e=>{
    if(e.button!==0||e.target.closest('.lp-del,.lp-chk'))return;
    const sx=e.clientX,sy=e.clientY;
    let canDrag=lpEditMode,active=false,enteredByPress=false,ghost=null,overItem=null,dropAfter=false,overCat=null;
    const pressT=lpEditMode?null:setTimeout(()=>{
      canDrag=true;enteredByPress=true;lpDragMoved=true;
      lpSuppressOverlayClickUntil=Date.now()+600;
      setLpEditMode(true);
      toast(t('launchpad.edit.enterHint'));
    },420);
    const clearIndicators=()=>{
      $('#lp-grid')?.querySelectorAll('.lpitem').forEach(x=>x.classList.remove('drop-l','drop-r'));
      $('#lp-cats')?.querySelectorAll('.lp-pill').forEach(x=>x.classList.remove('drop-target'));
    };
    const startDrag=ev=>{
      active=true;lpDragMoved=true;
      const dragIds=(lpEditMode&&lpSelected.has(b.id)&&lpSelected.size>1)?[...lpSelected]:[b.id];
      el.classList.add('dragging');
      ghost=document.createElement('div');ghost.className='lp-drag-ghost';
      const tileClone=el.querySelector('.tile')?.cloneNode(true);
      if(tileClone)ghost.appendChild(tileClone);
      if(dragIds.length>1){
        const badge=document.createElement('span');badge.className='dg-cnt';badge.textContent='+'+dragIds.length;
        ghost.appendChild(badge);
      }
      ghost.style.left=ev.clientX+'px';ghost.style.top=ev.clientY+'px';
      document.body.appendChild(ghost);
      ghost._dragIds=dragIds;
    };
    const move=ev=>{
      if(!canDrag){
        if(Math.hypot(ev.clientX-sx,ev.clientY-sy)>8){clearTimeout(pressT);cleanup()}
        return;
      }
      if(!active&&Math.hypot(ev.clientX-sx,ev.clientY-sy)>6)startDrag(ev);
      if(!active||!ghost)return;
      ghost.style.left=ev.clientX+'px';ghost.style.top=ev.clientY+'px';
      clearIndicators();
      overItem=null;overCat=null;
      const under=document.elementFromPoint(ev.clientX,ev.clientY);
      const pill=under?.closest?.('.lp-pill[data-drop="1"]');
      if(pill){
        overCat=pill.dataset.cat;
        pill.classList.add('drop-target');
        return;
      }
      const target=under?.closest?.('.lpitem.is-bm[data-bid]');
      if(target&&target.dataset.bid!==b.id){
        const r=target.getBoundingClientRect();
        overItem=target.dataset.bid;
        dropAfter=ev.clientX>r.left+r.width/2;
        target.classList.add(dropAfter?'drop-r':'drop-l');
      }
    };
    const cleanup=()=>{
      clearTimeout(pressT);
      removeEventListener('pointermove',move);
      removeEventListener('pointerup',up);
      removeEventListener('pointercancel',up);
    };
    const up=()=>{
      cleanup();clearIndicators();
      el.classList.remove('dragging');
      const dragIds=ghost?._dragIds||[b.id];
      if(ghost){ghost.remove();ghost=null}
      if(active||enteredByPress){
        lpSuppressOverlayClickUntil=Date.now()+360;
        if(active){
          if(overCat){
            moveBookmarksToCategory(dragIds,overCat);
          }else if(overItem){
            const dragSet=new Set(dragIds);
            if(!dragSet.has(overItem)){
              const moving=store.bookmarks.filter(x=>dragSet.has(x.id));
              const rest=store.bookmarks.filter(x=>!dragSet.has(x.id));
              let ti=rest.findIndex(x=>x.id===overItem);
              if(ti>=0){
                if(dropAfter)ti++;
                rest.splice(ti,0,...moving);
                store.bookmarks=rest;
                save();renderLaunchpad($('#lp-search')?.value.trim()||'',true);
              }
            }
          }
        }
        setTimeout(()=>{lpDragMoved=false;},80);
      }
    };
    addEventListener('pointermove',move);
    addEventListener('pointerup',up);
    addEventListener('pointercancel',up);
  });
}
let lpSettleTimer=null;
window._showOverlayImpl = function showOverlayImpl(id){
  clearTimeout(lpSettleTimer);
  if(id==='launchpad'){
    if($('#lp-search')){$('#lp-search').value='';$('#lp-search').closest('.lg-search')?.classList.remove('hasval')}
    renderLaunchpad('',false);
  }else{
    if(lpEditMode)setLpEditMode(false);
    if(lpPrivacyUnlocked){lpPrivacyUnlocked=false;if(lpCat==='__private__')lpCat='__all__'}
  }
  let openingEl=null;
  document.querySelectorAll('.overlay').forEach(o=>{
    clearTimeout(o._ct);
    if(o._raf){cancelAnimationFrame(o._raf);o._raf=0}
    if(o.id===id){
      o.classList.remove('closing','show');o.classList.add('open');
      openingEl=o;
    } else if(o.classList.contains('open')){
      if(o.id==='launchpad'){
        document.body.classList.remove('lp-settled');
        o._raf=requestAnimationFrame(()=>{
          o._raf=0;
          document.body.classList.remove('lp-open');
          o.classList.remove('show');o.classList.add('closing');
          o._ct=setTimeout(()=>{
            o.classList.remove('closing','open');
            layoutViews();
          },200);
        });
      }else{
        o.classList.remove('show');o.classList.add('closing');
        o._ct=setTimeout(()=>{o.classList.remove('closing','open');layoutViews()},200);
      }
    }
  });
  layoutViews();
  if(openingEl){
    void openingEl.offsetWidth;
    openingEl._raf=requestAnimationFrame(()=>{
      openingEl._raf=0;
      if(!openingEl.classList.contains('open'))return;
      if(openingEl.id==='launchpad')document.body.classList.add('lp-open');
      openingEl.classList.add('show');
      if(openingEl.id!=='launchpad')openingEl.querySelector('input')?.focus({preventScroll:true});
      else $('#lp-search')?.blur();
      if(openingEl.id==='launchpad'){
        lpSettleTimer=setTimeout(()=>{
          if(openingEl.classList.contains('show'))document.body.classList.add('lp-settled');
        },210);
      }
    });
  }
}
let lpIconObs=null;
function applyLaunchpadFilter(g,kw){
  let visCount=0;
  const showSys=(lpCat==='__all__'||lpCat==='__sys__');
  [...g.children].forEach(el=>{
    if(el.classList.contains('lp-empty'))return;
    let match=false;
    if(el.dataset.lpSys==='1'){
      match=showSys&&(!kw||(el.dataset.lpSearch||'').includes(kw));
    }else if(el.classList.contains('is-bm')){
      const cat=el.dataset.lpCat||'';
      if(lpCat==='__sys__')match=false;
      else if(lpCat==='__private__')match=cat==='__private__'&&lpPrivacyUnlocked;
      else if(lpCat==='__all__')match=cat!=='__private__';
      else match=cat===lpCat;
      if(match&&kw)match=(el.dataset.lpSearch||'').includes(kw);
      if(el.dataset.bid)el.classList.toggle('sel',lpSelected.has(el.dataset.bid));
    }
    el.classList.toggle('lp-hide',!match);
    if(match)visCount++;
  });
  const emp=g.querySelector('.lp-empty');
  if(emp){
    emp.classList.toggle('lp-hide',visCount>0);
    if(visCount===0){
      emp.innerHTML=`${svg(lpCat==='__private__'?'lock':'search',28)}<span>${esc(t(lpCat==='__private__'?'launchpad.empty.private':'launchpad.empty.category'))}</span>`;
    }
  }
  g.scrollTop=0;
  if(lpIconObs&&visCount>0){
    let fastFill=0;
    for(const el of g.children){
      if(el.classList.contains('lp-hide')||!el.classList.contains('is-bm'))continue;
      const tile=el.querySelector('.tile[data-icon-url]:not([data-icon-done])');
      if(tile&&iconResolved.has(tile.dataset.iconUrl)){
        tile.dataset.iconDone='1';
        applyIconToTile(tile,iconResolved.get(tile.dataset.iconUrl),true);
      }
      if(++fastFill>=36)break;
    }
  }
}
function renderLaunchpad(q,noAnim=false){
  renderLaunchpadCats();
  const privBar=$('#lp-privbar');
  if(privBar)privBar.classList.toggle('show',lpCat==='__private__'&&lpPrivacyUnlocked);
  updateLpEditBar();
  const chk=$('#lp-check'),imp=$('#lp-import'),exp=$('#lp-export'),eb=$('#lp-edit-btn');
  if(chk&&!lpChecking)chk.innerHTML=`${svg('shield',14)}<span>${esc(t('launchpad.health.btnCheck'))}</span>`;
  if(imp)imp.innerHTML=`${svg('download',14)}<span>${esc(t('launchpad.toolbar.import'))}</span>`;
  if(exp)exp.innerHTML=`${svg('upload',14)}<span>${esc(t('launchpad.toolbar.export'))}</span>`;
  if(eb)eb.innerHTML=`${svg('sliders-horizontal',14)}<span>${esc(t('launchpad.toolbar.edit'))}</span>`;
  const g=$('#lp-grid');
  const kw=(q||'').trim().toLowerCase();
  const curLang=typeof getLang==='function'?getLang():'';
  const baseSig=[curLang,lpPrivacyUnlocked?1:0,Object.values(lpHealthMap).map(x=>x.status).join(''),
    (store.bookmarks||[]).map(b=>b.id+':'+(b.private?1:0)+':'+(b.category||'')+':'+(b.title||'')+':'+(b.url||'')+':'+(b.icon||'')).join('|')].join('##');
  const viewSig=lpCat+'##'+kw+'##'+[...lpSelected].sort().join(',');
  if(g.dataset.baseSig===baseSig&&g.querySelector('.lpitem,.lp-empty')){
    if(g.dataset.viewSig===viewSig)return;
    g.dataset.viewSig=viewSig;
    applyLaunchpadFilter(g,kw);
    return;
  }
  g.dataset.baseSig=baseSig;
  g.dataset.viewSig=viewSig;
  g.innerHTML='';
  if(lpIconObs){lpIconObs.disconnect();lpIconObs=null}
  const frag=document.createDocumentFragment();
  const sys=[['store',t('system.titles.store'),'store',()=>{showOverlay(null);openSystem('store')}],
             ['widgets',t('system.titles.widgets'),'layout-panel-left',()=>{showOverlay(null);openSystem('widgets')}],
             ['settings',t('system.titles.settings'),'settings',()=>{showOverlay(null);openSystem('settings')}],
             ['history',t('system.titles.history'),'history',()=>{showOverlay(null);openSystem('history')}],
             ['downloads',t('system.titles.downloads'),'download',()=>{showOverlay(null);openSystem('downloads')}],
             ['trash',t('system.titles.trash'),'trash-2',()=>{showOverlay(null);openSystem('trash')}]];
  sys.forEach(([sid,title,icon,fn])=>{
    const el=document.createElement('div');
    el.className='lpitem';
    el.title=title;
    el.dataset.lpSys='1';
    el.dataset.lpSysid=sid;
    el.dataset.lpSearch=title.toLowerCase();
    el.innerHTML=`${tileHTML(title,null,icon)}<span>${esc(title)}</span>`;
    el.onclick=()=>{if(lpEditMode)return;fn()};
    el.oncontextmenu=e=>{
      e.preventDefault();e.stopPropagation();
      const onDesk=typeof isSysOnDesktop==='function'&&isSysOnDesktop(sid);
      const canDock=typeof SYS_LEFT!=='undefined'&&SYS_LEFT.some(x=>x.id===sid)&&!(typeof SYS_DOCK_LOCKED!=='undefined'&&SYS_DOCK_LOCKED.has(sid));
      const inDock=canDock&&typeof isSysInDock==='function'&&isSysInDock(sid);
      const items=[[t('desktop.menu.open'),()=>{fn()}],'-'];
      items.push([t(onDesk?'launchpad.ctx.removeFromDesktop':'launchpad.ctx.addToDesktop'),()=>{if(typeof setSysOnDesktop==='function')setSysOnDesktop(sid,!onDesk)},'monitor']);
      if(canDock)items.push([t(inDock?'launchpad.ctx.removeFromDock':'launchpad.ctx.addToDock'),()=>{if(typeof setSysInDock==='function')setSysInDock(sid,!inDock)},'pin']);
      ctxMenu(e,items);
    };
    frag.appendChild(el);
  });
  const bms=lpPrivacyUnlocked?store.bookmarks:store.bookmarks.filter(b=>!b.private);
  bms.forEach(b=>{
    const isSel=lpSelected.has(b.id);
    const hst=lpHealthMap[b.url];
    const isDead=hst?.status==='dead';
    const hBadge=hst?(isDead?`<span class="lp-hbadge dead" title="${esc(t('launchpad.health.badgeDeadTitle'))}">${esc(t('launchpad.health.badgeDead'))}</span>`:`<span class="lp-hbadge ok" title="${esc(t('launchpad.health.badgeOkTitle',{ms:hst.ms||0}))}"></span>`):'';
    const el=document.createElement('div');
    el.className='lpitem is-bm'+(isSel?' sel':'')+(isDead?' is-dead':'');
    el.title=b.title||'';
    el.dataset.bid=b.id;
    el.dataset.burl=b.url||'';
    el.dataset.lpCat=b.private?'__private__':getBookmarkCategory(b);
    el.dataset.lpSearch=((b.title||'')+' '+(b.url||'')).toLowerCase();
    el.innerHTML=`
      <button type="button" class="lp-del" title="${esc(t('launchpad.item.trashTitle'))}">${svg('minus',12)}</button>
      <button type="button" class="lp-chk" title="${esc(t('launchpad.item.selectTitle'))}">${svg('check',12)}</button>
      ${hBadge}
      ${tileHTML(b.title,b.url)}
      <span>${esc(b.title)}</span>`;
    el.querySelector('.lp-del').onclick=e=>{e.stopPropagation();trashBookmarks([b.id])};
    el.querySelector('.lp-chk').onclick=e=>{
      e.stopPropagation();
      if(lpSelected.has(b.id))lpSelected.delete(b.id);else lpSelected.add(b.id);
      el.classList.toggle('sel',lpSelected.has(b.id));
      updateLpEditBar();
    };
    el.onclick=e=>{
      if(lpDragMoved){lpDragMoved=false;return}
      if(lpEditMode){
        e.stopPropagation();
        if(lpSelected.has(b.id))lpSelected.delete(b.id);else lpSelected.add(b.id);
        el.classList.toggle('sel',lpSelected.has(b.id));
        updateLpEditBar();
        return;
      }
      showOverlay(null);openWeb(b.url,b.title,false,el);
    };
    el.oncontextmenu=e=>{
      e.preventDefault();e.stopPropagation();
      const inDock=(store.dockPins||[]).includes(b.id);
      const curCat=getBookmarkCategory(b);
      ctxMenu(e,[
        [t('launchpad.ctx.changeIcon'),()=>openIconPicker(b),'image'],
        [t('launchpad.ctx.edit'),()=>editBookmark(b),'pencil'],
        [t('launchpad.ctx.changeCat'),buildMoveCategoryMenuItems([b.id],curCat),'layers'],
        ...(!b.private?[[t('launchpad.ctx.multiAccount'),buildProfileMenuItems(b.url,b.title),'users']]:[]),
        '-',
        [t(b.onDesktop?'launchpad.ctx.removeFromDesktop':'launchpad.ctx.addToDesktop'),()=>{
          if(b.private&&!b.onDesktop){toast(t('launchpad.ctx.privateDesktopBlocked'));return}
          b.onDesktop=!b.onDesktop;
          if(!b.onDesktop&&store.gridLayout)delete store.gridLayout['b:'+b.id];
          if(typeof reflowDesktopIcons==='function')reflowDesktopIcons();
          save();renderDesktop();toast(t(b.onDesktop?'launchpad.ctx.addedDesktop':'launchpad.ctx.removedDesktop',{title:b.title}));
        },'monitor'],
        [t(inDock?'launchpad.ctx.removeFromDock':'launchpad.ctx.addToDock'),()=>{
          if(b.private&&!inDock){toast(t('launchpad.ctx.privateDockBlocked'));return}
          if(inDock)store.dockPins=store.dockPins.filter(x=>x!==b.id);
          else store.dockPins.push(b.id);
          save();renderDock();toast(t(inDock?'launchpad.ctx.removedDock':'launchpad.ctx.addedDock',{title:b.title}));
        },'pin'],
        [t(b.private?'launchpad.ctx.removePrivate':'launchpad.ctx.addPrivate'),()=>{
          if(b.private){
            b.private=false;save();renderLaunchpad($('#lp-search')?.value.trim()||'',true);
            toast(t('launchpad.ctx.removedPrivate',{title:b.title}));
          }else{
            moveBookmarksToCategory([b.id],'__private__');
          }
        },b.private?'unlock':'lock'],
        '-',
        [t('launchpad.ctx.moveToTrash'),()=>trashBookmarks([b.id]),'trash-2']
      ]);
    };
    attachLaunchpadItemDrag(el,b);
    frag.appendChild(el);
  });
  const emp=document.createElement('div');emp.className='lp-empty lp-hide';frag.appendChild(emp);
  g.appendChild(frag);
  const bmEls=g.querySelectorAll('.lpitem.is-bm');
  if(bmEls.length<=40){
    hydrateIcons(g);
  }else{
    lpIconObs=new IntersectionObserver(entries=>{
      entries.forEach(en=>{
        if(!en.isIntersecting)return;
        lpIconObs?.unobserve(en.target);
        hydrateIcons(en.target);
      });
    },{root:g,rootMargin:'280px 0px'});
    bmEls.forEach(el=>lpIconObs.observe(el));
  }
  applyLaunchpadFilter(g,kw);
}
(()=>{
  const chk=$('#lp-check'),imp=$('#lp-import'),exp=$('#lp-export'),eb=$('#lp-edit-btn');
  if(chk){
    chk.innerHTML=`${svg('shield',14)}<span>${esc(t('launchpad.health.btnCheck'))}</span>`;
    chk.onclick=e=>{
      e.stopPropagation();
      const hasBadges=Object.keys(lpHealthMap).length>0||!!lpDiagMsg;
      ctxMenu(e,[
        [t('launchpad.health.menuCheck'),()=>runLaunchpadHealthCheck(),'globe',{enabled:!lpChecking}],
        [t('launchpad.health.menuScanDup'),()=>scanLaunchpadDuplicates(),'copy'],
        ...(hasBadges?['-',[t('launchpad.health.menuClear'),()=>{lpHealthMap={};lpDiagMsg='';lpDiagDeadIds=[];updateLpDiagBar();renderLaunchpad($('#lp-search')?.value.trim()||'',true);toast(t('launchpad.health.cleared'))},'rotate-ccw']]:[])
      ]);
    };
  }
  $('#lp-diag-sel').onclick=e=>{
    e.stopPropagation();
    if(!lpDiagDeadIds.length)return;
    lpCat='__all__';
    lpSelected=new Set(lpDiagDeadIds.filter(id=>store.bookmarks.some(b=>b.id===id)));
    setLpEditMode(true);
    toast(t('launchpad.health.selectedDead',{count:lpSelected.size}));
  };
  $('#lp-diag-clear').onclick=e=>{
    e.stopPropagation();
    lpHealthMap={};lpDiagMsg='';lpDiagDeadIds=[];updateLpDiagBar();
    renderLaunchpad($('#lp-search')?.value.trim()||'',true);
  };
  if(imp){imp.innerHTML=`${svg('download',14)}<span>${esc(t('launchpad.toolbar.import'))}</span>`;imp.onclick=e=>{e.stopPropagation();handleImportHtmlBookmarks()}}
  if(exp){exp.innerHTML=`${svg('upload',14)}<span>${esc(t('launchpad.toolbar.export'))}</span>`;exp.onclick=e=>{e.stopPropagation();handleExportHtmlBookmarks()}}
  if(eb){eb.innerHTML=`${svg('sliders-horizontal',14)}<span>${esc(t('launchpad.toolbar.edit'))}</span>`;eb.onclick=e=>{e.stopPropagation();setLpEditMode(!lpEditMode)}}
  $('#launchpad')?.addEventListener('contextmenu',e=>{
    if(e.target.closest('.lpitem,.lp-pill,input,button'))return;
    e.preventDefault();
    ctxMenu(e,[
      [t(lpEditMode?'launchpad.edit.done':'launchpad.toolbar.edit'),()=>setLpEditMode(!lpEditMode),'sliders-horizontal'],
      [t('launchpad.health.btnCheck'),()=>runLaunchpadHealthCheck(),'shield'],
      null,
      [t('launchpad.toolbar.import'),()=>handleImportHtmlBookmarks(),'download'],
      [t('launchpad.toolbar.export'),()=>handleExportHtmlBookmarks(),'upload'],
    ]);
  });
  const cats=$('#lp-cats');
  if(cats){
    cats.addEventListener('wheel',e=>{
      if(cats.scrollWidth<=cats.clientWidth+2)return;
      e.preventDefault();
      const delta=Math.abs(e.deltaX)>Math.abs(e.deltaY)?e.deltaX:e.deltaY;
      cats.scrollLeft+=delta*1.4;
    },{passive:false});
  }
  $('#lp-sel-all').onclick=e=>{
    e.stopPropagation();
    $('#lp-grid').querySelectorAll('.lpitem.is-bm[data-bid]:not(.lp-hide)').forEach(el=>{lpSelected.add(el.dataset.bid);el.classList.add('sel')});
    updateLpEditBar();
  };
  $('#lp-sel-none').onclick=e=>{
    e.stopPropagation();lpSelected.clear();
    $('#lp-grid').querySelectorAll('.lpitem.is-bm').forEach(el=>el.classList.remove('sel'));
    updateLpEditBar();
  };
  $('#lp-batch-move').onclick=e=>{
    e.stopPropagation();
    if(!lpSelected.size)return;
    ctxMenu(e,buildMoveCategoryMenuItems([...lpSelected],''));
  };
  $('#lp-batch-del').onclick=e=>{
    e.stopPropagation();
    if(!lpSelected.size)return;
    const ids=[...lpSelected];
    confirmDlg(t('launchpad.edit.batchTrashTitle'),t('launchpad.edit.batchTrashMsg',{count:ids.length}),()=>trashBookmarks(ids));
  };
  $('#lp-edit-done').onclick=e=>{e.stopPropagation();setLpEditMode(false)};
  $('#lp-priv-lock').onclick=e=>{
    e.stopPropagation();lpPrivacyUnlocked=false;lpCat='__all__';
    renderLaunchpad($('#lp-search')?.value.trim()||'',true);
    toast(t('launchpad.pin.locked'));
  };
  $('#lp-priv-chpin').onclick=e=>{e.stopPropagation();openPinModal('change')};
  $('#pin-cancel').onclick=()=>closeModal('#pinmodal');
  $('#pin-ok').onclick=()=>submitPinModal();
  $('#pin-forgot').onclick=()=>{
    const rec=$('#pin-recover');if(!rec)return;
    rec.style.display=rec.style.display==='none'?'block':'none';
  };
  $('#pin-rec-sys').onclick=async()=>{
    const err=$('#pin-err');err.textContent='';
    const res=await api.authSystemPrivacy(t('launchpad.pin.authPrompt'));
    if(res?.ok){
      const cb=pinModalCb;
      openPinModal('reset',cb);
    }else if(!res?.canceled){
      err.textContent=res?.error||t('launchpad.pin.authFailed');
    }
  };
  $('#pin-rec-wipe').onclick=()=>{
    closeModal('#pinmodal');
    confirmDlg(t('launchpad.pin.wipeTitle'),t('launchpad.pin.wipeMsg'),async()=>{
      store.bookmarks=store.bookmarks.filter(b=>!b.private);
      delete store.settings.privacyPinHash;
      lpPrivacyUnlocked=false;
      if(lpCat==='__private__')lpCat='__all__';
      await save();
      renderLaunchpad($('#lp-search')?.value.trim()||'',true);
      toast(t('launchpad.pin.wipeDone'));
    });
  };
  ['#pin-old','#pin-in','#pin-in2'].forEach(sel=>$(sel)?.addEventListener('keydown',e=>{if(e.key==='Enter')submitPinModal()}));
  $('#imp-cancel').onclick=()=>{lpPendingImport=null;closeModal('#importmodal')};
  $('#imp-keep').onclick=()=>{const d=lpPendingImport;lpPendingImport=null;closeModal('#importmodal');applyImportedBookmarks(d,true)};
  $('#imp-smart').onclick=()=>{const d=lpPendingImport;lpPendingImport=null;closeModal('#importmodal');applyImportedBookmarks(d,false)};
  $('#catm-cancel').onclick=()=>{catModalCb=null;closeModal('#catmodal')};
  $('#catm-ok').onclick=()=>{const v=$('#catm-in').value.trim();const fn=catModalCb;catModalCb=null;closeModal('#catmodal');if(v&&fn)fn(v)};
  $('#catm-in')?.addEventListener('keydown',e=>{if(e.key==='Enter')$('#catm-ok').click()});
})();
let storeFilter='all',storeQuery='',storeView='browse',storeHealthMap={},storeChecking=false,storeFeedUrl='',storeHideDead=false,storeExtCat='all',storeDiscoverPicks=[],storeCarouselTimer=null;
function clearStoreCarouselTimer(){if(storeCarouselTimer){clearInterval(storeCarouselTimer);storeCarouselTimer=null;}}
const STORE_CAT_ICONS={
  '全部':'sparkles','浏览器插件':'puzzle','搜索门户':'search','视频':'play-circle','音乐':'music', // i18n-ignore
  '社交':'users','购物':'store','新闻资讯':'file-text','生活服务':'sun','旅行出行':'globe', // i18n-ignore
  '学习教育':'book-open','办公效率':'clipboard-check','在线工具':'sliders-horizontal', // i18n-ignore
  'AI工具':'bot','开发':'code-2','设计':'palette','游戏':'zap','财经':'layers','健康':'shield','资源下载':'download' // i18n-ignore
};
const STORE_CAT_KEY={
  '全部':'all','浏览器插件':'extensions','搜索门户':'searchPortal','视频':'video','音乐':'music', // i18n-ignore
  '社交':'social','购物':'shopping','新闻资讯':'news','生活服务':'life','旅行出行':'travel', // i18n-ignore
  '学习教育':'education','办公效率':'office','在线工具':'tools','AI工具':'ai','开发':'dev', // i18n-ignore
  '设计':'design','游戏':'games','财经':'finance','健康':'health','资源下载':'downloads','其他':'other' // i18n-ignore
};
function storeCatLabel(cat){
  const k=STORE_CAT_KEY[cat];
  return k?t('store.cats.'+k):cat;
}
function extCatLabel(c){
  if(!c)return '';
  const k='store.extCats.'+c.id;
  const v=t(k);
  return v!==k?v:(c.label||c.id);
}
function pickRandomStoreSites(list,count=8){
  const pool=(Array.isArray(list)?list:[]).filter(s=>s&&s.url&&s.name);
  const arr=pool.slice();
  for(let i=arr.length-1;i>0;i--){const j=Math.floor(Math.random()*(i+1));[arr[i],arr[j]]=[arr[j],arr[i]];}
  return arr.slice(0,Math.min(count,arr.length));
}
const EXT_STORE_CATS_FALLBACK=[
  {id:'all',icon:'layout-grid'},
  {id:'featured',icon:'sparkles'},
  {id:'ai',icon:'bot'},
  {id:'translate',icon:'languages'},
  {id:'privacy',icon:'shield'},
  {id:'productivity',icon:'zap'},
  {id:'devtools',icon:'code-2'},
  {id:'appearance',icon:'moon'},
];
api.onStoreHealthProgress?.(({done,total,url,result})=>{
  if(url&&result){
    storeHealthMap[url]=result;
    if(lpChecking)lpHealthMap[url]=result;
  }
  if(lpChecking){
    const lbtn=$('#lp-check');
    if(lbtn)lbtn.innerHTML=`${svg('rotate-cw',14)}<span>${esc(t('launchpad.health.checkingProgress',{done,total}))}</span>`;
    const g=$('#lp-grid');
    if(g&&url&&result){
      g.querySelectorAll(`.lpitem.is-bm[data-burl="${CSS.escape(url)}"]`).forEach(el=>{
        const dead=result.status==='dead';
        el.classList.toggle('is-dead',dead);
        let hb=el.querySelector('.lp-hbadge');
        if(!hb){hb=document.createElement('span');el.appendChild(hb)}
        hb.className='lp-hbadge '+(dead?'dead':'ok');
        hb.textContent=dead?t('launchpad.health.badgeDead'):'';
        hb.title=dead?t('launchpad.health.badgeDeadTitle'):t('launchpad.health.badgeOkTitle',{ms:result.ms||0});
      });
    }
  }
  const W=windows.get('sys:store');if(!W)return;
  const btn=W.el.querySelector('#wsa-chk-btn');
  if(btn)btn.textContent=t('store.checkingProgress',{done,total});
  const card=W.el.querySelector(`.wsapp-card[data-surl="${CSS.escape(url)}"]`);
  if(card&&result){
    card.classList.toggle('is-dead',result.status==='dead');
    let hEl=card.querySelector('.wsapp-hdot');
    if(!hEl){hEl=document.createElement('span');card.querySelector('.name')?.appendChild(hEl);}
    hEl.className='wsapp-hdot '+(result.status==='ok'?'ok':'dead');
    hEl.textContent=result.status==='ok'?`${result.ms}ms`:t('store.dead');
  }
});
const extInstallProgress=new Map();
let extInstallCustomId='';
let lastStoreBody=null;
const WSE_RING_C=2*Math.PI*13;
function extractCwsIdClient(raw){
  const s=String(raw||'').trim();
  if(!s)return '';
  if(/^[a-p]{32}$/i.test(s))return s.toLowerCase();
  if(/chrome(?:webstore)?\.google\.com/i.test(s)){
    const m=s.match(/(?:^|[/?&=])([a-p]{32})(?:[/?#&]|$)/i);
    if(m)return m[1].toLowerCase();
  }
  return '';
}
function extStageLabel(prog){
  const st=prog?.stage||'downloading';
  if(st==='extracting')return t('store.ext.stageExtracting');
  if(st==='loading')return t('store.ext.stageLoading');
  return t('store.ext.stageDownloading');
}
function renderExtProgressRingHtml(cwsId,prog){
  const pct=Math.max(0,Math.min(100,Math.round(Number(prog?.percent)||0)));
  const indet=pct<=0;
  const dashOffset=(indet?WSE_RING_C*0.72:WSE_RING_C*(1-pct/100)).toFixed(2);
  const title=`${extStageLabel(prog)}${pct>0?' '+pct+'%':'…'}`;
  return `<div class="wse-prog-wrap" data-ext-prog="${esc(cwsId)}" title="${esc(title)}"><div class="wse-prog-ring${indet?' indeterminate':''}" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${pct}"><svg class="wse-prog-svg" viewBox="0 0 32 32" width="30" height="30"><circle class="wse-prog-track" cx="16" cy="16" r="13"/><circle class="wse-prog-arc" cx="16" cy="16" r="13" stroke-dasharray="${WSE_RING_C.toFixed(2)}" stroke-dashoffset="${dashOffset}"/><rect class="wse-prog-stop" x="12.5" y="12.5" width="7" height="7" rx="1.6"/></svg></div><span class="wse-prog-pct">${pct>0?pct+'%':'…'}</span></div>`;
}
function updateExtProgressDom(cwsId){
  const key=String(cwsId||'').toLowerCase();
  if(!key)return;
  const prog=extInstallProgress.get(key);
  const root=lastStoreBody&&lastStoreBody.isConnected?lastStoreBody:document;
  if(prog){
    const pct=Math.max(0,Math.min(100,Math.round(Number(prog.percent)||0)));
    const indet=pct<=0;
    const dashOffset=(indet?WSE_RING_C*0.72:WSE_RING_C*(1-pct/100)).toFixed(2);
    const title=`${extStageLabel(prog)}${pct>0?' '+pct+'%':'…'}`;
    const wraps=root.querySelectorAll(`.wse-prog-wrap[data-ext-prog="${key}"]`);
    if(wraps.length){
      wraps.forEach(w=>{
        w.title=title;
        const ring=w.querySelector('.wse-prog-ring');
        if(ring){
          ring.classList.toggle('indeterminate',indet);
          ring.setAttribute('aria-valuenow',String(pct));
        }
        const arc=w.querySelector('.wse-prog-arc');
        if(arc)arc.setAttribute('stroke-dashoffset',dashOffset);
        const txt=w.querySelector('.wse-prog-pct');
        if(txt)txt.textContent=pct>0?pct+'%':'…';
      });
    }else{
      root.querySelectorAll(`[data-ext-cws="${key}"]`).forEach(btn=>{
        const acts=btn.closest('.wse-acts');
        if(acts)acts.innerHTML=renderExtProgressRingHtml(key,prog);
      });
    }
    if(extInstallCustomId===key){
      const cwsBtn=root.querySelector('#wse-cws-btn');
      if(cwsBtn){cwsBtn.disabled=true;cwsBtn.textContent=title;}
    }
  }
}
api.onExtInstallProgress?.(d=>{
  const key=String(d?.cwsId||'').toLowerCase();
  if(!key)return;
  if(d.stage==='done'||d.stage==='error'){
    extInstallProgress.delete(key);
    if(extInstallCustomId===key)extInstallCustomId='';
    if(lastStoreBody&&lastStoreBody.isConnected&&windows.has('sys:store')&&storeCat==='浏览器插件'){ // i18n-ignore
      renderStoreApp(lastStoreBody,false);
    }
    return;
  }
  extInstallProgress.set(key,d);
  updateExtProgressDom(key);
});
async function renderStoreApp(body,forceReload=false){
  lastStoreBody=body;
  if(!storeData||forceReload){
    if(!storeData)body.innerHTML=`<div class="wsapp-empty">${esc(t('store.loading'))}</div>`;
    const d=await api.storeData().catch(()=>({sites:[],health:{}}));
    storeData=d.sites||[];
    rebuildKnownSubdomainSets(storeData);
    storeHealthMap=d.health||{};
    storeFeedUrl=d.feedUrl||'';
    storeHideDead=!!d.hideDeadSites;
  }
  if(storeCat==='开源插件')storeCat='浏览器插件'; // i18n-ignore
  const [extCatalogRaw,extCatsRaw,installedExtsRaw,activeInstallsRaw]=await Promise.all([
    api.listExtCatalog?.().catch(()=>[]),
    api.listExtCategories?.().catch(()=>[]),
    api.listExtensions?.().catch(()=>[]),
    api.getExtInstallState?.().catch(()=>[]),
  ]);
  const serverActiveIds=new Set();
  (Array.isArray(activeInstallsRaw)?activeInstallsRaw:[]).forEach(item=>{
    const k=String(item?.cwsId||'').toLowerCase();
    if(!k)return;
    serverActiveIds.add(k);
    extInstallProgress.set(k,item);
  });
  for(const k of Array.from(extInstallProgress.keys())){
    if(!serverActiveIds.has(k))extInstallProgress.delete(k);
  }
  const extCatalog=(Array.isArray(extCatalogRaw)?extCatalogRaw:[]).filter(x=>x&&x.source!=='github');
  const installedIconMap=new Map();
  (Array.isArray(installedExtsRaw)?installedExtsRaw:[]).forEach(x=>{
    const ic=String(x?.icon||'');
    if(!/^(?:data:image\/|chrome-extension:\/\/|https?:\/\/)/i.test(ic))return;
    if(x.id)installedIconMap.set(x.id,ic);
    const m=String(x.path||'').match(/cws-([a-p]{32})/i);
    if(m)installedIconMap.set(m[1].toLowerCase(),ic);
  });
  const extCategories=(Array.isArray(extCatsRaw)&&extCatsRaw.length)?extCatsRaw:EXT_STORE_CATS_FALLBACK;
  if(!extCategories.some(c=>c.id===storeExtCat))storeExtCat='all';
  const catCounts=new Map();
  storeData.forEach(s=>{const c=s.categoryName||s.category||'其他';catCounts.set(c,(catCounts.get(c)||0)+1)}); // i18n-ignore
  const cats=[['全部',storeData.length],['浏览器插件',extCatalog.length],...catCounts.entries()]; // i18n-ignore
  const addedUrls=()=>new Set((store.bookmarks||[]).filter(b=>b.onDesktop&&!b.private).map(b=>normalizeBookmarkUrl(b.url)));
  body.innerHTML=`
    <div class="wsapp">
      <div class="wsapp-side">
        <div class="wsapp-search ${storeQuery?'hasval':''}">
          ${svg('search',14)}
          <input id="wsa-q" placeholder="${esc(t('store.searchPlaceholder',{count:storeData.length}))}" value="${esc(storeQuery)}">
          <button class="ws-clr" id="wsa-clr" title="${esc(t('store.clearTitle'))}">×</button>
        </div>
        <div class="wsapp-cats" id="wsa-cats">
          ${cats.map(([c,n])=>`<button class="wsapp-cat ${storeView==='browse'&&c===storeCat?'on':''}" data-cat="${esc(c)}"><span class="wsapp-cat-ic">${svg(STORE_CAT_ICONS[c]||'globe',14)}</span><span class="wsapp-cat-lbl">${esc(storeCatLabel(c))}</span><span class="cnt">${n}</span></button>`).join('')}
        </div>
        <div class="wsapp-foot">
          <button class="wsapp-mgr-btn ${storeView==='manage'?'on':''}" id="wsa-mgr-btn">${svg('sliders-horizontal',14)}<span>${esc(t('store.manage'))}</span></button>
          <div id="wsa-foot" style="padding:0 6px">${esc(t('store.addedFooter',{count:(store.bookmarks||[]).filter(b=>b.onDesktop).length}))}</div>
        </div>
      </div>
      <div class="wsapp-main">
        <div class="wsapp-hd">
          <h3 id="wsa-title">${esc(storeView==='manage'?t('store.manage'):storeCatLabel(storeCat))}<small id="wsa-cnt"></small></h3>
          <div style="display:flex;align-items:center;gap:8px" id="wsa-hd-right">
            <div class="wsapp-tabs" id="wsa-tabs">
              <button data-f="all" class="${storeFilter==='all'?'on':''}">${esc(t('store.filterAll'))}</button>
              <button data-f="unadded" class="${storeFilter==='unadded'?'on':''}">${esc(t('store.filterUnadded'))}</button>
              <button data-f="added" class="${storeFilter==='added'?'on':''}">${esc(t('store.filterAdded'))}</button>
            </div>
          </div>
        </div>
        <div class="wsapp-scroll" id="wsa-scroll"></div>
      </div>
    </div>`;
  const scrollEl=body.querySelector('#wsa-scroll');
  const qInp=body.querySelector('#wsa-q'),qWrap=qInp.closest('.wsapp-search'),qClr=body.querySelector('#wsa-clr');
  const hdRight=body.querySelector('#wsa-hd-right');
  const chkBtn=body.querySelector('#wsa-chk-btn');
  let io=null,lastFiltered=[];
  const runHealthCheck=async urls=>{
    if(storeChecking||!urls.length)return;
    storeChecking=true;
    if(chkBtn){chkBtn.disabled=true;chkBtn.textContent=t('store.checkingProgress',{done:0,total:urls.length})}
    const res=await api.storeCheckHealth(urls).catch(()=>({ok:false}));
    storeChecking=false;
    if(!res?.ok){toast(res?.error||t('store.checkFailed'));if(windows.has('sys:store'))renderStoreApp(body,false);return}
    if(res.health)storeHealthMap=res.health;
    const okCnt=urls.filter(u=>storeHealthMap[u]?.status==='ok').length;
    const deadCnt=urls.filter(u=>storeHealthMap[u]?.status==='dead').length;
    toast(t('store.checkDone',{ok:okCnt,dead:deadCnt}));
    if(windows.has('sys:store'))renderStoreApp(body,false);
  };
  const renderManage=()=>{
    clearStoreCarouselTimer();
    if(io){io.disconnect();io=null}
    hdRight.style.display='none';
    body.querySelector('#wsa-title').textContent=t('store.manage');
    const vals=Object.values(storeHealthMap||{});
    const okN=vals.filter(v=>v?.status==='ok').length,deadN=vals.filter(v=>v?.status==='dead').length;
    const canChkCat=storeCat&&storeCat!=='全部'&&storeCat!=='浏览器插件'; // i18n-ignore
    const statText=vals.length?t('store.manageStat',{ok:okN,dead:deadN}):t('store.manageUnchecked');
    scrollEl.innerHTML=`<div class="wsapp-mgr">
      <div class="set-sec">${esc(t('store.manageSecAvail'))}</div>
      <div class="wsapp-mgroup">
        <div class="wsapp-mrow-item">
          <div class="wsapp-mlbl"><span>${esc(t('store.manageConnCheck'))}</span><span class="wsapp-mstat">${esc(statText)}</span></div>
          <div class="wsapp-macts">
            ${canChkCat?`<button class="wsapp-mbtn" id="wsm-chk-cat" ${storeChecking?'disabled':''}>${esc(t('store.manageCheckCat',{cat:storeCatLabel(storeCat)}))}</button>`:''}
            <button class="wsapp-mbtn pri" id="wsm-chk-all" ${storeChecking?'disabled':''}>${esc(t('store.manageCheckAll',{count:storeData.length}))}</button>
            ${vals.length?`<button class="wsapp-mbtn" id="wsm-chk-clr">${esc(t('store.manageClear'))}</button>`:''}
          </div>
        </div>
        <div class="wsapp-mrow-item">
          <div class="wsapp-mlbl"><span>${esc(t('store.manageAutoHideDead'))}</span></div>
          <div class="gswitch ${storeHideDead?'on':''}" id="wsm-hide-dead" role="switch"><i></i></div>
        </div>
      </div>
      <div class="set-sec">${esc(t('store.manageSecSource'))}</div>
      <div class="wsapp-mgroup">
        <div class="wsapp-sources">
          <button class="wsapp-src-card ${!storeFeedUrl?'on':''}" data-feed-preset="">
            <div><b>${esc(t('store.manageBuiltin'))}</b><small>${esc(t('store.manageBuiltinDesc',{count:storeData.length}))}</small></div>
            <span class="wsapp-src-pill">${esc(t(!storeFeedUrl?'store.manageInUse':'store.manageSwitch'))}</span>
          </button>
          <button class="wsapp-src-card ${storeFeedUrl.includes('WebStack-Hugo')?'on':''}" data-feed-preset="https://raw.githubusercontent.com/shenweiyan/WebStack-Hugo/main/exampleSite/data/webstack.yml">
            <div><b>${esc(t('store.manageWebstack'))}</b><small>${esc(t('store.manageWebstackDesc'))}</small></div>
            <span class="wsapp-src-pill">${esc(t(storeFeedUrl.includes('WebStack-Hugo')?'store.manageInUse':'store.manageSync'))}</span>
          </button>
        </div>
        <div class="wsapp-mrow-item">
          <input class="wsapp-minput" id="wsm-feed" value="${esc(storeFeedUrl)}" placeholder="${esc(t('store.manageFeedPlaceholder'))}">
          <button class="wsapp-mbtn pri" id="wsm-sync-btn">${esc(t('store.manageUpdate'))}</button>
        </div>
      </div>
      <div class="set-sec">${esc(t('store.manageSecBackup'))}</div>
      <div class="wsapp-mgroup">
        <div class="wsapp-mrow-item">
          <div class="wsapp-mlbl"><span>${esc(t('store.manageLocalJson'))}</span></div>
          <div class="wsapp-macts">
            <button class="wsapp-mbtn" id="wsm-imp-btn">${esc(t('store.manageImport'))}</button>
            <button class="wsapp-mbtn" id="wsm-exp-btn">${esc(t('store.manageExport'))}</button>
          </div>
        </div>
      </div>
    </div>`;
    scrollEl.querySelectorAll('[data-feed-preset]').forEach(btn=>btn.onclick=()=>{
      scrollEl.querySelector('#wsm-feed').value=btn.dataset.feedPreset;
      scrollEl.querySelector('#wsm-sync-btn').click();
    });
    scrollEl.querySelector('#wsm-chk-cat')?.addEventListener('click',()=>{
      const urls=storeData.filter(s=>(s.categoryName||s.category)===storeCat).map(s=>s.url);
      storeView='browse';renderStoreApp(body,false).then(()=>runHealthCheck(urls));
    });
    scrollEl.querySelector('#wsm-chk-all')?.addEventListener('click',()=>{
      const urls=storeData.map(s=>s.url);
      storeView='browse';renderStoreApp(body,false).then(()=>runHealthCheck(urls));
    });
    scrollEl.querySelector('#wsm-chk-clr')?.addEventListener('click',async()=>{
      await api.storeClearHealth();storeHealthMap={};toast(t('store.manageCleared'));renderManage();
    });
    scrollEl.querySelector('#wsm-hide-dead').onclick=async e=>{
      storeHideDead=!storeHideDead;
      e.currentTarget.classList.toggle('on',storeHideDead);
      store.settings.hideDeadSites=storeHideDead;
      await save();
      toast(t(storeHideDead?'store.manageAutoHideOn':'store.manageAutoHideOff'));
    };
    scrollEl.querySelector('#wsm-sync-btn').onclick=async()=>{
      const u=scrollEl.querySelector('#wsm-feed').value.trim();
      const btn=scrollEl.querySelector('#wsm-sync-btn');
      btn.disabled=true;btn.textContent=t('store.manageUpdating');
      const r=await api.storeSyncRemote(u);
      btn.disabled=false;btn.textContent=t('store.manageUpdate');
      if(r?.ok){
        storeData=r.catalog.sites;storeFeedUrl=r.catalog.feedUrl||'';
        if(store?.settings)store.settings.storeFeedUrl=storeFeedUrl;
        toast(r.msg||t('store.manageUpdated'));renderStoreApp(body,false);
      }else toast(r?.error||t('store.manageUpdateFailed'));
    };
    scrollEl.querySelector('#wsm-imp-btn').onclick=async()=>{
      const r=await api.storeImportJson();
      if(r?.ok){storeData=r.catalog.sites;toast(t('store.manageImported',{count:r.count}));renderStoreApp(body,false)}
      else if(!r?.canceled)toast(r?.error||t('store.manageImportFailed'));
    };
    scrollEl.querySelector('#wsm-exp-btn').onclick=async()=>{
      const r=await api.storeExportJson();
      if(r?.ok)toast(t('store.manageExported',{count:r.count}));
    };
    if(typeof translateDOM==='function')translateDOM(scrollEl);
  };
  const renderList=()=>{
    clearStoreCarouselTimer();
    if(storeView==='manage'){renderManage();return}
    hdRight.style.display='flex';
    if(io){io.disconnect();io=null}
    const added=addedUrls();
    const q=storeQuery.trim().toLowerCase();
    if(storeCat==='浏览器插件'){ // i18n-ignore
      hdRight.style.display='flex';
      if(chkBtn)chkBtn.style.display='none';
      const matchExtCat=(x,cid)=>{
        if(cid==='all')return true;
        if(cid==='featured')return !!x.featured;
        return x.category===cid;
      };
      const baseExts=extCatalog.filter(x=>{
        if(storeFilter==='added'&&!x.installed)return false;
        if(storeFilter==='unadded'&&x.installed)return false;
        if(!q)return true;
        return (x.name||'').toLowerCase().includes(q)
          ||(x.desc||'').toLowerCase().includes(q)
          ||(x.tag||'').toLowerCase().includes(q)
          ||(x.repo||'').toLowerCase().includes(q)
          ||(x.cwsId||'').toLowerCase().includes(q);
      });
      const exts=baseExts.filter(x=>matchExtCat(x,storeExtCat));
      body.querySelector('#wsa-title').innerHTML=`${esc(t('store.cats.extensions'))}<small>${esc(t('store.ext.count',{count:exts.length}))}</small>`;
      scrollEl.innerHTML=`
        <div class="wse-bar">
          <div class="wse-cws-row">
            <input id="wse-cws-in" class="wse-cws-in" placeholder="${esc(t('store.ext.cwsPlaceholder'))}">
            <button type="button" class="wse-cws-btn" id="wse-cws-btn">${svg('search',14)}<span>${esc(t('store.ext.searchCws'))}</span></button>
          </div>
          <div class="wse-quick-row">
            <button type="button" class="wse-qbtn" id="wse-cws-browse">${svg('external-link',12)}<span>${esc(t('store.ext.cwsBrowse'))}</span></button>
            <button type="button" class="wse-qbtn" id="wse-zip">${svg('upload',12)}<span>${esc(t('store.ext.importZip'))}</span></button>
            <button type="button" class="wse-qbtn" id="wse-dir">${svg('folder-open',12)}<span>${esc(t('store.ext.loadDir'))}</span></button>
          </div>
        </div>
        <div id="wse-cat-tabs" class="wse-cat-tabs">
          ${extCategories.map(c=>{
            const cnt=baseExts.filter(x=>matchExtCat(x,c.id)).length;
            const on=storeExtCat===c.id;
            return `<button type="button" class="wse-cat-pill${on?' on':''}" data-ext-cat="${esc(c.id)}">${svg(c.icon||'layout-grid',13)}<span>${esc(extCatLabel(c))}</span><span class="cnt">${cnt}</span></button>`;
          }).join('')}
        </div>
        ${exts.length?`<div class="wse-grid">${exts.map(x=>{
          const safeCol=/^#[0-9a-f]{3,8}$/i.test(String(x.color||''))?x.color:'#6366f1';
          const rawIcon=x.iconDataUrl||x.iconUrl||installedIconMap.get(x.loadedId||'')||installedIconMap.get(String(x.cwsId||'').toLowerCase())||'';
          const safeIcon=/^(?:data:image\/|chrome-extension:\/\/|https?:\/\/)/i.test(String(rawIcon||''))?rawIcon:'';
          const iconHtml=`<div class="tile" style="background:${safeCol};color:#fff;box-shadow:0 4px 12px ${safeCol}44;position:relative;overflow:hidden"><span class="ext-ic-fb" style="display:flex;width:100%;height:100%;align-items:center;justify-content:center;position:relative;z-index:1;color:#fff">${svg(x.icon||'puzzle',22)}</span>${safeIcon?`<img class="ext-ic-img" src="${esc(safeIcon)}" alt="" style="position:absolute;inset:0;width:100%;height:100%;object-fit:cover;display:none;background:var(--card)">`:''}</div>`;
          const spBadge=x.supportsSidePanel?`<span class="wse-tag sp">${esc(t('store.ext.tagSidePanel'))}</span>`:'';
          const osBadge=x.openSource?`<span class="wse-tag os">${esc(t('store.ext.tagOpenSource'))}</span>`:'';
          const catBadge=x.tag?`<span class="wse-tag">${esc(x.tag)}</span>`:'';
          const verBadge=x.version?`<span class="wsapp-hdot ok">v${esc(x.version)}</span>`:'';
          const cwsKey=String(x.cwsId||'').toLowerCase();
          const activeProg=!x.installed&&cwsKey?extInstallProgress.get(cwsKey):null;
          const actHtml=x.installed
            ?`<span class="act added" style="pointer-events:none;cursor:default">${esc(t('store.ext.installed'))}</span><button class="act" data-ext-manage="1">${esc(t('store.ext.manage'))}</button>`
            :(activeProg
              ?renderExtProgressRingHtml(cwsKey,activeProg)
              :`<button class="act" data-ext-act="${esc(x.id)}" data-ext-cws="${esc(cwsKey)}">${esc(t('store.ext.install'))}</button>`);
          return `<div class="wse-card" data-ext-home="${esc(x.home||'')}">
            ${iconHtml}
            <div class="meta">
              <div class="name"><span>${esc(x.name)}</span>${verBadge}</div>
              <div class="desc" title="${esc(x.desc)}">${esc(x.desc)}</div>
              <div class="wse-tags">${catBadge}${osBadge}${spBadge}<span class="wse-tag cws">${esc(t('store.ext.tagCws'))}</span></div>
            </div>
            <div class="wse-acts">${actHtml}</div>
          </div>`;
        }).join('')}</div>`:`<div class="wsapp-empty">${esc(t('store.ext.empty'))}</div>`}`;
      scrollEl.querySelectorAll('img.ext-ic-img').forEach(img=>{
        const show=()=>{
          if(img.naturalWidth>0){
            img.style.display='block';
            img.style.opacity='1';
            img.style.transform='none';
            img.classList.add('ready');
            const tile=img.parentElement;
            if(tile)tile.style.background='var(--card)';
            const fb=tile?.querySelector('.ext-ic-fb');
            if(fb)fb.style.display='none';
          }else{img.remove();}
        };
        const fail=()=>{img.remove();};
        img.addEventListener('load',show,{once:true});
        img.addEventListener('error',fail,{once:true});
        if(img.complete){if(img.naturalWidth>0)show();else fail();}
      });
      const syncExtAfterAction=()=>typeof syncAllExtUiState==='function'?syncAllExtUiState():refreshAllPinnedExtBars();
      const cwsIn=scrollEl.querySelector('#wse-cws-in');
      const cwsBtn=scrollEl.querySelector('#wse-cws-btn');
      const resolveCwsOrigin=()=>{
        const cwsItem=extCatalog.find(x=>x.source==='chrome-web-store'&&x.home);
        if(cwsItem?.home){try{return new URL(cwsItem.home).origin+'/'}catch{}}
        return ['https:','','chromewebstore'+'.google.com',''].join('/');
      };
      const syncCwsBtnMode=()=>{
        if(!cwsBtn)return;
        if(extInstallCustomId&&extInstallProgress.has(extInstallCustomId)){
          const p=extInstallProgress.get(extInstallCustomId);
          const pct=Math.max(0,Math.min(100,Math.round(Number(p?.percent)||0)));
          cwsBtn.disabled=true;
          cwsBtn.textContent=`${extStageLabel(p)}${pct>0?' '+pct+'%':'…'}`;
          return;
        }
        cwsBtn.disabled=false;
        if(extractCwsIdClient(cwsIn?.value||'')){
          cwsBtn.innerHTML=`<span>${esc(t('store.ext.install'))}</span>`;
        }else{
          cwsBtn.innerHTML=`${svg('search',14)}<span>${esc(t('store.ext.searchCws'))}</span>`;
        }
      };
      syncCwsBtnMode();
      cwsIn?.addEventListener('input',syncCwsBtnMode);
      const doCwsAction=async()=>{
        const raw=(cwsIn?.value||'').trim();
        if(!raw){toast(t('store.ext.searchOrPastePrompt'));cwsIn?.focus();return}
        const matchedId=extractCwsIdClient(raw);
        if(!matchedId){
          const searchUrl=resolveCwsOrigin()+'search/'+encodeURIComponent(raw);
          openWeb(searchUrl,`${t('store.ext.cwsBrowse')} · ${raw}`,false,cwsBtn);
          return;
        }
        extInstallCustomId=matchedId;
        extInstallProgress.set(matchedId,{cwsId:matchedId,stage:'downloading',percent:0});
        updateExtProgressDom(matchedId);
        syncCwsBtnMode();
        const r=await api.installCwsExt?.(raw).catch(()=>null);
        extInstallProgress.delete(matchedId);
        if(extInstallCustomId===matchedId)extInstallCustomId='';
        if(r?.ok){
          if(cwsIn)cwsIn.value='';
          toast(t('store.ext.installedToast',{name:`${r.name}${r.version?' v'+r.version:''}`}));
          syncExtAfterAction();
          if(lastStoreBody&&lastStoreBody.isConnected&&windows.has('sys:store')&&storeCat==='浏览器插件')renderStoreApp(lastStoreBody,false); // i18n-ignore
        }else{
          syncCwsBtnMode();
          toast(t('store.ext.installFailed',{error:r?.error||t('store.ext.installErrHint')}));
        }
      };
      cwsBtn?.addEventListener('click',doCwsAction);
      cwsIn?.addEventListener('keydown',ev=>{if(ev.key==='Enter'){ev.preventDefault();doCwsAction()}});
      scrollEl.querySelector('#wse-cws-browse')?.addEventListener('click',ev=>{
        const cwsItem=extCatalog.find(x=>x.source==='chrome-web-store'&&x.home);
        let cwsHome='https'+'://chromewebstore.google.com/';
        if(cwsItem?.home){try{cwsHome=new URL(cwsItem.home).origin+'/'}catch{}}
        openWeb(cwsHome,t('store.ext.cwsBrowse'),false,ev.currentTarget);
      });
      scrollEl.querySelector('#wse-zip')?.addEventListener('click',async()=>{
        const r=await api.installZipExt().catch(()=>null);
        if(r?.ok){toast(t('store.ext.installedToast',{name:r.name}));syncExtAfterAction();renderStoreApp(body,false)}
        else if(r?.error)toast(t('store.ext.installFailed',{error:r.error}));
      });
      scrollEl.querySelector('#wse-dir')?.addEventListener('click',async()=>{
        const r=await api.loadExtensionDir().catch(()=>null);
        if(r?.ok){toast(t('store.ext.loadedToast',{name:r.name}));syncExtAfterAction();renderStoreApp(body,false)}
        else if(r?.error)toast(t('store.ext.loadFailed',{error:r.error}));
      });
      scrollEl.querySelectorAll('[data-ext-cat]').forEach(btn=>btn.onclick=()=>{
        storeExtCat=btn.dataset.extCat||'all';
        renderList();
      });
      scrollEl.querySelectorAll('[data-ext-home]').forEach(card=>card.onclick=e=>{
        if(e.target.closest('button,.wse-prog-wrap'))return;
        const home=card.dataset.extHome||'';
        if(!/^https?:\/\//i.test(home))return;
        openWeb(home,card.querySelector('.name span')?.textContent||t('store.ext.detailFallback'),false,card);
      });
      scrollEl.querySelectorAll('[data-ext-manage]').forEach(btn=>btn.onclick=e=>{
        e.stopPropagation();
        setTab='extensions';
        setSubPage='';
        openSystem('settings');
      });
      scrollEl.querySelectorAll('[data-ext-act]').forEach(btn=>btn.onclick=async e=>{
        e.stopPropagation();
        const cid=btn.dataset.extAct;
        const cwsId=String(btn.dataset.extCws||'').toLowerCase();
        const key=cwsId||String(cid||'').toLowerCase();
        const initProg={cwsId:key,stage:'downloading',percent:0};
        extInstallProgress.set(key,initProg);
        const acts=btn.closest('.wse-acts');
        if(acts)acts.innerHTML=renderExtProgressRingHtml(key,initProg);
        const r=await api.installCwsExt?.(cwsId||cid).catch(()=>null);
        extInstallProgress.delete(key);
        if(r?.ok){
          toast(t('store.ext.installedToast',{name:`${r.name}${r.version?' v'+r.version:''}`}));
          syncExtAfterAction();
          if(lastStoreBody&&lastStoreBody.isConnected&&windows.has('sys:store')&&storeCat==='浏览器插件')renderStoreApp(lastStoreBody,false); // i18n-ignore
        }else{
          toast(t('store.ext.installFailed',{error:r?.error||t('store.ext.installErrNet')}));
          if(lastStoreBody&&lastStoreBody.isConnected&&windows.has('sys:store')&&storeCat==='浏览器插件')renderStoreApp(lastStoreBody,false); // i18n-ignore
        }
      });
      if(typeof translateDOM==='function')translateDOM(scrollEl);
      return;
    }
    if(chkBtn)chkBtn.style.display='';
    const filtered=storeData.filter(s=>{
      const cat=s.categoryName||s.category||'其他'; // i18n-ignore
      if(storeCat!=='全部'&&cat!==storeCat)return false; // i18n-ignore
      if(storeHideDead&&storeHealthMap[s.url]?.status==='dead')return false;
      const sNorm=normalizeBookmarkUrl(s.url);
      if(storeFilter==='added'&&!added.has(sNorm))return false;
      if(storeFilter==='unadded'&&added.has(sNorm))return false;
      if(!q)return true;
      return (s.name||'').toLowerCase().includes(q)||(s.description||'').toLowerCase().includes(q)||(s.url||'').toLowerCase().includes(q);
    });
    lastFiltered=filtered;
    body.querySelector('#wsa-title').innerHTML=`${esc(q?t('store.sites.searchResults'):storeCatLabel(storeCat))}<small>${esc(t('store.sites.count',{count:filtered.length}))}</small>`;
    body.querySelector('#wsa-foot').textContent=t('store.addedFooter',{count:(store.bookmarks||[]).filter(b=>b.onDesktop).length});
    let heroHTML='';
    if(storeCat==='全部'&&!q&&storeFilter==='all'){ // i18n-ignore
      if(!storeDiscoverPicks.length)storeDiscoverPicks=pickRandomStoreSites(storeData,9);
      heroHTML=`<div class="ws-discover">
        <div class="ws-disc-hd">
          <span class="ws-disc-title">${esc(t('store.sites.todayPicks'))}</span>
          <div class="ws-disc-ctl">
            <button type="button" class="ws-disc-btn" id="wsa-disc-shuffle">${svg('rotate-cw',12)}<span>${esc(t('store.sites.shuffle'))}</span></button>
            <button type="button" class="ws-disc-btn ws-disc-nav" id="wsa-disc-prev" title="${esc(t('store.sites.scrollLeft'))}">${svg('chevron-left',14)}</button>
            <button type="button" class="ws-disc-btn ws-disc-nav" id="wsa-disc-next" title="${esc(t('store.sites.scrollRight'))}">${svg('chevron-right',14)}</button>
          </div>
        </div>
        <div class="ws-carousel" id="wsa-carousel">${storeDiscoverPicks.map(s=>{
          const isAdded=added.has(normalizeBookmarkUrl(s.url));
          const host=(()=>{try{return new URL(s.url).hostname.replace(/^www\./,'')}catch{return ''}})();
          const catLbl=s.categoryName||s.category?storeCatLabel(s.categoryName||s.category):t('store.cats.featured');
          const rawDesc=String(s.description||'').trim();
          const isMachineDesc=/^提供.*相关的软件主页、下载或应用发现服务/.test(rawDesc); // i18n-ignore
          const descTxt=(!rawDesc||isMachineDesc)?(catLbl&&host?`${catLbl} · ${host}`:(host||s.url)):rawDesc;
          return `<div class="ws-fcard" data-hurl="${esc(s.url)}" data-hname="${esc(s.name)}">
            <div class="ws-fcard-top">
              ${tileHTML(s.name,s.url)}
              <div style="min-width:0;flex:1"><b>${esc(s.name)}</b><span class="ws-fcard-cat">${esc(catLbl)}</span></div>
            </div>
            <div class="ws-fcard-desc" title="${esc(descTxt)}">${esc(descTxt)}</div>
            <div class="ws-fcard-foot">
              <span class="ws-fcard-host">${esc(host)}</span>
              <button type="button" class="act${isAdded?' added':''}" data-fact-url="${esc(s.url)}" data-fact-name="${esc(s.name)}">${esc(t(isAdded?'store.sites.open':'store.sites.get'))}</button>
            </div>
          </div>`;
        }).join('')}</div>
      </div>`;
    }
    if(!filtered.length){
      scrollEl.innerHTML=heroHTML+`<div class="wsapp-empty">${esc(t('store.sites.empty'))}</div>`;
      hydrateIcons(scrollEl);
      return;
    }
    scrollEl.innerHTML=heroHTML+`<div class="wsapp-grid" id="wsa-grid"></div><div class="wsapp-more-sentinel" style="height:24px"></div>`;
    const carouselEl=scrollEl.querySelector('#wsa-carousel');
    const discWrap=scrollEl.querySelector('.ws-discover');
    let discPaused=false;
    const getCarouselStep=()=>((carouselEl?.querySelector('.ws-fcard')?.offsetWidth)||248)+12;
    const startCarouselAuto=()=>{
      clearStoreCarouselTimer();
      if(!carouselEl)return;
      storeCarouselTimer=setInterval(()=>{
        if(!carouselEl.isConnected||!windows.has('sys:store')){clearStoreCarouselTimer();return;}
        if(discPaused||document.hidden||carouselEl.scrollWidth<=carouselEl.clientWidth+4)return;
        if(carouselEl.scrollLeft+carouselEl.clientWidth>=carouselEl.scrollWidth-8){
          carouselEl.scrollTo({left:0,behavior:'smooth'});
        }else{
          carouselEl.scrollBy({left:getCarouselStep(),behavior:'smooth'});
        }
      },3500);
    };
    if(carouselEl){
      discWrap?.addEventListener('mouseenter',()=>{discPaused=true;});
      discWrap?.addEventListener('mouseleave',()=>{discPaused=false;});
      discWrap?.addEventListener('focusin',()=>{discPaused=true;});
      discWrap?.addEventListener('focusout',()=>{discPaused=false;});
      startCarouselAuto();
    }
    scrollEl.querySelector('#wsa-disc-shuffle')?.addEventListener('click',()=>{storeDiscoverPicks=pickRandomStoreSites(storeData,9);renderList();});
    scrollEl.querySelector('#wsa-disc-prev')?.addEventListener('click',()=>{carouselEl?.scrollBy({left:-getCarouselStep(),behavior:'smooth'});startCarouselAuto();});
    scrollEl.querySelector('#wsa-disc-next')?.addEventListener('click',()=>{carouselEl?.scrollBy({left:getCarouselStep(),behavior:'smooth'});startCarouselAuto();});
    scrollEl.querySelectorAll('.ws-fcard').forEach(el=>el.onclick=e=>{if(e.target.closest('.act'))return;openWeb(el.dataset.hurl,el.dataset.hname,false,el);});
    const syncStoreActForUrl=(targetUrl)=>{
      const norm=normalizeBookmarkUrl(targetUrl);
      added.add(norm);
      scrollEl.querySelectorAll('.ws-fcard .act').forEach(b=>{
        if(normalizeBookmarkUrl(b.dataset.factUrl)===norm){b.textContent=t('store.sites.open');b.classList.add('added');}
      });
      scrollEl.querySelectorAll('.wsapp-card').forEach(c=>{
        if(normalizeBookmarkUrl(c.dataset.surl)===norm){
          const b=c.querySelector('.act');
          if(b){b.textContent=t('store.sites.open');b.classList.add('added');}
        }
      });
      body.querySelector('#wsa-foot').textContent=t('store.addedFooter',{count:(store.bookmarks||[]).filter(b=>b.onDesktop&&!b.private).length});
      if(storeFilter==='unadded'||storeFilter==='added')renderList();
    };
    scrollEl.querySelectorAll('.ws-fcard .act').forEach(btn=>btn.onclick=e=>{
      e.stopPropagation();
      const u=btn.dataset.factUrl,n=btn.dataset.factName;
      const existing=findDuplicateBookmark(u);
      if(!existing){
        store.bookmarks.push({id:'b'+Date.now()+Math.floor(Math.random()*99),title:n,url:u,onDesktop:true,addedAt:Date.now()});
        save();renderDesktop();renderDock();syncWebWindows();
        syncStoreActForUrl(u);
        toast(t('store.sites.addedToast',{name:n}));
      }else if(!existing.onDesktop&&!existing.private){
        existing.onDesktop=true;save();renderDesktop();renderDock();syncWebWindows();
        syncStoreActForUrl(u);
        toast(t('store.sites.addedToast',{name:n}));
      }else{openWeb(u,n,false,btn.closest('.ws-fcard'));}
    });
    const heroEl=scrollEl.querySelector('.ws-discover');
    if(heroEl)hydrateIcons(heroEl);
    const gridEl=scrollEl.querySelector('#wsa-grid');
    const sentinelEl=scrollEl.querySelector('.wsapp-more-sentinel');
    io=new IntersectionObserver(entries=>{
      entries.forEach(en=>{
        if(en.isIntersecting){hydrateIcons(en.target);io.unobserve(en.target)}
      });
    },{root:scrollEl,rootMargin:'180px 0px'});
    let rendered=0;
    const BATCH=90;
    const wireCard=card=>{
      const s=filtered[+card.dataset.si];if(!s)return;
      card.onclick=e=>{if(e.target.closest('.act'))return;openWeb(s.url,s.name,false,card);};
      if(s.custom){
        card.oncontextmenu=e=>{
          e.preventDefault();
          ctxMenu(e,[
            [t('store.sites.open'),()=>openWeb(s.url,s.name)],
            [t('store.sites.removeCustom'),async()=>{const r=await api.storeRemoveSite(s.url);if(r?.ok){storeData=r.catalog.sites;toast(t('store.sites.removedCustom',{name:s.name}));renderStoreApp(body,false)}}],
          ]);
        };
      }
      const btn=card.querySelector('.act');
      btn.onclick=e=>{
        e.stopPropagation();
        const existing=findDuplicateBookmark(s.url);
        if(!existing){
          store.bookmarks.push({id:'b'+Date.now()+Math.floor(Math.random()*99),title:s.name,url:s.url,onDesktop:true,addedAt:Date.now()});
          save();renderDesktop();renderDock();syncWebWindows();
          syncStoreActForUrl(s.url);
          toast(t('store.sites.addedToast',{name:s.name}));
        }else if(!existing.onDesktop&&!existing.private){
          existing.onDesktop=true;
          save();renderDesktop();renderDock();syncWebWindows();
          syncStoreActForUrl(s.url);
          toast(t('store.sites.addedToast',{name:s.name}));
        }else{
          openWeb(s.url,s.name,false,card);
        }
      };
    };
    const appendBatch=()=>{
      if(rendered>=filtered.length)return;
      const end=Math.min(filtered.length,rendered+BATCH);
      const frag=document.createElement('div');
      let html='';
      for(let i=rendered;i<end;i++){
        const s=filtered[i];
        const isAdded=added.has(normalizeBookmarkUrl(s.url));
        const h=storeHealthMap[s.url];
        const hTag=h?`<span class="wsapp-hdot ${h.status==='ok'?'ok':'dead'}">${h.status==='ok'?`${h.ms}ms`:esc(t('store.dead'))}</span>`:'';
        let host='';try{host=new URL(s.url).hostname.replace(/^www\./,'')}catch{}
        const catLbl=s.categoryName||s.category?storeCatLabel(s.categoryName||s.category):'';
        const rawDesc=String(s.description||'').trim();
        const isMachineDesc=/^提供.*相关的软件主页、下载或应用发现服务/.test(rawDesc); // i18n-ignore
        const descTxt=(!rawDesc||isMachineDesc)?(catLbl&&host?`${catLbl} · ${host}`:(host||s.url)):rawDesc;
        html+=`<div class="wsapp-card ${h?.status==='dead'?'is-dead':''}" data-si="${i}" data-surl="${esc(s.url)}">
          ${tileHTML(s.name,s.url)}
          <div class="meta">
            <div class="name"><span>${esc(s.name)}</span>${s.custom?`<span class="wsapp-cust-tag">${esc(t('store.sites.tagCustom'))}</span>`:''}${s.vpn?`<span class="vpn-tag">${esc(t('store.sites.tagVpn'))}</span>`:''}${hTag}</div>
            <div class="desc" title="${esc(descTxt)}">${esc(descTxt)}</div>
          </div>
          <button class="act ${isAdded?'added':''}" data-act="${i}">${esc(t(isAdded?'store.sites.open':'store.sites.get'))}</button>
        </div>`;
      }
      frag.innerHTML=html;
      const newCards=[...frag.children];
      newCards.forEach(c=>{gridEl.appendChild(c);wireCard(c);io.observe(c);});
      if(typeof translateDOM==='function')translateDOM(gridEl);
      rendered=end;
      if(rendered>=filtered.length&&sentinelEl)sentinelEl.remove();
    };
    appendBatch();
    if(rendered<filtered.length&&sentinelEl){
      const moreIo=new IntersectionObserver(entries=>{
        if(entries.some(en=>en.isIntersecting)){appendBatch();if(rendered>=filtered.length)moreIo.disconnect();}
      },{root:scrollEl,rootMargin:'320px 0px'});
      moreIo.observe(sentinelEl);
    }
  };
  body.querySelectorAll('.wsapp-cat').forEach(btn=>btn.onclick=()=>{
    storeView='browse';storeCat=btn.dataset.cat;
    if(storeCat==='浏览器插件'&&storeFilter!=='all'){ // i18n-ignore
      storeFilter='all';
      body.querySelectorAll('#wsa-tabs button').forEach(b=>b.classList.toggle('on',b.dataset.f==='all'));
    }
    body.querySelectorAll('.wsapp-cat').forEach(b=>b.classList.toggle('on',b===btn));
    body.querySelector('#wsa-mgr-btn').classList.remove('on');
    scrollEl.scrollTop=0;
    renderList();
  });
  body.querySelector('#wsa-mgr-btn').onclick=e=>{
    storeView='manage';
    body.querySelectorAll('.wsapp-cat').forEach(b=>b.classList.remove('on'));
    e.currentTarget.classList.add('on');
    scrollEl.scrollTop=0;
    renderManage();
  };
  if(chkBtn)chkBtn.onclick=()=>{
    const urls=lastFiltered.map(s=>s.url);
    runHealthCheck(urls);
  };
  body.querySelectorAll('#wsa-tabs button').forEach(btn=>btn.onclick=()=>{
    storeFilter=btn.dataset.f;
    body.querySelectorAll('#wsa-tabs button').forEach(b=>b.classList.toggle('on',b===btn));
    renderList();
  });
  qInp.oninput=()=>{
    storeQuery=qInp.value;
    storeView='browse';
    body.querySelector('#wsa-mgr-btn').classList.remove('on');
    qWrap.classList.toggle('hasval',!!storeQuery.trim());
    scrollEl.scrollTop=0;
    renderList();
  };
  qClr.onclick=()=>{qInp.value='';storeQuery='';qWrap.classList.remove('hasval');qInp.focus();renderList()};
  renderList();
  if(typeof translateDOM==='function')translateDOM(body);
}
document.querySelectorAll('.overlay').forEach(o=>o.addEventListener('click',e=>{
  if(e.target.closest('.lpitem,.card,.cat,.lg-search,.clr,input,h2,.lp-cats,.lp-acts,.lp-editbar,.lp-privbar,.lp-diagbar,.lp-pill,.lp-act-btn,#ctx,.modal'))return;
  if($('#ctx')?.classList.contains('open')||document.querySelector('.modal.open'))return;
  if(window._ctxClosedAt&&Date.now()-window._ctxClosedAt<320)return;
  if(o.id==='launchpad'&&(Date.now()<lpSuppressOverlayClickUntil||lpDragMoved))return;
  if(o.id==='launchpad'&&lpEditMode){setLpEditMode(false);return}
  showOverlay(null);
}));
function wireGlassSearch(inputSel,clrSel,onChange){
  const inp=$(inputSel),clr=$(clrSel),wrap=inp.closest('.lg-search');
  const sync=()=>{wrap.classList.toggle('hasval',!!inp.value.trim());onChange(inp.value.trim())};
  inp.addEventListener('input',sync);
  clr.addEventListener('click',e=>{e.stopPropagation();inp.value='';inp.focus();sync()});
}
wireGlassSearch('#lp-search','#lp-clr',q=>renderLaunchpad(q));
(() => {
  let gxRaf=0,lastE=null,cachedEl=null,cachedRect=null;
  document.addEventListener('pointermove',e=>{
    lastE=e;
    if(gxRaf)return;
    gxRaf=requestAnimationFrame(()=>{
      gxRaf=0;
      const ev=lastE;if(!ev)return;
      const t=ev.target?.closest?.('#dock,.sitepill,.card,.wcard');
      if(!t){cachedEl=null;cachedRect=null;return;}
      if(t!==cachedEl){cachedEl=t;cachedRect=t.getBoundingClientRect();}
      const r=cachedRect;
      t.style.setProperty('--gx',(ev.clientX-r.left)+'px');
      t.style.setProperty('--gy',(ev.clientY-r.top)+'px');
    });
  },{passive:true});
  window.addEventListener('resize',()=>{cachedEl=null;cachedRect=null;});
})();

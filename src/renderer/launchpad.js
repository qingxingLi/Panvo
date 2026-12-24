// Launchpad & bookmark manager
const LP_SMART_CATS=['效率与办公','AI 与开发','影音娱乐','搜索与资讯','购物与生活','云盘与工具','其他'];
const LP_CAT_RULES=[
  {cat:'AI 与开发',re:/github|gitlab|gitee|stackoverflow|deepseek|chatgpt|openai|claude|gemini|perplexity|hugging|vercel|cloudflare|npmjs|docker|codepen|juejin|csdn|v2ex|leetcode|cursor|kimi|doubao|tongyi|qwen|poe|midjourney|开发者|编程|代码|ai\b|gpt/i},
  {cat:'效率与办公',re:/wps|kdocs|金山文档|notion|feishu|lark|dingtalk|腾讯文档|docs\.qq|shimo|yuque|语雀|gitmind|xmind|processon|figma|canva|trello|linear|jira|asana|slack|mail|gmail|outlook|163\.com\/mail|qq\.com\/.*mail|office|excel|word|calendar|todo|思维导图|文档|办公|邮箱|翻译|youdao|fanyi|deepl/i},
  {cat:'影音娱乐',re:/bilibili|哔哩哔哩|douyin|抖音|tiktok|youtube|youtu\.be|netflix|iqiyi|youku|v\.qq|mango|music|qq音乐|kugou|酷狗|163\.com\/#?\/?music|spotify|apple\.com\/music|twitch|huya|douyu|steam|epicgames|pokemon|宝可梦|moyu|摸鱼|game|游戏|电影|动漫|音乐|视频/i},
  {cat:'搜索与资讯',re:/google\.|bing\.|baidu\.|yandex\.|duckduckgo|sogou|zhihu|知乎|weibo|微博|xiaohongshu|小红书|reddit|twitter|x\.com|news|36kr|sspai|少数派|ithome|hackernews|wikipedia|维基|百科|搜索|资讯/i},
  {cat:'购物与生活',re:/taobao|淘宝|tmall|天猫|jd\.com|京东|pinduoduo|拼多多|amazon|ebay|meituan|美团|dianping|大众点评|ctrip|携程|12306|fliggy|airbnb|booking|smzdm|值得买|ele\.me|饿了么|购物|商城|旅游|外卖/i},
  {cat:'云盘与工具',re:/jianguoyun|坚果云|drive\.google|pan\.baidu|alipan|aliyundrive|quark|115\.com|dropbox|onedrive|icloud|nas|fnos|飞牛|synology|群晖|openlist|alist|192\.168\.|10\.0\.|localhost|127\.0\.|speedtest|tinyjpg|iloveimg|pdf|tool|网盘|云盘|云端硬盘|工具/i},
];
let lpCat='__all__',lpEditMode=false,lpSelected=new Set(),lpPrivacyUnlocked=false,lpPendingImport=null,lpDragMoved=false;
let lpHealthMap={},lpChecking=false,lpDiagMsg='',lpDiagDeadIds=[];

function lpCustomCats(){
  if(!store)return [];
  if(!Array.isArray(store.settings.customCategories))store.settings.customCategories=[];
  return store.settings.customCategories;
}
let _storeHostCatMap=null,_storeHostCatLen=-1;
function getStoreHostCat(url){
  if(!Array.isArray(storeData)||!url)return '';
  if(!_storeHostCatMap||_storeHostCatLen!==storeData.length){
    _storeHostCatMap=new Map();_storeHostCatLen=storeData.length;
    storeData.forEach(s=>{const h=s?.url?hostKeyOf(s.url):'';if(h&&s.categoryName&&!_storeHostCatMap.has(h))_storeHostCatMap.set(h,s.categoryName)});
  }
  const h=hostKeyOf(url);
  return h?(_storeHostCatMap.get(h)||''):'';
}
function smartClassifyBookmark(b){
  const text=`${b?.title||''} ${b?.url||''}`;
  for(const r of LP_CAT_RULES){if(r.re.test(text))return r.cat}
  const cn=getStoreHostCat(b?.url);
  if(cn){
    if(/AI|开发|编程|设计|代码/i.test(cn))return 'AI 与开发';
    if(/办公|效率|文档|学习|翻译/i.test(cn))return '效率与办公';
    if(/影音|视频|音乐|娱乐|游戏|动漫/i.test(cn))return '影音娱乐';
    if(/搜索|资讯|社区|新闻|阅读/i.test(cn))return '搜索与资讯';
    if(/购物|生活|出行|电商/i.test(cn))return '购物与生活';
    if(/云盘|网盘|工具|存储|NAS/i.test(cn))return '云盘与工具';
  }
  return '其他';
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
  if(!n||n==='全部'||n==='系统应用'||n==='隐私空间'||LP_SMART_CATS.includes(n))return n;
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
    $('#pin-title').textContent='设置隐私空间密码';
    $('#pin-desc').textContent='首次使用隐私分组，请设置访问密码（本地加密存储）。';
    oldIn.style.display='none';p1.placeholder='请输入新密码（至少 4 位）';p2.style.display='block';
  }else if(mode==='reset'){
    $('#pin-title').textContent='重设隐私空间密码';
    $('#pin-desc').textContent='本机身份验证已通过，请设置新的隐私空间密码（原有隐私书签已保留）。';
    oldIn.style.display='none';p1.placeholder='请输入新密码（至少 4 位）';p2.style.display='block';
  }else if(mode==='change'){
    $('#pin-title').textContent='修改隐私空间密码';
    $('#pin-desc').textContent='验证当前密码后即可设置新密码。';
    oldIn.style.display='block';p1.placeholder='请输入新密码（至少 4 位）';p2.style.display='block';
  }else{
    $('#pin-title').textContent='输入隐私空间密码';
    $('#pin-desc').textContent='隐私分组受密码保护，请输入密码以查看内容。';
    oldIn.style.display='none';p1.placeholder='请输入隐私密码';p2.style.display='none';
  }
  openModal('#pinmodal');
  setTimeout(()=>(mode==='change'?oldIn:p1).focus(),60);
}
async function submitPinModal(){
  const oldVal=$('#pin-old').value,v1=$('#pin-in').value,v2=$('#pin-in2').value,err=$('#pin-err');
  if(pinModalMode==='setup'||pinModalMode==='reset'){
    if(v1.length<4){err.textContent='密码长度至少需要 4 位';return}
    if(v1!==v2){err.textContent='两次输入的密码不一致';return}
    store.settings.privacyPinHash=await sha256Hex(v1);
    await save();lpPrivacyUnlocked=true;closeModal('#pinmodal');
    toast(pinModalMode==='reset'?'隐私空间密码已重设':'隐私空间密码已设置');
    pinModalCb&&pinModalCb();
  }else if(pinModalMode==='change'){
    const oldH=await sha256Hex(oldVal);
    if(oldH!==store.settings.privacyPinHash){err.textContent='当前密码不正确';return}
    if(v1.length<4){err.textContent='新密码长度至少需要 4 位';return}
    if(v1!==v2){err.textContent='两次输入的新密码不一致';return}
    store.settings.privacyPinHash=await sha256Hex(v1);
    await save();closeModal('#pinmodal');
    toast('隐私空间密码已更新');
    pinModalCb&&pinModalCb();
  }else{
    const h=await sha256Hex(v1);
    if(h!==store.settings.privacyPinHash){err.textContent='密码不正确，请重试';$('#pin-in').select();return}
    lpPrivacyUnlocked=true;closeModal('#pinmodal');
    pinModalCb&&pinModalCb();
  }
}
function ensurePrivacyPin(onReady){
  if(store?.settings?.privacyPinHash){onReady();return}
  openPinModal('setup',onReady);
}
let catModalCb=null;
function openCatModal(title,initialVal,cb){
  $('#catm-title').textContent=title||'新建自定义分组';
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
  $('#lp-sel-info').textContent=`已选 ${cnt} 项`;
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
      toast(`已将 ${list.length} 个网站移入隐私空间，并清除对应历史记录`);
    });
    return;
  }
  const dest=targetCat==='__smart__'?'':ensureCustomCat(targetCat);
  list.forEach(b=>{b.private=false;b.category=dest});
  save();lpSelected.clear();updateLpEditBar();
  renderLaunchpad($('#lp-search')?.value.trim()||'',true);
  toast(dest?`已移至「${dest}」分组`:'已恢复为系统智能分类');
}
function trashBookmarks(ids){
  const set=new Set(ids);
  const removed=store.bookmarks.filter(b=>set.has(b.id));
  if(!removed.length)return;
  removed.forEach(b=>{
    store.trash.unshift(b);
    store.dockPins=(store.dockPins||[]).filter(x=>x!==b.id);
    if(store.gridLayout)delete store.gridLayout['b:'+b.id];
  });
  store.bookmarks=store.bookmarks.filter(b=>!set.has(b.id));
  ids.forEach(id=>lpSelected.delete(id));
  if(typeof reflowDesktopIcons==='function')reflowDesktopIcons();
  save();renderDesktop();renderDock();updateLpEditBar();
  if(windows.has('sys:trash'))fillSystem('trash');
  renderLaunchpad($('#lp-search')?.value.trim()||'',true);
  toast(removed.length===1?`「${removed[0].title}」已移入回收站`:`已将 ${removed.length} 个网站移入回收站`);
}
function buildMoveCategoryMenuItems(ids,curCat){
  const customs=lpCustomCats();
  const items=[
    ...LP_SMART_CATS.map(c=>[`${curCat===c?'✓ ':''}${c}`,()=>moveBookmarksToCategory(ids,c),'layers']),
    ...(customs.length?['-',...customs.map(c=>[`${curCat===c?'✓ ':''}${c}`,()=>moveBookmarksToCategory(ids,c),'layers'])]:[]),
    '-',
    ['新建自定义分组…',()=>openCatModal('新建自定义分组','',name=>{
      const n=name.trim();if(!n)return;
      ensureCustomCat(n);moveBookmarksToCategory(ids,n);
    }),'folder-plus'],
    ['恢复系统智能分类',()=>moveBookmarksToCategory(ids,'__smart__'),'rotate-ccw'],
    ['移入隐私空间',()=>moveBookmarksToCategory(ids,'__private__'),'lock'],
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
  const modeLabel=keepFolders?'保持原有分组':'系统智能分组';
  toast(`已导入 ${added} 个书签（${modeLabel}${skipped?`，跳过 ${skipped} 个重复`:''}）`);
}
function updateLpDiagBar(){
  const bar=$('#lp-diagbar');if(!bar)return;
  bar.classList.toggle('show',!!lpDiagMsg);
  if(lpDiagMsg)$('#lp-diag-text').textContent=lpDiagMsg;
  const selBtn=$('#lp-diag-sel');
  if(selBtn)selBtn.style.display=lpDiagDeadIds.length?'inline-block':'none';
}
async function runLaunchpadHealthCheck(){
  if(lpChecking){toast('正在检测中，请稍候…');return}
  const targets=store.bookmarks.filter(b=>(!b.private||lpPrivacyUnlocked)&&/^https?:\/\/[^/\s]+/i.test(String(b.url||'').trim()));
  if(!targets.length){toast('当前没有可检测的有效网址书签');return}
  lpChecking=true;lpDiagMsg='';lpDiagDeadIds=[];updateLpDiagBar();
  const btn=$('#lp-check');
  if(btn)btn.innerHTML=`${svg('rotate-cw',14)}<span>检测中 0/${targets.length}…</span>`;
  try{
    const urls=[...new Set(targets.map(b=>b.url))];
    const res=await api.storeCheckHealth(urls);
    if(!res?.ok){toast(res?.error||'检测失败：无法连接检测服务');return}
    const map=res.health||{};
    Object.assign(lpHealthMap,map);
    const dead=targets.filter(b=>lpHealthMap[b.url]?.status==='dead');
    lpDiagDeadIds=dead.map(b=>b.id);
    lpDiagMsg=dead.length?`检测完成（共 ${targets.length} 个）：发现 ${dead.length} 个疑似失效网站`:`检测完成（共 ${targets.length} 个）：全部网站均可正常访问`;
    updateLpDiagBar();
    renderLaunchpad($('#lp-search')?.value.trim()||'',true);
    toast(lpDiagMsg);
  }catch(err){
    toast('检测失败：'+(err?.message||'网络异常'));
  }finally{
    lpChecking=false;
    if(btn)btn.innerHTML=`${svg('shield',14)}<span>检测</span>`;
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
    lpDiagMsg='';lpDiagDeadIds=[];updateLpDiagBar();
    toast('未发现重复书签或空占位书签');
    return;
  }
  lpCat='__all__';
  lpSelected=new Set(dupIds);
  lpDiagDeadIds=[];
  lpDiagMsg=`发现 ${dupIds.length} 个重复或无效占位书签，已在编辑模式中自动勾选，可直接点「移入回收站」清理`;
  setLpEditMode(true);
  updateLpDiagBar();
  toast(`已自动勾选 ${dupIds.length} 个重复/无效书签`);
}
async function handleImportHtmlBookmarks(){
  const res=await api.importHtmlBookmarks();
  if(!res||res.canceled)return;
  if(!res.ok){toast('导入失败：'+(res.error||'无法读取文件'));return}
  if(!res.items?.length){toast('未在 HTML 文件中解析到有效书签');return}
  if(res.folders&&res.folders.length>0){
    lpPendingImport=res;
    $('#imp-desc').textContent=`从「${res.fileName}」解析到 ${res.items.length} 个书签，包含 ${res.folders.length} 个原有分组：`;
    $('#imp-folders').innerHTML=res.folders.slice(0,24).map(f=>`<span style="padding:3px 10px;border-radius:999px;background:var(--fill);font-size:12px;color:var(--ink)">${esc(f)}</span>`).join('')+(res.folders.length>24?`<span style="font-size:12px;color:var(--muted);padding:3px 4px">等 ${res.folders.length} 个分组</span>`:'');
    openModal('#importmodal');
  }else{
    applyImportedBookmarks(res,false);
  }
}
async function handleExportHtmlBookmarks(){
  const groupMap=new Map();
  const visible=store.bookmarks.filter(b=>!b.private||lpPrivacyUnlocked);
  visible.forEach(b=>{
    const cat=b.private?'隐私空间':getBookmarkCategory(b);
    if(!groupMap.has(cat))groupMap.set(cat,[]);
    groupMap.get(cat).push({title:b.title,url:b.url});
  });
  const groups=[...groupMap.entries()].map(([name,items])=>({name,items}));
  if(!groups.length){toast('当前没有可导出的书签');return}
  const res=await api.exportHtmlBookmarks({groups});
  if(res?.ok)toast(`已导出 ${res.count} 个书签为 HTML 文件`);
  else if(res&&!res.canceled)toast('导出失败：'+(res.error||'未知错误'));
}
function renderLaunchpadCats(){
  const box=$('#lp-cats');if(!box)return;
  const pubBms=store.bookmarks.filter(b=>!b.private);
  const privCnt=store.bookmarks.filter(b=>b.private).length;
  const counts=new Map();
  pubBms.forEach(b=>{const c=getBookmarkCategory(b);counts.set(c,(counts.get(c)||0)+1)});
  const customs=lpCustomCats();
  const pills=[];
  pills.push({id:'__all__',label:'全部',cnt:6+pubBms.length,droppable:false});
  pills.push({id:'__sys__',label:'系统应用',cnt:6,droppable:false});
  LP_SMART_CATS.forEach(c=>pills.push({id:c,label:c,cnt:counts.get(c)||0,droppable:true}));
  if(customs.length){
    pills.push({sep:true});
    customs.forEach(c=>pills.push({id:c,label:c,cnt:counts.get(c)||0,droppable:true,custom:true}));
  }
  pills.push({sep:true});
  pills.push({id:'__private__',label:'隐私空间',cnt:lpPrivacyUnlocked?privCnt:null,droppable:true,priv:true});

  const catsSig=[pubBms.length,privCnt,lpPrivacyUnlocked?1:0,customs.join(','),LP_SMART_CATS.map(c=>counts.get(c)||0).join(','),customs.map(c=>counts.get(c)||0).join(',')].join('#');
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
          ['重命名分组…',()=>openCatModal('重命名分组',cid,newName=>{
            const nn=newName.trim();if(!nn||nn===cid)return;
            if(LP_SMART_CATS.includes(nn)||nn==='全部'||nn==='系统应用'||nn==='隐私空间'){toast('该名称为系统保留分组名');return}
            const list=lpCustomCats();
            const idx=list.indexOf(cid);if(idx>=0)list[idx]=nn;
            store.bookmarks.forEach(b=>{if(b.category===cid)b.category=nn});
            if(lpCat===cid)lpCat=nn;
            save();renderLaunchpad($('#lp-search')?.value.trim()||'',true);
            toast(`已重命名为「${nn}」`);
          }),'pencil'],
          ['删除此分组（保留书签）',()=>confirmDlg('删除自定义分组',`删除分组「${cid}」后，该分组内的网站将自动归回系统智能分类，不会删除书签。`,()=>{
            store.settings.customCategories=lpCustomCats().filter(x=>x!==cid);
            store.bookmarks.forEach(b=>{if(b.category===cid)b.category=''});
            if(lpCat===cid)lpCat='__all__';
            save();renderLaunchpad($('#lp-search')?.value.trim()||'',true);
            toast(`已删除分组「${cid}」`);
          }),'trash-2']
        ]);
      };
    }
  });
}
function attachLaunchpadItemDrag(el,b){
  el.addEventListener('pointerdown',e=>{
    if(e.button!==0||e.target.closest('.lp-del,.lp-chk'))return;
    const sx=e.clientX,sy=e.clientY;
    let canDrag=lpEditMode,active=false,ghost=null,overItem=null,dropAfter=false,overCat=null;
    const pressT=lpEditMode?null:setTimeout(()=>{
      canDrag=true;lpDragMoved=true;
      setLpEditMode(true);
      toast('已进入启动台编辑模式：可多选、拖动排序或拖至上方分类标签');
      setTimeout(()=>{if(!active)lpDragMoved=false},260);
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
        setTimeout(()=>lpDragMoved=false,60);
      }
    };
    addEventListener('pointermove',move);
    addEventListener('pointerup',up);
    addEventListener('pointercancel',up);
  });
}
let lpSettleTimer=null;
function showOverlay(id){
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
      openingEl.querySelector('input')?.focus({preventScroll:true});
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
      emp.innerHTML=`${svg(lpCat==='__private__'?'lock':'search',28)}<span>${lpCat==='__private__'?'隐私空间暂无网站，可右键网站或拖动图标到「隐私空间」加入':'该分类下暂无匹配的网站'}</span>`;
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
  const g=$('#lp-grid');
  const kw=(q||'').trim().toLowerCase();
  const baseSig=[lpPrivacyUnlocked?1:0,Object.values(lpHealthMap).map(x=>x.status).join(''),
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
  const sys=[['Panvo 商店','store',()=>{showOverlay(null);openSystem('store')}],
             ['小组件库','layout-panel-left',()=>{showOverlay(null);openSystem('widgets')}],
             ['设置','settings',()=>{showOverlay(null);openSystem('settings')}],
             ['历史记录','history',()=>{showOverlay(null);openSystem('history')}],
             ['下载','download',()=>{showOverlay(null);openSystem('downloads')}],
             ['回收站','trash-2',()=>{showOverlay(null);openSystem('trash')}]];
  sys.forEach(([title,icon,fn])=>{
    const el=document.createElement('div');
    el.className='lpitem';
    el.dataset.lpSys='1';
    el.dataset.lpSearch=title.toLowerCase();
    el.innerHTML=`${tileHTML(title,null,icon)}<span>${title}</span>`;
    el.onclick=()=>{if(lpEditMode)return;fn()};
    frag.appendChild(el);
  });
  const bms=lpPrivacyUnlocked?store.bookmarks:store.bookmarks.filter(b=>!b.private);
  bms.forEach(b=>{
    const isSel=lpSelected.has(b.id);
    const hst=lpHealthMap[b.url];
    const isDead=hst?.status==='dead';
    const hBadge=hst?(isDead?`<span class="lp-hbadge dead" title="疑似失效">失效</span>`:`<span class="lp-hbadge ok" title="可访问 (${hst.ms||0}ms)"></span>`):'';
    const el=document.createElement('div');
    el.className='lpitem is-bm'+(isSel?' sel':'')+(isDead?' is-dead':'');
    el.dataset.bid=b.id;
    el.dataset.burl=b.url||'';
    el.dataset.lpCat=b.private?'__private__':getBookmarkCategory(b);
    el.dataset.lpSearch=((b.title||'')+' '+(b.url||'')).toLowerCase();
    el.innerHTML=`
      <button type="button" class="lp-del" title="移入回收站">${svg('minus',12)}</button>
      <button type="button" class="lp-chk" title="选择">${svg('check',12)}</button>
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
        ['更换图标…',()=>openIconPicker(b),'image'],
        ['编辑',()=>editBookmark(b),'pencil'],
        ['更换分组',buildMoveCategoryMenuItems([b.id],curCat),'layers'],
        ...(!b.private?[['多开账号容器',buildProfileMenuItems(b.url,b.title),'users']]:[]),
        '-',
        [b.onDesktop?'从桌面移除':'添加到桌面',()=>{
          if(b.private&&!b.onDesktop){toast('隐私分组内的网站无法直接放到桌面，请先移出隐私分组');return}
          b.onDesktop=!b.onDesktop;
          if(!b.onDesktop&&store.gridLayout)delete store.gridLayout['b:'+b.id];
          if(typeof reflowDesktopIcons==='function')reflowDesktopIcons();
          save();renderDesktop();toast(b.onDesktop?`「${b.title}」已添加到桌面`:`「${b.title}」已从桌面移除`);
        },'monitor'],
        [inDock?'从程序坞移除':'添加到程序坞',()=>{
          if(b.private&&!inDock){toast('隐私分组内的网站无法固定到程序坞，请先移出隐私分组');return}
          if(inDock)store.dockPins=store.dockPins.filter(x=>x!==b.id);
          else store.dockPins.push(b.id);
          save();renderDock();toast(inDock?`「${b.title}」已从程序坞移除`:`「${b.title}」已固定到程序坞`);
        },'pin'],
        [b.private?'移出隐私分组':'添加到隐私分组',()=>{
          if(b.private){
            b.private=false;save();renderLaunchpad($('#lp-search')?.value.trim()||'',true);
            toast(`「${b.title}」已移出隐私分组`);
          }else{
            moveBookmarksToCategory([b.id],'__private__');
          }
        },b.private?'unlock':'lock'],
        '-',
        ['移入回收站',()=>trashBookmarks([b.id]),'trash-2']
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
    chk.innerHTML=`${svg('shield',14)}<span>检测</span>`;
    chk.onclick=e=>{
      e.stopPropagation();
      const hasBadges=Object.keys(lpHealthMap).length>0||!!lpDiagMsg;
      ctxMenu(e,[
        ['检测网站有效性',()=>runLaunchpadHealthCheck(),'globe',{enabled:!lpChecking}],
        ['扫描重复书签',()=>scanLaunchpadDuplicates(),'copy'],
        ...(hasBadges?['-',['清除检测状态',()=>{lpHealthMap={};lpDiagMsg='';lpDiagDeadIds=[];updateLpDiagBar();renderLaunchpad($('#lp-search')?.value.trim()||'',true);toast('已清除检测状态')},'rotate-ccw']]:[])
      ]);
    };
  }
  $('#lp-diag-sel').onclick=e=>{
    e.stopPropagation();
    if(!lpDiagDeadIds.length)return;
    lpCat='__all__';
    lpSelected=new Set(lpDiagDeadIds.filter(id=>store.bookmarks.some(b=>b.id===id)));
    setLpEditMode(true);
    toast(`已选中 ${lpSelected.size} 个疑似失效网站`);
  };
  $('#lp-diag-clear').onclick=e=>{
    e.stopPropagation();
    lpHealthMap={};lpDiagMsg='';lpDiagDeadIds=[];updateLpDiagBar();
    renderLaunchpad($('#lp-search')?.value.trim()||'',true);
  };
  if(imp){imp.innerHTML=`${svg('download',14)}<span>导入</span>`;imp.onclick=e=>{e.stopPropagation();handleImportHtmlBookmarks()}}
  if(exp){exp.innerHTML=`${svg('upload',14)}<span>导出</span>`;exp.onclick=e=>{e.stopPropagation();handleExportHtmlBookmarks()}}
  if(eb){eb.innerHTML=`${svg('sliders-horizontal',14)}<span>编辑</span>`;eb.onclick=e=>{e.stopPropagation();setLpEditMode(!lpEditMode)}}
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
    confirmDlg('批量移入回收站',`将选中的 ${ids.length} 个网站移入回收站？`,()=>trashBookmarks(ids));
  };
  $('#lp-edit-done').onclick=e=>{e.stopPropagation();setLpEditMode(false)};
  $('#lp-priv-lock').onclick=e=>{
    e.stopPropagation();lpPrivacyUnlocked=false;lpCat='__all__';
    renderLaunchpad($('#lp-search')?.value.trim()||'',true);
    toast('隐私空间已锁定');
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
    const res=await api.authSystemPrivacy('验证本机机主身份以重置 Panvo 隐私空间密码');
    if(res?.ok){
      const cb=pinModalCb;
      openPinModal('reset',cb);
    }else if(!res?.canceled){
      err.textContent=res?.error||'系统身份验证未通过，可重试或选择清空重置';
    }
  };
  $('#pin-rec-wipe').onclick=()=>{
    closeModal('#pinmodal');
    confirmDlg('清空并重置隐私空间','将永久移除隐私空间内的所有网站并清除旧密码（其他普通书签不受影响）。确定继续吗？',async()=>{
      store.bookmarks=store.bookmarks.filter(b=>!b.private);
      delete store.settings.privacyPinHash;
      lpPrivacyUnlocked=false;
      if(lpCat==='__private__')lpCat='__all__';
      await save();
      renderLaunchpad($('#lp-search')?.value.trim()||'',true);
      toast('已清空隐私空间并重置密码');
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
  '全部':'sparkles','浏览器插件':'puzzle','搜索门户':'search','视频':'play-circle','音乐':'music',
  '社交':'users','购物':'store','新闻资讯':'file-text','生活服务':'sun','旅行出行':'globe',
  '学习教育':'book-open','办公效率':'clipboard-check','在线工具':'sliders-horizontal',
  'AI工具':'bot','开发':'code-2','设计':'palette','游戏':'zap','财经':'layers','健康':'shield','资源下载':'download'
};
function pickRandomStoreSites(list,count=8){
  const pool=(Array.isArray(list)?list:[]).filter(s=>s&&s.url&&s.name);
  const arr=pool.slice();
  for(let i=arr.length-1;i>0;i--){const j=Math.floor(Math.random()*(i+1));[arr[i],arr[j]]=[arr[j],arr[i]];}
  return arr.slice(0,Math.min(count,arr.length));
}
const EXT_STORE_CATS_FALLBACK=[
  {id:'all',label:'全部',icon:'layout-grid'},
  {id:'featured',label:'精选推荐',icon:'sparkles'},
  {id:'ai',label:'AI 与侧边栏',icon:'bot'},
  {id:'translate',label:'翻译与阅读',icon:'languages'},
  {id:'privacy',label:'隐私与净化',icon:'shield'},
  {id:'productivity',label:'效率与工具',icon:'zap'},
  {id:'devtools',label:'开发者工具',icon:'code-2'},
  {id:'appearance',label:'外观与脚本',icon:'moon'},
];
api.onStoreHealthProgress?.(({done,total,url,result})=>{
  if(url&&result){
    storeHealthMap[url]=result;
    if(lpChecking)lpHealthMap[url]=result;
  }
  if(lpChecking){
    const lbtn=$('#lp-check');
    if(lbtn)lbtn.innerHTML=`${svg('rotate-cw',14)}<span>检测中 ${done}/${total}…</span>`;
    const g=$('#lp-grid');
    if(g&&url&&result){
      g.querySelectorAll(`.lpitem.is-bm[data-burl="${CSS.escape(url)}"]`).forEach(el=>{
        const dead=result.status==='dead';
        el.classList.toggle('is-dead',dead);
        let hb=el.querySelector('.lp-hbadge');
        if(!hb){hb=document.createElement('span');el.appendChild(hb)}
        hb.className='lp-hbadge '+(dead?'dead':'ok');
        hb.textContent=dead?'失效':'';
        hb.title=dead?'疑似失效':`可访问 (${result.ms||0}ms)`;
      });
    }
  }
  const W=windows.get('sys:store');if(!W)return;
  const btn=W.el.querySelector('#wsa-chk-btn');
  if(btn)btn.textContent=`检测中 ${done}/${total}…`;
  const card=W.el.querySelector(`.wsapp-card[data-surl="${CSS.escape(url)}"]`);
  if(card&&result){
    card.classList.toggle('is-dead',result.status==='dead');
    let hEl=card.querySelector('.wsapp-hdot');
    if(!hEl){hEl=document.createElement('span');card.querySelector('.name')?.appendChild(hEl);}
    hEl.className='wsapp-hdot '+(result.status==='ok'?'ok':'dead');
    hEl.textContent=result.status==='ok'?`${result.ms}ms`:'失效';
  }
});
async function renderStoreApp(body,forceReload=false){
  if(!storeData||forceReload){
    if(!storeData)body.innerHTML='<div class="wsapp-empty">正在加载 Panvo 商店目录…</div>';
    const d=await api.storeData().catch(()=>({sites:[],health:{}}));
    storeData=d.sites||[];
    rebuildKnownSubdomainSets(storeData);
    storeHealthMap=d.health||{};
    storeFeedUrl=d.feedUrl||'';
    storeHideDead=!!d.hideDeadSites;
  }
  if(storeCat==='开源插件')storeCat='浏览器插件';
  const [extCatalogRaw,extCatsRaw,installedExtsRaw]=await Promise.all([
    api.listExtCatalog?.().catch(()=>[]),
    api.listExtCategories?.().catch(()=>[]),
    api.listExtensions?.().catch(()=>[]),
  ]);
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
  storeData.forEach(s=>{const c=s.categoryName||s.category||'其他';catCounts.set(c,(catCounts.get(c)||0)+1)});
  const cats=[['全部',storeData.length],['浏览器插件',extCatalog.length],...catCounts.entries()];
  const addedUrls=()=>new Set((store.bookmarks||[]).filter(b=>b.onDesktop&&!b.private).map(b=>normalizeBookmarkUrl(b.url)));
  body.innerHTML=`
    <div class="wsapp">
      <div class="wsapp-side">
        <div class="wsapp-search ${storeQuery?'hasval':''}">
          ${svg('search',14)}
          <input id="wsa-q" placeholder="搜索 ${storeData.length}+ 网站…" value="${esc(storeQuery)}">
          <button class="ws-clr" id="wsa-clr" title="清除">×</button>
        </div>
        <div class="wsapp-cats" id="wsa-cats">
          ${cats.map(([c,n])=>`<button class="wsapp-cat ${storeView==='browse'&&c===storeCat?'on':''}" data-cat="${esc(c)}"><span class="wsapp-cat-ic">${svg(STORE_CAT_ICONS[c]||'globe',14)}</span><span class="wsapp-cat-lbl">${esc(c)}</span><span class="cnt">${n}</span></button>`).join('')}
        </div>
        <div class="wsapp-foot">
          <button class="wsapp-mgr-btn ${storeView==='manage'?'on':''}" id="wsa-mgr-btn">${svg('sliders-horizontal',14)}<span>商店管理</span></button>
          <div id="wsa-foot" style="padding:0 6px">已添加 ${(store.bookmarks||[]).filter(b=>b.onDesktop).length} 个网站到桌面</div>
        </div>
      </div>
      <div class="wsapp-main">
        <div class="wsapp-hd">
          <h3 id="wsa-title">${esc(storeView==='manage'?'商店管理':storeCat)}<small id="wsa-cnt"></small></h3>
          <div style="display:flex;align-items:center;gap:8px" id="wsa-hd-right">
            <button class="wsapp-chk-btn" id="wsa-chk-btn" ${storeChecking?'disabled':''}>${svg('check',13)}<span>${storeChecking?'检测中…':'检测可用性'}</span></button>
            <div class="wsapp-tabs" id="wsa-tabs">
              <button data-f="all" class="${storeFilter==='all'?'on':''}">全部</button>
              <button data-f="unadded" class="${storeFilter==='unadded'?'on':''}">未添加</button>
              <button data-f="added" class="${storeFilter==='added'?'on':''}">已添加</button>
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
    if(chkBtn){chkBtn.disabled=true;chkBtn.textContent=`检测中 0/${urls.length}…`}
    const res=await api.storeCheckHealth(urls).catch(()=>({ok:false}));
    storeChecking=false;
    if(!res?.ok){toast(res?.error||'检测失败：网络或服务异常');if(windows.has('sys:store'))renderStoreApp(body,false);return}
    if(res.health)storeHealthMap=res.health;
    const okCnt=urls.filter(u=>storeHealthMap[u]?.status==='ok').length;
    const deadCnt=urls.filter(u=>storeHealthMap[u]?.status==='dead').length;
    toast(`检测完成：${okCnt} 个可访问，${deadCnt} 个疑似失效`);
    if(windows.has('sys:store'))renderStoreApp(body,false);
  };
  const renderManage=()=>{
    clearStoreCarouselTimer();
    if(io){io.disconnect();io=null}
    hdRight.style.display='none';
    body.querySelector('#wsa-title').innerHTML='商店管理';
    const vals=Object.values(storeHealthMap||{});
    const okN=vals.filter(v=>v?.status==='ok').length,deadN=vals.filter(v=>v?.status==='dead').length;
    const canChkCat=storeCat&&storeCat!=='全部'&&storeCat!=='浏览器插件';
    const statText=vals.length?`可用 ${okN} · 失效 ${deadN}`:'未检测';
    scrollEl.innerHTML=`<div class="wsapp-mgr">
      <div class="set-sec">网站可用性</div>
      <div class="wsapp-mgroup">
        <div class="wsapp-mrow-item">
          <div class="wsapp-mlbl"><span>连通性检测</span><span class="wsapp-mstat">${statText}</span></div>
          <div class="wsapp-macts">
            ${canChkCat?`<button class="wsapp-mbtn" id="wsm-chk-cat" ${storeChecking?'disabled':''}>检测「${esc(storeCat)}」</button>`:''}
            <button class="wsapp-mbtn pri" id="wsm-chk-all" ${storeChecking?'disabled':''}>检测全部 (${storeData.length})</button>
            ${vals.length?`<button class="wsapp-mbtn" id="wsm-chk-clr">清除</button>`:''}
          </div>
        </div>
        <div class="wsapp-mrow-item">
          <div class="wsapp-mlbl"><span>自动隐藏失效网站</span></div>
          <div class="gswitch ${storeHideDead?'on':''}" id="wsm-hide-dead" role="switch"><i></i></div>
        </div>
      </div>
      <div class="set-sec">目录来源</div>
      <div class="wsapp-mgroup">
        <div class="wsapp-sources">
          <button class="wsapp-src-card ${!storeFeedUrl?'on':''}" data-feed-preset="">
            <div><b>内置精选</b><small>${storeData.length} 个中文网站</small></div>
            <span class="wsapp-src-pill">${!storeFeedUrl?'使用中':'切换'}</span>
          </button>
          <button class="wsapp-src-card ${storeFeedUrl.includes('WebStack-Hugo')?'on':''}" data-feed-preset="https://raw.githubusercontent.com/shenweiyan/WebStack-Hugo/main/exampleSite/data/webstack.yml">
            <div><b>WebStack 导航</b><small>GitHub 开源增量</small></div>
            <span class="wsapp-src-pill">${storeFeedUrl.includes('WebStack-Hugo')?'使用中':'同步'}</span>
          </button>
        </div>
        <div class="wsapp-mrow-item">
          <input class="wsapp-minput" id="wsm-feed" value="${esc(storeFeedUrl)}" placeholder="自定义 store.json 或 webstack.yml 订阅链接…">
          <button class="wsapp-mbtn pri" id="wsm-sync-btn">更新</button>
        </div>
      </div>
      <div class="set-sec">备份与恢复</div>
      <div class="wsapp-mgroup">
        <div class="wsapp-mrow-item">
          <div class="wsapp-mlbl"><span>本地 JSON 目录</span></div>
          <div class="wsapp-macts">
            <button class="wsapp-mbtn" id="wsm-imp-btn">导入</button>
            <button class="wsapp-mbtn" id="wsm-exp-btn">导出</button>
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
      await api.storeClearHealth();storeHealthMap={};toast('已清除全部检测记录');renderManage();
    });
    scrollEl.querySelector('#wsm-hide-dead').onclick=async e=>{
      storeHideDead=!storeHideDead;
      e.currentTarget.classList.toggle('on',storeHideDead);
      store.settings.hideDeadSites=storeHideDead;
      await save();
      toast(storeHideDead?'已开启自动隐藏失效网站':'已显示全部网站');
    };
    scrollEl.querySelector('#wsm-sync-btn').onclick=async()=>{
      const u=scrollEl.querySelector('#wsm-feed').value.trim();
      const btn=scrollEl.querySelector('#wsm-sync-btn');
      btn.disabled=true;btn.textContent='更新中…';
      const r=await api.storeSyncRemote(u);
      btn.disabled=false;btn.textContent='更新';
      if(r?.ok){
        storeData=r.catalog.sites;storeFeedUrl=r.catalog.feedUrl||'';
        if(store?.settings)store.settings.storeFeedUrl=storeFeedUrl;
        toast(r.msg||'目录已更新');renderStoreApp(body,false);
      }else toast(r?.error||'更新失败');
    };
    scrollEl.querySelector('#wsm-imp-btn').onclick=async()=>{
      const r=await api.storeImportJson();
      if(r?.ok){storeData=r.catalog.sites;toast(`已导入 ${r.count} 个网站`);renderStoreApp(body,false)}
      else if(!r?.canceled)toast(r?.error||'导入失败');
    };
    scrollEl.querySelector('#wsm-exp-btn').onclick=async()=>{
      const r=await api.storeExportJson();
      if(r?.ok)toast(`已导出 ${r.count} 个网站到 JSON`);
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
    if(storeCat==='浏览器插件'){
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
      body.querySelector('#wsa-title').innerHTML=`浏览器插件<small>${exts.length} 个扩展</small>`;
      scrollEl.innerHTML=`
        <div class="wse-bar">
          <div class="wse-cws-row">
            <input id="wse-cws-in" class="wse-cws-in" placeholder="粘贴 Chrome 应用商店链接或 32 位 ID 直接安装…">
            <button type="button" class="wse-cws-btn" id="wse-cws-btn">安装</button>
          </div>
          <div class="wse-quick-row">
            <button type="button" class="wse-qbtn" id="wse-cws-browse">${svg('external-link',12)}<span>Chrome 应用商店</span></button>
            <button type="button" class="wse-qbtn" id="wse-zip">${svg('upload',12)}<span>导入 ZIP / CRX</span></button>
            <button type="button" class="wse-qbtn" id="wse-dir">${svg('folder-open',12)}<span>加载本地目录</span></button>
          </div>
        </div>
        <div id="wse-cat-tabs" class="wse-cat-tabs">
          ${extCategories.map(c=>{
            const cnt=baseExts.filter(x=>matchExtCat(x,c.id)).length;
            const on=storeExtCat===c.id;
            return `<button type="button" class="wse-cat-pill${on?' on':''}" data-ext-cat="${esc(c.id)}">${svg(c.icon||'layout-grid',13)}<span>${esc(c.label)}</span><span class="cnt">${cnt}</span></button>`;
          }).join('')}
        </div>
        ${exts.length?`<div class="wse-grid">${exts.map(x=>{
          const safeCol=/^#[0-9a-f]{3,8}$/i.test(String(x.color||''))?x.color:'#6366f1';
          const rawIcon=x.iconDataUrl||x.iconUrl||installedIconMap.get(x.loadedId||'')||installedIconMap.get(String(x.cwsId||'').toLowerCase())||'';
          const safeIcon=/^(?:data:image\/|chrome-extension:\/\/|https?:\/\/)/i.test(String(rawIcon||''))?rawIcon:'';
          const iconHtml=`<div class="tile" style="background:${safeCol};color:#fff;box-shadow:0 4px 12px ${safeCol}44;position:relative;overflow:hidden"><span class="ext-ic-fb" style="display:flex;width:100%;height:100%;align-items:center;justify-content:center;position:relative;z-index:1;color:#fff">${svg(x.icon||'puzzle',22)}</span>${safeIcon?`<img class="ext-ic-img" src="${esc(safeIcon)}" alt="" style="position:absolute;inset:0;width:100%;height:100%;object-fit:cover;display:none;background:var(--card)">`:''}</div>`;
          const spBadge=x.supportsSidePanel?'<span class="wse-tag sp">小窗</span>':'';
          const osBadge=x.openSource?'<span class="wse-tag os">开源</span>':'';
          const catBadge=x.tag?`<span class="wse-tag">${esc(x.tag)}</span>`:'';
          const verBadge=x.version?`<span class="wsapp-hdot ok">v${esc(x.version)}</span>`:'';
          const actHtml=x.installed
            ?`<span class="act added" style="pointer-events:none;cursor:default">已安装</span><button class="act" data-ext-manage="1">去管理</button>`
            :`<button class="act" data-ext-act="${esc(x.id)}" data-ext-cws="${esc(x.cwsId||'')}">安装</button>`;
          return `<div class="wse-card" data-ext-home="${esc(x.home||'')}">
            ${iconHtml}
            <div class="meta">
              <div class="name"><span>${esc(x.name)}</span>${verBadge}</div>
              <div class="desc" title="${esc(x.desc)}">${esc(x.desc)}</div>
              <div class="wse-tags">${catBadge}${osBadge}${spBadge}<span class="wse-tag cws">Chrome 原版</span></div>
            </div>
            <div class="wse-acts">${actHtml}</div>
          </div>`;
        }).join('')}</div>`:'<div class="wsapp-empty">没有找到匹配的浏览器插件</div>'}`;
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
      const doCwsInstall=async()=>{
        const raw=(cwsIn?.value||'').trim();
        if(!raw){toast('请粘贴 Chrome 应用商店链接或 32 位扩展 ID');cwsIn?.focus();return}
        if(cwsBtn){cwsBtn.disabled=true;cwsBtn.textContent='安装中…'}
        const r=await api.installCwsExt?.(raw).catch(()=>null);
        if(r?.ok){
          if(cwsIn)cwsIn.value='';
          toast(`已安装插件：${r.name}${r.version?' v'+r.version:''}`);
          syncExtAfterAction();
          renderStoreApp(body,false);
        }else{
          if(cwsBtn){cwsBtn.disabled=false;cwsBtn.textContent='安装'}
          toast('安装失败：'+(r?.error||'请检查链接/ID 或网络代理设置'));
        }
      };
      cwsBtn?.addEventListener('click',doCwsInstall);
      cwsIn?.addEventListener('keydown',ev=>{if(ev.key==='Enter'){ev.preventDefault();doCwsInstall()}});
      scrollEl.querySelector('#wse-cws-browse')?.addEventListener('click',ev=>{
        const cwsItem=extCatalog.find(x=>x.source==='chrome-web-store'&&x.home);
        let cwsHome='https'+'://chromewebstore.google.com/';
        if(cwsItem?.home){try{cwsHome=new URL(cwsItem.home).origin+'/'}catch{}}
        openWeb(cwsHome,'Chrome 应用商店',false,ev.currentTarget);
      });
      scrollEl.querySelector('#wse-zip')?.addEventListener('click',async()=>{
        const r=await api.installZipExt().catch(()=>null);
        if(r?.ok){toast('已安装扩展：'+r.name);syncExtAfterAction();renderStoreApp(body,false)}
        else if(r?.error)toast('安装失败：'+r.error);
      });
      scrollEl.querySelector('#wse-dir')?.addEventListener('click',async()=>{
        const r=await api.loadExtensionDir().catch(()=>null);
        if(r?.ok){toast('已加载扩展：'+r.name);syncExtAfterAction();renderStoreApp(body,false)}
        else if(r?.error)toast('加载失败：'+r.error);
      });
      scrollEl.querySelectorAll('[data-ext-cat]').forEach(btn=>btn.onclick=()=>{
        storeExtCat=btn.dataset.extCat||'all';
        renderList();
      });
      scrollEl.querySelectorAll('[data-ext-home]').forEach(card=>card.onclick=e=>{
        if(e.target.closest('button'))return;
        const home=card.dataset.extHome||'';
        if(!/^https?:\/\//i.test(home))return;
        openWeb(home,card.querySelector('.name span')?.textContent||'插件详情',false,card);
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
        const cwsId=btn.dataset.extCws||'';
        btn.disabled=true;btn.textContent='安装中…';
        const r=await api.installCwsExt?.(cwsId||cid).catch(()=>null);
        if(r?.ok){
          toast(`已安装插件：${r.name}${r.version?' v'+r.version:''}`);
          syncExtAfterAction();
          renderStoreApp(body,false);
        }else{
          btn.disabled=false;btn.textContent='安装';
          toast('安装失败：'+(r?.error||'请检查网络或代理设置'));
        }
      });
      if(typeof translateDOM==='function')translateDOM(scrollEl);
      return;
    }
    if(chkBtn)chkBtn.style.display='';
    const filtered=storeData.filter(s=>{
      const cat=s.categoryName||s.category||'其他';
      if(storeCat!=='全部'&&cat!==storeCat)return false;
      if(storeHideDead&&storeHealthMap[s.url]?.status==='dead')return false;
      const sNorm=normalizeBookmarkUrl(s.url);
      if(storeFilter==='added'&&!added.has(sNorm))return false;
      if(storeFilter==='unadded'&&added.has(sNorm))return false;
      if(!q)return true;
      return (s.name||'').toLowerCase().includes(q)||(s.description||'').toLowerCase().includes(q)||(s.url||'').toLowerCase().includes(q);
    });
    lastFiltered=filtered;
    body.querySelector('#wsa-title').innerHTML=`${esc(q?'搜索结果':storeCat)}<small>${filtered.length} 个网站</small>`;
    body.querySelector('#wsa-foot').textContent=`已添加 ${(store.bookmarks||[]).filter(b=>b.onDesktop).length} 个网站到桌面`;
    let heroHTML='';
    if(storeCat==='全部'&&!q&&storeFilter==='all'){
      if(!storeDiscoverPicks.length)storeDiscoverPicks=pickRandomStoreSites(storeData,9);
      heroHTML=`<div class="ws-discover">
        <div class="ws-disc-hd">
          <span class="ws-disc-title">今日推荐</span>
          <div class="ws-disc-ctl">
            <button type="button" class="ws-disc-btn" id="wsa-disc-shuffle">${svg('rotate-cw',12)}<span>换一批</span></button>
            <button type="button" class="ws-disc-btn ws-disc-nav" id="wsa-disc-prev" title="向左滚动">${svg('chevron-left',14)}</button>
            <button type="button" class="ws-disc-btn ws-disc-nav" id="wsa-disc-next" title="向右滚动">${svg('chevron-right',14)}</button>
          </div>
        </div>
        <div class="ws-carousel" id="wsa-carousel">${storeDiscoverPicks.map(s=>{
          const isAdded=added.has(normalizeBookmarkUrl(s.url));
          const host=(()=>{try{return new URL(s.url).hostname.replace(/^www\./,'')}catch{return ''}})();
          return `<div class="ws-fcard" data-hurl="${esc(s.url)}" data-hname="${esc(s.name)}">
            <div class="ws-fcard-top">
              ${tileHTML(s.name,s.url)}
              <div style="min-width:0;flex:1"><b>${esc(s.name)}</b><span class="ws-fcard-cat">${esc(s.categoryName||s.category||'精选')}</span></div>
            </div>
            <div class="ws-fcard-desc">${esc(s.description||s.url)}</div>
            <div class="ws-fcard-foot">
              <span class="ws-fcard-host">${esc(host)}</span>
              <button type="button" class="act${isAdded?' added':''}" data-fact-url="${esc(s.url)}" data-fact-name="${esc(s.name)}">${isAdded?'打开':'获取'}</button>
            </div>
          </div>`;
        }).join('')}</div>
      </div>`;
    }
    if(!filtered.length){
      scrollEl.innerHTML=heroHTML+`<div class="wsapp-empty">没有找到匹配的网站，试试换个关键词或分类</div>`;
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
    scrollEl.querySelectorAll('.ws-fcard .act').forEach(btn=>btn.onclick=e=>{
      e.stopPropagation();
      const u=btn.dataset.factUrl,n=btn.dataset.factName;
      const existing=findDuplicateBookmark(u);
      if(!existing){
        store.bookmarks.push({id:'b'+Date.now()+Math.floor(Math.random()*99),title:n,url:u,onDesktop:true,addedAt:Date.now()});
        save();renderDesktop();renderDock();syncWebWindows();
        btn.textContent='打开';btn.classList.add('added');
        body.querySelector('#wsa-foot').textContent=`已添加 ${(store.bookmarks||[]).filter(b=>b.onDesktop&&!b.private).length} 个网站到桌面`;
        toast(n+' · 已收藏并添加到桌面');
      }else if(!existing.onDesktop&&!existing.private){
        existing.onDesktop=true;save();renderDesktop();renderDock();syncWebWindows();
        btn.textContent='打开';btn.classList.add('added');
        body.querySelector('#wsa-foot').textContent=`已添加 ${(store.bookmarks||[]).filter(b=>b.onDesktop&&!b.private).length} 个网站到桌面`;
        toast(n+' · 已收藏并添加到桌面');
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
            ['打开',()=>openWeb(s.url,s.name)],
            ['从商店移除此自定义网站',async()=>{const r=await api.storeRemoveSite(s.url);if(r?.ok){storeData=r.catalog.sites;toast('已移除 '+s.name);renderStoreApp(body,false)}}],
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
          btn.textContent='打开';btn.classList.add('added');
          body.querySelector('#wsa-foot').textContent=`已添加 ${(store.bookmarks||[]).filter(b=>b.onDesktop&&!b.private).length} 个网站到桌面`;
          toast(s.name+' · 已收藏并添加到桌面');
        }else if(!existing.onDesktop&&!existing.private){
          existing.onDesktop=true;
          save();renderDesktop();renderDock();syncWebWindows();
          btn.textContent='打开';btn.classList.add('added');
          body.querySelector('#wsa-foot').textContent=`已添加 ${(store.bookmarks||[]).filter(b=>b.onDesktop&&!b.private).length} 个网站到桌面`;
          toast(s.name+' · 已收藏并添加到桌面');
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
        const hTag=h?`<span class="wsapp-hdot ${h.status==='ok'?'ok':'dead'}">${h.status==='ok'?`${h.ms}ms`:'失效'}</span>`:'';
        let host='';try{host=new URL(s.url).hostname.replace(/^www\./,'')}catch{}
        html+=`<div class="wsapp-card ${h?.status==='dead'?'is-dead':''}" data-si="${i}" data-surl="${esc(s.url)}">
          ${tileHTML(s.name,s.url)}
          <div class="meta">
            <div class="name"><span>${esc(s.name)}</span>${s.custom?'<span class="wsapp-cust-tag">自定义</span>':''}${s.vpn?'<span class="vpn-tag">需代理</span>':''}${hTag}</div>
            <div class="desc" title="${esc(s.description||s.url)}">${esc(s.description||host||s.url)}</div>
          </div>
          <button class="act ${isAdded?'added':''}" data-act="${i}">${isAdded?'打开':'获取'}</button>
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
    if(storeCat==='浏览器插件'&&storeFilter!=='all'){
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
  chkBtn.onclick=()=>{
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
  if(e.target.closest('.lpitem,.card,.cat,.lg-search,.clr,input,h2,.lp-cats,.lp-acts,.lp-editbar,.lp-privbar,.lp-diagbar,.lp-pill,.lp-act-btn'))return;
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

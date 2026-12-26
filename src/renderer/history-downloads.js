// System apps: History & Downloads
let _privCacheRef=null,_privCacheLen=-1,_privCacheVer=-1,_privUrlSet=new Set(),_privHostArr=[];
function _getPrivMatchCache(){
  const bms=store?.bookmarks||[],ver=window._bmCacheVer||0;
  if(_privCacheRef===bms&&_privCacheLen===bms.length&&_privCacheVer===ver)return;
  _privCacheRef=bms;_privCacheLen=bms.length;_privCacheVer=ver;
  _privUrlSet=new Set();const hosts=new Set();
  const normFn=typeof normalizeBookmarkUrl==='function'?normalizeBookmarkUrl:u=>String(u||'').trim().toLowerCase();
  for(const b of bms){
    if(!b||!b.private||!b.url)continue;
    _privUrlSet.add(normFn(b.url));
    try{const h=new URL(String(b.url)).hostname.toLowerCase().replace(/^www\./,'');if(h)hosts.add(h);}catch{}
  }
  _privHostArr=[...hosts];
}
function isPrivateHistoryUrl(rawUrl){
  if(!rawUrl)return false;
  _getPrivMatchCache();
  if(!_privUrlSet.size&&!_privHostArr.length)return false;
  const uNorm=typeof normalizeBookmarkUrl==='function'?normalizeBookmarkUrl(rawUrl):String(rawUrl||'').trim().toLowerCase();
  if(uNorm&&_privUrlSet.has(uNorm))return true;
  let uHost='';try{uHost=new URL(String(rawUrl)).hostname.toLowerCase().replace(/^www\./,'');}catch{}
  if(!uHost)return false;
  for(const bh of _privHostArr){if(uHost===bh||uHost.endsWith('.'+bh))return true;}
  return false;
}
let histAppTab='timeline',histAppQuery='',histAppRange='all',histAppAccount='all',histCollapsed=new Set(),histSelectMode=false,histSelected=new Set();
function renderHistoryApp(body){
  if(!body)return;
  const allHist=Array.isArray(store.history)?store.history:[];
  const hist=allHist.map((h,origIdx)=>h&&!isPrivateHistoryUrl(h.url)?{...h,_origIdx:origIdx,accountKey:h.accountKey||(h.aiManaged?'ai':(h.profileId?'prof:'+h.profileId:'default'))}:null).filter(Boolean);
  const shList=getSearchHistory();
  const hostOf=u=>{try{return new URL(u).hostname.replace(/^www\./,'')}catch{return t('history.otherHost')}};
  const displayUrlOf=u=>{try{const o=new URL(u);const h=o.hostname.replace(/^www\./,'');const p=(o.pathname||'')+(o.search||'');return p&&p!=='/'?(h+p.replace(/\/$/,'')):h}catch{return String(u||'').replace(/^https?:\/\//i,'').replace(/^www\./i,'').replace(/\/$/,'')}};
  const fmtHM=(ts,showDate=false)=>{
    if(!ts)return '';
    const d=new Date(ts);
    const hm=`${String(d.getHours()).padStart(2,'0')}:${String(d.getMinutes()).padStart(2,'0')}`;
    if(!showDate)return hm;
    return `${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')} ${hm}`;
  };
  const dayBucket=ts=>{
    if(!ts)return 'earlier';
    const now=new Date(),t0=new Date(now.getFullYear(),now.getMonth(),now.getDate()).getTime();
    if(ts>=t0)return 'today';
    if(ts>=t0-864e5)return 'yesterday';
    if(ts>=t0-6*864e5)return 'week';
    return 'earlier';
  };
  const bucketLabel=k=>t('history.bucket.'+k);
  const getLiveProfiles=()=>typeof getProfiles==='function'?getProfiles():(Array.isArray(store.profiles)?store.profiles:[]);
  const navs=[
    ['timeline',t('history.nav.timeline'),'clock-3',hist.length],
    ['sites',t('history.nav.sites'),'globe',new Set(hist.map(h=>hostOf(h.url))).size],
    ['search',t('history.nav.search'),'search',shList.length],
    ['top',t('history.nav.top'),'star',Math.min(12,new Set(hist.map(h=>hostOf(h.url))).size)],
    ['accounts',t('history.nav.accounts'),'users',2+getLiveProfiles().length],
  ];
  body.innerHTML=`
    <div class="wg-app">
      <div class="wg-side">
        <input id="ha-q" value="${esc(histAppQuery)}" placeholder="${esc(t('history.searchPlaceholder'))}">
        ${navs.map(([k,n,ic,cnt])=>`<div class="wg-nav${histAppTab===k?' on':''}" data-ht="${k}">${svg(ic,15)}<span>${esc(n)}</span><span class="cnt">${cnt}</span></div>`).join('')}
        <div class="ha-clean">
          <div style="font-size:11px;font-weight:600;color:var(--muted);padding:0 10px 2px">${esc(t('history.quickClean'))}</div>
          <button id="ha-c1h">${esc(t('history.clean1h'))}</button>
          <button id="ha-cday">${esc(t('history.cleanDay'))}</button>
          <button id="ha-call" class="danger">${esc(t('history.cleanAll'))}</button>
        </div>
      </div>
      <div class="ha-main">
        <div class="ha-top" id="ha-top"></div>
        <div class="ha-filters" id="ha-filters" style="display:none"></div>
        <div class="ha-body" id="ha-body"></div>
      </div>
    </div>`;
  const mainTop=body.querySelector('#ha-top'),filtersBar=body.querySelector('#ha-filters'),mainBody=body.querySelector('#ha-body'),qIn=body.querySelector('#ha-q');
  filtersBar.addEventListener('wheel',e=>{
    if(filtersBar.scrollWidth<=filtersBar.clientWidth)return;
    if(Math.abs(e.deltaY)>Math.abs(e.deltaX)){
      filtersBar.scrollLeft+=e.deltaY;
      e.preventDefault();
    }
  },{passive:false});
  const renderHistoryGroups=(list,rangeKey='all',allowCollapse=true)=>{
    const order=['today','yesterday','week','earlier'],groups=new Map();
    list.forEach(h=>{const k=dayBucket(h.at||h.time);if(!groups.has(k))groups.set(k,[]);groups.get(k).push(h)});
    if(!list.length){mainBody.innerHTML=`<div style="padding:36px 0;text-align:center;color:var(--muted);font-size:13px">${esc(t('history.emptyMatch'))}</div>`;return groups}
    const showKeys=rangeKey==='all'?order.filter(k=>groups.has(k)):(groups.has(rangeKey)?[rangeKey]:[]);
    mainBody.innerHTML=showKeys.map(k=>{
      const isCol=allowCollapse&&rangeKey==='all'&&histCollapsed.has(k);
      return `
      <div class="ha-grp${isCol?' collapsed':''}" data-gk="${k}">
        <div class="ha-ghd" data-toggle-gk="${k}"><span class="ha-gchev"><span>${isCol?'▸':'▾'}</span><span>${esc(bucketLabel(k))}</span></span><span>${esc(t('history.itemCount',{count:groups.get(k).length}))}</span></div>
        <div class="ha-rows">
        ${groups.get(k).map(h=>{const hProf=h.accountKey==='ai'?'ai_default':(h.profileId||(h.accountKey&&h.accountKey.startsWith('prof:')?h.accountKey.slice(5):''));return `
          <div class="ha-row" data-u="${esc(h.url)}" data-t="${esc(h.title||'')}" data-idx="${h._idx}" data-prof="${esc(hProf)}">
            ${histSelectMode?`<input type="checkbox" class="ha-chk" data-cidx="${h._idx}" ${histSelected.has(h._idx)?'checked':''}>`:''}
            ${tileHTML(h.title||hostOf(h.url),h.url)}
            <div class="ha-meta"><div class="ha-t">${esc(h.title||h.url)}${h.accountKey!=='default'?`<span class="perm-st ${h.accountKey==='ai'?'ok':'sys'}" style="margin-left:6px;font-size:10px;padding:1px 6px;vertical-align:middle"${h.accountKey==='ai'?` title="${esc(t('history.accountAiOpenedTip'))}"`:''}>${esc(h.accountKey==='ai'?t('history.accountAiOpened'):(h.accountLabel||t('history.accountCustom')))}</span>`:''}</div><div class="ha-u" title="${esc(h.url)}">${esc(displayUrlOf(h.url))}</div></div>
            <span class="ha-tm">${fmtHM(h.at||h.time,k!=='today')}</span>
            ${histSelectMode?'':`<button class="ha-del" data-didx="${h._idx}" title="${esc(t('history.deleteItemTitle'))}">×</button>`}
          </div>`;}).join('')}
        </div>
      </div>`;
    }).join('');
    hydrateIcons(mainBody);
    mainBody.querySelectorAll('.ha-ghd').forEach(hd=>hd.onclick=()=>{
      const k=hd.dataset.toggleGk;
      if(histCollapsed.has(k))histCollapsed.delete(k);else histCollapsed.add(k);
      renderMain();
    });
    mainBody.querySelectorAll('.ha-chk').forEach(c=>c.onclick=e=>{
      e.stopPropagation();
      const i=+c.dataset.cidx;
      if(c.checked)histSelected.add(i);else histSelected.delete(i);
      renderMain();
    });
    mainBody.querySelectorAll('.ha-del').forEach(b=>b.onclick=async e=>{
      e.stopPropagation();
      store.history.splice(+b.dataset.didx,1);
      await api.setStore({history:store.history});
      renderHistoryApp(body);
    });
    mainBody.querySelectorAll('.ha-row').forEach(r=>r.onclick=()=>{
      if(histSelectMode){const i=+r.dataset.idx;if(histSelected.has(i))histSelected.delete(i);else histSelected.add(i);renderMain();return}
      const profId=r.dataset.prof||'';
      openWeb(r.dataset.u,r.dataset.t||null,false,r,null,true,profId?{profileId:profId}:undefined);
    });
    return groups;
  };
  const renderMain=()=>{
    const ql=histAppQuery.trim().toLowerCase();
    const filtered=hist.map(h=>({...h,_idx:h._origIdx})).filter(h=>!ql||(h.title||'').toLowerCase().includes(ql)||(h.url||'').toLowerCase().includes(ql)||(h.accountLabel||'').toLowerCase().includes(ql));
    filtersBar.style.display=(histAppTab==='timeline'||histAppTab==='accounts')?'flex':'none';
    if(histAppTab==='timeline'){
      const selCount=histSelected.size;
      mainTop.innerHTML=`<b>${esc(t('history.timelineTitle'))} <span style="font-size:12px;font-weight:500;color:var(--muted)">(${filtered.length})</span></b>
        <div style="display:flex;gap:8px;align-items:center">
          ${histSelectMode&&selCount?`<button class="btn danger" id="ha-bdel" style="padding:5px 12px;font-size:12px">${esc(t('history.deleteSelected',{count:selCount}))}</button>`:''}
          <button class="btn ghost" id="ha-bsel" style="padding:5px 12px;font-size:12px">${esc(histSelectMode?t('history.exitBatch'):t('history.batchManage'))}</button>
        </div>`;
      mainTop.querySelector('#ha-bsel').onclick=()=>{histSelectMode=!histSelectMode;if(!histSelectMode)histSelected.clear();renderMain()};
      mainTop.querySelector('#ha-bdel')?.addEventListener('click',async()=>{
        store.history=(store.history||[]).filter((_,i)=>!histSelected.has(i));
        histSelected.clear();histSelectMode=false;
        await api.setStore({history:store.history});
        renderHistoryApp(body);toast(t('history.toastDeletedSelected'));
      });
      const order=['today','yesterday','week','earlier'],cntByDay=new Map();
      filtered.forEach(h=>{const k=dayBucket(h.at||h.time);cntByDay.set(k,(cntByDay.get(k)||0)+1)});
      const ranges=[['all',t('history.bucket.all'),filtered.length],...order.map(k=>[k,bucketLabel(k),cntByDay.get(k)||0])];
      if(histAppRange!=='all'&&!(cntByDay.get(histAppRange)||0))histAppRange='all';
      filtersBar.innerHTML=ranges.map(([k,lbl,cnt])=>`<button type="button" class="ha-fpill${histAppRange===k?' on':''}" data-hr="${k}"><span>${esc(lbl)}</span><span class="cnt">${cnt}</span></button>`).join('');
      filtersBar.querySelectorAll('.ha-fpill').forEach(btn=>btn.onclick=()=>{
        histAppRange=btn.dataset.hr;
        if(histAppRange!=='all')histCollapsed.delete(histAppRange);
        renderMain();
        mainBody.scrollTop=0;
      });
      renderHistoryGroups(filtered,histAppRange,true);
    }else if(histAppTab==='accounts'){
      const profList=getLiveProfiles();
      const accTabs=[
        ['all',t('history.accountAll'),null,filtered.length],
        ['default',t('history.accountDefault'),'#0a84ff',filtered.filter(h=>h.accountKey==='default').length],
        ...profList.map(p=>['prof:'+p.id,p.name||t('history.accountCustom'),p.color||'#af52de',filtered.filter(h=>h.accountKey==='prof:'+p.id).length]),
        ['ai',t('history.accountAi'),'#10b981',filtered.filter(h=>h.accountKey==='ai').length],
      ];
      if(!accTabs.some(([k])=>k===histAppAccount))histAppAccount='all';
      const accFiltered=histAppAccount==='all'?filtered:filtered.filter(h=>h.accountKey===histAppAccount);
      const selCount=histSelected.size;
      mainTop.innerHTML=`<b>${esc(t('history.accountsTitle'))} <span style="font-size:12px;font-weight:500;color:var(--muted)">(${accFiltered.length})</span></b>
        <div style="display:flex;gap:8px;align-items:center">
          ${histSelectMode&&selCount?`<button class="btn danger" id="ha-bdel" style="padding:5px 12px;font-size:12px">${esc(t('history.deleteSelected',{count:selCount}))}</button>`:''}
          <button class="btn ghost" id="ha-bsel" style="padding:5px 12px;font-size:12px">${esc(histSelectMode?t('history.exitBatch'):t('history.batchManage'))}</button>
        </div>`;
      mainTop.querySelector('#ha-bsel').onclick=()=>{histSelectMode=!histSelectMode;if(!histSelectMode)histSelected.clear();renderMain()};
      mainTop.querySelector('#ha-bdel')?.addEventListener('click',async()=>{
        store.history=(store.history||[]).filter((_,i)=>!histSelected.has(i));
        histSelected.clear();histSelectMode=false;
        await api.setStore({history:store.history});
        renderHistoryApp(body);toast(t('history.toastDeletedSelected'));
      });
      filtersBar.innerHTML=accTabs.map(([k,lbl,col,cnt])=>`<button type="button" class="ha-fpill${histAppAccount===k?' on':''}" data-hacc="${esc(k)}">${col?`<span class="ha-acc-dot" style="background:${histAppAccount===k?'#fff':esc(col)}"></span>`:''}<span>${esc(lbl)}</span><span class="cnt">${cnt}</span></button>`).join('');
      filtersBar.querySelectorAll('[data-hacc]').forEach(btn=>btn.onclick=()=>{
        histAppAccount=btn.dataset.hacc;
        renderMain();
        mainBody.scrollTop=0;
      });
      renderHistoryGroups(accFiltered,'all',true);
    }else if(histAppTab==='sites'||histAppTab==='top'){
      const byHost=new Map();
      filtered.forEach(h=>{
        const host=hostOf(h.url);
        if(!byHost.has(host))byHost.set(host,{host,count:0,sampleUrl:h.url,sampleTitle:h.title||host,lastAt:h.at||h.time||0});
        const g=byHost.get(host);g.count++;if((h.at||h.time||0)>g.lastAt){g.lastAt=h.at||h.time||0;g.sampleUrl=h.url;g.sampleTitle=h.title||host}
      });
      const list=[...byHost.values()].sort((a,b)=>b.count-a.count);
      const maxC=list[0]?.count||1;
      mainTop.innerHTML=`<b>${esc(histAppTab==='top'?t('history.topTitle'):t('history.sitesTitle'))} <span style="font-size:12px;font-weight:500;color:var(--muted)">${esc(t('history.siteCount',{count:list.length}))}</span></b>`;
      if(!list.length){mainBody.innerHTML=`<div style="padding:36px 0;text-align:center;color:var(--muted);font-size:13px">${esc(t('history.emptySites'))}</div>`;return}
      mainBody.innerHTML=(histAppTab==='top'?list.slice(0,15):list).map((g,rank)=>`
        <div class="ha-site-card" data-u="${esc(g.sampleUrl)}" data-t="${esc(g.sampleTitle)}">
          ${histAppTab==='top'?`<span class="ha-rank${rank<3?' top':''}">${rank+1}</span>`:''}
          ${tileHTML(g.sampleTitle,g.sampleUrl)}
          <div style="flex:1;min-width:0">
            <div style="display:flex;align-items:center;justify-content:space-between;gap:8px">
              <b style="font-size:13.5px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(g.host)}</b>
              <span class="ha-vcnt">${esc(t('history.visitCount',{count:g.count}))}</span>
            </div>
            ${histAppTab==='top'?`<div class="ha-bar"><i style="width:${Math.max(8,Math.round(g.count/maxC*100))}%"></i></div>`:`<div class="ha-u" style="margin-top:2px">${esc(g.sampleTitle)}</div>`}
          </div>
          ${histAppTab==='sites'?`<button class="ha-del-site" data-delhost="${esc(g.host)}">${esc(t('history.deleteSite'))}</button>`:''}
        </div>`).join('');
      hydrateIcons(mainBody);
      mainBody.querySelectorAll('[data-delhost]').forEach(b=>b.onclick=async e=>{
        e.stopPropagation();
        const host=b.dataset.delhost;
        store.history=store.history.filter(h=>hostOf(h.url)!==host);
        await api.setStore({history:store.history});
        renderHistoryApp(body);toast(t('history.toastDeletedSite',{host}));
      });
      mainBody.querySelectorAll('.ha-site-card').forEach(c=>c.onclick=()=>openWeb(c.dataset.u,c.dataset.t,false,c));
    }else if(histAppTab==='search'){
      const matched=shList.filter(it=>!ql||String(it.q||'').toLowerCase().includes(ql));
      mainTop.innerHTML=`<b>${esc(t('history.searchTitle'))} <span style="font-size:12px;font-weight:500;color:var(--muted)">(${matched.length})</span></b>
        ${shList.length?`<button class="btn ghost" id="ha-sclr" style="padding:5px 12px;font-size:12px">${esc(t('history.clearSearchBtn'))}</button>`:''}`;
      mainTop.querySelector('#ha-sclr')?.addEventListener('click',()=>{
        store.searchHistory=[];save();renderHistoryApp(body);toast(t('history.toastClearedSearch'));
      });
      if(!matched.length){mainBody.innerHTML=`<div style="padding:36px 0;text-align:center;color:var(--muted);font-size:13px">${esc(t('history.emptySearch'))}</div>`;return}
      mainBody.innerHTML=matched.map(it=>`
        <div class="ha-row" data-sq="${esc(it.q)}">
          <span class="cmd-ic" style="width:28px;height:28px;border-radius:8px;display:grid;place-items:center;background:rgba(175,82,222,.14);color:#8e3cc8;flex:none">${svg('search',14)}</span>
          <div class="ha-meta"><div class="ha-t">${esc(it.q)}</div><div class="ha-u">${esc(it.tag||t('history.webSearchTag'))}</div></div>
          <span class="ha-tm">${fmtHM(it.at)}</span>
          <button class="ha-del" data-dsq="${esc(it.q)}" title="${esc(t('history.deleteTitle'))}">×</button>
        </div>`).join('');
      mainBody.querySelectorAll('.ha-del').forEach(b=>b.onclick=e=>{
        e.stopPropagation();
        store.searchHistory=getSearchHistory().filter(x=>x.q!==b.dataset.dsq);
        save();renderHistoryApp(body);
      });
      mainBody.querySelectorAll('.ha-row').forEach(r=>r.onclick=()=>{
        const q=r.dataset.sq,u=resolveInputToUrl(q);if(!u)return;
        recordSearchHistory(q);openWeb(u,null,false,r,null,true);
      });
    }
  };
  body.querySelectorAll('[data-ht]').forEach(n=>n.onclick=()=>{histAppTab=n.dataset.ht;histSelectMode=false;histSelected.clear();renderHistoryApp(body)});
  qIn.oninput=()=>{clearTimeout(qIn._dt);qIn._dt=setTimeout(()=>{histAppQuery=qIn.value;renderMain()},180)};
  body.querySelector('#ha-c1h').onclick=async()=>{
    const cut=Date.now()-3600e3;
    store.history=(store.history||[]).filter(h=>(h.at||h.time||0)<cut);
    await api.setStore({history:store.history});renderHistoryApp(body);toast(t('history.toastCleaned1h'));
  };
  body.querySelector('#ha-cday').onclick=async()=>{
    const now=new Date(),t0=new Date(now.getFullYear(),now.getMonth(),now.getDate()).getTime();
    store.history=(store.history||[]).filter(h=>(h.at||h.time||0)<t0);
    await api.setStore({history:store.history});renderHistoryApp(body);toast(t('history.toastCleanedDay'));
  };
  body.querySelector('#ha-call').onclick=()=>confirmDlg(t('history.confirmClearTitle'),t('history.confirmClearMsg'),async()=>{
    store.history=[];await api.setStore({history:[]});renderHistoryApp(body);toast(t('history.toastClearedAll'));
  });
  renderMain();
}
let dlFilterTab='all';
function fmtDlBytes(n){
  const v=Number(n)||0;
  if(v<1024)return v+' B';
  if(v<1048576)return (v/1024).toFixed(1)+' KB';
  if(v<1073741824)return (v/1048576).toFixed(1)+' MB';
  return (v/1073741824).toFixed(2)+' GB';
}
function fmtDlEta(remBytes,speed){
  if(!speed||speed<=0||!remBytes||remBytes<=0)return '';
  const sec=Math.ceil(remBytes/speed);
  if(sec<60)return t('downloads.etaSec',{sec});
  const min=Math.floor(sec/60),s=sec%60;
  if(min<60)return t('downloads.etaMinSec',{min,sec:s});
  return t('downloads.etaHrMin',{hr:Math.floor(min/60),min:min%60});
}
function renderDownloadsApp(body){
  if(!body)return;
  const scrollTop=body.scrollTop||0;
  const all=Array.isArray(store.downloads)?store.downloads:[];
  const activeCnt=all.filter(d=>d.state==='progressing'||d.state==='paused'||d.paused).length;
  const doneCnt=all.filter(d=>d.state==='completed').length;
  const filtered=dlFilterTab==='active'
    ?all.filter(d=>d.state==='progressing'||d.state==='paused'||d.paused)
    :dlFilterTab==='done'
      ?all.filter(d=>d.state==='completed')
      :all;
  body.innerHTML=`<div class="sys-toolbar" style="justify-content:space-between;flex-wrap:wrap;gap:8px">
      <div style="display:flex;align-items:center;gap:10px">
        <div class="dl-tabs">
          <button class="dl-tab${dlFilterTab==='all'?' on':''}" data-dlf="all">${esc(t('downloads.tabAll',{count:all.length}))}</button>
          <button class="dl-tab${dlFilterTab==='active'?' on':''}" data-dlf="active">${esc(t('downloads.tabActive',{count:activeCnt}))}</button>
          <button class="dl-tab${dlFilterTab==='done'?' on':''}" data-dlf="done">${esc(t('downloads.tabDone',{count:doneCnt}))}</button>
        </div>
      </div>
      <div style="display:flex;align-items:center;gap:6px">
        <button class="dl-btn" id="dl-open-dir" title="${esc(t('downloads.openDirTitle'))}">${svg('folder-open',13)}<span>${esc(t('downloads.openDir'))}</span></button>
        <button class="dl-btn danger" id="dl-clear-done" title="${esc(t('downloads.clearDoneTitle'))}">${svg('trash-2',13)}<span>${esc(t('downloads.clearDone'))}</span></button>
      </div>
    </div>
    <div style="padding:12px 16px 20px" id="dl-list">${downloadsHTML(filtered)}</div>`;
  body.scrollTop=scrollTop;
  hydrateDlNativeIcons(body);
  body.querySelectorAll('[data-dlf]').forEach(btn=>btn.onclick=()=>{dlFilterTab=btn.dataset.dlf;renderDownloadsApp(body)});
  body.querySelector('#dl-open-dir')?.addEventListener('click',()=>api.openDownloadDir());
  body.querySelector('#dl-clear-done')?.addEventListener('click',async()=>{
    await api.downloadClear();
    toast(t('downloads.toastClearedDone'));
  });
  const runDlAction=async(act,id,p='')=>{
    if(act==='pause'){await api.downloadPause(id)}
    else if(act==='resume'){
      const r=await api.downloadResume(id);
      if(r&&r.mode==='restarted')toast(t('downloads.toastRestarted'));
      else if(!r?.ok)toast(t('downloads.toastResumeFail'));
    }
    else if(act==='cancel'){await api.downloadCancel(id);toast(t('downloads.toastCancelled'))}
    else if(act==='open'){
      const r=await api.downloadOpen(p);
      if(!r?.ok)toast(r?.error||t('downloads.toastOpenFail'));
    }
    else if(act==='show'){if(p)api.showFile(p)}
    else if(act==='remove'){
      await api.downloadRemove(id,false);
      toast(t('downloads.toastRecordRemoved'));
    }
    else if(act==='delete-file'){
      const rec=(store.downloads||[]).find(x=>String(x.id)===String(id));
      const fname=rec?.name||t('downloads.fileFallback');
      confirmDlg(t('downloads.confirmDeleteTitle'),t('downloads.confirmDeleteMsg',{name:fname}),async()=>{
        const r=await api.downloadRemove(id,true);
        if(r?.ok)toast(r.fileDeleted?t('downloads.toastFileDeleted'):t('downloads.toastFileMissingRemoved'));
        else toast(r?.error||t('downloads.toastDeleteFail'));
      });
    }
  };
  const buildDlMenuItems=d=>{
    if(!d)return [];
    const isPaused=d.state==='paused'||!!d.paused;
    const isProg=d.state==='progressing'&&!isPaused;
    const isDone=d.state==='completed';
    const items=[];
    if(isProg){
      items.push([t('downloads.pause'),()=>runDlAction('pause',d.id),'pause']);
      items.push([t('downloads.cancel'),()=>runDlAction('cancel',d.id),'x',{danger:true}]);
    }else if(isPaused){
      items.push([t('downloads.resume'),()=>runDlAction('resume',d.id),'play']);
      items.push([t('downloads.cancel'),()=>runDlAction('cancel',d.id),'x',{danger:true}]);
    }else if(isDone){
      if(d.path){
        items.push([t('downloads.openFile'),()=>runDlAction('open',d.id,d.path),'external-link']);
        items.push([api?.platform==='win32'?t('downloads.showWin'):t('downloads.showMac'),()=>runDlAction('show',d.id,d.path),'folder-open']);
      }
      if(items.length)items.push('-');
      items.push([t('downloads.removeRecord'),()=>runDlAction('remove',d.id),'x']);
      if(d.path)items.push([t('downloads.deleteFile'),()=>runDlAction('delete-file',d.id,d.path),'trash-2',{danger:true}]);
    }else{
      if(d.url)items.push([t('downloads.retry'),()=>runDlAction('resume',d.id),'rotate-cw']);
      items.push([t('downloads.removeRecord'),()=>runDlAction('remove',d.id),'x']);
    }
    return items;
  };
  body.querySelectorAll('[data-dl-act]').forEach(btn=>{
    btn.onclick=e=>{
      e.stopPropagation();
      runDlAction(btn.dataset.dlAct,btn.dataset.dlId,btn.dataset.dlPath||'');
    };
  });
  body.querySelectorAll('[data-dl-more]').forEach(btn=>{
    btn.onclick=e=>{
      e.stopPropagation();
      const d=(store.downloads||[]).find(x=>String(x.id)===String(btn.dataset.dlMore));
      const items=buildDlMenuItems(d);
      if(items.length)ctxMenu(e,items);
    };
  });
  body.querySelectorAll('.dl-row').forEach(row=>{
    row.oncontextmenu=e=>{
      e.preventDefault();
      const d=(store.downloads||[]).find(x=>String(x.id)===String(row.dataset.id));
      const items=buildDlMenuItems(d);
      if(items.length)ctxMenu(e,items);
    };
  });
}
const _dlNativeIcons=new Map();
const _dlNativeIconPending=new Set();
function hydrateDlNativeIcons(root){
  if(!root||typeof api?.downloadFileIcon!=='function')return;
  const nodes=[...root.querySelectorAll('.dl-ic[data-dl-ic-path]:not(.native)')];
  if(!nodes.length)return;
  const paths=[...new Set(nodes.map(el=>el.dataset.dlIcPath).filter(Boolean))];
  for(const p of paths){
    if(_dlNativeIcons.has(p)){
      const src=_dlNativeIcons.get(p);
      if(src){
        root.querySelectorAll('.dl-ic[data-dl-ic-path]').forEach(el=>{
          if(el.dataset.dlIcPath!==p||el.classList.contains('native'))return;
          el.className='dl-ic native';
          el.innerHTML=`<img src="${esc(src)}" alt="" draggable="false">`;
        });
      }
      continue;
    }
    if(_dlNativeIconPending.has(p))continue;
    _dlNativeIconPending.add(p);
    api.downloadFileIcon(p).then(src=>{
      _dlNativeIconPending.delete(p);
      const val=typeof src==='string'?src:'';
      if(_dlNativeIcons.size>=200){const fk=_dlNativeIcons.keys().next().value;if(fk!==undefined)_dlNativeIcons.delete(fk);}
      _dlNativeIcons.set(p,val);
      if(!val||!root.isConnected)return;
      root.querySelectorAll('.dl-ic[data-dl-ic-path]').forEach(el=>{
        if(el.dataset.dlIcPath!==p||el.classList.contains('native'))return;
        el.className='dl-ic native';
        el.innerHTML=`<img src="${esc(val)}" alt="" draggable="false">`;
      });
    }).catch(()=>{
      _dlNativeIconPending.delete(p);
      _dlNativeIcons.set(p,'');
    });
  }
}
function dlIconMeta(name){
  const ext=(String(name||'').split('.').pop()||'').toLowerCase();
  if(['dmg','pkg','exe','msi','apk','deb','rpm','appimage'].includes(ext))return {icon:'package',fmt:'pkg'};
  if(['zip','rar','7z','tar','gz','tgz','bz2','xz'].includes(ext))return {icon:'archive',fmt:'archive'};
  if(['xls','xlsx','csv'].includes(ext))return {icon:'file-text',fmt:'sheet'};
  if(['pdf'].includes(ext))return {icon:'file-text',fmt:'pdf'};
  if(['doc','docx','txt','md','rtf'].includes(ext))return {icon:'file-text',fmt:'doc'};
  if(['ppt','pptx'].includes(ext))return {icon:'file-text',fmt:'ppt'};
  if(['js','ts','jsx','tsx','json','html','css','py','sh','yml','yaml','xml','sql','go','rs','c','cpp','h','java'].includes(ext))return {icon:'code-2',fmt:'code'};
  if(['png','jpg','jpeg','gif','webp','svg','bmp','ico','heic'].includes(ext))return {icon:'image',fmt:'image'};
  if(['mp4','mov','mkv','webm','avi'].includes(ext))return {icon:'play-circle',fmt:'video'};
  if(['mp3','wav','flac','m4a','aac'].includes(ext))return {icon:'play-circle',fmt:'audio'};
  return {icon:'file',fmt:''};
}
function dlIconName(name){
  return dlIconMeta(name).icon;
}
function truncateDlFilename(name,maxLen=44){
  const raw=String(name||'');
  if(raw.length<=maxLen||maxLen<10)return raw;
  const dot=raw.lastIndexOf('.');
  const hasExt=dot>0&&dot<raw.length-1&&(raw.length-dot)<=9;
  const ext=hasExt?raw.slice(dot):'';
  const stem=hasExt?raw.slice(0,dot):raw;
  const budget=maxLen-ext.length-1;
  if(budget<=4)return raw.slice(0,Math.max(3,maxLen-1))+'…';
  const head=Math.ceil(budget*0.62),tail=Math.max(2,budget-head);
  return `${stem.slice(0,head)}…${stem.slice(-tail)}${ext}`;
}
function downloadsHTML(list){
  return list.map(d=>{
    const isPaused=d.state==='paused'||!!d.paused;
    const isProg=d.state==='progressing'&&!isPaused;
    const isDone=d.state==='completed';
    const isCancelled=d.state==='cancelled';
    const isInterrupted=d.state==='interrupted';
    const hasTotal=(d.total||0)>0;
    const pct=hasTotal?Math.min(100,Math.round((d.received||0)/d.total*100)):(isDone?100:0);
    const szText=isDone?fmtDlBytes(d.total||d.received):(hasTotal?`${fmtDlBytes(d.received)} / ${fmtDlBytes(d.total)}`:fmtDlBytes(d.received));
    const spdText=isProg&&d.speed>0?`${fmtDlBytes(d.speed)}/s`:'';
    const etaText=isProg&&hasTotal&&d.speed>0?fmtDlEta(d.total-d.received,d.speed):'';
    const icCls=isProg?'active':isPaused?'paused':isDone?'done':'err';
    const tagCls=icCls;
    const pctStr=hasTotal?pct+'%':'';
    const tagText=isProg?t('downloads.stateDownloading',{pct:pctStr}).trim():isPaused?t('downloads.statePaused',{pct:pctStr}).trim():isDone?'':isCancelled?t('downloads.stateCancelled'):isInterrupted?t('downloads.stateInterrupted'):esc(d.state);
    const barCls=isPaused?' paused':(isCancelled||isInterrupted)?' err':'';
    const moreBtn=`<button class="dl-btn ic-only dl-more" data-dl-more="${esc(d.id)}" title="${esc(t('downloads.moreActions'))}">${svg('more-horizontal',14)}</button>`;
    let acts='';
    if(isProg){
      acts=`<button class="dl-btn warn" data-dl-act="pause" data-dl-id="${esc(d.id)}" title="${esc(t('downloads.pauseTitle'))}">${svg('pause',13)}<span>${esc(t('downloads.pause'))}</span></button>${moreBtn}`;
    }else if(isPaused){
      acts=`<button class="dl-btn primary" data-dl-act="resume" data-dl-id="${esc(d.id)}" title="${esc(t('downloads.resumeTitle'))}">${svg('play',13)}<span>${esc(t('downloads.resume'))}</span></button>${moreBtn}`;
    }else if(isDone){
      acts=`${d.path?`<button class="dl-btn primary" data-dl-act="open" data-dl-id="${esc(d.id)}" data-dl-path="${esc(d.path)}" title="${esc(t('downloads.openFileTitle'))}">${svg('external-link',13)}<span>${esc(t('downloads.openFile'))}</span></button>`:''}${moreBtn}`;
    }else{
      acts=`${d.url?`<button class="dl-btn primary" data-dl-act="resume" data-dl-id="${esc(d.id)}" title="${esc(t('downloads.retryTitle'))}">${svg('rotate-cw',13)}<span>${esc(t('downloads.retry'))}</span></button>`:''}${moreBtn}`;
    }
    const nativeSrc=isDone&&d.path?_dlNativeIcons.get(d.path)||'':'';
    const icMeta=isDone?dlIconMeta(d.name):null;
    const icHtml=nativeSrc
      ?`<div class="dl-ic native" data-dl-ic-path="${esc(d.path)}"><img src="${esc(nativeSrc)}" alt="" draggable="false"></div>`
      :`<div class="dl-ic ${icCls}${icMeta?.fmt?' fmt-'+icMeta.fmt:''}"${isDone&&d.path?` data-dl-ic-path="${esc(d.path)}"`:''}>${svg(isDone?icMeta.icon:isPaused?'pause-circle':isProg?'file-down':'alert-circle',18)}</div>`;
    return `<div class="dl-row" data-id="${esc(d.id)}">
      ${icHtml}
      <div style="min-width:0;flex:1">
        <div style="font-size:13.5px;font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis" title="${esc(d.name)}">${esc(truncateDlFilename(d.name,44))}</div>
        <div class="dl-meta">
          ${tagText?`<span class="dl-tag ${tagCls}">${esc(tagText)}</span>`:''}
          <span>${szText}</span>
          ${spdText?`<span>${spdText}</span>`:''}
          ${etaText?`<span>${etaText}</span>`:''}
        </div>
        ${(isProg||isPaused)?`<div class="dl-bar${barCls}"><i style="width:${pct}%"></i></div>`:''}
      </div>
      <div class="dl-acts">${acts}</div>
    </div>`;
  }).join('')||`<p style="color:var(--muted);padding:24px 14px;text-align:center;font-size:13.5px">${esc(t('downloads.empty'))}</p>`;
}

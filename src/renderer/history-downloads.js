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
  const hostOf=u=>{try{return new URL(u).hostname.replace(/^www\./,'')}catch{return '其他'}};
  const fmtHM=(ts,showDate=false)=>{
    if(!ts)return '';
    const d=new Date(ts);
    const hm=`${String(d.getHours()).padStart(2,'0')}:${String(d.getMinutes()).padStart(2,'0')}`;
    if(!showDate)return hm;
    return `${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')} ${hm}`;
  };
  const dayBucket=ts=>{
    if(!ts)return '更早';
    const now=new Date(),t0=new Date(now.getFullYear(),now.getMonth(),now.getDate()).getTime();
    if(ts>=t0)return '今天';
    if(ts>=t0-864e5)return '昨天';
    if(ts>=t0-6*864e5)return '本周';
    return '更早';
  };
  const getLiveProfiles=()=>typeof getProfiles==='function'?getProfiles():(Array.isArray(store.profiles)?store.profiles:[]);
  const navs=[
    ['timeline','时间轴','clock-3',hist.length],
    ['sites','按网站分组','globe',new Set(hist.map(h=>hostOf(h.url))).size],
    ['search','搜索记录','search',shList.length],
    ['top','常访统计','star',Math.min(12,new Set(hist.map(h=>hostOf(h.url))).size)],
    ['accounts','按账号','users',2+getLiveProfiles().length],
  ];
  body.innerHTML=`
    <div class="wg-app">
      <div class="wg-side">
        <input id="ha-q" value="${esc(histAppQuery)}" placeholder="搜索标题、网址或搜索词…">
        ${navs.map(([k,n,ic,cnt])=>`<div class="wg-nav${histAppTab===k?' on':''}" data-ht="${k}">${svg(ic,15)}<span>${n}</span><span class="cnt">${cnt}</span></div>`).join('')}
        <div class="ha-clean">
          <div style="font-size:11px;font-weight:600;color:var(--muted);padding:0 10px 2px">快捷清理</div>
          <button id="ha-c1h">清理近 1 小时浏览记录</button>
          <button id="ha-cday">清理今日浏览记录</button>
          <button id="ha-call">清空全部浏览历史</button>
        </div>
      </div>
      <div class="ha-main">
        <div class="ha-top" id="ha-top"></div>
        <div class="ha-filters" id="ha-filters" style="display:none"></div>
        <div class="ha-body" id="ha-body"></div>
      </div>
    </div>`;
  const mainTop=body.querySelector('#ha-top'),filtersBar=body.querySelector('#ha-filters'),mainBody=body.querySelector('#ha-body'),qIn=body.querySelector('#ha-q');
  const renderHistoryGroups=(list,rangeKey='all',allowCollapse=true)=>{
    const order=['今天','昨天','本周','更早'],groups=new Map();
    list.forEach(h=>{const k=dayBucket(h.at||h.time);if(!groups.has(k))groups.set(k,[]);groups.get(k).push(h)});
    if(!list.length){mainBody.innerHTML='<div style="padding:36px 0;text-align:center;color:var(--muted);font-size:13px">暂无匹配的浏览记录</div>';return groups}
    const showKeys=rangeKey==='all'?order.filter(k=>groups.has(k)):(groups.has(rangeKey)?[rangeKey]:[]);
    mainBody.innerHTML=showKeys.map(k=>{
      const isCol=allowCollapse&&rangeKey==='all'&&histCollapsed.has(k);
      return `
      <div class="ha-grp${isCol?' collapsed':''}" data-gk="${k}">
        <div class="ha-ghd" data-toggle-gk="${k}"><span class="ha-gchev"><span>${isCol?'▸':'▾'}</span><span>${k}</span></span><span>${groups.get(k).length} 条</span></div>
        <div class="ha-rows">
        ${groups.get(k).map(h=>`
          <div class="ha-row" data-u="${esc(h.url)}" data-t="${esc(h.title||'')}" data-idx="${h._idx}">
            ${histSelectMode?`<input type="checkbox" class="ha-chk" data-cidx="${h._idx}" ${histSelected.has(h._idx)?'checked':''}>`:''}
            ${tileHTML(h.title||hostOf(h.url),h.url)}
            <div class="ha-meta"><div class="ha-t">${esc(h.title||h.url)}${h.accountKey!=='default'?`<span class="perm-st ${h.accountKey==='ai'?'ok':'sys'}" style="margin-left:6px;font-size:10px;padding:1px 6px;vertical-align:middle">${esc(h.accountLabel||(h.accountKey==='ai'?'AI 协同':'自定义账号'))}</span>`:''}</div><div class="ha-u">${esc(hostOf(h.url))} · ${esc(h.url)}</div></div>
            <span class="ha-tm">${fmtHM(h.at||h.time,k!=='今天')}</span>
            ${histSelectMode?'':`<button class="ha-del" data-didx="${h._idx}" title="删除此条">×</button>`}
          </div>`).join('')}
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
      openWeb(r.dataset.u,r.dataset.t||null,false,r);
    });
    return groups;
  };
  const renderMain=()=>{
    const ql=histAppQuery.trim().toLowerCase();
    const filtered=hist.map(h=>({...h,_idx:h._origIdx})).filter(h=>!ql||(h.title||'').toLowerCase().includes(ql)||(h.url||'').toLowerCase().includes(ql)||(h.accountLabel||'').toLowerCase().includes(ql));
    filtersBar.style.display=(histAppTab==='timeline'||histAppTab==='accounts')?'flex':'none';
    if(histAppTab==='timeline'){
      const selCount=histSelected.size;
      mainTop.innerHTML=`<b>浏览时间轴 <span style="font-size:12px;font-weight:500;color:var(--muted)">(${filtered.length})</span></b>
        <div style="display:flex;gap:8px;align-items:center">
          ${histSelectMode&&selCount?`<button class="btn danger" id="ha-bdel" style="padding:5px 12px;font-size:12px">删除所选 (${selCount})</button>`:''}
          <button class="btn ghost" id="ha-bsel" style="padding:5px 12px;font-size:12px">${histSelectMode?'退出批量':'批量管理'}</button>
        </div>`;
      mainTop.querySelector('#ha-bsel').onclick=()=>{histSelectMode=!histSelectMode;if(!histSelectMode)histSelected.clear();renderMain()};
      mainTop.querySelector('#ha-bdel')?.addEventListener('click',async()=>{
        store.history=(store.history||[]).filter((_,i)=>!histSelected.has(i));
        histSelected.clear();histSelectMode=false;
        await api.setStore({history:store.history});
        renderHistoryApp(body);toast('已删除所选历史记录');
      });
      const order=['今天','昨天','本周','更早'],cntByDay=new Map();
      filtered.forEach(h=>{const k=dayBucket(h.at||h.time);cntByDay.set(k,(cntByDay.get(k)||0)+1)});
      const ranges=[['all','全部',filtered.length],...order.map(k=>[k,k,cntByDay.get(k)||0])];
      if(histAppRange!=='all'&&!(cntByDay.get(histAppRange)||0))histAppRange='all';
      filtersBar.innerHTML=ranges.map(([k,lbl,cnt])=>`<button type="button" class="ha-fpill${histAppRange===k?' on':''}" data-hr="${k}"><span>${lbl}</span><span class="cnt">${cnt}</span></button>`).join('');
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
        ['all','全部账号',null,filtered.length],
        ['default','个人默认','#0a84ff',filtered.filter(h=>h.accountKey==='default').length],
        ...profList.map(p=>['prof:'+p.id,p.name||'自定义账号',p.color||'#af52de',filtered.filter(h=>h.accountKey==='prof:'+p.id).length]),
        ['ai','AI 协同','#10b981',filtered.filter(h=>h.accountKey==='ai').length],
      ];
      if(!accTabs.some(([k])=>k===histAppAccount))histAppAccount='all';
      const accFiltered=histAppAccount==='all'?filtered:filtered.filter(h=>h.accountKey===histAppAccount);
      const selCount=histSelected.size;
      mainTop.innerHTML=`<b>按账号浏览 <span style="font-size:12px;font-weight:500;color:var(--muted)">(${accFiltered.length})</span></b>
        <div style="display:flex;gap:8px;align-items:center">
          ${histSelectMode&&selCount?`<button class="btn danger" id="ha-bdel" style="padding:5px 12px;font-size:12px">删除所选 (${selCount})</button>`:''}
          <button class="btn ghost" id="ha-bsel" style="padding:5px 12px;font-size:12px">${histSelectMode?'退出批量':'批量管理'}</button>
        </div>`;
      mainTop.querySelector('#ha-bsel').onclick=()=>{histSelectMode=!histSelectMode;if(!histSelectMode)histSelected.clear();renderMain()};
      mainTop.querySelector('#ha-bdel')?.addEventListener('click',async()=>{
        store.history=(store.history||[]).filter((_,i)=>!histSelected.has(i));
        histSelected.clear();histSelectMode=false;
        await api.setStore({history:store.history});
        renderHistoryApp(body);toast('已删除所选历史记录');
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
      mainTop.innerHTML=`<b>${histAppTab==='top'?'常访站点排行':'按网站域名聚合'} <span style="font-size:12px;font-weight:500;color:var(--muted)">(${list.length} 个站点)</span></b>`;
      if(!list.length){mainBody.innerHTML='<div style="padding:36px 0;text-align:center;color:var(--muted);font-size:13px">暂无站点访问数据</div>';return}
      mainBody.innerHTML=(histAppTab==='top'?list.slice(0,15):list).map((g,rank)=>`
        <div class="ha-site-card" data-u="${esc(g.sampleUrl)}" data-t="${esc(g.sampleTitle)}">
          ${histAppTab==='top'?`<span style="width:20px;font-size:12px;font-weight:700;color:${rank<3?'#0a84ff':'var(--muted)'};text-align:center">${rank+1}</span>`:''}
          ${tileHTML(g.sampleTitle,g.sampleUrl)}
          <div style="flex:1;min-width:0">
            <div style="display:flex;align-items:center;justify-content:space-between;gap:8px">
              <b style="font-size:13.5px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(g.host)}</b>
              <span style="font-size:11.5px;color:var(--muted);flex:none">访问 ${g.count} 次</span>
            </div>
            ${histAppTab==='top'?`<div class="ha-bar"><i style="width:${Math.max(8,Math.round(g.count/maxC*100))}%"></i></div>`:`<div class="ha-u" style="margin-top:2px">${esc(g.sampleTitle)}</div>`}
          </div>
          ${histAppTab==='sites'?`<button class="btn danger" data-delhost="${esc(g.host)}" style="padding:4px 10px;font-size:11px;flex:none">删除该站</button>`:''}
        </div>`).join('');
      hydrateIcons(mainBody);
      mainBody.querySelectorAll('[data-delhost]').forEach(b=>b.onclick=async e=>{
        e.stopPropagation();
        const host=b.dataset.delhost;
        store.history=store.history.filter(h=>hostOf(h.url)!==host);
        await api.setStore({history:store.history});
        renderHistoryApp(body);toast(`已删除 ${host} 的全部浏览记录`);
      });
      mainBody.querySelectorAll('.ha-site-card').forEach(c=>c.onclick=()=>openWeb(c.dataset.u,c.dataset.t,false,c));
    }else if(histAppTab==='search'){
      const matched=shList.filter(it=>!ql||String(it.q||'').toLowerCase().includes(ql));
      mainTop.innerHTML=`<b>搜索词档案 <span style="font-size:12px;font-weight:500;color:var(--muted)">(${matched.length})</span></b>
        ${shList.length?`<button class="btn ghost" id="ha-sclr" style="padding:5px 12px;font-size:12px">清空搜索记录</button>`:''}`;
      mainTop.querySelector('#ha-sclr')?.addEventListener('click',()=>{
        store.searchHistory=[];save();renderHistoryApp(body);toast('已清空搜索记录');
      });
      if(!matched.length){mainBody.innerHTML='<div style="padding:36px 0;text-align:center;color:var(--muted);font-size:13px">暂无搜索记录</div>';return}
      mainBody.innerHTML=matched.map(it=>`
        <div class="ha-row" data-sq="${esc(it.q)}">
          <span class="cmd-ic" style="width:28px;height:28px;border-radius:8px;display:grid;place-items:center;background:rgba(175,82,222,.14);color:#8e3cc8;flex:none">${svg('search',14)}</span>
          <div class="ha-meta"><div class="ha-t">${esc(it.q)}</div><div class="ha-u">${esc(it.tag||'网页搜索')}</div></div>
          <span class="ha-tm">${fmtHM(it.at)}</span>
          <button class="ha-del" data-dsq="${esc(it.q)}" title="删除">×</button>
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
    await api.setStore({history:store.history});renderHistoryApp(body);toast('已清理近 1 小时浏览记录');
  };
  body.querySelector('#ha-cday').onclick=async()=>{
    const now=new Date(),t0=new Date(now.getFullYear(),now.getMonth(),now.getDate()).getTime();
    store.history=(store.history||[]).filter(h=>(h.at||h.time||0)<t0);
    await api.setStore({history:store.history});renderHistoryApp(body);toast('已清理今日浏览记录');
  };
  body.querySelector('#ha-call').onclick=()=>confirmDlg('清空浏览历史','确认永久清空全部浏览历史记录？',async()=>{
    store.history=[];await api.setStore({history:[]});renderHistoryApp(body);toast('浏览历史已清空');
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
  if(sec<60)return `剩余 ${sec} 秒`;
  const min=Math.floor(sec/60),s=sec%60;
  if(min<60)return `剩余 ${min} 分 ${s} 秒`;
  return `剩余 ${Math.floor(min/60)} 小时 ${min%60} 分`;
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
          <button class="dl-tab${dlFilterTab==='all'?' on':''}" data-dlf="all">全部 (${all.length})</button>
          <button class="dl-tab${dlFilterTab==='active'?' on':''}" data-dlf="active">进行中 (${activeCnt})</button>
          <button class="dl-tab${dlFilterTab==='done'?' on':''}" data-dlf="done">已完成 (${doneCnt})</button>
        </div>
      </div>
      <div style="display:flex;align-items:center;gap:6px">
        <button class="dl-btn" id="dl-open-dir" title="打开下载文件夹">${svg('folder-open',13)}<span>下载目录</span></button>
        <button class="dl-btn" id="dl-clear-done" title="仅清空已完成/已取消的下载记录，不删除本地文件">${svg('trash-2',13)}<span>清空下载记录</span></button>
      </div>
    </div>
    <div style="padding:12px 16px 20px" id="dl-list">${downloadsHTML(filtered)}</div>`;
  body.scrollTop=scrollTop;
  body.querySelectorAll('[data-dlf]').forEach(btn=>btn.onclick=()=>{dlFilterTab=btn.dataset.dlf;renderDownloadsApp(body)});
  body.querySelector('#dl-open-dir')?.addEventListener('click',()=>api.openDownloadDir());
  body.querySelector('#dl-clear-done')?.addEventListener('click',async()=>{
    await api.downloadClear();
    toast('已清空非进行中的下载记录');
  });
  body.querySelectorAll('[data-dl-act]').forEach(btn=>{
    btn.onclick=async e=>{
      e.stopPropagation();
      const act=btn.dataset.dlAct,id=btn.dataset.dlId,p=btn.dataset.dlPath||'';
      if(act==='pause'){await api.downloadPause(id)}
      else if(act==='resume'){
        const r=await api.downloadResume(id);
        if(r&&r.mode==='restarted')toast('已重新发起下载');
        else if(!r?.ok)toast('无法恢复该下载任务');
      }
      else if(act==='cancel'){await api.downloadCancel(id);toast('已取消下载')}
      else if(act==='open'){
        const r=await api.downloadOpen(p);
        if(!r?.ok)toast(r?.error||'无法打开文件');
      }
      else if(act==='show'){if(p)api.showFile(p)}
      else if(act==='remove'){
        await api.downloadRemove(id,false);
        toast('已删除下载记录（本地文件已保留）');
      }
      else if(act==='delete-file'){
        const rec=(store.downloads||[]).find(x=>String(x.id)===String(id));
        const fname=rec?.name||'该文件';
        confirmDlg('删除本地文件',`将把「${fname}」移至系统废纸篓，并同时删除此条下载记录？`,async()=>{
          const r=await api.downloadRemove(id,true);
          if(r?.ok)toast(r.fileDeleted?'已删除本地文件（已移至废纸篓）并移除记录':'文件已不存在，已移除下载记录');
          else toast(r?.error||'删除文件失败');
        });
      }
    };
  });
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
    const szText=hasTotal?`${fmtDlBytes(d.received)} / ${fmtDlBytes(d.total)}`:fmtDlBytes(d.received);
    const spdText=isProg&&d.speed>0?`${fmtDlBytes(d.speed)}/s`:'';
    const etaText=isProg&&hasTotal&&d.speed>0?fmtDlEta(d.total-d.received,d.speed):'';
    const icCls=isProg?'active':isPaused?'paused':isDone?'done':'err';
    const tagCls=icCls;
    const tagText=isProg?`下载中 ${hasTotal?pct+'%':''}`:isPaused?`已暂停 ${hasTotal?pct+'%':''}`:isDone?'已完成':isCancelled?'已取消':isInterrupted?'已中断':esc(d.state);
    const barCls=isPaused?' paused':(isCancelled||isInterrupted)?' err':'';
    let acts='';
    if(isProg){
      acts=`<button class="dl-btn warn" data-dl-act="pause" data-dl-id="${esc(d.id)}" title="暂停下载">${svg('pause',13)}<span>暂停</span></button>
            <button class="dl-btn danger" data-dl-act="cancel" data-dl-id="${esc(d.id)}" title="取消下载">${svg('x',13)}<span>取消</span></button>`;
    }else if(isPaused){
      acts=`<button class="dl-btn primary" data-dl-act="resume" data-dl-id="${esc(d.id)}" title="继续下载">${svg('play',13)}<span>继续</span></button>
            <button class="dl-btn danger" data-dl-act="cancel" data-dl-id="${esc(d.id)}" title="取消下载">${svg('x',13)}<span>取消</span></button>`;
    }else if(isDone){
      acts=`${d.path?`<button class="dl-btn primary" data-dl-act="open" data-dl-id="${esc(d.id)}" data-dl-path="${esc(d.path)}" title="打开本地文件">${svg('external-link',13)}<span>打开</span></button>
            <button class="dl-btn" data-dl-act="show" data-dl-id="${esc(d.id)}" data-dl-path="${esc(d.path)}" title="${api?.platform==='win32'?'在资源管理器中显示':'在访达中显示'}">${svg('folder-open',13)}<span>${api?.platform==='win32'?'文件夹':'访达'}</span></button>`:''}
            <button class="dl-btn" data-dl-act="remove" data-dl-id="${esc(d.id)}" title="仅删除此条下载记录，保留本地文件"><span>删记录</span></button>
            ${d.path?`<button class="dl-btn danger" data-dl-act="delete-file" data-dl-id="${esc(d.id)}" title="删除下载记录并将本地文件移至系统废纸篓">${svg('trash-2',13)}<span>删文件</span></button>`:''}`;
    }else{
      acts=`${d.url?`<button class="dl-btn primary" data-dl-act="resume" data-dl-id="${esc(d.id)}" title="重新下载">${svg('rotate-cw',13)}<span>重试</span></button>`:''}
            <button class="dl-btn" data-dl-act="remove" data-dl-id="${esc(d.id)}" title="仅删除此条下载记录"><span>删记录</span></button>`;
    }
    return `<div class="dl-row" data-id="${esc(d.id)}">
      <div class="dl-ic ${icCls}">${svg(isDone?'check-circle-2':isPaused?'pause-circle':isProg?'file-down':'alert-circle',18)}</div>
      <div style="min-width:0;flex:1">
        <div style="font-size:13.5px;font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis" title="${esc(d.name)}">${esc(d.name)}</div>
        <div class="dl-meta">
          <span class="dl-tag ${tagCls}">${tagText}</span>
          <span>${szText}</span>
          ${spdText?`<span>${spdText}</span>`:''}
          ${etaText?`<span>${etaText}</span>`:''}
        </div>
        ${(isProg||isPaused)?`<div class="dl-bar${barCls}"><i style="width:${pct}%"></i></div>`:''}
      </div>
      <div class="dl-acts">${acts}</div>
    </div>`;
  }).join('')||'<p style="color:var(--muted);padding:24px 14px;text-align:center;font-size:13.5px">暂无下载记录</p>';
}

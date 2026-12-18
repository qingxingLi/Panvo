// System apps (Settings, Web Store, History, Downloads, Widgets)
const SYSTEM={
 settings:{title:'设置',icon:'settings',w:880,h:600},
 store:{title:'网页商店',icon:'store',w:980,h:650},
 widgets:{title:'小组件库',icon:'layout-panel-left',w:940,h:620},
 history:{title:'历史记录',icon:'history',w:760,h:560},
 downloads:{title:'下载',icon:'download',w:700,h:520},
 trash:{title:'回收站',icon:'trash-2',w:720,h:540},
};
function openSystem(id,fromEl){
  const key='sys:'+id;
  if(windows.has(key)){
    showWindow(key);
    if(id==='downloads'||id==='trash'||id==='settings'||id==='history')fillSystem(id);
    return;
  }
  const s=SYSTEM[id];
  const isLight=id==='downloads'||id==='trash';
  makeWindow(key,{
    title:s.title,kind:'dom',width:s.w,height:s.h,fromEl,
    onOpenDone:()=>{
      if(!isLight&&windows.has(key)&&!windows.get(key).closing)fillSystem(id);
      renderDock();
    }
  });
  if(isLight)fillSystem(id);
}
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
let histAppTab='timeline',histAppQuery='',histAppRange='all',histCollapsed=new Set(),histSelectMode=false,histSelected=new Set();
function renderHistoryApp(body){
  if(!body)return;
  const allHist=Array.isArray(store.history)?store.history:[];
  const hist=allHist.map((h,origIdx)=>h&&!isPrivateHistoryUrl(h.url)?{...h,_origIdx:origIdx}:null).filter(Boolean);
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
  const navs=[
    ['timeline','时间轴','clock-3',hist.length],
    ['sites','按网站分组','globe',new Set(hist.map(h=>hostOf(h.url))).size],
    ['search','搜索记录','search',shList.length],
    ['top','常访统计','star',Math.min(12,new Set(hist.map(h=>hostOf(h.url))).size)],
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
  const renderMain=()=>{
    const ql=histAppQuery.trim().toLowerCase();
    const filtered=hist.map(h=>({...h,_idx:h._origIdx})).filter(h=>!ql||(h.title||'').toLowerCase().includes(ql)||(h.url||'').toLowerCase().includes(ql));
    filtersBar.style.display=histAppTab==='timeline'?'flex':'none';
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
      const order=['今天','昨天','本周','更早'],groups=new Map();
      filtered.forEach(h=>{const k=dayBucket(h.at||h.time);if(!groups.has(k))groups.set(k,[]);groups.get(k).push(h)});
      const ranges=[['all','全部',filtered.length],...order.map(k=>[k,k,(groups.get(k)||[]).length])];
      if(histAppRange!=='all'&&!(groups.get(histAppRange)||[]).length)histAppRange='all';
      filtersBar.innerHTML=ranges.map(([k,lbl,cnt])=>`<button type="button" class="ha-fpill${histAppRange===k?' on':''}" data-hr="${k}"><span>${lbl}</span><span class="cnt">${cnt}</span></button>`).join('');
      filtersBar.querySelectorAll('.ha-fpill').forEach(btn=>btn.onclick=()=>{
        histAppRange=btn.dataset.hr;
        if(histAppRange!=='all')histCollapsed.delete(histAppRange);
        renderMain();
        mainBody.scrollTop=0;
      });
      if(!filtered.length){mainBody.innerHTML='<div style="padding:36px 0;text-align:center;color:var(--muted);font-size:13px">暂无匹配的浏览记录</div>';return}
      const showKeys=histAppRange==='all'?order.filter(k=>groups.has(k)):(groups.has(histAppRange)?[histAppRange]:[]);
      mainBody.innerHTML=showKeys.map(k=>{
        const isCol=histAppRange==='all'&&histCollapsed.has(k);
        return `
        <div class="ha-grp${isCol?' collapsed':''}" data-gk="${k}">
          <div class="ha-ghd" data-toggle-gk="${k}"><span class="ha-gchev"><span>${isCol?'▸':'▾'}</span><span>${k}</span></span><span>${groups.get(k).length} 条</span></div>
          <div class="ha-rows">
          ${groups.get(k).map(h=>`
            <div class="ha-row" data-u="${esc(h.url)}" data-t="${esc(h.title||'')}" data-idx="${h._idx}">
              ${histSelectMode?`<input type="checkbox" class="ha-chk" data-cidx="${h._idx}" ${histSelected.has(h._idx)?'checked':''}>`:''}
              ${tileHTML(h.title||hostOf(h.url),h.url)}
              <div class="ha-meta"><div class="ha-t">${esc(h.title||h.url)}</div><div class="ha-u">${esc(hostOf(h.url))} · ${esc(h.url)}</div></div>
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
function fillSystem(id){
  const W=windows.get('sys:'+id);if(!W)return;
  const body=W.el.querySelector('.winbody');
  if(id==='settings'){body.innerHTML=settingsHTML();wireSettings(body)}
  if(id==='store'){renderStoreApp(body)}
  if(id==='widgets'){renderWidgetGalleryApp(body)}
  if(id==='history'){renderHistoryApp(body);api.getStore().then(s=>{if(s?.history){store.history=s.history;if(windows.has('sys:history'))renderHistoryApp(body)}}).catch(()=>{})}
  if(id==='downloads'){
    renderDownloadsApp(body);
  }
  if(id==='trash'){body.innerHTML=`<div style="height:100%;display:flex;flex-direction:column;overflow:hidden"><div style="display:flex;justify-content:space-between;align-items:center;padding:18px 18px 14px;flex:none">
    <b>${store.trash.length} 个项目</b><button class="btn danger" id="trash-empty">清空回收站</button></div>
    <div class="list" style="flex:1;min-height:0;overflow-y:auto;scrollbar-gutter:stable;padding:0 10px 18px 18px">${store.trash.map((b,i)=>`<div class="row" style="gap:12px">${tileHTML(b.title,b.url)}
      <div style="min-width:0;flex:1;display:flex;align-items:baseline;gap:10px;overflow:hidden">
        <b style="flex-shrink:0;max-width:42%;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(b.title)}</b>
        <span class="u" style="flex:1;min-width:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(b.url)}</span>
      </div>
      <span style="margin-left:auto;display:flex;gap:8px;flex-shrink:0"><button class="btn ghost" style="white-space:nowrap;flex-shrink:0" data-restore="${i}">恢复</button>
      <button class="btn danger" style="white-space:nowrap;flex-shrink:0" data-del="${i}">删除</button></span></div>`).join('')||'<p style="color:var(--muted)">回收站是空的</p>'}</div></div>`;
    hydrateIcons(body);body.querySelectorAll('.row .tile').forEach(t=>{t.style.width='38px';t.style.height='38px';t.style.fontSize='16px';t.style.flex='none'});
    body.querySelectorAll('[data-restore]').forEach(btn=>btn.onclick=()=>{
      const b=store.trash.splice(+btn.dataset.restore,1)[0];
      b.onDesktop=!!b.onDesktop;
      store.bookmarks.push(b);
      save();renderDesktop();renderDock();renderLaunchpad($('#lp-search')?.value.trim()||'',true);fillSystem('trash');
      toast(b.title+(b.onDesktop?' 已恢复到桌面与启动台':' 已恢复到启动台'))});
    body.querySelectorAll('[data-del]').forEach(btn=>btn.onclick=()=>{
      const b=store.trash[+btn.dataset.del];
      confirmDlg('永久删除',`永久删除「${b.title}」？`,()=>{store.trash.splice(+btn.dataset.del,1);save();renderDesktop();renderDock();fillSystem('trash')})});
    body.querySelector('#trash-empty').onclick=()=>confirmDlg('清空回收站','永久删除全部项目？',()=>{
      store.trash=[];save();renderDesktop();renderDock();fillSystem('trash')});}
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
            <button class="dl-btn" data-dl-act="show" data-dl-id="${esc(d.id)}" data-dl-path="${esc(d.path)}" title="在访达中显示">${svg('folder-open',13)}<span>访达</span></button>`:''}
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
let setTab='general';
let setSubPage='';
let setSubReturnScroll=0;
let mcpCfgMode='stdio';
let notifyOpenKey='';
let setSearchQuery='';
const SHORTCUT_DEFS=[
  ['cmd-palette','聚焦搜索 / 命令','CmdOrCtrl+K'],
  ['focus-address','地址栏编辑','CmdOrCtrl+L'],
  ['new-window','新建窗口','CmdOrCtrl+N'],
  ['close-window','关闭当前标签','CmdOrCtrl+W'],
  ['switch-window','快速切换窗口','Alt+Tab'],
  ['back','后退','CmdOrCtrl+['],
  ['forward','前进','CmdOrCtrl+]'],
  ['reload','刷新页面','CmdOrCtrl+R'],
  ['hard-reload','强制刷新','Shift+CmdOrCtrl+R'],
  ['toggle-focus-mode','专注模式','Shift+CmdOrCtrl+F'],
  ['star-current','收藏到桌面','CmdOrCtrl+D'],
  ['reopen-tab','恢复关闭标签','Shift+CmdOrCtrl+T'],
  ['find','页内查找','CmdOrCtrl+F'],
];
function formatAccelDisplay(accel){
  if(!accel)return '未设置';
  return String(accel)
    .replace(/Shift\+/gi,'⇧')
    .replace(/Control\+|Ctrl\+/gi,'⌃')
    .replace(/Alt\+|Option\+/gi,'⌥')
    .replace(/CmdOrCtrl\+|Cmd\+|Command\+/gi,'⌘')
    .replace(/ArrowUp/gi,'↑').replace(/ArrowDown/gi,'↓').replace(/ArrowLeft/gi,'←').replace(/ArrowRight/gi,'→');
}
const SYSTEM_RESERVED_ACCELS={
  'cmdorctrl+q':'macOS 退出应用','cmdorctrl+h':'macOS 隐藏应用','cmdorctrl+tab':'macOS 系统切换应用',
  'cmdorctrl+space':'macOS 聚焦搜索','cmdorctrl+c':'系统复制','cmdorctrl+v':'系统粘贴',
  'cmdorctrl+x':'系统剪切','cmdorctrl+z':'系统撤销','cmdorctrl+a':'系统全选',
  'cmdorctrl+m':'窗口最小化','cmdorctrl+,':'打开设置','cmdorctrl+p':'打印页面',
};
function checkShortcutOccupancy(id,accel,curMap){
  const norm=String(accel||'').toLowerCase();
  if(!norm)return null;
  if(SYSTEM_RESERVED_ACCELS[norm])return {type:'system',reason:`已被系统占用（${SYSTEM_RESERVED_ACCELS[norm]}）`};
  const dup=SHORTCUT_DEFS.find(([oid,,def])=>oid!==id&&((curMap?.[oid]||def).toLowerCase()===norm));
  if(dup)return {type:'internal',reason:`与「${dup[1]}」冲突`};
  return null;
}
function eventToAccel(e){
  const k=e.key;
  if(['Meta','Control','Shift','Alt','CapsLock'].includes(k))return null;
  if(!e.metaKey&&!e.ctrlKey&&!e.altKey)return null;
  const parts=[];
  if(e.ctrlKey)parts.push('Control');
  if(e.altKey)parts.push('Alt');
  if(e.shiftKey)parts.push('Shift');
  if(e.metaKey)parts.push('CmdOrCtrl');
  let key=k.length===1?k.toUpperCase():k;
  if(key===' ')key='Space';
  parts.push(key);
  return parts.join('+');
}
const SET_GROUPS=[
  [
    {id:'general',name:'通用',icon:'settings',bg:'#8e8e93'},
    {id:'appearance',name:'外观与壁纸',icon:'sun',bg:'linear-gradient(180deg,#38bdf8,#007aff)'},
    {id:'desktop',name:'桌面与程序坞',icon:'layout-grid',bg:'linear-gradient(180deg,#6366f1,#4f46e5)'},
  ],
  [
    {id:'network',name:'网络与代理',icon:'globe',bg:'linear-gradient(180deg,#34c759,#16a34a)'},
    {id:'browser',name:'浏览器',icon:'monitor',bg:'linear-gradient(180deg,#0a84ff,#0051d5)'},
    {id:'extensions',name:'拓展插件',icon:'puzzle',bg:'linear-gradient(180deg,#14b8a6,#0f766e)'},
    {id:'ai',name:'AI 协同',icon:'monitor',bg:'linear-gradient(180deg,#06b6d4,#0891b2)'},
  ],
  [
    {id:'notifications',name:'通知与提醒',icon:'bell',bg:'linear-gradient(180deg,#ff453a,#e11d48)'},
    {id:'privacy',name:'隐私与安全',icon:'lock',bg:'linear-gradient(180deg,#a855f7,#7c3aed)'},
    {id:'permissions',name:'系统权限',icon:'shield',bg:'linear-gradient(180deg,#fb923c,#f97316)'},
  ],
  [
    {id:'about',name:'关于',icon:'info',bg:'#636366'},
  ],
];
const SET_SEARCH_INDEX=[
  {tab:'general',title:'默认搜索引擎',desc:'11 个内置引擎与自定义网址添加',kw:'搜索 引擎 必应 google bing 百度 自定义'},
  {tab:'general',title:'启动行为与默认浏览模式',desc:'恢复上次窗口、工作区自启、自动手机/电脑模式阈值、设为默认浏览器',kw:'启动 恢复 工作区 默认浏览器 自动 手机 电脑 阈值'},
  {tab:'general',title:'下载设置',desc:'自定义下载保存目录与下载前询问',kw:'下载 路径 目录 保存 download'},
  {tab:'general',title:'语言与字体',desc:'界面语言、网页默认字体与字号调节',kw:'语言 字体 字号 font language'},
  {tab:'general',title:'快捷键速查',desc:'全局与窗口操作快捷键一览',kw:'快捷键 手势 ⌘ 键盘'},
  {tab:'appearance',title:'外观模式（浅色 / 深色 / 自动）',desc:'切换白天与黑夜主题',kw:'外观 主题 深色 浅色 暗黑 自动 dark light'},
  {tab:'appearance',title:'内置 Panvo 岛屿与海鸥壁纸',desc:'4 套珊瑚岛与海鸥主题高清壁纸 + 必应与本地壁纸',kw:'壁纸 必应 bing 每日 本地 岛屿 海鸥 panvo cayo'},
  {tab:'desktop',title:'程序坞图标大小',desc:'调节底部程序坞图标尺寸',kw:'程序坞 dock 大小 图标'},
  {tab:'desktop',title:'桌面小组件与布局',desc:'管理桌面小组件、恢复默认布局或清空桌面',kw:'桌面 小组件 网格 布局 恢复 默认 清空'},
  {tab:'network',title:'智能 VPN 代理分流',desc:'国内直连、海外走系统代理',kw:'代理 vpn 分流 pac clash surge shadowrocket 网络'},
  {tab:'network',title:'自定义代理地址',desc:'手动填写 HTTP / SOCKS5 代理端口',kw:'代理 地址 端口 7890 socks5'},
  {tab:'browser',title:'后台窗口休眠与性能优化',desc:'内存节省程序、休眠时长、白名单、CDN 预连接与硬件加速',kw:'性能 休眠 内存 节省 白名单 预连接 硬件加速'},
  {tab:'browser',title:'已定制站点管理',desc:'集中查看与重置所有独立配置过的网站',kw:'站点 管理 独立 设置 重置 缩放 代理'},
  {tab:'browser',title:'Chromium 内核与登录态',desc:'查看内核版本与本地 Cookie 存储',kw:'浏览器 内核 chrome chromium cookie 登录'},
  {tab:'extensions',title:'拓展插件管理',desc:'内置净化插件与已安装 Chrome 扩展一键管理',kw:'插件 扩展 拓展 chrome extension 广告 深色'},
  {tab:'ai',title:'AI 协同与本地 MCP 服务',desc:'内置本地 MCP 连接器、AI 独立隔离容器、Cursor / Claude 接入配置与人工接管',kw:'ai mcp 协同 agent 隔离容器 cursor claude gemini 自动化 人工接管 token 端口'},
  {tab:'notifications',title:'网页实时通知与提醒方式',desc:'横幅 / 提醒 / 无、提示音、消息预览、勿扰模式与角标控制',kw:'通知 提醒 横幅 声音 角标 勿扰 预览 实时 消息 notification alert'},
  {tab:'notifications',title:'网站通知管理与后台保活',desc:'按网站单独开关通知、设置提醒方式及关窗后后台实时保活',kw:'网站 通知 后台 保活 gmail 微信 飞书 钉钉 角标'},
  {tab:'privacy',title:'浏览数据与 Cookie 清理',desc:'查看每个网站的 Cookie/数据大小并按项选择清理',kw:'隐私 浏览数据 cookie 缓存 清理 存储'},
  {tab:'privacy',title:'网页权限策略',desc:'按摄像头/麦克风/定位/通知/剪贴板自定义放行/询问/禁止',kw:'网站 权限 放行 询问 禁止 摄像头 麦克风 通知'},
  {tab:'privacy',title:'密码管理与自动填写',desc:'保存与自动填写网站账号密码',kw:'密码 账号 自动填写 保存 password'},
  {tab:'privacy',title:'启动台隐私空间密码',desc:'设置或修改隐私分组访问密码',kw:'隐私 空间 密码 锁 pin'},
  {tab:'permissions',title:'本地网络权限（内网 NAS）',desc:'访问局域网路由器 / 飞牛 NAS 等内网服务',kw:'权限 本地网络 内网 nas 192.168 局域网'},
  {tab:'permissions',title:'日历 / 摄像头 / 麦克风 / 录屏 / Touch ID',desc:'集中检测并跳转授权 macOS 系统权限',kw:'系统 权限 日历 摄像头 麦克风 录屏 屏幕录制 touchid 通知 文件'},
  {tab:'about',title:'关于 Panvo',desc:'正式版本号 V1.0、GitHub 检查更新、导出日志数据与内核信息',kw:'关于 版本 v1.0 更新 检查更新 自动更新 github 日志 导出日志 诊断 electron 数据目录 about panvo update log'},
];
const SET_TAB_I18N={
  'zh-CN':{general:'通用',appearance:'外观与壁纸',desktop:'桌面与程序坞',network:'网络与代理',browser:'浏览器',extensions:'拓展插件',ai:'AI 协同',notifications:'通知与提醒',privacy:'隐私与安全',permissions:'系统权限',about:'关于'},
  'zh-TW':{general:'一般',appearance:'外觀與桌布',desktop:'桌面與 Dock',network:'網路與代理',browser:'瀏覽器',extensions:'擴充功能',ai:'AI 協同',notifications:'通知與提醒',privacy:'隱私權與安全性',permissions:'系統權限',about:'關於'},
  'en-US':{general:'General',appearance:'Appearance',desktop:'Desktop & Dock',network:'Network & Proxy',browser:'Browser',extensions:'Extensions',ai:'AI Collab',notifications:'Notifications',privacy:'Privacy & Security',permissions:'Permissions',about:'About'},
};
const UI_DICT_EN={
  '通用':'General','外观与壁纸':'Appearance','桌面与程序坞':'Desktop & Dock','网络与代理':'Network & Proxy',
  '浏览器':'Browser','拓展插件':'Extensions','AI 协同':'AI Collab','通知与提醒':'Notifications',
  '隐私与安全':'Privacy & Security','系统权限':'Permissions','关于':'About','桌面级浏览器':'Desktop Web OS',
  '搜索设置…':'Search settings…','搜索结果':'Search Results',
  '启动台':'Launchpad','网页商店':'Web Store','历史':'History','历史记录':'History','设置':'Settings',
  '下载':'Downloads','下载管理':'Downloads','回收站':'Trash','小组件库':'Widgets','桌面小组件':'Desktop Widgets',
  '搜索引擎':'Search Engine','默认搜索引擎':'Default Search Engine','自定义搜索引擎':'Custom Search Engines',
  '已添加引擎':'Added Engines','添加新引擎':'Add Engine','添加引擎':'Add Engine','暂无自定义搜索引擎':'No custom search engines',
  '设为默认':'Set Default','删除引擎':'Delete Engine','当前默认':'Default','引擎名称':'Engine name','搜索网址（含 {q}）':'Search URL (with {q})',
  '启动与浏览模式':'Startup & Browsing','启动时行为':'On Startup','打开空白桌面':'Open Blank Desktop','恢复上次窗口':'Restore Previous Windows',
  '自动打开工作区':'Open Workspace','启动工作区套件':'Startup Workspace','默认浏览模式':'Default Browse Mode',
  '自动适配':'Auto','电脑版':'Desktop','手机版':'Mobile','手机版宽度阈值':'Mobile Width Threshold',
  '系统默认浏览器':'Default Browser','已是默认':'Default','未设为默认':'Not Default','已设为默认':'Default','检测中…':'Checking…','请在系统弹窗确认':'Confirm in system dialog',
  '下载设置':'Downloads','下载保存位置':'Download Location','目录操作…':'Actions…','更改保存目录…':'Change Folder…','在访达中打开':'Show in Finder',
  '下载前询问保存位置':'Ask Where to Save Each File',
  '语言与字体':'Language & Fonts','界面与首选语言':'Interface & Language','网页默认字体':'Default Web Font','系统默认':'System Default',
  '苹方无衬线':'PingFang Sans','宋体衬线':'Songti Serif','等宽字体':'SF Mono','网页默认字号':'Default Font Size',
  '数据与快捷键':'Data & Shortcuts','已收藏网站':'Bookmarked Sites','浏览历史记录':'Browsing History','自定义快捷键':'Keyboard Shortcuts',
  '快捷键管理':'Keyboard Shortcuts','快捷键列表':'Shortcut List','快捷键维护':'Shortcut Tools','选择操作…':'Actions…',
  '检测占用冲突':'Check Conflicts','恢复全部默认':'Reset All Defaults','未设置':'Unset','按下组合键…':'Press keys…',
  '聚焦搜索 / 命令':'Search / Command','地址栏编辑':'Edit Address Bar','新建窗口':'New Window','关闭当前标签':'Close Tab',
  '快速切换窗口':'Switch Window','后退':'Back','前进':'Forward','刷新页面':'Reload','强制刷新':'Hard Reload',
  '专注模式':'Focus Mode','收藏到桌面':'Bookmark to Desktop','恢复关闭标签':'Reopen Closed Tab','页内查找':'Find in Page',
  '昼夜主题':'Theme','液态玻璃昼夜切换':'Liquid Glass Theme Toggle','浅色':'Light','深色':'Dark','跟随系统':'Auto',
  '当前壁纸':'Current Wallpaper','更换壁纸…':'Change…','换一张必应壁纸':'Next Bing Wallpaper','恢复今日必应':'Today\'s Bing','选择本地图片…':'Choose Local Image…',
  '本地自定义壁纸':'Custom Local Wallpaper','必应每日壁纸':'Bing Daily Wallpaper','Panvo 专属壁纸':'Panvo Wallpapers',
  '程序坞':'Dock','程序坞图标大小':'Dock Icon Size','桌面网格与小组件':'Desktop Grid & Widgets','管理桌面小组件':'Manage Widgets',
  '桌面布局':'Desktop Layout','恢复默认布局':'Restore Default Layout','清空桌面':'Clear Desktop',
  '智能分流':'Smart Routing','智能 VPN 代理分流':'Smart Proxy Routing','系统代理状态':'System Proxy','重新检测':'Re-check',
  '手动覆盖':'Manual Override','自定义代理地址':'Custom Proxy','留空跟随系统代理':'Empty to follow system proxy',
  '性能与内存节省':'Performance & Memory','后台窗口自动休眠':'Auto-Sleep Background Tabs','闲置休眠时长':'Sleep After',
  '15 分钟':'15 min','30 分钟':'30 min','60 分钟':'60 min','2 小时':'2 hr',
  '永不休眠白名单':'Never-Sleep Whitelist','添加域名':'Add Domain','输入域名或网址，回车添加':'Domain or URL, press Enter',
  '常用邮箱域名预设':'Common Mail Presets','一键补全':'Add Presets','暂无白名单域名':'No whitelisted domains',
  'CDN 预连接与后退缓存':'CDN Preconnect & BFCache','站点与内核':'Sites & Engine','已定制站点管理':'Customized Sites',
  '暂无独立配置站点':'No customized sites','重置全部站点配置':'Reset All Site Prefs','全部重置':'Reset All','重置':'Reset',
  '自动模式':'Auto','阅读模式':'Reader','直连':'Direct','走代理':'Proxy','静音':'Muted','无痕':'Incognito',
  '渲染内核':'Rendering Engine','登录状态持久化':'Persistent Sessions','已开启':'Enabled','网页磁盘缓存':'Disk Cache','清除缓存':'Clear Cache',
  '内置净化与增强':'Built-in Enhancements','广告与弹窗净化':'Ad & Popup Blocker','解除复制与右键限制':'Allow Copy & Context Menu',
  '强制网页深色适配':'Force Dark Mode','视频倍速与画中画':'Video Speed & PiP','网页双语翻译':'Bilingual Page Translate',
  'Chrome 扩展管理':'Chrome Extensions','安装本地扩展':'Install Extension','安装方式…':'Install…','安装 ZIP 压缩包':'Install ZIP Package',
  '加载已解压目录':'Load Unpacked Folder','工具栏固定插件':'Toolbar Pinned Extensions','已安装扩展':'Installed Extensions',
  '尚未加载本地 Chrome 扩展':'No Chrome extensions installed','操作…':'Actions…','打开插件界面':'Open UI','移除扩展':'Remove','移除':'Remove',
  '全局展示策略':'Global Display','默认向所有网站展示固定插件':'Show Pinned Extensions on All Sites','全局固定列表':'Global Pinned List',
  '暂无可固定的扩展':'No pinnable extensions','按网站独立固定':'Per-Site Pins','添加站点':'Add Site','暂无可选站点':'No available sites',
  '站点规则':'Site Rule','恢复默认':'Reset Default','正在加载…':'Loading…','正在读取…':'Loading…',
  '本地 MCP 服务':'Local MCP Server','启用本地 MCP 服务':'Enable Local MCP Server','服务状态':'Status','读取中…':'Loading…',
  '● 运行中':'● Running','已停止':'Stopped','监听端口':'Port','应用端口':'Apply Port','访问令牌':'Access Token',
  '令牌操作…':'Token…','复制令牌':'Copy Token','重新生成令牌':'Regenerate Token',
  '允许 AI 执行页面脚本 (browser_eval)':'Allow AI Page Script Execution (browser_eval)',
  '默认关闭以防任意 JS 注入；仅在深度调试时按需开启':'Disabled by default to prevent arbitrary JS execution; enable only when needed',
  '外部客户端接入':'External Client Config','接入协议':'Protocol','Stdio 桥接':'Stdio Bridge','正在生成配置…':'Generating config…',
  '客户端配置 JSON':'Client Config JSON','复制配置':'Copy Config','窗口与隔离容器':'Windows & Sandbox',
  '活跃 AI 协同窗口':'Active AI Windows','运行中的协同窗口':'Running AI Windows','当前无活跃 AI 协同窗口':'No active AI windows',
  '待接管':'Takeover','窗口操作…':'Window…','聚焦接管':'Focus & Take Over','关闭窗口':'Close Window',
  'AI 隔离容器数据':'AI Container Data','立即清理':'Clear Now',
  '全局提醒':'Global Alerts','允许网页发送通知':'Allow Web Notifications','勿扰模式':'Do Not Disturb',
  '无':'None','横幅':'Banners','提醒':'Alerts','播放通知提示音':'Play Notification Sound',
  '显示消息预览':'Show Previews','始终显示':'Always','仅窗口激活时':'When Active','从不显示':'Never',
  '桌面与程序坞角标':'Desktop & Dock Badges','未读数上升兜底提醒':'Fallback Unread Alerts','防刷屏冷却时间':'Cooldown',
  '不限制':'None','5 秒':'5 sec','12 秒':'12 sec','30 秒':'30 sec','60 秒':'60 sec',
  '网站与诊断':'Sites & Diagnostics','网站通知管理':'Site Notifications','测试与系统设置':'Test & System',
  '发送测试通知':'Send Test Notification','macOS 通知设置':'macOS Notifications',
  '添加网站':'Add Site','网站域名或网址':'Site domain or URL','名称（可选）':'Name (optional)','暂无已配置通知的网站':'No configured sites',
  '保活':'Live','提醒方式':'Alert Style','提示音':'Sound','图标角标':'Badge','消息预览':'Preview','关窗后后台保活':'Background Keep-Alive',
  '站点操作':'Site Actions','跟随全局':'Follow Global','开启':'On','显示':'Show','隐藏':'Hide','仅激活时':'When Active',
  '打开网站':'Open Site','清除未读角标':'Clear Badge','恢复默认规则':'Reset Rule',
  '数据与账号管理':'Data & Accounts','网站数据与 Cookie 列表':'Site Data & Cookies','网站数据与 Cookie':'Site Data & Cookies',
  '查看详情':'Details','已保存的密码':'Saved Passwords','管理':'Manage','多账号隔离容器':'Account Containers',
  '隐私空间访问密码':'Privacy Vault Passcode','未设置':'Not Set','修改密码':'Change','设置密码':'Set Passcode',
  '网页权限策略':'Site Permissions','摄像头':'Camera','麦克风':'Microphone','地理位置':'Location','桌面通知':'Notifications',
  '剪贴板读写':'Clipboard','受保护媒体 (DRM)':'Protected Media (DRM)','默认放行':'Allow','询问批准':'Ask','禁止放行':'Deny',
  '快速清理':'Quick Clear','存储占用统计':'Storage Usage','统计中…':'Calculating…','刷新':'Refresh',
  '网页缓存':'Cache','本地存储':'Local Storage','浏览历史':'History','清理所选':'Clear Selected','网站列表':'Site List',
  '暂无站点 Cookie 数据':'No site cookie data','清理':'Clear',
  '自动填充与钥匙串':'Autofill & Keychain','允许保存网站密码':'Offer to Save Passwords','自动填写已保存密码':'Auto-Fill Saved Passwords',
  '同步至 macOS 系统钥匙串':'Sync with macOS Keychain','手动添加密码':'Add Password','域名（如 github.com）':'Domain (e.g. github.com)',
  '账号':'Username','密码':'Password','保存密码':'Save','从 macOS 钥匙串导入':'Import from macOS Keychain','读取导入':'Import',
  '密码列表':'Saved Passwords','暂无已保存的密码':'No saved passwords','复制密码':'Copy Password','显示 / 隐藏密码':'Show / Hide','删除密码':'Delete Password',
  '新建隔离容器':'New Container','容器名称':'Container name','海蓝':'Blue','翠绿':'Green','暖橙':'Orange','紫罗兰':'Purple','洋红':'Magenta',
  '新建容器':'Create','已有容器':'Containers','清理登录数据':'Clear Data','删除容器':'Delete Container',
  '网络与日历':'Network & Calendar','本地网络':'Local Network','系统管理':'System','前往设置':'Open Settings','系统日历':'Calendar',
  '音视频与录屏':'Audio, Video & Screen','屏幕录制':'Screen Recording','授权':'Authorize','请求授权':'Authorize',
  '已授权':'Granted','已拒绝':'Denied','未授权':'Not Set','可用':'Available','不可用':'Unavailable',
  '身份认证与文件':'Auth & Files','Touch ID 认证':'Touch ID','测试验证':'Test Auth','系统通知权限':'Notifications','文件与文件夹':'Files & Folders',
  'Chromium 内核':'Chromium','Electron 框架':'Electron','运行环境':'Runtime','本机数据目录':'Data Directory',
  '软件更新':'Software Update','检查更新':'Check for Updates','检查中…':'Checking…','前往下载':'Download Update',
  '自动检查并提示更新':'Auto-check & Notify Updates','GitHub 更新源':'GitHub Update Source','保存':'Save',
  '日志与诊断':'Logs & Diagnostics','运行日志状态':'Runtime Logs','导出日志数据…':'Export Logs…','打开日志目录':'Open Logs Folder',
  '开源与反馈':'Open Source & Feedback','开源协议':'License','GitHub 仓库':'GitHub Repository','问题反馈 (Issues)':'Report an Issue',
  '全部':'All','书签':'Bookmarks','已打开':'Open','快捷命令':'Commands','取消':'Cancel','确定':'OK','保存':'Save','完成':'Done','添加':'Add',
  '全选':'Select All','立即锁定':'Lock Now','隐私空间已解锁':'Privacy Vault Unlocked','忘记密码？':'Forgot Passcode?',
  '编辑书签':'Edit Bookmark','更换图标':'Change Icon','移入回收站':'Move to Trash','移动到分组…':'Move to Group…','删除分组':'Delete Group',
  '新建自定义分组':'New Custom Group','重新抓取':'Refetch','清除标记':'Clear Marks','选中失效项':'Select Broken',
  '搜索应用与网站':'Search apps & sites','输入网址、搜索网页，或搜索已开窗口 / 书签 / 历史…':'Enter URL, search web, or find tabs / bookmarks / history…',
  '切换白天/黑夜模式':'Toggle Light / Dark','切换必应壁纸':'Next Bing Wallpaper','管理桌面小组件':'Manage Widgets',
  '编辑桌面布局（移动图标/小组件）':'Edit Desktop Layout','自动整理图标（紧凑排列）':'Auto-Arrange Icons (Compact)','按名称排序图标':'Sort Icons by Name',
  '重置桌面网格布局':'Reset Desktop Grid','清空回收站':'Empty Trash','清除历史':'Clear History','清空全部':'Clear All',
  '最近访问':'Recent','待办事项':'To-Do','工作区快启':'Workspaces','天气':'Weather','时钟':'Clock','媒体播放':'Now Playing',
  '网页设置':'Site Settings','关闭':'Close','最小化':'Minimize','还原':'Restore',
  '新建网页窗口':'New Web Window','新建无痕窗口':'New Incognito Window','新建书签':'New Bookmark',
  '小组件':'Widgets','桌面整理':'Desktop Layout','窗口管理':'Windows','全局搜索与命令 (⌘K)':'Search & Commands (⌘K)',
  '关于 Panvo':'About Panvo','管理桌面小组件…':'Manage Desktop Widgets…',
  '切换必应每日壁纸':'Next Bing Wallpaper','选择本地壁纸…':'Choose Local Wallpaper…','恢复必应每日壁纸':'Restore Bing Wallpaper',
  '浅色外观':'Light Appearance','深色外观':'Dark Appearance','跟随系统外观':'System Appearance',
  '✓ 浅色外观':'✓ Light Appearance','✓ 深色外观':'✓ Dark Appearance','✓ 跟随系统外观':'✓ System Appearance',
  '全部最小化（显示桌面）':'Minimize All (Show Desktop)','恢复刚关闭的标签页 (⇧⌘T)':'Reopen Closed Tab (⇧⌘T)',
  '将剪贴板链接存为书签':'Save Clipboard Link as Bookmark','打开':'Open','在新窗口打开':'Open in New Window',
  '多开账号容器':'Open in Container','开启后台消息提醒':'Enable Background Alerts','✓ 后台消息提醒（已开启）':'✓ Background Alerts (On)',
  '从程序坞移除':'Remove from Dock','固定到程序坞':'Pin to Dock','移出桌面':'Remove from Desktop',
  '删除':'Delete','永久删除':'Delete Permanently','恢复':'Restore','重命名':'Rename','编辑':'Edit',
  '上下拖动调整程序坞大小':'Drag up/down to resize Dock',
  '系统应用':'System Apps','隐私空间':'Privacy Vault','失效':'Broken','疑似失效':'Possibly Broken',
  '未分组':'Ungrouped','效率工具':'Productivity','AI 与开发':'AI & Dev','影音娱乐':'Media',
  '资讯阅读':'News & Reading','购物生活':'Shopping','社交社区':'Social','办公文档':'Office & Docs',
  '设计创意':'Design','学习教育':'Learning','金融理财':'Finance','常用工具':'Utilities',
  '商店管理':'Store Settings','已添加':'Added','未添加':'Not Added','立即更新':'Update Now',
  '清除':'Clear','清除检测记录':'Clear Scan History','网站有效性检测':'Site Health Check',
  '自动隐藏疑似失效网站':'Auto-Hide Broken Sites','开启后，商店列表会自动过滤已检出失效的网站':'Automatically hide broken sites in Store',
  '网站目录源与备份':'Catalog Sources & Backup','仅内置精选目录':'Built-in Catalog Only',
  '本地离线 727 个精选中文网站':'727 curated offline sites','GitHub 开源 · 自动增量合并':'GitHub Open Source · Auto Merge',
  'WebStack 经典导航':'WebStack Classic','自定义订阅源（可选）':'Custom Feed URL (Optional)',
  '粘贴自建 store.json 或 webstack.yml 链接…':'Paste store.json or webstack.yml URL…',
  '本地 JSON 目录导入与导出':'Import / Export Local JSON','有效性检测 · 收录与更新':'Health Check · Catalog & Updates',
  '正在加载网页商店目录…':'Loading Web Store catalog…','开始检测':'Start Scan','导出目录':'Export','导入目录':'Import',
  '浏览时间轴':'Timeline','按网站':'By Site','按时间':'By Time','搜索标题、网址或搜索词…':'Search title, URL, or query…',
  '快捷清理':'Quick Clear','清理近 1 小时浏览记录':'Clear Last Hour','清理今日浏览记录':'Clear Today',
  '清空全部浏览历史':'Clear All History','暂无匹配的历史记录':'No matching history','暂无匹配的浏览记录':'No matching browsing history',
  '今天':'Today','昨天':'Yesterday','近 7 天':'Last 7 Days','更早':'Earlier','最近搜索':'Recent Searches','搜索历史':'Search History',
  '下载目录':'Downloads Folder','打开下载文件夹':'Open Downloads Folder','清空下载记录':'Clear Download History',
  '仅清空已完成/已取消的下载记录，不删除本地文件':'Clears finished/canceled entries only; local files are kept',
  '暂无下载记录':'No downloads yet','已完成':'Completed','已取消':'Canceled','已中断':'Interrupted',
  '暂停':'Pause','继续':'Resume','重试':'Retry','访达':'Finder','删记录':'Remove','删文件':'Delete File',
  '垃圾桶':'Trash','回收站是空的':'Trash is empty',
  '全部小组件':'All Widgets','搜索小组件…':'Search widgets…','桌面上已有':'On Desktop','桌面上已添加的小组件':'Widgets on Desktop',
  '桌面暂无小组件，点击左侧「全部小组件」挑选并添加':'No widgets on desktop. Pick one from All Widgets on the left.',
  '点击任意小组件查看不同尺寸支持的内容并添加到桌面':'Select a widget to preview sizes and add it to your desktop',
  '添加到桌面':'Add to Desktop','重置桌面布局':'Reset Desktop Layout',
  '搜索胶囊':'Search Bar','时钟日程':'Clock & Calendar','实时天气':'Weather','系统监控':'System Monitor',
  '番茄专注钟':'Pomodoro Timer','灵感便签':'Sticky Notes',
  '直达网址、多引擎下拉与自定义搜索及 ⌘K':'URL bar, multi-engine search & ⌘K',
  '实时时钟 + macOS 系统日历今日日程 + 轻待办':'Live clock, macOS Calendar events & to-dos',
  '当前温度、逐小时/3天预报，支持切换城市与自定义显示项':'Live weather, hourly/3-day forecast & custom metrics',
  '联动 13 家音乐/视频平台，桌面直接切歌控播与滚词':'Controls 13 music/video platforms with synced lyrics',
  '实时 CPU、内存与电池环形仪表盘（借鉴 Widgeto / macnewtab）':'Live CPU, memory & battery gauges',
  '液态玻璃环形专注倒计时，支持专注/短休/长休与完成计数':'Liquid Glass Pomodoro timer with break modes',
  '多色磨砂桌面便签，随手记录自动保存，支持多张并存':'Frosted multi-color sticky notes with auto-save',
  '把一组常用网站打包为场景套件，一键同时开启多窗口':'Launch a group of workspace sites in one click',
  '常访网站多宫格快启入口':'Quick grid of frequently visited sites',
  '新建页面':'New Page','搜索内容或输入网址':'Search or enter URL','下拉切换或自定义搜索引擎':'Switch or customize search engine',
  '打开全局命令面板':'Open Command Palette','同步 macOS 日历':'Sync macOS Calendar',
  '城市(可选，留空自动)':'City (optional, auto if empty)','管理分组与网站':'Manage Groups & Sites',
  '自定义显示项':'Customize Metrics','最高 / 最低温':'High / Low','体感温度':'Feels Like',
  '空气湿度':'Humidity','风速':'Wind','紫外线指数':'UV Index','能见度':'Visibility',
  '专注':'Focus','短休':'Short Break','长休':'Long Break','开始':'Start','添加待办，回车保存…':'Add to-do, press Enter…',
  '今日无日程':'No events today','暂无待办':'No to-dos','写点灵感…':'Write a note…','未在播放':'Not Playing',
  '内存':'Memory','电池':'Battery','小':'S','中':'M','大':'L','宽':'W','超大':'XL',
  '回车直达':'Press Enter','网页窗口':'Web Windows','系统窗口':'System Windows',
  '检测':'Check','导入':'Import','导出':'Export','效率与办公':'Productivity','搜索与资讯':'Search & News',
  '购物与生活':'Shopping & Life','云盘与工具':'Cloud & Tools','其他':'Other',
  '时间轴':'Timeline','按网站分组':'By Site','搜索记录':'Search History','常访统计':'Most Visited',
  '批量管理':'Manage','退出管理':'Done','本周':'This Week','进行中':'Active',
  '开源插件':'Open-Source Extensions','搜索门户':'Search & Portals','影音视频':'Video & Media',
  '视频':'Video','音乐':'Music','社交':'Social','常用推荐':'Featured','购物':'Shopping',
  '新闻资讯':'News & Media','生活服务':'Lifestyle','旅行出行':'Travel','办公效率':'Productivity',
  '在线工具':'Online Tools','AI工具':'AI Tools','AI 工具':'AI Tools','开发':'Developer',
  '开发编程':'Developer','设计':'Design','设计灵感':'Design','游戏':'Games','游戏娱乐':'Games',
  '财经':'Finance','健康':'Health','资源下载':'Downloads','阅读写作':'Reading & Writing',
  '云盘存储':'Cloud Storage','效率办公':'Productivity','精选':'Featured',
  '检测可用性':'Check Health','检测中…':'Checking…','精选推荐 · WEB STORE':'FEATURED · WEB STORE',
  '一键添加到桌面，以 macOS 独立窗口形态沉浸使用':'Add to desktop in one click and run as a native macOS window',
  '没有找到匹配的网站，试试换个关键词或分类':'No matching sites found. Try another keyword or category.',
  '获取':'Get','自定义':'Custom','需代理':'Proxy','从商店移除此自定义网站':'Remove Custom Site from Store',
  '精选开源浏览器插件市场':'Curated Open-Source Extensions',
  '直连 GitHub Releases 官方上游自动下载解压并加载到 Chromium 内核，一键安装与卸载':'Downloads directly from GitHub Releases and loads into Chromium with one-click install & uninstall',
  '从 GitHub 上游同步 (100+)':'Sync from GitHub (100+)','正在同步 GitHub 上游…':'Syncing from GitHub…',
  '导入本地 .zip / .crx 扩展包…':'Import Local .zip / .crx…','在设置中管理已装插件':'Manage Installed Extensions',
  '没有找到匹配的开源插件':'No matching extensions found','已安装':'Installed','安装':'Install',
  '永久删除全部项目？':'Permanently delete all items?',
  '标准搜索胶囊（4×1），支持下拉切换 8 家内置及自定义引擎与 ⌘K':'Standard search bar (4×1) with 8 built-in/custom engines & ⌘K',
  '宽幅搜索胶囊（6×1），输入长网址与关键词更舒展':'Wide search bar (6×1) with extra room for long URLs & queries',
  '紧凑时钟卡（2×2），显示星期日期、实时时钟与快速新增待办':'Compact clock card (2×2) with date, live time & quick to-do',
  '时钟日程双栏卡（4×2），右侧同步 macOS 系统日历今日日程与待办':'Dual-column clock (4×2) with macOS Calendar events & to-dos',
  '大号日程看板（4×4），完整展示今日全部系统日程与待办列表':'Large schedule board (4×4) showing all today\'s events & to-dos',
  '紧凑天气卡（2×2），展示当前温度、天气状态、高低温与自定义指标':'Compact weather card (2×2) with temp, condition, high/low & metrics',
  '中号预报卡（4×2），增加今日 6 时段逐小时温度预报':'Medium forecast card (4×2) with 6-slot hourly temperature forecast',
  '大号全览卡（4×4），展示逐小时预报 + 未来 3 天温差条 + 完整指标':'Full weather view (4×4) with hourly + 3-day range & all metrics',
  '紧凑播放卡（2×2），展示专辑封面、歌名与播放/切歌按钮':'Compact player (2×2) with album art, title & playback controls',
  '中号播放卡（4×2），左侧封面控播 + 右侧多行滚动歌词':'Medium player (4×2) with cover controls & scrolling lyrics',
  '大号歌词播放卡（4×4），沉浸式多行同步歌词舞台 + 完整进度条':'Large lyrics stage (4×4) with synced lyrics & full progress bar',
  '双环仪表盘（2×2），实时监测 CPU 与内存占用':'Dual-ring gauge (2×2) monitoring live CPU & memory usage',
  '三环全览仪（4×2），实时监测 CPU、内存、电池电量与运行时长':'Triple-ring gauge (4×2) for CPU, memory, battery & uptime',
  '大号监控面板（4×4），清晰大环形表盘与详细硬件状态':'Large system dashboard (4×4) with gauges & detailed hardware stats',
  '紧凑专注环（2×2），25 分钟专注倒计时与一键启停':'Compact focus ring (2×2) with 25-min timer & quick start/pause',
  '双栏专注钟（4×2），支持专注/短休/长休三模式切换与轮次计数':'Dual-column Pomodoro (4×2) with Focus/Short/Long break & rounds',
  '大号沉浸专注钟（4×4），大环形倒计时与完成统计':'Large Pomodoro timer (4×4) with big ring & session stats',
  '紧凑便签（2×2），4 色磨砂随手记，自动持久化':'Compact sticky note (2×2) in 4 frosted tones with auto-save',
  '横幅便签（4×2），适合记录多行灵感或清单':'Wide sticky note (4×2) great for multi-line notes or checklists',
  '大号笔记卡（4×4），充足空间记录完整备忘':'Large note card (4×4) with ample room for full memos',
  '迷你工作区（2×2），展示并一键打开 2 个核心站点':'Mini workspace (2×2) launching 2 core sites in one click',
  '横排工作区（4×2），展示并一键打开 4 个常用站点':'Wide workspace (4×2) launching 4 frequent sites in one click',
  '大号工作区（4×4），顶部切换办公/影音/购物套件，3×2 卡片展示并一键打开 6 个站点':'Large workspace (4×4) with preset tabs & 6-site one-click launch',
  '四宫格快启（2×2），展示最近常访的 4 个网站':'2×2 quick-launch grid of your 4 most visited sites',
  '八宫格快启（4×2），展示最近常访的 8 个网站':'4×2 quick-launch grid of your 8 most visited sites',
  '十二宫格快启（4×4），大图标展示最近常访的 12 个网站':'4×4 quick-launch grid of your 12 most visited sites',
  '移除':'Remove','自动定位':'Auto','点击查看详情':'Click for details',
  '星期日':'Sunday','星期一':'Monday','星期二':'Tuesday','星期三':'Wednesday','星期四':'Thursday','星期五':'Friday','星期六':'Saturday',
  '今日暂无日程，下方可新增待办':'No events today. Add a to-do below.','输入待办按回车…':'Type a to-do, press Enter…',
  '新增待办':'Add To-Do','添加待办':'Add To-Do','同步 macOS 系统日历':'Sync macOS Calendar',
  '定位中…':'Locating…','获取天气中…':'Loading weather…','显示的天气信息':'Visible Weather Metrics',
  '最高':'High','· 最低':'· Low','体感':'Feels','湿度':'Humidity','紫外线':'UV',
  '点击修改城市与显示项':'Click to edit city & metrics','天气设置（城市与显示项）':'Weather Settings','刷新天气':'Refresh Weather',
  '联动网页':'Web Sync','暂无正在播放':'Nothing Playing','打开音乐或视频网页即可控播':'Open a music or video site to control playback',
  '点击跳转进度':'Click to seek','上一首':'Previous','下一首':'Next','播放':'Play','静音':'Mute','取消静音':'Unmute',
  '♪ 正在同步歌词…':'♪ Syncing lyrics…','切换到播放窗口':'Switch to player window','网页媒体':'Web Media',
  '系统状态':'System','磁盘':'Disk','电量':'Battery','充电中':'Charging','充电':'Charging','网速':'Network','运行':'Uptime',
  '内存详情':'Memory','磁盘空间':'Disk Space','实时网速':'Live Network','系统负载':'System Load','处理器':'Processor','运行与电源':'Uptime & Power',
  '1 / 5 / 15 分钟均值':'1 / 5 / 15 min avg','已接通电源充电':'Charging','电池供电':'On Battery',
  '专注中':'Focusing','已就绪':'Ready','重置':'Reset',
  '随手记点灵感、备忘或链接…':'Jot down ideas, notes, or links…',
  '办公套件':'Work Suite','日常购物':'Shopping','添加网站':'Add Site','切换分组':'Switch Group','添加网站到此分组':'Add site to group',
  '暂无网站，可从下方桌面应用快选或手动添加':'No sites yet. Pick from desktop apps below or add manually.',
  '桌面应用均已加入当前分组':'All desktop apps are already in this group','快启':'Quick',
  '暂无搜索历史，输入关键词回车后自动记录':'No search history yet. Searches are saved automatically.',
  '打开历史档案':'Open History','查看全部历史档案':'View Full History','匹配的历史搜索':'Matching Searches','删除此条记录':'Delete entry',
  '暂无自定义引擎，在下方添加后即可在搜索框下拉选择':'No custom engines yet. Add one below to use it in the search bar.',
  '新窗口打开页面':'New Window Page','Panvo 起始页':'Panvo Start Page','指定网站首页':'Custom Homepage',
  '新窗口默认网址':'Homepage URL','输入完整网址，例如 https://…':'Enter URL, e.g. https://…',
};
const UI_DICT_TW={
  '通用':'一般','外观与壁纸':'外觀與桌布','桌面与程序坞':'桌面與 Dock','网络与代理':'網路與代理',
  '浏览器':'瀏覽器','拓展插件':'擴充功能','AI 协同':'AI 協同','通知与提醒':'通知與提醒',
  '隐私与安全':'隱私權與安全性','系统权限':'系統權限','关于':'關於','桌面级浏览器':'桌面級瀏覽器',
  '搜索设置…':'搜尋設定…','搜索结果':'搜尋結果','启动台':'啟動台','网页商店':'網頁商店','历史记录':'歷史記錄',
  '设置':'設定','下载':'下載','下载管理':'下載管理','回收站':'垃圾桶','小组件库':'小工具庫','桌面小组件':'桌面小工具',
  '搜索引擎':'搜尋引擎','默认搜索引擎':'預設搜尋引擎','自定义搜索引擎':'自訂搜尋引擎','已添加引擎':'已新增引擎',
  '添加新引擎':'新增引擎','添加引擎':'新增引擎','暂无自定义搜索引擎':'暫無自訂搜尋引擎','设为默认':'設為預設','删除引擎':'刪除引擎','当前默认':'目前預設',
  '启动与浏览模式':'啟動與瀏覽模式','启动时行为':'啟動時行為','打开空白桌面':'開啟空白桌面','恢复上次窗口':'恢復上次視窗',
  '自动打开工作区':'自動開啟工作區','启动工作区套件':'啟動工作區套件','默认浏览模式':'預設瀏覽模式','自动适配':'自動適配',
  '电脑版':'電腦版','手机版':'手機版','手机版宽度阈值':'手機版寬度閾值','系统默认浏览器':'系統預設瀏覽器','已是默认':'已是預設',
  '未设为默认':'未設為預設','已设为默认':'已設為預設','检测中…':'偵測中…',
  '下载设置':'下載設定','下载保存位置':'下載儲存位置','目录操作…':'目錄操作…','更改保存目录…':'變更儲存目錄…','在访达中打开':'在 Finder 中顯示',
  '下载前询问保存位置':'下載前詢問儲存位置','语言与字体':'語言與字體','界面与首选语言':'介面與偏好語言','网页默认字体':'網頁預設字體',
  '系统默认':'系統預設','苹方无衬线':'蘋方無襯線','宋体衬线':'宋體襯線','等宽字体':'等寬字體','网页默认字号':'網頁預設字號',
  '数据与快捷键':'資料與快速鍵','已收藏网站':'已收藏網站','浏览历史记录':'瀏覽歷史記錄','自定义快捷键':'自訂快速鍵',
  '快捷键管理':'快速鍵管理','快捷键列表':'快速鍵列表','快捷键维护':'快速鍵維護','选择操作…':'選擇操作…','检测占用冲突':'偵測佔用衝突','恢复全部默认':'恢復全部預設',
  '昼夜主题':'晝夜主題','液态玻璃昼夜切换':'液態玻璃晝夜切換','浅色':'淺色','深色':'深色','跟随系统':'跟隨系統',
  '当前壁纸':'目前桌布','更换壁纸…':'更換桌布…','换一张必应壁纸':'換一張 Bing 桌布','恢复今日必应':'恢復今日 Bing','选择本地图片…':'選擇本機圖片…',
  'Panvo 专属壁纸':'Panvo 專屬桌布','程序坞':'Dock','程序坞图标大小':'Dock 圖示大小','桌面网格与小组件':'桌面格線與小工具',
  '管理桌面小组件':'管理桌面小工具','桌面布局':'桌面佈局','恢复默认布局':'恢復預設佈局','清空桌面':'清空桌面',
  '智能分流':'智慧分流','智能 VPN 代理分流':'智慧 VPN 代理分流','系统代理状态':'系統代理狀態','重新检测':'重新偵測',
  '手动覆盖':'手動覆寫','自定义代理地址':'自訂代理位址','留空跟随系统代理':'留空跟隨系統代理',
  '性能与内存节省':'效能與記憶體節省','后台窗口自动休眠':'背景視窗自動休眠','闲置休眠时长':'閒置休眠時長',
  '15 分钟':'15 分鐘','30 分钟':'30 分鐘','60 分钟':'60 分鐘','2 小时':'2 小時',
  '永不休眠白名单':'永不休眠白名單','添加域名':'新增網域','常用邮箱域名预设':'常用信箱網域預設','一键补全':'一鍵補全',
  'CDN 预连接与后退缓存':'CDN 預連線與返回快取','站点与内核':'網站與核心','已定制站点管理':'已自訂網站管理',
  '重置全部站点配置':'重設全部網站設定','全部重置':'全部重設','重置':'重設','渲染内核':'渲染核心','登录状态持久化':'登入狀態持久化',
  '已开启':'已開啟','网页磁盘缓存':'網頁磁碟快取','清除缓存':'清除快取',
  '内置净化与增强':'內建淨化與增強','广告与弹窗净化':'廣告與彈窗淨化','解除复制与右键限制':'解除複製與右鍵限制',
  '强制网页深色适配':'強制網頁深色適配','视频倍速与画中画':'影片倍速與子母畫面','网页双语翻译':'網頁雙語翻譯','Chrome 扩展管理':'Chrome 擴充功能管理',
  '安装本地扩展':'安裝本機擴充功能','安装方式…':'安裝方式…','安装 ZIP 压缩包':'安裝 ZIP 壓縮檔','加载已解压目录':'載入已解壓縮目錄',
  '工具栏固定插件':'工具列釘選擴充功能','已安装扩展':'已安裝擴充功能','打开插件界面':'開啟擴充介面','移除扩展':'移除擴充功能',
  '全局展示策略':'全域顯示策略','默认向所有网站展示固定插件':'預設向所有網站顯示釘選擴充功能','全局固定列表':'全域釘選列表',
  '按网站独立固定':'依網站獨立釘選','添加站点':'新增網站','站点规则':'網站規則','恢复默认':'恢復預設',
  '本地 MCP 服务':'本機 MCP 服務','启用本地 MCP 服务':'啟用本機 MCP 服務','服务状态':'服務狀態','● 运行中':'● 執行中',
  '监听端口':'監聽連接埠','应用端口':'套用連接埠','访问令牌':'存取權杖','令牌操作…':'權杖操作…','复制令牌':'複製權杖','重新生成令牌':'重新產生權杖',
  '允许 AI 执行页面脚本 (browser_eval)':'允許 AI 執行頁面腳本 (browser_eval)',
  '默认关闭以防任意 JS 注入；仅在深度调试时按需开启':'預設關閉以防任意 JS 注入；僅在深度除錯時按需開啟',
  '外部客户端接入':'外部用戶端接入','接入协议':'接入協定','Stdio 桥接':'Stdio 橋接','客户端配置 JSON':'用戶端設定 JSON','复制配置':'複製設定',
  '窗口与隔离容器':'視窗與隔離容器','活跃 AI 协同窗口':'活躍 AI 協同視窗','运行中的协同窗口':'執行中的協同視窗','聚焦接管':'聚焦接管','关闭窗口':'關閉視窗',
  'AI 隔离容器数据':'AI 隔離容器資料','立即清理':'立即清理',
  '全局提醒':'全域提醒','允许网页发送通知':'允許網頁傳送通知','勿扰模式':'勿擾模式','无':'無','横幅':'橫幅',
  '播放通知提示音':'播放通知提示音','显示消息预览':'顯示訊息預覽','始终显示':'始終顯示','仅窗口激活时':'僅視窗啟用時','从不显示':'從不顯示',
  '桌面与程序坞角标':'桌面與 Dock 角標','未读数上升兜底提醒':'未讀數上升備援提醒','防刷屏冷却时间':'防洗版冷卻時間',
  '网站与诊断':'網站與診斷','网站通知管理':'網站通知管理','测试与系统设置':'測試與系統設定','发送测试通知':'傳送測試通知','macOS 通知设置':'macOS 通知設定',
  '添加网站':'新增網站','关窗后后台保活':'關窗後背景保活','站点操作':'網站操作','跟随全局':'跟隨全域','开启':'開啟','显示':'顯示','隐藏':'隱藏',
  '打开网站':'開啟網站','清除未读角标':'清除未讀角標','恢复默认规则':'恢復預設規則',
  '数据与账号管理':'資料與帳號管理','网站数据与 Cookie 列表':'網站資料與 Cookie 列表','网站数据与 Cookie':'網站資料與 Cookie',
  '查看详情':'檢視詳情','已保存的密码':'已儲存的密碼','多账号隔离容器':'多帳號隔離容器','隐私空间访问密码':'隱私空間存取密碼',
  '未设置':'未設定','修改密码':'修改密碼','设置密码':'設定密碼','网页权限策略':'網頁權限原則','摄像头':'攝影機','麦克风':'麥克風',
  '桌面通知':'桌面通知','剪贴板读写':'剪貼簿讀寫','受保护媒体 (DRM)':'受保護媒體 (DRM)','询问批准':'詢問核准',
  '快速清理':'快速清理','存储占用统计':'儲存空間統計','刷新':'重新整理','网页缓存':'網頁快取','本地存储':'本機儲存空間',
  '浏览历史':'瀏覽歷史','清理所选':'清理所選','网站列表':'網站列表','自动填充与钥匙串':'自動填寫與鑰匙圈',
  '允许保存网站密码':'允許儲存網站密碼','自动填写已保存密码':'自動填寫已儲存密碼','同步至 macOS 系统钥匙串':'同步至 macOS 系統鑰匙圈',
  '手动添加密码':'手動新增密碼','账号':'帳號','密码':'密碼','保存密码':'儲存密碼','从 macOS 钥匙串导入':'從 macOS 鑰匙圈匯入','读取导入':'讀取匯入',
  '密码列表':'密碼列表','复制密码':'複製密碼','显示 / 隐藏密码':'顯示 / 隱藏密碼','删除密码':'刪除密碼',
  '新建隔离容器':'新增隔離容器','新建容器':'新增容器','清理登录数据':'清理登入資料','删除容器':'刪除容器',
  '网络与日历':'網路與行事曆','本地网络':'區域網路','系统管理':'系統管理','前往设置':'前往設定','系统日历':'系統行事曆',
  '音视频与录屏':'音訊視訊與螢幕錄製','屏幕录制':'螢幕錄製','授权':'授權','请求授权':'請求授權','已授权':'已授權','已拒绝':'已拒絕','未授权':'未授權',
  '身份认证与文件':'身分驗證與檔案','Touch ID 认证':'Touch ID 驗證','测试验证':'測試驗證','系统通知权限':'系統通知權限','文件与文件夹':'檔案與資料夾',
  'Chromium 内核':'Chromium 核心','Electron 框架':'Electron 框架','運行環境':'運行環境','运行环境':'運行環境','本机数据目录':'本機資料目錄',
  '软件更新':'軟體更新','检查更新':'檢查更新','检查中…':'檢查中…','前往下载':'前往下載',
  '自动检查并提示更新':'自動檢查並提示更新','GitHub 更新源':'GitHub 更新來源',
  '日志与诊断':'日誌與診斷','运行日志状态':'執行日誌狀態','导出日志数据…':'匯出日誌資料…','打开日志目录':'開啟日誌目錄',
  '开源与反馈':'開源與回饋','开源协议':'開源授權','GitHub 仓库':'GitHub 儲存庫','问题反馈 (Issues)':'問題回報 (Issues)',
  '确定':'確定','保存':'儲存','添加':'新增','全选':'全選','取消':'取消','完成':'完成','编辑书签':'編輯書籤','更换图标':'更換圖示','移入回收站':'移至垃圾桶',
  '新建网页窗口':'新增網頁視窗','新建无痕窗口':'新增無痕視窗','新建书签':'新增書籤',
  '小组件':'小工具','桌面整理':'桌面整理','窗口管理':'視窗管理','全局搜索与命令 (⌘K)':'全域搜尋與指令 (⌘K)',
  '关于 Panvo':'關於 Panvo','管理桌面小组件…':'管理桌面小工具…',
  '编辑桌面布局（移动图标/小组件）':'編輯桌面佈局（移動圖示/小工具）','自动整理图标（紧凑排列）':'自動整理圖示（緊湊排列）',
  '按名称排序图标':'依名稱排序圖示','重置桌面网格布局':'重設桌面格線佈局',
  '切换必应每日壁纸':'切換 Bing 每日桌布','选择本地壁纸…':'選擇本機桌布…','恢复必应每日壁纸':'恢復 Bing 每日桌布',
  '浅色外观':'淺色外觀','深色外观':'深色外觀','跟随系统外观':'跟隨系統外觀',
  '✓ 浅色外观':'✓ 淺色外觀','✓ 深色外观':'✓ 深色外觀','✓ 跟随系统外观':'✓ 跟隨系統外觀',
  '全部最小化（显示桌面）':'全部最小化（顯示桌面）','恢复刚关闭的标签页 (⇧⌘T)':'重新開啟關閉的分頁 (⇧⌘T)',
  '将剪贴板链接存为书签':'將剪貼簿連結存為書籤','打开':'開啟','在新窗口打开':'在新視窗開啟',
  '多开账号容器':'多開帳號容器','开启后台消息提醒':'開啟背景訊息提醒','✓ 后台消息提醒（已开启）':'✓ 背景訊息提醒（已開啟）',
  '从程序坞移除':'從 Dock 移除','固定到程序坞':'釘選至 Dock','移出桌面':'移出桌面',
  '删除':'刪除','永久删除':'永久刪除','恢复':'還原','重命名':'重新命名','编辑':'編輯',
  '系统应用':'系統應用','隐私空间':'隱私空間','失效':'失效','疑似失效':'疑似失效',
  '商店管理':'商店管理','已添加':'已新增','未添加':'未新增','立即更新':'立即更新','清除检测记录':'清除偵測記錄',
  '网站有效性检测':'網站有效性偵測','自动隐藏疑似失效网站':'自動隱藏疑似失效網站','网站目录源与备份':'網站目錄來源與備份',
  '正在加载网页商店目录…':'正在載入網頁商店目錄…','浏览时间轴':'瀏覽時間軸','搜索标题、网址或搜索词…':'搜尋標題、網址或搜尋詞…',
  '快捷清理':'快速清理','清理近 1 小时浏览记录':'清理近 1 小時瀏覽記錄','清理今日浏览记录':'清理今日瀏覽記錄',
  '清空全部浏览历史':'清空全部瀏覽歷史','暂无匹配的历史记录':'暫無符合的歷史記錄','暂无匹配的浏览记录':'暫無符合的瀏覽記錄',
  '下载目录':'下載目錄','打开下载文件夹':'開啟下載資料夾','清空下载记录':'清空下載記錄',
  '暂无下载记录':'暫無下載記錄','访达':'Finder','删记录':'刪記錄','删文件':'刪檔案',
  '清空回收站':'清空垃圾桶','回收站是空的':'垃圾桶是空的','垃圾桶':'垃圾桶',
  '全部小组件':'全部小工具','搜索小组件…':'搜尋小工具…','桌面上已有':'桌面上已有','桌面上已添加的小组件':'桌面上已新增的小工具',
  '添加到桌面':'新增至桌面','重置桌面布局':'重設桌面佈局','搜索胶囊':'搜尋膠囊','时钟日程':'時鐘行事曆',
  '实时天气':'即時天氣','媒体播放':'媒體播放','系统监控':'系統監控','番茄专注钟':'番茄專注鐘','灵感便签':'靈感便條',
  '工作区快启':'工作區快啟','最近访问':'最近造訪','新建页面':'新增頁面','搜索内容或输入网址':'搜尋內容或輸入網址',
  '同步 macOS 日历':'同步 macOS 行事曆','管理分组与网站':'管理分組與網站','自定义显示项':'自訂顯示項目',
  '检测':'偵測','导入':'匯入','导出':'匯出','效率与办公':'效率與辦公','搜索与资讯':'搜尋與資訊',
  '购物与生活':'購物與生活','云盘与工具':'雲端與工具','其他':'其他',
  '时间轴':'時間軸','按网站分组':'依網站分組','搜索记录':'搜尋記錄','常访统计':'常訪統計',
  '批量管理':'批次管理','退出管理':'完成','本周':'本週','进行中':'進行中',
  '开源插件':'開源擴充功能','搜索门户':'搜尋入口','影音视频':'影音影片',
  '视频':'影片','音乐':'音樂','社交':'社交','常用推荐':'常用推薦','购物':'購物',
  '新闻资讯':'新聞資訊','生活服务':'生活服務','旅行出行':'旅遊出行','学习教育':'學習教育',
  '办公效率':'辦公效率','在线工具':'線上工具','AI工具':'AI 工具','AI 工具':'AI 工具','开发':'開發',
  '开发编程':'開發程式','设计':'設計','设计灵感':'設計靈感','游戏':'遊戲','游戏娱乐':'遊戲娛樂',
  '财经':'財經','健康':'健康','资源下载':'資源下載','阅读写作':'閱讀寫作',
  '云盘存储':'雲端儲存','效率办公':'效率辦公','精选':'精選',
  '检测可用性':'偵測可用性','检测中…':'偵測中…','精选推荐 · WEB STORE':'精選推薦 · WEB STORE',
  '一键添加到桌面，以 macOS 独立窗口形态沉浸使用':'一鍵加入桌面，以 macOS 獨立視窗沉浸使用',
  '没有找到匹配的网站，试试换个关键词或分类':'找不到符合的網站，試試換個關鍵字或分類',
  '获取':'取得','自定义':'自訂','需代理':'需代理','从商店移除此自定义网站':'從商店移除此自訂網站',
  '精选开源浏览器插件市场':'精選開源瀏覽器擴充市場',
  '直连 GitHub Releases 官方上游自动下载解压并加载到 Chromium 内核，一键安装与卸载':'直連 GitHub Releases 官方上游自動下載解壓並載入 Chromium 核心，一鍵安裝與解除安裝',
  '从 GitHub 上游同步 (100+)':'從 GitHub 上游同步 (100+)','正在同步 GitHub 上游…':'正在同步 GitHub 上游…',
  '导入本地 .zip / .crx 扩展包…':'匯入本機 .zip / .crx 擴充套件…','在设置中管理已装插件':'在設定中管理已安裝擴充功能',
  '没有找到匹配的开源插件':'找不到符合的開源擴充功能','已安装':'已安裝','安装':'安裝',
  '永久删除全部项目？':'永久刪除全部項目？',
  '标准搜索胶囊（4×1），支持下拉切换 8 家内置及自定义引擎与 ⌘K':'標準搜尋膠囊（4×1），支援下拉切換 8 家內建及自訂引擎與 ⌘K',
  '宽幅搜索胶囊（6×1），输入长网址与关键词更舒展':'寬幅搜尋膠囊（6×1），輸入長網址與關鍵字更舒展',
  '紧凑时钟卡（2×2），显示星期日期、实时时钟与快速新增待办':'精巧時鐘卡（2×2），顯示星期日期、即時時鐘與快速新增待辦',
  '时钟日程双栏卡（4×2），右侧同步 macOS 系统日历今日日程与待办':'時鐘行程雙欄卡（4×2），右側同步 macOS 系統行事曆今日行程與待辦',
  '大号日程看板（4×4），完整展示今日全部系统日程与待办列表':'大號行程看板（4×4），完整展示今日全部系統行程與待辦清單',
  '紧凑天气卡（2×2），展示当前温度、天气状态、高低温与自定义指标':'精巧天氣卡（2×2），顯示目前溫度、天氣狀態、高低溫與自訂指標',
  '中号预报卡（4×2），增加今日 6 时段逐小时温度预报':'中號預報卡（4×2），增加今日 6 時段逐小時溫度預報',
  '大号全览卡（4×4），展示逐小时预报 + 未来 3 天温差条 + 完整指标':'大號全覽卡（4×4），顯示逐小時預報 + 未來 3 天溫差條 + 完整指標',
  '紧凑播放卡（2×2），展示专辑封面、歌名与播放/切歌按钮':'精巧播放卡（2×2），顯示專輯封面、歌名與播放/切歌按鈕',
  '中号播放卡（4×2），左侧封面控播 + 右侧多行滚动歌词':'中號播放卡（4×2），左側封面控播 + 右側多行捲動歌詞',
  '大号歌词播放卡（4×4），沉浸式多行同步歌词舞台 + 完整进度条':'大號歌詞播放卡（4×4），沉浸式多行同步歌詞舞台 + 完整進度條',
  '双环仪表盘（2×2），实时监测 CPU 与内存占用':'雙環儀表板（2×2），即時監測 CPU 與記憶體佔用',
  '三环全览仪（4×2），实时监测 CPU、内存、电池电量与运行时长':'三環全覽儀（4×2），即時監測 CPU、記憶體、電池電量與執行時長',
  '大号监控面板（4×4），清晰大环形表盘与详细硬件状态':'大號監控面板（4×4），清晰大環形錶盤與詳細硬體狀態',
  '紧凑专注环（2×2），25 分钟专注倒计时与一键启停':'精巧專注環（2×2），25 分鐘專注倒數與一鍵啟停',
  '双栏专注钟（4×2），支持专注/短休/长休三模式切换与轮次计数':'雙欄專注鐘（4×2），支援專注/短休/長休三模式切換與輪次計數',
  '大号沉浸专注钟（4×4），大环形倒计时与完成统计':'大號沉浸專注鐘（4×4），大環形倒數與完成統計',
  '紧凑便签（2×2），4 色磨砂随手记，自动持久化':'精巧便條（2×2），4 色磨砂隨手記，自動儲存',
  '横幅便签（4×2），适合记录多行灵感或清单':'橫幅便條（4×2），適合記錄多行靈感或清單',
  '大号笔记卡（4×4），充足空间记录完整备忘':'大號筆記卡（4×4），充足空間記錄完整備忘',
  '迷你工作区（2×2），展示并一键打开 2 个核心站点':'迷你工作區（2×2），顯示並一鍵開啟 2 個核心網站',
  '横排工作区（4×2），展示并一键打开 4 个常用站点':'橫排工作區（4×2），顯示並一鍵開啟 4 個常用網站',
  '大号工作区（4×4），顶部切换办公/影音/购物套件，3×2 卡片展示并一键打开 6 个站点':'大號工作區（4×4），頂部切換辦公/影音/購物套件，3×2 卡片顯示並一鍵開啟 6 個網站',
  '四宫格快启（2×2），展示最近常访的 4 个网站':'四宮格快啟（2×2），顯示最近常訪的 4 個網站',
  '八宫格快启（4×2），展示最近常访的 8 个网站':'八宮格快啟（4×2），顯示最近常訪的 8 個網站',
  '十二宫格快启（4×4），大图标展示最近常访的 12 个网站':'十二宮格快啟（4×4），大圖示顯示最近常訪的 12 個網站',
  '自动定位':'自動定位','点击查看详情':'點擊查看詳情','今日暂无日程，下方可新增待办':'今日暫無行程，下方可新增待辦',
  '输入待办按回车…':'輸入待辦按 Enter…','新增待办':'新增待辦','添加待办':'新增待辦','同步 macOS 系统日历':'同步 macOS 系統行事曆',
  '定位中…':'定位中…','获取天气中…':'取得天氣中…','显示的天气信息':'顯示的天氣資訊','体感':'體感','湿度':'濕度','紫外线':'紫外線',
  '点击修改城市与显示项':'點擊修改城市與顯示項目','天气设置（城市与显示项）':'天氣設定（城市與顯示項目）','刷新天气':'重新整理天氣',
  '联动网页':'連動網頁','暂无正在播放':'目前沒有播放','打开音乐或视频网页即可控播':'開啟音樂或影片網頁即可控播',
  '点击跳转进度':'點擊跳轉進度','上一首':'上一首','下一首':'下一首','播放':'播放','静音':'靜音','取消静音':'取消靜音',
  '♪ 正在同步歌词…':'♪ 正在同步歌詞…','切换到播放窗口':'切換到播放視窗','网页媒体':'網頁媒體',
  '系统状态':'系統狀態','磁盘':'磁碟','电量':'電量','充电中':'充電中','充电':'充電','网速':'網速','运行':'執行',
  '内存详情':'記憶體詳情','磁盘空间':'磁碟空間','实时网速':'即時網速','系统负载':'系統負載','处理器':'處理器','运行与电源':'執行與電源',
  '1 / 5 / 15 分钟均值':'1 / 5 / 15 分鐘均值','已接通电源充电':'已接通電源充電','电池供电':'電池供電',
  '专注中':'專注中','已就绪':'已就緒','重置':'重設','随手记点灵感、备忘或链接…':'隨手記點靈感、備忘或連結…',
  '办公套件':'辦公套件','日常购物':'日常購物','添加网站':'新增網站','切换分组':'切換分組','添加网站到此分组':'新增網站到此分組',
  '暂无网站，可从下方桌面应用快选或手动添加':'暫無網站，可從下方桌面應用快選或手動新增','桌面应用均已加入当前分组':'桌面應用均已加入目前分組','快启':'快啟',
  '暂无搜索历史，输入关键词回车后自动记录':'暫無搜尋記錄，輸入關鍵字按 Enter 後自動記錄',
  '打开历史档案':'開啟歷史記錄','查看全部历史档案':'查看全部歷史記錄','匹配的历史搜索':'符合的搜尋記錄','删除此条记录':'刪除此筆記錄',
  '暂无自定义引擎，在下方添加后即可在搜索框下拉选择':'暫無自訂引擎，在下方新增後即可在搜尋框下拉選擇',
  '新窗口打开页面':'新視窗開啟頁面','Panvo 起始页':'Panvo 起始頁','指定网站首页':'指定網站首頁',
  '新窗口默认网址':'首頁網址','输入完整网址，例如 https://…':'輸入完整網址，例如 https://…',
};
function translateStr(raw,lang){
  if(!raw||lang==='zh-CN')return raw;
  const trimmed=raw.trim();
  if(!trimmed)return raw;
  const lead=raw.slice(0,raw.indexOf(trimmed));
  const tail=raw.slice(raw.indexOf(trimmed)+trimmed.length);
  const dict=lang==='en-US'?UI_DICT_EN:UI_DICT_TW;
  if(dict[trimmed])return lead+dict[trimmed]+tail;
  if(lang==='en-US'){
    let m;
    if((m=trimmed.match(/^(\d+)\s*个$/)))return lead+m[1]+tail;
    if((m=trimmed.match(/^(\d+)\s*条$/)))return lead+m[1]+tail;
    if((m=trimmed.match(/^(\d+)\s*项$/)))return lead+m[1]+tail;
    if((m=trimmed.match(/^休眠中\s*(\d+)$/)))return lead+m[1]+' sleeping'+tail;
    if((m=trimmed.match(/^已加密\s*\((\d+)\)$/)))return lead+'Locked ('+m[1]+')'+tail;
    if((m=trimmed.match(/^白名单列表（(\d+)）$/)))return lead+'Whitelist ('+m[1]+')'+tail;
    if((m=trimmed.match(/^独立配置站点（(\d+)）$/)))return lead+'Customized Sites ('+m[1]+')'+tail;
    if((m=trimmed.match(/^网站列表（(\d+)）$/)))return lead+'Sites ('+m[1]+')'+tail;
    if((m=trimmed.match(/^跟随全局（(.+)）$/)))return lead+'Global ('+(UI_DICT_EN[m[1]]||m[1])+')'+tail;
    if((m=trimmed.match(/^(\d+)\s*个网站\s*·\s*(.+)$/)))return lead+m[1]+' sites · '+m[2]+tail;
    if((m=trimmed.match(/^(\d+)\s*条\s*·\s*(.+)$/)))return lead+m[1]+' cookies · '+m[2]+tail;
    if((m=trimmed.match(/^未找到匹配「(.+)」的设置项$/)))return lead+'No settings matching "'+m[1]+'"'+tail;
    if((m=trimmed.match(/^打开剪贴板链接（(.+)）$/)))return lead+'Open Clipboard Link ('+m[1]+')'+tail;
    if((m=trimmed.match(/^已选\s*(\d+)\s*项$/)))return lead+m[1]+' selected'+tail;
    if((m=trimmed.match(/^共\s*(\d+)\s*条$/)))return lead+m[1]+' items'+tail;
    if((m=trimmed.match(/^(全部|进行中|已完成)\s*\((\d+)\)$/)))return lead+(UI_DICT_EN[m[1]]||m[1])+' ('+m[2]+')'+tail;
    if((m=trimmed.match(/^(\d+)\s*个项目$/)))return lead+m[1]+(m[1]==='1'?' item':' items')+tail;
    if((m=trimmed.match(/^永久删除\s*(\d+)\s*个项目？$/)))return lead+'Permanently delete '+m[1]+(m[1]==='1'?' item?':' items?')+tail;
    if((m=trimmed.match(/^永久删除「(.+)」？$/)))return lead+'Permanently delete "'+m[1]+'"?'+tail;
    if((m=trimmed.match(/^搜索\s*(\d+\+?)\s*网站(?:\.\.\.|…)?$/)))return lead+'Search '+m[1]+' sites…'+tail;
    if((m=trimmed.match(/^已添加\s*(\d+)\s*个网站到桌面$/)))return lead+m[1]+(m[1]==='1'?' site':' sites')+' added to desktop'+tail;
    if((m=trimmed.match(/^(\d+)\s*个网站$/)))return lead+m[1]+(m[1]==='1'?' site':' sites')+tail;
    if((m=trimmed.match(/^探索\s*(\d+\+?)\s*精选网页应用$/)))return lead+'Explore '+m[1]+' Curated Web Apps'+tail;
    if((m=trimmed.match(/^(\d+)\s*个精选\s*GitHub\s*开源扩展$/)))return lead+m[1]+' curated GitHub extensions'+tail;
    if((m=trimmed.match(/^检测中\s*(\d+)\/(\d+)…$/)))return lead+'Checking '+m[1]+'/'+m[2]+'…'+tail;
    if((m=trimmed.match(/^共\s*(\d+)\s*个实例，可独立调整尺寸或移除$/)))return lead+m[1]+(m[1]==='1'?' widget':' widgets')+' on desktop · resize or remove individually'+tail;
    if((m=trimmed.match(/^城市：(.+)$/)))return lead+'City: '+(UI_DICT_EN[m[1]]||m[1])+tail;
    if((m=trimmed.match(/^((?:小|中|大|宽|超大)(?:\s*\/\s*(?:小|中|大|宽|超大))*)\s*·\s*(?:桌面已有\s*(\d+)\s*个|点击查看详情)$/))){
      const szs=m[1].split(/\s*\/\s*/).map(x=>UI_DICT_EN[x]||x).join(' / ');
      return lead+szs+' · '+(m[2]?m[2]+' on desktop':'Click for details')+tail;
    }
    if((m=trimmed.match(/^(小|中|大|宽|超大)\s*\((\d+×\d+)\)$/)))return lead+(UI_DICT_EN[m[1]]||m[1])+' ('+m[2]+')'+tail;
    if((m=trimmed.match(/^·\s*桌面已有\s*(\d+)\s*个$/)))return lead+'· '+m[1]+' on desktop'+tail;
    if((m=trimmed.match(/^＋\s*添加「(小|中|大|宽|超大)」到桌面$/)))return lead+'+ Add ('+(UI_DICT_EN[m[1]]||m[1])+') to Desktop'+tail;
    if((m=trimmed.match(/^今日日程\s*·\s*(\d+)$/)))return lead+'Today · '+m[1]+tail;
    if((m=trimmed.match(/^(\d+)月(\d+)日$/))){const mo=['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'][+m[1]-1]||m[1];return lead+mo+' '+m[2]+tail;}
    if((m=trimmed.match(/^(\d+)月\s*·\s*(.+)$/))){const mo=['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'][+m[1]-1]||m[1];return lead+mo+' · '+m[2]+tail;}
    if((m=trimmed.match(/^(\d+)\s*核$/)))return lead+m[1]+' Cores'+tail;
    if((m=trimmed.match(/^(.+)\s*·\s*(\d+)\s*核$/)))return lead+m[1]+' · '+m[2]+' Cores'+tail;
    if((m=trimmed.match(/^剩\s*([\d.]+)\s*GB$/)))return lead+m[1]+' GB free'+tail;
    if((m=trimmed.match(/^可用\s*([\d.]+)\s*GB$/)))return lead+m[1]+' GB free'+tail;
    if((m=trimmed.match(/^已用\s*([\d.]+)\s*\/\s*([\d.]+)\s*GB$/)))return lead+'Used '+m[1]+' / '+m[2]+' GB'+tail;
    if((m=trimmed.match(/^文件缓存\s*(.+)$/)))return lead+'Cache '+m[1]+tail;
    if((m=trimmed.match(/^局域网\s*(.+)$/)))return lead+'LAN '+m[1]+tail;
    if((m=trimmed.match(/^(\d+)\s*核心\s*·\s*(.+)$/)))return lead+m[1]+' Cores · '+m[2]+tail;
    if((m=trimmed.match(/^(\d+h\s*\d+m)\s*·\s*负载\s*(.+)$/)))return lead+m[1]+' · Load '+m[2]+tail;
    if((m=trimmed.match(/^一键打开\s*\((\d+)\)$/)))return lead+'Open ('+m[1]+')'+tail;
    if((m=trimmed.match(/^一键打开全部\s*\((\d+)\)$/)))return lead+'Open All ('+m[1]+')'+tail;
    if((m=trimmed.match(/^添加网站到「(.+)」$/)))return lead+'Add sites to "'+(UI_DICT_EN[m[1]]||m[1])+'"'+tail;
    if((m=trimmed.match(/^(办公套件|影音娱乐|日常购物)\s*\((\d+)\)$/)))return lead+(UI_DICT_EN[m[1]]||m[1])+' ('+m[2]+')'+tail;
  }else if(lang==='zh-TW'){
    let m;
    if((m=trimmed.match(/^(\d+)\s*个$/)))return lead+m[1]+' 個'+tail;
    if((m=trimmed.match(/^(\d+)\s*条$/)))return lead+m[1]+' 筆'+tail;
    if((m=trimmed.match(/^(\d+)\s*项$/)))return lead+m[1]+' 項'+tail;
    if((m=trimmed.match(/^白名单列表（(\d+)）$/)))return lead+'白名單列表（'+m[1]+'）'+tail;
    if((m=trimmed.match(/^独立配置站点（(\d+)）$/)))return lead+'獨立設定網站（'+m[1]+'）'+tail;
    if((m=trimmed.match(/^网站列表（(\d+)）$/)))return lead+'網站列表（'+m[1]+'）'+tail;
    if((m=trimmed.match(/^跟随全局（(.+)）$/)))return lead+'跟隨全域（'+(UI_DICT_TW[m[1]]||m[1])+'）'+tail;
    if((m=trimmed.match(/^(\d+)\s*个网站\s*·\s*(.+)$/)))return lead+m[1]+' 個網站 · '+m[2]+tail;
    if((m=trimmed.match(/^(\d+)\s*条\s*·\s*(.+)$/)))return lead+m[1]+' 筆 · '+m[2]+tail;
    if((m=trimmed.match(/^未找到匹配「(.+)」的设置项$/)))return lead+'找不到符合「'+m[1]+'」的設定項目'+tail;
    if((m=trimmed.match(/^(全部|进行中|已完成)\s*\((\d+)\)$/)))return lead+(UI_DICT_TW[m[1]]||m[1])+' ('+m[2]+')'+tail;
    if((m=trimmed.match(/^(\d+)\s*个项目$/)))return lead+m[1]+' 個項目'+tail;
    if((m=trimmed.match(/^永久删除\s*(\d+)\s*个项目？$/)))return lead+'永久刪除 '+m[1]+' 個項目？'+tail;
    if((m=trimmed.match(/^永久删除「(.+)」？$/)))return lead+'永久刪除「'+m[1]+'」？'+tail;
    if((m=trimmed.match(/^搜索\s*(\d+\+?)\s*网站(?:\.\.\.|…)?$/)))return lead+'搜尋 '+m[1]+' 網站…'+tail;
    if((m=trimmed.match(/^已添加\s*(\d+)\s*个网站到桌面$/)))return lead+'已加入 '+m[1]+' 個網站到桌面'+tail;
    if((m=trimmed.match(/^(\d+)\s*个网站$/)))return lead+m[1]+' 個網站'+tail;
    if((m=trimmed.match(/^探索\s*(\d+\+?)\s*精选网页应用$/)))return lead+'探索 '+m[1]+' 精選網頁應用'+tail;
    if((m=trimmed.match(/^(\d+)\s*个精选\s*GitHub\s*开源扩展$/)))return lead+m[1]+' 個精選 GitHub 開源擴充功能'+tail;
    if((m=trimmed.match(/^检测中\s*(\d+)\/(\d+)…$/)))return lead+'偵測中 '+m[1]+'/'+m[2]+'…'+tail;
    if((m=trimmed.match(/^共\s*(\d+)\s*个实例，可独立调整尺寸或移除$/)))return lead+'共 '+m[1]+' 個執行個體，可獨立調整尺寸或移除'+tail;
    if((m=trimmed.match(/^城市：(.+)$/)))return lead+'城市：'+(UI_DICT_TW[m[1]]||m[1])+tail;
    if((m=trimmed.match(/^((?:小|中|大|宽|超大)(?:\s*\/\s*(?:小|中|大|宽|超大))*)\s*·\s*(?:桌面已有\s*(\d+)\s*个|点击查看详情)$/))){
      const szs=m[1].replace(/宽/g,'寬');
      return lead+szs+' · '+(m[2]?'桌面已有 '+m[2]+' 個':'點擊查看詳情')+tail;
    }
    if((m=trimmed.match(/^(小|中|大|宽|超大)\s*\((\d+×\d+)\)$/)))return lead+m[1].replace('宽','寬')+' ('+m[2]+')'+tail;
    if((m=trimmed.match(/^·\s*桌面已有\s*(\d+)\s*个$/)))return lead+'· 桌面已有 '+m[1]+' 個'+tail;
    if((m=trimmed.match(/^＋\s*添加「(小|中|大|宽|超大)」到桌面$/)))return lead+'＋ 加入「'+m[1].replace('宽','寬')+'」到桌面'+tail;
    if((m=trimmed.match(/^今日日程\s*·\s*(\d+)$/)))return lead+'今日行程 · '+m[1]+tail;
    if((m=trimmed.match(/^(\d+)\s*核$/)))return lead+m[1]+' 核心'+tail;
    if((m=trimmed.match(/^(.+)\s*·\s*(\d+)\s*核$/)))return lead+m[1]+' · '+m[2]+' 核心'+tail;
    if((m=trimmed.match(/^文件缓存\s*(.+)$/)))return lead+'檔案快取 '+m[1]+tail;
    if((m=trimmed.match(/^局域网\s*(.+)$/)))return lead+'區域網路 '+m[1]+tail;
    if((m=trimmed.match(/^(\d+h\s*\d+m)\s*·\s*负载\s*(.+)$/)))return lead+m[1]+' · 負載 '+m[2]+tail;
    if((m=trimmed.match(/^一键打开\s*\((\d+)\)$/)))return lead+'一鍵開啟 ('+m[1]+')'+tail;
    if((m=trimmed.match(/^一键打开全部\s*\((\d+)\)$/)))return lead+'一鍵開啟全部 ('+m[1]+')'+tail;
    if((m=trimmed.match(/^添加网站到「(.+)」$/)))return lead+'新增網站到「'+(UI_DICT_TW[m[1]]||m[1])+'」'+tail;
  }
  return raw;
}
const _i18nOrigText=new WeakMap();
const _i18nOrigAttr=new WeakMap();
let _i18nBusy=false;
function translateDOM(root){
  if(!root||_i18nBusy)return;
  const lang=store?.settings?.language||'zh-CN';
  _i18nBusy=true;
  try{
    const walk=document.createTreeWalker(root,NodeFilter.SHOW_TEXT,null);
    let node;
    while((node=walk.nextNode())){
      const p=node.parentElement;
      if(!p)continue;
      const tag=p.tagName;
      if(tag==='SCRIPT'||tag==='STYLE'||tag==='PRE'||tag==='CODE'||tag==='KBD')continue;
      if(p.closest('.mcp-code'))continue;
      let orig=_i18nOrigText.get(node);
      if(orig===undefined){
        if(!/[\u4e00-\u9fff]/.test(node.nodeValue||''))continue;
        orig=node.nodeValue;
        _i18nOrigText.set(node,orig);
      }
      const next=translateStr(orig,lang);
      if(node.nodeValue!==next)node.nodeValue=next;
    }
    const els=root.querySelectorAll?root.querySelectorAll('[placeholder],[title]'):[];
    els.forEach(el=>{
      let map=_i18nOrigAttr.get(el);
      if(!map){map={};_i18nOrigAttr.set(el,map);}
      ['placeholder','title'].forEach(attr=>{
        const cur=el.getAttribute(attr);
        if(cur===null)return;
        if(map[attr]===undefined){
          if(!/[\u4e00-\u9fff]/.test(cur))return;
          map[attr]=cur;
        }
        const next=translateStr(map[attr],lang);
        if(cur!==next)el.setAttribute(attr,next);
      });
    });
    if(root.querySelectorAll){
      root.querySelectorAll('select.set-sel').forEach(sel=>sel._gsSync?.());
    }
  }finally{_i18nBusy=false;}
}
let _i18nObs=null,_i18nRaf=0,_i18nPending=new Set();
function ensureI18nObserver(){
  if(_i18nObs||!document.body)return;
  _i18nObs=new MutationObserver(muts=>{
    if(_i18nBusy||(store?.settings?.language||'zh-CN')==='zh-CN')return;
    for(const m of muts){
      if(m.type==='characterData'){if(m.target?.parentElement)_i18nPending.add(m.target.parentElement);}
      else{m.addedNodes?.forEach(n=>{if(n.nodeType===1)_i18nPending.add(n);else if(n.parentElement)_i18nPending.add(n.parentElement);});}
    }
    if(!_i18nPending.size||_i18nRaf)return;
    _i18nRaf=requestAnimationFrame(()=>{
      _i18nRaf=0;
      const roots=[..._i18nPending];_i18nPending.clear();
      for(const r of roots){if(r&&r.isConnected)translateDOM(r);}
    });
  });
  _i18nObs.observe(document.body,{childList:true,subtree:true,characterData:true});
}
function applyUILanguage(scope){
  const lang=store?.settings?.language||'zh-CN';
  document.documentElement.lang=lang;
  ensureI18nObserver();
  translateDOM(scope||document.body);
  if(scope&&scope!==document.body)translateDOM(document.body);
}
function settingsHTML(){
  const sideHTML=SET_GROUPS.map(grp=>grp.map(it=>
    `<div class="setitem ${setTab===it.id?'on':''}" data-tab="${it.id}">
      <span class="set-ic" style="background:${it.bg}">${svg(it.icon,13)}</span>
      <span>${it.name}</span>
    </div>`
  ).join('')).join('<div class="set-sep"></div>');
  return `<div class="settings">
   <div class="setside">
     <div class="me" id="set-me" title="关于 Panvo">${tileHTML('Panvo',null,'app-window')}<div><b>Panvo</b><small>桌面级浏览器</small></div></div>
     <div class="set-search">${svg('search',13)}<input id="set-q" value="${esc(setSearchQuery)}" placeholder="搜索设置…"></div>
     ${sideHTML}
   </div>
   <div class="setmain" id="setmain"><div class="set-inner setmain-anim">${settingsPane()}</div></div>
  </div>`;
}
function setSubHeader(parentName,title){
  return `<div class="set-sub-hd">
    <button type="button" class="set-back" id="set-sub-back">${svg('chevron-left',15)}<span>${esc(parentName)}</span></button>
    <h3>${esc(title)}</h3>
  </div>`;
}
function settingsPane(){
  const s=store.settings;
  const q=setSearchQuery.trim().toLowerCase();
  if(q){
    const hits=SET_SEARCH_INDEX.filter(it=>it.title.toLowerCase().includes(q)||it.desc.toLowerCase().includes(q)||it.kw.toLowerCase().includes(q));
    return `<h3>搜索结果</h3>
      ${hits.length?`<div class="set-sres">${hits.map(it=>{
        const meta=SET_GROUPS.flat().find(g=>g.id===it.tab);
        return `<div class="set-srow" data-jump="${it.tab}"${it.sub?` data-jump-sub="${it.sub}"`:''}>
          <span class="set-ic" style="width:26px;height:26px;border-radius:7px;display:flex;align-items:center;justify-content:center;color:#fff;background:${meta?.bg||'#8e8e93'}">${svg(meta?.icon||'settings',14)}</span>
          <span class="set-lbl" style="font-weight:500">${esc(it.title)}</span>
          <span class="set-val">${esc(meta?.name||'')}</span>
          <span class="chev">${svg('chevron-right',14)}</span>
        </div>`;
      }).join('')}</div>`:`<div class="setgroup"><div class="setrow" style="justify-content:center;color:var(--muted)">未找到匹配「${esc(setSearchQuery)}」的设置项</div></div>`}`;
  }

  if(setTab==='general'){
    const pubCount=(store.bookmarks||[]).filter(b=>!b.private).length;
    const allEngs=getAllEngines(),curEngId=getActiveEngine().id;
    const customEngs=Array.isArray(s.customEngines)?s.customEngines:[];
    if(setSubPage==='general-engines'){
      return `${setSubHeader('通用','自定义搜索引擎')}
        <div class="set-sec">已添加引擎</div>
        <div class="setgroup">
          ${customEngs.length?customEngs.map(en=>`
            <div class="setrow">
              <span class="set-lbl">${esc(en.name)}</span>
              <div class="sp"></div>
              <div class="set-ctl">
                ${en.id===curEngId?'<span class="perm-st ok">当前默认</span>':''}
                <select class="set-sel" data-eng-act="${esc(en.id)}" data-gs-action="1">
                  <option value="">操作…</option>
                  ${en.id===curEngId?'':'<option value="default">设为默认</option>'}
                  <option value="delete">删除引擎</option>
                </select>
              </div>
            </div>`).join(''):`<div class="setrow" style="color:var(--muted)">暂无自定义搜索引擎</div>`}
        </div>
        <div class="set-sec">添加新引擎</div>
        <div class="setgroup">
          <div class="set-eng-add">
            <input class="set-in" id="set-eng-name" placeholder="引擎名称" style="width:140px">
            <input class="set-in" id="set-eng-url" placeholder="搜索网址（含 {q}）" style="flex:1;min-width:180px">
            <button class="btn pri sm" id="set-eng-addbtn">添加引擎</button>
          </div>
        </div>`;
    }
    if(setSubPage==='general-shortcuts'){
      return `${setSubHeader('通用','快捷键管理')}
        <div class="set-sec">快捷键列表</div>
        <div class="setgroup">
          <div class="set-kbd-grid" id="set-kbd-grid">
            ${SHORTCUT_DEFS.map(([id,label,def])=>{
              const val=(s.shortcuts&&s.shortcuts[id])||def;
              return `<div class="set-kbd" data-sc-id="${id}" title="点击后按下新组合键，按 Esc 取消"><span>${label}</span><kbd>${esc(formatAccelDisplay(val))}</kbd></div>`;
            }).join('')}
          </div>
          <div class="setrow">
            <span class="set-lbl" id="set-kbd-status">快捷键维护</span>
            <div class="sp"></div>
            <div class="set-ctl">
              <select class="set-sel" id="set-kbd-act" data-gs-action="1">
                <option value="">选择操作…</option>
                <option value="check">检测占用冲突</option>
                <option value="reset">恢复全部默认</option>
              </select>
            </div>
          </div>
        </div>`;
    }
    return `<h3>通用</h3>
      <div class="set-sec">搜索引擎</div>
      <div class="setgroup">
        <div class="setrow">
          <span class="set-lbl">默认搜索引擎</span><div class="sp"></div>
          <div class="set-ctl">
            <select class="set-sel" id="set-eng-sel">
              ${allEngs.map(en=>`<option value="${esc(en.id)}"${en.id===curEngId?' selected':''}>${esc(en.name)}</option>`).join('')}
            </select>
          </div>
        </div>
        <div class="setrow link" data-sub="general-engines">
          <span class="set-lbl">自定义搜索引擎</span><div class="sp"></div>
          <div class="set-ctl"><span class="set-val">${customEngs.length} 个</span><span class="chev">${svg('chevron-right',15)}</span></div>
        </div>
      </div>
      <div class="set-sec">启动与浏览模式</div>
      <div class="setgroup">
        <div class="setrow">
          <span class="set-lbl">启动时行为</span><div class="sp"></div>
          <div class="set-ctl">
            <select class="set-sel" id="set-startup">
              <option value="blank"${(s.startupBehavior||'blank')==='blank'?' selected':''}>打开空白桌面</option>
              <option value="restore"${s.startupBehavior==='restore'?' selected':''}>恢复上次窗口</option>
              <option value="workspace"${s.startupBehavior==='workspace'?' selected':''}>自动打开工作区</option>
            </select>
          </div>
        </div>
        ${s.startupBehavior==='workspace'?`
        <div class="setrow">
          <span class="set-lbl">启动工作区套件</span><div class="sp"></div>
          <div class="set-ctl">
            <select class="set-sel" id="set-startup-ws">
              ${getWorkspaceGroups().map(g=>`<option value="${esc(g.id)}"${(s.startupWorkspaceId||getWorkspaceGroups()[0]?.id)===g.id?' selected':''}>${esc(g.name)} (${g.sites.length})</option>`).join('')}
            </select>
          </div>
        </div>`:''}
        <div class="setrow">
          <span class="set-lbl">新窗口打开页面</span><div class="sp"></div>
          <div class="set-ctl">
            <select class="set-sel" id="set-newwin">
              <option value="newtab"${(!s.newWindowBehavior||s.newWindowBehavior==='newtab')?' selected':''}>Panvo 起始页</option>
              <option value="search"${s.newWindowBehavior==='search'?' selected':''}>默认搜索引擎</option>
              <option value="custom"${s.newWindowBehavior==='custom'?' selected':''}>指定网站首页</option>
            </select>
          </div>
        </div>
        ${s.newWindowBehavior==='custom'?`
        <div class="setrow">
          <span class="set-lbl">新窗口默认网址</span><div class="sp"></div>
          <div class="set-ctl">
            <input class="set-in" id="set-newwin-url" style="width:220px" placeholder="输入完整网址，例如 https://…" value="${esc(s.newWindowUrl||'')}">
          </div>
        </div>`:''}
        <div class="setrow">
          <span class="set-lbl">默认浏览模式</span><div class="sp"></div>
          <div class="set-ctl">
            <select class="set-sel" id="set-def-mode">
              <option value="auto"${s.defaultBrowseMode==='auto'?' selected':''}>自动适配</option>
              <option value="desktop"${(!s.defaultBrowseMode||s.defaultBrowseMode==='desktop')?' selected':''}>电脑版</option>
              <option value="mobile"${s.defaultBrowseMode==='mobile'?' selected':''}>手机版</option>
            </select>
          </div>
        </div>
        <div class="setrow">
          <span class="set-lbl">手机版宽度阈值</span><div class="sp"></div>
          <div class="set-ctl">
            <input type="range" id="set-auto-w" min="460" max="720" step="10" value="${s.autoMobileWidth||560}" style="width:130px">
            <span id="set-auto-w-v" class="set-val" style="width:42px;text-align:right;font-variant-numeric:tabular-nums">${s.autoMobileWidth||560}px</span>
          </div>
        </div>
        <div class="setrow">
          <span class="set-lbl">系统默认浏览器</span><div class="sp"></div>
          <div class="set-ctl">
            <span class="set-val" id="set-defbr-txt">检测中…</span>
            <button class="btn sm" id="set-defbr-btn">设为默认</button>
          </div>
        </div>
      </div>
      <div class="set-sec">下载设置</div>
      <div class="setgroup">
        <div class="setrow">
          <span class="set-lbl">下载保存位置</span><div class="sp"></div>
          <div class="set-ctl">
            <span class="set-val" id="set-dl-path">${esc(s.downloadDir||'~/Downloads')}</span>
            <select class="set-sel" id="set-dl-act" data-gs-action="1">
              <option value="">目录操作…</option>
              <option value="pick">更改保存目录…</option>
              <option value="open">在访达中打开</option>
            </select>
          </div>
        </div>
        <div class="setrow">
          <span class="set-lbl">下载前询问保存位置</span><div class="sp"></div>
          <div class="set-ctl"><div class="gswitch ${s.downloadAsk?'on':''}" id="sw-dl-ask" role="switch" aria-checked="${!!s.downloadAsk}"><i></i></div></div>
        </div>
      </div>
      <div class="set-sec">语言与字体</div>
      <div class="setgroup">
        <div class="setrow">
          <span class="set-lbl">界面与首选语言</span><div class="sp"></div>
          <div class="set-ctl">
            <select class="set-sel" id="set-lang">
              <option value="zh-CN"${(s.language||'zh-CN')==='zh-CN'?' selected':''}>简体中文</option>
              <option value="zh-TW"${s.language==='zh-TW'?' selected':''}>繁體中文</option>
              <option value="en-US"${s.language==='en-US'?' selected':''}>English (US)</option>
            </select>
          </div>
        </div>
        <div class="setrow">
          <span class="set-lbl">网页默认字体</span><div class="sp"></div>
          <div class="set-ctl">
            <select class="set-sel" id="set-font-family">
              <option value="system"${(!s.fontFamily||s.fontFamily==='system')?' selected':''}>系统默认</option>
              <option value="-apple-system, 'PingFang SC', sans-serif"${s.fontFamily==="-apple-system, 'PingFang SC', sans-serif"?' selected':''}>苹方无衬线</option>
              <option value="'Songti SC', Georgia, serif"${s.fontFamily==="'Songti SC', Georgia, serif"?' selected':''}>宋体衬线</option>
              <option value="'SF Mono', Menlo, monospace"${s.fontFamily==="'SF Mono', Menlo, monospace"?' selected':''}>等宽字体</option>
            </select>
          </div>
        </div>
        <div class="setrow">
          <span class="set-lbl">网页默认字号</span><div class="sp"></div>
          <div class="set-ctl">
            <input type="range" id="set-font-size" min="13" max="22" value="${s.fontSize||16}" style="width:130px">
            <span id="set-font-size-v" class="set-val" style="width:36px;text-align:right;font-variant-numeric:tabular-nums">${s.fontSize||16}px</span>
          </div>
        </div>
      </div>
      <div class="set-sec">数据与快捷键</div>
      <div class="setgroup">
        <div class="setrow">
          <span class="set-lbl">已收藏网站</span><div class="sp"></div>
          <div class="set-ctl"><span class="set-val" style="font-variant-numeric:tabular-nums">${pubCount} 个</span></div>
        </div>
        <div class="setrow link" id="set-open-hist">
          <span class="set-lbl">浏览历史记录</span><div class="sp"></div>
          <div class="set-ctl"><span class="set-val">${(store.history||[]).filter(h=>!isPrivateHistoryUrl(h?.url)).length} 条</span><span class="chev">${svg('chevron-right',15)}</span></div>
        </div>
        <div class="setrow link" data-sub="general-shortcuts">
          <span class="set-lbl">自定义快捷键</span><div class="sp"></div>
          <div class="set-ctl"><span class="set-val">${SHORTCUT_DEFS.length} 项</span><span class="chev">${svg('chevron-right',15)}</span></div>
        </div>
      </div>`;
  }

  if(setTab==='appearance'||setTab==='wallpaper'){
    const th=s.theme||'system';
    const cw=String(s.customWallpaper||'');
    const isBuiltin=cw.startsWith('builtin:');
    const curBuiltinId=isBuiltin?cw.slice(8):'';
    const curBuiltin=isBuiltin?CAYO_WALLPAPERS.find(x=>x.id===curBuiltinId):null;
    const hasLocal=!!cw&&!isBuiltin;
    const thumbSrc=curBuiltin?cayoWallpaperDataUri(curBuiltin.id):(hasLocal?cw:(bingWall?.src||''));
    const curTitle=curBuiltin?curBuiltin.name:(hasLocal?'本地自定义壁纸':(bingWall?.title||'必应每日壁纸'));
    const isDarkNow=document.body.classList.contains('dark');
    return `<h3>外观与壁纸</h3>
      <div class="set-sec">昼夜主题</div>
      <div class="setgroup">
        <div class="setrow">
          <span class="set-lbl">液态玻璃昼夜切换</span><div class="sp"></div>
          <div class="set-ctl">
            <div class="glass-theme-toggle ${isDarkNow?'is-dark':''}" id="glass-theme-toggle" role="switch" aria-checked="${isDarkNow}" title="点击切换昼夜外观">
              <i class="gtt-knob"></i>
              <span class="gtt-ic gtt-sun">${svg('sun',13)}</span>
              <span class="gtt-ic gtt-moon">${svg('moon',13)}</span>
            </div>
          </div>
        </div>
        <div class="theme-cards" id="theme-cards" style="border-top:1px solid var(--line)">
          <div class="theme-card ${th==='light'?'on':''}" data-v="light"><div class="tc-prev tc-light"><div class="tc-win"></div></div><span>浅色</span></div>
          <div class="theme-card ${th==='dark'?'on':''}" data-v="dark"><div class="tc-prev tc-dark"><div class="tc-win"></div></div><span>深色</span></div>
          <div class="theme-card ${th==='system'?'on':''}" data-v="system"><div class="tc-prev tc-auto"><div class="tc-win"></div></div><span>跟随系统</span></div>
        </div>
      </div>
      <div class="set-sec">当前壁纸</div>
      <div class="setgroup">
        <div class="setrow">
          <div class="wall-card" style="padding:4px 0;flex:1;align-items:center">
            <div class="wall-thumb" id="bing-thumb" style="${thumbSrc?`background-image:url('${esc(thumbSrc)}')`:''}"></div>
            <div class="wall-meta" style="display:flex;align-items:center;justify-content:space-between;gap:12px">
              <b id="bing-title" style="font-size:13.5px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(curTitle)}</b>
              <div class="set-ctl">
                <select class="set-sel" id="wall-act" data-gs-action="1">
                  <option value="">更换壁纸…</option>
                  <option value="next">换一张必应壁纸</option>
                  <option value="today">恢复今日必应</option>
                  <option value="local">选择本地图片…</option>
                </select>
              </div>
            </div>
          </div>
        </div>
      </div>
      <div class="set-sec">Panvo 专属壁纸</div>
      <div class="setgroup">
        <div class="wall-gallery">
          ${CAYO_WALLPAPERS.map(w=>`
            <div class="wall-opt${curBuiltinId===w.id?' on':''}" data-cayo-wall="${w.id}">
              <div class="wo-img" style="background-image:url('${esc(cayoWallpaperDataUri(w.id))}')"></div>
              <div class="wo-meta"><span>${esc(w.name)}</span></div>
            </div>`).join('')}
        </div>
      </div>`;
  }

  if(setTab==='desktop'){
    const ds=Math.min(64,Math.max(36,s.dockSize||48));
    return `<h3>桌面与程序坞</h3>
      <div class="set-sec">程序坞</div>
      <div class="setgroup">
        <div class="setrow">
          <span class="set-lbl">程序坞图标大小</span><div class="sp"></div>
          <div class="set-ctl">
            <input type="range" id="dock-size" min="36" max="64" value="${ds}" style="width:140px">
            <span id="dock-size-v" class="set-val" style="width:36px;text-align:right;font-variant-numeric:tabular-nums">${ds}px</span>
          </div>
        </div>
      </div>
      <div class="set-sec">桌面网格与小组件</div>
      <div class="setgroup">
        <div class="setrow link" id="set-open-widgets">
          <span class="set-lbl">管理桌面小组件</span><div class="sp"></div>
          <div class="set-ctl"><span class="chev">${svg('chevron-right',15)}</span></div>
        </div>
        <div class="setrow">
          <span class="set-lbl">桌面布局</span><div class="sp"></div>
          <div class="set-ctl">
            <button class="btn sm" id="set-desk-reset">恢复默认布局</button>
            <button class="btn sm danger" id="set-desk-clear">清空桌面</button>
          </div>
        </div>
      </div>`;
  }

  if(setTab==='network'){
    return `<h3>网络与代理</h3>
      <div class="set-sec">智能分流</div>
      <div class="setgroup">
        <div class="setrow">
          <span class="set-lbl">智能 VPN 代理分流</span><div class="sp"></div>
          <div class="set-ctl"><div class="gswitch ${s.smartProxy!==false?'on':''}" id="sw-smartproxy" role="switch" aria-checked="${s.smartProxy!==false}"><i></i></div></div>
        </div>
        <div class="setrow">
          <span class="set-lbl">系统代理状态</span><div class="sp"></div>
          <div class="set-ctl">
            <span class="set-val" id="proxy-status-txt">检测中…</span>
            <button class="btn sm" id="btn-proxy-ref">重新检测</button>
          </div>
        </div>
      </div>
      <div class="set-sec">手动覆盖</div>
      <div class="setgroup">
        <div class="setrow">
          <span class="set-lbl">自定义代理地址</span><div class="sp"></div>
          <div class="set-ctl">
            <input class="set-in" id="in-customproxy" value="${esc(s.customProxy||'')}" placeholder="留空跟随系统代理">
          </div>
        </div>
      </div>`;
  }

  if(setTab==='browser'){
    const spEntries=Object.entries(store.sitePrefs||{}).filter(([k,p])=>{
      if(!k||!p)return false;
      return (p.browseMode&&p.browseMode!=='desktop')||(p.proxyMode&&p.proxyMode!=='auto')||(p.zoom&&Math.abs(p.zoom-1)>=0.02)||p.muted||p.incognito||p.rememberLastUrl;
    });
    const wlList=[...new Set(String(s.tabSleepWhitelist||'').split(/[,，\s]+/).map(x=>x.trim().toLowerCase()).filter(Boolean))];
    const badgeOf=p=>{
      const tags=[];
      if(p.browseMode==='auto')tags.push('<span class="perm-st ok">自动模式</span>');
      else if(p.browseMode==='mobile')tags.push('<span class="perm-st sys">手机版</span>');
      else if(p.browseMode==='reader')tags.push('<span class="perm-st warn">阅读模式</span>');
      if(p.proxyMode==='direct')tags.push('<span class="perm-st ok">直连</span>');
      else if(p.proxyMode==='proxy')tags.push('<span class="perm-st warn">走代理</span>');
      if(p.zoom&&Math.abs(p.zoom-1)>=0.02)tags.push(`<span class="perm-st sys">${Math.round(p.zoom*100)}%</span>`);
      if(p.muted)tags.push('<span class="perm-st sys">静音</span>');
      if(p.incognito)tags.push('<span class="perm-st err">无痕</span>');
      return tags.join(' ');
    };
    if(setSubPage==='browser-whitelist'){
      return `${setSubHeader('浏览器','永不休眠白名单')}
        <div class="set-sec">添加域名</div>
        <div class="setgroup">
          <div class="set-eng-add">
            <input class="set-in" id="in-sleep-add" placeholder="输入域名或网址，回车添加" style="flex:1;min-width:180px">
            <button class="btn pri sm" id="btn-sleep-add">添加域名</button>
          </div>
          <div class="setrow">
            <span class="set-lbl">常用邮箱域名预设</span><div class="sp"></div>
            <div class="set-ctl"><button class="btn sm" id="btn-sleep-mail-preset">一键补全</button></div>
          </div>
        </div>
        <div class="set-sec">白名单列表（${wlList.length}）</div>
        <div class="setgroup">
          <div class="wl-tags" id="sleep-wl-tags" style="padding:12px 15px">
            ${wlList.length?wlList.map(d=>`<span class="wl-tag"><span>${esc(d)}</span><button type="button" data-rm-wl="${esc(d)}" title="移除">×</button></span>`).join(''):'<span style="font-size:12.5px;color:var(--muted)">暂无白名单域名</span>'}
          </div>
        </div>`;
    }
    if(setSubPage==='browser-sites'){
      return `${setSubHeader('浏览器','已定制站点管理')}
        <div class="set-sec">独立配置站点（${spEntries.length}）</div>
        <div class="setgroup">
          ${spEntries.length?spEntries.map(([k,p])=>`
            <div class="setrow">
              <span class="set-lbl">${esc(k)}</span>
              <div class="sp"></div>
              <div class="set-ctl">
                ${badgeOf(p)}
                <button class="btn sm" data-reset-sp="${esc(k)}">重置</button>
              </div>
            </div>`).join(''):'<div class="setrow" style="color:var(--muted)">暂无独立配置站点</div>'}
          ${spEntries.length?`<div class="setrow"><span class="set-lbl">重置全部站点配置</span><div class="sp"></div><div class="set-ctl"><button class="btn danger sm" id="btn-reset-all-sp">全部重置</button></div></div>`:''}
        </div>`;
    }
    const sleepCnt=winState.filter(x=>x.sleeping).length;
    return `<h3>浏览器</h3>
      <div class="set-sec">性能与内存节省</div>
      <div class="setgroup">
        <div class="setrow">
          <span class="set-lbl">后台窗口自动休眠</span><div class="sp"></div>
          <div class="set-ctl">
            <span class="set-val">休眠中 ${sleepCnt}</span>
            <div class="gswitch ${s.tabSleepEnabled!==false?'on':''}" id="sw-sleep" role="switch" aria-checked="${s.tabSleepEnabled!==false}"><i></i></div>
          </div>
        </div>
        <div class="setrow">
          <span class="set-lbl">闲置休眠时长</span><div class="sp"></div>
          <div class="set-ctl">
            <select class="set-sel" id="set-sleep-min">
              <option value="15"${Number(s.tabSleepMinutes)===15?' selected':''}>15 分钟</option>
              <option value="30"${(!s.tabSleepMinutes||Number(s.tabSleepMinutes)===30)?' selected':''}>30 分钟</option>
              <option value="60"${Number(s.tabSleepMinutes)===60?' selected':''}>60 分钟</option>
              <option value="120"${Number(s.tabSleepMinutes)===120?' selected':''}>2 小时</option>
            </select>
          </div>
        </div>
        <div class="setrow link" data-sub="browser-whitelist">
          <span class="set-lbl">永不休眠白名单</span><div class="sp"></div>
          <div class="set-ctl"><span class="set-val">${wlList.length} 个</span><span class="chev">${svg('chevron-right',15)}</span></div>
        </div>
        <div class="setrow">
          <span class="set-lbl">CDN 预连接与后退缓存</span><div class="sp"></div>
          <div class="set-ctl"><div class="gswitch ${s.perfPreconnect!==false?'on':''}" id="sw-preconnect" role="switch" aria-checked="${s.perfPreconnect!==false}"><i></i></div></div>
        </div>
      </div>
      <div class="set-sec">站点与内核</div>
      <div class="setgroup">
        <div class="setrow link" data-sub="browser-sites">
          <span class="set-lbl">已定制站点管理</span><div class="sp"></div>
          <div class="set-ctl"><span class="set-val">${spEntries.length} 个</span><span class="chev">${svg('chevron-right',15)}</span></div>
        </div>
        <div class="setrow">
          <span class="set-lbl">渲染内核</span><div class="sp"></div>
          <div class="set-ctl"><span class="set-val" id="chrome-ver">—</span></div>
        </div>
        <div class="setrow">
          <span class="set-lbl">登录状态持久化</span><div class="sp"></div>
          <div class="set-ctl"><span class="perm-st ok">已开启</span></div>
        </div>
        <div class="setrow">
          <span class="set-lbl">网页磁盘缓存</span><div class="sp"></div>
          <div class="set-ctl"><button class="btn sm" id="btn-clear-cache">清除缓存</button></div>
        </div>
      </div>`;
  }

  if(setTab==='extensions'){
    const gext=Object.assign({adBlock:true,allowCopy:false,darkAdapt:false,videoBoost:false,pageTranslate:false},s.globalExtDefaults||{});
    const builtins=[
      ['adBlock','shield','广告与弹窗净化','#ef4444,#dc2626'],
      ['allowCopy','clipboard-check','解除复制与右键限制','#3b82f6,#2563eb'],
      ['darkAdapt','moon','强制网页深色适配','#6366f1,#4f46e5'],
      ['videoBoost','play-circle','视频倍速与画中画','#10b981,#059669'],
      ['pageTranslate','languages','网页双语翻译','#0ea5e9,#0284c7'],
    ];
    if(setSubPage==='ext-pins'){
      return `${setSubHeader('拓展插件','工具栏固定插件')}
        <div class="set-sec">全局展示策略</div>
        <div class="setgroup">
          <div class="setrow">
            <span class="set-lbl">默认向所有网站展示固定插件</span><div class="sp"></div>
            <div class="set-ctl"><div class="gswitch ${s.extPinGlobalDefault!==false?'on':''}" id="set-ext-pin-global" role="switch" aria-checked="${s.extPinGlobalDefault!==false}"><i></i></div></div>
          </div>
        </div>
        <div class="set-sec">全局固定列表</div>
        <div class="setgroup" id="set-ext-global-pins">
          <div class="setrow" style="color:var(--muted)">正在加载…</div>
        </div>
        <div class="set-sec">按网站独立固定</div>
        <div class="setgroup">
          <div class="set-eng-add">
            <select class="set-sel" id="set-ext-site-pick" style="flex:1"></select>
            <button class="btn pri sm" id="set-ext-site-add">添加站点</button>
          </div>
        </div>
        <div id="set-ext-site-pins"></div>`;
    }
    return `<h3>拓展插件</h3>
      <div class="set-sec">内置净化与增强</div>
      <div class="setgroup">
        ${builtins.map(([k,ic,name,grad])=>`
          <div class="setrow">
            <span class="perm-ic" style="background:linear-gradient(180deg,${grad})">${svg(ic,15)}</span>
            <span class="set-lbl">${name}</span><div class="sp"></div>
            <div class="set-ctl"><div class="gswitch ${gext[k]?'on':''}" data-gext="${k}" data-gext-name="${name}" role="switch" aria-checked="${!!gext[k]}"><i></i></div></div>
          </div>`).join('')}
      </div>
      <div class="set-sec">Chrome 扩展管理</div>
      <div class="setgroup">
        <div class="setrow">
          <span class="set-lbl">安装本地扩展</span><div class="sp"></div>
          <div class="set-ctl">
            <select class="set-sel" id="set-ext-inst" data-gs-action="1">
              <option value="">安装方式…</option>
              <option value="zip">安装 ZIP 压缩包</option>
              <option value="dir">加载已解压目录</option>
            </select>
          </div>
        </div>
        <div class="setrow link" data-sub="ext-pins">
          <span class="set-lbl">工具栏固定插件</span><div class="sp"></div>
          <div class="set-ctl"><span class="set-val">${(store.pinnedExtensions||[]).length} 个</span><span class="chev">${svg('chevron-right',15)}</span></div>
        </div>
      </div>
      <div class="set-sec">已安装扩展</div>
      <div class="setgroup" id="set-ext-list">
        <div class="setrow" style="color:var(--muted)">正在读取…</div>
      </div>`;
  }

  if(setTab==='ai'){
    if(setSubPage==='ai-windows'){
      return `${setSubHeader('AI 协同','活跃 AI 协同窗口')}
        <div class="set-sec">运行中的协同窗口</div>
        <div class="setgroup" id="mcp-ai-wins">
          <div class="setrow" style="color:var(--muted)">正在读取…</div>
        </div>`;
    }
    return `<h3>AI 协同</h3>
      <div class="set-sec">本地 MCP 服务</div>
      <div class="setgroup">
        <div class="setrow">
          <span class="set-lbl">启用本地 MCP 服务</span><div class="sp"></div>
          <div class="set-ctl"><div class="gswitch" id="mcp-enable" role="switch" aria-checked="false"><i></i></div></div>
        </div>
        <div class="setrow">
          <span class="set-lbl">服务状态</span><div class="sp"></div>
          <div class="set-ctl"><span class="set-val" id="mcp-status-val">读取中…</span></div>
        </div>
        <div class="setrow">
          <span class="set-lbl">监听端口</span><div class="sp"></div>
          <div class="set-ctl">
            <input class="set-in" id="mcp-port" type="number" min="1024" max="65535" value="19527" style="width:104px;text-align:center">
            <button class="btn sm" id="mcp-port-save">应用端口</button>
          </div>
        </div>
        <div class="setrow">
          <span class="set-lbl">访问令牌</span><div class="sp"></div>
          <div class="set-ctl">
            <span class="set-val" id="mcp-token-txt" style="font-family:ui-monospace,SFMono-Regular,Menlo,monospace;max-width:130px">—</span>
            <select class="set-sel" id="mcp-token-act" data-gs-action="1">
              <option value="">令牌操作…</option>
              <option value="copy">复制令牌</option>
              <option value="regen">重新生成令牌</option>
            </select>
          </div>
        </div>
        <div class="setrow">
          <span class="set-lbl">允许 AI 执行页面脚本 (browser_eval)<small style="display:block;font-size:11px;color:var(--muted);font-weight:400">默认关闭以防任意 JS 注入；仅在深度调试时按需开启</small></span><div class="sp"></div>
          <div class="set-ctl"><div class="gswitch" id="mcp-allow-eval" role="switch" aria-checked="false"><i></i></div></div>
        </div>
      </div>
      <div class="set-sec">外部客户端接入</div>
      <div class="setgroup">
        <div class="setrow">
          <span class="set-lbl">接入协议</span><div class="sp"></div>
          <div class="set-ctl">
            <select class="set-sel" id="mcp-cfg-mode">
              <option value="stdio"${mcpCfgMode==='stdio'?' selected':''}>Stdio 桥接</option>
              <option value="http"${mcpCfgMode==='http'?' selected':''}>Streamable HTTP</option>
            </select>
          </div>
        </div>
        <div style="padding:10px 15px 4px">
          <pre class="mcp-code" id="mcp-cfg-json">正在生成配置…</pre>
        </div>
        <div class="setrow">
          <span class="set-lbl">客户端配置 JSON</span><div class="sp"></div>
          <div class="set-ctl"><button class="btn pri sm" id="mcp-copy-cfg">复制配置</button></div>
        </div>
      </div>
      <div class="set-sec">窗口与隔离容器</div>
      <div class="setgroup">
        <div class="setrow link" data-sub="ai-windows">
          <span class="set-lbl">活跃 AI 协同窗口</span><div class="sp"></div>
          <div class="set-ctl"><span class="set-val" id="mcp-ai-cnt">0 个</span><span class="chev">${svg('chevron-right',15)}</span></div>
        </div>
        <div class="setrow">
          <span class="set-lbl">闲置自动关闭<small style="display:block;font-size:11px;color:var(--muted);font-weight:400">小窗模式无 AI 调用且未处于人工接管时自动关闭</small></span><div class="sp"></div>
          <div class="set-ctl">
            <select class="set-sel" id="mcp-idle-close">
              <option value="0">不自动关闭</option>
              <option value="5">5 分钟</option>
              <option value="10">10 分钟（推荐）</option>
              <option value="15">15 分钟</option>
              <option value="30">30 分钟</option>
              <option value="60">1 小时</option>
            </select>
          </div>
        </div>
        <div class="setrow">
          <span class="set-lbl">AI 隔离容器数据</span><div class="sp"></div>
          <div class="set-ctl"><button class="btn danger sm" id="mcp-clear-data">立即清理</button></div>
        </div>
      </div>`;
  }

  if(setTab==='notifications'){
    const nc=Object.assign({enabled:true,dnd:false,style:'banner',sound:true,preview:'always',badge:true,unreadFallback:true,cooldownSec:12},s.notifications||{});
    const nSites=store.notifySites||{};
    const bgSites=badgeBgSites||{};
    const siteMap=new Map();
    const addCand=(url,title,prio)=>{
      const sk=siteKeyOf(url);if(!sk)return;
      const prev=siteMap.get(sk);
      if(!prev||prio>prev.prio)siteMap.set(sk,{siteKey:sk,url:url||prev?.url||('https://'+sk),title:title||prev?.title||sk,prio});
    };
    (store.bookmarks||[]).forEach(b=>addCand(b.url,b.title,2));
    [...windows.values()].forEach(w=>{if(w.kind==='web'&&w.url)addCand(w.url,w.title,1)});
    Object.entries(bgSites).forEach(([sk,v])=>addCand(v?.url||('https://'+sk),v?.title||sk,3));
    Object.entries(nSites).forEach(([sk,v])=>addCand(v?.url||('https://'+sk),v?.title||sk,4));
    const allSites=[...siteMap.values()].sort((a,b)=>{
      const ac=(nSites[a.siteKey]?2:0)+(bgSites[a.siteKey]?1:0);
      const bc=(nSites[b.siteKey]?2:0)+(bgSites[b.siteKey]?1:0);
      if(bc!==ac)return bc-ac;
      return (a.title||a.siteKey).localeCompare(b.title||b.siteKey,'zh-CN');
    });
    const styleLabel=v=>v==='alert'?'提醒':v==='none'?'无':'横幅';
    if(setSubPage==='notify-sites'){
      const siteRowsHTML=allSites.length?allSites.map(item=>{
        const sk=item.siteKey,cfg=nSites[sk]||null;
        const isOn=!cfg||cfg.enabled!==false;
        const isBg=!!bgSites[sk];
        const bdg=siteBadges[sk];
        const bdgTxt=bdg?(bdg.count>0?(bdg.count>99?'99+':String(bdg.count)):'•'):'';
        const expanded=notifyOpenKey===sk;
        const stVal=cfg?.style||'inherit';
        const sndVal=cfg&&typeof cfg.sound==='boolean'?String(cfg.sound):'inherit';
        const bdgVal=cfg&&typeof cfg.badge==='boolean'?String(cfg.badge):'inherit';
        const prvVal=cfg?.preview||'inherit';
        return `<div class="nsite-item" data-nsk="${esc(sk)}">
          <div class="nsite-head" data-nexp="${esc(sk)}">
            <div class="nsite-ic">${tileHTML(item.title,item.url)}</div>
            <div class="nsite-meta">
              <div class="nsite-name"><span>${esc(item.title)}</span>${bdgTxt?`<span class="nsite-pill">${esc(bdgTxt)}</span>`:''}${isBg?`<span class="nsite-pill bg">保活</span>`:''}</div>
            </div>
            <span class="gswitch ${isOn?'on':''}" data-nsite-toggle="${esc(sk)}" data-nurl="${esc(item.url)}" data-ntitle="${esc(item.title)}" role="switch" aria-checked="${isOn}"><i></i></span>
            <span class="chev" style="transform:${expanded?'rotate(90deg)':'none'};transition:transform .16s">${svg('chevron-right',14)}</span>
          </div>
          ${expanded?`<div class="nsite-cfg">
            <div class="setrow" style="padding:8px 0">
              <span class="set-lbl">提醒方式</span><div class="sp"></div>
              <div class="set-ctl"><select class="set-sel" data-ncfg="style" data-nsk="${esc(sk)}" data-nurl="${esc(item.url)}" data-ntitle="${esc(item.title)}">
                <option value="inherit"${stVal==='inherit'?' selected':''}>跟随全局（${styleLabel(nc.style)}）</option>
                <option value="banner"${stVal==='banner'?' selected':''}>横幅</option>
                <option value="alert"${stVal==='alert'?' selected':''}>提醒</option>
                <option value="none"${stVal==='none'?' selected':''}>无</option>
              </select></div>
            </div>
            <div class="setrow" style="padding:8px 0">
              <span class="set-lbl">提示音</span><div class="sp"></div>
              <div class="set-ctl"><select class="set-sel" data-ncfg="sound" data-nsk="${esc(sk)}" data-nurl="${esc(item.url)}" data-ntitle="${esc(item.title)}">
                <option value="inherit"${sndVal==='inherit'?' selected':''}>跟随全局</option>
                <option value="true"${sndVal==='true'?' selected':''}>开启</option>
                <option value="false"${sndVal==='false'?' selected':''}>静音</option>
              </select></div>
            </div>
            <div class="setrow" style="padding:8px 0">
              <span class="set-lbl">图标角标</span><div class="sp"></div>
              <div class="set-ctl"><select class="set-sel" data-ncfg="badge" data-nsk="${esc(sk)}" data-nurl="${esc(item.url)}" data-ntitle="${esc(item.title)}">
                <option value="inherit"${bdgVal==='inherit'?' selected':''}>跟随全局</option>
                <option value="true"${bdgVal==='true'?' selected':''}>显示</option>
                <option value="false"${bdgVal==='false'?' selected':''}>隐藏</option>
              </select></div>
            </div>
            <div class="setrow" style="padding:8px 0">
              <span class="set-lbl">消息预览</span><div class="sp"></div>
              <div class="set-ctl"><select class="set-sel" data-ncfg="preview" data-nsk="${esc(sk)}" data-nurl="${esc(item.url)}" data-ntitle="${esc(item.title)}">
                <option value="inherit"${prvVal==='inherit'?' selected':''}>跟随全局</option>
                <option value="always"${prvVal==='always'?' selected':''}>始终显示</option>
                <option value="whenActive"${prvVal==='whenActive'?' selected':''}>仅激活时</option>
                <option value="never"${prvVal==='never'?' selected':''}>从不显示</option>
              </select></div>
            </div>
            <div class="setrow" style="padding:8px 0">
              <span class="set-lbl">关窗后后台保活</span><div class="sp"></div>
              <div class="set-ctl"><span class="gswitch ${isBg?'on':''}" data-nbg-toggle="${esc(sk)}" data-nurl="${esc(item.url)}" data-ntitle="${esc(item.title)}" role="switch" aria-checked="${isBg}"><i></i></span></div>
            </div>
            <div class="setrow" style="padding:8px 0">
              <span class="set-lbl">站点操作</span><div class="sp"></div>
              <div class="set-ctl"><select class="set-sel" data-nsite-act="${esc(sk)}" data-nurl="${esc(item.url)}" data-ntitle="${esc(item.title)}" data-gs-action="1">
                <option value="">选择操作…</option>
                <option value="test">发送测试通知</option>
                <option value="open">打开网站</option>
                <option value="clear">清除未读角标</option>
                <option value="reset">恢复默认规则</option>
              </select></div>
            </div>
          </div>`:''}
        </div>`;
      }).join(''):'<div class="setrow" style="color:var(--muted)">暂无已配置通知的网站</div>';
      return `${setSubHeader('通知与提醒','网站通知管理')}
        <div class="set-sec">添加网站</div>
        <div class="setgroup">
          <div class="set-eng-add">
            <input class="set-in" id="n-add-url" placeholder="网站域名或网址" style="flex:1;min-width:160px">
            <input class="set-in" id="n-add-title" placeholder="名称（可选）" style="width:120px">
            <button class="btn pri sm" id="n-add-btn">添加网站</button>
          </div>
        </div>
        <div class="set-sec">网站列表（${allSites.length}）</div>
        <div class="setgroup" id="n-site-list">${siteRowsHTML}</div>`;
    }
    return `<h3>通知与提醒</h3>
      <div class="set-sec">全局提醒</div>
      <div class="setgroup">
        <div class="setrow">
          <span class="set-lbl">允许网页发送通知</span><div class="sp"></div>
          <div class="set-ctl"><span class="gswitch ${nc.enabled?'on':''}" id="n-sw-enabled" role="switch" aria-checked="${nc.enabled}"><i></i></span></div>
        </div>
        <div class="setrow">
          <span class="set-lbl">勿扰模式</span><div class="sp"></div>
          <div class="set-ctl"><span class="gswitch ${nc.dnd?'on':''}" id="n-sw-dnd" role="switch" aria-checked="${nc.dnd}"><i></i></span></div>
        </div>
        <div class="nstyle-cards">
          <div class="nstyle-card ${nc.style==='none'?'on':''}" data-nstyle="none">
            <div class="ns-prev"><div class="ns-bar"></div></div>
            <b>无</b>
          </div>
          <div class="nstyle-card ${nc.style==='banner'?'on':''}" data-nstyle="banner">
            <div class="ns-prev"><div class="ns-bar"></div><div class="ns-toast"><i></i><em></em></div></div>
            <b>横幅</b>
          </div>
          <div class="nstyle-card ${nc.style==='alert'?'on':''}" data-nstyle="alert">
            <div class="ns-prev"><div class="ns-bar"></div><div class="ns-toast alert"><div class="ns-top"><i></i><em></em></div><div class="ns-btns"><span></span><span></span></div></div></div>
            <b>提醒</b>
          </div>
        </div>
        <div class="setrow">
          <span class="set-lbl">播放通知提示音</span><div class="sp"></div>
          <div class="set-ctl"><span class="gswitch ${nc.sound?'on':''}" id="n-sw-sound" role="switch" aria-checked="${nc.sound}"><i></i></span></div>
        </div>
        <div class="setrow">
          <span class="set-lbl">显示消息预览</span><div class="sp"></div>
          <div class="set-ctl">
            <select class="set-sel" id="n-sel-preview">
              <option value="always"${nc.preview==='always'?' selected':''}>始终显示</option>
              <option value="whenActive"${nc.preview==='whenActive'?' selected':''}>仅窗口激活时</option>
              <option value="never"${nc.preview==='never'?' selected':''}>从不显示</option>
            </select>
          </div>
        </div>
        <div class="setrow">
          <span class="set-lbl">桌面与程序坞角标</span><div class="sp"></div>
          <div class="set-ctl"><span class="gswitch ${nc.badge?'on':''}" id="n-sw-badge" role="switch" aria-checked="${nc.badge}"><i></i></span></div>
        </div>
        <div class="setrow">
          <span class="set-lbl">未读数上升兜底提醒</span><div class="sp"></div>
          <div class="set-ctl"><span class="gswitch ${nc.unreadFallback?'on':''}" id="n-sw-fallback" role="switch" aria-checked="${nc.unreadFallback}"><i></i></span></div>
        </div>
        <div class="setrow">
          <span class="set-lbl">防刷屏冷却时间</span><div class="sp"></div>
          <div class="set-ctl">
            <select class="set-sel" id="n-sel-cd">
              <option value="0"${Number(nc.cooldownSec)===0?' selected':''}>不限制</option>
              <option value="5"${Number(nc.cooldownSec)===5?' selected':''}>5 秒</option>
              <option value="12"${Number(nc.cooldownSec)===12?' selected':''}>12 秒</option>
              <option value="30"${Number(nc.cooldownSec)===30?' selected':''}>30 秒</option>
              <option value="60"${Number(nc.cooldownSec)===60?' selected':''}>60 秒</option>
            </select>
          </div>
        </div>
      </div>
      <div class="set-sec">网站与诊断</div>
      <div class="setgroup">
        <div class="setrow link" data-sub="notify-sites">
          <span class="set-lbl">网站通知管理</span><div class="sp"></div>
          <div class="set-ctl"><span class="set-val">${allSites.length} 个</span><span class="chev">${svg('chevron-right',15)}</span></div>
        </div>
        <div class="setrow">
          <span class="set-lbl">测试与系统设置</span><div class="sp"></div>
          <div class="set-ctl">
            <select class="set-sel" id="n-quick-act" data-gs-action="1">
              <option value="">选择操作…</option>
              <option value="test">发送测试通知</option>
              <option value="mac">macOS 通知设置</option>
            </select>
          </div>
        </div>
      </div>`;
  }

  if(setTab==='privacy'){
    const hasPin=!!s.privacyPinHash;
    const privCount=(store.bookmarks||[]).filter(b=>b.private).length;
    const rules=Object.assign({camera:'ask',microphone:'ask',geolocation:'ask',notifications:'allow',clipboard:'ask',mediaKeySystem:'allow'},s.sitePermRules||{});
    const permItems=[
      ['camera','摄像头'],
      ['microphone','麦克风'],
      ['geolocation','地理位置'],
      ['notifications','桌面通知'],
      ['clipboard','剪贴板读写'],
      ['mediaKeySystem','受保护媒体 (DRM)'],
    ];
    const selRule=(k,v)=>`<select class="set-sel" data-prule="${k}">
      <option value="allow"${v==='allow'?' selected':''}>默认放行</option>
      <option value="ask"${v==='ask'?' selected':''}>询问批准</option>
      <option value="deny"${v==='deny'?' selected':''}>禁止放行</option>
    </select>`;
    if(setSubPage==='privacy-sites'){
      return `${setSubHeader('隐私与安全','网站数据与 Cookie')}
        <div class="set-sec">快速清理</div>
        <div class="setgroup">
          <div class="setrow">
            <span class="set-lbl">存储占用统计</span><div class="sp"></div>
            <div class="set-ctl">
              <span class="set-val" id="sd-summary">统计中…</span>
              <button class="btn sm" id="sd-refresh">刷新</button>
            </div>
          </div>
          <div class="sd-checks">
            <label><input type="checkbox" id="sd-c-cookie" checked> Cookie</label>
            <label><input type="checkbox" id="sd-c-cache" checked> 网页缓存</label>
            <label><input type="checkbox" id="sd-c-storage"> 本地存储</label>
            <label><input type="checkbox" id="sd-c-hist"> 浏览历史</label>
            <div style="flex:1"></div>
            <button class="btn danger sm" id="sd-clear-sel">清理所选</button>
          </div>
        </div>
        <div class="set-sec">网站列表</div>
        <div class="setgroup" id="sd-site-list">
          <div class="setrow" style="color:var(--muted)">正在加载…</div>
        </div>`;
    }
    if(setSubPage==='privacy-passwords'){
      return `${setSubHeader('隐私与安全','已保存的密码')}
        <div class="set-sec">自动填充与钥匙串</div>
        <div class="setgroup">
          <div class="setrow">
            <span class="set-lbl">允许保存网站密码</span><div class="sp"></div>
            <div class="set-ctl"><div class="gswitch ${s.passwordSave!==false?'on':''}" id="sw-pwd-save" role="switch" aria-checked="${s.passwordSave!==false}"><i></i></div></div>
          </div>
          <div class="setrow">
            <span class="set-lbl">自动填写已保存密码</span><div class="sp"></div>
            <div class="set-ctl"><div class="gswitch ${s.passwordAutofill!==false?'on':''}" id="sw-pwd-auto" role="switch" aria-checked="${s.passwordAutofill!==false}"><i></i></div></div>
          </div>
          <div class="setrow">
            <span class="set-lbl">同步至 macOS 系统钥匙串</span><div class="sp"></div>
            <div class="set-ctl"><div class="gswitch ${s.passwordKeychainSync!==false?'on':''}" id="sw-pwd-kc" role="switch" aria-checked="${s.passwordKeychainSync!==false}"><i></i></div></div>
          </div>
        </div>
        <div class="set-sec">手动添加密码</div>
        <div class="setgroup">
          <div class="set-eng-add">
            <input class="set-in" id="pwd-host" placeholder="域名（如 github.com）" style="width:140px">
            <input class="set-in" id="pwd-user" placeholder="账号" style="width:120px">
            <input class="set-in" id="pwd-pass" type="password" placeholder="密码" style="flex:1;min-width:100px">
            <button class="btn pri sm" id="pwd-add">保存密码</button>
          </div>
          <div class="setrow">
            <span class="set-lbl">从 macOS 钥匙串导入</span><div class="sp"></div>
            <div class="set-ctl"><button class="btn sm" id="pwd-kc-find">读取导入</button></div>
          </div>
        </div>
        <div class="set-sec">密码列表</div>
        <div class="setgroup" id="pwd-list">
          <div class="setrow" style="color:var(--muted)">正在加载…</div>
        </div>`;
    }
    if(setSubPage==='privacy-profiles'){
      return `${setSubHeader('隐私与安全','多账号隔离容器')}
        <div class="set-sec">新建隔离容器</div>
        <div class="setgroup">
          <div class="set-eng-add">
            <input class="set-in" id="prof-name" placeholder="容器名称" style="flex:1;min-width:140px">
            <select class="set-sel" id="prof-color">
              <option value="#007aff">海蓝</option>
              <option value="#34c759">翠绿</option>
              <option value="#ff9500">暖橙</option>
              <option value="#af52de" selected>紫罗兰</option>
              <option value="#ff2d55">洋红</option>
            </select>
            <button class="btn pri sm" id="prof-add">新建容器</button>
          </div>
        </div>
        <div class="set-sec">已有容器</div>
        <div class="setgroup" id="prof-list"></div>`;
    }
    return `<h3>隐私与安全</h3>
      <div class="set-sec">数据与账号管理</div>
      <div class="setgroup">
        <div class="setrow link" data-sub="privacy-sites">
          <span class="set-lbl">网站数据与 Cookie 列表</span><div class="sp"></div>
          <div class="set-ctl"><span class="set-val" id="sd-summary-brief">查看详情</span><span class="chev">${svg('chevron-right',15)}</span></div>
        </div>
        <div class="setrow link" data-sub="privacy-passwords">
          <span class="set-lbl">已保存的密码</span><div class="sp"></div>
          <div class="set-ctl"><span class="set-val" id="pwd-cnt-brief">管理</span><span class="chev">${svg('chevron-right',15)}</span></div>
        </div>
        <div class="setrow link" data-sub="privacy-profiles">
          <span class="set-lbl">多账号隔离容器</span><div class="sp"></div>
          <div class="set-ctl"><span class="set-val">${getProfiles().length} 个</span><span class="chev">${svg('chevron-right',15)}</span></div>
        </div>
        <div class="setrow">
          <span class="set-lbl">隐私空间访问密码</span><div class="sp"></div>
          <div class="set-ctl">
            <span class="set-val">${hasPin?`已加密 (${privCount})`:'未设置'}</span>
            <button class="btn sm" id="set-priv-pin">${hasPin?'修改密码':'设置密码'}</button>
          </div>
        </div>
      </div>
      <div class="set-sec">网页权限策略</div>
      <div class="setgroup">
        ${permItems.map(([k,n])=>`
          <div class="setrow"><span class="set-lbl">${n}</span><div class="sp"></div><div class="set-ctl">${selRule(k,rules[k]||'ask')}</div></div>`).join('')}
      </div>`;
  }

  if(setTab==='permissions'){
    return `<h3>系统权限</h3>
      <div class="set-sec">网络与日历</div>
      <div class="setgroup" id="perm-grp-sys">
        <div class="setrow">
          <span class="perm-ic" style="background:linear-gradient(180deg,#38bdf8,#0284c7)">${svg('globe',15)}</span>
          <span class="set-lbl">本地网络</span><div class="sp"></div>
          <div class="set-ctl"><span class="perm-st sys" id="pst-localNetwork">系统管理</span><button class="btn sm" data-preq="localNetwork">前往设置</button></div>
        </div>
        <div class="setrow">
          <span class="perm-ic" style="background:linear-gradient(180deg,#fb7185,#e11d48)">${svg('clock-3',15)}</span>
          <span class="set-lbl">系统日历</span><div class="sp"></div>
          <div class="set-ctl"><span class="perm-st sys" id="pst-calendar">系统管理</span><button class="btn sm" data-preq="calendar">前往设置</button></div>
        </div>
      </div>
      <div class="set-sec">音视频与录屏</div>
      <div class="setgroup">
        <div class="setrow">
          <span class="perm-ic" style="background:linear-gradient(180deg,#34d399,#059669)">${svg('monitor',15)}</span>
          <span class="set-lbl">摄像头</span><div class="sp"></div>
          <div class="set-ctl"><span class="perm-st sys" id="pst-camera">检测中…</span><button class="btn sm" id="pbtn-camera" data-preq="camera">授权</button></div>
        </div>
        <div class="setrow">
          <span class="perm-ic" style="background:linear-gradient(180deg,#fb923c,#ea580c)">${svg('volume-2',15)}</span>
          <span class="set-lbl">麦克风</span><div class="sp"></div>
          <div class="set-ctl"><span class="perm-st sys" id="pst-microphone">检测中…</span><button class="btn sm" id="pbtn-microphone" data-preq="microphone">授权</button></div>
        </div>
        <div class="setrow">
          <span class="perm-ic" style="background:linear-gradient(180deg,#818cf8,#4f46e5)">${svg('cast',15)}</span>
          <span class="set-lbl">屏幕录制</span><div class="sp"></div>
          <div class="set-ctl"><span class="perm-st sys" id="pst-screen">检测中…</span><button class="btn sm" data-preq="screen">前往设置</button></div>
        </div>
      </div>
      <div class="set-sec">身份认证与文件</div>
      <div class="setgroup">
        <div class="setrow">
          <span class="perm-ic" style="background:linear-gradient(180deg,#c084fc,#9333ea)">${svg('shield',15)}</span>
          <span class="set-lbl">Touch ID 认证</span><div class="sp"></div>
          <div class="set-ctl"><span class="perm-st sys" id="pst-touchId">检测中…</span><button class="btn sm" data-preq="touchId">测试验证</button></div>
        </div>
        <div class="setrow">
          <span class="perm-ic" style="background:linear-gradient(180deg,#ff453a,#e11d48)">${svg('bell',15)}</span>
          <span class="set-lbl">系统通知权限</span><div class="sp"></div>
          <div class="set-ctl"><button class="btn sm" data-preq="notifications">前往设置</button></div>
        </div>
        <div class="setrow">
          <span class="perm-ic" style="background:linear-gradient(180deg,#60a5fa,#2563eb)">${svg('download',15)}</span>
          <span class="set-lbl">文件与文件夹</span><div class="sp"></div>
          <div class="set-ctl"><button class="btn sm" data-preq="files">前往设置</button></div>
        </div>
      </div>`;
  }

  const autoUpdOn=s.autoCheckUpdates!==false;
  const repoVal=s.updateRepo||'';
  return `<h3>关于</h3>
    <div class="setgroup">
      <div class="setrow">
        ${tileHTML('Panvo',null,'app-window')}
        <span class="set-lbl" style="font-size:15px;font-weight:700">Panvo<small id="app-ver-sub">正式版 · MIT Open Source</small></span>
        <div class="sp"></div>
        <div class="set-ctl"><span class="set-val" style="font-weight:600;font-variant-numeric:tabular-nums" id="app-ver">V1.0</span></div>
      </div>
      <div class="setrow"><span class="set-lbl">Chromium 内核</span><div class="sp"></div><div class="set-ctl"><span class="set-val" id="chrome-ver">—</span></div></div>
      <div class="setrow"><span class="set-lbl">Electron 框架</span><div class="sp"></div><div class="set-ctl"><span class="set-val" id="electron-ver">—</span></div></div>
      <div class="setrow"><span class="set-lbl">运行环境</span><div class="sp"></div><div class="set-ctl"><span class="set-val" id="runtime-ver">—</span></div></div>
    </div>
    <div class="set-sec">软件更新</div>
    <div class="setgroup">
      <div class="setrow">
        <span class="set-lbl">版本更新状态<small id="upd-status-txt">基于 GitHub Releases 检查最新版本</small></span>
        <div class="sp"></div>
        <div class="set-ctl" style="gap:8px">
          <button class="btn sm pri" id="set-download-upd" style="display:none">前往下载</button>
          <button class="btn sm" id="set-check-upd">检查更新</button>
        </div>
      </div>
      <div class="setrow" id="upd-notes-row" style="display:none;align-items:flex-start">
        <div id="upd-notes-box" style="font-size:12px;line-height:1.55;color:var(--muted);white-space:pre-wrap;word-break:break-word;width:100%"></div>
      </div>
      <div class="setrow">
        <span class="set-lbl">自动检查并提示更新<small>启动后自动检测 GitHub 新版本并弹出提示</small></span>
        <div class="sp"></div>
        <div class="set-ctl"><div class="gswitch ${autoUpdOn?'on':''}" id="set-auto-update" role="switch" aria-checked="${autoUpdOn}"><i></i></div></div>
      </div>
      <div class="setrow">
        <span class="set-lbl">GitHub 更新源<small>填写 owner/repo 或 GitHub 仓库地址</small></span>
        <div class="sp"></div>
        <div class="set-ctl" style="gap:6px">
          <input class="set-in" id="set-update-repo" style="width:210px" placeholder="owner/repo" value="${esc(repoVal)}">
          <button class="btn sm" id="set-save-repo">保存</button>
        </div>
      </div>
    </div>
    <div class="set-sec">日志与诊断</div>
    <div class="setgroup">
      <div class="setrow">
        <span class="set-lbl">运行日志状态<small id="set-log-stats">正在读取日志统计…（导出时自动脱敏）</small></span>
        <div class="sp"></div>
        <div class="set-ctl" style="gap:8px">
          <button class="btn sm pri" id="set-export-logs">导出日志数据…</button>
        </div>
      </div>
      <div class="setrow link" id="set-open-logsdir"><span class="set-lbl">打开日志目录</span><div class="sp"></div><div class="set-ctl"><span class="chev">${svg('chevron-right',15)}</span></div></div>
      <div class="setrow link" id="set-open-datadir"><span class="set-lbl">本机数据目录</span><div class="sp"></div><div class="set-ctl"><span class="chev">${svg('chevron-right',15)}</span></div></div>
    </div>
    <div class="set-sec">开源与反馈</div>
    <div class="setgroup">
      <div class="setrow"><span class="set-lbl">开源协议</span><div class="sp"></div><div class="set-ctl"><span class="set-val">MIT License</span></div></div>
      <div class="setrow link" id="set-open-repo"><span class="set-lbl">GitHub 仓库<small id="set-repo-hint">配置更新源后可一键访问</small></span><div class="sp"></div><div class="set-ctl"><span class="chev">${svg('chevron-right',15)}</span></div></div>
      <div class="setrow link" id="set-open-issues"><span class="set-lbl">问题反馈 (Issues)<small>提交 Bug 时建议附上导出的脱敏日志</small></span><div class="sp"></div><div class="set-ctl"><span class="chev">${svg('chevron-right',15)}</span></div></div>
    </div>`;
}
function positionSegLens(seg,instant){
  let lens=seg.querySelector('.seg-lens');
  if(!lens){lens=document.createElement('i');lens.className='seg-lens';seg.prepend(lens)}
  const on=seg.querySelector('span.on');if(!on)return;
  if(instant)lens.style.transition='none';
  lens.style.width=on.offsetWidth+'px';
  lens.style.transform=`translateX(${on.offsetLeft}px)`;
  if(instant){void lens.offsetWidth;lens.style.transition=''}
}

let _activeGSelect=null;
function closeAllGlassSelects(){
  if(!_activeGSelect)return;
  const {wrap,pop,onDoc,onKey,onScr}=_activeGSelect;
  wrap?.classList.remove('open');
  pop?.remove();
  document.removeEventListener('pointerdown',onDoc,true);
  document.removeEventListener('keydown',onKey,true);
  window.removeEventListener('resize',onScr);
  _activeGSelect=null;
}
function upgradeGlassSelects(root){
  if(!root)return;
  root.querySelectorAll('select.set-sel').forEach(sel=>{
    if(sel.dataset.gsUpgraded==='1')return;
    sel.dataset.gsUpgraded='1';
    const isAction=sel.dataset.gsAction==='1';
    const wrap=document.createElement('div');
    wrap.className='gselect';
    if(sel.style.flex)wrap.style.flex=sel.style.flex;
    sel.parentNode.insertBefore(wrap,sel);
    wrap.appendChild(sel);
    const btn=document.createElement('button');
    btn.type='button';
    btn.className='gselect-btn';
    const lbl=document.createElement('span');
    lbl.className='gselect-lbl';
    const chev=document.createElement('span');
    chev.className='gselect-chev';
    chev.innerHTML='<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="m6 9 6 6 6-6"/></svg>';
    btn.append(lbl,chev);
    wrap.appendChild(btn);
    const syncLabel=()=>{
      const opt=sel.options[sel.selectedIndex]||sel.options[0];
      lbl.textContent=opt?opt.textContent:'';
    };
    syncLabel();
    sel._gsSync=syncLabel;
    btn.onclick=(e)=>{
      e.stopPropagation();
      if(_activeGSelect&&_activeGSelect.wrap===wrap){closeAllGlassSelects();return;}
      closeAllGlassSelects();
      const opts=[...sel.options];
      if(!opts.length)return;
      const pop=document.createElement('div');
      pop.className='gselect-pop';
      opts.forEach((o,idx)=>{
        if(isAction&&o.value==='')return;
        const item=document.createElement('div');
        const active=!isAction&&idx===sel.selectedIndex;
        item.className='gselect-opt'+(active?' on':'');
        item.innerHTML=`<span>${esc(o.textContent)}</span>${active?'<span class="gs-chk"><svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><path d="M20 6 9 17l-5-5"/></svg></span>':''}`;
        item.onclick=(ev)=>{
          ev.stopPropagation();
          sel.value=o.value;
          if(!isAction)syncLabel();
          closeAllGlassSelects();
          sel.dispatchEvent(new Event('change',{bubbles:true}));
          if(isAction){sel.selectedIndex=0;syncLabel();}
        };
        pop.appendChild(item);
      });
      document.body.appendChild(pop);translateDOM(pop);
      const rect=btn.getBoundingClientRect();
      const popW=Math.max(rect.width,136);
      pop.style.width=popW+'px';
      const popH=pop.offsetHeight||200;
      const spaceBelow=window.innerHeight-rect.bottom-12;
      const openUp=spaceBelow<popH&&rect.top>popH+12;
      pop.classList.toggle('up',openUp);
      const top=openUp?(rect.top-popH-6):(rect.bottom+6);
      const left=Math.min(Math.max(8,rect.left),window.innerWidth-popW-8);
      pop.style.top=Math.max(8,top)+'px';
      pop.style.left=left+'px';
      wrap.classList.add('open');
      const onDoc=(ev)=>{if(!pop.contains(ev.target)&&!wrap.contains(ev.target))closeAllGlassSelects()};
      const onKey=(ev)=>{if(ev.key==='Escape')closeAllGlassSelects()};
      const onScr=()=>closeAllGlassSelects();
      document.addEventListener('pointerdown',onDoc,true);
      document.addEventListener('keydown',onKey,true);
      window.addEventListener('resize',onScr);
      _activeGSelect={wrap,pop,onDoc,onKey,onScr};
    };
  });
}

function wireSettingsPane(body){
  const main=body.querySelector('#setmain');if(!main)return;
  closeAllGlassSelects();
  main.querySelectorAll('.seg').forEach(seg=>positionSegLens(seg,true));
  upgradeGlassSelects(main);

  main.querySelectorAll('[data-sub]').forEach(el=>el.onclick=()=>{
    setSubReturnScroll=main.scrollTop;
    setSubPage=el.dataset.sub;
    refreshSettingsMain(body,true,0);
  });
  main.querySelector('#set-sub-back')?.addEventListener('click',()=>{
    setSubPage='';
    refreshSettingsMain(body,true,setSubReturnScroll);
  });

  main.querySelectorAll('[data-jump]').forEach(el=>el.onclick=()=>{
    setSearchQuery='';
    const qIn=body.querySelector('#set-q');if(qIn)qIn.value='';
    setSubPage=el.dataset.jumpSub||'';
    switchSettingsTab(body,el.dataset.jump,true);
  });

  const engSel=main.querySelector('#set-eng-sel');
  if(engSel)engSel.onchange=()=>{
    store.settings.search=engSel.value;
    save();renderDesktop();
    toast('默认搜索引擎已切换为 '+getActiveEngine().name);
  };
  main.querySelectorAll('[data-eng-act]').forEach(sel=>sel.onchange=()=>{
    const id=sel.dataset.engAct,act=sel.value;
    if(act==='default'){
      store.settings.search=id;
      save();renderDesktop();refreshSettingsMain(body);
      toast('默认搜索引擎已切换为 '+getActiveEngine().name);
    }else if(act==='delete'){
      store.settings.customEngines=(store.settings.customEngines||[]).filter(x=>x.id!==id);
      if(store.settings.search===id)store.settings.search='bing';
      save();renderDesktop();refreshSettingsMain(body);
      toast('已删除自定义搜索引擎');
    }
  });
  const addCustomEng=()=>{
    const nIn=main.querySelector('#set-eng-name'),uIn=main.querySelector('#set-eng-url');
    const name=(nIn?.value||'').trim(),raw=(uIn?.value||'').trim();
    if(!name||!raw){toast('请填写名称和搜索网址');return}
    let url=/^https?:\/\//i.test(raw)?raw:'https://'+raw;
    if(!url.includes('{q}'))url+=(url.includes('?')?'&q={q}':'?q={q}');
    store.settings.customEngines=Array.isArray(store.settings.customEngines)?store.settings.customEngines:[];
    const id='c'+Date.now();
    store.settings.customEngines.push({id,name,url});
    store.settings.search=id;
    save();renderDesktop();refreshSettingsMain(body);
    toast('已添加并设为默认搜索引擎：'+name);
  };
  main.querySelector('#set-eng-addbtn')?.addEventListener('click',addCustomEng);
  main.querySelector('#set-eng-url')?.addEventListener('keydown',e=>{if(e.key==='Enter')addCustomEng()});
  main.querySelector('#set-open-hist')?.addEventListener('click',()=>openSystem('history'));

  if(window._cayoKbdRecCleanup){window._cayoKbdRecCleanup();window._cayoKbdRecCleanup=null;}
  main.querySelectorAll('.set-kbd[data-sc-id]').forEach(el=>el.onclick=()=>{
    if(window._cayoKbdRecCleanup){window._cayoKbdRecCleanup();window._cayoKbdRecCleanup=null;}
    const id=el.dataset.scId;
    const kbd=el.querySelector('kbd');
    const origTxt=kbd.textContent;
    el.classList.add('recording');
    kbd.textContent='按下组合键…';
    const onKey=e=>{
      if(!el.isConnected){stop();return}
      e.preventDefault();e.stopPropagation();
      if(e.key==='Escape'){stop();return}
      const accel=eventToAccel(e);
      if(!accel)return;
      const cur=Object.assign({},store.settings.shortcuts||{});
      const occ=checkShortcutOccupancy(id,accel,cur);
      if(occ){toast(`无法绑定 ${formatAccelDisplay(accel)}：${occ.reason}`);return}
      cur[id]=accel;
      store.settings.shortcuts=cur;
      save();
      el.classList.remove('conflict');
      stop(formatAccelDisplay(accel));
      toast(`已更新快捷键：${formatAccelDisplay(accel)}`);
    };
    const onClickOut=e=>{if(!el.isConnected||!el.contains(e.target))stop()};
    const stop=(newTxt)=>{
      removeEventListener('keydown',onKey,true);
      removeEventListener('pointerdown',onClickOut,true);
      el.classList.remove('recording');
      kbd.textContent=newTxt||origTxt;
      if(window._cayoKbdRecCleanup===stop)window._cayoKbdRecCleanup=null;
    };
    window._cayoKbdRecCleanup=stop;
    addEventListener('keydown',onKey,true);
    setTimeout(()=>addEventListener('pointerdown',onClickOut,true),0);
  });
  const kbdAct=main.querySelector('#set-kbd-act');
  if(kbdAct)kbdAct.onchange=()=>{
    if(kbdAct.value==='check'){
      const cur=store.settings.shortcuts||{};
      let issues=[];
      main.querySelectorAll('.set-kbd[data-sc-id]').forEach(el=>{
        const id=el.dataset.scId;
        const def=SHORTCUT_DEFS.find(x=>x[0]===id);
        const val=cur[id]||def?.[2]||'';
        const occ=checkShortcutOccupancy(id,val,cur);
        el.classList.toggle('conflict',!!occ);
        if(occ)issues.push(`${def?.[1]}：${occ.reason}`);
      });
      const st=main.querySelector('#set-kbd-status');
      if(issues.length){
        if(st)st.textContent=`检测到 ${issues.length} 项冲突`;
        toast(`发现 ${issues.length} 项冲突：${issues[0]}`);
      }else{
        if(st)st.textContent=`全部 ${SHORTCUT_DEFS.length} 项无冲突`;
        toast(`全部 ${SHORTCUT_DEFS.length} 项快捷键无冲突`);
      }
    }else if(kbdAct.value==='reset'){
      store.settings.shortcuts={};
      save();refreshSettingsMain(body);
      toast('已恢复全部默认快捷键');
    }
  };

  const stSel=main.querySelector('#set-startup');
  if(stSel)stSel.onchange=()=>{store.settings.startupBehavior=stSel.value;save();refreshSettingsMain(body)};
  const stWs=main.querySelector('#set-startup-ws');
  if(stWs)stWs.onchange=()=>{store.settings.startupWorkspaceId=stWs.value;save()};
  const nwSel=main.querySelector('#set-newwin');
  if(nwSel)nwSel.onchange=()=>{store.settings.newWindowBehavior=nwSel.value;save();refreshSettingsMain(body)};
  const nwUrl=main.querySelector('#set-newwin-url');
  if(nwUrl){
    const commitNwUrl=()=>{store.settings.newWindowUrl=nwUrl.value.trim();save();};
    nwUrl.onchange=commitNwUrl;
    nwUrl.onblur=commitNwUrl;
    nwUrl.onkeydown=e=>{if(e.key==='Enter'){commitNwUrl();nwUrl.blur();}};
  }
  const defMode=main.querySelector('#set-def-mode');
  if(defMode)defMode.onchange=()=>{store.settings.defaultBrowseMode=defMode.value;save();toast('默认浏览模式已更新')};
  const autoW=main.querySelector('#set-auto-w');
  if(autoW)autoW.oninput=()=>{
    store.settings.autoMobileWidth=+autoW.value;
    const vEl=main.querySelector('#set-auto-w-v');if(vEl)vEl.textContent=autoW.value+'px';
    save();
  };
  const defBrTxt=main.querySelector('#set-defbr-txt'),defBrBtn=main.querySelector('#set-defbr-btn');
  if(defBrTxt){
    const syncDefBr=async()=>{
      if(!defBrTxt.isConnected)return;
      const r=await api.getDefaultBrowser().catch(()=>null);
      if(!defBrTxt.isConnected||!r)return;
      if(r.isDefault){
        defBrTxt.textContent='已是默认';
        if(defBrBtn){defBrBtn.textContent='已设为默认';defBrBtn.disabled=true;}
      }else{
        defBrTxt.textContent='未设为默认';
        if(defBrBtn){defBrBtn.textContent='设为默认';defBrBtn.disabled=false;}
      }
    };
    syncDefBr();
    const onDefBrFocus=()=>{
      if(!defBrTxt.isConnected){
        window.removeEventListener('focus',onDefBrFocus);
        document.removeEventListener('visibilitychange',onDefBrFocus);
        return;
      }
      if(document.visibilityState!=='hidden')syncDefBr();
    };
    if(window._panvoDefBrFocusCleanup){window._panvoDefBrFocusCleanup();window._panvoDefBrFocusCleanup=null;}
    window.addEventListener('focus',onDefBrFocus);
    document.addEventListener('visibilitychange',onDefBrFocus);
    window._panvoDefBrFocusCleanup=()=>{window.removeEventListener('focus',onDefBrFocus);document.removeEventListener('visibilitychange',onDefBrFocus);};
    if(defBrBtn)defBrBtn.onclick=async()=>{
      const r=await api.setDefaultBrowser().catch(()=>null);
      if(r?.ok){
        defBrTxt.textContent='请在系统弹窗确认';
        toast('已请求设为默认浏览器');
        setTimeout(syncDefBr,800);
        setTimeout(syncDefBr,2200);
        setTimeout(syncDefBr,4500);
      }else toast('请在 macOS「系统设置 → 桌面与程序坞 → 默认网页浏览器」中切换');
    };
  }
  const dlAct=main.querySelector('#set-dl-act');
  if(dlAct)dlAct.onchange=async()=>{
    if(dlAct.value==='pick'){
      const r=await api.pickDownloadDir().catch(()=>null);
      if(r?.ok&&r.dir){store.settings.downloadDir=r.dir;refreshSettingsMain(body);toast('下载目录已更改为 '+r.dir)}
    }else if(dlAct.value==='open'){
      api.openDownloadDir();
    }
  };
  const swDlAsk=main.querySelector('#sw-dl-ask');
  if(swDlAsk)swDlAsk.onclick=()=>{
    store.settings.downloadAsk=!store.settings.downloadAsk;
    swDlAsk.classList.toggle('on',store.settings.downloadAsk);
    swDlAsk.setAttribute('aria-checked',String(store.settings.downloadAsk));
    save();
  };
  const langSel=main.querySelector('#set-lang');
  if(langSel)langSel.onchange=async()=>{
    store.settings.language=langSel.value;
    applyUILanguage(body);
    await save();
    toast(langSel.value==='en-US'?'Language updated (reload web pages for Accept-Language)':(langSel.value==='zh-TW'?'語言偏好已更新（網頁重整後生效）':'语言偏好已更新（刷新网页即可应用）'));
  };
  const ffSel=main.querySelector('#set-font-family');
  if(ffSel)ffSel.onchange=()=>{store.settings.fontFamily=ffSel.value;save();toast('网页默认字体已更新')};
  const fsRange=main.querySelector('#set-font-size');
  if(fsRange){
    let fsTimer=null;
    fsRange.oninput=()=>{
      store.settings.fontSize=+fsRange.value;
      const vEl=main.querySelector('#set-font-size-v');if(vEl)vEl.textContent=fsRange.value+'px';
      clearTimeout(fsTimer);
      fsTimer=setTimeout(()=>save(),60);
    };
  }

  const gtt=main.querySelector('#glass-theme-toggle');
  if(gtt)gtt.onclick=(ev)=>{
    const nextDark=!document.body.classList.contains('dark');
    store.settings.theme=nextDark?'dark':'light';
    gtt.classList.toggle('is-dark',nextDark);
    gtt.setAttribute('aria-checked',String(nextDark));
    main.querySelectorAll('#theme-cards .theme-card').forEach(c=>c.classList.toggle('on',c.dataset.v===store.settings.theme));
    applyThemeWithSweep(nextDark,ev||gtt,true,()=>save());
  };
  main.querySelectorAll('#theme-cards .theme-card').forEach(el=>el.onclick=(ev)=>{
    const mode=el.dataset.v;
    store.settings.theme=mode;
    el.parentElement.querySelectorAll('.theme-card').forEach(c=>c.classList.toggle('on',c===el));
    const nextDark=mode==='dark'?true:mode==='light'?false:window.matchMedia('(prefers-color-scheme: dark)').matches;
    if(gtt){gtt.classList.toggle('is-dark',nextDark);gtt.setAttribute('aria-checked',String(nextDark));}
    applyThemeWithSweep(nextDark,ev||el,false,()=>save());
  });
  const wallAct=main.querySelector('#wall-act');
  if(wallAct)wallAct.onchange=async()=>{
    if(wallAct.value==='next'){
      store.settings.customWallpaper='';await save();await nextBingWallpaper();refreshSettingsMain(body);
    }else if(wallAct.value==='today'){
      store.settings.customWallpaper='';store.settings.bingIdx=0;await save();await loadBingWallpaper(0,true);refreshSettingsMain(body);toast('已切换为今日必应壁纸');
    }else if(wallAct.value==='local'){
      await pickLocalWallpaper();refreshSettingsMain(body);
    }
  };
  main.querySelectorAll('[data-cayo-wall]').forEach(el=>el.onclick=()=>{
    applyBuiltinWallpaper(el.dataset.cayoWall);
    refreshSettingsMain(body);
  });

  const range=main.querySelector('#dock-size');
  if(range)range.oninput=()=>{store.settings.dockSize=+range.value;
    main.querySelector('#dock-size-v').textContent=range.value+'px';applySettings();save()};
  main.querySelector('#set-open-widgets')?.addEventListener('click',()=>openWidgetManager());
  main.querySelector('#set-desk-reset')?.addEventListener('click',()=>confirmDlg('恢复默认布局','将桌面小组件与图标网格恢复至初始排列（已收藏的书签不会删除）？',()=>resetDesktopLayout()));
  main.querySelector('#set-desk-clear')?.addEventListener('click',()=>confirmDlg('确认清空桌面','此操作将清空桌面上的所有图标、隐藏全部桌面小组件并解散桌面文件夹（已收藏的书签仍保留在启动台中，不会删除）。确定要继续吗？',()=>clearDesktop()));

  const swSp=main.querySelector('#sw-smartproxy');
  if(swSp)swSp.onclick=async()=>{
    store.settings.smartProxy=!(store.settings.smartProxy!==false);
    swSp.classList.toggle('on',store.settings.smartProxy);
    swSp.setAttribute('aria-checked',String(store.settings.smartProxy));
    await save();
    toast(store.settings.smartProxy?'已开启智能 VPN 代理分流':'已关闭智能分流');
  };
  const pxTxt=main.querySelector('#proxy-status-txt'),pxBtn=main.querySelector('#btn-proxy-ref'),pxIn=main.querySelector('#in-customproxy');
  const syncPxUI=async(force)=>{
    if(!pxTxt)return;
    const st=await (force?api.refreshProxy():api.getProxyStatus()).catch(()=>null);
    if(st)pxTxt.textContent=st.customProxy?st.effectiveProxy:st.summary;
  };
  if(pxTxt)syncPxUI(false);
  if(pxBtn)pxBtn.onclick=async()=>{pxTxt.textContent='检测中…';await syncPxUI(true);toast('已刷新系统代理规则')};
  if(pxIn)pxIn.onchange=async()=>{
    store.settings.customProxy=pxIn.value.trim();
    await save();await syncPxUI(true);
    toast(store.settings.customProxy?'已应用自定义代理':'已恢复自动检测系统代理');
  };

  const swSleep=main.querySelector('#sw-sleep');
  if(swSleep)swSleep.onclick=()=>{store.settings.tabSleepEnabled=!(store.settings.tabSleepEnabled!==false);swSleep.classList.toggle('on',store.settings.tabSleepEnabled);swSleep.setAttribute('aria-checked',String(store.settings.tabSleepEnabled));save()};
  const sleepMin=main.querySelector('#set-sleep-min');
  if(sleepMin)sleepMin.onchange=()=>{store.settings.tabSleepMinutes=+sleepMin.value;save();toast(`休眠时长已设为 ${sleepMin.value} 分钟`)};
  const parseWl=()=>[...new Set(String(store.settings.tabSleepWhitelist||'').split(/[,，\s]+/).map(x=>x.trim().toLowerCase()).filter(Boolean))];
  const saveWl=list=>{store.settings.tabSleepWhitelist=list.join(', ');save();refreshSettingsMain(body);};
  const sleepAddIn=main.querySelector('#in-sleep-add');
  const doAddWl=()=>{
    const raw=(sleepAddIn?.value||'').trim();if(!raw){toast('请输入域名或网址');return;}
    const cur=parseWl();let added=0;
    raw.split(/[,，\s]+/).map(x=>x.trim()).filter(Boolean).forEach(item=>{
      let h=item.toLowerCase();
      if(/^https?:\/\//i.test(h)){try{h=new URL(h).hostname.toLowerCase();}catch{}}
      else h=h.replace(/^\/+|\/.*$/g,'').replace(/:\d+$/,'');
      if(h&&!cur.includes(h)){cur.push(h);added++;}
    });
    if(!added){toast('该域名已在白名单中或格式无效');return;}
    saveWl(cur);toast(`已添加 ${added} 个域名`);
  };
  main.querySelector('#btn-sleep-add')?.addEventListener('click',doAddWl);
  sleepAddIn?.addEventListener('keydown',e=>{if(e.key==='Enter'){e.preventDefault();doAddWl();}});
  main.querySelector('#btn-sleep-mail-preset')?.addEventListener('click',()=>{
    const cur=parseWl();
    const presets=['qiye.163.com','163.com','126.com','yeah.net','exmail.qq.com','mail.google.com','outlook.live.com','outlook.office.com','mail.139.com'];
    let added=0;presets.forEach(d=>{if(!cur.includes(d)){cur.push(d);added++;}});
    if(!added){toast('常用邮箱均已在白名单中');return;}
    saveWl(cur);toast(`已补全 ${added} 个常用邮箱域名`);
  });
  main.querySelectorAll('[data-rm-wl]').forEach(btn=>btn.onclick=()=>{
    const target=btn.dataset.rmWl;
    saveWl(parseWl().filter(x=>x!==target));
    toast(`已移除 ${target}`);
  });
  const swPre=main.querySelector('#sw-preconnect');
  if(swPre)swPre.onclick=()=>{store.settings.perfPreconnect=!(store.settings.perfPreconnect!==false);swPre.classList.toggle('on',store.settings.perfPreconnect);swPre.setAttribute('aria-checked',String(store.settings.perfPreconnect));save()};
  main.querySelectorAll('[data-reset-sp]').forEach(btn=>btn.onclick=async()=>{
    const sk=btn.dataset.resetSp;
    store.sitePrefs=await api.deleteSitePref(sk);
    refreshSettingsMain(body);toast(`已重置 ${sk}`);
  });
  main.querySelector('#btn-reset-all-sp')?.addEventListener('click',()=>confirmDlg('重置全部站点配置','恢复所有网站为默认设置？',async()=>{
    store.sitePrefs=await api.clearAllSitePrefs();
    refreshSettingsMain(body);toast('已重置全部站点独立配置');
  }));
  main.querySelector('#btn-clear-cache')?.addEventListener('click',async()=>{
    const r=await api.clearHttpCache().catch(()=>null);
    toast(r?.ok?'已清除网页磁盘缓存':'清除缓存失败');
  });

  if(setTab==='extensions'&&!setSearchQuery.trim()){
    main.querySelectorAll('[data-gext]').forEach(sw=>sw.onclick=async()=>{
      const k=sw.dataset.gext;
      store.settings.globalExtDefaults=Object.assign({adBlock:true,allowCopy:false,darkAdapt:false,videoBoost:false},store.settings.globalExtDefaults||{});
      const on=!store.settings.globalExtDefaults[k];
      store.settings.globalExtDefaults[k]=on;
      for(const p of Object.values(store.sitePrefs||{})){if(p?.extensions)delete p.extensions[k]}
      sw.classList.toggle('on',on);
      sw.setAttribute('aria-checked',String(on));
      await save();
      toast(`已${on?'开启':'关闭'}「${sw.dataset.gextName||k}」`);
    });
    const extInst=main.querySelector('#set-ext-inst');
    const loadExtList=async()=>{
      const list=await api.listExtensions().catch(()=>[]);
      const box=main.querySelector('#set-ext-list');
      if(box&&box.isConnected){
        box.innerHTML=list.length?list.map(x=>{
          const uiUrl=x.optionsUrl||x.popupUrl||'';
          return `<div class="setrow">
            <span class="perm-ic" style="background:linear-gradient(180deg,#6366f1,#4f46e5)">${svg('puzzle',15)}</span>
            <span class="set-lbl">${esc(x.name)}</span>
            <div class="sp"></div>
            <div class="set-ctl">
              <span class="perm-st ok">v${esc(x.version||'1.0')}</span>
              ${uiUrl?`<select class="set-sel" data-ext-act="${esc(x.id)}" data-ext-url="${esc(uiUrl)}" data-ext-name="${esc(x.name)}" data-ext-path="${esc(x.path||'')}" data-gs-action="1">
                <option value="">操作…</option>
                <option value="open">打开插件界面</option>
                <option value="remove">移除扩展</option>
              </select>`:`<button class="btn danger sm" data-rm-ext="${esc(x.id)}" data-rm-path="${esc(x.path||'')}">移除</button>`}
            </div>
          </div>`;
        }).join(''):'<div class="setrow" style="color:var(--muted)">尚未加载本地 Chrome 扩展</div>';
        upgradeGlassSelects(box);
        box.querySelectorAll('[data-ext-act]').forEach(sel=>sel.onchange=async()=>{
          if(sel.value==='open'){
            openWeb(sel.dataset.extUrl,sel.dataset.extName||'插件管理',true,sel,null,true,{newWindow:true});
          }else if(sel.value==='remove'){
            const rmId=sel.dataset.extAct;
            const r=await api.removeExtension(rmId,sel.dataset.extPath).catch(()=>null);
            if(r?.ok){
              store.pinnedExtensions=r.pinnedExtensions||(store.pinnedExtensions||[]).filter(x=>x!==rmId);
              Object.values(store.sitePrefs||{}).forEach(p=>{if(Array.isArray(p?.pinnedExtensions))p.pinnedExtensions=p.pinnedExtensions.filter(x=>x!==rmId)});
              toast('已移除扩展');loadExtList();refreshAllPinnedExtBars();
            }else toast('移除失败：'+(r?.error||''));
          }
        });
        box.querySelectorAll('[data-rm-ext]').forEach(btn=>btn.onclick=async()=>{
          const rmId=btn.dataset.rmExt;
          const r=await api.removeExtension(rmId,btn.dataset.rmPath).catch(()=>null);
          if(r?.ok){
            store.pinnedExtensions=r.pinnedExtensions||(store.pinnedExtensions||[]).filter(x=>x!==rmId);
            Object.values(store.sitePrefs||{}).forEach(p=>{if(Array.isArray(p?.pinnedExtensions))p.pinnedExtensions=p.pinnedExtensions.filter(x=>x!==rmId)});
            toast('已移除扩展');loadExtList();refreshAllPinnedExtBars();
          }else toast('移除失败：'+(r?.error||''));
        });
      }
      renderExtPinConfig(list);
    };
    const renderExtPinConfig=(list)=>{
      const gBox=main.querySelector('#set-ext-global-pins');
      const sBox=main.querySelector('#set-ext-site-pins');
      const pick=main.querySelector('#set-ext-site-pick');
      const pinnable=(list||[]).filter(x=>x.popupUrl||x.optionsUrl);
      if(gBox){
        const globalIds=new Set(store.pinnedExtensions||[]);
        gBox.innerHTML=pinnable.length?pinnable.map(x=>{
          const on=globalIds.has(x.id);
          const sic=/^(?:data:image\/|chrome-extension:\/\/|https?:\/\/)/i.test(String(x.icon||''))?esc(x.icon):'';
          return `<div class="setrow">
            ${sic?`<img src="${sic}" style="width:20px;height:20px;border-radius:5px;flex:none">`:`<span class="perm-ic" style="background:#6366f1">${svg('puzzle',13)}</span>`}
            <span class="set-lbl">${esc(x.name)}</span><div class="sp"></div>
            <div class="set-ctl"><div class="gswitch ${on?'on':''}" data-gpin="${esc(x.id)}" role="switch" aria-checked="${on}"><i></i></div></div>
          </div>`;
        }).join(''):'<div class="setrow" style="color:var(--muted)">暂无可固定的扩展</div>';
        gBox.querySelectorAll('[data-gpin]').forEach(sw=>sw.onclick=async()=>{
          const r=await api.togglePinExtension(sw.dataset.gpin,'').catch(()=>null);
          if(r?.ok){
            store.pinnedExtensions=r.pinnedExtensions||[];
            const on=store.pinnedExtensions.includes(sw.dataset.gpin);
            sw.classList.toggle('on',on);sw.setAttribute('aria-checked',String(on));
            refreshAllPinnedExtBars();
          }
        });
      }
      const customSites=Object.entries(store.sitePrefs||{}).filter(([,p])=>Array.isArray(p?.pinnedExtensions));
      if(pick){
        const existing=new Set(customSites.map(([k])=>k));
        const cands=new Set();
        windows.forEach(w=>{if(w.kind==='web'){const sk=w.siteKey||hostKeyOf(w.url);if(sk&&!existing.has(sk))cands.add(sk)}});
        (store.bookmarks||[]).forEach(b=>{const sk=b.siteKey||hostKeyOf(b.url);if(sk&&!existing.has(sk))cands.add(sk)});
        Object.keys(store.sitePrefs||{}).forEach(sk=>{if(sk&&!existing.has(sk))cands.add(sk)});
        const arr=[...cands].slice(0,40);
        pick.innerHTML=arr.length?arr.map(sk=>`<option value="${esc(sk)}">${esc(sk)}</option>`).join(''):'<option value="">暂无可选站点</option>';
        pick._gsSync?.();
      }
      if(sBox){
        sBox.innerHTML=customSites.length?customSites.map(([sk,p])=>{
          const curSet=new Set(p.pinnedExtensions||[]);
          return `<div class="set-sec" style="margin-top:12px">${esc(sk)}</div>
            <div class="setgroup">
              ${pinnable.map(x=>{
                const on=curSet.has(x.id);
                return `<div class="setrow">
                  <span class="set-lbl">${esc(x.name)}</span><div class="sp"></div>
                  <div class="set-ctl"><div class="gswitch ${on?'on':''}" data-spin-site="${esc(sk)}" data-spin-id="${esc(x.id)}" role="switch" aria-checked="${on}"><i></i></div></div>
                </div>`;
              }).join('')}
              <div class="setrow">
                <span class="set-lbl">站点规则</span><div class="sp"></div>
                <div class="set-ctl"><button class="btn sm" data-spin-reset="${esc(sk)}">恢复默认</button></div>
              </div>
            </div>`;
        }).join(''):'';
        sBox.querySelectorAll('[data-spin-id]').forEach(sw=>sw.onclick=async()=>{
          const sk=sw.dataset.spinSite,id=sw.dataset.spinId;
          const r=await api.togglePinExtension(id,sk).catch(()=>null);
          if(r?.ok){
            store.sitePrefs=store.sitePrefs||{};store.sitePrefs[sk]={...(store.sitePrefs[sk]||{}),pinnedExtensions:r.pinnedExtensions};
            const on=(r.pinnedExtensions||[]).includes(id);
            sw.classList.toggle('on',on);sw.setAttribute('aria-checked',String(on));
            refreshAllPinnedExtBars();
          }
        });
        sBox.querySelectorAll('[data-spin-reset]').forEach(btn=>btn.onclick=async()=>{
          const sk=btn.dataset.spinReset;
          const r=await api.setSitePinnedExtensions(sk,null).catch(()=>null);
          if(r?.ok){
            if(store.sitePrefs?.[sk])delete store.sitePrefs[sk].pinnedExtensions;
            renderExtPinConfig(list);refreshAllPinnedExtBars();
            toast(`已恢复「${sk}」为全局默认`);
          }
        });
      }
    };
    const gPinSw=main.querySelector('#set-ext-pin-global');
    if(gPinSw)gPinSw.onclick=async()=>{
      const on=store.settings.extPinGlobalDefault===false;
      store.settings.extPinGlobalDefault=on;
      gPinSw.classList.toggle('on',on);gPinSw.setAttribute('aria-checked',String(on));
      await save();refreshAllPinnedExtBars();
    };
    main.querySelector('#set-ext-site-add')?.addEventListener('click',async()=>{
      const sk=main.querySelector('#set-ext-site-pick')?.value;if(!sk)return;
      const initIds=store.settings.extPinGlobalDefault!==false?[...(store.pinnedExtensions||[])]:[];
      const r=await api.setSitePinnedExtensions(sk,initIds).catch(()=>null);
      if(r?.ok){
        store.sitePrefs=store.sitePrefs||{};store.sitePrefs[sk]={...(store.sitePrefs[sk]||{}),pinnedExtensions:r.pinnedExtensions};
        const list=await api.listExtensions(sk).catch(()=>[]);
        renderExtPinConfig(list);refreshAllPinnedExtBars();
      }
    });
    if(extInst)extInst.onchange=async()=>{
      if(extInst.value==='zip'){
        const r=await api.installZipExt().catch(()=>null);
        if(r?.ok){toast('已安装扩展：'+r.name);loadExtList()}
        else if(r?.error)toast('安装失败：'+r.error);
      }else if(extInst.value==='dir'){
        const r=await api.loadExtensionDir().catch(()=>null);
        if(r?.ok){toast('已加载扩展：'+r.name);loadExtList()}
        else if(r?.error)toast('加载失败：'+r.error);
      }
    };
    loadExtList();
  }

  if(setTab==='ai'&&!setSearchQuery.trim()){
    let lastMcpState=null;
    const buildStdioCfg=st=>JSON.stringify({
      mcpServers:{
        'panvo':{
          command:st.nodePath||'node',
          args:[st.bridgePath,'--port',String(st.port)],
          env:{
            ...(st.nodePath?{ELECTRON_RUN_AS_NODE:'1'}:{}),
            PANVO_MCP_TOKEN:st.token,
          },
        },
      },
    },null,2);
    const buildHttpCfg=st=>JSON.stringify({
      mcpServers:{
        'panvo':{
          url:st.endpoint,
          headers:{Authorization:'Bearer '+st.token},
        },
      },
    },null,2);
    const updateCfgCode=()=>{
      const pre=main.querySelector('#mcp-cfg-json');
      if(!pre||!lastMcpState)return;
      pre.textContent=mcpCfgMode==='http'?buildHttpCfg(lastMcpState):buildStdioCfg(lastMcpState);
    };
    const renderMcpStatus=st=>{
      lastMcpState=st;
      if(store?.settings)store.settings.mcp={...(store.settings.mcp||{}),enabled:!!st.enabled,allowEval:!!st.allowEval,port:st.configuredPort||st.port||19527,idleCloseMin:st.idleCloseMin,token:st.token};
      const enEl=main.querySelector('#mcp-enable'),evalEl=main.querySelector('#mcp-allow-eval'),stEl=main.querySelector('#mcp-status-val');
      const portEl=main.querySelector('#mcp-port'),tokEl=main.querySelector('#mcp-token-txt');
      const cntEl=main.querySelector('#mcp-ai-cnt'),winsEl=main.querySelector('#mcp-ai-wins'),idleEl=main.querySelector('#mcp-idle-close');
      if(enEl){enEl.classList.toggle('on',!!st.enabled);enEl.setAttribute('aria-checked',String(!!st.enabled));}
      if(evalEl){evalEl.classList.toggle('on',!!st.allowEval);evalEl.setAttribute('aria-checked',String(!!st.allowEval));}
      if(portEl&&document.activeElement!==portEl)portEl.value=st.configuredPort||st.port||19527;
      if(idleEl){idleEl.value=String(st.idleCloseMin??10);idleEl._gsSync?.();}
      if(stEl){
        if(st.lastError)stEl.innerHTML=`<span style="color:#ff3b30">${esc(st.lastError)}</span>`;
        else if(st.running)stEl.innerHTML=`<span style="color:#16a34a">● 运行中</span> · ${esc(st.endpoint)}`;
        else stEl.textContent='已停止';
      }
      if(tokEl)tokEl.textContent=st.token||'—';
      updateCfgCode();
      const list=st.aiWindows||[];
      if(cntEl)cntEl.textContent=`${list.length} 个`;
      if(winsEl){
        winsEl.innerHTML=list.length?list.map(w=>`
          <div class="setrow">
            <span class="set-lbl">#${w.winId} · ${esc(w.title||'AI 协同窗口')}</span>
            <div class="sp"></div>
            <div class="set-ctl">
              ${w.pendingTakeover?'<span class="perm-st warn">待接管</span>':''}
              <select class="set-sel" data-ai-act="${w.winId}" data-gs-action="1">
                <option value="">窗口操作…</option>
                <option value="focus">聚焦接管</option>
                <option value="close">关闭窗口</option>
              </select>
            </div>
          </div>`).join(''):'<div class="setrow" style="color:var(--muted)">当前无活跃 AI 协同窗口</div>';
        upgradeGlassSelects(winsEl);
        winsEl.querySelectorAll('[data-ai-act]').forEach(sel=>sel.onchange=async()=>{
          const wid=Number(sel.dataset.aiAct);
          if(sel.value==='focus'){
            await api.mcpFocusAiWin(wid);
            toast('已聚焦到 AI 窗口');
          }else if(sel.value==='close'){
            await api.mcpCloseAiWin(wid);
            const next=await api.mcpStatus().catch(()=>null);if(next)renderMcpStatus(next);
          }
        });
      }
    };
    api.mcpStatus?.().then(st=>{if(st&&main.isConnected)renderMcpStatus(st)}).catch(()=>{});
    const enSw=main.querySelector('#mcp-enable');
    if(enSw)enSw.onclick=async()=>{
      const next=!enSw.classList.contains('on');
      enSw.classList.toggle('on',next);enSw.setAttribute('aria-checked',String(next));
      const st=await api.mcpUpdate({enabled:next}).catch(()=>null);
      if(st)renderMcpStatus(st);
      toast(next?'本地 MCP 服务已开启':'本地 MCP 服务已停止');
    };
    const evalSw=main.querySelector('#mcp-allow-eval');
    if(evalSw)evalSw.onclick=async()=>{
      const next=!evalSw.classList.contains('on');
      evalSw.classList.toggle('on',next);evalSw.setAttribute('aria-checked',String(next));
      const st=await api.mcpUpdate({allowEval:next}).catch(()=>null);
      if(st)renderMcpStatus(st);
      toast(next?'已允许 AI 执行页面脚本 (browser_eval)':'已关闭 browser_eval 页面脚本执行');
    };
    main.querySelector('#mcp-port-save')?.addEventListener('click',async()=>{
      const p=Number(main.querySelector('#mcp-port')?.value);
      if(!Number.isInteger(p)||p<1024||p>65535){toast('请输入 1024–65535 之间的端口号');return}
      const st=await api.mcpUpdate({port:p}).catch(()=>null);
      if(st){renderMcpStatus(st);toast(st.lastError?st.lastError:`MCP 端口已更新为 ${p}`)}
    });
    const idleSel=main.querySelector('#mcp-idle-close');
    if(idleSel)idleSel.onchange=async()=>{
      const m=Number(idleSel.value);
      const st=await api.mcpUpdate({idleCloseMin:m}).catch(()=>null);
      if(st)renderMcpStatus(st);
      toast(m>0?`AI 窗口闲置 ${m} 分钟后将自动关闭`:'已关闭 AI 窗口闲置自动关闭');
    };
    const tokAct=main.querySelector('#mcp-token-act');
    if(tokAct)tokAct.onchange=async()=>{
      if(tokAct.value==='copy'){
        if(!lastMcpState?.token)return;
        api.copyText(lastMcpState.token);toast('已复制 Bearer Token');
      }else if(tokAct.value==='regen'){
        confirmDlg('重新生成令牌','重置后已连接的外部 AI 客户端需更新 Token，确定继续？',async()=>{
          const st=await api.mcpRegenToken().catch(()=>null);
          if(st){renderMcpStatus(st);toast('已生成新的访问令牌')}
        });
      }
    };
    const cfgModeSel=main.querySelector('#mcp-cfg-mode');
    if(cfgModeSel)cfgModeSel.onchange=()=>{mcpCfgMode=cfgModeSel.value;updateCfgCode()};
    main.querySelector('#mcp-copy-cfg')?.addEventListener('click',()=>{
      if(!lastMcpState)return;
      api.copyText(mcpCfgMode==='http'?buildHttpCfg(lastMcpState):buildStdioCfg(lastMcpState));
      toast(mcpCfgMode==='http'?'已复制 Streamable HTTP 配置':'已复制 Stdio 桥接配置');
    });
    main.querySelector('#mcp-clear-data')?.addEventListener('click',()=>confirmDlg('清理 AI 隔离容器','清空 AI 容器内的 Cookie、登录态与缓存（不影响个人窗口）？',async()=>{
      const r=await api.mcpClearData().catch(()=>null);
      toast(r?.ok?'已清空 AI 隔离容器数据':'清理失败');
    }));
  }

  if(setTab==='privacy'&&!setSearchQuery.trim()){
    const fmtSize=b=>b>=1048576?(b/1048576).toFixed(1)+' MB':b>=1024?(b/1024).toFixed(1)+' KB':(b||0)+' B';
    const loadSiteData=async()=>{
      const brief=main.querySelector('#sd-summary-brief');
      const sum=main.querySelector('#sd-summary'),listEl=main.querySelector('#sd-site-list');
      if(!brief&&!sum&&!listEl)return;
      const d=await api.listSiteData().catch(()=>null);
      if(!d)return;
      if(brief&&brief.isConnected)brief.textContent=`${d.sites.length} 个网站 · ${fmtSize(d.cacheBytes+d.storageBytes)}`;
      if(sum&&sum.isConnected)sum.textContent=`${fmtSize(d.cacheBytes+d.storageBytes)} · ${d.totalCookies} Cookie`;
      if(listEl&&listEl.isConnected){
        listEl.innerHTML=d.sites.length?d.sites.map(s=>`
          <div class="setrow">
            <span class="set-lbl">${esc(s.domain)}</span>
            <div class="sp"></div>
            <div class="set-ctl">
              <span class="set-val">${s.cookies} 条 · ${fmtSize(s.bytes)}</span>
              <button class="btn sm" data-clr-dom="${esc(s.domain)}">清理</button>
            </div>
          </div>`).join(''):'<div class="setrow" style="color:var(--muted)">暂无站点 Cookie 数据</div>';
        listEl.querySelectorAll('[data-clr-dom]').forEach(btn=>btn.onclick=async()=>{
          const dom=btn.dataset.clrDom;
          await api.clearSiteData({domain:dom}).catch(()=>{});
          toast(`已清理 ${dom}`);loadSiteData();
        });
      }
    };
    loadSiteData();
    main.querySelector('#sd-refresh')?.addEventListener('click',loadSiteData);
    main.querySelector('#sd-clear-sel')?.addEventListener('click',async()=>{
      const opts={
        cookies:!!main.querySelector('#sd-c-cookie')?.checked,
        cache:!!main.querySelector('#sd-c-cache')?.checked,
        storage:!!main.querySelector('#sd-c-storage')?.checked,
        history:!!main.querySelector('#sd-c-hist')?.checked,
      };
      if(!opts.cookies&&!opts.cache&&!opts.storage&&!opts.history){toast('请至少勾选一项');return}
      await api.clearSiteData(opts).catch(()=>{});
      if(opts.history)store.history=[];
      toast('已清理所选浏览数据');loadSiteData();
    });
    main.querySelectorAll('[data-prule]').forEach(sel=>sel.onchange=()=>{
      store.settings.sitePermRules=Object.assign({},store.settings.sitePermRules||{});
      store.settings.sitePermRules[sel.dataset.prule]=sel.value;
      save();toast('网页权限策略已保存');
    });
    const swPs=main.querySelector('#sw-pwd-save'),swPa=main.querySelector('#sw-pwd-auto'),swPk=main.querySelector('#sw-pwd-kc');
    if(swPs)swPs.onclick=()=>{store.settings.passwordSave=!(store.settings.passwordSave!==false);swPs.classList.toggle('on',store.settings.passwordSave);swPs.setAttribute('aria-checked',String(store.settings.passwordSave));save()};
    if(swPa)swPa.onclick=()=>{store.settings.passwordAutofill=!(store.settings.passwordAutofill!==false);swPa.classList.toggle('on',store.settings.passwordAutofill);swPa.setAttribute('aria-checked',String(store.settings.passwordAutofill));save()};
    if(swPk)swPk.onclick=()=>{store.settings.passwordKeychainSync=!(store.settings.passwordKeychainSync!==false);swPk.classList.toggle('on',store.settings.passwordKeychainSync);swPk.setAttribute('aria-checked',String(store.settings.passwordKeychainSync));save()};
    const pwdMetaMap=new Map();
    const renderPwds=async()=>{
      const brief=main.querySelector('#pwd-cnt-brief'),box=main.querySelector('#pwd-list');
      if(!brief&&!box)return;
      const list=await api.listPasswords().catch(()=>[]);
      pwdMetaMap.clear();
      list.forEach(p=>pwdMetaMap.set(String(p.id),{username:p.username||'',password:''}));
      if(brief&&brief.isConnected)brief.textContent=`${list.length} 条`;
      if(!box||!box.isConnected)return;
      box.innerHTML=list.length?list.map(p=>`
        <div class="setrow">
          <span class="set-lbl">${esc(p.host)}</span>
          <div class="sp"></div>
          <div class="set-ctl">
            <span class="set-val" data-pw-val="${esc(p.id)}">${esc(p.username)}</span>
            <select class="set-sel" data-pw-act="${esc(p.id)}" data-gs-action="1">
              <option value="">操作…</option>
              <option value="copy">复制密码</option>
              <option value="toggle">显示 / 隐藏密码</option>
              <option value="delete">删除密码</option>
            </select>
          </div>
        </div>`).join(''):'<div class="setrow" style="color:var(--muted)">暂无已保存的密码</div>';
      upgradeGlassSelects(box);
      box.querySelectorAll('[data-pw-act]').forEach(sel=>sel.onchange=async()=>{
        const id=sel.dataset.pwAct,act=sel.value;
        const meta=pwdMetaMap.get(String(id));
        if(act==='copy'){
          const res=await api.revealPassword(id).catch(()=>({ok:false}));
          if(!res?.ok){toast(res?.error||'身份验证未通过');return;}
          api.copyText(res.password||'');toast('密码已复制');
        }else if(act==='toggle'){
          const sp=box.querySelector(`[data-pw-val="${CSS.escape(id)}"]`);if(!sp||!meta)return;
          const shown=sp.dataset.shown==='1';
          if(shown){
            sp.textContent=meta.username;
            sp.dataset.shown='0';
          }else{
            const res=await api.revealPassword(id).catch(()=>({ok:false}));
            if(!res?.ok){toast(res?.error||'身份验证未通过');return;}
            sp.textContent=`${meta.username} · ${res.password||''}`;
            sp.dataset.shown='1';
          }
        }else if(act==='delete'){
          await api.deletePassword(id);toast('已删除该条密码');renderPwds();
        }
      });
    };
    renderPwds();
    if(!window._pwdUpdatedWired){window._pwdUpdatedWired=true;api.onPasswordUpdated?.(()=>{if(windows.has('sys:settings')&&setTab==='privacy')fillSystem('settings')});}
    main.querySelector('#pwd-kc-find')?.addEventListener('click',async()=>{
      const host=(main.querySelector('#pwd-host')?.value||'').trim();
      if(!host){toast('请先填写网站域名');return}
      const btn=main.querySelector('#pwd-kc-find');if(btn){btn.disabled=true;btn.textContent='读取中…';}
      const res=await api.findKeychainPassword(host).catch(()=>({ok:false,error:'读取失败'}));
      if(btn){btn.disabled=false;btn.textContent='读取导入';}
      if(!res?.ok){toast(res?.error||'系统钥匙串中未找到该网站密码');return}
      if(main.querySelector('#pwd-host'))main.querySelector('#pwd-host').value=res.host||host;
      if(main.querySelector('#pwd-user'))main.querySelector('#pwd-user').value=res.username||'';
      if(main.querySelector('#pwd-pass'))main.querySelector('#pwd-pass').value=res.password||'';
      if(res.username&&res.password){
        await api.savePassword({host:res.host||host,username:res.username,password:res.password});
        toast('已从系统钥匙串导入 '+(res.host||host));renderPwds();
      }else{toast('已读取密码，请补充账号后保存')}
    });
    main.querySelector('#pwd-add')?.addEventListener('click',async()=>{
      const host=(main.querySelector('#pwd-host')?.value||'').trim();
      const username=(main.querySelector('#pwd-user')?.value||'').trim();
      const password=(main.querySelector('#pwd-pass')?.value||'').trim();
      if(!host||!username||!password){toast('请完整填写域名、账号和密码');return}
      await api.savePassword({host,username,password});
      main.querySelector('#pwd-host').value='';main.querySelector('#pwd-user').value='';main.querySelector('#pwd-pass').value='';
      toast('已加密保存密码');renderPwds();
    });
    const renderProfiles=()=>{
      const box=main.querySelector('#prof-list');if(!box)return;
      const list=getProfiles();
      box.innerHTML=list.map(p=>`
        <div class="setrow">
          <span style="width:10px;height:10px;border-radius:50%;background:${esc(p.color||'#007aff')};flex:none"></span>
          <span class="set-lbl">${esc(p.name)}</span>
          <div class="sp"></div>
          <div class="set-ctl">
            <select class="set-sel" data-prof-act="${esc(p.id)}" data-gs-action="1">
              <option value="">操作…</option>
              <option value="clear">清理登录数据</option>
              ${list.length>1?'<option value="delete">删除容器</option>':''}
            </select>
          </div>
        </div>`).join('');
      upgradeGlassSelects(box);
      box.querySelectorAll('[data-prof-act]').forEach(sel=>sel.onchange=async()=>{
        const pid=sel.dataset.profAct,prof=findProfile(pid);
        if(sel.value==='clear'){
          await api.clearProfileData(pid);
          toast(`已清空「${prof?.name||'容器'}」的登录数据`);
        }else if(sel.value==='delete'){
          confirmDlg('删除账号容器',`删除「${prof?.name||pid}」并清空其登录数据？`,async()=>{
            await api.clearProfileData(pid);
            store.profiles=getProfiles().filter(x=>x.id!==pid);
            save();renderProfiles();toast(`已删除容器「${prof?.name||pid}」`);
          });
        }
      });
    };
    renderProfiles();
    main.querySelector('#prof-add')?.addEventListener('click',()=>{
      const nm=(main.querySelector('#prof-name')?.value||'').trim();
      const col=main.querySelector('#prof-color')?.value||'#af52de';
      if(!nm){toast('请输入容器名称');return}
      const list=getProfiles();
      if(list.some(x=>x.name===nm)){toast('已存在同名容器');return}
      const id='p'+Date.now().toString(36).slice(-5);
      list.push({id,name:nm,color:col});
      store.profiles=list;
      main.querySelector('#prof-name').value='';
      save();renderProfiles();toast(`已创建容器「${nm}」`);
    });
    main.querySelector('#set-priv-pin')?.addEventListener('click',()=>{
      openPinModal(store.settings.privacyPinHash?'change':'setup',()=>refreshSettingsMain(body));
    });
  }

  if(setTab==='notifications'&&!setSearchQuery.trim()){
    const saveNotifyInPlace=async(patch)=>{
      store.settings.notifications=Object.assign({enabled:true,dnd:false,style:'banner',sound:true,preview:'always',badge:true,unreadFallback:true,cooldownSec:12},store.settings.notifications||{},patch);
      await save();
    };
    const qAct=main.querySelector('#n-quick-act');
    if(qAct)qAct.onchange=async()=>{
      if(qAct.value==='test'){
        const r=await api.testNotification?.({title:'Panvo · 测试通知',body:'实时通知已生效，点击可直接切换回对应网站。'}).catch(()=>null);
        if(r?.suppressed&&r.reason==='style-none')toast('当前提醒方式为「无」，请切换为横幅或提醒后再测试');
        else if(r?.ok)toast('已发送测试通知');
        else toast('发送失败，请检查 macOS 系统通知权限');
      }else if(qAct.value==='mac'){
        await api.requestSysPerm('notifications').catch(()=>{});
        toast('已打开 macOS 系统通知设置');
      }
    };
    const bindNSw=(sel,key)=>{
      const el=main.querySelector(sel);
      if(!el)return;
      el.onclick=()=>{
        const cur=store.settings.notifications?.[key]??(key!=='dnd');
        const next=!cur;
        el.classList.toggle('on',next);
        el.setAttribute('aria-checked',String(next));
        saveNotifyInPlace({[key]:next});
      };
    };
    bindNSw('#n-sw-enabled','enabled');
    bindNSw('#n-sw-dnd','dnd');
    bindNSw('#n-sw-sound','sound');
    bindNSw('#n-sw-badge','badge');
    bindNSw('#n-sw-fallback','unreadFallback');
    main.querySelectorAll('[data-nstyle]').forEach(el=>el.onclick=()=>{
      main.querySelectorAll('[data-nstyle]').forEach(c=>c.classList.toggle('on',c===el));
      saveNotifyInPlace({style:el.dataset.nstyle});
    });
    main.querySelector('#n-sel-preview')?.addEventListener('change',e=>saveNotifyInPlace({preview:e.target.value}));
    main.querySelector('#n-sel-cd')?.addEventListener('change',e=>saveNotifyInPlace({cooldownSec:Number(e.target.value)||0}));
    main.querySelector('#n-add-btn')?.addEventListener('click',async()=>{
      const raw=(main.querySelector('#n-add-url')?.value||'').trim();
      const title=(main.querySelector('#n-add-title')?.value||'').trim();
      if(!raw){toast('请输入网站域名或网址');return;}
      const url=/^https?:\/\//i.test(raw)?raw:('https://'+raw);
      const sk=siteKeyOf(url);
      if(!sk){toast('网址格式无效');return;}
      const res=await api.setSiteNotify?.(sk,{url,title:title||sk,enabled:true}).catch(()=>null);
      if(res?.ok){
        store.notifySites=res.notifySites||store.notifySites||{};
        notifyOpenKey=sk;
        toast('已添加「'+(title||sk)+'」');
        refreshSettingsMain(body);
      }
    });
    main.querySelectorAll('[data-nexp]').forEach(el=>el.onclick=(ev)=>{
      if(ev.target.closest('[data-nsite-toggle]'))return;
      const sk=el.dataset.nexp;
      notifyOpenKey=notifyOpenKey===sk?'':sk;
      refreshSettingsMain(body);
    });
    main.querySelectorAll('[data-nsite-toggle]').forEach(el=>el.onclick=async(ev)=>{
      ev.stopPropagation();
      const sk=el.dataset.nsiteToggle;
      const cur=store.notifySites?.[sk];
      const nextEn=cur?cur.enabled===false:false;
      el.classList.toggle('on',nextEn);
      el.setAttribute('aria-checked',String(nextEn));
      const res=await api.setSiteNotify?.(sk,{url:el.dataset.nurl,title:el.dataset.ntitle,enabled:nextEn}).catch(()=>null);
      if(res?.ok)store.notifySites=res.notifySites||store.notifySites||{};
    });
    main.querySelectorAll('[data-ncfg]').forEach(sel=>sel.onchange=async()=>{
      const sk=sel.dataset.nsk,field=sel.dataset.ncfg;
      let val=sel.value;
      if((field==='sound'||field==='badge')&&val!=='inherit')val=(val==='true');
      const res=await api.setSiteNotify?.(sk,{url:sel.dataset.nurl,title:sel.dataset.ntitle,[field]:val}).catch(()=>null);
      if(res?.ok)store.notifySites=res.notifySites||store.notifySites||{};
    });
    main.querySelectorAll('[data-nbg-toggle]').forEach(el=>el.onclick=async()=>{
      const sk=el.dataset.nbgToggle;
      const nextBg=!badgeBgSites[sk];
      el.classList.toggle('on',nextBg);
      el.setAttribute('aria-checked',String(nextBg));
      const res=await api.setSiteNotify?.(sk,{url:el.dataset.nurl,title:el.dataset.ntitle,bgMonitor:nextBg}).catch(()=>null);
      if(res?.ok){
        store.notifySites=res.notifySites||store.notifySites||{};
        badgeBgSites=res.bgSites||badgeBgSites;
        toast(nextBg?'已开启关窗后后台保活':'已关闭后台保活');
      }
    });
    main.querySelectorAll('[data-nsite-act]').forEach(sel=>sel.onchange=async()=>{
      const sk=sel.dataset.nsiteAct,act=sel.value,u=sel.dataset.nurl,t=sel.dataset.ntitle;
      if(act==='test'){
        const r=await api.testNotification?.({siteKey:sk,url:u,siteTitle:t,body:'这是来自「'+t+'」的测试通知。'}).catch(()=>null);
        if(r?.suppressed&&r.reason==='style-none')toast('该站点提醒方式为「无」');
        else if(r?.ok)toast('已发送测试通知');
        else toast('发送失败');
      }else if(act==='open'){
        openWeb(u,t,false);
      }else if(act==='clear'){
        await api.clearSiteBadge?.(sk).catch(()=>{});
        toast('已清除未读角标');refreshSettingsMain(body);
      }else if(act==='reset'){
        const res=await api.removeSiteNotify?.(sk).catch(()=>null);
        if(res?.ok){
          store.notifySites=res.notifySites||{};badgeBgSites=res.bgSites||badgeBgSites;
          toast('已恢复默认规则');refreshSettingsMain(body);
        }
      }
    });
  }

  if(setTab==='permissions'&&!setSearchQuery.trim()){
    const fmtPerm=st=>{
      if(st==='granted')return ['已授权','ok'];
      if(st==='denied'||st==='restricted')return ['已拒绝','err'];
      if(st==='not-determined')return ['未授权','warn'];
      if(st==='available')return ['可用','ok'];
      if(st==='unavailable')return ['不可用','sys'];
      return ['系统管理','sys'];
    };
    const refreshPerms=async()=>{
      const p=await api.getSysPerms().catch(()=>null);
      if(!p||!main.isConnected)return;
      ['localNetwork','calendar','camera','microphone','screen','touchId'].forEach(k=>{
        const el=main.querySelector('#pst-'+k);if(!el)return;
        const [txt,cls]=fmtPerm(p[k]);
        el.textContent=txt;el.className='perm-st '+cls;
        const btn=main.querySelector('#pbtn-'+k);
        if(btn)btn.textContent=p[k]==='not-determined'?'请求授权':'前往设置';
      });
    };
    refreshPerms();
    main.querySelectorAll('[data-preq]').forEach(btn=>btn.onclick=async()=>{
      const k=btn.dataset.preq;
      const r=await api.requestSysPerm(k).catch(()=>null);
      if(k==='touchId'){
        if(r?.ok)toast('Touch ID 验证通过');
        else if(!r?.canceled)toast('当前设备不支持或未启用 Touch ID');
      }else if(r?.opened){toast('已打开 macOS 系统设置');}
      else if(r?.status==='granted'){toast('权限已授予');}
      refreshPerms();
    });
  }

  main.querySelector('#set-open-datadir')?.addEventListener('click',()=>api.openDataDir());
  main.querySelector('#set-open-logsdir')?.addEventListener('click',()=>api.openLogsDir?.());
  if(main.querySelector('#chrome-ver')||main.querySelector('#electron-ver')||main.querySelector('#app-ver')){
    let activeRepo='';
    let latestDownloadUrl='';
    const fmtBytes=b=>b>=1048576?(b/1048576).toFixed(2)+' MB':(b>=1024?(b/1024).toFixed(1)+' KB':b+' B');
    const renderUpdateState=st=>{
      if(!st)return;
      const txt=main.querySelector('#upd-status-txt');
      const dlBtn=main.querySelector('#set-download-upd');
      const notesRow=main.querySelector('#upd-notes-row');
      const notesBox=main.querySelector('#upd-notes-box');
      if(st.repo){activeRepo=st.repo;const rh=main.querySelector('#set-repo-hint');if(rh)rh.textContent=st.repo;}
      if(!txt)return;
      if(st.status==='checking'){
        txt.textContent='正在从 GitHub 检查最新版本…';
      }else if(st.status==='available'){
        const verLabel=st.latestDisplayVersion||st.tagName||st.latestVersion;
        txt.textContent=`发现新版本 ${verLabel}（当前 ${st.displayVersion||'V1.0'}）`;
        latestDownloadUrl=st.downloadUrl||st.releaseUrl||'';
        if(dlBtn)dlBtn.style.display=latestDownloadUrl?'':'none';
        if(notesRow&&notesBox&&st.releaseNotes){notesRow.style.display='';notesBox.textContent=st.releaseNotes;}
      }else if(st.status==='up-to-date'){
        const tStr=st.checkedAt?new Date(st.checkedAt).toLocaleTimeString('zh-CN',{hour:'2-digit',minute:'2-digit'}):'';
        txt.textContent=`已是最新版本 ${st.displayVersion||'V1.0'}${tStr?' · 最近检查 '+tStr:''}`;
        if(dlBtn)dlBtn.style.display='none';
        if(notesRow)notesRow.style.display='none';
      }else if(st.status==='unconfigured'){
        txt.textContent=st.error||'尚未配置 GitHub 仓库地址（owner/repo）';
        if(dlBtn)dlBtn.style.display='none';
      }else if(st.status==='error'){
        txt.textContent=st.error||'检查更新失败';
        if(dlBtn)dlBtn.style.display='none';
      }
    };
    api.appInfo().then(info=>{
      const c=main.querySelector('#chrome-ver'),e=main.querySelector('#electron-ver'),a=main.querySelector('#app-ver'),sub=main.querySelector('#app-ver-sub'),rt=main.querySelector('#runtime-ver'),rh=main.querySelector('#set-repo-hint'),repoIn=main.querySelector('#set-update-repo');
      if(c)c.textContent='Chromium '+info.chrome;
      if(e)e.textContent='Electron '+info.electron;
      if(a)a.textContent=info.displayVersion||('V'+info.version);
      if(sub)sub.textContent=`版本 ${info.version} · MIT Open Source`;
      if(rt)rt.textContent=`${info.platform==='darwin'?'macOS':info.platform} (${info.arch})`;
      activeRepo=info.repo||info.defaultRepo||'';
      if(rh)rh.textContent=activeRepo||'配置更新源后可一键访问';
      if(repoIn&&!repoIn.value&&activeRepo)repoIn.placeholder=activeRepo;
    });
    api.getUpdateState?.().then(renderUpdateState).catch(()=>{});
    const refreshLogStats=()=>{api.getLogStats?.().then(st=>{const el=main.querySelector('#set-log-stats');if(el&&st)el.textContent=`共 ${st.fileCount||0} 个日志文件 · 约 ${fmtBytes(st.totalBytes||0)}（导出时自动脱敏）`;}).catch(()=>{});};
    refreshLogStats();
    const autoSw=main.querySelector('#set-auto-update');
    autoSw?.addEventListener('click',()=>{
      const on=!autoSw.classList.contains('on');
      autoSw.classList.toggle('on',on);
      autoSw.setAttribute('aria-checked',String(on));
      store.settings.autoCheckUpdates=on;
      save();
      toast(on?'已开启启动时自动检查更新':'已关闭自动检查更新');
    });
    const saveRepo=()=>{const raw=(main.querySelector('#set-update-repo')?.value||'').trim();store.settings.updateRepo=raw;save();if(raw)activeRepo=raw.replace(/^https?:\/\/github\.com\//i,'').replace(/\.git$/,'').replace(/\/$/,'');const rh=main.querySelector('#set-repo-hint');if(rh)rh.textContent=activeRepo||'配置更新源后可一键访问';toast(raw?'已保存 GitHub 更新源':'已恢复默认更新源');};
    main.querySelector('#set-save-repo')?.addEventListener('click',saveRepo);
    main.querySelector('#set-update-repo')?.addEventListener('keydown',ev=>{if(ev.key==='Enter')saveRepo();});
    const chkBtn=main.querySelector('#set-check-upd');
    chkBtn?.addEventListener('click',async()=>{
      if(chkBtn.disabled)return;
      const rawRepo=(main.querySelector('#set-update-repo')?.value||'').trim();
      if(rawRepo!==(store.settings.updateRepo||'')){store.settings.updateRepo=rawRepo;save();}
      chkBtn.disabled=true;chkBtn.textContent='检查中…';
      renderUpdateState({status:'checking'});
      try{
        const res=await api.checkUpdate({manual:true,repo:rawRepo});
        renderUpdateState(res);
        if(res?.status==='available')toast(`发现新版本 ${res.latestDisplayVersion||res.latestVersion}`);
        else if(res?.status==='up-to-date')toast('当前已是最新版本');
        else if(res?.error)toast(res.error);
      }catch(err){toast(err?.message||'检查更新失败');}
      finally{chkBtn.disabled=false;chkBtn.textContent='检查更新';}
    });
    main.querySelector('#set-download-upd')?.addEventListener('click',()=>{if(latestDownloadUrl)api.openExternal?.(latestDownloadUrl);});
    const expBtn=main.querySelector('#set-export-logs');
    expBtn?.addEventListener('click',async()=>{
      if(expBtn.disabled)return;
      expBtn.disabled=true;
      try{
        const res=await api.exportLogs();
        if(res?.ok){toast(`已导出 ${res.entryCount} 条脱敏日志（${fmtBytes(res.bytes||0)}）`);refreshLogStats();}
        else if(!res?.canceled){toast(res?.error||'导出日志失败');}
      }catch(err){toast(err?.message||'导出日志失败');}
      finally{expBtn.disabled=false;}
    });
    main.querySelector('#set-open-repo')?.addEventListener('click',()=>{
      const slug=activeRepo||store.settings.updateRepo||'';
      const clean=slug.replace(/^https?:\/\/github\.com\//i,'').replace(/\.git$/,'').replace(/\/$/,'');
      if(!clean||!clean.includes('/')){toast('请先在上方填写 GitHub 更新源（owner/repo）');return;}
      api.openExternal?.(`https://github.com/${clean}`);
    });
    main.querySelector('#set-open-issues')?.addEventListener('click',()=>{
      const slug=activeRepo||store.settings.updateRepo||'';
      const clean=slug.replace(/^https?:\/\/github\.com\//i,'').replace(/\.git$/,'').replace(/\/$/,'');
      if(!clean||!clean.includes('/')){toast('请先在上方填写 GitHub 更新源（owner/repo）');return;}
      api.openExternal?.(`https://github.com/${clean}/issues`);
    });
  }
  hydrateIcons(main);
  translateDOM(main);
}
function refreshSettingsMain(body,animate=false,targetScroll=null){
  const main=body?.querySelector('#setmain');if(!main)return;
  closeAllGlassSelects();
  const nextScroll=targetScroll!==null?targetScroll:(animate?0:main.scrollTop);
  main.innerHTML=`<div class="set-inner${animate?' setmain-anim':''}">${settingsPane()}</div>`;
  wireSettingsPane(body);
  main.scrollTop=nextScroll;
  if(nextScroll>0)requestAnimationFrame(()=>{if(main.isConnected)main.scrollTop=nextScroll;});
}
function switchSettingsTab(body,tabId,keepSub=false){
  setTab=tabId;
  if(!keepSub)setSubPage='';
  body.querySelectorAll('.setitem').forEach(el=>el.classList.toggle('on',el.dataset.tab===tabId));
  refreshSettingsMain(body,true);
}
function wireSettings(body){
  body.querySelector('#set-me')?.addEventListener('click',()=>{
    setSearchQuery='';const qIn=body.querySelector('#set-q');if(qIn)qIn.value='';
    switchSettingsTab(body,'about');
  });
  body.querySelectorAll('.setitem').forEach(el=>el.onclick=()=>{
    setSearchQuery='';const qIn=body.querySelector('#set-q');if(qIn)qIn.value='';
    switchSettingsTab(body,el.dataset.tab);
  });
  const qIn=body.querySelector('#set-q');
  if(qIn)qIn.oninput=()=>{
    setSearchQuery=qIn.value;
    refreshSettingsMain(body);
  };
  wireSettingsPane(body);
}
let bingWall=null,wallSlot=0;
function applyTheme(dark){
  document.body.classList.toggle('dark',!!dark);
  const tb=$('#at-theme');
  if(tb)tb.innerHTML=svg(dark?'sun':'moon',13);
  const gtt=document.querySelector('#glass-theme-toggle');
  if(gtt){gtt.classList.toggle('is-dark',!!dark);gtt.setAttribute('aria-checked',String(!!dark));}
}
const CAYO_THEME_TURN={
  gather:620,hold:1,strike:1,snap:440,release:220,run:2700,ramp:140,peek:0.08,
  tight:28,curve:0.12,alpha:1.1,brightness:1.15,dim:1.15,swell:0.15,tones:0,soft:1.2,dusk:0.09
};
const CAYO_THEME_PALETTE={
  dark:{a:[0.6845,0.4668,0.5485],b:[0.3523,0.3275,0.4449],c:[0.5,0.5,0.5],d:[0.8777,0.2144,0.525]},
  light:{a:[0.2145,0.5587,0.8347],b:[0.258,0.2285,0.173],c:[0.5,0.5,0.5],d:[0.3511,0.9302,0.6401]}
};
let themeSweepLockUntil=0,cayoSweepBand=undefined,cayoSweepPlaying=false,cayoSweepAbort=null;
function cayoSweepBandOf(){
  if(cayoSweepBand!==undefined)return cayoSweepBand;
  cayoSweepBand=null;
  const canvas=document.createElement('canvas');
  const gl=canvas.getContext('webgl',{alpha:true,antialias:false,premultipliedAlpha:true});
  if(!gl)return null;
  const vs=`attribute vec2 a;void main(){gl_Position=vec4(a,0.0,1.0);}`;
  const fs=`precision mediump float;
    uniform vec2 uRes;uniform float uTime;uniform float uProgress;uniform float uAlpha;
    uniform float uTight;uniform vec2 uTravel;uniform vec2 uOrigin;uniform float uDusk;
    uniform float uTones;uniform float uHue;uniform float uBrightness;uniform float uSwell;
    uniform float uCurve;uniform float uCenter;
    uniform vec3 uPalA;uniform vec3 uPalB;uniform vec3 uPalC;uniform vec3 uPalD;
    #define PI 3.14159265359
    vec3 pal(float t){return uPalA+uPalB*cos(2.0*PI*(uPalC*t+uPalD));}
    vec4 dusked(vec4 c){
      if(uDusk<=0.0)return c;
      vec2 at=vec2(gl_FragCoord.x,uRes.y-gl_FragCoord.y);
      float near=exp(-distance(at,uOrigin)/(0.45*min(uRes.x,uRes.y)));
      return vec4(c.rgb,c.a+(1.0-c.a)*uDusk*(1.0-near));
    }
    void main(){
      vec2 uv=gl_FragCoord.xy/uRes;
      vec2 s=vec2(uv.x,1.0-uv.y);
      float pos=uTravel.x+uProgress*(uTravel.y-uTravel.x);
      float cross=s.x;
      float axis=s.y;
      float shape=uRes.y/uRes.x;
      float c=(cross-uCenter)/0.5;
      float cc=clamp(c,-1.0,1.0);
      float d=axis-pos+uCurve*cc*cc;
      float bend=2.0*uCurve*cc/0.5*(1.0-smoothstep(1.0,1.5,abs(c)))*shape;
      d/=sqrt(1.0+bend*bend);
      float band=exp(-d*d*uTight);
      float slope=-2.0*d*uTight*band;
      vec3 N=normalize(vec3(0.0,-slope*0.18,1.0));
      float behind=max(-d,0.0);
      float trail=smoothstep(0.0,0.08,behind)*(1.0-smoothstep(0.12,0.65,behind))*0.10;
      float halo=exp(-d*d*2.5)*0.05*4.0*uProgress*(1.0-uProgress);
      float intensity=clamp(max(band,trail)+halo*(1.0-band),0.0,1.0);
      float ripple=sin(cross*12.0+uv.y*3.0+uTime*0.40)*0.015;
      float t=N.y*0.08+uv.y*0.90+cross*0.16+ripple+uHue+uTime*0.04;
      t+=uTones*(d*2.4+sin(cross*2.0*PI*2.0+uTime*0.30)*0.14+sin(cross*2.0*PI*5.0-uTime*0.22)*0.06);
      float near=mix(0.18,0.05,clamp(uTones,0.0,1.0));
      vec3 col=(pal(t)*0.50+pal(t-near)*0.25+pal(t+near)*0.25)*uBrightness;
      vec3 H=normalize(normalize(vec3(0.35,0.55,0.9))+vec3(0.0,0.0,1.0));
      float fresnel=pow(1.0-clamp(N.z,0.0,1.0),3.0);
      float spec=pow(clamp(dot(N,H),0.0,1.0),80.0);
      float entry=mix(0.2,1.0,4.0*uProgress*(1.0-uProgress));
      float bodyA=intensity*uAlpha*entry;
      float high=band*uAlpha*entry*uSwell;
      vec3 emit=(col*fresnel*0.55+vec3(spec)*1.1)*high;
      gl_FragColor=dusked(vec4(col*bodyA+emit,min(bodyA+(fresnel*0.4+spec*0.9)*high,1.0)));
    }`;
  const compile=(type,src)=>{const sh=gl.createShader(type);if(!sh)return null;gl.shaderSource(sh,src);gl.compileShader(sh);return gl.getShaderParameter(sh,gl.COMPILE_STATUS)?sh:null;};
  const vsh=compile(gl.VERTEX_SHADER,vs),fsh=compile(gl.FRAGMENT_SHADER,fs),prog=gl.createProgram();
  if(!vsh||!fsh||!prog)return null;
  gl.attachShader(prog,vsh);gl.attachShader(prog,fsh);gl.linkProgram(prog);
  if(!gl.getProgramParameter(prog,gl.LINK_STATUS))return null;
  gl.useProgram(prog);
  gl.bindBuffer(gl.ARRAY_BUFFER,gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER,new Float32Array([-1,-1,1,-1,-1,1,1,1]),gl.STATIC_DRAW);
  const loc=gl.getAttribLocation(prog,'a');gl.enableVertexAttribArray(loc);gl.vertexAttribPointer(loc,2,gl.FLOAT,false,0,0);
  const at={};
  for(const n of ['uRes','uTime','uProgress','uAlpha','uTight','uTravel','uOrigin','uDusk','uTones','uHue','uBrightness','uSwell','uCurve','uCenter','uPalA','uPalB','uPalC','uPalD'])at[n]=gl.getUniformLocation(prog,n);
  canvas.setAttribute('aria-hidden','true');
  canvas.setAttribute('data-sweep-band','');
  canvas.style.cssText='position:fixed;left:0;top:0;z-index:2147483000;pointer-events:none;margin:0';
  canvas.addEventListener('webglcontextlost',()=>{canvas.remove();cayoSweepBand=undefined;});
  cayoSweepBand={canvas,gl,at,hue:Math.random()*0.4,born:performance.now()};
  return cayoSweepBand;
}
function cayoSweepVeil(zone,along,lag,center){
  const coarse=4,across=96,crest=lag+zone;
  const rows=Math.ceil((crest+zone+1.5*along)/coarse);
  const length=rows*coarse;
  const cv=document.createElement('canvas');cv.width=across;cv.height=rows;
  const ctx=cv.getContext('2d');if(!ctx)return null;
  const img=ctx.createImageData(across,rows);
  const cl=(v,lo=0,hi=1)=>Math.min(hi,Math.max(lo,v));
  for(let i=0;i<across;i++){
    const cc=cl(((i+0.5)/across-center)/0.5,-1,1);
    const front=crest-lag*cc*cc;
    for(let j=0;j<rows;j++){
      const t=cl(((j+0.5)*coarse-front+zone)/(2*zone));
      img.data[(j*across+i)*4+3]=Math.round(255*t*t*(3-2*t));
    }
  }
  ctx.putImageData(img,0,0);
  const url=cv.toDataURL('image/png');
  const read=new Image();read.src=url;read.decode?.().catch(()=>{});
  return{url,length,crest,read};
}
function applyThemeWithSweep(dark,origin,force=false,onFrozen=null){
  const nextDark=!!dark;
  if(!force&&nextDark===document.body.classList.contains('dark')){applyTheme(nextDark);onFrozen?.();return;}
  if(document.hidden||matchMedia('(prefers-reduced-motion: reduce)').matches){applyTheme(nextDark);onFrozen?.();return;}
  if(cayoSweepAbort){cayoSweepAbort();cayoSweepAbort=null;}
  const b=cayoSweepBandOf();
  if(!b){applyTheme(nextDark);onFrozen?.();return;}
  const S=CAYO_THEME_TURN;
  const pal=CAYO_THEME_PALETTE[nextDark?'dark':'light'];
  const cl=(v,lo=0,hi=1)=>Math.min(hi,Math.max(lo,v));
  const smooth=t=>t*t*(3-2*t);
  const W=innerWidth,H=innerHeight,dpr=Math.min(2,devicePixelRatio||1);
  let ox=W-60,oy=20;
  if(origin&&typeof origin.clientX==='number'&&origin.clientX>0){ox=origin.clientX;oy=origin.clientY;}
  else if(origin&&origin.getBoundingClientRect){const r=origin.getBoundingClientRect();ox=r.left+r.width/2;oy=r.top+r.height/2;}
  else{const tb=$('#at-theme');if(tb){const r=tb.getBoundingClientRect();ox=r.left+r.width/2;oy=r.top+r.height/2;}}
  const center=cl(ox/W);
  const tail=Math.max(0.2,Math.sqrt(4.6/S.tight));
  const travel={start:-0.2,end:1+tail+S.curve};
  const zone=(S.soft*0.5*H)/Math.sqrt(S.tight);
  const veil=cayoSweepVeil(zone,H,S.curve*H,center);
  const gone=(1+S.curve+zone/H-travel.start)/(travel.end-travel.start);
  const ahead=k=>{
    const pos=travel.start+(travel.end-travel.start)*k;
    const pts=[];
    for(let i=0;i<=32;i++){const u=-0.02+1.04*i/32;const cc=cl((u-center)/0.5,-1,1);pts.push(`${(u*W).toFixed(1)}px ${((pos-S.curve*cc*cc)*H).toFixed(1)}px`);}
    pts.push(`${(1.02*W).toFixed(1)}px ${((pos+3)*H).toFixed(1)}px`,`${(-0.02*W).toFixed(1)}px ${((pos+3)*H).toFixed(1)}px`);
    return `polygon(${pts.join(', ')})`;
  };
  const{canvas,gl,at}=b;
  const root=document.documentElement;
  canvas.width=Math.round(W*dpr);canvas.height=Math.round(H*dpr);
  canvas.style.width=`${W}px`;canvas.style.height=`${H}px`;
  gl.viewport(0,0,canvas.width,canvas.height);
  gl.uniform2f(at.uRes,canvas.width,canvas.height);
  gl.uniform1f(at.uTight,S.tight);
  gl.uniform2f(at.uTravel,travel.start,travel.end);
  gl.uniform1f(at.uHue,b.hue);
  gl.uniform1f(at.uBrightness,nextDark?S.dim:S.brightness);
  gl.uniform1f(at.uSwell,S.swell);
  gl.uniform1f(at.uCurve,S.curve);
  gl.uniform1f(at.uCenter,center);
  gl.uniform2f(at.uOrigin,ox*dpr,oy*dpr);
  gl.uniform1f(at.uTones,S.tones);
  gl.uniform3f(at.uPalA,pal.a[0],pal.a[1],pal.a[2]);
  gl.uniform3f(at.uPalB,pal.b[0],pal.b[1],pal.b[2]);
  gl.uniform3f(at.uPalC,pal.c[0],pal.c[1],pal.c[2]);
  gl.uniform3f(at.uPalD,pal.d[0],pal.d[1],pal.d[2]);
  gl.clearColor(0,0,0,0);gl.clear(gl.COLOR_BUFFER_BIT);
  if(!canvas.isConnected)document.body.appendChild(canvas);
  themeSweepLockUntil=Date.now()+S.gather+S.run+400;
  cayoSweepPlaying=true;
  const sweepWins=[...windows.values()].filter(w=>w.kind==='web'&&w.id&&!w.minimized&&!w.closing&&!w.frozen);
  const oldShots=new Map();
  const sweepPrepP=sweepWins.length?Promise.all(sweepWins.map(async w=>{
    const snap=await Promise.race([api.capture(w.id,true),new Promise(r=>setTimeout(()=>r(''),140))]).catch(()=>'');
    if(!cayoSweepPlaying||!w.el.isConnected||w.closing)return;
    if(snap){
      oldShots.set(w.id,snap);
      w._sweepFrozen=true;
      const img=setWinThumb(w,snap,false);
      if(img?.decode)await img.decode().catch(()=>{});
    }
  })).then(()=>{if(cayoSweepPlaying)layoutViews();onFrozen?.();}):Promise.resolve().then(()=>onFrozen?.());
  const isDataUrlDark=url=>new Promise(res=>{
    if(!url){res(false);return;}
    const im=new Image();
    im.onload=()=>{try{const c=document.createElement('canvas');c.width=16;c.height=16;const x=c.getContext('2d');if(!x){res(false);return;}x.drawImage(im,0,0,16,16);const d=x.getImageData(0,0,16,16).data;let sum=0;for(let i=0;i<d.length;i+=4)sum+=(0.299*d[i]+0.587*d[i+1]+0.114*d[i+2])/255;res(sum/(d.length/4)<0.44);}catch{res(false);}};
    im.onerror=()=>res(false);
    im.src=url;
  });
  const unfreezeSweepWins=()=>{
    let changed=false;
    for(const w of sweepWins){
      const img=w.el?.querySelector('img.thumb');
      if(img)img.style.filter='';
      if(w._sweepFrozen){w._sweepFrozen=false;changed=true;}
      if(!w.frozen)clearWinThumb(w);
    }
    if(changed)layoutViews();
  };
  let phase='waiting',rafId=0,transition=null,clips=[];
  const began=performance.now();
  let runAt=0,rampFrom=1,breakFrom=1,state={gather:0,progress:0,strength:0};
  const INPUT=['pointerdown','wheel','keydown'];
  const leave=()=>{transition?.skipTransition();};
  const onInput=()=>leave();
  const settle=()=>{
    transition=null;
    for(const c of clips)c.cancel();
    clips=[];
    for(const t of INPUT)removeEventListener(t,onInput,true);
    root.removeAttribute('data-sweep');
  };
  const startRun=()=>{
    runAt=performance.now();rampFrom=state.strength;breakFrom=state.gather;phase='run';
  };
  const turn=async()=>{
    phase='turn';
    await sweepPrepP;
    if(!cayoSweepPlaying)return;
    const newShots=new Map(),thumbFilters=new Map();
    if(sweepWins.length){
      await Promise.all(sweepWins.map(async w=>{
        if(!w._sweepFrozen||w.closing)return;
        const old=oldShots.get(w.id);
        const snap=await Promise.race([api.capture(w.id,true),new Promise(r=>setTimeout(()=>r(''),80))]).catch(()=>'');
        if(snap&&snap!==old){newShots.set(w.id,snap);return;}
        const oldDark=await isDataUrlDark(old);
        if(nextDark&&!oldDark)thumbFilters.set(w.id,'invert(.91) hue-rotate(180deg) brightness(.96)');
        else if(!nextDark&&oldDark)thumbFilters.set(w.id,'invert(.92) hue-rotate(180deg) brightness(1.04)');
      }));
    }
    if(!cayoSweepPlaying)return;
    const applyAll=async()=>{
      applyTheme(nextDark);
      for(const w of sweepWins){
        if(!w._sweepFrozen||w.closing)continue;
        const ns=newShots.get(w.id);
        if(ns){
          const img=setWinThumb(w,ns,false);
          if(img){img.style.filter='';if(img.decode)await img.decode().catch(()=>{});}
        }else if(thumbFilters.has(w.id)){
          const img=w.el?.querySelector('img.thumb');
          if(img)img.style.filter=thumbFilters.get(w.id);
        }
      }
    };
    if(typeof document.startViewTransition!=='function'){await applyAll();startRun();return;}
    root.setAttribute('data-sweep','');
    try{
      const vt=document.startViewTransition(applyAll);
      transition=vt;
      vt.finished.catch(()=>{}).then(settle);
      vt.ready.then(()=>{
        let ok=false;
        if(veil){
          try{
            const corner=k=>`0px ${((travel.start+(travel.end-travel.start)*k)*H-veil.crest).toFixed(1)}px`;
            const size=`${W}px ${veil.length}px`,img=`url("${veil.url}")`;
            const anim=root.animate({maskImage:[img,img],maskSize:[size,size],maskRepeat:['no-repeat','no-repeat'],maskPosition:[corner(0),corner(1)]},{duration:1000,fill:'both',easing:'linear',pseudoElement:'::view-transition-old(root)'});
            anim.pause();clips.push(anim);ok=true;
          }catch{}
        }
        if(!ok){
          try{
            const anim=root.animate({clipPath:[ahead(0),ahead(1)]},{duration:1000,fill:'both',easing:'linear',pseudoElement:'::view-transition-old(root)'});
            anim.pause();clips.push(anim);
          }catch{}
        }
        for(const t of INPUT)addEventListener(t,onInput,{capture:true,passive:true});
        startRun();
      },()=>{settle();startRun();});
    }catch{root.removeAttribute('data-sweep');applyTheme(nextDark);startRun();}
  };
  const finish=()=>{
    cancelAnimationFrame(rafId);
    transition?.skipTransition();
    settle();
    unfreezeSweepWins();
    canvas.remove();
    cayoSweepPlaying=false;
    cayoSweepAbort=null;
  };
  cayoSweepAbort=finish;
  const step=time=>{
    if(!cayoSweepPlaying)return;
    let{gather,progress,strength}=state;
    if(phase==='waiting'){
      const pull=cl((time-began)/S.gather);
      gather=smooth(pull)*pull;
      strength=smooth(pull);
      progress=S.peek*smooth(pull);
      if(pull>=1)turn();
    }else if(phase==='run'){
      const since=time-runAt;
      const k=cl(since/S.run);
      const go=Math.max(0,1-since/S.release)**2;
      gather=breakFrom*go;
      progress=S.peek+(1-S.peek)*(1-(1-k)**2.4);
      strength=((1-k)**1.2)*(rampFrom+(1-rampFrom)*smooth(cl(since/S.ramp)));
      for(const c of clips)c.currentTime=cl(progress)*1000;
      if(transition&&progress>=gone)leave();
      if(k>=1){finish();return;}
    }
    state={gather,progress,strength};
    gl.uniform1f(at.uTime,(time-b.born)/1000);
    gl.uniform1f(at.uProgress,progress);
    gl.uniform1f(at.uAlpha,cl(strength*S.alpha,0,1.5));
    gl.uniform1f(at.uDusk,cl(S.dusk)*cl(gather));
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.drawArrays(gl.TRIANGLE_STRIP,0,4);
    rafId=requestAnimationFrame(step);
  };
  rafId=requestAnimationFrame(step);
}
function initAppTopbar(){
  const nb=$('#at-new');
  if(nb){nb.innerHTML=svg('plus',13);nb.onclick=()=>{const nw=getNewWindowTarget();openWeb(nw.url,nw.title,true,nb,null,false,{newWindow:true})}}
  const wmb=$('#at-winmgr');
  if(wmb){
    wmb.innerHTML=svg('layers',13);
    wmb.onclick=ev=>{
      ev.stopPropagation();
      const ctx=$('#ctx');
      if(ctx?.classList.contains('open')&&wmb._menuOpen){closeCtxMenu();wmb._menuOpen=false;return;}
      const r=wmb.getBoundingClientRect();
      const visibleWinCount=[...windows.values()].filter(w=>!w.closing&&!w.minimized).length;
      const totalWinCount=[...windows.values()].filter(w=>!w.closing).length;
      const hasClosedTabs=closedTabStack.length>0;
      wmb._menuOpen=true;
      ctxMenu({clientX:r.left,clientY:r.bottom+6},[
        ['全部最小化（显示桌面）',()=>minimizeAllWindows(),'minus',{enabled:visibleWinCount>0}],
        ['关闭所有窗口 (⇧⌘W)',()=>closeAllWindows(),'x',{enabled:totalWinCount>0,danger:true}],
        '-',
        ['恢复刚关闭的标签页 (⇧⌘T)',()=>reopenClosedTab(),'history',{enabled:hasClosedTabs}],
        ['新建无痕窗口',()=>{const nw=getNewWindowTarget();openWeb(nw.url,'无痕窗口',true,wmb,null,false,{incognito:true});toast('已打开无痕窗口（内存隔离，不记录历史与 Cookie）')},'shield'],
        '-',
        ['全局搜索与命令 (⌘K)',()=>openCmdPalette(),'search'],
      ],false);
      setTimeout(()=>{wmb._menuOpen=false},200);
    };
  }
  const sb=$('#at-store');
  if(sb){sb.innerHTML=svg('store',13);sb.onclick=()=>openSystem('store',sb)}
  const db=$('#at-downloads');
  if(db){db.innerHTML=svg('download',13);db.onclick=()=>openSystem('downloads',db)}
  const stb=$('#at-settings');
  if(stb){stb.innerHTML=svg('settings',13);stb.onclick=()=>openSystem('settings',stb)}
  const wgb=$('#at-widgets');
  if(wgb){wgb.innerHTML=svg('layout-panel-left',13);wgb.onclick=()=>openWidgetManager()}
  const wb=$('#at-wall');
  if(wb){wb.innerHTML=svg('image',13);wb.onclick=()=>nextBingWallpaper()}
  const tb=$('#at-theme');
  if(tb)tb.onclick=(ev)=>{
    const nextDark=!document.body.classList.contains('dark');
    store.settings.theme=nextDark?'dark':'light';
    applyThemeWithSweep(nextDark,ev||tb,true,()=>save());
    if(windows.has('sys:settings')&&setTab==='appearance'){
      document.querySelectorAll('#theme-cards .theme-card').forEach(c=>c.classList.toggle('on',c.dataset.v===store.settings.theme));
    }
  };
  const tick=()=>{
    const d=new Date();
    const m=d.getMonth()+1,day=d.getDate(),h=String(d.getHours()).padStart(2,'0'),min=String(d.getMinutes()).padStart(2,'0');
    const c=$('#at-clock');if(c)c.textContent=`${m}月${day}日 ${h}:${min}`;
    updateClockWidget();
  };
  tick();setInterval(tick,15000);
}
function applyWallpaperSrc(src,titleText,copyText){
  if(!src)return;
  const img=new Image();
  img.onload=()=>{
    const nextEl=wallSlot===0?$('#wall-a'):$('#wall-b');
    const prevEl=wallSlot===0?$('#wall-b'):$('#wall-a');
    wallSlot=1-wallSlot;
    nextEl.style.backgroundImage=`url("${src.replace(/"/g,'\\"')}")`;
    nextEl.classList.add('show');
    prevEl.classList.remove('show');
    const thumb=$('#bing-thumb'),title=$('#bing-title'),copy=$('#bing-copy');
    if(thumb)thumb.style.backgroundImage=`url("${src.replace(/"/g,'\\"')}")`;
    if(title&&titleText)title.textContent=titleText;
    if(copy&&copyText)copy.textContent=copyText;
    updateClockWidget();
  };
  img.src=src;
}
async function loadBingWallpaper(idx,force){
  const res=await api.bingWallpaper(idx??store?.settings?.bingIdx??0,!!force).catch(()=>null);
  if(!res||!res.src)return;
  bingWall=res;
  applyWallpaperSrc(res.src,res.title||'必应每日壁纸',res.copyright||'跟随必应每日自动更新');
}
async function nextBingWallpaper(){
  store.settings.customWallpaper='';
  const total=bingWall?.total||8;
  store.settings.bingIdx=((store.settings.bingIdx||0)+1)%total;
  save();
  await loadBingWallpaper(store.settings.bingIdx,false);
  if(bingWall?.title)toast('壁纸 · '+bingWall.title);
}
async function pickLocalWallpaper(){
  const res=await api.pickLocalWallpaper();
  if(res?.ok&&res.src){
    store.settings.customWallpaper=res.src;
    await save();
    applyWallpaperSrc(res.src,'自定义本地壁纸',res.name||'本地图片');
    toast('已更换本地壁纸 · '+(res.name||''));
  }else if(res&&!res.canceled){
    toast('设置本地壁纸失败：'+(res.error||'未知错误'));
  }
}
async function setAppThemeMode(mode){
  store.settings.theme=mode;
  await save();
  const th=await api.getTheme();applyTheme(th.dark);
  if(windows.has('sys:settings')&&setTab==='appearance')fillSystem('settings');
  const labels={light:'浅色外观',dark:'深色外观',system:'跟随系统外观'};
  toast('已切换为'+(labels[mode]||mode));
}
const CAYO_WALLPAPERS=[
  {id:'cayo-day',name:'晴空珊瑚海湾',sub:'皮皮岛碧海珊瑚湾 · 4K',file:'wallpapers/cayo-day.webp'},
  {id:'cayo-sunset',name:'热带海滨日落',sub:'椰林晚霞与金色海平线 · 4K',file:'wallpapers/cayo-sunset.webp'},
  {id:'cayo-night',name:'银河璀璨星夜',sub:'拉西拉天文台深空银河 · 4K',file:'wallpapers/cayo-night.webp'},
  {id:'cayo-mist',name:'晨雾山谷云海',sub:'阿尔卑斯清晨云海日出 · 4K',file:'wallpapers/cayo-mist.webp'}
];
function cayoWallpaperDataUri(id){
  const w=CAYO_WALLPAPERS.find(x=>x.id===id);
  return w?w.file:'';
}
function applyBuiltinWallpaper(id){
  const w=CAYO_WALLPAPERS.find(x=>x.id===id);if(!w)return;
  const src=cayoWallpaperDataUri(id);
  store.settings.customWallpaper='builtin:'+id;
  save();
  applyWallpaperSrc(src,w.name,w.sub);
  toast('已切换壁纸 · '+w.name);
}
function applySettings(){
  document.body.classList.toggle('icons-clean',store.settings.iconStyle==='clean');
  const sz=Math.min(64,Math.max(36,store.settings.dockSize||48));
  store.settings.dockSize=sz;
  document.documentElement.style.setProperty('--dock-base',sz+'px');
  renderDock();
  $('#dock')?.querySelectorAll('.dockitem .tile').forEach(t=>{t.style.width=sz+'px';t.style.height=sz+'px'});
}

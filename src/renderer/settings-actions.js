// System apps: System window launcher & Settings event wiring
const SYSTEM={
 settings:{get title(){return t('system.titles.settings');},icon:'settings',w:880,h:600},
 store:{get title(){return t('system.titles.store');},icon:'store',w:980,h:650},
 widgets:{get title(){return t('system.titles.widgets');},icon:'layout-panel-left',w:940,h:620},
 history:{get title(){return t('system.titles.history');},icon:'history',w:760,h:560},
 downloads:{get title(){return t('system.titles.downloads');},icon:'download',w:700,h:520},
 trash:{get title(){return t('system.titles.trash');},icon:'trash-2',w:720,h:540},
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
let trashSelectMode=false,trashSelected=new Set();
const trashItemKey=(b,i)=>b?.type==='extension'?'ext:'+(b.trashId||b.id):'bm:'+(b?.id||'')+'|'+(b?.url||'')+'|'+(b?.trashedAt||i);
function fillSystem(id,skipSync=false){
  const W=windows.get('sys:'+id);if(!W)return;
  const body=W.el.querySelector('.winbody');
  if(id==='settings'){body.innerHTML=settingsHTML();wireSettings(body)}
  if(id==='store'){renderStoreApp(body)}
  if(id==='widgets'){renderWidgetGalleryApp(body)}
  if(id==='history'){renderHistoryApp(body);api.getStore().then(s=>{if(s?.history){store.history=s.history;if(windows.has('sys:history'))renderHistoryApp(body)}}).catch(()=>{})}
  if(id==='downloads'){
    renderDownloadsApp(body);
  }
  if(id==='trash'){
    const renderTrashBody=()=>{
      const list=Array.isArray(store.trash)?store.trash:[];
      const keys=list.map((b,i)=>trashItemKey(b,i));
      const keySet=new Set(keys);
      for(const k of [...trashSelected]){if(!keySet.has(k))trashSelected.delete(k);}
      if(!list.length){trashSelectMode=false;trashSelected.clear();}
      const selCount=trashSelected.size;
      const allSel=list.length>0&&selCount===list.length;
      const fmtTrashMeta=b=>{
        const parts=[];
        if(b?.trashedAt){
          const diffMin=Math.max(0,Math.floor((Date.now()-Number(b.trashedAt))/60000));
          if(diffMin<1)parts.push(t('trash.timeJustNow'));
          else if(diffMin<60)parts.push(t('trash.timeMinsAgo',{n:diffMin}));
          else if(diffMin<1440)parts.push(t('trash.timeHoursAgo',{n:Math.floor(diffMin/60)}));
          else parts.push(t('trash.timeDaysAgo',{n:Math.floor(diffMin/1440)}));
        }
        if(b?.trashSource==='desktop')parts.push(t('trash.srcDesktop'));
        else if(b?.trashSource==='launchpad')parts.push(t('trash.srcLaunchpad'));
        else if(b?.type==='extension')parts.push(t('trash.srcExtensions'));
        return parts.join(' · ');
      };
      const hdActs=trashSelectMode
        ?`<button class="dl-btn" id="trash-sel-all">${esc(allSel?t('trash.deselectAll'):t('common.selectAll'))}</button>
          <button class="dl-btn primary" id="trash-brestore"${selCount?'':' disabled'}>${esc(t('trash.restoreSelected',{count:selCount}))}</button>
          <button class="dl-btn danger" id="trash-bdel"${selCount?'':' disabled'}>${esc(t('trash.deleteSelected',{count:selCount}))}</button>
          <button class="dl-btn" id="trash-bsel">${esc(t('trash.exitBatch'))}</button>`
        :`${list.length?`<button class="dl-btn" id="trash-bsel">${esc(t('trash.batchManage'))}</button>`:''}
          <button class="dl-btn danger" id="trash-empty"${list.length?'':' disabled'}>${esc(t('trash.emptyAction'))}</button>`;
      body.innerHTML=`<div class="tr-wrap"><div class="tr-hd"><b>${esc(t('plural.items',{count:list.length}))}</b><div class="tr-acts">${hdActs}</div></div>
      <div class="tr-list">${list.map((b,i)=>{
        const k=keys[i],isSel=trashSelectMode&&trashSelected.has(k),meta=fmtTrashMeta(b),isExt=b?.type==='extension';
        const title=isExt?(b.name||b.title||t('trash.untitledExtension')):(b.title||'');
        const sub=isExt?`${t('trash.extensionSub')}${b.version?' · v'+b.version:''}${meta?' · '+meta:''}`:(meta?`${b.url||''} · ${meta}`:(b.url||''));
        const ic=isExt&&/^(?:data:image\/|chrome-extension:\/\/|https?:\/\/)/i.test(String(b.icon||''))?esc(b.icon):'';
        const iconTile=isExt
          ?`<div class="tile" style="background:linear-gradient(180deg,#6366f1,#4f46e5);color:#fff;position:relative;overflow:hidden;border-radius:10px;display:flex;align-items:center;justify-content:center"><span class="ext-ic-fb" style="display:flex;width:100%;height:100%;align-items:center;justify-content:center">${svg('puzzle',18)}</span>${ic?`<img class="ext-ic-img" src="${ic}" alt="" style="position:absolute;inset:0;width:100%;height:100%;object-fit:cover;display:none;background:var(--card)">`:''}</div>`
          :tileHTML(b.title,b.url);
        return `<div class="tr-row${trashSelectMode?' selectable':''}${isSel?' sel':''}" data-tkey="${esc(k)}">
          ${trashSelectMode?`<input type="checkbox" class="ha-chk" data-tchk="${esc(k)}"${isSel?' checked':''}>`:''}
          ${iconTile}
          <div class="tr-meta"><b title="${esc(title)}">${esc(title)}</b><span class="u" title="${esc(sub)}">${esc(sub)}</span></div>
          ${trashSelectMode?'':`<span class="tr-row-acts"><button class="dl-btn" data-restore="${i}">${esc(t('common.restore'))}</button><button class="dl-btn danger" data-del="${i}">${esc(t('common.delete'))}</button></span>`}
        </div>`;
      }).join('')||`<p style="color:var(--muted);padding:24px 14px;text-align:center;font-size:13.5px">${esc(t('trash.emptyState'))}</p>`}</div></div>`;
      hydrateIcons(body);
      body.querySelectorAll('img.ext-ic-img').forEach(img=>{
        const show=()=>{if(img.naturalWidth>0){img.style.display='block';img.style.opacity='1';img.style.transform='none';img.classList.add('ready');const fb=img.parentElement?.querySelector('.ext-ic-fb');if(fb)fb.style.display='none';}else img.remove();};
        const fail=()=>{img.remove();};
        img.addEventListener('load',show,{once:true});
        img.addEventListener('error',fail,{once:true});
        if(img.complete){if(img.naturalWidth>0)show();else fail();}
      });
      body.querySelector('#trash-bsel')?.addEventListener('click',()=>{trashSelectMode=!trashSelectMode;if(!trashSelectMode)trashSelected.clear();renderTrashBody();});
      body.querySelector('#trash-sel-all')?.addEventListener('click',()=>{if(allSel)trashSelected.clear();else keys.forEach(k=>trashSelected.add(k));renderTrashBody();});
      body.querySelectorAll('[data-tchk]').forEach(chk=>chk.onclick=e=>{e.stopPropagation();const k=chk.dataset.tchk;if(chk.checked)trashSelected.add(k);else trashSelected.delete(k);renderTrashBody();});
      if(trashSelectMode){
        body.querySelectorAll('.tr-row').forEach(row=>row.onclick=()=>{const k=row.dataset.tkey;if(trashSelected.has(k))trashSelected.delete(k);else trashSelected.add(k);renderTrashBody();});
      }
      body.querySelector('#trash-brestore')?.addEventListener('click',async()=>{
        const targets=list.map((b,i)=>({b,k:keys[i]})).filter(x=>trashSelected.has(x.k));
        if(!targets.length)return;
        let restored=0,bmChanged=false,extChanged=false;
        const doneKeys=new Set();
        for(const {b,k} of targets){
          if(b?.type==='extension'){
            const r=await api.restoreTrashedExt?.(b.trashId||b.id).catch(()=>null);
            if(r?.ok){restored++;extChanged=true;doneKeys.add(k);}
          }else if(b){
            b.onDesktop=!!b.onDesktop;store.bookmarks.push(b);restored++;bmChanged=true;doneKeys.add(k);
          }
        }
        store.trash=(Array.isArray(store.trash)?store.trash:[]).filter((b,i)=>!doneKeys.has(trashItemKey(b,i)));
        trashSelected.clear();trashSelectMode=false;
        if(bmChanged){await save();renderDesktop();renderDock();renderLaunchpad($('#lp-search')?.value.trim()||'',true);}
        if(extChanged){if(typeof syncAllExtUiState==='function')syncAllExtUiState();else refreshAllPinnedExtBars();}
        if(restored)toast(t('trash.restoredSelectedToast',{count:restored}));
        fillSystem('trash',true);
      });
      body.querySelector('#trash-bdel')?.addEventListener('click',()=>{
        const targets=list.map((b,i)=>({b,k:keys[i]})).filter(x=>trashSelected.has(x.k));
        if(!targets.length)return;
        const hasExt=targets.some(x=>x.b?.type==='extension');
        confirmDlg(t('trash.confirmDeleteSelectedTitle'),t(hasExt?'trash.confirmDeleteSelectedWithExt':'trash.confirmDeleteSelected',{count:targets.length}),async()=>{
          const doneKeys=new Set();let deleted=0,extChanged=false;
          for(const {b,k} of targets){
            if(b?.type==='extension'){
              const r=await api.purgeTrashedExt?.(b.trashId||b.id).catch(()=>null);
              if(r?.ok){deleted++;extChanged=true;doneKeys.add(k);}
            }else{deleted++;doneKeys.add(k);}
          }
          store.trash=(Array.isArray(store.trash)?store.trash:[]).filter((b,i)=>!doneKeys.has(trashItemKey(b,i)));
          trashSelected.clear();trashSelectMode=false;
          await save();renderDesktop();renderDock();
          if(extChanged&&typeof syncAllExtUiState==='function')syncAllExtUiState();
          if(deleted)toast(t('trash.deletedSelectedToast',{count:deleted}));
          fillSystem('trash',true);
        });
      });
      body.querySelectorAll('[data-restore]').forEach(btn=>btn.onclick=async()=>{
        const idx=+btn.dataset.restore,b=store.trash[idx];if(!b)return;
        if(b.type==='extension'){
          const name=b.name||b.title||t('trash.untitledExtension'),tid=b.trashId||b.id;
          btn.disabled=true;
          const r=await api.restoreTrashedExt?.(tid).catch(()=>null);
          if(r?.ok){
            store.trash=Array.isArray(r.trash)?r.trash:store.trash.filter(x=>(x.trashId||x.id)!==tid);
            toast(t('trash.restoredExt',{name:r.name||name}));
            if(typeof syncAllExtUiState==='function')syncAllExtUiState();else refreshAllPinnedExtBars();
            fillSystem('trash',true);
          }else{btn.disabled=false;toast(t('trash.restoreFailed',{error:r?.error||''}));}
          return;
        }
        store.trash.splice(idx,1);b.onDesktop=!!b.onDesktop;store.bookmarks.push(b);
        save();renderDesktop();renderDock();renderLaunchpad($('#lp-search')?.value.trim()||'',true);fillSystem('trash',true);
        toast(t(b.onDesktop?'trash.restoredToDesktopAndLp':'trash.restoredToLp',{title:b.title}));
      });
      body.querySelectorAll('[data-del]').forEach(btn=>btn.onclick=()=>{
        const idx=+btn.dataset.del,b=store.trash[idx];if(!b)return;
        if(b.type==='extension'){
          const name=b.name||b.title||t('trash.untitledExtension'),tid=b.trashId||b.id;
          confirmDlg(t('trash.purgeExtTitle'),t('trash.purgeExtConfirm',{name}),async()=>{
            const r=await api.purgeTrashedExt?.(tid).catch(()=>null);
            if(r?.ok){
              store.trash=Array.isArray(r.trash)?r.trash:store.trash.filter(x=>(x.trashId||x.id)!==tid);
              toast(t('trash.purgedExt'));
              if(typeof syncAllExtUiState==='function')syncAllExtUiState();
              fillSystem('trash',true);
            }else toast(t('trash.deleteFailed',{error:r?.error||''}));
          });
          return;
        }
        confirmDlg(t('trash.permDeleteTitle'),t('trash.permDeleteConfirm',{title:b.title}),()=>{store.trash.splice(idx,1);save();renderDesktop();renderDock();fillSystem('trash',true)});
      });
      body.querySelector('#trash-empty')?.addEventListener('click',()=>{
        const cur=Array.isArray(store.trash)?store.trash:[];if(!cur.length)return;
        const extItems=cur.filter(x=>x?.type==='extension');
        confirmDlg(t('trash.emptyConfirmTitle'),extItems.length?t('trash.confirmEmptyWithExt'):t('trash.confirmEmptyAll'),async()=>{
          for(const it of extItems){await api.purgeTrashedExt?.(it.trashId||it.id).catch(()=>null);}
          store.trash=[];trashSelected.clear();trashSelectMode=false;await save();renderDesktop();renderDock();
          if(typeof syncAllExtUiState==='function')syncAllExtUiState();
          fillSystem('trash',true);
        });
      });
      if(typeof translateDOM==='function')translateDOM(body);
    };
    renderTrashBody();
    if(!skipSync){
      api.getStore?.().then(s=>{if(Array.isArray(s?.trash)){store.trash=s.trash;if(windows.has('sys:trash'))renderTrashBody();}}).catch(()=>{});
    }
  }
}
window.openSettingsSheet=function({title='',bodyHtml='',footHtml='',onMount,onClose}={}){  
  document.querySelector('#panvo-settings-sheet')?.remove();
  const modal=document.createElement('div');
  modal.id='panvo-settings-sheet';
  modal.className='modal set-sheet-modal';
  modal.setAttribute('role','dialog');
  modal.setAttribute('aria-modal','true');
  modal.innerHTML=`<div class="box">
    <div class="set-sheet-hd">
      <h4>${esc(title)}</h4>
      <button type="button" class="set-sheet-cls" aria-label="${esc(t('common.close'))}">${svg('x',15)}</button>
    </div>
    <div class="set-sheet-body">${bodyHtml||''}</div>
    ${footHtml?`<div class="set-sheet-foot">${footHtml}</div>`:''}
  </div>`;
  let closed=false;
  const onKey=ev=>{if(ev.key==='Escape'){ev.stopPropagation();close();}};
  const close=()=>{
    if(closed)return;
    closed=true;
    document.removeEventListener('keydown',onKey,true);
    closeAllGlassSelects();
    modal.classList.remove('show');
    if(typeof onClose==='function')onClose();
    setTimeout(()=>{
      modal.classList.remove('open');
      modal.remove();
      if(typeof layoutViews==='function')layoutViews();
    },220);
  };
  modal.addEventListener('click',ev=>{if(ev.target===modal)close();});
  modal.querySelector('.set-sheet-cls')?.addEventListener('click',close);
  modal.querySelectorAll('[data-sheet-close]').forEach(el=>el.addEventListener('click',close));
  document.addEventListener('keydown',onKey,true);
  document.body.appendChild(modal);
  hydrateIcons(modal);
  upgradeGlassSelects(modal);
  translateDOM(modal);
  if(typeof onMount==='function')onMount(modal,close);
  modal.classList.add('open');
  void modal.offsetWidth;
  modal.classList.add('show');
  if(typeof layoutViews==='function')layoutViews();
  return {modal,close};
};
function wireSettingsPane(body){
  const main=body.querySelector('#setmain');if(!main)return;
  closeAllGlassSelects();
  syncSettingsNavBar(body,undefined,'');
  main.querySelectorAll('.seg').forEach(seg=>positionSegLens(seg,true));
  upgradeGlassSelects(main);

  main.querySelectorAll('[data-sub]').forEach(el=>el.onclick=()=>{
    setSubReturnScroll=main.scrollTop;
    setSubPage=el.dataset.sub;
    if(setSubPage!=='privacy-ai-perms')aiPermProfileId='';
    if(setSubPage==='ai-agent')window.panvoAgentSettingsState?.setState?.('main','');
    pushSettingsNav(body);
    refreshSettingsMain(body,true,0);
  });

  main.querySelectorAll('[data-jump]').forEach(el=>el.onclick=()=>{
    setSearchQuery='';
    const qIn=body.querySelector('#set-q');if(qIn)qIn.value='';
    setSubPage=el.dataset.jumpSub||'';
    if(setSubPage!=='privacy-ai-perms')aiPermProfileId='';
    switchSettingsTab(body,el.dataset.jump,true);
  });

  const engSel=main.querySelector('#set-eng-sel');
  if(engSel)engSel.onchange=()=>{
    store.settings.search=engSel.value;
    save();renderDesktop();
    toast(t('settings.actions.engineSwitched',{name:getActiveEngine().name}));
  };
  main.querySelectorAll('[data-eng-act]').forEach(sel=>sel.onchange=()=>{
    const id=sel.dataset.engAct,act=sel.value;
    if(act==='default'){
      store.settings.search=id;
      save();renderDesktop();refreshSettingsMain(body);
      toast(t('settings.actions.engineSwitched',{name:getActiveEngine().name}));
    }else if(act==='delete'){
      store.settings.customEngines=(store.settings.customEngines||[]).filter(x=>x.id!==id);
      if(store.settings.search===id)store.settings.search='bing';
      save();renderDesktop();refreshSettingsMain(body);
      toast(t('settings.actions.customEngineDeleted'));
    }
  });
  const addCustomEng=()=>{
    const nIn=main.querySelector('#set-eng-name'),uIn=main.querySelector('#set-eng-url');
    const name=(nIn?.value||'').trim(),raw=(uIn?.value||'').trim();
    if(!name||!raw){toast(t('settings.actions.fillEngineNameUrl'));return}
    let url=/^https?:\/\//i.test(raw)?raw:'https://'+raw;
    if(!url.includes('{q}'))url+=(url.includes('?')?'&q={q}':'?q={q}');
    store.settings.customEngines=Array.isArray(store.settings.customEngines)?store.settings.customEngines:[];
    const id='c'+Date.now();
    store.settings.customEngines.push({id,name,url});
    store.settings.search=id;
    save();renderDesktop();refreshSettingsMain(body);
    toast(t('settings.actions.customEngineAdded',{name}));
  };
  main.querySelector('#set-eng-addbtn')?.addEventListener('click',addCustomEng);
  main.querySelector('#set-eng-url')?.addEventListener('keydown',e=>{if(e.key==='Enter')addCustomEng()});
  main.querySelector('#set-open-lp')?.addEventListener('click',()=>showOverlay('launchpad'));
  main.querySelector('#set-open-hist')?.addEventListener('click',()=>openSystem('history'));

  if(window._panvoKbdRecCleanup){window._panvoKbdRecCleanup();window._panvoKbdRecCleanup=null;}
  main.querySelectorAll('.set-kbd[data-sc-id]').forEach(el=>el.onclick=()=>{
    if(window._panvoKbdRecCleanup){window._panvoKbdRecCleanup();window._panvoKbdRecCleanup=null;}
    const id=el.dataset.scId;
    const kbd=el.querySelector('kbd');
    const origTxt=kbd.textContent;
    el.classList.add('recording');
    kbd.textContent=t('settings.actions.pressShortcut');
    const onKey=e=>{
      if(!el.isConnected){stop();return}
      e.preventDefault();e.stopPropagation();
      if(e.key==='Escape'){stop();return}
      const accel=eventToAccel(e);
      if(!accel)return;
      const cur=Object.assign({},store.settings.shortcuts||{});
      const occ=checkShortcutOccupancy(id,accel,cur);
      if(occ){toast(t('settings.actions.cannotBindShortcut',{accel:formatAccelDisplay(accel),reason:occ.reason}));return}
      cur[id]=accel;
      store.settings.shortcuts=cur;
      save();
      el.classList.remove('conflict');
      stop(formatAccelDisplay(accel));
      toast(t('settings.actions.shortcutUpdated',{accel:formatAccelDisplay(accel)}));
    };
    const onClickOut=e=>{if(!el.isConnected||!el.contains(e.target))stop()};
    const stop=(newTxt)=>{
      removeEventListener('keydown',onKey,true);
      removeEventListener('pointerdown',onClickOut,true);
      el.classList.remove('recording');
      kbd.textContent=newTxt||origTxt;
      if(window._panvoKbdRecCleanup===stop)window._panvoKbdRecCleanup=null;
    };
    window._panvoKbdRecCleanup=stop;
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
        if(occ)issues.push(`${def?.[1]?t(def[1]):id}: ${occ.reason}`);
      });
      const st=main.querySelector('#set-kbd-status');
      if(issues.length){
        if(st)st.textContent=t('settings.actions.conflictsDetected',{count:issues.length});
        toast(t('settings.actions.conflictsFoundToast',{count:issues.length,first:issues[0]}));
      }else{
        if(st)st.textContent=t('settings.actions.noConflictsStatus',{count:SHORTCUT_DEFS.length});
        toast(t('settings.actions.noConflictsToast',{count:SHORTCUT_DEFS.length}));
      }
    }else if(kbdAct.value==='reset'){
      store.settings.shortcuts={};
      save();refreshSettingsMain(body);
      toast(t('settings.actions.shortcutsReset'));
    }
  };

  const stSel=main.querySelector('#set-startup');
  if(stSel)stSel.onchange=()=>{store.settings.startupBehavior=stSel.value;save();refreshSettingsMain(body)};
  const stWs=main.querySelector('#set-startup-ws');
  if(stWs)stWs.onchange=()=>{store.settings.startupWorkspaceId=stWs.value;save()};
  const winCloseSel=main.querySelector('#set-win-close-action');
  if(winCloseSel)winCloseSel.onchange=()=>{
    store.settings.winCloseAction=winCloseSel.value;
    save();
    toast(t(winCloseSel.value==='tray'?'settings.actions.winCloseTrayToast':winCloseSel.value==='quit'?'settings.actions.winCloseQuitToast':'settings.actions.winCloseAskToast'));
  };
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
  if(defMode)defMode.onchange=()=>{store.settings.defaultBrowseMode=defMode.value;save();toast(t('settings.actions.defaultModeUpdated'))};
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
        defBrTxt.textContent=t('settings.actions.isDefaultBrowser');
        if(defBrBtn)defBrBtn.style.display='none';
      }else{
        defBrTxt.textContent=t('settings.actions.notDefaultBrowser');
        if(defBrBtn){defBrBtn.style.display='';defBrBtn.textContent=t('settings.general.setAsDefault');defBrBtn.disabled=false;}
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
      const isWin=api?.platform==='win32';
      if(r?.ok){
        defBrTxt.textContent=t(r.openedSettings?'settings.actions.chooseInSysSettings':'settings.actions.confirmInSysDialog');
        toast(t(r.openedSettings?'settings.actions.openedWinDefaultApps':'settings.actions.requestedDefaultBrowser'));
        setTimeout(syncDefBr,800);
        setTimeout(syncDefBr,2200);
        setTimeout(syncDefBr,4500);
      }else toast(t(isWin?'settings.actions.manualDefaultWin':'settings.actions.manualDefaultMac'));
    };
  }
  const dlAct=main.querySelector('#set-dl-act');
  if(dlAct)dlAct.onchange=async()=>{
    if(dlAct.value==='pick'){
      const r=await api.pickDownloadDir().catch(()=>null);
      if(r?.ok&&r.dir){store.settings.downloadDir=r.dir;refreshSettingsMain(body);toast(t('settings.actions.downloadDirChanged',{dir:r.dir}))}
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
  const swMacSwipeNav=main.querySelector('#sw-mac-swipe-nav');
  if(swMacSwipeNav)swMacSwipeNav.onclick=()=>{
    store.settings.macSwipeNav=!(store.settings.macSwipeNav!==false);
    swMacSwipeNav.classList.toggle('on',store.settings.macSwipeNav);
    swMacSwipeNav.setAttribute('aria-checked',String(store.settings.macSwipeNav));
    save();
  };
  const openMacAxPrompt=()=>{
    if(typeof window.openSettingsSheet!=='function')return;
    window.openSettingsSheet({
      title:t('settings.general.macAxPromptTitle'),
      bodyHtml:`<div style="padding:2px 2px 6px;font-size:13px;line-height:1.6;color:var(--fg)">${esc(t('settings.general.macAxPromptBody'))}</div>`,
      footHtml:`<button type="button" class="btn sm" data-sheet-close>${esc(t('settings.general.macAxPromptLater'))}</button><button type="button" class="btn pri sm" id="sheet-ax-open">${esc(t('settings.general.macAxPromptOpen'))}</button>`,
      onMount:(modal,close)=>{
        modal.querySelector('#sheet-ax-open')?.addEventListener('click',async()=>{
          await api.requestSysPerm?.('accessibility').catch(()=>null);
          close();
          toast(t('settings.actions.openedOsSettings',{os:'macOS'}));
        });
      },
    });
  };
  const macAxBtn=main.querySelector('#btn-mac-ax-enable');
  const macAxSt=main.querySelector('#pst-mac-ax');
  if(macAxBtn||macAxSt){
    const syncMacAx=async()=>{
      if(macAxSt&&!macAxSt.isConnected)return;
      const p=await api.getSysPerms?.().catch(()=>null);
      if(macAxSt&&!macAxSt.isConnected)return;
      const granted=p?.accessibility==='granted';
      if(macAxSt){
        macAxSt.textContent=t(granted?'settings.actions.permGranted':'settings.actions.permNotEnabled');
        macAxSt.className='perm-st '+(granted?'ok':'warn');
      }
      if(macAxBtn){
        macAxBtn.textContent=t(granted?'settings.permissions.openSettings':'settings.general.macAxEnableBtn');
        macAxBtn.classList.toggle('pri',!granted);
      }
    };
    syncMacAx();
    const onMacAxFocus=()=>{
      if(macAxSt&&!macAxSt.isConnected){
        window.removeEventListener('focus',onMacAxFocus);
        return;
      }
      if(document.visibilityState!=='hidden')syncMacAx();
    };
    if(window._panvoMacAxFocusCleanup){window._panvoMacAxFocusCleanup();window._panvoMacAxFocusCleanup=null;}
    window.addEventListener('focus',onMacAxFocus);
    window._panvoMacAxFocusCleanup=()=>window.removeEventListener('focus',onMacAxFocus);
    if(macAxBtn)macAxBtn.onclick=async()=>{
      const p=await api.getSysPerms?.().catch(()=>null);
      if(p?.accessibility==='granted'){
        await api.requestSysPerm?.('accessibility').catch(()=>null);
        toast(t('settings.actions.openedOsSettings',{os:'macOS'}));
        return;
      }
      openMacAxPrompt();
    };
  }
  const macThreeSwipeSel=main.querySelector('#set-mac-three-swipe');
  if(macThreeSwipeSel)macThreeSwipeSel.onchange=async()=>{
    const val=macThreeSwipeSel.value||'switch-window';
    store.settings.macThreeFingerSwipe=val;
    save();
    if(val!=='off'&&api?.platform==='darwin'){
      const p=await api.getSysPerms?.().catch(()=>null);
      if(p&&p.accessibility==='denied')openMacAxPrompt();
    }
  };
  const langSel=main.querySelector('#set-lang');
  const langRestartRow=main.querySelector('#set-lang-restart-row');
  const langRelaunchBtn=main.querySelector('#set-lang-relaunch');
  if(langRelaunchBtn)langRelaunchBtn.onclick=()=>{api.relaunchApp?.();};
  if(langSel)langSel.onchange=async()=>{
    store.settings.language=langSel.value;
    applyUILanguage(body);
    const nextRestartRow=body.querySelector('#set-lang-restart-row');
    if(nextRestartRow)nextRestartRow.style.display='';
    await save();
    toast(t('settings.general.langSwitchedToast'));
  };
  const ffSel=main.querySelector('#set-font-family');
  if(ffSel)ffSel.onchange=()=>{store.settings.fontFamily=ffSel.value;save();toast(t('settings.actions.webFontUpdated'))};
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

  main.querySelectorAll('#theme-cards .theme-card').forEach(el=>el.onclick=(ev)=>{
    const mode=el.dataset.v;
    store.settings.theme=mode;
    el.parentElement.querySelectorAll('.theme-card').forEach(c=>c.classList.toggle('on',c===el));
    const nextDark=mode==='dark'?true:mode==='light'?false:window.matchMedia('(prefers-color-scheme: dark)').matches;
    applyThemeWithSweep(nextDark,ev||el,false,()=>save());
  });
  const wallAct=main.querySelector('#wall-act');
  if(wallAct)wallAct.onchange=async()=>{
    if(wallAct.value==='next'){
      store.settings.customWallpaper='';await save();await nextBingWallpaper();refreshSettingsMain(body);
    }else if(wallAct.value==='today'){
      store.settings.customWallpaper='';store.settings.bingIdx=0;await save();await loadBingWallpaper(0,true);refreshSettingsMain(body);toast(t('settings.actions.bingTodaySwitched'));
    }else if(wallAct.value==='local'){
      await pickLocalWallpaper();refreshSettingsMain(body);
    }
  };
  main.querySelectorAll('[data-panvo-wall]').forEach(el=>el.onclick=()=>{
    applyBuiltinWallpaper(el.dataset.panvoWall);
    refreshSettingsMain(body);
  });

  const range=main.querySelector('#dock-size');
  if(range)range.oninput=()=>{store.settings.dockSize=+range.value;applySettings();save()};
  main.querySelector('#set-open-widgets')?.addEventListener('click',()=>openWidgetManager());
  const deskAct=main.querySelector('#set-desk-act');
  if(deskAct)deskAct.onchange=()=>{
    const act=deskAct.value;
    if(act==='reset')confirmDlg(t('settings.actions.resetLayoutTitle'),t('settings.actions.resetLayoutConfirm'),()=>resetDesktopLayout());
    else if(act==='clear')confirmDlg(t('settings.actions.clearDesktopTitle'),t('settings.actions.clearDesktopConfirm'),()=>clearDesktop());
  };

  const pxTxt=main.querySelector('#proxy-status-txt'),pxBtn=main.querySelector('#btn-proxy-ref'),pxIn=main.querySelector('#in-customproxy');
  const syncPxUI=async(force)=>{
    if(!pxTxt)return;
    const st=await (force?api.refreshProxy():api.getProxyStatus()).catch(()=>null);
    if(st){
      const label=st.customProxy?t('settings.network.proxyManualPrefix',{proxy:st.effectiveProxy}):t('settings.network.proxySystemPrefix',{summary:st.summary});
      pxTxt.textContent=label;
      pxTxt.title=label;
    }
  };
  if(pxTxt)syncPxUI(false);
  if(pxBtn)pxBtn.onclick=async()=>{pxTxt.textContent=t('common.checking');await syncPxUI(true);toast(t('settings.actions.proxyRefreshed'))};
  main.querySelector('#btn-sys-net')?.addEventListener('click',async()=>{
    await api.requestSysPerm?.('networkProxy').catch(()=>{});
    toast(t('settings.actions.openedSysNetSettings',{os:api?.platform==='win32'?'Windows':'macOS'}));
  });
  if(pxIn)pxIn.onchange=async()=>{
    store.settings.customProxy=pxIn.value.trim();
    await save();await syncPxUI(true);
    toast(t(store.settings.customProxy?'settings.actions.customProxyApplied':'settings.actions.systemProxyRestored'));
  };
  const dnsSel=main.querySelector('#set-dns-mode');
  if(dnsSel)dnsSel.onchange=async()=>{
    store.settings.secureDnsMode=dnsSel.value;
    await save();
    refreshSettingsMain(body);
    const names={system:t('settings.network.dnsSystem'),alidns:t('settings.network.dnsAli'),dnspod:t('settings.network.dnsDnspod'),cloudflare:t('settings.network.dnsCloudflare'),custom:t('settings.network.dnsCustom')};
    toast(t('settings.actions.secureDnsSwitched',{name:names[dnsSel.value]||dnsSel.value}));
  };
  const dnsCustomIn=main.querySelector('#in-dns-custom');
  if(dnsCustomIn){
    const commitDnsCustom=async()=>{
      const val=dnsCustomIn.value.trim();
      if(val&&!/^https:\/\//i.test(val)){toast(t('settings.actions.customDohHttpsRequired'));return;}
      store.settings.secureDnsCustomUrl=val;
      await save();
      toast(t(val?'settings.actions.customDohApplied':'settings.actions.customDohCleared'));
    };
    dnsCustomIn.onchange=commitDnsCustom;
    dnsCustomIn.onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();commitDnsCustom();dnsCustomIn.blur();}};
  }
  const swHttps=main.querySelector('#sw-https-first');
  if(swHttps)swHttps.onclick=async()=>{
    store.settings.httpsFirst=!(store.settings.httpsFirst!==false);
    swHttps.classList.toggle('on',store.settings.httpsFirst);
    swHttps.setAttribute('aria-checked',String(store.settings.httpsFirst));
    await save();
    toast(t(store.settings.httpsFirst?'settings.actions.httpsFirstEnabled':'settings.actions.httpsFirstDisabled'));
  };

  const swSleep=main.querySelector('#sw-sleep');
  if(swSleep)swSleep.onclick=()=>{store.settings.tabSleepEnabled=!(store.settings.tabSleepEnabled!==false);swSleep.classList.toggle('on',store.settings.tabSleepEnabled);swSleep.setAttribute('aria-checked',String(store.settings.tabSleepEnabled));save()};
  const swMemSaver=main.querySelector('#sw-mem-saver');
  if(swMemSaver)swMemSaver.onclick=async()=>{
    store.settings.memorySaverMode=!store.settings.memorySaverMode;
    swMemSaver.classList.toggle('on',store.settings.memorySaverMode);
    swMemSaver.setAttribute('aria-checked',String(store.settings.memorySaverMode));
    await save();
    toast(t(store.settings.memorySaverMode?'settings.actions.memorySaverEnabled':'settings.actions.memorySaverDisabled'));
  };
  const sleepMin=main.querySelector('#set-sleep-min');
  if(sleepMin)sleepMin.onchange=()=>{store.settings.tabSleepMinutes=+sleepMin.value;save();toast(t('settings.actions.sleepMinutesSet',{minutes:sleepMin.value}))};
  const parseWl=()=>[...new Set(String(store.settings.tabSleepWhitelist||'').split(/[,\uFF0C\s]+/).map(x=>x.trim().toLowerCase()).filter(Boolean))];
  const saveWl=list=>{store.settings.tabSleepWhitelist=list.join(', ');save();refreshSettingsMain(body);};
  const sleepAddIn=main.querySelector('#in-sleep-add');
  const doAddWl=()=>{
    const raw=(sleepAddIn?.value||'').trim();if(!raw){toast(t('settings.actions.enterDomainOrUrl'));return;}
    const cur=parseWl();let added=0;
    raw.split(/[,\uFF0C\s]+/).map(x=>x.trim()).filter(Boolean).forEach(item=>{
      let h=item.toLowerCase();
      if(/^https?:\/\//i.test(h)){try{h=new URL(h).hostname.toLowerCase();}catch{}}
      else h=h.replace(/^\/+|\/.*$/g,'').replace(/:\d+$/,'');
      if(h&&!cur.includes(h)){cur.push(h);added++;}
    });
    if(!added){toast(t('settings.actions.domainExistsOrInvalid'));return;}
    saveWl(cur);toast(t('settings.actions.domainsAdded',{count:added}));
  };
  main.querySelector('#btn-sleep-add')?.addEventListener('click',doAddWl);
  sleepAddIn?.addEventListener('keydown',e=>{if(e.key==='Enter'){e.preventDefault();doAddWl();}});
  main.querySelector('#btn-sleep-mail-preset')?.addEventListener('click',()=>{
    const cur=parseWl();
    const presets=['qiye.163.com','163.com','126.com','yeah.net','exmail.qq.com','mail.google.com','outlook.live.com','outlook.office.com','mail.139.com'];
    let added=0;presets.forEach(d=>{if(!cur.includes(d)){cur.push(d);added++;}});
    if(!added){toast(t('settings.actions.mailPresetsAlreadyAdded'));return;}
    saveWl(cur);toast(t('settings.actions.mailPresetsAdded',{count:added}));
  });
  main.querySelectorAll('[data-rm-wl]').forEach(btn=>btn.onclick=()=>{
    const target=btn.dataset.rmWl;
    saveWl(parseWl().filter(x=>x!==target));
    toast(t('settings.actions.domainRemoved',{domain:target}));
  });
  const swPre=main.querySelector('#sw-preconnect');
  if(swPre)swPre.onclick=()=>{store.settings.perfPreconnect=!(store.settings.perfPreconnect!==false);swPre.classList.toggle('on',store.settings.perfPreconnect);swPre.setAttribute('aria-checked',String(store.settings.perfPreconnect));save()};
  main.querySelectorAll('[data-reset-sp]').forEach(btn=>btn.onclick=async()=>{
    const sk=btn.dataset.resetSp;
    store.sitePrefs=await api.deleteSitePref(sk);
    refreshSettingsMain(body);toast(t('settings.actions.sitePrefReset',{site:sk}));
  });
  main.querySelector('#btn-reset-all-sp')?.addEventListener('click',()=>confirmDlg(t('settings.actions.resetAllSitesTitle'),t('settings.actions.resetAllSitesConfirm'),async()=>{
    store.sitePrefs=await api.clearAllSitePrefs();
    refreshSettingsMain(body);toast(t('settings.actions.allSitePrefsReset'));
  }));
  const brCacheEl=main.querySelector('#br-cache-size');
  const fmtBrCache=b=>b>=1048576?(b/1048576).toFixed(1)+' MB':b>=1024?(b/1024).toFixed(1)+' KB':(b||0)+' B';
  const refreshBrCache=()=>{
    if(!brCacheEl||!brCacheEl.isConnected)return;
    api.listSiteData?.().then(d=>{if(d&&brCacheEl.isConnected)brCacheEl.textContent=fmtBrCache(d.cacheBytes||0);}).catch(()=>{});
  };
  refreshBrCache();
  main.querySelector('#btn-clear-cache')?.addEventListener('click',async()=>{
    const r=await api.clearHttpCache().catch(()=>null);
    toast(t(r?.ok?'settings.actions.cacheCleared':'settings.actions.cacheClearFailed'));
    refreshBrCache();
  });

  if(setTab==='extensions'&&!setSearchQuery.trim()){
    window.wireExtSettingsPane?.(main,body);
  }

  if(setTab==='ai'&&!setSearchQuery.trim()){
    window.wireMuseSettingsPane?.(main,body);
    window.wirePanvoAgentSettings?.(main,body,switchSettingsTab);
    const agEntrySt=main.querySelector('#ag-entry-status');
    if(window._panvoAiEntryCfgUnsub){try{window._panvoAiEntryCfgUnsub();}catch{}window._panvoAiEntryCfgUnsub=null;}
    if(agEntrySt){
      const syncAgEntrySt=()=>{
        api.agentGetConfig?.().then(r=>{
          if(!agEntrySt.isConnected||!r?.ok)return;
          const cfg=r.config||{};
          const ready=Boolean(cfg.hasApiKey||cfg.keyRequired===false);
          agEntrySt.textContent=ready?t('agent.statusConnected',{model:cfg.model||''}):t('agent.statusUnconfiguredShort');
          agEntrySt.style.color=ready?'var(--ok)':'';
        }).catch(()=>{});
      };
      syncAgEntrySt();
      if(typeof api.onAgentConfigUpdated==='function'){
        window._panvoAiEntryCfgUnsub=api.onAgentConfigUpdated(()=>{
          if(!agEntrySt.isConnected){
            try{window._panvoAiEntryCfgUnsub?.();}catch{}
            window._panvoAiEntryCfgUnsub=null;
            return;
          }
          syncAgEntrySt();
        });
      }
    }
    let lastMcpState=null;
    const buildStdioCfg=(st,tok,srvName)=>JSON.stringify({
      mcpServers:{
        [srvName||'panvo']:{
          command:st.nodePath||'node',
          args:[st.bridgePath,'--port',String(st.port)],
          env:{
            ...(st.nodePath?{ELECTRON_RUN_AS_NODE:'1'}:{}),
            PANVO_MCP_TOKEN:tok||st.token,
          },
        },
      },
    },null,2);
    const buildHttpCfg=(st,tok,srvName)=>JSON.stringify({
      mcpServers:{
        [srvName||'panvo']:{
          url:st.endpoint,
          headers:{Authorization:'Bearer '+(tok||st.token)},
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
      if(store?.settings)store.settings.mcp={...(store.settings.mcp||{}),enabled:!!st.enabled,allowEval:!!st.allowEval,confirmDangerousActions:st.confirmDangerousActions!==false,port:st.configuredPort||st.port||19527,idleCloseMin:st.idleCloseMin,defaultWindowLocation:st.defaultWindowLocation||'desktop',token:st.token,aiDownloadDir:st.aiDownloadDir||''};
      const enEl=main.querySelector('#mcp-enable'),stEl=main.querySelector('#mcp-status-val'),mcpEntryEl=main.querySelector('#mcp-entry-status');
      const tokEl=main.querySelector('#mcp-token-txt'),dlEl=main.querySelector('#mcp-dl-dir');
      const cntEl=main.querySelector('#mcp-ai-cnt'),cliCntEl=main.querySelector('#mcp-clients-cnt'),winsEl=main.querySelector('#mcp-ai-wins'),idleEl=main.querySelector('#mcp-idle-close'),locEl=main.querySelector('#mcp-default-location');
      if(enEl){enEl.classList.toggle('on',!!st.enabled);enEl.setAttribute('aria-checked',String(!!st.enabled));}
      if(dlEl)dlEl.textContent=st.aiDownloadDir||st.defaultDownloadDir||'~/Downloads/Panvo-AI';
      if(idleEl){idleEl.value=String(st.idleCloseMin??10);idleEl._gsSync?.();}
      if(locEl){locEl.value=(st.defaultWindowLocation==='drawer'||st.defaultWindowLocation==='normal')?st.defaultWindowLocation:'desktop';locEl._gsSync?.();}
      if(stEl){
        if(st.lastError)stEl.innerHTML=`<span style="color:var(--err)">${esc(st.lastError)}</span>`;
        else if(st.running)stEl.innerHTML=`<span style="color:var(--ok)">${esc(t('settings.actions.mcpRunning'))}</span>`;
        else stEl.textContent=t('settings.actions.mcpStopped');
      }
      if(mcpEntryEl){
        if(st.lastError)mcpEntryEl.innerHTML=`<span style="color:var(--err)">${esc(st.lastError)}</span>`;
        else if(st.running)mcpEntryEl.innerHTML=`<span style="color:var(--ok)">${esc(t('settings.actions.mcpRunning'))}</span>`;
        else mcpEntryEl.textContent=t('settings.actions.mcpStopped');
      }
      if(tokEl)tokEl.textContent=st.token?t('settings.ai.tokenGenerated'):'—';
      updateCfgCode();
      const clients=st.clients||[];
      if(cliCntEl)cliCntEl.textContent=t('settings.actions.countUnit',{count:clients.length});
      const cliBox=main.querySelector('#mcp-clients-list');
      if(cliBox){
        const allScopes=[['read',t('settings.actions.scopeRead')],['interact',t('settings.actions.scopeInteract')],['network',t('settings.actions.scopeNetwork')],['downloads',t('settings.actions.scopeDownloads')],['eval',t('settings.actions.scopeEval')],['admin',t('settings.actions.scopeAdmin')]];
        cliBox.innerHTML=clients.length?clients.map(c=>`
          <div class="ai-client-row">
            <div class="ai-client-head">
              <div class="ai-client-meta">
                <span class="ai-client-dot" style="background:${esc(c.color||'#06b6d4')}"></span>
                <span class="ai-client-name" title="${esc(c.name)}">${esc(c.name)}</span>
                <span class="perm-st ${c.enabled===false?'err':'ok'}">${esc(t(c.enabled===false?'settings.actions.statusDisabled':'settings.actions.statusEnabled'))}</span>
              </div>
              <span class="ai-client-part" title="${esc(c.partition||'')}">${esc(c.partition||'')}</span>
            </div>
            <div class="ai-scope-pills compact">
              ${allScopes.map(([sc,lbl])=>`<label class="ai-scope-pill"><input type="checkbox" data-cli-scope="${esc(c.id)}" value="${sc}" ${(c.scopes||[]).includes(sc)?'checked':''}><i></i>${esc(lbl)}</label>`).join('')}
            </div>
            <div class="ai-client-acts">
              <button class="btn sm" data-cli-tok="${esc(c.id)}">${esc(t('settings.actions.copyToken'))}</button>
              <button class="btn sm" data-cli-copy="${esc(c.id)}">${esc(t('settings.actions.copyConfig'))}</button>
              <button class="btn sm" data-cli-toggle="${esc(c.id)}">${esc(t(c.enabled===false?'settings.actions.enable':'settings.actions.disable'))}</button>
              <button class="btn sm" data-cli-clear="${esc(c.partition||'')}">${esc(t('settings.actions.clearCache'))}</button>
              <button class="btn danger sm btn-del" data-cli-del="${esc(c.id)}">${esc(t('common.delete'))}</button>
            </div>
          </div>`).join(''):`<div style="font-size:12px;color:var(--muted);padding:4px 2px">${esc(t('settings.actions.noDedicatedTokens'))}</div>`;
        cliBox.querySelectorAll('[data-cli-tok]').forEach(btn=>btn.onclick=()=>{
          const c=clients.find(x=>x.id===btn.dataset.cliTok);if(!c)return;
          api.copyText(c.token);toast(t('settings.actions.copiedClientToken',{name:c.name}));
        });
        cliBox.querySelectorAll('[data-cli-copy]').forEach(btn=>btn.onclick=()=>{
          const c=clients.find(x=>x.id===btn.dataset.cliCopy);if(!c)return;
          const cfg=mcpCfgMode==='http'?buildHttpCfg(st,c.token,'panvo-'+c.slug):buildStdioCfg(st,c.token,'panvo-'+c.slug);
          api.copyText(cfg);toast(t('settings.actions.copiedClientCfg',{name:c.name}));
        });
        cliBox.querySelectorAll('[data-cli-scope]').forEach(chk=>chk.onchange=async()=>{
          const cid=chk.dataset.cliScope;
          const scopes=[...cliBox.querySelectorAll(`[data-cli-scope="${CSS.escape(cid)}"]:checked`)].map(x=>x.value);
          if(!scopes.length){chk.checked=true;toast(t('settings.actions.keepOneScope'));return}
          const r=await api.mcpUpdateClient(cid,{scopes}).catch(err=>{api.reportRendererError?.({scope:'settings:mcpUpdateClient',message:String(err?.message||err)});return null;});
          if(r?.ok&&r.status){renderMcpStatus(r.status);toast(t('settings.actions.tokenScopesUpdated'));}
          else{chk.checked=!chk.checked;toast(r?.error||t('settings.actions.saveFailed'));}
        });
        cliBox.querySelectorAll('[data-cli-toggle]').forEach(btn=>btn.onclick=async()=>{
          const c=clients.find(x=>x.id===btn.dataset.cliToggle);if(!c)return;
          const r=await api.mcpUpdateClient(c.id,{enabled:c.enabled===false}).catch(err=>{api.reportRendererError?.({scope:'settings:mcpToggleClient',message:String(err?.message||err)});return null;});
          if(r?.ok&&r.status){renderMcpStatus(r.status);toast(t(c.enabled===false?'settings.actions.clientEnabled':'settings.actions.clientDisabled',{name:c.name}));}
          else toast(r?.error||t('settings.actions.saveFailed'));
        });
        cliBox.querySelectorAll('[data-cli-clear]').forEach(btn=>btn.onclick=()=>confirmDlg(t('settings.actions.clearClientContainerTitle'),t('settings.actions.clearClientContainerConfirm'),async()=>{
          const r=await api.mcpClearData(btn.dataset.cliClear).catch(err=>{api.reportRendererError?.({scope:'settings:mcpClearClientData',message:String(err?.message||err)});return null;});
          toast(t(r?.ok?'settings.actions.containerCleared':'settings.actions.clearFailed'));
        }));
        cliBox.querySelectorAll('[data-cli-del]').forEach(btn=>btn.onclick=()=>confirmDlg(t('settings.actions.deleteClientTitle'),t('settings.actions.deleteClientConfirm'),async()=>{
          const r=await api.mcpDeleteClient(btn.dataset.cliDel).catch(err=>{api.reportRendererError?.({scope:'settings:mcpDeleteClient',message:String(err?.message||err)});return null;});
          if(r?.ok&&r.status){renderMcpStatus(r.status);toast(t('settings.actions.clientDeleted'));}
          else toast(r?.error||t('settings.actions.clearFailed'));
        }));
      }
      const list=st.aiWindows||[];
      if(cntEl)cntEl.textContent=t('settings.actions.countUnit',{count:list.length});
      if(winsEl){
        winsEl.innerHTML=list.length?list.map(w=>`
          <div class="setrow">
            <div class="set-lbl-col" style="min-width:0;flex:1">
              <span class="set-lbl">#${w.winId}${w.alias?' ['+esc(w.alias)+']':''} · ${esc(w.title||t('settings.actions.aiCoopWindowFallback'))}</span>
              <span class="set-sub">${esc(t('settings.actions.ownerPrefix',{owner:w.ownerClientName||t('settings.actions.ownerUnlocked')}))}${w.partition?' · '+esc(w.partition):''}</span>
            </div>
            <div class="set-ctl">
              ${w.pendingTakeover?`<span class="perm-st warn">${esc(t('settings.actions.pendingTakeover'))}</span>`:''}
              ${w.recording?`<span class="perm-st err">${esc(t('settings.actions.recording'))}</span>`:''}
              <select class="set-sel" data-ai-act="${w.winId}" data-gs-action="1">
                <option value="">${esc(t('settings.actions.windowActionsPlaceholder'))}</option>
                <option value="focus">${esc(t('settings.actions.focusTakeover'))}</option>
                ${w.ownerClientId?`<option value="release">${esc(t('settings.actions.releaseOwnerLock'))}</option>`:''}
                <option value="close">${esc(t('settings.actions.closeWindow'))}</option>
              </select>
            </div>
          </div>`).join(''):`<div class="setrow" style="color:var(--muted)">${esc(t('settings.actions.noActiveAiWindows'))}</div>`;
        upgradeGlassSelects(winsEl);
        upgradeSettingsPills(winsEl);
        winsEl.querySelectorAll('[data-ai-act]').forEach(sel=>sel.onchange=async()=>{
          const wid=Number(sel.dataset.aiAct);
          if(sel.value==='focus'){
            await api.mcpFocusAiWin(wid);
            toast(t('settings.actions.focusedAiWindow'));
          }else if(sel.value==='release'){
            const r=await api.mcpReleaseOwner(wid).catch(()=>null);
            toast(t(r?.ok?'settings.actions.releasedOwnerLock':'settings.actions.releaseFailed'));
            const next=await api.mcpStatus().catch(()=>null);if(next)renderMcpStatus(next);
          }else if(sel.value==='close'){
            await api.mcpCloseAiWin(wid);
            const next=await api.mcpStatus().catch(()=>null);if(next)renderMcpStatus(next);
          }
        });
      }
    };
    api.mcpStatus?.().then(st=>{if(st&&main.isConnected)renderMcpStatus(st)}).catch(()=>{});
    window._mcpAiPaneLiveRefresh=()=>{
      if(!main.isConnected)return;
      if(!main.querySelector('#mcp-ai-cnt')&&!main.querySelector('#mcp-ai-wins')&&!main.querySelector('#mcp-entry-status'))return;
      clearTimeout(window._mcpAiPaneLiveTimer);
      window._mcpAiPaneLiveTimer=setTimeout(()=>{
        if(!main.isConnected)return;
        api.mcpStatus?.().then(st=>{if(st&&main.isConnected)renderMcpStatus(st);}).catch(()=>{});
      },180);
    };
    if(!window._mcpAiPaneEventWired){
      window._mcpAiPaneEventWired=true;
      api.onMcpEvent?.(d=>{
        if(!d||!d.type)return;
        if(d.type==='ai-window-opened'||d.type==='ai-window-closed'||d.type==='ai-window-updated'||d.type==='ai-window-location'||d.type==='ai-window-mode'||d.type==='takeover-requested'||d.type==='takeover-resolved'){
          window._mcpAiPaneLiveRefresh?.();
        }
      });
    }
    const enSw=main.querySelector('#mcp-enable');
    if(enSw)enSw.onclick=async()=>{
      const next=!enSw.classList.contains('on');
      enSw.classList.toggle('on',next);enSw.setAttribute('aria-checked',String(next));
      const st=await api.mcpUpdate({enabled:next}).catch(()=>null);
      if(st)renderMcpStatus(st);
      toast(t(next?'settings.actions.mcpEnabledToast':'settings.actions.mcpStoppedToast'));
    };
    main.querySelector('#mcp-btn-details')?.addEventListener('click',()=>{
      const st=lastMcpState;
      if(!st)return;
      const cfgText=mcpCfgMode==='http'?buildHttpCfg(st):buildStdioCfg(st);
      window.openSettingsSheet({
        title:t('settings.ai.connDetailsTitle'),
        bodyHtml:`<div class="setgroup">
          <div class="setrow">
            <span class="set-lbl">${esc(t('settings.ai.endpointLabel'))}</span><div class="sp"></div>
            <div class="set-ctl">
              <span class="set-val" style="font-family:ui-monospace,SFMono-Regular,Menlo,monospace;user-select:text">${esc(st.endpoint||'—')}</span>
              <button type="button" class="btn sm" id="sheet-mcp-copy-ep">${esc(t('settings.ai.copyEndpoint'))}</button>
            </div>
          </div>
          <div class="setrow">
            <span class="set-lbl">${esc(t('settings.ai.protocol'))}</span><div class="sp"></div>
            <div class="set-ctl">
              <select class="set-sel" id="sheet-mcp-mode">
                <option value="stdio"${mcpCfgMode==='stdio'?' selected':''}>${esc(t('settings.ai.protocolStdio'))}</option>
                <option value="http"${mcpCfgMode==='http'?' selected':''}>${esc(t('settings.ai.protocolHttp'))}</option>
              </select>
            </div>
          </div>
          <div style="padding:10px 15px 12px">
            <pre class="mcp-code" id="sheet-mcp-json">${esc(cfgText)}</pre>
          </div>
        </div>`,
        footHtml:`<button type="button" class="btn pri sm" id="sheet-mcp-copy-cfg">${esc(t('settings.ai.copyConfigBtn'))}</button>`,
        onMount:(modal)=>{
          modal.querySelector('#sheet-mcp-copy-ep')?.addEventListener('click',()=>{
            if(!st.endpoint)return;
            api.copyText(st.endpoint);
            toast(t('settings.ai.endpointCopied'));
          });
          const modeSel=modal.querySelector('#sheet-mcp-mode');
          const jsonPre=modal.querySelector('#sheet-mcp-json');
          if(modeSel)modeSel.onchange=()=>{
            mcpCfgMode=modeSel.value;
            if(jsonPre)jsonPre.textContent=mcpCfgMode==='http'?buildHttpCfg(st):buildStdioCfg(st);
          };
          modal.querySelector('#sheet-mcp-copy-cfg')?.addEventListener('click',()=>{
            api.copyText(mcpCfgMode==='http'?buildHttpCfg(st):buildStdioCfg(st));
            toast(t(mcpCfgMode==='http'?'settings.actions.copiedHttpCfg':'settings.actions.copiedStdioCfg'));
          });
        },
      });
    });
    main.querySelector('#mcp-btn-adv')?.addEventListener('click',()=>{
      const curPort=lastMcpState?.configuredPort||lastMcpState?.port||19527;
      window.openSettingsSheet({
        title:t('settings.ai.advancedTitle'),
        bodyHtml:`<div class="setgroup">
          <div class="setrow">
            <span class="set-lbl">${esc(t('settings.ai.listenPort'))}</span><div class="sp"></div>
            <div class="set-ctl">
              <input class="set-in" id="sheet-mcp-port" type="number" min="1024" max="65535" value="${esc(String(curPort))}" style="width:120px;text-align:center">
            </div>
          </div>
        </div>`,
        footHtml:`<button type="button" class="btn pri sm" id="sheet-mcp-port-save">${esc(t('settings.ai.applyPortBtn'))}</button>`,
        onMount:(modal,close)=>{
          const savePort=async()=>{
            const p=Number(modal.querySelector('#sheet-mcp-port')?.value);
            if(!Number.isInteger(p)||p<1024||p>65535){toast(t('settings.actions.invalidPort'));return;}
            const st=await api.mcpUpdate({port:p}).catch(err=>{api.reportRendererError?.({scope:'settings:mcpPort',message:String(err?.message||err)});return null;});
            if(st){renderMcpStatus(st);toast(st.lastError?st.lastError:t('settings.actions.mcpPortUpdated',{port:p}));if(!st.lastError)close();}
            else toast(t('settings.actions.saveFailed'));
          };
          modal.querySelector('#sheet-mcp-port-save')?.addEventListener('click',savePort);
          modal.querySelector('#sheet-mcp-port')?.addEventListener('keydown',ev=>{if(ev.key==='Enter'){ev.preventDefault();savePort();}});
        },
      });
    });
    main.querySelector('#mcp-btn-token')?.addEventListener('click',()=>{
      let revealed=false;
      const maskToken=tok=>tok?`${tok.slice(0,6)}••••••••••••${tok.slice(-4)}`:'—';
      window.openSettingsSheet({
        title:t('settings.ai.tokenSheetTitle'),
        bodyHtml:`<div class="setgroup">
          <div class="setrow">
            <span class="set-lbl">${esc(t('settings.ai.masterToken'))}</span><div class="sp"></div>
            <div class="set-ctl">
              <span class="set-val" id="sheet-tok-val" style="font-family:ui-monospace,SFMono-Regular,Menlo,monospace;user-select:text;max-width:260px">${esc(maskToken(lastMcpState?.token))}</span>
              <button type="button" class="btn sm" id="sheet-tok-toggle">${esc(t('settings.ai.revealToken'))}</button>
            </div>
          </div>
        </div>`,
        footHtml:`<button type="button" class="btn danger sm" id="sheet-tok-regen">${esc(t('settings.ai.regenToken'))}</button><button type="button" class="btn pri sm" id="sheet-tok-copy">${esc(t('settings.ai.copyToken'))}</button>`,
        onMount:(modal)=>{
          const valEl=modal.querySelector('#sheet-tok-val');
          const togBtn=modal.querySelector('#sheet-tok-toggle');
          const syncTok=()=>{
            const tok=lastMcpState?.token||'';
            if(valEl)valEl.textContent=revealed?(tok||'—'):maskToken(tok);
            if(togBtn)togBtn.textContent=t(revealed?'settings.ai.hideToken':'settings.ai.revealToken');
          };
          togBtn?.addEventListener('click',()=>{revealed=!revealed;syncTok();});
          modal.querySelector('#sheet-tok-copy')?.addEventListener('click',()=>{
            if(!lastMcpState?.token)return;
            api.copyText(lastMcpState.token);toast(t('settings.actions.copiedBearerToken'));
          });
          modal.querySelector('#sheet-tok-regen')?.addEventListener('click',()=>{
            confirmDlg(t('settings.actions.regenTokenTitle'),t('settings.actions.regenTokenConfirm'),async()=>{
              const st=await api.mcpRegenToken().catch(err=>{api.reportRendererError?.({scope:'settings:mcpRegenToken',message:String(err?.message||err)});return null;});
              if(st){renderMcpStatus(st);syncTok();toast(t('settings.actions.newTokenGenerated'));}
              else toast(t('settings.actions.saveFailed'));
            });
          });
        },
      });
    });
    const extMcpListEl=main.querySelector('#ext-mcp-list');
    let extMcpServersCache=[];
    let extMcpLocalExecEnabled=false;
    const renderExtMcpList=(servers=[],localExecOn=extMcpLocalExecEnabled)=>{
      extMcpServersCache=Array.isArray(servers)?servers:[];
      extMcpLocalExecEnabled=Boolean(localExecOn);
      if(!extMcpListEl)return;
      if(!extMcpServersCache.length){
        extMcpListEl.innerHTML=`<div class="setrow ext-mcp-empty"><span class="set-sub">${esc(t('settings.ai.extMcpEmpty'))}</span></div>`;
        return;
      }
      extMcpListEl.innerHTML=extMcpServersCache.map(sv=>{
        const isStdio=sv.transport==='stdio';
        const badge=isStdio?t('settings.ai.extMcpStdioBadge'):t('settings.ai.extMcpHttpBadge');
        const targetText=isStdio?`${sv.command||''}${sv.args?.length?' '+sv.args.join(' '):''}`:(sv.url||'');
        const stCls=sv.lastTestOk===true?'ok':(sv.lastTestOk===false?'err':'sys');
        const stTxt=sv.lastTestOk===true
          ?t('settings.ai.extMcpToolsCount',{count:sv.lastToolCount||0})
          :(sv.lastTestOk===false
            ?t('settings.ai.extMcpTestFailed',{error:(sv.lastError||'').slice(0,28)})
            :t('settings.ai.extMcpUntested'));
        const stTitle=sv.lastTestOk===false?(sv.lastError||''):stTxt;
        const warnLine=(isStdio&&!extMcpLocalExecEnabled)
          ?`<span class="set-sub ext-mcp-warn-inline">${esc(t('settings.ai.extMcpStdioDisabledWarn'))}</span>`
          :'';
        return `<div class="setrow ext-mcp-row" data-ext-mcp-row="${esc(sv.id)}">
          <div class="set-lbl-col ext-mcp-meta">
            <div class="ext-mcp-head">
              <span class="set-lbl" title="${esc(sv.name||sv.id)}">${esc(sv.name||sv.id)}</span>
              <span class="ext-mcp-tag">${esc(badge)}</span>
              <span class="ext-mcp-st ${stCls}" data-ext-mcp-st="${esc(sv.id)}" title="${esc(stTitle)}">${esc(stTxt)}</span>
            </div>
            ${sv.description?`<span class="set-sub ext-mcp-desc" title="${esc(sv.description)}">${esc(sv.description)}</span>`:''}
            <span class="set-sub ext-mcp-target" title="${esc(targetText)}">${esc(targetText)}</span>
            ${warnLine}
          </div>
          <div class="set-ctl">
            <select class="set-sel" data-ext-mcp-perm="${esc(sv.id)}">
              <option value="ask"${sv.permission==='ask'?' selected':''}>${esc(t('settings.ai.extMcpPermAsk'))}</option>
              <option value="allow"${sv.permission==='allow'?' selected':''}>${esc(t('settings.ai.extMcpPermAllow'))}</option>
              <option value="deny"${sv.permission==='deny'?' selected':''}>${esc(t('settings.ai.extMcpPermDeny'))}</option>
            </select>
            <select class="set-sel" data-ext-mcp-act="${esc(sv.id)}" data-gs-action="1">
              <option value="">${esc(t('settings.general.actionPlaceholder'))}</option>
              <option value="test">${esc(t('settings.ai.extMcpTestBtn'))}</option>
              <option value="edit">${esc(t('settings.ai.extMcpEditBtn'))}</option>
              <option value="delete">${esc(t('settings.ai.extMcpDeleteBtn'))}</option>
            </select>
            <div class="gswitch${sv.enabled!==false?' on':''}" data-ext-mcp-tog="${esc(sv.id)}" role="switch" aria-checked="${sv.enabled!==false?'true':'false'}"><i></i></div>
          </div>
        </div>`;
      }).join('');
      upgradeGlassSelects(extMcpListEl);
      upgradeSettingsPills(extMcpListEl);
      extMcpListEl.querySelectorAll('[data-ext-mcp-tog]').forEach(sw=>{
        sw.onclick=async()=>{
          const id=sw.dataset.extMcpTog;
          const next=!sw.classList.contains('on');
          const sv=extMcpServersCache.find(x=>x.id===id);
          const r=await api.agentExtMcpToggle?.(id,next).catch(()=>null);
          if(r?.ok){
            renderExtMcpList(r.servers,extMcpLocalExecEnabled);
            toast(t(next?'settings.ai.extMcpToggleOn':'settings.ai.extMcpToggleOff',{name:sv?.name||id}));
          }else toast(r?.error||t('settings.actions.saveFailed'));
        };
      });
      extMcpListEl.querySelectorAll('[data-ext-mcp-perm]').forEach(sel=>{
        sel.onchange=async()=>{
          const id=sel.dataset.extMcpPerm;
          const r=await api.agentExtMcpPermission?.(id,sel.value).catch(()=>null);
          if(r?.ok){renderExtMcpList(r.servers,extMcpLocalExecEnabled);toast(t('settings.ai.extMcpPermUpdated'));}
          else toast(r?.error||t('settings.actions.saveFailed'));
        };
      });
      extMcpListEl.querySelectorAll('[data-ext-mcp-act]').forEach(sel=>{
        sel.onchange=async()=>{
          const id=sel.dataset.extMcpAct;
          const act=sel.value;
          const sv=extMcpServersCache.find(x=>x.id===id);
          if(act==='test'){
            const stEl=extMcpListEl.querySelector(`[data-ext-mcp-st="${CSS.escape(id)}"]`);
            if(stEl){stEl.className='ext-mcp-st sys';stEl.textContent=t('settings.ai.extMcpTesting');}
            const r=await api.agentExtMcpTest?.(id).catch(err=>({ok:false,error:String(err?.message||err)}));
            if(r?.servers)renderExtMcpList(r.servers,extMcpLocalExecEnabled);
            if(r?.ok)toast(t('settings.ai.extMcpTestOk',{count:r.toolCount||0}));
            else toast(t('settings.ai.extMcpTestFailed',{error:r?.error||'error'}));
          }else if(act==='edit'){
            if(sv)openExtMcpEditor(sv);
          }else if(act==='delete'){
            confirmDlg(t('settings.ai.extMcpDeleteTitle'),t('settings.ai.extMcpDeleteConfirm',{name:sv?.name||id}),async()=>{
              const r=await api.agentExtMcpDelete?.(id).catch(()=>null);
              if(r?.ok){renderExtMcpList(r.servers,extMcpLocalExecEnabled);toast(t('settings.ai.extMcpDeletedToast'));}
              else toast(r?.error||t('settings.actions.saveFailed'));
            });
          }
        };
      });
    };
    const openExtMcpEditor=(existing=null)=>{
      const isEdit=Boolean(existing);
      const initTransport=existing?.transport||'http';
      const initHeadersObj={...(existing?.headers||{})};
      for(const k of Object.keys(existing?.headerHints||{}))initHeadersObj[k]='__UNCHANGED__';
      const initEnvObj={...(existing?.env||{})};
      for(const k of Object.keys(existing?.envHints||{}))initEnvObj[k]='__UNCHANGED__';
      window.openSettingsSheet({
        title:t(isEdit?'settings.ai.extMcpEditTitle':'settings.ai.extMcpAddTitle'),
        bodyHtml:`<div class="ext-mcp-form">
          <div class="ext-mcp-field">
            <label class="ext-mcp-field-lbl" for="em-name">${esc(t('settings.ai.extMcpFieldName'))}</label>
            <input class="set-sheet-in" id="em-name" autocomplete="off" spellcheck="false" value="${esc(existing?.name||'')}">
          </div>
          <div class="ext-mcp-field">
            <label class="ext-mcp-field-lbl" for="em-desc">${esc(t('settings.ai.extMcpFieldDesc'))}</label>
            <input class="set-sheet-in" id="em-desc" autocomplete="off" value="${esc(existing?.description||'')}">
          </div>
          <div class="setgroup ext-mcp-sheet-grp">
            <div class="setrow">
              <span class="set-lbl">${esc(t('settings.ai.extMcpFieldTransport'))}</span><div class="sp"></div>
              <div class="set-ctl">
                <select class="set-sel" id="em-transport">
                  <option value="http"${initTransport==='http'?' selected':''}>${esc(t('settings.ai.extMcpHttpBadge'))}</option>
                  <option value="stdio"${initTransport==='stdio'?' selected':''}>${esc(t('settings.ai.extMcpStdioBadge'))}</option>
                </select>
              </div>
            </div>
            <div class="setrow">
              <span class="set-lbl">${esc(t('settings.ai.extMcpFieldPermission'))}</span><div class="sp"></div>
              <div class="set-ctl">
                <select class="set-sel" id="em-perm">
                  <option value="ask"${(existing?.permission||'ask')==='ask'?' selected':''}>${esc(t('settings.ai.extMcpPermAsk'))}</option>
                  <option value="allow"${existing?.permission==='allow'?' selected':''}>${esc(t('settings.ai.extMcpPermAllow'))}</option>
                  <option value="deny"${existing?.permission==='deny'?' selected':''}>${esc(t('settings.ai.extMcpPermDeny'))}</option>
                </select>
              </div>
            </div>
          </div>
          <div id="em-http-box" class="ext-mcp-form" style="${initTransport==='http'?'':'display:none'}">
            <div class="ext-mcp-field">
              <label class="ext-mcp-field-lbl" for="em-url">${esc(t('settings.ai.extMcpFieldUrl'))}</label>
              <input class="set-sheet-in" id="em-url" autocomplete="off" spellcheck="false" placeholder="https://..." value="${esc(existing?.url||'')}">
            </div>
            <div class="ext-mcp-field">
              <label class="ext-mcp-field-lbl" for="em-headers">${esc(t('settings.ai.extMcpFieldHeaders'))}</label>
              <textarea id="em-headers" class="ext-mcp-code-ta" rows="3" spellcheck="false" placeholder='{"Authorization": "Bearer ..."}'>${esc(Object.keys(initHeadersObj).length?JSON.stringify(initHeadersObj,null,2):'')}</textarea>
            </div>
          </div>
          <div id="em-stdio-box" class="ext-mcp-form" style="${initTransport==='stdio'?'':'display:none'}">
            <div class="ext-mcp-notice">${esc(t('settings.ai.extMcpStdioRisk'))}</div>
            <div class="ext-mcp-field">
              <label class="ext-mcp-field-lbl" for="em-cmd">${esc(t('settings.ai.extMcpFieldCommand'))}</label>
              <input class="set-sheet-in" id="em-cmd" autocomplete="off" spellcheck="false" placeholder="npx" value="${esc(existing?.command||'')}">
            </div>
            <div class="ext-mcp-field">
              <label class="ext-mcp-field-lbl" for="em-args">${esc(t('settings.ai.extMcpFieldArgs'))}</label>
              <textarea id="em-args" class="ext-mcp-code-ta" rows="2" spellcheck="false">${esc((existing?.args||[]).join('\n'))}</textarea>
            </div>
            <div class="ext-mcp-field">
              <label class="ext-mcp-field-lbl" for="em-env">${esc(t('settings.ai.extMcpFieldEnv'))}</label>
              <textarea id="em-env" class="ext-mcp-code-ta" rows="3" spellcheck="false" placeholder='{"API_KEY": "..."}'>${esc(Object.keys(initEnvObj).length?JSON.stringify(initEnvObj,null,2):'')}</textarea>
            </div>
          </div>
        </div>`,
        footHtml:`<button type="button" class="btn ghost" data-sheet-close>${esc(t('common.cancel'))}</button><button type="button" class="btn pri" id="em-save-btn">${esc(t('settings.ai.extMcpSaveBtn'))}</button>`,
        onMount:(modal,close)=>{
          modal.classList.add('ext-mcp-sheet');
          const trSel=modal.querySelector('#em-transport');
          const httpBox=modal.querySelector('#em-http-box');
          const stdioBox=modal.querySelector('#em-stdio-box');
          if(trSel)trSel.onchange=()=>{
            const isS=trSel.value==='stdio';
            if(httpBox)httpBox.style.display=isS?'none':'';
            if(stdioBox)stdioBox.style.display=isS?'':'none';
          };
          modal.querySelector('#em-save-btn')?.addEventListener('click',async()=>{
            const transport=trSel?.value==='stdio'?'stdio':'http';
            const parseOptJson=(raw)=>{
              const s=String(raw||'').trim();
              if(!s)return {ok:true,val:{}};
              try{return {ok:true,val:JSON.parse(s)};}catch{return {ok:false};}
            };
            const hdrParsed=parseOptJson(modal.querySelector('#em-headers')?.value);
            const envParsed=parseOptJson(modal.querySelector('#em-env')?.value);
            if(!hdrParsed.ok||!envParsed.ok){toast(t('settings.ai.extMcpInvalidJson'));return;}
            const rawArgs=String(modal.querySelector('#em-args')?.value||'').trim();
            const args=rawArgs?(rawArgs.includes('\n')?rawArgs.split(/\r?\n/).map(x=>x.trim()).filter(Boolean):rawArgs.split(/\s+/).filter(Boolean)):[];
            const spec={
              name:modal.querySelector('#em-name')?.value?.trim()||'',
              description:modal.querySelector('#em-desc')?.value?.trim()||'',
              transport,
              permission:modal.querySelector('#em-perm')?.value||'ask',
              url:modal.querySelector('#em-url')?.value?.trim()||'',
              headers:hdrParsed.val,
              command:modal.querySelector('#em-cmd')?.value?.trim()||'',
              args,
              env:envParsed.val,
              enabled:existing?existing.enabled!==false:true,
            };
            const r=await api.agentExtMcpUpsert?.({spec,existingId:existing?.id||''}).catch(err=>({ok:false,error:String(err?.message||err)}));
            if(r?.ok){
              renderExtMcpList(r.servers,extMcpLocalExecEnabled);
              toast(t('settings.ai.extMcpSavedToast'));
              close();
            }else toast(r?.error||t('settings.actions.saveFailed'));
          });
        },
      });
    };
    if(extMcpListEl){
      api.agentExtMcpList?.().then(r=>{
        if(r?.ok&&extMcpListEl.isConnected)renderExtMcpList(r.servers,r.localExecEnabled);
      }).catch(()=>{});
    }
    main.querySelector('#ext-mcp-add-btn')?.addEventListener('click',()=>openExtMcpEditor(null));
    main.querySelector('#ext-mcp-import-btn')?.addEventListener('click',()=>{
      window.openSettingsSheet({
        title:t('settings.ai.extMcpImportTitle'),
        bodyHtml:`<div class="set-sheet-sub">${esc(t('settings.ai.extMcpImportHint'))}</div>
          <div class="ext-mcp-notice">${esc(t('settings.ai.extMcpStdioRisk'))}</div>
          <textarea id="em-import-json" class="ext-mcp-code-ta" rows="9" spellcheck="false" placeholder='{"mcpServers":{"notion":{"url":"https://mcp.notion.com/mcp","headers":{"Authorization":"Bearer ..."}}}}'></textarea>`,
        footHtml:`<button type="button" class="btn ghost" data-sheet-close>${esc(t('common.cancel'))}</button><button type="button" class="btn pri" id="em-import-ok">${esc(t('settings.ai.extMcpImportConfirm'))}</button>`,
        onMount:(modal,close)=>{
          modal.classList.add('ext-mcp-sheet');
          modal.querySelector('#em-import-ok')?.addEventListener('click',async()=>{
            const txt=modal.querySelector('#em-import-json')?.value||'';
            const r=await api.agentExtMcpImport?.({json:txt}).catch(err=>({ok:false,error:String(err?.message||err)}));
            if(r?.ok){
              renderExtMcpList(r.servers,extMcpLocalExecEnabled);
              toast(t('settings.ai.extMcpImportOk',{count:r.count||0}));
              close();
            }else toast(r?.error||t('settings.ai.extMcpInvalidJson'));
          });
        },
      });
    });

    const locSel=main.querySelector('#mcp-default-location');
    if(locSel)locSel.onchange=async()=>{
      const v=(locSel.value==='drawer'||locSel.value==='normal')?locSel.value:'desktop';
      const st=await api.mcpUpdate({defaultWindowLocation:v}).catch(err=>{api.reportRendererError?.({scope:'settings:mcpLocation',message:String(err?.message||err)});return null;});
      if(st){renderMcpStatus(st);toast(t(v==='drawer'?'settings.actions.aiWinLocDrawerToast':(v==='normal'?'settings.actions.aiWinLocNormalToast':'settings.actions.aiWinLocDesktopToast')));}
      else toast(t('settings.actions.saveFailed'));
    };
    const idleSel=main.querySelector('#mcp-idle-close');
    if(idleSel)idleSel.onchange=async()=>{
      const m=Number(idleSel.value);
      const st=await api.mcpUpdate({idleCloseMin:m}).catch(err=>{api.reportRendererError?.({scope:'settings:mcpIdleClose',message:String(err?.message||err)});return null;});
      if(st){renderMcpStatus(st);toast(m>0?t('settings.actions.aiIdleCloseSetToast',{minutes:m}):t('settings.actions.aiIdleCloseOffToast'));}
      else toast(t('settings.actions.saveFailed'));
    };
    main.querySelector('#mcp-pick-dl')?.addEventListener('click',async()=>{
      const r=await api.mcpPickDownloadDir?.().catch(()=>null);
      if(r?.ok){
        const st=await api.mcpStatus().catch(()=>null);
        if(st)renderMcpStatus(st);
        toast(t('settings.actions.aiDownloadDirUpdated'));
      }
    });
    main.querySelector('#mcp-open-add-dlg')?.addEventListener('click',()=>{
      const modal=$('#mcptokmodal');if(!modal)return;
      const nameIn=$('#mcptok-name'),cancelBtn=$('#mcptok-cancel'),okBtn=$('#mcptok-ok');
      const defScopes=new Set(['read','interact','network','downloads']);
      if(nameIn)nameIn.value='';
      modal.querySelectorAll('[data-mcp-modal-scope]').forEach(chk=>{chk.checked=defScopes.has(chk.dataset.mcpModalScope)});
      const submit=async()=>{
        const name=(nameIn?.value||'').trim();
        if(!name){toast(t('settings.actions.enterClientName'));nameIn?.focus();return}
        const scopes=[...modal.querySelectorAll('[data-mcp-modal-scope]:checked')].map(x=>x.dataset.mcpModalScope);
        if(!scopes.length){toast(t('settings.actions.selectAtLeastOneScope'));return}
        const r=await api.mcpAddClient({name,scopes}).catch(()=>null);
        if(r?.ok&&r.status){
          closeModal('#mcptokmodal');
          renderMcpStatus(r.status);
          toast(t('settings.actions.clientTokenCreated',{name}));
        }else toast(r?.error||t('settings.actions.createFailed'));
      };
      cancelBtn.onclick=()=>closeModal('#mcptokmodal');
      okBtn.onclick=submit;
      nameIn.onkeydown=ev=>{if(ev.key==='Enter'){ev.preventDefault();submit();}else if(ev.key==='Escape'){closeModal('#mcptokmodal');}};
      openModal('#mcptokmodal');
      setTimeout(()=>nameIn?.focus(),60);
    });
    main.querySelector('#mcp-clear-data')?.addEventListener('click',()=>confirmDlg(t('settings.actions.clearAiContainerTitle'),t('settings.actions.clearAiContainerConfirm'),async()=>{
      const r=await api.mcpClearData().catch(()=>null);
      toast(t(r?.ok?'settings.actions.aiContainerCleared':'settings.actions.clearFailed'));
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
      if(brief&&brief.isConnected)brief.textContent=t('settings.actions.sitesBriefSummary',{count:d.sites.length,size:fmtSize(d.cacheBytes+d.storageBytes)});
      if(sum&&sum.isConnected)sum.textContent=`${fmtSize(d.cacheBytes+d.storageBytes)} · ${d.totalCookies} Cookie`;
      if(listEl&&listEl.isConnected){
        listEl.innerHTML=d.sites.length?d.sites.map(s=>`
          <div class="setrow">
            <span class="sd-site-ic">${tileHTML(s.domain,'https://'+s.domain)}</span>
            <span class="set-lbl" style="margin-left:10px">${esc(s.domain)}</span>
            <div class="sp"></div>
            <div class="set-ctl">
              <span class="set-val">${esc(t('settings.actions.siteCookiesSize',{count:s.cookies,size:fmtSize(s.bytes)}))}</span>
              <button class="btn sm" data-clr-dom="${esc(s.domain)}">${esc(t('common.clear'))}</button>
            </div>
          </div>`).join(''):`<div class="setrow" style="color:var(--muted)">${esc(t('settings.actions.noSiteCookieData'))}</div>`;
        if(typeof hydrateIcons==='function')hydrateIcons(listEl);
        listEl.querySelectorAll('[data-clr-dom]').forEach(btn=>btn.onclick=async()=>{
          const dom=btn.dataset.clrDom;
          try{
            await api.clearSiteData({domain:dom});
            toast(t('settings.actions.clearedDomain',{domain:dom}));
            loadSiteData();
          }catch(err){
            api.reportRendererError?.({scope:'settings:clearDomainData',message:String(err?.message||err)});
            toast(err?.message||t('settings.actions.clearFailed'));
          }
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
      if(!opts.cookies&&!opts.cache&&!opts.storage&&!opts.history){toast(t('settings.actions.selectAtLeastOneItem'));return}
      try{
        await api.clearSiteData(opts);
        if(opts.history)store.history=[];
        toast(t('settings.actions.selectedDataCleared'));
        loadSiteData();
      }catch(err){
        api.reportRendererError?.({scope:'settings:clearSiteData',message:String(err?.message||err)});
        toast(err?.message||t('settings.actions.clearFailed'));
      }
    });
    main.querySelectorAll('[data-prule]').forEach(sel=>sel.onchange=()=>{
      store.settings.sitePermRules=Object.assign({},store.settings.sitePermRules||{});
      store.settings.sitePermRules[sel.dataset.prule]=sel.value;
      save();toast(t('settings.actions.sitePermPolicySaved'));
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
      if(brief&&brief.isConnected)brief.textContent=t('settings.actions.recordsCount',{count:list.length});
      if(!box||!box.isConnected)return;
      box.innerHTML=list.length?list.map(p=>`
        <div class="setrow">
          <span class="sd-site-ic">${tileHTML(p.host,'https://'+p.host)}</span>
          <span class="set-lbl" style="margin-left:10px">${esc(p.host)}</span>
          <div class="sp"></div>
          <div class="set-ctl">
            <span class="set-val" data-pw-val="${esc(p.id)}">${esc(p.username)}</span>
            <select class="set-sel" data-pw-act="${esc(p.id)}" data-gs-action="1">
              <option value="">${esc(t('settings.general.actionPlaceholder'))}</option>
              <option value="copy">${esc(t('settings.actions.copyPassword'))}</option>
              <option value="toggle">${esc(t('settings.actions.togglePassword'))}</option>
              <option value="delete">${esc(t('settings.actions.deletePassword'))}</option>
            </select>
          </div>
        </div>`).join(''):`<div class="setrow" style="color:var(--muted)">${esc(t('settings.actions.noSavedPasswords'))}</div>`;
      if(typeof hydrateIcons==='function')hydrateIcons(box);
      upgradeGlassSelects(box);
      upgradeSettingsPills(box);
      box.querySelectorAll('[data-pw-act]').forEach(sel=>sel.onchange=async()=>{
        const id=sel.dataset.pwAct,act=sel.value;
        const meta=pwdMetaMap.get(String(id));
        if(act==='copy'){
          const res=await api.revealPassword(id).catch(()=>({ok:false}));
          if(!res?.ok){toast(res?.error||t('settings.actions.authFailed'));return;}
          api.copyText(res.password||'');toast(t('settings.actions.passwordCopied'));
        }else if(act==='toggle'){
          const sp=box.querySelector(`[data-pw-val="${CSS.escape(id)}"]`);if(!sp||!meta)return;
          const shown=sp.dataset.shown==='1';
          if(shown){
            sp.textContent=meta.username;
            sp.dataset.shown='0';
          }else{
            const res=await api.revealPassword(id).catch(()=>({ok:false}));
            if(!res?.ok){toast(res?.error||t('settings.actions.authFailed'));return;}
            sp.textContent=`${meta.username} · ${res.password||''}`;
            sp.dataset.shown='1';
          }
        }else if(act==='delete'){
          await api.deletePassword(id);toast(t('settings.actions.passwordDeleted'));renderPwds();
        }
      });
    };
    renderPwds();
    if(!window._pwdUpdatedWired){window._pwdUpdatedWired=true;api.onPasswordUpdated?.(()=>{if(windows.has('sys:settings')&&setTab==='privacy')fillSystem('settings')});}
    main.querySelector('#pwd-kc-find')?.addEventListener('click',async()=>{
      const host=(main.querySelector('#pwd-host')?.value||'').trim();
      if(!host){toast(t('settings.actions.enterHostFirst'));return}
      const btn=main.querySelector('#pwd-kc-find');if(btn){btn.disabled=true;btn.textContent=t('settings.actions.reading');}
      const res=await api.findKeychainPassword(host).catch(()=>({ok:false,error:t('settings.actions.readFailed')}));
      if(btn){btn.disabled=false;btn.textContent=t('settings.privacy.readImportBtn');}
      if(!res?.ok){toast(res?.error||t('settings.actions.keychainNotFound'));return}
      if(main.querySelector('#pwd-host'))main.querySelector('#pwd-host').value=res.host||host;
      if(main.querySelector('#pwd-user'))main.querySelector('#pwd-user').value=res.username||'';
      if(main.querySelector('#pwd-pass'))main.querySelector('#pwd-pass').value=res.password||'';
      if(res.username&&res.password){
        await api.savePassword({host:res.host||host,username:res.username,password:res.password});
        toast(t('settings.actions.importedFromKeychain',{host:res.host||host}));renderPwds();
      }else{toast(t('settings.actions.passwordReadFillUser'))}
    });
    main.querySelector('#pwd-add')?.addEventListener('click',async()=>{
      const host=(main.querySelector('#pwd-host')?.value||'').trim();
      const username=(main.querySelector('#pwd-user')?.value||'').trim();
      const password=(main.querySelector('#pwd-pass')?.value||'').trim();
      if(!host||!username||!password){toast(t('settings.actions.fillHostUserPass'));return}
      await api.savePassword({host,username,password});
      main.querySelector('#pwd-host').value='';main.querySelector('#pwd-user').value='';main.querySelector('#pwd-pass').value='';
      toast(t('settings.actions.passwordSavedEncrypted'));renderPwds();
    });
    const AI_AVATAR_PRESETS=[
      {key:'',label:t('settings.actions.avatarDefaultColor'),color:'#0074e8'},
      {key:'preset:muse',label:'Muse',svg:`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><defs><linearGradient id="m" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#8b5cf6"/><stop offset="100%" stop-color="#ec4899"/></linearGradient></defs><rect width="64" height="64" rx="32" fill="url(#m)"/><text x="32" y="40" text-anchor="middle" fill="#fff" font-size="24" font-weight="700" font-family="-apple-system,sans-serif">M</text></svg>`},
      {key:'preset:claude',label:'Claude',svg:`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="32" fill="#D97757"/><g stroke="#FFF" stroke-width="4.2" stroke-linecap="round"><line x1="32" y1="13" x2="32" y2="51"/><line x1="13" y1="32" x2="51" y2="32"/><line x1="18.5" y1="18.5" x2="45.5" y2="45.5"/><line x1="45.5" y1="18.5" x2="18.5" y2="45.5"/></g></svg>`},
      {key:'preset:gemini',label:'Gemini',svg:`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#4285F4"/><stop offset="55%" stop-color="#7B61FF"/><stop offset="100%" stop-color="#D96570"/></linearGradient></defs><rect width="64" height="64" rx="32" fill="url(#g)"/><path d="M32 12 C34 24 40 30 52 32 C40 34 34 40 32 52 C30 40 24 34 12 32 C24 30 30 24 32 12 Z" fill="#FFF"/></svg>`},
      {key:'preset:openai',label:'OpenAI',svg:`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="32" fill="#10A37F"/><g fill="none" stroke="#FFF" stroke-width="3.6" stroke-linejoin="round"><circle cx="32" cy="24" r="9"/><circle cx="25" cy="36" r="9"/><circle cx="39" cy="36" r="9"/></g></svg>`},
      {key:'preset:openclaw',label:'OpenClaw',svg:`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="32" fill="#FF5A36"/><path d="M22 44 C18 33 21 20 31 16 C28 24 30 29 36 31 C42 29 44 24 41 16 C50 21 51 34 44 44 C39 48 27 48 22 44 Z" fill="#FFF"/></svg>`},
      {key:'preset:cursor',label:'Cursor',svg:`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="32" fill="#18191D"/><polygon points="32,12 50,22 50,42 32,52 14,42 14,22" fill="none" stroke="#FFF" stroke-width="3.2"/><polygon points="32,12 50,22 32,32 14,22" fill="#FFF" fill-opacity="0.28"/><line x1="32" y1="32" x2="32" y2="52" stroke="#FFF" stroke-width="3"/></svg>`},
      {key:'preset:deepseek',label:'DeepSeek',svg:`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="32" fill="#4D6BFE"/><path d="M16 36 C20 22 33 18 46 25 C49 27 50 32 46 37 C40 44 25 46 16 36 Z" fill="#FFF"/><circle cx="39" cy="30" r="2.6" fill="#4D6BFE"/></svg>`},
      {key:'preset:ai',label:t('settings.actions.avatarAiGeneric'),svg:`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><defs><linearGradient id="a" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#0074E8"/><stop offset="100%" stop-color="#5856D6"/></linearGradient></defs><rect width="64" height="64" rx="32" fill="url(#a)"/><path d="M32 14 L36 28 L50 32 L36 36 L32 50 L28 36 L14 32 L28 28 Z" fill="#FFF"/></svg>`},
    ];
    const presetToUrl=key=>{
      const hit=AI_AVATAR_PRESETS.find(x=>x.key===key);
      return hit&&hit.svg?('data:image/svg+xml;charset=utf-8,'+encodeURIComponent(hit.svg)):'';
    };
    const renderProfAvatarHtml=p=>{
      const av=String(p.avatar||'').trim();
      const src=av.startsWith('data:image/')?av:presetToUrl(av);
      if(src)return `<img src="${src}" style="width:24px;height:24px;border-radius:50%;object-fit:cover;flex:none;cursor:pointer;box-shadow:0 0 0 1px rgba(128,128,128,.22)" title="${esc(t('settings.actions.clickToChangeAvatar'))}" data-prof-av="${esc(p.id)}">`;
      return `<span style="width:22px;height:22px;border-radius:50%;background:${esc(p.color||'#007aff')};color:#fff;font-size:11px;font-weight:700;display:inline-flex;align-items:center;justify-content:center;flex:none;cursor:pointer" title="${esc(t('settings.actions.clickToChangeAvatar'))}" data-prof-av="${esc(p.id)}">${esc((p.name||'P').slice(0,1))}</span>`;
    };
    let editingAvatarPid='';
    let uploadTargetPid='';
    const fileInput=main.querySelector('#prof-avatar-file');
    if(fileInput){
      fileInput.onchange=()=>{
        const f=fileInput.files&&fileInput.files[0];
        fileInput.value='';
        if(!f||!uploadTargetPid)return;
        const reader=new FileReader();
        reader.onload=()=>{
          const img=new Image();
          img.onload=()=>{
            const sz=128;
            const cv=document.createElement('canvas');
            cv.width=sz;cv.height=sz;
            const c2=cv.getContext('2d');
            const minSide=Math.min(img.width,img.height);
            const sx=(img.width-minSide)/2,sy=(img.height-minSide)/2;
            c2.drawImage(img,sx,sy,minSide,minSide,0,0,sz,sz);
            const dataUrl=cv.toDataURL('image/jpeg',0.86);
            const list=getProfiles();
            const target=list.find(x=>x.id===uploadTargetPid);
            if(target){
              target.avatar=dataUrl;
              store.profiles=list;
              save();
              editingAvatarPid='';
              renderProfiles();
              toast(t('settings.actions.customAvatarUpdated',{name:target.name}));
            }
          };
          img.src=String(reader.result||'');
        };
        reader.readAsDataURL(f);
      };
    }
    const renderProfiles=()=>{
      const boxH=main.querySelector('#prof-list-human');
      const boxA=main.querySelector('#prof-list-ai');
      if(!boxH||!boxA)return;
      const list=getProfiles();
      const humans=list.filter(p=>p&&p.kind!=='ai'&&p.id!=='muse');
      const ais=list.filter(p=>p&&(p.kind==='ai'||p.id==='muse'));
      const renderRow=p=>{
        const isSys=p.id==='ai_default';
        const isAi=p.kind==='ai'||p.id==='muse';
        const picker=editingAvatarPid===p.id?`
          <div style="padding:8px 14px 12px;display:flex;flex-wrap:wrap;align-items:center;gap:8px;border-top:1px solid var(--sep)">
            ${AI_AVATAR_PRESETS.map(pr=>{
              const u=pr.svg?('data:image/svg+xml;charset=utf-8,'+encodeURIComponent(pr.svg)):'';
              const active=(p.avatar||'')===pr.key;
              return `<button type="button" class="btn sm" data-pick-av="${esc(p.id)}" data-av-key="${esc(pr.key)}" style="display:inline-flex;align-items:center;gap:5px;padding:4px 9px;${active?'outline:2px solid var(--acc);':''}">
                ${u?`<img src="${u}" style="width:16px;height:16px;border-radius:50%">`:`<span style="width:12px;height:12px;border-radius:50%;background:${esc(p.color||'#0074e8')};display:inline-block"></span>`}
                <span>${esc(pr.label)}</span>
              </button>`;
            }).join('')}
            <button type="button" class="btn pri sm" data-upload-av="${esc(p.id)}">${esc(t('settings.actions.uploadCustomAvatar'))}</button>
          </div>`:'';
        return `
        <div class="setrow">
          ${renderProfAvatarHtml(p)}
          <span class="set-lbl" style="margin-left:8px">${esc(p.name)}</span>
          <div class="sp"></div>
          <div class="set-ctl">
            <select class="set-sel" data-prof-act="${esc(p.id)}" data-gs-action="1">
              <option value="">${esc(t('settings.general.actionPlaceholder'))}</option>
              ${isAi?`<option value="ai-perms">${esc(t('settings.aiPerms.title'))}</option>`:''}
              <option value="avatar">${esc(t('settings.actions.changeAvatar'))}</option>
              <option value="open">${esc(t('settings.actions.openInContainer'))}</option>
              <option value="clear">${esc(t('settings.actions.clearLoginData'))}</option>
              ${!isSys&&list.length>1?`<option value="delete">${esc(t('settings.actions.deleteContainer'))}</option>`:''}
            </select>
          </div>
        </div>${picker}`;
      };
      boxH.innerHTML=humans.length?humans.map(renderRow).join(''):`<div class="setrow" style="color:var(--muted)">${esc(t('settings.actions.noHumanContainers'))}</div>`;
      boxA.innerHTML=ais.length?ais.map(renderRow).join(''):`<div class="setrow" style="color:var(--muted)">${esc(t('settings.actions.noAiContainers'))}</div>`;
      [boxH,boxA].forEach(box=>{
        upgradeGlassSelects(box);
        upgradeSettingsPills(box);
        box.querySelectorAll('[data-prof-av]').forEach(el=>el.onclick=()=>{
          const pid=el.dataset.profAv;
          editingAvatarPid=editingAvatarPid===pid?'':pid;
          renderProfiles();
        });
        box.querySelectorAll('[data-pick-av]').forEach(btn=>btn.onclick=()=>{
          const pid=btn.dataset.pickAv,key=btn.dataset.avKey||'';
          const prof=findProfile(pid);
          if(prof){prof.avatar=key;store.profiles=getProfiles();save();editingAvatarPid='';renderProfiles();toast(t('settings.actions.avatarUpdated',{name:prof.name}));}
        });
        box.querySelectorAll('[data-upload-av]').forEach(btn=>btn.onclick=()=>{
          uploadTargetPid=btn.dataset.uploadAv;
          fileInput?.click();
        });
        box.querySelectorAll('[data-prof-act]').forEach(sel=>sel.onchange=async()=>{
          const pid=sel.dataset.profAct,prof=findProfile(pid),act=sel.value;
          sel.value='';
          if(act==='ai-perms'){
            aiPermProfileId=pid;
            setSubPage='privacy-ai-perms';
            pushSettingsNav(body);
            refreshSettingsMain(body,true,0);
          }else if(act==='avatar'){
            editingAvatarPid=editingAvatarPid===pid?'':pid;
            renderProfiles();
          }else if(act==='open'){
            openWeb('https://www.bing.com',prof?.name||t('settings.actions.newWindowFallback'),{profileId:pid,forceNew:true});
            toast(t('settings.actions.openedInContainer',{name:prof?.name||pid}));
          }else if(act==='clear'){
            await api.clearProfileData(pid);
            toast(t('settings.actions.clearedContainerLogin',{name:prof?.name||t('settings.actions.containerFallback')}));
          }else if(act==='delete'){
            confirmDlg(t('settings.actions.deleteContainerTitle'),t('settings.actions.deleteContainerConfirm',{name:prof?.name||pid}),async()=>{
              await api.clearProfileData(pid);
              store.profiles=getProfiles().filter(x=>x.id!==pid);
              save();renderProfiles();
              const hw=windows.get('sys:history');if(hw)renderHistoryApp(hw.el.querySelector('.wbody'));
              toast(t('settings.actions.deletedContainer',{name:prof?.name||pid}));
            });
          }
        });
      });
    };
    renderProfiles();
    main.querySelector('#prof-add')?.addEventListener('click',()=>{
      const nm=(main.querySelector('#prof-name')?.value||'').trim();
      const kind=main.querySelector('#prof-kind')?.value==='ai'?'ai':'human';
      const col=main.querySelector('#prof-color')?.value||'#af52de';
      if(!nm){toast(t('settings.actions.enterContainerName'));return}
      const list=getProfiles();
      if(list.some(x=>x.name===nm)){toast(t('settings.actions.containerNameExists'));return}
      const id=(kind==='ai'?'ai_':'p')+Date.now().toString(36).slice(-5);
      list.push({id,name:nm,color:col,kind,avatar:kind==='ai'?'preset:ai':''});
      store.profiles=list;
      main.querySelector('#prof-name').value='';
      save();renderProfiles();
      const hw=windows.get('sys:history');if(hw)renderHistoryApp(hw.el.querySelector('.wbody'));
      toast(t(kind==='ai'?'settings.actions.createdAiContainer':'settings.actions.createdHumanContainer',{name:nm}));
    });
    main.querySelector('#set-priv-pin')?.addEventListener('click',()=>{
      openPinModal(store.settings.privacyPinHash?'change':'setup',()=>refreshSettingsMain(body));
    });
    main.querySelector('#priv-ag-clearsess')?.addEventListener('click',async()=>{
      await api.agentClearSessions?.().catch(()=>null);
      toast(t('agent.sessionsClearedToast'));
    });
    const fmtDur=(ms)=>{const n=Number(ms)||0;return n>=1000?(n/1000).toFixed(2)+'s':Math.round(n)+'ms';};
    const fmtPhases=(phases)=>{
      if(!phases||typeof phases!=='object')return '';
      const labels={approvalMs:t('settings.actions.phaseApproval'),wakeMs:t('settings.actions.phaseWake'),cdpMs:t('settings.actions.phaseCdp'),loadMs:t('settings.actions.phaseLoad'),axMs:t('settings.actions.phaseAx'),shotMs:t('settings.actions.phaseShot')};
      const parts=[];
      for(const [k,v] of Object.entries(phases)){
        if(typeof v==='number'&&v>0)parts.push(`${labels[k]||k} ${fmtDur(v)}`);
      }
      return parts.join(' · ');
    };
    const loadAuditLogs=async(filterVal='')=>{
      const box=main.querySelector('#mcp-audit-list');
      const sumBox=main.querySelector('#mcp-perf-summary');
      const slowOnly=!!main.querySelector('#mcp-audit-slow-only')?.checked;
      if(!box)return;
      const query={limit:120};
      if(filterVal&&filterVal.startsWith('client:'))query.clientId=filterVal.slice(7);
      else if(filterVal)query.profileId=filterVal;
      const raw=await api.mcpAuditLogs?.(query).catch(()=>[]);
      const allRows=Array.isArray(raw)?raw:[];
      if(sumBox){
        if(!allRows.length){
          sumBox.innerHTML=`<div class="setrow" style="color:var(--muted)">${esc(t('settings.actions.noAuditMetrics'))}</div>`;
        }else{
          const durs=allRows.map(r=>Number(r.durationMs)||0).sort((a,b)=>a-b);
          const avg=Math.round(durs.reduce((s,v)=>s+v,0)/durs.length);
          const p95=durs[Math.min(durs.length-1,Math.floor(durs.length*0.95))]||0;
          const slowCnt=allRows.filter(r=>(Number(r.durationMs)||0)>=800).length;
          const errCnt=allRows.filter(r=>r.status==='error'||r.ok===false).length;
          const byTool=new Map();
          for(const r of allRows){
            const k=r.tool||'unknown';
            const g=byTool.get(k)||{cnt:0,sum:0,max:0};
            const d=Number(r.durationMs)||0;
            g.cnt++;g.sum+=d;if(d>g.max)g.max=d;
            byTool.set(k,g);
          }
          const topSlow=[...byTool.entries()].map(([tool,g])=>({tool,avg:Math.round(g.sum/g.cnt),max:g.max,cnt:g.cnt})).sort((a,b)=>b.avg-a.avg).slice(0,3);
          sumBox.innerHTML=`<div class="setrow" style="gap:16px;flex-wrap:wrap">
            <span>${esc(t('settings.actions.metricTotalCalls'))} <b>${allRows.length}</b></span>
            <span>${esc(t('settings.actions.metricAvg'))} <b>${fmtDur(avg)}</b></span>
            <span>P95 <b>${fmtDur(p95)}</b></span>
            <span style="color:${slowCnt?'var(--warn)':'var(--muted)'}">${esc(t('settings.actions.metricSlowCalls'))} <b>${slowCnt}</b></span>
            <span style="color:${errCnt?'var(--err)':'var(--muted)'}">${esc(t('settings.actions.metricFailed'))} <b>${errCnt}</b></span>
          </div>`+(topSlow.length?`<div class="setrow" style="font-size:12px;color:var(--muted);gap:10px;flex-wrap:wrap"><span>${esc(t('settings.actions.slowestToolsLabel'))}</span>${topSlow.map(x=>`<span><code>${esc(x.tool)}</code> ${esc(t('settings.actions.slowestToolStat',{avg:fmtDur(x.avg),max:fmtDur(x.max),count:x.cnt}))}</span>`).join('')}</div>`:'');
        }
      }
      const rows=slowOnly?allRows.filter(r=>(Number(r.durationMs)||0)>=800):allRows;
      if(!rows.length){
        box.style.padding='';box.style.display='';box.style.flexDirection='';box.style.gap='';
        box.innerHTML=`<div class="setrow" style="color:var(--muted)">${esc(t(slowOnly?'settings.actions.noSlowCalls':'settings.actions.noAuditRecords'))}</div>`;
        return;
      }
      box.style.padding='10px 12px';box.style.display='flex';box.style.flexDirection='column';box.style.gap='6px';
      box.innerHTML=rows.map(r=>{
        const dt=new Date(r.ts||Date.now());
        const ts=String(dt.getHours()).padStart(2,'0')+':'+String(dt.getMinutes()).padStart(2,'0')+':'+String(dt.getSeconds()).padStart(2,'0');
        const isErr=r.status==='error'||r.ok===false;
        const dur=Number(r.durationMs)||0;
        const durColor=dur>=1500?'var(--err)':(dur>=800?'var(--warn)':'var(--ok)');
        const phaseTxt=fmtPhases(r.phases);
        return `<div class="ai-audit-row ${isErr?'is-err':''}" style="grid-template-columns:64px 96px 1fr auto auto">
          <span style="color:var(--muted);font-family:ui-monospace,monospace">${esc(ts)}</span>
          <span style="font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc((r.profileId&&(typeof findProfile==='function'?findProfile(r.profileId)?.name:''))||(r.profileId==='ai_panvo_agent'?(store?.settings?.panvoAgent?.assistantName||'Panvo AI'):'')||r.clientName||(r.clientId==='default'?t('settings.actions.masterTokenName'):r.clientId)||t('settings.actions.masterTokenName'))}</span>
          <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap" title="${esc((r.summary||r.error||'')+(phaseTxt?' | '+phaseTxt:''))}"><code>${esc(r.tool||'')}</code> ${esc(r.summary||r.error||'')}${phaseTxt?`<span style="margin-left:6px;font-size:11px;color:var(--muted)">[${esc(phaseTxt)}]</span>`:''}</span>
          <span style="font-family:ui-monospace,monospace;font-size:11.5px;font-weight:600;color:${durColor};white-space:nowrap">${fmtDur(dur)}</span>
          <span class="perm-st ${isErr?'err':'ok'}">${esc(t(isErr?'settings.actions.statusFailed':'settings.actions.statusSuccess'))}</span>
        </div>`;
      }).join('');
    };
    const AI_PERM_COLLAPSED_KEY='panvo:ai-perm-collapsed';
    const getCollapsedGroups=()=>{
      try{
        const raw=localStorage.getItem(AI_PERM_COLLAPSED_KEY);
        const arr=raw?JSON.parse(raw):[];
        return new Set(Array.isArray(arr)?arr:[]);
      }catch{return new Set();}
    };
    const saveCollapsedGroups=set=>{
      try{localStorage.setItem(AI_PERM_COLLAPSED_KEY,JSON.stringify([...set]));}catch{}
    };
    let lastMcpPermState=null;
    let lastMusePermState=null;
    const tOr=(key,fallback)=>{const v=t(key);return v&&v!==key?v:(fallback||'');};
    const MUSE_PERM_ITEMS=[
      {key:'readPage',code:'readPage',def:'allow'},
      {key:'interact',code:'interact',def:'ask'},
      {key:'navigate',code:'navigate',def:'allow'},
      {key:'capture',code:'capture',def:'allow'},
      {key:'intercept',code:'intercept',def:'deny'},
    ];
    const getScopedMcpPerms=(st)=>{
      const base=st?.toolPermissions||{};
      const scoped=aiPermProfileId&&st?.toolPermissionsByProfile?.[aiPermProfileId];
      return scoped?{...base,...scoped}:base;
    };
    const getScopedMusePerms=(museSt)=>{
      const base=museSt?.config?.permissions||{};
      const map=museSt?.permissionsByProfile||museSt?.config?.permissionsByProfile||{};
      const scoped=aiPermProfileId&&map[aiPermProfileId];
      return scoped?{...base,...scoped}:base;
    };
    const updateAiPermStats=(st,museSt)=>{
      if(st!==undefined)lastMcpPermState=st;
      if(museSt!==undefined)lastMusePermState=museSt;
      const mcp=lastMcpPermState;
      const muse=lastMusePermState;
      const perms=getScopedMcpPerms(mcp);
      const groups=mcp?.toolPermissionGroups||[];
      const allTools=groups.flatMap(g=>g.tools||[]);
      const musePerms=getScopedMusePerms(muse);
      const hasMuse=!!muse?.config;
      const cntEl=main.querySelector('#ai-perms-cnt');
      if(cntEl&&(allTools.length||hasMuse)){
        let allowCnt=allTools.filter(item=>(perms[item.name]||item.defaultState)==='allow').length;
        let askCnt=allTools.filter(item=>(perms[item.name]||item.defaultState)==='ask').length;
        let denyCnt=allTools.filter(item=>(perms[item.name]||item.defaultState)==='deny').length;
        if(hasMuse){
          MUSE_PERM_ITEMS.forEach(m=>{
            const v=musePerms[m.key]||m.def;
            if(v==='allow')allowCnt++;else if(v==='deny')denyCnt++;else askCnt++;
          });
        }
        cntEl.textContent=t('settings.aiPerms.summaryCounts',{allow:allowCnt,ask:askCnt,off:denyCnt});
      }
      if(hasMuse){
        const mStat=main.querySelector('.ai-perm-group[data-pgrp="muse_assistant"] .ai-perm-stat');
        if(mStat){
          const allowN=MUSE_PERM_ITEMS.filter(m=>(musePerms[m.key]||m.def)==='allow').length;
          const askN=MUSE_PERM_ITEMS.filter(m=>(musePerms[m.key]||m.def)==='ask').length;
          const denyN=MUSE_PERM_ITEMS.filter(m=>(musePerms[m.key]||m.def)==='deny').length;
          mStat.textContent=t('settings.aiPerms.groupCounts',{count:MUSE_PERM_ITEMS.length,allow:allowN,ask:askN,off:denyN});
        }
      }
      groups.forEach(g=>{
        const grpEl=main.querySelector(`.ai-perm-group[data-pgrp="${CSS.escape(g.id)}"]`);
        const statEl=grpEl?.querySelector('.ai-perm-stat');
        if(!statEl)return;
        const tools=g.tools||[];
        const allowN=tools.filter(item=>(perms[item.name]||item.defaultState)==='allow').length;
        const askN=tools.filter(item=>(perms[item.name]||item.defaultState)==='ask').length;
        const denyN=tools.filter(item=>(perms[item.name]||item.defaultState)==='deny').length;
        statEl.textContent=t('settings.aiPerms.groupCounts',{count:tools.length,allow:allowN,ask:askN,off:denyN});
      });
    };
    const renderMusePermissions=(museSt)=>{
      updateAiPermStats(undefined,museSt);
      const box=main.querySelector('#muse-perms-body');
      if(!box||!box.isConnected)return;
      if(!museSt?.config){box.innerHTML='';return;}
      const perms=getScopedMusePerms(museSt);
      const collapsedSet=getCollapsedGroups();
      const isCollapsed=collapsedSet.has('muse_assistant');
      const allowN=MUSE_PERM_ITEMS.filter(m=>(perms[m.key]||m.def)==='allow').length;
      const askN=MUSE_PERM_ITEMS.filter(m=>(perms[m.key]||m.def)==='ask').length;
      const denyN=MUSE_PERM_ITEMS.filter(m=>(perms[m.key]||m.def)==='deny').length;
      const stateOpts=[['deny',t('settings.aiPerms.museStateDeny')],['ask',t('settings.aiPerms.museStateAsk')],['allow',t('settings.aiPerms.museStateAllow')]];
      box.innerHTML=`<div class="ai-perm-group${isCollapsed?' collapsed':''}" data-pgrp="muse_assistant">
        <div class="ai-perm-hd" data-pgrp-toggle="muse_assistant">
          <span class="ai-perm-chev">${svg('chevron-right',14)}</span>
          <div class="ai-perm-gtitle">
            <b>${esc(t('settings.aiPerms.museGroupTitle'))}</b>
            <small>${esc(t('settings.aiPerms.museGroupDesc'))}</small>
          </div>
          <span class="ai-perm-stat">${esc(t('settings.aiPerms.groupCounts',{count:MUSE_PERM_ITEMS.length,allow:allowN,ask:askN,off:denyN}))}</span>
          <select class="set-sel ai-perm-batch" data-muse-batch="1" data-gs-action="1">
            <option value="">${esc(t('settings.aiPerms.batchPlaceholder'))}</option>
            <option value="allow">${esc(t('settings.aiPerms.museBatchAllow'))}</option>
            <option value="ask">${esc(t('settings.aiPerms.museBatchAsk'))}</option>
            <option value="deny">${esc(t('settings.aiPerms.museBatchDeny'))}</option>
            <option value="reset">${esc(t('settings.aiPerms.batchResetRecommended'))}</option>
          </select>
        </div>
        <div class="ai-perm-list">
          ${MUSE_PERM_ITEMS.map(m=>{
            const cur=perms[m.key]||m.def;
            const lbl=tOr(`settings.aiPerms.museItems.${m.key}.label`,m.key);
            const desc=tOr(`settings.aiPerms.museItems.${m.key}.desc`,'');
            return `<div class="ai-perm-row" data-mperm-row="${esc(m.key)}">
              <div class="ai-perm-info">
                <div class="ai-perm-name"><b>${esc(lbl)}</b><code>${esc(m.code)}</code></div>
                <small>${esc(desc)}</small>
              </div>
              <div class="ai-perm-seg" role="radiogroup" aria-label="${esc(lbl)}">
                ${stateOpts.map(([val,stLbl])=>`<button type="button" class="ai-perm-opt st-${val}${cur===val?' on':''}" data-mperm="${esc(m.key)}" data-mstate="${val}">${esc(stLbl)}</button>`).join('')}
              </div>
            </div>`;
          }).join('')}
        </div>
      </div>`;
      upgradeGlassSelects(box);
      upgradeSettingsPills(box);
      box.querySelector('[data-pgrp-toggle="muse_assistant"]')?.addEventListener('click',ev=>{
        if(ev.target.closest('.gselect,.ai-perm-batch'))return;
        const grpEl=box.querySelector('.ai-perm-group[data-pgrp="muse_assistant"]');
        if(!grpEl)return;
        const nextCollapsed=grpEl.classList.toggle('collapsed');
        const set=getCollapsedGroups();
        if(nextCollapsed)set.add('muse_assistant');else set.delete('muse_assistant');
        saveCollapsedGroups(set);
      });
      box.querySelector('[data-muse-batch]')?.addEventListener('change',async ev=>{
        const val=ev.target.value;if(!val)return;
        if(val==='reset'){
          const r=await api.museAction?.('resetPermissions',aiPermProfileId?{profileId:aiPermProfileId}:{}).catch(()=>null);
          if(r?.ok&&r.config){
            renderMusePermissions(r.status||{...(lastMusePermState||{}),config:r.config,permissionsByProfile:r.config.permissionsByProfile});
            toast(t('settings.aiPerms.museResetToast'));
          }
          return;
        }
        const patch={};
        MUSE_PERM_ITEMS.forEach(m=>{patch[m.key]=val;});
        const nextCfg=await api.museUpdate?.(aiPermProfileId?{profileId:aiPermProfileId,permissions:patch}:{permissions:patch}).catch(()=>null);
        if(nextCfg){
          MUSE_PERM_ITEMS.forEach(m=>{
            const row=box.querySelector(`.ai-perm-row[data-mperm-row="${CSS.escape(m.key)}"]`);
            row?.querySelectorAll('.ai-perm-opt').forEach(b=>b.classList.toggle('on',b.dataset.mstate===val));
          });
          updateAiPermStats(undefined,{...(lastMusePermState||{}),config:nextCfg,permissionsByProfile:nextCfg.permissionsByProfile});
          const stateLbl=val==='allow'?t('settings.aiPerms.museStateAllow'):(val==='ask'?t('settings.aiPerms.museStateAsk'):t('settings.aiPerms.museStateDeny'));
          toast(t('settings.aiPerms.museBatchToast',{state:stateLbl}));
        }
      });
      box.querySelectorAll('[data-mperm]').forEach(btn=>btn.onclick=async()=>{
        const k=btn.dataset.mperm,st=btn.dataset.mstate;
        const nextCfg=await api.museUpdate?.(aiPermProfileId?{profileId:aiPermProfileId,permissions:{[k]:st}}:{permissions:{[k]:st}}).catch(()=>null);
        if(nextCfg){
          btn.closest('.ai-perm-seg')?.querySelectorAll('.ai-perm-opt').forEach(b=>b.classList.toggle('on',b.dataset.mstate===st));
          updateAiPermStats(undefined,{...(lastMusePermState||{}),config:nextCfg,permissionsByProfile:nextCfg.permissionsByProfile});
        }
      });
    };
    const renderAiPermissions=(st)=>{
      updateAiPermStats(st,undefined);
      const perms=getScopedMcpPerms(st);
      const groups=st?.toolPermissionGroups||[];
      const box=main.querySelector('#ai-perms-body');
      if(!box||!box.isConnected)return;
      if(!groups.length){box.innerHTML=`<div class="setgroup"><div class="setrow" style="color:var(--muted)">${esc(t('settings.aiPerms.noToolData'))}</div></div>`;return;}
      const collapsedSet=getCollapsedGroups();
      const stateOpts=[['deny',t('settings.aiPerms.mcpStateDeny')],['ask',t('settings.aiPerms.mcpStateAsk')],['allow',t('settings.aiPerms.mcpStateAllow')]];
      box.innerHTML=groups.map(g=>{
        const tools=g.tools||[];
        const allowN=tools.filter(item=>(perms[item.name]||item.defaultState)==='allow').length;
        const askN=tools.filter(item=>(perms[item.name]||item.defaultState)==='ask').length;
        const denyN=tools.filter(item=>(perms[item.name]||item.defaultState)==='deny').length;
        const isCollapsed=collapsedSet.has(g.id);
        const grpTitle=tOr(`settings.aiPerms.groups.${g.id}.title`,g.title);
        const grpDesc=tOr(`settings.aiPerms.groups.${g.id}.desc`,g.desc||'');
        return `<div class="ai-perm-group${isCollapsed?' collapsed':''}" data-pgrp="${esc(g.id)}">
          <div class="ai-perm-hd" data-pgrp-toggle="${esc(g.id)}">
            <span class="ai-perm-chev">${svg('chevron-right',14)}</span>
            <div class="ai-perm-gtitle">
              <b>${esc(grpTitle)}</b>
              <small>${esc(grpDesc)}</small>
            </div>
            <span class="ai-perm-stat">${esc(t('settings.aiPerms.groupCounts',{count:tools.length,allow:allowN,ask:askN,off:denyN}))}</span>
            <select class="set-sel ai-perm-batch" data-pgrp-batch="${esc(g.id)}" data-gs-action="1">
              <option value="">${esc(t('settings.aiPerms.batchPlaceholder'))}</option>
              <option value="allow">${esc(t('settings.aiPerms.mcpBatchAllow'))}</option>
              <option value="ask">${esc(t('settings.aiPerms.mcpBatchAsk'))}</option>
              <option value="deny">${esc(t('settings.aiPerms.mcpBatchDeny'))}</option>
            </select>
          </div>
          <div class="ai-perm-list">
            ${g.id==='local'?(()=>{
              if(!aiPermProfileId){
                return `<div class="ai-local-dirs is-readonly">
                  <div class="ai-local-dirs-hd">
                    <span class="ai-local-dirs-title">${esc(t('settings.aiPerms.localDirsTitle'))}</span>
                  </div>
                  <div class="ai-local-dirs-hint">${esc(t('settings.aiPerms.localDirsGlobalHint'))}</div>
                </div>`;
              }
              const dirs=Array.isArray(st?.localWorkspaceFoldersByProfile?.[aiPermProfileId])
                ?st.localWorkspaceFoldersByProfile[aiPermProfileId]
                :[];
              return `<div class="ai-local-dirs" data-local-dirs-box="1">
                <div class="ai-local-dirs-hd">
                  <div class="ai-local-dirs-meta">
                    <span class="ai-local-dirs-title">${esc(t('settings.aiPerms.localDirsTitle'))}</span>
                    <small>${esc(t('settings.aiPerms.localDirsDesc'))}</small>
                  </div>
                  <button type="button" class="btn sm" data-local-dir-add="1">${esc(t('settings.aiPerms.localDirsAddBtn'))}</button>
                </div>
                ${dirs.length
                  ?`<div class="ai-local-dirs-list">${dirs.map(dir=>`<div class="ai-local-dir-item">
                      <code title="${esc(dir)}">${esc(dir)}</code>
                      <button type="button" class="ai-local-dir-rm" data-local-dir-rm="${esc(dir)}" title="${esc(t('settings.aiPerms.localDirsRemoveBtn'))}">&times;</button>
                    </div>`).join('')}</div>`
                  :`<div class="ai-local-dirs-empty">${esc(t('settings.aiPerms.localDirsEmpty'))}</div>`}
              </div>`;
            })():''}
            ${tools.map(item=>{
              const cur=perms[item.name]||item.defaultState||'ask';
              const tLabel=tOr(`settings.aiPerms.tools.${item.name}.label`,item.label);
              const tDesc=tOr(`settings.aiPerms.tools.${item.name}.desc`,item.desc||'');
              return `<div class="ai-perm-row" data-ptool-row="${esc(item.name)}">
                <div class="ai-perm-info">
                  <div class="ai-perm-name"><b>${esc(tLabel)}</b><code>${esc(item.name)}</code></div>
                  <small>${esc(tDesc)}</small>
                </div>
                <div class="ai-perm-seg" role="radiogroup" aria-label="${esc(tLabel)}">
                  ${stateOpts.map(([val,stLbl])=>`<button type="button" class="ai-perm-opt st-${val}${cur===val?' on':''}" data-ptool="${esc(item.name)}" data-pstate="${val}">${esc(stLbl)}</button>`).join('')}
                </div>
              </div>`;
            }).join('')}
          </div>
        </div>`;
      }).join('');
      upgradeGlassSelects(box);
      upgradeSettingsPills(box);
      box.querySelector('[data-local-dir-add]')?.addEventListener('click',async()=>{
        if(!aiPermProfileId)return;
        const r=await api.mcpPickWorkspaceFolders?.(aiPermProfileId).catch(()=>null);
        if(!r||r.canceled)return;
        if(r.status)renderAiPermissions(r.status);
        const blockedCnt=Array.isArray(r.blocked)?r.blocked.length:0;
        const addedCnt=Array.isArray(r.added)?r.added.length:0;
        if(blockedCnt>0&&addedCnt>0){
          toast(t('settings.aiPerms.localDirsPartialToast',{added:addedCnt,blocked:blockedCnt}));
        }else if(blockedCnt>0){
          toast(t('settings.aiPerms.localDirsBlockedToast',{reason:r.blocked[0]?.reason||''}));
        }else if(addedCnt>0){
          toast(t('settings.aiPerms.localDirsAddedToast',{count:addedCnt}));
        }
      });
      box.querySelectorAll('[data-local-dir-rm]').forEach(btn=>btn.onclick=async()=>{
        if(!aiPermProfileId)return;
        const dir=btn.dataset.localDirRm;
        if(!dir)return;
        const next=await api.mcpUpdate({profileId:aiPermProfileId,removeLocalWorkspaceFolder:dir}).catch(()=>null);
        if(next){
          renderAiPermissions(next);
          toast(t('settings.aiPerms.localDirsRemovedToast'));
        }
      });
      box.querySelectorAll('[data-pgrp-toggle]').forEach(hd=>hd.onclick=(ev)=>{
        if(ev.target.closest('.gselect,.ai-perm-batch'))return;
        const grpEl=hd.closest('.ai-perm-group');
        const gid=hd.dataset.pgrpToggle;
        if(!grpEl||!gid)return;
        const nextCollapsed=grpEl.classList.toggle('collapsed');
        const set=getCollapsedGroups();
        if(nextCollapsed)set.add(gid);else set.delete(gid);
        saveCollapsedGroups(set);
      });
      box.querySelectorAll('[data-pgrp-batch]').forEach(sel=>sel.onchange=async()=>{
        const gid=sel.dataset.pgrpBatch,val=sel.value;
        if(!val)return;
        const grp=groups.find(x=>x.id===gid);if(!grp)return;
        const patch={};
        (grp.tools||[]).forEach(item=>{patch[item.name]=val;});
        const next=await api.mcpUpdate(aiPermProfileId?{profileId:aiPermProfileId,toolPermissions:patch}:{toolPermissions:patch}).catch(()=>null);
        if(next){
          const grpEl=box.querySelector(`.ai-perm-group[data-pgrp="${CSS.escape(gid)}"]`);
          (grp.tools||[]).forEach(item=>{
            const row=grpEl?.querySelector(`.ai-perm-row[data-ptool-row="${CSS.escape(item.name)}"]`);
            row?.querySelectorAll('.ai-perm-opt').forEach(b=>b.classList.toggle('on',b.dataset.pstate===val));
          });
          updateAiPermStats(next,undefined);
          const grpTitle=tOr(`settings.aiPerms.groups.${grp.id}.title`,grp.title);
          const stateLbl=val==='allow'?t('settings.aiPerms.mcpStateAllow'):(val==='ask'?t('settings.aiPerms.mcpStateAsk'):t('settings.aiPerms.mcpStateDeny'));
          toast(t('settings.aiPerms.mcpBatchToast',{group:grpTitle,state:stateLbl}));
        }
      });
      box.querySelectorAll('[data-ptool]').forEach(btn=>btn.onclick=async()=>{
        const toolName=btn.dataset.ptool,state=btn.dataset.pstate;
        const next=await api.mcpUpdate(aiPermProfileId?{profileId:aiPermProfileId,toolPermissions:{[toolName]:state}}:{toolPermissions:{[toolName]:state}}).catch(()=>null);
        if(next){
          const row=btn.closest('.ai-perm-seg');
          row?.querySelectorAll('.ai-perm-opt').forEach(b=>b.classList.toggle('on',b.dataset.pstate===state));
          updateAiPermStats(next,undefined);
        }
      });
    };
    const populateAuditContainerFilter=(clients=[])=>{
      const auditSel=main.querySelector('#mcp-audit-filter');
      if(!auditSel)return;
      const cur=auditSel.value;
      const aiProfiles=(typeof getProfiles==='function'?getProfiles():[]).filter(p=>p&&(p.kind==='ai'||p.id==='muse'));
      const opts=[{value:'',label:t('settings.privacy.allAiContainers')}];
      for(const p of aiProfiles){
        opts.push({value:p.id,label:p.name||p.id});
      }
      const ownedClientIds=new Set(aiProfiles.map(p=>p.ownerClientId).filter(Boolean));
      for(const c of clients){
        if(!c?.id||ownedClientIds.has(c.id))continue;
        opts.push({value:'client:'+c.id,label:c.name||c.id});
      }
      auditSel.innerHTML=opts.map(o=>`<option value="${esc(o.value)}">${esc(o.label)}</option>`).join('');
      if(opts.some(o=>o.value===cur))auditSel.value=cur;
      auditSel._gsSync?.();
    };
    const renderPrivacyMcp=(st)=>{
      if(!st)return;
      populateAuditContainerFilter(st.clients||[]);
      renderAiPermissions(st);
    };
    if(main.querySelector('#mcp-audit-filter'))populateAuditContainerFilter([]);
    if(main.querySelector('#mcp-audit-list'))loadAuditLogs('');
    api.mcpStatus?.().then(st=>{if(st&&main.isConnected)renderPrivacyMcp(st);}).catch(()=>{});
    api.museStatus?.().then(st=>{if(st&&main.isConnected)renderMusePermissions(st);}).catch(()=>{});
    main.querySelector('#ai-perms-reset')?.addEventListener('click',()=>confirmDlg(t('settings.aiPerms.resetConfirmTitle'),t('settings.aiPerms.resetConfirmBody'),async()=>{
      const [st,mr]=await Promise.all([
        api.mcpUpdate(aiPermProfileId?{profileId:aiPermProfileId,resetToolPermissions:true}:{resetToolPermissions:true}).catch(()=>null),
        api.museAction?.('resetPermissions',aiPermProfileId?{profileId:aiPermProfileId}:{}).catch(()=>null),
      ]);
      if(mr?.ok&&mr.config)renderMusePermissions(mr.status||{...(lastMusePermState||{}),config:mr.config,permissionsByProfile:mr.config.permissionsByProfile});
      if(st)renderPrivacyMcp(st);
      if(st||mr?.ok)toast(t('settings.aiPerms.resetSuccessToast'));
    }));
    const auditSel=main.querySelector('#mcp-audit-filter');
    if(auditSel)auditSel.onchange=()=>loadAuditLogs(auditSel.value);
    main.querySelector('#mcp-audit-slow-only')?.addEventListener('change',()=>loadAuditLogs(auditSel?.value||''));
    main.querySelector('#mcp-audit-refresh')?.addEventListener('click',()=>loadAuditLogs(auditSel?.value||''));
    window._mcpAuditLiveRefresh=()=>{
      if(!main.isConnected||!main.querySelector('#mcp-audit-list'))return;
      clearTimeout(window._mcpAuditLiveTimer);
      window._mcpAuditLiveTimer=setTimeout(()=>{
        if(main.isConnected&&main.querySelector('#mcp-audit-list'))loadAuditLogs(auditSel?.value||'');
      },220);
    };
    if(!window._mcpAuditEventWired){
      window._mcpAuditEventWired=true;
      api.onMcpEvent?.(d=>{if(d?.type==='audit-log')window._mcpAuditLiveRefresh?.();});
    }
  }

  if(setTab==='notifications'&&!setSearchQuery.trim()){
    const saveNotifyInPlace=async(patch)=>{
      store.settings.notifications=Object.assign({enabled:true,dnd:false,style:'banner',sound:true,preview:'always',badge:true,unreadFallback:true,cooldownSec:12},store.settings.notifications||{},patch);
      await save();
    };
    const qAct=main.querySelector('#n-quick-act');
    if(qAct)qAct.onchange=async()=>{
      if(qAct.value==='test'){
        const r=await api.testNotification?.({title:t('settings.actions.testNotifyTitle'),body:t('settings.actions.testNotifyBody')}).catch(()=>null);
        if(r?.suppressed&&r.reason==='style-none')toast(t('settings.actions.notifyStyleNoneToast'));
        else if(r?.ok)toast(t('settings.actions.testNotifySent'));
        else toast(t('settings.actions.testNotifyFailedCheckOs',{os:api?.platform==='win32'?'Windows':'macOS'}));
      }else if(qAct.value==='mac'){
        await api.requestSysPerm('notifications').catch(()=>{});
        toast(t('settings.actions.openedOsNotifySettings',{os:api?.platform==='win32'?'Windows':'macOS'}));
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
      if(!raw){toast(t('settings.actions.enterSiteDomainOrUrl'));return;}
      const url=/^https?:\/\//i.test(raw)?raw:('https://'+raw);
      const sk=siteKeyOf(url);
      if(!sk){toast(t('settings.actions.invalidUrlFormat'));return;}
      const res=await api.setSiteNotify?.(sk,{url,title:title||sk,enabled:true}).catch(()=>null);
      if(res?.ok){
        store.notifySites=res.notifySites||store.notifySites||{};
        notifyOpenKey=sk;
        toast(t('settings.actions.siteAdded',{name:title||sk}));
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
        toast(t(nextBg?'settings.actions.bgKeepAliveEnabled':'settings.actions.bgKeepAliveDisabled'));
      }
    });
    main.querySelectorAll('[data-nsite-act]').forEach(sel=>sel.onchange=async()=>{
      const sk=sel.dataset.nsiteAct,act=sel.value,u=sel.dataset.nurl,siteTitle=sel.dataset.ntitle;
      if(act==='test'){
        const r=await api.testNotification?.({siteKey:sk,url:u,siteTitle,body:t('settings.actions.siteTestNotifyBody',{site:siteTitle})}).catch(()=>null);
        if(r?.suppressed&&r.reason==='style-none')toast(t('settings.actions.siteNotifyStyleNone'));
        else if(r?.ok)toast(t('settings.actions.testNotifySent'));
        else toast(t('settings.actions.sendFailed'));
      }else if(act==='open'){
        openWeb(u,siteTitle,false);
      }else if(act==='clear'){
        await api.clearSiteBadge?.(sk).catch(()=>{});
        toast(t('settings.actions.unreadBadgeCleared'));refreshSettingsMain(body);
      }else if(act==='reset'){
        const res=await api.removeSiteNotify?.(sk).catch(()=>null);
        if(res?.ok){
          store.notifySites=res.notifySites||{};badgeBgSites=res.bgSites||badgeBgSites;
          toast(t('settings.actions.defaultRulesRestored'));refreshSettingsMain(body);
        }
      }
    });
  }

  if(setTab==='permissions'&&!setSearchQuery.trim()){
    const fmtPerm=st=>{
      if(st==='granted')return [t('settings.actions.permGranted'),'ok'];
      if(st==='denied'||st==='restricted')return [t('settings.actions.permDenied'),'err'];
      if(st==='not-determined')return [t('settings.actions.permNotDetermined'),'warn'];
      if(st==='available')return [t('settings.actions.permAvailable'),'ok'];
      if(st==='unavailable')return [t('settings.actions.permUnavailable'),'sys'];
      return [t('settings.permissions.sysManaged'),'sys'];
    };
    const refreshPerms=async()=>{
      const p=await api.getSysPerms().catch(()=>null);
      if(!p||!main.isConnected)return;
      ['localNetwork','calendar','camera','microphone','screen','touchId'].forEach(k=>{
        const el=main.querySelector('#pst-'+k);if(!el)return;
        const [txt,cls]=fmtPerm(p[k]);
        el.textContent=txt;el.className='perm-st '+cls;
        const btn=main.querySelector('#pbtn-'+k);
        if(btn)btn.textContent=t(p[k]==='not-determined'?'settings.actions.permRequestBtn':'settings.permissions.openSettings');
      });
    };
    refreshPerms();
    main.querySelectorAll('[data-preq]').forEach(btn=>btn.onclick=async()=>{
      const k=btn.dataset.preq;
      const r=await api.requestSysPerm(k).catch(()=>null);
      if(k==='touchId'){
        if(r?.ok)toast(t('settings.actions.touchIdPassed'));
        else if(!r?.canceled)toast(t('settings.actions.touchIdUnsupported'));
      }else if(r?.opened){toast(t('settings.actions.openedOsSettings',{os:api?.platform==='win32'?'Windows':'macOS'}));}
      else if(r?.status==='granted'){toast(t('settings.actions.permGrantedToast'));}
      refreshPerms();
    });
  }

  main.querySelector('#set-open-datadir')?.addEventListener('click',()=>api.openDataDir());
  main.querySelector('#set-open-logsdir')?.addEventListener('click',()=>api.openLogsDir?.());
  if(main.querySelector('#app-ver')||main.querySelector('#set-sys-info-btn')){
    let activeRepo='';
    let latestDownloadUrl='';
    let currentReleaseNotes='';
    let showingCurrentNotes=false;
    let lastAppInfo=null;
    const wireNotesLinks=notesBox=>{
      if(!notesBox||notesBox.dataset.extWired)return;
      notesBox.dataset.extWired='1';
      notesBox.addEventListener('click',ev=>{
        const a=ev.target?.closest?.('a[data-ext-url]');
        if(!a)return;
        ev.preventDefault();
        const u=a.dataset.extUrl;
        if(u&&/^https?:\/\//i.test(u))api.openExternal?.(u);
      });
    };
    const fmtBytes=b=>b>=1048576?(b/1048576).toFixed(2)+' MB':(b>=1024?(b/1024).toFixed(1)+' KB':b+' B');
    const fmtRelChecked=ts=>{
      if(!ts)return '';
      const diffMin=Math.max(0,Math.floor((Date.now()-new Date(ts).getTime())/60000));
      if(diffMin<1)return t('settings.about.checkedJustNow');
      if(diffMin<60)return t('settings.about.checkedMinsAgo',{mins:diffMin});
      const diffHr=Math.floor(diffMin/60);
      if(diffHr<24)return t('settings.about.checkedHoursAgo',{hours:diffHr});
      return new Date(ts).toLocaleTimeString(typeof getLocale==='function'?getLocale():undefined,{hour:'2-digit',minute:'2-digit',hour12:false});
    };
    const renderUpdateState=st=>{
      if(!st)return;
      const txt=main.querySelector('#upd-status-txt');
      const dlBtn=main.querySelector('#set-download-upd');
      const notesRow=main.querySelector('#upd-notes-row');
      const notesBox=main.querySelector('#upd-notes-box');
      if(st.repo){activeRepo=st.repo;const rh=main.querySelector('#set-repo-hint');if(rh)rh.textContent=st.repo;}
      if(!txt)return;
      if(st.status==='checking'){
        txt.textContent=t('settings.actions.checkingGithubUpdate');
      }else if(st.status==='available'){
        const verLabel=st.latestDisplayVersion||st.tagName||st.latestVersion;
        txt.textContent=t('settings.actions.newVersionFound',{latest:verLabel,current:st.displayVersion||'V1.0'});
        latestDownloadUrl=st.downloadUrl||st.releaseUrl||'';
        if(dlBtn)dlBtn.style.display=latestDownloadUrl?'':'none';
        if(notesRow&&notesBox&&st.releaseNotes){
          showingCurrentNotes=false;
          notesRow.style.display='';
          notesBox.innerHTML=renderReleaseNotesMd(st.releaseNotes);
          wireNotesLinks(notesBox);
        }
      }else if(st.status==='up-to-date'){
        const rel=fmtRelChecked(st.checkedAt);
        const label=rel?`${t('settings.about.upToDateShort')} · ${rel}`:t('settings.about.upToDateShort');
        txt.textContent=label;
        txt.title=label;
        if(dlBtn)dlBtn.style.display='none';
        if(notesRow&&!showingCurrentNotes)notesRow.style.display='none';
      }else if(st.status==='unconfigured'){
        txt.textContent=st.error||t('settings.actions.repoUnconfigured');
        if(dlBtn)dlBtn.style.display='none';
      }else if(st.status==='error'){
        txt.textContent=st.error||t('settings.actions.checkUpdateFailed');
        if(dlBtn)dlBtn.style.display='none';
      }
    };
    api.appInfo().then(info=>{
      lastAppInfo=info;
      const a=main.querySelector('#app-ver'),rh=main.querySelector('#set-repo-hint');
      if(a)a.textContent=info.displayVersion||('V'+info.version);
      activeRepo=info.defaultRepo||'qingxingLi/panvo';
      if(rh)rh.textContent=activeRepo;
      currentReleaseNotes=info.currentReleaseNotes||'';
    });
    main.querySelector('#set-sys-info-btn')?.addEventListener('click',()=>{
      const info=lastAppInfo||{};
      const rtStr=info.platform?`${info.platform==='darwin'?'macOS':(info.platform==='win32'?'Windows':info.platform)} (${info.arch||''})`:'—';
      window.openSettingsSheet({
        title:t('settings.about.systemInfoTitle'),
        bodyHtml:`<div class="setgroup">
          <div class="setrow"><span class="set-lbl">${esc(t('settings.about.chromiumKernel'))}</span><div class="sp"></div><div class="set-ctl"><span class="set-val">${esc(info.chrome?'Chromium '+info.chrome:'—')}</span></div></div>
          <div class="setrow"><span class="set-lbl">${esc(t('settings.about.electronFramework'))}</span><div class="sp"></div><div class="set-ctl"><span class="set-val">${esc(info.electron?'Electron '+info.electron:'—')}</span></div></div>
          <div class="setrow"><span class="set-lbl">${esc(t('settings.about.runtimeEnv'))}</span><div class="sp"></div><div class="set-ctl"><span class="set-val">${esc(rtStr)}</span></div></div>
          <div class="setrow"><span class="set-lbl">${esc(t('settings.browser.loginPersistence'))}</span><div class="sp"></div><div class="set-ctl"><span class="perm-st ok">${esc(t('settings.browser.enabledBadge'))}</span></div></div>
        </div>`,
      });
    });
    main.querySelector('#set-cur-notes')?.addEventListener('click',()=>{
      const notesRow=main.querySelector('#upd-notes-row');
      const notesBox=main.querySelector('#upd-notes-box');
      if(!notesRow||!notesBox)return;
      if(showingCurrentNotes&&notesRow.style.display!=='none'){
        showingCurrentNotes=false;
        notesRow.style.display='none';
        return;
      }
      if(!currentReleaseNotes){toast(t('settings.actions.noLocalReleaseNotes'));return;}
      showingCurrentNotes=true;
      notesRow.style.display='';
      notesBox.innerHTML=renderReleaseNotesMd(currentReleaseNotes);
      wireNotesLinks(notesBox);
    });
    api.getUpdateState?.().then(renderUpdateState).catch(()=>{});
    const refreshLogStats=()=>{api.getLogStats?.().then(st=>{const el=main.querySelector('#set-log-stats');if(el&&st)el.textContent=t('settings.actions.logStatsText',{count:st.fileCount||0,size:fmtBytes(st.totalBytes||0)});}).catch(()=>{});};
    refreshLogStats();
    const autoSw=main.querySelector('#set-auto-update');
    autoSw?.addEventListener('click',()=>{
      const on=!autoSw.classList.contains('on');
      autoSw.classList.toggle('on',on);
      autoSw.setAttribute('aria-checked',String(on));
      store.settings.autoCheckUpdates=on;
      save();
      toast(t(on?'settings.actions.autoUpdateEnabled':'settings.actions.autoUpdateDisabled'));
    });
    const chkBtn=main.querySelector('#set-check-upd');
    chkBtn?.addEventListener('click',async()=>{
      if(chkBtn.disabled)return;
      chkBtn.disabled=true;chkBtn.textContent=t('common.checking');
      renderUpdateState({status:'checking'});
      try{
        const res=await api.checkUpdate({manual:true,repo:activeRepo||'qingxingLi/panvo'});
        renderUpdateState(res);
        if(res?.status==='available')toast(t('settings.actions.newVersionToast',{version:res.latestDisplayVersion||res.latestVersion}));
        else if(res?.status==='up-to-date')toast(t('settings.actions.alreadyLatestToast'));
        else if(res?.error)toast(res.error);
      }catch(err){toast(err?.message||t('settings.actions.checkUpdateFailed'));}
      finally{chkBtn.disabled=false;chkBtn.textContent=t('settings.about.checkUpdates');}
    });
    main.querySelector('#set-download-upd')?.addEventListener('click',()=>{if(latestDownloadUrl)api.openExternal?.(latestDownloadUrl);});
    const expBtn=main.querySelector('#set-export-logs');
    expBtn?.addEventListener('click',async()=>{
      if(expBtn.disabled)return;
      expBtn.disabled=true;
      try{
        const res=await api.exportLogs();
        if(res?.ok){toast(t('settings.actions.logsExportedToast',{count:res.entryCount,size:fmtBytes(res.bytes||0)}));refreshLogStats();}
        else if(!res?.canceled){toast(res?.error||t('settings.actions.logsExportFailed'));}
      }catch(err){toast(err?.message||t('settings.actions.logsExportFailed'));}
      finally{expBtn.disabled=false;}
    });
    main.querySelector('#set-open-repo')?.addEventListener('click',()=>{
      const clean=(activeRepo||'qingxingLi/panvo').replace(/^https?:\/\/github\.com\//i,'').replace(/\.git$/,'').replace(/\/$/,'');
      api.openExternal?.(`https://github.com/${clean}`);
    });
    main.querySelector('#set-open-issues')?.addEventListener('click',()=>{
      const clean=(activeRepo||'qingxingLi/panvo').replace(/^https?:\/\/github\.com\//i,'').replace(/\.git$/,'').replace(/\/$/,'');
      if(!clean||!clean.includes('/')){toast(t('settings.actions.fillGithubRepoFirst'));return;}
      api.openExternal?.(`https://github.com/${clean}/issues`);
    });
    main.querySelector('#set-copy-feedback-email')?.addEventListener('click',()=>{
      api.copyText?.('qingxingli1219@gmail.com');
      toast(t('settings.actions.feedbackEmailCopied'));
    });
  }
  hydrateIcons(main);
  translateDOM(main);
  upgradeSettingsPills(main);
}
function renderReleaseNotesMd(md){
  const inline=s=>{
    let out=esc(s);
    out=out.replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g,(_,lbl,url)=>{
      const labelHtml=lbl.replace(/`([^`]+)`/g,'<code>$1</code>');
      return `<a href="${url}" data-ext-url="${url}">${labelHtml}</a>`;
    });
    out=out.replace(/\*\*([^*]+)\*\*/g,'<strong>$1</strong>');
    out=out.replace(/`([^`]+)`/g,'<code>$1</code>');
    return out;
  };
  const lines=String(md||'').replace(/\r\n?/g,'\n').split('\n');
  const html=[];
  let inList=false;
  const closeList=()=>{if(inList){html.push('</ul>');inList=false;}};
  for(const raw of lines){
    const line=raw.trim();
    if(!line){closeList();continue;}
    if(/^---+$/.test(line)){closeList();html.push('<hr>');continue;}
    const hm=line.match(/^(#{1,4})\s+(.+)$/);
    if(hm){
      closeList();
      const tag=hm[1].length<=2?'h4':'h5';
      html.push(`<${tag}>${inline(hm[2])}</${tag}>`);
      continue;
    }
    const lm=line.match(/^[-*•]\s+(.+)$/);
    if(lm){
      if(!inList){html.push('<ul>');inList=true;}
      html.push(`<li>${inline(lm[1])}</li>`);
      continue;
    }
    closeList();
    html.push(`<p>${inline(line)}</p>`);
  }
  closeList();
  return html.join('');
}
let setNavStack=[];
let setNavIdx=-1;
function getSettingsNavSnapshot(){
  const extId=window.panvoExtSettingsState?.getSelectedId?.()||'';
  const agentView=window.panvoAgentSettingsState?.getView?.()||'main';
  const agentProv=window.panvoAgentSettingsState?.getProvider?.()||'';
  return {
    tab:setTab,
    sub:setSubPage,
    aiPermProfileId:aiPermProfileId||'',
    extId:setTab==='extensions'?extId:'',
    agentView:setTab==='ai'&&setSubPage==='ai-agent'?agentView:'main',
    agentProv:setTab==='ai'&&setSubPage==='ai-agent'?agentProv:'',
    scroll:0,
  };
}
function sameSettingsNav(a,b){
  return !!a&&!!b&&a.tab===b.tab&&a.sub===b.sub&&a.aiPermProfileId===b.aiPermProfileId&&a.extId===b.extId&&a.agentView===b.agentView&&a.agentProv===b.agentProv;
}
function syncSettingsNavBar(body,customTitle,customMetaHtml){
  const b=body||windows.get('sys:settings')?.el?.querySelector('.winbody');
  if(!b)return;
  const backBtn=b.querySelector('#set-nav-back');
  const fwdBtn=b.querySelector('#set-nav-fwd');
  const titleEl=b.querySelector('#set-nav-title');
  const metaEl=b.querySelector('#set-nav-meta');
  if(backBtn)backBtn.disabled=setNavIdx<=0;
  if(fwdBtn)fwdBtn.disabled=setNavIdx<0||setNavIdx>=setNavStack.length-1;
  if(titleEl){
    const nextTitle=typeof customTitle==='string'&&customTitle?customTitle:(typeof getSettingsPageTitle==='function'?getSettingsPageTitle():setTabLabel(setTab));
    titleEl.textContent=nextTitle;
  }
  if(metaEl&&customMetaHtml!==undefined){
    metaEl.innerHTML=customMetaHtml||'';
  }
}
function pushSettingsNav(body){
  if(setSearchQuery.trim()){syncSettingsNavBar(body);return;}
  const b=body||windows.get('sys:settings')?.el?.querySelector('.winbody');
  const main=b?.querySelector('#setmain');
  if(setNavIdx>=0&&setNavStack[setNavIdx]&&main)setNavStack[setNavIdx].scroll=main.scrollTop;
  const snap=getSettingsNavSnapshot();
  if(setNavIdx>=0&&sameSettingsNav(setNavStack[setNavIdx],snap)){syncSettingsNavBar(b);return;}
  setNavStack=setNavStack.slice(0,setNavIdx+1);
  setNavStack.push(snap);
  if(setNavStack.length>40)setNavStack.shift();
  setNavIdx=setNavStack.length-1;
  syncSettingsNavBar(b);
}
function applySettingsNavSnapshot(body,snap){
  if(!body||!snap)return;
  setSearchQuery='';
  const qIn=body.querySelector('#set-q');if(qIn)qIn.value='';
  setTab=snap.tab||'general';
  setSubPage=snap.sub||'';
  aiPermProfileId=snap.aiPermProfileId||'';
  window.panvoExtSettingsState?.setSelectedId?.(snap.extId||'');
  window.panvoAgentSettingsState?.setState?.(snap.agentView||'main',snap.agentProv||'');
  body.querySelectorAll('.setitem').forEach(el=>el.classList.toggle('on',el.dataset.tab===setTab));
  refreshSettingsMain(body,true,snap.scroll||0);
}
function goSettingsBack(body){
  if(setNavIdx<=0)return;
  const main=body?.querySelector('#setmain');
  if(main&&setNavStack[setNavIdx])setNavStack[setNavIdx].scroll=main.scrollTop;
  setNavIdx--;
  applySettingsNavSnapshot(body,setNavStack[setNavIdx]);
}
function goSettingsForward(body){
  if(setNavIdx<0||setNavIdx>=setNavStack.length-1)return;
  const main=body?.querySelector('#setmain');
  if(main&&setNavStack[setNavIdx])setNavStack[setNavIdx].scroll=main.scrollTop;
  setNavIdx++;
  applySettingsNavSnapshot(body,setNavStack[setNavIdx]);
}
window.panvoSettingsNav={
  push:(body)=>pushSettingsNav(body),
  sync:(body,title,metaHtml)=>syncSettingsNavBar(body,title,metaHtml),
  back:(body)=>goSettingsBack(body),
  forward:(body)=>goSettingsForward(body),
};
function refreshSettingsMain(body,animate=false,targetScroll=null){
  const main=body?.querySelector('#setmain');if(!main)return;
  closeAllGlassSelects();
  const nextScroll=targetScroll!==null?targetScroll:(animate?0:main.scrollTop);
  main.innerHTML=`<div class="set-inner${animate?' setmain-anim':''}">${settingsPane()}</div>`;
  wireSettingsPane(body);
  main.scrollTop=nextScroll;
  const navBar=body?.querySelector('#set-nav-bar');
  if(navBar)navBar.classList.toggle('scrolled',nextScroll>4);
  if(nextScroll>0)requestAnimationFrame(()=>{if(main.isConnected){main.scrollTop=nextScroll;if(navBar)navBar.classList.toggle('scrolled',main.scrollTop>4);}});
}
function switchSettingsTab(body,tabId,keepSub=false){
  setTab=tabId;
  if(!keepSub){
    setSubPage='';
    aiPermProfileId='';
  }
  if(tabId!=='extensions')window.panvoExtSettingsState?.setSelectedId?.('');
  if(tabId!=='ai'||setSubPage!=='ai-agent')window.panvoAgentSettingsState?.setState?.('main','');
  body.querySelectorAll('.setitem').forEach(el=>el.classList.toggle('on',el.dataset.tab===tabId));
  pushSettingsNav(body);
  refreshSettingsMain(body,true,0);
}
function wireSettings(body){
  if(!setNavStack.length){
    setNavStack=[getSettingsNavSnapshot()];
    setNavIdx=0;
  }
  body.querySelector('#set-nav-back')?.addEventListener('click',()=>goSettingsBack(body));
  body.querySelector('#set-nav-fwd')?.addEventListener('click',()=>goSettingsForward(body));
  const main=body.querySelector('#setmain');
  const navBar=body.querySelector('#set-nav-bar');
  if(main&&navBar){
    main.addEventListener('scroll',()=>{navBar.classList.toggle('scrolled',main.scrollTop>4);},{passive:true});
  }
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

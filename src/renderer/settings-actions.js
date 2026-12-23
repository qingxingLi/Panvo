// System apps: System window launcher & Settings event wiring
const SYSTEM={
 settings:{title:'设置',icon:'settings',w:880,h:600},
 store:{title:'Panvo 商店',icon:'store',w:980,h:650},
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
      const btnRestSt='min-width:68px;justify-content:center;text-align:center;white-space:nowrap;flex:none';
      const btnDelSt='min-width:86px;justify-content:center;text-align:center;white-space:nowrap;flex:none';
      body.innerHTML=`<div style="height:100%;display:flex;flex-direction:column;overflow:hidden"><div style="display:flex;justify-content:space-between;align-items:center;padding:18px 18px 14px;flex:none">
      <b>${list.length} 个项目</b><button class="btn danger" id="trash-empty">清空回收站</button></div>
      <div class="list" style="flex:1;min-height:0;overflow-y:auto;scrollbar-gutter:stable;padding:0 10px 18px 18px">${list.map((b,i)=>{
        if(b?.type==='extension'){
          const name=b.name||b.title||'未命名扩展';
          const ic=/^(?:data:image\/|chrome-extension:\/\/|https?:\/\/)/i.test(String(b.icon||''))?esc(b.icon):'';
          const iconTile=`<div class="tile" style="width:38px;height:38px;flex:none;background:linear-gradient(180deg,#6366f1,#4f46e5);color:#fff;position:relative;overflow:hidden;border-radius:10px;display:flex;align-items:center;justify-content:center"><span class="ext-ic-fb" style="display:flex;width:100%;height:100%;align-items:center;justify-content:center">${svg('puzzle',18)}</span>${ic?`<img class="ext-ic-img" src="${ic}" alt="" style="position:absolute;inset:0;width:100%;height:100%;object-fit:cover;display:none;background:var(--card)">`:''}</div>`;
          const sub=`浏览器插件${b.version?' · v'+b.version:''}`;
          return `<div class="row" style="align-items:center;gap:12px;padding:10px 12px">${iconTile}
            <div style="min-width:0;flex:1;display:flex;flex-direction:column;gap:2px;overflow:hidden">
              <b style="font-size:13.5px;font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;display:block" title="${esc(name)}">${esc(name)}</b>
              <span class="u" style="font-size:12px;color:var(--muted);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;display:block">${esc(sub)}</span>
            </div>
            <span style="margin-left:12px;display:flex;align-items:center;gap:8px;flex:none"><button class="btn ghost" style="${btnRestSt}" data-restore="${i}">恢复</button>
            <button class="btn danger" style="${btnDelSt}" data-del="${i}">彻底删除</button></span></div>`;
        }
        return `<div class="row" style="align-items:center;gap:12px;padding:10px 12px">${tileHTML(b.title,b.url)}
        <div style="min-width:0;flex:1;display:flex;flex-direction:column;gap:2px;overflow:hidden">
          <b style="font-size:13.5px;font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;display:block" title="${esc(b.title)}">${esc(b.title)}</b>
          <span class="u" style="font-size:12px;color:var(--muted);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;display:block" title="${esc(b.url)}">${esc(b.url)}</span>
        </div>
        <span style="margin-left:12px;display:flex;align-items:center;gap:8px;flex:none"><button class="btn ghost" style="${btnRestSt}" data-restore="${i}">恢复</button>
        <button class="btn danger" style="${btnDelSt}" data-del="${i}">删除</button></span></div>`;
      }).join('')||'<p style="color:var(--muted)">回收站是空的</p>'}</div></div>`;
      hydrateIcons(body);body.querySelectorAll('.row .tile').forEach(t=>{t.style.width='38px';t.style.height='38px';t.style.fontSize='16px';t.style.flex='none'});
      body.querySelectorAll('img.ext-ic-img').forEach(img=>{
        const show=()=>{if(img.naturalWidth>0){img.style.display='block';img.style.opacity='1';img.style.transform='none';img.classList.add('ready');const fb=img.parentElement?.querySelector('.ext-ic-fb');if(fb)fb.style.display='none';}else img.remove();};
        const fail=()=>{img.remove();};
        img.addEventListener('load',show,{once:true});
        img.addEventListener('error',fail,{once:true});
        if(img.complete){if(img.naturalWidth>0)show();else fail();}
      });
      body.querySelectorAll('[data-restore]').forEach(btn=>btn.onclick=async()=>{
        const idx=+btn.dataset.restore;
        const b=store.trash[idx];if(!b)return;
        if(b.type==='extension'){
          const name=b.name||b.title||'未命名扩展';
          const tid=b.trashId||b.id;
          btn.disabled=true;
          const r=await api.restoreTrashedExt?.(tid).catch(()=>null);
          if(r?.ok){
            if(Array.isArray(r.trash))store.trash=r.trash;
            else store.trash=store.trash.filter(x=>(x.trashId||x.id)!==tid);
            toast('已恢复插件：'+(r.name||name));
            if(typeof syncAllExtUiState==='function')syncAllExtUiState();
            else refreshAllPinnedExtBars();
            fillSystem('trash',true);
          }else{
            btn.disabled=false;
            toast('恢复失败：'+(r?.error||''));
          }
          return;
        }
        store.trash.splice(idx,1);
        b.onDesktop=!!b.onDesktop;
        store.bookmarks.push(b);
        save();renderDesktop();renderDock();renderLaunchpad($('#lp-search')?.value.trim()||'',true);fillSystem('trash',true);
        toast(b.title+(b.onDesktop?' 已恢复到桌面与启动台':' 已恢复到启动台'));
      });
      body.querySelectorAll('[data-del]').forEach(btn=>btn.onclick=()=>{
        const idx=+btn.dataset.del;
        const b=store.trash[idx];if(!b)return;
        if(b.type==='extension'){
          const name=b.name||b.title||'未命名扩展';
          const tid=b.trashId||b.id;
          confirmDlg('彻底删除插件',`彻底删除「${name}」？此操作将永久删除磁盘文件与用户数据，无法恢复。`,async()=>{
            const r=await api.purgeTrashedExt?.(tid).catch(()=>null);
            if(r?.ok){
              if(Array.isArray(r.trash))store.trash=r.trash;
              else store.trash=store.trash.filter(x=>(x.trashId||x.id)!==tid);
              toast('已彻底删除插件');
              if(typeof syncAllExtUiState==='function')syncAllExtUiState();
              fillSystem('trash',true);
            }else toast('删除失败：'+(r?.error||''));
          });
          return;
        }
        confirmDlg('永久删除',`永久删除「${b.title}」？`,()=>{store.trash.splice(idx,1);save();renderDesktop();renderDock();fillSystem('trash',true)});
      });
      body.querySelector('#trash-empty').onclick=()=>{
        const cur=Array.isArray(store.trash)?store.trash:[];
        if(!cur.length)return;
        const extItems=cur.filter(x=>x?.type==='extension');
        confirmDlg('清空回收站',extItems.length?'永久删除全部项目？已移入回收站的插件将被彻底清除文件与数据。':'永久删除全部项目？',async()=>{
          for(const it of extItems){await api.purgeTrashedExt?.(it.trashId||it.id).catch(()=>null);}
          store.trash=[];await save();renderDesktop();renderDock();
          if(typeof syncAllExtUiState==='function')syncAllExtUiState();
          fillSystem('trash',true);
        });
      };
      if(typeof translateDOM==='function')translateDOM(body);
    };
    renderTrashBody();
    if(!skipSync){
      api.getStore?.().then(s=>{if(Array.isArray(s?.trash)){store.trash=s.trash;if(windows.has('sys:trash'))renderTrashBody();}}).catch(()=>{});
    }
  }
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

  if(window._panvoKbdRecCleanup){window._panvoKbdRecCleanup();window._panvoKbdRecCleanup=null;}
  main.querySelectorAll('.set-kbd[data-sc-id]').forEach(el=>el.onclick=()=>{
    if(window._panvoKbdRecCleanup){window._panvoKbdRecCleanup();window._panvoKbdRecCleanup=null;}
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
  const winCloseSel=main.querySelector('#set-win-close-action');
  if(winCloseSel)winCloseSel.onchange=()=>{
    store.settings.winCloseAction=winCloseSel.value;
    save();
    toast(winCloseSel.value==='tray'?'关闭主窗口时将最小化到后台托盘':winCloseSel.value==='quit'?'关闭主窗口时将直接退出 Panvo':'关闭主窗口时将每次询问');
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
      const isWin=api?.platform==='win32';
      if(r?.ok){
        defBrTxt.textContent=r.openedSettings?'请在系统设置中选择':'请在系统弹窗确认';
        toast(r.openedSettings?'已打开 Windows 默认应用设置，请选择 Panvo':'已请求设为默认浏览器');
        setTimeout(syncDefBr,800);
        setTimeout(syncDefBr,2200);
        setTimeout(syncDefBr,4500);
      }else toast(isWin?'请在 Windows「设置 → 应用 → 默认应用」中将 Panvo 设为默认浏览器':'请在 macOS「系统设置 → 桌面与程序坞 → 默认网页浏览器」中切换');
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
  const langRestartRow=main.querySelector('#set-lang-restart-row');
  const langRelaunchBtn=main.querySelector('#set-lang-relaunch');
  if(langRelaunchBtn)langRelaunchBtn.onclick=()=>{api.relaunchApp?.();};
  if(langSel)langSel.onchange=async()=>{
    store.settings.language=langSel.value;
    if(langRestartRow)langRestartRow.style.display='';
    applyUILanguage(body);
    await save();
    toast(langSel.value==='en-US'?'Language updated (new extension popups updated; restart to fully apply)':(langSel.value==='zh-TW'?'語言偏好已更新（新開啟的擴充彈窗已生效；重啟以完整套用）':'语言偏好已更新（新打开的扩展弹窗已生效；重启以完全应用）'));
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
  main.querySelectorAll('[data-panvo-wall]').forEach(el=>el.onclick=()=>{
    applyBuiltinWallpaper(el.dataset.panvoWall);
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
      store.settings.globalExtDefaults=Object.assign({adBlock:true,allowCopy:false,darkAdapt:true,videoBoost:false},store.settings.globalExtDefaults||{});
      const on=!store.settings.globalExtDefaults[k];
      store.settings.globalExtDefaults[k]=on;
      if(k==='darkAdapt')store.settings.darkAdaptUserSet=true;
      for(const p of Object.values(store.sitePrefs||{})){if(p?.extensions)delete p.extensions[k]}
      sw.classList.toggle('on',on);
      sw.setAttribute('aria-checked',String(on));
      await save();
      toast(`已${on?'开启':'关闭'}「${sw.dataset.gextName||k}」`);
    });
    const extInst=main.querySelector('#set-ext-inst');
    const syncExtUi=()=>typeof syncAllExtUiState==='function'?syncAllExtUiState():refreshAllPinnedExtBars();
    const loadExtList=async()=>{
      const list=await api.listExtensions().catch(()=>[]);
      const globalIds=new Set(store.pinnedExtensions||[]);
      const box=main.querySelector('#set-ext-list');
      const bindExtIcons=root=>root?.querySelectorAll('img.ext-ic-img').forEach(img=>{
        const show=()=>{if(img.naturalWidth>0){img.style.display='block';img.style.opacity='1';img.style.transform='none';img.classList.add('ready');const fb=img.parentElement?.querySelector('.ext-ic-fb');if(fb)fb.style.display='none';}else img.remove();};
        const fail=()=>{img.remove();};
        img.addEventListener('load',show,{once:true});
        img.addEventListener('error',fail,{once:true});
        if(img.complete){if(img.naturalWidth>0)show();else fail();}
      });
      if(box&&box.isConnected){
        box.innerHTML=list.length?list.map(x=>{
          const uiUrl=x.optionsUrl||x.popupUrl||'';
          const sic=/^(?:data:image\/|chrome-extension:\/\/|https?:\/\/)/i.test(String(x.icon||''))?esc(x.icon):'';
          const icHtml=`<span style="width:36px;height:36px;border-radius:9px;flex:none;background:linear-gradient(180deg,#6366f1,#4f46e5);color:#fff;position:relative;overflow:hidden;display:inline-flex;align-items:center;justify-content:center;box-shadow:0 0 0 1px var(--line)"><span class="ext-ic-fb" style="display:inline-flex;width:100%;height:100%;align-items:center;justify-content:center">${svg('puzzle',17)}</span>${sic?`<img class="ext-ic-img" src="${sic}" alt="" style="position:absolute;inset:0;width:100%;height:100%;object-fit:cover;display:none;background:var(--card)">`:''}</span>`;
          const hasSp=x.hasSidePanel===true;
          const spOn=x.sidePanelEnabled===true;
          const pinned=globalIds.has(x.id);
          return `<div class="setrow" style="min-height:56px;padding:10px 14px;gap:12px;align-items:center">
            ${icHtml}
            <div style="flex:1;min-width:0;display:flex;flex-direction:column;gap:2px;overflow:hidden">
              <span style="font-size:13.5px;font-weight:600;color:var(--ink);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;display:block" title="${esc(x.name)}">${esc(x.name)}</span>
              <span style="font-size:11.5px;color:var(--muted);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;display:block">v${esc(x.version||'1.0')}</span>
            </div>
            <div class="set-ctl" style="flex:none;display:flex;align-items:center;gap:8px;margin-left:8px">
              ${hasSp?`<span style="font-size:12px;color:var(--muted);white-space:nowrap">扩展小窗</span><div class="gswitch ${spOn?'on':''}" data-ext-sp-sw="${esc(x.id)}" role="switch" aria-checked="${spOn}" title="扩展小窗"><i></i></div>`:''}
              ${uiUrl?`<button class="btn sm" style="white-space:nowrap;flex:none" data-ext-opt="${esc(uiUrl)}" data-ext-name="${esc(x.name)}" title="打开插件选项页">选项</button>`:''}
              <button class="btn sm" style="white-space:nowrap;flex:none" data-ext-pin="${esc(x.id)}" title="${pinned?'取消固定':'固定到工具栏'}">${pinned?'已固定':'固定'}</button>
              <button class="btn danger sm" style="white-space:nowrap;flex:none" data-rm-ext="${esc(x.id)}" data-rm-path="${esc(x.path||'')}" data-rm-name="${esc(x.name)}">移入回收站</button>
            </div>
          </div>`;
        }).join(''):'<div class="setrow" style="color:var(--muted)">尚未加载本地 Chrome 扩展</div>';
        bindExtIcons(box);
        box.querySelectorAll('[data-ext-sp-sw]').forEach(sw=>sw.onclick=async()=>{
          const id=sw.dataset.extSpSw;
          const next=!sw.classList.contains('on');
          const r=await api.setExtSidePanelEnabled?.(id,next).catch(()=>null);
          if(r&&r.ok===false){toast('操作失败：'+(r.error||''));return}
          sw.classList.toggle('on',next);sw.setAttribute('aria-checked',String(next));
          toast(next?'已开启扩展小窗':'已关闭扩展小窗');
          syncExtUi();
        });
        box.querySelectorAll('[data-ext-opt]').forEach(btn=>btn.onclick=()=>{
          openWeb(btn.dataset.extOpt,btn.dataset.extName||'插件管理',true,btn,null,true,{newWindow:true});
        });
        box.querySelectorAll('[data-ext-pin]').forEach(btn=>btn.onclick=async()=>{
          const id=btn.dataset.extPin;
          const r=await api.togglePinExtension?.(id,'').catch(()=>null);
          if(r?.ok){
            store.pinnedExtensions=r.pinnedExtensions||[];
            syncExtUi();
            loadExtList();
          }
        });
        box.querySelectorAll('[data-rm-ext]').forEach(btn=>btn.onclick=async()=>{
          const rmId=btn.dataset.rmExt,rmPath=btn.dataset.rmPath,rmName=btn.dataset.rmName||'扩展';
          const r=await api.removeExtension(rmId,rmPath).catch(()=>null);
          if(r?.ok){
            store.pinnedExtensions=r.pinnedExtensions||(store.pinnedExtensions||[]).filter(x=>x!==rmId);
            Object.values(store.sitePrefs||{}).forEach(p=>{if(Array.isArray(p?.pinnedExtensions))p.pinnedExtensions=p.pinnedExtensions.filter(x=>x!==rmId)});
            toast(`「${rmName}」已移入回收站，可随时恢复；如需彻底清除文件与数据，请在回收站删除`);
            syncExtUi();
            loadExtList();
          }else toast('移除失败：'+(r?.error||''));
        });
        if(typeof translateDOM==='function')translateDOM(box);
      }
      renderExtPinConfig(list);
    };
    const renderExtPinConfig=(list)=>{
      const gBox=main.querySelector('#set-ext-global-pins');
      const sBox=main.querySelector('#set-ext-site-pins');
      const pick=main.querySelector('#set-ext-site-pick');
      const pinCntEl=main.querySelector('#set-ext-pin-cnt');
      if(pinCntEl){
        pinCntEl.textContent=`${(store.pinnedExtensions||[]).length} 个`;
        if(typeof translateDOM==='function')translateDOM(pinCntEl);
      }
      const pinnable=(list||[]).filter(x=>x.popupUrl||x.optionsUrl);
      if(gBox){
        const globalIds=new Set(store.pinnedExtensions||[]);
        gBox.innerHTML=pinnable.length?pinnable.map(x=>{
          const on=globalIds.has(x.id);
          const sic=/^(?:data:image\/|chrome-extension:\/\/|https?:\/\/)/i.test(String(x.icon||''))?esc(x.icon):'';
          return `<div class="setrow">
            <span class="perm-ic" style="background:#6366f1;position:relative;overflow:hidden;padding:0"><span class="ext-ic-fb" style="display:inline-flex;width:100%;height:100%;align-items:center;justify-content:center">${svg('puzzle',13)}</span>${sic?`<img class="ext-ic-img" src="${sic}" alt="" style="position:absolute;inset:0;width:100%;height:100%;object-fit:cover;display:none;background:var(--card)">`:''}</span>
            <span class="set-lbl">${esc(x.name)}</span><div class="sp"></div>
            <div class="set-ctl"><div class="gswitch ${on?'on':''}" data-gpin="${esc(x.id)}" role="switch" aria-checked="${on}"><i></i></div></div>
          </div>`;
        }).join(''):'<div class="setrow" style="color:var(--muted)">暂无可固定的扩展</div>';
        gBox.querySelectorAll('img.ext-ic-img').forEach(img=>{
          const show=()=>{if(img.naturalWidth>0){img.style.display='block';img.style.opacity='1';img.style.transform='none';img.classList.add('ready');const fb=img.parentElement?.querySelector('.ext-ic-fb');if(fb)fb.style.display='none';}else img.remove();};
          const fail=()=>{img.remove();};
          img.addEventListener('load',show,{once:true});
          img.addEventListener('error',fail,{once:true});
          if(img.complete){if(img.naturalWidth>0)show();else fail();}
        });
        gBox.querySelectorAll('[data-gpin]').forEach(sw=>sw.onclick=async()=>{
          const r=await api.togglePinExtension(sw.dataset.gpin,'').catch(()=>null);
          if(r?.ok){
            store.pinnedExtensions=r.pinnedExtensions||[];
            const on=store.pinnedExtensions.includes(sw.dataset.gpin);
            sw.classList.toggle('on',on);sw.setAttribute('aria-checked',String(on));
            if(pinCntEl){pinCntEl.textContent=`${store.pinnedExtensions.length} 个`;if(typeof translateDOM==='function')translateDOM(pinCntEl);}
            syncExtUi();
            loadExtList();
          }
        });
        if(typeof translateDOM==='function')translateDOM(gBox);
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
            syncExtUi();
          }
        });
        sBox.querySelectorAll('[data-spin-reset]').forEach(btn=>btn.onclick=async()=>{
          const sk=btn.dataset.spinReset;
          const r=await api.setSitePinnedExtensions(sk,null).catch(()=>null);
          if(r?.ok){
            if(store.sitePrefs?.[sk])delete store.sitePrefs[sk].pinnedExtensions;
            renderExtPinConfig(list);syncExtUi();
            toast(`已恢复「${sk}」为全局默认`);
          }
        });
        if(typeof translateDOM==='function')translateDOM(sBox);
      }
    };
    const gPinSw=main.querySelector('#set-ext-pin-global');
    if(gPinSw)gPinSw.onclick=async()=>{
      const on=store.settings.extPinGlobalDefault===false;
      store.settings.extPinGlobalDefault=on;
      gPinSw.classList.toggle('on',on);gPinSw.setAttribute('aria-checked',String(on));
      await save();syncExtUi();
    };
    main.querySelector('#set-ext-site-add')?.addEventListener('click',async()=>{
      const sk=main.querySelector('#set-ext-site-pick')?.value;if(!sk)return;
      const initIds=store.settings.extPinGlobalDefault!==false?[...(store.pinnedExtensions||[])]:[];
      const r=await api.setSitePinnedExtensions(sk,initIds).catch(()=>null);
      if(r?.ok){
        store.sitePrefs=store.sitePrefs||{};store.sitePrefs[sk]={...(store.sitePrefs[sk]||{}),pinnedExtensions:r.pinnedExtensions};
        const list=await api.listExtensions(sk).catch(()=>[]);
        renderExtPinConfig(list);syncExtUi();
      }
    });
    if(extInst)extInst.onchange=async()=>{
      if(extInst.value==='zip'){
        const r=await api.installZipExt().catch(()=>null);
        if(r?.ok){toast('已安装扩展：'+r.name);syncExtUi();loadExtList()}
        else if(r?.error)toast('安装失败：'+r.error);
      }else if(extInst.value==='dir'){
        const r=await api.loadExtensionDir().catch(()=>null);
        if(r?.ok){toast('已加载扩展：'+r.name);syncExtUi();loadExtList()}
        else if(r?.error)toast('加载失败：'+r.error);
      }
    };
    window._refreshExtSettings=()=>{if(main.isConnected&&setTab==='extensions')loadExtList();};
    loadExtList();
  }

  if(setTab==='ai'&&!setSearchQuery.trim()){
    window.wireMuseSettingsPane?.(main,body);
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
      const enEl=main.querySelector('#mcp-enable'),stEl=main.querySelector('#mcp-status-val');
      const portEl=main.querySelector('#mcp-port'),tokEl=main.querySelector('#mcp-token-txt'),dlEl=main.querySelector('#mcp-dl-dir');
      const cntEl=main.querySelector('#mcp-ai-cnt'),cliCntEl=main.querySelector('#mcp-clients-cnt'),winsEl=main.querySelector('#mcp-ai-wins'),idleEl=main.querySelector('#mcp-idle-close'),locEl=main.querySelector('#mcp-default-location');
      if(enEl){enEl.classList.toggle('on',!!st.enabled);enEl.setAttribute('aria-checked',String(!!st.enabled));}
      if(dlEl)dlEl.textContent=st.aiDownloadDir||st.defaultDownloadDir||'~/Downloads/Panvo-AI';
      if(portEl&&document.activeElement!==portEl)portEl.value=st.configuredPort||st.port||19527;
      if(idleEl){idleEl.value=String(st.idleCloseMin??10);idleEl._gsSync?.();}
      if(locEl){locEl.value=st.defaultWindowLocation==='drawer'?'drawer':'desktop';locEl._gsSync?.();}
      if(stEl){
        if(st.lastError)stEl.innerHTML=`<span style="color:#ff3b30">${esc(st.lastError)}</span>`;
        else if(st.running)stEl.innerHTML=`<span style="color:#16a34a">● 运行中</span> · ${esc(st.endpoint)}`;
        else stEl.textContent='已停止';
      }
      if(tokEl)tokEl.textContent=st.token||'—';
      updateCfgCode();
      const clients=st.clients||[];
      if(cliCntEl)cliCntEl.textContent=`${clients.length} 个`;
      const cliBox=main.querySelector('#mcp-clients-list');
      if(cliBox){
        const allScopes=[['read','只读'],['interact','交互'],['network','网络'],['downloads','下载'],['eval','脚本'],['admin','管理']];
        cliBox.innerHTML=clients.length?clients.map(c=>`
          <div class="ai-client-row">
            <div class="ai-client-head">
              <div class="ai-client-meta">
                <span class="ai-client-dot" style="background:${esc(c.color||'#06b6d4')}"></span>
                <span class="ai-client-name" title="${esc(c.name)}">${esc(c.name)}</span>
                <span class="perm-st ${c.enabled===false?'err':'ok'}">${c.enabled===false?'已停用':'已启用'}</span>
              </div>
              <span class="ai-client-part" title="${esc(c.partition||'')}">${esc(c.partition||'')}</span>
            </div>
            <div class="ai-scope-pills compact">
              ${allScopes.map(([sc,lbl])=>`<label class="ai-scope-pill"><input type="checkbox" data-cli-scope="${esc(c.id)}" value="${sc}" ${(c.scopes||[]).includes(sc)?'checked':''}><i></i>${lbl}</label>`).join('')}
            </div>
            <div class="ai-client-acts">
              <button class="btn sm" data-cli-tok="${esc(c.id)}">复制令牌</button>
              <button class="btn sm" data-cli-copy="${esc(c.id)}">复制配置</button>
              <button class="btn sm" data-cli-toggle="${esc(c.id)}">${c.enabled===false?'启用':'停用'}</button>
              <button class="btn sm" data-cli-clear="${esc(c.partition||'')}">清缓存</button>
              <button class="btn danger sm btn-del" data-cli-del="${esc(c.id)}">删除</button>
            </div>
          </div>`).join(''):'<div style="font-size:12px;color:var(--muted);padding:4px 2px">暂无专属令牌</div>';
        cliBox.querySelectorAll('[data-cli-tok]').forEach(btn=>btn.onclick=()=>{
          const c=clients.find(x=>x.id===btn.dataset.cliTok);if(!c)return;
          api.copyText(c.token);toast(`已复制 ${c.name} 专属 Token`);
        });
        cliBox.querySelectorAll('[data-cli-copy]').forEach(btn=>btn.onclick=()=>{
          const c=clients.find(x=>x.id===btn.dataset.cliCopy);if(!c)return;
          const cfg=mcpCfgMode==='http'?buildHttpCfg(st,c.token,'panvo-'+c.slug):buildStdioCfg(st,c.token,'panvo-'+c.slug);
          api.copyText(cfg);toast(`已复制 ${c.name} 专属 MCP 配置`);
        });
        cliBox.querySelectorAll('[data-cli-scope]').forEach(chk=>chk.onchange=async()=>{
          const cid=chk.dataset.cliScope;
          const scopes=[...cliBox.querySelectorAll(`[data-cli-scope="${CSS.escape(cid)}"]:checked`)].map(x=>x.value);
          if(!scopes.length){chk.checked=true;toast('每个令牌至少保留一项权限');return}
          const r=await api.mcpUpdateClient(cid,{scopes}).catch(()=>null);
          if(r?.ok&&r.status){renderMcpStatus(r.status);toast('已更新令牌权限');}
        });
        cliBox.querySelectorAll('[data-cli-toggle]').forEach(btn=>btn.onclick=async()=>{
          const c=clients.find(x=>x.id===btn.dataset.cliToggle);if(!c)return;
          const r=await api.mcpUpdateClient(c.id,{enabled:c.enabled===false}).catch(()=>null);
          if(r?.ok&&r.status){renderMcpStatus(r.status);toast(c.enabled===false?`已启用 ${c.name}`:`已停用 ${c.name}`);}
        });
        cliBox.querySelectorAll('[data-cli-clear]').forEach(btn=>btn.onclick=()=>confirmDlg('清理专属容器','清空该 AI 客户端的 Cookie 与缓存？',async()=>{
          const r=await api.mcpClearData(btn.dataset.cliClear).catch(()=>null);
          toast(r?.ok?'已清空容器数据':'清理失败');
        }));
        cliBox.querySelectorAll('[data-cli-del]').forEach(btn=>btn.onclick=()=>confirmDlg('删除 AI 客户端','删除后该令牌立即失效，确定继续？',async()=>{
          const r=await api.mcpDeleteClient(btn.dataset.cliDel).catch(()=>null);
          if(r?.ok&&r.status){renderMcpStatus(r.status);toast('已删除 AI 客户端');}
        }));
      }
      const list=st.aiWindows||[];
      if(cntEl)cntEl.textContent=`${list.length} 个`;
      if(winsEl){
        winsEl.innerHTML=list.length?list.map(w=>`
          <div class="setrow">
            <span class="set-lbl">#${w.winId}${w.alias?' ['+esc(w.alias)+']':''} · ${esc(w.title||'AI 协同窗口')}<small style="display:block;font-size:11px;color:var(--muted);font-weight:400">归属：${esc(w.ownerClientName||'未锁定（共享）')}${w.partition?' · '+esc(w.partition):''}</small></span>
            <div class="sp"></div>
            <div class="set-ctl">
              ${w.pendingTakeover?'<span class="perm-st warn">待接管</span>':''}
              ${w.recording?'<span class="perm-st err">录制中</span>':''}
              <select class="set-sel" data-ai-act="${w.winId}" data-gs-action="1">
                <option value="">窗口操作…</option>
                <option value="focus">聚焦接管</option>
                ${w.ownerClientId?'<option value="release">释放归属锁</option>':''}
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
          }else if(sel.value==='release'){
            const r=await api.mcpReleaseOwner(wid).catch(()=>null);
            toast(r?.ok?'已释放窗口归属锁，其他 AI 现在可操作':'释放失败');
            const next=await api.mcpStatus().catch(()=>null);if(next)renderMcpStatus(next);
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
    main.querySelector('#mcp-port-save')?.addEventListener('click',async()=>{
      const p=Number(main.querySelector('#mcp-port')?.value);
      if(!Number.isInteger(p)||p<1024||p>65535){toast('请输入 1024–65535 之间的端口号');return}
      const st=await api.mcpUpdate({port:p}).catch(()=>null);
      if(st){renderMcpStatus(st);toast(st.lastError?st.lastError:`MCP 端口已更新为 ${p}`)}
    });
    const locSel=main.querySelector('#mcp-default-location');
    if(locSel)locSel.onchange=async()=>{
      const v=locSel.value==='drawer'?'drawer':'desktop';
      const st=await api.mcpUpdate({defaultWindowLocation:v}).catch(()=>null);
      if(st)renderMcpStatus(st);
      toast(v==='drawer'?'新打开的 AI 窗口将默认收入侧边抽屉':'新打开的 AI 窗口将默认固定在桌面');
    };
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
    main.querySelector('#mcp-pick-dl')?.addEventListener('click',async()=>{
      const r=await api.mcpPickDownloadDir?.().catch(()=>null);
      if(r?.ok){
        const st=await api.mcpStatus().catch(()=>null);
        if(st)renderMcpStatus(st);
        toast('已更新 AI 下载目录');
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
        if(!name){toast('请输入 AI 客户端名称');nameIn?.focus();return}
        const scopes=[...modal.querySelectorAll('[data-mcp-modal-scope]:checked')].map(x=>x.dataset.mcpModalScope);
        if(!scopes.length){toast('请至少勾选一项权限');return}
        const r=await api.mcpAddClient({name,scopes}).catch(()=>null);
        if(r?.ok&&r.status){
          closeModal('#mcptokmodal');
          renderMcpStatus(r.status);
          toast(`已创建 ${name} 专属令牌`);
        }else toast(r?.error||'创建失败');
      };
      cancelBtn.onclick=()=>closeModal('#mcptokmodal');
      okBtn.onclick=submit;
      nameIn.onkeydown=ev=>{if(ev.key==='Enter'){ev.preventDefault();submit();}else if(ev.key==='Escape'){closeModal('#mcptokmodal');}};
      openModal('#mcptokmodal');
      setTimeout(()=>nameIn?.focus(),60);
    });
    main.querySelector('#mcp-clear-data')?.addEventListener('click',()=>confirmDlg('清理 AI 隔离容器','清空 AI 默认容器内的 Cookie、登录态与缓存（不影响个人窗口）？',async()=>{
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
    const AI_AVATAR_PRESETS=[
      {key:'',label:'默认色标',color:'#0074e8'},
      {key:'preset:muse',label:'Muse',svg:`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><defs><linearGradient id="m" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#8b5cf6"/><stop offset="100%" stop-color="#ec4899"/></linearGradient></defs><rect width="64" height="64" rx="32" fill="url(#m)"/><text x="32" y="40" text-anchor="middle" fill="#fff" font-size="24" font-weight="700" font-family="-apple-system,sans-serif">M</text></svg>`},
      {key:'preset:claude',label:'Claude',svg:`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="32" fill="#D97757"/><g stroke="#FFF" stroke-width="4.2" stroke-linecap="round"><line x1="32" y1="13" x2="32" y2="51"/><line x1="13" y1="32" x2="51" y2="32"/><line x1="18.5" y1="18.5" x2="45.5" y2="45.5"/><line x1="45.5" y1="18.5" x2="18.5" y2="45.5"/></g></svg>`},
      {key:'preset:gemini',label:'Gemini',svg:`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#4285F4"/><stop offset="55%" stop-color="#7B61FF"/><stop offset="100%" stop-color="#D96570"/></linearGradient></defs><rect width="64" height="64" rx="32" fill="url(#g)"/><path d="M32 12 C34 24 40 30 52 32 C40 34 34 40 32 52 C30 40 24 34 12 32 C24 30 30 24 32 12 Z" fill="#FFF"/></svg>`},
      {key:'preset:openai',label:'OpenAI',svg:`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="32" fill="#10A37F"/><g fill="none" stroke="#FFF" stroke-width="3.6" stroke-linejoin="round"><circle cx="32" cy="24" r="9"/><circle cx="25" cy="36" r="9"/><circle cx="39" cy="36" r="9"/></g></svg>`},
      {key:'preset:openclaw',label:'OpenClaw',svg:`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="32" fill="#FF5A36"/><path d="M22 44 C18 33 21 20 31 16 C28 24 30 29 36 31 C42 29 44 24 41 16 C50 21 51 34 44 44 C39 48 27 48 22 44 Z" fill="#FFF"/></svg>`},
      {key:'preset:cursor',label:'Cursor',svg:`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="32" fill="#18191D"/><polygon points="32,12 50,22 50,42 32,52 14,42 14,22" fill="none" stroke="#FFF" stroke-width="3.2"/><polygon points="32,12 50,22 32,32 14,22" fill="#FFF" fill-opacity="0.28"/><line x1="32" y1="32" x2="32" y2="52" stroke="#FFF" stroke-width="3"/></svg>`},
      {key:'preset:deepseek',label:'DeepSeek',svg:`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="32" fill="#4D6BFE"/><path d="M16 36 C20 22 33 18 46 25 C49 27 50 32 46 37 C40 44 25 46 16 36 Z" fill="#FFF"/><circle cx="39" cy="30" r="2.6" fill="#4D6BFE"/></svg>`},
      {key:'preset:ai',label:'AI 通用',svg:`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><defs><linearGradient id="a" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#0074E8"/><stop offset="100%" stop-color="#5856D6"/></linearGradient></defs><rect width="64" height="64" rx="32" fill="url(#a)"/><path d="M32 14 L36 28 L50 32 L36 36 L32 50 L28 36 L14 32 L28 28 Z" fill="#FFF"/></svg>`},
    ];
    const presetToUrl=key=>{
      const hit=AI_AVATAR_PRESETS.find(x=>x.key===key);
      return hit&&hit.svg?('data:image/svg+xml;charset=utf-8,'+encodeURIComponent(hit.svg)):'';
    };
    const renderProfAvatarHtml=p=>{
      const av=String(p.avatar||'').trim();
      const src=av.startsWith('data:image/')?av:presetToUrl(av);
      if(src)return `<img src="${src}" style="width:24px;height:24px;border-radius:50%;object-fit:cover;flex:none;cursor:pointer;box-shadow:0 0 0 1px rgba(128,128,128,.22)" title="点击更换头像" data-prof-av="${esc(p.id)}">`;
      return `<span style="width:22px;height:22px;border-radius:50%;background:${esc(p.color||'#007aff')};color:#fff;font-size:11px;font-weight:700;display:inline-flex;align-items:center;justify-content:center;flex:none;cursor:pointer" title="点击更换头像" data-prof-av="${esc(p.id)}">${esc((p.name||'P').slice(0,1))}</span>`;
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
              toast(`已更新「${target.name}」的自定义头像`);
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
        const isSys=p.id==='muse'||p.id==='ai_default';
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
            <button type="button" class="btn pri sm" data-upload-av="${esc(p.id)}">上传自定义头像…</button>
          </div>`:'';
        return `
        <div class="setrow">
          ${renderProfAvatarHtml(p)}
          <span class="set-lbl" style="margin-left:8px">${esc(p.name)}</span>
          <div class="sp"></div>
          <div class="set-ctl">
            <select class="set-sel" data-prof-act="${esc(p.id)}" data-gs-action="1">
              <option value="">操作…</option>
              <option value="avatar">更换头像</option>
              <option value="open">在此容器打开窗口</option>
              <option value="clear">清理登录数据</option>
              ${!isSys&&list.length>1?'<option value="delete">删除容器</option>':''}
            </select>
          </div>
        </div>${picker}`;
      };
      boxH.innerHTML=humans.length?humans.map(renderRow).join(''):'<div class="setrow" style="color:var(--muted)">暂无个人账号容器</div>';
      boxA.innerHTML=ais.length?ais.map(renderRow).join(''):'<div class="setrow" style="color:var(--muted)">暂无 AI 专属容器</div>';
      [boxH,boxA].forEach(box=>{
        upgradeGlassSelects(box);
        box.querySelectorAll('[data-prof-av]').forEach(el=>el.onclick=()=>{
          const pid=el.dataset.profAv;
          editingAvatarPid=editingAvatarPid===pid?'':pid;
          renderProfiles();
        });
        box.querySelectorAll('[data-pick-av]').forEach(btn=>btn.onclick=()=>{
          const pid=btn.dataset.pickAv,key=btn.dataset.avKey||'';
          const prof=findProfile(pid);
          if(prof){prof.avatar=key;store.profiles=getProfiles();save();editingAvatarPid='';renderProfiles();toast(`已更新「${prof.name}」的头像`);}
        });
        box.querySelectorAll('[data-upload-av]').forEach(btn=>btn.onclick=()=>{
          uploadTargetPid=btn.dataset.uploadAv;
          fileInput?.click();
        });
        box.querySelectorAll('[data-prof-act]').forEach(sel=>sel.onchange=async()=>{
          const pid=sel.dataset.profAct,prof=findProfile(pid),act=sel.value;
          sel.value='';
          if(act==='avatar'){
            editingAvatarPid=editingAvatarPid===pid?'':pid;
            renderProfiles();
          }else if(act==='open'){
            openWeb('https://www.bing.com',prof?.name||'新窗口',{profileId:pid,forceNew:true});
            toast(`已在「${prof?.name||pid}」容器中打开新窗口`);
          }else if(act==='clear'){
            await api.clearProfileData(pid);
            toast(`已清空「${prof?.name||'容器'}」的登录数据`);
          }else if(act==='delete'){
            confirmDlg('删除账号容器',`删除「${prof?.name||pid}」并清空其登录数据？`,async()=>{
              await api.clearProfileData(pid);
              store.profiles=getProfiles().filter(x=>x.id!==pid);
              save();renderProfiles();
              const hw=windows.get('sys:history');if(hw)renderHistoryApp(hw.el.querySelector('.wbody'));
              toast(`已删除容器「${prof?.name||pid}」`);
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
      if(!nm){toast('请输入容器名称');return}
      const list=getProfiles();
      if(list.some(x=>x.name===nm)){toast('已存在同名容器');return}
      const id=(kind==='ai'?'ai_':'p')+Date.now().toString(36).slice(-5);
      list.push({id,name:nm,color:col,kind,avatar:kind==='ai'?'preset:ai':''});
      store.profiles=list;
      main.querySelector('#prof-name').value='';
      save();renderProfiles();
      const hw=windows.get('sys:history');if(hw)renderHistoryApp(hw.el.querySelector('.wbody'));
      toast(`已创建${kind==='ai'?' AI ':''}容器「${nm}」`);
    });
    main.querySelector('#set-priv-pin')?.addEventListener('click',()=>{
      openPinModal(store.settings.privacyPinHash?'change':'setup',()=>refreshSettingsMain(body));
    });
    const fmtDur=(ms)=>{const n=Number(ms)||0;return n>=1000?(n/1000).toFixed(2)+'s':Math.round(n)+'ms';};
    const fmtPhases=(phases)=>{
      if(!phases||typeof phases!=='object')return '';
      const labels={approvalMs:'审批',wakeMs:'唤醒',cdpMs:'CDP',loadMs:'加载',axMs:'快照',shotMs:'截图'};
      const parts=[];
      for(const [k,v] of Object.entries(phases)){
        if(typeof v==='number'&&v>0)parts.push(`${labels[k]||k} ${fmtDur(v)}`);
      }
      return parts.join(' · ');
    };
    const loadAuditLogs=async(clientId='')=>{
      const box=main.querySelector('#mcp-audit-list');
      const sumBox=main.querySelector('#mcp-perf-summary');
      const slowOnly=!!main.querySelector('#mcp-audit-slow-only')?.checked;
      if(!box)return;
      const raw=await api.mcpAuditLogs?.({clientId:clientId||undefined,limit:120}).catch(()=>[]);
      const allRows=Array.isArray(raw)?raw:[];
      if(sumBox){
        if(!allRows.length){
          sumBox.innerHTML='<div class="setrow" style="color:var(--muted)">暂无调用数据（AI 调用 MCP 工具后将实时统计平均耗时、P95 与慢调用）</div>';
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
            <span>总调用 <b>${allRows.length}</b></span>
            <span>平均 <b>${fmtDur(avg)}</b></span>
            <span>P95 <b>${fmtDur(p95)}</b></span>
            <span style="color:${slowCnt?'#d97706':'var(--muted)'}">慢调用(≥800ms) <b>${slowCnt}</b></span>
            <span style="color:${errCnt?'#ef4444':'var(--muted)'}">失败 <b>${errCnt}</b></span>
          </div>`+(topSlow.length?`<div class="setrow" style="font-size:12px;color:var(--muted);gap:10px;flex-wrap:wrap"><span>最慢工具：</span>${topSlow.map(x=>`<span><code>${esc(x.tool)}</code> 均 ${fmtDur(x.avg)} / 峰 ${fmtDur(x.max)} (${x.cnt}次)</span>`).join('')}</div>`:'');
        }
      }
      const rows=slowOnly?allRows.filter(r=>(Number(r.durationMs)||0)>=800):allRows;
      if(!rows.length){
        box.style.padding='';box.style.display='';box.style.flexDirection='';box.style.gap='';
        box.innerHTML=`<div class="setrow" style="color:var(--muted)">${slowOnly?'暂无耗时 ≥800ms 的慢调用记录':'暂无操作审计记录（AI 调用工具或触发下载后将显示在此处）'}</div>`;
        return;
      }
      box.style.padding='10px 12px';box.style.display='flex';box.style.flexDirection='column';box.style.gap='6px';
      box.innerHTML=rows.map(r=>{
        const t=new Date(r.ts||Date.now());
        const ts=String(t.getHours()).padStart(2,'0')+':'+String(t.getMinutes()).padStart(2,'0')+':'+String(t.getSeconds()).padStart(2,'0');
        const isErr=r.status==='error'||r.ok===false;
        const dur=Number(r.durationMs)||0;
        const durColor=dur>=1500?'#ef4444':(dur>=800?'#d97706':'#16a34a');
        const phaseTxt=fmtPhases(r.phases);
        return `<div class="ai-audit-row ${isErr?'is-err':''}" style="grid-template-columns:64px 96px 1fr auto auto">
          <span style="color:var(--muted);font-family:ui-monospace,monospace">${esc(ts)}</span>
          <span style="font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(r.clientName||(r.clientId==='default'?'主令牌':r.clientId)||'主令牌')}</span>
          <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap" title="${esc((r.summary||r.error||'')+(phaseTxt?' | '+phaseTxt:''))}"><code>${esc(r.tool||'')}</code> ${esc(r.summary||r.error||'')}${phaseTxt?`<span style="margin-left:6px;font-size:11px;color:var(--muted)">[${esc(phaseTxt)}]</span>`:''}</span>
          <span style="font-family:ui-monospace,monospace;font-size:11.5px;font-weight:600;color:${durColor};white-space:nowrap">${fmtDur(dur)}</span>
          <span class="perm-st ${isErr?'err':'ok'}">${isErr?'失败':'成功'}</span>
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
    const MUSE_PERM_ITEMS=[
      {key:'readPage',label:'读取页面内容',code:'readPage',desc:'读取当前网页正文与 DOM 树结构',def:'allow'},
      {key:'interact',label:'模拟点击与输入',code:'interact',desc:'在网页中执行点击、按键与表单输入',def:'ask'},
      {key:'navigate',label:'页面跳转与刷新',code:'navigate',desc:'控制网页打开链接、前进后退或刷新',def:'allow'},
      {key:'capture',label:'截图与网络读取',code:'capture',desc:'截取当前页面画面与读取网络请求信息',def:'allow'},
      {key:'intercept',label:'网络请求拦截',code:'intercept',desc:'拦截或修改网页网络请求与调试会话',def:'deny'},
    ];
    const updateAiPermStats=(st,museSt)=>{
      if(st!==undefined)lastMcpPermState=st;
      if(museSt!==undefined)lastMusePermState=museSt;
      const mcp=lastMcpPermState;
      const muse=lastMusePermState;
      const perms=mcp?.toolPermissions||{};
      const groups=mcp?.toolPermissionGroups||[];
      const allTools=groups.flatMap(g=>g.tools||[]);
      const musePerms=muse?.config?.permissions||{};
      const hasMuse=!!muse?.config;
      const cntEl=main.querySelector('#ai-perms-cnt');
      if(cntEl&&(allTools.length||hasMuse)){
        let allowCnt=allTools.filter(t=>(perms[t.name]||t.defaultState)==='allow').length;
        let askCnt=allTools.filter(t=>(perms[t.name]||t.defaultState)==='ask').length;
        let denyCnt=allTools.filter(t=>(perms[t.name]||t.defaultState)==='deny').length;
        if(hasMuse){
          MUSE_PERM_ITEMS.forEach(m=>{
            const v=musePerms[m.key]||m.def;
            if(v==='allow')allowCnt++;else if(v==='deny')denyCnt++;else askCnt++;
          });
        }
        cntEl.textContent=`允许 ${allowCnt} · 询问 ${askCnt} · 关闭 ${denyCnt}`;
      }
      if(hasMuse){
        const mStat=main.querySelector('.ai-perm-group[data-pgrp="muse_assistant"] .ai-perm-stat');
        if(mStat){
          const allowN=MUSE_PERM_ITEMS.filter(m=>(musePerms[m.key]||m.def)==='allow').length;
          const askN=MUSE_PERM_ITEMS.filter(m=>(musePerms[m.key]||m.def)==='ask').length;
          const denyN=MUSE_PERM_ITEMS.filter(m=>(musePerms[m.key]||m.def)==='deny').length;
          mStat.textContent=`${MUSE_PERM_ITEMS.length} 项 · 允${allowN} 问${askN} 关${denyN}`;
        }
      }
      groups.forEach(g=>{
        const grpEl=main.querySelector(`.ai-perm-group[data-pgrp="${CSS.escape(g.id)}"]`);
        const statEl=grpEl?.querySelector('.ai-perm-stat');
        if(!statEl)return;
        const tools=g.tools||[];
        const allowN=tools.filter(t=>(perms[t.name]||t.defaultState)==='allow').length;
        const askN=tools.filter(t=>(perms[t.name]||t.defaultState)==='ask').length;
        const denyN=tools.filter(t=>(perms[t.name]||t.defaultState)==='deny').length;
        statEl.textContent=`${tools.length} 项 · 允${allowN} 问${askN} 关${denyN}`;
      });
    };
    const renderMusePermissions=(museSt)=>{
      updateAiPermStats(undefined,museSt);
      const box=main.querySelector('#muse-perms-body');
      if(!box||!box.isConnected)return;
      if(!museSt?.config){box.innerHTML='';return;}
      const perms=museSt.config.permissions||{};
      const collapsedSet=getCollapsedGroups();
      const isCollapsed=collapsedSet.has('muse_assistant');
      const allowN=MUSE_PERM_ITEMS.filter(m=>(perms[m.key]||m.def)==='allow').length;
      const askN=MUSE_PERM_ITEMS.filter(m=>(perms[m.key]||m.def)==='ask').length;
      const denyN=MUSE_PERM_ITEMS.filter(m=>(perms[m.key]||m.def)==='deny').length;
      const stateOpts=[['deny','拒绝'],['ask','询问'],['allow','允许']];
      box.innerHTML=`<div class="ai-perm-group${isCollapsed?' collapsed':''}" data-pgrp="muse_assistant">
        <div class="ai-perm-hd" data-pgrp-toggle="muse_assistant">
          <span class="ai-perm-chev">${svg('chevron-right',14)}</span>
          <div class="ai-perm-gtitle">
            <b>Muse 个人助理（扩展桥接）</b>
            <small>控制内置 Muse 通过浏览器桥接读写、点击、跳转、截图与拦截请求的权限</small>
          </div>
          <span class="ai-perm-stat">${MUSE_PERM_ITEMS.length} 项 · 允${allowN} 问${askN} 关${denyN}</span>
          <select class="set-sel ai-perm-batch" data-muse-batch="1" data-gs-action="1">
            <option value="">整组设置…</option>
            <option value="allow">全部允许</option>
            <option value="ask">全部询问</option>
            <option value="deny">全部拒绝</option>
            <option value="reset">恢复推荐</option>
          </select>
        </div>
        <div class="ai-perm-list">
          ${MUSE_PERM_ITEMS.map(m=>{
            const cur=perms[m.key]||m.def;
            return `<div class="ai-perm-row" data-mperm-row="${esc(m.key)}">
              <div class="ai-perm-info">
                <div class="ai-perm-name"><b>${esc(m.label)}</b><code>${esc(m.code)}</code></div>
                <small>${esc(m.desc)}</small>
              </div>
              <div class="ai-perm-seg" role="radiogroup" aria-label="${esc(m.label)}">
                ${stateOpts.map(([val,lbl])=>`<button type="button" class="ai-perm-opt st-${val}${cur===val?' on':''}" data-mperm="${esc(m.key)}" data-mstate="${val}">${lbl}</button>`).join('')}
              </div>
            </div>`;
          }).join('')}
        </div>
      </div>`;
      upgradeGlassSelects(box);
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
          const r=await api.museAction?.('resetPermissions').catch(()=>null);
          if(r?.ok&&r.config){
            renderMusePermissions({...(lastMusePermState||{}),config:r.config});
            toast('已恢复 Muse 助理推荐权限');
          }
          return;
        }
        const patch={};
        MUSE_PERM_ITEMS.forEach(m=>{patch[m.key]=val;});
        const nextCfg=await api.museUpdate?.({permissions:patch}).catch(()=>null);
        if(nextCfg){
          MUSE_PERM_ITEMS.forEach(m=>{
            const row=box.querySelector(`.ai-perm-row[data-mperm-row="${CSS.escape(m.key)}"]`);
            row?.querySelectorAll('.ai-perm-opt').forEach(b=>b.classList.toggle('on',b.dataset.mstate===val));
          });
          updateAiPermStats(undefined,{...(lastMusePermState||{}),config:nextCfg});
          const lbl=val==='allow'?'允许':(val==='ask'?'询问':'拒绝');
          toast(`已将「Muse 个人助理」全部设为${lbl}`);
        }
      });
      box.querySelectorAll('[data-mperm]').forEach(btn=>btn.onclick=async()=>{
        const k=btn.dataset.mperm,st=btn.dataset.mstate;
        const nextCfg=await api.museUpdate?.({permissions:{[k]:st}}).catch(()=>null);
        if(nextCfg){
          btn.closest('.ai-perm-seg')?.querySelectorAll('.ai-perm-opt').forEach(b=>b.classList.toggle('on',b.dataset.mstate===st));
          updateAiPermStats(undefined,{...(lastMusePermState||{}),config:nextCfg});
        }
      });
    };
    const renderAiPermissions=(st)=>{
      updateAiPermStats(st,undefined);
      const perms=st?.toolPermissions||{};
      const groups=st?.toolPermissionGroups||[];
      const box=main.querySelector('#ai-perms-body');
      if(!box||!box.isConnected)return;
      if(!groups.length){box.innerHTML='<div class="setgroup"><div class="setrow" style="color:var(--muted)">暂无工具权限数据</div></div>';return;}
      const collapsedSet=getCollapsedGroups();
      const stateOpts=[['deny','关闭'],['ask','始终询问'],['allow','始终允许']];
      box.innerHTML=groups.map(g=>{
        const tools=g.tools||[];
        const allowN=tools.filter(t=>(perms[t.name]||t.defaultState)==='allow').length;
        const askN=tools.filter(t=>(perms[t.name]||t.defaultState)==='ask').length;
        const denyN=tools.filter(t=>(perms[t.name]||t.defaultState)==='deny').length;
        const isCollapsed=collapsedSet.has(g.id);
        return `<div class="ai-perm-group${isCollapsed?' collapsed':''}" data-pgrp="${esc(g.id)}">
          <div class="ai-perm-hd" data-pgrp-toggle="${esc(g.id)}">
            <span class="ai-perm-chev">${svg('chevron-right',14)}</span>
            <div class="ai-perm-gtitle">
              <b>${esc(g.title)}</b>
              <small>${esc(g.desc||'')}</small>
            </div>
            <span class="ai-perm-stat">${tools.length} 项 · 允${allowN} 问${askN} 关${denyN}</span>
            <select class="set-sel ai-perm-batch" data-pgrp-batch="${esc(g.id)}" data-gs-action="1">
              <option value="">整组设置…</option>
              <option value="allow">全部始终允许</option>
              <option value="ask">全部始终询问</option>
              <option value="deny">全部关闭</option>
            </select>
          </div>
          <div class="ai-perm-list">
            ${tools.map(t=>{
              const cur=perms[t.name]||t.defaultState||'ask';
              return `<div class="ai-perm-row" data-ptool-row="${esc(t.name)}">
                <div class="ai-perm-info">
                  <div class="ai-perm-name"><b>${esc(t.label)}</b><code>${esc(t.name)}</code></div>
                  <small>${esc(t.desc||'')}</small>
                </div>
                <div class="ai-perm-seg" role="radiogroup" aria-label="${esc(t.label)}">
                  ${stateOpts.map(([val,lbl])=>`<button type="button" class="ai-perm-opt st-${val}${cur===val?' on':''}" data-ptool="${esc(t.name)}" data-pstate="${val}">${lbl}</button>`).join('')}
                </div>
              </div>`;
            }).join('')}
          </div>
        </div>`;
      }).join('');
      upgradeGlassSelects(box);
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
        (grp.tools||[]).forEach(t=>{patch[t.name]=val;});
        const next=await api.mcpUpdate({toolPermissions:patch}).catch(()=>null);
        if(next){
          const grpEl=box.querySelector(`.ai-perm-group[data-pgrp="${CSS.escape(gid)}"]`);
          (grp.tools||[]).forEach(t=>{
            const row=grpEl?.querySelector(`.ai-perm-row[data-ptool-row="${CSS.escape(t.name)}"]`);
            row?.querySelectorAll('.ai-perm-opt').forEach(b=>b.classList.toggle('on',b.dataset.pstate===val));
          });
          updateAiPermStats(next,undefined);
          const lbl=val==='allow'?'始终允许':(val==='ask'?'始终询问':'关闭');
          toast(`已将「${grp.title}」全部设为${lbl}`);
        }
      });
      box.querySelectorAll('[data-ptool]').forEach(btn=>btn.onclick=async()=>{
        const toolName=btn.dataset.ptool,state=btn.dataset.pstate;
        const next=await api.mcpUpdate({toolPermissions:{[toolName]:state}}).catch(()=>null);
        if(next){
          const row=btn.closest('.ai-perm-seg');
          row?.querySelectorAll('.ai-perm-opt').forEach(b=>b.classList.toggle('on',b.dataset.pstate===state));
          updateAiPermStats(next,undefined);
        }
      });
    };
    const renderPrivacyMcp=(st)=>{
      if(!st)return;
      const clients=st.clients||[];
      const auditSel=main.querySelector('#mcp-audit-filter');
      if(auditSel){
        const cur=auditSel.value;
        auditSel.innerHTML='<option value="">全部 AI 客户端</option><option value="default">主令牌</option><option value="ext_bridge">Muse (扩展桥接)</option>'+clients.map(c=>`<option value="${esc(c.id)}">${esc(c.name)}</option>`).join('');
        auditSel.value=cur;
        auditSel._gsSync?.();
      }
      renderAiPermissions(st);
    };
    if(main.querySelector('#mcp-audit-list'))loadAuditLogs('');
    api.mcpStatus?.().then(st=>{if(st&&main.isConnected)renderPrivacyMcp(st);}).catch(()=>{});
    api.museStatus?.().then(st=>{if(st&&main.isConnected)renderMusePermissions(st);}).catch(()=>{});
    main.querySelector('#ai-perms-reset')?.addEventListener('click',()=>confirmDlg('恢复默认 AI 权限','将 Muse 助理及所有 MCP 工具与 AI 下载权限恢复为默认推荐配置？',async()=>{
      const [st,mr]=await Promise.all([
        api.mcpUpdate({resetToolPermissions:true}).catch(()=>null),
        api.museAction?.('resetPermissions').catch(()=>null),
      ]);
      if(mr?.ok&&mr.config)renderMusePermissions({...(lastMusePermState||{}),config:mr.config});
      if(st)renderPrivacyMcp(st);
      if(st||mr?.ok)toast('已恢复默认 AI 权限配置');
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
        const r=await api.testNotification?.({title:'Panvo · 测试通知',body:'实时通知已生效，点击可直接切换回对应网站。'}).catch(()=>null);
        if(r?.suppressed&&r.reason==='style-none')toast('当前提醒方式为「无」，请切换为横幅或提醒后再测试');
        else if(r?.ok)toast('已发送测试通知');
        else toast(`发送失败，请检查 ${api?.platform==='win32'?'Windows':'macOS'} 系统通知权限`);
      }else if(qAct.value==='mac'){
        await api.requestSysPerm('notifications').catch(()=>{});
        toast(`已打开 ${api?.platform==='win32'?'Windows':'macOS'} 系统通知设置`);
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
      }else if(r?.opened){toast(`已打开 ${api?.platform==='win32'?'Windows':'macOS'} 系统设置`);}
      else if(r?.status==='granted'){toast('权限已授予');}
      refreshPerms();
    });
  }

  main.querySelector('#set-open-datadir')?.addEventListener('click',()=>api.openDataDir());
  main.querySelector('#set-open-logsdir')?.addEventListener('click',()=>api.openLogsDir?.());
  if(main.querySelector('#chrome-ver')||main.querySelector('#electron-ver')||main.querySelector('#app-ver')){
    let activeRepo='';
    let latestDownloadUrl='';
    let currentReleaseNotes='';
    let showingCurrentNotes=false;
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
        if(notesRow&&notesBox&&st.releaseNotes){
          showingCurrentNotes=false;
          notesRow.style.display='';
          notesBox.innerHTML=renderReleaseNotesMd(st.releaseNotes);
          wireNotesLinks(notesBox);
        }
      }else if(st.status==='up-to-date'){
        const tStr=st.checkedAt?new Date(st.checkedAt).toLocaleTimeString('zh-CN',{hour:'2-digit',minute:'2-digit'}):'';
        txt.textContent=`已是最新版本 ${st.displayVersion||'V1.0'}${tStr?' · 最近检查 '+tStr:''}`;
        if(dlBtn)dlBtn.style.display='none';
        if(notesRow&&!showingCurrentNotes)notesRow.style.display='none';
      }else if(st.status==='unconfigured'){
        txt.textContent=st.error||'尚未配置 GitHub 仓库地址（owner/repo）';
        if(dlBtn)dlBtn.style.display='none';
      }else if(st.status==='error'){
        txt.textContent=st.error||'检查更新失败';
        if(dlBtn)dlBtn.style.display='none';
      }
    };
    api.appInfo().then(info=>{
      const c=main.querySelector('#chrome-ver'),e=main.querySelector('#electron-ver'),a=main.querySelector('#app-ver'),rt=main.querySelector('#runtime-ver'),rh=main.querySelector('#set-repo-hint');
      if(c)c.textContent='Chromium '+info.chrome;
      if(e)e.textContent='Electron '+info.electron;
      if(a)a.textContent=info.displayVersion||('V'+info.version);
      if(rt)rt.textContent=`${info.platform==='darwin'?'macOS':(info.platform==='win32'?'Windows':info.platform)} (${info.arch})`;
      activeRepo=info.defaultRepo||'qingxingLi/panvo';
      if(rh)rh.textContent=activeRepo;
      currentReleaseNotes=info.currentReleaseNotes||'';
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
      if(!currentReleaseNotes){toast('当前版本暂无本地更新说明');return;}
      showingCurrentNotes=true;
      notesRow.style.display='';
      notesBox.innerHTML=renderReleaseNotesMd(currentReleaseNotes);
      wireNotesLinks(notesBox);
    });
    api.getUpdateState?.().then(renderUpdateState).catch(()=>{});
    const refreshLogStats=()=>{api.getLogStats?.().then(st=>{const el=main.querySelector('#set-log-stats');if(el&&st)el.textContent=`${st.fileCount||0} 个文件 · ${fmtBytes(st.totalBytes||0)}`;}).catch(()=>{});};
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
    const chkBtn=main.querySelector('#set-check-upd');
    chkBtn?.addEventListener('click',async()=>{
      if(chkBtn.disabled)return;
      chkBtn.disabled=true;chkBtn.textContent='检查中…';
      renderUpdateState({status:'checking'});
      try{
        const res=await api.checkUpdate({manual:true,repo:activeRepo||'qingxingLi/panvo'});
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
      const clean=(activeRepo||'qingxingLi/panvo').replace(/^https?:\/\/github\.com\//i,'').replace(/\.git$/,'').replace(/\/$/,'');
      api.openExternal?.(`https://github.com/${clean}`);
    });
    main.querySelector('#set-open-issues')?.addEventListener('click',()=>{
      const clean=(activeRepo||'qingxingLi/panvo').replace(/^https?:\/\/github\.com\//i,'').replace(/\.git$/,'').replace(/\/$/,'');
      if(!clean||!clean.includes('/')){toast('请先在上方填写 GitHub 更新源（owner/repo）');return;}
      api.openExternal?.(`https://github.com/${clean}/issues`);
    });
    main.querySelector('#set-copy-feedback-email')?.addEventListener('click',()=>{
      api.copyText?.('qingxingli1219@gmail.com');
      toast('已复制反馈邮箱');
    });
  }
  hydrateIcons(main);
  translateDOM(main);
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

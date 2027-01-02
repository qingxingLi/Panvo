// Context menus, modals, system menu & IPC bootstrap
let ctxOpenPos=null,ctxKeyHandler=null,ctxDocDown=null,ctxDocMove=null,ctxSubCloseT=null;
const ctxOverlayActions=new Map();
let ctxOverlaySeq=0,ctxOverlaySession=0;
api?.onCtxMenuAction?.(d=>{
  if(!d)return;
  if(d.seq&&d.seq!==ctxOverlaySession)return;
  if(d.type==='pick'){
    const fn=ctxOverlayActions.get(String(d.id||''));
    ctxOverlayActions.clear();
    if(typeof fn==='function')fn();
  }else if(d.type==='close'){
    ctxOverlayActions.clear();
    window._ctxClosedAt=Date.now();
  }
});
function serializeCtxItems(arr){
  const out=[];
  let prevSep=true;
  (arr||[]).forEach(it=>{
    if(!it||it==='-'){
      if(prevSep)return;
      prevSep=true;
      out.push({sep:true});
      return;
    }
    prevSep=false;
    const meta=parseCtxItem(it);
    const isSub=Array.isArray(it[1]);
    const iconSvg=meta.checked
      ?svg('check',14)
      :(meta.icon&&LUCIDE[meta.icon]?svg(meta.icon,14):'');
    if(isSub){
      out.push({label:meta.label,iconSvg,enabled:meta.enabled,danger:meta.danger,sub:serializeCtxItems(it[1])});
    }else{
      const id=String(++ctxOverlaySeq);
      if(meta.enabled&&typeof it[1]==='function')ctxOverlayActions.set(id,it[1]);
      out.push({id,label:meta.label,kbd:meta.kbd,iconSvg,enabled:meta.enabled,danger:meta.danger});
    }
  });
  if(out.length&&out[out.length-1].sep)out.pop();
  return out;
}
function closeCtxMenu(){
  ctxOverlayActions.clear();
  api?.closeCtxMenu?.();
  const ctx=$('#ctx');
  if(!ctx)return;
  clearTimeout(ctxSubCloseT);
  const wasOpen=ctx.classList.contains('open');
  ctx.classList.remove('open','show','armed');
  ctx.innerHTML='';
  if(ctxDocDown){removeEventListener('pointerdown',ctxDocDown,true);ctxDocDown=null;}
  if(ctxDocMove){removeEventListener('pointermove',ctxDocMove,true);ctxDocMove=null;}
  if(ctxKeyHandler){removeEventListener('keydown',ctxKeyHandler,true);ctxKeyHandler=null;}
  ctxOpenPos=null;
  if(wasOpen)layoutViews();
}
function parseCtxItem(it){
  const lang=typeof getEffectiveUILanguage==='function'?getEffectiveUILanguage():(store?.settings?.language||'zh-CN');
  let raw=translateStr(String(it[0]||''),lang);
  let checked=false;
  if(raw.startsWith('✓ ')){checked=true;raw=raw.slice(2);}
  else if(raw.startsWith('   ')){raw=raw.slice(3);}
  let kbd='';
  const m=raw.match(/\s*\(([⌘⇧⌥⌃A-Za-z0-9+]+)\)\s*$/);
  if(m){kbd=m[1];raw=raw.slice(0,m.index);}
  const opts=it[3]||{};
  const danger=opts.danger!==undefined?!!opts.danger:/^(移入回收站|删除|清空|关闭窗口|关闭 AI 窗口|解散文件夹|移出桌面|从桌面移除)/.test(raw); // i18n-ignore
  return {label:raw,checked,kbd,icon:it[2]||null,enabled:opts.enabled!==false,danger};
}
function buildCtxList(arr,isSub){
  const frag=document.createDocumentFragment();
  let prevSep=true;
  arr.forEach(it=>{
    if(!it||it==='-'){
      if(prevSep)return;
      prevSep=true;
      const sep=document.createElement('div');sep.className='ctx-sep';
      frag.appendChild(sep);return;
    }
    prevSep=false;
    const meta=parseCtxItem(it);
    const isSubmenu=Array.isArray(it[1]);
    const row=document.createElement('div');
    row.className='ctx-it'+(meta.enabled?'':' disabled')+(meta.danger?' danger':'')+(isSubmenu?' has-sub':'');
    row.setAttribute('role','menuitem');
    if(!meta.enabled)row.setAttribute('aria-disabled','true');
    const leadHtml=meta.checked
      ?`<span class="ctx-ic chk">${svg('check',14)}</span>`
      :(meta.icon&&LUCIDE[meta.icon]?`<span class="ctx-ic">${svg(meta.icon,14)}</span>`:'<span class="ctx-ic empty"></span>');
    const trailHtml=isSubmenu
      ?`<span class="ctx-arr">${svg('chevron-right',13)}</span>`
      :(meta.kbd?`<span class="ctx-kbd">${esc(meta.kbd)}</span>`:'');
    row.innerHTML=`${leadHtml}<span class="ctx-lbl">${esc(meta.label)}</span>${trailHtml}`;
    const closeSiblingSubs=()=>{
      let closed=false;
      row.parentElement?.querySelectorAll(':scope > .ctx-it.sub-open').forEach(r=>{
        if(r!==row){
          closed=true;
          r.classList.remove('sub-open');
          r.querySelectorAll('.sub-open').forEach(x=>x.classList.remove('sub-open'));
          r.querySelectorAll('.ctx-sub.show').forEach(x=>x.classList.remove('show'));
        }
      });
      if(closed)layoutViews();
    };
    if(isSubmenu){
      const sub=document.createElement('div');
      sub.className='ctx-sub';
      sub.appendChild(buildCtxList(it[1],true));
      row.appendChild(sub);
      row.addEventListener('pointerenter',()=>{
        const ctx=$('#ctx');
        if(!ctx?.classList.contains('armed'))return;
        clearTimeout(ctxSubCloseT);
        ctx.querySelectorAll('.ctx-it.kbd-act').forEach(x=>x.classList.remove('kbd-act'));
        closeSiblingSubs();
        const wasOpen=row.classList.contains('sub-open');
        row.classList.add('sub-open');
        sub.classList.remove('flip-l','flip-u');
        const rr=row.getBoundingClientRect();
        const sw=sub.offsetWidth||200,sh=sub.offsetHeight||160;
        if(rr.right+sw+10>innerWidth)sub.classList.add('flip-l');
        if(rr.top+sh+12>innerHeight)sub.classList.add('flip-u');
        layoutViews();
        if(!wasOpen){sub.classList.remove('show');requestAnimationFrame(()=>{if(row.classList.contains('sub-open')){sub.classList.add('show');layoutViews();}});}
      });
      row.addEventListener('pointerleave',ev=>{
        if(ev.relatedTarget&&row.contains(ev.relatedTarget))return;
        ctxSubCloseT=setTimeout(()=>{row.classList.remove('sub-open');sub.classList.remove('show');layoutViews();},130);
      });
    }else{
      row.addEventListener('pointerenter',()=>{
        const ctx=$('#ctx');
        if(!ctx?.classList.contains('armed'))return;
        clearTimeout(ctxSubCloseT);
        ctx.querySelectorAll('.ctx-it.kbd-act').forEach(x=>x.classList.remove('kbd-act'));
        closeSiblingSubs();
      });
      if(meta.enabled){
        row.addEventListener('click',ev=>{
          ev.stopPropagation();
          const fn=it[1];
          closeCtxMenu();
          if(typeof fn==='function')fn();
        });
      }
    }
    frag.appendChild(row);
  });
  const last=frag.lastChild;
  if(last&&last.classList?.contains('ctx-sep'))last.remove();
  return frag;
}
function ctxMenu(e,items,above,anchorEl){
  closeCtxMenu();
  const ox=e.clientX??0,oy=e.clientY??0;
  if(api?.openCtxMenu){
    const serialized=serializeCtxItems(items);
    if(!serialized.length)return;
    let anchorX=ox,anchorY=oy;
    if(above){
      const dock=$('#dock');
      const ar=anchorEl?.getBoundingClientRect?.();
      const dr=dock?.getBoundingClientRect?.();
      anchorX=ar?(ar.left+ar.width/2):ox;
      anchorY=dr?dr.top:(ar?ar.top:oy);
    }
    const seq=++ctxOverlaySession;
    api.openCtxMenu({
      seq,
      x:ox+2,y:oy+2,ox,oy,
      above:!!above,anchorX,anchorY,
      dark:document.body.classList.contains('dark'),
      isWin:api.platform==='win32',
      items:serialized,
    });
    return;
  }
  const ctx=$('#ctx');if(!ctx)return;
  ctx.innerHTML='';
  ctx.classList.toggle('dock-ctx',!!above);
  ctx.appendChild(buildCtxList(items,false));
  ctx.style.left='-9999px';ctx.style.top='-9999px';
  ctx.classList.add('open');
  const rect=ctx.getBoundingClientRect();
  const mw=rect.width||190,mh=rect.height||160;
  let x=ox+2,y=above?oy-mh-6:oy+2;
  if(above){
    const dock=$('#dock');
    const ar=anchorEl?.getBoundingClientRect?.();
    const dr=dock?.getBoundingClientRect?.();
    const targetCx=ar?(ar.left+ar.width/2):ox;
    const baseTop=dr?dr.top:(ar?ar.top:oy);
    x=targetCx-mw/2;
    if(x+mw+10>innerWidth)x=innerWidth-mw-10;
    if(x<10)x=10;
    y=baseTop-mh-8;
    if(y<34)y=34;
    const caretX=Math.max(16,Math.min(mw-16,Math.round(targetCx-x)));
    ctx.style.setProperty('--caret-x',caretX+'px');
  }else{
    ctx.style.removeProperty('--caret-x');
    if(x+mw+10>innerWidth)x=Math.max(10,ox-mw-2);
    if(y+mh+10>innerHeight)y=Math.max(34,innerHeight-mh-10);
    if(y<34)y=34;
  }
  ctx.style.left=Math.round(x)+'px';
  ctx.style.top=Math.round(y)+'px';
  ctxOpenPos={x:ox,y:oy};
  _layoutViewsNow();
  const pendingFreezes=[...windows.values()].map(w=>w.freezing).filter(Boolean);
  const showCtx=()=>{if(ctx.classList.contains('open'))requestAnimationFrame(()=>{if(ctx.classList.contains('open')){ctx.classList.add('show');layoutViews();}});};
  if(pendingFreezes.length){
    Promise.race([Promise.allSettled(pendingFreezes),new Promise(r=>setTimeout(r,200))]).then(showCtx);
  }else{
    showCtx();
  }
  ctxDocMove=ev=>{
    if(!ctxOpenPos)return;
    if(Math.hypot(ev.clientX-ctxOpenPos.x,ev.clientY-ctxOpenPos.y)>=3){
      ctx.classList.add('armed');
      removeEventListener('pointermove',ctxDocMove,true);ctxDocMove=null;
    }
  };
  ctxDocDown=ev=>{
    if(ev.target.closest?.('#ctx'))return;
    window._ctxClosedAt=Date.now();
    closeCtxMenu();
  };
  ctxKeyHandler=ev=>{
    if(!ctx.classList.contains('open'))return;
    if(ev.key==='Escape'){ev.preventDefault();ev.stopPropagation();closeCtxMenu();return;}
    if(ev.key==='ArrowDown'||ev.key==='ArrowUp'){
      ev.preventDefault();ev.stopPropagation();
      ctx.classList.add('armed');
      const rows=[...ctx.querySelectorAll(':scope > .ctx-it:not(.disabled)')];
      if(!rows.length)return;
      let cur=rows.findIndex(r=>r.classList.contains('kbd-act'));
      rows.forEach(r=>r.classList.remove('kbd-act'));
      cur=ev.key==='ArrowDown'?(cur+1)%rows.length:(cur<=0?rows.length-1:cur-1);
      rows[cur].classList.add('kbd-act');
      return;
    }
    if(ev.key==='Enter'){
      const act=ctx.querySelector(':scope > .ctx-it.kbd-act:not(.disabled)');
      if(act){ev.preventDefault();ev.stopPropagation();act.click();}
    }
  };
  addEventListener('pointermove',ctxDocMove,true);
  setTimeout(()=>{if(ctx.classList.contains('open'))addEventListener('pointerdown',ctxDocDown,true);},0);
  addEventListener('keydown',ctxKeyHandler,true);
}
function openModal(id){
  const m=$(id);clearTimeout(m._ct);
  m.classList.add('open');void m.offsetWidth;m.classList.add('show');
  layoutViews();
}
function closeModal(id){
  const m=$(id);clearTimeout(m._ct);
  m.classList.remove('show');
  m._ct=setTimeout(()=>{m.classList.remove('open');layoutViews()},220);
}
let editTarget=null,editIsNew=false,editIsStar=false,editCatTouched=false,editMetaReqSeq=0;
function normalizeEditPreviewUrl(raw){
  const s=String(raw||'').trim();
  if(!s||/^https?:\/\/?$/i.test(s))return '';
  return /^https?:\/\//i.test(s)?s:'https://'+s;
}
function renderEditIconPreview(url,title){
  const prev=$('#edit-icon-prev');if(!prev)return;
  const u=normalizeEditPreviewUrl(url);
  const lbl=String(title||'').trim()||hostKeyOf(u)||'W';
  prev.innerHTML=tileHTML(lbl,u);
  if(u)hydrateIcons(prev);
}
function setEditCatStatus(key,cls=''){
  const el=$('#edit-cat-status');if(!el)return;
  el.textContent=key?t(key):'';
  el.className='edit-bm-cat-status'+(cls?' '+cls:'');
}
function populateEditCategoryOptions(selectedVal=''){
  const sel=$('#edit-cat');if(!sel)return;
  const seen=new Set();
  const opts=[];
  const pushOpt=(val,label)=>{
    const v=String(val||'').trim();
    if(!v||seen.has(v))return;
    seen.add(v);
    opts.push({val:v,label:String(label||v)});
  };
  const smartCats=(typeof LP_SMART_CATS!=='undefined'&&Array.isArray(LP_SMART_CATS))?LP_SMART_CATS:[];
  for(const c of smartCats){
    pushOpt(c,typeof lpCatLabel==='function'?lpCatLabel(c):c);
  }
  const customCats=(typeof lpCustomCats==='function'?lpCustomCats():[]);
  for(const c of customCats){
    pushOpt(c,typeof lpCatLabel==='function'?lpCatLabel(c):c);
  }
  if(selectedVal&&selectedVal!=='__smart__'&&!seen.has(selectedVal)){
    pushOpt(selectedVal,typeof lpCatLabel==='function'?lpCatLabel(selectedVal):selectedVal);
  }
  sel.innerHTML='';
  for(const o of opts){
    const el=document.createElement('option');
    el.value=o.val;el.textContent=o.label;
    sel.appendChild(el);
  }
  const autoOpt=document.createElement('option');
  autoOpt.value='__smart__';autoOpt.textContent=t('html.editCatAuto');
  sel.appendChild(autoOpt);
  sel.value=selectedVal&&seen.has(selectedVal)?selectedVal:'__smart__';
}
function runEditSiteClassification(url,title,seq){
  const sel=$('#edit-cat');
  const u=normalizeEditPreviewUrl(url);
  if(!sel||!u||editCatTouched)return;
  const smartList=(typeof LP_SMART_CATS!=='undefined'&&Array.isArray(LP_SMART_CATS))?LP_SMART_CATS:[];
  const otherCat=smartList.length?smartList[smartList.length-1]:'';
  const isMatched=cat=>!!cat&&cat!==otherCat;
  const localCat=(typeof smartClassifyBookmark==='function'?smartClassifyBookmark({title,url:u}):'')||'';
  if(localCat){
    populateEditCategoryOptions(localCat);
  }
  if(typeof api.fetchSiteMeta!=='function'){
    setEditCatStatus(isMatched(localCat)?'html.editCatAutoLocal':'html.editCatAutoOther',isMatched(localCat)?'ok':'');
    return;
  }
  setEditCatStatus('html.editCatAnalyzing','loading');
  Promise.resolve(api.fetchSiteMeta(u)).then(res=>{
    if(seq!==editMetaReqSeq||editCatTouched||!$('#editmodal')?.classList.contains('open'))return;
    const meta=(res&&typeof res==='object'&&'meta' in res)?res.meta:res;
    const curTitle=($('#edit-name')?.value||'').trim()||title;
    const nextCat=(typeof smartClassifyBookmark==='function'?smartClassifyBookmark({title:curTitle,url:u},meta):localCat)||localCat;
    if(nextCat)populateEditCategoryOptions(nextCat);
    const hasMeta=!!(meta&&typeof meta==='object'&&(meta.description||meta.keywords||meta.ogType||meta.siteName||meta.title));
    if(isMatched(nextCat)){
      setEditCatStatus(hasMeta?'html.editCatAutoMeta':'html.editCatAutoLocal','ok');
    }else{
      setEditCatStatus('html.editCatAutoOther','');
    }
  }).catch(()=>{
    if(seq!==editMetaReqSeq||editCatTouched||!$('#editmodal')?.classList.contains('open'))return;
    setEditCatStatus(isMatched(localCat)?'html.editCatAutoLocal':'html.editCatAutoOther',isMatched(localCat)?'ok':'');
  });
}
function editBookmark(b,isNew=false,opts={}){
  editTarget=b;editIsNew=!!isNew;editIsStar=!!opts?.star;editCatTouched=false;
  const seq=++editMetaReqSeq;
  const titleEl=$('#edit-title'),saveBtn=$('#edit-save');
  if(titleEl)titleEl.textContent=t(editIsStar?'html.starBookmarkTitle':'html.editBookmarkTitle');
  if(saveBtn)saveBtn.textContent=t(editIsStar?'html.editConfirmSave':'common.save');
  $('#edit-name').value=b.title;
  $('#edit-url').value=b.url;
  renderEditIconPreview(b.url,b.title);
  const existingCat=String(b.category||'').trim();
  if(!editIsNew&&!editIsStar&&existingCat){
    populateEditCategoryOptions(existingCat);
    setEditCatStatus('html.editCatManual');
  }else{
    const initialCat=(typeof smartClassifyBookmark==='function'?smartClassifyBookmark({title:b.title,url:b.url}):'')||'';
    populateEditCategoryOptions(initialCat);
    runEditSiteClassification(b.url,b.title,seq);
  }
  openModal('#editmodal');
}
$('#edit-cat')?.addEventListener('change',()=>{
  editCatTouched=true;editMetaReqSeq++;
  const v=$('#edit-cat')?.value||'';
  setEditCatStatus(v==='__smart__'?'html.editCatAuto':'html.editCatManual');
});
$('#edit-icon-btn')?.addEventListener('click',()=>{
  if(!editTarget)return;
  const rawName=$('#edit-name').value.trim();
  const rawUrl=normalizeEditPreviewUrl($('#edit-url').value);
  if(!rawUrl){toast(t('app.bookmark.invalidUrl'));return}
  openIconPicker({...editTarget,title:rawName||hostKeyOf(rawUrl)||editTarget.title||rawUrl,url:rawUrl});
});
$('#edit-url')?.addEventListener('input',()=>{
  if(!editTarget)return;
  renderEditIconPreview($('#edit-url').value,$('#edit-name').value);
});
$('#edit-name')?.addEventListener('input',()=>{if(editTarget&&!normalizeEditPreviewUrl($('#edit-url').value))renderEditIconPreview('',$('#edit-name').value);});
api.onIconUpdated?.(()=>{
  if($('#editmodal')?.classList.contains('open')&&editTarget){
    renderEditIconPreview($('#edit-url').value,$('#edit-name').value);
  }
});
let iconPickerTarget=null;
const IM_PALETTES=[
  {nameKey:'app.iconPicker.palette.red',c1:'#ff5f57',c2:'#e11d48'},
  {nameKey:'app.iconPicker.palette.blue',c1:'#38bdf8',c2:'#0066ff'},
  {nameKey:'app.iconPicker.palette.green',c1:'#34d399',c2:'#059669'},
  {nameKey:'app.iconPicker.palette.purple',c1:'#a78bfa',c2:'#6d28d9'},
  {nameKey:'app.iconPicker.palette.orange',c1:'#fb923c',c2:'#ea580c'},
  {nameKey:'app.iconPicker.palette.black',c1:'#3f4451',c2:'#18181b'},
];
const IM_PRESETS=[
  {labelKey:'app.iconPicker.preset.mail',c1:'#ff5f57',c2:'#e11d48',path:'<rect x="4" y="6" width="16" height="12" rx="2"/><path d="m4 7 8 6 8-6"/>'},
  {labelKey:'app.iconPicker.preset.chat',c1:'#34d399',c2:'#059669',path:'<path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/>'},
  {labelKey:'app.iconPicker.preset.office',c1:'#38bdf8',c2:'#0284c7',path:'<rect x="2" y="7" width="20" height="14" rx="2"/><path d="M16 7V5a2 2 0 0 0-2-2h-4a2 2 0 0 0-2 2v2"/>'},
  {labelKey:'app.iconPicker.preset.doc',c1:'#60a5fa',c2:'#2563eb',path:'<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="8" y1="13" x2="16" y2="13"/><line x1="8" y1="17" x2="14" y2="17"/>'},
  {labelKey:'app.iconPicker.preset.cloud',c1:'#38bdf8',c2:'#0369a1',path:'<path d="M17.5 19H9a7 7 0 1 1 6.71-9h1.79a4.5 4.5 0 1 1 0 9Z"/>'},
  {labelKey:'app.iconPicker.preset.notes',c1:'#fbbf24',c2:'#d97706',path:'<path d="M4 19.5v-15A2.5 2.5 0 0 1 6.5 2H20v20H6.5a2.5 2.5 0 0 1 0-5H20"/>'},
  {labelKey:'app.iconPicker.preset.calendar',c1:'#fb7185',c2:'#e11d48',path:'<rect x="3" y="4" width="18" height="18" rx="2"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/>'},
  {labelKey:'app.iconPicker.preset.code',c1:'#3f4451',c2:'#18181b',path:'<polyline points="16 18 22 12 16 6"/><polyline points="8 6 2 12 8 18"/>'},
  {labelKey:'app.iconPicker.preset.ai',c1:'#a78bfa',c2:'#6d28d9',path:'<path d="m12 3-1.9 5.8a2 2 0 0 1-1.3 1.3L3 12l5.8 1.9a2 2 0 0 1 1.3 1.3L12 21l1.9-5.8a2 2 0 0 1 1.3-1.3L21 12l-5.8-1.9a2 2 0 0 1-1.3-1.3Z"/>'},
  {labelKey:'app.iconPicker.preset.music',c1:'#f43f5e',c2:'#be123c',path:'<path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/>'},
  {labelKey:'app.iconPicker.preset.video',c1:'#fb923c',c2:'#dc2626',path:'<polygon points="6 3 20 12 6 21 6 3"/>'},
  {labelKey:'app.iconPicker.preset.shop',c1:'#f97316',c2:'#c2410c',path:'<path d="M6 2 3 6v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6l-3-4Z"/><line x1="3" y1="6" x2="21" y2="6"/><path d="M16 10a4 4 0 0 1-8 0"/>'},
  {labelKey:'app.iconPicker.preset.finance',c1:'#10b981',c2:'#047857',path:'<rect x="2" y="5" width="20" height="14" rx="2"/><line x1="2" y1="10" x2="22" y2="10"/>'},
  {labelKey:'app.iconPicker.preset.nas',c1:'#64748b',c2:'#334155',path:'<rect x="2" y="3" width="20" height="7" rx="2"/><rect x="2" y="14" width="20" height="7" rx="2"/><line x1="6" y1="6.5" x2="6.01" y2="6.5"/><line x1="6" y1="17.5" x2="6.01" y2="17.5"/>'},
  {labelKey:'app.iconPicker.preset.network',c1:'#06b6d4',c2:'#0e7490',path:'<circle cx="12" cy="12" r="10"/><line x1="2" y1="12" x2="22" y2="12"/><path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z"/>'},
  {labelKey:'app.iconPicker.preset.kanban',c1:'#6366f1',c2:'#4338ca',path:'<line x1="18" y1="20" x2="18" y2="10"/><line x1="12" y1="20" x2="12" y2="4"/><line x1="6" y1="20" x2="6" y2="14"/>'},
  {labelKey:'app.iconPicker.preset.design',c1:'#ec4899',c2:'#be185d',path:'<circle cx="13.5" cy="6.5" r=".5" fill="#fff"/><circle cx="17.5" cy="10.5" r=".5" fill="#fff"/><circle cx="8.5" cy="7.5" r=".5" fill="#fff"/><circle cx="6.5" cy="12.5" r=".5" fill="#fff"/><path d="M12 2C6.5 2 2 6.5 2 12s4.5 10 10 10c.9 0 1.6-.7 1.6-1.6 0-.4-.2-.8-.4-1.1-.3-.3-.4-.7-.4-1.1 0-.9.7-1.6 1.6-1.6H16c3.3 0 6-2.7 6-6 0-4.9-4.5-8.6-10-8.6Z"/>'},
  {labelKey:'app.iconPicker.preset.security',c1:'#22c55e',c2:'#15803d',path:'<path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10Z"/>'},
];
function svgToDataUrl(svgStr){
  return 'data:image/svg+xml;base64,'+btoa(unescape(encodeURIComponent(svgStr)));
}
function makeCharIconDataUrl(txt,c1,c2){
  const clean=(String(txt||'C').trim()||'C').slice(0,2);
  const chars=[...clean].length;
  const fs=chars>=2?196:256;
  const safe=clean.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
  const svgStr=`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="${c1}"/><stop offset="100%" stop-color="${c2}"/></linearGradient></defs><rect width="512" height="512" fill="url(#g)"/><text x="256" y="272" text-anchor="middle" dominant-baseline="central" fill="#ffffff" font-family="-apple-system,BlinkMacSystemFont,'PingFang SC','SF Pro Display',sans-serif" font-size="${fs}" font-weight="700">${safe}</text></svg>`;
  return svgToDataUrl(svgStr);
}
function makePresetIconDataUrl(p){
  const svgStr=`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="${p.c1}"/><stop offset="100%" stop-color="${p.c2}"/></linearGradient></defs><rect width="512" height="512" fill="url(#g)"/><g transform="translate(116,116) scale(11.6667)" fill="none" stroke="#ffffff" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">${p.path}</g></svg>`;
  return svgToDataUrl(svgStr);
}
function renderBuiltinIconSections(b){
  const charEl=$('#im-builtin-chars'),preEl=$('#im-builtin-presets'),charIn=$('#im-char-in');
  if(!charEl||!preEl||!charIn)return;
  const txt=(charIn.value||'').trim()||((String(b?.title||'').trim()||siteKeyOf(b?.url)||'C').slice(0,1).toUpperCase());
  charEl.innerHTML=IM_PALETTES.map((pal,idx)=>{
    const du=makeCharIconDataUrl(txt,pal.c1,pal.c2);
    return `<button type="button" class="im-cand" data-im-char="${idx}">
      <div class="im-thumb"><img src="${du}" draggable="false"></div>
      <span class="im-lbl">${esc(t(pal.nameKey))}</span>
    </button>`;
  }).join('');
  charEl.querySelectorAll('[data-im-char]').forEach(btn=>btn.onclick=async()=>{
    const pal=IM_PALETTES[+btn.dataset.imChar];if(!pal)return;
    const du=makeCharIconDataUrl(txt,pal.c1,pal.c2);
    const res=await api.setCustomIcon(b.url,{kind:'dataUrl',dataUrl:du});
    if(res?.ok){toast(t('app.iconPicker.appliedChar',{txt}));closeModal('#iconmodal');}
    else toast(res?.error||t('app.iconPicker.changeFail'));
  });
  const curLang=typeof getEffectiveUILanguage==='function'?getEffectiveUILanguage():(store?.settings?.language||'zh-CN');
  if(preEl.dataset.ready!==curLang){
    preEl.dataset.ready=curLang;
    preEl.innerHTML=IM_PRESETS.map((p,idx)=>{
      const du=makePresetIconDataUrl(p);
      return `<button type="button" class="im-cand" data-im-pre="${idx}">
        <div class="im-thumb"><img src="${du}" draggable="false"></div>
        <span class="im-lbl">${esc(t(p.labelKey))}</span>
      </button>`;
    }).join('');
  }
  preEl.querySelectorAll('[data-im-pre]').forEach(btn=>btn.onclick=async()=>{
    const p=IM_PRESETS[+btn.dataset.imPre];if(!p)return;
    const du=makePresetIconDataUrl(p);
    const res=await api.setCustomIcon(b.url,{kind:'dataUrl',dataUrl:du});
    if(res?.ok){toast(t('app.iconPicker.appliedPreset',{label:t(p.labelKey)}));closeModal('#iconmodal');}
    else toast(res?.error||t('app.iconPicker.changeFail'));
  });
}
async function fetchRemoteIconCands(b){
  const box=$('#im-cands');if(!box||!b)return;
  box.innerHTML=`<div style="grid-column:1/-1;text-align:center;padding:18px 0;color:var(--muted);font-size:12px">${esc(t('app.iconPicker.fetching'))}</div>`;
  const list=await api.listIconCandidates(b.url).catch(()=>[]);
  if(iconPickerTarget!==b)return;
  if(!list||!list.length){
    box.innerHTML=`<div style="grid-column:1/-1;text-align:center;padding:14px 0;color:var(--muted);font-size:12px">${esc(t('app.iconPicker.fetchEmpty'))}</div>`;
    return;
  }
  box.innerHTML=list.map((it,idx)=>{
    const isLow=it.w&&it.h&&Math.min(it.w,it.h)<48&&!/矢量|vector|svg/i.test(it.detail||''); // i18n-ignore
    const safeUrl=/^(?:data:image\/|https?:\/\/)/i.test(String(it.dataUrl||''))?esc(it.dataUrl):'';
    return `<button type="button" class="im-cand ${isLow?'low':''}" data-ic-idx="${idx}">
      <div class="im-thumb pad">${safeUrl?`<img src="${safeUrl}" draggable="false">`:''}</div>
      <span class="im-lbl">${esc(it.label)}</span>
      <span class="im-sub">${esc(it.detail)}${isLow?esc(t('app.iconPicker.lowRes')):''}</span>
    </button>`;
  }).join('');
  box.querySelectorAll('[data-ic-idx]').forEach(btn=>btn.onclick=async()=>{
    const it=list[+btn.dataset.icIdx];if(!it)return;
    const res=await api.setCustomIcon(b.url,{kind:'dataUrl',dataUrl:it.dataUrl});
    if(res?.ok){toast(t('app.iconPicker.appliedRemote',{label:it.label}));closeModal('#iconmodal');}
    else toast(res?.error||t('app.iconPicker.changeFail'));
  });
}
async function openIconPicker(b){
  if(!b||!b.url)return;
  iconPickerTarget=b;
  $('#im-title').textContent=t('app.iconPicker.title',{title:b.title});
  $('#im-url').value='';
  const defChar=([...(String(b.title||'').trim()||siteKeyOf(b.url)||'C')][0]||'C').toUpperCase();
  const charIn=$('#im-char-in');
  if(charIn){
    charIn.value=defChar;
    charIn.oninput=()=>renderBuiltinIconSections(b);
  }
  renderBuiltinIconSections(b);
  openModal('#iconmodal');
  fetchRemoteIconCands(b);
}
$('#im-refetch')?.addEventListener('click',()=>{if(iconPickerTarget)fetchRemoteIconCands(iconPickerTarget);});
$('#im-close').onclick=()=>closeModal('#iconmodal');
$('#im-reset').onclick=async()=>{
  if(!iconPickerTarget)return;
  await api.setCustomIcon(iconPickerTarget.url,{kind:'reset'});
  toast(t('app.iconPicker.resetDone'));closeModal('#iconmodal');
};
$('#im-pick-file').onclick=async()=>{
  if(!iconPickerTarget)return;
  const res=await api.setCustomIcon(iconPickerTarget.url,{kind:'file'});
  if(res?.ok){toast(t('app.iconPicker.customApplied'));closeModal('#iconmodal')}
  else if(!res?.canceled)toast(res?.error||t('app.iconPicker.customFail'));
};
$('#im-apply-url').onclick=async()=>{
  if(!iconPickerTarget)return;
  const u=$('#im-url').value.trim();if(!u){toast(t('app.iconPicker.enterUrl'));return}
  const res=await api.setCustomIcon(iconPickerTarget.url,{kind:'url',url:u});
  if(res?.ok){toast(t('app.iconPicker.urlApplied'));closeModal('#iconmodal')}
  else toast(res?.error||t('app.iconPicker.urlDownloadFail'));
};
let cfFn=null;
function confirmDlg(title,body,fn){$('#cf-title').textContent=title;$('#cf-body').textContent=body;cfFn=fn;openModal('#confirmmodal')}
$('#edit-cancel').onclick=()=>{editMetaReqSeq++;editTarget=null;editIsNew=false;editIsStar=false;editCatTouched=false;closeModal('#editmodal')};
$('#edit-save').onclick=()=>{
  if(editTarget){
    const rawName=$('#edit-name').value.trim();
    let rawUrl=$('#edit-url').value.trim();
    if(!rawUrl||/^https?:\/\/?$/i.test(rawUrl)){toast(t('app.bookmark.invalidUrl'));return}
    if(!/^https?:\/\//i.test(rawUrl))rawUrl='https://'+rawUrl;
    const dup=findDuplicateBookmark(rawUrl,editIsNew?null:editTarget.id);
    if(dup){toast(t('app.bookmark.dupUrl',{title:dup.title}));return}
    editTarget.title=rawName||hostKeyOf(rawUrl)||rawUrl;
    editTarget.url=rawUrl;
    const catSel=$('#edit-cat');
    if(catSel){
      const cv=String(catSel.value||'').trim();
      if(cv==='__smart__')editTarget.category='';
      else if(cv)editTarget.category=cv;
    }
    if(editIsNew)store.bookmarks.push(editTarget);
    save();renderDesktop();renderDock();syncWebWindows();
    if(editIsStar)toast(t('winPop.toast.starred'));
    if($('#launchpad')?.classList.contains('open'))renderLaunchpad($('#lp-search')?.value.trim()||'',true);
  }
  editMetaReqSeq++;editTarget=null;editIsNew=false;editIsStar=false;editCatTouched=false;closeModal('#editmodal');
};
$('#cf-cancel').onclick=()=>closeModal('#confirmmodal');
$('#cf-ok').onclick=()=>{closeModal('#confirmmodal');cfFn&&cfFn()};
function parseClipboardUrl(raw){
  const s=(raw||'').trim();
  if(!s||s.length>2048||/\s/.test(s))return null;
  if(/^https?:\/\/[^\s/$.?#].[^\s]*$/i.test(s)){
    try{const u=new URL(s);return {url:u.href,host:u.hostname.replace(/^www\./,'')}}catch{return null}
  }
  return null;
}
function compactDesktopIcons(){
  reflowDesktopIcons({byName:false});
  save();renderDesktop(true);toast(t('app.desktop.compacted'));
}
function sortDesktopIconsByName(){
  reflowDesktopIcons({byName:true});
  save();renderDesktop(true);toast(t('app.desktop.sortedByName'));
}
function minimizeAllWindows(){
  const openKeys=[...windows.entries()].filter(([,w])=>!w.closing&&!w.minimized).map(([k])=>k);
  if(!openKeys.length){toast(t('app.desktop.noMinWins'));return}
  openKeys.forEach(k=>minimizeWindow(k));
  toast(t('app.desktop.minimizedCount',{count:openKeys.length}));
}
async function closeAllWindows(){
  const openEntries=[...windows.entries()].filter(([,w])=>!w.closing);
  if(!openEntries.length){toast(t('app.desktop.noCloseWins'));return}
  if(activePopWin)closeWinPop(activePopWin);
  const allWebIds=new Set();
  openEntries.forEach(([,W])=>{
    W.closing=true;W._closingPrep=true;
    W.anim?.cancel();
    if(W.kind==='web'){
      (W.tabs||[]).forEach(t=>allWebIds.add(t.id));
      if(W.id)allWebIds.add(W.id);
    }
  });
  if(allWebIds.size){
    if(api.hideWinNow)await api.hideWinNow([...allWebIds],true).catch(()=>{});
    else allWebIds.forEach(tid=>api.winBounds(tid,null));
    await new Promise(r=>requestAnimationFrame(r));
  }
  let count=0;
  openEntries.forEach(([key,W])=>{
    if(key==='sys:settings'&&typeof window._panvoKbdRecCleanup==='function'){try{window._panvoKbdRecCleanup()}catch{}window._panvoKbdRecCleanup=null}
    if(W.kind==='web'){
      const ids=new Set((W.tabs||[]).map(t=>t.id));
      if(W.id)ids.add(W.id);
      ids.forEach(tid=>api.closeWin(tid));
    }
    W.el.remove();
    windows.delete(key);
    count++;
  });
  renderDock();layoutViews();
  toast(t('app.desktop.closedCount',{count}));
}
$('#desktop').addEventListener('contextmenu',async e=>{
  if(e.target.id!=='desktop')return;e.preventDefault();
  const clip=parseClipboardUrl(await api.readClipboardText().catch(()=>''));
  const visibleWinCount=[...windows.values()].filter(w=>!w.closing&&!w.minimized).length;
  const totalWinCount=[...windows.values()].filter(w=>!w.closing).length;
  const hasClosedTabs=closedTabStack.length>0;

  const organizeSubmenu=[
    [t('app.desktop.ctxEditLayout'),()=>{setJiggle(true);toast(t('app.desktop.ctxEditToast'))},'move'],
    '-',
    [t('app.desktop.ctxCompact'),()=>compactDesktopIcons(),'layout-grid'],
    [t('app.desktop.ctxSortName'),()=>sortDesktopIconsByName(),'sliders-horizontal'],
    '-',
    [t('app.desktop.ctxResetLayout'),()=>confirmDlg(t('app.desktop.ctxResetLayout'),t('app.desktop.ctxResetConfirm'),()=>resetDesktopLayout()),'rotate-ccw']
  ];
  const isWin=api?.platform==='win32';
  const windowSubmenu=[
    [t('app.desktop.ctxMinimizeAll'),()=>minimizeAllWindows(),'minus',{enabled:visibleWinCount>0}],
    [t('app.desktop.ctxCloseAll',{key:isWin?'Ctrl+Shift+W':'⇧⌘W'}),()=>closeAllWindows(),'x',{enabled:totalWinCount>0,danger:true}],
    '-',
    [t('app.desktop.ctxReopenTab',{key:isWin?'Ctrl+Shift+T':'⇧⌘T'}),()=>reopenClosedTab(),'history',{enabled:hasClosedTabs}],
  ];
  const clipItems=clip?[
    [t('app.desktop.ctxOpenClip',{host:clip.host.length>20?clip.host.slice(0,20)+'…':clip.host}),()=>openWeb(clip.url,clip.host,true,null,null,true),'globe'],
    [t('app.desktop.ctxSaveClip'),()=>{
      const dup=findDuplicateBookmark(clip.url);
      if(dup){toast(t('app.bookmark.dupLink',{title:dup.title}));return}
      const b={id:'b'+Date.now(),title:clip.host,url:clip.url,onDesktop:true};
      editBookmark(b,true);
    },'bookmark-plus'],
    '-'
  ]:[];

  ctxMenu(e,[
    ...clipItems,
    [t('app.desktop.ctxRefresh'),()=>refreshDesktopUI(),'rotate-cw'],
    [t('app.desktop.ctxNewWebWin'),()=>{const nw=getNewWindowTarget();openWeb(nw.url,nw.title,true,null,null,false,{newWindow:true})},'app-window'],
    [t('app.desktop.ctxNewIncog'),()=>{const nw=getNewWindowTarget();openWeb(nw.url,t('app.desktop.incogTitle'),true,null,null,false,{incognito:true});toast(t('app.desktop.incogOpened'))},'shield'],
    [t('app.desktop.ctxNewBookmark'),()=>{const b={id:'b'+Date.now(),title:t('app.bookmark.newDefault'),url:'https://',onDesktop:true};
      editBookmark(b,true)},'bookmark-plus'],
    '-',
    [t('app.desktop.ctxOrganize'),organizeSubmenu,'move'],
    [t('app.desktop.ctxWinMgr'),windowSubmenu,'layers'],
    '-',
    [t('app.desktop.ctxCmdPalette',{key:isWin?'Ctrl+K':'⌘K'}),()=>openCmdPalette(),'search'],
    [t('app.aboutPanvo'),()=>{setTab='about';openSystem('settings')},'info']
  ]);
});
function refreshDesktopUI(){
  const hasEnabledWidget=kind=>Array.isArray(store?.widgets)&&store.widgets.some(w=>w&&(w.id===kind||w.kind===kind)&&w.enabled!==false);
  try{renderDesktop(true);}catch{}
  try{renderDock();}catch{}
  try{if(hasEnabledWidget('weather')&&typeof refreshAllWeathers==='function')Promise.resolve(refreshAllWeathers(true)).catch(()=>{});}catch{}
  try{if(hasEnabledWidget('clock')&&typeof refreshCalendar==='function')Promise.resolve(refreshCalendar(true)).catch(()=>{});}catch{}
  try{if(typeof refreshAllWorkspaceCards==='function')refreshAllWorkspaceCards();}catch{}
  try{syncWebWindows();}catch{}
  try{reflowAiPipWindows();}catch{}
  try{if(typeof refreshAllPinnedExtBars==='function')Promise.resolve(refreshAllPinnedExtBars()).catch(()=>{});}catch{}
  toast(t('app.desktop.refreshed'));
}
function focusedWin(){return [...windows.entries()].find(([,w])=>w.el.classList.contains('focused'))}
function focusWindowByIndex(idx){
  const list=[...windows.entries()].filter(([,w])=>!w.closing);
  const hit=list[idx-1];
  if(hit)showWindow(hit[0],{instant:true});
}
addEventListener('keydown',e=>{
  const mod=navigator.platform.includes('Mac')?e.metaKey:e.ctrlKey,k=e.key.toLowerCase();
  if(e.key==='Escape'){
    if($('#ctx')?.classList.contains('open')){closeCtxMenu();return}
    if($('#folder-pop')?.classList.contains('open')){closeFolderPop();return}
    const openModals=['#pinmodal','#importmodal','#catmodal','#cmdmodal','#widgetmodal','#citymodal','#engmodal','#wsmodal','#editmodal','#iconmodal','#confirmmodal'].filter(id=>$(id)?.classList.contains('open'));
    if(openModals.length){
      if(openModals.includes('#iconmodal')&&openModals.includes('#editmodal')){closeModal('#iconmodal');return}
      openModals.forEach(id=>closeModal(id));return
    }
    if($('#launchpad')?.classList.contains('open')&&lpEditMode){setLpEditMode(false);return}
    showOverlay(null);setJiggle(false);if(wsEditingUid){wsEditingUid=null;refreshAllWorkspaceCards()}windows.forEach(W=>closeWinPop(W));api.closeFindPop();
    closeEngineDropdown();closeSearchHistory();closeGreenPop();
    const fsEntry=[...windows.entries()].find(([,w])=>w.fullscreen&&!w.closing);
    if(fsEntry){toggleFullScreen(fsEntry[0]);return}
    const fwEsc=focusedWin()?.[1];
    if(fwEsc?.kind==='web'&&fwEsc.focusMode&&!fwEsc.closing){toggleFocusMode(fwEsc);return}}
  if(!e.shiftKey&&!e.altKey&&!e.ctrlKey&&!e.metaKey&&k==='f11'){
    e.preventDefault();
    const fsEntry=[...windows.entries()].find(([,w])=>w.fullscreen&&!w.closing);
    if(fsEntry){toggleFullScreen(fsEntry[0]);return}
    const fw0=focusedWin();
    if(fw0)toggleFullScreen(fw0[0]);
    return;
  }
  if(mod&&!e.shiftKey&&!e.altKey&&k==='k'){e.preventDefault();openCmdPalette();return}
  if(typeof eventToAccel==='function'){
    const curAccel=eventToAccel(e);
    const agentSc=(store?.settings?.shortcuts?.['toggle-ai-agent']||'Shift+CmdOrCtrl+A').toLowerCase();
    if(curAccel&&curAccel.toLowerCase()===agentSc){e.preventDefault();window.panvoAgentSidebar?.toggle?.();return;}
  }
  const fw=focusedWin(),key=fw?.[0],FW=fw?.[1];
  if(e.ctrlKey&&e.altKey&&key&&['arrowleft','arrowright','arrowup','arrowdown'].includes(k)){
    e.preventDefault();
    if(k==='arrowleft')tileWin(key,'left');
    else if(k==='arrowright')tileWin(key,'right');
    else if(k==='arrowup')tileWin(key,'fill');
    else if(k==='arrowdown'&&FW?.maxed)toggleMax(key);
    return;
  }
  if(mod&&e.shiftKey&&k==='t'){e.preventDefault();reopenClosedTab();return}
  if(mod&&e.shiftKey&&k==='r'&&!FW){e.preventDefault();api.hardReload();return}
  if(mod&&e.shiftKey&&k==='f'&&FW?.kind==='web'){e.preventDefault();toggleFocusMode(FW);return}
  if(mod&&!e.shiftKey&&!e.altKey&&/^[1-9]$/.test(k)){e.preventDefault();focusWindowByIndex(+k);return}
  if(mod&&k==='l'&&FW?.kind==='web'){e.preventDefault();expandAddr(FW,true,true)}
  if(mod&&k==='['&&FW?.kind==='web'){e.preventDefault();api.back(FW.id)}
  if(mod&&k===']'&&FW?.kind==='web'){e.preventDefault();api.fwd(FW.id)}
  if(e.altKey&&!e.ctrlKey&&!e.metaKey&&!e.shiftKey&&FW?.kind==='web'){if(k==='arrowleft'){e.preventDefault();api.back(FW.id)}if(k==='arrowright'){e.preventDefault();api.fwd(FW.id)}}
  if(mod&&k==='d'&&FW?.kind==='web'){e.preventDefault();starWindow(FW.id)}
  if(mod&&k==='p'&&FW?.kind==='web'){e.preventDefault();api.winAction(FW.id,'print')}
});
let winSwOpen=false,winSwKeys=[],winSwIdx=0,winSwTimer=null;
function switcherSurfaceBg(surf,r,iconsClean){
  if(surf==='full')return (r&&r.bg)||'transparent';
  if(surf==='dark')return 'linear-gradient(180deg,#343438 0%,#1a1a1d 100%)';
  if(surf==='tinted'&&!iconsClean&&r&&r.hue!==null&&r.hue!==undefined){
    return `linear-gradient(180deg,hsl(${r.hue} 44% 99%) 0%,hsl(${r.hue} 32% 93.5%) 100%)`;
  }
  return '#fff';
}
function resolveSwitcherWebIcon(w,st){
  const iconsClean=!!document?.body?.classList?.contains?.('icons-clean');
  const fromResolved=r=>{
    if(!r?.src)return null;
    const cover=r.mode==='cover';
    const surf=r.surface||(cover?'full':'light');
    return {icon:r.src,cover,bg:switcherSurfaceBg(surf,r,iconsClean)};
  };
  const fromTileEl=tile=>{
    if(!tile)return null;
    const img=tile.querySelector?.('img');
    const src=img?.getAttribute?.('src')||img?.src||'';
    if(!src)return null;
    if(img.complete===false||(typeof img.naturalWidth==='number'&&img.naturalWidth>0&&img.naturalWidth<=1))return null;
    const cover=!!img.classList?.contains?.('cover');
    const cl=tile.classList;
    const surf=cl?.contains?.('surf-full')?'full':cl?.contains?.('surf-dark')?'dark':cl?.contains?.('surf-tinted')?'tinted':(cover?'full':'light');
    const ih=tile.style?.getPropertyValue?.('--ih')?.trim?.();
    const hue=ih!==''&&ih!==undefined&&!Number.isNaN(Number(ih))?Number(ih):null;
    const bg=surf==='full'?(tile.style?.background||tile.style?.backgroundColor||'transparent'):switcherSurfaceBg(surf,{hue},iconsClean);
    return {icon:src,cover,bg};
  };
  const refUrl=(w?.dockUrl&&!String(w.dockUrl).startsWith('about:'))?w.dockUrl:(w?.url||st?.url||'');
  const appKey=(typeof winAppKeyOf==='function'?winAppKeyOf(w):'')||(typeof siteKeyOf==='function'&&refUrl?siteKeyOf(refUrl):'');
  const bm=(typeof findBookmarkForUrl==='function'&&refUrl)?findBookmarkForUrl(refUrl,appKey):null;
  const candUrls=[];
  const pushCand=u=>{if(u&&typeof u==='string'&&!u.startsWith('about:')&&!candUrls.includes(u))candUrls.push(u);};
  pushCand(bm?.url);
  pushCand(w?.dockUrl);
  pushCand(w?.url);
  pushCand(st?.url);
  if(typeof iconResolved!=='undefined'&&iconResolved){
    for(const u of candUrls){
      const hit=fromResolved(iconResolved.get(u));
      if(hit)return hit;
    }
    if(appKey&&typeof siteKeyOf==='function'){
      for(const [u,r] of iconResolved.entries()){
        if(r?.src&&siteKeyOf(u)===appKey){
          const hit=fromResolved(r);
          if(hit)return hit;
        }
      }
    }
  }
  if(typeof document!=='undefined'&&document?.querySelectorAll){
    if(bm?.id){
      for(const tile of document.querySelectorAll('#desktop .icon[data-bid] .tile')){
        const host=tile.closest?.('[data-bid]');
        if(host?.dataset?.bid===bm.id){
          const hit=fromTileEl(tile);
          if(hit)return hit;
        }
      }
    }
    for(const di of document.querySelectorAll('#dock .dockitem[data-url]')){
      const du=di.dataset?.url||'';
      if(du&&(candUrls.includes(du)||(appKey&&typeof siteKeyOf==='function'&&siteKeyOf(du)===appKey))){
        const hit=fromTileEl(di.querySelector?.('.tile'));
        if(hit)return hit;
      }
    }
  }
  const pillTile=w?.el?.querySelector?.('.sitepill .pill-ic');
  const pillTileHit=fromTileEl(pillTile);
  if(pillTileHit)return pillTileHit;
  const pillImg=w?.el?.querySelector?.('.sitepill .pill-ic img, .sitepill img.raw-fav');
  if(pillImg?.src&&pillImg.complete&&pillImg.naturalWidth>1){
    const cover=!!pillImg.classList?.contains?.('cover');
    return {icon:pillImg.src,cover,bg:cover?'transparent':'#fff'};
  }
  if(st?.favicon)return {icon:st.favicon,cover:false,bg:'#fff'};
  return null;
}
function pushSwitcherView(){
  const dark=document.body.classList.contains('dark');
  const items=winSwKeys.map(k=>{
    const w=windows.get(k);
    const title=String(w?.title||w?.url||t('app.winFallback'));
    const letter=String((w?.title||w?.url||'W').trim().slice(0,1).toUpperCase());
    let icon='',svgStr='',cover=false,bg='linear-gradient(135deg,#38bdf8,#0284c7)';
    if(k.startsWith('sys:')){
      const sysInfo=SYSTEM[k.slice(4)];
      const rawTile=(sysInfo?.icon&&SYS_TILE[sysInfo.icon])||'';
      if(/^\s*<svg\b/i.test(rawTile)){
        svgStr=rawTile;
        bg='transparent';
      }else if(sysInfo?.icon==='app-window'){
        icon=new URL(dark?'app-icon-dark.png':'app-icon-light.png',location.href).href;
        cover=true;
        bg='transparent';
      }else{
        const m=rawTile.match(/<img\b[^>]*\bsrc\s*=\s*"([^"]+)"/i);
        if(m&&m[1]){
          icon=new URL(m[1],location.href).href;
          cover=true;
          bg='transparent';
        }
      }
    }else if(w?.url||w?.dockUrl){
      const st=winState.find(s=>s.id===w.id);
      const resolved=resolveSwitcherWebIcon(w,st);
      if(resolved){
        icon=resolved.icon;
        cover=resolved.cover;
        bg=resolved.bg;
      }
    }
    return {title,letter,icon,svg:svgStr,cover,bg};
  });
  const sig=winSwKeys.join('|')+'|'+(dark?1:0)+'|'+items.map(it=>it.svg?'s':(it.icon?`${it.cover?1:0}:${it.bg.slice(0,12)}:${it.icon.slice(-24)}`:'0')).join(',');
  api.showSwitcher({dark,idx:winSwIdx,sig,items});
}
function cycleWindowImmediate(delta){
  const list=[...windows.entries()]
    .filter(([,w])=>!w.closing)
    .sort((a,b)=>{
      const fa=a[1].el.classList.contains('focused')?1:0;
      const fb=b[1].el.classList.contains('focused')?1:0;
      if(fa!==fb)return fb-fa;
      return (+b[1].el.style.zIndex||0)-(+a[1].el.style.zIndex||0);
    });
  if(list.length<2)return;
  const targetIdx=delta>=0?1:(list.length-1);
  const [targetKey,targetWin]=list[targetIdx];
  if(!targetKey||!targetWin)return;
  if(targetWin.minimized)showWindow(targetKey,{instant:true});
  else focusWindow(targetKey,{switchFast:true});
}
function stepWinSwitcher(delta){
  if(document.querySelector('.set-kbd.recording'))return;
  if(!winSwOpen){
    const list=[...windows.entries()]
      .filter(([,w])=>!w.closing)
      .sort((a,b)=>{
        const fa=a[1].el.classList.contains('focused')?1:0;
        const fb=b[1].el.classList.contains('focused')?1:0;
        if(fa!==fb)return fb-fa;
        return (+b[1].el.style.zIndex||0)-(+a[1].el.style.zIndex||0);
      });
    if(!list.length){api.hideSwitcher();return;}
    if(list.length===1){
      api.hideSwitcher();
      const [k,w]=list[0];
      if(w.minimized)showWindow(k,{instant:true});else focusWindow(k);
      return;
    }
    winSwKeys=list.map(([k])=>k);
    winSwIdx=delta>=0?1:(winSwKeys.length-1);
    winSwOpen=true;
    pushSwitcherView();
  }else{
    winSwIdx=(winSwIdx+delta+winSwKeys.length)%winSwKeys.length;
    api.showSwitcher({idxOnly:true,idx:winSwIdx});
  }
  clearTimeout(winSwTimer);
  winSwTimer=setTimeout(()=>{if(winSwOpen)commitWinSwitcher()},1200);
}
function commitWinSwitcher(pickIdx){
  clearTimeout(winSwTimer);
  if(!winSwOpen)return;
  const _swT0=performance.now();
  if(typeof pickIdx==='number'&&pickIdx>=0&&pickIdx<winSwKeys.length){
    winSwIdx=pickIdx;
  }
  const targetKey=winSwKeys[winSwIdx];
  winSwOpen=false;winSwKeys=[];
  api.hideSwitcher();
  const _swT1=performance.now();
  if(targetKey&&windows.has(targetKey)){
    const w=windows.get(targetKey);
    if(w.minimized)showWindow(targetKey,{instant:true});
    else focusWindow(targetKey,{switchFast:true});
  }
  const _swT2=performance.now();
  if(api?.platform==='win32'||_swT2-_swT0>16){
    console.log(`[switch-perf] target=${targetKey} hideMs=${(_swT1-_swT0).toFixed(1)} focusMs=${(_swT2-_swT1).toFixed(1)} totalMs=${(_swT2-_swT0).toFixed(1)}`);
  }
}
function cancelWinSwitcher(){
  clearTimeout(winSwTimer);
  if(!winSwOpen)return;
  winSwOpen=false;winSwKeys=[];
  api.hideSwitcher();
}
addEventListener('keyup',e=>{
  if(!winSwOpen)return;
  if(e.key==='Alt'||e.key==='Meta'||e.key==='Control'||(!e.altKey&&!e.metaKey&&!e.ctrlKey)){
    commitWinSwitcher();
  }
});
let winSwDragBase=0;
function openWinSwitcherForDrag(step){
  if(document.querySelector('.set-kbd.recording'))return;
  const list=[...windows.entries()]
    .filter(([,w])=>!w.closing)
    .sort((a,b)=>{
      const fa=a[1].el.classList.contains('focused')?1:0;
      const fb=b[1].el.classList.contains('focused')?1:0;
      if(fa!==fb)return fb-fa;
      return (+b[1].el.style.zIndex||0)-(+a[1].el.style.zIndex||0);
    });
  if(list.length<2){api.hideSwitcher();return;}
  clearTimeout(winSwTimer);
  winSwKeys=list.map(([k])=>k);
  winSwDragBase=0;
  winSwIdx=((winSwDragBase+step)%winSwKeys.length+winSwKeys.length)%winSwKeys.length;
  winSwOpen=true;
  pushSwitcherView();
}
function moveWinSwitcherForDrag(step){
  if(!winSwOpen||winSwKeys.length<2)return;
  clearTimeout(winSwTimer);
  const next=((winSwDragBase+step)%winSwKeys.length+winSwKeys.length)%winSwKeys.length;
  if(next===winSwIdx)return;
  winSwIdx=next;
  api.showSwitcher({idxOnly:true,idx:winSwIdx});
}
api.onMenuAction(a=>{
  const fw=focusedWin(),key=fw?.[0],W=fw?.[1];
  if(a==='switch-win-next'){stepWinSwitcher(1);return}
  if(a==='switch-win-prev'){stepWinSwitcher(-1);return}
  const isWindowDragActive=()=>Boolean(
    window._winPointerDragging
    ||(window._winDragEndedAt&&Date.now()-window._winDragEndedAt<240)
    ||[...windows.values()].some(w=>w.dragging||w.resizing)
  );
  if(a==='switch-win-step-next'){if(!isWindowDragActive())cycleWindowImmediate(1);return}
  if(a==='switch-win-step-prev'){if(!isWindowDragActive())cycleWindowImmediate(-1);return}
  if(a.startsWith('switch-drag:')){
    if(isWindowDragActive()){cancelWinSwitcher();return}
    const [,phase,rawStep]=a.split(':');
    const step=parseInt(rawStep,10)||0;
    if(phase==='start')openWinSwitcherForDrag(step);
    else if(phase==='move')moveWinSwitcherForDrag(step);
    else if(phase==='commit')commitWinSwitcher();
    else if(phase==='cancel')cancelWinSwitcher();
    return;
  }
  if(a==='switch-win-commit'){commitWinSwitcher();return}
  if(a==='switch-win-cancel'){cancelWinSwitcher();return}
  if(a.startsWith('switch-win-pick-')){commitWinSwitcher(+a.slice(16));return}
  if(a==='about'){setTab='about';openSystem('settings')}
  else if(a==='local-cmd-wallpaper-sync'){
    api.getStore().then(st=>{
      if(st?.settings){store.settings.bingIdx=st.settings.bingIdx;store.settings.customWallpaper=st.settings.customWallpaper;}
      applyStoredWallpaper({notifyError:true});
      if(windows.has('sys:settings')&&(setTab==='appearance'||setTab==='wallpaper'))fillSystem('settings');
    }).catch(()=>{});
  }
  else if(a==='win-close-action-sync'){
    api.getStore().then(st=>{
      if(st?.settings&&st.settings.winCloseAction){
        store.settings.winCloseAction=st.settings.winCloseAction;
      }
      if(windows.has('sys:settings')&&setTab==='general')fillSystem('settings');
    }).catch(()=>{});
  }
  else if(a==='settings-network'){setTab='network';openSystem('settings')}
  else if(a==='settings')openSystem('settings');
  else if(a==='store')openSystem('store');
  else if(a==='launchpad')showOverlay('launchpad');
  else if(a==='history')openSystem('history');
  else if(a==='downloads')openSystem('downloads');
  else if(a==='new-window'){const nw=getNewWindowTarget();openWeb(nw.url,nw.title,true,null,null,false,{newWindow:true})}
  else if(a==='reopen-tab')reopenClosedTab();
  else if(a==='print'&&W?.kind==='web')api.winAction(W.id,'print');
  else if(a.startsWith('focus-win-'))focusWindowByIndex(+a.slice(10));
  else if(a==='close-window'){
    if(key){
      if(W?.kind==='web'&&(W.tabs||[]).length>1)closeWinTab(W,W.id);
      else closeWindow(key);
    }else{
      const bg=[...windows.entries()].filter(([,w])=>w.minimized&&!w.closing).sort((a,b)=>(+b[1].el.style.zIndex||0)-(+a[1].el.style.zIndex||0));
      if(bg.length){
        const [bk,bw]=bg[0];
        if(bw.kind==='web'&&(bw.tabs||[]).length>1)closeWinTab(bw,bw.id);
        else closeWindow(bk);
      }else{
        api.appWin('min');
      }
    }
  }
  else if(a==='close-all-windows')closeAllWindows();
  else if(a==='minimize'&&key)minimizeWindow(key);
  else if(a==='tile-fill'&&key)tileWin(key,'fill');
  else if(a==='tile-left'&&key)tileWin(key,'left');
  else if(a==='tile-right'&&key)tileWin(key,'right');
  else if(a==='tile-restore'&&key&&W?.maxed)toggleMax(key);
  else if(a==='reload'&&W?.kind==='web')api.reload(W.id);
  else if(a==='zoom-in'&&W?.kind==='web')api.zoom(W.id,0.1);
  else if(a==='zoom-out'&&W?.kind==='web')api.zoom(W.id,-0.1);
  else if(a==='zoom-reset'&&W?.kind==='web')api.zoom(W.id,0);
  else if(a==='toggle-focus-mode'&&W?.kind==='web')toggleFocusMode(W);
  else if(a==='toggle-fullscreen'){
    const fsEntry=[...windows.entries()].find(([,w])=>w.fullscreen&&!w.closing);
    if(fsEntry)toggleFullScreen(fsEntry[0]);
    else if(key)toggleFullScreen(key);
  }
  else if(a==='exit-fullscreen'){
    const fsEntry=[...windows.entries()].find(([,w])=>w.fullscreen&&!w.closing);
    if(fsEntry)toggleFullScreen(fsEntry[0]);
  }
  else if(a==='exit-focus-mode'){
    const focusWin=(W?.kind==='web'&&W.focusMode&&!W.closing)?W:[...windows.values()].find(w=>w.kind==='web'&&w.focusMode&&!w.closing);
    if(focusWin)toggleFocusMode(focusWin);
  }
  else if(a==='find'&&W?.kind==='web')openFindForWin(W);
  else if(a==='cmd-palette')openCmdPalette();
});

api.onWins(d=>{winState=d.wins;focusedId=d.focusedId;syncWebWindows()});
api.onWinSleepSnapshot?.(d=>{
  if(!d||!d.id||!d.dataUrl)return;
  const W=[...windows.values()].find(w=>w&&w.kind==='web'&&w.id===d.id);
  if(!W||!W.el?.isConnected)return;
  W.thumb=d.dataUrl;W._thumbAt=Date.now();W._sleepThumb=true;
  setWinThumb(W,d.dataUrl,false);
});
let _standbySavedWallBg='';
api.onAppStandby?.(active=>{
  if(active){
    const activeWallEl=$('#wall .wimg.show');
    if(activeWallEl&&activeWallEl.style.backgroundImage){
      _standbySavedWallBg=activeWallEl.style.backgroundImage;
    }
    const wa=$('#wall-a'),wb=$('#wall-b');
    if(wa)wa.style.backgroundImage='';
    if(wb)wb.style.backgroundImage='';
    windows.forEach(W=>{
      if(W&&W.kind==='web'&&!W._sleepThumb&&!W.frozen&&!W.minimized){
        W.el?.querySelector('img.thumb')?.remove();
        W.thumb='';
      }
    });
    document.body.classList.add('app-standby');
  }else{
    document.body.classList.remove('app-standby');
    if(_standbySavedWallBg){
      const target=$('#wall .wimg.show')||$('#wall-a');
      if(target&&!target.style.backgroundImage)target.style.backgroundImage=_standbySavedWallBg;
      _standbySavedWallBg='';
    }
    requestAnimationFrame(()=>{try{layoutViews();}catch{}});
  }
});
api.onWinFocused(payload=>{
  const isObj=payload&&typeof payload==='object';
  const wid=isObj?Number(payload.id):Number(payload);
  const reveal=isObj&&!!payload.reveal;
  const noFocus=isObj&&!!payload.noFocus;
  if(!wid)return;
  windows.forEach(W=>{if(W.kind==='web'&&W.el.querySelector('.sitepill.open'))expandAddr(W,false)});
  const e=[...windows.entries()].find(([,w])=>w.kind==='web'&&(w.id===wid||(w.tabs||[]).some(t=>t.id===wid)));
  if(e){
    const [key,W]=e;
    if(W.aiManaged&&(W.aiPip||W.aiLocation==='drawer')){
      if(!reveal)return;
      if(W.aiLocation==='drawer'&&window.panvoAiDrawer?.expandFromDrawer){
        window.panvoAiDrawer.expandFromDrawer(W.id,key);
        return;
      }
      if(W.aiPip)setAiPipMode(W,false,true);
    }
    if(W.id!==wid){
      if(!reveal&&(Date.now()-(W._lastTabSwitchAt||0)<600))return;
      switchWinTab(W,wid,noFocus);
    }
    if(W.minimized){
      if(reveal)showWindow(key);
      return;
    }
    if(!noFocus&&!W.el.classList.contains('focused'))focusWindow(key);
    return;
  }
  if(reveal){
    if($('#launchpad')?.classList.contains('open'))showOverlay(null);
    const st=winState.find(s=>s.id===wid);
    const u=payload.url||st?.url||'about:blank';
    const title=payload.title||st?.title||u||t('win.newWindow');
    const key='exttab:'+wid+':'+Date.now();
    const W=makeWindow(key,{title,kind:'web',url:u,width:1160,height:720});
    W.id=wid;
    W.dockUrl=u;
    W.siteKey=siteKeyOf(u);
    W.tabs=[{id:wid,url:u,title,favicon:st?.favicon||''}];
    wireWebWindow(key,W);
    syncWebWindows();
    renderDock();
    focusWindow(key);
    layoutViews();
  }
});
api.onDownloads(list=>{store.downloads=list;renderDock();if(windows.has('sys:downloads'))fillSystem('downloads')});
api.onOpenWindow(payload=>{
  if(typeof payload==='string')openWeb(payload,null,true);
  else if(payload&&payload.url){
    const opts = {};
    if(payload.profileId) opts.profileId = payload.profileId;
    if(payload.noFocus) opts.noFocus = true;
    openWeb(payload.url,null,!!payload.forceNew,null,payload.fromId,false,Object.keys(opts).length?opts:undefined);
    if(payload.closeFromId){
      const srcW=[...windows.values()].find(w=>w.kind==='web'&&(w.id===payload.closeFromId||(w.tabs||[]).some(t=>t.id===payload.closeFromId)));
      if(srcW&&(srcW.tabs||[]).length>1)closeWinTab(srcW,payload.closeFromId);
    }
  }
});
api.onCloseWindow(id=>{const e=[...windows.entries()].find(([,w])=>w.kind==='web'&&(w.id===id||(w.tabs||[]).some(t=>t.id===id)));if(!e)return;if((e[1].tabs||[]).length>1)closeWinTab(e[1],id);else closeWindow(e[0]);});
api.onMinimizeWindow(id=>{const e=[...windows.entries()].find(([,w])=>w.id===id);e&&minimizeWindow(e[0])});
api.onFocusAddress(id=>{const W=[...windows.values()].find(w=>w.id===id);
  if(W)expandAddr(W,true,true)});
api.onOpenFind(id=>{const W=[...windows.values()].find(w=>w.id===id);if(W)openFindForWin(W)});
let htmlFsExitGuardUntil=0,htmlFsRelayoutT=null;
api.onHtmlFullscreen(({id,full,leavingWinFs})=>{
  if(!full){
    htmlFsExitGuardUntil=Date.now()+700;
    if(leavingWinFs)htmlFsExitGuardUntil=Date.now()+1500;
    const snapped=[];
    windows.forEach(w=>{
      if(!w.el?.classList)return;
      if(w.el.classList.contains('html-fs')){
        w.el.classList.add('html-fs-snap');
        w.el.classList.remove('html-fs');
        snapped.push(w.el);
      }
    });
    if(snapped.length){
      snapped.forEach(el=>{void el.offsetHeight;});
      requestAnimationFrame(()=>{
        snapped.forEach(el=>el.classList.remove('html-fs-snap'));
        if(!leavingWinFs)layoutViews();
      });
    }
    appResizing=false;
    document.body.classList.remove('resizing');
    if(!leavingWinFs)layoutViews();
    clearTimeout(htmlFsRelayoutT);
    htmlFsRelayoutT=setTimeout(()=>layoutViews(),320);
    return;
  }
  appResizing=false;
  document.body.classList.remove('resizing');
  const W=[...windows.values()].find(w=>w.kind==='web'&&(w.id===id||(w.tabs||[]).some(t=>t.id===id)));
  if(!W)return;
  W.el.classList.remove('html-fs-snap');
  W.el.classList.add('html-fs');
});
api.onFocusReveal(({id,show})=>{
  const W=[...windows.values()].find(w=>w.kind==='web'&&(w.id===id||(w.tabs||[]).some(t=>t.id===id)));
  if(!W||(!W.focusMode&&!W.fullscreen))return;
  if(!show&&(W.popMode||W.el.querySelector('.sitepill.open')||$('#green-pop')?.classList.contains('show')))return;
  animateFocusBar(W,!!show);
});
api.onStar(id=>starWindow(id));
api.onRelayout(layoutViews);
api.onThemeChanged(d=>{if(Date.now()<themeSweepLockUntil)return;applyTheme(d.dark);});
api.onBadgesUpdated?.(d=>{siteBadges=d?.badges||{};badgeBgSites=d?.bgSites||{};if(d?.notifySites&&store)store.notifySites=d.notifySites;syncDesktopBadges();renderDock()});
api.onNotifyFocusSite?.(d=>{
  if(!d)return;
  const sk=d.siteKey||siteKeyOf(d.url||'');
  const entry=[...windows.entries()].find(([,w])=>w.kind==='web'&&!w.closing&&!w.aiManaged&&(siteKeyOf(w.url)===sk||(w.tabs||[]).some(t=>siteKeyOf(t.url)===sk)));
  if(entry){
    const [ek,ew]=entry;
    if(ew.minimized)showWindow(ek);else focusWindow(ek);
  }else if(d.url){
    openWeb(d.url,d.title||sk,false);
  }
});
api.onInAppAlert?.(d=>{
  const host=$('#panvo-alerts');if(!host||!d)return;
  const card=document.createElement('div');
  card.className='panvo-alert';
  const timeStr=new Date(d.ts||Date.now()).toLocaleTimeString('zh-CN',{hour:'2-digit',minute:'2-digit'});
  card.innerHTML=`<div class="panvo-alert-top">
    <div class="panvo-alert-ic">${tileHTML(d.siteTitle||d.title||t('app.alert.notifyFallback'),d.url||'')}</div>
    <div class="panvo-alert-txt">
      <div class="panvo-alert-site"><span>${esc(d.siteTitle||'Panvo')}</span><span>${esc(timeStr)}</span></div>
      <div class="panvo-alert-title">${esc(d.title||t('app.alert.newMsgFallback'))}</div>
      <div class="panvo-alert-body">${esc(d.body||'')}</div>
    </div>
  </div>
  <div class="panvo-alert-btns">
    <button type="button" data-al-close>${esc(t('app.alert.close'))}</button>
    ${d.url?`<button type="button" class="pri" data-al-open>${esc(t('app.alert.open'))}</button>`:''}
  </div>`;
  card.querySelector('[data-al-close]')?.addEventListener('click',()=>{card.remove();layoutViews();});
  card.querySelector('[data-al-open]')?.addEventListener('click',()=>{
    card.remove();layoutViews();
    if(d.url)openWeb(d.url,d.siteTitle||d.title||'',false);
  });
  host.prepend(card);
  hydrateIcons(card);
  while(host.children.length>4)host.lastElementChild?.remove();
  layoutViews();
});
api.onMcpEvent?.(d=>{
  if(!d||!d.type)return;
  const findAiWin=wid=>[...windows.entries()].find(([,w])=>w.kind==='web'&&!w.closing&&(w.id===wid||(w.tabs||[]).some(t=>t.id===wid)));
  const idleHudLabel=w=>((w.aiOwnerClientName||t('settings.tabs.ai'))+(w.aiAlias?' · '+w.aiAlias:'')+' · '+t('app.ai.standby'));
  if(d.type==='ai-window-opened'){
    const loc=d.location==='drawer'?'drawer':'desktop';
    const aiSiteKey=d.url&&!String(d.url).startsWith('about:')?hostKeyOf(d.url):'';
    const existEntry=findAiWin(d.winId);
    if(existEntry){
      const [ek,ew]=existEntry;
      const tabObj=(ew.tabs||[]).find(tb=>tb.id===d.winId);
      if(tabObj){
        if(d.url)tabObj.url=d.url;
        if(d.title)tabObj.title=d.title;
      }
      if(ew.id!==d.winId&&!d.background)switchWinTab(ew,d.winId,!!ew.aiPip);
      if(d.url){ew.dockUrl=d.url;if(ew.id===d.winId)ew.url=d.url;}
      if(d.title&&ew.id===d.winId)ew.title=d.title;
      if(!ew.siteKey&&aiSiteKey)ew.siteKey=aiSiteKey;
      if(d.alias!==undefined)ew.aiAlias=d.alias||'';
      if(d.ownerClientId!==undefined)ew.aiOwnerClientId=d.ownerClientId||'';
      if(d.ownerClientName!==undefined)ew.aiOwnerClientName=d.ownerClientName||'';
      if(d.ownerColor!==undefined)ew.aiOwnerColor=d.ownerColor||'';
      ew.aiLocation=loc;
      ew.el.classList.toggle('in-drawer',loc==='drawer');
      if(loc!=='drawer'&&ew.minimized)showWindow(ek);
      renderWinTabs(ew,true);syncWebWindows();layoutViews();renderDock();
      window.panvoAiDrawer?.syncFromWindows?.();
      return;
    }
    const explicitAttachEntry=(d.attachToWinId!=null)?findAiWin(d.attachToWinId):null;
    const sameSiteEntry=explicitAttachEntry||((!d.forceNewWindow&&aiSiteKey)?[...windows.entries()].find(([,w])=>{
      if(!w||w.kind!=='web'||w.closing||!w.aiManaged)return false;
      if((w.aiOwnerClientName||'')!==(d.ownerClientName||''))return false;
      const wKey=w.siteKey||hostKeyOf(w.url||w.dockUrl||'');
      return !!(wKey&&wKey===aiSiteKey);
    }):null);
    if(sameSiteEntry){
      const [ek,ew]=sameSiteEntry;
      ew.tabs=Array.isArray(ew.tabs)?ew.tabs:[{id:ew.id,url:ew.url||'',title:ew.title||t('app.ai.collabWin'),favicon:''}];
      if(!ew.tabs.some(tb=>tb.id===d.winId)){
        ew.tabs.push({id:d.winId,url:d.url||'',title:d.title||d.url||t('app.ai.collabWin'),favicon:''});
      }
      if(!ew.siteKey&&aiSiteKey)ew.siteKey=aiSiteKey;
      if(d.url)ew.dockUrl=d.url;
      if(d.alias)ew.aiAlias=d.alias;
      if(d.ownerColor!==undefined)ew.aiOwnerColor=d.ownerColor||'';
      window.panvoWinElements?.registerElement?.(d.winId,ew.aiLocation||loc,{alias:d.alias||ew.aiAlias||''});
      api.mcpSetMode?.(d.winId,ew.aiPip?'pip':'normal').catch(()=>{});
      switchWinTab(ew,d.winId,!!ew.aiPip);
      if(ew.aiLocation!=='drawer'&&ew.minimized)showWindow(ek);
      renderWinTabs(ew,true);syncWebWindows();layoutViews();renderDock();
      window.panvoAiDrawer?.syncFromWindows?.();
      return;
    }
    const key='ai:'+d.winId+':'+Date.now();
    const wantPip=d.pip!==false;
    const initPr=aiPipRect();
    const normW=Math.min(1200,Math.max(760,innerWidth-48));
    const normH=Math.min(800,Math.max(520,innerHeight-140));
    const W=makeWindow(key,{title:d.title||t('app.ai.collabWin'),kind:'web',url:d.url||'about:blank',width:wantPip?initPr.width:normW,height:wantPip?initPr.height:normH,noFocus:true,onOpenDone:()=>{if(W.aiPip)reflowAiPipWindows();else layoutViews();}});
    W.id=d.winId;W.aiManaged=true;W.detached=true;W.aiPip=wantPip;W.pinned=false;W.dockUrl=d.url||'';W.siteKey=aiSiteKey;
    W.aiLocation=loc;
    W.aiAlias=d.alias||'';W.aiOwnerClientId=d.ownerClientId||'';W.aiOwnerClientName=d.ownerClientName||'';W.aiOwnerColor=d.ownerColor||'';
    W.tabs=[{id:d.winId,url:d.url||'',title:d.title||t('app.ai.collabWin'),favicon:''}];
    W.el.classList.add('is-ai');
    if(wantPip)W.el.classList.add('ai-pip');
    bumpWinZ(W);
    window.panvoWinElements?.registerElement?.(W.id,loc,{alias:W.aiAlias});
    if(loc==='drawer'){
      W.el.classList.add('in-drawer');
      api.winBounds(W.id,null);
    }else if(d.desktopBounds&&Number.isFinite(d.desktopBounds.x)&&Number.isFinite(d.desktopBounds.y)&&Number.isFinite(d.desktopBounds.width)&&Number.isFinite(d.desktopBounds.height)){
      W._customDesktopBounds={...d.desktopBounds};
      Object.assign(W.el.style,{left:d.desktopBounds.x+'px',top:d.desktopBounds.y+'px',width:d.desktopBounds.width+'px',height:d.desktopBounds.height+'px'});
    }else if(wantPip){
      const pr=aiPipRect(W);
      Object.assign(W.el.style,{left:pr.left+'px',top:pr.top+'px',width:pr.width+'px',height:pr.height+'px'});
    }
    const hudTxt=W.el.querySelector('.ai-hud-txt');
    if(hudTxt)hudTxt.textContent=idleHudLabel(W);
    wireWebWindow(key,W);
    api.mcpSetMode?.(W.id,wantPip?'pip':'normal').catch(()=>{});
    if(wantPip)reflowAiPipWindows();
    else layoutViews();
    syncWebWindows();renderDock();
    window.panvoAiDrawer?.syncFromWindows?.();
    return;
  }
  if(d.type==='ai-window-location'){
    window.panvoAiDrawer?.onLocationChanged?.(d);
    return;
  }
  if(d.type==='ai-takeover-state'){
    const entry=findAiWin(d.winId);
    if(entry){
      const ew=entry[1];
      ew.aiTakeoverActive=!!d.active;
      const pipBtn=ew.el.querySelector('.wt-ai-pip');
      if(pipBtn){
        pipBtn.title=d.active?t('win.tb.aiHandbackTitle'):t('win.ai.collapsePip');
        pipBtn.setAttribute('aria-label',d.active?t('win.tb.aiHandback'):t('win.ai.collapsePip'));
      }
    }
    return;
  }
  if(d.type==='ai-hud-state'){
    const entry=findAiWin(d.winId);
    if(entry&&typeof updateAiHostHud==='function'){
      updateAiHostHud(entry[1],d);
    }
    return;
  }
  if(d.type==='ai-pip-frame'){
    const entry=findAiWin(d.winId);
    if(entry){
      const W=entry[1];
      const tabObj=(W.tabs||[]).find(tb=>tb.id===d.winId);
      if(tabObj)tabObj.thumb=d.dataUrl;
      if(W.id===d.winId&&typeof updateAiPipPreview==='function'){
        updateAiPipPreview(W,d.dataUrl);
      }
      if(W.aiLocation==='drawer'&&window.panvoAiDrawer?.isOpen?.()){
        window.panvoAiDrawer.syncFromWindows?.();
      }
    }
    return;
  }
  if(d.type==='ai-window-updated'){
    const entry=findAiWin(d.winId);
    if(entry){
      const [,ew]=entry;
      if(d.alias!==undefined)ew.aiAlias=d.alias||'';
      if(d.ownerClientId!==undefined)ew.aiOwnerClientId=d.ownerClientId||'';
      if(d.ownerClientName!==undefined)ew.aiOwnerClientName=d.ownerClientName||'';
      if(d.ownerColor!==undefined)ew.aiOwnerColor=d.ownerColor||'';
      if(d.recording!==undefined){ew.aiRecording=!!d.recording;ew.el.classList.toggle('is-recording',ew.aiRecording);}
      const hud=ew.el.querySelector('.ai-pip-hud');
      if(hud&&!hud.classList.contains('active')){
        const t=hud.querySelector('.ai-hud-txt');
        if(t)t.textContent=idleHudLabel(ew);
      }
      syncWebWindows();renderDock();
      window.panvoAiDrawer?.syncFromWindows?.();
    }
    return;
  }
  if(d.type==='ai-action-hud'){
    window.panvoAiDrawer?.onActionHud?.({winId:d.winId,active:true,text:d.text||t('app.ai.running')});
    const entry=findAiWin(d.winId);
    if(entry){
      const [,ew]=entry;
      const hud=ew.el.querySelector('.ai-pip-hud');
      const txt=hud?.querySelector('.ai-hud-txt');
      if(hud&&txt){
        const prefix=d.clientName?(d.clientName+' · '):'';
        txt.textContent=prefix+(d.text||t('app.ai.executing'));
        hud.classList.add('active');
        clearTimeout(ew._hudTimer);
        ew._hudTimer=setTimeout(()=>{
          hud.classList.remove('active');
          txt.textContent=idleHudLabel(ew);
          window.panvoAiDrawer?.onActionHud?.({winId:d.winId,active:false});
        },3200);
      }
    }
    return;
  }
  if(d.type==='recording-state'){
    const entry=findAiWin(d.winId);
    if(entry){
      const [,ew]=entry;
      ew.aiRecording=!!d.recording;
      ew.el.classList.toggle('is-recording',ew.aiRecording);
      const hud=ew.el.querySelector('.ai-pip-hud');
      const txt=hud?.querySelector('.ai-hud-txt');
      if(hud&&txt){
        hud.classList.toggle('active',ew.aiRecording);
        txt.textContent=ew.aiRecording?t('app.ai.recordingSteps'):idleHudLabel(ew);
      }
      syncWebWindows();
    }
    return;
  }
  if(d.type==='ai-window-mode'){
    const entry=findAiWin(d.winId);
    if(entry){
      const [ek,ew]=entry;
      if(ew.id!==d.winId&&(ew.tabs||[]).some(tb=>tb.id===d.winId))switchWinTab(ew,d.winId,d.mode==='pip');
      const toPip=d.mode==='pip';
      setAiPipMode(ew,toPip,false);
      if(!toPip){if(ew.minimized)showWindow(ek);else focusWindow(ek);}
    }
    return;
  }
  if(d.type==='ai-window-closed'){
    const entry=findAiWin(d.winId);
    if(entry){
      const [ek,ew]=entry;
      if((ew.tabs||[]).length>1)closeWinTab(ew,d.winId);
      else closeWindow(ek);
    }else window.panvoAiDrawer?.onWindowClosed?.(d.winId);
    return;
  }
  const revealAiWin=async(ek,ew,opts=null)=>{
    if(!ew||ew.closing)return;
    const targetId=opts?.winId||ew.id;
    if(targetId&&ew.id!==targetId&&(ew.tabs||[]).some(tb=>tb.id===targetId)){
      switchWinTab(ew,targetId,false);
    }
    const mcpOpts=opts?.takeover?{takeover:true}:null;
    if(ew.aiLocation==='drawer'){
      if(window.panvoAiDrawer?.expandFromDrawer){
        await window.panvoAiDrawer.expandFromDrawer(ew.id,ek);
        if(mcpOpts)api.mcpSetMode?.(ew.id,'normal',null,mcpOpts).catch(()=>{});
        return;
      }
      ew.aiReturnLocation='drawer';
      await api.mcpSetLocation?.(ew.id,'desktop',{temporary:true}).catch(()=>{});
      if(ew.closing)return;
      window.panvoAiDrawer?.applyWindowLocation?.(ew,'desktop',undefined,'drawer');
    }
    if(ew.aiPip)setAiPipMode(ew,false,true,mcpOpts);
    else if(mcpOpts)api.mcpSetMode?.(ew.id,'normal',null,mcpOpts).catch(()=>{});
    if(ew.minimized)showWindow(ek);else focusWindow(ek);
  };
  if(d.type==='ai-window-focus'){
    const entry=findAiWin(d.winId);
    if(entry)revealAiWin(entry[0],entry[1],{winId:d.winId});
    return;
  }
  if(d.type==='ai-pip-clicked'){
    const entry=findAiWin(d.winId);
    if(entry&&!entry[1].closing&&entry[1].aiManaged&&entry[1].aiPip&&entry[1].aiLocation!=='drawer'){
      setAiPipMode(entry[1],false,true);
    }
    return;
  }
  if(d.type==='ai-alert-reveal-win'){
    const entry=findAiWin(d.winId);
    if(entry)revealAiWin(entry[0],entry[1],{winId:d.winId,takeover:!!d.takeover});
    return;
  }
  if(d.type==='eval-permission-requested'){
    const host=$('#panvo-alerts');if(!host)return;
    const card=document.createElement('div');
    card.className='panvo-alert is-ai';
    card.dataset.approvalId=d.id;
    const who=d.clientName||t('app.ai.clientFallback');
    const ttlMin=Math.max(1,Math.round((d.ttlMs||300000)/60000));
    const preferOnce=d.mode==='once';
    card.innerHTML=`<div class="panvo-alert-top">
      <div class="panvo-alert-ic" style="display:flex;align-items:center;justify-content:center;background:linear-gradient(135deg,#8b5cf6,#0891b2);color:#fff;border-radius:11px"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="16 18 22 12 16 6"/><polyline points="8 6 2 12 8 18"/></svg></div>
      <div class="panvo-alert-txt">
        <div class="panvo-alert-site"><span>${esc(t('app.ai.evalSite',{who}))}</span><span>eval</span></div>
        <div class="panvo-alert-title">${esc(t('app.ai.evalTitle'))}</div>
        <div class="panvo-alert-body">${esc(d.reason||t('app.ai.evalBodyFallback'))}</div>
      </div>
    </div>
    <div class="panvo-alert-btns">
      <button type="button" data-ap-deny>${esc(t('app.ai.btnDeny'))}</button>
      <button type="button"${preferOnce?' class="pri"':''} data-ap-once>${esc(t('app.ai.btnAllowOnce'))}</button>
      <button type="button"${preferOnce?'':' class="pri"'} data-ap-ttl>${esc(t('app.ai.btnAllowTtl',{min:ttlMin}))}</button>
    </div>`;
    const evalEntry=findAiWin(d.winId);
    if(evalEntry){
      const [,ew]=evalEntry;
      ew.aiWaitingUser=true;
      ew.el.classList.add('is-waiting-user');
      const hud=ew.el.querySelector('.ai-pip-hud');
      const txt=hud?.querySelector('.ai-hud-txt');
      if(hud&&txt){clearTimeout(ew._hudTimer);hud.classList.add('active');txt.textContent=t('app.ai.waitingUser');}
      syncWebWindows();
    }
    if(d.handledByNativeOverlay)return;
    card.querySelector('[data-ap-deny]')?.addEventListener('click',async()=>{await api.mcpResolveApproval(d.id,'deny').catch(()=>{});card.remove();layoutViews();toast(t('app.ai.evalDenied'));});
    card.querySelector('[data-ap-once]')?.addEventListener('click',async()=>{await api.mcpResolveApproval(d.id,'allow_once').catch(()=>{});card.remove();layoutViews();toast(t('app.ai.evalAllowedOnce'));});
    card.querySelector('[data-ap-ttl]')?.addEventListener('click',async()=>{await api.mcpResolveApproval(d.id,'allow_timed',{durationSec:Math.round((d.ttlMs||300000)/1000)}).catch(()=>{});card.remove();layoutViews();toast(t('app.ai.evalAllowedTtl',{min:ttlMin}));});
    host.prepend(card);
    while(host.children.length>4)host.lastElementChild?.remove();
    layoutViews();
    return;
  }
  if(d.type==='local-exec-permission-requested'){
    if(d.handledByNativeOverlay)return;
    const host=$('#panvo-alerts');if(!host)return;
    const card=document.createElement('div');
    const isHigh=d.risk==='high';
    card.className='panvo-alert is-ai'+(isHigh?' is-danger':'');
    card.dataset.approvalId=d.id;
    const who=d.clientName||t('app.ai.clientFallback');
    const label=d.label||d.toolName||t('app.ai.toolFallback');
    const ttlMin=Math.max(1,Math.round((d.ttlMs||300000)/60000));
    const canAllowTimed=!isHigh&&d.allowTimed!==false;
    const detail=d.command||d.code||d.filePath||d.reason||t('app.ai.toolBodyFallback');
    const locLine=d.cwd?` (${d.cwd})`:'';
    card.innerHTML=`<div class="panvo-alert-top">
      <div class="panvo-alert-ic" style="display:flex;align-items:center;justify-content:center;background:${isHigh?'linear-gradient(135deg,#ef4444,#dc2626)':'linear-gradient(135deg,#06b6d4,#6366f1)'};color:#fff;border-radius:11px"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="4 17 10 11 4 5"/><line x1="12" y1="19" x2="20" y2="19"/></svg></div>
      <div class="panvo-alert-txt">
        <div class="panvo-alert-site"><span>${esc(t('app.ai.toolSite',{who}))}</span><span>${esc(isHigh?t('agent.execRiskHigh'):(d.toolName||'local'))}</span></div>
        <div class="panvo-alert-title">${esc(label)}</div>
        <div class="panvo-alert-body">${esc(String(detail).slice(0,220)+locLine)}</div>
      </div>
    </div>
    <div class="panvo-alert-btns">
      <button type="button" data-le-deny>${esc(t('app.ai.btnDeny'))}</button>
      ${canAllowTimed?`<button type="button" data-le-ttl>${esc(t('app.ai.btnAllowTtl',{min:ttlMin}))}</button>`:''}
      <button type="button" class="${isHigh?'danger':'pri'}" data-le-once>${esc(t('app.ai.btnAllowOnce'))}</button>
    </div>`;
    card.querySelector('[data-le-deny]')?.addEventListener('click',async()=>{await api.mcpResolveApproval(d.id,'deny').catch(()=>{});card.remove();layoutViews();toast(t('app.ai.toolDenied',{label}));});
    card.querySelector('[data-le-once]')?.addEventListener('click',async()=>{await api.mcpResolveApproval(d.id,'allow_once').catch(()=>{});card.remove();layoutViews();toast(t('app.ai.toolAllowedOnce',{label}));});
    card.querySelector('[data-le-ttl]')?.addEventListener('click',async()=>{await api.mcpResolveApproval(d.id,'allow_timed',{durationSec:Math.round((d.ttlMs||300000)/1000)}).catch(()=>{});card.remove();layoutViews();toast(t('app.ai.evalAllowedTtl',{min:ttlMin}));});
    host.prepend(card);
    while(host.children.length>4)host.lastElementChild?.remove();
    layoutViews();
    return;
  }
  if(d.type==='tool-permission-requested'){
    const host=$('#panvo-alerts');if(!host)return;
    const card=document.createElement('div');
    card.className='panvo-alert is-ai';
    card.dataset.approvalId=d.id;
    const who=d.clientName||t('app.ai.clientFallback');
    const label=d.label||d.toolName||t('app.ai.toolFallback');
    card.innerHTML=`<div class="panvo-alert-top">
      <div class="panvo-alert-ic" style="display:flex;align-items:center;justify-content:center;background:linear-gradient(135deg,#06b6d4,#6366f1);color:#fff;border-radius:11px"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/></svg></div>
      <div class="panvo-alert-txt">
        <div class="panvo-alert-site"><span>${esc(t('app.ai.toolSite',{who}))}</span><span>${esc(d.toolName||'mcp')}</span></div>
        <div class="panvo-alert-title">${esc(t('app.ai.toolTitle',{label}))}</div>
        <div class="panvo-alert-body">${esc(d.reason||t('app.ai.toolBodyFallback'))}</div>
      </div>
    </div>
    <div class="panvo-alert-btns">
      <button type="button" data-tp-deny>${esc(t('app.ai.btnDeny'))}</button>
      <button type="button" data-tp-once>${esc(t('app.ai.btnAllowOnce'))}</button>
      <button type="button" class="pri" data-tp-always>${esc(t('app.ai.btnAllowAlways'))}</button>
    </div>`;
    const tpEntry=findAiWin(d.winId);
    if(tpEntry){
      const [,ew]=tpEntry;
      ew.aiWaitingUser=true;
      ew.el.classList.add('is-waiting-user');
      const hud=ew.el.querySelector('.ai-pip-hud');
      const txt=hud?.querySelector('.ai-hud-txt');
      if(hud&&txt){clearTimeout(ew._hudTimer);hud.classList.add('active');txt.textContent=t('app.ai.waitingUser');}
      syncWebWindows();
    }
    if(d.handledByNativeOverlay)return;
    card.querySelector('[data-tp-deny]')?.addEventListener('click',async()=>{await api.mcpResolveApproval(d.id,'deny').catch(()=>{});card.remove();layoutViews();toast(t('app.ai.toolDenied',{label}));});
    card.querySelector('[data-tp-once]')?.addEventListener('click',async()=>{await api.mcpResolveApproval(d.id,'allow_once').catch(()=>{});card.remove();layoutViews();toast(t('app.ai.toolAllowedOnce',{label}));});
    card.querySelector('[data-tp-always]')?.addEventListener('click',async()=>{await api.mcpResolveApproval(d.id,'allow_always').catch(()=>{});card.remove();layoutViews();toast(t('app.ai.toolAllowedAlways',{label}));});
    host.prepend(card);
    while(host.children.length>4)host.lastElementChild?.remove();
    layoutViews();
    return;
  }
  if(d.type==='dangerous-action-requested'){
    if(d.handledByNativeOverlay)return;
    const host=$('#panvo-alerts');if(!host)return;
    const card=document.createElement('div');
    card.className='panvo-alert is-danger';
    card.dataset.approvalId=d.id;
    const who=d.clientName||t('app.ai.clientFallback');
    card.innerHTML=`<div class="panvo-alert-top">
      <div class="panvo-alert-ic" style="display:flex;align-items:center;justify-content:center;background:linear-gradient(135deg,#ef4444,#f97316);color:#fff;border-radius:11px"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/></svg></div>
      <div class="panvo-alert-txt">
        <div class="panvo-alert-site"><span>${esc(t('app.ai.dangerSite',{who}))}</span><span>#${esc(String(d.winId||''))}</span></div>
        <div class="panvo-alert-title">${esc(d.summary||t('app.ai.dangerTitleFallback'))}</div>
        <div class="panvo-alert-body">${esc(d.detail||t('app.ai.dangerBodyFallback'))}</div>
      </div>
    </div>
    <div class="panvo-alert-btns">
      <button type="button" data-da-view>${esc(t('app.ai.btnViewWin'))}</button>
      <button type="button" data-da-deny>${esc(t('app.ai.btnDeny'))}</button>
      <button type="button" class="pri" data-da-allow>${esc(t('app.ai.btnConfirmExec'))}</button>
    </div>`;
    card.querySelector('[data-da-view]')?.addEventListener('click',()=>{
      const entry=findAiWin(d.winId);
      if(entry)revealAiWin(entry[0],entry[1]);
    });
    card.querySelector('[data-da-deny]')?.addEventListener('click',async()=>{await api.mcpResolveApproval(d.id,'deny').catch(()=>{});card.remove();layoutViews();toast(t('app.ai.dangerBlocked'));});
    card.querySelector('[data-da-allow]')?.addEventListener('click',async()=>{await api.mcpResolveApproval(d.id,'allow').catch(()=>{});card.remove();layoutViews();toast(t('app.ai.dangerAllowed'));});
    host.prepend(card);
    while(host.children.length>4)host.lastElementChild?.remove();
    layoutViews();
    return;
  }
  if(d.type==='approval-resolved'){
    document.querySelector(`.panvo-alert[data-approval-id="${CSS.escape(String(d.id||''))}"]`)?.remove();
    const entry=findAiWin(d.winId);
    if(entry){
      const [,ew]=entry;
      ew.aiWaitingUser=false;
      ew.el.classList.remove('is-waiting-user');
      const hud=ew.el.querySelector('.ai-pip-hud');
      const txt=hud?.querySelector('.ai-hud-txt');
      if(hud&&txt&&!ew.aiRecording){hud.classList.remove('active');txt.textContent=idleHudLabel(ew);}
      syncWebWindows();
    }
    window.panvoAiDrawer?.syncFromWindows?.();
    layoutViews();
    return;
  }
  if(d.type==='takeover-requested'){
    window.panvoAiDrawer?.onTakeoverRequested?.(d);
    const host=$('#panvo-alerts');if(!host)return;
    const tkEntry=findAiWin(d.winId);
    const alreadyExpanded=!!(tkEntry&&!tkEntry[1].aiPip&&tkEntry[1].aiLocation!=='drawer'&&!tkEntry[1].minimized);
    if(tkEntry){
      const [ek,ew]=tkEntry;
      if(d.locationBeforeTakeover==='drawer')ew.aiReturnLocation='drawer';
      ew.aiWaitingUser=true;
      ew.el.classList.add('is-waiting-user');
      const hud=ew.el.querySelector('.ai-pip-hud');
      const txt=hud?.querySelector('.ai-hud-txt');
      if(hud&&txt){clearTimeout(ew._hudTimer);hud.classList.add('active');txt.textContent=t('app.ai.waitingUser');}
      syncWebWindows();
      if(alreadyExpanded){
        dismissAiAlertsForWin(d.winId);
        focusWindow(ek);
        toast(t('app.ai.takeoverExpandedToast',{reason:d.reason||t('app.ai.takeoverExpandedFallback')}));
        return;
      }
    }
    if(d.handledByNativeOverlay)return;
    host.querySelectorAll(`.panvo-alert[data-takeover-win="${CSS.escape(String(d.winId||''))}"]`).forEach(el=>el.remove());
    const card=document.createElement('div');
    card.className='panvo-alert is-ai';
    card.dataset.takeoverId=d.id;
    card.dataset.takeoverWin=String(d.winId||'');
    card.innerHTML=`<div class="panvo-alert-top">
      <div class="panvo-alert-ic" style="display:flex;align-items:center;justify-content:center;background:linear-gradient(135deg,#06b6d4,#0891b2);color:#fff;border-radius:11px"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="4" y="4" width="16" height="16" rx="3"/><path d="M9 9h.01M15 9h.01M9 15h6"/></svg></div>
      <div class="panvo-alert-txt">
        <div class="panvo-alert-site"><span>${esc(t('app.ai.takeoverSite'))}</span><span>#${esc(String(d.winId))}</span></div>
        <div class="panvo-alert-title">${esc(d.title||t('app.ai.collabWin'))}</div>
        <div class="panvo-alert-body">${esc(d.reason||t('app.ai.takeoverBodyFallback'))}</div>
      </div>
    </div>
    <div class="panvo-alert-btns">
      <button type="button" data-tk-cancel>${esc(t('common.cancel'))}</button>
      <button type="button" data-tk-focus>${esc(t('app.ai.btnTakeover'))}</button>
      <button type="button" class="pri" data-tk-done>${esc(t('app.ai.btnTakeoverDone'))}</button>
    </div>`;
    card.querySelector('[data-tk-cancel]')?.addEventListener('click',async()=>{
      await api.mcpTakeoverDone(d.id,t('app.ai.takeoverCancelReason'),'cancelled').catch(()=>{});
      card.remove();layoutViews();
      toast(t('app.ai.takeoverCancelToast'));
    });
    card.querySelector('[data-tk-focus]')?.addEventListener('click',()=>{
      card.remove();
      const entry=findAiWin(d.winId);
      if(entry)revealAiWin(entry[0],entry[1],{takeover:true});
      layoutViews();
    });
    card.querySelector('[data-tk-done]')?.addEventListener('click',async()=>{
      await api.mcpTakeoverDone(d.id,t('app.ai.takeoverDoneReason'),'completed').catch(()=>{});
      card.remove();layoutViews();
      toast(t('app.ai.takeoverDoneToast'));
    });
    host.prepend(card);layoutViews();
    return;
  }
  if(d.type==='login-detected'){
    if(d.handledByNativeOverlay)return;
    const host=$('#panvo-alerts');if(!host)return;
    host.querySelector(`.panvo-alert[data-login-win="${CSS.escape(String(d.winId||''))}"]`)?.remove();
    const card=document.createElement('div');
    card.className='panvo-alert is-ai';
    card.dataset.loginWin=String(d.winId||'');
    card.innerHTML=`<div class="panvo-alert-top">
      <div class="panvo-alert-ic" style="display:flex;align-items:center;justify-content:center;background:linear-gradient(135deg,#28c840,#0891b2);color:#fff;border-radius:11px"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/></svg></div>
      <div class="panvo-alert-txt">
        <div class="panvo-alert-site"><span>${esc(t('app.ai.loginSite'))}</span><span>#${esc(String(d.winId))}</span></div>
        <div class="panvo-alert-title">${esc(d.title||t('app.ai.loginTitleFallback'))}</div>
        <div class="panvo-alert-body">${esc(t('app.ai.loginBody'))}</div>
      </div>
    </div>
    <div class="panvo-alert-btns">
      <button type="button" data-lg-ignore>${esc(t('app.ai.btnIgnore'))}</button>
      <button type="button" class="pri" data-lg-takeover>${esc(t('app.ai.btnTakeover'))}</button>
    </div>`;
    card.querySelector('[data-lg-ignore]')?.addEventListener('click',()=>{card.remove();layoutViews();});
    card.querySelector('[data-lg-takeover]')?.addEventListener('click',()=>{card.remove();
      const entry=findAiWin(d.winId);
      if(entry)revealAiWin(entry[0],entry[1],{takeover:true});
      layoutViews();
    });
    host.prepend(card);
    while(host.children.length>4)host.lastElementChild?.remove();
    layoutViews();
    return;
  }
  if(d.type==='takeover-resolved'){
    window.panvoAiDrawer?.onTakeoverResolved?.(d);
    document.querySelector(`.panvo-alert[data-takeover-id="${CSS.escape(String(d.id||''))}"]`)?.remove();
    const entry=findAiWin(d.winId);
    if(entry){
      const [,ew]=entry;
      ew.aiWaitingUser=false;
      ew.el.classList.remove('is-waiting-user');
      const hud=ew.el.querySelector('.ai-pip-hud');
      const txt=hud?.querySelector('.ai-hud-txt');
      if(hud&&txt&&!ew.aiRecording){hud.classList.remove('active');txt.textContent=idleHudLabel(ew);}
      syncWebWindows();
    }
    layoutViews();
  }
});
window.addEventListener('error',ev=>{
  try{api.reportRendererError?.({message:ev?.message||'Renderer error',source:ev?.filename||'',line:ev?.lineno||0,col:ev?.colno||0,stack:ev?.error?.stack||''});}catch{}
});
window.addEventListener('unhandledrejection',ev=>{
  try{const r=ev?.reason;api.reportRendererError?.({message:r?.message||String(r||'Unhandled rejection'),stack:r?.stack||''});}catch{}
});
api.onUpdateAvailable?.(info=>{
  const host=$('#panvo-alerts');if(!host||!info||!info.latestVersion)return;
  host.querySelector('.panvo-alert[data-update-alert]')?.remove();
  const card=document.createElement('div');
  card.className='panvo-alert';
  card.dataset.updateAlert=info.latestVersion;
  const verLabel=info.latestDisplayVersion||info.tagName||info.latestVersion;
  const rawNotes=String(info.releaseNotes||'').trim();
  const hasNotes=rawNotes.length>0;
  const notesPreview=rawNotes.replace(/\[([^\]]+)\]\([^)]+\)/g,'$1').replace(/[*`#]/g,'').split(/\r?\n/).map(s=>s.replace(/^\s*[-*•]\s+/,'').trim()).filter(Boolean).slice(0,2).join(' · ').slice(0,110);
  const notesHtml=hasNotes
    ?(typeof renderReleaseNotesMd==='function'?renderReleaseNotesMd(rawNotes):`<p>${esc(rawNotes).replace(/\r?\n/g,'<br>')}</p>`)
    :'';
  if(hasNotes)card.classList.add('is-expandable');
  card.innerHTML=`<div class="panvo-alert-top">
    <div class="panvo-alert-ic">${tileHTML('Panvo',null,'app-window')}</div>
    <div class="panvo-alert-txt">
      <div class="panvo-alert-site"><span>${esc(t('app.update.site'))}</span><span>${esc(verLabel)}</span></div>
      <div class="panvo-alert-title">${esc(t('app.update.title',{ver:verLabel}))}</div>
      <div class="panvo-alert-body">${esc(notesPreview||t('app.update.bodyFallback',{cur:info.displayVersion||'V1.0'}))}</div>
      ${hasNotes?`<div class="panvo-alert-expand-hint" data-upd-toggle-hint>${esc(t('app.update.expandHint'))}</div>`:''}
    </div>
  </div>
  ${hasNotes?`<div class="panvo-alert-notes" data-upd-notes>${notesHtml}</div>`:''}
  <div class="panvo-alert-btns">
    <button type="button" data-upd-later>${esc(t('app.update.btnLater'))}</button>
    <button type="button" data-upd-skip>${esc(t('app.update.btnSkip'))}</button>
    <button type="button" class="pri" data-upd-go>${esc(t('app.update.btnDownload'))}</button>
  </div>`;
  if(hasNotes){
    const hintEl=card.querySelector('[data-upd-toggle-hint]');
    const toggleExpand=()=>{
      const next=!card.classList.contains('is-expanded');
      card.classList.toggle('is-expanded',next);
      if(hintEl)hintEl.textContent=t(next?'app.update.collapseHint':'app.update.expandHint');
      layoutViews();
    };
    card.querySelector('.panvo-alert-top')?.addEventListener('click',toggleExpand);
    card.querySelector('[data-upd-notes]')?.addEventListener('click',ev=>{
      const link=ev.target?.closest?.('a[href]');
      if(link){
        ev.preventDefault();
        const href=link.getAttribute('href');
        if(href&&/^https?:\/\//i.test(href))api.openExternal?.(href);
      }
    });
  }
  card.querySelector('[data-upd-later]')?.addEventListener('click',()=>{card.remove();layoutViews();});
  card.querySelector('[data-upd-skip]')?.addEventListener('click',async()=>{
    await api.skipUpdateVersion?.(info.latestVersion).catch(()=>{});
    card.remove();layoutViews();
    toast(t('app.update.skippedToast',{ver:verLabel}));
  });
  card.querySelector('[data-upd-go]')?.addEventListener('click',()=>{
    const target=info.downloadUrl||info.releaseUrl;
    if(target)api.openExternal?.(target);
    card.remove();layoutViews();
  });
  host.prepend(card);
  hydrateIcons(card);
  while(host.children.length>4)host.lastElementChild?.remove();
  layoutViews();
});
document.addEventListener('click',e=>{
  const sw=e.target?.closest?.('.gswitch');
  if(!sw)return;
  sw.classList.add('morphing');
  clearTimeout(sw._morphT);
  sw._morphT=setTimeout(()=>sw.classList.remove('morphing'),240);
},true);
(async()=>{
  if(api?.platform==='win32')document.body.classList.add('platform-win');
  const isLocalWebFile=(name)=>/\.(?:html?|xhtml|mhtml|svg|pdf)$/i.test(String(name||''));
  document.addEventListener('dragover',ev=>{
    if(ev.target?.closest?.('#ai-agent-sidebar,[data-agent-drop]'))return;
    const types=ev.dataTransfer?.types;
    if(types&&[...types].includes('Files')){
      ev.preventDefault();
      if(ev.dataTransfer)ev.dataTransfer.dropEffect='copy';
    }
  });
  document.addEventListener('drop',ev=>{
    if(ev.target?.closest?.('#ai-agent-sidebar,[data-agent-drop]'))return;
    const files=ev.dataTransfer?.files;
    if(!files||!files.length)return;
    const htmlPaths=[];
    for(const f of files){
      const fp=api.getPathForFile?.(f)||f.path||'';
      if(fp&&isLocalWebFile(fp||f.name))htmlPaths.push(fp);
    }
    if(htmlPaths.length){
      ev.preventDefault();
      ev.stopPropagation();
      htmlPaths.forEach(fp=>api.openLocalFilePath?.(fp).catch(()=>{}));
    }
  });
  store=await api.getStore();
  initAppTopbar();
  window.panvoAiDrawer?.init?.();
  window.panvoAgentSidebar?.init?.();
  const th=await api.getTheme();applyTheme(th.dark);
  applySettings();renderDesktop();applyUILanguage();renderDock();
  api.getBadges?.().then(d=>{if(d){siteBadges=d.badges||{};badgeBgSites=d.bgSites||{};syncDesktopBadges();renderDock()}}).catch(()=>{});
  api.storeData().then(d=>{if(d?.sites){if(!storeData)storeData=d.sites;rebuildKnownSubdomainSets(storeData);syncDesktopBadges();renderDock()}}).catch(()=>{});
  applyStoredWallpaper();
  const hasWidgetKind=kind=>Array.isArray(store?.widgets)&&store.widgets.some(w=>w&&(w.id===kind||w.kind===kind)&&w.enabled!==false);
  if(hasWidgetKind('weather'))refreshAllWeathers(false);
  if(hasWidgetKind('clock'))refreshCalendar(false);
  if(hasWidgetKind('media'))pollMediaState();
  if(hasWidgetKind('sysmon'))pollSysStats();
  setInterval(()=>{if(!document.hidden&&(store?.settings?.bingIdx||0)===0&&!store?.settings?.customWallpaper)loadBingWallpaper(0,true)},3600e3);
  setInterval(()=>{if(!document.hidden&&hasWidgetKind('weather'))refreshAllWeathers(false)},1800e3);
  setInterval(()=>{if(!document.hidden&&hasWidgetKind('clock'))refreshCalendar(false)},600e3);
  setInterval(()=>{if(!document.hidden&&hasWidgetKind('media'))pollMediaState()},900);
  setInterval(()=>{if(!document.hidden&&hasWidgetKind('sysmon'))pollSysStats()},2500);
  let resizeDoneT=null,lastGs=updateGridScale(),lastRW=innerWidth,lastRH=innerHeight,hidViewsForResize=false;
  const applyAppGridScale=(vw,vh)=>{
    const d=$('#desktop');
    const W=Math.max(320,(Number(vw)||innerWidth)-28),H=Math.max(240,(Number(vh)||innerHeight)-122);
    const raw=Math.min(W/GRID_LOGICAL_W,H/GRID_LOGICAL_H);
    const gs=raw<0.68?Math.max(0.5,raw):0.82;
    if(Math.abs(gs-lastGs)>0.01){
      lastGs=gs;if(d)d.style.setProperty('--gs',gs.toFixed(3));gridState.gs=gs;
    }
  };
  const startAppResize=(vw,vh)=>{
    if(!appResizing){
      appResizing=true;
      document.body.classList.add('resizing');
      if([...windows.values()].some(w=>w.kind==='web'&&!w.minimized&&!w.closing)){
        hidViewsForResize=true;
        api.viewsHidden(true);
      }
    }
    if(vw>0&&vh>0)applyAppGridScale(vw,vh);
  };
  const finishAppResize=()=>{
    clearTimeout(resizeDoneT);resizeDoneT=null;
    lastRW=innerWidth;lastRH=innerHeight;
    applyAppGridScale(innerWidth,innerHeight);
    appResizing=false;
    if(typeof dockRectCache!=='undefined')dockRectCache=null;
    adaptWindowsOnViewportResize();
    repositionSearchHistory();
    document.body.classList.remove('resizing');
    if(hidViewsForResize){
      hidViewsForResize=false;
      api.viewsHidden(false);
      layoutViews();
    }
  };
  api.onAppResizeState?.((st)=>{
    const activeHtmlFs=[...windows.values()].some(w=>w.el?.classList?.contains('html-fs'));
    if(activeHtmlFs||Date.now()<htmlFsExitGuardUntil)return;
    if(st?.resizing){
      startAppResize(st.width,st.height);
      clearTimeout(resizeDoneT);
      resizeDoneT=setTimeout(finishAppResize,360);
    }else if(appResizing){
      clearTimeout(resizeDoneT);
      resizeDoneT=setTimeout(finishAppResize,36);
    }
  });
  const onAppResize=()=>{
    if(innerWidth===lastRW&&innerHeight===lastRH)return;
    lastRW=innerWidth;lastRH=innerHeight;
    const activeHtmlFs=[...windows.values()].some(w=>w.el?.classList?.contains('html-fs'));
    const inHtmlFs=[...windows.values()].some(w=>w.el?.classList?.contains('html-fs'))||Date.now()<htmlFsExitGuardUntil;
    if(inHtmlFs){
      clearTimeout(resizeDoneT);
      if(appResizing){appResizing=false;document.body.classList.remove('resizing');}
      if(hidViewsForResize){hidViewsForResize=false;api.viewsHidden(false);}
      if(activeHtmlFs)return;
      resizeDoneT=setTimeout(()=>{
        applyAppGridScale(innerWidth,innerHeight);
        if(typeof dockRectCache!=='undefined')dockRectCache=null;
        repositionSearchHistory();
        layoutViews();
      },100);
      return;
    }
    startAppResize(innerWidth,innerHeight);
    clearTimeout(resizeDoneT);
    resizeDoneT=setTimeout(finishAppResize,140);
  };
  let lastSnapJson=JSON.stringify(store.lastSessionWindows||[]);
  const saveSessionSnapshot=()=>{
    const list=[...windows.values()]
      .filter(w=>w.kind==='web'&&!w.closing&&!w.detached&&!w.aiManaged&&w.url&&/^https?:\/\//i.test(w.url))
      .slice(0,8)
      .map(w=>({url:w.url,title:w.title||w.url}));
    const nextJson=JSON.stringify(list);
    if(nextJson===lastSnapJson)return;
    lastSnapJson=nextJson;
    store.lastSessionWindows=list;
    api.setStore({lastSessionWindows:list}).catch(()=>{});
  };
  setInterval(saveSessionSnapshot,15000);
  window.addEventListener('beforeunload',saveSessionSnapshot);
  const sb=store?.settings?.startupBehavior||'blank';
  if(sb==='restore'&&Array.isArray(store.lastSessionWindows)&&store.lastSessionWindows.length){
    setTimeout(()=>{
      const items=store.lastSessionWindows.slice(0,6);
      items.forEach((w,idx)=>{
        const isLast=idx===items.length-1;
        setTimeout(()=>openWeb(w.url,w.title,false,null,null,true,isLast?undefined:{lazySleep:true,noFocus:true}),idx*120);
      });
    },320);
  }else if(sb==='workspace'){
    const gs=getWorkspaceGroups();
    const grp=gs.find(g=>g.id===store.settings.startupWorkspaceId)||gs[0];
    if(grp&&grp.sites?.length){
      setTimeout(()=>{
        const items=grp.sites.slice(0,6);
        items.forEach(([t,u],idx)=>{
          const isLast=idx===items.length-1;
          setTimeout(()=>openWeb(u,t,false,null,null,true,isLast?undefined:{lazySleep:true,noFocus:true}),idx*120);
        });
      },320);
    }
  }
  if(sb!=='restore'&&store.uncleanExit&&Array.isArray(store.lastSessionWindows)&&store.lastSessionWindows.length){
    const crashItems=store.lastSessionWindows.slice(0,6);
    store.uncleanExit=false;
    setTimeout(()=>{
      if(typeof confirmDlg!=='function')return;
      confirmDlg(
        t('common.crashRestoreTitle'),
        t('common.crashRestoreBody',{count:crashItems.length}),
        ()=>{
          crashItems.forEach((w,idx)=>{
            const isLast=idx===crashItems.length-1;
            setTimeout(()=>openWeb(w.url,w.title,false,null,null,true,isLast?undefined:{lazySleep:true,noFocus:true}),idx*120);
          });
        }
      );
    },420);
  }
  window.addEventListener('resize',onAppResize);
  document.addEventListener('copy',()=>{
    const ae=document.activeElement;
    const hasInputSel=ae&&(ae.tagName==='INPUT'||ae.tagName==='TEXTAREA')&&typeof ae.selectionStart==='number'&&ae.selectionStart!==ae.selectionEnd;
    const hasDomSel=Boolean(window.getSelection?.()?.toString?.());
    if(hasInputSel||hasDomSel)toast(t('agent.actionCopied'));
  },true);
  setTimeout(()=>{api.mcpRestoreActive?.().catch(()=>{});},450);
  api.drainExternalUrls?.().then(urls=>{
    if(Array.isArray(urls)&&urls.length)urls.forEach((u,i)=>setTimeout(()=>openWeb(u,null,true),i*160));
  }).catch(()=>{});
})();

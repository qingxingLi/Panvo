// Theme switching (Liquid Glass sweep), topbar & wallpaper manager
function applyTheme(dark){
  document.body.classList.toggle('dark',!!dark);
  const tb=$('#at-theme');
  if(tb)tb.innerHTML=svg(dark?'sun':'moon',13);
  const gtt=document.querySelector('#glass-theme-toggle');
  if(gtt){gtt.classList.toggle('is-dark',!!dark);gtt.setAttribute('aria-checked',String(!!dark));}
}
const PANVO_THEME_TURN={
  gather:220,hold:1,strike:1,snap:180,release:160,run:950,ramp:110,peek:0.08,
  tight:28,curve:0.12,alpha:1.05,brightness:1.15,dim:1.15,swell:0.15,tones:0,soft:1.2,dusk:0.06
};
const PANVO_THEME_PALETTE={
  dark:{a:[0.6845,0.4668,0.5485],b:[0.3523,0.3275,0.4449],c:[0.5,0.5,0.5],d:[0.8777,0.2144,0.525]},
  light:{a:[0.2145,0.5587,0.8347],b:[0.258,0.2285,0.173],c:[0.5,0.5,0.5],d:[0.3511,0.9302,0.6401]}
};
let themeSweepLockUntil=0,panvoSweepBand=undefined,panvoSweepPlaying=false,panvoSweepAbort=null;
function panvoSweepBandOf(){
  if(panvoSweepBand!==undefined)return panvoSweepBand;
  panvoSweepBand=null;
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
  canvas.addEventListener('webglcontextlost',()=>{canvas.remove();panvoSweepBand=undefined;});
  panvoSweepBand={canvas,gl,at,hue:Math.random()*0.4,born:performance.now()};
  return panvoSweepBand;
}
function panvoSweepVeil(zone,along,lag,center){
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
  if(panvoSweepAbort){panvoSweepAbort();panvoSweepAbort=null;}
  const hasOverlayApi=typeof api!=='undefined'&&typeof api?.playThemeSweep==='function';
  const b=panvoSweepBandOf();
  if(!b&&!hasOverlayApi){applyTheme(nextDark);onFrozen?.();return;}
  const S=PANVO_THEME_TURN;
  const pal=PANVO_THEME_PALETTE[nextDark?'dark':'light'];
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
  const veil=panvoSweepVeil(zone,H,S.curve*H,center);
  const gone=(1+S.curve+zone/H-travel.start)/(travel.end-travel.start);
  const ahead=k=>{
    const pos=travel.start+(travel.end-travel.start)*k;
    const pts=[];
    for(let i=0;i<=32;i++){const u=-0.02+1.04*i/32;const cc=cl((u-center)/0.5,-1,1);pts.push(`${(u*W).toFixed(1)}px ${((pos-S.curve*cc*cc)*H).toFixed(1)}px`);}
    pts.push(`${(1.02*W).toFixed(1)}px ${((pos+3)*H).toFixed(1)}px`,`${(-0.02*W).toFixed(1)}px ${((pos+3)*H).toFixed(1)}px`);
    return `polygon(${pts.join(', ')})`;
  };
  const root=document.documentElement;
  let useLocalCanvas=false;
  const initLocalCanvas=()=>{
    if(!b||useLocalCanvas)return;
    const{canvas,gl,at}=b;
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
    useLocalCanvas=true;
  };
  if(!hasOverlayApi)initLocalCanvas();
  themeSweepLockUntil=Date.now()+S.gather+S.run+160;
  panvoSweepPlaying=true;
  let themeApplied=false;
  const applyThemeOnce=()=>{
    if(themeApplied)return;
    themeApplied=true;
    applyTheme(nextDark);
  };
  let nativeCommitted=false;
  const commitNativeThemeOnce=()=>{
    if(nativeCommitted)return;
    nativeCommitted=true;
    onFrozen?.();
  };
  let nativeTriggerY=0.10;
  try{
    if(typeof windows!=='undefined'&&windows&&typeof windows.values==='function'){
      const visWeb=[...windows.values()].filter(w=>w&&!w.closing&&!w.minimized&&w.kind==='web'&&w.el);
      const focusW=(typeof focused!=='undefined'&&focused?visWeb.find(w=>w.id===focused):null)||visWeb[visWeb.length-1];
      if(focusW&&typeof focusW.el.getBoundingClientRect==='function'){
        const wr=focusW.el.getBoundingClientRect();
        if(wr&&wr.height>40)nativeTriggerY=cl((wr.top+wr.height*0.08)/Math.max(1,H),0.04,0.36);
      }
    }
  }catch{}
  let phase='waiting',rafId=0,transition=null,clips=[];
  const began=performance.now();
  let runAt=0,rampFrom=1,breakFrom=1,state={gather:0,progress:0,strength:0};
  const INPUT=['pointerdown','wheel','keydown'];
  const settle=()=>{
    transition=null;
    for(const c of clips)c.cancel();
    clips=[];
    for(const t of INPUT)removeEventListener(t,onInput,true);
    root.removeAttribute('data-sweep');
  };
  const leave=()=>{
    transition?.skipTransition();
  };
  const finish=()=>{
    cancelAnimationFrame(rafId);
    applyThemeOnce();
    commitNativeThemeOnce();
    transition?.skipTransition();
    settle();
    if(b?.canvas)b.canvas.remove();
    useLocalCanvas=false;
    try{api?.stopThemeSweep?.();}catch{}
    panvoSweepPlaying=false;
    panvoSweepAbort=null;
  };
  const onInput=()=>finish();
  for(const t of INPUT)addEventListener(t,onInput,{capture:true,passive:true});
  if(hasOverlayApi){
    Promise.resolve(api.playThemeSweep({dark:nextDark,ox,oy,width:W,height:H,turn:S,palette:pal}))
      .then(res=>{
        if(!panvoSweepPlaying)return;
        if(!res?.ok){
          if(b)initLocalCanvas();
          else finish();
        }
      })
      .catch(()=>{
        if(!panvoSweepPlaying)return;
        if(b)initLocalCanvas();
        else finish();
      });
  }
  const startRun=()=>{
    runAt=performance.now();rampFrom=state.strength;breakFrom=state.gather;phase='run';
  };
  const turn=()=>{
    phase='turn';
    if(!panvoSweepPlaying)return;
    if(typeof document.startViewTransition!=='function'){applyThemeOnce();startRun();return;}
    root.setAttribute('data-sweep','');
    try{
      const vt=document.startViewTransition(()=>applyThemeOnce());
      transition=vt;
      vt.finished.catch(()=>{}).then(settle);
      vt.ready.then(()=>{
        if(!panvoSweepPlaying){settle();return;}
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
        startRun();
      },()=>{settle();applyThemeOnce();startRun();});
    }catch{root.removeAttribute('data-sweep');applyThemeOnce();startRun();}
  };
  panvoSweepAbort=finish;
  const step=time=>{
    if(!panvoSweepPlaying)return;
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
      const waveY=travel.start+(travel.end-travel.start)*progress;
      if(!nativeCommitted&&waveY>=nativeTriggerY)commitNativeThemeOnce();
      for(const c of clips)c.currentTime=cl(progress)*1000;
      if(transition&&progress>=gone)leave();
      if(k>=1){finish();return;}
    }
    state={gather,progress,strength};
    if(useLocalCanvas&&b){
      const{gl,at}=b;
      gl.uniform1f(at.uTime,(time-b.born)/1000);
      gl.uniform1f(at.uProgress,progress);
      gl.uniform1f(at.uAlpha,cl(strength*S.alpha,0,1.5));
      gl.uniform1f(at.uDusk,cl(S.dusk)*cl(gather));
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.drawArrays(gl.TRIANGLE_STRIP,0,4);
    }
    rafId=requestAnimationFrame(step);
  };
  rafId=requestAnimationFrame(step);
}
function initAppTopbar(){
  const isWin=api?.platform==='win32';
  document.body.classList.toggle('platform-win',isWin);
  document.body.classList.toggle('platform-mac',!isWin);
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
      const kCloseAll=isWin?'Ctrl+Shift+W':'⇧⌘W';
      const kReopen=isWin?'Ctrl+Shift+T':'⇧⌘T';
      const kCmd=isWin?'Ctrl+K':'⌘K';
      ctxMenu({clientX:r.left,clientY:r.bottom+6},[
        [t('theme.topbar.minimizeAll'),()=>minimizeAllWindows(),'minus',{enabled:visibleWinCount>0}],
        [t('theme.topbar.closeAll',{shortcut:kCloseAll}),()=>closeAllWindows(),'x',{enabled:totalWinCount>0,danger:true}],
        '-',
        [t('theme.topbar.reopenClosed',{shortcut:kReopen}),()=>reopenClosedTab(),'history',{enabled:hasClosedTabs}],
        [t('theme.topbar.newIncognito'),()=>{const nw=getNewWindowTarget();openWeb(nw.url,t('theme.topbar.incognitoTitle'),true,wmb,null,false,{incognito:true});toast(t('theme.topbar.incognitoOpened'))},'shield'],
        '-',
        [t('theme.topbar.cmdPalette',{shortcut:kCmd}),()=>openCmdPalette(),'search'],
      ],false);
      setTimeout(()=>{wmb._menuOpen=false},200);
    };
  }
  const winMin=$('#at-win-min'),winMax=$('#at-win-max'),winCls=$('#at-win-close');
  if(winMin){winMin.innerHTML='<svg width="10" height="10" viewBox="0 0 10 10" fill="none" stroke="currentColor" stroke-width="1.2"><line x1="1" y1="5" x2="9" y2="5"/></svg>';winMin.onclick=()=>api?.appWin?.('min');}
  if(winMax){winMax.innerHTML='<svg width="10" height="10" viewBox="0 0 10 10" fill="none" stroke="currentColor" stroke-width="1.2"><rect x="1.5" y="1.5" width="7" height="7" rx="1"/></svg>';winMax.onclick=()=>api?.appWin?.('max');}
  if(winCls){winCls.innerHTML='<svg width="10" height="10" viewBox="0 0 10 10" fill="none" stroke="currentColor" stroke-width="1.25"><line x1="1.5" y1="1.5" x2="8.5" y2="8.5"/><line x1="8.5" y1="1.5" x2="1.5" y2="8.5"/></svg>';winCls.onclick=()=>api?.appWin?.('close');}
  const hb=$('#at-history');
  if(hb){hb.innerHTML=svg('history',13);hb.onclick=()=>openSystem('history',hb)}
  const db=$('#at-downloads');
  if(db){db.innerHTML=svg('download',13);db.onclick=()=>openSystem('downloads',db)}
  const stb=$('#at-settings');
  if(stb){stb.innerHTML=svg('settings',13);stb.onclick=()=>openSystem('settings',stb)}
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
  updateTopbarClock();setInterval(updateTopbarClock,15000);
}
function updateTopbarClock(){
  const d=new Date();
  const m=d.getMonth()+1,day=d.getDate(),h=String(d.getHours()).padStart(2,'0'),min=String(d.getMinutes()).padStart(2,'0');
  const c=$('#at-clock');if(c)c.textContent=t('theme.topbar.clockFmt',{m,day,h,min});
  updateClockWidget();
}
let wallApplySeq=0,wallFadeCleanTimer=null,wallActiveBlobUrl='';
function downscaleWallpaperIfNeeded(img,src,done){
  try{
    const nw=img.naturalWidth||0,nh=img.naturalHeight||0;
    const isLocalOrData=/^(?:wallpapers\/|file:|data:|blob:)/i.test(String(src||''));
    const dpr=Math.min(devicePixelRatio||1,1.5);
    const maxW=Math.min(2560,Math.max(1280,Math.round((screen?.width||innerWidth||1920)*dpr)));
    const maxH=Math.min(1440,Math.max(720,Math.round((screen?.height||innerHeight||1080)*dpr)));
    if(!isLocalOrData||(nw<=maxW&&nh<=maxH)||nw<=0||nh<=0){done(src,false);return;}
    const scale=Math.min(maxW/nw,maxH/nh,1);
    const tw=Math.max(1,Math.round(nw*scale)),th=Math.max(1,Math.round(nh*scale));
    const cv=document.createElement('canvas');
    cv.width=tw;cv.height=th;
    const c2d=cv.getContext('2d');
    if(!c2d){done(src,false);return;}
    c2d.imageSmoothingEnabled=true;
    c2d.imageSmoothingQuality='high';
    c2d.drawImage(img,0,0,tw,th);
    if(typeof cv.toBlob==='function'){
      cv.toBlob(blob=>{
        cv.width=0;cv.height=0;
        if(!blob){done(src,false);return;}
        try{done(URL.createObjectURL(blob),true);}catch{done(src,false);}
      },'image/jpeg',0.9);
      return;
    }
    cv.width=0;cv.height=0;
    done(src,false);
  }catch{
    done(src,false);
  }
}
function applyWallpaperSrc(src,titleText,copyText,onError){
  if(!src)return;
  const seq=++wallApplySeq;
  const img=new Image();
  img.onload=()=>{
    if(seq!==wallApplySeq)return;
    downscaleWallpaperIfNeeded(img,src,(finalSrc,isBlob)=>{
      if(seq!==wallApplySeq){
        if(isBlob){try{URL.revokeObjectURL(finalSrc);}catch{}}
        return;
      }
      const prevBlob=wallActiveBlobUrl;
      wallActiveBlobUrl=isBlob?finalSrc:'';
      const nextEl=wallSlot===0?$('#wall-a'):$('#wall-b');
      const prevEl=wallSlot===0?$('#wall-b'):$('#wall-a');
      wallSlot=1-wallSlot;
      const cssUrl=`url("${finalSrc.replace(/"/g,'\\"')}")`;
      nextEl.style.backgroundImage=cssUrl;
      nextEl.classList.add('show');
      prevEl.classList.remove('show');
      if(wallFadeCleanTimer){clearTimeout(wallFadeCleanTimer);wallFadeCleanTimer=null;}
      wallFadeCleanTimer=setTimeout(()=>{
        wallFadeCleanTimer=null;
        if(prevEl&&prevEl!==nextEl&&!prevEl.classList.contains('show'))prevEl.style.backgroundImage='';
        if(prevBlob&&prevBlob!==wallActiveBlobUrl){try{URL.revokeObjectURL(prevBlob);}catch{}}
      },900);
      const thumb=$('#bing-thumb'),title=$('#bing-title'),copy=$('#bing-copy');
      if(thumb)thumb.style.backgroundImage=cssUrl;
      if(title&&titleText)title.textContent=titleText;
      if(copy&&copyText)copy.textContent=copyText;
      updateClockWidget();
    });
  };
  if(typeof onError==='function')img.onerror=()=>onError(src);
  img.src=src;
}
function applyStoredWallpaper(opts={}){
  const cw=String(store?.settings?.customWallpaper||'').trim();
  if(cw){
    if(cw.startsWith('builtin:')){
      const bid=cw.slice(8);
      const bw=findPanvoWallpaper(bid);
      if(bw){applyWallpaperSrc(panvoWallpaperDataUri(bid),bw.name,bw.sub);return;}
    }else if(/^https?:\/\//i.test(cw)){
      let host='';
      try{host=new URL(cw).hostname;}catch{}
      applyWallpaperSrc(cw,t('theme.wallpaper.customWeb'),host||cw,opts.notifyError?()=>toast(t('theme.wallpaper.customWebFail')):null);
      return;
    }else{
      applyWallpaperSrc(cw,t('theme.wallpaper.customLocal'),t('theme.wallpaper.localImage'));
      return;
    }
  }
  loadBingWallpaper(store?.settings?.bingIdx||0,false);
}
async function loadBingWallpaper(idx,force){
  const res=await api.bingWallpaper(idx??store?.settings?.bingIdx??0,!!force).catch(()=>null);
  if(!res||!res.src)return;
  bingWall=res;
  applyWallpaperSrc(res.src,res.title||t('theme.wallpaper.bingTitle'),res.copyright||t('theme.wallpaper.bingCopy'));
}
async function nextBingWallpaper(){
  store.settings.customWallpaper='';
  const total=bingWall?.total||8;
  store.settings.bingIdx=((store.settings.bingIdx||0)+1)%total;
  save();
  await loadBingWallpaper(store.settings.bingIdx,false);
  if(bingWall?.title)toast(t('theme.wallpaper.switched',{title:bingWall.title}));
}
async function pickLocalWallpaper(){
  const res=await api.pickLocalWallpaper();
  if(res?.ok&&res.src){
    store.settings.customWallpaper=res.src;
    await save();
    applyWallpaperSrc(res.src,t('theme.wallpaper.customLocal'),res.name||t('theme.wallpaper.localImage'));
    toast(t('theme.wallpaper.localChanged',{name:res.name||''}));
  }else if(res&&!res.canceled){
    toast(t('theme.wallpaper.localFail',{error:res.error||t('theme.wallpaper.unknownError')}));
  }
}
async function setAppThemeMode(mode){
  store.settings.theme=mode;
  await save();
  const th=await api.getTheme();applyTheme(th.dark);
  if(windows.has('sys:settings')&&setTab==='appearance')fillSystem('settings');
  const labels={light:t('theme.mode.light'),dark:t('theme.mode.dark'),system:t('theme.mode.system')};
  toast(t('theme.mode.switched',{mode:labels[mode]||mode}));
}
const PANVO_WALLPAPERS=[
  {id:'cayo-day',get name(){return t('theme.wallpapers.cayoDay.name');},get sub(){return t('theme.wallpapers.cayoDay.sub');},file:'wallpapers/cayo-day.webp'},
  {id:'cayo-sunset',get name(){return t('theme.wallpapers.cayoSunset.name');},get sub(){return t('theme.wallpapers.cayoSunset.sub');},file:'wallpapers/cayo-sunset.webp'},
  {id:'cayo-night',get name(){return t('theme.wallpapers.cayoNight.name');},get sub(){return t('theme.wallpapers.cayoNight.sub');},file:'wallpapers/cayo-night.webp'},
  {id:'cayo-mist',get name(){return t('theme.wallpapers.cayoMist.name');},get sub(){return t('theme.wallpapers.cayoMist.sub');},file:'wallpapers/cayo-mist.webp'}
];
function findPanvoWallpaper(id){
  if(!id)return null;
  const norm=String(id).replace(/^panvo-/,'cayo-');
  return PANVO_WALLPAPERS.find(x=>x.id===id||x.id===norm)||null;
}
function panvoWallpaperDataUri(id){
  const w=findPanvoWallpaper(id);
  return w?w.file:'';
}
function applyBuiltinWallpaper(id){
  const w=findPanvoWallpaper(id);if(!w)return;
  const src=panvoWallpaperDataUri(id);
  store.settings.customWallpaper='builtin:'+id;
  save();
  applyWallpaperSrc(src,w.name,w.sub);
  toast(t('theme.wallpaper.builtinSwitched',{name:w.name}));
}
function applySettings(){
  document.body.classList.toggle('icons-clean',store.settings.iconStyle==='clean');
  const sz=Math.min(64,Math.max(36,store.settings.dockSize||48));
  store.settings.dockSize=sz;
  document.documentElement.style.setProperty('--dock-base',sz+'px');
  renderDock();
  if(typeof syncDockFit==='function')syncDockFit($('#dock'));
  else $('#dock')?.querySelectorAll('.dockitem .tile').forEach(t=>{t.style.width=sz+'px';t.style.height=sz+'px'});
}

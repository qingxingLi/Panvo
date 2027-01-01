'use strict';
const { WebContentsView } = require('electron');

function initThemeSweep(ctx, deps = {}) {
  const {
    WebContentsView: injectedWebContentsView,
    cancelOverlayRecycle,
    scheduleOverlayRecycle,
    raiseSystemOverlays,
    warnErr,
  } = deps;
  const ViewCtor = injectedWebContentsView || WebContentsView;

function ensureThemeSweepView() {
  if (!ctx.win || ctx.win.isDestroyed()) return null;
  cancelOverlayRecycle('themeSweepView');
  if (ctx.themeSweepView && !ctx.themeSweepView.webContents.isDestroyed()) return ctx.themeSweepView;
  ctx.themeSweepReady = false;
  ctx.themeSweepVisible = false;
  ctx.themeSweepView = new ViewCtor({ webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true } });
  ctx.themeSweepView.setBackgroundColor('#00000000');
  ctx.win.contentView.addChildView(ctx.themeSweepView);
  ctx.themeSweepView.setVisible(false);
  try { ctx.themeSweepView.setBounds({ x: 0, y: 0, width: 0, height: 0 }); } catch {}
  const wc = ctx.themeSweepView.webContents;
  wc.on('will-navigate', (e, url) => {
    e.preventDefault();
    if (String(url || '').startsWith('panvo-sweep://done')) stopThemeSweep();
  });
  wc.on('before-input-event', (_e, input) => {
    if (input?.type === 'keyDown' && ctx.themeSweepVisible) stopThemeSweep();
  });
  wc.on('input-event', (_e, ev) => {
    if (ctx.themeSweepVisible && (ev?.type === 'mouseDown' || ev?.type === 'mouseWheel')) stopThemeSweep();
  });
  const html = `<!doctype html><html><head><meta charset="utf-8"><style>
    *{box-sizing:border-box;margin:0;padding:0;user-select:none;pointer-events:none}
    html,body{width:100%;height:100%;overflow:hidden;background:transparent}
    canvas{position:fixed;inset:0;width:100%;height:100%;display:block}
  </style></head><body><canvas id="c"></canvas><script>
    const cv = document.getElementById('c');
    let rafId = 0, glCtx = null, mode = 'none', born = performance.now(), hue = Math.random() * 0.4;
    function initGl() {
      if (mode !== 'none') return mode;
      const gl = cv.getContext('webgl', { alpha: true, antialias: false, premultipliedAlpha: true });
      if (gl) {
        const vs = 'attribute vec2 a;void main(){gl_Position=vec4(a,0.0,1.0);}';
        const fs = 'precision mediump float;uniform vec2 uRes;uniform float uTime;uniform float uProgress;uniform float uAlpha;uniform float uTight;uniform vec2 uTravel;uniform vec2 uOrigin;uniform float uDusk;uniform float uTones;uniform float uHue;uniform float uBrightness;uniform float uSwell;uniform float uCurve;uniform float uCenter;uniform vec3 uPalA;uniform vec3 uPalB;uniform vec3 uPalC;uniform vec3 uPalD;\\n#define PI 3.14159265359\\nvec3 pal(float t){return uPalA+uPalB*cos(2.0*PI*(uPalC*t+uPalD));}vec4 dusked(vec4 c){if(uDusk<=0.0)return c;vec2 at=vec2(gl_FragCoord.x,uRes.y-gl_FragCoord.y);float near=exp(-distance(at,uOrigin)/(0.45*min(uRes.x,uRes.y)));return vec4(c.rgb,c.a+(1.0-c.a)*uDusk*(1.0-near));}void main(){vec2 uv=gl_FragCoord.xy/uRes;vec2 s=vec2(uv.x,1.0-uv.y);float pos=uTravel.x+uProgress*(uTravel.y-uTravel.x);float cross=s.x;float axis=s.y;float shape=uRes.y/uRes.x;float c=(cross-uCenter)/0.5;float cc=clamp(c,-1.0,1.0);float d=axis-pos+uCurve*cc*cc;float bend=2.0*uCurve*cc/0.5*(1.0-smoothstep(1.0,1.5,abs(c)))*shape;d/=sqrt(1.0+bend*bend);float band=exp(-d*d*uTight);float slope=-2.0*d*uTight*band;vec3 N=normalize(vec3(0.0,-slope*0.18,1.0));float behind=max(-d,0.0);float trail=smoothstep(0.0,0.08,behind)*(1.0-smoothstep(0.12,0.65,behind))*0.10;float halo=exp(-d*d*2.5)*0.05*4.0*uProgress*(1.0-uProgress);float intensity=clamp(max(band,trail)+halo*(1.0-band),0.0,1.0);float ripple=sin(cross*12.0+uv.y*3.0+uTime*0.40)*0.015;float t=N.y*0.08+uv.y*0.90+cross*0.16+ripple+uHue+uTime*0.04;t+=uTones*(d*2.4+sin(cross*2.0*PI*2.0+uTime*0.30)*0.14+sin(cross*2.0*PI*5.0-uTime*0.22)*0.06);float near=mix(0.18,0.05,clamp(uTones,0.0,1.0));vec3 col=(pal(t)*0.50+pal(t-near)*0.25+pal(t+near)*0.25)*uBrightness;vec3 H=normalize(normalize(vec3(0.35,0.55,0.9))+vec3(0.0,0.0,1.0));float fresnel=pow(1.0-clamp(N.z,0.0,1.0),3.0);float spec=pow(clamp(dot(N,H),0.0,1.0),80.0);float entry=mix(0.2,1.0,4.0*uProgress*(1.0-uProgress));float bodyA=intensity*uAlpha*entry;float high=band*uAlpha*entry*uSwell;vec3 emit=(col*fresnel*0.55+vec3(spec)*1.1)*high;gl_FragColor=dusked(vec4(col*bodyA+emit,min(bodyA+(fresnel*0.4+spec*0.9)*high,1.0)));}';
        const compile = (type, src) => { const sh = gl.createShader(type); if (!sh) return null; gl.shaderSource(sh, src); gl.compileShader(sh); return gl.getShaderParameter(sh, gl.COMPILE_STATUS) ? sh : null; };
        const vsh = compile(gl.VERTEX_SHADER, vs), fsh = compile(gl.FRAGMENT_SHADER, fs), prog = gl.createProgram();
        if (vsh && fsh && prog) {
          gl.attachShader(prog, vsh); gl.attachShader(prog, fsh); gl.linkProgram(prog);
          if (gl.getProgramParameter(prog, gl.LINK_STATUS)) {
            gl.useProgram(prog);
            gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
            gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1,-1,1,-1,-1,1,1,1]), gl.STATIC_DRAW);
            const loc = gl.getAttribLocation(prog, 'a'); gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
            const at = {};
            for (const n of ['uRes','uTime','uProgress','uAlpha','uTight','uTravel','uOrigin','uDusk','uTones','uHue','uBrightness','uSwell','uCurve','uCenter','uPalA','uPalB','uPalC','uPalD']) at[n] = gl.getUniformLocation(prog, n);
            glCtx = { gl, at };
            mode = 'webgl';
            return mode;
          }
        }
      }
      const c2d = cv.getContext('2d');
      if (c2d) { glCtx = { c2d }; mode = '2d'; return mode; }
      return 'none';
    }
    window.__stopThemeSweep = () => {
      if (rafId) { cancelAnimationFrame(rafId); rafId = 0; }
      if (mode === 'webgl' && glCtx?.gl) { glCtx.gl.clearColor(0,0,0,0); glCtx.gl.clear(glCtx.gl.COLOR_BUFFER_BIT); }
      else if (mode === '2d' && glCtx?.c2d) { glCtx.c2d.clearRect(0, 0, cv.width, cv.height); }
    };
    window.__playThemeSweep = (cfg) => {
      window.__stopThemeSweep();
      const m = initGl();
      if (m === 'none') { location.href = 'panvo-sweep://done'; return false; }
      const S = Object.assign({ gather: 220, run: 950, release: 160, ramp: 110, peek: 0.08, tight: 28, curve: 0.12, alpha: 1.05, brightness: 1.15, dim: 1.15, swell: 0.15, tones: 0, dusk: 0.06 }, cfg?.turn || {});
      const pal = cfg?.palette || (cfg?.dark
        ? { a: [0.6845,0.4668,0.5485], b: [0.3523,0.3275,0.4449], c: [0.5,0.5,0.5], d: [0.8777,0.2144,0.525] }
        : { a: [0.2145,0.5587,0.8347], b: [0.258,0.2285,0.173], c: [0.5,0.5,0.5], d: [0.3511,0.9302,0.6401] });
      const cl = (v, lo = 0, hi = 1) => Math.min(hi, Math.max(lo, v));
      const smooth = t => t * t * (3 - 2 * t);
      const W = Math.max(1, Number(cfg?.width) || window.innerWidth || 1280);
      const H = Math.max(1, Number(cfg?.height) || window.innerHeight || 800);
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const ox = typeof cfg?.ox === 'number' ? cfg.ox : W - 60;
      const oy = typeof cfg?.oy === 'number' ? cfg.oy : 20;
      const center = cl(ox / W);
      const tail = Math.max(0.2, Math.sqrt(4.6 / S.tight));
      const travel = { start: -0.2, end: 1 + tail + S.curve };
      cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr);
      if (m === 'webgl') {
        const { gl, at } = glCtx;
        gl.viewport(0, 0, cv.width, cv.height);
        gl.uniform2f(at.uRes, cv.width, cv.height);
        gl.uniform1f(at.uTight, S.tight);
        gl.uniform2f(at.uTravel, travel.start, travel.end);
        gl.uniform1f(at.uHue, hue);
        gl.uniform1f(at.uBrightness, cfg?.dark ? S.dim : S.brightness);
        gl.uniform1f(at.uSwell, S.swell);
        gl.uniform1f(at.uCurve, S.curve);
        gl.uniform1f(at.uCenter, center);
        gl.uniform2f(at.uOrigin, ox * dpr, oy * dpr);
        gl.uniform1f(at.uTones, S.tones);
        gl.uniform3f(at.uPalA, pal.a[0], pal.a[1], pal.a[2]);
        gl.uniform3f(at.uPalB, pal.b[0], pal.b[1], pal.b[2]);
        gl.uniform3f(at.uPalC, pal.c[0], pal.c[1], pal.c[2]);
        gl.uniform3f(at.uPalD, pal.d[0], pal.d[1], pal.d[2]);
        gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
      }
      let phase = 'waiting', runAt = 0, rampFrom = 1, breakFrom = 1;
      let st = { gather: 0, progress: 0, strength: 0 };
      const began = performance.now();
      const step = (time) => {
        let { gather, progress, strength } = st;
        if (phase === 'waiting') {
          const pull = cl((time - began) / S.gather);
          gather = smooth(pull) * pull;
          strength = smooth(pull);
          progress = S.peek * smooth(pull);
          if (pull >= 1) { phase = 'run'; runAt = time; rampFrom = strength; breakFrom = gather; }
        } else {
          const since = time - runAt;
          const k = cl(since / S.run);
          const go = Math.max(0, 1 - since / S.release) ** 2;
          gather = breakFrom * go;
          progress = S.peek + (1 - S.peek) * (1 - (1 - k) ** 2.4);
          strength = ((1 - k) ** 1.2) * (rampFrom + (1 - rampFrom) * smooth(cl(since / S.ramp)));
          if (k >= 1) {
            window.__stopThemeSweep();
            location.href = 'panvo-sweep://done';
            return;
          }
        }
        st = { gather, progress, strength };
        if (m === 'webgl') {
          const { gl, at } = glCtx;
          gl.uniform1f(at.uTime, (time - born) / 1000);
          gl.uniform1f(at.uProgress, progress);
          gl.uniform1f(at.uAlpha, cl(strength * S.alpha, 0, 1.5));
          gl.uniform1f(at.uDusk, cl(S.dusk) * cl(gather));
          gl.clear(gl.COLOR_BUFFER_BIT);
          gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
        } else {
          const c2d = glCtx.c2d;
          c2d.clearRect(0, 0, cv.width, cv.height);
          const pos = (travel.start + progress * (travel.end - travel.start)) * cv.height;
          const bandH = cv.height * 0.28;
          const a = cl(strength * 0.42, 0, 0.55);
          const grad = c2d.createLinearGradient(0, pos - bandH, 0, pos + bandH);
          const rgb = cfg?.dark ? '156,118,245' : '96,178,255';
          grad.addColorStop(0, 'rgba(' + rgb + ',0)');
          grad.addColorStop(0.5, 'rgba(' + rgb + ',' + a.toFixed(3) + ')');
          grad.addColorStop(1, 'rgba(' + rgb + ',0)');
          c2d.fillStyle = grad;
          c2d.fillRect(0, 0, cv.width, cv.height);
        }
        rafId = requestAnimationFrame(step);
      };
      rafId = requestAnimationFrame(step);
      return true;
    };
  </script></body></html>`;
  wc.once('did-finish-load', () => { ctx.themeSweepReady = true; });
  wc.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(html)).catch(warnErr('overlay', 'themeSweepView loadURL failed'));
  return ctx.themeSweepView;
}
function stopThemeSweep() {
  if (ctx.themeSweepTimer) { clearTimeout(ctx.themeSweepTimer); ctx.themeSweepTimer = null; }
  ctx.themeSweepVisible = false;
  const sv = ctx.themeSweepView;
  if (!sv) return;
  try {
    if (sv.webContents && !sv.webContents.isDestroyed()) {
      sv.webContents.executeJavaScript('window.__stopThemeSweep && window.__stopThemeSweep()').catch(() => {});
    }
  } catch {}
  try { sv.setVisible(false); } catch {}
  try { sv.setBounds({ x: 0, y: 0, width: 0, height: 0 }); } catch {}
  scheduleOverlayRecycle('themeSweepView', 15000, () => !ctx.themeSweepVisible, () => {
    ctx.themeSweepReady = false;
    ctx.themeSweepVisible = false;
  });
}
function playThemeSweep(payload = {}) {
  if (!ctx.win || ctx.win.isDestroyed()) return { ok: false };
  const sv = ensureThemeSweepView();
  if (!sv || !ctx.themeSweepReady || !sv.webContents || sv.webContents.isDestroyed()) return { ok: false };
  try {
    const cb = ctx.win.getContentBounds();
    const w = Math.max(1, Math.round(cb.width));
    const h = Math.max(1, Math.round(cb.height));
    const cfg = { ...(payload || {}), width: w, height: h };
    sv.setBounds({ x: 0, y: 0, width: w, height: h });
    raiseSystemOverlays();
    sv.setVisible(true);
    ctx.themeSweepVisible = true;
    const gather = Math.max(60, Number(cfg?.turn?.gather) || 220);
    const run = Math.max(200, Number(cfg?.turn?.run) || 950);
    if (ctx.themeSweepTimer) clearTimeout(ctx.themeSweepTimer);
    ctx.themeSweepTimer = setTimeout(() => { ctx.themeSweepTimer = null; stopThemeSweep(); }, gather + run + 260);
    ctx.themeSweepTimer?.unref?.();
    sv.webContents.executeJavaScript(`Boolean(window.__playThemeSweep && window.__playThemeSweep(${JSON.stringify(cfg)}))`)
      .then(started => { if (!started) stopThemeSweep(); })
      .catch((err) => { warnErr('overlay', 'playThemeSweep failed')(err); stopThemeSweep(); });
    return { ok: true };
  } catch (err) {
    warnErr('overlay', 'playThemeSweep error')(err);
    stopThemeSweep();
    return { ok: false };
  }
}

  return {
    ensureThemeSweepView,
    stopThemeSweep,
    playThemeSweep,
  };
}

module.exports = { initThemeSweep };

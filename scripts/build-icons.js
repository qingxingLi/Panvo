// 构建期图标打包（0.7.0）：商店/桌面默认站图标全部本地化，运行时零 CDN。
// 1) dashboard-icons 图标库命中（域名映射+别名补表，SVG 优先）
// 2) 库里没有的站（多为中文站，库以自建服务为主）构建期预抓站点高清图标
// 输出 src/icons/<host>.<ext> + src/icons/manifest.json，报告覆盖率。
const fs = require('fs'); const path = require('path'); const crypto = require('crypto');
const ROOT = path.join(__dirname, '..');
const OUT = path.join(ROOT, 'src', 'icons');
const CDN = 'https://gcore.jsdelivr.net/gh/homarr-labs/dashboard-icons'; // jsDelivr 镜像（主域限流时可用）
const UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36';
// 别名补映射：库里品牌名与域名不一致的（boss: 映射不到的补映射表）
const ALIAS = {
  'cn.bing.com':'microsoft-bing','bing.com':'microsoft-bing','www.bing.com':'microsoft-bing',
  'douyin.com':'tiktok','www.douyin.com':'tiktok','mi.com':'xiaomi-global','www.mi.com':'xiaomi-global',
  'vmall.com':'huawei','www.vmall.com':'huawei','huggingface.co':'hugging-face','kimi.com':'kimi-ai','www.kimi.com':'kimi-ai',
  'vuejs.org':'vue-js','react.dev':'reactjs','tailwindcss.com':'tailwind','typescriptlang.org':'typescript',
  'doc.rust-lang.org':'rust','docs.djangoproject.com':'django','docs.julialang.org':'julia',
  'kotlinlang.org':'kotlin','docs.scala-lang.org':'scala','guides.rubyonrails.org':'ruby-on-rails',
  'brew.sh':'homebrew','formulae.brew.sh':'homebrew','store.steampowered.com':'steam',
  'epicgames.com':'epic-games','www.epicgames.com':'epic-games','jetbrains.com':'jetbrains-toolbox',
  'www.jetbrains.com':'jetbrains-toolbox','plugins.jetbrains.com':'jetbrains-toolbox',
  'npmjs.com':'npm','www.npmjs.com':'npm','developer.mozilla.org':'firefox','addons.mozilla.org':'firefox',
  'outlook.live.com':'microsoft-outlook','learn.microsoft.com':'microsoft',
  'marketplace.visualstudio.com':'visual-studio-code','wise.com':'wise-moneytransfer','www.wise.com':'wise-moneytransfer',
  '7-zip.org':'7zip','www.7-zip.org':'7zip','audacityteam.org':'audacity','www.audacityteam.org':'audacity',
  'feishu.cn':'lark','www.feishu.cn':'lark','chat.deepseek.com':'deepseek','claude.ai':'claude-ai',
  'chat.openai.com':'chatgpt','gemini.google.com':'google-gemini','mail.google.com':'gmail',
  'drive.google.com':'google-drive','calendar.google.com':'google-calendar','music.youtube.com':'youtube-music',
  'youtu.be':'youtube','twitter.com':'x','t.me':'telegram','scholar.google.com':'google-scholar',
  'translate.google.com':'google-translate','maps.google.com':'google-maps',
};
const CC = new Set(['com.cn','net.cn','org.cn','co.uk','com.tw','com.hk','co.jp','com.au','co.nz','com.br','co.in','com.sg','com.mx','co.kr']);
function apexLabel(h){const p=h.split('.');
  if(p.length>=3&&CC.has(p.slice(-2).join('.')))return p[p.length-3];
  return p.length>=2?p[p.length-2]:p[0];}
function dashCandidates(host){
  const h=host.toLowerCase().replace(/^www\./,'');const out=[];
  const add=x=>{if(x&&/^[a-z0-9][a-z0-9-]*$/.test(x)&&!out.includes(x))out.push(x)};
  add(ALIAS[host.toLowerCase()]);add(ALIAS[h]);
  add(apexLabel(h));
  const labels=h.split('.');
  for(const l of labels.slice(0,-1))add(l);
  if(labels.length>=3)add(labels[labels.length-3]+'-'+labels[labels.length-2]);
  return out;
}
async function fetchBuf(url,timeout=15000){
  const c=new AbortController();const t=setTimeout(()=>c.abort(),timeout);
  try{const r=await fetch(url,{signal:c.signal,redirect:'follow',headers:{'user-agent':UA}});
    if(!r.ok)return null;const b=Buffer.from(await r.arrayBuffer());
    return b.length>=100&&b.length<=3*1024*1024?b:null;
  }catch{return null}finally{clearTimeout(t)}
}
function imageSize(buf){try{
  if(buf.length>24&&buf.readUInt32BE(0)===0x89504e47)return{w:buf.readUInt32BE(16),h:buf.readUInt32BE(20),kind:'png'};
  if(buf.length>10&&buf.toString('ascii',0,6).startsWith('GIF'))return{w:buf.readUInt16LE(6),h:buf.readUInt16LE(8),kind:'gif'};
  if(buf.length>30&&buf.toString('ascii',0,4)==='RIFF'&&buf.toString('ascii',8,12)==='WEBP'){
    const f=buf.toString('ascii',12,16);
    if(f==='VP8X')return{w:buf.readUIntLE(24,3)+1,h:buf.readUIntLE(27,3)+1,kind:'webp'};
    if(f==='VP8L'){const b=buf.readUInt32LE(21);return{w:(b&0x3fff)+1,h:((b>>14)&0x3fff)+1,kind:'webp'}}
    if(f==='VP8 ')return{w:buf.readUInt16LE(26)&0x3fff,h:buf.readUInt16LE(28)&0x3fff,kind:'webp'};}
  if(buf.length>6&&buf.readUInt16LE(0)===0&&buf.readUInt16LE(2)===1){
    const n=buf.readUInt16LE(4);let best=null;
    for(let i=0;i<n&&6+i*16+16<=buf.length;i++){const w=buf[6+i*16]||256,h=buf[7+i*16]||256;
      if(!best||w*h>best.w*best.h)best={w,h,kind:'ico'}}
    return best;}
  if(buf[0]===0xff&&buf[1]===0xd8){let i=2;
    while(i+9<buf.length){if(buf[i]!==0xff){i++;continue}
      const m=buf[i+1],len=buf.readUInt16BE(i+2);
      if(m>=0xc0&&m<=0xcf&&m!==0xc4&&m!==0xc8&&m!==0xcc)return{w:buf.readUInt16BE(i+7),h:buf.readUInt16BE(i+5),kind:'jpg'};
      i+=2+len;}}
  const head=buf.toString('utf8',0,Math.min(buf.length,4096));
  if(/<svg[\s>]/i.test(head)){const vb=head.match(/viewBox\s*=\s*["']\s*[\d.]+\s+[\d.]+\s+([\d.]+)\s+([\d.]+)/i);
    if(vb)return{w:+vb[1],h:+vb[2],kind:'svg'};return{w:512,h:512,kind:'svg'}}
}catch{}return null}
async function siteCandidates(pageUrl){
  const out=[];let origin,host;
  try{const u=new URL(pageUrl);origin=u.origin;host=u.hostname}catch{return out}
  for(const f of['apple-touch-icon.png','android-chrome-512x512.png','android-chrome-192x192.png','favicon-192x192.png'])
    out.push({href:`${origin}/${f}`,area:/512/.test(f)?512*512:/192/.test(f)?192*192:180*180});
  const htmlBuf=await fetchBuf(pageUrl,12000);
  if(htmlBuf){const html=htmlBuf.toString('utf8',0,512*1024);
    for(const tag of html.match(/<link[^>]+>/gi)||[]){
      if(!/rel\s*=\s*["'][^"']*(icon|apple-touch)[^"']*["']/i.test(tag))continue;
      const href=(tag.match(/href\s*=\s*["']([^"']+)["']/i)||[])[1];if(!href)continue;
      const sizes=(tag.match(/sizes\s*=\s*["']([^"']+)["']/i)||[])[1]||'';
      let area=/apple-touch/i.test(tag)?180*180:/\.svg/i.test(href)?512*512:0;
      for(const m of sizes.matchAll(/(\d+)x(\d+)/g))area=Math.max(area,+m[1]*+m[2]);
      try{out.push({href:new URL(href,pageUrl).href,area})}catch{}}
    const manTag=(html.match(/<link[^>]+rel\s*=\s*["']manifest["'][^>]*>/i)||[])[0];
    const manUrl=manTag&&(manTag.match(/href\s*=\s*["']([^"']+)["']/i)||[])[1];
    for(const cand of[manUrl,'/manifest.json','/manifest.webmanifest'].filter(Boolean)){
      try{const mb=await fetchBuf(new URL(cand,pageUrl).href,10000);if(!mb)continue;
        const man=JSON.parse(mb.toString('utf8'));
        for(const ic of man.icons||[]){let area=192*192;
          for(const m of String(ic.sizes||'').matchAll(/(\d+)x(\d+)/g))area=Math.max(area,+m[1]*+m[2]);
          if(/any/i.test(ic.sizes||''))area=512*512;
          out.push({href:new URL(ic.src,pageUrl).href,area});}
        break;}catch{}}}
  out.push({href:`https://t1.gstatic.cn/faviconV2?client=SOCIAL&type=FAVICON&fallback_opts=TYPE,SIZE,URL&url=${encodeURIComponent(pageUrl)}&size=256`,area:128*128});
  out.push({href:`https://www.google.com/s2/favicons?domain=${host}&sz=256`,area:96*96});
  return out.sort((a,b)=>b.area-a.area);
}
let DASH_NAMES=null;
async function loadDashNames(){
  try{const r=await fetch('https://api.github.com/repos/homarr-labs/dashboard-icons/git/trees/main?recursive=1',
    {headers:{'user-agent':UA}});
    const d=await r.json();const svg=new Set(),png=new Set();
    for(const t of d.tree||[]){
      if(t.path.startsWith('svg/')&&t.path.endsWith('.svg'))svg.add(t.path.slice(4,-4));
      if(t.path.startsWith('png/')&&t.path.endsWith('.png'))png.add(t.path.slice(4,-4));}
    DASH_NAMES={svg,png};console.log('dashboard library: svg',svg.size,'png',png.size);
  }catch(e){DASH_NAMES=null;console.log('dash name list unavailable, trying all candidates')}
}
async function resolveHost(host,url){
  const save=(buf,size,source)=>{
    const ext=size.kind==='jpg'?'jpg':size.kind;
    const file=host.replace(/[^a-z0-9.-]/gi,'_')+'.'+ext;
    fs.writeFileSync(path.join(OUT,file),buf);
    const aspect=size.w/Math.max(1,size.h);
    const mode=size.kind!=='svg'&&aspect>0.82&&aspect<1.22&&size.w>=128?'cover':'contain';
    return{file,mode,w:Math.round(size.w),h:Math.round(size.h),source};
  };
  for(const name of dashCandidates(host)){
    for(const fmt of['svg','png']){
      if(DASH_NAMES&&!DASH_NAMES[fmt].has(name))continue; // 清单过滤，不打 404 风暴
      const buf=await fetchBuf(`${CDN}/${fmt}/${name}.${fmt}`,15000);
      if(!buf)continue;const size=imageSize(buf);
      if(size&&(size.kind==='svg'||Math.min(size.w,size.h)>=64))
        return save(buf,size,'dashboard-'+fmt+':'+name);
    }
  }
  const cands=(await siteCandidates(url)).slice(0,8);
  const tries=cands.map(c=>(async()=>{const buf=await fetchBuf(c.href,12000);
    if(!buf)return null;const size=imageSize(buf);
    if(!size||(size.kind!=='svg'&&Math.min(size.w,size.h)<64))return null;
    return{buf,size}})());
  for(const t of tries){const hit=await t;if(hit)return save(hit.buf,hit.size,'site');}
  return null;
}
(async()=>{
  fs.mkdirSync(OUT,{recursive:true});
  const store=JSON.parse(fs.readFileSync(path.join(ROOT,'src','store.json'),'utf8'));
  const defaults=[['DeepSeek','https://chat.deepseek.com'],['必应','https://www.bing.com'],['哔哩哔哩','https://www.bilibili.com'],
    ['GitHub','https://github.com'],['知乎','https://www.zhihu.com'],['淘宝','https://www.taobao.com'],
    ['京东','https://www.jd.com']];
  const byHost=new Map();
  for(const s of store.sites){const h=new URL(s.url).hostname.toLowerCase();if(!byHost.has(h))byHost.set(h,s.url)}
  for(const[,u]of defaults){const h=new URL(u).hostname.toLowerCase();if(!byHost.has(h))byHost.set(h,u)}
  const hosts=[...byHost.entries()];
  const manifest={};let dash=0,site=0,miss=0,done=0;
  // 断点续跑：已下载的图标文件直接复用（VM 重启中断过一次）
  const existing={};
  for(const f of fs.readdirSync(OUT)){
    if(f==='manifest.json')continue;
    const host=f.replace(/\.(svg|png|jpg|webp|gif|ico)$/,'');
    try{const buf=fs.readFileSync(path.join(OUT,f));const size=imageSize(buf);
      if(size){const aspect=size.w/Math.max(1,size.h);
        existing[host]={file:f,mode:size.kind!=='svg'&&aspect>0.82&&aspect<1.22&&size.w>=128?'cover':'contain',
          w:Math.round(size.w),h:Math.round(size.h),source:'resume'};}}catch{}
  }
  console.log('resume existing icons:',Object.keys(existing).length);
  const queue=hosts.filter(([h])=>!existing[h]);
  Object.assign(manifest,existing);
  for(const h of Object.keys(existing)){/* source 分类在 loadDashNames 后修正 */}

  async function worker(){
    while(queue.length){const[host,url]=queue.shift();
      const r=await resolveHost(host,url).catch(()=>null);
      if(r){manifest[host]=r;r.source.startsWith('dashboard')?dash++:site++}else miss++;
      if(++done%100===0)console.log(done+'/'+hosts.length,'dash',dash,'site',site,'miss',miss);
    }
  }
  await loadDashNames();
  for(const[host,m]of Object.entries(existing)){
    const inLib=DASH_NAMES&&dashCandidates(host).some(n=>DASH_NAMES.svg.has(n)||DASH_NAMES.png.has(n));
    m.source=inLib?'dashboard-resume':'site-resume';
    inLib?dash++:site++;done++;
  }
  await Promise.all(Array.from({length:10},worker));
  fs.writeFileSync(path.join(OUT,'manifest.json'),JSON.stringify(manifest,null,1));
  const totalSites=store.sites.length;
  const siteHit=store.sites.filter(s=>manifest[new URL(s.url).hostname.toLowerCase()]).length;
  const dashHit=store.sites.filter(s=>{const m=manifest[new URL(s.url).hostname.toLowerCase()];
    return m&&m.source.startsWith('dashboard')}).length;
  console.log(JSON.stringify({hosts:hosts.length,dashHosts:dash,siteHosts:site,missHosts:miss,
    storeSites:totalSites,storeBundled:siteHit,storeDashboard:dashHit,
    bundledPct:(siteHit/totalSites*100).toFixed(1)+'%',dashboardPct:(dashHit/totalSites*100).toFixed(1)+'%'}));
})();

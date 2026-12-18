// Vision: scene segmentation (SegFormer-B0, ADE20K classes) and object detection (COCO-SSD),
// plus the camera geometry that turns a pixel into a spot on the ground.
{
const S = 512, M = 128; // model input size, mask size

// What each scene class becomes on the map.
// kind "ground": painted onto the ground grid. kind "obj": becomes a mapped object.
const CLASSES = {
  6:  {name:'Road',      kind:'ground', g:'road',     col:[90,96,104]},
  11: {name:'Sidewalk',  kind:'ground', g:'sidewalk', col:[242,245,243]},
  52: {name:'Path',      kind:'ground', g:'sidewalk', col:[210,220,214]},
  9:  {name:'Grass',     kind:'ground', g:'grass',    col:[92,200,88]},
  29: {name:'Grass',     kind:'ground', g:'grass',    col:[92,200,88]},
  13: {name:'Dirt/mulch',kind:'ground', g:'mulch',    col:[156,104,62]},
  94: {name:'Dirt/mulch',kind:'ground', g:'mulch',    col:[156,104,62]},
  91: {name:'Dirt/mulch',kind:'ground', g:'mulch',    col:[156,104,62]},
  34: {name:'Rock',      kind:'ground', g:'rock',     col:[170,166,158]},
  46: {name:'Rock',      kind:'ground', g:'rock',     col:[170,166,158]},
  17: {name:'Plants',    kind:'ground', g:'plants',   col:[30,140,70]},
  66: {name:'Plants',    kind:'ground', g:'plants',   col:[30,140,70]},
  4:  {name:'Tree',      kind:'obj', o:'tree',   col:[40,230,120]},
  72: {name:'Tree',      kind:'obj', o:'tree',   col:[40,230,120]},
  25: {name:'House',     kind:'obj', o:'house',  col:[120,170,255]},
  1:  {name:'Building',  kind:'obj', o:'house',  col:[120,170,255]},
  79: {name:'Building',  kind:'obj', o:'house',  col:[120,170,255]},
  93: {name:'Pole',      kind:'obj', o:'pole',   col:[255,210,60]},
  87: {name:'Streetlight',kind:'obj',o:'light',  col:[255,240,140]},
  43: {name:'Sign',      kind:'obj', o:'sign',   col:[255,90,200]},
  32: {name:'Fence',     kind:'obj', o:'fence',  col:[200,140,255]},
  20: {name:'Car',       kind:'skip', col:[0,170,255]},
  12: {name:'Person',    kind:'skip', col:[255,120,60]},
  2:  {name:'Sky',       kind:'skip', col:[20,40,70]},
};
// COCO-SSD classes we map, with their real-world width in meters (used for distance).
const DET = {
  'stop sign':    {o:'stop', w:0.76, label:'Stop sign'},
  'fire hydrant': {o:'hydrant', w:0.35, label:'Hydrant', ground:true},
  'bench':        {o:'bench', w:1.5, label:'Bench', ground:true},
  'traffic light':{o:'tlight', w:0.35, label:'Traffic light'},
  'parking meter':{o:'meter', w:0.25, label:'Parking meter', ground:true},
  'car':       {agent:'car', ground:true, label:'Car'},
  'truck':     {agent:'truck', ground:true, label:'Truck'},
  'bus':       {agent:'bus', ground:true, label:'Bus'},
  'person':    {agent:'person', ground:true, label:'Person'},
  'bicycle':   {agent:'bike', ground:true, label:'Bike'},
  'motorcycle':{agent:'bike', ground:true, label:'Motorcycle'},
};
const LUT = new Uint8ClampedArray(256*4);
for (let i=0;i<150;i++){const c=CLASSES[i]; if(c){LUT[i*4]=c.col[0];LUT[i*4+1]=c.col[1];LUT[i*4+2]=c.col[2];LUT[i*4+3]=c.kind==='skip'&&i===2?0:150;}}

const V = {CLASSES, DET, M, seg:null, det:null, segIn:'pixel_values', segOk:false, detOk:false};
const cv = document.createElement('canvas'); cv.width=cv.height=S;
const cx = cv.getContext('2d', {willReadFrequently:true});
const input = new Float32Array(3*S*S);
const MEAN=[0.485,0.456,0.406], STD=[0.229,0.224,0.225];

async function fetchProgress(url, onBytes){
  const r = await fetch(url); if(!r.ok) throw new Error(url+' '+r.status);
  const total = +r.headers.get('content-length')||0;
  if(!r.body||!r.body.getReader) {const b=await r.arrayBuffer(); onBytes(b.byteLength,total); return b;}
  const rd=r.body.getReader(), parts=[]; let n=0;
  for(;;){const {done,value}=await rd.read(); if(done)break; parts.push(value); n+=value.length; onBytes(n,total);}
  const out=new Uint8Array(n); let o=0; for(const p of parts){out.set(p,o);o+=p.length;} return out.buffer;
}

// Packed copies of the model files (script files), for hosts that will not serve raw model files.
function loadScript(src){ return new Promise((res,rej)=>{ const e=document.createElement('script'); e.src=src; e.onload=res; e.onerror=()=>rej(new Error('missing '+src)); document.head.appendChild(e); }); }
function b64(s){ const bin=atob(s), out=new Uint8Array(bin.length); for(let i=0;i<bin.length;i++) out[i]=bin.charCodeAt(i); return out.buffer; }

// Background worker for the scene AI
let wid = 0; const pend = new Map();
function startWorker(base, buf){
  return new Promise((res, rej) => {
    const w = new Worker(base+'seg-worker.js');
    const to = setTimeout(()=>rej(new Error('worker timeout')), 60000);
    w.onmessage = (ev) => { const m = ev.data;
      if (m.type==='ready'){ clearTimeout(to); V.worker = w; res(); }
      else if (m.type==='result'){ pend.get(m.id)?.res(m); pend.delete(m.id); }
      else if (m.type==='error'){ if (m.id==null){ clearTimeout(to); rej(new Error(m.message)); } else { pend.get(m.id)?.rej(new Error(m.message)); pend.delete(m.id); } } };
    w.onerror = (e) => { clearTimeout(to); rej(e); };
    w.postMessage({type:'init', base, buf}, [buf]);
  });
}

V.load = async (report) => {
  const base = new URL('.', location.href).href;
  ort.env.wasm.wasmPaths = base+'lib/';
  ort.env.wasm.numThreads = 1;
  let segB=0, wasmNote='';
  const say=()=>report(`Loading scene AI… ${(segB/1e6).toFixed(1)} of 4.4 MB${wasmNote}`, Math.min(0.6, segB/4.4e6*0.6));
  try {
    let buf;
    try { buf = await fetchProgress(base+'models/seg/model.onnx', n=>{segB=n;say();}); }
    catch(e){ report('Loading scene AI (packed)…'); await loadScript(base+'models/packed/seg.js'); buf = b64(PACKED.seg); PACKED.seg=null; }
    wasmNote=' (starting engine)'; say();
    try { await startWorker(base, buf.slice(0)); }
    catch(e){ console.warn('worker failed, using main thread', e); V.worker = null;
      V.seg = await ort.InferenceSession.create(buf, {executionProviders:['wasm'], graphOptimizationLevel:'all'});
      V.segIn = V.seg.inputNames[0]; }
    V.segOk = true;
  } catch(e){ console.error(e); V.segErr = String(e && e.message || e).slice(0,160); report('Scene AI failed to load: '+V.segErr); }
  try {
    report('Loading object AI…', 0.7);
    try { await tf.setBackend('webgl'); } catch(e){ await tf.setBackend('cpu'); }
    await tf.ready();
    const url = base+'models/det/model.json';
    const json = await (await fetch(url)).json();
    let model = url;
    const probe = await fetch(base+'models/det/'+json.weightsManifest[0].paths[0], {method:'HEAD'}).catch(()=>null);
    if (!probe || !probe.ok){
      const n = json.weightsManifest.reduce((a,g)=>a+g.paths.length,0), parts=[];
      for (let i=0;i<n;i++){ report(`Loading object AI (packed) ${i+1}/${n}…`, 0.7+0.25*i/n); await loadScript(base+`models/packed/det${i}.js`); parts.push(new Uint8Array(b64(PACKED.det[i]))); PACKED.det[i]=null; }
      const all = new Uint8Array(parts.reduce((a,p)=>a+p.length,0)); let o=0; for(const p of parts){ all.set(p,o); o+=p.length; }
      model = tf.io.fromMemory({modelTopology:json.modelTopology, format:json.format, generatedBy:json.generatedBy, convertedBy:json.convertedBy,
        weightSpecs:json.weightsManifest.flatMap(g=>g.weights), weightData:all.buffer, signature:json.signature, userDefinedMetadata:json.userDefinedMetadata, modelInitializer:json.modelInitializer});
    }
    V.det = await cocoSsd.load({base:'lite_mobilenet_v2', modelUrl: model});
    V.detOk = true;
  } catch(e){ console.error(e); }
  report(V.segOk ? 'AI ready' : 'Scene AI unavailable');
};

// Run segmentation on a video/canvas source. Returns labels (M*M) and timing.
// Night vision: stretch the darks with auto-levels + gamma, and blend frames to cut grain.
const lut = new Uint8ClampedArray(256), hist = new Uint32Array(256);
let prevIn = null;
V.night = {auto:true, force:null, on:false, lum:128, gain:1};
function buildLut(d, N){
  hist.fill(0); let sum=0, n=0;
  for (let p=0;p<N*4;p+=64){ const y=(d[p]*77+d[p+1]*150+d[p+2]*29)>>8; hist[y]++; sum+=y; n++; }
  const mean = sum/n; V.night.lum += (mean-V.night.lum)*0.3;
  const NV = V.night, want = NV.force!=null ? NV.force : (NV.on ? NV.lum<75 : NV.lum<55); NV.on = want;
  if (!want){ for(let i=0;i<256;i++) lut[i]=i; NV.gain=1; return false; }
  let acc=0, lo=0, hi=255; for(let i=0;i<256;i++){ acc+=hist[i]; if(acc<n*0.01) lo=i; if(acc<n*0.995) hi=i; }
  hi = Math.max(hi, lo+24);
  for (let i=0;i<256;i++){ const t=Math.min(1,Math.max(0,(i-lo)/(hi-lo))); lut[i]=Math.round(255*Math.pow(t,0.62)); }
  NV.gain = 255/(hi-lo); return true;
}
V.enhanced = cv; // last model input (shown in the camera view at night)
V.segment = async (src, blend) => {
  const t0 = performance.now();
  if (V.night.on){ // night: denoise by passing through a half-size frame, smoothed back up
    if (!V._h){ V._h=document.createElement('canvas'); V._h.width=V._h.height=S*0.5; V._hg=V._h.getContext('2d'); }
    V._hg.imageSmoothingQuality='high'; V._hg.drawImage(src,0,0,S*0.5,S*0.5);
    cx.imageSmoothingEnabled=true; cx.imageSmoothingQuality='high'; cx.drawImage(V._h,0,0,S,S);
  } else cx.drawImage(src, 0, 0, S, S);
  const im = cx.getImageData(0,0,S,S), d = im.data, N=S*S;
  const night = buildLut(d, N);
  if (night){
    for (let p=0;p<N*4;p+=4){ d[p]=lut[d[p]]; d[p+1]=lut[d[p+1]]; d[p+2]=lut[d[p+2]]; }
    if (blend && prevIn){ for (let p=0;p<N*4;p+=4){ d[p]=(d[p]+prevIn[p])>>1; d[p+1]=(d[p+1]+prevIn[p+1])>>1; d[p+2]=(d[p+2]+prevIn[p+2])>>1; } }
    if (!prevIn) prevIn = new Uint8ClampedArray(N*4);
    prevIn.set(d); cx.putImageData(im,0,0);
  } else prevIn = null;
  if (V.worker){
    const id = ++wid, px = d.buffer.slice(0);
    const r = await new Promise((res, rej) => { pend.set(id, {res, rej}); V.worker.postMessage({type:'run', id, px, size:S}, [px]); });
    return {lab:r.lab, W:r.W, H:r.H, ms: performance.now()-t0, night};
  }
  for (let i=0,p=0;i<N;i++,p+=4){
    input[i]       =(d[p]/255-MEAN[0])/STD[0];
    input[i+N]     =(d[p+1]/255-MEAN[1])/STD[1];
    input[i+2*N]   =(d[p+2]/255-MEAN[2])/STD[2];
  }
  const out = await V.seg.run({[V.segIn]: new ort.Tensor('float32', input, [1,3,S,S])});
  const lg = out[V.seg.outputNames[0]];
  const [, C, H, W] = lg.dims, a = lg.data, HW=H*W;
  const lab = new Uint8Array(HW), best = new Float32Array(HW).fill(-1e9);
  for (let c=0;c<C;c++){const o=c*HW; for(let i=0;i<HW;i++){const v=a[o+i]; if(v>best[i]){best[i]=v;lab[i]=c;}}}
  return {lab, W, H, ms: performance.now()-t0, night};
};

// Lane lines: thin bright stripes on the road, found row by row (a "top-hat" filter).
// Works day and night: at night painted lines reflect headlights and stand out even more.
const LW = 320, lc = document.createElement('canvas'), lg2 = lc.getContext('2d', {willReadFrequently:true});
V.lanes = (src, seg, cam, pose, maxD=30) => {
  const LH = Math.round(LW*cam.vh/cam.vw); if (lc.width!==LW||lc.height!==LH){ lc.width=LW; lc.height=LH; }
  lg2.drawImage(src, 0, 0, LW, LH);
  const d = lg2.getImageData(0,0,LW,LH).data, sc = cam.vw/LW, out = [];
  const Y = new Float32Array(LW);
  const hv = Math.max(0, Math.floor(V.horizonV(cam,pose)/sc)+3);
  const night = V.night.on;
  for (let y=hv; y<LH; y+=2){
    let rs=0; for (let x=0;x<LW;x++){ const p=(y*LW+x)*4; Y[x]=d[p]*0.3+d[p+1]*0.59+d[p+2]*0.11; rs+=Y[x]; }
    const mean = rs/LW, T = night ? Math.max(14, mean*0.6) : Math.max(22, mean*0.22);
    const g0 = V.toGround(LW/2*sc, y*sc, cam, pose, 80); if (!g0) continue;
    const k = Math.max(2, Math.min(14, Math.round(0.22*cam.f/g0.dist/sc)));
    let run = 0;
    for (let x=k; x<LW-k; x++){
      const hit = Y[x]-Y[x-k] > T && Y[x]-Y[x+k] > T;
      if (hit){ run++; continue; }
      if (run>0 && run<=k*1.6){
        const xc = x - (run>>1) - 1;
        if (seg){ const mx=Math.min(seg.W-1, Math.floor(xc*sc/cam.vw*seg.W)), my=Math.min(seg.H-1, Math.floor(y*sc/cam.vh*seg.H)), l=seg.lab[my*seg.W+mx]; if (l!==6 && l!==11 && l!==52) { run=0; continue; } }
        const p=(y*LW+xc)*4, r=d[p], gg=d[p+1], b=d[p+2];
        const yellow = (r+gg)/2 - b > 38 && r > gg*0.75;
        const gp = V.toGround(xc*sc, y*sc, cam, pose, maxD);
        if (gp) out.push({u:xc*sc, v:y*sc, gp, yellow});
      }
      run = 0;
    }
  }
  return out;
};

// Small snapshot of a sign, kept so Claude can read it later.
const sc2 = document.createElement('canvas'), sg2 = sc2.getContext('2d');
V.snap = (src, x, y, w, h) => {
  const pad = Math.max(w,h)*0.25, s = 112; x-=pad; y-=pad; w+=pad*2; h+=pad*2;
  const k = s/Math.max(w,h); sc2.width=Math.max(8,Math.round(w*k)); sc2.height=Math.max(8,Math.round(h*k));
  sg2.drawImage(src, x, y, w, h, 0, 0, sc2.width, sc2.height);
  return sc2.toDataURL('image/jpeg', 0.8);
};

V.detect = async (src) => {
  if(!V.detOk) return [];
  const r = await V.det.detect(src, 20, 0.45);
  return r.filter(x=>DET[x.class]);
};

// Paint the label mask to an ImageData for the camera overlay.
V.maskImage = (lab, W, H) => {
  const img = new ImageData(W, H), px = img.data;
  for (let i=0;i<lab.length;i++){const l=lab[i]*4; px[i*4]=LUT[l];px[i*4+1]=LUT[l+1];px[i*4+2]=LUT[l+2];px[i*4+3]=LUT[l+3];}
  return img;
};

// Camera geometry. pose: {h (m), pitch (rad, down positive), roll (rad)}; cam: {vw, vh, f}
// Ray for video pixel (u,v) -> {fwd, right, down} components in level body frame.
function ray(u, v, cam, pose){
  let x=(u-cam.vw/2)/cam.f, y=(v-cam.vh/2)/cam.f;
  const cr=Math.cos(pose.roll), sr=Math.sin(pose.roll);
  const xr = x*cr - y*sr, yr = x*sr + y*cr; x=xr; y=yr;
  const c=Math.cos(pose.pitch), s=Math.sin(pose.pitch);
  return {right:x, down: y*c + s, fwd: c - y*s};
}
// Pixel -> ground point {fwd,right,dist} relative to the phone, or null if above the horizon / too far.
V.toGround = (u, v, cam, pose, max=30) => {
  const r = ray(u,v,cam,pose);
  if (r.down <= 0.02) return null;
  const t = pose.h / r.down, fwd = r.fwd*t, right = r.right*t;
  const dist = Math.hypot(fwd, right);
  if (fwd < 0.3 || dist > max) return null;
  return {fwd, right, dist};
};
// Ground point at known distance along the pixel's direction (for things not touching the ground).
V.atDistance = (u, v, dist, cam, pose) => {
  const r = ray(u,v,cam,pose), k = dist/Math.hypot(r.fwd, r.right);
  return {fwd:r.fwd*k, right:r.right*k, dist, up: pose.h - r.down*k};
};
// Height above ground of pixel row v for an object standing at horizontal distance d.
V.heightAt = (u, v, d, cam, pose) => {
  const r = ray(u,v,cam,pose), k = d/Math.hypot(r.fwd, r.right);
  return pose.h - r.down*k;
};
// Image row of the horizon at column u (for the overlay).
V.horizonV = (cam, pose) => cam.vh/2 - Math.tan(pose.pitch)*cam.f;
// Project a level ground point back into the image (for drawing the distance grid).
V.project = (fwd, right, cam, pose) => {
  const c=Math.cos(pose.pitch), s=Math.sin(pose.pitch);
  const down = pose.h;
  const zc = fwd*c + down*s, yc = -fwd*s + down*c;
  if (zc < 0.2) return null;
  let x = right/zc, y = yc/zc;
  const cr=Math.cos(-pose.roll), sr=Math.sin(-pose.roll);
  const xr = x*cr - y*sr, yr = x*sr + y*cr;
  return {u: cam.vw/2 + xr*cam.f, v: cam.vh/2 + yr*cam.f};
};

// Connected blobs of object classes in the mask.
V.blobs = (lab, W, H) => {
  const seen = new Uint8Array(W*H), out=[], q=new Int32Array(W*H);
  for (let i=0;i<W*H;i++){
    const cls=CLASSES[lab[i]]; if(seen[i]||!cls||cls.kind!=='obj') continue;
    const o=cls.o; let n=0, qh=0, qt=0; q[qt++]=i; seen[i]=1;
    let x0=W,x1=0,y0=H,y1=0; const cols=[];
    while(qh<qt){
      const p=q[qh++], x=p%W, y=(p/W)|0; n++;
      if(x<x0)x0=x; if(x>x1)x1=x; if(y<y0)y0=y; if(y>y1)y1=y;
      cols.push(p);
      const nb=[x>0?p-1:-1, x<W-1?p+1:-1, y>0?p-W:-1, y<H-1?p+W:-1];
      for(const k of nb){ if(k<0||seen[k])continue; const c2=CLASSES[lab[k]]; if(c2&&c2.o===o){seen[k]=1;q[qt++]=k;} }
    }
    if (n < (o==='house'?40:o==='pole'||o==='sign'||o==='light'?4:10)) continue;
    // base: lowest rows of the blob
    const baseXs=[]; let bl=W, br=0;
    for(const p of cols){const y=(p/W)|0, x=p%W; if(y>=y1-1){baseXs.push(x);} if(y>=y1-3){ if(x<bl)bl=x; if(x>br)br=x; }}
    baseXs.sort((a,b)=>a-b);
    out.push({o, n, x0, x1, y0, y1, bx: baseXs[baseXs.length>>1], bl, br, touchesBottom: y1>=H-1, touchesSide: x0===0||x1===W-1, touchesTop: y0<=1});
  }
  return out;
};

window.Vision = V;
}

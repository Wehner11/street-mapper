// Vision: scene segmentation (SegFormer-B0, Cityscapes street classes) and object detection (COCO-SSD),
// plus the camera geometry that turns a pixel into a spot on the ground.
{
let S = 512; const M = 128; // model input size (changes per mode), mask size

// What each scene class becomes on the map.
// kind "ground": painted onto the ground grid. kind "obj": becomes a mapped object.
const CLASSES = {   // Cityscapes (street scenes, 19 classes)
  0:  {name:'Road',          kind:'ground', g:'road',     col:[90,96,104]},
  1:  {name:'Sidewalk',      kind:'ground', g:'sidewalk', col:[242,245,243]},
  9:  {name:'Grass/dirt',    kind:'ground', g:'grass',    col:[92,200,88]},
  2:  {name:'Building',      kind:'obj', o:'house',  col:[120,170,255]},
  3:  {name:'Wall',          kind:'obj', o:'fence',  col:[200,140,255]},
  4:  {name:'Fence',         kind:'obj', o:'fence',  col:[200,140,255]},
  5:  {name:'Pole',          kind:'obj', o:'pole',   col:[255,210,60]},
  6:  {name:'Traffic light', kind:'obj', o:'tlight', col:[255,60,60]},
  7:  {name:'Sign',          kind:'obj', o:'sign',   col:[255,90,200]},
  8:  {name:'Tree',          kind:'obj', o:'tree',   col:[40,230,120]},   // trees and bushes; short ones become shrubs
  11: {name:'Person',        kind:'veh', col:[255,150,90]},
  12: {name:'Rider',         kind:'veh', col:[255,150,90]},
  13: {name:'Car',           kind:'veh', col:[177,140,255]},
  14: {name:'Truck',         kind:'veh', col:[177,140,255]},
  15: {name:'Bus',           kind:'veh', col:[177,140,255]},
  16: {name:'Train',         kind:'veh', col:[177,140,255]},
  17: {name:'Motorbike',     kind:'veh', col:[255,210,60]},
  18: {name:'Bike',          kind:'veh', col:[255,210,60]},
  10: {name:'Sky',           kind:'skip', col:[20,40,70]},
};
// COCO-SSD classes we map, with their real-world width in meters (used for distance).
const DET = {
  'stop sign':    {o:'stop', w:0.76, label:'Stop sign'},
  'fire hydrant': {o:'hydrant', w:0.35, label:'Hydrant', ground:true},
  'bench':        {o:'bench', w:1.5, label:'Bench', ground:true},
  'traffic light':{o:'tlight', w:0.35, label:'Traffic light'},
  'parking meter':{o:'meter', w:0.25, label:'Parking meter', ground:true},
  'potted plant': {o:'planter', w:0.5, label:'Planter', ground:true},
  // back/front widths: from the road, cars are seen from behind (same way) or head-on (other side)
  'car':       {agent:'car', ground:true, label:'Car', rear:1.85},
  'truck':     {agent:'truck', ground:true, label:'Truck', rear:2.3},
  'bus':       {agent:'bus', ground:true, label:'Bus', rear:2.55},
  'person':    {agent:'person', ground:true, label:'Person'},
  'bicycle':   {agent:'bike', ground:true, label:'Bike'},
  'motorcycle':{agent:'bike', ground:true, label:'Motorcycle'},
};
const LUT = new Uint8ClampedArray(256*4);
for (let i=0;i<150;i++){const c=CLASSES[i]; if(c){LUT[i*4]=c.col[0];LUT[i*4+1]=c.col[1];LUT[i*4+2]=c.col[2];LUT[i*4+3]=c.kind==='skip'?0:c.kind==='veh'?90:150;}}

const V = {CLASSES, DET, M, seg:null, det:null, segIn:'pixel_values', segOk:false, detOk:false};
const cv = document.createElement('canvas'); cv.width=cv.height=S;
let IW = S, IH = S;   // actual model input (not square: keeps the picture's real shape)
const cx = cv.getContext('2d', {willReadFrequently:true});
let input = new Float32Array(3*S*S);
// Smaller frames run faster: 384 px is about twice as fast as 512 px.
V.setSize = (n) => { if (n===S) return; S = n; prevIn = null; };
V.size = () => S;
// Speed tuning: picture size steps. The app moves up/down these to hit a target time per frame on this phone.
const STEPS = [192, 224, 256, 288, 320, 352, 384, 448, 512];
let tuneAcc = 0, tuneN = 0;
V.tune = (ms, target, min=288) => {
  tuneAcc += ms; tuneN++; if (tuneN < 4) return;
  const avg = tuneAcc/tuneN; tuneAcc = 0; tuneN = 0;
  let i = STEPS.indexOf(S); if (i < 0) i = STEPS.findIndex(v => v >= S);
  if (avg > target*1.25 && i > 0 && STEPS[i-1] >= min) V.setSize(STEPS[i-1]);   // never below the quality floor
  else if (avg < target*0.6 && i < STEPS.length-1) V.setSize(STEPS[i+1]);
};
const MEAN=[0.485,0.456,0.406], STD=[0.229,0.224,0.225];
V.MODEL_VER = 'v1';

// Model files are kept in the phone's cache after the first download, so later start-ups skip the network.
// (Bump V.MODEL_VER when a model file changes.)
async function cachedFetch(url){
  let cache = null; try { cache = await caches.open('sm-models-' + (V.MODEL_VER || 'v1')); } catch(e){}
  const hit = cache && await cache.match(url).catch(()=>null); if (hit) return hit;
  const r = await fetch(url); if (r.ok && cache) try { await cache.put(url, r.clone()); } catch(e){}
  return r;
}
async function fetchProgress(url, onBytes){
  const r = await cachedFetch(url); if(!r.ok) throw new Error(url+' '+r.status);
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
let wid = 0; const pend = new Map(), dpend = new Map();
// Every ONNX model lives in one shared worker (ai-worker.js), so the engine is in memory once. Without a graphics
// chip to run on, the slow ones (signs, reading) get a second worker, so the lane lines never wait for them.
const HUB = {};
const gpuP = Promise.resolve(false);   // see ai-worker.js: having a graphics chip is not the same as the engine being able to use it
V.modelWorker = (base, kind) => {
  const w = {onmessage: null, onerror: null, dead: false, q: [], real: null,
    postMessage(m, tr){ if (w.dead) return; if (w.real) w.real.postMessage({kind, m, g: w.g}, tr || []); else w.q.push([m, tr]); },
    terminate(){ w.dead = true; } };
  gpuP.then(g => { const k = kind === 'op' ? 'op' : g || !(kind === 'sl' || kind === 'ocr') ? 'main' : 'slow';
    let h = HUB[k]; if (!h){ h = HUB[k] = {w: new Worker(base + 'ai-worker.js'), kinds: {}};
      h.w.onmessage = ev => { const t = h.kinds[ev.data.kind]; if (t && !t.dead && t.onmessage) t.onmessage({data: ev.data.m}); };
      h.w.onerror = e => { for (const t of Object.values(h.kinds)) t.onerror && t.onerror(e); }; }
    h.kinds[kind] = w; w.g = g; w.real = h.w; for (const [m, tr] of w.q) w.postMessage(m, tr); w.q = [];
  }).catch(e => w.onerror && w.onerror(e));
  return w;
};
function startWorker(base, buf){
  return new Promise((res, rej) => {
    const w = V.modelWorker(base, 'seg');
    const to = setTimeout(()=>rej(new Error('worker timeout')), 60000);
    w.onmessage = (ev) => { const m = ev.data;
      if (m.type==='ready'){ clearTimeout(to); V.worker = w; V.backend = m.backend; res(); }
      else if (m.type==='result'){ pend.get(m.id)?.res(m); pend.delete(m.id); }
      else if (m.type==='error'){ if (m.id==null){ clearTimeout(to); rej(new Error(m.message)); } else { pend.get(m.id)?.rej(new Error(m.message)); pend.delete(m.id); } } };
    w.onerror = (e) => { clearTimeout(to); rej(e); };
    w.postMessage({type:'init', base, buf, ver: V.MODEL_VER}, [buf]);
  });
}

V.load = async (report) => {
  const base = new URL('.', location.href).href;
  let segB=0, wasmNote='';
  const say=()=>report(`Loading scene AI… ${(segB/1e6).toFixed(1)} of 4.4 MB${wasmNote}`, Math.min(0.6, segB/4.4e6*0.6));
  try {
    let buf;
    try { buf = await fetchProgress(base+'models/seg/model.onnx', n=>{segB=n;say();}); }
    catch(e){ report('Loading scene AI (packed)…'); await loadScript(base+'models/packed/seg.js'); buf = b64(PACKED.seg); PACKED.seg=null; }
    wasmNote=' (starting engine)'; say();
    try { await startWorker(base, buf.slice(0)); }
    catch(e){ console.warn('worker failed, using main thread', e); V.worker = null;
      if (typeof ort === 'undefined') await loadScript(base+'lib/ort.wasm.min.js'); ort.env.wasm.wasmPaths = base+'lib/'; ort.env.wasm.numThreads = 1;
      V.seg = await ort.InferenceSession.create(buf, {executionProviders:['wasm'], graphOptimizationLevel:'all'});
      V.segIn = V.seg.inputNames[0]; V.backend = 'cpu'; }
    V.segOk = true;
  } catch(e){ console.error(e); V.segErr = String(e && e.message || e).slice(0,160); report('Scene AI failed to load: '+V.segErr); }
  V.detReady = (async () => { try {
    report('Loading object AI…', 0.75);
    V.detWorker = await new Promise((res) => {
      let w; try { w = new Worker(base+'det-worker.js'); } catch(e){ return res(null); }
      const to = setTimeout(()=>{ w.terminate(); res(null); }, 90000);
      w.onmessage = ev => { const m = ev.data;
        if (m.type==='ready'){ clearTimeout(to); res(w); }
        else if (m.type==='error' && m.id==null){ clearTimeout(to); w.terminate(); res(null); }
        else if (m.type==='result'){ dpend.get(m.id)?.(m.r); dpend.delete(m.id); }
        else if (m.type==='error'){ dpend.get(m.id)?.([]); dpend.delete(m.id); } };
      w.onerror = () => { clearTimeout(to); res(null); };
      w.postMessage({type:'init', base});
    });
    if (V.detWorker){ V.detOk = true; report(V.segOk ? 'AI ready' : 'Scene AI unavailable'); return; }
    if (typeof tf === 'undefined'){ await loadScript(base+'lib/tf.min.js'); await loadScript(base+'lib/coco-ssd.min.js'); }   // only when the worker can't run it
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
  })();
};

// ---------- Lane AI (TwinLiteNet): lane paint + drivable road, in its own worker ----------
// It was trained on dashcams with the road filling the lower half, so it is fed a 16:9 crop of the road. Which
// crop is found automatically (any vehicle, any dash, any mount): a few framings are tried and the one where it
// sees the most road wins, re-checked now and then.
let lid = 0; const lpend = new Map();
const lcv = document.createElement('canvas'); lcv.width = 640; lcv.height = 360; const lcx = lcv.getContext('2d', {willReadFrequently:true});
V.laneAI = null; V.laneAIok = false;
V.loadLane = async (base) => {
  try {
    const buf = await (await cachedFetch(base+'models/lane/twinlite.onnx')).arrayBuffer();
    V.laneWorker = await new Promise((res, rej) => {
      const w = V.modelWorker(base, 'lane'); const to = setTimeout(()=>rej(new Error('lane worker timeout')), 90000);
      w.onmessage = ev => { const m = ev.data;
        if (m.type==='ready'){ clearTimeout(to); V.laneBackend = m.backend; res(w); }
        else if (m.type==='result'){ lpend.get(m.id)?.res(m); lpend.delete(m.id); }
        else if (m.type==='error'){ if (m.id==null){ clearTimeout(to); rej(new Error(m.message)); } else { lpend.get(m.id)?.rej(new Error(m.message)); lpend.delete(m.id); } } };
      w.onerror = e => { clearTimeout(to); rej(e); };
      w.postMessage({type:'init', base, buf}, [buf]);
    });
    V.laneAIok = true;
  } catch(e){ console.warn('lane AI unavailable', e); V.laneAIok = false; }
};
V.resetLaneAI = () => { V.laneAI = null; };
// Two fixed views every time, results combined: a wide one (whole width, horizon a third of the way down: the near
// road by the hood) and a tight one (55% width, horizon 42% down: the far road, where lines are small).
// No framing choice to get wrong, so it holds for any vehicle, dash or mount.
const VIEWS = [{f:1.0, hz:0.30}, {f:0.55, hz:0.42}];
function viewCrop(V0, cam, pose){
  const vw = cam.vw, vh = cam.vh; let w = vw*V0.f, h = w*9/16; if (h > vh){ h = vh; w = h*16/9; }
  const hv = V.horizonV(cam, pose), cu = V.vpU != null ? V.vpU : vw/2;
  return {x: Math.max(0, Math.min(vw - w, cu - w/2)), y: Math.max(0, Math.min(vh - h, hv - h*V0.hz)), w, h};
}
V.runLaneAI = async (src, cam, pose) => {
  if (!V.laneWorker) return null;
  const views = [], t0 = performance.now(), vt = V.vidT();
  for (const V0 of VIEWS){
    const c = viewCrop(V0, cam, pose);
    lcx.drawImage(src, c.x, c.y, c.w, c.h, 0, 0, 640, 360);
    const px = lcx.getImageData(0, 0, 640, 360).data.buffer.slice(0), id = ++lid;
    const r = await new Promise((res, rej) => { lpend.set(id, {res, rej}); V.laneWorker.postMessage({type:'run', id, px}, [px]); });
    views.push({ll: r.ll, da: r.da, crop: c});
  }
  V.laneAI = {vt, views, t: performance.now(), ms: performance.now() - t0, crop: views[0].crop};
  return V.laneAI;
};
// ---------- EgoLanes (Autoware VisionPilot): the main lane-line model, in its own worker ----------
// Scored best on the user's own drive pictures (finds 39% of hand-drawn lines with 72% of its marks real, vs 20%/54%
// for TwinLiteNet; best at night). Slower, so it runs on its own loop and TwinLiteNet covers until it is ready.
// It sees the same wide 16:9 view, squeezed to 640x320 (it was trained on whole frames squeezed to 2:1).
let eid = 0; const epend = new Map();
const ecv = document.createElement('canvas'); ecv.width = 640; ecv.height = 320; const ecx = ecv.getContext('2d', {willReadFrequently:true});
V.egoAI = null; V.egoSlim = true; V.egoOk = false; V.egoBytes = 0;
V.loadEgo = (base) => new Promise((res) => {
  let w; try { w = V.modelWorker(base, 'ego'); } catch(e){ return res(false); }
  const to = setTimeout(()=>{ w.terminate(); res(false); }, 300000);
  w.onmessage = ev => { const m = ev.data;
    if (m.type==='progress') V.egoBytes = m.n;
    else if (m.type==='ready'){ clearTimeout(to); V.egoWorker = w; V.egoBackend = m.backend; V.egoOk = true; res(true); }
    else if (m.type==='result'){ epend.get(m.id)?.res(m); epend.delete(m.id); }
    else if (m.type==='error'){ if (m.id==null){ clearTimeout(to); console.warn('EgoLanes unavailable', m.message); w.terminate(); res(false); } else { epend.get(m.id)?.rej(new Error(m.message)); epend.delete(m.id); } } };
  w.onerror = e => { clearTimeout(to); console.warn('EgoLanes worker', e); res(false); };
  w.postMessage({type:'init', base, ver: V.MODEL_VER, slim: V.egoSlim});
});
V.runEgo = async (src, cam, pose) => {
  if (!V.egoWorker) return null;
  const c = viewCrop(VIEWS[0], cam, pose), vt = V.vidT();
  ecx.drawImage(src, c.x, c.y, c.w, c.h, 0, 0, 640, 320);
  const px = ecx.getImageData(0, 0, 640, 320).data.buffer.slice(0), id = ++eid;
  const r = await new Promise((res, rej) => { epend.set(id, {res, rej}); V.egoWorker.postMessage({type:'run', id, px}, [px]); });
  V.egoAI = {maps: r.maps, crop: c, t: performance.now(), vt, ms: r.ms};
  return V.egoAI;
};
// ---------- Signs and traffic lights (tinylens D-FINE base): boxes every sign and signal head above the road ----------
let sid = 0; const spend = new Map();
const scv = document.createElement('canvas'); scv.width = 640; scv.height = 640; const scx = scv.getContext('2d', {willReadFrequently:true});
V.slAI = null; V.slOk = false; V.slBytes = 0;
V.loadSL = (base) => new Promise((res) => {
  let w; try { w = V.modelWorker(base, 'sl'); } catch(e){ return res(false); }
  const to = setTimeout(()=>{ w.terminate(); res(false); }, 300000);
  w.onmessage = ev => { const m = ev.data;
    if (m.type==='progress') V.slBytes = m.n;
    else if (m.type==='ready'){ clearTimeout(to); V.slWorker = w; V.slBackend = m.backend; V.slOk = true; res(true); }
    else if (m.type==='result'){ spend.get(m.id)?.res(m); spend.delete(m.id); }
    else if (m.type==='error'){ if (m.id==null){ clearTimeout(to); console.warn('sign model unavailable', m.message); w.terminate(); res(false); } else { spend.get(m.id)?.rej(new Error(m.message)); spend.delete(m.id); } } };
  w.onerror = e => { clearTimeout(to); console.warn('sign worker', e); res(false); };
  w.postMessage({type:'init', base, ver: V.MODEL_VER});
});
// The picture above the road (signs and signals stand higher than the camera) cut into square-ish tiles,
// each squeezed to 640x640: a wide band in two overlapping halves, a tall one without the empty sky at the top.
V.slTiles = (cam, pose) => {
  const bot = Math.min(cam.vh, Math.max(cam.vh*0.25, V.horizonV(cam, pose) + 0.08*cam.vh));
  const top = Math.max(0, bot - cam.vw*1.25), Hb = bot - top;
  const n = cam.vw/Hb > 1.45 ? 2 : 1;   // three narrower tiles tested worse: the finder wants some scene around each sign
  if (n === 1) return [{x:0, y:top, w:cam.vw, h:Hb}];
  const tw = Math.min(cam.vw, Math.max(Hb*1.2, cam.vw/n*1.15)), T = [];
  for (let i=0;i<n;i++) T.push({x: i*(cam.vw-tw)/(n-1), y:top, w:tw, h:Hb});
  return T;
};
V.runSL = async (src, cam, pose) => {
  if (!V.slWorker) return null;
  const t0 = performance.now(), all = [];
  for (const T of V.slTiles(cam, pose)){
    scx.drawImage(src, T.x, T.y, T.w, T.h, 0, 0, 640, 640);
    const px = scx.getImageData(0, 0, 640, 640).data.buffer.slice(0), id = ++sid;
    const r = await new Promise((res, rej) => { spend.set(id, {res, rej}); V.slWorker.postMessage({type:'run', id, px, thr: 0.3}, [px]); });
    const kx = T.w/640, ky = T.h/640;
    for (const d of r.dets){ const b = {o: d.c ? 'tlight' : 'sign', s: d.s, x: T.x + d.x0*kx, y: T.y + d.y0*ky, w: (d.x1-d.x0)*kx, h: (d.y1-d.y0)*ky};
      // the same thing seen in both halves: keep the better one
      const dup = all.find(a => a.o === b.o && Math.max(0, Math.min(a.x+a.w, b.x+b.w) - Math.max(a.x, b.x))*Math.max(0, Math.min(a.y+a.h, b.y+b.h) - Math.max(a.y, b.y)) > 0.4*Math.min(a.w*a.h, b.w*b.h));
      if (dup){ if (b.s > dup.s) Object.assign(dup, b); } else all.push(b); }
  }
  V.slAI = {dets: all, t: performance.now(), ms: performance.now() - t0};
  return V.slAI;
};
// ---------- openpilot (comma.ai): second opinion for curbs (road edges) and real-metre line positions ----------
let oid = 0; const opend = new Map();
const ocv = document.createElement('canvas'); const ocx = ocv.getContext('2d', {willReadFrequently:true});
V.opAI = null; V.opOk = false;
V.loadOp = (base) => new Promise((res) => {
  let w; try { w = V.modelWorker(base, 'op'); } catch(e){ return res(false); }
  const to = setTimeout(()=>{ w.terminate(); res(false); }, 300000);
  w.onmessage = ev => { const m = ev.data;
    if (m.type==='ready'){ clearTimeout(to); V.opWorker = w; V.opBackend = m.backend; V.opOk = true; res(true); }
    else if (m.type==='result'){ opend.get(m.id)?.res(m); opend.delete(m.id); }
    else if (m.type==='error'){ if (m.id==null){ clearTimeout(to); console.warn('openpilot unavailable', m.message); w.terminate(); res(false); } else { opend.get(m.id)?.rej(new Error(m.message)); opend.delete(m.id); } } };
  w.onerror = e => { clearTimeout(to); console.warn('openpilot worker', e); res(false); };
  w.postMessage({type:'init', base, ver: V.MODEL_VER});
});
V.resetOp = () => { V.opAI = null; V.opWorker?.postMessage({type:'reset'}); };
V.runOp = async (src, cam, pose) => {
  if (!V.opWorker) return null;
  const k = Math.min(1, 960/Math.max(cam.vw, cam.vh)), W = Math.round(cam.vw*k), H = Math.round(cam.vh*k);
  if (ocv.width !== W || ocv.height !== H){ ocv.width = W; ocv.height = H; }
  ocx.drawImage(src, 0, 0, W, H);
  const px = ocx.getImageData(0, 0, W, H).data.buffer.slice(0), id = ++oid;
  const r = await new Promise((res, rej) => { opend.set(id, {res, rej}); V.opWorker.postMessage({type:'run', id, px, W, H, f: cam.f*k, pitch: pose.pitch, yaw: pose.yaw||0, roll: pose.roll||0}, [px]); });
  V.opAI = {lanes: r.lanes, edges: r.edges, t: performance.now(), ms: r.ms};
  return V.opAI;
};
// openpilot's road edge closest to a line at fwd metres: {d: metres off, std} or null
V.opEdgeNear = (right, fwd) => { const O = V.opAI; if (!O || performance.now() - O.t > 1500) return null; let best = null;
  for (const E of O.edges){ const P = E.pts; let i = 1; while (i < P.length - 1 && P[i][0] < fwd) i++;
    const a = P[i-1], b = P[i], t = (fwd - a[0])/Math.max(1e-6, b[0] - a[0]), y = a[1] + (b[1]-a[1])*t, sd = a[3] + (b[3]-a[3])*t;
    const d = Math.abs(y - right); if (!best || d < best.d) best = {d, std: sd}; }
  return best; };
const EGO_FRESH = 1200;
// How old is a lane model's look? Live: by the clock. On a recorded video the picture waits while it is worked on, so
// age goes by the video's own time (a slow phone would otherwise call the look at this very frame out of date).
V.vidT = () => null;   // the app gives the video's time here while one is playing
const lookFresh = (A, ms, now=performance.now()) => { if (!A) return false; const t = V.vidT();
  return t != null && A.vt != null ? Math.abs(t - A.vt)*1000 < ms*0.5 : now - A.t < ms; };
const egoFresh = () => lookFresh(V.egoAI, EGO_FRESH);
// is any lane model's look at the road fresh?
V.laneFresh = (now=performance.now()) => (V.useEgo !== false && lookFresh(V.egoAI, EGO_FRESH, now)) || lookFresh(V.laneAI, 1500, now);
// EgoLanes' three maps at a picture point: [left of my lane, right of my lane, other lines] (0..255), or null
V.egoAt = (u, v, rad=0) => { if (!egoFresh()) return null; const E = V.egoAI, c = E.crop;
  const x = Math.floor((u - c.x)/c.w*160), y = Math.floor((v - c.y)/c.h*80); if (x < 0 || y < 0 || x >= 160 || y >= 80) return null;
  const o = [0,0,0], M = 12800;
  for (let dy=-rad; dy<=rad; dy++){ const yy = y+dy; if (yy<0||yy>=80) continue; for (let dx=-rad; dx<=rad; dx++){ const xx = x+dx; if (xx<0||xx>=160) continue;
    const i = yy*160+xx; for (let k=0;k<3;k++) if (E.maps[k*M+i] > o[k]) o[k] = E.maps[k*M+i]; } }
  return o; };
// lane-paint probability (0..255) near a picture point, best over the views; -1 where no view has a fresh look at it.
// EgoLanes answers when it has a fresh look; TwinLiteNet otherwise.
const viewAt = (A, u, v) => { const out = []; for (const W of A.views){ const c = W.crop, x = Math.round((u - c.x)/c.w*640), y = Math.round((v - c.y)/c.h*360);
  if (x >= 0 && y >= 0 && x < 640 && y < 360) out.push([W, x, y]); } return out; };
V.lanePaint = (u, v, rad=2) => {
  if (V.useEgo !== false){ const e = V.egoAt(u, v, Math.ceil(rad/4)); if (e) return Math.max(e[0], e[1], e[2]); }
  const A = V.laneAI; if (!lookFresh(A, 1500)) return -1;
  const at = viewAt(A, u, v); if (!at.length) return -1;
  let m = 0;
  for (const [W, x, y] of at){ const r2 = rad;
    for (let dy=-r2; dy<=r2; dy++){ const yy = y+dy; if (yy<0||yy>=360) continue; for (let dx=-r2; dx<=r2; dx++){ const xx = x+dx; if (xx<0||xx>=640) continue; const q = W.ll[yy*640+xx]; if (q > m) m = q; } } }
  return m;
};
V.roadNear = (u, v, rad) => { const A = V.laneAI; if (!lookFresh(A, 1500)) return -1;
  const at = viewAt(A, u, v); if (!at.length) return -1; let m = 0;
  for (const [W, x, y] of at) for (let dy=-rad; dy<=rad; dy+=2){ const yy=y+dy; if (yy<0||yy>=360) continue; for (let dx=-rad; dx<=rad; dx+=2){ const xx=x+dx; if (xx<0||xx>=640) continue; const q = W.da[yy*640+xx]; if (q > m) m = q; } }
  return m; };
V.roadAI = (u, v) => { const A = V.laneAI; if (!lookFresh(A, 1500)) return -1;
  const at = viewAt(A, u, v); if (!at.length) return -1; let m = 0; for (const [W, x, y] of at) m = Math.max(m, W.da[y*640+x]); return m; };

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
// cutV: camera row where the dashboard starts across the whole width; rows below it are never sent to the AI.
V.segment = async (src, blend, cutV, square=false) => {
  const t0 = performance.now();
  const vw = src.videoWidth || src.width, vh = src.videoHeight || src.height;
  const keep = Math.round(Math.max(vh*0.45, Math.min(vh, cutV || vh)));
  // same number of pixels as an S×S square, but shaped like the part of the picture we keep (multiples of 32)
  const asp = vw/keep, px = S*S;
  const w = square ? S : Math.max(96, Math.round(Math.sqrt(px*asp)/32)*32), h = square ? S : Math.max(96, Math.round(px/w/32)*32);
  if (w !== IW || h !== IH){ IW = w; IH = h; prevIn = null; }
  if (cv.width!==w || cv.height!==h){ cv.width=w; cv.height=h; }
  if (V.night.on){ // night: denoise by passing through a half-size frame, smoothed back up
    if (!V._h){ V._h=document.createElement('canvas'); V._hg=V._h.getContext('2d'); }
    if (V._h.width!==w>>1 || V._h.height!==h>>1){ V._h.width=w>>1; V._h.height=h>>1; }
    V._hg.imageSmoothingQuality='high'; V._hg.drawImage(src,0,0,vw,keep,0,0,w>>1,h>>1);
    cx.imageSmoothingEnabled=true; cx.imageSmoothingQuality='high'; cx.drawImage(V._h,0,0,w,h);
  } else cx.drawImage(src, 0, 0, vw, keep, 0, 0, w, h);
  const im = cx.getImageData(0,0,w,h), d = im.data, N=w*h;
  const night = buildLut(d, N);
  if (night){
    for (let p=0;p<N*4;p+=4){ d[p]=lut[d[p]]; d[p+1]=lut[d[p+1]]; d[p+2]=lut[d[p+2]]; }
    if (blend && prevIn && prevIn.length===N*4){ for (let p=0;p<N*4;p+=4){ d[p]=(d[p]+prevIn[p])>>1; d[p+1]=(d[p+1]+prevIn[p+1])>>1; d[p+2]=(d[p+2]+prevIn[p+2])>>1; } }
    if (!prevIn) prevIn = new Uint8ClampedArray(N*4);
    prevIn.set(d); cx.putImageData(im,0,0);
  } else prevIn = null;
  // the AI only saw rows 0..keep: give back a full-frame mask, with the dashboard rows marked "unknown" (255)
  // brightness of the picture under each mask cell (same layout as the mask): lets walking tell the light
  // concrete sidewalk from dark asphalt, which the scene AI lumps together as "road" when you stand on it
  const cellLum = (MW, MH, FH) => { const Lm = new Uint8Array(MW*FH), bx = w/MW, by = h/MH;
    for (let y=0;y<MH;y++) for (let x=0;x<MW;x++){ let t=0, n=0;
      for (let yy=Math.floor(y*by); yy<Math.min(h, Math.floor((y+1)*by)); yy+=2) for (let xx=Math.floor(x*bx); xx<Math.min(w, Math.floor((x+1)*bx)); xx+=2){ const p=(yy*w+xx)*4; t += d[p]*0.3 + d[p+1]*0.59 + d[p+2]*0.11; n++; }
      Lm[y*MW+x] = n ? Math.round(t/n) : 0; }
    return Lm; };
  const full = (lab, MW, MH) => { const FH = Math.max(MH, Math.round(MH*vh/keep)), lum = cellLum(MW, MH, FH); if (FH===MH) return {lab, W:MW, H:MH, lum};
    const L = new Uint8Array(MW*FH).fill(255); L.set(lab); return {lab:L, W:MW, H:FH, lum}; };
  if (V.worker){
    const id = ++wid, px = d.buffer.slice(0);
    const r = await new Promise((res, rej) => { pend.set(id, {res, rej}); V.worker.postMessage({type:'run', id, px, w, h}, [px]); });
    return {...full(r.lab, r.W, r.H), ms: performance.now()-t0, night, inW:w, inH:h};
  }
  if (input.length !== 3*N) input = new Float32Array(3*N);
  for (let i=0,p=0;i<N;i++,p+=4){
    input[i]       =(d[p]/255-MEAN[0])/STD[0];
    input[i+N]     =(d[p+1]/255-MEAN[1])/STD[1];
    input[i+2*N]   =(d[p+2]/255-MEAN[2])/STD[2];
  }
  const out = await V.seg.run({[V.segIn]: new ort.Tensor('float32', input, [1,3,h,w])});
  const lg = out[V.seg.outputNames[0]];
  const [, C, H, W] = lg.dims, a = lg.data, HW=H*W;
  const lab = new Uint8Array(HW), best = new Float32Array(HW).fill(-1e9);
  for (let c=0;c<C;c++){const o=c*HW; for(let i=0;i<HW;i++){const v=a[o+i]; if(v>best[i]){best[i]=v;lab[i]=c;}}}
  return {...full(lab, W, H), ms: performance.now()-t0, night, inW:w, inH:h};
};

// Lane lines: thin bright stripes on the road, found row by row (a "top-hat" filter).
// Works day and night: at night painted lines reflect headlights and stand out even more.
// ---------- glare: windshield reflections, sun flare, headlight bloom ----------
// Two kinds: (1) blown-out white patches (sun on glass, oncoming headlights) and
// (2) "stuck" overlays: textured areas that do not change while the car moves
// (dashboard reflected in the windshield, the hood, the phone mount). Both are masked out.
const GW = 64, gcv = document.createElement('canvas'), ggx = gcv.getContext('2d', {willReadFrequently:true});
let gPrev = null, gStat = null, gEdge = null, gLum = null;
V.glare = {m:null, W:GW, H:0, frac:0, n:0};
V.findGlare = (src, cam, pose, moving) => {
  const GH = Math.max(8, Math.round(GW*cam.vh/cam.vw)), N = GW*GH;
  if (gcv.width!==GW || gcv.height!==GH){ gcv.width=GW; gcv.height=GH; gPrev=null; }
  ggx.drawImage(src, 0, 0, GW, GH);
  const d = ggx.getImageData(0,0,GW,GH).data, Y = new Float32Array(N), clip = new Uint8Array(N);
  for (let i=0;i<N;i++){ const r=d[i*4], g=d[i*4+1], b=d[i*4+2]; Y[i]=r*0.3+g*0.59+b*0.11; clip[i] = Math.min(r,g,b) >= 236 ? 1 : 0; }
  if (!gPrev || gPrev.length!==N){ gPrev = Y.slice(); gStat = new Float32Array(N).fill(20); gEdge = new Float32Array(N); gLum = Y.slice(); V.glare.n = 0; }
  // Stopped (at a light, in traffic)? Then the whole outside view is as still as the dash, and learning
  // "what stays still" would paint the road as dashboard. Check the upper part of the picture.
  if (moving && gPrev){ let inf = 0, still = 0;
    for (let y=0;y<Math.floor(GH*0.55);y++) for (let x=0;x<GW;x++){ const i=y*GW+x; if (gEdge[i] > 4 || gLum[i] > 28){ inf++; if (Math.abs(Y[i]-gPrev[i]) < 1.2) still++; } }
    V.glare.stopped = inf > 30 && still/inf > 0.75; if (V.glare.stopped) moving = false; }
  let ms = 0;
  for (let y=0;y<GH;y++) for (let x=0;x<GW;x++){
    const i=y*GW+x, e=(x<GW-1 ? Math.abs(Y[i]-Y[i+1]) : 0) + (y<GH-1 ? Math.abs(Y[i]-Y[i+GW]) : Math.abs(Y[i]-Y[i-GW]));
    gEdge[i] = gEdge[i]*0.9 + e*0.1; gLum[i] = gLum[i]*0.9 + Y[i]*0.1;
    if (moving){ gStat[i] = gStat[i]*0.85 + Math.abs(Y[i]-gPrev[i])*0.15; }
    ms += gStat[i];
  }
  ms /= N; gPrev = Y; if (moving) V.glare.n++; V.glare.ms = ms;
  // rows that barely change while driving (the dashboard / hood) — fraction per row
  const rs = V.glare.rowStatic = new Float32Array(GH);
  // per column: how far up from the bottom the picture stays frozen (dashboard edge, traced column by column)
  const ct = V.glare.colTop = new Float32Array(GW).fill(GH);
  if (V.glare.n > 12 && ms > 1.5){
    for (let y=0;y<GH;y++){ let c=0; for (let x=0;x<GW;x++) if (gStat[y*GW+x] < ms*0.3) c++; rs[y] = c/GW; }
    // Only cells with something in them (texture or light) can prove "frozen": pure black night areas
    // never change either, but that's darkness, not dashboard. Black cells neither extend nor break the run.
    for (let x=0;x<GW;x++){ let miss=0, top=GH, dark=0;
      for (let y=GH-1;y>GH*0.3;y--){ const i=y*GW+x, info = gEdge[i] > 4 || gLum[i] > 28;
        // a long black stretch ends the trace, except low in the picture: the dark steering-wheel/footwell area
        // under a glowing instrument cluster at night
        if (!info){ if (++dark > GH*0.15 && y < GH*0.6) break; continue; }
        dark = 0;
        if (gStat[i] < ms*0.3){ top=y; miss=0; } else if (++miss > 1) break; }
      ct[x] = top; }
  }
  // Daylight: the cab (dash, pillars, roof) is far darker than the road and sky outside. Trace, per column,
  // how far up from the bottom it stays dark (dash edge), and which columns are dark almost top to bottom (pillars).
  V.glare.darkTop = null; V.glare.darkPillar = null;
  if (V.glare.n > 8){
    const ref = []; for (let y=Math.floor(GH*0.3); y<Math.floor(GH*0.55); y++) for (let x=Math.floor(GW*0.3); x<Math.floor(GW*0.7); x++) ref.push(gLum[y*GW+x]);
    ref.sort((a,b)=>a-b); const roadL = ref[ref.length>>1];
    if (roadL > 60){
      const dark = i => gLum[i] < roadL*0.45, dt = V.glare.darkTop = new Float32Array(GW).fill(GH), dp = V.glare.darkPillar = new Uint8Array(GW);
      for (let x=0;x<GW;x++){ let top = GH, miss = 0;
        for (let y=GH-1; y>GH*0.3; y--){ if (dark(y*GW+x)){ top = y; miss = 0; } else if (++miss > 4) break; }   // gauges and screens are small bright gaps in the dark dash
        dt[x] = top;
        let c = 0; for (let y=0; y<Math.floor(GH*0.75); y++) if (dark(y*GW+x)) c++;
        dp[x] = c > GH*0.75*0.8 ? 1 : 0; }
    }
  }
  const m = new Uint8Array(N), hv = Math.max(0, (V.horizonV(cam, pose)/cam.vh)*GH + GH*0.08);
  for (let y=0;y<GH;y++) for (let x=0;x<GW;x++){
    const i=y*GW+x;
    if (clip[i]){ let c=0; for (let dy=-1;dy<=1;dy++) for (let dx=-1;dx<=1;dx++){ const xx=x+dx, yy=y+dy; if (xx>=0&&yy>=0&&xx<GW&&yy<GH) c+=clip[yy*GW+xx]; } if (c>=4) m[i]=1; }
    // stuck overlay: has texture, yet barely changes while everything else streams past
    if (!m[i] && (y>hv || y<GH*0.2) && V.glare.n>20 && ms>1.5 && gEdge[i]>9 && gStat[i] < ms*0.22) m[i]=2;
  }
  // grow blown-out patches a little to cover their halo
  const out = m.slice(); let bad=0, low=0;
  for (let y=0;y<GH;y++) for (let x=0;x<GW;x++){
    const i=y*GW+x;
    if (!out[i]) for (let dy=-1;dy<=1 && !out[i];dy++) for (let dx=-1;dx<=1;dx++){ const xx=x+dx, yy=y+dy; if (xx>=0&&yy>=0&&xx<GW&&yy<GH && m[yy*GW+xx]===1){ out[i]=1; break; } }
    if (y>hv){ low++; if (out[i]) bad++; }
  }
  V.glare.m = out; V.glare.H = GH; V.glare.frac = low ? bad/low : 0;
  return V.glare;
};
// Is camera pixel (u,v) inside glare?
V.dashV = 0;   // highest camera row of the dashboard/hood (for quick checks)
V.dashProf = null;   // per column (64 across): camera row where the dashboard starts; everything below is ignored
V.dashAt = (u, cam) => { const P = V.dashProf; if (!P) return V.dashV || Infinity; const x = Math.max(0, Math.min(P.length-1, Math.floor(u/cam.vw*P.length))); return P[x]; };
V.pillars = null;   // per column (64 across): true where a windshield pillar / phone mount blocks the view
V.inGlare = (u, v, cam) => { if (V.pillars && V.pillars[Math.max(0, Math.min(63, Math.floor(u/cam.vw*64)))]) return true; if (V.dashProf ? v >= V.dashAt(u, cam) : (V.dashV && v >= V.dashV)) return true; const G=V.glare; if (!G.m) return false; const x=Math.floor(u/cam.vw*G.W), y=Math.floor(v/cam.vh*G.H); return x>=0&&y>=0&&x<G.W&&y<G.H && G.m[y*G.W+x]>0; };
// Has this box of the picture stayed frozen while driving? (part of the car: the phone, a mount, the dash)
V.isFrozen = (u0, v0, u1, v1, cam) => {
  const G = V.glare; if (!gStat || !G.H || G.n < 20 || !(G.ms > 1.5)) return false;
  const x0 = Math.max(0, Math.floor(u0/cam.vw*GW)), x1 = Math.min(GW-1, Math.floor(u1/cam.vw*GW)), y0 = Math.max(0, Math.floor(v0/cam.vh*G.H)), y1 = Math.min(G.H-1, Math.floor(v1/cam.vh*G.H));
  let n = 0, f = 0; for (let y=y0;y<=y1;y++) for (let x=x0;x<=x1;x++){ n++; if (gStat[y*GW+x] < G.ms*0.3) f++; }
  return n > 0 && f/n > 0.6;
};
V.resetGlare = () => { gPrev = null; V.glare.m = null; V.glare.frac = 0; V.glare.n = 0; V.glare.rowStatic = null; };

// ---------- lane markings ----------
// Scan rows below the horizon for thin bright stripes on the road, sized for real paint (8–45 cm wide),
// brighter than the asphalt on both sides, not on cars, not in glare, and lined up with stripes in
// the rows above/below. Then the stripes are grouped into lane lines and fitted with smooth curves.
const LW = 320, lc = document.createElement('canvas'), lg2 = lc.getContext('2d', {willReadFrequently:true});
const ROAD = new Set([0]);   // Cityscapes road
// paint can never be on these (cars, people, sky, trees, buildings, grass, walls)
// Cars/people always rule paint out. Upright things (trees, poles, houses) only by day: at night the AI often
// calls the whole dark road "building", and the paint checks (continuity, perspective, parallel lines) are enough.
const NOT_ROAD = k => !!k && ((k.kind==='veh' && !V.vehFlood) || (k.kind==='obj' && !V.night.on));
// How yellow is a colour: how far blue falls below red+green, as a share of their brightness (grey/white ~0,
// yellow paint ~0.35-0.6). Paint is judged against the asphalt right beside it, so a light that tints everything
// (orange streetlights, sunset, headlights) tints both and cancels out.
const yScore = (r, g, b) => { const m = (r + g)/2; return m < 12 || r < g*0.6 || g < r*0.55 ? 0 : (m - b)/m; };
const pix = (d, LW, y, x) => { const q = (y*LW + x)*4; return [d[q], d[q+1], d[q+2]]; };
const yRel = (d, LW, y, x0, x1, k, r, g, b) => {   // stripe colour r,g,b over x0..x1; asphalt k px to each side
  const a = pix(d, LW, y, Math.max(0, x0 - k)), c = pix(d, LW, y, Math.min(LW-1, x1 + k));
  // near-black asphalt says little about the light: its colour is camera noise (often bluish), which made white paint look yellow
  // (warm light on the asphalt still counts in full: it tints the paint too)
  const tint = q => { const t = yScore(q[0], q[1], q[2]); return t < 0 ? t*Math.min(1, (q[0] + q[1])/120) : t; };
  return yScore(r, g, b) - (tint(a) + tint(c))/2; };
const isYel = (yr, r, g, b) => yr > 0.12 && Math.max(r, g) > 20;
V.lanes = (src, seg, cam, pose, maxD=30) => {
  const LH = Math.round(LW*cam.vh/cam.vw); if (lc.width!==LW||lc.height!==LH){ lc.width=LW; lc.height=LH; }
  lg2.drawImage(src, 0, 0, LW, LH);
  const d = lg2.getImageData(0,0,LW,LH).data, sc = cam.vw/LW, rows = [];
  const Y = new Float32Array(LW);
  const hv = Math.max(0, Math.floor(V.horizonV(cam,pose)/sc)+3), hvl = V.horizonV(cam,pose)/sc;
  const night = V.night.on;
  for (let y=hv; y<LH; y+=2){
    const g0 = V.toGround(LW/2*sc, y*sc, cam, pose, 80); if (!g0) continue;
    const mpp = g0.dist*sc/cam.f;                               // metres per scan pixel on this row
    // yellow paint is dim in plain brightness; lift it by its red+green strength
    for (let x=0;x<LW;x++){ const p=(y*LW+x)*4, r=d[p], gg=d[p+1], b=d[p+2]; Y[x]=Math.max(r*0.3+gg*0.59+b*0.11, (r+gg)*0.47 - b*0.15); }
    const k = Math.max(2, Math.min(18, Math.round(0.4/mpp)));
    const row = []; let run = 0, con = 0, cr = 0, cg = 0, cb = 0; const st = V._st || (V._st = {runs:0, width:0, glare:0, seg:0, veh:0});
    for (let x=k; x<LW-k; x++){
      const bg = Math.max(Y[x-k], Y[x+k]), T = Math.max(night?10:11, bg*(night?0.3:0.13));
      if (Y[x]-bg > T){ run++; con += Y[x]-bg; const q=(y*LW+x)*4; cr += d[q]; cg += d[q+1]; cb += d[q+2]; continue; }
      if (run>0){
        const wm = run*mpp, xc = x - (run>>1) - 1; st.runs++; if (!(wm >= 0.04 && wm <= 0.8)) st.width++;
        if (wm >= 0.04 && wm <= 0.8){
          const u = xc*sc, v = y*sc;
          let ok = !V.inGlare(u, v, cam); if (!ok) st.glare++;
          // clear paint by the lane AI outranks the scene AI (which at night calls the lit road ahead a "truck")
          const aiPaint = ok && V.laneFresh() ? V.lanePaint(u, v, 3) : -1;
          if (ok && seg && aiPaint < 140){
            const mx=Math.min(seg.W-1, Math.floor(u/cam.vw*seg.W)), my=Math.min(seg.H-1, Math.floor(v/cam.vh*seg.H));
            const l0 = seg.lab[my*seg.W+mx], l1 = seg.lab[my*seg.W+Math.max(0,mx-1)], l2 = seg.lab[my*seg.W+Math.min(seg.W-1,mx+1)];
            // walking: only real road (sidewalk seams aren't lanes). Driving: anything that isn't clearly not-road,
            // because the AI often labels the paint itself, or worn asphalt, as something else.
            ok = V.laneStrict ? (ROAD.has(l0) || ROAD.has(l1) || ROAD.has(l2)) : !(NOT_ROAD(CLASSES[l0]) && NOT_ROAD(CLASSES[l1]) && NOT_ROAD(CLASSES[l2]));
            if (!ok) st.seg++;
            if (ok && V.nearVeh(seg.lab, seg.W, seg.H, mx, my, 1)) ok = false;
          }
          // the lane AI decides where it has a fresh view: no paint there = not a line; outside its view (pillars, dash, sky) = not a line either
          // (on dark roads it's unsure of faint paint, so a stripe on what it sees as road is still kept)
          if (ok && self.__laiVeto !== false && aiPaint >= 0){ const lp = aiPaint; if (lp < 60 && V.roadNear(u, v, 6) < 60){ ok = false; st.ai = (st.ai||0) + 1; } }
          if (ok){
            const r = cr/run, gg = cg/run, b = cb/run;   // the stripe's average colour
            const gp = V.toGround(u, v, cam, pose, maxD);
            const yr = yRel(d, LW, y, x - run, x - 1, k, r, gg, b);
            if (gp) row.push({x:xc, y, u, v, gp, yr, yellow: isYel(yr, r, gg, b), k, ri: rows.length, con: con/run, c: [r|0, gg|0, b|0]});
          }
        }
      }
      run = 0; con = 0; cr = cg = cb = 0;
    }
    // paint the lane AI sees on this row that the brightness scan missed (faint, worn, or in headlight glare)
    if (V.laneFresh()){
      let run = 0, x0 = 0;
      for (let x=0; x<=LW; x++){
        const on = x < LW && V.lanePaint(x*sc, y*sc, 0) >= 128;
        if (on){ if (!run) x0 = x; run++; continue; }
        if (run){ const xc = x0 + (run>>1), wm = run*mpp, u = xc*sc, v = y*sc;
          // walking: paint only counts on the road itself (the lane AI also likes sidewalk seams and edges)
          const onRoad = !V.laneStrict || !seg || (() => { const mx=Math.min(seg.W-1, Math.floor(u/cam.vw*seg.W)), my=Math.min(seg.H-1, Math.floor(v/cam.vh*seg.H)); return ROAD.has(seg.lab[my*seg.W+mx]); })();
          if (onRoad && wm <= 1.0 && !row.some(o => Math.abs(o.x - xc) <= Math.max(3, run)) && !V.inGlare(u, v, cam)){
            const gp = V.toGround(u, v, cam, pose, maxD);
            if (gp){ let r=0, gg=0, b=0, n=0; for (let xx=Math.max(0,x0); xx<x0+run; xx++){ const q=(y*LW+xx)*4; r+=d[q]; gg+=d[q+1]; b+=d[q+2]; n++; } r/=n; gg/=n; b/=n;
              const bg = Math.max(Y[Math.max(0, x0-4)], Y[Math.min(LW-1, x0+run+3)]);
              const yr = yRel(d, LW, y, x0, x0 + run - 1, 4, r, gg, b);
              row.push({x:xc, y, u, v, gp, ai:true, yr, yellow: isYel(yr, r, gg, b), k: Math.max(2, run), ri: rows.length, con: Math.max(4, Y[xc]-bg), raw: Y[xc]-bg, c: [r|0, gg|0, b|0]}); } }
          run = 0; }
      }
    }
    rows.push(row);
  }
  V.laneStats = {raw: rows.reduce((n,r)=>n+r.length,0)};
  // Night signal lamps: small, intensely coloured red or green spots clearly above the horizon (tail lights
  // are lower than the camera, so they sit below it). Green is unmistakable at night; red is only kept when
  // it isn't one of a row of lamps (truck clearance lights come in rows of three).
  V.lampDots = [];
  if (night && V.lampScan){
    const top = Math.min(LH, Math.max(0, Math.floor(hvl + cam.f*Math.tan(2.5*Math.PI/180)/sc))), cand = [];
    for (let y=2; y<top; y++) for (let x=1; x<LW-1; x++){
      const p=(y*LW+x)*4, r=d[p], gg=d[p+1], b=d[p+2], mx=Math.max(r,gg,b), mn=Math.min(r,gg,b);
      if (mx < 120 || mx - mn < 60) continue;
      // only green for now: streetlights are yellow-orange and plenty of shops, beacons and tail lights are red
      const col = gg >= r*1.25 && gg >= b*0.8 && gg - r > 50 ? 'green' : null;
      if (!col) continue;
      // a local peak: brighter than its 4 neighbours (one hit per lamp)
      const L = (q) => Math.max(d[q], d[q+1], d[q+2]);
      if (mx < L(p-4) || mx < L(p+4) || mx < L(p-LW*4) || mx < L(p+LW*4)) continue;
      cand.push({x, y, col, mx});
    }
    for (const c of cand){
      if (cand.filter(o => o !== c && o.col === c.col && Math.abs(o.y - c.y) <= 2 && Math.abs(o.x - c.x) <= 10).length >= 1 && c.col !== 'green') continue;
      if (cand.filter(o => o !== c && Math.abs(o.x - c.x) <= 3 && Math.abs(o.y - c.y) <= 3).length) { if (cand.some(o => o !== c && Math.abs(o.x - c.x) <= 3 && Math.abs(o.y - c.y) <= 3 && o.mx > c.mx)) continue; }
      V.lampDots.push({u: c.x*sc, v: c.y*sc, col: c.col});
    }
    if (V.lampDots.length > 6) V.lampDots.length = 0;   // a whole field of coloured lights: a town's signs, not signals
  }
  // Calibration scan: bright thin stripes found in picture terms only (no road geometry), from high in the
  // picture down to where the main scan starts. Used to find the horizon point when the camera's tilt is
  // still unknown (a wrong guess hides the far paint from the main scan above).
  V.calDots = [];
  if (V.calScan){
    for (let y=Math.floor(LH*0.12); y<Math.min(LH, hv+Math.round(LH*0.25)); y+=2){
      for (let x=0;x<LW;x++){ const p=(y*LW+x)*4, r=d[p], gg=d[p+1], b=d[p+2]; Y[x]=Math.max(r*0.3+gg*0.59+b*0.11, (r+gg)*0.47 - b*0.15); }
      let run = 0;
      for (let x=5; x<LW-5; x++){
        const bg = Math.max(Y[x-5], Y[x+5]);
        if (Y[x]-bg > Math.max(12, bg*0.18)){ run++; continue; }
        if (run>0 && run<=6){ const u = (x-(run>>1)-1)*sc, v = y*sc; if (!V.inGlare(u, v, cam) && v < V.dashAt(u, cam) - 4) V.calDots.push({u, v}); }
        run = 0;
      }
    }
  }
  // keep only stripes that continue into a neighbouring row (paint is a line, noise is a speck)
  const out = [];
  for (let i=0;i<rows.length;i++) for (const a of rows[i]){
    let ok = false;
    // lines on the road all head toward the horizon point, so in the next row a line has moved sideways
    // in proportion to how far it is from the centre (steep for lines off to the side)
    for (const j of [i-1, i+1, i-2, i+2]){ const R = rows[j]; if (!R || !R.length) continue;
      const yj = R[0].y, ex = LW/2 + (a.x - LW/2)*(yj - hvl)/Math.max(1, a.y - hvl);
      for (const b of R) if (Math.abs(b.x-ex) <= Math.max(4, a.k, Math.abs(ex-a.x)*0.5)) { ok = true; break; } if (ok) break; }
    if (ok) out.push(a);
  }
  V.laneStats.kept = out.length;
  return out;
};

// Group stripe points into lane lines (in ground metres: right of camera vs. ahead),
// fit each with right = a + b·ahead + c·ahead², and smooth them over time so they don't flicker.
let prevLanes = [], prevT = 0, prevHd = null, prevMt = null;
V.fitLanes = (dots, now=performance.now(), cam=null, pose=null) => {
  // smoothing is by time, not by update count, so running faster doesn't make lines jumpier
  const dt = Math.min(0.5, Math.max(0.005, (now - (prevT||now-140))/1000)); prevT = now;
  const kPos = 1 - Math.exp(-dt/0.18), kDash = 1 - Math.exp(-dt/0.55);
  const fresh = [], DROP = V.laneDrop || (V.laneDrop = {short:0, vp:0, par:0, curve:0, faint:0, inner:0});
  if (dots.length >= 4){
    // 1. find the road direction: the angle that makes the points line up into the sharpest columns
    let best = {s:-1, th:0};
    for (let th=-0.45; th<=0.45; th+=0.02){
      const t = Math.tan(th), H = new Map(); let s = 0;
      // dots right in front of the hood count less: that's where reflections and the hood's own edges show up
      for (const p of dots){ const k = Math.round((p.gp.right - p.gp.fwd*t)/0.25); const v=(H.get(k)||0)+(p.gp.fwd < 6.5 ? 0.35 : 1); H.set(k, v); }
      for (const v of H.values()) s += v*v;
      if (s > best.s) best = {s, th, H};
    }
    const t = Math.tan(best.th), H = best.H, used = new Set();
    // 2. columns with enough points are lane lines (at least 1.2 m apart)
    // smooth over neighbouring bins: a dashed or slightly curved line spreads over a few of them
    const sm = new Map(); for (const k of H.keys()) for (const j of [k-1,k,k+1]) if (!sm.has(j)) sm.set(j, (H.get(j-1)||0)*0.6 + (H.get(j)||0) + (H.get(j+1)||0)*0.6);
    const peaks = [...sm.entries()].filter(([,v])=>v>=4).sort((a,b)=>b[1]-a[1]);
    for (const [k] of peaks){
      if ([...used].some(u => Math.abs(u-k) < 9)) continue;   // real lane lines are ≥2.2 m apart (a double yellow counts as one)
      used.add(k);
      const pts = dots.filter(p => Math.abs((p.gp.right - p.gp.fwd*t) - k*0.25) < 0.45);
      if (pts.length < 4) continue;
      // 3. least squares fit (curve only when the line is long enough to show one)
      let f0=1e9, f1=-1e9; for (const p of pts){ f0=Math.min(f0,p.gp.fwd); f1=Math.max(f1,p.gp.fwd); }
      if (f1 - f0 < 2.5){ DROP.short++; continue; }                     // a lane line runs along the road, not a speck or a crosswalk bar
      const quad = f1 - f0 > 14 && pts.length >= 10;
      const fit = lsq(pts.map(p=>p.gp.fwd), pts.map(p=>p.gp.right), quad ? 2 : 1);
      if (!fit) continue;
      // dashed or solid: how much of its length is actually painted
      // Dashed or solid: walk along the line and find where the paint really stops. A gap only counts when
      // the scan looked at those rows (≥2 scan rows with no paint) and it's a real distance (>1.5 m), close
      // enough (<24 m) that a solid line would certainly have shown there. The painted pieces are kept to draw.
      // The lane AI draws straight through the gaps of a dashed line. Its points only count as paint where the picture is
      // really brighter there, compared with the rest of this same line (so a worn solid line stays solid).
      const cs = pts.filter(p => !p.ai).map(p => p.con||0).sort((a,b)=>a-b), cm = cs.length >= 3 ? cs[cs.length>>1]*0.3 : 0;
      const real = cm ? pts.filter(p => !p.ai || (p.raw ?? 0) >= cm) : pts;
      const sorted = (real.length >= 3 ? real : pts).slice().sort((a,b)=>a.gp.fwd-b.gp.fwd), paint = [];
      let s0 = sorted[0].gp.fwd, pf = s0, pr = sorted[0].ri, gaps = 0;
      for (let i=1;i<sorted.length;i++){
        const q = sorted[i], gap = q.gp.fwd - pf, missing = Math.abs(pr - q.ri) - 1;
        if (gap > 1.5 && gap < 14 && missing >= 2 && pf < 18){ paint.push([s0, pf]); s0 = q.gp.fwd; gaps++; }
        pf = q.gp.fwd; pr = q.ri;
      }
      paint.push([s0, pf]);
      const yrs = pts.map(p => p.yr || 0).sort((a,b)=>a-b), yv = yrs[yrs.length>>1];
      const yellow = yv > (fit[0] < 0 ? 0.08 : 0.25) && pts.filter(p=>p.yellow).length > pts.length*0.3;
      // A double yellow is two stripes 10-30 cm apart. Rows close enough to split them show two dots side by side;
      // which stripe is broken (a passing zone) shows as one side having far fewer rows with paint.
      let dbl = null;
      if (yellow){
        const fitAt = f => fit[0] + fit[1]*f + (fit[2]||0)*f*f, rows = new Map();
        const own = pts.filter(p => !p.ai);   // the stripes themselves, not the lane AI's one broad mark over both
        for (const p of own.length >= 8 ? own : pts){ if (!rows.has(p.ri)) rows.set(p.ri, []); rows.get(p.ri).push(p.gp.right - fitAt(p.gp.fwd)); }
        const seps = [], mids = [];
        for (const r of rows.values()) if (r.length >= 2){ const lo = Math.min(...r), hi = Math.max(...r), d = hi - lo; if (d > 0.1 && d < 0.6){ seps.push(d); mids.push((lo+hi)/2); } }
        // only rows near enough for the scan to tell two stripes apart get a say (farther off, any double melts into one)
        const near = new Set(pts.filter(p => (p.k||0) >= 5 && !p.ai).map(p => p.ri)).size;
        if (seps.length >= 3 && seps.length >= Math.min(rows.size, Math.max(6, near))*0.12){
          seps.sort((a,b)=>a-b); mids.sort((a,b)=>a-b);
          const sep = seps[seps.length>>1], mid = mids[mids.length>>1]; let nl = 0, nr = 0;
          for (const r of rows.values()){ if (r.some(x => x < mid - sep*0.25)) nl++; if (r.some(x => x > mid + sep*0.25)) nr++; }
          dbl = {sep, mid, dashL: nl < nr*0.55 ? 1 : 0, dashR: nr < nl*0.55 ? 1 : 0};
        }
      }
      // Coverage: step along the fitted line from 5 to 18 m; at every spot the camera can actually see
      // (in frame, not under the dash or glare) ask "was paint found here?". Solid ≈ 0.9+, dashed ≈ 0.3–0.6.
      let seen = 0, covered = 0;
      if (cam && pose){
        const fs = sorted.map(p=>p.gp.fwd);
        // only judge the stretch where the line was actually seen: at night paint beyond the headlights is just dark
        const fEnd = fs[Math.floor((fs.length-1)*0.9)];   // a stray far dot shouldn't stretch the seen part
        for (let f=Math.max(5, f0); f<=Math.min(18, fEnd); f+=0.5){
          const r = fit[0] + fit[1]*f + (fit[2]||0)*f*f, p = V.project(f, r, cam, pose);
          if (!p || p.u < 4 || p.u > cam.vw-4 || p.v > cam.vh-2 || V.inGlare(p.u, p.v, cam)) continue;
          seen++; const tol = 0.6 + f*0.09;
          let lo=0, hi=fs.length-1; while (lo<hi){ const m=(lo+hi)>>1; if (fs[m] < f) lo=m+1; else hi=m; }
          if (Math.abs(fs[lo]-f) <= tol || (lo>0 && Math.abs(fs[lo-1]-f) <= tol)) covered++;
        }
      }
      const cov = seen >= 8 ? covered/seen : null;
      // decide: coverage when there's enough of the line in view, the gap test otherwise
      const dashNow = cov != null ? (cov < 0.72 ? 1 : 0) : (gaps>=1 ? 1 : 0);
      const cons = pts.map(p=>p.con||0).sort((a,b)=>a-b), con = cons[cons.length>>1];
      fresh.push({a:fit[0] + (dbl ? dbl.mid : 0), b:fit[1], c:fit[2]||0, f0, f1, n:pts.length, yellow, yv, dashNow: dbl ? 0 : dashNow, cov, paint, pts, con, dblNow: dbl});
    }
  }
  // 3a. every lane line points at the road's vanishing point; a windshield pillar edge or a wiper doesn't
  if (V.vpCheck !== false && V.vpU != null && cam && pose && fresh.length){
    const hv = V.horizonV(cam, pose);
    for (let i=fresh.length-1;i>=0;i--){ const L = fresh[i];
      const p1 = V.project(5, L.a + L.b*5 + L.c*25, cam, pose), p2 = V.project(14, L.a + L.b*14 + L.c*196, cam, pose);
      if (!p1 || !p2 || Math.abs(p2.v - p1.v) < 2) continue;
      const uh = p1.u + (p2.u - p1.u)*(hv - p1.v)/(p2.v - p1.v);
      if (Math.abs(uh - V.vpU) > cam.vw*0.18){ fresh.splice(i,1); DROP.vp++; } } }
  // 3b. real lane lines run side by side: drop any "line" that isn't parallel to the best one
  //     (reflections on the windshield, cracks and tar seams cut across at odd angles and curves)
  if (fresh.length > 1){
    // the reference is the line with the most support along the most length (a fake near-hood line is short)
    const sc = L => L.n * Math.min(20, L.f1 - L.f0), ref = fresh.reduce((a,b)=> sc(b) > sc(a) ? b : a);
    const tolB = V.vpU != null && V.vpCheck !== false ? 0.08 : 0.045;   // the vanishing-point test already did most of this job
    for (let i=fresh.length-1;i>=0;i--){ const L = fresh[i]; if (L===ref) continue;
      if (Math.abs(L.b-ref.b) > tolB || Math.abs(L.c-ref.c) > 0.004){ fresh.splice(i,1); DROP.par++; } }
  }
  for (let i=fresh.length-1;i>=0;i--) if (Math.abs(fresh[i].c) > 0.012){ fresh.splice(i,1); DROP.curve++; }
  // faint ghosts: a reflection of the dash or a tar seam is much dimmer than the real paint beside it
  if (fresh.length > 1){ const top = Math.max(...fresh.map(L=>L.con||0));
    const aiOn = V.laneFresh(now);
    // the lane AI looking at the same spots and seeing paint vouches for a faint line (a dashed line at night is much dimmer than a solid one)
    const aiSees = L => { if (!aiOn) return false; const ps = L.pts.filter((p,i) => i % Math.max(1, Math.floor(L.pts.length/12)) === 0), v = ps.map(p => V.lanePaint(p.u, p.v, 3)).sort((a,b)=>a-b); return v.length >= 3 && v[v.length>>1] >= 100; };
    // a long line in clear yellow on the left is the centre line, however dim beside the white edge line: glass reflections aren't
    const centre = L => L.yellow && L.a < 0 && L.n >= 12 && L.f1 - L.f0 > 10;
    for (let i=fresh.length-1;i>=0;i--) if (!centre(fresh[i]) && (fresh[i].con||0) < top*(V.night.on ? 0.33 : 0.22)*(fresh[i].yellow ? 0.5 : 1) && !aiSees(fresh[i])){ fresh.splice(i,1); DROP.faint++; } }   // yellow paint is darker than white   // tighter than any highway or street bend
  // nothing is painted inside a lane: a short line sitting between two long lines one lane apart is
  // a hood reflection, a crack or a skid mark
  { const longL = fresh.filter(L => L.f1 - L.f0 > 10).sort((x,y)=>x.a-y.a);
    for (let i=fresh.length-1;i>=0;i--){ const L = fresh[i]; if (L.f1 - L.f0 > 10) continue;
      for (let j=0;j+1<longL.length;j++){ const l=longL[j], r=longL[j+1];
        if (r.a - l.a < 5 && L.a > l.a + 0.6 && L.a < r.a - 0.6){ fresh.splice(i,1); DROP.inner++; break; } } } }
  // 4a. LANE KEEPER, predict: move last frame's lines by how far the car drove and turned since, so they are matched
  //     (and carried) where they should be now. In the car's frame a line is right = a + b*fwd + c*fwd^2; driving d
  //     metres forward re-centres it at fwd+d, and turning right by dpsi swings it left by dpsi.
  const Mo = V.motion || {}, wrapA = x => Math.atan2(Math.sin(x), Math.cos(x));
  // motion is timed by the video's own clock when replaying (the video waits while frames are worked on)
  const mdt = Mo.t != null && prevMt != null ? Math.max(0, Math.min(0.5, Mo.t - prevMt)) : 0; prevMt = Mo.t ?? prevMt;
  const dRun = Math.max(0, Math.min(20, (Mo.v || 0)*mdt)), dPsi = mdt > 0 && Mo.hd != null && prevHd != null ? Math.max(-0.2, Math.min(0.2, wrapA(Mo.hd - prevHd))) : 0;
  if (mdt > 0) prevHd = Mo.hd ?? prevHd;
  if (dRun > 0 || dPsi){ for (const P of prevLanes){
    P.a = P.a + P.b*dRun + P.c*dRun*dRun; P.b = P.b + 2*P.c*dRun - dPsi; P.f0 = Math.max(1, P.f0 - dRun); P.f1 = Math.max(P.f0 + 1, P.f1 - dRun);
    if (P.seen !== now) P.lostD = (P.lostD || 0) + dRun; } }
  // 4. match to last frame's lines and blend; keep a line alive briefly if it's missed
  const next = [];
  for (const L of fresh){
    const P = prevLanes.find(p => !p.taken && Math.abs(p.a - L.a) < 0.9);
    if (P){ P.taken = true; const w = kPos;
      // dashed-ness is voted over time so it doesn't flicker (a car hiding a solid line for a moment doesn't flip it)
      const ds = (P.ds ?? 0.5)*(1-kDash) + L.dashNow*kDash;
      next.push({...L, a:P.a+(L.a-P.a)*w, b:P.b+(L.b-P.b)*w, c:P.c+(L.c-P.c)*w, f0:Math.min(L.f0, P.f0+0.5), f1:P.f1+(L.f1-P.f1)*w, seen:now, hits:Math.min(20,(P.hits||1)+1),
        ds, dashed: P.dashed ? ds > 0.35 : ds > 0.65, ...colVote(P, L, kDash), ...dblVote(P, L, kDash),
        curbV: P.curbV, curb: P.curb, born: P.born ?? now, lostD: 0, coast: false, trusted: P.trusted || ((P.hits||1) + 1 >= 3 && now - (P.born ?? now) > 200)});
    } else next.push({...L, seen:now, hits:1, born: now, lostD: 0, trusted: false, ds: L.dashNow ? 0.8 : 0.2, dashed: !!L.dashNow && L.cov != null, ...colVote(null, L, 1), ...dblVote(null, L, 1)});
  }
  // 4b. LANE KEEPER, carry: a trusted line that isn't seen right now (a car over it, worn paint, a dashed gap)
  //     keeps going on its predicted path for up to 40 m of driving (or 6 s stopped); an untrusted one for 0.6 s.
  for (const P of prevLanes) if (!P.taken){
    const keep = P.trusted ? (P.lostD || 0) < 40 && now - P.seen < 6000 : now - P.seen < 600;
    if (keep) next.push({...P, coast: true, hits: P.trusted ? P.hits : Math.max(1, P.hits-1)}); }
  for (const L of next) delete L.taken;
  // one real line, two tracks: when the camera's height or tilt shifts, the same paint lands somewhere new and a
  // second track starts while the old one is still kept alive (Dec 18 drive: lines 0.7-0.9 m apart, 7 of 11
  // lines made up). Real lane lines are more than 2 m apart (a double line is tracked as one): keep the
  // better-supported track and drop the other.
  next.sort((x,y) => (y.seen === now) - (x.seen === now) || (y.hits||1) - (x.hits||1) || y.n - x.n);
  const kept = [];
  for (const L of next){ const at = f => L.a + L.b*f + L.c*f*f;
    if (kept.some(K => !!K.curb === !!L.curb && !!K.yellow === !!L.yellow && Math.abs((K.a + K.b*8 + K.c*64) - at(8)) < 1.5 && Math.abs((K.a + K.b*15 + K.c*225) - at(15)) < 1.8)){ DROP.dup = (DROP.dup||0) + 1; continue; }
    kept.push(L); }
  kept.sort((a,b)=>a.a-b.a);
  // 4c. LANE KEEPER, one set: lane lines are parallel, so every trusted line shares one road direction and bend
  //     (weighted by how much of it was seen); each keeps its own sideways place. Straight, parallel lines.
  { const T = kept.filter(L => L.trusted && !L.coast), w = L => (L.n||1)*Math.min(20, Math.max(1, L.f1 - L.f0));
    if (T.length >= 2){ let sw = 0, sb = 0, scc = 0; for (const L of T){ const k = w(L); sw += k; sb += L.b*k; scc += L.c*k; }
      const B = sb/sw, C = scc/sw; for (const L of kept) if (L.trusted){
        // turned about the middle of the stretch that was seen, so the line stays on its own paint (turning it about the
        // car would swing its far end sideways)
        // A line that is seen well keeps its own direction; only short or thin ones lean on the others.
        const own = L.coast ? 0 : Math.min(1, (L.n||0)/18)*Math.min(1, (L.f1 - L.f0)/12), kp = 0.5*(1 - 0.9*own);
        const db = (B - L.b)*kp, dc = (C - L.c)*kp, fm = Math.max(L.f0, Math.min(14, (L.f0 + L.f1)/2));
        L.b += db; L.c += dc; L.a -= db*fm + dc*fm*fm; } } }
  // Yellow separates you from oncoming traffic (or marks a divided road's left edge), so: at most one yellow line
  // (a double yellow counts as one) on the left, and only the most clearly yellow one; on the right only paint
  // that is overwhelmingly yellow (it almost never is). Lines between you and the yellow line are white.
  { const left = kept.filter(L => L.yellow && !L.curb && L.a < 0);
    if (left.length > 1){ const best = left.reduce((x,y) => (y.yvS||0) > (x.yvS||0) ? y : x); for (const L of left) if (L !== best) L.yellow = false; }
    const Y0 = kept.find(L => L.yellow && L.a < 0); if (Y0) for (const L of kept) if (L !== Y0 && L.a > Y0.a && L.a < 0 && L.yellow) L.yellow = false; }
  prevLanes = kept; if (V.laneStats) V.laneStats.lines = fresh.length;
  // 4d. LANE KEEPER, trust: only lines seen 3+ times are drawn and mapped (a one-frame ghost never shows)
  return prevLanes.filter(L => L.trusted);
};
// Yellow or white is voted over time too, from the paint-vs-asphalt colour, with the side rule: lines on your left
// turn yellow readily, lines on your right only when overwhelmingly yellow. Hysteresis stops flicker.
function colVote(P, L, k){
  const yvS = (P?.yvS ?? L.yv ?? 0)*(1-k) + (L.yv ?? 0)*k, left = L.a < 0;
  const on = left ? 0.08 : 0.25, off = left ? 0.05 : 0.18;
  return {yvS, yellow: !!(P?.yellow ? yvS > off : yvS > on)};
}
// Double yellow is voted over time like dashed-ness: a row or two of split paint shouldn't make it flicker.
// Kinds: 'solid' both stripes solid (no passing), 'dashed-left'/'dashed-right' one broken stripe (passing allowed from that side).
function dblVote(P, L, k){
  // the broken stripe of a passing zone is out of view for part of every 12 m, so "double" is let go of slowly
  const D = L.dblNow, kd = D ? k : k*0.35, dv = (P?.dv ?? (D ? 0.6 : 0))*(1-kd) + (D ? 1 : 0)*kd;
  const sep = D ? (P?.sep ? P.sep*0.8 + D.sep*0.2 : D.sep) : (P?.sep || 0.25);
  const dl = (P?.dl ?? 0)*(1-k) + (D ? D.dashL : (P?.dl ?? 0))*k, dr = (P?.dr ?? 0)*(1-k) + (D ? D.dashR : (P?.dr ?? 0))*k;
  // by the voted colour, not this one frame's: a waver in the colour must not turn a double line single for a moment
  const dbl = colVote(P, L, k).yellow && (P?.dbl ? dv > 0.3 : dv > 0.55);
  return {dv, sep, dl, dr, dbl, dblKind: !dbl ? null : dl > 0.6 ? 'dashed-left' : dr > 0.6 ? 'dashed-right' : 'solid'};
}
V.resetLanes = () => { prevLanes = []; prevT = 0; prevHd = null; prevMt = null; };
V.laneAt = (L, f) => L.a + L.b*f + L.c*f*f;
function lsq(xs, ys, deg){
  const n = deg+1, A = Array.from({length:n}, ()=>new Float64Array(n+1));
  for (let i=0;i<xs.length;i++){ const p=[1, xs[i], xs[i]*xs[i]]; for (let r=0;r<n;r++){ for (let c=0;c<n;c++) A[r][c]+=p[r]*p[c]; A[r][n]+=p[r]*ys[i]; } }
  for (let r=0;r<n;r++) A[r][r] += 1e-6*(r? 10:1);
  for (let c=0;c<n;c++){ let piv=c; for (let r=c+1;r<n;r++) if (Math.abs(A[r][c])>Math.abs(A[piv][c])) piv=r; [A[c],A[piv]]=[A[piv],A[c]]; if (Math.abs(A[c][c])<1e-9) return null;
    for (let r=0;r<n;r++) if (r!==c){ const f=A[r][c]/A[c][c]; for (let k=c;k<=n;k++) A[r][k]-=f*A[c][k]; } }
  return Array.from({length:n}, (_,r)=>A[r][n]/A[r][r]);
}

// What a sign-shaped patch looks like: its colours tell what kind of sign it is (and so how big it
// really is), or that it's not a sign at all (a dark patch, a lamp, a tail light).
const pc = document.createElement('canvas'), pg = pc.getContext('2d', {willReadFrequently:true}); pc.width = pc.height = 16;
V.patch = (src, x, y, w, h) => {
  pg.drawImage(src, x, y, Math.max(1,w), Math.max(1,h), 0, 0, 16, 16);
  const d = pg.getImageData(0,0,16,16).data; let L=0, clip=0, green=0, blue=0, yellow=0, red=0, white=0, brown=0;
  for (let i=0;i<d.length;i+=4){ const r=d[i], g=d[i+1], b=d[i+2], Y=r*0.3+g*0.59+b*0.11; L+=Y;
    if (Math.min(r,g,b) > 235) clip++;
    if (g > r+18 && g > b-5 && g > 50) green++;
    else if (b > r+25 && b > g+5 && b > 60) blue++;
    else if (r > 120 && g > 90 && b < g*0.6 && r > g*0.95) yellow++;
    else if (r > 110 && r > g*1.7 && r > b*1.7) red++;
    else if (r > 120 && g > 70 && b < 90 && r > g*1.15) brown++;
    if (Y > 170 && Math.max(r,g,b)-Math.min(r,g,b) < 40) white++; }
  const n = 256; return {lum:L/n, clip:clip/n, green:green/n, blue:blue/n, yellow:yellow/n, red:red/n, white:white/n, brown:brown/n};
};
// Real sizes (width in metres) by kind: big green highway guide signs, blue info, yellow warning, white/red regulatory.
V.signKind = (p) => {
  if (p.green > 0.3) return {kind:'guide', label:'Highway sign', w:3.6, max:90};
  if (p.blue > 0.3) return {kind:'info', label:'Info sign', w:1.2, max:50};
  if (p.brown > 0.35) return {kind:'info', label:'Info sign', w:1.5, max:50};
  if (p.yellow > 0.25) return {kind:'warning', label:'Warning sign', w:0.75, max:40};
  if (p.red > 0.25) return {kind:'regulatory', label:'Sign', w:0.75, max:35};
  return {kind:'regulatory', label:'Sign', w:0.6, max:30};
};

// How a traffic light is built, from its box in the picture: which way the heads are stacked, how many
// lamps, which one is lit (and its colour), and whether it hangs over the road or stands on a pole.
const tlc = document.createElement('canvas'), tlg = tlc.getContext('2d', {willReadFrequently:true});
V.lightInfo = (video, x, y, w, h, gp) => {
  const orient = h >= w*1.25 ? 'vertical' : w >= h*1.25 ? 'horizontal' : 'square';
  const long = Math.max(w, h), short = Math.max(1, Math.min(w, h));
  const heads = orient==='square' ? 1 : Math.max(3, Math.min(5, Math.round(long/short*1.05)));
  // sample along the stack: the lit lamp is the bright, saturated spot
  const N = 24; tlc.width = orient==='horizontal' ? N : 6; tlc.height = orient==='horizontal' ? 6 : N;
  let lit = null, pos = null, dark = 0, bright = 0, all = 0;
  try {
    tlg.drawImage(video, x, y, w, h, 0, 0, tlc.width, tlc.height);
    const d = tlg.getImageData(0, 0, tlc.width, tlc.height).data; let best = 0;
    // a signal head is a dark housing with one small lit lamp; a sign, a lamp post against the sky, a lit window are mostly bright
    for (let q=0;q<d.length;q+=4){ const mx = Math.max(d[q],d[q+1],d[q+2]), sat = mx - Math.min(d[q],d[q+1],d[q+2]); all++; if (mx < 95) dark++; else if (mx > 110 && sat > 45) bright++; }
    for (let i=0;i<N;i++){ let sr=0, sg=0, sb=0, n=0;
      for (let j=0;j<6;j++){ const px = orient==='horizontal' ? (j*tlc.width + i) : (i*tlc.width + j), q = px*4; sr+=d[q]; sg+=d[q+1]; sb+=d[q+2]; n++; }
      sr/=n; sg/=n; sb/=n; const mx = Math.max(sr,sg,sb), sat = mx - Math.min(sr,sg,sb), score = mx*0.6 + sat;
      if (mx > 110 && sat > 45 && score > best){ best = score; pos = i/(N-1);
        lit = sr > sg*1.35 && sr > sb*1.4 ? (sg > sr*0.55 ? 'yellow' : 'red') : (sg >= sr*0.9 && sg >= sb*0.85) ? 'green' : sb > sg*1.15 ? 'blue' : 'yellow'; } }
  } catch(e){}
  const over = gp && Math.abs(gp.right) < 7 && gp.up > 4.2;      // hanging above the lanes
  // real heads, even loosely boxed with sky around them, are 24%+ dark; a bright sign is ~5%. Against a bright
  // sunset sky the box is mostly sky: then a lamp lit red, yellow or green (never sign-blue) with some dark round it counts
  const dk = all ? dark/all : 1, signal = lit === 'red' || lit === 'yellow' || lit === 'green';
  const housing = dk >= 0.15 || (signal && dk >= 0.04);
  if (lit === 'blue') lit = null;
  return {orient, heads, lit, pos, housing, dark: all ? +(dark/all).toFixed(2) : null, mount: over ? 'mast arm' : 'pole', arm: gp ? Math.max(3, Math.min(12, 7 - gp.right)) : 6, up: gp ? +gp.up.toFixed(1) : null, px: Math.round(long)};
};

// Small snapshot of a sign, kept so Claude can read it later.
const sc2 = document.createElement('canvas'), sg2 = sc2.getContext('2d');
V.snap = (src, x, y, w, h) => {
  const pad = Math.max(w,h)*0.25, s = 112; x-=pad; y-=pad; w+=pad*2; h+=pad*2;
  const k = s/Math.max(w,h); sc2.width=Math.max(8,Math.round(w*k)); sc2.height=Math.max(8,Math.round(h*k));
  sg2.drawImage(src, x, y, w, h, 0, 0, sc2.width, sc2.height);
  return sc2.toDataURL('image/jpeg', 0.8);
};

const dsc = document.createElement('canvas'), dsg = dsc.getContext('2d');
// band: optional {y0, y1} rows (video pixels) where cars can be: from a bit above the horizon down to the dash.
// The detector squeezes whatever it is given into ~300x300, so a tall portrait frame makes far cars a few pixels
// high. Giving it just the road band (in two overlapping halves when the band is wide) makes them 2-3x bigger:
// the Dec 18 labels had it finding 7 of 15 cars on the whole frame.
const iouB = (a, b) => { const x0 = Math.max(a[0], b[0]), y0 = Math.max(a[1], b[1]), x1 = Math.min(a[0]+a[2], b[0]+b[2]), y1 = Math.min(a[1]+a[3], b[1]+b[3]);
  const i = Math.max(0, x1-x0)*Math.max(0, y1-y0); return i/(a[2]*a[3] + b[2]*b[3] - i || 1); };
V.detect = async (src, band) => {
  if(!V.detOk) return [];
  const min = V.night.on ? 0.35 : 0.45;
  let r;
  if (V.detWorker && self.createImageBitmap){
    const sw = src.videoWidth || src.width, sh = src.videoHeight || src.height;
    const run = async (x, y, w, h) => {   // one crop, scaled to at most 640 on its long side
      const k = Math.min(1, 640/Math.max(w, h)), W2 = Math.round(w*k), H2 = Math.round(h*k);
      if (dsc.width!==W2 || dsc.height!==H2){ dsc.width=W2; dsc.height=H2; } dsg.drawImage(src, x, y, w, h, 0, 0, W2, H2);
      const img = await createImageBitmap(dsc), id = ++wid;
      const out = await new Promise(res => { dpend.set(id, res); V.detWorker.postMessage({type:'run', id, img, min}, [img]); setTimeout(()=>{ if (dpend.has(id)){ dpend.delete(id); res([]); } }, 8000); });
      return out.map(d => ({...d, bbox:[x + d.bbox[0]/k, y + d.bbox[1]/k, d.bbox[2]/k, d.bbox[3]/k]})); };
    let y0 = band ? Math.max(0, Math.floor(band.y0)) : 0, y1 = band ? Math.min(sh, Math.ceil(band.y1)) : sh;
    if (!band || y1 - y0 < sh*0.15 || y1 - y0 > sh*0.8){ y0 = 0; y1 = sh; }
    const bh = y1 - y0;
    if (y0 === 0 && y1 === sh) r = await run(0, 0, sw, sh);
    else if (sw/bh > 1.5){ const w = Math.round(sw*0.58); r = [...await run(0, y0, w, bh), ...await run(sw - w, y0, w, bh)]; }
    else r = await run(0, y0, sw, bh);
    // the halves overlap: keep one box per car
    r.sort((a, b) => b.score - a.score); const keep = [];
    for (const d of r) if (!keep.some(k => k.class === d.class && (iouB(k.bbox, d.bbox) > 0.45 || iouB(k.bbox, d.bbox) > 0.2 && Math.abs(k.bbox[1] - d.bbox[1]) < k.bbox[3]*0.2))) keep.push(d);
    r = keep;
  } else r = await V.det.detect(src, 20, min);
  return r.filter(x=>DET[x.class]);
};

// Is mask pixel (x,y) a vehicle or person, or right next to one? Those hide what is behind and under them.
V.nearVeh = (lab, W, H, x, y, r=1) => {
  if (V.vehFlood) return false;
  for (let dy=-r; dy<=r; dy++) for (let dx=-r; dx<=r; dx++){
    const xx=x+dx, yy=y+dy; if (xx<0||yy<0||xx>=W||yy>=H) continue;
    const c = CLASSES[lab[yy*W+xx]]; if (c && c.kind==='veh') return true;
  }
  return false;
};

// Night: road signs are retro-reflective, so in headlights they glow. Find compact bright patches
// beside the road (not on cars, not streetlights in the sky) near the horizon.
V.brightSigns = (src, seg, cam, pose) => {
  const LW2 = LW, LH = Math.round(LW*cam.vh/cam.vw); if (lc.width!==LW2||lc.height!==LH){ lc.width=LW2; lc.height=LH; }
  lg2.drawImage(src, 0, 0, LW2, LH);
  const d = lg2.getImageData(0,0,LW2,LH).data, sc = cam.vw/LW2, hv = V.horizonV(cam,pose)/sc;
  const y0 = Math.max(0, Math.floor(hv - LH*0.28)), y1 = Math.min(LH-1, Math.floor(hv + LH*0.06));
  const on = new Uint8Array(LW2*LH), out = [];
  for (let y=y0;y<=y1;y++) for (let x=0;x<LW2;x++){ const p=(y*LW2+x)*4, Y=d[p]*0.3+d[p+1]*0.59+d[p+2]*0.11; if (Y>215) on[y*LW2+x]=1; }
  const q = [];
  for (let y=y0;y<=y1;y++) for (let x=0;x<LW2;x++){
    let i=y*LW2+x; if (on[i]!==1) continue; on[i]=2; q.length=0; q.push(i); let n=0,ax=LW2,bx=0,ay=LH,by=0,r=0,g=0,b=0;
    while(q.length){ const k=q.pop(), kx=k%LW2, ky=(k/LW2)|0; n++; ax=Math.min(ax,kx); bx=Math.max(bx,kx); ay=Math.min(ay,ky); by=Math.max(by,ky); r+=d[k*4]; g+=d[k*4+1]; b+=d[k*4+2];
      for (const nk of [k-1,k+1,k-LW2,k+LW2]) if (nk>=0 && nk<on.length && on[nk]===1){ on[nk]=2; q.push(nk); } }
    const w=bx-ax+1, h=by-ay+1; if (n<5 || w<3 || h<3 || w>40 || h>40) continue;
    const asp = w/h; if (asp<0.45 || asp>2.4 || n < w*h*0.45) continue;            // sign-shaped and filled, not a streak
    if (seg){ const mx=Math.floor((ax+bx)/2*sc/cam.vw*seg.W), my=Math.floor((ay+by)/2*sc/cam.vh*seg.H); const c=CLASSES[seg.lab[Math.min(seg.H-1,my)*seg.W+Math.min(seg.W-1,mx)]];
      if (c && (c.kind==='veh' || c.g==='road' || c.o==='light' || seg.lab[my*seg.W+mx]===10 && my < seg.H*0.25)) continue; }   // headlights, glare on the road, streetlights
    if (r/n > 200 && g/n < 120 && b/n < 120) continue;                                 // red tail lights
    out.push({x:ax*sc, y:ay*sc, w:w*sc, h:h*sc});
  }
  return out.slice(0, 6);
};

// Paint the label mask to an ImageData for the camera overlay.
V.maskImage = (lab, W, H) => {
  const img = new ImageData(W, H), px = img.data;
  for (let i=0;i<lab.length;i++){const l=lab[i]*4; px[i*4]=LUT[l];px[i*4+1]=LUT[l+1];px[i*4+2]=LUT[l+2];px[i*4+3]=LUT[l+3];}
  return img;
};

// Camera geometry. pose: {h (m), pitch (rad, down positive), roll (rad)}; cam: {vw, vh, f}
// Ray for video pixel (u,v) -> {fwd, right, down} components in level body frame.
// Lens: wide-angle cameras (most dashcams, GoPros) bend straight lines near the edges of the picture. cam.k1 is
// the radial correction: an ideal (straight-line) point is the pixel's offset from the centre times (1 + k1·r²).
// 0 for a normal phone camera; estimated from the lane lines for videos (see App: lens()).
const undistN = (x, y, k) => { if (!k) return [x, y]; const m = 1 + k*(x*x + y*y); return [x*m, y*m]; };
const distN = (x, y, k) => { if (!k) return [x, y]; let a = x, b = y; for (let i=0;i<6;i++){ const m = 1 + k*(a*a + b*b); a = x/m; b = y/m; } return [a, b]; };
V.undist = (u, v, cam) => { const [x, y] = undistN((u-cam.vw/2)/cam.f, (v-cam.vh/2)/cam.f, cam.k1||0); return {u: cam.vw/2 + x*cam.f, v: cam.vh/2 + y*cam.f}; };
V.undistN = undistN;
function ray(u, v, cam, pose){
  let [x, y] = undistN((u-cam.vw/2)/cam.f, (v-cam.vh/2)/cam.f, cam.k1||0);
  const cr=Math.cos(pose.roll), sr=Math.sin(pose.roll);
  const xr = x*cr - y*sr, yr = x*sr + y*cr; x=xr; y=yr;
  const c=Math.cos(pose.pitch), s=Math.sin(pose.pitch);
  const rc = x, fc = c - y*s;
  // aim: a dash mount rarely points exactly where the car goes (the Dec 18 phone was 4-6 degrees off). The road's
  // vanishing point shows the travel direction; turn ground points into that frame so the map runs along the road.
  const yw = pose.yaw || 0; if (!yw) return {right:rc, down: y*c + s, fwd:fc};
  const cy = Math.cos(yw), sy = Math.sin(yw);
  return {right: rc*cy - fc*sy, down: y*c + s, fwd: fc*cy + rc*sy};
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
  if (pose.yaw){ const cy = Math.cos(pose.yaw), sy = Math.sin(pose.yaw), f2 = fwd*cy - right*sy, r2 = right*cy + fwd*sy; fwd = f2; right = r2; }
  const c=Math.cos(pose.pitch), s=Math.sin(pose.pitch);
  const down = pose.h;
  const zc = fwd*c + down*s, yc = -fwd*s + down*c;
  if (zc < 0.2) return null;
  let x = right/zc, y = yc/zc;
  const cr=Math.cos(-pose.roll), sr=Math.sin(-pose.roll);
  const xr = x*cr - y*sr, yr = x*sr + y*cr, [xd, yd] = distN(xr, yr, cam.k1||0);
  return {u: cam.vw/2 + xd*cam.f, v: cam.vh/2 + yd*cam.f};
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
    const bxm = baseXs[baseXs.length>>1];
    out.push({o, n, x0, x1, y0, y1, bx: bxm, bl, br, touchesBottom: y1>=H-1 || lab[Math.min(H-1,y1+1)*W+bxm]===255,   /* cut off by the frame edge or the dashboard */ touchesSide: x0===0||x1===W-1, touchesTop: y0<=1});
  }
  return out;
};

window.Vision = V;
}

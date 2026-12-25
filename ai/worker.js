// One worker = one AI engine. Every model's file (ego.js, seg.js, ...) registers itself in AI, and the jobs run one at
// a time, most urgent first. engine.js on the page starts these workers, watches them and restarts them.
//
// Two engines:
//  graphics chip: lib/gpu/ (ONNX Runtime Web 1.31, the "JSPI" build)
//  processor:     lib/     (ONNX Runtime Web 1.18, the plain build)
// Never load ONNX Runtime's "jsep" or "asyncify" builds: Safari's compiler never finishes with them and eats memory
// until the tab is killed (measured in WebKit: 4 to 6 GB within two minutes; the two builds used here stay flat).
const RANK = {ego: 0, lane: 1, seg: 2, cars: 3, op: 4, match: 5, signs: 6, ocr: 7};
const AI = {}, jobs = [];
let base = '', ver = 'v1', tag = '', gpu = false, up = false, busy = false, checks = null;
const say = (kind, m, t) => postMessage({kind, m}, t || []);
const errText = e => String(e && e.message || e).slice(0, 300);

function engine(){
  if (up) return;
  importScripts(base + (gpu ? 'lib/gpu/ort.jspi.min.js' : 'lib/ort.wasm.min.js'));
  ort.env.wasm.wasmPaths = base + (gpu ? 'lib/gpu/' : 'lib/');
  ort.env.wasm.numThreads = 1; ort.env.logLevel = 'error';
  if (gpu) ort.env.webgpu.powerPreference = 'high-performance';
  up = true;
}
// Model files, kept in the phone's cache after the first download. Several parts are copied into one buffer as they
// arrive, so a model is never held twice.
async function files(list, kind){
  let cache = null; try { cache = await caches.open('sm-models-' + ver); } catch(e){}
  const one = async url => {
    let r = cache ? await cache.match(url).catch(() => null) : null; if (r) return r;
    for (let k=0;;k++){ // a phone on the road loses its connection now and then: try again
      try { r = await fetch(url); if (r.ok) break; throw new Error(url.split('/').pop() + ' ' + r.status); }
      catch(e){ if (k >= 3 || /\b40\d\b/.test(e.message)) throw e; await new Promise(ok => setTimeout(ok, 1500*(k+1))); } }
    if (!cache) return r;
    try { await cache.put(url, r); const c = await cache.match(url); if (c) return c; } catch(e){}   // straight into the cache and back: never two copies in memory
    return fetch(url); };
  const rs = []; for (const f of list) rs.push(await one(base + f));
  const lens = rs.map(r => +r.headers.get('content-length') || 0), zip = rs.some(r => r.headers.get('content-encoding'));
  if (!zip && lens.every(Boolean)){ const all = new Uint8Array(lens.reduce((a, b) => a + b, 0)); let o = 0;
    for (const r of rs){ const b = new Uint8Array(await r.arrayBuffer()); if (o + b.length > all.length) throw new Error('model file longer than announced'); all.set(b, o); o += b.length; say(kind, {type:'progress', n: o}); }
    return o === all.length ? all : all.slice(0, o); }
  const parts = []; let n = 0; for (const r of rs){ const b = new Uint8Array(await r.arrayBuffer()); parts.push(b); n += b.length; say(kind, {type:'progress', n}); }
  if (parts.length === 1) return parts[0];
  const all = new Uint8Array(n); let o = 0; for (const p of parts){ all.set(p, o); o += p.length; } return all;
}
// ---- proof: is the graphics chip's answer right? ----
// Every model is first shown a made-up road (whole-number arithmetic, so it is identical on every phone) and its answer
// is compared with the processor's, stored in models/check.json (made by tools/make_checks.js). A graphics driver that
// gets the maths wrong would otherwise draw nonsense without any error.
function testPicture(w, h){
  const d = new Uint8ClampedArray(w*h*4), hz = Math.floor(h*0.38); let q = 7;
  for (let y=0;y<h;y++) for (let x=0;x<w;x++){
    q = (q*1103 + 12345) % 65536; const n = q % 11, i = (y*w + x)*4; let r, g, b;
    if (y < hz){ r = 120 + Math.floor(60*y/hz); g = r + 12; b = r + 40; }
    else { const t = y - hz, half = Math.floor(w*0.04) + Math.floor(t*w*0.55/(h - hz)), c = x - (w >> 1);
      r = g = b = Math.abs(c) < half ? 74 : 96; if (Math.abs(c) >= half){ g = 112; b = 60; }
      const lw = 1 + Math.floor(t*w*0.012/(h - hz));
      if (Math.abs(Math.abs(c) - Math.floor(half*0.42)) <= lw) r = g = b = 225;
      if (Math.abs(c + Math.floor(half*0.93)) <= lw){ r = 226; g = 186; b = 40; } }
    const sx = x - Math.floor(w*0.72), sy = y - Math.floor(h*0.27), R = Math.floor(h*0.075);   // a red eight-sided sign with a white rim
    const m = Math.max(Math.abs(sx), Math.abs(sy), Math.floor((Math.abs(sx) + Math.abs(sy))*7/10)); if (m <= R){ if (m > R - Math.max(1, Math.floor(R/9))) r = g = b = 240; else { r = 190; g = 24; b = 34; } }
    if (Math.abs(sx) <= 1 && sy > R && y < hz + 20) r = g = b = 150;
    d[i] = r + n; d[i+1] = g + n; d[i+2] = b + n; d[i+3] = 255; }
  return d;
}
async function finger(M, out){   // 64 averages and 64 peaks per output: enough to tell right from wrong
  const F = [];
  for (const k of (M.proof || Object.keys(out))){ const t = out[k]; let a = await (t.getData ? t.getData() : t.data); if (M.sorted) a = Float32Array.from(a).sort().reverse();
    const n = a.length, step = n/64; for (let i=0;i<64;i++){ let s = 0, p = 0, c = 0; for (let j=Math.floor(i*step); j<Math.floor((i+1)*step); j++){ s += a[j]; p = Math.max(p, Math.abs(a[j])); c++; } F.push(+(c ? s/c : 0).toFixed(5), +p.toFixed(5)); } }
  return F;
}
async function prove(kind, M, s){
  const [w, h] = M.test, out = await s.run(M.feed(testPicture(w, h), {w, h})), got = await finger(M, out);
  if (!checks) checks = await (await fetch(base + 'models/check.json' + tag)).json();
  const want = checks[kind + (M.variant || '')]; if (!want) throw new Error('no reference answer for ' + kind);
  let e = 0, r = 0; for (let i=0;i<want.length;i++){ e += (got[i] - want[i])**2; r += want[i]**2; }
  const off = Math.sqrt(e/Math.max(1e-9, r)); if (!(off < 0.04)) throw new Error('wrong answer: ' + (off*100).toFixed(1) + '% off');
  return +(off*100).toFixed(3);
}
async function time(M){   // how long one look takes on the test picture (the first run after loading is always slower)
  const [w, h] = M.test, px = testPicture(w, h); let best = 1e9;
  for (let i=0;i<3;i++){ const t0 = performance.now(), out = await M.s.run(M.feed(px, {w, h})); for (const k in out) if (out[k].getData) await out[k].getData();
    const ms = performance.now() - t0; if (i || ms > 2500) best = Math.min(best, ms); if (ms > 2500) break; }
  return best;
}
let watched = false;
function watchDevice(){ if (watched) return; watched = true;   // a phone takes the graphics chip away now and then (Safari in the background)
  Promise.resolve(ort.env.webgpu.device).then(d => d && d.lost && d.lost.then(i => { if (!(i && i.reason === 'destroyed')) say('', {type:'lost', message: errText(i && i.message || 'no reason given')}); })).catch(() => {}); }
// ---- jobs ----
async function start(kind, m){
  if (!AI[kind]) importScripts(base + 'ai/' + kind + '.js' + tag);
  const M = AI[kind]; M.init = m; engine();
  const cpuOpt = {executionProviders: ['wasm'], graphOptimizationLevel: 'all', enableCpuMemArena: false, enableMemPattern: false};
  if (M.load){ await M.load(m, list => files(list, kind), cpuOpt); return say(kind, {type:'ready', backend: 'cpu'}); }
  if (gpu){
    let s = null;
    try { const buf = await files(M.files(m, true), kind); say(kind, {type:'phase', p: 'starting on the graphics chip'});
      s = await ort.InferenceSession.create(buf, {executionProviders: ['webgpu'], graphOptimizationLevel: 'all'});
      const off = await prove(kind, M, s); M.s = s; watchDevice(); return say(kind, {type:'ready', backend: 'gpu', off, ms: await time(M)}); }
    catch(e){ try { s && await s.release(); } catch(x){} return say(kind, {type:'nogpu', why: errText(e)}); }   // the page starts it again on the processor
  }
  M.s = await ort.InferenceSession.create(await files(M.files(m, !!m.check), kind), cpuOpt);   // check: the graphics chip's own file, on the processor (make_checks.js)
  say(kind, {type:'ready', backend: 'cpu'});
}
async function run(kind, m){
  const M = AI[kind], t0 = performance.now(); if (!M || !(M.s || M.load)) throw new Error(kind + ' is not ready');
  let r, tr;
  if (M.run) [r, tr] = await M.run(m); else [r, tr] = await M.answer(await M.s.run(M.feed(new Uint8ClampedArray(m.px), m)), m);
  say(kind, {type:'result', id: m.id, ms: performance.now() - t0, ...r}, tr);
}
async function next(){
  if (busy) return; busy = true;
  while (jobs.length){
    let b = 0; for (let i=1;i<jobs.length;i++) if (RANK[jobs[i].kind] < RANK[jobs[b].kind]) b = i;
    const {kind, m} = jobs.splice(b, 1)[0];
    try {
      if (m.type === 'init') await start(kind, m);
      else if (m.type === 'reset') AI[kind] && AI[kind].reset && AI[kind].reset();
      else if (m.type === 'time') say(kind, {type:'result', id: m.id, ms: await time(AI[kind])});
      else if (m.type === 'release'){ const M = AI[kind], old = M && M.s; if (M) M.s = null; if (old) await old.release(); say(kind, {type:'result', id: m.id, ms: 0}); }
      else if (m.type === 'fingerprint'){ const M = AI[kind], [w, h] = M.test; say(kind, {type:'result', id: m.id, key: kind + (M.variant || ''), f: await finger(M, await M.s.run(M.feed(testPicture(w, h), {w, h})))}); }   // tools/make_checks.js
      else await run(kind, m);
    } catch(e){ say(kind, {type:'error', id: m.id, message: errText(e)}); }
  }
  busy = false;
}
onmessage = ev => { const {kind, m, setup} = ev.data; if (setup){ base = setup.base; ver = setup.ver; tag = setup.tag; gpu = setup.gpu; return; } jobs.push({kind, m}); next(); };
// shared by the model files: RGBA bytes -> the 1x3xHxW numbers a model wants
const IMNET = [[0.485, 0.456, 0.406], [0.229, 0.224, 0.225]];
function planes(d, w, h, mean, std, keep){ const N = w*h, x = keep && keep.length === 3*N ? keep : new Float32Array(3*N);
  const L = [0,1,2].map(c => Float32Array.from({length: 256}, (_, v) => mean ? (v/255 - mean[c])/std[c] : v/255));
  for (let i=0,p=0;i<N;i++,p+=4){ x[i] = L[0][d[p]]; x[i+N] = L[1][d[p+1]]; x[i+2*N] = L[2][d[p+2]]; } return x; }

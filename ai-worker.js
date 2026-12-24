// One worker for every ONNX model. Each model used to run in its own worker with its own copy of the AI engine
// (an 18 MB program plus its own memory pool), which is what pushed the phone's tab over its memory limit.
// Here they share one engine: each model's file (seg-, lane-, ego-, sl-, ocr-worker.js) is loaded as a small
// module, and jobs run one at a time, most urgent first (lane paint, lane lines, scene, signs, reading).
const RANK = {lane: 0, ego: 1, seg: 2, op: 3, sl: 4, ocr: 5};
const mods = {}, jobs = []; let busy = false, gpu = false;
const realImport = importScripts.bind(self), realPost = postMessage.bind(self);
// Only the plain build of the engine is ever loaded here. The old graphics build (ort.webgpu + jsep.wasm) could not use
// the graphics chip in any current browser (it calls requestAdapterInfo, which browsers removed), and just having it
// loaded made Safari's own compiler eat memory without end: 3 GB in two minutes in WebKit, where a phone's tab is
// killed at about 2. That was the crash.
function engine(url){   // the engine is loaded once, whichever model asks first
  if (/\/ort\.(wasm|webgpu)\.min\.js$/.test(url)){ if (typeof ort === 'undefined') realImport(url.replace(/ort\.(wasm|webgpu)\.min\.js$/, 'ort.wasm.min.js')); return; }
  realImport(url);
}
async function mod(kind, base){
  if (mods[kind]) return mods[kind];
  const r = await fetch(base + kind + '-worker.js'); if (!r.ok) throw new Error(kind + '-worker.js ' + r.status);
  const make = new Function('postMessage', 'importScripts', 'navigator', 'var onmessage;\n' + await r.text() + '\n;return m => onmessage({data: m});');
  return mods[kind] = make((m, t) => realPost({kind, m}, t || []), (...u) => u.forEach(engine), {gpu: gpu ? navigator.gpu : null});
}
async function next(){
  if (busy) return; busy = true;
  while (jobs.length){
    let b = 0; for (let i=1;i<jobs.length;i++) if (RANK[jobs[i].kind] < RANK[jobs[b].kind]) b = i;
    const {kind, m} = jobs.splice(b, 1)[0];
    try { await (await mod(kind, m.base || base0))(m); } catch(e){ realPost({kind, m: {type:'error', id: m.id, message: String(e && e.message || e)}}); }
  }
  busy = false;
}
let base0 = '';
onmessage = (ev) => { const {kind, m, g} = ev.data; if (g != null) gpu = g; if (m.base) base0 = m.base; jobs.push({kind, m}); next(); };

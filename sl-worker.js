// Traffic sign + traffic light detector (tinylens D-FINE base, Apache-2.0) off the main thread.
// Input: one or two square-ish tiles of the picture above the road (RGBA, 640x640 each).
// Output per tile: boxes {c: 0 sign | 1 light, s: score, x0, y0, x1, y1} in tile pixels (0..640).
// Kept in the phone's cache after the first download.
let session = null, input = null, backend = 'cpu';
async function cached(url, ver, report){
  let cache = null; try { cache = await caches.open('sm-models-' + ver); } catch(e){}
  let r = cache ? await cache.match(url) : null;
  if (!r){ r = await fetch(url); if (!r.ok) throw new Error('signlight ' + r.status); if (cache) try { await cache.put(url, r.clone()); } catch(e){} }
  const b = new Uint8Array(await r.arrayBuffer()); report && report(b.length); return b;
}
async function create(buf, eps){
  session = await ort.InferenceSession.create(buf, {executionProviders: eps, graphOptimizationLevel: 'all', enableCpuMemArena: false, enableMemPattern: false});
  await session.run({pixel_values: new ort.Tensor('float32', new Float32Array(3*640*640), [1,3,640,640])});
}
onmessage = async (ev) => {
  const m = ev.data;
  try {
    if (m.type === 'init'){
      const get = () => cached(m.base + 'models/sl/signlight.onnx', m.ver, n => postMessage({type:'progress', n}));
      if (self.navigator && navigator.gpu){
        try { const ad = await navigator.gpu.requestAdapter(); if (!ad) throw 0;
          importScripts(m.base+'lib/ort.webgpu.min.js'); ort.env.wasm.wasmPaths = m.base+'lib/'; ort.env.wasm.numThreads = 1;
          await create(await get(), ['webgpu']); backend = 'gpu'; } catch(e){ session = null; }
      }
      if (!session){
        if (typeof ort === 'undefined') importScripts(m.base+'lib/ort.wasm.min.js');
        ort.env.wasm.wasmPaths = m.base+'lib/'; ort.env.wasm.numThreads = 1;
        await create(await get(), ['wasm']); backend = 'cpu';
      }
      postMessage({type:'ready', backend});
    } else if (m.type === 'run'){
      const t0 = performance.now(), S = 640, N = S*S, d = new Uint8ClampedArray(m.px), thr = m.thr || 0.3;
      if (!input) input = new Float32Array(3*N);
      for (let i=0,p=0;i<N;i++,p+=4){ input[i] = d[p]/255; input[i+N] = d[p+1]/255; input[i+2*N] = d[p+2]/255; }
      const out = await session.run({pixel_values: new ort.Tensor('float32', input, [1,3,S,S])});
      const sc = await (out.scores.getData ? out.scores.getData() : out.scores.data), bx = await (out.boxes.getData ? out.boxes.getData() : out.boxes.data);
      const dets = [];
      for (let q=0;q<300;q++) for (let c=0;c<2;c++){ const s = sc[q*2+c]; if (s < thr) continue;
        const cx = bx[q*4]*S, cy = bx[q*4+1]*S, w = bx[q*4+2]*S, h = bx[q*4+3]*S;
        if (w > S*0.6 || h > S*0.6) continue;   // a box over most of the tile is the whole scene, not one sign
        dets.push({c, s, x0: cx-w/2, y0: cy-h/2, x1: cx+w/2, y1: cy+h/2}); }
      dets.sort((a, b) => b.s - a.s);
      const keep = [];
      for (const a of dets) if (!keep.some(k => k.c === a.c && iou(a, k) > 0.5)) keep.push(a);
      postMessage({type:'result', id:m.id, dets: keep.slice(0, 40), ms: performance.now()-t0});
    }
  } catch(e){ postMessage({type:'error', id:m.id, message: String(e && e.message || e)}); }
};
function iou(a, b){ const ix = Math.max(0, Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0)), iy = Math.max(0, Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0)), I = ix*iy;
  return I / Math.max(1e-9, (a.x1-a.x0)*(a.y1-a.y0) + (b.x1-b.x0)*(b.y1-b.y0) - I); }

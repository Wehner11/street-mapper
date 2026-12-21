// EgoLanes (Autoware Foundation, VisionPilot; Apache-2.0) off the main thread: the main lane-line model.
// The slim copy keeps EgoLanes' own image reader and replaces its huge last stage with a small one trained to
// give the same answers (tools/slim_lanes/).
// Input: the app's wide road view (16:9 crop) squeezed to 640x320 RGBA. Output: three 160x80 maps (0..255):
// left boundary of the car's lane, right boundary of the car's lane, every other lane line.
// The model file is in parts (GitHub's file size limit) and kept in the phone's cache after the first download.
let session = null, input = null, backend = 'cpu';
const MEAN = [0.485, 0.456, 0.406], STD = [0.229, 0.224, 0.225];
async function cachedParts(base, path, n, ver, report){
  let cache = null; try { cache = await caches.open('sm-models-' + ver); } catch(e){}
  // parts are copied into one buffer as they arrive (sized from the parts' lengths when known), so the whole
  // model is never held twice: a phone's tab is killed when it holds too much
  const rs = [];
  for (let i = 0; i < Math.max(1, n); i++){
    const url = base + path + (n ? i : '');
    let r = cache ? await cache.match(url) : null;
    if (!r){ r = await fetch(url); if (!r.ok) throw new Error(path + i + ' ' + r.status); if (cache) try { await cache.put(url, r.clone()); r = await cache.match(url) || r; } catch(e){} }
    rs.push(r);
  }
  const lens = rs.map(r => +r.headers.get('content-length') || 0);
  if (lens.every(Boolean)){ const all = new Uint8Array(lens.reduce((a, b) => a + b, 0)); let o = 0;
    for (const r of rs){ const b = new Uint8Array(await r.arrayBuffer()); all.set(b, o); o += b.length; report && report(o); }
    return all; }
  const parts = []; let got = 0;
  for (const r of rs){ const b = new Uint8Array(await r.arrayBuffer()); parts.push(b); got += b.length; report && report(got); }
  const all = new Uint8Array(got); let o = 0; for (const p of parts){ all.set(p, o); o += p.length; }
  return all;
}
async function create(buf, eps){
  session = await ort.InferenceSession.create(buf, {executionProviders: eps, graphOptimizationLevel: 'all', enableCpuMemArena: false, enableMemPattern: false});
  await session.run({input: new ort.Tensor('float32', new Float32Array(3*320*640), [1,3,320,640])});
}
onmessage = async (ev) => {
  const m = ev.data;
  try {
    if (m.type === 'init'){
      // phones get the slim copy (one small file); a computer (post-processing) gets the full EgoLanes
      const get = () => m.slim ? cachedParts(m.base, 'models/ego/slim.onnx', 0, m.ver, n => postMessage({type:'progress', n}))
        : cachedParts(m.base, 'models/ego/egolanes.part', 3, m.ver, n => postMessage({type:'progress', n}));
      if (self.navigator && navigator.gpu){
        try { const ad = await navigator.gpu.requestAdapter(); if (!ad) throw 0;
          importScripts(m.base+'lib/ort.webgpu.min.js'); ort.env.wasm.wasmPaths = m.base+'lib/'; ort.env.wasm.numThreads = 1;
          await create(await get(), ['webgpu']); backend = 'gpu'; } catch(e){ session = null; }
      }
      if (!session){   // no GPU: read the model again from the phone's cache rather than keep a second copy around
        if (typeof ort === 'undefined') importScripts(m.base+'lib/ort.wasm.min.js');
        ort.env.wasm.wasmPaths = m.base+'lib/'; ort.env.wasm.numThreads = 1;
        await create(await get(), ['wasm']); backend = 'cpu';
      }
      postMessage({type:'ready', backend});
    } else if (m.type === 'run'){
      const t0 = performance.now(), W = 640, H = 320, N = W*H, d = new Uint8ClampedArray(m.px);
      if (!input) input = new Float32Array(3*N);
      for (let i=0,p=0;i<N;i++,p+=4){ input[i] = (d[p]/255-MEAN[0])/STD[0]; input[i+N] = (d[p+1]/255-MEAN[1])/STD[1]; input[i+2*N] = (d[p+2]/255-MEAN[2])/STD[2]; }
      const out = await session.run({input: new ort.Tensor('float32', input, [1,3,H,W])});
      const t = out[session.outputNames[0]], a = await (t.getData ? t.getData() : t.data);
      const M = 160*80, maps = new Uint8Array(3*M);
      for (let i=0;i<3*M;i++) maps[i] = 255/(1+Math.exp(-a[i]));
      postMessage({type:'result', id:m.id, maps, ms: performance.now()-t0}, [maps.buffer]);
    }
  } catch(e){ postMessage({type:'error', id:m.id, message: String(e && e.message || e)}); }
};

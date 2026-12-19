// Runs the lane AI (TwinLiteNet, trained on BDD100K dashcam video, day and night) off the main thread.
// Input: a 640x360 RGB crop of the road. Output: lane-paint and drivable-road probabilities (0..255) per pixel.
let session = null, inName = 'img', input = null, backend = 'cpu';
async function create(base, buf, eps){
  session = await ort.InferenceSession.create(buf, {executionProviders: eps, graphOptimizationLevel: 'all', enableCpuMemArena: false, enableMemPattern: false});
  inName = session.inputNames[0];
  await session.run({[inName]: new ort.Tensor('float32', new Float32Array(3*360*640), [1,3,360,640])}); // proves it works
}
onmessage = async (ev) => {
  const m = ev.data;
  try {
    if (m.type === 'init'){
      const buf = m.buf;
      if (self.navigator && navigator.gpu){
        try { const ad = await navigator.gpu.requestAdapter(); if (!ad) throw 0;
          importScripts(m.base+'lib/ort.webgpu.min.js'); ort.env.wasm.wasmPaths = m.base+'lib/'; ort.env.wasm.numThreads = 1;
          await create(m.base, buf.slice(0), ['webgpu']); backend = 'gpu'; } catch(e){ session = null; }
      }
      if (!session){
        if (typeof ort === 'undefined') importScripts(m.base+'lib/ort.wasm.min.js');
        ort.env.wasm.wasmPaths = m.base+'lib/'; ort.env.wasm.numThreads = 1;
        await create(m.base, buf, ['wasm']); backend = 'cpu';
      }
      postMessage({type:'ready', backend});
    } else if (m.type === 'run'){
      const t0 = performance.now(), W = 640, H = 360, N = W*H, d = new Uint8ClampedArray(m.px);
      if (!input) input = new Float32Array(3*N);
      for (let i=0,p=0;i<N;i++,p+=4){ input[i] = d[p]/255; input[i+N] = d[p+1]/255; input[i+2*N] = d[p+2]/255; }
      const out = await session.run({[inName]: new ort.Tensor('float32', input, [1,3,H,W])});
      const t = out[session.outputNames[0]], a = await (t.getData ? t.getData() : t.data);
      const da = new Uint8Array(N), ll = new Uint8Array(N);
      for (let i=0;i<N;i++){ da[i] = a[i]*255; ll[i] = a[N+i]*255; }
      postMessage({type:'result', id:m.id, da, ll, W, H, ms: performance.now()-t0}, [da.buffer, ll.buffer]);
    }
  } catch(e){ postMessage({type:'error', id:m.id, message: String(e && e.message || e)}); }
};

// Runs the scene AI off the main thread so the camera view and map never freeze.
// Uses the phone's graphics chip (WebGPU) when the browser offers it, else the CPU (WebAssembly).
let session = null, inName = 'pixel_values', input = null, backend = 'cpu';
const MEAN=[0.485,0.456,0.406], STD=[0.229,0.224,0.225];
async function tryGpu(base, ver){
  if (!self.navigator || !navigator.gpu) return false;
  try {
    const ad = await navigator.gpu.requestAdapter(); if (!ad) return false;
    importScripts(base+'lib/ort.webgpu.min.js');
    ort.env.wasm.wasmPaths = base+'lib/'; ort.env.wasm.numThreads = 1;
    const url = base+'models/seg/model_fp32.onnx'; let C = null, r = null; try { C = await caches.open('sm-models-'+(ver||'v1')); r = await C.match(url); } catch(e){}
    if (!r){ r = await fetch(url); if (!r.ok) return false; if (C) try { await C.put(url, r.clone()); } catch(e){} }
    session = await ort.InferenceSession.create(await r.arrayBuffer(), {executionProviders:['webgpu'], graphOptimizationLevel:'all'});
    inName = session.inputNames[0];
    await session.run({[inName]: new ort.Tensor('float32', new Float32Array(3*64*64), [1,3,64,64])}); // proves it works
    backend = 'gpu'; return true;
  } catch(e){ session = null; return false; }
}
onmessage = async (ev) => {
  const m = ev.data;
  try {
    if (m.type === 'init'){
      if (!(await tryGpu(m.base, m.ver))){
        if (typeof ort === 'undefined') importScripts(m.base+'lib/ort.wasm.min.js');
        ort.env.wasm.wasmPaths = m.base + 'lib/'; ort.env.wasm.numThreads = 1;
        session = await ort.InferenceSession.create(m.buf, {executionProviders:['wasm'], graphOptimizationLevel:'all'});
        inName = session.inputNames[0]; backend = 'cpu';
      }
      postMessage({type:'ready', backend});
    } else if (m.type === 'run'){
      const t0 = performance.now(), w = m.w || m.size, h = m.h || m.size, N = w*h, d = new Uint8ClampedArray(m.px);
      if (!input || input.length !== 3*N) input = new Float32Array(3*N);
      for (let i=0,p=0;i<N;i++,p+=4){
        input[i]=(d[p]/255-MEAN[0])/STD[0]; input[i+N]=(d[p+1]/255-MEAN[1])/STD[1]; input[i+2*N]=(d[p+2]/255-MEAN[2])/STD[2];
      }
      const out = await session.run({[inName]: new ort.Tensor('float32', input, [1,3,h,w])});
      const lg = out[session.outputNames[0]], [, C, H, W] = lg.dims, a = await (lg.getData ? lg.getData() : lg.data), HW = H*W;
      const lab = new Uint8Array(HW), best = new Float32Array(HW).fill(-1e9);
      for (let c=0;c<C;c++){ const o=c*HW; for (let i=0;i<HW;i++){ const v=a[o+i]; if(v>best[i]){best[i]=v;lab[i]=c;} } }
      postMessage({type:'result', id:m.id, lab, W, H, ms: performance.now()-t0}, [lab.buffer]);
    }
  } catch(e){ postMessage({type:'error', id:m.id, message: String(e && e.message || e)}); }
};

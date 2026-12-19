// openpilot's driving model (comma.ai, MIT) off the main thread: a second opinion made for dashcams.
// It sees the road through comma's own camera geometry, so each frame is first re-projected ("warped") from the
// iPhone's view into comma's: 512x256, focal 910 px, the level horizon 47.6 px from the top (plus a wide 455 px
// view). It wants two frames in a row as YUV 4:2:0 and keeps a memory of the last 24 looks.
// Out, in metres from the camera (forward, right, down): 4 lane lines with how sure it is of each, and the 2 road
// edges (curbs) with how much they wobble. Only lines and edges are used here; its steering plan is ignored.
let session = null, backend = 'cpu', feat = null, prevN = null, prevW = null, mapKey = '', mapN = null, mapW = null;
const X = Array.from({length:33}, (_, i) => 192*(i/32)**2);
const SL = {lane:[117,645], prob:[645,653], edge:[653,917], hid:[1064,1576]};
async function cachedParts(base, path, n, ver){
  let cache = null; try { cache = await caches.open('sm-models-' + ver); } catch(e){}
  const parts = []; let got = 0;
  for (let i = 0; i < n; i++){
    const url = base + path + i;
    let r = cache ? await cache.match(url) : null;
    if (!r){ r = await fetch(url); if (!r.ok) throw new Error(path + i + ' ' + r.status); if (cache) try { await cache.put(url, r.clone()); } catch(e){} }
    const b = new Uint8Array(await r.arrayBuffer()); parts.push(b); got += b.length;
  }
  const all = new Uint8Array(got); let o = 0; for (const p of parts){ all.set(p, o); o += p.length; }
  return all;
}
// For every pixel of comma's 512x256 view: which pixel of our picture it comes from (-1 = outside).
// The same tilt, aim and roll as the app's own V.project, so both agree on where the road is.
function buildMap(fl, mcy, W, H, f, pitch, yaw, roll){
  const m = new Int32Array(512*256), c = Math.cos(pitch), s = Math.sin(pitch), cy = Math.cos(yaw), sy = Math.sin(yaw), cr = Math.cos(-roll), sr = Math.sin(-roll);
  for (let j=0;j<256;j++) for (let i=0;i<512;i++){
    const x = (i + 0.5 - 256)/fl, y = (j + 0.5 - mcy)/fl;   // a ray in the level frame: right, down, forward = 1
    const r2 = x*cy + sy, f2 = cy - x*sy;                    // aim (yaw)
    const zc = f2*c + y*s, yc = -f2*s + y*c;                 // tilt (pitch)
    let k = -1;
    if (zc > 0.05){ const xn = r2/zc, yn = yc/zc, xr = xn*cr - yn*sr, yr = xn*sr + yn*cr;
      const u = Math.round(W/2 + f*xr), v = Math.round(H/2 + f*yr);
      if (u >= 0 && v >= 0 && u < W && v < H) k = v*W + u; }
    m[j*512+i] = k;
  }
  return m;
}
// warp into comma's view and pack as openpilot does: 6 planes of 128x256 (4 Y sub-grids, U, V), BT.601
function yuv6(px, map){
  const Y = new Float32Array(512*256), U = new Float32Array(128*256), Vv = new Float32Array(128*256);
  for (let j=0;j<256;j++) for (let i=0;i<512;i++){
    const k = map[j*512+i]; let r = 0, g = 0, b = 0; if (k >= 0){ r = px[k*4]; g = px[k*4+1]; b = px[k*4+2]; }
    Y[j*512+i] = 16 + 0.257*r + 0.504*g + 0.098*b;
    const q = (j>>1)*256 + (i>>1);
    U[q] += (128 - 0.148*r - 0.291*g + 0.439*b)/4; Vv[q] += (128 + 0.439*r - 0.368*g - 0.071*b)/4;
  }
  const out = new Uint8Array(6*128*256), P = 128*256;
  for (let j=0;j<128;j++) for (let i=0;i<256;i++){ const q = j*256+i;
    out[q] = Y[(2*j)*512 + 2*i]; out[P+q] = Y[(2*j+1)*512 + 2*i]; out[2*P+q] = Y[(2*j)*512 + 2*i+1]; out[3*P+q] = Y[(2*j+1)*512 + 2*i+1];
    out[4*P+q] = U[q]; out[5*P+q] = Vv[q]; }
  return out;
}
const cat = (a, b) => { const o = new Uint8Array(a.length + b.length); o.set(a); o.set(b, a.length); return o; };
onmessage = async (ev) => {
  const m = ev.data;
  try {
    if (m.type === 'init'){
      const buf = await cachedParts(m.base, 'models/op/driving.part', 2, m.ver);
      const make = async eps => { session = await ort.InferenceSession.create(buf.slice(0), {executionProviders: eps, graphOptimizationLevel: 'all', enableCpuMemArena: false, enableMemPattern: false}); };
      if (self.navigator && navigator.gpu){
        try { const ad = await navigator.gpu.requestAdapter(); if (!ad) throw 0;
          importScripts(m.base+'lib/ort.webgpu.min.js'); ort.env.wasm.wasmPaths = m.base+'lib/'; ort.env.wasm.numThreads = 1;
          await make(['webgpu']); backend = 'gpu'; } catch(e){ session = null; }
      }
      if (!session){ if (typeof ort === 'undefined') importScripts(m.base+'lib/ort.wasm.min.js');
        ort.env.wasm.wasmPaths = m.base+'lib/'; ort.env.wasm.numThreads = 1; await make(['wasm']); backend = 'cpu'; }
      postMessage({type:'ready', backend});
    } else if (m.type === 'reset'){ feat = null; prevN = prevW = null;
    } else if (m.type === 'run'){
      const t0 = performance.now(), px = new Uint8ClampedArray(m.px);
      const key = [m.W, m.H, m.f, m.pitch, m.yaw, m.roll].map(v => Math.round(v*500)).join(',');
      if (key !== mapKey){ mapKey = key; mapN = buildMap(910, 47.6, m.W, m.H, m.f, m.pitch, m.yaw, m.roll); mapW = buildMap(455, 0.5*(256+47.6), m.W, m.H, m.f, m.pitch, m.yaw, m.roll); }
      const n = yuv6(px, mapN), w = yuv6(px, mapW);
      if (!feat) feat = new Float32Array(24*512);
      const feeds = {
        img: new ort.Tensor('uint8', cat(prevN || n, n), [1,12,128,256]),
        big_img: new ort.Tensor('uint8', cat(prevW || w, w), [1,12,128,256]),
        features_buffer: new ort.Tensor('float32', feat, [1,24,512]),
        desire_pulse: new ort.Tensor('float32', new Float32Array(25*8), [1,25,8]),
        traffic_convention: new ort.Tensor('float32', new Float32Array([1,0]), [1,2]),   // drive on the right
        action_t: new ort.Tensor('float32', new Float32Array(2), [1,2]) };
      prevN = n; prevW = w;
      const out = await session.run(feeds), t = out[session.outputNames[0]], o = await (t.getData ? t.getData() : t.data);
      const nf = new Float32Array(24*512); nf.set(feat.subarray(512)); nf.set(o.subarray(SL.hid[0], SL.hid[1]), 23*512); feat = nf;
      const lanes = [], edges = [];
      for (let k=0;k<4;k++){ const p = 1/(1+Math.exp(-o[SL.prob[0] + 2*k + 1])), pts = [];
        for (let i=0;i<33;i++){ const b = SL.lane[0] + (k*33 + i)*2; pts.push([X[i], o[b], o[b+1], Math.exp(o[b + 264])]); }
        lanes.push({p, pts}); }
      for (let k=0;k<2;k++){ const pts = [];
        for (let i=0;i<33;i++){ const b = SL.edge[0] + (k*33 + i)*2; pts.push([X[i], o[b], o[b+1], Math.exp(o[b + 132])]); }
        edges.push({pts}); }
      postMessage({type:'result', id:m.id, lanes, edges, ms: performance.now()-t0});
    }
  } catch(e){ postMessage({type:'error', id:m.id, message: String(e && e.message || e)}); }
};

// Reads the words on a sign crop off the main thread with PaddleOCR (PP-OCRv6 tiny, Apache 2.0):
// a text finder (det) marks where the words are, then a reader (rec) reads each line.
// Input: an RGBA crop. Output: lines of text with confidence and box, in reading order.
let det = null, rec = null, dict = null, ascii = null, backend = 'cpu';
const MEAN = [0.485, 0.456, 0.406], STD = [0.229, 0.224, 0.225];

async function make(buf, eps){ return ort.InferenceSession.create(buf, {executionProviders: eps, graphOptimizationLevel: 'all'}); }

// bilinear sample of the RGBA crop
function sample(px, W, H, x, y, c){
  x = Math.max(0, Math.min(W-1.001, x)); y = Math.max(0, Math.min(H-1.001, y));
  const x0 = x|0, y0 = y|0, fx = x-x0, fy = y-y0, i = (y0*W + x0)*4 + c;
  const a = px[i], b = px[i+4], d = px[i+W*4], e = px[i+W*4+4];
  return (a*(1-fx) + b*fx)*(1-fy) + (d*(1-fx) + e*fx)*fy;
}

async function findText(px, W, H){
  const s = Math.min(1, 640/Math.max(W, H));
  const w = Math.max(32, Math.round(W*s/32)*32), h = Math.max(32, Math.round(H*s/32)*32), N = w*h;
  const x = new Float32Array(3*N);
  // the model was trained on BGR pictures
  for (let j=0;j<h;j++) for (let i=0;i<w;i++){
    const sx = (i+0.5)*W/w-0.5, sy = (j+0.5)*H/h-0.5, k = j*w+i;
    for (let c=0;c<3;c++) x[c*N+k] = (sample(px, W, H, sx, sy, 2-c)/255 - MEAN[c])/STD[c];
  }
  const o = await det.run({[det.inputNames[0]]: new ort.Tensor('float32', x, [1,3,h,w])});
  const t = o[det.outputNames[0]], p = await (t.getData ? t.getData() : t.data);
  // connected blobs above 0.2 are words or lines of words
  const lab = new Int32Array(N), boxes = [], stack = [];
  for (let k0=0;k0<N;k0++){
    if (p[k0] <= 0.2 || lab[k0]) continue;
    let n = 0, sum = 0, x0 = w, y0 = h, x1 = 0, y1 = 0; stack.push(k0); lab[k0] = 1;
    while (stack.length){
      const k = stack.pop(), i = k % w, j = (k / w)|0; n++; sum += p[k];
      if (i<x0) x0 = i; if (i>x1) x1 = i; if (j<y0) y0 = j; if (j>y1) y1 = j;
      if (i>0 && !lab[k-1] && p[k-1]>0.2){ lab[k-1] = 1; stack.push(k-1); }
      if (i<w-1 && !lab[k+1] && p[k+1]>0.2){ lab[k+1] = 1; stack.push(k+1); }
      if (j>0 && !lab[k-w] && p[k-w]>0.2){ lab[k-w] = 1; stack.push(k-w); }
      if (j<h-1 && !lab[k+w] && p[k+w]>0.2){ lab[k+w] = 1; stack.push(k+w); }
    }
    if (n < 10 || sum/n < 0.4) continue;
    // the finder marks a shrunk core of each word: grow it back out (like PaddleOCR's unclip)
    const bh = y1-y0+1, u = bh*0.9;
    boxes.push({x0: Math.max(0, (x0-u)*W/w), y0: Math.max(0, (y0-u)*H/h), x1: Math.min(W, (x1+1+u)*W/w), y1: Math.min(H, (y1+1+u)*H/h), score: sum/n});
  }
  return boxes;
}

async function readLine(px, W, H, b){
  const bw = b.x1-b.x0, bh = b.y1-b.y0; if (bw < 4 || bh < 4) return null;
  const rh = 48, rw = Math.max(16, Math.min(960, Math.round(rh*bw/bh))), N = rh*rw, x = new Float32Array(3*N);
  for (let j=0;j<rh;j++) for (let i=0;i<rw;i++){
    const sx = b.x0 + (i+0.5)*bw/rw - 0.5, sy = b.y0 + (j+0.5)*bh/rh - 0.5, k = j*rw+i;
    for (let c=0;c<3;c++) x[c*N+k] = sample(px, W, H, sx, sy, 2-c)/127.5 - 1;
  }
  const o = await rec.run({[rec.inputNames[0]]: new ort.Tensor('float32', x, [1,3,rh,rw])});
  const t = o[rec.outputNames[0]], a = await (t.getData ? t.getData() : t.data), C = t.dims[2], T = t.dims[1];
  // greedy CTC decode, letters limited to the ones on US signs
  let text = '', conf = 0, n = 0, prev = 0;
  for (let s=0;s<T;s++){
    let best = 0, bv = a[s*C];
    for (let c=1;c<C;c++){ if (!ascii[c]) continue; const v = a[s*C+c]; if (v > bv){ bv = v; best = c; } }
    if (best && best !== prev){ text += best === C-1 ? ' ' : dict[best-1]; conf += bv; n++; }
    prev = best;
  }
  text = text.trim(); if (!text) return null;
  return {text, conf: conf/n, box: [b.x0, b.y0, bw, bh]};
}

onmessage = async (ev) => {
  const m = ev.data;
  try {
    if (m.type === 'init'){
      importScripts(m.base+'lib/ort.wasm.min.js');
      ort.env.wasm.wasmPaths = m.base+'lib/'; ort.env.wasm.numThreads = 1;
      dict = m.dict; const C = dict.length + 2; ascii = new Uint8Array(C);
      for (let c=1;c<C-1;c++){ const ch = dict[c-1]; ascii[c] = ch.length === 1 && ch.charCodeAt(0) >= 33 && ch.charCodeAt(0) < 127 ? 1 : 0; }
      ascii[C-1] = 1; // space
      det = await make(m.det, ['wasm']); rec = await make(m.rec, ['wasm']);
      postMessage({type:'ready', backend});
    } else if (m.type === 'read'){
      const t0 = performance.now(), px = new Uint8ClampedArray(m.px), W = m.W, H = m.H;
      const boxes = await findText(px, W, H), lines = [];
      boxes.sort((a, b) => b.score - a.score); boxes.length = Math.min(boxes.length, 8);
      for (const b of boxes){ const r = await readLine(px, W, H, b); if (r) lines.push(r); }
      // reading order: top to bottom, then left to right within a row
      lines.sort((a, b) => Math.abs(a.box[1]-b.box[1]) < Math.min(a.box[3], b.box[3])*0.5 ? a.box[0]-b.box[0] : a.box[1]-b.box[1]);
      postMessage({type:'result', id:m.id, lines, ms: performance.now()-t0});
    }
  } catch(e){ postMessage({type:'error', id:m.id, message: String(e && e.message || e)}); }
};

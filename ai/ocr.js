// Reads the words on a sign crop with PaddleOCR (PP-OCRv6 tiny, Apache-2.0): a text finder (det) marks where the words
// are, then a reader (rec) reads each line. Small enough to always run on the processor.
// In: an RGBA crop; at: a place [x0, y0, x1, y1] (0..1 of the crop) to read whatever the finder says. Out: lines of text with confidence and box, in reading order.
{
let det = null, rec = null, dict = null, ascii = null;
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
    for (let c=0;c<3;c++) x[c*N+k] = (sample(px, W, H, sx, sy, 2-c)/255 - IMNET[0][c])/IMNET[1][c];
  }
  const o = await det.run({[det.inputNames[0]]: new ort.Tensor('float32', x, [1,3,h,w])});
  const t = o[det.outputNames[0]], p = await (t.getData ? t.getData() : t.data);
  // connected blobs above a level are words or lines of words
  const blobs = (level, B) => { const lab = new Uint8Array(N), out = [], stack = [], on = (i, j) => i >= B.x0 && i <= B.x1 && j >= B.y0 && j <= B.y1 && !lab[j*w + i] && p[j*w + i] > level;
    for (let j0=B.y0;j0<=B.y1;j0++) for (let i0=B.x0;i0<=B.x1;i0++){ if (!on(i0, j0)) continue;
      let n = 0, sum = 0, x0 = w, y0 = h, x1 = 0, y1 = 0; stack.push(j0*w + i0); lab[j0*w + i0] = 1;
      while (stack.length){ const k = stack.pop(), i = k % w, j = (k / w)|0; n++; sum += p[k];
        if (i<x0) x0 = i; if (i>x1) x1 = i; if (j<y0) y0 = j; if (j>y1) y1 = j;
        for (const [a, b] of [[i-1, j], [i+1, j], [i, j-1], [i, j+1]]) if (on(a, b)){ lab[b*w + a] = 1; stack.push(b*w + a); } }
      if (n >= 10 && sum/n >= 0.4) out.push({x0, y0, x1, y1, n, score: sum/n, level}); }
    return out; };
  // The lines of a road sign stand so close that they often run into one blob, and a blob of three lines reads as nonsense. Where a higher level parts it into
  // blobs above each other, those are the lines (blobs beside each other are words of one line and stay together).
  const rows = L => { const R = []; for (const b of L.sort((a, c) => c.y1 - c.y0 - a.y1 + a.y0)){ const r = R.find(r => Math.min(r.y1, b.y1) - Math.max(r.y0, b.y0) + 1 > 0.5*(b.y1 - b.y0 + 1)); if (r){ r.x0 = Math.min(r.x0, b.x0); r.x1 = Math.max(r.x1, b.x1); r.y0 = Math.min(r.y0, b.y0); r.y1 = Math.max(r.y1, b.y1); r.n += b.n; } else R.push({...b}); } return R; };
  const part = b => { if (b.y1 - b.y0 < 5) return [b]; for (const level of [0.35, 0.5, 0.65, 0.8]){ if (level <= b.level) continue; const R = rows(blobs(level, b)); if (R.length > 1) return R.flatMap(part); } return [b]; };
  const cores = blobs(0.2, {x0: 0, y0: 0, x1: w-1, y1: h-1}).flatMap(part);
  // the finder marks a shrunk core of each word: grow it back out (like PaddleOCR's unclip), but not over the next line
  return cores.map(b => { const u = (b.y1 - b.y0 + 1)*(0.6 + 1.5*b.level), side = (c, up) => c !== b && Math.min(c.x1, b.x1) > Math.max(c.x0, b.x0) && (up ? c.y1 < b.y0 : c.y0 > b.y1), over = cores.filter(c => side(c, true)).map(c => b.y0 - c.y1), under = cores.filter(c => side(c, false)).map(c => c.y0 - b.y1), up = Math.min(u, ...over.map(g => g*0.62)), down = Math.min(u, ...under.map(g => g*0.62));
    return {x0: Math.max(0, (b.x0-u)*W/w), y0: Math.max(0, (b.y0-up)*H/h), x1: Math.min(W, (b.x1+1+u)*W/w), y1: Math.min(H, (b.y1+1+down)*H/h), score: b.score}; });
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


AI.ocr = {
  async load(m, get, opt){
    dict = await (await fetch(base + 'models/ocr/dict.json' + tag)).json(); const C = dict.length + 2; ascii = new Uint8Array(C);
    for (let c=1;c<C-1;c++){ const ch = dict[c-1]; ascii[c] = ch.length === 1 && ch.charCodeAt(0) >= 33 && ch.charCodeAt(0) < 127 ? 1 : 0; }
    ascii[C-1] = 1; // space
    det = await ort.InferenceSession.create(await get(['models/ocr/det.onnx']), opt); rec = await ort.InferenceSession.create(await get(['models/ocr/rec.onnx']), opt); },
  async run(m){
    const px = new Uint8ClampedArray(m.px), W = m.W, H = m.H, boxes = await findText(px, W, H), lines = [];
    boxes.sort((a, b) => b.score - a.score); boxes.length = Math.min(boxes.length, 8);
    for (const b of boxes){ const r = await readLine(px, W, H, b); if (r) lines.push(r); }
    // reading order: top to bottom (by the middle of each line: a large number's box begins above the small words over it), then left to right within a row
    const mid = l => l.box[1] + l.box[3]/2; lines.sort((a, b) => Math.abs(mid(a) - mid(b)) < Math.min(a.box[3], b.box[3])*0.5 ? a.box[0]-b.box[0] : mid(a) - mid(b));
    const a = m.at, there = a ? await readLine(px, W, H, {x0: a[0]*W, y0: a[1]*H, x1: a[2]*W, y1: a[3]*H}) : null;
    return [{lines, there}, []]; }};
}

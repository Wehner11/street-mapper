// Cars, people, bikes, stop signs, hydrants (COCO-SSD, lite MobileNetV2, Apache-2.0). The same weights as the
// TensorFlow.js version the app used before, converted by tools/det2onnx.py so it runs on the one shared engine.
// In: RGBA pixels of any size. Out: [{class, score, bbox: [x, y, w, h]}] in those pixels.
{
const NAMES = {1:'person', 2:'bicycle', 3:'car', 4:'motorcycle', 6:'bus', 8:'truck', 10:'traffic light', 11:'fire hydrant', 13:'stop sign', 14:'parking meter', 15:'bench', 64:'potted plant'};
const x = new Float32Array(3*300*300);
AI.cars = {test: [640, 360],
  files: () => ['models/det/cars.onnx'],
  feed(d, m){   // to 300x300 the way TensorFlow does it (the model learned on pictures scaled like this)
    const {w, h} = m, N = 90000, kx = w/300, ky = h/300;
    for (let j=0,i=0;j<300;j++){ const fy = j*ky, y0 = Math.floor(fy), y1 = Math.min(h-1, y0+1), b = fy - y0;
      for (let k=0;k<300;k++,i++){ const fx = k*kx, x0 = Math.floor(fx), x1 = Math.min(w-1, x0+1), a = fx - x0;
        const p = (y0*w + x0)*4, q = (y0*w + x1)*4, r = (y1*w + x0)*4, s = (y1*w + x1)*4;
        for (let c=0;c<3;c++){ const t = d[p+c] + (d[q+c] - d[p+c])*a, u = d[r+c] + (d[s+c] - d[r+c])*a; x[i + c*N] = (t + (u - t)*b)*0.007843137718737125 - 1; } } }
    return {image: new ort.Tensor('float32', x, [1,3,300,300])}; },
  async answer(out, m){
    const B = out.boxes.data, S = out.scores.data, min = m.min || 0.45, all = [];
    for (let i=0;i<1917;i++){ let s = 0, c = -1; for (let k=0;k<90;k++){ const v = S[i*90+k]; if (v > s){ s = v; c = k; } } if (s > min) all.push({s, c, i}); }
    all.sort((a, b) => b.s - a.s); const keep = [];
    const over = (a, b) => { const y0 = Math.max(B[a], B[b]), x0 = Math.max(B[a+1], B[b+1]), y1 = Math.min(B[a+2], B[b+2]), x1 = Math.min(B[a+3], B[b+3]);
      const i = Math.max(0, y1-y0)*Math.max(0, x1-x0), A = (B[a+2]-B[a])*(B[a+3]-B[a+1]), C = (B[b+2]-B[b])*(B[b+3]-B[b+1]); return A > 0 && C > 0 ? i/(A + C - i) : 0; };
    for (const d of all){ if (keep.length >= 20) break; if (!keep.some(k => over(k.i*4, d.i*4) >= min)) keep.push(d); }
    return [{r: keep.map(({s, c, i}) => { const o = i*4; return {class: NAMES[c+1] || 'other', score: s, bbox: [B[o+1]*m.w, B[o]*m.h, (B[o+3]-B[o+1])*m.w, (B[o+2]-B[o])*m.h]}; })}, []]; }};
}

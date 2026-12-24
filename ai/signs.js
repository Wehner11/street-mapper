// Traffic sign and traffic light finder (tinylens D-FINE base, Apache-2.0).
// In: a 640x640 tile of the picture above the road. Out: boxes {c: 0 sign | 1 light, s: score, x0, y0, x1, y1} in tile pixels.
AI.signs = {test: [640, 640], x: null, proof: ['scores'], sorted: true,
  files: () => ['models/sl/signlight.onnx'],
  feed(d){ this.x = planes(d, 640, 640, null, null, this.x); return {pixel_values: new ort.Tensor('float32', this.x, [1,3,640,640])}; },
  async answer(out, m){ const S = 640, sc = out.scores.data, bx = out.boxes.data, thr = m.thr || 0.3, dets = [];
    for (let q=0;q<300;q++) for (let c=0;c<2;c++){ const s = sc[q*2+c]; if (s < thr) continue;
      const cx = bx[q*4]*S, cy = bx[q*4+1]*S, w = bx[q*4+2]*S, h = bx[q*4+3]*S;
      if (w > S*0.6 || h > S*0.6) continue;   // a box over most of the tile is the whole scene, not one sign
      dets.push({c, s, x0: cx-w/2, y0: cy-h/2, x1: cx+w/2, y1: cy+h/2}); }
    dets.sort((a, b) => b.s - a.s); const keep = [];
    for (const a of dets) if (!keep.some(k => k.c === a.c && iou(a, k) > 0.5)) keep.push(a);
    return [{dets: keep.slice(0, 40)}, []]; }};
function iou(a, b){ const ix = Math.max(0, Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0)), iy = Math.max(0, Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0)), I = ix*iy;
  return I / Math.max(1e-9, (a.x1-a.x0)*(a.y1-a.y0) + (b.x1-b.x0)*(b.y1-b.y0) - I); }

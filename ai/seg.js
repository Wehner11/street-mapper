// The scene model (SegFormer-B0, Cityscapes street classes): what every part of the picture is.
// In: RGBA pixels of any size that is a multiple of 32. Out: one class number per 4x4 block, and 'soft': the scores there of road, sidewalk, grass and
// the best of everything else, each against the winner (255 = the winner itself, 20 steps to one unit of score).
AI.seg = {test: [416, 224], x: null,
  files: (m, gpu) => [gpu ? 'models/seg/model_fp32.onnx' : 'models/seg/model.onnx'],
  feed(d, m){ this.x = planes(d, m.w, m.h, IMNET[0], IMNET[1], this.x); return {pixel_values: new ort.Tensor('float32', this.x, [1,3,m.h,m.w])}; },
  async answer(out){ const t = Object.values(out)[0], [, C, H, W] = t.dims, a = t.data, n = H*W, lab = new Uint8Array(n), best = new Float32Array(n).fill(-1e9), rest = new Float32Array(n).fill(-1e9), soft = new Uint8Array(n*4), of = [0, n, 9*n];
    for (let c=0;c<C;c++){ const o = c*n, g = c === 0 || c === 1 || c === 9; for (let i=0;i<n;i++){ const v = a[o+i]; if (v > best[i]){ best[i] = v; lab[i] = c; } if (!g && v > rest[i]) rest[i] = v; } }
    for (let i=0;i<n;i++) for (let k=0;k<4;k++) soft[i*4+k] = Math.max(0, Math.round(255 + 20*((k < 3 ? a[of[k]+i] : rest[i]) - best[i])));
    return [{lab, W, H, soft}, [lab.buffer, soft.buffer]]; }};

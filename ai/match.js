// Which official sign is it? Our own sign matcher (3.6 MB): crops of signs in, for each how much it looks like every one of the
// 1,082 drawings of the federal catalogue (-1..1), and like four more things: no sign at all, a sign of another kind, the back of a
// sign, a traffic light. The catalogue shows one of the two ways an arrow can point, so every crop is also looked at mirrored.
// In: crops of 64x64 (RGBA, one below the other). Out: fit, one row of 2 x 1,086 per crop (as it is, then mirrored), in the order of
// models/sl/match1.json.
AI.match = {test: [64, 64], proof: ['fit'],
  files: () => ['models/sl/match1.onnx'],
  feed(d){ const N = 64, n = d.length/(4*N*N), x = new Uint8Array(2*n*3*N*N), half = n*3*N*N;
    for (let k=0;k<n;k++) for (let r=0;r<N;r++) for (let c=0;c<N;c++){ const i = ((k*N + r)*N + c)*4, a = ((k*N + r)*N + c)*3, b = half + ((k*N + r)*N + N-1-c)*3;
      x[a] = x[b] = d[i]; x[a+1] = x[b+1] = d[i+1]; x[a+2] = x[b+2] = d[i+2]; }
    return {x: new ort.Tensor('uint8', x, [2*n, N, N, 3])}; },
  async answer(out){ const f = out.fit.data, [m, w] = out.fit.dims, n = m/2, r = new Float32Array(m*w);
    for (let k=0;k<n;k++){ r.set(f.subarray(k*w, (k+1)*w), 2*k*w); r.set(f.subarray((n+k)*w, (n+k+1)*w), (2*k+1)*w); }
    return [{fit: r, n}, [r.buffer]]; }};

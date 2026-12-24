// TwinLiteNet (trained on BDD100K dashcam video, MIT): lane paint and drivable road per pixel. The stand-in when the
// main lane model cannot run. In: a 640x360 crop of the road. Out: paint and road probabilities (0..255).
AI.lane = {test: [640, 360], x: null,
  files: () => ['models/lane/twinlite.onnx'],
  feed(d){ this.x = planes(d, 640, 360, null, null, this.x); return {img: new ort.Tensor('float32', this.x, [1,3,360,640])}; },
  async answer(out){ const a = Object.values(out)[0].data, N = 640*360, da = new Uint8Array(N), ll = new Uint8Array(N); for (let i=0;i<N;i++){ da[i] = a[i]*255; ll[i] = a[N+i]*255; } return [{da, ll, W: 640, H: 360}, [da.buffer, ll.buffer]]; }};

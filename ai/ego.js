// The main lane-line model: "slim v2", our own small decoder on EgoLanes' image reader (EgoLanes: Autoware Foundation,
// VisionPilot, Apache-2.0; see tools/slim_lanes). ?full in the page address loads the original 104 MB EgoLanes instead.
// In: the app's wide road view (16:9 crop) squeezed to 640x320. Out: three 160x80 maps (0..255): left line of the
// car's lane, right line of the car's lane, every other lane line.
AI.ego = {test: [640, 320], x: null,
  files(m){ this.variant = m.full ? '-full' : ''; return m.full ? [0,1,2].map(i => 'models/ego/egolanes.part' + i) : ['models/ego/slim.onnx']; },
  feed(d){ this.x = planes(d, 640, 320, IMNET[0], IMNET[1], this.x); return {input: new ort.Tensor('float32', this.x, [1,3,320,640])}; },
  async answer(out){ const a = Object.values(out)[0].data, n = 3*160*80, maps = new Uint8Array(n); for (let i=0;i<n;i++) maps[i] = 255/(1 + Math.exp(-a[i])); return [{maps}, [maps.buffer]]; }};

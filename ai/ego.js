// The main lane-line model: "slim v2", our own small decoder on EgoLanes' image reader (EgoLanes: Autoware Foundation,
// VisionPilot, Apache-2.0; see tools/slim_lanes). ?full in the page address loads the original 104 MB EgoLanes instead.
// In: the app's wide road view (16:9 crop) squeezed to 640x320. Out: 160x80 maps (0..255): 0 left line of the
// car's lane, 1 right line of it, 2 every painted line; v3 also: 3 the road's edge, 4 road, 5 vehicles, 6 the own car (dash, hood).
AI.ego = {test: [640, 320], x: null,
  files(m){ this.variant = m.full ? '-full' : ''; return m.full ? [0,1,2].map(i => 'models/ego/egolanes.part' + i) : ['models/ego/slim3.onnx']; },
  feed(d){ this.x = planes(d, 640, 320, IMNET[0], IMNET[1], this.x); return {input: new ort.Tensor('float32', this.x, [1,3,320,640])}; },
  async answer(out){ const a = Object.values(out)[0].data, n = a.length, maps = new Uint8Array(n); for (let i=0;i<n;i++) maps[i] = 255/(1 + Math.exp(-a[i])); return [{maps}, [maps.buffer]]; }};

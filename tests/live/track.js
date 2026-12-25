// A made-up drive whose every line, sign and movement is known: the road (metres), where the car is at any time, and
// what the phone's sensors would say. Shared by render.js (draws it), cam.js (plays it to the app) and run.js (marks it).
const TRACK = (() => {
  const D = Math.PI/180, wrap = a => Math.atan2(Math.sin(a), Math.cos(a)), T = {};
  // the road's centre line: [length, curvature], right bends positive
  const ROAD = [[150, 0], [175, 1/250], [130, 0], [110, -1/180], [260, 0]], H0 = 20*D;
  const C = [[0, 0, H0]]; for (const [len, k] of ROAD) for (let i=0;i<len;i++){ const [e, n, h] = C[C.length-1], m = h + k/2; C.push([e + Math.sin(m), n + Math.cos(m), h + k]); }
  T.len = C.length - 1;
  T.road = s => { s = Math.max(0, Math.min(T.len - 1e-6, s)); const i = Math.floor(s), f = s - i, a = C[i], b = C[i+1]; return {e: a[0] + (b[0]-a[0])*f, n: a[1] + (b[1]-a[1])*f, h: a[2] + (b[2]-a[2])*f}; };
  T.at = (s, x) => { const r = T.road(s); return [r.e + Math.cos(r.h)*x, r.n - Math.sin(r.h)*x]; };          // x metres right of the centre line
  T.near = (e, n) => { let b = 1e9, j = 0; for (let i=0;i<C.length;i+=4){ const d = (C[i][0]-e)**2 + (C[i][1]-n)**2; if (d < b){ b = d; j = i; } } for (let i=Math.max(0, j-4);i<=Math.min(C.length-1, j+4);i++){ const d = (C[i][0]-e)**2 + (C[i][1]-n)**2; if (d <= b){ b = d; j = i; } }
    const c = C[j], de = e - c[0], dn = n - c[1]; return {s: j + de*Math.sin(c[2]) + dn*Math.cos(c[2]), x: de*Math.cos(c[2]) - dn*Math.sin(c[2])}; };
  // paint: x offset, colour, solid or dashed, and where it is interrupted (the junction)
  T.J = {s0: 640, s1: 660, stop: 634, walk: [636, 639]};
  T.lines = [{x: 0, y: 1, dbl: 1}, {x: 3.6, y: 0, dash: 1}, {x: 7.2, y: 0}, {x: -3.6, y: 0, dash: 1}, {x: -7.2, y: 0}];
  T.curb = {x: 9, s0: 470};                                                                                  // concrete curb and sidewalk both sides from here; gravel and grass before
  T.signs = [{s: 75, x: 10, kind: 'speed', n: 45}, {s: 140, x: 10, kind: 'curve'}, {s: 262, x: 10, kind: 'speed', n: 35}, {s: 400, x: 10, kind: 'noparking'}, {s: 560, x: 11, kind: 'signal'}, {s: 700, x: 11, kind: 'speed', n: 30}];
  T.lights = [{s: 664, x: 1.8}, {s: 664, x: 5.4}];
  T.mast = {s: 664, x: 11.5};
  T.trees = []; { let q = 11; const r = () => (q = (q*16807) % 2147483647)/2147483647; for (let s=5;s<T.len+140;s+=9) for (const side of [-1, 1]) if (r() < 0.6 && !(s > 625 && s < 680)) T.trees.push({s: s + r()*6, x: side*(15 + r()*22), h: 5 + r()*7, w: 2.5 + r()*3}); }
  // the car: [seconds, acceleration]; it brakes for the signal, waits, drives on
  const A = [[7, 0], [4, 1.5], [6, 0], [5, -0.8], [13.25, 0], [4.55, -3.52], [4, 0], [6, 2.2], [3, 0]]; const V0 = 14; T.dur = A.reduce((a, b) => a + b[0], 0);
  const sv = t => { let v = V0, s = 6; for (const [d, a] of A){ const u = Math.min(d, Math.max(0, t)); s += v*u + a*u*u/2; v += a*u; t -= u; if (t <= 0) return [s, Math.max(0, v), a]; } return [s, v, 0]; };
  const ease = (a, b, s) => { const k = Math.max(0, Math.min(1, (s-a)/(b-a))); return k*k*(3 - 2*k); };
  T.laneX = s => 1.8 + 3.6*ease(330, 400, s) - 3.6*ease(500, 570, s);
  T.car = t => { const [s, v, a] = sv(t), as = (v - sv(Math.max(0, t - 0.6))[1])/0.6, x = T.laneX(s), dx = T.laneX(s + 0.5) - T.laneX(s - 0.5), r = T.road(s), p = T.at(s, x);
    return {s, x, v, a, e: p[0], n: p[1], h: r.h + Math.atan(dx), pitch: (0.25*Math.sin(t*9.1) + 0.18*Math.sin(t*14.3 + 1))*D*Math.min(1, v/6) + as*0.25*D}; };
  // the phone in its mount: height, tilt down, turned a little to the right
  T.cam = {h: 1.32, down: 4*D, aim: 2*D, roll: 1*D, w: 1080, hpx: 1920, f: 1478};
  T.pose = t => { const c = T.car(t); return {...c, hd: c.h + T.cam.aim, down: T.cam.down - c.pitch}; };
  T.rate = t => wrap(T.pose(t + 0.02).hd - T.pose(t - 0.02).hd)/0.04;
  T.dip = t => (T.pose(t + 0.004).down - T.pose(t - 0.004).down)/0.008;
  // what the ground really is at a spot: road, sidewalk or grass (dirt beside the pavement counts as grass)
  T.ground = (s, x) => { const a = Math.abs(x), J = T.J; if (a <= 8.4 || s >= J.s0 && s <= J.s1 && a <= 90) return 'road'; const curb = s >= T.curb.s0 && !(s > J.s0 - 4 && s < J.s1 + 4); if (curb && a <= 9.16) return 'road'; return curb && a >= 10.6 && a <= 12.4 ? 'sidewalk' : 'grass'; };
  T.wrap = wrap; T.D = D;
  return T;
})();
if (typeof module !== 'undefined') module.exports = TRACK;

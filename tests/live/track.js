// A made-up drive whose every line, sign and movement is known: the road (metres), where the car is at any time, and
// what the phone's sensors would say. Shared by render.js (draws it), cam.js (plays it to the app) and run.js (marks it).
// Three roads, picked by the drive's name (day, night: the first; hwy_day, hwy_night; res_day, res_night; in node: argument 1 or ROAD=...):
//   town  five lanes, double yellow in the middle, gravel then curbs, one junction with lights. Flat, empty.
//   hwy   a divided highway: four lanes and an exit lane that leaves, a concrete wall in the middle, traffic all round, gentle hills. Plan below.
//   res   a street with no lines at all: curbs, sidewalks, parked cars, driveways, a stop sign, a dead end with a round turning place, 5% hills.
const TRACK = (() => {
  const D = Math.PI/180, wrap = a => Math.atan2(Math.sin(a), Math.cos(a)), T = {};
  const ASKED = typeof location !== 'undefined' ? new URLSearchParams(location.search).get('drive') : typeof process !== 'undefined' ? process.env.ROAD || process.argv[2] : ''; T.name = (/^(hwy|res)/.exec(ASKED || '') || ['town'])[0];
  // A minute of a real road (real_<name>; its folder holds track.json: where the car and the camera really were, the phone's gyro and accelerometer, the GPS fixes).
  // What is painted or stands there nobody has written down: the marks stay empty, the map is looked at by laying it over the pictures (tests/live/over.py).
  if (/^real/.test(ASKED || '')){ T.name = 'real'; let J; if (typeof XMLHttpRequest !== 'undefined'){ const q = new XMLHttpRequest(); q.open('GET', `/.wt/live/${ASKED}/track.json`, false); q.send(); J = JSON.parse(q.responseText); } else J = JSON.parse(require('fs').readFileSync(require('path').join(__dirname, '../../.wt/live', ASKED, 'track.json')));
    const P = J.P, S = [0], hz = (P.length - 1)/(P[P.length-1][0] - P[0][0]); for (let i=1;i<P.length;i++) S.push(S[i-1] + Math.hypot(P[i][1] - P[i-1][1], P[i][2] - P[i-1][2]));
    const row = t => { const u = Math.max(0, Math.min(P.length - 1.001, (t - P[0][0])*hz)), i = Math.floor(u), f = u - i; return P[i].map((v, k) => v + (P[i+1][k] - v)*f).concat(S[i] + (S[i+1] - S[i])*f); }, total = S[S.length-1];
    // the way driven, a point every metre (straight on before its start and after its end): [e, n, way it goes, height]
    const C = [], at = s => { let a = 0, b = S.length - 1; while (b - a > 1){ const m = (a + b) >> 1; if (S[m] <= s) a = m; else b = m; } const f = S[b] > S[a] ? (s - S[a])/(S[b] - S[a]) : 0; return [1, 2, 6, 3].map(k => P[a][k] + (P[b][k] - P[a][k])*f); }, B0 = 30, B1 = 150, first = at(0), end = at(total), gr = (at(Math.min(total, 15))[3] - first[3])/15, gz = (end[3] - at(Math.max(0, total - 15))[3])/15;
    for (let s=-B0;s<=total + B1;s++) C.push(s < 0 ? [first[0] + Math.sin(first[2])*s, first[1] + Math.cos(first[2])*s, first[2], first[3] + gr*s] : s > total ? [end[0] + Math.sin(end[2])*(s - total), end[1] + Math.cos(end[2])*(s - total), end[2], end[3] + gz*(s - total)] : at(s));
    const cl = s => { const u = Math.max(0, Math.min(C.length - 1.001, s + B0)), i = Math.floor(u), f = u - i; return C[i].map((v, k) => v + (C[i+1][k] - v)*f); };
    T.len = total; T.z = s => cl(s)[3]; T.grade = s => (T.z(s + 4) - T.z(s - 4))/8; T.road = s => { const c = cl(s); return {e: c[0], n: c[1], h: c[2]}; }; T.at = (s, x) => { const c = cl(s); return [c[0] + Math.cos(c[2])*x, c[1] - Math.sin(c[2])*x]; };
    T.near = (e, n) => { let b = 1e18, j = 0; for (let i=0;i<C.length;i++){ const d = (C[i][0]-e)**2 + (C[i][1]-n)**2; if (d < b){ b = d; j = i; } } const c = C[j], de = e - c[0], dn = n - c[1]; return {s: j - B0 + de*Math.sin(c[2]) + dn*Math.cos(c[2]), x: de*Math.cos(c[2]) - dn*Math.sin(c[2])}; };
    T.X = (l, s) => typeof l.x === 'function' ? l.x(s) : l.x; T.cam = J.cam; T.dur = P[P.length-1][0]; T.D = D; T.wrap = wrap; T.J = null; T.gap = () => false; T.ground = () => 'any'; for (const k of ['lines', 'edges', 'verges', 'signs', 'lights', 'trees', 'walls', 'walks', 'strips', 'ix', 'marks', 'cars']) T[k] = [];
    T.sv = t => { const r = row(t); return [r[10], r[4], r[5]]; }; T.car = t => { const r = row(t); return {s: r[10], x: 0, v: r[4], a: r[5], e: r[1], n: r[2], z: r[3], grade: T.grade(r[10]), h: r[6], pitch: 0}; };
    const held = (A, t) => { let a = 0, b = A.length - 1; while (b - a > 1){ const m = (a + b) >> 1; if (A[m] <= t) a = m; else b = m; } return a; };   // (the newest reading a phone would have then)
    // (some drives have only ten gyroscope readings a second; a phone gives sixty: there, in between)
    const spun = t => { let a = held(J.gt, t), b = a; while (b < J.gt.length - 1 && J.gt[b] <= t) b++; const d = J.gt[b] - J.gt[a]; return d > 0.03 ? J.g[a].map((v, i) => v + (J.g[b][i] - v)*Math.max(0, Math.min(1, (t - J.gt[a])/d))) : J.g[a]; };
    T.pose = t => { const r = row(t); return {...T.car(t), hd: r[7], down: r[8], roll: r[9], imu: {rot: spun(t), acc: J.a[held(J.at, t)]}}; };
    T.rate = t => (row(t + 0.05)[7] - row(t - 0.05)[7])/0.1; T.dip = t => (row(t + 0.05)[8] - row(t - 0.05)[8])/0.1; T.fixes = J.gps.map(([t, e, n, v, c]) => ({t, e, n, v, c})); return T; }
  const ease = (a, b, s) => { const k = Math.max(0, Math.min(1, (s-a)/(b-a))); return k*k*(3 - 2*k); };
  // the road's centre line: [length, curvature], right bends positive
  const ROAD = {town: [[150, 0], [175, 1/250], [130, 0], [110, -1/180], [260, 0]], hwy: [[220, 0], [330, -1/950], [250, 0], [360, 1/1200], [400, 0]], res: [[95, 0], [70, 1/75], [120, 0], [60, -1/65], [170, 0]]}[T.name], H0 = {town: 20, hwy: 155, res: 275}[T.name]*D;
  // hills: how steep (up is positive) at some places along the road, evenly changing between them
  const HILL = {town: [[0, 0]], hwy: [[0, 0], [120, 0], [620, -0.035], [900, -0.035], [1500, 0.02]], res: [[0, 0.01], [40, 0.01], [120, -0.05], [215, -0.05], [320, 0.02], [420, 0.02], [470, 0]]}[T.name];
  const C = [[0, 0, H0]]; for (const [len, k] of ROAD) for (let i=0;i<len;i++){ const [e, n, h] = C[C.length-1], m = h + k/2; C.push([e + Math.sin(m), n + Math.cos(m), h + k]); }
  T.len = C.length - 1;
  T.grade = s => { let i = 0; while (i < HILL.length - 1 && HILL[i+1][0] < s) i++; const a = HILL[i], b = HILL[i+1]; return !b || s <= a[0] ? a[1] : a[1] + (b[1]-a[1])*(s-a[0])/(b[0]-a[0]); };
  const Z = [0]; for (let i=0;i<T.len+400;i++) Z.push(Z[i] + T.grade(i + 0.5)); T.z = s => { s = Math.max(0, Math.min(Z.length - 1.001, s)); const i = Math.floor(s); return Z[i] + (Z[i+1]-Z[i])*(s-i); };
  T.road = s => { s = Math.max(0, Math.min(T.len - 1e-6, s)); const i = Math.floor(s), f = s - i, a = C[i], b = C[i+1]; return {e: a[0] + (b[0]-a[0])*f, n: a[1] + (b[1]-a[1])*f, h: a[2] + (b[2]-a[2])*f}; };
  T.at = (s, x) => { const r = T.road(s); return [r.e + Math.cos(r.h)*x, r.n - Math.sin(r.h)*x]; };          // x metres right of the centre line
  T.near = (e, n) => { let b = 1e9, j = 0; for (let i=0;i<C.length;i+=4){ const d = (C[i][0]-e)**2 + (C[i][1]-n)**2; if (d < b){ b = d; j = i; } } for (let i=Math.max(0, j-4);i<=Math.min(C.length-1, j+4);i++){ const d = (C[i][0]-e)**2 + (C[i][1]-n)**2; if (d <= b){ b = d; j = i; } }
    const c = C[j], de = e - c[0], dn = n - c[1]; return {s: j + de*Math.sin(c[2]) + dn*Math.cos(c[2]), x: de*Math.cos(c[2]) - dn*Math.sin(c[2])}; };
  // paint: x offset (a number, or a function of s), colour, solid or dashed (dot: short dashes), from s0 to s1; and where it is interrupted (the junction)
  T.X = (l, s) => typeof l.x === 'function' ? l.x(s) : l.x; const ROADS = {};
  // Arrows on the pavement as the federal manual draws them: straight 2.9 m long, turning 2.44 m, both in one 3.89 m; the head 1.35 m wide, the shaft 0.2 m. Outlines [x, y]: x to the right, y along the lane from the arrow's foot.
  T.arrow = sub => { const O = [], tip = (y, l) => [[-0.1, 0], [0.1, 0], [0.1, y], [0.675, y], [0, l], [-0.675, y], [-0.1, y]], turn = (k, y) => { const a = []; for (let q=0;q<=90;q+=15) a.push([k*(-0.75 + 0.85*Math.cos(q*T.D)), y + 0.85*Math.sin(q*T.D)]); const i = []; for (let q=90;q>=0;q-=15) i.push([k*(-0.75 + 0.65*Math.cos(q*T.D)), y + 0.65*Math.sin(q*T.D)]);
      return [[k*0.1, 0], ...a, [-0.75*k, y + 1.425], [-1.8*k, y + 0.75], [-0.75*k, y + 0.075], ...i, [-0.1*k, 0]]; };
    const mid = /\+/.test(sub) ? (/left/.test(sub) ? -0.56 : 0.56) : /left/.test(sub) ? -0.85 : /right/.test(sub) ? 0.85 : 0; const all = O => O.map(P => P.map(([x, y]) => [x - mid, y]));   // (painted so that the whole arrow, not its shaft, is in the middle of the lane)
    if (/straight/.test(sub)) O.push(/\+/.test(sub) ? tip(2.82, 3.89) : tip(1.83, 2.9)); if (/left/.test(sub)) O.push(turn(1, 1)); if (/right/.test(sub)) O.push(turn(-1, 1)); return {O: all(O), len: /straight/.test(sub) ? (/\+/.test(sub) ? 3.89 : 2.9) : 2.44}; };
  const AR = (s, x, sub) => ({kind: 'arrow', sub, s, x});
  ROADS.town = () => {
  T.J = {s0: 640, s1: 660, stop: 634, walk: [636, 639]};
  T.lines = [{x: 0, y: 1, dbl: 1}, {x: 3.6, y: 0, dash: 1}, {x: 7.2, y: 0}, {x: -3.6, y: 0, dash: 1}, {x: -7.2, y: 0}];
  T.curb = {x: 9, s0: 470};                                                                                  // concrete curb and sidewalk both sides from here; gravel and grass before
  T.signs = [{s: 75, x: 10, kind: 'speed', n: 45}, {s: 140, x: 10, kind: 'curve'}, {s: 262, x: 10, kind: 'speed', n: 35}, {s: 400, x: 10, kind: 'noparking'}, {s: 560, x: 11, kind: 'signal'}, {s: 700, x: 11, kind: 'speed', n: 30}];
  T.lights = [{s: 664, x: 1.8}, {s: 664, x: 5.4}];
  T.mast = {s: 664, x: 11.5};
  T.trees = []; { let q = 11; const r = () => (q = (q*16807) % 2147483647)/2147483647; for (let s=5;s<T.len+140;s+=9) for (const side of [-1, 1]) if (r() < 0.6 && !(s > 625 && s < 680)) T.trees.push({s: s + r()*6, x: side*(15 + r()*22), h: 5 + r()*7, w: 2.5 + r()*3}); }
  T.laneX = s => 1.8 + 3.6*ease(330, 400, s) - 3.6*ease(500, 570, s);
  // the car: [seconds, acceleration]; it brakes for the signal, waits, drives on
  T.A = [[7, 0], [4, 1.5], [6, 0], [5, -0.8], [13.25, 0], [4.55, -3.52], [4, 0], [6, 2.2], [3, 0]]; T.V0 = 14;
  // for the marks: curbs, sidewalks, junctions; where the pavement just ends (a line drawn there is not called wrong); where nothing is marked
  T.edges = [1, -1].map(k => ({x: k*T.curb.x, s0: T.curb.s0, name: `curb ${k > 0 ? '+' : '-'}${T.curb.x}`})); T.verges = [1, -1].map(k => ({x: k*8.4, s0: 0, s1: T.curb.s0 + 5, tol: 0.9})); T.walks = [1, -1].map(k => ({x: k*11.5, w: 1.8, s0: T.curb.s0, name: k > 0 ? 'right' : 'left '})); T.strips = [1, -1].map(k => ({x: k*9.7, w: 3.2, s0: 0, s1: T.curb.s0 + 5}));
  T.ix = [{s: 650, x: 0, name: 'with lights'}]; T.walls = [];
  T.marks = [AR(300, 1.8, 'straight'), AR(300, 5.4, 'straight'), AR(430, 5.4, 'right'), AR(436, 1.8, 'left'), AR(588, 1.8, 'straight+left'), AR(588, 5.4, 'straight+right'), AR(615, 1.8, 'straight+left'), AR(615, 5.4, 'straight+right'), {kind: 'stop line', s: 634, x: 3.7, w: 7}, {kind: 'crosswalk', s: 637.6, x: 3.7, w: 7}];
  T.gap = s => s > T.J.stop - 1 && s < T.J.s1 + 4;
  };
  // A highway. x = 0 is the concrete wall between the two directions; ours has four lanes of 3.66 m, a fifth opens on the right at s = 640 and leaves
  // as an exit between s = 900 and 1100. Cars all round: [lane middle, metres ahead of us when the drive begins, speed, which picture].
  ROADS.hwy = () => {
    const W = 3.66, L0 = 1.9, R = L0 + 4*W, E = s => R + W*ease(640, 720, s), out = s => 34*Math.pow(Math.max(0, s - 900)/220, 2); T.out = out; T.exit = {s0: 640, s1: 720, nose: 940, end: 1090};
    T.lines = [{x: L0, y: 1, name: 'left edge, yellow'}, {x: L0 + W, y: 0, dash: 1, name: 'dashed 1|2'}, {x: L0 + 2*W, y: 0, dash: 1, name: 'dashed 2|3'}, {x: L0 + 3*W, y: 0, dash: 1, name: 'dashed 3|4'},
      {x: R, y: 0, s0: 0, s1: 640, name: 'right edge'}, {x: R, y: 0, dash: 1, dot: 1, s0: 720, s1: 880, name: 'dotted, exit lane'}, {x: R, y: 0, s0: 880, name: 'right edge past the exit'}, {x: s => E(s) + out(s), y: 0, s0: 720, s1: 1060, name: 'exit, right edge', opt: 1}, {x: s => R + 0.25 + out(s), y: 0, s0: 905, s1: 1060, name: 'exit, left edge', opt: 1},
      ...[-1.9, -1.9 - W, -1.9 - 2*W, -1.9 - 3*W].map((x, i) => ({x, y: i ? 0 : 1, dash: i === 1 || i === 2 ? 1 : 0, name: 'other side ' + i, opt: 1}))];
    T.shoulder = s => E(s) + 3 + out(s); T.edges = []; T.verges = [{x: s => T.shoulder(s), s0: 0, s1: 1090, tol: 1.2}, {x: s => R + 2.6, s0: 960, tol: 1.4}, {x: s => R + out(s) - 1.6, s0: 960, s1: 1090, tol: 1.4}, {x: -0.3, tol: 0.6}, {x: 0.3, tol: 0.6}];
    T.walls = [{x: 0, h: 0.81, w: 0.6, kind: 'jersey', name: 'concrete wall'}, {x: s => T.shoulder(s) + 0.6, h: 0.75, w: 0.1, s0: 250, s1: 560, kind: 'rail', name: 'guardrail'}]; T.walks = []; T.strips = []; T.ix = []; T.gap = () => false; T.J = null; T.curb = null;
    const S = (s, img, w, h, name, more) => ({s, x: T.shoulder(s) + 3.4, img, w, h, y: 2.1 + h/2, kind: name, ...more});
    T.signs = [S(150, 'R02-01_65', 0.91, 1.22, 'Speed limit 65'), S(330, 'R04-16', 0.91, 1.22, 'Keep right except to pass'), S(480, 'guide1', 4.6, 2.1, 'Exit 184 1/2 mile'), S(610, 'W08-13', 1.22, 1.22, 'Bridge ices before road'), S(800, 'guide2', 4.6, 2.4, 'Exit 184 right lane'), {...S(955, 'gore', 1.5, 1.5, 'Exit 184 gore'), x: R + 3.6}, {...S(1180, 'R02-01_75', 0.91, 1.22, 'Speed limit 75'), x: R + 6.4}, {...S(1290, 'shield25', 0.76, 0.76, 'Interstate 25'), x: R + 6.4}];
    T.marks = [AR(745, R + W/2, 'right'), AR(800, R + W/2, 'right'), AR(860, R + W/2, 'right')];
    T.lights = []; T.trees = []; { let q = 23; const r = () => (q = (q*16807) % 2147483647)/2147483647; for (let s=0;s<T.len+200;s+=16) if (r() < 0.45) T.trees.push({s: s + r()*9, x: 60 + r()*30, h: 4 + r()*6, w: 2.5 + r()*3}); for (let s=0;s<T.len+200;s+=16) if (r() < 0.4) T.trees.push({s: s + r()*9, x: -(36 + r()*30), h: 4 + r()*6, w: 2.5 + r()*3}); }
    T.objs = [];
    const c = i => L0 + W*(i - 0.5); T.laneX = s => c(2) + W*ease(330, 440, s) - W*ease(1080, 1200, s);
    T.A = [[9, 0], [5, 0.5], [9, 0], [5, -0.7], [9, 0], [4, 0.6], [8, 0]]; T.V0 = 26.5;
    T.cars = [[c(2), 46, 'own'], [c(1), -26, 30.5, 9], [c(1), -88, 31.5, 5], [c(1), 62, 29.2, 3], [c(1), -170, 32, 1], [c(3), 21, 24, 8], [c(3), 98, 28.4, 7], [c(4), 9, 25.4, 2], [c(4), 58, 25, 11], [c(4), 128, 24.6, 24], [c(4), -40, 27.8, 4], [c(4), 196, 23.6, 6], [c(4), 250, 24.2, 12], [c(1), 128, 28.8, 14], [c(3), 210, 26.6, 16], [c(5), 330, 21.8, 18], [c(3), 300, 27.2, 13]].map(([x, d, v, k], i) => ({x, d, v, k: k == null ? 10 : k}));
    for (let i=0;i<44;i++) T.cars.push({x: -c(1 + i*7 % 3), d: 60 + i*62 + (i*37 % 41), v: -(27 + i*13 % 5), k: i, front: 1});
    T.carAt = (q, t) => { const s0 = sv(0)[0], own = q.v === 'own'; return {s: own ? sv(t)[0] + q.d + 5*Math.sin(t/6) : s0 + q.d + q.v*t, x: q.x}; };
    T.ground = (s, x) => x > -(1.9 + 3*W + 3) && x < T.shoulder(s) && !(s > 960 && x > R + 3 && x < R + out(s) - 2) ? 'road' : 'grass';
  };
  // A street with houses. No paint anywhere but one stop line. Curbs at 5.2 m, the sidewalk right behind them, from s = 250 on behind a strip of grass.
  ROADS.res = () => {
    const H = 5.2, J = {s0: 205.8, s1: 216.2, mid: 211, stop: 199, r: 6}; T.J = {...J, walk: null}; T.H = H; T.curb = null;
    const B = {s: 478, r: 13.5}, wide = s => Math.max(H, Math.abs(s - B.s) < B.r ? Math.sqrt(B.r*B.r - (s-B.s)**2) : 0); T.bulb = B; T.wide = wide; T.end = B.s + B.r;
    T.lines = []; T.edges = [1, -1].map(k => ({x: s => k*wide(s), s0: 0, s1: B.s, name: `curb ${k > 0 ? 'right' : 'left'}`})); T.verges = []; T.walls = []; T.strips = [];
    T.off = s => s < 250 ? 0.95 : 0.95 + 1.6*ease(250, 268, s); T.walks = [1, -1].map(k => ({x: s => k*(H + T.off(s)), w: 1.5, s0: 0, s1: 455, name: k > 0 ? 'right' : 'left '}));
    T.gap = s => s > J.s0 - J.r - 0.5 && s < J.s1 + J.r + 0.5; T.ix = [{s: J.mid, x: 0, name: 'with a stop sign'}]; T.marks = [{kind: 'stop line', s: J.stop, x: 2.4, w: 4.5}];
    // houses with driveways: every 22 m on both sides, not at the junction
    T.houses = []; for (const k of [-1, 1]) for (let s=16;s<448;s+=22) if (Math.abs(s - J.mid) > 24) T.houses.push({s: s + (k > 0 ? 5 : 0), k, x: k*(H + 14.5 + (s*7 % 5)), drive: s + (k > 0 ? 5 : 0) + 6, c: Math.round(s) % 6});
    const S = (s, x, img, w, h, name) => ({s, x, img, w, h, y: 2.1 + h/2, kind: name}); T.signs = [S(48, 7.6, 'R02-01_25', 0.61, 0.76, 'Speed limit 25'), S(J.stop - 1, 6.7, 'R01-01', 0.76, 0.76, 'Stop'), S(243, 7.6, 'W14-01', 0.76, 0.76, 'Dead end'), S(345, 8.9, 'R07-01', 0.3, 0.46, 'No parking'), S(120, 7.6, 'W15-01', 0.76, 0.76, 'Playground')];
    T.lights = []; const O = (o, s, x, h, w) => ({o, s, x, h, w}); T.objs = [O('hydrant', 62, 7.7, 0.75, 0.3), O('hydrant', 305, 5.9, 0.75, 0.3), O('box', 83, 8.4, 0.8, 1.0), O('box', 280, -9.4, 0.8, 1.0), O('box', 390, 9.6, 0.8, 1.0), O('box', 160, 7.9, 1.5, 0.75), O('pole', 30, -7.4, 8, 0.16), O('pole', 104, 7.4, 8, 0.16), O('pole', 178, -7.4, 8, 0.16), O('pole', 262, 6.3, 8, 0.16), O('pole', 330, -6.3, 8, 0.16), O('pole', 408, 6.3, 8, 0.16)];
    T.trees = []; { let q = 41; const r = () => (q = (q*16807) % 2147483647)/2147483647; for (const k of [-1, 1]) for (let s=10;s<460;s+=14.5) if (r() < 0.62 && Math.abs(s - J.mid) > 20) T.trees.push({s: s + r()*4, x: k*(s < 250 ? 9.2 + r()*2 : 6.35 + (r() < 0.4 ? 4 : 0)), h: 4 + r()*4, w: 2 + r()*1.6}); for (let i=0;i<60;i++) T.trees.push({s: r()*560, x: (r() < 0.5 ? -1 : 1)*(32 + r()*14), h: 6 + r()*6, w: 3 + r()*3}); }
    T.trees = T.trees.filter(t => !T.signs.some(k => k.x*t.x > 0 && t.s > k.s - 45 && t.s < k.s + 1 && Math.abs(t.x) < Math.abs(k.x) + 1.5));   // (no tree in front of a sign)
    T.laneX = s => 1.7 - 0.5*ease(60, 80, s) + 0.5*ease(110, 130, s) - 0.6*ease(258, 275, s) + 0.6*ease(300, 318, s);
    T.A = [[9, 0], [5, 0.4], [4.32, 0], [4.3334, -2.4], [2.5, 0], [5, 1.9], [10, 0], [5, -0.4], [11, 0]]; T.V0 = 8.4;
    // parked cars (v = 0), two that come toward us
    T.cars = [[1, 74, 2], [1, 90, 9], [1, 99.5, 5], [1, 150, 12], [1, 268, 7], [1, 283, 3], [1, 291, 14], [1, 362, 1], [1, 375, 11], [-1, 40, 0], [-1, 66, 1], [-1, 112, 2], [-1, 121, 3], [-1, 166, 4], [-1, 240, 5], [-1, 312, 6], [-1, 352, 7], [-1, 400, 0], [-1, 409, 2]].map(([k, s, i]) => ({x: k*(H - 1.12), at: s, v: 0, k: i, front: k < 0 ? 1 : 0}));
    T.cars.push({x: -1.8, d: 175, v: -9, k: 1, front: 1}, {x: -1.8, d: 560, v: -8, k: 5, front: 1, from: 470, until: 205});
    T.carAt = (q, t) => q.v ? {s: sv(0)[0] + q.d + q.v*t, x: q.x} : {s: q.at, x: q.x};
    T.ground = (s, x) => { const a = Math.abs(x); if (a < wide(s) + 0.15) return 'road'; if (s > J.s0 && s < J.s1) return 'road'; if (T.gap(s)) return a < H + J.r ? 'any' : 'grass'; if (T.houses.some(h => h.k*x > 0 && Math.abs(s - h.drive) < 2.9)) return 'any'; const w = Math.abs(a - H - T.off(s)); return s < 455 && w < 0.75 ? 'sidewalk' : w < 0.95 || s >= 440 ? 'any' : 'grass'; };
  };
  ROADS[T.name](); { const A = T.A; T.dur = A.reduce((a, b) => a + b[0], 0); }
  const A = T.A, V0 = T.V0, sv = t => { let v = V0, s = 6; for (const [d, a] of A){ const u = Math.min(d, Math.max(0, t)); s += v*u + a*u*u/2; v += a*u; t -= u; if (t <= 0) return [s, Math.max(0, v), a]; } return [s, v, 0]; };
  T.sv = sv; const OV = new Map(), ov = k => { let g = OV.get(k); if (g == null){ g = 0; for (let i=-2;i<=2;i++){ const u = k/2 + i, a = T.at(u - 0.5, T.laneX(u - 0.5)), b = T.at(u + 0.5, T.laneX(u + 0.5)); g += Math.hypot(b[0] - a[0], b[1] - a[1])/5; } OV.set(k, g); } return g; }, over = s => { const u = s*2, k = Math.floor(u); return ov(k)*(1 - u + k) + ov(k + 1)*(u - k); };
  T.car = t => { const [s, v, a] = sv(t), as = (v - sv(Math.max(0, t - 0.6))[1])/0.6, x = T.laneX(s), dx = T.laneX(s + 0.5) - T.laneX(s - 0.5), r = T.road(s), p = T.at(s, x);
    // over ground: beside the middle of a bend the way is longer or shorter than the road's own metres (and where a bend begins, that is felt as speeding up)
    const g = over(s), dg = (over(s + 2) - over(s - 2))/4;
    return {s, x, v: v*g, a: a*g + v*v*dg, e: p[0], n: p[1], z: T.z(s), grade: T.grade(s), h: r.h + Math.atan(dx), pitch: (0.25*Math.sin(t*9.1) + 0.18*Math.sin(t*14.3 + 1))*D*Math.min(1, v/6) + as*0.25*D}; };
  // the phone in its mount: height, tilt down, turned a little to the right
  // (..._uw: the iPhone's wide second back camera, 13 mm, upright: 34 degrees to each side instead of 20. ..._side: the main camera with the phone turned on its side: 33 degrees)
  T.cam = {h: 1.32, down: 4*D, aim: 2*D, roll: 1*D, w: 1080, hpx: 1920, f: 1478, ...(/_uw$/.test(ASKED || '') ? {f: 805} : /_side$/.test(ASKED || '') ? {w: 1920, hpx: 1080} : {})};
  T.pose = t => { const c = T.car(t); return {...c, hd: c.h + T.cam.aim, down: T.cam.down - c.pitch - Math.atan(c.grade)}; };
  T.rate = t => wrap(T.pose(t + 0.02).hd - T.pose(t - 0.02).hd)/0.04;
  T.dip = t => (T.pose(t + 0.004).down - T.pose(t - 0.004).down)/0.008;
  // What the phone's GPS says about time t, once a second (gs: normal noise). Like a real iPhone (measured on 1,800 fixes of a drive, Dec 18): the speed is the mean of about the last two seconds, some 0.13 m/s off and now and
  // then 0.5; the place wanders by a metre or two over a minute, trembles by 0.2 m, and is a little old. (kind 'sharp': as these tests had it before: the exact speed of that moment, 0.1 m/s off, and the place of that moment)
  T.gps = (kind = 'iphone') => { let ge = null, gn = null; const sharp = kind === 'sharp'; return (t, gs) => { if (ge == null){ ge = gs()*1.6; gn = gs()*1.6; } ge += -ge*0.017 + gs()*0.25; gn += -gn*0.017 + gs()*0.25; const c = T.car(t), p = sharp ? c : T.car(Math.max(0, t - 0.2)); let v = c.v; if (!sharp){ v = 0; for (let k=0;k<17;k++) v += T.car(Math.max(0, t - 0.05 - k*0.1)).v/17; }
    return {t, v: Math.max(0, v + gs()*(sharp ? 0.1 : Math.abs(gs()) > 2 ? 0.5 : 0.13)*(v > 0.05 ? 1 : 0)), c: v > 0.8 ? c.h + gs()*(10/Math.max(3, v))*D : null, e: p.e + ge + gs()*0.2, n: p.n + gn + gs()*0.2}; }; };
  // what the ground really is at a spot: road, sidewalk or grass (dirt beside the pavement counts as grass)
  if (!T.ground) T.ground = (s, x) => { const a = Math.abs(x), J = T.J; if (a <= 8.4 || s >= J.s0 && s <= J.s1 && a <= 90) return 'road'; const curb = s >= T.curb.s0 && !(s > J.s0 - 4 && s < J.s1 + 4); if (curb && a <= 9.16) return 'road'; return curb && a >= 10.6 && a <= 12.4 ? 'sidewalk' : 'grass'; };
  T.wrap = wrap; T.D = D;
  return T;
})();
if (typeof module !== 'undefined') module.exports = TRACK;

// Driving a street again: is the second drive laid onto the first one's lines, and never one lane over?   node tests/lock.js [drives per street]
const fs = require('fs'), path = require('path'); const F = process.env.LOCKJS || path.join(__dirname, '..', 'lock.js'), LOCK = new Function(fs.readFileSync(F, 'utf8') + '\nreturn LOCK;')();
let bad = 0; const ok = (c, t) => { console.log((c ? 'ok   ' : 'FAIL ') + t); if (!c) bad++; };
let seed = 11; const rnd = () => { seed = (seed*1103515245 + 12345) & 0x7fffffff; return seed/0x7fffffff; }, gauss = () => Math.sqrt(-2*Math.log(rnd() + 1e-9))*Math.cos(2*Math.PI*rnd()), MANY = +(process.argv[2] || 60);
// lines: [metres right of the middle, kind (0 white, 1 dashed, 2 one yellow line, 3 curb, 4 pavement end, 5 double yellow)]; where the car drives there and back (null: one-way)
const ROADS = {
  'two lanes, yellow, edge lines, curbs': {L: [[0, 5], [3.6, 0], [-3.6, 0], [5.6, 3], [-5.6, 3]], go: 1.8, back: -1.8},
  'side street, only curbs': {L: [[5, 3], [-5, 3]], go: 2.2, back: -2.2, find: 0.7},
  'four lanes and a double yellow': {L: [[0, 5], [3.6, 1], [-3.6, 1], [7.2, 0], [-7.2, 0], [9, 3], [-9, 3]], go: 5.4, back: -5.4},
  'highway, four lanes one way': {L: [[0, 2], [3.6, 1], [7.2, 1], [10.8, 1], [14.4, 0], [17.4, 4]], go: 9, back: null},
  'turn lane in the middle': {L: [[-1.8, 5], [1.8, 5], [5.4, 1], [-5.4, 1], [9, 0], [-9, 0]], go: 3.6, back: -3.6},
  'country road, a yellow line and no edge lines': {L: [[0, 5], [3.4, 4], [-3.4, 4]], go: 1.7, back: -1.7},
  'side street, one yellow line, curbs': {L: [[0, 2], [5, 3], [-5, 3]], go: 1.8, back: -1.8}};
// the two sides of a wide road with a median: the way back must not be pulled over onto the way out
const APART = {'median 3 m wide': {L: [[1.5, 2], [1.2, 3, 1], [5.1, 1], [8.7, 0], [-1.5, 2], [-1.2, 3, -1], [-5.1, 1], [-8.7, 0]], go: 3.3, back: -3.3, own: true}, 'median 6 m wide, no curbs': {L: [[3, 2], [6.6, 1], [10.2, 0], [-3, 2], [-6.6, 1], [-10.2, 0]], go: 4.8, back: -4.8, own: true}};
function street(R, back, curve){
  const at = (s, x) => { const h = curve*s, e = curve ? (1 - Math.cos(h))/curve : 0, n = curve ? Math.sin(h)/curve : s; return [e + Math.cos(h)*x, n - Math.sin(h)*x, h]; }, LEN = 700;
  // the first drive: its lines where its own GPS put them, only those near enough to the car
  // (GPS after the motion sensors have smoothed it: 3 m off, another 3 m after some minutes, no jumps from one second to the next)
  const DR = process.env.DRIFT === '0' ? 0 : 1, wander = () => { let e = 3*gauss(), n = 3*gauss(), E = e, Q = n; return dt => { const k = Math.exp(-dt/150), q = 3*Math.sqrt(1 - k*k)*DR; e = DR ? e*k + q*gauss() : e; n = DR ? n*k + q*gauss() : n; const c = 1 - Math.exp(-dt/8); E += (e - E)*c; Q += (n - Q)*c; return [E, Q]; }; }, g1 = wander(), off1 = []; for (let s=0;s<=LEN;s++) off1.push(g1(1/13)); const o1 = s => off1[Math.max(0, Math.min(LEN, Math.round(s)))];
  const lines = R.L.filter(l => Math.abs(l[0] - R.go) < 9.5 && (!R.own || l[0] > 0)).map(([x, k]) => { const pts = []; let w = 0; for (let s=0;s<=LEN;s++){ w = w*0.97 + 0.012*gauss(); const p = at(s, x + w), o = o1(s); pts.push(p[0] + o[0], p[1] + o[1]); } return {pts, yellow: k === 2 || k === 5, double: k === 5, dashed: k === 1, curb: k === 3 || k === 4, soft: k === 4}; });
  const way = []; for (let s=0;s<=LEN;s+=2){ const p = at(s, R.go), o = o1(s); way.push([p[0] + o[0], p[1] + o[1]]); }
  const T = LOCK.make(lines, way), g2 = wander(), v = 13, dt = 0.1, lay = [0, 0], tr = back ? R.back : R.go; let on = null, wrong = 0, err = [], wo = 0;
  for (let t=0;t*v<LEN-30;t+=dt){ const s = back ? LEN - t*v : t*v, p = at(s, tr + 0.2*Math.sin(t)), h = p[2] + (back ? Math.PI : 0), o2 = g2(dt), pose = {e: p[0] + o2[0] + lay[0], n: p[1] + o2[1] + lay[1], hd: h + 0.004*gauss(), s: t*v}, seen = [];
    const s9 = s + (back ? -9 : 9); for (const [x, k] of R.L){ const q = at(s9, x), r = (q[0]-p[0])*Math.cos(h) - (q[1]-p[1])*Math.sin(h); if (Math.abs(r) > 9.5 || rnd() > (R.find || 0.85)*(Math.abs(r) > 6 ? 0.5 : 1) || R.own && (back ? x > 0 : x < 0)) continue; seen.push({id: x, r: r + (k === 3 || k === 4 ? 0.15 : 0.06)*gauss() + 0.01*r*gauss(), k: rnd() < 0.04 && k < 2 ? 1 - k : k}); }
    const m = T.look(pose, seen); if (m){ lay[0] += m.de; lay[1] += m.dn; if (m.jump && on == null) on = t*v; }
    if (on != null && t*v > on + 60){ const o = o1(s), n = [Math.cos(h), -Math.sin(h)], e = (lay[0] + o2[0] - o[0])*n[0] + (lay[1] + o2[1] - o[1])*n[1]; err.push(Math.abs(e)); if (Math.abs(e) > 1.2) wrong++; } }
  return {on, wrong: wrong/Math.max(1, err.length), err: err.sort((a, b) => a - b)}; }
function outAndBack(R){
  const T = LOCK.make([], []), wander = (() => { let e = 3*gauss(), n = 3*gauss(), E = e, Q = n; return dt => { const k = Math.exp(-dt/150), q = 3*Math.sqrt(1 - k*k); e = e*k + q*gauss(); n = n*k + q*gauss(); const c = 1 - Math.exp(-dt/8); E += (e - E)*c; Q += (n - Q)*c; return [E, Q]; }; })(), LEN = 400, v = 11, dt = 0.1, lay = [0, 0], was = []; let on = null, wrong = 0, S = 0; const err = [];
  for (const back of [false, true]) for (let y=0;y<LEN;y+=v*dt){ S += v*dt; const n = back ? LEN - y : y, x = back ? R.back : R.go, h = back ? Math.PI : 0, o = wander(dt), pose = {e: x + o[0] + lay[0], n: n + o[1] + lay[1], hd: h + 0.004*gauss(), s: S}, seen = []; for (const [q, k] of R.L){ const r = back ? x - q : q - x; if (Math.abs(r) > 9.5 || rnd() > (R.find || 0.85)*(Math.abs(r) > 6 ? 0.5 : 1)) continue; seen.push({id: q + (back ? 1000 : 0), r: r + (k === 3 || k === 4 ? 0.15 : 0.06)*gauss(), k}); }
    const m = T.look(pose, seen); if (m){ lay[0] += m.de; lay[1] += m.dn; if (m.jump && on == null) on = y; } if (!back) was[Math.round(n)] = o[0] + lay[0]; else if (on != null && y > on + 40){ const w = was[Math.round(n)] ?? was[Math.round(n)+1]; if (w != null){ const e = o[0] + lay[0] - w; err.push(Math.abs(e)); if (Math.abs(e) > 1.2) wrong++; } } }
  return {on, wrong: wrong/Math.max(1, err.length), err: err.sort((a, b) => a - b)}; }
for (const [name, R] of Object.entries(ROADS)) for (const back of R.back == null ? [false] : [false, true]){
  let on = [], off = 0, E = []; for (let i=0;i<MANY;i++){ const r = street(R, back, i % 3 === 1 ? 1/300 : i % 3 === 2 ? -1/600 : 0); if (r.on != null) on.push(r.on); if (r.wrong > 0.1) off++; if (r.err.length) E.push(r.err[r.err.length>>1]); }
  on.sort((a, b) => a - b); E.sort((a, b) => a - b); const p = (A, q) => A.length ? A[Math.min(A.length-1, Math.floor(A.length*q))] : NaN;
  ok(on.length > MANY*0.85 && off <= MANY*0.03, `${name}, ${back ? 'back the other way' : 'the same way again'}: found its place in ${on.length} of ${MANY} (after ${p(on, 0.5).toFixed(0)} m, 9 of 10 within ${p(on, 0.9).toFixed(0)} m), then ${(p(E, 0.5)*100).toFixed(0)} cm off; wrong in ${off}`); }
for (const [name, R] of Object.entries(APART)){ let off = 0, on = 0; for (let i=0;i<MANY;i++){ const r = street(R, true, i % 3 === 1 ? 1/400 : 0); if (r.on != null) on++; if (r.wrong > 0.1) off++; } ok(off <= MANY*0.05, `${name}, back on the other side: pulled over wrongly in ${off} of ${MANY}`); }
// out and back within one drive, on a street the map does not know: the way back must come to lie on the way out
for (const [name, R] of Object.entries(ROADS)) if (R.back != null){ let off = 0, on = 0, E = []; for (let i=0;i<MANY;i++){ const r = outAndBack(R); if (r.on != null) on++; if (r.wrong > 0.1) off++; if (r.err.length) E.push(r.err[r.err.length>>1]); } E.sort((a, b) => a - b); ok(on >= MANY*0.8 && off <= MANY*0.05, `${name}, out and back in one drive: found in ${on} of ${MANY}, ${((E[E.length>>1]||0)*100).toFixed(0)} cm off; wrong in ${off}`); }
console.log(bad ? bad + ' FAILED' : 'lock: all passed'); process.exit(bad ? 1 : 0);

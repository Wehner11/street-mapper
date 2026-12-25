// The road laid out flat (carpet.js) as the source of the finished map: a made-up road, drawn straight into the lane model's maps, whose lines the tracker got wrong on purpose.
// What the strokes know better must come out right: where a line lies, its colour, its dashes; a line nobody painted must go. Then the same through the map worker, message by message as the app sends them.
//   node tests/carpet.js
const {makeTrack, draw, D} = require('./live/roadsim.js'), CARPET = require('../carpet.js'), worker = require('./worker'); let bad = 0; const ok = (c, t) => { console.log((c ? 'ok     ' : 'FAILED ') + t); if (!c) bad++; };
const med = a => { const q = a.slice().sort((x, y) => x - y); return q.length ? q[q.length >> 1] : NaN; };
let seed = 9; const rnd = () => (seed = (seed*16807) % 2147483647)/2147483647;
const LINES = [{x: 0, y: 1, dbl: 1}, {x: 3.6, dash: 1, gaps: 1}, {x: 7.2}, {x: -3.6, dash: 1, gaps: 1}], EDGES = [{x: 9}, {x: -9}], X0 = 1.8, V = 14;
const ROAD = makeTrack({segs: [[90, 0], [70, 1/160], [140, 0]], lines: LINES, edges: EDGES, x0: X0, A: [[17, 0]], V0: V});
// The way the car drives, by its own metres: u -> {s: metres along the road's middle, e, n, h}
const WAY = []; { let u = 0, last = null; for (let s=0;s<=ROAD.len - 1;s+=0.1){ const [e, n] = ROAD.at(s, X0), h = ROAD.road(s).h; if (last) u += Math.hypot(e - last[0], n - last[1]); last = [e, n]; WAY.push({u, s, e, n, h}); } }
const at = (key, v) => { let lo = 0, hi = WAY.length - 1; if (v <= WAY[0][key]) return {...WAY[0]}; if (v >= WAY[hi][key]) return {...WAY[hi]}; while (hi - lo > 1){ const m = (lo + hi) >> 1; if (WAY[m][key] <= v) lo = m; else hi = m; } const a = WAY[lo], b = WAY[hi], k = (v - a[key])/((b[key] - a[key]) || 1), o = {}; for (const q in a) o[q] = a[q] + (b[q] - a[q])*k; return o; };
const cam = {f: 1478, vw: 1080, vh: 1920, k1: 0}, CROP = {x: 0, w: 1080, h: 607.5}; CROP.y = Math.max(0, Math.min(1920 - CROP.h, 960 - Math.tan(ROAD.cam.down)*1478 - CROP.h*0.3));
// what the phone's sensors and curbs.js say about the way: flat, exact
const hillAt = t => { const c = ROAD.car(t/1000), a = at('s', c.s), q = ROAD.pose(t/1000), sh = Math.sin(c.h), ch = Math.cos(c.h); return {on: WAY[WAY.length-1].u - a.u, s: a.u, pose: {h: ROAD.cam.h, pitch: q.down, roll: ROAD.cam.roll, yaw: -ROAD.cam.aim}, to: (du, o) => { const p = at('u', a.u + du), de = p.e - c.e, dn = p.n - c.n; o.f = de*sh + dn*ch; o.r = de*ch - dn*sh; o.a = p.h - c.h; return o; }, rise: () => 0}; };

const N = 96, K = CARPET.keeper(), looks = [], packs = []; for (let i=0;i<N;i++){ const t = 500 + i*150, d = draw(ROAD, t/1000, CROP, cam, rnd), M = d.maps; for (let k=0;k<12800;k++) M[2*12800+k] = Math.max(M[k], M[12800+k], M[2*12800+k]); /* (its third map holds all the paint, the first two only the lines beside the car) */ K.add(t, {maps: d.maps, px: d.px, crop: CROP, stride: 4}, cam, V); looks.push(t); }
ok(K.waiting === N, `the keeper holds every look until the car has been there (${K.waiting})`); K.add(looks[N-1] + 10, {maps: new Uint8Array(7*12800), px: new Uint8ClampedArray(640*320*4), crop: CROP, stride: 4}, cam, V); ok(K.waiting === N, 'a look from almost the same place is not kept');
for (let g; (g = K.give(hillAt, true, 10)).length;) packs.push(...g); ok(packs.length > N*0.9 && K.waiting === 0, `${packs.length} of ${N} looks laid by, each ${(packs.reduce((a, p) => a + p.m.length + p.y.length + p.w.byteLength, 0)/packs.length/1024).toFixed(0)} kB`);
{ const Q = CARPET.keeper(); Q.add(100, {maps: new Uint8Array(7*12800), px: new Uint8ClampedArray(640*320*4), crop: CROP, stride: 4}, cam, V); ok(!Q.give(() => null).length && Q.waiting === 1, 'the way is not known yet: it waits'); ok(!Q.give(() => false).length && Q.waiting === 0, 'the way is forgotten: it is let go'); }

const C = CARPET.make(), S = []; for (const p of packs) S.push(...C.done(C.lay(p))); S.push(...C.done(1e9, true));
const near = (S, x, k = 0) => S.filter(q => q.k === k && Math.abs(med(Array.from(q.p).filter((_, i) => i % 2)) - x) < 0.8), len = q => q.p[q.p.length-2] - q.p[0];
{ const Y = near(S, -1.8), W = near(S, 1.8), E = near(S, 5.4), off = (Q, x) => Math.max(...Q.map(q => Math.abs(med(Array.from(q.p).filter((_, i) => i % 2)) - x)));
  ok(Y.length <= 4 && Y.reduce((a, q) => a + len(q), 0) > 180 && off(Y, -1.8) < 0.05, `the double line: ${Y.length} strokes, ${Y.reduce((a, q) => a + len(q), 0).toFixed(0)} m, ${(off(Y, -1.8)*100).toFixed(0)} cm off at worst`);
  ok(W.length >= 13 && W.length <= 22 && off(W, 1.8) < 0.06, `the dashes: ${W.length} strokes, ${med(W.map(len)).toFixed(1)} m long, ${(off(W, 1.8)*100).toFixed(0)} cm off at worst`);
  ok(Math.min(...Y.map(q => q.y)) > 12 && Math.max(...W.map(q => Math.abs(q.y)), ...E.map(q => Math.abs(q.y))) < 5, `colours: yellow ${Math.min(...Y.map(q => q.y)).toFixed(0)} and more, white ${Math.max(...W.map(q => Math.abs(q.y))).toFixed(1)} and less`); }
{ const Q = CARPET.make(); ok(!Q.done(1e9, true).length, 'nothing laid: no strokes'); const r = CARPET.lines([], [], {x: () => null, n: () => 0}); ok(r.lines.length === 0, 'nothing at all: no lines'); }

// The whole way through the map worker. The tracker's lines: all 25 cm too far right, the yellow one called white most of the way, and one line where there is no paint
(async () => {
  const run = async withCarpet => { const W = worker(); await W.send({type: 'reset', key: 'car', source: 'live'}); let last = null, i = 0;
    for (const t of looks){ const c = ROAD.car(t/1000), a = at('s', c.s), sh = Math.sin(c.h), ch = Math.cos(c.h), L = []; if (c.s > ROAD.len - 50) break;
      const line = (id, x, y, dash, s0 = -1e9, s1 = 1e9) => { if (c.s < s0 || c.s > s1) return; const p = f => { const [e, n] = ROAD.at(c.s + f, x + 0.25); return (e - c.e)*ch - (n - c.n)*sh; }, r5 = p(5), r15 = p(15), r25 = p(25), cc = (r25 - 2*r15 + r5)/200, b = (r15 - r5)/10 - 20*cc, a0 = r5 - 5*b - 25*cc; L.push({id, a: a0 + (rnd() - 0.5)*0.04, b, c: cc, f0: 5, f1: 25, n: 20, now: 1, y, d: dash ? 1 : 0, k: 0}); };
      line(1, 0, c.s > 60 ? 0 : 1, 0); line(2, 3.6, 0, 1); line(3, 7.2, 0, 0); line(4, -3.6, 0, 1); line(5, 1.5, 0, 0, 60, 130);
      await W.send({type: 'frame', t: t/1000, pose: {e: c.e, n: c.n, hd: c.h, s: a.u}, odo: {ds: last == null ? 0 : a.u - last, th: 0, dx: 0}, lines: L}); last = a.u;
      if (withCarpet) while (i < packs.length && packs[i].t <= t) await W.send({type: 'carpet', ...packs[i++], m: packs[i-1].m.slice(), y: packs[i-1].y.slice(), w: packs[i-1].w.slice()}); }
    return W.ask({type: 'improve', old: [], key: 'car', oncoming: []}); };
  // every point of the finished lines, in the road's own metres
  const place = (e, n) => { let b = null, m = 1e9; for (let s=0;s<ROAD.len;s+=0.5){ const q = ROAD.road(s), d = (q.e - e)**2 + (q.n - n)**2; if (d < m){ m = d; b = s; } } const q = ROAD.road(b); return {s: b, x: (e - q.e)*Math.cos(q.h) - (n - q.n)*Math.sin(q.h)}; };
  const grade = r => { const P = []; for (const l of r.lines) for (let i=0;i+1<l.pts.length;i+=2){ const q = place(l.pts[i], l.pts[i+1]); if (q.s > 20 && q.s < 200) P.push({...q, yellow: !!l.yellow, dashed: !!l.dashed, curb: !!l.curb}); } const of = x => P.filter(q => !q.curb && Math.abs(q.x - x) < 0.8);
    return {off: LINES.map(l => med(of(l.x).map(q => Math.abs(q.x - l.x)))), yellow: of(0).filter(q => q.yellow).length/Math.max(1, of(0).length), white: of(3.6).concat(of(7.2)).filter(q => !q.yellow).length/Math.max(1, of(3.6).length + of(7.2).length), dashed: of(3.6).filter(q => q.dashed).length/Math.max(1, of(3.6).length), solid: of(7.2).filter(q => !q.dashed).length/Math.max(1, of(7.2).length), none: P.filter(q => !q.curb && LINES.every(l => Math.abs(q.x - l.x) > 0.8)).length}; };
  const T0 = Date.now(), a = grade(await run(false)), T1 = Date.now(), b = grade(await run(true)); if (process.env.V) console.log(T1 - T0, Date.now() - T1); const cm = v => v.map(q => (q*100).toFixed(0)).join(', ');
  ok(Math.min(...a.off) > 0.15 && a.none > 40, `without it the finished lines are as wrong as the tracker: ${cm(a.off)} cm off, ${a.none} m where there is none`);
  ok(Math.max(...b.off.slice(0, 2)) < 0.05 && b.off[2] < 0.3 && b.off[3] < 0.3, `with it they lie on the paint: ${cm(b.off)} cm off (the last two are more than 4 m beside the car)`);
  ok(b.yellow > 0.97 && b.white > 0.97, `colours: ${(b.yellow*100).toFixed(0)}% of the yellow line yellow (before: ${(a.yellow*100).toFixed(0)}%), ${(b.white*100).toFixed(0)}% of the white ones white`); ok(b.dashed > 0.9 && b.solid > 0.9, `kinds: dashes ${(b.dashed*100).toFixed(0)}%, solid ${(b.solid*100).toFixed(0)}%`); ok(b.none === 0, `${b.none} m of line where there is no paint`);
  console.log(bad ? `carpet: ${bad} FAILED` : 'carpet: all passed'); process.exit(bad ? 1 : 0); })();

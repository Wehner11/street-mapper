// Is a road two-way? 1. Vehicles found picture by picture: only those that really come toward us may count (not a row of parked cars, not traffic going our way, not a truck whose width was guessed wrong).
// 2. The map worker draws the other side's lanes only with proof.   node tests/oncoming.js
const fs = require('fs'), path = require('path'), worker = require('./worker'); let bad = 0; const ok = (c, t) => { console.log((c ? 'ok   ' : 'FAIL ') + t); if (!c) bad++; };
const box = {}, names = {window: box, World: {freezeLines: () => 0}, Vision: {}, document: {getElementById: () => null, readyState: 'complete'}, addEventListener: () => 0, setTimeout: () => 0, Worker: undefined, performance};
new Function(...Object.keys(names), fs.readFileSync(path.join(__dirname, '..', 'postproc.js'), 'utf8'))(...Object.values(names)); const P = box.Post;
let seed = 7; const rnd = () => { seed = (seed*1103515245 + 12345) & 0x7fffffff; return seed/0x7fffffff; }, gauss = () => Math.sqrt(-2*Math.log(rnd() + 1e-9))*Math.cos(2*Math.PI*rnd());
// cars: [{s: place along the road at time 0, v: speed (minus: toward us), x: metres right of us, k: how wrong its distance is}]; bend: 1/radius
function drive(cars, {v = 13, T = 300, every = 0.45, bend = 0, find = 0.8} = {}){
  P.begin('live', {e: 0, n: 0}, 0, 0); const at = (s, x) => { const h = bend*s, e = bend ? (1 - Math.cos(h))/bend : 0, n = bend ? Math.sin(h)/bend : s; return {e: e + Math.cos(h)*x, n: n - Math.sin(h)*x, hd: h}; }, met = new Set();
  for (let t=0;t<T;t+=every*(0.7 + 0.6*rnd())){ const me = at(v*t, 0), sn = Math.sin(me.hd), cs = Math.cos(me.hd), L = [];
    for (const [i, c] of cars.entries()){ const s = c.s + c.v*t; if (s < v*t - 5 || s > v*t + 90) continue; const p = at(s, c.x), f = (p.e - me.e)*sn + (p.n - me.n)*cs, r = (p.e - me.e)*cs - (p.n - me.n)*sn; if (f < 5 || f > 60 || Math.abs(r)/f > 0.36) continue; if (c.v < 0 && f < 35) met.add(i); if (rnd() > find) continue;
      const k = (c.k || 1)*(1 + 0.05*gauss()); L.push({e: me.e + (p.e - me.e)*k, n: me.n + (p.n - me.n)*k, d: f*k}); }
    P.vehicles(t, me, v, L); }
  return {met: met.size, counted: P.oncoming.length}; }
const many = (n, f) => Array.from({length: n}, (_, i) => f(i));
// (two in a stretch are proof enough, and a false one draws lanes that are not there: so missing half of them is fine, counting a parked car is not)
for (const [v, w, bend, least] of [[13, 13, 0, 0.45], [9, 10, 1/200, 0.45], [20, 22, 0, 0.25], [5, 12, 0, 0.45]]){ let s = 100; const r = drive(many(80, () => { s += (v + w)*(2 + 6*rnd()); return {s, v: -w, x: -3.4 + 0.4*gauss(), k: 1 + 0.12*gauss()}; }), {v, bend}); ok(r.counted > r.met*least && r.counted < r.met*1.1, `oncoming at ${w} m/s, we drive ${v} m/s${bend ? ' in a bend' : ''}: ${r.counted} counted of ${r.met}`); }
{ let s = 20; const r = drive(many(700, () => ({s: s += 5.8 + 0.8*rnd(), v: 0, x: -7.5 + 0.2*gauss(), k: 1 + 0.12*gauss()})), {find: 0.75}); ok(r.counted <= 1, `700 parked cars in a row on the left: ${r.counted} counted`); }
{ let s = 20; const r = drive(many(300, () => ({s: s += 5.5 + 14*rnd(), v: 0, x: -7.5 + 0.2*gauss(), k: 1 + 0.12*gauss()})), {v: 9, every: 0.6, find: 0.6}); ok(r.counted <= 1, `300 parked cars with gaps, seen now and then: ${r.counted} counted`); }
for (const x of [-3.6, -7.2]){ let s = -900; const r = drive(many(120, () => ({s: s += 9 + 16*rnd(), v: 16 + 1*gauss(), x: x + 0.2*gauss(), k: 1 + 0.12*gauss()}))); ok(r.counted <= 1, `120 cars going our way, faster, ${-x} m to the left: ${r.counted} counted`); }
{ let s = 40; const r = drive(many(60, () => ({s: s += 60, v: 0, x: -5, k: 1.35}))); ok(r.counted <= 1, `60 parked trucks taken for cars, so 35% too far away: ${r.counted} counted`); }
// 2. the worker: a yellow line 1.8 m to our left, a white one 1.8 m and the curb 4.5 m to our right
async function road(o){
  const W = worker(), on = []; await W.send({type: 'reset', key: 'car', source: 'live'}); const v = 13, dt = 0.1, line = (x, m) => ({a: x, b: 0, c: 0, f0: 4, f1: 40, n: 20, now: 1, ...m});
  for (let t=0, i=0;t<24;t+=dt, i++){ const s = v*t, L = [line(-1.8, {id: 1, y: 1, d: o.dashed ? 1 : 0, q: o.q || 0}), line(1.8, {id: 2, y: 0, d: 0}), line(4.5, {id: 3, k: 1})]; if (o.turn) L.push(line(-5.4, {id: 4, y: 1, d: 0, q: o.q || 0}));
    await W.send({type: 'frame', t, pose: {e: 0, n: s, hd: 0, s}, odo: {ds: i ? v*dt : 0, th: 0, dx: 0}, lines: L}); }
  for (const x of o.met || []) on.push({t: 4 + 5*on.length, f: 12, r: x});
  const r = await W.ask({type: 'improve', old: [], key: 'car', oncoming: on}); return (r.lines || []).filter(L => L.inferred === 'other direction').map(L => { const X = []; for (let i=0;i<L.pts.length;i+=2) X.push(L.pts[i]); return +(X.reduce((a, b) => a + b, 0)/X.length).toFixed(1); }).sort((a, b) => a - b); }
(async () => { const say = L => L.length ? L.map(x => x + ' m').join(', ') : 'nothing', want = async (name, o, X) => { const L = await road(o); ok(L.length === X.length && L.every((x, i) => Math.abs(x - X[i]) < 0.25), `${name}: ${say(L)}`); };
  await want('one yellow line, nobody met', {}, []);
  await want('one car met', {met: [-3.6]}, []);
  await want('two cars met', {met: [-3.6, -3.9]}, [-8.1, -5.4]);
  await want('two cars met, but behind a wide median', {met: [-9.5, -10]}, []);
  await want('a double yellow line, nobody met', {q: 1}, []);
  await want('a double yellow line and one car', {q: 1, met: [-3.6]}, [-8.1, -5.4]);
  await want('a turn lane in the middle and two cars behind it', {turn: 1, met: [-7.3, -7]}, [-11.7, -9]);
  console.log(bad ? bad + ' FAILED' : 'oncoming: all passed'); process.exit(bad ? 1 : 0); })().catch(e => { console.error(e); process.exit(1); });

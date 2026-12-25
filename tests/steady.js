// The common shape of a road's lines (steady() in postproc-worker.js) on made-up lines: it takes the errors out that each line has of its own, follows a line that really moves over, and
// makes no jump where some lines stop and others go on (a junction, a change of pavement).
//   node tests/steady.js      WORKER=<another postproc-worker.js> to compare
const vm = require('vm'), W = require('./worker.js')(), steady = vm.runInContext('steady', W.ctx); let bad = 0; const ok = (name, good, say) => { console.log(`${good ? 'ok    ' : 'FAILED'} ${name}: ${say}`); if (!good) bad++; };
let q = 7; const rnd = () => (q = (q*16807) % 2147483647)/2147483647, gs = () => Math.sqrt(-2*Math.log(rnd() + 1e-9))*Math.cos(6.283*rnd());
// slow errors, as looks from the side have them: some decimetres over some tens of metres
const wander = (n, amp, len) => { const a = Array.from({length: Math.ceil(n/len) + 3}, () => gs()*amp); return i => { const u = i/len, k = Math.floor(u), t = u - k, f = t*t*(3 - 2*t); return a[k]*(1 - f) + a[k+1]*f; }; };
const swing = s => 1.2*Math.sin(s/90) + 0.8*Math.sin(s/37);   // how the way driven swings against the road
const line = (x, s0, s1, r, err, more = {}) => { const st = new Map(), f = typeof x === 'function' ? x : () => x; for (let s=s0;s<=s1;s++) st.set(s, {d: f(s) + swing(s) + err(s - s0), r, paint: 1, inf: false, ty: 's'}); return {id: 'x' + x + s0, st, s0, s1, yellow: false, dashed: false, curb: false, ev: 50, ...more}; };
const off = (m, x) => { const f = typeof x === 'function' ? x : () => x; let w = 0, step = 0, sum = 0, p = null; for (let s=m.s0;s<=m.s1;s++){ const e = m.st.get(s).d - swing(s) - f(s); w = Math.max(w, Math.abs(e)); sum += e*e; if (p != null) step = Math.max(step, Math.abs(e - p)); p = e; } return {worst: w, rms: Math.sqrt(sum/(m.s1 - m.s0 + 1)), step}; };
{ // 1. parallel lines, the outer ones with errors of their own
  const e = [wander(900, 0.03, 30), wander(900, 0.03, 30), wander(900, 0.25, 25), wander(900, 0.25, 25)], M = [line(-1.8, 0, 900, 1.8, e[0]), line(1.8, 0, 900, 1.8, e[1]), line(-5.4, 0, 900, 5.4, e[2]), line(5.4, 0, 900, 5.4, e[3])], raw = M.map((m, i) => off(m, [-1.8, 1.8, -5.4, 5.4][i]).rms); steady(M);
  const now = M.map((m, i) => off(m, [-1.8, 1.8, -5.4, 5.4][i]).rms); ok('lines beside each other', now[2] < raw[2]*0.6 && now[3] < raw[3]*0.6 && now[0] < 0.06, `the far lines were ${(raw[2]*100).toFixed(0)} and ${(raw[3]*100).toFixed(0)} cm off, now ${(now[2]*100).toFixed(0)} and ${(now[3]*100).toFixed(0)}, the near one ${(now[0]*100).toFixed(0)} cm`); }
{ // 2. three clear lines stop and go on 42 m later; an edge line further out, off by up to half a metre at that place, and a curb run through
  const own = s => 0.5*Math.exp(-(((s - 480)/70)**2)), none = () => 0, M = [], xs = [1.8, -1.8, 5.4]; for (const x of xs){ M.push(line(x, 0, 500, Math.abs(x), wander(500, 0.02, 30))); M.push(line(x, 542, 1000, Math.abs(x), wander(460, 0.02, 30))); }
  const Y = line(-5.4, 0, 1000, 5.4, own, {yellow: true}), C = line(-8.8, 300, 760, 9, wander(470, 0.2, 40), {curb: true}); M.push(Y, C); steady(M); const y = off(Y, -5.4);
  ok('some lines stop, others go on', y.step < 0.05 && y.worst < 0.55, `the line that goes on moves at most ${(y.step*100).toFixed(1)} cm from one metre to the next, worst place ${(y.worst*100).toFixed(0)} cm off (measured up to 50 cm off there)`); }
{ // 3. a turn lane opens: the edge moves out by a whole lane within 45 m
  const x = s => 5.4 + 3.6*Math.max(0, Math.min(1, (s - 400)/45)), M = [line(-1.8, 0, 800, 1.8, wander(800, 0.03, 30)), line(1.8, 0, 800, 1.8, wander(800, 0.03, 30)), line(x, 0, 800, 6, wander(800, 0.08, 25))]; steady(M); const o = off(M[2], x), a = off(M[0], -1.8);
  ok('a line that moves over', o.worst < 0.65 && o.rms < 0.2 && a.worst < 0.12, `followed to ${(o.worst*100).toFixed(0)} cm at worst (${(o.rms*100).toFixed(0)} cm on the whole), the others stay within ${(a.worst*100).toFixed(0)} cm`); }
{ // 4. all of them end at a junction, others begin behind it, and nothing is there in between
  const M = [-1.8, 1.8, 5.4].flatMap(x => [line(x, 0, 300, Math.abs(x), wander(300, 0.04, 30)), line(x, 330, 600, Math.abs(x), wander(280, 0.04, 30))]), road = steady(M), o = M.map((m, i) => off(m, [-1.8, -1.8, 1.8, 1.8, 5.4, 5.4][i]).worst); ok('a junction without any paint', Math.max(...o) < 0.16 && road.at(315) == null && road.at(200) != null, `worst ${(Math.max(...o)*100).toFixed(0)} cm`); }
ok('no lines at all', steady([]) === null, 'nothing to do');
if (bad) process.exitCode = 1; console.log(bad ? `${bad} FAILED` : 'all fine');

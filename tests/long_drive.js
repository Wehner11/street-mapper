// A long drive through the map worker (postproc-worker.js): does the work per look stay the same, does the clean-up afterwards finish, and is every
// line there from end to end, in its place, without steps where two stretches meet?   node tests/long_drive.js [kilometres]
const worker = require('./worker'), km = +(process.argv[2] || 8), LEN = km*1000;
// a winding road: its heading swings slowly
const N = LEN + 400, E = new Float64Array(N), Nn = new Float64Array(N), H = new Float64Array(N); for (let i=1;i<N;i++){ H[i] = 0.7*Math.sin(i/700) + 0.4*Math.sin(i/2300 + 1) + i/9000; E[i] = E[i-1] + Math.sin((H[i] + H[i-1])/2); Nn[i] = Nn[i-1] + Math.cos((H[i] + H[i-1])/2); }
const at = (s, x) => { s = Math.max(0, Math.min(N - 2, s)); const i = Math.floor(s), k = s - i, h = H[i] + (H[i+1] - H[i])*k; return {e: E[i] + (E[i+1] - E[i])*k + Math.cos(h)*x, n: Nn[i] + (Nn[i+1] - Nn[i])*k - Math.sin(h)*x, hd: h}; };
// where on that road a point lies: [metres along, metres to the right]
const grid = new Map(); for (let i=0;i<N;i++){ const k = Math.floor(E[i]/20) + ',' + Math.floor(Nn[i]/20); (grid.get(k) || grid.set(k, []).get(k)).push(i); }
const place = (e, n) => { let b = -1, d = 1e9; for (let a=-1;a<=1;a++) for (let c=-1;c<=1;c++) for (const i of grid.get((Math.floor(e/20) + a) + ',' + (Math.floor(n/20) + c)) || []){ const q = (E[i] - e)**2 + (Nn[i] - n)**2; if (q < d){ d = q; b = i; } } if (b < 0) return null; const h = H[b]; return [b + (e - E[b])*Math.sin(h) + (n - Nn[b])*Math.cos(h), (e - E[b])*Math.cos(h) - (n - Nn[b])*Math.sin(h)]; };
const LINES = [{x: 0, id: 1, y: 1, q: 1}, {x: 3.6, id: 2, d: 1}, {x: 7.2, id: 3}, {x: -3.6, id: 4, d: 1}, {x: 9, id: 1e7 + 5, k: 1}], ME = 1.8;
let seed = 7; const rnd = () => (seed = (seed*1103515245 + 12345) & 0x7fffffff)/0x7fffffff - 0.5;
async function drive(from, to, old){
  const W = worker(), cost = []; await W.send({type: 'reset', key: 'car', source: 'live'}); let t = 0, sent = 0, ids = 0; const ended = [];
  for (let s=from, n=0; s<=to; s+=1.6, t+=0.12, n++){ const p = at(s, ME), k = (H[Math.min(N-1, Math.floor(s) + 10)] - H[Math.floor(s)])/10, w = 0.04*rnd();
    const L = LINES.map(l => ({now: 1, bare: null, blind: null, known: null, id: l.id, a: l.x - ME + w, b: 0, c: k/2, f0: 4.5, f1: l.k ? 26 : 34, n: 20, y: l.y || 0, d: l.d || 0, k: l.k || 0, q: l.q || 0, paint: l.d ? [0, 1, 2, 3].map(i => { const a = 12*Math.ceil((s - 2)/12) + 12*i - s; return [a, a + 3]; }).filter(q => q[1] > 4.5 && q[0] < 30) : null}));
    W.time.ms = t*1000; const t0 = performance.now(); await W.send({type: 'frame', t, pose: {e: p.e, n: p.n, hd: p.hd, s: s - from}, odo: {ds: 1.6, th: 0, dx: 0}, lines: L}); cost.push(performance.now() - t0);
    for (const m of W.out.splice(0)) if (m.type === 'lanes'){ sent = Math.max(sent, m.changed.reduce((a, L) => a + L.paint.length, 0)); ids = Math.max(ids, m.ids.length); ended.push(...m.ended); } }
  W.time.ms = null; const mean = A => A.reduce((a, x) => a + x, 0)/A.length, n = cost.length, first = mean(cost.slice(Math.floor(n*0.1), Math.floor(n*0.2))), last = mean(cost.slice(Math.floor(n*0.9)));
  if (global.gc) global.gc(); const mem = process.memoryUsage().heapUsed/1e6 + process.memoryUsage().arrayBuffers/1e6, t1 = performance.now(), r = await W.ask({type: 'improve', old: old || [], key: 'car', oncoming: 0}); return {r, first, last, mem, sent, ids, ended, secs: (performance.now() - t1)/1000, looks: n};
}
// how much of each line is on the map, how far off, the worst step sideways within a metre or so, and pieces that are no line at all
function mark(lines, from, to){
  const out = LINES.map(() => ({got: new Uint8Array(N), off: [], step: 0, wrong: 0})); let extra = 0;
  for (const L of lines){ let was = null; for (let i=0;i<L.pts.length/2;i++){ const q = place(L.pts[i*2], L.pts[i*2+1]); if (!q){ extra++; was = null; continue; } let j = -1, d = 0.7; LINES.forEach((l, x) => { const o = Math.abs(l.x - q[1]); if (!!l.k === !!L.curb && o < d){ d = o; j = x; } }); if (j < 0){ extra++; was = null; continue; }
      const O = out[j]; if (q[0] >= from && q[0] <= to){ const a = was && was[0] === j ? Math.min(was[1], q[0]) : q[0]; if (q[0] - a < 2.5) for (let s=Math.floor(a);s<=q[0];s++) O.got[s] = 1; O.off.push(d); if (was && was[0] === j) O.step = Math.max(O.step, Math.abs(q[1] - was[2])); if (!!LINES[j].y !== !!L.yellow || !!LINES[j].d !== !!L.dashed) O.wrong++; } was = [j, q[0], q[1]]; } }
  return {lines: out.map((O, j) => ({x: LINES[j].x, there: O.got.subarray(Math.ceil(from), Math.floor(to)).reduce((a, x) => a + x, 0)/(Math.floor(to) - Math.ceil(from)), off: O.off.sort((a, b) => a - b)[O.off.length >> 1], step: O.step, wrong: O.wrong/Math.max(1, O.off.length)})), extra}; }
const show = m => m.lines.map(l => `${l.x}: ${(l.there*100).toFixed(1)}% ${(l.off*100).toFixed(1)} cm, step ${(l.step*100).toFixed(1)} cm${l.wrong > 0.01 ? ', wrong kind ' + (l.wrong*100).toFixed(0) + '%' : ''}`).join(' | ') + ` | no line: ${m.extra}`;
(async () => { let bad = 0; const ok = (good, text) => { console.log((good ? 'ok   ' : 'FAIL ') + text); if (!good) bad++; };
  const D = await drive(0, LEN), live = mark(D.ended, 60, LEN - 420), done = mark(D.r.lines, 40, LEN - 30);
  ok(D.last < D.first*2 + 0.3, `${km} km, ${D.looks} looks: ${D.first.toFixed(2)} ms a look early on, ${D.last.toFixed(2)} ms at the end; the map gets at most ${D.sent} points at once, ${D.ids} open pieces; memory ${D.mem.toFixed(0)} MB`);
  ok(live.lines.every(l => l.there > 0.985 && l.off < 0.1 && l.step < 0.12 && l.wrong < 0.02) && live.extra < 30, 'while driving: ' + show(live));
  ok(D.secs < km*4 + 5, `clean-up took ${D.secs.toFixed(1)} s, ${D.r.stats.lines} pieces`);
  ok(done.lines.every(l => l.there > 0.985 && l.off < 0.1 && l.step < 0.08 && l.wrong < 0.02) && done.extra < 30, 'after the clean-up: ' + show(done));
  // the same road again, only a part of it: the rest of the old map must stay
  const a = LEN*0.3, b = LEN*0.55, D2 = await drive(a, b, D.r.lines.map((L, i) => ({...L, id: 'old' + i, pts: Array.from(L.pts)}))), gone = new Set(D2.r.absorbed), all = D.r.lines.filter((L, i) => !gone.has('old' + i)).concat(D2.r.lines), again = mark(all, 40, LEN - 30);
  ok(again.lines.every(l => l.there > 0.985 && l.off < 0.1 && l.step < 0.15), `driven again from ${(a/1000).toFixed(1)} to ${(b/1000).toFixed(1)} km (${D2.r.absorbed.length} old pieces worked in): ` + show(again));
  const twice = all.reduce((n, L) => n + L.pts.length/2, 0)/D.r.lines.reduce((n, L) => n + L.pts.length/2, 0); ok(twice < 1.05, `no line there twice (${twice.toFixed(2)} times as many points)`);
  console.log(bad ? `${bad} failed` : 'long drive: all passed'); process.exit(bad ? 1 : 0); })().catch(e => { console.error(e); process.exit(1); });

// Signs and signals placed from boxes alone, on the made-up drive (no browser): node tests/things.js [seed]
// Boxes get the faults real ones have: jumpy edges, small signs often missed, false boxes, a car whose direction and
// tilt are never exactly known.
const TH = require('../things.js'), T = require('./live/track.js'), D = Math.PI/180;
let bad = 0; const ok = (c, m) => { console.log((c ? 'ok   ' : 'FAIL ') + m); if (!c) bad++; };
function drive(seed, how){
  let q = seed; const rnd = () => (q = (q*16807) % 2147483647)/2147483647, g = () => Math.sqrt(-2*Math.log(Math.max(1e-9, rnd())))*Math.cos(2*Math.PI*rnd());
  const real = [...T.signs.map(k => ({kind: k.kind === 'curve' ? 'warning' : 'regulatory', o: 'sign', s: k.s, x: k.x, w: k.kind === 'curve' ? 0.91 : 0.61, h: 0.76, up: 2.5, name: k.kind + (k.n||'')})), ...T.lights.map((k, i) => ({kind: 'tlight', o: 'tlight', s: k.s, x: k.x, w: 1.05, h: 1.05, px: 0.36, up: 5.6, name: 'signal' + i}))];
  for (const r of real){ const p = T.at(r.s, r.x); r.e = p[0]; r.n = p[1]; }
  const things = []; let last = null, shots = 0, dh = 0, dt = 0; const aimE = 0.15*D*g(), tiltE = 0.15*D*g(), cam = T.cam;
  for (let t=0.5; t<T.dur; t+=0.1){ const c = T.pose(t); if (last && Math.hypot(c.e - last.e, c.n - last.n) < Math.max(8, c.v*0.45) && t - last.t < 3) continue; last = {...c, t}; shots++;
    dh = dh*0.9 + 0.12*D*g(); dt = dt*0.7 + 0.15*D*g(); const looks = [];
    const box = (e, n, up, w, bw, o, kind, name) => { const de = e - c.e, dn = n - c.n, f = de*Math.sin(c.hd) + dn*Math.cos(c.hd), r = de*Math.cos(c.hd) - dn*Math.sin(c.hd); if (f < 4) return; const d = Math.hypot(f, r), u = 540 + cam.f*r/f, px = bw*cam.f/d;
      if (u < px/2 || u > 1080 - px/2) return; const te = (up - cam.h)/d; if (rnd() > (px < 9 ? 0.1 : px < 13 ? 0.55 : px < 20 ? 0.8 : 0.93)*(how.see || 1)) return;
      const j = 0.6 + px*0.02, u2 = u + g()*j, w2 = Math.max(4, px + 1 + g()*(0.8 + px*0.04)), az = c.hd + Math.atan((u2 - 540)/cam.f) + dh + aimE;
      looks.push({l: TH.look({e: c.e, n: c.n, ch: cam.h, az, te: te + g()*j/cam.f + dt + tiltE, aw: (w2 - 0.5)/cam.f*w/bw, px: w2}), o, kind, name}); };
    for (const r of real) box(r.e, r.n, r.up, r.w, r.px || r.w, r.o, r.kind, r.name);
    if (rnd() < how.junk){ const a = (rnd() - 0.5)*36*D, d = 15 + rnd()*60; box(c.e + Math.sin(c.hd + a)*d, c.n + Math.cos(c.hd + a)*d, rnd() < 0.5 ? 2.5 : 5.5, 0.7, 0.7, rnd() < 0.5 ? 'sign' : 'tlight', rnd() < 0.5 ? 'regulatory' : 'tlight', 'junk'); }
    const m = TH.match(looks.map(l => l.l), things.map(k => k.F), (i, j) => looks[i].o === things[j].o);
    looks.forEach((l, i) => { let k = things[m[i]]; if (!k) things.push(k = {o: l.o, kind: l.kind, R: [], n: 0, names: {}}); TH.keep(k.R, l.l); k.n++; k.names[l.name] = (k.names[l.name]||0) + 1; k.F = TH.fit(k.R, k.kind, k.F); }); }
  const out = {off: [], up: [], w: [], missed: [], twice: 0, junk: 0, shots}; const sure = things.filter(k => k.n >= 3 && k.F.err < 4.5 && k.F.chi < 2.4);
  for (const r of real){ if (how.v) console.log(r.name, sure.filter(k => k.names[r.name]).map(k => `off ${Math.hypot(k.F.e - r.e, k.F.n - r.n).toFixed(1)} m (says ±${k.F.err.toFixed(1)}), up ${k.F.up.toFixed(1)} (${r.up}), wide ${Math.exp(k.F.lw).toFixed(2)} (${r.w}), looks ${k.n}, fit ${k.F.chi.toFixed(1)}, made of ${JSON.stringify(k.names)}`).join('  ||  ') || 'missed: ' + JSON.stringify(things.filter(k => k.names[r.name]).map(k => [k.n, +k.F.err.toFixed(1), +k.F.chi.toFixed(1)])));
    const S = sure.filter(k => k.names[r.name] > k.n/2); if (!S.length){ out.missed.push(r.name); continue; } S.sort((a, b) => b.n - a.n); out.twice += S.length - 1; const k = S[0]; out.off.push(Math.hypot(k.F.e - r.e, k.F.n - r.n)); out.up.push(Math.abs(k.F.up - r.up)); out.w.push(Math.abs(Math.exp(k.F.lw)/r.w - 1)); }
  out.junk = sure.filter(k => (k.names.junk||0) > k.n/2).length; return out;
}
const med = a => a.slice().sort((x, y) => x-y)[a.length >> 1], p90 = a => a.slice().sort((x, y) => x-y)[Math.floor(a.length*0.9)];
if (process.argv[2]) console.log(drive(+process.argv[2], {junk: 0.25, v: 1}));
else {
  const all = []; for (let s=1;s<=40;s++) all.push(drive(s*7919, {junk: 0.25}));
  const off = all.flatMap(a => a.off), up = all.flatMap(a => a.up), w = all.flatMap(a => a.w), n = 40*(T.signs.length + T.lights.length), miss = all.flatMap(a => a.missed), c = {}; for (const m of miss) c[m] = (c[m]||0) + 1;
  console.log(`40 drives: placed ${off.length}/${n}, off ${med(off).toFixed(2)} m (90%: ${p90(off).toFixed(1)}), height ${med(up).toFixed(2)} m (${p90(up).toFixed(1)}), width ${(100*med(w)).toFixed(0)}% (${(100*p90(w)).toFixed(0)}%), doubled ${all.reduce((a, b) => a + b.twice, 0)}, junk ${all.reduce((a, b) => a + b.junk, 0)}, missed ${JSON.stringify(c)}`);
  ok(med(off) < 1.2, 'half of all signs and signals within 1.2 m'); ok(p90(off) < 3, '90% within 3 m'); ok(off.length > n*0.9, 'more than 90% placed'); ok(all.reduce((a, b) => a + b.twice, 0) <= 6, 'hardly any placed twice'); ok(all.reduce((a, b) => a + b.junk, 0) <= 8, 'hardly any junk');
  console.log(bad ? bad + ' FAILED' : 'things: all passed'); process.exit(bad ? 1 : 0);
}

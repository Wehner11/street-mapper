// Walking mode: straight lines from paint votes (white, dashed, double yellow) and curbs from the ground grid
// (straight street edges and a round cul-de-sac). Run: node tests/walk_lines.js
const WALK = require('../walk.js'), assert = require('assert');
const LANE = 0.2, lanes = new Map(); let sd = 3; const r = () => (sd = (sd*48271) % 2147483647)/2147483647;
const vote = (e, n, y, w) => { const k = Math.floor(e/LANE)+','+Math.floor(n/LANE); let v = lanes.get(k); if (!v){ v = [0,0]; lanes.set(k, v); } v[y?1:0] += w; };
const th = 0.3, ue = Math.sin(th), un = Math.cos(th);
const put = (off, y, dash) => { for (let s=0; s<80; s+=0.05){ if (dash && (s % 12) > 3) continue; for (let k=0;k<3;k++){ const o = off + (r()-0.5)*0.12 + (r()-0.5)*0.1; vote(s*ue + o*un, s*un - o*ue, y, 0.5); } } };
put(-5.5, 0); put(5.5, 0); put(-0.15, 1); put(0.15, 1); put(2.0, 0, true);
for (let i=0;i<400;i++) vote(r()*40-20, r()*80, r() < 0.3, 1.1);
const laneType = v => (v[0]+v[1] >= 1.0) ? (v[1] > v[0]*0.6 ? 'yellow' : 'white') : null;
const L = WALK.gridLines(lanes, LANE, laneType), off = (l, i) => l.pts[i*2]*un - l.pts[i*2+1]*ue;
const find = (o, f) => L.find(l => f(l) && Math.abs(off(l, 0) - o) < 0.1 && Math.abs(off(l, l.pts.length/2 - 1) - o) < 0.1);
assert(find(-5.5, l => !l.yellow && !l.dashed), 'left edge'); assert(find(5.5, l => !l.yellow && !l.dashed), 'right edge');
assert(find(2.0, l => !l.yellow && l.dashed), 'dashed lane line');
assert(find(-0.15, l => l.yellow && l.double) && find(0.15, l => l.yellow && l.double), 'double yellow, both stripes');
assert.strictEqual(L.length, 5, 'no extra lines from speckle: ' + L.length);
for (const l of L){ const n = l.pts.length/2, a = Math.atan2(l.pts[2*n-2]-l.pts[0], l.pts[2*n-1]-l.pts[1]); assert(Math.abs(a - th) < 0.01, 'straight, along the road'); }
// curbs: a cul-de-sac bulb (r 12) at the end of a 10 m wide street, sidewalk all round
const CELL = 0.5, cells = new Map(), G = ['road','sidewalk','grass','mulch','rock','plants','water'];
const set = (e, n, t) => { const v = new Float32Array(7); v[G.indexOf(t)] = 2; cells.set(Math.floor(e/CELL)+','+Math.floor(n/CELL), v); };
for (let e=-20; e<20; e+=0.5) for (let n=-20; n<60; n+=0.5){ const d = Math.hypot(e, n); let t = null;
  if (n <= 0){ if (d < 12) t = 'road'; else if (d < 14) t = 'sidewalk'; }
  else { if (Math.abs(e) < 5) t = 'road'; else if (Math.abs(e) < 7) t = 'sidewalk'; else if (d < 12) t = 'road'; else if (d < 14) t = 'sidewalk'; }
  if (t) set(e+0.25, n+0.25, t); }
const cellType = v => { let b=-1, bi=-1, s=0; for (let i=0;i<v.length;i++){ s+=v[i]; if (v[i]>b){ b=v[i]; bi=i; } } return s>=1.2 ? G[bi] : null; };
const C = WALK.curbs(cells, CELL, cellType);
const arc = C.find(c => c.len > 60 && (() => { const n = c.pts.length/2; let ok = 0; for (let i=0;i<n;i++){ const d = Math.hypot(c.pts[i*2], c.pts[i*2+1]); if (d > 11 && d < 12.6) ok++; } return ok > n*0.8; })());
assert(arc, 'cul-de-sac curb traced as a round curb');
const st = C.filter(c => c.len > 40 && Math.abs(c.pts[0] - c.pts[c.pts.length-2]) < 0.05);
assert(st.length >= 2, 'both straight street curbs, perfectly straight');
// walking surface: light concrete joined to the bottom of the picture becomes sidewalk; asphalt beyond stays road
const Wd = 20, Hd = 20, lab = new Uint8Array(Wd*Hd), lum = new Uint8Array(Wd*Hd);
for (let y=0;y<Hd;y++) for (let x=0;x<Wd;x++){ const i = y*Wd+x; lab[i] = y < 6 ? 10 : 0; lum[i] = x < 8 ? 80 : 170; }
const rr = {lab, lum, W: Wd, H: Hd}; WALK.surface(rr);
assert(lab[19*Wd + 15] === 1 && lab[8*Wd + 15] === 1, 'concrete under you is sidewalk'); assert(lab[19*Wd + 3] === 0, 'asphalt stays road');
console.log('walk lines/curbs/surface: all passed');

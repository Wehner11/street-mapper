// The ground beside the road as clean shapes (fields.js): ragged votes in, smooth areas out.   node tests/fields.js
const FIELDS = require('../fields.js'), C = 0.5, KIND = {road: 0, walk: 1, grass: 2}; let bad = 0, seed = 5; const rnd = () => (seed = (seed*16807) % 2147483647)/2147483647;
const ok = (c, t) => { console.log((c ? 'ok     ' : 'FAILED ') + t); if (!c) bad++; };
const cells = L => ({each(f, i0, j0, i1, j1){ for (const [k, v] of L){ const [i, j] = k.split(',').map(Number); if (i >= i0 && i <= i1 && j >= j0 && j <= j1) f(i, j, v); } }});
// a road along north, 10 m wide, concrete 1.5 m beside it on the right, grass out to 9 m from the road's edge, then only streaks; a tenth of the squares missing, gaps behind parked cars, specks
const truth = x => Math.abs(x) < 5 ? 'road' : x > 5 && x < 8 ? 'walk' : Math.abs(x) < 14 ? 'grass' : null, L = new Map();
for (let j=-120;j<120;j++) for (let i=-120;i<120;i++){ const x = (i + 0.5)*C, y = (j + 0.5)*C, t = truth(x); if (rnd() < 0.1) continue; const hole = x < -5 && Math.abs(((y + 60) % 20) - 10) < 1.2; if (hole) continue;
  if (!t){ if (rnd() < 0.12) L.set(i + ',' + j, KIND.grass); continue; } L.set(i + ',' + j, rnd() < 0.06 ? Math.floor(rnd()*3) : KIND[t]); }
for (let i=60;i<70;i++) for (let j=0;j<10;j++) L.set(i + ',' + j, KIND.grass);   // a patch of grass 30 m off the road
const n = 100, O = FIELDS.make(cells(L), C, -50, -50, 1, n, {band: 12, soft: 2}), at = (x, y) => FIELDS.pick(O, (Math.floor(y + 50)*n + Math.floor(x + 50))*4, 0.5);
{ let all = 0, right = 0; for (let y=-40;y<40;y++) for (const x of [-11, -9, -7, -3, 0, 3, 6.5, 10, 12]){ const t = {road: 'road', walk: 'paved', grass: 'green'}[truth(x)]; all++; if (at(x, y) === t) right++; } ok(right > all*0.97, `${(100*right/all).toFixed(1)}% of the places near the road painted as what they are, holes and specks and all`); }
{ let sum = 0, k = 0, rough = 0, last = null; for (let y=-40;y<40;y++){ let x = -5; while (x > -40 && at(x, y)) x--; sum += -x; k++; if (last != null) rough += Math.abs(x - last); last = x; } ok(sum/k > 11 && sum/k < 16, `the grass ends ${(sum/k - 5).toFixed(1)} m beside the road (seen well out to 9 m)`); ok(rough/k < 0.25, `its edge is smooth: it moves ${(rough/k).toFixed(2)} m per metre`); }
ok(!at(32, 2) && !at(33, 4), 'a patch far off the road is left out');
{ const J = FIELDS.job(cells(L), C, -50, -50, 1, n, {band: 12, soft: 2}); let q, k = 0; const was = Uint8Array.from(O); do { q = J.next(); k++; } while (!q.done); ok(k > 8 && q.value.every((v, i) => v === was[i]), `in ${k} small steps it comes out the same`); }
{ const Q = FIELDS.make(cells(L), C, -50, -50, 1, n, {band: 12, soft: 2, discs: [{e: 9, n: 20, r: 7}]}); ok(FIELDS.pick(Q, (70*n + 59)*4) === 'road', 'the round end of a street is paved'); }
ok(FIELDS.make(cells(new Map()), C, 0, 0, 1, 40).every(v => !v), 'nothing known, nothing painted');
{ const t = performance.now(); for (let i=0;i<5;i++) FIELDS.make(cells(L), C, -180, -180, 1, 360); console.log(`       a whole map picture (360 x 360) takes ${((performance.now() - t)/5).toFixed(0)} ms here`); }
console.log(bad ? `fields: ${bad} FAILED` : 'fields: all passed'); process.exit(bad ? 1 : 0);

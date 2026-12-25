// The ground beside the road as clean shapes. What the scene AI said of each half-metre square (World.cells) is ragged: specks, holes behind parked cars,
// streaks along the line of sight, and the further from the road the worse, because it was only seen at a flat angle. Here it is blurred into smooth fields;
// the map's shader (map3d.js) and the small round map (app.js) cut clean edges out of them. Only a band along the road is kept.
//   FIELDS.make(cells, C, x0, y0, m, n, o) -> Uint8Array n*n*4, row 0 in the south: of what is known round a place, the share that is green, paved, road (0..255 each);
//     and whether the place counts: how much round it is known, less with the distance from the road (from about 122 on it does)
//     cells: World.cells, C: the size of its squares (m), x0, y0: the south-west corner (m), m: metres per texel
//     o: {band: how far from the road (m), soft: how wide the blur is (m), discs: [{e, n, r}] places that are paved road all over (the round end of a street)}
//   FIELDS.job(...): the same in small steps, for a drawing loop that must not stand still: const J = FIELDS.job(...); while (time is left) { q = J.next(); if (q.done) use(q.value); }
var FIELDS = (() => {
  const F = {}, mem = new Map();
  const room = n => { let M = mem.get(n); if (!M) mem.set(n, M = {g: new Float32Array(n*n), p: new Float32Array(n*n), r: new Float32Array(n*n), k: new Float32Array(n*n), b: new Float32Array(n*n), t: new Float32Array(n*n), out: new Uint8Array(n*n*4)}); return M; };
  // the average over h texels to each side, along the rows, then along the columns: the work does not depend on h
  function blur(X, T, n, h){ const w = 1/(2*h + 1), S = new Float32Array(n);
    for (let y=0;y<n;y++){ const o = y*n; let s = 0; for (let x=0;x<h;x++) s += X[o+x]; for (let x=0;x<n;x++){ if (x + h < n) s += X[o+x+h]; if (x > h) s -= X[o+x-h-1]; T[o+x] = s*w; } }
    for (let y=0;y<h;y++) for (let x=0;x<n;x++) S[x] += T[y*n+x];
    for (let y=0;y<n;y++){ const a = (y + h)*n, d = (y - h - 1)*n, o = y*n; if (y + h < n) for (let x=0;x<n;x++) S[x] += T[a+x]; if (y > h) for (let x=0;x<n;x++) S[x] -= T[d+x]; for (let x=0;x<n;x++) X[o+x] = S[x]*w; } }
  // the kinds (World.GTYPES): road, sidewalk, grass, mulch, rock, plants, water -> 2 road, 1 paved, 0 green
  const SORT = [2, 1, 0, 0, 1, 0, -1];
  F.job = function*(cells, C, x0, y0, m, n, o = {}){
    const {g, p, r, k, b, t, out} = room(n), band = o.band ?? 12, soft = o.soft ?? 2, one = (C/m)*(C/m), K = [g, p, r]; g.fill(0); p.fill(0); r.fill(0); let any = false;
    cells.each((i, j, q) => { const s = SORT[q]; if (!(s >= 0)) return; const x = Math.floor(((i + 0.5)*C - x0)/m), y = Math.floor(((j + 0.5)*C - y0)/m); if (x < 0 || y < 0 || x >= n || y >= n) return; K[s][y*n + x] += one; any = true; }, Math.floor(x0/C), Math.floor(y0/C), Math.floor((x0 + n*m)/C), Math.floor((y0 + n*m)/C));
    if (!any){ out.fill(0); return out; }
    for (const d of o.discs || []){ const R = d.r/m, cx = (d.e - x0)/m - 0.5, cy = (d.n - y0)/m - 0.5; for (let y=Math.max(0, Math.ceil(cy - R)); y<=Math.min(n - 1, cy + R); y++) for (let x=Math.max(0, Math.ceil(cx - R)); x<=Math.min(n - 1, cx + R); x++) if ((x - cx)**2 + (y - cy)**2 <= R*R){ g[y*n+x] = p[y*n+x] = 0; r[y*n+x] = 1; } }
    for (let q=0;q<n*n;q++){ const s = g[q] + p[q] + r[q]; if (s > 1){ g[q] /= s; p[q] /= s; r[q] /= s; } k[q] = s > 1 ? 1 : s; b[q] = r[q]; } yield;
    const h = Math.max(1, Math.round(soft/m)), hk = Math.max(1, Math.round(1.5*soft/m)), hb = Math.max(1, Math.round(band*0.67/m)); for (const [X, w] of [[g, h], [p, h], [r, h], [k, hk], [b, hb]]){ blur(X, t, n, w); yield; blur(X, t, n, w); yield; }
    // how near the road is: the share of road within `band`, seen through a blur twice as wide as it (0.03 at the outer end of the band)
    for (let q=0,z=0;q<n*n;q++,z+=4){ const v = b[q] <= 0.02 ? 0 : b[q] >= 0.09 ? 1 : (b[q] - 0.02)/0.07, s = g[q] + p[q] + r[q]; if (!v || s < 0.01){ out[z] = out[z+1] = out[z+2] = out[z+3] = 0; continue; } const f = 255/s; out[z] = g[q]*f; out[z+1] = p[q]*f; out[z+2] = r[q]*f; out[z+3] = Math.min(255, 255*k[q]*v); }
    return out; };
  F.make = (...a) => { const J = F.job(...a); let q; do q = J.next(); while (!q.done); return q.value; };
  // what to paint at one texel: a colour of COL {green, paved, road: [r, g, b]} or null. (The shader in map3d.js does the same, with soft edges.)
  F.pick = (O, z, roadAt = 0.5) => { if (O[z+3] < 122) return null; if (O[z+2] > roadAt*255) return 'road'; return O[z+1]*1.4 > O[z] ? 'paved' : 'green'; };
  return F;
})();
if (typeof module !== 'undefined') module.exports = FIELDS;

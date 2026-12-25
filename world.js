// World: the map being built. Local coordinates are meters east (e) and north (n) of the first GPS fix.
{
const CELL = 0.5;                       // ground grid cell size, meters
const LANE = 0.2;                       // lane-line cell size, meters
const GTYPES = ['road','sidewalk','grass','mulch','rock','plants','water'];
const GCOL = {road:0x3a3f45, sidewalk:0xeef2ef, grass:0x4fc25a, mulch:0x8a5a36, rock:0x9c9a94, plants:0x1f8a48, water:0x2a6fd6};
const GNAME = {road:'Road', sidewalk:'Sidewalk', grass:'Grass', mulch:'Mulch / dirt', rock:'Rock', plants:'Plants', water:'Water'};
// Objects: merge radius (m) and how many sightings before it counts as real.
const OBJ = {
  tree:   {r:2.2, need:3, name:'Trees'},
  house:  {r:7,   need:3, name:'Houses'},
  pole:   {r:1.2, need:3, name:'Poles'},
  light:  {r:1.5, need:3, name:'Streetlights'},
  sign:   {r:1.6, need:3, name:'Signs'},
  fence:  {r:2.5, need:4, name:'Fences'},
  stop:   {r:2,   need:2, name:'Stop signs'},
  hydrant:{r:1.2, need:2, name:'Hydrants'},
  bench:  {r:1.5, need:2, name:'Benches'},
  tlight: {r:2,   need:2, name:'Traffic lights'},
  meter:  {r:1,   need:2, name:'Parking meters'},
  mailbox:{r:1,   need:3, name:'Mailboxes'},
  planter:{r:1,   need:3, name:'Planters'},
  railing:{r:2.5, need:4, name:'Railings'},
  flag:   {r:2,   need:3, name:'Flags'},
  steps:  {r:2,   need:3, name:'Steps'},
  fountain:{r:3,  need:3, name:'Fountains'},
  shrub:  {r:1.5, need:3, name:'Shrubs'},
  box:    {r:1.2, need:3, name:'Utility boxes'},
};

// ---- the ground in half-metre squares ----
// What the scene AI saw there: a few votes each for road, sidewalk, grass ..., and for walls and barriers. Kept in blocks of 16 x 16 squares
// (8 m), one byte per kind, a byte counting sixteenths of a vote. Blocks the car has left behind keep only what won and how clearly: about half
// a megabyte a mile. (As one small list per square it was fifty times that, and a long drive filled the phone's memory.)
const BS = 16, NK = GTYPES.length, VOTE = 16, GI = Object.fromEntries(GTYPES.map((g, i) => [g, i])), split = k => { const c = k.indexOf(','); return [+k.slice(0, c), +k.slice(c + 1)]; }, copy = a => a ? Uint8Array.from(a) : null;
class Ground {
  constructor(){ this.b = new Map(); this.count = GTYPES.map(() => 0); this.fresh = new Set(); this.wide = new Set(); this.r = 1; }
  at(i, j, make){ const k = ((i >> 4) + 1048576)*2097152 + (j >> 4) + 1048576; let B = this.b.get(k); if (!B && make) this.b.set(k, B = {i: i >> 4, j: j >> 4, v: null, t: new Uint8Array(BS*BS), c: new Uint8Array(BS*BS), w: null, a: null, b: null}); return B; }
  // a block being voted on: all kinds' votes (t: what is winning + 1, 0 = not known yet; c: the winner's votes)
  open(B){ if (B.v) return B.v; const v = B.v = new Uint8Array(BS*BS*NK); for (let c=0;c<BS*BS;c++) if (B.t[c]){ const o = c*NK, t = B.t[c] - 1; v[o+t] = B.c[c]; const a = B.a ? B.a[c]/255 : t === GI.sidewalk ? 1 : 0, b = B.b ? B.b[c]/255 : t === GI.road ? 1 - a : 0, all = B.c[c]/Math.max(0.25, t === GI.road ? b : t === GI.sidewalk ? a : 1 - a - b); if (t !== GI.sidewalk) v[o + GI.sidewalk] = Math.min(255, Math.round(a*all)); if (t !== GI.road) v[o + GI.road] = Math.min(255, Math.round(b*all)); } this.wide.add(B); return v; }
  judge(B, c){ const v = B.v, o = c*NK; let s = 0, m = 0, k = -1; for (let q=0;q<NK;q++){ const x = v[o+q]; s += x; if (x > m){ m = x; k = q; } } const t = s >= 1.2*VOTE ? k + 1 : 0, was = B.t[c]; B.c[c] = m; if (t !== was){ if (was) this.count[was-1]--; if (t) this.count[t-1]++; B.t[c] = t; } }
  whole(x){ this.r = (this.r*1103515245 + 12345) & 0x7fffffff; return Math.floor(x + this.r/0x80000000); }   // small votes count too, on average
  vote(i, j, g, w){ const a = this.whole(w*VOTE); if (!a) return; const B = this.at(i, j, true), c = (j & 15)*BS + (i & 15), o = c*NK, v = this.open(B); if (v[o+g] + a > 255) for (let q=0;q<NK;q++) v[o+q] >>= 1; v[o+g] = Math.min(255, v[o+g] + a); this.judge(B, c); this.fresh.add(B); }   // (a full byte halves all kinds of its square, so new looks still count)
  wall(i, j, w){ const a = this.whole(w*VOTE); if (!a) return; const B = this.at(i, j, true), c = (j & 15)*BS + (i & 15); if (!B.w) B.w = new Uint8Array(BS*BS); B.w[c] = Math.min(255, B.w[c] + a); this.fresh.add(B); }
  walls(i, j){ const B = this.at(i, j); return B && B.w ? B.w[(j & 15)*BS + (i & 15)]/VOTE : 0; }
  kind(i, j){ const B = this.at(i, j); return B ? B.t[(j & 15)*BS + (i & 15)] - 1 : -1; }   // a number (GTYPES), or -1: not known
  // How much of each square's votes say one kind (0..255), for a whole block; null: no square is in doubt. A strip of sidewalk far off is thinner than the scene AI's
  // cells: it seldom wins a square, but it leaves a ridge that can be followed along the road; and the far end of a side street fades out slowly instead of ending.
  shares(B, g){ const v = B.v; if (!v) return g === GI.road ? B.b : B.a; let A = null, doubt = false; for (let c=0;c<BS*BS;c++){ const o = c*NK, m = v[o+g]; if (!m) continue; let s = 0; for (let q=0;q<NK;q++) s += v[o+q]; const a = Math.round(255*m/s); if (a > 12){ (A = A || new Uint8Array(BS*BS))[c] = a; if (a < 243) doubt = true; } } return doubt || g === GI.sidewalk ? A : null; }
  // what is known of a square: r[0] = share of road, r[1] = share of sidewalk; the answer is how sure (0 = not known, 1 = known)
  look(i, j, r){ const B = this.at(i, j); if (!B) return 0; const c = (j & 15)*BS + (i & 15); if (B.v){ const o = c*NK; let s = 0; for (let q=0;q<NK;q++) s += B.v[o+q]; if (s < VOTE/2) return 0; r[0] = B.v[o + GI.road]/s; r[1] = B.v[o + GI.sidewalk]/s; return Math.min(1, s/(1.2*VOTE)); }
    if (!B.t[c]) return 0; const t = B.t[c] - 1; r[1] = B.a ? B.a[c]/255 : t === GI.sidewalk ? 1 : 0; r[0] = B.b ? B.b[c]/255 : t === GI.road ? 1 - r[1] : 0; return 1; }
  // every known square between two corners (squares, both included): f(i, j, kind)
  each(f, i0 = -1e8, j0 = -1e8, i1 = 1e8, j1 = 1e8){ const a0 = i0 >> 4, a1 = i1 >> 4, b0 = j0 >> 4, b1 = j1 >> 4, one = B => { if (B.i < a0 || B.i > a1 || B.j < b0 || B.j > b1) return; const x = B.i*BS, y = B.j*BS, t = B.t; for (let c=0;c<BS*BS;c++) if (t[c]){ const i = x + (c & 15), j = y + (c >> 4); if (i >= i0 && i <= i1 && j >= j0 && j <= j1) f(i, j, t[c] - 1); } };
    if ((a1 - a0 + 1)*(b1 - b0 + 1) > this.b.size) for (const B of this.b.values()) one(B); else for (let a=a0;a<=a1;a++) for (let b=b0;b<=b1;b++){ const B = this.at(a*BS, b*BS); if (B) one(B); } }
  // blocks further than r squares from here are put away: the winner stays, the other votes go
  rest(i, j, r){ for (const B of this.wide) if (Math.abs(B.i*BS + 8 - i) > r || Math.abs(B.j*BS + 8 - j) > r){ B.a = this.shares(B, GI.sidewalk); B.b = this.shares(B, GI.road); for (let c=0;c<BS*BS;c++) if (!B.t[c]) B.c[c] = 0; B.v = null; this.wide.delete(B); } }
  get size(){ return this.count.reduce((a, n) => a + n, 0); }
  clear(){ this.b.clear(); this.count.fill(0); this.fresh.clear(); this.wide.clear(); }
  put(i, j, k, c = 4*VOTE){ const B = this.at(i, j, true), q = (j & 15)*BS + (i & 15); if (B.v){ B.v.fill(0, q*NK, q*NK + NK); B.v[q*NK + k] = c; } if (B.a) B.a[q] = k === GI.sidewalk ? 255 : 0; if (B.b) B.b[q] = k === GI.road ? 255 : 0; if (B.t[q]) this.count[B.t[q]-1]--; B.t[q] = k + 1; B.c[q] = c; this.count[k]++; this.fresh.add(B); }   // known from elsewhere
  // for saving: pages of 8 x 8 blocks (64 m), only those that changed since the last time (or all of them)
  pages(all){ const P = new Map(); for (const B of all ? this.b.values() : this.fresh) P.set((B.i >> 3) + ',' + (B.j >> 3), null); this.fresh.clear(); const n = BS*BS;
    for (const p of P.keys()){ const [a, b] = split(p), L = []; for (let x=0;x<8;x++) for (let y=0;y<8;y++){ const B = this.at((a*8 + x)*BS, (b*8 + y)*BS); if (B) L.push(B); } const r = {ij: new Int32Array(L.length*2), t: new Uint8Array(L.length*n), c: new Uint8Array(L.length*n), w: L.map(B => B.w && B.w.slice()), a: L.map(B => copy(this.shares(B, GI.sidewalk))), b: L.map(B => copy(this.shares(B, GI.road)))}; L.forEach((B, k) => { r.ij[k*2] = B.i; r.ij[k*2+1] = B.j; r.t.set(B.t, k*n); r.c.set(B.c, k*n); }); P.set(p, r); } return P; }
  page(r){ const n = BS*BS; for (let k=0;k<r.ij.length/2;k++){ const B = this.at(r.ij[k*2]*BS, r.ij[k*2+1]*BS, true); for (const t of B.t) if (t) this.count[t-1]--; B.v = null; this.wide.delete(B); B.t.set(r.t.subarray(k*n, k*n + n)); B.c.set(r.c.subarray(k*n, k*n + n)); if (r.w && r.w[k]) B.w = Uint8Array.from(r.w[k]); B.a = copy(r.a && r.a[k]); B.b = copy(r.b && r.b[k]); for (const t of B.t) if (t) this.count[t-1]++; } }
  // the kinds in all blocks (8 m), or in those within `rad` blocks of the places in `at` ([e, n, ...] in metres), for the walking worker
  blocks(at, rad = 6){ let L; if (!at) L = [...this.b.values()]; else { const want = new Set(), done = new Set(); L = []; for (const p of at){ const i = Math.floor(p[0]/CELL/BS), j = Math.floor(p[1]/CELL/BS), k = i*100003 + j; if (done.has(k)) continue; done.add(k); for (let a=-rad;a<=rad;a++) for (let b=-rad;b<=rad;b++) want.add((i + a) + ',' + (j + b)); } for (const B of this.b.values()) if (want.has(B.i + ',' + B.j)) L.push(B); }
    const r = {ij: new Int32Array(L.length*2), t: new Uint8Array(L.length*BS*BS)}; L.forEach((B, k) => { r.ij[k*2] = B.i; r.ij[k*2+1] = B.j; r.t.set(B.t, k*BS*BS); }); return r; }
  // the known squares of an area as few rectangles, each of one kind: f(i, j, across, up, kind)
  boxes(f){ const P = new Set(); for (const B of this.b.values()) P.add((B.i >> 3) + ',' + (B.j >> 3)); const N = 8*BS, K = new Uint8Array(N*N);
    for (const p of P){ const [a, b] = split(p), x0 = a*N, y0 = b*N; K.fill(0); this.each((i, j, k) => { K[(j - y0)*N + i - x0] = k + 1; }, x0, y0, x0 + N - 1, y0 + N - 1);
      for (let y=0;y<N;y++) for (let x=0;x<N;x++){ const k = K[y*N + x]; if (!k) continue; let w = 1, h = 1; while (x + w < N && K[y*N + x + w] === k) w++; grow: for (; y + h < N; h++) for (let q=0;q<w;q++) if (K[(y + h)*N + x + q] !== k) break grow; for (let q=0;q<h;q++) K.fill(0, (y + q)*N + x, (y + q)*N + x + w); f(x0 + x, y0 + y, w, h, k - 1); } } }
  // for a backup file: each block as 256 digits (0: not known)
  text(){ const T = []; for (const B of this.b.values()) if (B.t.some(Boolean)) T.push([B.i, B.j, Array.from(B.t).join('')]); return T; }
  read(T){ for (const [i, j, s] of T) for (let c=0;c<BS*BS;c++){ const t = +s[c]; if (t > 0 && t <= NK) this.put(i*BS + (c & 15), j*BS + (c >> 4), t - 1); } }
}

const W = {CELL, LANE, GTYPES, GCOL, GNAME, OBJ,
  origin:null,          // {lat, lon}
  cells:new Ground(),   // votes for road, sidewalk, grass ... in half-metre squares
  lanes:new Map(),      // "i,j" (LANE m cells) -> [white votes, yellow votes]
  medians:[],           // found by W.findMedians()
  lines:[],             // lane markings as clean polylines: {id, pts:[e,n,...], paint:[0/1 per point], inf:[0/1 per point: inferred], yellow, dashed, ev, conf, inferred}
  tiles:new Map(),      // road photo tiles "i,j" -> {i,j,size,bm} (drawn by the 3D map; the pixels live in IndexedDB)
  culs:[],              // cul-de-sacs found by W.findCulDeSacs()
  objs:[],              // {id,o,e,n,w,h,c(count),t(last seen ms),manual}
  path:[],              // [e,n,alt|null,t]
  alts:[],              // own elevation samples [e,n,alt]
  dirty:{cells:true, objs:true, path:true, terrain:true, lanes:true, lines:true, tiles:false},
  nextId:1,
};

// Metres in a degree north and east, for the earth's real, slightly flattened shape (the round numbers were 0.4% short
// going north, 17 m on a 4 km drive). They are kept with the map's origin: maps saved before keep the numbers they were made with.
const perDegree = lat => { const p = lat*Math.PI/180; return {mN: 111132.95 - 559.85*Math.cos(2*p) + 1.175*Math.cos(4*p), mE: 111412.88*Math.cos(p) - 93.5*Math.cos(3*p) + 0.118*Math.cos(5*p)}; };
W.toLocal = (lat, lon) => {
  const O = W.origin || (W.origin = {lat, lon, ...perDegree(lat)});
  return {e: (lon - O.lon)*(O.mE || 111320*Math.cos(O.lat*Math.PI/180)), n: (lat - O.lat)*(O.mN || 110540)};
};
W.toLatLon = (e, n) => { const O = W.origin; return {lat: O.lat + n/(O.mN || 110540), lon: O.lon + e/(O.mE || 111320*Math.cos(O.lat*Math.PI/180))}; };

// Ground votes
W.voteGround = (e, n, g, wgt) => {
  const gi = GI[g]; if (gi == null) return;
  W.cells.vote(Math.floor(e/CELL), Math.floor(n/CELL), gi, wgt); W.dirty.cells = true;
};
W.cellType = (v) => { let b=-1,bi=-1,s=0; for(let i=0;i<v.length;i++){s+=v[i]; if(v[i]>b){b=v[i];bi=i;}} return s>=1.2? GTYPES[bi] : null; };

W.voteLane = (e, n, yellow, wgt) => {
  const key = Math.floor(e/LANE)+','+Math.floor(n/LANE);
  let v = W.lanes.get(key); if(!v){ v=[0,0]; W.lanes.set(key,v); }
  v[yellow?1:0] += wgt; W.dirty.lanes = true;
};
W.laneType = v => (v[0]+v[1] >= 1.0) ? (v[1] > v[0]*0.6 ? 'yellow' : 'white') : null;

// ---- signs, stop signs and signals: one thing on the map for each real one ----
// things.js works out where each stands from all looks at it. A thing is only shown (ob.sure) when enough looks from
// different places agree on it (more of them for a sign that looks like none in the catalogue), and when it was not missing in most photos that should have shown it.
// Poles, boxes, trees, hydrants ... stand on the ground: they are placed by their foot, by the same rules (one look alone never puts anything on the map).
const FOOT = {pole: 'pole', light: 'pole', box: 'pole', tree: 'tree', shrub: 'tree', hydrant: 'hydrant', meter: 'meter', bench: 'bench', planter: 'planter'}, FAM = {sign: 's', stop: 's', tlight: 'l', ...FOOT};
W.replace = ob => { if (ob.F && ob.rays && ob.rays.length && !ob.kept) place(ob); W.dirty.objs = true; };   // something new is known about a sign (what it is): work out its place again
const kindOf = ob => FOOT[ob.o] ? FOOT[ob.o] : ob.o === 'tlight' ? 'tlight' : ob.o === 'stop' ? 'stop' : THINGS.KNOWN[ob.cat] ? ob.cat : 'sign';
// A sign found in the official catalogue has a known size, which says a lot about how far away it is
// The finder of cars and people knows only one kind of sign: to it every red sign is a stop sign. The words on the sign, or what it looks like to the sign matcher, can say no.
const noStop = ob => !!(ob.said && ob.said.conf >= 75 && ob.said.code !== 'R1-1' && ob.said.kind !== 'business') || typeof SIGNLIB !== 'undefined' && (SIGNLIB.like(ob, 'R01-01') ?? 1) < 0.3;
const knownOf = ob => { const k = kindOf(ob), id = ob.o !== 'tlight' && !FOOT[ob.o] && typeof SIGNLIB !== 'undefined' ? SIGNLIB.of(ob) : null; if (!id) return k; const [w] = SIGNLIB.size(id), K = THINGS.KNOWN[k]; return {...K, w, dw: ob.o === 'stop' ? 0.12 : 0.17}; };
function place(ob){
  const F = ob.F = THINGS.fit(ob.rays, knownOf(ob), ob.F && ob.rays.length > 1 ? ob.F : null, ob.base);
  if (FOOT[ob.o]) return standing(ob, F);
  if (!ob.manual){ ob.e = F.e; ob.n = F.n; } ob.up = F.up; ob.err = F.err; ob.pw = Math.min(50, 1/Math.max(0.15, F.err)**2); ob.w = ob.o === 'tlight' ? 0.36 : Math.exp(F.lw);
  if (ob.info && ob.hd != null){ const r = ob.rays[ob.rays.length-1], h = ob.hd - Math.PI, side = (F.e - r.e)*Math.cos(h) - (F.n - r.n)*Math.sin(h); ob.info.mount = Math.abs(side) < 7.5 && F.up > 4.2 ? 'mast arm' : 'pole'; ob.info.arm = ob.mast ? armOf(ob, ob.mast).lat : Math.max(3, Math.min(12, 7 - side)); ob.info.up = +F.up.toFixed(1); }
  judge(ob);
}
// Something that stands on the ground: how high it reaches says what it is
function standing(ob, F){
  if (!ob.manual){ ob.e = F.e; ob.n = F.n; } ob.err = F.err; ob.pw = Math.min(50, 1/Math.max(0.15, F.err)**2); ob.w = Math.exp(F.lw);
  const top = ob.rays.filter(r => r.tt != null).map(r => r.ch + r.tt*Math.hypot(F.e - r.e, F.n - r.n)).sort((a, b) => a - b), h = top.length ? top[top.length >> 1] : null; if (h != null) ob.h = Math.max(0.2, h);
  if (!ob.manual && h != null){ const k = FOOT[ob.o]; if (k === 'pole'){ ob.o = h < 1.7 && ob.w >= 0.45 ? 'box' : 'pole'; ob.stub = h < 1.7 && ob.w < 0.45; } else if (k === 'tree') ob.o = h < 2.2 ? 'shrub' : 'tree'; }
  judge(ob);
}
// where a pole stands, seen from a light: lat = metres to the light's own right (where its mast stands), lon = metres along the road
const armOf = (L, p) => { const h = L.hd || 0, de = p.e - L.e, dn = p.n - L.n; return {lat: -de*Math.cos(h) + dn*Math.sin(h), lon: de*Math.sin(h) + dn*Math.cos(h)}; };
// A pole that carries a sign or a light is part of it. The pole beside a light over the road is its mast: it says how long the arm is. A trunk is part of its tree.
// (While driving only round the car, where something can have changed: each pole against each sign and tree of an hour's drive took a tenth of a second, every two seconds.)
function posts(all){
  const here = all ? null : W.path[W.path.length-1], by = (o, r) => !here || Math.abs(o.e - here[0]) < r && Math.abs(o.n - here[1]) < r;
  const P = W.objs.filter(o => FOOT[o.o] === 'pole' && !o.manual && o.F && !o.gone && by(o, 260)); if (!P.length) return;
  const sq = (i, j) => i*65536 + j, grid = L => { const G = new Map(); for (const o of L){ const k = sq(Math.floor(o.e/16), Math.floor(o.n/16)), q = G.get(k); if (q) q.push(o); else G.set(k, [o]); } return G; };
  const HG = grid(W.objs.filter(o => FAM[o.o] && !FOOT[o.o] && o.sure !== false && by(o, 280))), TG = grid(W.objs.filter(o => FOOT[o.o] === 'tree' && o.sure && by(o, 280)));
  const round = (G, p) => { const a = Math.floor(p.e/16), b = Math.floor(p.n/16), L = []; for (let i=a-1;i<=a+1;i++) for (let j=b-1;j<=b+1;j++){ const q = G.get(sq(i, j)); if (q) L.push(...q); } return L; };
  for (const p of P){ const was = !!p.post, H = round(HG, p), T = round(TG, p); p.post = false;
    for (const s of H){ const d = Math.hypot(s.e - p.e, s.n - p.n); if (d > 16) continue; if (d < Math.min(3.5, 1 + 1.2*((s.err||1) + p.err))){ p.post = true; break; }
      if (s.o === 'tlight' && s.info && s.info.mount === 'mast arm' && s.hd != null){ const q = armOf(s, p); if (q.lat > 2.5 && q.lat < 15 && Math.abs(q.lon) < 3.5){ p.post = true; if (p.hits >= 3 && p.err < 2 && !(s.mast && s.mast.hits > p.hits)){ s.mast = {e: p.e, n: p.n, hits: p.hits}; s.info.arm = +q.lat.toFixed(1); W.dirty.objs = true; } } } }
    if (!p.post) for (const t of T) if (Math.hypot(t.e - p.e, t.n - p.n) < 1.2 + 0.5*(t.err + p.err)){ p.post = true; break; }
    if (p.post !== was){ judge(p); W.dirty.objs = true; } }
}
const judge = ob => { const F = ob.F; if (FOOT[ob.o]){ ob.sure = !!ob.manual || !!F && ob.hits >= 3 && (!!ob.kept || (ob.ev ?? 9) >= 2 && (ob.hits >= 4 ? F.err < 5.2 && F.chi < 1.6 : F.err < 2 && F.chi < 1.1 || F.err < 3.4 && F.chi < 0.7)) && ob.hits > (ob.miss||0)*1.3 && !ob.post && !ob.stub; return; }
  const big = ob.rays && ob.rays.some(r => r.px > 42); ob.sure = !!ob.manual || !!ob.kept || !!F && ob.hits >= (big ? 2 : 3) && (ob.ev ?? 9) >= (ob.fit && !ob.lib ? 3 : 2) && F.err < 4.5 && F.chi < 2.4 && ob.hits > (ob.miss||0)*0.5; };
// The aim of the phone is known better now: looks made before that (r.y: the aim they were made with) are turned by the difference, and what they saw is placed again. last: from now on it stays
W.reaim = (yaw, last) => { let any = false; for (const ob of W.objs){ if (!ob.rays) continue; let k = 0; for (const r of ob.rays) if (r.y != null){ const d = yaw - r.y; r.az = Math.atan2(Math.sin(r.az - d), Math.cos(r.az - d)); if (last) delete r.y; else r.y = yaw; if (Math.abs(d) > 1e-4) k++; } if (k && ob.F && !ob.kept){ ob.F = null; place(ob); any = true; } } if (any) W.dirty.objs = true; };
// All looks from one place (the car stands at a light) count together like one, at most like two, shared out between "it is there" and "it is not" as often as each was the case.
// (A miss used to count in full and a hit a fifth: a minute at a red light took poles off the map that the AI finds in two pictures out of three, even those of earlier drives.)
function tally(ob, at, hit, w = 1, ev = 0){
  let p = ob.spot; if (!p || Math.hypot(p.e - at.e, p.n - at.n) > 1.2) p = ob.spot = {e: at.e, n: at.n, k: 0, h: 0, m: 0, v: 0, H: 0, M: 0, V: 0};
  p.k++; if (hit){ p.h += w; p.v += ev; } else p.m += w; const s = Math.min(2, 0.8 + 0.2*p.k)/p.k, H = p.h*s, M = p.m*s, V = p.v*s;
  ob.hits = Math.max(0, (ob.hits||0) + H - p.H); ob.miss = Math.max(0, (ob.miss||0) + M - p.M); if (!ob.kept) ob.ev = Math.max(0, (ob.ev||0) + V - p.V); p.H = H; p.M = M; p.V = V; }
// Everything one photo shows, sorted onto the things already known (each used once) or added as new ones.
// L: [{o: sign | stop | tlight, look: THINGS.look(...), hd: which way it faces, cat, label, info, px, snap: () => its picture,
//      veto: it looked like one but is not, ev: how much this look counts (1 = clearly one, 0.4 = maybe)}]; seen(ob, p): should this photo show the thing p says is there?
// ground: the looks are at things that stand on the ground (THINGS.foot); the two sorts are never mixed in one call
W.sightAll = (L, shot, cam, seen, ground = false) => {
  const near = W.objs.filter(ob => FAM[ob.o] && !!FOOT[ob.o] === ground && Math.hypot(ob.e - cam.e, ob.n - cam.n) < (ground ? 80 : 230) && (ob.F || ob.sure || ob.manual || !ground || ob.c >= OBJ[ob.o].need)), now = Date.now();
  if (ground && L.length){   // the post of a sign or light seen right there is no thing of its own
    const H = W.objs.filter(ob => FAM[ob.o] && !FOOT[ob.o] && ob.F && (ob.sure || ob.hits >= 2) && Math.hypot(ob.e - cam.e, ob.n - cam.n) < 70).map(ob => THINGS.predict(ob.F, cam));
    L = L.filter(l => FOOT[l.o] !== 'pole' || !H.some(p => Math.abs(Math.atan2(Math.sin(l.look.az - p.az), Math.cos(l.look.az - p.az))) < 0.5*Math.exp(p.la) + 0.007 + (l.look.q||0) && Math.abs(Math.log(l.look.far/p.d)) < 0.5)); }
  for (const ob of near) if (!ob.F){ const K = THINGS.KNOWN[kindOf(ob)]; ob.base = {e: ob.e, n: ob.n, up: ob.up || K.up, lw: Math.log(ob.o === 'tlight' ? K.w : ob.w || K.w), s: ob.manual ? 1.5 : Math.max(3, ob.err || 3)};   // from an older map: GPS may put today's drive a few metres beside it
    ob.F = {...ob.base, daz: 0, dte: 0, err: ob.base.s, chi: 0, C: Float64Array.from({length: 36}, (_, i) => i % 7 ? 0 : [ob.base.s**2, ob.base.s**2, 0.25, 0.04, 1e-5, 1e-5][i/7])}; ob.rays = ob.rays || []; ob.kept = true; ob.hits = ob.hits || 3; }
  const m = THINGS.match(L.map(l => l.look), near.map(ob => ob.F), (i, j) => FAM[L[i].o] === FAM[near[j].o] && !(near[j].shots && near[j].shots.includes(shot)));
  const out = L.map((l, i) => {
    let ob = near[m[i]];
    if (l.veto){ if (ob){ tally(ob, cam, false); judge(ob); (ob.shots = ob.shots || []).push(shot); } return null; }
    if (!ob){ ob = {id: W.nextId++, o: l.o, e: 0, n: 0, w: 0, h: 0, c: 0, t: now, manual: false, hd: l.hd, hdD: 1e9, img: null, imgSize: 0, rays: [], hits: 0, miss: 0, shots: []}; W.objs.push(ob); }
    const last = ob.at, k = !last || Math.hypot(last[0] - l.look.e, last[1] - l.look.n) > 1.2 ? 1 : 0.2; tally(ob, l.look, true, 1, l.ev ?? 1); ob.at = [l.look.e, l.look.n];   // standing still, the same look again says little
    (ob.shots = ob.shots || []).push(shot); if (ob.shots.length > 16) ob.shots.shift(); ob.c = (ob.c||0) + 1; ob.t = now;
    if (l.o === 'stop' && ob.o === 'sign' && !noStop(ob) && (ob.stops = (ob.stops||0) + 1) >= 2){ ob.o = 'stop'; ob.cat = 'regulatory'; ob.label = 'Stop'; ob.mutcd = 'R1-1'; }
    if (l.cat && !ob.mutcd){ const v = ob.votes = ob.votes || {}; v[l.cat] = (v[l.cat]||0) + l.px; ob.cat = Object.keys(v).reduce((a, b) => v[b] > v[a] ? b : a); }
    if (l.label && !(l.o === 'stop' && ob.o !== 'stop') && !ob.text && !ob.mutcd && (!ob.label || l.px >= (ob.labPx||0))){ ob.label = l.label; ob.labPx = l.px; }
    if (l.info && (!ob.info || (l.info.px||0) >= (ob.info.px||0)*0.8)) ob.info = l.info;
    if (l.snap && l.px >= 16){ const px = l.ipx ?? l.px, q = l.q == null ? px/3 : Math.min(14, l.q)*Math.pow(px/25, 0.35), old = ob.imgQ ?? (ob.imgSize||0)/3;   // the clearest picture of it, a larger one if as clear
      if (q > old*1.08){ ob.img = l.snap(); ob.imgSize = Math.round(px); ob.imgQ = +q.toFixed(2); ob.asp = l.asp ? +l.asp.toFixed(3) : undefined; } }
    if (l.fit) SIGNLIB.look(ob, l.fit, l.px, k, l.q);
    if (ob.o === 'stop' && !ob.manual && !ob.lib && noStop(ob)){ ob.o = 'sign'; ob.stops = 0; ob.labPx = 0; if (ob.mutcd === 'R1-1') ob.mutcd = undefined; if (ob.label === 'Stop') ob.label = ob.said ? ob.said.name : 'Sign'; }
    THINGS.keep(ob.rays, l.look); const d = Math.hypot(ob.e - l.look.e, ob.n - l.look.n); place(ob);
    if (l.hd != null && (ob.hd == null || d < (ob.hdD ?? 1e9))){ ob.hd = l.hd; ob.hdD = d || 1e9; }          // it faces the road as it was close by, not 60 m before a bend
    return ob; });
  // what this photo should have shown and did not
  if (seen) near.forEach((ob, j) => { if (m.includes(j) || !ob.rays.length || ob.shots && ob.shots.includes(shot)) return; const k = seen(ob, THINGS.predict(ob.F, cam)); if (k){ tally(ob, cam, false, k); judge(ob); } });
  W.dirty.objs = true; return out;
};
// Everything else (trees, poles, hydrants, ...): merge into the nearest one of the same kind.
W.sight = (o, e, n, w, h, manual, hd, wgt=1, img=null, imgSize=0, extra=null) => {
  // extra.r: wider merge radius for far, fast sightings
  if (o === 'house') return null;                                  // the map is about the road: buildings aren't mapped
  const spec = OBJ[o]; let best=null, bd=Math.max(spec.r, extra?.r||0);
  // how much this sighting says about where the thing is: a far, fast sighting (big extra.r) much less than a close one
  const pw = 1/Math.max(1, (extra?.r || spec.r))**2 * (wgt||1);
  for (const ob of W.objs){ if(ob.o!==o) continue; const d=Math.hypot(ob.e-e, ob.n-n); if(d<bd){bd=d;best=ob;} }
  const now = Date.now();
  if (best){
    const k = 1/Math.min(best.c+1, 12);
    if (!best.F){ if (best.pw == null) best.pw = 1/Math.max(1, spec.r)**2;
      const kp = pw/(best.pw + pw); best.e += (e-best.e)*kp; best.n += (n-best.n)*kp; best.pw = Math.min(best.pw + pw, 50);
      if(w) best.w = best.w? best.w+(w-best.w)*k : w; }
    if(h) best.h = best.h? best.h+(h-best.h)*k : h;
    best.c+=wgt; best.t=now; if (extra?.label && !best.text && (!best.label || imgSize>=(best.imgSize||0))) best.label = extra.label;
    if (extra?.info && (!best.info || (extra.info.px||0) >= (best.info.px||0)*0.8)) best.info = extra.info; if(img && imgSize>(best.imgSize||0)){ best.img=img; best.imgSize=imgSize; } if(manual){ best.manual=true; if (best.sure === false) best.sure = true; } if(hd!=null&&best.hd==null) best.hd=hd;
    W.dirty.objs = true; return best;
  }
  const ob = {id:W.nextId++, o, e, n, pw, w:w||0, h:h||0, c: manual?99:wgt, t:now, manual:!!manual, hd: hd??null, img, imgSize, label: extra?.label||undefined, info: extra?.info||undefined};
  W.objs.push(ob); W.dirty.objs = true; return ob;
};
W.real = () => W.objs.filter(ob => ob.sure != null ? ob.sure : ob.c >= OBJ[ob.o].need);

// Signs, stop signs, traffic lights: one object per physical thing. Far sightings land metres off along the line
// of sight, so the same sign can end up as two or three objects; fold together the ones that must be the same
// (close across the road, a bit further along it, and not carrying different words).
const CONS = {sign:{along:9, across:2.2}, stop:{along:8, across:2.5}, tlight:{along:9, across:3.5}, light:{along:4, across:1.5}, pole:{along:3, across:1}, box:{along:2.5, across:1.2}, tree:{along:3, across:2}, shrub:{along:2.5, across:1.5}};
const normT = t => (t||'').toUpperCase().replace(/[^A-Z0-9]/g, '');
const textOf = ob => { const l = ob.label && !/^(Sign|Highway sign|Warning sign|Info sign)$/.test(ob.label) ? ob.label : ''; return normT(ob.text || l); };
function sameWords(a, b){ const A = textOf(a), B = textOf(b); if (!A || !B) return true; if (A === B || A.includes(B) || B.includes(A)) return true;
  let m = 0; for (let i=0;i<Math.min(A.length, B.length);i++) if (A[i] === B[i]) m++; return m >= Math.min(A.length, B.length)*0.7; }
W.consolidate = (final) => {
  // still not sure when it is 300 m behind and a minute old: it never will be. (On a long drive these were most of the list, with their photos.)
  const here = W.path[W.path.length-1], old = Date.now() - 60000; if (!final && here){ const n = W.objs.length, sure = o => o.sure != null ? o.sure : o.c >= OBJ[o.o].need; W.objs = W.objs.filter(o => o.manual || o.kept || o.t > old || sure(o) || Math.hypot(o.e - here[0], o.n - here[1]) < 300); if (W.objs.length !== n) W.dirty.objs = true; }
  let merged = 0; if (final){ const n = W.objs.length; W.objs = W.objs.filter(o => o.sure !== false); if (W.objs.length !== n) W.dirty.objs = true; }   // the drive is over: what never became sure goes
  for (const kind in CONS){ const C = CONS[kind], L = W.objs.filter(o => o.o === kind && !o.manual).sort((a,b) => (b.pw||0) - (a.pw||0) || b.c - a.c), late = Date.now() - 20000, fresh = final ? null : L.map((o, i) => o.t > late ? i : -1).filter(i => i >= 0);   // while driving: only against what was seen lately
    for (let i=0;i<L.length;i++){ const A = L[i]; if (A.gone) continue; const all = final || A.t > late;
      for (let q = all ? i+1 : 0; q < (all ? L.length : fresh.length); q++){ const j = all ? q : fresh[q], B = L[j]; if (j <= i || B.gone || Math.abs(B.e - A.e) > 16 || Math.abs(B.n - A.n) > 16) continue;
        const hd = (A.hd != null ? A.hd : B.hd != null ? B.hd : 0) - Math.PI, de = B.e - A.e, dn = B.n - A.n;
        const along = Math.abs(de*Math.sin(hd) + dn*Math.cos(hd)), across = Math.abs(de*Math.cos(hd) - dn*Math.sin(hd));
        const k = final ? 1.3 : 1, both = A.F && B.F && !A.kept && !B.kept;
        if (A.shots && B.shots && A.shots.some(q => B.shots.includes(q))) continue;   // seen side by side in one photo: two things
        if (both ? Math.hypot(de, dn) > Math.min(3.5*k, 0.6 + 1.2*(A.err + B.err)) || Math.abs((A.up||0) - (B.up||0)) > 0.9 : along > C.along*k || across > C.across*k) continue; if (!sameWords(A, B)) continue;
        if (both){ for (const r of B.rays) THINGS.keep(A.rays, r); A.hits += B.hits; A.miss = Math.min(A.miss||0, B.miss||0); A.spot = null; A.shots = (A.shots||[]).concat(B.shots||[]).slice(-16); place(A); }
        else { const wa = A.pw || 1e-3, wb = B.pw || 1e-3; A.e = (A.e*wa + B.e*wb)/(wa+wb); A.n = (A.n*wa + B.n*wb)/(wa+wb); A.pw = Math.min(50, wa+wb); }
        A.c += B.c; A.t = Math.max(A.t, B.t); if (B.fit){ if (A.fit && A.fit.length === B.fit.length){ for (let i=0;i<A.fit.length;i++) A.fit[i] += B.fit[i]; A.fitW += B.fitW; } else { A.fit = B.fit; A.fitW = B.fitW; } if (!A.said){ A.said = B.said; A.saidKey = B.saidKey; } if (B.heard){ if (!A.heard) A.heard = B.heard; else for (const [k, v] of B.heard){ const a = A.heard.get(k); if (a){ a.n += v.n; a.w += v.w; a.best = Math.max(a.best, v.best); } else A.heard.set(k, v); } } }
        if ((B.textSize||0) > (A.textSize||0) && B.text){ A.text = B.text; A.textSize = B.textSize; A.textConf = B.textConf; if (B.label) A.label = B.label; }
        else if (!A.label || (/^(Sign|Highway sign|Warning sign|Info sign)$/.test(A.label) && B.label && !/^(Sign|Highway sign|Warning sign|Info sign)$/.test(B.label))) A.label = B.label;
        if ((B.imgQ ?? (B.imgSize||0)/3) > (A.imgQ ?? (A.imgSize||0)/3) && B.img){ A.img = B.img; A.imgSize = B.imgSize; A.imgQ = B.imgQ; A.asp = B.asp; }
        if (B.info && (!A.info || (B.info.px||0) > (A.info.px||0))) A.info = B.info;
        if (!A.cat && B.cat) A.cat = B.cat; if (B.up && !A.up) A.up = B.up; if (B.lit && (B.litT||0) > (A.litT||0)){ A.lit = B.lit; A.litT = B.litT; }
        if (A.fit) SIGNLIB.decide(A); B.gone = true; B.into = A; merged++; } } }
  if (merged){ W.objs = W.objs.filter(o => !o.gone); W.dirty.objs = true; }
  posts(final); if (final){ const n = W.objs.length; W.objs = W.objs.filter(o => o.sure !== false); if (W.objs.length !== n) W.dirty.objs = true; }
  return merged;
};

// ---- lane markings as clean lines (built by the post-processing worker) ----
let frozen = [], pathStart = 0, done = []; const plain = new WeakSet();   // frozen: lines of earlier drives. done: finished pieces of this drive. liveL: pieces still growing
const plainLine = L => { const q = plainCopy(L); plain.add(q); return q; };
const plainCopy = L => ({id:L.id, guide:L.guide||undefined, pts:Array.from(L.pts, v=>Math.round(v*100)/100), paint:Array.from(L.paint||[]), inf:Array.from(L.inf||[]), yellow:!!L.yellow, dashed:!!L.dashed, dot:L.dot||undefined, curb:!!L.curb, soft:L.soft||undefined, ev:L.ev||1, conf:L.conf!=null?L.conf:1, inferred:L.inferred||null, grid:L.grid||undefined, ground:L.ground||undefined, double:L.double||undefined});
// A drive starts: what's on the map already stays; this drive's lines are added on top.
// (Every line needs a name of its own: the clean-up takes lines away by name. Drives that were never cleaned up could leave the same names in different streets.)
W.freezeLines = () => { const ids = new Set(); frozen = W.lines.map(L => { let q = plain.has(L) ? L : plainLine(L); if (ids.has(q.id)) q = plainLine({...q, id: 'R' + (W.nextId++)}); ids.add(q.id); return q; }); done = []; W.lines = frozen.slice(); liveL.clear(); pathStart = W.path.length; };
W.frozenLines = () => frozen;
W.resetFrozen = () => { frozen = W.lines.slice(); done = []; liveL.clear(); };
const liveL = new Map();
// changed: pieces that grew; ids: all pieces still growing; ended: pieces that won't change any more (they are never sent again)
W.setLiveLines = (changed, ids, ended) => { for (const L of changed) liveL.set(L.id, L); const keep = new Set(ids); for (const k of liveL.keys()) if (!keep.has(k)) liveL.delete(k);
  if (ended) for (const L of ended) done.push(plainLine(L)); W.lines = frozen.concat(done, [...liveL.values()]); W.dirty.lines = true; };
// The detailed pass is done: its lines replace this drive's live ones and the earlier lines it merged in.
// ---- painted road markings found by the detailed pass: {kind, sub, text, e, n, hd, ls, ld, yellow} ----
// A new pass replaces the markings it covers (within 25 m of its route) and keeps those elsewhere.
W.marks = [];
W.setMarks = (list) => {
  const near = (k) => list.some(q => Math.hypot(q.e - k.e, q.n - k.n) < 25);
  W.marks = W.marks.filter(k => !near(k)).concat(list.map(k => ({...k, id: 'M' + (W.nextId++)}))); W.dirty.marks = true; };
// walking: lines and curbs refitted from the whole vote grid replace the previous fit (drive lines stay)
W.setGridLines = (list) => { W.lines = W.lines.filter(L => !L.grid).concat(list.map(L => plainLine({...L, id: 'G' + (W.nextId++)}))); frozen = W.lines.slice(); done = []; liveL.clear(); W.dirty.lines = true; };
W.setImprovedLines = (list, absorbed) => { const gone = new Set(absorbed||[]); const beside = besideFresh(); W.lines = frozen.filter(L => !gone.has(L.id)).flatMap(L => L.ground ? restOf(L, beside).map(q => q === L ? L : plainLine(q)) : [L]).concat(list.map(plainLine)); frozen = W.lines.slice(); done = []; liveL.clear(); W.dirty.lines = true; };
// Video drives: the route as worked out over the whole drive replaces the one drawn while it ran.
W.pathRev = 0;
W.setRoute = (pts) => { W.pathRev++; W.path.length = Math.min(W.path.length, pathStart); W.worked = Math.min(W.worked, W.path.length); rSrc = null; kept = null; let last = null;
  for (const [e,n] of pts){ if (last && Math.hypot(last[0]-e, last[1]-n) < 0.8) continue; last = [e, n, null, Date.now()]; W.path.push(last); } W.dirty.path = true; };
W.setTile = (t) => { const old = W.tiles.get(t.key); if (old && old.bm && old.bm !== t.bm) old.bm.close?.(); W.tiles.set(t.key, t); (W.tileQ || (W.tileQ = new Set())).add(t.key); W.dirty.tiles = true; };

// ---- intersections and roundabouts (intersections.js), found after the detailed pass ----
// Each continuous stretch of the route is searched; one found again on a later drive is merged with the old one
// (centre averaged by how often it was seen, legs and signals pooled), so repeat drives sharpen it.
W.ix = [];
W.roadAt = (e, n) => { let seen = 0, road = 0;
  for (let a=-1;a<=1;a++) for (let b=-1;b<=1;b++){ const t = W.cells.kind(Math.floor(e/CELL) + a, Math.floor(n/CELL) + b); if (t < 0) continue; seen++; if (t === GI.road) road++; }
  return seen ? road/seen : null; };
W.findIntersections = () => {
  const X = (typeof IX !== 'undefined') ? IX : (self.IX || null); if (!X) return W.ix;
  const segs = W.ways(fresh());
  try { W.findSideStreets(); } catch(e){ console.warn('side streets', e); }
  const objs = W.real().map(o => ({id: o.id, o: o.o, e: o.e, n: o.n, hd: o.hd, mutcd: o.mutcd, info: o.info, att: o.arm || null}));
  const found = [];
  for (const sg of segs) if (sg.length > 20) for (const x of X.find({route: sg, lines: W.lines, marks: W.marks, objs, road: W.roadAt, cell: CELL, streets: W.sideStreets})) found.push(x);
  const wrap = a => Math.atan2(Math.sin(a), Math.cos(a)), out = [];
  for (const x of found){ const old = W.ix.find(o => o.kind === 'roundabout' === (x.kind === 'roundabout') && Math.hypot(o.e - x.e, o.n - x.n) < 18) || out.find(o => Math.hypot(o.e - x.e, o.n - x.n) < 18);
    if (!old){ out.push({...x, id: 'X' + (W.nextId++), seen: 1}); continue; }
    if (out.includes(old)) { for (const l of x.legs) if (!old.legs.some(q => Math.abs(wrap(q.hd - l.hd)) < 0.6)) old.legs.push(l); continue; }
    const k = old.seen || 1, m = {...old, ...x, id: old.id, seen: k + 1, e: (old.e*k + x.e)/(k+1), n: (old.n*k + x.n)/(k+1)};
    for (const l of old.legs) if (!m.legs.some(q => Math.abs(wrap(q.hd - l.hd)) < 0.6)) m.legs.push(l);
    m.signals = [...new Set([...(old.signals||[]), ...x.signals])]; m.signs = [...new Set([...(old.signs||[]), ...x.signs])];
    out.push(m); }
  for (const x of out){ x.legs.sort((a, b) => a.hd - b.hd); if (x.kind !== 'roundabout' && X.outline) x.poly = X.outline(x, x.legs);
    if (x.kind !== 'roundabout' && x.signals.length) x.kind = 'signalized';
    if (x.kind !== 'roundabout') x.type = ({2:'bend', 3:'T-junction', 4:'four-way', 5:'five-way'})[x.legs.length] || x.legs.length + '-way'; }
  // old ones this drive didn't pass stay
  W.ix = W.ix.filter(o => !out.some(x => x.id === o.id)).concat(out);
  for (const x of W.ix){ for (const id of x.signals.concat(x.signs)){ const o = W.objs.find(q => q.id === id); if (o) o.ix = x.id; } }
  W.trimAtIntersections();
  W.dirty.ix = true; return W.ix;
};
// Inside a junction there's no lane line unless one was seen: lines the gap-filler carried across a junction are cut
// there. Paint actually seen inside (dotted turn guides, lane extensions) stays, flagged as a guide line.
const inPoly = (P, e, n) => { let c = false; for (let i=0, j=P.length-1; i<P.length; j=i++){ const [xi, yi] = P[i], [xj, yj] = P[j]; if ((yi > n) !== (yj > n) && e < (xj - xi)*(n - yi)/(yj - yi) + xi) c = !c; } return c; };
let ixOf = null, ixN = 0, ixAt = null;   // the junctions by 64 m squares: every point of every line is asked about after a drive
W.inIntersection = (e, n) => { if (ixOf !== W.ix || ixN !== W.ix.length){ ixOf = W.ix; ixN = W.ix.length; ixAt = new Map(); for (const x of W.ix){ const r = x.kind === 'roundabout' ? x.r + 4 : 40; for (let a=Math.floor((x.e-r)/64);a<=Math.floor((x.e+r)/64);a++) for (let b=Math.floor((x.n-r)/64);b<=Math.floor((x.n+r)/64);b++){ const k = a*100003 + b, L = ixAt.get(k); if (L) L.push(x); else ixAt.set(k, [x]); } } }
  const L = ixAt.get(Math.floor(e/64)*100003 + Math.floor(n/64)); return L && L.find(x => x.kind === 'roundabout' ? Math.hypot(e - x.e, n - x.n) < x.r + 4 : (x.poly && Math.hypot(e - x.e, n - x.n) < 40 && inPoly(x.poly, e, n))); };
W.trimAtIntersections = () => {
  if (!W.ix.length) return; const out = []; let cut = 0;
  for (const L of W.lines){ const n = L.pts.length/2; let cur = null, inside = 0;
    const start = () => ({...L, id: L.id + (cur ? '' : ''), pts: [], paint: [], inf: []});
    for (let i=0;i<n;i++){ const e = L.pts[i*2], nn = L.pts[i*2+1], inf = L.inf && L.inf[i], x = W.inIntersection(e, nn);
      if (x) inside++;
      if (x && inf){ if (cur && cur.pts.length >= 4) out.push(cur); cur = null; cut++; continue; }
      if (!cur) cur = start(); cur.pts.push(e, nn); cur.paint.push(L.paint ? L.paint[i] : 1); cur.inf.push(inf ? 1 : 0); }
    if (cur && cur.pts.length >= 4) out.push(cur);
    const pieces = out.filter(q => q.id === L.id); pieces.forEach((q, k) => { if (k) q.id = L.id + '_' + k;
      const m = q.pts.length/2; let ins = 0; for (let i=0;i<m;i++) if (W.inIntersection(q.pts[i*2], q.pts[i*2+1])) ins++; if (ins > m*0.6) q.guide = true; }); }
  if (cut){ W.lines = out; W.resetFrozen && W.resetFrozen(); W.dirty.lines = true; }
};

// ---- beside the road: where the pavement ends, where a side street leaves it and where a sidewalk runs, from the ground grid, after a drive ----
// Every 2 m along the route the squares out to each side (to 45 m) are read, and the readings of 8 m before and after are added up: one half-metre square says little, a strip
// that runs along with the road for tens of metres says a lot. The edge is where road stops being the larger share; a sidewalk is a ridge in the share of sidewalk beyond it.
// Neither can lie inside the lane lines. Gaps up to 14 m (driveways, a car parked in the way) are bridged, longer ones aren't, and a junction always ends a sidewalk.
// Only the way driven since the last clean-up is worked through (this drive's, and that of a drive that never got its clean-up): on a map with many drives the page would
// stand still for longer after each one. What an earlier drive found beside this way is found anew, the rest of it stays.
W.worked = 0; const fresh = () => Math.min(W.worked, pathStart);
W.workedOn = () => { W.worked = W.path.length; };
// does a point of an older line, sidewalk ... that runs in this direction lie beside the new way?
function besideFresh(){ const H = new Map(), key = (a, b) => a*100003 + b; for (const sg of W.ways(fresh())) for (let i=0;i<sg.length;i+=2){ const a = sg[Math.max(0, i-3)], b = sg[Math.min(sg.length-1, i+3)], l = Math.hypot(b[0]-a[0], b[1]-a[1]); if (l < 1) continue; const [e, n] = sg[i], k = key(Math.floor(e/25), Math.floor(n/25)), B = H.get(k), q = [e, n, (b[0]-a[0])/l, (b[1]-a[1])/l]; if (B) B.push(q); else H.set(k, [q]); }
  return (e, n, te, tn) => { const i = Math.floor(e/25), j = Math.floor(n/25); for (let a=-1;a<=1;a++) for (let b=-1;b<=1;b++){ const B = H.get(key(i+a, j+b)); if (B) for (const q of B) if (Math.abs(q[0]-e) < 25 && Math.abs(q[1]-n) < 25 && Math.hypot(q[0]-e, q[1]-n) < 25 && Math.abs(q[2]*te + q[3]*tn) > 0.8) return true; } return false; }; }
// what is left of it (a polyline with values per point) away from the new way: itself, pieces of it or nothing
function restOf(A, beside){ const P = A.pts, n = P.length/2, keep = new Uint8Array(n); let k = 0; for (let i=0;i<n;i++){ const a = Math.max(0, i-1), b = Math.min(n-1, i+1), te = P[b*2]-P[a*2], tn = P[b*2+1]-P[a*2+1], l = Math.hypot(te, tn) || 1; if (!beside(P[i*2], P[i*2+1], te/l, tn/l)){ keep[i] = 1; k++; } }
  if (k === n) return [A]; const out = []; for (let i=0;i<n;i++){ if (!keep[i]) continue; let j = i, len = 0; while (j + 1 < n && keep[j+1]){ j++; len += Math.hypot(P[j*2]-P[j*2-2], P[j*2+1]-P[j*2-1]); } if (j - i >= 2 && len >= 8){ const q = {...A, id: A.id + (out.length ? '_' + out.length : ''), pts: P.slice(i*2, j*2+2)}; for (const f of ['w', 'paint', 'inf']) if (Array.isArray(A[f]) && A[f].length === n) q[f] = A[f].slice(i, j+1); if (A.len != null) q.len = Math.round(len); out.push(q); } i = j; }
  return out; }
W.sidewalks = []; W.roadEdges = []; W.sideStreets = [];
W.cellAt = (e, n) => GTYPES[W.cells.kind(Math.floor(e/CELL), Math.floor(n/CELL))] || null;
const middle = a => { const b = a.slice().sort((x, y) => x - y); return b[b.length >> 1]; }, SIDE_N = 91;
// how far out the lane lines reach on each side at every second metre of a route
function linesOut(X, P, n){ const at = Array.from({length: n}, () => null); for (const L of W.lines){ if (L.curb) continue; const p = L.pts; for (let q=0;q<p.length;q+=4){ const z = X.project(P, p[q], p[q+1]); if (z.dist > 26 || z.s < 0) continue; const k = Math.round(z.s/2); if (k < 0 || k >= n) continue; (at[k] = at[k] || []).push(z.d); } }
  return (k, side) => { const D = []; for (let j=Math.max(0, k-3);j<=Math.min(n-1, k+3);j++) if (at[j]) for (const d of at[j]) if (d*side > 0) D.push(d*side); D.sort((x, y) => x - y); let r = 0; for (const d of D) if (d - r < 5) r = d; else break; return r; }; }
// one side of a route: what each square half a metre further out says, every 2 m (known, road, sidewalk; 0..255)
const over = (p, side, d) => [p.e + Math.cos(p.hd)*side*d, p.n - Math.sin(p.hd)*side*d];
function sideRead(P, n, side){ const T = new Uint8Array(n*SIDE_N*3), r = [0, 0]; for (let k=0;k<n;k++) for (let q=2;q<SIDE_N;q++){ const [e, no] = over(P[k*2], side, q/2), w = W.cells.look(Math.floor(e/CELL), Math.floor(no/CELL), r); if (w){ const o = (k*SIDE_N + q)*3; T[o] = w*255; T[o+1] = w*r[0]*255; T[o+2] = w*r[1]*255; } } return T; }
// the readings of R stations before and after, added up while going along
function sideSums(T, n, R, f){ const A = new Int32Array(SIDE_N*3), M = SIDE_N*3, add = (k, g) => { if (k >= 0 && k < n) for (let q=0, o=k*M;q<M;q++) A[q] += g*T[o+q]; }; for (let k=0;k<R;k++) add(k, 1); for (let k=0;k<n;k++){ add(k + R, 1); if (k > R) add(k - R - 1, -1); f(k, A); } }
const known = (A, q) => A[q*3] > 306, share = (A, q, c) => q > 1 && q < SIDE_N && known(A, q) ? A[q*3+c]/A[q*3] : 0;
// the first place, from square `from` on, where road gives way to something else; null if it was not seen
function edgeAt(A, from){ let seen = 0; for (let q=from;q<SIDE_N;q++){ if (!known(A, q)){ if (q - (seen || from) > 6) return null; continue; } const x = share(A, q, 1); if (x >= 0.5) seen = q; else if (seen ? q - seen <= 6 : q - from <= 3) return seen ? seen + (share(A, seen, 1) - 0.5)/Math.max(0.05, share(A, seen, 1) - x)*(q - seen) : q - 0.5; else return null; } return null; }
// Is it a sharp one? What was only ever seen from far away (the far side of a wide road) is smeared over many metres, and its edge can lie anywhere in there: then nothing is
// drawn. `edge`: from edgeAt. The share of road has to fall from most of it to little of it within 2 m.
const SHARP = 4; function sharp(A, edge){ if (edge == null) return false; const c = Math.round(edge); for (let a=c;a>c-SHARP-1;a--) if (known(A, a) && share(A, a, 1) >= 0.72) for (let b=a+1;b<=a+SHARP;b++) if (known(A, b) && share(A, b, 1) <= 0.3) return true; return false; }
const roadsides = f => { const X = (typeof IX !== 'undefined') ? IX : (self.IX || null); if (!X) return false; for (const sg of W.ways(fresh())){ if (sg.length < 10) continue; const P = X.resample(sg), n = Math.floor(P.length/2); if (n < 10) continue; const reach = linesOut(X, P, n); for (const side of [1, -1]) f(P, n, side, sideRead(P, n, side), k => Math.max(2, Math.ceil(reach(k, side)*2))); } return true; };
// Side streets: for 6 to 40 m the pavement runs on well past where its edge lies before and after. Used by findIntersections, so this comes first.
W.findSideStreets = () => { const out = []; roadsides((P, n, side, T, from) => { const E = new Float32Array(n).fill(NaN), open = new Float32Array(n);
    sideSums(T, n, 4, (k, A) => { const q = edgeAt(A, from(k)); if (q != null) E[k] = q; });
    const bases = [], base = k => { const g = k >> 2; if (bases[g] === undefined){ const N = []; for (let j=Math.max(0, g*4-18);j<=Math.min(n-1, g*4+22);j++) if (E[j] === E[j]) N.push(E[j]); bases[g] = N.length >= 6 ? middle(N) : null; } return bases[g]; };
    sideSums(T, n, 1, (k, A) => { const b = base(k); if (b == null) return; let s = 0, m = 0, all = 0; for (let q=Math.round(b) + 3;q<Math.min(SIDE_N, b + 17);q++){ all++; if (A[q*3] > 200){ m++; s += A[q*3+1]/A[q*3]; } } open[k] = m > all*0.5 ? s/m : 0; });
    for (let k=0;k<n;k++){ if (open[k] < 0.5) continue; let j = k; while (j + 1 < n && (open[j+1] >= 0.5 || j + 2 < n && open[j+2] >= 0.5)) j++; const m = (j - k + 1)*2, before = open.slice(Math.max(0, k-8), Math.max(0, k-3)), after = open.slice(j+4, j+9), low = a => a.length > 2 && a.reduce((x, y) => x + y, 0)/a.length < 0.35;
      if (m >= 6 && m <= 40 && low(before) && low(after)){ const c = (k + j)/2, p = P[Math.min(P.length-1, Math.round(c*2))], [e, no] = over(p, side, 0); out.push({e: +e.toFixed(2), n: +no.toFixed(2), hd: +(p.hd + side*Math.PI/2).toFixed(4), w: m, sure: +Math.max(...open.slice(k, j+1)).toFixed(2)}); } k = j; } });
  return W.sideStreets = out; };
W.findSidewalks = (opt) => {
  if (opt && opt.walk){ const X = (typeof IX !== 'undefined') ? IX : (self.IX || null); return X ? walkSidewalks(X) : W.sidewalks; }
  const out = [], edges = [];
  if (!roadsides((P, n, side, T, from) => { const st = [], at = (q, d) => over(P[q.k*2], side, d);
      sideSums(T, n, 4, (k, A) => { const p = P[k*2]; if (W.inIntersection && W.inIntersection(p.e, p.n)){ st.push({k, stop: true}); return; }
        const f = from(k), raw = edgeAt(A, f), edge = sharp(A, raw) ? raw : null, walk = q => share(A, q, 2); let best = null; if (edge != null) for (let q=Math.max(f, Math.floor(edge) - 1);q<Math.min(SIDE_N-1, edge + 24);q++){ const w = walk(q); if (w < 0.22 || w < walk(q-1) || w < walk(q+1)) continue; let a = q, b = q; while (a > f && walk(a-1) > w/2) a--; while (b < SIDE_N-2 && walk(b+1) > w/2) b++;
          if (!known(A, b+1) && !known(A, b+2)) continue;   /* its far side was never seen: it could be anything */
          const lo = walk(a-1), hi = walk(b+1), l = a - Math.min(1, (walk(a) - w/2)/Math.max(0.01, walk(a) - lo)), h = b + Math.min(1, (walk(b) - w/2)/Math.max(0.01, walk(b) - hi)); if (h - l > 18) continue; const sc = w*Math.min(3, h - l); if (!best || sc > best.sc) best = {sc, d: (l + h)/4, w: (h - l)/2}; }
        st.push({k, edge: edge == null ? null : edge/2, best}); });
      // one sidewalk: stations whose middle hardly moves from one to the next
      let run = []; const flush = () => { if (run.length*2 >= 16){ const pts = [], w = []; for (const q of run){ const N = run.filter(z => Math.abs(z.k - q.k) <= 6), [e, no] = at(q, middle(N.map(z => z.best.d))), wd = middle(N.map(z => z.best.w)); pts.push(+e.toFixed(2), +no.toFixed(2)); w.push(+Math.max(1.4, Math.min(6, Math.sqrt(Math.max(2, wd*wd - 1.2)))).toFixed(2)); }   // (half a metre of blur on each side)
          out.push({id: 'S' + (W.nextId++), side: side > 0 ? 'right' : 'left', pts, w, curb: +(middle(run.map(q => q.best.d - q.best.w/2))).toFixed(1), len: (run[run.length-1].k - run[0].k)*2}); } run = []; };
      for (const q of st){ const l = run[run.length-1]; if (q.stop || l && q.k - l.k > 7) flush(); if (!q.best) continue; const z = run[run.length-1]; if (z && Math.abs(q.best.d - z.best.d) > 0.6 + 0.25*(q.k - z.k)) continue; run.push(q); } flush();
      // the pavement's edge, the same way
      let line = []; const done = () => { if (line.length*2 >= 16){ const pts = []; for (const q of line){ const N = line.filter(z => Math.abs(z.k - q.k) <= 5), [e, no] = at(q, middle(N.map(z => z.edge))); pts.push(+e.toFixed(2), +no.toFixed(2)); } edges.push({side: side > 0 ? 'right' : 'left', pts}); } line = []; };
      for (const q of st){ const l = line[line.length-1]; if (q.stop || l && q.k - l.k > 7) done(); if (q.edge == null) continue; const z = line[line.length-1]; if (z && Math.abs(q.edge - z.edge) > 0.6 + 0.2*(q.k - z.k)) continue; line.push(q); } done(); })) return W.sidewalks;
  // a later drive replaces the sidewalks along its own route, keeps those elsewhere
  const beside = besideFresh(); W.roadEdges = edges; W.sidewalks = W.sidewalks.flatMap(a => restOf(a, beside)).concat(out); W.dirty.sidewalks = true; return W.sidewalks;
};

// Where no curb was caught, the pavement's edge from the ground grid closes the gap, moved over to meet the pieces of curb that were seen. With a sidewalk beyond it
// there is a curb; without one the pavement just ends there (soft).
W.fillEdges = () => { const H = new Map(), at = (e, n) => Math.floor(e/4)*100003 + Math.floor(n/4), put = (e, n, x) => { const k = at(e, n), B = H.get(k); if (B) B.push(x); else H.set(k, [x]); }, around = (e, n, r, f) => { for (let a=-r;a<=r;a++) for (let b=-r;b<=r;b++){ const B = H.get(at(e + a*4, n + b*4)); if (B) for (const x of B) f(x); } };
  const beside = besideFresh(); W.lines = W.lines.flatMap(L => L.ground ? restOf(L, beside).map(q => q === L ? L : plainLine(q)) : [L]); for (const L of W.lines) if (L.curb) for (let i=0;i<L.pts.length;i+=2) put(L.pts[i], L.pts[i+1], [L.pts[i], L.pts[i+1], 0]); for (const w of W.sidewalks) for (let i=0;i<w.pts.length;i+=2) put(w.pts[i], w.pts[i+1], [w.pts[i], w.pts[i+1], 1]);
  const out = [], AWAY = 30;
  for (const E of W.roadEdges){ const n = E.pts.length/2, Q = []; for (let i=0;i<n;i++){ const a = Math.max(0, i-1), b = Math.min(n-1, i+1), e = E.pts[i*2], no = E.pts[i*2+1]; let te = E.pts[b*2] - E.pts[a*2], tn = E.pts[b*2+1] - E.pts[a*2+1]; const l = Math.hypot(te, tn) || 1; te /= l; tn /= l;
      let off = null, walk = false; around(e, no, 2, ([x, y, w]) => { if (w) return; const de = x - e, dn = y - no, d = de*tn - dn*te, out = E.side === 'left' ? -d : d; if (Math.abs(de*te + dn*tn) < 2 && out < 2.5 && out > -7 && (off == null || Math.abs(d) < Math.abs(off))) off = d; });   /* (a curb nearer to the car: the road ends there, whatever comes behind it) */ around(e, no, 2, ([x, y, w]) => { if (w && Math.hypot(x - e, y - no) < 7) walk = true; }); Q.push({e, no, te, tn, off, walk}); }
    let last = null; for (let i=0;i<n;i++){ if (Q[i].off != null) last = i; Q[i].a = last; } last = null; for (let i=n-1;i>=0;i--){ if (Q[i].off != null) last = i; Q[i].b = last; }
    const shift = i => { const q = Q[i], one = j => j == null || Math.abs(Q[j].off) > 0.8 ? null : Q[j].off, A = one(q.a), B = one(q.b), da = i - q.a, db = q.b - i; if (A != null && B != null) return (A*db + B*da)/Math.max(1, da + db); return A != null ? A*Math.max(0, 1 - da/AWAY) : B != null ? B*Math.max(0, 1 - db/AWAY) : 0; };
    for (let i=0;i<n;){ if (Q[i].off != null){ i++; continue; } let j = i; while (j + 1 < n && Q[j+1].off == null) j++;
      if (j - i >= 4){ const pts = []; let w = 0, last = null; for (let k=Math.max(0, i-1);k<=Math.min(n-1, j+1);k++){ const q = Q[k], d = q.off != null && Math.abs(q.off) <= 0.8 ? q.off : shift(k), p = [q.e + q.tn*d, q.no - q.te*d]; if (q.walk) w++; if (last) pts.push((last[0] + p[0])/2, (last[1] + p[1])/2); pts.push(p[0], p[1]); last = p; }
        out.push(plainLine({id: 'E' + (W.nextId++), pts, curb: true, soft: w < (j - i)*0.5, ground: true, ev: 4, conf: 0.6})); } i = j + 1; } }
  W.lines = W.lines.concat(out); frozen = W.lines.slice(); done = []; liveL.clear(); W.dirty.lines = true; return out; };

// a polyline that is nearly straight (within 0.35 m) becomes exactly straight; otherwise it is kept as smoothed
function WALK_straighten(C){
  const n = C.length, a = C[0], b = C[n-1], L = Math.hypot(b[0]-a[0], b[1]-a[1]) || 1, ue = (b[0]-a[0])/L, un = (b[1]-a[1])/L;
  let dev = 0; for (const p of C) dev = Math.max(dev, Math.abs(-(p[0]-a[0])*un + (p[1]-a[1])*ue));
  if (dev < 0.35){ const k = Math.max(1, Math.round(L/1)), out = []; for (let i=0;i<=k;i++) out.push(+(a[0] + ue*L*i/k).toFixed(2), +(a[1] + un*L*i/k).toFixed(2)); return out; }
  return C.flatMap(p => [+p[0].toFixed(2), +p[1].toFixed(2)]);
}
// Walking: the sidewalk is the one under the walk. At each station the sidewalk cells across the path give its
// two edges (the GPS wanders a metre or two, so the walk itself is only the starting guess).
function walkSidewalks(X){
  const segs = []; let cur = [];
  for (const p of W.path){ if (!p[4]) continue; const q = cur[cur.length-1]; if (q && Math.hypot(p[0]-q[0], p[1]-q[1]) > 30){ segs.push(cur); cur = []; } cur.push([p[0], p[1]]); }
  segs.push(cur);
  const out = [], med = a => { const b = a.slice().sort((x, y) => x - y); return b[b.length >> 1]; };
  // GPS wanders a metre or two when walking: smooth the walk before taking its direction
  const smooth = (A, r) => A.map((_, i) => { let e = 0, n = 0, k = 0; for (let j=Math.max(0, i-r); j<=Math.min(A.length-1, i+r); j++){ e += A[j][0]; n += A[j][1]; k++; } return [e/k, n/k]; });
  for (const sg of segs){ if (sg.length < 6) continue; const P = X.resample(smooth(sg, 4)), st = [];
    for (let i=0;i<P.length;i++){ const p = P[i], ce = Math.cos(p.hd), cn = -Math.sin(p.hd);   // across, to the right
      const at = d => W.cellAt(p.e + ce*d, p.n + cn*d);
      let c = null; for (let k=0; k<=8 && c == null; k++) for (const d of k ? [k*0.5, -k*0.5] : [0]) if (at(d) === 'sidewalk'){ c = d; break; }
      if (c == null){ st.push(null); continue; }
      let a = c, b = c, miss = 0; for (let d=c-0.5; d>=c-6; d-=0.5){ if (at(d) === 'sidewalk'){ a = d; miss = 0; } else if (++miss > 1) break; }
      miss = 0; for (let d=c+0.5; d<=c+6; d+=0.5){ if (at(d) === 'sidewalk'){ b = d; miss = 0; } else if (++miss > 1) break; }
      st.push({i, s: p.s, a: a - 0.25, b: b + 0.25}); }
    // smooth both edges (median of 7): a sidewalk keeps its width; an odd station is a driveway or a stray cell
    const sm = st.map((q, k) => { if (!q) return null; const nb = st.slice(Math.max(0, k-3), k+4).filter(Boolean); if (nb.length < 3) return null;
      const a = med(nb.map(x => x.a)), b = med(nb.map(x => x.b)); return b - a < 0.8 ? null : {...q, a, b: Math.min(b, a + 4)}; });
    let run = [];
    const flush = () => { if (run.length >= 6 && run[run.length-1].s - run[0].s >= 6){
        // one width for the run (sidewalks are built to a standard width), the centre smoothed, and straight
        // where it runs straight: slabs in a clean line, not following every wobble of the GPS
        const ws = run.map(q => q.b - q.a).sort((x, y) => x - y), wd = Math.max(1.2, Math.min(2.2, ws[Math.floor(ws.length*0.3)]));   // GPS smear only ever widens it
        let C = smooth(run.map(q => { const p = P[q.i], ce = Math.cos(p.hd), cn = -Math.sin(p.hd), m = (q.a + q.b)/2; return [p.e + ce*m, p.n + cn*m]; }), 6);
        const pts = WALK_straighten(C), w = new Array(pts.length/2).fill(+wd.toFixed(2));
        out.push({id: 'S' + (W.nextId++), side: 'walk', pts, w, curb: 0, len: Math.round(run[run.length-1].s - run[0].s)}); } run = []; };
    for (const q of sm){ if (!q){ flush(); continue; } const l = run[run.length-1]; if (l && (q.s - l.s > 4 || Math.abs((q.a + q.b) - (l.a + l.b)) > 3)) flush(); run.push(q); }
    flush(); }
  const near = (a) => out.some(b => { for (let i=0;i<b.pts.length;i+=8) if (Math.hypot(b.pts[i] - a.pts[0], b.pts[i+1] - a.pts[1]) < 15) return true; return false; });
  W.sidewalks = W.sidewalks.filter(a => !near(a)).concat(out); W.dirty.sidewalks = true; return W.sidewalks;
}

// ---- dividers between the two directions (and barriers along the road edge) ----
// The ground grid also counts where walls / barriers meet the ground. After a drive, each side of the route is searched for
//  - a concrete barrier: a line of barrier votes parallel to the route,
//  - a raised median: a strip of grass / plants / rock / concrete with road again beyond it (the other direction).
// Painted dividers (double yellow, hatched areas) are already lane lines and road markings.
W.voteBarrier = (e, n, w) => W.cells.wall(Math.floor(e/CELL), Math.floor(n/CELL), w);
W.barAt = (e, n) => { let s = 0; for (let a=-1;a<=1;a++) for (let b=-1;b<=1;b++) s += W.cells.walls(Math.floor(e/CELL) + a, Math.floor(n/CELL) + b); return s; };
W.dividers = [];
W.findDividers = () => {
  const X = (typeof IX !== 'undefined') ? IX : (self.IX || null); if (!X) return W.dividers;
  const segs = W.ways(fresh());
  const out = [], med = a => { const b = a.slice().sort((x, y) => x - y); return b[b.length >> 1]; };
  for (const sg of segs){ if (sg.length < 10) continue; const P = X.resample(sg);
    for (const side of [-1, 1]){
      const st = [];
      for (let i=0;i<P.length;i+=2){ const p = P[i], ce = Math.cos(p.hd)*side, cn = -Math.sin(p.hd)*side;
        if (W.inIntersection && W.inIntersection(p.e, p.n)){ st.push(null); continue; }
        let bar = null, best = 0;
        { let sw = 0, sd = 0, inRun = false;   // the first cluster of barrier votes out from the route: its weighted centre
          for (let d=0.5; d<=20; d+=0.25){ const v = W.barAt(p.e + ce*d, p.n + cn*d); if (v >= 1.2){ inRun = true; sw += v; sd += v*d; best = Math.max(best, v); } else if (inRun) break; }
          if (sw) bar = sd/sw; }
        // median: walk out over road, then a non-road strip, then road again
        let d = 1, t = null; while (d <= 22 && ((t = W.cellAt(p.e + ce*d, p.n + cn*d)) === 'road' || t == null)) d += 0.5;
        let m0 = null, m1 = null, fill = {}, beyond = false;
        if (d <= 22 && t !== 'water'){ m0 = d;
          for (; d <= 50; d += 0.5){ const u = W.cellAt(p.e + ce*d, p.n + cn*d); if (u === 'road'){ let k = 0; for (let z=d; z<d+3; z+=0.5) if (W.cellAt(p.e + ce*z, p.n + cn*z) === 'road') k++; if (k >= 4){ beyond = true; break; } }
            if (u && u !== 'road'){ m1 = d; fill[u] = (fill[u] || 0) + 1; } } }
        const median = side < 0 && beyond && m1 != null && m1 - m0 >= 0.8 && m1 - m0 <= 30 ? {m0, m1, fill: Object.entries(fill).sort((a, b) => b[1] - a[1])[0][0]} : null;
        // a barrier on the road's edge with road beyond it too is a centre barrier; with nothing beyond, an edge barrier
        let barKind = null; if (bar != null){ let k = 0, r = 0; for (let z=bar+1; z<bar+8; z+=0.5){ const u = W.cellAt(p.e + ce*z, p.n + cn*z); if (u){ k++; if (u === 'road') r++; } } barKind = k >= 4 && r/k > 0.6 ? 'concrete barrier' : 'edge barrier'; }
        st.push({s: p.s, i, bar, barKind, median}); }
      // link stations into lines: barriers by their offset, medians by their near edge; short gaps (cars) bridged
      const build = (kind, get, w) => { let run = [], last = null;
        const flush = () => { if (run.length >= 6 && run[run.length-1].s - run[0].s >= 12){
            const offs = run.map(q => get(q)), m = med(offs), keep = run.filter((q, k) => Math.abs(offs[k] - m) < 1.5); if (keep.length < 5) { run = []; return; }
            const pts = [], ws = []; for (const q of keep){ const p = P[q.i], ce = Math.cos(p.hd)*side, cn = -Math.sin(p.hd)*side, o = get(q) + (kind === 'median' ? w(q)/2 : 0); pts.push(+(p.e + ce*o).toFixed(2), +(p.n + cn*o).toFixed(2)); ws.push(+w(q).toFixed(2)); }
            const fills = {}; for (const q of keep) if (q.median) fills[q.median.fill] = (fills[q.median.fill] || 0) + 1;
            const k2 = kind === 'barrier' ? (keep.filter(q => q.barKind === 'concrete barrier').length > keep.length/2 ? 'concrete barrier' : 'edge barrier') : 'median';
            out.push({id: 'D' + (W.nextId++), kind: k2, fill: kind === 'median' ? Object.entries(fills).sort((a, b) => b[1] - a[1])[0][0] : 'concrete', side: side > 0 ? 'right' : 'left', pts, w: ws, offset: +m.toFixed(1), len: Math.round(keep[keep.length-1].s - keep[0].s)}); }
          run = []; };
        for (const q of st){ const v = q && get(q); if (v == null) continue; if (last && (q.s - last.s > 16 || Math.abs(v - get(last)) > 1.5)) flush(); run.push(q); last = q; }
        flush(); };
      build('barrier', q => q.bar, () => 0.6);
      build('median', q => q.median ? q.median.m0 : null, q => q.median.m1 - q.median.m0 + 0.5);
    } }
  // a median and a barrier at the same place: the barrier stands in the median (keep both, the barrier drawn on top)
  const beside = besideFresh(); W.dividers = W.dividers.flatMap(a => restOf(a, beside)).concat(out); W.dirty.dividers = true; return W.dividers;
};

// Walking round a cul-de-sac you usually cover only part of the bulb, on the sidewalk outside its curb. A steady
// turn of 70°+ on a circle of 8-25 m with road on the inside is a bulb: the curb circle is where the sidewalk
// starts on the way out from the centre, and the rest of the circle is filled in (it's round by design).
W.findWalkBulbs = () => {
  const P = W.path.filter(p => p[4]), out = []; if (P.length < 12) return out;   // (only where somebody walked)
  const sm = P.map((_, i) => { let e = 0, n = 0, k = 0; for (let j=Math.max(0, i-3); j<=Math.min(P.length-1, i+3); j++){ e += P[j][0]; n += P[j][1]; k++; } return [e/k, n/k]; });
  const fit = pts => { let mx=0, my=0; for (const p of pts){ mx+=p[0]; my+=p[1]; } mx/=pts.length; my/=pts.length;
    let suu=0,svv=0,suv=0,suuu=0,svvv=0,suvv=0,svuu=0;
    for (const p of pts){ const u=p[0]-mx, v=p[1]-my; suu+=u*u; svv+=v*v; suv+=u*v; suuu+=u*u*u; svvv+=v*v*v; suvv+=u*v*v; svuu+=v*u*u; }
    const det = suu*svv - suv*suv; if (Math.abs(det) < 1e-6) return null;
    const bu = (suuu+suvv)/2, bv = (svvv+svuu)/2, uc = (bu*svv - bv*suv)/det, vc = (suu*bv - suv*bu)/det, e = mx+uc, n = my+vc;
    const d = pts.map(p => Math.hypot(p[0]-e, p[1]-n)), r = d.reduce((a, b) => a + b, 0)/d.length, sd = Math.sqrt(d.reduce((a, x) => a + (x-r)**2, 0)/d.length);
    return {e, n, r, sd}; };
  const hd = (a, b) => Math.atan2(b[0]-a[0], b[1]-a[1]);
  for (let i=0; i<sm.length-8; i++){
    let turn = 0, len = 0, j = i + 1, best = null;
    for (; j<sm.length-1 && len < 90; j++){
      const t = Math.atan2(Math.sin(hd(sm[j], sm[j+1]) - hd(sm[j-1], sm[j])), Math.cos(hd(sm[j], sm[j+1]) - hd(sm[j-1], sm[j])));
      if (Math.abs(t) > 0.8) break;   // a sharp corner, not a bulb
      turn += t; len += Math.hypot(sm[j][0]-sm[j-1][0], sm[j][1]-sm[j-1][1]);
      if (Math.abs(turn) >= 1.2 && len >= 12){ const c = fit(sm.slice(i, j+1));
        if (c && c.r >= 8 && c.r <= 25 && c.sd < Math.max(0.8, c.r*0.07) && len >= Math.abs(turn)*c.r*0.7) best = {c, j, turn}; } }
    if (!best) continue;
    const {c} = best, pts = sm.slice(i, best.j + 1);
    // road on the inside, and the curb: walk in from each point toward the centre until the sidewalk ends
    let road = 0, seen = 0; const rc = [];
    for (const p of pts){ const de = (c.e - p[0])/c.r, dn = (c.n - p[1])/c.r; let edge = null;
      for (let d=0; d<=Math.min(8, c.r - 2); d+=0.5){ const t = W.cellAt(p[0] + de*d, p[1] + dn*d); if (t === 'sidewalk') edge = d + 0.25; else if (edge != null && t) break; }
      for (let d=3; d<=Math.min(12, c.r - 1); d+=1){ const t = W.cellAt(p[0] + de*d, p[1] + dn*d); if (t){ seen++; if (t === 'road') road++; } }
      if (edge != null) rc.push(c.r - edge); }
    // the road must be seen inside the turn: round a street corner the road is outside it and a yard is inside
    if (seen < 4 || road < seen*0.6){ i = best.j; continue; }
    const r = rc.length >= 4 ? rc.sort((a, b) => a - b)[rc.length >> 1] : c.r - 1.5;
    const a0 = Math.atan2(pts[0][0] - c.e, pts[0][1] - c.n), turnDir = Math.sign(best.turn);
    out.push({e: c.e, n: c.n, r: Math.max(6, r), a0, span: Math.abs(best.turn), dir: turnDir, walk: true});
    i = best.j;
  }
  return out;
};
// curb ring for a bulb: the part walked past is solid; the rest (inferred, it's a circle) is flagged as such
W.bulbCurb = (b) => { const pts = [], inf = []; const K = 96;
  for (let k=0;k<=K;k++){ const a = b.a0 + b.dir*k/K*Math.PI*2, rel = k/K*Math.PI*2;
    pts.push(+(b.e + Math.sin(a)*b.r).toFixed(2), +(b.n + Math.cos(a)*b.r).toFixed(2)); inf.push(rel > b.span + 0.15 && rel < Math.PI*2 - 0.15 ? 1 : 0); }
  return {pts, inf, paint: null, curb: true, yellow: false, dashed: false, grid: true, bulb: true}; };

// Cul-de-sacs: the route loops around a bulb at the end of a street (driving or walking). Fit a circle to the
// loop; the paved bulb is that circle grown by about half a road width.
let culSeen = {P: null};
W.findCulDeSacs = () => {
  // (a loop is at most 160 m long: what was searched before the last 200 m of the way stays as it was found)
  const P = W.path, was = culSeen, go = was.P === P && was.rev === W.pathRev && was.n <= P.length; if (go && was.n === P.length && was.bulbs === W.walkBulbs) return W.culs;
  let from = 0; if (go){ from = was.n - 1; for (let d=0; from > 0 && d < 200; from--) d += Math.hypot(P[from][0]-P[from-1][0], P[from][1]-P[from-1][1]); from = Math.max(from, 0); } const out = go ? was.out.filter(c => c.i < from) : []; if (out.length) from = Math.max(from, out[out.length-1].j + 1);
  for (let i=from;i<P.length;i++){
    let turn = 0, len = 0, j = i+1;
    for (; j<P.length-1 && len < 160; j++){
      const a = Math.atan2(P[j][0]-P[j-1][0], P[j][1]-P[j-1][1]), b = Math.atan2(P[j+1][0]-P[j][0], P[j+1][1]-P[j][1]);
      turn += Math.atan2(Math.sin(b-a), Math.cos(b-a)); len += Math.hypot(P[j][0]-P[j-1][0], P[j][1]-P[j-1][1]);
      if (Math.abs(turn) > Math.PI*1.25) break; }
    if (!(Math.abs(turn) > Math.PI*1.25) || len < 15) continue;
    // least-squares circle through the loop
    const pts = P.slice(i, j+1); let mx=0, my=0; for (const p of pts){ mx+=p[0]; my+=p[1]; } mx/=pts.length; my/=pts.length;
    let suu=0,svv=0,suv=0,suuu=0,svvv=0,suvv=0,svuu=0;
    for (const p of pts){ const u=p[0]-mx, v=p[1]-my; suu+=u*u; svv+=v*v; suv+=u*v; suuu+=u*u*u; svvv+=v*v*v; suvv+=u*v*v; svuu+=v*u*u; }
    const det = suu*svv - suv*suv; if (Math.abs(det) < 1e-6) continue;
    const bu = (suuu+suvv)/2, bv = (svvv+svuu)/2, uc = (bu*svv - bv*suv)/det, vc = (suu*bv - suv*bu)/det;
    const r = Math.sqrt(uc*uc + vc*vc + (suu+svv)/pts.length);
    if (r < 4 || r > 25) continue;
    // a real loop: the route stays at about the same distance from the centre and goes most of the way round
    const cx = mx+uc, cy = my+vc, dists = pts.map(p => Math.hypot(p[0]-cx, p[1]-cy)), mean = dists.reduce((a,b)=>a+b,0)/dists.length;
    const sd = Math.sqrt(dists.reduce((a,d)=>a+(d-mean)**2,0)/dists.length);
    const angs = new Set(pts.map(p => Math.floor((Math.atan2(p[0]-cx, p[1]-cy)+Math.PI)/(Math.PI/6))));
    if (sd > r*0.25 || angs.size < 9 || len < Math.PI*r) continue;
    const c = {e: mx+uc, n: my+vc, r: r + 3.5, i, j};
    if (!out.some(o => Math.hypot(o.e-c.e, o.n-c.n) < o.r)) out.push(c);
    i = j;
  }
  culSeen = {P, rev: W.pathRev, n: P.length, out: out.slice(), bulbs: W.walkBulbs};
  for (const b of (W.walkBulbs || [])) if (!out.some(o => Math.hypot(o.e-b.e, o.n-b.n) < o.r)) out.push(b);
  W.culs = out; return out;
};

// Medians: islands of grass / mulch / rock / plants mostly surrounded by road. box ([e0, n0, e1, n1], metres): look only there and keep
// what was found elsewhere.
W.findMedians = (box) => {
  const G = W.cells, B = box ? box.map(x => Math.floor(x/CELL)) : [-1e8, -1e8, 1e8, 1e8], isFill = k => k >= 0 && k !== GI.road && k !== GI.sidewalk && k !== GI.water, seen = new Map(), out = [];
  const been = (i, j) => { const k = ((i >> 4) + 1048576)*2097152 + (j >> 4) + 1048576, c = (j & 15)*BS + (i & 15); let S = seen.get(k); if (!S) seen.set(k, S = new Uint8Array(BS*BS)); if (S[c]) return true; S[c] = 1; return false; };
  G.each((i0, j0, k0) => { if (!isFill(k0) || been(i0, j0)) return;
    const q = [i0, j0], comp = []; let edgeRoad = 0, edgeOther = 0, edgeWalk = 0, count = 0;
    while (q.length){ const j = q.pop(), i = q.pop(); count++; if (count <= 40000) comp.push(i, j);   // (a field, not a median: only counted)
      for (let d=0;d<4;d++){ const a = i + (d === 0 ? 1 : d === 1 ? -1 : 0), b = j + (d === 2 ? 1 : d === 3 ? -1 : 0); if (a < B[0] || b < B[1] || a > B[2] || b > B[3]) continue; const k = G.kind(a, b);
        if (isFill(k)){ if (!been(a, b)) q.push(a, b); } else if (k === GI.road) edgeRoad++; else { edgeOther++; if (k === GI.sidewalk) edgeWalk++; } } }
    const edges = edgeRoad + edgeOther; if (count < 24 || count > 40000 || edgeRoad < edges*0.6 || edgeWalk > edges*0.1) return;   // a median sits in the road, not beside a sidewalk
    const mix = {}; let se=0, sn=0, mi=1e9, Mi=-1e9, mj=1e9, Mj=-1e9;
    for (let k=0;k<comp.length;k+=2){ const i = comp[k], j = comp[k+1], t = GTYPES[G.kind(i, j)]; mix[t] = (mix[t]||0) + 1; se+=i; sn+=j; mi=Math.min(mi,i); Mi=Math.max(Mi,i); mj=Math.min(mj,j); Mj=Math.max(Mj,j); }
    const wI=Mi-mi+1, wJ=Mj-mj+1, ratio=Math.min(wI,wJ)/Math.max(wI,wJ), full=count/(wI*wJ);
    const fills = Object.entries(mix).sort((a,b)=>b[1]-a[1]).filter(([,c])=>c>=count*0.15).map(([t])=>t);
    const e=(se/count+0.5)*CELL, n=(sn/count+0.5)*CELL;
    const trees = W.real().filter(o=>o.o==='tree' && o.e>=mi*CELL-1 && o.e<=(Mi+1)*CELL+1 && o.n>=mj*CELL-1 && o.n<=(Mj+1)*CELL+1).length;
    out.push({e, n, area: count*CELL*CELL, fills, trees, round: ratio>0.7 && full>0.6 && count>60, cells: comp});   // cells: i, j, i, j ...
  }, B[0], B[1], B[2], B[3]);
  if (box) for (const m of W.medians) if (m.e < box[0] || m.n < box[1] || m.e > box[2] || m.n > box[3]) out.push(m);
  W.medians = out; return out;
};

const cm = x => Math.round(x*100)/100;
W.addPath = (e, n, alt, apart=0.8) => {
  const last = W.path[W.path.length-1];
  if (last && Math.hypot(last[0]-e, last[1]-n) < apart) return;
  W.path.push(W.walking ? [cm(e), cm(n), alt, Date.now(), 1] : [cm(e), cm(n), alt, Date.now()]); W.dirty.path = true;   // 5th value: walked, not driven
  if (alt!=null) W.addAlt(e, n, alt);
};
W.addAlt = (e, n, alt) => { const l = W.alts[W.alts.length-1]; if (l && Math.hypot(l[0]-e, l[1]-n) < 0.8) return; const s=[cm(e),cm(n),alt]; W.alts.push(s); bucket(s); nudge(s); };
// Where the way breaks off: two neighbours further apart than a car can have come in the time between them (no GPS for a while, a map carried on elsewhere)
W.gap = (a, b) => { const d = Math.hypot(b[0]-a[0], b[1]-a[1]), t = (b[3]-a[3])/1000; return d > 30 && !(t > 0 && t < 5 && d < 70*t); };
// The driven way in unbroken runs of [e, n], with a point at least every 2 m. (Older maps hold only one point for each GPS fix: 30 m apart on a highway.)
// from: only from this point of W.path on.
W.ways = (from = 0) => { const out = []; let cur = null, q = null; for (let i=from;i<W.path.length;i++){ const p = W.path[i]; if (p[4]){ cur = q = null; continue; } if (!cur || W.gap(q, p)) out.push(cur = []); else { const k = Math.ceil(Math.hypot(p[0]-q[0], p[1]-q[1])/2); for (let i=1;i<k;i++) cur.push([q[0] + (p[0]-q[0])*i/k, q[1] + (p[1]-q[1])*i/k]); } cur.push([p[0], p[1]]); q = p; } return out; };

// ---- Topography (AWS Terrain Tiles, Terrarium encoding) ----
const Z = 15, DN = 128, tiles = new Map(); let demOk = null;
W.demStatus = () => demOk===null ? 'loading' : demOk ? 'on' : 'off';
function tileXY(lat, lon){ const n=2**Z; const x=(lon+180)/360*n; const r=lat*Math.PI/180; const y=(1-Math.log(Math.tan(r)+1/Math.cos(r))/Math.PI)/2*n; return {x,y}; }
W.ensureDEM = (lat, lon) => {
  const {x,y} = tileXY(lat,lon);
  for (let dx=-1;dx<=1;dx++) for(let dy=-1;dy<=1;dy++){
    const tx=Math.floor(x)+dx, ty=Math.floor(y)+dy, key=tx+'/'+ty;
    if (tiles.has(key)) continue; tiles.set(key, null);
    const img = new Image(); img.crossOrigin='anonymous';
    img.onload = () => {
      try{
        const c=document.createElement('canvas'); c.width=c.height=256; const g=c.getContext('2d',{willReadFrequently:true});
        g.drawImage(img,0,0); const d=g.getImageData(0,0,256,256).data, h=new Float32Array(DN*DN);   // (four values averaged: a height every 7 m is as fine as the survey behind it)
        for (let v=0;v<DN;v++) for (let u=0;u<DN;u++){ let t=0; for (const k of [0, 1, 256, 257]){ const i=(v*512 + u*2 + k)*4; t+=d[i]*256+d[i+1]+d[i+2]/256; } h[v*DN+u]=t/4-32768; }
        tiles.set(key,h); demOk=true; landed(tx, ty);
      }catch(e){ demOk = demOk||false; }
    };
    img.onerror = () => { if(demOk===null) demOk=false; };
    img.src = `https://s3.amazonaws.com/elevation-tiles-prod/terrarium/${Z}/${tx}/${ty}.png`;
  }
};
function demAt(lat, lon){
  const {x,y} = tileXY(lat,lon), tx=Math.floor(x), ty=Math.floor(y), h=tiles.get(tx+'/'+ty);
  if(!h) return null;
  const px=(x-tx)*DN-0.5, py=(y-ty)*DN-0.5, x0=Math.max(0,Math.min(DN-2,Math.floor(px))), y0=Math.max(0,Math.min(DN-2,Math.floor(py)));
  const fx=Math.min(1,Math.max(0,px-x0)), fy=Math.min(1,Math.max(0,py-y0)), i=y0*DN+x0;
  return h[i]*(1-fx)*(1-fy)+h[i+1]*fx*(1-fy)+h[i+DN]*(1-fx)*fy+h[i+DN+1]*fx*fy;
}
// Height at a local point: the terrain model, nudged by up to 3 m toward your own readings nearby (a cutting, a bridge). The phone's heights are
// off by a fixed amount that drifts slowly; the middle of its last readings takes that off. s: [e, n, height read, nudge]
let offset = null, base0 = null, baseSure = false, hRev = 0; const above = [], altGrid = new Map(), altKey = (a, b) => (a + 50000)*100003 + b + 50000;
function bucket(s){ const k=altKey(Math.floor(s[0]/20), Math.floor(s[1]/20)); let L=altGrid.get(k); if(!L){L=[];altGrid.set(k,L);} L.push(s); }
function nudge(s){ if (!W.origin) return; const ll=W.toLatLon(s[0],s[1]), d=demAt(ll.lat,ll.lon); if (d==null) return; above.push(s[2]-d); if (above.length>100) above.shift(); offset=above.slice().sort((x,y)=>x-y)[above.length>>1]; s[3]=Math.round(Math.max(-3, Math.min(3, s[2]-offset-d))*100)/100; }
W.rebucket = () => { altGrid.clear(); for (const s of W.alts) bucket(s); };
// A piece of the terrain model has arrived: whatever was measured or drawn there before gets its proper height
function landed(tx, ty){
  if (!W.origin) return; const n=2**Z, at=(x, y)=>W.toLocal(Math.atan(Math.sinh(Math.PI*(1-2*y/n)))*180/Math.PI, x/n*360-180), p=at(tx, ty), q=at(tx+1, ty+1), box=[p.e, q.n, q.e, p.n], first=offset==null;
  for (const s of W.alts) if (s[3]==null && s[0]>=box[0] && s[0]<=box[2] && s[1]>=box[1] && s[1]<=box[3]) nudge(s);
  if (!baseSure || first && offset!=null) allHeights(); else redoRoad(box); W.dirty.terrain=true;
}
function allHeights(){ base0=null; baseSure=false; rSrc=null; hRev++; W.dirty.objs=true; }
// All heights on the map are counted from one place: where the map began, or else the first place whose height is known
W.prepElevation = () => {
  if (!W.origin || baseSure) return; const was=base0;
  for (const p of [[0,0], W.path[0], W.path[W.path.length-1]]){ if (!p) continue; const ll=W.toLatLon(p[0],p[1]), dem=demAt(ll.lat,ll.lon)!=null, h=ground(p[0],p[1],true); if (h!=null){ base0=h; baseSure=dem; break; } }
  if (base0!==was){ hRev++; W.dirty.objs=true; }
};
function ground(e, n, orNull){
  const ll = W.toLatLon(e,n), d = demAt(ll.lat, ll.lon);
  // own readings within 40 m, the nearer the weightier
  let sw=0, sv=0; const bi=Math.floor(e/20), bj=Math.floor(n/20);
  for (let a=-2;a<=2;a++) for (let b=-2;b<=2;b++){
    const L = altGrid.get(altKey(bi+a, bj+b)); if (!L) continue;
    for (let i=Math.max(0,L.length-60); i<L.length; i++){
      const s=L[i], dd=Math.hypot(s[0]-e, s[1]-n); if(dd>40) continue;
      const w=1/(1+dd*dd/25); sw+=w; sv+=w*(d!=null ? s[3]||0 : s[2]-(offset||0));
    }
  }
  if (d!=null) return d + (sw ? sv/sw*Math.min(1, sw) : 0);
  return sw ? sv/sw : orNull ? null : base0 ?? 0;
}
// ---- One road surface ----
// A terrain model is a coarse grid and GPS heights wander, but a road is level from edge to edge and smooth along its length. So everything
// on and beside the road (asphalt, lines, curbs, posts) takes its height from the way that was driven; further out it runs over into the ground.
const RC = 25, FLAT = 26, FADE = 46, out = d2 => Math.max(0, Math.min(1, (Math.sqrt(d2) - FLAT)/(FADE - FLAT))), rGrid = new Map(), rNear = new Map(), rKey = (i, j) => (i + 40000)*100000 + j + 40000; let rPts = [], rAhead = [], rSrc = null, rLen = 0;
function smoothRoad(L, from, to=L.length){ for (let i=Math.max(0, from);i<to;i++){ const p = L[i]; let sw = 1, sh = p.z; for (const d of [-1, 1]) for (let j=i+d; j>=0 && j<L.length && L[j].run === p.run && Math.abs(L[j].c - p.c) < 36; j+=d){ const w = Math.exp(-((L[j].c - p.c)**2)/288); sw += w; sh += w*L[j].z; } p.h = sh/sw; } }
function syncRoad(){
  const P = W.path; if (P !== rSrc || P.length < rLen){ rSrc = P; rLen = 0; rPts = []; rAhead = []; rGrid.clear(); rNear.clear(); } if (P.length === rLen) return;
  const n0 = rPts.length; let last = rPts[n0-1];
  const add = (e, n, run, c) => { const p = {e, n, z: ground(e, n), h: 0, run, c}; rPts.push(p); last = p; const a = Math.floor(e/RC), b = Math.floor(n/RC), k = rKey(a, b); let L = rGrid.get(k); if (!L) rGrid.set(k, L = []); L.push(p); for (let x=-2;x<=2;x++) for (let y=-2;y<=2;y++) rNear.delete(rKey(a+x, b+y)); };
  for (let i=rLen;i<P.length;i++){ const [e, n] = P[i]; if (!last || i && W.gap(P[i-1], P[i])){ add(e, n, last ? last.run + 1 : 0, 0); continue; }
    for (let d; (d = Math.hypot(e - last.e, n - last.n)) >= 4;){ const k = 4/d; add(last.e + (e - last.e)*k, last.n + (n - last.n)*k, last.run, last.c + 4); } }   /* a height every 4 m */
  rLen = P.length; if (rPts.length === n0) return;
  // the way ahead isn't driven yet: straight on, over the ground as it is there
  const q = rPts[Math.max(0, rPts.length - 4)], te = last.e - q.e, tn = last.n - q.n, l = Math.hypot(te, tn); rAhead = []; if (l > 3 && q.run === last.run) for (let i=1;i<=18;i++){ const e = last.e + te/l*4*i, n = last.n + tn/l*4*i; rAhead.push({e, n, z: ground(e, n), h: 0, run: last.run, c: last.c + 4*i}); }
  const c0 = Math.max(0, n0 - 20); smoothRoad(rPts.slice(c0).concat(rAhead), Math.max(0, n0 - 9 - c0));
}
function redoRoad(box){ let i=0; const inside=p=>p.e>=box[0] && p.e<=box[2] && p.n>=box[1] && p.n<=box[3]; while (i<rPts.length){ if (!inside(rPts[i])){ i++; continue; } let j=i; while (j<rPts.length && inside(rPts[j])){ rPts[j].z=ground(rPts[j].e, rPts[j].n); j++; } const c0=Math.max(0, i-20); smoothRoad(rPts.slice(c0, j+20), i-c0-10, Math.min(rPts.length, j+10)-c0); i=j; } }
// A number that changes when the road's height in or beside an area changes: what was drawn there is out of date then
W.hSum = (e0, n0, e1, n1) => { if (!W.origin) return 0; syncRoad(); let s=hRev*7919; for (let a=Math.floor(e0/RC)-1;a<=Math.ceil(e1/RC);a++) for (let b=Math.floor(n0/RC)-1;b<=Math.ceil(n1/RC);b++){ const L=rGrid.get(rKey(a, b)); if (L) for (const p of L) s=(s + Math.round(p.h*25)*(((Math.round(p.e)*7 + Math.round(p.n)) & 255) + 1))|0; } return s; };
function nearRoad(e, n){ const a = Math.floor(e/RC), b = Math.floor(n/RC), k = rKey(a, b); let L = rNear.get(k); if (!L){ L = []; for (let x=-2;x<=2;x++) for (let y=-2;y<=2;y++){ const q = rGrid.get(rKey(a+x, b+y)); if (q) for (const p of q) L.push(p); } rNear.set(k, L); } return L; }
let off2 = 2500;   // how far from the road the last height asked for was (squared, 50 m at most)
W.elev = (e, n, raw) => {
  off2 = 2500; if (!W.origin) return 0; syncRoad(); let sw = 0, sh = 0, dm = 2500;
  for (const L of [nearRoad(e, n), rAhead]) for (const p of L){ const d2 = (p.e - e)**2 + (p.n - n)**2; if (d2 > 2500) continue; if (d2 < dm) dm = d2; const w = Math.exp(-d2/72); sw += w; sh += w*p.h; }
  off2 = dm; let h; if (!sw) h = ground(e, n); else { const t = out(dm), k = t*t*(3 - 2*t); h = sh/sw; if (k > 0) h = h*(1 - k) + ground(e, n)*k; }
  return raw ? h : h - (base0 ?? h);
};
// the ground as the 3D map draws it, heights times x: just under the road's surface where the road is
W.bed = (e, n, x) => { const h = W.elev(e, n)*x; return h - 0.12*(1 - out(off2)); };

// ---- Save / load (IndexedDB on this device) ----
// The map is saved again and again while it grows. Finished lines, the driven path, the ground and the sign photos don't change any more, so
// they are written once, in parts, and only what is still changing is written each time. (Writing everything each time made long drives stutter.)
const DB = typeof STORE === 'undefined' ? null : STORE('street-mapper', 'map'), mapKey = () => W.key || 'walk', partsOf = key => 'part:' + key + ':', num = n => String(n).padStart(6, '0');
const plainObj = ({rays, shots, F, base, votes, at, att, share, fit, fitW, heard, reads, ...o}) => o;
const small = () => ({marks:W.marks, ix:W.ix, sidewalks:W.sidewalks, dividers:W.dividers, lanes:[...W.lanes].map(([k,v])=>[k,[Math.round(v[0]*10)/10,Math.round(v[1]*10)/10]]), origin:W.origin, nextId:W.nextId, alts:W.alts, worked:W.worked});
// everything in one piece, for a backup file
W.serialize = () => { const bar = []; for (const B of W.cells.b.values()) if (B.w) for (let c=0;c<BS*BS;c++) if (B.w[c]) bar.push([(B.i*BS + (c & 15)) + ',' + (B.j*BS + (c >> 4)), Math.round(B.w[c]/VOTE*10)/10]);
  return {v:1, ...small(), lines:W.lines.map(plainLine), objs:W.objs.filter(o => o.sure !== false).map(plainObj), path:W.path, ground:W.cells.text(), bar}; };
let loadNo = 0, loading = null, lastLoad = Promise.resolve(false);
// W.unread: the map that lies in the storage but could not be read: it is not saved over. W.saveError: why the last save did not work (null: it did)
W.unread = null; W.saveError = null; W.loaded = () => lastLoad;
let kept = null, saving = null, again = false;   // kept: what the storage already holds (null: nothing, write it all)
W.saveMs = 0; W.savedAt = 0;
// The answer: is the map in the storage now? (While a map is being read there is nothing new to save, and what is in the storage must stay.)
W.save = () => { if (!DB || loading || W.unread === mapKey()) return Promise.resolve(false); if (saving){ again = true; return saving; }
  saving = (async () => { try { do { again = false; await saveNow(); } while (again); W.saveError = null; return true; } catch(e){ kept = null; W.saveError = e && e.name || 'error'; console.warn('map not saved', e && e.message); return false; } finally { saving = null; W.savedAt = performance.now(); } })(); return saving; };
// while driving: often enough to lose little, seldom enough not to be felt
W.saveSoon = () => { if (!saving && performance.now() - W.savedAt > Math.max(8000, W.saveMs*60)) W.save(); };
async function saveNow(){
  const key = mapKey(), pre = partsOf(key), here = new Set(W.lines); let t0 = performance.now(), tries = 0;
  await DB.run('readwrite', st => { t0 = performance.now(); if (tries++) kept = null;   // (the storage was cut off before the first try was through: write it all)
    const all = !kept || kept.key !== key || kept.path > W.path.length || [...kept.lines].some(L => !here.has(L)); if (all){ st.delete(DB.range(pre)); kept = {key, lines: new Set(), nl: 0, path: 0, np: 0, imgs: new Map()}; }
    const live = new Set(liveL.values()); for (const L of W.lines) if (L.grid && !kept.lines.has(L)) live.add(L);   // (those fitted while walking change every few seconds)
    const added = W.lines.filter(L => !live.has(L) && !kept.lines.has(L));
    for (let i=0;i<added.length;i+=200){ const L = added.slice(i, i + 200); st.put(L.map(q => plain.has(q) ? q : plainCopy(q)), pre + 'l:' + num(kept.nl++)); for (const q of L) kept.lines.add(q); }
    while (W.path.length - kept.path >= 200){ const n = Math.min(2000, W.path.length - kept.path); st.put(W.path.slice(kept.path, kept.path + n), pre + 'p:' + num(kept.np++)); kept.path += n; }
    const at = W.path[W.path.length-1]; if (at) W.cells.rest(Math.floor(at[0]/CELL), Math.floor(at[1]/CELL), 400);
    for (const [p, r] of W.cells.pages(all)) st.put(r, pre + 'g:' + p);
    const O = W.objs.filter(o => o.sure !== false), ids = new Set(O.map(o => o.id)); for (const o of O) if (o.img && kept.imgs.get(o.id) !== o.img){ st.put(o.img, pre + 'i:' + o.id); kept.imgs.set(o.id, o.img); } for (const id of kept.imgs.keys()) if (!ids.has(id)){ st.delete(pre + 'i:' + id); kept.imgs.delete(id); }
    st.put({v:1, parts:true, ...small(), lines:[...live].map(plainCopy), objs:O.map(o => { const q = plainObj(o); delete q.img; return q; }), path:W.path.slice(kept.path)}, key);
    W.saveMs = performance.now() - t0; W.savedAt = performance.now(); return true; });
}
W.kvPut = async (k, v) => { try { await DB.put(k, v); return true; } catch(e){ return false; } };
W.kvGet = async (k) => { try { const v = await DB.get(k); return v === undefined ? null : v; } catch(e){ return null; } };
W.store = DB;
// d: a backup file, or what was saved here (then parts holds its parts)
W.restore = (d, parts) => {
    const P = {l: [], p: [], g: [], i: new Map()}; for (const [k, v] of parts || []){ const q = k.slice(k.indexOf(':', 5) + 1), t = q[0]; if (t === 'i') P.i.set(q.slice(2), v); else if (P[t]) P[t].push(v); }
    W.origin=d.origin; W.nextId=d.nextId||1; W.worked=Math.min(d.worked||0, 1e9); W.objs=d.objs||[]; W.path=[].concat(...P.p, d.path||[]); W.alts=d.alts||[]; for (const o of W.objs) if (P.i.has(String(o.id))) o.img = P.i.get(String(o.id));
    W.cells.clear(); for (const r of P.g) W.cells.page(r); if (d.ground) W.cells.read(d.ground); W.lanes=new Map(d.lanes||[]);
    for (const [k, v] of d.cells||[]){ const t = W.cellType(v.slice(0, NK)); if (t){ const [i, j] = split(k), g = GI[t]; W.cells.put(i, j, g, Math.min(255, Math.round(v[g]*VOTE))); } }   // (how maps were saved before)
    for (const [k, v] of d.bar||[]){ const [i, j] = split(k); W.cells.wall(i, j, v); }
    const L = [].concat(...P.l), own = Array.isArray(d.lines) ? d.lines : []; W.lines = L.concat(own); for (const q of W.lines) plain.add(q); frozen=W.lines.slice(); done=[]; liveL.clear(); pathStart=W.path.length; W.medians=[];
    W.marks=Array.isArray(d.marks)?d.marks:[]; W.ix=Array.isArray(d.ix)?d.ix:[]; W.sidewalks=Array.isArray(d.sidewalks)?d.sidewalks:[]; W.dividers=Array.isArray(d.dividers)?d.dividers:[];
    if (parts){ W.cells.fresh.clear(); kept = {key: mapKey(), lines: new Set(L), nl: P.l.length, path: P.p.reduce((a, q) => a + q.length, 0), np: P.p.length, imgs: new Map(W.objs.filter(o => o.img).map(o => [o.id, o.img]))}; } else kept = null;
    W.dirty={cells:true,objs:true,path:true,terrain:true,lanes:true,lines:true,tiles:true,marks:true,ix:true,sidewalks:true,dividers:true}; W.rebucket();
};
const empty = () => { W.lines=[]; frozen=[]; done=[]; liveL.clear(); pathStart=0; W.worked=0; kept=null; W.marks=[]; W.ix=[]; W.sidewalks=[]; W.dividers=[]; W.medians=[]; W.culs=[]; W.cells.clear(); W.lanes.clear(); W.objs=[]; W.path=[]; W.alts=[]; altGrid.clear(); W.origin=null; W.nextId=1; offset=null; above.length=0; base0=null; baseSure=false; rSrc=null; hRev++; culSeen={P:null};
  for (const t of W.tiles.values()) t.bm?.close?.(); W.tiles.clear(); W.tileQ=null; W.clearTiles=true; W.dirty={cells:true,objs:true,path:true,terrain:true,lanes:true,lines:true,marks:true,ix:true,sidewalks:true,dividers:true}; };
W.load = () => lastLoad = (async () => { const no = loading = ++loadNo, key = mapKey();
  try { empty(); if (!DB) return false;
    for (let k=0;;k++) try { const d = await DB.get(key), parts = d && d.parts ? await DB.all(partsOf(key)) : null; if (loading !== no || mapKey() !== key) return false; W.unread = null; if (!d || d.v !== 1) return false; W.restore(d, parts); return true; }
      catch(e){ if (loading !== no || mapKey() !== key) return false; if (k < 3){ await new Promise(r => setTimeout(r, 250*(k + 1))); if (loading !== no) return false; continue; } empty(); W.unread = key; console.warn('map not read', e && e.message); return false; } }
  finally { if (loading === no) loading = null; } })();
// a backup file: it takes the place of the map here, also of one that is just being read or could not be read
W.open = d => { loading = null; loadNo++; W.unread = null; W.restore(d); };
W.clear = () => { const key = mapKey(); loading = null; loadNo++; W.unread = null; empty(); if (DB) DB.wipe('tile:' + key + ':').catch(() => {}); return W.save(); };

// GeoJSON export with real latitude/longitude.
W.geojson = () => {
  const F=[];
  if(!W.origin) return {type:'FeatureCollection',features:F};
  const ll=(e,n)=>{const p=W.toLatLon(e,n);return [+p.lon.toFixed(7),+p.lat.toFixed(7)];};
  if (W.path.length>1) F.push({type:'Feature',properties:{kind:'walk path'},geometry:{type:'LineString',coordinates:W.path.map(p=>ll(p[0],p[1]))}});
  for (const m of W.findMedians()) F.push({type:'Feature',properties:{kind:'median', fill:m.fills.join(' + '), area_m2:Math.round(m.area), trees:m.trees, island_circle:m.round},geometry:{type:'Point',coordinates:ll(m.e,m.n)}});
  // lane markings: one line per painted marking; observed and inferred stretches are separate features
  for (const L of W.lines){ const n=L.pts.length/2; let run=null;
    const push=()=>{ if(run && run.c.length>1) F.push({type:'Feature',properties:{kind:L.curb ? (L.soft ? 'edge of pavement' : 'curb') : 'lane marking', color:L.curb?null:(L.yellow?'yellow':'white'), style:L.curb ? (L.soft ? 'the pavement ends (no curb, no paint)' : 'curb edge (no paint)'):(L.dot?'dotted':L.dashed?'dashed':'solid'), inferred:!!run.inf, inferred_as:run.inf?(L.inferred||'gap fill'):null, confidence:L.conf, evidence:L.ev, in_intersection_guide:!!L.guide},geometry:{type:'LineString',coordinates:run.c}}); };
    for (let i=0;i<n;i++){ const inf=!!(L.inf&&L.inf[i]); if(!run||run.inf!==inf){ const keep=run&&run.c.length?run.c[run.c.length-1]:null; push(); run={inf,c:keep?[keep]:[]}; } run.c.push(ll(L.pts[i*2],L.pts[i*2+1])); }
    push(); }
  for (const k of W.marks) F.push({type:'Feature',properties:{kind:'road marking', marking:k.kind, direction:k.sub||null, text:k.text||null, color:k.yellow?'yellow':'white', length_m:k.ls, width_m:k.ld, heading_deg:Math.round(((k.hd*180/Math.PI)%360+360)%360)},geometry:{type:'Point',coordinates:ll(k.e,k.n)}});
  for (const x of W.ix){ const props = {kind: x.kind === 'roundabout' ? 'roundabout' : 'intersection', control: x.kind, shape: x.type, legs: x.legs.length,
      leg_headings_deg: x.legs.map(l => Math.round(((l.hd*180/Math.PI)%360+360)%360)), leg_widths_m: x.legs.map(l => +(+l.w).toFixed(1)), signals: x.signals.length, signs: x.signs.length, times_seen: x.seen || 1, evidence: x.why};
    if (x.kind === 'roundabout'){ props.radius_m = x.r; props.island_radius_m = x.island; }
    F.push({type:'Feature', properties: props, geometry: {type:'Point', coordinates: ll(x.e, x.n)}});
    if (x.poly && x.poly.length > 2) F.push({type:'Feature', properties: {kind: 'intersection area', of: x.id}, geometry: {type:'Polygon', coordinates: [x.poly.concat([x.poly[0]]).map(p => ll(p[0], p[1]))]}}); }
  for (const dv of W.dividers){ const c = []; for (let i=0;i<dv.pts.length;i+=2) c.push(ll(dv.pts[i], dv.pts[i+1]));
    F.push({type:'Feature', properties:{kind:'divider', divider:dv.kind, surface:dv.fill, side_of_route:dv.side, width_m:+(dv.w.reduce((a,b)=>a+b,0)/dv.w.length).toFixed(1), offset_m:dv.offset, length_m:dv.len}, geometry:{type:'LineString', coordinates:c}}); }
  for (const w of W.sidewalks){ const c = []; for (let i=0;i<w.pts.length;i+=2) c.push(ll(w.pts[i], w.pts[i+1]));
    F.push({type:'Feature', properties:{kind:'sidewalk', side_of_route:w.side, width_m:+(w.w.reduce((a,b)=>a+b,0)/w.w.length).toFixed(1), curb_offset_m:w.curb, length_m:w.len}, geometry:{type:'LineString', coordinates:c}}); }
  for (const c of W.findCulDeSacs()) F.push({type:'Feature',properties:{kind:'cul-de-sac', radius_m:+c.r.toFixed(1)},geometry:{type:'Point',coordinates:ll(c.e,c.n)}});
  if (!W.lines.length) for (const [k,v] of W.lanes){ const t=W.laneType(v); if(!t) continue; const [i,j]=k.split(',').map(Number); F.push({type:'Feature',properties:{kind:'lane line',color:t},geometry:{type:'Point',coordinates:ll((i+.5)*LANE,(j+.5)*LANE)}}); }
  for (const ob of W.real()) F.push({type:'Feature',properties:{kind:ob.o, name:ob.label||null, text:ob.text||null, width_m:+(+ob.w).toFixed(2), height_m:+(+ob.h).toFixed(2), sightings:ob.c, tagged_by_hand:ob.manual},geometry:{type:'Point',coordinates:ll(ob.e,ob.n)}});
  W.cells.boxes((i, j, w, h, k) => F.push({type:'Feature',properties:{kind:'ground',surface:GTYPES[k]},geometry:{type:'Polygon',coordinates:[[ll(i*CELL,j*CELL),ll((i+w)*CELL,j*CELL),ll((i+w)*CELL,(j+h)*CELL),ll(i*CELL,(j+h)*CELL),ll(i*CELL,j*CELL)]]}}));
  return {type:'FeatureCollection',features:F};
};

window.World = W;
}

// Walking mode helpers (plain functions, also loadable in node for tests).
//
// 1. surface(r): standing on a sidewalk, the scene AI calls the concrete under your feet "road". Concrete is
//    much lighter than asphalt, so the light paved area joined to the bottom of the picture (where you stand)
//    is relabelled sidewalk. Paved ground cut off from you by a curb, rocks or grass stays road.
// 2. gridLines(): the painted-line votes on the ground grid become perfectly straight lines (white or yellow,
//    solid or dashed, single or double), fitted by a robust line search instead of joining the dots.
// 3. curbs(): where road meets sidewalk / grass / rock there is a curb, painted or not. Those edges are traced
//    into smooth curb lines (straight where the road is straight, round in a cul-de-sac bulb).
(function(root){
const WALK = {};

// ---------- 1. sidewalk vs road under the walker ----------
WALK.surface = (r) => {
  const {lab, W, H, lum} = r; if (!lum || !lab) return 0;
  const hist = new Float64Array(64); let n = 0;
  for (let i=0;i<lab.length;i++) if (lab[i] === 0){ hist[lum[i] >> 2]++; n++; }
  if (n < 30) return 0;
  // Otsu: the brightness split that best separates two groups of "road" cells
  let tot = 0; for (let b=0;b<64;b++) tot += b*hist[b];
  let wB = 0, sB = 0, best = -1, bt = 32, lo = 0, hi = 0;
  for (let b=0;b<63;b++){ wB += hist[b]; sB += b*hist[b]; const wF = n - wB; if (wB < n*0.06 || wF < n*0.06) continue;
    const mB = sB/wB, mF = (tot - sB)/wF, v = wB*wF*(mB - mF)**2; if (v > best){ best = v; bt = b + 1; lo = mB*4; hi = mF*4; } }
  // two clear groups: split between them; one group only (all concrete, or all asphalt): a fixed daylight split
  const t = best > 0 && hi - lo >= 40 ? bt*4 : 128;
  const light = i => (lab[i] === 0 && lum[i] >= t) || lab[i] === 1;
  // seeds: light paved cells along the bottom of the picture, where the walker stands
  const q = []; const seen = new Uint8Array(lab.length);
  for (let y=H-1; y>=Math.max(0, H-4); y--) for (let x=0;x<W;x++){ const i = y*W+x; if (lab[i] !== 255 && light(i) && !seen[i]){ seen[i] = 1; q.push(i); } }
  if (q.length < 3) return 0;
  let k = 0;
  for (let h=0; h<q.length; h++){ const i = q[h]; if (lab[i] === 0){ lab[i] = 1; k++; }
    const x = i % W, y = (i / W) | 0;
    if (x > 0 && !seen[i-1] && light(i-1)){ seen[i-1] = 1; q.push(i-1); }
    if (x < W-1 && !seen[i+1] && light(i+1)){ seen[i+1] = 1; q.push(i+1); }
    if (y > 0 && !seen[i-W] && light(i-W)){ seen[i-W] = 1; q.push(i-W); }
    if (y < H-1 && !seen[i+W] && light(i+W)){ seen[i+W] = 1; q.push(i+W); } }
  r.walkT = t; r.walkSw = k; return k;
};

// ---------- 2. straight painted lines from the lane-vote grid ----------
let seed = 1; const rnd = () => (seed = (seed*16807) % 2147483647) / 2147483647;
function hashPts(P, cs){ const H = new Map(); P.forEach((p, i) => { const k = Math.floor(p.e/cs)+','+Math.floor(p.n/cs); let a = H.get(k); if (!a) H.set(k, a = []); a.push(i); }); return H; }
function near(H, cs, e, n, r){ const out = [], R = Math.ceil(r/cs), ci = Math.floor(e/cs), cj = Math.floor(n/cs);
  for (let a=-R;a<=R;a++) for (let b=-R;b<=R;b++){ const L = H.get((ci+a)+','+(cj+b)); if (L) for (const i of L) out.push(i); } return out; }
// weighted line through points: centre + unit direction (principal axis)
function pca(P, idx){ let sw=0, me=0, mn=0; for (const i of idx){ const w = P[i].w; sw += w; me += P[i].e*w; mn += P[i].n*w; } me /= sw; mn /= sw;
  let a=0, b=0, c=0; for (const i of idx){ const w = P[i].w, de = P[i].e-me, dn = P[i].n-mn; a += de*de*w; b += de*dn*w; c += dn*dn*w; }
  const th = 0.5*Math.atan2(2*b, a - c); return {e:me, n:mn, ue:Math.cos(th), un:Math.sin(th)}; }
const along = (L, p) => (p.e - L.e)*L.ue + (p.n - L.n)*L.un, across = (L, p) => -(p.e - L.e)*L.un + (p.n - L.n)*L.ue;
// the longest run of points along a line with no gap over maxGap
function chunk(P, L, idx, maxGap){ const s = idx.map(i => [along(L, P[i]), i]).sort((a, b) => a[0] - b[0]); let best = null, cur = [];
  const close = () => { if (!cur.length) return; const w = cur.reduce((t, x) => t + P[x[1]].w, 0); if (!best || w > best.w) best = {w, s0: cur[0][0], s1: cur[cur.length-1][0], idx: cur.map(x => x[1])}; cur = []; };
  for (const x of s){ if (cur.length && x[0] - cur[cur.length-1][0] > maxGap) close(); cur.push(x); } close(); return best; }

WALK.fitLines = (P, opt={}) => {
  const tol = opt.tol || 0.17, maxGap = opt.maxGap || 10, minLen = opt.minLen || 3, out = [];
  seed = 7; let alive = P.map((_, i) => i); const dead = new Uint8Array(P.length);
  for (let it=0; it<40 && alive.length >= 8; it++){
    const H = hashPts(P.map((p, i) => dead[i] ? {e:1e9, n:1e9} : p), 4);
    let best = null;
    for (let k=0;k<300;k++){
      const a = alive[Math.floor(rnd()*alive.length)], A = P[a];
      const nb = near(H, 4, A.e, A.n, 12).filter(i => !dead[i]); if (nb.length < 8) continue;
      const b = nb[Math.floor(rnd()*nb.length)], B = P[b], d = Math.hypot(B.e - A.e, B.n - A.n); if (d < 1.5) continue;
      const L = {e:A.e, n:A.n, ue:(B.e - A.e)/d, un:(B.n - A.n)/d};
      const pool = near(H, 4, A.e, A.n, 30).filter(i => !dead[i] && Math.abs(across(L, P[i])) <= tol);
      const c = chunk(P, L, pool, maxGap); if (c && (!best || c.w > best.c.w)) best = {L, c, pool}; }
    if (!best) break;
    // refine: refit to the inliers, take the inliers again, twice
    let L = best.L, c = best.c;
    for (let r=0;r<2;r++){ L = pca(P, c.idx); const pool = near(H, 4, L.e, L.n, 40).filter(i => !dead[i] && Math.abs(across(L, P[i])) <= tol); const c2 = chunk(P, L, pool, maxGap); if (!c2) break; c = c2; }
    const len = c.s1 - c.s0;
    // paint coverage in 0.5 m steps
    const steps = Math.max(1, Math.round(len/0.5)), on = new Uint8Array(steps + 1);
    for (const i of c.idx){ const s = along(L, P[i]); on[Math.max(0, Math.min(steps, Math.round((s - c.s0)/0.5)))] = 1; }
    const cov = on.reduce((t, x) => t + x, 0)/(steps + 1);
    // remove what this line explains (a little wider, so its own edges don't come back as a second line)
    for (const i of c.idx) dead[i] = 1;
    for (const i of near(H, 4, L.e, L.n, len/2 + 32)){ if (dead[i]) continue; const s = along(L, P[i]); if (s >= c.s0 - 0.5 && s <= c.s1 + 0.5 && Math.abs(across(L, P[i])) <= tol + 0.12) dead[i] = 1; }
    alive = alive.filter(i => !dead[i]);
    if (len < minLen || c.idx.length < 10 || c.idx.length < len*cov*1.6 || c.w < 8) continue;   // too short, or too sparse to be paint
    // a dashed line has to show at least two dashes; one lone streak is more likely a crack or a stray mark
    let dashes = 0; for (let k=0;k<=steps;k++) if (on[k] && (k === 0 || !on[k-1])) dashes++;
    if (len > 8 && cov < 0.6 && dashes < 2) continue;
    // double yellow: two stripes ~0.3 m apart inside the band
    let offs = [0];
    if (opt.yellow){ let wl = 0, wr = 0, ml = 0, mr = 0; for (const i of c.idx){ const a = across(L, P[i]), w = P[i].w; if (a < 0){ wl += w; ml += a*w; } else { wr += w; mr += a*w; } }
      if (wl > 0 && wr > 0 && Math.min(wl, wr) > (wl + wr)*0.28 && mr/wr - ml/wl >= 0.2) offs = [ml/wl, mr/wr]; }
    for (const o of offs){ const pts = [], paint = [];
      for (let k=0;k<=steps;k++){ const s = c.s0 + k*len/steps; pts.push(+(L.e + L.ue*s - L.un*o).toFixed(2), +(L.n + L.un*s + L.ue*o).toFixed(2));
        paint.push(on[k] || (k > 0 && on[k-1] && k < steps && on[k+1]) ? 1 : 0); }
      out.push({pts, paint, yellow: !!opt.yellow, dashed: len > 8 && cov < 0.6, double: offs.length > 1, len: +len.toFixed(1), grid: true}); }
  }
  return out;
};
WALK.gridLines = (lanes, LANE, laneType) => {
  const Pw = [], Py = [];
  for (const [k, v] of lanes){ const t = laneType(v); if (!t) continue; const [i, j] = k.split(',').map(Number);
    (t === 'yellow' ? Py : Pw).push({e:(i + 0.5)*LANE, n:(j + 0.5)*LANE, w: Math.min(4, v[0] + v[1])}); }
  if (Pw.length + Py.length > 12000) return null;   // too much to fit on the main thread at once
  return WALK.fitLines(Pw, {}).concat(WALK.fitLines(Py, {yellow: true, tol: 0.3}));
};

// ---------- 3. curbs: where road meets the side of the street ----------
const SIDE = new Set(['sidewalk', 'grass', 'mulch', 'rock', 'plants']);
WALK.curbs = (cells, CELL, cellType) => {
  const T = new Map(); for (const [k, v] of cells){ const t = cellType(v); if (t) T.set(k, t); }
  const at = (i, j) => T.get(i + ',' + j);
  const solid = (i, j, t) => { let c = 0; for (let a=-1;a<=1;a++) for (let b=-1;b<=1;b++) if ((t === 'road' ? at(i+a, j+b) === 'road' : SIDE.has(at(i+a, j+b)))) c++; return c >= 4; };
  const E = [];   // edge midpoints with the road->side normal
  for (const [k, t] of T){ if (t !== 'road') continue; const [i, j] = k.split(',').map(Number); if (!solid(i, j, 'road')) continue;
    for (const [a, b] of [[1,0],[-1,0],[0,1],[0,-1]]){ const u = at(i+a, j+b); if (!SIDE.has(u) || !solid(i+a, j+b, 'side')) continue;
      E.push({e:(i + 0.5 + a*0.5)*CELL, n:(j + 0.5 + b*0.5)*CELL, w:1}); } }
  if (E.length < 10) return [];
  const H = hashPts(E, 1), used = new Uint8Array(E.length), out = [];
  const step = (cur, dir) => { let best = -1, bd = 1e9;
    for (const i of near(H, 1, cur.e, cur.n, 1)){ if (used[i]) continue; const de = E[i].e - cur.e, dn = E[i].n - cur.n, d = Math.hypot(de, dn); if (d < 0.05 || d > 0.9) continue;
      if (dir && (de*dir[0] + dn*dir[1])/d < 0.3) continue;   // keep going roughly the same way
      if (d < bd){ bd = d; best = i; } } return best; };
  for (let s=0;s<E.length;s++){ if (used[s]) continue; used[s] = 1; const chain = [E[s]];
    for (const back of [false, true]){ let cur = back ? chain[0] : chain[chain.length-1], dir = null;
      if (chain.length > 1){ const a = back ? chain[1] : chain[chain.length-2]; const d = Math.hypot(cur.e - a.e, cur.n - a.n) || 1; dir = [(cur.e - a.e)/d, (cur.n - a.n)/d]; }
      for (;;){ const i = step(cur, dir); if (i < 0) break; used[i] = 1; const p = E[i], d = Math.hypot(p.e - cur.e, p.n - cur.n) || 1;
        const nd = [(p.e - cur.e)/d, (p.n - cur.n)/d]; dir = dir ? [dir[0]*0.6 + nd[0]*0.4, dir[1]*0.6 + nd[1]*0.4] : nd;
        if (back) chain.unshift(p); else chain.push(p); cur = p;
        // swallow the other edge points right beside this one (the staircase of a diagonal curb)
        for (const j of near(H, 1, p.e, p.n, 0.5)) if (!used[j] && Math.hypot(E[j].e - p.e, E[j].n - p.n) < 0.4) used[j] = 1; } }
    if (chain.length < 10) continue;
    // smooth (moving average, twice), then resample every 0.5 m
    let C = chain.map(p => [p.e, p.n]);
    for (let r=0;r<2;r++) C = C.map((_, i) => { let se = 0, sn = 0, k = 0; for (let j=Math.max(0, i-3); j<=Math.min(C.length-1, i+3); j++){ se += C[j][0]; sn += C[j][1]; k++; } return [se/k, sn/k]; });
    const R = [C[0]]; let acc = 0;
    for (let i=1;i<C.length;i++){ let a = R[R.length-1]; const b = C[i]; let d = Math.hypot(b[0]-a[0], b[1]-a[1]);
      while (acc + d >= 0.5){ const f = (0.5 - acc)/d; a = [a[0] + (b[0]-a[0])*f, a[1] + (b[1]-a[1])*f]; R.push(a); d = Math.hypot(b[0]-a[0], b[1]-a[1]); acc = 0; } acc += d; }
    // a corner (curb return) splits the curb into pieces: each piece is then either straight or a smooth curve
    const hdAt = i => Math.atan2(R[Math.min(R.length-1, i+3)][0] - R[Math.max(0, i-3)][0], R[Math.min(R.length-1, i+3)][1] - R[Math.max(0, i-3)][1]);
    let cut = [0]; for (let i=4; i<R.length-4; i++){ const d = Math.abs(Math.atan2(Math.sin(hdAt(i+3) - hdAt(i-3)), Math.cos(hdAt(i+3) - hdAt(i-3))));
      if (d > 0.5 && i - cut[cut.length-1] > 3){ cut.push(i); i += 4; } }
    cut.push(R.length - 1);
    // ...but a steady curve (a cul-de-sac) is one piece: only cut where a straight run meets the bend
    if (cut.length > 2){ const tot = Math.abs(Math.atan2(Math.sin(hdAt(R.length-4) - hdAt(3)), Math.cos(hdAt(R.length-4) - hdAt(3))));
      let straightish = 0; for (let k=0;k+1<cut.length;k++){ const a = R[cut[k]], b = R[cut[k+1]], m = R[(cut[k]+cut[k+1])>>1];
        const ll = Math.hypot(b[0]-a[0], b[1]-a[1]) || 1; if (Math.abs(-(m[0]-a[0])*(b[1]-a[1])/ll + (m[1]-a[1])*(b[0]-a[0])/ll) < 0.3 && ll > 8) straightish++; }
      if (!straightish && tot < 3.2) cut = [0, R.length - 1]; }
    for (let k=0;k+1<cut.length;k++) piece(R.slice(cut[k], cut[k+1] + 1));
  }
  function piece(R){
    const len = (R.length - 1)*0.5; if (len < 5) return;
    // straight curb: put it on one straight line
    const idx = R.map((_, i) => i), Q = R.map(p => ({e:p[0], n:p[1], w:1})), L = pca(Q, idx);
    // straight if nearly all of it lies within 0.3 m of one line (a short hook at an end is a corner: dropped)
    let Lf = L, inl = Q.filter(p => Math.abs(across(L, p)) < 0.3);
    if (inl.length >= Q.length*0.9 && inl.length >= 10){ Lf = pca(inl, inl.map((_, i) => i)); inl = inl.filter(p => Math.abs(across(Lf, p)) < 0.3); }
    let pts;
    if (inl.length >= Q.length*0.9){ const L = Lf, s0 = Math.min(...inl.map(p => along(L, p))), s1 = Math.max(...inl.map(p => along(L, p))), k = Math.max(1, Math.round((s1 - s0)/0.5)); pts = [];
      for (let i=0;i<=k;i++){ const s = s0 + (s1 - s0)*i/k; pts.push(+(L.e + L.ue*s).toFixed(2), +(L.n + L.un*s).toFixed(2)); } }
    else pts = R.flatMap(p => [+p[0].toFixed(2), +p[1].toFixed(2)]);
    out.push({pts, paint: null, curb: true, yellow: false, dashed: false, len: +len.toFixed(1), grid: true});
  }
  return out;
};

root.WALK = WALK;
if (typeof module !== 'undefined') module.exports = WALK;
})(typeof self !== 'undefined' ? self : this);

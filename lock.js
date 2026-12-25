// Lays a drive onto the map that is already there. GPS is a few metres off, every time differently: the same street driven again, or back
// the other way, would get every line twice, side by side. So where the map has lines already (from an earlier drive, or from earlier on
// this one), the lines seen now are held against them: how far to the side must the car be moved for both to lie on top of each other?
// Colour and kind count (yellow on yellow, a curb on a curb with the road on the same side), because one lane over would fit nearly as
// well. The car is moved only when one answer is clearly the best over a good stretch; from then on it is kept on the old lines gently.
const LOCK = (() => {
  const F0 = 9, R = 10, STEP = 0.1, N = Math.round(2*R/STEP) + 1, MID = (N - 1)/2, C = 12, key = (a, b) => (a + 50000)*100003 + b + 50000, AGO = 60;
  // kinds: 0 white, 1 white dashed, 2 yellow, 3 curb, 4 end of the pavement, 5 a middle line (double or dashed yellow). How well does one seen now go with one on the map?
  const kindOf = L => L.curb ? (L.soft ? 4 : 3) : L.yellow ? (L.dbl || L.double || L.dashed ? 5 : 2) : L.dashed ? 1 : 0;
  const LIKE = [[1, 0.5, -0.8, 0, 0, -0.8], [0.5, 1, -0.8, 0, 0, -0.8], [-0.8, -0.8, 1.5, 0, 0, 1], [0, 0, 0, 1, 0.6, 0], [0, 0, 0, 0.6, 0.8, 0], [-0.8, -0.8, 1, 0, 0, 1.5]];
  const BUMP = Array.from({length: 9}, (_, i) => Math.exp(-((i*STEP)**2)/(2*0.25*0.25)));
  // path: the ways driven before [e, n, ., ., cut]; lines: the map's lines {pts, yellow, dashed, curb, soft, double, inf, inferred …}
  function make(lines, path){
    // points of the lines [e, n, direction e, n, kind, line, side of a curb the road is on (1 right, -1 left), s] and of the ways [e, n, direction, s], by where they lie; s: metres driven when they were seen (-1e9: an earlier drive)
    const P = [], G = new Map(), WAY = [], WG = new Map(); let nl = 0;
    const put = (G, e, n, i) => { const k = key(Math.floor(e/C), Math.floor(n/C)), L = G.get(k); if (L) L.push(i); else G.set(k, [i]); };
    const T = {known: false, on: false, tried: 0, len: 0, from: null, moved: [0, 0], jumps: 0, sure: 0, peak: 0, points: P};
    { let q = null; for (const p of path || []){ if (p[4]){ q = null; continue; } if (q){ const d = Math.hypot(p[0]-q[0], p[1]-q[1]); if (d < 1.8) continue; if (d < 30){ WAY.push([p[0], p[1], (p[0]-q[0])/d, (p[1]-q[1])/d, -1e9]); put(WG, p[0], p[1], WAY.length-1); } } q = p; } }
    const way = (e, n, sNow, far) => { let b = null, bd = far*far; const a = Math.floor(e/C), c = Math.floor(n/C), k = Math.ceil(far/C); for (let x=-k;x<=k;x++) for (let y=-k;y<=k;y++) for (const i of WG.get(key(a+x, c+y)) || []){ const w = WAY[i]; if (w[4] > sNow - AGO) continue; const d = (w[0]-e)**2 + (w[1]-n)**2; if (d < bd){ bd = d; b = w; } } return b; };
    for (const L of lines || []){ if (L.inferred || L.ground || L.grid || !L.pts || L.pts.length < 8) continue; const id = nl++, k = kindOf(L), n = L.pts.length/2; let le = 1e18, ln = 1e18;
      for (let i=0;i<n;i++){ const e = L.pts[i*2], m = L.pts[i*2+1]; if (L.inf && L.inf[i] || Math.hypot(e-le, m-ln) < 1.8) continue; const a = Math.max(0, i-2), b = Math.min(n-1, i+2), de = L.pts[b*2]-L.pts[a*2], dn = L.pts[b*2+1]-L.pts[a*2+1], d = Math.hypot(de, dn); if (!(d > 0.5) || d > 40) continue; le = e; ln = m;
        let side = 0; if (k === 3 || k === 4){ const w = way(e, m, 1e9, 24); if (w) side = Math.sign((w[0]-e)*dn/d - (w[1]-m)*de/d); }   // the road is where the car drove
        P.push([e, m, de/d, dn/d, k, id, side, -1e9]); put(G, e, m, P.length-1); } }
    let A = new Float32Array(N), sLast = null, hLast = null, sNoted = -1e9; const B = new Float32Array(N), Y = new Float32Array(N), ids = new Map();
    // how sure the place is, east and north: a line only tells how far to the side it is; in a bend, or round a corner, that tells the other direction too
    let Pee = 12, Pnn = 12, Pen = 0; const across = (sn, cs) => Pee*cs*cs - 2*Pen*cs*sn + Pnn*sn*sn;
    const learn = (d, sn, cs, noise) => { const a = Pee*cs - Pen*sn, b = Pen*cs - Pnn*sn, S = a*cs - b*sn + noise, ke = a/S, kn = b/S; Pee -= ke*a; Pnn -= kn*b; Pen -= ke*b; T.moved[0] += ke*d; T.moved[1] += kn*d; return {de: ke*d, dn: kn*d, d}; };
    const lose = () => { T.known = T.on = false; T.len = T.tried = 0; T.from = null; A.fill(0); };
    // One look. p: {e, n, hd, s: metres driven}, the car as it is on the map now; seen: [{r: metres to the right, F0 ahead; k: kind; id}].
    // Returns null or {de, dn, jump}: move the car by so much (jump: and everything mapped since T.from).
    T.look = (p, seen) => {
      const sn = Math.sin(p.hd), cs = Math.cos(p.hd), qe = p.e + sn*F0, qn = p.n + cs*F0, ds = sLast == null ? 0 : Math.max(0, Math.min(5, p.s - sLast)), dh = hLast == null ? 0 : Math.abs(Math.atan2(Math.sin(p.hd - hLast), Math.cos(p.hd - hLast))); sLast = p.s; hLast = p.hd;
      const m = place(p, seen, sn, cs, qe, qn, ds, dh);
      // what is seen now is there to be found again later
      if (!T.wait() && p.s - sNoted > 3 && dh < 0.03*ds + 0.02){ sNoted = p.s; const e = p.e + (m ? m.de : 0), n = p.n + (m ? m.dn : 0); WAY.push([e, n, sn, cs, p.s]); put(WG, e, n, WAY.length-1); for (const l of seen){ let id = ids.get(l.id); if (id == null || l.id == null) ids.set(l.id, id = nl++); const x = e + sn*F0 + cs*l.r, y = n + cs*F0 - sn*l.r; P.push([x, y, sn, cs, l.k, id, l.k === 3 || l.k === 4 ? (l.r > 0 ? -1 : 1) : 0, p.s]); put(G, x, y, P.length-1); } }
      return m; };
    function place(p, seen, sn, cs, qe, qn, ds, dh){
      const q = Math.min(12, 0.0025*ds); Pee = Math.min(12, Pee + q); Pnn = Math.min(12, Pnn + q);   // GPS wanders
      const w = way(p.e, p.n, p.s, 18), c0 = w ? w[2]*sn + w[3]*cs : 0; if (!(c0 < -0.9 || c0 > 0.9 && Math.hypot(w[0]-p.e, w[1]-p.n) < 14)){ if (T.known){ T.away = (T.away||0) + ds; if (T.away > 25) lose(); } return null; }
      T.away = 0; if (!T.known){ T.known = true; T.from = p.s; T.tried = T.len = 0; T.peak = 9; } T.tried += ds;
      const keep = Math.exp(-ds/150 - dh*2.5); for (let i=0;i<N;i++) A[i] *= keep; T.len *= keep;
      // the map's lines where they cross the line F0 ahead of the car
      const X = new Map(), a0 = Math.floor(qe/C), b0 = Math.floor(qn/C); for (let x=-1;x<=1;x++) for (let y=-1;y<=1;y++) for (const i of G.get(key(a0+x, b0+y)) || []){ const q = P[i]; if (q[7] > p.s - AGO) continue; const de = q[0]-qe, dn = q[1]-qn, al = de*sn + dn*cs; if (al > 5 || al < -5) continue; const c = q[2]*sn + q[3]*cs; if (c < 0.94 && c > -0.94) continue; const ac = de*cs - dn*sn; if (ac > 17 || ac < -17) continue;
        const o = X.get(q[5]); if (o && Math.abs(o.al) <= Math.abs(al)) continue; X.set(q[5], {al, x: ac - al*(q[2]*cs - q[3]*sn)/c, k: q[4], side: q[6]*Math.sign(c), opp: c < 0}); }
      if (!X.size || !seen.length || !(ds > 0)) return null;
      const ev = 0.12*ds, M = [...X.values()], x0 = Math.min(...M.map(o => o.x)) + 0.6, x1 = Math.max(...M.map(o => o.x)) - 0.6; T.len += ds; Y.fill(0);
      for (const l of seen){ B.fill(0); const road = l.r > 0 ? -1 : 1;   // (a curb on my right has the road on its left)
        for (const o of M){ let g = LIKE[l.k][o.k]; if (!g || (l.k === 3 || l.k === 4) && o.side && o.side !== road) continue; if (l.k === 2 && o.k === 2 && o.opp) g = 0.3;   /* one single yellow line, seen from both directions: rather the two sides of a median */
          const c = Math.round((o.x - l.r)/STEP) + MID; for (let j=-8;j<=8;j++){ const i = c + j; if (i < 0 || i >= N) continue; const v = g*BUMP[j < 0 ? -j : j]; if (g > 0 ? v > B[i] : B[i] <= 0 && v < B[i]) B[i] = v; } }
        // paint seen now, in the middle of the map's lines, where the map has none: speaks against that place
        if (l.k < 3 || l.k === 5){ const i0 = Math.max(0, Math.ceil((x0 - l.r)/STEP) + MID), i1 = Math.min(N-1, Math.floor((x1 - l.r)/STEP) + MID); for (let i=i0;i<=i1;i++) if (!B[i]) B[i] = -0.3; }
        for (let i=0;i<N;i++) Y[i] += B[i]; }
      for (let i=0;i<N;i++) A[i] += ev*Y[i]; const sd2 = 2*(across(sn, cs) + 0.1);
      let bi = 0, bv = -1e9; for (let i=0;i<N;i++){ const d = (i - MID)*STEP, v = A[i] - d*d/sd2; if (v > bv){ bv = v; bi = i; } }
      let sv = -1e9; for (let i=0;i<N;i++) if (Math.abs(i - bi) > 7){ const d = (i - MID)*STEP, v = A[i] - d*d/sd2; if (v > sv) sv = v; }
      const d = (bi - MID)*STEP, sure = bv - sv; T.sure = sure; T.peak = A[bi];
      if (T.len > 25 && sure > (T.on ? 6 : 4.5) && A[bi] > 3 && (!T.on || Math.abs(d) > 0.9)){
        const first = !T.on; T.on = true; if (!first){ Pee += 4; Pnn += 4; } const k = bi - MID, Z = new Float32Array(N); for (let i=0;i<N;i++) if (A[i+k] !== undefined) Z[i] = A[i+k]; A = Z; T.jumps++; return {...learn(d, sn, cs, 0.02), jump: true, first}; }
      if (!T.on) return null;
      // found: kept on the old lines, look by look
      let mi = -1, mv = 0.6; for (let i=MID-12;i<=MID+12;i++){ const v = Y[i] - ((i - MID)*STEP)**2*0.8; if (v > mv){ mv = v; mi = i; } } if (mi < 0) return null;
      let a = 0, b = 0; for (let i=mi-2;i<=mi+2;i++) if (Y[i] > 0){ a += Y[i]*(i - MID)*STEP; b += Y[i]; } return b ? {...learn(a/b, sn, cs, 0.12), jump: false} : null; }
    // a street that is on the map, but not known yet where on it: nothing should be put on the map now
    T.wait = () => T.known && !T.on && T.tried < (T.peak > 1.5 ? 150 : 60);
    return T; }
  return {make, kindOf, F0};
})();

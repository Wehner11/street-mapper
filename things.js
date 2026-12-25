// Where a sign or a traffic light stands, how high it hangs and how big it is: worked out from all looks at it together.
//
// One look gives a good direction (left/right and up/down) and a rough size. Looks from different places along the road
// tie the rest down: a thing beside the road slides outwards as the car gets closer, a thing above it slides up, and both
// grow. What such things usually measure helps while there are only a few looks, and matters less with every new one.
//
// A look: {e, n: where the camera was, ch: its height, az: direction (radians from north, clockwise), te: slope up to the
//          middle of the thing, la: log of its width as an angle, sa: how rough that width is, px: its width in pixels}
// A thing: {e, n, up: height of its middle above the road, lw: log of its width in metres}
var THINGS = (() => {
  const D = Math.PI/180, wrap = a => Math.atan2(Math.sin(a), Math.cos(a)), T = {};
  // Known beforehand: the width of the box (m; dw: its spread as a share) and the height of its middle (m, with its spread).
  // For a signal the longer side of the housing counts, whichever way it hangs.
  T.KNOWN = {
    tlight:     {w: 1.05, dw: 0.20, up: 5.3, dup: 0.8},
    stop:       {w: 0.78, dw: 0.12, up: 2.5, dup: 0.45},
    regulatory: {w: 0.68, dw: 0.30, up: 2.5, dup: 0.7},
    warning:    {w: 0.95, dw: 0.25, up: 2.5, dup: 0.7},
    guide:      {w: 2.6,  dw: 0.60, up: 4.5, dup: 2.2},
    info:       {w: 1.2,  dw: 0.50, up: 3.0, dup: 1.5},
    sign:       {w: 0.75, dw: 0.45, up: 2.7, dup: 1.0},
    // things on the ground: the look points at their foot (up: how far the ground there may lie above or below the road)
    pole:       {w: 0.30, dw: 0.90, up: 0.05, dup: 0.35, foot: true},
    tree:       {w: 4.0,  dw: 0.80, up: 0.1,  dup: 0.6,  foot: true},
    hydrant:    {w: 0.35, dw: 0.25, up: 0.05, dup: 0.3,  foot: true},
    meter:      {w: 0.25, dw: 0.25, up: 0.05, dup: 0.3,  foot: true},
    bench:      {w: 1.5,  dw: 0.35, up: 0.05, dup: 0.3,  foot: true},
    planter:    {w: 0.6,  dw: 0.50, up: 0.05, dup: 0.4,  foot: true},
  };
  const known = k => typeof k === 'object' && k ? k : T.KNOWN[k] || T.KNOWN.sign;   // a kind, or the numbers for one particular sign
  // How well one look measures: the direction the car points is known to about 0.35 degrees, the tilt to 0.3.
  const S_AZ = 0.35*D, S_TE = 0.30*D, OFF_AZ = 0.25*D, OFF_TE = 0.25*D;

  // Solve A x = b for a small symmetric matrix (A is destroyed); with inv, also gives the inverse.
  function solve(A, b, n, inv){
    const L = new Float64Array(n*n);
    for (let i=0;i<n;i++) for (let j=0;j<=i;j++){ let s = A[i*n+j]; for (let k=0;k<j;k++) s -= L[i*n+k]*L[j*n+k]; L[i*n+j] = i === j ? Math.sqrt(Math.max(1e-12, s)) : s/L[j*n+j]; }
    const back = v => { const y = Float64Array.from(v); for (let i=0;i<n;i++){ for (let k=0;k<i;k++) y[i] -= L[i*n+k]*y[k]; y[i] /= L[i*n+i]; } for (let i=n-1;i>=0;i--){ for (let k=i+1;k<n;k++) y[i] -= L[k*n+i]*y[k]; y[i] /= L[i*n+i]; } return y; };
    const x = back(b); if (inv) for (let j=0;j<n;j++){ const u = new Float64Array(n); u[j] = 1; const c = back(u); for (let i=0;i<n;i++) inv[i*n+j] = c[i]; }
    return x;
  }
  // The distance one look speaks for, from its size and from its height together (log scale).
  function guess(r, K){
    let s = Math.log(K.w) - r.la, w = 1/(K.dw**2 + r.sa**2); const h = K.up - r.ch;
    const down = K.foot && r.te < -0.012 && h < -0.4;
    if (down || r.te > 0.012 && h > 0.4){ const q = Math.log(h/r.te), d = (K.dup/h)**2 + (Math.hypot(S_TE*1.4, r.q||0)/r.te)**2; s = (s*w + q/d)/(w + 1/d); w += 1/d; }
    return {d: Math.max(3, Math.min(180, Math.exp(s))), sd: Math.sqrt(1/w)};
  }
  // Unknowns: e, n, up, log width, and two small errors all looks share (the aim and the tilt of the phone in its mount).
  // from: an older answer for the same thing, e.g. from a saved map: {e, n, up, lw, s: how far off it may be (m)}
  T.fit = (R, kind, start, from) => {
    const K = known(kind), n = 6, X = new Float64Array(n), W1 = R.map(() => 1);
    if (start){ X[0] = start.e; X[1] = start.n; X[2] = start.up; X[3] = start.lw; }
    else { let b = R[0]; for (const r of R) if (r.px > b.px) b = r; const g = guess(b, K); X[0] = b.e + Math.sin(b.az)*g.d; X[1] = b.n + Math.cos(b.az)*g.d; X[2] = K.foot ? K.up : Math.max(0.6, b.ch + b.te*g.d); X[3] = b.la + Math.log(g.d); }
    const C = new Float64Array(n*n); let lam = 1e-3, cost = Infinity, best = Float64Array.from(X), chi = 0;
    const share = Math.max(1, R.length/5);   // sizes are all judged by the same rule, so ten looks do not make the size ten times surer
    for (let it=0; it<14; it++){
      const A = new Float64Array(n*n), b = new Float64Array(n); let c = 0;
      const add = (J, res, s, w = 1) => { const q = w/(s*s); for (let i=0;i<n;i++) if (J[i]){ b[i] += J[i]*res*q; for (let j=0;j<=i;j++) if (J[j]) A[i*n+j] += J[i]*J[j]*q; } c += res*res*q; };
      R.forEach((r, i) => {
        const dE = X[0] - r.e, dN = X[1] - r.n, D2 = Math.max(1, dE*dE + dN*dN), d = Math.sqrt(D2), h = X[2] - r.ch;
        const a = wrap(r.az - Math.atan2(dE, dN) - X[4]), t = r.te - h/d - X[5], l = r.la - (X[3] - Math.log(d)), sz = r.q || 0.7/1478;
        const sA = Math.hypot(S_AZ, sz), sT = Math.hypot(S_TE, sz);
        const z = Math.sqrt((a/sA)**2 + (t/sT)**2 + (l/r.sa)**2/share)/1.7; W1[i] = z > 1.6 ? (1.6/z)**1.5 : 1;   // a look that does not fit counts less
        add([dN/D2, -dE/D2, 0, 0, 1, 0], a, sA, W1[i]);
        add([-h*dE/(D2*d), -h*dN/(D2*d), 1/d, 0, 0, 1], t, sT, W1[i]);
        add([-dE/D2, -dN/D2, 0, 1, 0, 0], l, r.sa, W1[i]/share);
      });
      add([0, 0, 1, 0, 0, 0], K.up - X[2], K.dup); add([0, 0, 0, 1, 0, 0], Math.log(K.w) - X[3], K.dw);
      add([0, 0, 0, 0, 1, 0], -X[4], OFF_AZ); add([0, 0, 0, 0, 0, 1], -X[5], OFF_TE);
      if (from){ const s = from.s || 1.5; add([1, 0, 0, 0, 0, 0], from.e - X[0], s); add([0, 1, 0, 0, 0, 0], from.n - X[1], s); if (from.up) add([0, 0, 1, 0, 0, 0], from.up - X[2], 0.5); if (from.lw != null) add([0, 0, 0, 1, 0, 0], from.lw - X[3], 0.15); }
      if (c <= cost + 1e-9){ const done = cost - c < 1e-4*(1 + c); cost = c; best = Float64Array.from(X); lam = Math.max(1e-6, lam*0.3); if (done && it > 2){ solve(Float64Array.from(A), b, n, C); break; } }
      else { X.set(best); lam *= 8; if (lam > 1e6) break; continue; }
      solve(Float64Array.from(A), b, n, C); for (let i=0;i<n;i++) A[i*n+i] *= 1 + lam;
      const x = solve(A, b, n), far = Math.hypot(x[0], x[1]), k = far > 25 ? 25/far : 1; for (let i=0;i<n;i++) X[i] += x[i]*k; X[2] = Math.max(K.foot ? -2 : 0.2, Math.min(12, X[2]));
    }
    // how well the looks agree: 1 = as well as they can be expected to
    { let s = 0; for (const r of R){ const p = predict(best, r), q = (r.q||0)**2; s += Math.min(25, (wrap(r.az - p.az))**2/(S_AZ**2 + q) + (r.te - p.te)**2/(S_TE**2 + q) + ((r.la - p.la)/r.sa)**2); } chi = Math.sqrt(s/(3*R.length)); }
    const a = C[0], q = C[n], d = C[n+1];
    return {e: best[0], n: best[1], up: best[2], lw: best[3], daz: best[4], dte: best[5], C, chi, err: Math.sqrt(Math.max(0, (a + d)/2 + Math.sqrt(((a - d)/2)**2 + q*q)))};
  };
  // Where a thing should be in the next picture.
  const predict = (X, r) => { const dE = X[0] - r.e, dN = X[1] - r.n, d = Math.max(1, Math.hypot(dE, dN)); return {az: Math.atan2(dE, dN) + (X[4]||0), te: (X[2] - r.ch)/d + (X[5]||0), la: X[3] - Math.log(d), d}; };
  T.predict = (F, r) => predict([F.e, F.n, F.up, F.lw, F.daz, F.dte], r);
  // How badly a look disagrees with a thing (0 = perfectly the same; above ~12 it is something else).
  T.differ = (F, r) => {
    const p = T.predict(F, r), n = 6; if (p.d > 220 || Math.cos(r.az - p.az) < 0.5) return 1e9;
    const dE = F.e - r.e, dN = F.n - r.n, d = p.d, D2 = d*d, h = F.up - r.ch, J = [[dN/D2, -dE/D2, 0, 0, 1, 0], [-h*dE/(D2*d), -h*dN/(D2*d), 1/d, 0, 0, 1], [-dE/D2, -dN/D2, 0, 1, 0, 0]];
    const v = [wrap(r.az - p.az), r.te - p.te, r.la - p.la], S = new Float64Array(9), q = (r.q||0)**2, floor = [(0.55*D)**2 + (0.8/d)**2*0.16 + q, (0.45*D)**2 + q, 0.18**2 + r.sa**2];
    for (let i=0;i<3;i++) for (let j=0;j<3;j++){ let s = 0; if (F.C) for (let a=0;a<n;a++) if (J[i][a]) for (let b=0;b<n;b++) if (J[j][b]) s += J[i][a]*F.C[a*n+b]*J[j][b]; S[i*3+j] = s + (i === j ? floor[i] : 0); }
    const x = solve(S, v, 3); return v[0]*x[0] + v[1]*x[1] + v[2]*x[2];
  };
  // Which look belongs to which thing: looks and things from one photo, the surest pairs first; each used once.
  // may(i, j): false when look i cannot be thing j. Returns for each look the number of its thing, or -1.
  T.match = (looks, things, may, limit = 13) => {
    const P = [], out = looks.map(() => -1), used = new Set();
    looks.forEach((r, i) => things.forEach((F, j) => { if (may && !may(i, j)) return; const c = T.differ(F, r); if (c < limit) P.push([c, i, j]); }));
    P.sort((a, b) => a[0] - b[0]); for (const [, i, j] of P) if (out[i] < 0 && !used.has(j)){ out[i] = j; used.add(j); }
    return out;
  };
  // Keep the looks that say most: spread out over the distance, the sharp ones first. Standing still adds nothing new.
  T.keep = (R, r, max = 16) => {
    const same = R.findIndex(q => Math.hypot(q.e - r.e, q.n - r.n) < 1.2); if (same >= 0){ if (r.px >= R[same].px) R[same] = r; return; }
    R.push(r); if (R.length <= max) return;
    let k = 1, g = 1e9; for (let i=1;i<R.length-1;i++){ const d = Math.hypot(R[i+1].e - R[i-1].e, R[i+1].n - R[i-1].n)/Math.max(8, R[i].px); if (d < g){ g = d; k = i; } } R.splice(k, 1);
  };
  T.look = (o) => ({e: o.e, n: o.n, ch: o.ch, az: o.az, te: o.te, la: Math.log(Math.max(1e-4, o.aw)), sa: Math.hypot(0.10, 1.6/Math.max(3, o.px)), px: o.px});
  // A look at something that stands on the ground, in a coarse picture. te: slope down to its foot; q: how coarse the picture is (as an angle);
  // tt: slope up to its top, when that was in the picture; far: how far off the flat road says it is
  T.foot = (o) => ({e: o.e, n: o.n, ch: o.ch, az: o.az, te: o.te, la: Math.log(Math.max(1e-4, o.aw)), sa: o.sa || 0.8, px: o.px, q: o.q, tt: o.tt, far: o.far});
  return T;
})();
if (typeof module !== 'undefined') module.exports = THINGS;

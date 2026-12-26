// The road as one thing, instead of loose lines.
//
// All lane lines of a road run side by side: they share every bend, and each keeps its own distance from the middle. So
// the tracker carries one road (which way it runs under the car, how it bends over the next 60 m), where the car is across
// it, and for every painted line one number: its distance d. Every look of the lane model is laid over that picture; the
// points that fit a line pull on the road, the car and the line together. That finds lines two or three lanes over, holds
// in bends and lane changes, keeps lines parallel and smooth, and tells real lines (same d, look after look) from chance.
//
// Road frame: s = metres driven, d = metres right of where the car first saw the road. Car frame: f ahead, r to the right.
// Pure arithmetic, no page or picture needed: tests/live/road.js runs it on a whole drive in a second.
const ROAD = (() => {
  const G = 8, NK = 9, F0 = 3.5, FMAX = 62, FAR0 = 28, wrap = a => Math.atan2(Math.sin(a), Math.cos(a)), clamp = (v, a, b) => v < a ? a : v > b ? b : v;
  const mid = a => { const s = a.slice().sort((x, y) => x-y); return s[s.length>>1]; };

  // ---- points of paint in the lane model's three maps (left line of my lane, right line, others), with sub-cell accuracy ----
  // Steep lines are read row by row, flat ones (far to the side) column by column: each where its edge is sharp.
  function points(E, maps = 3){
    const M = E.maps, c = E.crop, sx = c.w/160, sy = c.h/80, out = [];
    for (let ch=0; ch<maps; ch++){ const o = ch*12800;
      for (let y=1; y<79; y++) for (let x=1; x<159; x++){ const i = o + y*160 + x, m = M[i]; if (m < 90) continue;
        const l = M[i-1], r = M[i+1], u = M[i-160], d = M[i+160];
        if (m >= l && m > r){ let a = x, b = x; while (a > 0 && x - a < 5 && M[o + y*160 + a-1] >= m*0.4) a--; while (b < 159 && b - x < 5 && M[o + y*160 + b+1] >= m*0.4) b++;
          if (b - a <= 4){ let s = 0, t = 0; for (let k=a;k<=b;k++){ s += M[o + y*160 + k]; t += M[o + y*160 + k]*(k + 0.5); } out.push([c.x + t/s*sx, c.y + (y + 0.5)*sy, m, ch, 0]); } }
        if (m >= u && m > d){ let a = y, b = y; while (a > 0 && y - a < 5 && M[o + (a-1)*160 + x] >= m*0.4) a--; while (b < 79 && b - y < 5 && M[o + (b+1)*160 + x] >= m*0.4) b++;
          if (b - a <= 3){ let s = 0, t = 0; for (let k=a;k<=b;k++){ s += M[o + k*160 + x]; t += M[o + k*160 + x]*(k + 0.5); } out.push([c.x + (x + 0.5)*sx, c.y + t/s*sy, m, ch, 1]); } } } }
    return out; }

  // Is the paint at this place of the picture clearly yellow (1), clearly white (-1), or can it not be told (0)? Against the road just beside it, so lamps and shade do not matter
  function tint(E, u, v, flat){ const px = E.px; if (!px) return 0; const st = E.stride || 4, W = E.pw || 640, H = E.ph || 320, c = E.crop, x = Math.floor((u - c.x)*W/c.w), y = Math.floor((v - c.y)*H/c.h), dx = flat ? 0 : 1, dy = flat ? 1 : 0, far = flat ? 4 : 5; if (x < 6 || y < 5 || x > W - 7 || y > H - 6) return 0;
    let ym = -1e9, lm = -1e9; for (let k=-1;k<=1;k++){ const o = ((y + k*dy)*W + x + k*dx)*st, r = px[o], g = px[o+1], b = px[o+2]; ym = Math.max(ym, (r + g)/2 - b); lm = Math.max(lm, r*0.4 + g*0.5 + b*0.1); }
    let ys = 0, ls = 0; for (const k of [-far, far]){ const o = ((y + k*dy)*W + x + k*dx)*st, r = px[o], g = px[o+1], b = px[o+2]; ys += ((r + g)/2 - b)/2; ls += (r*0.4 + g*0.5 + b*0.1)/2; }
    const q = (ym - ys)/(lm + 20), l = (lm - ls)/(ls + 14); return q > 0.12 ? 1 : l > 0.12 && q < 0.045 ? -1 : 0; }

  // picture -> road (car frame), same formulas as vision.js. tilt.vc: how the road curves up (+, the bottom of a dip) or down (-, the top of a hill)
  // ahead, 1/m: f metres on it lies vc f²/2 higher than a flat road would, so what is painted there shows up farther out, or closer in
  function lens(cam, tilt){ const vc = tilt.vc || 0; const cr = Math.cos(tilt.roll), sr = Math.sin(tilt.roll), c = Math.cos(tilt.pitch), s = Math.sin(tilt.pitch), cy = Math.cos(tilt.yaw||0), sy = Math.sin(tilt.yaw||0), k1 = cam.k1||0, cx = cam.vw/2, cv = cam.vh/2, h = tilt.h;
    return {ground(u, v){ let x = (u-cx)/cam.f, y = (v-cv)/cam.f; if (k1){ const m = 1 + k1*(x*x + y*y); x *= m; y *= m; } const X = x*cr - y*sr, Y = x*sr + y*cr, dn = Y*c + s; if (dn < 0.012) return null; const t = h/dn, fc = c - Y*s, F = (fc*cy + X*sy)*t, R = (X*cy - fc*sy)*t; if (!vc) return [F, R]; let k = 1; for (let i=0;i<4;i++) k = clamp(1 - vc*F*F*k*k/(2*h), 0.5, 1.6); return [F*k, R*k]; },
      picture(f, r){ const F = f*cy - r*sy, R = r*cy + f*sy, hz = h - vc*f*f/2, zc = F*c + hz*s, yc = -F*s + hz*c; if (zc < 0.3) return null; let x = R/zc, y = yc/zc; let X = x*cr + y*sr, Y = -x*sr + y*cr; if (k1){ const a0 = X, b0 = Y; for (let i=0;i<5;i++){ const m = 1 + k1*(X*X + Y*Y); X = a0/m; Y = b0/m; } } return [cx + X*cam.f, cv + Y*cam.f]; }}; }

  function solve(A, b, n){   // symmetric, positive definite (Cholesky); A is destroyed. Returns x and keeps the factor in A
    for (let j=0;j<n;j++){ let s = A[j*n+j]; const least = 1e-13*s; for (let k=0;k<j;k++) s -= A[j*n+k]**2; if (!(s > least)) return null; const q = Math.sqrt(s); A[j*n+j] = q; for (let i=j+1;i<n;i++){ let t = A[i*n+j]; for (let k=0;k<j;k++) t -= A[i*n+k]*A[j*n+k]; A[i*n+j] = t/q; } }
    const x = Float64Array.from(b); for (let i=0;i<n;i++){ let t = x[i]; for (let k=0;k<i;k++) t -= A[i*n+k]*x[k]; x[i] = t/A[i*n+i]; } for (let i=n-1;i>=0;i--){ let t = x[i]; for (let k=i+1;k<n;k++) t -= A[k*n+i]*x[k]; x[i] = t/A[i*n+i]; } return x; }
  function inverse(P, n){ const A = Float64Array.from(P), I = new Float64Array(n*n), L = solve(A, new Float64Array(n), n); if (!L) return null; for (let c=0;c<n;c++){ const x = new Float64Array(n); x[c] = 1; for (let i=c;i<n;i++){ let t = x[i]; for (let k=c;k<i;k++) t -= A[i*n+k]*x[k]; x[i] = t/A[i*n+i]; } for (let i=n-1;i>=0;i--){ let t = x[i]; for (let k=i+1;k<n;k++) t -= A[k*n+i]*x[k]; x[i] = t/A[i*n+i]; } for (let i=0;i<n;i++) I[i*n+c] = x[i]; } return I; }

  function make(){
    let sLook = -9, sFit = 0, tLook = 0, hr = 0, hUse = 0, N = 0, X = null, P = null, s = 0, k0 = 0, lines = [], nextId = 1, looks = 0, lost = 0, odd = 0, leg = 1, lastU = null, sWell = 0, good = 0, sAgree = 0, swung = 0;
    // state: X = [x, psi, K bends at s = (k0 + i)*G ..., aim error, how the road curves up or down, d of each line]; P its covariance
    const KW = new Float64Array((FMAX+9)*NK), JI = new Int32Array(NK+8), JV = new Float64Array(NK+8);
    const IA = 2 + NK, IV = 3 + NK, H = 4 + NK, at = (i, j) => P[i*N + j];
    // the camera's aim (how far it points left or right of where the car goes), as the road itself teaches it: a car that keeps
    // its lane goes where the lines go. (Its lean cannot be told this way: on a straight road it looks like another lane width.)
    let aim = null, aimSd = 0.12;
    const T = {get s(){ return s; }, get lines(){ return lines; }, get x(){ return X ? X[0] : 0; }, get psi(){ return X ? X[1] : 0; }, get looks(){ return looks; }, get leg(){ return leg; }, get heading(){ return hr + (X ? X[1] : 0); }, get vc(){ return X ? X[IV] : 0; }, get vcSd(){ return X ? Math.sqrt(P[IV*N+IV]) : 1; }};
    T.farSd = 0.5; T.odd = 0.12; T.watch = true;
    // Curbs, gutters and the edges of sidewalks run along the road like the lines do: they guide the tracker too (L.edge), which is all there is on a street without paint. They are not lines of the map.
    T.useEdges = true;
    // Yellow paint does not belong to a white line, nor the other way round. hueOf(L): what is known about a line's colour (1 yellow, -1 white, 0 not sure)
    T.tints = true; const hueOf = L => !L.kind || L.paint !== 1 ? 0 : L.yellow && L.kind.y > 0.13 ? 1 : !L.yellow && L.kind.y < 0.06 ? -1 : 0;
    // Hills: a road that curves up or down is felt (v² times the curvature), so fast roads curve gently. How much is usual at this speed (1/m)
    // Bends: the same sideways. A street at 20 mph turns within 60 m, a highway hardly at all. bendSd: how much the bend may change from one knot (8 m) to the next
    T.bends = 1; const bendSd = () => T.bends ? Math.max(0.0012, Math.min(0.006, 0.5/Math.max(4, vAvg ?? 14)**2)) : 0.0022;
    T.hills = 1; let flat = false; const hillSd = () => T.hills ? T.hills*(flat ? 0.02 : 1)*Math.min(8e-4, 0.13/Math.max(4, vAvg ?? 14)**2) : 1e-9;
    T.reset = () => { for (const L of lines) takeBack(L, true); if (X) hr += X[1]; X = null; P = null; lines = []; looks = 0; lost = 0; odd = 0; good = 0; leg++; for (const M of [RIM.l, RIM.r, edges.l, edges.r]) M.clear(); rimNow = []; };
    // The aim it began with was wrong: once more from the start with this one. Whatever was drawn since then lies askew and is taken back.
    T.restart = yaw => { const b = lines.filter(L => !L.edge && L.shown).map(L => leg*1000 + L.id); T.reset(); for (const id of b) if (!back.includes(id)) back.push(id); aim = yaw; aimSd = 0.03; };
    function begin(){ N = H; X = new Float64Array(N); P = new Float64Array(N*N); k0 = Math.floor(s/G); P[0] = 0.02**2; P[N+1] = 0.06**2; const bs = bendSd(); let v = (2.7*bs)**2;   // where it starts is zero by definition
      for (let i=0;i<NK;i++) for (let j=0;j<NK;j++) P[(2+i)*N + 2+j] = v + Math.min(i, j)*bs**2; const va = Math.min(0.12, aimSd + 0.01)**2; P[N+1] = 0.035**2 + va; P[IA*N+IA] = va; P[N+IA] = P[IA*N+1] = -va; P[IV*N+IV] = hillSd()**2; lines = []; looks = 0; }
    function resize(keep, add){   // keep: which entries stay; add: variances of new entries at the end
      const n = keep.length + add.length, Q = new Float64Array(n*n), Y = new Float64Array(n); keep.forEach((a, i) => { Y[i] = X[a]; keep.forEach((b, j) => { Q[i*n+j] = P[a*N+b]; }); }); add.forEach(([v, val], i) => { const q = keep.length + i; Q[q*n+q] = v; Y[q] = val; }); X = Y; P = Q; N = n; }

    // the bend at distance u ahead of the car, and its share per knot
    const knot = u => { const q = (s + u)/G - k0, i = clamp(Math.floor(q), 0, NK-2); return [i, clamp(q - i, 0, 1)]; };
    // the car drove ds metres and turned dth (radians, right positive; null: not measured), sdTurn: how far off that turn may be
    let vAvg = null, vT = 0; const rimKind = new Map();   // the usual speed of the last ten seconds or so
    T.move = (ds, dth, dt = 0.1, sdTurn = 0) => { if (dt > 0 && dt < 5){ const k = 1 - Math.exp(-dt/10); vT += dt; vAvg = vAvg == null ? ds/dt : vAvg + (ds/dt - vAvg)*Math.max(k, dt/Math.max(vT, dt)); } if (!X){ s += ds; return; } const n = N; let bend = 0; const w = new Float64Array(NK), m = Math.max(1, Math.ceil(ds/2)); for (let q=0;q<m;q++){ const [i, a] = knot((q + 0.5)*ds/m); w[i] += (1-a)*ds/m; w[i+1] += a*ds/m; } for (let i=0;i<NK;i++) bend += w[i]*X[2+i];
      const free = dth == null, turn = free ? bend : dth, p0 = X[1], p1 = p0 + turn - bend;
      X[0] += Math.sin((p0 + p1)/2 + X[IA])*ds; X[1] = p1; s += ds; hr += bend; swung += free ? 0.16 : Math.abs(turn - bend);
      // covariance: F = identity but x <- x + ds psi, psi <- psi - w.K
      const F = new Float64Array(n*n); for (let i=0;i<n;i++) F[i*n+i] = 1; F[1] = ds; F[IA] = ds; const rho = Math.exp(-ds/90); F[IV*n+IV] = rho; X[IV] *= rho; if (!free) for (let i=0;i<NK;i++) F[n+2+i] = -w[i];
      const A = new Float64Array(n*n); for (let i=0;i<n;i++) for (let k=0;k<n;k++){ const f = F[i*n+k]; if (f) for (let j=0;j<n;j++) A[i*n+j] += f*P[k*n+j]; } const Q = new Float64Array(n*n); for (let i=0;i<n;i++) for (let k=0;k<n;k++){ const f = F[i*n+k]; if (f) for (let j=0;j<n;j++) Q[j*n+i] += A[j*n+k]*f; } P = Q;
      const qt = (free ? (0.12*dt)**2 : (0.0008**2)*(1 + ds*0.3) + (0.02*dth)**2) + sdTurn**2; P[0] += (0.012*ds)**2 + 1e-6 + qt*ds*ds/3; P[1] += qt*ds/2; P[n] += qt*ds/2; P[n+1] += qt; /* the mount creeps; a sharp turn the road does not explain may be the phone being turned */ { const odd = free ? 0 : Math.max(0, Math.abs(dth - bend) - 0.012 - 0.004*ds); P[IA*n+IA] += (0.0004**2)*ds + (0.5*odd)**2; } for (let i=0;i<NK;i++) P[(2+i)*n+2+i] += 1e-10*ds; P[IV*n+IV] += hillSd()**2*(1 - rho*rho); for (let i=H;i<n;i++) P[i*n+i] += (0.012**2)*ds;
      // knots behind the car go, new ones appear ahead
      while (Math.floor(s/G) > k0){ k0++; const last = 2 + NK - 1; const keep = [0, 1]; for (let i=1;i<NK;i++) keep.push(2+i); const tail = []; for (let i=H;i<N;i++) tail.push(i); const val = X[last], v = P[last*N+last], cov = Float64Array.from({length: N}, (_, j) => P[last*N+j]);
        const order = [...keep, last, IA, IV, ...tail], M = order.length, Y = new Float64Array(M), Q2 = new Float64Array(M*M); order.forEach((a, i) => { Y[i] = X[a]; order.forEach((b, j) => { Q2[i*M+j] = P[a*N+b]; }); }); X = Y; P = Q2; N = M; P[last*N+last] += bendSd()**2; }
      if (Math.abs(X[1]) > 0.5){ T.reset(); }   // turned off this road
    };

    // the middle of the road ahead in the car frame, every metre: f, r, direction
    function shape(Y = X, sNow = s){ const n = FMAX + 9, f = new Float64Array(n), r = new Float64Array(n), h = new Float64Array(n), sn = new Float64Array(n), cs = new Float64Array(n); let a = -Y[1], F = -Y[0]*Math.sin(Y[1]), R = -Y[0]*Math.cos(Y[1]); for (let i=0;i<n;i++){ f[i] = F; r[i] = R; h[i] = a; sn[i] = Math.sin(a); cs[i] = Math.cos(a); const q = (sNow + i + 0.5)/G - k0, j = clamp(Math.floor(q), 0, NK-2), t = clamp(q - j, 0, 1), k = Y[2+j]*(1-t) + Y[3+j]*t, m = a + k/2; F += Math.cos(m); R += Math.sin(m); a += k; } return {f, r, h, sn, cs, n}; }
    // where the line at distance d is, f metres ahead: sideways r, slope, metres along the road (in LA, so nothing is allocated)
    const LA = {r: 0, m: 0, u: 0};
    function lineIn(S, d, f){ const {f: Sf, r: Sr, sn, cs, n} = S; let i = f < 0 ? 0 : f > n-2 ? n-2 : f | 0, a = Sf[i] - d*sn[i], b = Sf[i+1] - d*sn[i+1]; while (i < n-2 && b < f){ i++; a = b; b = Sf[i+1] - d*sn[i+1]; } while (i > 0 && a > f){ i--; b = a; a = Sf[i] - d*sn[i]; }
      const w = (b - a) || 1, t = (f - a)/w, ra = Sr[i] + d*cs[i], rb = Sr[i+1] + d*cs[i+1]; LA.r = ra + (rb - ra)*t; LA.m = (rb - ra)/w; LA.u = i + t; return LA; }
    const lineAt = (S, d, f) => { lineIn(S, d, f); return [LA.r, LA.m, LA.u]; };
    T.shape = shape; T.lineAt = lineAt;

    // One look of the lane model, taken at this very state (move() first). tilt: {pitch, roll, yaw, h}. Returns what it saw.
    T.look = (E, cam, raw, opt = {}) => {
      flat = !!opt.flat;   // (without the tilt sensor a hill and a nodding car look the same)
      tLook = opt.t||0; if (X && looks > 3 && s - sLook < 0.15){ for (const L of lines) if (L.now) L.lastT = tLook; return null; }   // standing still: the same picture again teaches nothing new
      if (E.maps.length >= 7*12800) opt = {...opt, hide: carAt(E)};   // the lane model itself sees the cars, far sharper than the scene AI's mask
      sLook = s; if (aim != null && (!X && aimSd > 0.05 || !(Math.abs(aim) < 0.38))){ aim = null; aimSd = 0.12; if (X) T.reset(); } if (aim == null){ aim = raw.yaw || 0; if (opt.aimSd && !X) aimSd = opt.aimSd; } else if (opt.aimSd) toldAim(raw.yaw || 0, opt.aimSd); let tilt = T.better(raw); if (X && hUse && Math.abs(tilt.h/hUse - 1) > 0.0005) rescale(tilt.h/hUse); hUse = tilt.h; tilt.vc = X ? X[IV] : 0; T.used = tilt; const vc0 = tilt.vc;   // (the points are laid on the road as it was last thought to rise or fall; the fit finds how that changes)
      const g = lens(cam, tilt), sp = opt.px || 2.2, h = tilt.h, ps = opt.pitchSd || 0.0012, found = points(E, E.maps.length >= 4*12800 && T.useEdges ? 4 : 3), pts = [];
      for (const [u, v, m, ch, col] of found){ const q = g.ground(u, v); if (!q || q[0] < F0 || q[0] > FMAX - 4 || Math.abs(q[1]) > 24 || ch === 3 && (q[0] > 45 || Math.abs(q[1]) > 13)) continue; pts.push({f: q[0], r: q[1], u, v, m, ch, col, w: 0, L: null, y: ch < 3 && T.tints ? tint(E, u, v, col) : 0}); }
      T.pts = pts; if (!X) begin(); looks++; lastU = {E, cam, tilt, g};
      if (!lines.length){   // the first look: my own two lines start it off
        for (const ch of [0, 1]){ const own = pts.filter(p => p.ch === ch && p.f < 22); if (own.length < 4) continue; const near = own.sort((a, b) => a.f - b.f).slice(0, Math.max(4, own.length>>1)), d = mid(near.map(p => p.r)) + 0; if (ch ? d < 0.5 || d > 3.8 : d > -0.5 || d < -3.8) continue; addLine(d, 0.4); } }
      if (!lines.length && pts.length > 20) seed(pts, h, cam);
      /* Paint far ahead is not measured point by point: where the lane model misjudges a bend, all of it lies off to the same side (at night, past the reach of the lights, 1 to 2 m at 50 m, look after look). So each look has one unknown for that, growing with the distance: far paint tells roughly where the road goes, near paint decides. */
      const fsd = opt.farSd ?? T.farSd, far = f => f > FAR0 ? ((f - FAR0)/20)**2 : 0; let fq = 0;
      const res = {n: pts.length, used: 0, pitch: 0}; let dp = 0; const Xb = Float64Array.from(X), Pb = Float64Array.from(P), Nb = N; /* The last look did not fit. The car may be somewhere else across the road than thought, or point another way; but no farther than it can have got since all was well, and turned no more than the gyroscope felt. At a stop line, where a crosswalk is about all there is to see, it once was put half a lane aside after rolling 30 cm */ const way = good < 6 ? 1e9 : s - sWell, far0 = good < 6 ? null : [0.15 + 3*Math.sqrt(P[0]) + 0.3*way, 0.03 + 3*Math.sqrt(P[N+1]) + swung]; if (lost && looks > 2){ P[0] += Math.min(0.8, 0.05 + 0.1*way)**2; P[N+1] += Math.min(0.04, 0.01 + swung + 0.005*way)**2; P[IA*N+IA] += Math.min(0.03, 0.01 + swung + 0.005*way)**2; } const lock = res.lock = relock(pts, h, cam, far0), along = Math.min(60, s - sFit)/30/0.05**2; sFit = s;   // along: over a longer way a car goes along its lane, not across it
      // a few rounds: who belongs to whom, then everything is moved to fit (points far off count less and less)
      let prior = inverse(P, N); if (!prior){ T.reset(); return res; } let X0 = Float64Array.from(X), A = null; const start = () => { if (lock){ X[0] += lock[0]; X[1] += lock[1]; } }; start();
      // how far a line ahead moves sideways for a unit of bend at each knot, metre by metre
      for (let k=0;k<NK;k++){ let a = 0, w = 0; KW[k] = 0; for (let i=0;i<FMAX+8;i++){ const q = (s + i + 0.5)/G - k0, j = clamp(Math.floor(q), 0, NK-2), t = clamp(q - j, 0, 1), v = k === j ? 1-t : k === j+1 ? t : 0; w += a + v/2; a += v; KW[(i+1)*NK+k] = w; } }
      // of a double line the model follows the nearer stripe close by and the middle of both farther out
      const DB = lines.map((L, i) => L.dbl && L.kind && L.kind.sep ? (X[H+i] < X[0] ? -0.5 : 0.5)*L.kind.sep*0.55 : 0);
      // Where there is paint, it says where the car is; the edges of the road (ragged, seen through grass and snow, a row of them side by side) only add to that once every line has found its own.
      const HU = lines.map(hueOf);
      const rich = painted(pts), fit = () => { dp = 0; fq = 0; for (let it=0; it<5; it++){ const n = N + 2, B = new Float64Array(n), S = shape(); A = new Float64Array(n*n);
        for (let i=0;i<N;i++){ let t = 0; for (let j=0;j<N;j++){ A[i*n+j] = prior[i*N+j]; t += prior[i*N+j]*(X0[j] - X[j]); } B[i] = t; } A[N*n+N] = 1/ps**2; B[N] = -dp/ps**2; A[(N+1)*n+N+1] = 1/fsd**2; B[N+1] = -fq/fsd**2; if (looks > 1){ const e = -along*(X[1] + X[IA]); A[n+1] += along; A[n+IA] += along; A[IA*n+IA] += along; B[1] += e; B[IA] += e; }
        res.used = 0; const nl = lines.length, D = n + 1;
        for (const p of pts){ let best = 1e9, bi = -1, bm = 0, bu = 0; const f = p.f, tl = p.r/f, ff = f*f/h, fg = far(f), db = f < 8 ? 0 : f > 14 ? 1 : (f - 8)/6; for (let i=0;i<nl;i++){ if (!!lines[i].edge !== (p.ch === 3) || p.y && HU[i] && p.y !== HU[i]) continue; lineIn(S, X[H+i], f); const e = p.r - (LA.r + DB[i]*db + (dp + (X[IV] - vc0)*f/2)*(tl - LA.m)*ff + fq*fg); if (Math.abs(e) < Math.abs(best)){ best = e; bi = i; bm = LA.m; bu = LA.u; } }
          p.L = null; p.w = 0; p.e = bi < 0 ? null : best; if (bi < 0) continue; const q = p.r - bm*f, sr = sp*f*Math.sqrt(h*h + q*q)/(cam.f*h), s2 = sr*sr + (0.03 + f*0.0035)**2 + (p.ch === 3 ? (0.12 + f*0.006)**2 : 0), gate = it < 1 ? Math.min(1.3, 0.55 + f*0.02) : Math.min(0.9, 0.35 + f*0.012); if (Math.abs(best) > gate) continue;
          const w = 1/(1 + best*best/s2/4)/s2*(p.m/255)*(p.col ? 0.35 : 0.5)*(p.ch === 3 && rich ? it < 2 ? 0 : 0.03 : 1); p.L = lines[bi]; p.w = w; p.u1 = bu; res.used++;   // x0.5: neighbouring rows make the same mistakes
          // how this point moves with each unknown: the car's place and heading, the bends on the way there, the line's distance, the tilt
          let c = 0; JI[c] = 0; JV[c++] = -1; JI[c] = 1; JV[c++] = -f; { const i = Math.min(FMAX+7, bu | 0), t = bu - i; for (let k=0;k<NK;k++){ const v = KW[i*NK+k]*(1-t) + KW[(i+1)*NK+k]*t; if (v > 1e-6){ JI[c] = 2 + k; JV[c++] = v; } } } JI[c] = IV; JV[c++] = (tl - bm)*ff*f/2; JI[c] = H + bi; JV[c++] = 1; JI[c] = N; JV[c++] = (tl - bm)*ff; if (fg){ JI[c] = N + 1; JV[c++] = fg; }
          for (let a=0;a<c;a++){ const ia = JI[a], wa = w*JV[a]; B[ia] += wa*best; const o = ia*n; for (let b=a;b<c;b++) A[o + JI[b]] += wa*JV[b]; } }
        for (let i=0;i<n;i++) for (let j=0;j<i;j++) A[i*n+j] = A[j*n+i];
        const C = Float64Array.from(A), dX = solve(C, B, n); if (!dX) break; let mv = 0; for (let i=0;i<N;i++){ X[i] += dX[i]; if (i < 2 || i >= H) mv = Math.max(mv, Math.abs(dX[i])); } dp += dX[N]; fq += dX[N+1]; if (it > 1 && mv < 0.004) break; } };
      // How much of the paint does the road not explain (0..1)? Paint of my own two lines must lie on the same line far ahead as close by.
      const unfit = () => { const own = [0, 1].map(c => { const m = new Map(); for (const p of pts) if (p.ch === c && p.f < 16 && p.L) m.set(p.L, (m.get(p.L)||0) + 1); let b = null, k = 3; for (const [L, n] of m) if (n > k){ k = n; b = L; } return b; }); let v = 0, w = 0; for (const p of pts){ if (p.f > 50 || p.ch === 3) continue; const g = 0.35 + p.f*0.012; w += p.m; v += p.m*(!p.L || p.ch < 2 && own[p.ch] && p.L !== own[p.ch] ? 1 : Math.min(1, (p.e/g)**2)); } return w ? v/w : 0; };
      fit(); res.unfit = unfit();
      // Far ahead the lines of the next lane look the same: once the road is thought to bend there where it does not, the paint fits one lane over, and holds it there until the car arrives. So when much does not
      // fit, the look is tried a second time with the bends ahead forgotten, and what explains the paint better is taken.
      if (res.unfit > T.odd && looks > 3 && lines.filter(L => !L.edge).length > 1){ const keep = [X, P, prior, X0, A, dp, fq, res.used, pts.map(p => [p.L, p.w, p.e, p.u1])], j0 = 2 + clamp(Math.floor((s + 6)/G) - k0, 0, NK - 2); X = Float64Array.from(X0); P = Float64Array.from(P);
        for (let j=j0+1;j<2+NK;j++){ X[j] = X[j0]; for (let i=0;i<N;i++) P[i*N+j] = P[j*N+i] = 0; } for (let i=j0+1;i<2+NK;i++) for (let j=j0+1;j<2+NK;j++) P[i*N+j] = 0.003**2 + (Math.min(i, j) - j0)*0.0025**2; P[j0*N+j0] += 0.002**2;
        prior = inverse(P, N); X0 = Float64Array.from(X); let ok = !!prior; if (ok){ start(); fit(); const u = unfit(); res.other = u; ok = u < res.unfit*0.7 && u < res.unfit - 0.05; if (ok) res.unfit = u; }
        if (ok) res.freed = true; else { [X, P, prior, X0, A, dp, fq, res.used] = keep; pts.forEach((p, i) => { [p.L, p.w, p.e, p.u1] = keep[8][i]; }); } }
      res.pitch = dp; res.far = fq;
      // The watchdog. After a crossing, or where something odd was taken for a line, the tracker can believe in a road that runs another way than everything it sees, and then drift aside with it for seconds.
      // So the look is asked by itself: is there a road that lets this paint pile up into lines far better? Four times in a row, and it starts afresh.
      if (T.probe || looks > 4 && (res.unfit > 0.3 || !rich)){ const a = res.agrees = agrees(pts, h, cam); if (looks > 4){ odd = a < 0.6 ? odd + 2 : a < (rich ? 0.8 : 0.65) ? odd + 1 : a > 0.85 ? 0 : Math.max(0, odd - 0.5); if (!odd) sAgree = s; if (odd >= 4 && T.watch && !opt.again && (good < 6 || s - sAgree > 3)){ T.reset(); res.again = true; T.restarts = (T.restarts||0) + 1; return T.look(E, cam, raw, {...opt, again: 1}); } } } else { odd = 0; sAgree = s; }
      // Does it fit? My own two lines, as the model sees them now, must lie on lines of the road. If not, this look is not used at all
      // (one odd picture must not bend everything); twice in a row, and the road is started afresh from what is seen now.
      { let n = 0, hit = 0; for (const p of pts) if (p.ch < 2 && p.m > 120 && p.f < 28){ n++; if (p.L && Math.abs(p.e) < 0.35 + p.f*0.012) hit++; } if (n >= 12) lost = hit > n*0.55 ? 0 : hit < n*0.4 ? lost + 1 : lost; const leap = !!far0 && (Math.abs(X[0] - Xb[0]) > far0[0] + 0.1 || Math.abs(X[1] - Xb[1]) > far0[1] + 0.04); if (leap && !(n >= 12 && hit < n*0.4)) lost++;   // (leap: this look would put the car where it cannot have got)
        if (!lost){ sWell = s; swung = 0; good++; }
        if (leap || n >= 12 && hit < n*0.4 && looks > 1){ if (lost >= 2 && !opt.again && way > 3){ T.reset(); return T.look(E, cam, raw, {...opt, again: 1}); } X = Xb; P = Pb; N = Nb; res.pitch = 0; res.odd = true; for (const L of lines) L.now = null; T.last = res; return res; } }
      if (A){ const n = N + 2, V = inverse(A, n); if (V){ const Q = new Float64Array(N*N); for (let i=0;i<N;i++) for (let j=0;j<N;j++) Q[i*N+j] = V[i*n+j]; P = Q; } }
      if (N === Nb) moved(shape(Xb), shape());
      { const a0 = aim; settle(); tilt = {...tilt, yaw: aim, vc: X[IV]}; T.used = tilt; if (Math.abs(aim - a0) > 2e-5 || Math.abs(X[IV] - vc0) > 1e-7){ const g2 = lens(cam, tilt); for (const p of pts){ const q = g2.ground(p.u, p.v); if (q){ p.f = q[0]; p.r = q[1]; } } } }
      learn(pts, dp, h, tilt, cam);
      { const hide = opt.hide, S = shape(), g3 = lens(cam, {...tilt, pitch: tilt.pitch + dp}); for (const L of lines) if (!L.now){ let n = 0, k = 0; for (let f=7; f<=25; f+=3){ const q = g3.picture(f, lineAt(S, L.d, f)[0]); if (!q || q[0] < cam.vw*0.02 || q[0] > cam.vw*0.98 || q[1] > E.crop.y + E.crop.h*0.95) continue; n++; if (hide && (hide(q[0], q[1]) || hide(q[0], q[1] - cam.vh*0.012))) k++; } if ((n < 3 || k > n*0.45) && (L.paint === 1 || L.seen >= 20)) L.hidS = s; } }   // not seen because cars stand in front of it, or because it is beside the picture
      strips(E, cam, tilt, dp, opt.hide); rims(E, cam, tilt, dp); kinds(); sortEdges(); count(); ends(E, cam, tilt, dp, raw.pitch - tilt.pitch); T.last = res; return res; };

    // The look has put the road ahead somewhere else than it was thought to be (S0 -> S1, by up to metres after a crossing). What was noted there, metres from the middle of the road, was seen from the car and stays
    // where it was seen: so the road's edges ahead get new distances.
    function moved(S0, S1){ if (!T.follow) return; const sh = u => { const f = Math.max(0, Math.min(FMAX - 2, u)); return (lineAt(S1, 0, f)[0] - lineAt(S0, 0, f)[0])*(u < 0 ? Math.max(0, 1 + u/20) : 1); }, D = []; let most = 0; for (let u=-20;u<=60;u++){ const v = sh(u); D.push(v); most = Math.max(most, Math.abs(v)); } if (most < 1e-4) return;
      for (const R of [RIM.l, RIM.r]) for (const [b, q] of R){ const v = D[Math.round(b + 0.5 - s) + 20]; if (!v) continue; for (let i=0;i<q.d.length;i++) q.d[i] -= v; for (let i=0;i<q.od.length;i++) q.od[i] -= v; if (q.open != null) q.open -= v; if (q.m != null) q.m -= v; } }
    T.follow = true;

    // The very first look, or a fresh start: which way does the road run under the car, and how does it bend? Every heading and bend is tried; with the
    // right one the points pile up at a few distances from the car (curb, gutter, sidewalk, paint). The rest of the look finds the lines themselves.
    function runs(pts, h, cam, fine){ const Q = pts.filter(p => p.f < 34), NB = 320, BW = 0.1, H1 = new Float32Array(NB); if (Q.length < 20) return null; const k = Math.max(1, Math.ceil(Q.length/(fine ? 220 : 130))), W = k > 1 ? Q.filter((_, i) => i % k === 0) : Q, sg = W.map(p => Math.max(0.1, 2.2*p.f*Math.hypot(h, p.r)/(cam.f*h) + 0.004*p.f));
      const pile = at => { H1.fill(0); let v = 0; const D = W.map(at); W.forEach((p, i) => { const d = D[i], w = p.m/255/(2*sg[i]), b0 = Math.floor((d - sg[i])/BW) + NB/2, b1 = Math.floor((d + sg[i])/BW) + NB/2; for (let b=Math.max(0, b0); b<=b1 && b<NB; b++) H1[b] += w; }); W.forEach((p, i) => { const b = Math.floor(D[i]/BW) + NB/2; if (b >= 0 && b < NB) v += Math.min(p.m/255*(H1[b] - p.m/255/(2*sg[i])), 40); }); return v; };
      const bm = Math.min(0.022, 4*bendSd()), score = (a, K) => pile(p => p.r + a*p.f - K*p.f*p.f/2);
      let best = null; const zero = score(0, 0), st1 = fine ? 1 : 2; for (let i=-12;i<=12;i+=st1) for (let j=-6;j<=6;j+=st1){ const a = i*0.018, K = j/6*bm, v = score(a, K)*Math.exp(-0.5*(a/0.12)**2 - 0.5*(K/bm/0.7)**2); if (!best || v > best.v) best = {a, K, v}; }
      return {best, zero, score, bm, pile}; }
    // Does the road, as it is thought to run now, still make the paint and the edges pile up like the best road that could be thought of? 1: just as well
    function agrees(pts, h, cam){ const q = runs(pts, h, cam, false); if (!q) return 1; const S = shape(), own = q.pile(p => { const a = lineAt(S, 0, p.f); return (p.r - a[0])*Math.cos(Math.atan(a[1])); }); return own/Math.max(1e-6, q.best.v); }
    function seed(pts, h, cam){ const q = runs(pts, h, cam, true); if (!q) return; const {zero, score, bm} = q; let best = q.best;
      if (best.v < zero*1.02 && best.a) return; for (const st of [0.006, 0.002]) for (let r=0;r<4;r++){ const o = {...best}; for (const da of [-st, 0, st]) for (const dk of [-bm/18, 0, bm/18]){ const a = o.a + da, K = o.K + dk, v = score(a, K)*Math.exp(-0.5*(a/0.12)**2 - 0.5*(K/bm/0.7)**2); if (v > best.v) best = {a, K, v}; } if (best.a === o.a && best.K === o.K) break; }
      X[1] = best.a; for (let i=0;i<NK;i++) X[2+i] = best.K; const va = P[IA*N+IA]; for (let j=0;j<N;j++){ if (j !== 1) P[N+j] = P[j*N+1] = 0; if (j !== IA) P[IA*N+j] = P[j*N+IA] = 0; } P[N+1] = 0.012**2 + va; P[N+IA] = P[IA*N+1] = -va; }
    // Where is the car across the road, if the way it moved is not known well (a missed look, no gyroscope, a slow phone)?
    // Every place and heading that is possible is tried against the lines already known; the one where the paint falls
    // on the lines wins. My own left and right line must be the ones next to the car. Returns [dx, dpsi] or null.
    const painted = pts => { if (!lines.some(L => L.ok && !L.edge)) return false; let n = 0; for (const p of pts) if (p.ch < 3 && p.m > 120 && p.f < 30 && ++n >= 20) return true; return false; };
    function relock(pts, h, cam, most){ if (looks < 2 || !lines.length) return null; const a = P[0], b = P[1], c = P[N+1], sd = Math.sqrt(Math.max(0, a + 30*b + 225*c)); if (sd < 0.3 && !lost) return null;
      const S = shape(), Q = [], nl = lines.length, k = Math.max(1, Math.ceil(pts.length/160)), HU = lines.map(hueOf); const rich = painted(pts); for (let i=0;i<pts.length;i+=k){ const p = pts[i]; if (p.f > 36 || rich && p.ch === 3) continue; const e = new Float64Array(nl); for (let j=0;j<nl;j++) e[j] = !!lines[j].edge === (p.ch === 3) ? p.r - lineIn(S, X[H+j], p.f).r : 99; Q.push({f: p.f, y: p.y, ch: p.ch, w: p.m/255*(p.col ? 0.5 : 1), g: 1/(0.14 + 0.012*p.f)**2/2, e}); }
      if (Q.length < 8) return null; const r0 = Array.from({length: nl}, (_, j) => X[H+j] - X[0]), D = a*c - b*b, mx = most ? Math.min(4, most[0]) : 4, mp = most ? Math.min(0.16, most[1]) : 0.16, nx = 20, np = 11, kw = Math.min(1, 45/Q.length);
      let best = null, zero = 0; const L0 = new Uint8Array(nl);
      for (let i=-nx;i<=nx;i++){ const dx = i/nx*mx; let l = -1, r = -1; for (let j=0;j<nl;j++){ if (lines[j].edge) continue; const q = r0[j] - dx; if (q < 0.15 && (l < 0 || q > r0[l] - dx)) l = j; if (q > -0.15 && (r < 0 || q < r0[r] - dx)) r = j; }
        for (let m=-np;m<=np;m++){ const dp = m/np*mp; let v = 0; for (const q of Q){ let t = 0; for (let j=0;j<nl;j++){ const e = q.e[j] + dx + dp*q.f, z = e*e*q.g; if (z > 6) continue; const own = q.ch === 3 ? true : q.ch === 2 ? j !== l && j !== r : j === (q.ch ? r : l), u = Math.exp(-z)*(own ? 1 : 0.45)*(q.y && HU[j] && q.y !== HU[j] ? 0.2 : 1); if (u > t) t = u; } v += t*q.w; }
          const m2 = D > 0 ? 0.5*(c*dx*dx - 2*b*dx*dp + a*dp*dp)/D : 0; v = v*kw - (m2 < 8 ? m2 : 8 + (m2 - 8)*0.02); if (!i && !m) zero = v; if (!best || v > best.v) best = {v, dx, dp, m2, fit: v + (m2 < 8 ? m2 : 8 + (m2 - 8)*0.02)}; } }
      if (!best || best.v < zero + 1.5) return null;
      if (best.m2 > 5 && best.fit < 0.55*kw*Q.reduce((a, q) => a + q.w, 0)) return null;   // far from where it should be, and most of the paint does not even fit there
      if (best.m2 > 5){   // not where it should be at all: the phone was turned in its mount, so the car only seemed to drift aside
        const z = Math.max(3, s - sFit), v = Math.min(0.2, Math.abs(best.dx)/z)**2, w = best.dp**2, A = N*IA; P[0] += v*z*z + 0.04; P[IA] += v*z; P[A] += v*z; P[A+IA] += v + w; P[N+1] += w + 1e-4; P[N+IA] -= w; P[A+1] -= w; }
      return [best.dx, best.dp]; }

    // Without a painted lane in sight the aim comes from outside (CALIB.mount: what runs along the road). Left to itself, the tracker then "learns" it from whatever it takes for lines: up to 19 degrees
    // wrong on a street without paint, and every sign and pole was put on the map with it
    function toldAim(yaw, sd){ if (!X){ aim = yaw; aimSd = sd; return; } const o = IA*N, r = sd*sd; P[o+IA] = Math.max(P[o+IA], 4*r); const S = P[o+IA] + r, z = yaw - aim - X[IA], row = P.slice(o, o + N); for (let i=0;i<N;i++) X[i] += row[i]/S*z; for (let i=0;i<N;i++) for (let j=0;j<N;j++) P[i*N+j] -= row[i]*row[j]/S; settle(); }
    T.painted = () => lines.some(L => L.ok && !L.edge && !L.out && L.paint === 1);   // is there any line it is sure of?
    function settle(){ const b = X[IA]; aim += b; X[1] += b; X[IA] = 0; aimSd = Math.min(0.12, Math.sqrt(P[IA*N+IA])); }
    Object.defineProperties(T, {aim: {get: () => aim}, aimSd: {get: () => aimSd}});

    // the camera's height and tilt with what the dashes taught (once that is surer than the guess it came with)
    T.metric = true;   // false: the speed is only a guess (a video without GPS), so nothing measured with it may set the height
    // T.first: the height learned on the last drive (the holder is mostly the same), used until then, unless the width of the lanes says it is another car
    T.first = null; T.better = p => { const q = {...p, yaw: aim == null ? p.yaw : aim}; if (p.known){ T.first = null; return q; } const H = T.metric ? T.height() : null;   /* (known: measured on the road's surface, plane.js; the length of dashes differs from place to place) */ if (H && H.k >= 10 && H.sd < H.h*0.012 && H.h > 0.6 && H.h < 3.5){ q.h = H.h; q.pitch = p.pitch - H.tilt; T.first = null; } else if (T.first){ if (Math.abs(p.h/T.first - 1) > 0.2) T.first = null; else q.h = T.first; } return q; };
    // every distance so far was measured with another height: put them in the new scale
    function rescale(k){ const m = i => i === 0 || i >= H ? k : i === 1 || i === IA ? 1 : 1/k; for (let i=0;i<N;i++){ X[i] *= m(i); for (let j=0;j<N;j++) P[i*N+j] *= m(i)*m(j); } for (const [i, L] of lines.entries()){ L.d = X[H+i]; if (L.off) L.off *= k; } for (const M of [RIM.l, RIM.r]) for (const q of M.values()){ for (let i=0;i<q.d.length;i++) q.d[i] *= k; if (q.open != null) q.open *= k; for (let i=0;i<q.od.length;i++) q.od[i] *= k; q.m = null; } }

    function addLine(d, sd){ const L = {id: nextId++, d, born: looks, seen: 0, n: 0, s0: s, s1: s, bins: new Map(), miss: new Map(), pb: new Map(), ok: false, own: [0, 0, 0], lastSeen: looks, lastS: s, leg}; const keep = []; for (let i=0;i<N;i++) keep.push(i); lines.push(L); resize(keep, [[sd*sd, d]]); return L; }
    function dropLine(i){ takeBack(lines[i], true); const keep = []; for (let k=0;k<N;k++) if (k !== H + i) keep.push(k); lines.splice(i, 1); resize(keep, []); }

    // how sure is the road's shape f metres ahead (metres, sideways)? every 4 m
    function shapeSd(){ const out = []; for (let f=0; f<=FMAX; f+=4){ const J = new Float64Array(H); J[0] = -1; J[1] = -f; for (let m=0; m<f; m+=2){ const [i, a] = knot(m + 1), k = Math.max(0, f - m - 1)*2; J[2+i] += k*(1-a); J[3+i] += k*a; } let v = 0; for (let i=0;i<H;i++) if (J[i]) for (let j=0;j<H;j++) if (J[j]) v += J[i]*P[i*N+j]*J[j]; out.push(Math.sqrt(Math.max(0, v))); } return f => out[Math.min(out.length-1, Math.round(f/4))]; }
    T.shapeSd = shapeSd;

    // after a look: which lines were seen and where; points nobody claimed may be a new line
    function learn(pts, dp, h, tilt, cam){
      const S = shape(); for (const [i, L] of lines.entries()) L.d = X[H+i];
      const got = new Map(); for (const p of pts) if (p.L && p.w){ let q = got.get(p.L); if (!q) got.set(p.L, q = {n: 0, m: 0, bins: new Set(), pb: new Set(), f0: 99, f1: 0, ch: [0, 0, 0]}); q.n++; q.m += p.m; q.ch[p.ch]++; q.f0 = Math.min(q.f0, p.f); q.f1 = Math.max(q.f1, p.f); q.bins.add(Math.floor(s + p.u1)); if (p.ch === 2) q.pb.add(Math.floor(s + p.u1)); }
      for (const L of lines){ const q = got.get(L); L.now = null; if (!q || q.n < 2) continue; L.now = q; L.seen++; L.n += q.n; L.m = (L.m||0)*0.95 + q.m/q.n*0.05; L.mw = (L.mw||0)*0.95 + 0.05; L.lastSeen = looks; L.lastT = tLook; L.lastS = s; for (const b of q.bins) L.bins.set(b, (L.bins.get(b)||0) + 1); for (const b of q.pb) L.pb.set(b, (L.pb.get(b)||0) + 1); const t = q.ch[0] + q.ch[1] + q.ch[2]; for (let c=0;c<3;c++) L.own[c] = L.own[c]*0.9 + q.ch[c]/t*0.1; }
      // new lines: leftover points, each as its own distance d from the middle; a real line piles up at one d
      const left = [], sure = shapeSd(); for (const p of pts){ if (p.L) continue; const un = sure(p.f); if (un > 0.4 || lines.length && p.e != null && Math.abs(p.e) < (p.ch === 3 ? 0.4 : 0.7) + 2*un) continue; const a = lineAt(S, 0, p.f), sl = a[1], r = p.r - dp*(p.r/p.f - sl)*p.f*p.f/h, d0 = (r - a[0])*Math.cos(Math.atan(sl)); left.push({p, d: d0, sd: Math.hypot(2.2*p.f*Math.hypot(h, d0)/(cam.f*h), 0.05 + p.f*0.006), b: Math.floor(s + a[2] - d0*Math.sin(Math.atan(sl)))}); }
      const every = left.sort((a, b) => a.d - b.d); for (const edge of [false, true]){ const left = every.filter(q => (q.p.ch === 3) === edge), used = new Set();   // (paint and the edges of the road are kept apart)
      for (;;){ let best = null; for (let i=0;i<left.length;i++){ if (used.has(left[i])) continue; const c = left[i].d, w = 0.3; let v = 0; const bins = new Set(); for (let j=i; j<left.length && left[j].d < c + 2*w; j++){ if (used.has(left[j])) continue; v += 1; bins.add(left[j].b); } if (!best || bins.size > best.k || bins.size === best.k && v > best.v) best = {c: c + w, v, k: bins.size}; }
        if (!best || best.k < 3 || best.v < 4) break; const G1 = left.filter(q => !used.has(q) && Math.abs(q.d - best.c) <= 0.35); G1.forEach(q => used.add(q)); left.filter(q => Math.abs(q.d - best.c) < 0.6).forEach(q => used.add(q)); if (G1.length < 3) continue;
        let sw = 0, sd = 0; for (const q of G1){ const w = 1/q.sd**2; sw += w; sd += w*q.d; } const d = sd/sw; if (lines.some(L => !!L.edge === edge && Math.abs(L.d - d) < (edge ? 0.7 : 1.2))) continue; if (lines.filter(L => !!L.edge === edge).length >= (edge ? 7 : 14)) break;
        const L = addLine(d, 0.25); if (edge) L.edge = L.out = true; L.now = {n: G1.length, bins: new Set(G1.map(q => q.b)), f0: Math.min(...G1.map(q => q.p.f)), f1: Math.max(...G1.map(q => q.p.f)), ch: [0,0,1]}; L.seen = 1; L.lastT = tLook; L.n = G1.length; for (const b of L.now.bins) L.bins.set(b, 1); } }
      // trust: seen in several looks, over a good stretch. Forget: passed by without being seen again
      // Lane lines are at least 2.2 m apart; one that sits closer to a well-known line has to prove itself (a bike lane) or it is the same paint, misplaced
      for (const L of lines){ if (L.now) L.good = (L.good||0) + (L.now.f0 < 24 ? 1 : 0.3); const close = !L.edge && lines.some(M => M !== L && !M.edge && M.ok && Math.abs(M.d - L.d) < 2.2 && M.seen > L.seen);
        const mine = L.now && L.own[0] + L.own[1] > 0.08 && L.now.ch[0] + L.now.ch[1] >= 10 && L.now.bins.size >= 8; if (!L.ok && L.seen >= (close ? 12 : mine ? 2 : 3) && L.good >= (close ? 10 : mine ? 1.3 : 2) && L.bins.size >= (close ? 25 : 6) && L.seen >= (looks - L.born)*(close ? 0.7 : 0.3)) L.ok = true; }
      for (let i=lines.length-1;i>=0;i--){ const L = lines[i], gone = s - L.lastS, idle = looks - L.lastSeen; if (L.ok ? gone > (L.edge ? 40 : 60) : idle > 6 || gone > 14) dropLine(i); }
      // The paint of a line that lay a little wrong went to a new line beside it: nothing has been seen of the old one since, though the new one is there look after look
      for (let i=lines.length-1;i>=0;i--){ const L = lines[i]; if (L.edge || L.now || s - L.lastS < 6) continue; if (lines.some(M => M !== L && !M.edge && M.now && M.ok && Math.abs(M.d - L.d) < 1.6 && (M.seen - (M.at0 ??= {})[L.id] || 0) >= 8)) dropLine(i); }
      for (const M of lines) if (M.now && !M.edge) for (const L of lines) if (L !== M && !L.edge && Math.abs(M.d - L.d) < 1.6){ const a = M.at0 ||= {}; if (L.now || a[L.id] == null) a[L.id] = M.seen; }
      // two tracks of one line
      for (let i=lines.length-1;i>0;i--) for (let j=0;j<i;j++) if (!lines[i].edge === !lines[j].edge && Math.abs(lines[i].d - lines[j].d) < (lines[i].edge ? 0.4 : 0.7)){ const a = lines[i].seen > lines[j].seen ? j : i, A = lines[a], B = lines[a === i ? j : i]; for (const [b, c] of A.bins) B.bins.set(b, (B.bins.get(b)||0) + c); for (const [b, c] of A.pb) B.pb.set(b, (B.pb.get(b)||0) + c); B.seen += A.seen; B.ok = B.ok || A.ok; dropLine(a); break; }
    }
    // ---- the road's edge, from the lane model (its maps: 3 = edge of the road, 4 = road, 5 = vehicles) ----
    // Every metre ahead is walked outwards from the car until the road stops. Where that is, is noted for that metre of road (d again:
    // metres from the middle), look after look; the middle of all looks counts. A car in the way or the end of the picture says nothing.
    const RIM = {l: new Map(), r: new Map()}; let rimSeg = 0; T.rim = RIM;
    const carAt = E => { const M = E.maps, c = E.crop, o = 5*12800; return (u, v) => { const x = Math.floor((u - c.x)/c.w*160), y = Math.floor((v - c.y)/c.h*80); return x >= 0 && y >= 0 && x < 160 && y < 80 && M[o + y*160 + x] > 120; }; };
    function rims(E, cam, tilt, dp){
      const M = E.maps; if (M.length < 7*12800 || !lines.some(L => L.ok)) return; const c = E.crop, g = lens(cam, {...tilt, pitch: tilt.pitch + dp}), S = shape(), kx = 160/c.w, ky = 80/c.h, h = tilt.h, sure = shapeSd();
      const val = (m, x, y) => { x -= 0.5; y -= 0.5; const i = Math.floor(x), j = Math.floor(y); if (i < 0 || j < 0 || i >= 159 || j >= 79) return -1; const a = x - i, b = y - j, o = m*12800 + j*160 + i; return (M[o]*(1-a) + M[o+1]*a)*(1-b) + (M[o+160]*(1-a) + M[o+161]*a)*b; };
      for (const [side, R] of [[-1, RIM.l], [1, RIM.r]]) for (let u=6; u<=42; u+=1){ if (sure(u) > 0.45) break;
          const i = Math.min(S.n-2, Math.floor(u)), a = S.h[i]; let open = null, out = 0, at = null, blind = false, best = 0, bd = 0; const E1 = [];
          for (let k=0;k<=190;k++){ const d = X[0] + side*k*0.1, q = g.picture(S.f[i] - d*Math.sin(a), S.r[i] + d*Math.cos(a)); if (!q){ if (open != null) break; continue; } const x = (q[0] - c.x)*kx, y = (q[1] - c.y)*ky, road = val(4, x, y); if (road < 0){ if (open != null) break; continue; }
            if (val(5, x, y) > 110){ blind = true; out = 0; at = null; continue; } if (val(6, x, y) > 128){ if (open == null) continue; blind = true; break; }   // a car, or the own dash
            const e = val(3, x, y); E1.push([d, e]); if (road > 115){ open = d; out = 0; at = null; blind = false; continue; } if (!out) at = d; if (++out >= 6 && Math.abs(d - at) > 2.6*u*Math.hypot(h, S.r[i] + d*Math.cos(a))/(cam.f*h)/kx) break; }
          if (open == null) continue; const b = Math.floor(s + u); let q = R.get(b); if (!q) R.set(b, q = {d: [], w: [], open: null, od: [], on: 0, dk: 0, n: 0, m: null, seg: 0}); q.n++;
          if (at == null || out < 6 || blind){ q.on++; if (q.od.length < 60) q.od.push(open); if (q.open == null || (open - q.open)*side > 0) q.open = open; continue; }
          // the middle of the edge's own ridge next to it. Far to the side one cell of the map is more than a metre wide, so the search widens with it
          const cell = u*Math.hypot(h, S.r[i] + at*Math.cos(a))/(cam.f*h)/kx, near = Math.max(0.5, 1.3*cell); let top = 0, it = -1; E1.forEach(([d, e], j) => { if (Math.abs(d - at) < near && e > top){ top = e; it = j; } }); if (top < 70) continue;
          let j0 = it, j1 = it, sw = 0, sd = 0; while (j0 > 0 && E1[j0-1][1] > top*0.55) j0--; while (j1 < E1.length-1 && E1[j1+1][1] > top*0.55) j1++; if (j1 - it > (it - j0)*3 + 8 || it - j0 > (j1 - it)*3 + 8) continue; for (let j=j0;j<=j1;j++){ const e = E1[j][1] - top*0.5; sw += e; sd += e*E1[j][0]; }
          const dm = sd/sw, r = S.r[i] + dm*Math.cos(a), px = u*Math.hypot(h, r)/(cam.f*h), w = 1/((3*px)**2 + 0.06**2 + (0.5*sure(u))**2);
          const W = E.pw || 640, HH = E.ph || 320, st = E.stride || 4, lum = o => { const d = dm - side*o, z = g.picture(S.f[i] - d*Math.sin(a), S.r[i] + d*Math.cos(a)); if (!z) return NaN; const x = Math.round((z[0]-c.x)/c.w*W - 0.5), y = Math.round((z[1]-c.y)/c.h*HH - 0.5); if (x < 0 || y < 0 || x >= W || y >= HH) return NaN; const p = (y*W + x)*st; return E.px[p]*0.4 + E.px[p+1]*0.5 + E.px[p+2]*0.1; };
          if (E.px){ const inn = mid([0.5, 0.8, 1.1, 1.4].map(lum).filter(v => v === v)), rim = [0.15, 0, -0.15, -0.35, -0.6, -0.9].map(lum).filter(v => v === v); if (rim.length >= 3 && inn === inn){ const hi = Math.max(inn, ...rim), step = Math.max(...rim.map(v => Math.abs(v - inn))); if (T.onrim) T.onrim({b, side, u, dm, inn, hi, step, e: top});
            /* in the dark with nothing to see there (a side street at night), the model only guesses: such a look counts only when it is quite sure */ if (hi < 40 && step < 12 && top < 205){ q.dk++; continue; } } }
          if (q.d.length >= 24){ let j = 0; for (let k=1;k<q.w.length;k++) if (q.w[k] < q.w[j]) j = k; if (q.w[j] > w) continue; q.d.splice(j, 1); q.w.splice(j, 1); } q.d.push(dm); q.w.push(w); q.m = null;
          if (E.px && u < 24){
            const road = mid([0.8, 1, 1.2, 1.4].map(lum)), gut = Math.max(mid([0.1, 0.2, 0.3].map(lum)), mid([-0.05, 0.02, 0.1].map(lum))); if (road === road && gut === gut){ q.gw = (q.gw||0) + w; q.g = (q.g||0) + w*(gut - road)/(road + 14); } } }
      for (const R of [RIM.l, RIM.r]) if (R.size > 120) for (const b of R.keys()) if (b < s - 90) R.delete(b);
      // Paint has road on its near side. A light strip of sidewalk, or a curb behind a strip of grass, does not
      for (const L of lines){ if (L.edge) continue; const side = L.d > X[0] ? 1 : -1; let hit = 0, n = 0; for (let u=8; u<=48; u+=2){ if (sure(u) > 0.6) break; const i = Math.min(S.n-2, Math.floor(u)), a = S.h[i], cell = u*Math.hypot(h, S.r[i] + L.d*Math.cos(a))/(cam.f*h)/kx, d = L.d - side*Math.max(0.6, 1.2*cell), q = g.picture(S.f[i] - d*Math.sin(a), S.r[i] + d*Math.cos(a)); if (!q) continue;
          const x = (q[0] - c.x)*kx, y = (q[1] - c.y)*ky, road = val(4, x, y); if (road < 0 || val(5, x, y) > 110 || val(6, x, y) > 128) continue; n++; if (road > 100) hit++; }
        if (n >= 2){ L.rd = L.rd == null ? hit/n : L.rd*0.85 + hit/n*0.15; L.rdN = (L.rdN||0) + 1; } } }
    // the edge of the road on both sides: [{side, id, s0, s1, at(s) -> d}], in stretches: it stops where a street opens or nothing was seen
    T.edge = () => { const out = []; for (const [side, R] of [[-1, RIM.l], [1, RIM.r]]){ const B = [...R.keys()].sort((a, b) => a - b), P = [];
        for (const b of B){ const q = R.get(b); if (q.d.length < 2) continue; if (q.m == null){ const o = q.d.map((d, i) => [d, q.w[i]]).sort((a, b) => a[0] - b[0]), W = o.reduce((a, v) => a + v[1], 0); let t = 0, m = 0; for (const v of o){ t += v[1]; if (t >= W/2){ m = v[0]; break; } } let e = 0; for (const v of o) e += v[1]*Math.min(1, Math.abs(v[0] - m)); q.m = m; q.sp = e/W; q.W = W; } if (q.sp > 0.55 || q.d.length < q.n*0.25) continue; let far = q.dk; for (const o of q.od) if ((o - q.m)*side > 0.8) far++; if (q.d.length < far) continue;   /* more looks saw the road go on there */ P.push([b + 0.5, q.m, Math.min(60, q.W), q]); }
        // stretches that run on smoothly
        let cur = []; const flush = () => { if (cur.length >= 6 && cur[cur.length-1][0] - cur[0][0] >= 8) segs.push(cur); cur = []; }, segs = []; for (const p of P){ const z = cur[cur.length-1]; if (z && (p[0] - z[0] > 7 || Math.abs(p[1] - z[1]) > 0.45 + 0.12*(p[0] - z[0]))){ const back = cur.slice(-4), md = mid(back.map(v => v[1])); if (p[0] - z[0] <= 7 && Math.abs(p[1] - md) <= 0.5 + 0.12*(p[0] - z[0])){ cur.pop(); } else flush(); } cur.push(p); } flush();
        for (const G2 of segs){ const ids = new Map(); for (const p of G2) if (p[3].seg) ids.set(p[3].seg, (ids.get(p[3].seg)||0) + 1); let id = 0, n = 0; for (const [k, v] of ids) if (v > n && !out.some(o => o.id === k)){ n = v; id = k; } if (!id) id = ++rimSeg; for (const p of G2) p[3].seg = id;
          const Q = G2.map(p => { let a0 = 0, a1 = 0, a2 = 0, b0 = 0, b1 = 0; for (const z of G2){ const x = z[0] - p[0]; if (Math.abs(x) > 9) continue; const e = z[1] - p[1], w = z[2]*Math.exp(-x*x/18)/(1 + (e/0.3)**2); a0 += w; a1 += w*x; a2 += w*x*x; b0 += w*z[1]; b1 += w*x*z[1]; } const D = a0*a2 - a1*a1; return [p[0], D > a0*a0*0.5 ? (b0*a2 - b1*a1)/D : b0/a0]; });
          // Curb, or does the pavement just end? A sidewalk behind it or a light strip of concrete along it says curb; without either, streets
          // driven at town speed have curbs and fast roads do not
          let sw = 0, sn = 0, gw = 0, gs = 0; for (const p of G2){ sw += p[3].sw||0; sn += p[3].sn||0; if (p[3].gw){ gw += p[3].gw; gs += p[3].g; } } const walk = sn ? sw/sn : 0, gut = gw ? gs/gw : 0, v = vAvg ?? 12;
          const pr = 0.9*walk + (gut > 0.12 ? 0.5 : gut > 0.06 ? 0.25 : 0) + (v < 16 ? 0.35 : v < 20 ? 0.25 : v < 25 ? 0 : -0.4), was = rimKind.get(id), curb = pr > (was == null ? 0.3 : was ? 0.2 : 0.4); rimKind.set(id, curb);
          out.push({side, id, curb, walk, gut, s0: Q[0][0], s1: Q[Q.length-1][0], pts: Q, at: z => { let i = 0; while (i < Q.length-2 && Q[i+1][0] < z) i++; const a = Q[i], b = Q[i+1], t = clamp((z - a[0])/(b[0] - a[0]), 0, 1); return a[1] + (b[1] - a[1])*t; }}); } } return out; };
    // ---- where the road ends, as the scene AI sees it: what lies behind the edge ----
    // The scene AI says what lies left and right of the car: road, sidewalk, grass, a wall. Laid over the tracked road, its
    // border is a curb (sidewalk behind it) or the edge of the pavement (dirt or grass behind it), at one distance d again.
    // It is only noted where it was seen: a car in the way or the edge of the picture says nothing.
    const EB = 2, OFF = {1: 'walk', 2: 'wall', 3: 'wall', 4: 'wall', 5: 'thing', 6: 'thing', 7: 'thing', 8: 'green', 9: 'green'}, edges = {l: new Map(), r: new Map()};
    T.edges = edges;
    T.scene = (seg, cam, raw, ds = 0, dth = 0) => { if (!X || !lines.some(L => L.ok) || looks < 4) return;
      const tilt = {...T.better(raw), vc: X[IV]}, g = lens(cam, tilt), Y = Float64Array.from(X), sN = s + ds; if (ds || dth) step(Y, ds, dth); const S = shape(Y, sN), W = seg.W, HH = seg.H, kx = W/cam.vw, ky = HH/cam.vh, cell = cam.vh/HH;
      const lab = (u, d) => { const i = Math.min(S.n-2, Math.floor(u)), t = u - i, fc = S.f[i] + (S.f[i+1]-S.f[i])*t, rc = S.r[i] + (S.r[i+1]-S.r[i])*t, a = S.h[i] + (S.h[i+1]-S.h[i])*t, q = g.picture(fc - d*Math.sin(a), rc + d*Math.cos(a)); if (!q) return -1; const x = Math.floor(q[0]*kx), y = Math.floor(q[1]*ky); return x < 0 || y < 0 || x >= W || y >= HH ? -1 : seg.lab[y*W + x]; };
      const far = Math.min(30, Math.sqrt(2.5*tilt.h*cam.f/cell));   // one row of the mask spans less than 2.5 m of road
      for (const [side, M] of [[-1, edges.l], [1, edges.r]]) for (let u=6; u<=far; u+=1){ let d = Y[0], c = lab(u, d); if (c !== 0){ if (c !== -1) continue; } let end = null, open = null, cls = {}, n = 0;
          for (let k=0;k<160;k++){ const e = Y[0] + side*k*0.1; c = lab(u, e); if (c === 0){ open = e; n = 0; end = null; cls = {}; continue; } if (c === -1){ if (open != null && end == null) break; if (end != null) break; continue; } if (c >= 10){ end = null; break; } if (end == null) end = e; cls[OFF[c]] = (cls[OFF[c]]||0) + 1; if (++n >= 8) break; }
          if (open == null) continue; const b = Math.floor((sN + u)/EB); let q = M.get(b); if (!q) M.set(b, q = {d: [], w: [], k: {}, open: null, n: 0}); q.n++; if (end == null || n < 6){ if (q.open == null || (open - q.open)*side > 0) q.open = open; continue; }
          if (q.d.length < 40){ q.d.push(end - side*0.05); q.w.push(1/(1 + (u/10)**2)); } const top = Object.keys(cls).sort((a, b) => cls[b] - cls[a])[0]; q.k[top] = (q.k[top]||0) + 1; }
      // behind the road's edge: is there a sidewalk within 7 m?
      for (const [side, R] of [[-1, RIM.l], [1, RIM.r]]) for (let u=6;u<=far;u+=1){ const q = R.get(Math.floor(sN + u)); if (!q || q.d.length < 2) continue; const d0 = q.m ?? mid(q.d); let w = 0, n = 0; for (let o=0.4;o<=7;o+=0.4){ const c = lab(u, d0 + side*o); if (c < 0) break; if (c >= 10) continue; n++; if (c === 1) w++; } if (n >= 4){ q.sn = (q.sn||0) + 1; if (w >= 2) q.sw = (q.sw||0) + 1; } }
      // what lies on both sides of every tracked line
      for (const L of lines){ if (L.edge) continue; const A = L.sides || (L.sides = {l: 0, r: 0, nl: 0, nr: 0, lk: {}, rk: {}}); for (let u=8;u<=far;u+=2) for (const [side, k] of [[-1, 'l'], [1, 'r']]) for (const o of [0.6, 1.0]){ const c = lab(u, L.d + side*o); if (c < 0 || c >= 10) continue; A['n'+k]++; if (c === 0) A[k]++; else A[k+'k'][OFF[c]] = (A[k+'k'][OFF[c]]||0) + 1; } }
      for (const M of [edges.l, edges.r]) if (M.size > 90) for (const b of M.keys()) if (b*EB < s - 150) M.delete(b); };
    // the car's place across the road and its heading, ds metres and dth radians on
    function step(Y, ds, dth){ const [i, a] = knot(ds/2), bend = ds*(Y[2+i]*(1-a) + Y[3+i]*a), p1 = Y[1] + (dth == null ? 0 : dth - bend); Y[0] += Math.sin((Y[1] + p1)/2)*ds; Y[1] = p1; }

    // ---- how high is the camera, really? ----
    // The ends of dashes are seen again and again while the car drives up to them. The car's own speed is known in metres, so
    // there is only one camera height at which they stand still on the road. (Without this the height rests on a guess of the
    // lane's width, and every distance on the map is off by as much as that guess.) One unknown more, a steady tilt error,
    // is solved along with it, because it looks almost the same.
    const HQ = {a11: 0, a12: 0, a22: 0, b1: 0, b2: 0, yy: 0, n: 0, k: 0};
    function ends(E, cam, tilt, dp, dTilt){
      const px = E.px; if (!px || !lines.length) return; const st = E.stride || 4, c = E.crop, g = lens(cam, {...tilt, pitch: tilt.pitch + dp}), S = shape(), W = E.pw || 640, HH = E.ph || 320, kx = W/c.w, ky = HH/c.h, h = tilt.h, lum = (x, y) => { const xi = Math.floor(x); if (xi < 0 || xi >= W-1) return NaN; const f = x - xi, o = (y*W + xi)*st, v = o => px[o]*0.4 + px[o+1]*0.5 + px[o+2]*0.1; return v(o)*(1-f) + v(o+st)*f; };
      for (const L of lines){ if (!L.ok || !L.dash || L.dbl || Math.abs(L.d - X[0]) > 4.6) continue; const off = L.off||0, d = L.d + off;
        // the line's own curve in the picture: for every row, where it is and how far along the road that is
        const row = []; let pv = null; for (let u=4; u<=30; u+=0.5){ const i = Math.min(S.n-2, Math.floor(u)), t = u - i, fc = S.f[i] + (S.f[i+1]-S.f[i])*t, rc = S.r[i] + (S.r[i+1]-S.r[i])*t, a = S.h[i], q = g.picture(fc - d*Math.sin(a), rc + d*Math.cos(a)); if (!q){ pv = null; continue; } const x = (q[0]-c.x)*kx - 0.5, y = (q[1]-c.y)*ky - 0.5; if (pv && y < pv.y) for (let yy=Math.floor(pv.y); yy>=y && yy>=0; yy--){ if (yy > HH-1) continue; const k = (pv.y - yy)/(pv.y - y); row.push({y: yy, x: pv.x + (x-pv.x)*k, u: pv.u + 0.5*k, m: 0}); } pv = {x, y, u}; }
        if (row.length < 40) continue; const F1 = cam.f*kx;
        for (const r of row){ const w = F1*Math.cos(tilt.pitch)/Math.hypot(r.u, h); let best = -1e9; const side = []; for (let k=-3;k<=3;k++){ const v = lum(r.x + k*0.06*w, r.y); if (v > best) best = v; } for (const k of [-0.6, -0.5, -0.42, 0.42, 0.5, 0.6]){ const v = lum(r.x + k*w, r.y); if (v === v) side.push(v); } if (side.length < 4 || best < 0){ r.m = NaN; continue; } const b = mid(side); r.m = (best - b)/(b + 14); }
        const M = row.map((r, i) => i && i < row.length-1 ? (row[i-1].m + 2*r.m + row[i+1].m)/4 : r.m), typ = Math.max(0.1, L.typ || 0.3), hi = typ*0.5, lo = typ*0.25;
        // painted stretches between two bare ones; their ends where the paint is half as bright as its middle
        let i = 0; const n = M.length; const runs = []; while (i < n){ while (i < n && !(M[i] > hi)) i++; let a = i; while (i < n && M[i] > lo) i++; if (i > a) runs.push([a, i-1]); }
        L.ends = L.ends || [];
        for (const [q, [a, b]] of runs.entries()){ const top = Math.max(...M.slice(a, b+1)), len = row[b].u - row[a].u; if (len < 1.2 || b - a < 3) continue; const pa = q ? runs[q-1][1] : -1, nb = q < runs.length-1 ? runs[q+1][0] : n;
          const at = (i, s) => { let k = i; while (k > 1 && k < n-2 && M[k] > top/2) k -= s; const v0 = M[k], v1 = M[k+s]; if (!(v1 > v0)) return null; const z = (top/2 - v0)/(v1 - v0); return row[k].u + (row[k+s].u - row[k].u)*z; };
          const add = (kind, u) => { if (u == null || u > 26 || u < 4.3) return; const z = s + u, q = u/h; let e = L.ends.find(e => e.kind === kind && Math.abs(e.b - z) < 0.9); const x1 = q - (q*q + 1)*dTilt, x2 = x1*x1 + 1, sd = 0.02 + h*x1*x1/F1*0.5, w = 1/(sd*sd); if (!e) L.ends.push(e = {kind, b: z, w: 0, n: 0, x1: 0, x2: 0, y: 0, x11: 0, x12: 0, x22: 0, x1y: 0, x2y: 0, yy: 0, near: 99, far: 0, s0: s}); const y = -(s - e.s0); e.w += w; e.n++; e.x1 += w*x1; e.x2 += w*x2; e.y += w*y; e.x11 += w*x1*x1; e.x12 += w*x1*x2; e.x22 += w*x2*x2; e.x1y += w*x1*y; e.x2y += w*x2*y; e.yy += w*y*y; e.b += (z - e.b)*w/e.w; e.near = Math.min(e.near, u); e.far = Math.max(e.far, u); };
          if (a - pa > 3 && a > 1 && row[a].u - (pa >= 0 ? row[pa].u : 0) > 1.2) add(0, at(a, 1)); if (nb - b > 3 && b < n-2 && (nb < n ? row[nb].u : 40) - row[b].u > 1.2) add(1, at(b, -1)); }
        // an end the car has passed: what it says about the height (how it moved, not where it was)
        for (let i=L.ends.length-1;i>=0;i--){ const e = L.ends[i]; if (e.b > s + 3.5) continue; L.ends.splice(i, 1); if (e.n < 4 || e.far - e.near < 5) continue; const w = e.w, c11 = e.x11 - e.x1*e.x1/w, c12 = e.x12 - e.x1*e.x2/w, c22 = e.x22 - e.x2*e.x2/w, d1 = e.x1y - e.x1*e.y/w, d2 = e.x2y - e.x2*e.y/w, yy = e.yy - e.y*e.y/w;
          const z = HQ.k > 6 && T.height(); if (z){ const r = yy - 2*(z.h*d1 + z.g*d2) + z.h*z.h*c11 + 2*z.h*z.g*c12 + z.g*z.g*c22; if (r > 6*(e.n + 2)) continue; }   // jumps about: not one and the same dash
          const f = 0.995; HQ.a11 = HQ.a11*f + c11; HQ.a12 = HQ.a12*f + c12; HQ.a22 = HQ.a22*f + c22; HQ.b1 = HQ.b1*f + d1; HQ.b2 = HQ.b2*f + d2; HQ.yy = HQ.yy*f + yy; HQ.n = HQ.n*f + e.n - 1; HQ.k++; } } }
    // {h: camera height in metres, sd, tilt: the steady tilt error, k: dash ends used} or null
    T.height = () => { const p = 1/(0.0006**2)/1.7, a22 = HQ.a22 + p, D = HQ.a11*a22 - HQ.a12*HQ.a12; if (HQ.k < 4 || !(D > 0)) return null; const h = (HQ.b1*a22 - HQ.b2*HQ.a12)/D, g = (HQ.a11*HQ.b2 - HQ.a12*HQ.b1)/D, r = HQ.yy - h*HQ.b1 - g*HQ.b2, v = Math.max(1, r/Math.max(1, HQ.n - 2)); return {h, g, sd: Math.sqrt(v*a22/D)*1.5, tilt: g/h, k: HQ.k, res: Math.sqrt(v)}; };

    // ---- what kind of paint is it? ----
    // For every line a strip of the road is laid out flat: half a metre along by 1.25 m across, light and colour against the asphalt
    // beside it, averaged over all looks that saw it (near ones count most). Once the car has passed, each piece is judged:
    // painted or bare, one stripe or two, white or yellow. A dashed line is one whose bare pieces come back regularly.
    const SN = 25, SW = 0.05, BIN = 0.5;
    function strips(E, cam, tilt, dp, hide){
      const px = E.px; if (!px) return; const st = E.stride || 4, c = E.crop, g = lens(cam, {...tilt, pitch: tilt.pitch + dp}), S = shape(), W = E.pw || 640, HH = E.ph || 320, kx = W/c.w, ky = HH/c.h, prof = new Float32Array(SN*3);
      for (const L of lines){ if (L.edge || !L.now && !L.ok) continue; const Z = L.strip || (L.strip = new Map()), far = Math.abs(L.d - X[0])*2.9, b0 = Math.ceil((s + Math.max(4, far - 6))/BIN), b1 = Math.floor((s + Math.max(27, Math.min(38, far + 9)))/BIN);
        for (let b=b0;b<=b1;b++){ const u = (b + 0.5)*BIN - s, i = Math.min(S.n-2, Math.floor(u)), t = u - i, fc = S.f[i] + (S.f[i+1]-S.f[i])*t, rc = S.r[i] + (S.r[i+1]-S.r[i])*t, a = S.h[i] + (S.h[i+1]-S.h[i])*t, sn = Math.sin(a), cs = Math.cos(a); let ok = true; if (hide){ const q = g.picture(fc - L.d*sn, rc + L.d*cs); if (q && hide(q[0], q[1])) continue; }   // a car stands there
          for (let k=0;k<SN;k++){ const d = L.d + (k - (SN-1)/2)*SW, q = g.picture(fc - d*sn, rc + d*cs); if (!q){ ok = false; break; } const x = (q[0] - c.x)*kx - 0.5, y = (q[1] - c.y)*ky - 0.5, xi = Math.floor(x), yi = Math.floor(y); if (xi < 0 || yi < 0 || xi >= W-1 || yi >= HH-1){ ok = false; break; } const fx = x - xi, fy = y - yi, o = (yi*W + xi)*st, o2 = o + W*st;
            for (let q=0;q<3;q++) prof[k*3+q] = (px[o+q]*(1-fx) + px[o+st+q]*fx)*(1-fy) + (px[o2+q]*(1-fx) + px[o2+st+q]*fx)*fy; }
          if (!ok) continue; const w = 1/(1 + (u/8)**3); let A = Z.get(b); if (!A) Z.set(b, A = {w: 0, n: 0, p: new Float32Array(SN*3)}); A.w += w; A.n++; for (let k=0;k<SN*3;k++) A.p[k] += prof[k]*w; } } }
    // one piece of a strip: {rel: how much brighter than the asphalt on BOTH sides (paint is; the edge of the road is not),
    // step: how different the two sides are, at: where across, y: how yellow, two: [left, right] stripes or null}
    // Yellow paint on pale concrete is no brighter than the road, but it is yellow: whatever stands out more counts, the light or the colour.
    function judge(A){ const p = A.p, w = A.w, lum = new Float32Array(SN), side = (a, b) => [0,1,2].map(q => { const v = []; for (let k=a;k<=b;k++) v.push(p[k*3+q]/w); v.sort((x, y) => x-y); return v[v.length>>1]; }), Lm = c => c[0]*0.4 + c[1]*0.5 + c[2]*0.1;
      const BL = side(0, 4), BR = side(SN-5, SN-1), bl = Lm(BL), br = Lm(BR), base = BL.map((v, q) => (v + BR[q])/2), bm = (bl + br)/2, raw = k => (p[k*3]*0.4 + p[k*3+1]*0.5 + p[k*3+2]*0.1)/w; for (let k=0;k<SN;k++) lum[k] = (raw(Math.max(0, k-1)) + 2*raw(k) + raw(Math.min(SN-1, k+1)))/4;
      const ys = c => { const a = (c[0]+c[1])/2; return a < 8 ? 0 : (a - c[2])/a; }, tone = new Float32Array(SN), yl = ys(BL), yr = ys(BR); for (let k=0;k<SN;k++){ const c = [0,1,2].map(q => (p[Math.max(0, k-1)*3+q] + 2*p[k*3+q] + p[Math.min(SN-1, k+1)*3+q])/(4*w)); tone[k] = ys(c)*Math.min(1, (c[0] + c[1])/100); }
      let m = 4, mc = 4; for (let k=4;k<SN-4;k++){ if (lum[k] > lum[m]) m = k; if (tone[k] > tone[mc]) mc = k; }
      const v = (lum[m] - Math.max(bl, br))/(bm + 14), vc = tone[mc] - Math.max(yl, yr, 0), hue = vc > v && vc > 0.12, Q = hue ? tone : lum, qb = hue ? (yl + yr)/2 : bm; if (hue) m = mc; const vm = Q[m] - qb;
      let two = null, bv = 0; for (let k=3;k<SN-3;k++){ const gap = Math.abs(k - m)*SW, z = Q[k] - qb; if (gap < 0.14 || gap > 0.5 || Q[k] < Q[k-1] || Q[k] < Q[k+1] || z < vm*0.4) continue; let dip = 1e9; for (let j=Math.min(k, m)+1;j<Math.max(k, m);j++) dip = Math.min(dip, Q[j] - qb); if (dip < z*0.8 && z > bv){ bv = z; two = k < m ? [k, m] : [m, k]; } }
      const col = [0,1,2].map(q => p[m*3+q]/w), tint = ys(base), y = ys(col) - (tint < 0 ? tint*Math.min(1, (base[0] + base[1])/120) : tint);
      let i = m, j = m; while (i > 0 && Q[i-1] - qb > vm/2) i--; while (j < SN-1 && Q[j+1] - qb > vm/2) j++;
      const con = new Float32Array(SN); for (let k=0;k<SN;k++) con[k] = hue ? tone[k] - qb : (lum[k] - bm)/(bm + 14);
      return {rel: hue ? vc : v, bm, hue, step: (br - bl)/(bm + 14), at: (m - (SN-1)/2)*SW, y, two: two && two.map(k => (k - (SN-1)/2)*SW), wide: (j - i + 1)*SW, n: A.n, w: A.w, con}; }
    // the finished pieces of a line behind (and just ahead of) the car: L.kind, and L.dash, L.yellow, L.dbl, L.paint (is it paint at all?)
    function kinds(){ for (const L of lines){ const Z = L.strip; if (!Z) continue; const J = L.J || (L.J = new Map()), need = q => Math.max(0.06, 0.38*Math.min(L.typ, q.hue || L.lp == null ? 9 : Math.max(0.16, (L.lp - q.bm)/(q.bm + 14))));
        for (const [b, A] of Z){ if (b*BIN > s + 9) continue; J.set(b, judge(A)); if (b*BIN < s + 3.5) Z.delete(b); }
        const all = [...J.keys()].sort((a, b) => a-b).filter(b => b*BIN > s - 75), rs = all.map(b => J.get(b).rel).sort((a, b) => a-b); if (rs.length < 10) continue; const typ = Math.max(rs[Math.floor(rs.length*0.92)], (L.typ||0)*0.6), on = b => { const q = J.get(b); return q.rel > need(q); }; L.typ = typ;
        // How light the paint is, from the pieces that show it: on pale concrete (a bridge, a new stretch of road) the same paint stands out far less than on dark asphalt, so less is asked of it there
        const lit = all.map(b => J.get(b)).filter(q => !q.hue && q.rel > typ*0.6).map(q => q.bm + q.rel*(q.bm + 14)).sort((a, b) => a-b); if (lit.length > 3) L.lp = lit[lit.length>>1];
        // bare for more than 15 m: that is not a dashed line, the line stops there (a junction) and goes on later
        const bs = []; { let run = []; for (const b of all){ if (on(b)){ if (run.length*BIN < 15) bs.push(...run); run = []; bs.push(b); } else if (bs.length) run.push(b); } if (run.length*BIN < 10) bs.push(...run); }
        if (bs.length < 6){ const n = bs.filter(on).length; if (typ > 0.09 && n >= 2) L.paint = 1; else if (typ < 0.05 && L.seen > 8 && all.length >= 24) L.paint = 0; else if (L.paint == null) L.paint = typ > 0.09 ? null : 0.5; continue; }   // too little seen (cars in the way) to say more
        const O = bs.filter(on), fr = O.length/bs.length; let y = 0, yw = 0, two = 0, st = 0; const wd = [], sep = [], mids = [], at = []; for (const b of O){ const q = J.get(b); y += q.y*q.rel; yw += q.rel; wd.push(q.wide); at.push(q.at); st += q.step; if (q.two){ two++; sep.push(q.two[1] - q.two[0]); mids.push((q.two[0] + q.two[1])/2); } }
        let gaps = 0, run = 0, seen = 0; for (const b of bs){ if (on(b)){ if (run >= 3 && seen) gaps++; run = 0; seen++; } else run++; } const len = bs.length*BIN;
        L.kind = {fr, gaps, len, y: y/(yw||1), two: two/O.length, sep: sep.length ? mid(sep) : 0, mid: mids.length ? mid(mids) : 0, at: mid(at), wide: mid(wd), typ, step: st/O.length}; L.paint = typ > 0.09 ? 1 : typ < 0.05 ? 0 : 0.5;
        const v = fr < 0.7 && gaps >= 1 ? 1 : fr > 0.8 ? 0 : fr < 0.7 ? 0.7 : 0.4; L.dashV = L.dashV == null ? v : L.dashV*0.9 + v*0.1; L.dash = L.dash ? L.dashV > 0.4 : L.dashV > 0.6;
        const yl = L.kind.y, left = L.d < X[0]; L.yellow = L.yellow ? yl > (left ? 0.06 : 0.2) : yl > (left ? 0.1 : 0.28); L.dbl = L.dbl ? L.kind.two > 0.3 : L.kind.two > 0.5; L.off = L.dbl ? L.kind.mid : L.kind.at;   // the lane model follows the nearer stripe of a double line: its middle is L.off to the side
        // a double line with one broken stripe is a passing zone: read each stripe on its own
        L.side = 0; if (L.dbl && L.kind.sep){ const k0 = (SN-1)/2, F = [-1, 1].map(q => { const k = Math.round(k0 + (L.kind.mid + q*L.kind.sep/2)/SW), v = O.concat(bs.filter(b => !on(b))).sort((a, b) => a-b).map(b => Math.max(...[-1,0,1].map(i => J.get(b).con[k+i] ?? 0))), t = v.slice().sort((a, b) => a-b)[Math.floor(v.length*0.85)]; let g = 0, run = 0, seen = 0, n = 0; for (const x of v){ if (x > t*0.45){ if (run >= 3 && seen) g++; run = 0; seen++; n++; } else run++; } return {fr: n/v.length, g}; });
          const br = F.map(q => q.fr < 0.72 && q.g >= 1); L.sideV = (L.sideV||0)*0.9 + (br[0] && F[1].fr > 0.8 ? -1 : br[1] && F[0].fr > 0.8 ? 1 : 0)*0.1; L.side = Math.abs(L.sideV) > 0.4 ? Math.sign(L.sideV) : 0; }
        // where the paint is, metre by metre, behind the car and as far ahead as it can be told: [from, to] along the road
        // (bare: known to be without paint for longer than a dash gap or a worn spot; blind: a car stood there, or not looked at yet)
        const R = [], B = [], D = [], long = L.dash ? 15 : 6; let r = null, gap = null, pb = null;
        // The picture has the last word. The lane model runs its own lane's lines on across a junction, as a person would, though nothing is painted there: what it says (its answer for ALL paint, L.pb)
        // only counts where the picture shows at least something (worn paint, poor light), or where the strip never showed this line's paint at all (it lies beside it: far lines at night).
        const piece = (b, q) => { const u = b*BIN, v = q.rel, thr = need(q), see = L.dash ? 0 : L.pb.get(Math.floor(u))||0; if (pb != null && b - pb > 2) D.push([(pb+1)*BIN, u]); pb = b;
          if (v > thr || see >= 2 && (typ < 0.09 || v > thr*0.35)){ if (gap && u - gap >= long) B.push([gap, u]); gap = u + BIN; if (r && u - r[1] < (L.dash ? 0.6 : 2.1)) r[1] = u + BIN; else R.push(r = [u, u + BIN]); } else if (gap == null) gap = u; };
        for (const b of all) if (b*BIN > s - 40) piece(b, J.get(b));
        for (const [b, A] of [...Z.entries()].filter(([b]) => b*BIN > s + 9).sort((a, b) => a[0]-b[0])){ if (!A.J || A.Jn !== A.n){ A.J = judge(A); A.Jn = A.n; } piece(b, A.J); }
        if (gap != null && pb != null && (pb+1)*BIN - gap >= long) B.push([gap, (pb+1)*BIN]);
        L.runs = R.filter(q => q[1] - q[0] >= 1); L.bare = B; L.blind = D; L.known = pb == null ? null : [all.length ? Math.max(all[0]*BIN, s - 40) : s, (pb+1)*BIN];
        if (J.size > 400) for (const b of J.keys()) if (b*BIN < s - 120) J.delete(b); for (const M of [L.bins, L.pb]) if (M.size > 400) for (const b of M.keys()) if (b < s - 150) M.delete(b); } }

    // Lines that are followed but not shown: no paint after all, or faint marks beside a clear line, which are its own echo
    const hidden = L => !L.ok || L.out || L.paint === 0 || L.paint < 1 && lines.some(M => M !== L && M.ok && M.paint === 1 && !M.out && Math.abs(M.d - L.d) < (clearly(L) ? 1 : 2.6));
    // The lane model is quite sure that this is paint, look after look (of 255: real lines 163 and more, gutters up to 165), and as narrow as paint: worn yellow dashes hardly stand out in the picture, and still are what they are
    const clearly = L => L.seen >= 8 && L.mw > 0.3 && L.m/L.mw > 195 && !!L.kind && L.kind.wide < 0.34;
    // A new line is shown after three looks. If it soon turns out to be a seam or a gutter and stays that way, whoever kept it (the map) is told to forget it.
    // T.taken(): the numbers (as in T.lanes) of the lines taken back since the last call.
    let back = []; T.taken = () => { const b = back; back = []; return b; };
    function takeBack(L, end){ if (!L.edge && L.shown && L.shown <= 15 && (L.hid||0) >= (end ? L.shown + 1 : Math.max(8, 2*L.shown))){ back.push(leg*1000 + L.id); if (back.length > 200) back.shift(); L.shown = L.hid = 0; } }
    function count(){ for (const L of lines){ if (L.edge || !L.ok) continue; if (hidden(L)){ if (L.shown){ L.hid = (L.hid||0) + 1; takeBack(L); } } else { L.shown = (L.shown||0) + 1; L.hid = 0; } } }

    // A "line" that runs along the road's edge or behind it is the curb, the gutter or a joint in the sidewalk, unless it is clearly paint
    let rimNow = []; T.rims = () => rimNow;
    // Clear paint has the last word over a short piece of edge (a dark patch, a wet spot); a long one shows that the "paint" is not on the road.
    function sortEdges(){ for (const L of lines) L.out = !!L.outE; edgeSort(); for (const L of lines){ if (L.edge){ L.out = true; continue; } L.outE = !!L.out; if (L.rdN >= 3 && L.rd < 0.35) L.out = true;
        // a light strip half a metre wide is a concrete gutter, not paint; and a faint line close to a much clearer one is its echo (a bike lane has clear paint on both sides)
        // (real lines measure up to 0.35 m even ten metres to the side; so three metres of a strip clearly wider than that are enough: after a stop at a light little more has been judged)
        const k = L.kind; if (k && k.wide > 0.5 && k.two < 0.3 && k.len > (k.wide > 0.52 ? 3 : 6)) L.out = true;
        // paint is what the lane model is sure about (200 of 255 on real drives, rarely under 160). (Far to the side, at night, real ones go down to 120; beside the own lane none does.) Where it wavers and the picture shows hardly any light stripe, it is a tar joint or a
        // seam; where it wavers and the stripe is as wide as a gutter, it is one
        const m = L.mw ? L.m/L.mw : 255; L.faint = L.seen >= 5 && (m < (L.faint ? 165 : 155) && ((L.typ||0) < 0.25 || L.seen >= 8 && Math.abs(L.d - X[0]) < 4.5) || m < 160 && !!k && k.wide >= 0.35 && k.two < 0.3); if (L.faint) L.out = true; }
      for (const L of lines) if (!L.out && (L.typ||0) < 0.18 && lines.some(M => M !== L && M.ok && !M.out && M.paint === 1 && Math.abs(M.d - L.d) < 1.9 && M.typ > (L.typ||0)*2 && M.seen > 8)) L.out = true; }
    function edgeSort(){ rimNow = T.edge(); for (const L of lines){ if (L.edge) continue; const side = L.d > X[0] ? 1 : -1, k = L.kind, clear = k && L.paint === 1 && k.wide < 0.45 && k.typ > 0.2 && k.len > 20, paint = k && L.paint === 1 && k.wide < 0.34 && Math.abs(k.step) < k.typ*0.7 || clearly(L);
        const v = [], from = new Set(); for (const e of rimNow) if (e.side === side) for (const [z, d] of e.pts) if (z > s - 20 && z < s + 32){ v.push((L.d - d)*side); from.add(e); }
        if (v.length < 6){ if (L.rimS != null && s - L.rimS > 15){ L.rim = null; L.out = false; } continue; } const o = mid(v); L.rim = L.rim == null ? o : L.rim*0.8 + o*0.2; L.rimS = s;
        if (clear && L.rim > 0.3 && v.length < 18){ L.out = false; rimNow = rimNow.filter(e => !from.has(e)); continue; }
        L.out = L.rim > 0.35 || L.rim > -0.4 && !paint; } }
    // the lines ds metres and dth radians after the last look: [{L, a, b, c, f0, f1}] as r = a + b f + c f^2 (for drawing and the map)
    T.now = (ds = 0, dth = 0, all = false) => { if (!X) return []; const Y = Float64Array.from(X); let sN = s; if (ds || dth){ step(Y, ds, dth); sN = s + ds; } const S = shape(Y, sN), out = [];
      for (const L of lines){ if (L.edge && !all) continue; if (!all && s - Math.max(L.lastS, L.hidS ?? -1e9) > (Math.abs(L.d - X[0]) < 4.5 ? 35 : 15)) continue; if (!all && hidden(L)) continue; if (!all && L.paint == null && L.seen < 15 && Math.abs(L.d - X[0]) > 8) continue; /* far to the side and seen only now and then */ const f0 = 4, f1 = L.now ? clamp(Math.max(L.now.f1, 14), 14, 45) : 20, xs = [], ys = []; for (let f=f0; f<=f1; f+=2){ xs.push(f); ys.push(lineAt(S, L.d + (L.off||0), f)[0]); } const q = quad(xs, ys); out.push({L, a: q[0], b: q[1], c: q[2], f0, f1, at: f => lineAt(S, L.d + (L.off||0), f)[0]}); } return out; };
    T.sides = (ds = 0, dth = 0) => { if (!X || !rimNow.length) return []; const Y = Float64Array.from(X); let sN = s; if (ds || dth){ step(Y, ds, dth); sN = s + ds; } const S = shape(Y, sN), out = [];
      for (const e of rimNow){ const f0 = Math.max(4.5, e.s0 - sN), f1 = Math.min(36, e.s1 - sN); if (f1 - f0 < 4) continue; const xs = [], ys = [], at = f => lineAt(S, e.at(sN + f), f)[0]; for (let f=f0; f<=Math.min(f1, f0 + 24); f+=1.5){ xs.push(f); ys.push(at(f)); } const q = quad(xs, ys);
        out.push({id: 1e7 + e.id, a: q[0], b: q[1], c: q[2], f0, f1, at, yellow: false, dashed: false, dbl: false, curb: true, soft: !e.curb, seen: tLook, hits: e.pts.length, n: 20, now: true, paint: null, bare: null, blind: null, known: null, sure: Math.min(1, e.pts.length/15)}); } return out; };
    // Where the road really is open at the side: a side street or a driveway. The road was seen going on well past the place where its edge
    // runs before and after. (An edge that was only out of the picture is no opening; the map may join such a gap after the drive.)
    T.openings = (ds = 0, dth = 0) => { if (!X || !rimNow.length) return []; const Y = Float64Array.from(X); let sN = s; if (ds || dth){ step(Y, ds, dth); sN = s + ds; } const S = shape(Y, sN), out = [];
      for (const [side, R] of [[-1, RIM.l], [1, RIM.r]]){ const E1 = rimNow.filter(e => e.side === side); if (!E1.length) continue; let run = null; const flush = () => { if (run && run.n >= 3) out.push(run); run = null; };
        for (let b=Math.floor(sN + 4); b<=sN + 24; b++){ const z = b + 0.5, q = R.get(b), in_ = E1.some(e => z > e.s0 - 1 && z < e.s1 + 1); let e0 = null; for (const e of E1){ const o = z < e.s0 ? e.s0 - z : z - e.s1; if (o > 0 && o < 50 && (!e0 || o < e0.o)) e0 = {o, d: e.at(z < e.s0 ? e.s0 + 1 : e.s1 - 1)}; }
          if (!q || in_ || !e0 || q.on < 2 || q.on < q.n*0.6 || (q.open - e0.d)*side < 1.3){ flush(); continue; } if (!run) run = {gap: true, curb: true, id: null, f0: z - sN, f1: z - sN, n: 0, d: e0.d}; run.f1 = z - sN; run.n++; } flush(); }
      for (const g of out) g.at = f => lineAt(S, g.d, f)[0]; return out; };
    // the same lines the way the app draws and stores them: r = a + b f + c f^2, or at(f); paint: the painted stretches [from, to] ahead
    T.lanes = (ds, dth) => T.now(ds, dth).map(q => { const L = q.L, sN = s + (ds||0); return {id: leg*1000 + L.id, a: q.a, b: q.b, c: q.c, f0: q.f0, f1: q.f1, at: q.at, yellow: !!L.yellow, dashed: !!L.dash && !L.dbl, dbl: !!(L.dbl && L.yellow), dblKind: L.side < 0 ? 'dashed-left' : L.side > 0 ? 'dashed-right' : 'solid', curb: false, seen: L.lastT, hits: L.seen, n: L.now ? L.now.n : 0,
      now: !!L.now, paint: L.runs ? L.runs.map(r => [r[0] - sN, r[1] - sN]).filter(r => r[1] > -12) : null, bare: L.bare && L.bare.length ? L.bare.map(r => [r[0] - sN, r[1] - sN]).filter(r => r[1] > -12) : null, blind: L.blind && L.blind.length ? L.blind.map(r => [r[0] - sN, r[1] - sN]).filter(r => r[1] > -12) : null, known: L.known ? L.known.map(u => u - sN) : null, sure: Math.min(1, L.seen/8)}; }).concat(T.sides(ds, dth)).sort((a, b) => a.a - b.a);
    T.sd = i => Math.sqrt(at(H + i, H + i));
    T.bend = u => { if (!X) return 0; const [i, a] = knot(u); return X[2+i]*(1-a) + X[3+i]*a; };
    return T;
  }
  function quad(xs, ys){ const n = xs.length; let a = [0,0,0,0,0], b = [0,0,0]; for (let i=0;i<n;i++){ let p = 1; const x = xs[i]/10; for (let k=0;k<5;k++){ a[k] += p; if (k < 3) b[k] += p*ys[i]; p *= x; } } const A = [a[0]+1e-9, a[1], a[2], a[1], a[2]+1e-9, a[3], a[2], a[3], a[4]+1e-9], q = solve(Float64Array.from(A), Float64Array.from(b), 3); return q ? [q[0], q[1]/10, q[2]/100] : [ys[0], 0, 0]; }
  return {make, points, lens, quad};
})();
if (typeof module !== 'undefined') module.exports = ROAD;

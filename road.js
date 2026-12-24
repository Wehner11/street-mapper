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
  const G = 8, NK = 9, F0 = 3.5, FMAX = 62, wrap = a => Math.atan2(Math.sin(a), Math.cos(a)), clamp = (v, a, b) => v < a ? a : v > b ? b : v;
  const mid = a => { const s = a.slice().sort((x, y) => x-y); return s[s.length>>1]; };

  // ---- points of paint in the lane model's three maps (left line of my lane, right line, others), with sub-cell accuracy ----
  // Steep lines are read row by row, flat ones (far to the side) column by column: each where its edge is sharp.
  function points(E){
    const M = E.maps, c = E.crop, sx = c.w/160, sy = c.h/80, out = [];
    for (let ch=0; ch<3; ch++){ const o = ch*12800;
      for (let y=1; y<79; y++) for (let x=1; x<159; x++){ const i = o + y*160 + x, m = M[i]; if (m < 90) continue;
        const l = M[i-1], r = M[i+1], u = M[i-160], d = M[i+160];
        if (m >= l && m > r){ let a = x, b = x; while (a > 0 && x - a < 5 && M[o + y*160 + a-1] >= m*0.4) a--; while (b < 159 && b - x < 5 && M[o + y*160 + b+1] >= m*0.4) b++;
          if (b - a <= 4){ let s = 0, t = 0; for (let k=a;k<=b;k++){ s += M[o + y*160 + k]; t += M[o + y*160 + k]*(k + 0.5); } out.push([c.x + t/s*sx, c.y + (y + 0.5)*sy, m, ch, 0]); } }
        if (m >= u && m > d){ let a = y, b = y; while (a > 0 && y - a < 5 && M[o + (a-1)*160 + x] >= m*0.4) a--; while (b < 79 && b - y < 5 && M[o + (b+1)*160 + x] >= m*0.4) b++;
          if (b - a <= 3){ let s = 0, t = 0; for (let k=a;k<=b;k++){ s += M[o + k*160 + x]; t += M[o + k*160 + x]*(k + 0.5); } out.push([c.x + (x + 0.5)*sx, c.y + t/s*sy, m, ch, 1]); } } } }
    return out; }

  // picture -> road (car frame), same formulas as vision.js
  function lens(cam, tilt){ const cr = Math.cos(tilt.roll), sr = Math.sin(tilt.roll), c = Math.cos(tilt.pitch), s = Math.sin(tilt.pitch), cy = Math.cos(tilt.yaw||0), sy = Math.sin(tilt.yaw||0), k1 = cam.k1||0, cx = cam.vw/2, cv = cam.vh/2, h = tilt.h;
    return {ground(u, v){ let x = (u-cx)/cam.f, y = (v-cv)/cam.f; if (k1){ const m = 1 + k1*(x*x + y*y); x *= m; y *= m; } const X = x*cr - y*sr, Y = x*sr + y*cr, dn = Y*c + s; if (dn < 0.012) return null; const t = h/dn, fc = c - Y*s; return [(fc*cy + X*sy)*t, (X*cy - fc*sy)*t]; },
      picture(f, r){ const F = f*cy - r*sy, R = r*cy + f*sy, zc = F*c + h*s, yc = -F*s + h*c; if (zc < 0.3) return null; let x = R/zc, y = yc/zc; let X = x*cr + y*sr, Y = -x*sr + y*cr; if (k1){ const a0 = X, b0 = Y; for (let i=0;i<5;i++){ const m = 1 + k1*(X*X + Y*Y); X = a0/m; Y = b0/m; } } return [cx + X*cam.f, cv + Y*cam.f]; }}; }

  function solve(A, b, n){   // symmetric, positive definite (Cholesky); A is destroyed. Returns x and keeps the factor in A
    for (let j=0;j<n;j++){ let s = A[j*n+j]; for (let k=0;k<j;k++) s -= A[j*n+k]**2; if (!(s > 1e-12)) return null; const q = Math.sqrt(s); A[j*n+j] = q; for (let i=j+1;i<n;i++){ let t = A[i*n+j]; for (let k=0;k<j;k++) t -= A[i*n+k]*A[j*n+k]; A[i*n+j] = t/q; } }
    const x = Float64Array.from(b); for (let i=0;i<n;i++){ let t = x[i]; for (let k=0;k<i;k++) t -= A[i*n+k]*x[k]; x[i] = t/A[i*n+i]; } for (let i=n-1;i>=0;i--){ let t = x[i]; for (let k=i+1;k<n;k++) t -= A[k*n+i]*x[k]; x[i] = t/A[i*n+i]; } return x; }
  function inverse(P, n){ const A = Float64Array.from(P), I = new Float64Array(n*n), L = solve(A, new Float64Array(n), n); if (!L) return null; for (let c=0;c<n;c++){ const x = new Float64Array(n); x[c] = 1; for (let i=c;i<n;i++){ let t = x[i]; for (let k=c;k<i;k++) t -= A[i*n+k]*x[k]; x[i] = t/A[i*n+i]; } for (let i=n-1;i>=0;i--){ let t = x[i]; for (let k=i+1;k<n;k++) t -= A[k*n+i]*x[k]; x[i] = t/A[i*n+i]; } for (let i=0;i<n;i++) I[i*n+c] = x[i]; } return I; }

  function make(){
    let N = 0, X = null, P = null, s = 0, k0 = 0, lines = [], nextId = 1, looks = 0, lost = 0, leg = 1, lastU = null;
    // state: X = [x, psi, K bends at s = (k0 + i)*G ..., d of each line]; P its covariance
    const H = 2 + NK, dim = () => H + lines.length, at = (i, j) => P[i*N + j];
    const T = {get s(){ return s; }, get lines(){ return lines; }, get x(){ return X ? X[0] : 0; }, get psi(){ return X ? X[1] : 0; }, get looks(){ return looks; }, get leg(){ return leg; }};
    T.reset = () => { X = null; P = null; lines = []; looks = 0; lost = 0; leg++; };
    function begin(){ N = H; X = new Float64Array(N); P = new Float64Array(N*N); k0 = Math.floor(s/G); P[0] = 0.02**2; P[N+1] = 0.06**2; let v = 0.006**2;   // where it starts is zero by definition
      for (let i=0;i<NK;i++) for (let j=0;j<NK;j++) P[(2+i)*N + 2+j] = v + Math.min(i, j)*0.0022**2; lines = []; looks = 0; }
    function resize(keep, add){   // keep: which entries stay; add: variances of new entries at the end
      const n = keep.length + add.length, Q = new Float64Array(n*n), Y = new Float64Array(n); keep.forEach((a, i) => { Y[i] = X[a]; keep.forEach((b, j) => { Q[i*n+j] = P[a*N+b]; }); }); add.forEach(([v, val], i) => { const q = keep.length + i; Q[q*n+q] = v; Y[q] = val; }); X = Y; P = Q; N = n; }

    // the bend at distance u ahead of the car, and its share per knot
    const knot = u => { const q = (s + u)/G - k0, i = clamp(Math.floor(q), 0, NK-2); return [i, clamp(q - i, 0, 1)]; };
    // the car drove ds metres and turned dth (radians, right positive; null: not measured)
    T.move = (ds, dth, dt = 0.1) => { if (!X){ s += ds; return; } const n = N; let bend = 0; const w = new Float64Array(NK), m = Math.max(1, Math.ceil(ds/2)); for (let q=0;q<m;q++){ const [i, a] = knot((q + 0.5)*ds/m); w[i] += (1-a)*ds/m; w[i+1] += a*ds/m; } for (let i=0;i<NK;i++) bend += w[i]*X[2+i];
      const free = dth == null, turn = free ? bend : dth, p0 = X[1], p1 = p0 + turn - bend;
      X[0] += Math.sin((p0 + p1)/2)*ds; X[1] = p1; s += ds;
      // covariance: F = identity but x <- x + ds psi, psi <- psi - w.K
      const F = new Float64Array(n*n); for (let i=0;i<n;i++) F[i*n+i] = 1; F[1] = ds; if (!free) for (let i=0;i<NK;i++) F[n+2+i] = -w[i];
      const A = new Float64Array(n*n); for (let i=0;i<n;i++) for (let k=0;k<n;k++){ const f = F[i*n+k]; if (f) for (let j=0;j<n;j++) A[i*n+j] += f*P[k*n+j]; } const Q = new Float64Array(n*n); for (let i=0;i<n;i++) for (let k=0;k<n;k++){ const f = F[i*n+k]; if (f) for (let j=0;j<n;j++) Q[j*n+i] += A[j*n+k]*f; } P = Q;
      P[0] += (0.012*ds)**2 + 1e-6; P[n+1] += free ? (0.12*dt)**2 : (0.0008**2)*(1 + ds*0.3) + (0.02*dth)**2; for (let i=0;i<NK;i++) P[(2+i)*n+2+i] += 1e-10*ds; for (let i=H;i<n;i++) P[i*n+i] += (0.012**2)*ds;
      // knots behind the car go, new ones appear ahead
      while (Math.floor(s/G) > k0){ k0++; const last = 2 + NK - 1; const keep = [0, 1]; for (let i=1;i<NK;i++) keep.push(2+i); const tail = []; for (let i=H;i<N;i++) tail.push(i); const val = X[last], v = P[last*N+last], cov = Float64Array.from({length: N}, (_, j) => P[last*N+j]);
        const order = [...keep, last, ...tail], M = order.length, Y = new Float64Array(M), Q2 = new Float64Array(M*M); order.forEach((a, i) => { Y[i] = X[a]; order.forEach((b, j) => { Q2[i*M+j] = P[a*N+b]; }); }); X = Y; P = Q2; N = M; P[last*N+last] += 0.0022**2; }
      if (Math.abs(X[1]) > 0.5){ T.reset(); }   // turned off this road
    };

    // the middle of the road ahead in the car frame, every metre: f, r, direction
    function shape(Y = X, sNow = s){ const n = FMAX + 9, f = new Float64Array(n), r = new Float64Array(n), h = new Float64Array(n); let a = -Y[1], F = -Y[0]*Math.sin(Y[1]), R = -Y[0]*Math.cos(Y[1]); for (let i=0;i<n;i++){ f[i] = F; r[i] = R; h[i] = a; const q = (sNow + i + 0.5)/G - k0, j = clamp(Math.floor(q), 0, NK-2), t = clamp(q - j, 0, 1), k = Y[2+j]*(1-t) + Y[3+j]*t, m = a + k/2; F += Math.cos(m); R += Math.sin(m); a += k; } return {f, r, h, n}; }
    // where the line at distance d is, f metres ahead: [r, slope, metres along the road]
    function lineAt(S, d, f, hint){ let i = hint == null ? Math.max(0, Math.min(S.n-2, Math.floor(f))) : hint; const ff = j => S.f[j] - d*Math.sin(S.h[j]); while (i < S.n-2 && ff(i+1) < f) i++; while (i > 0 && ff(i) > f) i--; const a = ff(i), b = ff(i+1), t = (f - a)/((b - a)||1), ra = S.r[i] + d*Math.cos(S.h[i]), rb = S.r[i+1] + d*Math.cos(S.h[i+1]); return [ra + (rb - ra)*t, (rb - ra)/((b - a)||1), i + t]; }
    T.shape = shape; T.lineAt = lineAt;

    // One look of the lane model, taken at this very state (move() first). tilt: {pitch, roll, yaw, h}. Returns what it saw.
    T.look = (E, cam, tilt, opt = {}) => {
      const g = lens(cam, tilt), sp = opt.px || 2.2, h = tilt.h, ps = opt.pitchSd || 0.0012, raw = points(E), pts = [];
      for (const [u, v, m, ch, col] of raw){ const q = g.ground(u, v); if (!q || q[0] < F0 || q[0] > FMAX - 4 || Math.abs(q[1]) > 24) continue; pts.push({f: q[0], r: q[1], u, v, m, ch, col, w: 0, L: null}); }
      T.pts = pts; if (!X) begin(); looks++; lastU = {E, cam, tilt, g};
      if (!lines.length){   // the first look: my own two lines start it off
        for (const ch of [0, 1]){ const own = pts.filter(p => p.ch === ch && p.f < 22); if (own.length < 4) continue; const near = own.sort((a, b) => a.f - b.f).slice(0, Math.max(4, own.length>>1)), d = mid(near.map(p => p.r)) + 0; if (ch ? d < 0.5 || d > 3.8 : d > -0.5 || d < -3.8) continue; addLine(d, 0.4); } }
      const res = {n: pts.length, used: 0, pitch: 0}; let dp = 0;
      // a few rounds: who belongs to whom, then everything is moved to fit (points far off count less and less)
      const prior = inverse(P, N); if (!prior){ T.reset(); return res; } const X0 = Float64Array.from(X); let A = null;
      const live = lines.map((L, i) => i);
      for (let it=0; it<5; it++){ const n = N + 1, B = new Float64Array(n), S = shape(); A = new Float64Array(n*n);
        for (let i=0;i<N;i++){ let t = 0; for (let j=0;j<N;j++){ A[i*n+j] = prior[i*N+j]; t += prior[i*N+j]*(X0[j] - X[j]); } B[i] = t; } A[N*n+N] = 1/ps**2; B[N] = -dp/ps**2;
        res.used = 0;
        for (const p of pts){ let best = null, bi = -1, ba = null; for (const i of live){ const a = lineAt(S, X[H+i], p.f), slope = a[1], e = p.r - (a[0] + dp*(p.r/p.f - slope)*p.f*p.f/h), q = Math.abs(e); if (best == null || q < Math.abs(best)){ best = e; bi = i; ba = a; } }
          p.L = null; p.w = 0; p.e = best; if (best == null) continue; const slope = ba[1], sr = sp*p.f*Math.sqrt(h*h + (p.r - slope*p.f)**2)/(cam.f*h), sd = Math.hypot(sr, 0.03 + p.f*0.0035), gate = it < 1 ? Math.min(1.3, 0.55 + p.f*0.02) : Math.min(0.9, 0.35 + p.f*0.012); if (Math.abs(best) > gate) continue;
          const z = best/sd, w = 1/(1 + z*z/4)/(sd*sd)*(p.m/255)*(p.col ? 0.35 : 0.5); p.L = lines[bi]; p.w = w; p.sd = sd; p.u1 = ba[2]; res.used++;   // x0.5: neighbouring rows make the same mistakes
          // how this point moves with each unknown
          const J = [[0, -1], [1, -p.f]]; { const u = ba[2]; let q = 0; const C = {}; for (let m=0; m<u; m+=2){ const [i, a] = knot(m + 1), k = (u - m - 1)*2; if (k <= 0) break; C[i] = (C[i]||0) + k*(1-a); C[i+1] = (C[i+1]||0) + k*a; } for (const i in C) J.push([2 + +i, C[i]]); } J.push([H + bi, 1]); J.push([N, (p.r/p.f - slope)*p.f*p.f/h]);
          for (const [a, va] of J){ B[a] += w*va*best; for (const [b, vb] of J) A[a*n+b] += w*va*vb; } }
        const C = Float64Array.from(A), dX = solve(C, B, n); if (!dX) break; let mv = 0; for (let i=0;i<N;i++){ X[i] += dX[i]; if (i < 2 || i >= H) mv = Math.max(mv, Math.abs(dX[i])); } dp += dX[N]; if (it > 1 && mv < 0.004) break; }
      res.pitch = dp;
      if (A){ const n = N + 1, V = inverse(A, n); if (V){ const Q = new Float64Array(N*N); for (let i=0;i<N;i++) for (let j=0;j<N;j++) Q[i*N+j] = V[i*n+j]; P = Q; } }
      learn(pts, dp, h, tilt, cam); strips(E, cam, tilt, dp); kinds(); T.last = res; return res; };

    function addLine(d, sd){ const L = {id: nextId++, d, born: looks, seen: 0, n: 0, s0: s, s1: s, bins: new Map(), miss: new Map(), ok: false, own: [0, 0, 0], lastSeen: looks, lastS: s, leg}; const keep = []; for (let i=0;i<N;i++) keep.push(i); lines.push(L); resize(keep, [[sd*sd, d]]); return L; }
    function dropLine(i){ const keep = []; for (let k=0;k<N;k++) if (k !== H + i) keep.push(k); lines.splice(i, 1); resize(keep, []); }

    // how sure is the road's shape f metres ahead (metres, sideways)? every 4 m
    function shapeSd(){ const out = []; for (let f=0; f<=FMAX; f+=4){ const J = new Float64Array(H); J[0] = -1; J[1] = -f; for (let m=0; m<f; m+=2){ const [i, a] = knot(m + 1), k = Math.max(0, f - m - 1)*2; J[2+i] += k*(1-a); J[3+i] += k*a; } let v = 0; for (let i=0;i<H;i++) if (J[i]) for (let j=0;j<H;j++) if (J[j]) v += J[i]*P[i*N+j]*J[j]; out.push(Math.sqrt(Math.max(0, v))); } return f => out[Math.min(out.length-1, Math.round(f/4))]; }
    T.shapeSd = shapeSd;

    // after a look: which lines were seen and where; points nobody claimed may be a new line
    function learn(pts, dp, h, tilt, cam){
      const S = shape(); for (const [i, L] of lines.entries()) L.d = X[H+i];
      const got = new Map(); for (const p of pts) if (p.L && p.w){ let q = got.get(p.L); if (!q) got.set(p.L, q = {n: 0, bins: new Set(), f0: 99, f1: 0, ch: [0, 0, 0]}); q.n++; q.ch[p.ch]++; q.f0 = Math.min(q.f0, p.f); q.f1 = Math.max(q.f1, p.f); q.bins.add(Math.floor(s + p.u1)); }
      for (const L of lines){ const q = got.get(L); L.now = null; if (!q || q.n < 2) continue; L.now = q; L.seen++; L.n += q.n; L.lastSeen = looks; L.lastS = s; for (const b of q.bins) L.bins.set(b, (L.bins.get(b)||0) + 1); const t = q.ch[0] + q.ch[1] + q.ch[2]; for (let c=0;c<3;c++) L.own[c] = L.own[c]*0.9 + q.ch[c]/t*0.1; }
      // new lines: leftover points, each as its own distance d from the middle; a real line piles up at one d
      const left = [], sure = shapeSd(); for (const p of pts){ if (p.L) continue; const un = sure(p.f); if (un > 0.4 || lines.length && p.e != null && Math.abs(p.e) < 0.7 + 2*un) continue; const a = lineAt(S, 0, p.f), sl = a[1], r = p.r - dp*(p.r/p.f - sl)*p.f*p.f/h, d0 = (r - a[0])*Math.cos(Math.atan(sl)); left.push({p, d: d0, sd: Math.hypot(2.2*p.f*Math.hypot(h, d0)/(cam.f*h), 0.05 + p.f*0.006), b: Math.floor(s + a[2] - d0*Math.sin(Math.atan(sl)))}); }
      left.sort((a, b) => a.d - b.d); const used = new Set();
      for (;;){ let best = null; for (let i=0;i<left.length;i++){ if (used.has(left[i])) continue; const c = left[i].d, w = 0.3; let v = 0; const bins = new Set(); for (let j=i; j<left.length && left[j].d < c + 2*w; j++){ if (used.has(left[j])) continue; v += 1; bins.add(left[j].b); } if (!best || bins.size > best.k || bins.size === best.k && v > best.v) best = {c: c + w, v, k: bins.size}; }
        if (!best || best.k < 3 || best.v < 4) break; const G1 = left.filter(q => !used.has(q) && Math.abs(q.d - best.c) <= 0.35); G1.forEach(q => used.add(q)); left.filter(q => Math.abs(q.d - best.c) < 0.6).forEach(q => used.add(q)); if (G1.length < 3) continue;
        let sw = 0, sd = 0; for (const q of G1){ const w = 1/q.sd**2; sw += w; sd += w*q.d; } const d = sd/sw; if (lines.some(L => Math.abs(L.d - d) < 1.2)) continue; if (lines.length >= 14) break;
        const L = addLine(d, 0.25); L.now = {n: G1.length, bins: new Set(G1.map(q => q.b)), f0: Math.min(...G1.map(q => q.p.f)), f1: Math.max(...G1.map(q => q.p.f)), ch: [0,0,1]}; L.seen = 1; L.n = G1.length; for (const b of L.now.bins) L.bins.set(b, 1); }
      // trust: seen in several looks, over a good stretch. Forget: passed by without being seen again
      // Lane lines are at least 2.2 m apart; one that sits closer to a well-known line has to prove itself (a bike lane) or it is the same paint, misplaced
      for (const L of lines){ if (L.now) L.good = (L.good||0) + (L.now.f0 < 24 ? 1 : 0.3); const close = lines.some(M => M !== L && M.ok && Math.abs(M.d - L.d) < 2.2 && M.seen > L.seen);
        if (!L.ok && L.seen >= (close ? 12 : 3) && L.good >= (close ? 10 : 2) && L.bins.size >= (close ? 25 : 6) && L.seen >= (looks - L.born)*(close ? 0.7 : 0.3)) L.ok = true; }
      for (let i=lines.length-1;i>=0;i--){ const L = lines[i], gone = s - L.lastS, idle = looks - L.lastSeen; if (L.ok ? gone > 60 : idle > 6 || gone > 14) dropLine(i); }
      // two tracks of one line
      for (let i=lines.length-1;i>0;i--) for (let j=0;j<i;j++) if (Math.abs(lines[i].d - lines[j].d) < 0.7){ const a = lines[i].seen > lines[j].seen ? j : i, A = lines[a], B = lines[a === i ? j : i]; for (const [b, c] of A.bins) B.bins.set(b, (B.bins.get(b)||0) + c); B.seen += A.seen; B.ok = B.ok || A.ok; dropLine(a); break; }
    }
    // ---- what kind of paint is it? ----
    // For every line a strip of the road is laid out flat: half a metre along by 1.25 m across, light and colour against the asphalt
    // beside it, averaged over all looks that saw it (near ones count most). Once the car has passed, each piece is judged:
    // painted or bare, one stripe or two, white or yellow. A dashed line is one whose bare pieces come back regularly.
    const SN = 25, SW = 0.05, BIN = 0.5;
    function strips(E, cam, tilt, dp){
      const px = E.px; if (!px) return; const st = E.stride || 4, c = E.crop, g = lens(cam, {...tilt, pitch: tilt.pitch + dp}), S = shape(), W = E.pw || 640, HH = E.ph || 320, kx = W/c.w, ky = HH/c.h, prof = new Float32Array(SN*3);
      for (const L of lines){ if (!L.now && !L.ok) continue; const Z = L.strip || (L.strip = new Map()), far = Math.abs(L.d - X[0])*2.9, b0 = Math.ceil((s + Math.max(4, far - 6))/BIN), b1 = Math.floor((s + Math.max(27, Math.min(38, far + 9)))/BIN);
        for (let b=b0;b<=b1;b++){ const u = (b + 0.5)*BIN - s, i = Math.min(S.n-2, Math.floor(u)), t = u - i, fc = S.f[i] + (S.f[i+1]-S.f[i])*t, rc = S.r[i] + (S.r[i+1]-S.r[i])*t, a = S.h[i] + (S.h[i+1]-S.h[i])*t, sn = Math.sin(a), cs = Math.cos(a); let ok = true;
          for (let k=0;k<SN;k++){ const d = L.d + (k - (SN-1)/2)*SW, q = g.picture(fc - d*sn, rc + d*cs); if (!q){ ok = false; break; } const x = (q[0] - c.x)*kx - 0.5, y = (q[1] - c.y)*ky - 0.5, xi = Math.floor(x), yi = Math.floor(y); if (xi < 0 || yi < 0 || xi >= W-1 || yi >= HH-1){ ok = false; break; } const fx = x - xi, fy = y - yi, o = (yi*W + xi)*st, o2 = o + W*st;
            for (let q=0;q<3;q++) prof[k*3+q] = (px[o+q]*(1-fx) + px[o+st+q]*fx)*(1-fy) + (px[o2+q]*(1-fx) + px[o2+st+q]*fx)*fy; }
          if (!ok) continue; const w = 1/(1 + (u/8)**3); let A = Z.get(b); if (!A) Z.set(b, A = {w: 0, n: 0, p: new Float32Array(SN*3)}); A.w += w; A.n++; for (let k=0;k<SN*3;k++) A.p[k] += prof[k]*w; } } }
    // one piece of a strip: {rel: how much brighter than the asphalt on BOTH sides (paint is; the edge of the road is not),
    // step: how different the two sides are, at: where across, y: how yellow, two: [left, right] stripes or null}
    function judge(A){ const p = A.p, w = A.w, lum = new Float32Array(SN), side = (a, b) => [0,1,2].map(q => { const v = []; for (let k=a;k<=b;k++) v.push(p[k*3+q]/w); v.sort((x, y) => x-y); return v[v.length>>1]; }), Lm = c => c[0]*0.4 + c[1]*0.5 + c[2]*0.1;
      const BL = side(0, 4), BR = side(SN-5, SN-1), bl = Lm(BL), br = Lm(BR), base = BL.map((v, q) => (v + BR[q])/2), bm = (bl + br)/2, raw = k => (p[k*3]*0.4 + p[k*3+1]*0.5 + p[k*3+2]*0.1)/w; for (let k=0;k<SN;k++) lum[k] = (raw(Math.max(0, k-1)) + 2*raw(k) + raw(Math.min(SN-1, k+1)))/4;
      let m = 4; for (let k=4;k<SN-4;k++) if (lum[k] > lum[m]) m = k; const v = lum[m] - Math.max(bl, br), vm = lum[m] - bm;
      let two = null, bv = 0; for (let k=3;k<SN-3;k++){ const gap = Math.abs(k - m)*SW, z = lum[k] - bm; if (gap < 0.14 || gap > 0.5 || lum[k] < lum[k-1] || lum[k] < lum[k+1] || z < vm*0.4) continue; let dip = 1e9; for (let j=Math.min(k, m)+1;j<Math.max(k, m);j++) dip = Math.min(dip, lum[j] - bm); if (dip < z*0.8 && z > bv){ bv = z; two = k < m ? [k, m] : [m, k]; } }
      const col = [0,1,2].map(q => p[m*3+q]/w), ys = c => { const a = (c[0]+c[1])/2; return a < 8 ? 0 : (a - c[2])/a; }, tint = ys(base), y = ys(col) - (tint < 0 ? tint*Math.min(1, (base[0] + base[1])/120) : tint);
      let i = m, j = m; while (i > 0 && lum[i-1] - bm > vm/2) i--; while (j < SN-1 && lum[j+1] - bm > vm/2) j++;
      return {rel: v/(bm + 14), step: (br - bl)/(bm + 14), at: (m - (SN-1)/2)*SW, y, two: two && two.map(k => (k - (SN-1)/2)*SW), wide: (j - i + 1)*SW, n: A.n, w: A.w}; }
    // the finished pieces of a line behind (and just ahead of) the car: L.kind, and L.dash, L.yellow, L.dbl, L.paint (is it paint at all?)
    function kinds(){ for (const L of lines){ const Z = L.strip; if (!Z) continue; const J = L.J || (L.J = new Map());
        for (const [b, A] of Z){ if (b*BIN > s + 9) continue; J.set(b, judge(A)); if (b*BIN < s + 3.5) Z.delete(b); }
        const all = [...J.keys()].sort((a, b) => a-b).filter(b => b*BIN > s - 75), rs = all.map(b => J.get(b).rel).sort((a, b) => a-b); if (rs.length < 10) continue; const typ = Math.max(rs[Math.floor(rs.length*0.92)], (L.typ||0)*0.6), on = b => J.get(b).rel > Math.max(0.06, typ*0.38); L.typ = typ;
        // bare for more than 15 m: that is not a dashed line, the line stops there (a junction) and goes on later
        const bs = []; { let run = []; for (const b of all){ if (on(b)){ if (run.length*BIN < 15) bs.push(...run); run = []; bs.push(b); } else if (bs.length) run.push(b); } if (run.length*BIN < 10) bs.push(...run); }
        if (bs.length < 6){ L.paint = L.seen > 8 ? 0 : null; continue; }
        const O = bs.filter(on), fr = O.length/bs.length; let y = 0, yw = 0, two = 0, st = 0; const wd = [], sep = [], mids = [], at = []; for (const b of O){ const q = J.get(b); y += q.y*q.rel; yw += q.rel; wd.push(q.wide); at.push(q.at); st += q.step; if (q.two){ two++; sep.push(q.two[1] - q.two[0]); mids.push((q.two[0] + q.two[1])/2); } }
        let gaps = 0, run = 0, seen = 0; for (const b of bs){ if (on(b)){ if (run >= 3 && seen) gaps++; run = 0; seen++; } else run++; } const len = bs.length*BIN;
        L.kind = {fr, gaps, len, y: y/(yw||1), two: two/O.length, sep: sep.length ? mid(sep) : 0, mid: mids.length ? mid(mids) : 0, at: mid(at), wide: mid(wd), typ, step: st/O.length}; L.paint = typ > 0.09 ? 1 : typ < 0.05 ? 0 : 0.5;
        const v = fr < 0.7 && gaps >= 1 ? 1 : fr > 0.8 ? 0 : fr < 0.7 ? 0.7 : 0.4; L.dashV = L.dashV == null ? v : L.dashV*0.9 + v*0.1; L.dash = L.dash ? L.dashV > 0.4 : L.dashV > 0.6;
        const yl = L.kind.y, left = L.d < X[0]; L.yellow = L.yellow ? yl > (left ? 0.06 : 0.2) : yl > (left ? 0.1 : 0.28); L.dbl = L.dbl ? L.kind.two > 0.3 : L.kind.two > 0.5; L.off = L.dbl ? L.kind.mid : L.kind.at;   // the lane model follows the nearer stripe of a double line: its middle is L.off to the side
        if (J.size > 400) for (const b of J.keys()) if (b*BIN < s - 120) J.delete(b); } }

    // the lines ds metres and dth radians after the last look: [{L, a, b, c, f0, f1}] as r = a + b f + c f^2 (for drawing and the map)
    T.now = (ds = 0, dth = 0, all = false) => { if (!X) return []; const Y = Float64Array.from(X); let sN = s; if (ds || dth){ let bend = 0; const [i, a] = knot(ds/2); bend = ds*(X[2+i]*(1-a) + X[3+i]*a); const p1 = Y[1] + (dth == null ? 0 : dth - bend); Y[0] += Math.sin((Y[1] + p1)/2)*ds; Y[1] = p1; sN = s + ds; } const S = shape(Y, sN), out = [];
      for (const L of lines){ if ((!L.ok || L.paint === 0) && !all) continue; const f0 = 4, f1 = L.now ? clamp(Math.max(L.now.f1, 14), 14, 45) : 20, xs = [], ys = []; for (let f=f0; f<=f1; f+=2){ xs.push(f); ys.push(lineAt(S, L.d + (L.off||0), f)[0]); } const q = quad(xs, ys); out.push({L, a: q[0], b: q[1], c: q[2], f0, f1, at: f => lineAt(S, L.d + (L.off||0), f)[0]}); } return out; };
    T.sd = i => Math.sqrt(at(H + i, H + i));
    T.bend = u => { if (!X) return 0; const [i, a] = knot(u); return X[2+i]*(1-a) + X[3+i]*a; };
    return T;
  }
  function quad(xs, ys){ const n = xs.length; let a = [0,0,0,0,0], b = [0,0,0]; for (let i=0;i<n;i++){ let p = 1; const x = xs[i]/10; for (let k=0;k<5;k++){ a[k] += p; if (k < 3) b[k] += p*ys[i]; p *= x; } } const A = [a[0]+1e-9, a[1], a[2], a[1], a[2]+1e-9, a[3], a[2], a[3], a[4]+1e-9], q = solve(Float64Array.from(A), Float64Array.from(b), 3); return q ? [q[0], q[1]/10, q[2]/100] : [ys[0], 0, 0]; }
  return {make, points, lens, quad};
})();
if (typeof module !== 'undefined') module.exports = ROAD;

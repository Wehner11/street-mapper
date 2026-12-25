// Where the car is and which way it points, at any moment: GPS (about once a second, half a second late) carried
// forward with the phone's motion sensors (sixty times a second).
//
// Heading: the phone's own attitude (gyroscope + gravity) follows every turn at once but doesn't know where north is;
// the GPS course knows north but arrives late and only while driving. So: heading = attitude + a slowly learned offset.
// Speed: the GPS speed of the last fix plus what the accelerometer felt since (braking shows up at once).
// Position: the car is moved along that heading at that speed. A fix is compared with where the car was when the fix
// was taken, not when it arrived; the difference is bled in smoothly, so lines never jump.
const NAV = (() => {
  const wrap = a => Math.atan2(Math.sin(a), Math.cos(a)), D = Math.PI/180, KEEP = 6000, N = {};
  let S; // H: path [t, e, n, heading]; R: attitude [t, rel]; A: accelerometer [t, summed-up speed change]
  N.reset = () => { S = {H: [], R: [], A: [], off: null, v: 0, pv: 0, tf: 0, ptf: 0, acc: 0, C: null, want: {e:0, n:0}, shift: {e:0, n:0}, ease: {e:0, n:0}, fixes: 0, rate: 0, course: null, crate: 0, bad: 0, far: 0, att: null, last: null, U: null, T: [], tu: 0, sg: 0, sgN: 0, un: 0, cxy: 0, cxx: 0, flip: 1, tr: 0, pe: 0, pt: 0, own: false}; };
  N.reset();
  const trim = (A, t) => { while (A.length > 2 && t - A[0][0] > KEEP) A.shift(); };
  const idx = (A, t) => { let lo = 0, hi = A.length - 1; if (t >= A[hi][0]) return hi; if (t <= A[0][0]) return 0; while (hi - lo > 1){ const m = (lo + hi) >> 1; if (A[m][0] <= t) lo = m; else hi = m; } return lo; };
  const near = (A, t) => { if (!A.length) return null; const i = idx(A, t); return i+1 < A.length && Math.abs(A[i+1][0] - t) < Math.abs(A[i][0] - t) ? A[i+1] : A[i]; };
  // the way the back camera looks, from the browser's attitude angles (radians clockwise; zero is anywhere)
  N.up = (beta, gamma) => Math.asin(Math.max(-1, Math.min(1, -Math.cos(beta*D)*Math.cos(gamma*D))));
  N.look = (alpha, beta, gamma) => { const a = alpha*D, b = beta*D, g = gamma*D;
    return Math.atan2(-Math.cos(a)*Math.sin(g) - Math.sin(a)*Math.sin(b)*Math.cos(g), -Math.sin(a)*Math.sin(g) + Math.cos(a)*Math.sin(b)*Math.cos(g)); };
  const felt = t => { const A = S.A; if (A.length < 5 || t - A[A.length-1][0] > 500) return null; return near(A, t)[1]; };
  // speed at time t from the last fix on (or between the last two fixes, where both ends are known)
  const speedAt = t => {
    if (t >= S.tf || !S.ptf){ const a = felt(t), b = felt(S.tf); if (S.v < 0.6 && !(a != null && b != null && a - b > 0.5)) return 0; return Math.max(0, S.v + (a != null && b != null ? a - b : S.acc*Math.min(1.2, Math.max(0, (t - S.tf)/1000)))); }
    const k = Math.max(0, Math.min(1, (t - S.ptf)/Math.max(1, S.tf - S.ptf))), a = felt(t), b = felt(S.ptf), c = felt(S.tf);
    return Math.max(0, a != null && b != null && c != null ? S.pv + (a - b) + (S.v - S.pv - (c - b))*k : S.pv + (S.v - S.pv)*k); };
  const step = (L, t, h) => { const dt = Math.min(3, (t - L[0])/1000), dh = wrap(h - L[3]), m = L[3] + dh/2, s = speedAt((t + L[0])/2)*dt; return [t, L[1] + Math.sin(m)*s, L[2] + Math.cos(m)*s, h]; };
  const heading = t => { if (S.off != null && S.R.length && Math.abs(t - S.R[S.R.length-1][0]) < 400) return wrap(S.R[S.R.length-1][1] + S.off); 
    if (S.course != null) return wrap(S.course + S.crate*Math.min(1.5, Math.max(0, (t - S.tf)/1000)));   // GPS alone: keep turning the way it was turning
    return S.H.length ? S.H[S.H.length-1][3] : 0; };
  function advance(t){
    const H = S.H, L = H[H.length-1]; if (!L || t <= L[0]) return; const dt = Math.min(3, (t - L[0])/1000);
    H.push(step(L, t, heading(t))); trim(H, t);
    const k = 1 - Math.exp(-dt/0.8), q = Math.exp(-dt/0.35); let ce = (S.want.e - S.shift.e)*k, cn = (S.want.n - S.shift.n)*k; const c = Math.hypot(ce, cn), max = (1.5 + S.v*0.08)*dt; if (c > max){ ce *= max/c; cn *= max/c; }
    S.shift.e += ce; S.shift.n += cn; S.ease.e *= q; S.ease.n *= q;
  }
  // attitude event: rel = N.look(...), pitch = how far the camera looks up
  N.turn = (t, rel, pitch=0) => { const R = S.R, L = R[R.length-1]; if (L && t <= L[0]) return;
    if (L){ const r = wrap(rel - L[1])/Math.max(0.004, (t - L[0])/1000); S.rate += (r - S.rate)*Math.min(1, (t - L[0])/120); }
    R.push([t, rel, pitch]); trim(R, t); if (S.H.length && t - S.H[S.H.length-1][0] >= 15) advance(t); };
  // Which way is up? The browser's tilt angles lean by degrees when the car speeds up, brakes or takes a bend for a few
  // seconds: a phone can't tell that push from gravity. Here speed and turning are known. So the gyroscope carries "up" from
  // moment to moment, and two checks slowly keep it from drifting: sideways, what is felt must be speed times turning;
  // straight ahead, what was felt between two GPS fixes must be the change of speed between them (see N.fix).
  // G: acceleration with gravity, W: turning (degrees a second), both along the phone's x (right), y (top), z (toward you).
  // iPhones report acceleration with the opposite sign to the web standard; at rest that shows, and it goes for all of it.
  const dot = (a, b) => a[0]*b[0] + a[1]*b[1] + a[2]*b[2], norm = u => { const l = Math.hypot(...u) || 1; return u.map(q => q/l); };
  N.sense = (t, G, W, beta, gamma) => {
    const b = beta*D, g = gamma*D, O = [-Math.cos(b)*Math.sin(g), Math.sin(b), Math.cos(b)*Math.cos(g)], side = Math.sign(dot(G, O)); S.sg = S.sgN++ ? S.sg*0.98 + side*0.02 : side;
    const dt = Math.min(0.2, (t - S.tu)/1000); S.tu = t; if (!S.U || !(dt > 0)){ if (!S.U || dt < 0){ S.U = O; S.un = 0; } return; }
    const w = W.map(q => q*D), sg = S.sg < 0 ? -1 : 1, a = G.map(q => q*sg); let U = S.U; U = norm([U[0] - (w[1]*U[2] - w[2]*U[1])*dt, U[1] - (w[2]*U[0] - w[0]*U[2])*dt, U[2] - (w[0]*U[1] - w[1]*U[0])*dt]);
    const F = norm([U[2]*U[0], U[2]*U[1], U[2]*U[2] - 1]), R = [F[1]*U[2] - F[2]*U[1], F[2]*U[0] - F[0]*U[2], F[0]*U[1] - F[1]*U[0]];   // straight ahead and to the right, level with the ground
    S.tr += (-dot(w, U) - S.tr)*Math.min(1, dt/0.1); S.un += dt;
    const ahead = dot(a, F), v = S.tf ? speedAt(t) : 0, still = S.tf && S.v < 0.3 && v < 0.3 && Math.abs(S.tr) < 0.02 && Math.abs(ahead) < 0.6, er = Math.max(-0.35, Math.min(0.35, (dot(a, R) - v*S.tr)/9.81)), k = dt/Math.min(8, 0.5 + S.un);
    const kf = still ? dt/5 : 0, ef = still ? Math.max(-0.35, Math.min(0.35, ahead/9.81)) : 0, q = Math.min(S.pt, dt)*S.pe; S.pt = Math.max(0, S.pt - dt);
    S.U = norm(U.map((u, i) => u + R[i]*er*k + F[i]*(ef*kf + q)));
    S.T.push([t, Math.asin(Math.max(-1, Math.min(1, S.U[2]))), Math.atan2(-S.U[0], S.U[1])]); trim(S.T, t);
    const A = S.A, L = A[A.length-1]; if (!S.own){ S.own = true; A.length = 0; } A.push([t, (L && A.length ? L[1] : 0) + Math.max(-12, Math.min(12, ahead))*dt]); trim(A, t);
  };
  // how the camera is held at time t: down-tilt and lean, free of the car's push; null without those sensors
  const tilt = t => { const T = S.T; if (T.length < 5 || t - T[T.length-1][0] > 300 || t < T[0][0] - 50) return null; const q = near(T, t); return {pitch: q[1], roll: q[2]}; };
  // A camera picture is old by the time the page gets it (50 to 120 ms on a phone), the motion sensors are not: over a bump, or in a turn, the two don't belong together.
  // So everything asked for here is answered for `lag` ms earlier. How long that is shows on every bump: the lines in the picture say how far the tilt was off (off, radians),
  // and that is the speed of the tilting times the time in between. The same phone always has the same delay, so it is remembered (app.js).
  N.lag = 0; let Lg = {n: 0, xx: 0, xy: 0, k: 0};
  N.learnLag = (t, off) => { if (S.T.length < 9) return; const u = Math.min(t - N.lag, S.T[S.T.length-1][0] - 25), a = tilt(u - 25), b = tilt(u + 25); if (!a || !b || t - N.lag - u > 60) return; const w = (b.pitch - a.pitch)/0.05; if (Math.abs(w) > 0.4 || Math.abs(off) > 0.02) return;
    Lg.n++; Lg.xx += w*w; Lg.xy += w*off; if (Lg.n < 20 || Lg.xx < 0.02) return; const d = Math.max(-60, Math.min(60, -1000*Lg.xy/Lg.xx)); Lg.k++; N.lag = Math.max(0, Math.min(250, N.lag + d*Math.max(0.12, 1/Math.max(1, Lg.k - 2)))); Lg.n = Lg.xx = Lg.xy = 0; };
  N.lagSure = () => Lg.k >= 4;
  // A car dips its nose when it brakes and lifts it when it speeds up. That tilts the camera, but it is no slope of the road: taken for one, the road seemed to rise by half a degree before every stop sign,
  // and the curb across the street came out half a metre off. How far this car dips shows in the tilt itself, which then follows the push. Every GPS fix the last five seconds are looked at (less their
  // mean and trend, so hills hardly count); until the car has braked a few times, what is usual for a car goes for it.
  const NOD0 = -0.0026; let Nd = {xy: 0, xx: 0};                                          // radians of down-tilt for each m/s\u00b2 of speeding up
  const accel = t => { const A = S.A; if (A.length < 20 || t - 200 < A[0][0] || t > A[A.length-1][0] + 120) return null; const a = near(A, t - 180), b = near(A, t + 180), d = (b[0] - a[0])/1000; return d > 0.12 ? (b[1] - a[1])/d : null; };
  function learnNod(now){ const T = S.T, X = [], Y = []; if (!S.own || S.un < 10 || T.length < 60) return; for (let k=0;k<10;k++){ const u = now - 300 - k*500, a = accel(u); if (a == null || u - 260 < T[0][0]) return; let v = 0, n = 0; for (let i=idx(T, u - 250); i<T.length && T[i][0] < u + 250; i++){ v += T[i][1]; n++; } if (!n) return; X.push(a); Y.push(v/n); }
    const flat = A => { let m = 0, b = 0; for (const q of A) m += q/10; A.forEach((q, k) => b += (k - 4.5)*q/82.5); return A.map((q, k) => q - m - b*(k - 4.5)); }, x = flat(X), y = flat(Y); let xx = 0, xy = 0; for (let k=0;k<10;k++){ xx += x[k]*x[k]; xy += x[k]*y[k]; } if (xx < 2.5) return;   /* (steady driving says nothing about it) */ Nd.xy = Nd.xy*0.99 + xy; Nd.xx = Nd.xx*0.99 + xx; }
  N.dips = () => Math.max(-0.014, Math.min(0.006, (Nd.xy + 12*NOD0)/(Nd.xx + 12)));
  N.nod = t => { if (!S.own) return 0; const a = accel(t - N.lag); return a == null ? 0 : N.dips()*Math.max(-8, Math.min(6, a)); };   // how far down the push tilts the car at time t
  N.tilt = t => tilt(t - N.lag);
  // accelerometer event (device axes, gravity already taken out) with the attitude angles of that moment: its part along the way the camera looks
  N.push = (t, ax, ay, az, alpha, beta, gamma) => { if (S.own) return; const a = alpha*D, b = beta*D, g = gamma*D, ca = Math.cos(a), sa = Math.sin(a), cb = Math.cos(b), sb = Math.sin(b), cg = Math.cos(g), sg = Math.sin(g);
    ax *= S.flip; ay *= S.flip; az *= S.flip; const e = (ca*cg - sa*sb*sg)*ax - sa*cb*ay + (ca*sg + sa*sb*cg)*az, n = (sa*cg + ca*sb*sg)*ax + ca*cb*ay + (sa*sg - ca*sb*cg)*az, h = N.look(alpha, beta, gamma), f = e*Math.sin(h) + n*Math.cos(h);
    const A = S.A, L = A[A.length-1]; if (L && t <= L[0]) return; A.push([t, (L ? L[1] : 0) + (L && t - L[0] < 200 ? Math.max(-12, Math.min(12, f))*(t - L[0])/1000 : 0)]); trim(A, t); };
  // GPS fix: t = when it was taken (ms, same clock), now = when it arrived; metres; course in radians or null
  N.fix = (t, now, e, n, a, speed, course) => {
    t = Math.min(now, Math.max(now - 3000, t)); a = Math.max(2, a || 10); if (S.tf && t <= S.tf) return;
    advance(now); learnNod(now);
    let v = speed != null && speed >= 0 ? speed : null; const dt = S.tf ? (t - S.tf)/1000 : 0;
    if (v == null) v = S.last && dt > 0.3 ? S.v + (Math.min(60, Math.hypot(e - S.last.e, n - S.last.n)/dt) - S.v)*0.4 : S.v;
    S.acc = dt > 0.2 && dt < 3 ? S.acc + (Math.max(-6, Math.min(5, (v - S.v)/dt)) - S.acc)*0.6 : 0;
    { const f1 = felt(t), f0 = S.tf ? felt(S.tf) : null; if (speed != null && f0 != null && f1 != null && dt > 0.5 && dt < 3){ const x = f1 - f0, y = v - S.v;
        if (S.own){ S.pe = Math.max(-0.2, Math.min(0.2, (x - y)/(9.81*dt)))/Math.min(8, 1 + S.un*0.5); S.pt = 1; }                                                     // "up" was leaning: put it right over the next second
        else { S.cxy += x*y; S.cxx += x*x; if (S.cxx > 12){ if (S.cxy < -0.3*S.cxx){ S.flip = -S.flip; S.A = []; S.cxy = -S.cxy; } S.cxx *= 0.5; S.cxy *= 0.5; } } } }   // the accelerometer has to agree with GPS on what is speeding up
    S.pv = S.v; S.ptf = dt < 3 ? S.tf : 0; S.v = v; S.tf = t; S.last = {e, n};
    if (course != null && v > 1.5){ const c = S.course == null || !(dt > 0.3 && dt < 3) ? 0 : wrap(course - S.course)/dt; S.crate = Math.abs(c) > 0.7 ? 0 : S.crate*0.3 + c*0.7; if (Math.abs(S.crate) < 0.02) S.crate = 0; S.course = course; } else S.crate = 0;   // all there is without motion sensors
    const R = near(S.R, t), live = S.R.length > 0 && now - S.R[S.R.length-1][0] < 1000; if (!live) S.off = null;
    if (!S.H.length){ S.H = [[now, e, n, heading(now)]]; S.C = null; return; }
    // the speed between the last two fixes is known now: redo the path since then, and ease over to it
    if (S.ptf){ const H = S.H, L0 = H[H.length-1], i0 = Math.max(1, idx(H, S.ptf)); for (let i=i0; i<H.length; i++) H[i] = step(H[i-1], H[i][0], H[i][3]); const L1 = H[H.length-1]; S.ease.e += L0[1] - L1[1]; S.ease.n += L0[2] - L1[2]; }
    const Q = near(S.H, t), de = e - (Q[1] + S.want.e), dn = n - (Q[2] + S.want.n), d = Math.hypot(de, dn);
    const jump = () => { S.want.e += de; S.want.n += dn; S.shift = {...S.want}; S.ease = {e:0, n:0}; S.far = 0; S.C = null; };
    if (d > Math.max(40, a*3)){ if (++S.far >= 2 || !S.C) jump(); return; }                                                                 // a long pause or a tunnel: jump there
    S.far = 0;
    if (!live){ S.want.e += de*0.7; S.want.n += dn*0.7; return; }
    if (S.off == null){ if (course != null && v > 2.5){ S.off = wrap(course - R[1]); S.C = null; } S.want.e += de*0.7; S.want.n += dn*0.7; return; }
    // Kalman filter over (place east, place north, heading offset): each knows how unsure it is, and a place that keeps
    // drifting to one side corrects the heading too
    const m = near(S.H, S.ptf || t), De = Q[1] - m[1], Dn = Q[2] - m[2], V = (12*D/Math.max(3, v))**2;
    let C = S.C || [[a*a, 0, 0], [0, a*a, 0], [0, 0, V + (2*D)**2]];
    { const F = [[1, 0, Dn], [0, 1, -De], [0, 0, 1]], T = F.map(r => [0,1,2].map(j => r[0]*C[0][j] + r[1]*C[1][j] + r[2]*C[2][j])); C = T.map(r => F.map(f => r[0]*f[0] + r[1]*f[1] + r[2]*f[2]));
      const q = Math.max(0.2, Math.min(5, dt || 1)), qp = (0.06 + 0.006*v)**2*q; C[0][0] += qp; C[1][1] += qp; C[2][2] += (0.035*D)**2*q; }
    let x = [0, 0, 0]; const see = (h, z, r) => { const Ch = C.map(c => c[0]*h[0] + c[1]*h[1] + c[2]*h[2]), s = h[0]*Ch[0] + h[1]*Ch[1] + h[2]*Ch[2] + r, y = z - (h[0]*x[0] + h[1]*x[1] + h[2]*x[2]), K = Ch.map(c => c/s);
      x = x.map((q, i) => q + K[i]*y); C = C.map((c, i) => c.map((q, j) => q - K[i]*Ch[j])); };
    const rp = Math.max(1, a*0.4)**2*8; see([1, 0, 0], de, rp); see([0, 1, 0], dn, rp);                                                        // x8: GPS errors stay the same for many seconds, so ten fixes are not ten opinions
    if (course != null && v > 2.5){ const er = wrap(course - (R[1] + S.off)); if (Math.abs(er) > 0.9){ if (++S.bad >= 3){ S.off = wrap(S.off + er); S.C = null; S.bad = 0; return; } } else { S.bad = 0; see([0, 0, 1], er, V*2 + (S.rate*0.6)**2); } }   // three wild ones in a row: the phone was turned in its mount
    S.C = C; S.want.e += x[0]; S.want.n += x[1]; S.off = wrap(S.off + x[2]);
  };
  N.ok = () => S.H.length > 0;
  N.gyro = t => S.off != null && S.R.length > 0 && t - N.lag - S.R[S.R.length-1][0] < 400;
  // the heading now (the last one there is), or as it was up to 6 s ago
  const headingAt = t => S.off != null && S.R.length && t < S.R[S.R.length-1][0] ? wrap(near(S.R, t)[1] + S.off) : heading(t);
  N.heading = t => N.gyro(t) || S.course != null ? headingAt(t - N.lag) : null;     // null until the car has moved once
  N.rate = () => S.rate;                                 // how fast it turns right now (rad/s, right is positive)
  N.speed = t => speedAt(t - N.lag);
  // the pose at time t (now, or up to 6 s ago)
  N.at = t => { if (!S.H.length) return null; t -= N.lag; const L = S.H[S.H.length-1]; if (t > L[0] + 5) advance(t); const Q = near(S.H, t); return {e: Q[1] + S.shift.e + S.ease.e, n: Q[2] + S.shift.n + S.ease.n, hd: Q[3], v: speedAt(t)}; };
  // how far the camera turned between two moments: [to the right, upwards]; null without motion sensors
  N.moved = (t0, t1) => { t0 -= N.lag; t1 -= N.lag; const R = S.R; if (R.length < 2 || t0 < R[0][0] - 50 || t1 - R[R.length-1][0] > 300) return null; const a = near(R, t0), b = near(R, t1), p = tilt(t0), q = tilt(t1); return [wrap(b[1] - a[1]), p && q ? p.pitch - q.pitch : b[2] - a[2]]; };
  N.turned = (t0, t1) => { const m = N.moved(t0, t1); return m && m[0]; };
  return N;
})();
if (typeof module !== 'undefined') module.exports = NAV;

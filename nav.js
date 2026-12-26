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
  const beat = () => ({a: -1e9, t: null, P: 1000/60, line: null});
  let S; // H: path [t, e, n, heading]; R: attitude [t, rel]; A: accelerometer [t, summed-up speed change]
  N.reset = () => { N.aim = 0; S = {H: [], R: [], A: [], off: null, v: 0, pv: 0, tf: 0, ptf: 0, acc: 0, C: null, want: {e:0, n:0}, shift: {e:0, n:0}, ease: {e:0, n:0}, fixes: 0, rate: 0, course: null, crate: 0, bad: 0, far: 0, att: null, last: null, U: null, T: [], tu: 0, sg: 0, sgN: 0, un: 0, cxy: 0, cxx: 0, flip: 1, tr: 0, w: null, b: [0, 0, 0], gy: 0, gp: 0, gr: 0, gt: -1e9, gl: 0, z: 0, odd: 0, own: false, fb: 0, K: null, r: 0.03, sn: 0, ck: beat(), co: beat(), hold: null, gone: 0}; };
  N.reset();
  const trim = (A, t) => { while (A.length > 2 && t - A[0][0] > KEEP) A.shift(); };
  const idx = (A, t) => { let lo = 0, hi = A.length - 1; if (t >= A[hi][0]) return hi; if (t <= A[0][0]) return 0; while (hi - lo > 1){ const m = (lo + hi) >> 1; if (A[m][0] <= t) lo = m; else hi = m; } return lo; };
  const near = (A, t) => { if (!A.length) return null; const i = idx(A, t); return i+1 < A.length && Math.abs(A[i+1][0] - t) < Math.abs(A[i][0] - t) ? A[i+1] : A[i]; };
  // the reading at time t between the two next to it (the sensors speak sixty times a second: on the highway the car goes half a metre in between). turn: the column that is an angle
  const between = (A, t, turn = -1) => { if (!A.length) return null; const i = idx(A, t), a = A[i], b = A[i+1]; if (!b || t <= a[0]) return a; const k = Math.min(1, (t - a[0])/(b[0] - a[0])); return a.map((v, j) => v + (j === turn ? wrap(b[j] - v) : b[j] - v)*k); };
  // the way the back camera looks, from the browser's attitude angles (radians clockwise; zero is anywhere)
  N.up = (beta, gamma) => Math.asin(Math.max(-1, Math.min(1, -Math.cos(beta*D)*Math.cos(gamma*D))));
  N.look = (alpha, beta, gamma) => { const a = alpha*D, b = beta*D, g = gamma*D;
    return Math.atan2(-Math.cos(a)*Math.sin(g) - Math.sin(a)*Math.sin(b)*Math.cos(g), -Math.sin(a)*Math.sin(g) + Math.cos(a)*Math.sin(b)*Math.cos(g)); };
  const felt = t => { const A = S.A; if (A.length < 5 || t - A[A.length-1][0] > 500) return null; return between(A, t)[1]; };
  // Speed. GPS tells it once a second, a little wrong each time (0.1 to 0.3 m/s) and late: what an iPhone gives is the middle of the last two seconds or so (1,000 fixes of a real drive: 0.8 s behind the place), so
  // while the car brakes for a light it is up to 2 m/s too high. The accelerometer feels every change at once, but does not know the speed itself, and gravity leaks into it when "up" leans a little (fb, m/s2).
  // Together they know the speed to a few cm/s: a Kalman filter over speed, leak and delay (N.late, seconds). The delay is learned as soon as the car brakes or speeds up for the first time, and kept for the next drive.
  // (The first drive starts from what was measured on an iPhone 15: 0.8 s. With a wrong first guess the speed was half a metre a second off in the first speeding-up, and what was painted then smeared.)
  N.late = 0.5; N.aim = 0;
  function speedFix(t, z, dt){
    const f1 = felt(t), f0 = S.tf ? felt(S.tf) : null, fresh = () => { const first = !S.K && !N.lateSure, iPhone = S.own && S.sg < -0.5; if (first && iPhone) N.late = 0.8; S.K = [[0.3, 0, 0], [0, 0.09, 0], [0, 0, S.K ? S.K[2][2] : N.lateSure ? 0.02 : iPhone ? 0.04 : 0.16]]; return z; };
    if (f1 == null || f0 == null || !S.K || !(dt > 0.05 && dt < 5)) return fresh();
    // on to this fix, by what was felt since the last one
    const v0 = Math.max(0, S.v + f1 - f0), K = S.K, P = [[K[0][0] - 2*dt*K[0][1] + dt*dt*K[1][1] + 0.006*dt, K[0][1] - dt*K[1][1], K[0][2] - dt*K[1][2]], [0, K[1][1] + 0.0002*dt, K[1][2]], [0, 0, K[2][2] + 1e-6]]; P[1][0] = P[0][1]; P[2][0] = P[0][2]; P[2][1] = P[1][2]; if (z == null){ S.K = P; return v0; }   // (a fix that tells no speed: carried on by what was felt, and less sure than before)
    // what GPS should say then: the mean of the last seconds. (A car stands or goes forward: no speed below zero)
    const said = L => { let q = 0, n = 0, u = 0; for (let k=0;k<12;k++){ const a = 2*L*(k + 0.5)/12, v = v0 - f1 + felt(t - a*1000); if (v > 0){ q += v; n++; u += a; } } return [q/12, n/12, u/12]; };
    const L = N.late, [q, hv, hb] = said(L), H = [hv, hb, (said(L + 0.1)[0] - said(Math.max(0, L - 0.1))[0])/(L >= 0.1 ? 0.2 : 0.1 + L)], G = P.map(p => p[0]*H[0] + p[1]*H[1] + p[2]*H[2]), own = H[0]*G[0] + H[1]*G[1] + H[2]*G[2], y0 = z - q, sd = Math.sqrt(own + S.r);
    if (Math.abs(y0) > 5*sd && Math.abs(y0) > 1.2){ if (++S.sn >= 3){ S.sn = 0; return fresh(); } } else S.sn = 0;   // one wild figure is passed over, three in a row are believed
    const y = Math.max(-3*sd, Math.min(3*sd, y0)); S.r += (Math.max(0.006, Math.min(0.3, y*y - own)) - S.r)*0.03;
    const g = G.map(p => p/(own + S.r)), db = g[1]*y; N.late = Math.max(0, Math.min(1.6, L + g[2]*y)); S.K = P.map((p, i) => p.map((c, j) => c - g[i]*G[j])); S.fb += db;
    for (let i=S.A.length-1; i>=0 && S.A[i][0] > t; i--) S.A[i][1] -= db*(S.A[i][0] - t)/1000;   // (what was felt since then, with the leak as it is known now)
    if (S.K[2][2] < 0.006) N.lateSure = true;
    return Math.max(0, v0 + g[0]*y); }
  // speed at time t from the last fix on (or between the last two fixes, where both ends are known)
  const speedAt = t => {
    if (t >= S.tf || !S.ptf){ const a = felt(t), b = S.fs ?? felt(S.tf); if (S.v < 0.6 && !(a != null && b != null && a - b > 0.5)) return 0; return Math.max(0, S.v + (a != null && b != null ? a - b : S.acc*Math.min(1.2, Math.max(0, (t - S.tf)/1000)))); }
    const k = Math.max(0, Math.min(1, (t - S.ptf)/Math.max(1, S.tf - S.ptf))), a = felt(t), b = felt(S.ptf), c = felt(S.tf);
    return Math.max(0, a != null && b != null && c != null ? S.pv + (a - b) + (S.v - S.pv - (c - b))*k : S.pv + (S.v - S.pv)*k); };
  const step = (L, t, h) => { const dt = Math.min(3, (t - L[0])/1000), dh = wrap(h - L[3]), m = L[3] + dh/2, s = speedAt((t + L[0])/2)*dt; return [t, L[1] + Math.sin(m)*s, L[2] + Math.cos(m)*s, h]; };
  const heading = t => { if (S.off != null && S.R.length && Math.abs(t - S.R[S.R.length-1][0]) < 400) return wrap(S.R[S.R.length-1][1] + S.off); 
    if (S.course != null) return wrap(S.course + S.crate*Math.min(1.5, Math.max(0, (t - S.tf)/1000)));   // GPS alone: keep turning the way it was turning
    return S.H.length ? S.H[S.H.length-1][3] : 0; };
  // The way GPS wants to move the car (want) comes in bit by bit while it drives, spread over the distance: 5 cm for each metre, once it has driven a little. A car that stands stays where it is: at a red light GPS
  // pushed it a metre to and fro, and the stop line and the crosswalk were on the map twice, before the stop and after it. (Only with an accelerometer: GPS alone notices too late that the car has stopped, and has to put that right)
  function advance(t){
    const H = S.H, L = H[H.length-1]; if (!L || t <= L[0]) return; const dt = Math.min(3, (t - L[0])/1000);
    H.push(step(L, t, heading(t))); trim(H, t);
    const k = 1 - Math.exp(-dt/0.8), sure = S.own && S.gone > 60, q = Math.exp(-dt/(sure ? 0.8 : 0.35)); let ce = (S.want.e - S.shift.e)*k, cn = (S.want.n - S.shift.n)*k; const c = Math.hypot(ce, cn), max = (sure ? S.v*0.05 : 1.5 + S.v*0.08)*dt; S.gone += S.v*dt; if (c > max){ ce *= max/c; cn *= max/c; }
    S.shift.e += ce; S.shift.n += cn; S.ease.e *= q; S.ease.n *= q;
  }
  // attitude event: rel = N.look(...), pitch = how far the camera looks up
  // The gyroscope knows the turn from one moment to the next, the attitude angles know it over many seconds; how much either trembles differs from phone to phone. It shows in the difference between the two
  // (attitude less added-up gyroscope): if that jumps to and fro, the angles tremble; if it wanders off, the gyroscope does (sampled too seldom for the shaking of the car). So each gets the say it deserves (S.gain).
  // And where the attitude suddenly says something else though nothing turned (the phone has put its own zero right), its zero moves, not the car.
  const E = []; let v1 = 0, v8 = 0, vn = 0;
  const trust = (e, dt) => { E.push(e); if (E.length > 9) E.shift(); const m = E.length; if (m < 9) return dt/1.5; const a = wrap(e - E[m-2])**2, b = wrap(e - E[0])**2, w = 1/Math.min(300, ++vn); v1 += (a - v1)*w; v8 += (b - v8)*w; if (vn < 30) return dt/1.5;
    const q = Math.max(0, (v8 - v1)/7), n = Math.max(1e-14, (v1 - q)/2), r = q/n; return Math.max(dt/1.5, Math.min(1, (Math.sqrt(r*r + 4*r) - r)/2)); };
  const turnAt = (t, rel, pitch=0) => { const R = S.R, L = R[R.length-1]; if (L && t <= L[0]) return; if (!L){ E.length = 0; v1 = v8 = vn = 0; }
    if (t - S.gt < 100){ const g = S.gy + S.tr*Math.max(0, Math.min(0.05, (t - S.gt)/1000)); if (L && t - L[0] < 150 && S.gl != null){ const p = wrap(L[1] + g - S.gl), i = wrap(rel - S.z - p); if (Math.abs(i) < 0.05){ S.odd = 0; S.gain = trust(wrap(rel - S.z - g), (t - L[0])/1000); rel = wrap(p + i*S.gain); } else { E.length = 0; if (++S.odd >= 6){ S.z = wrap(S.z + i); S.odd = 0; } rel = p; } } else { E.length = 0; rel = wrap(rel - S.z); } S.gl = g; } else { S.gl = null; rel = wrap(rel - S.z); }
    if (L){ const r = wrap(rel - L[1])/Math.max(0.004, (t - L[0])/1000); S.rate += (r - S.rate)*Math.min(1, (t - L[0])/120); }
    R.push([t, rel, pitch]); trim(R, t); if (S.H.length && t - S.H[S.H.length-1][0] >= 15) advance(t); };
  // When was a reading taken? Safari takes one sixty times a second and sends each one to the page. While the page is busy (an AI's answer, a big drawing) they wait in line, and then all come at once: taken for readings
  // of that moment, a tenth of a second of bumps was squeezed into nothing, and the tilt was off by up to a degree. So every reading gets back the moment it was taken at: one that comes right behind another was waiting in
  // line, so it was taken one beat after it (the beat, P ms, is measured); one that comes on its own was taken just now. The first one after a gap may be either, because other browsers leave out what came meanwhile:
  // that shows with the next one, so it is held until then, or until somebody asks. The attitude angles come right behind the reading of the same moment.
  const taken = (c, a) => { const gap = a - c.a; c.a = a; if (c.t == null || gap > 3000) return c.t = a; if (gap < c.P*0.5) return c.t = Math.min(a, c.t + c.P); if (gap < c.P*1.6) c.P += (gap - c.P)*0.02; return c.t = Math.min(a, Math.max(a - c.P*0.6, c.t + c.P + (a - c.t - c.P)*0.05)); };
  const decide = line => { const h = S.hold, c = S.ck; S.hold = null; c.t = line ? Math.min(h.a, c.t + c.P) : h.a; feel(c.t, h.G, h.W, h.beta, h.gamma); for (const q of h.turns) turnAt(c.t, q[0], q[1]); };
  const due = () => { if (S.hold) decide(S.ck.line == null ? S.sg < 0 : S.ck.line > 0.5); };   // (asked before it shows: as it mostly was on this phone so far; iPhones let them wait in line)
  N.sense = (a, G, W, beta, gamma) => { const c = S.ck, gap = a - c.a; if (S.hold){ const line = gap < c.P*0.5; c.line = (c.line == null ? line ? 1 : 0 : c.line*0.7 + (line ? 0.3 : 0)); decide(line); }
    if (c.t != null && gap > c.P*1.6 && gap < 3000){ c.a = a; S.hold = {a, G, W, beta, gamma, turns: []}; return; } feel(taken(c, a), G, W, beta, gamma); };
  N.turn = (a, rel, pitch=0) => { const c = S.ck, same = a - c.a < c.P*0.5; if (S.hold && same){ S.hold.turns.push([rel, pitch]); return; } turnAt(same && c.t != null ? c.t : taken(S.co, a), rel, pitch); };
  N.onFelt = null;   // called with the moment of every reading (app.js: how the phone leans)
  // Which way is up? The browser's tilt angles lean by degrees when the car speeds up, brakes or takes a bend for a few
  // seconds: a phone can't tell that push from gravity. Here speed and turning are known. So the gyroscope carries "up" from
  // moment to moment, and two checks slowly keep it from drifting: sideways, what is felt must be speed times turning;
  // straight ahead, what was felt between two GPS fixes must be the change of speed between them (see N.fix).
  // G: acceleration with gravity, W: turning (degrees a second), both along the phone's x (right), y (top), z (toward you).
  // iPhones report acceleration with the opposite sign to the web standard; at rest that shows, and it goes for all of it.
  const dot = (a, b) => a[0]*b[0] + a[1]*b[1] + a[2]*b[2], norm = u => { const l = Math.hypot(...u) || 1; return u.map(q => q/l); };
  const down = U => Math.asin(Math.max(-1, Math.min(1, U[2]))), lean = U => Math.atan2(-U[0], U[1]);
  // (standing: nothing pushes the car, so whatever seems to pull it back is "up" leaning, however much that is. Only what feels like driving off may be just that)
  function feel(t, G, W, beta, gamma){
    const b = beta*D, g = gamma*D, O = [-Math.cos(b)*Math.sin(g), Math.sin(b), Math.cos(b)*Math.cos(g)], side = Math.sign(dot(G, O)); S.sg = S.sgN++ ? S.sg*0.98 + side*0.02 : side;
    const dt = Math.min(0.2, (t - S.tu)/1000); S.tu = t; if (!S.U || !(dt > 0)){ if (!S.U || dt < 0){ S.U = O; S.un = 0; } return; }
    const w0 = W.map((q, i) => q*D - S.b[i]), w = S.w && dt < 0.25 ? w0.map((q, i) => (q + S.w[i])/2) : w0, sg = S.sg < 0 ? -1 : 1, a = G.map(q => q*sg); let U = S.U; const U0 = U; U = norm([U[0] - (w[1]*U[2] - w[2]*U[1])*dt, U[1] - (w[2]*U[0] - w[0]*U[2])*dt, U[2] - (w[0]*U[1] - w[1]*U[0])*dt]); S.gp += down(U) - down(U0); S.gr += wrap(lean(U) - lean(U0));   /* (what was turned, without the slow corrections below) */
    // the way the car goes, and to the right of it, level with the ground. (N.aim: how far the phone points to the right of the car's way. 5° off, a bend's push would look like braking, and speeding up like leaning)
    const F0 = norm([U[2]*U[0], U[2]*U[1], U[2]*U[2] - 1]), R0 = [F0[1]*U[2] - F0[2]*U[1], F0[2]*U[0] - F0[0]*U[2], F0[0]*U[1] - F0[1]*U[0]], ca = Math.cos(N.aim), sa = Math.sin(N.aim), F = F0.map((q, i) => q*ca - R0[i]*sa), R = R0.map((q, i) => q*ca + F0[i]*sa);
    S.w = w0; S.gy += -dot(w, U)*dt; S.gt = t; S.tr += (-dot(w0, U) - S.tr)*Math.min(1, dt/0.1); S.un += dt;
    const ahead = dot(a, F), v = S.tf ? speedAt(t) : 0, still = S.tf && S.v < 0.3 && v < 0.3 && Math.abs(S.tr) < 0.02 && ahead < 0.6, er = Math.max(-0.35, Math.min(0.35, (dot(a, R) - v*S.tr)/9.81)), k = dt/Math.min(8, 0.5 + S.un);
    const kf = still ? dt/5 : 0, ef = still ? Math.max(-0.35, Math.min(0.35, ahead/9.81)) : 0, pe = Math.max(-0.2, Math.min(0.2, S.fb/9.81)), q = still ? 0 : pe*dt/Math.min(5, 1 + S.un*0.5); S.fb += still ? (ahead - S.fb)*dt/2 : -9.81*q;
    // Every gyroscope drifts a little, always the same way (some hundredths of a degree a second). If "up" has to be put right to the same side again and again, that is why: so the drift is learned and taken out (S.b).
    // Turning about "up" itself doesn't show there; the attitude angles look after that (N.turn)
    if (S.un > 10){ const g = dt/(8*Math.max(15, Math.min(150, S.un*0.7))), a = er*g, f = (still ? ef : pe)*g, x = R.map((r, i) => r*a + F[i]*f), c = [U[1]*x[2] - U[2]*x[1], U[2]*x[0] - U[0]*x[2], U[0]*x[1] - U[1]*x[0]]; S.b = S.b.map((v, i) => Math.max(-0.005, Math.min(0.005, v + c[i]))); }
    S.U = norm(U.map((u, i) => u + R[i]*er*k + F[i]*(ef*kf + q)));
    S.T.push([t, down(S.U), lean(S.U), S.gp, S.gr]); trim(S.T, t);
    const A = S.A, L = A[A.length-1]; if (!S.own){ S.own = true; A.length = 0; S.fs = null; } A.push([t, (L && A.length ? L[1] : 0) + Math.max(-12, Math.min(12, ahead - S.fb))*dt]); trim(A, t);
    if (N.onFelt) N.onFelt(t + N.lag); }
  // how the camera is held at time t: down-tilt and lean, free of the car's push; null without those sensors
  const tilt = t => { const T = S.T; if (T.length < 5 || t - T[T.length-1][0] > 300 || t < T[0][0] - 50) return null; const q = between(T, t); return {pitch: q[1], roll: q[2]}; };
  // A camera picture is old by the time the page gets it (50 to 120 ms on a phone), the motion sensors are not: over a bump, or in a turn, the two don't belong together.
  // So everything asked for here is answered for `lag` ms earlier. How long that is shows on every bump: the lines in the picture say how far the tilt was off (off, radians),
  // and that is the speed of the tilting times the time in between. The same phone always has the same delay, so it is remembered (app.js).
  N.lag = 0; let Lg = {n: 0, xx: 0, xy: 0, k: 0};
  N.learnLag = (t, off) => { due(); if (S.T.length < 9) return; const u = Math.min(t - N.lag, S.T[S.T.length-1][0] - 25), a = tilt(u - 25), b = tilt(u + 25); if (!a || !b || t - N.lag - u > 60) return; const w = (b.pitch - a.pitch)/0.05; if (Math.abs(w) > 0.4 || Math.abs(off) > 0.02) return;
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
  N.nod = t => { due(); if (!S.own) return 0; const a = accel(t - N.lag); return a == null ? 0 : N.dips()*Math.max(-8, Math.min(6, a)); };   // how far down the push tilts the car at time t
  N.tilt = t => { due(); return tilt(t - N.lag); };
  // accelerometer event (device axes, gravity already taken out) with the attitude angles of that moment: its part along the way the camera looks
  N.push = (t, ax, ay, az, alpha, beta, gamma) => { if (S.own) return; const a = alpha*D, b = beta*D, g = gamma*D, ca = Math.cos(a), sa = Math.sin(a), cb = Math.cos(b), sb = Math.sin(b), cg = Math.cos(g), sg = Math.sin(g);
    ax *= S.flip; ay *= S.flip; az *= S.flip; const e = (ca*cg - sa*sb*sg)*ax - sa*cb*ay + (ca*sg + sa*sb*cg)*az, n = (sa*cg + ca*sb*sg)*ax + ca*cb*ay + (sa*sg - ca*sb*cg)*az, h = N.look(alpha, beta, gamma), f = e*Math.sin(h) + n*Math.cos(h);
    const A = S.A, L = A[A.length-1]; if (L && t <= L[0]) return; A.push([t, (L ? L[1] : 0) + (L && t - L[0] < 200 ? Math.max(-12, Math.min(12, f))*(t - L[0])/1000 : 0)]); trim(A, t); };
  // GPS fix: t = when it was taken (ms, same clock), now = when it arrived; metres; course in radians or null
  N.fix = (t, now, e, n, a, speed, course) => { due();
    t = Math.min(now, Math.max(now - 3000, t)); a = Math.max(2, a || 10); if (S.tf && t <= S.tf) return;
    advance(now); learnNod(now);
    let v = speed != null && speed >= 0 ? speed : null; const dt = S.tf ? (t - S.tf)/1000 : 0;
    if (v == null) v = S.last && dt > 0.3 ? S.v + (Math.min(60, Math.hypot(e - S.last.e, n - S.last.n)/dt) - S.v)*0.4 : S.v;
    S.acc = dt > 0.2 && dt < 3 ? S.acc + (Math.max(-6, Math.min(5, (v - S.v)/dt)) - S.acc)*0.6 : 0;
    if (!S.own){ const f1 = felt(t), f0 = S.tf ? felt(S.tf) : null; if (speed != null && f0 != null && f1 != null && dt > 0.5 && dt < 3){ const x = f1 - f0, y = v - (S.zv ?? v); S.cxy += x*y; S.cxx += x*x; if (S.cxx > 12){ if (S.cxy < -0.3*S.cxx){ S.flip = -S.flip; S.A = []; S.fs = null; S.cxy = -S.cxy; } S.cxx *= 0.5; S.cxy *= 0.5; } } }   // the accelerometer has to agree with GPS on what is speeding up
    const v1 = speed != null && speed >= 0 ? speedFix(t, v, dt) : S.K && S.tf && felt(t) != null && felt(S.tf) != null && dt > 0.05 && dt < 5 ? speedFix(t, null, dt) : v; S.zv = v; S.pv = S.v; S.ptf = dt < 3 ? S.tf : 0; S.v = v = v1; S.tf = t; S.fs = felt(t); S.last = {e, n};   // (fs: kept, because what was felt is remembered for a few seconds only: in a tunnel a car that had stopped drove on)

    if (course != null && v > 1.5){ const c = S.course == null || !(dt > 0.3 && dt < 3) ? 0 : wrap(course - S.course)/dt; S.crate = Math.abs(c) > 0.7 ? 0 : S.crate*0.3 + c*0.7; if (Math.abs(S.crate) < 0.02) S.crate = 0; S.course = course; } else S.crate = 0;   // all there is without motion sensors
    const R = between(S.R, t, 1), live = S.R.length > 0 && now - S.R[S.R.length-1][0] < 1000; if (!live) S.off = null;
    if (!S.H.length){ S.H = [[t, e, n, heading(t)]]; S.C = null; advance(now); return; }   // (the first fix is old too: half a second on, a car on the highway is 14 m further)
    // the speed between the last two fixes is known now: redo the path since then, and ease over to it
    if (S.ptf){ const H = S.H, L0 = H[H.length-1], i0 = Math.max(1, idx(H, S.ptf)); for (let i=i0; i<H.length; i++) H[i] = step(H[i-1], H[i][0], H[i][3]); const L1 = H[H.length-1]; S.ease.e += L0[1] - L1[1]; S.ease.n += L0[2] - L1[2]; }
    const Q = between(S.H, t, 3), de = e - (Q[1] + S.want.e), dn = n - (Q[2] + S.want.n), d = Math.hypot(de, dn);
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
  N.state = () => ({v: +S.v.toFixed(2), leak: +S.fb.toFixed(3), late: +N.late.toFixed(2), sure: S.K && S.K.map((k, i) => +Math.sqrt(k[i]).toFixed(3)), noise: +Math.sqrt(S.r).toFixed(2)});
  N.gyro = t => (due(), S.off != null && S.R.length > 0 && t - N.lag - S.R[S.R.length-1][0] < 400);
  // the heading now (the last one there is), or as it was up to 6 s ago
  const headingAt = t => S.off != null && S.R.length && t < S.R[S.R.length-1][0] ? wrap(between(S.R, t, 1)[1] + S.off) : heading(t);
  N.heading = t => N.gyro(t) || S.course != null ? headingAt(t - N.lag) : null;     // null until the car has moved once
  N.rate = () => (due(), S.rate);                                 // how fast it turns right now (rad/s, right is positive)
  N.speed = t => (due(), speedAt(t - N.lag));
  // the pose at time t (now, or up to 6 s ago)
  N.at = t => { due(); if (!S.H.length) return null; t -= N.lag; const L = S.H[S.H.length-1]; if (t > L[0] + 5) advance(t); const Q = between(S.H, t, 3); return {e: Q[1] + S.shift.e + S.ease.e, n: Q[2] + S.shift.n + S.ease.n, hd: Q[3], v: speedAt(t)}; };
  // how far the camera turned between two moments: [to the right, upwards, right side down], as the gyroscope felt it; null without motion sensors
  N.moved = (t0, t1) => { due(); t0 -= N.lag; t1 -= N.lag; const R = S.R, T = S.T; if (R.length < 2 || t0 < R[0][0] - 50 || t1 - R[R.length-1][0] > 300) return null; const a = between(R, t0, 1), b = between(R, t1, 1), has = tilt(t0) && tilt(t1), p = has && between(T, t0), q = has && between(T, t1); return has ? [wrap(b[1] - a[1]), p[3] - q[3], q[4] - p[4]] : [wrap(b[1] - a[1]), b[2] - a[2], 0]; };
  N.turned = (t0, t1) => { const m = N.moved(t0, t1); return m && m[0]; };
  return N;
})();
if (typeof module !== 'undefined') module.exports = NAV;

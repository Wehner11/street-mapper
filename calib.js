// Camera height and tilt from lane lines (car mode), kept apart so it can be tested on its own.
//
// Tilt: parallel road lines meet at the horizon point; its height in the picture gives the tilt. The phone's
// tilt sensor reads gravity, which leans with every speed-up, brake and bump (2-6 degrees in the drives), so once
// the horizon point is known it sets the tilt and the sensor only adds quick, small wobbles on top.
//
// Height: a line r metres to the side shows in the picture with slope du/dv = r cos(tilt) / height. So every
// guess of the height puts all the lines found at some sideways distances. The right height is the one that puts
// them where lane lines really are: about one lane width apart, with your own lane between the nearest two, and
// nothing inside your lane. Using every line, not just "the nearest each side", keeps a reflection or a streak on
// the dash from passing for a lane line (that made the height read 2.2 m for a 1.2 m mount in the Dec 18 drive).
var CALIB = (() => {
  const LANE_W = 3.5; let PEN = 0.3, SIG = 0.5;
  // lines: [{A, B, n, span}] with u = A + B v (picture pixels); vp: {u, v} horizon point; cam: {vw, vh, f}
  // prior: the height set in Settings (m). Returns {h, off, score, used} or null.
  function height(lines, vp, pitch, cam, prior){
    const c = Math.cos(pitch), tol = cam.vw*0.05;
    const L = lines.filter(l => Math.abs(l.A + l.B*vp.v - vp.u) < tol && Math.abs(l.B) > 0.02);
    if (L.length < 2 || !L.some(l => l.B < 0) || !L.some(l => l.B > 0)) return null;
    const nmax = Math.max(...L.map(l => l.n)), smax = Math.max(...L.map(l => l.span || 1)), w = L.map(l => Math.min(1, 0.2 + 0.4*l.n/nmax + 0.4*(l.span || 1)/smax));
    let best = null;
    for (let h = 0.7; h <= 3.0001; h += 0.01){
      const r = L.map(l => l.B*h/c);
      for (let off = -1.0; off <= 1.0001; off += 0.05){
        let s = 0, left = 0, right = 0;
        for (let i = 0; i < r.length; i++){ const x = r[i] - off;
          if (Math.abs(x) < LANE_W*0.32){ s -= PEN*w[i]; continue; }                     // paint inside your own lane: not a lane line
          const j = Math.round(x/LANE_W - 0.5), d = x - (j + 0.5)*LANE_W, g = Math.exp(-d*d/(2*0.22*0.22));
          s += w[i]*g; if (g > 0.5){ if (j === -1) left = 1; if (j === 0) right = 1; } }
        if (!left || !right) continue;                                                   // your lane needs a line each side
        s *= Math.exp(-0.5*Math.pow(Math.log(h/prior)/SIG, 2));
        if (!best || s > best.score) best = {h, off, score:s};
      }
    }
    if (!best) return null;
    best.h = +best.h.toFixed(2); best.off = +best.off.toFixed(2); best.used = L.length; return best;
  }
  // tilt: horizon point + only the sensor's quick changes (bumps), capped
  function tilt(vpPitch, sensor, sensorSlow, cap = 0.035){
    if (vpPitch == null) return sensor;
    if (sensor == null || sensorSlow == null) return vpPitch;
    const d = Math.max(-cap, Math.min(cap, sensor - sensorSlow)); return vpPitch + d; }
  // The lane model marks the left and the right line of your own lane. Where those two meet is the horizon point, and
  // how far they spread below it gives the camera height (a lane is about LANE_W wide). One line = the strongest cell
  // of each row, one straight fit, strays dropped. maps: 160x80 cells (0..255), left then right; crop: the part of the
  // picture they cover. Returns {u, v, h} (h still to be multiplied by cos tilt), or null when either line is unclear.
  function side(maps, off, crop, cam, und){
    const P = [], tol = cam.vw*0.01;
    for (let y=0;y<80;y++){ let x = 0; for (let i=1;i<160;i++) if (maps[off+y*160+i] > maps[off+y*160+x]) x = i;
      if (maps[off+y*160+x] < 128) continue;
      let sw = 0, sx = 0; for (let i=Math.max(0,x-2); i<=Math.min(159,x+2); i++){ const w = maps[off+y*160+i]; sw += w; sx += w*(i+0.5); }
      let u = crop.x + sx/sw/160*crop.w, v = crop.y + (y+0.5)/80*crop.h; if (und){ const q = und(u, v); u = q.u; v = q.v; }
      P.push([u, v]); }
    if (P.length < 8) return null;
    let best = null;
    for (let i=0;i<P.length;i++) for (let j=i+4;j<P.length;j+=3){ const B = (P[j][0]-P[i][0])/(P[j][1]-P[i][1]), A = P[i][0]-B*P[i][1];
      let n = 0; for (const q of P) if (Math.abs(q[0]-A-B*q[1]) < tol) n++; if (!best || n > best.n) best = {A, B, n}; }
    if (best.n < 8 || best.n < P.length*0.6) return null;              // a bend or a jumble: no straight line to trust
    let n=0, su=0, sv=0, suv=0, svv=0, v0=1e9, v1=-1e9;
    for (const [u, v] of P) if (Math.abs(u-best.A-best.B*v) < tol){ n++; su+=u; sv+=v; suv+=u*v; svv+=v*v; v0=Math.min(v0,v); v1=Math.max(v1,v); }
    if (v1 - v0 < cam.vh*0.06) return null;
    const B = (n*suv - su*sv)/(n*svv - sv*sv); return {A:(su-B*sv)/n, B, v0};
  }
  function fromLane(maps, crop, cam, und){
    const L = side(maps, 0, crop, cam, und), R = side(maps, 12800, crop, cam, und);
    if (!L || !R || !(L.B < -0.1 && R.B > 0.1)) return null;
    const v = (R.A - L.A)/(L.B - R.B), u = L.A + L.B*v;
    if (v > Math.min(L.v0, R.v0) + cam.vh*0.02 || v < -cam.vh*0.1 || u < cam.vw*0.1 || u > cam.vw*0.9) return null;
    return {u, v, h: LANE_W/(R.B - L.B)};
  }
  // One look, one tilt: the width of your lane in the picture shrinks to nothing exactly at the horizon, whether the road is
  // straight or bends (both lines bend together). So the row where the width, followed upward, reaches zero is the horizon.
  // The middle of the lane, with a term for the bend, gives the aim. roll: how the phone leans (radians).
  // Returns {pitch, sd (its spread), yaw, h, bend} or null when the two lines are not clear enough.
  function pair(maps, crop, cam, roll, und){
    const c = Math.cos(roll), s = Math.sin(roll), cx = cam.vw/2, cy = cam.vh/2;
    const line = off => { const P = []; for (let y=0;y<80;y++){ let x = 0; for (let i=1;i<160;i++) if (maps[off+y*160+i] > maps[off+y*160+x]) x = i; if (maps[off+y*160+x] < 120 || x < 1 || x > 158) continue;
        let sw = 0, sx = 0; for (let i=Math.max(0,x-3); i<=Math.min(159,x+3); i++){ const w = maps[off+y*160+i]; if (w < 40) continue; sw += w; sx += w*(i+0.5); }
        let u = crop.x + sx/sw/160*crop.w, v = crop.y + (y+0.5)/80*crop.h; if (und){ const q = und(u, v); u = q.u; v = q.v; }
        P.push([(u-cx)*c - (v-cy)*s, (u-cx)*s + (v-cy)*c]); }                                                   // level picture, from its centre
      return P; };
    const L = line(0), R = line(12800); if (L.length < 8 || R.length < 8) return null;
    const at = (P, v) => { for (let i=1;i<P.length;i++){ const a = P[i-1], b = P[i]; if ((a[1]-v)*(b[1]-v) <= 0 && Math.abs(b[1]-a[1]) < crop.h/80*3.5) return a[0] + (b[0]-a[0])*(v-a[1])/((b[1]-a[1])||1e-9); } return null; };
    const Q = []; for (const [u, v] of L){ const r = at(R, v); if (r != null && r - u > cam.vw*0.02) Q.push([v, r - u, (r + u)/2]); }
    if (Q.length < 8) return null; const v0 = Math.min(...Q.map(q => q[0])), v1 = Math.max(...Q.map(q => q[0])); if (v1 - v0 < cam.vh*0.05) return null;
    let W = Q.map(() => 1), k = 0, m = 0, sd = 0;                                                               // width = k (v - vh): a straight-line fit that shrugs off strays
    for (let it=0; it<8; it++){ let n=0, sv=0, sw=0, svv=0, svw=0; Q.forEach(([v, w], i) => { const q = W[i]; n+=q; sv+=q*v; sw+=q*w; svv+=q*v*v; svw+=q*v*w; });
      const D = n*svv - sv*sv; if (Math.abs(D) < 1e-6) return null; k = (n*svw - sv*sw)/D; m = (sw - k*sv)/n; const res = Q.map(([v, w]) => Math.abs(w - m - k*v)), md = res.slice().sort((a, b) => a-b)[res.length>>1], tol = Math.max(cam.vw*0.0025, md*2.2);
      W = res.map(r => r < tol ? 1 : r < tol*3 ? tol/r*0.5 : 0); sd = md*1.5; }
    if (!(k > 0.4)) return null; const vh = -m/k, good = Q.filter((q, i) => W[i] === 1); if (good.length < Math.max(8, Q.length*0.6) || vh > v0 || v0 - vh > cam.vh*0.35) return null;
    const mean = good.reduce((a, q) => a + q[0], 0)/good.length, spread = good.reduce((a, q) => a + (q[0]-mean)**2, 0), err = Math.max(1.5, sd)*Math.sqrt(1/good.length + (mean - vh)**2/spread)*2/k;   // x2: neighbouring rows make the same mistakes
    const pitch = Math.atan(-vh/cam.f), h = LANE_W*Math.cos(pitch)/k;
    // middle of the lane = u0 + a (v - vh) + b/(v - vh)
    const A = [[0,0,0],[0,0,0],[0,0,0]], B = [0,0,0]; for (const [v, , mid] of good){ const d = v - vh, X = [1, d/100, 100/d]; for (let i=0;i<3;i++){ B[i] += X[i]*mid; for (let j=0;j<3;j++) A[i][j] += X[i]*X[j]; } } A[2][2] += good.length*0.02;
    const det = M => M[0][0]*(M[1][1]*M[2][2]-M[1][2]*M[2][1]) - M[0][1]*(M[1][0]*M[2][2]-M[1][2]*M[2][0]) + M[0][2]*(M[1][0]*M[2][1]-M[1][1]*M[2][0]), D = det(A), u0 = Math.abs(D) > 1e-9 ? det(A.map((r, i) => [B[i], r[1], r[2]]))/D : null, bend = Math.abs(D) > 1e-9 ? det(A.map((r, i) => [r[0], r[1], B[i]]))/D : null;
    return {pitch, sd: Math.atan(err/cam.f), yaw: u0 == null ? null : Math.atan(u0/cam.f*Math.cos(pitch)), h, bend, n: good.length};
  }
  // horizon point + the phone's lean -> tilt and left/right aim (the inverse of V.project far down the road)
  function aim(u, v, roll, cam){
    const x = (u - cam.vw/2)/cam.f, y = (v - cam.vh/2)/cam.f, c = Math.cos(roll), s = Math.sin(roll);
    const p = Math.atan(-(x*s + y*c)); return {pitch: p, yaw: Math.atan((x*c - y*s)*Math.cos(p))};
  }
  // ... and back: where in the picture the far end of the road is
  function toPicture(pitch, yaw, roll, cam){ const x = Math.tan(yaw)/Math.cos(pitch), y = -Math.tan(pitch), c = Math.cos(roll), s = Math.sin(roll); return {u: cam.vw/2 + (x*c + y*s)*cam.f, v: cam.vh/2 + (-x*s + y*c)*cam.f}; }
  const wrap = a => Math.atan2(Math.sin(a), Math.cos(a));
  // memory of lines over the last frames: real lane lines stay at the same slope about the horizon point while you
  // keep your lane; reflections, streaks and other cars' edges come and go. Lines are kept as their slope B about
  // the horizon point; a group seen in many frames counts for a lot, a one-off for little.
  function tracker(keep = 45){
    const frames = [];
    return {
      add(lines, vp, cam){ const tol = cam.vw*0.05; frames.push(lines.filter(l => Math.abs(l.A + l.B*vp.v - vp.u) < tol && Math.abs(l.B) > 0.02).map(l => ({B:l.B, span:l.span || 1})));
        if (frames.length > keep) frames.shift(); },
      size(){ return frames.length; },
      reset(){ frames.length = 0; },
      lines(vp){ const all = []; frames.forEach((F, fi) => F.forEach(l => all.push({...l, fi}))); all.sort((a, b) => a.B - b.B);
        const groups = []; for (const l of all){ const g = groups[groups.length - 1];
          if (g && l.B - g.last < 0.025 + 0.03*Math.abs(l.B)) { g.items.push(l); g.last = l.B; } else groups.push({items:[l], last:l.B}); }
        return groups.map(g => { const fr = new Set(g.items.map(x => x.fi)).size, Bs = g.items.map(x => x.B).sort((a, b) => a - b), B = Bs[Bs.length >> 1];
          const sp = g.items.map(x => x.span).sort((a, b) => a - b)[g.items.length >> 1];
          return {A:vp.u - B*vp.v, B, n:fr, span:sp}; }).filter(g => g.n >= Math.max(2, frames.length*0.15)); }
    }; }
  // ---- streets without a painted line ----
  // Straight pieces of everything that runs along the road, as the lane model marks it (maps: 0-2 paint, 3 the road's edge: curbs, sidewalks), in the
  // level picture, measured from its centre: [{x, y: middle, dx, dy: direction, n: points, L: length, ch, m: how clear}]
  function segs(maps, chs, crop, cam, roll, und){
    const out = [], c = Math.cos(roll), s = Math.sin(roll), cx = cam.vw/2, cy = cam.vh/2, sx = crop.w/160, sy = crop.h/80;
    const px = (x, y) => { let u = crop.x + x*sx, v = crop.y + y*sy; if (und){ const q = und(u, v); u = q.u; v = q.v; } return [(u-cx)*c - (v-cy)*s, (u-cx)*s + (v-cy)*c]; };
    const add = (P, ch, m) => { const n = P.length; let mx = 0, my = 0; for (const p of P){ mx += p[0]; my += p[1]; } mx /= n; my /= n; let a = 0, b = 0, d = 0; for (const p of P){ const x = p[0]-mx, y = p[1]-my; a += x*x; b += x*y; d += y*y; } const th = 0.5*Math.atan2(2*b, a - d), dx = Math.cos(th), dy = Math.sin(th); let e = 0; for (const p of P) e += ((p[0]-mx)*dy - (p[1]-my)*dx)**2; out.push({x: mx, y: my, dx, dy, n, L: Math.sqrt(12*(a + d - e)/n), ch, m}); };
    // a chain of points is cut where it stops being straight
    const cut = (P, ch, m, cell) => { if (P.length < 5) return; const A = P[0], B = P[P.length-1], q = Math.hypot(B[0]-A[0], B[1]-A[1]) || 1, nx = -(B[1]-A[1])/q, ny = (B[0]-A[0])/q; let k = -1, w = cell*0.55; for (let i=1;i<P.length-1;i++){ const d = Math.abs((P[i][0]-A[0])*nx + (P[i][1]-A[1])*ny); if (d > w){ w = d; k = i; } } if (k < 0 && P.length <= 26) add(P, ch, m); else { if (k < 0) k = P.length >> 1; cut(P.slice(0, k+1), ch, m, cell); cut(P.slice(k), ch, m, cell); } };
    for (const ch of chs){ const o = ch*12800; if (maps.length < o + 12800) continue;
      for (const flat of [0, 1]){ const NA = flat ? 160 : 80, NB = flat ? 80 : 160, at = flat ? (a, b) => maps[o + b*160 + a] : (a, b) => maps[o + a*160 + b]; let live = [];   // steep ones row by row, flat ones column by column
        const close = q => { if (q.P.length >= 5) cut(q.P.map(p => flat ? px(p[0], p[1]) : px(p[1], p[0])), ch, q.m/q.P.length, flat ? sy : sx); };
        for (let a=0;a<NA;a++){ const R = []; for (let b=1;b<NB-1;b++){ const m = at(a, b); if (m < 90 || !(m >= at(a, b-1) && m > at(a, b+1))) continue; let i = b, j = b; while (i > 0 && b - i < 5 && at(a, i-1) >= m*0.4) i--; while (j < NB-1 && j - b < 5 && at(a, j+1) >= m*0.4) j++; if (j - i > 5) continue; let w = 0, t = 0; for (let k=i;k<=j;k++){ w += at(a, k); t += at(a, k)*(k + 0.5); } R.push([t/w, m]); }
          const next = []; for (const q of live){ let best = null, bd = 0.8 + Math.abs(q.sl)*0.35; for (const r of R) if (!r.used){ const d = Math.abs(r[0] - (q.b + q.sl*(a + 0.5 - q.a))); if (d < bd){ bd = d; best = r; } } if (best){ best.used = 1; const sl = (best[0] - q.b)/(a + 0.5 - q.a); q.sl = q.P.length < 2 ? sl : q.sl*0.6 + sl*0.4; q.a = a + 0.5; q.b = best[0]; q.P.push([a + 0.5, best[0]]); q.m += best[1]; q.miss = 0; next.push(q); } else if (++q.miss <= 1) next.push(q); else close(q); }
          for (const r of R) if (!r.used) next.push({P: [[a + 0.5, r[0]]], a: a + 0.5, b: r[0], sl: 0, m: r[1], miss: 0}); live = next.filter(q => { if (Math.abs(q.sl) > 1.15 && q.P.length > 2){ close(q); return false; } return true; }); }
        live.forEach(close); } }
    return out; }
  // How the phone is held in the car, from those pieces. What runs along the road meets where the road goes; but a road bends and rises, so one look alone
  // is degrees off. What the road does ahead shows a moment later, though: the car follows it, and the motion sensors feel every turn and slope. So each look
  // waits until the car has driven what it showed (some 40 m), and the turn and the slope up to there are taken out. What is left points at one spot.
  function mount(){
    const KEEP = 900, AHEAD = 40, E = 1.6, G = Math.PI/180; let P = [], Q = [], R = [], s = 0, hd = 0, X0 = 0, Y0 = 0, est = null, F = 1, turn = 0, lp0 = null, lpN = 0, O = [0, 0, 0, 0, 0];   // P: the way driven, Q: looks that wait, R: pieces put right
    // O: what the pieces no longer kept have said, as one sum (weights, and weights x place): it fades to half in 500 m. In a bend often only one curb is in view for 100 m, and one line alone
    // does not tell tilt from aim: without this memory the answer slid along that line, up to 2 degrees
    const fold = A => { if (!est) return; for (const q of A){ const nx = -q.dy, ny = q.dx, c = q.x*nx + q.y*ny, e = est.x*nx + est.y*ny - c, v = v2(q, (est.x - q.x)*q.dx + (est.y - q.y)*q.dy), z2 = e*e/v; if (z2 > 30) continue; const w = q.w/v/(1 + z2/3)**2; O[0] += w*nx*nx; O[1] += w*nx*ny; O[2] += w*ny*ny; O[3] += w*nx*c; O[4] += w*ny*c; } };
    const old = (X, Y) => { const D = O[0]*O[2] - O[1]*O[1]; if (!(D > 1e-12)) return 0; const x = X - (O[2]*O[3] - O[1]*O[4])/D, y = Y - (O[0]*O[4] - O[1]*O[3])/D; return 0.5*(O[0]*x*x + 2*O[1]*x*y + O[2]*y*y)/12; };
    const at = (z, k) => { let lo = 0, hi = P.length - 1; if (z >= P[hi].s) return P[hi][k]; if (z <= P[0].s) return P[0][k]; while (hi - lo > 1){ const m = (lo + hi) >> 1; if (P[m].s <= z) lo = m; else hi = m; } const a = P[lo], b = P[hi]; return a[k] + (b[k] - a[k])*(z - a.s)/((b.s - a.s) || 1); };
    const smooth = i => { const t = P[i].t; let v = 0, w = 0; for (let j=i;j>=0 && t - P[j].t < 1200;j--){ v += P[j].sl; w++; } for (let j=i+1;j<P.length && P[j].t - t < 1200;j++){ v += P[j].sl; w++; } P[i].lp = v/w; };
    const v2 = (q, rho) => (E*E/q.n + (rho*E*Math.sqrt(12/q.n)/q.L)**2)*2 + 4;                 // how far off its line may be at rho pixels from it (squared)
    function take(o){ const i = P.indexOf(o.p); if (i < 0) return; const p = P[i], hp = p.th - p.lp, y0 = -Math.tan((est ? est.pitch : p.lp) + hp)*F;
      const x0 = est ? est.x : 0, sh = Math.sin(p.hd), ch = Math.cos(p.hd);
      for (const q of o.S){ const X = F/Math.max(1, q.y - y0); if (q.y - y0 < 8 || X > 36 || Math.abs(q.dy) < 0.11*Math.abs(q.dx)) continue;                           /* nearly level in the picture: across the road, or far beside it */
        // which metre of the way the piece lies beside: in a bend what is on the inside has turned further than the road right ahead of the car, what is on the outside less
        const f = Math.min(AHEAD, X*1.3), r = Math.max(-14, Math.min(14, (q.x - x0)/F*f)), qx = p.x + f*sh + r*ch, qy = p.y + f*ch - r*sh; let z = p.s + f; for (let k=0;k<4;k++){ const h = at(z, 'hd'), d = (qx - at(z, 'x'))*Math.sin(h) + (qy - at(z, 'y'))*Math.cos(h); z = Math.max(p.s, Math.min(p.s + AHEAD, z + Math.max(-6, Math.min(6, d)))); if (Math.abs(d) < 0.2) break; }
        const dx = F*(at(z, 'hd') - p.hd), dy = -F*(hp - (at(z, 'lp') - p.lp)); R.push({x: q.x - dx, y: q.y - dy, dx: q.dx, dy: q.dy, n: q.n, L: q.L, w: q.m/255/(1 + (X/24)**4)}); }
      if (R.length > KEEP) fold(R.splice(0, R.length - KEEP)); }
    function solve(){ if (R.length < 25) return; turn++; let x, y;
      const fit = (X, Y, W) => { let v = 0; for (const q of W){ const below = q.y - Y; if (below < F/40 || Math.abs(q.x - X) > 9*below){ v += q.w*Math.log(0.05); continue; } const e = (Y - q.y)*q.dx - (X - q.x)*q.dy, rho = (X - q.x)*q.dx + (Y - q.y)*q.dy, z = v2(q, rho) + 80; v += q.w*Math.log(0.05 + Math.exp(-e*e/(2*z))*Math.abs(rho)/(25*Math.sqrt(z))); } return v/6; };   // (the direction of a piece is what is measured: far from it the angle counts)
      // the whole field is looked over again now and then: the first pieces may have pointed somewhere else
      if (!est || R.length < 300 || turn % 12 === 0){ let best = null; const yc = -Math.tan(lp0)*F, k = Math.max(1, Math.ceil(R.length/400)), W = k > 1 ? R.filter((_, i) => i % k === 0) : R;
        for (let i=-14;i<=14;i++) for (let j=-10;j<=10;j++){ const X = Math.tan(i*G)*F, Y = yc + j*0.5*G*F, v = fit(X, Y, W)*k - 0.5*(i/6)**2 - 0.5*(j*0.5/2)**2 - old(X, Y); if (!best || v > best.v) best = {v, X, Y}; }
        if (est && best.v > fit(est.x, est.y, W)*k - 0.5*(est.yaw/G/6)**2 - 0.5*((est.y - yc)/F/G/2)**2 - old(est.x, est.y) + 2 && Math.hypot(best.X - est.x, best.Y - est.y) > F*0.03){ est = null; O = [0, 0, 0, 0, 0]; }   /* (the phone was moved, or the first answer was wrong) */ x = est ? est.x : best.X; y = est ? est.y : best.Y; } else { x = est.x; y = est.y; }
      let A, chi, n; for (let it=0; it<10; it++){ const a = [1/(0.12*F)**2 + O[0], O[1], 1/(0.04*F)**2 + O[2]], b = [-x/(0.12*F)**2 + O[3] - O[0]*x - O[1]*y, (-Math.tan(lp0)*F - y)/(0.04*F)**2 + O[4] - O[1]*x - O[2]*y]; chi = n = 0;
        for (const q of R){ const nx = -q.dy, ny = q.dx, e = (x - q.x)*nx + (y - q.y)*ny, v = v2(q, (x - q.x)*q.dx + (y - q.y)*q.dy), z2 = e*e/v; if (z2 > 30) continue; const w = q.w/v/(1 + z2/3)**2; a[0] += w*nx*nx; a[1] += w*nx*ny; a[2] += w*ny*ny; b[0] -= w*nx*e; b[1] -= w*ny*e; chi += q.w*z2/(1 + z2/3); n += q.w; }
        const D = a[0]*a[2] - a[1]*a[1]; if (!(D > 0)) return; const ux = (a[2]*b[0] - a[1]*b[1])/D, uy = (a[0]*b[1] - a[1]*b[0])/D; x += ux; y += uy; A = [a[2]/D, a[0]/D]; if (Math.hypot(ux, uy) < 0.05) break; }
      const k = Math.max(1, chi/Math.max(1, n - 2))*12, pitch = Math.atan(-y/F), sd = Math.sqrt(A[1]*k)/F, sdYaw = Math.sqrt(A[0]*k)/F;                                       // x12: the same curb is seen again and again
      est = sd > 0.012 || sdYaw > 0.03 ? null : {x, y, pitch, yaw: Math.atan(x/F*Math.cos(pitch)), sd, sdYaw, n: R.length}; }
    return {
      // a look at time t (ms), ds metres and dth radians after the one before; th: the sensors' down-tilt then; nod: how much of it is the car dipping its nose (NAV.nod); S: its pieces. Returns {pitch: tilt against the road, yaw, sd, sdYaw} or null
      look(t, ds, dth, th, S, cam, nod = 0){ F = cam.f; s += ds; hd += dth; X0 += Math.sin(hd - dth/2)*ds; Y0 += Math.cos(hd - dth/2)*ds; const p = {t, s, x: X0, y: Y0, hd, th, sl: th - nod, lp: th - nod}, L = P[P.length-1]; if (L && t - L.t > 4000){ P = []; Q = []; } P.push(p); for (let i=P.length-1;i>=0 && t - P[i].t < 1300;i--) smooth(i);
        if (ds > 0){ const k = 0.5**(ds/500); for (let i=0;i<5;i++) O[i] *= k; }
        if (ds > 0.3){ Q.push({p, S}); lpN = Math.min(400, lpN + 1); lp0 = lp0 == null ? p.sl : lp0 + (p.sl - lp0)/lpN; } else if (lp0 == null) lp0 = p.sl;
        let any = false; while (Q.length && s - Q[0].p.s > AHEAD + 1){ take(Q.shift()); any = true; } while (P.length > 3 && s - P[0].s > 90 && !(Q[0] && Q[0].p === P[0])) P.shift(); if (any) solve(); return est; },
      get: () => est,
      quick: () => { const p = P[P.length-1]; return p ? p.th - p.lp : 0; } };                 // bumps and braking: what of the sensors' tilt is no slope
  }
  // Tilt, aim and height while driving. The phone's sensors (nav.js) say how it is held against gravity, sixty times a
  // second; every look at the two lines of your lane (pair) says where the road's horizon really is. The difference between
  // the two changes slowly (hills, a sensor that is a little off) and is learned, so the tilt is exact and never late.
  // Without sensors (videos) the looks alone steer it.
  function level(){
    let d = null, P = 0, t = 0, kind = 0, n = 0, far = [], last = null, seenT = -1e9, held = null; const hs = [], ys = [], keep = (A, v, m) => { A.push(v); if (A.length > m) A.shift(); }, mid = A => { const s = A.slice().sort((a, b) => a-b); return s[s.length>>1]; };
    // the aim as the lane's two lines tell it; not when what runs along the road clearly says otherwise (then those "lines" were something else: a tar joint, a gutter)
    const byLane = () => ys.length >= 6 && !(held && Math.abs(mid(ys) - held.yaw) > Math.max(0.02, 3*held.sdYaw));
    return {
      // q: pair()'s answer for a picture taken at T (ms); tilt: the sensors' down-tilt at that moment, or null; straight: not turning then
      see(q, T, tilt, straight){ const k = tilt != null ? 1 : 0, x = q.pitch - (k ? tilt : 0), R = 2*Math.max(q.sd, 0.0007)**2, dt = Math.max(0, Math.min(20, (T - t)/1000));
        if (d == null || k !== kind){ d = x; P = R + 0.01**2; kind = k; far = []; }
        else { P += (k ? 0.0022 : 0.007)**2*dt; const e = x - d, s = P + R;
          if (e*e > 16*s && Math.abs(e) > 0.004){ keep(far, x, 6); if (far.length === 6 && Math.max(...far) - Math.min(...far) < 0.012){ d = mid(far); P = 0.003**2; far = []; } }        // one wild look is nothing; six that agree: the mount was moved
          else { far = []; const K = P/s; d += K*e; P *= 1 - K; } }
        t = seenT = T; n++; if (q.sd < 0.006){ if (q.h > 0.6 && q.h < 3.5) keep(hs, q.h, 150); if (q.yaw != null && straight && Math.abs(q.yaw) < 0.5) keep(ys, q.yaw, 150); } },
      // no lane lines to see for a while: g = how the phone is held (mount), quick = the part of the sensors' tilt that is no slope
      guess(T, tilt, g, quick){ held = g; if (T - seenT < 1500 && d != null) return false; d = g.pitch + quick - tilt; P = 0.005**2; kind = 1; t = T; far = []; n = Math.max(n, 3); return true; },
      get guessed(){ return held != null && t !== seenT; }, get held(){ return held; }, get aimSd(){ return byLane() || !held ? undefined : Math.max(0.012, held.sdYaw*1.5); },
      ok: () => n >= 3,
      pitch(tilt){ if (d == null) return null; if (!kind) return last = d; return tilt != null ? last = d + tilt : last; },
      yaw: () => byLane() ? mid(ys) : held ? held.yaw : null, height: () => hs.length >= 6 ? mid(hs) : null, get n(){ return n; }, get d(){ return d; }, get sd(){ return Math.sqrt(P); } };
  }
  // one look at the road, everything it says about the phone. now: {t (ms), tilt: the sensors' down-tilt or null, nod: how much of that is the car dipping, ds, dth: way and turn since the last look, straight}
  function see(level, mnt, maps, crop, cam, roll, und, now){
    const q = pair(maps, crop, cam, roll, und); if (q) level.see(q, now.t, now.tilt, now.straight ?? Math.abs(q.bend||0) < cam.f*0.01);
    if (mnt && now.tilt != null && now.ds != null && maps.length >= 4*12800){ const g = mnt.look(now.t, now.ds, now.dth || 0, now.tilt, segs(maps, [0, 1, 2, 3], crop, cam, roll, und), cam, now.nod); if (g) level.guess(now.t, now.tilt, g, mnt.quick()); }
    return q; }
  return {LANE_W, height, tilt, fromLane, pair, segs, mount, see, level, aim, toPicture, wrap, tracker, tune(p, s){ PEN = p; SIG = s; }};
})();
if (typeof module !== 'undefined') module.exports = CALIB;

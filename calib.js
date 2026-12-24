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
  // Tilt, aim and height while driving. The phone's sensors (nav.js) say how it is held against gravity, sixty times a
  // second; every look at the two lines of your lane (pair) says where the road's horizon really is. The difference between
  // the two changes slowly (hills, a sensor that is a little off) and is learned, so the tilt is exact and never late.
  // Without sensors (videos) the looks alone steer it.
  function level(){
    let d = null, P = 0, t = 0, kind = 0, n = 0, far = [], last = null; const hs = [], ys = [], keep = (A, v, m) => { A.push(v); if (A.length > m) A.shift(); }, mid = A => { const s = A.slice().sort((a, b) => a-b); return s[s.length>>1]; };
    return {
      // q: pair()'s answer for a picture taken at T (ms); tilt: the sensors' down-tilt at that moment, or null; straight: not turning then
      see(q, T, tilt, straight){ const k = tilt != null ? 1 : 0, x = q.pitch - (k ? tilt : 0), R = 2*Math.max(q.sd, 0.0007)**2, dt = Math.max(0, Math.min(20, (T - t)/1000));
        if (d == null || k !== kind){ d = x; P = R + 0.01**2; kind = k; far = []; }
        else { P += (k ? 0.0022 : 0.007)**2*dt; const e = x - d, s = P + R;
          if (e*e > 16*s && Math.abs(e) > 0.004){ keep(far, x, 6); if (far.length === 6 && Math.max(...far) - Math.min(...far) < 0.012){ d = mid(far); P = 0.003**2; far = []; } }        // one wild look is nothing; six that agree: the mount was moved
          else { far = []; const K = P/s; d += K*e; P *= 1 - K; } }
        t = T; n++; if (q.sd < 0.006){ if (q.h > 0.6 && q.h < 3.5) keep(hs, q.h, 150); if (q.yaw != null && straight && Math.abs(q.yaw) < 0.5) keep(ys, q.yaw, 150); } },
      ok: () => n >= 3,
      pitch(tilt){ if (d == null) return null; if (!kind) return last = d; return tilt != null ? last = d + tilt : last; },
      yaw: () => ys.length >= 6 ? mid(ys) : null, height: () => hs.length >= 6 ? mid(hs) : null, get n(){ return n; }, get d(){ return d; }, get sd(){ return Math.sqrt(P); } };
  }
  return {LANE_W, height, tilt, fromLane, pair, level, aim, toPicture, wrap, tracker, tune(p, s){ PEN = p; SIG = s; }};
})();
if (typeof module !== 'undefined') module.exports = CALIB;

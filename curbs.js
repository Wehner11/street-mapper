// Where the road ends on both sides: curbs, or the edge of the pavement, measured from the way the car really drove.
//
// The line tracker (road.js) has to know how the road goes on ahead before it can say where its edge is. On a street without painted lines there is
// nothing to hold that guess, and the first bend is lost. But a moment later nobody has to guess: the car has driven there, and the motion sensors felt
// every turn and slope. So every look of the lane model is kept for some 35 m, and each metre of road is judged when the car gets there, from all the looks
// that saw it on the way: walk outwards from the car's own track until the road stops.
//
// What one look gets wrong is its tilt (a bump, braking): 0.4 degrees move a curb 5 m to the side by 40 cm at 15 m, by 10 cm at 7 m. So the near looks
// have the most say, and the middle one of all counts. (Finding every look's tilt from the curbs themselves, by least squares over the last 60 m, was
// tried and taken out again: the lane model's own small errors far away look just like a tilt, and on all four test roads the curbs came out worse.)
// Nothing here needs a page or a picture: tests/live/curbs.js runs it on a whole drive in seconds.
const CURBS = (() => {
  const U0 = 5, U1 = 34, KEEP = 60, NC = 12800, clamp = (v, a, b) => v < a ? a : v > b ? b : v;
  const mid = a => { const s = a.slice().sort((x, y) => x-y); return s[s.length>>1]; };

  function make(){
    let P = [], L = [], s = 0, x = 0, y = 0, hd = 0, done = null, vAvg = null, turnE = 0;   // P: the way driven (one entry a look), L: looks still in use, done: metres judged so far
    const B = {l: new Map(), r: new Map()};       // what was seen of the edge at every metre, left and right
    let segNo = 0, W = []; const kindOf = new Map();   // W: the looks the map still waits for
    const C = {get s(){ return s; }, get done(){ return done; }, B, get looks(){ return L; }, get way(){ return P; }};
    C.reset = () => { P = []; L = []; W = []; B.l.clear(); B.r.clear(); done = null; vAvg = null; };

    // the way driven at z metres: place, direction, height against a level road through the start, and the slow part of the sensors' tilt
    const A0 = {x: 0, y: 0, hd: 0, z: 0, lp: 0};
    function way(z, o = A0){ let lo = 0, hi = P.length - 1; if (hi < 0) return null; if (z >= P[hi].s) lo = hi; else if (z > P[0].s){ while (hi - lo > 1){ const m = (lo + hi) >> 1; if (P[m].s <= z) lo = m; else hi = m; } } const a = P[lo], b = P[lo+1]; if (!b){ const d = z - a.s; o.x = a.x + Math.sin(a.hd)*d; o.y = a.y + Math.cos(a.hd)*d; o.hd = a.hd; o.z = a.z - a.lp*d; o.lp = a.lp; return o; }
      const k = (z - a.s)/((b.s - a.s) || 1); o.x = a.x + (b.x - a.x)*k; o.y = a.y + (b.y - a.y)*k; o.hd = a.hd + (b.hd - a.hd)*k; o.z = a.z + (b.z - a.z)*k; o.lp = a.lp + (b.lp - a.lp)*k; return o; }

    // One look. t: ms, ds metres and dth radians after the one before, th: the sensors' down-tilt against gravity at that moment (null: none), E: {maps, crop, px, pw, ph, stride},
    // roll, pose: {pitch: tilt against the road, yaw, h}, or null while nobody knows yet (then guess() is asked when the car gets there)
    // nod: how much of th is the car dipping its nose (NAV.nod)
    C.look = (t, ds, dth, th, E, cam, roll, pose, nod = 0) => {
      const last = P[P.length-1]; if (last && t <= last.t && last.t - t < 1000) return false;   /* (the same picture again, or its time put right by a few ms) */
      if (last && (t - last.t > 4000 || t <= last.t)){ C.reset(); }
      if (th == null) nod = 0; const tilt = th ?? (last ? last.th : 0);   // (a gap in the sensors: held as before)
      s += ds; hd += dth; x += Math.sin(hd - dth/2)*ds; y += Math.cos(hd - dth/2)*ds; if (last && t > last.t && ds >= 0){ const v = ds/((t - last.t)/1000); vAvg = vAvg == null ? v : vAvg + (v - vAvg)*Math.min(1, (t - last.t)/8000); }
      if (done == null) done = Math.floor(s) + U0; const p = {t, s, x, y, hd, th: tilt, sl: tilt - nod, lp: tilt - nod, z: 0, has: th != null}; P.push(p);
      // the slow part of the tilt is the slope of the road; what is quick is the car nodding
      for (let i=P.length-1;i>=0 && t - P[i].t < 1300;i--){ let v = 0, w = 0; for (let j=i;j>=0 && P[i].t - P[j].t < 1200;j--){ v += P[j].sl; w++; } for (let j=i+1;j<P.length && P[j].t - P[i].t < 1200;j++){ v += P[j].sl; w++; } P[i].lp = v/w; }
      const old = Math.min(s - KEEP, W.length ? W[0].s : 1e9), need = C.need && C.need(); while (P.length > 2 && P[1].s < old - 10 && !(need != null && P[1].t > need - 100 && P.length < 6000)) P.shift();   // (what the map still waits for is kept)
      P[0].z = 0; for (let i=1;i<P.length;i++) P[i].z = P[i-1].z - (P[i].lp + P[i-1].lp)/2*(P[i].s - P[i-1].s);
      const q = L[L.length-1]; if (E && E.maps.length >= 7*NC && (!q || s - q.s > 1)) L.push(keepLook(p, E, cam, roll, pose)); { const z = W[W.length-1]; if (!z || s - z.s > 0.6) W.push({t, s, x, y, hd}); } while (L.length && (done - L[0].s > U1 + 2 || L.length > 160)) L.shift();
      let any = false; if (!pose && s - done < 120){ const g = C.guess && C.guess(); if (!g || g.sdYaw > 0.0066) return false; }   // (nobody knows well yet how the phone points: the looks wait for it, 120 m at most)
      for (let n = 0; done + 1 < s - 0.2 && n < 9; n++){ judge(done); done++; any = true; } if (any) for (const M of [B.l, B.r]) for (const b of M.keys()) if (b < old) M.delete(b);
      return any; };
    // How the road went on from where the car was at time t (ms): {on: metres driven since, rise(f): how much higher it lay f metres ahead than the plane the car stood on,
    // s: metres driven till then, to(u, o): where the car was u metres later, in the frame of that moment: o.f ahead, o.r to the right, o.a turned by (to the right),
    // th: the sensors' down-tilt at that moment, tilt: how much of it was the car's own quick nod (radians)}; null if it is still to come, false for a time before the way that is kept (C.need: () => the time from which on it is needed)
    C.need = null;
    C.hill = t => { const n = P.length; if (n && t < P[0].t - 60) return false; if (n < 3 || t > P[n-1].t + 60) return null; let lo = 0, hi = n - 1; while (hi - lo > 1){ const m = (lo + hi) >> 1; if (P[m].t <= t) lo = m; else hi = m; } const a = P[lo], b = P[hi], k = Math.max(0, Math.min(1, (t - a.t)/((b.t - a.t) || 1))), s0 = a.s + (b.s - a.s)*k, o = way(s0, {}), x0 = o.x, y0 = o.y, z0 = o.z, l0 = o.lp, sh = Math.sin(o.hd), ch = Math.cos(o.hd), on = s - s0, G = [0], Z = [0];
      for (let u=2;u<=Math.min(on, 70);u+=2){ way(s0 + u, o); const f = (o.x - x0)*sh + (o.y - y0)*ch; if (f <= G[G.length-1] + 0.3) break; G.push(f); Z.push(o.z - z0 + l0*u); } const m = G.length - 1, end = m > 3 ? (Z[m] - Z[m-3])/(G[m] - G[m-3]) : 0;
      const th = a.th + (b.th - a.th)*k; return {on, s: s0, th, tilt: th - l0, to: (u, q) => { way(s0 + u, o); q.f = (o.x - x0)*sh + (o.y - y0)*ch; q.r = (o.x - x0)*ch - (o.y - y0)*sh; q.a = Math.atan2(Math.sin(o.hd)*ch - Math.cos(o.hd)*sh, Math.cos(o.hd)*ch + Math.sin(o.hd)*sh); return q; }, rise: f => { if (f <= 0) return 0; if (f >= G[m]) return Z[m] + (f - G[m])*end; let i = Math.min(m, Math.ceil(f/2)); while (i > 1 && G[i-1] > f) i--; while (i < m && G[i] < f) i++; const d = (f - G[i-1])/(G[i] - G[i-1]); return Z[i-1] + (Z[i] - Z[i-1])*d; }}; };
    C.guess = null;   // () => {pitch: how the phone is tilted against the road when nothing nods, yaw, sdYaw: how sure} or null
    function keepLook(p, E, cam, roll, pose){ const o = {p, s: p.s, t: p.t, cam, roll, pose: pose && {...pose}, crop: {...E.crop}, m: E.maps.slice(3*NC, 7*NC), g: null, n: 0};
      if (E.px){ const W = E.pw || 640, H = E.ph || 320, st = E.stride || 4, w = W >> 1, h = H >> 1, g = new Uint8Array(w*h); for (let j=0;j<h;j++) for (let i=0;i<w;i++){ const a = (j*2*W + i*2)*st, b = a + W*st; g[j*w+i] = ((E.px[a] + E.px[a+st] + E.px[b] + E.px[b+st])*0.4 + (E.px[a+1] + E.px[a+st+1] + E.px[b+1] + E.px[b+st+1])*0.5 + (E.px[a+2] + E.px[a+st+2] + E.px[b+2] + E.px[b+st+2])*0.1)/4; } o.g = g; o.gw = w; o.gh = h; }
      return o; }

    // a look's own tilt, aim and height, and from them: ground point (f ahead, r right, hz: the camera's height above it) -> cell of the lane model's maps
    function view(o){ if (o.v) return o.v; let q = o.pose; if (!q){ const g = C.guess && C.guess(); if (!g) return null; q = {pitch: g.pitch + o.p.th - o.p.lp, yaw: g.yaw, h: g.h || 1.3}; }
      const {cam, roll, crop} = o, cr = Math.cos(roll), sr = Math.sin(roll), c = Math.cos(q.pitch), sn = Math.sin(q.pitch), cy = Math.cos(q.yaw), sy = Math.sin(q.yaw), F = cam.f, k1 = cam.k1||0, cx = cam.vw/2, cv = cam.vh/2, kx = 160/crop.w, ky = 80/crop.h, out = [0, 0];
      return o.v = {h: q.h, pitch: q.pitch, yaw: q.yaw, at(f, r, hz){ const A = f*cy - r*sy, R = r*cy + f*sy, zc = A*c + hz*sn; if (zc < 0.3) return null; const X = R/zc, Y = (-A*sn + hz*c)/zc; let a = X*cr + Y*sr, b = -X*sr + Y*cr; if (k1){ const a0 = a, b0 = b; for (let i=0;i<4;i++){ const m = 1 + k1*(a*a + b*b); a = a0/m; b = b0/m; } } out[0] = (cx + a*F - crop.x)*kx; out[1] = (cv + b*F - crop.y)*ky; return out; }}; }
    const val = (M, m, X, Y) => { X -= 0.5; Y -= 0.5; const i = Math.floor(X), j = Math.floor(Y); if (i < 0 || j < 0 || i >= 159 || j >= 79) return -1; const a = X - i, b = Y - j, o = m*NC + j*160 + i; return (M[o]*(1-a) + M[o+1]*a)*(1-b) + (M[o+160]*(1-a) + M[o+161]*a)*b; };

    // The car is at metre b now: every look that saw this metre from 5 to 34 m says where the road ends there. (maps kept: 0 edge, 1 road, 2 vehicles, 3 own car)
    const W0 = {}, E1 = [];
    function judge(b){ const w = way(b + 0.5, W0); if (!w) return; const X = w.x, Y = w.y, H = w.hd, Z = w.z;
      for (const o of L){ const u = b + 0.5 - o.s; if (u < U0 || u > U1) continue; const V = view(o); if (!V) continue; const p = o.p, dx = X - p.x, dy = Y - p.y, sh = Math.sin(p.hd), ch = Math.cos(p.hd), f0 = dx*sh + dy*ch, r0 = dx*ch - dy*sh; if (f0 < 3) continue; const a = H - p.hd, sa = Math.sin(a), ca = Math.cos(a), hz = V.h - clamp(Z - p.z + p.lp*u, -0.5*V.h, 0.5*V.h), F = o.cam.f, cell = 1/(160/o.crop.w);
        for (const side of [-1, 1]){ let open = null, out = 0, at = null, blind = false, top = 0, R0 = 0, nw = 0; E1.length = 0;   // R0: how sure the model is of the road here. Light concrete behind the curb often looks half like road (130-215 of 254): it takes nearly full certainty to call it road again
          for (let k=0;k<=170;k++){ const d = side*k*0.1, q = V.at(f0 - d*sa, r0 + d*ca, hz); if (!q){ if (open != null) break; continue; } const mx = q[0], my = q[1], road = val(o.m, 1, mx, my); if (road < 0){ if (open != null) break; continue; }
            if (val(o.m, 2, mx, my) > 110){ blind = true; out = 0; at = null; continue; } if (val(o.m, 3, mx, my) > 128){ if (open == null) continue; blind = true; break; }   // a car, or the own dash
            const e = val(o.m, 0, mx, my); E1.push(d, e); if (o.g){ const i = Math.round(mx/160*o.gw - 0.5), j = Math.round(my/80*o.gh - 0.5); WD[nw] = k*0.1; WE[nw] = e; WR[nw] = road; WG[nw++] = i < 0 || j < 0 || i >= o.gw || j >= o.gh ? -1 : o.g[j*o.gw + i]; } if (road > R0) R0 = road; if (road > 115 && road > R0*(out ? 0.95 : 0.8)){ open = d; out = 0; at = null; blind = false; continue; } if (!out) at = d; if (++out >= 6 && Math.abs(d - at) > 2.6*f0*Math.hypot(hz, r0 + d*ca)/(F*hz)*cell) break; }
          if (open == null) continue; const R = side < 0 ? B.l : B.r; let q = R.get(b); if (!q) R.set(b, q = {o: [], od: [], on: 0, hid: 0, dk: 0, n: 0, m: null, sp: 1, W: 0, seg: 0}); q.n++;
          // gutter, curb and sidewalk in one strip of light concrete (or a concrete drive): the lane model often takes all of it for road
          const st = u < 26 && (vAvg ?? 12) < 19 ? strip(nw, blind || at == null || out < 6 ? null : Math.abs(at)) : null; if (st === 'street'){ q.on++; q.od.push(open); continue; } if (st === 'unsure') continue;
          if (st){ const d = side*st.d, r = r0 + d*ca, f = f0 - d*sa, sg = Math.hypot(3*f*Math.hypot(hz, r)/(F*hz), 0.08); o.n++; q.o.push({d, w: 1/(sg*sg), u, gut: 0.3, top: 200, strip: st.to}); continue; }
          if (blind){ q.hid++; continue; } if (at == null || out < 6){ q.on++; q.od.push(open); continue; }   // hid: a car stood in the way; on: the road went on as far as the picture reached
          // the middle of the edge's own ridge next to it; far to the side one cell of the map is more than a metre wide, so the search widens with it
          const wide = f0*Math.hypot(hz, r0 + at*ca)/(F*hz)*cell, near = Math.max(0.5, 1.3*wide); let it = -1; for (let j=0;j<E1.length;j+=2) if (Math.abs(E1[j] - at) < near && E1[j+1] > top){ top = E1[j+1]; it = j; } if (top < 70) continue;
          let j0 = it, j1 = it, sw = 0, sd = 0; while (j0 > 0 && E1[j0-1] > top*0.55) j0 -= 2; while (j1 < E1.length-2 && E1[j1+3] > top*0.55) j1 += 2; if (j1 - it > (it - j0)*3 + 16 || it - j0 > (j1 - it)*3 + 16) continue; for (let j=j0;j<=j1;j+=2){ const e = E1[j+1] - top*0.5; sw += e; sd += e*E1[j]; }
          // far to the side a cell of the map is half a metre wide, the picture is much finer: where a light gutter shows next to the model's edge, it says where the curb is
          let d = sd/sw; if (wide > 0.3 && !(vAvg > 19)){ const g = gutter(nw, Math.abs(d), wide); if (g != null) d = side*g; } const r = r0 + d*ca, f = f0 - d*sa, px = f*Math.hypot(hz, r)/(F*hz), sg = Math.hypot(3*px, 0.06);
          const G = o.g; let gut = null; if (G){ const lum = q2 => { const e = d - side*q2, z = V.at(f0 - e*sa, r0 + e*ca, hz); if (!z) return NaN; const i = Math.round(z[0]/160*o.gw - 0.5), j = Math.round(z[1]/80*o.gh - 0.5); return i < 0 || j < 0 || i >= o.gw || j >= o.gh ? NaN : G[j*o.gw + i]; };
            const inn = mid([0.5, 0.8, 1.1, 1.4].map(lum).filter(v => v === v)), rim = [0.15, 0, -0.15, -0.35, -0.6, -0.9].map(lum).filter(v => v === v);
            if (rim.length >= 3 && inn === inn){ const hi = Math.max(inn, ...rim), step = Math.max(...rim.map(v => Math.abs(v - inn))); if (hi < 40 && step < 12 && top < 205){ q.dk++; continue; } }   // in the dark with nothing to see there the model only guesses
            if (u < 24){ const road = mid([0.8, 1, 1.2, 1.4].map(lum)), g2 = Math.max(mid([0.1, 0.2, 0.3].map(lum)), mid([-0.05, 0.02, 0.1].map(lum))); if (road === road && g2 === g2) gut = (g2 - road)/(road + 14); } }
          o.n++; q.o.push({d, w: 1/(sg*sg), u, gut, top}); } }
      for (const R of [B.l, B.r]){ const q = R.get(b); if (q) settle(q); } }
    // On the walk outwards (WD metres to the side, WE edge, WR road, WG brightness): does light concrete begin somewhere and go on for more than a gutter's width, although the
    // model saw no edge there (edge: where it did see one, or null)? The curb is where it is always: a gutter's width behind the seam. {d, to: where the light strip ends},
    // 'street': beyond the strip there is asphalt again (a street with a concrete gutter across its mouth), 'unsure': a strip, but nothing that looks like a curb near its seam
    const WD = new Float32Array(180), WE = new Float32Array(180), WR = new Float32Array(180), WG = new Float32Array(180), GUT = 0.45, FACE = 2.2, med5 = [];   // FACE: at night the headlights hit the curb's upright face squarely: it shines several times as bright as anything that lies flat, and then it is the curb itself, not the gutter
    const med = (a, b) => { med5.length = 0; for (let i=a;i<b;i++) if (WG[i] >= 0) med5.push(WG[i]); if (!med5.length) return null; med5.sort((x, y) => x - y); return med5[med5.length>>1]; };
    function strip(n, edge){ for (let i=9;i<n-8;i++){ if (WD[i] < 1 || WD[i] - WD[i-8] > 1.3) continue; const a = med(i - 8, i - 1), l = med(i + 1, i + 6); if (a == null || l == null || a < 24 || l < a*1.18 + 4 || WG[i+1] < a*1.12) continue;
        let j = i + 1, miss = 0, end = i; for (;j<n && miss < 3;j++){ if (WG[j] > a*1.12){ miss = 0; end = j; } else miss++; } const seam = (WD[i] + WD[i+1])/2, to = WD[end]; if (to - seam < 0.9){ i = end; continue; }   // (a line, or just the gutter)
        if (edge != null && edge - seam < 0.95) return null;   // the model saw the curb where it should be
        let back = 0; for (let k=end+1;k<n;k++) if (WR[k] > 200 && WG[k] >= 0 && WG[k] < a*1.12) back++; if (back >= 10) return 'street';
        let top = 0; for (let k=i-3;k<n && WD[k] < seam + 1;k++) if (k >= 0 && WE[k] > top) top = WE[k]; return top < 45 ? 'unsure' : {d: l > a*FACE ? seam : seam + GUT, to}; }
      return null; }
    // the light gutter within reach of the edge the model saw at e (one cell of its map is w metres wide there): how far out the curb behind it stands, or null
    function gutter(n, e, w){ let best = null; for (let i=6;i<n-3;i++){ const s = (WD[i] + WD[i+1])/2; if (s < e - 0.5 - w*0.5 || s > e + 0.3 + w*0.8) continue; const a = med(Math.max(0, i - 8), i), l = Math.min(WG[i+1], WG[i+2]); if (a == null || a < 24 || WG[i+2] < 0 || WG[i+1] < a*1.15 + 3 || l < a*1.12) continue;
        let j = i + 1, m = 0; while (j < n && WG[j] > a*1.12){ m = Math.max(m, WG[j]); j++; } const run = WD[j-1] - WD[i]; if (run < 0.25 || run > 0.95 || m < a*1.2 + 4){ i = j; continue; }   // (narrower: a painted line; wider: a sidewalk, or gravel beside the road)
        const d = m > a*FACE ? s : s + Math.min(GUT, Math.max(0.3, run)), z = Math.abs(d - e); if (!best || z < best[1]) best = [d, z]; i = j; }
      return best && best[0]; }
    // a metre's edge from all its sightings: the middle one, the near ones having the most say, and how far they scatter
    function settle(q){ if (!q.o.length) return; const O = q.o.map(o => [o.d, o.w/(1 + (o.u/16)**4)]).sort((a, b) => a[0] - b[0]); let W = 0, t = 0; for (const v of O) W += v[1]; for (const v of O){ t += v[1]; if (t >= W/2){ q.m = v[0]; break; } } let e = 0; for (const v of O) e += v[1]*Math.min(1, Math.abs(v[0] - q.m)); q.sp = e/W; q.W = W; }

    // How many looks saw the road go on past a place at this metre (the picture's own border proves nothing, and neither does a car in the way)
    const past = (q, m, side) => { let n = 0; for (const o of q.od) if ((o - m)*side > 0.8) n++; for (const o of q.o) if ((o.d - m)*side > 1.2) n++; return n; };
    // The edges of the road on both sides, in stretches: [{side, id, curb, s0, s1, at(s) -> metres to the right of the way driven}]. A stretch goes on behind parked cars and
    // across driveways; it stops where a street opens or where nothing was seen for long
    C.edges = () => { const out = []; for (const [side, R] of [[-1, B.l], [1, B.r]]){ const K = [...R.keys()].sort((a, b) => a - b), Q = [];
        for (const b of K){ const q = R.get(b); if (q.o.length < 2 || q.m == null || q.sp > 0.55 || q.o.length <= q.dk) continue; if (q.o.length < past(q, q.m, side)) continue; Q.push([b + 0.5, q.m, Math.min(60, q.W), q]); }   /* (more looks saw the road go on there: no edge) */
        let cur = []; const segs = [], flush = () => { if (cur.length >= 4 && cur[cur.length-1][0] - cur[0][0] >= 4) segs.push(cur); cur = []; };
        for (const p of Q){ const z = cur[cur.length-1]; if (z && (p[0] - z[0] > 4 || Math.abs(p[1] - z[1]) > 0.45 + 0.12*(p[0] - z[0]))){ const m = mid(cur.slice(-4).map(v => v[1])); if (p[0] - z[0] <= 4 && Math.abs(p[1] - m) <= 0.5 + 0.12*(p[0] - z[0])) cur.pop(); else flush(); } cur.push(p); } flush();
        const smooth = G => G.map(p => { let a0 = 0, a1 = 0, a2 = 0, b0 = 0, b1 = 0; for (const z of G){ const e = z[0] - p[0]; if (Math.abs(e) > 9) continue; const v = z[1] - p[1], w = z[2]*Math.exp(-e*e/18)/(1 + (v/0.3)**2); a0 += w; a1 += w*e; a2 += w*e*e; b0 += w*z[1]; b1 += w*e*z[1]; } const D = a0*a2 - a1*a1; return [p[0], D > a0*a0*0.5 ? (b0*a2 - b1*a1)/D : b0/a0]; });
        // stretches that belong together: a parked car, a driveway between them. joined: [{G: the metres seen, T: all points}]
        const J = []; for (const G of segs){ const T = smooth(G), z = J[J.length-1], br = z && bridge(z.T, T, R, side); if (br){ z.G = z.G.concat(G); z.T = z.T.concat(br, T); } else J.push({G, T}); }
        for (const {G, T} of J){ if (T[T.length-1][0] - T[0][0] < 6) continue; const ids = new Map(); for (const p of G) if (p[3].seg) ids.set(p[3].seg, (ids.get(p[3].seg)||0) + 1); let id = 0, n = 0; for (const [k, v] of ids) if (v > n && !out.some(o => o.id === k)){ n = v; id = k; } if (!id) id = ++segNo; for (const p of G) p[3].seg = id;
          // Curb, or does the pavement just end? A light strip of concrete along it says curb; else streets driven at town speed have curbs and fast roads do not
          let gw = 0, gs = 0, sw = 0, sn = 0; for (const p of G){ sw += p[3].sw||0; sn += p[3].sn||0; for (const o of p[3].o) if (o.gut != null){ gw += o.w; gs += o.w*o.gut; } } const walk = sn ? sw/sn : 0, gut = gw ? gs/gw : 0, v = vAvg ?? 12;
          const pr = 0.9*walk + (gut > 0.12 ? 0.5 : gut > 0.06 ? 0.25 : 0) + (v < 16 ? 0.35 : v < 20 ? 0.25 : v < 25 ? 0 : -0.4), was = kindOf.get(id), curb = pr > (was == null ? 0.3 : was ? 0.2 : 0.4); kindOf.set(id, curb);
          out.push({side, id, curb, walk, gut, s0: T[0][0], s1: T[T.length-1][0], pts: T, at: z => { let i = 0; while (i < T.length-2 && T[i+1][0] < z) i++; const a = T[i], b = T[i+1], t = clamp((z - a[0])/(b[0] - a[0]), 0, 1); return a[1] + (b[1] - a[1])*t; }}); } } return out; };
    // Places where the road is open at the side (a street, a wide drive): three metres and more in a row where most looks saw it go on past the line of the curb, which is
    // known from before or behind. [{side, a, b, m(s): where the curb would be}]
    C.openings = E => { const out = []; for (const [side, R] of [[-1, B.l], [1, B.r]]){ const G = E.filter(e => e.side === side).sort((a, b) => a.s0 - b.s0); if (!G.length) continue; let run = null; const flush = () => { if (run && run.b - run.a >= 2) out.push(run); run = null; };
        for (const b of [...R.keys()].sort((a, b) => a - b)){ const z = b + 0.5, l = G.filter(e => e.s1 < z).pop(), r = G.find(e => e.s0 > z); if (G.some(e => z >= e.s0 && z <= e.s1)){ flush(); continue; } const dl = l && z - l.s1, dr = r && r.s0 - z, m = l && r && dl + dr < 60 ? l.at(l.s1)*dr/(dl + dr) + r.at(r.s0)*dl/(dl + dr) : l && dl < 30 ? l.at(l.s1) : r && dr < 30 ? r.at(r.s0) : null, q = R.get(b), n = m == null ? 0 : past(q, m, side);
          if (m == null || n < 2 || n < (q.o.length + q.on)*0.4 || run && z - run.b > 1.5) flush(); if (m != null && n >= 2 && n >= (q.o.length + q.on)*0.4){ if (!run) run = {side, a: z, b: z, d: []}; run.b = z; run.d.push(m); } } flush(); }
      for (const o of out) o.m = z => o.d[clamp(Math.round(z - o.a), 0, o.d.length - 1)]; return out; };
    // For the map: what every look that lies D metres behind by now would have seen, had it known all this: r = a + b f + c f^2 in that look's own frame (f metres ahead,
    // r to the right). [{t: ms, lines, open}], each look once. all: the drive is over, take the rest too
    C.D = 40;
    C.give = all => { const out = []; let E = null, O = null; while (W.length && (all || done != null && done - W[0].s > C.D)){ const j = W.shift(); if (!E){ E = C.edges(); O = C.openings(E); } const sh = Math.sin(j.hd), ch = Math.cos(j.hd), w = {}, end = Math.min(j.s + 24, done ?? -1e9), lines = [], open = [];
        const from = (z, m) => { const v = way(z, w), x = v.x + Math.cos(v.hd)*m - j.x, y = v.y - Math.sin(v.hd)*m - j.y; return [x*sh + y*ch, x*ch - y*sh]; };
        for (const e of E){ const a = Math.max(e.s0, j.s + 4), b = Math.min(e.s1, end); if (b - a < 3) continue; const f = [], r = []; for (let z=a;z<=b+0.01;z+=1){ const q = from(z, e.at(z)); if (q[0] < 2 || f.length && q[0] < f[f.length-1] + 0.2) break; f.push(q[0]); r.push(q[1]); }
          while (f.length >= 4){ const q = ROADQ(f, r); let bad = 0; for (let i=0;i<f.length;i++) bad = Math.max(bad, Math.abs(q[0] + q[1]*f[i] + q[2]*f[i]*f[i] - r[i])); if (bad < 0.12 || f.length < 5){ if (bad < 0.3 && f[f.length-1] - f[0] >= 2.6) lines.push({id: 9e9 + e.id, a: q[0], b: q[1], c: q[2], f0: f[0], f1: f[f.length-1], d: 0, y: 0, k: e.curb ? 1 : 2, q: 0, n: 20, now: 1, paint: null, bare: null, blind: null, known: null}); break; } f.pop(); r.pop(); } }
        for (const o of O){ const a = Math.max(o.a, j.s + 4), b = Math.min(o.b, end); if (b - a < 1) continue; open.push({gap: 1, p: [0, 1, 2, 3].map(i => { const z = a + (b - a)*i/3; return from(z, o.m(z)).map(v => +v.toFixed(2)); })}); }
        out.push({t: j.t, lines, open}); } return out; };
    // r = a + b f + c f^2 through the points
    function ROADQ(x, y){ const n = x.length, x0 = x[0], k = 1/((x[n-1] - x0) || 1); let S = [0,0,0,0,0], T = [0,0,0]; for (let i=0;i<n;i++){ const u = (x[i] - x0)*k; let p = 1; for (let j=0;j<5;j++){ S[j] += p; if (j < 3) T[j] += p*y[i]; p *= u; } } S[4] += 1e-4; const [s0,s1,s2,s3,s4] = S, [t0,t1,t2] = T, D = s0*(s2*s4 - s3*s3) - s1*(s1*s4 - s2*s3) + s2*(s1*s3 - s2*s2), A = (t0*(s2*s4 - s3*s3) - s1*(t1*s4 - t2*s3) + s2*(t1*s3 - t2*s2))/D, B = (s0*(t1*s4 - t2*s3) - t0*(s1*s4 - s2*s3) + s2*(s1*t2 - s2*t1))/D, C = (s0*(s2*t2 - s3*t1) - s1*(s1*t2 - s2*t1) + t0*(s1*s3 - s2*s2))/D;
      return [A - B*k*x0 + C*k*k*x0*x0, B*k - 2*C*k*k*x0, C*k*k]; }

    // From one stretch to the next: a smooth curve on the ground (not along the way driven: who passes a parked car swerves). null: they do not fit, or a street opens there
    function bridge(A, D, R, side){ const a1 = A[A.length-1], d0 = D[0], g = d0[0] - a1[0]; if (g > 24 || Math.abs(d0[1] - a1[1]) > 0.5 + 0.06*g) return null;
      const xy = p => { const w = way(p[0]); return [w.x + Math.cos(w.hd)*p[1], w.y - Math.sin(w.hd)*p[1]]; }, dir = (T, i, k) => { const p = xy(T[i]), q = xy(T[clamp(i + k, 0, T.length-1)]), l = Math.hypot(q[0] - p[0], q[1] - p[1]) || 1, s = Math.sign(k); return [s*(q[0] - p[0])/l, s*(q[1] - p[1])/l]; };
      const p0 = xy(a1), p1 = xy(d0), t0 = dir(A, A.length-1, -6), t1 = dir(D, 0, 6), l = Math.hypot(p1[0] - p0[0], p1[1] - p0[1]), n = Math.max(2, Math.ceil(l/0.7)), H = []; if (t0[0]*t1[0] + t0[1]*t1[1] < 0.6) return null;
      for (let i=0;i<=n;i++){ const u = i/n, u2 = u*u, u3 = u2*u, h0 = 2*u3 - 3*u2 + 1, h1 = (u3 - 2*u2 + u)*l, h2 = 3*u2 - 2*u3, h3 = (u3 - u2)*l; H.push([h0*p0[0] + h1*t0[0] + h2*p1[0] + h3*t1[0], h0*p0[1] + h1*t0[1] + h2*p1[1] + h3*t1[1]]); }
      const out = []; let open = 0; for (let s = a1[0] + 1, i = 0; s < d0[0] - 0.4; s++){ const w = way(s), sh = Math.sin(w.hd), ch = Math.cos(w.hd), al = q => (q[0] - w.x)*sh + (q[1] - w.y)*ch, rt = q => (q[0] - w.x)*ch - (q[1] - w.y)*sh; while (i < n - 1 && al(H[i+1]) < 0) i++; const a = al(H[i]), b = al(H[i+1]), k = clamp(-a/((b - a) || 1), 0, 1), m = rt(H[i])*(1 - k) + rt(H[i+1])*k; out.push([s, m]);
        const q = R.get(Math.floor(s)); if (q){ const f = past(q, m, side); if (f >= 2 && f > q.o.length - f) open++; } }
      return open > 7 ? null : out; }
    return C;
  }
  return {make};
})();
if (typeof module !== 'undefined') module.exports = CURBS;

// How the phone sits over the road: its height, tilt, lean and aim, from how the road's surface itself passes under the camera.
//
// Two pictures taken a few metres apart are laid flat on the ground the way the phone is thought to sit, with the car's motion between them (speed, gyroscope) taken
// out. If all of that is right, every crack, seam, dash and patch falls onto itself. If the height is wrong, everything is off along the road by the same share of the way
// driven; if the tilt is wrong, far things more than near ones; if the lean is wrong, the left against the right; if the aim is wrong, to the side. So small pieces of
// road all over the picture are looked for a little around the place where they should be, and what they say together corrects the four numbers, bit by bit, each with
// its own uncertainty. Nothing is assumed about how wide a lane is or how long its dashes are (that differs from place to place), and no paint is needed.
//
// Where to begin is found by trying every height, tilt and aim (the table), and the table keeps watching: if some other height and tilt explains the road clearly better
// for a while, the measurement starts again from there.
//
// The tilt that counts is the one against the road. The tilt sensors know only the one against gravity, and on real roads that one swings by 1.3 to 2 degrees with every
// slope, while the phone's tilt against the road stays within 0.2 to 0.5 (measured on three real drives). So: a fixed tilt of the mount, plus the car's dip when it brakes,
// plus what the gyroscope felt within the last third of a second (bumps). The same goes for the lean.
//
// Three more things look like a wrong height or tilt for a while, and are measured along so that they do not end up in them: the road curving up or down ahead, the speed (GPS: some 0.15 m/s off, for
// seconds at a time), and what the gyroscope and the springs did between the two pictures.
//
// Lengths in metres, angles in radians, signs as in road.js: pitch = down, roll = right side down, yaw = turned to the left of the way the car goes.
const PLANE = (() => {
  // the ground, seen from the present look: 4.6 to 20.2 m ahead, 6 m to each side; the earlier look is laid flat 3 m further toward the car. A piece of road: 1.2 m wide, 2 m long
  const Z0 = 4.6, DZ = 0.1, NR = 156, MORE = 30, NA = NR + MORE, DX = 0.05, NC = 240, X0 = -NC/2*DX, HW = 12, HL = 10, W = 640, H = 320, NM = 12800;
  const S1 = NC + 1, PN = (2*HW + 1)*(2*HL + 1);
  // the table: heights 0.75 to 2.85 m in steps of 6%, tilts 6 degrees to each side in steps of 0.4, aims 4.2 degrees to each side in steps of 0.6 (only at the start)
  const NH = 24, NT = 31, NY = 15, LH = Math.log(0.75), DH = 0.058, DT = 0.4*Math.PI/180, DY = 0.6*Math.PI/180, RZ = 32, RX = 18, QUICK = 0.35;
  // the state: 0 ln height, 1 tilt of the mount, 2 bumps (tilt now against it), 3 lean, 4 aim, 5 how the road curves upwards (1/m), 6 how much faster the car is than thought (share),
  // 7 how fast the gyroscope drifts (tilt, rad/s).
  // And for every pair of pictures anew: what the gyroscope missed between them in 8 tilt, 9 lean, 10 turn, 11 the car's bouncing (metres), and 12-15 whatever else is wrong with one pair in height, tilt, lean, aim
  const STEP = 0.002, DIM = 33, HOLD = 0.001, NS = 8, NU = 16, OWN = [0.0007, 0.0006, 0.0003, 0.008, 0.006, 0.001, 0.002, 0.0008], LAP = 0.35, NOISE = 6;
  // an n x n matrix, inverted (small ones only); null when it cannot be
  const inv = (A, n) => { const M = Float64Array.from(A), I = new Float64Array(n*n); for (let i=0;i<n;i++) I[i*n+i] = 1;
    for (let c=0;c<n;c++){ let p = c; for (let r=c+1;r<n;r++) if (Math.abs(M[r*n+c]) > Math.abs(M[p*n+c])) p = r; if (!(Math.abs(M[p*n+c]) > 1e-14)) return null; if (p !== c) for (let k=0;k<n;k++){ let t = M[c*n+k]; M[c*n+k] = M[p*n+k]; M[p*n+k] = t; t = I[c*n+k]; I[c*n+k] = I[p*n+k]; I[p*n+k] = t; }
      const d = 1/M[c*n+c]; for (let k=0;k<n;k++){ M[c*n+k] *= d; I[c*n+k] *= d; } for (let r=0;r<n;r++) if (r !== c){ const f = M[r*n+c]; if (f) for (let k=0;k<n;k++){ M[r*n+k] -= f*M[c*n+k]; I[r*n+k] -= f*I[c*n+k]; } } } return I; };
  const mul = (A, B) => { const o = new Float64Array(9); for (let i=0;i<3;i++) for (let j=0;j<3;j++) o[i*3+j] = A[i*3]*B[j] + A[i*3+1]*B[3+j] + A[i*3+2]*B[6+j]; return o; };
  // the road's axes (right, up, ahead) -> the camera's (right, down, forward)
  const held = (pitch, roll, yaw) => { const c = Math.cos(pitch), s = Math.sin(pitch), cy = Math.cos(yaw), sy = Math.sin(yaw), cr = Math.cos(roll), sr = Math.sin(roll); return mul([cr, sr, 0, -sr, cr, 0, 0, 0, 1], [cy, 0, sy, s*sy, -c, -cy*s, -sy*c, -s, cy*c]); };
  // the camera's axes -> level ones (east, north, up), from the sensors: hd = the turns so far, down-tilt and lean against gravity
  const level = (hd, down, roll) => { const sh = Math.sin(hd), ch = Math.cos(hd), c = Math.cos(down), s = Math.sin(down), f = [sh*c, ch*c, -s], u0 = [sh*s, ch*s, c], cr = Math.cos(roll), sr = Math.sin(roll), r0 = [ch, -sh, 0];
    const r = r0.map((q, i) => q*cr - u0[i]*sr), u = u0.map((q, i) => q*cr + r0[i]*sr); return [r[0], -u[0], f[0], r[1], -u[1], f[1], r[2], -u[2], f[2]]; };
  const tr = A => [A[0], A[3], A[6], A[1], A[4], A[7], A[2], A[5], A[8]];
  const near1 = v => Math.max(-0.5, Math.min(0.5, v));

  // o.h: the height to begin with, o.sure: how sure that is (as a share); o.know = {h, pitch, roll, yaw}: how the phone sat the last time (it is checked, not believed)
  function make(o = {}){
    const P = {jumps: 0, last: {}}; let x = null, C, L = [], s = 0, hd = 0, sumT = 0, sumR = 0, quick = 0, last = null, n = 0, good = 0, dist = 0, lastS = -1e9, begun = false, doubt = 0, asked = 0, dip = 0, sPair = -9, tPair = -1e9, lostN = 0, given = null;   // x: ln height, tilt of the mount, bumps (tilt now against it), lean, aim; C: how unsure
    const G = [new Float32Array(NR*NC), new Float32Array(NA*NC)], IA = new Float64Array((NA+1)*S1), IB = new Float64Array((NA+1)*S1), IC = new Int32Array((NA+1)*S1), PT = new Float32Array(PN), SEEN = new Float32Array((2*RZ + 1)*(2*RX + 1));
    const TAB = new Float64Array(NH*NT*NY), AL = new Float64Array(NH*NT*NY), AC = new Float64Array(NT*NY), A1 = new Float64Array(NH*NT*NY), A2 = new Float64Array(NT*NY), S2 = new Float64Array(NT*NY), N2 = new Float64Array(NT*NY), HS = Float64Array.from({length: NH}, (_, a) => Math.exp(LH + a*DH)); let tn = 0, t0 = 0, ny = NY, tw = 0;
    const start = (h, th, ro, ya, sd) => { x = [Math.log(h), th, 0, ro, ya, 0, 0, x ? x[7] : 0]; C = new Float64Array(NS*NS); [...sd, 0.0006, 0.02, 0.0006].forEach((v, i) => { C[i*(NS+1)] = v*v; }); n = good = dist = doubt = 0; };
    const begin = (th, ro) => { job = null; const k = o.know; o.know = null; given = null; lostN = 0; if (k) start(k.h, k.pitch, k.roll, k.yaw, [0.05, 0.02, 0.008, 0.02, 0.02]); else start(o.h || 1.25, th, ro, o.yaw || 0, [o.sure || 0.22, 0.04, 0.008, 0.035, o.yawSd || 0.07]); clear(k ? 1 : NY); t0 = th; begun = !!k; };
    const clear = aims => { ny = aims; for (const A of [TAB, AL, AC]) A.fill(0); tn = tw = 0; };
    // a look, laid flat: N = the road's axes -> the look's camera, off = its camera's place seen from the present one (right, ahead), h = height. Outside the picture: -1
    function flat(q, N, off, h, out, rows, z0){ const cam = q.cam, F = cam.f, k1 = cam.k1||0, kx = W/q.crop.w, ky = H/q.crop.h, cu = (cam.vw/2 - q.crop.x)*kx - 0.5, cv = (cam.vh/2 - q.crop.y)*ky - 0.5, Fx = F*kx, Fy = F*ky, g = q.g; let i = 0;
      for (let a=0;a<rows;a++){ const f = z0 + a*DZ + off[1], r0 = X0 + off[0]; let X = N[0]*r0 - N[1]*h + N[2]*f, Y = N[3]*r0 - N[4]*h + N[5]*f, Z = N[6]*r0 - N[7]*h + N[8]*f; const ax = N[0]*DX, ay = N[3]*DX, az = N[6]*DX;
        for (let b=0;b<NC;b++, i++, X += ax, Y += ay, Z += az){ if (Z < 1){ out[i] = -1; continue; } let px = X/Z, py = Y/Z; if (k1){ const a0 = px, b0 = py; for (let k=0;k<3;k++){ const m = 1 + k1*(px*px + py*py); px = a0/m; py = b0/m; } } const u = cu + px*Fx, v = cv + py*Fy; if (!(u >= 1 && v >= 1 && u < W - 2 && v < H - 2)){ out[i] = -1; continue; }
          const c = u | 0, r = v | 0, fu = u - c, fv = v - r, k = r*W + c; out[i] = (g[k]*(1 - fu) + g[k+1]*fu)*(1 - fv) + (g[k+W]*(1 - fu) + g[k+W+1]*fu)*fv; } } }
    // is the ground at (x, f) bare road in this look? (the lane model's answers: road, vehicles, own car)
    const bare = (q, N, h, X, f) => { const cam = q.cam, a = N[0]*X - N[1]*h + N[2]*f, b = N[3]*X - N[4]*h + N[5]*f, z = N[6]*X - N[7]*h + N[8]*f; if (z < 1) return false; const c = Math.floor((cam.vw/2 + a/z*cam.f - q.crop.x)/q.crop.w*160), r = Math.floor((cam.vh/2 + b/z*cam.f - q.crop.y)/q.crop.h*80); if (c < 0 || r < 0 || c > 159 || r > 79) return false; const k = r*160 + c; return q.m[k] > 140 && q.m[NM + k] < 60 && q.m[2*NM + k] < 60; };
    // sums over the earlier look (G[1]), so that the mean and the spread of any piece of it cost nothing: values, squares, points outside the picture
    function sums(){ const A = G[1]; for (let r=0;r<NA;r++){ let a = 0, b = 0, m = 0; for (let c=0;c<NC;c++){ const v = A[r*NC + c], k = (r+1)*S1 + c + 1; if (v < 0) m++; else { a += v; b += v*v; } IA[k] = IA[k-S1] + a; IB[k] = IB[k-S1] + b; IC[k] = IC[k-S1] + m; } } }
    const sum = (I, r, c) => I[(r + HL + 1)*S1 + c + HW + 1] - I[(r - HL)*S1 + c + HW + 1] - I[(r + HL + 1)*S1 + c - HW] + I[(r - HL)*S1 + c - HW];
    // pieces of bare road with something on them in the present look (G[0]), the clearest first, from all over the ground: [contrast, row, column, part of the ground]
    function choose(q, N, h, most){ const B = G[0], cand = [], z = new Uint8Array(9), out = [];
      for (let r=HL;r<NR-HL;r+=9) for (let c=HW;c<NC-HW;c+=9){ const X = X0 + c*DX, f = Z0 + r*DZ; let ok = true; for (let i=-1;i<=1 && ok;i++) for (let j=-1;j<=1 && ok;j++) if (B[(r + i*HL)*NC + c + j*HW] < 0 || !bare(q, N, h, X + j*HW*DX, f + i*HL*DZ)) ok = false; if (!ok) continue;
        let a = 0, b = 0, k = 0; for (let i=-HL;i<=HL;i+=2) for (let j=-HW;j<=HW;j+=2){ const v = B[(r+i)*NC + c + j]; a += v; b += v*v; k++; } const sd = Math.sqrt(Math.max(0, b/k - (a/k)**2)); if (sd > 2) cand.push([sd, r, c, Math.min(2, Math.floor(r/NR*3))*3 + (X < -1 ? 0 : X > 1 ? 2 : 1)]); }
      cand.sort((a, b) => b[0] - a[0]); for (const k of cand) if (z[k[3]] < most){ z[k[3]]++; out.push(k); } return out; }
    // One piece, ready to be compared with any place of the earlier look: at(rows away, columns away, 1: every point, 2: every second one) = how alike (1: the same); -2: outside its picture
    function piece(r, c){ const A = G[1], B = G[0]; let m = 0, k = 0, e = 0; for (let i=-HL;i<=HL;i++) for (let j=-HW;j<=HW;j++) m += PT[k++] = B[(r+i)*NC + c + j]; m /= PN; for (k=0;k<PN;k++){ PT[k] -= m; e += PT[k]*PT[k]; }
      return (dz, dx, st) => { const R = r + MORE + dz, Q = c + dx; if (R < HL || R >= NA - HL || Q < HW || Q >= NC - HW || sum(IC, R, Q)) return -2; let v = 0, w = 0; for (let i=-HL;i<=HL;i+=st){ const k = (i + HL)*(2*HW + 1), p = (R + i)*NC + Q - HW; for (let j=0;j<=2*HW;j+=st) v += PT[k + j]*A[p + j]; w++; }
        const a = sum(IA, R, Q), b = sum(IB, R, Q) - a*a/PN; return b > PN ? v*(st > 1 ? PN/(w*(HW + 1)) : 1)/Math.sqrt(e*b) : -1; }; }
    // where the pieces are in the earlier look, up to mz rows and mx columns off: [x, f, dz, dx, how sharply along, across]
    function* pieces(q, N, h, mz, mx){ const out = [], ns = 2*mx + 7, R = new Float64Array((2*mz + 7)*ns);
      const K = choose(q, N, h, 7); out.asked = K.length; for (const [, r, c] of K){ yield; const at = piece(r, c);
        // first every second point of the piece, everywhere; then all of them, round the best place
        let bz = 0, bx = 0, bv = -2; for (let i=-mz;i<=mz;i++) for (let j=-mx;j<=mx;j++){ const v = at(i, j, 2); if (v > bv){ bv = v; bz = i; bx = j; } } if (bv < 0.6) continue; R.fill(NaN); const full = (i, j) => { const k = (i + mz + 3)*ns + j + mx + 3; return R[k] === R[k] ? R[k] : (R[k] = at(i, j, 1)); };
        bv = full(bz, bx); for (let it=0;it<4;it++){ let mv = false; const z = bz, y = bx; for (let i=-1;i<=1;i++) for (let j=-1;j<=1;j++){ const a = z + i, b = y + j; if (Math.abs(a) > mz || Math.abs(b) > mx) continue; const v = full(a, b); if (v > bv){ bv = v; bz = a; bx = b; mv = true; } } if (!mv) break; }
        if (bv < 0.75 || Math.abs(bx) >= mx) continue; const zu = full(bz + 1, bx), zd = full(bz - 1, bx), xu = full(bz, bx + 1), xd = full(bz, bx - 1); if (Math.min(xu, xd) < -1) continue;
        // How sure is that place? A piece tells how far it moved only in a direction in which it stops looking like itself: a long line or a tire track says nothing about "along itself", however it lies (it was let vote there
        // once: in every bend, where lines run slantwise, the lean came out a degree wrong). So: the slopes of the brightness that both pictures have in common (what is only in one of them is noise)
        const g = slopes(r, c, bz, bx), edge = Math.abs(bz) >= mz || Math.min(zu, zd) < -1; if (!g) continue; const rest = Math.max(0.02, 1 - bv), k = PN/(2*rest*NOISE), low = 0.1*rest; let [a, b, m] = g; { const p = (a + b)/2, q = Math.hypot((a - b)/2, m), l1 = Math.max(0, p + q - low), l2 = Math.max(0, p - q - low), f = q > 1e-9 ? (l1 - l2)/(2*q) : 0, e = (l1 + l2)/2 - f*p; a = a*f + e; b = b*f + e; m *= f; }
        a = Math.max(0, a)*k/DZ/DZ; b = Math.max(0, b)*k/DX/DX; m *= k/DZ/DX; if (edge && a > 4) continue; const cz = Math.max(1e-4, 2*bv - zu - zd), cx = Math.max(1e-4, 2*bv - xu - xd);
        out.push([X0 + c*DX, Z0 + r*DZ, (bz + (edge ? 0 : near1((zu - zd)/2/cz)))*DZ, (bx + near1((xu - xd)/2/cx))*DX, a, b, m, bv]); }
      return out; }
    // the brightness slopes that the present piece and its place in the earlier look have in common: [along x along, across x across, along x across], for pieces of unit contrast.
    // A line gets paler and softer with the distance, in both pictures alike, and that change rides along with the car: it said "nothing has moved". So of the slopes along the road the part that is only a paling (it goes
    // with the brightness itself) or a softening (it goes with how sharply the brightness bends across the road) does not count
    function slopes(r, c, dz, dx){ const A = G[1], B = G[0], R = r + MORE + dz, Q = c + dx; let a = 0, b = 0, m = 0; const u = smooth(A, R, Q), v = smooth(B, r, c), s = Math.sqrt(u.e*v.e); if (!(s > 0)) return null;
      for (let i=1-HL;i<HL;i++) for (let j=1-HW, p=(R+i)*NC + Q + j, q=(r+i)*NC + c + j;j<HW;j++, p++, q++){ const uz = (A[p+NC] - A[p-NC])/2 - u.a*(A[p] - u.m) - u.b*(A[p+1] + A[p-1] - 2*A[p]), vz = (B[q+NC] - B[q-NC])/2 - v.a*(B[q] - v.m) - v.b*(B[q+1] + B[q-1] - 2*B[q]), ux = (A[p+1] - A[p-1])/2, vx = (B[q+1] - B[q-1])/2; a += uz*vz; b += ux*vx; m += (uz*vx + ux*vz)/2; }
      return [a/s, b/s, m/s]; }
    // a piece's mean (m), contrast (e), and how much it pales (a) and softens (b) along the road
    function smooth(A, R, Q){ let m = 0, e = 0, uu = 0, uk = 0, kk = 0, zu = 0, zk = 0; for (let i=-HL;i<=HL;i++) for (let j=-HW, p=(R+i)*NC + Q - HW;j<=HW;j++, p++){ m += A[p]; e += A[p]*A[p]; } m /= PN; e -= m*m*PN;
      for (let i=1-HL;i<HL;i++) for (let j=1-HW, p=(R+i)*NC + Q + j;j<HW;j++, p++){ const u = A[p] - m, k = A[p+1] + A[p-1] - 2*A[p], z = (A[p+NC] - A[p-NC])/2; uu += u*u; uk += u*k; kk += k*k; zu += z*u; zk += z*k; } const d = uu*kk - uk*uk; return d > 1e-6*uu*kk ? {m, e, a: (zu*kk - zk*uk)/d, b: (zk*uu - zu*uk)/d} : {m, e, a: 0, b: 0}; }

    // ---- the table: how well every height, tilt and aim explains what was seen ----
    // The corrections only find their way from nearby. Where to begin, and whether the present answer is still the best of all, this table says: a piece of road can be compared with any place of the earlier look, and
    // every height, tilt and aim says at which place it should be. Chance likenesses scatter over the table, the truth adds up. A piece votes with what is special about a place: how much more alike it is there than
    // 0.8 m before and behind (AL: ends of dashes, spots, cracks: they know the height), and than 0.2 m to the left and right (AC: lines: they know tilt and aim, as they stay parallel, but nothing about the height:
    // a line matches best where it is equally blurred, and voted for "very high" once; so what they say is averaged over all heights).
    // mid: the tilt in the middle of the table, now: the one the looks were laid flat with; at the start for every aim, later only for the present one
    function* table(q, N, h, now, mid, d, keep){ let w1 = 0, any = 0; const n3 = NH*NT*ny; A1.fill(0, 0, n3); A2.fill(0, 0, NT*ny); const wc = 2*RX + 1, y1 = (ny-1)/2;
      for (const [sd, r, c] of choose(q, N, h, 3)){ const at = piece(r, c), Z = Z0 + r*DZ, X = X0 + c*DX, al = Math.atan(h/Z), w = Math.min(1, (sd/8)**2); SEEN.fill(9); any++; w1 += w; N2.fill(0); S2.fill(0);
        const see = (i, j) => { if (i < -RZ || i > RZ || j < -RX || j > RX) return -2; const k = (i + RZ)*wc + j + RX, v = SEEN[k]; return v < 9 ? v : (SEEN[k] = at(i, j, 2)); };
        for (let b=0;b<NT;b++){ const th = mid + (b - (NT-1)/2)*DT, a1 = al + th - now; if (a1 < 0.03) continue; const ta = Math.tan(a1); for (let a=0;a<NH;a++){ const Z1 = HS[a]/ta, a2 = Math.atan(HS[a]/(Z1 + d)) - th + now; if (a2 < 0.02) continue; const Z2 = h/Math.tan(a2), i = Math.round((Z2 - d - Z)/DZ); if (i < -RZ || i > RZ) continue;
          const x0 = X*(Z1/Z*Z2/(Z1 + d) - 1); for (let y=0;y<ny;y++){ const j = Math.round((x0 + d*(y - y1)*DY)/DX), v = see(i, j); if (v < -1.5) continue; const u1 = see(i - 8, j), u2 = see(i + 8, j), k = b*ny + y; if (u1 > -1.5 && u2 > -1.5) A1[a*NT*ny + k] += w*(v - (u1 + u2)/2); const v1 = see(i, j - 4), v2 = see(i, j + 4); if (v1 > -1.5 && v2 > -1.5){ S2[k] += v - (v1 + v2)/2; N2[k]++; } } } }
        for (let k=0;k<NT*ny;k++) if (N2[k]) A2[k] += w*S2[k]/N2[k]; yield; }
      if (any < 2) return false; tn++; tw = tw*keep + 1; w1 = Math.max(w1, 2); for (let i=0;i<n3;i++) AL[i] = AL[i]*keep + A1[i]/w1; for (let i=0;i<NT*ny;i++) AC[i] = AC[i]*keep + A2[i]/w1;
      // (and what is usual for a phone in a car, which counts less the more has been seen: 1.3 m, give or take a quarter)
      for (let a=0, i=0;a<NH;a++){ const u = 0.5*(Math.log(HS[a]/1.3)/0.25)**2; for (let k=0;k<NT*ny;k++, i++) TAB[i] = AL[i] + AC[k] - u; } return true; }
    const sub = (l, c, r) => { const q = 2*c - l - r; return q > 1e-9 ? near1((r - l)/2/q) : 0; };
    // the best of all: height, tilt against the table's middle, aim against the present one; v: how good; next: the best one with quite another height
    const best = () => { const n3 = NH*NT*ny; let k = 0; for (let i=1;i<n3;i++) if (TAB[i] > TAB[k]) k = i; const y = k % ny, b = (k - y)/ny % NT, a = Math.floor(k/ny/NT), ea = a === 0 || a === NH-1, eb = b === 0 || b === NT-1, ey = ny > 1 && (y === 0 || y === ny-1), T = (i, j, l) => TAB[(i*NT + j)*ny + l];
      let next = 0; for (let i=0;i<NH;i++) if (Math.abs(i - a) > 3) for (let k=i*NT*ny;k<(i+1)*NT*ny;k++) if (TAB[k] > next) next = TAB[k]; const n = Math.max(1, tw);
      return {h: Math.exp(LH + (a + (ea ? 0 : sub(T(a-1, b, y), T(a, b, y), T(a+1, b, y))))*DH), dt: (b + (eb ? 0 : sub(T(a, b-1, y), T(a, b, y), T(a, b+1, y))) - (NT-1)/2)*DT, dy: ny > 1 ? (y + (ey ? 0 : sub(T(a, b, y-1), T(a, b, y), T(a, b, y+1))) - (NY-1)/2)*DY : 0, v: TAB[k]/n, along: AL[k]/n, next: next/n, n: tn, edgeH: ea, edgeT: eb}; };
    // how good the present answer is in the table, against the best of all (1: as good); only once the table is about the present aim
    const worth = () => { if (ny > 1 || !tn) return 1; const a = Math.max(0, Math.min(NH - 1.001, (x[0] - LH)/DH)), i = a | 0, f = a - i, b = (NT-1)/2; let m = 0; for (let k=0;k<NH*NT;k++) if (TAB[k] > m) m = TAB[k]; return m > 0 ? (TAB[i*NT + b]*(1-f) + TAB[(i+1)*NT + b]*f)/m : 1; };

    // What the pieces say about everything together: the most likely state, given what was known before (x, C) and what one pair of pictures can get wrong by itself. share: how much of the way between the two
    // pictures is new (two pairs that share most of their way are not two opinions). Pieces overlap, too (LAP)
    const J1 = new Float64Array(NU), J2 = new Float64Array(NU);
    function solve(T, d, h, share, dt){ const Ci = inv(C, NS); if (!Ci) return null; const A = new Float64Array(NU*NU), b = new Float64Array(NU); let y = new Float64Array(NU), I = null, fz = 0, fx = 0, nz = 0, nx = 0;
      for (let it=0;it<12;it++){ A.fill(0); b.fill(0); fz = fx = nz = nx = 0;
        for (const [X, Z, dz, dx, a, c, m] of T){ const E = Z + d, t = d*(2*Z + d)/h, sz = 0.0016 + (0.002*Z*Z/h)**2, sx = 0.0003;
          // (where a piece shows up too far, the phone is lower than thought, or tilted further down, or the car went further)
          J1[0] = J1[12] = -d; J1[1] = J1[2] = J1[13] = t; J1[3] = J1[14] = d*X/h; J1[4] = J1[15] = 0; J1[5] = d*(Z*Z - Z*d - d*d)/(2*h); J1[6] = d; J1[8] = (E*E + h*h)/h; J1[7] = J1[8]*dt; J1[9] = X*E/h; J1[10] = X; J1[11] = E/h;
          J2[0] = J2[12] = J2[3] = J2[14] = J2[5] = J2[6] = 0; J2[1] = J2[2] = J2[13] = X*d/h; J2[4] = J2[15] = d; J2[8] = X*E/h; J2[7] = J2[8]*dt; J2[9] = h + X*X/h; J2[10] = -E; J2[11] = X/h;
          // how much the two directions count, with what else is uncertain about a piece's place (sz, sx)
          const p = 1 + sz*a, q = sz*m, r = sx*m, s = 1 + sx*c, D = p*s - q*r, V = (a*s - m*r)/D, U = (c*p - m*q)/D, M = (m*p - a*q)/D;
          /* (the looks were laid flat on a road that does not curve, with the speed and the gyroscope as they are: what is known about these already comes off) */ let ez = dz - J1[5]*x[5] - J1[6]*x[6] - J1[7]*x[7], ex = dx - J2[7]*x[7]; const e0 = ez, x0 = ex; for (let i=0;i<NU;i++){ ez -= J1[i]*y[i]; ex -= J2[i]*y[i]; } const w = 1/(1 + (V*ez*ez + 2*M*ez*ex + U*ex*ex)/6)**2*LAP*share; if (V > 16){ nz++; if (V*ez*ez < 5) fz++; } if (U > 100){ nx++; if (U*ex*ex < 5) fx++; }
          for (let i=0;i<NU;i++){ const v1 = w*(V*J1[i] + M*J2[i]), v2 = w*(M*J1[i] + U*J2[i]); b[i] += v1*e0 + v2*x0; if (v1 || v2) for (let j=0;j<NU;j++) A[i*NU+j] += v1*J1[j] + v2*J2[j]; } }
        for (let i=0;i<NS;i++) for (let j=0;j<NS;j++) A[i*NU+j] += Ci[i*NS+j]; for (let i=NS;i<NU;i++) A[i*NU+i] += 1/OWN[i-NS]**2; I = inv(A, NU); if (!I) return null;
        const y2 = new Float64Array(NU); let mv = 0; for (let i=0;i<NU;i++){ let v = 0; for (let j=0;j<NU;j++) v += I[i*NU+j]*b[j]; y2[i] = v; if (i < 5) mv += Math.abs(v - y[i]); } y = y2; if (mv < 1e-5) break; }
      return {y, I, nz, nx, fz: nz ? fz/nz : 1, fx: nx ? fx/nx : 1}; }
    const learn = R => { for (let i=0;i<NS;i++) if (!(Math.abs(R.y[i]) < 0.3)) return false; x = x.map((v, i) => v + R.y[i]); for (let i=0;i<NS;i++) for (let j=0;j<NS;j++) C[i*NS+j] = (R.I[i*NU+j] + R.I[j*NU+i])/2; return true; };
    // a new start from what the table says; lean and aim stay as they are (they are less sure then)
    const sd = i => Math.sqrt(C[i*(NS+1)]);
    const restart = (B, pitch) => { start(B.h, pitch, x[3], x[4] + B.dy, [0.05, 0.009, 0.004, Math.max(0.02, sd(3)), B.dy ? 0.01 : Math.max(0.02, sd(4))]); clear(1); };

    // A look at time t (ms), ds metres after the one before; mv: how the camera turned since then, as the gyroscope felt it: [to the right, upwards, right side down]; th, ro: the sensors' down-tilt and lean now,
    // nod: how much of the tilt is the car's dip (it brakes). E: the lane model's picture section and answers
    P.look = (t, ds, mv, th, ro, E, cam, nod = 0) => { if (th == null || !E || !E.px || E.maps.length < 7*NM) return null; if (!x) begin(th, ro); const dt = last == null ? 0 : Math.max(0, Math.min(1, (t - last.t)/1000)); if (last && t - last.t > 1500) L = [];
      const m = mv && last ? mv : last ? [0, last.th - th, ro - last.ro] : [0, 0, 0], v0 = Math.max(1, dt > 0 ? ds/dt : 1); s += ds; hd += m[0]; dip = nod;
      if (last){ const a = Math.exp(-dt/QUICK); x[2] = Math.max(-0.05, Math.min(0.05, x[2]*a - m[1] - (nod - last.nod))); since *= a; quick = Math.max(-0.05, Math.min(0.05, quick*a + m[2])); fade(2, a, 0.0035);
        // the road's curve up or down: gentler where one drives fast (what is comfortable); the speed's error lasts for some three seconds
        const q = Math.exp(-ds/25), e = Math.exp(-dt/3); x[5] *= q; x[6] *= e; fade(5, q, Math.min(0.0009, 0.1/v0/v0)); fade(6, e, Math.min(0.05, 0.17/v0)); C[7*(NS+1)] += 0.00005**2*dt/10; const w = Math.min(5, ds)/100; C[0] += HOLD**2*w; C[NS+1] += 0.0006**2*w; C[3*(NS+1)] += 0.0012**2*w; C[4*(NS+1)] += 0.0008**2*w; } last = {t, th, ro, nod}; sumT -= m[1]; sumR += m[2];
      if (ds < 0.02 || s - lastS < 0.6) return null; lastS = s;
      // the picture in grey, a little smoothed (the pixels' own noise) and evened out, and the lane model's answers about the ground
      const st = E.stride || 4, p = E.px, g = new Float32Array(W*H), q = {t, s, hd, sumT, sumR, cam, crop: {...E.crop}, g, m: E.maps.slice(4*NM, 7*NM)}; for (let i=0, j=0;i<W*H;i++, j+=st) g[i] = p[j]*0.3 + p[j+1]*0.6 + p[j+2]*0.1; soft(g); even(g); L.push(q); while (L.length > 9 || L.length > 2 && s - L[1].s > 9) L.shift(); if (job || t - tPair < (n < 40 || lostN ? 190 : 440)) return null;
      const h = Math.exp(x[0]), pitch = x[1] + x[2] + nod, roll = x[3] + quick, sdT = Math.sqrt(Math.max(0, C[NS+1] + C[2*NS+2] + 2*C[NS+2])), miss = Math.hypot(sd(0), sd(6), 24/h*sdT);   // how far things may be off, as a share of the way between the two pictures
      let a = null; for (const l of L){ const d = s - l.s; if (d < (begun ? 0.6 : 1.2)) break; if (d > 6.5) continue; if (!a || miss*d > 0.35 && begun || d >= (begun ? 3 : 2)) a = l; if (d < 3.6 && (!begun || miss*d < 0.35)) break; } if (!a) return null; const d = s - a.s, dh = hd - a.hd; if (Math.abs(dh) > 0.35) return null; tPair = t;
      job = pair(q, a, {t, d, dh, h, pitch, roll, yaw: x[4], th, ro, nod, sumT, sumR, s, hd, miss, sdA: sd(4)}); since = 1; if (!o.slices) P.work(1e9); return P.get(); };
    // One pair of pictures, in small steps (work() runs them): q the present look, a the earlier one, k: how everything was thought to be when the present picture was taken
    let job = null, since = 1; const clock = () => typeof performance !== 'undefined' ? performance.now() : Date.now();
    function* pair(q, a, k){ const {t, d, dh, h, pitch, roll, yaw, nod} = k, M = held(pitch, roll, yaw), Na = mul(mul(tr(level(a.hd, k.th - k.sumT + a.sumT, k.ro - k.sumR + a.sumR)), level(k.hd, k.th, k.ro)), M); flat(q, M, [0, 0], h, G[0], NR, Z0); yield; flat(a, Na, [-Math.sin(dh/2)*d, Math.cos(dh/2)*d], h, G[1], NA, Z0 - MORE*DZ); sums(); P.last = {d};
      // begin at the table's clear winner; later it is asked now and then whether the present answer still is
      if (!begun){ const mid = t0 + x[2] + nod; if (!(yield* table(q, M, h, pitch, mid, d, 0.99)) || tn < 6) return; const B = best(); P.last.best = B; if (P.debug) P.debug(t);
        if (B.edgeT){ if (tn >= 12){ t0 += B.dt; clear(NY); x[1] = t0; } return; } if (!B.edgeH && tn >= 8 && B.v > 0.15){ restart(B, t0 + B.dt); begun = true; } return; }
      if (n < 60 || asked++ % 4 === 0){ yield* table(q, M, h, pitch, pitch, d, 0.98); doubt = worth() < 0.6 && tn > 6 ? doubt + 1 : 0; if (doubt > 6){ const B = best(); if (!B.edgeH && !B.edgeT){ restart(B, x[1] + B.dt); P.jumps++; return; } } }
      const mz = Math.max(3, Math.min(16, Math.ceil((3*k.miss*d + 0.1)/DZ))), mx = Math.max(3, Math.min(9, Math.ceil((3*k.sdA*d + 0.06)/DX))), T = yield* pieces(q, M, h, mz, mx); Object.assign(P.last, {n: T.length, mz, mx});
      // Hardly anything fits any more, although there is enough to see: the phone was moved in its holder (or sits differently than on the last drive). Held right, 54 to 74% of the pieces find their place on every road tried, by
      // night too; held wrong, 2 to 28%. A car's shadow or a dark stretch does that as well, but not for long (nine pairs in a row at most)
      const miss1 = () => { if (T.asked >= 12 && ++lostN > (n < 8 ? 10 : 24)){ begin(k.th, k.ro); P.jumps++; } };
      if (T.length < 5 || T.asked >= 12 && T.length < 0.3*T.asked) return miss1(); const R = solve(T, d, h, Math.min(1, (k.s - sPair)/d), (t - a.t)/1000); if (!R) return; Object.assign(P.last, {T, R, h, pitch, roll, yaw, t, dh, a: {t: a.t, th: a.sumT, ro: a.sumR, hd: a.hd, s: a.s}, b: {t, th: k.sumT, ro: k.sumR, hd: k.hd, s: k.s}, fz: R.fz, fx: R.fx, nz: R.nz, nx: R.nx}); if (R.fz < 0.6 || R.fx < 0.6) return miss1(); lostN = Math.max(0, lostN - 2);
      R.y[2] *= since; if (learn(R)){ sPair = k.s; n++; dist += Math.min(d, 4); good += (Math.min(R.fz, R.fx) - good)/Math.min(n, 20); } }   // (since: a bump has partly died away by the time it is known)
    // o.slices: look() only notes the pair, and the page gives it a few milliseconds of every frame, so that the picture never stands still for it. Returns whether there is more to do
    P.work = ms => { if (!job) return false; const j = job, t1 = clock() + ms; let r; do r = j.next(); while (!r.done && job === j && clock() < t1); if (r.done && job === j) job = null; return !!job; };
    // a part of the state that forgets: a = how much of it is left, sd: how large it usually is
    const fade = (i, a, sd) => { for (let j=0;j<NS;j++){ C[i*NS+j] *= a; C[j*NS+i] *= a; } C[i*(NS+1)] += sd*sd*(1 - a*a); };
    // Light that moves along with the car (the pool of its headlights, reflections in the windshield, its own shadow) says "nothing has moved". What stays at the same place in the picture for many looks is such light:
    // the average picture, in blocks of 8 x 8, without narrow things like lines (the middle one of nine neighbors), is divided out
    const BW = W/8, BH = H/8, AV = new Float32Array(BW*BH), PO = new Float32Array(BW*BH), M9 = new Float32Array(9); let evens = 0;
    function even(g){ const k = 1/Math.min(40, ++evens); for (let r=0;r<BH;r++) for (let c=0;c<BW;c++){ let v = 0; for (let i=1;i<8;i+=2) for (let j=1, o=(r*8+i)*W + c*8;j<8;j+=2) v += g[o+j]; const q = r*BW + c; AV[q] += (v/16 - AV[q])*k; }
      for (let r=0;r<BH;r++) for (let c=0;c<BW;c++){ let n = 0; for (let j=-4;j<=4;j++){ const q = c + j; if (q < 0 || q >= BW) continue; const v = AV[r*BW+q]; let i = n++; while (i > 0 && M9[i-1] > v){ M9[i] = M9[i-1]; i--; } M9[i] = v; } PO[r*BW+c] = M9[n >> 1]; }
      const up = new Float32Array(BW); for (let r=0;r<H;r++){ const f = Math.max(0, Math.min(BH - 1.001, (r - 3.5)/8)), i = f | 0, e = f - i; for (let c=0;c<BW;c++) up[c] = PO[i*BW+c]*(1-e) + PO[(i+1)*BW+c]*e; for (let c=0, o=r*W;c<W;c++){ const f = Math.max(0, Math.min(BW - 1.001, (c - 3.5)/8)), i = f | 0, e = f - i; g[o+c] *= 100/Math.max(DIM, up[i]*(1-e) + up[i+1]*e); } } }
    const row = new Float32Array(W); function soft(g){ for (let r=0;r<H;r++){ const o = r*W; let a = g[o], b = g[o]; for (let c=0;c<W;c++){ const z = c < W-1 ? g[o+c+1] : b; const v = (a + 2*b + z)/4; a = b; b = z; g[o+c] = v; } } row.set(g.subarray(0, W)); for (let r=0;r<H;r++){ const o = r*W, e = r < H-1 ? o + W : o; for (let c=0;c<W;c++){ const b = g[o+c], v = (row[c] + 2*b + g[e+c])/4; row[c] = b; g[o+c] = v; } } }
    // null until it is known well: the height to 3%, the tilt to 0.3 degrees
    P.get = () => !x || !begun || n < 8 || doubt > 3 || !(sd(0) < 0.03 && sd(1) < 0.0052 && sd(3) < 0.012 && sd(4) < 0.0052) ? null : P.raw();
    P.raw = () => x && {h: Math.exp(x[0]), pitch: x[1], now: x[1] + x[2] + dip, roll: x[3], yaw: x[4], hill: x[5], fast: x[6], drift: x[7], sd: sd(0), sdPitch: sd(1), sdRoll: sd(3), sdYaw: sd(4), sdHill: sd(5), sdFast: sd(6), sdDrift: sd(7), n, fit: good, dist, begun, table: tn ? best() : null, worth: tn ? worth() : 0};
    // How the phone is held against the road at time t (T: the sensors' {pitch, roll} then, nod: the car's dip then), or null while that is not known well. The height given out changes only in steps that matter,
    // so that nobody has to rescale a map for half a millimetre
    P.pose = (t, T, nod = 0) => { if (!T || !last || !P.get()) return null; const a = Math.exp(-Math.max(0, t - last.t)/1000/QUICK), b = Math.max(-0.05, Math.min(0.05, (x[2] + (T.pitch - nod) - (last.th - last.nod))*a)), r = (quick + T.roll - last.ro)*a, h = Math.exp(x[0]); if (given == null || Math.abs(h/given - 1) > STEP) given = h;
      return {h: given, pitch: x[1] + nod + b, roll: x[3] + r, yaw: x[4], sdYaw: sd(4), known: true}; };
    // ... and when nothing nods or shakes: for a look from some time ago, and for the start of the next drive
    P.mount = () => P.get() && {h: given ?? Math.exp(x[0]), pitch: x[1], roll: x[3], yaw: x[4], sdYaw: sd(4), n};
    P.reset = () => { x = job = null; L = []; last = null; n = 0; s = hd = sumT = sumR = quick = evens = 0; lastS = -1e9; begun = false; doubt = 0; sPair = tPair = -1e9; given = null; };
    P.table = () => ({TAB, AL, AC, tn, tw, t0, NH, NT, ny, LH, DH, DT, DY});
    return P; }
  return {make};
})();
if (typeof module !== 'undefined') module.exports = PLANE;

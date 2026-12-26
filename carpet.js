// The road laid out flat, like a carpet, from the lane model's own answers.
//
// The line tracker (road.js) has to say at once, from far off, where the lines go on. That is what the driver sees. But the finished map does not have to guess: a moment later the car has
// driven there, and the motion sensors know the way it took to a few centimetres. So every answer of the lane model is kept until then, and laid down flat along that way: where it saw paint,
// where the road's edge, and what colour. Twenty looks and more lie on top of each other, the nearest counting most, and what remains is a sharp picture of the road from above: every dash,
// both strokes of a double line, the curb. Nothing in it depends on which line was taken for which.
//   main thread: CARPET.keeper() -> add(look), give(hillOf) -> packets, once the car has driven through what a look showed
//   map worker:  CARPET.make() -> lay(packet), done() -> strokes: pieces of paint and edge, as metres along the way driven (s) and beside it (x, right is positive)
// Nothing here needs a page: tests/live/carpet.js runs it on a whole drive in seconds.
const CARPET = (() => {
  const DS = 0.2, DX = 0.05, XM = 12, NX = Math.round(2*XM/DX) + 1, NC = 12800, NEAR = 4, FAR = 24, REACH = 44, YW = 320, YH = 160;

  // ---- main thread: looks wait here until the road they showed has been driven ----
  function keeper(){
    let W = [], tLast = null; const K = {get since(){ return W.length ? W[0].t : null; }, get waiting(){ return W.length; }};
    K.reset = () => { W = []; tLast = null; };
    // E: {maps, crop, px, pw, ph, stride}: the lane model's answer; v: speed, m/s
    K.add = (t, E, cam, v) => { if (!E || !E.maps || E.maps.length < 7*NC || !E.px) return; if (tLast != null && (t <= tLast || v != null && v*(t - tLast) < 300)) return; tLast = t;   // (30 cm on at least: standing still the same picture says nothing new)
      const m = new Uint8Array(3*NC), M = E.maps; m.set(M.subarray(2*NC, 4*NC)); for (let i=0;i<NC;i++) m[2*NC+i] = Math.max(M[5*NC+i], M[6*NC+i]);   // paint, the road's edge, what stands in the way (vehicles, the own car)
      // how yellow the picture is there: only the difference to the road beside it is used, so night lamps do not matter
      const pw = E.pw || 640, st = E.stride || 4, y = new Uint8Array(YW*YH), px = E.px; for (let j=0;j<YH;j++) for (let i=0;i<YW;i++){ const a = (j*2*pw + i*2)*st, b = a + pw*st; const q = (px[a] + px[a+st] + px[b] + px[b+st] + px[a+1] + px[a+st+1] + px[b+1] + px[b+st+1])/8 - (px[a+2] + px[a+st+2] + px[b+2] + px[b+st+2])/4 + 128; y[j*YW+i] = q < 0 ? 0 : q > 255 ? 255 : q; }
      W.push({t, m, y, crop: {x: E.crop.x, y: E.crop.y, w: E.crop.w, h: E.crop.h}, cam: {f: cam.f, vw: cam.vw, vh: cam.vh, k1: cam.k1 || 0}}); if (W.length > 400) W.shift(); };
    // hillOf(t) -> how the road went on from there (CURBS.hill) and how the phone was held then (pose), as known by now; null: not known yet, false: forgotten. The packets are ready to be sent
    let sLast = -1e9;
    K.give = (hillOf, force, most = 3) => { const out = []; while (W.length && out.length < most){ const L = W[0], h = hillOf(L.t); if (h === false){ W.shift(); continue; } if (!h || !h.pose){ if (force){ W.shift(); continue; } break; }
        const half = (L.cam.vw/2)/L.cam.f, reach = Math.min(REACH, Math.max(FAR, XM/half + 8)); if (h.on < reach + 0.5 && !force) break; W.shift();
        if (Math.abs(h.s - sLast) < 0.25) continue; sLast = h.s;
        const r0 = Math.ceil((h.s + NEAR)/DS), n = Math.floor((h.s + reach)/DS) - r0 + 1, w = new Float32Array(n*4), q = {}; for (let i=0;i<n;i++){ h.to((r0 + i)*DS - h.s, q); w[i*4] = q.f; w[i*4+1] = q.r; w[i*4+2] = q.a; w[i*4+3] = h.rise(q.f); }
        out.push({t: L.t, s: h.s, r0, n, w, m: L.m, y: L.y, crop: L.crop, cam: L.cam, pose: {h: h.pose.h, pitch: h.pose.pitch, roll: h.pose.roll || 0, yaw: h.pose.yaw || 0}, half}); }
      return out; };
    return K; }

  // ---- map worker: the carpet itself ----
  function make(){
    const rows = new Map(), free = [], T = [], out = []; let lo = null, open = [], nextRow = null;   // rows: strips of 20 cm still being laid; T: [t, s] of every look
    const K = {get T(){ return T; }, rows, DS, DX, XM, NX}; K.sheet = null;   // (sheet: a function that gets every finished row, for the tests)
    const row = i => { let r = rows.get(i); if (!r){ r = free.pop() || {W: new Float32Array(NX), P: new Float32Array(NX), E: new Float32Array(NX), Y: new Float32Array(NX), N: new Uint8Array(NX)}; rows.set(i, r); } return r; };
    K.lay = q => {
      const {m, y, crop, cam, pose, w, r0, n, half} = q, cp = Math.cos(pose.pitch), sp = Math.sin(pose.pitch), cy = Math.cos(pose.yaw), sy = Math.sin(pose.yaw), cr = Math.cos(pose.roll), sr = Math.sin(pose.roll), k1 = cam.k1, F = cam.f, kx = 160/crop.w, ky = 80/crop.h, x0c = (cam.vw/2 - crop.x)*kx - 0.5, y0c = (cam.vh/2 - crop.y)*ky - 0.5; T.push([q.t, q.s]);
      if (nextRow == null) nextRow = r0; let bend = 0;
      for (let i=0;i<n;i++){ const f0 = w[i*4], rr = w[i*4+1], a = w[i*4+2], up = w[i*4+3], sa = Math.sin(a), ca = Math.cos(a); if (f0 < NEAR) continue; if (i) bend = (a - w[i*4-2])/DS; if (r0 + i < nextRow) continue; const R = row(r0 + i), {W, P, E, Y, N} = R, hz = pose.h - up;
        // inside a sharp bend the strips would run into each other: only as far as half the way to its middle
        const xl = bend < -0.02 ? Math.max(-XM, 0.6/bend) : -XM, xr = bend > 0.02 ? Math.min(XM, 0.6/bend) : XM;
        for (let j = Math.max(0, Math.ceil((xl + XM)/DX)), j1 = Math.min(NX - 1, Math.floor((xr + XM)/DX)); j <= j1; j++){ const x = j*DX - XM, f = f0 - sa*x, r = rr + ca*x; if (f < NEAR || Math.abs(r) > f*half*1.15 + 0.3) continue; if (f > FAR && f > Math.abs(r)/half + 10) continue;
          const A = f*cy - r*sy, B = r*cy + f*sy, zc = A*cp + hz*sp, X = B/zc, Z = (-A*sp + hz*cp)/zc; let u = X*cr + Z*sr, v = -X*sr + Z*cr; if (k1){ const a0 = u, b0 = v; for (let k=0;k<3;k++){ const g = 1 + k1*(u*u + v*v); u = a0/g; v = b0/g; } }
          const mx = u*F*kx + x0c, my = v*F*ky + y0c; if (mx < 0.2 || my < 0.2 || mx > 158.8 || my > 78.6) continue; const ix = mx|0, iy = my|0, fx = mx - ix, fy = my - iy, o = iy*160 + ix, wa = (1-fx)*(1-fy), wb = fx*(1-fy), wc = (1-fx)*fy, wd = fx*fy, o2 = o + 2*NC;
          if (m[o2] > 60 || m[o2+1] > 60 || m[o2+160] > 60 || m[o2+161] > 60) continue;
          const g = 1/(f*f), pv = m[o]*wa + m[o+1]*wb + m[o+160]*wc + m[o+161]*wd, o1 = o + NC; W[j] += g; P[j] += g*pv; E[j] += g*(m[o1]*wa + m[o1+1]*wb + m[o1+160]*wc + m[o1+161]*wd); Y[j] += g*y[Math.min(YH-1, ((my + 0.5)*2)|0)*YW + Math.min(YW-1, ((mx + 0.5)*2)|0)]; if (N[j] < 255) N[j]++; } }
      return Math.floor((q.s + NEAR)/DS); };   // rows before this one get nothing more from later looks

    // ---- strokes ----
    const HALF = 2, sm = new Float32Array(NX), pr = [new Float32Array(NX), new Float32Array(NX), new Float32Array(NX)], nn = new Float32Array(NX);
    // the strips up to row `upto` (not itself) are finished: take the strokes off them
    K.done = (upto, end) => { if (nextRow == null) return out.splice(0); upto = Math.min(upto, Math.max(nextRow, ...rows.keys()) + 1 + HALF); while (nextRow < upto - HALF || end && nextRow < upto){ across(nextRow); const k = nextRow - HALF, r = rows.get(k); if (r){ rows.delete(k); if (K.sheet) K.sheet(k, r); r.W.fill(0); r.P.fill(0); r.E.fill(0); r.Y.fill(0); r.N.fill(0); if (free.length < 40) free.push(r); } nextRow++; } if (end){ for (const q of open) close(q); open = []; } return out.splice(0); };
    function across(i){ if (i % 2) return; for (const p of pr) p.fill(0); nn.fill(0); let any = false; for (let d=-HALF;d<=HALF;d++){ const r = rows.get(i + d); if (!r) continue; any = true; for (let j=0;j<NX;j++){ if (!r.W[j]) continue; nn[j] += r.W[j]; pr[0][j] += r.P[j]; pr[1][j] += r.E[j]; pr[2][j] += r.Y[j]; } } const c = rows.get(i); if (!any || !c) return;
      for (let j=0;j<NX;j++){ if (nn[j] > 0 && c.N[j] >= 2){ pr[0][j] /= nn[j]*255; pr[1][j] /= nn[j]*255; pr[2][j] = pr[2][j]/nn[j] - 128; } else { pr[0][j] = pr[1][j] = 0; pr[2][j] = NaN; } }
      const s = i*DS; for (const q of open) q.hit = false;
      for (const kind of [0, 1]) for (const z of ridges(pr[kind], kind)){ let b = null, bd = 0.22; for (const q of open){ if (q.hit || q.k !== kind) continue; const e = q.p[q.p.length-1], d = Math.abs(e[1] + q.m*(s - e[0]) - z.x); if (d < bd){ bd = d; b = q; } }
          if (b){ const e = b.p[b.p.length-1]; b.m += ((z.x - e[1])/(s - e[0]) - b.m)*0.25; b.p.push([s, z.x, z.v, z.w, z.y]); b.hit = true; } else open.push({k: kind, p: [[s, z.x, z.v, z.w, z.y]], m: 0, hit: true}); }
      open = open.filter(q => { if (s - q.p[q.p.length-1][0] > (q.k ? 1.6 : 0.9)){ close(q); return false; } return true; });
      K.known(i, c.N); }
    K.known = () => {};
    function ridges(v, kind){ const R = [], least = 0.35, wide = kind ? 1.6 : 0.65; for (let j=2;j<NX-2;j++){ const t = v[j]; if (t < least || t < v[j-1] || t <= v[j+1]) continue; let a = j, b = j; while (a > 0 && v[a-1] > t*0.5) a--; while (b < NX-1 && v[b+1] > t*0.5) b++; const w = (b - a + 1)*DX; if (w > wide + 0.05*Math.max(0, Math.abs(j*DX - XM) - 5)) continue; const Y = pr[2]; let q = 0, z = 0, y0 = 0, yn = 0; for (let k=a;k<=b;k++){ q += v[k]; z += v[k]*k; if (Y[k] === Y[k]){ y0 += v[k]*Y[k]; yn += v[k]; } } y0 /= yn || 1; const x = z/q*DX - XM; if (R.length && Math.abs(R[R.length-1].x - x) < 0.1) continue; const y1 = Y[Math.max(0, a-5)], y2 = Y[Math.min(NX-1, b+5)]; R.push({x, v: t, w, y: y1 === y1 && y2 === y2 ? y0 - (y1 + y2)/2 : y1 === y1 ? y0 - y1 : y2 === y2 ? y0 - y2 : 0}); }   // (how much yellower than the road just beside it)
      return R; }
    const med = (p, k) => { const a = p.map(z => z[k]).sort((x, y) => x - y); return a[a.length>>1]; };
    function close(q){ const p = q.p, n = p.length, len = p[n-1][0] - p[0][0]; if (len < (q.k ? 3 : 1.2) || Math.abs(p[n-1][1] - p[0][1]) > 0.4*Math.max(0.1, len)) return; out.push({k: q.k, y: med(p, 4), w: med(p, 3), v: med(p, 2), p: Float32Array.from(p.flatMap(z => [z[0], z[1]]))}); }
    return K; }

  // ---- strokes -> lines ----
  // Everything here is measured along the road's own line (s: metres along it, d: metres to its right), so a road that bends is straight. x is how far a stroke lay beside the car.
  //   strokes: [{k: 0 paint | 1 edge, y: how yellow, w: width, p: [[s, d, x], ...]}]
  //   M: the tracker's lines, a point every metre: [{st: Map(s -> {d, r, paint, inf, ty}), yellow, dashed, curb, double, ev, bare0, bare1}]
  //   seen(s, x): how many looks saw that place clearly
  // and bare(s, d): the road was seen clearly there and has no paint for 7 m before and behind (so no line may be made up there)
  // Out come lines of the same kind. Within SURE metres beside the car the strokes have the last word: where a line lies, its colour, where it stops. Further away the tracker's lines stay as they are.
  const SURE = 4, FARTHEST = 4.6, YEL = 5, mid = a => { const q = a.slice().sort((x, y) => x - y); return q[q.length >> 1]; };
  // the strokes that make one line, one after the other
  function chains(strokes, M = []){
    const near = q => { const R = []; let r = null; for (const z of q.p){ if (Math.abs(z[2]) < FARTHEST){ if (!r) R.push(r = {...q, p: []}); r.p.push(z); } else r = null; } return R; };   // (a stroke that lies too far aside for a while is two strokes: nothing is known of it in between)
    const P = strokes.flatMap(q => q.k ? [q] : near(q)).filter(q => q.p.length >= 3 && q.p[q.p.length-1][0] > q.p[0][0] + 0.7);
    const L = P.filter(q => !q.k).map(q => { const p = q.p, n = p.length; return {q, s0: p[0][0], s1: p[n-1][0], d0: mid(p.slice(0, 5).map(z => z[1])), d1: mid(p.slice(-5).map(z => z[1])), next: null, prev: null, far: Math.min(...p.map(z => Math.abs(z[2]))), col: q.y > YEL ? 1 : q.y < YEL - 2 && Math.abs(mid(p.map(z => z[2]))) < 4.5 ? 0 : null}; }).sort((a, b) => a.s0 - b.s0);
    // which way the road's lines go at each metre: what the long strokes there do (paint and edges)
    const go = new Map(), says = (k, v) => { let g = go.get(k); if (!g) go.set(k, g = []); g.push(v); }; for (const q of P){ const p = q.p.filter(z => Math.abs(z[2]) < 5), n = p.length; if (n < 8 || p[n-1][0] - p[0][0] < 5) continue; for (let i=0;i<n;i++){ let a = i, b = i; while (a > 0 && p[i][0] - p[a][0] < 3) a--; while (b < n-1 && p[b][0] - p[i][0] < 3) b++; if (p[b][0] - p[a][0] < 2.5) continue; const k = Math.round(p[i][0]), v = (p[b][1] - p[a][1])/(p[b][0] - p[a][0]); says(k, v); says(k, v); } }
    for (const m of M) for (const s of m.st.keys()){ const a = m.st.get(s - 5), b = m.st.get(s + 5); if (a && b) says(s, (b.d - a.d)/10); } for (const [k, g] of go) go.set(k, mid(g));   // (the tracker's lines may lie wrong, but they run the way the road runs)
    const way = (a, b, own) => { let d = 0, last = null; const n = Math.max(1, Math.ceil(b - a)), h = (b - a)/n; for (let i=0;i<n;i++){ const g = go.get(Math.round(a + (i + 0.5)*h)); if (g != null) last = g; d += (last ?? own)*h; } return d; };
    // ends that point at each other, best first. A gap of a dash is 9 m; twenty may lie between where one dash was worn off or a car stood on it
    const C = []; for (let i=0;i<L.length;i++){ const A = L[i]; for (let j=i+1;j<L.length;j++){ const B = L[j], gap = B.s0 - A.s1; if (gap > 24) break; if (gap < -0.6 || A.col != null && B.col != null && A.col !== B.col) continue; const own = A.s1 - A.s0 > 4 ? (A.d1 - A.d0)/(A.s1 - A.s0) : 0, off = Math.abs(A.d1 + way(A.s1, B.s0, own) - B.d0), most = 0.25 + 0.012*Math.max(0, gap) + (Math.min(A.far, B.far) > 4 ? 0.15 : 0); if (off < most) C.push([off + 0.03*Math.max(0, gap), A, B]); } }
    C.sort((a, b) => a[0] - b[0]); for (const [, A, B] of C){ if (A.next || B.prev) continue; A.next = B; B.prev = A; }
    const out = []; for (const A of L){ if (A.prev) continue; const c = {L: [], s0: A.s0, s1: 0, on: 0, far: 1e9}; let y = 0, w = 0, u = 0; for (let q=A;q;q=q.next){ c.L.push(q); c.s1 = Math.max(c.s1, q.s1); const n = q.s1 - q.s0; c.on += n; if (q.col === 1) y += n; else if (q.col === 0) u += n; w += q.q.w*n; c.far = Math.min(c.far, q.far); } c.yellow = y || u ? y > u : null; c.w = w/c.on; out.push(c); }
    return out; }
  // a chain, metre by metre: d (smooth), on: 1 painted, 2 not
  function metres(c){ const X = []; for (const q of c.L) for (const [s, d, x] of q.q.p) X.push([s, d, x]); X.sort((a, b) => a[0] - b[0]); const st = new Map(), a = Math.ceil(c.s0 - 0.3), b = Math.floor(c.s1 + 0.3); let i = 0;
    for (let s=a;s<=b;s++){ while (i < X.length - 1 && X[i][0] < s - 2.5) i++; let w = 0, m = 0, u = 0, mu = 0, uu = 0, n = 0, x = 0; for (let j=i;j<X.length && X[j][0] <= s + 2.5;j++){ const z = X[j][0] - s, g = Math.exp(-z*z/3); w += g; m += g*X[j][1]; u += g*z; uu += g*z*z; mu += g*z*X[j][1]; x += g*X[j][2]; n++; } const on = c.L.some(q => s + 0.5 > q.s0 && s - 0.5 < q.s1 && Math.min(q.s1, s + 0.5) - Math.max(q.s0, s - 0.5) > 0.45);
      if (n >= 3 && w > 0.3){ const det = w*uu - u*u; st.set(s, {d: det > 0.5*w ? (m*uu - u*mu)/det : m/w, x: x/w, on}); } else st.set(s, {d: null, x: null, on}); }
    // in the gaps: from one dash to the next
    const K = [...st.keys()]; if (K.every(s => st.get(s).d == null)){ const d = mid(X.map(z => z[1])), x = mid(X.map(z => z[2])); for (const q of st.values()){ q.d = d; q.x = x; } return st; }
    for (let k=0;k<K.length;k++){ if (st.get(K[k]).d != null) continue; let l = k - 1, r = k; while (r < K.length && st.get(K[r]).d == null) r++; const A = l >= 0 ? st.get(K[l]) : null, B = r < K.length ? st.get(K[r]) : null; for (let j=k;j<r;j++){ const u = A && B ? (K[j] - K[l])/(K[r] - K[l]) : A ? 0 : 1, q = st.get(K[j]); q.d = A && B ? A.d + (B.d - A.d)*u : (A || B).d; q.x = A && B ? A.x + (B.x - A.x)*u : (A || B).x; } k = r; }
    return st; }
  // the metres of a chain where nothing was seen for longer than from one dash to the next: a worn dash, a car on it, or a side street
  const holes = c => { const H = new Set(), Q = c.L.slice().sort((a, b) => a.s0 - b.s0); let e = Q[0].s1; for (const q of Q){ if (q.s0 - e > 11.5) for (let s=Math.ceil(e + 0.5); s<=q.s0 - 0.5; s++) H.add(s); e = Math.max(e, q.s1); } return H; };
  function lines(strokes, M, seen){
    const CH = chains(strokes, M).map(c => ({...c, st: metres(c), hole: holes(c), own: null})), stats = {chains: CH.length, moved: 0, dropped: 0, added: 0, cut: 0}, out = [];
    // where paint of any colour lies: [d, chain] by metre
    const at = new Map(); CH.forEach((c, i) => { for (const [s, q] of c.st){ let a = at.get(s); if (!a) at.set(s, a = []); a.push([q.d, i, q]); } });
    const near = (s, d, most) => { let b = null; for (const a of at.get(s) || []){ const z = Math.abs(a[0] - d); if (z < most && (!b || z < Math.abs(b[0] - d))) b = a; } return b; };
    const paintBy = (s, d) => { for (let j=0;j<=7;j++) if (near(s + j, d, 0.6) || j && near(s - j, d, 0.6)) return true; return false; }, bare = (s, d) => { s = Math.round(s); const x = seen.x(s, d); return x != null && Math.abs(x) < SURE && seen.n(s, d) >= 3 && !paintBy(s, d); };
    // which of the tracker's lines runs along which chain (two chains that lie beside each other are two lines, whichever of them the tracker followed)
    const beside = (a, b) => { let n = 0; for (const [s, q] of a.st){ const o = b.st.get(s); if (o && Math.abs(o.d - q.d) > 0.6 && ++n > 3) return true; } return false; };
    const paint = M.filter(m => !m.curb), LN = []; paint.forEach((m, k) => { const n = new Map(); for (const [s, p] of m.st){ const a = near(s, p.d, 0.75); if (a) n.set(a[1], (n.get(a[1]) || 0) + 1); } for (const [i, c] of n) LN.push([c*(CH[i].yellow == null || CH[i].yellow === !!m.yellow ? 1 : 0.4), k, i, c]); });
    LN.sort((a, b) => b[0] - a[0]); for (const [, k, i, c] of LN){ const h = CH[i]; if (h.own != null || c < Math.min(8, (h.s1 - h.s0)*0.4) || CH.some(z => z.own === k && beside(z, h))) continue; h.own = k; }
    // a chain alone is a line if there is enough of it: arrows, letters and worn patches are short
    for (const c of CH){ const len = c.s1 - c.s0; c.real = c.own != null || c.far < SURE && (c.on > 7 || c.L.length >= 3 && c.on > 3.5 && len > 15); }
    const made = paint.map(m => ({...m, st: new Map(), known: new Map(), n: [0, 0], w: 0})), fresh = [];
    for (const c of CH){ if (!c.real) continue; if (c.yellow == null) c.yellow = c.own != null && !!paint[c.own].yellow; let m = c.own != null ? made[c.own] : null; if (m && m.n[0] + m.n[1] > 0 && (m.n[1] > m.n[0]) !== c.yellow){ m = made.find(z => z.src === c.own && (z.n[1] > z.n[0]) === c.yellow); if (!m){ m = {...paint[c.own], id: paint[c.own].id + 'k', src: c.own, st: new Map(), known: new Map(), n: [0, 0], w: 0, double: undefined, bare0: false, bare1: false}; made.push(m); } }
      if (!m){ m = {id: 'c' + Math.round(c.s0) + '_' + fresh.length, st: new Map(), known: new Map(), n: [0, 0], w: 0, dashed: false, yellow: false, curb: false, ev: 5}; fresh.push(m); stats.added++; }
      m.n[c.yellow ? 1 : 0] += c.on; m.w = Math.max(m.w, c.w); for (const [s, q] of c.st){ const o = c.own != null && Math.abs(q.x) > 4 ? paint[c.own].st.get(s) : null; m.st.set(s, {d: q.d, r: 0.5 + Math.abs(q.x)*0.3, x: q.x, paint: o ? o.paint : q.on ? 1 : 0, inf: !o && c.hole.has(s), ty: o ? o.ty : null, c: true}); if (!o && !c.hole.has(s)) m.known.set(s, q.on ? 1 : 2); } }   // (dashes far to the side are smeared along the road: there the tracker knows better what kind of line it is)
    // what is left of the tracker's lines: kept where the strokes say nothing, dropped where they know better
    paint.forEach((m, k) => { const z = made[k], bad = z.bad = new Set(), else_ = new Map(); for (const [s, p] of m.st){ const h = z.st.get(s); if (h && !(h.c && Math.abs(h.d - p.d) > 1)) continue; const a = near(s, p.d, 0.75); if (a && CH[a[1]].real){ bad.add(s); stats.dropped++; continue; }   // (another line's paint)
        const x = seen.x(s, p.d); if (x != null && Math.abs(x) < SURE && seen.n(s, p.d) >= 3){ let ok = false; for (let j=-7;j<=7 && !ok;j++){ const q = m.st.get(s + j), b = near(s + j, q ? q.d : p.d, 0.6); if (b) ok = true; } if (!ok){ bad.add(s); stats.cut++; continue; } }
        (h ? else_ : z.st).set(s, {...p, old: true}); } if (else_.size > 3) fresh.push({...m, id: m.id + 'f', st: else_, known: new Map(), n: [0, 0], w: 0, bare0: false, bare1: false}); });   // (else_: the tracker ran beside its paint there, along another line)
    for (const m of [...made, ...fresh]){ if (m.st.size < 3) continue; if (m.n[0] + m.n[1] > 0){ m.yellow = m.n[1] > m.n[0]; if (!m.yellow) m.double = undefined; }
      // what remains of the old line beside a stretch of new is moved over to it, gently: both saw the same paint, the new one from closer
      const K = [...m.st.keys()].sort((a, b) => a - b), src = paint[m.src ?? made.indexOf(m)]; if (src){ const gap = s => { const o = src.st.get(s); return o ? m.st.get(s).d - o.d : null; }; let i = 0; while (i < K.length){ if (m.st.get(K[i]).c){ i++; continue; } let j = i; while (j < K.length && !m.st.get(K[j]).c) j++;   // (K[i] to K[j-1]: old, with new before and after it)
          const A = i ? gap(K[i-1]) : null, B = j < K.length ? gap(K[j]) : null, a = i ? K[i-1] : 0, b = j < K.length ? K[j] : 0, both = A != null && B != null && b - a < 120; for (let k=i;k<j;k++){ const q = m.st.get(K[k]), s = K[k]; q.d += both ? A + (B - A)*(s - a)/(b - a) : (A ?? 0)*Math.max(0, 1 - (s - a)/60) + (B ?? 0)*Math.max(0, 1 - (b - s)/60); stats.moved++; } i = j; } }
      // pieces: a line is cut where nothing is left of it for more than 2 m
      let cur = null, last = null; const cutBy = (s, d) => !!m.bad && [1, 2, 3].some(k => m.bad.has(s + d*k)); const put = () => { last = null; if (cur && cur.K.length >= 3) out.push(last = {...m, id: m.id + (cur.i ? '_' + cur.i : ''), st: new Map(cur.K.map(s => [s, m.st.get(s)])), s0: cur.K[0], s1: cur.K[cur.K.length-1], known: m.known, bad: undefined, bare0: cur.i || cutBy(cur.K[0], -1) ? true : m.bare0, bare1: cutBy(cur.K[cur.K.length-1], 1)}); }; let i = 0; for (const s of K){ if (cur && s - cur.K[cur.K.length-1] > 3){ put(); if (last) last.bare1 = true; cur = {K: [], i: ++i}; } if (!cur) cur = {K: [], i}; cur.K.push(s); } put(); if (last && m.bare1) last.bare1 = true; }
    return {lines: out.concat(M.filter(m => m.curb)), stats, bare, painted: s => (at.get(Math.round(s)) || []).some(a => CH[a[1]].real)}; }

  return {keeper, make, chains, metres, lines, DS, DX, XM, NX, YEL, SURE};
})();
if (typeof module !== 'undefined') module.exports = CARPET;

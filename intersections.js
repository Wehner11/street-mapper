// Intersections and roundabouts, worked out after a drive from everything mapped along the route:
//  - where every lane line stops for a stretch (lines don't run through a junction),
//  - where the route turns sharply (a corner, not a bend in the road),
//  - stop lines, crosswalks, traffic lights and stop signs,
//  - which directions the road surface spreads out to (the legs: left, right, straight on),
// and each one's shape: the legs, their widths, the curb corners, and every signal and sign that belongs to it.
// Plain JS, no browser APIs: World data in, plain objects out (tested headless).
const IX = (() => {
  const wrap = a => { while (a > Math.PI) a -= 2*Math.PI; while (a < -Math.PI) a += 2*Math.PI; return a; };
  // route as points exactly every metre (point 250 lies 250 m along it) with heading (clockwise from north)
  function resample(route){
    const P = []; let q = null;
    for (const [e, n] of route){ if (!q){ P.push(q = {e, n, s: 0}); continue; } for (let d; (d = Math.hypot(e - q.e, n - q.n)) >= 1;){ q = {e: q.e + (e-q.e)/d, n: q.n + (n-q.n)/d, s: P.length}; P.push(q); } }
    for (let i=0;i<P.length;i++){ const a = P[Math.max(0, i-3)], b = P[Math.min(P.length-1, i+3)]; P[i].hd = Math.atan2(b.e - a.e, b.n - a.n); }
    return P;
  }
  // The route's points by where they lie (squares of 32 m): the nearest one is looked up, not searched for along the whole drive
  const GS = 32, grids = new WeakMap(), gk = (a, b) => (a + 40000)*100000 + b + 40000, FARAWAY = {i: 0, s: -1e9, d: 1e9, dist: 1e9};
  const gridOf = P => { let G = grids.get(P); if (!G){ grids.set(P, G = new Map()); P.forEach((p, i) => { const k = gk(Math.floor(p.e/GS), Math.floor(p.n/GS)), L = G.get(k); if (L) L.push(i); else G.set(k, [i]); }); } return G; };
  function project(P, e, n){   // nearest route point within 32 m: {i, s, d (right +), dist}; further off nothing asks for it
    const G = gridOf(P), a = Math.floor(e/GS), b = Math.floor(n/GS), key = gk(a, b); if (G.near !== key){ G.near = key; G.list = []; for (let x=-1;x<=1;x++) for (let y=-1;y<=1;y++){ const L = G.get(gk(a + x, b + y)); if (L) for (const i of L) G.list.push(i); } }   // (one line's points are asked for one after the other)
    let bi = -1, bd = GS*GS; for (const i of G.list){ const p = P[i], x = p.e - e, y = p.n - n, d = x*x + y*y; if (d < bd){ bd = d; bi = i; } }
    if (bi < 0) return FARAWAY; const p = P[bi], se = Math.sin(p.hd), ce = Math.cos(p.hd), de = e - p.e, dn = n - p.n;
    return {i: bi, s: p.s + de*se + dn*ce, d: de*ce - dn*se, dist: Math.sqrt(bd)};
  }
  const turnOver = (P, i, half) => wrap(P[Math.min(P.length-1, i+half)].hd - P[Math.max(0, i-half)].hd);

  // least-squares circle (Kasa) through route points
  function fitCircle(Q){
    if (Q.length < 8) return null; let me = 0, mn = 0; for (const q of Q){ me += q.e; mn += q.n; } me /= Q.length; mn /= Q.length;
    let suu=0,svv=0,suv=0,suuu=0,svvv=0,suvv=0,svuu=0;
    for (const q of Q){ const u = q.e-me, v = q.n-mn; suu+=u*u; svv+=v*v; suv+=u*v; suuu+=u*u*u; svvv+=v*v*v; suvv+=u*v*v; svuu+=v*u*u; }
    const det = suu*svv - suv*suv; if (Math.abs(det) < 1e-6) return null;
    const a = 0.5*(suuu+suvv), b = 0.5*(svvv+svuu), uc = (a*svv - b*suv)/det, vc = (b*suu - a*suv)/det;
    return {e: uc+me, n: vc+mn, r: Math.sqrt(uc*uc + vc*vc + (suu+svv)/Q.length)};
  }
  // Roundabouts: a long, steady left-hand circle (US roundabouts run counter-clockwise) of 8–40 m radius.
  function roundabouts(P){
    const out = []; let i = 0;
    while (i < P.length - 10){
      if (turnOver(P, i, 3) > -0.08){ i++; continue; }
      let j = i, tot = 0; while (j < P.length - 4 && turnOver(P, j, 3) < -0.03){ tot += wrap(P[j+1].hd - P[j].hd); j++; }
      const len = P[j].s - P[i].s, R = len/Math.max(1e-3, Math.abs(tot));
      // a full circle-ish arc is a roundabout; a shorter one (you took the first exit) only with the swerve right
      // going in and coming out that a roundabout forces and a plain left turn doesn't have
      const swerve = (a, b) => { let mx = 0; for (let k=a;k<=b;k++) if (k>=3 && k<P.length-3) mx = Math.max(mx, wrap(P[Math.min(P.length-1,k+3)].hd - P[Math.max(0,k-3)].hd)); return mx; };
      const fullish = tot < -2.4, shortArc = tot < -1.1 && swerve(i-25, i-2) > 0.25 && swerve(j+2, j+25) > 0.25;
      if ((fullish || shortArc) && R > 8 && R < 40){
        // circle through the arc: centre is R to the left of the arc's middle
        const m = P[(i+j)>>1], f = fitCircle(P.slice(i+4, j-3));
        const ce = f ? f.e : m.e - Math.cos(m.hd)*R, cn = f ? f.n : m.n + Math.sin(m.hd)*R, rr = f ? f.r : R;
        if (rr > 6 && rr < 40) out.push({kind:'roundabout', e: ce, n: cn, r: rr, s0: P[i].s, s1: P[j].s, s: m.s, turn: tot});
      }
      i = j + 1;
    }
    return out;
  }

  // ctx: {route:[[e,n]...], lines:[{pts:[e,n,...], paint}], marks:[{kind,e,n}], objs:[{o,e,n,hd,mutcd,info}], road:(e,n)=>0..1 or null}
  function find(ctx){
    const P = resample(ctx.route || []); if (P.length < 30) return [];
    const L = P[P.length-1].s, cand = [];
    const add = (s, w, why) => cand.push({s, w, why});
    // 1. sharp turns: 45°+ of heading within 30 m (a road bend takes much longer)
    for (let i=15;i<P.length-15;i++){ const t = turnOver(P, i, 15);
      if (Math.abs(t) > 0.8 && Math.abs(t) >= Math.abs(turnOver(P, i-1, 15)) && Math.abs(t) >= Math.abs(turnOver(P, i+1, 15))) add(P[i].s, 2.2, t > 0 ? 'right turn' : 'left turn'); }
    // 2. lane lines stop: a stretch of 8–60 m with no line within 9 m of the route, lines before and after it
    const cov = new Uint8Array(Math.ceil(L) + 2);
    for (const ln of (ctx.lines || [])){ if (ln.curb) continue; const n = ln.pts.length/2;   // paint only: a curb also stops at every driveway
      for (let k=0;k<n;k+=2){ if (ln.paint && ln.paint[k] === 0 && !ln.dashed) continue; if (ln.inf && ln.inf[k]) continue; const q = project(P, ln.pts[k*2], ln.pts[k*2+1]); if (q.dist > 12 || Math.abs(q.d) > 9) continue;
        { const k2 = Math.min(n-1, k+2), k1 = Math.max(0, k-2); if (k2 > k1){ const h = Math.atan2(ln.pts[k2*2]-ln.pts[k1*2], ln.pts[k2*2+1]-ln.pts[k1*2+1]); if (Math.abs(Math.sin(h - P[q.i].hd)) > 0.5) continue; } }   // a cross street's lines don't count
        const si = Math.round(q.s); for (let z=si-2;z<=si+2;z++) if (z >= 0 && z < cov.length) cov[z] = 1; } }
    for (let s=0; s<cov.length; ){ if (cov[s]){ s++; continue; } let e = s; while (e < cov.length && !cov[e]) e++;
      const before = cov.slice(Math.max(0, s-30), s).some(Boolean), after = cov.slice(e, e+30).some(Boolean);
      if (before && after && e - s >= 8 && e - s <= 60) add((s+e)/2, 1.6, 'lane lines stop');
      s = e; }
    // 3. what's painted and put up at a junction
    const near = [];
    for (const m of (ctx.marks || [])){ const q = project(P, m.e, m.n); if (q.dist > 25) continue;
      if (m.kind === 'stop line') add(q.s + 9, 1.3, 'stop line'); else if (m.kind === 'crosswalk') add(q.s + (Math.abs(q.d) < 8 ? 6 : 0), 1.0, 'crosswalk'); }
    for (const o of (ctx.objs || [])){ const q = project(P, o.e, o.n); if (q.dist > 30) continue;
      if (o.o === 'tlight'){ const many = (ctx.objs || []).filter(b => b.o === 'tlight' && Math.hypot(b.e - o.e, b.n - o.n) < 35).length;
        add(q.s - 12, many >= 3 ? 2.0 : o.info && o.info.mount === 'mast arm' ? 1.4 : 1.0, 'traffic light'); near.push(o); }
      else if (o.o === 'stop' || o.mutcd === 'R1-1'){ add(q.s + 8, 1.6, 'stop sign'); near.push(o); } }
    // a side street seen leaving the road (world.js findSideStreets): not enough alone, a driveway can look the same
    for (const x of (ctx.streets || [])){ const q = project(P, x.e, x.n); if (q.dist < 6) add(q.s, x.sure > 0.7 ? 1.0 : 0.7, 'side street seen'); }
    // 4. merge evidence within 35 m; accept with enough of it (a turn alone counts: you turned at a corner)
    cand.sort((a, b) => a.s - b.s);
    const groups = [];
    for (const c of cand){ const g = groups[groups.length-1]; if (g && c.s - g.s1 < 35){ g.c.push(c); g.s1 = c.s; } else groups.push({c: [c], s0: c.s, s1: c.s}); }
    const ring = roundabouts(P), out = [];
    for (const g of groups){
      const why = new Set(g.c.map(c => c.why)), score = [...why].reduce((s, w) => s + Math.max(...g.c.filter(c => c.why === w).map(c => c.w)), 0);
      if (score < 2) continue;
      // the centre: a turn's apex is best, then the middle of the line-free stretch, then the weighted mean
      const turn = g.c.filter(c => /turn/.test(c.why)).sort((a,b)=>b.w-a.w)[0], gap = g.c.find(c => c.why === 'lane lines stop'), way = g.c.filter(c => c.why === 'side street seen');
      const s = turn ? turn.s : way.length ? way.reduce((a, c) => a + c.s, 0)/way.length : gap ? gap.s : g.c.reduce((a, c) => a + c.s*c.w, 0)/g.c.reduce((a, c) => a + c.w, 0);
      if (s < 0 || s > L) continue;
      if (ring.some(r => s > r.s0 - 25 && s < r.s1 + 25)) continue;   // that's the roundabout
      const i = Math.max(0, Math.min(P.length-1, Math.round(s))), C = P[i];
      out.push(shape(P, i, C, ctx.cell && ctx.road ? {...ctx, road: noted(ctx.road, C, ctx.cell)} : ctx, [...why], turn ? turn.why : null));
    }
    for (const r of ring) out.push(ringShape(r, P, ctx));
    // every signal and stop sign belongs to the junction it's nearest (within 45 m)
    for (const o of (ctx.objs || [])) if (o.o === 'tlight' || o.o === 'stop' || o.mutcd === 'R1-1' || (o.o === 'sign' && o.att)){
      let best = null, bd = 45; for (const x of out){ const d = Math.hypot(o.e - x.e, o.n - x.n); if (d < bd + (x.r||0)){ bd = d; best = x; } }
      if (best) (o.o === 'tlight' ? best.signals : best.signs).push(o.id); }
    for (const x of out){
      if (x.kind !== 'roundabout') x.kind = x.signals.length ? 'signalized' : x.signs.some(id => { const o = ctx.objs.find(q => q.id === id); return o && (o.o === 'stop' || o.mutcd === 'R1-1'); }) ? 'stop-controlled' : 'uncontrolled';
      x.type = x.kind === 'roundabout' ? 'roundabout' : ({1:'dead end', 2:'bend', 3:'T-junction', 4:'four-way', 5:'five-way'})[x.legs.length] || x.legs.length + '-way';
    }
    return out;
  }

  // Legs: the way you came in, the way you left, and any other direction the road surface runs out to.
  // The junction's real centre: the paved point (within 8 m) farthest from any curb (the middle of the box where roads cross).
  function recentre(C, road, R = 8){
    let best = null, bv = -1, seen = 0, st = R > 8 ? 1.5 : 1;
    for (let de=-R; de<=R; de+=st) for (let dn=-R; dn<=R; dn+=st){ const e = C.e + de, n = C.n + dn, v0 = road(e, n); if (v0 == null) continue; seen++; if (v0 < 0.5) continue;
      let m = 20; for (let a=0;a<24 && m > 0;a++){ const h = a*Math.PI/12; for (let r=1; r<m; r+=1){ const v = road(e + Math.sin(h)*r, n + Math.cos(h)*r); if (v == null || v < 0.5){ m = r; break; } } }   // unseen counts as an edge: stay where we looked
      const sc = m - 0.02*Math.hypot(de, dn); if (sc > bv){ bv = sc; best = {e, n}; } }
    return seen > 40 && best ? best : null;
  }
  // the ground around one place is asked for over and over (240,000 times to find a junction's centre): every square is looked up once and noted
  function noted(road, C, cell){ const N = 200, i0 = Math.floor(C.e/cell) - N/2, j0 = Math.floor(C.n/cell) - N/2, A = new Float32Array(N*N).fill(-2); return (e, n) => { const i = Math.floor(e/cell) - i0, j = Math.floor(n/cell) - j0; if (i < 0 || j < 0 || i >= N || j >= N) return road(e, n); let v = A[j*N+i]; if (v === -2){ v = road(e, n); A[j*N+i] = v = v == null ? -1 : v; } return v < 0 ? null : v; }; }
  function shape(P, i, C0, ctx, why, turnWhy){
    // 3+ signal heads facing different ways hang over every approach: their middle is near the junction's centre
    { const sig = (ctx.objs || []).filter(o => o.o === 'tlight' && Math.hypot(o.e - C0.e, o.n - C0.n) < 35);
      const faces = new Set(sig.filter(o => o.hd != null).map(o => Math.round(((o.hd % (2*Math.PI)) + 2*Math.PI) % (2*Math.PI) / (Math.PI/2)) % 4));
      if (sig.length >= 3 && faces.size >= 2) C0 = {...C0, bySignals: true, e: sig.reduce((a, o) => a + o.e, 0)/sig.length, n: sig.reduce((a, o) => a + o.n, 0)/sig.length}; }
    let C = C0; if (ctx.road){ const c = recentre(C0, ctx.road, C0.bySignals ? 6 : turnWhy ? 15 : 8); if (c) C = {...C0, e: c.e, n: c.n}; }
    const back = P[Math.max(0, i-25)], fwd = P[Math.min(P.length-1, i+25)];
    const inHd = wrap(back.hd + Math.PI), outHd = fwd.hd;   // the way the route ran, not where the lane sits
    // lane-line spread on the way in gives the road's width
    const width = (s0) => { const ds = [], c = P[Math.max(0, Math.min(P.length-1, Math.round(s0)))]; for (const ln of (ctx.lines || [])){ const n = ln.pts.length/2; for (let k=0;k<n;k+=3){ if (Math.abs(ln.pts[k*2] - c.e) > 22 || Math.abs(ln.pts[k*2+1] - c.n) > 22) continue; const q = project(P, ln.pts[k*2], ln.pts[k*2+1]); if (Math.abs(q.s - s0) < 6 && Math.abs(q.d) < 14) ds.push(q.d); } }
      if (ds.length < 2) return 10; return Math.max(6, Math.min(30, Math.max(...ds) - Math.min(...ds) + 1.5)); };
    const legs = [{hd: inHd, w: width(C.s - 20), seen: 'driven in'}];
    if (Math.abs(wrap(outHd - inHd)) > 0.5) legs.push({hd: outHd, w: width(C.s + 20), seen: 'driven out'});
    // side streets seen leaving the road here, square to it
    for (const x of (ctx.streets || [])){ if (Math.hypot(x.e - C0.e, x.n - C0.n) > 14 || legs.some(l => Math.abs(wrap(l.hd - x.hd)) < 0.7)) continue; legs.push({hd: wrap(x.hd), w: Math.max(6, Math.min(30, x.w)), seen: 'road seen'}); }
    // probe the road surface around the centre for the other legs
    if (ctx.road){
      // each direction: a 6 m wide strip from 10 to 30 m out. Score = share of the cells actually seen that are road
      // (cars and unseen ground just aren't counted). A leg is a direction whose strip is road and was seen enough.
      const N = 72, frac = [], seen = [];
      for (let a=0;a<N;a++){ const h = a*2*Math.PI/N, se = Math.sin(h), ce = Math.cos(h); let k = 0, r1 = 0;
        for (let r=10; r<=30; r+=2) for (let x=-3; x<=3; x+=1.5){ const v = ctx.road(C.e + se*r + ce*x, C.n + ce*r - se*x); if (v == null) continue; k++; r1 += v > 0.5 ? 1 : 0; }
        frac.push(k ? r1/k : 0); seen.push(k); }
      const ok = (i) => seen[i] >= 10 && frac[i] >= 0.85;
      for (let a=0;a<N;a++){ if (!ok(a)) continue;
        // a peak: the middle of a run of good directions, picked by best score then centred
        if (ok((a+N-1)%N)) continue; let run = []; for (let k=0; k<N && ok((a+k)%N); k++) run.push((a+k)%N);
        const top = Math.max(...run.map(i => frac[i])), best = run.filter(i => frac[i] >= top - 0.03);
        let h = Math.atan2(best.reduce((s, i) => s + Math.sin(i*2*Math.PI/N), 0), best.reduce((s, i) => s + Math.cos(i*2*Math.PI/N), 0));
        // common sense: a side street within 15° of square to the road driven is square to it
        let square = false; for (let q=0;q<4;q++){ const sq = wrap(inHd + q*Math.PI/2); if (Math.abs(wrap(h - sq)) < 0.26){ h = sq; square = true; break; } }
        if (legs.some(l => Math.abs(wrap(l.hd - h)) < 0.7)) continue;
        // width: walk across the leg 16 m out from the centre (unseen ground skipped)
        const r = 16, cE = C.e + Math.sin(h)*r, cN = C.n + Math.cos(h)*r; let wl = 0, wr = 0;
        let curbs = 0;
        for (let d=0.5; d<15; d+=0.5){ const v = ctx.road(cE + Math.cos(h)*d, cN - Math.sin(h)*d); if (v == null) continue; if (v < 0.5){ curbs++; break; } wr = d; }
        for (let d=0.5; d<15; d+=0.5){ const v = ctx.road(cE - Math.cos(h)*d, cN + Math.sin(h)*d); if (v == null) continue; if (v < 0.5){ curbs++; break; } wl = d; }
        if (curbs === 2 && wl + wr + 0.5 < 6) continue;
        if (curbs < 2 && !square) continue;   // a street at an odd angle needs to be seen curb to curb   // curb to curb narrower than two lanes: a driveway apron, not a street
        // a side not seen to its curb: at least as wide as the road driven
        legs.push({hd: h, w: Math.min(30, curbs === 2 ? wl + wr + 0.5 : Math.max(wl + wr + 0.5, legs[0].w)), seen: 'road seen'}); }
    }
    // a signal head faces the approach it controls: each facing is a leg (night, or a leg hidden behind traffic)
    for (const o of (ctx.objs || [])) if ((o.o === 'tlight' || o.o === 'stop') && o.hd != null && Math.hypot(o.e - C.e, o.n - C.n) < 40){
      let h = wrap(o.hd); for (let q=0;q<4;q++){ const sq = wrap(inHd + q*Math.PI/2); if (Math.abs(wrap(h - sq)) < 0.35){ h = sq; break; } }
      if (!legs.some(l => Math.abs(wrap(l.hd - h)) < 0.7)) legs.push({hd: h, w: legs[0].w, seen: 'signal faces it'}); }
    // common sense for what wasn't seen: a signalized junction with an unseen square direction has a leg there
    // (marked inferred: drawn lighter, and a later drive that sees curb there takes it away). Seen and not road: no leg.
    if (ctx.road && (ctx.objs || []).filter(o => o.o === 'tlight' && Math.hypot(o.e - C.e, o.n - C.n) < 35).length >= 3)
      for (let q=0;q<4;q++){ const h = wrap(inHd + q*Math.PI/2); if (legs.some(l => Math.abs(wrap(l.hd - h)) < 0.7)) continue;
        let k = 0, r1 = 0; const se = Math.sin(h), ce = Math.cos(h);
        for (let r=8; r<=30; r+=2) for (let x=-3; x<=3; x+=1.5){ const v = ctx.road(C.e + se*r + ce*x, C.n + ce*r - se*x); if (v == null) continue; k++; r1 += v > 0.5 ? 1 : 0; }
        if (k < 6 || r1/k > 0.7) legs.push({hd: h, w: legs[0].w, seen: 'inferred', inferred: true}); }
    // straight through: the far side is a leg too (you drove across it)
    if (legs.length < 2 || (Math.abs(wrap(outHd - inHd - Math.PI)) < 0.5 && !legs.some(l => l.seen === 'driven out'))) legs.push({hd: outHd, w: width(C.s + 20), seen: 'driven out'});
    legs.sort((a, b) => a.hd - b.hd);
    return {kind: '', e: C.e, n: C.n, s: C.s, legs, poly: outline(C, legs), signals: [], signs: [], why, turn: turnWhy};
  }
  // The junction's outline: each leg's mouth, joined to the next by a curb corner that curves in toward the centre.
  function outline(C, legs){
    const R = Math.max(...legs.map(l => l.w))/2 + 2, pts = [];
    for (let k=0;k<legs.length;k++){ const l = legs[k], m = legs[(k+1)%legs.length];
      const at = (leg, side) => { const r = R + 4, s = Math.sin(leg.hd), c = Math.cos(leg.hd); return [C.e + s*r + c*side*leg.w/2, C.n + c*r - s*side*leg.w/2]; };
      const a = at(l, 1), b = at(m, -1);   // right edge of this leg, left edge of the next (clockwise)
      pts.push(at(l, -1), a);
      // curb return: a quadratic curve from a to b pulled toward the centre
      const mid = [(a[0]+b[0])/2, (a[1]+b[1])/2], ctl = [mid[0] + (C.e - mid[0])*0.55, mid[1] + (C.n - mid[1])*0.55];
      for (let t=0.2;t<0.81;t+=0.2) pts.push([(1-t)*(1-t)*a[0] + 2*(1-t)*t*ctl[0] + t*t*b[0], (1-t)*(1-t)*a[1] + 2*(1-t)*t*ctl[1] + t*t*b[1]]);
    }
    return pts.map(([e, n]) => [+e.toFixed(2), +n.toFixed(2)]);
  }
  function ringShape(r, P, ctx){
    // legs: where the route came in and left, plus other road running away from the circle
    const i0 = Math.max(0, Math.round(r.s0) - 15), i1 = Math.min(P.length-1, Math.round(r.s1) + 15), legs = [];
    for (const p of [P[i0], P[i1]]) legs.push({hd: Math.atan2(p.e - r.e, p.n - r.n), w: 8, seen: 'driven'});
    if (ctx.road) for (let a=0;a<36;a++){ const h = a*Math.PI/18; if (legs.some(l => Math.abs(wrap(l.hd - h)) < 0.7)) continue;
      let k = 0, ok = 0; for (let d = r.r + 6; d <= r.r + 22; d += 2) for (let x=-2; x<=2; x+=2){ const v = ctx.road(r.e + Math.sin(h)*d + Math.cos(h)*x, r.n + Math.cos(h)*d - Math.sin(h)*x); if (v == null) continue; k++; if (v > 0.5) ok++; }
      if (k >= 8 && ok/k >= 0.85) legs.push({hd: h, w: 8, seen: 'road seen'}); }
    // keep one leg per direction
    const L2 = []; for (const l of legs) if (!L2.some(q => Math.abs(wrap(q.hd - l.hd)) < 0.6)) L2.push(l);
    L2.sort((a, b) => a.hd - b.hd);
    return {kind: 'roundabout', e: r.e, n: r.n, r: +r.r.toFixed(1), island: +Math.max(3, r.r - 6).toFixed(1), s: r.s, legs: L2, poly: null, signals: [], signs: [], why: ['driven around']};
  }
  return {find, roundabouts, resample, project, outline: (C, legs) => outline(C, legs)};
})();
if (typeof self !== 'undefined') self.IX = IX;
if (typeof module !== 'undefined') module.exports = IX;

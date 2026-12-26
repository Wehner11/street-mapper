// Road markings painted on the pavement (everything that isn't a lane line): arrows, words, stop lines,
// crosswalks, hatched (gore / divider) areas and coloured route shields.
// Works on a straightened, top-down picture of the road: one row per RES metres along the route
// (row 0 = nearest, rows go the way you drove), one column per RES metres across it (left to right).
// Plain JS with no browser APIs, so it runs in the post-processing worker and in tests alike.
const Marks = (() => {
  // (a smear or a letter can come close to a straight arrow, 0.87 at most; to one that turns hardly anything does, and real ones start at 0.80)
  const FIT = 0.87, FIT_TURN = 0.8, FIT_SOFT = 0.9, LIKE = 0.72;   // how much like the official arrow a patch of paint must look to be one; like a blurred one; and to be one if the same arrow is certain further along the lane
  // Find paint: brighter than the pavement around it (2 m box), white or yellow, or strongly coloured (shields).
  function paintMask(px, W, H, res){
    const N = W*H, Y = new Float32Array(N), ok = new Uint8Array(N);
    for (let i=0;i<N;i++){ const q = i*4; ok[i] = px[q+3] > 0 ? 1 : 0; Y[i] = px[q]*0.3 + px[q+1]*0.59 + px[q+2]*0.11; }
    // integral images of brightness and coverage for the local pavement level
    const S = new Float64Array((W+1)*(H+1)), C = new Float64Array((W+1)*(H+1));
    for (let y=0;y<H;y++){ let rs = 0, rc = 0; for (let x=0;x<W;x++){ const i = y*W+x; rs += ok[i] ? Y[i] : 0; rc += ok[i];
      S[(y+1)*(W+1)+x+1] = S[y*(W+1)+x+1] + rs; C[(y+1)*(W+1)+x+1] = C[y*(W+1)+x+1] + rc; } }
    const r = Math.max(4, Math.round(1.0/res)), m = new Uint8Array(N), col = new Uint8Array(N);   // col: 1 white, 2 yellow, 3 blue, 4 red
    // overall contrast sets the threshold, so a dim night mosaic and a bright day one both work
    let sum = 0, sum2 = 0, n = 0; for (let i=0;i<N;i+=3) if (ok[i]){ sum += Y[i]; sum2 += Y[i]*Y[i]; n++; }
    const sd = n ? Math.sqrt(Math.max(0, sum2/n - (sum/n)**2)) : 20, thr = Math.max(14, Math.min(45, sd*0.9));
    for (let y=0;y<H;y++){ const y0 = Math.max(0, y-r), y1 = Math.min(H, y+r+1);
      for (let x=0;x<W;x++){ const i = y*W+x; if (!ok[i]) continue;
        const x0 = Math.max(0, x-r), x1 = Math.min(W, x+r+1), a = (y1)*(W+1), b = (y0)*(W+1);
        const cs = C[a+x1] - C[a+x0] - C[b+x1] + C[b+x0]; if (cs < 8) continue;
        const bg = (S[a+x1] - S[a+x0] - S[b+x1] + S[b+x0])/cs, q = i*4, R = px[q], G = px[q+1], B = px[q+2];
        const blue = B > R*1.35 && B > G*1.1 && B > 70, red = R > G*1.6 && R > B*1.6 && R > 90;
        if (Y[i] - bg > thr){ m[i] = 1; col[i] = (R > B*1.45 && G > B*1.25) ? 2 : 1; }
        else if (blue || red){ m[i] = 1; col[i] = blue ? 3 : 4; } } }
    return {m, col, thr, Y, ok};
  }

  // 8-connected pieces of paint
  function pieces(m, W, H){
    const lab = new Int32Array(W*H), out = [], st = [];
    for (let i0=0;i0<W*H;i0++){ if (!m[i0] || lab[i0]) continue;
      const P = {id: out.length+1, n:0, x0:W, x1:0, y0:H, y1:0, sx:0, sy:0, sxx:0, syy:0, sxy:0, px:[]}; lab[i0] = P.id; st.push(i0);
      while (st.length){ const i = st.pop(), x = i % W, y = (i / W)|0; P.n++; P.sx += x; P.sy += y; P.sxx += x*x; P.syy += y*y; P.sxy += x*y; P.px.push(i);
        if (x<P.x0) P.x0 = x; if (x>P.x1) P.x1 = x; if (y<P.y0) P.y0 = y; if (y>P.y1) P.y1 = y;
        for (let dy=-1;dy<=1;dy++) for (let dx=-1;dx<=1;dx++){ if (!dx && !dy) continue; const xx = x+dx, yy = y+dy; if (xx<0||yy<0||xx>=W||yy>=H) continue; const j = yy*W+xx; if (m[j] && !lab[j]){ lab[j] = P.id; st.push(j); } } }
      out.push(P); }
    return {lab, list: out};
  }
  // main axis angle of a piece (0 = along the road, ±90° = across)
  function axis(P){ const n = P.n, mx = P.sx/n, my = P.sy/n, cxx = P.sxx/n - mx*mx, cyy = P.syy/n - my*my, cxy = P.sxy/n - mx*my;
    const th = 0.5*Math.atan2(2*cxy, cyy - cxx), l1 = (cxx+cyy)/2 + Math.sqrt(((cyy-cxx)/2)**2 + cxy*cxy), l2 = (cxx+cyy)/2 - Math.sqrt(((cyy-cxx)/2)**2 + cxy*cxy);
    return {deg: th*180/Math.PI, elong: Math.sqrt(Math.max(1e-6, l1)/Math.max(1e-6, l2)), mx, my}; }

  // Arrows. US roads know only a few, and the federal manual says how large they are: straight 2.9 m long, turning 2.44 m, straight and turning 3.89 m, the head
  // 1.35 m wide on a shaft of 0.2 m. A patch of paint is an arrow only if light and dark lie as they do on one of these: a smear, a bit of a car, a tar
  // patch beside the road may be long and wider at one end, but it does not look like that. x: metres to the right of the shaft, y: metres from its foot.
  const HEAD = 0.675, POINT = 1.07, SHAFT = 0.1, REACH = 1.8;
  const LONG = {straight: 2.9, left: 2.44, right: 2.44, 'left+right': 2.44, 'straight+left': 3.89, 'straight+right': 3.89};
  const side = sub => [sub.includes('left') ? -REACH : sub.includes('straight') ? -HEAD : -SHAFT, sub.includes('right') ? REACH : sub.includes('straight') ? HEAD : SHAFT];   // how far it reaches to the left and right of its shaft
  function inArrow(sub, x, y){
    const L = LONG[sub], st = sub.startsWith('straight'), turn = (x, y) => { if (y < 0) return false; if (y <= 1) return Math.abs(x) <= SHAFT; const r = Math.hypot(x + 0.75, y - 1); if (x > -0.75) return Math.abs(r - 0.75) <= SHAFT; const d = -0.75 - x; return d <= REACH - 0.75 && Math.abs(y - 1.75) <= HEAD*(1 - d/(REACH - 0.75)); };   // (to the left)
    if (st && y >= 0 && y <= L && Math.abs(x) <= (y < L - POINT ? SHAFT : HEAD*(L - y)/POINT)) return true;
    return sub.includes('left') && turn(x, y) || sub.includes('right') && turn(-x, y); }
  // The same outline as convex pieces to draw, its middle at 0, 0 (map3d.js): [[x, y], ...]; ld, ls: how wide and long it is to be
  function shape(sub, ls, ld){ if (!LONG[sub]) sub = 'straight'; const L = LONG[sub], [l, r] = side(sub), P = [], st = sub.startsWith('straight'), sx = Math.max(0.7, Math.min(1.5, ld ? ld/(r - l) : 1)), sy = Math.max(0.7, Math.min(2.6, ls ? ls/L : 1));
    P.push([[-SHAFT, 0], [SHAFT, 0], [SHAFT, st ? L - POINT : 1], [-SHAFT, st ? L - POINT : 1]]); if (st) P.push([[-HEAD, L - POINT], [HEAD, L - POINT], [0, L]]);
    for (const [on, k] of [[sub.includes('left'), 1], [sub.includes('right'), -1]]) if (on){ const at = (rad, a) => [k*(-0.75 + rad*Math.cos(a)), 1 + rad*Math.sin(a)], q = Math.PI/12; for (let i=0;i<6;i++) P.push([at(0.75 - SHAFT, i*q), at(0.75 + SHAFT, i*q), at(0.75 + SHAFT, (i+1)*q), at(0.75 - SHAFT, (i+1)*q)]); P.push([[-0.75*k, 1.75 - HEAD], [-0.75*k, 1.75 + HEAD], [-REACH*k, 1.75]]); }
    return P.map(p => p.map(([x, y]) => [(x - (l + r)/2)*sx, (y - L/2)*sy])); }
  // One of them as a small soft picture with a rim of bare road round it, stretched by sx, sy: rows from the foot on, less their mean, over the length of the whole. x0, y0: its corner from the shaft's foot.
  // soft: how often it is smoothed: the lanes further off were only ever seen from far away, and their pictures are blurred by a hand's breadth
  const faces = new Map(), RIM = 0.35, SOFT = 7, FAR = 4.5;
  function face(sub, res, sx, sy, soft){ const key = sub + res + '|' + sx + '|' + sy + '|' + soft; let o = faces.get(key); if (o) return o; const [l, r] = side(sub), x0 = l*sx - RIM, y0 = -RIM, W = Math.ceil((r*sx + RIM - x0)/res), H = Math.ceil((LONG[sub]*sy + RIM - y0)/res); let A = new Float32Array(W*H);
    for (let y=0;y<H;y++) for (let x=0;x<W;x++){ let n = 0; for (const a of [.17, .5, .83]) for (const b of [.17, .5, .83]) if (inArrow(sub, (x0 + (x+a)*res)/sx, (y0 + (y+b)*res)/sy)) n++; A[y*W+x] = n/9; }
    for (let z=0;z<soft;z++){ const B = new Float32Array(W*H); for (let y=0;y<H;y++) for (let x=0;x<W;x++){ let s = 0, k = 0; for (let b=Math.max(0, y-1);b<=Math.min(H-1, y+1);b++) for (let a=Math.max(0, x-1);a<=Math.min(W-1, x+1);a++){ const w = (a === x ? 2 : 1)*(b === y ? 2 : 1); s += A[b*W+a]*w; k += w; } B[y*W+x] = s/k; } A = B; }
    let m = 0, v = 0; for (const q of A) m += q; m /= W*H; for (const q of A) v += (q - m)**2; v = Math.sqrt(v); for (let i=0;i<W*H;i++) A[i] = (A[i] - m)/v; faces.set(key, o = {W, H, x0, y0, A}); return o; }
  // Which arrow lies in the box x0..x1, y0..y1 (squares of the picture Y), or null: {sub, fit: how alike they are, 1 = the same, s, d: metres from the box's corner to its middle, ls, ld}
  // ok: which squares were seen at all; an arrow that is cut off counts by the part that was seen, if that is most of it. far: also look for a blurred one
  function arrowIn(Y, ok, W, H, x0, x1, y0, y1, res, far){
    const ls = (y1 - y0 + 1)*res, ld = (x1 - x0 + 1)*res; if (ls < 1.7 || ls > 5.4 || ld < 0.6 || ld > 4.4) return null; let best = null; const by = {};
    const like = (F, X, Z) => { if (X < 0 || Z < 0 || X + F.W > W || Z + F.H > H) return -1; let s = 0, q = 0, t = 0, n = 0, a = 0, b = 0; for (let y=0;y<F.H;y++){ const o = (Z + y)*W + X, k = y*F.W; for (let x=0;x<F.W;x++) if (ok[o + x]){ const v = Y[o + x], u = F.A[k + x]; n++; s += v; q += v*v; t += v*u; a += u; b += u*u; } }
      if (n < F.W*F.H*0.65 || b < 0.75) return -1; const e = (q - s*s/n)*(b - a*a/n); return e > 1e-3 ? (t - s*a/n)/Math.sqrt(e) : -1; };   // (over the whole arrow a is 0 and b is 1)
    for (const sub in LONG){ const f = ls/LONG[sub]; if (f < 0.72 || f > 1.45) continue; const [l, r] = side(sub);
      for (const soft of far ? [1, SOFT] : [1]) for (const sx of [0.8, 1, 1.2]) for (const sy of [f*0.86, f*0.94, f]){ if (sy < 0.72 || sy > 1.4) continue; const F = face(sub, res, sx, Math.round(sy*50)/50, soft), cx = Math.round(((x0 + x1 + 1)/2*res - (l + r)/2*sx + F.x0)/res), cy = Math.round((y0*res + F.y0)/res);
        let top = null; const go = (X, Z) => { const fit = like(F, X, Z); if (!top || fit > top.fit) top = {fit, X, Z}; }; for (let a=-6;a<=6;a+=2) for (let b=-2;b<=6;b+=2) go(cx + a, cy + b); if (top.fit > 0.4){ const {X, Z} = top; for (let a=-1;a<=1;a++) for (let b=-1;b<=1;b++) if (a || b) go(X + a, Z + b); }
        if (!by[sub] || top.fit > by[sub].fit) by[sub] = {sub, soft: soft > 1, fit: top.fit, x: (top.X + F.W/2)*res, y: (top.Z + F.H/2)*res, ls: LONG[sub]*sy, ld: (r - l)*sx, shaft: top.X*res - F.x0}; if (!best || by[sub].fit > best.fit) best = by[sub]; } }
    if (best) best.by = by; return best; }

  // A painted bar across the road (a stop line, one side of a crosswalk), or null: {thick, s: rows from the start to its middle}. It may lie a little aslant, so it is measured column by column.
  // The road is darker on both sides of it: where asphalt turns into pale concrete there is only an edge. And paint is brighter than sunlit road: a strip of sun between two shadows is not
  function barIn(g, Y, ok, W, H, x0, x1, res){ const N = x1 - x0 + 1, n = new Int32Array(N), a = new Float32Array(N), top = new Int32Array(N).fill(1e9), end = new Int32Array(N).fill(-1); for (const p of g) for (const i of p.px){ const x = i % W - x0, y = (i/W)|0; n[x]++; a[x] += y; if (y < top[x]) top[x] = y; if (y > end[x]) end[x] = y; }
    let k = 0, sx = 0, sy = 0, sxx = 0, sxy = 0; const T = []; for (let x=0;x<N;x++) if (n[x] && end[x] - top[x] < n[x]*1.5 + 2){ const y = a[x]/n[x]; k++; sx += x; sy += y; sxx += x*x; sxy += x*y; T.push(n[x]); } if (k < N*0.75) return null; T.sort((p, q) => p - q);
    const b = (k*sxy - sx*sy)/Math.max(1e-6, k*sxx - sx*sx), c = (sy - b*sx)/k, thick = T[k >> 1]*res; if (Math.abs(b) > 0.15 || thick > 0.9) return null; let off = 0; for (let x=0;x<N;x++) if (n[x]) off += Math.abs(a[x]/n[x] - c - b*x) > 2.5 ? 1 : 0;
    const level = u => { const L = []; for (let x=0;x<N;x+=2) for (const v of u){ const y = Math.round(c + b*x + v/res); if (y >= 0 && y < H && ok[y*W + x0 + x]) L.push(Y[y*W + x0 + x]); } L.sort((p, q) => p - q); return L.length > N/4 ? L[L.length >> 1] : null; }, on = level([0]), A = level([-thick/2 - 0.5, -thick/2 - 0.7, -thick/2 - 0.9]), B = level([thick/2 + 0.5, thick/2 + 0.7, thick/2 + 0.9]);
    if (on == null || off >= N*0.2) return null; const road = []; for (let y=Math.max(0, Math.round(c - 12/res)); y<Math.min(H, c + 12/res); y+=3) for (let x=Math.max(0, x0 - 20); x<Math.min(W, x1 + 20); x+=3) if (ok[y*W + x]) road.push(Y[y*W + x]); road.sort((p, q) => p - q);
    const sun = road[Math.floor(road.length*0.7)], even = A != null && B != null ? (on - Math.max(A, B))/Math.max(1e-6, on - Math.min(A, B)) : 0;   /* (even: how alike it stands out against the road before it and behind it) */
    return on > 1.25*sun && (even > 0.75 || on > 1.6*sun && (even > 0.4 || A == null || B == null)) ? {thick, s: c + b*N/2} : null; }

  // Group pieces that belong together (letters of one word, bars of one crosswalk), then decide what each group is.
  // lines: [{d(s) -> metres across, or null}] the lane lines in the same frame, so their paint is left out.
  function find(px, W, H, res, opt={}){
    const t0 = Date.now(), {m, col, Y, ok} = paintMask(px, W, H, res), d0 = opt.d0 || 0, s0 = opt.s0 || 0;
    // the lane lines themselves are mapped already: clear their paint
    // (only where the paint is a narrow stripe: where a stop line or crosswalk bar crosses a lane line, it stays whole)
    if (opt.lines){ const clear = [];
      for (const L of opt.lines) for (let y=0;y<H;y++){ const d = L(s0 + y*res); if (d == null) continue; const xc = Math.round((d - d0)/res), w = Math.ceil(0.5/res);
        let a = -1, b = -1; for (let x = Math.max(0, xc-w); x <= Math.min(W-1, xc+w); x++) if (m[y*W+x]){ if (a < 0) a = x; b = x; }
        if (a < 0) continue; while (a > 0 && m[y*W+a-1]) a--; while (b < W-1 && m[y*W+b+1]) b++;
        if ((b - a + 1)*res <= 0.9) clear.push([y, a, b]); }
      for (const [y, a, b] of clear) for (let x=a;x<=b;x++) m[y*W+x] = 0; }
    const {list} = pieces(m, W, H);
    const P = list.filter(p => p.n*res*res >= 0.06);   // under 0.06 m² is grit, not paint
    // lane-line leftovers: long thin pieces running along the road are lines the fusion didn't catch, not markings
    const lone = [];
    for (const p of P){ const ax = axis(p), ls = (p.y1-p.y0+1)*res, ld = (p.x1-p.x0+1)*res; p.ax = ax; p.ls = ls; p.ld = ld;
      p.lineLike = Math.abs(ax.deg) < 12 && ld < 0.45 && ls > 2.5 && ax.elong > 6; p.bar = Math.abs(ax.deg) > 75 && ld > 1.4 && ls < 0.8 + ld*0.1 && ax.elong > 3;
      let c = [0,0,0,0,0]; for (const i of p.px) c[col[i]]++; p.yellow = c[2] > p.n*0.45; p.blue = c[3]/p.n; p.red = c[4]/p.n; }
    // which lane each piece sits in: pieces in different lanes are never one marking
    for (const p of P){ const s = s0 + (p.ax.my)*res, d = d0 + (p.ax.mx + 0.5)*res; p.lane = 0; if (opt.lines) for (const L of opt.lines){ const ld = L(s); if (ld != null && ld < d) p.lane++; } }
    const G = []; const used = new Set(), gs = Math.round(0.7/res), gd = Math.round(0.6/res);
    for (const p of P){ if (used.has(p) || p.lineLike) continue; const g = [p]; used.add(p);
      for (let k=0;k<g.length;k++){ const a = g[k]; for (const b of P){ if (used.has(b) || (b.lineLike && b.ls > 6) || b.lane !== a.lane) continue;
        if (a.bar && b.bar && Math.abs(a.ax.my - b.ax.my)*res > 0.5 + 0.1*Math.abs(a.ax.mx - b.ax.mx)*res) continue;   /* a stop line and a crosswalk close behind it are two things */
        if (b.x0 <= a.x1 + gd && b.x1 >= a.x0 - gd && b.y0 <= a.y1 + gs && b.y1 >= a.y0 - gs){ g.push(b); used.add(b); } } }
      G.push(g); }
    // An arrow lies in the middle of a lane: painted lines on both sides, a lane's width apart; or one on one side, half a lane away
    const inLane = (s, at) => { if (!opt.lines) return true; let l = 1e9, r = 1e9; for (const L of opt.lines){ const q = L(s); if (q == null) continue; const d = q - at; if (d <= 0) l = Math.min(l, -d); else r = Math.min(r, d); } const w = l + r;
      return l < 9 && r < 9 && w > 2.4 && w < 5.4 ? Math.abs(l - r)/2 < 0.8 : l > 1 && l < 2.7 || r > 1 && r < 2.7; };
    const out = [], maybe = [];   // (maybe: looks a good deal like an arrow, and like nothing else)
    for (const g of G){
      const x0 = Math.min(...g.map(p=>p.x0)), x1 = Math.max(...g.map(p=>p.x1)), y0 = Math.min(...g.map(p=>p.y0)), y1 = Math.max(...g.map(p=>p.y1));
      const ls = (y1-y0+1)*res, ld = (x1-x0+1)*res, n = g.reduce((s,p)=>s+p.n, 0), fill = n/((x1-x0+1)*(y1-y0+1));
      const yellow = g.filter(p=>p.yellow).reduce((s,p)=>s+p.n,0) > n*0.5, blue = g.reduce((s,p)=>s+p.blue*p.n,0)/n, red = g.reduce((s,p)=>s+p.red*p.n,0)/n;
      const M = {s: s0 + (y0+y1+1)/2*res, d: d0 + (x0+x1+1)/2*res, ls: +ls.toFixed(2), ld: +ld.toFixed(2), area: +(n*res*res).toFixed(2), yellow, box: [x0, y0, x1, y1], pieces: g.length};
      let bar = null; const big = g.length > 1 ? g.find(p => p.bar && p.ld >= 2.4 && p.ls <= 0.9 + p.ld*0.1 && p.n > n*0.75) : null;   /* (a crumb beside a stop line does not make it something else) */
      const diag = g.filter(p => Math.abs(Math.abs(p.ax.deg) - 45) < 25 && p.ax.elong > 3 && Math.max(p.ls, p.ld) > 1.2);
      if ((blue > 0.25 || (blue > 0.1 && red > 0.08)) && ls >= 1.5 && ld >= 0.9 && n*res*res >= 0.8){ M.kind = 'shield'; M.read = true; }
      else if (diag.length >= 3 && diag.length >= g.length*0.6 && (() => { const a = diag.map(p => p.ax.deg), m = a.reduce((x,y)=>x+y,0)/a.length; return a.every(v => Math.abs(v - m) < 15); })()){ M.kind = 'hatched area'; M.sub = diag[0].ax.deg > 0 ? 'chevron right' : 'chevron left'; }
      else if (ld >= 2.4 && ls <= 0.9 + ld*0.1 && (bar = barIn(g, Y, ok, W, H, x0, x1, res))){ M.kind = 'stop line'; M.s = s0 + (bar.s + 0.5)*res; M.ls = +bar.thick.toFixed(2); }
      else if (big && (bar = barIn([big], Y, ok, W, H, big.x0, big.x1, res))){ M.kind = 'stop line'; M.s = s0 + (bar.s + 0.5)*res; M.ls = +bar.thick.toFixed(2); M.d = d0 + (big.x0 + big.x1 + 1)/2*res; M.ld = +big.ld.toFixed(2); }
      else if (g.length >= 2 && ld >= 1.4 && ls >= 1.6 && ls <= 4.5 && g.every(p => p.ld <= 1.0 && p.ls >= 1.6 && Math.abs(p.ax.deg) < 20 && p.ax.elong > 2.5)){ M.kind = 'crosswalk'; M.sub = 'ladder'; }
      else if (g.length <= 5 && !yellow){ const k = arrowIn(Y, ok, W, H, x0, x1, y0, y1, res, Math.abs(M.d) > FAR); if (k) M.fit = +k.fit.toFixed(2); if (k && k.fit >= LIKE){ const one = k => { const s = s0 + k.y, d = d0 + k.x; return inLane(s, d) || inLane(s, d0 + k.shaft) ? {kind: 'arrow', sub: k.sub, s, d, ls: +k.ls.toFixed(2), ld: +k.ld.toFixed(2)} : null; }, A = one(k);
        if (A && k.fit >= (k.soft ? FIT_SOFT : k.sub === 'straight' ? FIT : FIT_TURN)) Object.assign(M, A); else { M.like = Object.values(k.by).filter(q => q.fit > LIKE - 0.05 && q.fit > k.fit - 0.12).sort((a, b) => b.fit - a.fit).map(one).filter(Boolean); if (!M.like.length) delete M.like; } } }
      if (!M.kind && g.length >= 2 && ls >= 1.2 && ls <= 4 && ld >= 0.9 && ld <= 4.2){ M.kind = 'word'; M.read = true; }
      if (!M.kind && ls >= 1.2 && ls <= 4 && ld >= 0.6 && ld <= 3.6 && n*res*res > 0.3){ M.kind = 'marking'; M.read = true; }   // a symbol or single letter: let the reader try
      if (opt.debug) opt.debug.push([M.kind, M.s.toFixed(1), M.d.toFixed(1), M.ls, M.ld, +fill.toFixed(2), g.length]);
      if (!M.kind){ if (M.like) maybe.push(M); continue; }
      // arrows, words and shields are painted in the middle of a lane, never on a lane line
      if (/word|shield|marking/.test(M.kind) && opt.lines){ let dm = 1e9; for (const L of opt.lines){ const ld2 = L(M.s); if (ld2 != null) dm = Math.min(dm, Math.abs(ld2 - M.d)); } if (dm < 0.9) continue; }
      out.push(M);
    }
    // crosswalk bars in neighbouring lanes are one crosswalk
    const cw = out.filter(o => o.kind === 'crosswalk' && o.sub === 'ladder').sort((a,b)=>a.d-b.d);
    for (let i=0;i<cw.length;i++){ const a = cw[i]; if (!a.kind) continue; for (let j=i+1;j<cw.length;j++){ const b = cw[j]; if (!b.kind || Math.abs(a.s - b.s) > 1) continue;
      const l = Math.min(a.d - a.ld/2, b.d - b.ld/2), r = Math.max(a.d + a.ld/2, b.d + b.ld/2); if (r - l > a.ld + b.ld + 2.5) continue; a.d = (l+r)/2; a.ld = +(r-l).toFixed(2); a.pieces += b.pieces; b.kind = null; } }
    // a crosswalk ladder needs at least 3 bars in all
    for (const o of out) if (o.kind === 'crosswalk' && o.sub === 'ladder' && o.pieces < 3) o.kind = null;
    // two stop-line-like bars 1.8–4 m apart across the same lanes are the edges of a crosswalk
    const bars = out.filter(o => o.kind === 'stop line').sort((a,b)=>a.s-b.s);
    // (three of them: the stop line comes first, then the crosswalk; the drive comes from low rows, a pair nearer the junction wins)
    for (let i=bars.length-2;i>=0;i--){ const a = bars[i], b = bars[i+1]; if (!b.kind || b.kind === 'crosswalk') continue; if (b.s - a.s > 1.6 && b.s - a.s < 4.5 && Math.abs(a.d - b.d) < 2){ const w = b.s - a.s; a.kind = 'crosswalk'; a.sub = 'two lines'; a.s = (a.s + b.s)/2; a.ls = +(w + 0.6).toFixed(2); a.box = [Math.min(a.box[0], b.box[0]), a.box[1], Math.max(a.box[2], b.box[2]), b.box[3]]; b.kind = null; } }
    return {marks: out.filter(o => o.kind), maybe, ms: Date.now() - t0};
  }

  // Words painted on the road are stretched ~2.5x along it so drivers can read them at a glance. To read one,
  // cut it out upright (far end at the top) and squash it back to normal letter shapes.
  function crop(px, W, H, box, res){
    const pad = Math.round(0.3/res), x0 = Math.max(0, box[0]-pad), x1 = Math.min(W-1, box[2]+pad), y0 = Math.max(0, box[1]-pad), y1 = Math.min(H-1, box[3]+pad);
    const cw = x1-x0+1, ch = Math.max(8, Math.round((y1-y0+1)/2.5)), out = new Uint8ClampedArray(cw*ch*4);
    for (let y=0;y<ch;y++){ const sy = y1 - (y+0.5)*(y1-y0+1)/ch;   // flip: far end on top
      for (let x=0;x<cw;x++){ const a = (Math.round(sy)*W + x0 + x)*4, b = (y*cw + x)*4; out[b] = px[a]; out[b+1] = px[a+1]; out[b+2] = px[a+2]; out[b+3] = 255; } }
    return {px: out, W: cw, H: ch};
  }

  // What a read word means on the map.
  function meaning(text, M){
    const T = text.toUpperCase().replace(/[^A-Z0-9 -]/g, ' ').replace(/\s+/g, ' ').trim();
    if (!T) return null;
    const num = T.match(/\b(\d{1,3})\b/);
    if (M.kind === 'shield' || (num && M.blue > 0)) return {kind: 'shield', text: num ? (M.red > 0.05 || M.blue > 0.2 ? 'Interstate ' : 'Route ') + num[1] : T};
    if (/^\d{2}$/.test(T) && +T % 5 === 0) return {kind: 'speed', text: 'Speed ' + T};
    const known = ['STOP','ONLY','SCHOOL','XING','SLOW','AHEAD','BUS','BIKE','LANE','PED','YIELD','KEEP','CLEAR','TURN','RR','EXIT','HOV','CARPOOL','FIRE','NO','PARKING','SIGNAL','MERGE','RIGHT','LEFT','SPEED','HUMP','BUMP','TAXI','LOADING','ZONE','HOSPITAL','TOW','AWAY','WAIT','HERE','LOOK'];
    const words = T.split(' ').filter(w => w.length >= 2);
    const good = words.filter(w => known.includes(w) || /^[IUS]-?\d{1,3}$/.test(w) || /^\d{1,3}$/.test(w));
    if (!good.length && !(words.length && words.join('').length >= 4)) return null;
    return {kind: 'word', text: (good.length ? good : words).join(' ')};
  }

  return {find, crop, meaning, paintMask, shape};
})();
if (typeof self !== 'undefined') self.Marks = Marks;
if (typeof module !== 'undefined') module.exports = Marks;

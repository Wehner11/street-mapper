// Road markings painted on the pavement (everything that isn't a lane line): arrows, words, stop lines,
// crosswalks, hatched (gore / divider) areas and coloured route shields.
// Works on a straightened, top-down picture of the road: one row per RES metres along the route
// (row 0 = nearest, rows go the way you drove), one column per RES metres across it (left to right).
// Plain JS with no browser APIs, so it runs in the post-processing worker and in tests alike.
const Marks = (() => {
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
    return {m, col, thr};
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

  // Which way an arrow points. The driver approaches from row 0, so the head is at the far (high-row) end.
  // Straight: head centred over the shaft. Turn: head swings to one side. Two heads: a combined arrow.
  function arrowKind(P, W, res){
    const h = P.y1 - P.y0 + 1, rows = new Map();
    for (const i of P.px){ const x = i % W, y = (i / W)|0; const r = rows.get(y) || {lo: 1e9, hi: -1e9, n: 0, xs: 0}; r.lo = Math.min(r.lo, x); r.hi = Math.max(r.hi, x); r.n++; r.xs += x; rows.set(y, r); }
    const band = (a, b) => { let n = 0, xs = 0, lo = 1e9, hi = -1e9; for (let y = P.y0 + Math.floor(h*a); y <= P.y0 + Math.floor(h*b); y++){ const r = rows.get(y); if (!r) continue; n += r.n; xs += r.xs; lo = Math.min(lo, r.lo); hi = Math.max(hi, r.hi); } return n ? {cx: xs/n, lo, hi, n} : null; };
    const shaft = band(0, 0.35);
    if (!shaft) return null;
    // an arrow has a head much wider than its shaft; a bit of dashed line or a tyre mark is the same width all along
    const wid = (a, b) => { const ws = []; for (let y = P.y0 + Math.floor(h*a); y <= P.y0 + Math.floor(h*b); y++){ const r = rows.get(y); if (r) ws.push(r.hi - r.lo + 1); } ws.sort((x,y)=>x-y); return ws; };
    const sw = wid(0, 0.35), hw = wid(0.55, 1); if (!sw.length || !hw.length) return null;
    const shaftW = sw[sw.length>>1]*res, headW = hw[hw.length-1]*res;
    if (shaftW > 0.45 || headW < Math.max(0.6, shaftW*2.2)) return null;
    // straight part: paint in the far 15% of the arrow right above the shaft; turn parts: paint in the far
    // 45% well off to one side of the shaft
    let up = 0, upN = 0, lft = 0, rgt = 0;
    for (const i of P.px){ const x = i % W, y = (i / W)|0, dx = (x - shaft.cx)*res;
      if (y >= P.y1 - h*0.15){ upN++; if (Math.abs(dx) < 0.35) up++; }
      if (y >= P.y1 - h*0.45){ if (dx < -0.55) lft++; if (dx > 0.55) rgt++; } }
    const st = upN > 0 && up >= upN*0.3, side = Math.max(4, P.px.length*0.04), L = lft > side, R = rgt > side;
    if (st) return L && R ? 'straight+left+right' : L ? 'straight+left' : R ? 'straight+right' : 'straight';
    if (L && R) return 'left+right';
    return L ? 'left' : R ? 'right' : 'straight';
  }

  // Group pieces that belong together (letters of one word, bars of one crosswalk), then decide what each group is.
  // lines: [{d(s) -> metres across, or null}] the lane lines in the same frame, so their paint is left out.
  function find(px, W, H, res, opt={}){
    const t0 = Date.now(), {m, col} = paintMask(px, W, H, res), d0 = opt.d0 || 0, s0 = opt.s0 || 0;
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
      p.lineLike = Math.abs(ax.deg) < 12 && ld < 0.45 && ls > 2.5 && ax.elong > 6;
      let c = [0,0,0,0,0]; for (const i of p.px) c[col[i]]++; p.yellow = c[2] > p.n*0.45; p.blue = c[3]/p.n; p.red = c[4]/p.n; }
    // which lane each piece sits in: pieces in different lanes are never one marking
    for (const p of P){ const s = s0 + (p.ax.my)*res, d = d0 + (p.ax.mx + 0.5)*res; p.lane = 0; if (opt.lines) for (const L of opt.lines){ const ld = L(s); if (ld != null && ld < d) p.lane++; } }
    const G = []; const used = new Set(), gs = Math.round(0.7/res), gd = Math.round(0.45/res);
    for (const p of P){ if (used.has(p) || p.lineLike) continue; const g = [p]; used.add(p);
      for (let k=0;k<g.length;k++){ const a = g[k]; for (const b of P){ if (used.has(b) || (b.lineLike && b.ls > 6) || b.lane !== a.lane) continue;
        if (b.x0 <= a.x1 + gd && b.x1 >= a.x0 - gd && b.y0 <= a.y1 + gs && b.y1 >= a.y0 - gs){ g.push(b); used.add(b); } } }
      G.push(g); }
    const out = [];
    for (const g of G){
      const x0 = Math.min(...g.map(p=>p.x0)), x1 = Math.max(...g.map(p=>p.x1)), y0 = Math.min(...g.map(p=>p.y0)), y1 = Math.max(...g.map(p=>p.y1));
      const ls = (y1-y0+1)*res, ld = (x1-x0+1)*res, n = g.reduce((s,p)=>s+p.n, 0), fill = n/((x1-x0+1)*(y1-y0+1));
      const yellow = g.filter(p=>p.yellow).reduce((s,p)=>s+p.n,0) > n*0.5, blue = g.reduce((s,p)=>s+p.blue*p.n,0)/n, red = g.reduce((s,p)=>s+p.red*p.n,0)/n;
      const M = {s: s0 + (y0+y1+1)/2*res, d: d0 + (x0+x1+1)/2*res, ls: +ls.toFixed(2), ld: +ld.toFixed(2), area: +(n*res*res).toFixed(2), yellow, box: [x0, y0, x1, y1], pieces: g.length};
      const diag = g.filter(p => Math.abs(Math.abs(p.ax.deg) - 45) < 25 && p.ax.elong > 3 && Math.max(p.ls, p.ld) > 1.2);
      if ((blue > 0.25 || (blue > 0.1 && red > 0.08)) && ls >= 1.5 && ld >= 0.9 && n*res*res >= 0.8){ M.kind = 'shield'; M.read = true; }
      else if (diag.length >= 3 && diag.length >= g.length*0.6 && (() => { const a = diag.map(p => p.ax.deg), m = a.reduce((x,y)=>x+y,0)/a.length; return a.every(v => Math.abs(v - m) < 15); })()){ M.kind = 'hatched area'; M.sub = diag[0].ax.deg > 0 ? 'chevron right' : 'chevron left'; }
      else if (ld >= 2.4 && ls <= 0.9 && fill > 0.45){ M.kind = 'stop line'; }
      else if (g.length >= 2 && ld >= 1.4 && ls >= 1.6 && ls <= 4.5 && g.every(p => p.ld <= 1.0 && p.ls >= 1.6 && Math.abs(p.ax.deg) < 20 && p.ax.elong > 2.5)){ M.kind = 'crosswalk'; M.sub = 'ladder'; }
      else if (g.length <= 3 && ls >= 2.4 && ls <= 9 && ld >= 0.6 && ld <= 2.6 && fill < 0.6){ const k = arrowKind(g.length === 1 ? g[0] : {px: g.flatMap(p => p.px), x0, x1, y0, y1}, W, res); // US lane arrows run 2.4-5.5 m and none points three ways: anything longer is smeared lane paint
        if (k && ls <= 5.8 && k !== 'straight+left+right'){ M.kind = 'arrow'; M.sub = k; } }
      if (!M.kind && g.length >= 2 && ls >= 1.2 && ls <= 4 && ld >= 0.9 && ld <= 4.2){ M.kind = 'word'; M.read = true; }
      if (!M.kind && ls >= 1.2 && ls <= 4 && ld >= 0.6 && ld <= 3.6 && n*res*res > 0.3){ M.kind = 'marking'; M.read = true; }   // a symbol or single letter: let the reader try
      if (opt.debug) opt.debug.push([M.kind, M.s.toFixed(1), M.d.toFixed(1), M.ls, M.ld, +fill.toFixed(2), g.length]);
      if (!M.kind) continue;
      // arrows, words and shields are painted in the middle of a lane, never on a lane line
      if (/arrow|word|shield|marking/.test(M.kind) && opt.lines){ let dm = 1e9; for (const L of opt.lines){ const ld2 = L(M.s); if (ld2 != null) dm = Math.min(dm, Math.abs(ld2 - M.d)); } if (dm < 0.9) continue; }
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
    for (let i=0;i+1<bars.length;i++){ const a = bars[i], b = bars[i+1]; if (b.s - a.s > 1.6 && b.s - a.s < 4.5 && Math.abs(a.d - b.d) < 2){ a.kind = 'crosswalk'; a.sub = 'two lines'; a.s = (a.s + b.s)/2; a.ls = +(b.s - a.s + 0.6).toFixed(2); b.kind = null; } }
    return {marks: out.filter(o => o.kind), ms: Date.now() - t0};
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

  return {find, crop, meaning, paintMask};
})();
if (typeof self !== 'undefined') self.Marks = Marks;
if (typeof module !== 'undefined') module.exports = Marks;

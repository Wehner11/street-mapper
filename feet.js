// What stands on the ground beside the road (poles, boxes, trees, hydrants) is placed by its foot (things.js): how far below the horizon the foot is in the picture says how
// far off it stands.
//
// That only holds on a level road. Where the road climbs ahead, a pole 25 m away looks as if it stood 40 m away, where it drops, 15 m, and from every place the answer is
// another one. Looks that do not agree never make it onto the map: on a hilly street most poles and boxes were lost. So the looks wait, as the ground does (ground.js), until
// the car has driven past what they show. By then the slope is known, and how the phone was held, and each look is turned into what it would have been on a level road.
// Nothing here needs a page: tests/live/map.js runs it on a whole drive, tests/feet.js on a made-up street.
const FEET = (() => {
  const PAST = 45, MOST = 160, FAR = 70;
  // A look at a foot (THINGS.foot) from where the road ahead rises by rise(f) metres against the plane the car stood on, as if the road were level. hd: where the car pointed.
  // Null: it does not meet the road within 70 m
  function level(look, rise, hd){ const k = Math.max(0.3, Math.cos(look.az - hd)), over = d => look.ch + look.te*d - rise(d*k); let x = over(3); if (x <= 0) return look;
    for (let d=3.5;d<=FAR;d+=0.5){ const y = over(d); if (y > 0){ x = y; continue; } const at = d - 0.5 + 0.5*x/(x - y); return {...look, te: -look.ch/at, far: at, tt: look.tt == null ? null : look.tt - rise(at*k)/at}; } return null; }
  // A foot in the picture at (u, v) as a look (THINGS.foot): w wide, its top at row top (null: not in the picture). high: it may lie at the horizon or above it (a road that climbs)
  function look(k, base, pose, cam, V, TH, high){ const g = V.atDistance(k.u, k.v, 1, cam, pose), te = g.up - pose.h; if (te > (high ? 0.12 : -0.02)) return null;
    return TH.foot({e: base.e, n: base.n, ch: pose.h, az: base.hd + Math.atan2(g.right, g.fwd), te, aw: k.w/cam.f, px: k.w, q: k.q, sa: k.sa, tt: k.top != null ? V.atDistance(k.u, k.top, 1, cam, pose).up - pose.h : null, far: te < 0 ? -pose.h/te : 1e3}); }
  // Is it where such a thing can stand, for a car? Not in your own lane just ahead, not on the hood
  const stands = (l, hd) => { const a = l.az - hd, f = l.far*Math.cos(a), x = l.far*Math.sin(a); return f >= 4 && !(Math.abs(x) < 1.3 && f < 12); };
  // One patch of the scene AI's answer (V.blobs) as something to look at, or null: what a foot is seen by. sx, sy: the size of a cell in the picture, ev: how much it counts,
  // r: the whole answer {lab, W, H, y0, y1}: where only some rows were looked at, a patch that reaches the first of them goes on above it
  function item(b, sx, sy, cam, ev, r, V){ const tree = /tree|shrub/.test(b.o), wide = (b.x1 - b.x0 + 1)*sx, foot = (b.br - b.bl + 1)*sx, tall = (b.y1 - b.y0 + 1)*sy, cell = 0.6*Math.max(sx, sy)/cam.f, up = b.touchesTop || !!(r && r.y1 && b.y0 <= r.y0); if (tree ? b.touchesSide || wide > cam.vw*0.4 : tall < 3*sy || tall < foot*0.9) return null;
    if (!tree && !up && r && V && foot < tall*0.6){ let n = 0, g = 0; for (let x=b.x0;x<=b.x1;x++){ n++; const c = V.CLASSES[r.lab[(b.y0 - 1)*r.W + x]]; if (c && /tree|shrub/.test(c.o||'')) g++; }   // something slender that ends in leaves is a trunk
      if (g > n*0.6) return {o: 'tree', u: (b.bx + 0.5)*sx, v: (b.y1 + 1)*sy, w: foot, top: null, q: cell, sa: 2.5, px: wide, ev}; }
    return {o: tree ? 'tree' : 'pole', u: (b.bx + 0.5)*sx, v: (b.y1 + 1)*sy, w: tree ? wide : foot, top: up ? null : b.y0*sy, q: tree ? Math.max(cell, 0.12*wide/cam.f) : cell, sa: tree ? 0.6 : 0.8, px: wide, ev}; }
  // Where walls and fences meet the ground in one picture: [[u, v, is it a fence, the row of its top (null: higher than the look shows)], ...] from left to right, the lowest cell of the wall in every (second) column that has ground right under it.
  // The pale sloping foot of a concrete wall is often taken for a strip of sidewalk: one that is no thicker in the picture than the wall above it belongs to the wall.
  // hide(u, v): something in the car hides that spot
  function walls(r, cam, V, hide){ const {lab, W, H} = r, sx = cam.vw/W, sy = cam.vh/H, out = [], top = Math.max(H*0.35, r.y0||0), wall = k => k === 3 || k === 4;
    for (let x=1;x<W;x+=2) for (let y=r.y1 ? r.y1 - 2 : H - 2;y>top;y--){ if (!wall(lab[y*W+x])) continue; let a = y, z = y + 1; while (a > top && wall(lab[(a-1)*W+x])) a--; while (z < H - 1 && lab[z*W+x] === 1) z++; if (z - y - 1 > (y - a + 1)*1.3 + 1 || lab[z*W+x] !== 0) z = y + 1;
      const c = V.CLASSES[lab[z*W+x]], u = (x + 0.5)*sx, v = z*sy; if (c && c.kind === 'ground' && !(hide && hide(u, v))) { const road = lab[z*W+x] === 0; out.push([u, road && edge(r.pic, cam, u, a*sy, v, sy) || fine(r.soft, cam, u, v, road, sy), lab[y*W+x] === 4 ? 1 : 0, a > top + 1 ? a*sy : null]); } break; } return out; }
  // The foot of a concrete wall in the picture itself (pic: {d, n: bytes a point, w, h, top, span}, the rows top to top + span of the camera's picture, what the scene AI was shown). Its label often ends
  // too high, where the pale slope at the foot begins, or a cell too low; but pale concrete against dark asphalt is a sharp edge. Looked for is the row that best parts the column into wall colour above and
  // road colour below. 0: wall and road look alike, or the edge lies well above the label's end (under the beam of a guardrail one sees through to the grass)
  function edge(pic, cam, u, vt, v, sy){ if (!pic) return 0; const {d, n, w, h, top, span} = pic, k = h/span, x = Math.round(u/cam.vw*w - 0.5), y0 = Math.round((vt - top)*k), y1 = (v - top)*k, tall = y1 - y0, lo = Math.max(0, y0 + 1), end = Math.round(y1 + Math.max(1.6*sy*k, 0.9*tall)); if (x < 1 || x > w - 2 || tall < 3 || end + 6 > h) return 0;
    const L = [], at = y => { let s = 0; for (let i=-1;i<=1;i++){ const o = (y*w + x + i)*n; s += n > 1 ? d[o]*0.3 + d[o+1]*0.59 + d[o+2]*0.11 : d[o]; } return s/3; }, mid = a => { const b = a.slice().sort((p, q) => p - q); return b[b.length >> 1]; }; for (let y=lo;y<end+6;y++) L.push(at(y));
    const A = mid(L.slice(0, Math.max(3, Math.round(tall*0.6)))), B = mid(L.slice(end - lo)); if (Math.abs(A - B) < 16) return 0; let e = 0, m = 0, b = 0; for (let i=0;i<end-lo;i++){ e += Math.min(3600, (L[i] - A)**2) - Math.min(3600, (L[i] - B)**2); if (e < m){ m = e; b = i + 1; } }
    if (!b || b >= end - lo) return 0; const o = (L[b-1] - B)/(A - B), q = top + (lo + b + (o < 1 && o > 0 ? o - 0.5 : 0))/k; return q > v - 0.8*sy ? q : 0; }
  // A cell of the labels is 40 m from the car as long as five metres of road. Where the ground begins under a wall is found between the cells, from how sure the scene AI is of either
  function fine(q, cam, u, v, road, reach){ if (!q || !q.f) return v; const {f, W, H, top, bot} = q, sy = (bot - top)/H, x = Math.max(0, Math.min(W - 1, Math.floor(u/cam.vw*W))), P = k => { if (k < 0 || k >= H) return NaN; const o = (k*W + x)*4; let s = 0, g = 0; for (let c=0;c<4;c++){ const e = Math.exp((f[o+c] - 255)/20); s += e; if (road ? c === 0 : c < 3) g += e; } return g/s; };
    let best = v, d = reach*1.3; const y = (v - top)/sy, n = Math.ceil(reach*1.5/sy) + 1; for (let k=Math.floor(y)-n;k<=Math.floor(y)+n;k++){ const a = P(k), b = P(k+1); if (a < 0.5 && b >= 0.5){ const w = top + (k + 0.5 + (0.5 - a)/(b - a))*sy; if (Math.abs(w - v) < d){ d = Math.abs(w - v); best = w; } } } return best; }
  // One look's wall points on the map (a: [[e, n, how far, fence, how high (null: not known)], ...], left to right) as a line: a point every half metre between neighbours that belong together, every square of the map once.
  // So a look counts the same for a wall 20 m away (a point every 40 cm) and 50 m away (one every 3 m), and what adds up on the map is how many looks saw the wall there
  function trace(a, cell = 0.5){ const out = [], had = new Set(), put = (e, n, far, f, h) => { const k = Math.floor(e/cell)*1e7 + Math.floor(n/cell); if (!had.has(k)){ had.add(k); out.push([e, n, far, f, h]); } };
    a.forEach((p, i) => { put(...p); const q = a[i+1], d = q ? Math.hypot(q[0] - p[0], q[1] - p[1]) : 1e9; if (d > 2 + 0.12*Math.min(p[2], q ? q[2] : 0)) return; const m = Math.ceil(d/cell); for (let k=1;k<m;k++){ const t = k/m; put(p[0] + (q[0] - p[0])*t, p[1] + (q[1] - p[1])*t, p[2] + (q[2] - p[2])*t, t < 0.5 ? p[3] : q[3], t < 0.5 ? p[4] : q[4]); } }); return out; }
  // What a picture should have shown: near enough, in the rows looked at, nothing in front of it, and yet no pole (or tree) where it stands. Gives how much that says (0 to 1).
  // r: {lab, W, H, y0, y1}: the scene AI's answer, V: vision.js
  function missing(r, cam, base, night, V){ const {lab, W, H} = r, y0 = r.y0 || 0, y1 = r.y1 || H, sx = cam.vw/W, sy = cam.vh/H;
    return (ob, p, pose, rise) => { const tree = /tree|shrub/.test(ob.o); if (p.d < 6 || p.d > (night ? 14 : 38)) return 0; const a = p.az - base.hd, f = Math.cos(a)*p.d, s = Math.sin(a)*p.d, z = rise ? rise(f) : 0, q = V.project(f, s, cam, pose, z), t = V.project(f, s, cam, pose, z + Math.min(2.2, (ob.h||3)*0.8)); if (!q || !t || q.u < cam.vw*0.06 || q.u > cam.vw*0.94) return 0;
      const xa = Math.floor(q.u/sx), ya = Math.floor(t.v/sy), yb = Math.floor(q.v/sy); if (ya < y0 + 1 || yb >= y1 - 1 || yb - ya < 3) return 0; let n = 0, veh = 0, same = 0; for (let y=ya;y<=yb;y++) for (let x=Math.max(0, xa-2);x<=Math.min(W-1, xa+2);x++){ const c = V.CLASSES[lab[y*W+x]]; n++; if (!c || c.kind === 'veh') veh++; else if (tree ? c.o === 'tree' : /pole|tlight|sign/.test(c.o||'')) same++; } return same || veh > n*0.2 ? 0 : p.d > (night ? 10 : 24) ? 0.5 : 1; }; }
  // show(q, h): puts what one picture showed onto the map. h: what is known by now about that moment (curbs.js: C.hill, with h.pose: how the phone was held), or null: take the road as level
  function make(show){ let wait = [], at = null, came = 4;
    const T = {get waiting(){ return wait.length; }, get since(){ return wait.length ? wait[0].t : null; }, reset(){ wait = []; at = null; came = 4; }};   // since: the time of the oldest look that waits
    // q: {t: ms, base: {e, n}, hold: wait until the car has been there, blind: how the phone is held is not known yet, and whatever show needs}
    // (q.came: how far the car came since the look before, 0 while it stands: walls count by the metres of driving they were seen from, not by how many pictures the phone managed)
    T.add = q => { const b = q.base; if (!at || at[2] !== q.t){ const d = at ? Math.hypot(b.e - at[0], b.n - at[1]) : 4; if (d < 0.5){ if (q.hold) return; q.came = 0; return show(q, null); } came = Math.min(12, d); at = [b.e, b.n, q.t]; } q.came = came; if (!q.hold) return show(q, null); wait.push(q); if (wait.length > MOST){ const z = wait.shift(); if (!z.blind) show(z, null); } };
    // hill(t): what is known about that moment, null: not yet, false: never. all: the drive is over
    T.later = (hill, all, ms = 2) => { const t0 = performance.now(); let n = 0; while (wait.length && (all || performance.now() - t0 < ms)){ const q = wait[0], h = hill ? hill(q.t) : null; if (!all && h !== false && (!h || h.on < PAST)) break; wait.shift(); if (h || !q.blind){ show(q, h || null); n++; } } return n; };
    return T; }
  return {make, level, item, missing, look, stands, walls, trace};
})();
if (typeof module !== 'undefined') module.exports = FEET;

// A made-up road and a drive over it, drawn straight into the lane model's maps; see simapp.js
const path = require('path'), L = require('./simapp.js'), {R, D} = L;
const wrap = a => Math.atan2(Math.sin(a), Math.cos(a));
function makeTrack(o){ // o: segs [[len, curvature]], lines [{x, y, dash, dbl}], edges [{x, curb}], x0: car's place, A: [[sec, acc]], V0
  const T = {o, cam: {h: 1.32, down: 4*D, aim: 2*D, roll: 1*D, w: 1080, hpx: 1920, f: 1478, ...(o.cam||{})}}, C = [[0, 0, o.h0 ?? 0.3]];
  for (const [len, k] of o.segs) for (let i=0;i<len;i++){ const [e, n, h] = C[C.length-1], m = h + k/2; C.push([e + Math.sin(m), n + Math.cos(m), h + k]); }
  T.len = C.length - 1; T.road = s => { s = Math.max(0, Math.min(T.len - 1e-6, s)); const i = Math.floor(s), f = s - i, a = C[i], b = C[i+1]; return {e: a[0] + (b[0]-a[0])*f, n: a[1] + (b[1]-a[1])*f, h: a[2] + (b[2]-a[2])*f}; };
  T.at = (s, x) => { const r = T.road(s); return [r.e + Math.cos(r.h)*x, r.n - Math.sin(r.h)*x]; };
  const A = o.A, V0 = o.V0, sv = t => { let v = V0, s = 6; for (const [d, a] of A){ const u = Math.min(d, Math.max(0, t)); s += v*u + a*u*u/2; v += a*u; t -= u; if (t <= 0) return [s, Math.max(0, v), a]; } return [s, v, 0]; }; T.sv = sv; T.dur = A.reduce((a, b) => a + b[0], 0);
  T.laneX = o.laneX || (() => o.x0 ?? 1.8);
  T.car = t => { const [s, v, a] = sv(t), as = (v - sv(Math.max(0, t - 0.6))[1])/0.6, x = T.laneX(s), dx = T.laneX(s + 0.5) - T.laneX(s - 0.5), r = T.road(s), p = T.at(s, x);
    return {s, x, v, a, e: p[0], n: p[1], h: r.h + Math.atan(dx), pitch: (0.25*Math.sin(t*9.1) + 0.18*Math.sin(t*14.3 + 1))*D*Math.min(1, v/6) + as*0.25*D}; };
  T.pose = t => { const c = T.car(t); return {...c, hd: c.h + T.cam.aim, down: T.cam.down - c.pitch}; };
  T.rate = t => wrap(T.pose(t + 0.02).hd - T.pose(t - 0.02).hd)/0.04; T.dip = t => (T.pose(t + 0.004).down - T.pose(t - 0.004).down)/0.008;
  return T; }

const ROAD = require(path.join(R, 'road.js'));
// what the lane model would say about the picture taken at time t, cut out as crop
function draw(T, t, crop, cam, rnd){
  const p = T.pose(t), g = ROAD.lens(cam, {pitch: p.down, roll: T.cam.roll, yaw: 0, h: T.cam.h}), sh = Math.sin(p.hd), ch = Math.cos(p.hd), M = new Uint8Array(7*12800), px = new Uint8ClampedArray(640*320*4), sx = 160/crop.w, sy = 80/crop.h;
  for (let i=0;i<px.length;i+=4){ const n = rnd ? (rnd() - 0.5)*8 : 0; px[i] = 92 + n; px[i+1] = 92 + n; px[i+2] = 94 + n; px[i+3] = 255; }
  const pt = (s, x) => { const q = T.at(s, x), de = q[0] - p.e, dn = q[1] - p.n, f = de*sh + dn*ch, r = de*ch - dn*sh; return f < 1.2 ? null : [f, r, g.picture(f, r)]; };
  const splat = (c, X, Y, amp, sg = 0.85) => { const i0 = Math.max(0, Math.floor(X - 2.5)), i1 = Math.min(159, Math.floor(X + 2.5)), j0 = Math.max(0, Math.floor(Y - 2.5)), j1 = Math.min(79, Math.floor(Y + 2.5)); for (let j=j0;j<=j1;j++) for (let i=i0;i<=i1;i++){ const v = amp*Math.exp(-((i + 0.5 - X)**2 + (j + 0.5 - Y)**2)/(2*sg*sg)), o = c*12800 + j*160 + i; if (v > M[o]) M[o] = v; } };
  // (a line far to the side runs quickly through the picture: the space between two of its points is filled, or it would be a row of dots)
  const trace = (x, s0, s1, c, amp, dash) => { let last = null; for (let s=p.s + 1.5; s < p.s + 60;){ const u = s - p.s; let now = null; if (s >= s0 && s <= s1 && !(dash && ((s % 12.19) + 12.19) % 12.19 > 3.05)){ const q = pt(s, typeof x === 'function' ? x(s) : x); if (q && q[2]){ now = [(q[2][0] - crop.x)*sx, (q[2][1] - crop.y)*sy, amp*(u < 28 ? 1 : Math.max(0.35, 1 - (u - 28)/50))]; const d = last ? Math.hypot(now[0] - last[0], now[1] - last[1]) : 0, n = d > 0.6 && d < 60 ? Math.ceil(d/0.5) : 1; for (let i=1;i<=n;i++){ const k = i/n, X = last && n > 1 ? last[0] + (now[0] - last[0])*k : now[0], Y = last && n > 1 ? last[1] + (now[1] - last[1])*k : now[1]; if (X > -4 && X < 164 && Y > -4 && Y < 84) splat(c, X, Y, now[2]); } } } last = now; s += Math.max(0.05, u*u*0.0035); } };
  const X = l => typeof l.x === 'function' ? l.x(p.s + 8) : l.x, here = T.o.lines.filter(l => p.s + 8 >= (l.s0 ?? -1e9) && p.s + 8 <= (l.s1 ?? 1e9)); let left = null, right = null; for (const l of here){ if (X(l) < p.x && (!left || X(l) > X(left))) left = l; if (X(l) > p.x && (!right || X(l) < X(right))) right = l; }
  for (const l of T.o.lines) trace(l.x, l.s0 ?? -1e9, l.s1 ?? 1e9, l === left ? 0 : l === right ? 1 : 2, l.amp || 235, l.gaps);   // (gaps: the lane model sees every dash by itself)
  // the road: rows between its two edges
  const E = T.o.edges || []; for (const e of E) trace(e.x, e.s0 ?? -1e9, e.s1 ?? 1e9, 3, 225);
  const rowOf = (x) => { const row = new Float32Array(80).fill(NaN); let pv = null; for (let s=p.s + 1.5; s < p.s + 120;){ const u = s - p.s, q = pt(s, typeof x === 'function' ? x(s) : x); if (q && q[2]){ const c = [(q[2][0] - crop.x)*sx, (q[2][1] - crop.y)*sy]; if (pv && c[1] < pv[1]) for (let j=Math.floor(pv[1]); j>=c[1] && j>=0; j--) if (j < 80 && !(row[j] === row[j])) row[j] = pv[0] + (c[0]-pv[0])*(pv[1]-j)/((pv[1]-c[1])||1); pv = c; } s += Math.max(0.05, u*u*0.0035); } return row; };
  if (E.length >= 2){ const xs = E.map(e => typeof e.x === 'function' ? e.x(p.s + 10) : e.x), a = rowOf(E[xs.indexOf(Math.min(...xs))].x), b = rowOf(E[xs.indexOf(Math.max(...xs))].x); for (let j=0;j<80;j++){ if (!(a[j] === a[j]) && !(b[j] === b[j])) continue; const l = a[j] === a[j] ? a[j] : -1, r = b[j] === b[j] ? b[j] : 161; for (let i=Math.max(0, Math.ceil(l - 0.5)); i<=Math.min(159, Math.floor(r - 0.5)); i++) M[4*12800 + j*160 + i] = 250; } }
  // own car: the lowest rows
  for (let j=76;j<80;j++) for (let i=0;i<160;i++) M[6*12800 + j*160 + i] = 250;
  // the picture: paint
  const kx = 640/crop.w, ky = 320/crop.h; const stripe = (x, l, col) => { let pv = null; for (let s=p.s + 1.5; s < p.s + 60;){ const u = s - p.s, xx = (typeof l.x === 'function' ? l.x(s) : l.x) + x, a = pt(s, xx - 0.06), b = pt(s, xx + 0.06); if (a && b && a[2] && b[2]){ const c = [(a[2][0] - crop.x)*kx, (b[2][0] - crop.x)*kx, (a[2][1] - crop.y)*ky, s]; if (pv && c[2] < pv[2]) for (let y=Math.floor(pv[2]); y>=c[2] && y>=0; y--){ if (y > 319 || y < 0) continue; const k = (pv[2]-y)/((pv[2]-c[2])||1), sy = pv[3] + (s - pv[3])*k; if (sy < (l.s0 ?? -1e9) || sy > (l.s1 ?? 1e9) || l.dash && ((sy % 12.19) + 12.19) % 12.19 > 3.05) continue; const xa = pv[0] + (c[0]-pv[0])*k, xb = pv[1] + (c[1]-pv[1])*k;
        for (let i=Math.max(0, Math.floor(xa)); i<=Math.min(639, Math.floor(xb)); i++){ const cov = Math.max(0, Math.min(i + 1, xb) - Math.max(i, xa)), o = (y*640 + i)*4; for (let q=0;q<3;q++) px[o+q] = px[o+q]*(1-cov) + col[q]*cov; } } pv = c; } s += Math.max(0.03, u*u*0.0025); } };
  if (T.o.paint !== false) for (const l of T.o.lines){ const col = l.y ? [205, 160, 45] : [225, 225, 222]; if (l.dbl){ stripe(-0.1, l, col); stripe(0.1, l, col); } else stripe(0, l, col); }
  return {maps: M, px}; }

// One drive of the real app functions over that road. o: {T, seed, lookMs, latMs, sensors: true, store: {localStorage}, gps: true, until, onLook, onTick, shot: fn(now) -> E.t}
function drive(o){
  const {T} = o, clock = {t: o.t0 ?? 5000}, t0 = clock.t; let seed = o.seed || 7; const rnd = () => (seed = (seed*16807) % 2147483647)/2147483647, gs = () => Math.sqrt(-2*Math.log(rnd() + 1e-9))*Math.cos(6.283*rnd());
  for (const f of ['nav.js', 'calib.js', 'road.js', 'curbs.js']) try { delete require.cache[require.resolve(path.join(R, f))]; } catch(e){}
  const NAV = require(path.join(R, 'nav.js')), CALIB = require(path.join(R, 'calib.js')), RD = require(path.join(R, 'road.js')); let CURBS; try { CURBS = require(path.join(R, 'curbs.js')); } catch(e){ CURBS = undefined; } let PLANE; if (o.plane !== false) try { PLANE = require(path.join(R, 'plane.js')); } catch(e){ PLANE = undefined; }
  const PHONE = require(path.join(__dirname, 'phone.js')), phone = PHONE({roll: T.cam.roll, noise: gs}), store = o.store || {}, log = {reaim: [], late: [], gone: [], live: [], looks: [], err: []};
  const S = {source: 'live', speed: 0, roll: 0, pitch: 0, tiltOk: false, aimed: false, aimY: null, aim0: null, vpH: [], vpUs: [], vpOut: [], egoVs: [], egoVT: 0, vpYaw: null, calH: null, vpPitch: null, dTiltT: null, level: null, mnt: null, curbs: null, road: null, roadT: null, roadE: null, roadNew: false, leanS: null, levelT: null, k1: null, running: true, travel: 0, travelOk: false, pos: {e:0,n:0}};
  const set = {mode: 'car', hs: {car: o.setH ?? 1.25}, fov: 2*Math.atan(960/1478)/D, dash: 0}, video = {videoWidth: 1080, videoHeight: 1920, currentTime: 0, readyState: 4}, performance = {now: () => clock.t};
  const V = {egoAI: null, vpU: null, egoOk: true, undist: (u, v) => ({u, v}), vehFlood: null, CLASSES: [], cell: () => 0, horizonV: (cam, pose) => cam.vh/2 - Math.tan(pose.pitch)*cam.f}, Post = {late: x => { if (x && x.length) log.late.push({t: clock.t, x}); }, gone: x => { if (x && x.length) log.gone.push({t: clock.t, x}); }, live(){}, early: false}, W = {reaim: (y, k) => log.reaim.push({t: clock.t, y, k, s: T.car((clock.t - t0)/1000).s})};
  const localStorage = {getItem: k => store[k] ?? null, setItem: (k, v) => { store[k] = String(v); }}; const angDiff = (a, b) => wrap(a - b);
  const A = L.app({S, set, NAV, CALIB, ROAD: RD, CURBS, PLANE, V, W, Post, video, localStorage, performance, VideoFrame: o.VideoFrame, D2R: D, yaw: () => { const q = S.road && S.road.painted && S.road.painted() && S.road.aim != null ? S.road.aim : S.level && S.level.yaw() != null ? S.level.yaw() : S.aim0 || 0; return q; }, angDiff, vidSpeed: () => 0.01, mode: () => ({lanes: true})});
  NAV.reset(); S.mountH = A.loadMount(); if (S.mountH) S.calH = S.mountH; if (o.aim0 != null) S.aim0 = o.aim0;
  const cam = A.camModel(), crop0 = pose => { const w = 1080, h = w*9/16, hv = V.horizonV(cam, pose); return {x: 0, y: Math.max(0, Math.min(1920 - h, hv - h*0.30)), w, h}; };
  let fixes = [], nextFix = 0, nextLook = o.firstLook ?? 500, pend = null, lastTick = 0; const lookMs = o.lookMs || 125, latMs = o.latMs ?? 90, end = Math.min(T.dur*1000 - 200, (o.until ?? 1e9)*1000);
  for (let ms = 0; ms < end; ms += 16){ clock.t = t0 + ms; if (S.plane && S.plane.work) S.plane.work(4); const t = ms/1000, p = T.pose(t);
    if (o.sensors !== false && !(o.noSensors && o.noSensors(t))){ const q = phone(t, {hd: p.hd, ch: p.h, down: p.down, rate: T.rate(t), dip: T.dip(t), v: p.v, a: p.a}); if (q){ NAV.turn(clock.t, NAV.look(q.alpha, q.beta, q.gamma), NAV.up(q.beta, q.gamma)); NAV.sense(clock.t, q.total, q.rot, q.beta, q.gamma); A.leanNote(clock.t); } }
    if (o.gps !== false && ms >= nextFix){ nextFix += 1000; if (!(o.noGps && o.noGps(t))) fixes.push({t: clock.t, at: clock.t + 350 + rnd()*250, v: Math.max(0, p.v + gs()*0.1), c: p.v > 0.8 ? p.h + gs()*(10/Math.max(3, p.v))*D : null, e: p.e + gs()*1.2, n: p.n + gs()*1.2}); }
    while (fixes.length && fixes[0].at <= clock.t){ const g = fixes.shift(); NAV.fix(g.t, clock.t, g.e, g.n, 5, g.v, g.c); const q = NAV.at(clock.t); S.speed = q.v; S.fix = {acc: 5}; const h = NAV.heading(clock.t); if (h != null){ S.travel = h; S.travelOk = true; } }
    if (!pend && ms >= nextLook){ nextLook = ms + lookMs; const pose = A.poseNow(), crop = crop0(pose), tPic = o.shot ? o.shot(clock.t) : clock.t, tt = o.pic ? o.pic(clock.t - t0)/1000 : t, d = draw(T, Math.max(0, tt), crop, cam, rnd); pend = {at: clock.t + latMs, E: {maps: d.maps, crop, t: tPic, px: d.px, stride: 4, vt: null}, true: tt}; }
    let fresh = false; if (pend && clock.t >= pend.at){ V.egoAI = pend.E; fresh = true; pend = null; }
    if (V.egoAI && (fresh || ms - lastTick > 45)){ lastTick = ms; let lanes = null; try { lanes = A.roadStep(cam, clock.t); } catch(e){ log.err.push({t, e: e.stack.split('\n').slice(0, 3).join(' | ')}); if (log.err.length > 5) break; }
      if (S.curbs){ const g = S.curbs.give(); if (g.length) Post.late(g); } if (S.road) Post.gone(S.road.taken ? S.road.taken() : []);
      if (o.onTick) o.onTick({t, S, A, NAV, V, lanes, fresh, p, clock}); if (o.onPose) o.onPose(A.poseNow(), t); } }
  return {S, A, NAV, log, store, V, clock}; }
module.exports = {makeTrack, draw, drive, D, wrap};

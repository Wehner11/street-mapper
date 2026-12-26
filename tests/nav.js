// The live position and heading against a simulated drive: GPS once a second and late, with drifting error; the phone's
// attitude sixty times a second. Compared with the old way (GPS course alone, straight-line guessing between fixes).
const NAV = require('../nav.js'); const D = Math.PI/180, wrap = a => Math.atan2(Math.sin(a), Math.cos(a));
let seed = 5; const rnd = () => (seed = (seed*16807) % 2147483647)/2147483647, gs = () => Math.sqrt(-2*Math.log(rnd()+1e-9))*Math.cos(6.283*rnd());
let bad = 0; const ok = (c, m) => { console.log((c ? 'ok   ' : 'FAIL ') + m); if (!c) bad++; };
const DRIVES = {
  'highway, long bends': t => ({v: 30, w: 4.3*Math.sin(t/9)}),
  'streets, sharp corners': t => { const c = t % 25; return c < 17 ? {v: 13, w: 0} : c < 19 ? {v: 13 - (c-17)*3.5, w: 0} : c < 21.6 ? {v: 6, w: (Math.floor(t/25) % 2 ? -1 : 1)*34.6} : {v: Math.min(13, 6 + (c-21.6)*2.5), w: 0}; },
  'stop and go': t => { const c = t % 30; return {v: c < 10 ? 14 : c < 14 ? 14 - (c-10)*3.5 : c < 20 ? 0 : Math.min(14, (c-20)*2), w: c < 10 ? 2 : 0}; } };
for (const [name, f] of Object.entries(DRIVES)){
  for (const sensors of [2, 1, 0]){ seed = 5; NAV.reset();   // 2: attitude + accelerometer, 1: attitude only, 0: GPS only
  const lat = 450, T = 180; let e = 0, n = 0, h = 0.7, ge = gs()*2, gn = gs()*2, rel0 = 2.1, drift = 0, q = [];
  let old = {e:0, n:0, vel:{e:0,n:0}, t:0, hd:null, sp:0};
  const E = {newH: [], oldH: [], newX: [], oldX: [], newS: [], oldS: [], jump: 0}, TR = []; let last = null;
  for (let ms=0; ms<T*1000; ms+=16){ const t = ms/1000, {v, w} = f(t); h = wrap(h + w*D*0.016); e += Math.sin(h)*v*0.016; n += Math.cos(h)*v*0.016;
    drift += 0.012*D*0.016; const look = wrap(h - rel0 + drift + gs()*0.04*D); if (sensors) NAV.turn(ms, look);
    if (sensors > 1){ const af = (f(t+0.008).v - f(t-0.008).v)/0.016; NAV.push(ms, gs()*0.3, gs()*0.3, -(Math.abs(af) < 30 ? af : 0) + 0.06 + gs()*0.25, -look/D, 90, 0); }   // upright phone, camera forward
    if (ms % 1008 === 0){ ge += -ge*0.017 + gs()*0.3; gn += -gn*0.017 + gs()*0.3; q.push({t: ms, at: ms + lat + rnd()*200, e: e + ge + gs()*0.25, n: n + gn + gs()*0.25, v: Math.max(0, v + gs()*0.12), c: v > 0.8 ? wrap(h + gs()*(12/Math.max(3, v))*D) : null}); }
    while (q.length && q[0].at <= ms){ const g = q.shift(); NAV.fix(g.t, ms, g.e, g.n, 5, g.v, g.c);
      const pe = old.e + old.vel.e*Math.min(2, (ms-old.t)/1000), pn = old.n + old.vel.n*Math.min(2, (ms-old.t)/1000); old.e = old.t ? pe + (g.e-pe)*0.7 : g.e; old.n = old.t ? pn + (g.n-pn)*0.7 : g.n; old.t = ms;
      if (g.c != null && g.v > 1){ old.hd = old.hd == null ? g.c : old.hd + wrap(g.c-old.hd)*0.6; old.vel = {e: Math.sin(g.c)*g.v, n: Math.cos(g.c)*g.v}; } else old.vel = {e:0, n:0}; }
    if (t > 15 && ms % 160 === 0){ const p = NAV.at(ms), k = Math.min(2, (ms-old.t)/1000), o = {e: old.e + old.vel.e*k, n: old.n + old.vel.n*k};
      E.newH.push(Math.abs(wrap(p.hd-h))/D); E.oldH.push(Math.abs(wrap(old.hd-h))/D); E.newX.push(Math.hypot(p.e-e, p.n-n)); E.oldX.push(Math.hypot(o.e-e, o.n-n));
      TR.push([p.e, p.n, o.e, o.n, e, n]); if (TR.length > 25){ const A = TR[TR.length-26], B = TR[TR.length-1], f4 = k => Math.hypot(B[k]-A[k] - (B[4]-A[4]), B[k+1]-A[k+1] - (B[5]-A[5])); E.newS.push(f4(0)); E.oldS.push(f4(2)); }   // shape: how wrong is the path over 4 seconds?
      if (last){ const step = Math.hypot(p.e-last.e, p.n-last.n), real = Math.hypot(e-last.te, n-last.tn); E.jump = Math.max(E.jump, Math.abs(step-real)); } last = {e: p.e, n: p.n, te: e, tn: n}; } }
  const pct = (a, k) => a.sort((x, y) => x-y)[Math.floor(a.length*k)];
  const r = {nh: pct(E.newH, .95), oh: pct(E.oldH, .95), nx: pct(E.newX, .95), ox: pct(E.oldX, .95), ns: pct(E.newS, .95), os: pct(E.oldS, .95)};
  ok(r.nx < r.ox && (sensors ? r.nh < 1 && r.ns < (sensors > 1 ? 1.8 : 3.2) && E.jump < (sensors > 1 ? 0.5 : 1.5) : r.nh <= r.oh*1.5 && r.ns < r.os), `${name}, ${['GPS only', 'no accelerometer', 'all sensors'][sensors]}: heading within ${r.nh.toFixed(1)}° (was ${r.oh.toFixed(1)}°), place within ${r.nx.toFixed(1)} m (was ${r.ox.toFixed(1)} m) path over 4 s within ${r.ns.toFixed(1)} m (was ${r.os.toFixed(1)}), 95% of the time; biggest hiccup ${E.jump.toFixed(2)} m`); } }
// the camera direction from the browser's angles
{ const near = (a, b) => Math.abs(wrap(a-b)) < 0.01; ok(near(NAV.look(0, 90, 0), 0) && near(NAV.look(-90, 90, 0), Math.PI/2) && near(NAV.look(-30, 80, 0), 30*D), 'camera direction from attitude: north, east, 30 degrees'); }
// An iPhone's tilt angles lean when the car speeds up, brakes or takes a bend; nav.js has to see through that
{ const PHONE = require('./live/phone.js'), T = require('./live/track.js'); T.A = null;
  const DR = {'the test road': {dur: T.dur, at: t => { const p = T.pose(t); return {hd: p.hd, ch: p.h, down: p.down, rate: T.rate(t), dip: T.dip(t), v: p.v, a: p.a}; }, roll: T.cam.roll} };
  for (const [name, f] of Object.entries(DRIVES)){ let h = 0.7, last = -1; const dn = t => 0.06 + 0.004*Math.sin(t*7) + 0.01*Math.sin(t/9); DR[name] = {dur: 150, roll: 0.03, at: t => { const {v, w} = f(t), a = (f(t + 0.01).v - f(t - 0.01).v)/0.02; if (last >= 0) h = wrap(h + w*D*(t - last)); last = t; return {hd: h + 0.03, ch: h, down: dn(t), rate: w*D, dip: (dn(t+0.004) - dn(t-0.004))/0.008, v, a: Math.abs(a) < 30 ? a : 0}; }}; }
  for (const [name, R] of Object.entries(DR)){ seed = 9; NAV.reset(); const ph = PHONE({roll: R.roll, noise: gs}); let q = [], next = 0; const raw = [], own = [], rr = [], ro = [];
    for (let ms=0; ms<R.dur*1000; ms+=16){ const t = ms/1000, p = R.at(t), o = ph(t, p); if (!o) continue; NAV.turn(ms, NAV.look(o.alpha, o.beta, o.gamma), NAV.up(o.beta, o.gamma)); NAV.sense(ms, o.total, o.rot, o.beta, o.gamma);
      if (ms >= next){ next += 1000; q.push({t: ms, at: ms + 350 + rnd()*250, v: Math.max(0, p.v + gs()*0.1), c: p.v > 0.8 ? p.ch + gs()*(10/Math.max(3, p.v))*D : null}); } while (q.length && q[0].at <= ms){ const g = q.shift(); NAV.fix(g.t, ms, 0, 0, 5, g.v, g.c); }
      if (t > 12){ const u = NAV.tilt(ms); own.push((u.pitch - p.down)/D); ro.push((u.roll - R.roll)/D); raw.push((-NAV.up(o.beta, o.gamma) - p.down)/D); rr.push((Math.atan2(-(-Math.cos(o.beta*D)*Math.sin(o.gamma*D)), Math.sin(o.beta*D)) - R.roll)/D); } }
    const mid = a => a.slice().sort((x, y) => x-y)[a.length>>1], off = a => { const m = mid(a), s = a.map(x => Math.abs(x - m)).sort((x, y) => x-y); return s[Math.floor(s.length*.95)]; };
    ok(off(own) < 0.75 && off(own) < off(raw)*0.8 + 0.1, `tilt, ${name}: within ${off(own).toFixed(2)}° (the browser's own: ${off(raw).toFixed(2)}°), always off by ${mid(own).toFixed(2)}°; lean sideways within ${off(ro).toFixed(2)}° (${off(rr).toFixed(2)}°), middle ${mid(ro).toFixed(2)}°`); } }
// A real iPhone's GPS gives the mean speed of the last two seconds. While the car brakes, that is up to 2 m/s too fast; nav.js has to find out how late it is, and to know the speed and the way driven all the same.
// Also with the phone pointing well to the side, where a bend feels like braking
{ const PHONE = require('./live/phone.js'), T = require('./live/track.js');
  for (const [name, aim, slope] of [['phone straight', 2, 0], ['phone 9° to the right', 9, 0], ['phone 9° to the left', -9, 0]]){ seed = 11; NAV.reset(); NAV.late = 0.5; NAV.lateSure = false; const ph = PHONE({roll: T.cam.roll, noise: gs}), gps = T.gps('iphone'), q = [], sp = [], raw = [], way = [], H = [], turn = aim*D - T.cam.aim; let next = 0, z = null;
    for (let ms=0; ms<T.dur*1000; ms+=16){ const t = ms/1000, p = T.pose(t), o = ph(t, {hd: p.hd + turn, ch: p.h, down: p.down, rate: T.rate(t), dip: T.dip(t), v: p.v, a: p.a}); if (!o) continue; NAV.turn(ms, NAV.look(o.alpha, o.beta, o.gamma), NAV.up(o.beta, o.gamma)); NAV.sense(ms, o.total, o.rot, o.beta, o.gamma);
      if (ms >= next){ next += 1000; const g = gps(t, gs); q.push({t: ms, at: ms + 350 + rnd()*250, ...g, t0: ms}); } while (q.length && q[0].at <= ms){ const g = q.shift(); NAV.fix(g.t0, ms, g.e, g.n, 5, g.v, g.c); z = g.v; } if (t > 10) NAV.aim = aim*D;
      if (t > 14 && ms % 96 === 0){ const c = T.car(t), a = NAV.at(ms); sp.push(Math.abs(NAV.speed(ms) - c.v)); raw.push(Math.abs(z - c.v)); H.push([a.e, a.n, c.e, c.n]); if (H.length > 42){ const b = H[H.length-1], d = H[H.length-43]; way.push(Math.abs(Math.hypot(b[0]-d[0], b[1]-d[1]) - Math.hypot(b[2]-d[2], b[3]-d[3]))); } } }
    const top = A => A.slice().sort((x, y) => x-y)[Math.floor(A.length*.95)]; ok(top(sp) < 0.8 && top(sp) < top(raw)*0.45 && top(way) < 2 && Math.abs(NAV.late - 0.85) < 0.25, `an iPhone's GPS, ${name}: speed within ${top(sp).toFixed(2)} m/s (GPS alone: ${top(raw).toFixed(2)}), the way over 4 s within ${top(way).toFixed(1)} m, GPS speed ${NAV.late.toFixed(2)} s old (really 0.85)`); } }
// What went wrong once: the phone at a side window, a tunnel, fixes without a speed, a phone moved in its holder while another app was in front
{ const PHONE = require('./live/phone.js'), stop = t => { const c = t % 30; return {v: c < 10 ? 13 : c < 14 ? 13 - (c-10)*3.25 : c < 20 ? 0 : Math.min(13, (c-20)*2), w: c > 27 || c < 6 ? 5*Math.sin(t/3) : 0}; };
  const sim = (f, dur, {side = 0, aim = 0, dark = () => false, mute = () => false, away = null, down = () => 0.06}) => { seed = 7; NAV.reset(); NAV.late = 0.85; NAV.lateSure = true; const ph = PHONE({roll: 0.03, noise: gs}), q = [], vs = [], out = []; let h = 0.7, e = 0, n = 0, next = 0;
    for (let ms=0; ms<dur*1000; ms+=16){ const t = ms/1000, {v, w} = f(t), a = (f(t + 0.05).v - f(Math.max(0, t - 0.05)).v)/0.1, gone = away && t > away[0] && t < away[1]; h = wrap(h + w*D*0.016); e += Math.sin(h)*v*0.016; n += Math.cos(h)*v*0.016; vs.push(v); if (vs.length > 106) vs.shift();
      const o = ph(t, {hd: h + side, ch: h, down: down(t), rate: w*D, dip: 0, v, a}); if (o && !gone){ NAV.turn(ms, NAV.look(o.alpha, o.beta, o.gamma), NAV.up(o.beta, o.gamma)); if (aim) NAV.aim = aim; NAV.sense(ms, o.total, o.rot, o.beta, o.gamma); }
      if (ms >= next){ next += 1000; if (!dark(t)) q.push({t: ms, at: ms + 350 + rnd()*250, e: e + gs()*0.4, n: n + gs()*0.4, v: mute(t) ? null : Math.max(0, vs.reduce((x, y) => x + y, 0)/vs.length + gs()*0.1), c: v > 0.8 ? wrap(h + gs()*(10/Math.max(3, v))*D) : null}); }
      while (q.length && q[0].at <= ms && !gone){ const g = q.shift(); NAV.fix(g.t, ms, g.e, g.n, 5, g.v, g.c); }
      if (ms % 96 === 0 && t > 12 && !gone && NAV.ok()){ const p = NAV.at(ms), u = NAV.tilt(ms); out.push({t, dv: Math.abs(NAV.speed(ms) - v), e: p.e, n: p.n, off: u ? Math.abs(u.pitch - down(t))/D : 0}); } } return out; };
  const top = (A, k) => A.map(q => q[k]).sort((x, y) => x - y)[Math.floor(A.length*.95)];
  for (const s of [-1, 1]){ const v = top(sim(stop, 120, {side: s*Math.PI/2, aim: s*Math.PI/2}), 'dv'); ok(v < 0.5, `out of the ${s < 0 ? 'left' : 'right'} window: speed within ${v.toFixed(2)} m/s`); }
  { const A = sim(t => ({v: t < 50 ? 14 : t < 55 ? 14 - (t-50)*2.8 : t < 90 ? 0 : Math.min(14, (t-90)*2), w: 0}), 100, {dark: t => t > 40}).filter(q => q.t > 56 && q.t < 89), d = Math.hypot(A[A.length-1].e - A[0].e, A[A.length-1].n - A[0].n); ok(d < 30, `stopped in a tunnel for 33 s: seems to move ${d.toFixed(0)} m`); }
  { const v = top(sim(stop, 150, {mute: t => Math.floor(t) % 2 === 1}), 'dv'); ok(v < 0.5, `every other fix without a speed: speed within ${v.toFixed(2)} m/s`); }
  { const A = sim(t => ({v: t < 20 ? 12 : t < 24 ? 12 - (t-20)*3 : t < 70 ? 0 : Math.min(12, (t-70)*2), w: 0}), 90, {away: [30, 40], down: t => t < 35 ? 0.06 : 0.17}), w = Math.max(...A.filter(q => q.t > 60).map(q => q.off)), v = top(A.filter(q => q.t > 70), 'dv'); ok(w < 3 && v < 1.5, `standing, the phone moved by 6° in its holder while another app was in front: tilt within ${w.toFixed(1)}° 20 s later, speed on driving off within ${v.toFixed(1)} m/s`); } }
console.log(bad ? bad + ' FAILED' : 'nav: all passed'); process.exit(bad ? 1 : 0);

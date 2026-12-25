// How well the app finds out how the phone is held (CALIB.mount in calib.js), without any painted lane line: only from what runs along the road and from the
// motion sensors. Uses the lane model's kept answers on the made-up roads (looks.js), so it takes seconds.
//   node tests/live/aim.js [road ...]      V=1: the error every 20 m along the drive      SEEDS=9,4,2: other sensor noise and GPS errors
const fs = require('fs'), path = require('path'), {execFileSync} = require('child_process'), D = Math.PI/180;
const ROADS = ['res_day', 'day', 'night', 'hwy_day'], one = process.env.AIM_ONE;
if (!one){   // every road in a process of its own: a road is chosen once per process (track.js)
  const list = process.argv.slice(2); let bad = 0; for (const r of list.length ? list : ROADS){ if (!fs.existsSync(path.join(__dirname, '../../.wt/live', r, 'looks/looks.json'))){ console.log(`${r}: no kept looks (node tests/live/looks.js ${r})`); continue; }
    for (const s of (process.env.SEEDS || '9,4,2').split(',')){ let out; try { out = execFileSync(process.execPath, [__filename, r], {env: {...process.env, AIM_ONE: s, ROAD: r}, encoding: 'utf8'}); } catch(e){ out = (e.stdout || '') + 'FAILED\n'; bad++; } process.stdout.write(out); } }
  console.log(bad ? bad + ' FAILED' : 'all right'); process.exit(bad ? 1 : 0); }
const when = process.argv[2], T = require('./track.js'), PHONE = require('./phone.js'), NAV = require('../../nav.js'), CALIB = require('../../calib.js');
const dir = path.join(__dirname, '../../.wt/live', when, 'looks'), J = JSON.parse(fs.readFileSync(path.join(dir, 'looks.json'))), fm = fs.openSync(path.join(dir, 'maps.bin'), 'r'), cam = J.cam, len = J.mapsLen || 38400;
let seed = +one; const rnd = () => (seed = (seed*16807) % 2147483647)/2147483647, gs = () => Math.sqrt(-2*Math.log(rnd() + 1e-9))*Math.cos(6.283*rnd());
const phone = PHONE({roll: T.cam.roll, noise: gs}), level = CALIB.level(), M = CALIB.mount(), E = [], row = []; let fixes = [], next = 0, nextLook = 0.5, lean = null, last = null, s0 = null, first = null, nextRow = 0;
for (let ms = 0; ms < (T.dur - 0.2)*1000; ms += 16){ const t = ms/1000, p = T.pose(t), o = phone(t, {hd: p.hd, ch: p.h, down: p.down, rate: T.rate(t), dip: T.dip(t), v: p.v, a: p.a}); if (!o) continue;
  NAV.turn(ms, NAV.look(o.alpha, o.beta, o.gamma), NAV.up(o.beta, o.gamma)); NAV.sense(ms, o.total, o.rot, o.beta, o.gamma); const u = NAV.tilt(ms); if (u) lean = lean == null ? u.roll : lean + (u.roll - lean)*0.002;
  if (ms >= next){ next += 1000; fixes.push({t: ms, at: ms + 350 + rnd()*250, v: Math.max(0, p.v + gs()*0.1), c: p.v > 0.8 ? p.h + gs()*(10/Math.max(3, p.v))*D : null, e: p.e + gs(), n: p.n + gs()}); } while (fixes.length && fixes[0].at <= ms){ const g = fixes.shift(); NAV.fix(g.t, ms, g.e, g.n, 5, g.v, g.c); }
  if (t < nextLook) continue; nextLook += 1/6; const L = J.L[Math.floor(t*J.fps)]; if (!L) continue; const tE = L.t*1000, b = Buffer.alloc(len); fs.readSync(fm, b, 0, len, L.n*len);
  const tilt = NAV.tilt(tE), mv = last != null ? NAV.moved(last, tE) : null, ds = last == null ? 0 : NAV.speed((last + tE)/2)*(tE - last)/1000, s = T.car(L.t).s; last = tE; if (s0 == null) s0 = s;
  CALIB.see(level, M, new Uint8Array(b.buffer, b.byteOffset, len), L.crop, cam, lean ?? 0, null, {t: tE, tilt: tilt ? tilt.pitch : null, nod: process.env.NOD === '0' ? 0 : NAV.nod(tE), ds, dth: mv ? mv[0] : 0, straight: Math.abs(NAV.rate()) < 0.02 && NAV.speed(ms) > 3});
  const g = M.get(); if (!g) continue; const e = [(g.pitch - T.cam.down)/D, (g.yaw + T.cam.aim)/D, s - s0]; if (first == null) first = s - s0; E.push(e); if (s >= nextRow){ nextRow = s + 20; row.push(`${s.toFixed(0)}:${e[0].toFixed(2)}/${e[1].toFixed(2)}`); } }
const later = E.filter(e => e[2] > 200), at = (k, q) => { const a = later.map(e => Math.abs(e[k])).sort((x, y) => x - y); return a.length ? a[Math.min(a.length - 1, Math.floor(a.length*q))] : 9; }, ok = first != null && first < 130 && at(0, 0.5) < 0.3 && at(0, 0.9) < 0.5 && at(1, 0.5) < 0.6 && at(1, 0.9) < 1;
console.log(`${ok ? 'ok    ' : 'WRONG '} ${when.padEnd(8)} seed ${one}: first answer after ${first == null ? '-' : first.toFixed(0)} m; from 200 m on the tilt is ${at(0, 0.5).toFixed(2)} (9 of 10 within ${at(0, 0.9).toFixed(2)}) degrees off, the aim ${at(1, 0.5).toFixed(2)} (${at(1, 0.9).toFixed(2)})`);
if (process.env.V) console.log('   tilt/aim off at metre: ' + row.join('  '));
process.exit(ok ? 0 : 1);

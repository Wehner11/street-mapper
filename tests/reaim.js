// Signs seen before the app knows how far the phone points left or right (the first 50 to 100 m of a drive), and put right once it does (World.reaim).   node tests/reaim.js
const {makeIDB, page} = require('./page.js'), TH = require('../things.js'), fs = require('fs'), path = require('path'), D = Math.PI/180; let bad = 0; const ok = (c, m) => { console.log((c ? 'ok   ' : 'FAIL ') + m); if (!c) bad++; };
let seed = 7; const rnd = () => (seed = (seed*16807) % 2147483647)/2147483647, gs = () => Math.sqrt(-2*Math.log(rnd() + 1e-9))*Math.cos(6.283*rnd());
// the car drives north along x = 0; the sign stands 48 m on, 7.6 m to the right. The phone points `aim` to the right of the way the car goes: pose.yaw = -aim. A point the camera sees at the angle a lies at hd - yaw + a.
function drive(aim, steps, before){ const W = page(makeIDB()).World, S = {e: 7.6, n: 48, up: 2.4, w: 0.61}; let known = false;
  for (let i=0;i<steps.length;i++){ const n = steps[i][0], yaw = steps[i][1], de = S.e, dn = S.n - n, d = Math.hypot(de, dn), a = Math.atan2(de, dn) - aim + gs()*0.1*D, look = TH.look({e: 0, n, ch: 1.32, az: -yaw + a, te: (S.up - 1.32)/d + gs()*0.1*D, aw: S.w/d, px: S.w/d*1478}); if (steps[i][2]) look.y = yaw;
    W.sightAll([{o: 'sign', look, hd: Math.PI, px: look.px, ev: 1, cat: 'regulatory'}], 's' + i, {e: 0, n, ch: 1.32}); if (steps[i][3] != null) W.reaim(steps[i][3], steps[i][4]); }
  if (before) before(W); const o = W.objs[0]; return {off: Math.hypot(o.e - S.e, o.n - S.n), W, ob: o, n: W.objs.length}; }
const aim = 2*D, wrong = [2, 8, 14, 20, 26, 32].map(n => [n, 0, true]);
const A = drive(aim, wrong), B = drive(aim, wrong, W => W.reaim(-aim, true)), C = drive(aim, [[2, 0, true], [8, 0, true], [14, 0, true, -1.1*D, false], [20, -1.1*D, true], [26, -1.1*D, true, -aim, true], [32, -aim, false]]);
console.log(`aim 2 degrees off: the sign ${A.off.toFixed(1)} m off; put right afterwards ${B.off.toFixed(1)} m; put right step by step ${C.off.toFixed(1)} m`);
ok(B.off < 1.2 && B.off < A.off*0.5, 'the sign stands where it is once the aim is known'); ok(C.off < 1.2, '... also when the aim gets better in steps'); ok(B.n === 1 && C.n === 1, 'and it is still one sign');
ok(B.ob.rays.every(r => r.y == null) && C.ob.rays.every(r => r.y == null), 'no look is turned a second time'); { const e = B.ob.e; B.W.reaim(0.1, true); ok(B.ob.e === e, 'later news about the aim changes nothing any more'); }
// the same sign of the aim as in vision.js (its geometry, taken out of the file: the rest of it needs a browser)
{ const src = fs.readFileSync(path.join(__dirname, '../vision.js'), 'utf8'), a = src.indexOf('function ray('), b = src.indexOf('// Image row of the horizon', a), V = {}; new Function('V', 'undistN', src.slice(a, b))(V, (x, y) => [x, y]);
  const cam = {vw: 1080, vh: 1920, f: 1478, k1: 0}, at = yaw => { const g = V.atDistance(700, 900, 1, cam, {h: 1.3, pitch: 0.05, roll: 0, yaw}); return Math.atan2(g.right, g.fwd); }; ok(a > 0 && Math.abs(at(-aim) - at(0) - aim) < 1e-6, 'it is the same turn as in vision.js'); }
console.log(bad ? bad + ' FAILED' : 'reaim: all right'); process.exit(bad ? 1 : 0);

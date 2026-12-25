// Tests feet.js without a page: poles, boxes and trees along a made-up street over a hill, seen in coarse pictures from a car whose tilt is known only later.
//   node tests/feet.js
const {makeIDB, page} = require('./page.js'), FEET = require('../feet.js'), CURBS = require('../curbs.js'), THINGS = require('../things.js'), V = require('./node_vision.js')();
let bad = 0; const ok = (what, yes, more) => { console.log((yes ? 'ok      ' : 'FAILED  ') + what + (more ? '   (' + more + ')' : '')); if (!yes) bad++; };
const cam = {vw: 1080, vh: 1920, f: 1478}, H = 1.32, TILT = 0.07, hill = y => 2.2*(1 - Math.cos(y/45)), slope = y => 2.2/45*Math.sin(y/45);
const REAL = [['pole', 7.4, 40, 0.3, 7], ['box', 8.2, 62, 0.9, 1.2], ['pole', -7.4, 84, 0.3, 7], ['tree', 8.6, 105, 4.5, 6], ['pole', 7.4, 128, 0.3, 7], ['box', 8.2, 150, 0.9, 1.2], ['pole', -7.4, 172, 0.3, 7], ['pole', 7.4, 196, 0.3, 7], ['box', 8.4, 220, 0.9, 1.2]].map(([o, x, y, w, h]) => ({o, x, y, w, h}));
// a drive up north at x = 1.7 with 9 m/s, a scene look every 2.25 m; flat: every look goes onto the map at once and the road counts as level
function drive(len, {flat = false, hold = true, seed = 3, blind = () => false} = {}){ let q = seed; const rnd = () => (q = (q*16807) % 2147483647)/2147483647, W = page(makeIDB()).World, C = CURBS.make(), log = []; let most = 0, shown = 0;
  const F = FEET.make((z, h) => { const pose = h && h.pose ? h.pose : z.pose, L = []; shown++; for (const k of z.items){ let l = FEET.look(k, z.base, pose, cam, V, THINGS, !!h); if (l && h) l = FEET.level(l, h.rise, z.base.hd); if (l && FEET.stands(l, z.base.hd)) L.push({o: k.o, look: l, px: k.px, ev: 1}); if (l) log.push({r: k.r, far: l.far, d: k.d}); } W.sightAll(L, z.shot, {e: z.base.e, n: z.base.n, ch: H}, null, true); });
  C.need = () => F.since; const then = t => { const h = C.hill(t); if (h) h.pose = {pitch: TILT + h.tilt, yaw: 0, roll: 0, h: H}; return h; };
  for (let y=0, i=0;y<=len;y+=0.75, i++){ const t = i*0.75/9*1000 + 1000, th = TILT - Math.atan(slope(y)); C.look(t, i ? 0.75 : 0, 0, th, null, cam, 0, null, 0);
    if (i % 3 === 0){ const items = [], cell = 7.5, z0 = hill(y) + H, row = (d, z) => { const a = Math.atan2(z - z0, d) + th; return cam.vh/2 - Math.tan(a)*cam.f; };   /* (the tilt against gravity: th = the phone's in the car less the slope it stands on) */
      for (const r of REAL){ const d = r.y - y, x = r.x - 1.7, D = Math.hypot(d, x); if (d < 5 || D > 55 || rnd() < 0.25) continue; const u = cam.vw/2 + cam.f*x/d; if (u < 20 || u > cam.vw - 20) continue; const v = Math.ceil(row(d, hill(r.y))/cell + rnd() - 0.5)*cell, top = Math.floor(row(d, hill(r.y) + r.h)/cell)*cell, w = Math.max(cell, Math.round(r.w*cam.f/d/cell)*cell);
        items.push({o: r.o === 'tree' ? 'tree' : 'pole', u, v, w, top: top < 0 ? null : top, q: 0.6*cell/cam.f, sa: r.o === 'tree' ? 0.6 : 0.8, px: w, ev: 1, r, d: D}); }
      F.add({items, shot: 'g' + i, cam, pose: {pitch: TILT, yaw: 0, roll: 0, h: H}, base: {e: 1.7, n: y, hd: 0}, t, hold: hold && !flat, blind: blind(y)}); }
    if (!flat) F.later(then, false, 50); most = Math.max(most, F.waiting); if (i % 30 === 0) W.consolidate(); }
  F.later(flat ? null : then, true); W.consolidate(true); const objs = W.real().filter(o => /pole|box|tree|shrub/.test(o.o)), got = REAL.map(r => { let b = null; for (const o of objs){ const d = Math.hypot(o.e - r.x, o.n - r.y); if (d < 3 && (!b || d < b[0])) b = [d, o]; } return b; });
  return {got, n: got.filter(Boolean).length, off: got.filter(Boolean).map(b => b[0]), extra: objs.filter(o => !got.some(b => b && b[1] === o)).length, most, log, F, shown}; }
const med = a => a.slice().sort((x, y) => x - y)[a.length >> 1];

const flatlook = {e: 0, n: 0, ch: H, az: 0, te: -H/20, far: 20, tt: 5/20};
{ const l = FEET.level(flatlook, () => 0, 0); ok('on a level road a look stays what it was', Math.abs(l.far - 20) < 1e-6 && Math.abs(l.te - flatlook.te) < 1e-9); }
{ const up = d => 0.03*d, look = {...flatlook, te: (-H + up(30))/30, far: 999, tt: (up(30) + 6 - H)/30}, l = FEET.level(look, up, 0); ok('uphill: a foot 30 m away is found 30 m away, and its height too', l && Math.abs(l.far - 30) < 0.05 && Math.abs(l.tt*l.far + H - 6) < 0.05, l && `${l.far.toFixed(2)} m, ${(l.tt*l.far + H).toFixed(2)} m high`); }
{ const down = d => -0.03*d, look = {...flatlook, te: (-H + down(18))/18}, l = FEET.level(look, down, 0); ok('downhill as well', l && Math.abs(l.far - 18) < 0.05, l && l.far.toFixed(2) + ' m'); }
ok('a look that never meets the road is dropped', FEET.level({...flatlook, te: 0.2, far: 1e3}, () => 0, 0) === null);
ok('nothing stands on the hood or in the own lane just ahead', !FEET.stands({az: 0, far: 3}, 0) && !FEET.stands({az: 0.05, far: 10}, 0) && FEET.stands({az: 0.3, far: 10}, 0) && FEET.stands({az: 0, far: 30}, 0));

const L = drive(320), N = drive(320, {flat: true}), say = D => `${D.n} of ${REAL.length}, ${D.off.length ? med(D.off).toFixed(2) + ' m off, worst ' + Math.max(...D.off).toFixed(2) : '-'}, ${D.extra} too many`;
ok('over a hill everything lands where it stands', L.n >= REAL.length - 1 && med(L.off) < 0.6 && L.extra <= 1, say(L)); ok('taken as level it does not (or this test shows nothing)', N.n < L.n || med(N.off) > med(L.off)*2 || N.extra > L.extra + 1, say(N));
const e = D => med(D.log.map(k => Math.abs(k.far - k.d)/k.d)); ok('each look by itself: the distance', e(L) < 0.1 && e(N) > e(L)*2, `${(e(L)*100).toFixed(1)}% off, taken as level ${(e(N)*100).toFixed(1)}%`);
ok('nothing waits once the drive is over; only what the car has not passed yet waits', L.F.waiting === 0 && L.F.since === null && L.most < 40, 'at most ' + L.most);
{ let n = 0; const F = FEET.make(() => n++), z = {items: [], cam, pose: {}, base: {e: 0, n: 0, hd: 0}, t: 0, hold: true}; F.add(z); F.add({...z, t: 100}); ok('standing still: one look from a place waits, not hundreds', F.waiting === 1 && n === 0); F.add({...z, t: 200, base: {e: 0, n: 5, hd: 0}, blind: true}); F.later(() => false, true); ok('at the end without knowing the road: what was seen counts as level, what was seen blind is dropped', n === 1 && F.waiting === 0); }
{ let n = 0; const F = FEET.make(() => n++); for (let i=0;i<400;i++) F.add({items: [], cam, pose: {}, base: {e: 0, n: i, hd: 0}, t: i, hold: true}); ok('it never keeps more than 160 looks', F.waiting === 160 && n === 240); }
// how a patch of the scene AI's answer becomes something to look at
{ const w = 40, h = 60, C = name => +Object.keys(V.CLASSES).find(i => V.CLASSES[i].o === name), lab = new Uint8Array(w*h).fill(10), put = (x0, x1, y0, y1, c) => { for (let y=y0;y<=y1;y++) for (let x=x0;x<=x1;x++) lab[y*w+x] = c; }, tree = C('tree'), pole = C('pole'), one = o => V.blobs(lab, w, h).filter(b => b.o === o)[0], r = {lab, W: w, H: h};
  put(10, 20, 5, 19, tree); put(14, 15, 20, 45, pole); let b = one('pole'), k = b && FEET.item(b, 10, 10, cam, 1, r, V); ok('something slender that ends in leaves is a trunk', k && k.o === 'tree', k && k.o);
  lab.fill(10); put(14, 15, 20, 45, pole); b = one('pole'); k = b && FEET.item(b, 10, 10, cam, 1, r, V); ok('something slender under the sky is a pole, its top is known', k && k.o === 'pole' && k.top === 200, k && k.o + ' ' + k.top);
  k = b && FEET.item(b, 10, 10, cam, 1, {...r, y0: 20, y1: 60}, V); ok('cut off by the edge of the rows looked at: how high it is stays open', k && k.o === 'pole' && k.top === null, k && String(k.top)); }
console.log(bad ? bad + ' FAILED' : 'all passed'); process.exit(bad ? 1 : 0);

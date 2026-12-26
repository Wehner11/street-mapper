// The motion sensors of a busy page. Safari takes a reading sixty times a second and sends each one to the page; while the page is busy (an AI's answer, a big drawing) they wait in line and then all come at once.
// Other browsers leave out what came meanwhile. Either way the app has to know how the camera was held at every moment in between. No browser.
//   node tests/burst.js [seconds of the drive]
const path = require('path'), ROOT = process.env.ROOT ? path.resolve(process.env.ROOT) : path.resolve(__dirname, '..'); process.env.ROAD = process.env.ROAD || 'day';
const T = require('./live/track.js'), PHONE = require('./live/phone.js'), D = Math.PI/180; let bad = 0; const ok = (c, t) => { console.log(`${c ? 'ok    ' : 'FAILED'} ${t}`); if (!c) bad++; };
function drive(how, {secs = 40, seed = 5} = {}){ delete require.cache[require.resolve(path.join(ROOT, 'nav.js'))]; const NAV = require(path.join(ROOT, 'nav.js')); NAV.reset(); NAV.lag = 0;
  let sd = seed; const rnd = () => (sd = (sd*16807) % 2147483647)/2147483647, gs = () => Math.sqrt(-2*Math.log(rnd() + 1e-9))*Math.cos(6.283*rnd()), ph = PHONE({roll: T.cam.roll, lean: 15, noise: gs}), GP = T.gps('iphone');
  // when the page is busy: mostly a moment, now and then a sixth of a second
  const busy = []; for (let t=500; t<secs*1000;){ const n = rnd() < 0.25 ? 110 + rnd()*90 : 20 + rnd()*50; busy.push([t, t + n]); t += n + 60 + rnd()*260; }
  const free = t => { for (const [a, b] of busy) if (t >= a && t < b) return b; return t; }, E = [], at = [], G = []; let k = 0;
  // everything that reaches the page, in the order it does: [arrival, what]
  for (let ms=0; ms<secs*1000; ms+=1000/60){ const p = T.pose(ms/1000), o = ph(ms/1000, {hd: p.hd, ch: p.h, down: p.down, rate: T.rate(ms/1000), dip: T.dip(ms/1000), v: p.v, a: p.a}); if (!o) continue; const a = how === 'ideal' ? ms : free(ms); if (how === 'left out' && a > ms && free(ms + 1000/60) === a) continue; G.push([a + (how === 'ideal' ? 0 : 0.3 + rnd()*0.8), 0, o, ms]); }
  let ln = 0; for (const g of G){ if (g[0] < ln + 0.05) g[0] = ln + 0.05; ln = g[0]; }   // (one after the other)
  for (let s=0; s<secs; s++){ const f = GP(s, gs); G.push([free(s*1000 + 400), 1, f, s*1000]); } for (let ms=8000; ms<secs*1000 - 400; ms+=137) G.push([free(ms + 160), 2, ms]); G.sort((a, b) => a[0] - b[0]);
  for (const [t, w, o, t0] of G){ if (w === 0){ NAV.sense(t, o.total, o.rot, o.beta, o.gamma); NAV.turn(t + 0.02, NAV.look(o.alpha, o.beta, o.gamma), NAV.up(o.beta, o.gamma)); } else if (w === 1) NAV.fix(t0, t, o.e, o.n, 4.7, o.v, o.c); else { const q = NAV.tilt(o), P = T.pose(o/1000); if (!q || P.v < 2) continue; at.push(o); E.push([(q.pitch - P.down)/D, NAV.heading(o) - P.hd]); } }
  const mid = a => a.slice().sort((x, y) => x - y)[a.length >> 1], m = mid(E.map(e => e[0])), off = E.map(e => Math.abs(e[0] - m)).sort((a, b) => a - b); // quick errors: from one look to the next but three (what tears the road photo)
  const st = []; for (let i=3;i<E.length;i++) st.push(Math.abs(E[i][0] - E[i-3][0])); st.sort((a, b) => a - b); return {off: off[off.length>>1], off90: off[Math.floor(off.length*0.9)], st: st[st.length>>1], st90: st[Math.floor(st.length*0.9)], n: E.length}; }
const secs = +process.argv[2] || 40, say = r => `${r.off.toFixed(3)}° off half the time, ${r.off90.toFixed(3)}° one time in ten; from one look to another 0.4 s later ${r.st.toFixed(3)}° / ${r.st90.toFixed(3)}°`;
const A = drive('ideal', {secs}), B = drive('left out', {secs}), C = drive('in line', {secs});
ok(A.off90 < 0.2, `a page that is never busy:           ${say(A)}`); ok(B.st90 < 0.25, `busy, readings meanwhile left out:   ${say(B)}`); ok(C.st90 < A.st90 + 0.03, `busy, readings wait in line (Safari): ${say(C)}`);
console.log(bad ? `burst: ${bad} FAILED` : 'burst: all passed'); process.exit(bad ? 1 : 0);

// The camera's height becomes known during a drive. Lines measured before that, with a wrong height, must end up where they really are after the clean-up; and the height learned on one drive starts off the next.
//   node tests/height.js
const fs = require('fs'), path = require('path'), worker = require('./worker'); let bad = 0; const ok = (c, t) => { console.log((c ? 'ok   ' : 'FAIL ') + t); if (!c) bad++; };
const X = [-5.4, -1.8, 1.8, 9], TRUE = 1.42;   // the lines' places (the last one a curb), the true height
async function drive(tell){
  const W = worker(); await W.send({type: 'reset', key: 'car', source: 'live'}); const v = 13, dt = 0.1;
  for (let t=0, i=0;t<30;t+=dt, i++){ const s = v*t, h = t < 12 ? 1.25 + 0.002*i*0.3 : TRUE, k = h/TRUE, L = X.map((x, j) => ({a: x*k, b: 0, c: 0, f0: 5*k, f1: 32*k, n: 20, now: 1, id: j + 1, y: j === 1 ? 1 : 0, d: 0, k: j === 3 ? 1 : 0, paint: [[5*k, 32*k]]}));
    await W.send({type: 'frame', t, h: tell ? h : null, pose: {e: 0, n: s, hd: 0, s}, odo: {ds: i ? v*dt : 0, th: 0, dx: 0}, lines: L}); }
  const r = await W.ask({type: 'improve', old: [], key: 'car', oncoming: []}); let worst = 0, n = 0; for (const L of r.lines || []) for (let i=0;i<L.pts.length;i+=2) if (L.pts[i+1] < 140){ worst = Math.max(worst, Math.min(...X.map(x => Math.abs(x - L.pts[i])))); n++; } return {worst, n, stats: r.stats}; }
(async () => {
  const a = await drive(false), b = await drive(true); console.log(`     without the heights: up to ${(a.worst*100).toFixed(0)} cm off in the first 140 m`);
  ok(b.n > 300 && b.worst < 0.08, `with them: up to ${(b.worst*100).toFixed(0)} cm off (${b.stats.rescaled} looks put right, height ${b.stats.camH})`);
  // the tracker takes last drive's height until the dashes tell, but not in another car
  const box = {}; new Function('window', 'self', 'performance', fs.readFileSync(path.join(__dirname, '..', 'road.js'), 'utf8') + '\nwindow.ROAD = typeof ROAD !== "undefined" ? ROAD : window.ROAD;')(box, box, performance); const p = {h: 1.3, pitch: 0.05, roll: 0, yaw: 0};
  const R = box.ROAD.make(); R.metric = true; R.first = 1.42; ok(R.better(p).h === 1.42, 'the last drive\'s height is used at the start'); ok(R.better({...p, h: 1.5}).h === 1.42, 'and kept while the lanes look a little wider or narrower');
  ok(R.better({...p, h: 2.3}).h === 2.3 && R.better(p).h === 1.3, 'in a truck it is dropped for good');
  console.log(bad ? bad + ' FAILED' : 'height: all passed'); process.exit(bad ? 1 : 0); })().catch(e => { console.error(e); process.exit(1); });

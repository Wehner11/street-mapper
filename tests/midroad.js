// No sidewalk in the middle of the road: the scene AI sometimes takes the lanes of the other direction for a sidewalk and the middle line for its curb. The lane lines beyond it say the road goes on. No browser.
//   node tests/midroad.js
const {makeIDB, page} = require('./page.js'); let bad = 0; const ok = (c, t) => { console.log(`${c ? 'ok    ' : 'FAILED'} ${t}`); if (!c) bad++; };
const line = (x, o = {}) => { const pts = []; for (let n=0;n<=300;n+=2) pts.push(x, n); return {pts, ev: 40, conf: 0.9, ...o}; };
// the car drives to the north at x = 0. walls of [edge, begin, end, distance] for each side, one row a metre
const run = (lines, left, right) => { const W = page(makeIDB()).World; W.origin = {lat: 39.5, lon: -104.9, mN: 111000, mE: 86000}; W.freezeLines(); for (let n=0;n<300;n+=2) W.addPath(0, n, null); W.setImprovedLines(lines, []); W.walkSeen = []; const eight = q => { const o = []; if (q) for (let k=0;k<8;k++) o.push(q[0], q[1], q[2], 8 + k); return o; };
  for (let n=0;n<300;n++) W.walkSeen.push({z: n, e: 0, n, hd: 0, l: eight(left), r: eight(right)}); W.findSidewalks(); return W.sidewalks.map(w => { const X = w.pts.filter((_, i) => i % 2 === 0).sort((a, b) => a - b); return [Math.round(Math.abs(w.pts[w.pts.length-1] - w.pts[1])), +X[X.length>>1].toFixed(1)]; }); };
const say = R => R.length ? R.map(r => `${r[0]} m at x ${r[1]}`).join(', ') : 'none';
const town = [line(-1.8, {double: 'solid', yellow: true}), line(-5.4, {dashed: true}), line(-9), line(1.8, {dashed: true}), line(5.4)];
{ const R = run(town, [1.9, 0.2, 1.7], [6.9, 1.6, 3.1]); ok(R.length === 1 && R[0][1] > 8 && R[0][1] < 10 && R[0][0] > 280, `the middle line taken for a curb, a real sidewalk on the right: ${say(R)}`); }
{ const R = run(town, [10.6, 1.6, 3.1], [6.9, 1.6, 3.1]); ok(R.length === 2 && R.some(r => r[1] < -12 && r[1] > -13.6), `real sidewalks on both sides, behind the outer lines: ${say(R)}`); }
{ const R = run([line(-1.8, {double: 'solid', yellow: true}), line(5.4)], [5.4, 1.6, 3.1], [6.9, 1.6, 3.1]); ok(R.length === 2 && R.some(r => r[1] < -7 && r[1] > -8.6), `one lane each way: ${say(R)}`); }
{ const R = run([line(1.8), line(16, {dashed: true})], null, [3, 1.6, 3.1]); ok(R.length === 1 && R[0][1] > 4.5 && R[0][1] < 6, `another road runs beside this one, 14 m away: ${say(R)}`); }
{ const R = run([], [5, 1.6, 3.1], [5, 1.6, 3.1]); ok(R.length === 2, `a street without paint: ${say(R)}`); }
console.log(bad ? `midroad: ${bad} FAILED` : 'midroad: all passed'); process.exit(bad ? 1 : 0);

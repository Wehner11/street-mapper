// The way driven, as app.js notes it (every 2 m, from the place of the last picture and the motion sensors), must be the same however long a look of the lane model takes. On a road
// with 3 signalled junctions and a sidewalk on the right only: how much of the way is noted, and what does the search beside the road find?   node tests/way.js
const fs = require('fs'), path = require('path'), {makeIDB, page, marks} = require('./page.js'), {say, done} = marks();
const src = fs.readFileSync(path.join(__dirname, '../app.js'), 'utf8').match(/^function wayOn\(now\)\{[\s\S]*?\n(?=function predict)/m)[0]; let clock = 1.7e12; const T0 = clock; class D extends Date { static now(){ return clock; } }
function run(v, look, secs = 120){
  clock = T0; const W = page(makeIDB(), undefined, {Date: D}).World; W.origin = {lat: 39.5, lon: -104.9}; W.freezeLines(); const LEN = v*secs, S = {running: true, wayT: null}, Post = {on: true, pose: {t: null, e: 0, n: 0}};
  const NAV = {at: t => ({e: 1.8 + 0.8*Math.sin(t/7000), n: v*t/1000 + 1.5*Math.sin(t/9000), hd: 0})};   // the sensors alone wander a little; the lines hold the place at each picture
  const wayOn = new Function('S', 'driving', 'set', 'Post', 'NAV', 'W', 'Date', src + '\nreturn wayOn;')(S, () => true, {mode: 'car'}, Post, NAV, W, D), looks = []; let t = 500; while (t < secs*1000){ looks.push([t, t + look]); t += look + Math.max(15, look*0.2); }
  let k = 0; for (let now=0;now<secs*1000;now+=33){ clock = T0 + now; while (k < looks.length && looks[k][1] <= now){ const at = looks[k++][0]; Post.pose = {t: at/1000, e: 1.8, n: v*at/1000}; } wayOn(now); }
  let len = 0, back = 0; for (let i=1;i<W.path.length;i++){ const d = W.path[i][1] - W.path[i-1][1]; len += Math.hypot(W.path[i][0] - W.path[i-1][0], d); if (d < 0) back++; }
  const J = [LEN*0.25, LEN*0.5, LEN*0.75], at = s => J.some(j => Math.abs(s - j) < 9), lines = [], line = (id, x, a, b, o) => { const pts = []; for (let s=a;s<=b;s++) pts.push(x, s); const n = pts.length/2; lines.push({id: id + a, pts, paint: Array(n).fill(1), inf: Array(n).fill(0), ev: 50, ...o}); };
  let a = 0; for (const j of [...J, LEN + 12]){ for (const [id, x, o] of [['y', 0, {yellow: true}], ['w', 3.6, {}], ['c', 7, {curb: true}], ['l', -3.6, {}]]) line(id, x, Math.round(a), Math.round(j - 12), o); a = j + 12; } W.setImprovedLines(lines);
  for (let s=0;s<LEN;s+=0.5){ const cross = at(s); for (let x=cross ? -40 : -14;x<=(cross ? 40 : 14);x+=0.5) W.voteGround(x, s, cross || Math.abs(x) < 7 ? 'road' : x > 8.5 && x < 10.5 ? 'sidewalk' : 'grass', 3); }
  for (const j of J) for (const [x, hd] of [[-3, Math.PI], [3, Math.PI], [5, Math.PI]]) W.objs.push({id: W.nextId++, o: 'tlight', e: x, n: j + 10, hd, up: 5.5, c: 99, sure: true, info: {mount: 'mast arm'}});
  const X = W.findIntersections(), S1 = W.findSidewalks(), hit = J.filter(j => X.some(x => Math.abs(x.n - j) < 15)).length, sum = f => S1.filter(f).reduce((q, s) => q + s.len, 0), right = sum(s => s.pts[0] > 0), left = sum(s => s.pts[0] < 0);
  say(`${v} m/s, looks of ${look} ms`, Math.abs(len/LEN - 1) < 0.03 && !back && hit === 3 && X.length === 3 && right > (LEN - 54)*0.85 && !left, `${(LEN/1000).toFixed(2)} km driven, ${(len/1000).toFixed(2)} noted (${back} steps back), junctions ${hit} of 3 (${X.length} on the map), sidewalk ${right} of ${Math.round(LEN - 54)} m, ${left} m where there is none`); }
for (const v of [13, 25]) for (const look of [150, 400, 500, 700, 900, 1100, 2500]) run(v, look);
done();

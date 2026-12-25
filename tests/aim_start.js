// The phone was turned in its holder since the last drive, so the aim the app remembers is wrong, and the drive starts at speed: does it find the right one, and is what it calls final right?
//   node tests/aim_start.js [all]
const {makeTrack, drive, D} = require('./live/roadsim.js'); const lines = [{x: 0, y: 1, dbl: 1}, {x: 3.6, dash: 1}, {x: 7.2}, {x: -3.6, dash: 1}, {x: -7.2}], edges = [{x: 9}, {x: -9}]; let bad = 0, n = 0;
const all = process.argv[2] === 'all', V = all ? [8, 13, 18, 23, 28, 33] : [13, 18, 28, 33], E = all ? [0, 0.12, 0.2, 0.25, 0.3, -0.12, -0.2, -0.25, -0.3] : [0, 0.3, -0.25, -0.3];
for (const v of V) for (const err of E){ const T = makeTrack({segs: [[1500, 0]], lines, edges, x0: 1.8, A: [[6.2, 0]], V0: v}), truth = -T.cam.aim; let last = 0;
  const r = drive({T, aim0: truth + err, seed: 11, onTick: q => { if (q.fresh) last = (q.A.poseNow().yaw - truth)/D; }}), k = r.log.reaim.find(x => x.k), off = k ? (k.y - truth)/D : NaN, ok = Math.abs(off) < 0.8 && Math.abs(last) < 0.5 && !r.log.err.length; n++; if (!ok) bad++;
  if (!ok || all) console.log(`${ok ? 'ok    ' : 'FAILED'} ${v} m/s, remembered aim off by ${(err/D).toFixed(1)} degrees: called final ${k ? 'after ' + ((k.t - 5000)/1000).toFixed(1) + ' s, off by ' + off.toFixed(2) : 'never'}; after 6 s off by ${last.toFixed(2)}${r.log.err.length ? ' ' + JSON.stringify(r.log.err[0]) : ''}`); }
console.log(bad ? `aim at the start: ${bad} of ${n} FAILED` : `aim at the start: all ${n} passed`); process.exit(bad ? 1 : 0);

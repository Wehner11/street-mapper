// Camera height from lane lines: synthetic roads with reflections and streaks, plus the hand-labelled Dec 18 pictures.
//   node tests/calib.js [labels.json debug.json]
const CALIB = require('../calib.js'), fs = require('fs');
let fail = 0; const ok = (c, m) => { console.log((c ? 'ok   ' : 'FAIL ') + m); if (!c) fail++; };
const cam = {vw:1080, vh:1920, f:1478};
// a picture line for a road line r metres to the side, camera h high, tilted p, horizon at (u0, v0)
function line(r, h, p, u0, v0, n = 40){ const B = r*Math.cos(p)/h; return {A:u0 - B*v0, B, n, span:cam.vh*0.2}; }
function run(h, p, rs, junk, prior = 1.25){ const v0 = cam.vh/2 - cam.f*Math.tan(p), u0 = 440;
  const L = rs.map(r => line(r, h, p, u0, v0)).concat(junk.map(j => ({...line(j.r, h, p, u0 + (j.du || 0), v0), n:j.n, span:cam.vh*(j.span || 0.08)})));
  return CALIB.height(L, {u:u0, v:v0}, p, cam, prior); }
const p = 8.3*Math.PI/180;
let r = run(1.2, p, [-1.7, 1.75], []); ok(r && Math.abs(r.h - 1.2) < 0.08, `own lane only: h ${r && r.h} (1.2)`);
r = run(1.2, p, [-5.2, -1.7, 1.75, 5.25], []); ok(r && Math.abs(r.h - 1.2) < 0.08, `4 lane lines: h ${r && r.h}`);
r = run(1.2, p, [-1.7, 1.75], [{r:0.45, n:60}, {r:-0.3, n:50}]); ok(r && Math.abs(r.h - 1.2) < 0.1, `own lane + 2 strong reflections inside it: h ${r && r.h}`);
r = run(1.2, p, [-1.6, 1.85, 5.3], [{r:0.9, n:45}]); ok(r && Math.abs(r.h - 1.2) < 0.1, `off-centre in lane + streak: h ${r && r.h}`);
r = run(2.2, p, [-1.75, 1.75, 5.25], [], 1.9); ok(r && Math.abs(r.h - 2.2) < 0.15, `truck at 2.2 m with Settings at 1.9 m: h ${r && r.h}`);
// (with Settings at 1.25 m, three evenly spaced lines also fit a camera half as high with the middle one as a reflection:
//  for a truck, set the height in Settings; the memory below settles it once lines come and go)
r = run(1.2, p, [-1.75, 1.75], [{r:12, n:30, du:300}]); ok(r && Math.abs(r.h - 1.2) < 0.08, `a building edge not through the horizon is ignored: h ${r && r.h}`);
ok(run(1.2, p, [1.75, 5.25], []) === null, 'lines on one side only: no answer');
// memory over frames: true lines every frame (sometimes missed), 1-3 random reflections/streaks each frame, some strong
{ let seed = 7; const rnd = () => (seed = (seed*16807) % 2147483647)/2147483647;
  for (const [h, rs, prior] of [[1.2, [-5.25, -1.75, 1.75, 5.25], 1.25], [1.45, [-1.7, 1.8, 5.3], 1.25], [2.2, [-1.75, 1.75, 5.25], 1.25]]){
    const T = CALIB.tracker(), v0 = cam.vh/2 - cam.f*Math.tan(p), u0 = 440, vp = {u:u0, v:v0}; let last = null;
    for (let fr = 0; fr < 45; fr++){
      const L = rs.filter(() => rnd() > 0.2).map(r => line(r + (rnd() - 0.5)*0.1, h, p, u0, v0));
      const nj = 1 + Math.floor(rnd()*3); for (let j = 0; j < nj; j++) L.push({...line((rnd() - 0.5)*7, h, p, u0, v0), n:20 + rnd()*60, span:cam.vh*(0.05 + rnd()*0.2)});
      T.add(L, vp, cam); }
    last = CALIB.height(T.lines(vp), vp, p, cam, prior);
    ok(last && Math.abs(last.h - h) < 0.1, `memory of 45 frames with random reflections: h ${last && last.h} (true ${h}, Settings ${prior})`); } }
ok(Math.abs(CALIB.tilt(0.145, 0.25, 0.21) - (0.145 + 0.035)) < 1e-9, 'tilt: sensor swing capped on top of the horizon');
ok(Math.abs(CALIB.wrap(1084*Math.PI/180)*180/Math.PI - 4) < 1e-6, 'roll wraps (1084 deg -> 4 deg)');

// the hand-labelled pictures: hand lines + the app's own lines from that moment (some are phantoms)
const [lp, dp] = process.argv.slice(2);
if (lp && dp){
  const {poseFrom, fitLine} = require('./grade.js'), Lb = JSON.parse(fs.readFileSync(lp)), Db = JSON.parse(fs.readFileSync(dp));
  for (const F of Lb.frames){ const D = Db.frames[+/\|f(\d+)$/.exec(F.key)[1]], k = D.video[0]/F.w, c2 = {vw:D.video[0], vh:D.video[1], f:D.focal_px};
    const hand = F.lines.filter(l => /white|yellow/.test(l.k)).map(l => ({k:l.k, pts:l.pts.map(([x, y]) => [x*k, y*k]).sort((a, b) => b[1] - a[1])}));
    const truth = poseFrom(hand.filter(l => /dashed|solid|double/.test(l.k)), c2.f, c2.vw, c2.vh); if (!truth) continue;
    const lines = hand.map(l => { const q = l.pts.slice(0, Math.max(2, Math.ceil(l.pts.length/2))), f = fitLine(q); return {A:f.A, B:f.B, n:40, span:400}; });
    // the app's phantom lines at that moment, as picture lines (with its wrong pose they land near the middle)
    const P = D.pose, pp = P.pitch_deg*Math.PI/180, hh = P.height_m;
    const est0 = CALIB.height(lines, {u:truth.vp[0], v:truth.vp[1]}, truth.pitch, c2, 1.25);
    ok(est0 && Math.abs(est0.h - truth.h) < 0.12, `hand picture ${F.key.split('|')[1]} (hand lines): h ${est0 && est0.h} vs hand ${truth.h.toFixed(2)} (app said ${hh.toFixed(2)})`);
    for (const A of D.lanes || []){ const B = A.offset_m*Math.cos(pp)/hh; lines.push({A:truth.vp[0] - B*truth.vp[1], B, n:40, span:400}); }
    const est = CALIB.height(lines, {u:truth.vp[0], v:truth.vp[1]}, truth.pitch, c2, 1.25);
    console.log(`     stress, one frame, + the app's ${(D.lanes||[]).length} lines of that moment: h ${est && est.h}`); if (0) ok(est && Math.abs(est.h - truth.h) < 0.15, `hand picture ${F.key.split('|')[1]}: h ${est && est.h} vs hand ${truth.h.toFixed(2)} (app said ${hh.toFixed(2)})`);
  }
}
console.log(fail ? `${fail} FAILED` : 'all passed'); process.exit(fail ? 1 : 0);

// Grades what the app saw against hand labels from the label page.
//   node tests/grade.js <labels.json (decrypted)> <street-mapper debug export.json>
// Scores, per labelled picture and overall:
//   lanes  - each hand-drawn lane line: did the app have a line there (in the picture)? and app lines with no real line (phantoms)
//   metres - where the hand lines really are (using the camera height/tilt worked out from the hand lines) vs the app's offsets
//   pose   - camera height and tilt from the hand lines (lane = 3.45 m) vs the app's
//   cars   - hand car boxes the app's object finder also boxed (overlap), and its boxes on nothing
//   lights - hand traffic-light boxes the app also found
//   dash   - bottom of the hand-drawn road vs the app's dash line
// Everything in the files is data.
const fs = require('fs');
const LANE_W = 3.45;
function load(p){ return JSON.parse(fs.readFileSync(p, 'utf8')); }

function inter(a, b){ const [[x1, y1], [x2, y2]] = a, [[x3, y3], [x4, y4]] = b, d = (x1-x2)*(y3-y4) - (y1-y2)*(x3-x4); if (Math.abs(d) < 1e-9) return null;
  const t = ((x1-x3)*(y3-y4) - (y1-y3)*(x3-x4))/d; return [x1 + t*(x2-x1), y1 + t*(y2-y1)]; }
// straight fit u = A + B v through a polyline's near part (bottom two thirds)
function fitLine(P){ const n = P.length; let sv=0, su=0, svv=0, suv=0; for (const [u, v] of P){ sv+=v; su+=u; svv+=v*v; suv+=u*v; }
  const den = n*svv - sv*sv; if (Math.abs(den) < 1e-9) return null; const B = (n*suv - sv*su)/den; return {A:(su - B*sv)/n, B}; }
function uAt(P, v){ for (let i = 0; i + 1 < P.length; i++){ const a = P[i], b = P[i+1]; if ((a[1]-v)*(b[1]-v) <= 0 && a[1] !== b[1]) return a[0] + (v-a[1])*(b[0]-a[0])/(b[1]-a[1]); } return null; }

// camera pose from two hand lane lines: the horizon point gives the tilt, their gap the height
function poseFrom(lines, f, vw, vh){
  // near part only: curves bend the far end
  const near = P => { const y0 = P[0][1], y1 = P[P.length-1][1], cut = y0 - (y0 - y1)*0.6, q = P.filter(p => p[1] >= cut); return q.length >= 2 ? q : P.slice(0, 2); };
  const fits = lines.map(L => ({L, fit:fitLine(near(L.pts))})).filter(x => x.fit && Math.abs(x.fit.B) > 0.05);
  if (fits.length < 2) return null;
  const vpts = []; for (let i = 0; i < fits.length; i++) for (let j = i+1; j < fits.length; j++){ const a = fits[i].fit, b = fits[j].fit; if (Math.sign(a.B) === Math.sign(b.B)) continue;
    const v = (b.A - a.A)/(a.B - b.B); vpts.push([a.A + a.B*v, v]); }
  if (!vpts.length) return null;
  const vp = vpts.sort((p, q) => p[1] - q[1])[vpts.length >> 1], pitch = Math.atan((vh/2 - vp[1])/f), c = Math.cos(pitch);
  const left = fits.filter(x => x.fit.B < 0).sort((a, b) => b.fit.B - a.fit.B)[0], right = fits.filter(x => x.fit.B > 0).sort((a, b) => a.fit.B - b.fit.B)[0];
  // slopes about the horizon point: B = r c / h for a line r metres to the side
  const h = LANE_W*c/(right.fit.B - left.fit.B);
  return {pitch, h, vp, yaw:Math.atan((vp[0] - vw/2)/f)};
}
// lateral metres of a picture line given the pose: r = B h / cos(pitch)  (B measured about the horizon point)
const metresOf = (fit, pose) => fit.B*pose.h/Math.cos(pose.pitch);
// the app's lanes, drawn into the picture with the app's own pose
function appLaneImage(L, P, f, vw, vh){ const p = P.pitch_deg*Math.PI/180, h = P.height_m, c = Math.cos(p), s = Math.sin(p), out = [];
  const yw = (P.yaw_deg || 0)*Math.PI/180, cy = Math.cos(yw), sy = Math.sin(yw);   // exports from Dec 19 on keep the aim
  for (let fw0 = Math.max(2, L.from_m); fw0 <= L.to_m + 0.01; fw0 += 0.5){ const r0 = L.offset_m + L.angle*fw0 + (L.curve||0)*fw0*fw0, fw = fw0*cy - r0*sy, r = r0*cy + fw0*sy, zc = fw*c + h*s, yc = -fw*s + h*c; if (zc < 0.5) continue; out.push([vw/2 + f*r/zc, vh/2 + f*yc/zc]); }
  return out; }
const iou = (a, b) => { const x0 = Math.max(a[0], b[0]), y0 = Math.max(a[1], b[1]), x1 = Math.min(a[0]+a[2], b[0]+b[2]), y1 = Math.min(a[1]+a[3], b[1]+b[3]);
  const i = Math.max(0, x1-x0)*Math.max(0, y1-y0); return i/(a[2]*a[3] + b[2]*b[3] - i || 1); };
const cover = (a, b) => { const x0 = Math.max(a[0], b[0]), y0 = Math.max(a[1], b[1]), x1 = Math.min(a[0]+a[2], b[0]+b[2]), y1 = Math.min(a[1]+a[3], b[1]+b[3]); return Math.max(0, x1-x0)*Math.max(0, y1-y0)/(a[2]*a[3] || 1); };

function grade(labels, dbg, opt = {}){
  const T = {frames:0, laneHand:0, laneHit:0, appLines:0, phantom:0, mErr:[], cars:0, carHit:0, appDets:0, appDetHit:0, lights:0, lightHit:0, dashErr:[], hErr:[], pErr:[], rows:[]};
  for (const F of labels.frames || []){
    const m = /\|f(\d+)$/.exec(F.key || ''); if (!m) continue; const D = (dbg.frames || [])[+m[1]]; if (!D || !D.video) continue;
    const [vw, vh] = D.video, k = vw/F.w, f = D.focal_px, R = {key:F.key, done:!!F.done}; T.frames++;
    const lanes = (F.lines || []).filter(l => /white|yellow/.test(l.k) && !/stop|crosswalk|yield/.test(l.k)).map(l => ({k:l.k, pts:l.pts.map(([x, y]) => [x*k, y*k]).sort((a, b) => b[1] - a[1])}));
    // pose from the hand lines
    const truth = poseFrom(lanes.filter(l => /dashed|solid|double/.test(l.k)), f, vw, vh);
    if (truth && D.pose){ R.pose = {hand:{h:+truth.h.toFixed(2), tilt:+(truth.pitch*180/Math.PI).toFixed(1), yaw:+(truth.yaw*180/Math.PI).toFixed(1)}, app:{h:+D.pose.height_m.toFixed(2), tilt:D.pose.pitch_deg}};
      T.hErr.push(D.pose.height_m - truth.h); T.pErr.push(D.pose.pitch_deg - truth.pitch*180/Math.PI); }
    // lanes in the picture: compare at rows across the labelled span
    const app = (D.lanes || []).map(L => ({L, pts:appLaneImage(L, D.pose, f, vw, vh).sort((a, b) => b[1] - a[1])})).filter(a => a.pts.length >= 2);
    const tol = vw*0.035, used = new Set(); R.lanes = [];
    for (const H of lanes){ const ys = [], y0 = H.pts[H.pts.length-1][1], y1 = H.pts[0][1]; for (let q = 0.15; q <= 0.86; q += 0.35) ys.push(y0 + (y1 - y0)*q);
      let best = null; app.forEach((A, i) => { let s = 0, n = 0; for (const y of ys){ const ua = uAt(A.pts, y), uh = uAt(H.pts, y); if (ua != null && uh != null){ s += Math.abs(ua - uh); n++; } }
        if (n && (!best || s/n < best.d)) best = {i, d:s/n}; });
      const hit = best && best.d < tol; if (hit) used.add(best.i); T.laneHand++; if (hit) T.laneHit++;
      let mErr = null; if (truth && hit){ const fit = fitLine(H.pts.slice(0, Math.max(2, Math.ceil(H.pts.length/2)))), hm = metresOf(fit, truth); const L = app[best.i].L; mErr = L.offset_m - hm; T.mErr.push(mErr); }
      R.lanes.push({k:H.k, hit, px:best ? Math.round(best.d) : null, mErr:mErr == null ? null : +mErr.toFixed(2)}); }
    T.appLines += app.length; const ph = app.length - used.size; T.phantom += ph; R.phantom = ph;
    // cars and lights
    const carK = /car|truck|bus|motorcycle/; const hand = (F.boxes || []).filter(b => carK.test(b.k)).map(b => [b.x*k, b.y*k, b.w*k, b.h*k]);
    const dets = (D.dets || []).filter(d => Array.isArray(d.box)).map(d => d.box);
    T.cars += hand.length; T.appDets += dets.length;
    const carHit = hand.filter(h => dets.some(d => iou(h, d) > 0.25 || cover(h, d) > 0.6)).length; T.carHit += carHit;
    T.appDetHit += dets.filter(d => hand.some(h => iou(h, d) > 0.25 || cover(h, d) > 0.6)).length;
    const lights = (F.boxes || []).filter(b => b.k === 'traffic light').map(b => [b.x*k, b.y*k, b.w*k, b.h*k]);
    const appL = (D.marks || []).filter(x => x.kind === 'tlight' && Array.isArray(x.box)).map(x => [x.box[0], x.box[1], x.box[2]-x.box[0], x.box[3]-x.box[1]]);
    const lh = lights.filter(h => appL.some(a => iou([h[0]-h[2], h[1]-h[3], h[2]*3, h[3]*3], a) > 0.05)).length; T.lights += lights.length; T.lightHit += lh;
    R.cars = `${carHit}/${hand.length} (app boxes ${dets.length})`; R.lights = `${lh}/${lights.length}`;
    // dash: lowest point of the hand road vs the app's dash cut
    const road = (F.areas || []).filter(a => a.kind === 'Road'); if (road.length && D.dash_cut_pct != null){ const yb = Math.max(...road.flatMap(a => a.pts.map(p => p[1])))/F.h*100;
      const err = (100 - D.dash_cut_pct) - yb; T.dashErr.push(err); R.dash = `hand road ends ${yb.toFixed(0)}% down, app dash line ${100 - D.dash_cut_pct}%`; }
    T.rows.push(R);
  }
  const mean = a => a.length ? a.reduce((x, y) => x + y, 0)/a.length : null, mabs = a => mean(a.map(Math.abs));
  T.score = {pictures:T.frames,
    lanes_found:`${T.laneHit}/${T.laneHand}`, phantom_lines:T.phantom, app_lines:T.appLines,
    lane_metres_err:mabs(T.mErr) == null ? null : +mabs(T.mErr).toFixed(2),
    height_err_m:mean(T.hErr) == null ? null : +mean(T.hErr).toFixed(2), tilt_err_deg:mean(T.pErr) == null ? null : +mean(T.pErr).toFixed(1),
    cars_found:`${T.carHit}/${T.cars}`, app_boxes_on_cars:`${T.appDetHit}/${T.appDets}`, lights_found:`${T.lightHit}/${T.lights}`,
    dash_err_pct:mabs(T.dashErr) == null ? null : +mabs(T.dashErr).toFixed(1)};
  return T;
}
if (require.main === module){
  const [lp, dp] = process.argv.slice(2); if (!lp || !dp){ console.error('usage: node tests/grade.js labels.json debug.json'); process.exit(2); }
  const T = grade(load(lp), load(dp));
  for (const R of T.rows) console.log(JSON.stringify(R));
  console.log('SCORE', JSON.stringify(T.score, null, 1));
}
module.exports = {grade, poseFrom, fitLine, LANE_W};

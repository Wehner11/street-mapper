// Camera height and tilt from lane lines (car mode), kept apart so it can be tested on its own.
//
// Tilt: parallel road lines meet at the horizon point; its height in the picture gives the tilt. The phone's
// tilt sensor reads gravity, which leans with every speed-up, brake and bump (2-6 degrees in the drives), so once
// the horizon point is known it sets the tilt and the sensor only adds quick, small wobbles on top.
//
// Height: a line r metres to the side shows in the picture with slope du/dv = r cos(tilt) / height. So every
// guess of the height puts all the lines found at some sideways distances. The right height is the one that puts
// them where lane lines really are: about one lane width apart, with your own lane between the nearest two, and
// nothing inside your lane. Using every line, not just "the nearest each side", keeps a reflection or a streak on
// the dash from passing for a lane line (that made the height read 2.2 m for a 1.2 m mount in the Dec 18 drive).
var CALIB = (() => {
  const LANE_W = 3.5; let PEN = 0.3, SIG = 0.5;
  // lines: [{A, B, n, span}] with u = A + B v (picture pixels); vp: {u, v} horizon point; cam: {vw, vh, f}
  // prior: the height set in Settings (m). Returns {h, off, score, used} or null.
  function height(lines, vp, pitch, cam, prior){
    const c = Math.cos(pitch), tol = cam.vw*0.05;
    const L = lines.filter(l => Math.abs(l.A + l.B*vp.v - vp.u) < tol && Math.abs(l.B) > 0.02);
    if (L.length < 2 || !L.some(l => l.B < 0) || !L.some(l => l.B > 0)) return null;
    const nmax = Math.max(...L.map(l => l.n)), smax = Math.max(...L.map(l => l.span || 1)), w = L.map(l => Math.min(1, 0.2 + 0.4*l.n/nmax + 0.4*(l.span || 1)/smax));
    let best = null;
    for (let h = 0.7; h <= 3.0001; h += 0.01){
      const r = L.map(l => l.B*h/c);
      for (let off = -1.0; off <= 1.0001; off += 0.05){
        let s = 0, left = 0, right = 0;
        for (let i = 0; i < r.length; i++){ const x = r[i] - off;
          if (Math.abs(x) < LANE_W*0.32){ s -= PEN*w[i]; continue; }                     // paint inside your own lane: not a lane line
          const j = Math.round(x/LANE_W - 0.5), d = x - (j + 0.5)*LANE_W, g = Math.exp(-d*d/(2*0.22*0.22));
          s += w[i]*g; if (g > 0.5){ if (j === -1) left = 1; if (j === 0) right = 1; } }
        if (!left || !right) continue;                                                   // your lane needs a line each side
        s *= Math.exp(-0.5*Math.pow(Math.log(h/prior)/SIG, 2));
        if (!best || s > best.score) best = {h, off, score:s};
      }
    }
    if (!best) return null;
    best.h = +best.h.toFixed(2); best.off = +best.off.toFixed(2); best.used = L.length; return best;
  }
  // tilt: horizon point + only the sensor's quick changes (bumps), capped
  function tilt(vpPitch, sensor, sensorSlow){
    if (vpPitch == null) return sensor;
    if (sensor == null || sensorSlow == null) return vpPitch;
    const d = Math.max(-0.035, Math.min(0.035, sensor - sensorSlow)); return vpPitch + d; }
  const wrap = a => Math.atan2(Math.sin(a), Math.cos(a));
  // memory of lines over the last frames: real lane lines stay at the same slope about the horizon point while you
  // keep your lane; reflections, streaks and other cars' edges come and go. Lines are kept as their slope B about
  // the horizon point; a group seen in many frames counts for a lot, a one-off for little.
  function tracker(keep = 45){
    const frames = [];
    return {
      add(lines, vp, cam){ const tol = cam.vw*0.05; frames.push(lines.filter(l => Math.abs(l.A + l.B*vp.v - vp.u) < tol && Math.abs(l.B) > 0.02).map(l => ({B:l.B, span:l.span || 1})));
        if (frames.length > keep) frames.shift(); },
      size(){ return frames.length; },
      reset(){ frames.length = 0; },
      lines(vp){ const all = []; frames.forEach((F, fi) => F.forEach(l => all.push({...l, fi}))); all.sort((a, b) => a.B - b.B);
        const groups = []; for (const l of all){ const g = groups[groups.length - 1];
          if (g && l.B - g.last < 0.025 + 0.03*Math.abs(l.B)) { g.items.push(l); g.last = l.B; } else groups.push({items:[l], last:l.B}); }
        return groups.map(g => { const fr = new Set(g.items.map(x => x.fi)).size, Bs = g.items.map(x => x.B).sort((a, b) => a - b), B = Bs[Bs.length >> 1];
          const sp = g.items.map(x => x.span).sort((a, b) => a - b)[g.items.length >> 1];
          return {A:vp.u - B*vp.v, B, n:fr, span:sp}; }).filter(g => g.n >= Math.max(2, frames.length*0.15)); }
    }; }
  return {LANE_W, height, tilt, wrap, tracker, tune(p, s){ PEN = p; SIG = s; }};
})();
if (typeof module !== 'undefined') module.exports = CALIB;

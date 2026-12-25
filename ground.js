// What the ground ahead is made of: road, sidewalk, grass, half a metre by half a metre, from the scene AI's scores.
//
// Where does each square of ground stand in the picture, and what does the scene AI say there? Its scores are read between the cells, and every kind gets its share
// of the vote. (Taking the picture's points to the map instead leaves the far ground full of holes, and an upright phone sees sidewalks and grass only from 25 m on.)
// Road is looked up at the road's height; grass and sidewalk stand a curb higher: taken as level they would land a tenth too far out.
//
// Where a square stands in the picture depends on how high it lies. Where the road climbs or drops ahead, a level guess puts everything 20 m away metres too far out
// or too near: the road's edge, the sidewalk behind it. The picture does not tell; but a moment later the car has driven there and the tilt sensor felt the slope. So
// every look votes twice: at once and lightly, as if the road went on level, to have something to show; and with its whole weight once the car is past what the
// look showed (curbs.js knows the way driven and how high it lay: C.hill). By then it is also known better how the phone was held: in the first 100 m that is found out
// only bit by bit, and looks from before anything is known just wait.
// Sidewalks are too narrow for squares of half a metre. For them each look, once the car is past, also reads cross-sections, one for every metre of road: walking outwards from
// the car's own track, where does the road end, and how far behind that does the sidewalk begin and end? What a look gets wrong (its tilt, its height) moves both alike, so
// the distance between them is right to a few centimetres. T.walks gives what the looks agree on (world.js lays the sidewalks along the curbs from it).
// Nothing here needs a page: tests/live/map.js runs it on a whole drive.
const GROUND = (() => {
  const CURB_UP = 0.14, NOW = 0.25, PAST = 45, MOST = 160;
  // (fwd, right, up, o): where a spot `up` metres above the road's plane stands in the picture; false: behind the camera
  function projector(cam, pose){ const c = Math.cos(pose.pitch), s = Math.sin(pose.pitch), cr = Math.cos(-pose.roll), sr = Math.sin(-pose.roll), cy = Math.cos(pose.yaw||0), sy = Math.sin(pose.yaw||0), k1 = cam.k1||0, u0 = cam.vw/2, v0 = cam.vh/2;
    return (fwd, right, up, o) => { const f = fwd*cy - right*sy, down = pose.h - up, z = f*c + down*s; if (z < 0.2) return false; const x = (right*cy + fwd*sy)/z, y = (down*c - f*s)/z; let a = x*cr - y*sr, b = x*sr + y*cr;
      if (k1){ const a0 = a, b0 = b; for (let i=0;i<4;i++){ const m = 1 + k1*(a*a + b*b); a = a0/m; b = b0/m; } } o[0] = u0 + a*cam.f; o[1] = v0 + b*cam.f; return true; }; }

  // cell: the size of a square (m); vote(e, n, kind, weight): into the map
  function make({cell: C, vote}){
    let wait = [], at = null, no = 0, M = new Map(), past = [];   // M: the cross-sections of the metres that looks still to come can see, past: those behind, packed (an hour in town is 40,000 of them)
    const gP = [0, 0, 0, 0], gQ = [0, 0, 0, 0], gA = [0, 0], gB = [0, 0];
    const T = {get waiting(){ return wait.length; }, get since(){ return wait.length ? wait[0].t : null; }}; T.reset = () => { wait = []; at = null; no = 0; M = new Map(); past = []; };   // since: the time of the oldest look that waits
    // One look. F: {f: scores (0..255) of road, sidewalk, grass, anything else for each cell, W, H, top, bot: the rows of the picture they are for},
    // o: {cam, pose, base: {e, n, hd}, near, far: metres ahead, w: how much this look counts, verge: what is not road is only the verge, glare: (u, v) -> not to be trusted, t: ms,
    // hold: vote again once the car is past, blind: how the phone is held is not known yet (then it only waits), sure: it was read off painted lines in this very picture, nothing learned later beats that}
    T.look = (F, o) => { const b = o.base, came = at ? Math.min(6, Math.hypot(b.e - at[0], b.n - at[1])) : 2; if (!F || came < 0.3) return; at = [b.e, b.n]; no++; const q = {...o, F, no, w: o.w*came};
      if (o.glare){ const m = q.dull = new Uint8Array(F.W*F.H); for (let j=0;j<F.H;j++) for (let i=0;i<F.W;i++) if (o.glare((i + 0.5)*o.cam.vw/F.W, F.top + (j + 0.5)*(F.bot - F.top)/F.H)) m[j*F.W + i] = 1; q.glare = null; }
      if (!o.hold) return votes(q, 1, null); if (!o.blind) votes(q, NOW, null); wait.push({...q, F: {...F, f: F.f.slice()}, cam: {...o.cam}, pose: {...o.pose}, base: {...b}}); if (wait.length > MOST){ const z = wait.shift(); if (z.blind) votes(z, NOW, null); } };
    // hill(t): {on: how far the car has come since then, rise(f): how much higher the road lies f metres ahead of where it was than a level road would, pose: how the phone was held, if known better by now},
    // null: not known yet, false: it will never be. all: the drive is over, vote with what there is. ms: no longer than this at a time (a look is two steps: its votes, its cross-sections)
    T.later = (hill, all, ms = 2) => { const t0 = performance.now(); let n = 0; while (wait.length && (all || performance.now() - t0 < ms)){ const q = wait[0], h = hill ? hill(q.t) : null; if (!all && h !== false && (!h || h.on < PAST)) break; if (h && q.sure) h.pose = upright(q.pose, h.rise); if (!q.voted){ q.voted = true; votes(q, h ? 1 : q.blind ? NOW : 1 - NOW, h ? h.rise : null, h ? h.pose : null); n++; if (h && h.to && !q.verge) continue; } else across(q, h); wait.shift(); } return n; };

    // (Where the cells' middles lie was checked on 46 photos of comma10k with hand-made road masks: no shift against the picture, to a tenth of a cell.)
    // The scores of one look: at(f, r, z, o) puts the shares of road, sidewalk, grass and anything else at a spot (f ahead, r to the right, z above the road's plane) into o; false: not in the picture
    function eye(q, pose){ const {F, cam} = q, f4 = F.f, W4 = F.W*4, kx = F.W/cam.vw, ky = F.H/(F.bot - F.top), xm = F.W - 1.001, ym = F.H - 1.001, to = projector(cam, pose), g = [0, 0], dull = q.dull;
      return (f, r, z, P) => { if (!to(f, r, z, g) || g[0] < 0 || g[0] >= cam.vw || g[1] < F.top || g[1] >= F.bot) return false; if (dull && dull[Math.min(F.H - 1, ((g[1] - F.top)*ky)|0)*F.W + Math.min(F.W - 1, (g[0]*kx)|0)]) return false;
        const x = Math.max(0, Math.min(xm, g[0]*kx - 0.5)), y = Math.max(0, Math.min(ym, (g[1] - F.top)*ky - 0.5)), i = x|0, j = y|0, a = x - i, b = y - j, k = j*W4 + i*4; let s = 0; for (let c=0;c<4;c++) s += P[c] = Math.exp(((1-b)*((1-a)*f4[k+c] + a*f4[k+4+c]) + b*((1-a)*f4[k+W4+c] + a*f4[k+W4+4+c]) - 255)/20); for (let c=0;c<4;c++) P[c] /= s; return true; }; }
    // One look's cross-sections. For each metre of the way driven after it, 6 to 34 m on, and each side: [road's edge, sidewalk's begin and end behind that edge, distance ahead], see T.walks
    const U0 = 6, U1 = 34, D1 = 16, DD = 0.15, ND = Math.ceil(D1/DD), o1 = {}, P1 = [0, 0, 0, 0], P2 = [0, 0, 0, 0], ro = new Float32Array(ND), wa = new Float32Array(ND), hid = new Uint8Array(ND), OWN = 1.1;   // OWN: this far to each side the road is certain, the car drove there
    function across(q, h){ if (!h || !h.to) return; const see = eye(q, h.pose || q.pose), b = q.base, sh = Math.sin(b.hd), ch = Math.cos(b.hd); for (let z=Math.ceil(h.s + U0) - 0.5;z<=h.s + Math.min(U1, h.on);z++){ const u = z - h.s; h.to(u, o1); const {f, r, a} = o1, sa = Math.sin(a), ca = Math.cos(a), up = h.rise(f); if (f < 4) continue;
        let S = M.get(z); if (!S) M.set(z, S = {z, u: 1e9, e: 0, n: 0, hd: 0, s: [[], []]}); if (u < S.u){ S.u = u; S.e = b.e + f*sh + r*ch; S.n = b.n + f*ch - r*sh; S.hd = b.hd + a; }
        for (const side of [0, 1]){ const g = side ? 1 : -1; let i0 = -1, i1 = -1; for (let i=0;i<ND;i++){ const d = i*DD, F1 = f - g*d*sa, R1 = r + g*d*ca; if (!see(F1, R1, up, P1) || !see(F1, R1, up + CURB_UP, P2)){ if (i0 >= 0) break; continue; } if (i0 < 0) i0 = i; i1 = i; hid[i] = P1[3] > 0.6 ? 1 : 0; ro[i] = P1[0]/(1 - Math.min(0.9, P1[3])); wa[i] = P2[1]/(1 - Math.min(0.9, P2[3])); }
          if (i1 - i0 < 8) continue; const o = section(i0, i1); if (o) S.s[side].push(o[0], o[1], o[2], u); } }
      for (const [z, S] of M) if (z < h.s + U0 - 1){ M.delete(z); past.push(pack(S)); } }
    // centimetres in two bytes each; -9999: out of view
    const pack = S => { const nl = S.s[0].length, A = new Int16Array(nl + S.s[1].length), put = (v, i) => { A[i] = v === v ? Math.round(v*100) : -9999; }; S.s[0].forEach(put); S.s[1].forEach((v, i) => put(v, nl + i)); return {z: S.z, e: S.e, n: S.n, hd: S.hd, nl, A}; }, open = A => Float32Array.from(A, v => v === -9999 ? NaN : v/100);
    // One section, samples i0 to i1: [the road's edge, where the sidewalk begins behind it (-1: there is none, -2: the road ran on this far, out of the picture), where it ends (NaN: out of view)], or null: a car in the way
    function section(i0, i1){ let e = -1, dark = 0; const n = m => Math.round(m/DD);
      for (let i=i0;i<=i1;i++){ if (hid[i]){ if (++dark > n(0.7)) return null; continue; } if (ro[i] >= 0.5 || i*DD < OWN){ e = i; dark = 0; continue; } if (i - e < n(0.6)) continue; if (e < 0) return null;
        // it seems to end at e. But a shadow or a tar crack across the road looks a little like sidewalk to the AI too: when plain road goes on behind it, only a clear strip of sidewalk is the end of the road
        let run = 0, back = -1; for (let j=i;j<=Math.min(i1, e + n(7));j++){ if (ro[j] >= 0.6 && !hid[j]){ if (++run >= n(2)){ back = j; break; } } else run = 0; }
        if (back >= 0){ let c = 0, s = 0; for (let j=e+1;j<=back-run;j++){ s += wa[j]; c++; } if (!(c*DD >= 1.2 && s/c >= 0.75)){ e = i = back; continue; } } break; }
      if (e < 0) return null; if (i1 - e < n(0.6)) return e*DD > OWN + 1 ? [e*DD, -2, NaN] : null; let a = -1, b = -1, hole = 0; dark = 0;
      for (let i=e+1;i<=i1;i++){ if (hid[i]){ if (++dark > n(0.7)) return null; continue; } if (wa[i] >= 0.5){ if (a < 0) a = i; b = i; hole = 0; } else if (a >= 0 && ++hole > n(0.4)){ if ((b - a)*DD >= 0.5) return [(e + 0.5)*DD, Math.max(0, a - e - 1)*DD, (b - e)*DD]; a = b = -1; hole = 0; } }
      if (a >= 0 && (b - a)*DD >= 0.5) return [(e + 0.5)*DD, Math.max(0, a - e - 1)*DD, NaN]; return (i1 - e)*DD > 3.5 ? [(e + 0.5)*DD, -1, NaN] : null; }
    function votes(q, gain, rise, pose){
      const {F, cam, base, near, far, verge} = q, f4 = F.f, W4 = F.W*4, kx = F.W/cam.vw, ky = F.H/(F.bot - F.top), xm = F.W - 1.001, ym = F.H - 1.001, sh = Math.sin(base.hd), ch = Math.cos(base.hd), half = 0.5*cam.vw/cam.f, to = projector(cam, pose || q.pose), dull = q.dull;
      const read = (g, P) => { const x = Math.max(0, Math.min(xm, g[0]*kx - 0.5)), y = Math.max(0, Math.min(ym, (g[1] - F.top)*ky - 0.5)), i = x|0, j = y|0, a = x - i, b = y - j, k = j*W4 + i*4; let s = 0; for (let c=0;c<4;c++) s += P[c] = Math.exp(((1-b)*((1-a)*f4[k+c] + a*f4[k+4+c]) + b*((1-a)*f4[k+W4+c] + a*f4[k+W4+4+c]) - 255)/20); for (let c=0;c<4;c++) P[c] /= s; };
      const out = g => g[0] < 0 || g[0] >= cam.vw || g[1] < F.top || g[1] >= F.bot, x1 = far*(half + 0.12), at = [[near, -3], [near, 3], [far, -x1], [far, x1]].map(([f, x]) => [base.e + sh*f + ch*x, base.n + ch*f - sh*x]), lim = q => [Math.floor(Math.min(...at.map(p => p[q]))/C), Math.floor(Math.max(...at.map(p => p[q]))/C)], [i0, i1] = lim(0), [j0, j1] = lim(1);
      let up = null; if (rise){ up = new Float32Array(Math.ceil(far*2) + 3); for (let k=0;k<up.length;k++) up[k] = rise(k/2); }
      for (let i=i0;i<=i1;i++) for (let j=j0;j<=j1;j++){ const de = (i + 0.5)*C - base.e, dn = (j + 0.5)*C - base.n, f = de*sh + dn*ch; if (f < near || f > far) continue; const x = de*ch - dn*sh; if (Math.abs(x) > f*(half + 0.12) + 1) continue;
        const d2 = f*f + x*x; if (d2 > 625 && (i + j + q.no) & 1) continue;   // far off every second square will do, the others next time
        let z = 0; if (up){ const k = f*2, a = k|0; z = up[a] + (up[a+1] - up[a])*(k - a); } if (!to(f, x, z, gA) || out(gA) || !to(f, x, z + CURB_UP, gB) || out(gB) || dull && dull[Math.min(F.H - 1, ((gA[1] - F.top)*ky)|0)*F.W + Math.min(F.W - 1, (gA[0]*kx)|0)]) continue;
        read(gA, gP); if (gP[3] > 0.6) continue; read(gB, gQ); if (gQ[3] > 0.6) continue; if (verge){ gQ[2] += gQ[1]; gQ[1] = 0; } const t = gP[0] + gQ[1] + gQ[2]; if (t < 0.05) continue; const w = gain*q.w*(d2 > 625 ? 4 : 2)/(1 + d2/225)/t, e = base.e + de, n = base.n + dn;
        if (gP[0] > 0.03*t) vote(e, n, 'road', w*gP[0]); if (gQ[1] > 0.03*t) vote(e, n, 'sidewalk', w*gQ[1]); if (gQ[2] > 0.03*t) vote(e, n, 'grass', w*gQ[2]); } }
    // All readings, every metre: [{z, e, n, hd: the way driven there, l and r: four numbers a look: the road's edge (m from the way), where the sidewalk begins behind it (-1: there is none, -2: the road went on at least this far), where it ends (NaN: out of view), how far ahead that was}]
    T.walks = () => past.concat([...M.values()].map(pack)).sort((a, b) => a.z - b.z).map(S => ({z: S.z, e: S.e, n: S.n, hd: S.hd, l: open(S.A.subarray(0, S.nl)), r: open(S.A.subarray(S.nl))}));
    return T; }
  // The line tracker lays a flat road through the lines it sees. Where the road bends up or down ahead, that flat road is tilted against the one the car stands on, by as much as the road
  // itself is about 20 m ahead (0.1 degrees too much or too little on a gentle freeway hill: more than a metre to the side for a wall 45 m away). Once the slope is known, it is taken out
  const upright = (pose, rise) => ({...pose, pitch: pose.pitch - Math.atan((rise(26) - rise(14))/12)});
  return {make, projector, upright, CURB_UP};
})();
if (typeof module !== 'undefined') module.exports = GROUND;

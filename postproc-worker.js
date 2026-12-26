// Map post-processing worker: lane-marking fusion, road photo mosaic, forward speed from the road texture,
// keyframe storage, and the detailed "Improve map" pass with road common sense. Runs off the main thread.
'use strict';
try { importScripts('store.js' + self.location.search, 'markings.js' + self.location.search, 'carpet.js' + self.location.search); } catch(e){}

// ---------------- storage (same IndexedDB as the app) ----------------
const DB = STORE('street-mapper', 'map');
async function put(k, v){ try { await DB.put(k, v); } catch(e){} }
async function get(k){ try { return await DB.get(k); } catch(e){ return null; } }
async function keys(prefix){ try { return await DB.keys(prefix); } catch(e){ return []; } }
async function delRange(prefix){ try { await DB.wipe(prefix); } catch(e){} }

// ---------------- state ----------------
// useV: trust the speed read off the road texture. Off for now: at 640 px video, at night, or with only solid
// lines in view it locks onto things fixed to the car and reads far too slow; the assumed speed is safer.
const S = {useV:false, touched:new Set(), key:'walk', source:'video', frames:[], speeds:[], kf:[], tracks:[], nextId:1, lastEmit:0, dirty:false, pending:[], prevBev:null, vHist:[], v:null, origin:null};
const median = a => { if (!a.length) return null; const s = a.slice().sort((x,y)=>x-y), n = s.length; return n%2 ? s[n>>1] : (s[n/2-1]+s[n/2])/2; };
const sleep0 = () => new Promise(r => setTimeout(r, 0));

// ---------------- camera geometry (same model as vision.js) ----------------
function projector(cam, pose){
  const c = Math.cos(pose.pitch), s = Math.sin(pose.pitch), cr = Math.cos(-pose.roll), sr = Math.sin(-pose.roll), h = pose.h, f = cam.f, cx = cam.vw/2, cy = cam.vh/2, k1 = cam.k1 || 0, ca = Math.cos(pose.yaw||0), sa = Math.sin(pose.yaw||0);
  return (F0, R0, out) => {
    const fwd = F0*ca - R0*sa, right = R0*ca + F0*sa, zc = fwd*c + h*s; if (zc < 0.2) return false;   // (yaw: the camera may look a little left or right of where the car goes)
    const yc = -fwd*s + h*c, x = right/zc, y = yc/zc;
    let a = x*cr - y*sr, b = x*sr + y*cr;
    if (k1){ const X = a, Y = b; for (let i=0;i<6;i++){ const m = 1 + k1*(a*a + b*b); a = X/m; b = Y/m; } }   // wide-angle lens bend (same model as vision.js)
    out.u = cx + a*f; out.v = cy + b*f; return true;
  };
}
// Parts of the picture never painted onto the road: dashboard, pillars, glare, vehicles, objects, sky.
const GW = 192, GH = 108;
function badGrid(m){
  const g = new Uint8Array(GW*GH), {vw, vh} = m.cam;
  for (let y=0;y<GH;y++){ const v = (y+0.5)/GH*vh;
    for (let x=0;x<GW;x++){ const u = (x+0.5)/GW*vw; let bad = 0;
      if (m.pillars && m.pillars[Math.min(63, Math.floor(u/vw*64))]) bad = 1;
      else if (m.dash ? v >= m.dash[Math.min(m.dash.length-1, Math.floor(u/vw*m.dash.length))] - vh*0.04 : (m.dashV && v >= m.dashV)) bad = 1;
      else if (m.glare && m.glare.m){ const gx = Math.floor(u/vw*m.glare.W), gy = Math.floor(v/vh*m.glare.H); if (gx>=0 && gy>=0 && gx<m.glare.W && gy<m.glare.H && m.glare.m[gy*m.glare.W+gx] > 0) bad = 1; }
      if (!bad && m.lab && m.MW){ const lx = Math.floor(u/vw*m.MW), ly = Math.floor(v/vh*m.MH), k = m.kinds[m.lab[ly*m.MW+lx]]; if (k === 1 || (!m.night && k !== 2)) bad = 1; }
      g[y*GW+x] = bad; } }
  const o = g.slice();   // grow by one cell: edges of cars smear onto the road otherwise
  for (let y=1;y<GH-1;y++) for (let x=1;x<GW-1;x++) if (g[y*GW+x]) { o[y*GW+x-1]=o[y*GW+x+1]=o[(y-1)*GW+x]=o[(y+1)*GW+x]=1; }
  return o;
}

// Parts of the picture that stay the same while driving are in the car (a phone on the dash, a mount, a sticker,
// the hood): they must never be painted onto the road. Track how much each cell changes frame to frame.
// Coarse cells (about 13 px) so a phone shaking a little in its mount still counts as fixed.
const CW = 48, CH = 27;
let statD = null, prevLg = null, statN = 0;
function staticMask(px, iw, ih, grid){
  const Lg = new Float32Array(CW*CH);
  for (let y=0;y<CH;y++) for (let x=0;x<CW;x++){ let s = 0;
    for (let b=0.125;b<1;b+=0.25) for (let a=0.125;a<1;a+=0.25){ const p = (Math.min(ih-1, Math.floor((y+b)/CH*ih))*iw + Math.min(iw-1, Math.floor((x+a)/CW*iw)))*4; s += px[p] + px[p+1] + px[p+2]; }
    Lg[y*CW+x] = s/48; }
  if (prevLg){ if (!statD) statD = new Float32Array(CW*CH).fill(12);
    for (let i=0;i<CW*CH;i++) statD[i] += (Math.abs(Lg[i] - prevLg[i]) - statD[i])*0.12; statN++; }
  prevLg = Lg;
  if (statN < 8) return;
  const lv = []; for (let y=Math.floor(CH*0.4);y<CH;y++) for (let x=0;x<CW;x++) lv.push(statD[y*CW+x]);
  lv.sort((a,b)=>a-b); const typ = lv[Math.floor(lv.length*0.75)]; if (typ < 2) return;   // not moving: everything is still
  const thr = Math.max(1.0, typ*0.2);
  for (let y=0;y<GH;y++) for (let x=0;x<GW;x++){ const c = Math.floor(y/GH*CH)*CW + Math.floor(x/GW*CW); if (statD[c] < thr) grid[y*GW+x] = 1; }
}

// ---------------- road photo mosaic ----------------
const RES = 0.1, TP = 256, TS = TP*RES;   // 10 cm per pixel, 25.6 m tiles
const tiles = new Map();                  // "i,j" -> {i,j, rgba, w, dirty, used}
let tileClock = 0;
async function tileGet(i, j, from){
  const k = i+','+j; let T = tiles.get(k);
  if (T){ T.used = tileClock; return T; }
  if (!from && S.resetPending && S.resetPending.has(k)){ S.resetPending.delete(k); from = 'tilebak:'; }
  T = {i, j, rgba: new Uint8ClampedArray(TP*TP*4), w: new Float32Array(TP*TP), dirty:false, used:tileClock};
  tiles.set(k, T);
  // continue a tile saved earlier (a previous drive, or this one before it was put away). The first time this
  // drive touches a tile, keep a copy of how it was: the detailed pass starts again from that copy.
  const saved = await get((from || 'tile:')+S.key+':'+k);
  if (!from && !S.touched.has(k)){ S.touched.add(k); if (saved && saved.blob) await put('tilebak:'+S.key+':'+k, saved); }
  if (saved && saved.blob){ try { const bm = await createImageBitmap(saved.blob); const c = new OffscreenCanvas(TP, TP), x = c.getContext('2d', {willReadFrequently:true}); x.drawImage(bm, 0, 0); bm.close();
    const d = x.getImageData(0, 0, TP, TP).data; T.rgba.set(d); for (let p=0;p<TP*TP;p++) if (d[p*4+3] > 0) T.w[p] = 0.02; } catch(e){} }
  return T;
}
// Paint one picture onto the ground tiles, seen from camera base {e,n,hd}. Closer views win (weight falls fast with range).
// The pavement between the outermost lane lines seen in that frame (plus a little), or your own lane when none:
// only that is painted, so car interiors, mirrors and roadside clutter never end up on the map.
function corridor(lines){
  const L = (lines || []).filter(l => l.f1 - l.f0 > 3);
  return f => { let lo = -2.2, hi = 2.2; for (const l of L){ const r = l.a + l.b*f + l.c*f*f; lo = Math.min(lo, r - 0.9); hi = Math.max(hi, r + 0.9); } return [lo, hi]; };
}
function linesAt(t){
  const F = S.frames; if (!F.length) return null; let lo = 0, hi = F.length-1;
  while (lo < hi){ const m = (lo+hi)>>1; if (F[m].t < t) lo = m+1; else hi = m; }
  let best = F[lo]; if (lo > 0 && Math.abs(F[lo-1].t - t) < Math.abs(best.t - t)) best = F[lo-1];
  return Math.abs(best.t - t) < 0.35 ? best.lines : null;
}
// At night the headlights throw a pool of light that rides along in front of the car. Every picture is bright in the same place and dark in the others, and the photo put together from them is full of bright
// patches, among which an arrow is hard to make out. How bright each square metre of road ahead usually is gets learned while driving (the middle of nine points, so paint does not count), and is taken out again.
const LF0 = 5, LFN = 23, LR0 = -9, LRN = 19; let beam = null;
function evenOut(job){ if (!job.night) return null; const {cam, pose, sc, px, iw, ih, grid} = job, gain = job.gain || 1, proj = projector(cam, pose), o = {u: 0, v: 0}, B = beam || (beam = {v: new Float32Array(LFN*LRN), n: new Uint16Array(LFN*LRN)}), K = new Float32Array(LFN*LRN);
  for (let i=0;i<LFN;i++) for (let j=0;j<LRN;j++){ const L = [], q = i*LRN + j; for (let a=-1;a<=1;a++) for (let b=-1;b<=1;b++){ if (!proj(LF0 + i + a/3, LR0 + j + b/3, o) || o.u < 1 || o.v < 1 || o.u >= cam.vw-1 || o.v >= cam.vh-1 || grid[Math.floor(o.v/cam.vh*GH)*GW + Math.floor(o.u/cam.vw*GW)]) continue; const p = (Math.min(ih-1, Math.floor(o.v*sc))*iw + Math.min(iw-1, Math.floor(o.u*sc)))*4; L.push(px[p]*0.3 + px[p+1]*0.59 + px[p+2]*0.11); }
    if (L.length >= 5){ B.n[q] = Math.min(20, B.n[q] + 1); B.v[q] += (median(L)*gain - B.v[q])/B.n[q]; } K[q] = B.n[q] ? Math.max(0.4, Math.min(5, 75/Math.max(8, B.v[q]))) : 0; }
  for (let i=0;i<LFN;i++) for (const d of [1, -1]){ let k = 0; for (let j=d > 0 ? 0 : LRN-1;j>=0 && j<LRN;j+=d){ const q = i*LRN + j; if (K[q]) k = K[q]; else if (k) K[q] = k; } }   // (where nothing was seen yet: like its neighbour)
  return (f, r) => { const y = Math.max(0, Math.min(LFN - 1.001, f - LF0)), x = Math.max(0, Math.min(LRN - 1.001, r - LR0)), i = y|0, j = x|0, a = y - i, b = x - j, q = i*LRN + j; return ((K[q] || 1)*(1-b) + (K[q+1] || 1)*b)*(1-a) + ((K[q+LRN] || 1)*(1-b) + (K[q+LRN+1] || 1)*b)*a; }; }
async function paint(job, base){
  const {cam, pose, sc, px, iw, ih, grid} = job, proj = projector(cam, pose), o = {u:0, v:0}, cor = corridor(job.lines);
  const corT = []; for (let f=0; f<=27; f++) corT.push(cor(f));
  const sn = Math.sin(base.hd), cs = Math.cos(base.hd), FMIN = 5.5, FMAX = 26, RMAX = 9, gain0 = job.gain || 1, even = evenOut(job);
  let e0 = 1e9, e1 = -1e9, n0 = 1e9, n1 = -1e9;
  for (const [f, r] of [[FMIN,-RMAX],[FMIN,RMAX],[FMAX,-RMAX],[FMAX,RMAX]]){ const e = base.e + f*sn + r*cs, n = base.n + f*cs - r*sn; e0 = Math.min(e0, e); e1 = Math.max(e1, e); n0 = Math.min(n0, n); n1 = Math.max(n1, n); }
  const vw = cam.vw, vh = cam.vh, gx = GW/vw, gy = GH/vh;
  for (let ti = Math.floor(e0/TS); ti <= Math.floor(e1/TS); ti++) for (let tj = Math.floor(n0/TS); tj <= Math.floor(n1/TS); tj++){
    const T = await tileGet(ti, tj), te = ti*TS, tn = (tj+1)*TS;
    const x0 = Math.max(0, Math.floor((e0-te)/RES)), x1 = Math.min(TP-1, Math.ceil((e1-te)/RES));
    const y0 = Math.max(0, Math.floor((tn-n1)/RES)), y1 = Math.min(TP-1, Math.ceil((tn-n0)/RES));
    let any = false;
    for (let y=y0; y<=y1; y++){ const dn = tn - (y+0.5)*RES - base.n;
      for (let x=x0; x<=x1; x++){ const de = te + (x+0.5)*RES - base.e;
        const fwd = de*sn + dn*cs; if (fwd < FMIN || fwd > FMAX) continue;
        const right = de*cs - dn*sn; if (right < -RMAX || right > RMAX) continue;
        const cr = corT[Math.round(fwd)]; if (right < cr[0] || right > cr[1]) continue;
        if (!proj(fwd, right, o)) continue;
        const u = o.u, v = o.v; if (u < 1 || v < 1 || u >= vw-1 || v >= vh-1) continue;
        if (grid[Math.floor(v*gy)*GW + Math.floor(u*gx)]) continue;
        const gain = even ? gain0*even(fwd, right) : gain0, su = u*sc - 0.5, sv = v*sc - 0.5, ix = Math.max(0, Math.min(iw-2, su|0)), iy = Math.max(0, Math.min(ih-2, sv|0)), fx = Math.min(1, Math.max(0, su-ix)), fy = Math.min(1, Math.max(0, sv-iy));
        const p0 = (iy*iw+ix)*4, p1 = p0+4, p2 = p0+iw*4, p3 = p2+4, a = (1-fx)*(1-fy), b = fx*(1-fy), c = (1-fx)*fy, d = fx*fy;
        const R = (px[p0]*a + px[p1]*b + px[p2]*c + px[p3]*d)*gain, G = (px[p0+1]*a + px[p1+1]*b + px[p2+1]*c + px[p3+1]*d)*gain, B = (px[p0+2]*a + px[p1+2]*b + px[p2+2]*c + px[p3+2]*d)*gain;
        if (R > 110 && B > 110 && G < Math.min(R, B)*0.62) continue;   // glowing magenta/purple: a phone screen, never road paint
        const w = Math.exp(-Math.hypot(fwd, right)/3.2), q = y*TP + x, W0 = T.w[q], k = w/(W0 + w), r4 = q*4;
        if (W0 === 0){ T.rgba[r4] = R; T.rgba[r4+1] = G; T.rgba[r4+2] = B; }
        else { T.rgba[r4] += (R - T.rgba[r4])*k; T.rgba[r4+1] += (G - T.rgba[r4+1])*k; T.rgba[r4+2] += (B - T.rgba[r4+2])*k; }
        T.rgba[r4+3] = 255; T.w[q] = Math.min(2, W0 + w); any = true;
      } }
    if (any) T.dirty = true;
  }
}
function tileCanvas(T){ const c = new OffscreenCanvas(TP, TP); c.getContext('2d').putImageData(new ImageData(T.rgba.slice(), TP, TP), 0, 0); return c; }
// Send changed tiles to the map; put far-away tiles away (IndexedDB) so memory stays bounded.
async function flushTiles(near, all){
  const out = [], tr = [];
  for (const T of tiles.values()){ if (!T.dirty) continue; T.dirty = false; T.unsaved = true; if (!S.show) continue;   // the map draws the road itself; the photo is only looked through for arrows and words
    const bm = tileCanvas(T).transferToImageBitmap(); out.push({key: T.i+','+T.j, i:T.i, j:T.j, size: TS, bm}); tr.push(bm); }
  if (out.length) postMessage({type:'tiles', tiles: out}, tr);
  if (all){ for (const T of [...tiles.values()]) await saveTile(T, true); return; }
  if (tiles.size > 40 && near){
    for (const T of [...tiles.values()]){ const d = Math.hypot((T.i+0.5)*TS - near.e, (T.j+0.5)*TS - near.n); if (d > 80 && tileClock - T.used > 8) await saveTile(T, true); } }
}
async function saveTile(T, drop){
  if (T.unsaved !== false){ const blob = await tileCanvas(T).convertToBlob({type:'image/png'}); await put('tile:'+S.key+':'+T.i+','+T.j, {blob, i:T.i, j:T.j, size:TS}); T.unsaved = false; }
  if (drop) tiles.delete(T.i+','+T.j);
}

// ---------------- forward speed from the road texture ----------------
// A top-down strip of the road ahead (6–22 m, ±5 m) in the car's own frame. Between two frames the road slides
// toward the car by exactly the distance driven; correlating the strips' along-road texture measures it.
const BF0 = 6, BF1 = 22, BS = 0.1, BR = 5, BRS = 0.2, BN = Math.round((BF1-BF0)/BS), BM = Math.round(2*BR/BRS)+1;
function bevStrip(job){
  const {cam, pose, sc, px, iw, ih, grid} = job, proj = projector(cam, pose), o = {u:0, v:0}, G = new Float32Array(BN*BM).fill(NaN);
  const lum = p => px[p]*0.3 + px[p+1]*0.55 + px[p+2]*0.15;
  for (let i=0;i<BN;i++){ const f = BF0 + i*BS;
    for (let j=0;j<BM;j++){ const r = -BR + j*BRS;
      if (!proj(f, r, o) || o.u < 1 || o.v < 1 || o.u >= cam.vw-1 || o.v >= cam.vh-1) continue;
      if (grid[Math.floor(o.v/cam.vh*GH)*GW + Math.floor(o.u/cam.vw*GW)]) continue;
      const su = o.u*sc - 0.5, sv = o.v*sc - 0.5, ix = Math.max(0, Math.min(iw-2, su|0)), iy = Math.max(0, Math.min(ih-2, sv|0)), fx = Math.min(1, Math.max(0, su-ix)), fy = Math.min(1, Math.max(0, sv-iy));
      const p0 = (iy*iw+ix)*4, p2 = p0+iw*4;
      G[i*BM+j] = Math.log(lum(p0)*(1-fx)*(1-fy) + lum(p0+4)*fx*(1-fy) + lum(p2)*(1-fx)*fy + lum(p2+4)*fx*fy + 6);
    } }
  // along-road gradient: light falling off with distance is smooth, paint edges and cracks are sharp
  const D = new Float32Array(BN*BM).fill(NaN);
  for (let i=1;i<BN-1;i++) for (let j=0;j<BM;j++){ const a = G[(i+1)*BM+j], b = G[(i-1)*BM+j]; if (a === a && b === b) D[i*BM+j] = a - b; }
  return D;
}
function matchStrips(A, B, kmin, kmax){   // B[i] ↔ A[i+k]; score for every shift from 0
  const sc = [];
  for (let k=0; k<=kmax; k++){ let best = -2;
    for (let l=-1; l<=1; l++){ let sab=0, saa=0, sbb=0, sa=0, sb=0, n=0;
      for (let i=1; i+k<BN-1; i++){ const ia = (i+k)*BM, ib = i*BM;
        for (let j=Math.max(0,-l); j<BM && j+l<BM; j++){ const a = A[ia+j+l], b = B[ib+j]; if (a !== a || b !== b) continue; sab += a*b; saa += a*a; sbb += b*b; sa += a; sb += b; n++; } }
      if (n < 300) continue;
      const r = (sab - sa*sb/n)/Math.sqrt(Math.max(1e-9, (saa - sa*sa/n)*(sbb - sb*sb/n))); if (r > best) best = r; }
    sc.push(best); }
  // Anything fixed to the car (glare, the headlight pool, reflections) scores best at zero shift and fades
  // off from there; the road's own shift is a separate local peak further out. Take the strongest such peak.
  let bi = -1, bv = -2, prom = 0;
  for (let k=Math.max(kmin, 3); k<sc.length-1; k++){ const v = sc[k]; if (v <= -1) continue;
    let isMax = true; for (let d=1; d<=3; d++){ if ((sc[k-d] ?? -2) > v || (k+d < sc.length && sc[k+d] > v)) { isMax = false; break; } }
    if (!isMax) continue;
    let lo = v; for (let d=1; d<=10 && k-d >= 0; d++) lo = Math.min(lo, sc[k-d]);
    const pr = v - lo; if (pr < 0.04) continue;
    if (v > bv){ bv = v; bi = k; prom = pr; } }
  let off = 0; if (bi > 0 && bi < sc.length-1){ const a = sc[bi-1], b = sc[bi], c = sc[bi+1], den = a - 2*b + c; if (den < 0) off = 0.5*(a - c)/den; }
  let second = -2; if (bi >= 0) sc.forEach((v,i) => { if (i >= 3 && Math.abs(i-bi) > 6 && v > second) second = v; });
  return {k: bi + off, r: bv, second, prom, edge: bi < 0, sc};
}
function speedFrom(job){
  const D = bevStrip(job), prev = S.prevBev; S.prevBev = {t: job.t, D};
  if (!prev) return;
  const dt = job.t - prev.t; if (!(dt > 0.05 && dt < 1.2)) return;
  const kmin = 4, kmax = Math.min(BN - 40, Math.round(Math.min(42*dt, 11)/BS));
  if (kmax <= kmin + 4) return;
  const m = matchStrips(prev.D, D, kmin, kmax), v = m.k*BS/dt;
  const ok = !m.edge && m.r > 0.2 && m.prom > 0.06 && m.r > m.second + 0.03;
  S.speeds.push({t: job.t, v, q: m.r, ok});
  if (ok){ S.vHist.push(v); if (S.vHist.length > 15) S.vHist.shift(); }
  // only trusted when the readings agree with each other (solid lines at night, or dashes passing at a multiple of
  // their spacing, give no usable reading; then the app keeps its assumed speed)
  if (S.vHist.length >= 6){ const md = median(S.vHist), mad = median(S.vHist.map(x => Math.abs(x - md)));
    if (mad < md*0.15 && md > 2) S.vSeen = S.vSeen == null ? md : S.vSeen + (md - S.vSeen)*0.35; }
  if (S.useV) S.v = S.vSeen;
  postMessage({type:'speed', v: S.v, seen: S.vSeen, q: +m.r.toFixed(2), raw: +v.toFixed(1)});
}

// ---------------- pictures from the camera ----------------
let lastKfT = -1e9, kfIdx = 0;
async function onImg(m){
  const t0 = performance.now(), bm = m.bm, iw = bm.width, ih = bm.height;
  const c = new OffscreenCanvas(iw, ih), x = c.getContext('2d', {willReadFrequently:true}); x.drawImage(bm, 0, 0); bm.close();
  const px = x.getImageData(0, 0, iw, ih).data, grid = badGrid(m);
  staticMask(px, iw, ih, grid);
  const job = {t: m.t, cam: m.cam, pose: m.pose, sc: m.sc, px, iw, ih, grid, base: m.base, yaw: m.yaw||0, night: !!m.night};
  job.gain = roadGain(job);
  speedFrom(job);
  // keep a keyframe for the detailed pass after the drive (about two a second)
  if (S.source === 'video' && m.t - lastKfT >= 0.38){   // (a live drive is painted with its final poses already)
    lastKfT = m.t;
    const blob = await c.convertToBlob({type:'image/jpeg', quality:0.8});
    const meta = {t: m.t, cam: m.cam, pose: m.pose, sc: m.sc, base: m.base, yaw: m.yaw||0, grid, gain: job.gain, night: job.night, iw, ih};
    const k = 'kf:'+S.key+':'+String(kfIdx++).padStart(6, '0');
    S.kf.push({k, t: m.t}); put(k, {blob, meta});
  }
  // paint once this frame's pose is final (video: when the next frame starts); live poses are final already
  S.pending.push(job); await paintPending(false);
  postMessage({type:'imgdone', ms: +(performance.now()-t0).toFixed(1)});
}
function roadGain(job){
  // median brightness of the road right ahead → lift dim (night) pictures toward a readable grey
  const {cam, pose, sc, px, iw, ih, grid} = job, proj = projector(cam, pose), o = {u:0,v:0}, L = [];
  for (let f=5; f<=16; f+=1.5) for (let r=-3; r<=3; r+=0.75){ if (!proj(f, r, o)) continue; if (o.u < 0 || o.v < 0 || o.u >= cam.vw || o.v >= cam.vh) continue; if (grid[Math.floor(o.v/cam.vh*GH)*GW + Math.floor(o.u/cam.vw*GW)]) continue;
    const p = (Math.min(ih-1, Math.floor(o.v*sc))*iw + Math.min(iw-1, Math.floor(o.u*sc)))*4; L.push(px[p]*0.3 + px[p+1]*0.55 + px[p+2]*0.15); }
  const md = median(L); return md == null ? 1 : Math.max(0.85, Math.min(3, 75/Math.max(8, md)));
}
function poseAtT(t){
  const F = S.frames; if (!F.length) return null;
  if (t > F[F.length-1].t + 1e-6) return null;
  let lo = 0, hi = F.length-1; while (lo < hi){ const mid = (lo+hi)>>1; if (F[mid].t < t - 1e-6) lo = mid+1; else hi = mid; }
  const B = F[lo]; if (Math.abs(B.t - t) < 1e-6 || lo === 0) return B.pose;
  const A = F[lo-1], k = (t - A.t)/(B.t - A.t);
  return {e: A.pose.e + (B.pose.e-A.pose.e)*k, n: A.pose.n + (B.pose.n-A.pose.n)*k, hd: A.pose.hd + Math.atan2(Math.sin(B.pose.hd-A.pose.hd), Math.cos(B.pose.hd-A.pose.hd))*k};
}
async function paintPending(force){
  while (S.pending.length){
    const job = S.pending[0];
    let base = S.source === 'video' ? poseAtT(job.t) : null;
    if (base) base = {e: base.e, n: base.n, hd: base.hd + job.yaw};
    if (!base){ if (!force && S.pending.length < 4 && S.source === 'video') return; base = job.base; }
    S.pending.shift(); tileClock++;
    job.lines = linesAt(job.t);
    await paint(job, base); job.px = null;
  }
}

// ---------------- what each look saw, kept for the pass after the drive ----------------
// As plain objects a look is about 5 kB, and an hour of driving has thirty thousand of them. Packed into one array of numbers it is 0.4 kB.
class Look {
  constructor(t, pose, odo, lines, open, h){ this.h = h || null; this.t = t; this.pose = pose; this.odo = odo; this.open = open; this.lines = lines; }
  set lines(A){ const o = [A.length], spans = S => { if (!S){ o.push(-1); return; } o.push(S.length); for (const [a, z] of S) o.push(a, z); };
    for (const L of A){ const id = L.id == null ? -1 : L.id; o.push(id < 0 ? -1 : Math.floor(id/1e5), id < 0 ? 0 : id % 1e5, L.a, L.b, L.c, L.f0, L.f1, L.n || 0, (L.d ? 1 : 0) + (L.y ? 2 : 0) + (L.k||0)*4 + (L.q||0)*16 + (L.now == null ? 0 : L.now ? 64 : 128)); spans(L.paint); spans(L.bare); spans(L.blind); spans(L.known ? [L.known] : null); }
    this.v = Float32Array.from(o); }
  get lines(){ const v = this.v, out = []; let k = 1; const spans = () => { const n = v[k++]; if (n < 0) return null; const S = []; for (let i=0;i<n;i++){ S.push([v[k], v[k+1]]); k += 2; } return S; };
    for (let i=0;i<v[0];i++){ const f = v[k+8], L = {id: v[k] < 0 ? null : v[k]*1e5 + v[k+1], a: v[k+2], b: v[k+3], c: v[k+4], f0: v[k+5], f1: v[k+6], n: v[k+7], d: f & 1, y: f >> 1 & 1, k: f >> 2 & 3, q: f >> 4 & 3}; if (f & 192) L.now = f & 64 ? 1 : 0; k += 9; L.paint = spans(); L.bare = spans(); L.blind = spans(); const K = spans(); L.known = K && K[0]; out.push(L); }
    return out; }
  set open(A){ this.o = A && A.length ? Float32Array.from(A.flatMap(g => g.p.flat())) : null; }   // each: 4 points (ahead, right)
  // every distance was measured with the camera's height as it was known then: put them in the scale of the true height
  scale(k){ const S = A => A ? A.map(p => p.map(x => x*k)) : null; this.lines = this.lines.map(L => ({...L, a: L.a*k, c: L.c/k, f0: L.f0*k, f1: L.f1*k, paint: S(L.paint), bare: S(L.bare), blind: S(L.blind), known: L.known ? L.known.map(x => x*k) : null})); this.open = this.open.map(g => ({gap: 1, p: S(g.p)})); }
  get open(){ const o = this.o, A = []; if (o) for (let i=0;i+7<o.length;i+=8) A.push({gap: 1, p: [0, 2, 4, 6].map(j => [o[i+j], o[i+j+1]])}); return A; }
}

// ---------------- lane markings: one track per painted line ----------------
function newTrack(){ return {id: S.nextId++, bins:new Map(), s0:1e9, from:null, cuts:0, last:null, lastS:-1e9, nObs:0, dv:0, yv:0, kv:0, fv:0, lv:0, qv:[0,0,0,0], seen:new Map(), paint:new Map(), keys:new Set(), known:null, ev:0, built:null, changed:true}; }
function lineSamples(L, pose){
  const sn = Math.sin(pose.hd), cs = Math.cos(pose.hd), fa = Math.max(L.f0, 4.5), fb = Math.min(L.f1, 22), out = [];   // near part only: a small heading error swings the far end sideways
  if (fb - fa < 2.5) return out;
  for (let f = Math.ceil(fa); f <= fb; f += 1){ const r = L.a + L.b*f + L.c*f*f; out.push({e: pose.e + f*sn + r*cs, n: pose.n + f*cs - r*sn, s: pose.s + f, f, r: Math.abs(r)}); }
  return out;
}
function trackDist(T, pts){
  const last = T.last; if (!last || !last.length) return 1e9;
  const s0 = last[0].s, ds = [];
  for (const p of pts){ const i = Math.round(p.s - s0); if (i < 0 || i >= last.length) continue; const q = last[i]; if (Math.abs(q.s - p.s) > 0.8) continue; ds.push(Math.hypot(q.e-p.e, q.n-p.n)); }
  if (ds.length >= 2) return median(ds);
  // no overlap (the line was missed for a few frames: far paint at night, a car over it). Paint runs parallel to
  // the road and the car follows the road, so a line keeps its sideways offset from the car's route through
  // bends: compare the two offsets, each measured from the route where that paint lies.
  if (!pts.length || last.length < 2 || pts[0].s - last[last.length-1].s > 30) return 1e9;
  const a = median(last.map(routeOff)), b = median(pts.map(routeOff));
  return a == null || b == null ? 1e9 : Math.abs(a - b) + 0.004*(pts[0].s - last[last.length-1].s);
}
// sideways offset (m, right +) of a point from the route, using the car's pose where the route passes that point
function routeOff(p){
  const F = S.frames; if (!F.length) return null;
  let lo = 0, hi = F.length-1; while (lo < hi){ const m = (lo + hi + 1) >> 1; if (F[m].pose.s <= p.s) lo = m; else hi = m - 1; }
  const q = F[lo].pose; return (p.e - q.e)*Math.cos(q.hd) - (p.n - q.n)*Math.sin(q.hd);
}
const isEdge = T => T.kv > T.lv*0.5;   // a track of the road's edge (curb or end of the pavement), not of paint: the two are never mixed
// the look taken at time t (or the one next to it: looks taken standing still are not kept)
function frameAt(t){ const F = S.frames; let lo = 0, hi = F.length - 1; if (hi < 0) return null; while (lo < hi){ const m = (lo + hi) >> 1; if (F[m].t < t - 1e-6) lo = m + 1; else hi = m; } const a = F[lo], b = F[lo-1], q = b && Math.abs(b.t - t) < Math.abs(a.t - t) ? b : a; return Math.abs(q.t - t) < 0.6 ? q : null; }
// Places where the road was seen to be open at the side (side streets, driveways): counted per square metre
function noteOpen(tracks, F, pose){ if (!F.open || !F.open.length) return; const O = tracks.open || (tracks.open = new Map()), sn = Math.sin(pose.hd), cs = Math.cos(pose.hd);
  for (const g of F.open) for (let i=0;i+1<g.p.length;i++){ const [a, b] = [g.p[i], g.p[i+1]], n = Math.max(1, Math.ceil(b[0] - a[0])); for (let k=0;k<n;k++){ const f = a[0] + (b[0]-a[0])*k/n, r = a[1] + (b[1]-a[1])*k/n, key = Math.round(pose.e + f*sn + r*cs) + ',' + Math.round(pose.n + f*cs - r*sn); O.set(key, (O.get(key)||0) + 1); } } }
const isOpen = (O, e, n) => { if (!O) return false; let c = 0; for (let i=-1;i<=1;i++) for (let j=-1;j<=1;j++) c += O.get(Math.round(e + i) + ',' + Math.round(n + j)) || 0; return c >= 3; };
const into = (T, b, e, n, w, r) => { let B = T.bins.get(b); if (!B){ T.bins.set(b, B = [0, 0, 0, 0]); if (b < T.s0) T.s0 = b; } B[0] += e; B[1] += n; B[2] += w; B[3] += r; };   // sums of place x weight, for each metre of the way (r: how far to the side of the car)
function addFrame(tracks, F, pose, live){
  const obs = []; if (!live) noteOpen(tracks, F, pose);
  for (const L of F.lines){ if (L.now === 0){ const T = tracks.find(T => T.keys.has(L.id)); if (T) knowPaint(T, L, pose); continue; } const pts = lineSamples(L, pose); if (pts.length >= 3) obs.push({L, pts}); }
  const pairs = [], byId = new Map(), own = new Set();
  // the road tracker numbers its lines: the same number is the same paint, wherever GPS puts it
  obs.forEach((o, oi) => { if (o.L.id == null) return; const T = tracks.find(T => T.keys.has(o.L.id)); if (T && !own.has(T)){ byId.set(oi, T); own.add(T); } });
  for (let oi=0; oi<obs.length; oi++) if (!byId.has(oi)) for (const T of tracks){ if (own.has(T) || isEdge(T) !== !!obs[oi].L.k || !!T.early !== !!obs[oi].L.pv) continue; if (pose.s - T.lastS > (obs[oi].L.k ? 8 : 30)) continue; const d = trackDist(T, obs[oi].pts); if (d < 0.8) pairs.push({oi, T, d}); }
  pairs.sort((a,b) => a.d - b.d);
  const usedO = new Set(), usedT = new Set(), assign = new Map(byId);
  for (const p of pairs){ if (usedO.has(p.oi) || usedT.has(p.T)) continue; usedO.add(p.oi); usedT.add(p.T); assign.set(p.oi, p.T); }
  obs.forEach((o, oi) => {
    let T = assign.get(oi); if (!T){ T = newTrack(); T.early = !!o.L.pv; tracks.push(T); }
    const L = o.L, len = o.pts.length, q = L.id != null ? 1 : Math.min(1, (L.n || 20)/20); if (L.id != null) T.keys.add(L.id);
    for (const p of o.pts){ const w = q/(1 + (p.f/12)**2), b = Math.floor(p.s); if (T.from == null || b >= T.from - 8) into(T, b, p.e*w, p.n*w, w, p.r*w); }
    T.last = o.pts; T.lastS = pose.s; T.nObs++; T.ev++; T.dv += (L.d ? 1 : 0)*len; T.yv += (L.y ? 1 : 0)*len; T.kv += (L.k ? 1 : 0)*len; T.fv += (L.k === 2 ? 1 : 0)*len; if (L.q) T.qv[L.q] += len; T.lv += len; T.changed = true;
    if (L.known){ knowPaint(T, L, pose); return; }
    // where paint actually is along the line (to draw the dashes where they really are)
    for (let f = Math.max(5, L.f0); f <= Math.min(18, L.f1); f += 0.5){ const b = Math.floor(pose.s + f);
      T.seen.set(b, (T.seen.get(b)||0) + 1);
      if (!L.paint || L.paint.some(([a, z]) => f >= a - 0.3 && f <= z + 0.3)) T.paint.set(b, (T.paint.get(b)||0) + 1); }
  });
}
// What the road tracker found out about a line's paint near the car: painted, bare, or not known (a car stood there).
// The last word counts: it was said from closest by. T.known: 1 painted, 2 the gap of a dash, 0 bare for long (the line stops)
function knowPaint(T, L, pose){ if (!L.known) return; const K = T.known || (T.known = new Map()), inA = (A, x) => !!A && A.some(([a, z]) => x > a && x < z);
  for (let b = Math.floor(pose.s - 8); b <= pose.s + 14; b++){ const x = b + 0.5 - pose.s; if (x < L.known[0] || x > L.known[1] || inA(L.blind, x)) continue;
    const v = inA(L.paint, x) ? 1 : inA(L.bare, x) ? 0 : 2; if (K.get(b) !== v){ K.set(b, v); T.changed = true; } T.seen.set(b, 1); T.paint.set(b, v === 1 ? 1 : 0); } }
const DASH = 12.19, stylized = (s, ph = 1.5) => { const u = (((s - ph + 1.52) % DASH) + DASH) % DASH; return u < 3.05 ? 1 : 0; };   // the standard dash: 10 ft of paint, 30 ft bare. ph: where the middle of a dash lies
// What kind of line is it, place by place: solid (s), dashed (d) or dotted (t)? The road tracker told, metre by metre, where the paint is (T.known). A long
// stretch of paint is solid; strokes with gaps of 5 m and more are the usual dashes; short strokes with short gaps, four or more in a row, are a dotted line (a lane
// that ends or leaves). One line can be all of these on its way: dashes turn solid before a light, the edge line is dotted along an exit lane. Where too little was
// seen to tell, it is what most looks said it is (base). Writes p.ty on every point; returns where the dashes lie (ph), or undefined.
function typesOf(T, out, base){
  const K = T.known; for (const p of out) p.ty = base; if (!K || K.size < 10) return undefined;
  const runs = []; for (const b of [...K.keys()].sort((a, b) => a - b)){ const v = K.get(b), z = runs[runs.length-1]; if (z && b === z[1] + 1 && z[2] === v) z[1] = b; else runs.push([b, b, v]); }
  const len = r => r[1] - r[0] + 1, touch = i => i > 0 && i < runs.length && runs[i][0] === runs[i-1][1] + 1, say = new Map(), put = (r, t) => { for (let b=r[0];b<=r[1];b++) say.set(b, t); }, stroke = i => i < runs.length && runs[i][2] === 1 && len(runs[i]) <= 2;
  for (let i=0;i<runs.length;){ let j = i; if (stroke(i)) while (touch(j+1) && runs[j+1][2] === 2 && len(runs[j+1]) <= 4 && touch(j+2) && stroke(j+2)) j += 2; if (j >= i + 6) for (let k=i;k<=j;k++) put(runs[k], 't'); i = Math.max(i + 1, j); }
  const mids = []; runs.forEach((r, i) => { if (r[2] !== 1 || say.has(r[0])) return; const l = len(r), wide = k => k >= 0 && k < runs.length && (k < i ? touch(i) : touch(k)) && runs[k][2] === 2 && len(runs[k]) >= 5;
    if (l >= 7) put(r, 's'); else if (l <= 5 && (wide(i-1) || wide(i+1))){ put(r, 'd'); for (const k of [i-1, i+1]) if (wide(k)) put(runs[k], 'd'); if (l >= 2 && l <= 4) mids.push((r[0] + r[1] + 1)/2); } });
  if (!say.size) return undefined;
  const know = [...say.keys()].sort((a, b) => a - b); let i = 0; const at = s => { const b = Math.floor(s); while (i < know.length - 1 && Math.abs(know[i+1] - b) <= Math.abs(know[i] - b)) i++; return Math.abs(know[i] - b) <= 40 ? say.get(know[i]) : base; };
  for (const p of out) p.ty = at(p.s);
  // a stretch too short to be sure of is what the line is around it
  for (;;){ const S = []; out.forEach((p, k) => { const z = S[S.length-1]; if (z && z.ty === p.ty) z.b = k; else S.push({a: k, b: k, ty: p.ty}); }); if (S.length < 2) break; let w = null; const m = q => out[q.b].s - out[q.a].s + 1; for (const q of S) if (m(q) < (q.ty === 'd' ? 15 : 10) && (!w || m(q) < m(w))) w = q; if (!w) break;
    const k = S.indexOf(w), l = S[k-1], r = S[k+1], ty = !l || r && m(r) > m(l) ? r.ty : l.ty; for (let q=w.a;q<=w.b;q++) out[q].ty = ty; }
  let c = 0, s = 0; for (const x of mids){ c += Math.cos(x/DASH*2*Math.PI); s += Math.sin(x/DASH*2*Math.PI); } return mids.length >= 2 && Math.hypot(c, s) > 0.7*mids.length ? Math.atan2(s, c)/(2*Math.PI)*DASH : undefined;
}
// a line that changes its kind on the way becomes one line for each kind; the pieces touch
function byType(L){
  const P = L.pts, of = (ty, more) => ({...L, ty, dashed: ty !== 's', dot: ty === 't', ...more}), first = P.find(p => p && p.ty); if (L.curb || !first) return [L];
  const out = []; let i = 0; while (i < P.length){ const ty = (P[i] && P[i].ty) || first.ty; let j = i; while (j + 1 < P.length && (!P[j+1] || !P[j+1].ty || P[j+1].ty === ty)) j++;
    const end = Math.min(P.length, j + 2); if (end - i >= 2 || !out.length) out.push(of(ty, {pts: P.slice(i, end), paint: L.paint && L.paint.slice(i, end), id: out.length && L.id != null ? L.id + '-' + out.length : L.id, bare0: i ? false : L.bare0, bare1: end < P.length ? false : L.bare1})); i = j + 1; }
  return out; }
// ---- the road laid out flat (carpet.js) ----
// Its strokes lie beside the way driven: s metres along it, x to the right. SK.T says when the car passed s; from the finished route follows where that was.
const SK = {C: null, T: [], L: [], N: [], last: 0};
function carpetReset(){ SK.C = typeof CARPET !== 'undefined' ? CARPET.make() : null; SK.T = SK.C ? SK.C.T : []; SK.L = []; SK.N = []; SK.last = 0;
  // how many looks saw a place: every 80 cm along, 50 cm across, laid by in blocks of 64 rows (50 bytes each, the last one says that the row is there)
  if (SK.C) SK.C.known = (i, N) => { if (i % 4 || i < 0) return; const r = i/4, b = r >> 6, a = SK.N[b] || (SK.N[b] = new Uint8Array(3200)), o = (r & 63)*50; for (let k=0;k<49;k++) a[o+k] = N[Math.min(480, k*10)]; a[o+49] = 1; }; }
function carpetLook(q){ if (!SK.C) return; const u = SK.C.lay(q); SK.last = q.r0 + q.n; SK.L.push(...SK.C.done(u)); }
// The lines of one stretch, put right by the strokes. R: the road's own line there; F, poses: the looks and where they were taken, i0 to i1
function onCarpet(R, lines, F, poses, i0, i1, stats){
  const T = SK.T; SK.says = null; if (!SK.L.length || T.length < 2 || i1 - i0 < 3) return lines; const Q = []; let k = 0;   // Q: [s, e, n, heading, d of the car itself] along this stretch
  for (let i=i0;i<i1;i++){ const t = F[i].t*1000; if (t < T[0][0] - 50 || t > T[T.length-1][0] + 50) continue; while (k < T.length - 2 && T[k+1][0] <= t) k++; const a = T[k], b = T[k+1], s = a[1] + (b[1] - a[1])*Math.max(0, Math.min(1, (t - a[0])/((b[0] - a[0]) || 1))), p = poses[i]; if (Q.length && s <= Q[Q.length-1][0]) continue; Q.push([s, p.e, p.n, p.hd]); }
  if (Q.length < 3) return lines; const S0 = Q[0][0], S1 = Q[Q.length-1][0]; const lie = (s, x) => { let lo = 0, hi = Q.length - 1; while (hi - lo > 1){ const m = (lo + hi) >> 1; if (Q[m][0] <= s) lo = m; else hi = m; } const a = Q[lo], b = Q[hi], u = (s - a[0])/(b[0] - a[0]), h = a[3] + (b[3] - a[3])*Math.max(0, Math.min(1, u)); return refProj(R, a[1] + (b[1] - a[1])*u + Math.cos(h)*x, a[2] + (b[2] - a[2])*u - Math.sin(h)*x); };
  const strokes = []; for (const q of SK.L){ const n = q.p.length/2; if (q.p[0] > S1 + 20 || q.p[n*2-2] < S0) continue; const p = []; for (let i=0;i<n;i++){ const s = q.p[i*2], x = q.p[i*2+1]; if (s < S0 || s > S1 + 20) continue; const z = lie(s, x); if (z.dd < 900) p.push([z.s, z.d, x]); } if (p.length >= 3){ p.sort((a, b) => a[0] - b[0]); strokes.push({k: q.k, y: q.y, w: q.w, v: q.v, p}); } }
  const car = new Map(), saw = new Map(), step = 4*CARPET.DS; for (let r = Math.max(0, Math.ceil(S0/step)); r*step <= S1 + 20; r++){ const b = SK.N[r >> 6], o = (r & 63)*50; if (!b || !b[o+49]) continue; const z = lie(r*step, 0), m = Math.round(z.s); if (!car.has(m)){ car.set(m, z.d); saw.set(m, b.subarray(o, o + 49)); } } const pick = (M, s) => M.get(s) ?? M.get(s - 1) ?? M.get(s + 1);
  const seen = {x: (s, d) => { const c = pick(car, s); return c == null ? null : d - c; }, n: (s, d) => { const c = pick(car, s), a = pick(saw, s); if (c == null) return 0; const j = Math.round((d - c + 12)*2); return j < 1 || j > 47 ? 0 : Math.min(a[j-1], a[j], a[j+1]); }};
  const M = toRoad(R, lines), {lines: N, stats: st, bare, painted} = CARPET.lines(strokes, M, seen); SK.says = {bare, painted}; if (stats) stats.carpet = {strokes: strokes.length, ...st};
  return N.map(m => { const K = [...m.st.keys()].sort((a, b) => a - b), pts = K.map(s => { const p = m.st.get(s), q = refPoint(R, s, p.d); return {s: s + 0.5, e: q.e, n: q.n, r: p.r, inf: !!p.inf, ty: p.ty, c: p.c && Math.abs(p.x) < CARPET.SURE}; }); if (m.curb) return {...m, pts, paint: K.map(s => m.st.get(s).paint)};
    // solid, dashed or dotted, by what lies there
    const mine = pts.filter((p, i) => m.st.get(K[i]).c && !p.ty); let ph; if (mine.length){ let on = 0; for (const s of K) if (m.known.get(s) === 1) on++; ph = typesOf({known: m.known}, mine, on > mine.length*0.7 ? 's' : 'd'); } const base = m.dashed ? 'd' : 's'; for (const p of pts) if (!p.ty) p.ty = base;
    let nd = 0; for (const p of pts) nd += p.ty === 's' ? 0 : 1; return {...m, tid: m.id, dashed: nd > pts.length/2, measured: true, pts, paint: pts.map((p, i) => { const q = m.st.get(K[i]); return p.ty !== 'd' ? 1 : q.c ? q.paint : ph != null ? stylized(p.s, ph) : q.paint; })}; }); }
// A track's samples → smooth polyline(s) at 1 m steps, split where nothing was seen for a while.
function buildTrack(T, sigma, minObs, minLen){
  if (T.nObs < minObs) return null;
  const arr = []; for (const [b, B] of T.bins) if (B[2] > 0.05) arr.push({s: b + 0.5, e: B[0]/B[2], n: B[1]/B[2], w: B[2], r: B[3]/B[2]}); arr.sort((a, b) => a.s - b.s);
  if (arr.length < (T.from == null ? minLen : 2)) return null;
  let out = []; const R = Math.ceil(sigma*2.5);
  for (let i=0;i<arr.length;i++){ let se=0, sn=0, sw=0, sr=0;
    for (let j=Math.max(0,i-R); j<=Math.min(arr.length-1,i+R); j++){ const ds = arr[j].s - arr[i].s; if (Math.abs(ds) > R) continue; const w = arr[j].w*Math.exp(-ds*ds/(2*sigma*sigma)); se += arr[j].e*w; sn += arr[j].n*w; sr += arr[j].r*w; sw += w; }
    out.push({s: arr[i].s, e: se/sw, n: sn/sw, r: sr/sw}); }
  if (T.from != null) out = out.filter(p => p.s >= T.from);   // what lies further back is finished and on the map already
  const curb = T.kv > T.lv*0.5 && !(T.yv > T.lv*0.4), dashed = !curb && T.dv > T.lv*0.5, yellow = T.yv > T.lv*0.4;
  // a double line (two yellows side by side) seen as double over 40% of the stretch: solid pair, or a passing zone
  const qs = T.qv ? T.qv[1] + T.qv[2] + T.qv[3] : 0, double = yellow && qs > T.lv*0.4 ? ['solid', 'dashed-left', 'dashed-right'][[1,2,3].reduce((b, q) => T.qv[q] > T.qv[b] ? q : b, 1) - 1] : undefined;
  const ph = curb ? undefined : typesOf(T, out, dashed ? 'd' : 's');
  let measured = false;
  if (dashed){ let on = 0, tot = 0, flips = 0, prev = null;
    for (const p of out){ const sb = Math.floor(p.s), se = T.seen.get(sb)||0; if (!se){ prev = null; continue; } const v = (T.paint.get(sb)||0)/se >= 0.5; tot++; on += v; if (prev != null && v !== prev) flips++; prev = v; }
    measured = tot > 12 && on/tot > 0.15 && on/tot < 0.7 && flips >= tot/12; }
  // one track seen on both sides of a gap (the tracker linked them): fill gaps up to 30 m in a straight run,
  // marked as filled in; longer gaps split the line
  const segs = []; let cur = []; const K = T.known, bare = K ? (a, b) => { for (let s = Math.floor(a); s <= b; s++) if (K.get(s) === 0) return true; return false; } : () => false;
  for (const p of out){ const q = cur[cur.length-1];
    if (K && K.get(Math.floor(p.s)) === 0){ if (cur.length){ cur.bare1 = true; segs.push(cur); cur = []; } cur.bare0 = true; continue; }   // the paint really stops here
    if (q && p.s - q.s > 1.5 && bare(q.s, p.s)){ cur.bare1 = true; segs.push(cur); cur = []; cur.bare0 = true; }
    else if (q && p.s - q.s > (curb ? 7 : 30)){ segs.push(cur); cur = []; }   // a curb that is gone for longer is a side street or a driveway
    else if (q && p.s - q.s > 1.5) for (let s = q.s + 1; s < p.s - 0.5; s += 1){ const k = (s - q.s)/(p.s - q.s); cur.push({s, e: q.e + (p.e-q.e)*k, n: q.n + (p.n-q.n)*k, r: Math.max(p.r, q.r), inf: true, ty: k < 0.5 ? q.ty : p.ty}); }
    cur.push(p); }
  if (cur.length) segs.push(cur);
  const res = [];
  for (const sg of segs){ if (sg.length < (T.from != null && sg[0].s < T.from + 1 ? 2 : minLen)) continue;
    res.push({tid: T.id, bare0: !!sg.bare0, bare1: !!sg.bare1, pts: sg, dashed, yellow, curb, soft: curb && T.fv > T.kv*0.5, measured, double, ev: T.ev,
      paint: sg.map(p => { if (p.ty ? p.ty !== 'd' : !dashed) return 1; const k = K && K.get(Math.floor(p.s)); if (k) return k === 1 ? 1 : 0; if (p.inf || ph != null) return stylized(p.s, ph); if (measured){ const sb = Math.floor(p.s), se = T.seen.get(sb)||0; if (se) return (T.paint.get(sb)||0)/se >= 0.5 ? 1 : 0; } return stylized(p.s); })}); }
  return res;
}
// Two tracks that are really one painted line (lost for a moment, picked up again): merge them.
function mergeTracks(tracks, sNow, tol=0.55){
  const live = tracks.filter(T => T.nObs >= 2 && (sNow == null || T.lastS > sNow - 250));
  const pts = new Map(); for (const T of live){ const b = buildTrack(T, 1.5, 1, 1); const m = new Map(); if (b) for (const sg of b) for (const p of sg.pts) m.set(Math.floor(p.s), p); pts.set(T, m); }
  for (let a=0; a<live.length; a++){ const A = live[a]; if (A.dead) continue;
    for (let b=a+1; b<live.length; b++){ const B = live[b]; if (B.dead || isEdge(A) !== isEdge(B) || !A.early !== !B.early) continue;
      const ma = pts.get(A), mb = pts.get(B), ds = [];
      for (const [k, p] of mb){ const q = ma.get(k); if (q) ds.push(Math.hypot(q.e-p.e, q.n-p.n)); }
      if (ds.length >= 5 && median(ds) < tol){
        if (B.from != null) A.from = Math.max(A.from ?? -1e9, B.from); A.cuts += B.cuts; for (const [b, q] of B.bins) if (A.from == null || b >= A.from - 8) into(A, b, q[0], q[1], q[2], q[3]);
        A.nObs += B.nObs; A.ev += B.ev; A.dv += B.dv; A.yv += B.yv; A.kv += B.kv; A.fv += B.fv||0; A.lv += B.lv; if (B.qv) for (let q=1;q<4;q++) A.qv[q] += B.qv[q];
        for (const [k,v] of B.seen) A.seen.set(k, (A.seen.get(k)||0)+v); for (const [k,v] of B.paint) A.paint.set(k, (A.paint.get(k)||0)+v);
        for (const [k,p] of mb) if (!ma.has(k)) ma.set(k, p);
        for (const k of B.keys) A.keys.add(k); if (B.known){ if (!A.known) A.known = new Map(); for (const [k,v] of B.known) if (v || !A.known.has(k)) A.known.set(k, v); }
        if (B.lastS > A.lastS){ A.last = B.last; A.lastS = B.lastS; }
        B.dead = true; A.changed = true; } } }
  return tracks.filter(T => !T.dead);
}
function pack(L, extra){
  const n = L.pts.length, pts = new Float32Array(n*2), paint = new Uint8Array(n), inf = new Uint8Array(n);
  L.pts.forEach((p, i) => { pts[i*2] = p.e; pts[i*2+1] = p.n; paint[i] = L.paint ? L.paint[i] : 1; inf[i] = p.inf ? 1 : 0; });
  return {id: L.id || ('t'+RUN+'_'+L.tid), pts, paint, inf, yellow: !!L.yellow, dashed: !!L.dashed, dot: L.dot || undefined, curb: !!L.curb, soft: L.soft || undefined, double: L.double || undefined, ev: L.ev||1, conf: L.conf != null ? +L.conf.toFixed(2) : Math.min(1, (L.ev||1)/10), ...extra};
}
// What lies far enough behind the car won't change any more: it goes to the map once, as a finished piece, and is forgotten here, so the work
// stays the same after an hour as after a minute. Each piece decides for itself whether it is dashed, yellow, double: a line may change on its way.
const KEEP = 250, RUN = Date.now().toString(36);   // RUN: the names of the lines are told apart from those of earlier days
function settle(T, sNow, ended){
  const all = T.lastS < sNow - KEEP, cut = all ? Infinity : Math.floor(sNow - KEEP); if (!all && Math.max(T.s0, T.from ?? -1e9) > cut - 120) return false;
  for (const L of buildTrack(T, 2, 3, 8) || []){ const k = L.pts.findIndex(p => p.s >= cut), n = k < 0 ? L.pts.length : k + 1; if (n < 2) continue; for (const Q of byType({...L, pts: L.pts.slice(0, n), paint: L.paint.slice(0, n)})) ended.push(pack({...Q, id: 't' + RUN + '_' + T.id + '_c' + T.cuts++})); }
  if (all) return true;
  T.from = cut; T.changed = true; for (const M of [T.bins, T.seen, T.paint, T.known]) if (M) for (const b of M.keys()) if (b < cut - 8) M.delete(b);
  for (const k of ['dv', 'yv', 'kv', 'fv', 'lv']) T[k] *= 0.4; T.qv = T.qv.map(x => x*0.4); return false;
}
function emitLive(force){
  const now = performance.now(); if (!force && (now - S.lastEmit < 700 || !S.dirty)) return;
  S.lastEmit = now; S.dirty = false; const t0 = performance.now();
  const sNow = S.frames.length ? S.frames[S.frames.length-1].pose.s : null;
  if ((S.mergeN = (S.mergeN||0) + 1) % 4 === 0 || force) S.tracks = mergeTracks(S.tracks, force ? null : sNow);
  // only what changed travels to the map (long drives would otherwise resend everything twice a second)
  const changed = [], ids = [], ended = []; if (sNow != null) S.tracks = S.tracks.filter(T => !settle(T, sNow, ended));
  for (const T of S.tracks){ const was = T.changed; if (was){ T.built = (buildTrack(T, 2, 3, 8) || []).flatMap(byType).map((L, i) => pack({...L, id: 't'+RUN+'_'+T.id+'_'+i})); T.changed = false; }
    for (const L of T.built){ ids.push(L.id); if (was) changed.push(L); } }
  postMessage({type:'lanes', changed, ids, ended, tracks: S.tracks.length, ms: +(performance.now()-t0).toFixed(1)});
}

// ---------------- the detailed pass after the drive ----------------
function smoothArr(a, sigma, wts){
  const n = a.length, out = new Float64Array(n), R = Math.ceil(sigma*2.5);
  for (let i=0;i<n;i++){ let s=0, w=0; for (let j=Math.max(0,i-R); j<=Math.min(n-1,i+R); j++){ const k = Math.exp(-((j-i)**2)/(2*sigma*sigma))*(wts ? wts[j] : 1); s += a[j]*k; w += k; } out[i] = w ? s/w : a[i]; }
  return out;
}
// The route over the whole drive: re-read the speed with hindsight (the start of a video used a guess), smooth
// single-frame jitter out of the turning and sideways steps, and integrate again. Live drives keep the GPS, smoothed.
function refineRoute(){
  const F = S.frames; if (F.length < 3) return F.map(f => ({...f.pose}));
  if (S.source !== 'video'){
    const e = smoothArr(F.map(f=>f.pose.e), 2), n = smoothArr(F.map(f=>f.pose.n), 2);
    let acc = F[0].pose.hd; const uh = F.map((f,i) => i ? (acc += Math.atan2(Math.sin(f.pose.hd - F[i-1].pose.hd), Math.cos(f.pose.hd - F[i-1].pose.hd))) : acc), h = smoothArr(uh, 2);
    let s = 0; return F.map((f, i) => { if (i) s += Math.hypot(e[i]-e[i-1], n[i]-n[i-1]); return {e:e[i], n:n[i], hd:h[i], s}; });
  }
  let good = S.useV ? S.speeds.filter(x => x.ok) : []; const vAll0 = median(good.map(x=>x.v)) || 0;
  if (good.length < 6 || median(good.map(x => Math.abs(x.v - vAll0))) > vAll0*0.15) good = [];   // readings disagree: keep the drive's own steps
  const vAll = good.length ? vAll0 : null;
  const vAt = t => { if (!good.length) return null; const near = good.filter(x => Math.abs(x.t - t) <= 1.6).map(x => x.v); return near.length >= 3 ? median(near) : vAll; };
  const ds = F.map((f, i) => { if (!i) return 0; const dt = f.t - F[i-1].t, v = vAt(f.t); return v != null && dt > 0 && dt < 3 ? v*dt : f.odo.ds; });
  // equal-weight smoothing keeps the total turn and sideways shift (the route ends where it ended), just less jittery
  const dsS = smoothArr(ds, 3), th = smoothArr(F.map(f => f.odo.th), 1.5), dx = smoothArr(F.map(f => f.odo.dx), 1.5);
  const out = []; let p = {...F[0].pose, s:0}; out.push({...p});
  for (let i=1;i<F.length;i++){ const d = F[i].t - F[i-1].t > 3 ? 0 : dsS[i], hm = p.hd + th[i]/2;
    p = {e: p.e + Math.sin(hm)*d + Math.cos(p.hd)*dx[i], n: p.n + Math.cos(hm)*d - Math.sin(p.hd)*dx[i], hd: p.hd + th[i], s: p.s + d}; out.push({...p}); }
  return out;
}
// Reference line along the road (the route, smoothed hard): every marking is measured as (along, sideways) from it.
function makeRef(poses){
  const e = smoothArr(poses.map(p=>p.e), 12), n = smoothArr(poses.map(p=>p.n), 12), R = [];
  let s = 0; for (let i=0;i<e.length;i++){ if (R.length){ const d = Math.hypot(e[i]-R[R.length-1].e, n[i]-R[R.length-1].n); if (d < 0.5) continue; s += d; } R.push({e:e[i], n:n[i], s}); }
  if (R.length >= 2){ const ext = (a, b, d) => { const L = Math.hypot(b.e-a.e, b.n-a.n)||1; return {e: b.e + (b.e-a.e)/L*d, n: b.n + (b.n-a.n)/L*d}; };
    R.unshift({...ext(R[1], R[0], 40), s: -40}); R.push({...ext(R[R.length-2], R[R.length-1], 60), s: R[R.length-1].s + 60}); }
  return R;
}
// the pieces of the reference line by where they lie (45 m squares), so a point is only held against those near it
const RG = 45, rkey = (a, b) => (a + 50000)*100003 + b + 50000, refGrid = R => { const G = new Map(); for (let i=0;i<R.length-1;i++){ const A = R[i], B = R[i+1], n = Math.max(1, Math.ceil(Math.hypot(B.e-A.e, B.n-A.n)/15)); let was = null; for (let j=0;j<=n;j++){ const k = rkey(Math.floor((A.e + (B.e-A.e)*j/n)/RG), Math.floor((A.n + (B.n-A.n)*j/n)/RG)); if (k === was) continue; was = k; const L = G.get(k); if (!L) G.set(k, [i]); else if (L[L.length-1] !== i) L.push(i); } } return G; };
function refProj(R, e, n){   // nearest point on the reference: {s, d (right of travel positive), dd}; dd 1e18: nowhere near
  let best = {dd: 1e18, s: 0, d: 0}; const G = R.grid || (R.grid = refGrid(R)), ca = Math.floor(e/RG), cb = Math.floor(n/RG);
  for (let x=-1;x<=1;x++) for (let y=-1;y<=1;y++) for (const i of G.get(rkey(ca + x, cb + y)) || []){ const A = R[i], B = R[i+1], ve = B.e-A.e, vn = B.n-A.n, L2 = ve*ve + vn*vn || 1e-9;
    const k = Math.max(0, Math.min(1, ((e-A.e)*ve + (n-A.n)*vn)/L2)), pe = A.e + ve*k, pn = A.n + vn*k, dd = (e-pe)**2 + (n-pn)**2;
    if (dd < best.dd){ const L = Math.sqrt(L2); best = {dd, s: A.s + (B.s-A.s)*k, d: ((e-pe)*vn - (n-pn)*ve)/L}; } }
  return best;
}
function refPoint(R, s, d){
  let lo = 0, hi = R.length-1; if (s <= R[0].s) hi = 1; else if (s >= R[hi].s) lo = hi-1; else { while (hi - lo > 1){ const m = (lo+hi)>>1; if (R[m].s <= s) lo = m; else hi = m; } }
  const A = R[lo], B = R[lo+1] || R[lo], L = Math.hypot(B.e-A.e, B.n-A.n) || 1, k = (s - A.s)/((B.s - A.s) || 1), te = (B.e-A.e)/L, tn = (B.n-A.n)/L;
  return {e: A.e + (B.e-A.e)*k + tn*d, n: A.n + (B.n-A.n)*k - te*d};
}
function toRoad(R, lines){
  return lines.map(L => {
    const st = new Map();
    for (let i=0;i<L.pts.length;i++){ const p = L.pts[i], q = refProj(R, p.e, p.n), k = Math.round(q.s); if (!st.has(k)) st.set(k, {d: q.d, r: p.r, paint: L.paint ? L.paint[i] : 1, inf: !!p.inf, ty: p.ty || (L.dashed ? 'd' : 's')}); }
    const ks = [...st.keys()].sort((a,b)=>a-b);
    return {id: L.id, bare0: L.bare0, bare1: L.bare1, st, s0: ks[0], s1: ks[ks.length-1], yellow: L.yellow, dashed: L.dashed, curb: L.curb, soft: L.soft, double: L.double, ev: L.ev};
  }).filter(m => m.st.size >= 3);
}
const dAt = (m, s) => { const p = m.st.get(s); return p ? p.d : null; };
const dMed = m => median([...m.st.values()].map(p => p.d));
function endSlope(m, atEnd){
  const ks = [...m.st.keys()].sort((a,b)=>a-b), seg = atEnd ? ks.slice(-12) : ks.slice(0, 12); if (seg.length < 3) return 0;
  return (m.st.get(seg[seg.length-1]).d - m.st.get(seg[0]).d)/Math.max(1, seg[seg.length-1] - seg[0]);
}
// The lines of one road run along with each other. Seen from far to the side, or while the car changes lanes, each one is measured with errors of its own (a tenth of a degree of tilt moves a line 12 m
// to the side by 30 cm), but how far they lie from each other hardly changes. So the road's shape (c: how far it swings away from the way driven) is taken from what was seen from close by, and each line
// keeps its distance from it (O), averaged over as long a stretch as fits: a line that really moves over (a turn lane opens, a ramp leaves) differs from that average by more than its uncertainty; there
// it is followed closely. Returns the shape, for the gaps: at(s) -> how far the road swings there, null where no line was seen.
// The shape is added up from metre to metre, each step the common step of the lines that are there before AND after it. So it makes no jump where lines begin or end: at a junction, or where the paint
// stops, the few that go on would otherwise be pulled half a metre aside by those that do not.
const SCALES = [2, 5, 12, 25, 50];
function blur(v, w, h){ const n = v.length; let A = new Float64Array(n), B = Float64Array.from(w); for (let i=0;i<n;i++) A[i] = w[i] ? v[i]*w[i] : 0; const pass = X => { const Y = new Float64Array(n); let q = 0; for (let i=0;i<Math.min(n, h);i++) q += X[i]; for (let i=0;i<n;i++){ if (i + h < n) q += X[i+h]; if (i - h - 1 >= 0) q -= X[i-h-1]; Y[i] = q; } return Y; };
  for (let k=0;k<3;k++){ A = pass(A); B = pass(B); } const O = new Float64Array(n); for (let i=0;i<n;i++) O[i] = B[i] > 1e-9 ? A[i]/B[i] : NaN; return O; }
function steady(M){
  const L = M.filter(m => m.st.size >= 6); if (!L.length) return null; const a = Math.min(...L.map(m => m.s0)), n = Math.max(...L.map(m => m.s1)) - a + 1, K = L.length; if (n > 20000) return null;
  const D = [], G = [], E = []; for (const m of L){ const d = new Float64Array(n), g = new Float64Array(n), e = new Float64Array(n); for (const [s, p] of m.st){ const i = s - a, q = (m.curb ? 0.12 : 0.05) + 0.035*(p.r ?? 3); d[i] = p.d; e[i] = q; g[i] = (p.inf ? 0.02 : 1)/(q*q); } D.push(d); G.push(g); E.push(e); }
  const c = new Float64Array(n), has = new Uint8Array(n), O = L.map(() => new Float64Array(n)), I0 = L.map(m => m.s0 - a), I1 = L.map(m => m.s1 - a);
  for (let i=0;i<n;i++){ let w = 0; for (let k=0;k<K;k++) w += G[k][i]; has[i] = w > 0.5 ? 1 : 0; }
  // the common step: what most lines do counts; one that veers off by itself (a ramp, a turn lane that opens) hardly does
  { const A = []; for (let i=0;i+1<n;i++){ A.length = 0; let t = 0; for (let k=0;k<K;k++){ const g = Math.min(G[k][i], G[k][i+1]); if (!g) continue; let x = i, y = i + 1; while (x > I0[k] && i - x < 5 && G[k][x-1]) x--; while (y < I1[k] && y - i < 6 && G[k][y+1]) y++; A.push([(D[k][y] - D[k][x])/(y - x), g, D[k][i+1] - D[k][i], E[k][i]]); t += g; }
      if (!A.length){ c[i+1] = c[i]; continue; } A.sort((p, q) => p[0] - q[0]); let u = 0, q = 0; while (q < A.length - 1 && u + A[q][1] < t/2) u += A[q++][1]; const m = A[q][0]; let x = 0, w = 0; for (const p of A){ const v = (p[0] - m)/(0.01 + 0.12*p[3]), g = p[1]/(1 + v*v)**2; x += g*p[2]; w += g; } c[i+1] = c[i] + x/w; } }
  // each line's distance from the shape
  const dist = () => { for (let k=0;k<K;k++){ const i0 = I0[k], i1 = I1[k] + 1, v = new Float64Array(i1 - i0), g = G[k].subarray(i0, i1), e = E[k].subarray(i0, i1); for (let i=i0;i<i1;i++) v[i-i0] = D[k][i] - c[i];
      if (L[k].curb){ const z = blur(midst(v, g, 25), Float64Array.from(g, x => x ? 1 : 0), 4); for (let i=0;i<z.length;i++) if (z[i] === z[i]) O[k][i0+i] = z[i]; continue; }   // the road's edge moves in real steps (the pavement's end becomes a curb, a bay for buses)
      const S = SCALES.map(h => blur(v, g, h)), pick = new Float64Array(i1 - i0), one = new Float64Array(i1 - i0).fill(1); for (let i=0;i<pick.length;i++){ let b = 0; for (let q=SCALES.length-1;q>0;q--){ let ok = true; for (let z=0;z<q && ok;z++) if (Math.abs(S[q][i] - S[z][i]) > 2*(e[i] || 0.3)) ok = false; if (ok){ b = q; break; } } pick[i] = b; }
      const P = blur(pick, one, 5); for (let i=0;i<pick.length;i++){ const z = Math.min(SCALES.length - 1, P[i]), q = Math.min(SCALES.length - 2, z|0); O[k][i0+i] = S[q][i] + (S[q+1][i] - S[q][i])*(z - q); } } };
  // what all of them still have in common belongs to the shape. A line counts less toward its ends: it comes in and goes out gently
  const common = () => { for (let i=0;i<n;i++){ let x = 0, w = 0; for (let k=0;k<K;k++){ let g = G[k][i]; if (!g) continue; const v = D[k][i] - O[k][i] - c[i], u = v/(2.5*E[k][i]); g *= Math.min(1, (Math.min(i - I0[k], I1[k] - i) + 1)/25)/(1 + u*u)**2; x += g*v; w += g; } if (w > 0) c[i] += x/w; } };
  for (let it=0;it<3;it++){ dist(); common(); }
  L.forEach((m, k) => { for (const [s, p] of m.st) p.d = c[s-a] + O[k][s-a]; m.o0 = O[k][m.s0-a]; m.o1 = O[k][m.s1-a]; });
  return {at: s => s >= a && s < a + n && has[s-a] ? c[s-a] : null}; }
// the running middle value (by weight) over h metres to each side: unlike an average it leaves a real step as sharp as it is
function midst(v, w, h){ const n = v.length, O = new Float64Array(n), A = []; for (let i=0;i<n;i++){ A.length = 0; let t = 0; for (let j=Math.max(0, i-h); j<=Math.min(n-1, i+h); j++) if (w[j]){ A.push([v[j], w[j]]); t += w[j]; } if (!A.length){ O[i] = v[i]; continue; } A.sort((a, b) => a[0] - b[0]); let c = 0, k = 0; while (k < A.length - 1 && c + A[k][1] < t/2) c += A[k++][1]; O[i] = A[k][0]; } return O; }
const slopeAt = (m, s) => { const a = m.st.get(s-3), b = m.st.get(s+3); return a && b ? (b.d - a.d)/6 : null; };
// Road common sense: join broken lines, put back missing lane lines at the usual spacing, carry lines on where
// the road obviously continues, and lay out the other direction of a confirmed two-way road.
function infer(R, M, stats, ctx, from = -1e9, to = 1e9){
  const occupied = (s, d, self, tol=0.8) => ctx.busy && (ctx.busy.get(s) || []).some(x => Math.abs(x - d) < Math.max(tol, 1.4)) || M.some(o => o !== self && o.st.has(s) && Math.abs(o.st.get(s).d - d) < tol);
  // 2. the usual lane width here
  const widths = [], sMin = Math.min(...M.map(m=>m.s0)), sMax = Math.max(...M.map(m=>m.s1));
  for (let s = Math.ceil(sMin); s <= sMax; s += 3){ const ds = M.filter(m => !m.curb).map(m => dAt(m, s)).filter(d => d != null).sort((a,b)=>a-b);
    for (let i=0;i+1<ds.length;i++){ const g = ds[i+1]-ds[i]; if (g > 2.6 && g < 4.6) widths.push(g); } }
  const LW = median(widths) || 3.6; stats.laneWidth = +LW.toFixed(2);
  // 0. what can't be a lane marking: short pieces lying inside a lane between two long lines (hood reflections,
  //    tar seams, skid marks), and pieces running across the others' direction
  const lenOf = m => m.s1 - m.s0, slopes = M.filter(m => lenOf(m) > 25).map(m => endSlope(m, true));
  const typSlope = median(slopes) ?? 0;
  for (let i=M.length-1;i>=0;i--){ const m = M[i]; if (m.curb || lenOf(m) > 30) continue;
    let inside = 0, tot = 0;
    for (const [s, p] of m.st){ tot++; const ds = M.filter(o => o !== m && lenOf(o) > 40).map(o => dAt(o, s)).filter(d => d != null);
      const l = Math.max(-1e9, ...ds.filter(d => d < p.d - 0.6)), r = Math.min(1e9, ...ds.filter(d => d > p.d + 0.6)); if (r - l < 5) inside++; }
    const crossing = lenOf(m) < 20 && Math.abs(endSlope(m, true) - typSlope) > 0.12;
    // a short piece off the lane grid (not a whole number of lanes from a long line beside it) is not a lane line
    const offs = M.filter(o => o !== m && lenOf(o) > 40).map(o => { const ds = []; for (const [s, p] of m.st){ const d = dAt(o, s); if (d != null) ds.push(Math.abs(p.d - d)); } return median(ds); }).filter(x => x != null);
    const offGrid = lenOf(m) < 20 && offs.length && offs.every(x => { const k = Math.round(x/LW); return k < 1 || Math.abs(x - k*LW) > 0.7; });
    if (offGrid){ M.splice(i, 1); stats.dropped = (stats.dropped||0) + 1; continue; }
    if (inside > tot*0.5 || crossing){ M.splice(i, 1); stats.dropped = (stats.dropped||0) + 1; } }
  // 1. join pieces of one line across gaps (cars in the way, worn paint) when the ends line up: a Hermite curve
  //    through the gap keeps the road's curvature. Ends that point apart (a ramp splitting off) are not joined.
  // A short piece seen only from far off cannot tell dashes from a solid line: it is what the long line is that it belongs to.
  // (ty: the kind of line at a point; a piece may have several)
  const mixed = X => { let t = null; for (const p of X.st.values()) if (t == null) t = p.ty; else if (t !== p.ty) return true; return false; };
  const alike = (A, B) => { if (mixed(A) || mixed(B) || A.st.get(A.s1).ty === B.st.get(B.s0).ty) return; const n = X => { let k = 0; for (const p of X.st.values()) if (!p.inf) k += (p.r ?? 3) < 6 ? 1 : 0.25; return k; }, a = n(A), b = n(B), [S, L] = a < b ? [A, B] : [B, A]; if (Math.min(a, b) > 12 || Math.max(a, b) < 3*Math.min(a, b)) return; const ty = (L === A ? A.st.get(A.s1) : B.st.get(B.s0)).ty; S.dashed = L.dashed; for (const [s, p] of S.st){ p.ty = ty; p.paint = ty === 'd' ? stylized(s) : 1; } };
  // how the road swings away from the way driven, from a to b (metres along it): where nothing shows it, evenly from what is known before to what is known after
  const way = (a, b) => { const n = b - a, W = new Float64Array(n + 1); if (!ctx.road) return W; let k0 = -1; for (let i=0;i<=n;i++){ const c = ctx.road.at(a + i); if (c == null) continue; if (k0 < 0) for (let j=0;j<i;j++) W[j] = c; else for (let j=k0+1;j<i;j++) W[j] = W[k0] + (c - W[k0])*(j - k0)/(i - k0); W[i] = c; k0 = i; } if (k0 >= 0) for (let j=k0+1;j<=n;j++) W[j] = W[k0]; return W; };
  const joinAll = () => { let joined = true;
  while (joined){ joined = false; M.sort((a,b) => a.s0 - b.s0);
    outer: for (const A of M){ for (const B of M){ if (A === B || B.s0 <= A.s1 || B.s0 - A.s1 > (A.curb || !ctx.road ? 80 : 160) || A.yellow !== B.yellow || !!A.curb !== !!B.curb || A.bare1 || B.bare0) continue;
      const gap = B.s0 - A.s1, mA = endSlope(A, true), mB = endSlope(B, false), dA = A.st.get(A.s1).d, dB = B.st.get(B.s0).d;
      if (!A.curb && ctx.road && A.o1 != null && B.o0 != null){ let k = 0; for (let s = A.s1+1; s < B.s0; s++) if (ctx.road.at(s) != null) k++;   // the lines beside it show how the road goes on: seen from there, both ends must lie at the same distance
        if (k > gap*0.7){ if (Math.abs(A.o1 - B.o0) > 0.45 + Math.min(80, gap)*0.008) continue; alike(A, B); const tA = A.st.get(A.s1).ty, tB = B.st.get(B.s0).ty; let e0 = dA - A.o1, s0 = A.s1; for (let s = A.s1+1; s < B.s0; s++){ const u = (s - A.s1)/gap; let c = ctx.road.at(s); if (c == null){ let z = s; while (z < B.s0 && ctx.road.at(z) == null) z++; const e1 = z < B.s0 ? ctx.road.at(z) : dB - B.o0; c = e0 + (e1 - e0)*(s - s0)/(z - s0); } else { e0 = c; s0 = s; } const ty = u < 0.5 ? tA : tB; A.st.set(s, {d: c + A.o1 + (B.o0 - A.o1)*(3*u*u - 2*u*u*u), paint: ty === 'd' ? stylized(s) : 1, inf: true, ty}); }
          for (const [s, p] of B.st) A.st.set(s, p); A.s1 = B.s1; A.o1 = B.o1; A.bare1 = B.bare1; A.ev += B.ev; M.splice(M.indexOf(B), 1); stats.joined++; joined = true; break outer; } }
      if (gap > 80) continue;
      if (A.curb){   // the road's edge: joined where it was only out of view, never across a side street or driveway that was seen to be open
        // (the lines and the other curb show how the road swings in between, as the car drove through it now more to the left, now more to the right)
        const W = way(A.s1, B.s0), oA = dA - W[0], oB = dB - W[gap], via = s => { const u = (s - A.s1)/gap; return W[s - A.s1] + oA + (oB - oA)*(3*u*u - 2*u*u*u); };
        if (Math.abs(oA - oB) > 0.5 + gap*0.012) continue; let open = 0; for (let s = A.s1+1; s < B.s0; s++){ const q = refPoint(R, s, via(s)); if (isOpen(ctx.openings, q.e, q.n)) open++; } if (open >= 3) continue;
        // where another piece of this curb lies in the gap, that is where the curb is
        if (M.some(C => { if (C === A || C === B || !C.curb) return false; let k = 0; for (let s = Math.max(A.s1+1, C.s0); s < Math.min(B.s0, C.s1+1); s++){ const d = dAt(C, s); if (d != null && Math.abs(d - via(s)) < 2) k++; } return k >= 5; })) continue;
        for (let s = A.s1+1; s < B.s0; s++) A.st.set(s, {d: via(s), paint: 1, inf: gap > 7, ty: 's'});
        for (const [s, p] of B.st) A.st.set(s, p); A.soft = A.soft && B.soft; A.s1 = B.s1; A.bare1 = B.bare1; A.ev += B.ev; M.splice(M.indexOf(B), 1); stats.joined++; joined = true; break outer; }
      if (Math.abs(dA + mA*gap - dB) > 0.45 + gap*0.012 || Math.abs(mA - mB) > 0.05) continue; const tA1 = A.st.get(A.s1).ty, tB1 = B.st.get(B.s0).ty;
      for (let s = A.s1+1; s < B.s0; s++){ const u = (s - A.s1)/gap, h00 = 2*u*u*u - 3*u*u + 1, h10 = u*u*u - 2*u*u + u, h01 = -2*u*u*u + 3*u*u, h11 = u*u*u - u*u;
        const ty = u < 0.5 || !B.st.get(B.s0) ? tA1 : tB1; A.st.set(s, {d: h00*dA + h10*gap*mA + h01*dB + h11*gap*mB, paint: ty === 'd' ? stylized(s) : 1, inf: true, ty}); }
      for (const [s, p] of B.st) A.st.set(s, p);
      A.s1 = B.s1; A.o1 = B.o1; A.bare1 = B.bare1; A.ev += B.ev; M.splice(M.indexOf(B), 1); stats.joined++; joined = true; break outer; } } }
  };
  joinAll();
  // 4. carry a line on where a parallel neighbour keeps going at the same spacing (≤ 100 m), stopping where
  //    anything else is, or where the neighbour bends away (ramps, lane drops: those lines really end)
  for (const A of M.slice()){ if (A.inferred || A.curb || A.s1 - A.s0 < 30) continue;
    for (const dir of [1, -1]){ if (dir > 0 ? A.bare1 : A.bare0) continue; const sEnd = dir > 0 ? A.s1 : A.s0, dEnd = A.st.get(sEnd).d, mA = endSlope(A, dir > 0);
      const nb = M.filter(B => B !== A && !B.inferred && !B.curb && B.st.has(sEnd) && Math.abs(B.st.get(sEnd).d - dEnd) > LW*0.7 && Math.abs(B.st.get(sEnd).d - dEnd) < LW*2.3 && (dir > 0 ? B.s1 > sEnd + 15 : B.s0 < sEnd - 15));
      if (!nb.length) continue;
      const B = nb.sort((x,y) => Math.abs(x.st.get(sEnd).d - dEnd) - Math.abs(y.st.get(sEnd).d - dEnd))[0], off = dEnd - B.st.get(sEnd).d, mB = slopeAt(B, sEnd);
      if (mB == null || Math.abs(mA - mB) > 0.03) continue;
      let n = 0, old = 0; const ty = A.st.get(sEnd).ty; while (old < 100){ const p = A.st.get(sEnd - dir*old); if (p && !p.inf) break; old++; }   // (100 m from where it was last seen: what an earlier clean-up carried on counts)
      for (let s = sEnd + dir; Math.abs(s - sEnd) <= 100 - old && B.st.has(s); s += dir){ const sb = slopeAt(B, s); if (sb != null && Math.abs(sb - mB) > 0.04) break;
        const d = B.st.get(s).d + off; if (occupied(s, d, A) || ctx.bare(s + dir*7, d)) break; A.st.set(s, {d, paint: ty === 'd' ? stylized(s) : 1, inf: true, ty}); n++; }
      if (n){ if (dir > 0) A.s1 += n; else A.s0 -= n; stats.extended += n; } } }
  joinAll();   // carried-on lines may now meet the next piece of the same line
  // 3. a line missing between two lines two lanes apart (hidden by traffic all the way): put it back, dashed white
  const mids = new Map();
  for (let s = Math.ceil(sMin); s <= sMax; s++){ const here = M.filter(m => !m.curb).map(m => dAt(m, s)).filter(d => d != null).sort((a,b)=>a-b);
    for (let i=0;i+1<here.length;i++){ const g = here[i+1] - here[i]; if (g > LW*1.7 && g < LW*2.3){ const d = (here[i] + here[i+1])/2; if (ctx.bare(s, d)) continue; const key = Math.round(d/1.5); if (!mids.has(key)) mids.set(key, new Map()); mids.get(key).set(s, d); } } }
  for (const run of mids.values()){ const ks = [...run.keys()].sort((a,b)=>a-b); let seg = [];
    const flush = () => { if (seg.length >= 20){ const m = {id: 'inf' + (ctx.stamp || '') + '_' + (stats.added+1), st: new Map(), s0: seg[0], s1: seg[seg.length-1], yellow: false, dashed: true, ev: 0, inferred: 'missing lane line'};
      for (const s of seg) m.st.set(s, {d: run.get(s), paint: stylized(s), inf: true, ty: 'd'}); M.push(m); stats.added++; } seg = []; };
    for (const s of ks){ if (seg.length && s - seg[seg.length-1] > 3) flush(); seg.push(s); } flush(); }
  // 5. two-way road, only when confirmed: a yellow centre line on our left PLUS proof of traffic the other way, at town
  //    speeds, one or two lanes our way. Proof (2 points): vehicles that came toward us in the lane right behind that line
  //    (1 each), a double yellow line (1: never painted beside a one-way road), a dashed one or a turn lane in the middle (2).
  //    The other side gets the same lanes, flagged inferred until a drive the other way confirms them. With a turn lane in
  //    the middle (two yellow lines a lane apart) the road's middle is the middle of that lane.
  const Y = M.filter(m => m.yellow && !m.inferred && dMed(m) < 0), cars = (ctx.cars || []).map(c => refProj(R, c.e, c.n)).filter(q => q.dd < 1e4);
  const dNear = (m, s) => { s = Math.round(s); for (let k=0;k<=40;k++){ const a = dAt(m, s - k) ?? dAt(m, s + k); if (a != null) return a; } return null; }, beside = (yl, s, side) => { const y = dNear(yl, s); let best = null; if (y != null) for (const o of Y) if (o !== yl){ const d = dNear(o, s); if (d != null && (d - y)*side > 2.4 && (d - y)*side < 5.8 && (best == null || Math.abs(d - y) < Math.abs(best - y))) best = d; } return best; };
  for (const yl of Y){
    const yd0 = dMed(yl), right = M.filter(m => m !== yl && !m.yellow && !m.inferred && dMed(m) > yd0);
    const lanesRight = new Set(right.filter(m => !m.curb).map(m => Math.round((dMed(m) - yd0)/LW)));
    const ks = [...yl.st.keys()].filter((_, i) => i % 25 === 0), turn = ks.filter(s => beside(yl, s, -1) != null).length > ks.length/2, passing = yl.dashed && !turn || turn && /dashed/.test(yl.double || '');
    const met = cars.filter(c => { if (c.s < yl.s0 - 150 || c.s > yl.s1 + 150) return false; const s = Math.max(yl.s0, Math.min(yl.s1, c.s)), y = beside(yl, s, -1) ?? dNear(yl, s); return y != null && y - c.d > 0.4 && y - c.d < 4.4; }).length, proof = met + (yl.double ? 1 : 0) + (passing ? 2 : 0);
    const town = ctx.vMed == null || ctx.vMed < 22;
    const confirmed = proof >= 2 && town && right.length && lanesRight.size <= 2;
    stats.twoWay = stats.twoWay || {}; stats.twoWay[yl.id] = {met, double: !!yl.double, passing, turn, town, lanesRight: lanesRight.size, confirmed: !!confirmed};
    if (!confirmed) continue;
    for (const m of right){ const mm = {id: 'mir_'+m.id, st: new Map(), s0: 1e9, s1: -1e9, yellow: false, dashed: m.dashed, curb: !!m.curb, soft: m.soft, ev: 0, inferred: 'other direction'};
      for (const [s, p] of m.st){ const y1 = dAt(yl, s); if (y1 == null || beside(yl, s, 1) != null) continue; const y2 = beside(yl, s, -1), yd = y2 == null ? y1 : (y1 + y2)/2, d = 2*yd - p.d; if (occupied(s, d, null, 0.9) || ctx.bare(s, d)) continue;
        mm.st.set(s, {d, paint: p.ty === 'd' ? stylized(s) : 1, inf: true, ty: p.ty}); mm.s0 = Math.min(mm.s0, s); mm.s1 = Math.max(mm.s1, s); }
      if (mm.st.size >= 15){ M.push(mm); stats.mirrored++; } } }
  // lane count along the road (for the highway cross-check)
  ctx.laneCount = ctx.laneCount || [];
  for (let s = Math.ceil(sMin); s <= sMax; s += 25){ const ds = M.filter(m => !m.curb && (!m.inferred || m.inferred === 'missing lane line')).map(m => dAt(m, s)).filter(d => d != null); if (ds.length >= 2){ const q = refPoint(R, s, 0); ctx.laneCount.push({e: q.e, n: q.n, lanes: Math.round((Math.max(...ds) - Math.min(...ds))/LW)}); } }
  // back to map coordinates
  return M.flatMap(m => {
    const ks = [...m.st.keys()].sort((a,b)=>a-b), ds = smoothArr(ks.map(s => m.st.get(s).d), 1.2), pts = [], paint = [];
    let prevS = null;
    ks.forEach((s, i) => { if (s < from || s > to) return; const p = m.st.get(s), q = refPoint(R, s, ds[i]); if (prevS != null && s - prevS > 5){ pts.push(null); paint.push(0); } prevS = s; pts.push({e: q.e, n: q.n, inf: p.inf, cut: s === from ? 1 : s === to ? 2 : 0, ty: m.curb ? undefined : p.ty}); paint.push(p.paint); });
    const all = pts.filter(Boolean), frac = all.filter(p => !p.inf).length/Math.max(1, all.length);
    return byType({id: m.id, pts, paint, yellow: m.yellow, dashed: m.dashed, curb: !!m.curb, soft: m.soft, double: m.double, ev: m.ev,
      conf: m.inferred ? (m.inferred === 'other direction' ? 0.25 : 0.4) : Math.min(1, 0.3 + m.ev/12)*(0.5 + 0.5*frac), inferred: m.inferred || null});
  });
}
function splitNull(L){ const out = [], ends = q => { q.cut0 = q.pts[0].cut === 1; q.cut1 = q.pts[q.pts.length-1].cut === 2; return q; }; let cur = {...L, pts: [], paint: []};
  L.pts.forEach((p, i) => { if (!p){ if (cur.pts.length >= 2) out.push(ends(cur)); cur = {...L, pts: [], paint: []}; return; } cur.pts.push(p); cur.paint.push(L.paint[i]); });
  if (cur.pts.length >= 2) out.push(ends(cur)); return out; }

// Highway lane-count cross-check (offline only, highways only, lane counts only; never drawn, never shown).
// Disagreements only mark stretches whose keyframes deserve a closer look.
async function osmLaneCheck(ctx, poses, origin, stats){
  if (!origin || !ctx.laneCount.length || !(ctx.vMed > 22)) return;   // no position (video) or not highway speeds
  const toLL = (e, n) => ({lat: origin.lat + n/(origin.mN || 110540), lon: origin.lon + e/(origin.mE || 111320*Math.cos(origin.lat*Math.PI/180))});   // same numbers as world.js
  let la0 = 90, la1 = -90, lo0 = 180, lo1 = -180;
  for (const p of poses){ const q = toLL(p.e, p.n); la0 = Math.min(la0, q.lat); la1 = Math.max(la1, q.lat); lo0 = Math.min(lo0, q.lon); lo1 = Math.max(lo1, q.lon); }
  const pad = 0.0015, bb = [la0-pad, lo0-pad, la1+pad, lo1+pad].map(x => x.toFixed(4)).join(',');
  const ck = 'osm:'+bb; let data = await get(ck);
  if (!data){
    const q = `[out:json][timeout:20];way["highway"~"^(motorway|trunk|motorway_link)$"](${bb});out tags geom;`;
    try { const r = await fetch('https://overpass-api.de/api/interpreter', {method:'POST', body: 'data=' + encodeURIComponent(q), headers: {'Content-Type':'application/x-www-form-urlencoded'}});
      if (!r.ok) return; data = await r.json(); await put(ck, data); } catch(e){ return; }
  }
  const ways = (data.elements || []).filter(w => w.geometry && w.tags);
  const flags = [];
  for (const lc of ctx.laneCount){
    const q = toLL(lc.e, lc.n); let best = null, bd = 25;
    for (const w of ways) for (const g of w.geometry){ const d = Math.hypot((g.lat - q.lat)*110540, (g.lon - q.lon)*111320*Math.cos(q.lat*Math.PI/180)); if (d < bd){ bd = d; best = w; } }
    if (!best) continue;
    const t = best.tags, n = +(t['lanes:forward'] || (t.oneway === 'yes' || /motorway/.test(t.highway) ? t.lanes : null) || 0);
    if (n && Math.abs(n - lc.lanes) >= 1) flags.push({e: lc.e, n: lc.n, seen: lc.lanes, hint: n});
  }
  stats.recheck = flags.length;   // stretches to look at again (internal only)
  ctx.recheck = flags;
}

// A long drive is worked through in stretches of about a kilometre, each together with a bit of its neighbours: every step below only looks
// 100 m or so around, and all at once an hour of driving would take hours (each point against each piece of the way).
const SEC = 1200, OVER = 150;
// The drive in stretches of about 1.2 km (they overlap by OVER). Where the car turns round and comes back beside its own way, one stretch ends before the turn and the next
// begins after it: within a stretch every place beside the road must belong to one point of the way. back: {end, start}, metres driven.
function stretches(P){
  const cuts = [{s: 0}], sharp = i => { let j = i; while (j > 0 && P[i].s - P[j].s < 4) j--; const d = P[i].s - P[j].s; return d > 0.5 && Math.abs(turn(P[j], P[i]))/d > 0.05; }, turn = (A, B) => Math.atan2(Math.sin(B.hd - A.hd), Math.cos(B.hd - A.hd)); let turned = 0, i0 = 0;
  for (let i=1;i<P.length;i++){ turned += turn(P[i-1], P[i]); const L = P[i].s - P[i0].s;
    if (Math.abs(turned) > 2.4 && L > 15){ let near = false; for (let a=i;a>=i0 && P[i].s - P[a].s < 80 && !near;a--) for (let b=i;b<P.length && P[b].s - P[i].s < 80;b++) if (P[b].s - P[a].s > 30 && Math.hypot(P[b].e - P[a].e, P[b].n - P[a].n) < 16){ near = true; break; }
      let j0 = i, j1 = i; if (near){ while (j0 > i0 + 2 && sharp(j0)) j0--; while (j1 < P.length - 3 && (sharp(j1) || P[j1].s - P[i].s < 2)) j1++; }
      cuts.push(near ? {s: P[i].s, back: {end: P[j0].s, start: P[j1].s}} : {s: P[i].s}); i = j1; i0 = j1; turned = 0; }
    else if (L > SEC*1.2 && P[P.length-1].s - P[i].s > SEC*0.3){ cuts.push({s: P[i].s}); i0 = i; turned = 0; } }
  return cuts; }
async function improve(m){
  const t0 = performance.now(), stats = {frames: S.frames.length, joined: 0, added: 0, extended: 0, mirrored: 0, absorbed: 0, observed: 0}, video = S.source === 'video';
  const prog = (f, msg) => postMessage({type:'progress', f: 0.3 + f*0.7, msg});
  prog(0, 'Improving map: smoothing the route');
  await paintPending(true); if (SK.C && SK.last){ SK.L.push(...SK.C.done(SK.last, true)); SK.last = 0; }
  const F = S.frames, poses = refineRoute(), sEnd = poses.length ? poses[poses.length-1].s : 0; stats.routeLen = Math.round(sEnd);
  if (!poses.length && !S.kf.length) return {lines: null, absorbed: [], stats};
  // 1. a recorded video: paint the road photo again along the refined route (refined views out-weigh live ones). A live drive was painted with its final poses already
  if (video && S.kf.length) await repaint(poses, prog);
  await flushTiles(null, false);
  for (const T of [...tiles.values()]){ T.unsaved = true; await saveTile(T, false); }
  // tiles the live route touched but the refined one didn't: back to how they were
  for (const k of (S.resetPending || [])){ const [i, j] = k.split(',').map(Number); await tileGet(i, j, 'tilebak:'); const T = tiles.get(k); T.dirty = true; T.unsaved = true; await saveTile(T, false); }
  S.resetPending = null; await flushTiles(null, false);
  // lines from earlier drives over the same road: each new drive confirms or corrects them
  const entry = O => { const n = O.pts.length/2, q = {O, n, used: new Uint8Array(n), e0: 1e9, e1: -1e9, n0: 1e9, n1: -1e9}; for (let i=0;i<n;i++){ const e = O.pts[i*2], N = O.pts[i*2+1]; q.e0 = Math.min(q.e0, e); q.e1 = Math.max(q.e1, e); q.n0 = Math.min(q.n0, N); q.n1 = Math.max(q.n1, N); } return q; }, olds = (m.old || []).map(entry);
  // what this drive itself mapped before, when it comes along the same road again (it turned round, went round the block), is taken in like the lines of an earlier drive
  const took = L => { for (const l of L) if (l.pts.length > 2){ const q = entry(pack(l, {inferred: l.inferred})); q.mine = l; olds.push(q); } }; let prev = [];
  const cuts = stretches(poses), nSec = cuts.length, stamp = Date.now().toString(36), out = [], ctx = {laneCount: []}, widths = [], speeds = [], marks = [], from = s => { let lo = 0, hi = poses.length; while (lo < hi){ const k = (lo + hi) >> 1; if (poses[k].s < s) lo = k + 1; else hi = k; } return lo; };
  // the camera's height is known better and better during a drive (the dashes on the road tell it): the first looks, measured with a guess, are put right
  const H1 = median(F.slice(-10).map(f => f.h).filter(Boolean)); stats.camH = H1 == null ? null : +H1.toFixed(3); stats.rescaled = 0; if (H1) for (const f of F) if (f.h && Math.abs(H1/f.h - 1) > 0.003 && H1/f.h > 0.6 && H1/f.h < 1.7){ f.scale(H1/f.h); f.h = H1; stats.rescaled++; }
  let ends = [];   // the pieces that reach the end of the stretch before
  // vehicles that came the other way, put where they were: seen from where the car was at that moment on the finished route
  const cars = []; for (const o of Array.isArray(m.oncoming) ? m.oncoming : []){ let lo = 0, hi = F.length - 1; while (lo < hi){ const k = (lo + hi) >> 1; if (F[k].t < o.t) lo = k + 1; else hi = k; } const i = lo && Math.abs(F[lo-1].t - o.t) < Math.abs(F[lo].t - o.t) ? lo - 1 : lo, p = poses[i]; if (!p || Math.abs(F[i].t - o.t) > 1) continue; const sn = Math.sin(p.hd), cs = Math.cos(p.hd); cars.push({s: p.s + o.f, e: p.e + sn*o.f + cs*o.r, n: p.n + cs*o.f - sn*o.r}); }
  for (let k=0;k<nSec;k++){
    prog(0.7 + 0.28*k/nSec, nSec > 1 ? `Improving map: joining lane lines (${k+1}/${nSec})` : 'Improving map: joining lane lines'); await sleep0();
    const B0 = k ? cuts[k].back : null, B1 = k < nSec - 1 ? cuts[k+1].back : null, c0 = B0 ? B0.start : k ? cuts[k].s : -1e9, c1 = B1 ? B1.end : k < nSec - 1 ? cuts[k+1].s : 1e9;
    let lo = B0 ? c0 : c0 - OVER, hi = B1 ? c1 : c1 + OVER; for (let j=k-1;j>0;j--) if (cuts[j].back){ lo = Math.max(lo, cuts[j].back.start); break; } for (let j=k+2;j<nSec;j++) if (cuts[j].back){ hi = Math.min(hi, cuts[j].back.end); break; }
    const i0 = from(lo), i1 = Math.min(poses.length, from(hi) + 1), P = poses.slice(i0, i1); if (P.length < 2 && nSec > 1) continue;
    // fuse every look again along the refined route, stricter than live
    let tracks = []; for (let i=i0;i<i1;i++) addFrame(tracks, F[i], poses[i]);
    const openings = tracks.open; tracks = mergeTracks(tracks, null, 0.9); let lines = [];
    for (const T of tracks){ const b = buildTrack(T, 3, 5, 12); if (b) for (const L of b) lines.push(L); }
    stats.observed += lines.length; if (!P.length) continue;
    const R = makeRef(P), cutAt = s => { const j = Math.min(poses.length - 1, from(s)); return refProj(R, poses[j].e, poses[j].n).s; }, a = k && !B0 ? Math.round(cutAt(c0)) : -1e9, b = k < nSec - 1 && !B1 ? Math.round(cutAt(c1)) : 1e9; SK.says = null; if (P.length > 2) lines = onCarpet(R, lines, F, poses, i0, i1, stats);
    if (B0){ took(prev); prev = ends = []; } const busy = absorb(olds, lines, R, a, b, stats);
    // common sense
    const vs = []; for (let i=Math.max(1, from(c0)); i<Math.min(F.length, from(c1)); i++){ const dt = F[i].t - F[i-1].t, v = (poses[i].s - poses[i-1].s)/dt; if (dt > 0 && dt < 3 && v > 1) vs.push(v); }
    const v = video ? S.v ?? m.vGps ?? null : median(vs) ?? m.vGps ?? null, C = {vMed: v, cars: cars.filter(c => c.s > c0 - 150 && c.s < c1 + 150), openings, laneCount: [], stamp}; if (v != null) speeds.push(v);
    const M = toRoad(R, lines.map((L, i) => ({...L, id: 'L' + stamp + '_' + (k ? k + '_' : '') + i}))), road = steady(M), got = M.length ? infer(R, M, stats, {...C, busy, road, bare: SK.says ? SK.says.bare : () => false}, a, b) : []; if (M.length){ widths.push(stats.laneWidth); ctx.laneCount.push(...C.laneCount); }
    const here = []; for (const L of got) for (const piece of splitNull(L)) here.push(piece); stitch(ends, here); took(prev); prev = here; out.push(...here); ends = here.filter(L => L.cut1);
    // road markings (arrows, words, stop lines, crosswalks, hatched areas, shields) off the finished road photo
    if (self.Marks && poses.length > 1) try { marks.push(...await findMarks(R, M, a, b)); } catch(e){ stats.marksErr = String(e && e.message); }
  }
  if (!stats.observed && !out.length && !S.kf.length && !marks.length) return {lines: null, absorbed: [], stats};
  ctx.vMed = median(speeds); if (m.osm) await osmLaneCheck(ctx, poses, m.origin, stats);
  await delRange('tilebak:'+S.key+':'); S.touched = new Set();
  // earlier lines: the stretches driven again are in the new lines now, the rest of them stays as it was
  const absorbed = [], rest = [], again = new Set(); for (const q of olds) if (q.used.some(Boolean)){ if (q.mine) again.add(q.mine); else absorbed.push(q.O.id); let i = 0, r = 0; while (i < q.n){ if (q.used[i]){ i++; continue; } let j = i; while (j < q.n && !q.used[j]) j++; if (j - i >= 3){ const O = q.O, cut = (A, d) => Uint8Array.from({length: j - i}, (_, x) => A && A.length ? A[i + x] : d); rest.push({...O, id: O.id + '_r' + r++, pts: Float32Array.from(O.pts.slice(i*2, j*2)), paint: cut(O.paint, 1), inf: cut(O.inf, 0)}); } i = j; } }
  stats.ms = Math.round(performance.now() - t0); stats.lines = out.length; stats.again = again.size; stats.inferredLines = out.filter(L => L.inferred).length; stats.marks = marks.length; stats.laneWidth = median(widths) ?? stats.laneWidth;
  stats.vMed = ctx.vMed != null ? +ctx.vMed.toFixed(1) : null;
  const tr = marks.filter(k => k.crop).map(k => k.crop.px.buffer);
  postMessage({type:'reply', id: m.id, lines: out.filter(L => !again.has(L)).map(L => pack(L, {inferred: L.inferred})).concat(rest), absorbed, stats, marks, route: video ? poses.map(p => [+p.e.toFixed(2), +p.n.toFixed(2)]) : null}, tr);
  return null;
}
// Earlier lines beside this stretch (from a to b along it): the ones found again are worked into the new line, and marked as used there.
function absorb(olds, lines, R, a, b, stats){
  const busy = new Map(), says = SK.says, bare = !!says; let span = null; if (!olds.length || !lines.length) return busy; a = Math.max(a, R[0].s + 0.6); b = Math.min(b, R[R.length-1].s - 0.6);   // (what lies beyond the ends is not beside this way)
  let e0 = 1e9, e1 = -1e9, n0 = 1e9, n1 = -1e9; for (const p of R){ e0 = Math.min(e0, p.e); e1 = Math.max(e1, p.e); n0 = Math.min(n0, p.n); n1 = Math.max(n1, p.n); }
  for (const q of olds){ if (q.e0 > e1 + 30 || q.e1 < e0 - 30 || q.n0 > n1 + 30 || q.n1 < n0 - 30) continue; const O = q.O, pts = [];
    for (let i=0;i<q.n;i++){ if (q.used[i]) continue; const e = O.pts[i*2], n = O.pts[i*2+1]; if (e > e1 + 30 || e < e0 - 30 || n > n1 + 30 || n < n0 - 30) continue; const P = refProj(R, e, n); if (P.dd < 900 && P.s >= a && P.s < b) pts.push({e, n, inf: O.inf && O.inf[i], i, s: P.s, d: P.d}); }
    // lines that were only guessed before (the other direction, a missing one): where the road is seen now, what is seen counts
    if (O.inferred){ if (!span){ span = new Map(); for (const L of lines) for (const p of L.pts){ const P = refProj(R, p.e, p.n), k = Math.round(P.s/4), w = span.get(k); if (!w) span.set(k, [P.d, P.d]); else { w[0] = Math.min(w[0], P.d); w[1] = Math.max(w[1], P.d); } } } for (const p of pts){ const w = span.get(Math.round(p.s/4)); if (w && p.d > w[0] - 1.2 && p.d < w[1] + 1.2) q.used[p.i] = 1; } continue; }
    const stays = () => { for (const p of pts){ const k = Math.round(p.s), l = busy.get(k); if (l) l.push(p.d); else busy.set(k, [p.d]); } };
    if (bare && !O.curb){ let k = 0; for (const p of pts) if (says.painted(p.s) && says.bare(p.s, p.d)){ q.used[p.i] = 1; k++; } if (k){ stats.gone = (stats.gone || 0) + k; for (let i=pts.length-1;i>=0;i--) if (q.used[pts[i].i]) pts.splice(i, 1); } }   // (no paint there any more, or never was: the road was seen clearly, and other lines on it)
    if (pts.length < 5){ stays(); continue; } const some = pts.filter((_, i) => i % Math.ceil(pts.length/80) === 0);
    let best = null, bd = 0.9;
    for (const L of lines){ if (!!L.curb !== !!O.curb) continue; const ds = []; for (const p of some){ let dm = 1e9; for (const x of L.pts) dm = Math.min(dm, (x.e-p.e)**2 + (x.n-p.n)**2); if (dm < 9) ds.push(Math.sqrt(dm)); }
      if (ds.length >= Math.min(8, some.length*0.3)){ const md = median(ds); if (md < bd){ bd = md; best = L; } } }
    if (!best){ stays(); continue; }
    const wOld = (O.ev || 1)/((O.ev || 1) + (best.ev || 1));
    for (const x of best.pts){ let bp = null, dm = 1e9; for (const p of pts){ if (p.inf) continue; const d = (x.e-p.e)**2 + (x.n-p.n)**2; if (d < dm){ dm = d; bp = p; } } if (bp && dm < 1.44){ const w = x.c ? Math.min(wOld, 0.1) : wOld; x.e += (bp.e - x.e)*w; x.n += (bp.n - x.n)*w; } }   // (what lay close beside the car this time was measured to the centimetre)
    const had = best.pts.slice(); for (const p of pts){ let dm = 1e9; for (const x of had) dm = Math.min(dm, (x.e-p.e)**2 + (x.n-p.n)**2); if (dm > 2.25){ best.pts.push({e: p.e, n: p.n, inf: p.inf}); best.paint.push(O.paint && O.paint.length ? O.paint[p.i] : 1); } q.used[p.i] = 1; }   // (what the old line has beyond the new one, metre by metre)
    const order = best.pts.map((p, i) => ({p, a: best.paint[i], s: refProj(R, p.e, p.n).s})).sort((x, y) => x.s - y.s);
    best.pts = order.map(o => o.p); best.paint = order.map(o => o.a); best.ev = Math.min((best.ev || 1) + (O.ev || 1), 3*(best.ev || 1)); if (!(best.n && best.n[0] + best.n[1] > 0)) best.yellow = best.yellow || O.yellow; stats.absorbed++; }   // (cleaning up the same drive again and again must not make it outweigh every later one)
  return busy; }
// Two stretches meet: the same line in both ends and starts at one point, and the last centimetres between them fade out over 10 m.
function stitch(ends, starts){
  const used = new Set(); for (const B of starts){ if (!B.cut0) continue; const p = B.pts[0]; let best = null, bd = 1.6;
    for (const A of ends){ if (used.has(A) || !!A.curb !== !!B.curb || !!A.yellow !== !!B.yellow) continue; const q = A.pts[A.pts.length-1], d = Math.hypot(q.e - p.e, q.n - p.n); if (d < bd){ bd = d; best = A; } }
    if (!best) continue; used.add(best); const q = best.pts[best.pts.length-1], me = (p.e + q.e)/2, mn = (p.n + q.n)/2, fade = (P, x) => { const n = P.length, de = me - x.e, dn = mn - x.n; return i => { const w = Math.max(0, 1 - i/Math.min(10, n)); return [de*w, dn*w]; }; };
    const fb = fade(B.pts, p); B.pts.slice(0, 10).forEach((x, i) => { const [de, dn] = fb(i); x.e += de; x.n += dn; }); const fa = fade(best.pts, q); best.pts.slice(-10).reverse().forEach((x, i) => { const [de, dn] = fa(i); x.e += de; x.n += dn; }); } }
// Paint the road photo again from the keyframes. Every tile this drive touched starts again from how it was before the drive (so the live
// sketch, placed along the rougher live route, leaves no ghost).
async function repaint(poses, prog){
  const tq = S.frames.map(f => f.t);
  const poseFor = t => { if (!tq.length) return null; let lo = 0, hi = tq.length-1; if (t <= tq[0]) return poses[0]; if (t >= tq[hi]) return poses[hi];
    while (hi - lo > 1){ const mid = (lo+hi)>>1; if (tq[mid] <= t) lo = mid; else hi = mid; } const k = (t - tq[lo])/((tq[hi]-tq[lo])||1), A = poses[lo], B = poses[hi];
    return {e: A.e+(B.e-A.e)*k, n: A.n+(B.n-A.n)*k, hd: A.hd + (B.hd-A.hd)*k}; };
  S.resetPending = new Set(S.touched); for (const k of S.touched) tiles.delete(k); S.refined = true;
  for (let i=0;i<S.kf.length;i++){
    const rec = await get(S.kf[i].k); if (!rec || !rec.blob) continue;
    try {
      const bm = await createImageBitmap(rec.blob), iw = bm.width, ih = bm.height, c = new OffscreenCanvas(iw, ih), x = c.getContext('2d', {willReadFrequently:true}); x.drawImage(bm, 0, 0); bm.close();
      const meta = rec.meta, px = x.getImageData(0, 0, iw, ih).data, p = poseFor(meta.t), base = p ? {e: p.e, n: p.n, hd: p.hd + (meta.yaw||0)} : meta.base;
      tileClock++; await paint({cam: meta.cam, pose: meta.pose, sc: meta.sc, px, iw, ih, grid: meta.grid, gain: meta.gain, night: meta.night, lines: linesAt(meta.t)}, base);
      if (i % 15 === 14) await flushTiles(base, false);
    } catch(e){}
    if (i % 4 === 0) prog(0.02 + 0.66*(i+1)/S.kf.length, `Improving map: repainting the road (${i+1}/${S.kf.length})`);
  }
}
// Straighten the road photo along the route (rows: 10 cm steps along it, columns: 10 cm steps across, ±12 m)
// in 100 m pieces, and look for paint that isn't a lane line.
// a saved tile, read only (no backup copy, not marked as touched)
const roTiles = new Map();
async function tileRO(i, j){
  const k = i+','+j; if (roTiles.has(k)) return roTiles.get(k);
  let T = null; const saved = await get('tile:'+S.key+':'+k);
  if (saved && saved.blob){ try { const bm = await createImageBitmap(saved.blob), c = new OffscreenCanvas(TP, TP), x = c.getContext('2d', {willReadFrequently:true}); x.drawImage(bm, 0, 0); bm.close(); T = {rgba: x.getImageData(0, 0, TP, TP).data}; } catch(e){} }
  roTiles.set(k, T); if (roTiles.size > 30) roTiles.delete(roTiles.keys().next().value); return T;
}
async function findMarks(R, M, from, to){   // from, to: the stretch of the way (metres along R) whose markings are wanted
  const s0 = Math.max(-5, from), s1 = Math.min(R[R.length-1].s - 60, to);
  const res = RES, DH = 12, Wd = Math.round(2*DH/res), CH = 100, OV = 10, out = [], sure = [], maybe = [];
  const lineFns = M.map(m => (s) => { const k = Math.round(s), p = m.st.get(k); if (p) return p.d; const a = m.st.get(Math.floor(s)), b = m.st.get(Math.ceil(s)); return a ? a.d : b ? b.d : null; });
  for (let sA = s0; sA < s1 + 20; sA += CH - OV){
    const Hn = Math.round(CH/res), px = new Uint8ClampedArray(Wd*Hn*4);
    let any = 0;
    for (let y=0;y<Hn;y++){ const s = sA + y*res;
      for (let x=0;x<Wd;x++){ const d = -DH + (x+0.5)*res, p = refPoint(R, s, d), ti = Math.floor(p.e/TS), tj = Math.floor(p.n/TS);
        const T = tiles.get(ti+','+tj) || await tileRO(ti, tj); if (!T) continue;
        const ix = Math.floor((p.e - ti*TS)/RES), iy = Math.floor(((tj+1)*TS - p.n)/RES); if (ix < 0 || iy < 0 || ix >= TP || iy >= TP) continue;
        const q = (iy*TP + ix)*4; if (!T.rgba[q+3]) continue; const o = (y*Wd + x)*4;
        px[o] = T.rgba[q]; px[o+1] = T.rgba[q+1]; px[o+2] = T.rgba[q+2]; px[o+3] = 255; any++; } }
    if (any < 2000) continue;
    if (S.strips) S.strips.push({W: Wd, H: Hn, res, d0: -DH, s0: sA, px: px.slice().buffer, L: lineFns.map(f => Array.from({length: Hn}, (_, y) => { const d = f(sA + y*res); return d == null ? null : +d.toFixed(2); }))});   // (for the tests)
    const r = Marks.find(px, Wd, Hn, res, {d0: -DH, s0: sA, lines: lineFns});
    for (const k of [...r.marks, ...r.maybe]){
      if (k.s < sA + (sA > s0 ? OV/2 : -1e9) || k.s > sA + CH - OV/2 || k.s < from || k.s >= to) continue;   // each overlap belongs to one piece
      // US road arrows are white and sit in the middle of a lane: a yellow one, or one lying on a lane line, is the line's own paint
      if (k.kind === 'arrow' && (k.yellow || lineFns.some(f => { const d = f(k.s); return d != null && Math.abs(d - k.d) < 0.7; }))) continue;
      const place = k => { const c = refPoint(R, k.s, k.d), a = refPoint(R, k.s - 1, k.d), b = refPoint(R, k.s + 1, k.d); return {kind: k.kind, sub: k.sub || null, e: +c.e.toFixed(2), n: +c.n.toFixed(2), hd: +Math.atan2(b.e - a.e, b.n - a.n).toFixed(3), ls: k.ls, ld: k.ld, yellow: k.yellow, s: +k.s.toFixed(1), d: +k.d.toFixed(2)}; }, mk = place(k);
      if (k.read) mk.crop = Marks.crop(px, Wd, Hn, k.box, res);
      if (k.kind === 'arrow') sure.push(k); else if (k.like && !k.yellow) maybe.push({mk, like: k.like.map(q => ({...q, as: place(q)})), lone: !k.kind});
      if (k.kind) out.push(mk); }
    await sleep0();
  }
  // Arrows repeat along a lane. What only looks a good deal like one (blurred, half hidden) is one if the same arrow lies for certain in the same lane, no more than 170 m before or after it
  const beside = (a, b) => { const D = []; for (const f of lineFns){ const p = f(a.s), q = f(b.s); if (p != null && q != null) D.push((a.d - p) - (b.d - q)); } return D.length ? Math.abs(median(D)) : 99; };
  for (const m of maybe){ const k = m.like.find(k => sure.some(a => a.sub === k.sub && Math.abs(a.s - k.s) < 170 && beside(a, k) < 0.9)); if (!k) continue; delete m.mk.crop; Object.assign(m.mk, k.as); if (m.lone) out.push(m.mk); }
  return out;
}

// ---------------- messages ----------------
let queue = Promise.resolve();
onmessage = (ev) => { const m = ev.data;
  // pictures queue behind one another; if the worker is behind, newer pictures simply wait their turn
  queue = queue.then(() => handle(m)).catch(e => { console.warn('postproc', e && e.message); if (m.type === 'img') postMessage({type:'imgdone', ms: 0}); if (m.id) postMessage({type:'reply', id: m.id, error: String(e && e.message)}); }); };
async function handle(m){
  switch (m.type){
    case 'reset':
      await paintPending(true); await flushTiles(null, true);
      statD = null; prevLg = null; statN = 0; beam = null; S.touched = new Set();
      roTiles.clear(); S.key = m.key; S.source = m.source || 'video'; S.show = !!m.show; S.frames = []; S.speeds = []; S.tracks = []; S.pending = []; S.prevBev = null; S.vHist = []; S.v = null; S.dirty = false; S.refined = false; S.lateT = -1e12;
      await delRange('kf:'+S.key+':'); S.kf = []; kfIdx = 0; lastKfT = -1e9; carpetReset();
      break;
    case 'frame': {
      const lines = m.lines.filter(L => !L.gap), last = S.frames[S.frames.length-1];
      // standing still, the same look over and over says nothing new
      if (S.source === 'video' || !last || Math.abs(m.pose.s - last.pose.s) > 0.25) S.frames.push(new Look(m.t, m.pose, m.odo, lines, m.lines.filter(L => L.gap), m.h));
      addFrame(S.tracks, {lines}, m.pose, true); S.dirty = true;
      await paintPending(false);
      emitLive(false);
      if (!S.lastTileSend || performance.now() - S.lastTileSend > 900){ S.lastTileSend = performance.now(); await flushTiles(m.pose, false); }
      break; }
    // the curbs near an earlier look as they turned out to be: from here on they count, and what was guessed about them while they were still ahead is forgotten
    case 'late': { let to = null; for (const q of m.looks){ const F = frameAt(q.t); if (!F) continue; F.lines = F.lines.filter(L => !L.k).concat(q.lines); F.open = q.open; F.late = true; addFrame(S.tracks, {lines: q.lines}, F.pose, true); to = F.pose.s + 23; }
      // the looks in between were taken from the same place (at a stop sign, say). What they guessed at across the junction was never made good: it goes too
      { const n = m.looks.length, t1 = m.end ? 1e12 : n ? m.looks[n-1].t : -1e12; for (let i=S.frames.length-1; i>=0 && S.frames[i].t > S.lateT; i--){ const F = S.frames[i]; if (F.t <= t1 && !F.late && F.lines.some(L => L.k)) F.lines = F.lines.filter(L => !L.k); } S.lateT = Math.max(S.lateT, t1); }
      if (to != null){ for (const T of S.tracks) if (T.early){ for (const b of T.bins.keys()) if (b < to){ T.bins.delete(b); T.changed = true; } if (!T.bins.size) T.dead = true; } S.tracks = S.tracks.filter(T => !T.dead); S.dirty = true; emitLive(false); }
      break; }
    // lines the road tracker took back (a seam, a gutter): forget them, here and in the looks the finished map is made from
    case 'gone': { const ids = new Set(m.ids), has = L => ids.has(L.id), s1 = S.frames.length ? S.frames[S.frames.length-1].pose.s : 0;
      for (let i=S.frames.length-1; i>=0 && S.frames[i].pose.s > s1 - 400; i--){ const F = S.frames[i], A = F.lines; if (A.some(has)) F.lines = A.filter(L => !has(L)); }
      const n = S.tracks.length; S.tracks = S.tracks.filter(T => !(T.keys.size && [...T.keys].every(k => ids.has(k)))); if (S.tracks.length < n){ S.dirty = true; emitLive(false); }
      break; }
    case 'img': await onImg(m); break;
    case 'carpet': carpetLook(m); break;   // one answer of the lane model, once the car has driven through what it showed
    case 'kfLines': { const F = S.frames.find(f => Math.abs(f.t - m.t) < 1e-6); if (F) F.lines = m.lines; break; }
    case 'kfList': postMessage({type:'reply', id: m.id, list: S.kf.map(k => ({t: k.t}))}); break;
    case 'kfGet': { const r = S.kf[m.i] ? await get(S.kf[m.i].k) : null; postMessage({type:'reply', id: m.id, blob: r && r.blob, meta: r && {...r.meta, grid: undefined}}); break; }
    case 'flush': await paintPending(true); emitLive(true); await flushTiles(null, false); break;
    case 'strips': { if (m.on) S.strips = []; postMessage({type: 'reply', id: m.id, strips: S.strips || []}); break; }
    case 'improve': { await paintPending(true); emitLive(true); const r = await improve(m); if (r) postMessage({type:'reply', id: m.id, ...r}); break; }
    case 'loadTiles': {
      const ks = await keys('tile:'+m.key+':'); const out = [], tr = [];
      for (const k of ks.slice(0, 400)){ const r = await get(k); if (!r || !r.blob) continue; try { const bm = await createImageBitmap(r.blob); out.push({key: r.i+','+r.j, i: r.i, j: r.j, size: r.size || TS, bm}); tr.push(bm); } catch(e){} }
      if (out.length) postMessage({type:'tiles', tiles: out}, tr);
      break; }
  }
}

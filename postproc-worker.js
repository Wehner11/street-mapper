// Map post-processing worker: lane-marking fusion, road photo mosaic, forward speed from the road texture,
// keyframe storage, and the detailed "Improve map" pass with road common sense. Runs off the main thread.
'use strict';
try { importScripts('markings.js' + self.location.search); } catch(e){}

// ---------------- storage (same IndexedDB as the app) ----------------
const DB = 'street-mapper', ST = 'map';
let dbP = null;
function idb(){ if (!dbP) dbP = new Promise((res, rej) => { const r = indexedDB.open(DB, 1); r.onupgradeneeded = () => r.result.createObjectStore(ST); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); }); return dbP; }
async function put(k, v){ try { const db = await idb(); await new Promise((res, rej) => { const tx = db.transaction(ST, 'readwrite'); tx.objectStore(ST).put(v, k); tx.oncomplete = res; tx.onerror = () => rej(tx.error); }); } catch(e){} }
async function get(k){ try { const db = await idb(); return await new Promise((res, rej) => { const r = db.transaction(ST).objectStore(ST).get(k); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); }); } catch(e){ return null; } }
async function keys(prefix){ try { const db = await idb(); return await new Promise((res, rej) => { const r = db.transaction(ST).objectStore(ST).getAllKeys(IDBKeyRange.bound(prefix, prefix + '\uffff')); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); }); } catch(e){ return []; } }
async function delRange(prefix){ try { const db = await idb(); await new Promise((res, rej) => { const tx = db.transaction(ST, 'readwrite'); tx.objectStore(ST).delete(IDBKeyRange.bound(prefix, prefix + '\uffff')); tx.oncomplete = res; tx.onerror = () => rej(tx.error); }); } catch(e){} }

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
    const fwd = F0*ca - R0*sa, right = R0*ca + F0*sa, zc = fwd*c + h*s;   // the camera may look a little left or right of where the car goes if (zc < 0.2) return false;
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
async function paint(job, base){
  const {cam, pose, sc, px, iw, ih, grid} = job, proj = projector(cam, pose), o = {u:0, v:0}, cor = corridor(job.lines);
  const corT = []; for (let f=0; f<=27; f++) corT.push(cor(f));
  const sn = Math.sin(base.hd), cs = Math.cos(base.hd), FMIN = 5.5, FMAX = 26, RMAX = 9, gain = job.gain || 1;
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
        const su = u*sc - 0.5, sv = v*sc - 0.5, ix = Math.max(0, Math.min(iw-2, su|0)), iy = Math.max(0, Math.min(ih-2, sv|0)), fx = Math.min(1, Math.max(0, su-ix)), fy = Math.min(1, Math.max(0, sv-iy));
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
  for (const T of tiles.values()){ if (!T.dirty) continue; T.dirty = false; T.unsaved = true;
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
  const job = {t: m.t, cam: m.cam, pose: m.pose, sc: m.sc, px, iw, ih, grid, base: m.base, yaw: m.yaw||0};
  job.gain = roadGain(job);
  speedFrom(job);
  // keep a keyframe for the detailed pass after the drive (about two a second)
  if (m.t - lastKfT >= 0.38){
    lastKfT = m.t;
    const blob = await c.convertToBlob({type:'image/jpeg', quality:0.8});
    const meta = {t: m.t, cam: m.cam, pose: m.pose, sc: m.sc, base: m.base, yaw: m.yaw||0, grid, gain: job.gain, iw, ih};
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

// ---------------- lane markings: one track per painted line ----------------
function newTrack(){ return {id: S.nextId++, e:[], n:[], s:[], w:[], last:null, lastS:-1e9, nObs:0, dv:0, yv:0, kv:0, fv:0, lv:0, qv:[0,0,0,0], seen:new Map(), paint:new Map(), keys:new Set(), known:null, ev:0, built:null, changed:true}; }
function lineSamples(L, pose){
  const sn = Math.sin(pose.hd), cs = Math.cos(pose.hd), fa = Math.max(L.f0, 4.5), fb = Math.min(L.f1, 22), out = [];   // near part only: a small heading error swings the far end sideways
  if (fb - fa < 2.5) return out;
  for (let f = Math.ceil(fa); f <= fb; f += 1){ const r = L.a + L.b*f + L.c*f*f; out.push({e: pose.e + f*sn + r*cs, n: pose.n + f*cs - r*sn, s: pose.s + f, f}); }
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
// Places where the road was seen to be open at the side (side streets, driveways): counted per square metre
function noteOpen(tracks, F, pose){ if (!F.open || !F.open.length) return; const O = tracks.open || (tracks.open = new Map()), sn = Math.sin(pose.hd), cs = Math.cos(pose.hd);
  for (const g of F.open) for (let i=0;i+1<g.p.length;i++){ const [a, b] = [g.p[i], g.p[i+1]], n = Math.max(1, Math.ceil(b[0] - a[0])); for (let k=0;k<n;k++){ const f = a[0] + (b[0]-a[0])*k/n, r = a[1] + (b[1]-a[1])*k/n, key = Math.round(pose.e + f*sn + r*cs) + ',' + Math.round(pose.n + f*cs - r*sn); O.set(key, (O.get(key)||0) + 1); } } }
const isOpen = (O, e, n) => { if (!O) return false; let c = 0; for (let i=-1;i<=1;i++) for (let j=-1;j<=1;j++) c += O.get(Math.round(e + i) + ',' + Math.round(n + j)) || 0; return c >= 3; };
function addFrame(tracks, F, pose){
  const obs = []; noteOpen(tracks, F, pose);
  for (const L of F.lines){ if (L.now === 0){ const T = tracks.find(T => T.keys.has(L.id)); if (T) knowPaint(T, L, pose); continue; } const pts = lineSamples(L, pose); if (pts.length >= 3) obs.push({L, pts}); }
  const pairs = [], byId = new Map(), own = new Set();
  // the road tracker numbers its lines: the same number is the same paint, wherever GPS puts it
  obs.forEach((o, oi) => { if (o.L.id == null) return; const T = tracks.find(T => T.keys.has(o.L.id)); if (T && !own.has(T)){ byId.set(oi, T); own.add(T); } });
  for (let oi=0; oi<obs.length; oi++) if (!byId.has(oi)) for (const T of tracks){ if (own.has(T) || isEdge(T) !== !!obs[oi].L.k) continue; if (pose.s - T.lastS > (obs[oi].L.k ? 8 : 30)) continue; const d = trackDist(T, obs[oi].pts); if (d < 0.8) pairs.push({oi, T, d}); }
  pairs.sort((a,b) => a.d - b.d);
  const usedO = new Set(), usedT = new Set(), assign = new Map(byId);
  for (const p of pairs){ if (usedO.has(p.oi) || usedT.has(p.T)) continue; usedO.add(p.oi); usedT.add(p.T); assign.set(p.oi, p.T); }
  obs.forEach((o, oi) => {
    let T = assign.get(oi); if (!T){ T = newTrack(); tracks.push(T); }
    const L = o.L, len = o.pts.length, q = L.id != null ? 1 : Math.min(1, (L.n || 20)/20); if (L.id != null) T.keys.add(L.id);
    for (const p of o.pts){ const w = q/(1 + (p.f/12)**2); T.e.push(p.e); T.n.push(p.n); T.s.push(p.s); T.w.push(w); }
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
const stylized = s => (((s % 12) + 12) % 12 < 3 ? 1 : 0);   // standard 3 m dash, 9 m gap
// A track's samples → smooth polyline(s) at 1 m steps, split where nothing was seen for a while.
function buildTrack(T, sigma, minObs, minLen){
  if (T.nObs < minObs) return null;
  const bins = new Map();
  for (let i=0;i<T.s.length;i++){ const b = Math.floor(T.s[i]); let B = bins.get(b); if (!B){ B = {s:b+0.5, e:0, n:0, w:0}; bins.set(b, B); } B.e += T.e[i]*T.w[i]; B.n += T.n[i]*T.w[i]; B.w += T.w[i]; }
  const arr = [...bins.values()].filter(B => B.w > 0.05).sort((a,b) => a.s - b.s);
  if (arr.length < minLen) return null;
  for (const B of arr){ B.e /= B.w; B.n /= B.w; }
  const out = [], R = Math.ceil(sigma*2.5);
  for (let i=0;i<arr.length;i++){ let se=0, sn=0, sw=0;
    for (let j=Math.max(0,i-R); j<=Math.min(arr.length-1,i+R); j++){ const ds = arr[j].s - arr[i].s; if (Math.abs(ds) > R) continue; const w = arr[j].w*Math.exp(-ds*ds/(2*sigma*sigma)); se += arr[j].e*w; sn += arr[j].n*w; sw += w; }
    out.push({s: arr[i].s, e: se/sw, n: sn/sw}); }
  const curb = T.kv > T.lv*0.5 && !(T.yv > T.lv*0.4), dashed = !curb && T.dv > T.lv*0.5, yellow = T.yv > T.lv*0.4;
  // a double line (two yellows side by side) seen as double over 40% of the stretch: solid pair, or a passing zone
  const qs = T.qv ? T.qv[1] + T.qv[2] + T.qv[3] : 0, double = yellow && qs > T.lv*0.4 ? ['solid', 'dashed-left', 'dashed-right'][[1,2,3].reduce((b, q) => T.qv[q] > T.qv[b] ? q : b, 1) - 1] : undefined;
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
    else if (q && p.s - q.s > 1.5) for (let s = q.s + 1; s < p.s - 0.5; s += 1){ const k = (s - q.s)/(p.s - q.s); cur.push({s, e: q.e + (p.e-q.e)*k, n: q.n + (p.n-q.n)*k, inf: true}); }
    cur.push(p); }
  if (cur.length) segs.push(cur);
  const res = [];
  for (const sg of segs){ if (sg.length < minLen) continue;
    res.push({tid: T.id, bare0: !!sg.bare0, bare1: !!sg.bare1, pts: sg, dashed, yellow, curb, soft: curb && T.fv > T.kv*0.5, measured, double, ev: T.ev,
      paint: sg.map(p => { if (!dashed) return 1; if (p.inf) return stylized(p.s); if (measured){ const sb = Math.floor(p.s), se = T.seen.get(sb)||0; if (se) return (T.paint.get(sb)||0)/se >= 0.5 ? 1 : 0; } return stylized(p.s); })}); }
  return res;
}
// Two tracks that are really one painted line (lost for a moment, picked up again): merge them.
function mergeTracks(tracks, sNow, tol=0.55){
  const live = tracks.filter(T => T.nObs >= 2 && (sNow == null || T.lastS > sNow - 250));
  const pts = new Map(); for (const T of live){ const b = buildTrack(T, 1.5, 1, 1); const m = new Map(); if (b) for (const sg of b) for (const p of sg.pts) m.set(Math.floor(p.s), p); pts.set(T, m); }
  for (let a=0; a<live.length; a++){ const A = live[a]; if (A.dead) continue;
    for (let b=a+1; b<live.length; b++){ const B = live[b]; if (B.dead || isEdge(A) !== isEdge(B)) continue;
      const ma = pts.get(A), mb = pts.get(B), ds = [];
      for (const [k, p] of mb){ const q = ma.get(k); if (q) ds.push(Math.hypot(q.e-p.e, q.n-p.n)); }
      if (ds.length >= 5 && median(ds) < tol){
        for (let i=0;i<B.s.length;i++){ A.e.push(B.e[i]); A.n.push(B.n[i]); A.s.push(B.s[i]); A.w.push(B.w[i]); }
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
  return {id: L.id || ('t'+L.tid), pts, paint, inf, yellow: !!L.yellow, dashed: !!L.dashed, curb: !!L.curb, soft: L.soft || undefined, double: L.double || undefined, ev: L.ev||1, conf: L.conf != null ? +L.conf.toFixed(2) : Math.min(1, (L.ev||1)/10), ...extra};
}
function emitLive(force){
  const now = performance.now(); if (!force && (now - S.lastEmit < 700 || !S.dirty)) return;
  S.lastEmit = now; S.dirty = false; const t0 = performance.now();
  const sNow = S.frames.length ? S.frames[S.frames.length-1].pose.s : null;
  if ((S.mergeN = (S.mergeN||0) + 1) % 4 === 0 || force) S.tracks = mergeTracks(S.tracks, force ? null : sNow);
  // only what changed travels to the map (long drives would otherwise resend everything twice a second)
  const changed = [], ids = [];
  for (const T of S.tracks){ const was = T.changed; if (was){ T.built = (buildTrack(T, 2, 3, 8) || []).map((L, i) => pack({...L, id: 't'+T.id+'_'+i})); T.changed = false; }
    for (const L of T.built){ ids.push(L.id); if (was) changed.push(L); } }
  postMessage({type:'lanes', changed, ids, tracks: S.tracks.length, ms: +(performance.now()-t0).toFixed(1)});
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
function refProj(R, e, n){   // nearest point on the reference: {s, d (right of travel positive), dd}
  let best = {dd: 1e18, s: 0, d: 0};
  for (let i=0;i<R.length-1;i++){ const A = R[i], B = R[i+1], ve = B.e-A.e, vn = B.n-A.n, L2 = ve*ve + vn*vn || 1e-9;
    if (Math.abs(e - A.e) > 80 + Math.abs(ve) || Math.abs(n - A.n) > 80 + Math.abs(vn)) continue;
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
    for (let i=0;i<L.pts.length;i++){ const p = L.pts[i], q = refProj(R, p.e, p.n), k = Math.round(q.s); if (!st.has(k)) st.set(k, {d: q.d, paint: L.paint ? L.paint[i] : 1, inf: !!p.inf, dashed: L.dashed}); }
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
const slopeAt = (m, s) => { const a = m.st.get(s-3), b = m.st.get(s+3); return a && b ? (b.d - a.d)/6 : null; };
// Road common sense: join broken lines, put back missing lane lines at the usual spacing, carry lines on where
// the road obviously continues, and lay out the other direction of a confirmed two-way road.
function infer(R, M, stats, ctx){
  const occupied = (s, d, self, tol=0.8) => M.some(o => o !== self && o.st.has(s) && Math.abs(o.st.get(s).d - d) < tol);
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
  const joinAll = () => { let joined = true;
  while (joined){ joined = false; M.sort((a,b) => a.s0 - b.s0);
    outer: for (const A of M){ for (const B of M){ if (A === B || B.s0 <= A.s1 || B.s0 - A.s1 > 80 || A.yellow !== B.yellow || !!A.curb !== !!B.curb || A.bare1 || B.bare0) continue;
      const gap = B.s0 - A.s1, mA = endSlope(A, true), mB = endSlope(B, false), dA = A.st.get(A.s1).d, dB = B.st.get(B.s0).d;
      if (A.curb){   // the road's edge: joined where it was only out of view, never across a side street or driveway that was seen to be open
        if (Math.abs(dA - dB) > 0.5 + gap*0.012) continue; let open = 0; for (let s = A.s1+1; s < B.s0; s++){ const u = (s - A.s1)/gap, q = refPoint(R, s, dA + (dB - dA)*u); if (isOpen(ctx.openings, q.e, q.n)) open++; } if (open >= 3) continue;
        for (let s = A.s1+1; s < B.s0; s++){ const u = (s - A.s1)/gap; A.st.set(s, {d: dA + (dB - dA)*(3*u*u - 2*u*u*u), paint: 1, inf: gap > 7, dashed: false}); }
        for (const [s, p] of B.st) A.st.set(s, p); A.soft = A.soft && B.soft; A.s1 = B.s1; A.bare1 = B.bare1; A.ev += B.ev; M.splice(M.indexOf(B), 1); stats.joined++; joined = true; break outer; }
      if (Math.abs(dA + mA*gap - dB) > 0.45 + gap*0.012 || Math.abs(mA - mB) > 0.05) continue;
      for (let s = A.s1+1; s < B.s0; s++){ const u = (s - A.s1)/gap, h00 = 2*u*u*u - 3*u*u + 1, h10 = u*u*u - 2*u*u + u, h01 = -2*u*u*u + 3*u*u, h11 = u*u*u - u*u;
        A.st.set(s, {d: h00*dA + h10*gap*mA + h01*dB + h11*gap*mB, paint: A.dashed ? stylized(s) : 1, inf: true, dashed: A.dashed}); }
      for (const [s, p] of B.st) A.st.set(s, p);
      A.s1 = B.s1; A.bare1 = B.bare1; A.ev += B.ev; M.splice(M.indexOf(B), 1); stats.joined++; joined = true; break outer; } } }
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
      let n = 0;
      for (let s = sEnd + dir; Math.abs(s - sEnd) <= 100 && B.st.has(s); s += dir){ const sb = slopeAt(B, s); if (sb != null && Math.abs(sb - mB) > 0.04) break;
        const d = B.st.get(s).d + off; if (occupied(s, d, A)) break; A.st.set(s, {d, paint: A.dashed ? stylized(s) : 1, inf: true, dashed: A.dashed}); n++; }
      if (n){ if (dir > 0) A.s1 += n; else A.s0 -= n; stats.extended += n; } } }
  joinAll();   // carried-on lines may now meet the next piece of the same line
  // 3. a line missing between two lines two lanes apart (hidden by traffic all the way): put it back, dashed white
  const mids = new Map();
  for (let s = Math.ceil(sMin); s <= sMax; s++){ const here = M.filter(m => !m.curb).map(m => dAt(m, s)).filter(d => d != null).sort((a,b)=>a-b);
    for (let i=0;i+1<here.length;i++){ const g = here[i+1] - here[i]; if (g > LW*1.7 && g < LW*2.3){ const d = (here[i] + here[i+1])/2, key = Math.round(d/1.5); if (!mids.has(key)) mids.set(key, new Map()); mids.get(key).set(s, d); } } }
  for (const run of mids.values()){ const ks = [...run.keys()].sort((a,b)=>a-b); let seg = [];
    const flush = () => { if (seg.length >= 20){ const m = {id: 'inf'+(stats.added+1), st: new Map(), s0: seg[0], s1: seg[seg.length-1], yellow: false, dashed: true, ev: 0, inferred: 'missing lane line'};
      for (const s of seg) m.st.set(s, {d: run.get(s), paint: stylized(s), inf: true, dashed: true}); M.push(m); stats.added++; } seg = []; };
    for (const s of ks){ if (seg.length && s - seg[seg.length-1] > 3) flush(); seg.push(s); } flush(); }
  // 5. two-way road, only when confirmed: a yellow centre line on our left PLUS a second sign of traffic the other
  //    way (oncoming headlights/vehicles, or a dashed yellow passing zone), at town speeds, one or two lanes our way.
  //    The other side gets the same lanes, flagged inferred until a drive the other way confirms them.
  const Y = M.filter(m => m.yellow && !m.inferred && dMed(m) < 0);
  for (const yl of Y){
    const yd0 = dMed(yl), right = M.filter(m => m !== yl && !m.yellow && !m.inferred && dMed(m) > yd0);
    const lanesRight = new Set(right.filter(m => !m.curb).map(m => Math.round((dMed(m) - yd0)/LW)));
    const oncoming = (ctx.oncoming || 0) >= 2, passing = yl.dashed;
    const town = ctx.vMed == null || ctx.vMed < 22;
    const confirmed = (oncoming || passing) && town && right.length && lanesRight.size <= 2;
    stats.twoWay = stats.twoWay || {}; stats.twoWay[yl.id] = {oncoming: ctx.oncoming||0, passing, town, lanesRight: lanesRight.size, confirmed: !!confirmed};
    if (!confirmed) continue;
    for (const m of right){ const mm = {id: 'mir_'+m.id, st: new Map(), s0: 1e9, s1: -1e9, yellow: false, dashed: m.dashed, curb: !!m.curb, soft: m.soft, ev: 0, inferred: 'other direction'};
      for (const [s, p] of m.st){ const yd = dAt(yl, s); if (yd == null) continue; const d = 2*yd - p.d; if (occupied(s, d, null, 0.9)) continue;
        mm.st.set(s, {d, paint: m.dashed ? stylized(s) : 1, inf: true, dashed: p.dashed}); mm.s0 = Math.min(mm.s0, s); mm.s1 = Math.max(mm.s1, s); }
      if (mm.st.size >= 15){ M.push(mm); stats.mirrored++; } } }
  // lane count along the road (for the highway cross-check)
  ctx.laneCount = [];
  for (let s = Math.ceil(sMin); s <= sMax; s += 25){ const ds = M.filter(m => !m.curb && (!m.inferred || m.inferred === 'missing lane line')).map(m => dAt(m, s)).filter(d => d != null); if (ds.length >= 2) ctx.laneCount.push({s, lanes: Math.round((Math.max(...ds) - Math.min(...ds))/LW)}); }
  // back to map coordinates
  return M.map(m => {
    const ks = [...m.st.keys()].sort((a,b)=>a-b), ds = smoothArr(ks.map(s => m.st.get(s).d), 1.2), pts = [], paint = [];
    let prevS = null;
    ks.forEach((s, i) => { const p = m.st.get(s), q = refPoint(R, s, ds[i]); if (prevS != null && s - prevS > 5){ pts.push(null); paint.push(0); } prevS = s; pts.push({e: q.e, n: q.n, inf: p.inf}); paint.push(p.paint); });
    const all = pts.filter(Boolean), frac = all.filter(p => !p.inf).length/Math.max(1, all.length);
    return {id: m.id, pts, paint, yellow: m.yellow, dashed: m.dashed, curb: !!m.curb, soft: m.soft, double: m.double, ev: m.ev,
      conf: m.inferred ? (m.inferred === 'other direction' ? 0.25 : 0.4) : Math.min(1, 0.3 + m.ev/12)*(0.5 + 0.5*frac), inferred: m.inferred || null};
  });
}
function splitNull(L){ const out = []; let cur = {...L, pts: [], paint: []};
  L.pts.forEach((p, i) => { if (!p){ if (cur.pts.length >= 2) out.push(cur); cur = {...L, pts: [], paint: []}; return; } cur.pts.push(p); cur.paint.push(L.paint[i]); });
  if (cur.pts.length >= 2) out.push(cur); return out; }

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
  const R = makeRef(poses);
  for (const lc of ctx.laneCount){
    const p = refPoint(R, lc.s, 0), q = toLL(p.e, p.n); let best = null, bd = 25;
    for (const w of ways) for (const g of w.geometry){ const d = Math.hypot((g.lat - q.lat)*110540, (g.lon - q.lon)*111320*Math.cos(q.lat*Math.PI/180)); if (d < bd){ bd = d; best = w; } }
    if (!best) continue;
    const t = best.tags, n = +(t['lanes:forward'] || (t.oneway === 'yes' || /motorway/.test(t.highway) ? t.lanes : null) || 0);
    if (n && Math.abs(n - lc.lanes) >= 1) flags.push({s: lc.s, seen: lc.lanes, hint: n});
  }
  stats.recheck = flags.length;   // stretches to look at again (internal only)
  ctx.recheck = flags;
}

async function improve(m){
  const t0 = performance.now(), stats = {frames: S.frames.length, joined: 0, added: 0, extended: 0, mirrored: 0, absorbed: 0};
  const prog = (f, msg) => postMessage({type:'progress', f: 0.3 + f*0.7, msg});
  prog(0, 'Improving map: smoothing the route');
  await paintPending(true);
  const poses = refineRoute(); stats.routeLen = poses.length ? Math.round(poses[poses.length-1].s) : 0;
  // 1. fuse every frame again along the refined route, stricter than live
  prog(0.05, 'Improving map: joining lane lines'); await sleep0();
  let tracks = [];
  S.frames.forEach((F, i) => addFrame(tracks, F, poses[i]));
  const openings = tracks.open; tracks = mergeTracks(tracks, null, 0.9);
  const lines = [];
  for (const T of tracks){ const b = buildTrack(T, 3, 5, 12); if (b) for (const L of b) lines.push(L); }
  stats.observed = lines.length;
  if (!lines.length && !S.kf.length) return {lines: null, absorbed: [], stats};
  const R = makeRef(poses);
  // 2. lines from earlier drives over the same road: each new drive confirms or corrects them
  const absorbed = [];
  for (const O of (m.old || [])){
    const pts = []; for (let i=0;i<O.pts.length/2;i++) pts.push({e: O.pts[i*2], n: O.pts[i*2+1], inf: O.inf && O.inf[i]});
    if (pts.filter(p => refProj(R, p.e, p.n).dd < 900).length < 5) continue;
    let best = null, bd = 0.9;
    for (const L of lines){ if (!!L.curb !== !!O.curb) continue; const ds = []; for (const p of pts){ let dm = 1e9; for (const q of L.pts) dm = Math.min(dm, (q.e-p.e)**2 + (q.n-p.n)**2); if (dm < 9) ds.push(Math.sqrt(dm)); }
      if (ds.length >= Math.min(8, pts.length*0.3)){ const md = median(ds); if (md < bd){ bd = md; best = L; } } }
    if (!best) continue;
    const wOld = (O.ev || 1)/((O.ev || 1) + (best.ev || 1));
    for (const q of best.pts){ let bp = null, dm = 1e9; for (const p of pts){ if (p.inf) continue; const d = (q.e-p.e)**2 + (q.n-p.n)**2; if (d < dm){ dm = d; bp = p; } } if (bp && dm < 1.44){ q.e += (bp.e - q.e)*wOld; q.n += (bp.n - q.n)*wOld; } }
    for (const p of pts){ let dm = 1e9; for (const q of best.pts) dm = Math.min(dm, (q.e-p.e)**2 + (q.n-p.n)**2); if (dm > 4){ best.pts.push({e: p.e, n: p.n, inf: p.inf}); best.paint.push(1); } }
    const order = best.pts.map((p, i) => ({p, a: best.paint[i], s: refProj(R, p.e, p.n).s})).sort((a,b)=>a.s-b.s);
    best.pts = order.map(o => o.p); best.paint = order.map(o => o.a); best.ev = (best.ev || 1) + (O.ev || 1); best.yellow = best.yellow || O.yellow;
    absorbed.push(O.id); stats.absorbed++;
  }
  // 3. common sense
  prog(0.15, 'Improving map: filling gaps with road sense'); await sleep0();
  const ctx = {vMed: S.v ?? m.vGps ?? null, oncoming: m.oncoming || 0, openings};
  const stamp = Date.now().toString(36);
  const M = toRoad(R, lines.map((L, i) => ({...L, id: 'L'+stamp+'_'+i})));
  const out = [];
  if (M.length) for (const L of infer(R, M, stats, ctx)) for (const piece of splitNull(L)) out.push(piece);
  if (m.osm) await osmLaneCheck(ctx, poses, m.origin, stats);
  // 4. paint the road photo again from the keyframes along the refined route (refined views out-weigh live ones)
  if (S.kf.length){
    const tq = S.frames.map(f=>f.t);
    const poseFor = t => { if (!tq.length) return null; let lo = 0, hi = tq.length-1; if (t <= tq[0]) return poses[0]; if (t >= tq[hi]) return poses[hi];
      while (hi - lo > 1){ const mid = (lo+hi)>>1; if (tq[mid] <= t) lo = mid; else hi = mid; } const k = (t - tq[lo])/((tq[hi]-tq[lo])||1), A = poses[lo], B = poses[hi];
      return {e: A.e+(B.e-A.e)*k, n: A.n+(B.n-A.n)*k, hd: A.hd + (B.hd-A.hd)*k}; };
    // start every tile this drive touched again from how it was before the drive (so the live sketch,
    // placed along the rougher live route, leaves no ghost), then paint along the refined route
    S.resetPending = new Set(S.touched);
    for (const k of S.touched) tiles.delete(k);
    S.refined = true;
    for (let i=0;i<S.kf.length;i++){
      const rec = await get(S.kf[i].k); if (!rec || !rec.blob) continue;
      try {
        const bm = await createImageBitmap(rec.blob), iw = bm.width, ih = bm.height, c = new OffscreenCanvas(iw, ih), x = c.getContext('2d', {willReadFrequently:true}); x.drawImage(bm, 0, 0); bm.close();
        const meta = rec.meta, px = x.getImageData(0, 0, iw, ih).data, p = S.source === 'video' ? poseFor(meta.t) : null;
        const base = p ? {e: p.e, n: p.n, hd: p.hd + (meta.yaw||0)} : meta.base;
        tileClock++;
        await paint({cam: meta.cam, pose: meta.pose, sc: meta.sc, px, iw, ih, grid: meta.grid, gain: meta.gain, lines: linesAt(meta.t)}, base);
        if (i % 15 === 14) await flushTiles(base, false);
      } catch(e){}
      if (i % 4 === 0) prog(0.2 + 0.75*(i+1)/S.kf.length, `Improving map: repainting the road (${i+1}/${S.kf.length})`);
    }
  }
  await flushTiles(null, false);
  for (const T of [...tiles.values()]){ T.unsaved = true; await saveTile(T, false); }
  // tiles the live route touched but the refined one didn't: back to how they were
  for (const k of (S.resetPending || [])){ const [i, j] = k.split(',').map(Number); await tileGet(i, j, 'tilebak:'); const T = tiles.get(k); T.dirty = true; T.unsaved = true; await saveTile(T, false); }
  S.resetPending = null; await flushTiles(null, false);
  // 5. road markings (arrows, words, stop lines, crosswalks, hatched areas, shields) off the finished road photo
  let marks = [];
  if (self.Marks && poses.length > 1){ prog(0.97, 'Improving map: reading the road markings'); await sleep0();
    try { marks = await findMarks(R, M, poses[poses.length-1].s); stats.marks = marks.length; } catch(e){ stats.marksErr = String(e && e.message); } }
  await delRange('tilebak:'+S.key+':'); S.touched = new Set();
  stats.ms = Math.round(performance.now() - t0); stats.lines = out.length; stats.inferredLines = out.filter(L => L.inferred).length;
  stats.vMed = ctx.vMed != null ? +ctx.vMed.toFixed(1) : null;
  const tr = marks.filter(k => k.crop).map(k => k.crop.px.buffer);
  postMessage({type:'reply', id: m.id, lines: out.map(L => pack(L, {inferred: L.inferred})), absorbed, stats, marks, route: poses.map(p => [+p.e.toFixed(2), +p.n.toFixed(2)])}, tr);
  return null;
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
async function findMarks(R, M, sEnd){
  const res = RES, DH = 12, Wd = Math.round(2*DH/res), CH = 100, OV = 10, out = [];
  const lineFns = M.map(m => (s) => { const k = Math.round(s), p = m.st.get(k); if (p) return p.d; const a = m.st.get(Math.floor(s)), b = m.st.get(Math.ceil(s)); return a ? a.d : b ? b.d : null; });
  for (let sA = -5; sA < sEnd + 20; sA += CH - OV){
    const Hn = Math.round(CH/res), px = new Uint8ClampedArray(Wd*Hn*4);
    let any = 0;
    for (let y=0;y<Hn;y++){ const s = sA + y*res;
      for (let x=0;x<Wd;x++){ const d = -DH + (x+0.5)*res, p = refPoint(R, s, d), ti = Math.floor(p.e/TS), tj = Math.floor(p.n/TS);
        const T = tiles.get(ti+','+tj) || await tileRO(ti, tj); if (!T) continue;
        const ix = Math.floor((p.e - ti*TS)/RES), iy = Math.floor(((tj+1)*TS - p.n)/RES); if (ix < 0 || iy < 0 || ix >= TP || iy >= TP) continue;
        const q = (iy*TP + ix)*4; if (!T.rgba[q+3]) continue; const o = (y*Wd + x)*4;
        px[o] = T.rgba[q]; px[o+1] = T.rgba[q+1]; px[o+2] = T.rgba[q+2]; px[o+3] = 255; any++; } }
    if (any < 2000) continue;
    const r = Marks.find(px, Wd, Hn, res, {d0: -DH, s0: sA, lines: lineFns});
    for (const k of r.marks){
      if (k.s < sA + (sA > -5 ? OV/2 : -1e9) || k.s > sA + CH - OV/2) continue;   // each overlap belongs to one piece
      // US road arrows are white and sit in the middle of a lane: a yellow one, or one lying on a lane line, is the line's own paint
      if (k.kind === 'arrow' && (k.yellow || lineFns.some(f => { const d = f(k.s); return d != null && Math.abs(d - k.d) < 0.7; }))) continue;
      const c = refPoint(R, k.s, k.d), a = refPoint(R, k.s - 1, k.d), b = refPoint(R, k.s + 1, k.d);
      const mk = {kind: k.kind, sub: k.sub || null, e: +c.e.toFixed(2), n: +c.n.toFixed(2), hd: +Math.atan2(b.e - a.e, b.n - a.n).toFixed(3), ls: k.ls, ld: k.ld, yellow: k.yellow, s: +k.s.toFixed(1), d: +k.d.toFixed(2)};
      if (k.read) mk.crop = Marks.crop(px, Wd, Hn, k.box, res);
      out.push(mk); }
    await sleep0();
  }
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
      statD = null; prevLg = null; statN = 0; S.touched = new Set();
      S.key = m.key; S.source = m.source || 'video'; S.frames = []; S.speeds = []; S.tracks = []; S.pending = []; S.prevBev = null; S.vHist = []; S.v = null; S.dirty = false; S.refined = false;
      await delRange('kf:'+S.key+':'); S.kf = []; kfIdx = 0; lastKfT = -1e9;
      break;
    case 'frame': {
      const F = {t: m.t, pose: m.pose, odo: m.odo, lines: m.lines.filter(L => !L.gap), open: m.lines.filter(L => L.gap)};
      S.frames.push(F); addFrame(S.tracks, F, m.pose); S.dirty = true;
      await paintPending(false);
      emitLive(false);
      if (!S.lastTileSend || performance.now() - S.lastTileSend > 900){ S.lastTileSend = performance.now(); await flushTiles(m.pose, false); }
      break; }
    case 'img': await onImg(m); break;
    case 'kfLines': { const F = S.frames.find(f => Math.abs(f.t - m.t) < 1e-6); if (F) F.lines = m.lines; break; }
    case 'kfList': postMessage({type:'reply', id: m.id, list: S.kf.map(k => ({t: k.t}))}); break;
    case 'kfGet': { const r = S.kf[m.i] ? await get(S.kf[m.i].k) : null; postMessage({type:'reply', id: m.id, blob: r && r.blob, meta: r && {...r.meta, grid: undefined}}); break; }
    case 'flush': await paintPending(true); emitLive(true); await flushTiles(null, false); break;
    case 'improve': { await paintPending(true); emitLive(true); const r = await improve(m); if (r) postMessage({type:'reply', id: m.id, ...r}); break; }
    case 'loadTiles': {
      const ks = await keys('tile:'+m.key+':'); const out = [], tr = [];
      for (const k of ks.slice(0, 400)){ const r = await get(k); if (!r || !r.blob) continue; try { const bm = await createImageBitmap(r.blob); out.push({key: r.i+','+r.j, i: r.i, j: r.j, size: r.size || TS, bm}); tr.push(bm); } catch(e){} }
      if (out.length) postMessage({type:'tiles', tiles: out}, tr);
      break; }
  }
}

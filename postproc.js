// Post: map clean-up beside the camera loop, and the "Improve map" pass after a drive.
//  - Lane-relative motion: painted lines are fixed to the road, so the way they move in the picture from one
//    frame to the next is the way the car moved (sideways drift, lane changes, turns). This replaces the
//    "straight north at a fixed speed" guess for videos, and smooths the GPS between fixes when driving live.
//  - Everything heavier runs in postproc-worker.js so it never costs frame time: joining the per-frame line fits
//    into one clean line per painted marking, the road photo mosaic (arrows, words, shields painted on the road),
//    the forward speed read off the road texture, and keyframe storage.
//  - After the drive, Post.improve() re-runs everything over the whole drive (smoothed route, full re-fusion,
//    re-painted road photo) and fills gaps with road common sense (joins, missing lane lines, the other direction).
{
const W = World, V = Vision;
const P = {
  on: true,              // false: old straight-line route and dot lane map
  v: null,               // forward speed estimated from the road texture (m/s), null until known
  pose: null,            // vehicle pose at the last finished frame {t, e, n, hd, s(distance driven)}
  rate: {lat:0, yaw:0},  // sideways m/s and turn rad/s, for extrapolating between frames
  cur: null, prev: null, // lines of the frame being looked at now / of the last finished frame
  stats: {frames:0, matched:0, ms:0, msMax:0, sent:0, imgs:0, capMs:0},
  source: 'video', yaw: 0,
  // Swap-in hook for the offline pass: async (bitmap, meta) => ({lines:[{a,b,c,f0,f1,d,y}]}) | null.
  // Given each stored keyframe (full picture + camera pose), return better lane fits to replace the live ones.
  analyzer: null,
  improving: false, improved: null,
  oncoming: 0,           // sightings of traffic coming the other way (evidence that a road is two-way)
};
// Perception can report a vehicle or headlights moving toward the camera here.
P.noteOncoming = () => { P.oncoming++; };
let worker = null, busyImg = 0, lastImgT = -1e9, lastCons = 0, kinds = null, kindsN = -1;
const waiters = new Map(); let reqId = 1;

function startWorker(){
  if (worker || typeof Worker === 'undefined') return;
  try { worker = new Worker('postproc-worker.js' + (typeof Engine !== 'undefined' ? Engine.TAG : '')); } catch(e){ worker = null; return; }
  worker.onmessage = (ev) => {
    const m = ev.data;
    if (m.type === 'lanes'){ W.setLiveLines(m.changed, m.ids); P.stats.fuseMs = m.ms; P.stats.tracks = m.tracks; }
    else if (m.type === 'speed'){ if (m.v != null) P.v = m.v; P.stats.vq = m.q; P.stats.vRaw = m.raw; }
    else if (m.type === 'tiles'){ for (const t of m.tiles) W.setTile(t); }
    else if (m.type === 'imgdone'){ busyImg = Math.max(0, busyImg-1); P.stats.imgMs = m.ms; }
    else if (m.type === 'progress'){ progress(m.f, m.msg); }
    else if (m.type === 'reply'){ const w = waiters.get(m.id); if (w){ waiters.delete(m.id); w(m); } }
  };
  worker.onerror = (e) => { console.warn('postproc worker', e.message); };
}
P.post = (msg, tr) => { if (worker) worker.postMessage(msg, tr || []); };
const ask = (msg) => new Promise(res => { if (!worker) return res(null); const id = reqId++; waiters.set(id, res); worker.postMessage({...msg, id}); });

// A new mapping run begins. start = where the route begins, hd = vehicle heading (radians clockwise from north).
P.begin = (source, start, hd, yaw) => {
  startWorker();
  P.source = source; P.yaw = yaw || 0; P.v = null; P.cur = P.prev = null; P.lookH = null; busyImg = 0; lastImgT = -1e9;
  P.pose = {t: null, e: start.e, n: start.n, hd: hd || 0, s: 0};
  P.rate = {lat:0, yaw:0}; P.improved = null; P.oncoming = 0; P.gpsV = []; P.stats = {frames:0, matched:0, ms:0, msMax:0, sent:0, imgs:0, capMs:0};
  W.freezeLines();
  P.post({type:'reset', key: W.key || 'walk', source, e: start.e, n: start.n});
  P.post({type:'loadTiles', key: W.key || 'walk'});
};
P.speed = (fallback) => (P.v != null ? P.v : fallback);

// Vehicle pose at time t, extrapolated from the last finished frame. Pure: safe to call often.
P.poseAt = (t, fallbackSpeed) => {
  const p = P.pose; if (!p) return null;
  if (p.t == null) return {e:p.e, n:p.n, hd:p.hd, s:p.s};
  const dt = Math.max(0, Math.min(1, t - p.t)), v = P.speed(fallbackSpeed);
  const hd = p.hd + P.rate.yaw*dt, hm = p.hd + P.rate.yaw*dt/2, ds = v*dt, dl = P.rate.lat*dt;
  return {e: p.e + Math.sin(hm)*ds + Math.cos(p.hd)*dl, n: p.n + Math.cos(hm)*ds - Math.sin(p.hd)*dl, hd, s: p.s + ds};
};

const at = (L, f) => L.a + L.b*f + L.c*f*f, slope = (L, f) => L.b + 2*L.c*f;
const FR = 9;   // reference distance ahead where lines are compared (well seen, little perspective error)
const med = a => { const s = a.slice().sort((x,y)=>x-y), n = s.length; return n%2 ? s[n>>1] : (s[n/2-1]+s[n/2])/2; };
// Motion between two frames' line sets, the car having moved ds forward. A line r = a + b·f + c·f² seen before,
// after moving ds forward, turning dθ right and sliding dx right, shows up at r'(f) ≈ r(f+ds) − dx − f·dθ.
// turned: the turn, when the motion sensors measured it; then the lines only tell the sideways drift.
function motion(prev, cur, ds, turned){
  const th = [], dx = [], used = new Set();
  for (const L of cur){
    let best = null, bd = 1.0;
    for (const Q of prev){ if (used.has(Q)) continue;
      const d = Math.abs(at(Q, FR+ds) - at(L, FR)); if (d < bd){ bd = d; best = Q; } }
    if (!best) continue; used.add(best);
    const t = turned != null ? turned : slope(best, FR+ds) - slope(L, FR);
    th.push(t); dx.push(at(best, FR+ds) - FR*t - at(L, FR));
  }
  return th.length ? {th: med(th), dx: med(dx), n: th.length} : null;
}

// the lines found in this very pass, slimmed down for the worker
function usable(lanes, tNow){
  const fresh = [];
  const r2 = A => A ? A.map(p => p.map(x => Math.round(x*100)/100)) : null;
  for (const L of lanes){ if (L.gap){ fresh.push({gap: 1, p: [0, 1, 2, 3].map(i => { const f = L.f0 + (L.f1 - L.f0)*i/3; return [+f.toFixed(1), +L.at(f).toFixed(2)]; })}); continue; }   // the road is open at the side here
    if (L.at ? !L.now && !L.known : L.seen !== tNow || (L.hits||1) < 2 || !(L.f1 - L.f0 > 3)) continue;
    // a line of the road tracker: numbered, and with what is known about its paint metre by metre
    const more = L.at ? {now: L.now ? 1 : 0, bare: r2(L.bare), blind: r2(L.blind), known: L.known ? r2([L.known])[0] : null} : null;
    fresh.push({...more, id: L.id, a:L.a, b:L.b, c:L.c, f0:L.f0, f1:L.f1, d:L.dashed && !L.curb?1:0, y:L.yellow?1:0, k:L.curb ? (L.soft ? 2 : 1) : 0, q:L.dbl ? ({'dashed-left':2, 'dashed-right':3}[L.dblKind] || 1) : 0, n:L.n,
      paint: L.paint ? L.paint.map(p=>[Math.round(p[0]*100)/100, Math.round(p[1]*100)/100]) : null}); }
  return fresh;
}
// Recorded video: called on every lane pass. t = the frame's time in the video. Only lines found in this pass.
P.lanes = (t, lanes, tNow, fallbackSpeed) => {
  if (!P.on || !P.pose) return;
  const t0 = performance.now(), fresh = usable(lanes, tNow);
  if (!P.cur || P.cur.t !== t){ if (P.cur) finish(P.cur, fallbackSpeed); P.cur = {t, lines: fresh}; }
  else P.cur.lines = fresh;
  const ms = performance.now() - t0; P.stats.ms = P.stats.ms*0.95 + ms*0.05; P.stats.msMax = Math.max(P.stats.msMax*0.999, ms);
};
// How did the car move between the last finished frame and this one? turned: measured by the motion sensors, or null.
function step(F, ds, dt, turned){
  const m = P.prev && P.prev.lines.length && F.lines.length ? motion(P.prev.lines, F.lines, ds, turned) : null; let th, dx;
  if (m){
    // physical limits: no more than ~0.35 rad/s of turning at speed, ~2 m/s sideways
    th = turned != null ? turned : Math.max(-0.35*dt, Math.min(0.35*dt, m.th)); dx = Math.max(-2*dt, Math.min(2*dt, m.dx));
    P.stats.matched++;
    P.rate.yaw = turned != null ? turned/dt : P.rate.yaw*0.5 + (th/dt)*0.5; P.rate.lat = P.rate.lat*0.5 + (dx/dt)*0.5;
  } else { P.rate.yaw = turned != null ? turned/dt : P.rate.yaw*0.6; P.rate.lat *= 0.5; th = P.rate.yaw*dt; dx = 0; }
  return {th, dx, n: m ? m.n : 0};
}
// Recorded video: a frame is done (the next one started).
function finish(F, fallbackSpeed){
  const p = P.pose;
  if (p.t == null || !(F.t - p.t > 0) || F.t - p.t > 3){ p.t = F.t; P.prev = F; send(F, 0, 0, 0); return; }
  const dt = F.t - p.t, ds = P.speed(fallbackSpeed)*dt, m = step(F, ds, dt, null), hm = p.hd + m.th/2;
  p.e += Math.sin(hm)*ds + Math.cos(p.hd)*m.dx; p.n += Math.cos(hm)*ds - Math.sin(p.hd)*m.dx; p.hd += m.th;
  p.s += ds; p.t = F.t; P.stats.frames++;
  P.prev = F; send(F, ds, m.th, m.dx, m.n);
}
function send(F, ds, th, dx, nm){
  const p = P.pose;
  P.post({type:'frame', t:F.t, pose:{e:p.e, n:p.n, hd:p.hd, s:p.s}, odo:{ds, th, dx, n:nm||0}, lines:F.lines}); P.stats.sent++;
}

// Recorded video, one look of the road tracker (road.js): it knows the road's bends and the car's place on it, so it also
// tells how far the car turned since the last look.
P.look = (t, lanes, tag, heading, fallbackSpeed) => {
  if (!P.on || !P.pose) return; const p = P.pose, F = {t, lines: usable(lanes, tag)}, h0 = P.lookH; P.lookH = heading; P.cur = null;
  if (p.t == null || !(t - p.t > 0) || t - p.t > 3 || h0 == null){ p.t = t; P.prev = F; send(F, 0, 0, 0); return; }
  const dt = t - p.t, ds = P.speed(fallbackSpeed)*dt, th = Math.max(-0.5*dt, Math.min(0.5*dt, Math.atan2(Math.sin(heading - h0), Math.cos(heading - h0)))), hm = p.hd + th/2;
  p.e += Math.sin(hm)*ds; p.n += Math.cos(hm)*ds; p.hd += th; p.s += ds; p.t = t; P.rate.yaw = P.rate.yaw*0.5 + th/dt*0.5; P.rate.lat = 0; P.stats.frames++; P.stats.matched++; P.prev = F; send(F, ds, th, 0, F.lines.length);
};
// Live, about ten times a second: gps is where GPS and the motion sensors (nav.js) say the car was at time t, the moment
// the picture was taken; the lines tell how it drifted sideways since the last step, far finer than GPS can. The lines
// go to the worker with the pose of that same moment: a pose a fifth of a second old bends every line in a curve.
P.live = (t, gps, lanes, tNow, tracked) => {
  if (!P.on || !P.pose) return gps;
  const p = P.pose, first = p.t == null || t - p.t > 3 || t < p.t; if (!first && t - p.t < (tracked ? 0.02 : 0.095)) return p;
  const F = {t, lines: usable(lanes, tNow)}, c0 = performance.now(); if (tracked && gps.gyro) P.prev = null;   // the tracker already holds the lines still; gyroscope and speed carry the car
  if (first){ Object.assign(p, {t, e:gps.e, n:gps.n, hd:gps.hd}); P.prev = F; send(F, 0, 0, 0); return p; }
  if (gps.v > 1 && P.gpsV.length < 5000) P.gpsV.push(gps.v);
  const dt = t - p.t, ds = (gps.v||0)*dt, wrap = a => Math.atan2(Math.sin(a), Math.cos(a)), dh = wrap(gps.hd - p.hd);
  const m = step(F, ds, dt, gps.gyro && P.turned ? P.turned(p.t*1000, t*1000) : null), dl = P.rate.lat*dt;
  const hm = p.hd + (gps.gyro ? dh : m.th)/2, sn = Math.sin(hm), cs = Math.cos(hm);
  p.e += sn*ds + cs*dl; p.n += cs*ds - sn*dl; p.hd = gps.gyro ? gps.hd : p.hd + m.th;
  // pull gently toward the GPS: quickly along the road, where the lines say nothing; slowly across it, where they know better
  const de = gps.e - p.e, dn = gps.n - p.n, al = de*sn + dn*cs, ac = de*cs - dn*sn;
  if (Math.hypot(de, dn) > 25){ p.e = gps.e; p.n = gps.n; p.hd = gps.hd; }   // GPS jumped: follow it
  else { const ka = 1 - Math.exp(-dt/(gps.gyro ? 1 : 2)), kc = 1 - Math.exp(-dt/(gps.gyro && m.n >= 2 ? 6 : 2));
    p.e += sn*al*ka + cs*ac*kc; p.n += cs*al*ka - sn*ac*kc; if (!gps.gyro) p.hd += wrap(gps.hd - p.hd)*(1 - Math.exp(-dt/1.5)); }
  p.s += ds; p.t = t; P.stats.frames++; P.prev = F; send(F, ds, m.th, dl, m.n);
  const ms = performance.now() - c0; P.stats.ms = P.stats.ms*0.95 + ms*0.05; P.stats.msMax = Math.max(P.stats.msMax*0.999, ms);
  return p;
};

// Road photo + keyframes: hand the worker the current picture as a GPU bitmap (no pixel copying on this thread).
P.capture = (video, r, cam, pose, base, t, minGap) => {
  if (!P.on || typeof createImageBitmap === 'undefined') return;
  startWorker(); if (!worker) return;
  if (busyImg > 1 || t - lastImgT < (minGap||0)) return;
  const c0 = performance.now();
  const sc = Math.min(1, 960/cam.vw), w = Math.round(cam.vw*sc), h = Math.round(cam.vh*sc);
  // per label: 1 = a vehicle (never road), 2 = ground (road, sidewalk, grass...). By day only ground is painted;
  // at night the AI often calls the dark road something else, so then only vehicles are left out.
  const nk = Object.keys(V.CLASSES).length;
  if (!kinds || kindsN !== nk){ kindsN = nk; kinds = new Uint8Array(256);
    for (const k in V.CLASSES){ const c = V.CLASSES[k]; if (c && c.kind==='veh') kinds[k] = 1; else if (c && c.kind==='ground') kinds[k] = 2; } }
  const G = V.glare, msg = {type:'img', t, sc, cam:{vw:cam.vw, vh:cam.vh, f:cam.f, k1:cam.k1||0}, pose:{h:pose.h, pitch:pose.pitch, roll:pose.roll||0, yaw:pose.yaw||0},
    base:{e:base.e, n:base.n, hd:base.hd}, yaw: P.yaw, dash: V.dashProf ? Float32Array.from(V.dashProf) : null, dashV: V.dashV||0,
    pillars: V.pillars ? V.pillars.map(x=>x?1:0) : null, glare: G && G.m ? {m: G.m.slice(), W: G.W, H: G.H} : null,
    lab: r && r.lab && !V.vehFlood ? r.lab.slice() : null,   // when the AI calls the whole view "car" its labels mean nothing
    MW: r ? r.W : 0, MH: r ? r.H : 0, kinds, night: !!V.night.on};
  busyImg++; lastImgT = t;
  createImageBitmap(video, {resizeWidth: w, resizeHeight: h, resizeQuality: 'medium'}).then(bm => {
    msg.bm = bm; P.stats.imgs++; worker.postMessage(msg, [bm]);
  }).catch(() => { busyImg = Math.max(0, busyImg-1); });
  P.stats.capMs = P.stats.capMs*0.9 + (performance.now()-c0)*0.1;
};

// Signs and traffic lights: fold sightings of the same physical thing into one, every couple of seconds.
P.tick = (now) => { if (now - lastCons > 2000){ lastCons = now; W.consolidate(); } };

// ---------- "Improve map": the detailed pass after a drive ----------
let bar = null;
function ui(){
  if (bar) return bar;
  bar = document.createElement('div');
  bar.id = 'ppBox'; bar.className = 'glass'; bar.style.display = 'none';
  bar.innerHTML = '<div id="ppMsg">Cleaning up the map…</div><div class="bar"><i id="ppBar"></i></div>';
  document.body.appendChild(bar); return bar;
}
function progress(f, msg){
  const b = ui(); b.style.display = 'block';
  b.querySelector('#ppMsg').textContent = (msg || 'Cleaning up the map…').replace('Improving map', 'Cleaning up the map'); b.querySelector('#ppBar').style.width = Math.round(Math.max(0, Math.min(1, f))*100) + '%';
  P.progressF = f; P.progressMsg = msg;
}
P.improve = async () => {
  if (P.improving || !worker) return null;
  P.improving = true; const t0 = performance.now();
  try {
    if (P.source !== 'video' && typeof SignWatch !== 'undefined') await SignWatch.finish((f, n) => progress(f, `Looking at the last sign photos: ${n} left`));
    progress(0, 'Improving map: looking at the drive again');
    // optional heavier perception on every stored keyframe (models can be swapped in through Post.analyzer)
    const an = P.analyzer || V.analyzeKeyframe || null;
    if (an){
      const list = (await ask({type:'kfList'}))?.list || [];
      for (let i=0;i<list.length;i++){
        const kf = await ask({type:'kfGet', i}); if (!kf || !kf.blob) continue;
        try { const bm = await createImageBitmap(kf.blob); const res = await an(bm, kf.meta); bm.close?.();
          if (res && res.lines) P.post({type:'kfLines', t: kf.meta.t, lines: res.lines}); } catch(e){}
        progress(0.3*(i+1)/list.length, `Re-reading the drive (${i+1}/${list.length})`);
      }
    }
    const old = W.frozenLines();
    const r = await ask({type:'improve', old, analyzed: !!an, oncoming: P.oncoming, vGps: P.gpsV && P.gpsV.length ? med(P.gpsV) : null, osm: P.source !== 'video', origin: W.origin});
    if (r && r.lines){ W.setImprovedLines(r.lines, r.absorbed || []); }
    if (r && r.route && P.source === 'video' && r.route.length > 1) W.setRoute(r.route);
    if (r && r.marks){
      // read the words and shields painted on the road (PaddleOCR), then put every marking on the map
      const out = [], toRead = r.marks.filter(k => k.crop), night = !!(window.Vision && Vision.night && Vision.night.on);
      for (let i=0;i<r.marks.length;i++){ const k = r.marks[i];
        if (k.crop){ progress(0.97 + 0.03*(toRead.indexOf(k)+1)/toRead.length, 'Improving map: reading words on the road');
          let L = null; try { L = typeof SR !== 'undefined' ? await SR.readPixels(k.crop.px, k.crop.W, k.crop.H) : null; } catch(e){}
          const text = L && L.length ? L.map(l => l.text).join(' ') : '', mean = text ? Marks.meaning(text, {kind: k.kind, blue: k.kind==='shield' ? 0.3 : 0, red: 0}) : null;
          delete k.crop;
          if (mean){ k.kind = mean.kind; k.text = mean.text; k.raw = text.slice(0, 40); }
          else continue;   // an unreadable blob of paint (or a shield with no number) isn't worth drawing
        }
        // at night the headlight beam is a bright patch that rides along in your own lane: no shapes trusted there
        else if (night && Math.abs(k.d) < 1.2) continue;
        out.push(k); }
      W.setMarks(out);
    }
    W.consolidate(true);
    progress(0.995, 'Improving map: intersections'); try { W.findIntersections(); } catch(e){ console.warn('intersections', e); }
    try { W.findSidewalks(); } catch(e){ console.warn('sidewalks', e); }
    try { W.findDividers(); } catch(e){ console.warn('dividers', e); }
    await W.save();
    P.improved = {ms: Math.round(performance.now()-t0), ...(r && r.stats || {})};
    progress(1, 'Map cleaned up'); setTimeout(() => { if (bar) bar.style.display = 'none'; }, 2500);
    return P.improved;
  } finally { P.improving = false; }
};
P.auto = true;   // run the detailed pass by itself when a drive ends
P.end = () => { if (P.on && P.auto && worker && P.stats.sent > 3) setTimeout(() => P.improve(), 300); };
// Saved road-photo tiles for this map (from earlier drives).
// "Improve map" button under the map's counts (also runs by itself when a drive ends)
function addButton(){
  const panel = document.getElementById('panel'); if (!panel || document.getElementById('ppGo')) return;
  const b = document.createElement('button'); b.id = 'ppGo'; b.type = 'button'; b.textContent = 'Clean up the map';
  b.onclick = (e) => { e.preventDefault(); if (P.improving) return; startWorker(); if (!P.stats.sent){ progress(1, 'This works right after a drive.'); setTimeout(() => { if (bar) bar.style.display = 'none'; }, 2500); return; } P.improve(); };
  panel.appendChild(b);
}
if (document.readyState === 'loading') addEventListener('DOMContentLoaded', addButton); else addButton();
P.loadTiles = () => { startWorker(); P.post({type:'loadTiles', key: W.key || 'walk'}); };
setTimeout(() => { if (W.key) P.loadTiles(); }, 2500);

window.Post = P;
}

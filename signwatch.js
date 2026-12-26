// Every sign gets looked at, however slow the phone. A photo of the road ahead is taken every few metres. The sign finder
// takes the newest one first, so the camera view stays current. Photos it had no time for are kept as small JPEGs and looked
// at when there is time: at a red light, or after the drive, before the map is cleaned up.
// start() is given the app's camera, pose and map functions.
const SignWatch = (() => {
  const P = {queue: [], stats: {taken: 0, looked: 0, later: 0, thinned: 0}}, MAX = 320, wrap = a => Math.atan2(Math.sin(a), Math.cos(a));
  let S, V, app; const mode = () => app.set.mode;
  let rush = false; const org = () => typeof World !== 'undefined' ? World.origin : null;   // photos belong to the map they were taken for
  let last = null, busy = false, ms = 0, run = 0, work = null, enc, encId = 0, coming = 0; const wait = new Map();
  const squeeze = async (pic, x, y, w, h) => {
    if (enc === undefined){ enc = null; try { if (self.OffscreenCanvas){ enc = new Worker('photo-worker.js' + (typeof Engine !== 'undefined' ? Engine.TAG : '')); enc.onmessage = ({data}) => { const f = wait.get(data.id); wait.delete(data.id); f && f(data.blob || null); }; enc.onerror = () => { enc = null; for (const f of wait.values()) f(null); wait.clear(); }; } } catch(e){ enc = null; } }
    if (enc){ const bm = await createImageBitmap(pic, x, y, w, h), id = ++encId; const b = await new Promise(ok => { wait.set(id, ok); enc.postMessage({id, bm}, [bm]); }); if (b) return b; }
    const c = document.createElement('canvas'); c.width = w; c.height = h; c.getContext('2d').drawImage(pic, x, y, w, h, 0, 0, w, h); return new Promise(ok => c.toBlob(ok, 'image/jpeg', 0.88));
  };
  function due(b, now){
    if (!last) return true; const v = S.speed||0;
    return Math.hypot(b.e - last.e, b.n - last.n) > Math.max(mode() === 'walk' ? 4 : 8, v*0.45) || Math.abs(wrap(b.hd - last.hd)) > 0.2 && now - last.t > 400 || now - last.t > (S.fix ? 3000 : 700);
  }
  // look at one photo and put what it shows on the map
  async function look(j, fresh){
    busy = true; const t0 = performance.now();
    try {
      let pic = j.pic;
      if (!pic){ const bm = await createImageBitmap(j.blob); work = work || document.createElement('canvas'); if (work.width !== j.cam.vw || work.height !== j.cam.vh){ work.width = j.cam.vw; work.height = j.cam.vh; }
        work.getContext('2d').drawImage(bm, j.x, j.y, j.w, j.h); bm.close && bm.close(); pic = work; }
      const q = await V.runSL(pic, j.cam, j.pose); P.stats.looked++; if (!fresh) P.stats.later++;
      if (q){ if (fresh && j.again) j.again(); const m = app.integrateSL(pic, q.dets, j.cam, j.pose, j.base, j.map); if (fresh){ V.slAI = q; S.slMarks = m; S.slMs = performance.now() - t0; } }
    } catch(e){ console.warn('signs', e); }
    ms = ms ? ms*0.7 + (performance.now() - t0)*0.3 : performance.now() - t0; busy = false;
  }
  async function keep(j){
    const T = V.slTiles(j.cam, j.pose), x = Math.floor(Math.min(...T.map(t => t.x))), y = Math.floor(Math.min(...T.map(t => t.y))), w = Math.ceil(Math.max(...T.map(t => t.x + t.w))) - x, h = Math.ceil(Math.max(...T.map(t => t.y + t.h))) - y;
    const n = run; coming++; try { const blob = await squeeze(j.pic, x, y, w, h); if (blob && n === run) P.queue.push({...j, pic: null, blob, x, y, w, h}); } catch(e){ console.warn('photo', e); } coming--;
    if (P.queue.length > MAX){ P.queue = P.queue.filter((q, i) => i % 2 || i > MAX*0.7); P.stats.thinned++; }   // a very long drive on a slow phone: every other old photo goes
  }
  function tick(n){
    if (n !== run || !S.running || S.source !== 'live') return; setTimeout(() => tick(n), 80);
    if (app.video.readyState < 2 || Engine.skipSigns) return;
    const now = performance.now(), b = app.baseNow(), idle = !busy && V.slOk; V.slWide = mode() === 'walk';
    if (due(b, now)){ last = {...b, t: now}; P.stats.taken++;
      const pic = app.freeze('signs' + (idle ? '' : 'Later')), t = pic.t ?? V.shotT(), j = {org: org(), cam: app.camModel(), pose: app.poseNow(t), base: {...app.baseNow(t), t, v: S.speed||0, night: V.night.on}, map: !!S.fix, pic};   // everything for the moment the picture was taken
      j.again = () => { if (n === run) app.settle && app.settle(t, j.pose, j.base); }; setTimeout(j.again, 150);   // (and once more when the motion sensors' next readings are there; a photo that waits keeps these two)
      if (idle) look(j, true); else if (S.fix) keep(j); }
    else if (idle && P.queue.length && ((S.speed||0) < 1 || ms < 350)) look(P.queue.pop(), false);
  }
  return Object.assign(P, {
    // (photos of the drive before that nobody has looked at yet stay in line: they know where they were taken)
    start(a){ app = a; S = a.S; V = a.V; run++; P.queue = P.queue.filter(j => j.org === org()); last = null; busy = false; ms = 0; P.stats = {taken: 0, looked: 0, later: 0, thinned: 0}; tick(run); },
    left: () => P.queue.length + coming,
    // after the drive: the photos still waiting. say(done 0..1, how many are left)
    hurry(){ rush = true; },   // a new drive wants to start: leave the rest for later
    async finish(say){
      rush = false; const n = run; for (let i=0; (busy || coming) && i<200 && !rush; i++) await new Promise(r => setTimeout(r, 50));
      const all = P.queue.length; while (P.queue.length && n === run && !rush && V.slOk){ say && say(1 - P.queue.length/all, P.queue.length); await look(P.queue.pop(), false); }
      if (n === run && !rush) await SR.idle(() => n !== run || rush);
    },
  });
})();

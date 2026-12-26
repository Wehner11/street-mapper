// Stands in for the phone: plays the made-up drive as the camera, and gives the matching GPS (once a second, late, a
// few metres off), attitude and accelerometer (sixty times a second). Put in front of the app's page by run.js.
(() => {
  const q = new URLSearchParams(location.search), T = TRACK, when = q.get('drive') || 'day', LAT = 39.37, LON = -104.86, mE = 86174, mN = 111022;   // metres in a degree at this latitude (the real, slightly flattened earth)
  const cv = document.createElement('canvas'); cv.width = T.cam.w; cv.height = T.cam.hpx; const g = cv.getContext('2d'); g.fillRect(0, 0, cv.width, cv.height);
  const L = window.LIVE = {t0: null, over: false, shown: -1, late: 0, info: null, time: () => L.t0 == null ? 0 : Math.min(T.dur - 0.1, (performance.now() - L.t0)/1000), ERRS: []};
  const F = new Map(); let ahead = 0;
  const get = i => { if (F.has(i)) return; F.set(i, null); fetch(`/.wt/live/${when}/${i}.jpg`).then(r => r.blob()).then(b => createImageBitmap(b)).then(m => F.set(i, m)).catch(() => F.delete(i)); };
  fetch(`/.wt/live/${when}/info.json`).then(r => r.json()).then(j => { L.info = j; for (let i=0;i<20;i++) get(i); });
  // The camera's clock. A real camera puts on every picture when it was taken; here the picture's number is written as twelve small squares into the dark dash at
  // the bottom, and new VideoFrame(video) reads it back from whatever picture the video shows, so its time is right however late the page draws. (?noclock: a phone without it.)
  const B = 12, stamp = i => { for (let k=0;k<12;k++){ g.fillStyle = i >> k & 1 ? '#606060' : '#000'; g.fillRect(k*B, cv.height - B, B, B); } }, sc = document.createElement('canvas'); sc.width = 12*B; sc.height = B; const sg = sc.getContext('2d', {willReadFrequently: true});
  if (q.has('noclock')) window.VideoFrame = undefined; else window.VideoFrame = class { constructor(v){ sg.drawImage(v, 0, cv.height - B, 12*B, B, 0, 0, 12*B, B); const d = sg.getImageData(0, B/2, 12*B, 1).data; let i = 0; for (let k=0;k<12;k++) if (d[(k*B + B/2)*4 + 1] > 48) i |= 1 << k; L.read = i; this.timestamp = 5e9 + i/(L.info ? L.info.fps : 12)*1e6; } close(){} };
  const tick = () => { requestAnimationFrame(tick); if (!L.info) return; const i = Math.min(L.info.n - 1, Math.floor(L.time()*L.info.fps));
    for (let k=i;k<i+20 && k<L.info.n;k++) get(k); for (const [k, m] of F) if (k < i - 3 && m){ m.close(); F.delete(k); }
    if (i !== L.shown){ const m = F.get(i); if (m){ if (L.shown >= 0 && i > L.shown + 1) L.late += i - L.shown - 1; g.drawImage(m, 0, 0); stamp(i); L.shown = i; L.shownT = i/L.info.fps; } } if (L.t0 != null && performance.now() - L.t0 > T.dur*1000) L.over = true; };
  requestAnimationFrame(tick);
  const begin = () => { if (L.t0 == null){ L.t0 = performance.now() + (+q.get('still') || 0)*1000; } };
  // Safari's way to the second, wide back camera (..._uw drives): half the zoom of the usual one
  const lens = st => { if (!/_uw$/.test(when)) return st; const t = st.getVideoTracks()[0], gs = t.getSettings.bind(t); let zoom = 1; t.getCapabilities = () => ({zoom: {min: 0.5, max: 10}}); t.getSettings = () => ({...gs(), zoom}); t.applyConstraints = async c => { for (const a of c.advanced||[]) if (a.zoom) zoom = a.zoom; L.zoom = zoom; }; return st; };
  Object.defineProperty(navigator, 'mediaDevices', {configurable: true, value: {getUserMedia: async o => { if (!o.video) throw new Error('no sound'); begin(); return lens(cv.captureStream(30)); }, enumerateDevices: async () => [], getSupportedConstraints: () => ({})}});
  let sd = 77; const rnd = () => (sd = (sd*16807) % 2147483647)/2147483647, gs = () => Math.sqrt(-2*Math.log(rnd() + 1e-9))*Math.cos(6.283*rnd());
  L.gps = []; const GP = T.fixes ? null : T.gps(q.get('gps') || 'iphone');   // (as late as a real iPhone's; ?exact: always right, ?gps=sharp: exact speed, wandering place)
  const fix = ok => { const t = L.time(), p = T.car(t), when = Date.now(), f = q.has('exact') ? {e: p.e, n: p.n, v: p.v, c: p.v > 0.8 ? p.h : null} : GP(t, gs); L.gps.push([t, f.e, f.n]);
    const c = {latitude: LAT + f.n/mN, longitude: LON + f.e/mE, accuracy: 4.7, speed: f.v, heading: f.c != null ? (f.c/T.D + 720) % 360 : null, altitude: 1800 + (p.z||0), altitudeAccuracy: 6};
    setTimeout(() => ok({coords: c, timestamp: when}), 350 + rnd()*250); };
  // (a real road has its own fixes: each comes a little after its time, like the made-up ones)
  if (T.fixes){ const late = ok => { let i = 0; return setInterval(() => { if (L.t0 == null) return; const t = L.time(); while (i < T.fixes.length && T.fixes[i].t + 0.45 <= t){ const f = T.fixes[i++]; L.gps.push([f.t, f.e, f.n]); ok({coords: {latitude: LAT + f.n/mN, longitude: LON + f.e/mE, accuracy: 4.7, speed: f.v, heading: f.v > 0.8 ? (f.c/T.D + 720) % 360 : null, altitude: 1800, altitudeAccuracy: 6}, timestamp: Date.now() - (t - f.t)*1000}); } }, 50); };
    Object.defineProperty(navigator, 'geolocation', {configurable: true, value: {watchPosition: late, clearWatch: id => clearInterval(id), getCurrentPosition: late}}); }
  else Object.defineProperty(navigator, 'geolocation', {configurable: true, value: {watchPosition: ok => { fix(ok); return setInterval(() => fix(ok), 1000); }, clearWatch: id => clearInterval(id), getCurrentPosition: ok => fix(ok)}});
  const fire = (name, o) => { const e = new Event(name); for (const k in o) Object.defineProperty(e, k, {value: o[k]}); dispatchEvent(e); };
  const comp = gs()*0.2, ph = PHONE({roll: T.cam.roll, lean: +(q.get('lean') || 15), noise: gs}); L.tilts = [];
  if (!q.has('nosensors')) setInterval(() => { if (L.t0 == null) return; const t = L.time(), p = T.pose(t), o = ph(t, {hd: p.hd, ch: p.h, down: p.down, rate: T.rate(t), dip: T.dip(t), v: p.v, a: p.a, roll: p.roll, imu: p.imu}); if (!o) return;
    L.tilts.push([t, p.down, o.beta, o.gamma]); if (L.tilts.length > 4000) L.tilts.shift();
    fire('deviceorientation', {alpha: o.alpha, beta: o.beta, gamma: o.gamma, absolute: false, webkitCompassHeading: ((p.hd + comp)/T.D + 720) % 360, webkitCompassAccuracy: 20});
    const xyz = v => ({x: v[0], y: v[1], z: v[2]}); fire('devicemotion', {acceleration: xyz(o.user), accelerationIncludingGravity: xyz(o.total), rotationRate: {alpha: o.rot[0], beta: o.rot[1], gamma: o.rot[2]}, interval: 16}); }, 16);
  // where does the app think it is, and where is it really? (run.js marks the map against this)
  L.poses = []; setInterval(() => { try { if (L.t0 == null || !App.S.running || !App.S.fix) return; const t = L.time(), b = App.baseNow ? App.baseNow() : null; const w = World.toLatLon(b.e, b.n); L.poses.push([t, b.e, b.n, b.hd, (w.lon - LON)*mE, (w.lat - LAT)*mN]); } catch(e){} }, 100);
  // every look at the lines, with the moment of the picture it was made from (run.js marks these too, before any map is made of them), how the phone was held at that moment, and what the tracker made of it
  L.looks = []; const hook = setInterval(() => { if (!window.Post || !Post.live) return; clearInterval(hook); const f = Post.live; let last = -1; Post.live = (t, gps, lanes, tNow, tracked) => { if (t - last > 0.09){ last = t; L.looks.push([(t*1000 - L.t0)/1000, L.shownT, lanes.filter(q => q.seen === tNow && (q.hits||1) >= 2).map(q => [q.a, q.b, q.c, q.f0, q.f1, q.yellow ? 1 : 0, q.dashed ? 1 : 0, q.dbl ? 1 : 0, q.curb ? 1 : 0]
        .map(v => +(+v).toFixed(4))), (q => [q.pitch, q.roll, q.yaw, q.h].map(v => +v.toFixed(5)))(App.poseNow(t*1000)), (R => R && R.last ? [R.last.odd ? 1 : 0, R.last.again ? 1 : 0, R.last.lock || 0, R.last.freed ? 1 : 0, +(R.last.unfit ?? 0).toFixed(2), R.last.agrees == null ? null : +R.last.agrees.toFixed(2), R.restarts||0, +R.x.toFixed(2), R.looks] : null)(App.S.road)]); } return f(t, gps, lanes, tNow, tracked); }; }, 50);
  addEventListener('error', e => L.ERRS.push('E ' + e.message + ' ' + String(e.filename).split('/').pop() + ':' + e.lineno)); addEventListener('unhandledrejection', e => L.ERRS.push('P ' + String(e.reason && e.reason.stack || e.reason).slice(0, 300)));
  for (const n of ['error', 'warn']){ const f = console[n]; console[n] = (...a) => { L.ERRS.push(n + ' ' + a.map(x => String(x && x.message || x)).join(' ').slice(0, 200)); f.apply(console, a); }; }
})();

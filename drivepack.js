// Drive pack: everything from a live drive, kept on the phone and exported as two files to upload to Claude:
//   street-drive-<date>.mp4 (or .webm)  the continuous camera video (no sound)
//   street-drive-<date>.json            GPS fixes, compass/tilt, accelerometer/gyro, and what the app saw per frame,
//                                       all stamped in ms since the video started (field "vt") plus wall-clock time.
// Video is written in 5-second chunks to IndexedDB as it records, so a crash or closed tab keeps what was filmed.
const DP = (() => {
  const P = {on:false, id:null, rec:null, t0:0, wall0:0, n:0, bytes:0, mime:'', log:null, lastO:0, lastM:0, flushT:0, fixes:0, parts:0};
  const DB = STORE('street-drive', 'chunks'), put = DB.put, get = DB.get, keys = () => DB.keys(), del = k => DB.del(k).catch(() => {});
  const vt = () => Math.round(performance.now() - P.t0);
  const r3 = x => x == null || isNaN(x) ? null : Math.round(x*1000)/1000;

  function onOrient(e){ if (!P.on) return; const now = performance.now(); if (now - P.lastO < 95) return; P.lastO = now;
    P.log.orient.push([vt(), r3(e.alpha), r3(e.beta), r3(e.gamma), e.webkitCompassHeading != null ? r3(e.webkitCompassHeading) : null, e.webkitCompassAccuracy ?? null, e.absolute ? 1 : 0]); }
  function onMotion(e){ if (!P.on) return; const now = performance.now(); if (now - P.lastM < 30) return; P.lastM = now;
    const a = e.acceleration || {}, g = e.accelerationIncludingGravity || {}, r = e.rotationRate || {};
    P.log.motion.push([vt(), r3(a.x), r3(a.y), r3(a.z), r3(g.x), r3(g.y), r3(g.z), r3(r.alpha), r3(r.beta), r3(r.gamma), r3(e.interval)]); }
  addEventListener('deviceorientation', onOrient); addEventListener('devicemotion', onMotion);

  // What the sensors said is written in parts of a few seconds and then forgotten here: an hour of it is 40 MB, and writing it all anew every
  // 15 seconds made the phone stutter. head: everything but the long lists.
  const LISTS = ['gps', 'orient', 'motion', 'frames', 'events'], head = log => { const h = {...log}; for (const k of LISTS) delete h[k]; return h; };
  async function flushLog(){ if (!P.id || !P.log) return; const L = P.log, part = {}; let n = 0; for (const k of LISTS){ part[k] = L[k]; n += L[k].length; L[k] = []; }
    try { if (n) await put(`${P.id}:l${String(P.parts++).padStart(6, '0')}`, JSON.stringify(part)); await put(P.id + ':log', JSON.stringify(head(L))); } catch(e){ for (const k of LISTS) L[k] = part[k].concat(L[k]); } }
  // the whole log as one JSON text, put together from its parts
  async function logText(id){ const h = await get(id + ':log'); if (!h) return ['{}']; const ks = (await keys()).filter(k => String(k).startsWith(id + ':l0')).sort(), H = JSON.parse(h); if (!ks.length) return [h];   // (drives recorded before are in one piece)
    const got = {}; for (const k of LISTS) got[k] = []; for (const k of ks){ const p = JSON.parse(await get(k)); for (const l of LISTS) if (p[l] && p[l].length) got[l].push(JSON.stringify(p[l]).slice(1, -1)); }
    const out = [JSON.stringify(H).slice(0, -1)]; for (const l of LISTS) out.push(`,"${l}":[`, got[l].join(','), ']'); out.push('}'); return out; }

  let stopping = null; const full = e => /Quota/.test(e && e.name || '');
  P.start = async (stream, meta) => {
    if (stopping) await stopping;   // (the last piece of the drive before still belongs to that drive)
    if (P.on || !window.MediaRecorder) return false;
    try { if (typeof DeviceMotionEvent !== 'undefined' && DeviceMotionEvent.requestPermission) await DeviceMotionEvent.requestPermission(); } catch(e){}
    try { await navigator.storage?.persist?.(); } catch(e){}
    const mime = ['video/mp4;codecs=avc1', 'video/mp4', 'video/webm;codecs=vp9', 'video/webm'].find(m => MediaRecorder.isTypeSupported?.(m)) || '';
    const mimeA = stream.getAudioTracks().length ? mime.replace('codecs=avc1', 'codecs=avc1,mp4a.40.2').replace('codecs=vp9', 'codecs=vp9,opus') : mime;
    const useM = mimeA && MediaRecorder.isTypeSupported?.(mimeA) ? mimeA : (stream.getAudioTracks().length ? mime.split(';')[0] : mime);
    let rec; try { rec = new MediaRecorder(stream, useM ? {mimeType: useM, videoBitsPerSecond: 4e6, audioBitsPerSecond: 64000} : {videoBitsPerSecond: 4e6}); } catch(e){ console.warn('drive video recording unavailable', e); return false; }
    const d = new Date(); P.id = 'drive-' + d.toISOString().replace(/[:.]/g, '-').slice(0, 19);
    P.full = false; P.mime = rec.mimeType || mime || 'video/mp4'; P.n = 0; P.bytes = 0; P.rec = rec; P.fixes = 0; P.parts = 0;
    const tr = stream.getVideoTracks()[0], st = tr?.getSettings?.() || {};
    P.log = {kind:'street-mapper-drive', version:1, id:P.id, started:d.toISOString(), video:{mime:P.mime, width:st.width||null, height:st.height||null, fps:st.frameRate||null},
      device:{ua:navigator.userAgent, screen:[screen.width, screen.height], dpr:devicePixelRatio},
      meta: meta || {},
      fields:{ gps:'[vt, wallMs, lat, lon, accM, altM, altAccM, speedMps, headingDeg]',
               orient:'[vt, alpha, beta, gamma, compassHeading, compassAccuracy, absolute]',
               motion:'[vt, ax, ay, az, gx, gy, gz, rotAlpha, rotBeta, rotGamma, intervalMs]  (m/s², deg/s)',
               frames:'{vt, ...what the app computed for that frame}', vt:'ms since the video started' },
      gps:[], orient:[], motion:[], frames:[], events:[]};
    rec.ondataavailable = async (e) => { if (!e.data || !e.data.size || P.full) return; const i = P.n++; P.bytes += e.data.size;
      try { await put(`${P.id}:v${String(i).padStart(6, '0')}`, e.data); } catch(err){ P.log.events.push([vt(), 'chunk save failed: ' + err]); if (full(err)) P.makeRoom(); }
      if (performance.now() - P.flushT > 15000){ P.flushT = performance.now(); flushLog(); } };
    rec.onerror = (e) => P.log.events.push([vt(), 'recorder error: ' + (e.error?.message || e)]);
    P.t0 = performance.now(); P.wall0 = Date.now(); P.log.wall0 = P.wall0;
    rec.start(5000); P.on = true; await put(P.id + ':meta', {id:P.id, started:P.log.started, mime:P.mime});
    return true;
  };
  // The phone's storage is full. The map and the sensors matter more than the end of the video: the video stops here and its last 20 seconds make room.
  P.makeRoom = async () => { if (!P.on || P.full) return false; P.full = true; P.log.events.push([vt(), 'storage full: the video ends here']); try { P.rec.stop(); } catch(e){} for (let i=P.n-1;i>=Math.max(0, P.n-4);i--) await del(`${P.id}:v${String(i).padStart(6, '0')}`); P.onfull && P.onfull(); return true; };
  P.stop = () => stopping || (stopping = end().finally(() => { stopping = null; }));
  const end = async () => {
    if (!P.on) return; P.on = false;
    await new Promise(res => { P.rec.onstop = res; try { P.rec.stop(); } catch(e){ res(); } setTimeout(res, 4000); });
    P.log.ended = new Date().toISOString(); P.log.durationMs = vt(); await flushLog();
  };
  P.gps = (c, ts) => { if (!P.on) return; P.fixes++; P.log.gps.push([vt(), ts || Date.now(), c.latitude, c.longitude, r3(c.accuracy), r3(c.altitude), r3(c.altitudeAccuracy), r3(c.speed), r3(c.heading)]); };
  P.frame = (o) => { if (!P.on) return; o.vt = vt(); P.log.frames.push(o); };
  P.note = (o) => { if (!P.on) return; if (o.engine) P.log.engine = o.engine; if (o.lens) P.log.lens = o.lens; if (o.speed) P.log.events.push([vt(), 'speed', o.speed]); };   // which AI ran where, how fast, and how wide the camera turned out to see
  P.status = () => P.on ? `Recording drive: ${Math.round(vt()/60000)} min, ${(P.bytes/1e6).toFixed(0)} MB, ${P.fixes} GPS fixes` : '';

  // saved drives on this phone (newest first)
  P.list = async () => { const ks = await keys(), ids = [...new Set(ks.map(k => String(k).split(':')[0]))].sort().reverse(), out = [];
    for (const id of ids){ const n = ks.filter(k => String(k).startsWith(id + ':v')).length; out.push({id, chunks:n}); } return out; };
  P.export = async (id) => {
    const ks = (await keys()).filter(k => String(k).startsWith(id + ':v')).sort(), parts = [];
    for (const k of ks) parts.push(await get(k));
    const meta = await get(id + ':meta') || {}, mime = meta.mime || 'video/mp4', ext = /webm/.test(mime) ? 'webm' : 'mp4';
    const video = new File(parts, `street-${id}.${ext}`, {type: mime.split(';')[0]});
    const data = new File(await logText(id), `street-${id}.json`, {type:'application/json'});
    const files = [video, data];
    if (navigator.canShare?.({files})){ try { await navigator.share({files, title:'Street mapper drive'}); return 'shared'; } catch(e){ if (e.name === 'AbortError') return 'cancelled'; } }
    for (const f of files){ const a = document.createElement('a'); a.href = URL.createObjectURL(f); a.download = f.name; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 60000); }
    return 'downloaded';
  };
  P.logText = logText;
  P.remove = async (id) => { for (const k of (await keys()).filter(k => String(k).startsWith(id + ':'))) await del(k); };
  return P;
})();

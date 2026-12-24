// Drive pack: everything from a live drive, kept on the phone and exported as two files to upload to Claude:
//   street-drive-<date>.mp4 (or .webm)  the continuous camera video (no sound)
//   street-drive-<date>.json            GPS fixes, compass/tilt, accelerometer/gyro, and what the app saw per frame,
//                                       all stamped in ms since the video started (field "vt") plus wall-clock time.
// Video is written in 5-second chunks to IndexedDB as it records, so a crash or closed tab keeps what was filmed.
const DP = (() => {
  const DB = 'street-drive', ST = 'chunks';
  const P = {on:false, id:null, rec:null, t0:0, wall0:0, n:0, bytes:0, mime:'', log:null, lastO:0, lastM:0, flushT:0};
  const idb = () => new Promise((res, rej) => { const r = indexedDB.open(DB, 1); r.onupgradeneeded = () => r.result.createObjectStore(ST); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
  const put = async (k, v) => { const db = await idb(); await new Promise((res, rej) => { const tx = db.transaction(ST, 'readwrite'); tx.objectStore(ST).put(v, k); tx.oncomplete = res; tx.onerror = () => rej(tx.error); }); };
  const get = async (k) => { const db = await idb(); return new Promise((res, rej) => { const r = db.transaction(ST).objectStore(ST).get(k); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); }); };
  const keys = async () => { const db = await idb(); return new Promise((res, rej) => { const r = db.transaction(ST).objectStore(ST).getAllKeys(); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); }); };
  const del = async (k) => { const db = await idb(); await new Promise((res) => { const tx = db.transaction(ST, 'readwrite'); tx.objectStore(ST).delete(k); tx.oncomplete = res; tx.onerror = res; }); };
  const vt = () => Math.round(performance.now() - P.t0);
  const r3 = x => x == null || isNaN(x) ? null : Math.round(x*1000)/1000;

  function onOrient(e){ if (!P.on) return; const now = performance.now(); if (now - P.lastO < 95) return; P.lastO = now;
    P.log.orient.push([vt(), r3(e.alpha), r3(e.beta), r3(e.gamma), e.webkitCompassHeading != null ? r3(e.webkitCompassHeading) : null, e.webkitCompassAccuracy ?? null, e.absolute ? 1 : 0]); }
  function onMotion(e){ if (!P.on) return; const now = performance.now(); if (now - P.lastM < 30) return; P.lastM = now;
    const a = e.acceleration || {}, g = e.accelerationIncludingGravity || {}, r = e.rotationRate || {};
    P.log.motion.push([vt(), r3(a.x), r3(a.y), r3(a.z), r3(g.x), r3(g.y), r3(g.z), r3(r.alpha), r3(r.beta), r3(r.gamma), r3(e.interval)]); }
  addEventListener('deviceorientation', onOrient); addEventListener('devicemotion', onMotion);

  async function flushLog(){ if (!P.id) return; try { await put(P.id + ':log', JSON.stringify(P.log)); } catch(e){} }

  P.start = async (stream, meta) => {
    if (P.on || !window.MediaRecorder) return false;
    try { if (typeof DeviceMotionEvent !== 'undefined' && DeviceMotionEvent.requestPermission) await DeviceMotionEvent.requestPermission(); } catch(e){}
    try { await navigator.storage?.persist?.(); } catch(e){}
    const mime = ['video/mp4;codecs=avc1', 'video/mp4', 'video/webm;codecs=vp9', 'video/webm'].find(m => MediaRecorder.isTypeSupported?.(m)) || '';
    const mimeA = stream.getAudioTracks().length ? mime.replace('codecs=avc1', 'codecs=avc1,mp4a.40.2').replace('codecs=vp9', 'codecs=vp9,opus') : mime;
    const useM = mimeA && MediaRecorder.isTypeSupported?.(mimeA) ? mimeA : (stream.getAudioTracks().length ? mime.split(';')[0] : mime);
    let rec; try { rec = new MediaRecorder(stream, useM ? {mimeType: useM, videoBitsPerSecond: 4e6, audioBitsPerSecond: 64000} : {videoBitsPerSecond: 4e6}); } catch(e){ console.warn('drive video recording unavailable', e); return false; }
    const d = new Date(); P.id = 'drive-' + d.toISOString().replace(/[:.]/g, '-').slice(0, 19);
    P.mime = rec.mimeType || mime || 'video/mp4'; P.n = 0; P.bytes = 0; P.rec = rec;
    const tr = stream.getVideoTracks()[0], st = tr?.getSettings?.() || {};
    P.log = {kind:'street-mapper-drive', version:1, id:P.id, started:d.toISOString(), video:{mime:P.mime, width:st.width||null, height:st.height||null, fps:st.frameRate||null},
      device:{ua:navigator.userAgent, screen:[screen.width, screen.height], dpr:devicePixelRatio},
      meta: meta || {},
      fields:{ gps:'[vt, wallMs, lat, lon, accM, altM, altAccM, speedMps, headingDeg]',
               orient:'[vt, alpha, beta, gamma, compassHeading, compassAccuracy, absolute]',
               motion:'[vt, ax, ay, az, gx, gy, gz, rotAlpha, rotBeta, rotGamma, intervalMs]  (m/s², deg/s)',
               frames:'{vt, ...what the app computed for that frame}', vt:'ms since the video started' },
      gps:[], orient:[], motion:[], frames:[], events:[]};
    rec.ondataavailable = async (e) => { if (!e.data || !e.data.size) return; const i = P.n++; P.bytes += e.data.size;
      try { await put(`${P.id}:v${String(i).padStart(6, '0')}`, e.data); } catch(err){ P.log.events.push([vt(), 'chunk save failed: ' + err]); }
      if (performance.now() - P.flushT > 15000){ P.flushT = performance.now(); flushLog(); } };
    rec.onerror = (e) => P.log.events.push([vt(), 'recorder error: ' + (e.error?.message || e)]);
    P.t0 = performance.now(); P.wall0 = Date.now(); P.log.wall0 = P.wall0;
    rec.start(5000); P.on = true; await put(P.id + ':meta', {id:P.id, started:P.log.started, mime:P.mime});
    return true;
  };
  P.stop = async () => {
    if (!P.on) return; P.on = false;
    await new Promise(res => { P.rec.onstop = res; try { P.rec.stop(); } catch(e){ res(); } setTimeout(res, 4000); });
    P.log.ended = new Date().toISOString(); P.log.durationMs = vt(); await flushLog();
  };
  P.gps = (c, ts) => { if (!P.on) return; P.log.gps.push([vt(), ts || Date.now(), c.latitude, c.longitude, r3(c.accuracy), r3(c.altitude), r3(c.altitudeAccuracy), r3(c.speed), r3(c.heading)]); };
  P.frame = (o) => { if (!P.on) return; o.vt = vt(); P.log.frames.push(o); };
  P.note = (o) => { if (!P.on) return; if (o.engine) P.log.engine = o.engine; if (o.speed) P.log.events.push([vt(), 'speed', o.speed]); };   // which AI ran where, and how fast
  P.status = () => P.on ? `Recording drive: ${Math.round(vt()/60000)} min, ${(P.bytes/1e6).toFixed(0)} MB, ${P.log.gps.length} GPS fixes` : '';

  // saved drives on this phone (newest first)
  P.list = async () => { const ks = await keys(), ids = [...new Set(ks.map(k => String(k).split(':')[0]))].sort().reverse(), out = [];
    for (const id of ids){ const n = ks.filter(k => String(k).startsWith(id + ':v')).length; out.push({id, chunks:n}); } return out; };
  P.export = async (id) => {
    const ks = (await keys()).filter(k => String(k).startsWith(id + ':v')).sort(), parts = [];
    for (const k of ks) parts.push(await get(k));
    const meta = await get(id + ':meta') || {}, mime = meta.mime || 'video/mp4', ext = /webm/.test(mime) ? 'webm' : 'mp4';
    const video = new File(parts, `street-${id}.${ext}`, {type: mime.split(';')[0]});
    const log = await get(id + ':log'), data = new File([log || '{}'], `street-${id}.json`, {type:'application/json'});
    const files = [video, data];
    if (navigator.canShare?.({files})){ try { await navigator.share({files, title:'Street mapper drive'}); return 'shared'; } catch(e){ if (e.name === 'AbortError') return 'cancelled'; } }
    for (const f of files){ const a = document.createElement('a'); a.href = URL.createObjectURL(f); a.download = f.name; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 60000); }
    return 'downloaded';
  };
  P.remove = async (id) => { for (const k of (await keys()).filter(k => String(k).startsWith(id + ':'))) await del(k); };
  return P;
})();

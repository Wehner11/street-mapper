// Reads the words on road signs, on the phone itself (PaddleOCR PP-OCRv6 tiny, in the engine's second worker, so the
// camera never stutters). Each sign keeps the text from its biggest, sharpest view so far.
// Nothing is downloaded until the first sign is close enough to read. A sign that can't be read keeps its picture, and
// post-processing looks it up.
const SR = (() => {
  let loading = null, busy = false; const jobs = new Map();   // sign -> its best view still to be read
  const stats = {read:0, ms:0};
  const ready = () => loading = loading || Engine.load('ocr');
  const read = canvas => { const px = canvas.getContext('2d', {willReadFrequently:true}).getImageData(0, 0, canvas.width, canvas.height).data.buffer;
    return Engine.run('ocr', {px, W: canvas.width, H: canvas.height}, [px]); };

  // Cut the sign out of the full-resolution picture, big enough for letters to be ~30 px tall. Returns a canvas.
  function crop(src, x, y, w, h){
    const pad = Math.max(w, h)*0.12; x -= pad; y -= pad; w += pad*2; h += pad*2;
    const k = Math.min(4, Math.max(1, 360/Math.max(w, h)));
    const c = document.createElement('canvas'); c.width = Math.max(16, Math.round(w*k)); c.height = Math.max(16, Math.round(h*k));
    const g = c.getContext('2d', {willReadFrequently:true}); g.imageSmoothingQuality = 'high';
    g.drawImage(src, x, y, w, h, 0, 0, c.width, c.height);
    return c;
  }

  // Turn raw words into what a driver would call the sign.
  function interpret(t){
    const T = ' ' + t.toUpperCase().replace(/[^A-Z0-9 ]+/g, ' ').replace(/\s+/g, ' ') + ' ';
    const num = T.match(/\b(\d{2})\b/);
    if (/SPEED|LIMIT/.test(T) && num && +num[1] % 5 === 0 && +num[1] <= 85) return (/MINIMUM/.test(T) ? 'Minimum speed ' : 'Speed limit ') + num[1];
    // too far to read SPEED LIMIT, but a lone 15..85 multiple of 5 on a sign is a speed limit
    if (/^ \d{2} $/.test(T) && +T % 5 === 0 && +T >= 15 && +T <= 85) return 'Speed limit ' + (+T);
    if (/ EXIT /.test(T)){ const m = T.match(/EXIT (\d{1,3}[A-C]?)/); if (m) return 'Exit ' + m[1]; }
    if (/ MILE /.test(T)){ const m = T.match(/MILE (\d{1,3})/); if (m) return 'Mile marker ' + m[1]; }
    const fixed = [[/ STOP /,'Stop'],[/ YIELD /,'Yield'],[/ONE WAY/,'One way'],[/DO NOT ENTER/,'Do not enter'],[/WRONG WAY/,'Wrong way'],
      [/NO PARKING/,'No parking'],[/NO TURN ON RED/,'No turn on red'],[/NO (LEFT|RIGHT|U) TURN/,'No turn'],[/LANE ENDS/,'Lane ends'],[/ MERGE /,'Merge'],
      [/ SCHOOL /,'School zone'],[/ PED /,'Pedestrian crossing'],[/ROAD WORK/,'Road work'],[/DETOUR/,'Detour'],[/KEEP RIGHT/,'Keep right'],
      [/KEEP LEFT/,'Keep left'],[/DEAD END/,'Dead end'],[/NO OUTLET/,'No outlet'],[/ONLY/,'Lane use'],[/TRUCK/,'Truck sign'],[/ REST AREA /,'Rest area']];
    for (const [re, name] of fixed) if (re.test(T)) return name;
    const route = T.match(/\b(I|US|SR|HWY|ROUTE|CO|STATE) ?(\d{1,3})\b/); if (route) return (route[1]==='I' ? 'I-' : route[1] + ' ') + route[2];
    if (/\b(ST|AVE|RD|DR|BLVD|LN|WAY|CT|PKWY|PL|CIR)\b/.test(T)){ const w = t.trim().split(/\s+/).slice(0, 4).join(' '); return 'Street: ' + w; }
    return null;
  }

  async function run(job){
    if (!await ready()) return;
    const t0 = performance.now(), r = await read(job.canvas);
    stats.read++; stats.ms = performance.now() - t0;
    job.ob.triedSize = Math.max(job.ob.triedSize||0, job.size);
    const lines = (r.lines || []).filter(l => l.conf >= 0.6 && /[A-Za-z0-9]/.test(l.text));
    stats.raw = (r.lines || []).map(l => l.text).join(' | ').slice(0, 80);
    if (!lines.length) return;
    keep(job, lines.map(l => l.text).join(' '), lines.reduce((s, l) => s + l.conf, 0)/lines.length*100, lines);
  }
  function keep(job, text, conf, lines){
    let db = self.SIGNDB ? SIGNDB.match(text) : null;
    if (db && db.kind === 'business' && job.ob.F && job.ob.err < 4 && job.ob.w < 1.1) db = null;   // a small sign on a post is no shop's: garbled words of a road sign
    // the sign's colour outranks a guess of "business": green is a guide sign, yellow a warning, blue services
    if (db && db.kind === 'business' && /guide|warning|info/.test(job.ob.cat||'')){ const k = job.ob.cat;
      db = {code: k==='guide' ? 'D1-1' : k==='warning' ? 'W-text' : 'D9-text', name: text.trim().slice(0, 40), shape: k==='warning' ? 'diamond' : 'wide', bg: k==='guide' ? '#1f7a43' : k==='warning' ? '#ffd23c' : '#1f4fa8', fg: k==='warning' ? '#111111' : '#ffffff', kind: k}; }
    const ob = job.ob, label = db ? db.name : interpret(text), words = {text, conf};
    if (db){ ob.said = {code: db.code, value: db.value || null, kind: db.kind, conf: Math.round(conf)}; if (db.kind !== 'business' || !ob.lib){ ob.lib = ob.flip = ob.libA = undefined; }
      ob.mutcd = db.code; ob.shape = db.shape; ob.sbg = db.bg; ob.sfg = db.fg;
      ob.cat = {regulatory:'regulatory', warning:'warning', construction:'warning', school:'warning', guide: db.code==='D3-1' ? 'street name' : 'guide', info:'info', business:'business'}[db.kind] || ob.cat; }
    // a fragment like "Fas" or "4" is noise, not something worth writing on the map
    const alnum = (words.text.match(/[A-Za-z0-9]/g) || []).length;
    if (!label && !(alnum >= 6 && /[A-Za-z]{4,}/.test(words.text))) return;
    ob.text = words.text.slice(0, 80); ob.textSize = job.size; ob.textConf = Math.round(words.conf);
    if (label) ob.label = label;
    // each line with where it sits on the sign (0..1 of the crop), so the map can letter the sign the same way
    if (lines){ const W = job.canvas.width, H = job.canvas.height;
      ob.lines = lines.slice(0, 6).map(l => ({t: l.text.slice(0, 40), x: +(l.box[0]/W).toFixed(3), y: +(l.box[1]/H).toFixed(3), w: +(l.box[2]/W).toFixed(3), h: +(l.box[3]/H).toFixed(3)})); }
    if (typeof SIGNLIB !== 'undefined') SIGNLIB.decide(ob);   // what the sign looks like has a say as well
    job.done && job.done(ob);
  }
  async function pump(){
    if (busy || !jobs.size) return;
    busy = true; let job = null; for (const j of jobs.values()) if (!job || j.size > job.size) job = j; jobs.delete(job.ob);   // the biggest letters first
    try { await run(job); } catch (e){ console.warn('sign read failed', e); }
    busy = false; if (jobs.size) setTimeout(pump, 30);
  }

  return {
    stats,
    // Read any picture (RGBA pixels) with PaddleOCR: road words, shields. Resolves to [{text, conf, box}] or null.
    async readPixels(px, W, H){
      if (!await ready()) return null;
      // tiny crops read badly: blow them up so letters are ~40 px tall
      const k = Math.max(1, Math.min(4, 120/Math.min(W, H))), c = document.createElement('canvas'); c.width = Math.round(W*k); c.height = Math.round(H*k);
      const t = document.createElement('canvas'); t.width = W; t.height = H; t.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(px), W, H), 0, 0);
      const g = c.getContext('2d', {willReadFrequently:true}); g.imageSmoothingQuality = 'high'; g.drawImage(t, 0, 0, c.width, c.height);
      const r = await read(c); return (r.lines || []).filter(l => l.conf >= 0.5);
    },
    // Offer a view of sign `ob` (box x,y,w,h in camera pixels). Only bigger views than the one already read are used.
    offer(ob, src, x, y, w, h, done){
      if (!ob) return;
      const size = Math.min(w, h);
      if (size < 22) return;                                   // letters would be a few pixels tall: unreadable
      if (ob.lib && ob.libA >= 0.74 && !/_/.test(ob.lib)) return;   // its looks say it all (numbers are always read as well)
      if (ob.textSize && size < ob.textSize*1.35) return;      // already read from a view at least this good
      if (ob.triedSize && size < ob.triedSize*1.2) return;     // tried at about this size already and found nothing
      const old = jobs.get(ob); if (old && old.size >= size) return;
      if (!old && jobs.size >= 24){ let min = null; for (const j of jobs.values()) if (!min || j.size < min.size) min = j; if (min.size >= size) return; jobs.delete(min.ob); }
      jobs.set(ob, {ob, size, canvas: crop(src, x, y, w, h), done});
      pump();
    },
    interpret,
    // resolves once every waiting sign has been read (or stop() says so)
    async idle(stop){ while ((busy || jobs.size) && !(stop && stop())) await new Promise(r => setTimeout(r, 60)); },
  };
})();

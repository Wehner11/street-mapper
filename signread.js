// Reads the words on road signs, on the phone itself (PaddleOCR PP-OCRv6 tiny, in the engine's second worker, so the
// camera never stutters). A sign is read up to six times, from its clearest pictures (at night those are not the nearest ones: close by, a sign
// smears), and the readings vote.
// Nothing is downloaded until the first sign is close enough to read. A sign that can't be read keeps its picture, and
// post-processing looks it up.
const SR = (() => {
  let loading = null, busy = false; const jobs = new Map();   // sign -> its best view still to be read
  const stats = {read:0, ms:0};
  const ready = () => loading = loading || Engine.load('ocr');
  const read = (canvas, at) => { const px = canvas.getContext('2d', {willReadFrequently:true}).getImageData(0, 0, canvas.width, canvas.height).data.buffer;
    return Engine.run('ocr', {px, W: canvas.width, H: canvas.height, at}, [px]); };
  // where the number stands on a speed limit sign (0..1 of the crop made by crop()): it is read there even if the text finder does not see it
  const numberAt = (w, h) => { const p = Math.min(w, h)*0.35, W = w + 2*p, H = h + 2*p; return [(p + 0.06*w)/W, (p + 0.485*h)/H, (p + 0.94*w)/W, (p + 0.98*h)/H]; };

  // Cut the sign out of the full-resolution picture, with room round it and enlarged: tried on 200 crops, the reader finds the words on a sign 18 pixels wide
  // when it is brought to 320, and hardly any when it is cut close or enlarged only four times. Returns a canvas.
  function crop(src, x, y, w, h){
    const pad = Math.min(w, h)*0.35; x -= pad; y -= pad; w += pad*2; h += pad*2;
    const k = Math.min(14, Math.max(1, 320/Math.max(w, h)));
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

  // What a picture is worth for reading: how crisp it is (0..14), a little more the larger. Without that measure its size has to do.
  const worthOf = (q, size) => q == null ? size/3 : Math.min(14, q)*Math.pow(size/25, 0.25);
  // two readings say the same, and nothing else was read
  const settled = ob => { const H = ob.heard; return !!H && H.size === 1 && [...H.values()][0].n >= 2 && [...H.keys()][0] !== ''; };

  async function run(job){
    if (!await ready()) return;
    const t0 = performance.now(), r = await read(job.canvas, job.at);
    stats.read++; stats.ms = performance.now() - t0; { const R = job.ob.reads = job.ob.reads || {n: 0, best: 0}; R.n++; R.best = Math.max(R.best, job.worth); }
    job.ob.triedSize = Math.max(job.ob.triedSize||0, job.size);
    let lines = (r.lines || []).filter(l => l.conf >= 0.6 && /[A-Za-z0-9]/.test(l.text));
    const n = r.there && r.there.conf >= 0.7 && /^\D{0,1}([1-8][05]|5)\D{0,1}$/.exec(r.there.text.trim());   // it looks like a speed limit, and there is a number where it belongs
    if (n && !lines.some(l => l.text.replace(/\D/g, '') === n[1])){ lines = lines.filter(l => !/\d/.test(l.text)); lines.push({text: n[1], conf: r.there.conf, box: r.there.box}); if (!/LIMIT|SPEED/i.test(lines.map(l => l.text).join(' '))) lines.unshift({text: 'SPEED LIMIT', conf: r.there.conf, box: r.there.box, add: true}); }
    stats.raw = (r.lines || []).map(l => l.text).join(' | ').slice(0, 80);
    if (!lines.length) return;
    keep(job, lines.map(l => l.text).join(' '), lines.reduce((s, l) => s + l.conf, 0)/lines.length*100, lines);
  }
  // One more reading of the sign: is what it says ahead of what the other pictures said? conf: how sure, lowered when they do not agree.
  function vote(ob, key, conf, worth){
    const H = ob.heard = ob.heard || new Map(), v = H.get(key) || {n: 0, w: 0, best: 0}; v.n++; v.w += conf/100*Math.min(1.4, Math.max(0.2, worth/9)); v.best = Math.max(v.best, conf); H.set(key, v);
    let all = 0, top = null; for (const [k, q] of H){ all += q.w; if (!top || q.w > H.get(top).w) top = k; }
    const T = H.get(top), share = T.w/all; return {top, first: v.n === 1 || conf >= v.best, conf: Math.min(99, T.best*(share > 0.8 ? 1 : 0.35 + 0.8*share) + (share > 0.8 ? 3*(T.n - 1) : 0))};
  }
  function keep(job, text, conf, lines){
    let db = self.SIGNDB ? SIGNDB.match(text) : null;
    if (/guide|info/.test(job.ob.cat||'') || db && /guide|info/.test(db.kind)){ const t = SIGNDB.spell(text); if (t !== text){ text = t; lines = lines.map((l, i) => ({...l, text: SIGNDB.spell(l.text + (/^\d/.test((lines[i+1]||{}).text||'') ? ' ' + lines[i+1].text.split(' ')[0] : '')).split(' ').slice(0, l.text.trim().split(/\s+/).length).join(' ')})); db = SIGNDB.match(text) || db; } }
    if (!(db && (db.value != null || /^R1-[12]$/.test(db.code))) && typeof SIGNLIB !== 'undefined'){ const q = SIGNLIB.byWords(text); if (q) db =   /* the whole catalogue knows more signs than the list */ {code: q.code, name: q.name, shape: q.kind === 'warning' ? 'diamond' : 'rect', bg: q.kind === 'warning' ? '#ffd23c' : '#f4f4f0', fg: '#111111', kind: q.kind}; }
    if (db && db.kind === 'business' && job.ob.F && job.ob.err < 4 && job.ob.w < 1.1) db = null;   // a small sign on a post is no shop's: garbled words of a road sign
    // the sign's colour outranks a guess of "business": green is a guide sign, yellow a warning, blue services
    if (db && db.kind === 'business' && /guide|warning|info/.test(job.ob.cat||'')){ const k = job.ob.cat;
      db = {code: k==='guide' ? 'D1-1' : k==='warning' ? 'W-text' : 'D9-text', name: text.trim().slice(0, 40), shape: k==='warning' ? 'diamond' : 'wide', bg: k==='guide' ? '#1f7a43' : k==='warning' ? '#ffd23c' : '#1f4fa8', fg: k==='warning' ? '#111111' : '#ffffff', kind: k}; }
    const ob = job.ob, label = db ? db.name : interpret(text), words = {text, conf}, key = db ? db.code + '|' + (db.value || (db.kind === 'business' || /^D/.test(db.code) ? db.name : '')) : label || '';
    if (!key && ob.heard) return;                                // words that mean nothing do not replace some that did
    if (key){ const v = vote(ob, key, conf, job.worth);
      if (v.top !== key || !v.first && key === ob.saidKey){       // the other pictures say something else, or said the same more clearly
        if (ob.said && v.top === ob.saidKey){ ob.said.conf = Math.round(v.conf); if (typeof SIGNLIB !== 'undefined') SIGNLIB.decide(ob); } job.done && job.done(ob); return; }
      conf = words.conf = v.conf; ob.saidKey = key; }
    if (db){ ob.said = {code: db.code, value: db.value || null, kind: db.kind, conf: Math.round(conf), name: db.name}; if (db.kind !== 'business' || !ob.lib){ ob.lib = ob.flip = ob.libA = undefined; }
      ob.mutcd = db.code; ob.shape = db.shape; ob.sbg = db.bg; ob.sfg = db.fg;
      ob.cat = {regulatory:'regulatory', warning:'warning', construction:'warning', school:'warning', guide: db.code==='D3-1' ? 'street name' : 'guide', info:'info', business:'business'}[db.kind] || ob.cat; }
    // a fragment like "Fas" or "4" is noise, not something worth writing on the map
    const alnum = (words.text.match(/[A-Za-z0-9]/g) || []).length;
    if (!label && !(alnum >= 6 && /[A-Za-z]{4,}/.test(words.text))) return;
    ob.text = words.text.slice(0, 80); ob.textSize = job.size; ob.textConf = Math.round(words.conf);
    if (label) ob.label = label;
    // each line with where it sits on the sign (0..1 of the crop), so the map can letter the sign the same way
    if (lines) lines = lines.filter(l => !l.add);
    if (lines && lines.length){ const W = job.canvas.width, H = job.canvas.height;
      ob.lines = lines.slice(0, 6).map(l => ({t: l.text.slice(0, 40), x: +(l.box[0]/W).toFixed(3), y: +(l.box[1]/H).toFixed(3), w: +(l.box[2]/W).toFixed(3), h: +(l.box[3]/H).toFixed(3)})); }
    if (typeof SIGNLIB !== 'undefined') SIGNLIB.decide(ob);   // what the sign looks like has a say as well
    job.done && job.done(ob);
  }
  async function pump(){
    if (busy || !jobs.size) return;
    busy = true; let job = null; for (const j of jobs.values()) if (!job || j.worth > job.worth) job = j; jobs.delete(job.ob);   // the clearest picture first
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
    // Offer a view of sign `ob` (box x,y,w,h in camera pixels; q: how crisp it is, V.crisp).
    offer(ob, src, x, y, w, h, done, q){
      if (!ob) return;
      const size = Math.min(w, h), worth = worthOf(q, size), R = ob.reads = ob.reads || {n: 0, best: 0};
      if (size < 16 || worth < 5) return;                      // letters a few pixels tall, or smeared: unreadable
      if (ob.lib && ob.libA >= 0.74 && !/_/.test(ob.lib)) return;   // its looks say it all (numbers are always read as well)
      if (R.n >= 6 || R.n && worth < R.best*(settled(ob) ? 1.4 : R.n > 2 ? 0.95 : 0.8)) return;   // read often enough, or from much better pictures
      const old = jobs.get(ob); if (old && old.worth >= worth) return;
      if (!old && jobs.size >= 24){ let min = null; for (const j of jobs.values()) if (!min || j.worth < min.worth) min = j; if (min.worth >= worth) return; jobs.delete(min.ob); }
      jobs.set(ob, {ob, size, worth, canvas: crop(src, x, y, w, h), done, at: typeof SIGNLIB !== 'undefined' && SIGNLIB.speed(ob) ? numberAt(w, h) : undefined});
      pump();
    },
    worth: worthOf,
    interpret,
    // resolves once every waiting sign has been read (or stop() says so)
    async idle(stop){ while ((busy || jobs.size) && !(stop && stop())) await new Promise(r => setTimeout(r, 60)); },
  };
})();

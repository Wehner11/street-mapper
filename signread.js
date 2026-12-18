// Reads the words on road signs, on the phone itself (PaddleOCR PP-OCRv6, Tesseract as a fallback; runs in its own worker so
// the camera never stutters). Each sign keeps the text from its biggest, sharpest view so far.
// Loaded lazily: nothing is downloaded until the first sign is close enough to read.
const SR = (() => {
  let worker = null, loading = null, busy = false, pending = null, failed = false;
  const base = new URL('lib/tess/', location.href).href;
  const stats = {read:0, ms:0};

  // PaddleOCR (PP-OCRv6 tiny) in its own worker; Tesseract only if that cannot start
  let ocr = null, ocrLoading = null, ocrFailed = false, seq = 0; const waits = new Map();
  async function paddle(){
    if (ocr) return ocr;
    if (ocrFailed) return null;
    if (!ocrLoading) ocrLoading = (async () => {
      try {
        const root = new URL('.', location.href).href, get = u => fetch(root + u).then(r => { if (!r.ok) throw new Error(u); return r; });
        const [det, rec, dict] = await Promise.all([get('models/ocr/det.onnx').then(r => r.arrayBuffer()), get('models/ocr/rec.onnx').then(r => r.arrayBuffer()), get('models/ocr/dict.json').then(r => r.json())]);
        const w = new Worker(root + 'ocr-worker.js');
        await new Promise((res, rej) => {
          w.onmessage = ev => { const m = ev.data;
            if (m.type === 'ready') res(); else if (m.type === 'error' && m.id === undefined) rej(new Error(m.message));
            else { const f = waits.get(m.id); if (f){ waits.delete(m.id); f(m); } } };
          w.onerror = e => rej(e);
          w.postMessage({type:'init', base: root, det, rec, dict}, [det, rec]);
        });
        stats.engine = 'paddle'; ocr = w; return w;
      } catch (e){ console.warn('PaddleOCR unavailable, using Tesseract', e); ocrFailed = true; return null; }
    })();
    return ocrLoading;
  }
  function paddleRead(w, canvas){
    const g = canvas.getContext('2d', {willReadFrequently:true}), im = g.getImageData(0, 0, canvas.width, canvas.height), id = ++seq;
    return new Promise(res => { waits.set(id, res); w.postMessage({type:'read', id, px: im.data.buffer, W: canvas.width, H: canvas.height}, [im.data.buffer]); });
  }

  async function ready(){
    if (worker) return worker;
    if (failed) return null;
    if (!loading) loading = (async () => {
      try {
        if (!window.Tesseract) await new Promise((res, rej) => { const s = document.createElement('script'); s.src = base + 'tesseract.min.js'; s.onload = res; s.onerror = rej; document.head.appendChild(s); });
        // pick the engine build ourselves (only the plain and SIMD builds are bundled)
        let simd = false; try { simd = WebAssembly.validate(new Uint8Array([0,97,115,109,1,0,0,0,1,5,1,96,0,1,123,3,2,1,0,10,10,1,8,0,65,0,253,15,253,98,11])); } catch(e){}
        const core = base + (simd ? 'tesseract-core-simd-lstm.wasm.js' : 'tesseract-core-lstm.wasm.js');
        const w = await Tesseract.createWorker('eng', 1, { workerPath: base + 'worker.min.js', corePath: core, langPath: base, gzip: true, workerBlobURL: false });
        await w.setParameters({ tessedit_pageseg_mode: '11', user_defined_dpi: '300', preserve_interword_spaces: '0' });
        worker = w; return w;
      } catch (e){ console.warn('sign reader unavailable', e); failed = true; return null; }
    })();
    return loading;
  }

  // Cut the sign out of the full-resolution picture, big enough for letters to be ~30 px tall,
  // grey, contrast stretched. Returns a canvas.
  function crop(src, x, y, w, h, grey){
    const pad = Math.max(w, h)*0.12; x -= pad; y -= pad; w += pad*2; h += pad*2;
    const k = Math.min(4, Math.max(1, 360/Math.max(w, h)));
    const c = document.createElement('canvas'); c.width = Math.max(16, Math.round(w*k)); c.height = Math.max(16, Math.round(h*k));
    const g = c.getContext('2d', {willReadFrequently:true}); g.imageSmoothingQuality = 'high';
    g.drawImage(src, x, y, w, h, 0, 0, c.width, c.height);
    if (!grey) return c;
    const im = g.getImageData(0, 0, c.width, c.height), d = im.data, hist = new Uint32Array(256);
    for (let i=0;i<d.length;i+=4){ const v = (d[i]*0.3 + d[i+1]*0.59 + d[i+2]*0.11)|0; d[i] = v; hist[v]++; }
    // stretch between the 3rd and 99.5th percentile
    const n = d.length/4; let lo = 0, hi = 255, acc = 0;
    for (let v=0; v<256; v++){ acc += hist[v]; if (acc > n*0.03){ lo = v; break; } }
    acc = 0; for (let v=255; v>=0; v--){ acc += hist[v]; if (acc > n*0.005){ hi = v; break; } } // letters can be <3% of the crop
    const s = 255/Math.max(20, hi-lo);
    for (let i=0;i<d.length;i+=4){ const v = Math.max(0, Math.min(255, (d[i]-lo)*s)); d[i] = d[i+1] = d[i+2] = v; }
    g.putImageData(im, 0, 0);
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
    const pw = await paddle();
    if (pw){
      const t0 = performance.now(), r = await paddleRead(pw, job.canvas);
      stats.read++; stats.ms = performance.now() - t0;
      job.ob.triedSize = Math.max(job.ob.triedSize||0, job.size);
      const lines = (r.lines || []).filter(l => l.conf >= 0.6 && /[A-Za-z0-9]/.test(l.text));
      stats.raw = (r.lines || []).map(l => l.text).join(' | ').slice(0, 80);
      if (!lines.length) return;
      const text = lines.map(l => l.text).join(' '), conf = lines.reduce((s, l) => s + l.conf, 0)/lines.length*100;
      return keep(job, text, conf, lines);
    }
    job.canvas = crop(job.src, ...job.box, true);
    const w = await ready(); if (!w) return;
    const t0 = performance.now();
    let r = await w.recognize(job.canvas, {}, {blocks: true, text: true});
    let words = pick(r);
    // light text on a dark sign (green guide signs, black speed signs at night): try it inverted too
    if (words.conf < 70){ const g = job.canvas.getContext('2d'); g.globalCompositeOperation = 'difference'; g.fillStyle = '#fff'; g.fillRect(0, 0, job.canvas.width, job.canvas.height); g.globalCompositeOperation = 'source-over';
      const r2 = await w.recognize(job.canvas, {}, {blocks: true, text: true}), w2 = pick(r2); if (w2.conf > words.conf) words = w2; }
    if (!words.conf){ // Tesseract is picky about letter size: try the same crop at 2/3 scale, both ways round
      const sc = document.createElement('canvas'); sc.width = Math.max(16, Math.round(job.canvas.width*0.66)); sc.height = Math.max(16, Math.round(job.canvas.height*0.66));
      const sg = sc.getContext('2d', {willReadFrequently:true}); sg.imageSmoothingQuality = 'high'; sg.drawImage(job.canvas, 0, 0, sc.width, sc.height);
      for (let k=0;k<2 && !words.conf;k++){ words = pick(await w.recognize(sc, {}, {blocks: true, text: true}));
        if (!words.conf){ sg.globalCompositeOperation = 'difference'; sg.fillStyle = '#fff'; sg.fillRect(0, 0, sc.width, sc.height); sg.globalCompositeOperation = 'source-over'; } }
    }
    if (!words.conf){ // nothing at all: read it as one block of text instead of scattered words
      await w.setParameters({tessedit_pageseg_mode: '6'});
      const g = job.canvas.getContext('2d'); g.globalCompositeOperation = 'difference'; g.fillStyle = '#fff'; g.fillRect(0, 0, job.canvas.width, job.canvas.height); g.globalCompositeOperation = 'source-over';
      for (let k=0;k<2 && !words.conf;k++){ words = pick(await w.recognize(job.canvas, {}, {blocks: true, text: true}));
        if (!words.conf){ g.globalCompositeOperation = 'difference'; g.fillRect(0, 0, job.canvas.width, job.canvas.height); g.globalCompositeOperation = 'source-over'; } }
      await w.setParameters({tessedit_pageseg_mode: '11'}); }
    stats.read++; stats.ms = performance.now() - t0;
    job.ob.triedSize = Math.max(job.ob.triedSize||0, job.size);
    if (!words.text) return;
    keep(job, words.text, words.conf, null);
  }
  function keep(job, text, conf, lines){
    let db = self.SIGNDB ? SIGNDB.match(text) : null;
    // the sign's colour outranks a guess of "business": green is a guide sign, yellow a warning, blue services
    if (db && db.kind === 'business' && /guide|warning|info/.test(job.ob.cat||'')){ const k = job.ob.cat;
      db = {code: k==='guide' ? 'D1-1' : k==='warning' ? 'W-text' : 'D9-text', name: text.trim().slice(0, 40), shape: k==='warning' ? 'diamond' : 'wide', bg: k==='guide' ? '#1f7a43' : k==='warning' ? '#ffd23c' : '#1f4fa8', fg: k==='warning' ? '#111111' : '#ffffff', kind: k}; }
    const ob = job.ob, label = db ? db.name : interpret(text), words = {text, conf};
    if (db){ ob.mutcd = db.code; ob.shape = db.shape; ob.sbg = db.bg; ob.sfg = db.fg;
      ob.cat = {regulatory:'regulatory', warning:'warning', construction:'warning', school:'warning', guide: db.code==='D3-1' ? 'street name' : 'guide', info:'info', business:'business'}[db.kind] || ob.cat; }
    // a fragment like "Fas" or "4" is noise, not something worth writing on the map
    const alnum = (words.text.match(/[A-Za-z0-9]/g) || []).length;
    if (!label && !(alnum >= 6 && /[A-Za-z]{4,}/.test(words.text))) return;
    ob.text = words.text.slice(0, 80); ob.textSize = job.size; ob.textConf = Math.round(words.conf);
    if (label) ob.label = label;
    // each line with where it sits on the sign (0..1 of the crop), so the map can letter the sign the same way
    if (lines){ const W = job.canvas.width, H = job.canvas.height;
      ob.lines = lines.slice(0, 6).map(l => ({t: l.text.slice(0, 40), x: +(l.box[0]/W).toFixed(3), y: +(l.box[1]/H).toFixed(3), w: +(l.box[2]/W).toFixed(3), h: +(l.box[3]/H).toFixed(3)})); }
    job.done && job.done(ob);
  }
  function pick(r){
    const all = []; for (const b of (r?.data?.blocks || [])) for (const p of (b.paragraphs || [])) for (const l of (p.lines || [])) for (const w of (l.words || [])) all.push(w);
    stats.raw = (r?.data?.text || '').trim().slice(0, 80);
    const ws = all.filter(w => w.confidence >= 55 && /[A-Za-z0-9]/.test(w.text) && (w.text.length >= 2 || /\d/.test(w.text)));
    // keep only plausible sign words: mostly letters/digits, not long runs of junk
    const good = ws.filter(w => (w.text.match(/[A-Za-z0-9]/g)||[]).length >= w.text.length*0.7);
    if (!good.length) return {text:'', conf:0};
    // reading order: line by line (Tesseract gives them in order already)
    return {text: good.map(w => w.text).join(' '), conf: good.reduce((s,w)=>s+w.confidence,0)/good.length};
  }
  async function pump(){
    if (busy || !pending) return;
    busy = true; const job = pending; pending = null;
    try { await run(job); } catch (e){ console.warn('sign read failed', e); }
    busy = false; if (pending) setTimeout(pump, 30);
  }

  return {
    stats,
    // Read any picture (RGBA pixels) with PaddleOCR: road words, shields. Resolves to [{text, conf, box}] or null.
    async readPixels(px, W, H){
      const w = await paddle(); if (!w) return null;
      // tiny crops read badly: blow them up so letters are ~40 px tall
      const k = Math.max(1, Math.min(4, 120/Math.min(W, H))), c = document.createElement('canvas'); c.width = Math.round(W*k); c.height = Math.round(H*k);
      const t = document.createElement('canvas'); t.width = W; t.height = H; t.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(px), W, H), 0, 0);
      const g = c.getContext('2d', {willReadFrequently:true}); g.imageSmoothingQuality = 'high'; g.drawImage(t, 0, 0, c.width, c.height);
      const r = await paddleRead(w, c); return (r.lines || []).filter(l => l.conf >= 0.5);
    },
    // Offer a view of sign `ob` (box x,y,w,h in camera pixels). Only bigger views than the one already read are used.
    offer(ob, src, x, y, w, h, done){
      if (!ob || failed) return;
      const size = Math.min(w, h);
      if (size < 22) return;                                   // letters would be a few pixels tall: unreadable
      if (ob.textSize && size < ob.textSize*1.35) return;      // already read from a view at least this good
      if (ob.triedSize && size < ob.triedSize*1.2) return;     // tried at about this size already and found nothing
      if (pending && pending.size >= size) return;
      pending = {ob, size, canvas: crop(src, x, y, w, h, false), src, box: [x, y, w, h], done};
      pump();
    },
    interpret,
  };
})();

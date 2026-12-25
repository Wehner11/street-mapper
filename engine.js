// The AI engine as the page sees it: starts the workers (ai/worker.js), hands them jobs, and watches for trouble.
//
// Every phone starts on the processor: it always works and is ready soonest. Where the graphics chip can run the
// models too (WebGPU plus the JavaScript feature the engine needs, "JSPI": Safari 27), they are started there in the
// background, one at a time. A model only moves over after it gave the right answer on a test picture AND was faster
// than the processor on this very phone. If graphics hangs, errors or takes the page down, the app goes back to the
// processor by itself and leaves graphics alone for three days.
const Engine = (() => {
  const VER = 'v2';                                                             // bump when a model file changes
  const BASE = new URL('.', location.href).href, TAG = new URL(document.currentScript.src).search;   // ?v=... of this build
  const HOME = {ego: 'main', lane: 'main', seg: 'main', cars: 'main', signs: 'slow', match: 'slow', ocr: 'slow', op: 'op'};   // processor workers
  const DAY = 864e5, Q = new URLSearchParams(location.search), now = () => performance.now();
  const med = a => { const b = [...a].sort((x, y) => x - y); return b.length ? b[b.length >> 1] : null; };
  const kinds = {}, crew = {}, log = [], bytes = {};
  let seq = 0, upgrading = null, running = false, gpuLost = 0;
  // in the page address: ?cpu = never use graphics, ?gpu = use it even where it is slower (for tests)
  const E = {VER, TAG, BASE, onprogress: null, onchange: null, skipSigns: false};
  const note = s => { log.push([Math.round(now()/1000), s]); if (log.length > 40) log.shift(); console.log('AI: ' + s); };

  // ---- what happened on earlier visits: a page that was killed never says goodbye ----
  let G = {}; try { G = JSON.parse(localStorage.getItem('sm-engine') || '{}'); } catch(e){}
  if (G.v !== VER) G = {v: VER, deaths: []};
  const save = () => { try { localStorage.setItem('sm-engine', JSON.stringify(G)); } catch(e){} };
  G.deaths = (G.deaths || []).filter(d => Date.now() - d.t < 3*DAY);
  if (G.live) G.deaths.push({...G.live, t: Date.now()});
  G.live = null;
  const deaths = f => G.deaths.filter(f).length;
  const bad = new Set(G.deaths.map(d => d.starting).filter(Boolean));            // models that took the page or the engine down while starting on graphics
  let gpuOff = Q.has('cpu') ? 'switched off in the address' : bad.has('ego') || deaths(d => d.gpu && !d.starting) >= 2 ? 'the page was killed with graphics on' : '';
  E.skipSigns = deaths(d => !d.gpu && Date.now() - d.t < DAY) >= 2;             // short of memory: leave out the biggest helper for a day
  const mark = () => { G.live = document.hidden ? null : {gpu: !!crew.gpu, starting: upgrading, run: running}; save(); };
  addEventListener('visibilitychange', () => { for (const w of Object.values(crew)) w.word = now(); mark(); });
  addEventListener('pagehide', () => { G.live = null; save(); });
  addEventListener('pageshow', mark);
  mark();
  try { caches.keys().then(ks => ks.forEach(k => { if (k.startsWith('sm-models-') && k !== 'sm-models-' + VER) caches.delete(k); })).catch(() => {}); } catch(e){}
  try { caches.open('sm-models-' + VER).then(c => c.keys().then(rs => rs.forEach(r => { if (/\/ego\/slim\.onnx$/.test(r.url)) c.delete(r); }))).catch(() => {}); } catch(e){}   // models the app no longer uses
  try { localStorage.removeItem('sm-guard'); } catch(e){}

  // ---- workers ----
  function hire(name){
    const w = {name, gpu: name === 'gpu', real: new Worker(BASE + 'ai/worker.js' + TAG), jobs: new Map(), loads: {}, word: now()};
    w.real.onmessage = ev => { w.word = now(); hear(w, ev.data.kind, ev.data.m); };
    w.real.onerror = e => { if (e.preventDefault) e.preventDefault(); trouble(w, 'worker stopped: ' + (e.message || 'unknown reason')); };
    w.real.postMessage({setup: {base: BASE, ver: VER, tag: TAG, gpu: w.gpu}});
    crew[name] = w; mark(); return w;
  }
  function hear(w, kind, m){
    if (m.type === 'progress'){ bytes[kind] = m.n; E.onprogress && E.onprogress(kind, m.n); return; }
    if (m.type === 'lost') return trouble(w, 'graphics was taken away: ' + m.message);
    if (m.id != null){
      const j = w.jobs.get(m.id); if (!j) return; w.jobs.delete(m.id); const K = kinds[kind];
      if (m.type === 'error'){ if (K){ K.errs++; K.streak = (K.streak || 0) + 1; K.err = m.message; if (w.gpu && K.streak >= 3) trouble(w, kind + ' keeps failing: ' + m.message); } return j.no(new Error(m.message)); }
      if (K && j.real){ K.n++; K.streak = 0; K.ms.push(m.ms); if (K.ms.length > 15) K.ms.shift(); K.wait.push(now() - j.t); if (K.wait.length > 15) K.wait.shift(); }
      return j.ok(m);
    }
    const L = w.loads[kind]; if (!L || m.type === 'phase') return; delete w.loads[kind];
    if (m.type === 'ready') L.ok(m); else L.no(new Error(m.why || m.message));
  }
  const send = (w, kind, m, tr, real) => new Promise((ok, no) => { const id = ++seq; if (!w.jobs.size) w.word = now();
    w.jobs.set(id, {ok, no, t: now(), real}); w.real.postMessage({kind, m: {...m, id}}, tr || []); });
  const start = (w, kind, o) => new Promise((ok, no) => { w.word = now(); w.loads[kind] = {ok, no}; w.real.postMessage({kind, m: {...o, type: 'init'}}); });

  // Load a model on the processor. Resolves to true when it is ready to use.
  async function load(kind, o = {}){
    const K = kinds[kind] = kinds[kind] || {kind, ms: [], wait: [], n: 0, errs: 0}, t0 = now(); K.o = o;
    try { const w = crew[HOME[kind]] || hire(HOME[kind]); await start(w, kind, o); K.w = w; K.on = 'cpu'; K.ms = []; K.wait = []; K.loadMs = Math.round(now() - t0); E.onchange && E.onchange(kind); return true; }
    catch(e){ K.err = String(e && e.message || e); note(`${kind} did not load: ${K.err}`); return false; }
  }
  // Move the models to the graphics chip where that is right and faster.
  async function upgrade(){
    if (gpuOff || upgrading) return;
    if (!navigator.gpu) return gpuOff = 'no WebGPU in this browser';
    if (!('Suspending' in WebAssembly && 'promising' in WebAssembly)) return gpuOff = 'this browser is too old for the graphics engine (no JSPI)';
    try { const a = await navigator.gpu.requestAdapter(); if (!a) return gpuOff = 'no graphics adapter'; const i = a.info || {}; E.adapter = [i.vendor, i.architecture].filter(Boolean).join(' ') || 'yes'; } catch(e){ return gpuOff = 'no graphics adapter'; }
    for (;;){
      const kind = gpuOff ? null : ['ego', 'seg', 'cars', 'signs'].find(k => kinds[k] && kinds[k].on === 'cpu' && !kinds[k].stay && !bad.has(k)); if (!kind) break;
      const K = kinds[kind]; upgrading = kind; mark();
      try {
        const w = crew.gpu || hire('gpu'); const t0 = now(), r = await start(w, kind, K.o), old = K.w;
        const cpu = (await send(old, kind, {type: 'time'})).ms; K.test = {cpu: Math.round(cpu), gpu: Math.round(r.ms), off: r.off, start: Math.round(now() - t0)};
        if (!(r.ms < cpu*0.8 || Q.has('gpu'))){ K.why = 'graphics is not faster'; K.stay = true; note(`${kind} stays on the processor: ${r.ms.toFixed(0)} ms on graphics, ${cpu.toFixed(0)} ms on the processor`);
          if (kind === 'ego'){ gpuOff = 'graphics is slower than the processor here'; break; }   // the simplest model for graphics: the others would only do worse
          await send(w, kind, {type: 'release'}); continue; }
        K.w = w; K.on = 'gpu'; K.ms = []; K.wait = []; note(`${kind} moved to graphics: ${r.ms.toFixed(0)} ms instead of ${cpu.toFixed(0)}`);
        send(old, kind, {type: 'release'}).then(() => retire(old)).catch(() => {}); E.onchange && E.onchange(kind);
      } catch(e){ K.why = String(e && e.message || e); if (!/taken away/.test(K.why)) K.stay = true; note(`${kind} stays on the processor: ${K.why}`); }
    }
    upgrading = null; retire(crew.gpu); mark();
  }
  const retire = w => { if (w && crew[w.name] === w && !w.jobs.size && !Object.keys(w.loads).length && !Object.values(kinds).some(K => K.w === w)){ w.real.terminate(); delete crew[w.name]; mark(); } };
  // A worker died, hung, or lost the graphics chip: replace it and bring its models back.
  async function trouble(w, why){
    if (crew[w.name] !== w) return;
    delete crew[w.name]; w.real.terminate(); w.restarts = 1; note(`${w.name} restarted: ${why}`);
    const mine = Object.values(kinds).filter(K => K.w === w); for (const K of mine){ K.w = null; K.on = null; }
    for (const j of w.jobs.values()) j.no(new Error('AI restarted: ' + why)); w.jobs.clear();
    for (const L of Object.values(w.loads)) L.no(new Error(why)); w.loads = {};
    if (w.gpu){ const k = upgrading && !/taken away/.test(why) ? upgrading : null;
      if (k){ bad.add(k); G.deaths.push({t: Date.now(), gpu: true, starting: k}); if (k === 'ego') gpuOff = why; }             // this model is not for this phone's graphics; the others may be
      else if (++gpuLost > 2){ gpuOff = why; G.deaths.push({t: Date.now(), gpu: true}, {t: Date.now(), gpu: true}); } save(); }
    if (!w.gpu && (E.restarts = (E.restarts || 0) + 1) > 4) return note('too many restarts, giving up on ' + w.name);
    const order = Object.keys(HOME); mine.sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind));
    for (const K of mine) await load(K.kind, K.o);
    if (w.gpu && !gpuOff && !upgrading) upgrade();
  }
  setInterval(() => { if (document.hidden) return;
    for (const w of Object.values(crew)){ const loading = Object.keys(w.loads).length; if (!w.jobs.size && !loading){ w.word = now(); continue; }
      const limit = loading ? 120 : w.gpu ? 12 : 40; if (now() - w.word > limit*1000) trouble(w, `no answer for ${limit} seconds`); } }, 2000);

  Object.assign(E, {load, upgrade, bytes,
    ready: kind => !!(kinds[kind] && kinds[kind].w),
    on: kind => kinds[kind] && kinds[kind].on,                                 // 'cpu' | 'gpu' | null
    ms: kind => kinds[kind] ? med(kinds[kind].ms) : null,                       // how long one look takes
    run: (kind, m, tr) => { const K = kinds[kind]; return K && K.w ? send(K.w, kind, {...m, type: 'run'}, tr, true) : Promise.reject(new Error(kind + ' is not loaded')); },
    tell: (kind, m) => { const K = kinds[kind]; if (K && K.w) K.w.real.postMessage({kind, m}); },
    setRunning: v => { running = v; mark(); },
    deaths: G.deaths,
    // for the drive export: what ran where, how fast, and what went wrong
    report: () => ({ver: VER, build: TAG.slice(3), webgpu: !!navigator.gpu, jspi: 'Suspending' in WebAssembly, adapter: E.adapter || null, graphics: crew.gpu ? 'on' : 'off', graphics_off_because: gpuOff || null, skipped_signs: E.skipSigns,
      models: Object.fromEntries(Object.values(kinds).map(K => [K.kind, {on: K.on || 'off', runs: K.n, ms: K.ms.length ? Math.round(med(K.ms)) : null, with_waiting_ms: K.wait.length ? Math.round(med(K.wait)) : null, load_ms: K.loadMs || null, test: K.test || null, errors: K.errs, last_error: K.err || null, why_cpu: K.why || null}])),
      restarts: E.restarts || 0, killed: G.deaths.map(d => ({when: new Date(d.t).toISOString().slice(0, 16), graphics: !!d.gpu, starting: d.starting || null, mapping: !!d.run})), log: log.slice(-20)})});
  return E;
})();
self.Engine = Engine;

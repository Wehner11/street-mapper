// The app's own files outside a browser, for the tests: a stand-in for the phone's storage, the map (world.js), the 3D drawing (map3d.js with the real three.js, no graphics).
//   const {makeIDB, page, map3d} = require('./page.js')
const fs = require('fs'), path = require('path'), DIR = process.env.ROOT || path.join(__dirname, '..');

// A small IndexedDB. Transactions of a database run in the order they were made (writing alone, reading may overlap with reading), every request answers later, a transaction is done
// when no request is waiting (also when the code that made the requests threw), an abort undoes it. opt: disk (Map name -> Map key -> value), lat(what) -> ms, quota(key, value) -> true: no room, fail(what) -> true: the request fails
class Range { constructor(a, b){ this.a = a; this.b = b; } has(k){ return k >= this.a && k <= this.b; } static bound(a, b){ return new Range(a, b); } }
function makeIDB(opt = {}){
  const disk = opt.disk || new Map(), LAT = opt.lat || (() => 1), oops = name => Object.assign(new Error(name), {name});
  const idb = {disk, opt, queues: {}, open(name){ const r = {};
    setTimeout(() => { if (!disk.has(name)) disk.set(name, new Map()); const data = disk.get(name), queue = idb.queues[name] = idb.queues[name] || [];
      const pump = () => { while (queue.length){ const T = queue[0]; if (T.state === 'wait'){ T.state = 'run'; T.step(); } if (T.mode === 'readonly') for (let i=1;i<queue.length && queue[i].mode === 'readonly';i++) if (queue[i].state === 'wait'){ queue[i].state = 'run'; queue[i].step(); } return; } };
      const db = {close(){}, createObjectStore(){}, transaction(table, mode){ const T = {mode, state: 'wait', reqs: [], undo: []};
        const over = (err, ok) => { if (T.state === 'done') return; T.state = 'done'; if (!ok) for (const [k, v] of T.undo.reverse()) v === undefined ? data.delete(k) : data.set(k, v); T.tx.error = err || null; queue.splice(queue.indexOf(T), 1); const f = ok ? T.tx.oncomplete : T.tx.onabort; f && f(); pump(); };
        T.step = () => { if (T.state !== 'run') return; const q = T.reqs.shift(); if (!q) return over(null, true); setTimeout(() => { if (T.state !== 'run') return; try { if (opt.fail && opt.fail(q.what)) throw oops('UnknownError'); q.r.result = q.f(); q.r.readyState = 'done'; q.r.onsuccess && q.r.onsuccess(); } catch(e){ return over(e, false); } T.step(); }, LAT(q.what)); };
        const set = (k, v) => { T.undo.push([k, data.get(k)]); data.set(k, v); }, del = k => { if (data.has(k)){ T.undo.push([k, data.get(k)]); data.delete(k); } }, sorted = p => [...data.keys()].filter(k => !p || p.has(k)).sort();
        const ask = (what, f) => { if (T.state === 'done') throw oops('TransactionInactiveError'); const r = {source: 1, readyState: 'pending', result: undefined}; T.reqs.push({r, f, what}); return r; };
        T.tx = {error: null, abort: () => over(null, false), objectStore: () => ({get: k => ask('get', () => data.has(k) ? structuredClone(data.get(k)) : undefined), put: (v, k) => { const c = structuredClone(v); return ask('put', () => { if (opt.quota && opt.quota(k, c)) throw oops('QuotaExceededError'); set(k, c); return k; }); },
          delete: k => ask('delete', () => { for (const q of [...data.keys()]) if (k instanceof Range ? k.has(q) : q === k) del(q); }), getAllKeys: p => ask('keys', () => sorted(p)), getAll: p => ask('all', () => sorted(p).map(k => structuredClone(data.get(k))))})};
        queue.push(T); setTimeout(pump, 0); return T.tx; }};
      r.result = db; r.onsuccess && r.onsuccess(); }, 1); return r; }};
  return idb; }

// the page with these files loaded; the answer is its `window`
function page(idb, files = ['store.js', 'intersections.js', 'things.js', 'world.js'], extra = {}){
  const box = {}, names = {process, window: box, self: box, indexedDB: idb, IDBKeyRange: Range, performance: {now: () => performance.now()}, setTimeout, clearTimeout, Image: class { set src(v){ setImmediate(() => this.onerror && this.onerror()); } }, document: {createElement: () => ({getContext: () => ({})})}, localStorage: {getItem: () => null, setItem: () => 0}, ...extra};
  new Function(...Object.keys(names), files.map(f => fs.readFileSync(path.join(DIR, f), 'utf8')).join('\n'))(...Object.values(names)); return box; }

// The 3D map. frame(ms) draws one picture and says how long it took; bad: drawings with numbers that are none; stats: shapes made and given back
function map3d(extra = {}){
  const mod = {exports: {}}; new Function('module', 'exports', 'self', fs.readFileSync(path.join(DIR, 'lib/three.min.js'), 'utf8'))(mod, mod.exports, {});
  const box = page(makeIDB(), undefined, extra), W = box.World, THREE = {...mod.exports}, bad = new Map(), seen = new WeakSet(), stats = {made: 0, back: 0}, note = k => bad.set(k, (bad.get(k) || 0) + 1);
  const pen = () => new Proxy({}, {get: (t, k) => k in t ? t[k] : k === 'measureText' ? s => ({width: String(s).length*20}) : k === 'createImageData' ? (w, h) => ({data: new Uint8ClampedArray(w*h*4)}) : k === 'createRadialGradient' ? () => ({addColorStop(){}}) : () => {}, set: (t, k, v) => { t[k] = v; return true; }});
  const document = {createElement: () => { const g = pen(); return {width: 1, height: 1, style: {}, getContext: () => g, addEventListener(){}}; }, createElementNS: () => ({addEventListener(){}, removeEventListener(){}, set src(v){}})};
  THREE.WebGLRenderer = class { constructor(){ this.domElement = {style: {}, addEventListener(){}}; this.info = {render: {calls: 0, triangles: 0}, memory: {geometries: 0, textures: 0}}; } setPixelRatio(){} setClearColor(){} setSize(){} getPixelRatio(){ return 2; }
    render(scene, cam){ scene.traverse(o => { const g = o.geometry; if (!g || seen.has(g)) return; seen.add(g); stats.made++; g.addEventListener('dispose', () => stats.back++); for (const k in g.attributes) if (k !== 'born' && g.attributes[k].array.some(x => !Number.isFinite(x))) note(o.type + '/' + k); if (g.index && g.attributes.position){ const n = g.attributes.position.count; if (g.index.array.some(i => i >= n)) note(o.type + ': index past the end'); } }); if (!Number.isFinite(cam.position.x + cam.position.y + cam.position.z)) note('the camera'); } };
  THREE.OrbitControls = class { constructor(c){ this.object = c; this.target = new THREE.Vector3(); } addEventListener(){} update(){} };
  let raf = null, t = 1000; const names = {process, window: box, self: box, World: W, FIELDS: require('../fields.js'), THREE, document, devicePixelRatio: 2, ResizeObserver: class { observe(){} }, requestAnimationFrame: f => { raf = f; }, performance: {now: () => performance.now()}, setTimeout: () => 0};
  new Function(...Object.keys(names), fs.readFileSync(path.join(DIR, 'map3d.js'), 'utf8'))(...Object.values(names)); const M = box.Map3D; M.init({clientWidth: 393, clientHeight: 760, appendChild(){}}); M.visible = true; M.setMode('car'); M.setExag(2);
  return {W, M, THREE, bad, stats, box, frame(dt = 16){ t += dt; const f = raf, t0 = performance.now(); f(t); return performance.now() - t0; }}; }

// for the tests: say(name, ok, detail) prints a line, done() ends with the number of failures
function marks(){ let bad = 0; return {say(name, ok, what = ''){ if (!ok) bad++; console.log(`${ok ? 'ok  ' : 'FAIL'}  ${name}${what ? ': ' + what : ''}`); return ok; }, done(){ console.log(bad ? `${bad} FAILED` : 'all passed'); process.exit(bad ? 1 : 0); }}; }
module.exports = {makeIDB, page, map3d, marks, Range};

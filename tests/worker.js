// Runs the map worker (postproc-worker.js) outside a browser, with a stand-in for the phone's storage, for the tests.
//   const W = require('./worker')(); await W.send({type: 'reset', ...}); const answer = await W.ask({type: 'improve', ...}); W.out: everything it sent. W.time.ms: the clock it sees (null: the real one)
const vm = require('vm'), fs = require('fs'), path = require('path'), dir = path.join(__dirname, '..');
module.exports = function worker(){
  const store = new Map(), waiting = new Map(); let nid = 1;
  const req = (r, f) => { setTimeout(() => { try { r.result = f(); r.onsuccess && r.onsuccess(); } catch (e){ r.error = e; r.onerror && r.onerror(); } }, 0); return r; };
  const os = () => ({get: k => req({}, () => store.get(k)), put: (v, k) => req({}, () => { store.set(k, v); }), delete: k => req({}, () => { store.delete(k); }), getAllKeys: () => req({}, () => [...store.keys()]), openCursor: () => req({}, () => null)});
  const db = {transaction: () => { const t = {objectStore: os}; setTimeout(() => t.oncomplete && t.oncomplete(), 2); return t; }, createObjectStore: () => {}};
  const out = [], time = {ms: null}, ctx = {console, performance: {now: () => time.ms ?? performance.now()}, setTimeout, clearTimeout, URLSearchParams, IDBKeyRange: {bound: () => null}, indexedDB: {open: () => req({}, () => db)}, location: {search: ''},
    importScripts: f => vm.runInContext(fs.readFileSync(path.join(dir, f.split('?')[0]), 'utf8'), ctx, {filename: f}),
    postMessage: m => { out.push(m); if (m.type === 'reply' && waiting.has(m.id)){ waiting.get(m.id)(m); waiting.delete(m.id); } }};
  ctx.self = ctx; ctx.window = ctx; vm.createContext(ctx); vm.runInContext(fs.readFileSync(process.env.WORKER || path.join(dir, 'postproc-worker.js'), 'utf8'), ctx, {filename: 'postproc-worker.js'});   // (WORKER: another version of it, to compare with)
  return {out, ctx, time, send: m => { ctx.onmessage({data: m}); return vm.runInContext('queue', ctx); }, ask: m => new Promise(r => { const id = nid++; waiting.set(id, r); ctx.onmessage({data: {...m, id}}); })};
}

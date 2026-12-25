// The road's edge in the map after a drive: joined where it was only out of the camera's view, open at side streets.
// Runs the map worker itself (postproc-worker.js) on a made-up 300 m of road. node tests/map_edges.js
const vm = require('vm'), fs = require('fs'), path = require('path'), dir = path.join(__dirname, '..');
function worker(){
  const store = new Map(), waiting = new Map(); let nid = 1;
  const req = (r, f) => { setTimeout(() => { try { r.result = f(); r.onsuccess && r.onsuccess(); } catch (e){ r.error = e; r.onerror && r.onerror(); } }, 0); return r; };
  const os = () => ({get: k => req({}, () => store.get(k)), put: (v, k) => req({}, () => { store.set(k, v); }), delete: k => req({}, () => { store.delete(k); }), getAllKeys: () => req({}, () => [...store.keys()]), openCursor: () => req({}, () => null)});
  const db = {transaction: () => { const t = {objectStore: os}; setTimeout(() => t.oncomplete && t.oncomplete(), 2); return t; }, createObjectStore: () => {}};
  const out = [], ctx = {console, performance, setTimeout, clearTimeout, URLSearchParams, IDBKeyRange: {bound: () => null}, indexedDB: {open: () => req({}, () => db)}, location: {search: ''},
    importScripts: f => vm.runInContext(fs.readFileSync(path.join(dir, f.split('?')[0]), 'utf8'), ctx, {filename: f}),
    postMessage: m => { out.push(m); if (m.type === 'reply' && waiting.has(m.id)){ waiting.get(m.id)(m); waiting.delete(m.id); } }};
  ctx.self = ctx; ctx.window = ctx; vm.createContext(ctx); vm.runInContext(fs.readFileSync(path.join(dir, 'postproc-worker.js'), 'utf8'), ctx, {filename: 'postproc-worker.js'});
  return {out, send: m => ctx.onmessage({data: m}), ask: m => new Promise(r => { const id = nid++; waiting.set(id, r); ctx.onmessage({data: {...m, id}}); })};
}
// what the tracker says at place s: right curb at 9 m, left one at -9 m, a yellow centre line and a white line at 3.6 m
const inR = (f0, f1, s, spans) => spans.map(([a, b]) => [Math.max(f0, a - s), Math.min(f1, b - s)]).filter(([a, b]) => b - a > 3);
async function drive(o){
  const W = worker(), fr = []; await W.send({type: 'reset', key: 'car', source: o.source || 'video'});
  const curve = o.curve || 0, at = s => { const h = curve*s; return curve ? {e: (1 - Math.cos(h))/curve, n: Math.sin(h)/curve, hd: h} : {e: 0, n: s, hd: 0}; };
  let t = 0, ps = null; for (let s=0;s<=300;s+=1.3, t+=0.1){ const p = {...at(s), s}, line = (x, f0, f1, more) => ({a: x, b: 0, c: curve/2*(1 - 0), f0, f1, n: 20, now: 1, ...more}), L = [line(0, 4, 40, {id: 1, y: 1, d: 0}), line(3.6, 4, 40, {id: 2, y: 0, d: 0})];
    o.right.forEach(([a, b], i) => { for (const [f0, f1] of inR(6, 30, s, [[a, b]])) L.push(line(9 + (o.wob ? 0.15*Math.sin(s*0.7) : 0), f0, f1, {id: 1e7 + 10 + i, k: 1})); });
    for (const [a, b] of o.open || []) for (const [f0, f1] of inR(4, 24, s, [[a, b]])) L.push({gap: 1, p: [0, 1, 2, 3].map(i => { const f = f0 + (f1 - f0)*i/3; return [f, 9 + curve/2*f*f]; })});
    await W.send({type: 'frame', t, pose: p, odo: {ds: ps == null ? 0 : s - ps, th: ps == null ? 0 : curve*(s - ps), dx: 0}, lines: L}); ps = s; }
  const r = await W.ask({type: 'improve', old: [], key: 'car', oncoming: 0}); return {r, at, curve};
}
const curbs = ({r, curve}) => (r.lines || []).filter(L => L.curb).map(L => { const S = []; for (let i=0;i<L.pts.length/2;i++){ const e = L.pts[i*2], n = L.pts[i*2+1]; if (!Number.isFinite(e)) throw new Error('points not understood'); const s = curve ? Math.atan2(n*curve, 1 - e*curve)/curve : n, x = curve ? 1/curve - Math.hypot(1/curve - e, n) : e; S.push([s, x]); } return {s0: Math.min(...S.map(p => p[0])), s1: Math.max(...S.map(p => p[0])), off: Math.max(...S.map(p => Math.abs(p[1] - 9)))}; }).sort((a, b) => a.s0 - b.s0);
const show = C => C.map(c => `${c.s0.toFixed(0)}–${c.s1.toFixed(0)} m (${(c.off*100).toFixed(0)} cm off)`).join(', ') || 'none';
(async () => { let bad = 0; const ok = (name, good, C) => { good = good && C.every(c => Number.isFinite(c.off) && c.off < 0.5 && c.s1 > c.s0); console.log(`${good ? 'ok  ' : 'FAIL'} ${name}: ${show(C)}`); if (!good) bad++; };
  let C = curbs(await drive({right: [[10, 100], [130, 300]]})); ok('straight, 30 m out of view: one curb', C.length === 1 && C[0].off < 0.3, C);
  C = curbs(await drive({right: [[10, 180], [194, 300]], open: [[181, 193]]})); ok('a side street stays open', C.length === 2 && C[0].s1 < 184 && C[1].s0 > 190, C);
  C = curbs(await drive({right: [[10, 100], [130, 300]], curve: 1/250, wob: true})); ok('in a bend, 30 m out of view: one curb', C.length === 1 && C[0].off < 0.5, C);
  C = curbs(await drive({right: [[10, 100], [160, 300]], open: [[125, 136]], curve: 1/250})); ok('a side street inside the part not seen', C.length === 2, C);
  C = curbs(await drive({right: [[10, 60], [190, 300]]})); ok('130 m out of view: left open', C.length === 2, C);
  console.log(bad ? `${bad} failed` : 'map edges: all passed'); process.exit(bad ? 1 : 0); })().catch(e => { console.error(e); process.exit(1); });

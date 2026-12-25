// The road's height: level from edge to edge, smooth along its length, the same whether it is built up while driving or all at once.  node tests/road_surface.js
const fs = require('fs'), path = require('path'), vm = require('vm'); let bad = 0; const ok = (c, t) => { console.log((c ? 'ok   ' : 'FAIL ') + t); if (!c) bad++; };
const box = {console, Math, Map, Set, Date, Float32Array, Uint8Array, performance: {now: () => 0}, setTimeout: () => 0, clearTimeout: () => 0, Image: class { set src(v){ setImmediate(() => this.onerror && this.onerror()); } }, document: {createElement: () => ({getContext: () => ({})})}, indexedDB: {}, localStorage: {getItem: () => null, setItem: () => 0}}; box.window = box; box.self = box;
vm.createContext(box); vm.runInContext(fs.readFileSync(path.join(__dirname, '../world.js'), 'utf8'), box); const W = box.World;
let seed = 7; const rnd = () => (seed = seed*16807 % 2147483647)/2147483647 - 0.5;
// a hilly road in an S bend; heights from the phone with a slow drift and noise
const R = 180, at = s => { const k = s < 300 ? 1/R : -1/R, h = s < 300 ? s/R : 600/R - s/R; let e = 0, n = 0; for (let x=0;x<s;x+=1){ const hh = x < 300 ? x/R : 600/R - x/R; e += Math.sin(hh); n += Math.cos(hh); } return [e, n, h]; }, hill = s => 1800 + 6*Math.sin(s/60) + 0.02*s;
W.origin = {lat: 39.5, lon: -104.9}; const S = []; for (let s=0;s<600;s+=1.3) S.push([s, ...at(s)]);
for (const [s, e, n] of S) W.addPath(e, n, hill(s) + rnd()*0.8);
const live = S.filter((_, i) => i % 12 === 0 && i < S.length - 40).map(([s, e, n, h]) => [s, e, n, h, W.elev(e, n, true)]);
let across = 0, along = 0, last = null, off = []; for (const [s, e, n, h, z] of live){ for (const x of [-20, -12, -5, 5, 12, 20]){ const d = Math.abs(W.elev(e + Math.cos(h)*x, n - Math.sin(h)*x, true) - z); if (s > 20) across = Math.max(across, d); } off.push(Math.abs(z - hill(s))); if (last) along = Math.max(along, Math.abs((z - last[4])/(s - last[0]))); last = [s, e, n, h, z]; }
off.sort((a, b) => a - b); ok(across < 0.45, `level across: at most ${(across*100).toFixed(0)} cm from middle to 20 m aside, in a 180 m bend on a 10% hill`); ok(along < 0.2, `no steps: steepest ${(along*100).toFixed(0)}% on a hill of 12%`); ok(off[off.length>>1] < 0.6, `follows the hill: ${off[off.length>>1].toFixed(2)} m off half the time, ${off[off.length-1].toFixed(2)} m at most`);
W.prepElevation(); let d = 0; for (const [s, e, n, h, z] of live) d = Math.max(d, Math.abs(W.elev(e, n, true) - z)); ok(d < 0.6, `built while driving or all at once: at most ${(d*100).toFixed(0)} cm different`);
// lines laid beside each other must keep the same height as the asphalt between them: straight across, the middle is the mean of both sides
let mid = 0; for (const [s, e, n, h] of live){ if (s < 20) continue; const z = x => W.elev(e + Math.cos(h)*x, n - Math.sin(h)*x, true), l = z(-9), r = z(9); for (const x of [-6, -3, 0, 3, 6]) mid = Math.max(mid, Math.abs(z(x) - (l + (r - l)*(x + 9)/18))); } ok(mid < 0.09, `asphalt and lines agree within ${(mid*100).toFixed(1)} cm`);
const far = W.elev(at(300)[0] + 300, at(300)[1], true); ok(Number.isFinite(far), 'far from the road: a plain number'); W.path = []; ok(Number.isFinite(W.elev(0, 0, true)), 'an empty map: a plain number');
console.log(bad ? bad + ' FAILED' : 'road surface: all passed'); process.exit(bad ? 1 : 0);

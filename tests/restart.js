// Start is pressed again (somewhere else), or a video is chosen, before the last drive is cleaned up: the new drive has to wait, and nothing may be drawn twice, get lost or land in the wrong map.
// The real postproc.js, postproc-worker.js and world.js together.   node tests/restart.js
const fs = require('fs'), path = require('path'), makeWorker = require('./worker.js'), {drive, paint, straight, side} = require('./twice.js'), {makeIDB, page, marks} = require('./page.js'), {say, done} = marks(), sleep = ms => new Promise(r => setTimeout(r, ms));
const len = (W, near) => { let m = 0; for (const L of W.lines) for (let i=2;i<L.pts.length;i+=2) if (near(L.pts[i], L.pts[i+1])) m += Math.hypot(L.pts[i]-L.pts[i-2], L.pts[i+1]-L.pts[i-1]); return Math.round(m); };
const el = () => ({style: {}, appendChild(){}, querySelector: () => el(), set innerHTML(v){}, dataset: {}});
async function run(name, how, wait, signs){
  const box = page(makeIDB()), W = box.World; W.key = 'walk'; await W.load(); W.origin = {lat: 39.5, lon: -104.9}; let w = null, rush = false;
  class Worker { constructor(){ w = this; this.k = makeWorker(); this.k.ctx.postMessage = m => { const c = structuredClone(m); this.k.out.push(c); setTimeout(() => this.onmessage && this.onmessage({data: c}), m.type === 'reply' ? 400 : 0); }; } postMessage(m){ this.k.ctx.onmessage({data: structuredClone(m)}); } }   // (a long drive takes a while to clean up)
  const SignWatch = {hurry(){ rush = true; }, async finish(){ rush = false; const t0 = performance.now(); while (!rush && performance.now() - t0 < signs) await sleep(20); }};
  const names = {window: box, self: box, World: W, Vision: {}, Worker, SignWatch, document: {readyState: 'complete', getElementById: () => null, createElement: el, body: el(), addEventListener(){}}, setTimeout, clearTimeout, performance, addEventListener(){}, structuredClone, IX: undefined};
  new Function(...Object.keys(names), fs.readFileSync(path.join(__dirname, '../postproc.js'), 'utf8'))(...Object.values(names)); const P = box.Post;
  const go = async (truth, way, t0) => { P.begin('live', {e: way[0][0], n: way[0][1]}, way[0][2], 0); const k = w.k; await drive({send: async m => { if (m.type === 'reset') return; k.time.ms = 1e6 + m.t*1000; await k.send(m); await sleep(0); }, ask: async () => null}, truth, way, {t0}); await sleep(30); P.stats.sent = 9; };
  const X = straight(0, 0, 0, 700), Y = straight(3000, 0, 0, 700), onX = e => Math.abs(e) < 50, onY = e => Math.abs(e - 3000) < 50, tX = paint([{P: X}]), tY = paint([{P: Y}]);
  await go(tX, side(X, 1.8), 0); const live = len(W, onX), t0 = performance.now(); P.end(); if (wait) await sleep(wait);
  let took = 0; if (how !== 'rest'){ if (P.busy()) await P.settle(); took = performance.now() - t0 - wait; } else { while (P.busy()) await sleep(30); }
  if (how === 'video'){ await W.save(); W.key = 'video'; await W.load(); await sleep(600); const v = len(W, () => true); await W.save(); W.key = 'walk'; await W.load(); const x = len(W, onX), ids = W.lines.some(L => /^L/.test(L.id)); return say(name, !v && ids && Math.abs(x/live - 1) < 0.1, `${v} m of lines in the video's map, ${x} m of ${live} m in the live one${ids ? ', cleaned up' : ', NOT cleaned up'}, waited ${took.toFixed(0)} ms`); }
  await go(tY, side(Y, 1.8), 1000); P.end(); while (P.busy()) await sleep(30); const x = len(W, onX), y = len(W, onY);
  say(name, Math.abs(x/live - 1) < 0.1 && Math.abs(y/live - 1) < 0.1 && took < 3000, `first street ${x} m of lines (${live} m while driving), second ${y} m, waited ${took.toFixed(0)} ms`); }
console.warn = () => {};
(async () => { await run('start after the clean-up', 'rest', 0, 100); await run('start at once', 'start', 0, 60000); await run('start while the sign photos are read', 'start', 900, 60000); await run('start while the lines are joined', 'start', 420, 0); await run('a video is chosen at once', 'video', 0, 60000); await run('a video is chosen while the lines are joined', 'video', 420, 0); done(); })();

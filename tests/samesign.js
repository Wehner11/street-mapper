// Two finds, one sign? Looks from before the aim of the phone is known land a few metres off and can leave a second find of the same sign (world.js: consolidate). And what really stands side by side stays apart.   node tests/samesign.js
const fs = require('fs'), path = require('path'), R = path.join(__dirname, '..'); let bad = 0; const ok = (c, m) => { console.log((c ? 'ok    ' : 'FAIL  ') + m); if (!c) bad++; };
const J = JSON.parse(fs.readFileSync(R + '/signs/index.json')), N = JSON.parse(fs.readFileSync(R + '/models/sl/match1.json')), {makeIDB, page} = require('./page.js'), TH = require('../things.js');
(async () => {
  const P = page(makeIDB()), W = P.World; global.fetch = async u => ({ok: true, json: async () => /index/.test(u) ? J : N}); const L = P.SIGNLIB || global.SIGNLIB || require('../signlib.js'); global.SIGNLIB = L; L.index = J; L.ready = true; L.teach(N);
  const n = N.names.length, look = o => { const f = new Float32Array(n + 4 + N.mirror.length).fill(0.1); for (const k in o) f[N.names.indexOf(k)] = o[k]; return f; };
  // the car drives 60 m towards things that stand 40 m ahead of the place where it began. things: {x, s, up, w, o, fit, from, to: at which looks it is boxed}
  let place = 0; const run = things => { place += 400; for (let i=0;i<11;i++){ const c = {e: 0, n: place + i*3, ch: 1.4}, list = things.filter(k => i >= (k.from||0) && i <= (k.to ?? 99)).map(k => { const f = k.s - i*3, r = Math.hypot(k.x, f), px = k.w*1478/r; return {o: k.o, hd: Math.PI, px, cat: k.o === 'sign' ? 'regulatory' : null, label: k.o === 'sign' ? 'Sign' : 'Traffic light', look: TH.look({...c, az: Math.atan2(k.x, f), te: (k.up - 1.4)/r, aw: k.w/r, px}), fit: k.fit && look(k.fit), q: 9, ev: 1}; }); if (list.length) W.sightAll(list, 's' + place + ':' + i, c); }
    W.consolidate(true); return W.objs.filter(o => o.n > place - 50 && o.n < place + 200); };
  const say = q => q.map(o => `"${o.label}" ${o.e.toFixed(1)} m right, ${(o.n - place).toFixed(1)} m on, ${o.hits.toFixed(0)} looks`).join(' | ') || 'nothing', S45 = {'R02-01_45': 0.8}, NP = {'R07-01': 0.8};
  let q = run([{x: 6, s: 45, up: 2.4, w: 0.61, o: 'sign', fit: S45, from: 3}, {x: 7.8, s: 47, up: 2.4, w: 0.61, o: 'sign', fit: S45, to: 4}]); ok(q.length === 1 && q[0].label === 'Speed limit 45', `one sign, its first looks 2.7 m off, both boxed in two photos: ${say(q)}`);
  q = run([{x: 1.2, s: 45, up: 5.6, w: 1.05, o: 'tlight'}, {x: 3.8, s: 45, up: 5.6, w: 1.05, o: 'tlight'}]); ok(q.length === 2, `two signal heads 2.6 m apart on one arm: ${say(q)}`);
  q = run([{x: 6, s: 45, up: 3.0, w: 0.61, o: 'sign', fit: S45}, {x: 6, s: 45, up: 2.0, w: 0.4, o: 'sign', fit: NP}]); ok(q.length === 2, `two different signs on one post: ${say(q)}`);
  q = run([{x: -3.4, s: 45, up: 2.4, w: 0.76, o: 'sign', fit: {'R05-01': 0.8}}, {x: 3.4, s: 45, up: 2.4, w: 0.76, o: 'sign', fit: {'R05-01': 0.8}}]); ok(q.length === 2, `the same sign on both sides of a ramp, 6.8 m apart: ${say(q)}`);
  console.log(bad ? bad + ' FAILED' : 'same sign: all passed'); process.exit(bad ? 1 : 0);
})();

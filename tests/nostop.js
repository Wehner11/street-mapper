// The finder of cars and people calls every red sign a stop sign. The sign matcher and the words read can say no (world.js, signlib.js).   node tests/nostop.js
const fs = require('fs'), path = require('path'), R = path.join(__dirname, '..'); let bad = 0; const ok = (c, m) => { console.log((c ? 'ok    ' : 'FAIL  ') + m); if (!c) bad++; };
const J = JSON.parse(fs.readFileSync(R + '/signs/index.json')), N = JSON.parse(fs.readFileSync(R + '/models/sl/match1.json')), {makeIDB, page} = require('./page.js'), TH = require('../things.js');
(async () => {
  const P = page(makeIDB()), W = P.World; global.fetch = async u => ({ok: true, json: async () => /index/.test(u) ? J : N}); const L = P.SIGNLIB || global.SIGNLIB || require('../signlib.js'); global.SIGNLIB = L; L.index = J; L.ready = true; L.teach(N);
  const n = N.names.length, look = o => { const f = new Float32Array(n + 4 + N.mirror.length).fill(0.1); for (const k in o) f[N.names.indexOf(k)] = o[k]; return f; };
  // the car drives up to a sign 40 m ahead, 4 m to the right; at every look the sign finder (with its likeness) or the car finder sees it
  let place = 0; const run = list => { place += 300; let ob = null; list.forEach(([o, fit, said], i) => { const c = {e: 0, n: place + i*3, ch: 1.4}, d = 40 - i*3, az = Math.atan2(4, d), r = Math.hypot(4, d), px = 0.76*1478/r;
    const l = {o, hd: Math.PI, px, cat: 'regulatory', label: o === 'stop' ? 'Stop' : 'Sign', look: TH.look({...c, az, te: (2.4 - 1.4)/r, aw: 0.76/r, px}), fit: fit && look(fit), q: 9}; ob = W.sightAll([l], 's' + place + ':' + i, c)[0] || ob; if (said) ob.said = said; }); return ob; };
  const no = {'R07-09A': 0.45, 'R01-01': -0.03}, yes = {'R01-01': 0.8}, none = null;
  let q = run([['sign', no], ['stop', none], ['sign', no], ['stop', none], ['stop', none], ['sign', no], ['stop', none]]); ok(q.o === 'sign' && q.mutcd !== 'R1-1' && q.label !== 'Stop', `a red no-parking sign the car finder calls a stop sign: ${q.o}, "${q.label}"`);
  q = run([['stop', none], ['stop', none], ['stop', none]]); ok(q.o === 'stop' && q.label === 'Stop', `nobody looked closer: ${q.o}`);
  q = run([['stop', none], ['stop', none], ['stop', none], ['sign', no], ['sign', no]]); ok(q.o === 'sign' && q.label !== 'Stop', `called a stop sign first, then looked at closely: ${q.o}, "${q.label}"`);
  q = run([['sign', none], ['stop', none], ['stop', none]]); ok(q.o === 'stop' && q.label === 'Stop', `a sign that is called a stop sign twice, no other word on it: ${q.o}`);
  q = run([['sign', {'R01-01': 0.4, 'R05-01': 0.42}], ['stop', none], ['stop', none]]); ok(q.o === 'stop', `small and dim, but it could be one: ${q.o}`);
  q = run([['sign', yes], ['sign', yes], ['stop', none]]); ok(q.o === 'stop' && q.lib === 'R01-01', `a real one: ${q.o}, ${q.lib}`);
  q = run([['sign', none, {code: 'R7-1', conf: 92, kind: 'regulatory', name: 'No parking'}], ['stop', none], ['stop', none], ['stop', none]]); ok(q.o === 'sign' && q.label !== 'Stop', `NO PARKING was read on it: ${q.o}, "${q.label}"`);
  console.log(bad ? bad + ' FAILED' : 'no stop: all passed'); process.exit(bad ? 1 : 0);
})();

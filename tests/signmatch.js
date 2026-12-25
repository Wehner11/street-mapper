// What a sign is, from many looks and from the words read on it (signlib.js, signread.js).   node tests/signmatch.js
const fs = require('fs'), path = require('path'), R = path.join(__dirname, '..'); let bad = 0; const ok = (c, m) => { console.log((c ? 'ok    ' : 'FAIL  ') + m); if (!c) bad++; };
const J = JSON.parse(fs.readFileSync(R + '/signs/index.json')), N = JSON.parse(fs.readFileSync(R + '/models/sl/match1.json'));
global.fetch = async u => ({ok: true, json: async () => /index/.test(u) ? J : N}); const L = require('../signlib.js');
(async () => {
  await L.learn(); const n = N.names.length, at = id => { const f = id.endsWith('~'), k = N.names.indexOf(id.replace('~', '')); if (k < 0) throw new Error(id); return f ? n + 4 + N.mirror.indexOf(k) : k; };
  ok(N.names.every(k => J[k]) && N.names.length === Object.keys(J).length, `every drawing the matcher knows is in the catalogue (${n})`);
  ok(Object.keys(J).every(k => fs.existsSync(`${R}/signs/${k}.png`)), 'and has its picture');
  // a look: likeness 0.2 to everything, more to the ones named
  let q = 7; const rnd = () => (q = (q*16807) % 2147483647)/2147483647, look = o => { const f = new Float32Array(n + 4 + N.mirror.length).map(() => 0.1 + 0.2*rnd()); f.fill(0.1, n, n + 4); for (const k in o) f[k === 'none' ? n : k === 'light' ? n+3 : at(k)] = o[k]; return f; };
  const sign = (looks, said) => { const ob = {o: 'sign', cat: 'regulatory', label: 'Sign', said}; if (said){ ob.mutcd = said.code; ob.label = said.name; } for (const [px, o] of looks) L.look(ob, look(o), px); return ob; };
  let ob = sign([[14, {'R02-01_35': 0.5, 'R02-01_25': 0.48}], [24, {'R02-01_35': 0.7, 'R02-01_25': 0.55}], [40, {'R02-01_35': 0.8, 'R02-01_25': 0.4}]]);
  ok(ob.lib === 'R02-01_35' && ob.mutcd === 'R2-1' && ob.label === 'Speed limit 35' && L.of(ob) === 'R02-01_35', `three looks at a speed limit: ${ob.label}, ${ob.lib}`);
  ob = sign([[16, {'R02-01_35': 0.68, 'R02-01_25': 0.67}], [18, {'R02-01_35': 0.66, 'R02-01_25': 0.67}]]); ok(!ob.lib && ob.label === 'Speed limit' && !L.of(ob), `the number is a blur: "${ob.label}", no drawing with a made-up number`);
  ob = sign([[16, {'R02-01_35': 0.68, 'R02-01_25': 0.67}], [18, {'R02-01_35': 0.66, 'R02-01_25': 0.67}]], {code: 'R2-1', value: 25, kind: 'regulatory', conf: 90, name: 'Speed limit 25'}); ok(ob.lib === 'R02-01_25' && ob.label === 'Speed limit 25', `clear words settle it: ${ob.label}`);
  ob = sign([[16, {'R02-01_35': 0.68, 'R02-01_25': 0.67}], [18, {'R02-01_35': 0.66, 'R02-01_25': 0.67}]], {code: 'R2-1', value: 25, kind: 'regulatory', conf: 75, name: 'Speed limit 25'}); ok(!ob.lib && ob.label === 'Speed limit', `blurred words do not: ${ob.label}`);
  ob = sign([[16, {'R02-01_35': 0.72, 'R02-01_25': 0.67}], [18, {'R02-01_35': 0.70, 'R02-01_25': 0.65}]], {code: 'R2-1', value: 35, kind: 'regulatory', conf: 75, name: 'Speed limit 35'}); ok(ob.lib === 'R02-01_35' && ob.label === 'Speed limit 35', `unless its looks lean the same way: ${ob.label}`);
  ob = sign([[30, {'W01-02~': 0.8, 'W01-02': 0.3}]]); ok(ob.lib === 'W01-02' && ob.flip === true && ob.label === 'Curve' && ob.cat === 'warning', `a curve the other way round: ${ob.lib}${ob.flip ? ' mirrored' : ''}`);
  ob = sign([[30, {'R06-01L': 0.7, 'R06-01': 0.3}]]); ok(ob.lib === 'R06-01L' && !ob.flip && ob.mutcd === 'R6-1' && ob.label === 'One Way', `one way to the left: ${ob.lib}`);
  ob = sign([[30, {'R01-01': 0.8}]]); ok(ob.o === 'stop' && ob.label === 'Stop' && ob.mutcd === 'R1-1', 'a stop sign becomes one');
  ob = sign([[30, {'D11-01BP': 0.66}]]); ok(!ob.lib && ob.label === 'Sign', 'a street name that looks a little like "BIKE ROUTE" stays a sign to be read');
  ob = sign([[30, {'R07-01': 0.5}]]); ok(!ob.lib, 'one poor look decides nothing'); ob = sign([[30, {'R07-01': 0.58}], [30, {'R07-01': 0.6}], [34, {'R07-01': 0.6}]]); ok(ob.lib === 'R07-01', 'three fair looks that agree do');
  ob = sign([[30, {'R07-01': 0.66, 'none': 0.7}]]); ok(!ob.lib, 'looks more like no sign at all');
  ob = sign([[30, {'R04-07': 0.66}]], {code: 'R10-11', value: null, kind: 'regulatory', conf: 92, name: 'No turn on red'}); ok(!ob.lib && ob.mutcd === 'R10-11', `clear words beat a likeness that is only fair: ${ob.label}`);
  ob = sign([[30, {'R04-07': 0.8}]], {code: 'business', value: null, kind: 'business', conf: 92, name: 'KEEPR 9GHT'}); ok(ob.lib === 'R04-07' && ob.cat === 'regulatory', 'letters that make no sense do not');
  ob = sign([[30, {'W12-02': 0.8}]]); ok(!ob.lib && !L.of(ob) && ob.mutcd === 'W12-2' && /Low Clearance/.test(ob.label), `low clearance: "${ob.label}" without a made-up height`);
  { const a = sign([[40, {'R02-01_45': 0.8}]]), was = {...a, fit: undefined, fitW: undefined}; L.look(was, look({'R02-01_35': 0.66}), 16); ok(was.lib === 'R02-01_45', 'a map from before: a worse look does not change what it is'); L.look(was, look({'R02-01_35': 0.85}), 60); ok(was.lib === 'R02-01_35', 'a better one does'); }
  // how real a find is: the finder's score and the likeness together
  const p = (s, o) => L.real(look(o), s, 25); ok(p(0.1, {'R02-01_35': 0.75}) > 0.3 && p(0.5, {'R02-01_35': 0.75}) > 0.9 && p(0.1, {}) < 0.1 && p(0.3, {none: 0.6}) < 0.35 && p(0.3, {none: 0.6}) < p(0.3, {}), `real? ${[p(0.1, {'R02-01_35': 0.75}), p(0.5, {'R02-01_35': 0.75}), p(0.1, {}), p(0.3, {none: 0.6})].map(v => v.toFixed(2)).join(' ')}`);
  console.log(bad ? bad + ' FAILED' : 'sign matching: all passed'); process.exit(bad ? 1 : 0);
})();

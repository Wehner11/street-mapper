// Writes models/check.json: what every model answers (on the processor) to the test picture in ai/worker.js.
// The phone compares its graphics chip's answers with these before trusting it. Run again when a model file, the test
// picture or a model's feed() changes:   node tools/make_checks.js
const { chromium } = require('playwright'); const http = require('http'), fs = require('fs'), path = require('path');
const ROOT = path.resolve(__dirname, '..'), T = {'.html':'text/html', '.js':'text/javascript', '.json':'application/json', '.wasm':'application/wasm', '.mjs':'text/javascript'};
const srv = http.createServer((q, r) => { const p = path.join(ROOT, decodeURIComponent(q.url.split('?')[0])); if (!p.startsWith(ROOT)){ r.writeHead(403); return r.end(); }
  fs.readFile(p, (e, d) => { if (e){ r.writeHead(404); return r.end(); } r.writeHead(200, {'content-type': T[path.extname(p)] || 'application/octet-stream'}); r.end(d); }); });
srv.listen(0, '127.0.0.1', async () => {
  const b = await chromium.launch(), p = await b.newPage(); await p.goto(`http://127.0.0.1:${srv.address().port}/tests/blank.html`);
  const out = await p.evaluate(async () => {
    const all = {}; for (const kind of ['ego', 'seg', 'cars', 'signs', 'lane']){
      const w = new Worker('/ai/worker.js'); w.postMessage({setup: {base: location.origin + '/', ver: 'check', tag: '', gpu: false}});
      const ask = m => new Promise((ok, no) => { w.onmessage = e => { const r = e.data.m; if (r.type === 'progress') return; r.type === 'error' ? no(new Error(kind + ': ' + r.message)) : ok(r); }; w.postMessage({kind, m}); });
      await ask({type: 'init', check: true}); const r = await ask({type: 'fingerprint', id: 1}); all[r.key] = r.f; w.terminate(); }
    return all; });
  fs.writeFileSync(path.join(ROOT, 'models/check.json'), JSON.stringify(out));
  for (const [k, f] of Object.entries(out)) console.log(k, f.length, 'numbers, largest', Math.max(...f.map(Math.abs)).toFixed(3));
  await b.close(); srv.close();
});

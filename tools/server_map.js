// Server post-processing: runs a drive pack (the drive video + its .json of GPS and sensors) through the app
// itself, headless, with every model on and every frame looked at (no live time limit), then "Improve map",
// and writes a map backup the phone loads with Settings > Load backup. Also lists the signs to look up.
//
//   node tools/server_map.js <video> <pack.json> <outDir> [stepSeconds=0.1]
//
// Needs Playwright with Chromium. Serves this folder itself on a free local port.
const { chromium } = require('playwright');
const fs = require('fs'), path = require('path'), http = require('http');
const [,, vid, pack, out, stepArg] = process.argv;
if (!vid || !pack || !out){ console.log('usage: node tools/server_map.js <video> <pack.json> <outDir> [stepSeconds]'); process.exit(1); }
const ROOT = path.resolve(__dirname, '..'), STEP = +(stepArg || 0.1);
const TYPES = {'.html':'text/html', '.js':'text/javascript', '.json':'application/json', '.css':'text/css', '.wasm':'application/wasm', '.onnx':'application/octet-stream', '.mjs':'text/javascript', '.png':'image/png', '.svg':'image/svg+xml'};
const srv = http.createServer((q, r) => { const p = path.join(ROOT, decodeURIComponent(q.url.split('?')[0])); if (!p.startsWith(ROOT)){ r.writeHead(403); return r.end(); }
  fs.readFile(p, (e, d) => { if (e){ r.writeHead(404); return r.end(); } r.writeHead(200, {'content-type': TYPES[path.extname(p)] || 'application/octet-stream'}); r.end(d); }); });
srv.listen(0, '127.0.0.1', async () => {
  const port = srv.address().port; fs.mkdirSync(out, {recursive: true});
  const meta = JSON.parse(fs.readFileSync(pack, 'utf8')).meta || {};
  const b = await chromium.launch({args: ['--enable-unsafe-swiftshader', '--autoplay-policy=no-user-gesture-required']});
  const p = await (await b.newContext({viewport: {width: 1100, height: 760}})).newPage(), errs = [];
  p.on('pageerror', e => errs.push(e.message));
  const settings = Object.assign({mode: meta.mode || 'car', showLeg: false, showSeg: false}, meta.settings || {}, {mode: meta.mode || 'car'});
  await p.addInitScript(s => { localStorage.clear(); localStorage.setItem('sm-settings', s); }, JSON.stringify(settings));
  await p.goto(`http://127.0.0.1:${port}/index.html?full`);
  await p.waitForFunction(() => !document.getElementById('go').disabled, null, {timeout: 300000});
  // every model: wait for the lane, sign and openpilot models too
  await p.waitForFunction(() => Vision.allLoaded, null, {timeout: 900000}).catch(() => console.log('some models did not load; going on'));
  await p.evaluate(() => { if (window.Post) Post.auto = false; });
  await p.setInputFiles('#file', [vid, pack]);
  await p.waitForFunction(() => App.S.running, null, {timeout: 60000});
  await p.evaluate(s => { App.S.vstep = s; }, STEP);
  const t0 = Date.now(); let last = -1;
  for (;;){ await p.waitForTimeout(5000);
    const st = await p.evaluate(() => ({run: App.S.running, t: document.querySelector('video')?.currentTime || 0, d: document.querySelector('video')?.duration || 0}));
    if (Math.floor(st.t/30) !== last){ last = Math.floor(st.t/30); console.log(`video ${st.t.toFixed(0)} / ${st.d.toFixed(0)} s, ${((Date.now()-t0)/60000).toFixed(1)} min`); }
    if (!st.run) break; }
  const sum = await p.evaluate(async () => { const r = window.Post ? await Post.improve() : null; await World.save();
    return {improve: r, backup: World.serialize(), signs: World.real().filter(o => o.o === 'sign' && o.img && !o.mutcd && o.label !== 'Not a sign').map(o => ({id: o.id, e: o.e, n: o.n, label: o.label || null, text: o.text || null, img: o.img})),
      counts: Object.fromEntries(Object.keys(World.OBJ).map(k => [k, World.real().filter(o => o.o === k).length]).filter(([, n]) => n)), lines: World.lines.length}; });
  fs.writeFileSync(path.join(out, 'map-backup.json'), JSON.stringify(sum.backup));
  fs.writeFileSync(path.join(out, 'signs-to-look-up.json'), JSON.stringify(sum.signs));
  await p.evaluate(() => document.getElementById('tabMap').click());
  await p.evaluate(() => { const P = World.path; let e0=1e9,e1=-1e9,n0=1e9,n1=-1e9; for (const q of P){ e0=Math.min(e0,q[0]); e1=Math.max(e1,q[0]); n0=Math.min(n0,q[1]); n1=Math.max(n1,q[1]); }
    Map3D.view((e0+e1)/2, (n0+n1)/2, Math.max(60, Math.max(e1-e0, n1-n0)*1.0), 0.02); });
  await p.waitForTimeout(6000); await p.screenshot({path: path.join(out, 'map-top.png')});
  console.log(JSON.stringify({minutes: +((Date.now()-t0)/60000).toFixed(1), lines: sum.lines, objects: sum.counts, signs_to_look_up: sum.signs.length, improve: sum.improve && {lines: sum.improve.lines, added: sum.improve.added, mirrored: sum.improve.mirrored}, errors: errs.slice(0, 5)}));
  await b.close(); srv.close();
});

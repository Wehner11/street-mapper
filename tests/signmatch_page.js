// The sign matcher inside the page: official drawings, drawn small on a grey street, have to come back as themselves, arrows the right way round.
//   PORT=8768 node tests/signmatch_page.js
const {chromium} = require('playwright'); const PORT = process.env.PORT || 8768;
(async () => {
  const b = await chromium.launch(), p = await b.newPage(); const errs = []; p.on('pageerror', e => errs.push(String(e))); p.on('console', m => { if (m.type() === 'error') errs.push(m.text()); });
  await p.goto(`http://localhost:${PORT}/index.html?cpu`); await p.waitForFunction(() => typeof Engine !== 'undefined' && Engine.ready('match') && SIGNLIB.names, null, {timeout: 120000});
  const r = await p.evaluate(async () => {
    const T = [['R02-01_35', 0], ['R02-01_45', 0], ['R01-01', 0], ['R01-02', 0], ['W01-02', 0], ['W01-02', 1], ['W04-01', 0], ['W04-01', 1], ['W03-03', 0], ['R06-01', 0], ['R06-01L', 0], ['R03-05', 0], ['R03-05L', 0], ['R07-01', 0], ['W14-01', 0], ['W11-02', 0], ['R05-01', 0], ['W01-08', 1]], out = [];
    const c = document.createElement('canvas'); c.width = 1080; c.height = 1920; const g = c.getContext('2d');
    for (const px of [16, 26, 44]){ g.fillStyle = '#7f8c93'; g.fillRect(0, 0, 1080, 1920); const D = [];
      for (let i=0;i<T.length;i++){ const [id, flip] = T[i], im = new Image(); im.src = SIGNLIB.file(id); await im.decode(); const k = px/Math.max(im.width, im.height), w = im.width*k, h = im.height*k, x = 60 + (i % 9)*110, y = 700 + (i/9|0)*120; g.save(); g.imageSmoothingQuality = 'high'; if (flip){ g.translate(2*x + w, 0); g.scale(-1, 1); } g.drawImage(im, x, y, w, h); g.restore(); D.push({o: 'sign', s: 0.5, x, y, w, h, want: id + (flip ? '~' : '')}); }
      const t0 = performance.now(); await Vision.matchSigns(c, D); const ms = performance.now() - t0;
      out.push([px, Math.round(ms), D.map(d => { const q = SIGNLIB.best(d.fit); return [d.want, q.id + (q.flip ? '~' : ''), +q.a.toFixed(2), +q.lead.toFixed(2), +d.p.toFixed(2), SIGNLIB.sure(q)]; })]); }
    return out; });
  let bad = 0, n = 0; for (const [px, ms, L] of r){ console.log(px + ' px, ' + ms + ' ms: ' + L.map(q => q[0] === q[1] ? 'ok' : `${q[0]} -> ${q[1]}`).join(', ')); console.log('   likeness ' + L.map(q => q[2]).join(' ') + ' | real ' + L.map(q => q[4]).join(' ') + ' | sure ' + L.filter(q => q[5]).length); if (px > 20) for (const q of L){ n++; if (q[0] !== q[1]) bad++; } }
  console.log(errs.length ? 'page errors: ' + errs.join(' | ').slice(0, 400) : 'no page errors'); console.log(bad > 1 || errs.length ? 'FAILED: ' + bad + ' of ' + n + ' wrong' : 'all passed'); await b.close(); process.exit(bad > 1 || errs.length ? 1 : 0);
})();

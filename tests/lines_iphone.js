// Double yellow, dashed and solid lines at iPhone size: paints a road through the app's own camera math, then runs the
// app's own line finder on that picture while driving over it. Needs the site served locally.
//   node tests/lines_iphone.js [port]
const { chromium } = require('playwright');
(async () => {
  const b = await chromium.launch(), p = await b.newPage(); let fail = 0;
  await p.goto('http://localhost:' + (process.argv[2]||8768) + '/index.html'); await p.waitForFunction(() => window.Vision && Vision.fitLanes);
  for (const night of [false, true]) for (const kind of ['solid', 'dashed-right', 'dashed-left', 'single']){
    const r = await p.evaluate(({night, kind}) => { const V = Vision, D = Math.PI/180, cam = {vw:1080, vh:1920, f:1478, k1:0}, pose = {h:1.25, pitch:8*D, roll:0, yaw:0};
      const c = document.createElement('canvas'); c.width = 1080; c.height = 1920; const g = c.getContext('2d'); V.resetLanes(); V.resetGlare(); V.night.on = night; V.vpU = 540; V.motion = null;
      // a stand-in lane model that marks every line unbroken, gaps included
      const crop = {x:0, y:560, w:1080, h:608}, maps = new Uint8Array(3*12800); [[-1.75,0],[1.75,1],[5.3,2]].forEach(([r, m]) => { for (let f=4; f<45; f*=1.004){ const q = V.project(f, r, cam, pose); if (!q) continue;
        const x = Math.floor((q.u-crop.x)/crop.w*160), y = Math.floor((q.v-crop.y)/crop.h*80); if (x>=0&&y>=0&&x<160&&y<80) maps[m*12800+y*160+x] = 230; } });
      let out; for (let k=0;k<24;k++){ V.egoAI = {maps, crop, t: performance.now(), vt: null, ms: 1}; const s = k*1.5; g.fillStyle = night ? '#14141a' : '#6b6d70'; g.fillRect(0, 0, 1080, 1920);
        const bar = (r, w, col, on) => { g.fillStyle = col; for (let f=3; f<45; f+=0.25){ if (!on(f + s)) continue; const q = [[f,r-w/2],[f,r+w/2],[f+0.27,r+w/2],[f+0.27,r-w/2]].map(([a,b]) => V.project(a, b, cam, pose)); if (q.some(x => !x)) continue; g.beginPath(); q.forEach((x,i) => i ? g.lineTo(x.u, x.v) : g.moveTo(x.u, x.v)); g.fill(); } };
        const dash = x => ((x % 12.2) + 12.2) % 12.2 < 3.05, all = () => true, Y = night ? '#8a7220' : '#d9b02c', Wt = night ? '#b9b9b9' : '#ececec';
        if (kind === 'single') bar(-1.75, 0.1, Y, all); else { bar(-1.86, 0.1, Y, kind === 'dashed-left' ? dash : all); bar(-1.64, 0.1, Y, kind === 'dashed-right' ? dash : all); }
        bar(1.75, 0.1, Wt, dash); bar(5.3, 0.12, Wt, all);
        out = V.fitLanes(V.lanes(c, null, cam, pose, night ? 28 : 36), 1000 + k*100, cam, pose); }
      return out.map(L => ({a:+L.a.toFixed(2), far:+(L.a + L.b*15 + L.c*225).toFixed(2), y:!!L.yellow, dbl:L.dbl ? L.dblKind : 'single', dashed:!!L.dashed})); }, {night, kind});
    const at = x => r.find(L => Math.abs(L.a - x) < 0.35), y = at(-1.75), m = at(1.75), e = at(5.3);
    const good = y && y.y && y.dbl === kind && m && m.dashed && !m.y && e && !e.dashed && [[y,-1.75],[m,1.75],[e,5.3]].every(([L, x]) => Math.abs(L.far - x) < 0.2); if (!good) fail++;
    console.log(good ? 'ok  ' : 'FAIL', night ? 'night' : 'day', 'yellow', kind, good ? '' : JSON.stringify(r)); }
  console.log(fail ? fail + ' failed' : 'lines at iPhone size: all passed'); await b.close(); process.exit(fail ? 1 : 0);
})();

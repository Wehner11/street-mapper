// The map on the phone must never get lost: the page is hidden while it is still being read, the storage does not answer, it is full, two unfinished drives left lines with the same names.
//   node tests/saving.js
const {makeIDB, page, marks} = require('./page.js'), {say, done} = marks(), sleep = ms => new Promise(r => setTimeout(r, ms)); console.warn = () => {};
const line = (id, e, a, b) => { const pts = []; for (let s=a;s<=b;s++) pts.push(e, s); const n = pts.length/2; return {id, pts, paint: Array(n).fill(1), inf: Array(n).fill(0), ev: 9, yellow: false, dashed: false}; };
const stretch = (W, a, b, name) => { for (let s=a;s<b;s+=2) W.addPath(1.8, s, 1600 + s/100, 2); for (let s=a;s<b;s+=0.5) for (let x=-8;x<8;x+=0.5) W.cells.put(Math.round(x*2), Math.round(s*2), Math.abs(x) < 7 ? 0 : 1); W.setLiveLines([], [], [line(name, 0, a, b), line(name + 'w', 3.6, a, b)]); };
const what = W => `${W.cells.size} squares, ${W.lines.length} lines, ${W.path.length} points of the way`, sum = W => [W.cells.size, W.lines.length, W.path.length].join();
const parts = idb => [...(idb.disk.get('street-mapper') || new Map()).keys()].filter(k => String(k).startsWith('part:')).length, copy = disk => new Map([...disk].map(([k, v]) => [k, new Map(v)]));
const open = async (disk, opt = {}) => { const idb = makeIDB({...opt, disk: copy(disk)}), W = page(idb).World; W.key = 'walk'; return {idb, W}; };
(async () => {
  const idb0 = makeIDB(), A = page(idb0).World; A.key = 'walk'; await A.load(); A.origin = {lat: 39.5, lon: -104.9}; A.freezeLines(); for (let k=0;k<6;k++){ stretch(A, k*500, k*500 + 500, 'a' + k); await A.save(); } const want = sum(A), n0 = parts(idb0);
  { const {W} = await open(idb0.disk); await W.load(); say('a saved map opens again', sum(W) === want, what(W)); }

  // the page is hidden (that saves) at any moment while the map is being read
  let lost = 0, tries = 0; for (const wait of [0, 1, 2, 3, 5, 8, 12, 20]){ const {idb, W} = await open(idb0.disk, {lat: w => w === 'all' ? 12 : 3}); const L = W.load(); await sleep(wait); W.save(); await L; await W.save(); await sleep(30); tries++; const again = page(idb).World; again.key = 'walk'; await again.load(); if (sum(W) !== want || sum(again) !== want || parts(idb) < n0) lost++; }
  say('hidden while the map is being read: nothing lost', !lost, `${tries - lost} of ${tries} times`);

  // the storage does not answer at first / not at all
  { let k = 3; const {W} = await open(idb0.disk, {fail: w => w !== 'put' && w !== 'delete' && k-- > 0}); await W.load(); say('the storage fails three times, then answers', sum(W) === want && !W.unread, what(W)); }
  { let bad = true; const {idb, W} = await open(idb0.disk, {fail: () => bad}); const ok = await W.load(), told = W.unread === 'walk'; bad = false; const saved = await W.save(); W.freezeLines(); stretch(W, 0, 100, 'z'); await W.save(); const kept = parts(idb) === n0; await W.load();
    say('a map that cannot be read is not saved over', !ok && told && saved === false && kept, `${parts(idb)} of ${n0} parts there`); say('... and opens once the storage answers', sum(W) === want && !W.unread, what(W)); W.clear(); await sleep(60); say('... and can be cleared', parts(idb) === 0); }
  { const {idb, W} = await open(idb0.disk); const L = W.load(); await sleep(2); W.clear(); await L; await sleep(60); await W.save(); say('cleared while it is being read: it stays cleared', !W.cells.size && !W.path.length && parts(idb) === 0, what(W)); }

  // no room left
  { let full = false; const {idb, W} = await open(idb0.disk, {quota: () => full}); await W.load(); W.freezeLines(); full = true; stretch(W, 3000, 3500, 'q'); const ok = await W.save(); say('no room: save() says so, the old map stays', ok === false && /Quota/.test(W.saveError) && parts(idb) === n0, `${ok}, ${W.saveError}`); full = false; const ok2 = await W.save(), B = page(idb).World; B.key = 'walk'; await B.load(); say('... room again: everything is saved', ok2 === true && !W.saveError && sum(B) === sum(W), what(B)); }

  // names used twice in different streets: a later clean-up takes lines away by name
  { const {W} = await open(new Map()); await W.load(); W.origin = {lat: 39.5, lon: -104.9}; W.freezeLines(); W.setLiveLines([], [], [line('t1_c0', 0, 0, 300)]); W.freezeLines(); W.setLiveLines([], [], [line('t1_c0', 3000, 0, 300)]); W.freezeLines(); W.setImprovedLines([line('L1', 0, 0, 300)], ['t1_c0']);
    say('the same name in two streets: only the street driven again changes', W.lines.some(L => L.pts[0] === 3000) && W.lines.filter(L => L.pts[0] === 0).length === 1, W.lines.map(L => L.id).join(' ')); }

  // walking: the lines fitted anew every few seconds must not make each save write the whole map
  { const {idb, W} = await open(idb0.disk); await W.load(); W.setGridLines([line('g', 9, 0, 50)]); await W.save(); let puts = 0; idb.opt.quota = () => { puts++; return false; }; for (let k=0;k<3;k++){ W.setGridLines([line('g', 9, 0, 50 + k)]); await W.save(); } const B = page(idb).World; B.key = 'walk'; await B.load(); say('saving while walking writes only what is new', puts <= 6 && sum(B) === sum(W), `${puts} pieces written in 3 saves`); }
  done(); })();

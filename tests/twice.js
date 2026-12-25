// One drive that uses the same street twice (out and back, round the block twice), and a second drive over a street that is on the map already: after the clean-up every line must be there once, where it is.
//   node tests/twice.js [ROOT=folder with the worker to test]
const worker = require('./worker'); let bad = 0; const ok = (c, t) => { console.log((c ? 'ok   ' : 'FAIL ') + t); if (!c) bad++; };
let seed = 5; const rnd = () => { seed = (seed*1103515245 + 12345) & 0x7fffffff; return seed/0x7fffffff; }, gauss = () => Math.sqrt(-2*Math.log(rnd() + 1e-9))*Math.cos(2*Math.PI*rnd());
// a street is a middle line (points every metre with direction) and lines beside it: [metres to the right, what]
const LINES = [[0, 'yellow'], [3.6, 'white'], [-3.6, 'white'], [5.6, 'curb'], [-5.6, 'curb']];
const straight = (e, n, h, len) => Array.from({length: len + 1}, (_, i) => [e + Math.sin(h)*i, n + Math.cos(h)*i, h]);
const arc = (e, n, h, r, turn) => { const k = Math.max(2, Math.round(Math.abs(turn)*r)), out = []; for (let i=1;i<=k;i++){ const d = turn/k; h += d/2; e += Math.sin(h)*Math.abs(turn)*r/k; n += Math.cos(h)*Math.abs(turn)*r/k; h += d/2; out.push([e, n, h]); } return out; };
const side = (P, x) => P.map(p => [p[0] + Math.cos(p[2])*x, p[1] - Math.sin(p[2])*x, p[2]]);
// the streets' lines as dense points; a street's lines stop where another street crosses (gaps)
function paint(streets){ const out = []; for (const S of streets) for (const [x, what] of LINES){ let cur = []; for (const [i, p] of S.P.entries()){ if ((S.gaps || []).some(([a, b]) => i > a && i < b)){ if (cur.length > 3) out.push({what, p: cur}); cur = []; continue; } cur.push([p[0] + Math.cos(p[2])*x, p[1] - Math.sin(p[2])*x]); } if (cur.length > 3) out.push({what, p: cur}); } return out; }
async function drive(W, truth, way, {off = () => [0, 0], old = [], t0 = 0} = {}){
  let s = 0, id = 1; const ids = new Map(); let last = null, t = t0, hd0 = null; await W.send({type: 'reset', key: 'car', source: 'live'}); let turned = 0;
  for (let i=0;i<way.length;i++){ const p = way[i]; if (i){ s += Math.hypot(p[0]-way[i-1][0], p[1]-way[i-1][1]); t += 0.09; } const h = p[2], sn = Math.sin(h), cs = Math.cos(h), o = off(s); if (hd0 != null){ const d = Math.atan2(Math.sin(h-hd0), Math.cos(h-hd0)); turned = turned*0.9 + d; if (Math.abs(turned) > 0.35) ids.clear(); } hd0 = h;   // (in a sharp turn the tracker starts anew)
    const L = []; if (Math.abs(turned) < 0.2) truth.forEach((T, k) => { const f = []; for (const q of T.p){ const de = q[0]-p[0], dn = q[1]-p[1], F = de*sn + dn*cs, r = de*cs - dn*sn; if (F > 3 && F < 34 && Math.abs(r) < 9.5 + 0*F) f.push([F, r]); } if (f.length < 8) return; f.sort((a, b) => a[0] - b[0]); if (f[f.length-1][0] - f[0][0] < 8 || Math.abs(f[f.length-1][1] - f[0][1]) > 0.35*(f[f.length-1][0] - f[0][0])) return; if (rnd() < 0.1) return;
      // a parabola through them
      let S = [0, 0, 0, 0, 0], B = [0, 0, 0]; for (const [x, y] of f){ let q = 1; for (let j=0;j<5;j++){ S[j] += q; if (j < 3) B[j] += q*y; q *= x; } } const M = [[S[0], S[1], S[2], B[0]], [S[1], S[2], S[3], B[1]], [S[2], S[3], S[4], B[2]]]; for (let a=0;a<3;a++){ for (let b=a+1;b<3;b++){ const m = M[b][a]/M[a][a]; for (let c=a;c<4;c++) M[b][c] -= m*M[a][c]; } } const c = M[2][3]/M[2][2], b = (M[1][3] - M[1][2]*c)/M[1][1], a = (M[0][3] - M[0][1]*b - M[0][2]*c)/M[0][0];
      if (!ids.has(k)) ids.set(k, {id: (T.what === 'curb' ? 1e7 : 0) + id++, bias: (T.what === 'curb' ? 0.08 : 0.04)*gauss()}); const u = ids.get(k); L.push({id: u.id, a: a + u.bias + 0.02*gauss(), b, c, f0: f[0][0], f1: f[f.length-1][0], n: 20, now: 1, y: T.what === 'yellow' ? 1 : 0, d: 0, k: T.what === 'curb' ? 1 : 0}); });
    await W.send({type: 'frame', t, pose: {e: p[0] + o[0], n: p[1] + o[1], hd: h, s}, odo: {ds: last == null ? 0 : s - last, th: 0, dx: 0}, lines: L}); last = s; }
  return W.ask({type: 'improve', old, key: 'car', oncoming: []}); }
// how much of the true lines is on the map, how far off, and how often there is a second one beside it (0.12 to 1.6 m)
function grade(lines, truth){ const pts = []; lines.forEach((L, i) => { for (let j=0;j<L.pts.length;j+=2) pts.push([L.pts[j], L.pts[j+1], i, L.curb ? 'curb' : L.yellow ? 'yellow' : 'white']); }); const G = new Map(), key = (e, n) => Math.floor(e/4) + ',' + Math.floor(n/4); for (const p of pts){ const k = key(p[0], p[1]); if (!G.has(k)) G.set(k, []); G.get(k).push(p); }
  let n = 0, hit = 0, off = 0, twice = 0, wrong = 0; for (const T of truth) for (let i=2;i<T.p.length-2;i+=3){ const q = T.p[i], d = [T.p[i+1][0]-T.p[i-1][0], T.p[i+1][1]-T.p[i-1][1]], l = Math.hypot(...d); n++; const by = new Map(), a = Math.floor(q[0]/4), b = Math.floor(q[1]/4); for (let x=-1;x<=1;x++) for (let y=-1;y<=1;y++) for (const p of G.get((a+x) + ',' + (b+y)) || []){ const de = p[0]-q[0], dn = p[1]-q[1], al = (de*d[0] + dn*d[1])/l, ac = (de*d[1] - dn*d[0])/l; if (Math.abs(al) > 1.1 || Math.abs(ac) > 1.6) continue; if (!by.has(p[2]) || Math.abs(ac) < Math.abs(by.get(p[2])[0])) by.set(p[2], [ac, p[3]]); }
      const same = [...by.values()].filter(v => v[1] === T.what).sort((x, y) => Math.abs(x[0]) - Math.abs(y[0])); if (same.length && Math.abs(same[0][0]) < 0.5){ hit++; off += Math.abs(same[0][0]); } if (same.length > 1 && same.some(v => Math.abs(v[0] - same[0][0]) > 0.12)) twice++; }
  // lines where there is none
  const TG = new Map(); for (const T of truth) for (const p of T.p){ const k = key(p[0], p[1]); if (!TG.has(k)) TG.set(k, []); TG.get(k).push(p); } for (const p of pts){ const a = Math.floor(p[0]/4), b = Math.floor(p[1]/4); let m = 9; for (let x=-1;x<=1;x++) for (let y=-1;y<=1;y++) for (const q of TG.get((a+x) + ',' + (b+y)) || []) m = Math.min(m, Math.hypot(p[0]-q[0], p[1]-q[1])); if (m > 0.8) wrong++; }
  return {found: hit/n, off: off/Math.max(1, hit), twice: twice/n, wrong, lines: lines.length}; }
const say = (name, g, least = 0.85) => ok(g.found > least && g.off < 0.12 && g.twice < 0.02 && g.wrong < 25, `${name}: ${(g.found*100).toFixed(0)}% of the lines found, ${(g.off*100).toFixed(0)} cm off, ${(g.twice*100).toFixed(0)}% drawn twice, ${g.wrong} m where there is none (${g.lines} pieces)`);
module.exports = {drive, grade, paint, straight, arc, side, LINES};
if (require.main === module) (async () => {
  { const P = straight(0, 0, 0, 500), truth = paint([{P}]), out = side(P, 1.8), u = arc(...out[out.length-1], 1.8, -Math.PI), back = side(P, -1.8).reverse().map(p => [p[0], p[1], p[2] + Math.PI]), way = [...out, ...u, ...back];
    say('straight on, once', grade((await drive(worker(), truth, out)).lines, truth));
    say('out and back', grade((await drive(worker(), truth, way)).lines, truth)); }
  { // round a block of 260 x 200 m twice, corners with an 8 m radius; the streets end at the corners
    const A = straight(0, 0, 0, 260), B = straight(0, 260, Math.PI/2, 200), C = straight(200, 260, Math.PI, 260), D = straight(200, 0, -Math.PI/2, 200), gap = n => ({gaps: [[-1, 9], [n - 9, n + 1]]}), truth = paint([{P: A, ...gap(260)}, {P: B, ...gap(200)}, {P: C, ...gap(260)}, {P: D, ...gap(200)}]);
    const lap = []; for (const [S, n] of [[A, 260], [B, 200], [C, 260], [D, 200]]){ const q = side(S, 1.8).slice(10, n - 9); lap.push(...q); const e = q[q.length-1]; lap.push(...arc(e[0], e[1], e[2], 7.4, Math.PI/2)); }
    say('round the block twice', grade((await drive(worker(), truth, [...lap, ...lap])).lines, truth), 0.8); }
  { const P = straight(0, 0, 0, 500), truth = paint([{P}]), one = (await drive(worker(), truth, side(P, 1.8))).lines.map((L, i) => ({...L, id: 'old' + i, pts: Float32Array.from(L.pts)}));
    const back = side(P, -1.8).reverse().map(p => [p[0], p[1], p[2] + Math.PI]), merge = (o, r) => o.filter(L => !(r.absorbed || []).includes(L.id)).concat(r.lines);
    say('a second drive the same way', grade(merge(one, await drive(worker(), truth, side(P, 1.8), {old: one})), truth)); say('a second drive back the other way', grade(merge(one, await drive(worker(), truth, back, {old: one})), truth)); }
  console.log(bad ? bad + ' FAILED' : 'twice: all passed'); process.exit(bad ? 1 : 0); })().catch(e => { console.error(e); process.exit(1); });

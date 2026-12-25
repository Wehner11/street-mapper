// The official US sign catalogue (signs/: drawings of the MUTCD, 11th edition): which drawing a sign on the map wears, and how big
// that sign really is. The drawings are small files, fetched only when such a sign is on the map.
var SIGNLIB = (() => {
  const L = {ready: false, index: null}; let wait = null;
  L.load = () => wait || (wait = fetch('signs/index.json').then(r => { if (!r.ok) throw new Error(r.status); return r.json(); }).then(j => { L.index = j; L.ready = true; if (L.onready) L.onready(); return j; }).catch(() => { wait = null; return null; }));
  L.file = id => 'signs/' + id + '.png';
  // Codes read off a sign's words that stand for a whole family (arrows one way or the other, other numbers and names on it): those are
  // lettered from what was read instead of wearing a drawing that says something else.
  const FAMILY = /^(R3-(5|7|8|9|17)|W1-|W12-2|W13-2|R12-|R2-(3|4)|D(1|2|3|10|12|13|14)-|E|I|M1-|R7-(20|108)|R10-20|D9-18)/;
  // 'R2-1' and the number on it -> 'R02-01_35'; null when the catalogue has no such drawing
  L.id = (code, num) => { if (!code || !L.index) return null; if (L.index[code]) return code; const m = /^([A-Z]+)(\d+)-(\d+)([A-Za-z]*)$/.exec(code); if (!m || FAMILY.test(code)) return null;
    const id = m[1] + m[2].padStart(2, '0') + '-' + m[3].padStart(2, '0') + m[4].toUpperCase(); if (num) for (const q of [id, id + 'P']) if (L.index[q + '_' + num]) return q + '_' + num; return L.index[id] ? id : L.index[id + 'P'] ? id + 'P' : null; };
  // Signs whose number, time or distance is different on each one: the drawing would say something made up, so they are lettered from the words read.
  const VARY = /^(R02-(0[234]|06BP)|R03-(1[0134]|4[0348]|51|52[AC])|R04-12|R07-(02|05|108|111A|112|114|20A?$|200|21|22)|R10-(20AP|28|29)|R12-|R16-07|S04-(01|05|06)|W03-05([AC]|$)|W07-(01A|03|04$)|W09-06|W12-02|W13-(01AP|02|03|0[6-9]|1|2)|W16-(0[234]|08)|W20-(02$|03$|04|05A?$|07A)|W21-(05B|07)|G20-01)/;
  // the drawing for a sign on the map: the one the matcher found, or the one its words name
  L.of = ob => { if (!L.index || !ob || ob.cat === 'business') return null; if (ob.lib && L.index[ob.lib]) return ob.lib; if (ob.o === 'stop') return 'R01-01'; const n = /\b(\d{1,2})\b/.exec(ob.label || ob.text || ''); const id = L.id(ob.mutcd, n && n[1]); return id && !VARY.test(id) ? id : null; };
  L.name = id => L.index && L.index[id] ? L.index[id][0] : null;
  L.size = id => { const q = L.index && L.index[id]; return q ? [q[1]*0.0254, q[2]*0.0254] : null; };   // metres, wide and high

  // ---- which drawing does a sign look like? (the sign matcher: ai/match.js, V.matchSigns) ----
  // One look gives a row of likenesses (-1..1): one for each drawing (L.names), four for "something else" (no sign, a sign of another
  // kind, the back of a sign, a signal), then one for the mirror image of every drawing whose arrow can point either way.
  let mirror = [], stem = [], num = [], learn = null; const BY = 'match';
  L.names = null;
  L.teach = j => { mirror = j.mirror; stem = j.names.map(k => (/^[A-Z]+\d+-\d+/.exec(k) || [k])[0]); num = j.names.map(k => (/_(\d+)$/.exec(k) || ['', ''])[1]); L.names = j.names; };
  L.learn = () => learn || (learn = Promise.all([L.load(), fetch('models/sl/match1.json').then(r => { if (!r.ok) throw new Error(r.status); return r.json(); })]).then(([, j]) => { L.teach(j); return true; }).catch(() => { learn = null; return false; }));
  L.fit = (as, mir) => { const n = L.names.length + 4, f = new Float32Array(n + mirror.length); f.set(as.subarray(0, n)); for (let i=0;i<mirror.length;i++) f[n+i] = mir[mirror[i]]; return f; };
  // How likely is a find a real sign at all? From the finder's score s, the likenesses f and the size px (71 hand-marked road pictures).
  L.real = (f, s, px) => {
    const n = L.names.length, top = [-1, -1, -1, -1, -1, -1]; for (let i=0;i<f.length;i++){ if (i >= n && i < n+4) continue; const v = f[i]; if (v <= top[5]) continue; let k = 5; while (k && top[k-1] < v){ top[k] = top[k-1]; k--; } top[k] = v; }
    s = Math.min(0.999, Math.max(0.001, s)); const z = 2.3*Math.log(s/(1-s)) + 7.24*top[0] - 2.32*(top[0] - top[5]) - 2.88*f[n] + 0.94*f[n+1] - 4.54*f[n+2] - 3.44*f[n+3] + 0.12*Math.log(Math.max(4, px)/25) + 1.19;
    return 1/(1 + Math.exp(-z)); };
  // The drawing a row of likenesses speaks for (W: how many looks are added up in it). a: the likeness, lead: ahead of the next other
  // sign, num: ahead of the same sign with another number, turn: ahead of the same sign pointing the other way.
  const hand = (i, n) => i >= n || /^R\d+-\d+L$/.test(L.names[i]);
  L.best = (f, W = 1) => {
    const n = L.names.length, skip = i => i >= n && i < n+4, cls = i => i < n ? i : mirror[i-n-4]; let b = 0; for (let i=1;i<f.length;i++) if (!skip(i) && f[i] > f[b]) b = i;
    const k = cls(b), h = hand(b, n); let o = -W, q = -W, t = -W, two = false;
    for (let i=0;i<f.length;i++){ if (i === b || skip(i)) continue; const j = cls(i), v = f[i]; if (stem[j] !== stem[k]){ if (v > o) o = v; } else if (num[j] !== num[k]){ if (v > q) q = v; } else if (hand(i, n) !== h){ two = true; if (v > t) t = v; } }
    return {id: L.names[k], flip: b >= n, stem: stem[k], n: num[k], a: f[b]/W, lead: (f[b] - o)/W, num: num[k] ? (f[b] - q)/W : 1, turn: two ? (f[b] - t)/W : 1, none: f[n]/W, other: f[n+1]/W, back: f[n+2]/W, light: f[n+3]/W};
  };
  // Signs that can be known by their looks alone. (Street names, exits and route numbers can not.)
  const FIXED = /^(R|W|S|OM|G20|M02-01P|M03-|M04-0|M04-10|M05-|M06-|D04-0|D09-0|D11-01(BP)?$)/;
  L.kind = id => /^(W|S|OM|G20|M04-(08|09|10))/.test(id) ? 'warning' : /^R/.test(id) ? 'regulatory' : /^(D0[459]|D1[27]|I20|D09|EM)/.test(id) ? 'info' : 'guide';
  L.plain = id => { const m = /^([A-Z]+)0*(\d+)-0*(\d+)([A-Z]*)/.exec(id); return m ? m[1] + m[2] + '-' + m[3] + m[4].replace(/L$/, '').replace(/[A-OQ-Z]/g, c => c.toLowerCase()) : id; };   // 'R02-01_35' -> 'R2-1'
  L.title = id => { const q = L.name(id); return q ? q.replace(/ ?\((plaque|left|overhead|post-mounted|right|with distance|symbol|symbol plaque|1-line plaque|2-line plaque)\)/ig, '').replace(/^Right \(Left\) /, '').replace(/^Horizontal Alignment - /, '').replace(/^Intersection Warning - (.*)$/, '$1 ahead').replace(/^Mandatory Movement Lane Control - /, '').trim() : null; };
  // Sure enough for the map? Rules from 147 real signs: a likeness of 0.62 was right for all but guide signs; below that the next sign must be far behind.
  L.sure = (q, W = 1) => { const need = /^(M|D|G)/.test(q.id) ? 0.68 : 0.62; return q.a > Math.max(q.none, q.light) + 0.05 && (q.a >= need && q.lead >= 0.05 || W >= 1.2 && q.a >= need - 0.07 && q.lead >= 0.14); };
  // One more look at the sign ob. px: its size in the picture, q: how crisp it is (V.crisp), k: 1, or less when the car has hardly moved since the last look.
  L.look = (ob, f, px, k = 1, q = null) => { const w = k*Math.min(1.5, Math.max(0.15, q == null ? (px/28)**1.5 : (Math.min(14, q)/9)**2*Math.min(1.2, (px/22)**0.5))); if (!ob.fit || ob.fit.length !== f.length){ ob.fit = new Float32Array(f.length); ob.fitW = 0; } for (let i=0;i<f.length;i++) ob.fit[i] += f[i]*w; ob.fitW += w; L.decide(ob); };
  // Which sign of the catalogue has these words in its name? At least two of them, and nearly all of both sides. {code, id, name, kind} or null.
  let named = null; const words = t => String(t||'').toUpperCase().replace(/\([^)]*\)/g, ' ').replace(/[^A-Z]+/g, ' ').split(' ').filter(w => w.length > 1);
  L.byWords = text => { if (!L.index || typeof SIGNDB === 'undefined') return null; const W = words(text), big = w => w.length > 3; if (W.filter(big).length < 2 || W.length > 9) return null;
    if (!named) named = Object.keys(L.index).filter(id => FIXED.test(id) && !/_/.test(id)).map(id => [id, words(L.index[id][0])]).filter(([, n]) => n.filter(big).length > 1);
    let best = null; for (const [id, n] of named){ let hit = 0, len = 0; const left = [...n]; for (const w of W){ const i = left.findIndex(v => SIGNDB.same(w, v)); if (i >= 0){ if (big(left[i])){ hit++; } len++; left.splice(i, 1); } } if (hit < 2) continue; const f = 2*len/(W.length + n.length); if (f > 0.84 && (!best || f > best.f + 1e-9)) best = {f, id}; }   /* (at 0.8 "SPEED LIMIT" was a "Bus speed limit") */
    return best ? {code: L.plain(best.id), id: best.id, name: L.title(best.id), kind: L.kind(best.id)} : null; };
  // how much does it look like this drawing, all looks together? null: not looked at well enough to say
  L.like = (ob, id) => { const i = L.names && ob.fit && ob.fitW >= 0.3 ? L.names.indexOf(id) : -1; return i < 0 ? null : ob.fit[i]/ob.fitW; };
  // does it look like a speed limit sign so far?
  L.speed = ob => { if (/^R02-01_/.test(ob.lib || '')) return true; if (!L.names || !ob.fit || !(ob.fitW > 0)) return false; const q = L.best(ob.fit, ob.fitW); return /^R02-01/.test(q.id) && q.a > 0.5; };
  // What is this sign? All looks together, and the words that were read (ob.said), decide which drawing it wears.
  L.decide = ob => {
    if (!L.names || !L.index || !ob.fit || !(ob.fitW > 0) || ob.manual) return false;
    const q = L.best(ob.fit, ob.fitW), S = ob.said; if (!FIXED.test(q.id) || !L.sure(q, ob.fitW)) return false;
    const code = L.plain(q.id), base = c => (/^[A-Z]+\d+-\d+/.exec(c || '') || [''])[0]; let n = q.n;
    if (S && S.kind !== 'business'){   // words were read as well
      // (tests/sign_numbers.js: with a lead of 0.13 over the other numbers the matcher was right 306 times of 306, and right whenever the reader said something else)
      if (base(S.code) === base(code)){ if (n && S.value && String(S.value) !== n) n = q.num >= 0.13 ? n : q.num < 0.07 && S.conf >= 90 ? String(S.value) : ''; }
      else if (S.conf >= 75 && S.code !== 'D3-1' && S.code !== 'R3-5' && !(q.a >= 0.74 && q.lead >= 0.15)) return false; }   // the words name another sign, and the likeness is not that sure
    if (q.n && n === q.n && q.num < (S && String(S.value) === n ? S.conf >= 85 ? 0 : 0.03 : 0.09)) n = '';   // a speed limit, but which number? Rather none than a wrong one, unless it was clearly read as well
    let id = q.n && n !== q.n ? n ? q.stem + q.id.slice(q.stem.length).replace(/_.*/, '') + '_' + n : null : q.id; if (id && !L.index[id]) id = null;
    const draw = id && !VARY.test(id) ? id : null, old = [ob.lib, ob.flip, ob.mutcd, ob.label].join();
    if (!draw && ob.lib && ob.libA >= q.a) return false;                       // known better from before
    if (ob.lib && draw && draw !== ob.lib && !(q.a > (ob.libA || 0) - 0.03)) return false;   // (a map from an earlier drive: only something clearer replaces it)
    ob.lib = draw || undefined; ob.flip = draw && q.flip || undefined; ob.libA = +q.a.toFixed(2); ob.by = BY;
    if (code === 'R1-1'){ ob.o = 'stop'; ob.stops = 2; } else if (ob.o === 'stop'){ ob.o = 'sign'; ob.stops = 0; }
    if (!S || base(S.code) !== base(code)){ ob.sbg = ob.sfg = undefined; ob.shape = undefined; }
    ob.mutcd = code; ob.cat = L.kind(q.id);
    ob.label = id ? L.title(id) : /^R02-01/.test(q.id) ? 'Speed limit' : /^W13-01P/.test(q.id) ? 'Advisory speed' : /^S05-01/.test(q.id) ? 'School speed limit' : L.title(q.id) || ob.label;
    return old !== [ob.lib, ob.flip, ob.mutcd, ob.label].join();
  };
  return L;
})();
if (typeof module !== 'undefined') module.exports = SIGNLIB;

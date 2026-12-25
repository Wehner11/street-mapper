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
  // the drawing for a sign on the map: the one the matcher found, or the one its words name
  L.of = ob => { if (!L.index || !ob || ob.cat === 'business') return null; if (ob.lib && L.index[ob.lib]) return ob.lib; if (ob.o === 'stop') return 'R01-01'; const n = /\b(\d{1,2})\b/.exec(ob.label || ob.text || ''); return L.id(ob.mutcd, n && n[1]); };
  L.name = id => L.index && L.index[id] ? L.index[id][0] : null;
  L.size = id => { const q = L.index && L.index[id]; return q ? [q[1]*0.0254, q[2]*0.0254] : null; };   // metres, wide and high
  return L;
})();
if (typeof module !== 'undefined') module.exports = SIGNLIB;

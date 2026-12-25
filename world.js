// World: the map being built. Local coordinates are meters east (e) and north (n) of the first GPS fix.
{
const CELL = 0.5;                       // ground grid cell size, meters
const LANE = 0.2;                       // lane-line cell size, meters
const GTYPES = ['road','sidewalk','grass','mulch','rock','plants','water'];
const GCOL = {road:0x3a3f45, sidewalk:0xeef2ef, grass:0x4fc25a, mulch:0x8a5a36, rock:0x9c9a94, plants:0x1f8a48, water:0x2a6fd6};
const GNAME = {road:'Road', sidewalk:'Sidewalk', grass:'Grass', mulch:'Mulch / dirt', rock:'Rock', plants:'Plants', water:'Water'};
// Objects: merge radius (m) and how many sightings before it counts as real.
const OBJ = {
  tree:   {r:2.2, need:3, name:'Trees'},
  house:  {r:7,   need:3, name:'Houses'},
  pole:   {r:1.2, need:3, name:'Poles'},
  light:  {r:1.5, need:3, name:'Streetlights'},
  sign:   {r:1.6, need:3, name:'Signs'},
  fence:  {r:2.5, need:4, name:'Fences'},
  stop:   {r:2,   need:2, name:'Stop signs'},
  hydrant:{r:1.2, need:2, name:'Hydrants'},
  bench:  {r:1.5, need:2, name:'Benches'},
  tlight: {r:2,   need:2, name:'Traffic lights'},
  meter:  {r:1,   need:2, name:'Parking meters'},
  mailbox:{r:1,   need:3, name:'Mailboxes'},
  planter:{r:1,   need:3, name:'Planters'},
  railing:{r:2.5, need:4, name:'Railings'},
  flag:   {r:2,   need:3, name:'Flags'},
  steps:  {r:2,   need:3, name:'Steps'},
  fountain:{r:3,  need:3, name:'Fountains'},
  shrub:  {r:1.5, need:3, name:'Shrubs'},
  box:    {r:1.2, need:3, name:'Utility boxes'},
};

const W = {CELL, LANE, GTYPES, GCOL, GNAME, OBJ,
  origin:null,          // {lat, lon}
  cells:new Map(),      // "i,j" -> Float32Array(GTYPES.length) of votes
  lanes:new Map(),      // "i,j" (LANE m cells) -> [white votes, yellow votes]
  medians:[],           // found by W.findMedians()
  lines:[],             // lane markings as clean polylines: {id, pts:[e,n,...], paint:[0/1 per point], inf:[0/1 per point: inferred], yellow, dashed, ev, conf, inferred}
  tiles:new Map(),      // road photo tiles "i,j" -> {i,j,size,bm} (drawn by the 3D map; the pixels live in IndexedDB)
  culs:[],              // cul-de-sacs found by W.findCulDeSacs()
  objs:[],              // {id,o,e,n,w,h,c(count),t(last seen ms),manual}
  path:[],              // [e,n,alt|null,t]
  alts:[],              // own elevation samples [e,n,alt]
  dirty:{cells:true, objs:true, path:true, terrain:true, lanes:true, lines:true, tiles:false},
  nextId:1,
};

// Metres in a degree north and east, for the earth's real, slightly flattened shape (the round numbers were 0.4% short
// going north, 17 m on a 4 km drive). They are kept with the map's origin: maps saved before keep the numbers they were made with.
const perDegree = lat => { const p = lat*Math.PI/180; return {mN: 111132.95 - 559.85*Math.cos(2*p) + 1.175*Math.cos(4*p), mE: 111412.88*Math.cos(p) - 93.5*Math.cos(3*p) + 0.118*Math.cos(5*p)}; };
W.toLocal = (lat, lon) => {
  const O = W.origin || (W.origin = {lat, lon, ...perDegree(lat)});
  return {e: (lon - O.lon)*(O.mE || 111320*Math.cos(O.lat*Math.PI/180)), n: (lat - O.lat)*(O.mN || 110540)};
};
W.toLatLon = (e, n) => { const O = W.origin; return {lat: O.lat + n/(O.mN || 110540), lon: O.lon + e/(O.mE || 111320*Math.cos(O.lat*Math.PI/180))}; };

// Ground votes
W.voteGround = (e, n, g, wgt) => {
  const gi = GTYPES.indexOf(g); if (gi<0) return;
  const key = Math.floor(e/CELL)+','+Math.floor(n/CELL);
  let v = W.cells.get(key); if(!v){ v=new Float32Array(GTYPES.length); W.cells.set(key,v); }
  v[gi] += wgt; W.dirty.cells = true;
};
W.cellType = (v) => { let b=-1,bi=-1,s=0; for(let i=0;i<v.length;i++){s+=v[i]; if(v[i]>b){b=v[i];bi=i;}} return s>=1.2? GTYPES[bi] : null; };

W.voteLane = (e, n, yellow, wgt) => {
  const key = Math.floor(e/LANE)+','+Math.floor(n/LANE);
  let v = W.lanes.get(key); if(!v){ v=[0,0]; W.lanes.set(key,v); }
  v[yellow?1:0] += wgt; W.dirty.lanes = true;
};
W.laneType = v => (v[0]+v[1] >= 1.0) ? (v[1] > v[0]*0.6 ? 'yellow' : 'white') : null;

// ---- signs, stop signs and signals: one thing on the map for each real one ----
// things.js works out where each stands from all looks at it. A thing is only shown (ob.sure) when enough looks from
// different places agree on it, and when it was not missing in most photos that should have shown it.
const FAM = {sign: 's', stop: 's', tlight: 'l'};
W.replace = ob => { if (ob.F && ob.rays && ob.rays.length && !ob.kept) place(ob); W.dirty.objs = true; };   // something new is known about a sign (what it is): work out its place again
const kindOf = ob => ob.o === 'tlight' ? 'tlight' : ob.o === 'stop' ? 'stop' : THINGS.KNOWN[ob.cat] ? ob.cat : 'sign';
// A sign found in the official catalogue has a known size, which says a lot about how far away it is
const knownOf = ob => { const k = kindOf(ob), id = ob.o !== 'tlight' && typeof SIGNLIB !== 'undefined' ? SIGNLIB.of(ob) : null; if (!id) return k; const [w] = SIGNLIB.size(id), K = THINGS.KNOWN[k]; return {...K, w, dw: ob.o === 'stop' ? 0.12 : 0.17}; };
function place(ob){
  const F = ob.F = THINGS.fit(ob.rays, knownOf(ob), ob.F && ob.rays.length > 1 ? ob.F : null, ob.base);
  if (!ob.manual){ ob.e = F.e; ob.n = F.n; } ob.up = F.up; ob.err = F.err; ob.pw = Math.min(50, 1/Math.max(0.15, F.err)**2); ob.w = ob.o === 'tlight' ? 0.36 : Math.exp(F.lw);
  if (ob.info && ob.hd != null){ const r = ob.rays[ob.rays.length-1], h = ob.hd - Math.PI, side = (F.e - r.e)*Math.cos(h) - (F.n - r.n)*Math.sin(h); ob.info.mount = Math.abs(side) < 7.5 && F.up > 4.2 ? 'mast arm' : 'pole'; ob.info.arm = Math.max(3, Math.min(12, 7 - side)); ob.info.up = +F.up.toFixed(1); }
  judge(ob);
}
const judge = ob => { const F = ob.F, big = ob.rays && ob.rays.some(r => r.px > 42); ob.sure = !!ob.manual || !!ob.kept || !!F && ob.hits >= (big ? 2 : 3) && (ob.ev ?? 9) >= 2 && F.err < 4.5 && F.chi < 2.4 && ob.hits > (ob.miss||0)*0.5; };
// Everything one photo shows, sorted onto the things already known (each used once) or added as new ones.
// L: [{o: sign | stop | tlight, look: THINGS.look(...), hd: which way it faces, cat, label, info, px, snap: () => its picture,
//      veto: it looked like one but is not, ev: how much this look counts (1 = clearly one, 0.4 = maybe)}]; seen(ob, p): should this photo show the thing p says is there?
W.sightAll = (L, shot, cam, seen) => {
  const near = W.objs.filter(ob => FAM[ob.o] && Math.hypot(ob.e - cam.e, ob.n - cam.n) < 230), now = Date.now();
  for (const ob of near) if (!ob.F){ const K = THINGS.KNOWN[kindOf(ob)]; ob.base = {e: ob.e, n: ob.n, up: ob.up || K.up, lw: Math.log(ob.o === 'tlight' ? K.w : ob.w || K.w), s: ob.manual ? 1.5 : Math.max(3, ob.err || 3)};   // from an older map: GPS may put today's drive a few metres beside it
    ob.F = {...ob.base, daz: 0, dte: 0, err: ob.base.s, chi: 0, C: Float64Array.from({length: 36}, (_, i) => i % 7 ? 0 : [ob.base.s**2, ob.base.s**2, 0.25, 0.04, 1e-5, 1e-5][i/7])}; ob.rays = ob.rays || []; ob.kept = true; ob.hits = ob.hits || 3; }
  const m = THINGS.match(L.map(l => l.look), near.map(ob => ob.F), (i, j) => FAM[L[i].o] === FAM[near[j].o] && !(near[j].shots && near[j].shots.includes(shot)));
  const out = L.map((l, i) => {
    let ob = near[m[i]];
    if (l.veto){ if (ob){ ob.miss = (ob.miss||0) + 1; judge(ob); (ob.shots = ob.shots || []).push(shot); } return null; }
    if (!ob){ ob = {id: W.nextId++, o: l.o, e: 0, n: 0, w: 0, h: 0, c: 0, t: now, manual: false, hd: l.hd, hdD: 1e9, img: null, imgSize: 0, rays: [], hits: 0, miss: 0, shots: []}; W.objs.push(ob); }
    const last = ob.at, k = !last || Math.hypot(last[0] - l.look.e, last[1] - l.look.n) > 1.2 ? 1 : 0.2; ob.hits = (ob.hits||0) + k; if (!ob.kept) ob.ev = (ob.ev||0) + k*(l.ev ?? 1); ob.at = [l.look.e, l.look.n];   // standing still, the same look again says little
    (ob.shots = ob.shots || []).push(shot); if (ob.shots.length > 16) ob.shots.shift(); ob.c = (ob.c||0) + 1; ob.t = now;
    if (l.o === 'stop' && ob.o === 'sign' && (ob.stops = (ob.stops||0) + 1) >= 2){ ob.o = 'stop'; ob.cat = 'regulatory'; ob.label = 'Stop'; ob.mutcd = 'R1-1'; }
    if (l.cat && !ob.mutcd){ const v = ob.votes = ob.votes || {}; v[l.cat] = (v[l.cat]||0) + l.px; ob.cat = Object.keys(v).reduce((a, b) => v[b] > v[a] ? b : a); }
    if (l.label && !ob.text && !ob.mutcd && (!ob.label || l.px >= (ob.labPx||0))){ ob.label = l.label; ob.labPx = l.px; }
    if (l.info && (!ob.info || (l.info.px||0) >= (ob.info.px||0)*0.8)) ob.info = l.info;
    if (l.snap && l.px >= 20 && l.px > (ob.imgSize||0)*1.15){ ob.img = l.snap(); ob.imgSize = Math.round(l.px); }
    THINGS.keep(ob.rays, l.look); const d = Math.hypot(ob.e - l.look.e, ob.n - l.look.n); place(ob);
    if (l.hd != null && (ob.hd == null || d < (ob.hdD ?? 1e9))){ ob.hd = l.hd; ob.hdD = d || 1e9; }          // it faces the road as it was close by, not 60 m before a bend
    return ob; });
  // what this photo should have shown and did not
  if (seen) near.forEach((ob, j) => { if (m.includes(j) || !ob.rays.length || ob.shots && ob.shots.includes(shot)) return; const k = seen(ob, THINGS.predict(ob.F, cam)); if (k){ ob.miss = (ob.miss||0) + k; judge(ob); } });
  W.dirty.objs = true; return out;
};
// Everything else (trees, poles, hydrants, ...): merge into the nearest one of the same kind.
W.sight = (o, e, n, w, h, manual, hd, wgt=1, img=null, imgSize=0, extra=null) => {
  // extra.r: wider merge radius for far, fast sightings
  if (o === 'house') return null;                                  // the map is about the road: buildings aren't mapped
  const spec = OBJ[o]; let best=null, bd=Math.max(spec.r, extra?.r||0);
  // how much this sighting says about where the thing is: a far, fast sighting (big extra.r) much less than a close one
  const pw = 1/Math.max(1, (extra?.r || spec.r))**2 * (wgt||1);
  for (const ob of W.objs){ if(ob.o!==o) continue; const d=Math.hypot(ob.e-e, ob.n-n); if(d<bd){bd=d;best=ob;} }
  const now = Date.now();
  if (best){
    const k = 1/Math.min(best.c+1, 12);
    if (!best.F){ if (best.pw == null) best.pw = 1/Math.max(1, spec.r)**2;
      const kp = pw/(best.pw + pw); best.e += (e-best.e)*kp; best.n += (n-best.n)*kp; best.pw = Math.min(best.pw + pw, 50);
      if(w) best.w = best.w? best.w+(w-best.w)*k : w; }
    if(h) best.h = best.h? best.h+(h-best.h)*k : h;
    best.c+=wgt; best.t=now; if (extra?.label && !best.text && (!best.label || imgSize>=(best.imgSize||0))) best.label = extra.label;
    if (extra?.info && (!best.info || (extra.info.px||0) >= (best.info.px||0)*0.8)) best.info = extra.info; if(img && imgSize>(best.imgSize||0)){ best.img=img; best.imgSize=imgSize; } if(manual){ best.manual=true; if (best.sure === false) best.sure = true; } if(hd!=null&&best.hd==null) best.hd=hd;
    W.dirty.objs = true; return best;
  }
  const ob = {id:W.nextId++, o, e, n, pw, w:w||0, h:h||0, c: manual?99:wgt, t:now, manual:!!manual, hd: hd??null, img, imgSize, label: extra?.label||undefined, info: extra?.info||undefined};
  W.objs.push(ob); W.dirty.objs = true; return ob;
};
W.real = () => W.objs.filter(ob => ob.sure != null ? ob.sure : ob.c >= OBJ[ob.o].need);

// Signs, stop signs, traffic lights: one object per physical thing. Far sightings land metres off along the line
// of sight, so the same sign can end up as two or three objects; fold together the ones that must be the same
// (close across the road, a bit further along it, and not carrying different words).
const CONS = {sign:{along:9, across:2.2}, stop:{along:8, across:2.5}, tlight:{along:9, across:3.5}, light:{along:4, across:1.5}, pole:{along:3, across:1}, box:{along:2.5, across:1.2}};
const normT = t => (t||'').toUpperCase().replace(/[^A-Z0-9]/g, '');
const textOf = ob => { const l = ob.label && !/^(Sign|Highway sign|Warning sign|Info sign)$/.test(ob.label) ? ob.label : ''; return normT(ob.text || l); };
function sameWords(a, b){ const A = textOf(a), B = textOf(b); if (!A || !B) return true; if (A === B || A.includes(B) || B.includes(A)) return true;
  let m = 0; for (let i=0;i<Math.min(A.length, B.length);i++) if (A[i] === B[i]) m++; return m >= Math.min(A.length, B.length)*0.7; }
W.consolidate = (final) => {
  let merged = 0; if (final){ const n = W.objs.length; W.objs = W.objs.filter(o => o.sure !== false); if (W.objs.length !== n) W.dirty.objs = true; }   // the drive is over: what never became sure goes
  for (const kind in CONS){ const C = CONS[kind], L = W.objs.filter(o => o.o === kind && !o.manual).sort((a,b) => (b.pw||0) - (a.pw||0) || b.c - a.c);
    for (let i=0;i<L.length;i++){ const A = L[i]; if (A.gone) continue;
      for (let j=i+1;j<L.length;j++){ const B = L[j]; if (B.gone) continue;
        const hd = (A.hd != null ? A.hd : B.hd != null ? B.hd : 0) - Math.PI, de = B.e - A.e, dn = B.n - A.n;
        const along = Math.abs(de*Math.sin(hd) + dn*Math.cos(hd)), across = Math.abs(de*Math.cos(hd) - dn*Math.sin(hd));
        const k = final ? 1.3 : 1, both = A.F && B.F && !A.kept && !B.kept;
        if (A.shots && B.shots && A.shots.some(q => B.shots.includes(q))) continue;   // seen side by side in one photo: two things
        if (both ? Math.hypot(de, dn) > Math.min(3.5*k, 0.6 + 1.2*(A.err + B.err)) || Math.abs(A.up - B.up) > 0.9 : along > C.along*k || across > C.across*k) continue; if (!sameWords(A, B)) continue;
        if (both){ for (const r of B.rays) THINGS.keep(A.rays, r); A.hits += B.hits; A.miss = Math.min(A.miss||0, B.miss||0); A.shots = (A.shots||[]).concat(B.shots||[]).slice(-16); place(A); }
        else { const wa = A.pw || 1e-3, wb = B.pw || 1e-3; A.e = (A.e*wa + B.e*wb)/(wa+wb); A.n = (A.n*wa + B.n*wb)/(wa+wb); A.pw = Math.min(50, wa+wb); }
        A.c += B.c; A.t = Math.max(A.t, B.t);
        if ((B.textSize||0) > (A.textSize||0) && B.text){ A.text = B.text; A.textSize = B.textSize; A.textConf = B.textConf; if (B.label) A.label = B.label; }
        else if (!A.label || (/^(Sign|Highway sign|Warning sign|Info sign)$/.test(A.label) && B.label && !/^(Sign|Highway sign|Warning sign|Info sign)$/.test(B.label))) A.label = B.label;
        if ((B.imgSize||0) > (A.imgSize||0) && B.img){ A.img = B.img; A.imgSize = B.imgSize; }
        if (B.info && (!A.info || (B.info.px||0) > (A.info.px||0))) A.info = B.info;
        if (!A.cat && B.cat) A.cat = B.cat; if (B.up && !A.up) A.up = B.up; if (B.lit && (B.litT||0) > (A.litT||0)){ A.lit = B.lit; A.litT = B.litT; }
        B.gone = true; B.into = A; merged++; } } }
  if (merged){ W.objs = W.objs.filter(o => !o.gone); W.dirty.objs = true; }
  return merged;
};

// ---- lane markings as clean lines (built by the post-processing worker) ----
let frozen = [], pathStart = 0;
const plainLine = L => ({id:L.id, guide:L.guide||undefined, pts:Array.from(L.pts, v=>Math.round(v*100)/100), paint:Array.from(L.paint||[]), inf:Array.from(L.inf||[]), yellow:!!L.yellow, dashed:!!L.dashed, curb:!!L.curb, soft:L.soft||undefined, ev:L.ev||1, conf:L.conf!=null?L.conf:1, inferred:L.inferred||null, grid:L.grid||undefined, double:L.double||undefined});
// A drive starts: what's on the map already stays; this drive's lines are added on top.
W.freezeLines = () => { frozen = W.lines.map(plainLine); W.lines = frozen.slice(); liveL.clear(); pathStart = W.path.length; };
W.frozenLines = () => frozen;
W.resetFrozen = () => { frozen = W.lines.slice(); liveL.clear(); };
const liveL = new Map();
W.setLiveLines = (changed, ids) => { for (const L of changed) liveL.set(L.id, L); const keep = new Set(ids); for (const k of liveL.keys()) if (!keep.has(k)) liveL.delete(k);
  W.lines = frozen.concat([...liveL.values()]); W.dirty.lines = true; };
// The detailed pass is done: its lines replace this drive's live ones and the earlier lines it merged in.
// ---- painted road markings found by the detailed pass: {kind, sub, text, e, n, hd, ls, ld, yellow} ----
// A new pass replaces the markings it covers (within 25 m of its route) and keeps those elsewhere.
W.marks = [];
W.setMarks = (list) => {
  const near = (k) => list.some(q => Math.hypot(q.e - k.e, q.n - k.n) < 25);
  W.marks = W.marks.filter(k => !near(k)).concat(list.map(k => ({...k, id: 'M' + (W.nextId++)}))); W.dirty.marks = true; };
// walking: lines and curbs refitted from the whole vote grid replace the previous fit (drive lines stay)
W.setGridLines = (list) => { W.lines = W.lines.filter(L => !L.grid).concat(list.map(L => plainLine({...L, id: 'G' + (W.nextId++)}))); frozen = W.lines.slice(); liveL.clear(); W.dirty.lines = true; };
W.setImprovedLines = (list, absorbed) => { const gone = new Set(absorbed||[]); W.lines = frozen.filter(L => !gone.has(L.id)).concat(list.map(plainLine)); frozen = W.lines.slice(); liveL.clear(); W.dirty.lines = true; };
// Video drives: the route as worked out over the whole drive replaces the one drawn while it ran.
W.setRoute = (pts) => { W.path.length = Math.min(W.path.length, pathStart); rSrc = null; let last = null;
  for (const [e,n] of pts){ if (last && Math.hypot(last[0]-e, last[1]-n) < 0.8) continue; last = [e, n, null, Date.now()]; W.path.push(last); } W.dirty.path = true; };
W.setTile = (t) => { const old = W.tiles.get(t.key); if (old && old.bm && old.bm !== t.bm) old.bm.close?.(); W.tiles.set(t.key, t); (W.tileQ || (W.tileQ = new Set())).add(t.key); W.dirty.tiles = true; };

// ---- intersections and roundabouts (intersections.js), found after the detailed pass ----
// Each continuous stretch of the route is searched; one found again on a later drive is merged with the old one
// (centre averaged by how often it was seen, legs and signals pooled), so repeat drives sharpen it.
W.ix = [];
W.roadAt = (e, n) => { let seen = 0, road = 0;
  for (let a=-1;a<=1;a++) for (let b=-1;b<=1;b++){ const v = W.cells.get((Math.floor(e/CELL)+a)+','+(Math.floor(n/CELL)+b)); if (!v) continue; const t = W.cellType(v); if (!t) continue; seen++; if (t === 'road') road++; }
  return seen ? road/seen : null; };
W.findIntersections = () => {
  const X = (typeof IX !== 'undefined') ? IX : (self.IX || null); if (!X) return W.ix;
  const segs = []; let cur = [];
  for (const p of W.path){ const q = cur[cur.length-1]; if (q && Math.hypot(p[0]-q[0], p[1]-q[1]) > 30){ segs.push(cur); cur = []; } cur.push([p[0], p[1]]); }
  segs.push(cur);
  const objs = W.real().map(o => ({id: o.id, o: o.o, e: o.e, n: o.n, hd: o.hd, mutcd: o.mutcd, info: o.info, att: o.arm || null}));
  const found = [];
  for (const sg of segs) if (sg.length > 20) for (const x of X.find({route: sg, lines: W.lines, marks: W.marks, objs, road: W.roadAt})) found.push(x);
  const wrap = a => Math.atan2(Math.sin(a), Math.cos(a)), out = [];
  for (const x of found){ const old = W.ix.find(o => o.kind === 'roundabout' === (x.kind === 'roundabout') && Math.hypot(o.e - x.e, o.n - x.n) < 18) || out.find(o => Math.hypot(o.e - x.e, o.n - x.n) < 18);
    if (!old){ out.push({...x, id: 'X' + (W.nextId++), seen: 1}); continue; }
    if (out.includes(old)) { for (const l of x.legs) if (!old.legs.some(q => Math.abs(wrap(q.hd - l.hd)) < 0.6)) old.legs.push(l); continue; }
    const k = old.seen || 1, m = {...old, ...x, id: old.id, seen: k + 1, e: (old.e*k + x.e)/(k+1), n: (old.n*k + x.n)/(k+1)};
    for (const l of old.legs) if (!m.legs.some(q => Math.abs(wrap(q.hd - l.hd)) < 0.6)) m.legs.push(l);
    m.signals = [...new Set([...(old.signals||[]), ...x.signals])]; m.signs = [...new Set([...(old.signs||[]), ...x.signs])];
    out.push(m); }
  for (const x of out){ x.legs.sort((a, b) => a.hd - b.hd); if (x.kind !== 'roundabout' && X.outline) x.poly = X.outline(x, x.legs);
    if (x.kind !== 'roundabout' && x.signals.length) x.kind = 'signalized';
    if (x.kind !== 'roundabout') x.type = ({2:'bend', 3:'T-junction', 4:'four-way', 5:'five-way'})[x.legs.length] || x.legs.length + '-way'; }
  // old ones this drive didn't pass stay
  W.ix = W.ix.filter(o => !out.some(x => x.id === o.id)).concat(out);
  for (const x of W.ix){ for (const id of x.signals.concat(x.signs)){ const o = W.objs.find(q => q.id === id); if (o) o.ix = x.id; } }
  W.trimAtIntersections();
  W.dirty.ix = true; return W.ix;
};
// Inside a junction there's no lane line unless one was seen: lines the gap-filler carried across a junction are cut
// there. Paint actually seen inside (dotted turn guides, lane extensions) stays, flagged as a guide line.
const inPoly = (P, e, n) => { let c = false; for (let i=0, j=P.length-1; i<P.length; j=i++){ const [xi, yi] = P[i], [xj, yj] = P[j]; if ((yi > n) !== (yj > n) && e < (xj - xi)*(n - yi)/(yj - yi) + xi) c = !c; } return c; };
W.inIntersection = (e, n) => W.ix.find(x => x.kind === 'roundabout' ? Math.hypot(e - x.e, n - x.n) < x.r + 4 : (x.poly && Math.hypot(e - x.e, n - x.n) < 40 && inPoly(x.poly, e, n)));
W.trimAtIntersections = () => {
  if (!W.ix.length) return; const out = []; let cut = 0;
  for (const L of W.lines){ const n = L.pts.length/2; let cur = null, inside = 0;
    const start = () => ({...L, id: L.id + (cur ? '' : ''), pts: [], paint: [], inf: []});
    for (let i=0;i<n;i++){ const e = L.pts[i*2], nn = L.pts[i*2+1], inf = L.inf && L.inf[i], x = W.inIntersection(e, nn);
      if (x) inside++;
      if (x && inf){ if (cur && cur.pts.length >= 4) out.push(cur); cur = null; cut++; continue; }
      if (!cur) cur = start(); cur.pts.push(e, nn); cur.paint.push(L.paint ? L.paint[i] : 1); cur.inf.push(inf ? 1 : 0); }
    if (cur && cur.pts.length >= 4) out.push(cur);
    const pieces = out.filter(q => q.id === L.id); pieces.forEach((q, k) => { if (k) q.id = L.id + '_' + k;
      const m = q.pts.length/2; let ins = 0; for (let i=0;i<m;i++) if (W.inIntersection(q.pts[i*2], q.pts[i*2+1])) ins++; if (ins > m*0.6) q.guide = true; }); }
  if (cut){ W.lines = out; W.resetFrozen && W.resetFrozen(); W.dirty.lines = true; }
};

// ---- sidewalks: continuous strips along each side of the route, built from the ground grid after a drive ----
// Every 2 m along the route, look out to each side (to 40 m) for the first run of sidewalk past the road: its
// near edge is the curb line, its far edge the sidewalk's back. Stations are smoothed and linked into polylines;
// gaps up to 14 m (driveways, a car parked over the view, a side street's corner) are bridged, longer ones aren't.
W.sidewalks = [];
W.cellAt = (e, n) => { const v = W.cells.get(Math.floor(e/CELL)+','+Math.floor(n/CELL)); return v ? W.cellType(v) : null; };
W.findSidewalks = (opt) => {
  const X = (typeof IX !== 'undefined') ? IX : (self.IX || null); if (!X) return W.sidewalks;
  if (opt && opt.walk) return walkSidewalks(X);
  const segs = []; let cur = [];
  for (const p of W.path){ const q = cur[cur.length-1]; if (q && Math.hypot(p[0]-q[0], p[1]-q[1]) > 30){ segs.push(cur); cur = []; } cur.push([p[0], p[1]]); }
  segs.push(cur);
  const out = [], med = a => { const b = a.slice().sort((x, y) => x - y); return b[b.length >> 1]; };
  for (const sg of segs){ if (sg.length < 10) continue; const P = X.resample(sg);
    for (const side of [1, -1]){
      const st = [];
      for (let i=0;i<P.length;i+=2){ const p = P[i], ce = Math.cos(p.hd)*side, cn = -Math.sin(p.hd)*side;   // across, to this side
        if (W.inIntersection && W.inIntersection(p.e, p.n)) { st.push(null); continue; }   // no sidewalk through a junction
        let sawRoad = false, d0 = null, d1 = null, miss = 0, roadTo = 0;
        for (let d=1; d<=40; d+=0.5){ const t = W.cellAt(p.e + ce*d, p.n + cn*d);
          if (t === 'road'){ if (d0 != null) break; sawRoad = true; roadTo = d; miss = 0; continue; }
          if (t === 'sidewalk'){ if (d0 == null) d0 = d; d1 = d; miss = 0; continue; }
          if (d0 != null){ if (t != null || ++miss > 3) break; } }
        st.push(d0 != null && (sawRoad || d0 < 4) && d1 - d0 >= 0.5 ? {s: p.s, i, d0, d1} : d0 == null && roadTo > 0 ? {s: p.s, i, roadTo, street: true} : null); }
      // road running on well past where the sidewalk is: a side street (the sidewalk ends at its corner), not a driveway
      const curbs = st.filter(q => q && !q.street).map(q => q.d1), back = curbs.length ? med(curbs) : 99;
      for (let k=0;k<st.length;k++){ const q = st[k]; if (q && q.street){ st[k] = q.roadTo > back + 6 ? q : null; } }
      // smooth the curb offset (median of 5) and drop stations that jump off it (a stray sidewalk-coloured patch)
      const ok = st.map((q, k) => { if (!q) return null; if (q.street) return q; const nb = st.slice(Math.max(0, k-3), k+4).filter(x => x && !x.street); if (nb.length < 3) return null;
        const m0 = med(nb.map(x => x.d0)), m1 = med(nb.map(x => x.d1)); return Math.abs(q.d0 - m0) > 1.5 ? null : {...q, d0: m0, d1: Math.max(m0 + 1, Math.min(m0 + 5, m1 + 0.25))}; });
      let run = [], last = null;
      const flush = () => { if (run.length >= 8 && run[run.length-1].s - run[0].s >= 15){
        const pts = [], w = [];
        for (const q of run){ const p = P[q.i], ce = Math.cos(p.hd)*side, cn = -Math.sin(p.hd)*side, dm = (q.d0 + q.d1)/2;
          pts.push(+(p.e + ce*dm).toFixed(2), +(p.n + cn*dm).toFixed(2)); w.push(+(q.d1 - q.d0).toFixed(2)); }
        out.push({id: 'S' + (W.nextId++), side: side > 0 ? 'right' : 'left', pts, w, curb: +med(run.map(q => q.d0)).toFixed(1), len: Math.round(run[run.length-1].s - run[0].s)}); }
        run = []; };
      for (const q of ok){ if (!q) continue; if (q.street){ flush(); last = null; continue; }
        if (last && (q.s - last.s > 14 || Math.abs(q.d0 - last.d0) > 2)) flush(); run.push(q); last = q; }
      flush(); } }
  // a later drive replaces the sidewalks along its own route, keeps those elsewhere
  const near = (a) => out.some(b => { for (let i=0;i<b.pts.length;i+=8) if (Math.hypot(b.pts[i] - a.pts[0], b.pts[i+1] - a.pts[1]) < 15) return true; return false; });
  W.sidewalks = W.sidewalks.filter(a => !near(a)).concat(out); W.dirty.sidewalks = true; return W.sidewalks;
};

// a polyline that is nearly straight (within 0.35 m) becomes exactly straight; otherwise it is kept as smoothed
function WALK_straighten(C){
  const n = C.length, a = C[0], b = C[n-1], L = Math.hypot(b[0]-a[0], b[1]-a[1]) || 1, ue = (b[0]-a[0])/L, un = (b[1]-a[1])/L;
  let dev = 0; for (const p of C) dev = Math.max(dev, Math.abs(-(p[0]-a[0])*un + (p[1]-a[1])*ue));
  if (dev < 0.35){ const k = Math.max(1, Math.round(L/1)), out = []; for (let i=0;i<=k;i++) out.push(+(a[0] + ue*L*i/k).toFixed(2), +(a[1] + un*L*i/k).toFixed(2)); return out; }
  return C.flatMap(p => [+p[0].toFixed(2), +p[1].toFixed(2)]);
}
// Walking: the sidewalk is the one under the walk. At each station the sidewalk cells across the path give its
// two edges (the GPS wanders a metre or two, so the walk itself is only the starting guess).
function walkSidewalks(X){
  const segs = []; let cur = [];
  for (const p of W.path){ const q = cur[cur.length-1]; if (q && Math.hypot(p[0]-q[0], p[1]-q[1]) > 30){ segs.push(cur); cur = []; } cur.push([p[0], p[1]]); }
  segs.push(cur);
  const out = [], med = a => { const b = a.slice().sort((x, y) => x - y); return b[b.length >> 1]; };
  // GPS wanders a metre or two when walking: smooth the walk before taking its direction
  const smooth = (A, r) => A.map((_, i) => { let e = 0, n = 0, k = 0; for (let j=Math.max(0, i-r); j<=Math.min(A.length-1, i+r); j++){ e += A[j][0]; n += A[j][1]; k++; } return [e/k, n/k]; });
  for (const sg of segs){ if (sg.length < 6) continue; const P = X.resample(smooth(sg, 4)), st = [];
    for (let i=0;i<P.length;i++){ const p = P[i], ce = Math.cos(p.hd), cn = -Math.sin(p.hd);   // across, to the right
      const at = d => W.cellAt(p.e + ce*d, p.n + cn*d);
      let c = null; for (let k=0; k<=8 && c == null; k++) for (const d of k ? [k*0.5, -k*0.5] : [0]) if (at(d) === 'sidewalk'){ c = d; break; }
      if (c == null){ st.push(null); continue; }
      let a = c, b = c, miss = 0; for (let d=c-0.5; d>=c-6; d-=0.5){ if (at(d) === 'sidewalk'){ a = d; miss = 0; } else if (++miss > 1) break; }
      miss = 0; for (let d=c+0.5; d<=c+6; d+=0.5){ if (at(d) === 'sidewalk'){ b = d; miss = 0; } else if (++miss > 1) break; }
      st.push({i, s: p.s, a: a - 0.25, b: b + 0.25}); }
    // smooth both edges (median of 7): a sidewalk keeps its width; an odd station is a driveway or a stray cell
    const sm = st.map((q, k) => { if (!q) return null; const nb = st.slice(Math.max(0, k-3), k+4).filter(Boolean); if (nb.length < 3) return null;
      const a = med(nb.map(x => x.a)), b = med(nb.map(x => x.b)); return b - a < 0.8 ? null : {...q, a, b: Math.min(b, a + 4)}; });
    let run = [];
    const flush = () => { if (run.length >= 6 && run[run.length-1].s - run[0].s >= 6){
        // one width for the run (sidewalks are built to a standard width), the centre smoothed, and straight
        // where it runs straight: slabs in a clean line, not following every wobble of the GPS
        const ws = run.map(q => q.b - q.a).sort((x, y) => x - y), wd = Math.max(1.2, Math.min(2.2, ws[Math.floor(ws.length*0.3)]));   // GPS smear only ever widens it
        let C = smooth(run.map(q => { const p = P[q.i], ce = Math.cos(p.hd), cn = -Math.sin(p.hd), m = (q.a + q.b)/2; return [p.e + ce*m, p.n + cn*m]; }), 6);
        const pts = WALK_straighten(C), w = new Array(pts.length/2).fill(+wd.toFixed(2));
        out.push({id: 'S' + (W.nextId++), side: 'walk', pts, w, curb: 0, len: Math.round(run[run.length-1].s - run[0].s)}); } run = []; };
    for (const q of sm){ if (!q){ flush(); continue; } const l = run[run.length-1]; if (l && (q.s - l.s > 4 || Math.abs((q.a + q.b) - (l.a + l.b)) > 3)) flush(); run.push(q); }
    flush(); }
  const near = (a) => out.some(b => { for (let i=0;i<b.pts.length;i+=8) if (Math.hypot(b.pts[i] - a.pts[0], b.pts[i+1] - a.pts[1]) < 15) return true; return false; });
  W.sidewalks = W.sidewalks.filter(a => !near(a)).concat(out); W.dirty.sidewalks = true; return W.sidewalks;
}

// ---- dividers between the two directions (and barriers along the road edge) ----
// W.bar: where walls / barriers meet the ground (0.5 m grid). After a drive, each side of the route is searched for
//  - a concrete barrier: a line of barrier votes parallel to the route,
//  - a raised median: a strip of grass / plants / rock / concrete with road again beyond it (the other direction).
// Painted dividers (double yellow, hatched areas) are already lane lines and road markings.
W.bar = new Map();
W.voteBarrier = (e, n, w) => { const k = Math.floor(e/CELL)+','+Math.floor(n/CELL); W.bar.set(k, (W.bar.get(k) || 0) + w); };
W.barAt = (e, n) => { let s = 0; for (let a=-1;a<=1;a++) for (let b=-1;b<=1;b++) s += W.bar.get((Math.floor(e/CELL)+a)+','+(Math.floor(n/CELL)+b)) || 0; return s; };
W.dividers = [];
W.findDividers = () => {
  const X = (typeof IX !== 'undefined') ? IX : (self.IX || null); if (!X) return W.dividers;
  const segs = []; let cur = [];
  for (const p of W.path){ const q = cur[cur.length-1]; if (q && Math.hypot(p[0]-q[0], p[1]-q[1]) > 30){ segs.push(cur); cur = []; } cur.push([p[0], p[1]]); }
  segs.push(cur);
  const out = [], med = a => { const b = a.slice().sort((x, y) => x - y); return b[b.length >> 1]; };
  for (const sg of segs){ if (sg.length < 10) continue; const P = X.resample(sg);
    for (const side of [-1, 1]){
      const st = [];
      for (let i=0;i<P.length;i+=2){ const p = P[i], ce = Math.cos(p.hd)*side, cn = -Math.sin(p.hd)*side;
        if (W.inIntersection && W.inIntersection(p.e, p.n)){ st.push(null); continue; }
        let bar = null, best = 0;
        { let sw = 0, sd = 0, inRun = false;   // the first cluster of barrier votes out from the route: its weighted centre
          for (let d=0.5; d<=20; d+=0.25){ const v = W.barAt(p.e + ce*d, p.n + cn*d); if (v >= 1.2){ inRun = true; sw += v; sd += v*d; best = Math.max(best, v); } else if (inRun) break; }
          if (sw) bar = sd/sw; }
        // median: walk out over road, then a non-road strip, then road again
        let d = 1, t = null; while (d <= 22 && ((t = W.cellAt(p.e + ce*d, p.n + cn*d)) === 'road' || t == null)) d += 0.5;
        let m0 = null, m1 = null, fill = {}, beyond = false;
        if (d <= 22 && t !== 'water'){ m0 = d;
          for (; d <= 50; d += 0.5){ const u = W.cellAt(p.e + ce*d, p.n + cn*d); if (u === 'road'){ let k = 0; for (let z=d; z<d+3; z+=0.5) if (W.cellAt(p.e + ce*z, p.n + cn*z) === 'road') k++; if (k >= 4){ beyond = true; break; } }
            if (u && u !== 'road'){ m1 = d; fill[u] = (fill[u] || 0) + 1; } } }
        const median = side < 0 && beyond && m1 != null && m1 - m0 >= 0.8 && m1 - m0 <= 30 ? {m0, m1, fill: Object.entries(fill).sort((a, b) => b[1] - a[1])[0][0]} : null;
        // a barrier on the road's edge with road beyond it too is a centre barrier; with nothing beyond, an edge barrier
        let barKind = null; if (bar != null){ let k = 0, r = 0; for (let z=bar+1; z<bar+8; z+=0.5){ const u = W.cellAt(p.e + ce*z, p.n + cn*z); if (u){ k++; if (u === 'road') r++; } } barKind = k >= 4 && r/k > 0.6 ? 'concrete barrier' : 'edge barrier'; }
        st.push({s: p.s, i, bar, barKind, median}); }
      // link stations into lines: barriers by their offset, medians by their near edge; short gaps (cars) bridged
      const build = (kind, get, w) => { let run = [], last = null;
        const flush = () => { if (run.length >= 6 && run[run.length-1].s - run[0].s >= 12){
            const offs = run.map(q => get(q)), m = med(offs), keep = run.filter((q, k) => Math.abs(offs[k] - m) < 1.5); if (keep.length < 5) { run = []; return; }
            const pts = [], ws = []; for (const q of keep){ const p = P[q.i], ce = Math.cos(p.hd)*side, cn = -Math.sin(p.hd)*side, o = get(q) + (kind === 'median' ? w(q)/2 : 0); pts.push(+(p.e + ce*o).toFixed(2), +(p.n + cn*o).toFixed(2)); ws.push(+w(q).toFixed(2)); }
            const fills = {}; for (const q of keep) if (q.median) fills[q.median.fill] = (fills[q.median.fill] || 0) + 1;
            const k2 = kind === 'barrier' ? (keep.filter(q => q.barKind === 'concrete barrier').length > keep.length/2 ? 'concrete barrier' : 'edge barrier') : 'median';
            out.push({id: 'D' + (W.nextId++), kind: k2, fill: kind === 'median' ? Object.entries(fills).sort((a, b) => b[1] - a[1])[0][0] : 'concrete', side: side > 0 ? 'right' : 'left', pts, w: ws, offset: +m.toFixed(1), len: Math.round(keep[keep.length-1].s - keep[0].s)}); }
          run = []; };
        for (const q of st){ const v = q && get(q); if (v == null) continue; if (last && (q.s - last.s > 16 || Math.abs(v - get(last)) > 1.5)) flush(); run.push(q); last = q; }
        flush(); };
      build('barrier', q => q.bar, () => 0.6);
      build('median', q => q.median ? q.median.m0 : null, q => q.median.m1 - q.median.m0 + 0.5);
    } }
  // a median and a barrier at the same place: the barrier stands in the median (keep both, the barrier drawn on top)
  const near = (a) => out.some(b => { for (let i=0;i<b.pts.length;i+=8) if (Math.hypot(b.pts[i] - a.pts[0], b.pts[i+1] - a.pts[1]) < 15) return true; return false; });
  W.dividers = W.dividers.filter(a => !near(a)).concat(out); W.dirty.dividers = true; return W.dividers;
};

// Walking round a cul-de-sac you usually cover only part of the bulb, on the sidewalk outside its curb. A steady
// turn of 70°+ on a circle of 8-25 m with road on the inside is a bulb: the curb circle is where the sidewalk
// starts on the way out from the centre, and the rest of the circle is filled in (it's round by design).
W.findWalkBulbs = () => {
  const P = W.path, out = []; if (P.length < 12) return out;
  const sm = P.map((_, i) => { let e = 0, n = 0, k = 0; for (let j=Math.max(0, i-3); j<=Math.min(P.length-1, i+3); j++){ e += P[j][0]; n += P[j][1]; k++; } return [e/k, n/k]; });
  const fit = pts => { let mx=0, my=0; for (const p of pts){ mx+=p[0]; my+=p[1]; } mx/=pts.length; my/=pts.length;
    let suu=0,svv=0,suv=0,suuu=0,svvv=0,suvv=0,svuu=0;
    for (const p of pts){ const u=p[0]-mx, v=p[1]-my; suu+=u*u; svv+=v*v; suv+=u*v; suuu+=u*u*u; svvv+=v*v*v; suvv+=u*v*v; svuu+=v*u*u; }
    const det = suu*svv - suv*suv; if (Math.abs(det) < 1e-6) return null;
    const bu = (suuu+suvv)/2, bv = (svvv+svuu)/2, uc = (bu*svv - bv*suv)/det, vc = (suu*bv - suv*bu)/det, e = mx+uc, n = my+vc;
    const d = pts.map(p => Math.hypot(p[0]-e, p[1]-n)), r = d.reduce((a, b) => a + b, 0)/d.length, sd = Math.sqrt(d.reduce((a, x) => a + (x-r)**2, 0)/d.length);
    return {e, n, r, sd}; };
  const hd = (a, b) => Math.atan2(b[0]-a[0], b[1]-a[1]);
  for (let i=0; i<sm.length-8; i++){
    let turn = 0, len = 0, j = i + 1, best = null;
    for (; j<sm.length-1 && len < 90; j++){
      const t = Math.atan2(Math.sin(hd(sm[j], sm[j+1]) - hd(sm[j-1], sm[j])), Math.cos(hd(sm[j], sm[j+1]) - hd(sm[j-1], sm[j])));
      if (Math.abs(t) > 0.8) break;   // a sharp corner, not a bulb
      turn += t; len += Math.hypot(sm[j][0]-sm[j-1][0], sm[j][1]-sm[j-1][1]);
      if (Math.abs(turn) >= 1.2 && len >= 12){ const c = fit(sm.slice(i, j+1));
        if (c && c.r >= 8 && c.r <= 25 && c.sd < Math.max(0.8, c.r*0.07) && len >= Math.abs(turn)*c.r*0.7) best = {c, j, turn}; } }
    if (!best) continue;
    const {c} = best, pts = sm.slice(i, best.j + 1);
    // road on the inside, and the curb: walk in from each point toward the centre until the sidewalk ends
    let road = 0, seen = 0; const rc = [];
    for (const p of pts){ const de = (c.e - p[0])/c.r, dn = (c.n - p[1])/c.r; let edge = null;
      for (let d=0; d<=Math.min(8, c.r - 2); d+=0.5){ const t = W.cellAt(p[0] + de*d, p[1] + dn*d); if (t === 'sidewalk') edge = d + 0.25; else if (edge != null && t) break; }
      for (let d=3; d<=Math.min(12, c.r - 1); d+=1){ const t = W.cellAt(p[0] + de*d, p[1] + dn*d); if (t){ seen++; if (t === 'road') road++; } }
      if (edge != null) rc.push(c.r - edge); }
    // the road must be seen inside the turn: round a street corner the road is outside it and a yard is inside
    if (seen < 4 || road < seen*0.6){ i = best.j; continue; }
    const r = rc.length >= 4 ? rc.sort((a, b) => a - b)[rc.length >> 1] : c.r - 1.5;
    const a0 = Math.atan2(pts[0][0] - c.e, pts[0][1] - c.n), turnDir = Math.sign(best.turn);
    out.push({e: c.e, n: c.n, r: Math.max(6, r), a0, span: Math.abs(best.turn), dir: turnDir, walk: true});
    i = best.j;
  }
  return out;
};
// curb ring for a bulb: the part walked past is solid; the rest (inferred, it's a circle) is flagged as such
W.bulbCurb = (b) => { const pts = [], inf = []; const K = 96;
  for (let k=0;k<=K;k++){ const a = b.a0 + b.dir*k/K*Math.PI*2, rel = k/K*Math.PI*2;
    pts.push(+(b.e + Math.sin(a)*b.r).toFixed(2), +(b.n + Math.cos(a)*b.r).toFixed(2)); inf.push(rel > b.span + 0.15 && rel < Math.PI*2 - 0.15 ? 1 : 0); }
  return {pts, inf, paint: null, curb: true, yellow: false, dashed: false, grid: true, bulb: true}; };

// Cul-de-sacs: the route loops around a bulb at the end of a street (driving or walking). Fit a circle to the
// loop; the paved bulb is that circle grown by about half a road width.
W.findCulDeSacs = () => {
  const P = W.path, out = [];
  for (let i=0;i<P.length;i++){
    let turn = 0, len = 0, j = i+1;
    for (; j<P.length-1 && len < 160; j++){
      const a = Math.atan2(P[j][0]-P[j-1][0], P[j][1]-P[j-1][1]), b = Math.atan2(P[j+1][0]-P[j][0], P[j+1][1]-P[j][1]);
      turn += Math.atan2(Math.sin(b-a), Math.cos(b-a)); len += Math.hypot(P[j][0]-P[j-1][0], P[j][1]-P[j-1][1]);
      if (Math.abs(turn) > Math.PI*1.25) break; }
    if (!(Math.abs(turn) > Math.PI*1.25) || len < 15) continue;
    // least-squares circle through the loop
    const pts = P.slice(i, j+1); let mx=0, my=0; for (const p of pts){ mx+=p[0]; my+=p[1]; } mx/=pts.length; my/=pts.length;
    let suu=0,svv=0,suv=0,suuu=0,svvv=0,suvv=0,svuu=0;
    for (const p of pts){ const u=p[0]-mx, v=p[1]-my; suu+=u*u; svv+=v*v; suv+=u*v; suuu+=u*u*u; svvv+=v*v*v; suvv+=u*v*v; svuu+=v*u*u; }
    const det = suu*svv - suv*suv; if (Math.abs(det) < 1e-6) continue;
    const bu = (suuu+suvv)/2, bv = (svvv+svuu)/2, uc = (bu*svv - bv*suv)/det, vc = (suu*bv - suv*bu)/det;
    const r = Math.sqrt(uc*uc + vc*vc + (suu+svv)/pts.length);
    if (r < 4 || r > 25) continue;
    // a real loop: the route stays at about the same distance from the centre and goes most of the way round
    const cx = mx+uc, cy = my+vc, dists = pts.map(p => Math.hypot(p[0]-cx, p[1]-cy)), mean = dists.reduce((a,b)=>a+b,0)/dists.length;
    const sd = Math.sqrt(dists.reduce((a,d)=>a+(d-mean)**2,0)/dists.length);
    const angs = new Set(pts.map(p => Math.floor((Math.atan2(p[0]-cx, p[1]-cy)+Math.PI)/(Math.PI/6))));
    if (sd > r*0.25 || angs.size < 9 || len < Math.PI*r) continue;
    const c = {e: mx+uc, n: my+vc, r: r + 3.5};
    if (!out.some(o => Math.hypot(o.e-c.e, o.n-c.n) < o.r)) out.push(c);
    i = j;
  }
  for (const b of (W.walkBulbs || [])) if (!out.some(o => Math.hypot(o.e-b.e, o.n-b.n) < o.r)) out.push(b);
  W.culs = out; return out;
};

// Medians: islands of grass / mulch / rock / plants mostly surrounded by road.
W.findMedians = () => {
  const fill = new Map(), road = new Set();
  for (const [k,v] of W.cells){ const t=W.cellType(v); if(!t) continue; if(t==='road') road.add(k); else if(t!=='sidewalk' && t!=='water') fill.set(k,t); }
  const seen = new Set(), out = [];
  for (const k0 of fill.keys()){
    if (seen.has(k0)) continue;
    const q=[k0], comp=[]; seen.add(k0); let edgeRoad=0, edgeOther=0, edgeWalk=0;
    while (q.length){
      const k=q.pop(); comp.push(k); const [i,j]=k.split(',').map(Number);
      for (const [a,b] of [[1,0],[-1,0],[0,1],[0,-1]]){
        const nk=(i+a)+','+(j+b);
        if (fill.has(nk)){ if(!seen.has(nk)){ seen.add(nk); q.push(nk); } }
        else if (road.has(nk)) edgeRoad++; else { edgeOther++; const nv=W.cells.get(nk); if (nv && W.cellType(nv)==='sidewalk') edgeWalk++; }
      }
    }
    const edges = edgeRoad+edgeOther;
    if (comp.length < 24 || edgeRoad < edges*0.6 || edgeWalk > edges*0.1) continue;   // a median sits in the road, not beside a sidewalk
    const mix = {}; let se=0, sn=0, mi=1e9, Mi=-1e9, mj=1e9, Mj=-1e9;
    for (const k of comp){ const t=fill.get(k); mix[t]=(mix[t]||0)+1; const [i,j]=k.split(',').map(Number); se+=i; sn+=j; mi=Math.min(mi,i); Mi=Math.max(Mi,i); mj=Math.min(mj,j); Mj=Math.max(Mj,j); }
    const wI=Mi-mi+1, wJ=Mj-mj+1, ratio=Math.min(wI,wJ)/Math.max(wI,wJ), full=comp.length/(wI*wJ);
    const fills = Object.entries(mix).sort((a,b)=>b[1]-a[1]).filter(([,c])=>c>=comp.length*0.15).map(([t])=>t);
    const e=(se/comp.length+0.5)*CELL, n=(sn/comp.length+0.5)*CELL;
    const trees = W.real().filter(o=>o.o==='tree' && o.e>=mi*CELL-1 && o.e<=(Mi+1)*CELL+1 && o.n>=mj*CELL-1 && o.n<=(Mj+1)*CELL+1).length;
    out.push({e, n, area: comp.length*CELL*CELL, fills, trees, round: ratio>0.7 && full>0.6 && comp.length>60, cells: comp});
  }
  W.medians = out; return out;
};

W.addPath = (e, n, alt) => {
  const last = W.path[W.path.length-1];
  if (last && Math.hypot(last[0]-e, last[1]-n) < 0.8) return;
  W.path.push(W.walking ? [e, n, alt, Date.now(), 1] : [e, n, alt, Date.now()]); W.dirty.path = true;   // 5th value: walked, not driven
  if (alt!=null){ const s=[e,n,alt]; W.alts.push(s); bucket(s); if (W.alts.length%5===0) W.dirty.terrain = true; }
};

// ---- Topography (AWS Terrain Tiles, Terrarium encoding) ----
const Z = 15, tiles = new Map(); let demOk = null;
W.demStatus = () => demOk===null ? 'loading' : demOk ? 'on' : 'off';
function tileXY(lat, lon){ const n=2**Z; const x=(lon+180)/360*n; const r=lat*Math.PI/180; const y=(1-Math.log(Math.tan(r)+1/Math.cos(r))/Math.PI)/2*n; return {x,y}; }
W.ensureDEM = (lat, lon) => {
  const {x,y} = tileXY(lat,lon);
  for (let dx=-1;dx<=1;dx++) for(let dy=-1;dy<=1;dy++){
    const tx=Math.floor(x)+dx, ty=Math.floor(y)+dy, key=tx+'/'+ty;
    if (tiles.has(key)) continue; tiles.set(key, null);
    const img = new Image(); img.crossOrigin='anonymous';
    img.onload = () => {
      try{
        const c=document.createElement('canvas'); c.width=c.height=256; const g=c.getContext('2d',{willReadFrequently:true});
        g.drawImage(img,0,0); const d=g.getImageData(0,0,256,256).data, h=new Float32Array(65536);
        for(let i=0;i<65536;i++) h[i]=d[i*4]*256+d[i*4+1]+d[i*4+2]/256-32768;
        tiles.set(key,h); demOk=true; W.dirty.terrain=true;
      }catch(e){ demOk = demOk||false; }
    };
    img.onerror = () => { if(demOk===null) demOk=false; };
    img.src = `https://s3.amazonaws.com/elevation-tiles-prod/terrarium/${Z}/${tx}/${ty}.png`;
  }
};
function demAt(lat, lon){
  const {x,y} = tileXY(lat,lon), tx=Math.floor(x), ty=Math.floor(y), h=tiles.get(tx+'/'+ty);
  if(!h) return null;
  const px=(x-tx)*256-0.5, py=(y-ty)*256-0.5, x0=Math.max(0,Math.min(254,Math.floor(px))), y0=Math.max(0,Math.min(254,Math.floor(py)));
  const fx=Math.min(1,Math.max(0,px-x0)), fy=Math.min(1,Math.max(0,py-y0)), i=y0*256+x0;
  return h[i]*(1-fx)*(1-fy)+h[i+1]*fx*(1-fy)+h[i+256]*(1-fx)*fy+h[i+257]*fx*fy;
}
// Elevation at a local point: topography, nudged toward your own measurements nearby.
let offset = null, base0 = null;
const altGrid = new Map();
function bucket(s){ const k=Math.floor(s[0]/20)+','+Math.floor(s[1]/20); let L=altGrid.get(k); if(!L){L=[];altGrid.set(k,L);} L.push(s); }
W.rebucket = () => { altGrid.clear(); for (const s of W.alts) bucket(s); };
W.prepElevation = () => {
  // offset between your GPS altitude and the topography (different reference heights)
  const diffs=[];
  if (W.origin) for (let i=0;i<W.alts.length;i+=Math.max(1,Math.floor(W.alts.length/300))){ const [e,n,a]=W.alts[i]; const ll=W.toLatLon(e,n), d=demAt(ll.lat,ll.lon); if(d!=null) diffs.push(a-d); }
  diffs.sort((a,b)=>a-b); offset = diffs.length ? diffs[diffs.length>>1] : null;
  rSrc = null; base0 = null; base0 = W.elev(0,0,true);
};
function ground(e, n){
  const ll = W.toLatLon(e,n), d = demAt(ll.lat, ll.lon);
  // own samples within ~40 m, inverse-distance weighted (looked up through 20 m buckets)
  let sw=0, sv=0; const bi=Math.floor(e/20), bj=Math.floor(n/20);
  for (let a=-2;a<=2;a++) for (let b=-2;b<=2;b++){
    const L = altGrid.get((bi+a)+','+(bj+b)); if (!L) continue;
    for (let i=Math.max(0,L.length-60); i<L.length; i++){
      const s=L[i], dd=Math.hypot(s[0]-e, s[1]-n); if(dd>40) continue;
      const w=1/(1+dd*dd/25); sw+=w;
      sv+= w*(d!=null && offset!=null ? Math.max(-3, Math.min(3, s[2]-offset-d)) : s[2]);
    }
  }
  let h;
  if (d!=null){ h = d + (sw? sv/sw * Math.min(1, sw) : 0); }
  else if (sw){ h = sv/sw; }
  else h = base0 ?? 0;
  return h;
}
// ---- One road surface ----
// A terrain model is a coarse grid and GPS heights wander, but a road is level from edge to edge and smooth along its length. So everything
// on and beside the road (asphalt, lines, curbs, posts) takes its height from the way that was driven; further out it runs over into the ground.
const RC = 25, FLAT = 26, FADE = 46, out = d2 => Math.max(0, Math.min(1, (Math.sqrt(d2) - FLAT)/(FADE - FLAT))), rGrid = new Map(), rNear = new Map(), rKey = (i, j) => (i + 40000)*100000 + j + 40000; let rPts = [], rAhead = [], rSrc = null, rLen = 0;
function smoothRoad(L, from){ for (let i=Math.max(0, from);i<L.length;i++){ const p = L[i]; let sw = 1, sh = p.z; for (const d of [-1, 1]) for (let j=i+d; j>=0 && j<L.length && L[j].run === p.run && Math.abs(L[j].c - p.c) < 36; j+=d){ const w = Math.exp(-((L[j].c - p.c)**2)/288); sw += w; sh += w*L[j].z; } p.h = sh/sw; } }
function syncRoad(){
  const P = W.path; if (P !== rSrc || P.length < rLen){ rSrc = P; rLen = 0; rPts = []; rAhead = []; rGrid.clear(); rNear.clear(); } if (P.length === rLen) return;
  const n0 = rPts.length; let last = rPts[n0-1];
  for (let i=rLen;i<P.length;i++){ const [e, n] = P[i], d = last ? Math.hypot(e - last.e, n - last.n) : 1e9; if (d < 4) continue; const p = {e, n, z: ground(e, n), h: 0, run: !last ? 0 : d > 30 ? last.run + 1 : last.run, c: d > 30 ? 0 : last.c + d}; rPts.push(p); last = p;
    const a = Math.floor(e/RC), b = Math.floor(n/RC), k = rKey(a, b); let L = rGrid.get(k); if (!L) rGrid.set(k, L = []); L.push(p); for (let x=-2;x<=2;x++) for (let y=-2;y<=2;y++) rNear.delete(rKey(a+x, b+y)); }
  rLen = P.length; if (rPts.length === n0) return;
  // the way ahead isn't driven yet: straight on, over the ground as it is there
  const q = rPts[Math.max(0, rPts.length - 4)], te = last.e - q.e, tn = last.n - q.n, l = Math.hypot(te, tn); rAhead = []; if (l > 3 && q.run === last.run) for (let i=1;i<=18;i++){ const e = last.e + te/l*4*i, n = last.n + tn/l*4*i; rAhead.push({e, n, z: ground(e, n), h: 0, run: last.run, c: last.c + 4*i}); }
  const c0 = Math.max(0, n0 - 20); smoothRoad(rPts.slice(c0).concat(rAhead), Math.max(0, n0 - 9 - c0));
}
function nearRoad(e, n){ const a = Math.floor(e/RC), b = Math.floor(n/RC), k = rKey(a, b); let L = rNear.get(k); if (!L){ L = []; for (let x=-2;x<=2;x++) for (let y=-2;y<=2;y++){ const q = rGrid.get(rKey(a+x, b+y)); if (q) for (const p of q) L.push(p); } rNear.set(k, L); } return L; }
W.elev = (e, n, raw) => {
  if (!W.origin) return 0; syncRoad(); let sw = 0, sh = 0, dm = 2500;
  for (const L of [nearRoad(e, n), rAhead]) for (const p of L){ const d2 = (p.e - e)**2 + (p.n - n)**2; if (d2 > 2500) continue; if (d2 < dm) dm = d2; const w = Math.exp(-d2/72); sw += w; sh += w*p.h; }
  let h; if (!sw) h = ground(e, n); else { const t = out(dm), k = t*t*(3 - 2*t); h = sh/sw; if (k > 0) h = h*(1 - k) + ground(e, n)*k; }
  return raw ? h : h - (base0 ?? h);
};
// 1 on the road's own surface, 0 out on the open ground
W.onRoad = (e, n) => { if (!W.origin) return 0; syncRoad(); let dm = 2500; for (const L of [nearRoad(e, n), rAhead]) for (const p of L) dm = Math.min(dm, (p.e - e)**2 + (p.n - n)**2); return 1 - out(dm); };

// ---- Save / load (IndexedDB on this device) ----
const DB='street-mapper', ST='map';
function idb(){ return new Promise((res,rej)=>{ const r=indexedDB.open(DB,1); r.onupgradeneeded=()=>r.result.createObjectStore(ST); r.onsuccess=()=>res(r.result); r.onerror=()=>rej(r.error); }); }
W.serialize = () => ({v:1, lines:W.lines.map(plainLine), marks:W.marks, ix:W.ix, sidewalks:W.sidewalks, dividers:W.dividers, bar:[...W.bar].map(([k,v])=>[k,Math.round(v*10)/10]), lanes:[...W.lanes].map(([k,v])=>[k,[Math.round(v[0]*10)/10,Math.round(v[1]*10)/10]]), origin:W.origin, nextId:W.nextId, objs:W.objs.filter(o => o.sure !== false).map(({rays, shots, F, base, votes, at, ...o}) => o), path:W.path, alts:W.alts,
  cells:[...W.cells].map(([k,v])=>[k, Array.from(v, x=>Math.round(x*10)/10)])});
W.save = async () => { try{ const db=await idb(); await new Promise((res,rej)=>{const tx=db.transaction(ST,'readwrite'); tx.objectStore(ST).put(W.serialize(),W.key||'walk'); tx.oncomplete=res; tx.onerror=()=>rej(tx.error);}); }catch(e){} };
W.kvPut = async (k, v) => { try{ const db=await idb(); await new Promise((res,rej)=>{const tx=db.transaction(ST,'readwrite'); tx.objectStore(ST).put(v,k); tx.oncomplete=res; tx.onerror=()=>rej(tx.error);}); }catch(e){} };
W.kvGet = async (k) => { try{ const db=await idb(); return await new Promise((res,rej)=>{const r=db.transaction(ST).objectStore(ST).get(k); r.onsuccess=()=>res(r.result); r.onerror=()=>rej(r.error);}); }catch(e){ return null; } };
W.restore = (d) => {
    W.origin=d.origin; W.nextId=d.nextId||1; W.objs=d.objs||[]; W.path=d.path||[]; W.alts=d.alts||[];
    W.cells=new Map((d.cells||[]).map(([k,v])=>{ const a=new Float32Array(GTYPES.length); a.set(v.slice(0,GTYPES.length)); return [k,a]; })); W.lanes=new Map(d.lanes||[]);
    W.lines=Array.isArray(d.lines)?d.lines:[]; frozen=W.lines.slice(); pathStart=W.path.length;
    W.marks=Array.isArray(d.marks)?d.marks:[]; W.ix=Array.isArray(d.ix)?d.ix:[]; W.sidewalks=Array.isArray(d.sidewalks)?d.sidewalks:[]; W.dividers=Array.isArray(d.dividers)?d.dividers:[]; W.bar=new Map(d.bar||[]);
    W.dirty={cells:true,objs:true,path:true,terrain:true,lanes:true,lines:true,tiles:true,marks:true,ix:true,sidewalks:true,dividers:true}; W.rebucket();
};
W.load = async () => {
  W.lines = []; frozen = []; liveL.clear(); pathStart = 0; for (const t of W.tiles.values()) t.bm?.close?.(); W.tiles.clear(); W.clearTiles = true; W.dirty.lines = true;
  try{
    const db=await idb(); const d=await new Promise((res,rej)=>{const r=db.transaction(ST).objectStore(ST).get(W.key||'walk'); r.onsuccess=()=>res(r.result); r.onerror=()=>rej(r.error);});
    if(!d||d.v!==1) return false;
    W.origin=d.origin; W.nextId=d.nextId||1; W.objs=d.objs||[]; W.path=d.path||[]; W.alts=d.alts||[];
    W.restore(d); return true;
  }catch(e){ return false; }
};
W.clear = () => { W.marks=[]; W.ix=[]; W.sidewalks=[]; W.dividers=[]; W.bar.clear(); W.dirty.sidewalks=true; W.dirty.dividers=true; W.dirty.marks=true; W.dirty.ix=true; W.lines=[]; frozen=[]; pathStart=0; for (const t of W.tiles.values()) t.bm?.close?.(); W.tiles.clear(); W.tileQ=null; W.clearTiles=true; W.culs=[];
  (async()=>{ try{ const db=await idb(); const tx=db.transaction(ST,'readwrite'); tx.objectStore(ST).delete(IDBKeyRange.bound('tile:'+(W.key||'walk')+':','tile:'+(W.key||'walk')+':\uffff')); }catch(e){} })();
  W.origin=null; W.cells.clear(); W.lanes.clear(); W.medians=[]; W.objs=[]; W.path=[]; W.alts=[]; altGrid.clear(); W.nextId=1; offset=null; base0=null; W.dirty={cells:true,objs:true,path:true,terrain:true,lanes:true,lines:true,marks:true,ix:true,sidewalks:true,dividers:true}; W.save(); };

// GeoJSON export with real latitude/longitude.
W.geojson = () => {
  const F=[];
  if(!W.origin) return {type:'FeatureCollection',features:F};
  const ll=(e,n)=>{const p=W.toLatLon(e,n);return [+p.lon.toFixed(7),+p.lat.toFixed(7)];};
  if (W.path.length>1) F.push({type:'Feature',properties:{kind:'walk path'},geometry:{type:'LineString',coordinates:W.path.map(p=>ll(p[0],p[1]))}});
  for (const m of W.findMedians()) F.push({type:'Feature',properties:{kind:'median', fill:m.fills.join(' + '), area_m2:Math.round(m.area), trees:m.trees, island_circle:m.round},geometry:{type:'Point',coordinates:ll(m.e,m.n)}});
  // lane markings: one line per painted marking; observed and inferred stretches are separate features
  for (const L of W.lines){ const n=L.pts.length/2; let run=null;
    const push=()=>{ if(run && run.c.length>1) F.push({type:'Feature',properties:{kind:L.curb ? (L.soft ? 'edge of pavement' : 'curb') : 'lane marking', color:L.curb?null:(L.yellow?'yellow':'white'), style:L.curb ? (L.soft ? 'the pavement ends (no curb, no paint)' : 'curb edge (no paint)'):(L.dashed?'dashed':'solid'), inferred:!!run.inf, inferred_as:run.inf?(L.inferred||'gap fill'):null, confidence:L.conf, evidence:L.ev, in_intersection_guide:!!L.guide},geometry:{type:'LineString',coordinates:run.c}}); };
    for (let i=0;i<n;i++){ const inf=!!(L.inf&&L.inf[i]); if(!run||run.inf!==inf){ const keep=run&&run.c.length?run.c[run.c.length-1]:null; push(); run={inf,c:keep?[keep]:[]}; } run.c.push(ll(L.pts[i*2],L.pts[i*2+1])); }
    push(); }
  for (const k of W.marks) F.push({type:'Feature',properties:{kind:'road marking', marking:k.kind, direction:k.sub||null, text:k.text||null, color:k.yellow?'yellow':'white', length_m:k.ls, width_m:k.ld, heading_deg:Math.round(((k.hd*180/Math.PI)%360+360)%360)},geometry:{type:'Point',coordinates:ll(k.e,k.n)}});
  for (const x of W.ix){ const props = {kind: x.kind === 'roundabout' ? 'roundabout' : 'intersection', control: x.kind, shape: x.type, legs: x.legs.length,
      leg_headings_deg: x.legs.map(l => Math.round(((l.hd*180/Math.PI)%360+360)%360)), leg_widths_m: x.legs.map(l => +(+l.w).toFixed(1)), signals: x.signals.length, signs: x.signs.length, times_seen: x.seen || 1, evidence: x.why};
    if (x.kind === 'roundabout'){ props.radius_m = x.r; props.island_radius_m = x.island; }
    F.push({type:'Feature', properties: props, geometry: {type:'Point', coordinates: ll(x.e, x.n)}});
    if (x.poly && x.poly.length > 2) F.push({type:'Feature', properties: {kind: 'intersection area', of: x.id}, geometry: {type:'Polygon', coordinates: [x.poly.concat([x.poly[0]]).map(p => ll(p[0], p[1]))]}}); }
  for (const dv of W.dividers){ const c = []; for (let i=0;i<dv.pts.length;i+=2) c.push(ll(dv.pts[i], dv.pts[i+1]));
    F.push({type:'Feature', properties:{kind:'divider', divider:dv.kind, surface:dv.fill, side_of_route:dv.side, width_m:+(dv.w.reduce((a,b)=>a+b,0)/dv.w.length).toFixed(1), offset_m:dv.offset, length_m:dv.len}, geometry:{type:'LineString', coordinates:c}}); }
  for (const w of W.sidewalks){ const c = []; for (let i=0;i<w.pts.length;i+=2) c.push(ll(w.pts[i], w.pts[i+1]));
    F.push({type:'Feature', properties:{kind:'sidewalk', side_of_route:w.side, width_m:+(w.w.reduce((a,b)=>a+b,0)/w.w.length).toFixed(1), curb_offset_m:w.curb, length_m:w.len}, geometry:{type:'LineString', coordinates:c}}); }
  for (const c of W.findCulDeSacs()) F.push({type:'Feature',properties:{kind:'cul-de-sac', radius_m:+c.r.toFixed(1)},geometry:{type:'Point',coordinates:ll(c.e,c.n)}});
  if (!W.lines.length) for (const [k,v] of W.lanes){ const t=W.laneType(v); if(!t) continue; const [i,j]=k.split(',').map(Number); F.push({type:'Feature',properties:{kind:'lane line',color:t},geometry:{type:'Point',coordinates:ll((i+.5)*LANE,(j+.5)*LANE)}}); }
  for (const ob of W.real()) F.push({type:'Feature',properties:{kind:ob.o, name:ob.label||null, text:ob.text||null, width_m:+(+ob.w).toFixed(2), height_m:+(+ob.h).toFixed(2), sightings:ob.c, tagged_by_hand:ob.manual},geometry:{type:'Point',coordinates:ll(ob.e,ob.n)}});
  for (const [k,v] of W.cells){ const t=W.cellType(v); if(!t) continue; const [i,j]=k.split(',').map(Number);
    F.push({type:'Feature',properties:{kind:'ground',surface:t},geometry:{type:'Polygon',coordinates:[[ll(i*CELL,j*CELL),ll((i+1)*CELL,j*CELL),ll((i+1)*CELL,(j+1)*CELL),ll(i*CELL,(j+1)*CELL),ll(i*CELL,j*CELL)]]}}); }
  return {type:'FeatureCollection',features:F};
};

window.World = W;
}

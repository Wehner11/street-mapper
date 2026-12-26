// App: modes, sensors, the mapping loop, the camera view, and the controls.
{
const $ = id => document.getElementById(id);
const V = Vision, W = World, M3 = Map3D;
const D2R = Math.PI/180;

// ---------- modes ----------
const ICON = {
  walk: '<circle cx="13" cy="4" r="2"/><path d="m9 21 2-6 3 3v3M7 12l3-4h4l2 4M11 15l1-7"/>',
  car: '<path d="M5 16h14M5 16v-3l2-5h10l2 5v3M5 16v2M19 16v2"/><circle cx="8" cy="13" r=".8"/><circle cx="16" cy="13" r=".8"/>',
  side: '<rect x="3" y="5" width="18" height="12" rx="3"/><path d="M3 11h18M10 17v3h4v-3"/>',
};
const MODES = {
  walk: {name:'Walking', h:1.35, maxG:16, maxO:30, lanes:true, det:2,
    card:'Held at chest height, facing ahead',
    art:'<svg viewBox="0 0 84 60"><circle cx="30" cy="12" r="5"/><path d="M30 17v18l-6 18M30 35l6 18M30 22l12 4"/><rect x="42" y="20" width="6" height="11" rx="1.5"/><path d="M50 26h28" stroke-dasharray="3 3"/></svg>'},
  car: {name:'Car', h:1.25, maxG:30, maxO:45, lanes:true, det:3,
    card:'On the windshield, facing the road',
    art:'<svg viewBox="0 0 84 60"><path d="M6 44h72M10 44v-9l9-15h38l12 15v9"/><path d="M22 22l-6 13h22V22Z"/><rect x="40" y="23" width="5" height="9" rx="1"/><path d="M46 28h34" stroke-dasharray="3 3"/></svg>'},
  side: {name:'Side window', h:1.2, maxG:14, maxO:35, lanes:false, det:3,
    card:'Facing out a side window',
    art:'<svg viewBox="0 0 84 60"><rect x="8" y="10" width="44" height="34" rx="6"/><path d="M8 27h44"/><rect x="38" y="20" width="6" height="11" rx="1.5"/><path d="M44 26h36" stroke-dasharray="3 3"/></svg>'},
};

const set = { mode:'car', side:'left', hs:{walk:1.35, car:1.25, side:1.2}, dash:0, fov:66, tilt:18, exag:2, night:'auto', showSeg:false, showGrid:false, showLeg:false, debugOv:false, useDet:true };
try { const s = JSON.parse(localStorage.getItem('sm-settings')||'{}'); Object.assign(set, s, {hs:Object.assign(set.hs, s.hs||{})}); } catch(e){}
// one setting for all the AI debug drawing (scene colours, grid, glare/dash shading, lane fill); off = clean camera feed
set.showSeg = set.showGrid = set.showLeg = !!set.debugOv;
const saveSet = () => { try{ localStorage.setItem('sm-settings', JSON.stringify(set)); }catch(e){} };
const mode = () => MODES[set.mode];
const yaw = () => set.mode==='side' ? (set.side==='left' ? -Math.PI/2 : Math.PI/2) : 0;

const video = document.createElement('video');
video.muted = true; video.playsInline = true; video.setAttribute('playsinline','');
const cv = $('camv'), g = cv.getContext('2d');
const maskCv = document.createElement('canvas'), maskG = maskCv.getContext('2d');
const canFilter = 'filter' in g;

const S = {
  running:false, source:null,
  fix:null, pos:{e:0,n:0,alt:null}, vel:{e:0,n:0}, fixT:0, speed:0,
  compass:null, travel:0, travelOk:false,
  pitch:set.tilt*D2R, roll:0, tiltOk:false,
  seg:null, marks:[], dets:[], laneDots:[], lanes:[], segMs:0, detMs:0, frames:0, walked:0,
  watch:null, wake:null, iter:0, track:null, torch:false,
};

// ---------- helpers ----------
let msgT;
function say(t, ms=2800){ const m=$('msg'); m.textContent=t; m.classList.add('show'); clearTimeout(msgT); msgT=setTimeout(()=>m.classList.remove('show'), ms); }
const fmtArea = m2 => m2>=1000 ? (m2/1000).toFixed(1)+'k m²' : Math.round(m2)+' m²';
const angDiff = (a,b) => Math.atan2(Math.sin(a-b), Math.cos(a-b));

// ---------- views ----------
// home = the start screen (how is the phone placed + Start); the floating header is hidden there
const syncHome = () => document.body.classList.toggle('home', !$('camSec').hidden && !$('intro').hidden);
function showTab(map){
  $('tabCam').setAttribute('aria-pressed', !map); $('tabMap').setAttribute('aria-pressed', map);
  $('camSec').hidden = map; $('mapSec').hidden = !map; M3.visible = map; syncHome();
  if (map){ M3.resize(); status(); renderCounts(true); }
}
$('tabCam').onclick = () => showTab(false);
$('tabMap').onclick = () => showTab(true);
$('mini').onclick = () => showTab(true);
const syncViewBtns = () => { $('follow').setAttribute('aria-pressed', M3.follow && !M3.top); $('topdown').setAttribute('aria-pressed', M3.top); };
M3.onFree = syncViewBtns;
$('follow').onclick = () => { M3.top = false; M3.follow = true; syncViewBtns(); };
$('topdown').onclick = () => { M3.setTop(!M3.top); syncViewBtns(); };
$('whole').onclick = () => { if (!M3.fit()) say('Nothing is mapped yet.'); syncViewBtns(); };

const LEG = [['Road','#5a6068'],['Sidewalk','#f2f5f3'],['Lane line','#ffd23c'],['Grass/dirt','#5cc858'],['Tree','#28e678'],['Building','#78aaff'],['Pole','#ffd23c'],['Sign','#ff5ac8'],['Traffic light','#ff3c3c'],['Vehicle','#b18cff']];
$('legend').innerHTML = LEG.map(([n,c])=>`<span><i style="background:${c}"></i>${n}</span>`).join('');

// ---------- mode picker ----------
function renderModes(){
  const order = ['car', 'walk', 'side'];
  for (const id of ['modes', 'homeModes'])
    $(id).innerHTML = order.map(k => { const m = MODES[k]; return `<button type="button" class="mcard" data-m="${k}" aria-pressed="${set.mode===k}">${m.art}<div><b>${m.name}</b><span>${m.card}</span></div><i></i></button>`; }).join('');
  $('sideRow').hidden = $('homeSide').hidden = set.mode!=='side';
  for (const id of ['sideSeg', 'homeSide']) for (const b of $(id).children) b.setAttribute('aria-pressed', b.dataset.v===set.side);
}
const feet = m => { const i = Math.round(m*39.37); return `${Math.floor(i/12)} ft ${i%12} in`; };
function applyMode(){
  $('modeIco').innerHTML = ICON[set.mode]; $('modeName').textContent = set.mode==='side' ? (set.side==='left'?'Left window':'Right window') : mode().name;
  $('camH').value = set.hs[set.mode]; $('hOut').textContent = feet(+set.hs[set.mode]);
  M3.setMode(set.mode); renderModes();
}
$('modeBtn').onclick = () => { renderModes(); $('modeDlg').showModal(); };
$('modes').onclick = $('homeModes').onclick = e => { const b = e.target.closest('.mcard'); if (!b) return; set.mode = b.dataset.m; saveSet(); applyMode(); };
$('sideSeg').onclick = $('homeSide').onclick = e => { const v = e.target.dataset?.v; if (!v) return; set.side = v; saveSet(); applyMode(); };
for (const d of document.querySelectorAll('dialog')) d.addEventListener('click', e => { if (e.target === d) d.close(); });   // tap outside closes a sheet

// ---------- settings ----------
const rng = [['dash','dash','dOut',v=>v? v+'%' : 'Auto'],['fov','fov','fOut',v=>v+'°'],['tilt','tilt','tOut',v=>v+'°'],['exag','exag','xOut',v=>'×'+v]];
for (const [id,k,out,f] of rng){ const el=$(id); el.value=set[k]; $(out).textContent=f(+el.value);
  el.oninput = () => { set[k]=+el.value; $(out).textContent=f(set[k]); if(k==='exag') M3.setExag(set.exag); if(k==='tilt'&&!S.tiltOk) S.pitch=set.tilt*D2R; saveSet(); }; }
$('camH').oninput = () => { set.hs[set.mode] = +$('camH').value; $('hOut').textContent = feet(set.hs[set.mode]); saveSet(); };
if (set.recSound === undefined) set.recSound = true;
for (const k of ['debugOv','useDet','recSound']){ $(k).checked=set[k]; $(k).onchange=()=>{ set[k]=$(k).checked; set.showSeg = set.showGrid = set.showLeg = !!set.debugOv; saveSet(); $('legend').hidden=!set.showLeg; $('hudBox').hidden=!set.debugOv; }; }
$('legend').hidden = !set.showLeg; $('hudBox').hidden = !set.debugOv;
function applyNight(){ V.night.force = set.night==='on' ? true : set.night==='off' ? false : null; for (const b of $('nightSeg').children) b.setAttribute('aria-pressed', b.dataset.v===set.night); }
$('nightSeg').onclick = e => { const v = e.target.dataset?.v; if (!v) return; set.night = v; saveSet(); applyNight(); };
const showCam = () => { for (const b of $('camSeg').children) b.setAttribute('aria-pressed', (b.dataset.v==='wide') === !!set.wide); }; showCam(); $('camSeg').onclick = e => { const v = e.target.dataset?.v; if (!v) return; set.wide = v==='wide'; saveSet(); showCam(); if (S.running && S.source==='live') say('Used from the next time you press Start'); };
$('set').onclick = () => $('dlg').showModal();
$('clr').onclick = e => { e.preventDefault(); if ($('clr').dataset.armed){ W.clear(); delete $('clr').dataset.armed; $('clr').textContent='Clear map'; say('Map cleared'); renderCounts(true); }
  else { $('clr').dataset.armed=1; $('clr').textContent='Tap again to clear'; setTimeout(()=>{ delete $('clr').dataset.armed; $('clr').textContent='Clear map'; }, 3000); } };
async function offerFile(name, type, txt){
  // iPhone: the share sheet (Save to Files, AirDrop, Messages) is what works; a download link is often ignored
  try { const f = new File([txt], name, {type: type === 'application/geo+json' ? 'application/json' : type});
    if (navigator.canShare?.({files: [f]})){ try { await navigator.share({files: [f], title: name}); return true; } catch(e){ if (e.name === 'AbortError') return false; } } } catch(e){}
  try { const a=document.createElement('a'); a.href=URL.createObjectURL(new Blob([txt],{type})); a.download=name; document.body.appendChild(a); a.click(); a.remove(); return true; }
  catch(e){ try{ await navigator.clipboard.writeText(txt); say('Copied to the clipboard instead'); }catch(e2){ say('Saving files is blocked here'); } return false; }
}
const today = () => new Date().toLocaleDateString('en-CA');
$('exp').onclick = async e => { e.preventDefault();
  // a map made from a video has no GPS: export it anyway, placed at 0°,0° with "georeferenced": false (shapes and sizes are real, the place isn't)
  const local = !W.origin; if (local) W.origin = {lat: 0, lon: 0};
  let gj; try { gj = W.geojson(); } catch(err){ console.warn(err); say('Export failed: ' + err.message); if (local) W.origin = null; return; }
  if (local){ W.origin = null; gj.georeferenced = false; gj.note = 'Made from a video without GPS: positions are metres from the start, placed at 0,0.'; }
  if (!gj.features.length){ say('Nothing mapped yet'); return; }
  if (await offerFile('street-map-'+today()+'.geojson','application/geo+json',JSON.stringify(gj))) say(local ? 'Map exported (from a video: no real location)' : 'Map exported as GeoJSON'); };
$('bak').onclick = async e => { e.preventDefault(); if (await offerFile('street-map-backup-'+today()+'.json','application/json',JSON.stringify(W.serialize()))) say('Backup saved. Load it on any device to continue this map.'); };
$('res').onclick = e => { e.preventDefault(); $('bfile').click(); };
$('bfile').onchange = async () => {
  const f = $('bfile').files[0]; if (!f) return;
  try { const d = JSON.parse(await f.text()); if (d.v!==1) throw 0; W.open(d); say(await W.save() ? 'Backup loaded' : 'Backup loaded, but this phone could not save it: ' + noSave()); renderCounts(true); status(); }
  catch(e){ say('That file is not a Street mapper backup'); }
  $('bfile').value='';
};

// ---------- sensors ----------
function onOrient(ev){
  if (ev.beta==null || S.source!=='live') return;
  const b=ev.beta*D2R, gm=(ev.gamma||0)*D2R;
  const pitch = Math.asin(Math.max(-1,Math.min(1,Math.cos(b)*Math.cos(gm))));
  let roll = Math.atan2(Math.cos(b)*Math.sin(gm), Math.sin(b)) - (screen.orientation?.angle ?? window.orientation ?? 0)*D2R;
  const k = set.mode==='walk' ? 0.3 : 0.12;            // heavier smoothing against car vibration
  S.pitch += (pitch-S.pitch)*k; S.roll = CALIB.wrap(S.roll + angDiff(roll,S.roll)*k); S.tiltOk = true;
  // slow average of the sensor: speeding up, braking and hills lean "gravity" for seconds at a time; only the
  // quick part (bumps) is used on top of the road's horizon once that is known
  S.pitchSlow = S.pitchSlow == null ? S.pitch : S.pitchSlow + (S.pitch - S.pitchSlow)*0.01;
  let hd = null;
  if (ev.webkitCompassHeading!=null) hd = ev.webkitCompassHeading*D2R;
  else if (ev.absolute && ev.alpha!=null){
    const a=ev.alpha*D2R;
    hd = Math.atan2(-Math.sin(gm)*Math.cos(a) - Math.cos(gm)*Math.sin(b)*Math.sin(a), -Math.sin(gm)*Math.sin(a) + Math.cos(gm)*Math.sin(b)*Math.cos(a));
  }
  if (hd!=null) S.compass = S.compass==null ? hd : S.compass + angDiff(hd,S.compass)*0.15;
  if (ev.alpha!=null && !(S.att && ev.absolute && !S.att.abs)){ S.att = {a:ev.alpha, b:ev.beta, g:ev.gamma||0, t:performance.now(), abs:!!ev.absolute}; NAV.turn(S.att.t, NAV.look(S.att.a, S.att.b, S.att.g), NAV.up(S.att.b, S.att.g)); }   // every turn, at once (one kind of event only: their zeros differ)
}
addEventListener('devicemotion', ev => { const t = performance.now(); if (S.source!=='live' || !S.att || t - S.att.t > 2000) return;   // speeding up, braking, tilting, at once (the attitude of the same moment comes right behind; after a busy moment of the page the last one is old)
  const G = ev.accelerationIncludingGravity, r = ev.rotationRate, a = ev.acceleration;
  if (G && G.x!=null && r && r.alpha!=null){ if (set.mode==='side') NAV.aim = yaw();   /* (out of a side window, ahead is a quarter turn from where the phone looks) */ NAV.sense(t, [G.x, G.y, G.z], [r.alpha, r.beta, r.gamma], S.att.b, S.att.g); }
  else if (a && a.x!=null) NAV.push(t, a.x, a.y, a.z, S.att.a, S.att.b, S.att.g); });
// The mount leans the phone sideways by the same amount all drive long, while the road under the car slopes this way and
// that: so the lean against the road is the long average, plus the quick part (bumps).
NAV.onFelt = t => { if (S.source==='live') leanNote(t); };
function leanNote(t){
  const q = NAV.tilt(t); if (!q) return; const L = S.leanS || (S.leanS = {t, slow: q.roll, avg: q.roll, w: 0}), dt = Math.min(0.2, (t - L.t)/1000); L.t = t; if (!(dt > 0)) return;
  if (Math.abs(angDiff(q.roll, L.avg)) > 0.3){ L.slow = L.avg = q.roll; L.w = 0; }                               // the phone was turned in its mount
  L.slow += (q.roll - L.slow)*Math.min(1, dt/2.5); const v = S.speed||0; if (v > 3 && Math.abs(NAV.rate()*v) < 0.8 || L.w < 1){ L.w = Math.min(90, L.w + dt); L.avg += (q.roll - L.avg)*Math.min(1, dt/Math.max(0.5, L.w)); }
  L.now = L.avg + (q.roll - L.slow);
}
addEventListener('deviceorientationabsolute', onOrient);
addEventListener('deviceorientation', onOrient);

function onFix(p){
  DP.gps(p.coords, p.timestamp);   // the drive pack keeps every fix, even poor ones
  const c = p.coords; if (c.accuracy > 60){ status(); return; }
  const L = W.toLocal(c.latitude, c.longitude);
  W.ensureDEM(c.latitude, c.longitude);
  const now = performance.now();
  if (set.mode!=='walk'){   // driving: GPS + motion sensors (nav.js)
    const lag = Date.now() - p.timestamp; NAV.fix(now - (lag >= 0 && lag < 5000 ? lag : 500), now, L.e, L.n, c.accuracy, c.speed, c.heading!=null && c.heading>=0 ? c.heading*D2R : null);
    const q = NAV.at(now); if (S.fix && S.running) S.walked += Math.min(200, Math.hypot(q.e-S.pos.e, q.n-S.pos.n));
    S.pos.e = q.e; S.pos.n = q.n; S.speed = q.v; const h = NAV.heading(now); if (h != null){ S.travel = h; S.travelOk = true; }
  } else {
    if (!S.fix){ S.pos.e=L.e; S.pos.n=L.n; }
    else {
      const pred = predict(now), k = Math.min(0.6, Math.max(0.2, 6/c.accuracy)), pe=pred.e, pn=pred.n;
      // a position far from this fix is stale (an earlier map's origin, a long pause): jump to the fix, never slide
      // across from it (that once drew a 7 km "walk" at the start of a recording)
      if (Math.hypot(L.e-pe, L.n-pn) > Math.max(40, c.accuracy*3)){ S.pos.e = L.e; S.pos.n = L.n; S.vel = {e:0, n:0}; }
      else { S.pos.e = pe + (L.e-pe)*k; S.pos.n = pn + (L.n-pn)*k;
        if (S.running) S.walked += Math.hypot(S.pos.e-S.last.e, S.pos.n-S.last.n); }
    }
    S.last = {e:S.pos.e, n:S.pos.n};
    S.speed = c.speed!=null && !isNaN(c.speed) ? c.speed : (S.lastFix ? Math.hypot(L.e-S.lastFix.e, L.n-S.lastFix.n)/Math.max(0.5,(now-S.lastFix.t)/1000) : 0);
    S.lastFix = {e:L.e, n:L.n, t:now};
    if (c.speed!=null && c.speed > 0.7 && c.heading!=null && !isNaN(c.heading)){ const h=c.heading*D2R; S.vel = {e:Math.sin(h)*c.speed, n:Math.cos(h)*c.speed}; S.travel = S.travelOk ? S.travel + angDiff(h,S.travel)*0.6 : h; S.travelOk = true; }
    else S.vel = {e:0,n:0};
  }
  S.fixT = now;
  if (c.altitude!=null) S.pos.alt = S.pos.alt==null ? c.altitude : S.pos.alt + (c.altitude-S.pos.alt)*0.2;
  S.fix = {acc:c.accuracy, t:Date.now()};
  REC.gps({t:Date.now(), lat:+c.latitude.toFixed(7), lon:+c.longitude.toFixed(7), acc:Math.round(c.accuracy), alt:c.altitude!=null?Math.round(c.altitude*10)/10:null, speed:c.speed!=null?Math.round(c.speed*10)/10:null, heading:c.heading!=null&&!isNaN(c.heading)?Math.round(c.heading):null});
  if (S.running){ const alt = c.altitude!=null && (c.altitudeAccuracy??99) < 25 ? S.pos.alt : null; if (now - (S.wayT || -1e9) > 1500) W.addPath(S.pos.e, S.pos.n, alt); else if (alt != null) W.addAlt(S.pos.e, S.pos.n, alt); }
  status();
}
// Where are we between GPS fixes? They come about once a second; a car moves 25 m in that time.
const driving = () => S.source==='live' && set.mode!=='walk' && NAV.ok();
// The way driven is noted every 2 m, not just at each fix (25 m apart at speed): where the lines are put on the map, or else where the sensors say
// Where the lines are put is known for the moment of the last picture (up to a second ago on a slow phone); from there on the sensors say how far the car has come. Never backwards: a way
// that jumps back and forth looks like many streets.
function wayOn(now){ if (!S.running || !driving()) return; const g = NAV.at(now); if (!g) return; let e = g.e, n = g.n; const q = set.mode==='car' && Post.on ? Post.pose : null;
  if (q && q.t != null && now/1000 - q.t < 3){ const a = NAV.at(q.t*1000); if (a){ e += q.e - a.e; n += q.n - a.n; } }
  const l = W.path[W.path.length-1], h = g.hd; S.wayT = now; if (l && h != null && Date.now() - l[3] < 3000 && (e - l[0])*Math.sin(h) + (n - l[1])*Math.cos(h) < 0) return; W.addPath(e, n, null, 2); }
function predict(now){ if (driving()) return NAV.at(now); const dt = Math.min(2, (now - S.fixT)/1000); return {e:S.pos.e + S.vel.e*dt, n:S.pos.n + S.vel.n*dt}; }
// Direction the camera looks, in radians clockwise from north.
function camHeading(){
  if (S.source==='video') return 0;
  if (set.mode==='walk'){ if (S.compass!=null) return S.compass; return S.travelOk ? S.travel : 0; }
  if (driving()){ const h = NAV.heading(performance.now()); if (h != null) return h + yaw(); }
  if (S.travelOk) return S.travel + yaw();
  return S.compass ?? 0;
}
function travelHeading(t = performance.now()){ if (driving()){ const h = NAV.heading(t); if (h != null) return h; } return set.mode==='walk' ? camHeading() : (S.travelOk ? S.travel : camHeading()-yaw()); }

// ---------- start / stop ----------
const SHOOT = {width:{ideal:1920}, height:{ideal:1080}, frameRate:{ideal:60}}, WIDE = 105.4;   // degrees the iPhone's second back camera sees along the long side (its makers' figure for the straightened picture; lens.js measures the rest)
// The second back camera sees almost twice as wide as the usual one: the road beside the car comes into view much closer, and curbs are far easier to see there.
// Safari gives it as half the zoom of its usual back camera, on some phones as a camera of its own. Nothing back: this phone has none, or it can't be had.
async function widen(stream){ const tr = stream.getVideoTracks()[0]; try { const c = tr.getCapabilities?.() || {}; if (c.zoom && c.zoom.min <= 0.55){ await tr.applyConstraints({...SHOOT, advanced:[{zoom:0.5}]}); if ((tr.getSettings().zoom || 1) < 0.6) return stream; } } catch(e){ console.warn('wide camera', e); }
  try { const d = (await navigator.mediaDevices.enumerateDevices()).find(q => q.kind==='videoinput' && /ultra.?wide/i.test(q.label)); stream.getTracks().forEach(t => t.stop()); return d ? await navigator.mediaDevices.getUserMedia({audio:false, video:{deviceId:{exact:d.deviceId}, ...SHOOT}}) : null; } catch(e){ console.warn('wide camera', e); return null; } }
// How wide this phone's cameras really see, measured against the gyroscope on earlier drives (lens.js): a factor on the focal length, for each camera and picture size
const lensKey = () => `${S.wide ? 'wide' : 'back ' + set.fov} ${Math.max(video.videoWidth, video.videoHeight)}`;
function loadLens(){ S.lens = null; if (S.source!=='live') return; S.lensK = 1; try { const m = JSON.parse(localStorage.getItem('sm-lens') || '{}')[lensKey()]; if (m && m.k > 0.6 && m.k < 1.6) S.lensK = m.k; } catch(e){} }
function saveLens(){ const g = S.lens && S.source==='live' ? S.lens.get() : null; S.lens = null; if (!g) return; let all = {}; try { all = JSON.parse(localStorage.getItem('sm-lens') || '{}') || {}; } catch(e){} const k = lensKey(), was = all[k]; all[k] = LENS.better(was, S.lensK, g) || was; DP.note({lens: {camera: k, used: S.lensK, k: +g.k.toFixed(4), sd: +g.sd.toFixed(4), aim: +g.aim.toFixed(4), arm: +g.arm.toFixed(2), n: g.n, left: g.left, right: g.right, next: all[k]}}); try { localStorage.setItem('sm-lens', JSON.stringify(all)); } catch(e){} }
async function startLive(){
  try { if (typeof DeviceOrientationEvent!=='undefined' && DeviceOrientationEvent.requestPermission) await DeviceOrientationEvent.requestPermission(); } catch(e){}
  let stream;
  try { stream = await navigator.mediaDevices.getUserMedia({audio:false, video:{facingMode:{ideal:'environment'}, ...SHOOT}}); S.wide = false; if (set.wide){ const w = await widen(stream); stream = w || await navigator.mediaDevices.getUserMedia({audio:false, video:{facingMode:{ideal:'environment'}, ...SHOOT}}); S.wide = !!w; if (!w) say('The wide camera can’t be used here. Mapping with the normal one.', 5000); } }
  catch(e){ say(e?.name==='NotAllowedError' ? 'The camera is blocked. Allow it in Settings, Apps, Safari, Camera, then reload this page.' : 'No camera available here. You can tap Use a video instead.', 6500); return false; }
  await tidyUp(); await swapMap('walk');
  NAV.reset(); S.fix = null; S.att = null; S.source='live'; video.srcObject = stream; await video.play().catch(()=>{});
  S.track = stream.getVideoTracks()[0];
  const caps = S.track.getCapabilities?.() || {};
  $('torch').hidden = !caps.torch;
  if (navigator.geolocation) S.watch = navigator.geolocation.watchPosition(onFix, e=>{ if(e.code===1) say('Location is blocked. Allow location for this page to map.', 6000); }, {enableHighAccuracy:true, maximumAge:0, timeout:30000});
  else say('No GPS available here', 4000);
  try { S.wake = await navigator.wakeLock?.request('screen'); } catch(e){}
  if (set.drivePack !== false){
    // sound helps too (rumble strips, bridge joints, gravel): recorded into the drive video only, never played or analysed live
    let recStream = stream;
    if (set.recSound !== false){ try { const mic = await navigator.mediaDevices.getUserMedia({audio:{echoCancellation:false, noiseSuppression:false, autoGainControl:false}}); S.mic = mic; recStream = new MediaStream([...stream.getVideoTracks(), ...mic.getAudioTracks()]); } catch(e){ say('No microphone access: the drive video will have no sound.', 4000); } }
    const z = S.track.getSettings?.() || {}, ok = await DP.start(recStream, {mode:set.mode, side:set.side, sound: recStream !== stream, settings:set, camera:{label: S.track.label || '', wide: S.wide, zoom: z.zoom ?? null, zooms: caps.zoom ? [caps.zoom.min, caps.zoom.max] : null, width: z.width || null, height: z.height || null, fps: z.frameRate || null}}); if (!ok) say('Drive video can’t be recorded on this browser; GPS and sensors still are.', 4500); }
  return true;
}
$('torch').onclick = async () => { S.torch = !S.torch; try { await S.track.applyConstraints({advanced:[{torch:S.torch, ...(S.wide ? {zoom:0.5} : {})}]}); $('torch').setAttribute('aria-pressed', S.torch); } catch(e){ say('The light can’t be turned on here'); } };
function stopAll(){
  S.running=false; Engine.setRunning(false); try { saveLens(); } catch(e){ console.warn('lens', e); } DP.note({engine: Engine.report(), speed: speeds()}); DP.stop().then(() => { if (DP.log) $('dpNote').textContent = 'The drive is saved on this phone. Sharing it sends two files, the video and its sensor file.'; });
  if (video.srcObject){ video.srcObject.getTracks().forEach(t=>t.stop()); video.srcObject=null; }
  if (S.mic){ S.mic.getTracks().forEach(t=>t.stop()); S.mic = null; }
  if (S.source==='video') video.pause();
  if (S.watch!=null) navigator.geolocation.clearWatch(S.watch); S.watch=null;
  try{ S.wake?.release(); }catch(e){} S.wake=null; $('torch').hidden = true;
  for (const f of [() => { if (S.ground){ S.ground.later(S.curbs && roadThen, true); W.walkSeen = W.walkSeen.concat(S.ground.walks()); } }, () => { if (S.feet) S.feet.later(S.curbs && roadThen, true); }, () => { if (S.curbs) Post.late(S.curbs.give(true), true); }, () => { if (S.carpet && S.curbs) Post.carpet(S.carpet.give(roadThen, true, 1e9)); }]) try { f(); } catch(e){ console.warn('last looks', e); }   // (whatever goes wrong here, the map is saved)
  S.ground = S.feet = S.curbs = S.carpet = null;
  saveDash(); if (set.mode==='walk') walkRefresh(true); const saved = W.save(); if (set.mode==='car') Post.end(); $('goTxt').textContent='Start'; $('go').classList.remove('on');
  $('intro').hidden = false; showTab(true); status(); return saved;   // the result is the map: go straight to it
}
$('go').onclick = async () => {
  if (S.running){ stopAll().then(ok => say(ok ? 'Saved on this phone' : 'Not saved: ' + noSave() + ' Share the drive before you close this page.', ok ? undefined : 12000)); return; }
  $('go').disabled = true; const ok = await startLive(); $('go').disabled = false;
  if (ok) begin();
};
function begin(){
  S.running=true; S.shown = S.limit = null; $('seen').replaceChildren(); S.dTiltT = null; S.ground = S.feet = V.whole = null; S.segN = 0; Engine.setRunning(true); S.gapMax = 0; S.speedT = performance.now(); W.walking = set.mode==='walk'; S.iter=0; S.sizeSet = false; S.level = S.mnt = S.curbs = S.carpet = S.plane = S.know = null; S.aimed = false; S.aimY = null; S.aim0 = null; Post.early = false; S.leanS = null; S.levelT = null; S.road = null; S.roadT = null; S.roadE = null; S.roadNew = false; S.vpH = []; S.vpUs = []; S.vpOut = []; S.egoVs = []; S.egoVT = 0; S.vpYaw = null; V.vpU = null; S.calHs = []; S.calH = null; S.calT = null; S.vpPitch = null; $('intro').hidden=true; V.resetLanes(); V.resetGlare(); S.dashA = 0; V.dashV = 0; V.dashProf = null; S.dashP = null; S.dashG = null;
  loadLens(); SHOT.bad = 0; SHOT.d.length = 0; S.mountH = set.mode==='car' && S.source==='live' ? loadMount() : null; if (S.mountH) S.calH = S.mountH;
  V.resetLaneAI?.(); $('goTxt').textContent='Stop'; $('go').classList.add('on'); showTab(false); status();
  Post.turned = NAV.turned; Post.path = S.source==='live' && set.mode==='car' ? NAV.at : null; Post.begin(S.source, S.source==='video' ? S.start : {e:S.pos.e, n:S.pos.n}, S.source==='video' ? 0 : travelHeading(), yaw());
  loop(); laneLoop(); laneAILoop(); egoLoop(); opLoop(); if (S.source==='live') SignWatch.start({S, V, get set(){ return set; }, video, camModel, poseNow, baseNow, settle, freeze, integrateSL});
}
$('vid').onclick = () => $('file').click();
$('file').onchange = async () => {
  const fs = [...$('file').files], f = fs.find(x => !/\.json$/i.test(x.name) && x.type !== 'application/json');
  const jf = fs.find(x => /\.json$/i.test(x.name) || x.type === 'application/json');
  if (!f){ if (jf) say('Pick the drive video and its .json file together.', 4000); $('file').value=''; return; }
  if (S.running) stopAll();
  // a drive pack (video + its GPS/sensor file): the route follows the real GPS
  let pack = null; if (jf){ try { pack = JSON.parse(await jf.text()); if (pack.kind !== 'street-mapper-drive' || !Array.isArray(pack.gps)) pack = null; } catch(e){ pack = null; } }
  await tidyUp(); await swapMap(pack ? 'pack' : 'video');
  S.track = null;
  if (pack){ const fx = pack.gps.filter(g => g[2] != null && g[3] != null && (g[4] == null || g[4] < 40));
    if (fx.length >= 2){ if (W.origin){ const o = W.toLocal(fx[0][2], fx[0][3]); if (Math.hypot(o.e, o.n) > 3000){ W.clear(); W.origin = null; } }
      if (pack.meta && pack.meta.mode && pack.meta.mode !== set.mode){ set.mode = pack.meta.mode; if (pack.meta.side) set.side = pack.meta.side; saveSet && saveSet(); applyMode && applyMode(); }
      S.track = buildTrack(fx); } }
  S.source='video'; { const c = pack && pack.meta && pack.meta.camera, k = pack && pack.lens && pack.lens.next && +pack.lens.next.k; S.wide = !!(c && c.wide); S.lensK = k > 0.6 && k < 1.6 ? k : 1; } S.pitch=(set.mode==='car' ? 2 : set.tilt)*D2R; S.roll=0; S.tiltOk=false; S.travel=0; S.travelOk=true;   // a dashcam video starts near level until the road's horizon is found
  const last = W.path[W.path.length-1]; S.start = last ? {e:last[0], n:last[1]+3} : {e:0,n:0};
  S.vDist = 0; S.vT = null; S.stopH = []; S.vStopped = false; S.vStopT = null; S.k1 = null; S.lensG = []; S.lensN = 0;
  S.pos = {e:S.start.e, n:S.start.n, alt:null}; S.vel={e:0,n:0}; S.fix={acc:0,t:Date.now()};
  video.srcObject = null; video.src = URL.createObjectURL(f); video.loop=false;
  video.onended = null; video.pause();
  await new Promise(r => { if (video.readyState>=1) r(); else video.onloadedmetadata = r; });
  S.vstep = 0.2; S.autoTilt = []; await seekTo(0);
  if (S.track){ const p0 = trackAt(0); S.start = {e:p0.e, n:p0.n}; S.pos = {e:p0.e, n:p0.n, alt:null}; S.travel = p0.hd; S.travelOk = true;
    say(`Drive pack: the route follows its ${S.track.length} GPS fixes.`, 5000); begin(); $('file').value=''; return; }
  say(set.mode==='car' ? 'Videos have no GPS, so the route follows the lane lines.' : 'Videos have no GPS, so the route is drawn as a straight line.', 5000);
  begin(); $('file').value='';
};
async function swapMap(key){
  await W.loaded(); if (W.key === key && W.unread !== key) return;
  if (W.key && W.key !== key) await W.save();
  W.key = key; await W.load(); if (W.unread) say(UNREAD, 9000);
}
// The map could not be saved while driving: make room for it if the storage is full, and say so (once a minute, not at every try).
let troubleT = -1e9; function saveTrouble(){ if (!W.saveError && !W.unread || performance.now() - troubleT < 60000) return; troubleT = performance.now(); if (/Quota/.test(W.saveError || '') && DP.on && !DP.full){ DP.makeRoom().then(() => W.save()); return; } say('The map is not being saved: ' + noSave(), 8000); }
DP.onfull = () => say('This phone has no room left: the drive video ends here, the map goes on. Old drives can be deleted in Settings.', 9000);
const UNREAD = 'The map saved on this phone cannot be read right now. It is kept, but nothing new is saved to it. Close this page and open it again.';
const noSave = () => W.unread ? 'the old map cannot be read.' : /Quota/.test(W.saveError || '') ? 'its storage is full.' : 'its storage does not answer.';
// The last drive is still being cleaned up: a new one has to wait for that, or its lines would be mixed up with it.
async function tidyUp(){ if (typeof Post === 'undefined' || !Post.busy || !Post.busy()) return; say('Finishing the last drive first…', 60000); await Post.settle(); say('', 1); }

// ---------- the mapping loop (AI runs in a background worker, so the screen stays smooth) ----------
function seekTo(t){ return new Promise(r => { const done = () => { video.removeEventListener('seeked', done); r(); }; video.addEventListener('seeked', done); video.currentTime = t; setTimeout(done, 3000); }); }
// No tilt sensor (recorded video): estimate the tilt from where the far ground meets the horizon.
// The dashboard and hood sit at the bottom of the picture in car / side-window mode. Find them two ways:
// rows the AI calls "car" right at the bottom edge (your own hood), and rows that stay frozen while you drive.
// Everything below that line is ignored for roads, lanes and objects. The Settings slider sets a minimum.
// Dashboard / hood: traced column by column (its edge is usually curved, and with the phone sitting back on
// the dash it can cover a big part of the picture). Three clues, whichever is strongest per column:
//  1. frozen: stays the same while you drive (works whatever it looks like)
//  2. the AI calls it a car (your own hood)
//  3. a band that isn't road, under the road (the dash, seen even when parked)
// It's remembered for next time, so it's right from the first second.
const DASHN = 64;
const dashKey = () => 'sm-dash-' + set.mode + (S.wide ? '-wide' : '');   // (the wide camera sees more of it)
function loadDash(){ try { const a = JSON.parse(localStorage.getItem(dashKey())||'null'); if (Array.isArray(a) && a.length===DASHN) return Float32Array.from(a); } catch(e){} return new Float32Array(DASHN); }
// The camera's height as the dashes on the road told it (road.js), for the start of the next drive. Changed by hand in Settings: forgotten.
function loadMount(){ S.aim0 = null; try { const a = localStorage.getItem('sm-aim'); if (a != null && Math.abs(+a) < 0.35){ S.aim0 = +a; NAV.aim = -S.aim0; } NAV.lag = Math.max(0, Math.min(250, +localStorage.getItem('sm-lag') || 0)); { const l = +localStorage.getItem('sm-late'); NAV.lateSure = l > 0 && l < 1.6; NAV.late = NAV.lateSure ? l : 0.5; } const m = JSON.parse(localStorage.getItem('sm-mount')||'null'), k = m && m.set === set.hs.car && m.h > 0.6 && m.h < 3.5; if (k && [m.p, m.r, m.y].every(v => typeof v === 'number' && Math.abs(v) < 0.4)) S.know = {h: m.h, pitch: m.p, roll: m.r, yaw: m.y}; return k ? m.h : null; } catch(e){ return null; } }
function saveMount(){ if (S.source==='live') try { if (NAV.lagSure()) localStorage.setItem('sm-lag', NAV.lag.toFixed(0)); if (NAV.lateSure) localStorage.setItem('sm-late', Math.max(0.01, NAV.late).toFixed(2)); } catch(e){} if (set.mode==='car' && S.source==='live' && S.aimed && !askew(0.035)) try { localStorage.setItem('sm-aim', rawAim().toFixed(4)); } catch(e){} const G = set.mode==='car' && S.source==='live' ? mountNow() : null, H = !G && set.mode==='car' && S.source==='live' && S.road ? S.road.height() : null, keep = m => { if (m.h > 0.6 && m.h < 3.5) try { localStorage.setItem('sm-mount', JSON.stringify({...m, set: set.hs.car})); } catch(e){} };
  if (G){ if (G.n >= 30) keep({h: +G.h.toFixed(3), p: +G.pitch.toFixed(4), r: +G.roll.toFixed(4), y: +G.yaw.toFixed(4)}); } else if (H && H.k >= 20 && H.sd < H.h*0.01) keep({h: +H.h.toFixed(3)}); }
function saveDash(){ saveMount();  if (set.mode==='walk' || !S.dashP) return; try { localStorage.setItem(dashKey(), JSON.stringify(Array.from(S.dashP, v=>+v.toFixed(3)))); } catch(e){} }
function findDash(r, cam){
  if (set.mode==='walk'){ V.dashV = 0; V.dashProf = null; return; }
  if (!S.dashP) S.dashP = loadDash();
  const {lab, W:MW, H:MH} = r, ct = V.glare.colTop, GH = V.glare.H || 1, want = new Float32Array(DASHN), pil = new Uint8Array(DASHN);
  // 4: in a car the bottom of the picture is either road or your own dash/hood. When the AI sees plenty of
  //    ground (daylight), whatever isn't ground under the lowest ground in a column is dash. This works even
  //    when the phone shakes on its mount, so nothing looks frozen.
  let gcount = 0, tot = 0; for (let y=Math.floor(MH*0.3); y<MH; y++) for (let x=0;x<MW;x+=2){ const l = lab[y*MW+x]; if (l===255) continue; tot++; const k=V.CLASSES[l]; if (k && k.kind==='ground') gcount++; }
  const groundCue = tot > 0 && gcount/tot > 0.18;
  S.dashG = S.dashG || new Float32Array(DASHN);
  for (let i=0;i<DASHN;i++){
    const mx = Math.min(MW-1, Math.floor((i+0.5)/DASHN*MW));
    // 2 + 3: walk up from the bottom while it's not ground; it counts only if road/ground sits right above it
    // rows the AI never saw (already cut as dashboard, label 255) are skipped, not counted as more dashboard,
    // otherwise the cut would creep upward by itself
    let y = MH-1; while (y > MH*0.35 && lab[y*MW+mx]===255) y--;
    let veh = 0; while (y > MH*0.35){ const k = V.CLASSES[lab[y*MW+mx]]; if (!k || k.kind!=='veh') break; veh++; y--; }
    const above = V.CLASSES[lab[Math.max(0,y)*MW+mx]];
    const band = veh >= 2 && above && above.kind==='ground' ? (MH-1-y)/MH : 0;   // your own hood: "car" right under the road
    // 1: frozen columns
    const still = ct && ct.length===DASHN && ct[i] < GH ? (GH-ct[i])/GH : 0;
    let gb = 0;
    if (groundCue){ let yy = MH-1; while (yy > MH*0.35 && lab[yy*MW+mx]===255) yy--; const y0 = yy;
      while (yy > MH*0.35){ const k = V.CLASSES[lab[yy*MW+mx]]; if (k && k.kind==='ground') break; yy--; }
      if (yy > MH*0.35){ // ground found: make sure it's real (a few rows of it), not a speck
        let g = 0; for (let j=yy; j>yy-4 && j>=0; j--){ const k = V.CLASSES[lab[j*MW+mx]]; if (k && k.kind==='ground') g++; }
        if (g >= 3) gb = (MH-1-yy)/MH; } }
    S.dashG[i] = S.dashG[i]*0.8 + gb*0.2;                         // must hold for a while, not one frame
    // your hood is there all the time; a car crossing right in front is gone in a second or two
    const DT = V.glare.darkTop, darkF = DT && DT.length===DASHN && DT[i] < GH ? (GH-DT[i])/GH : 0;   // daylight: dark cab below the windshield
    want[i] = Math.min(0.65, Math.max(still, band, darkF, Math.min(S.dashG[i], gb)));
    if (i % 4 === 0){ (V._cues = V._cues || {})[i/4] = [+still.toFixed(2), +band.toFixed(2), +gb.toFixed(2), +S.dashG[i].toFixed(2), groundCue?1:0]; }
    pil[i] = still > 0.55 || (V.glare.darkPillar && V.glare.darkPillar[i]) ? 1 : 0;   // frozen (or, by day, dark) nearly top to bottom: a windshield pillar or the mount
  }
  // pillars: ignore those strips completely, and carry the dash edge across underneath them from the neighbours
  for (let i=0;i<DASHN;i++) if (pil[i]){ let l=i, r=i; while (l>=0 && pil[l]) l--; while (r<DASHN && pil[r]) r++;
    const vals = [l>=0 ? want[l] : null, r<DASHN ? want[r] : null].filter(v=>v!=null); want[i] = vals.length ? Math.min(...vals) : 0; }
  S.pillar = S.pillar || new Float32Array(DASHN);
  for (let i=0;i<DASHN;i++) S.pillar[i] = S.pillar[i]*0.85 + pil[i]*0.15;
  // smooth across neighbouring columns (median of 5), then over time: grow fast, shrink slowly
  const P = S.dashP;
  for (let i=0;i<DASHN;i++){ const w = []; for (let j=i-2;j<=i+2;j++) w.push(want[Math.max(0,Math.min(DASHN-1,j))]); w.sort((a,b)=>a-b); const m = w[2];
    P[i] = m > P[i] ? P[i] + (m-P[i])*0.3 : P[i] + (m-P[i])*0.02; }
  const prof = new Float32Array(DASHN); let top = cam.vh, any = false;
  for (let i=0;i<DASHN;i++){ const f = Math.max(set.dash/100, P[i] > 0.03 ? P[i] + 0.02 : 0); prof[i] = f > 0 ? cam.vh*(1-f) : cam.vh+1; if (f>0){ any = true; top = Math.min(top, prof[i]); } }
  V.dashProf = any ? prof : null; V.dashV = any ? top : 0;
  V.pillars = S.pillar && S.pillar.some(v=>v>0.6) ? Array.from(S.pillar, v=>v>0.6) : null;
  if (S.frames % 25 === 0) saveDash();
}
function findDashOld(r, cam){
  if (set.mode==='walk'){ V.dashV = 0; return; }
  const {lab, W:MW, H:MH} = r; let veh = 0;
  for (let y=MH-1; y>MH*0.5; y--){ let c=0, gnd=0; for (let x=0;x<MW;x++){ const k=V.CLASSES[lab[y*MW+x]]; if (k&&k.kind==='veh') c++; else if (k&&k.kind==='ground') gnd++; }
    if (c > MW*0.45) veh = (MH-y)/MH; else break; }
  let still = 0; const rs = V.glare.rowStatic;
  if (rs && rs.length){ const GH = rs.length;
    for (let y=GH-1; y>GH*0.5; y--){ const my = Math.min(MH-1, Math.floor(y/GH*MH)); let gnd=0; for (let x=0;x<MW;x++){ const k=V.CLASSES[lab[my*MW+x]]; if (k&&k.kind==='ground'&&k.g==='road') gnd++; }
      // fully frozen while moving can't be road, whatever the AI calls it; mostly frozen only if it doesn't look like road
      if (rs[y] > 0.85 || (rs[y] > 0.6 && gnd < MW*0.5)) still = (GH-y)/GH; else break; } }
  const auto = Math.min(0.45, Math.max(veh, still));
  S.dashA = auto > S.dashA ? S.dashA + (auto-S.dashA)*0.3 : S.dashA + (auto-S.dashA)*0.05;   // grow fast, shrink slowly
  const frac = Math.max(set.dash/100, S.dashA > 0.03 ? S.dashA + 0.02 : 0);
  V.dashV = frac > 0 ? cam.vh*(1-frac) : 0;
}
function autoTilt(r, cam){
  const {lab, W:MW, H:MH} = r, tops = [], car = set.mode !== 'walk';
  // from a car: the far end of the road itself, in the middle half of the picture (lawns, hedges and roofs at the
  // sides, which the scene AI can call ground, once pulled the "horizon" up and gave a 29° tilt)
  const x0 = car ? Math.floor(MW*0.25) : 0, x1 = car ? Math.ceil(MW*0.75) : MW;
  for (let x=x0; x<x1; x+=2){ for (let y=0; y<MH; y++){ const k = lab[y*MW+x], c = V.CLASSES[k]; if (car ? k === 0 : (c && c.kind==='ground')){ tops.push(y); break; } } }
  if (tops.length < (x1-x0)/8) return;
  tops.sort((a,b)=>a-b);
  const vh = (tops[Math.floor(tops.length*(car ? 0.3 : 0.08))] + 0.5) * cam.vh/MH;      // far edge of the road ≈ horizon
  const p = Math.atan((cam.vh/2 - vh)/cam.f);
  if (car ? (p < -0.14 || p > 0.21) : (p < -0.35 || p > 0.8)) return;   // a dashcam is close to level: a wild reading is a misread, not a tilt
  S.autoTilt.push(p); if (S.autoTilt.length > 12) S.autoTilt.shift();
  const sorted = [...S.autoTilt].sort((a,b)=>a-b); S.pitch = sorted[sorted.length>>1];
}
function camModel(){ const vw=video.videoWidth, vh=video.videoHeight; return {vw, vh, f:(Math.max(vw,vh)/2)/Math.tan((S.wide ? WIDE : set.fov)*D2R/2)*(S.lensK || 1), k1: S.k1 || 0}; }
// Lens bending, estimated like a surveyor's plumb line: lane lines and curbs are straight over the 5-20 m we see,
// so the right correction is the one that makes their points fall on straight lines in the picture. Collected
// from every lane pass; re-estimated every 15 passes. Kept at 0 unless a correction clearly straightens them.
function lensNote(lanes, cam, tNow){
  if (set.mode !== 'car' || !S.lensAuto) return; const G = S.lensG || (S.lensG = []);
  for (const L of lanes){ if (L.seen !== tNow || !L.pts || L.pts.length < 10) continue;
    let v0 = 1e9, v1 = -1e9; for (const d of L.pts){ v0 = Math.min(v0, d.v); v1 = Math.max(v1, d.v); }
    if (v1 - v0 < cam.vh*0.15) continue;
    G.push(L.pts.map(d => [(d.u - cam.vw/2)/cam.f, (d.v - cam.vh/2)/cam.f])); if (G.length > 60) G.shift(); }
  if (G.length < 20 || ((S.lensN = (S.lensN||0) + 1) % 15)) return;
  const cost = k => { let tot = 0; for (const P of G){ const Q = P.map(([x, y]) => V.undistN(x, y, k));
      let sy=0, sx=0, syy=0, sxy=0; const n = Q.length; for (const [x, y] of Q){ sy+=y; sx+=x; syy+=y*y; sxy+=x*y; }
      const B = (n*sxy - sx*sy)/Math.max(1e-9, n*syy - sy*sy), A = (sx - B*sy)/n; let r = 0; for (const [x, y] of Q) r += (x - A - B*y)**2;
      tot += Math.sqrt(r/n)/Math.max(0.05, Math.hypot(...Q[0].map((q, i) => q - Q[Q.length-1][i]))); }   // relative to the line's length
    return tot/G.length; };
  let best = 0, bc = cost(0); const c0 = bc;
  for (let k=0.05; k<=0.8; k+=0.05){ const c = cost(k); if (c < bc){ bc = c; best = k; } }
  const k = bc < c0*0.75 && best <= 0.35 ? best : 0;   // only when it clearly straightens the lines
  S.k1 = S.k1 == null ? k : S.k1*0.6 + k*0.4; S.lensCost = [+c0.toFixed(4), +bc.toFixed(4), +best.toFixed(2)];
}
// The camera's tilt, aim and height at time t. Once the ends of the dashes have told the true height (road.js), that is used.
// The road itself also goes up and down: how far the lines were off the last few looks (dTilt) holds for the other AIs' pictures too.
function poseNow(t = performance.now()){ const p = rawPose(t); if (set.mode!=='car' || !S.road) return p; const q = S.road.better(p); if (!S.road.painted()) return {...p, h: q.h};   // (without a line it is sure of, the tracker knows nothing about tilt and aim)
  return S.dTiltT != null && Math.abs((S.source==='live' ? t : video.currentTime*1000) - S.dTiltT) < 700 ? {...q, pitch: q.pitch + S.dTilt} : q; }
// How the phone sits over the road, measured from the road's own surface as it passes under the camera (plane.js, with the gyroscope and the speed). Known a few seconds after the car starts to move; from then on it counts,
// for every AI and for the tracker. heldNow: at time t, with the car's bumps and dips; mountNow: how the holder keeps it. null while it is not known (no motion sensors, a video, on foot).
const heldNow = t => S.plane && set.mode==='car' && S.source==='live' ? S.plane.pose(t, NAV.tilt(t), NAV.nod(t)) : null, mountNow = () => S.plane ? S.plane.mount() : null;
// The aim (how far the phone points left or right of the way the car goes) takes the first 50 to 100 metres to find. Until then what it was on the last drive is taken (S.aim0: the holder mostly stays where it is), and
// every look at a sign or a pole keeps the aim it was made with (pose.un), so it can be put right afterwards (W.reaim).
const rawAim = () => mountNow() ? mountNow().yaw : S.road && S.road.painted() && S.road.aim != null ? S.road.aim : S.level && S.level.yaw() != null ? S.level.yaw() : S.aim0 || 0;
function aimLook(yaw){ if (S.aimed || S.source !== 'live' || set.mode !== 'car') return; const L = S.level, known = !!mountNow() || L && L.ok() && L.yaw() != null && (L.held ? L.held.sdYaw < 0.006 : L.n >= 12) && !askew(0.035); if (known) S.aimed = true;
  if (known || S.aimY == null || Math.abs(yaw - S.aimY) > 0.004){ S.aimY = yaw; W.reaim(yaw, known); } }
// The tracker begins with the aim of the last drive. If the phone sits differently in its holder now, it can lock onto that wrong aim (at highway speed the lines move a metre sideways from look to look),
// while the two lines of your lane, which meet at the horizon, soon show the right one: then it starts again with that.
const askew = d => { const G = mountNow(), y = G ? G.yaw : S.level && S.level.yaw(); return !!(S.road && S.road.aim != null && S.road.painted() && y != null && Math.abs(S.road.aim - y) > d); };
const aimedPose = pose => pose.un && S.aimed ? {...pose, yaw: S.aimY, un: false} : pose, unaimed = (look, pose) => { if (look && pose.un) look.y = pose.yaw; return look; };
function rawPose(t = performance.now()){
  const car = set.mode==='car', T = S.source==='live' && set.mode!=='walk' ? NAV.tilt(t) : null, L = S.level && S.level.ok() ? S.level : null;
  const H = car && T ? heldNow(t) : null; if (H) return {...H, un: !S.aimed};
  const roll = T && S.leanS && S.leanS.now != null ? S.leanS.now : S.roll;
  // car, once your lane's two lines have been seen: the road's own horizon, carried from look to look by the sensors
  if (car && L){ const p = L.pitch(T ? T.pitch : null), y = L.yaw() ?? S.vpYaw ?? S.aim0 ?? 0; return {h: L.height() || S.calH || set.hs.car, pitch: p, roll, yaw: Math.max(-0.4, Math.min(0.4, y)), un: !S.aimed && S.source==='live'}; }
  // before that: the older horizon finder, or how the phone is held (the browser's own tilt leans 2-6 degrees whenever you speed up or brake)
  const pitch = car && S.vpPitch != null && (S.vpH||[]).length >= 8 ? CALIB.tilt(S.vpPitch, S.tiltOk ? S.pitch : null, S.tiltOk ? S.pitchSlow : null, S.vpYaw != null ? 0.012 : 0.035) : T ? T.pitch : S.pitch;
  // aim: the road's vanishing point left/right of the picture's centre (car mode, once settled)
  let yaw = car && S.aim0 || 0; if (car && S.vpYaw != null) yaw = Math.max(-0.4, Math.min(0.4, S.vpYaw));
  else if (car && V.vpU != null && (S.vpUs||[]).length >= 8 && video.videoWidth){ const cm = camModel(); yaw = Math.max(-0.12, Math.min(0.12, Math.atan((V.vpU - cm.vw/2)/cm.f))); }
  return {h: (car && S.calH) ? S.calH : set.hs[set.mode], pitch, roll, yaw, un: car && !S.aimed && S.source==='live'}; }

// ---------- self-calibration from lane lines (car mode) ----------
// Lane lines are parallel on the road, so in the picture they meet at the horizon point: that gives the
// camera's tilt. And the gap between the two lines of your own lane (≈3.6 m on highways) gives the camera's
// height. Works for any mount, any phone, and for videos (which have no tilt sensor).
const LANE_W = CALIB.LANE_W;
V.vidT = () => S.source==='video' ? video.currentTime : null;
// When was the picture taken that the camera shows right now? Not "now": it can be a whole camera frame old (33 ms, a metre on the highway) and older still
// when the page was busy. A VideoFrame made of the <video> carries the camera's own clock. That clock and the page's run alike, so the smallest difference
// between the two over the last pictures is the camera's fixed delay (nav.js learns how long that is); whatever a picture has on top of it is its age.
const SHOT = {d: [], bad: 0};
function shotT(){
  const now = performance.now(); if (S.source !== 'live' || SHOT.bad > 4 || typeof VideoFrame === 'undefined') return now;
  let ts; try { const f = new VideoFrame(video); ts = f.timestamp/1000; f.close(); } catch(e){ SHOT.bad++; return now; }
  const D = SHOT.d, d = now - ts; if (!isFinite(d)){ SHOT.bad++; return now; }
  if (D.length && Math.abs(d - D[D.length-1]) > 1500) D.length = 0;   // the camera was started anew
  D.push(d); if (D.length > 90) D.shift(); const q = D.slice().sort((a, b) => a - b), off = q[Math.min(2, q.length >> 3)];
  if (q.length > 20 && q[q.length >> 1] - off > 300){ SHOT.bad = 9; return now; }   // a clock that stands still or runs at another speed is of no use
  SHOT.age = Math.max(0, Math.min(400, d - off)); SHOT.ts = ts; return now - SHOT.age;
}
V.shotT = shotT;
// A picture and its time belong together, but the camera may bring a new picture between drawing one and asking for its time: then the picture would be laid a camera frame
// too far back, a metre and more on a fast road, and every arrow gets a ghost. So the clock is read before and after, and if it moved, the picture is taken once more. Returns the time
function shoot(draw){ let t = shotT(), a = SHOT.ts; for (let k=0;k<4;k++){ draw(); if (S.source !== 'live' || SHOT.bad > 4 || a == null) break; const u = shotT(); if (SHOT.ts === a) break; a = SHOT.ts; t = u; } return t; }
V.shoot = shoot;
const median = a => { const s = [...a].sort((x,y)=>x-y); return s[s.length>>1]; };
function imageLines(dots, cam){
  let pool = dots.map(d=>({u:d.u, v:d.v})); const out = [], tol = Math.max(3, cam.vw*0.008);
  for (let k=0; k<4 && pool.length >= 6; k++){
    let best = null;
    for (let it=0; it<80; it++){
      const p = pool[(Math.random()*pool.length)|0], q = pool[(Math.random()*pool.length)|0];
      if (Math.abs(p.v-q.v) < cam.vh*0.02) continue;
      const B = (q.u-p.u)/(q.v-p.v), A = p.u - B*p.v; if (Math.abs(B) > 6) continue;
      let n = 0; for (const d of pool) if (Math.abs(d.u - (A+B*d.v)) < tol) n++;
      if (!best || n > best.n) best = {A, B, n};
    }
    if (!best || best.n < 6) break;
    const inl = pool.filter(d => Math.abs(d.u - (best.A+best.B*d.v)) < tol);
    let n=0, sv=0, su=0, svv=0, suv=0, vmin=1e9, vmax=-1e9;
    for (const d of inl){ n++; sv+=d.v; su+=d.u; svv+=d.v*d.v; suv+=d.u*d.v; vmin=Math.min(vmin,d.v); vmax=Math.max(vmax,d.v); }
    const den = n*svv - sv*sv;
    if (vmax - vmin >= cam.vh*0.06 && Math.abs(den) > 1e-6){ const B = (n*suv - sv*su)/den; out.push({A:(su - B*sv)/n, B, n, vmin, span: vmax - vmin}); }
    pool = pool.filter(d => !inl.includes(d));
  }
  return out;
}
// The horizon point from the two lines of your own lane, as the lane model marks them (CALIB.fromLane). On two real
// drives this held the tilt within about 2 degrees where the older line-by-line search below wandered over 10.
// True once enough looks agree; the middle of the last 60 is used, so a bend or a lane change doesn't move it.
function laneHorizon(cam){
  const E = V.egoAI, q = S.egoVs = S.egoVs || [];
  if (E && E.t !== S.egoVT){ S.egoVT = E.t;
    const r = CALIB.fromLane(E.maps, E.crop, cam, cam.k1 ? (u, v) => V.undist(u, v, cam) : null);
    if (r){ q.push(r); if (q.length > 60) q.shift();
      // the mount was moved: the last 8 looks agree with each other but not with the ones before
      if (q.length >= 16){ const vs = q.map(x => x.v), l8 = vs.slice(-8), m8 = median(l8.slice()), all = median(vs.slice(0, -8));
        if (Math.abs(m8 - all) > cam.vh*0.03 && l8.every(x => Math.abs(x - m8) < cam.vh*0.03)) q.splice(0, q.length - 8); } } }
  if (q.length < 6) return false;
  const v = median(q.map(x => x.v)), u = median(q.map(x => x.u));
  if (q.filter(x => Math.abs(x.v - v) < cam.vh*0.04).length < q.length*0.6) return false;
  const a = CALIB.aim(u, v, S.roll, cam);
  S.vpH = q.map(x => x.v); while (S.vpH.length < 8) S.vpH.push(v);
  S.vpUs = q.map(x => x.u); while (S.vpUs.length < 8) S.vpUs.push(u); V.vpU = u;
  S.vpPitch = a.pitch; S.vpYaw = a.yaw; if (!S.tiltOk) S.pitch = a.pitch;
  const h = median(q.map(x => x.h))*Math.cos(a.pitch); if (h > 0.6 && h < 3.5) S.calH = h;
  return true;
}
// Every look of the lane model at the two lines of your lane gives one reading of tilt, aim and height (CALIB.pair). On a street without painted lines
// the curbs and everything else that runs along the road tell how the phone is held (CALIB.mount), once the car has driven what they showed.
function levelLook(cam){
  const E = V.egoAI; if (!E || E.t === S.levelT) return !!(S.level && S.level.ok() || mountNow()); const live = S.source==='live', t0 = S.levelT; S.levelT = E.t; if (!S.level){ S.level = CALIB.level(); S.mnt = live ? CALIB.mount() : null; }
  const T = live ? NAV.tilt(E.t) : null, dt = live && t0 != null ? (E.t - t0)/1000 : 0, m = dt > 0 ? NAV.moved(t0, E.t) : null, ds = dt > 0 && dt < 4 ? NAV.speed((t0 + E.t)/2)*dt : 0;
  if (T && NAV.gyro(E.t) && typeof PLANE !== 'undefined' && E.px && E.maps.length >= 7*12800){ if (!S.plane) S.plane = PLANE.make({slices: true, h: S.mountH || set.hs.car, know: S.know}); S.plane.look(E.t, ds, m, T.pitch, T.roll, E, cam, NAV.nod(E.t));
    if (typeof LENS !== 'undefined'){ const G = heldNow(E.t); (S.lens = S.lens || LENS.make()).look(E.t, E, cam, {from: t0, turned: G && NAV.speed(E.t) > 2 ? m : null, down: G ? G.pitch : 0, ds, tilt: T}); } }
  E.pair = CALIB.see(S.level, S.mnt, E.maps, E.crop, cam, T && S.leanS && S.leanS.now != null ? S.leanS.now : S.roll, cam.k1 ? (u, v) => V.undist(u, v, cam) : null, {t: live ? E.t : (E.vt||0)*1000, tilt: T ? T.pitch : null, nod: T ? NAV.nod(E.t) : 0,
    ds, dth: m ? m[0] : 0, straight: live ? Math.abs(NAV.rate()) < 0.02 && (S.speed||0) > 3 : undefined});
  if (!S.level.ok() && !mountNow()) return false;
  const p = poseNow(), hz = CALIB.toPicture(p.pitch, p.yaw, p.roll, cam); aimLook(p.yaw); V.vpU = hz.u; S.vpPitch = p.pitch; S.vpYaw = p.yaw; S.calH = p.h; if (!S.tiltOk) S.pitch = p.pitch;
  S.vpH = S.vpH || []; S.vpH.push(hz.v); if (S.vpH.length > 60) S.vpH.shift(); while (S.vpH.length < 8) S.vpH.push(hz.v); return true;
}
// The road's edges, judged once the car has passed them (curbs.js). Only with the motion sensors: they know the way that was driven. ds, dth: way and turn since the look before
function curbLook(E, cam, ds, dth){
  const T = S.source==='live' && typeof CURBS !== 'undefined' ? NAV.tilt(E.t) : null, R = S.road, L = S.level; if (!S.curbs){ if (!T || !NAV.gyro(E.t) || E.maps.length < 7*12800) return; S.curbs = CURBS.make(); Post.early = true; }
  const h = R && R.used ? R.used.h : L && L.height() || S.calH || set.hs.car; S.curbs.guess = () => { const G = mountNow(), g = S.mnt && S.mnt.get(); return G || g && {pitch: g.pitch, yaw: (L ? L.yaw() : null) ?? g.yaw, sdYaw: g.sdYaw, h}; };
  const H = heldNow(E.t), p = H || (L && L.ok() && !L.guessed ? rawPose(E.t) : null); S.curbs.look(E.t, ds, dth || 0, T ? T.pitch : null, E, cam, H ? H.roll : S.leanS && S.leanS.now != null ? S.leanS.now : S.roll, H || p && {pitch: p.pitch, yaw: p.yaw, h}, T ? NAV.nod(E.t) : 0); S.curbs.need = () => { let n = null; for (const w of [S.ground, S.feet, S.carpet]){ const a = w ? w.since : null; if (a != null && (n == null || a < n)) n = a; } return n; }; if (S.ground) S.ground.later(roadThen); if (S.feet) S.feet.later(roadThen);
  if (typeof CARPET !== 'undefined'){ const C = S.carpet = S.carpet || CARPET.keeper(); C.add(E.t, E, cam, NAV.speed(E.t)); Post.carpet(C.give(roadThen)); }   // (the road laid out flat, for the finished map)
}
// What stands on the ground in one picture (feet.js): onto the map when the car has been there and knows how the road went on, without motion sensors at once
const later = t => set.mode === 'car' && !!(S.curbs || V.egoOk && S.source==='live' && typeof CURBS !== 'undefined' && NAV.tilt(t) && NAV.gyro(t)), blind = () => set.mode === 'car' && !(S.level && S.level.ok() || mountNow()), sure = () => !!(S.road && S.road.painted());
function footSee(q){ const F = S.feet = S.feet || FEET.make(footShow), t = q.base.t || 0; F.add({...q, t, hold: later(t), blind: blind(), sure: sure()}); return null; }
function footShow(q, h){ const {cam, base} = q, pose = h && q.sure ? GROUND.upright(q.pose, h.rise) : h && h.pose || q.pose, L = []; for (const k of q.items){ let look = footAt(k, base, pose, cam, !!h); if (look && h) look = FEET.level(look, h.rise, base.hd); if (look && (set.mode !== 'car' || FEET.stands(look, base.hd))) L.push({o: k.o, look, px: k.px, ev: k.ev, hd: k.hd}); }
  if (q.walls && q.walls.length){ const P = aimedPose(pose), A = [], reach = h && q.reach > 25 ? 55 : q.reach; for (const [u, v, f, top] of q.walls){ let l = FEET.look({u, v, top, w: 10, q: 0, sa: 1}, base, P, cam, V, THINGS, !!h); if (l && h) l = FEET.level(l, h.rise, base.hd); if (l && l.far <= reach && (set.mode !== 'car' || l.far*Math.cos(l.az - base.hd) >= 4)) A.push([base.e + l.far*Math.sin(l.az), base.n + l.far*Math.cos(l.az), l.far, f, l.tt == null ? null : l.ch + l.tt*l.far]); }
    for (const [e, n, far, f, high] of FEET.trace(A)) W.voteBarrier(e, n, q.wallW*q.came/10*Math.min(1, (25/far)**2), f, high); }
  W.sightAll(L, q.shot, {e: base.e, n: base.n, ch: pose.h}, q.seen && ((ob, p) => q.seen(ob, p, pose, h && h.rise)), true); }
// What is known by now about a moment t some way back: how the road went on up or down from there, and how the phone was held (ground.js, curbs.js)
function roadThen(t){ const h = S.curbs ? S.curbs.hill(t) : null, G = mountNow(), g = S.mnt && S.mnt.get(), L = S.level; if (!h) return h; if (G){ h.pose = {pitch: G.pitch + h.tilt, yaw: G.yaw, roll: G.roll, h: S.road && S.road.used ? S.road.used.h : G.h}; return h; } if (!g && !(L && L.ok())) return null;
  h.pose = {pitch: g ? g.pitch + h.tilt : L.d + h.th, yaw: (L ? L.yaw() : null) ?? (g ? g.yaw : S.aim0 || 0), roll: S.leanS && S.leanS.now != null ? S.leanS.now : S.roll, h: S.road && S.road.used ? S.road.used.h : L && L.height() || S.calH || set.hs.car}; return h; }
// Car: the whole road at once (road.js). Every look of the lane model moves the road under the car and refines it; from
// look to look the lines are carried on by speed and gyroscope, so they lie still on the road in every camera picture.
// Returns the lines as they are at this moment, or null while the road is not known yet (no lines seen, model not loaded).
function roadStep(cam, now){
  const E = V.egoAI, live = S.source==='live'; if (typeof ROAD === 'undefined' || !E || !E.px || (live ? now - E.t > 2500 : Math.abs(video.currentTime - (E.vt||0)) > 1.2)) return null;
  const t = live ? E.t : (E.vt||0)*1000, fresh = !S.road, R = S.road || (S.road = ROAD.make()); R.metric = live || !!S.track; if (fresh && live) R.first = S.mountH;
  if (E.t !== S.roadE){ S.roadE = E.t; const ok = levelLook(cam), dt = S.roadT == null ? 0 : (t - S.roadT)/1000; let ds = 0, m = null;
    if (dt < -1 || dt > 4) R.reset(); else if (dt > 0){ m = live ? NAV.moved(S.roadT, t) : null; ds = (live ? NAV.speed((t + S.roadT)/2) : vidSpeed())*dt; R.move(ds, m ? m[0] : null, dt); }
    if (!(dt < 0 && dt >= -1)) S.roadT = t; if (!ok){ curbLook(E, cam, ds, m && m[0]); return null; } const t0 = performance.now(); const sg = V.vehFlood ? null : S.seg, hide = sg ? (u, v) => { const c = u < 0 || v < 0 || u >= cam.vw || v >= cam.vh ? null : V.CLASSES[sg.lab[V.cell(sg, cam, u, v)]]; return !!c && c.kind==='veh'; } : null;
    if (live && !S.aimed && askew(0.06)) R.restart((mountNow() || {yaw: S.level.yaw()}).yaw);
    const H = live ? heldNow(E.t) : null, q = R.look(E, cam, H || rawPose(E.t), {t: E.t, hide, pitchSd: !H && (S.level.guessed || !live || !NAV.tilt(E.t)) ? 0.005 : undefined, flat: !live || !NAV.tilt(E.t), aimSd: H ? Math.max(0.0015, H.sdYaw) : S.level.aimSd}); curbLook(E, cam, ds, m && m[0]); S.roadHit = !!q; if (live && S.aimed) NAV.aim = -rawAim(); if (q){ if (live) NAV.learnLag(E.t, q.pitch); S.dTilt = S.dTiltT == null || Math.abs(t - S.dTiltT) > 1500 ? q.pitch*0.35 : S.dTilt + (q.pitch - S.dTilt)*0.35; S.dTiltT = t; } S.roadMs = (S.roadMs||0)*0.9 + (performance.now() - t0)*0.1; S.roadNew = true; Post.camH = R.used ? R.used.h : null; }
  if (S.roadT == null || !R.lines.some(L => L.ok)) return null;
  const nowT = live ? now : video.currentTime*1000, d = Math.max(-1, Math.min(2, (nowT - S.roadT)/1000)), m = live && d ? NAV.moved(S.roadT, nowT) : null;
  return R.lanes((live ? NAV.speed(now) : vidSpeed())*d, m ? m[0] : d ? 0 : null);
}
function calibrate(lanes, cam, now){
  if (set.mode!=='car' || !cam) return;
  if (levelLook(cam)) return;
  if (laneHorizon(cam)) return;
  // The lane model hasn't shown both lines of your lane yet: find straight lines among the raw paint points right in the picture (no road geometry needed yet)
  // skip points on the hood/dash zone and the bottom of the picture (hood edges, gauges, reflections)
  let pool = (S.laneDots || []).filter(d => d.v < cam.vh*0.85 && d.v < V.dashAt(d.u, cam) - 4 && !V.inGlare(d.u, d.v, cam));
  for (const d of (V.calDots || [])) if (d.v >= (S.lanePose ? V.horizonV(cam, S.lanePose.pose) : 0) + 3 || (S.vpH||[]).length < 30) pool.push(d);
  if (cam.k1) pool = pool.map(d => V.undist(d.u, d.v, cam));   // straight lines only meet at one point once the lens bend is taken out
  const lines = imageLines(pool, cam);
  const left = lines.filter(l=>l.B < -0.05), right = lines.filter(l=>l.B > 0.05);
  if (!left.length || !right.length) return;
  S.vpH = S.vpH || []; S.calHs = S.calHs || [];
  const cur = S.vpH.length >= 8 ? median(S.vpH) : null;
  for (const l of left) for (const r of right){
    const v = (r.A - l.A)/(l.B - r.B), u = l.A + l.B*v;
    if (!(v > cam.vh*0.05 && v < cam.vh*0.75)) continue;
    if (v > Math.min(l.vmin, r.vmin) - 2) continue;                   // the horizon is above the paint, never below it
    if (u < cam.vw*0.15 || u > cam.vw*0.85) continue;                  // roads run roughly ahead
    { const pp = Math.atan((cam.vh/2 - v)/cam.f); if (pp < -0.14 || pp > 0.21) continue; }   // a dash mount is near level: a horizon that far off is two unrelated edges (curb + driveway), not the road's
    if (cur != null && Math.abs(v - cur) > cam.vh*0.08){               // once settled, ignore wild outliers...
      S.vpOut = S.vpOut || []; S.vpOut.push({v, u}); if (S.vpOut.length > 30) S.vpOut.shift();
      // ...unless the outliers agree with each other: then the first lock was wrong (bad start, mount moved)
      const o = S.vpOut; if (o.length >= 20){ const mv = median(o.map(x=>x.v)), near = o.filter(x => Math.abs(x.v - mv) < cam.vh*0.04).length;
        if (near >= o.length*0.75 && near > S.vpH.filter(x => Math.abs(x - cur) < cam.vh*0.04).length*0.5){
          S.vpH = o.map(x=>x.v); S.vpUs = o.map(x=>x.u); S.vpOut = []; S.calHs = []; S.calH = null; S.calT = null; } }
      continue; }
    if (S.vpOut && S.vpOut.length) S.vpOut.shift();                    // good samples slowly forget old outliers
    S.vpH.push(v); if (S.vpH.length > 60) S.vpH.shift();
    S.vpUs = S.vpUs || []; S.vpUs.push(u); if (S.vpUs.length > 60) S.vpUs.shift();
  }
  if (S.vpUs && S.vpUs.length >= 8) V.vpU = median(S.vpUs);
  if (S.vpH.length >= 8){
    const vp = median(S.vpH), p = Math.atan((cam.vh/2 - vp)/cam.f);
    S.vpPitch = p;
    if (!S.tiltOk) S.pitch = S.pitch + (p - S.pitch)*0.3;          // no tilt sensor (videos): use the horizon point
    // height: every line found goes into a memory of the last frames; the lines that stay put are the lane lines.
    // The height that puts those a lane apart, with your lane between them and nothing inside it, wins
    // (CALIB.height). Picking "the nearest line each side" instead let reflections pass for lane lines: 2.2 m for a 1.2 m mount.
    const vpt = {u: V.vpU != null ? V.vpU : cam.vw/2, v: vp};
    S.calT = S.calT || CALIB.tracker(); S.calT.add(lines, vpt, cam);
    S.calN = (S.calN || 0) + 1;
    if (S.calT.size() >= 10 && S.calN % 5 === 0){
      const est = CALIB.height(S.calT.lines(vpt), vpt, p, cam, set.hs.car || 1.25);
      if (est){ S.calHs.push(est.h); if (S.calHs.length > 40) S.calHs.shift(); }
      if (S.calHs.length >= 4) S.calH = median(S.calHs); }
  }
}
// Drive pack replay: GPS fixes (time = video ms) -> a track with speed and heading, read at any video time.
function buildTrack(fx){
  const T = fx.map(g => { const L = W.toLocal(g[2], g[3]); return {t: g[0]/1000, e: L.e, n: L.n, sp: g[7] != null && g[7] >= 0 ? g[7] : null, gh: g[8] != null && g[8] >= 0 ? g[8]*D2R : null}; }).sort((a, b) => a.t - b.t);
  for (let i=0;i<T.length;i++){
    // speed: GPS's own if given, else from the fixes around it; heading: GPS course while moving, else the direction over the last few metres
    const a = T[Math.max(0, i-2)], b = T[Math.min(T.length-1, i+2)], d = Math.hypot(b.e-a.e, b.n-a.n), dt = Math.max(0.2, b.t-a.t);
    if (T[i].sp == null) T[i].sp = d/dt;
    T[i].hd = T[i].gh != null && T[i].sp > 1.5 ? T[i].gh : d > 2 ? Math.atan2(b.e-a.e, b.n-a.n) : (i ? T[i-1].hd : 0);
  }
  return T;
}
function trackAt(t){
  const T = S.track; let i = 1; while (i < T.length-1 && T[i].t < t) i++;
  const a = T[i-1], b = T[i], k = Math.max(0, Math.min(1, (t - a.t)/Math.max(1e-3, b.t - a.t)));
  return {e: a.e + (b.e-a.e)*k, n: a.n + (b.n-a.n)*k, sp: a.sp + (b.sp-a.sp)*k, hd: a.hd + angDiff(b.hd, a.hd)*k};
}
function baseNow(tn = performance.now()){
  if (S.source==='video' && S.track){ const p = trackAt(video.currentTime); S.pos.e = p.e; S.pos.n = p.n; S.speed = p.sp; S.travel = p.hd; S.travelOk = true; W.addPath(p.e, p.n, null); return {e:p.e, n:p.n, hd:p.hd + yaw()}; }
  // car: motion read off the lane lines (Post), instead of a straight line / between GPS fixes
  const pp = set.mode==='car' && Post.on ? (S.source==='video' ? Post.poseAt(video.currentTime, vidSpeed()) : (Post.pose && Post.pose.t!=null && tn/1000 - Post.pose.t < 1 ? Post.poseAt(tn/1000, S.speed||0) : null)) : null;
  if (pp && driving()){ const now = tn; S.speed = NAV.speed(now); if (NAV.gyro(now)) pp.hd = NAV.heading(now); }
  if (pp){ if (S.source==='video'){ S.pos.e = pp.e; S.pos.n = pp.n; W.addPath(pp.e, pp.n, null); } return {e:pp.e, n:pp.n, hd:pp.hd + yaw()}; }
  if (S.source==='video'){ const t = video.currentTime, dt = S.vT != null && t >= S.vT ? Math.min(1, t - S.vT) : t; S.vT = t; S.vDist = (S.vDist || 0) + dt*vidSpeed();
    S.pos.e = S.start.e; S.pos.n = S.start.n + S.vDist; W.addPath(S.pos.e, S.pos.n, null); return {e:S.pos.e, n:S.pos.n, hd:yaw()}; }
  const p = predict(tn); return {e:p.e, n:p.n, hd:camHeading()};
}
function toWorld(gp, base){ const s=Math.sin(base.hd), c=Math.cos(base.hd); return {e: base.e + gp.fwd*s + gp.right*c, n: base.n + gp.fwd*c - gp.right*s}; }
// Live, a box around a sign is drawn where the sign is now, not where it was in the AI's photo: anchor() remembers its
// place in the world, boxNow() looks at that place from where the car is at this moment (null once it is passed).
// one look at a sign or signal, for things.js: from where, in which direction, how big
// a look at something that stands on the ground: its foot at (u, v), its width there, its top (null: out of the picture), q: how coarse the picture is
const footAt = (k, base, pose, cam, high) => { pose = aimedPose(pose); return unaimed(FEET.look(k, base, pose, cam, V, THINGS, high), pose); };
const lookAt = (x, y, w, h, o, base, pose, cam) => { pose = aimedPose(pose); const cx = x + w/2, cy = y + h/2, g = V.atDistance(cx, cy, 1, cam, pose), px = o === 'tlight' ? Math.max(w, h) : w; return unaimed(THINGS.look({e: base.e, n: base.n, ch: pose.h, az: base.hd + Math.atan2(g.right, g.fwd), te: g.up - pose.h, aw: px/cam.f*Math.cos(Math.atan((cx - cam.vw/2)/cam.f)), px}), pose); };
const anchor = (gp, base, cam, w, h) => gp.up == null ? null : {...toWorld(gp, base), up: gp.up, w: w*gp.dist/cam.f, h: h*gp.dist/cam.f};
function boxNow(at, base, cam, pose){
  const de = at.e - base.e, dn = at.n - base.n, s = Math.sin(base.hd), c = Math.cos(base.hd), fwd = de*s + dn*c, right = de*c - dn*s; if (fwd < 2) return null;
  const p = V.project(fwd, right, cam, pose, at.up); if (!p) return null; const k = cam.f/Math.hypot(fwd, right), w = at.w*k, h = at.h*k; return {x: p.u - w/2, y: p.v - h/2, w, h};
}
const rgb = c => [c[0]/255, c[1]/255, c[2]/255];

// how fast everything runs on this phone right now (drive export)
const speeds = () => ({screen_fps: S.fps ? Math.round(S.fps) : null, longest_gap_ms: Math.round(S.gapMax||0), camera_fps: S.camFps ? Math.round(S.camFps) : null, camera_delay_ms: S.source==='live' && NAV.lag ? Math.round(NAV.lag) : null, lane_step_ms: S.laneMs ? +S.laneMs.toFixed(1) : null,
  scene_ms: Math.round(S.segMs), scene_size: V.size(), objects_ms: Math.round(S.detMs), lanes_ms: S.egoMs ? Math.round(S.egoMs) : null, signs_ms: S.slMs ? Math.round(S.slMs) : null, openpilot_ms: S.opMs ? Math.round(S.opMs) : null});
// Live, the camera moves on while an AI thinks (up to a second or two). Whatever is measured once its answer is back
// (colour, lamps, lettering, the picture of the road) has to come from the photo the AI was shown, not from the scene
// of a second later. Two canvases per user, in turn, so a photo stays put while the next one is taken.
const photos = {};
function freeze(who){
  if (S.source !== 'live') return video;
  const F = photos[who] || (photos[who] = {i: 0, c: [0, 1].map(() => document.createElement('canvas'))}), c = F.c[F.i ^= 1], w = video.videoWidth, h = video.videoHeight;
  if (c.width !== w || c.height !== h){ c.width = w; c.height = h; } c.t = shoot(() => c.getContext('2d').drawImage(video, 0, 0, w, h)); return c;   // (c.t: when it was taken)
}
// Asked for at the very moment a picture is taken, tilt and place rest on the last reading of the motion sensors, and that can be a tenth of a second old when the page was busy: over a bump the camera
// tilts up to 4° a second, and 0.2° too little lays an arrow 20 m ahead a metre out of place. By the time an AI has answered, the readings before and after that moment are both there: so then it is asked again.
// (On foot, tilt and heading are only known for now, not for a moment ago.)
const settle = (t, pose, base) => { if (S.source !== 'live' || set.mode === 'walk' || !S.running || !NAV.tilt(t)) return; Object.assign(pose, poseNow(t)); Object.assign(base, baseNow(t)); };
async function loop(){
  if (!S.running) return;
  if (video.readyState < 2 || !V.segOk){ setTimeout(loop, 150); return; }
  const pic = freeze('scene'), tPic = S.source === 'live' ? pic.t : shotT(), cam = camModel(), pose = poseNow(tPic), base = baseNow(tPic), canMap = !!S.fix; base.t = tPic; base.vt = video.currentTime;
  const doDet = set.useDet && V.detOk && (S.iter++ % mode().det === 0);
  try {
    const detP = doDet ? (async()=>{ const t0=performance.now(); const hv = V.horizonV(cam, pose), dash = V.dashV > 0 ? V.dashV : cam.vh;
      // the road band finds far cars ~2.6x as often (Dec 18 frames); every third pass still looks at the whole picture
      const band = set.mode === 'car' && (S.detN = (S.detN || 0) + 1) % 3 ? {y0: hv - cam.vh*0.12, y1: Math.min(cam.vh, dash + cam.vh*0.04)} : null;
      const d = await V.detect(pic, band); S.detMs=performance.now()-t0; return d; })() : null;
    // glare map: blown-out patches always; stuck windshield reflections only behind glass while moving
    const moving = set.mode!=='walk' && (S.source==='video' || (S.speed||0) > 2);
    V.findGlare(pic, cam, pose, moving);
    if (S.source==='video') noteStop(video.currentTime, !!V.glare.stopped);
    // never send the dashboard to the AI: cut the picture where the dash covers the whole width
    let cutV = video.videoHeight;
    if (set.mode!=='walk' && V.dashProf){ let deep = 0; V.dashProf.forEach((v,i)=>{ if (!(V.pillars && V.pillars[i]) && v < cam.vh) deep = Math.max(deep, v); }); if (deep) cutV = Math.min(cam.vh, deep + cam.vh*0.02); }
    // recorded videos are stepped frame by frame, so they always get full quality; live picks a fast size and tunes it
    if (!S.sizeSet){ S.sizeSet = true; V.setSize(S.source==='video' ? 512 : set.mode==='walk' ? 448 : 384); }
    // recorded video: every model looks at this exact frame; live each has its own loop
    const laneP = (S.source==='video' && V.laneAIok && !V.egoOk && set.mode!=='walk') ? V.runLaneAI(video, cam, pose).catch(e => { console.warn(e); return null; }) : null;
    const egoP = (S.source==='video' && V.egoOk && set.mode!=='walk') ? V.runEgo(video, cam, pose).catch(e => { console.warn(e); return null; }) : null;
    const opP = (S.source==='video' && V.opOk && set.mode==='car') ? V.runOp(video, cam, pose).catch(e => { console.warn(e); return null; }) : null;
    V.slWide = set.mode==='walk'; const slP = (S.source==='video' && V.slOk) ? V.runSL(video, cam, pose).catch(e => { console.warn(e); return null; }) : null;
    // in a car two looks of three are only at the rows round the horizon, where a far sidewalk, the grass's edge or a side street is a few rows high; the third is the whole picture
    const hv0 = V.horizonV(cam, pose), rows = [Math.max(0, hv0 - cam.f*0.15)/cam.vh, Math.min(hv0 + cam.f*0.183, cutV)/cam.vh], band = set.mode==='car' && (S.segN = (S.segN||0) + 1) % 3 !== 1 && V.whole && rows[1] - rows[0] > 0.1 ? {y0: rows[0], y1: rows[1]} : null;
    const r = await V.segment(pic, set.mode==='walk', cutV, set.mode==='walk', band); r.t = tPic; settle(tPic, pose, base);
    if (laneP) await laneP;
    if (egoP) await egoP;
    if (opP) await opP;
    if (slP){ const q = await slP; if (q){ S.slMs = q.ms; V.slAI = q; S.slMarks = integrateSL(pic, q.dets, cam, pose, base, canMap); } }   // live, signwatch.js does this
    if (S.source!=='video') V.tune(r.run, set.mode==='walk' ? 240 : 170, set.mode==='walk' ? 384 : 320);   // the biggest picture this phone can look at in that many ms
    S.segMs = r.ms; S.frames++;
    // walking: the concrete you stand on is sidewalk, not road (the scene AI can't tell from up close)
    if (set.mode==='walk' && !r.night && typeof WALK !== 'undefined') WALK.surface(r);
    if (maskCv.width!==r.W){ maskCv.width=r.W; maskCv.height=r.H; }
    maskG.putImageData(V.maskImage(r.lab, r.W, r.H), 0, 0);
    if (S.source==='video' && set.tiltAuto!==false && !(S.vpH && S.vpH.length >= 8)){ autoTilt(r, cam); pose.pitch = S.pitch; }
    S.seg = r; S.segPose = {cam, pose, base};
    // From far back in a cab the AI sometimes calls the whole view "car" (it sees a vehicle interior).
    // Then that label means nothing: stop letting it hide paint; real cars still come from the object finder.
    if (set.mode==='car'){ let vc=0, n=0; const L = r.lab; for (let i=0;i<L.length;i+=3){ if (L[i]===255) continue; n++; const k=V.CLASSES[L[i]]; if (k && k.kind==='veh') vc++; }
      S.vehShare = (S.vehShare ?? 0)*0.7 + (n ? vc/n : 0)*0.3; V.vehFlood = S.vehShare > (V.vehFlood ? 0.3 : 0.4); } else V.vehFlood = false;
    findDash(r, cam);
    S.marks = integrate(pic, r, cam, pose, base, canMap);
    if (S.slMarks && V.slAI && performance.now() - V.slAI.done < (S.source==='live' ? 4000 : 1500)) S.marks = S.marks.concat(S.slMarks);
    if (set.mode==='car' && canMap){ Post.capture(pic, r, cam, pose, base, S.source==='video' ? video.currentTime : tPic/1000, S.source==='video' ? 0 : Math.max(0.1, Math.min(0.25, 2.5/Math.max(1, S.speed||0)))); Post.tick(performance.now()); }
    if (detP) S.dets = integrateDet(pic, await detP, cam, pose, base, canMap);
    else if (!set.useDet) S.dets = [];
  } catch(e){ console.error(e); say('AI error: '+e.message); }
  REC.frame(cam, pose, base);
  if (DP.on) DP.frame({pitch:+(pose.pitch/D2R).toFixed(2), roll:+(pose.roll/D2R).toFixed(2), camH:pose.h, night:V.night.on, dashPct: V.dashV ? Math.round((1-V.dashV/cam.vh)*100) : 0,
    lanes:(S.lanes||[]).map(L=>[+L.a.toFixed(2), +L.b.toFixed(3), +L.c.toFixed(4), +L.f0.toFixed(1), +L.f1.toFixed(1), L.yellow?1:0, L.dashed?1:0, L.dbl ? L.dblKind : 0, L.curb ? (L.soft ? 2 : 1) : 0]),
    dets:(S.dets||[]).map(d=>[d.text, Math.round(d.x), Math.round(d.y), Math.round(d.w), Math.round(d.h)]), signs:(S.marks||[]).filter(m=>/sign|stop|tlight/.test(m.o)).map(m=>[m.o, m.text])});
  W.saveSoon(); saveTrouble();
  if (DP.on && performance.now() - S.speedT > 20000){ S.speedT = performance.now(); DP.note({engine: Engine.report(), speed: speeds()}); }
  status();
  if (S.source==='video'){
    // recorded video: step through it frame by frame so nothing is skipped, however slow the phone
    const next = video.currentTime + S.vstep;
    if (next >= video.duration - 0.05){ stopAll(); say('Done. Here is the map.', 4000); return; }
    await seekTo(next);
  }
  setTimeout(loop, 10);
}
// Live: the stand-in lane AI, only when the main one could not load.
async function laneAILoop(){
  if (!S.running) return;
  if (S.source==='video' || !V.laneAIok || V.egoOk || set.mode==='walk' || video.readyState < 2){ setTimeout(laneAILoop, 500); return; }
  const t0 = performance.now();
  try { await V.runLaneAI(video, camModel(), poseNow()); } catch(e){ console.warn(e); }
  S.laneAIms = performance.now() - t0;
  setTimeout(laneAILoop, Math.max(15, S.laneAIms*0.3));
}
// Live: the main lane-line model runs as often as the phone allows, on its own loop (recorded video runs it per frame in loop()).
async function egoLoop(){
  if (!S.running) return;
  if (S.source==='video' || !V.egoOk || set.mode==='walk' || video.readyState < 2){ setTimeout(egoLoop, 500); return; }
  const t0 = performance.now();
  try { await V.runEgo(video, camModel(), poseNow()); } catch(e){ console.warn(e); }
  S.egoMs = performance.now() - t0;
  setTimeout(egoLoop, Math.max(15, S.egoMs*0.2));
}
const opAt = (P, f, k=1) => { let i = 1; while (i < P.length-1 && P[i][0] < f) i++; const a = P[i-1], b = P[i], t = (f-a[0])/Math.max(1e-6, b[0]-a[0]); return a[k] + (b[k]-a[k])*t; };
// Live: openpilot, the second opinion (curbs, real-metre lines), also on its own loop.
async function opLoop(){
  if (!S.running) return;
  if (S.source==='video' || !V.opOk || set.mode!=='car' || video.readyState < 2){ setTimeout(opLoop, 500); return; }
  const t0 = performance.now();
  try { await V.runOp(video, camModel(), poseNow()); } catch(e){ console.warn(e); }
  S.opMs = performance.now() - t0;
  setTimeout(opLoop, Math.max(30, S.opMs*0.5));
}
// Lane lines run on their own faster timer in car mode, using the latest scene mask.
// Runs as often as the phone allows: on every new camera frame (up to ~30 a second in the car), backing off
// automatically if a pass takes long, so the screen never stutters.
function laneLoop(){
  if (!S.running) return;
  const t0 = performance.now();
  laneStep();
  const took = performance.now() - t0; S.laneMs = S.laneMs ? S.laneMs*0.8 + took*0.2 : took;
  const minGap = set.mode==='walk' ? 60 : 12, wait = Math.max(minGap, S.laneMs*2);
  const next = () => setTimeout(laneLoop, Math.max(0, wait - (performance.now()-t0)));
  if (video.requestVideoFrameCallback && S.source==='live') video.requestVideoFrameCallback((t) => {
    if (S.lastVF && t > S.lastVF){ const f = 1000/(t-S.lastVF); S.camFps = S.camFps ? S.camFps*0.9 + f*0.1 : f; } S.lastVF = t; next(); });
  else next();
}
// Curbs: an edge the line finder picks up where the road meets concrete, grass or dirt with no paint on it.
// A painted line has road on both sides; a curb has road on one side only, and the lane AI sees no paint on it.
// Kept per tracked line and smoothed over frames, so a curb stays a curb when a car hides it for a moment.
function curbScan(lanes, cam, pose, tNow){
  const sg = S.seg; if (!sg) return;
  const aiFresh = V.laneFresh();
  const cls = (f, r) => { const p = V.project(f, r, cam, pose); if (!p || p.u < 0 || p.v < 0 || p.u >= cam.vw || p.v >= cam.vh || p.v >= V.dashAt(p.u, cam)) return null;
    return sg.lab[V.cell(sg, cam, p.u, p.v)]; };
  for (const L of lanes){ if (L.seen !== tNow) continue;
    let one = 0, both = 0, paint = 0, pn = 0;
    for (let f=Math.max(4.5, L.f0); f<=Math.min(18, L.f1); f+=1.5){ const r = V.laneAt(L, f);
      const a = cls(f, r - 0.5), b = cls(f, r + 0.5); if (a == null || b == null) continue;
      const ra = a === 0, rb = b === 0;   // Cityscapes 0 = road
      const ga = V.CLASSES[a] && V.CLASSES[a].kind === 'ground', gb = V.CLASSES[b] && V.CLASSES[b].kind === 'ground';
      if (ra && rb) both++; else if ((ra && gb && !rb) || (rb && ga && !ra)) one++;
      if (aiFresh){ const p = V.project(f, r, cam, pose); if (p){ paint += V.lanePaint(p.u, p.v, 3); pn++; } } }
    if (one + both < 3) continue;
    const noPaint = aiFresh && pn ? paint/pn < 90 : !L.yellow;
    let v = one/(one + both) > 0.6 && noPaint && !L.yellow ? 1 : 0;
    // openpilot's road edges are a second opinion: an edge within half a metre of this line at 10 m, and sure of
    // itself, votes curb; no edge anywhere near votes paint (unless both the scene and lane AIs say curb)
    const oe = V.opEdgeNear(V.laneAt(L, 10), 10);
    if (oe && !L.yellow){ if (oe.d < 0.5 && oe.std < 0.6) v = noPaint || one/(one + both) > 0.4 ? 1 : 0.5*v + 0.5; else if (oe.d > 1.5) v *= 0.7; }
    L.curbV = L.curbV == null ? v : L.curbV*0.75 + v*0.25; L.curb = L.curbV > 0.55; }
}
// Walking: every few seconds the painted-line votes and the road edges are refitted (in a worker) into straight
// lines and smooth curbs, and the sidewalk under the walk is traced; the map shows those instead of raw dots.
let walkW = null, walkBusy = false, walkT = 0, walkId = 0;
function walkRefresh(force){
  const now = performance.now(); if (walkBusy || (!force && now - walkT < 6000)) return; walkT = now;
  if (!walkW){ try { walkW = new Worker('walk-worker.js' + Engine.TAG); walkW.onmessage = (ev) => { walkBusy = false;
      if (ev.data && Array.isArray(ev.data.lines)) walkApply(ev.data.lines); };
      walkW.onerror = () => { walkBusy = false; }; } catch(e){ return; } }
  walkBusy = true;
  walkW.postMessage({id: ++walkId, lanes: [...W.lanes], cells: W.cells.blocks(W.path.filter(p => p[4])), LANE: W.LANE, CELL: W.CELL});   // (only the ground near where somebody walked: a map of long drives would fill the phone's memory)
}
// the worker's lines and curbs, plus what only the whole map shows: the sidewalk walked and any cul-de-sac bulb
function walkApply(lines){
  let bulbs = []; try { bulbs = W.walkBulbs = W.findWalkBulbs(); } catch(e){ console.warn('bulbs', e); }
  // a traced curb that lies on a bulb's circle is replaced by the clean circle
  const onBulb = L => bulbs.some(b => { let k = 0; const n = L.pts.length/2; for (let i=0;i<n;i++) if (Math.abs(Math.hypot(L.pts[i*2]-b.e, L.pts[i*2+1]-b.n) - b.r) < 1.2) k++; return k > n*0.6; });
  W.setGridLines(lines.filter(L => !(L.curb && onBulb(L))).concat(bulbs.map(W.bulbCurb)));
  try { W.findSidewalks({walk: true}); } catch(e){ console.warn('sidewalks', e); }
  W.dirty.cells = true;
}
function laneStep(){
  if (mode().lanes && video.readyState>=2 && S.seg){
    // night signal lamps from coloured blobs: only a fallback for when the trained sign/light finder isn't loaded
    const cam = camModel(), pose = poseNow(), base = baseNow(), now = performance.now();   // now = the moment of this picture
    if (S.source==='live'){ const sh = A => { if (!A) return; const m = NAV.moved(A.t, now); A.sh = m ? [m[0], m[1], cam.f, cam.vw/2, cam.vh/2] : null; }; sh(V.egoAI); sh(S.seg); }   // both AIs looked at an earlier picture
    V.lampScan = set.mode==='car' && !V.slOk; V.laneStrict = set.mode==='walk'; V.calScan = set.mode==='car' && (!S.vpH || S.vpH.length < 30 || (S.iter & 3) === 0);
    // on foot, a joint in the sidewalk looks just like a painted line: only paint on the road counts
    const onRoad = d => { if (set.mode!=='walk') return true; const c = V.CLASSES[S.seg.lab[V.cell(S.seg, cam, d.u, d.v)]]; return !!c && c.g==='road'; };
    const road = set.mode==='car' ? roadStep(cam, now) || (V.egoOk && S.source==='live' && typeof ROAD !== 'undefined' ? [] : null) : null;   // the older line finder only stands in while there is no lane model
    const dots = road ? [] : V.lanes(video, S.seg, cam, pose, set.mode==='walk' ? 25 : (V.night.on ? 28 : 36)).filter(onRoad), pts = [];
    V.motion = set.mode==='car' ? {v: S.source==='video' ? vidSpeed() : driving() ? NAV.speed(now) : S.speed||0, hd: travelHeading(now), t: S.source==='video' ? video.currentTime : now/1000} : null;
    const tNow = performance.now(), lanes = road || V.fitLanes(dots, tNow, cam, pose), inLane = new Set();
    if (!road){ calibrate(lanes, cam, tNow); curbScan(lanes, cam, pose, tNow); if (S.source==='video') lensNote(lanes, cam, tNow); }
    if (road){ if (S.roadNew){ S.roadNew = false; const R = S.road, E = V.egoAI, L0 = S.roadHit ? R.lanes(0, null).concat(R.openings(0, null)) : [];   // the lines and the car, both at the moment of that look
        Post.gone(R.taken()); if (S.source==='video') Post.look(E.vt, L0, E.t, R.heading, vidSpeed());
        else if (S.fix){ const g = driving() ? NAV.at(E.t) : predict(E.t), v = NAV.speed(E.t); S.speed = NAV.speed(now); Post.live(E.t/1000, {e:g.e, n:g.n, hd: g.hd ?? travelHeading(E.t), v, gyro: driving() && NAV.gyro(now)}, L0, E.t, true); if (S.curbs) Post.late(S.curbs.give()); } } }
    else if (set.mode==='car'){ Post.camH = null; if (S.source==='video') Post.lanes(video.currentTime, lanes, tNow, vidSpeed());
      else if (S.fix){ const g = predict(now), nav = driving(); if (nav) S.speed = NAV.speed(now); Post.live(now/1000, {e:g.e, n:g.n, hd:travelHeading(now), v: S.speed||0, gyro: nav && NAV.gyro(now)}, lanes, tNow); } }
    wayOn(now);
    for (const L of lanes) if (L.pts && L.seen === lanes[0]?.seen) for (const d of L.pts) inLane.add(d);
    // at speed each spot is seen only a few times, so each sighting counts more
    const rate = Math.min(1, Math.max(0.1, (Math.max(12, S.laneMs*2) || 140)/140));   // runs more often now: each pass counts a bit less
    if (S.fix){ const w = (V.night.on ? 0.7 : 1) * Math.min(4, Math.max(1, (S.speed||0)/6)) * rate;
      // the ground right under the car is road — you're driving on it
      const spd = S.source==='video' ? vidSpeed() : (S.speed||0);
      if (set.mode==='car' && spd > 3) for (let f=0.5; f<=4; f+=0.5) for (let r=-1; r<=1; r+=0.5){ const p = toWorld({fwd:f, right:r}, base); W.voteGround(p.e, p.n, 'road', 0.5); }
      // between two lane lines one lane apart is road, whatever the scene AI thinks (at night it often can't tell)
      if (set.mode!=='walk' && ((S.laneFill = (S.laneFill||0) + 1) % 4 === 0)){
        const cur = lanes.filter(L => (road ? tNow - L.seen < 900 : L.seen === tNow) && L.hits >= 2).sort((a,b) => a.a - b.a);
        for (let i=0;i+1<cur.length;i++){ const A = cur[i], B = cur[i+1];
          const f0 = Math.max(4.5, Math.max(A.f0, B.f0)), f1 = Math.min(28, Math.min(A.f1, B.f1));
          for (let f=f0; f<=f1; f+=0.5){ const ra = V.laneAt(A, f), rb = V.laneAt(B, f), gap = rb - ra;
            if (gap < 2.6 || gap > 5) continue;
            for (let r=ra+0.25; r<rb-0.1; r+=0.5){ const p = toWorld({fwd:f, right:r}, base); W.voteGround(p.e, p.n, 'road', 0.35*w/(1+f/15)); } } } }
      for (const d of dots){ if (set.mode==='car' && d.gp.fwd < 4.5) continue;
        const p = toWorld(d.gp, base), k = inLane.has(d) ? 1 : 0.25;   // stray specks count much less
        W.voteLane(p.e, p.n, d.yellow, k*w/(1+d.gp.dist/10)); if (k===1 && pts.length<120) pts.push([p.e,p.n,0.06, 1, d.yellow?0.82:1, d.yellow?0.24:1]); } }
    if (pts.length && !(Post.on && W.lines.length) && set.mode!=='walk') M3.addPoints(pts);
    if (set.mode==='walk' && S.running) walkRefresh(false);
    S.laneDots = dots; S.lanes = lanes; S.lanePose = {cam, pose};
    // night signals: assume the usual ~5.5 m lamp height to place them (their size in the picture is all glow)
    S.lamps = [];
    for (const L of (V.slOk ? [] : V.lampDots || [])){
      if (V.inGlare(L.u, L.v, cam)) continue;
      if (V.isFrozen(L.u-6, L.v-6, L.u+6, L.v+6, cam)) continue;
      const hv = V.horizonV(cam, pose), ang = Math.atan((hv - L.v)/cam.f);
      if (L.v > hv - 0.01*cam.vh) continue;   // below the horizon: a lit phone, dash light or tail light, not a signal up on a pole
      const dist = Math.min(70, (5.5 - pose.h)/Math.tan(Math.max(0.02, ang))); if (!(dist > 8)) continue;   // near the horizon: far off; ~70 m
      const gp = V.atDistance(L.u, L.v, dist, cam, pose);
      S.lamps.push({...L, dist});
      if (S.fix || S.source==='video'){ const wp = toWorld(gp, base);
        const look = lookAt(L.u - 6, L.v - 6, 12, 12, 'tlight', base, pose, cam); look.sa = 1.5; const ob = W.sightAll([{o: 'tlight', look, hd: base.hd + Math.PI, px: 12, info: {orient:'vertical', heads:3, lit:L.col, px: 1}}], 'n' + S.frames + ':' + S.lamps.length, {e: base.e, n: base.n, ch: pose.h})[0];
        if (ob){ ob.lit = L.col; ob.litT = Date.now(); } } }
  } else { S.laneDots = []; S.lanes = []; wayOn(performance.now()); }
}

// A sign's words were just read: show it on the camera view and refresh the 3D map.
function signRead(ob){
  if (typeof SIGNLIB !== 'undefined' && ob.mutcd) SIGNLIB.load().then(() => { if (SIGNLIB.of(ob)) W.replace(ob); });   // in the official catalogue: its true size sharpens its place
  W.dirty.objs = true; if (M3.visible) M3.refreshObjs();
  showSign(ob);
}
// Signs just recognised show up as what they are: the official drawing (or the words of a street sign), for a few seconds.
function showSign(ob){
  if (!ob || ob.o === 'tlight' || !(ob.sure || ob.manual)) return; const lib = typeof SIGNLIB !== 'undefined' ? SIGNLIB.of(ob) : null;
  if (!lib && (!ob.label || ob.cat === 'business' || /^(Sign|Highway sign|Warning sign|Info sign|Not a sign)$/.test(ob.label))) return;
  const key = lib ? lib + (ob.flip ? '~' : '') : ob.label, was = S.shown = S.shown || new Map(); if (was.get(ob.id) === key) return; was.set(ob.id, key);
  const box = $('seen'), el = document.createElement(lib ? 'img' : 'span'); if (lib){ el.src = SIGNLIB.file(lib); el.alt = ob.label || 'Sign'; if (ob.flip) el.className = 'flip'; } else el.textContent = ob.label;
  box.prepend(el); while (box.children.length > 3) box.lastChild.remove(); setTimeout(() => el.classList.add('bye'), 7000); setTimeout(() => el.remove(), 7600);
}
// The speed limit in force: the last such sign passed that faced the car, until the car turns off that road.
function limitNow(b){
  let L = S.limit; if (L && Math.cos(L.hd - b.hd) < 0.3) L = null;
  if (S.running && set.mode !== 'walk') for (const ob of W.objs){ const m = ob.sure && /^R02-01_(\d+)$/.exec(ob.lib || ''); if (!m || L && L.id === ob.id) continue;
    const de = ob.e - b.e, dn = ob.n - b.n, along = de*Math.sin(b.hd) + dn*Math.cos(b.hd), across = de*Math.cos(b.hd) - dn*Math.sin(b.hd); if (along < 12 && along > -40 && Math.abs(across) < 25 && (ob.hd == null || Math.cos(ob.hd - b.hd) < -0.5) && !(L && along < L.along)) L = {id: ob.id, n: m[1], hd: b.hd, along}; }
  if (L){ const ob = W.objs.find(o => o.id === L.id); if (ob){ L.along = (ob.e - b.e)*Math.sin(b.hd) + (ob.n - b.n)*Math.cos(b.hd); const m = /^R02-01_(\d+)$/.exec(ob.lib || ''); if (m) L.n = m[1]; } }
  S.limit = L; const n = S.running && L ? L.n : '', im = $('limit'); if (im.dataset.n === n) return; im.dataset.n = n; im.hidden = !n; if (n){ im.src = SIGNLIB.file('R02-01_' + n); im.alt = 'Speed limit ' + n; }
}


// Videos carry no speed. Assume cruising speed, except while the view ahead stands still (waiting at a light,
// in traffic): then the car is stopped. A stop must hold for most of 2 s (single still readings happen while
// moving), and pulling away ramps back up over ~4 s instead of jumping to cruising speed.
const VCRUISE = () => set.mode==='walk' ? 1.3 : set.mode==='car' ? 11 : 8;
function noteStop(t, still){
  const H = S.stopH || (S.stopH = []); if (H.length && t <= H[H.length-1].t + 0.04){ if (t < H[H.length-1].t - 1) H.length = 0; else return; }
  H.push({t, still}); while (H.length && H[0].t < t - 2) H.shift();
  const stopNow = H.length >= 4 && H.filter(h => h.still).length >= H.length*0.85 && t - H[0].t > 1.2;
  if (stopNow){ S.vStopT = t; S.vStopped = true; } else if (S.vStopped && !H.slice(-3).some(h => h.still)) S.vStopped = false;
}
function vidSpeed(){
  if (S.track) return Math.max(0.01, trackAt(video.currentTime).sp);
  if (S.vStopped) return 0.01;
  const since = S.vStopT != null ? video.currentTime - S.vStopT : 99;
  return VCRUISE()*Math.max(0.15, Math.min(1, since/4));
}
// Scene mask -> ground votes, object sightings and point-cloud points.
function integrate(pic, r, cam, pose, base, canMap){
  const {lab, W:MW, H:MH} = r, sx = cam.vw/MW, sy = cam.vh/MH, marks = [], pts = [], feet = [], cell = 0.6*Math.max(sx, sy)/cam.f;
  const night = r.night, wN = night ? 0.45 : 1, maxG = night ? Math.min(mode().maxG, 11) : mode().maxG;
  // sidewalks are worth reaching for far out (across a wide road, down a side street): in daylight only the
  // sidewalk class is taken past the normal ground range, at the low weight distance already gives it
  const maxS = night ? maxG : ({car: 40, side: 30, walk: 25})[set.mode] || maxG;
  // the ground ahead (ground.js). At freeway speed and in the dark, what is not road is only the verge: the AI calls any pale shoulder or barrier a sidewalk then (24 night photos from comma10k)
  if (canMap && set.mode !== 'walk' && r.soft){ const G = S.ground = S.ground || GROUND.make({cell: W.CELL, vote: W.voteGround}), car = set.mode === 'car'; G.look(r.soft, {cam, pose, base, near: car ? 4 : 2, far: car ? (night ? 30 : 60) : night ? 15 : 30, w: wN*(r.y0 == null && car ? 0.5 : 1), verge: night || (S.speed||0) > 22, glare: (u, v) => V.inGlare(u, v, cam), t: r.t, hold: later(r.t), blind: blind(), sure: sure()}); }
  else if (canMap){
    for (let y=1; y<MH; y+=2) for (let x=(y>>1)&1; x<MW; x+=2){
      const c = V.CLASSES[lab[y*MW+x]]; if (!c || c.kind!=='ground') continue;
      if (V.inGlare((x+0.5)*sx, (y+0.5)*sy, cam)) continue;
      const gp = V.toGround((x+0.5)*sx, (y+0.5)*sy, cam, pose, c.g === 'sidewalk' || (set.mode==='walk' && c.g==='road') ? maxS : maxG);   // walking: the road beside you is 5-20 m off
      if (!gp) continue;
      // from a car, shiny asphalt (and the hood's reflection) looks like "water" to the AI: near the car it's road
      if (set.mode==='car' && gp.fwd < 4) continue;              // the hood hides the first few metres: anything "there" is the car itself
      let g = c.g; if (set.mode!=='walk' && g==='water' && gp.dist < 20) g = 'road';
      const w = toWorld(gp, base), fillK = night && g!=='road' && g!=='sidewalk' ? 0.25 : 1; W.voteGround(w.e, w.n, g, wN*fillK/(1+gp.dist/4));
      if ((x+y)%4===1) { const k = rgb(c.col), j = gp.dist*0.03; pts.push([w.e+(Math.random()-0.5)*j*4, w.n+(Math.random()-0.5)*j*4, 0.06, k[0]*0.55, k[1]*0.55, k[2]*0.55]); }
    }
  }
  // walls / fences / barriers: where each one meets the ground (the lowest wall pixel with ground right under it)
  // is a well-placed point; these build the barrier grid that dividers are traced from after the drive
  const walls = canMap ? FEET.walls(r, cam, V, (u, v) => V.inGlare(u, v, cam)) : [];   // (onto the map with the poles and boxes, when the slope is known: footShow)
  if (!S.signHeat) S.signHeat = new Float32Array(16*9);
  if ((S.speed||0) > 2 || S.source==='video') for (let i=0;i<S.signHeat.length;i++) S.signHeat[i] *= 0.93;
  for (const b of V.blobs(lab, MW, MH)){
    if (b.o==='house' || r.y1 && (b.y1 < r.y0 || b.y1 >= r.y1 - 1)) continue;   // buildings aren't mapped for now: the map is about the road; and a thing's foot must be in the rows just looked at
    const u = (b.bx+0.5)*sx, v = (b.y1+1)*sy, wpx = (b.x1-b.x0+1)*sx;
    let gp = null, w = 0, h = 0, hd = null, label = '', img = null;
    if (V.inGlare(u, Math.min(cam.vh-1, v), cam) || V.inGlare(u, ((b.y0+b.y1+1)/2)*sy, cam)) continue;   // seen through glare: don't trust it
    let extra = null, signBox = null;
    if (b.o==='sign'){
      const hpx = (b.y1-b.y0+1)*sy, cx = ((b.x0+b.x1+1)/2), cy = ((b.y0+b.y1+1)/2);
      if (V.nearVeh(lab, MW, MH, Math.min(MW-1,cx|0), Math.min(MH-1,cy|0), 1)) continue;           // on/next to a car: tail light, plate, bumper sticker
      const P = V.patch(pic, b.x0*sx, b.y0*sy, wpx, hpx);
      if (P.lum < (night ? 28 : 40)) continue;                     // dark patch: nothing a sign would show
      if (P.clip > 0.3 && P.green < 0.2 && P.blue < 0.2) continue; // a lamp, headlight or streetlight, not a sign
      if (night && P.red > 0.3 && P.white < 0.06) continue;         // glowing red with no white letters = tail light
      if (b.touchesBottom || b.touchesTop && P.green < 0.3) continue;
      if (V.isFrozen(b.x0*sx, b.y0*sy, b.x0*sx+wpx, b.y0*sy+hpx, cam)) continue;   // stays put while driving: the phone, a sticker, the mount
      // a real sign drifts across the picture as you pass it; one that sits in the same spot frame after frame
      // while you drive is in the car (a phone, a sticker). Count hits per patch of the picture.
      if (set.mode!=='walk'){ const hk = Math.min(15, Math.floor(cx/MW*16)) + 16*Math.min(8, Math.floor(cy/MH*9));
        S.signHeat[hk] += 1; if (S.signHeat[hk] > 10) continue; }
      if (set.mode!=='walk' && (b.y1+1)*sy > V.dashAt(cx*sx, cam) - 0.04*cam.vh) continue;   // sitting on the dash edge
      const K = V.signKind(P), d = cam.f*K.w/wpx; if (d<3 || d>(night ? Math.min(K.max, 60) : K.max)) continue;
      // a sign that close stands 2 m+ up, above the camera: one well below the horizon is in the car (a phone screen)
      if (d < 8 && cy*sy > V.horizonV(cam, pose) + 0.04*cam.vh) continue;
      gp = V.atDistance(cx*sx, cy*sy, d, cam, pose); label = K.label;
      if (gp.up < 0.3) continue;                                    // signs stand up off the road; this is on the road surface
      hd = base.hd + Math.PI;                                       // the sign faces you
      if (wpx >= 26) img = V.snap(pic, b.x0*sx, b.y0*sy, wpx, hpx);
      extra = {r: Math.max(2, d*0.15), label: K.label};
      w = K.w; signBox = {x:b.x0*sx, y:b.y0*sy, w:wpx, h:hpx, cat:K.kind, up:gp.up};
    } else if (b.o==='tlight'){
      // A signal hangs 4.5-6 m up, so it is always above the horizon in the picture. Anything lit below it
      // (a phone on the dash, its reflection, a tail light) is not a signal, however red or green it glows.
      const hpx = (b.y1-b.y0+1)*sy, cx = (b.x0+b.x1+1)/2*sx, cy = (b.y0+b.y1+1)/2*sy;
      if (b.touchesBottom || cy > V.horizonV(cam, pose) - 0.01*cam.vh) continue;
      if (set.mode!=='walk' && b.y1*sy > V.dashAt(cx, cam) - 0.04*cam.vh) continue;
      if (V.isFrozen(b.x0*sx, b.y0*sy, b.x0*sx+wpx, b.y0*sy+hpx, cam)) continue;   // stays put while driving: it's in the car
      const d = cam.f*0.35/Math.max(4, Math.min(wpx, hpx)); if (d < 4 || d > 70) continue;
      gp = V.atDistance(cx, cy, d, cam, pose); if (gp.up < 2.5) continue;
      const tl = V.lightInfo(pic, b.x0*sx, b.y0*sy, wpx, hpx, gp);
      if (!V.night.on && !tl.housing) continue;   // no dark housing: a sign, a lamp post or a window, not a signal head
      if (wpx >= 26) img = V.snap(pic, b.x0*sx, b.y0*sy, wpx, hpx);
      hd = base.hd + Math.PI; w = 0.35; label = 'Traffic light';
      extra = {r: Math.max(2, d*0.12), info: tl};
    } else {
      if (b.touchesBottom) continue;
      gp = V.toGround(u, v, cam, pose, b.o==='pole' || b.o==='tree' ? Math.max(60, mode().maxO) : mode().maxO);   // (beside the road a pole leaves an upright picture some 25 m ahead)
      if (!gp){ if (canMap && !night && /^(pole|box|light|tree|shrub)$/.test(b.o) && later(r.t || 0)){ const it = FEET.item(b, sx, sy, cam, wN < 1 ? 0.7 : 1, r, V); if (it) feet.push(it); } continue; }   // (at the horizon or above it: where the road climbs, it can still stand near)
      if (set.mode==='car'){
        if (gp.fwd < 4) continue;                                   // hood / dashboard
        if (Math.abs(gp.right) < 1.3 && gp.fwd < 12) continue;      // nothing but cars stands in your own lane just ahead
        if (night && ['shrub','railing','bench','planter','steps','fountain','flag','mailbox','hydrant','meter'].includes(b.o)) continue;   // too small to trust at night from a moving car
      }
      if (night && gp.dist > (b.o==='pole'?25:15)) continue;
      w = b.touchesSide ? 0 : wpx*gp.dist/cam.f;                  // cut off by the frame edge: width unknown
      if (!b.touchesTop) h = V.heightAt(u, b.y0*sy, gp.dist, cam, pose);   // top out of frame: height unknown
      // low "trees" are shrubs; short "poles" are utility boxes or bollards
      if (b.o==='tree' && h>0 && h<2.2) b.o = 'shrub';
      if ((b.o==='pole'||b.o==='light') && h>0 && h<1.8){ if (w>=0.35) b.o = 'box'; else h = 0; }   // thin short piece = pole partly hidden
      if (b.o==='house' || b.o==='fence'){
        const A = V.toGround((b.bl+0.5)*sx, v, cam, pose, 60), B = V.toGround((b.br+0.5)*sx, v, cam, pose, 60);
        if (A && B){
          const wa = toWorld(A, base), wb = toWorld(B, base);
          w = Math.hypot(wb.e-wa.e, wb.n-wa.n);
          let ne = -(wb.n-wa.n), nn = (wb.e-wa.e);
          const me=(wa.e+wb.e)/2-base.e, mn=(wa.n+wb.n)/2-base.n; if (ne*me+nn*mn < 0){ ne=-ne; nn=-nn; }
          hd = Math.atan2(ne, nn);
          gp = {fwd:(A.fwd+B.fwd)/2, right:(A.right+B.right)/2, dist:(A.dist+B.dist)/2};
        }
        if (b.touchesSide && b.o==='house') w = Math.max(w, 8);
      }
      label = {tree:'Tree', shrub:'Shrub', box:'Utility box', house: set.mode==='walk' ? 'House' : 'Building', pole:'Pole', light:'Streetlight', fence:'Fence'}[b.o] || (W.OBJ[b.o]?.name || b.o);
    }
    if (canMap){
      const fast = set.mode!=='walk' ? Math.min(3, Math.max(1, (S.speed||0)/8)) : 1;   // at speed, each thing is seen only a couple of times
      // the trained sign finder is far better at signs and signals: once it runs, the scene AI's coarse patches are not needed
      const wp = toWorld(gp, base), thing = /sign|tlight/.test(b.o); let ob = null;
      if (/^(pole|box|light|tree|shrub)$/.test(b.o)){                // placed by several looks together, below
        const it = FEET.item(b, sx, sy, cam, wN < 1 ? 0.7 : 1, r, V); if (!it) continue; feet.push(it); }
      else if (!thing){ if (set.mode !== 'car' || b.o !== 'fence') ob = W.sight(b.o, wp.e, wp.n, w, h, false, hd, wN*fast, img, wpx, extra); }   // (from a car, walls and fences are traced as lines after the drive)
      else if (!V.slOk){ const look = lookAt(b.x0*sx, b.y0*sy, wpx, (b.y1-b.y0+1)*sy, b.o, base, pose, cam); look.sa = 0.5; ob = W.sightAll([{o: b.o, look, hd, px: wpx, cat: signBox && signBox.cat, label: extra && extra.label, info: extra && extra.info, snap: img ? () => img : null}], 'm' + r.t + ':' + b.x0 + ',' + b.y0, {e: base.e, n: base.n, ch: pose.h})[0]; }
      if (ob && signBox) SR.offer(ob, pic, signBox.x, signBox.y, signBox.w, signBox.h, signRead);
      if (ob && b.o==='tlight'){ if (extra.info?.lit){ ob.lit = extra.info.lit; ob.litT = Date.now(); } }
      // vertical point columns for the point cloud
      const col = rgb((V.CLASSES[{tree:8,shrub:8,box:5,house:2,pole:5,light:5,sign:7,fence:4,tlight:6}[b.o]] || {col:[200,200,200]}).col);
      const n = b.o==='house' ? 40 : 14;
      for (let i=0;i<n;i++){
        const xx = b.x0 + Math.random()*(b.x1-b.x0+1), yy = b.y0 + Math.random()*(b.y1-b.y0+1);
        if (lab[Math.min(MH-1,yy|0)*MW + Math.min(MW-1,xx|0)] !== lab[(b.y1)*MW + b.bx]) continue;
        const q = V.atDistance(xx*sx, yy*sy, gp.dist, cam, pose), wq = toWorld(q, base);
        pts.push([wq.e, wq.n, Math.max(0, q.up), col[0], col[1], col[2]]);
      }
    }
    if (V.slOk && /sign|tlight/.test(b.o)) continue;                 // the sign finder boxes those itself
    marks.push({u, v: b.o==='sign' ? (b.y1+1)*sy : v, x0:b.x0*sx, y0:b.y0*sy, x1:(b.x1+1)*sx, y1:(b.y1+1)*sy, text:`${label} · ${gp.dist.toFixed(1)} m`, o:b.o, at: anchor(gp, base, cam, wpx, (b.y1-b.y0+1)*sy)});
  }
  if (canMap) footSee({items: feet, walls, wallW: wN, reach: maxG, shot: 'g' + Math.round(r.t || 0), cam, pose, base, seen: FEET.missing(r, cam, base, night, V)});   // seen: what this picture should have shown
  if (pts.length) M3.addPoints(pts);
  return marks;
}
// Signs and traffic lights boxed by the sign/light finder. What cannot be one is dropped (in the car, on the dash, down on
// the road); the rest goes to the map all at once (W.sightAll), and is photographed and read.
function integrateSL(pic, dets, cam, pose, base, canMap){
  const marks = [], night = base.night ?? V.night.on, hv = V.horizonV(cam, pose), L = [], tiles = V.slTiles(cam, pose);
  for (const b of dets){
    const cx = b.x + b.w/2, cy = b.y + b.h/2; if (b.w < 4 || b.h < 4) continue;
    if (V.pillars && V.pillars[Math.max(0, Math.min(63, Math.floor(cx/cam.vw*64)))]) continue;          // behind a windshield pillar
    if (V.isFrozen(b.x, b.y, b.x+b.w, b.y+b.h, cam)) continue;                                    // stays put while driving: in the car
    if (set.mode!=='walk' && b.y + b.h > V.dashAt(cx, cam) - 0.04*cam.vh) continue;                 // on the dash edge
    const look = lookAt(b.x, b.y, b.w, b.h, b.o, base, pose, cam), it = {b, o: b.o, look, hd: base.hd + Math.PI, px: b.w, asp: b.w/b.h, q: b.q, snap: () => V.snap(pic, b.x, b.y, b.w, b.h)};
    it.ipx = b.x > 2 && b.y > 2 && b.x + b.w < cam.vw - 2 && b.y + b.h < cam.vh - 2 ? b.w : b.w*0.4;   // a picture with a part missing is only better than none
    if (b.o === 'sign'){
      // with the matcher's answer (V.matchSigns) even an unsure find can count, and one that looks like nothing in the catalogue does not
      const m = b.fit ? b.p : null, one = m >= 0.4 ? SIGNLIB.best(b.fit) : null, clear = one && SIGNLIB.sure(one);
      if (m != null ? m < 0.12 : b.s < (night ? 0.28 : 0.2)) continue;
      if (!clear && dets.some(q => q.o === 'tlight' && q.s > b.s*0.8 && (m == null || q.s > 0.3) && Math.max(0, Math.min(q.x+q.w, b.x+b.w) - Math.max(q.x, b.x))*Math.max(0, Math.min(q.y+q.h, b.y+b.h) - Math.max(q.y, b.y)) > 0.5*Math.min(q.w*q.h, b.w*b.h))) continue;   // a signal head is not a sign
      it.ev = m != null ? Math.max(0.15, Math.min(1, m*1.4)) : b.s >= (night ? 0.4 : 0.33) ? 1 : 0.4; it.fit = b.fit;   // several weak looks that agree on one spot are as good as a clear one
      const P = V.patch(pic, b.x, b.y, b.w, b.h);
      if (!clear && (P.lum < (night ? 28 : 40) || night && P.red > 0.3 && P.white < 0.06)) continue;  // too dark for a sign; glowing red without letters: a tail light
      const size = clear && SIGNLIB.size(one.id), K = size ? {kind: SIGNLIB.kind(one.id), label: SIGNLIB.kind(one.id) === 'warning' ? 'Warning sign' : 'Sign', w: size[0]} : V.signKind(P), d = cam.f*K.w/b.w; if (d < 2.5) continue;
      if (d < 8 && cy > hv + 0.04*cam.vh) continue;                                                  // close and low: in the car
      if (pose.h + look.te*d < 0.7 - d*0.012) continue;                                              // signs stand up off the road
      it.cat = K.kind; it.label = K.label; it.d = d;
    } else {
      if (b.s < 0.35 || cy > hv - 0.01*cam.vh) continue;                                             // signals hang above the horizon
      const long = Math.max(b.w, b.h), d = cam.f*1.05/long; if (pose.h + look.te*d < 2.8 || long >= 35 && b.w > 0.86*b.h && b.w < 1.9*b.h) continue;   // hung too low, or square: a tree, a chimney (on real road pictures no marked signal of that size was)
      const tl = V.lightInfo(pic, b.x, b.y, b.w, b.h, null);
      // the lamp's colour isn't mapped, but a working signal always shows one lit lamp; streetlight heads
      // (flat, white or sodium-orange) and lit windows don't. By day a signal has its dark housing.
      const lit = tl.lit === 'red' || tl.lit === 'green' || tl.lit === 'yellow';
      if (long >= 16 && (night ? !lit : !(tl.housing || lit)) || b.w > 2.6*b.h && tl.lit !== 'red' && tl.lit !== 'green') it.veto = true;
      it.info = tl; it.label = 'Traffic light'; it.d = d;
    }
    L.push(it);
  }
  // what this photo should have shown: in the finder's view, big enough, not behind a car (known only for a fresh photo)
  const fresh = performance.now() - (base.t || 0) < 1500 && S.seg, seen = !fresh ? null : (ob, p) => { if (p.d < 7 || p.d > 75) return 0; const a = p.az - base.hd, q = V.project(Math.cos(a)*p.d, Math.sin(a)*p.d, cam, pose, ob.up), w = cam.f*ob.w/p.d; if (!q || w < (ob.o === 'tlight' ? 8 : 15)) return 0;
    const m = w*0.8 + cam.vw*0.02; if (!tiles.some(t => q.u > t.x + m && q.u < t.x + t.w - m && q.v > t.y + m && q.v < t.y + t.h - m)) return 0; const c = V.CLASSES[S.seg.lab[V.cell(S.seg, cam, q.u, q.v)]]; return c && c.kind === 'veh' ? 0 : w < 22 ? 0.5 : 1; };
  const obs = canMap ? W.sightAll(L, 's' + Math.round(base.t || 0), {e: base.e, n: base.n, ch: pose.h}, seen) : [];
  L.forEach((it, i) => { const b = it.b, ob = obs[i]; if (it.veto) return; let d = it.d, at;
    if (ob){ ob.byModel = true; showSign(ob); if (b.o === 'sign' && it.ipx === b.w) SR.offer(ob, pic, b.x, b.y, b.w, b.h, signRead, b.q); d = Math.hypot(ob.e - base.e, ob.n - base.n); at = {e: ob.e, n: ob.n, up: ob.up, w: b.w*d/cam.f, h: b.h*d/cam.f}; }
    else at = anchor(V.atDistance(b.x + b.w/2, b.y + b.h/2, d, cam, pose), base, cam, b.w, b.h);
    if (!set.debugOv && !(ob && ob.sure) && !(b.o === 'sign' ? (b.fit ? b.p >= 0.45 : it.ev === 1) : b.s >= 0.5)) return;   // an unsure look counts for the map, but is not shown as if it were a sign
    marks.push({u: b.x + b.w/2, v: b.y + b.h, x0: b.x, y0: b.y, x1: b.x+b.w, y1: b.y+b.h, text: `${ob && ob.label || it.label} · ${d.toFixed(0)} m`, o: b.o, at}); });
  return marks;
}
function integrateDet(pic, dets, cam, pose, base, canMap){
  const out = [], agents = [], cars = [];
  for (const d of dets){
    const spec = V.DET[d.class], [x,y,w,h] = d.bbox; let gp = null;
    if (w*h > cam.vw*cam.vh*0.45 || (w > cam.vw*0.8 && h > cam.vh*0.5)) continue;   // fills the picture: that's your own cab/car, seen from inside
    if (spec.ground) gp = V.toGround(x+w/2, y+h, cam, pose, 60);
    // Car mode: other cars are seen from behind or head-on, so their box width is their real width (≈1.85 m).
    // That gives a second distance that still works at night when the tyres/bottom edge can't be seen.
    if (spec.rear && set.mode==='car' && w > 12 && y+h < cam.vh-2){
      const dW = cam.f*spec.rear/w;
      if (dW > 2 && dW < 80){
        const byW = V.atDistance(x+w/2, y+h, dW, cam, pose);
        if (!gp || Math.abs(gp.dist-dW)/dW > 0.35) gp = {fwd:byW.fwd, right:byW.right, dist:dW};        // the two disagree: trust the width
        else gp = {fwd:(gp.fwd+byW.fwd)/2, right:(gp.right+byW.right)/2, dist:(gp.dist+dW)/2};
      }
    }
    else if (spec.o==='tlight' && (y+h/2 > V.horizonV(cam, pose) - 0.01*cam.vh || V.isFrozen(x, y, x+w, y+h, cam))) continue;   // below the horizon or riding along with us: not a signal
    else { const side = spec.o==='tlight' ? Math.min(w, h) : w, dist = cam.f*spec.w/side;   // a light's housing is ~0.35 m across whichever way it's hung
      if (dist>1 && dist<(spec.o==='tlight' ? 70 : 40)) gp = V.atDistance(x+w/2, y+h/2, dist, cam, pose); }
    out.push({x,y,w,h, at: gp && gp.up != null ? anchor(gp, base, cam, w, h) : null, text: spec.label + (gp?` · ${gp.dist.toFixed(1)} m`:''), kind: spec.agent ? 'agent' : spec.o==='stop' ? 'stop' : 'obj'});
    if (!gp || !canMap) continue;
    const wp = toWorld(gp, base);
    if (spec.agent){
      if (spec.rear && set.mode === 'car') cars.push({e: wp.e, n: wp.n, d: gp.dist});
      // place the box centre a little behind the contact point
      // the near face (back of a car ahead, front of an oncoming one) is what we see: the centre is half a car further away,
      // and the car points along the road, parallel to us
      const depth = {car:2.2,truck:3.5,bus:5,person:0.3,bike:0.9}[spec.agent]||1, a = base.hd + Math.atan2(gp.right, gp.fwd), s=Math.sin(a), c=Math.cos(a);
      agents.push({kind:spec.agent, e:wp.e+s*depth, n:wp.n+c*depth, hd: set.mode==='side' ? base.hd - yaw() : base.hd});
    } else {
      const img = (spec.o==='stop'||spec.o==='tlight') && w>=26 ? V.snap(pic, x, y, w, h) : null;
      const tl = spec.o==='tlight' ? V.lightInfo(pic, x, y, w, h, gp) : null;
      if (tl && (V.slOk || !V.night.on && !tl.housing)) continue;
      const ob = /stop|tlight/.test(spec.o) ? W.sightAll([{o: spec.o, look: lookAt(x, y, w, h, spec.o, base, pose, cam), hd: base.hd + Math.PI, px: w, cat: spec.o === 'stop' ? 'regulatory' : null, label: spec.o === 'stop' ? 'Stop' : null, info: tl, snap: img ? () => img : null}], 'd' + (base.t || 0) + ':' + Math.round(x), {e: base.e, n: base.n, ch: pose.h})[0]
        : spec.ground ? footSee({items: [{o: spec.o, u: x + w/2, v: y + h, w, top: y, q: 1.5/cam.f, sa: 0.3, px: w, hd: base.hd + Math.PI}], shot: 'd' + (base.t || 0) + ':' + Math.round(x), cam, pose, base})
        : W.sight(spec.o, wp.e, wp.n, 0, 0, false, base.hd+Math.PI, V.night.on?0.6:1, img, w, {});
      if (ob && spec.o==='stop') SR.offer(ob, pic, x, y, w, h, signRead);
      if (tl){ const o2 = out[out.length-1]; o2.text = 'Traffic light · ' + [tl.lit, tl.heads>1 ? tl.heads+' lamps '+tl.orient : null, tl.mount].filter(Boolean).join(' · ') + ` · ${gp.dist.toFixed(0)} m`; o2.lit = tl.lit; }
      if (ob && tl){ ob.lit = tl.lit; ob.litT = Date.now(); }
    }
  }
  if (agents.length) M3.setAgents(agents);
  if (set.mode === 'car' && canMap && (S.speed||0) > 3) Post.vehicles(S.source === 'video' ? base.vt : base.t/1000, {e: base.e, n: base.n, hd: base.hd - yaw()}, S.speed, cars);   // is there traffic the other way?
  return out;
}

// ---------- camera view ----------
function coverRect(){ const cw=cv.width, ch=cv.height, vw=video.videoWidth||16, vh=video.videoHeight||9; const s=Math.max(cw/vw, ch/vh); return {s, ox:(cw-vw*s)/2, oy:(ch-vh*s)/2}; }
const COL = {tree:'#28e678', shrub:'#1e8c46', box:'#c0c8c4', house:'#78aaff', pole:'#ffd23c', light:'#fff08a', sign:'#ff5ac8', fence:'#c88cff'};
let dpr = 1;
const lastCv = document.createElement('canvas'), lastG = lastCv.getContext('2d'); lastCv.width = 1;
function draw(t){
  requestAnimationFrame(draw); if (S.plane && S.running) S.plane.work(4);   // (measuring how the phone sits over the road: a few milliseconds of every frame)
  // how smooth is the screen? (goes into the drive export)
  if (S.drawT){ const gap = t - S.drawT; if (gap < 2000){ S.fps = S.fps ? 1/(0.95/S.fps + 0.05*Math.max(1, gap)/1000) : 1000/Math.max(1, gap); S.gapMax = Math.max((S.gapMax||0)*0.998, gap); } } S.drawT = t;
  if ($('camSec').hidden) return;
  dpr = Math.min(devicePixelRatio||1, 2);
  const cw = Math.round(cv.clientWidth*dpr), ch = Math.round(cv.clientHeight*dpr);
  if (cv.width!==cw || cv.height!==ch){ cv.width=cw; cv.height=ch; }
  g.fillStyle='#000'; g.fillRect(0,0,cw,ch);
  // a video file steps by seeking: while it seeks there's no picture, so keep showing the last one
  const fresh = video.readyState >= 2 && !video.seeking;
  if (!fresh && !(S.source==='video' && lastCv.width > 1)) return;
  if (fresh && S.source==='video'){ if (lastCv.width!==video.videoWidth || lastCv.height!==video.videoHeight){ lastCv.width=video.videoWidth; lastCv.height=video.videoHeight; } lastG.drawImage(video, 0, 0); }
  const pic = S.source==='video' ? lastCv : video;
  const R = coverRect(), X = u => R.ox+u*R.s, Y = v => R.oy+v*R.s, VW = video.videoWidth*R.s, VH = video.videoHeight*R.s;
  // at night, show the brightened picture the AI is working from
  if (set.debugOv && V.night.on && canFilter){ g.filter = `brightness(${Math.min(3.2, Math.max(1.3, V.night.gain*0.9)).toFixed(2)}) contrast(1.1) saturate(0.55)`; }
  g.drawImage(pic, R.ox, R.oy, VW, VH); if (canFilter) g.filter = 'none';
  const cam = camModel(), pose = poseNow();
  if (S.seg && set.showSeg){ g.globalAlpha=0.45; g.imageSmoothingEnabled=true; g.drawImage(maskCv, R.ox, R.oy, VW, VH); g.globalAlpha=1; }
  g.font = `600 ${Math.round(13*dpr)}px -apple-system, system-ui, sans-serif`; g.lineJoin='round';
  // everything drawn over the road stops at the dashboard edge
  let dashPath = null;
  if (V.dashProf && set.mode!=='walk'){ dashPath = new Path2D(); const P = V.dashProf, n = P.length; dashPath.moveTo(X(0), Y(cam.vh));
    dashPath.lineTo(X(0), Y(Math.min(cam.vh, P[0])));
    for (let i=0;i<n;i++) dashPath.lineTo(X((i+0.5)/n*cam.vw), Y(Math.min(cam.vh, P[i])));
    dashPath.lineTo(X(cam.vw), Y(Math.min(cam.vh, P[n-1])));
    dashPath.lineTo(X(cam.vw), Y(cam.vh)); dashPath.closePath(); }
  g.save();
  if (dashPath){ const clip = new Path2D(); clip.rect(0,0,cw,ch); clip.addPath(dashPath); g.clip(clip, 'evenodd'); }
  if (set.showGrid){
    const hv = V.horizonV(cam, pose);
    g.setLineDash([8*dpr,6*dpr]); g.strokeStyle='rgba(95,227,238,.85)'; g.lineWidth=1.5*dpr;
    g.beginPath(); g.moveTo(0, Y(hv)); g.lineTo(cw, Y(hv)); g.stroke(); g.setLineDash([]);
    g.strokeStyle='rgba(95,227,238,.5)'; g.lineWidth=1*dpr;
    for (const d of (set.mode==='walk'?[2,5,10,15,20]:[5,10,20,30])){
      g.beginPath(); let first=true, lab=null;
      for (let r=-14; r<=14; r+=0.5){ const p=V.project(d, r, cam, pose); if(!p){first=true;continue;} if(first){g.moveTo(X(p.u),Y(p.v));first=false;} else g.lineTo(X(p.u),Y(p.v)); if(Math.abs(r)<0.01) lab=p; }
      g.stroke(); if (lab && Y(lab.v)>0 && Y(lab.v)<ch && lab.v < V.dashAt(lab.u, cam) - 14) label(d+' m', X(lab.u)+6*dpr, Y(lab.v)-4*dpr, 'rgba(5,13,9,.75)', '#5fe3ee');
    }
    // sweeping scan line, for a sense of what is being processed
    const sweep = (t/1600)%1, sv = hv + (cam.vh-hv)*sweep;
    if (sv>0){ const gr = g.createLinearGradient(0, Y(sv)-24*dpr, 0, Y(sv)); gr.addColorStop(0,'rgba(95,227,238,0)'); gr.addColorStop(1,'rgba(95,227,238,.22)'); g.fillStyle=gr; g.fillRect(0, Y(sv)-24*dpr, cw, 24*dpr); }
  }
  if (set.debugOv) drawGlare(X, Y, cam, cw);
  drawLanes(X, Y, cam, pose);
  g.restore();
  if (set.debugOv && V.pillars && set.mode!=='walk'){ g.fillStyle='rgba(8,12,16,.5)'; V.pillars.forEach((on,i)=>{ if (on) g.fillRect(X(i/64*cam.vw), Y(0), (X(cam.vw/64)-X(0))+1, Y(cam.vh)-Y(0)); }); }
  if (dashPath && set.debugOv){ g.fillStyle='rgba(8,12,16,.55)'; g.fill(dashPath);
    g.strokeStyle='rgba(255,180,74,.9)'; g.lineWidth=2*dpr; g.setLineDash([10*dpr,6*dpr]); g.stroke(dashPath); g.setLineDash([]);
    const mid = V.dashAt(cam.vw*0.15, cam); if (mid < cam.vh-10) label('Dashboard · ignored', X(cam.vw*0.05), Y(mid)+18*dpr, 'rgba(5,13,9,.8)', '#ffb44a'); }
  const here = S.source==='live' && S.running && S.fix ? baseNow() : null; tags = [];
  for (const m of S.marks){
    if (!set.debugOv && !/sign|stop|tlight/.test(m.o)) continue;   // clean feed: only signs and signals
    const c = COL[m.o]||'#fff', q = here && m.at ? boxNow(m.at, here, cam, pose) : {x: m.x0, y: m.y0, w: m.x1-m.x0, h: m.y1-m.y0}; if (!q) continue;
    g.strokeStyle=c; g.lineWidth=2*dpr; corners(X(q.x), Y(q.y), q.w*R.s, q.h*R.s);
    g.fillStyle=c; g.beginPath(); g.arc(X(here && m.at ? q.x + q.w/2 : m.u), Y(here && m.at ? q.y + q.h : m.v), 5*dpr, 0, 7); g.fill();
    label(m.text, X(q.x)+2*dpr, Y(q.y)-5*dpr, c, '#05100a');
  }
  for (const L of (S.lamps || [])){ const c = L.col==='red' ? '#ff3b4a' : L.col==='green' ? '#2ee88a' : '#ffd23c';
    g.strokeStyle = c; g.lineWidth = 2*dpr; g.beginPath(); g.arc(X(L.u), Y(L.v), 9*dpr, 0, 7); g.stroke();
    label(`Signal · ${L.col} · ${Math.round(L.dist)} m`, X(L.u)+12*dpr, Y(L.v)-6*dpr, c, '#05100a'); }
  for (const d of S.dets){
    if (!set.debugOv && d.kind==='agent') continue;                  // clean feed: no boxes on cars and people
    const c = d.lit==='red' ? '#ff3b4a' : d.lit==='yellow' ? '#ffd23c' : d.lit==='green' ? '#2ee88a' : d.kind==='stop' ? '#ff3b4a' : d.kind==='agent' ? '#b18cff' : '#ffffff';
    const q = here && d.at ? boxNow(d.at, here, cam, pose) : d; if (!q) continue;
    g.strokeStyle=c; g.lineWidth=2.5*dpr; corners(X(q.x), Y(q.y), q.w*R.s, q.h*R.s);
    label(d.text, X(q.x), Y(q.y)-6*dpr, c, d.kind==='stop'?'#fff':'#05100a');
  }
  const cal = set.mode==='car' && S.calH ? ` <span>· cam</span> <b>${S.calH.toFixed(1)} m</b>` : '';
  const lr = S.running && mode().lanes && S.laneMs ? ` <span>· lanes</span> <b>${Math.round(Math.min(S.camFps||60, 1000/Math.max(set.mode==='walk'?60:12, S.laneMs*2)))}/s</b>` : '';
  const rate = (kind, what, ms) => ` <span>· ${what}${Engine.on(kind) === 'gpu' ? '*' : ''}</span> <b>${Engine.ready(kind) ? (ms ? (1000/ms).toFixed(1)+'/s' : 'ready') : 'loading'}</b>`;   // * = on the graphics chip
  const sg = Engine.skipSigns ? '' : rate('signs', 'signs AI', S.slMs), eg = set.mode==='walk' ? '' : rate('ego', 'lines AI', S.egoMs);
  const gl = V.glare.frac > 0.03 ? ` <span>· glare</span> <b style="color:#ffb44a">${Math.round(V.glare.frac*100)}%</b>` : '';
  const eng = Engine.on('seg')==='gpu' ? 'GPU' : 'CPU', fps = S.segMs ? Math.min(99, 1000/S.segMs) : 0;
  $('camhud').innerHTML = S.running || S.frames ? `<span>scene AI (${eng}, ${V.size()})</span> <b>${fps.toFixed(fps<10?1:0)}/s</b> <span>· objects</span> <b>${Math.round(S.detMs)} ms</b> <span>· tilt</span> <b>${Math.round(pose.pitch/D2R)}°</b> <span>· heading</span> <b>${Math.round(((camHeading()/D2R)%360+360)%360)}°</b>${cal}${lr}${eg}${sg}${gl}` : '';
  $('nightBanner').hidden = !set.debugOv || !V.night.on || !S.running; $('nightChip').hidden = !set.debugOv || !V.night.on;
}
// Glare areas get an amber hatch so you can see what the AI is ignoring.
const hatch = (() => { const c=document.createElement('canvas'); c.width=c.height=12; const x=c.getContext('2d'); x.strokeStyle='rgba(255,170,60,.55)'; x.lineWidth=2; x.beginPath(); x.moveTo(0,12); x.lineTo(12,0); x.stroke(); return c; })();
function drawGlare(X, Y, cam){
  const G = V.glare; if (!G.m || !S.running) return;
  const cw = cam.vw/G.W, chh = cam.vh/G.H; g.fillStyle = g.createPattern(hatch, 'repeat');
  g.beginPath();
  for (let y=0;y<G.H;y++) for (let x=0;x<G.W;x++) if (G.m[y*G.W+x]) g.rect(X(x*cw), Y(y*chh), cw*(X(1)-X(0))+1, chh*(Y(1)-Y(0))+1);
  g.fill();
}
// Lane lines drawn as smooth curves on the video; your own lane gets a soft fill.
function drawLanes(X, Y, cam, pose){
  // debug view: openpilot's road edges (thin cyan) and the lane lines it is sure of (thin dotted cyan)
  if (set.debugOv && V.opAI && performance.now() - V.opAI.t < 1500){
    const dpr = devicePixelRatio || 1, path = (P, dash) => { g.setLineDash(dash); g.beginPath(); let on = false;
      for (const q of P){ if (q[0] < 3 || q[0] > 60) continue; const p = V.project(q[0], q[1], cam, pose); if (!p){ on = false; continue; }
        if (on) g.lineTo(X(p.u), Y(p.v)); else { g.moveTo(X(p.u), Y(p.v)); on = true; } } g.stroke(); };
    g.save(); g.strokeStyle = 'rgba(80,230,255,0.9)'; g.lineWidth = 1.5*dpr;
    for (const E of V.opAI.edges) path(E.pts, []);
    for (const L of V.opAI.lanes) if (L.p > 0.5) path(L.pts, [4*dpr, 4*dpr]);
    g.restore(); g.setLineDash([]); }
  const lanes = S.lanes || []; if (!lanes.length) return;
  // a line is hidden where a car or person stands in front of it, so the curve breaks there
  const aiFresh = V.laneFresh();
  const HC = {dash:0, ai:0, veh:0, shown:0};
  const sg = S.seg, hidden0 = (u, v, curb) => { if (v >= V.dashAt(u, cam)){ HC.dash++; return true; }
    /* no paint for the lane AI and no road for the scene AI (dash, hood, pillar) */ if (aiFresh && !curb){ const lp = V.lanePaint(u, v, 4); if (lp < 40 && !V.roadSeen(sg, cam, u, v)){ HC.ai++; return true; } if (lp >= 140) return false; } if (!sg || u<0 || v<0 || u>=cam.vw || v>=cam.vh) return false; const c = V.CLASSES[sg.lab[V.cell(sg, cam, u, v)]]; const vh = !!c && c.kind==='veh' && !V.vehFlood; if (vh) HC.veh++; return vh; };
  const hidden = (u, v, curb) => { const h = hidden0(u, v, curb); if (!h) HC.shown++; return h; };
  const now = performance.now(), segs = (L, off=0) => { const out=[]; let cur=[]; const f0=Math.max(1.2, Math.min(L.f0, 7)), f1=L.f1;   // only where the road was seen, not down over the dash
    for (let f=f0; f<=f1+0.01; f+=Math.max(0.4,(f1-f0)/40)){ const p = L.bare && L.bare.some(([a, b]) => f > a && f < b) ? null : V.project(f, V.laneAt(L,f) + off, cam, pose);
      if (!p || hidden(p.u, p.v, L.curb)){ if (cur.length>1) out.push(cur); cur=[]; continue; } const q = V.project(f, V.laneAt(L,f) + off + 0.06, cam, pose);
      cur.push([X(p.u), Y(p.v), q ? Math.max(1.1*dpr, Math.min(6*dpr, Math.abs(X(q.u)-X(p.u)))) : 1.1*dpr]); }
    if (cur.length>1) out.push(cur); return out; };
  // a painted stripe: wide up close, thin far away, like the real one
  const stripe = (SG, k=1) => { for (const P of SG){ g.beginPath(); P.forEach(([x,y,w],i)=> i? g.lineTo(x-w*k,y) : g.moveTo(x-w*k,y)); for (let i=P.length-1;i>=0;i--) g.lineTo(P[i][0]+P[i][2]*k, P[i][1]); g.closePath(); g.fill(); } };
  const poly = L => { const out=[]; const f0=Math.max(1.2, Math.min(L.f0, 4)); for (let f=f0; f<=L.f1+0.01; f+=Math.max(0.5,(L.f1-f0)/30)){ const p = V.project(f, V.laneAt(L,f), cam, pose); if (p) out.push([X(p.u), Y(p.v)]); } return out; };
  // your lane: nearest line on each side, 2.4–5.5 m apart
  const left = lanes.filter(L=>L.a<0 && !L.curb).pop(), right = lanes.find(L=>L.a>=0 && !L.curb);
  if (set.debugOv && left && right && set.mode!=='side'){
    const w = right.a-left.a;
    if (w>2.4 && w<5.5){
      const A = poly(left), B = poly(right).reverse();
      if (A.length>1 && B.length>1){
        const top = Math.min(A[A.length-1][1], B[0][1]), gr = g.createLinearGradient(0, Y(cam.vh), 0, top);
        gr.addColorStop(0,'rgba(64,230,140,.32)'); gr.addColorStop(1,'rgba(64,230,140,0)');
        g.fillStyle = gr; g.beginPath(); [...A, ...B].forEach(([x,y],i)=> i? g.lineTo(x,y) : g.moveTo(x,y)); g.closePath(); g.fill();
        const mid = V.project(Math.min(8, (left.f1+right.f1)/2), (left.a+right.a)/2, cam, pose);
        if (mid) label(`Lane ${w.toFixed(1)} m`, X(mid.u)-28*dpr, Y(mid.v), 'rgba(5,13,9,.75)', '#40e68c');
      }
    }
  }
  for (const L of lanes){
    const SG = segs(L); if (!SG.length) continue;
    const fade = Math.max(0.25, 1 - (now - L.seen)/1400) * Math.min(1, 0.35 + L.hits*0.15);
    const col = L.yellow ? `rgba(255,210,60,${fade})` : L.curb ? `rgba(190,196,190,${fade})` : `rgba(255,255,255,${fade})`;
    if (L.curb){ g.strokeStyle = col; g.lineWidth = 2.5*dpr; g.setLineDash([]); g.beginPath(); for (const P of SG) P.forEach(([x,y],i)=> i? g.lineTo(x,y) : g.moveTo(x,y)); g.stroke(); continue; }   // curb: the road's edge, no paint
    g.lineCap = 'round';
    g.setLineDash([]);
    if (set.debugOv){ g.strokeStyle = L.yellow ? `rgba(255,170,0,${fade*0.35})` : `rgba(95,227,238,${fade*0.35})`; g.lineWidth = 10*dpr;
      g.beginPath(); for (const P of SG) P.forEach(([x,y],i)=> i? g.lineTo(x,y) : g.moveTo(x,y)); g.stroke(); }
    if (L.dbl){
      // double yellow: two stripes side by side, each solid or broken as painted
      const h = Math.max(0.09, Math.min(0.25, (L.sep||0.25)/2));
      for (const [off, broken] of [[-h, L.dblKind==='dashed-left'], [h, L.dblKind==='dashed-right']]){
        const S2 = segs(L, off); if (!broken){ g.fillStyle = col; stripe(S2, 0.6); continue; }
        g.strokeStyle = col; g.lineWidth = 2.6*dpr; g.setLineDash(broken ? [10*dpr, 14*dpr] : []);
        g.beginPath(); for (const P of S2) P.forEach(([x,y],i)=> i? g.lineTo(x,y) : g.moveTo(x,y)); g.stroke(); }
      g.setLineDash([]);
    } else if (L.dashed && L.paint){
      // draw the real dashes where the paint is, slid back by how far we've driven since they were seen
      const moved = L.at ? 0 : (S.speed||0)*(now - L.seen)/1000;   // road.js already moved them
      g.strokeStyle = col; g.lineWidth = 1.2*dpr; g.globalAlpha = 0.45;
      g.beginPath(); for (const P of SG) P.forEach(([x,y],i)=> i? g.lineTo(x,y) : g.moveTo(x,y)); g.stroke(); g.globalAlpha = 1;
      g.lineWidth = 4.5*dpr; g.beginPath();
      for (const [a,b] of L.paint){ const fa = a-moved, fb = b-moved; if (fb < 4) continue; let first = true;
        for (let f=Math.max(4,fa); f<=fb+0.01; f+=Math.max(0.25,(fb-fa)/6)){ const p = V.project(f, V.laneAt(L,f), cam, pose); if (!p || hidden(p.u,p.v)){ first = true; continue; }
          if (first){ g.moveTo(X(p.u),Y(p.v)); first = false; } else g.lineTo(X(p.u),Y(p.v)); } }
      g.stroke();
    } else {
      g.fillStyle = col; stripe(SG);
    }
  }
  if (set.showSeg) for (const d of S.laneDots){ g.fillStyle = d.yellow ? '#ffd23c' : '#ffffff'; g.fillRect(X(d.u)-1.5*dpr, Y(d.v)-1.5*dpr, 3*dpr, 3*dpr); }
}
function corners(x, y, w, h){
  const k = Math.min(14*dpr, w/3, h/3);
  g.beginPath();
  g.moveTo(x, y+k); g.lineTo(x, y); g.lineTo(x+k, y); g.moveTo(x+w-k, y); g.lineTo(x+w, y); g.lineTo(x+w, y+k);
  g.moveTo(x+w, y+h-k); g.lineTo(x+w, y+h); g.lineTo(x+w-k, y+h); g.moveTo(x+k, y+h); g.lineTo(x, y+h); g.lineTo(x, y+h-k);
  g.stroke();
}
let tags = [];   // the tags on this picture
function label(t, x, y, bg, fg){
  if (!set.debugOv) t = t.replace(/ · [\d.]+ m$/, '');
  const w=g.measureText(t).width+10*dpr, h=19*dpr;
  x = Math.max(2, Math.min(cv.width-w-2, x)); y = Math.max(h+2, y);
  // tags never lie on top of each other: the same word a second time is left out, another one moves up
  for (let k=0;k<4;k++){ const q = tags.find(q => x < q.x + q.w + 2*dpr && x + w + 2*dpr > q.x && y < q.y + q.h && y + h > q.y); if (!q) break; if (q.t === t || k === 3) return; y = q.y - 2*dpr - h; if (y < h + 2) return; }
  tags.push({t, x, y, w, h}); g.fillStyle=bg; g.fillRect(x, y-h+4*dpr, w, h); g.fillStyle=fg; g.fillText(t, x+5*dpr, y);
}

// ---------- mini map (heading-up, 50 m around you) ----------
const mini = $('mini'), mg = mini.getContext('2d');
const GC = {road: [62, 69, 77], paved: [134, 140, 147], green: [52, 122, 66]}, mGround = document.createElement('canvas'), mq = mGround.getContext('2d'), mBox = new WeakMap(), MN = 108; let mPix = null; mGround.width = mGround.height = MN;
const OC = {shrub:'#1e8c46', box:'#c0c8c4', tree:'#28e678', house:'#78aaff', pole:'#ffd23c', light:'#fff08a', sign:'#ff5ac8', stop:'#ff3b4a', hydrant:'#ff3b3b', mailbox:'#3d7bff', bench:'#b07a45', tlight:'#ff3b4a', fence:'#c88cff', meter:'#9aa5a0'};
function drawMini(){
  if ($('camSec').hidden) return;
  const Wd = mini.width, R = 50, k = Wd/2/R, b = S.source ? baseNow() : {e:S.pos.e, n:S.pos.n};
  const hd = travelHeading(), sn = Math.sin(hd), cs = Math.cos(hd);
  const P = (e,n) => { const de=e-b.e, dn=n-b.n; return [Wd/2 + (de*cs - dn*sn)*k, Wd/2 - (de*sn + dn*cs)*k]; };
  mg.fillStyle = '#14171c'; mg.fillRect(0,0,Wd,Wd);
  mg.save(); mg.beginPath(); mg.arc(Wd/2, Wd/2, Wd/2, 0, 7); mg.clip();
  // the ground as smooth shapes (fields.js), a metre per texel, and the lines on it; drawn in metres, turned the way we go
  const x0 = Math.round(b.e) - MN/2, y0 = Math.round(b.n) - MN/2, walk = set.mode==='walk', O = FIELDS.make(W.cells, W.CELL, x0, y0, 1, MN, {band: walk ? 25 : 14, soft: walk ? 0.8 : 2});
  mPix = mPix || mq.createImageData(MN, MN); const D = mPix.data; for (let y=0;y<MN;y++) for (let x=0;x<MN;x++){ const z = (y*MN + x)*4, o = ((MN-1-y)*MN + x)*4, c = GC[FIELDS.pick(O, z, 0.55)]; if (!c){ D[o+3] = 0; continue; } D[o] = c[0]; D[o+1] = c[1]; D[o+2] = c[2]; D[o+3] = Math.min(255, (O[z+3] - 108)*8); }
  mq.putImageData(mPix, 0, 0); mg.save(); mg.translate(Wd/2, Wd/2); mg.rotate(-hd); mg.scale(k, k); mg.imageSmoothingEnabled = true; mg.drawImage(mGround, x0 - b.e, b.n - y0 - MN);
  mg.lineJoin = 'round'; let any = false; for (const L of W.lines){ const A = L.pts, n = A.length; let q = mBox.get(L); if (!q || q[4] !== n){ q = [1e9, 1e9, -1e9, -1e9, n]; for (let i=0;i<n;i+=2){ q[0] = Math.min(q[0], A[i]); q[1] = Math.min(q[1], A[i+1]); q[2] = Math.max(q[2], A[i]); q[3] = Math.max(q[3], A[i+1]); } mBox.set(L, q); }
    if (q[0] > b.e+R || q[2] < b.e-R || q[1] > b.n+R || q[3] < b.n-R || n < 4) continue; any = any || !L.curb; mg.strokeStyle = L.curb ? 'rgba(190,197,205,.6)' : L.yellow ? '#ffd23c' : '#fff'; mg.lineWidth = L.curb ? 0.4 : L.double ? 0.9 : 0.6; mg.setLineDash(L.dashed && !L.curb ? [3, 6] : []);
    mg.beginPath(); let on = false; for (let i=0;i<n;i+=2){ const x = A[i] - b.e, y = b.n - A[i+1]; if (Math.abs(x) > R+4 || Math.abs(y) > R+4){ on = false; continue; } on ? mg.lineTo(x, y) : mg.moveTo(x, y); on = true; } mg.stroke(); }
  mg.setLineDash([]); if (!any){ mg.strokeStyle = 'rgba(120,190,255,.55)'; mg.lineWidth = 0.9; mg.beginPath(); W.path.slice(-200).forEach((p, i) => { const x = p[0] - b.e, y = b.n - p[1]; i ? mg.lineTo(x, y) : mg.moveTo(x, y); }); mg.stroke(); }   // (no lines here: the way we came)
  mg.restore();
  if (walk || !any) for (const [key,v] of W.lanes){ const t=W.laneType(v); if(!t) continue; const c = key.indexOf(','), e=+key.slice(0, c)*W.LANE, n=+key.slice(c+1)*W.LANE; if (Math.abs(e-b.e)>R||Math.abs(n-b.n)>R) continue; const [x,y]=P(e,n); mg.fillStyle=t==='yellow'?'#ffd23c':'#fff'; mg.fillRect(x-1,y-1,2,2); }
  for (const ob of W.real()){ if (Math.abs(ob.e-b.e)>R||Math.abs(ob.n-b.n)>R) continue; const [x,y]=P(ob.e,ob.n); mg.fillStyle=OC[ob.o]||'#fff'; mg.beginPath(); mg.arc(x,y,ob.o==='house'?5:3,0,7); mg.fill(); }
  mg.restore();
  mg.fillStyle='#fff'; mg.beginPath(); mg.moveTo(Wd/2, Wd/2-10); mg.lineTo(Wd/2+7, Wd/2+8); mg.lineTo(Wd/2, Wd/2+4); mg.lineTo(Wd/2-7, Wd/2+8); mg.closePath(); mg.fill();
  if (set.mode==='side'){ const a = yaw(); mg.strokeStyle='rgba(95,227,238,.6)'; mg.beginPath(); mg.moveTo(Wd/2,Wd/2); mg.lineTo(Wd/2+Math.sin(a)*40, Wd/2-Math.cos(a)*40); mg.stroke(); }
}
setInterval(drawMini, 450);

// ---------- tap to tag ----------
const TAGS = [['mailbox','Mailbox'],['tree','Tree'],['sign','Sign'],['stop','Stop sign'],['hydrant','Hydrant'],['pole','Pole'],['bench','Bench']];
let tagAt = null;
cv.addEventListener('click', ev => {
  const menu = $('tagmenu');
  if (menu.classList.contains('show')){ menu.classList.remove('show'); return; }
  if (video.readyState<2) return;
  const R = coverRect(), rect = cv.getBoundingClientRect();
  const u = ((ev.clientX-rect.left)*dpr - R.ox)/R.s, v = ((ev.clientY-rect.top)*dpr - R.oy)/R.s;
  const gp = V.toGround(u, v, camModel(), poseNow(), 40);
  if (!gp){ say('Tap where the object meets the ground'); return; }
  if (!S.fix){ say('Waiting for GPS before tagging'); return; }
  tagAt = toWorld(gp, baseNow());
  menu.innerHTML = TAGS.map(([k,n])=>`<button data-k="${k}">${n}</button>`).join('') + `<button data-k="">Cancel</button>`;
  const sec = $('camSec').getBoundingClientRect();
  menu.style.left = Math.max(8, Math.min(sec.width-248, ev.clientX-sec.left-120))+'px';
  menu.style.top = Math.max(56, Math.min(sec.height-160, ev.clientY-sec.top+12))+'px';
  menu.classList.add('show');
});
$('tagmenu').addEventListener('click', ev => {
  const k = ev.target.dataset?.k; if (k===undefined) return;
  ev.stopPropagation(); $('tagmenu').classList.remove('show');
  if (k && tagAt){ W.sight(k, tagAt.e, tagAt.n, 0, 0, true); W.save(); say(TAGS.find(t=>t[0]===k)[1]+' added to the map'); }
});

// ---------- signs: snapshots, read by Claude where available ----------
let sample = null;
const signObjs = () => W.real().filter(o => (o.o==='sign'||o.o==='stop'||o.o==='tlight') && o.img);
function renderSigns(){
  const L = signObjs();
  $('signs').replaceChildren(...L.map(o => { const f=document.createElement('figure'), im=document.createElement('img'), c=document.createElement('figcaption'), b=document.createElement('b');
    im.src=o.img; im.alt=''; b.textContent = o.label || (o.o==='stop'?'Stop sign':'Not read yet'); c.append(b, o.text ? o.text : ''); f.append(im,c); return f; }));
  if (!L.length) $('signs').textContent = 'No sign snapshots yet. Signs get a snapshot once they are close enough to read.';
  $('runId').hidden = !sample || !L.length;
  $('signNote').textContent = sample ? 'Claude reads each sign snapshot, including street names, highway mile markers and route shields.' : 'Sign reading by Claude works when this app is opened inside Claude. Save a backup here and load it there to read these signs.';
}
$('idSigns').onclick = () => { renderSigns(); $('signDlg').showModal(); };
$('runId').onclick = async e => {
  e.preventDefault(); if (!sample) return;
  const L = signObjs().filter(o=>!o.label || o.label==='Sign'); if (!L.length){ say('All signs are already read'); return; }
  $('runId').disabled = true; $('runId').textContent = 'Reading…';
  try {
    for (let i=0;i<L.length;i+=6){
      const batch = L.slice(i,i+6), blobs = await Promise.all(batch.map(o=>fetch(o.img).then(r=>r.blob()).catch(()=>null)));
      const res = await sample.json(`You are reading road sign snapshots from a street-mapping app (US roads). There are ${batch.length} images, in order. For each, return an object {"i": index from 0, "category": one of "regulatory","warning","guide","street name","highway marker","traffic light","not a sign", "name": short common name such as "Stop", "Speed limit 35", "Mile marker 182", "I-25 shield", "No parking", "Main St", "text": any readable text or ""}. Reply with only a JSON array.`, {images: blobs.filter(Boolean), modelTier:'quick'});
      for (const r of (Array.isArray(res)?res:[])){ const o = batch[r.i]; if (!o) continue;
        if (r.category==='not a sign'){ o.label='Not a sign'; o.c = 0; continue; }
        o.cat = String(r.category||''); o.label = String(r.name||'Sign').slice(0,40); o.text = String(r.text||'').slice(0,80); }
    }
    W.dirty.objs = true; M3.refreshObjs(); await W.save(); renderSigns(); say('Signs read');
  } catch(err){ say(err?.code==='not_granted' ? 'Claude access was not allowed' : 'Couldn’t read the signs right now'); }
  $('runId').disabled = false; $('runId').textContent = 'Identify with Claude';
};

// ---------- status + counts ----------
// the way's length, summed up as it grows; and each line's painted length, measured once
const way = {P: null, rev: 0, n: 0, len: 0}, pathLen = () => { const P = W.path; if (P !== way.P || W.pathRev !== way.rev || P.length < way.n) Object.assign(way, {P, rev: W.pathRev, n: 0, len: 0}); for (let i=Math.max(1, way.n);i<P.length;i++) way.len += Math.hypot(P[i][0]-P[i-1][0], P[i][1]-P[i-1][1]); way.n = P.length; return way.len; };
const lengths = new WeakMap(), lineLen = L => { let q = lengths.get(L); if (q == null){ q = 0; const n = L.pts.length/2; for (let i=1;i<n;i++){ const d = Math.hypot(L.pts[i*2]-L.pts[i*2-2], L.pts[i*2+1]-L.pts[i*2-1]); if (d <= 6 && (L.curb || !L.paint || !L.paint.length || L.paint[i])) q += d; } lengths.set(L, q); } return q; };
const dist = m => m*3.281 < 1000 ? Math.round(m*3.281/10)*10 + ' ft' : (m/1609.34).toFixed(m < 16093 ? 1 : 0) + ' mi';
const many = (n, w) => `${n} ${w}${n===1?'':'s'}`;
function status(){
  const live = S.source==='live', fresh = S.fix && Date.now()-S.fix.t < 5000, weak = fresh && S.fix.acc > 20;
  $('gpsChip').hidden = !S.running || !live;
  $('gpsChip').className = 'chip glass ' + (fresh && !weak ? 'ok' : 'wait');
  $('gpsTxt').textContent = !fresh ? 'Finding GPS' : weak ? 'Weak GPS' : set.mode==='walk' ? 'GPS' : `${Math.round(S.speed*2.237)} mph`;
  const b = S.source ? baseNow() : S.pos; M3.setPose(b.e, b.n, travelHeading()); limitNow(b);
  if (M3.visible) renderCounts();
  $('idSigns').hidden = !signObjs().length;
  $('mapEmpty').hidden = W.path.length > 1 || W.objs.length > 0 || S.running;
  $('panel').hidden = !$('mapEmpty').hidden;
  // one plain line about what is happening
  let t = '';
  if (S.running){
    const signs = W.real().filter(o => o.o==='sign' || o.o==='stop').length;
    if (S.source==='video') t = `Reading the video, ${Math.round(100*(video.currentTime||0)/(video.duration||1))}%`;
    else if (!fresh) t = 'Waiting for GPS. Mapping starts when it finds you.';
    else if (set.mode!=='walk' && !V.egoOk && !V.laneAIok) t = 'Mapping. The lane AI is still loading.';
    else t = `${dist(pathLen())} mapped` + (signs ? ` · ${many(signs, 'sign')}` : '');
  }
  $('line').textContent = t;
}
setInterval(() => { if (S.running) { const b = baseNow(); M3.setPose(b.e, b.n, travelHeading()); } }, 50);
let lastCounts = 0;
function renderCounts(force){
  const now = performance.now(); if (!force && now-lastCounts < 1200) return; lastCounts = now;
  const area = {}; W.cells.count.forEach((n, k) => { if (n) area[W.GTYPES[k]] = n*W.CELL*W.CELL; });
  const n = {}; for (const ob of W.real()) n[ob.o]=(n[ob.o]||0)+1;
  const len = pathLen();
  // lane line length: measured along the mapped lines (painted stretches only); before any line exists, from the paint votes
  let lw=0, ly=0, lc=0;
  if (W.lines.length){ for (const L of W.lines){ const d = lineLen(L); if (L.curb) lc += d; else if (L.yellow) ly += d; else lw += d; }
    lw /= W.LANE*2; ly /= W.LANE*2; }
  else for (const v of W.lanes.values()){ const t=W.laneType(v); if(t==='white') lw++; else if(t==='yellow') ly++; }
  const meds = W.medians, total = Object.values(n).reduce((a,b)=>a+b,0);
  $('sumTxt').textContent = `${dist(len)} · ${many(total, 'thing')}`;
  const ft = u => Math.round(u*W.LANE*2*3.281).toLocaleString('en-US') + ' ft', sq = m2 => Math.round(m2*10.764).toLocaleString('en-US') + ' sq ft';
  const rows = [['h','Lines']].concat(lw ? [['White', ft(lw)]] : []).concat(ly ? [['Yellow', ft(ly)]] : [])
    .concat(lc ? [['Curbs', Math.round(lc*3.281).toLocaleString('en-US')+' ft']] : [])
    .concat(lw||ly||lc ? [] : [['None yet','']])
    .concat([['h','Beside the road']]).concat(Object.keys(W.OBJ).filter(k=>n[k]).map(k=>[W.OBJ[k].name, n[k]]))
    .concat(meds.length ? [['Medians', meds.length]] : [])
    .concat(W.GTYPES.filter(t=>area[t] && t!=='road').map(t=>[W.GNAME[t], sq(area[t])]));
  $('counts').innerHTML = rows.map(([a,b])=> a==='h' ? `<span class="h">${b}</span>` : `<span>${a}</span><b>${b}</b>`).join('');
}

// ---------- drive pack export (video + GPS + sensors) ----------
$('dpExp').onclick = async () => {
  if (DP.on){ say('Stop mapping first, then export the drive.'); return; }
  const L = await DP.list(); if (!L.length){ say('No saved drives yet. Start mapping with the camera to record one.'); return; }
  say('Getting the drive ready…', 3000);
  const r = await DP.export(L[0].id);
  say(r === 'shared' ? 'Shared. Upload both files to Claude.' : r === 'downloaded' ? 'Two files downloaded. Upload both to Claude.' : 'Cancelled', 5000);
};
$('dpDel').onclick = async () => {
  const L = await DP.list(); if (!L.length){ say('No saved drives.'); return; }
  if (!confirm(`Delete ${L.length} saved drive${L.length>1?'s':''} from this phone? Export first if you still need them.`)) return;
  for (const d of L) await DP.remove(d.id); say('Saved drives deleted.');
};
setInterval(() => { if (DP.on) $('dpNote').textContent = DP.status(); }, 2000);
// ---------- recording for Claude: snapshots + numbers, exported as one file to upload in chat ----------
window.App = {S, get set(){ return set; }, vt: () => video.currentTime, walkApply, baseNow, poseNow, camModel};   // test hook
const REC = (() => {
  // On by default: always keeps the latest snapshots, saved on the phone so a page reload doesn't lose them.
  // Each snapshot (picture, labels, numbers: 60 kB) is its own record on the phone's disk, the newest 300 stay. (All 300 used to sit in memory and were written anew every 15 seconds.)
  const R = {on:true, n:0, fixes:[], errors:[], t0:Date.now(), last:0}, KEEP = 300, slot = n => 'rec:' + String(n % KEEP).padStart(3, '0'), head = () => W.kvPut('rec', {n:R.n, t0:R.t0, fixes:R.fixes, errors:R.errors});
  Object.defineProperty(R, 'count', {get: () => Math.min(R.n, KEEP)});
  W.kvGet('rec').then(async d => { if (!d || R.n) return; R.fixes = (d.fixes||[]).concat(R.fixes); R.errors = (d.errors||[]).concat(R.errors); if (!d.frames){ R.n = d.n||0; if (d.t0) R.t0 = d.t0; return; }
    const F = d.frames; R.n = F.length; for (let i=0;i<F.length;i++) await W.kvPut(slot(i), {...F[i], i}); head(); });   // (kept in one piece until now)
  const tc = document.createElement('canvas'), tg = tc.getContext('2d');
  const enc = (lab) => { let out='', prev=-1, n=0; for (let i=0;i<=lab.length;i++){ const v = i<lab.length?lab[i]:-2; if (v===prev && n<999) n++; else { if (prev>=0) out += prev.toString(36)+'.'+n.toString(36)+','; prev=v; n=1; } } return out; };
  const shot = () => { const vw=video.videoWidth, vh=video.videoHeight, k=640/Math.max(vw,vh); tc.width=Math.round(vw*k); tc.height=Math.round(vh*k); tg.drawImage(video,0,0,tc.width,tc.height); return tc.toDataURL('image/jpeg',0.7); };
  addEventListener('error', e => { if (R.errors.length<50) R.errors.push({t:Date.now(), msg:String(e.message).slice(0,300), at:(e.filename||'').split('/').pop()+':'+e.lineno}); });
  addEventListener('unhandledrejection', e => { if (R.errors.length<50) R.errors.push({t:Date.now(), msg:String(e.reason?.message||e.reason).slice(0,300)}); });
  R.gps = (f) => { if (!R.on) return; R.fixes.push(f); if (R.fixes.length > 6000) R.fixes.shift(); };
  R.frame = (cam, pose, base) => {
    if (!R.on || !S.seg) return;
    const now = Date.now(), every = set.mode==='walk' ? 2000 : 1000;
    if (now - R.last < every) return; R.last = now;
    const ll = W.origin ? W.toLatLon(base.e, base.n) : null, r = S.seg;
    const i = R.n++; W.kvPut(slot(i), { i, t: now - R.t0, mode:set.mode, side:set.mode==='side'?set.side:undefined, source:S.source, videoTime: S.source==='video'? +video.currentTime.toFixed(2) : undefined,
      img: shot(), video:[cam.vw, cam.vh], focal_px:Math.round(cam.f),
      pose:{height_m:pose.h, pitch_deg:+(pose.pitch/D2R).toFixed(1), roll_deg:+(pose.roll/D2R).toFixed(1), tiltSensor:S.tiltOk,
        sensor_pitch_deg:+(S.pitch/D2R).toFixed(1), horizon_pitch_deg: S.vpPitch != null ? +(S.vpPitch/D2R).toFixed(1) : null,
        yaw_deg: V.vpU != null && cam ? +(Math.atan((V.vpU - cam.vw/2)/cam.f)/D2R).toFixed(1) : null},
      pos:{e:+base.e.toFixed(2), n:+base.n.toFixed(2), heading_deg:Math.round(((base.hd/D2R)%360+360)%360), lat:ll&&+ll.lat.toFixed(7), lon:ll&&+ll.lon.toFixed(7), gpsAcc:S.fix?.acc??null, speed:S.speed},
      night:{on:V.night.on, lum:Math.round(V.night.lum), gain:+V.night.gain.toFixed(2)},
      timing: speeds(),
      signs_found: (V.slAI?.dets||[]).map(d=>[d.o, +d.s.toFixed(2), Math.round(d.x), Math.round(d.y), Math.round(d.w), Math.round(d.h)]),
      openpilot: V.opAI && performance.now() - V.opAI.t < 1500 ? {lanes: V.opAI.lanes.map(L => ({p:+L.p.toFixed(2), right_m:[5,10,20,40].map(f => +opAt(L.pts, f).toFixed(2))})), edges: V.opAI.edges.map(E => ({right_m:[5,10,20,40].map(f => +opAt(E.pts, f).toFixed(2)), down_m:+opAt(E.pts, 10, 2).toFixed(2)}))} : null,
      mask:{w:r.W, h:r.H, rle:enc(r.lab)},
      marks:S.marks.map(m=>({kind:m.o, text:m.text, box:[m.x0,m.y0,m.x1,m.y1].map(Math.round)})),
      dets:S.dets.map(d=>({text:d.text, kind:d.kind, box:[d.x,d.y,d.w,d.h].map(Math.round)})),
      laneDots:S.laneDots.length, glare_pct:Math.round(V.glare.frac*100), dash_cut_pct: V.dashV ? Math.round((1-V.dashV/cam.vh)*100) : 0,
      lanes:(S.lanes||[]).map(L=>({offset_m:+L.a.toFixed(2), angle:+L.b.toFixed(3), curve:+L.c.toFixed(4), from_m:+L.f0.toFixed(1), to_m:+L.f1.toFixed(1), yellow:L.yellow, dashed:L.dashed, double_yellow: L.dbl ? L.dblKind : null, points:L.n})) });
    $('recNote').textContent = `Recording: ${R.count} snapshots (keeps the latest 300).`;
    if (R.n % 30 === 0) head();
  };
  R.start = () => { R.on = true; R.n = 0; R.fixes=[]; R.t0 = Date.now(); R.last = 0; if (W.store) W.store.wipe('rec:').catch(() => {}); head(); };
  R.stop = () => { R.on = false; head(); };
  R.file = async () => ({ kind:'street-mapper-debug', version:3, exported:new Date().toString(),
    device:{ua:navigator.userAgent, screen:[screen.width, screen.height], dpr:devicePixelRatio, webgpu:!!navigator.gpu, cores:navigator.hardwareConcurrency||null, memoryGB:navigator.deviceMemory||null}, engine: Engine.report(),
    settings:set, classes:Object.fromEntries(Object.entries(V.CLASSES).map(([k,c])=>[k,c.name])), maskFormat:'rle = comma list of classId.runLength (base 36), row by row',
    frames: (W.store ? await W.store.all('rec:').catch(() => []) : []).map(([, f]) => f).filter(f => f && f.i < R.n && f.i >= R.n - KEEP).sort((a, b) => a.i - b.i), gps:R.fixes, errors:R.errors,
    summary:{objects:Object.fromEntries(Object.keys(W.OBJ).map(k=>[k, W.real().filter(o=>o.o===k).length]).filter(([,n])=>n)), cells:W.cells.size, lanes:W.lanes.size, path:W.path.length},
    // signs the phone could not match to the sign catalogue: post-processing looks these up (by picture and words)
    signs_to_look_up: W.real().filter(o => o.o==='sign' && o.img && !o.mutcd && o.label!=='Not a sign').map(o => ({id:o.id, e:+o.e.toFixed(1), n:+o.n.toFixed(1), up:o.up ? +o.up.toFixed(1) : null, cat:o.cat||null, label:o.label||null, text:o.text||null, by_model:!!o.byModel, img:o.img})),
    map:W.serialize() });
  return R;
})();
$('rec').textContent='Stop snapshots'; $('rec').setAttribute('aria-pressed',true);
$('rec').onclick = e => { e.preventDefault();
  if (REC.on){ REC.stop(); $('rec').textContent='Start snapshots'; $('rec').setAttribute('aria-pressed',false); $('recNote').textContent=`Stopped with ${REC.count} snapshots. Tap Snapshots for Claude.`; }
  else { REC.start(); $('rec').textContent='Stop snapshots'; $('rec').setAttribute('aria-pressed',true); $('recNote').textContent='Recording again from scratch. Snapshots collect while you map.'; } };
$('recExp').onclick = async e => { e.preventDefault();
  if (!REC.count && !W.objs.length){ say('Nothing recorded yet. Tap Start snapshots, then map for a while.'); return; }
  const txt = JSON.stringify(await REC.file());
  if (await offerFile('street-mapper-for-claude-'+today()+'.json','application/json',txt)) say(`Saved (${(txt.length/1e6).toFixed(1)} MB). Upload this file in your Claude chat.`, 5000); };

// ---------- boot ----------
addEventListener('visibilitychange', () => { if (document.hidden) W.save(); });
M3.init($('mapv')); M3.setExag(set.exag); applyMode(); applyNight();
requestAnimationFrame(draw);
(async () => {
  W.key = 'walk'; await W.load(); if (W.unread) say(UNREAD, 9000);
  if (W.path.length){ const l=W.path[W.path.length-1]; S.pos.e=l[0]; S.pos.n=l[1]; }
  status(); renderCounts(true);
  window.claude?.use?.('sample').then(async s => { if (s && (await s.limits?.())?.images) { sample = s; } status(); }).catch(()=>{});
  // Start needs the scene AI only; the rest joins in the background, most important first. Everything starts on the
  // processor, then moves to the graphics chip where that is right and faster (engine.js).
  Engine.onprogress = (kind, n) => { if (kind === 'seg') $('loadBar').style.width = Math.round(Math.min(1, n/4.4e6)*70) + '%'; };
  $('load').textContent = 'Getting ready…';
  const ok = await Engine.load('seg');
  $('loadBar').style.width = '100%'; $('loadBarBox').classList.add('done');
  $('load').textContent = ok ? 'Ready.' : 'The AI could not load: ' + (Engine.report().models.seg?.last_error || 'unknown error') + '. Reload the page to try again.';
  $('go').disabled = !ok;
  if (Engine.skipSigns) say('The phone closed the page twice today, so the sign finder is off until tomorrow to save memory.', 7000);
  const full = /[?&]full\b/.test(location.search);     // ?full: the old 104 MB EgoLanes, to compare
  if (!await Engine.load('ego', {full})) await Engine.load('lane');
  const phone = /iPhone|iPad|Android/i.test(navigator.userAgent) || (navigator.maxTouchPoints > 1 && /Macintosh/.test(navigator.userAgent));
  await Promise.all([Engine.load('cars'), Engine.skipSigns || Engine.load('signs').then(ok => ok && Promise.all([Engine.load('match'), SIGNLIB.learn()]))]);
  if (!phone) await Engine.load('op');                 // openpilot (~500 MB in use): only on computers
  V.allLoaded = true;
  Engine.upgrade();
})();
}

// Trainer: lists the label sets sent from the label page (encrypted in the repo's labels folder),
// opens them with the drives password, and shows what is in each and whether Claude has studied it.
// Everything in the files is data: shown with textContent only.
if (window.top !== window.self){ document.body.innerHTML = ''; throw new Error('framed'); }
const REPO = 'Wehner11/street-mapper', API = `https://api.github.com/repos/${REPO}/contents/`;
const $ = id => document.getElementById(id);
const CLS = {1:['Road','#6b5bd6'], 2:['Sidewalk','#e0b46a'], 3:['Curb','#b9c0c6'], 4:['Grass / dirt','#4caf50'], 5:['Rock / mulch','#a1785a'], 6:['Tree / shrub','#1e7a2c'],
  7:['Divider','#ff8a00'], 8:['Vehicle','#2962ff'], 9:['Person / bike','#ff4081'], 10:['Pole','#ffeb3b'], 11:['Building / wall','#8d6e63'], 12:['Sky','#4fc3f7'],
  13:['Dash / hood','#37474f'], 14:['Other','#9e9e9e']};
const b64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = String(text); return e; };
const clean = t => String(t == null ? '' : t).replace(/[\u0000-\u001f\u007f]/g, ' ').slice(0, 80);
let IDX = null, KEY = null;
async function checkKey(k){ try { return new TextDecoder().decode(await crypto.subtle.decrypt({name:'AES-GCM', iv:b64(IDX.check).slice(0, 12)}, k, b64(IDX.check).slice(12))) === 'street-mapper'; } catch(e){ return false; } }
async function getKey(){
  if (KEY) return KEY;
  const saved = localStorage.getItem('sm-lab-key');
  if (saved){ try { const k = await crypto.subtle.importKey('raw', b64(saved), {name:'AES-GCM'}, true, ['encrypt', 'decrypt']); if (await checkKey(k)) return KEY = k; } catch(e){} }
  for (let i = 0; i < 3; i++){ const pw = prompt(i ? 'Wrong password. Try again:' : 'Password for your drives:'); if (!pw) return null;
    const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(pw), 'PBKDF2', false, ['deriveKey']);
    const k = await crypto.subtle.deriveKey({name:'PBKDF2', salt:b64(IDX.salt), iterations:IDX.iter, hash:'SHA-256'}, base, {name:'AES-GCM', length:256}, true, ['encrypt', 'decrypt']);
    if (await checkKey(k)){ localStorage.setItem('sm-lab-key', btoa(String.fromCharCode(...new Uint8Array(await crypto.subtle.exportKey('raw', k))))); return KEY = k; } }
  return null; }
async function raw(path){ const r = await fetch(API + path, {headers:{Accept:'application/vnd.github.raw'}, cache:'no-store'}); if (!r.ok) throw new Error('GitHub ' + r.status); return r; }
async function openSet(path){
  const bytes = new Uint8Array(await (await raw(path)).arrayBuffer());
  const plain = await crypto.subtle.decrypt({name:'AES-GCM', iv:bytes.slice(0, 12)}, KEY, bytes.slice(12));
  return JSON.parse(await new Response(new Blob([plain]).stream().pipeThrough(new DecompressionStream('gzip'))).text()); }
function rle(s, n){ const a = new Uint8Array(n); let p = 0; for (const t of String(s || '').split(',')){ if (!t) continue; const [c, k] = t.split('.'); const v = parseInt(c, 36), m = parseInt(k, 36); if (!(m > 0)) continue; a.fill(v, p, Math.min(n, p + m)); p += m; } return a; }
function thumb(f){ const c = el('canvas'); if (!/^data:image\/jpeg;base64,/.test(f.image || '')) return null;
  const img = new Image(); img.onload = () => { c.width = f.w || img.width; c.height = f.h || img.height; const x = c.getContext('2d'); x.drawImage(img, 0, 0, c.width, c.height);
    if (f.mask){ const m = rle(f.mask, c.width*c.height), id = x.getImageData(0, 0, c.width, c.height), d = id.data;
      for (let i = 0; i < m.length; i++){ const k = CLS[m[i]]; if (!k) continue; const v = parseInt(k[1].slice(1), 16); d[i*4] = (d[i*4] + (v >> 16))/2; d[i*4+1] = (d[i*4+1] + ((v >> 8) & 255))/2; d[i*4+2] = (d[i*4+2] + (v & 255))/2; }
      x.putImageData(id, 0, 0); }
    x.lineWidth = 3; for (const L of f.lines || []){ x.strokeStyle = /yellow/.test(L.k) ? '#ffd400' : '#fff'; x.beginPath(); (L.pts || []).forEach((p, i) => i ? x.lineTo(p[0], p[1]) : x.moveTo(p[0], p[1])); x.stroke(); }
    for (const q of f.signs_and_markings || []){ x.strokeStyle = q.t === 'sign' ? '#ff5ac8' : '#00e5ff'; x.beginPath(); (q.pts || []).forEach((p, i) => i ? x.lineTo(p[0], p[1]) : x.moveTo(p[0], p[1])); x.closePath(); x.stroke(); }
    for (const b of f.boxes || []){ x.strokeStyle = '#ff3b4a'; x.strokeRect(b.x, b.y, b.w, b.h); } };
  img.src = f.image; return c; }
function count(list, key){ const m = {}; for (const x of list) m[key(x)] = (m[key(x)] || 0) + 1; return Object.entries(m).sort((a, b) => b[1] - a[1]); }
async function load(){
  const list = $('list'), tot = $('tot'); list.textContent = 'Loading…'; tot.textContent = '';
  try { IDX = await (await fetch('drives/index.json', {cache:'no-store'})).json(); } catch(e){ list.textContent = 'Could not load the drives index.'; return; }
  let files = [], studied = {};
  try { const r = await fetch(API + 'labels', {cache:'no-store'}); if (r.status === 404) files = []; else if (!r.ok) throw new Error('GitHub ' + r.status); else files = await r.json(); }
  catch(e){ list.textContent = 'Could not reach GitHub (' + e.message + '). Try Refresh in a minute.'; return; }
  try { studied = await (await raw('labels/studied.json')).json(); } catch(e){}
  files = files.filter(f => /^[0-9-]+-[a-z0-9]+\.bin$/.test(f.name)).sort((a, b) => b.name.localeCompare(a.name));
  if (!files.length){ list.textContent = 'Nothing sent yet. On the label page, label some pictures and press “Send to trainer”.'; return; }
  if (!await getKey()){ list.textContent = 'Needs the drives password to open the label sets.'; return; }
  list.textContent = '';
  const T = {sets:files.length, pics:0, done:0, lines:0, signs:0, marks:0, boxes:0, studied:0};
  for (const f of files){
    const card = el('div', 'card'); list.append(card);
    const when = f.name.slice(0, 16).replace(/^(\d+-\d+-\d+)-(\d+)-(\d+)/, '$1 $2:$3') + ' UTC', st = (studied.files || {})[f.name];
    const h = el('h2', null, 'Sent ' + when); h.append(el('span', 'st ' + (st ? 'ok' : 'wait'), st ? 'Studied ✓' : 'Waiting for Claude to study')); card.append(h);
    if (st){ T.studied++; card.append(el('div', 'muted', 'What it learned: ' + clean(st.note || '').slice(0, 300))); }
    let d; try { d = await openSet('labels/' + f.name); } catch(e){ card.append(el('div', 'muted', 'Could not open: ' + e.message)); continue; }
    const fr = Array.isArray(d.frames) ? d.frames : [], L = fr.flatMap(x => x.lines || []), Q = fr.flatMap(x => x.signs_and_markings || []), B = fr.flatMap(x => x.boxes || []);
    const done = fr.filter(x => x.done).length; T.pics += fr.length; T.done += done; T.lines += L.length; T.boxes += B.length;
    T.signs += Q.filter(q => q.t === 'sign').length; T.marks += Q.filter(q => q.t !== 'sign').length;
    card.append(el('div', 'muted', `${clean(d.source)} · ${fr.length} pictures, ${done} marked done`));
    // painted area by kind
    const px = {}; let all = 0; for (const x of fr){ const m = rle(x.mask, (x.w || 0)*(x.h || 0)); for (const v of m) if (v){ px[v] = (px[v] || 0) + 1; all++; } }
    if (all){ const bar = el('div', 'bar'), leg = el('div', 'chips');
      for (const [k, n] of Object.entries(px).sort((a, b) => b[1] - a[1])){ const c = CLS[k]; if (!c) continue; const s = el('div'); s.style.cssText = `flex:${n};background:${c[1]}`; s.title = c[0]; bar.append(s);
        leg.append(el('span', null, `${c[0]} ${Math.round(n/all*100)}%`)); }
      card.append(bar, leg); }
    const chips = el('div', 'chips');
    for (const [k, n] of count(L, x => clean(x.k))) chips.append(el('span', null, `${n} × ${k}`));
    for (const [k, n] of count(Q, x => x.t === 'sign' ? 'sign ' + clean(x.code) + ' ' + clean(x.name) : clean(x.name))) chips.append(el('span', null, `${n} × ${k}`));
    for (const [k, n] of count(B, x => clean(x.k) + (x.lit ? ' (' + clean(x.lit) + ')' : ''))) chips.append(el('span', null, `${n} × ${k}`));
    card.append(chips);
    const th = el('div', 'thumbs'); fr.filter(x => x.done).concat(fr.filter(x => !x.done)).slice(0, 8).forEach(x => { const c = thumb(x); if (c) th.append(c); }); card.append(th);
  }
  for (const [k, n] of [['label sets', T.sets], ['studied', T.studied], ['pictures', T.pics], ['marked done', T.done], ['lines', T.lines], ['signs', T.signs], ['road markings', T.marks], ['boxes', T.boxes]]){
    const t = el('div', 'tile'); t.append(el('b', null, n), el('span', 'muted', k)); tot.append(t); }
}
$('reload').onclick = load; load();

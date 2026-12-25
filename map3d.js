// Map3D: the dark HD-map view. three.js axes: x = east, y = up, z = -north.
{
const W = World;
const M = {exag: 2, follow: true, top: false, visible: false, mode: 'walk', onFree: null,
  laneDots: false,      // debug: also paint the raw lane-paint votes as dots
  inferred: true,       // show lines filled in by road common sense (drawn fainter)
  roadPhoto: false};    // the road photo mosaic (off: the map draws the road itself, clean, from the lines and curbs)
let renderer, scene, cam, ctl, el;
let roadGroup, dvGroup, swGroup, ixGroup, markGroup, lineGroup, tileGroup, terrain, groundTex, gctx, gcan, ccan, cctx, sky, pts, agentsG, pathMesh, walker, carIcon, walkIcon, ring, objGroup, labelGroup, medGroup;
const TER = {size: 360, step: 3, cx: 0, cn: 0, res: 0.25};
const UP = (e,n) => W.elev(e,n) * M.exag;
const pos = {e:0, n:0, hd:0};
const COL = {road:'#30363d', sidewalk:'#9a9ea4', grass:'#2f6b3a', mulch:'#5e4632', rock:'#6f716f', plants:'#24583a'};
const ASPHALT = 0x3d434b, BG = 0x15181d;

// ---- terrain shader: height-tinted green ground, contour lines, a fine grid, and the painted map layer ----
const terrainMat = () => new THREE.ShaderMaterial({
  extensions:{derivatives:true},
  uniforms:{ uTex:{value:null}, uL:{value:Array.from({length:24},()=>new THREE.Vector3(0,0,0))}, uOrigin:{value:new THREE.Vector2()}, uSize:{value:TER.size}, uExag:{value:2},
    uLo:{value:0}, uHi:{value:1}, uFog:{value:new THREE.Color(BG)}, uCam:{value:new THREE.Vector3()}, uTime:{value:0}, uMe:{value:new THREE.Vector2()} },
  vertexShader:`
    varying vec3 vW;
    void main(){ vW = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`,
  fragmentShader:`
    uniform sampler2D uTex; uniform vec3 uL[24]; uniform vec2 uOrigin; uniform float uSize, uExag, uLo, uHi, uTime; uniform vec3 uFog, uCam; uniform vec2 uMe;
    varying vec3 vW;
    float line(float v, float w){ float fw = fwidth(v); if (fw < 1e-5) return 0.0; float d = abs(fract(v-0.5)-0.5)/fw; return 1.0 - clamp(d/w, 0.0, 1.0); }
    void main(){
      float hm = vW.y / uExag;                       // height in meters
      float k = clamp((vW.y-uLo)/max(uHi-uLo,0.001), 0.0, 1.0);
      vec3 col = mix(vec3(0.088,0.099,0.112), vec3(0.15,0.162,0.176), k);
      vec3 n = normalize(cross(dFdx(vW), dFdy(vW)));
      float lit = 0.55 + 0.45*max(dot(n, normalize(vec3(-0.4,0.8,0.3))), 0.0);
      col *= lit;
      // a faint grid every 30 m
            float g2 = max(line(vW.x/30.0,1.2), line(vW.z/30.0,1.2));
      col += vec3(0.4,0.44,0.5)*g2*0.045;
      // contour lines every 1 m of height, brighter every 5 m
      float c1 = line(hm, 1.0), c5 = line(hm/5.0, 1.4);
      col += vec3(0.34,0.38,0.42)*(c1*0.03 + c5*0.07);
      // painted map layer (sidewalks, road, fills, lane lines)
      vec2 uv = vec2((vW.x-uOrigin.x)/uSize + 0.5, (-vW.z-uOrigin.y)/uSize + 0.5);
      if (uv.x>0.0 && uv.x<1.0 && uv.y>0.0 && uv.y<1.0){ vec4 t = texture2D(uTex, uv); col = mix(col, t.rgb, t.a); }
      // warm pools of light under streetlights
      vec2 wp = vec2(vW.x, -vW.z);
      for (int i=0;i<24;i++){ if (uL[i].z <= 0.0) continue; float dl = distance(wp, uL[i].xy); col += vec3(1.0,0.78,0.45) * uL[i].z * 0.13 * exp(-dl*dl/22.0); }
      float f = smoothstep(110.0, 230.0, distance(vW, uCam));
      gl_FragColor = vec4(mix(col, uFog, f), 1.0);
    }`
});

M.init = (container) => {
  el = container;
  renderer = new THREE.WebGLRenderer({antialias:true, alpha:true});
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  renderer.setClearColor(0x000000, 0);
  el.appendChild(renderer.domElement);
  scene = new THREE.Scene();
  scene.fog = new THREE.Fog(BG, 110, 240);
  cam = new THREE.PerspectiveCamera(50, 1, 0.1, 2000);
  cam.position.set(-20, 24, 30);
  ctl = new THREE.OrbitControls(cam, renderer.domElement);
  ctl.enableDamping = true; ctl.maxPolarAngle = Math.PI*0.48; ctl.minDistance = 4; ctl.maxDistance = 500;
  scene.add(new THREE.HemisphereLight(0xe8f0ff, 0x0a0d12, 0.85));
  const sun = new THREE.DirectionalLight(0xffffff, 0.65); sun.position.set(-60, 120, 40); scene.add(sun);

  // sky dome with a horizon glow and stars
  sky = new THREE.Mesh(new THREE.SphereGeometry(900, 32, 16), new THREE.ShaderMaterial({side:THREE.BackSide, depthWrite:false, fog:false,
    vertexShader:`varying vec3 vP; void main(){ vP = normalize(position); gl_Position = projectionMatrix*modelViewMatrix*vec4(position,1.0); }`,
    fragmentShader:`varying vec3 vP;
      float h(vec3 p){ return fract(sin(dot(p, vec3(12.9898,78.233,45.164)))*43758.5453); }
      void main(){ float y = vP.y;
        vec3 c = mix(vec3(0.082,0.094,0.114), vec3(0.028,0.032,0.04), smoothstep(0.0, 0.45, y));
        c += vec3(0.05,0.055,0.065) * exp(-abs(y-0.02)*16.0);
        gl_FragColor = vec4(c, 1.0); }`}));
  scene.add(sky);

  // painted map layer: fills at one pixel per cell (smoothed when scaled up), lane lines and curbs on top
  const px = Math.round(TER.size/TER.res);
  gcan = document.createElement('canvas'); gcan.width = gcan.height = px; gctx = gcan.getContext('2d');
  ccan = document.createElement('canvas'); ccan.width = ccan.height = Math.round(TER.size/W.CELL); cctx = ccan.getContext('2d');
  groundTex = new THREE.CanvasTexture(gcan); groundTex.minFilter = THREE.LinearMipmapLinearFilter; groundTex.anisotropy = 4;

  const g = new THREE.PlaneGeometry(TER.size, TER.size, TER.size/TER.step, TER.size/TER.step); g.rotateX(-Math.PI/2);
  terrain = new THREE.Mesh(g, terrainMat()); terrain.material.uniforms.uTex.value = groundTex; scene.add(terrain);

  pathMesh = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshBasicMaterial({color:0xffffff, transparent:true, opacity:0.28, depthWrite:false, side:THREE.DoubleSide}));
  scene.add(pathMesh);

  // you: a walker puck or a small car, with a heading wedge
  walker = new THREE.Group();
  const glow = new THREE.MeshBasicMaterial({color:0xffffff});
  walkIcon = new THREE.Group();
  const dot = new THREE.Mesh(new THREE.SphereGeometry(0.45, 24, 14), glow); dot.position.y = 0.6; walkIcon.add(dot);
  const wedge = new THREE.Mesh(new THREE.ConeGeometry(0.9, 2.4, 3), new THREE.MeshBasicMaterial({color:0xffffff, transparent:true, opacity:0.35}));
  wedge.rotation.x = -Math.PI/2; wedge.position.set(0, 0.35, -1.8); walkIcon.add(wedge);
  carIcon = new THREE.Group();
  const body = new THREE.Mesh(new THREE.BoxGeometry(1.9, 0.7, 4.4), new THREE.MeshLambertMaterial({color:0xf2f4f6, emissive:0x3a3d42}));
  body.position.y = 0.55; carIcon.add(body);
  const cab = new THREE.Mesh(new THREE.BoxGeometry(1.6, 0.6, 2.2), new THREE.MeshLambertMaterial({color:0x2a2f36, emissive:0x101215}));
  cab.position.set(0, 1.15, 0.2); carIcon.add(cab);
  const beam = new THREE.Mesh(new THREE.ConeGeometry(3, 12, 24, 1, true), new THREE.MeshBasicMaterial({color:0xfff3d0, transparent:true, opacity:0.05, depthWrite:false, side:THREE.DoubleSide}));
  beam.rotation.x = -Math.PI/2; beam.position.set(0, 0.5, -8.2);   // not drawn: it read as a mark on the road
  walker.add(walkIcon, carIcon); carIcon.visible = false;
  ring = new THREE.Mesh(new THREE.RingGeometry(1.2, 1.45, 48), new THREE.MeshBasicMaterial({color:0xffffff, transparent:true, depthWrite:false}));
  ring.rotation.x = -Math.PI/2; ring.position.y = 0.08; walker.add(ring);
  scene.add(walker);

  objGroup = new THREE.Group(); labelGroup = new THREE.Group(); medGroup = new THREE.Group(); agentsG = new THREE.Group();
  scene.add(objGroup, labelGroup, medGroup, agentsG);
  roadGroup = new THREE.Group(); tileGroup = new THREE.Group(); lineGroup = new THREE.Group(); markGroup = new THREE.Group(); ixGroup = new THREE.Group(); swGroup = new THREE.Group(); dvGroup = new THREE.Group(); scene.add(roadGroup, tileGroup, lineGroup, markGroup, ixGroup, swGroup, dvGroup);

  // live point cloud (what the camera saw in the last half minute)
  const NP = 40000, pg = new THREE.BufferGeometry();
  pg.setAttribute('position', new THREE.BufferAttribute(new Float32Array(NP*3),3).setUsage(THREE.DynamicDrawUsage));
  pg.setAttribute('color', new THREE.BufferAttribute(new Float32Array(NP*3),3).setUsage(THREE.DynamicDrawUsage));
  pg.setAttribute('born', new THREE.BufferAttribute(new Float32Array(NP).fill(-1e6),1).setUsage(THREE.DynamicDrawUsage));
  pts = new THREE.Points(pg, new THREE.ShaderMaterial({transparent:true, depthWrite:false, blending:THREE.AdditiveBlending,
    uniforms:{uTime:{value:0}, uScale:{value:300}},
    vertexShader:`attribute vec3 color; attribute float born; uniform float uTime, uScale; varying vec3 vC; varying float vA;
      void main(){ vC = color; float age = uTime - born; vA = age < 0.0 ? 0.0 : max(0.12, 1.0 - age/25.0) * step(age, 600.0);
        vec4 mv = modelViewMatrix*vec4(position,1.0); gl_PointSize = clamp(0.085*uScale/-mv.z, 1.0, 5.0); gl_Position = projectionMatrix*mv; }`,
    fragmentShader:`varying vec3 vC; varying float vA; void main(){ vec2 d = gl_PointCoord-0.5; float r = dot(d,d); if (r>0.25) discard; gl_FragColor = vec4(mix(vC, vec3(0.62), 0.65), vA*0.35*(1.0-r*3.0)); }`}));
  pts.frustumCulled = false; pts.userData = {n:NP, head:0}; scene.add(pts);
  ctl.addEventListener('start', () => { if (M.follow && !M.top){ M.follow = false; M.onFree && M.onFree(); } });
  const ro = new ResizeObserver(M.resize); ro.observe(el);
  M.resize();
  requestAnimationFrame(loop);
};
M.refreshObjs = () => { W.dirty.objs = true; };
M.resize = () => { const w = el.clientWidth||1, h = el.clientHeight||1; renderer.setSize(w, h, false); cam.aspect = w/h;
  // upright phone: the buttons cover the bottom, so the picture is centred in the space above them
  cam.fov = h > w ? 60 : 50; if (h > w) cam.setViewOffset(w, h, 0, h*0.11, w, h); else cam.clearViewOffset();
  cam.updateProjectionMatrix(); };
M.setPose = (e, n, hd) => { pos.e=e; pos.n=n; pos.hd=hd; };
M.setMode = (m) => { M.mode = m; carIcon.visible = m!=='walk'; walkIcon.visible = m==='walk'; };

function rebuildTerrain(){
  W.prepElevation();
  TER.cx = Math.round(pos.e/TER.step)*TER.step; TER.cn = Math.round(pos.n/TER.step)*TER.step;
  const g = terrain.geometry, p = g.attributes.position, half = TER.size/2, cols = TER.size/TER.step+1;
  let lo=Infinity, hi=-Infinity;
  for (let i=0;i<p.count;i++){
    const ix=i%cols, iz=(i/cols)|0, e=TER.cx-half+ix*TER.step, n=TER.cn+half-iz*TER.step, h=UP(e,n) - 0.12*W.onRoad(e,n);   // (just under the road surface)
    if(h<lo)lo=h; if(h>hi)hi=h; p.setXYZ(i, e, h, -n);
  }
  p.needsUpdate = true; g.computeBoundingSphere();
  const u = terrain.material.uniforms; u.uOrigin.value.set(TER.cx, TER.cn); u.uExag.value = M.exag; u.uLo.value = lo; u.uHi.value = hi;
  W.dirty.cells = W.dirty.lanes = W.dirty.objs = W.dirty.path = W.dirty.lines = W.dirty.marks = W.dirty.ix = W.dirty.sidewalks = W.dirty.dividers = true; updateTiles(true);
}

// Paint sidewalks, road, fills and lane lines onto the terrain's map layer.
function paintGround(){
  const px = gcan.width, k = 1/TER.res, x0 = TER.cx - TER.size/2, n1 = TER.cn + TER.size/2;
  gctx.clearRect(0,0,px,px);
  const cs = W.CELL*k, cp = ccan.width, roadOn = roadGroup.children.length > 0;
  cctx.clearRect(0,0,cp,cp);
  for (const [key,v] of W.cells){
    const t = W.cellType(v); if (!t) continue;
    if (t === 'road' && roadOn) continue;   // the drawn road surface covers it, edge to edge
    const [i,j] = key.split(',').map(Number), x = i - Math.round(x0/W.CELL), y = Math.round(n1/W.CELL) - j - 1;
    if (x<0||y<0||x>=cp||y>=cp) continue;
    cctx.globalAlpha = t==='road' ? 0.85 : t==='sidewalk' ? 0.95 : 0.8;
    cctx.fillStyle = COL[t]; cctx.fillRect(x, y, 1, 1);
  }
  cctx.globalAlpha = 1;
  gctx.imageSmoothingEnabled = true; gctx.imageSmoothingQuality = 'high';
  // grass, sidewalk and planting areas as soft-edged patches rather than half-metre squares
  try { gctx.filter = 'blur(1.5px)'; } catch(e){}
  gctx.drawImage(ccan, 0, 0, px, px);
  try { gctx.filter = 'none'; } catch(e){}
  // curb edges: sidewalk cells next to road get a grey concrete rim (a curb, not paint)
  gctx.globalAlpha = 1; gctx.fillStyle = '#9da29c';
  for (const [key,v] of W.cells){
    if (W.cellType(v)!=='sidewalk') continue;
    const [i,j] = key.split(',').map(Number);
    for (const [a,b] of [[1,0],[-1,0],[0,1],[0,-1]]){
      const nv = W.cells.get((i+a)+','+(j+b)); if (!nv || W.cellType(nv)!=='road') continue;
      const x = (i*W.CELL - x0)*k, y = (n1 - (j+1)*W.CELL)*k;
      if (a===1) gctx.fillRect(x+cs-1, y, 1.2, cs); if (a===-1) gctx.fillRect(x, y, 1.2, cs);
      if (b===1) gctx.fillRect(x, y, cs, 1.2); if (b===-1) gctx.fillRect(x, y+cs-1, cs, 1.2);
    }
  }
  const ls = W.LANE*k;
  if (!W.lines.length || M.laneDots) for (const [key,v] of W.lanes){
    const t = W.laneType(v); if (!t) continue;
    const [i,j] = key.split(',').map(Number), x = (i*W.LANE - x0)*k, y = (n1 - (j+1)*W.LANE)*k;
    gctx.fillStyle = t==='yellow' ? '#ffd23c' : '#ffffff'; gctx.fillRect(x-0.2, y-0.2, ls+0.4, ls+0.4);
  }
  // median outlines
  W.findMedians();
  gctx.strokeStyle = '#5fe3ee'; gctx.lineWidth = 1.5; gctx.globalAlpha = 0.9;
  for (const m of W.medians){
    const set = new Set(m.cells);
    for (const key of m.cells){
      const [i,j] = key.split(',').map(Number), x = (i*W.CELL - x0)*k, y = (n1 - (j+1)*W.CELL)*k;
      if (!set.has((i+1)+','+j)) { gctx.beginPath(); gctx.moveTo(x+cs,y); gctx.lineTo(x+cs,y+cs); gctx.stroke(); }
      if (!set.has((i-1)+','+j)) { gctx.beginPath(); gctx.moveTo(x,y); gctx.lineTo(x,y+cs); gctx.stroke(); }
      if (!set.has(i+','+(j+1))) { gctx.beginPath(); gctx.moveTo(x,y); gctx.lineTo(x+cs,y); gctx.stroke(); }
      if (!set.has(i+','+(j-1))) { gctx.beginPath(); gctx.moveTo(x,y+cs); gctx.lineTo(x+cs,y+cs); gctx.stroke(); }
    }
  }
  // cul-de-sac bulbs: the round end of the street is paved, edge to edge (its curb is drawn as a raised curb line)
  gctx.fillStyle = COL.road; gctx.globalAlpha = 0.85;
  for (const c of W.findCulDeSacs()){ gctx.beginPath(); gctx.arc((c.e - x0)*k, (n1 - c.n)*k, c.r*k, 0, Math.PI*2); gctx.fill(); }
  gctx.globalAlpha = 1;
  groundTex.needsUpdate = true;
  rebuildMedianLabels();
}

function rebuildPath(){
  const P = W.path; pathMesh.geometry.dispose();
  if (P.length < 2){ pathMesh.geometry = new THREE.BufferGeometry(); return; }
  // only where you walked: a drive already shows as the road itself
  const v = [], half = 0.14;
  for (let i=0;i<P.length;i++){
    const a = P[Math.max(0,i-1)], b = P[Math.min(P.length-1,i+1)];
    let dx = b[0]-a[0], dn = b[1]-a[1]; const L = Math.hypot(dx,dn)||1; dx/=L; dn/=L;
    const y = UP(P[i][0],P[i][1])+0.12, re = dn*half, rn = -dx*half;
    v.push(P[i][0]-re, y, -(P[i][1]-rn), P[i][0]+re, y, -(P[i][1]+rn));
  }
  const idx = []; for (let i=0;i<P.length-1;i++){ if (!P[i][4] || !P[i+1][4] || Math.hypot(P[i+1][0]-P[i][0], P[i+1][1]-P[i][1]) > 25) continue; const a=i*2; idx.push(a,a+1,a+2, a+1,a+3,a+2); }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(v,3)); g.setIndex(idx);
  pathMesh.geometry = g;
}

// ---- the road surface: asphalt drawn from what was mapped, not painted cell by cell ----
// Every 2 m along the drive, the road runs from the outermost line or curb on the left to the one on the right
// (only lines running the same way as the road count, so a cross street doesn't widen it). Past a painted edge
// line there's a strip of shoulder; at a curb the asphalt stops at the curb. With no line on a side, the scene
// AI's road cells say how far the pavement goes. The edges are smoothed so the road reads as one clean ribbon.
const ROADMAT = new THREE.MeshBasicMaterial({color: ASPHALT, side: THREE.DoubleSide, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1});   // (it never hides the paint on it; the ground right under it hides what lies behind a hill)
const EDGEMAT = new THREE.LineBasicMaterial({color: 0x56606b, transparent: true, opacity: 0.8});
function roadSamples(){
  const P = W.path, runs = []; let run = [], last = null, acc = 0;
  for (const q of P){ if (q[4]){ if (run.length > 1) runs.push(run); run = []; acc = 0; last = null; continue; }   // walked, not driven: no road under it
    if (last){ const d = Math.hypot(q[0]-last[0], q[1]-last[1]); if (d > 25){ if (run.length > 1) runs.push(run); run = []; acc = 0; } else { acc += d; if (acc < 2){ last = q; continue; } acc = 0; } }
    run.push([q[0], q[1]]); last = q; }
  if (run.length > 1) runs.push(run);
  // GPS wanders a little from fix to fix; the road doesn't. The centre line is averaged over ~16 m (less at the ends
  // and where the road really turns), so the pavement edges come out clean.
  return runs.map(r => r.map((p, i) => { const R = Math.min(6, i, r.length-1-i); if (R < 1) return p;
    let e = 0, n = 0, w = 0; for (let j=-R;j<=R;j++){ const k = Math.exp(-j*j/18); e += r[i+j][0]*k; n += r[i+j][1]*k; w += k; } e /= w; n /= w;
    const d = Math.hypot(e-p[0], n-p[1]), m = d > 1.2 ? 1.2/d : 1; return [p[0] + (e-p[0])*m, p[1] + (n-p[1])*m]; }));
}
function rebuildRoad(){
  while (roadGroup.children.length){ const c = roadGroup.children.pop(); c.geometry.dispose(); }
  if (!W.lines.length) return;
  // line points by 6 m bucket, each with its direction
  const G = new Map(), B = 6, bk = (e, n) => Math.floor(e/B) + ',' + Math.floor(n/B);
  for (const L0 of W.lines){ if (L0.guide) continue; const L = {curb: L0.curb, pts: smoothPts(L0)}, n = L.pts.length/2;
    for (let i=0;i<n;i++){ const a = Math.max(0, i-1), b = Math.min(n-1, i+1), de = L.pts[b*2]-L.pts[a*2], dn = L.pts[b*2+1]-L.pts[a*2+1], l = Math.hypot(de, dn); if (!l) continue;
      const e = L.pts[i*2], nn = L.pts[i*2+1], k = bk(e, nn); let A = G.get(k); if (!A) G.set(k, A = []); A.push([e, nn, de/l, dn/l, L.curb ? 1 : 0]); } }
  // The lines are seen well ahead of the car: the pavement runs on under them, as far as they go
  const onward = S => { const N = S.length; let p = S[N-1], a = S[Math.max(0, N-4)], te = p[0]-a[0], tn = p[1]-a[1], l = Math.hypot(te, tn); if (!(l > 0.5)) return []; te /= l; tn /= l; const more = []; let miss = 0;
    for (let i=0;i<45 && miss<3;i++){ const q = [p[0] + te*2, p[1] + tn*2], cx = Math.floor(q[0]/B), cy = Math.floor(q[1]/B); let se = 0, sn = 0;
      for (let gx=cx-3; gx<=cx+3; gx++) for (let gy=cy-3; gy<=cy+3; gy++){ const A = G.get(gx+','+gy); if (A) for (const [e, nn, le, ln] of A){ const dx = e-q[0], dy = nn-q[1], c = le*te + ln*tn; if (Math.abs(dx*te + dy*tn) > 2 || Math.abs(dx*tn - dy*te) > 14 || Math.abs(c) < 0.93) continue; const g = c < 0 ? -1 : 1; se += le*g; sn += ln*g; } }
      const w = Math.hypot(se, sn); if (w > 0.5){ te = se/w; tn = sn/w; miss = 0; } else miss++; more.push(q); p = q; }
    more.length = Math.max(0, more.length - miss); return more; };
  const v = [], idx = [], ev = [];
  for (const S0 of roadSamples()){ const S = onward(S0.slice().reverse()).reverse().concat(S0, onward(S0));
    const N = S.length, Lx = new Float32Array(N), Rx = new Float32Array(N), tang = [];
    for (let i=0;i<N;i++){
      const a = S[Math.max(0, i-2)], b = S[Math.min(N-1, i+2)], de = b[0]-a[0], dn = b[1]-a[1], l = Math.hypot(de, dn) || 1, te = de/l, tn = dn/l, re = tn, rn = -te;
      tang.push([te, tn]);
      let lo = 0, hi = 0, loC = 0, hiC = 0; const [e0, n0] = S[i], cx = Math.floor(e0/B), cy = Math.floor(n0/B);
      for (let gx=cx-3; gx<=cx+3; gx++) for (let gy=cy-3; gy<=cy+3; gy++){ const A = G.get(gx+','+gy); if (!A) continue;
        for (const [e, nn, le, ln, curb] of A){ const dx = e-e0, dy = nn-n0, along = dx*te + dy*tn; if (Math.abs(along) > 4) continue;
          if (Math.abs(le*te + ln*tn) < 0.8) continue;   // a cross street's line
          const off = dx*re + dy*rn; if (Math.abs(off) > 16) continue;
          if (off < lo){ lo = off; loC = curb; } if (off > hi){ hi = off; hiC = curb; } } }
      // no line on a side: follow the road cells outward
      const reach = (sg) => { let d = 1; for (; d <= 12; d += 0.5){ const r = W.roadAt(e0 + re*d*sg, n0 + rn*d*sg); if (r == null || r < 0.5) break; } return Math.max(1.8, d - 0.5); };
      Lx[i] = lo < -0.5 ? -lo + (loC ? 0 : 0.35) : reach(-1);
      Rx[i] = hi > 0.5 ? hi + (hiC ? 0 : 0.35) : reach(1);
    }
    // smooth: median over 18 m (drops lines that come and go), an average over 22 m, and roads widen or narrow
    // gently (at most 0.25 m every 2 m: a turn bay opening up, not a jagged edge)
    const smooth = (X) => { const M = X.map((_, i) => { const w = []; for (let j=i-4;j<=i+4;j++) if (j>=0 && j<N) w.push(X[j]); w.sort((a,b)=>a-b); return w[w.length>>1]; });
      const A = M.map((_, i) => { let s = 0, c = 0; for (let j=i-5;j<=i+5;j++) if (j>=0 && j<N){ s += M[j]; c++; } return s/c; });
      for (let i=1;i<N;i++) A[i] = Math.min(A[i], A[i-1] + 0.25); for (let i=N-2;i>=0;i--) A[i] = Math.min(A[i], A[i+1] + 0.25);
      return A; };
    const Ls = smooth(Array.from(Lx)), Rs = smooth(Array.from(Rx)), base = v.length/3;
    for (let i=0;i<N;i++){ const [te, tn] = tang[i], re = tn, rn = -te, [e, n] = S[i];
      const l = [e - re*Ls[i], n - rn*Ls[i]], r = [e + re*Rs[i], n + rn*Rs[i]];
      v.push(l[0], UP(l[0], l[1]) + 0.03, -l[1], r[0], UP(r[0], r[1]) + 0.03, -r[1]);
      if (i){ const q = base + (i-1)*2; idx.push(q, q+2, q+1, q+1, q+2, q+3);
        ev.push(v[(q)*3], v[q*3+1]+0.02, v[q*3+2], l[0], UP(l[0], l[1]) + 0.05, -l[1], v[(q+1)*3], v[(q+1)*3+1]+0.02, v[(q+1)*3+2], r[0], UP(r[0], r[1]) + 0.05, -r[1]); } }
  }
  if (!idx.length) return;
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(v, 3)); g.setIndex(idx);
  const m = new THREE.Mesh(g, ROADMAT); m.renderOrder = 1; roadGroup.add(m);
  const eg = new THREE.BufferGeometry(); eg.setAttribute('position', new THREE.Float32BufferAttribute(ev, 3)); const el = new THREE.LineSegments(eg, EDGEMAT); el.renderOrder = 1; roadGroup.add(el);
}

// ---- objects: clean low-poly HD-map shapes ----
const lam = (c, e=0) => new THREE.MeshLambertMaterial({color:c, emissive:e});
const MAT = {trunk:lam(0x4d3a28), leaf1:lam(0x4b7352,0x0c140e), leaf2:lam(0x5d8763,0x0f1810), pole:lam(0x9aa5a0), cap:new THREE.MeshBasicMaterial({color:0xfff2a8}),
  stop:lam(0xe0242f,0x3a0508), white:lam(0xffffff,0x222222), plate:lam(0xd5d9de,0x24272b), warn:lam(0xffd23c,0x3a2c05), guide:lam(0x1f9e4f,0x05301a),
  hwy:lam(0x2f6bff,0x081a40), hyd:lam(0xff3b3b,0x400808), bench:lam(0xb07a45), mail:lam(0x3d7bff,0x0a1a40), tl:lam(0x1a201d),
  red:new THREE.MeshBasicMaterial({color:0xff4040}), fence:lam(0xc58cff,0x200a30),
  house:new THREE.MeshLambertMaterial({color:0x9fc3ff, emissive:0x0a1830, transparent:true, opacity:0.5, depthWrite:false}),
  roof:new THREE.MeshLambertMaterial({color:0x6f9cff, emissive:0x0a1830, transparent:true, opacity:0.75}),
  foot:new THREE.MeshBasicMaterial({color:0x78aaff, transparent:true, opacity:0.18, depthWrite:false})};
const edge = new THREE.LineBasicMaterial({color:0xcfe2ff, transparent:true, opacity:0.9});
const box = (w,h,d,m,y) => { const o=new THREE.Mesh(new THREE.BoxGeometry(w,h,d),m); o.position.y=y??h/2; return o; };
const cyl = (r,h,m,y,seg=8) => { const o=new THREE.Mesh(new THREE.CylinderGeometry(r,r,h,seg),m); o.position.y=y??h/2; return o; };
const withEdges = (mesh) => { const e=new THREE.LineSegments(new THREE.EdgesGeometry(mesh.geometry), edge); e.position.copy(mesh.position); e.rotation.copy(mesh.rotation); return e; };
const signMat = ob => { const c = ob.cat||''; return c==='warning'?MAT.warn : c==='guide'||c==='street name'?MAT.guide : c==='highway marker'?MAT.hwy : c==='regulatory'?MAT.white : MAT.plate; };
// Real face sizes (m) by shape, from the MUTCD conventional-road sizes.
const SHAPE_SIZE = {octagon:[0.75,0.75], triangle:[0.9,0.8], diamond:[0.9,0.9], circle:[0.75,0.75], rect:[0.6,0.75], wide:[0.9,0.3], pentagon:[0.75,0.75], shield:[0.6,0.6], pennant:[0.9,0.6], cross:[1.2,1.2]};
function signSize(ob){
  const lib = libOf(ob); if (lib) return SIGNLIB.size(lib);
  if (ob.cat === 'business') return [3, 1.6];
  if (ob.cat === 'guide' && ob.shape !== 'shield') return [3.6, 2.1];
  if (ob.cat === 'street name') return [1.3, 0.3];
  if (ob.shape && SHAPE_SIZE[ob.shape]) return SHAPE_SIZE[ob.shape];
  const c = ob.cat||''; const sw = c==='info' ? 1.2 : 0.75; return [sw, sw];
}
// the sign's outline on a canvas of w x h
function shapePath(x, shape, w, h, inset){
  const i = inset, W = w - i, H = h - i; x.beginPath();
  if (shape === 'octagon'){ const r = (w/2 - i), cx = w/2, cy = h/2; for (let k=0;k<8;k++){ const a = Math.PI/8 + k*Math.PI/4; x.lineTo(cx + r*Math.cos(a), cy + r*Math.sin(a)); } }
  else if (shape === 'triangle'){ x.moveTo(i, i); x.lineTo(W, i); x.lineTo(w/2, H); }
  else if (shape === 'diamond'){ x.moveTo(w/2, i); x.lineTo(W, h/2); x.lineTo(w/2, H); x.lineTo(i, h/2); }
  else if (shape === 'circle'){ x.arc(w/2, h/2, w/2 - i, 0, Math.PI*2); }
  else if (shape === 'pentagon'){ x.moveTo(w/2, i); x.lineTo(W, h*0.42); x.lineTo(W, H); x.lineTo(i, H); x.lineTo(i, h*0.42); }
  else if (shape === 'pennant'){ x.moveTo(i, i); x.lineTo(W, h/2); x.lineTo(i, H); }
  else if (shape === 'shield'){ x.moveTo(i, h*0.12); x.lineTo(W, h*0.12); x.lineTo(W, h*0.55); x.quadraticCurveTo(w/2, H*1.05, i, h*0.55); }
  else if (shape === 'cross'){ const t = 0.18; x.save(); x.translate(w/2, h/2); for (const a of [Math.PI/4, -Math.PI/4]){ x.save(); x.rotate(a); x.rect(-w*0.68, -h*t/2, w*1.36, h*t); x.restore(); } x.restore(); }
  else { const r = Math.min(w, h)*0.06; x.moveTo(i+r, i); x.arcTo(W, i, W, H, r); x.arcTo(W, H, i, H, r); x.arcTo(i, H, i, i, r); x.arcTo(i, i, W, i, r); }
  x.closePath();
}
// A sign face drawn from what was read: its real outline and colours, and its words in the sign's lettering colour.
const faceCache = new Map();
// A sign that is in the official catalogue wears the official drawing. Until it has arrived the sign is lettered from what was read.
const libOf = ob => typeof SIGNLIB === 'undefined' ? null : SIGNLIB.of(ob), libTex = new Map();
if (typeof SIGNLIB !== 'undefined') SIGNLIB.onready = () => { W.dirty.objs = true; };
function libFace(ob){ const id = libOf(ob); if (!id){ if (typeof SIGNLIB !== 'undefined' && (ob.mutcd || ob.lib) && !SIGNLIB.ready) SIGNLIB.load(); return null; }
  let q = libTex.get(id); if (!q){ libTex.set(id, q = {m: null, bad: 0}); new THREE.TextureLoader().load(SIGNLIB.file(id), t => { t.minFilter = THREE.LinearMipmapLinearFilter; t.anisotropy = 4; const m = new THREE.MeshBasicMaterial({map: t, transparent: true, alphaTest: 0.5}); m.userData.size = SIGNLIB.size(id); q.m = m; W.dirty.objs = true; }, undefined, () => { q.bad++; if (q.bad < 3) setTimeout(() => libTex.delete(id), 8000); }); }
  return q.m; }
function faceMat(ob){
  const lib = libFace(ob); if (lib) return lib;
  const txt = (ob.label && !/^(Sign|Highway sign|Warning sign|Info sign)$/.test(ob.label) ? ob.label : '') || ob.text || '';
  const rl = (ob.lines||[]).filter(l => l.t), read = rl.map(l => l.t).join('/');
  const c = ob.cat||'', shape = ob.shape || (c==='warning' ? 'diamond' : 'rect'), key = c + '|' + shape + '|' + (ob.mutcd||'') + '|' + txt + '|' + read; if (faceCache.has(key)) return faceCache.get(key);
  let [bg, fg] = ob.sbg ? [ob.sbg, ob.sfg] : c==='guide' || c==='street name' ? ['#1f7a43','#ffffff'] : c==='warning' ? ['#ffd23c','#111111'] : c==='info' ? ['#2f5bd8','#ffffff'] : /^Stop$/.test(txt) ? ['#d61f2b','#ffffff'] : ['#f4f4f0','#111111'];
  if (c === 'business' && !ob.sbg){ [bg, fg] = ['#262a33', '#ffffff']; }
  const [mw, mh] = signSize(ob), cv = document.createElement('canvas'); cv.width = 256; cv.height = Math.max(64, Math.min(512, Math.round(256*mh/mw))); const x = cv.getContext('2d');
  shapePath(x, shape, cv.width, cv.height, 2); x.fillStyle = shape === 'cross' ? fg : bg; x.fill();
  if (shape !== 'cross'){ shapePath(x, shape, cv.width, cv.height, 10); x.strokeStyle = fg; x.lineWidth = 6; x.stroke(); }
  x.save(); shapePath(x, shape, cv.width, cv.height, 14); x.clip();
  x.fillStyle = shape === 'cross' ? bg : fg; x.textAlign = 'center'; x.textBaseline = 'middle';
  const top = shape === 'triangle' ? 0.08 : shape === 'diamond' || shape === 'octagon' || shape === 'circle' ? 0.22 : 0.1, bot = shape === 'triangle' ? 0.5 : shape === 'diamond' || shape === 'octagon' || shape === 'circle' ? 0.78 : 0.9;
  const Y0 = cv.height*top, Y1 = cv.height*bot, TW = cv.width*(shape === 'diamond' ? 0.62 : shape === 'triangle' ? 0.7 : 0.86);
  // speed limits are drawn the way they look: SPEED / LIMIT / big number
  const sp = txt.match(/^(Speed limit|Minimum speed|School speed limit) (\d+)$/);
  if (!sp && rl.length && !/^(Stop|Yield)$/.test(txt) && !ob.mutcd?.startsWith('R5')){
    // letter it the way it was read: each line where it sits on the real sign, in its size, upper/lower case kept
    const y0 = Math.min(...rl.map(l => l.y)), y1 = Math.max(...rl.map(l => l.y + l.h)), k = (Y1 - Y0)/Math.max(0.05, y1 - y0);
    for (const l of rl){ const hpx = Math.max(12, Math.min(90, l.h*k*0.62)); x.font = `700 ${hpx}px Archivo, system-ui, sans-serif`;
      x.fillText(l.t, cv.width/2, Y0 + (l.y + l.h/2 - y0)*k, TW); }
  } else {
    const lines = sp ? [sp[1]==='Minimum speed' ? 'MINIMUM' : 'SPEED', sp[1]==='Minimum speed' ? 'SPEED' : 'LIMIT', sp[2]] : wrap(x, (/^(Stop|Yield)$/.test(txt) ? txt : txt).toUpperCase() || '?', TW);
    const n = lines.length, lh = (Y1 - Y0)/Math.max(n, 1);
    lines.forEach((t, i) => { const big = sp && i===2; x.font = `800 ${Math.min(big ? 120 : 70, lh*(big ? 1.1 : 0.8))}px Archivo, system-ui, sans-serif`;
      x.fillText(t, cv.width/2, Y0 + lh*(i+0.5), TW); });
  }
  x.restore();
  const t = new THREE.CanvasTexture(cv); t.minFilter = THREE.LinearFilter;
  const m = new THREE.MeshBasicMaterial({map: t, transparent: true, alphaTest: 0.5}); m.userData.size = [mw, mh]; faceCache.set(key, m); return m;
}
const backMats = new Map();
// the back of a sign: bare grey metal, only the outline comes from the face
function backMat(fm){ if (!backMats.has(fm)){ const m = new THREE.MeshBasicMaterial({color: 0x6b7279, map: fm.map, transparent: true, alphaTest: 0.5}); m.onBeforeCompile = s => { s.fragmentShader = s.fragmentShader.replace('#include <map_fragment>', 'diffuseColor.a *= texture2D(map, vUv).a;'); }; backMats.set(fm, m); } return backMats.get(fm); }
function wrap(x, t, maxW){
  x.font = '800 48px Archivo, system-ui, sans-serif'; const out = []; let line = '';
  for (const w of t.split(/\s+/)){ const tryL = line ? line + ' ' + w : w; if (x.measureText(tryL).width > maxW && line){ out.push(line); line = w; } else line = tryL; }
  if (line) out.push(line); return out.slice(0, 4);
}
// A traffic light as it's actually built: on a pole at the corner, or hung over the lanes from a mast arm;
// the number of lamps, stacked up or across, and which one was lit.
const LAMP = {red: new THREE.MeshBasicMaterial({color:0xff3030}), yellow: new THREE.MeshBasicMaterial({color:0xffc21a}), green: new THREE.MeshBasicMaterial({color:0x20f080}), off: lam(0x262b28)};
const LENS = {red: new THREE.MeshBasicMaterial({color:0xc23434}), yellow: new THREE.MeshBasicMaterial({color:0xc99a1c}), green: new THREE.MeshBasicMaterial({color:0x1fae6a})};
function tlightModel(g, ob){
  const I = ob.info || {}, heads = I.heads || 3, vert = I.orient !== 'horizontal', up = Math.max(3, Math.min(8, ob.up || I.up || 5.5));
  const hw = 0.36, hl = heads*0.34;
  const housing = vert ? box(hw, hl, 0.28, MAT.tl, up) : box(hl, hw, 0.28, MAT.tl, up);
  g.add(housing);
  const order = ['red','yellow','green','green','green'];
  for (let i=0;i<heads;i++){
    // drawn as built: every lens in its colour (which one happened to be lit when we drove by doesn't matter)
    const s = new THREE.Mesh(new THREE.SphereGeometry(0.12, 12, 8), LENS[order[i]]);
    const off = (i - (heads-1)/2)*0.34;
    if (vert) s.position.set(0, up - off, -0.15); else s.position.set(off, up, -0.15);
    g.add(s);
    const visor = box(0.3, 0.04, 0.16, MAT.tl, vert ? up - off + 0.14 : up + 0.14); visor.position.z = -0.2; if (!vert) visor.position.x = off; g.add(visor);
  }
  if (I.mount === 'mast arm'){
    // the pole stands at the roadside to your right; the arm reaches out over the lanes to the light.
    // Several heads on one arm share one pole and one arm: the head furthest out draws them.
    const sh = ob.share, arm = sh ? sh.arm : Math.max(3, Math.min(12, I.arm || 6));
    if (!sh || sh.owner){ const pole = cyl(0.16, up + 1, MAT.pole); pole.position.x = -arm; g.add(pole); }
    const a = box(arm, 0.12, 0.12, MAT.pole, up + (vert ? hl/2 : hw/2) + 0.1); a.position.x = -arm/2; g.add(a);
    const hang = box(0.05, 0.25, 0.05, MAT.pole, up + (vert ? hl/2 : hw/2)); g.add(hang);
  } else g.add(cyl(0.1, up - (vert ? hl/2 : hw/2), MAT.pole));
}
function model(ob){
  const g = new THREE.Group();
  switch(ob.o){
    case 'tree': { const h=Math.min(18,Math.max(4,ob.h||7)), w=Math.min(h*0.75,9,Math.max(2,ob.w||4));
      g.add(cyl(0.16,h*0.5,MAT.trunk));
      const a=new THREE.Mesh(new THREE.IcosahedronGeometry(w/2,2),MAT.leaf1); a.position.y=h-w*0.6; a.scale.y=Math.max(0.9,(h*0.5)/w); g.add(a);
      const b=new THREE.Mesh(new THREE.IcosahedronGeometry(w*0.34,2),MAT.leaf2); b.position.set(w*0.08,h-w*0.15,-w*0.05); g.add(b); break; }
    case 'house': { const w=Math.min(24,Math.max(7,ob.w||10)), d=10, h=Math.min(9,Math.max(3,ob.h||5));
      const g2=new THREE.Group(); g2.position.z=-d/2; g.add(g2);
      const f=new THREE.Mesh(new THREE.PlaneGeometry(w+2,d+2).rotateX(-Math.PI/2),MAT.foot); f.position.y=0.06; g2.add(f);
      const b=box(w,h,d,MAT.house); g2.add(b, withEdges(b));
      const sh=new THREE.Shape([new THREE.Vector2(-d/2-0.4,0),new THREE.Vector2(d/2+0.4,0),new THREE.Vector2(0,Math.min(3.5,d*0.3))]);
      const rg=new THREE.ExtrudeGeometry(sh,{depth:w+0.8,bevelEnabled:false}); rg.rotateY(Math.PI/2); rg.translate(-w/2-0.4,h,0);
      const r=new THREE.Mesh(rg,MAT.roof); g2.add(r, withEdges(r));
      const door=box(1,2.1,0.05,MAT.cap); door.position.set(0,1.05,d/2+0.03); g2.add(door);
      g.rotation.y=-(ob.hd||0); break; }
    case 'shrub': { const w=Math.min(3,Math.max(0.8,ob.w||1.5)); const b=new THREE.Mesh(new THREE.IcosahedronGeometry(w/2,2),MAT.leaf1); b.scale.y=0.7; b.position.y=w*0.3; g.add(b); break; }
    case 'box': g.add(box(0.6,Math.max(0.6,Math.min(1.6,ob.h||1)),0.5,MAT.pole)); break;
    case 'pole': { const h=Math.max(4,Math.min(12,ob.h||7)); g.add(cyl(0.1,h,MAT.pole)); break; }
    case 'light': { const h=Math.max(5,Math.min(12,ob.h||8)); g.add(cyl(0.1,h,MAT.pole)); const arm=box(1.4,0.08,0.08,MAT.pole,h); arm.position.x=0.6; g.add(arm); const l=box(0.6,0.15,0.3,MAT.cap,h-0.1); l.position.x=1.2; g.add(l); break; }
    case 'sign': { const c=ob.cat, biz = c==='business', big = c==='guide' && ob.shape !== 'shield' || biz;
      // size and mounting height as measured; the face carries the words that were read off it, in the sign's real outline
      const [sw, sh] = signSize(ob);
      const at = ob.att, up = at ? at.armY - 0.12 - sh/2 : biz ? Math.max(4, Math.min(12, ob.up || 6)) : Math.max(big ? 4.5 : 2, Math.min(big ? 7.5 : 4, ob.up || (big ? 5.5 : 2.4)));
      if (at){ g.add(box(0.03, 0.14, 0.03, MAT.pole, at.armY - 0.07)); }   // hung from the mast arm: two short clamps, no post
      else g.add(cyl(big ? 0.12 : 0.04, up - sh/2, MAT.pole));
      if (big && !at){ const p2 = cyl(0.12, up - sh/2, MAT.pole); p2.position.x = sw*0.35; g.add(p2); g.children[0].position.x = -sw*0.35; }
      if (c==='warning' && !ob.text && !libOf(ob)){ const p=box(0.7,0.7,0.04,MAT.warn,up); p.rotation.z=Math.PI/4; g.add(p); }
      else { // the face in its real outline; the back is plain grey metal in the same outline
        const fm = faceMat(ob), f = new THREE.Mesh(new THREE.PlaneGeometry(sw, sh), fm); f.position.set(0, up, big ? -0.15 : -0.06); f.rotation.y = Math.PI; g.add(f);   // in front of the post
        const bk = new THREE.Mesh(new THREE.PlaneGeometry(sw, sh), backMat(fm)); bk.position.set(0, up, big ? -0.14 : -0.05); g.add(bk); g.userData.face = {f, bk, size: Math.max(sw, sh)}; }
      g.rotation.y=-(ob.hd||0); break; }
    case 'stop': { const fm = libFace(ob); if (fm){ const [sw, sh] = SIGNLIB.size('R01-01'), up = Math.max(2, Math.min(3.2, ob.up || 2.4)); g.add(cyl(0.04, up + sh*0.3, MAT.pole)); const f = new THREE.Mesh(new THREE.PlaneGeometry(sw, sh), fm); f.position.set(0, up, -0.06); f.rotation.y = Math.PI; g.add(f); const bk = new THREE.Mesh(new THREE.PlaneGeometry(sw, sh), backMat(fm)); bk.position.set(0, up, -0.05); g.add(bk); g.userData.face = {f, bk, size: sw}; g.rotation.y = -(ob.hd||0); break; }
      g.add(cyl(0.04,2.1,MAT.pole)); const s=new THREE.Mesh(new THREE.CylinderGeometry(0.4,0.4,0.05,8),MAT.stop); s.rotation.x=Math.PI/2; s.rotation.y=Math.PI/8; s.position.y=2.45; g.add(s); g.rotation.y=-(ob.hd||0); break; }
    case 'tlight': { tlightModel(g, ob); g.rotation.y=-(ob.hd||0); break; }
    case 'hydrant': g.add(cyl(0.16,0.7,MAT.hyd,undefined,12)); g.add(cyl(0.1,0.12,MAT.hyd,0.76,12)); break;
    case 'bench': g.add(box(1.5,0.08,0.45,MAT.bench,0.45)); g.add(box(1.5,0.4,0.06,MAT.bench,0.7)); break;
    case 'meter': g.add(cyl(0.05,1.2,MAT.pole)); g.add(box(0.25,0.35,0.2,MAT.pole,1.35)); break;
    case 'mailbox': { g.add(cyl(0.05,1.0,MAT.pole)); const m=new THREE.Mesh(new THREE.CylinderGeometry(0.14,0.14,0.5,12,1,false,0,Math.PI),MAT.mail); m.rotation.x=Math.PI/2; m.rotation.z=Math.PI/2; m.position.y=1.05; g.add(m); g.add(box(0.28,0.14,0.5,MAT.mail,0.98)); break; }
    case 'fence': g.add(box(Math.max(1,Math.min(15,ob.w||3)),1.2,0.08,MAT.fence)); g.rotation.y=-(ob.hd||0); break;
  }
  return g;
}
// Text labels (identified signs, medians)
const labelCache = new Map();
function textSprite(text, color='#e8f3ec'){
  const key = text+color; if (labelCache.has(key)) return labelCache.get(key).clone();
  const c = document.createElement('canvas'), x = c.getContext('2d'), fs = 40;
  x.font = `700 ${fs}px Archivo, system-ui, sans-serif`; const w = Math.ceil(x.measureText(text).width)+36;
  c.width = w; c.height = fs+26; x.font = `700 ${fs}px Archivo, system-ui, sans-serif`;
  x.fillStyle = 'rgba(4,14,9,.86)'; x.beginPath(); x.roundRect ? x.roundRect(0,0,w,c.height,18) : x.rect(0,0,w,c.height); x.fill();
  x.fillStyle = color; x.textBaseline = 'middle'; x.fillText(text, 18, c.height/2+2);
  const t = new THREE.CanvasTexture(c); t.minFilter = THREE.LinearFilter;
  const s = new THREE.Sprite(new THREE.SpriteMaterial({map:t, depthTest:false, transparent:true}));
  s.scale.set(w/c.height*1.1, 1.1, 1); s.renderOrder = 10; labelCache.set(key, s); return s.clone();
}
const shadowTex = (() => { const c=document.createElement('canvas'); c.width=c.height=64; const x=c.getContext('2d'); const g=x.createRadialGradient(32,32,2,32,32,32); g.addColorStop(0,'rgba(0,0,0,.6)'); g.addColorStop(1,'rgba(0,0,0,0)'); x.fillStyle=g; x.fillRect(0,0,64,64); return new THREE.CanvasTexture(c); })();
const shadowMat = new THREE.MeshBasicMaterial({map:shadowTex, transparent:true, depthWrite:false});
const shadowGeo = new THREE.PlaneGeometry(1,1).rotateX(-Math.PI/2);
const cache = new Map();
// Signs hung on a signal's mast arm (no turn on red, no U-turn, one way, street names): snap them onto the arm
// so the signal is drawn as it's built, instead of a light and a separate floating sign.
function armAttach(all){
  const out = new Map(), arms = [];
  for (const L of all){ if (L.o !== 'tlight' || !L.info || L.info.mount !== 'mast arm') continue;
    const I = L.info, up = Math.max(3, Math.min(8, L.up || I.up || 5.5)), vert = I.orient !== 'horizontal', hl = (I.heads||3)*0.34, arm = Math.max(3, Math.min(12, I.arm || 6));
    const armY = up + (vert ? hl/2 : 0.18) + 0.1, hd = L.hd || 0;
    arms.push({L, armY, a: {e: L.e, n: L.n}, b: {e: L.e - arm*Math.cos(hd), n: L.n + arm*Math.sin(hd)}}); }
  if (!arms.length) return out;
  for (const S of all){ if (S.o !== 'sign' || S.cat === 'guide') continue; if (S.up != null && S.up < 2.6) continue;   // low signs stand on their own post
    let best = null, bd = 3.5;
    for (const A of arms){ const ve = A.b.e - A.a.e, vn = A.b.n - A.a.n, l2 = ve*ve + vn*vn || 1, k = Math.max(-0.15, Math.min(1, ((S.e-A.a.e)*ve + (S.n-A.a.n)*vn)/l2));
      const pe = A.a.e + ve*k, pn = A.a.n + vn*k, d = Math.hypot(S.e - pe, S.n - pn); if (d < bd){ bd = d; best = {e: pe, n: pn, armY: A.armY, light: A.L.id, k}; } }
    if (best){ // keep it off the signal head itself
      if (best.k < 0.12){ const A = arms.find(a => a.L.id === best.light), ve = A.b.e - A.a.e, vn = A.b.n - A.a.n; best.e = A.a.e + ve*0.15; best.n = A.a.n + vn*0.15; }
      out.set(S.id, best); } }
  return out;
}
// Signal heads facing the same way within 14 m of each other across the road hang from one mast arm.
function shareArms(all){
  const L = all.filter(o => o.o === 'tlight' && o.info && o.info.mount === 'mast arm'), used = new Set();
  for (const o of L) o.share = null;
  for (const a of L){ if (used.has(a)) continue; const hd = a.hd || 0, ce = Math.cos(hd), cn = Math.sin(hd);
    // position along the arm (towards the pole = +) and along the road
    const g = L.filter(b => !used.has(b) && Math.abs(((b.hd||0) - hd + Math.PI*3) % (Math.PI*2) - Math.PI) < 0.35 && Math.abs((b.e-a.e)*cn + (b.n-a.n)*ce) < 3 && Math.abs((b.e-a.e)*ce - (b.n-a.n)*cn) < 14);
    if (g.length < 2) continue; g.forEach(b => used.add(b));
    const x = b => -((b.e-a.e)*ce - (b.n-a.n)*cn);   // distance towards the pole side
    const poleX = Math.max(...g.map(b => x(b) + Math.max(3, Math.min(12, b.info.arm || 6))));
    const far = g.reduce((m, b) => x(b) < x(m) ? b : m);
    for (const b of g) b.share = {arm: Math.max(1, poleX - x(b)), owner: b === far}; }
}
function rebuildObjs(){
  const live = new Set(), lights = [], all = W.real(), att = armAttach(all); shareArms(all);
  for (const ob of all){
    if (ob.o === 'house') continue;                 // the map is about the road
    live.add(ob.id);
    const at = att.get(ob.id); ob.att = at || null;
    const sig = [ob.share ? 'sh'+ob.share.arm.toFixed(1)+(ob.share.owner?'o':'') : '', at ? 'arm'+at.light+':'+at.e.toFixed(1)+','+at.n.toFixed(1) : '', ob.o, Math.round(ob.w||0), Math.round(ob.h||0), ob.cat||'', ob.label||'', ob.text||'', Math.round(ob.up||0), ob.mutcd||'', ob.shape||'', libOf(ob) ? libOf(ob) + (libFace(ob) ? '!' : '') : '', ob.info ? [ob.info.heads, ob.info.orient, ob.info.mount].join() : '', (ob.hd||0).toFixed(1), M.exag].join('|');
    let c = cache.get(ob.id);
    if (!c || c.sig !== sig){
      if (c){ objGroup.remove(c.m); if (c.l) labelGroup.remove(c.l); }
      const m = model(ob);
      const r = ob.o==='house' ? 0 : ob.o==='tree' ? Math.min(8,Math.max(2,(ob.w||3.5)))*1.3 : 1.2;
      if (r){ const sh = new THREE.Mesh(shadowGeo, shadowMat); sh.scale.set(r,1,r); sh.position.y = 0.05; m.add(sh); }
      objGroup.add(m);
      const lt = ob.o==='tlight' && ob.info ? ['Traffic light', ob.info.heads>1 ? ob.info.heads+'-lamp' : '', ob.info.mount].filter(Boolean).join(' · ')
        : ob.text && ob.label && /^(Sign|Highway sign|Warning sign|Info sign)$/.test(ob.label) ? ob.text.slice(0, 32) : ob.label;
      let l = null; const F = m.userData.face; if (F){ l = new THREE.Sprite(iconMat(F.f.material)); l.userData.icon = {w: F.f.geometry.parameters.width/F.size, h: F.f.geometry.parameters.height/F.size}; labelGroup.add(l); }   // from above, a sign shows its face instead of its edge
      else if (lt && !(ob.share && !ob.share.owner)){ l = textSprite(lt, ob.o==='stop'?'#ff8a94':ob.o==='tlight'?'#ffd0d0':'#e8f3ec'); labelGroup.add(l); }
      c = {m, l, sig}; cache.set(ob.id, c);
    }
    const pe = at ? at.e : ob.e, pn = at ? at.n : ob.n, y = UP(pe,pn); c.m.position.set(pe, y, -pn); if (c.l) c.l.position.set(pe, y + Math.max(3.6, (ob.up||0) + 2), -pn);
    if (ob.o==='light' || ob.o==='tlight') lights.push(ob);
  }
  for (const [id,c] of cache) if (!live.has(id)){ objGroup.remove(c.m); if (c.l) labelGroup.remove(c.l); cache.delete(id); }
  lights.sort((a,b)=>Math.hypot(a.e-pos.e,a.n-pos.n)-Math.hypot(b.e-pos.e,b.n-pos.n));
  const U = terrain.material.uniforms.uL.value;
  for (let i=0;i<24;i++){ const L = lights[i]; if (L) U[i].set(L.e, L.n, L.o==='light'?1:0.5); else U[i].set(0,0,0); }
}

// Feed the point cloud: arr of [e, n, heightAboveGround, r, g, b] (colors 0..1)
M.addPoints = (arr) => {
  const g = pts.geometry, P = g.attributes.position.array, C = g.attributes.color.array, B = g.attributes.born.array, N = pts.userData.n, now = performance.now()/1000;
  let h = pts.userData.head;
  for (const p of arr){ const y = UP(p[0],p[1]) + p[2]; P[h*3]=p[0]; P[h*3+1]=y; P[h*3+2]=-p[1]; C[h*3]=p[3]; C[h*3+1]=p[4]; C[h*3+2]=p[5]; B[h]=now; h=(h+1)%N; }
  pts.userData.head = h;
  g.attributes.position.needsUpdate = g.attributes.color.needsUpdate = g.attributes.born.needsUpdate = true;
};
// Moving things seen right now (cars, people, bikes): shown as boxes that fade out.
const AG = {car:[1.9,1.5,4.5,0xb18cff], truck:[2.4,2.8,7,0xb18cff], bus:[2.6,3.2,11,0xb18cff], person:[0.6,1.75,0.6,0xff9a5c], bike:[0.6,1.6,1.8,0xffd23c]};
const agentGeo = {}, agentMat = {};
M.setAgents = (list) => {
  const now = performance.now();
  for (const a of list){
    const s = AG[a.kind]; if (!s) continue;
    if (!agentGeo[a.kind]){ agentGeo[a.kind] = new THREE.BoxGeometry(s[0],s[1],s[2]); agentMat[a.kind] = s[3]; }
    const g = new THREE.Group();
    const m = new THREE.Mesh(agentGeo[a.kind], new THREE.MeshBasicMaterial({color:s[3], transparent:true, opacity:0.28, depthWrite:false}));
    const e = new THREE.LineSegments(new THREE.EdgesGeometry(agentGeo[a.kind]), new THREE.LineBasicMaterial({color:s[3], transparent:true}));
    m.position.y = e.position.y = s[1]/2; g.add(m, e);
    g.position.set(a.e, UP(a.e,a.n), -a.n); g.rotation.y = -(a.hd||0); g.userData.t = now;
    agentsG.add(g);
  }
};
const LOOK = new THREE.Vector3(), iconMats = new Map(), iconMat = fm => { if (!iconMats.has(fm)) iconMats.set(fm, new THREE.SpriteMaterial({map: fm.map, transparent: true, alphaTest: 0.4, depthTest: false, fog: false})); return iconMats.get(fm); };
// A real sign is a few pixels high from 60 m away. On the map its face is shown bigger from far off, at least as big as a small
// icon, and shrinks to its true size as you get there. Place and height stay exact.
function growSigns(){
  const f = el.clientHeight/2/Math.tan(cam.fov*Math.PI/360);
  for (const c of cache.values()){ const F = c.m.userData.face; if (!F) continue; const d = cam.position.distanceTo(c.m.position), k = Math.max(1, Math.min(3.2, 34*d/(f*F.size))); if (Math.abs(k - (F.k||1)) > 0.02){ F.k = k; F.f.scale.set(k, k, 1); F.bk.scale.set(k, k, 1); } }
  // while driving, the drawing on the sign says it; names, and sign faces turned to the viewer, are for looking around
  labelGroup.visible = !M.follow || M.top; if (!labelGroup.visible) return; const down = cam.getWorldDirection(LOOK).y < -0.62;
  for (const c of cache.values()){ const I = c.l && c.l.userData.icon; if (!I) continue; c.l.visible = down; if (down){ const q = Math.min(14, 30*cam.position.distanceTo(c.l.position)/f); c.l.scale.set(I.w*q, I.h*q, 1); } }
}
function fadeAgents(now){
  for (let i=agentsG.children.length-1;i>=0;i--){
    const g = agentsG.children[i], age = (now - g.userData.t)/1000;
    if (age > 2.5){ agentsG.remove(g); g.children.forEach(c=>c.material.dispose()); continue; }
    const k = 1 - age/2.5; g.children[0].material.opacity = 0.28*k; g.children[1].material.opacity = k;
  }
}
function rebuildMedianLabels(){
  while (medGroup.children.length) medGroup.remove(medGroup.children[0]);
  for (const m of W.medians){
    const name = (m.round ? 'Circle island · ' : 'Median · ') + m.fills.map(f=>({grass:'grass',mulch:'mulch',rock:'rock',plants:'plants'}[f])).join(' + ') + (m.trees?` · ${m.trees} trees`:'');
    const s = textSprite(name, '#5fe3ee'); s.position.set(m.e, UP(m.e,m.n)+2.2, -m.n); medGroup.add(s);
  }
}

// ---- lane markings: clean ribbons along each marking's polyline; dashed ones only where the paint is ----
const LMAT = {};
function lineMat(yellow, inf){ const k = (yellow?'y':'w') + (inf?'i':'o'); if (!LMAT[k]) LMAT[k] = new THREE.MeshBasicMaterial({color: yellow ? 0xffd23c : 0xffffff, transparent: true, opacity: inf ? 0.42 : 1, depthWrite: false, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4}); return LMAT[k]; }
const CURBMAT = new THREE.MeshBasicMaterial({color: 0xaeb3ad, side: THREE.DoubleSide});   // curb: the road's concrete edge (no paint)
// Lines as drawn: the tracked points wobble a few tens of centimetres from frame to frame; real paint doesn't.
// Each stretch is smoothed along its length (Gaussian, ~3 m), which leaves real curves (30 m+ radius) alone.
const smoothCache = new WeakMap();
function smoothPts(L){
  const c = smoothCache.get(L); if (c && c.src === L.pts) return c.pts;
  const n = L.pts.length/2, out = new Float32Array(L.pts.length), s = new Float32Array(n);
  for (let i=1;i<n;i++){ const d = Math.hypot(L.pts[i*2]-L.pts[i*2-2], L.pts[i*2+1]-L.pts[i*2-1]); s[i] = s[i-1] + (d > 6 ? 1e4 : d); }   // a gap breaks the smoothing
  const SIG = 3;
  for (let i=0;i<n;i++){ let se = 0, sn = 0, sw = 0;
    for (let j=i; j>=0 && s[i]-s[j] < SIG*2.5; j--){ const w = Math.exp(-((s[i]-s[j])**2)/(2*SIG*SIG)); se += L.pts[j*2]*w; sn += L.pts[j*2+1]*w; sw += w; }
    for (let j=i+1; j<n && s[j]-s[i] < SIG*2.5; j++){ const w = Math.exp(-((s[j]-s[i])**2)/(2*SIG*SIG)); se += L.pts[j*2]*w; sn += L.pts[j*2+1]*w; sw += w; }
    out[i*2] = se/sw; out[i*2+1] = sn/sw; }
  // keep the ends where they were seen (smoothing pulls a line's ends inward)
  if (n > 1){ out[0] = L.pts[0]; out[1] = L.pts[1]; out[n*2-2] = L.pts[n*2-2]; out[n*2-1] = L.pts[n*2-1]; }
  smoothCache.set(L, {src: L.pts, pts: out}); return out;
}
// The same paint tracked twice (two passes, or a line picked up again a little off): two lines running the
// same way under 0.9 m apart. Real lane lines are 3 m+ apart and a double line is one line, so only the
// better-supported one is drawn there (a curb never hides paint, paint never hides a curb).
function shadowed(){
  const G = new Map(), B = 3, out = new Map(), P = [];
  W.lines.forEach((L, li) => { const pts = smoothPts(L), n = pts.length/2;
    for (let i=0;i<n;i++){ const a = Math.max(0, i-1), b = Math.min(n-1, i+1), de = pts[b*2]-pts[a*2], dn = pts[b*2+1]-pts[a*2+1], l = Math.hypot(de, dn) || 1;
      const p = {li, i, e: pts[i*2], n: pts[i*2+1], te: de/l, tn: dn/l}; P.push(p); const k = Math.floor(p.e/B)+','+Math.floor(p.n/B); (G.get(k) || G.set(k, []).get(k)).push(p); } });
  const score = L => (L.ev||1)*(L.inferred ? 0.3 : 1)*(L.conf ?? 1);
  for (const p of P){ const L = W.lines[p.li], cx = Math.floor(p.e/B), cy = Math.floor(p.n/B);
    for (let gx=cx-1; gx<=cx+1 && true; gx++) for (let gy=cy-1; gy<=cy+1; gy++){ for (const q of (G.get(gx+','+gy) || [])){
      if (q.li === p.li) continue; const O = W.lines[q.li]; if (!!O.curb !== !!L.curb) continue;
      if (Math.abs(p.te*q.te + p.tn*q.tn) < 0.9) continue;
      if (Math.hypot(q.e-p.e, q.n-p.n) > 0.9) continue;
      const sp = score(L), sq = score(O); if (sp > sq || (sp === sq && p.li < q.li)) continue;
      let h = out.get(L); if (!h) out.set(L, h = new Uint8Array(L.pts.length/2)); h[p.i] = 1; } } }
  return out;
}
const CURBTOP = new THREE.MeshLambertMaterial({color: 0x868d95, side: THREE.DoubleSide});   // concrete: clearly not paint
function rebuildLines(){
  while (lineGroup.children.length){ const c = lineGroup.children.pop(); c.geometry.dispose(); }
  const buf = {};
  // a ribbon `half` wide, shifted `shift` metres to the right of the line
  const add = (key, P, half, shift, lift) => {
    if (P.length < 2) return; const B = buf[key] || (buf[key] = {v:[], idx:[]}), base = B.v.length/3;
    for (let i=0;i<P.length;i++){ const a = P[Math.max(0,i-1)], b = P[Math.min(P.length-1,i+1)]; let de = b[0]-a[0], dn = b[1]-a[1]; const l = Math.hypot(de,dn)||1; de/=l; dn/=l;
      const re = dn, rn = -de, ce = P[i][0] + re*shift, cn = P[i][1] + rn*shift, y = UP(ce, cn) + 0.09 + lift;
      B.v.push(ce - re*half, y, -(cn - rn*half), ce + re*half, y, -(cn + rn*half)); }
    for (let i=0;i<P.length-1;i++){ const q = base + i*2; B.idx.push(q, q+1, q+2, q+1, q+3, q+2); }
  };
  const curbs = [], hide = shadowed();
  for (const L0 of W.lines){
    const L = {...L0, pts: smoothPts(L0)}, n = L.pts.length/2, hid = hide.get(L0);
    if (hid){ L.paint = Array.from({length: n}, (_, i) => hid[i] ? 0 : (L0.paint && L0.paint.length ? L0.paint[i] : 1)); if (L.curb && hid.every(Boolean)) continue; }
    if (L.curb){ // the curb itself: a 15 cm concrete edge, drawn whole (it is never "dashed"). Where the pavement just ends there is nothing to draw: the asphalt stops
      if (L.soft) continue;
      const P = []; for (let i=0;i<n;i++) if ((M.inferred || !(L.inf && L.inf[i])) && !(hid && hid[i])) P.push(L.pts[i*2], L.pts[i*2+1]); else if (P.length >= 4){ curbs.push(P.slice()); P.length = 0; }
      if (P.length >= 4) curbs.push(P); continue; }
    // double line: two stripes 10 cm apart; a passing zone has one of them broken (the one on the dashed side)
    const dbl = L.yellow && L.double, sides = dbl ? [[-0.125, L.double === 'dashed-left'], [0.125, L.double === 'dashed-right']] : [[0, !!L.dashed]];
    for (const [shift, broken] of sides){ let run = null;
      const flush = () => { if (run && run.p.length > 1) add((L.yellow?'y':'w') + (run.inf?'i':'o'), run.p, dbl ? 0.06 : L.yellow && !L.dashed ? 0.08 : 0.075, shift, 0); run = null; };
      for (let i=0;i<n;i++){
        const inf = !!(L.inf && L.inf[i]), paintOn = !L.paint || !L.paint.length || L.paint[i] !== 0,
          on = (dbl ? (!broken || paintOn) : paintOn) && (M.inferred || !inf), pt = [L.pts[i*2], L.pts[i*2+1]];
        if (!on){ flush(); continue; }
        if (run && run.inf !== inf){ run.p.push(pt); flush(); }
        if (!run) run = {inf, p: []};
        run.p.push(pt);
      }
      flush(); }
  }
  for (const key in buf){ const B = buf[key]; if (!B.idx.length) continue;
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(B.v, 3)); g.setIndex(B.idx);
    const m = new THREE.Mesh(g, lineMat(key[0]==='y', key[1]==='i')); m.renderOrder = 3; lineGroup.add(m); }
  // curbs: a raised edge with a face, so the road visibly stops there
  const CURB = [[-0.1,0], [-0.1,0.15], [0.1,0.15], [0.1,0]];
  for (const P of curbs){ const m = new THREE.Mesh(sweep(P, CURB), CURBTOP); m.renderOrder = 2; lineGroup.add(m); }
}
// ---- painted road markings: arrows, stop lines, crosswalks, hatched areas as clean paint; words and shields as painted decals ----
// Shapes are laid out in the marking's own frame: a = metres across (right +), b = metres along (ahead +).
function markShapes(k){
  const P = [], L = Math.max(0.6, Math.min(k.kind === 'arrow' ? 9 : 80, k.ls || 7.3)), Wd = Math.max(0.6, Math.min(40, k.ld || 1));
  const rect = (a0, b0, a1, b1) => P.push([[a0,b0],[a1,b0],[a1,b1],[a0,b1]]);
  const tri = (a, b, dir, len=1.4, half=0.5) => { const [da, db] = dir, pa = -db, pb = da;   // tip at (a,b)+dir*len
    P.push([[a + pa*half, b + pb*half], [a + da*len, b + db*len], [a - pa*half, b - pb*half]]); };
  if (k.kind === 'arrow'){
    const sub = k.sub || 'straight', b0 = -L/2, sh = 0.13, st = sub.includes('straight'), lt = sub.includes('left'), rt = sub.includes('right');
    if (st || (!lt && !rt)){ rect(-sh, b0, sh, L/2 - 1.4); tri(0, L/2 - 1.4, [0, 1]); }
    else rect(-sh, b0, sh, L/2 - 1.6);
    for (const [on, sg] of [[lt, -1], [rt, 1]]) if (on){ const bt = st ? L/2 - 2.6 : L/2 - 1.0, reach = Math.min(1.1, Math.max(0.6, Wd/2 - 0.2));
      rect(Math.min(0, sg*reach), bt - sh, Math.max(0, sg*reach), bt + sh); if (!st) rect(-sh, L/2 - 1.6, sh, bt + sh); tri(sg*reach, bt, [sg, 0], 1.0, 0.45); }
  } else if (k.kind === 'stop line'){ rect(-Wd/2, -0.3, Wd/2, 0.3); }
  else if (k.kind === 'crosswalk'){
    if (k.sub === 'two lines'){ rect(-Wd/2, -L/2, Wd/2, -L/2 + 0.3); rect(-Wd/2, L/2 - 0.3, Wd/2, L/2); }
    else for (let a = -Wd/2 + 0.3; a <= Wd/2 - 0.3; a += 1.2) rect(a - 0.3, -L/2, a + 0.3, L/2);
  } else if (k.kind === 'hatched area'){
    const sg = k.sub === 'chevron left' ? -1 : 1;
    for (let c = -Wd/2 - L; c <= Wd/2 + L; c += 1.8){ const bl = (-Wd/2 - c)*sg, bh = (Wd/2 - c)*sg, lo = Math.min(bl, bh), hi = Math.max(bl, bh);
      const b1 = Math.max(-L/2, lo), b2 = Math.min(L/2, hi); if (b2 - b1 < 0.4) continue; const a1 = c + sg*b1, a2 = c + sg*b2;
      P.push([[a1 - 0.2, b1], [a2 - 0.2, b2], [a2 + 0.2, b2], [a1 + 0.2, b1]]); }
  }
  return P;
}
const markTex = new Map();
function markDecal(k){
  const key = k.kind + '|' + (k.text||'') + '|' + (k.yellow?1:0); if (markTex.has(key)) return markTex.get(key);
  const c = document.createElement('canvas'); c.width = 256; c.height = 256; const x = c.getContext('2d');
  if (k.kind === 'shield'){
    // the painted route shield: blue body, red crown for interstates, white number
    const num = (k.text||'').match(/\d+/); x.fillStyle = '#1f3fa8'; x.beginPath(); x.moveTo(28,40); x.lineTo(228,40); x.lineTo(228,150); x.quadraticCurveTo(128,250,28,150); x.closePath(); x.fill();
    if (/Interstate/.test(k.text||'')){ x.fillStyle = '#c4202a'; x.fillRect(28,14,200,40); }
    x.strokeStyle = '#fff'; x.lineWidth = 8; x.stroke(); x.fillStyle = '#fff'; x.font = '800 110px Archivo, system-ui, sans-serif'; x.textAlign = 'center'; x.textBaseline = 'middle'; x.fillText(num ? num[0] : '', 128, 130, 190);
  } else {
    x.fillStyle = k.yellow ? '#ffd23c' : '#ffffff'; x.font = '800 200px Archivo, system-ui, sans-serif'; x.textAlign = 'center'; x.textBaseline = 'middle';
    // tall, narrow letters, as they're painted (stretched along the road)
    const words = (k.text||'').replace(/^Speed /, '').split(' ').slice(0, 2), lh = 256/Math.max(1, words.length);
    words.forEach((w, i) => { x.save(); x.translate(128, lh*(i+0.5)); x.scale(1, lh/200); x.fillText(w, 0, 6, 240); x.restore(); });
  }
  const t = new THREE.CanvasTexture(c); t.anisotropy = 4; const m = new THREE.MeshBasicMaterial({map: t, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4});
  markTex.set(key, m); return m;
}
function rebuildMarks(){
  while (markGroup.children.length){ const c = markGroup.children.pop(); c.geometry.dispose(); }
  const buf = {w: {v:[], idx:[]}, y: {v:[], idx:[]}};
  for (const k of (W.marks || [])){
    const sn = Math.sin(k.hd||0), cs = Math.cos(k.hd||0), y = UP(k.e, k.n) + 0.1;
    const to = (a, b) => [k.e + b*sn + a*cs, k.n + b*cs - a*sn];
    if (k.kind === 'word' || k.kind === 'shield' || k.kind === 'speed'){
      // a flat decal, far end of the word ahead
      const L = k.kind === 'shield' ? Math.max(3, Math.min(6, k.ls||4)) : Math.max(1.8, Math.min(5, (k.ls||2.4)*(k.text && k.text.split(' ').length > 1 ? 1 : 1))), Wd = Math.max(1.2, Math.min(3.2, k.ld||2));
      const c = [to(-Wd/2, -L/2), to(Wd/2, -L/2), to(Wd/2, L/2), to(-Wd/2, L/2)], g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(c.flatMap(([e, n]) => [e, y, -n]), 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute([0,0, 1,0, 1,1, 0,1], 2)); g.setIndex([0,1,2, 0,2,3]);
      const m = new THREE.Mesh(g, markDecal(k)); m.renderOrder = 4; markGroup.add(m); continue; }
    const B = k.yellow ? buf.y : buf.w;
    for (const poly of markShapes(k)){ const base = B.v.length/3, tris = THREE.ShapeUtils.triangulateShape(poly.map(([a,b]) => new THREE.Vector2(a, b)), []);
      for (const [a, b] of poly){ const [e, n] = to(a, b); B.v.push(e, y, -n); } for (const t of tris) B.idx.push(base + t[0], base + t[1], base + t[2]); }
  }
  for (const key of ['w', 'y']){ const B = buf[key]; if (!B.idx.length) continue;
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(B.v, 3)); g.setIndex(B.idx);
    const m = new THREE.Mesh(g, lineMat(key === 'y', false)); m.renderOrder = 4; markGroup.add(m); }
}
const SWMAT = {top: new THREE.MeshLambertMaterial({color: 0x9a9ea4}), face: new THREE.MeshLambertMaterial({color: 0x6c7076}), joint: new THREE.MeshBasicMaterial({color: 0x74787e})};
// ---- sidewalks: tan concrete slabs, raised 15 cm, with a curb face toward the road and a joint every 1.5 m ----
function rebuildSidewalks(){
  while (swGroup.children.length){ const c = swGroup.children.pop(); c.geometry.dispose(); }
  const top = [], ti = [], face = [], fi = [], jv = [], ji = [];
  const quadFace = (p, q, yp, yq) => { const f = face.length/3; face.push(p[0], yp, -p[1], q[0], yq, -q[1], p[0], yp - 0.17, -p[1], q[0], yq - 0.17, -q[1]); fi.push(f, f+2, f+1, f+1, f+2, f+3); };
  for (const w of (W.sidewalks || [])){ const n = w.pts.length/2; if (n < 2) continue; const base = top.length/3; let prev = null, sAcc = 0, nextJ = 1.5;
    for (let i=0;i<n;i++){ const a = Math.max(0, i-1), b = Math.min(n-1, i+1), de = w.pts[b*2] - w.pts[a*2], dn = w.pts[b*2+1] - w.pts[a*2+1], L = Math.hypot(de, dn) || 1;
      const pe = dn/L, pn = -de/L, hw = (w.w[i] || 1.5)/2, e = w.pts[i*2], nn = w.pts[i*2+1];
      const l = [e - pe*hw, nn - pn*hw], r = [e + pe*hw, nn + pn*hw], yl = UP(l[0], l[1]) + 0.15, yr = UP(r[0], r[1]) + 0.15;
      top.push(l[0], yl, -l[1], r[0], yr, -r[1]);
      if (i){ const k = base + i*2; ti.push(k-2, k, k-1, k-1, k, k+1);
        // curb faces: toward the road for a sidewalk seen from the car; both edges for the one you walked
        if (w.side !== 'right') quadFace(prev.r, r, prev.yr, yr);
        if (w.side !== 'left') quadFace(prev.l, l, prev.yl, yl);
        sAcc += Math.hypot(e - w.pts[(i-1)*2], nn - w.pts[(i-1)*2+1]);
        if (sAcc >= nextJ){ nextJ += 1.5; const j = jv.length/3, dd = 0.03; const ue = de/L, un = dn/L;
          jv.push(l[0] - ue*dd, yl + 0.005, -(l[1] - un*dd), r[0] - ue*dd, yr + 0.005, -(r[1] - un*dd), l[0] + ue*dd, yl + 0.005, -(l[1] + un*dd), r[0] + ue*dd, yr + 0.005, -(r[1] + un*dd));
          ji.push(j, j+2, j+1, j+1, j+2, j+3); } }
      prev = {l, r, yl, yr}; } }
  const mk = (v, idx, mat) => { if (!idx.length) return; const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(v, 3)); g.setIndex(idx); g.computeVertexNormals();
    const m = new THREE.Mesh(g, mat); m.material.side = THREE.DoubleSide; swGroup.add(m); };
  mk(top, ti, SWMAT.top); mk(face, fi, SWMAT.face); mk(jv, ji, SWMAT.joint);
}
// ---- dividers: concrete (Jersey) barriers swept along their line; raised medians as a curbed strip in their fill ----
const DVMAT = {conc: new THREE.MeshLambertMaterial({color: 0xb9bbb5, side: THREE.DoubleSide}), curb: new THREE.MeshLambertMaterial({color: 0xd6d8d2, side: THREE.DoubleSide}),
  grass: new THREE.MeshLambertMaterial({color: 0x4f9a46, side: THREE.DoubleSide}), plants: new THREE.MeshLambertMaterial({color: 0x2f7a3c, side: THREE.DoubleSide}),
  mulch: new THREE.MeshLambertMaterial({color: 0x7a5236, side: THREE.DoubleSide}), rock: new THREE.MeshLambertMaterial({color: 0x9a978f, side: THREE.DoubleSide}), sidewalk: new THREE.MeshLambertMaterial({color: 0xcdb995, side: THREE.DoubleSide})};
// Jersey barrier cross-section (across, up), 0.6 m base, 0.81 m tall
const JERSEY = [[-0.3,0], [-0.3,0.08], [-0.2,0.25], [-0.08,0.81], [0.08,0.81], [0.2,0.25], [0.3,0.08], [0.3,0]];
function sweep(pts, prof, widthAt){
  const n = pts.length/2, v = [], idx = [], P = prof.length;
  for (let i=0;i<n;i++){ const a = Math.max(0, i-1), b = Math.min(n-1, i+1), de = pts[b*2] - pts[a*2], dn = pts[b*2+1] - pts[a*2+1], L = Math.hypot(de, dn) || 1, pe = dn/L, pn = -de/L;
    const e = pts[i*2], nn = pts[i*2+1], y0 = UP(e, nn), ws = widthAt ? widthAt(i) : 1;
    for (const [x, y] of prof) v.push(e + pe*x*ws, y0 + y, -(nn + pn*x*ws)); }
  for (let i=1;i<n;i++) for (let k=0;k<P-1;k++){ const a = (i-1)*P + k, b = i*P + k; idx.push(a, b, a+1, a+1, b, b+1); }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(v, 3)); g.setIndex(idx); g.computeVertexNormals(); return g;
}
function rebuildDividers(){
  while (dvGroup.children.length){ const c = dvGroup.children.pop(); c.geometry.dispose(); }
  for (const d of (W.dividers || [])){ if (d.pts.length < 4) continue;
    if (d.kind === 'median'){
      // a curbed strip 15 cm high, filled with what grows on it; its width follows the measured width
      const prof = [[-0.5,0], [-0.5,0.15], [0.5,0.15], [0.5,0]];
      dvGroup.add(new THREE.Mesh(sweep(d.pts, prof, i => d.w[i] || 2), DVMAT[d.fill] || DVMAT.grass));
    } else dvGroup.add(new THREE.Mesh(sweep(d.pts, JERSEY), DVMAT.conc));
  }
}
// ---- intersections and roundabouts: the paved junction area with its curb corners, a ring road with its island,
// and a label (shape and what controls it). Sits just under the road photo, so painted lines show on top.
const IXMAT = {pave: new THREE.MeshBasicMaterial({color: ASPHALT, transparent: true, opacity: 1, side: THREE.DoubleSide, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1}),
  curb: new THREE.LineBasicMaterial({color: 0xcfd6d2, transparent: true, opacity: 0.8}), island: new THREE.MeshLambertMaterial({color: 0x4f7a3a})};
function rebuildIx(){
  while (ixGroup.children.length){ const c = ixGroup.children.pop(); if (!c.isSprite && c.geometry) c.geometry.dispose(); }   // label textures are cached, keep them
  for (const x of (W.ix || [])){
    const y = UP(x.e, x.n) + 0.02;
    if (x.kind === 'roundabout'){
      const ring = new THREE.Mesh(new THREE.RingGeometry(x.island, x.r + 4, 48), IXMAT.pave); ring.rotation.x = -Math.PI/2; ring.position.set(x.e, y, -x.n); ring.renderOrder = 0; ixGroup.add(ring);
      const isl = new THREE.Mesh(new THREE.CylinderGeometry(x.island, x.island + 0.2, 0.25, 40), IXMAT.island); isl.position.set(x.e, y + 0.12, -x.n); ixGroup.add(isl);
      const curb = new THREE.LineLoop(new THREE.BufferGeometry().setFromPoints(Array.from({length: 48}, (_, i) => new THREE.Vector3(x.e + Math.sin(i/48*2*Math.PI)*x.island, y + 0.26, -(x.n + Math.cos(i/48*2*Math.PI)*x.island)))), IXMAT.curb); ixGroup.add(curb);
    } else if (x.poly && x.poly.length > 2){
      const P = x.poly, tris = THREE.ShapeUtils.triangulateShape(P.map(([e, n]) => new THREE.Vector2(e, n)), []), v = [], idx = [];
      for (const [e, n] of P) v.push(e, UP(e, n) + 0.02, -n); for (const t of tris) idx.push(t[0], t[2], t[1]);
      const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(v, 3)); g.setIndex(idx);
      const m = new THREE.Mesh(g, IXMAT.pave); m.renderOrder = 0; ixGroup.add(m);
      // curb corners only (the leg mouths stay open)
      const n = P.length/x.legs.length;
      for (let k=0;k<x.legs.length;k++){ const seg = P.slice(k*n + 1, (k+1)*n).concat([P[((k+1)*n) % P.length]]);
        ixGroup.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(seg.map(([e, nn]) => new THREE.Vector3(e, UP(e, nn) + 0.15, -nn))), IXMAT.curb)); }
    }
    const names = {signalized: 'signals', 'stop-controlled': 'stop signs', uncontrolled: 'no signals', roundabout: 'roundabout'};
    const t = (x.kind === 'roundabout' ? 'Roundabout' : x.type[0].toUpperCase() + x.type.slice(1)) + ' · ' + (x.signals.length ? x.signals.length + ' signal' + (x.signals.length > 1 ? 's' : '') : names[x.kind]);
    const l = textSprite(t, '#9fe8ef'); l.position.set(x.e, y + 7, -x.n); ixGroup.add(l);
  }
}
// ---- road photo tiles: the actual pavement, warped to a top-down view (arrows, words, shields as painted) ----
const tileMesh = new Map();
function tileGeo(t){
  const N = 6, s = t.size, e0 = t.i*s, n1 = (t.j+1)*s, v = [], uv = [], idx = [];
  for (let y=0;y<=N;y++) for (let x=0;x<=N;x++){ const e = e0 + x/N*s, n = n1 - y/N*s; v.push(e, UP(e,n)+0.04, -n); uv.push(x/N, y/N); }
  for (let y=0;y<N;y++) for (let x=0;x<N;x++){ const a = y*(N+1)+x; idx.push(a, a+N+1, a+1, a+1, a+N+1, a+N+2); }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(v, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setIndex(idx); return g;
}
function updateTiles(all){
  if (W.clearTiles){ W.clearTiles = false; for (const m of tileMesh.values()){ tileGroup.remove(m); m.geometry.dispose(); m.material.map.dispose(); m.material.dispose(); } tileMesh.clear(); }
  const keys = all ? [...W.tiles.keys()] : [...(W.tileQ || [])]; if (W.tileQ) W.tileQ.clear();
  for (const key of keys){ const t = W.tiles.get(key); if (!t || !t.bm) continue;
    let m = tileMesh.get(key);
    const tex = new THREE.Texture(t.bm); tex.flipY = false; tex.minFilter = THREE.LinearMipmapLinearFilter; tex.magFilter = THREE.LinearFilter; tex.anisotropy = 4; tex.needsUpdate = true;
    if (m){ m.material.map.dispose(); m.material.map = tex; m.material.needsUpdate = true; if (all){ m.geometry.dispose(); m.geometry = tileGeo(t); } }
    else { m = new THREE.Mesh(tileGeo(t), new THREE.MeshBasicMaterial({map: tex, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2})); m.renderOrder = 1; tileGroup.add(m); tileMesh.set(key, m); }
  }
  // keep GPU memory bounded: drop tiles far from you (they stay saved and come back when you return)
  if (tileMesh.size > 160) for (const [key, m] of tileMesh){ const t = W.tiles.get(key); if (!t) continue; const d = Math.hypot((t.i+0.5)*t.size - pos.e, (t.j+0.5)*t.size - pos.n);
    if (d > 400){ tileGroup.remove(m); m.geometry.dispose(); m.material.map.dispose(); m.material.dispose(); tileMesh.delete(key); t.bm?.close?.(); W.tiles.delete(key); } }
  tileGroup.visible = M.roadPhoto;
}
M.setInferred = (on) => { M.inferred = on; W.dirty.lines = true; };
M.setRoadPhoto = (on) => { M.roadPhoto = on; if (tileGroup) tileGroup.visible = on; };

let lastT = 0, lastPaint = 0, lastObj = 0, lastLines = 0, lastRoad = 0, roadDirty = true;
const camOff = new THREE.Vector3();
function loop(t){
  requestAnimationFrame(loop);
  if (!M.visible) return;
  if (Math.hypot(pos.e-TER.cx, pos.n-TER.cn) > TER.size*0.28) W.dirty.terrain = true;
  if (W.dirty.terrain && t-lastT > 6000){ lastT=t; W.dirty.terrain=false; rebuildTerrain(); }
  else if ((W.dirty.cells || W.dirty.lanes) && t-lastPaint > 1500){ lastPaint=t; W.dirty.cells=W.dirty.lanes=false; paintGround(); }
  else if (W.dirty.objs && t-lastObj > 1000){ lastObj=t; W.dirty.objs=false; rebuildObjs(); }
  else if (W.dirty.path){ W.dirty.path=false; roadDirty = true; rebuildPath(); }
  else if (W.dirty.lines && t-lastLines > 800){ lastLines=t; W.dirty.lines=false; roadDirty = true; rebuildLines(); }
  else if (roadDirty && t-lastRoad > 2500){ lastRoad=t; roadDirty=false; rebuildRoad(); W.dirty.cells = true; }
  else if (W.dirty.marks){ W.dirty.marks=false; rebuildMarks(); }
  else if (W.dirty.ix){ W.dirty.ix=false; rebuildIx(); }
  else if (W.dirty.sidewalks){ W.dirty.sidewalks=false; rebuildSidewalks(); }
  else if (W.dirty.dividers){ W.dirty.dividers=false; rebuildDividers(); }
  else if (W.dirty.tiles){ W.dirty.tiles=false; updateTiles(false); }
  fadeAgents(t); growSigns();
  const y = UP(pos.e,pos.n);
  walker.position.set(pos.e, y, -pos.n); walker.rotation.y = -pos.hd;
  const s = 1 + 0.25*Math.sin(t/300); ring.scale.set(s,s,s); ring.material.opacity = M.mode==='walk' ? 0.35 + 0.15*Math.sin(t/300) : 0;
  const u = terrain.material.uniforms; u.uCam.value.copy(cam.position); u.uTime.value = t/1000; u.uMe.value.set(pos.e, pos.n);
  pts.material.uniforms.uTime.value = t/1000; pts.material.uniforms.uScale.value = el.clientHeight*renderer.getPixelRatio()/ (2*Math.tan(cam.fov*Math.PI/360));
  sky.position.copy(cam.position);
  const tgt = new THREE.Vector3(pos.e, y, -pos.n);
  if (M.follow){
    if (M.top){ ctl.target.lerp(tgt, 0.15); cam.position.lerp(new THREE.Vector3(pos.e, y+(M.mode==='walk'?38:80), -pos.n+0.01), 0.15); }
    else {
      // chase camera: behind and above, turning with you
      const walk = M.mode==='walk', back = walk ? 15 : 19, up = walk ? 10 : 8.5, ahead = walk ? 6 : 16;   // in the car: low enough to see down the road, with the horizon just under the top bar
      camOff.set(-Math.sin(pos.hd)*back, up, Math.cos(pos.hd)*back);
      ctl.target.lerp(tgt.clone().add(new THREE.Vector3(Math.sin(pos.hd)*ahead, 0, -Math.cos(pos.hd)*ahead)), 0.12);
      cam.position.lerp(tgt.clone().add(camOff), 0.06);
    }
  }
  ctl.update();
  renderer.render(scene, cam);
}
// Look at a spot from above (used for overviews and testing): stops following you.
M.view = (e, n, height, tilt=0.35) => { M.follow = false; ctl.target.set(e, UP(e,n), -n); cam.position.set(e, UP(e,n) + height, -n + height*tilt); ctl.update(); };
M.setTop = (on) => { M.top = on; M.follow = true; };
M.setExag = (x) => { M.exag = x; W.dirty.terrain = true; lastT = 0; };

M._groups = () => ({road: roadGroup.children.length, lines: lineGroup.children.length});
window.Map3D = M;
}

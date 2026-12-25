// Map3D: the dark HD-map view. three.js axes: x = east, y = up, z = -north.
{
const W = World;
const M = {exag: 2, follow: true, top: false, visible: false, mode: 'walk', onFree: null,
  laneDots: false,      // debug: also paint the raw lane-paint votes as dots
  inferred: true,       // show lines filled in by road common sense (drawn fainter)
  roadPhoto: false};    // the road photo mosaic (off: the map draws the road itself, clean, from the lines and curbs)
let renderer, scene, cam, ctl, el;
let squareGroup, tileGroup, terrain, groundTex, gctx, gcan, fillTex, sky, pts, agentsG, wayMesh, walker, carIcon, walkIcon, ring, objGroup, labelGroup, medGroup;
const TER = {N: 121, size: 360, step: 3, k: -1, cx: 0, cn: 0, y: null, next: null, t: 0, at: null}, TEX = {k: -1, cx: 0, cn: 0, t: -1e9, med: -1e9};
const UP = (e,n) => W.elev(e,n) * M.exag;
const pos = {e:0, n:0, hd:0};
const ASPHALT = 0x3d434b, BG = 0x15181d;

// ---- terrain shader: height-tinted green ground, contour lines, a fine grid, and the painted map layer ----
const terrainMat = () => new THREE.ShaderMaterial({
  extensions:{derivatives:true},
  uniforms:{ uTex:{value:null}, uFill:{value:null}, uFo:{value:new THREE.Vector2()}, uFs:{value:1}, uWalk:{value:0}, uL:{value:Array.from({length:24},()=>new THREE.Vector3(0,0,0))}, uOrigin:{value:new THREE.Vector2()}, uSize:{value:TER.size}, uExag:{value:2},
    uLo:{value:0}, uHi:{value:1}, uFar:{value:1}, uBack:{value:0.3}, uFog:{value:new THREE.Color(BG)}, uCam:{value:new THREE.Vector3()}, uTime:{value:0}, uMe:{value:new THREE.Vector2()} },
  vertexShader:`
    varying vec3 vW; uniform float uBack;   // the mesh is coarser than the road on it: it counts as lying a little further away, so it never cuts through the asphalt
    void main(){ vW = (modelMatrix*vec4(position,1.0)).xyz; vec4 mv = modelViewMatrix*vec4(position,1.0), p = projectionMatrix*mv, q = projectionMatrix*vec4(mv.xy, mv.z - uBack, 1.0); gl_Position = vec4(p.xy, q.z/q.w*p.w, p.w); }`,
  fragmentShader:`
    uniform sampler2D uTex, uFill; uniform vec2 uFo; uniform float uFs, uWalk; uniform vec3 uL[24]; uniform vec2 uOrigin; uniform float uSize, uExag, uLo, uHi, uTime, uFar; uniform vec3 uFog, uCam; uniform vec2 uMe;
    varying vec3 vW;
    float line(float v, float w){ float fw = fwidth(v); if (fw < 1e-5) return 0.0; float d = abs(fract(v-0.5)-0.5)/fw; return (1.0 - clamp(d/w, 0.0, 1.0))*(1.0 - smoothstep(0.2, 0.5, fw)); }   // (too fine to tell apart from up here: no lines)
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
      // grass, pavement and road beside the drawn road surface: clean shapes cut out of smooth fields (fields.js), their edges one pixel soft at every zoom
      vec2 fv = vec2((vW.x-uFo.x)/uFs + 0.5, (-vW.z-uFo.y)/uFs + 0.5);
      if (fv.x>0.002 && fv.x<0.998 && fv.y>0.002 && fv.y<0.998){ vec4 q = texture2D(uFill, fv); float p = q.g*1.4/(q.g*1.4 + q.r + 0.004), at = mix(0.72, 0.5, uWalk), ea = max(fwidth(q.a), 0.004), ep = max(fwidth(p), 0.01), er = max(fwidth(q.b), 0.01);
        vec3 g = mix(vec3(0.184,0.42,0.227), mix(vec3(0.40,0.425,0.455), vec3(0.604,0.62,0.643), uWalk), clamp((p-0.5)/ep + 0.5, 0.0, 1.0)); float rd = clamp((q.b-at)/er + 0.5, 0.0, 1.0);
        g = mix(g, vec3(0.62,0.64,0.61), uWalk*(1.0 - smoothstep(0.7, 1.5, abs(q.b-at)/er))*step(0.5, p));   // walking: the curb between sidewalk and road
        g = mix(g*(0.8 + 0.2*lit), vec3(0.239,0.263,0.294), rd);   // (the colour of the drawn road, ASPHALT, so that both are one surface)
        col = mix(col, g, mix(0.86, 1.0, rd)*clamp((q.a-0.48)/ea + 0.5, 0.0, 1.0)); }
      // painted map layer (single dots of paint, where no lines are known)
      vec2 uv = vec2((vW.x-uOrigin.x)/uSize + 0.5, (-vW.z-uOrigin.y)/uSize + 0.5);
      if (uv.x>0.0 && uv.x<1.0 && uv.y>0.0 && uv.y<1.0){ vec4 t = texture2D(uTex, uv); col = mix(col, t.rgb, t.a); }
      // warm pools of light under streetlights
      vec2 wp = vec2(vW.x, -vW.z);
      for (int i=0;i<24;i++){ if (uL[i].z <= 0.0) continue; float dl = distance(wp, uL[i].xy); col += vec3(1.0,0.78,0.45) * uL[i].z * 0.13 * exp(-dl*dl/22.0); }
      float f = smoothstep(110.0*uFar, 230.0*uFar, distance(vW, uCam));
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
  ctl.enableDamping = true; ctl.maxPolarAngle = Math.PI*0.48; ctl.minDistance = 4; ctl.maxDistance = 900;
  scene.add(new THREE.HemisphereLight(0xe8f0ff, 0x0a0d12, 0.85));
  const sun = new THREE.DirectionalLight(0xffffff, 0.65); sun.position.set(-60, 120, 40); scene.add(sun);

  // sky dome with a horizon glow and stars
  sky = new THREE.Mesh(new THREE.SphereGeometry(900, 32, 16), new THREE.ShaderMaterial({side:THREE.BackSide, depthWrite:false, depthTest:false, fog:false,
    vertexShader:`varying vec3 vP; void main(){ vP = normalize(position); gl_Position = projectionMatrix*modelViewMatrix*vec4(position,1.0); }`,
    fragmentShader:`varying vec3 vP;
      float h(vec3 p){ return fract(sin(dot(p, vec3(12.9898,78.233,45.164)))*43758.5453); }
      void main(){ float y = vP.y;
        vec3 c = mix(vec3(0.082,0.094,0.114), vec3(0.028,0.032,0.04), smoothstep(0.0, 0.45, y));
        c += vec3(0.05,0.055,0.065) * exp(-abs(y-0.02)*16.0);
        gl_FragColor = vec4(c, 1.0); }`}));
  sky.renderOrder = -10; scene.add(sky);

  // the ground beside the road (fillWork), and a layer for single dots of paint, made only when there are any (paintDots)
  fillTex = new THREE.DataTexture(new Uint8Array(FILL.n*FILL.n*4), FILL.n, FILL.n, THREE.RGBAFormat); fillTex.minFilter = fillTex.magFilter = THREE.LinearFilter; fillTex.generateMipmaps = false; fillTex.needsUpdate = true;
  groundTex = new THREE.DataTexture(new Uint8Array(4), 1, 1, THREE.RGBAFormat); groundTex.needsUpdate = true;

  const g = new THREE.PlaneGeometry(TER.size, TER.size, TER.N - 1, TER.N - 1); g.rotateX(-Math.PI/2);
  terrain = new THREE.Mesh(g, terrainMat()); terrain.material.uniforms.uTex.value = groundTex; terrain.material.uniforms.uFill.value = fillTex; scene.add(terrain);

  wayMesh = new THREE.Mesh(new THREE.BufferGeometry(), WAYMAT); wayMesh.frustumCulled = false; wayMesh.renderOrder = 9; wayMesh.visible = false; scene.add(wayMesh);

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
  squareGroup = new THREE.Group(); tileGroup = new THREE.Group(); scene.add(squareGroup, tileGroup);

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
  ctl.addEventListener('start', () => { hands = true; if (M.follow && !M.top){ M.follow = false; M.onFree && M.onFree(); } }); ctl.addEventListener('end', () => { hands = false; });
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

// ---- where the map is looking ----
// Following you it reaches 240 m. From higher up it reaches further: the fog moves out with the camera, and the road is drawn in detail as far
// as there is anything to make out.
const look = {e: 0, n: 0, d: 20, far: 1, R: 250}; let hands = false;
function aim(){
  const d = look.d = cam.position.distanceTo(ctl.target), ride = M.follow && !M.top;
  if (M.follow){ const a = M.top ? 0 : M.mode === 'walk' ? 20 : 70; look.e = pos.e + Math.sin(pos.hd)*a; look.n = pos.n + Math.cos(pos.hd)*a; } else { look.e = ctl.target.x; look.n = -ctl.target.z; }
  look.far = ride ? 1 : Math.max(1, d/90); look.R = ride ? 250 : d > 600 ? 0 : 200 + 1.7*d;
  scene.fog.near = 110*look.far; scene.fog.far = 240*look.far;
  const near = Math.max(0.1, d/250), far = Math.max(2000, d*6); if (Math.abs(near - cam.near) > cam.near*0.2 || Math.abs(far - cam.far) > cam.far*0.2){ cam.near = near; cam.far = far; cam.updateProjectionMatrix(); }
}

// ---- the ground: a mesh round the place you look at, worked out a little per picture and swapped in when it is whole ----
function terrainWork(t, until){
  const N = TER.N, k = Math.max(0, Math.ceil(Math.log2(look.far*0.8)));
  if (!TER.next){
    if (k !== TER.k || Math.hypot(look.e - TER.cx, look.n - TER.cn) > TER.size*0.13 || (W.dirty.terrain && t - TER.t > 1500)){
      W.dirty.terrain = false; W.prepElevation(); const step = 3*2**k; TER.next = {k, step, cx: Math.round(look.e/step)*step, cn: Math.round(look.n/step)*step, y: new Float32Array(N*N), x0: 0, z0: 0, w: N, n: N*N, i: 0};
      if (!M.follow && k < 4 && W.origin){ const q = W.toLatLon(look.e, look.n); W.ensureDEM(q.lat, q.lon); } }
    // the way just driven takes the place of the guess ahead: the ground round you is brought in line with it
    else if (M.follow && TER.k === 0 && t - TER.t > 1000 && Math.hypot(pos.e - TER.at[0], pos.n - TER.at[1]) > 5){ const c = (e, a) => Math.max(0, Math.min(N - 1, Math.round((e - a)/3 + (N-1)/2))), x0 = c(pos.e - 75, TER.cx), x1 = c(pos.e + 75, TER.cx), z0 = c(-pos.n - 75, -TER.cn), z1 = c(-pos.n + 75, -TER.cn);
      TER.next = {k, step: 3, cx: TER.cx, cn: TER.cn, y: TER.y.slice(), x0, z0, w: x1 - x0 + 1, n: (x1 - x0 + 1)*(z1 - z0 + 1), i: 0}; }
    else return false; }
  const q = TER.next, half = (N-1)/2*q.step;
  do { for (let m=0; m<60 && q.i<q.n; m++, q.i++){ const ix = q.x0 + q.i%q.w, iz = q.z0 + ((q.i/q.w)|0); q.y[iz*N + ix] = q.k > 3 ? 0 : W.bed(q.cx - half + ix*q.step, q.cn + half - iz*q.step, M.exag); } } while (q.i < q.n && performance.now() < until);
  if (q.i < q.n) return true;
  const p = terrain.geometry.attributes.position, A = p.array, u = terrain.material.uniforms; let lo = Infinity, hi = -Infinity;
  for (let i=0;i<N*N;i++){ const h = q.y[i]; if (h < lo) lo = h; if (h > hi) hi = h; A[i*3] = (i%N)*q.step - half; A[i*3+1] = h; A[i*3+2] = ((i/N)|0)*q.step - half; }
  p.needsUpdate = true; terrain.position.set(q.cx, 0, -q.cn); const g = terrain.geometry; if (!g.boundingSphere) g.boundingSphere = new THREE.Sphere(); g.boundingSphere.center.set(0, (lo + hi)/2, 0); g.boundingSphere.radius = half*1.5 + (hi - lo)/2;
  u.uExag.value = M.exag; u.uLo.value = lo; u.uHi.value = hi; u.uBack.value = 0.3*4**q.k; terrain.visible = q.k < 4;   // (from very high up only the way itself is shown)
  Object.assign(TER, {k: q.k, step: q.step, size: half*2, cx: q.cx, cn: q.cn, y: q.y, next: null, t, at: [pos.e, pos.n]}); W.dirty.objs = true; if (M.roadPhoto) updateTiles(true); return false;
}

// Grass, sidewalks and other pavement beside the road, and road where no road surface is drawn: the ground votes blurred into smooth shapes (fields.js), a small step
// per picture. A texel is 1 m by car, half a metre on foot; further out it grows with the view.
const FILL = {n: 360, k: -1, e: 0, no: 0, size: 0, t: -1e9, med: -1e9, job: null, walk: false};
function fillWork(t, until){
  const u = terrain.material.uniforms, walk = M.mode === 'walk' && TER.k === 0;
  if (!FILL.job){
    const size = walk ? 180 : TER.size, off = Math.hypot(look.e - FILL.e, look.n - FILL.no), moved = FILL.k !== TER.k || FILL.walk !== walk || off > size*0.13;
    if (TER.k > 2){ if (FILL.k !== TER.k){ FILL.k = TER.k; u.uFs.value = 1e-3; } return false; }
    if (!moved && !(W.dirty.cells && t - FILL.t > (walk ? 1500 : 3000))) return false;
    const m = size/FILL.n, e = Math.round(look.e/m)*m, no = Math.round(look.n/m)*m; W.dirty.cells = false;
    FILL.next = {k: TER.k, e, no, size, walk, t}; FILL.job = FIELDS.job(W.cells, W.CELL, e - size/2, no - size/2, m, FILL.n, {band: walk ? 25 : 12, soft: walk ? 0.8 : 2, discs: W.findCulDeSacs()}); return true; }
  let q; do q = FILL.job.next(); while (!q.done && performance.now() < until);
  if (!q.done) return true;
  fillTex.image.data.set(q.value); fillTex.needsUpdate = true; Object.assign(FILL, FILL.next, {job: null}); u.uFo.value.set(FILL.e, FILL.no); u.uFs.value = FILL.size; u.uWalk.value = FILL.walk ? 1 : 0;
  if (FILL.k === 0 && t - FILL.med > 6000){ FILL.med = t; const h = FILL.size/2; W.findMedians([FILL.e - h, FILL.no - h, FILL.e + h, FILL.no + h]); rebuildMedianLabels(); }
  return true;
}
// Paint seen as single dots, where it makes no lines (on foot): a layer of its own, made when the first ones appear
function paintDots(t){
  TEX.k = TER.k; TEX.cx = TER.cx; TEX.cn = TER.cn; TEX.t = t; W.dirty.lanes = false; const u = terrain.material.uniforms, size = TER.size;
  if (TER.k > 2 || !W.lanes.size || W.lines.length && !M.laneDots){ if (u.uTex.value !== groundTex){ u.uTex.value.dispose(); u.uTex.value = groundTex; gcan = gctx = null; } return; }
  if (!gcan){ gcan = document.createElement('canvas'); gcan.width = gcan.height = 1440; gctx = gcan.getContext('2d'); const q = u.uTex.value = new THREE.CanvasTexture(gcan); q.minFilter = THREE.LinearMipmapLinearFilter; q.anisotropy = 4; }
  const px = gcan.width, k = px/size, x0 = TER.cx - size/2, n1 = TER.cn + size/2, ls = W.LANE*k; gctx.clearRect(0, 0, px, px);
  for (const [key, v] of W.lanes){ const g = W.laneType(v); if (!g) continue; const c = key.indexOf(','), x = (+key.slice(0, c)*W.LANE - x0)*k, y = (n1 - (+key.slice(c+1)+1)*W.LANE)*k; if (x < -2 || y < -2 || x > px || y > px) continue; gctx.fillStyle = g === 'yellow' ? '#ffd23c' : '#ffffff'; gctx.fillRect(x-0.2, y-0.2, ls+0.4, ls+0.4); }
  u.uOrigin.value.set(TEX.cx, TEX.cn); u.uSize.value = size; u.uTex.value.needsUpdate = true;
}

// ---- the map in squares ----
// The road, its lines, curbs, markings, walks and dividers are drawn in squares of 125 m. Only squares near the place you look at hold a
// drawing, and a square is drawn again only when something in it changed: the map stays as quick after an hour on the road as after a minute.
const CH = 125, BK = 20, BW = CH/BK, squares = new Map(), sqKey = (a, b) => (a + 30000)*60001 + b + 30000, sqHas = (a, b) => squares.get(sqKey(a, b)), sqAt = (e, n) => square(Math.floor(e/CH), Math.floor(n/CH)), mix = (h, x) => (Math.imul(h, 31) + (x|0))|0;
function square(a, b){ const k = sqKey(a, b); let c = squares.get(k); if (!c) squares.set(k, c = {k, a, b, x: a*CH, y: b*CH, spans: new Set(), sum: 0, smp: new Map(), walk: [], items: {}, m: {}, g: null, d: 0}); return c; }
// a stretch of a polyline in each square it goes through: f(square, first point, last point); the piece from the last point to the next one belongs to it as well
function bySquare(pts, f){ const n = pts.length/2; let i0 = 0, a = 0, b = 0; for (let i=0;i<=n;i++){ const x = i < n ? Math.floor(pts[i*2]/CH) : NaN, y = i < n ? Math.floor(pts[i*2+1]/CH) : NaN; if (x !== a || y !== b || !i){ if (i) f(square(a, b), i0, i - 1); i0 = i; a = x; b = y; } } }
// which lines run through which square. sum: a number for what is in it, the same again only when nothing changed
const spanOf = new Map(); let lineNo = 0;
function syncLines(){
  const now = new Set(W.lines); for (const [L, S] of spanOf) if (!now.has(L)){ for (const s of S){ s.c.spans.delete(s); s.c.sum = (s.c.sum - s.sum)|0; } spanOf.delete(L); }
  for (const L of W.lines){ if (spanOf.has(L)) continue; const S = [], p = L.pts, A = L.paint && L.paint.length ? L.paint : null, I = L.inf && L.inf.length ? L.inf : null, o = lineNo++, kind = (L.yellow ? 1 : 0) + (L.dashed ? 2 : 0) + (L.dot ? 512 : 0) + (L.curb ? 4 : 0) + (L.soft ? 8 : 0) + (L.guide ? 16 : 0) + (L.double ? 32*({'dashed-left': 2, 'dashed-right': 3}[L.double] || 1) : 0);
    bySquare(p, (c, i0, i1) => { let h = kind + 7; for (let i=i0;i<=i1;i++) h = mix(h, Math.round(p[i*2]*50)*3 + Math.round(p[i*2+1]*50)*5 + (A ? A[i] : 1) + 2*(I ? I[i] : 0)); const s = {L, c, i0, i1, o, sum: h}; S.push(s); c.spans.add(s); c.sum = (c.sum + h)|0; }); spanOf.set(L, S); }
}
// Lines as drawn: the tracked points wobble a few tens of centimetres from frame to frame; real paint doesn't.
// Each stretch is smoothed along its length (Gaussian, ~3 m), which leaves real curves (30 m+ radius) alone.
const smoothCache = new WeakMap();
function smoothPts(L){
  const c = smoothCache.get(L); if (c && c.src === L.pts) return c.pts;
  const n = L.pts.length/2, out = new Float64Array(L.pts.length), s = new Float64Array(n);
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
// how far along its line every point lies (m); a gap counts as nothing
function along(L){ const P = smoothPts(L), c = smoothCache.get(L); if (!c.cum){ const n = P.length/2, A = c.cum = new Float64Array(n); for (let i=1;i<n;i++){ const d = Math.hypot(P[i*2]-P[i*2-2], P[i*2+1]-P[i*2-1]); A[i] = A[i-1] + (d > 12 ? 0 : d); } } return c.cum; }
// the points of a square's lines by where they lie (6 m), each with its direction: [e, n, along e, along n, curb, line, point, order, is it an end]
function near(c){ if (c.near && c.nearSum === c.sum) return c.near; const G = c.near = []; c.nearSum = c.sum;
  for (const s of c.spans){ if (s.L.guide) continue; const P = smoothPts(s.L), n = P.length/2; for (let i=s.i0;i<=s.i1;i++){ const a = Math.max(0, i-1), b = Math.min(n-1, i+1), de = P[b*2]-P[a*2], dn = P[b*2+1]-P[a*2+1], l = Math.hypot(de, dn); if (!l) continue; const e = P[i*2], nn = P[i*2+1];
    const k = Math.max(0, Math.min(BK-1, Math.floor((e - c.x)/BW)))*BK + Math.max(0, Math.min(BK-1, Math.floor((nn - c.y)/BW))); (G[k] || (G[k] = [])).push([e, nn, de/l, dn/l, s.L.curb ? 1 : 0, s.L, i, s.o, i === 0 || i === n-1]); } }
  return G; }
const bucket = (gx, gy) => { const a = Math.floor(gx/BK), b = Math.floor(gy/BK), c = sqHas(a, b); return c && c.spans.size ? near(c)[(gx - a*BK)*BK + gy - b*BK] : undefined; };

// The driven way: a point every 2 m in runs (a gap starts a new one). GPS wanders a little from fix to fix, the road doesn't: the centre line is
// averaged over ~16 m (less at the ends and where the road really turns), so the pavement's edges come out clean.
const runs = [], TAIL = 1e6; let pathOf = null, pathRev = -1, pathN = 0, run = null, lastP = null;
function reg(r, i, p){ const c = sqAt(p[0], p[1]), was = r.at.get(i); if (was === c) return; if (was) was.smp.get(r).delete(i); let S = c.smp.get(r); if (!S) c.smp.set(r, S = new Set()); S.add(i); r.at.set(i, c); }
function syncPath(){
  const P = W.path; if (P !== pathOf || W.pathRev !== pathRev || P.length < pathN){ for (const c of squares.values()){ c.smp.clear(); c.walk.length = 0; } runs.length = 0; run = null; pathOf = P; pathRev = W.pathRev; pathN = 0; way.n = way.v = 0; way.box = null; wayMesh.geometry.setDrawRange(0, 0); }
  const grew = new Map();
  for (let i=pathN;i<P.length;i++){ const q = P[i]; if (q[4]){ run = null; sqAt(q[0], q[1]).walk.push(i); continue; }   // walked, not driven: no road under it
    if (run && W.gap(P[i-1], q)) run = null; const go = p => { if (!grew.has(run)) grew.set(run, run.raw.length); run.raw.push(lastP = p); };
    if (!run){ runs.push(run = {raw: [], S: [], head: [], tail: [], ends: [0, 0], at: new Map(), wide: new Map(), ver: 0}); go([q[0], q[1]]); continue; }
    for (let d; (d = Math.hypot(q[0]-lastP[0], q[1]-lastP[1])) >= 2;) go([lastP[0] + (q[0]-lastP[0])*2/d, lastP[1] + (q[1]-lastP[1])*2/d]); }
  pathN = P.length;
  for (const [r, n0] of grew){ const raw = r.raw, N = raw.length; r.ver++; for (let i=Math.max(0, n0-7);i<N;i++){ const p = raw[i], R = Math.min(6, i, N-1-i); let q = [p[0], p[1]];
      if (R >= 1){ let e = 0, n = 0, w = 0; for (let j=-R;j<=R;j++){ const k = Math.exp(-j*j/18); e += raw[i+j][0]*k; n += raw[i+j][1]*k; w += k; } e /= w; n /= w; const d = Math.hypot(e-p[0], n-p[1]), m = d > 1.2 ? 1.2/d : 1; q = [p[0] + (e-p[0])*m, p[1] + (n-p[1])*m]; }
      r.S[i] = q; reg(r, i, q); } }
}
const roundSum = (e, n, m) => { let h = 3; for (let a=Math.floor((e-m)/CH);a<=Math.floor((e+m)/CH);a++) for (let b=Math.floor((n-m)/CH);b<=Math.floor((n+m)/CH);b++){ const c = sqHas(a, b); h = mix(h, c ? c.sum : 0); } return h; };
// The lines are seen well ahead of the car: the pavement runs on under them, as far as they go
function onward(p, a){ let te = p[0]-a[0], tn = p[1]-a[1]; const l = Math.hypot(te, tn); if (!(l > 0.5)) return []; te /= l; tn /= l; const more = []; let miss = 0;
  for (let i=0;i<45 && miss<3;i++){ const q = [p[0] + te*2, p[1] + tn*2], cx = Math.floor(q[0]/BW), cy = Math.floor(q[1]/BW); let se = 0, sn = 0;
    for (let gx=cx-3; gx<=cx+3; gx++) for (let gy=cy-3; gy<=cy+3; gy++){ const A = bucket(gx, gy); if (A) for (const [e, nn, le, ln] of A){ const dx = e-q[0], dy = nn-q[1], c = le*te + ln*tn; if (Math.abs(dx*te + dy*tn) > 2 || Math.abs(dx*tn - dy*te) > 14 || Math.abs(c) < 0.93) continue; const g = c < 0 ? -1 : 1; se += le*g; sn += ln*g; } }
    const w = Math.hypot(se, sn); if (w > 0.5){ te = se/w; tn = sn/w; miss = 0; } else miss++; more.push(q); p = q; }
  more.length = Math.max(0, more.length - miss); return more; }
function syncEnds(){ for (const r of runs){ const N = r.S.length; if (N < 2) continue; for (const back of [0, 1]){ const p = back ? r.S[0] : r.S[N-1]; if (Math.hypot(p[0] - look.e, p[1] - look.n) > look.R + 250) continue;
    const sum = mix(roundSum(p[0], p[1], 105), Math.round(p[0]*50) + Math.round(p[1]*50)*3); if (r.ends[back] === sum) continue; r.ends[back] = sum; const L = onward(p, back ? r.S[Math.min(N-1, 3)] : r.S[Math.max(0, N-4)]), key = back ? 'head' : 'tail', code = i => back ? -1 - i : TAIL + i;
    for (let i=0;i<r[key].length;i++){ const c = r.at.get(code(i)); if (c) c.smp.get(r).delete(code(i)); r.at.delete(code(i)); } r[key] = L; r.ver++; L.forEach((q, i) => reg(r, code(i), q)); } } }

// ---- the road surface: asphalt drawn from what was mapped, not painted cell by cell ----
// Every 2 m along the drive, the road runs from the outermost line or curb on the left to the one on the right
// (only lines running the same way as the road count, so a cross street doesn't widen it). Past a painted edge
// line there's a strip of shoulder; at a curb the asphalt stops at the curb. With no line on a side, the scene
// AI's road cells say how far the pavement goes. The edges are smoothed so the road reads as one clean ribbon.
const ROADMAT = new THREE.MeshBasicMaterial({color: ASPHALT, side: THREE.DoubleSide, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1});   // (it never hides the paint on it; the ground right under it hides what lies behind a hill)
const EDGEMAT = new THREE.LineBasicMaterial({color: 0x56606b, transparent: true, opacity: 0.8});
// how far the pavement reaches to the left and right of one point of the way, kept until the lines there change
function reach(r, q, e0, n0, te, tn, t){
  const sum = roundSum(e0, n0, 17), w = r.wide.get(q); if (w && w.sum === sum && w.e === e0 && w.n === n0 && w.te === te && (!w.cells || t - w.t < 3000 || Math.hypot(e0 - pos.e, n0 - pos.n) > 150)) return w;
  const re = tn, rn = -te, cx = Math.floor(e0/BW), cy = Math.floor(n0/BW); let lo = 0, hi = 0, loC = 0, hiC = 0;
  for (let gx=cx-3; gx<=cx+3; gx++) for (let gy=cy-3; gy<=cy+3; gy++){ const A = bucket(gx, gy); if (!A) continue;
    for (const [e, nn, le, ln, curb] of A){ const dx = e-e0, dy = nn-n0; if (Math.abs(dx*te + dy*tn) > 4 || Math.abs(le*te + ln*tn) < 0.8) continue;   // (a cross street's line)
      const off = dx*re + dy*rn; if (Math.abs(off) > 16) continue; if (off < lo){ lo = off; loC = curb; } if (off > hi){ hi = off; hiC = curb; } } }
  // no line on a side: follow the road cells outward
  const far = sg => { let d = 1; for (; d <= 12; d += 0.5){ const v = W.roadAt(e0 + re*d*sg, n0 + rn*d*sg); if (v == null || v < 0.5) break; } return Math.max(1.8, d - 0.5); }, cells = !(lo < -0.5) || !(hi > 0.5);
  const o = {sum, e: e0, n: n0, te, t, cells, l: lo < -0.5 ? -lo + (loC ? 0 : 0.35) : far(-1), r: hi > 0.5 ? hi + (hiC ? 0 : 0.35) : far(1)}; r.wide.set(q, o); return o;
}
// smooth: median over 18 m (drops lines that come and go), an average over 22 m, and roads widen or narrow
// gently (at most 0.25 m every 2 m: a turn bay opening up, not a jagged edge)
function evened(X){ const N = X.length, M = X.map((_, i) => { const w = []; for (let j=i-4;j<=i+4;j++) if (j>=0 && j<N) w.push(X[j]); w.sort((a,b)=>a-b); return w[w.length>>1]; }), A = M.map((_, i) => { let s = 0, c = 0; for (let j=i-5;j<=i+5;j++) if (j>=0 && j<N){ s += M[j]; c++; } return s/c; });
  for (let i=1;i<N;i++) A[i] = Math.min(A[i], A[i-1] + 0.25); for (let i=N-2;i>=0;i--) A[i] = Math.min(A[i], A[i+1] + 0.25); return A; }
// The pavement in one square: strips of [left e, left n, right e, right n]. The way is looked at 140 m beyond the square too: that far the
// evening-out of the edges reaches, so neighbouring squares meet exactly.
const BEYOND = 70, spot = (r, q) => q < 0 ? r.head[-1-q] : q < r.S.length ? r.S[q] : r.tail[q - r.S.length];
function strips(c, t){ const out = []; let sum = 5;
  for (const [r, set] of c.smp){ if (!set.size || r.S.length < 2) continue; const N = r.S.length, lo = -r.head.length, hi = N + r.tail.length - 1, Q = [...set].map(i => i >= TAIL ? N + i - TAIL : i).sort((a, b) => a - b);
    for (let x=0;x<Q.length;){ let y = x; while (y + 1 < Q.length && Q[y+1] === Q[y] + 1) y++; const q0 = Math.max(lo, Q[x] - 1), q1 = Q[y], a = Math.max(lo, q0 - BEYOND), b = Math.min(hi, q1 + BEYOND), Lw = [], Rw = [], T = []; x = y + 1;
      for (let q=a;q<=b;q++){ const p = spot(r, q), A = spot(r, Math.max(lo, q-2)), B = spot(r, Math.min(hi, q+2)), de = B[0]-A[0], dn = B[1]-A[1], l = Math.hypot(de, dn) || 1, w = reach(r, q, p[0], p[1], de/l, dn/l, t); Lw.push(w.l); Rw.push(w.r); T.push([p[0], p[1], dn/l, -de/l]); }
      const Ls = evened(Lw), Rs = evened(Rw), S = []; for (let i=q0-a;i<=q1-a;i++){ const [e, n, re, rn] = T[i], v = [e - re*Ls[i], n - rn*Ls[i], e + re*Rs[i], n + rn*Rs[i]]; S.push(v); for (const z of v) sum = mix(sum, Math.round(z*50)); } if (S.length > 1) out.push(S); } }
  return {S: out, sum}; }
function drawRoad(c, S){ const v = [], idx = [], ev = [];
  for (const s of S) s.forEach(([le, ln, re, rn], i) => { const k = v.length, yl = UP(le, ln) + 0.03, yr = UP(re, rn) + 0.03; v.push(le, yl, -ln, re, yr, -rn); if (!i) return; const q = k/3 - 2, o = k - 6; idx.push(q, q+2, q+1, q+1, q+2, q+3); ev.push(v[o], v[o+1] + 0.02, v[o+2], le, yl + 0.02, -ln, v[o+3], v[o+4] + 0.02, v[o+5], re, yr + 0.02, -rn); });
  put(c, 'road', v, idx, ROADMAT, 1); put(c, 'road', ev, null, EDGEMAT, 1); }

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
  if (ownPhoto(ob)){ const wide = /^(guide|business)$/.test(ob.cat||''), w = Math.max(0.3, Math.min(wide ? 9 : 1.6, ob.w || (wide ? 3 : 0.75))); return [w, Math.min(wide ? 6 : 1.8, w/ob.asp)]; }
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
  const key = id + (ob.flip && ob.lib === id ? '~' : ''); let q = libTex.get(key); if (!q){ libTex.set(key, q = {m: null, bad: 0}); new THREE.TextureLoader().load(SIGNLIB.file(id), t => { if (key !== id){ t.wrapS = THREE.RepeatWrapping; t.repeat.x = -1; t.offset.x = 1; } t.minFilter = THREE.LinearMipmapLinearFilter; t.anisotropy = 4; const m = new THREE.MeshBasicMaterial({map: t, transparent: true, alphaTest: 0.5}); m.userData.size = SIGNLIB.size(id); q.m = m; W.dirty.objs = true; }, undefined, () => { q.bad++; if (q.bad < 3) setTimeout(() => libTex.delete(key), 8000); }); }
  return q.m; }
// A sign that is in no catalogue wears its own photo, cut to its outline (with an amber rim: it is not known what it is).
// Only a street or guide sign whose words were read without doubt is lettered instead.
const ownPhoto = ob => ob.o === 'sign' && !!ob.img && ob.asp > 0.2 && ob.asp < 6 && !libOf(ob) && !(/^(guide|street name)$/.test(ob.cat||'') && ob.textConf >= 88 && (ob.lines||[]).length);
const photoNo = ob => Math.round(Math.log2(Math.max(16, ob.imgSize||16))*2);   // a new face only when the picture has become clearly sharper
function photoFace(ob){
  const c = ob.cat||'', shape = c === 'warning' && ob.asp > 0.75 && ob.asp < 1.35 ? 'diamond' : ob.shape && !/diamond|wide|shield/.test(ob.shape) ? ob.shape : 'rect', key = 'photo|' + ob.id + '|' + photoNo(ob) + '|' + shape; if (faceCache.has(key)) return faceCache.get(key);
  const size = signSize(ob), cv = document.createElement('canvas'), x = cv.getContext('2d', {willReadFrequently: true}), a = size[0]/size[1]; cv.width = Math.round(a >= 1 ? 192 : 192*a); cv.height = Math.round(a >= 1 ? 192/a : 192);
  const fill = () => { shapePath(x, shape, cv.width, cv.height, 1); x.fillStyle = c === 'guide' ? '#1f7a43' : c === 'warning' ? '#ffd23c' : c === 'info' ? '#2f5bd8' : '#e9e9e4'; x.fill(); }; fill();
  const t = new THREE.CanvasTexture(cv), m = new THREE.MeshBasicMaterial({map: t, transparent: true, alphaTest: 0.5}), im = new Image(); t.minFilter = THREE.LinearFilter; m.userData.size = size; faceCache.set(key, m);
  im.onload = () => { const W = im.naturalWidth, H = im.naturalHeight, big = Math.max(W, H)/1.5, w = Math.max(4, W - big/2), h = Math.max(4, H - big/2);   // V.snap leaves a quarter of the longer side around the sign
    x.globalCompositeOperation = 'source-atop'; x.drawImage(im, (W-w)/2, (H-h)/2, w, h, 0, 0, cv.width, cv.height);
    // as bright as a sign in daylight
    const D = x.getImageData(0, 0, cv.width, cv.height), d = D.data, n = new Uint32Array(256); let all = 0; for (let i=0;i<d.length;i+=16) if (d[i+3] > 200){ n[Math.max(d[i], d[i+1], d[i+2])]++; all++; }
    const at = q => { let s = 0, v = 0; while (v < 255 && (s += n[v]) < all*q) v++; return v; }, lo = Math.min(60, at(0.02)), hi = Math.max(lo + 40, at(0.97)), k = Math.min(3, 245/(hi - lo)); for (let i=0;i<d.length;i+=4) for (let j=0;j<3;j++) d[i+j] = Math.min(255, (d[i+j] - lo)*k); x.putImageData(D, 0, 0);
    if (c !== 'business'){ shapePath(x, shape, cv.width, cv.height, 3); x.strokeStyle = '#ffab1f'; x.lineWidth = 5; x.stroke(); } x.globalCompositeOperation = 'source-over'; t.needsUpdate = true; World.dirty.objs = true; };
  im.src = ob.img; return m;
}
function faceMat(ob){
  const lib = libFace(ob); if (lib) return lib; if (ownPhoto(ob)) return photoFace(ob);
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
    case 'pole': { const h=Math.max(2,Math.min(12,ob.h||7)); g.add(cyl(0.1,h,MAT.pole)); break; }
    case 'light': { const h=Math.max(5,Math.min(12,ob.h||8)); g.add(cyl(0.1,h,MAT.pole)); const arm=box(1.4,0.08,0.08,MAT.pole,h); arm.position.x=0.6; g.add(arm); const l=box(0.6,0.15,0.3,MAT.cap,h-0.1); l.position.x=1.2; g.add(l); break; }
    case 'sign': { const c=ob.cat, biz = c==='business', big = c==='guide' && ob.shape !== 'shield' || biz;
      // size and mounting height as measured; the face carries the words that were read off it, in the sign's real outline
      const [sw, sh] = signSize(ob);
      const at = ob.att, up = at ? at.armY - 0.12 - sh/2 : biz ? Math.max(4, Math.min(12, ob.up || 6)) : Math.max(big ? 4.5 : 2, Math.min(big ? 7.5 : 4, ob.up || (big ? 5.5 : 2.4)));
      if (at){ g.add(box(0.03, 0.14, 0.03, MAT.pole, at.armY - 0.07)); }   // hung from the mast arm: two short clamps, no post
      else g.add(cyl(big ? 0.12 : 0.04, up - sh/2, MAT.pole));
      if (big && !at){ const p2 = cyl(0.12, up - sh/2, MAT.pole); p2.position.x = sw*0.35; g.add(p2); g.children[0].position.x = -sw*0.35; }
      if (c==='warning' && !ob.text && !libOf(ob) && !ownPhoto(ob)){ const p=box(0.7,0.7,0.04,MAT.warn,up); p.rotation.z=Math.PI/4; g.add(p); }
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
// The pictures of signs and names that are no longer near are let go (each is a third of a megabyte, twice)
function trim(){
  if (faceCache.size + libTex.size < 90 && labelCache.size < 160) return; const used = new Set(), S = [...medGroup.children]; for (const c of squares.values()) if (c.m.ix) S.push(...c.m.ix.list); for (const c of cache.values()){ const F = c.m.userData.face; if (F) used.add(F.f.material); if (c.l) S.push(c.l); } for (const m of S) if (m.isSprite) used.add(m.material);
  const free = m => { for (const M of [backMats, iconMats]){ const q = M.get(m); if (q){ q.dispose(); M.delete(m); } } if (m.map) m.map.dispose(); m.dispose(); };
  for (const [k, m] of faceCache) if (!used.has(m)){ free(m); faceCache.delete(k); } for (const [k, q] of libTex) if (q.m && !used.has(q.m)){ free(q.m); libTex.delete(k); } for (const [k, q] of labelCache) if (!used.has(q.material)){ free(q.material); labelCache.delete(k); }
}
// a sign or light is taken away: its shapes too (they belong to it alone, but for the shadow; the paint is shared)
const takeOff = c => { objGroup.remove(c.m); if (c.l) labelGroup.remove(c.l); c.m.traverse(o => { if (o.geometry && o.geometry !== shadowGeo) o.geometry.dispose(); }); };
function rebuildObjs(){
  const live = new Set(), lights = [], far = M.follow && !M.top ? 300 : Math.min(900, 200 + 1.3*look.d), all = W.real().filter(o => Math.abs(o.e - look.e) < far && Math.abs(o.n - look.n) < far), att = armAttach(all); shareArms(all);
  for (const ob of all){
    if (ob.o === 'house') continue;                 // the map is about the road
    live.add(ob.id);
    const at = att.get(ob.id); ob.att = at || null;
    const sig = [ob.share ? 'sh'+ob.share.arm.toFixed(1)+(ob.share.owner?'o':'') : '', at ? 'arm'+at.light+':'+at.e.toFixed(1)+','+at.n.toFixed(1) : '', ob.o, Math.round(ob.w||0), Math.round(ob.h||0), ob.cat||'', ob.label||'', ob.text||'', Math.round(ob.up||0), ob.mutcd||'', ob.shape||'', libOf(ob) ? libOf(ob) + (ob.flip ? '~' : '') + (libFace(ob) ? '!' : '') : ownPhoto(ob) ? 'photo' + photoNo(ob) + ':' + signSize(ob).map(v => v.toFixed(1)).join('x') : '', ob.info ? [ob.info.heads, ob.info.orient, ob.info.mount].join() : '', (ob.hd||0).toFixed(1), M.exag].join('|');
    let c = cache.get(ob.id);
    if (!c || c.sig !== sig){
      if (c) takeOff(c);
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
  for (const [id,c] of cache) if (!live.has(id)){ takeOff(c); cache.delete(id); }
  trim(); lights.sort((a,b)=>Math.hypot(a.e-look.e,a.n-look.n)-Math.hypot(b.e-look.e,b.n-look.n));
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
const agentGeo = {}, agentEdge = {};
M.setAgents = (list) => { if (!M.visible) return;   // (they fade away while the map is drawn; a whole drive of them would pile up)
  const now = performance.now();
  for (const a of list){
    const s = AG[a.kind]; if (!s) continue;
    if (!agentGeo[a.kind]){ agentGeo[a.kind] = new THREE.BoxGeometry(s[0],s[1],s[2]); agentEdge[a.kind] = new THREE.EdgesGeometry(agentGeo[a.kind]); }
    const g = new THREE.Group();
    const m = new THREE.Mesh(agentGeo[a.kind], new THREE.MeshBasicMaterial({color:s[3], transparent:true, opacity:0.28, depthWrite:false}));
    const e = new THREE.LineSegments(agentEdge[a.kind], new THREE.LineBasicMaterial({color:s[3], transparent:true}));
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
const CURBTOP = new THREE.MeshLambertMaterial({color: 0x868d95, side: THREE.DoubleSide});   // concrete: clearly not paint
// one drawing of a square: points in map metres, moved to the square's own corner so they stay exact far from where the map began
function put(c, layer, v, idx, mat, order, norm){ if (!(idx ? idx.length : v.length)) return null; const A = new Float32Array(v.length); for (let i=0;i<v.length;i+=3){ A[i] = v[i] - c.x; A[i+1] = v[i+1]; A[i+2] = v[i+2] + c.y; }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(A, 3)); if (norm) g.setAttribute('normal', new THREE.Float32BufferAttribute(norm, 3)); if (idx) g.setIndex(idx);
  const m = idx ? new THREE.Mesh(g, mat) : new THREE.LineSegments(g, mat); m.renderOrder = order; c.g.add(m); c.m[layer].list.push(m); return m; }
// The same paint tracked twice (two passes, or a line picked up again a little off): two lines running the
// same way under 0.9 m apart. Real lane lines are 3 m+ apart and a double line is one line, so only the
// better-supported one is drawn there (a curb never hides paint, paint never hides a curb; where one piece of a line ends and the next begins, neither hides the other).
const score = L => (L.ev||1)*(L.inferred ? 0.3 : 1)*(L.conf ?? 1);
function shadowed(L, o, e, n, te, tn){ const x1 = Math.floor((e+0.9)/BW), y1 = Math.floor((n+0.9)/BW), sp = score(L);
  for (let gx=Math.floor((e-0.9)/BW);gx<=x1;gx++) for (let gy=Math.floor((n-0.9)/BW);gy<=y1;gy++){ const A = bucket(gx, gy); if (A) for (const q of A){ if (q[5] === L || q[8] || q[4] !== (L.curb ? 1 : 0) || Math.abs(te*q[2] + tn*q[3]) < 0.9 || Math.hypot(q[0]-e, q[1]-n) > 0.9) continue; const sq = score(q[5]); if (sq > sp || (sq === sp && q[7] < o)) return true; } }
  return false; }
function drawLines(c){
  const buf = {}, curb = {v: [], i: [], n: []};
  for (const s of c.spans){ const L = s.L, P = smoothPts(L), n = P.length/2, i1 = Math.min(n-1, s.i1 + 1), m = i1 - s.i0 + 1; if (m < 2 || (L.curb && L.soft)) continue;   // (where the pavement just ends there is nothing to draw: the asphalt stops)
    const at = [], A = L.paint && L.paint.length ? L.paint : null, I = L.inf && L.inf.length ? L.inf : null;   // each point: place, the way to its right, painted, inferred
    for (let i=s.i0;i<=i1;i++){ const a = Math.max(0, i-1), b = Math.min(n-1, i+1), de = P[b*2]-P[a*2], dn = P[b*2+1]-P[a*2+1], l = Math.hypot(de, dn) || 1, e = P[i*2], nn = P[i*2+1], hid = !L.guide && shadowed(L, s.o, e, nn, de/l, dn/l); at.push([e, nn, dn/l, -de/l, !hid && (!A || A[i] !== 0), !!(I && I[i]), hid, i ? Math.hypot(e - P[i*2-2], nn - P[i*2-1]) > 12 : false]); }
    if (L.curb){ // the curb itself: a 20 cm concrete edge, drawn whole (it is never "dashed")
      let was = -1; for (const [e, nn, re, rn, , inf, hid, gap] of at){ if (hid || (inf && !M.inferred)){ was = -1; continue; } const y = UP(e, nn), k = curb.v.length/3; for (const [x0, y0, x1, y1, nx, ny] of [[-0.1, 0, -0.1, 0.15, -1, 0], [-0.1, 0.15, 0.1, 0.15, 0, 1], [0.1, 0.15, 0.1, 0, 1, 0]]){ curb.v.push(e + re*x0, y + y0, -(nn + rn*x0), e + re*x1, y + y1, -(nn + rn*x1)); for (let q=0;q<2;q++) curb.n.push(re*nx, ny, -rn*nx); }
        if (was >= 0 && !gap) for (let q=0;q<3;q++){ const a = was + q*2, b = k + q*2; curb.i.push(a, a+1, b, a+1, b+1, b); } was = k; } continue; }
    // a dotted line (a lane that ends or leaves): 3 ft strokes, 9 ft apart, all along it
    if (L.dot){ const D = along(L); for (let k=1;k<at.length;k++){ const a = at[k-1], b = at[k], c0 = D[s.i0 + k - 1], c1 = D[s.i0 + k], inf = a[5] || b[5]; if (a[6] || b[6] || b[7] || c1 - c0 < 0.01 || inf && !M.inferred) continue; const B = buf[(L.yellow ? 'y' : 'w') + (inf ? 'i' : 'o')] || (buf[(L.yellow ? 'y' : 'w') + (inf ? 'i' : 'o')] = {v: [], i: []});
        for (let q=Math.floor(c0/3.66)*3.66;q<c1;q+=3.66){ const u0 = Math.max(c0, q), u1 = Math.min(c1, q + 0.92); if (u1 - u0 < 0.02) continue; const o = B.v.length/3; for (const u of [u0, u1]){ const t = (u - c0)/(c1 - c0), ce = a[0] + (b[0]-a[0])*t, cn = a[1] + (b[1]-a[1])*t, re = a[2]*0.1, rn = a[3]*0.1, y = UP(ce, cn) + 0.09; B.v.push(ce - re, y, -(cn - rn), ce + re, y, -(cn + rn)); } B.i.push(o, o+1, o+2, o+1, o+3, o+2); } } continue; }
    // double line: two stripes 10 cm apart; a passing zone has one of them broken (the one on the dashed side)
    const dbl = L.yellow && L.double, half = dbl ? 0.06 : L.yellow && !L.dashed ? 0.08 : 0.075; for (const [shift, broken] of dbl ? [[-0.125, L.double === 'dashed-left'], [0.125, L.double === 'dashed-right']] : [[0, !!L.dashed]]){
      let was = -1, wasKey = null; for (const [e, nn, re, rn, painted, inf, hid, gap] of at){ const on = (dbl ? !hid && (!broken || painted) : painted) && (M.inferred || !inf); if (!on){ was = -1; continue; } const key = (L.yellow ? 'y' : 'w') + (inf ? 'i' : 'o'), ce = e + re*shift, cn = nn + rn*shift, y = UP(ce, cn) + 0.09, point = B => { const k = B.v.length/3; B.v.push(ce - re*half, y, -(cn - rn*half), ce + re*half, y, -(cn + rn*half)); return k; };
        if (was >= 0 && !gap){ const B = buf[wasKey], k = point(B); B.i.push(was, was+1, k, was+1, k+1, k); was = k; if (key === wasKey) continue; }
        wasKey = key; was = point(buf[key] || (buf[key] = {v: [], i: []})); } } }
  for (const k in buf) put(c, 'lines', buf[k].v, buf[k].i, lineMat(k[0] === 'y', k[1] === 'i'), 3);
  put(c, 'lines', curb.v, curb.i, CURBTOP, 2, curb.n);
}
// where you walked: a pale trail (a drive already shows as the road itself)
const WALKMAT = new THREE.MeshBasicMaterial({color: 0xffffff, transparent: true, opacity: 0.28, depthWrite: false, side: THREE.DoubleSide});
function drawWalk(c){ const P = W.path, v = [], idx = []; const point = i => { const a = P[Math.max(0, i-1)], b = P[Math.min(P.length-1, i+1)]; let de = b[0]-a[0], dn = b[1]-a[1]; const l = Math.hypot(de, dn) || 1, re = dn/l*0.14, rn = -de/l*0.14, y = UP(P[i][0], P[i][1]) + 0.12; v.push(P[i][0]-re, y, -(P[i][1]-rn), P[i][0]+re, y, -(P[i][1]+rn)); return v.length/3 - 2; };
  for (const i of c.walk){ const a = P[i-1]; if (!a || !a[4] || Math.hypot(P[i][0]-a[0], P[i][1]-a[1]) > 25) continue; const q = point(i-1); point(i); idx.push(q, q+1, q+2, q+1, q+3, q+2); } put(c, 'walk', v, idx, WALKMAT, 1); }
// ---- painted road markings: arrows, stop lines, crosswalks, hatched areas as clean paint; words and shields as painted decals ----
// Shapes are laid out in the marking's own frame: a = metres across (right +), b = metres along (ahead +).
function markShapes(k){
  const P = [], L = Math.max(0.6, Math.min(k.kind === 'arrow' ? 9 : 80, k.ls || 7.3)), Wd = Math.max(0.6, Math.min(40, k.ld || 1));
  const rect = (a0, b0, a1, b1) => P.push([[a0,b0],[a1,b0],[a1,b1],[a0,b1]]);
  if (k.kind === 'arrow'){ P.push(...Marks.shape(k.sub || 'straight', L, Wd));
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
function drawMarks(c, list){
  const buf = {w: {v:[], idx:[]}, y: {v:[], idx:[]}};
  for (const k of list){
    const sn = Math.sin(k.hd||0), cs = Math.cos(k.hd||0), y = UP(k.e, k.n) + 0.1, to = (a, b) => [k.e + b*sn + a*cs, k.n + b*cs - a*sn];
    if (k.kind === 'word' || k.kind === 'shield' || k.kind === 'speed'){
      // a flat decal, far end of the word ahead
      const L = k.kind === 'shield' ? Math.max(3, Math.min(6, k.ls||4)) : Math.max(1.8, Math.min(5, k.ls||2.4)), Wd = Math.max(1.2, Math.min(3.2, k.ld||2)), m = put(c, 'marks', [to(-Wd/2, -L/2), to(Wd/2, -L/2), to(Wd/2, L/2), to(-Wd/2, L/2)].flatMap(([e, n]) => [e, y, -n]), [0,1,2, 0,2,3], markDecal(k), 4);
      m.geometry.setAttribute('uv', new THREE.Float32BufferAttribute([0,0, 1,0, 1,1, 0,1], 2)); continue; }
    const B = k.yellow ? buf.y : buf.w;
    for (const poly of markShapes(k)){ const base = B.v.length/3, tris = THREE.ShapeUtils.triangulateShape(poly.map(([a,b]) => new THREE.Vector2(a, b)), []);
      for (const [a, b] of poly){ const [e, n] = to(a, b); B.v.push(e, y, -n); } for (const t of tris) B.idx.push(base + t[0], base + t[1], base + t[2]); }
  }
  for (const key of ['w', 'y']) put(c, 'marks', buf[key].v, buf[key].idx, lineMat(key === 'y', false), 4);
}
const SWMAT = {top: new THREE.MeshLambertMaterial({color: 0x9a9ea4, side: THREE.DoubleSide}), face: new THREE.MeshLambertMaterial({color: 0x6c7076, side: THREE.DoubleSide}), joint: new THREE.MeshBasicMaterial({color: 0x74787e, side: THREE.DoubleSide})};
// ---- sidewalks: tan concrete slabs, raised 15 cm, with a curb face toward the road and a joint every 1.5 m ----
function drawWalks(c, list){
  const top = [], ti = [], face = [], fi = [], jv = [], ji = [];
  const quadFace = (p, q, yp, yq) => { const f = face.length/3; face.push(p[0], yp, -p[1], q[0], yq, -q[1], p[0], yp - 0.17, -p[1], q[0], yq - 0.17, -q[1]); fi.push(f, f+2, f+1, f+1, f+2, f+3); };
  for (const w of list){ const n = w.pts.length/2; if (n < 2) continue; const base = top.length/3; let prev = null, sAcc = 0, nextJ = 1.5;
    for (let i=0;i<n;i++){ const a = Math.max(0, i-1), b = Math.min(n-1, i+1), de = w.pts[b*2] - w.pts[a*2], dn = w.pts[b*2+1] - w.pts[a*2+1], L = Math.hypot(de, dn) || 1;
      const pe = dn/L, pn = -de/L, hw = (w.w[i] || 1.5)/2, e = w.pts[i*2], nn = w.pts[i*2+1];
      const l = [e - pe*hw, nn - pn*hw], r = [e + pe*hw, nn + pn*hw], yl = UP(l[0], l[1]) + 0.165, yr = UP(r[0], r[1]) + 0.165;   /* a centimetre above the top of a curb, so that the two never flicker */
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
  for (const [v, idx, mat] of [[top, ti, SWMAT.top], [face, fi, SWMAT.face], [jv, ji, SWMAT.joint]]){ const m = put(c, 'walks', v, idx, mat, 0); if (m) m.geometry.computeVertexNormals(); }
}
// ---- dividers: concrete (Jersey) barriers swept along their line; raised medians as a curbed strip in their fill ----
const DVMAT = {steel: new THREE.MeshLambertMaterial({color: 0xaab1b6, side: THREE.DoubleSide}), conc: new THREE.MeshLambertMaterial({color: 0xb9bbb5, side: THREE.DoubleSide}), curb: new THREE.MeshLambertMaterial({color: 0xd6d8d2, side: THREE.DoubleSide}),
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
  return [v, idx];
}
// a steel guardrail: a beam folded like a flat W on posts every 1.9 m
const BEAM = [[-0.05,0.42], [0.04,0.47], [0.04,0.52], [-0.03,0.58], [0.04,0.64], [0.04,0.69], [-0.05,0.74]];
function posts(pts, h, v, idx){ let left = 0.5; for (let i=2;i<pts.length;i+=2){ const a = pts[i-2], b = pts[i-1], de = pts[i] - a, dn = pts[i+1] - b, L = Math.hypot(de, dn); if (L < 0.01) continue; const te = de/L, tn = dn/L; for (;left<L;left+=1.9){ const e = a + te*left, n = b + tn*left, y = UP(e, n), k = v.length/3;
    for (const [p, q] of [[-0.07,-0.06], [0.07,-0.06], [0.07,0.06], [-0.07,0.06]]){ const x = e + te*p + tn*q, z = n + tn*p - te*q; v.push(x, y, -z, x, y + h, -z); } for (let s=0;s<4;s++){ const m = k + s*2, o = k + (s + 1)%4*2; idx.push(m, o, m + 1, m + 1, o, o + 1); } idx.push(k + 1, k + 3, k + 5, k + 1, k + 5, k + 7); } left -= L; } }
const barrier = d => { const h = d.h || 0.81; if (d.kind === 'guardrail'){ const [v, idx] = sweep(d.pts, BEAM.map(([x, y]) => [x, y*h/0.76])); posts(d.pts, h*0.95, v, idx); return [v, idx]; } return sweep(d.pts, d.kind === 'wall' ? [[-0.15,0], [-0.15,h], [0.15,h], [0.15,0]] : JERSEY.map(([x, y]) => [x, y*h/0.81])); };
function drawDividers(c, list){
  for (const d of list){ if (d.pts.length < 4) continue; const med = d.kind === 'median';
    // a median: a curbed strip 15 cm high, filled with what grows on it; its width follows the measured width
    const m = put(c, 'dividers', ...(med ? sweep(d.pts, [[-0.5,0], [-0.5,0.15], [0.5,0.15], [0.5,0]], i => d.w[i] || 2) : barrier(d)), med ? DVMAT[d.fill] || DVMAT.grass : d.kind === 'guardrail' ? DVMAT.steel : DVMAT.conc, 0); if (m) m.geometry.computeVertexNormals(); }
}
// ---- intersections and roundabouts: the paved junction area with its curb corners, a ring road with its island,
// and a label (shape and what controls it). Sits just under the road photo, so painted lines show on top.
const IXMAT = {pave: new THREE.MeshBasicMaterial({color: ASPHALT, transparent: true, opacity: 1, side: THREE.DoubleSide, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1}),
  curb: new THREE.LineBasicMaterial({color: 0xcfd6d2, transparent: true, opacity: 0.8}), island: new THREE.MeshLambertMaterial({color: 0x4f7a3a})};
function drawIx(c, list){
  const add = m => { squareGroup.add(m); c.m.ix.list.push(m); };
  for (const x of list){
    const y = UP(x.e, x.n) + 0.02;
    if (x.kind === 'roundabout'){
      const ring = new THREE.Mesh(new THREE.RingGeometry(x.island, x.r + 4, 48), IXMAT.pave); ring.rotation.x = -Math.PI/2; ring.position.set(x.e, y, -x.n); ring.renderOrder = 0; add(ring);
      const isl = new THREE.Mesh(new THREE.CylinderGeometry(x.island, x.island + 0.2, 0.25, 40), IXMAT.island); isl.position.set(x.e, y + 0.12, -x.n); add(isl);
      const curb = new THREE.LineLoop(new THREE.BufferGeometry().setFromPoints(Array.from({length: 48}, (_, i) => new THREE.Vector3(x.e + Math.sin(i/48*2*Math.PI)*x.island, y + 0.26, -(x.n + Math.cos(i/48*2*Math.PI)*x.island)))), IXMAT.curb); add(curb);
    } else if (x.poly && x.poly.length > 2){
      const P = x.poly, tris = THREE.ShapeUtils.triangulateShape(P.map(([e, n]) => new THREE.Vector2(e, n)), []), v = [], idx = [];
      for (const [e, n] of P) v.push(e, UP(e, n) + 0.02, -n); for (const t of tris) idx.push(t[0], t[2], t[1]);
      const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(v, 3)); g.setIndex(idx);
      const m = new THREE.Mesh(g, IXMAT.pave); m.renderOrder = 0; add(m);
      // curb corners only (the leg mouths stay open)
      const n = P.length/x.legs.length;
      for (let k=0;k<x.legs.length;k++){ const seg = P.slice(k*n + 1, (k+1)*n).concat([P[((k+1)*n) % P.length]]);
        add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(seg.map(([e, nn]) => new THREE.Vector3(e, UP(e, nn) + 0.15, -nn))), IXMAT.curb)); }
    }
    const names = {signalized: 'signals', 'stop-controlled': 'stop signs', uncontrolled: 'no signals', roundabout: 'roundabout'};
    const t = (x.kind === 'roundabout' ? 'Roundabout' : x.type[0].toUpperCase() + x.type.slice(1)) + ' · ' + (x.signals.length ? x.signals.length + ' signal' + (x.signals.length > 1 ? 's' : '') : names[x.kind]);
    const l = textSprite(t, '#9fe8ef'); l.position.set(x.e, y + 7, -x.n); add(l);
  }
}

// ---- which square needs drawing ----
// The markings, junctions, sidewalks and dividers by square (long ones cut where they cross from one into the next)
function deal(layer, list, cut){ const now = new Map(), give = (c, x) => { let A = now.get(c); if (!A) now.set(c, A = []); A.push(x); };
  for (const x of list || []){ if (!cut){ give(sqAt(x.e, x.n), x); continue; } const n = x.pts.length/2; bySquare(x.pts, (c, i0, i1) => { const b = Math.min(n - 1, i1 + 1); if (b > i0) give(c, {...x, pts: x.pts.slice(i0*2, b*2 + 2), w: (x.w || []).slice(i0, b + 1)}); }); }
  for (const c of squares.values()){ const A = now.get(c); if (!A){ if (c.items[layer]) c.items[layer] = {list: [], sum: 0}; continue; } let h = 11; const s = JSON.stringify(A); for (let i=0;i<s.length;i++) h = mix(h, s.charCodeAt(i)); c.items[layer] = {list: A, sum: h}; } }
const wipe = (c, layer) => { const q = c.m[layer]; if (q) for (const m of q.list){ m.parent.remove(m); if (!m.isSprite) m.geometry.dispose(); } };   // (the pictures of labels are shared and stay)
function drop(c){ for (const k in c.m) wipe(c, k); c.m = {}; if (c.g) squareGroup.remove(c.g); c.g = null; c.near = null; for (const [r, set] of c.smp) for (const i of set) r.wide.delete(i >= TAIL ? r.S.length + i - TAIL : i); }
// Bring one square up to date; true when there is still something left to do
function tend(c, t, until){
  if (!c.g){ c.g = new THREE.Group(); c.g.position.set(c.x, 0, -c.y); squareGroup.add(c.g); }
  const base = mix(mix(W.hSum(c.x, c.y, c.x + CH, c.y + CH), M.inferred ? 1 : 0), M.exag*100), late = () => performance.now() > until;
  const layer = (name, sum, gap, draw) => { const q = c.m[name], sig = mix(sum, base); if (q ? q.sig === sig || t - q.t < gap : !sum) return; wipe(c, name); c.m[name] = {sig, t, list: []}; draw(); };   // gap: at most this often (what changes is the end of the way, where you are)
  layer('lines', c.sum, 650, () => drawLines(c)); if (late()) return true;
  if (c.smp.size){ let pre = roundSum(c.x + CH/2, c.y + CH/2, CH/2 + BEYOND*2); for (const [r, set] of c.smp){ let lo = 1e9, hi = -1e9; for (const i of set){ const q = i >= TAIL ? r.S.length + i - TAIL : i; if (q < lo) lo = q; if (q > hi) hi = q; } if (lo < BEYOND + 9 || hi > r.S.length - BEYOND - 9) pre = mix(pre, r.ver); }
    const here = Math.hypot(c.x + CH/2 - pos.e, c.y + CH/2 - pos.n) < 200; if (here) pre = mix(pre, Math.floor(t/4000)); pre = mix(pre, base);   // (near you the road squares still fill in)
    const q = c.m.road; if (!q || (q.pre !== pre && t - q.t > 1800)){ const {S, sum} = strips(c, t), sig = mix(sum, base); if (!q || q.sig !== sig){ const first = !q; wipe(c, 'road'); c.m.road = {sig, list: []}; drawRoad(c, S); if (first) W.dirty.cells = true; } c.m.road.pre = pre; c.m.road.t = t; if (late()) return true; } }
  else if (c.m.road){ wipe(c, 'road'); delete c.m.road; }
  layer('walk', c.walk.length, 900, () => drawWalk(c));
  for (const [name, draw] of [['marks', drawMarks], ['ix', drawIx], ['walks', drawWalks], ['dividers', drawDividers]]){ const I = c.items[name]; if (!I && !c.m[name]) continue; layer(name, I ? I.sum : 0, 900, () => draw(c, I.list)); if (late()) return true; }
  return false;
}
let plan = [], planI = 0, planT = 0, syncT = 0;
function squareWork(t, until){
  if ((W.dirty.lines || W.dirty.path) && t - syncT > 600){ syncT = t; planT = 0; W.dirty.lines = W.dirty.path = false; syncLines(); syncPath(); if (look.R) syncEnds(); }
  if (W.dirty.marks){ W.dirty.marks = false; deal('marks', W.marks); } if (W.dirty.ix){ W.dirty.ix = false; deal('ix', W.ix); } if (W.dirty.sidewalks){ W.dirty.sidewalks = false; deal('walks', W.sidewalks, true); } if (W.dirty.dividers){ W.dirty.dividers = false; deal('dividers', W.dividers, true); }
  if (planI >= plan.length && t - planT > 250){ planT = t; planI = 0; plan = []; if (look.R) syncEnds();
    for (const c of squares.values()){ c.d = Math.hypot(Math.max(0, c.x - look.e, look.e - c.x - CH), Math.max(0, c.y - look.n, look.n - c.y - CH)); if (look.R && c.d <= look.R) plan.push(c); else if (c.g && (!look.R || c.d > look.R*1.2 + 60)) drop(c); else if (c.near && c.d > look.R + 300) c.near = null; } plan.sort((a, b) => a.d - b.d); }
  while (planI < plan.length && performance.now() < until) if (!tend(plan[planI], t, until)) planI++;
}
const waiting = () => plan.slice(planI).some(c => !c.g || (c.sum && !c.m.lines) || (c.smp.size && !c.m.road));

// ---- the whole way, for looking at a drive from high up: a pale line that never gets thinner than a few pixels ----
const WAYMAT = new THREE.ShaderMaterial({transparent: true, depthTest: false, depthWrite: false, side: THREE.DoubleSide, uniforms: {uPx: {value: 0.001}, uA: {value: 0}},
  vertexShader: `attribute vec3 way; uniform float uPx; void main(){ vec4 mv = modelViewMatrix*vec4(position, 1.0); float w = max(1.6, uPx*-mv.z); gl_Position = projectionMatrix*modelViewMatrix*vec4(position + vec3(way.y, 0.0, way.x)*way.z*w, 1.0); }`,
  fragmentShader: `uniform float uA; void main(){ gl_FragColor = vec4(0.93, 0.95, 0.97, uA); }`});
const way = {n: 0, v: 0, i: 0, cap: 0, P: null, D: null, last: null, box: null};
function extendWay(){ const P = W.path; if (way.n === P.length) return; if (!way.n){ way.v = way.i = 0; way.last = null; way.box = [1e9, 1e9, -1e9, -1e9]; }
  for (let i=way.n;i<P.length;i++){ const [e, n] = P[i], q = way.last, d = q ? Math.hypot(e - q[0], n - q[1]) : 1e9; if (d < 8) continue; const B = way.box; B[0] = Math.min(B[0], e); B[1] = Math.min(B[1], n); B[2] = Math.max(B[2], e); B[3] = Math.max(B[3], n);
    if (way.v + 2 > way.cap){ const cap = way.cap = Math.max(1024, way.cap*2), g = new THREE.BufferGeometry(), grow = (A, k) => { const N = new Float32Array(cap*k); if (A) N.set(A); return N; }; way.P = grow(way.P, 3); way.D = grow(way.D, 3); const I = new Uint32Array(cap*3); if (way.I) I.set(way.I); way.I = I; g.setAttribute('position', new THREE.BufferAttribute(way.P, 3)); g.setAttribute('way', new THREE.BufferAttribute(way.D, 3)); g.setIndex(new THREE.BufferAttribute(I, 1)); wayMesh.geometry.dispose(); wayMesh.geometry = g; }
    const joined = q && d < 60, te = joined ? (e - q[0])/d : 0, tn = joined ? (n - q[1])/d : 1, y = UP(e, n) + 1; for (const sd of [-1, 1]){ const k = way.v*3; way.P[k] = e; way.P[k+1] = y; way.P[k+2] = -n; way.D[k] = te; way.D[k+1] = tn; way.D[k+2] = sd; way.v++; }
    if (joined){ const b = way.v - 4; if (!q[2]) for (const k of [b, b+1]){ way.D[k*3] = te; way.D[k*3+1] = tn; } for (const k of [b, b+1, b+2, b+1, b+3, b+2]) way.I[way.i++] = k; } way.last = [e, n, joined]; }
  way.n = P.length; const g = wayMesh.geometry; if (g.attributes.position){ g.attributes.position.needsUpdate = g.attributes.way.needsUpdate = g.index.needsUpdate = true; g.setDrawRange(0, way.i); } const B = way.box; ctl.maxDistance = Math.max(900, 1.8*Math.max(B[2] - B[0], B[3] - B[1])); }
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
M.setInferred = (on) => { M.inferred = on; };
M.setRoadPhoto = (on) => { M.roadPhoto = on; if (tileGroup) tileGroup.visible = on; };

let lastObj = 0, objAt = null, wayT = 0;
const camOff = new THREE.Vector3();
function loop(t){
  requestAnimationFrame(loop);
  if (!M.visible) return;
  // Drawing work: a few milliseconds for each picture, the nearest things first; the rest waits for the next picture
  const t0 = performance.now(); aim(); const bare = TER.k < 0 || waiting(), until = t0 + (bare ? 11 : 4);
  terrainWork(t, t0 + (bare ? 5 : 2.5));
  if (TER.k >= 0 && (TEX.k !== TER.k || TEX.cx !== TER.cx || TEX.cn !== TER.cn || W.dirty.lanes && t - TEX.t > (M.mode === 'walk' ? 1500 : 3000))) paintDots(t);
  else if (!(TER.k >= 0 && fillWork(t, t0 + (bare ? 6 : 3))) || bare){ squareWork(t, until);
    if ((W.dirty.objs && t - lastObj > 1000) || !objAt || Math.hypot(look.e - objAt[0], look.n - objAt[1]) > 40 || Math.abs(look.d - objAt[2]) > 0.3*objAt[2] + 10){ lastObj = t; objAt = [look.e, look.n, look.d]; W.dirty.objs = false; rebuildObjs(); }
    else if (W.dirty.tiles){ W.dirty.tiles = false; if (M.roadPhoto) updateTiles(false); } }
  const high = Math.max(0, Math.min(1, (look.d - 160)/200))*(M.follow && !M.top ? 0 : 1); wayMesh.visible = high > 0; if (high){ if (t - wayT > 1000){ wayT = t; extendWay(); } WAYMAT.uniforms.uA.value = 0.9*high; WAYMAT.uniforms.uPx.value = 2.4*Math.tan(cam.fov*Math.PI/360)/el.clientHeight; }
  fadeAgents(t); growSigns();
  const y = UP(pos.e,pos.n);
  walker.position.set(pos.e, y, -pos.n); walker.rotation.y = -pos.hd;
  const s = 1 + 0.25*Math.sin(t/300); ring.scale.set(s,s,s); ring.material.opacity = M.mode==='walk' ? 0.35 + 0.15*Math.sin(t/300) : 0;
  const u = terrain.material.uniforms; u.uCam.value.copy(cam.position); u.uFar.value = look.far; u.uTime.value = t/1000; u.uMe.value.set(pos.e, pos.n);
  pts.material.uniforms.uTime.value = t/1000; pts.material.uniforms.uScale.value = el.clientHeight*renderer.getPixelRatio()/ (2*Math.tan(cam.fov*Math.PI/360));
  sky.position.copy(cam.position);
  const tgt = new THREE.Vector3(pos.e, y, -pos.n);
  if (M.follow){
    if (M.top){ if (hands) M.topH = Math.max(15, look.d); ctl.target.lerp(tgt, 0.15); cam.position.lerp(new THREE.Vector3(pos.e, y+(M.topH || (M.mode==='walk'?38:80)), -pos.n+0.01), hands ? 1 : 0.15); }   // (pinching moves the camera up and down)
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
M.setTop = (on) => { M.top = on; M.topH = 0; M.follow = true; };
// the whole drive at once, from above
M.fit = () => { syncPath(); extendWay(); const B = way.box; if (!B || !(B[2] >= B[0])) return false; const e = (B[0] + B[2])/2, n = (B[1] + B[3])/2, f = 2*Math.tan(cam.fov*Math.PI/360), h = Math.max(120, (B[3] - B[1] + 60)/f*1.65, (B[2] - B[0] + 60)/f/cam.aspect*1.4);   /* (the bars cover part of the screen) */ ctl.maxDistance = Math.max(ctl.maxDistance, h*1.3); M.top = false; M.view(e, n, h, 0.02); return true; };
M.setExag = (x) => { M.exag = x; W.dirty.terrain = W.dirty.objs = true; TER.t = -1e9; way.n = 0; };

M.state = () => { let drawn = 0; for (const c of squares.values()) if (c.g) drawn++; return {squares: squares.size, drawn, todo: Math.max(0, plan.length - planI), waiting: waiting() || !!TER.next, meshes: squareGroup.children.reduce((a, g) => a + (g.children.length || 1), 0), objs: cache.size, calls: renderer.info.render.calls, tris: renderer.info.render.triangles, geos: renderer.info.memory.geometries, tex: renderer.info.memory.textures}; };
window.Map3D = M;
}

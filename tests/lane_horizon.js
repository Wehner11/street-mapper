// Horizon, aim and camera height from the lane model's two lines: draws a lane through the app's own V.project math,
// marks it on 160x80 cells as the model would, and asks for the tilt, aim and height back.
//   node tests/lane_horizon.js
const CALIB = require('../calib.js'); let fail = 0;
const cam = {vw:1080, vh:1920, f:1478}, D = Math.PI/180;
function project(fwd, right, p){ const cy = Math.cos(p.yaw), sy = Math.sin(p.yaw), f = fwd*cy - right*sy, r = right*cy + fwd*sy;
  const c = Math.cos(p.pitch), s = Math.sin(p.pitch), z = f*c + p.h*s, y0 = (-f*s + p.h*c)/z, x0 = r/z; if (z < 0.2) return null;
  const cr = Math.cos(-p.roll), sr = Math.sin(-p.roll); return {u: cam.vw/2 + (x0*cr - y0*sr)*cam.f, v: cam.vh/2 + (x0*sr + y0*cr)*cam.f}; }
function maps(p, crop, off, junk){ const M = new Uint8Array(3*12800);
  [-1.75, 1.75].forEach((r, k) => { for (let f=5; f<60; f*=1.004){ const q = project(f, r + off, p); if (!q) continue;
    const x = Math.floor((q.u-crop.x)/crop.w*160), y = Math.floor((q.v-crop.y)/crop.h*80); if (x>=0&&y>=0&&x<160&&y<80) M[k*12800+y*160+x] = 220; } });
  for (let i=0;i<junk;i++) M[(i%2)*12800 + (70+i%9)*160 + (i*37)%160] = 240; return M; }
for (const [pitch, yaw, roll, h, off, junk] of [[8,0,0,1.25,0,0],[8,10,0,1.25,0.3,0],[14,-6,4,1.2,-0.4,4],[-6,3,-3,1.5,0,4],[2,0,0,2.4,0.2,0]]){
  const p = {pitch:pitch*D, yaw:yaw*D, roll:roll*D, h}, hv = cam.vh/2 - Math.tan(p.pitch)*cam.f, H = cam.vw*9/16;
  const crop = {x:0, y:Math.max(0, Math.min(cam.vh-H, hv - H*0.3)), w:cam.vw, h:H}, r = CALIB.fromLane(maps(p, crop, off, junk), crop, cam);
  if (!r){ console.log('FAIL nothing found', pitch, yaw, roll); fail++; continue; }
  const a = CALIB.aim(r.u, r.v, p.roll, cam), hh = r.h*Math.cos(a.pitch), good = Math.abs(a.pitch/D-pitch) < 0.7 && Math.abs(a.yaw/D-yaw) < 0.7 && Math.abs(hh-h) < 0.12*h;
  if (!good) fail++; console.log(good ? 'ok  ' : 'FAIL', `tilt ${(a.pitch/D).toFixed(1)} (${pitch})  aim ${(a.yaw/D).toFixed(1)} (${yaw})  height ${hh.toFixed(2)} (${h})  lean ${roll}`); }
if (CALIB.fromLane(new Uint8Array(3*12800), {x:0,y:0,w:1080,h:608}, cam)){ fail++; console.log('FAIL empty picture gave a horizon'); }
console.log(fail ? fail + ' failed' : 'lane horizon: all passed'); process.exit(fail ? 1 : 0);

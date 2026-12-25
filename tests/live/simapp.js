// Drives of the REAL functions of app.js (cut out of its text) with the real nav.js, calib.js, road.js and curbs.js over a made-up road that is drawn straight into the
// lane model's maps (no AI, no browser), with the simulated phone sensors of tests/live/phone.js. Used by tests/aim_start.js.
const fs = require('fs'), path = require('path'), R = process.env.ROOT || path.join(__dirname, '../..'), D = Math.PI/180;
const src = fs.readFileSync(path.join(R, 'app.js'), 'utf8');
// cut "function NAME(...){...}" or "const NAME = ...;" out of the source
function cutFn(name){ const m = new RegExp('(^|\\n)(async )?function ' + name + '\\s*\\(').exec(src); if (!m) throw new Error('no ' + name); let i = src.indexOf('{', src.indexOf(')', m.index + m[0].length - 1)), d = 0, k = i, q = null;
  // the parameter list may hold defaults with braces: find the body's opening brace by matching parentheses first
  let p = m.index + m[0].length - 1, dp = 0; for (;;p++){ const c = src[p]; if (c === '(') dp++; else if (c === ')'){ if (--dp === 0) break; } } i = src.indexOf('{', p); k = i;
  for (;k<src.length;k++){ const c = src[k]; if (q){ if (c === '\\') k++; else if (c === q) q = null; continue; } if (c === "'" || c === '"' || c === '`'){ q = c; continue; } if (c === '/' && src[k+1] === '/'){ k = src.indexOf('\n', k); continue; } if (c === '/' && src[k+1] === '*'){ k = src.indexOf('*/', k) + 1; continue; } if (c === '{') d++; else if (c === '}' && --d === 0) break; }
  return src.slice(m.index, k + 1).trim(); }
function cutLine(start){ const i = src.indexOf('\n' + start); if (i < 0) throw new Error('no line ' + start); return src.slice(i + 1, src.indexOf('\n', i + 1)); }
function app(ctx){ // ctx: S, set, NAV, CALIB, ROAD, CURBS, V, W, Post, video, localStorage, performance, SHOT stuff
  const names = ['leanNote', 'poseNow', 'aimLook', 'rawPose', 'shotT', 'laneHorizon', 'levelLook', 'curbLook', 'roadStep', 'loadMount', 'saveMount', 'camModel', 'travelHeading', 'predict', 'camHeading'].filter(n => { try { cutFn(n); return true; } catch(e){ return false; } });
  const code = `"use strict"; const {S, set, NAV, CALIB, ROAD, CURBS, PLANE, V, W, Post, video, localStorage, performance, VideoFrame, D2R, yaw, angDiff, vidSpeed, mode} = ctx; const LANE_W = CALIB.LANE_W;
    const driving = () => S.source==='live' && set.mode!=='walk' && NAV.ok(); const median = a => { const s = [...a].sort((x,y)=>x-y); return s[s.length>>1]; };
    ${/\nconst SHOT = /.test(src) ? cutLine('const SHOT = ') : 'const SHOT = null;'}
    ${(() => { try { return cutLine('const rawAim = '); } catch(e){ return ''; } })()}
    ${(() => { try { return cutLine('const aimedPose = '); } catch(e){ return ''; } })()}
    ${(() => { try { return cutLine('const askew = '); } catch(e){ return ''; } })()}
    ${(() => { try { return cutLine('const heldNow = '); } catch(e){ return ''; } })()}
    ${names.map(cutFn).join('\n')}
    return {${names.join(', ')}, SHOT${/const rawAim = /.test(src) ? ', rawAim, aimedPose, unaimed' : ''}};`;
  return new Function('ctx', code)(ctx); }
module.exports = {R, D, app, cutFn, cutLine, src};

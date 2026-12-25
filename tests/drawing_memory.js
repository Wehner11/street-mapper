// Long drives with the 3D map: the shapes of signs and lights left behind are given back, passing cars do not pile up while the camera is shown, "Clear map" also takes away the line of the
// whole way.   node tests/drawing_memory.js
const {map3d, marks} = require('./page.js'), {say, done} = marks(); let clock = 1.7e12; class D extends Date { static now(){ return clock; } } const H = map3d({Date: D}), {W, M} = H; W.origin = {lat: 39.5, lon: -104.9}; const KIND = ['sign', 'tlight', 'stop', 'light'];
for (let k=0;k<200;k++) W.objs.push({id: 'o' + k, o: KIND[k % 4], e: 9, n: k*60, hd: Math.PI, up: 2.5, w: 0.8, h: 0.8, c: 9, sure: true, manual: true, label: 'Sign', cat: 'warning', info: k % 4 === 1 ? {heads: 3, mount: 'pole', orient: 'v'} : undefined}); W.rebucket();
let most = 0; for (let s=0;s<12000;s+=4){ clock += 160; W.addPath(1.8, s, null, 2); M.setPose(1.8, s, 0); W.dirty.objs = s % 60 === 0; H.frame(160); if (s > 3000) most = Math.max(most, H.stats.made - H.stats.back); } const kept = H.stats.made - H.stats.back;
say('12 km with 200 signs and lights', kept < 420 && !H.bad.size, `${H.stats.made} shapes made, ${kept} still held (at most ${most})${H.bad.size ? ', bad numbers: ' + [...H.bad].join() : ''}`);
say('the whole way from above', M.fit() === true); W.clear(); H.frame(16); H.frame(16); say('after "Clear map" there is none', M.fit() === false);
{ M.visible = false; const n = () => { let k = 0; M.setAgents([{kind: 'car', e: 0, n: 0, hd: 0}]); return k; }; for (let i=0;i<500;i++) n(); M.visible = true; const a = H.stats.made; H.frame(16); H.frame(16); say('cars seen while the camera is shown are not kept for the map', H.stats.made - a < 20, `${H.stats.made - a} shapes`); }
done();

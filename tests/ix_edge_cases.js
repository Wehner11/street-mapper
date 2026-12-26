// Junctions that are easily taken for others (intersections.js): T with lights, skewed side road, four-way stop, highway with an off-ramp and a gap under a bridge (must find nothing), roundabouts, a plain left turn. No browser.
const IX = require('../intersections.js');
const deg = h => Math.round(((h*180/Math.PI)+360)%360);
const near=(route,e,n)=>{let m=1e9; for(let i=0;i<route.length;i+=3) m=Math.min(m,Math.hypot(route[i][0]-e,route[i][1]-n)); return m;};
const vis=(route,truth,reach=24)=>(e,n)=>near(route,e,n)>reach?null:(truth(e,n)?1:0);
const straightLines=(xs,gap=12)=>{const L=[]; for(const d of xs){const a=[],b=[]; for(let n=-200;n<=-gap;n++)a.push([d,n]); for(let n=gap;n<=200;n++)b.push([d,n]); L.push({pts:a.flat()},{pts:b.flat()});} return L;};
let bad = 0; const judge = (name, ok) => { if (!ok){ bad++; console.log('FAILED  ' + name); } };
const WANT = {'signalized T (east only)': ['T-junction', 'signalized'], 'skewed side road 40deg': ['T-junction', 'stop-controlled'], '4-way stop, right turn': ['four-way', 'stop-controlled'], 'highway + off-ramp': null, 'highway curve, overpass gap': null, 'roundabout half-way, cars': ['roundabout'], 'roundabout straight through': ['roundabout'], 'plain left turn': ['four-way', 'uncontrolled']};
const show=(name,r)=>{ const w = WANT[name]; judge(name, w === null ? !r.length : !!w && r.length === 1 && r[0].type === w[0] && (!w[1] || r[0].kind === w[1])); console.log(name.padEnd(28), r.length? r.map(x=>`${x.type} ${x.kind} c=(${x.e.toFixed(1)},${x.n.toFixed(1)}) legs=${x.legs.map(l=>deg(l.hd)+(l.inferred?'i':'')).join(' ')}`).join(' | '):'none'); };
// 1. signalized T: side road east only; route straight north
{ const route=[]; for(let n=-200;n<=200;n+=2) route.push([5.2,n]); const truth=(e,n)=>Math.abs(e)<10.5||(e>0&&Math.abs(n)<8);
  show('signalized T (east only)', IX.find({route, lines:straightLines([-10.5,-3.5,0,3.5,10.5]), marks:[], road:vis(route,truth), objs:[{id:1,o:'tlight',e:-4,n:12,hd:Math.PI},{id:2,o:'tlight',e:4,n:12,hd:Math.PI},{id:3,o:'tlight',e:-4,n:-12,hd:0}]})); }
// 2. skewed Y: side road leaving north-east at 40 deg
{ const route=[]; for(let n=-200;n<=200;n+=2) route.push([1.8,n]); const h=40*Math.PI/180, se=Math.sin(h), ce=Math.cos(h);
  const truth=(e,n)=>{ if(Math.abs(e)<7) return true; const a=e*se+n*ce, x=e*ce-n*se; return a>0 && Math.abs(x)<5; };
  show('skewed side road 40deg', IX.find({route, lines:straightLines([-7,0,7],14), marks:[{kind:'stop line',e:1.8,n:-14}], road:vis(route,truth), objs:[{id:1,o:'stop',e:-8,n:-14,hd:Math.PI}]})); }
// 3. four-way stop, no signals, right turn
{ const route=[]; for(let n=-200;n<=-12;n+=2) route.push([1.8,n]); for(let a=0;a<=90;a+=10){const r=10.2,t=a*Math.PI/180; route.push([1.8+r-r*Math.cos(t),-12+r*Math.sin(t)]);} for(let e=14;e<=200;e+=2) route.push([e,-1.8]);
  const truth=(e,n)=>Math.abs(e)<7||Math.abs(n)<7;
  const L=straightLines([-7,0,7]); for(const d of [-7,0,7]){const a=[]; for(let e=12;e<=200;e++)a.push([e,d]); L.push({pts:a.flat()});}
  show('4-way stop, right turn', IX.find({route, lines:L, marks:[{kind:'stop line',e:1.8,n:-9}], road:vis(route,truth), objs:[{id:1,o:'stop',e:9,n:-9,hd:Math.PI},{id:2,o:'stop',e:-9,n:9,hd:0},{id:3,o:'stop',e:9,n:9,hd:-Math.PI/2}]})); }
// 4. highway: 4 lanes, off-ramp diverging right at n=0 (lines continue, gore), no lights
{ const route=[]; for(let n=-400;n<=400;n+=2) route.push([5.4,n]); const L=[]; for(const d of [-0.2,3.6,7.2,10.8,14.4]){const a=[];for(let n=-400;n<=400;n++)a.push([d,n]);L.push({pts:a.flat()});}
  const ramp=[]; for(let n=0;n<=200;n++) ramp.push([14.4+n*n/600,n]); L.push({pts:ramp.flat()});
  const truth=(e,n)=>(e>-0.5&&e<15)||(n>0&&Math.abs(e-(14.4+n*n/600)-2)<3);
  show('highway + off-ramp', IX.find({route, lines:L, marks:[], road:vis(route,truth), objs:[]})); }
// 5. highway curve (long radius 400) with an overpass gap in lines (shadow, 20 m)
{ const route=[], L=[]; for(let a=0;a<=60;a+=0.25){const R=400,t=a*Math.PI/180; route.push([R-R*Math.cos(t),R*Math.sin(t)]);}
  for(const off of [-3.6,0,3.6]){const a=[],b=[]; for(let k=0;k<route.length;k++){ const [e,n]=route[k]; const t=k*0.25*Math.PI/180; const p=[e+Math.cos(t)*off, n-Math.sin(t)*off]; (k<200||k>212? (k<200?a:b):null)?.push(p);} L.push({pts:a.flat()},{pts:b.flat()});}
  show('highway curve, overpass gap', IX.find({route, lines:L, marks:[], road:null, objs:[]})); }
// 6. roundabout with cars (null holes)
{ const r4=[]; for(let n=-150;n<=-20;n+=2) r4.push([4,n]); for(let a=0;a<=180;a+=5){const t=(-70+a)*Math.PI/180; r4.push([15*Math.cos(t),15*Math.sin(t)]);} for(let n=20;n<=150;n+=2) r4.push([-4,n]);
  const truth=(e,n)=>{const d=Math.hypot(e,n);return (d>8&&d<20)||(Math.abs(e)<5&&d>8)||(Math.abs(n)<5&&d>8);};
  const road=(e,n)=> (Math.sin(e*3.1)*Math.cos(n*2.7)>0.6)?null:vis(r4,truth)(e,n);
  show('roundabout half-way, cars', IX.find({route:r4, lines:[], marks:[], road, objs:[]})); }
// 7. roundabout straight through (2nd exit): approach north at e=3, swerve right onto the circle at -60deg, ccw to +60deg, swerve right out north at e=-3
{ const r=[]; for(let n=-150;n<=-34;n+=2) r.push([3,n]);
  for(let k=1;k<=8;k++){ const t=k/8; r.push([3+(7.5-3)*t*t, -34+(-13+34)*t]); }
  for(let a=-60;a<=60;a+=5){const t=a*Math.PI/180; r.push([15*Math.cos(t),15*Math.sin(t)]);}
  for(let k=1;k<=8;k++){ const t=k/8; r.push([7.5+(-3-7.5)*Math.sqrt(t)*0+(-3-7.5)*t, 13+21*t]); }
  for(let n=36;n<=150;n+=2) r.push([-3,n]);
  const truth=(e,n)=>{const d=Math.hypot(e,n);return (d>8&&d<20)||(Math.abs(e)<5&&d>8)||(Math.abs(n)<5&&d>8);};
  show('roundabout straight through', IX.find({route:r, lines:[], marks:[], road:vis(r,truth), objs:[]})); }
// 8. ordinary left turn at a 4-way (must NOT be a roundabout)
{ const r=[]; for(let n=-150;n<=-12;n+=2) r.push([1.8,n]); for(let a=0;a<=90;a+=6){const R=13.8,t=a*Math.PI/180; r.push([1.8-R+R*Math.cos(t),-12+R*Math.sin(t)]);} for(let e=-14;e>=-150;e-=2) r.push([e,1.8]);
  const truth=(e,n)=>Math.abs(e)<7||Math.abs(n)<7; show('plain left turn', IX.find({route:r, lines:[], marks:[], road:vis(r,truth), objs:[]})); }
console.log(bad ? bad + ' FAILED' : 'junctions: all as they should be'); process.exit(bad ? 1 : 0);

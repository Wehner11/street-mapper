// Junctions from the way driven, the lines and the lights (intersections.js): four-way with a right turn, T-junction, a gentle bend (must find nothing), roundabout. No browser.
let bad = 0; const judge = (name, ok) => { if (!ok){ bad++; console.log('FAILED  ' + name); } };
const IX = require('../intersections.js');
// four-way at (0,0): roads along n-axis and e-axis, 14 m wide. Drive north from (0,-150) then turn right at 0,0 east to (150,0)
const route=[]; for(let n=-150;n<=-8;n+=2) route.push([1.8,n]);
for(let a=0;a<=90;a+=10){const r=9.8;const t=a*Math.PI/180; route.push([1.8+r-r*Math.cos(t), -8+r*Math.sin(t)]);}
for(let e=14;e<=150;e+=2) route.push([e,-1.8]);
const lines=[]; const ln=(pts)=>lines.push({pts:pts.flat()});
for (const d of [-7,0,3.5,7]){ const a=[],b=[]; for(let n=-150;n<=-9;n+=1) a.push([d,n]); for(let e=9;e<=150;e++) b.push([e,-d]); ln(a); ln(b); }
const road=(e,n)=> (Math.abs(e)<7||Math.abs(n)<7)?1:0;
const objs=[{id:1,o:'tlight',e:-6,n:10,hd:Math.PI,info:{mount:'mast arm'}},{id:2,o:'tlight',e:10,n:6,hd:-Math.PI/2},{id:3,o:'tlight',e:-10,n:-6},{id:4,o:'tlight',e:6,n:-10}, {id:5,o:'sign',e:200,n:200}];
const marks=[{kind:'stop line',e:1.8,n:-10},{kind:'crosswalk',e:0,n:-12}];
let r=IX.find({route,lines,objs,marks,road}); console.log('4way', JSON.stringify(r.map(x=>({k:x.kind,t:x.type,e:x.e.toFixed(1),n:x.n.toFixed(1),legs:x.legs.map(l=>Math.round(l.hd*180/Math.PI)+'/'+l.w.toFixed(0)+'/'+l.seen),sig:x.signals,why:x.why}))));
judge('four-way with lights and four legs', r.length === 1 && r[0].type === 'four-way' && r[0].kind === 'signalized' && r[0].legs.length === 4 && Math.hypot(r[0].e, r[0].n) < 6);
// straight through a T (side road to the east) with stop sign, no turn
const r2=[]; for(let n=-150;n<=150;n+=2) r2.push([1.8,n]);
const l2=[]; for (const d of [-7,0,7]){const a=[],b=[];for(let n=-150;n<=-9;n++)a.push([d,n]);for(let n=9;n<=150;n++)b.push([d,n]);l2.push({pts:a.flat()},{pts:b.flat()});}
r=IX.find({route:r2,lines:l2,objs:[{id:9,o:'stop',e:-8,n:-9}],marks:[],road:(e,n)=>(Math.abs(e)<7||(e>0&&Math.abs(n)<6))?1:0});
console.log('T', JSON.stringify(r.map(x=>({k:x.kind,t:x.type,n:x.n.toFixed(1),legs:x.legs.map(l=>Math.round(l.hd*180/Math.PI)+'/'+l.seen),signs:x.signs}))));
judge('T-junction with a stop sign', r.length === 1 && r[0].type === 'T-junction' && r[0].kind === 'stop-controlled' && r[0].legs.length === 3);
// gentle bend, no junction
const r3=[]; for(let a=0;a<=60;a+=1){const R=300,t=a*Math.PI/180; r3.push([R-R*Math.cos(t),R*Math.sin(t)]);}
console.log('bend', IX.find({route:r3,lines:[],objs:[],marks:[]}).length);
judge('a gentle bend is no junction', IX.find({route:r3,lines:[],objs:[],marks:[]}).length === 0);
// roundabout: come north, go 3/4 around a 15 m circle counterclockwise... US: counterclockwise viewed from above = heading turns left? enter going north at bottom-right
const r4=[]; for(let n=-150;n<=-20;n+=2) r4.push([4,n]);
for(let a=0;a<=270;a+=5){const t=(-70+a)*Math.PI/180; r4.push([15*Math.cos(t),15*Math.sin(t)]);} // ccw in e/n plane = left turns
for(let e=-20;e>=-150;e-=2) r4.push([e,-4]);
r=IX.find({route:r4,lines:[],objs:[],marks:[],road:(e,n)=>{const d=Math.hypot(e,n);return (d>8&&d<20)||(Math.abs(e)<5)||(Math.abs(n)<5&&d>8)?1:0;}});
console.log('ring', JSON.stringify(r.map(x=>({k:x.kind,e:x.e.toFixed(1),n:x.n.toFixed(1),r:x.r,legs:x.legs.map(l=>Math.round(l.hd*180/Math.PI))}))));
judge('roundabout', r.length === 1 && r[0].kind === 'roundabout' && Math.hypot(r[0].e, r[0].n) < 4);
console.log(bad ? bad + ' FAILED' : 'junctions: all as they should be'); process.exit(bad ? 1 : 0);

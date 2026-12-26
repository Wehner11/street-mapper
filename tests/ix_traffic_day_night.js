// A three-lane four-way with lights, driven straight, right and left, with 0, 8 or 16 cars in the way, by day (the ground is seen 24 m far) and at night (11 m). No browser.
let bad = 0; const judge = (name, ok) => { if (!ok){ bad++; console.log('FAILED  ' + name); } };
const IX = require('../intersections.js');
let seed=7; const rnd=()=>((seed=(seed*16807)%2147483647)/2147483647);
function scene({turn, cars, night}){
  // 4-way at 0,0, 3 lanes each way (21 m wide roads); route in a right-hand lane heading north
  const W=10.5, route=[];
  const x0 = turn==='left' ? 1.8 : turn==='right' ? 8.7 : 5.2;
  const nT = turn==='right' ? -8.7-12 : -12; for(let n=-200;n<=nT;n+=2) route.push([x0,n]);
  if (turn==='right'){ for(let a=0;a<=90;a+=10){const r=12, t=a*Math.PI/180; route.push([x0+r-r*Math.cos(t), nT+r*Math.sin(t)]);} for(let e=20;e<=200;e+=2) route.push([e,-8.7]); }
  else if (turn==='left'){ for(let a=0;a<=90;a+=6){const r=13.8, t=a*Math.PI/180; route.push([x0-r+r*Math.cos(t), -12+r*Math.sin(t)]);} for(let e=-16;e>=-200;e-=2) route.push([e,1.8]); }
  else for(let n=-10;n<=200;n+=2) route.push([x0,n]);
  const lines=[]; for (const d of [-10.5,-7,-3.5,-0.2,0.2,3.5,7,10.5]){ const a=[],b=[],c=[],e=[]; for(let n=-200;n<=-13;n++)a.push([d,n]); for(let n=13;n<=200;n++)b.push([d,n]); for(let x=13;x<=200;x++)c.push([x,d]); for(let x=-200;x<=-13;x++)e.push([x,d]); for (const p of [a,b,c,e]) lines.push({pts:p.flat()}); }
  // ground cells seen: only within 24 m (11 at night) of the route, cars punch holes
  const reach = night?11:24, carBoxes=[];
  for (let k=0;k<cars;k++){ const leg=k%4, lane=-8.7+3.5*Math.floor(rnd()*6), along=14+rnd()*20; const [e,n]= leg==0?[lane,along]:leg==1?[along,lane]:leg==2?[lane,-along]:[-along,lane]; carBoxes.push([e,n,leg%2?2.4:1, leg%2?1:2.4]); }
  const truth=(e,n)=>Math.abs(e)<W||Math.abs(n)<W;
  const road=(e,n)=>{ let near=1e9; for(let i=0;i<route.length;i+=3) near=Math.min(near,Math.hypot(route[i][0]-e,route[i][1]-n)); if(near>reach) return null;
    if (carBoxes.some(([ce,cn,he,hn])=>Math.abs(e-ce)<he&&Math.abs(n-cn)<hn)) return null; return truth(e,n)?1:0; };
  const objs=[{id:1,o:'tlight',e:-4,n:15,hd:Math.PI,info:{mount:'mast arm'}},{id:2,o:'tlight',e:4,n:15,hd:Math.PI},{id:3,o:'tlight',e:15,n:4,hd:-Math.PI/2},{id:4,o:'tlight',e:-15,n:-4},{id:5,o:'tlight',e:4,n:-15}];
  return IX.find({route,lines,objs,marks:[],road});
}
for (const turn of ['straight','right','left']) for (const cars of [0,8,16]) for (const night of [false,true]){
  const r=scene({turn,cars,night}); const x=r[0];
  judge(`${turn}, ${cars} cars, ${night ? 'night' : 'day'}`, r.length === 1 && x.type === 'four-way' && x.kind === 'signalized' && x.legs.length === 4 && Math.hypot(x.e, x.n) < 8);
  console.log(turn.padEnd(8), 'cars',String(cars).padStart(2), night?'night':'day  ', r.length, x? `${x.type} ${x.kind} c=(${x.e.toFixed(1)},${x.n.toFixed(1)}) legs=${x.legs.map(l=>Math.round(((l.hd*180/Math.PI)+360)%360)+'/'+l.w.toFixed(0)).join(' ')} sig=${x.signals.length}`:'-');
}
console.log(bad ? bad + ' FAILED' : 'junctions: all as they should be'); process.exit(bad ? 1 : 0);

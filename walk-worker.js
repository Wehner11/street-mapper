// Runs the walking-mode line and curb fitting off the main thread (it takes a few hundred ms on a big map).
importScripts('walk.js' + self.location.search);
const GT = ['road','sidewalk','grass','mulch','rock','plants','water'];
const cellType = v => { let b=-1, bi=-1, s=0; for (let i=0;i<v.length;i++){ s+=v[i]; if (v[i]>b){ b=v[i]; bi=i; } } return s>=1.2 ? GT[bi] : null; };
const laneType = v => (v[0]+v[1] >= 1.0) ? (v[1] > v[0]*0.6 ? 'yellow' : 'white') : null;
onmessage = (ev) => {
  const m = ev.data; let lines = [], curbs = [];
  try { lines = WALK.gridLines(new Map(m.lanes), m.LANE, laneType) || []; } catch(e){ lines = []; }
  try { curbs = WALK.curbs(new Map(m.cells), m.CELL, cellType); } catch(e){ curbs = []; }
  postMessage({id: m.id, lines: lines.concat(curbs)});
};

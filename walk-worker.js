// Runs the walking-mode line and curb fitting off the main thread (it takes a few hundred ms on a big map).
importScripts('walk.js' + self.location.search);
const GT = ['road','sidewalk','grass','mulch','rock','plants','water'];
const cellType = k => GT[k - 1] || null;
// the ground comes in blocks of 16 x 16 squares, one number per square (0: not known, 1 road, 2 sidewalk ...)
const squares = r => { const M = new Map(); for (let k=0;k<r.ij.length/2;k++) for (let c=0;c<256;c++){ const t = r.t[k*256 + c]; if (t) M.set((r.ij[k*2]*16 + (c & 15)) + ',' + (r.ij[k*2+1]*16 + (c >> 4)), t); } return M; };
const laneType = v => (v[0]+v[1] >= 1.0) ? (v[1] > v[0]*0.6 ? 'yellow' : 'white') : null;
onmessage = (ev) => {
  const m = ev.data; let lines = [], curbs = [];
  try { lines = WALK.gridLines(new Map(m.lanes), m.LANE, laneType) || []; } catch(e){ lines = []; }
  try { curbs = WALK.curbs(squares(m.cells), m.CELL, cellType); } catch(e){ curbs = []; }
  postMessage({id: m.id, lines: lines.concat(curbs)});
};

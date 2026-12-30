# Tests

`bash tests/all.sh` runs every test that needs no browser (about 5 minutes, three at a time) and says which ones failed.
Each file begins with what it checks.

## Without a browser (node only)

| What | Files |
|---|---|
| The phone's place, height, tilt, aim and lens from its sensors | nav, burst (sensor readings that waited in line while the page was busy), height, plane, aim_start, reaim, lens |
| Lines while driving | slip (stop line), lock (the same street again, not wired in yet) |
| The finished map (clean-up after the drive) | carpet, strokes, steady, twice, again, many_drives, way, restart, long_drive, long_finish |
| Road markings: arrows, stop lines, crosswalks | marks |
| Edges, sidewalks, ground, walls | map_edges, road_surface, fields, ground, midroad, walls |
| Signs, lights, poles, boxes, trees | things, samesign, clearroad (nothing stands on the asphalt), standing, feet, nostop, signmatch, signwords |
| Two-way roads, junctions | oncoming, ix_basic, ix_edge_cases, ix_traffic_day_night |
| The map is never lost, memory stays bounded | saving, drawing_memory |

## With a browser (Playwright; `PORT=<port>` of a server on the repo's folder)

calib, lane_horizon, walk_lines, lines_iphone, crisp, sign_numbers, signmatch_page

- ix_basic: four-way with a right turn, T-junction, a gentle bend (must find nothing), roundabout.
- ix_traffic_day_night: 3-lane four-way driven straight / right / left with 0, 8, 16 cars blocking the view, day (24 m ground reach) and night (11 m).
- ix_edge_cases: signalized T, skewed side road, four-way stop, highway off-ramp and overpass gap (must find nothing), roundabouts, plain left turn.

## Whole drives whose true map is known (tests/live)

The roads are in `track.js`: `day`, `night` (town), `hwy_day` (highway with an exit), `res_day` (street without paint). `_uw`: the wide back camera, `_side`: the phone lying down.
Pictures and results go to `.wt/live`, which git ignores.

1. `node tests/live/render.js <drive>` draws the drive (5 to 10 minutes).
2. `node tests/live/looks.js <drive>` lets the lane and scene models look at every picture once (3 to 6 minutes).
3. `node tests/live/map.js <drive>` sends these answers through the app's own code without a browser and marks the map against the truth (seconds). Its options are at the top of the file.
4. `SLOW=5 node tests/live/run.js <drive> <folder>` plays the drive to the real page: camera, GPS (once a second, late) and motion sensors, then the clean-up. This is the real test (5 to 9 minutes).
   SLOW: how many times slower than life the drive is played, so that this machine keeps up like a phone's graphics chip would.

`road.js`, `curbs.js`, `aim.js`, `carpet.js` try one part on a whole drive; `repaint.js` paints a finished live drive's road photo again and marks how much its paint looks like the true paint; `mapshow.js` draws a stored map; `over.py` lays a map over the drive's pictures.

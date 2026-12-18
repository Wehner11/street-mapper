Headless checks for the intersection finder (node, no browser): `node tests/ix_basic.js` etc.
- ix_basic: four-way with a right turn, T-junction, a gentle bend (must find nothing), roundabout.
- ix_traffic_day_night: 3-lane four-way driven straight / right / left with 0, 8, 16 cars blocking the view, day (24 m ground reach) and night (11 m).
- ix_edge_cases: signalized T, skewed side road, four-way stop, highway off-ramp and overpass gap (must find nothing), roundabouts, plain left turn.

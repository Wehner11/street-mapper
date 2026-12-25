# Street mapper

A phone web app that builds a 3D HD map of the road while you drive or walk: every painted line, curbs, sidewalks, signs, traffic lights,
road markings and junctions. Everything runs on the phone itself, in the browser. Nothing to install.

**App:** https://wehner11.github.io/street-mapper (open it in Safari, not inside another app)
**Label pictures:** [label.html](https://wehner11.github.io/street-mapper/label.html) · **Grades and training:** [trainer.html](https://wehner11.github.io/street-mapper/trainer.html)

## Use

1. Put the phone upright behind the windshield, low and level, with a clear view of the road.
2. Press **Start** and allow camera, location and motion.
3. Drive. The camera view shows the lines and signs the app is sure of; the **Map** tab shows the map as it grows.
4. Press **Stop**. The map is then cleaned up from the whole drive: lines joined and straightened, junctions, sidewalks and signs worked out.

Settings: share the last drive (video, GPS and all motion sensors), save or open a copy of the map, export it as GeoJSON.
There are also modes for walking and for a phone in a side window. Night driving needs no switch.

## What happens to your data

- Pictures, position and map stay on the phone. A drive leaves it only when you share or submit it yourself.
- The height of the land is loaded from public map tiles (AWS Terrain Tiles), so that server sees which 1 km squares are asked for.
- After a drive on a highway the number of lanes is checked against OpenStreetMap: only the rectangle around the drive is sent.

## How it is built

Plain JavaScript, no build step; every push to `main` publishes the site.

| Part | Files |
| --- | --- |
| Page, camera, drawing over the video | `index.html`, `app.js`, `vision.js`, `walk.js`, `calib.js` |
| AI engine: workers, processor and graphics chip, checks | `engine.js`, `ai/`, `lib/` |
| Where the car is (GPS + motion sensors) | `nav.js` |
| Lines from picture to map while driving | `road.js`, `curbs.js`, `postproc-worker.js`, `postproc.js` |
| Signs and lights: find, recognise, read, place | `signwatch.js`, `signlib.js`, `signread.js`, `signdb.js`, `things.js`, `signs/` |
| The map: ground, objects, saving | `world.js`, `store.js`, `intersections.js`, `markings.js` |
| The map in 3D | `map3d.js` |
| Label page, trainer page | `label.*`, `trainer.*` |

`NIGHTLOG.md` tells what was changed when, with the measurements. After changing a file run `node tools/stamp.js` (phones then load the new one).

## AI models

| What | Model | Licence |
| --- | --- | --- |
| Lane lines, road edge, own car | `ego/slim3.onnx`: own model on EgoLanes' image encoder (Autoware Foundation), trained with `tools/slim_lanes` on comma10k | Apache-2.0; comma10k MIT |
| Stand-ins for it | EgoLanes; TwinLiteNet | Apache-2.0; MIT |
| Scene: road, sidewalk, grass, poles … | SegFormer-B0, Cityscapes (NVIDIA) | NVIDIA SegFormer licence: **not for commercial use** |
| Signs and traffic lights, finding them | D-FINE by tinylens, Open Images | Apache-2.0 |
| Signs, telling which one it is | `sl/match1.onnx`: own model trained with `tools/signs` on the official drawings | drawings public domain |
| Words on signs | PaddleOCR PP-OCRv6 tiny | Apache-2.0 |
| Cars and people | COCO-SSD (TensorFlow.js models) | Apache-2.0 |
| Second opinion on road shape (desktop only) | openpilot driving model (comma.ai) | MIT |

Sign drawings: FHWA, Manual on Uniform Traffic Control Devices, 11th edition (public domain).

## Tests

- `node tests/live/render.js day` draws a made-up drive whose true map is known; `node tests/live/run.js day` drives the whole app through it and marks the map.
- `node tests/<name>.js` for the parts: `things`, `nav`, `way`, `height`, `twice`, `oncoming`, `map_edges`, `road_surface`, `saving`, `restart`, `signmatch`, `signwords`, `standing`, `aim_start` and more; each file says on top what it checks.
- `tests/grade.js` marks the app against pictures labelled by hand on the label page.

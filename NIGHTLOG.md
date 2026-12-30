# Overnight training log

Test footage: an 11-hour truck dashcam drive (mostly night highway, one daylight stretch from about
7:00 to 7:30 into the video). Each fix is checked on 20-second clips from it, run through the app's own
video mode in a headless browser (same code as the phone).

## 2026-12-19 night — sign finder, new 3D map, server post-processing

**Signs and traffic lights.** Five sign/light models compared on your drive snapshots. The winner is
tinylens D-FINE base (Apache-2.0, trained on Open Images). It found 56 signal heads and 3 signs; the
small version found 9 lights, the Japan road-sign model 3 signs. It now runs in the app (24 MB, cached after
the first load) on the picture above the road:
- each sign goes to the reader (PaddleOCR) and the sign catalogue (speed limits read as numbers);
- each signal head goes to the traffic-light builder (pole or mast arm, heads stacked);
- signs the catalogue can't match are listed in the export (`signs_to_look_up`, with the photo), for
  post-processing to look up.

**The 3D map, redone.**
- The road is drawn instead of photo-pasted. Asphalt runs from the outermost line or curb on each side, and
  edges are smoothed.
- Curbs are a raised concrete edge.
- Double yellow is drawn as a real pair, with passing zones broken on the dashed side. Before tonight,
  double-yellow sightings never reached the saved map.
- Lines are smoothed (no frame-to-frame zig-zag), and a line tracked twice is drawn once.
- Traffic lights are drawn as built, with all lenses showing; the light's colour isn't used.
- Grey concrete sidewalks, soft grass patches, calm dark styling. The camera-photo road mosaic is off.

**Server post-processing.** `tools/server_map.js` takes a drive pack (the video plus its .json) and runs it
through the app headless, with every model on and every frame looked at. The route follows the drive's real
GPS: the app now does this too if you pick the video and its .json together under Video. Then it runs
Improve map and writes `map-backup.json`, which you load on the phone with Load backup, plus the signs to look up.
Send me a drive pack and I run it.

**Later the same night.**
- **Yellow centre line at night was never reaching the map** (an older bug, not from tonight). At night the
  yellow line is only seen out to ~12 m, and only in about a third of frames, so the line tracker started a
  new piece after every gap. All 9 pieces were too short to keep. The tracker now links sightings across gaps
  up to 30 m, by the line's offset from your route, which holds through bends. On the test clip: 9 scraps → one
  double yellow, drawn on the left where it belongs.
- **Traffic lights.** Distance now comes from height (heads hang ~5.5 m), not from the glowing box size. At
  night a signal must show a lit lamp, and flat white/orange heads are treated as streetlights. The old
  colour-blob finder, which called a truck's cab marker light a signal, is now only a fallback.
- **Phone on the mount** no longer passes as a sign: a "sign" closer than 8 m that sits below the horizon is
  in the car.
- Map summary measures lane-line length along the mapped lines (it said 4.8 km on a 230 m drive), and lists curbs.


## 2026-12-19 — first hand labels (3 pictures, Dec 18 5:01 pm drive)

Graded with `tests/grade.js` (your labels vs what the app saw in the same snapshots; only your own drives, never the truck video):

| | before |
|---|---|
| lane lines found | 4 of 7, plus 7 phantom lines |
| camera height | app 2.2–2.3 m, your lines say **1.2 m** |
| tilt | app 12°, your lines say **8.2–8.6°** (and the phone aims 4–6° left) |
| cars | 7 of 15 |
| traffic lights | 0 of 3 (that drive was before the bright-sky fix) |
| dash line | right to within ~1% |

Fixes:
- **Tilt from the road's horizon, not gravity.** The tilt sensor leans 2–6° whenever you speed up, brake or go over a
  hill (it swung from −4.5° to 13° on the drives). Once the lane lines' horizon point is known it sets the tilt;
  the sensor only adds quick bumps on top, capped at 2°.
- **Height from lines that stay put** (`calib.js`). Before, "nearest line each side" let reflections and dash
  streaks pass for your lane, giving 2.2 m. Now every line goes into a memory of the last 45 frames; lines that
  keep their place are lane lines; the height that spaces them a lane apart with nothing inside your lane wins.
  Your 3 pictures: 1.22 / 1.12 / 1.25 m vs 1.20 / 1.19 / 1.23 from your lines. Tests in `tests/calib.js`.
- **Far cars:** the car finder now looks at the road band (two overlapping halves in portrait) 2 of every 3 passes.
  On your drive snapshots: 26 cars vs 10 whole-frame; against your boxes 4 vs 1 (on 180-px snapshots; the phone
  sees full quality).
- **Crash fixed:** since the walking update, a code comment had swallowed a safety check, so mapping crashed partway
  through many frames (52–77 times in 15 s of replay). Likely part of "lines not going far enough".
- Roll angle no longer counts past 360°. Debug exports now keep sensor tilt, horizon tilt and aim, for grading.

Replays (2 truck clips, crash test only): live version height jumped 1.5–5.0 m with 52/77 errors; now steady
(1.39 m and 2.05–2.3 m), no errors, 55% more lane line mapped on one clip.

- **Aim.** The phone pointed 4–6° off the way the car goes, and the app assumed straight ahead, so every line,
  curb and sidewalk went onto the map turned ~5° from the road (≈4 m off after 50 m: "lines going everywhere").
  The road's vanishing point gives the aim; ground points are now turned into the road's direction (capped at 7°).
  Browser test: lines seen through a 4°-off camera now come out parallel to the road (angle 0, was 0.07).
- **One line, two tracks.** When height or tilt shifted, the same paint landed somewhere new and a second track
  started while the old one lingered 1.4 s (lines 0.7–0.9 m apart on Dec 18). Tracks of the same kind closer than
  1.5 m are now merged into the better-supported one (paint never merges with a curb, white never with yellow).
- Replays of truck clips (crash test only) can't grade this: on one, the paint dots die out after 3 s in both the
  old and new code; on the other, mapped lane length is unchanged. The next real drive will be graded.

Not fixed yet: traffic lights at sunset need checking on the next drive; yellow lines; the snapshots on old drives
are only 180×320 (new drives save 640).

## 2026-12-18

### Lanes at night (clip at 10:15:00, night highway, phone low on the dash)
- **Horizon from the lane lines themselves.** Lane lines meet at the horizon, which tells the app how the
  phone is tilted. Bad line pairs (curves, reflections) used to drag the tilt to −16°, so every distance was
  wrong. Now a crossing point only counts if it's above both lines and roughly straight ahead, and once
  settled, wild values are ignored. Tilt now holds at 12–17° for the whole clip (was collapsing after 3 s).
- **Camera height from your own lane's width** (≈3.6 m): reads 2.5–3.5 m for the truck cab.
- **Paint the AI mislabels at night.** At night the scene AI calls the dark road "building", which threw away
  every real lane dot. At night that label no longer hides paint.
- **Ghost lines.** Reflections of the dash in the windshield are much dimmer than real paint: lines under a
  third of the brightest line's contrast are dropped. Short lines sitting inside your lane, between two long
  lines, are dropped (nothing is painted inside a lane).

### Daylight cab view (clip at 7:08:20)
- The phone in that footage shakes on its mount, so the dash never looks frozen. Added a second dash clue:
  in a car the bottom of the picture is road or your own dash, so whatever isn't ground below the lowest
  ground is dash (daylight only).
- From far back in a cab the scene AI calls the **whole view** "car". When that label floods the picture it's
  ignored for lanes (real cars still come from the object detector).
- Lines must point at the vanishing point: a windshield pillar's bright edge was being taken as a lane line.
- A geometry-free line search finds the horizon even when the tilt guess is far off.
- Still weak here: the dash edge in this specific view. Next on the list.

### Video files
- Stepping through a video flashed the camera view black between steps. Fixed: the last frame stays up.

### New: reading signs on the phone
- On-device text reading (Tesseract, open source, bundled in the app, runs in its own worker so the camera
  never stutters). Each sign is re-read as it gets bigger, keeping the best read.
- Turns words into names: "Speed limit 65", "Exit 182", "Mile marker 140", "Stop", "One way", route numbers, street names.
- Test: speed limit sign 60 px tall → "Speed limit 65" in 0.3 s; green guide sign → "Exit 182 · Castle Rock".
- The 3D map draws each sign's face with what it says (speed limits drawn as SPEED / LIMIT / 65), at its
  measured height; big guide signs on two posts.
- Read signs flash on the camera view ("Sign reads: Speed limit 65").

### New: traffic lights and how they're built
- From the object detector's box: stacked up or across, number of lamps, which lamp is lit and its colour,
  and whether it hangs over the lanes (mast arm / span wire) or stands on a pole at the roadside.
- At night the housing is invisible, so lit green lamps are found directly (small, intense green spots near
  or above the horizon). Red/yellow are not used alone yet: streetlights, shop signs and tail lights fooled it.
- 3D map: the pole at the roadside with the arm reaching over the lanes, the housing with its lamps, the lit one glowing.

### Phone on the dash called a "Sign"
- Signs that stay in the same spot of the picture while driving (real signs drift past) and anything sitting
  on the dash edge are no longer signs.

### Later in the night
- **Yellow lines at night.** Yellow is now judged by the stripe's average colour (little blue compared with red
  and green), so dim yellow paint close to the truck counts. The yellow centre line went from ~50% of its
  dots recognised as yellow to 80–95%; white lines stay at 0%. Yellow mapped on the night clip: 45 m → 283 m.
- **Lane line choice.** Dots right in front of the hood count less (reflections live there); the longest,
  best-supported line is the reference for "parallel"; yellow lines aren't dropped as "too faint" (yellow paint
  is darker than white).
- **Stopped at a light.** When the whole outside view stands still, the dash detector stops learning
  (otherwise the road ahead looked like dashboard).
- **Daylight cab view: own lane found 38% → 81% of the time.** By day the cab (dash, pillars, roof) is much
  darker than the road and sky, so it's traced as the dashboard/pillars directly. Gauges and phone screens
  are small bright gaps that don't break the trace.
- **Road surface.** Between two lane lines one lane apart is road, even when the scene AI can't tell at night.
  Road mapped on the night clip: 10 m² → 570 m².
- **Camera at 1080p** so signs have enough pixels to read (a speed limit sign at 30 m goes from 18 px to 27 px
  wide). The object detector still gets a small copy, so it's no slower.
- **Your own cab** filling the whole picture is no longer reported as a truck ahead.
- Note: signs in the test video are only 5–15 px (it's 360p), so sign reading was tested on drawn signs
  (speed limit 60 px tall → "Speed limit 65", guide sign → "Exit 182 · Castle Rock", 0.2–0.6 s each).

## 08:50 UTC — sign reading
- Fixed: guide signs at some sizes read as nothing. The contrast stretch clipped the top 3% of pixels, and white letters can be less than that, so the letters turned the same white as the background. Now it clips 0.5%.
- A failed read is retried once at 2/3 scale before giving up.
- A sign whose only readable text is 15–85 (multiple of 5) is labelled as a speed limit (far-away speed signs).
- Test signs: 9 of 9 read (was 7 of 9). Night dash trace across the dark area under the gauges also committed.

## 10:40 UTC — horizon re-lock + camera height from strong lines
- Worst clip was c01 (26%): the horizon locked on bad readings in the first second, then rejected every correct reading as an outlier. Now rejected readings are kept; if they agree with each other it re-locks onto them.
- Camera height came out 3.6–4 m (truck is ~2.5) because short ghost streaks near the middle were taken as the own-lane lines. Height now uses only well-supported lines (≥ half the best support, ≥ 10% of picture height).
- Own lane found: c01 26→57, c02 41→58, c03 53→63, c12 ~42→68, c09 (day) 81→83; c05 62→58, c11 37→33 (noise range).
- Sign reader: drops fragments like "Fas" / "4" unless they are a known sign.

## 14:40 UTC — c11 (side-window reflections), tried and reverted
- c11 (33%) is a curved side-window view with the cab interior reflected over half the glass; lines get found on the reflections and the horizon sits ~9% too high.
- Tried a looser horizon re-lock (15 readings, 60% agreement): c11 34%, c01 55%, c12 59% — no gain, reverted.
- Next: reject lines whose vanishing point disagrees with the road's (reflections converge elsewhere), and mask the reflected cab panel like the dash.

## 20:10 UTC — new AI models, clean feed, drive pack
- **Clean camera feed.** No blue tint or coloured overlays any more; only lane lines, signs and signals are drawn. The old overlays are behind "AI debug overlays" in settings.
- **Scene AI swapped to a street-trained model (SegFormer-B0, Cityscapes).** Fixed old class numbers left over from the previous model (it was treating "traffic light" as road).
- **Lane AI added (TwinLiteNet, MIT licence).** It runs on two views of the road per frame; paint it can't see is vetoed, and paint it clearly sees overrides the scene AI, which at night calls the lit road ahead a "truck". Faint dashed lines at night are kept when the lane AI confirms them.
  - Own lane found (12 s per clip): c01 night 57→98%, c09 day 83→99%, d01 dusk 26→66%, c12 night 68→68–85% (the test video stalled for part of the run).
- **Double yellow** is detected as two stripes and drawn as two lines; a broken stripe (passing zone) is drawn dashed.
- **Phone on the dash no longer called a traffic light.** A signal must be above the horizon and must not ride along with the car.
- **Sign reading now uses PaddleOCR (PP-OCRv6 tiny, Apache 2.0).** Test signs read 16 of 20 (Taco Bell, Exit 182 Castle Rock, No turn on red, Lincoln Ave, Speed limit 45) in 30–130 ms each; Tesseract took seconds. Each read line and its position on the sign is kept, and the 3D sign is lettered the same way. Tesseract stays as a fallback.
- **Drive pack:** continuous video (optionally with sound) plus GPS, compass/orientation, motion sensors and per-frame results, exported for analysis.
- Buildings are no longer mapped.
- **Map post-processing merged** (helper's branch). Lane markings in the 3D map are now continuous lines, dashed where the paint is dashed, instead of dot clouds. The road surface is built from the camera picture, and the route follows the curves read from the lane lines. Signs and lights are merged to one object each. An "Improve map" pass runs after each drive and fills gaps where common sense allows. The other direction of a road is mirrored only on confirmed two-way roads. OpenStreetMap is used for a highway lane-count check only, and only after the drive.
  - Merged code: c12 88%, d01 79% own lane found, no errors.

## 21:30 UTC — road markings, US sign database, signs on mast arms
- **Road markings.** After a drive, the Improve-map pass straightens the road photo along the route (10 cm per pixel, ±12 m) and finds paint that isn't a lane line. It then sorts it into arrows (straight, left, right and combinations), words, stop lines, crosswalks (ladder or two lines), hatched/chevron areas and painted route shields. Words and shields are read with PaddleOCR (letters are un-stretched first), e.g. "ONLY", "Interstate 25". They're drawn in the 3D map as clean paint and exported in GeoJSON.
  - Drawn test road: 9 of 9 markings found, classified and read, in about 20 ms per 100 m.
  - Real clips (360p): d01 went from 25 false markings to 0 after adding these rules:
    - arrows need a head at least 2.2× the shaft width;
    - arrows, words and shields must sit mid-lane, never on a lane line;
    - shields must be at least 1.5 × 0.9 m with a number read on them;
    - hatched areas need 3 or more parallel stripes;
    - at night, nothing is trusted in your own lane (the headlight beam).
  - Not yet seen on a real marking: the test clips are too low resolution. The phone's 1080p drives are the real test.
- **US sign database (MUTCD), signdb.js.** About 95 standard signs (stop, yield, speed limits, no turn on red, no U-turn, one way, do not enter, signal ahead, lane ends, school, road work, exits, shields, street names, services) with their codes, shapes and colours. The read words pick the best match, and the longest phrase wins ("EXIT ONLY" over "ONLY").
  - Everything else with real words is kept as a business sign; close misreads of common chains are corrected ("STARBUCKE" → Starbucks). A green, yellow or blue sign is never called a business.
  - 27 of 27 test phrases matched correctly.
- **3D signs in their real shape**: octagon stop, downward triangle yield, diamond warnings, pentagon school, round, shield, pennant and crossbuck. Each has its real colours, the words as read, and a grey back. Business signs stand on a tall pylon.
- **Signs on signal mast arms.** A sign 2.6 m or higher within 3.5 m of a signal's mast arm (no turn on red, no U-turn, street names) is hung from the arm instead of floating on its own post.

## Dec 18 evening — intersections, roundabouts, sidewalks, dividers
- **Intersections (intersections.js).** After a drive, the Improve-map pass looks for junctions. Evidence:
  - sharp turns (45° or more within 30 m);
  - stretches where all lane lines along the road stop (cross-street lines don't count);
  - stop lines and crosswalks;
  - traffic lights (3 or more count strongly);
  - stop signs.
- **Shape.** Each junction gets its shape from the ground grid:
  - Centre: the paved point farthest from any curb. With 3 or more signals facing different ways, it starts from the middle of the signals.
  - Legs: directions where a 6 m strip is road. Cars and unseen ground don't count against it. A side street within 15° of square is snapped square.
  - Width of each leg, measured across it.
  - Curb corners.
- **Unseen legs.** A signal head's facing adds a leg. At a signalized junction, a square direction that was never seen becomes an "inferred" leg. A direction seen and not road stays closed, so a signalized T stays a T.
- **Grouping.** Every signal and stop sign within 45 m is grouped onto its junction, which is then called signalized, stop-controlled or uncontrolled.
- **Roundabouts.**
  - A steady left-hand arc (8–40 m radius) with a circle fit gives the centre and radius.
  - A short arc counts only with the right swerve in and out, so a plain left turn is never taken for one.
  - Legs come from the road seen around it.
- **Lines inside junctions.** Lines the gap filler carried across a junction are cut; paint actually seen there is kept and tagged as a guide line.
- **Test results:**
  - Four-way with 3 lanes each way, driven straight, right and left, with 0, 8 and 16 cars hiding the view, day (24 m ground reach) and night (11 m): 18 of 18 four-way with all 5 signals, legs at exactly 0/90/180/270°, centre within about 5 m.
  - Must-not-find cases are clean: gentle bends, a highway off-ramp, a highway curve with an overpass gap, and a plain left turn.
  - Tests are in tests/.
- **Sidewalks.** In daylight the sidewalk class now reaches 40 m from the car (30 m side window, 25 m walking), so sidewalks across a wide road or down a side street register. After the drive, continuous sidewalk strips are traced along each side:
  - curb offset and width;
  - driveway gaps bridged;
  - ended at side streets.
  - Drawn test street: centre within 0.15 m, width within 0.3 m.
- **Dividers.** Where walls and barriers meet the ground is recorded each frame. After the drive these are traced:
  - concrete (Jersey) barriers between directions;
  - edge barriers;
  - raised medians, meaning a grass, plant, rock or concrete strip with the other direction's road beyond, on the left.
  - Drawn test: centre barrier within 0.1 m, median centre within 0.15 m and width within 0.7 m, edge barrier within 0.1 m.
  - Drawn in 3D as a real Jersey profile or a curbed strip, and exported.
- **Videos: stopped in traffic.** Videos have no speed. When the view ahead stands still for most of 2 s, the car is now treated as stopped (no fake distance), and it ramps back up when moving. On the daytime four-way clip, 14 s of waiting at the light had become 150 m of fake road.

## Dec 18 night — walking mode rebuilt from the live walk upload (cul-de-sac + boulevard)
What the upload showed (95 frames, iPhone, walk mode):
- The scene AI labelled the concrete sidewalk under the walker "road" (sidewalk was 1–10% of the picture), so the
  sidewalk and cul-de-sac were mapped as road.
- The lane finder took sidewalk joints and edges as lane lines (34,505 junk paint votes); the real white edge
  line and yellow centre on the boulevard were missed, and walk mode never turned votes into lines at all.
- The start of the recording drew a 7.5 km fake walk: a stale position from an earlier map slid toward the GPS.
Fixes:
- walk.js `surface()`: per-cell brightness from the scene-AI input; the light paved area joined to the bottom of
  the picture is relabelled sidewalk (Otsu split, 128 fallback). Asphalt past a curb, rocks or grass stays road.
- Walking lane paint (both the brightness scan and the lane AI) only counts on road; reach 25 m.
- walk.js `gridLines()`: robust straight-line fit of the paint votes → perfectly straight white/yellow lines,
  dashed by coverage (needs 2+ dashes), double yellow split into its two stripes. Runs in walk-worker.js.
- walk.js `curbs()`: road↔sidewalk/grass/rock edges traced into curb lines (grey, raised, never paint);
  straight pieces made exactly straight, curves smoothed, split at corners.
- World.findWalkBulbs(): a 70°+ steady turn on an 8–25 m circle with road inside = cul-de-sac bulb; curb circle
  from where the sidewalk starts; bulb paved round, curb ring (unseen part flagged inferred). Street corners are
  rejected (road must be seen inside the turn).
- Walking sidewalk strip: from the sidewalk cells across the (smoothed) walk; one width per run (30th
  percentile, 1.2–2.2 m); exactly straight where straight. Drawn as tan slabs, 15 cm, curb faces, joints every 1.5 m.
- GPS: a position > 40 m (or 3× accuracy) from a fix snaps to the fix.
- Lens auto-correction is now off by default (it ran away to k1 = 0.75 on day07).
Checked: tests/walk_lines.js (synthetic lines, double yellow, curbs, cul-de-sac, surface) passes; ix tests pass;
replay of the uploaded walk renders a round paved cul-de-sac with curb, tan slab sidewalks, no corner false bulb.
Not checked: new lane paint on a real walk video (the upload has stills only).

## Our own lane model ("slim v2") replaces EgoLanes
- 10 MB instead of 104 MB. EgoLanes' encoder kept, new 1.2 M decoder trained on EgoLanes' answers, the user's drive frames and hand-marked paint (comma10k). Scripts: tools/slim_lanes.
- User's 3 labelled frames (held out): F1 0.57 (EgoLanes 0.50, TwinLiteNet 0.30). Only three frames, so weak evidence; the setting was also chosen partly on them.
- Held-out hand-marked photos, first 60: 0.91. Same exam on 100: EgoLanes 0.69, TwinLiteNet 0.71. These photos are the same kind it trained on, which favours it.
- Desktop Chromium, all models loaded: 1,491 MB -> 788 MB; everything loaded 16.7 s -> 6.0 s. Not measured on an iPhone.
- Clip replays: c12 (night) clean. d01 (dusk, hand-held truck clip): almost no lines on screen and a thin map, same with EgoLanes, so the fault is after the model. Open.
- `?full` in the address loads the old EgoLanes to compare.

## Horizon, aim and camera height from the lane model
- CALIB.fromLane: where the left and right line of your own lane meet = horizon point; how far they spread = camera height. Middle of the last 60 looks.
- User's two Dec 18 drives, 200 stored frames: a horizon in 76 of them, 5-95% spread about 2 degrees (the tilt the app had recorded: about 10). Height median 1.24 and 1.28 m (recorded: 1.4-2.6 m).
- Lane model looks age by the video's clock on recorded video. They used to expire mid-frame on slow machines, and lines were then dropped as faint. Earlier replays were hurt by this too.
- A long clear yellow line on the left is no longer dropped as a faint ghost. Near-black asphalt no longer turns white paint yellow.
- Double yellow judged only on rows near enough to split two stripes. Yellow arrows and arrows lying on a lane line are dropped.
- Replays, 8 s each (before = the new lane model without these fixes): c12 yellow 195 -> 308 ft, white 320 -> 491 ft, false bend gone. c03 (horizon fix only -> all fixes) 686 -> 1,200 ft.
- New tests: tests/lane_horizon.js, tests/lines_iphone.js (needs the local server).
- Open: d01 (wide truck-cab shot) still gets no horizon; two doubtful arrows on c03; dashed highway lines drawn solid on the small clips; c12's double yellow drawn single (640 px wide video); some line drawn beside its paint by a few inches.

## Lines on their paint, dashes, passing zones, arrows
- Making lines parallel turned them about the car, which swung far ends off the paint. Now about the middle of the seen stretch, and a well-seen line keeps its own direction.
- Dash test: the lane AI's points in the gaps only count where the picture is really brighter.
- Double yellow: judged from real stripes and the voted colour; let go of slowly (the broken stripe leaves view every 12 m).
- Blue cast correction only softened for bluish black asphalt (warm light had made a white dash yellow).
- Arrows over 5.8 m or pointing three ways are dropped.
- tests/lines_iphone.js now adds a lane model that bridges gaps, and checks lines within 0.2 m at 15 m. 8/8.
- Open: on c03 (640 px, highway speed, motion blur) most dashed lines still map solid; one doubtful arrow; a phantom traffic light from something lit in the cab; c12 double yellow drawn single.

## The crash, found (Dec 24)
- The phone's own reports said `webgpu: true, backend: cpu`. The graphics build of the AI engine calls requestAdapterInfo,
  which browsers removed, so it always fell back to the CPU, but it had already loaded the big "jsep" program.
- Safari's compiler never finishes with that program. Measured with the whole app live in WebKitGTK 2.52 (Safari's
  engine) in the iPhone's state: 1.4 GB after loading, 4.4 GB after 80 s of driving, still climbing. An iPhone tab is killed near 2 GB.
- It also put every model in one queue, so the lane model waited for the sign model (one answer every ~4 s; answers
  older than 1.2 s are thrown away, so live lines mostly ran without the lane model).
- Fix: only the plain engine build is loaded. Same test: flat at 1.5 GB, ready in 12 s instead of 25 s.
- Test method kept: WebKitWebDriver + a server that feeds a road video as the camera.

## The AI really on the graphics chip, and one engine for each job (Dec 24)
- engine.js + ai/: every phone starts on the processor (plain build). Where Safari can run the graphics build without the
  crash (WebGPU + JSPI), each model moves over once it gave the same answer on a test picture and was faster. If graphics
  hangs or takes the page down, the app goes back to the processor by itself.
- Car finder converted to the same engine (338 of 338 boxes the same). The old engine files are gone.
- Safari's engine, whole app live: 1.05-1.3 GB, models ready in about 6 s.

## Motion sensors, and a live test with a known road
- nav.js: GPS + gyroscope + accelerometer. Position between fixes, true tilt while braking and turning (within 0.5 degrees;
  the browser's own tilt is off by up to 5).
- tests/live: a made-up drive whose every line and sign is known is played to the whole app in real time (camera, late GPS,
  sensors), and the map is marked against the truth. SLOW=5 slows every clock, so the AI is as fast as on a phone.

## New line tracker (road.js)
- One road, all lines parallel, one distance per line. It holds in bends and lane changes, knows dashed from solid, single
  from double, passing zones, and where paint stops. The ends of dashes, seen again and again while the car drives up to them,
  tell the camera's true height (within 1%), so distances no longer rest on a guessed lane width.
- Map builder: lines are joined by their number; a line stops where the road was seen bare and is only carried on where a car hid it.
- Marks on the made-up drive after clean-up, day: double yellow 96% found, dashed 94%, edge line 96%, far dashed 94%, far edge 93%;
  9-24 cm off; colour and type right every time. Night: 97, 95, 97, 96, 91%. Before: 71, 90, 70, 47, 0% (at real speed, so not quite the same test).
- Open: curbs are mapped as white edge lines; signs are mostly missed on this drive; signals 3 m off, some doubled.
- Not tried on a real iPhone yet.

## Line tracker on the user's own drives, and signs in the right place (Dec 25)
- One odd look can no longer bend the whole road: a look that does not match its own strong paint is thrown away, two in a row
  and the tracker starts looking again. Lines hidden behind cars are kept, lines nobody has seen for 15 m are not drawn.
- On the user's drives, of the lines beside the car that the lane AI clearly sees: 31% drawn before, 84% now by day; 44% -> 89% at
  night. This is agreement with the lane AI on separate photos, not a measurement against true lines.
- Memory in Safari's engine: levels off at about 1.5 GB in 9 minutes, no crash in 15 minutes of runs.
- Signs and lights: the finder now gets two full-sharpness squares instead of the squeezed picture. On 60 real road pictures
  it finds 87% of the signs instead of 31%, and 80% of the lights instead of 57% (truth = the same finder on a sharper original).
- things.js: a sign's or light's place, height and size come from all looks at it together. Made-up drives: 318 of 320 placed,
  half within 0.6 m. A thing is only shown once looks from different places agree and it was not missing where it should be seen.
- Whole-app test drive, day: 4 of 6 signs, both lights (0.1 and 0.8 m off), no phantom ones; before: 1 sign, lights 4-11 m off,
  about 9 phantom lights. Night: both lights (0.7 and 2.3 m), no sign yet. The finder is weak on this drive's drawn signs.
- Not tried on a real iPhone yet.

## Lane model v3, real road edges, official sign faces, a new map view (Dec 25)
- Lane model v3 (same size and speed as v2) also sees the road, the road's edge, vehicles and the own car. On 400 held-out hand-marked
  photos: lines 94.0% (v2 93.5%), road 96%, own car 97%, vehicles 87%, road's edge 82%.
- Curbs and pavement ends come from what the camera sees, metre by metre, never from a guess: the edge stops where a street opens or
  nothing was seen. Clean-up joins a curb over a stretch the phone could not see (up to 80 m), unless the road was seen to be open there.
- Fewer false lines: a line needs road on its near side; a light strip half a metre wide is a concrete gutter, not paint; a faint echo
  beside a clear line and a far line seen only a few times are not drawn. In the dark an edge only counts when the model is sure.
- Whole-app test drive after clean-up, day: lines 94-96% found, 7-10 cm off (before 95-97%, 7-16 cm); 371 ft not real (before 1,476).
  Right curb 78%, left curb 14%: an upright phone hardly ever has the left one in the picture. Night: lines 92-96% (far left 77%),
  right curb 92%, both lights, 633 ft not real.
- Signs: known signs are drawn from the official drawings (1,082, public domain) and their true width makes the distance better.
  The label page has a picker with all of them. The finder still misses most of the drawn signs of the test drive: 3 of 6 by day, none
  at night. An own US sign finder is being trained.
- Map: one road surface. Asphalt, lines and posts take their height from the driven way, level from edge to edge; before, the ground
  model hid lines under the asphalt on hills. Camera behind the car, asphalt as far ahead as the lines go, sign faces as signs from above.
- New tests: tests/map_edges.js, tests/road_surface.js, tests/live/mapview.js and mapshow.js (pictures of the map to look at).
- Safari's engine, whole app: ready in 6 s, 1.35 GB after 90 s. Not tried on a real iPhone yet.

## Long drives, saving that cannot lose a map, a cleaner map after the drive (Dec 25)
- Long drives: the map is saved in pieces (store.js), drawn in 125 m squares, and the clean-up works through the new stretch only. Made-up
  48 km drive: the clean-up's steps take about 1 s each; a save blocks the page for 3 ms at most. 45 minutes in Safari's engine without a crash.
- An independent review of this work found 11 bugs, three of which could erase a saved map (hiding the page while it was still loading was enough).
  All fixed, each with a test: tests/saving.js, restart.js, way.js, many_drives.js, drawing_memory.js. A full phone now says so and keeps the map.
- Camera delay: the app learns how old the camera picture is (to about 10 ms) and matches it with the motion sensors of that moment. The camera's
  height and tilt are remembered for the next start.
- Line tracker: far paint of one look shares one error, so faint far paint at night cannot bend the road any more; if the paint lies one lane off, the
  look is fitted again without the old bends. 32 made-up drives: road lost in 0 (before: 3 of 24).
- Clean-up: every line is held at one distance from the road's shape; dashes are joined over up to 160 m where the other lines show the way; the same
  street driven twice gives one set of lines; a two-way road is confirmed by cars coming the other way.
- Beside the road: sidewalks, side streets and the pavement's end come from the ground map, and only where road turns into something else within 2 m.
  The far side of a wide road is smeared (the upright phone only sees it from far away), so nothing is drawn there.
- Whole-app test drive after clean-up, day: lines 94-97% found, 4-12 cm off, 0 ft not real (before: 94-96%, 371 ft). Night, two runs: 93-97%, the
  far left one 78% and 96%; 52 and 3 ft not real (before: 92-96%, 77%, 633 ft). Sidewalk on the near side 95% found by day, none at night.
- On the user's own drives, of the lines beside the car that the lane AI clearly sees: 82% drawn by day, 87% at night (before 85% and 88%; that difference
  is about 10 of 343 lines, close to noise).
- Open: at night none of the test drive's 6 signs is found (the finder scores them too low), by day 3 of 6. The right curb is drawn 20-40 cm too far in: the
  lane AI sees the seam of the concrete gutter. Driving a street a second time still draws it beside the first when GPS is off (lock.js is not switched on).
- Not tried on a real iPhone yet.

## Signs are recognised, not only found (Dec 25)
- New: an own sign matcher (match1.onnx, 3.6 MB, about 50 ms a picture on this machine). It compares a cut-out sign with all 1,085 official drawings and also says
  "no sign", "other sign", "back of a sign" or "light". All looks at a sign are added up, the sharp ones count more; the words read off it have a say too.
- Because it can tell a sign from a tree, unsure finds of the sign finder may now count. Whole-app test drive: at night 5 of 6 signs (before 0), by day 6 of 6
  (before 3), all speed limits right. On 71 hand-marked road pictures: 70% of the signs found with 26 false ones; the finder alone 57% with 29.
- A sign that is in no catalogue wears its own photo in the 3D map, cut to its outline, with an amber rim. Its picture is kept up to 224 pixels wide (before 112).
- Camera view: a recognised sign shows up as its official drawing for some seconds; the speed limit in force stands beside the speed. Unsure looks are no longer boxed.
- Checked: tests/signmatch.js, signmatch_page.js (18 signs, 16 to 44 pixels, mirrored ones too: all right), saving.js, things.js; whole app in Safari's engine for a minute
  (1.2 GB). README rewritten; licence notes for the scene and car models added (the scene model may not be used commercially).
- Not tried on a real iPhone yet.

## Streets without paint, signs read right, fewer false lines (Dec 25)
- Streets with no painted lines: the way the phone points is found from what runs along the road (curbs, gutters) once the car has driven past it, after
  about 50 m. Curbs are measured from close by along the way driven (curbs.js) instead of guessed from far away. Made-up hilly street: right curb 87% found,
  18 cm off, left 52%, 24 cm. The left one is only in view from 20 m off with the phone upright.
- A line that was shown for a moment and turns out to be a seam or a gutter is taken off the map again. On the user's own drives, of the drawn lines 5.6% by day
  and 9.4% at night have nothing under them (before 7.6% and 19.2%); lines followed 81.5% and 85.7% (before 83.2% and 88.3%, the same within the spread).
- Hills: the tracker follows the road up and down. The dip of the car's nose when it brakes is learned and no longer taken for a slope.
- Signs are read from their sharpest pictures and several readings vote. Whole-app test drives: town by day all 6 signs and both lights, at night 8 of 9,
  highway 7 of 8 with their numbers, street 5 of 5. A red sign is a stop sign only if neither its words nor its looks say otherwise.
- Words: a misread letter is still put right ("SPEED LMIT 40"), but the 1,100 real words that lie next to a word on traffic signs are left alone (or "COFFEE SHOP"
  reads as a stop sign and "WOOD ST" as a food sign). "BUS STOP" is no stop sign any more. New: speed hump, "your speed" displays, load, height and time limits, horses.
- An independent review found four bugs in this version before it went live, all fixed and each with a test now: a minute at a red light could take poles off the map, even those of earlier drives
  (tests/standing.js); shop names as signs (tests/signwords.js); after the phone was turned in its holder, a start at highway speed kept the old aim and put signs in
  the wrong place (tests/aim_start.js); the check of poles took a tenth of a second every two seconds after an hour's drive, now 2 ms.
- Test roads: a highway with traffic, hills and an exit, and a street without paint, besides the town (tests/live).
- Checked: 17 tests without and 11 with a browser, start-up in Chrome, 70 s in Safari's engine (1.3 GB at most),
  the whole app through the town by day: lines 96-97% found, 8-10 cm off, 59 pictures a second, all 6 signs and both lights right.
- Open: poles, boxes and hydrants on hilly streets are mostly missed; the concrete wall and the guardrail of the highway are not drawn; false lines on the highway
  (about 1,000 ft in a mile). Not tried on a real iPhone yet.

## The iPhone's own sensors do much more, a wide camera, every arrow (Dec 30)
- Speed: accelerometer and GPS together. What an iPhone calls its speed is the mean of the last two seconds (0.8 s old, measured on a real drive); that delay is known now, learned
  for each phone and remembered. Between two looks of the AI the car moves on the map the way the sensors feel it, so nothing jumps while braking.
- Tilt: Safari lets motion readings wait in line while the page is busy and then hands them over all at once. Each one gets back the moment it was taken at: the tilt on a busy page is 0.06 degrees
  off instead of 0.52. A picture's tilt and place are asked for again once the AI has answered. The phone's height, tilt, lean and aim are measured from the road's own surface (plane.js).
- A car that stands stays put on the map, whatever GPS says. Stop lines and crosswalks were on it twice.
- New in Settings: **Back camera: Wide**, the iPhone's second lens. It sees curbs, arrows and sidewalks from closer by. The app measures the lens itself, from turns (lens.js).
- The finished map comes from the road laid out flat (carpet.js): every answer of the lane AI is laid down once the car has driven through what it showed. On a real street in San Francisco the finished map
  finds 67% of the paint instead of 41%.
- The line tracker cannot slip over by half a lane any more, follows no yellow line onto white dashes, and starts afresh when another road explains the paint far better.
- An independent review of the finished map found 12 faults, all fixed, each with a test: among them lines drawn across side streets and an older map pulling new lines off their place.
- Curbs, sidewalks, walls, poles and boxes are placed by the slope the car really drove. No sidewalk on the road's own lanes.
- Whole-app test drives (made-up roads whose true map is known), before and now:
  - town by day: every line 94-96% found, 4-12 cm off; all 6 signs and both lights; 6 to 8 of 8 arrows; stop line and crosswalk within half a metre
  - town at night: lines 94-97% (the far left edge 73%), 8 of 8 arrows, 7 of 8 signs and lights
  - highway: lines 94-97%, 3-7 cm off; false lines 226 ft in a mile (before about 1,000); concrete wall 99% and guardrail 63% (before: not drawn at all); 3 of 3 arrows; 7 of 8 signs
  - street without paint: right curb 93%, left 83% (before 87% and 52%), 14 and 17 cm off; all 5 signs; the stop line
  - town with the wide camera: 8 of 8 arrows, all signs and lights, left curb 67% (normal camera 14%)
- Your own two drives: 82.5% of the lines followed by day and 87.6% at night (before 81.5% and 85.7%); 5.2% and 10.4% of what is drawn has nothing under it (before 5.6% and 9.4%).
- Nothing stands on the asphalt any more: a tree or pole that came out between the car and the curb goes behind the curb or off the map (tests/clearroad.js).
- Checked: `bash tests/all.sh` (37 tests), 8 browser tests, five whole-app drives, 12 km of memory test, Safari's engine.
- Open: hydrants and service boxes are still missed. In town the left curb is mostly missed with the normal camera, and behind the junction curbs come out 60 cm too near. Not tried on a real iPhone yet.

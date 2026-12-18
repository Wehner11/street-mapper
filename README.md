# Street mapper

A phone web app that builds a dark, Waymo-style 3D HD map as you walk or drive.
The camera view shows what the AI sees (sidewalks, road, lane lines, grass, mulch,
rock, trees, houses, poles, signs, cars and people), and the 3D map grows live on a
green contour-lined terrain.

Modes: walking, car (windshield), and side window (left or right). Night vision
turns on automatically in the dark.

Open the GitHub Pages link in Safari or Chrome on your phone (not inside another
app), press **Start mapping**, and allow camera, location and motion access.
The map is saved on the phone; use Settings to export GeoJSON or save a backup.

AI models: SegFormer-B0 (ADE20K) via ONNX Runtime Web, and COCO-SSD via TensorFlow.js.
Topography: AWS Terrain Tiles.

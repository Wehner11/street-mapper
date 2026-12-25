# Signs: how the drawings and the sign matcher were made

- `pack.py` makes the small drawings in `signs/` from the official ones (FHWA, public domain; vector files from whizy76/mutcd-svg, CC0).
- `left.py` adds the left-pointing ONE WAY and ONLY signs: the drawing mirrored, its words put back the right way round.
- `matcher.py` trains the matcher (`models/sl/match1.onnx`): a small network that gives a picture of a sign its likeness to each drawing.
  Its lessons are the drawings themselves: turned, lit, dimmed, smeared and shrunk to 10-95 pixels, on pieces of real road pictures.
- `matcher_export.py` adds the left-hand signs to the trained network and writes the ONNX file; `half.py` stores its weights in 16 bits.
- `teacher.py` runs the sign finder of the app over road pictures; `real_finds.py`, `real_rates.py` and `mark.py` measure on 71 of them, marked by hand,
  how often a find is a real sign, given the finder's score and the matcher's answer (the numbers in `signlib.js`, `SIGNLIB.real`).

Road pictures: comma10k (comma.ai, MIT licence). None of the user's own drives and none of their labels were used.
Run with `SIGN_WORK=<folder>`: it holds the drawings (`png/`), the road pictures (`real/`) and what the scripts write.

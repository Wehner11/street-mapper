# The official sign drawings, small enough for a phone: signs/<code>.png (one file a sign, loaded only when that sign is on the map)
# and signs/index.json: code -> [name, typical width in inches, height in inches].
#   python pack.py <drawings, longest side 288 px> <numbered drawings> <index.json of the source> <out folder>
import sys, os, json, glob, re
from PIL import Image
A, B, J, OUT = sys.argv[1:5]; J = json.load(open(J)); size = {**json.load(open(A + '/size.json')), **json.load(open(B + '/size.json'))}
BAD = {'R03-45A', 'OM01-03', 'OM04-03', 'R02-01', 'W13-01P', 'S05-01'}   # a broken file, doubles, and signs without their number
# what stands along ordinary US streets (MUTCD tables 2B-1, 2C-2, 7B-1: conventional road), where the source lists another size first
W = {'R01-01': (30, 30), 'R01-02': (36, 31.2), 'R01-03P': (18, 6), 'R04-07': (24, 30), 'R04-08': (24, 30), 'R06-02': (24, 30), 'R10-12': (30, 36), 'S01-01': (36, 36), 'S04-03P': (24, 8), 'M01-01': (24, 24), 'M01-04': (24, 24),
     'M01-05': (24, 24), 'M06-01P': (21, 15), 'M06-02P': (21, 15), 'M06-03P': (21, 15), 'M05-01P': (21, 15), 'R12-01': (24, 30), 'R15-01': (48, 48), 'R09-03': (18, 18), 'W10-01': (36, 36), 'W01-08': (18, 24), 'W01-06': (48, 24), 'W01-07': (48, 24), 'W13-01P': (24, 24)}
def typical(k):
    w, h = size[k]; b = k.split('_')[0]
    if b in W: return W[b]
    if b == 'R02-01': return (24, 30)
    if (J.get(b) or {}).get('shape') == 'diamond' and abs(w - h) < .5 and k[0] in 'WG' and not b.endswith('P'): return (42.4, 42.4) if w < 30 or w > 42 else (round(w, 1), round(h, 1))   # 30 inch sides
    return (round(w, 1), round(h, 1))
os.makedirs(OUT, exist_ok=True); I = {}; n = 0
for f in sorted(glob.glob(A + '/*.png')) + sorted(glob.glob(B + '/*.png')):
    k = os.path.basename(f)[:-4]
    if k in BAD: continue
    a = Image.open(f).convert('RGBA').quantize(48, method=Image.Quantize.FASTOCTREE); p = os.path.join(OUT, k + '.png'); a.save(p, 'PNG', optimize=True); n += os.path.getsize(p)
    b, _, num = k.partition('_'); name = {'R02-01': 'Speed limit ' + num, 'W13-01P': f'Advisory speed {num} mph', 'S05-01': f'School speed limit {num} when flashing'}.get(b) if num else (J.get(k) or {}).get('name', k)
    I[k] = [re.sub(r'\s+', ' ', name).strip(), *typical(k)]
json.dump(I, open(os.path.join(OUT, 'index.json'), 'w'), separators=(',', ':'), ensure_ascii=False); print(len(I), 'signs', round(n/1e6, 2), 'MB')

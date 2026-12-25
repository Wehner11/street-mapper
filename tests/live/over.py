# Lays a map over the pictures of the drive it was made from, to look at by eye: is every line where the paint is? For real roads, whose true map nobody has.
#   SAVE=m.json node tests/live/map.js real_town 10;  python over.py real_town m.json out.png [now|live|done] <seconds...>
#   now: what the app held at that moment, drawn as the camera view shows it. done: the finished map, through where the app thinks it was (heights: the way really driven).
import sys, json, os, numpy as np, cv2
drive, src, out, what = sys.argv[1:5]; at = [float(x) for x in sys.argv[5:]]; HERE = os.path.dirname(os.path.abspath(__file__)); DIR = os.path.join(HERE, '../../.wt/live', drive)
J = json.load(open(os.path.join(DIR, 'track.json'))); I = json.load(open(os.path.join(DIR, 'info.json'))); M = json.load(open(src)); P = np.array(J['P']); C = J['cam']; F, W, H = C['f'], C['w'], C['hpx']; D = np.pi/180
S = np.concatenate([[0], np.cumsum(np.hypot(np.diff(P[:, 1]), np.diff(P[:, 2])))]); row = lambda t: np.array([np.interp(t, P[:, 0], P[:, k]) for k in range(P.shape[1])]); h = M.get('h') or C['h']; HT = float(os.environ.get('H') or C['h'])   # (the finished map is in metres: it is laid over the picture with the true height; H=)
def px(f, r, u, pitch, roll, yaw):                                     # a point f metres ahead, r to the right, u up (level axes, straight ahead = the way the car goes) -> the picture
    x = r*np.cos(yaw) + f*np.sin(yaw); z = f*np.cos(yaw) - r*np.sin(yaw); c, s = np.cos(pitch), np.sin(pitch); y = -(u*c + z*s); z2 = z*c - u*s; X = x/np.maximum(z2, 1e-3)*F; Y = y/np.maximum(z2, 1e-3)*F; cr, sr = np.cos(roll), np.sin(roll)
    return np.stack([W/2 + X*cr + Y*sr, H/2 - X*sr + Y*cr], -1), z2
COL = {'y': (0, 210, 255), 'w': (255, 255, 255), 'c': (255, 0, 255)}
def draw(im, p, ok, col, dash, thick):
    n = 0
    for i in range(1, len(p)):
        if not (ok[i] and ok[i-1]): continue
        n += 1
        if dash and i // 4 % 2: continue
        a, b = p[i-1], p[i]
        if max(abs(a).max(), abs(b).max()) > 6000: continue
        cv2.line(im, tuple(int(x) for x in a), tuple(int(x) for x in b), (0, 0, 0), thick + 3, cv2.LINE_AA); cv2.line(im, tuple(int(x) for x in a), tuple(int(x) for x in b), col, thick, cv2.LINE_AA)
tiles = []; LEAN = lambda t: 0*t if os.environ.get('LEVEL') else np.interp(t, P[:, 0], BANK)
# the road leans too: what the camera leans slowly is the road's cross fall (the mount itself: MOUNT=<degrees>, 0 unless said)
k0 = np.exp(-0.5*((P[:, None, 0] - P[None, :, 0])/1.5)**2); BANK = (k0@P[:, 9])/k0.sum(1) - float(os.environ.get('MOUNT') or 0)*D
for t in at:
    i = min(I['n'] - 1, int(round(t*I['fps']))); t = i/I['fps']; im = cv2.imread(os.path.join(DIR, f'{i}.jpg')); r = row(t); s0 = np.interp(t, P[:, 0], S); z0 = np.interp(s0, S, P[:, 3])
    if what == 'now':
        q = min(M['seen'], key=lambda q: abs(q[0] - t)); po = q[3]
        for L in q[2] if po else []:
            f = np.arange(max(3.0, L[3]), max(3.5, L[4]), 0.5); y = L[0] + L[1]*f + L[2]*f*f; p, z = px(f, y, np.full_like(f, -po[3]), po[0], po[1], po[2]); draw(im, p, z > 1, COL['c' if L[8] else 'y' if L[5] else 'w'], L[6], 3 if L[9] else 1)
            if len(p): cv2.putText(im, f"{L[0] + L[1]*8 + L[2]*64:.1f}", tuple(int(v) for v in p[min(len(p) - 1, 8)]), 0, 0.8, (0, 255, 0), 2)
    else:
        PS = np.array(M['poses2' if what == 'done' and M.get('poses2') else 'poses']); k = int(np.argmin(abs(PS[:, 0] - t))); e0, n0, hd = PS[k, 1:4]; aim = r[6] - r[7]
        # heights along the way driven: the map's own way, matched to the true one by time
        s = np.interp(PS[:, 0], P[:, 0], S); zz = np.interp(s, S, P[:, 3])
        for L in M[what]['lines']:
            q = np.array(L['pts'], float).reshape(-1, 2); seg = np.hypot(*np.diff(q, axis=0).T); u = np.concatenate([[0], np.cumsum(seg)]); v = np.arange(0, u[-1], 0.5)
            if len(v) < 2: continue
            q = np.stack([np.interp(v, u, q[:, 0]), np.interp(v, u, q[:, 1])], 1); de, dn = q[:, 0] - e0, q[:, 1] - n0; f = de*np.sin(hd) + dn*np.cos(hd); y = de*np.cos(hd) - dn*np.sin(hd); m = (f > 2.5) & (f < 70) & (abs(y) < 30)
            if m.sum() < 2: continue
            W2 = PS[:, 1:3]; dw = np.diff(W2, axis=0); l2 = np.maximum((dw**2).sum(1), 1e-9); k2 = np.clip(((q[m][:, None] - W2[None, :-1])*dw[None]).sum(2)/l2, 0, 1); d2 = ((q[m][:, None] - W2[None, :-1] - k2[:, :, None]*dw[None])**2).sum(2); j = d2.argmin(1); kk = k2[np.arange(len(j)), j]; up = np.zeros(len(q)); up[m] = zz[j] + (zz[j+1] - zz[j])*kk - z0
            # (beyond the last place driven the slope goes on)
            last = np.array(PS[-1, 1:3]); fl = (last[0] - e0)*np.sin(hd) + (last[1] - n0)*np.cos(hd); g = (zz[-1] - zz[max(0, len(zz) - 12)])/max(1, s[-1] - s[max(0, len(s) - 12)]); up = np.where(m & (f > fl), zz[-1] - z0 + g*(f - fl), up)
            p, z = px(f, y, up - HT, r[8], r[9] - LEAN(t), aim); draw(im, p, m & (z > 1), COL['c' if L.get('curb') else 'y' if L.get('yellow') else 'w'], L.get('dashed'), 3)
    cv2.putText(im, f'{t:.1f} s  {s0:.0f} m  {r[4]:.0f} m/s', (20, 330), 0, 1.4, (0, 0, 0), 6); cv2.putText(im, f'{t:.1f} s  {s0:.0f} m  {r[4]:.0f} m/s', (20, 330), 0, 1.4, (255, 255, 255), 2); tiles.append(im[280:1300])
n = min(4, len(tiles)); rows = [np.hstack(tiles[i:i+n] + [np.zeros_like(tiles[0])]*(n - len(tiles[i:i+n]))) for i in range(0, len(tiles), n)]; o = np.vstack(rows); k = min(1, 2200/o.shape[1]); cv2.imwrite(out, cv2.resize(o, None, fx=k, fy=k, interpolation=cv2.INTER_AREA)); print(out, o.shape)

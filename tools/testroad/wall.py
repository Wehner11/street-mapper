# A concrete wall for the made-up highway: two real ones out of comma10k pictures (https://github.com/commaai/comma10k, MIT licence), laid out flat.
# (A plain grey wall was road to the scene AI; real ones it knows well.) The result stays on this computer (.wt/live/cars/wall.png).
#   python tools/testroad/wall.py <comma10k folder with imgs/> <out folder>
import sys,glob,numpy as np,cv2
D,O=sys.argv[1].rstrip('/')+'/',sys.argv[2].rstrip('/')+'/'; PX=110; HIGH=0.81; parts=[]
# picture, then the wall's corners in it: near top, near foot, far foot, far top; how long that piece is (m); on the right side of the road?
for name,q,long,right in (('8203',[(0,425),(0,524),(300,439.8),(300,392.3)],7.26,0),('5312',[(1163,459.2),(1163,566.5),(905,505.1),(905,441.3)],5.0,1)):
    im=cv2.imread(glob.glob(D+'imgs/'+name+'_*.png')[0]).astype(np.float32); W,H=int(long*PX),int(HIGH*PX*2)
    M=cv2.getPerspectiveTransform(np.float32(q),np.float32([(0,0),(0,H),(W,H),(W,0)])); p=cv2.warpPerspective(im,M,(W,H),flags=cv2.INTER_CUBIC,borderMode=cv2.BORDER_REPLICATE)
    m=p.mean((0,1)); p*=np.float32([168,176,180])/m; parts.append(np.clip(p,0,255))   # (the car's camera sees everything a little blue and dark)
    parts[-1]=np.clip(parts[-1].mean()+(parts[-1]-parts[-1].mean())*(0.75 if name=='8203' else 1.15),0,255)
w=np.concatenate(parts,1).astype(np.uint8); cv2.imwrite(O+'wall.png',w); print(w.shape,'metres',round(w.shape[1]/PX,2))

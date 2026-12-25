# Cars for the made-up test roads: real ones, seen from behind, cut out of comma10k pictures (https://github.com/commaai/comma10k, MIT licence) along
# their hand-drawn outlines. The cut-outs stay on this computer (.wt/live/cars), only this list is kept.
#   python tools/testroad/cars.py find <comma10k folder with imgs/ and masks/> <work folder>      candidates on two sheets (day.png, night.png)
#   python tools/testroad/cars.py cut <comma10k folder> <work folder> <out folder>                the ones picked below
import glob,os,sys,json,random,numpy as np,cv2
what,D,O=sys.argv[1],sys.argv[2].rstrip('/')+'/',sys.argv[3].rstrip('/')+'/'
outline=lambda m: np.all(np.abs(cv2.imread(m).astype(int)-np.array([0x66,0xff,0x00]))<12,2).astype(np.uint8)
if what=='find':
    M=sorted(glob.glob(D+'masks/*.png')); random.seed(5); random.shuffle(M); C=[]
    for m in M[:3500]:
        f=D+'imgs/'+os.path.basename(m)
        if not os.path.exists(f): continue
        g=outline(m); n,l,st,ce=cv2.connectedComponentsWithStats(g,connectivity=4)
        for i in range(1,n):
            x,y,w,h,s=st[i]
            if w<120 or w>420 or h<90 or x<4 or y<4 or x+w>g.shape[1]-4 or not 0.85<w/h<1.5 or s<0.74*w*h: continue
            C.append((float(cv2.imread(f).mean()),os.path.basename(f),i,int(x),int(y),int(w),int(h)))
    for name,L in (('day',[c for c in C if c[0]>75]),('night',[c for c in C if c[0]<45])):
        random.shuffle(L); L=L[:96]; json.dump(L,open(O+name+'.json','w')); S=np.zeros((6*150,16*120,3),np.uint8)
        for k,(lum,f,i,x,y,w,h) in enumerate(L):
            l=cv2.connectedComponents(outline(D+'masks/'+f),connectivity=4)[1]==i; c=cv2.imread(D+'imgs/'+f)[y:y+h,x:x+w]; c[~l[y:y+h,x:x+w]]=120
            s=min(116/w,130/h); c=cv2.resize(c,(int(w*s),int(h*s)),interpolation=cv2.INTER_AREA); r,q=divmod(k,16); S[r*150+16:r*150+16+c.shape[0],q*120:q*120+c.shape[1]]=c; cv2.putText(S,str(k),(q*120+3,r*150+13),0,0.45,(255,255,255),1)
        cv2.imwrite(O+name+'.png',S)
else:
    # number on the sheet: true width in metres
    PICK={'day':{1:1.88,5:1.88,7:1.9,9:1.78,12:1.88,16:1.79,21:1.82,25:1.98,27:1.8,29:1.9,34:1.85,38:1.8,40:1.85,42:2.0,43:1.8,50:1.95,51:1.8,55:1.85,59:1.9,62:1.9,72:1.84,76:2.0,80:1.93,35:2.45,84:2.4,15:2.45},'night':{2:1.82,4:1.9,5:1.85,8:1.85,13:1.85,19:1.85,20:1.9,22:1.8,23:2.55,17:2.55}}
    OUT=sys.argv[4].rstrip('/')+'/'; os.makedirs(OUT,exist_ok=True); info={}
    for name,P in PICK.items():
        L=json.load(open(O+name+'.json')); info[name]=[]
        for k,wide in P.items():
            lum,f,i,x,y,w,h=L[k]; f=os.path.basename(f); im=cv2.imread(D+'imgs/'+f); l=(cv2.connectedComponents(outline(D+'masks/'+f),connectivity=4)[1]==i).astype(np.uint8)
            # only the car itself: thin bits of others that touch it go
            q=cv2.morphologyEx(l[y:y+h,x:x+w],cv2.MORPH_OPEN,np.ones((9,9),np.uint8)); n,ll,st,_=cv2.connectedComponentsWithStats(q); b=1+int(np.argmax(st[1:,4])); m=(ll==b).astype(np.uint8); X,Y,W,H=st[b][:4]
            c=im[y:y+h,x:x+w][Y:Y+H,X:X+W]; a=cv2.GaussianBlur(m[Y:Y+H,X:X+W]*255,(3,3),0); cv2.imwrite(f'{OUT}{name}{k}.png',np.dstack([c,a])); info[name].append({'file':f'{name}{k}.png','w':wide,'h':round(wide*H/W,3)})
    json.dump(info,open(OUT+'cars.json','w')); print({k:len(v) for k,v in info.items()})

# signs with words whose arrow can point either way: the catalogue only has the right-hand one. Mirror the drawing, then put the words back the right way round.
import os; WORK=os.environ.get('SIGN_WORK','./sign_work/'); REPO=os.path.join(os.path.dirname(os.path.abspath(__file__)),'..','..','')   # WORK: folder with the drawings (png/), the road pictures (real/) and the results
import cv2, numpy as np, sys
S=REPO+'signs/'; P=WORK+'png/'
R={'R03-05':(.0,.66,1.,1.),'R06-01':None,'R06-02':None}
out=[]
for k in R:
    a=cv2.imread(P+k+'.png',cv2.IMREAD_UNCHANGED); b=cv2.imread(S+k+'.png',cv2.IMREAD_UNCHANGED); print(k,a.shape,b.shape); out.append(cv2.resize(a[:,:,:3],(300,int(300*a.shape[0]/a.shape[1]))))
h=max(o.shape[0] for o in out); cv2.imwrite('left_look.png',np.hstack([np.vstack([o,np.zeros((h-o.shape[0],300,3),np.uint8)]) for o in out]))
# ---- make them
import json, os
os.makedirs(WORK+'leftpng',exist_ok=True)
W={'R03-05':(.08,.92,.68,.93),'R06-01':(.095,.75,.31,.72),'R06-02':(.08,.92,.07,.62)}; J=json.load(open(S+'index.json')); L=[]
for k,(x0,x1,y0,y1) in W.items():
    a=cv2.imread(P+k+'.png',cv2.IMREAD_UNCHANGED); h,w=a.shape[:2]; b=a[:,::-1].copy(); X0,X1,Y0,Y1=round(x0*w),round(x1*w),round(y0*h),round(y1*h); b[Y0:Y1,w-X1:w-X0]=a[Y0:Y1,X0:X1]; cv2.imwrite(WORK+'leftpng/'+k+'L.png',b); L.append(cv2.resize(b[:,:,:3],(300,int(300*h/w))))
h=max(o.shape[0] for o in L); cv2.imwrite('left_look.png',np.hstack([np.vstack([o,np.zeros((h-o.shape[0],300,3),np.uint8)]) for o in L]))

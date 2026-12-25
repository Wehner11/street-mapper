# the app's own look (full-sharpness 640 squares along the horizon) at my hand-marked pictures: every find from 0.04 up, with the matcher's answer. -> app_finds.json / .npy
import os; WORK=os.environ.get('SIGN_WORK','./sign_work/'); REPO=os.path.join(os.path.dirname(os.path.abspath(__file__)),'..','..','')   # WORK: folder with the drawings (png/), the road pictures (real/) and the results
import sys, json, os, cv2, numpy as np
sys.argv=['x','no']; os.chdir(WORK); sys.path.insert(0,REPO+'tools/signs')
import onnxruntime as ort, mark
so=ort.SessionOptions(); so.intra_op_num_threads=1; S=ort.InferenceSession(REPO+'models/sl/signlight.onnx',so,providers=['CPUExecutionProvider']); M=ort.InferenceSession('match.onnx',so,providers=['CPUExecutionProvider']); nm=S.get_inputs()[0].name; A=[]; F=[]
for n,(f,tr) in enumerate(mark.T.items()):
    im=cv2.imread('real/'+f[:-5]+'.jpg'); J=json.load(open('real/'+f)); H,W=im.shape[:2]; bot=int(min(H,max(640,J['hz']+102))); y=max(0,bot-640); k=max(1,int(np.ceil((W-128)/512))); out=[]
    for x in ([int(round(i*(W-640)/(k-1))) for i in range(k)] if k>1 else [max(0,(W-640)//2)]):
        t=np.zeros((640,640,3),np.uint8); c=im[y:y+640,x:x+640]; t[:c.shape[0],:c.shape[1]]=c; o=dict(zip([q.name for q in S.get_outputs()],S.run(None,{nm:(t[:,:,::-1].astype(np.float32)/255).transpose(2,0,1)[None].copy()}))); sc=o['scores'].reshape(-1,2); bx=o['boxes'].reshape(-1,4)*640
        for q,c in zip(*np.nonzero(sc>.04)):
            cx,cy,w,h=bx[q]
            if w>384 or h>384 or cx-w/2<3 and x>1 or cx+w/2>637 and x+640<W-1: continue
            out.append([int(c),float(sc[q,c]),float(cx-w/2+x),float(cy-h/2+y),float(cx+w/2+x),float(cy+h/2+y)])
    out.sort(key=lambda b:-b[1]); keep=[]
    for b in out:
        if not any(a[0]==b[0] and mark.iou(a[2:],b[2:])>.5 for a in keep): keep.append(b)
    for b in keep[:60]:
        x0,y0,x1,y1=b[2:]; w=max(6,round(max(x1-x0,y1-y0)*1.22)); g=cv2.getRectSubPix(im,(w,w),((x0+x1)/2,(y0+y1)/2)); A.append([f]+b); F.append(M.run(None,{'x':cv2.resize(g,(64,64),interpolation=cv2.INTER_AREA if w>96 else cv2.INTER_LINEAR)[None,:,:,::-1].astype(np.uint8)})[0][0])
    if n%20==0: print(n,len(A),flush=True)
json.dump(A,open('app_finds.json','w')); np.save('app_finds.npy',np.array(F)); print('done',len(A))

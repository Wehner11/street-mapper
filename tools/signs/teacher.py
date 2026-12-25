# Labels for our own sign and light finder: the present finder looks at real road pictures (comma10k, MIT) at a higher sharpness than the
# phone has, and what it finds becomes the lesson. Saves the picture at the phone's scale (focal 1478) and the boxes in it.
#   python teach_s.py <which: f|eon> <from> <step> <out folder>
import os; WORK=os.environ.get('SIGN_WORK','./sign_work/'); REPO=os.path.join(os.path.dirname(os.path.abspath(__file__)),'..','..','')   # WORK: folder with the drawings (png/), the road pictures (real/) and the results
import sys, glob, json, os, time, numpy as np, onnxruntime as ort
from PIL import Image
which,a,st,out=sys.argv[1],int(sys.argv[2]),int(sys.argv[3]),sys.argv[4]; os.makedirs(out,exist_ok=True); so=ort.SessionOptions(); so.intra_op_num_threads=int(os.environ.get('TH','2')); S=ort.InferenceSession(REPO+'models/sl/signlight.onnx', so, providers=['CPUExecutionProvider']); iname=S.get_inputs()[0].name; names=[k.name for k in S.get_outputs()]
def run(im, thr):
    im=im.convert('RGB'); x=np.asarray(im if im.size==(640,640) else im.resize((640,640), Image.BILINEAR), np.float32).transpose(2,0,1)[None]/255; o=dict(zip(names, S.run(None,{iname:x}))); s=o['scores'][0]; b=o['boxes'][0]; W,H=im.size; r=[]
    for q,c in zip(*np.where(s>=thr)):
        cx,cy,w,h=b[q]
        if c<2 and w<=0.6 and h<=0.6: r.append([int(c),float(s[q,c]),(cx-w/2)*W,(cy-h/2)*H,(cx+w/2)*W,(cy+h/2)*H])
    return r
def iou(a,b):
    i=max(0,min(a[4],b[4])-max(a[2],b[2]))*max(0,min(a[5],b[5])-max(a[3],b[3])); A=(a[4]-a[2])*(a[5]-a[3]); B=(b[4]-b[2])*(b[5]-b[3]); return i/max(1e-9,A+B-i)
def nms(d,t=0.45):
    d=sorted(d,key=lambda a:-a[1]); k=[]
    for a in d:
        same=[b for b in k if a[0]==b[0] and iou(a,b)>t]
        if same: same[0][6]+=1
        else: k.append(a[:6]+[1])
    return k
def look(im, box, size, scale, thr=0.17):   # tiles over a band of im (box), each `size` px of im shown as 640; boxes back in im's pixels / scale
    X0,Y0,X1,Y1=box; r=[]; xs=[X0] if X1-X0<=size else [round(X0+i*(X1-X0-size)/(int(np.ceil((X1-X0-size)/(size*0.72))))) for i in range(int(np.ceil((X1-X0-size)/(size*0.72)))+1)]; ys=[Y0] if Y1-Y0<=size else [round(Y0+i*(Y1-Y0-size)/(int(np.ceil((Y1-Y0-size)/(size*0.72))))) for i in range(int(np.ceil((Y1-Y0-size)/(size*0.72)))+1)]
    for y in ys:
        for x in xs:
            for c,s,x0,y0,x1,y1 in run(im.crop((x,y,x+size,y+size)),thr):
                if (x0<3 and x>X0) or (x1>size-3 and x+size<X1) or (y0<3 and y>Y0) or (y1>size-3 and y+size<Y1): continue
                r.append([c,s,(x+x0)/scale,(y+y0)/scale,(x+x1)/scale,(y+y1)/scale])
    return r
F=sorted(glob.glob('../c10k/imgs2/*_f_*' if which=='f' else '../c10k/imgs/*'))[a::st]; t0=time.time()
for n,p in enumerate(F):
    o=f"{out}/{which}_{os.path.basename(p)[:-4]}"
    if os.path.exists(o+'.json'): continue
    im=Image.open(p).convert('RGB'); k=1478/(2648 if which=='f' else 910); P=im.resize((round(im.width*k),round(im.height*k)), Image.LANCZOS); hz=round(P.height*0.47); bot=hz+(150 if which=='f' else 170); top=max(0,bot-640)
    d=look(P,(0,top,P.width,bot),bot-top if bot-top<640 else 640,1)                                      # as the phone sees it
    if which=='f': y1=min(im.height,round(bot/k)); d+=look(im,(0,max(0,y1-900),im.width,y1),640,1/k)     # and 1.8 times sharper
    else:
        Z=P.crop((0,hz-240,P.width,hz+110)); q=1.6; Z=Z.resize((round(Z.width*q),round(Z.height*q)),Image.BICUBIC); d+=[[c,s,x0,y0+hz-240,x1,y1+hz-240] for c,s,x0,y0,x1,y1 in look(Z,(0,0,Z.width,Z.height),Z.height,q)]
    B=P.crop((0,top,P.width,bot)); B.save(o+'.jpg',quality=93); J={'w':B.width,'h':B.height,'hz':hz-top,'b':[[int(c),round(float(s),3),round(float(x0),1),round(float(y0-top),1),round(float(x1),1),round(float(y1-top),1),int(m)] for c,s,x0,y0,x1,y1,m in nms(d)]}; open(o+'.tmp','w').write(json.dumps(J)); os.replace(o+'.tmp',o+'.json')
    if n%50==0: print(which,a,n,len(F),f'{time.time()-t0:.0f}s',flush=True)
print('done',which,a,flush=True)

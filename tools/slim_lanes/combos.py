# best way to combine the 4 outputs; tuned on training-side pictures (names not ending in 9), checked on held-out ones
import sys,os,random,numpy as np; from PIL import Image; import onnxruntime as ort
R='/tmp/claude-0/s/547582387994/scratchpad/'
M=np.array([0.485,0.456,0.406],np.float32); S=np.array([0.229,0.224,0.225],np.float32); o=ort.SessionOptions(); o.intra_op_num_threads=4
N=ort.InferenceSession(sys.argv[1],o,providers=['CPUExecutionProvider']); E=ort.InferenceSession('../lm2/egolanes.onnx',o,providers=['CPUExecutionProvider']) if len(sys.argv)>3 else None
def dil(a,r=1):
    p=np.pad(a,r); q=np.zeros_like(a)
    for y in range(2*r+1):
        for x in range(2*r+1): q|=p[y:y+a.shape[0],x:x+a.shape[1]]
    return q
def runs(f):
    im=Image.open(R+'c10k/imgs/'+f).convert('RGB'); mk=np.asarray(Image.open(R+'c10k/masks/'+f).convert('RGB')).astype(int)
    m=Image.fromarray(((mk[...,0]>200)&(mk[...,1]<60)&(mk[...,2]<60)).astype(np.uint8)*255); b=((im.width-800)//2,302,(im.width+800)//2,752)
    t=(np.asarray(m.crop(b).resize((640,320),Image.BILINEAR))>90).reshape(80,4,160,4).max((1,3)); t[:22]=0
    x=(np.asarray(im.crop(b).resize((640,320),Image.BICUBIC),np.float32)/255-M)/S; x=np.ascontiguousarray(x.transpose(2,0,1)[None])
    return N.run(None,{'input':x})[0][0],(E.run(None,{'input':x})[0][0] if E else None),t
C={'all lines':lambda o:o.max(0)>0}
for th in (-1,0,1): C['paint only >%d'%th]=lambda o,th=th:o[3]>th
for g in (-3,-2,-1): C['lines where paint>%d'%g]=lambda o,g=g:(o.max(0)>0)&(o[3]>g)
def table(F,title):
    st={k:np.zeros(4) for k in C}; off={'new':[[],[],[]],'big':[[],[],[]]}
    for f in F:
        o,e,t=runs(f)
        for k,fn in C.items(): p=fn(o).copy(); p[:22]=0; st[k]+=[(t&dil(p)).sum(),t.sum(),(p&dil(t)).sum(),p.sum()]
        # sideways error: distance from each hand-marked bit's centre to the model's nearest, by row band (far, middle, near)
        for nm,p in (('new',o[3]>0),('big',e.max(0)>0 if e is not None else None)):
            if p is None: continue
            for r in range(24,80):
                a=np.flatnonzero(t[r]); b=np.flatnonzero(p[r])
                if len(a)==0 or len(b)==0: continue
                sg=np.split(a,np.flatnonzero(np.diff(a)>1)+1); sb=[s.mean() for s in np.split(b,np.flatnonzero(np.diff(b)>1)+1)]
                for s in sg:
                    if len(s)>12: continue
                    d=min(abs(s.mean()-c) for c in sb)
                    if d<6: off[nm][0 if r<34 else 1 if r<50 else 2].append(d*800/160/910/( (r-24)*800/160/910+1e-3)*1.2*39.4)   # px -> inches on the road, camera 1.2 m up
    print(title)
    for k,q in st.items(): a=q[0]/q[1]; b=q[2]/max(q[3],1); print('  %-22s found %.0f%% right %.0f%% score %.3f'%(k,a*100,b*100,2*a*b/(a+b)))
    for nm in off:
        if off[nm][2]: print('  %s: typical sideways miss, far/middle/near: %s inches'%(nm,' / '.join('%.0f'%np.median(v) for v in off[nm])))
A=sorted(f for f in os.listdir(R+'c10k/imgs') if f.endswith('.png') and os.path.exists(R+'c10k/masks/'+f)); random.Random(4).shuffle(A); n=int(sys.argv[2])
table([f for f in A if f[-5]!='9'][:n],'tuning pictures'); table([f for f in A if f[-5]=='9'][:n],'held-out pictures')

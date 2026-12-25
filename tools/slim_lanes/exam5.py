# lane models against people's hand marks on comma10k's held-out pictures: lines (first three maps), and for models with more maps the
# road's edge, road, vehicles, own car. exam5.py <n> name=file ...
import sys,os,random,numpy as np,time; from PIL import Image; import onnxruntime as ort
R='/tmp/claude-0/s/547582387994/scratchpad/'; n=int(sys.argv[1]); M=np.array([0.485,0.456,0.406],np.float32); S=np.array([0.229,0.224,0.225],np.float32); o=ort.SessionOptions(); o.intra_op_num_threads=int(os.environ.get('TH','4'))
ms={a.split('=')[0]:ort.InferenceSession(a.split('=')[1],o,providers=['CPUExecutionProvider']) for a in sys.argv[2:]}
F=[f for f in sorted(os.listdir(R+'c10k/imgs')) if f.endswith('9.png') and os.path.exists(R+'c10k/masks/'+f)]; random.Random(4).shuffle(F); F=F[:n]
def dil(a,r):
    p=np.pad(a,r); q=np.zeros_like(a)
    for y in range(2*r+1):
        for x in range(2*r+1): q|=p[y:y+a.shape[0],x:x+a.shape[1]]
    return q
COL={'line':(255,0,0),'road':(64,32,32),'undriv':(128,128,96),'veh':(0,255,102),'own':(204,0,255)}
st={k:np.zeros((6,2,4)) for k in ms}; tm={k:[] for k in ms}
for f in F:
    im=Image.open(R+'c10k/imgs/'+f).convert('RGB'); mk=np.asarray(Image.open(R+'c10k/masks/'+f).convert('RGB')).astype(int); w,h=800,450; b=((im.width-w)//2,437-135,(im.width+w)//2,437-135+h); a=im.crop(b); dark=int(np.asarray(a.convert('L')).mean()<55)
    C={k:(abs(mk-np.array(c)).sum(2)<40) for k,c in COL.items()}; small=lambda q: np.asarray(Image.fromarray(q.astype(np.uint8)*255).crop(b).resize((640,320),Image.BILINEAR)).reshape(80,4,160,4)
    T=[(small(C['line'])>90).max((1,3))]; rd=(small(C['road']|C['line'])>127).mean((1,3))>.5; un=(small(C['undriv'])>127).mean((1,3))>.5; T+=[dil(rd,1)&dil(un,1)&(rd|un),rd,(small(C['veh'])>127).mean((1,3))>.5,(small(C['own'])>127).mean((1,3))>.5]
    for t in T[:2]: t[:22]=0
    x=(np.asarray(a.resize((640,320),Image.BICUBIC),np.float32)/255-M)/S; x=np.ascontiguousarray(x.transpose(2,0,1)[None])
    for k,s in ms.items():
        t0=time.perf_counter(); r=s.run(None,{'input':x})[0][0]; tm[k].append(time.perf_counter()-t0); P=[r[:3].max(0)>0]+([r[i]>0 for i in range(3,7)] if len(r)>4 else [])
        for i,(t,p) in enumerate(zip(T,P)):
            p=p.copy(); g=1 if i<2 else 0
            if i<2: p[:22]=0
            st[k][i][dark]+=[(t&(dil(p,1) if g else p)).sum(),t.sum(),(p&(dil(t,1) if g else t)).sum(),p.sum()]
for k,v in st.items():
    print(k,'%.0f ms'%(1000*np.median(tm[k])))
    for i,nm in enumerate(('lines','edge','road','vehicles','own car')):
        if v[i].sum()==0 or v[i][:,3].sum()==0: continue
        r=[]
        for q in (v[i][0]+v[i][1],v[i][0],v[i][1]): R1=q[0]/max(q[1],1);P=q[2]/max(q[3],1); r.append('found %.0f%% right %.0f%% score %.3f'%(100*R1,100*P,2*R1*P/max(R1+P,1e-9)))
        print('   %-9s all: %s | day: %s | dark: %s'%(nm,*r))

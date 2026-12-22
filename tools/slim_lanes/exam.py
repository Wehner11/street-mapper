# every lane model vs people's hand marks, on comma10k's own held-out pictures. exam.py <n> name=file ...
import sys,os,random,numpy as np,time; from PIL import Image; import onnxruntime as ort
R='/tmp/claude-0/s/547582387994/scratchpad/'; n=int(sys.argv[1])
M=np.array([0.485,0.456,0.406],np.float32); S=np.array([0.229,0.224,0.225],np.float32); o=ort.SessionOptions(); o.intra_op_num_threads=4
ms={a.split('=')[0]:ort.InferenceSession(a.split('=')[1],o,providers=['CPUExecutionProvider']) for a in sys.argv[2:]}
F=[f for f in sorted(os.listdir(R+'c10k/imgs')) if f.endswith('9.png') and os.path.exists(R+'c10k/masks/'+f)]; random.Random(4).shuffle(F); F=F[:n]
def dil(a,r):
    p=np.pad(a,r); q=np.zeros_like(a)
    for y in range(2*r+1):
        for x in range(2*r+1): q|=p[y:y+a.shape[0],x:x+a.shape[1]]
    return q
st={k:np.zeros((2,4)) for k in ms}; tm={k:[] for k in ms}
for f in F:
    im=Image.open(R+'c10k/imgs/'+f).convert('RGB'); mk=np.asarray(Image.open(R+'c10k/masks/'+f).convert('RGB')).astype(int)
    m=Image.fromarray(((mk[...,0]>200)&(mk[...,1]<60)&(mk[...,2]<60)).astype(np.uint8)*255); w,h=800,450; b=((im.width-w)//2,437-135,(im.width+w)//2,437-135+h)
    a=im.crop(b); dark=int(np.asarray(a.convert('L')).mean()<55); t=(np.asarray(m.crop(b).resize((640,320),Image.BILINEAR))>90).reshape(80,4,160,4).max((1,3)); t[:22]=0
    for k,s in ms.items():
        t0=time.perf_counter()
        if k.startswith('twin'):
            x=np.asarray(a.resize((640,360),Image.BICUBIC),np.float32)/255; p=s.run(None,{'img':x.transpose(2,0,1)[None]})[0][0,1]>0.5
            p=np.asarray(Image.fromarray(p.astype(np.uint8)*255).resize((640,320)))>127; p=p.reshape(80,4,160,4).max((1,3))
        else:
            x=(np.asarray(a.resize((640,320),Image.BICUBIC),np.float32)/255-M)/S; p=s.run(None,{'input':np.ascontiguousarray(x.transpose(2,0,1)[None])})[0][0].max(0)>0
        tm[k].append(time.perf_counter()-t0); p=p.copy(); p[:22]=0
        st[k][dark]+=[(t&dil(p,1)).sum(),t.sum(),(p&dil(t,1)).sum(),p.sum()]
for k,v in st.items():
    r=[]
    for q in (v[0]+v[1],v[0],v[1]): R1=q[0]/max(q[1],1);P=q[2]/max(q[3],1); r.append('found %.0f%% right %.0f%% score %.2f'%(100*R1,100*P,2*R1*P/max(R1+P,1e-9)))
    print('%-10s all: %s | day: %s | dark: %s | %.0f ms'%(k,*r,1000*np.median(tm[k])))

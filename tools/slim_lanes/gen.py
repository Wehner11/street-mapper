# teacher answers + encoder features for each training picture. usage: gen.py <drive|comma> <threads> [n]
import sys,os,json,glob,base64,io,random,time
import numpy as np
from PIL import Image
import onnxruntime as ort
R='/tmp/claude-0/s/547582387994/scratchpad/'; OUT=R+'distill/data/'; os.makedirs(OUT,exist_ok=True)
MEAN=np.array([0.485,0.456,0.406],np.float32); STD=np.array([0.229,0.224,0.225],np.float32)
kind=sys.argv[1]; o=ort.SessionOptions(); o.intra_op_num_threads=int(sys.argv[2]); s=ort.InferenceSession(R+'distill/teach.onnx',o,providers=['CPUExecutionProvider'])
names=[x.name for x in s.get_outputs()]
rng=random.Random(5 if kind=='drive' else 6)
def save(name,crop,mask=None):
    flip=rng.random()<0.5
    a=crop.resize((640,320),Image.BICUBIC)
    if rng.random()<0.5:
        g=rng.uniform(0.7,1.4); arr=np.asarray(a,np.float32)*g+rng.uniform(-15,15)+np.random.default_rng(rng.randrange(1<<30)).normal(0,rng.uniform(0,8),(320,640,3)); a=np.clip(arr,0,255)
    x=(np.asarray(a,np.float32)/255-MEAN)/STD
    if flip: x=x[:,::-1]
    r=s.run(None,{'input':np.ascontiguousarray(x.transpose(2,0,1)[None])})
    d={'t':r[0][0].astype(np.float16)}
    for i in range(1,5): d['f%d'%i]=r[i][0].astype(np.float16)
    if mask is not None:
        m=np.asarray(mask.resize((640,320),Image.NEAREST)).astype(np.uint8)
        if flip: m=m[:,::-1]
        d['m']=m.reshape(80,4,160,4).max((1,3))
    np.savez(OUT+name+'.npz',**d)
def boxcrop(im,x,y,w,h): return im.crop((round(x),round(y),round(x+w),round(y+h)))
t0=time.time(); k=0
if kind=='drive':
    lab=json.load(open(R+'lab/set1.json')); held=[]
    for f in lab['frames']: held.append(np.asarray(Image.open(io.BytesIO(base64.b64decode(f['image'].split(',',1)[1]))).convert('L').resize((45,80)),np.float32))
    for path in sorted(glob.glob('/root/.claude/uploads/*/*claude*.json')):
        d=json.load(open(path)); drop=0
        for i,f in enumerate(d['frames']):
            if not f.get('img'): continue
            im=Image.open(io.BytesIO(base64.b64decode(f['img'].split(',',1)[1]))).convert('RGB')
            sm=np.asarray(im.convert('L').resize((45,80)),np.float32)
            # the three labelled pictures and near-copies of them are kept out
            if f.get('mode')!='car' or min(np.abs(sm-h).mean() for h in held)<9: drop+=1; continue
            W,H=im.size
            hz=0.386 if H>W else 0.45
            for j in range(2):
                sc=1 if j==0 else rng.uniform(0.72,1); w=W*sc; h=w*9/16; x=(W-w)*(0.5+rng.uniform(-.5,.5)); y=hz*H-0.30*h+(rng.uniform(-.06,.06)*h if j else 0)
                n='d_%s_%03d_%d'%(os.path.basename(path)[:4],i,j)
                if not os.path.exists(OUT+n+'.npz'): save(n,boxcrop(im,x,y,w,h))
                k+=1
        print(path[-30:],'kept out',drop,flush=True)
else:
    # follow the downloader
    idle=0; done=set()
    N=int(sys.argv[3])
    while k<N and idle<20:
        L=[f for f in sorted(os.listdir(R+'c10k/imgs')) if f.endswith('.png') and f not in done and os.path.exists(R+'c10k/masks/'+f)]
        if not L: idle+=1; time.sleep(5); continue
        idle=0
        for f in L[:200]:
            done.add(f); n='c_'+f[:-4]
            try: im=Image.open(R+'c10k/imgs/'+f).convert('RGB'); mk=np.asarray(Image.open(R+'c10k/masks/'+f).convert('RGB')).astype(int)
            except Exception as e: print('bad',f); continue
            m=Image.fromarray(((mk[...,0]>200)&(mk[...,1]<60)&(mk[...,2]<60)).astype(np.uint8))
            W,H=im.size; w=rng.uniform(640,1100); h=w*9/16; x=(W-w)*(0.5+rng.uniform(-.3,.3)); y=437-0.30*h+rng.uniform(-.07,.07)*h
            save(n,boxcrop(im,x,y,w,h),boxcrop(m,x,y,w,h)); k+=1
            if k%100==0: print(k,round(time.time()-t0),flush=True)
            if k>=N: break
print('done',k,round(time.time()-t0),flush=True)

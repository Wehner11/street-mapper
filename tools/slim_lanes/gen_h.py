# hand-marked pictures: only the image encoder runs (no big model), so this is quick. gen_h.py <shard> <of> <n total>
import sys,os,random,time,zlib; import numpy as np; from PIL import Image; import onnxruntime as ort
R='/tmp/claude-0/s/547582387994/scratchpad/'; OUT=R+'distill/data/'
sh,of,N=map(int,sys.argv[1:4]); o=ort.SessionOptions(); o.intra_op_num_threads=1; s=ort.InferenceSession(R+'distill/enc.onnx',o,providers=['CPUExecutionProvider'])
M=np.array([0.485,0.456,0.406],np.float32); S=np.array([0.229,0.224,0.225],np.float32); rng=random.Random(100+sh); k=0; idle=0; done=set(); t0=time.time()
while idle<12 and k<N//of:
    L=[f for f in sorted(os.listdir(R+'c10k/imgs')) if f.endswith('.png') and zlib.crc32(f.encode())%of==sh and f not in done and os.path.exists(R+'c10k/masks/'+f)]
    if not L: idle+=1; time.sleep(5); continue
    idle=0
    for f in L:
        done.add(f)
        try: im=Image.open(R+'c10k/imgs/'+f).convert('RGB'); mk=np.asarray(Image.open(R+'c10k/masks/'+f).convert('RGB')).astype(int)
        except Exception: continue
        m=Image.fromarray(((mk[...,0]>200)&(mk[...,1]<60)&(mk[...,2]<60)).astype(np.uint8)*255)
        W,H=im.size; w=rng.uniform(560,1100); h=w*9/16; x=(W-w)*rng.uniform(0.1,0.9); y=437-0.30*h+rng.uniform(-.09,.09)*h; b=tuple(map(round,(x,y,x+w,y+h)))
        a=im.crop(b); 
        if rng.random()<0.4: q=rng.choice([180,240,320]); a=a.resize((q,q*9//16),Image.BILINEAR)   # as soft as a phone snapshot
        a=np.asarray(a.resize((640,320),Image.BICUBIC),np.float32)
        if rng.random()<0.5: a=np.clip(a*rng.uniform(0.35,1.4)+rng.uniform(-10,15)+np.random.default_rng(rng.randrange(1<<30)).normal(0,rng.uniform(0,9),a.shape),0,255).astype(np.float32)
        mm=np.asarray(m.crop(b).resize((640,320),Image.BILINEAR))>90; a=(a/255-M)/S
        if rng.random()<0.5: a=a[:,::-1]; mm=mm[:,::-1]
        r=s.run(None,{'input':np.ascontiguousarray(a.transpose(2,0,1)[None])}); d={'f%d'%(i+1):r[i][0].astype(np.float16) for i in range(4)}
        d['m']=mm.reshape(80,4,160,4).max((1,3)).astype(np.uint8); np.savez(OUT+'h_'+f[:-4]+'.npz',**d); k+=1
print('done',k,round(time.time()-t0))

# hand-marked pictures (comma10k, MIT) -> encoder features + five targets on the 160x80 grid:
# paint, road edge (where drivable road meets what is not), road, other vehicles, own car. gen_e.py <shard> <of>
import sys,os,random,time,zlib; import numpy as np; from PIL import Image, ImageDraw, ImageFilter; import onnxruntime as ort
R='/tmp/claude-0/s/547582387994/scratchpad/'; OUT=R+'distill/data3/'
sh,of=map(int,sys.argv[1:3]); o=ort.SessionOptions(); o.intra_op_num_threads=1; s=ort.InferenceSession(R+'distill/enc.onnx',o,providers=['CPUExecutionProvider'])
M=np.array([0.485,0.456,0.406],np.float32); S=np.array([0.229,0.224,0.225],np.float32); k=0; idle=0; done=set(); t0=time.time()
PAL=np.array([[0x40,0x20,0x20],[0xff,0,0],[0x80,0x80,0x60],[0,0xff,0x66],[0xcc,0,0xff],[0,0xcc,0xff]],np.int32)   # road, paint, not drivable, vehicles and people, own car, people inside
def classes(a): a=a.astype(np.int32); return np.argmin(((a[:,:,None,:]-PAL[None,None])**2).sum(-1),-1).astype(np.uint8)
def dil(a):
    q=a.copy(); q[1:]|=a[:-1]; q[:-1]|=a[1:]; p=q.copy(); p[:,1:]|=q[:,:-1]; p[:,:-1]|=q[:,1:]; return p
def dash(im,cl,rng):   # a dashboard, a hood or a phone holder in the way: dark or beige, any shape, low in the picture
    W,H=im.size; n=rng.randint(3,7); top=rng.uniform(0.62,0.98); pts=[(0,H)]+[(W*i/(n-1),H*(top+rng.uniform(-0.09,0.09))) for i in range(n)]+[(W,H)]; m=Image.new('L',(W,H),0); d=ImageDraw.Draw(m); d.polygon(pts,fill=255)
    if rng.random()<0.4: x=rng.uniform(0,W); w=rng.uniform(0.05,0.2)*W; y=H*rng.uniform(0.45,0.8); d.rounded_rectangle((x-w,y,x+w,H),radius=w*0.2,fill=255)
    m=m.filter(ImageFilter.GaussianBlur(rng.uniform(0.5,3))); c=rng.choice([(18,18,20),(40,40,44),(70,66,60),(120,108,92),(28,30,36)]); g=np.random.default_rng(rng.randrange(1<<30)); a=np.asarray(im,np.float32); y=np.linspace(-1,1,H)[:,None,None]; tex=np.asarray(Image.fromarray(g.integers(0,255,(12,20),dtype=np.uint8)).resize((W,H),Image.BICUBIC),np.float32)[...,None]/255-0.5
    D=np.array(c,np.float32)*(1+rng.uniform(-0.4,0.4)*y+rng.uniform(0,0.9)*tex)+g.normal(0,rng.uniform(1,5),(H,W,1)); q=np.asarray(m,np.float32)[...,None]/255; cl=cl.copy(); cl[np.asarray(m.resize((640,320)))>127]=4; return Image.fromarray(np.clip(a*(1-q)+D*q,0,255).astype(np.uint8)),cl
MARKED=set(l.strip() for l in open(R+'c10k/trainable.txt'))   # the others have a blank mask: nobody marked them yet
while idle<2:
    L=[(d,f) for d in ('imgs','imgs2') for f in sorted(os.listdir(R+'c10k/'+d)) if f.endswith('.png') and zlib.crc32(f.encode())%of==sh and (d,f) not in done and d.replace('imgs','masks')+'/'+f in MARKED and os.path.exists(R+'c10k/'+d.replace('imgs','masks')+'/'+f)]
    if not L: idle+=1; time.sleep(5); continue
    idle=0
    for d,f in L:
        done.add((d,f)); n=('e_' if d=='imgs' else 'g_')+f[:-4]
        if os.path.exists(OUT+n+'.npz'): continue
        rng=random.Random(zlib.crc32(n.encode()))
        try: im=Image.open(R+'c10k/'+d+'/'+f).convert('RGB'); mk=Image.open(R+'c10k/'+d.replace('imgs','masks')+'/'+f).convert('RGB')
        except Exception: continue
        W,H=im.size
        if d=='imgs': w=rng.uniform(560,1100); hz=437
        elif '_e_' in f: w=rng.uniform(420,1000); hz=604
        else: w=rng.uniform(1100,1530); hz=604
        if W<w: continue
        h=w*9/16; x=(W-w)*rng.uniform(0.1,0.9); y=hz-0.30*h+rng.uniform(-.09,.09)*h; b=tuple(map(round,(x,y,x+w,y+h))); a=im.crop(b); mc=mk.crop(b)
        paint=np.asarray(Image.fromarray((classes(np.asarray(mc))==1).astype(np.uint8)*255).resize((640,320),Image.BILINEAR))>90
        cl=classes(np.asarray(mc.resize((640,320),Image.NEAREST)))
        if rng.random()<0.35: a,cl2=dash(a.resize((640,320),Image.BICUBIC),cl,rng); paint&=cl2!=4; cl=cl2
        if rng.random()<0.4: q=rng.choice([180,240,320]); a=a.resize((q,q*9//16),Image.BILINEAR)
        a=np.asarray(a.resize((640,320),Image.BICUBIC),np.float32)
        if rng.random()<0.5: a=np.clip(a*rng.uniform(0.35,1.4)+rng.uniform(-10,15)+np.random.default_rng(rng.randrange(1<<30)).normal(0,rng.uniform(0,9),a.shape),0,255).astype(np.float32)
        road=(cl<2)|paint; off=cl==2; edge=(road&dil(off))|(off&dil(road))
        T=[paint,edge,road,cl==3,cl>=4]; a=(a/255-M)/S
        if rng.random()<0.5: a=a[:,::-1]; T=[t[:,::-1] for t in T]
        r=s.run(None,{'input':np.ascontiguousarray(a.transpose(2,0,1)[None])}); D={'f%d'%(i+1):r[i][0].astype(np.float16) for i in range(4)}
        B=[t.reshape(80,4,160,4) for t in T]; D['m']=np.stack([B[0].max((1,3)),B[1].max((1,3))]+[q.mean((1,3))>=0.5 for q in B[2:]]).astype(np.uint8); np.savez(OUT+n+'.npz',**D); k+=1
        if k%200==0: print(k,round(time.time()-t0),flush=True)
print('done',k,round(time.time()-t0),flush=True)

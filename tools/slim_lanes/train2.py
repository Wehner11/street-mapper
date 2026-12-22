# Lane model v2. Encoder: EgoLanes' (frozen). Decoder: small, new. Four outputs: left line, right line, other lines
# (taught by EgoLanes on the user's drives + open road photos) and paint (taught by people's hand marks).
import torch,torch.nn as nn,torch.nn.functional as F,numpy as np,glob,sys,time,random,os,json
from concurrent.futures import ThreadPoolExecutor
D='/tmp/claude-0/s/547582387994/scratchpad/distill/'
from train import cbr,Up
class Dec(nn.Module):
    def __init__(s,w=(224,144,96,64)):
        super().__init__(); s.p=cbr(1280,w[0],1)
        s.ctx=nn.ModuleList([nn.Sequential(nn.Conv2d(w[0],w[0],(1,9),padding=(0,4),groups=w[0],bias=False),nn.Conv2d(w[0],w[0],(7,1),padding=(3,0),groups=w[0],bias=False),nn.BatchNorm2d(w[0]),nn.Conv2d(w[0],w[0],1),nn.ReLU6()) for _ in range(3)])
        s.u1=Up(w[0],80,w[1]); s.u2=Up(w[1],40,w[2]); s.u3=Up(w[2],24,w[3]); s.o=nn.Sequential(cbr(w[3],w[3]),nn.Conv2d(w[3],4,1))
        nn.init.constant_(s.o[1].bias,-3)
    def forward(s,f2,f3,f4,f8):
        x=s.p(f8)
        for c in s.ctx: x=x+c(x)
        return s.o(s.u3(s.u2(s.u1(x,f4),f3),f2))
def is_val(f): return os.path.basename(f)[-5]=='9' and '/d_' not in f     # comma's own held-out set
def split():
    L=sorted(glob.glob(D+'data/*.npz')); return [f for f in L if not is_val(f) and '/d_' not in f],[f for f in L if '/d_' in f],[f for f in L if is_val(f)]
def load(fs):
    T=[];M=[];X=[[],[],[],[]]
    for f in fs:
        with np.load(f) as a:
            T.append(a['t'] if 't' in a else np.full((3,80,160),np.nan,np.float16)); M.append(a['m'].astype(np.float32) if 'm' in a else np.full((80,160),-1,np.float32))
            for i in range(4): X[i].append(a['f%d'%(i+1)])
    g=lambda k: torch.from_numpy(np.stack(k).astype(np.float32))
    return g(T),[g(x).contiguous(memory_format=torch.channels_last) for x in X],g(M)
def seg(o,p,wt=6):
    q=torch.sigmoid(o); ax=tuple(range(1,o.dim()))
    b=(F.binary_cross_entropy_with_logits(o,p,reduction='none')*(1+wt*p)).mean()
    return 4*b+(1-(2*(q*p).sum(ax)+20)/((q*q).sum(ax)+(p*p).sum(ax)+20)).mean()
def loss(o,t,m):
    l=0; k=~torch.isnan(t[:,0,0,0]); h=m[:,0,0]>=0
    if k.any():
        p=torch.sigmoid(t[k].clamp(-8,8)); l=l+sum(seg(o[k][:,i],p[:,i]) for i in range(3))/3
        d=k&~h
        if d.any(): l=l+0.4*seg(o[d][:,3],torch.sigmoid(t[d].clamp(-8,8)).max(1)[0])
    if h.any(): l=l+1.2*seg(o[h][:,3],m[h],3)
    return l
if __name__=='__main__':
    EPO=float(sys.argv[1]); torch.set_num_threads(int(sys.argv[2])); torch.manual_seed(0); random.seed(0); torch.set_flush_denormal(True)
    m=Dec().to(memory_format=torch.channels_last); c,d,va=split(); B=8; total=int(EPO*(len(c)+2*len(d))/B)
    print('params M',sum(p.numel() for p in m.parameters())/1e6,len(c),len(d),len(va),'steps',total,flush=True)
    opt=torch.optim.AdamW(m.parameters(),2e-3,weight_decay=5e-3); sch=torch.optim.lr_scheduler.OneCycleLR(opt,2e-3,total_steps=total,pct_start=0.08)
    ema=torch.optim.swa_utils.AveragedModel(m,multi_avg_fn=torch.optim.swa_utils.get_ema_multi_avg_fn(0.997),use_buffers=True)
    def ev():
        n=ema.module; n.eval(); s=np.zeros(6)
        with torch.no_grad(), torch.autocast('cpu',torch.bfloat16):
            for i in range(0,len(va),16):
                t,x,mk=load(va[i:i+16]); o=n(*x).float(); k=~torch.isnan(t[:,0,0,0])
                if k.any(): a=o[k][:,:3]>0; b=t[k]>0; s[:3]+=[(a&b).sum(),(a&~b).sum(),(~a&b).sum()]
                a=o[:,3]>0; b=mk>0.5; s[3:]+=[(a&b).sum(),(a&~b).sum(),(~a&b).sum()]
        f=lambda q:2*q[0]/(2*q[0]+q[1]+q[2]+1e-9); return f(s[:3]),f(s[3:])
    ex=ThreadPoolExecutor(2); pool=[]
    def nxt():
        global pool
        if len(pool)<B: pool=c+d+d; random.shuffle(pool)
        b=pool[:B]; pool=pool[B:]; return ex.submit(load,b)
    q=[nxt() for _ in range(4)]; run=0; t0=time.time()
    for step in range(1,total+1):
        t,x,mk=q.pop(0).result(); q.append(nxt())
        with torch.autocast('cpu',torch.bfloat16): o=m(*x)
        l=loss(o.float(),t,mk); opt.zero_grad(); l.backward(); nn.utils.clip_grad_norm_(m.parameters(),2); opt.step(); sch.step(); ema.update_parameters(m); run=0.98*run+0.02*l.item()
        if step%100==0: print(step,'loss %.3f'%(run/(1-0.98**step)),'%.0fs'%(time.time()-t0),flush=True)
        if step%1000==0 or step==total: print('   same as EgoLanes %.3f | matches hand marks %.3f'%ev(),flush=True); torch.save(ema.module.state_dict(),D+'slim2.pt')

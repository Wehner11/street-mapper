# slim lane model: EgoLanes' own image encoder (frozen) + a small decoder trained to give EgoLanes' answers
import torch,torch.nn as nn,torch.nn.functional as F,numpy as np,glob,sys,time,random,os
D='/tmp/claude-0/s/547582387994/scratchpad/distill/'; torch.set_num_threads(int(sys.argv[2])); torch.manual_seed(0); random.seed(0)
EPO=float(sys.argv[1]); 
def cbr(i,o,k=3,g=1): return nn.Sequential(nn.Conv2d(i,o,k,padding=k//2,groups=g,bias=False),nn.BatchNorm2d(o),nn.ReLU6(inplace=True))
class Up(nn.Module):
    def __init__(s,i,sk,o): super().__init__(); s.sk=cbr(sk,o,1); s.i=cbr(i,o,1); s.b=nn.Sequential(cbr(o,o),cbr(o,o))
    def forward(s,x,k): return s.b(F.interpolate(s.i(x),scale_factor=2,mode='bilinear',align_corners=False)+s.sk(k))
class Dec(nn.Module):
    def __init__(s,w=(192,128,96,64)):
        super().__init__(); s.p=cbr(1280,w[0],1)
        # wide view on the coarse map: which line is ours depends on the whole picture
        s.ctx=nn.ModuleList([nn.Sequential(nn.Conv2d(w[0],w[0],(1,9),padding=(0,4),groups=w[0],bias=False),nn.Conv2d(w[0],w[0],(7,1),padding=(3,0),groups=w[0],bias=False),nn.BatchNorm2d(w[0]),nn.Conv2d(w[0],w[0],1),nn.ReLU6()) for _ in range(3)])
        s.u1=Up(w[0],80,w[1]); s.u2=Up(w[1],40,w[2]); s.u3=Up(w[2],24,w[3]); s.o=nn.Sequential(cbr(w[3],w[3]),nn.Conv2d(w[3],3,1))
    def forward(s,f2,f3,f4,f8):
        x=s.p(f8)
        for c in s.ctx: x=x+c(x)
        return s.o(s.u3(s.u2(s.u1(x,f4),f3),f2))
if __name__=='__main__':
    m=Dec(); print('params M',sum(p.numel() for p in m.parameters())/1e6)
    nn.init.constant_(m.o[1].bias,-3)
    def files():
        L=sorted(glob.glob(D+'data/*.npz')); c=[f for f in L if '/c_' in f]; d=[f for f in L if '/d_' in f]
        va=[f for f in c if hash_(f)%12==0]; return [f for f in c if hash_(f)%12],d,va
    def hash_(f): return int.from_bytes(os.path.basename(f).encode()[-10:],'little')*2654435761%(1<<32)>>8
    def load(fs):
        z=[np.load(f) for f in fs]; g=lambda k: torch.from_numpy(np.stack([a[k] for a in z]).astype(np.float32))
        mk=torch.from_numpy(np.stack([a['m'].astype(np.float32) if 'm' in a else np.full((80,160),-1,np.float32) for a in z]))
        return g('t'),[g('f%d'%i) for i in range(1,5)],mk
    def loss(o,t,mk):
        t=t.clamp(-8,8); p=torch.sigmoid(t); q=torch.sigmoid(o)
        w=1+6*p
        b=(F.binary_cross_entropy_with_logits(o,p,reduction='none')*w).mean()
        dice=1-(2*(q*p).sum((2,3))+20)/(q.pow(2).sum((2,3))+p.pow(2).sum((2,3))+20)
        l=b*4+dice.mean()
        k=mk[:,0,0]>=0
        if k.any():   # paint a person marked that the big model missed: push it up a little too
            u=q[k].max(1)[0]; pos=(mk[k]>0.5)&(p[k].max(1)[0]<0.3)
            if pos.any(): l=l+0.1*(-(u[pos]+1e-4).log()).mean()
        return l
    def ev(fs):
        m.eval(); tp=fp=fn=0
        with torch.no_grad():
            for i in range(0,len(fs),16):
                t,f,mk=load(fs[i:i+16]); o=m(*f)>0; t=t>0; tp+=(o&t).sum().item(); fp+=(o&~t).sum().item(); fn+=(~o&t).sum().item()
        m.train(); return 2*tp/(2*tp+fp+fn+1e-9)
    opt=torch.optim.AdamW(m.parameters(),1.5e-3,weight_decay=1e-3); B=8; t0=time.time(); step=0; run=0
    c,d,va=files(); total=int(EPO*(len(c)+2*len(d))/B); print(len(c),len(d),len(va),'steps',total,flush=True)
    sch=torch.optim.lr_scheduler.OneCycleLR(opt,1.5e-3,total_steps=total,pct_start=0.1); ema={k:v.clone() for k,v in m.state_dict().items()}
    pool=[]
    from concurrent.futures import ThreadPoolExecutor
    ex=ThreadPoolExecutor(2); q=[]
    def nxt():
        global pool
        if len(pool)<B: pool=c+d+d; random.shuffle(pool)
        b=pool[:B]; pool=pool[B:]; return ex.submit(load,b)
    q=[nxt() for _ in range(3)]
    while step<total:
        t,f,mk=q.pop(0).result(); q.append(nxt())
        l=loss(m(*f),t,mk); opt.zero_grad(); l.backward(); nn.utils.clip_grad_norm_(m.parameters(),2); opt.step(); sch.step(); step+=1; run=0.98*run+0.02*l.item()
        for k,v in m.state_dict().items(): 
            if v.dtype.is_floating_point: ema[k].mul_(0.995).add_(v,alpha=0.005)
            else: ema[k].copy_(v)
        if step%100==0 or step==total: print(step,'loss %.3f'%(run/(1-0.98**step)),'%.0fs'%(time.time()-t0),flush=True)
        if step%500==0 or step==total:
            keep={k:v.clone() for k,v in m.state_dict().items()}
            if step>800: m.load_state_dict(ema)
            print('   agrees with the big model F1 %.3f'%ev(va),flush=True); torch.save(m.state_dict(),D+'slim.pt'); m.load_state_dict(keep)

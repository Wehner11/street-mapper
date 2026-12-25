# Lane model v3: the same encoder and decoder as v2, started from v2's weights, with four more outputs read off the same
# features: the road's edge, road, vehicles, own car (dash, hood, phone holder). What v2 knows is kept by making v3 repeat it.
import torch,torch.nn as nn,torch.nn.functional as F,numpy as np,glob,sys,time,random,os,copy
from concurrent.futures import ThreadPoolExecutor
D='/tmp/claude-0/s/547582387994/scratchpad/distill/'
from train2 import Dec,seg,is_val
class Dec8(Dec):
    def __init__(s): super().__init__(); s.o=nn.Sequential(s.o[0],nn.Conv2d(64,8,1))
def fresh():
    old=Dec(); old.load_state_dict(torch.load(D+'slim2.pt')); old.eval(); m=Dec8(); st=old.state_dict(); w,b=st.pop('o.1.weight'),st.pop('o.1.bias'); m.load_state_dict(st,strict=False)
    with torch.no_grad(): m.o[1].weight[:4]=w; m.o[1].bias[:4]=b; m.o[1].weight[4:]*=0.3; m.o[1].bias[4:]=torch.tensor([-3.,0.,-2.,-2.])
    return old,m
def load(fs):
    T=[];M=[];X=[[],[],[],[]]
    for f in fs:
        with np.load(f) as a:
            T.append(a['t'] if 't' in a else np.full((3,80,160),np.nan,np.float16)); q=np.full((5,80,160),-1,np.float32)
            if 'm' in a:
                m=a['m'].astype(np.float32)
                if m.ndim==2: q[0]=m
                else: q[:]=m
            M.append(q)
            for i in range(4): X[i].append(a['f%d'%(i+1)])
    g=lambda k: torch.from_numpy(np.stack(k).astype(np.float32))
    return g(T),[g(x).contiguous(memory_format=torch.channels_last) for x in X],g(M)
def loss(o,t,m,t0):
    l=0; k=~torch.isnan(t[:,0,0,0]); h=m[:,0,0,0]>=0; e=m[:,1,0,0]>=0
    tt=torch.where(k[:,None,None,None],t.nan_to_num(0),t0[:,:3]); p=torch.sigmoid(tt.clamp(-8,8)); l=l+sum(seg(o[:,i],p[:,i]) for i in range(3))/3
    d=k&~h
    if d.any(): l=l+0.4*seg(o[d][:,3],torch.sigmoid(t[d].clamp(-8,8)).max(1)[0])
    if h.any(): l=l+1.2*seg(o[h][:,3],m[h][:,0],3)
    if e.any(): l=l+1.2*seg(o[e][:,4],m[e][:,1],4)+0.35*sum(seg(o[e][:,5+i],m[e][:,2+i],1) for i in range(3))
    return l
def split():
    L=sorted(glob.glob(D+'data/*.npz')); E=sorted(glob.glob(D+'data3/*.npz')); return [f for f in L if not is_val(f) and '/d_' not in f],[f for f in L if '/d_' in f],[f for f in E if not is_val(f)],[f for f in E if is_val(f)],[f for f in L if is_val(f)]
grow=lambda a:F.max_pool2d(a.float(),3,1,1)>0
def f1(o,b): a=o>0; tp=(a&grow(b)).sum().item(); tr=(b&grow(a)).sum().item(); return np.array([tp,a.sum().item(),tr,b.sum().item()],float)
fs=lambda q: 2*(q[0]/max(q[1],1))*(q[2]/max(q[3],1))/max(q[0]/max(q[1],1)+q[2]/max(q[3],1),1e-9)
def ev(n,va,vc,cap=1200):
    n.eval(); s=np.zeros((5,4)); tq=np.zeros(3)
    with torch.no_grad(), torch.autocast('cpu',torch.bfloat16):
        for i in range(0,min(cap,len(va)),16):
            _,x,mk=load(va[i:i+16]); o=n(*x).float()
            for c in range(min(5,o.shape[1]-3)): s[c]+=f1(o[:,3+c:4+c],mk[:,c:c+1]>0.5)
        for i in range(0,len(vc),16):
            t,x,_=load(vc[i:i+16]); o=n(*x).float(); a=o[:,:3]>0; b=t>0; tq+=[(a&b).sum(),(a&~b).sum(),(~a&b).sum()]
    return ['%.3f'%fs(q) for q in s],'%.3f'%(2*tq[0]/(2*tq[0]+tq[1]+tq[2]+1e-9))
if __name__=='__main__':
    steps=int(sys.argv[1]); torch.set_num_threads(int(sys.argv[2])); torch.manual_seed(0); random.seed(0); torch.set_flush_denormal(True)
    old,m=fresh(); old=old.to(memory_format=torch.channels_last); m=m.to(memory_format=torch.channels_last); c,d,e,va,vc=split(); B=8; random.Random(3).shuffle(va)
    print('taught',len(c),'drive',len(d),'hand-marked',len(e),'held out',len(va),len(vc),'steps',steps,flush=True); print('v2 before: [paint..], teacher',ev(old,va,vc),flush=True)
    opt=torch.optim.AdamW(m.parameters(),1.4e-3,weight_decay=5e-3); sch=torch.optim.lr_scheduler.OneCycleLR(opt,1.4e-3,total_steps=steps,pct_start=0.1)
    ema=torch.optim.swa_utils.AveragedModel(m,multi_avg_fn=torch.optim.swa_utils.get_ema_multi_avg_fn(0.997),use_buffers=True); ex=ThreadPoolExecutor(2); pool=[]
    def nxt():
        global pool
        if len(pool)<B: pool=c+d+d+e; random.shuffle(pool)
        b=pool[:B]; pool=pool[B:]; return ex.submit(load,b)
    q=[nxt() for _ in range(4)]; run=0; t0=time.time()
    for step in range(1,steps+1):
        t,x,mk=q.pop(0).result(); q.append(nxt())
        with torch.autocast('cpu',torch.bfloat16):
            with torch.no_grad(): o0=old(*x)
            o=m(*x)
        l=loss(o.float(),t,mk,o0.float()); opt.zero_grad(); l.backward(); nn.utils.clip_grad_norm_(m.parameters(),2); opt.step(); sch.step(); ema.update_parameters(m); run=0.98*run+0.02*l.item()
        if step%100==0: print(step,'loss %.3f'%(run/(1-0.98**step)),'%.0fs'%(time.time()-t0),flush=True)
        if step%1500==0 or step==steps: print('   paint, edge, road, vehicles, own car:',*ev(ema.module,va,vc,1200 if step==steps else 480),flush=True); torch.save(ema.module.state_dict(),D+'slim3.pt'); m.train()

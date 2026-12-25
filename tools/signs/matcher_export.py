# three more signs for the trained matcher: each gets the average direction of 400 made-up pictures of itself; the network stays as it is. -> match_l.onnx, names_l.json
import os; WORK=os.environ.get('SIGN_WORK','./sign_work/'); REPO=os.path.join(os.path.dirname(os.path.abspath(__file__)),'..','..','')   # WORK: folder with the drawings (png/), the road pictures (real/) and the results
import sys, json, os, numpy as np, cv2
sys.argv=['x','no']; os.chdir(WORK); sys.path.insert(0,REPO+'tools/signs')
import torch, torch.nn as nn, torch.nn.functional as F, matcher as cls
torch.set_num_threads(2); names=json.load(open('names.json')); own=cls.rows(names); net=cls.Net(len(own),own); net.load_state_dict(torch.load('match.pt')); net.eval(); one=len(names)-4
P=cls.pool(); NEW=['R03-05L','R06-01L','R06-02L']; assert P['names']==names
for k in NEW:
    a=cv2.imread('leftpng/'+k+'.png',cv2.IMREAD_UNCHANGED); L=[]
    for s in (240,120,60,30): q=s/max(a.shape[:2]); L.append(cv2.resize(a,(max(4,round(a.shape[1]*q)),max(4,round(a.shape[0]*q))),interpolation=cv2.INTER_AREA))
    P['ims'][k]=L; P['names'].append(k)   # (at the end, so lesson() finds a number for it)
def emb(k,seeds,size=None):
    with torch.no_grad(): return torch.cat([net.emb(cls.prep(np.stack([cls.lesson(s,k,size)[0] for s in seeds[i:i+50]]))) for i in range(0,len(seeds),50)])
w=F.normalize(net.w.detach(),dim=1); rows=[]
for k in NEW:
    e=emb(k,list(range(9*10**6,9*10**6+400))); m=F.normalize(e.mean(0),dim=0); r=k[:-1]; old=w[names.index(r)]
    # how a trained direction differs from such an average, seen on the right-hand version of the same sign, goes on top
    er=emb(r,list(range(9*10**6,9*10**6+400))); mr=F.normalize(er.mean(0),dim=0); print(k,'average of the right-hand sign against its trained direction',round(float(mr@old),3),'| left against right',round(float(m@mr),3)); new=F.normalize(m+(old-mr)*.6,dim=0); al={'R03-05L':0.,'R06-01L':.7,'R06-02L':1.8}[k]; w[names.index(r)]=F.normalize(old+al*(mr-m),dim=0); rows.append(F.normalize(new+al*(m-mr),dim=0))   # (the trained direction never had to tell left from right: lean both apart)
W2=torch.cat([w[:one],torch.stack(rows),w[one:]]); nm=names[:one]+NEW+names[one:one+4]
idx=[nm.index(k) for k in NEW]; wn=W2[:one+3]
for k in NEW+[q[:-1] for q in NEW]:
    for z in (14,20,30,50):
        e=emb(k,list(range(8*10**6,8*10**6+120)),z); c=e@wn.t(); b=c.argmax(1); j=nm.index(k); t=nm.index(k[:-1] if k.endswith('L') else k+'L'); print(f'{k:8s} {z} px: right {float((b==j).float().mean()):.2f}, other way round {float((b==t).float().mean()):.2f}, likeness {float(c[:,j].mean()):.2f} against {float(c[:,t].mean()):.2f}')
ends=[one+3]
for k in names[one:one+4]: ends.append(ends[-1]+cls.SUB[k])
class Out(nn.Module):
    def __init__(s): super().__init__(); s.n=net; s.register_buffer('m',torch.from_numpy(cls.MEAN).view(1,3,1,1)); s.register_buffer('d',torch.from_numpy(1/cls.STD).view(1,3,1,1)); s.register_buffer('w',W2.t().contiguous())
    def forward(s,x):
        y=s.n.f((x.permute(0,3,1,2).float()-s.m)*s.d); e=s.n.e(torch.cat([s.n.p(y).flatten(1),y.mean((2,3))],1)); e=e/e.pow(2).sum(1,keepdim=True).clamp(min=1e-12).sqrt(); c=e@s.w
        return torch.cat([c[:,:one+3]]+[c[:,a:b].max(1,keepdim=True)[0] for a,b in zip(ends,ends[1:])],1)
assert ends[-1]==len(W2); m=Out().eval(); x=torch.randint(0,255,(3,64,64,3),dtype=torch.uint8); torch.onnx.export(m,(x,),'match_l32.onnx',input_names=['x'],output_names=['fit'],dynamic_axes={'x':{0:'n'},'fit':{0:'n'}},opset_version=17,do_constant_folding=True,dynamo=False); json.dump(nm,open('names_l.json','w')); print(len(nm))

# Sign matcher: takes the picture of a sign and finds the drawing in the official catalogue it matches.
# Lessons are made from the drawings themselves: turned, lit, dimmed, blurred, shrunk to what a phone sees from far away, on real
# road backgrounds. The last layer holds one direction per drawing; the answer is the closest one, and "none of them" when none is close.
#   python cls.py train <steps> <threads> [start.pt]
import os; WORK=os.environ.get('SIGN_WORK','./sign_work/'); REPO=os.path.join(os.path.dirname(os.path.abspath(__file__)),'..','..','')   # WORK: folder with the drawings (png/), the road pictures (real/) and the results
import sys, glob, json, os, time, random, math, re, numpy as np, cv2, torch, torch.nn as nn, torch.nn.functional as F
from concurrent.futures import ProcessPoolExecutor
D=WORK+''; N=64; SUB={'none':10,'other':10,'back':3,'light':2}
MEAN=np.array([0.485,0.456,0.406],np.float32)*255; STD=np.array([0.229,0.224,0.225],np.float32)*255
class Block(nn.Module):
    def __init__(s,a,b,st):
        super().__init__(); h=a*3; s.c=nn.Sequential(nn.Conv2d(a,h,1,bias=False),nn.BatchNorm2d(h),nn.ReLU(True),nn.Conv2d(h,h,3,st,1,groups=h,bias=False),nn.BatchNorm2d(h),nn.ReLU(True),nn.Conv2d(h,b,1,bias=False),nn.BatchNorm2d(b)); s.k=a==b and st==1
    def forward(s,x): y=s.c(x); return x+y if s.k else y
class Net(nn.Module):
    def __init__(s,n,own,d=128):   # n: rows of the last layer, own: which class each row belongs to
        super().__init__(); s.f=nn.Sequential(nn.Conv2d(3,24,3,1,1,bias=False),nn.BatchNorm2d(24),nn.ReLU(True),nn.Conv2d(24,40,3,2,1,bias=False),nn.BatchNorm2d(40),nn.ReLU(True),Block(40,40,1),Block(40,72,2),Block(72,72,1),Block(72,72,1),Block(72,128,2),Block(128,128,1),Block(128,128,1),Block(128,128,1),nn.Conv2d(128,320,1,bias=False),nn.BatchNorm2d(320),nn.ReLU(True))
        s.p=nn.Conv2d(320,48,1); s.e=nn.Sequential(nn.Linear(48*64+320,320,bias=False),nn.BatchNorm1d(320),nn.ReLU(True),nn.Dropout(.15),nn.Linear(320,d,bias=False)); s.w=nn.Parameter(torch.randn(n,d)*.1); s.register_buffer('own',torch.tensor(own)); s.nc=max(own)+1
    def emb(s,x): y=s.f(x); return F.normalize(s.e(torch.cat([s.p(y).flatten(1),y.mean((2,3))],1)),dim=1)   # where things are on the sign matters, so the 8x8 places are kept
    def forward(s,x):
        c=s.emb(x)@F.normalize(s.w,dim=1).t(); K=s.nc
        return torch.full((len(x),K),-1.,dtype=c.dtype).scatter_reduce(1,s.own[None].expand(len(x),-1),c,'amax')
# ---- the catalogue ----
BAD={'R03-45A','OM01-03','OM04-03','R02-01','W13-01P','S05-01'}
def catalogue():
    C={}
    for d in ('png','numpng','morepng'):
        for f in sorted(glob.glob(D+d+'/*.png')):
            k=os.path.basename(f)[:-4]
            if k not in BAD: C[k]=f
    return C
COMMON=re.compile(r'^(R01-0[12]$|R01-03P|R02-01_|R03-0[1-9]|R04-0[178]|R05-01|R06-0[123]|R07-0[1-8]|R08-03|R09-0[39]|R10-(03|06|07|11|12|15)|R11-0[24]|R12-01|R14-01|R15-01|W01-0[1-8]|W02-0[1-6]|W03-0[1-5]|W04-0[1-3]|W05-0[12]|W06-0[1-3]|W07-01|W08-0[1-9]|W08-1[37]|W09-0[123]|W10-0[1-4]|W11-0[1-8]|W11-15|W12-0[12]|W13-01P_|W13-0[23]|W14-0[123]|W16-0[2-9]P|W17-01|S01-01|S04-0[34]P|S05-0|D03-0|D09-0|D11-0|M01-0[1-6]|M02-0|M03-0|M05-0|M06-0|E05-0|E11-01|OM|W20-0|W21-0|M04-0[89]|CO-)')
RARE=re.compile(r'^(EM|D09-1[0-9]|D11-|D12-|D17-|I|E0[1-9]|E13|M01-(08|09|10)|M04-1[78]|R03-(09|1[0-9]|2|3|4|5)|R07-(1|2)|R09-(1|2)|R10-(03[B-I]|2|3|4)|W09-06|W10-1|W11-1[6-9]|W11-2|W13-(0[6-9]|1)|R16|R14-0[2-5]|R15-0[2-8])')
_P=None
def pool():
    global _P
    if _P is None:
        C=catalogue(); names=list(C)+['none','other','back','light']; ims={}
        for k,f in C.items():
            a=cv2.imread(f,cv2.IMREAD_UNCHANGED); a=a if a.shape[2]==4 else np.dstack([a,np.full(a.shape[:2],255,np.uint8)]); L=[]
            for s in (240,120,60,30): q=s/max(a.shape[:2]); L.append(cv2.resize(a,(max(4,round(a.shape[1]*q)),max(4,round(a.shape[0]*q))),interpolation=cv2.INTER_AREA))
            ims[k]=L
        w=[.35 if RARE.match(k) and not COMMON.match(k) else 5. if COMMON.match(k) else 1.2 for k in C]; w=[x*(2.2 if k.startswith('R02-01_') else 3 if k in ('R01-01','R01-02') else 1) for x,k in zip(w,C)]; tot=sum(w)
        w+=[tot*.13,tot*.08,tot*.03,tot*.03]; _P={'names':names,'ims':ims,'w':np.cumsum(w)/sum(w),'bg':[],'seen':0}
    return _P
def background(rnd):   # a real road picture and the boxes the teacher found in it
    P=pool()
    if len(P['bg'])<90 or P['seen']>260:
        A=P.setdefault('files',[f for f in sorted(glob.glob(D+'real/*.json')) if sum(map(ord,os.path.basename(f)[:26]))%11]); f=rnd.choice(A); im=cv2.imread(f[:-5]+'.jpg')
        if len(P['bg'])<90: P['bg'].append((im,json.load(open(f))))
        else: P['bg'][rnd.randrange(90)]=(im,json.load(open(f))); P['seen']=0
    P['seen']+=1; return rnd.choice(P['bg'])
def patch(rnd,s,free=True):   # a piece of a real picture, s x s
    for _ in range(12):
        im,J=background(rnd); H,W=im.shape[:2]; s_=min(s,H-2,W-2); y=rnd.randint(0,max(0,min(H-s_,int(J['hz']+(40 if free else 10)-s_/2)))) if J['hz']>s_/2 else 0; x=rnd.randint(0,W-s_)
        if not any(b[2]<x+s_ and b[4]>x and b[3]<y+s_ and b[5]>y for b in J['b']): return im[y:y+s_,x:x+s_].copy()
    return im[y:y+s_,x:x+s_].copy()
def recolor(a,k,rnd):   # warning signs come in yellow, orange and yellow-green; route plaques in several colours
    b=a[:,:,:3].astype(np.int32); r=rnd.random(); src=None
    yel=(abs(b-np.array([72,208,255])).sum(2)<90); org=(abs(b-np.array([33,146,247])).sum(2)<90)
    if k[0]=='W' or k[:2] in ('OM','G2') or k.startswith('M04-0'):
        if org.mean()>.15 and r<.45 and not k.startswith(('W20','W21','M04')): src,to=org,(72,208,255)
        elif yel.mean()>.15 and r<.12: src,to=yel,(33,146,247)
        elif yel.mean()>.15 and r<(.6 if re.match(r'W11-0[12]|W11-15|W16|S',k) else .05): src,to=yel,(40,220,200)
    if src is not None: a=a.copy(); a[:,:,:3][src]=to
    return a
WORDS='MAIN OAK PINE ELM PARK LAKE HILL RIVER FOUNDERS PLUM CREEK WILCOX PERRY RIDGE MEADOWS WOLFENSBERGER CAFE PIZZA BANK AUTO DENTAL LIQUOR SALE LEASE OPEN TACOS GRILL MARKET SALON REPAIR TIRES HOTEL INN GAS FUEL FITNESS CHURCH SCHOOL PHARMACY COFFEE BURGER STORAGE HOMES REALTY NOW HIRING CAR WASH WELCOME TO THE CENTER PLAZA SQUARE MALL VILLAGE FAMILY CARE CLINIC'.split(); SUF='St Ave Blvd Dr Rd Ln Pkwy Way Ct Pl Cir Trl'.split()
_F={}
def text(t,font,h,col,wght=700):
    from PIL import Image,ImageDraw,ImageFont
    k=(font,h,wght)
    if k not in _F:
        f=ImageFont.truetype(D+'../dl_fonts/'+font,h)
        try: f.set_variation_by_axes([wght])
        except Exception: pass
        _F[k]=f
    f=_F[k]; b=f.getbbox(t); im=Image.new('L',(max(1,b[2]-b[0]+2),max(1,b[3]-b[1]+2)),0); ImageDraw.Draw(im).text((1-b[0],1-b[1]),t,font=f,fill=255); return np.asarray(im)
def put(a,m,x,y,col):
    h,w=m.shape; H,W=a.shape[:2]; x0,y0=max(0,x),max(0,y); x1,y1=min(W,x+w),min(H,y+h)
    if x1<=x0 or y1<=y0: return
    q=(m[y0-y:y1-y,x0-x:x1-x]/255.)[:,:,None]; a[y0:y1,x0:x1,:3]=(a[y0:y1,x0:x1,:3]*(1-q)+np.array(col)*q).astype(np.uint8)
def plaque(rnd,kind):   # a sign that is not in the catalogue: street name, business, billboard; or the grey back of a sign
    if kind=='back':
        s=120; a=np.zeros((s,s,4),np.uint8); g=rnd.randint(70,190); c=(g,g,int(g*rnd.uniform(.92,1.03)),255); sh=rnd.choice(['r','r','d','o','t','c']); w=rnd.uniform(.5,.98)*s if sh=='r' else s-2
        if sh=='r': cv2.rectangle(a,(int(s/2-w/2),1),(int(s/2+w/2),s-2),c,-1)
        else: n={'d':4,'o':8,'t':3,'c':40}[sh]; o={'d':0,'o':math.pi/8,'t':math.pi/2,'c':0}[sh]; cv2.fillPoly(a,[np.int32([[s/2+s*.49*math.cos(o+2*math.pi*i/n),s/2+s*.49*math.sin(o+2*math.pi*i/n)] for i in range(n)])],c,cv2.LINE_AA)
        if rnd.random()<.6: x=s//2; a[:,x-4:x+5,:3]=np.uint8(np.clip(g*rnd.uniform(.5,.9),0,255))
        return a
    W=rnd.randint(70,240); H=int(min(200,max(26,W*rnd.choice([.2,.28,.4,.5,.7,1.,1.3])))); street=rnd.random()<.3; T=WORDS
    bg=rnd.choice([(84,115,0),(84,115,0),(160,85,0),(40,75,110),(240,240,240)]) if street else tuple(rnd.randint(0,255) for _ in range(3)); lum=.11*bg[0]+.59*bg[1]+.3*bg[2]; fg=(250,250,250) if lum<140 else rnd.choice([(20,20,20),(30,30,160),(120,50,10)]); a=np.zeros((H,W,4),np.uint8); a[:,:]=(*bg,255)
    if not street and rnd.random()<.3: a[:,:,3]=0; cv2.ellipse(a,(W//2,H//2),(W//2-1,H//2-1),0,0,360,(*bg,255),-1)
    if rnd.random()<.6: cv2.rectangle(a,(2,2),(W-3,H-3),(*fg,255),max(1,H//40))
    n=1 if street or H<50 else rnd.randint(1,4); font='Overpass_wght_.ttf' if street else rnd.choice(['Overpass_wght_.ttf','Oswald_wght_.ttf','Pacifico-Regular.ttf','PlayfairDisplay_wght_.ttf','Bangers-Regular.ttf'])
    for i in range(n):
        t=rnd.choice(T).title()+' '+rnd.choice(SUF) if street else rnd.choice(T)+(' '+rnd.choice(T) if rnd.random()<.3 else ''); h=int(H/n*rnd.uniform(.45,.75)); m=text(t if street or rnd.random()<.6 else t.title(),font,max(8,h//4*4),None); q=min(1,(W-10)/m.shape[1]); m=cv2.resize(m,(max(1,int(m.shape[1]*q)),max(1,int(m.shape[0]*q))),interpolation=cv2.INTER_AREA); put(a,m,(W-m.shape[1])//2,int(H*(i+.5)/n-m.shape[0]/2),fg)
    if not street and rnd.random()<.4: r=rnd.randint(5,max(6,H//3)); cv2.circle(a,(rnd.randint(r,max(r,W-r)),rnd.randint(r,max(r,H-r))),r,(*[rnd.randint(0,255) for _ in range(3)],255),-1,cv2.LINE_AA)
    return a
def camera(g,rnd,s):   # what the phone does to the picture
    g=g.astype(np.float32)
    if rnd.random()<.85: g=cv2.GaussianBlur(g,(0,0),rnd.uniform(.25,.62+min(.7,s/90)))
    if rnd.random()<.3: n=rnd.randint(2,max(2,min(7,int(s/9)+2))); K=np.zeros((n,n),np.float32); (K.__setitem__((n//2,slice(None)),1/n) if rnd.random()<.6 else np.fill_diagonal(K,1/n) if rnd.random()<.5 else K.__setitem__((slice(None),n//2),1/n)); g=cv2.filter2D(g,-1,K)
    if rnd.random()<.6: g=255*np.power(np.clip(g/255,0,1),math.exp(rnd.gauss(0,.25)))*rnd.uniform(.7,1.2)
    if rnd.random()<.4: g=g*np.array([rnd.uniform(.86,1.14) for _ in range(3)],np.float32)
    if rnd.random()<.3: m=g.mean(2,keepdims=True); g=m+(g-m)*rnd.uniform(.3,1.4)
    if rnd.random()<.18: v=rnd.uniform(.05,.45); g=g*(1-v)+v*rnd.uniform(110,240)
    if rnd.random()<.7: g=g+np.random.normal(0,rnd.uniform(1,10),g.shape).astype(np.float32)
    g=np.clip(g,0,255).astype(np.uint8)
    if rnd.random()<.45: g=cv2.imdecode(cv2.imencode('.jpg',g,[1,rnd.randint(35,92)])[1],1)
    return g
def lesson(seed,force=None,size=None):
    rnd=random.Random(seed); np.random.seed(seed%2**31); P=pool(); names=P['names']; k=force or names[int(np.searchsorted(P['w'],rnd.random()))]; s=size or math.exp(rnd.uniform(math.log(10),math.log(95)))
    if k=='light':
        for _ in range(30):
            im,J=background(rnd); B=[b for b in J['b'] if b[0]==1 and b[1]>.42 and max(b[4]-b[2],b[5]-b[3])>9]
            if B: b=rnd.choice(B); break
        else: k='none'
        if k=='light': w=max(b[4]-b[2],b[5]-b[3])*rnd.uniform(1.05,1.4); cx,cy=(b[2]+b[4])/2+rnd.gauss(0,.05)*w,(b[3]+b[5])/2+rnd.gauss(0,.05)*w; c=cv2.getRectSubPix(im,(max(6,round(w)),)*2,(cx,cy)); return cv2.resize(camera(c,rnd,w) if rnd.random()<.5 else c,(N,N),interpolation=cv2.INTER_LINEAR),names.index(k)
    m=1+2*rnd.uniform(.02,.2); cs=max(8,round(s*m))
    if k=='none' and rnd.random()<.8: g=max((patch(rnd,cs,False) for _ in range(rnd.choice([1,3,6]))),key=lambda q: float(q.std())); return cv2.resize(camera(g,rnd,cs) if rnd.random()<.6 else g,(N,N),interpolation=cv2.INTER_AREA if g.shape[0]>N*1.5 else cv2.INTER_LINEAR),names.index(k)
    if k=='none':   # a sign cut in half, or far too small in its box, is no sign to match
        k0=rnd.choice(names[:-4]); L=P['ims'][k0]; bad=True
    else: k0=k; bad=False
    if k in ('other','back'): a=plaque(rnd,k)
    else: L=P['ims'][k0]; a=recolor(next((q for q in reversed(L) if max(q.shape[:2])>=min(240,s*1.6)),L[0]),k0,rnd)
    up=2 if s<40 else 1; S=cs*up; bg=cv2.resize(patch(rnd,cs),(S,S),interpolation=cv2.INTER_LINEAR).astype(np.float32); h,w=a.shape[:2]; q=s*up/max(h,w); yaw=math.radians(max(-62,min(62,rnd.gauss(0,20)))); c=math.cos(yaw); hw,hh=w*q/2*c,h*q/2; sk=math.sin(yaw)*rnd.uniform(0,.22)*min(1,hw/max(hh,1)); ro=math.radians(rnd.gauss(0,3.2)); sh=rnd.gauss(0,.025)
    if bad: z=rnd.choice([.3,.45,2.2,3.]); hw*=z; hh*=z
    r=max(hw,hh)/(s*up/2) if not bad else 1; hw/=max(r,.55); hh/=max(r,.55); cx=S/2+rnd.gauss(0,.035)*s*up; cy=S/2+rnd.gauss(0,.035)*s*up
    if bad: cx+=rnd.choice([-1,1])*rnd.uniform(.2,.6)*S; cy+=rnd.uniform(-.4,.4)*S
    p=[(-hw,-hh*(1+sk)),(hw,-hh*(1-sk)),(hw,hh*(1-sk)),(-hw,hh*(1+sk))]; p=[(cx+x*math.cos(ro)-y*math.sin(ro)+sh*y,cy+x*math.sin(ro)+y*math.cos(ro)) for x,y in p]; M=cv2.getPerspectiveTransform(np.float32([[0,0],[w,0],[w,h],[0,h]]),np.float32(p))
    al=a[:,:,3:].astype(np.float32)/255; g=cv2.warpPerspective(np.dstack([a[:,:,:3]*al,al]),M,(S,S),flags=cv2.INTER_LINEAR); lum=float(bg.mean()); gain=min(1.15,max(.2,(lum/112)**.55))*rnd.uniform(.55,1.4)
    if lum<50 and rnd.random()<.93: gain=rnd.uniform(.4,1.5)   # at night the headlights light the signs up
    if rnd.random()<.75 and k0!='back':   # the post
        pw=max(1,int(hw*rnd.uniform(.08,.2))); x=int(cx+rnd.gauss(0,.05)*hw); y=int(cy); g0=lum*rnd.uniform(.35,1.3); bg[max(0,y):,max(0,x-pw//2):max(0,x-pw//2)+pw]=g0
    col=g[:,:,:3]*gain*np.array([rnd.uniform(.85,1.15) for _ in range(3)],np.float32)+g[:,:,3:]*rnd.uniform(-5,40)*min(1,lum/80); v=rnd.uniform(0,.45)*(rnd.random()<.3); col=col*(1-v)+g[:,:,3:]*v*rnd.uniform(120,235)*min(1,gain)
    t=np.linspace(-1,1,S,dtype=np.float32); col*=1+(t[None,:,None]*rnd.uniform(-.2,.2)+t[:,None,None]*rnd.uniform(-.25,.25))
    if rnd.random()<.16:   # a tree's shadow
        z=cv2.resize(np.random.rand(rnd.randint(2,6),rnd.randint(2,6)).astype(np.float32),(S,S),interpolation=cv2.INTER_CUBIC); col*=np.where(z>rnd.uniform(.35,.65),1,rnd.uniform(.35,.75))[:,:,None]
    o=bg*(1-g[:,:,3:])+np.clip(col,0,255*np.maximum(g[:,:,3:],1e-3))
    if rnd.random()<.1: x=rnd.randint(0,S-1); y=rnd.randint(0,S-1); r=rnd.uniform(.08,.28)*S; f=patch(rnd,max(6,int(2*r))); f=cv2.resize(f,(S,S)); K=np.zeros((S,S,1),np.float32); K=cv2.ellipse(np.zeros((S,S),np.float32),(x,y),(int(r)+1,int(r*rnd.uniform(.4,1.6))+1),rnd.uniform(0,180),0,360,1.,-1)[:,:,None]; o=o*(1-K)+f*K   # a branch in front
    if up>1: o=cv2.resize(o,(cs,cs),interpolation=cv2.INTER_AREA)
    o=camera(o,rnd,s); return cv2.resize(o,(N,N),interpolation=cv2.INTER_AREA if cs>N*1.5 else cv2.INTER_LINEAR),names.index(k)
def batch(seeds): r=[lesson(s) for s in seeds]; return np.stack([a for a,_ in r]),np.array([c for _,c in r])
prep=lambda x: ((torch.from_numpy(x[:,:,:,::-1].copy()).float()-torch.from_numpy(MEAN))/torch.from_numpy(STD)).permute(0,3,1,2).contiguous()
def rows(names): own=[]; [own.extend([i]*SUB.get(k,1)) for i,k in enumerate(names)]; return own
def same(a,b):   # near enough: the same sign but for its letter (R10-11 and R10-11A), or the same text sign family
    f=lambda k: re.sub(r'(?<=\d)[A-Z]{1,2}$','',k.split('_')[0])+('_'+k.split('_')[1] if '_' in k else ''); return f(a)==f(b)
if __name__=='__main__' and sys.argv[1]=='train':
    steps=int(sys.argv[2]); torch.set_num_threads(int(sys.argv[3])); torch.manual_seed(1); torch.set_flush_denormal(True); names=pool()['names']; json.dump(names,open(D+'names.json','w')); own=rows(names); net=Net(len(own),own).to(memory_format=torch.channels_last); print(len(names),'classes',sum(p.numel() for p in net.parameters())/1e6,'M numbers',flush=True)
    if len(sys.argv)>4: net.load_state_dict(torch.load(sys.argv[4])); print('from',sys.argv[4])
    B=96; opt=torch.optim.AdamW(net.parameters(),2.5e-3,weight_decay=2e-2); sch=torch.optim.lr_scheduler.OneCycleLR(opt,2.5e-3,total_steps=steps,pct_start=.1); ema=torch.optim.swa_utils.AveragedModel(net,multi_avg_fn=torch.optim.swa_utils.get_ema_multi_avg_fn(.998),use_buffers=True); ex=ProcessPoolExecutor(2); sd=10**6 if len(sys.argv)<5 else 5*10**8
    def nx():
        global sd; sd+=B; return ex.submit(batch,range(sd,sd+B))
    q=[nx() for _ in range(6)]; t0=time.time(); run=0; hit=0
    V={z:[lesson(7000+i,None,z) for i in range(400)] for z in (14,20,30,50)}
    def exam(n):
        n.eval(); r=[]
        with torch.no_grad(), torch.autocast('cpu',torch.bfloat16):
            for z,L in V.items(): o=n(prep(np.stack([a for a,_ in L]))).float().argmax(1).tolist(); r.append(f"{z} px {sum(a==c for a,(_,c) in zip(o,L))/len(L):.2f}/{sum(a==c or same(names[a],names[c]) for a,(_,c) in zip(o,L))/len(L):.2f}")
        print('   made-up signs right (exact / same family):',', '.join(r),flush=True)
    for step in range(1,steps+1):
        x,y=q.pop(0).result(); q.append(nx()); net.train(); y=torch.from_numpy(y)
        with torch.autocast('cpu',torch.bfloat16): o=net(prep(x).contiguous(memory_format=torch.channels_last))
        o=o.float(); hit+=(o.argmax(1)==y).float().mean().item(); l=F.cross_entropy((o-F.one_hot(y,o.shape[1])*.12*min(1,step/1500))*24,y,label_smoothing=.03); opt.zero_grad(); l.backward(); nn.utils.clip_grad_norm_(net.parameters(),5.); opt.step(); sch.step(); ema.update_parameters(net); run+=l.item()
        if step%100==0: print(step,f'loss {run/100:.3f} right {hit/100:.3f} {time.time()-t0:.0f}s',flush=True); run=hit=0
        if step%1000==0 or step==steps: torch.save(ema.module.state_dict(),D+'match.pt'); exam(ema.module)
    print('done')

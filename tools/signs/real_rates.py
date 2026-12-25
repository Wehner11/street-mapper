# final numbers for the app: matcher with the three left-hand signs, every crop also mirrored. Writes app_real.json (weights) and prints what single looks at real signs say.
import os; WORK=os.environ.get('SIGN_WORK','./sign_work/'); REPO=os.path.join(os.path.dirname(os.path.abspath(__file__)),'..','..','')   # WORK: folder with the drawings (png/), the road pictures (real/) and the results
import sys, json, os, re, cv2, numpy as np, onnxruntime as ort
sys.argv=['x','no']; D=WORK+''; os.chdir(D); sys.path.insert(0,REPO+'tools/signs'); import mark
A=json.load(open('app_finds.json')); J=json.load(open(REPO+'models/sl/match1.json')); NM=J['names']; mir=np.array(J['mirror']); n=len(NM); T=mark.T; K=sorted(T); so=ort.SessionOptions(); so.intra_op_num_threads=2; M=ort.InferenceSession('match_l.onnx',so,providers=['CPUExecutionProvider']); im=None; nm=None; X=[]
for f,c,s,x0,y0,x1,y1 in A:
    if f!=nm: im=cv2.imread('real/'+f[:-5]+'.jpg'); nm=f
    w=max(6,max(x1-x0,y1-y0)*1.22); g=cv2.getRectSubPix(im,(round(w),)*2,((x0+x1)/2,(y0+y1)/2)); X.append(cv2.resize(g,(64,64),interpolation=cv2.INTER_AREA if w>96 else cv2.INTER_LINEAR)[:,:,::-1])
X=np.stack(X).astype(np.uint8); run=lambda X: np.concatenate([M.run(None,{'x':X[i:i+64]})[0] for i in range(0,len(X),64)]); O=run(X); Q=run(X[:,:,::-1].copy()); np.save('app3_o.npy',O); np.save('app3_q.npy',Q)
two=O[:,:n].copy(); two[:,mir]=np.maximum(two[:,mir],Q[:,mir]); top=np.sort(two,1)[:,::-1]; q=np.load('app_fit_s.npz'); I,y=q['I'],q['y']; s=np.clip(np.array([A[i][2] for i in I]),1e-3,.999); px=np.array([max(A[i][5]-A[i][3],A[i][6]-A[i][4]) for i in I]); F=np.c_[np.log(s/(1-s)),top[I,0],top[I,0]-top[I,5],O[I][:,n:n+4],np.log(px/25)]
def fit(Z,y,l2=1.5):
    w=np.zeros(Z.shape[1]+1); Q=np.c_[Z,np.ones(len(Z))]
    for _ in range(80):
        p=1/(1+np.exp(-Q@w)); g=Q.T@(p-y)+l2*np.r_[w[:-1],0]; H=(Q*(p*(1-p))[:,None]).T@Q+np.diag(np.r_[np.full(len(w)-1,l2),1e-6]); w-=np.linalg.solve(H,g)
    return w
mu,sd=F.mean(0),F.std(0); Z=(F-mu)/sd; fo=np.array([K.index(A[i][0])%10 for i in I]); P=np.zeros(len(y))
for k in range(10): tr=fo!=k; w=fit(Z[tr],y[tr]); P[~tr]=1/(1+np.exp(-np.c_[Z[~tr],np.ones((~tr).sum())]@w))
print(' | '.join(f'p>={t}: {100*(y[P>=t]==1).sum()/155:.0f}%, {int((y[P>=t]==0).sum())} wrong' for t in (.1,.15,.2,.3,.4,.5,.6,.7))); w=fit(Z,y); W=[round(float(a),2) for a in w[:-1]/sd]; b=round(float(w[-1]-(w[:-1]*mu/sd).sum()),2); print(W,b); json.dump({'w':W,'b':b},open('app_real.json','w'))
# night and day apart, and by size
dark=np.array([cv2.imread('real/'+A[i][0][:-5]+'.jpg').mean()<48 for i in I])
for nme,k in (('night',dark),('day',~dark),('under 18 px',px<18),('18-35 px',(px>=18)&(px<35)),('bigger',px>=35)): print(f'{nme:12s} real {int(y[k].sum())}, at p>=.4 found {int(((P>=.4)&k&(y==1)).sum())}, wrong {int(((P>=.4)&k&(y==0)).sum())}; score alone >=.28: {int(((s>=.28)&k&(y==1)).sum())}, wrong {int(((s>=.28)&k&(y==0)).sum())}')

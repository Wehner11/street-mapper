# how a list of finds (picture -> [[class, score, x0,y0,x1,y1,...]]) does against the labels made by eye, by size of the thing in the picture
import os; WORK=os.environ.get('SIGN_WORK','./sign_work/'); REPO=os.path.join(os.path.dirname(os.path.abspath(__file__)),'..','..','')   # WORK: folder with the drawings (png/), the road pictures (real/) and the results
import json
D=WORK+''; T=json.load(open(D+'truth.json')); BIN=[0,11,16,24,40,9999]
def iou(a,b):
    i=max(0,min(a[2],b[2])-max(a[0],b[0]))*max(0,min(a[3],b[3])-max(a[1],b[1])); return i/((a[2]-a[0])*(a[3]-a[1])+(b[2]-b[0])*(b[3]-b[1])-i+1e-9)
def mark(F,thr,name='',show=True):
    R={0:[[0,0] for _ in BIN[1:]],1:[[0,0] for _ in BIN[1:]]}; ex=[0,0]; bad=[]
    for f,tr in T.items():
        P=sorted([p for p in F.get(f,[]) if p[1]>=thr[int(p[0])]],key=lambda p:-p[1]); used=set()
        for q,x0,y0,x1,y1 in tr:
            if q not in 'sl': continue
            c=0 if q=='s' else 1; z=max(x1-x0,y1-y0); b=next(i for i in range(5) if z<BIN[i+1]); j=next((i for i,p in enumerate(P) if i not in used and int(p[0])==c and iou(p[2:6],(x0,y0,x1,y1))>.3),None); R[c][b][1]+=1
            if j is not None: R[c][b][0]+=1; used.add(j)
        for i,p in enumerate(P):
            if i in used or any(iou(p[2:6],t[1:])>.15 for t in tr): continue
            ex[int(p[0])]+=1; bad.append((f,p))
    if show: print(f'{name:14s} thr {thr[0]:.2f}/{thr[1]:.2f} | signs '+' '.join(f'{a}/{b}' for a,b in R[0])+f' = {100*sum(a for a,_ in R[0])/sum(b for _,b in R[0]):.0f}%'+' | lights '+' '.join(f'{a}/{b}' for a,b in R[1])+f' = {100*sum(a for a,_ in R[1])/sum(b for _,b in R[1]):.0f}%'+f' | wrong {ex[0]} signs {ex[1]} lights on {len(T)} pictures')
    return R,ex,bad
if __name__=='__main__':
    F={f:json.load(open(D+'real/'+f))['b'] for f in T}; [mark(F,(t,t),'D-FINE lesson') for t in (.12,.2,.28,.35,.42,.5)]

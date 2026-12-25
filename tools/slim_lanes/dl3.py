# the rest of comma10k (MIT): imgs/ (older camera) and imgs2/ (newer, sharper camera)
import subprocess,os,concurrent.futures as cf,urllib.parse,time
R='/tmp/claude-0/s/547582387994/scratchpad/c10k/'
L=open(R+'list.txt').read().split('\n'); S=set(L); T=[]
for l in L:
    d=l.split('/')[0]
    if d in ('imgs','imgs2') and l.endswith('.png'):
        m=l.replace('imgs','masks',1)
        if m in S: T+= [l,m]
for d in ('imgs','imgs2','masks','masks2'): os.makedirs(R+d,exist_ok=True)
def g(p):
    o=R+p
    if os.path.exists(o) and os.path.getsize(o)>1000: return 1
    for k in range(3):
        r=subprocess.run(['curl','-sSf','-m','60','-o',o+'.t','https://raw.githubusercontent.com/commaai/comma10k/master/'+urllib.parse.quote(p)],capture_output=True)
        if r.returncode==0: os.rename(o+'.t',o); return 1
        time.sleep(1+k)
    return 0
print(len(T)//2,'pictures wanted',flush=True)
with cf.ThreadPoolExecutor(16) as ex: print(sum(ex.map(g,T)),'files there',flush=True)

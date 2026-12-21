import subprocess,random,os,concurrent.futures as cf,urllib.parse,time
R='/tmp/claude-0/s/547582387994/scratchpad/c10k/'
L=subprocess.check_output(['git','ls-tree','-r','HEAD','--name-only'],cwd=R+'repo',text=True).split('\n')
L=[l for l in L if l.startswith('imgs/')]; random.Random(1).shuffle(L); L=L[:2600]
os.makedirs(R+'imgs',exist_ok=True); os.makedirs(R+'masks',exist_ok=True)
def g(p):
    o=R+p
    if os.path.exists(o) and os.path.getsize(o)>1000: return 1
    for k in range(3):
        r=subprocess.run(['curl','-sSf','-m','40','-o',o+'.t','https://raw.githubusercontent.com/commaai/comma10k/master/'+urllib.parse.quote(p)],capture_output=True)
        if r.returncode==0: os.rename(o+'.t',o); return 1
        time.sleep(1+k)
    return 0
with cf.ThreadPoolExecutor(12) as ex: print(sum(ex.map(g,[q for l in L for q in (l,'masks/'+l[5:])])),flush=True)

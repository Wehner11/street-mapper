# The app's car/person finder (COCO-SSD lite MobileNetV2, TensorFlow.js graph) -> ONNX, same weights.
# The TF graph's own resize loop is left out: the page already draws the picture at 300x300 (input here: 1x3x300x300, -1..1).
import json, numpy as np, onnx, sys, glob
from onnx import helper as H, numpy_helper as NH, TensorProto as T
# usage: python3 -I det2onnx.py <folder with model.json and group1-shard*> <out.onnx>   (those files: git show 395c8bb:models/det/...)
R=sys.argv[1].rstrip('/')+'/'; OUT=sys.argv[2]; j=json.load(open(R+'model.json')); nodes={n['name']:n for n in j['modelTopology']['node']}
buf=b''.join(open(f'{R}{p}','rb').read() for g in j['weightsManifest'] for p in g['paths']); W={}; o=0
for g in j['weightsManifest']:
    for w in g['weights']:
        n=int(np.prod(w['shape'])) if w['shape'] else 1; dt={'float32':np.float32,'int32':np.int32}[w['dtype']]
        W[w['name']]=np.frombuffer(buf,dt,n,o).reshape(w['shape']); o+=n*4
assert o==len(buf),(o,len(buf))
def attr(n,k,d=None):
    a=n.get('attr',{}).get(k); 
    if a is None: return d
    if 'list' in a: return [int(x) for x in a['list'].get('i',[])]
    for q in ('i','f','b','s','type'): 
        if q in a: return int(a[q]) if q=='i' else a[q]
    return a
out=[]; init={}; done={}; cnt=[0]
def nm(p='t'): cnt[0]+=1; return f'{p}{cnt[0]}'
def add(op,ins,**k): r=nm(op.lower()+'_'); out.append(H.make_node(op,ins,[r],name=r,**k)); return r
def const(a): 
    a=np.asarray(a); n=nm('c'); init[n]=NH.from_array(a,n); return n
START=None
def val(name): # constant value of a tf node, or None
    name=name.split(':')[0].lstrip('^'); n=nodes[name]
    if name in W: return W[name]
    if n['op']=='Identity': return val(n['input'][0])
    return None
lay={} # onnx tensor -> 'NCHW' or 'NHWC' (4-D pictures) or None
def get(name):
    name=name.lstrip('^'); 
    if name.endswith(':0'): name=name[:-2]
    if name in done: return done[name]
    n=nodes[name]; op=n['op']; I=[i for i in n.get('input',[]) if not i.startswith('^')]
    if name==START: done[name]='image'; lay['image']='NCHW'; return 'image'
    if name in W: r=const(W[name]); done[name]=r; return r
    if op in('Conv2D','DepthwiseConv2dNative'):
        x=get(I[0]); w=val(I[1]); assert lay[x]=='NCHW'; st=attr(n,'strides')[1:3]; pad=n['attr']['padding']['s']; pad=bytes(pad).decode() if isinstance(pad,list) else pad
        if op=='Conv2D': k=w.transpose(3,2,0,1); grp=1
        else: h_,w_,c_,m_=w.shape; k=w.transpose(2,3,0,1).reshape(c_*m_,1,h_,w_); grp=c_
        r=add('Conv',[x,const(k.copy())],group=grp,strides=st,auto_pad='SAME_UPPER' if pad=='SAME' else 'VALID',kernel_shape=list(k.shape[2:])); lay[r]='NCHW'
    elif op=='BiasAdd' or op in('Add','Sub','Mul'):
        a,b=get(I[0]),get(I[1]); la,lb=lay.get(a),lay.get(b)
        if 'NCHW' in (la,lb):
            def fix(z,name_,lz):
                if lz=='NCHW': return z
                v=val(name_); assert v is not None,(name,name_); v=np.asarray(v)
                if v.ndim==0: return const(v)
                return const(v.reshape(-1)[None,:,None,None] if v.ndim==1 or v.size==max(v.shape) else v.transpose(0,3,1,2))
            a,b=fix(a,I[0],la),fix(b,I[1],lb); r=add({'BiasAdd':'Add'}.get(op,op),[a,b]); lay[r]='NCHW'
        else: r=add({'BiasAdd':'Add'}.get(op,op),[a,b])
    elif op=='AddN':
        a=get(I[0]); r=a
        for i in I[1:]:
            b=get(i); 
            if lay.get(r)=='NCHW' and lay.get(b)!='NCHW': v=np.asarray(val(i)); b=const(v.reshape(-1)[None,:,None,None])
            q=add('Add',[r,b]); lay[q]=lay.get(r); r=q
    elif op=='FusedBatchNorm':
        x=get(I[0]); s,b,m,v=[const(np.asarray(val(i))) for i in I[1:5]]; r=add('BatchNormalization',[x,s,b,m,v],epsilon=float(attr(n,'epsilon',1e-3))); lay[r]='NCHW'
    elif op=='Relu6': x=get(I[0]); r=add('Clip',[x,const(np.float32(0)),const(np.float32(6))]); lay[r]=lay.get(x)
    elif op=='Sigmoid': x=get(I[0]); r=add('Sigmoid',[x]); lay[r]=lay.get(x)
    elif op=='Exp': r=add('Exp',[get(I[0])])
    elif op=='Identity': r=get(I[0])
    elif op=='Reshape':
        x=get(I[0]); 
        if lay.get(x)=='NCHW': x=add('Transpose',[x],perm=[0,2,3,1])
        shp=SH(name); r=add('Reshape',[x,const(np.array(shp,np.int64))])
    elif op=='ConcatV2': xs=[get(i) for i in I[:-1]]; ax=int(np.asarray(val(I[-1])).reshape(-1)[0]); r=add('Concat',xs,axis=ax)
    elif op=='Slice': x=get(I[0]); b,s=[np.asarray(val(i)).astype(np.int64) for i in I[1:3]]; e=np.where(s<0,np.iinfo(np.int64).max,b+s); r=add('Slice',[x,const(b),const(e)])
    elif op=='ExpandDims': r=add('Unsqueeze',[get(I[0]),const(np.array([int(np.asarray(val(I[1])).reshape(-1)[0])],np.int64))])
    elif op=='Squeeze': r=add('Squeeze',[get(I[0]),const(np.array(attr(n,'squeeze_dims'),np.int64))])
    else: raise SystemExit(f'no rule for {op} {name} {I}')
    done[name]=r; return r

def SH(name): return [1,-1,91] if name.endswith('/Reshape_1') else [1,-1,4]     # BoxPredictor_k: boxes 1x?x4, classes 1x?x91
START='Preprocessor/sub'
# the network: picture -> raw box numbers and class scores for 1917 anchor boxes
bx=add('Concat',[get(f'BoxPredictor_{k}/Reshape') for k in range(6)],axis=1)
cl=add('Concat',[get(f'BoxPredictor_{k}/Reshape_1') for k in range(6)],axis=1)
cl=add('Sigmoid',[cl])
b,z=[val('Postprocessor/Slice/'+k).astype(np.int64) for k in('begin','size')]; print('class slice',b,z); assert list(b)==[0,0,1]
# only the best class of every anchor is used: (score, class) -> two small outputs instead of 1917x90
cl=add('Slice',[cl,const(np.array([1],np.int64)),const(np.array([91],np.int64)),const(np.array([2],np.int64))])
# decode the boxes: anchors (y0,x0,y1,x1), scales from the graph itself
A=val('Postprocessor/ExpandDims')[0].astype(np.float32); print('anchors',A.shape,A[:2])
s1=float(val('ConstantFolding/Postprocessor/Decode/div_recip')); s2=float(val('ConstantFolding/Postprocessor/Decode/div_2_recip')); half=float(val('ConstantFolding/Postprocessor/Decode/div_4_recip')); print('scales',s1,s2,half)
h=A[:,2]-A[:,0]; w=A[:,3]-A[:,1]; cy=A[:,0]+h*half; cx=A[:,1]+w*half
yx=add('Slice',[bx,const(np.array([0],np.int64)),const(np.array([2],np.int64)),const(np.array([2],np.int64))])
hw=add('Slice',[bx,const(np.array([2],np.int64)),const(np.array([4],np.int64)),const(np.array([2],np.int64))])
c=add('Add',[add('Mul',[yx,const((np.stack([h,w],1)*s1)[None].astype(np.float32))]),const(np.stack([cy,cx],1)[None].astype(np.float32))])
r=add('Mul',[add('Exp',[add('Mul',[hw,const(np.float32(s2))])]),const((np.stack([h,w],1)*half)[None].astype(np.float32))])
lo=add('Sub',[c,r]); hi=add('Add',[c,r])
out.append(H.make_node('Concat',[lo,hi],['boxes'],name='boxes',axis=2)); out.append(H.make_node('Identity',[cl],['scores'],name='scores'))
g=H.make_graph(out,'cars',[H.make_tensor_value_info('image',T.FLOAT,[1,3,300,300])],[H.make_tensor_value_info('boxes',T.FLOAT,[1,1917,4]),H.make_tensor_value_info('scores',T.FLOAT,[1,1917,90])],list(init.values()))
m=H.make_model(g,opset_imports=[H.make_opsetid('',13)]); m.ir_version=8; m=onnx.shape_inference.infer_shapes(m); onnx.checker.check_model(m)
onnx.save(m,OUT); import collections,os; print(collections.Counter(n.op_type for n in out), os.path.getsize(OUT))
import onnxruntime as ort
so=ort.SessionOptions(); so.graph_optimization_level=ort.GraphOptimizationLevel.ORT_ENABLE_BASIC; so.optimized_model_filepath='cars.onnx'; ort.InferenceSession(OUT,so,providers=['CPUExecutionProvider'])
m=onnx.load('cars.onnx'); print(collections.Counter(n.op_type for n in m.graph.node), os.path.getsize('cars.onnx'), m.opset_import)
s=ort.InferenceSession('cars.onnx'); o=s.run(None,{'image':np.zeros((1,3,300,300),np.float32)}); print([x.shape for x in o], o[1].max())

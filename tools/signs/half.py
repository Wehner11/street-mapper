# 16-bit weights with a cast in front of each: half the download, the same answers
import sys, onnx, numpy as np
from onnx import numpy_helper as nh, helper as h, TensorProto as T
a,b=sys.argv[1:3]; m=onnx.load(a); g=m.graph; new=[]; keep=[]
for t in g.initializer:
    v=nh.to_array(t)
    if v.dtype==np.float32 and v.size>256: keep.append(nh.from_array(v.astype(np.float16),t.name+'_h')); new.append(h.make_node('Cast',[t.name+'_h'],[t.name],to=T.FLOAT,name=t.name+'_c'))
    else: keep.append(t)
del g.initializer[:]; g.initializer.extend(keep); n=list(g.node); del g.node[:]; g.node.extend(new+n); onnx.checker.check_model(m); onnx.save(m,b); print(len(new),'weights halved')

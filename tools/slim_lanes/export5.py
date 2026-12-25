# Lane model v3 -> one ONNX file: encoder + small decoder. usage: export5.py <weights.pt> <out.onnx> [sh]
# Seven maps come out: left line, right line (both only where there is paint), every painted line, the road's edge, road, vehicles, own car.
import sys,torch,onnx,numpy as np
from onnx import helper,numpy_helper,TensorProto,compose
W,OUT=sys.argv[1],sys.argv[2]; SH=float(sys.argv[3]) if len(sys.argv)>3 else 1.0
sys.argv=['train3.py','0','1']   # train3 reads its own arguments when imported
from train3 import Dec8
m=Dec8(); m.load_state_dict(torch.load(W)); m.eval()
class Out(torch.nn.Module):
    def __init__(s): super().__init__(); s.m=m
    def forward(s,*f):
        o=s.m(*f); p=o[:,3:4]+SH; return torch.cat([torch.minimum(o[:,0:1],p),torch.minimum(o[:,1:2],p),p,o[:,4:5],o[:,5:6],o[:,6:7],o[:,7:8]],1)
x=(torch.randn(1,24,80,160),torch.randn(1,40,40,80),torch.randn(1,80,20,40),torch.randn(1,1280,10,20))
torch.onnx.export(Out().eval(),x,'dec5.onnx',input_names=['f2','f3','f4','f8'],output_names=['output'],opset_version=17,dynamo=False)
e=onnx.load('enc.onnx'); d=onnx.load('dec5.onnx')
if e.opset_import[0].version!=17: e=onnx.version_converter.convert_version(e,17)
e.ir_version=d.ir_version=8
j=compose.merge_models(e,d,io_map=list(zip([o.name for o in e.graph.output],['f2','f3','f4','f8'])),prefix1='e/',prefix2='d/'); g=j.graph
def ren(a,b):
    for n in g.node:
        for i,v in enumerate(n.input):
            if v==a: n.input[i]=b
        for i,v in enumerate(n.output):
            if v==a: n.output[i]=b
    for v in list(g.input)+list(g.output):
        if v.name==a: v.name=b
ren(g.input[0].name,'input'); ren(g.output[0].name,'output'); onnx.checker.check_model(j); onnx.save(j,OUT); print('MB',j.ByteSize()/1e6,[[d.dim_value for d in o.type.tensor_type.shape.dim] for o in g.output])

# join the encoder and the trained small decoder into one onnx, fp16-stored weights stay fp32-run. usage: export.py out.onnx
import sys,torch,onnx,numpy as np; sys.argv=[sys.argv[0],'1','2',sys.argv[1]]
from train2 import Dec
from onnx import helper,numpy_helper,TensorProto,compose
m=Dec(); m.load_state_dict(torch.load('slim2.pt')); m.eval()
class Out(torch.nn.Module):
    def __init__(s): super().__init__(); s.m=m
    def forward(s,*f): return s.m(*f)
x=(torch.randn(1,24,80,160),torch.randn(1,40,40,80),torch.randn(1,80,20,40),torch.randn(1,1280,10,20))
torch.onnx.export(Out().eval(),x,'dec.onnx',input_names=['f2','f3','f4','f8'],output_names=['output'],opset_version=17,dynamo=False)
e=onnx.load('enc.onnx'); d=onnx.load('dec.onnx'); print('opsets',[o.version for o in e.opset_import],[o.version for o in d.opset_import])
if e.opset_import[0].version!=17: e=onnx.version_converter.convert_version(e,17)
e.ir_version=d.ir_version=8
j=compose.merge_models(e,d,io_map=list(zip([o.name for o in e.graph.output],['f2','f3','f4','f8'])),prefix1='e/',prefix2='d/')
g=j.graph
# keep the outside names the app uses
def ren(a,b):
    for n in g.node:
        for i,v in enumerate(n.input):
            if v==a: n.input[i]=b
        for i,v in enumerate(n.output):
            if v==a: n.output[i]=b
    for v in list(g.input)+list(g.output):
        if v.name==a: v.name=b
ren(g.input[0].name,'input'); ren(g.output[0].name,'output')
onnx.checker.check_model(j); onnx.save(j,sys.argv[3]); print('MB',j.ByteSize()/1e6)

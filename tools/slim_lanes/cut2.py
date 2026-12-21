import onnx
from onnx import helper,TensorProto
m=onnx.load('../lm2/egolanes.onnx')
S=[('encoder.2/encoder.2.1/Add_output_0',[1,24,80,160]),('encoder.3/encoder.3.1/Add_output_0',[1,40,40,80]),('encoder.4/encoder.4.2/Add_output_0',[1,80,20,40]),('encoder.8/encoder.8.2/Mul_output_0',[1,1280,10,20])]
f=['/BEVBackbone/encoder.%s/'%s.split('/')[0].split('.')[1]+s.split('/',1)[1] for s,_ in S]
allo={o for n in m.graph.node for o in n.output}; assert all(x in allo for x in f),f
vi=[helper.make_tensor_value_info(x,TensorProto.FLOAT,s) for x,(_,s) in zip(f,S)]
# encoder only: walk back from the wanted outputs
need=set(f); keep=[]
for n in reversed(m.graph.node):
    if any(o in need for o in n.output): keep.append(n); need|=set(n.input)
keep.reverse()
g=helper.make_graph(keep,'enc',list(m.graph.input),vi,[i for i in m.graph.initializer if i.name in need])
e=helper.make_model(g,opset_imports=m.opset_import,ir_version=m.ir_version); onnx.save(e,'enc.onnx')
for v in vi: m.graph.output.append(v)
onnx.save(m,'teach.onnx'); print(len(keep),e.ByteSize()/1e6)

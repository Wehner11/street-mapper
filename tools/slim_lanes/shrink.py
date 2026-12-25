# Store weights as float16 but compute in float32 (a Cast after each big weight; ORT folds it at load).
# Also turns an all-float16 graph (openpilot) into float32 compute with float16 storage.
import sys, onnx, numpy as np
from onnx import numpy_helper, helper, TensorProto
src, dst = sys.argv[1], sys.argv[2]
m = onnx.load(src); g = m.graph
F16, F32 = TensorProto.FLOAT16, TensorProto.FLOAT
# 1) float16 compute -> float32: inputs, outputs, value_info, Cast targets, constants
for vi in list(g.input) + list(g.output) + list(g.value_info):
    if vi.type.tensor_type.elem_type == F16: vi.type.tensor_type.elem_type = F32
for n in g.node:
    for a in n.attribute:
        if n.op_type == 'Cast' and a.name == 'to' and a.i == F16: a.i = F32
        if a.name == 'value' and a.t.data_type == F16:
            a.t.CopyFrom(numpy_helper.from_array(numpy_helper.to_array(a.t).astype(np.float32), a.t.name))
        if a.type == onnx.AttributeProto.TENSOR and a.t.data_type == F16:
            a.t.CopyFrom(numpy_helper.from_array(numpy_helper.to_array(a.t).astype(np.float32), a.t.name))
    if n.op_type == 'ConstantOfShape':
        pass
# 2) every big float initializer stored as float16, cast back to float32
new_inits, casts = [], []
for t in g.initializer:
    a = numpy_helper.to_array(t)
    if a.dtype in (np.float32, np.float16) and a.size >= 1024:
        nm = t.name + '__h'
        new_inits.append(numpy_helper.from_array(a.astype(np.float16), nm))
        casts.append(helper.make_node('Cast', [nm], [t.name], to=F32))
    elif a.dtype == np.float16:
        new_inits.append(numpy_helper.from_array(a.astype(np.float32), t.name))
    else:
        new_inits.append(t)
del g.initializer[:]; g.initializer.extend(new_inits)
nodes = casts + list(g.node); del g.node[:]; g.node.extend(nodes)
onnx.save(m, dst)
print('saved', dst)

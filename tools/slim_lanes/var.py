import onnx,sys; from onnx import helper,numpy_helper,TensorProto; import numpy as np
for name,sh in (('paint0',0.0),('paint1',1.0),('paint2',2.0)):
    m=onnx.load('distill/slim4.onnx'); g=m.graph
    for n in g.node:
        for i,v in enumerate(n.output):
            if v=='output': n.output[i]='raw4'
        for i,v in enumerate(n.input):
            if v=='output': n.input[i]='raw4'
    I=lambda n,a: g.initializer.append(numpy_helper.from_array(np.array(a),n))
    I('sp',np.array([3,1],np.int64)); I('sh',np.array(sh,np.float32))
    # left and right lines count only where there is paint; the third map is every painted line
    g.node.extend([helper.make_node('Split',['raw4','sp'],['l3','pt'],axis=1),helper.make_node('Add',['pt','sh'],['ps']),helper.make_node('Min',['l3','ps'],['mn']),
      helper.make_node('Split',['mn','sp2'],['lr','ot'],axis=1),helper.make_node('Concat',['lr','ps'],['output'],axis=1)]); I('sp2',np.array([2,1],np.int64))
    onnx.checker.check_model(m); import os; os.makedirs('distill/v_'+name,exist_ok=True); onnx.save(m,'distill/v_%s/egolanes.onnx'%name)

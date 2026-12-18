// Runs object detection (cars, people, stop signs, hydrants...) off the main thread.
let model = null;
function b64(s){ const bin=atob(s), out=new Uint8Array(bin.length); for(let i=0;i<bin.length;i++) out[i]=bin.charCodeAt(i); return out; }
onmessage = async (ev) => {
  const m = ev.data;
  try {
    if (m.type === 'init'){
      importScripts(m.base+'lib/tf.min.js', m.base+'lib/coco-ssd.min.js');
      try { await tf.setBackend('webgl'); } catch(e){}
      await tf.ready();
      if (tf.getBackend() !== 'webgl') throw new Error('no graphics backend in worker');
      const url = m.base+'models/det/model.json', json = await (await fetch(url)).json();
      let src = url;
      const probe = await fetch(m.base+'models/det/'+json.weightsManifest[0].paths[0], {method:'HEAD'}).catch(()=>null);
      if (!probe || !probe.ok){
        const n = json.weightsManifest.reduce((a,g)=>a+g.paths.length,0), parts=[];
        for (let i=0;i<n;i++){ importScripts(m.base+`models/packed/det${i}.js`); parts.push(b64(PACKED.det[i])); PACKED.det[i]=null; }
        const all = new Uint8Array(parts.reduce((a,p)=>a+p.length,0)); let o=0; for(const p of parts){ all.set(p,o); o+=p.length; }
        src = tf.io.fromMemory({modelTopology:json.modelTopology, format:json.format, generatedBy:json.generatedBy, convertedBy:json.convertedBy,
          weightSpecs:json.weightsManifest.flatMap(g=>g.weights), weightData:all.buffer, signature:json.signature, userDefinedMetadata:json.userDefinedMetadata, modelInitializer:json.modelInitializer});
      }
      model = await cocoSsd.load({base:'lite_mobilenet_v2', modelUrl: src});
      postMessage({type:'ready'});
    } else if (m.type === 'run'){
      const r = await model.detect(m.img, 20, m.min||0.45); m.img.close?.();
      postMessage({type:'result', id:m.id, r});
    }
  } catch(e){ postMessage({type:'error', id:m.id, message:String(e && e.message || e)}); }
};

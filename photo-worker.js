// Squeezes a photo into a small JPEG away from the camera thread (signwatch.js keeps photos the sign finder had no time for).
onmessage = async ({data: {id, bm}}) => {
  try { const c = new OffscreenCanvas(bm.width, bm.height); c.getContext('2d').drawImage(bm, 0, 0); bm.close(); postMessage({id, blob: await c.convertToBlob({type: 'image/jpeg', quality: 0.88})}); }
  catch(e){ postMessage({id, err: String(e && e.message || e)}); }
};

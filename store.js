// Key-value storage on the phone (IndexedDB) for the map, the drive recorder and the post-processing worker.
// One connection per database. An iPhone may close it while the page is in the background: then it is opened again and the job is done once more.
const STORE = (name, table) => {
  let dbP = null;
  const open = () => dbP || (dbP = new Promise((res, rej) => { const r = indexedDB.open(name, 1);
    r.onupgradeneeded = () => r.result.createObjectStore(table);
    r.onsuccess = () => { const db = r.result; db.onclose = () => { dbP = null; }; db.onversionchange = () => { db.close(); dbP = null; }; res(db); };
    r.onerror = () => { dbP = null; rej(r.error); }; }));
  // f(store) makes its requests, all in one go: either everything is written or nothing. The answer is f's request's result (or what f returned).
  const run = async (mode, f) => { for (let k=0;;k++) try { const db = await open();
      return await new Promise((res, rej) => { const tx = db.transaction(table, mode); let out = null; tx.oncomplete = () => res(out && out.source !== undefined && 'readyState' in out ? out.result : out); tx.onerror = tx.onabort = () => rej(tx.error || new Error('storage')); out = f(tx.objectStore(table)); }); }
    catch(e){ dbP = null; if (k || (e && (e.name === 'QuotaExceededError' || e.name === 'DataCloneError'))) throw e; } };
  const range = p => IDBKeyRange.bound(p, p + '\uffff');
  return {run, range,
    get: k => run('readonly', s => s.get(k)),
    put: (k, v) => run('readwrite', s => { s.put(v, k); return true; }),
    del: k => run('readwrite', s => { s.delete(k); return true; }),
    keys: p => run('readonly', s => p == null ? s.getAllKeys() : s.getAllKeys(range(p))),
    wipe: p => run('readwrite', s => { s.delete(range(p)); return true; }),
    all: async p => { let K = null, V = null; await run('readonly', s => { K = s.getAllKeys(range(p)); V = s.getAll(range(p)); return true; }); return K.result.map((k, i) => [k, V.result[i]]); }};
};
if (typeof self !== 'undefined') self.STORE = STORE;

// IndexedDB storage: database "aletek-qa", stores records (by id), files (photo blobs by key), kv (settings, outbox, session).
const NAME = 'aletek-qa';
let dbp = null;
function open() {
  if (!dbp) {
    dbp = new Promise((resolve, reject) => {
      const r = indexedDB.open(NAME, 1);
      r.onupgradeneeded = () => { for (const s of ['records', 'files', 'kv']) r.result.createObjectStore(s); };
      r.onsuccess = () => resolve(r.result);
      r.onerror = () => reject(r.error);
    });
  }
  return dbp;
}
const req = (r) => new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
const done = (t) => new Promise((res, rej) => { t.oncomplete = () => res(); t.onerror = () => rej(t.error); t.onabort = () => rej(t.error); });

export function createIdbBackend() {
  return {
    async get(s, k) { const db = await open(); return req(db.transaction(s).objectStore(s).get(k)); },
    async put(s, k, v) { const db = await open(); const t = db.transaction(s, 'readwrite'); t.objectStore(s).put(v, k); await done(t); },
    async del(s, k) { const db = await open(); const t = db.transaction(s, 'readwrite'); t.objectStore(s).delete(k); await done(t); },
    async all(s) { const db = await open(); return req(db.transaction(s).objectStore(s).getAll()); },
    async keys(s) { const db = await open(); return req(db.transaction(s).objectStore(s).getAllKeys()); },
    async putMany(s, entries) { const db = await open(); const t = db.transaction(s, 'readwrite'); for (const [k, v] of entries) t.objectStore(s).put(v, k); await done(t); },
  };
}

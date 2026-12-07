// In-memory storage with the same interface as idb.js (used by tests).
export function createMemoryBackend() {
  const stores = { records: new Map(), files: new Map(), kv: new Map() };
  const clone = (v) => (v instanceof Blob ? v : structuredClone(v));
  return {
    async get(s, k) { const v = stores[s].get(k); return v === undefined ? undefined : clone(v); },
    async put(s, k, v) { stores[s].set(k, clone(v)); },
    async del(s, k) { stores[s].delete(k); },
    async all(s) { return [...stores[s].values()].map(clone); },
    async keys(s) { return [...stores[s].keys()]; },
  };
}

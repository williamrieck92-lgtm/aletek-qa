// Records on this device plus the outbox of changes waiting to sync.
import { mergeRecord } from '../lib/merge.js';

const IGNORE = new Set(['rev', 'history', 'updatedAt', 'updatedBy', 'device', '_dirty', '_baseRev']);
/** Same record apart from bookkeeping (rev, history, who/when saved). */
export function sameContent(a, b) {
  const pick = (r) => JSON.stringify(Object.keys(r).filter((k) => !IGNORE.has(k)).sort().map((k) => [k, r[k]]));
  return pick(a) === pick(b);
}

export function createRepo(backend) {
  const events = new EventTarget();
  const changed = () => {
    events.dispatchEvent(new Event('records-changed'));
    if (typeof window !== 'undefined') window.dispatchEvent(new Event('records-changed'));
  };
  const outbox = async () => (await backend.get('kv', 'outbox')) || [];
  let queue = Promise.resolve(); // serialise outbox read-modify-write
  const withOutbox = (fn) => (queue = queue.then(async () => { const ob = new Set(await outbox()); const r = await fn(ob); await backend.put('kv', 'outbox', [...ob]); return r; }));

  async function prepare(rec) {
    const prev = await backend.get('records', rec.id);
    const baseRev = prev ? (prev._dirty ? prev._baseRev ?? 0 : prev.rev ?? 0) : 0;
    // The screen was opened on an older copy and another device's change arrived meanwhile: keep both.
    if (prev && rec.rev && prev.rev >= rec.rev && !sameContent(prev, rec)) {
      const merged = mergeRecord({ ...rec, _dirty: true, _baseRev: rec.rev - 1 }, prev);
      return { ...merged, _baseRev: baseRev };
    }
    return { ...rec, _dirty: true, _baseRev: rec._baseRev ?? baseRev };
  }

  return {
    events,
    async save(rec) { const r = await prepare(rec); await backend.put('records', r.id, r); await withOutbox((ob) => ob.add(r.id)); changed(); return r; },
    async saveMany(recs) {
      const prepared = [];
      for (const rec of recs) prepared.push(await prepare(rec));
      if (backend.putMany) await backend.putMany('records', prepared.map((r) => [r.id, r]));
      else for (const r of prepared) await backend.put('records', r.id, r);
      await withOutbox((ob) => prepared.forEach((r) => ob.add(r.id)));
      changed();
      return prepared.length;
    },
    get: (id) => backend.get('records', id),
    async all({ kind } = {}) { const a = await backend.all('records'); return kind ? a.filter((r) => r.kind === kind) : a; },
    putPhoto: (key, blob) => backend.put('files', key, blob),
    getPhoto: (key) => backend.get('files', key),
    outbox,
    /** After a push: clear each record that hasn't changed since it was sent. */
    async markPushed(sent) {
      await withOutbox(async (ob) => {
        for (const s of sent) {
          const cur = await backend.get('records', s.id);
          if (!cur) continue;
          if (cur.rev !== s.rev || JSON.stringify(cur.history) !== JSON.stringify(s.history)) {
            // changed while it was being sent: what was sent is now the server's copy, the newer edit stays queued
            await backend.put('records', s.id, { ...cur, _baseRev: s.rev });
            continue;
          }
          const { _dirty, _baseRev, ...clean } = cur;
          await backend.put('records', s.id, clean);
          ob.delete(s.id);
        }
      });
    },
    kvGet: (k) => backend.get('kv', k),
    kvSet: (k, v) => backend.put('kv', k, v),
    /** Rows pulled from the server. Returns how many records changed here. */
    async applyRemote(rows) {
      let n = 0;
      const requeue = [];
      for (const row of rows) {
        const remote = row.data;
        const local = await backend.get('records', remote.id);
        if (local?._dirty && sameContent(local, remote)) {
          await backend.put('records', remote.id, remote); // the same change made on both devices
          await withOutbox((ob) => ob.delete(remote.id));
          n++;
        } else if (local?._dirty) {
          if (!(remote.rev > (local._baseRev ?? 0))) continue; // our own echo or older
          const merged = mergeRecord(local, remote);
          await backend.put('records', merged.id, merged);
          requeue.push(merged.id); n++;
        } else if (!local || (remote.rev ?? 0) >= (local.rev ?? 0)) {
          await backend.put('records', remote.id, remote); n++;
        }
      }
      if (requeue.length) await withOutbox((ob) => requeue.forEach((id) => ob.add(id)));
      if (n) changed();
      return n;
    },
  };
}

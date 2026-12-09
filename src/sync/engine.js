// Sync loop: pull rows newer than the last seen sequence number, merge them, push the outbox, upload new photos.
import { SignedOutError, isOffline } from './api.js';

export const photoPath = (rec, key) => `${rec.site}/${rec.id}/${key}`;
const toRow = (r) => {
  const { _dirty, _baseRev, ...data } = r;
  return { id: r.id, kind: r.kind, site: r.site || '', area: r.area || '', date: r.date || null, data, rev: r.rev || 0, deleted: !!r.deleted };
};

// Sequence numbers are taken when a row is written but become visible when its transaction commits, so a row can
// appear later with a lower number than one already seen. Each pull re-checks this many numbers below the last seen.
const OVERLAP = 300;

export function createSync({ repo, api, pageSize = 1000, batch = 25 }) {
  const events = new EventTarget();
  let state = { state: 'idle', waiting: 0, lastSync: null, message: '' };
  let running = null, timer = null, interval = null;
  const emit = (s) => {
    state = { ...state, ...s };
    events.dispatchEvent(new CustomEvent('sync-status', { detail: state }));
    if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('sync-status', { detail: state }));
  };

  async function cycle() {
    const out = { pulled: 0, pushed: 0, photos: 0 };
    if (!(await api.signedIn())) { emit({ state: 'signed-out', waiting: (await repo.outbox()).length }); return out; }
    emit({ state: 'syncing' });
    try {
      // pull
      let seq = (await repo.kvGet('lastSeq')) || 0;
      let from = Math.max(0, seq - OVERLAP);
      for (;;) {
        const index = await api.pullIndex(from, pageSize);
        if (!index.length) break;
        const need = [];
        for (const row of index) {
          const l = await repo.get(row.id);
          if (!l || row.rev > (l._dirty ? l._baseRev ?? 0 : l.rev ?? 0)) need.push(row.id);
        }
        for (let i = 0; i < need.length; i += 100) out.pulled += await repo.applyRemote(await api.fetchByIds(need.slice(i, i + 100)));
        from = index[index.length - 1].seq;
        if (from > seq) { seq = from; await repo.kvSet('lastSeq', seq); }
        if (index.length < pageSize) break;
      }
      // push
      const push = async () => {
        const ids = await repo.outbox();
        for (let i = 0; i < ids.length; i += batch) {
          const recs = (await Promise.all(ids.slice(i, i + batch).map((id) => repo.get(id)))).filter(Boolean);
          await api.upsert(recs.map(toRow));
          await repo.markPushed(recs);
          out.pushed += recs.length;
        }
      };
      await push();
      // photos
      const uploaded = new Set((await repo.kvGet('uploaded_photos')) || []);
      let marked = false;
      for (const rec of await repo.all()) {
        for (const p of rec.photos || []) {
          if (uploaded.has(p.key)) continue;
          const blob = await repo.getPhoto(p.key);
          if (!blob) continue; // taken on another device
          await api.uploadPhoto(photoPath(rec, p.key), blob);
          uploaded.add(p.key); out.photos++;
          await repo.kvSet('uploaded_photos', [...uploaded]);
        }
        // job lines record the upload on the record itself, so every device can tell the photo is safe in the cloud
        // (re-read first: the person may have changed the line while its photo uploaded)
        const cur = rec.kind === 'jobline' ? await repo.get(rec.id) : null;
        if (cur && (cur.photos || []).some((p) => !p.uploadedAt && uploaded.has(p.key))) {
          const t = new Date(Math.max(Date.now(), Date.parse(cur.updatedAt) + 1 || 0)).toISOString();
          await repo.save({ ...cur, photos: cur.photos.map((p) => (!p.uploadedAt && uploaded.has(p.key) ? { ...p, uploadedAt: t } : p)), rev: (cur.rev || 0) + 1, updatedAt: t });
          marked = true;
        }
      }
      if (marked) await push();
      emit({ state: 'idle', waiting: (await repo.outbox()).length, lastSync: new Date().toISOString(), message: '' });
    } catch (e) {
      const waiting = (await repo.outbox()).length;
      if (e instanceof SignedOutError) emit({ state: 'signed-out', waiting, message: e.message });
      else if (isOffline(e)) emit({ state: 'offline', waiting, message: '' });
      else emit({ state: 'error', waiting, message: e.message });
    }
    return out;
  }

  const syncNow = () => (running ??= cycle().finally(() => { running = null; }));
  const soon = (ms = 5000) => { clearTimeout(timer); timer = setTimeout(syncNow, ms); };

  return {
    events,
    status: () => state,
    syncNow,
    soon,
    start() {
      repo.events.addEventListener('records-changed', () => soon());
      if (typeof window !== 'undefined') {
        window.addEventListener('online', () => syncNow());
        document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') syncNow(); });
      }
      interval = setInterval(syncNow, 60000);
      return syncNow();
    },
    stop() { clearTimeout(timer); clearInterval(interval); },
    /** A photo's blob: from this device, or downloaded and kept. */
    async photo(rec, key) {
      const local = await repo.getPhoto(key);
      if (local) return local;
      const blob = await api.downloadPhoto(photoPath(rec, key));
      await repo.putPhoto(key, blob);
      const up = new Set((await repo.kvGet('uploaded_photos')) || []); up.add(key); await repo.kvSet('uploaded_photos', [...up]);
      return blob;
    },
  };
}

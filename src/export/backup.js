// Backup: one .zip with every record (records.json) and every photo stored on this device.
import { zipSync, strToU8 } from 'fflate';
import { download } from './excel.js';
import { todayISO } from '../lib/dates.js';

export async function exportBackup(ctx) {
  const recs = await ctx.repo.all();
  const files = { 'records.json': strToU8(JSON.stringify(recs.map(({ _dirty, _baseRev, ...r }) => r), null, 1)) };
  let photos = 0;
  for (const r of recs) for (const p of r.photos || []) {
    const blob = await ctx.repo.getPhoto(p.key);
    if (blob) { files[`photos/${p.key}`] = new Uint8Array(await blob.arrayBuffer()); photos++; }
  }
  const zip = zipSync(files, { level: 0 });
  download(new Blob([zip], { type: 'application/zip' }), `aletek-qa-backup-${todayISO()}.zip`);
  return { records: recs.length, photos };
}

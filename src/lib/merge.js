// Two devices changed the same record before syncing: keep the later edit, and keep the other version in its history.
const strip = ({ history, _dirty, _baseRev, ...rest }) => rest;

export function mergeRecord(local, remote) {
  if (!local?._dirty || !(remote.rev > (local._baseRev ?? 0))) return remote;
  const localWins = String(local.updatedAt) > String(remote.updatedAt);
  const [win, lose] = localWins ? [local, remote] : [remote, local];
  const history = [...(win.history || []), { at: new Date().toISOString(), by: 'sync', what: 'Edited on two devices – kept the later version', other: strip(lose) }];
  return { ...strip(win), history, rev: Math.max(local.rev || 0, remote.rev || 0) + 1, _dirty: true, _baseRev: remote.rev };
}

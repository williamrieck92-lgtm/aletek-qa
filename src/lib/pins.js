// Sign-off PINs: 4 digits, stored only as a salted SHA-256 hash in a synced `signer` record per person and site.
// A 4-digit PIN stops casual signing as someone else; it is not strong security.
const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
const key = (name) => String(name || '').trim().toLowerCase();

export const signerId = (site, name) => `signer:${site}:${key(name)}`;

async function digest(salt, pin) {
  return hex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`${salt}:${pin}`)));
}

export async function makeSigner(site, name, pin, by) {
  if (!/^\d{4}$/.test(String(pin))) throw new Error('The PIN must be 4 digits');
  const salt = hex(crypto.getRandomValues(new Uint8Array(16)));
  const t = new Date().toISOString();
  return { id: signerId(site, name), kind: 'signer', site, area: '', date: '', name: String(name).trim(), salt, hash: await digest(salt, pin), setAt: t, setBy: by, updatedAt: t, rev: 0, deleted: false, history: [] };
}

export async function checkPin(signer, pin) {
  if (!signer || signer.deleted || !/^\d{4}$/.test(String(pin))) return false;
  return (await digest(signer.salt, pin)) === signer.hash;
}

/** Wrong-PIN counter on this device: 5 wrong tries pause the name for 60 s. */
export function createLockout(repo, now = () => Date.now()) {
  const K = 'pin_lockout';
  const read = async () => (await repo.kvGet(K)) || {};
  return {
    async blocked(name) {
      const e = (await read())[key(name)];
      if (!e?.until) return 0;
      return Math.max(0, Math.ceil((e.until - now()) / 1000));
    },
    async fail(name) {
      const all = await read(); const e = all[key(name)] || { n: 0 };
      e.n += 1;
      if (e.n >= 5) { e.until = now() + 60_000; e.n = 0; }
      all[key(name)] = e; await repo.kvSet(K, all);
    },
    async ok(name) { const all = await read(); delete all[key(name)]; await repo.kvSet(K, all); },
  };
}

export function hasRole(settings, name, role) {
  const p = (settings?.people || []).find((x) => key(x.name) === key(name));
  return !!p && p.active !== false && (p.roles || []).includes(role);
}

// Supabase REST calls: sign-in (password + refresh), qa_records rows, qa-photos files.
export const TABLE = 'qa_records';
export const BUCKET = 'qa-photos';

export class SyncError extends Error { constructor(status, msg) { super(msg); this.status = status; } }
export class SignedOutError extends SyncError {}
export const isOffline = (e) => e instanceof TypeError || e?.name === 'AbortError';

export function createApi(cfg, kv) {
  const base = cfg.url.replace(/\/+$/, '');
  const enc = (p) => p.split('/').map(encodeURIComponent).join('/');
  let session; // cached from kv

  async function call(path, init = {}, auth = true, retried = false) {
    const h = new Headers(init.headers);
    h.set('apikey', cfg.anonKey);
    if (auth) h.set('Authorization', `Bearer ${await token(retried)}`);
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), 30000);
    try {
      const res = await fetch(base + path, { ...init, headers: h, signal: ctl.signal });
      if (res.status === 401 && auth && !retried) return call(path, init, auth, true); // token rejected (e.g. device clock wrong): refresh once, retry
      if (!res.ok) {
        const body = await res.text().catch(() => '');
        let msg = body;
        try { const j = JSON.parse(body); msg = j.error_description || j.msg || j.message || j.error || body; } catch {}
        throw new SyncError(res.status, `${res.status} ${msg}`.trim());
      }
      return res;
    } finally { clearTimeout(t); }
  }

  async function storeSession(j, email) {
    // admin: set per login in Supabase (app_metadata.qa_admin, which only the project owner can change)
    session = { access_token: j.access_token, refresh_token: j.refresh_token, expires_at: j.expires_at ?? Math.floor(Date.now() / 1000) + (j.expires_in ?? 3600), user_id: j.user?.id, email: j.user?.email || email, admin: j.user?.app_metadata ? j.user.app_metadata.qa_admin === true : undefined,
      // logins made by scripts/create-users.mjs start with must_set_password: they choose their own before using the app
      mustSetPassword: j.user?.user_metadata?.must_set_password === true };
    await kv.kvSet('session', session);
  }
  const getSession = async () => (session === undefined ? (session = (await kv.kvGet('session')) || null) : session);

  let refreshing = null; // one refresh at a time: the refresh token rotates
  async function token(force = false) {
    const s = await getSession();
    if (!s) throw new SignedOutError(401, 'Not signed in');
    if (!force && s.expires_at - 60 > Date.now() / 1000) return s.access_token;
    return (refreshing ??= refresh(s).finally(() => { refreshing = null; }));
  }
  async function refresh(s) {
    try {
      const r = await call('/auth/v1/token?grant_type=refresh_token', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ refresh_token: s.refresh_token }) }, false);
      const j = await r.json();
      await storeSession({ ...j, user: j.user ?? { id: s.user_id, email: s.email } }, s.email);
      return session.access_token;
    } catch (e) {
      if (e instanceof SyncError && (e.status === 400 || e.status === 401)) { session = null; await kv.kvSet('session', null); throw new SignedOutError(401, 'Sign in again to keep syncing'); }
      throw e;
    }
  }

  return {
    cfg,
    async signIn(email, password) {
      try {
        const r = await call('/auth/v1/token?grant_type=password', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: email.trim(), password }) }, false);
        await storeSession(await r.json(), email.trim());
      } catch (e) {
        if (isOffline(e)) throw new Error('Could not reach the server. Check the connection and try again.');
        throw new Error(e instanceof SyncError && e.status === 400 ? 'Email or password not accepted' : e.message);
      }
    },
    async signOut() { session = null; await kv.kvSet('session', null); },
    async mustSetPassword() { return (await getSession())?.mustSetPassword === true; },
    /** Change this login's password (and clear the "set your password" flag). */
    async setPassword(password) {
      if (String(password || '').length < 8) throw new Error('The password must be at least 8 characters');
      try {
        await call('/auth/v1/user', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password, data: { must_set_password: false } }) });
      } catch (e) {
        if (isOffline(e)) throw new Error('Could not reach the server. Check the connection and try again.');
        throw new Error(/different from the old/i.test(e.message) ? 'Choose a password different from the starting one' : e.message.replace(/^d+ /, ''));
      }
      session = { ...(await getSession()), mustSetPassword: false };
      await kv.kvSet('session', session);
    },
    async signedIn() { return !!(await getSession()); },
    async userId() { return (await getSession())?.user_id ?? null; },
    async email() { return (await getSession())?.email ?? ''; },
    /** Whether this login may change Settings. A session from before this was stored learns it from a token refresh. */
    // recheck: ask the server again (a refresh carries the latest admin flag), e.g. each time Settings opens
    async isAdmin({ recheck = false } = {}) {
      const s = await getSession();
      if (!s) return false;
      if (s.admin === undefined || recheck) { try { await token(true); } catch { return s.admin === true; } }
      return session?.admin === true;
    },
    token,
    /** id, seq and rev of rows after a sequence number (small: used to find what this device is missing). */
    async pullIndex(seq, limit = 1000) {
      const r = await call(`/rest/v1/${TABLE}?select=id,seq,rev&seq=gt.${seq}&order=seq.asc&limit=${limit}`);
      return r.json();
    },
    async fetchByIds(ids) {
      if (!ids.length) return [];
      const list = ids.map((i) => `"${String(i).replace(/"/g, '')}"`).join(',');
      const r = await call(`/rest/v1/${TABLE}?select=id,seq,rev,data&id=in.(${encodeURIComponent(list)})`);
      return r.json();
    },
    async pullSince(seq, limit = 500) {
      const r = await call(`/rest/v1/${TABLE}?select=id,seq,rev,data&seq=gt.${seq}&order=seq.asc&limit=${limit}`);
      return r.json();
    },
    async upsert(rows) {
      if (!rows.length) return;
      await call(`/rest/v1/${TABLE}?on_conflict=id`, { method: 'POST', headers: { 'Content-Type': 'application/json', Prefer: 'resolution=merge-duplicates,return=minimal' }, body: JSON.stringify(rows) });
    },
    async uploadPhoto(path, blob) {
      await call(`/storage/v1/object/${BUCKET}/${enc(path)}`, { method: 'POST', headers: { 'Content-Type': blob.type || 'image/jpeg', 'x-upsert': 'true' }, body: blob });
    },
    async downloadPhoto(path) {
      const r = await call(`/storage/v1/object/authenticated/${BUCKET}/${enc(path)}`);
      return new Blob([await r.arrayBuffer()], { type: r.headers.get('content-type') || 'image/jpeg' });
    },
  };
}

// Local stand-in for the Supabase endpoints the app uses (auth, qa_records, qa-photos storage), with CORS,
// so sync can be tested without touching the real project.   node scripts/standin.mjs [port=54321]
import http from 'node:http';
import path from 'node:path';

export function standin(port = 54321, users = { 'me@example.com': 'secret-pass' }, { admins = Object.keys(users), mustSet = [] } = {}) {
  const ids = Object.fromEntries(Object.keys(users).map((e, i) => [e, `00000000-0000-0000-0000-${String(i + 1).padStart(12, '0')}`]));
  const rows = new Map(); // id -> { id, kind, site, area, date, data, rev, deleted, updated_by, seq, updated_at }
  const objects = new Map(); // 'qa-photos/<path>' -> { data, type }
  const log = [];
  let seq = 0;
  const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*', 'Access-Control-Allow-Methods': 'GET,POST,PUT,PATCH,DELETE,OPTIONS' };
  const send = (res, code, body, type = 'application/json') => { res.writeHead(code, { ...cors, 'Content-Type': type }); res.end(typeof body === 'string' || body instanceof Uint8Array ? body : JSON.stringify(body)); };
  const read = (req) => new Promise((ok) => { const b = []; req.on('data', (c) => b.push(c)); req.on('end', () => ok(Buffer.concat(b))); });
  const userOf = (req) => { const m = /Bearer tok-(.+)$/.exec(req.headers.authorization || ''); return m && Object.values(ids).includes(m[1]) ? m[1] : null; };
  const adminIds = new Set(admins.map((e) => ids[e]));
  const meta = Object.fromEntries(Object.keys(users).map((e) => [ids[e], { must_set_password: mustSet.includes(e) }]));
  const emailOf = (uid) => Object.keys(ids).find((e) => ids[e] === uid);
  const token = (uid, email = emailOf(uid)) => ({ access_token: `tok-${uid}`, refresh_token: `ref-${uid}`, expires_in: 3600, expires_at: Math.floor(Date.now() / 1000) + 3600, user: { id: uid, email, app_metadata: { qa_admin: adminIds.has(uid) }, user_metadata: meta[uid] } });
  // Same rule as the trigger: Settings and job checks are changed only by admin logins; others' changes are skipped.
  const adminOnly = (id) => /^(settings|jobtemplate):/.test(id);

  // Same rule as the qa_records_touch trigger: an update that isn't newer than the stored row is a two-devices edit.
  const guard = (old, r) => {
    if (!old || r.rev > old.rev) return r;
    if (JSON.stringify(r.data) === JSON.stringify(old.data)) return old;
    const [win, lose] = String(r.data.updatedAt || '') > String(old.data.updatedAt || '') ? [r.data, old.data] : [old.data, r.data];
    const rev = old.rev + 1;
    const { history: _h, ...other } = lose;
    return { ...r, rev, deleted: !!win.deleted, data: { ...win, rev, history: [...(win.history || []), { at: new Date().toISOString(), by: 'sync', what: 'Edited on two devices – kept the later version', other }] } };
  };
  const server = http.createServer(async (req, res) => {
    const u = new URL(req.url, 'http://x');
    const body = await read(req);
    log.push(`${req.method} ${u.pathname}`);
    if (req.method === 'OPTIONS') return send(res, 204, '');
    if (!req.headers.apikey) return send(res, 401, { message: 'No API key found in request' });
    if (u.pathname === '/auth/v1/token') {
      const j = JSON.parse(body.toString() || '{}');
      if (u.searchParams.get('grant_type') === 'password') return users[j.email] === j.password ? send(res, 200, token(ids[j.email], j.email)) : send(res, 400, { error_description: 'Invalid login credentials' });
      const uid = String(j.refresh_token || '').replace(/^ref-/, '');
      return Object.values(ids).includes(uid) ? send(res, 200, token(uid)) : send(res, 400, { error_description: 'Invalid Refresh Token' });
    }
    const uid = userOf(req);
    if (!uid) return send(res, 401, { message: 'JWT required' });
    if (u.pathname === '/auth/v1/user' && req.method === 'PUT') { // a login changing its own password / metadata
      const j = JSON.parse(body.toString() || '{}');
      if (j.password !== undefined && String(j.password).length < 6) return send(res, 422, { msg: 'Password should be at least 6 characters.' });
      if (j.password !== undefined) users[emailOf(uid)] = j.password;
      if (j.data) meta[uid] = { ...meta[uid], ...j.data };
      return send(res, 200, token(uid).user);
    }
    if (u.pathname === '/rest/v1/qa_records') {
      if (req.method === 'GET') {
        const inIds = /^in\.\((.*)\)$/.exec(u.searchParams.get('id') || '');
        if (inIds) { const want = new Set(inIds[1].split(',').map((x) => x.replace(/^"|"$/g, ''))); return send(res, 200, [...rows.values()].filter((r) => want.has(r.id))); }
        const after = Number((u.searchParams.get('seq') || 'gt.0').replace('gt.', ''));
        const limit = Number(u.searchParams.get('limit') || 1000);
        const list = [...rows.values()].filter((r) => r.seq > after).sort((a, b) => a.seq - b.seq).slice(0, limit);
        return send(res, 200, u.searchParams.get('select') === 'id,seq,rev' ? list.map(({ id, seq: q, rev }) => ({ id, seq: q, rev })) : list);
      }
      if (req.method === 'POST') {
        for (const r of JSON.parse(body.toString())) if (!adminOnly(r.id) || adminIds.has(uid)) rows.set(r.id, { ...guard(rows.get(r.id), r), updated_by: uid, seq: ++seq, updated_at: new Date().toISOString() });
        return send(res, 201, '');
      }
    }
    const m = /^\/storage\/v1\/object\/(?:authenticated\/)?(qa-photos\/.+)$/.exec(u.pathname);
    if (m) {
      const key = decodeURIComponent(m[1]);
      if (req.method === 'POST') { objects.set(key, { data: new Uint8Array(body), type: req.headers['content-type'] }); return send(res, 200, { Key: key }); }
      if (req.method === 'GET') { const o = objects.get(key); return o ? send(res, 200, o.data, o.type) : send(res, 404, { message: 'Object not found' }); }
    }
    send(res, 404, { message: 'not found' });
  });
  const setAdmin = (email, on) => (on ? adminIds.add(ids[email]) : adminIds.delete(ids[email]));
  return new Promise((ok) => server.listen(port, () => ok({ server, port: server.address().port, rows, objects, log, setAdmin })));
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(import.meta.filename)) {
  const s = await standin(Number(process.argv[2] || 54321), { 'qa@example.com': 'qa-pass', 'qa2@example.com': 'qa-pass' });
  console.log(`stand-in on http://localhost:${s.port}  (qa@example.com / qa-pass)`);
}

import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { parseList, makePassword, createUsers } from '../scripts/create-users.mjs';

test('parseList reads name,email,admin rows and skips blanks and the header', () => {
  const rows = parseList('name,email,admin\nOp One,Op.One@example.com,no\n\nQC Two , qc.two@example.com , yes\n');
  assert.deepEqual(rows, [{ name: 'Op One', email: 'op.one@example.com', admin: false }, { name: 'QC Two', email: 'qc.two@example.com', admin: true }]);
});

test('makePassword gives 12 characters with no look-alike letters', () => {
  const a = makePassword(), b = makePassword();
  assert.equal(a.length, 12);
  assert.notEqual(a, b);
  assert.ok(!/[0O1lI]/.test(a));
});

test('createUsers makes confirmed logins with the admin flag and reports ones that already exist', async () => {
  const made = [];
  const srv = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      if (req.url !== '/auth/v1/admin/users' || req.headers.authorization !== 'Bearer svc' || req.headers.apikey !== 'svc') { res.writeHead(401); return res.end('{}'); }
      const j = JSON.parse(body);
      if (j.email === 'taken@example.com') { res.writeHead(422, { 'Content-Type': 'application/json' }); return res.end(JSON.stringify({ msg: 'A user with this email address has already been registered' })); }
      made.push(j);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ id: 'x', email: j.email }));
    });
  });
  await new Promise((ok) => srv.listen(0, ok));
  try {
    const out = await createUsers({ url: `http://localhost:${srv.address().port}`, key: 'svc', rows: [
      { name: 'Op One', email: 'op.one@example.com', admin: false },
      { name: 'QC Two', email: 'qc.two@example.com', admin: true },
      { name: 'Old', email: 'taken@example.com', admin: false },
    ] });
    assert.equal(made.length, 2);
    assert.equal(made[0].email_confirm, true);
    assert.equal(made[0].app_metadata.qa_admin, false);
    assert.equal(made[1].app_metadata.qa_admin, true);
    assert.equal(made[0].user_metadata.name, 'Op One');
    assert.equal(made[0].user_metadata.must_set_password, true, 'they choose their own password at first sign-in');
    assert.deepEqual(out.map((r) => r.status), ['created', 'created', 'exists']);
    assert.equal(out[0].password, made[0].password);
    assert.equal(out[2].password, '');
  } finally { srv.close(); }
});

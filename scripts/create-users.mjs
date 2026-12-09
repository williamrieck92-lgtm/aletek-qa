// Create QA app logins in bulk, from a list kept OUTSIDE this public repo.
//
//   $env:SUPABASE_SERVICE_KEY = "<service_role key from Supabase → Project Settings → API Keys>"
//   node scripts/create-users.mjs "C:\path\to\logins.csv"
//
// logins.csv: one person per line, `name,email,admin` (admin = yes/no). A header line is fine.
// Each new login is confirmed (no email sent) and gets a random starting password, which the person replaces with
// their own at first sign-in. The passwords are written to
// <list>-passwords.csv next to the list, for handing out; delete that file once everyone has theirs.
// Logins that already exist are left alone. The service_role key is only read from the environment and never stored.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const DEFAULT_URL = 'https://kelykmqzfajgzfogtkua.supabase.co';

export function parseList(text) {
  return text.split(/\r?\n/).map((l) => l.split(',').map((x) => x.trim())).filter(([name, email]) => email && email.includes('@'))
    .map(([name, email, admin = '']) => ({ name, email: email.toLowerCase(), admin: /^(y|yes|true|1|admin)$/i.test(admin) }));
}

const ALPHABET = 'abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export function makePassword(n = 12) {
  return [...crypto.randomBytes(n)].map((b) => ALPHABET[b % ALPHABET.length]).join('');
}

export async function createUsers({ url = DEFAULT_URL, key, rows }) {
  const out = [];
  for (const r of rows) {
    const password = makePassword();
    const res = await fetch(`${url}/auth/v1/admin/users`, {
      method: 'POST',
      headers: { apikey: key, Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: r.email, password, email_confirm: true, app_metadata: { qa_admin: r.admin }, user_metadata: { name: r.name, must_set_password: true } }),
    });
    const j = await res.json().catch(() => ({}));
    const msg = j.msg || j.message || j.error_description || j.error || '';
    if (res.ok) out.push({ ...r, status: 'created', password });
    else if (res.status === 422 && /already/i.test(msg)) out.push({ ...r, status: 'exists', password: '' });
    else out.push({ ...r, status: `failed: ${res.status} ${msg}`.trim(), password: '' });
  }
  return out;
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(import.meta.filename)) {
  const file = process.argv[2];
  const key = process.env.SUPABASE_SERVICE_KEY;
  if (!file || !key) {
    console.error('Usage: set $env:SUPABASE_SERVICE_KEY, then  node scripts/create-users.mjs "C:\\path\\to\\logins.csv"');
    process.exit(1);
  }
  if (path.resolve(file).startsWith(path.resolve(import.meta.dirname, '..'))) {
    console.error('Keep the list outside the qa-inspection folder: the repo is public.');
    process.exit(1);
  }
  const rows = parseList(fs.readFileSync(file, 'utf8'));
  const out = await createUsers({ url: process.env.SUPABASE_URL || DEFAULT_URL, key, rows });
  const pwFile = file.replace(/(\.csv)?$/i, '-passwords.csv');
  fs.writeFileSync(pwFile, 'name,email,password,admin,status\n' + out.map((r) => [r.name, r.email, r.password, r.admin ? 'yes' : 'no', r.status].join(',')).join('\n') + '\n');
  for (const r of out) console.log(`${r.status.padEnd(8)} ${r.email}${r.admin ? '  (admin)' : ''}`);
  console.log(`\n${out.filter((r) => r.status === 'created').length} created. Passwords: ${pwFile}`);
}

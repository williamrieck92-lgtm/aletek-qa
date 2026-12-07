// Local preview: builds, serves dist/ on 5190 and the Supabase stand-in on 54321.
// Open http://localhost:5190/?cloud=http://localhost:54321 and sign in as qa@example.com / qa-pass.
import { execSync } from 'node:child_process';
import path from 'node:path';
import { serve } from './serve.mjs';
import { standin } from './standin.mjs';
const ROOT = path.resolve(import.meta.dirname, '..');
execSync('node scripts/build.mjs', { cwd: ROOT, stdio: 'inherit' });
await standin(54321, { 'qa@example.com': 'qa-pass', 'qa2@example.com': 'qa-pass' });
await serve(path.join(ROOT, 'dist'), 5190);
console.log('http://localhost:5190/?cloud=http://localhost:54321  (qa@example.com / qa-pass)');

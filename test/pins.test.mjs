import { test } from 'node:test';
import assert from 'node:assert/strict';
import { signerId, makeSigner, checkPin, createLockout, hasRole } from '../src/lib/pins.js';
import { createRepo } from '../src/store/repo.js';
import { createMemoryBackend as memoryBackend } from '../src/store/memory.js';

test('a PIN is stored only as a salted hash', async () => {
  const a = await makeSigner('BDB', 'Op One', '4321', 'Op One');
  const b = await makeSigner('BDB', 'QC Two', '4321', 'QC Two');
  assert.equal(a.id, signerId('BDB', 'op one'));
  assert.equal(a.kind, 'signer');
  assert.ok(!JSON.stringify(a).includes('4321'));
  assert.notEqual(a.hash, b.hash);
  assert.notEqual(a.salt, b.salt);
});

test('checkPin accepts the right PIN and refuses a wrong one', async () => {
  const s = await makeSigner('BDB', 'Op One', '0007', 'Op One');
  assert.equal(await checkPin(s, '0007'), true);
  assert.equal(await checkPin(s, '0008'), false);
  assert.equal(await checkPin(null, '0007'), false);
});

test('a PIN must be 4 digits', async () => {
  await assert.rejects(makeSigner('BDB', 'Op One', '123', 'Op One'), /4 digits/);
  await assert.rejects(makeSigner('BDB', 'Op One', '12a4', 'Op One'), /4 digits/);
});

test('5 wrong PINs pause the name for a minute', async () => {
  const repo = createRepo(memoryBackend());
  let now = 1_000_000;
  const lock = createLockout(repo, () => now);
  for (let i = 0; i < 4; i++) await lock.fail('Op One');
  assert.equal(await lock.blocked('Op One'), 0);
  await lock.fail('op one');
  assert.equal(await lock.blocked('Op One'), 60);
  now += 30_000;
  assert.equal(await lock.blocked('Op One'), 30);
  now += 31_000;
  assert.equal(await lock.blocked('Op One'), 0);
  await lock.fail('Op One'); await lock.ok('Op One');
  for (let i = 0; i < 4; i++) await lock.fail('Op One');
  assert.equal(await lock.blocked('Op One'), 0, 'a right PIN resets the count');
});

test('hasRole reads the people list', () => {
  const s = { people: [{ name: 'QC Two', roles: ['verifier', 'qc'] }, { name: 'Op One' }, { name: 'Old QC', roles: ['qc'], active: false }] };
  assert.equal(hasRole(s, 'qc two', 'qc'), true);
  assert.equal(hasRole(s, 'Op One', 'verifier'), false);
  assert.equal(hasRole(s, 'Old QC', 'qc'), false);
});

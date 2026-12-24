import { test } from 'node:test';
import assert from 'node:assert/strict';
import { decryptPii, encryptPii, maskPan, sha256 } from '../src/lib/crypto.js';

test('PAN encryption round-trips and uses a fresh IV each time', () => {
  const pan = 'AKJPM4821H';
  const first = encryptPii(pan);
  const second = encryptPii(pan);
  assert.notEqual(first, second);
  assert.match(first, /^v1:/);
  assert.equal(first.includes(pan), false);
  assert.equal(decryptPii(first), pan);
  assert.equal(decryptPii(second), pan);
});

test('tampered ciphertext fails authentication', () => {
  const payload = encryptPii('AKJPM4821H');
  const parts = payload.split(':');
  parts[3] = `${parts[3].slice(0, -2)}AA`;
  assert.throws(() => decryptPii(parts.join(':')));
});

test('PAN masking reveals only the prefix and last character', () => {
  assert.equal(maskPan('AKJPM4821H'), 'AKJPM****H');
  assert.equal(maskPan('ABCPD1234Z'), 'ABCPD****Z');
});

test('sha256 is stable for token hashing', () => {
  assert.equal(sha256('abc'), sha256('abc'));
  assert.equal(sha256('abc').length, 64);
  assert.notEqual(sha256('abc'), sha256('abd'));
});

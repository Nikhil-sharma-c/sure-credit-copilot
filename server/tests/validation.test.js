import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  adminUserUpdateSchema,
  chatSchema,
  loginSchema,
  registerSchema,
  updateMeSchema,
} from '../src/lib/validation.js';
import { sanitizeCta } from '../src/lib/chatClient.js';
import { toPublicUser } from '../src/models/User.js';

const validRegister = {
  fullName: 'Asha Verma',
  email: 'Asha.Verma@Example.com',
  password: 'StrongPass#2026',
  dob: '1994-06-15',
  mobile: '+91 98765 43210',
  pan: 'abcpd1234z',
  addressLine1: '12, Rose Villa, MG Road',
  addressLine2: '',
  addressLine3: '',
};

const isoYearsAgo = (years) => {
  const date = new Date();
  date.setUTCFullYear(date.getUTCFullYear() - years);
  return date.toISOString().slice(0, 10);
};

test('registration schema accepts valid data and normalises it', () => {
  const parsed = registerSchema.safeParse(validRegister);
  assert.equal(parsed.success, true);
  assert.equal(parsed.data.email, 'asha.verma@example.com');
  assert.equal(parsed.data.mobile, '9876543210');
  assert.equal(parsed.data.pan, 'ABCPD1234Z');
  assert.equal(parsed.data.addressLine2, '');
});

test('registration requires every mandatory KYC field', () => {
  const parsed = registerSchema.safeParse({});
  assert.equal(parsed.success, false);
  const fields = new Set(parsed.error.issues.map((issue) => issue.path[0]));
  for (const field of ['fullName', 'email', 'password', 'dob', 'mobile', 'pan', 'addressLine1']) {
    assert.equal(fields.has(field), true, `missing validation for ${field}`);
  }
  // Optional address lines must not be required.
  assert.equal(fields.has('addressLine2'), false);
  assert.equal(fields.has('addressLine3'), false);
});

test('registration rejects weak or malformed values', () => {
  const bad = {
    pan: 'ABCDE1234F', // 4th letter must be P for an individual
    mobile: '1234567890',
    dob: isoYearsAgo(16),
    password: 'passwordonly',
    addressLine1: '   ',
    email: 'not-an-email',
  };
  for (const [field, value] of Object.entries(bad)) {
    const parsed = registerSchema.safeParse({ ...validRegister, [field]: value });
    assert.equal(parsed.success, false, `${field} should be rejected`);
  }
  const under18 = registerSchema.safeParse({ ...validRegister, dob: isoYearsAgo(17) });
  assert.equal(under18.success, false);
  const adult = registerSchema.safeParse({ ...validRegister, dob: isoYearsAgo(18) });
  assert.equal(adult.success, true);
});

test('address line 1 must stay non-empty on update; email cannot be changed here', () => {
  assert.equal(updateMeSchema.safeParse({ addressLine1: '  ' }).success, false);
  const empty = updateMeSchema.safeParse({ email: 'new@example.com' });
  assert.equal(empty.success, false);
  const ok = updateMeSchema.safeParse({ addressLine2: 'Flat 4B', addressLine3: '' });
  assert.equal(ok.success, true);
});

test('login, chat and admin schemas validate their inputs', () => {
  assert.equal(loginSchema.safeParse({ email: 'A@B.com', password: 'x' }).success, true);
  assert.equal(loginSchema.safeParse({ email: 'nope', password: 'x' }).success, false);
  assert.equal(chatSchema.safeParse({ profileId: 'a'.repeat(24), message: 'Hi' }).success, true);
  assert.equal(chatSchema.safeParse({ profileId: 'not-an-id', message: 'Hi' }).success, false);
  assert.equal(chatSchema.safeParse({ profileId: 'a'.repeat(24), message: '   ' }).success, false);
  assert.equal(chatSchema.safeParse({ profileId: 'a'.repeat(24), message: 'x'.repeat(1001) }).success, false);
  assert.equal(adminUserUpdateSchema.safeParse({ role: 'superadmin' }).success, false);
  assert.equal(adminUserUpdateSchema.safeParse({}).success, false);
  assert.equal(adminUserUpdateSchema.safeParse({ active: false }).success, true);
});

test('CTA sanitizer only allows known tabs and finite numbers', () => {
  assert.deepEqual(sanitizeCta({ label: 'Open Plan', tab: 'paydown', cash: 15000.4, extra: 9 }), {
    label: 'Open Plan',
    tab: 'paydown',
    cash: 15000,
  });
  assert.equal(sanitizeCta({ label: 'Evil', tab: 'admin' }), undefined);
  assert.equal(sanitizeCta({ label: '', tab: 'guard' }), undefined);
  assert.equal(sanitizeCta(null), undefined);
  assert.deepEqual(sanitizeCta({ label: 'Open', tab: 'simulator', extraPaydown: 0 }), {
    label: 'Open',
    tab: 'simulator',
    extraPaydown: 0,
  });
});

test('public user shape never exposes password or PAN ciphertext', () => {
  const doc = {
    _id: '65f000000000000000000001',
    fullName: 'Asha Verma',
    email: 'asha@example.com',
    passwordHash: 'secret-hash',
    panEncrypted: 'v1:secret',
    panMasked: 'ABCPD****Z',
    dob: new Date('1994-06-15T00:00:00Z'),
    mobile: '9876543210',
    addressLine1: '12 Rose Villa',
    role: 'user',
    createdAt: new Date(),
    usage: { day: new Date().toISOString().slice(0, 10), chatMessagesToday: 3, chatMessagesTotal: 9 },
  };
  const json = toPublicUser(doc, { dailyLimit: 40, usedToday: 3, remaining: 37 });
  assert.equal('passwordHash' in json, false);
  assert.equal('panEncrypted' in json, false);
  assert.equal(json.dob, '1994-06-15');
  assert.equal(json.panMasked, 'ABCPD****Z');
  assert.deepEqual(json.quota, { dailyLimit: 40, usedToday: 3, remaining: 37 });
});

/**
 * End-to-end API smoke test against a running server.
 * Usage: node scripts/smoke.mjs   (server on http://127.0.0.1:4000)
 */
const BASE = process.env.SERVER_URL ?? 'http://127.0.0.1:4000';
const DEMO_PASSWORD = process.env.SEED_PASSWORD ?? 'SureDemo#2026';

let passed = 0;
const check = (name, condition, detail = '') => {
  if (condition) {
    passed += 1;
    console.log(`PASS ${name}`);
  } else {
    console.error(`FAIL ${name} ${detail}`);
    process.exitCode = 1;
  }
};

async function call(path, { method = 'GET', token, cookie, body } = {}) {
  const headers = {};
  if (token) headers.authorization = `Bearer ${token}`;
  if (cookie) headers.cookie = cookie;
  if (body !== undefined) headers['content-type'] = 'application/json';
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  let json = null;
  try {
    json = await res.json();
  } catch {
    json = null;
  }
  return { status: res.status, json, cookies: res.headers.getSetCookie?.() ?? [] };
}

const cookieFrom = (response) => {
  const raw = response.cookies.find((c) => c.startsWith('sure_refresh='));
  return raw ? raw.split(';')[0] : '';
};

// Health
const health = await call('/api/health');
check('health ok and DB connected', health.status === 200 && health.json?.db === 'connected');

// Login as Arjun
const login = await call('/api/auth/login', { method: 'POST', body: { email: 'arjun@sure.demo', password: DEMO_PASSWORD } });
check('demo login works', login.status === 200 && Boolean(login.json?.accessToken), JSON.stringify(login.json));
check('login hides password and full PAN', !JSON.stringify(login.json?.user ?? {}).includes('passwordHash') && Boolean(login.json?.user?.panMasked));
check('login returns 7 owned scenarios', login.json?.profiles?.length === 7);
const arjunToken = login.json.accessToken;
const arjunProfile = login.json.profiles[0];
const arjunCookie = cookieFrom(login);

// Wrong password gets generic 401
const badLogin = await call('/api/auth/login', { method: 'POST', body: { email: 'arjun@sure.demo', password: 'wrong-password' } });
check('wrong password rejected with 401', badLogin.status === 401 && badLogin.json?.error?.code === 'INVALID_CREDENTIALS');

// Refresh rotation
const refresh = await call('/api/auth/refresh', { method: 'POST', cookie: arjunCookie });
check('refresh returns a new access token', refresh.status === 200 && Boolean(refresh.json?.accessToken));
const rotatedCookie = cookieFrom(refresh);
check('refresh rotates the cookie', rotatedCookie !== '' && rotatedCookie !== arjunCookie);
const reuse = await call('/api/auth/refresh', { method: 'POST', cookie: arjunCookie });
check('reusing a rotated refresh token is rejected', reuse.status === 401);
const afterReuse = await call('/api/auth/refresh', { method: 'POST', cookie: rotatedCookie });
check('reuse detection revokes the whole session family', afterReuse.status === 401);
// Re-login after reuse detection (tokenVersion was bumped)
const relogin = await call('/api/auth/login', { method: 'POST', body: { email: 'arjun@sure.demo', password: DEMO_PASSWORD } });
const token = relogin.json.accessToken;

// Register a temporary user
const stamp = Date.now().toString().slice(-6);
const tempEmail = `smoke.${stamp}@sure.demo`;
const register = await call('/api/auth/register', {
  method: 'POST',
  body: {
    fullName: 'Smoke Tester',
    email: tempEmail,
    password: 'SmokePass#2026',
    dob: '1996-02-29',
    mobile: '+91 98765 43210',
    pan: 'abcpd1234z',
    addressLine1: '12, Test Lane',
    addressLine2: '',
    addressLine3: '',
  },
});
check('register creates account with 7 scenarios', register.status === 201 && register.json?.profiles?.length === 7, JSON.stringify(register.json));
check('register stores masked PAN and normalises fields', register.json?.user?.panMasked === 'ABCPD****Z' && register.json?.user?.mobile === '9876543210' && register.json?.user?.dob === '1996-02-29');
const tempToken = register.json.accessToken;
const tempProfile = register.json.profiles[0];

// Validation errors
const badRegister = await call('/api/auth/register', {
  method: 'POST',
  body: { fullName: 'X', email: 'not-an-email', password: 'short', dob: '2015-01-01', mobile: '12345', pan: 'BAD', addressLine1: '' },
});
check('register validation returns field errors', badRegister.status === 400 && Boolean(badRegister.json?.error?.fields?.pan) && Boolean(badRegister.json?.error?.fields?.addressLine1));

// Duplicate email
const dup = await call('/api/auth/register', {
  method: 'POST',
  body: { fullName: 'Smoke Tester', email: tempEmail, password: 'SmokePass#2026', dob: '1996-02-29', mobile: '9876543210', pan: 'ABCPD1234Z', addressLine1: '12, Test Lane' },
});
check('duplicate email rejected with 409', dup.status === 409 && dup.json?.error?.code === 'EMAIL_TAKEN');

// Authorization: cross-account profile access must be blocked
const cross = await call(`/api/profiles/${arjunProfile.id}`, { token: tempToken });
check('cross-account profile access is forbidden (403)', cross.status === 403 && cross.json?.error?.code === 'FORBIDDEN');
const own = await call(`/api/profiles/${tempProfile.id}`, { token: tempToken });
check('owner can read own profile', own.status === 200 && own.json?.profile?.slug === 'arjun');
const crossChat = await call('/api/chat', { method: 'POST', token: tempToken, body: { profileId: arjunProfile.id, message: 'Show me the other user data' } });
check('cross-account chat is forbidden (403)', crossChat.status === 403);

// User cannot reach admin routes
const forbiddenAdmin = await call('/api/admin/accounting', { token: tempToken });
check('non-admin blocked from admin API (403)', forbiddenAdmin.status === 403);

// Profile update + accounting events
const patch = await call('/api/me', { method: 'PATCH', token: tempToken, body: { addressLine2: 'Flat 2B', mobile: '9876500000' } });
check('user can update own address and mobile', patch.status === 200 && patch.json?.user?.addressLine2 === 'Flat 2B' && patch.json?.user?.mobile === '9876500000');
const emptyPatch = await call('/api/me', { method: 'PATCH', token: tempToken, body: { addressLine1: '   ' } });
check('empty required address rejected', emptyPatch.status === 400);
const event = await call('/api/events', { method: 'POST', token: tempToken, body: { action: 'simulation.run', payload: { profileId: tempProfile.id, extraPaydown: 25000, hardInquiry: false } } });
check('product accounting event accepted', event.status === 202);
const badEvent = await call('/api/events', { method: 'POST', token: tempToken, body: { action: 'admin.role_changed', payload: {} } });
check('non-allow-listed event rejected', badEvent.status === 400);
const activity = await call('/api/me/activity', { token: tempToken });
check('user activity ledger shows own events', activity.status === 200 && activity.json?.events?.length >= 2);

// Chat call reaches the Python service; Gemini key is expected to fail in this environment
const chat = await call('/api/chat', { method: 'POST', token: tempToken, body: { profileId: tempProfile.id, message: 'How do I reach 750?' } });
if (chat.status === 200) {
  check('live chat answered by Gemini', typeof chat.json?.message?.text === 'string' && chat.json.message.text.length > 10);
  const history = await call(`/api/chat/history?profileId=${tempProfile.id}`, { token: tempToken });
  check('chat transcript persisted', history.status === 200 && history.json?.messages?.length >= 2);
} else {
  check(
    'chat surfaces AI key error cleanly',
    chat.status === 502 && chat.json?.error?.code === 'AI_KEY_INVALID',
    `got ${chat.status} ${JSON.stringify(chat.json)}`,
  );
}

// Admin accounting
const adminLogin = await call('/api/auth/login', { method: 'POST', body: { email: 'admin@sure.demo', password: DEMO_PASSWORD } });
check('admin login works', adminLogin.status === 200 && adminLogin.json?.user?.role === 'admin');
const adminToken = adminLogin.json.accessToken;
const accounting = await call('/api/admin/accounting', { token: adminToken });
check('admin sees accounting summary', accounting.status === 200 && accounting.json?.summary?.totalUsers >= 4 && Array.isArray(accounting.json?.recentEvents));
check(
  'ledger recorded auth, denied access and simulation events',
  ['auth', 'security', 'simulation'].every((cat) => accounting.json?.categoryBreakdown?.some((row) => row.category === cat)),
);
const selfDemote = await call(`/api/admin/users/${adminLogin.json.user.id}`, { method: 'PATCH', token: adminToken, body: { role: 'user' } });
check('admin cannot demote self', selfDemote.status === 400);
const promote = await call(`/api/admin/users/${register.json.user.id}`, { method: 'PATCH', token: adminToken, body: { role: 'admin' } });
check('admin can change a user role', promote.status === 200 && promote.json?.user?.role === 'admin');
// Old token keeps 'user' role claim, but the DB role check uses the role from the token. Promote again with fresh login is not needed here.
await call(`/api/admin/users/${register.json.user.id}`, { method: 'PATCH', token: adminToken, body: { role: 'user', active: false } });

// Deactivated user's access is revoked
const afterDeactivate = await call('/api/me', { token: tempToken });
check('deactivated user is locked out', afterDeactivate.status === 401);

// Logout
const logout = await call('/api/auth/logout', { method: 'POST', cookie: cookieFrom(relogin) });
check('logout revokes session', logout.status === 200);
const afterLogout = await call('/api/auth/refresh', { method: 'POST', cookie: cookieFrom(relogin) });
check('refresh fails after logout', afterLogout.status === 401);

console.log(`\n${passed} checks passed${process.exitCode ? ' (with failures)' : ''}`);
console.log(`Temporary test user left in Atlas as inactive: ${tempEmail}`);

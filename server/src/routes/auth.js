import { Router } from 'express';
import bcrypt from 'bcryptjs';
import { config, REFRESH_COOKIE } from '../config.js';
import { User, toPublicUser } from '../models/User.js';
import { RefreshToken } from '../models/Sessions.js';
import { loginSchema, registerSchema, formatZodError } from '../lib/validation.js';
import { encryptPii, maskPan, randomId, sha256 } from '../lib/crypto.js';
import { ApiError, asyncHandler } from '../lib/http.js';
import { clearSessionCookie, issueSession, revokeAllSessions } from '../lib/sessions.js';
import { signRefreshToken, verifyRefreshToken } from '../lib/tokens.js';
import { logEvent, quotaFor } from '../lib/accounting.js';
import { createSampleProfilesForUser, listProfilesForUser } from '../lib/profiles.js';
import { SAMPLE_PROFILES } from '../data/sampleProfiles.js';
import { requireAuth } from '../middleware/auth.js';
import { authLimiter } from '../middleware/rateLimit.js';

const router = Router();
const DUMMY_HASH = bcrypt.hashSync('timing-equaliser-not-a-real-password', 12);

/** Shape returned after a successful sign-in or registration. */
const sessionPayload = async (user) => ({
  user: toPublicUser(user, quotaFor(user)),
  profiles: await listProfilesForUser(user._id),
});

router.post(
  '/register',
  authLimiter,
  asyncHandler(async (req, res) => {
    const parsed = registerSchema.safeParse(req.body);
    if (!parsed.success) {
      throw new ApiError(400, 'VALIDATION_ERROR', 'Check the highlighted fields.', formatZodError(parsed.error));
    }
    const data = parsed.data;
    const existing = await User.exists({ email: data.email });
    if (existing) throw new ApiError(409, 'EMAIL_TAKEN', 'An account with this email already exists.');

    const passwordHash = await bcrypt.hash(data.password, 12);
    const user = await User.create({
      fullName: data.fullName,
      email: data.email,
      passwordHash,
      dob: new Date(`${data.dob}T00:00:00Z`),
      mobile: data.mobile,
      panEncrypted: encryptPii(data.pan),
      panMasked: maskPan(data.pan),
      addressLine1: data.addressLine1,
      addressLine2: data.addressLine2 ?? '',
      addressLine3: data.addressLine3 ?? '',
      role: 'user',
      lastLoginAt: new Date(),
    });

    await createSampleProfilesForUser(user._id);

    const accessToken = await issueSession(user, req, res);
    await logEvent({
      req,
      user,
      category: 'auth',
      action: 'auth.register',
      resource: `user:${user._id}`,
      summary: `New account registered (${user.email})`,
    });
    await logEvent({
      req,
      user,
      category: 'account',
      action: 'account.created',
      resource: `user:${user._id}`,
      summary: 'Account and sample credit scenarios created',
      metadata: { profiles: SAMPLE_PROFILES.length },
    });
    res.status(201).json({ accessToken, ...(await sessionPayload(user)) });
  }),
);

router.post(
  '/login',
  authLimiter,
  asyncHandler(async (req, res) => {
    const parsed = loginSchema.safeParse(req.body);
    if (!parsed.success) {
      throw new ApiError(400, 'VALIDATION_ERROR', 'Check the highlighted fields.', formatZodError(parsed.error));
    }
    const { email, password } = parsed.data;
    const user = await User.findOne({ email }).select('+passwordHash +failedLoginAttempts +lockUntil +tokenVersion');
    if (!user) {
      await bcrypt.compare(password, DUMMY_HASH);
      await logEvent({
        req,
        actorEmail: email,
        category: 'auth',
        action: 'auth.login',
        status: 'failure',
        summary: 'Sign-in failed: unknown email',
      });
      throw new ApiError(401, 'INVALID_CREDENTIALS', 'Email or password is incorrect.');
    }
    if (!user.active) {
      await logEvent({ req, user, category: 'auth', action: 'auth.login', status: 'denied', summary: 'Sign-in blocked: account disabled' });
      throw new ApiError(403, 'ACCOUNT_DISABLED', 'This account has been disabled by an administrator.');
    }
    const now = new Date();
    if (user.lockUntil && user.lockUntil > now) {
      const minutes = Math.ceil((user.lockUntil.getTime() - now.getTime()) / 60000);
      await logEvent({ req, user, category: 'auth', action: 'auth.login', status: 'denied', summary: 'Sign-in blocked: account temporarily locked' });
      throw new ApiError(423, 'ACCOUNT_LOCKED', `Too many failed attempts. Try again in ${minutes} minute${minutes > 1 ? 's' : ''}.`);
    }

    const ok = await bcrypt.compare(password, user.passwordHash);
    if (!ok) {
      const attempts = (user.failedLoginAttempts ?? 0) + 1;
      const lock = attempts >= config.maxFailedLogins;
      await User.updateOne(
        { _id: user._id },
        {
          $set: {
            failedLoginAttempts: lock ? 0 : attempts,
            lockUntil: lock ? new Date(Date.now() + config.lockMinutes * 60000) : null,
          },
        },
      );
      await logEvent({
        req,
        user,
        category: 'auth',
        action: lock ? 'auth.login_locked' : 'auth.login',
        status: 'failure',
        summary: lock ? `Account locked for ${config.lockMinutes} minutes after failed attempts` : `Sign-in failed (attempt ${attempts})`,
      });
      throw new ApiError(
        401,
        'INVALID_CREDENTIALS',
        lock ? `Too many failed attempts. This account is locked for ${config.lockMinutes} minutes.` : 'Email or password is incorrect.',
      );
    }

    user.failedLoginAttempts = 0;
    user.lockUntil = null;
    user.lastLoginAt = now;
    await User.updateOne({ _id: user._id }, { $set: { failedLoginAttempts: 0, lockUntil: null, lastLoginAt: now } });

    const accessToken = await issueSession(user, req, res);
    await logEvent({ req, user, category: 'auth', action: 'auth.login', summary: 'Signed in successfully' });
    res.json({ accessToken, ...(await sessionPayload(user)) });
  }),
);

router.post(
  '/refresh',
  asyncHandler(async (req, res) => {
    const token = req.cookies?.[REFRESH_COOKIE];
    if (!token) throw new ApiError(401, 'NO_SESSION', 'No active session.');
    let payload;
    try {
      payload = verifyRefreshToken(token);
    } catch {
      clearSessionCookie(res);
      throw new ApiError(401, 'SESSION_EXPIRED', 'Your session has expired. Sign in again.');
    }
    const session = await RefreshToken.findOne({ jti: payload.jti });
    if (!session) {
      clearSessionCookie(res);
      throw new ApiError(401, 'SESSION_REVOKED', 'Your session is no longer valid. Sign in again.');
    }
    if (session.revokedAt) {
      // A rotated token was presented again: treat it as theft and revoke every session.
      await revokeAllSessions(session.userId);
      await User.updateOne({ _id: session.userId }, { $inc: { tokenVersion: 1 } });
      clearSessionCookie(res);
      await logEvent({
        req,
        userId: session.userId,
        category: 'security',
        action: 'auth.refresh_reuse_detected',
        status: 'denied',
        summary: 'Revoked refresh token was reused; all sessions signed out',
      });
      throw new ApiError(401, 'SESSION_REVOKED', 'Your session is no longer valid. Sign in again.');
    }
    if (session.expiresAt < new Date() || session.tokenHash !== sha256(token)) {
      clearSessionCookie(res);
      throw new ApiError(401, 'SESSION_EXPIRED', 'Your session has expired. Sign in again.');
    }
    const user = await User.findById(session.userId).select('+tokenVersion');
    if (!user || !user.active) {
      clearSessionCookie(res);
      throw new ApiError(401, 'ACCOUNT_UNAVAILABLE', 'This account is not active.');
    }

    const newJti = randomId();
    session.revokedAt = new Date();
    session.replacedByJti = newJti;
    await session.save();
    const accessToken = await issueSession(user, req, res);
    await logEvent({ req, user, category: 'auth', action: 'auth.refresh', summary: 'Access token refreshed' });
    res.json({ accessToken });
  }),
);

router.post(
  '/logout',
  asyncHandler(async (req, res) => {
    const token = req.cookies?.[REFRESH_COOKIE];
    if (token) {
      try {
        const payload = verifyRefreshToken(token);
        await RefreshToken.updateOne({ jti: payload.jti, revokedAt: null }, { $set: { revokedAt: new Date() } });
        const user = await User.findById(payload.sub);
        await logEvent({ req, user, category: 'auth', action: 'auth.logout', summary: 'Signed out' });
      } catch {
        // Expired or tampered cookie: still clear it below.
      }
    }
    clearSessionCookie(res);
    res.json({ ok: true });
  }),
);

router.post(
  '/logout-all',
  requireAuth,
  asyncHandler(async (req, res) => {
    await revokeAllSessions(req.user.id);
    await User.updateOne({ _id: req.user.id }, { $inc: { tokenVersion: 1 } });
    clearSessionCookie(res);
    await logEvent({
      req,
      user: req.user.doc,
      category: 'auth',
      action: 'auth.logout_all',
      summary: 'Signed out from all devices',
    });
    res.json({ ok: true });
  }),
);

export default router;

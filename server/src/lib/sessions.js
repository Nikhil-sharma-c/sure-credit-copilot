import { config, REFRESH_COOKIE } from '../config.js';
import { randomId, sha256 } from './crypto.js';
import { RefreshToken } from '../models/Sessions.js';
import { signAccessToken, signRefreshToken } from './tokens.js';

const refreshCookieOptions = () => ({
  httpOnly: true,
  secure: config.cookieSecure,
  sameSite: 'lax',
  path: '/api/auth',
  maxAge: config.refreshTokenDays * 24 * 60 * 60 * 1000,
});

const createRefreshRecord = async (user, req) => {
  const jti = randomId();
  const token = signRefreshToken(user, jti);
  const expiresAt = new Date(Date.now() + config.refreshTokenDays * 24 * 60 * 60 * 1000);
  await RefreshToken.create({
    userId: user._id,
    jti,
    tokenHash: sha256(token),
    expiresAt,
    ip: req.ip ?? '',
    userAgent: String(req.headers['user-agent'] ?? '').slice(0, 250),
  });
  return token;
};

/** Start a new session: store a hashed refresh token server-side and set an httpOnly cookie. */
export const issueSession = async (user, req, res) => {
  const token = await createRefreshRecord(user, req);
  res.cookie(REFRESH_COOKIE, token, refreshCookieOptions());
  return signAccessToken(user);
};

export const clearSessionCookie = (res) => {
  res.clearCookie(REFRESH_COOKIE, {
    httpOnly: true,
    secure: config.cookieSecure,
    sameSite: 'lax',
    path: '/api/auth',
  });
};

export const revokeAllSessions = async (userId) => {
  await RefreshToken.updateMany({ userId, revokedAt: null }, { $set: { revokedAt: new Date() } });
};

import { verifyAccessToken } from '../lib/tokens.js';
import { ApiError } from '../lib/http.js';
import { logEvent } from '../lib/accounting.js';
import { User } from '../models/User.js';

/** Verify the Bearer access token and attach the current user document. */
export const requireAuth = async (req, _res, next) => {
  try {
    const header = req.headers.authorization ?? '';
    const token = header.startsWith('Bearer ') ? header.slice(7) : '';
    if (!token) throw new ApiError(401, 'UNAUTHENTICATED', 'Sign in to continue.');
    let payload;
    try {
      payload = verifyAccessToken(token);
    } catch {
      throw new ApiError(401, 'TOKEN_EXPIRED', 'Your session has expired. Refresh and try again.');
    }
    if (payload.typ !== 'access') throw new ApiError(401, 'INVALID_TOKEN', 'Invalid session token.');
    const user = await User.findById(payload.sub).select('+tokenVersion');
    if (!user || !user.active) throw new ApiError(401, 'ACCOUNT_UNAVAILABLE', 'This account is not active.');
    if ((user.tokenVersion ?? 0) !== payload.ver) {
      throw new ApiError(401, 'SESSION_REVOKED', 'Your session was signed out. Sign in again.');
    }
    req.user = { id: String(user._id), role: user.role, email: user.email, doc: user };
    next();
  } catch (error) {
    next(error);
  }
};

/** Role-based access control. Use after requireAuth. */
export const requireRole = (...roles) => async (req, _res, next) => {
  if (!req.user) return next(new ApiError(401, 'UNAUTHENTICATED', 'Sign in to continue.'));
  if (!roles.includes(req.user.role)) {
    await logEvent({
      req,
      user: req.user.doc,
      category: 'security',
      action: 'authorization.denied',
      status: 'denied',
      resource: `${req.method} ${req.originalUrl}`,
      summary: `Role "${req.user.role}" cannot access ${req.originalUrl}`,
    });
    return next(new ApiError(403, 'FORBIDDEN', 'You do not have permission to do this.'));
  }
  return next();
};

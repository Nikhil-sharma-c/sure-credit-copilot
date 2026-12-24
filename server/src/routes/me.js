import { Router } from 'express';
import bcrypt from 'bcryptjs';
import { User, toPublicUser } from '../models/User.js';
import { AuditEvent, ChatMessage, RefreshToken } from '../models/Sessions.js';
import {
  changePasswordSchema,
  deleteMeSchema,
  formatZodError,
  updateMeSchema,
} from '../lib/validation.js';
import { encryptPii, maskPan } from '../lib/crypto.js';
import { ApiError, asyncHandler } from '../lib/http.js';
import { logEvent, quotaFor } from '../lib/accounting.js';
import { clearSessionCookie, revokeAllSessions } from '../lib/sessions.js';
import { requireAuth } from '../middleware/auth.js';
import { CreditProfile } from '../models/CreditProfile.js';

const router = Router();
router.use(requireAuth);

router.get(
  '/',
  asyncHandler(async (req, res) => {
    res.json({ user: toPublicUser(req.user.doc, quotaFor(req.user.doc)) });
  }),
);

router.patch(
  '/',
  asyncHandler(async (req, res) => {
    const parsed = updateMeSchema.safeParse(req.body);
    if (!parsed.success) {
      throw new ApiError(400, 'VALIDATION_ERROR', 'Check the highlighted fields.', formatZodError(parsed.error));
    }
    const data = parsed.data;
    const update = {};
    const changed = [];
    if (data.fullName !== undefined) {
      update.fullName = data.fullName;
      changed.push('fullName');
    }
    if (data.dob !== undefined) {
      update.dob = new Date(`${data.dob}T00:00:00Z`);
      changed.push('dob');
    }
    if (data.mobile !== undefined) {
      update.mobile = data.mobile;
      changed.push('mobile');
    }
    if (data.pan !== undefined) {
      update.panEncrypted = encryptPii(data.pan);
      update.panMasked = maskPan(data.pan);
      changed.push('pan');
    }
    if (data.addressLine1 !== undefined) {
      update.addressLine1 = data.addressLine1;
      changed.push('addressLine1');
    }
    if (data.addressLine2 !== undefined) {
      update.addressLine2 = data.addressLine2;
      changed.push('addressLine2');
    }
    if (data.addressLine3 !== undefined) {
      update.addressLine3 = data.addressLine3;
      changed.push('addressLine3');
    }

    const user = await User.findByIdAndUpdate(req.user.id, { $set: update }, { new: true, runValidators: true });
    await logEvent({
      req,
      user,
      category: 'account',
      action: 'account.profile_updated',
      resource: `user:${req.user.id}`,
      summary: `Updated account fields: ${changed.join(', ')}`,
      metadata: { changed },
    });
    res.json({ user: toPublicUser(user, quotaFor(user)) });
  }),
);

router.post(
  '/password',
  asyncHandler(async (req, res) => {
    const parsed = changePasswordSchema.safeParse(req.body);
    if (!parsed.success) {
      throw new ApiError(400, 'VALIDATION_ERROR', 'Check the highlighted fields.', formatZodError(parsed.error));
    }
    const { currentPassword, newPassword } = parsed.data;
    const user = await User.findById(req.user.id).select('+passwordHash');
    if (!user) throw new ApiError(404, 'NOT_FOUND', 'Account not found.');
    const ok = await bcrypt.compare(currentPassword, user.passwordHash);
    if (!ok) {
      await logEvent({
        req,
        user,
        category: 'security',
        action: 'account.password_change',
        status: 'failure',
        summary: 'Password change failed: wrong current password',
      });
      throw new ApiError(400, 'WRONG_PASSWORD', 'Your current password is incorrect.');
    }
    if (await bcrypt.compare(newPassword, user.passwordHash)) {
      throw new ApiError(400, 'SAME_PASSWORD', 'Choose a password that is different from the current one.');
    }
    const passwordHash = await bcrypt.hash(newPassword, 12);
    await User.updateOne({ _id: user._id }, { $set: { passwordHash }, $inc: { tokenVersion: 1 } });
    await revokeAllSessions(user._id);
    clearSessionCookie(res);
    await logEvent({
      req,
      user,
      category: 'security',
      action: 'account.password_changed',
      summary: 'Password changed; all sessions signed out',
    });
    res.json({ ok: true, message: 'Password changed. Sign in again with your new password.' });
  }),
);

router.get(
  '/activity',
  asyncHandler(async (req, res) => {
    const events = await AuditEvent.find({ userId: req.user.id })
      .sort({ createdAt: -1 })
      .limit(12)
      .lean();
    res.json({
      events: events.map((event) => ({
        id: String(event._id),
        category: event.category,
        action: event.action,
        status: event.status,
        summary: event.summary,
        createdAt: event.createdAt,
      })),
    });
  }),
);

router.delete(
  '/',
  asyncHandler(async (req, res) => {
    const parsed = deleteMeSchema.safeParse(req.body);
    if (!parsed.success) {
      throw new ApiError(400, 'VALIDATION_ERROR', 'Check the highlighted fields.', formatZodError(parsed.error));
    }
    const user = await User.findById(req.user.id).select('+passwordHash');
    if (!user) throw new ApiError(404, 'NOT_FOUND', 'Account not found.');
    const ok = await bcrypt.compare(parsed.data.password, user.passwordHash);
    if (!ok) throw new ApiError(400, 'WRONG_PASSWORD', 'Password is incorrect.');

    await Promise.all([
      CreditProfile.deleteMany({ userId: user._id }),
      RefreshToken.deleteMany({ userId: user._id }),
      ChatMessage.deleteMany({ userId: user._id }),
    ]);
    await User.deleteOne({ _id: user._id });
    clearSessionCookie(res);
    await logEvent({
      req,
      userId: user._id,
      actorEmail: user.email,
      actorRole: user.role,
      category: 'account',
      action: 'account.deleted',
      resource: `user:${user._id}`,
      summary: 'Account and all owned data deleted on request',
    });
    res.json({ ok: true });
  }),
);

export default router;

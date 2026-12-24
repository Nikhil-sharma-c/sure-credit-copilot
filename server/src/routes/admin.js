import { Router } from 'express';
import { User, toPublicUser } from '../models/User.js';
import { AuditEvent, RefreshToken } from '../models/Sessions.js';
import { adminUserUpdateSchema, formatZodError } from '../lib/validation.js';
import { ApiError, asyncHandler } from '../lib/http.js';
import { dayKey, estimateAiCostUsd, logEvent, quotaFor } from '../lib/accounting.js';
import { requireAuth, requireRole } from '../middleware/auth.js';
import { isObjectId } from '../lib/access.js';

const router = Router();
router.use(requireAuth, requireRole('admin'));

const DAY_MS = 24 * 60 * 60 * 1000;

const toEventJSON = (event) => ({
  id: String(event._id),
  userId: event.userId ? String(event.userId) : null,
  actorEmail: event.actorEmail,
  actorRole: event.actorRole,
  category: event.category,
  action: event.action,
  status: event.status,
  resource: event.resource,
  summary: event.summary,
  metadata: event.metadata ?? {},
  ip: event.ip,
  createdAt: event.createdAt,
});

/** Accounting dashboard: usage totals, per-user metering, spend estimate and the audit ledger. */
router.get(
  '/accounting',
  asyncHandler(async (req, res) => {
    const now = new Date();
    const since24h = new Date(now.getTime() - DAY_MS);
    const since7d = new Date(now.getTime() - 7 * DAY_MS);
    const today = dayKey(now);

    const [users, eventsTotal, events24h, logins24h, failedLogins24h, denied24h, categoryAgg, recentEvents, dailyAgg] =
      await Promise.all([
        User.find({}).sort({ createdAt: 1 }).lean(),
        AuditEvent.countDocuments({}),
        AuditEvent.countDocuments({ createdAt: { $gte: since24h } }),
        AuditEvent.countDocuments({ action: 'auth.login', status: 'success', createdAt: { $gte: since24h } }),
        AuditEvent.countDocuments({ action: { $in: ['auth.login', 'auth.login_locked'] }, status: 'failure', createdAt: { $gte: since24h } }),
        AuditEvent.countDocuments({ status: 'denied', createdAt: { $gte: since24h } }),
        AuditEvent.aggregate([{ $group: { _id: '$category', count: { $sum: 1 } } }, { $sort: { count: -1 } }]),
        AuditEvent.find({}).sort({ createdAt: -1 }).limit(80).lean(),
        AuditEvent.aggregate([
          { $match: { createdAt: { $gte: since7d } } },
          {
            $group: {
              _id: { date: { $dateToString: { format: '%Y-%m-%d', date: '$createdAt' } }, category: '$category' },
              count: { $sum: 1 },
            },
          },
        ]),
      ]);

    const userRows = users.map((user) => toPublicUser(user, quotaFor(user)));

    const totals = users.reduce(
      (acc, user) => {
        const u = user.usage ?? {};
        acc.chatMessagesToday += u.day === today ? u.chatMessagesToday ?? 0 : 0;
        acc.chatMessagesTotal += u.chatMessagesTotal ?? 0;
        acc.promptTokens += u.promptTokens ?? 0;
        acc.completionTokens += u.completionTokens ?? 0;
        acc.estimatedCostUsd += u.estimatedCostUsd ?? 0;
        acc.simulationsRun += u.simulationsRun ?? 0;
        acc.reportsScanned += u.reportsScanned ?? 0;
        return acc;
      },
      {
        chatMessagesToday: 0,
        chatMessagesTotal: 0,
        promptTokens: 0,
        completionTokens: 0,
        estimatedCostUsd: 0,
        simulationsRun: 0,
        reportsScanned: 0,
      },
    );

    // Fill the 7-day series so the chart always has seven points.
    const dailyMap = new Map();
    for (let i = 6; i >= 0; i -= 1) {
      const date = dayKey(new Date(now.getTime() - i * DAY_MS));
      dailyMap.set(date, { date, chat: 0, other: 0 });
    }
    for (const row of dailyAgg) {
      const bucket = dailyMap.get(row._id.date);
      if (!bucket) continue;
      if (row._id.category === 'chat') bucket.chat += row.count;
      else bucket.other += row.count;
    }

    const adminCount = users.filter((user) => user.role === 'admin').length;
    await logEvent({
      req,
      user: req.user.doc,
      category: 'admin',
      action: 'admin.accounting_viewed',
      summary: 'Viewed accounting dashboard',
    });

    res.json({
      generatedAt: now,
      summary: {
        totalUsers: users.length,
        activeUsers: users.filter((user) => user.active !== false).length,
        adminUsers: adminCount,
        demoUsers: users.filter((user) => user.isDemo).length,
        totalEvents: eventsTotal,
        eventsLast24h: events24h,
        loginsLast24h: logins24h,
        failedLoginsLast24h: failedLogins24h,
        deniedLast24h: denied24h,
        ...totals,
        estimatedCostUsd: Number(totals.estimatedCostUsd.toFixed(6)),
        pricing: {
          inputUsdPerMillion: estimateAiCostUsd(1_000_000, 0),
          outputUsdPerMillion: estimateAiCostUsd(0, 1_000_000),
        },
      },
      categoryBreakdown: categoryAgg.map((row) => ({ category: row._id, count: row.count })),
      daily: [...dailyMap.values()],
      users: userRows,
      recentEvents: recentEvents.map(toEventJSON),
    });
  }),
);

router.patch(
  '/users/:id',
  asyncHandler(async (req, res) => {
    const parsed = adminUserUpdateSchema.safeParse(req.body);
    if (!parsed.success) {
      throw new ApiError(400, 'VALIDATION_ERROR', 'Check the highlighted fields.', formatZodError(parsed.error));
    }
    if (!isObjectId(req.params.id)) throw new ApiError(400, 'INVALID_ID', 'Invalid user id.');
    if (req.params.id === req.user.id) {
      throw new ApiError(400, 'SELF_CHANGE_FORBIDDEN', 'You cannot change your own role or active status.');
    }
    const target = await User.findById(req.params.id);
    if (!target) throw new ApiError(404, 'NOT_FOUND', 'User not found.');

    const changes = {};
    if (parsed.data.role !== undefined) {
      if (target.role === 'admin' && parsed.data.role !== 'admin') {
        const admins = await User.countDocuments({ role: 'admin', active: true });
        if (admins <= 1) throw new ApiError(400, 'LAST_ADMIN', 'At least one active admin is required.');
      }
      target.role = parsed.data.role;
      changes.role = parsed.data.role;
    }
    if (parsed.data.active !== undefined) {
      if (target.role === 'admin' && parsed.data.active === false) {
        const admins = await User.countDocuments({ role: 'admin', active: true });
        if (admins <= 1) throw new ApiError(400, 'LAST_ADMIN', 'At least one active admin is required.');
      }
      target.active = parsed.data.active;
      changes.active = parsed.data.active;
    }
    await target.save();

    if (changes.active === false) {
      await RefreshToken.updateMany({ userId: target._id, revokedAt: null }, { $set: { revokedAt: new Date() } });
      await User.updateOne({ _id: target._id }, { $inc: { tokenVersion: 1 } });
    }

    await logEvent({
      req,
      user: req.user.doc,
      category: 'admin',
      action: 'admin.user_updated',
      resource: `user:${target._id}`,
      summary: `Admin updated ${target.email}: ${Object.entries(changes).map(([key, value]) => `${key}=${value}`).join(', ')}`,
      metadata: { targetEmail: target.email, changes },
    });
    res.json({ user: toPublicUser(target, quotaFor(target)) });
  }),
);

export default router;

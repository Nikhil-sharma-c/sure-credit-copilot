import { Router } from 'express';
import { User } from '../models/User.js';
import { ACCEPTED_EVENTS, eventSchema, formatZodError } from '../lib/validation.js';
import { ApiError, asyncHandler } from '../lib/http.js';
import { loadOwnedProfile } from '../lib/access.js';
import { logEvent } from '../lib/accounting.js';
import { requireAuth } from '../middleware/auth.js';
import { eventLimiter } from '../middleware/rateLimit.js';

const router = Router();
router.use(requireAuth);

const EVENT_META = {
  'simulation.run': 'simulation',
  'offer.requested': 'simulation',
  'report.scanned': 'report',
  'dispute.letter_copied': 'report',
};

/** Product-usage accounting. Only allow-listed actions with validated payloads are accepted. */
router.post(
  '/',
  eventLimiter,
  asyncHandler(async (req, res) => {
    const parsed = eventSchema.safeParse(req.body);
    if (!parsed.success) throw new ApiError(400, 'VALIDATION_ERROR', 'Invalid event.', formatZodError(parsed.error));
    const { action } = parsed.data;
    const payloadResult = ACCEPTED_EVENTS[action].safeParse(parsed.data.payload);
    if (!payloadResult.success) {
      throw new ApiError(400, 'VALIDATION_ERROR', 'Invalid event payload.', formatZodError(payloadResult.error));
    }
    const payload = payloadResult.data;
    const profile = await loadOwnedProfile(req, payload.profileId, { action });
    const category = EVENT_META[action];

    const summaries = {
      'simulation.run': `What-if run: ₹${Math.round(payload.extraPaydown).toLocaleString('en-IN')} card paydown${payload.hardInquiry ? ' + new loan enquiry' : ''}`,
      'offer.requested': `Offer request opened: ${payload.label} at ${payload.apr}%`,
      'report.scanned': `Bureau report scanned (${payload.isSample ? 'sample' : 'upload'}): ${payload.issues} issues`,
      'dispute.letter_copied': `Dispute letter copied with ${payload.selected} selected entries`,
    };

    await logEvent({
      req,
      user: req.user.doc,
      category,
      action,
      resource: `profile:${profile._id}`,
      summary: summaries[action],
      metadata: { ...payload, profileSlug: profile.slug },
    });

    if (action === 'simulation.run') {
      await User.updateOne({ _id: req.user.id }, { $inc: { 'usage.simulationsRun': 1 } });
    }
    if (action === 'report.scanned') {
      await User.updateOne({ _id: req.user.id }, { $inc: { 'usage.reportsScanned': 1 } });
    }
    res.status(202).json({ ok: true });
  }),
);

export default router;

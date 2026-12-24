import { Router } from 'express';
import { z } from 'zod';
import { ChatMessage } from '../models/Sessions.js';
import { chatSchema, formatZodError } from '../lib/validation.js';
import { ApiError, asyncHandler } from '../lib/http.js';
import { loadOwnedProfile } from '../lib/access.js';
import { toProfileJSON } from '../models/CreditProfile.js';
import { User } from '../models/User.js';
import { askChatbot, ChatbotError } from '../lib/chatClient.js';
import { consumeChatUsage, logEvent, quotaFor } from '../lib/accounting.js';
import { requireAuth } from '../middleware/auth.js';
import { chatLimiter } from '../middleware/rateLimit.js';

const router = Router();
router.use(requireAuth);

const profileQuery = z.object({ profileId: z.string().regex(/^[a-f0-9]{24}$/i, 'Invalid profile id.') });

const toHistoryMessage = (doc) => ({
  id: String(doc._id),
  role: doc.role,
  text: doc.text,
  ...(doc.cta ? { cta: doc.cta } : {}),
  ...(doc.role === 'assistant' ? { source: 'gemini' } : {}),
  createdAt: doc.createdAt,
});

const istToday = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());

router.get(
  '/history',
  asyncHandler(async (req, res) => {
    const parsed = profileQuery.safeParse(req.query);
    if (!parsed.success) throw new ApiError(400, 'VALIDATION_ERROR', 'Invalid profile id.', formatZodError(parsed.error));
    const profile = await loadOwnedProfile(req, parsed.data.profileId, { action: 'chat.history.read' });
    const docs = await ChatMessage.find({ userId: req.user.id, profileId: profile._id })
      .sort({ createdAt: -1 })
      .limit(40)
      .lean();
    res.json({ messages: docs.reverse().map(toHistoryMessage) });
  }),
);

router.delete(
  '/history',
  asyncHandler(async (req, res) => {
    const parsed = profileQuery.safeParse(req.query);
    if (!parsed.success) throw new ApiError(400, 'VALIDATION_ERROR', 'Invalid profile id.', formatZodError(parsed.error));
    const profile = await loadOwnedProfile(req, parsed.data.profileId, { action: 'chat.history.clear' });
    const result = await ChatMessage.deleteMany({ userId: req.user.id, profileId: profile._id });
    await logEvent({
      req,
      user: req.user.doc,
      category: 'chat',
      action: 'chat.history_cleared',
      resource: `profile:${profile._id}`,
      summary: `Cleared ${result.deletedCount} chat messages`,
      metadata: { profileSlug: profile.slug },
    });
    res.json({ ok: true, cleared: result.deletedCount });
  }),
);

router.post(
  '/',
  chatLimiter,
  asyncHandler(async (req, res) => {
    const parsed = chatSchema.safeParse(req.body);
    if (!parsed.success) {
      throw new ApiError(400, 'VALIDATION_ERROR', 'Check the highlighted fields.', formatZodError(parsed.error));
    }
    const { profileId, message } = parsed.data;
    const profileDoc = await loadOwnedProfile(req, profileId, { action: 'chat.ask' });
    const profile = toProfileJSON(profileDoc);

    const quota = quotaFor(req.user.doc);
    if (quota.remaining <= 0) {
      await logEvent({
        req,
        user: req.user.doc,
        category: 'chat',
        action: 'chat.quota_exceeded',
        status: 'denied',
        resource: `profile:${profileId}`,
        summary: `Daily AI quota reached (${quota.dailyLimit} messages)`,
      });
      throw new ApiError(
        429,
        'CHAT_QUOTA_EXCEEDED',
        `You have used all ${quota.dailyLimit} AI messages for today. Try again tomorrow or use the built-in answers.`,
      );
    }

    const previous = await ChatMessage.find({ userId: req.user.id, profileId: profileDoc._id })
      .sort({ createdAt: -1 })
      .limit(10)
      .lean();
    const history = previous.reverse().map((doc) => ({ role: doc.role, content: doc.text }));

    // Write the transcript and charge quota only after the AI answers, so failed calls use nothing.
    const started = Date.now();
    let answer;
    try {
      answer = await askChatbot({
        message,
        history,
        profile,
        user: { fullName: req.user.doc.fullName },
        today: istToday(),
      });
    } catch (error) {
      if (error instanceof ChatbotError) {
        await logEvent({
          req,
          user: req.user.doc,
          category: 'chat',
          action: 'chat.message',
          status: 'failure',
          resource: `profile:${profileId}`,
          summary: `AI service error: ${error.code}`,
          metadata: { upstreamCode: error.code, profileSlug: profile.slug },
        });
        throw new ApiError(error.status === 429 ? 429 : 502, error.code, error.message);
      }
      throw error;
    }
    const latencyMs = Date.now() - started;

    await ChatMessage.create({
      userId: req.user.id,
      profileId: profileDoc._id,
      role: 'user',
      text: message,
    });
    const assistantMessage = await ChatMessage.create({
      userId: req.user.id,
      profileId: profileDoc._id,
      role: 'assistant',
      text: answer.reply,
      cta: answer.cta ?? null,
      provider: answer.provider,
      model: answer.model,
      promptTokens: answer.usage.promptTokens,
      completionTokens: answer.usage.completionTokens,
      latencyMs,
    });

    const cost = await consumeChatUsage(req.user.id, answer.usage);
    const refreshed = await User.findById(req.user.id);
    const nextQuota = refreshed ? quotaFor(refreshed) : { ...quota, remaining: quota.remaining - 1, usedToday: quota.usedToday + 1 };

    await logEvent({
      req,
      user: req.user.doc,
      category: 'chat',
      action: 'chat.message',
      resource: `profile:${profileId}`,
      summary: `Ask Sure replied with ${answer.toolCalls.length} tool call${answer.toolCalls.length === 1 ? '' : 's'}`,
      metadata: {
        profileSlug: profile.slug,
        provider: answer.provider,
        model: answer.model,
        tools: answer.toolCalls,
        promptTokens: answer.usage.promptTokens,
        completionTokens: answer.usage.completionTokens,
        estimatedCostUsd: Number(cost.toFixed(6)),
        latencyMs,
      },
    });

    res.json({
      message: toHistoryMessage(assistantMessage),
      usage: { ...answer.usage, estimatedCostUsd: Number(cost.toFixed(6)) },
      provider: answer.provider,
      model: answer.model,
      toolCalls: answer.toolCalls,
      quota: nextQuota,
    });
  }),
);

export default router;

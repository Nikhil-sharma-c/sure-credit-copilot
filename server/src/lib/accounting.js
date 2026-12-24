import { config } from '../config.js';
import { AuditEvent } from '../models/Sessions.js';
import { User } from '../models/User.js';

export const dayKey = (date = new Date()) => date.toISOString().slice(0, 10);

export const dailyLimitFor = (user) =>
  user.role === 'admin' ? config.adminChatDailyLimit : config.chatDailyLimit;

export const quotaFor = (user) => {
  const limit = dailyLimitFor(user);
  const usage = user.usage ?? {};
  const usedToday = usage.day === dayKey() ? usage.chatMessagesToday ?? 0 : 0;
  return { dailyLimit: limit, usedToday, remaining: Math.max(0, limit - usedToday) };
};

export const estimateAiCostUsd = (promptTokens = 0, completionTokens = 0) =>
  (promptTokens / 1_000_000) * config.aiInputUsdPerMillion +
  (completionTokens / 1_000_000) * config.aiOutputUsdPerMillion;

/** Reset the daily counter when the UTC day changes, then record one chat message. */
export const consumeChatUsage = async (userId, { promptTokens = 0, completionTokens = 0 } = {}) => {
  const user = await User.findById(userId);
  if (!user) return 0;
  const today = dayKey();
  const usage = user.usage ?? {};
  const sameDay = usage.day === today;
  const cost = estimateAiCostUsd(promptTokens, completionTokens);
  user.usage = {
    ...usage,
    day: today,
    chatMessagesToday: (sameDay ? usage.chatMessagesToday ?? 0 : 0) + 1,
    chatMessagesTotal: (usage.chatMessagesTotal ?? 0) + 1,
    promptTokens: (usage.promptTokens ?? 0) + promptTokens,
    completionTokens: (usage.completionTokens ?? 0) + completionTokens,
    estimatedCostUsd: (usage.estimatedCostUsd ?? 0) + cost,
  };
  user.markModified('usage');
  await user.save();
  return cost;
};

/**
 * Append an accounting event. Logging must never break the request it describes.
 */
export const logEvent = async ({
  req,
  user,
  userId,
  actorEmail,
  actorRole,
  category,
  action,
  status = 'success',
  resource = '',
  summary = '',
  metadata = {},
}) => {
  try {
    await AuditEvent.create({
      userId: user?._id ?? userId ?? null,
      actorEmail: actorEmail ?? user?.email ?? '',
      actorRole: actorRole ?? user?.role ?? '',
      category,
      action,
      status,
      resource,
      summary,
      metadata,
      ip: req?.ip ?? '',
      userAgent: String(req?.headers?.['user-agent'] ?? '').slice(0, 250),
      requestId: req?.id ?? '',
    });
  } catch (error) {
    console.error('[accounting] failed to write audit event', action, error.message);
  }
};

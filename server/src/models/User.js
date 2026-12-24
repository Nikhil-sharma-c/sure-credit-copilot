import mongoose from 'mongoose';

const usageSchema = new mongoose.Schema(
  {
    day: { type: String, default: '' },
    chatMessagesToday: { type: Number, default: 0 },
    chatMessagesTotal: { type: Number, default: 0 },
    promptTokens: { type: Number, default: 0 },
    completionTokens: { type: Number, default: 0 },
    estimatedCostUsd: { type: Number, default: 0 },
    simulationsRun: { type: Number, default: 0 },
    reportsScanned: { type: Number, default: 0 },
  },
  { _id: false },
);

const userSchema = new mongoose.Schema(
  {
    fullName: { type: String, required: true, trim: true, maxlength: 80 },
    email: { type: String, required: true, unique: true, lowercase: true, trim: true },
    passwordHash: { type: String, required: true, select: false },
    dob: { type: Date, required: true },
    mobile: { type: String, required: true },
    panEncrypted: { type: String, required: true, select: false },
    panMasked: { type: String, required: true },
    addressLine1: { type: String, required: true, trim: true, maxlength: 120 },
    addressLine2: { type: String, default: '', trim: true, maxlength: 120 },
    addressLine3: { type: String, default: '', trim: true, maxlength: 120 },
    role: { type: String, enum: ['user', 'admin'], default: 'user', index: true },
    active: { type: Boolean, default: true },
    isDemo: { type: Boolean, default: false },
    failedLoginAttempts: { type: Number, default: 0, select: false },
    lockUntil: { type: Date, default: null, select: false },
    lastLoginAt: { type: Date, default: null },
    tokenVersion: { type: Number, default: 0, select: false },
    usage: { type: usageSchema, default: () => ({}) },
  },
  { timestamps: true },
);

export const User = mongoose.model('User', userSchema);

const toIsoDate = (date) => (date instanceof Date ? date.toISOString().slice(0, 10) : null);

/** Count today's chat messages only; the stored counter may belong to an earlier UTC day. */
const todayChatCount = (usage) =>
  usage?.day === new Date().toISOString().slice(0, 10) ? usage.chatMessagesToday ?? 0 : 0;

/** Safe user shape for API responses. Never exposes password or PAN ciphertext. */
export const toPublicUser = (user, quota) => {
  const usage = user.usage ?? {};
  return {
    id: String(user._id),
    fullName: user.fullName,
    email: user.email,
    dob: toIsoDate(user.dob),
    mobile: user.mobile,
    panMasked: user.panMasked,
    addressLine1: user.addressLine1,
    addressLine2: user.addressLine2 ?? '',
    addressLine3: user.addressLine3 ?? '',
    role: user.role,
    isDemo: Boolean(user.isDemo),
    active: user.active !== false,
    createdAt: user.createdAt,
    lastLoginAt: user.lastLoginAt,
    usage: {
      chatMessagesToday: todayChatCount(usage),
      chatMessagesTotal: usage.chatMessagesTotal ?? 0,
      promptTokens: usage.promptTokens ?? 0,
      completionTokens: usage.completionTokens ?? 0,
      estimatedCostUsd: Number((usage.estimatedCostUsd ?? 0).toFixed(6)),
      simulationsRun: usage.simulationsRun ?? 0,
      reportsScanned: usage.reportsScanned ?? 0,
    },
    ...(quota ? { quota } : {}),
  };
};

import mongoose from 'mongoose';

/** Server-side session record for each refresh token. Enables revocation and reuse detection. */
const refreshTokenSchema = new mongoose.Schema({
  userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  jti: { type: String, required: true, unique: true },
  tokenHash: { type: String, required: true },
  expiresAt: { type: Date, required: true, index: { expires: 0 } },
  revokedAt: { type: Date, default: null },
  replacedByJti: { type: String, default: null },
  ip: { type: String, default: '' },
  userAgent: { type: String, default: '' },
  createdAt: { type: Date, default: Date.now },
});

export const RefreshToken = mongoose.model('RefreshToken', refreshTokenSchema);

/** Accounting ledger: authentication, authorization, profile, AI and product usage events. */
const auditEventSchema = new mongoose.Schema({
  userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null, index: true },
  actorEmail: { type: String, default: '' },
  actorRole: { type: String, default: '' },
  category: {
    type: String,
    enum: ['auth', 'account', 'profile', 'simulation', 'report', 'chat', 'admin', 'security'],
    required: true,
    index: true,
  },
  action: { type: String, required: true, index: true },
  status: { type: String, enum: ['success', 'failure', 'denied'], default: 'success' },
  resource: { type: String, default: '' },
  summary: { type: String, default: '' },
  metadata: { type: mongoose.Schema.Types.Mixed, default: {} },
  ip: { type: String, default: '' },
  userAgent: { type: String, default: '' },
  requestId: { type: String, default: '' },
  createdAt: { type: Date, default: Date.now, index: true },
});

auditEventSchema.index({ createdAt: -1 });
auditEventSchema.index({ userId: 1, createdAt: -1 });
auditEventSchema.index({ category: 1, createdAt: -1 });

export const AuditEvent = mongoose.model('AuditEvent', auditEventSchema);

/** Chat transcript per user and credit profile. */
const chatMessageSchema = new mongoose.Schema({
  userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  profileId: { type: mongoose.Schema.Types.ObjectId, ref: 'CreditProfile', required: true, index: true },
  role: { type: String, enum: ['user', 'assistant'], required: true },
  text: { type: String, required: true },
  cta: { type: mongoose.Schema.Types.Mixed, default: null },
  provider: { type: String, default: '' },
  model: { type: String, default: '' },
  promptTokens: { type: Number, default: 0 },
  completionTokens: { type: Number, default: 0 },
  latencyMs: { type: Number, default: 0 },
  createdAt: { type: Date, default: Date.now, index: true },
});

chatMessageSchema.index({ userId: 1, profileId: 1, createdAt: 1 });

export const ChatMessage = mongoose.model('ChatMessage', chatMessageSchema);

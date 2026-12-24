import mongoose from 'mongoose';

const accountSchema = new mongoose.Schema(
  {
    id: { type: String, required: true },
    lender: { type: String, required: true },
    product: { type: String, required: true },
    last4: { type: String, required: true },
    type: {
      type: String,
      enum: ['credit_card', 'personal_loan', 'home_loan', 'business_loan', 'bnpl'],
      required: true,
    },
    status: { type: String, enum: ['open', 'closed'], default: 'open' },
    sanctioned: { type: Number, default: 0 },
    balance: { type: Number, default: 0 },
    apr: { type: Number, default: 0 },
    dpd: { type: Number, default: 0 },
    overdue: { type: Number, default: 0 },
    openedMonths: { type: Number, default: 0 },
    isSecured: { type: Boolean },
    statementInDays: { type: Number },
    emi: { type: Number },
    remainingMonths: { type: Number },
  },
  { _id: false },
);

const tierSchema = new mongoose.Schema(
  {
    minScore: { type: Number, required: true },
    apr: { type: Number, required: true },
    label: { type: String, required: true },
  },
  { _id: false },
);

const goalSchema = new mongoose.Schema(
  {
    kind: { type: String, default: 'refinance' },
    accountId: { type: String, default: '' },
    label: { type: String, required: true },
    shortLabel: { type: String, required: true },
    tiers: [tierSchema],
    targetScore: { type: Number, required: true },
    targetPromise: { type: String, default: '' },
    feeNote: { type: String, default: '' },
  },
  { _id: false },
);

const creditProfileSchema = new mongoose.Schema(
  {
    userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    slug: { type: String, required: true },
    name: { type: String, required: true },
    firstName: { type: String, required: true },
    initials: { type: String, required: true },
    age: { type: Number, required: true },
    city: { type: String, default: '' },
    role: { type: String, default: '' },
    monthlyIncome: { type: Number, default: 0 },
    savingsInr: { type: Number, default: 0 },
    itrFiled: { type: Boolean, default: false },
    declaredAnnualIncomeInr: { type: Number, default: 0 },
    gstRegistered: { type: Boolean, default: false },
    gstAnnualTurnoverInr: { type: Number, default: 0 },
    profileTag: { type: String, default: '' },
    profileNote: { type: String, default: '' },
    accent: { type: String, enum: ['lime', 'sky', 'peach'], default: 'lime' },
    targetScore: { type: Number, required: true },
    targetWhy: { type: String, default: '' },
    inquiries: { type: Number, default: 0 },
    accounts: [accountSchema],
    goal: { type: goalSchema, required: true },
    reportText: { type: String, default: '' },
    reportFileName: { type: String, default: '' },
    reportSummary: { type: String, default: '' },
    guardNote: { type: String, default: '' },
  },
  { timestamps: true },
);

creditProfileSchema.index({ userId: 1, slug: 1 }, { unique: true });

export const CreditProfile = mongoose.model('CreditProfile', creditProfileSchema);

/** Shape expected by the React client and the Python chatbot service. */
export const toProfileJSON = (doc) => {
  const p = typeof doc.toObject === 'function' ? doc.toObject() : doc;
  return {
    id: String(p._id),
    slug: p.slug,
    name: p.name,
    firstName: p.firstName,
    initials: p.initials,
    age: p.age,
    city: p.city,
    role: p.role,
    monthlyIncome: p.monthlyIncome,
    savingsInr: p.savingsInr ?? 0,
    itrFiled: Boolean(p.itrFiled),
    declaredAnnualIncomeInr: p.declaredAnnualIncomeInr ?? 0,
    gstRegistered: Boolean(p.gstRegistered),
    gstAnnualTurnoverInr: p.gstAnnualTurnoverInr ?? 0,
    profileTag: p.profileTag,
    profileNote: p.profileNote,
    accent: p.accent,
    targetScore: p.targetScore,
    targetWhy: p.targetWhy,
    inquiries: p.inquiries,
    accounts: (p.accounts ?? []).map((a) => ({
      id: a.id,
      lender: a.lender,
      product: a.product,
      last4: a.last4,
      type: a.type,
      status: a.status,
      sanctioned: a.sanctioned,
      balance: a.balance,
      apr: a.apr,
      dpd: a.dpd,
      overdue: a.overdue,
      openedMonths: a.openedMonths,
      ...(a.isSecured !== undefined ? { isSecured: a.isSecured } : {}),
      ...(a.statementInDays !== undefined ? { statementInDays: a.statementInDays } : {}),
      ...(a.emi !== undefined ? { emi: a.emi } : {}),
      ...(a.remainingMonths !== undefined ? { remainingMonths: a.remainingMonths } : {}),
    })),
    goal: {
      kind: p.goal?.kind ?? 'refinance',
      accountId: p.goal?.accountId,
      label: p.goal?.label,
      shortLabel: p.goal?.shortLabel,
      tiers: (p.goal?.tiers ?? []).map((t) => ({ minScore: t.minScore, apr: t.apr, label: t.label })),
      targetScore: p.goal?.targetScore,
      targetPromise: p.goal?.targetPromise,
      feeNote: p.goal?.feeNote,
    },
    reportText: p.reportText,
    reportFileName: p.reportFileName,
    reportSummary: p.reportSummary,
    guardNote: p.guardNote,
  };
};

import type { Account, OfferTier, Persona, RefinanceGoal } from '../types';

export const SCORE_WEIGHTS = {
  paymentHistory: 0.35,
  utilization: 0.30,
  creditAge: 0.15,
  creditMix: 0.10,
  inquiries: 0.10,
} as const;

export type ScoreFactorKey = keyof typeof SCORE_WEIGHTS;

export interface ScoreFactor {
  key: ScoreFactorKey;
  label: string;
  weight: number;
  subscore: number;
  points: number;
  maxPoints: number;
  detail: string;
}

export interface ScoreResult {
  score: number;
  factors: ScoreFactor[];
  utilizationPct: number;
  highestCardUtilizationPct: number;
  totalCardBalance: number;
  totalCardLimit: number;
  worstDpd: number;
}

export interface OfferEvaluation {
  principal: number;
  tenureMonths: number;
  currentApr: number;
  offerApr: number;
  offer: OfferTier | null;
  currentEmi: number;
  offerEmi: number;
  monthlySavings: number;
  currentInterest: number;
  offerInterest: number;
  lifetimeSavings: number;
  nextTier: OfferTier | null;
  pointsToNextTier: number;
}

export interface SimulationResult {
  current: ScoreResult;
  projected: ScoreResult;
  accountsAfter: Account[];
  scoreGain: number;
  inquiryCount: number;
  goal: OfferEvaluation;
  beforeGoal: OfferEvaluation;
  targetGap: number;
  targetReached: boolean;
  targetReachedBefore: boolean;
}

/** Standard reducing-balance EMI. */
export const emi = (principal: number, annualRatePct: number, months: number): number => {
  if (principal <= 0 || months <= 0) return 0;
  if (annualRatePct <= 0) return principal / months;
  const r = annualRatePct / 1200;
  const growth = Math.pow(1 + r, months);
  return (principal * r * growth) / (growth - 1);
};

/** Total interest paid over the full tenure at a fixed EMI. */
export const totalInterest = (principal: number, annualRatePct: number, months: number): number => {
  const payment = emi(principal, annualRatePct, months);
  return Math.max(0, payment * months - principal);
};

const UTIL_CURVE: Array<[number, number]> = [
  [0, 1],
  [10, 0.96],
  [30, 0.84],
  [50, 0.55],
  [70, 0.24],
  [90, 0.05],
  [100, 0],
];

/** Piecewise-linear utilisation curve. Lower utilisation scores better. */
export const utilizationCurve = (utilizationPct: number): number => {
  const u = Math.min(100, Math.max(0, utilizationPct));
  for (let i = 1; i < UTIL_CURVE.length; i++) {
    const [x0, y0] = UTIL_CURVE[i - 1];
    const [x1, y1] = UTIL_CURVE[i];
    if (u <= x1) {
      const t = (u - x0) / (x1 - x0);
      return y0 + (y1 - y0) * t;
    }
  }
  return 0;
};

const INQUIRY_SCORES = [1, 0.86, 0.68, 0.46, 0.26, 0.12];

export const inquiryCurve = (inquiries: number): number => {
  const count = Math.max(0, Math.round(inquiries));
  if (count >= INQUIRY_SCORES.length) return 0.06;
  return INQUIRY_SCORES[count];
};

export const cardUtilization = (account: Account): number => {
  if (account.sanctioned <= 0) return 0;
  return Math.max(0, (account.balance / account.sanctioned) * 100);
};

const paymentSubscore = (accounts: Account[]): { value: number; detail: string; worstDpd: number } => {
  const open = accounts.filter((a) => a.status === 'open');
  if (open.length === 0) return { value: 0, detail: 'No active credit accounts', worstDpd: 0 };
  const worstDpd = Math.max(...open.map((a) => a.dpd));
  let base = 1;
  if (worstDpd >= 90) base = 0.08;
  else if (worstDpd >= 60) base = 0.25;
  else if (worstDpd >= 30) base = 0.5;
  else if (worstDpd >= 1) base = 0.85;
  const lateCount = open.filter((a) => a.dpd > 0).length;
  const value = Math.max(0.05, base - 0.07 * Math.max(0, lateCount - 1));
  const detail =
    worstDpd === 0
      ? `No late payments across ${open.length} open account${open.length > 1 ? 's' : ''}`
      : `${worstDpd} DPD on ${lateCount} account${lateCount > 1 ? 's' : ''}`;
  return { value, detail, worstDpd };
};

const mixSubscore = (open: Account[]): { value: number; detail: string } => {
  const types = new Set(open.map((a) => a.type));
  let value = 0;
  if (types.size >= 4) value = 1.0;
  else if (types.size === 3) value = 0.9;
  else if (types.size === 2) value = 0.72;
  else if (types.size === 1) value = 0.45;

  const hasSecured = open.some((a) => a.isSecured);
  const hasRevolving = types.has('credit_card');
  const hasInstallment = types.has('personal_loan') || types.has('home_loan') || types.has('business_loan') || types.has('bnpl');
  if (hasSecured) value += 0.05;
  if (hasRevolving && hasInstallment) value += 0.05;
  value = Math.min(1, value);

  const parts = [`${types.size} product type${types.size > 1 ? 's' : ''}`];
  if (hasSecured) parts.push('secured loan');
  if (hasRevolving && hasInstallment) parts.push('revolving + instalment');
  return { value, detail: parts.join(' · ') };
};

/**
 * Transparent, deterministic educational score estimator.
 * Weights follow the brief: 35% payment history, 30% utilisation, 15% age,
 * 10% mix, 10% inquiries. This is NOT an official CIBIL score.
 */
export const calculateScore = (accounts: Account[], inquiries: number): ScoreResult => {
  if (accounts.length === 0) {
    // New-to-credit file: there is no bureau history yet, so the score shows 0.
    const emptyRows: Array<{ key: ScoreFactorKey; label: string; detail: string }> = [
      { key: 'paymentHistory', label: 'Payment history', detail: 'No credit accounts yet' },
      { key: 'utilization', label: 'Credit utilisation', detail: 'No credit cards yet' },
      { key: 'creditAge', label: 'Credit age', detail: 'No credit history yet' },
      { key: 'creditMix', label: 'Credit mix', detail: 'No loans or cards yet' },
      { key: 'inquiries', label: 'New enquiries', detail: 'No credit history yet' },
    ];
    return {
      score: 0,
      factors: emptyRows.map((row) => ({
        key: row.key,
        label: row.label,
        weight: SCORE_WEIGHTS[row.key],
        subscore: 0,
        points: 0,
        maxPoints: SCORE_WEIGHTS[row.key] * 600,
        detail: row.detail,
      })),
      utilizationPct: 0,
      highestCardUtilizationPct: 0,
      totalCardBalance: 0,
      totalCardLimit: 0,
      worstDpd: 0,
    };
  }

  const open = accounts.filter((a) => a.status === 'open');
  const cards = open.filter((a) => a.type === 'credit_card');

  const totalCardLimit = cards.reduce((sum, c) => sum + c.sanctioned, 0);
  const totalCardBalance = cards.reduce((sum, c) => sum + c.balance, 0);
  const utilizationPct = totalCardLimit > 0 ? (totalCardBalance / totalCardLimit) * 100 : 0;
  const highestCardUtilizationPct = cards.length
    ? Math.max(...cards.map(cardUtilization))
    : 0;

  const utilValue = cards.length
    ? 0.55 * utilizationCurve(utilizationPct) + 0.45 * utilizationCurve(highestCardUtilizationPct)
    : 0.92; // no revolving credit: no utilisation risk, but also no revolving track record

  const payment = paymentSubscore(open);
  const avgAgeMonths = open.length
    ? open.reduce((sum, a) => sum + a.openedMonths, 0) / open.length
    : 0;
  const ageValue = Math.min(1, avgAgeMonths / 96);
  const mix = mixSubscore(open);
  const inquiryValue = inquiryCurve(inquiries);

  const rows: Array<{
    key: ScoreFactorKey;
    label: string;
    value: number;
    detail: string;
  }> = [
    {
      key: 'paymentHistory',
      label: 'Payment history',
      value: payment.value,
      detail: payment.detail,
    },
    {
      key: 'utilization',
      label: 'Credit utilisation',
      value: utilValue,
      detail: cards.length
        ? `Overall ${Math.round(utilizationPct)}% · highest card ${Math.round(highestCardUtilizationPct)}%`
        : 'No credit cards linked',
    },
    {
      key: 'creditAge',
      label: 'Credit age',
      value: ageValue,
      detail: open.length
        ? `Average age ${Math.round(avgAgeMonths)} months`
        : 'No active accounts',
    },
    {
      key: 'creditMix',
      label: 'Credit mix',
      value: mix.value,
      detail: mix.detail,
    },
    {
      key: 'inquiries',
      label: 'New enquiries',
      value: inquiryValue,
      detail: `${Math.max(0, Math.round(inquiries))} hard ${Math.round(inquiries) === 1 ? 'enquiry' : 'enquiries'} in 12 months`,
    },
  ];

  const factors: ScoreFactor[] = rows.map((row) => {
    const weight = SCORE_WEIGHTS[row.key];
    return {
      key: row.key,
      label: row.label,
      weight,
      subscore: row.value,
      points: weight * row.value * 600,
      maxPoints: weight * 600,
      detail: row.detail,
    };
  });

  const rawScore = 300 + factors.reduce((sum, f) => sum + f.points, 0);
  const score = Math.round(Math.min(900, Math.max(300, rawScore)));

  return {
    score,
    factors,
    utilizationPct,
    highestCardUtilizationPct,
    totalCardBalance,
    totalCardLimit,
    worstDpd: payment.worstDpd,
  };
};

export const goalAccount = (goal: RefinanceGoal, accounts: Account[]): Account | undefined =>
  accounts.find((a) => a.id === goal.accountId);

/** Evaluate the refinance offer that a score currently qualifies for. */
export const evaluateGoal = (
  goal: RefinanceGoal,
  accounts: Account[],
  score: number,
): OfferEvaluation => {
  const account = goalAccount(goal, accounts);
  const principal = account?.balance ?? 0;
  const tenureMonths = account?.remainingMonths ?? 0;
  const currentApr = account?.apr ?? 0;

  const sorted = [...goal.tiers].sort((a, b) => b.minScore - a.minScore);
  const offer = sorted.find((tier) => score >= tier.minScore) ?? null;
  const nextTier = [...goal.tiers].sort((a, b) => a.minScore - b.minScore).find((tier) => score < tier.minScore) ?? null;

  const offerApr = offer ? offer.apr : currentApr;
  const currentEmi = emi(principal, currentApr, tenureMonths);
  const offerEmi = emi(principal, offerApr, tenureMonths);
  const currentInterest = totalInterest(principal, currentApr, tenureMonths);
  const offerInterest = totalInterest(principal, offerApr, tenureMonths);

  return {
    principal,
    tenureMonths,
    currentApr,
    offerApr,
    offer,
    currentEmi: Math.round(currentEmi),
    offerEmi: Math.round(offerEmi),
    monthlySavings: Math.max(0, Math.round(currentEmi - offerEmi)),
    currentInterest: Math.round(currentInterest),
    offerInterest: Math.round(offerInterest),
    lifetimeSavings: Math.max(0, Math.round(currentInterest - offerInterest)),
    nextTier,
    pointsToNextTier: nextTier ? Math.max(0, nextTier.minScore - score) : 0,
  };
};

/** Direct, unsecured accounts worth paying down after cards are under control. */
const paydownRemainderTargets = (accounts: Account[]): Account[] =>
  accounts
    .filter(
      (a) =>
        a.status === 'open' &&
        a.balance > 0 &&
        ['credit_card', 'bnpl', 'personal_loan'].includes(a.type),
    )
    .sort((a, b) => b.apr - a.apr || cardUtilization(b) - cardUtilization(a));

export interface Allocation {
  accounts: Account[];
  allocated: number;
  unallocated: number;
  /** Card principal paid down, before any remainder sweep. */
  cardPaydown: number;
}

const cloneAccounts = (accounts: Account[]): Account[] => accounts.map((a) => ({ ...a }));

/**
 * Put money against credit cards, highest utilisation first.
 * Used by the What-if simulator so the user sees one clear behaviour.
 */
export const allocateToCards = (accounts: Account[], amount: number): Allocation => {
  const next = cloneAccounts(accounts);
  let cash = Math.max(0, Math.round(amount));
  let allocated = 0;

  const cards = next
    .filter((a) => a.status === 'open' && a.type === 'credit_card' && a.balance > 0)
    .sort((a, b) => cardUtilization(b) - cardUtilization(a) || b.apr - a.apr);

  for (const card of cards) {
    if (cash <= 0) break;
    const pay = Math.min(cash, card.balance);
    card.balance -= pay;
    cash -= pay;
    allocated += pay;
  }

  return { accounts: next, allocated, unallocated: cash, cardPaydown: allocated };
};

/**
 * Greedy paydown engine:
 * 1. Clear 1–29 DPD overdue amounts.
 * 2. Bring every card above 30% utilisation down to 30%, worst first.
 * 3. Send any remainder to the highest-APR revolving balance, then unsecured loans.
 */
export const allocatePaydownPlan = (accounts: Account[], amount: number): Allocation => {
  const next = cloneAccounts(accounts);
  let cash = Math.max(0, Math.round(amount));
  let allocated = 0;
  let cardPaydown = 0;

  // Step 1: cure overdue amounts on 1–29 DPD accounts.
  const overdueAccounts = next
    .filter((a) => a.status === 'open' && a.overdue > 0)
    .sort((a, b) => b.dpd - a.dpd || b.apr - a.apr);
  for (const account of overdueAccounts) {
    if (cash <= 0) break;
    const pay = Math.min(cash, account.overdue);
    if (pay <= 0) continue;
    account.overdue -= pay;
    account.balance = Math.max(0, account.balance - pay);
    if (account.overdue <= 0) {
      account.overdue = 0;
      account.dpd = 0;
    }
    cash -= pay;
    allocated += pay;
  }

  // Step 2: bring cards above 30% down to 30%, worst utilisation first.
  const highCards = next
    .filter((a) => a.status === 'open' && a.type === 'credit_card' && cardUtilization(a) > 30)
    .sort((a, b) => cardUtilization(b) - cardUtilization(a));
  for (const card of highCards) {
    if (cash <= 0) break;
    const target = Math.floor(card.sanctioned * 0.3);
    const need = Math.max(0, card.balance - target);
    if (need <= 0) continue;
    const pay = Math.min(cash, need);
    card.balance -= pay;
    cash -= pay;
    allocated += pay;
    cardPaydown += pay;
  }

  // Step 3: remainder to highest-APR revolving balance, then unsecured loans.
  if (cash > 0) {
    for (const account of paydownRemainderTargets(next)) {
      if (cash <= 0) break;
      const pay = Math.min(cash, account.balance);
      if (pay <= 0) continue;
      account.balance -= pay;
      if (account.type === 'credit_card') cardPaydown += pay;
      cash -= pay;
      allocated += pay;
    }
  }

  return { accounts: next, allocated, unallocated: cash, cardPaydown };
};

export interface PaydownStep {
  id: string;
  priority: 1 | 2 | 3;
  accountId: string;
  accountName: string;
  amount: number;
  title: string;
  reason: string;
  complete: boolean;
}

/** Build a human-readable allocation story from a plan. */
export const buildPaydownSteps = (
  original: Account[],
  planned: Account[],
  amount: number,
): PaydownStep[] => {
  const steps: PaydownStep[] = [];
  let remaining = Math.max(0, Math.round(amount));

  const fairShare = (id: string): number => {
    const before = original.find((a) => a.id === id);
    const after = planned.find((a) => a.id === id);
    if (!before || !after) return 0;
    return Math.max(0, before.balance - after.balance);
  };

  // Overdue first: compare overdue cleared.
  for (const before of [...original].sort((a, b) => b.dpd - a.dpd || b.apr - a.apr)) {
    if (before.overdue <= 0) continue;
    const after = planned.find((a) => a.id === before.id);
    if (!after) continue;
    const cleared = Math.min(before.overdue, before.overdue - after.overdue);
    if (cleared <= 0) continue;
    steps.push({
      id: `overdue-${before.id}`,
      priority: 1,
      accountId: before.id,
      accountName: `${before.lender} ${before.product}`,
      amount: cleared,
      title: `Clear ${cleared < before.overdue ? 'part of the ' : 'the '}overdue`,
      reason:
        'Overdue amounts on a 1–29 DPD account can roll into a 30+ DPD mark. Cure this first.',
      complete: after.overdue === 0,
    });
  }

  // Card utilisation rescue contributions.
  const cards = original
    .filter((a) => a.status === 'open' && a.type === 'credit_card' && cardUtilization(a) > 30)
    .sort((a, b) => cardUtilization(b) - cardUtilization(a));
  for (const before of cards) {
    const after = planned.find((a) => a.id === before.id);
    if (!after) continue;
    const paid = Math.max(0, before.balance - after.balance);
    if (paid <= 0) continue;
    const target = Math.floor(before.sanctioned * 0.3);
    const need = Math.max(0, before.balance - target);
    const rescueShare = Math.min(paid, need);
    if (rescueShare <= 0) continue;
    const hitTarget = cardUtilization(after) <= 30;
    steps.push({
      id: `util-${before.id}`,
      priority: 2,
      accountId: before.id,
      accountName: `${before.lender} ${before.product}`,
      amount: rescueShare,
      title: hitTarget
        ? `Bring ${before.product} under 30%`
        : `Pull ${before.product} down from ${Math.round(cardUtilization(before))}%`,
      reason: hitTarget
        ? `A ${Math.round(cardUtilization(before))}% balance costs score on both the overall and per-card ratio. ${Math.round(cardUtilization(after))}% clears that penalty.`
        : `This card is your highest-utilisation account at ${Math.round(cardUtilization(before))}%. Even a partial paydown improves both ratios.`,
      complete: hitTarget,
    });
  }

  // Remainder sweep: money paid beyond the steps above.
  for (const after of planned) {
    const before = original.find((a) => a.id === after.id);
    if (!before) continue;
    const paid = Math.max(0, before.balance - after.balance);
    if (paid <= 0) continue;
    const accounted =
      Math.min(before.overdue, paid) +
      (before.type === 'credit_card' && cardUtilization(before) > 30
        ? Math.min(
            Math.max(0, paid - Math.min(before.overdue, paid)),
            Math.max(0, before.balance - Math.floor(before.sanctioned * 0.3)),
          )
        : 0);
    const extra = paid - accounted;
    if (extra <= 0) continue;
    steps.push({
      id: `apr-${before.id}`,
      priority: 3,
      accountId: before.id,
      accountName: `${before.lender} ${before.product}`,
      amount: extra,
      title:
        before.type === 'credit_card'
          ? `Push ${before.product} below 30%`
          : `Prepay ${before.lender} ${before.product}`,
      reason: `${before.apr}% APR is the most expensive remaining balance. Extra rupees here save the most interest.`,
      complete: after.balance === 0,
    });
  }

  return steps.sort((a, b) => a.priority - b.priority);
};

export interface SimulatorInput {
  extraPaydown: number;
  hardInquiry: boolean;
}

export const simulatePersona = (persona: Persona, input: SimulatorInput): SimulationResult => {
  const current = calculateScore(persona.accounts, persona.inquiries);
  const allocation = allocateToCards(persona.accounts, input.extraPaydown);
  const inquiryCount = persona.inquiries + (input.hardInquiry ? 1 : 0);
  const projected = calculateScore(allocation.accounts, inquiryCount);
  const beforeGoal = evaluateGoal(persona.goal, persona.accounts, current.score);
  const goal = evaluateGoal(persona.goal, allocation.accounts, projected.score);

  return {
    current,
    projected,
    accountsAfter: allocation.accounts,
    scoreGain: projected.score - current.score,
    inquiryCount,
    goal,
    beforeGoal,
    targetGap: Math.max(0, persona.targetScore - projected.score),
    targetReached: projected.score >= persona.targetScore,
    targetReachedBefore: current.score >= persona.targetScore,
  };
};

/** Smallest card-only paydown (₹1,000 steps) that reaches the target score. */
export const findPaydownForTarget = (persona: Persona): { amount: number; score: number } | null => {
  const maxCards = persona.accounts
    .filter((a) => a.status === 'open' && a.type === 'credit_card')
    .reduce((sum, a) => sum + a.balance, 0);
  for (let amount = 0; amount <= maxCards; amount += 1000) {
    const { accounts } = allocateToCards(persona.accounts, amount);
    const score = calculateScore(accounts, persona.inquiries).score;
    if (score >= persona.targetScore) return { amount, score };
  }
  return null;
};

/** Smallest full-plan budget (₹1,000 steps) that reaches the target score. */
export const findPlanForTarget = (persona: Persona): { amount: number; score: number } | null => {
  const maxBudget =
    persona.accounts
      .filter((a) => a.status === 'open' && a.type === 'credit_card')
      .reduce((sum, a) => sum + a.balance, 0) +
    persona.accounts
      .filter((a) => a.status === 'open')
      .reduce((sum, a) => sum + a.overdue, 0);
  for (let amount = 0; amount <= maxBudget; amount += 1000) {
    const { accounts } = allocatePaydownPlan(persona.accounts, amount);
    const score = calculateScore(accounts, persona.inquiries).score;
    if (score >= persona.targetScore) return { amount, score };
  }
  return null;
};

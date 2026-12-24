import type { ChatMessage, Persona } from '../types';
import { inr, inrCompact, shortDate } from './format';
import {
  allocatePaydownPlan,
  buildPaydownSteps,
  calculateScore,
  evaluateGoal,
  findPlanForTarget,
  simulatePersona,
  type OfferEvaluation,
} from './creditEngine';
import { evaluateCardGuard } from './guardEngine';
import { detectAnomalies, parseReport } from './reportAudit';

type Answer = Pick<ChatMessage, 'text' | 'cta'>;

let messageCounter = 0;
const nextId = (): string => `m-${Date.now()}-${messageCounter++}`;

const inrInt = (value: number): string => inr(value);

const parseRupeeAmount = (question: string, targetScore: number): number | null => {
  const matches = [...question.matchAll(/(?:₹|rs\.?\s*|inr\s*)?([\d,]+(?:\.\d+)?)\s*(k|l|lakh|lakhs|thousand)?\b/gi)];
  for (const match of matches) {
    const raw = Number(match[1].replace(/,/g, ''));
    if (!Number.isFinite(raw)) continue;
    const suffix = (match[2] ?? '').toLowerCase();
    let amount = raw;
    if (suffix === 'k' || suffix === 'thousand') amount *= 1000;
    if (suffix === 'l' || suffix === 'lakh' || suffix === 'lakhs') amount *= 100000;
    if (amount === targetScore && !suffix) continue;
    if (amount >= 500) return Math.round(amount);
  }
  return null;
};

const describeGoalChange = (
  persona: Persona,
  afterScore: number,
  after: OfferEvaluation,
  before: OfferEvaluation,
): string => {
  const gap = Math.max(0, persona.targetScore - afterScore);
  const tierUpgraded = after.offer && (!before.offer || after.offer.apr < before.offer.apr);

  if (tierUpgraded && after.offer) {
    const targetLine =
      afterScore >= persona.targetScore
        ? `You have crossed your ${persona.targetScore} target.`
        : `${gap} more points unlock ${after.nextTier ? `${after.nextTier.label} at ${after.nextTier.apr}%` : 'the next tier'}.`;
    return `That unlocks ${after.offer.label} at ${after.offerApr}% on your ${persona.goal.shortLabel}: the EMI moves from ${inr(after.currentEmi)} to ${inr(after.offerEmi)} (${inr(after.monthlySavings)}/month lower), and interest falls by ${inr(after.lifetimeSavings)} over ${after.tenureMonths} months. ${targetLine}`;
  }

  if (after.offer) {
    const next = after.nextTier
      ? `${gap} more points unlock ${after.nextTier.label} at ${after.nextTier.apr}%.`
      : gap > 0
        ? `${gap} points to your ${persona.targetScore} target.`
        : 'You are at the top tier.';
    return `Your offer stays at ${after.offer.label} (${after.offerApr}%). ${next}`;
  }

  return `${gap} more points unlock your first refinance tier.`;
};

const paydownAnswer = (persona: Persona, question: string): Answer => {
  const parsed = parseRupeeAmount(question, persona.targetScore);
  const cash = parsed ?? 25000;
  const before = calculateScore(persona.accounts, persona.inquiries);
  const allocation = allocatePaydownPlan(persona.accounts, cash);
  const after = calculateScore(allocation.accounts, persona.inquiries);
  const beforeGoal = evaluateGoal(persona.goal, persona.accounts, before.score);
  const afterGoal = evaluateGoal(persona.goal, allocation.accounts, after.score);
  const steps = buildPaydownSteps(persona.accounts, allocation.accounts, cash);

  if (steps.length === 0) {
    return {
      text: `All your open cards are already below 30%, and there is no overdue amount to clear. Keep the ${inr(cash)} in your emergency buffer unless a card balance crosses 30%.`,
    };
  }

  const lines = steps.map(
    (step) => `• ${inrInt(step.amount)} to ${step.accountName} — ${step.title}. ${step.reason}`,
  );
  const projectedLine =
    allocation.unallocated > 0
      ? `${inrInt(allocation.unallocated)} stays in your emergency buffer.`
      : 'Every rupee is allocated.';

  const cards = persona.accounts.filter((a) => a.type === 'credit_card' && a.status === 'open');
  const highestCardApr = Math.max(0, ...cards.map((c) => c.apr));
  const unsecuredLoan = persona.accounts
    .filter((a) => a.status === 'open' && a.type === 'personal_loan')
    .sort((a, b) => b.balance - a.balance)[0];
  const comparison =
    unsecuredLoan && highestCardApr > unsecuredLoan.apr
      ? `\n\nWhy this order: overdue amounts protect payment history first, card utilisation carries 30% of the score model, and your highest card APR (${highestCardApr}%) is well above the ${unsecuredLoan.product.toLowerCase()} rate (${unsecuredLoan.apr}%).`
      : '\n\nWhy this order: clearing overdue amounts protects payment history first. Card utilisation carries 30% of the score model, so cards above 30% come next.';

  return {
    text: `Here is where ${inr(cash)} goes first:\n\n${lines.join('\n')}\n\nModelled score: ${before.score} → ${after.score} (${after.score - before.score >= 0 ? '+' : ''}${after.score - before.score} pts). ${describeGoalChange(persona, after.score, afterGoal, beforeGoal)} ${projectedLine}${comparison}`,
    cta: { label: 'Open Paydown Plan', tab: 'paydown', cash },
  };
};

export const suggestedQuestions = (persona: Persona): string[] =>
  persona.accounts.length === 0
    ? [
        'How do I build my credit score?',
        'Will applying for a new card hurt my score?',
        'What score do I need for my first loan?',
        'How does a secured credit card work?',
      ]
    : [
        `How do I reach ${persona.targetScore}?`,
        'Which card should I pay first?',
        'What if I apply for a new loan today?',
        'What errors are in my report?',
      ];

const NEW_TO_CREDIT_ANSWER =
  '\n\n• Take one small card, like a secured card or a low-limit card from your bank.\n• Keep the balance under 30% of the limit each month.\n• Pay the full bill on time, every time. Six months of clean history builds your score.\n• Avoid several applications at once: each one adds a hard enquiry and you have no score to absorb the drop yet.';

export const initialAssistantMessage = (persona: Persona): ChatMessage => {
  if (persona.accounts.length === 0) {
    const targetTier = persona.goal.tiers.find((tier) => tier.minScore === persona.targetScore);
    return {
      id: nextId(),
      role: 'assistant',
      text: `Hi ${persona.firstName}. You are new to credit, so your score shows 0 — there is no credit history to score yet. Start with one small card, keep its use under 30% and pay every bill on time. ${targetTier ? `Reaching ${persona.targetScore} can unlock ${targetTier.label} at ${targetTier.apr}% on your ${persona.goal.shortLabel}.` : persona.goal.targetPromise} Ask me how to start below.`,
    };
  }
  const current = calculateScore(persona.accounts, persona.inquiries);
  const goal = evaluateGoal(persona.goal, persona.accounts, current.score);
  const target = findPlanForTarget(persona);
  const targetGoal = target
    ? evaluateGoal(persona.goal, allocatePaydownPlan(persona.accounts, target.amount).accounts, target.score)
    : null;
  const gap = Math.max(0, persona.targetScore - current.score);
  let text = `Hi ${persona.firstName}. I can see your accounts, score model and refinance offers.`;
  if (gap > 0) {
    text += ` You are ${gap} points from ${persona.targetScore}.`;
    text += target
      ? ` Putting ${inrCompact(target.amount)} to work gets the model to ${target.score}, unlocking ${targetGoal?.offer ? `${targetGoal.offer.label} at ${targetGoal.offer.apr}%` : 'your target offer'} on the ${persona.goal.shortLabel}.`
      : ` Your target offer is ${persona.goal.targetPromise}`;
  } else {
    text += ` You are already above your ${persona.targetScore} target${goal.offer ? `, with ${goal.offer.label} at ${goal.offerApr}%` : ''}.`;
  }
  text += ' Ask me anything below, or tap a suggested question.';
  return { id: nextId(), role: 'assistant', text };
};

const scoreBandLabel = (score: number): { band: string; outlook: string } => {
  if (score <= 0) return { band: 'New to credit', outlook: 'no credit history yet' };
  if (score >= 750) return { band: 'Excellent', outlook: 'highest approval odds and lowest rates' };
  if (score >= 700) return { band: 'Good', outlook: 'usually approved on standard terms' };
  if (score >= 650) return { band: 'Fair', outlook: 'approval possible, often at higher rates' };
  return { band: 'Risky', outlook: 'usually limited to secured credit' };
};

const DISPUTE_TIMELINE =
  'The lender has 21 days to verify the entry and the bureau 30 days in total. After 30 days you can claim ₹100 per day and escalate via the RBI Complaint Management System (CMS).';

/** Loan eligibility: two tracks, bureau health and underwriting health (income, FOIR). */
const readinessAnswer = (
  q: string,
  persona: Persona,
  current: ReturnType<typeof calculateScore>,
  beforeGoal: OfferEvaluation,
): Answer | null => {
  if (!/eligib|foir|approval|approve|will i get|chances.*loan|how much.*borrow/i.test(q)) return null;
    const goalAccount = persona.accounts.find((a) => a.id === persona.goal.accountId);
    const otherEmis = persona.accounts
      .filter((a) => a.status === 'open' && a.type !== 'credit_card' && a.id !== goalAccount?.id && a.emi)
      .reduce((sum, a) => sum + (a.emi ?? 0), 0);
    const existingEmi = otherEmis + (goalAccount ? beforeGoal.currentEmi : 0);
    const income = persona.monthlyIncome;
    const foir = income > 0 ? Math.round((existingEmi / income) * 100) : null;
    const band = scoreBandLabel(current.score);
    const foirLine =
      foir === null
        ? 'Monthly income is not on file, so FOIR (the share of income going to EMIs) cannot be checked.'
        : foir > 55
          ? `EMIs take ${foir}% of your ${inr(income)} income, above the 55% stretched limit. A new EMI is likely to be rejected even with a good score.`
          : foir > 50
            ? `EMIs take ${foir}% of your ${inr(income)} income, just above the typical 50% cap. Approval needs strong income proof or a smaller EMI.`
            : `EMIs take ${foir}% of your ${inr(income)} income, inside the typical 40–55% cap.`;
    const itr = persona.itrFiled
      ? `ITR filed (${inrCompact(persona.declaredAnnualIncomeInr ?? 0)} declared)`
      : 'ITR not filed';
    const gst = persona.gstRegistered
      ? `GST registered (${inrCompact(persona.gstAnnualTurnoverInr ?? 0)} turnover)`
      : 'GST not registered';
    return {
      text: `Lenders check two tracks: your credit report and your ability to repay.\n\n• Track A, bureau health: score ${current.score}, ${band.band} band — ${band.outlook}. ${current.score < 650 ? 'Clear overdue amounts and bring cards under 30% first.' : 'Keep every statement on time.'}\n• Track B, underwriting health: ${foirLine} Savings ${inr(persona.savingsInr ?? 0)}, ${itr}, ${gst}. Lenders use these for approval, not for the score.\n\nBureaus do not see income, savings, ITR or GST. This is not an approval or financial advice.`,
    };
};

export const answerQuestion = (question: string, persona: Persona): Answer => {
  const q = question.toLowerCase().trim();
  const current = calculateScore(persona.accounts, persona.inquiries);
  const beforeGoal = evaluateGoal(persona.goal, persona.accounts, current.score);
  const targetPlan = findPlanForTarget(persona);

  if (!q) {
    return { text: 'Ask me about your score, your cards, your loan offer or your credit report.' };
  }

  const readiness = readinessAnswer(q, persona, current, beforeGoal);
  if (readiness) return readiness;

  if (persona.accounts.length === 0) {
    const targetTier = persona.goal.tiers.find((tier) => tier.minScore === persona.targetScore);
    return {
      text: `Your score shows 0 because you are new to credit: no lender has reported an account for you yet. Here is how to start:${NEW_TO_CREDIT_ANSWER}\n\nTrigger score: ${persona.targetScore}. ${targetTier ? `That unlocks ${targetTier.label} at ${targetTier.apr}% on your ${persona.goal.shortLabel}.` : persona.goal.targetPromise} This is not financial advice.`,
    };
  }

  // 1. Target / score-improvement questions.
  if (
    /(how do i (reach|get|hit|improve|increase|raise)|reach (my )?\d|get to \d|hit \d|improve my score|increase my score|raise my score|score up|target|milestone|sure prime)/i.test(
      q,
    )
  ) {
    if (!targetPlan) {
      return {
        text: `With the current accounts, paying down cards alone does not reach ${persona.targetScore} in this model. Start with the full paydown plan and clear overdue amounts first, then check the simulator again.`,
        cta: { label: 'Open Paydown Plan', tab: 'paydown' },
      };
    }
    const allocation = allocatePaydownPlan(persona.accounts, targetPlan.amount);
    const steps = buildPaydownSteps(persona.accounts, allocation.accounts, targetPlan.amount);
    const after = calculateScore(allocation.accounts, persona.inquiries);
    const goal = evaluateGoal(persona.goal, allocation.accounts, after.score);
    const stepLines = steps
      .map((s) => `• ${inrInt(s.amount)} to ${s.accountName} — ${s.title}`)
      .join('\n');
    return {
      text: `To reach ${persona.targetScore}, put ${inr(targetPlan.amount)} to work before your next card statement date:\n\n${stepLines}\n\nThe model projects ${current.score} → ${after.score} (+${after.score - current.score} pts). ${describeGoalChange(persona, after.score, goal, beforeGoal)}\n\nKeep the cards below 30% through the next statement date (not just the due date) so the improvement reaches your bureau report.`,
      cta: {
        label: `Simulate ${inrCompact(targetPlan.amount)} paydown`,
        tab: 'simulator',
        extraPaydown: targetPlan.amount,
      },
    };
  }

  // 2. Report errors / dispute.
  if (/(report|error|mistake|dispute|audit|ghost|settled|wrong|late mark|dpd)/i.test(q)) {
    const report = parseReport(persona.reportText);
    const issues = detectAnomalies(report);
    const total = issues.reduce((sum, i) => sum + i.points, 0);
    const lines = issues
      .map((i) => `• ${i.title} — ${i.reported} Ask for: ${i.remedy} (up to +${i.points} pts)`)
      .join('\n');
    return {
      text: `I found ${issues.length} ${issues.length === 1 ? 'issue' : 'issues'} in your sample ${report.bureau} report, worth up to ${total} indicative points:\n\n${lines}\n\nThe Report Audit tab generates the dispute letter with your evidence. ${DISPUTE_TIMELINE} Attach the closure letter or payment proof for the fastest outcome.`,
      cta: { label: 'Open Report Audit', tab: 'audit' },
    };
  }

  // 3. Statement date / utilisation guard.
  if (/(statement|utilisation|utilization|due date|nudge|guard|when should i pay|before.*date|limit)/i.test(q)) {
    const guards = evaluateCardGuard(persona, new Date(), {});
    const lines = guards
      .map((g) => {
        const status =
          g.utilizationPct <= 30
            ? `at ${Math.round(g.utilizationPct)}%, so it is already under 30%`
            : `at ${Math.round(g.utilizationPct)}%; pay ${inr(g.amountTo30)} before ${shortDate(g.statementDate)} to reach 30%`;
        return `• ${g.account.product}: statement ${g.daysToStatement <= 1 ? (g.daysToStatement === 0 ? 'today' : 'tomorrow') : `in ${g.daysToStatement} days`} (${shortDate(g.statementDate)}), ${status}.`;
      })
      .join('\n');
    const urgent = guards.find((g) => g.isUrgent);
    return {
      text: `The statement date is the deadline that matters, not the due date. Bureaus typically record the balance shown on the statement date, so a card can look maxed even when you pay in full by the due date.\n\n${lines}\n\n${urgent ? `Your urgent move is ${inr(urgent.amountTo30)} to ${urgent.account.lender} before ${shortDate(urgent.statementDate)}. Pay 2–3 days early so the payment settles before the statement is generated.` : 'No card needs an urgent paydown right now. Keep every card under 30% on its statement date.'}`,
      cta: { label: 'Open Statement Guard', tab: 'guard' },
    };
  }

  // 4. New loan / hard enquiry.
  if (/(new loan|new card|hard enquir|hard inquir|apply|application|enquir|inquir|take a loan|borrow)/i.test(q)) {
    const without = simulatePersona(persona, { extraPaydown: 0, hardInquiry: false });
    const withNew = simulatePersona(persona, { extraPaydown: 0, hardInquiry: true });
    const drop = without.projected.score - withNew.projected.score;
    const gapBefore = Math.max(0, persona.targetScore - without.projected.score);
    const gapAfter = Math.max(0, persona.targetScore - withNew.projected.score);
    const offerLine =
      withNew.goal.offer && without.goal.offer && withNew.goal.offer.apr > without.goal.offer.apr
        ? `Your indicative offer would fall from ${without.goal.offer.label} at ${without.goal.offerApr}% to ${withNew.goal.offer.label} at ${withNew.goal.offerApr}%.`
        : withNew.goal.offer
          ? `Your indicative offer would stay at ${withNew.goal.offerApr}%.`
          : 'You would move further away from your first refinance tier.';
    return {
      text: `A new loan or card application usually adds one hard enquiry to your report. On your file, that moves the modelled score from ${without.projected.score} to ${withNew.projected.score} (${drop > 0 ? '−' : '+'}${Math.abs(drop)} pts).\n\n• Target gap: ${gapBefore} → ${gapAfter} points for ${persona.targetScore}.\n• ${offerLine}\n\n${drop > 0 ? 'Space applications at least 90 days apart unless the loan is essential. If you are close to a refinance, finish that first.' : 'A single enquiry has little effect at your enquiry count. Still avoid a cluster of applications.'}`,
      cta: { label: 'Test it in the simulator', tab: 'simulator' },
    };
  }

  // 5. Pay-first / allocation / comparison.
  if (/(which card|pay first|pay off|pay down|paydown|priorit|where.*(go|put)|extra cash|should i pay|personal loan or|card or|clear.*card|which.*pay)/i.test(q)) {
    return paydownAnswer(persona, question);
  }

  // 6. Score model / CIBIL difference.
  if (/(different|real cibil|official cibil|accurate|reliable|model|formula|why.*score|how.*score|weight)/i.test(q)) {
    const factorLines = current.factors
      .map((f) => `• ${f.label} (${Math.round(f.weight * 100)}%): ${f.detail}`)
      .join('\n');
    return {
      text: `This score is a transparent estimate, not an official CIBIL score. India has four bureaus — TransUnion CIBIL, Experian, Equifax and CRIF High Mark — and each runs its own proprietary model, so scores differ and none publishes exact weights. The weights below are transparent industry approximations used by this app:\n\n${factorLines}\n\nUse the point changes as a guide to direction. The rupee numbers are exact for the inputs shown because they use the standard reducing-balance EMI formula. The Report Audit checks your report entries separately.`,
      cta: { label: 'Open What-if Studio', tab: 'simulator' },
    };
  }

  // 7. Refinance / offer questions.
  if (/(refinance|offer|loan|rate|emi|save|saving|interest|balance transfer|tenure)/i.test(q)) {
    const targetAfter = targetPlan
      ? evaluateGoal(
          persona.goal,
          allocatePaydownPlan(persona.accounts, targetPlan.amount).accounts,
          targetPlan.score,
        )
      : null;
    const currentLine = beforeGoal.offer
      ? `At your score of ${current.score}, ${beforeGoal.offer.label} gives ${beforeGoal.offerApr}%: EMI ${inr(beforeGoal.currentEmi)} → ${inr(beforeGoal.offerEmi)}, saving ${inr(beforeGoal.monthlySavings)}/month and ${inr(beforeGoal.lifetimeSavings)} over ${beforeGoal.tenureMonths} months.`
      : `At your score of ${current.score}, you do not yet qualify for a refinance tier.`;
    const targetLine =
      targetAfter && targetAfter.offer
        ? `At ${persona.targetScore}, ${targetAfter.offer.label} gives ${targetAfter.offerApr}%: EMI ${inr(targetAfter.currentEmi)} → ${inr(targetAfter.offerEmi)}, saving ${inr(targetAfter.monthlySavings)}/month and ${inr(targetAfter.lifetimeSavings)} over ${targetAfter.tenureMonths} months.`
        : '';
    const actionLine = targetPlan
      ? `Closing the gap: putting ${inr(targetPlan.amount)} to work gets the model to ${targetPlan.score}.`
      : '';
    return {
      text: `${persona.goal.label}: ${beforeGoal.principal > 0 ? `${inrCompact(beforeGoal.principal)} outstanding at ${beforeGoal.currentApr}% for ${beforeGoal.tenureMonths} more months.` : ''} ${currentLine}\n\n${targetLine}\n\n${actionLine}\n\n${persona.goal.feeNote}`,
      cta: { label: 'Test a different paydown', tab: 'simulator' },
    };
  }

  // 8. Grounded fallback with the three biggest levers.
  const guards = evaluateCardGuard(persona, new Date(), {});
  const urgent = guards.find((g) => g.isUrgent);
  const report = parseReport(persona.reportText);
  const issues = detectAnomalies(report);
  const points = issues.reduce((sum, i) => sum + i.points, 0);
  const lines = [
    `• Score: ${current.score}. Target: ${persona.targetScore}, which unlocks ${beforeGoal.nextTier ? `${beforeGoal.nextTier.label} at ${beforeGoal.nextTier.apr}%` : 'your best tier'} on the ${persona.goal.shortLabel}.`,
    current.factors[1].detail
      ? `• Biggest score lever: ${current.factors[1].label.toLowerCase()} — ${current.factors[1].detail}.`
      : '',
    targetPlan
      ? `• Fastest path: putting ${inr(targetPlan.amount)} to work gets the model to ${targetPlan.score} and moves the ${persona.goal.shortLabel} offer to ${targetAfterRate(persona, targetPlan.amount)}%.`
      : '',
    urgent
      ? `• Deadline: ${inr(urgent.amountTo30)} to ${urgent.account.lender} before ${shortDate(urgent.statementDate)} to bring the card to 30% on its statement date.`
      : '• No statement-date paydown is urgent today.',
    `• Report: ${issues.length} ${issues.length === 1 ? 'error' : 'errors'} found in the sample report, worth up to ${points} indicative points.`,
  ].filter(Boolean);
  return {
    text: `Here is the short version for ${persona.firstName}:\n\n${lines.join('\n')}\n\nAsk me about your target score, which card to pay first, your report errors, or what a new loan application would do.`,
  };
};

const targetAfterRate = (persona: Persona, amount: number): string => {
  const allocation = allocatePaydownPlan(persona.accounts, amount);
  const score = calculateScore(allocation.accounts, persona.inquiries).score;
  const goal = evaluateGoal(persona.goal, allocation.accounts, score);
  return goal.offer ? String(goal.offerApr) : String(goal.currentApr);
};

export const makeMessage = (role: ChatMessage['role'], answer: Answer): ChatMessage => ({
  id: nextId(),
  role,
  ...answer,
});

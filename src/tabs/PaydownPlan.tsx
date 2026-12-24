import { useMemo } from 'react';
import type { CSSProperties } from 'react';
import {
  ArrowRight,
  BadgeCheck,
  Check,
  CircleDollarSign,
  Info,
  ShieldCheck,
  Sparkles,
  TrendingUp,
} from 'lucide-react';
import type { Persona } from '../types';
import {
  allocatePaydownPlan,
  buildPaydownSteps,
  calculateScore,
  evaluateGoal,
  findPlanForTarget,
  type OfferEvaluation,
} from '../lib/creditEngine';
import { clamp, inr, inrCompact, pct } from '../lib/format';

interface PaydownPlanProps {
  persona: Persona;
  cash: number;
  onCashChange: (value: number) => void;
  onOpenOffer: (goal: OfferEvaluation) => void;
}

const PRIORITY_LABELS: Record<number, string> = {
  1: 'Protect payment history',
  2: 'Rescue utilisation',
  3: 'Cut the priciest interest',
};

const SEGMENT_COLORS = ['seg-lime', 'seg-green', 'seg-peach', 'seg-sky', 'seg-sand'];

export function PaydownPlan({ persona, cash, onCashChange, onOpenOffer }: PaydownPlanProps) {
  const current = useMemo(() => calculateScore(persona.accounts, persona.inquiries), [persona]);
  const beforeGoal = useMemo(
    () => evaluateGoal(persona.goal, persona.accounts, current.score),
    [persona, current.score],
  );
  const targetPlan = useMemo(() => findPlanForTarget(persona), [persona]);
  const maxCash = Math.max(150000, Math.ceil((targetPlan?.amount ?? 0) / 10000) * 10000);
  const budget = clamp(Math.round(cash), 0, maxCash);

  const allocation = useMemo(() => allocatePaydownPlan(persona.accounts, budget), [persona, budget]);
  const after = useMemo(
    () => calculateScore(allocation.accounts, persona.inquiries),
    [allocation, persona.inquiries],
  );
  const goal = useMemo(
    () => evaluateGoal(persona.goal, allocation.accounts, after.score),
    [persona, allocation, after.score],
  );
  const steps = useMemo(
    () => buildPaydownSteps(persona.accounts, allocation.accounts, budget),
    [persona, allocation, budget],
  );

  const groups = useMemo(() => {
    const rows = persona.accounts
      .map((before) => {
        const afterAccount = allocation.accounts.find((a) => a.id === before.id);
        const paid = before.balance - (afterAccount?.balance ?? before.balance);
        return { id: before.id, name: `${before.lender} ${before.product}`, paid };
      })
      .filter((row) => row.paid > 0)
      .sort((a, b) => b.paid - a.paid);
    return rows;
  }, [persona, allocation]);

  const scoreGain = after.score - current.score;
  const tierUpgraded =
    Boolean(goal.offer) && (!beforeGoal.offer || (goal.offer?.apr ?? 0) < beforeGoal.offer.apr);
  const sliderPct = maxCash > 0 ? (budget / maxCash) * 100 : 0;

  const quickChips: Array<{ label: string; value: number; accent?: boolean }> = [
    { label: '₹15,000', value: 15000 },
    { label: '₹25,000', value: 25000 },
    { label: '₹50,000', value: 50000 },
  ];
  if (targetPlan) {
    quickChips.push({ label: `Reach ${persona.targetScore} with ${inr(targetPlan.amount)}`, value: targetPlan.amount, accent: true });
  }
  const dedupedChips = quickChips.filter(
    (chip, index, arr) => arr.findIndex((c) => c.value === chip.value) === index,
  );

  if (persona.accounts.length === 0) {
    return (
      <div className="page paydown">
        <header className="page-intro">
          <div>
            <span className="eyebrow">SMART PAYDOWN OPTIMIZER</span>
            <h1>
              Limited cash? <em>Make every rupee count.</em>
            </h1>
          </div>
          <p className="page-intro-side">
            A greedy plan in three rules: protect payment history, fix utilisation, then cut the most expensive interest.
          </p>
        </header>
        <section className="card new-credit-card">
          <span className="mini-label">NEW TO CREDIT</span>
          <h3>Nothing to pay down yet</h3>
          <p>
            You have no cards, loans or overdue amounts. When you get your first card, this plan will tell you which
            balance to pay first and how much cash to put in.
          </p>
          <ol className="starter-steps">
            <li>
              <strong>Start with one small card.</strong> A secured card or a low-limit card keeps the risk low.
            </li>
            <li>
              <strong>Spend under 30% of the limit.</strong> A small balance is reported better than a maxed card.
            </li>
            <li>
              <strong>Pay the full bill on time.</strong> Six months of clean payments builds your history.
            </li>
          </ol>
        </section>
      </div>
    );
  }

  return (
    <div className="page paydown">
      <header className="page-intro">
        <div>
          <span className="eyebrow">SMART PAYDOWN OPTIMIZER</span>
          <h1>
            Limited cash? <em>Make every rupee count.</em>
          </h1>
        </div>
        <p className="page-intro-side">
          A greedy plan in three rules: protect payment history, fix utilisation, then cut the most expensive interest.
        </p>
      </header>

      <div className="plan-top">
        <section className="card cash-card" aria-label="Paydown budget">
          <div className="cash-head">
            <div>
              <span className="mini-label">EXTRA CASH THIS MONTH</span>
              <h3>How much can you put in?</h3>
            </div>
            <div className="sim-amount">
              <span className="sim-amount-value">{inr(budget)}</span>
              <span>across cards &amp; overdue EMIs</span>
            </div>
          </div>

          <div className="range-wrap">
            <input
              className="range"
              type="range"
              min={0}
              max={maxCash}
              step={1000}
              value={budget}
              onChange={(event) => onCashChange(Number(event.target.value))}
              style={{ '--range-pct': `${sliderPct}%` } as CSSProperties}
              aria-label="Extra cash this month"
              aria-valuetext={`${inr(budget)} extra cash`}
            />
            <div className="range-ticks" aria-hidden="true">
              <span>₹0</span>
              <span>{inrCompact(Math.round(maxCash / 2))}</span>
              <span>{inrCompact(maxCash)}</span>
            </div>
          </div>

          <div className="chip-row" aria-label="Budget shortcuts">
            {dedupedChips.map((chip) => (
              <button
                key={chip.label}
                type="button"
                className={`chip ${budget === chip.value ? 'chip--active' : ''} ${chip.accent ? 'chip--accent' : ''}`}
                onClick={() => onCashChange(clamp(chip.value, 0, maxCash))}
              >
                {chip.accent && <Sparkles size={13} aria-hidden="true" />}
                {chip.label}
              </button>
            ))}
          </div>

          <div className="alloc-bar-wrap">
            <div className="alloc-preview-head">
              <span className="mini-label">YOUR ALLOCATION</span>
              <span>
                {allocation.allocated > 0 ? `${inr(allocation.allocated)} allocated` : 'Nothing allocated yet'}
              </span>
            </div>
            <div className="alloc-bar" aria-hidden="true">
              {groups.length === 0 ? (
                <span className="alloc-bar-empty">Move the slider to build a plan</span>
              ) : (
                groups.map((group, index) => (
                  <span
                    key={group.id}
                    className={`alloc-seg ${SEGMENT_COLORS[index % SEGMENT_COLORS.length]}`}
                    style={{ width: `${(group.paid / Math.max(1, budget)) * 100}%` }}
                    title={`${group.name}: ${inr(group.paid)}`}
                  />
                ))
              )}
            </div>
            <div className="alloc-legend">
              {groups.map((group, index) => (
                <div className="alloc-legend-row" key={group.id}>
                  <span className={`legend-swatch ${SEGMENT_COLORS[index % SEGMENT_COLORS.length]}`} aria-hidden="true" />
                  <span className="alloc-legend-name">{group.name}</span>
                  <strong>{inr(group.paid)}</strong>
                </div>
              ))}
              {allocation.unallocated > 0 && budget > 0 && (
                <div className="alloc-legend-row alloc-legend-row--buffer">
                  <span className="legend-swatch seg-buffer" aria-hidden="true" />
                  <span className="alloc-legend-name">Stays in your emergency buffer</span>
                  <strong>{inr(allocation.unallocated)}</strong>
                </div>
              )}
            </div>
          </div>
          <p className="fineprint">
            <Info size={14} aria-hidden="true" /> The engine never spends more than you enter. It does not prepay a
            secured home loan or business loan.
          </p>
        </section>

        <section className="plan-result plan-result--dark" aria-label="Plan result">
          <div className="sim-result-top">
            <span className="mini-label mini-label--onDark">WITH THIS PLAN</span>
            {tierUpgraded && (
              <span className="delta-pill delta-pill--good">
                <BadgeCheck size={14} aria-hidden="true" />
                Tier upgrade
              </span>
            )}
          </div>
          <div className="plan-score-line">
            <div>
              <span>Today</span>
              <strong>{current.score}</strong>
            </div>
            <ArrowRight size={22} aria-hidden="true" />
            <div className="plan-score-line-new">
              <span>Projected</span>
              <strong>{after.score}</strong>
            </div>
            <span className={`delta-pill ${scoreGain >= 0 ? 'delta-pill--good' : 'delta-pill--bad'}`}>
              {scoreGain >= 0 ? '+' : '−'}
              {Math.abs(scoreGain)} pts
            </span>
          </div>

          <div className="plan-offer-box">
            <span className="mini-label mini-label--onDark">REFINANCE OFFER</span>
            {goal.offer ? (
              <>
                <div className="plan-offer-main">
                  <strong>{pct(goal.offerApr, 2)}</strong>
                  <span>{goal.offer.label}</span>
                </div>
                <p>
                  {pct(goal.currentApr, 2)} now <ArrowRight size={13} aria-hidden="true" /> {pct(goal.offerApr, 2)} for{' '}
                  {goal.tenureMonths} months
                </p>
              </>
            ) : (
              <>
                <div className="plan-offer-main">
                  <strong>{pct(goal.currentApr, 2)}</strong>
                  <span>No tier yet</span>
                </div>
                <p>{Math.max(0, persona.targetScore - after.score)} more points unlock your first tier.</p>
              </>
            )}
          </div>

          <div className="plan-saving-grid">
            <div>
              <span>EMI drop</span>
              <strong>
                {inr(goal.monthlySavings)}
                <small>/mo</small>
              </strong>
            </div>
            <div>
              <span>Lifetime interest saved</span>
              <strong>{inr(goal.lifetimeSavings)}</strong>
            </div>
          </div>

          <button
            type="button"
            className="btn btn--lime btn--block"
            disabled={!goal.offer || !tierUpgraded || goal.lifetimeSavings <= 0}
            onClick={() => onOpenOffer(goal)}
          >
            {goal.offer
              ? tierUpgraded
                ? `Request ${pct(goal.offerApr, 2)} offer`
                : 'Current offer already applied'
              : 'Add more cash to unlock'}
            <ArrowRight size={16} />
          </button>
          <p className="plan-result-note">
            {goal.offer
              ? after.score >= persona.targetScore
                ? `At ${after.score}, you are ${after.score - persona.targetScore} points above your ${persona.targetScore} target.`
                : `At ${after.score}, you are ${persona.targetScore - after.score} points from your ${persona.targetScore} target.`
              : `Target: ${persona.targetScore}. Add more budget or fix report errors.`}
          </p>
        </section>
      </div>

      <section className="card plan-steps" aria-label="Allocation steps">
        <div className="plan-steps-head">
          <div>
            <span className="mini-label">THE ORDER MATTERS</span>
            <h3>Where every rupee goes</h3>
          </div>
          <div className="rule-strip">
            <span><b>1</b> Clear overdue</span>
            <span><b>2</b> Rescue cards above 30%</span>
            <span><b>3</b> Sweep to highest APR</span>
          </div>
        </div>

        {steps.length === 0 ? (
          <div className="plan-empty">
            <span className="plan-empty-icon"><ShieldCheck size={24} /></span>
            <h4>No urgent moves for this budget</h4>
            <p>Move the slider up, or keep the cash as your emergency buffer.</p>
          </div>
        ) : (
          <ol className="step-list">
            {steps.map((step, index) => {
              const account = persona.accounts.find((a) => a.id === step.accountId);
              return (
                <li key={step.id} className={`plan-step plan-step--p${step.priority}`}>
                  <div className="plan-step-num" aria-hidden="true">
                    {index + 1}
                  </div>
                  <div className="plan-step-main">
                    <div className="plan-step-tags">
                      <span className={`priority-pill priority-pill--p${step.priority}`}>
                        Rule {step.priority} · {PRIORITY_LABELS[step.priority]}
                      </span>
                      <span className={`state-pill ${step.complete ? 'state-pill--done' : 'state-pill--partial'}`}>
                        {step.complete ? (
                          <>
                            <Check size={12} aria-hidden="true" /> Fully funded
                          </>
                        ) : (
                          'Partial move'
                        )}
                      </span>
                    </div>
                    <h4>{step.title}</h4>
                    <p className="plan-step-reason">{step.reason}</p>
                    {account && (
                      <span className="plan-step-account">
                        {account.lender} · {account.product} · XXXX{account.last4}
                        {step.priority === 1
                          ? ` · was ${account.dpd} DPD`
                          : step.priority === 2
                            ? ` · ${Math.round((account.balance / account.sanctioned) * 100)}% used now`
                            : ` · ${account.apr}% APR`}
                      </span>
                    )}
                  </div>
                  <div className="plan-step-amount">{inr(step.amount)}</div>
                </li>
              );
            })}
          </ol>
        )}

        <div className="plan-foot">
          <div className="plan-foot-item">
            <CircleDollarSign size={17} aria-hidden="true" />
            <span>
              <strong>{inr(allocation.allocated)}</strong> allocated
              {allocation.unallocated > 0 ? ` · ${inr(allocation.unallocated)} kept as buffer` : ''}
            </span>
          </div>
          <div className="plan-foot-item">
            <TrendingUp size={17} aria-hidden="true" />
            <span>
              Modelled score <strong>{current.score} → {after.score}</strong>
            </span>
          </div>
          <div className="plan-foot-item">
            <Sparkles size={17} aria-hidden="true" />
            <span>
              Interest saved <strong>{inr(goal.lifetimeSavings)}</strong> over {goal.tenureMonths} months
            </span>
          </div>
        </div>
      </section>
    </div>
  );
}

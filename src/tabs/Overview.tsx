import { useMemo } from 'react';
import {
  ArrowRight,
  ArrowUpRight,
  CalendarClock,
  FileSearch,
  ListChecks,
  Sparkles,
  TrendingUp,
} from 'lucide-react';
import type { Persona, TabId } from '../types';
import {
  allocatePaydownPlan,
  buildPaydownSteps,
  calculateScore,
  evaluateGoal,
  findPaydownForTarget,
  findPlanForTarget,
} from '../lib/creditEngine';
import { evaluateCardGuard } from '../lib/guardEngine';
import { detectAnomalies, parseReport, pointsAtStake } from '../lib/reportAudit';
import { clamp, daysLabel, greeting, inr, inrCompact, pct, shortDate } from '../lib/format';
import { ScoreRing } from '../components/ScoreRing';

interface OverviewProps {
  persona: Persona;
  today: Date;
  guardPaid: Record<string, number>;
  onNavigate: (tab: TabId) => void;
}

export function Overview({ persona, today, guardPaid, onNavigate }: OverviewProps) {
  const current = useMemo(
    () => calculateScore(persona.accounts, persona.inquiries),
    [persona],
  );
  const goal = useMemo(
    () => evaluateGoal(persona.goal, persona.accounts, current.score),
    [persona, current.score],
  );
  const targetPlan = useMemo(() => findPlanForTarget(persona) ?? findPaydownForTarget(persona), [persona]);
  const targetGoal = useMemo(() => {
    if (!targetPlan) return goal;
    const allocation = allocatePaydownPlan(persona.accounts, targetPlan.amount);
    return evaluateGoal(persona.goal, allocation.accounts, targetPlan.score);
  }, [persona, targetPlan, goal]);

  const gap = Math.max(0, persona.targetScore - current.score);
  const guards = useMemo(() => evaluateCardGuard(persona, today, guardPaid), [persona, today, guardPaid]);
  const urgent = guards.find((g) => g.isUrgent);
  const protectedCards = guards.filter((g) => g.isProtected);
  const nextCard = guards.find((g) => g.utilizationPct > 30) ?? guards[0];
  const issues = useMemo(() => detectAnomalies(parseReport(persona.reportText)), [persona]);
  const potentialPoints = pointsAtStake(issues);
  const newToCredit = persona.accounts.length === 0;
  const targetTier = persona.goal.tiers.find((tier) => tier.minScore === persona.targetScore) ?? null;
  const targetRate = targetGoal.offer?.apr ?? targetTier?.apr ?? targetGoal.currentApr;
  const goalAccount = persona.accounts.find((a) => a.id === persona.goal.accountId);
  const otherEmis = persona.accounts
    .filter((a) => a.status === 'open' && a.type !== 'credit_card' && a.id !== goalAccount?.id && a.emi)
    .reduce((sum, a) => sum + (a.emi ?? 0), 0);
  const totalEmi = otherEmis + (goalAccount ? goal.currentEmi : 0);
  const income = persona.monthlyIncome;
  const foirPct = income > 0 ? Math.round((totalEmi / income) * 100) : null;
  const scoreBand =
    current.score <= 0
      ? 'New to credit'
      : current.score >= 750
        ? 'Excellent'
        : current.score >= 700
          ? 'Good'
          : current.score >= 650
            ? 'Fair'
            : 'Risky';

  const cashPlan = useMemo(() => {
    const allocation = allocatePaydownPlan(persona.accounts, 25000);
    return {
      steps: buildPaydownSteps(persona.accounts, allocation.accounts, 25000),
      score: calculateScore(allocation.accounts, persona.inquiries).score,
    };
  }, [persona]);

  const lead = urgent ?? nextCard;
  const guardTitle = newToCredit
    ? 'No credit cards yet'
    : urgent
      ? `Pay ${inr(urgent.amountTo30)} before ${shortDate(urgent.statementDate)}`
      : protectedCards.length > 0
        ? 'Your cards are protected for this statement'
        : lead
          ? `No urgent paydown. ${lead.account.product} closes ${daysLabel(lead.daysToStatement)}.`
          : 'No credit cards linked';
  const guardBody = newToCredit
    ? 'A first secured or low-limit card paid on time starts your credit file. The statement guard will track it here.'
    : urgent
      ? `${urgent.account.product} sits at ${Math.round(urgent.utilizationPct)}% with ${urgent.daysToStatement} days to its statement date. A quick paydown locks in 30% on the report.`
      : protectedCards.length > 0
        ? `${protectedCards.map((g) => g.account.product).join(' and ')} ${protectedCards.length > 1 ? 'are' : 'is'} now under 30% for the statement.`
        : lead
          ? `${lead.account.product} is at ${Math.round(lead.utilizationPct)}% and its statement closes ${daysLabel(lead.daysToStatement)}.`
          : 'Link a card to start tracking statement dates.';
  const guardBadge = newToCredit
    ? '—'
    : urgent
      ? `${urgent.daysToStatement}d left`
      : protectedCards.length > 0
        ? 'Protected'
        : lead
          ? `${lead.daysToStatement}d to go`
          : '—';

  const firstStep = cashPlan.steps[0];
  const paydownTitle = newToCredit
    ? 'Nothing to pay down yet'
    : firstStep
      ? firstStep.priority === 1
        ? 'Clear the overdue, then rescue the card'
        : 'Put the next ₹25,000 in the right order'
      : 'All cards are already under 30%';
  const paydownBody = newToCredit
    ? 'No balances to pay down. Once you have a card or loan, this plan will order every rupee for you.'
    : firstStep
      ? `First move: ${firstStep.title} (${inr(firstStep.amount)}). The model projects ${current.score} → ${cashPlan.score} under this budget.`
      : 'No overdue amount or high-utilisation card needs this cash. Keep it in your emergency buffer.';

  return (
    <div className="page overview">
      <header className="page-intro page-intro--overview">
        <div>
          <span className="eyebrow">YOUR CREDIT, CONVERTED TO RUPEES</span>
          <h1>
            {greeting(today)}, {persona.firstName}. <em>Make your score pay you back.</em>
          </h1>
        </div>
        <p className="page-intro-side">
          {persona.role} · {persona.city}
          <span>{persona.profileTag}</span>
        </p>
      </header>

      <section className="hero" aria-labelledby="hero-title">
        <div className="hero-copy">
          <span className="eyebrow eyebrow--lime">
            {newToCredit
              ? 'NEW TO CREDIT · YOUR SCORE STARTS AT 0'
              : gap > 0
                ? `${gap} POINTS TO YOUR NEXT CHEAPER LOAN`
                : 'YOUR TARGET OFFER IS UNLOCKED'}
          </span>
          <h2 id="hero-title">
            {newToCredit ? (
              <>
                You're new to credit. <em>Let's build your first score.</em>
              </>
            ) : gap > 0 ? (
              <>
                You're {gap} points from a <em>cheaper {persona.goal.shortLabel}.</em>
              </>
            ) : (
              <>
                Your {persona.goal.shortLabel} is ready to <em>cost less.</em>
              </>
            )}
          </h2>
          <p className="hero-lede">
            {newToCredit ? (
              <>
                You have no credit accounts yet, so there is no history to score and your file shows{' '}
                <strong>0</strong>. Start with one small credit card, keep its use under 30% and pay every bill on time.
                Six months of clean history can unlock{' '}
                <strong>{targetTier ? `${targetTier.label} at ${pct(targetTier.apr, 2)}` : 'a better first-loan rate'}</strong>{' '}
                once your score reaches {persona.targetScore}.
              </>
            ) : targetPlan ? (
              <>
                Put <strong>{inr(targetPlan.amount)}</strong> to work before your next statement date. The model puts you
                at <strong>{targetPlan.score}</strong>, unlocking{' '}
                <strong>
                  {targetGoal.offer?.label ?? 'a lower rate'} at {pct(targetRate, 2)}
                </strong>
                . That is <strong>{inr(targetGoal.lifetimeSavings)}</strong> less interest over {targetGoal.tenureMonths}{' '}
                months.
              </>
            ) : (
              <>
                You're <strong>{gap}</strong> points from {persona.targetScore}. Paying down cards alone does not reach it
                in this model — clear overdue amounts and bring cards under 30% first, then run the simulator again.
              </>
            )}
          </p>
          <div className="hero-actions">
            {newToCredit ? (
              <button className="btn btn--lime" onClick={() => onNavigate('ask')}>
                Ask Sure how to start
                <ArrowRight size={17} />
              </button>
            ) : (
              <>
                <button className="btn btn--lime" onClick={() => onNavigate('simulator')}>
                  Open What-if Studio
                  <ArrowRight size={17} />
                </button>
                <button className="btn btn--ghost-light" onClick={() => onNavigate('paydown')}>
                  See my paydown plan
                </button>
              </>
            )}
          </div>

          {!newToCredit && (
          <div className="hero-metrics">
            <div className="hero-metric">
              <span>Rate today</span>
              <strong>{pct(targetGoal.currentApr, 2)}</strong>
            </div>
            <span className="hero-metric-arrow" aria-hidden="true">
              <ArrowRight size={18} />
            </span>
            <div className="hero-metric hero-metric--accent">
              <span>{targetGoal.offer?.label ?? (targetTier ? `${targetTier.label} at ${persona.targetScore}` : 'Target rate')}</span>
              <strong>{pct(targetRate, 2)}</strong>
            </div>
            {targetGoal.offer && (
              <>
                <div className="hero-metric">
                  <span>EMI drops by</span>
                  <strong>
                    {inr(targetGoal.monthlySavings)}
                    <small>/mo</small>
                  </strong>
                </div>
                <div className="hero-metric">
                  <span>Interest saved</span>
                  <strong>{inrCompact(targetGoal.lifetimeSavings)}</strong>
                </div>
              </>
            )}
          </div>
          )}
        </div>

        <div className="hero-score-card">
          <div className="hero-score-top">
            <span className="mini-label">YOUR SCORE TODAY</span>
            <span className="live-pill">
              <i aria-hidden="true" />
              Demo data
            </span>
          </div>
          <ScoreRing
            score={current.score}
            target={persona.targetScore}
            size={206}
            variant="light"
            caption={newToCredit ? 'No credit history' : 'CIBIL snapshot'}
          />
          <div className="hero-score-legend">
            <span>
              <i className="legend-dot legend-dot--lime" aria-hidden="true" />
              Target {persona.targetScore}
            </span>
            <span>{newToCredit ? 'New to credit' : gap > 0 ? `${gap} points to go` : 'Target reached'}</span>
          </div>
        </div>
      </section>

      <section className="overview-actions" aria-label="Priority actions">
        <button type="button" className="action-card action-card--guard" onClick={() => onNavigate('guard')}>
          <div className="action-card-top">
            <span className="action-icon">
              <CalendarClock size={19} />
            </span>
            <span className={`pill ${urgent ? 'pill--danger' : protectedCards.length ? 'pill--good' : 'pill--neutral'}`}>
              {guardBadge}
            </span>
          </div>
          <span className="mini-label">STATEMENT GUARD</span>
          <h3>{guardTitle}</h3>
          <p>{guardBody}</p>
          <span className="text-link">
            {urgent ? 'Protect utilisation' : 'Open Statement Guard'}
            <ArrowUpRight size={16} />
          </span>
        </button>

        <button type="button" className="action-card" onClick={() => onNavigate('audit')}>
          <div className="action-card-top">
            <span className="action-icon">
              <FileSearch size={19} />
            </span>
            <span className={`pill ${issues.length ? 'pill--warn' : 'pill--neutral'}`}>
              {issues.length ? `${issues.length} ${issues.length === 1 ? 'error' : 'errors'}` : 'No report'}
            </span>
          </div>
          <span className="mini-label">REPORT AUDIT</span>
          <h3>
            {issues.length
              ? `Your bureau report has ${issues.length} fixable ${issues.length === 1 ? 'error' : 'errors'}`
              : newToCredit
                ? 'No bureau report yet'
                : 'No report errors found yet'}
          </h3>
          <p>
            {issues.length ? (
              <>
                {issues[0].title} is the biggest one. Together they put up to{' '}
                <strong>+{potentialPoints} indicative points</strong> in play.
              </>
            ) : newToCredit ? (
              'New-to-credit files have no bureau report. Once a lender starts reporting, upload the report here to check it.'
            ) : (
              'Upload a bureau report or paste its text to check for ghost loans, wrong late marks and duplicates.'
            )}
          </p>
          <span className="text-link">
            {issues.length ? 'Review & dispute' : 'Open Report Audit'}
            <ArrowUpRight size={16} />
          </span>
        </button>

        <button type="button" className="action-card" onClick={() => onNavigate('paydown')}>
          <div className="action-card-top">
            <span className="action-icon">
              <ListChecks size={19} />
            </span>
            <span className={`pill ${cashPlan.score - current.score > 0 ? 'pill--good' : 'pill--neutral'}`}>
              +{Math.max(0, cashPlan.score - current.score)} pts with ₹25k
            </span>
          </div>
          <span className="mini-label">PAYDOWN PLAN</span>
          <h3>{paydownTitle}</h3>
          <p>{paydownBody}</p>
          <span className="text-link">
            Build my paydown plan
            <ArrowUpRight size={16} />
          </span>
        </button>
      </section>

      <section className="card uw-card" aria-label="Underwriting readiness">
        <div className="card-head">
          <div>
            <span className="mini-label">UNDERWRITING READINESS</span>
            <h3>Two checks decide a loan: your score and your income.</h3>
          </div>
          <span className="pill pill--neutral">Not an approval</span>
        </div>

        <div className="uw-tracks">
          <div className="uw-track">
            <span className="uw-track-label">TRACK A · BUREAU HEALTH</span>
            <div className="uw-track-main">
              <strong>{current.score}</strong>
              <span>{scoreBand} band</span>
            </div>
            <p>Repayment history, card use, credit age and enquiries. Only this track builds your score.</p>
          </div>

          <div className="uw-track uw-track--underwriting">
            <span className="uw-track-label">TRACK B · UNDERWRITING HEALTH</span>
            <div className="uw-grid">
              <div className="uw-item">
                <span>Monthly income</span>
                <strong>{inr(income)}</strong>
              </div>
              <div className="uw-item">
                <span>FOIR (EMIs / income)</span>
                <strong className={foirPct !== null && foirPct > 50 ? 'uw-item--warn' : undefined}>
                  {foirPct !== null ? `${foirPct}%` : '—'}
                </strong>
                <small>
                  {foirPct === null
                    ? 'Income not on file'
                    : foirPct > 55
                      ? 'Above the 55% limit'
                      : foirPct > 50
                        ? 'Above the usual 50% cap'
                        : 'Inside the 40–55% cap'}
                </small>
              </div>
              <div className="uw-item">
                <span>Savings &amp; FD</span>
                <strong>{inr(persona.savingsInr ?? 0)}</strong>
                <small>EMI safety net; bureaus do not see it</small>
              </div>
              <div className="uw-item">
                <span>ITR</span>
                <strong>
                  {persona.itrFiled
                    ? `Filed · ${inrCompact(persona.declaredAnnualIncomeInr ?? 0)} declared`
                    : 'Not filed'}
                </strong>
                <small>{persona.itrFiled ? 'Proves income to lenders' : 'Lenders may ask for another income proof'}</small>
              </div>
              <div className="uw-item uw-item--wide">
                <span>GST</span>
                <strong>
                  {persona.gstRegistered
                    ? `Registered · ${inrCompact(persona.gstAnnualTurnoverInr ?? 0)} turnover`
                    : 'Not registered'}
                </strong>
                <small>
                  {persona.gstRegistered
                    ? 'Turnover and filings are checked through Account Aggregator'
                    : 'GST applies to business income only'}
                </small>
              </div>
            </div>
          </div>
        </div>

        <p className="fineprint">
          Income, savings, ITR and GST never change your bureau score. Lenders use them to decide approval, loan size and
          rate. Final approval belongs to the lender.
        </p>
      </section>

      <section className="overview-lower">
        <div className="card score-anatomy">
          <div className="card-head">
            <div>
              <span className="mini-label">SCORE ANATOMY</span>
              <h3>{newToCredit ? 'Your score starts at 0 until you build history' : `What is holding ${current.score} back`}</h3>
            </div>
            <span className="pill pill--neutral">Illustrative model</span>
          </div>
          <div className="factor-list">
            {current.factors.map((factor) => (
              <div className="factor-row" key={factor.key}>
                <div className="factor-top">
                  <span className="factor-name">
                    {factor.label}
                    <small>{Math.round(factor.weight * 100)}% weight</small>
                  </span>
                  <span className="factor-points">
                    {Math.round(factor.points)} <small>/ {Math.round(factor.maxPoints)} pts</small>
                  </span>
                </div>
                <div className="factor-bar" aria-hidden="true">
                  <span style={{ width: `${clamp(factor.subscore * 100, 2, 100)}%` }} />
                </div>
                <span className="factor-detail">{factor.detail}</span>
              </div>
            ))}
          </div>
          <p className="fineprint">
            Educational estimate, not an official CIBIL score. The rupee savings use the standard EMI formula.
            <button className="text-link text-link--inline" onClick={() => onNavigate('simulator')}>
              See how it moves <ArrowRight size={14} />
            </button>
          </p>
        </div>

        {newToCredit ? (
          <div className="card loan-watch">
            <div className="card-head">
              <div>
                <span className="mini-label">YOUR FIRST LOAN LADDER</span>
                <h3>
                  {persona.goal.label}
                  <small>New to credit</small>
                </h3>
              </div>
              <span className="loan-watch-icon">
                <TrendingUp size={20} />
              </span>
            </div>

            <div className="ladder-list">
              {[...persona.goal.tiers]
                .sort((a, b) => b.minScore - a.minScore)
                .map((tier) => (
                  <div
                    className={`ladder-row ${tier.minScore === persona.targetScore ? 'ladder-row--target' : ''}`}
                    key={tier.label}
                  >
                    <span className="ladder-score">{tier.minScore}+</span>
                    <span className="ladder-label">
                      {tier.label}
                      {tier.minScore === persona.targetScore ? ' · target' : ''}
                    </span>
                    <strong>{pct(tier.apr, 2)}</strong>
                  </div>
                ))}
            </div>

            <div className="loan-callout">
              <Sparkles size={17} aria-hidden="true" />
              <p>
                Your score is 0 because no lender has reported a credit account yet. One card paid on time for six
                months is the fastest way to start.
              </p>
            </div>
            <p className="fineprint">{persona.goal.feeNote}</p>
          </div>
        ) : (
        <div className="card loan-watch">
          <div className="card-head">
            <div>
              <span className="mini-label">LOAN WATCH</span>
              <h3>
                {persona.goal.label}
                <small>Ending {persona.accounts.find((a) => a.id === persona.goal.accountId)?.last4 ?? '••••'}</small>
              </h3>
            </div>
            <span className="loan-watch-icon">
              <TrendingUp size={20} />
            </span>
          </div>

          <div className="loan-figures">
            <div>
              <span>Outstanding</span>
              <strong>{inrCompact(targetGoal.principal)}</strong>
            </div>
            <div>
              <span>You pay</span>
              <strong>{pct(targetGoal.currentApr, 2)}</strong>
            </div>
            <div>
              <span>At {persona.targetScore}</span>
              <strong className="loan-figures-accent">{pct(targetRate, 2)}</strong>
            </div>
          </div>

          <div className="loan-callout">
            <Sparkles size={17} aria-hidden="true" />
            {targetGoal.offer ? (
              <p>
                At {persona.targetScore}, {targetGoal.offer.label} cuts the EMI by{' '}
                <strong>{inr(targetGoal.monthlySavings)}</strong> and saves{' '}
                <strong>{inr(targetGoal.lifetimeSavings)}</strong> over {targetGoal.tenureMonths} months.
              </p>
            ) : (
              <p>
                At {persona.targetScore},{' '}
                {targetTier ? `${targetTier.label} at ${pct(targetTier.apr, 2)}` : 'a cheaper rate'} comes into reach.
                Clear the overdue amounts and bring cards under 30% to close the gap.
              </p>
            )}
          </div>

          <button className="btn btn--ink btn--block" onClick={() => onNavigate('simulator')}>
            See the offer ladder
            <ArrowRight size={16} />
          </button>
          <p className="fineprint">{persona.goal.feeNote}</p>
        </div>
        )}
      </section>
    </div>
  );
}

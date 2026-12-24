import { useMemo } from 'react';
import {
  ArrowRight,
  ArrowUpRight,
  BadgeCheck,
  Search,
  Sparkles,
  TrendingDown,
  TrendingUp,
} from 'lucide-react';
import type { CSSProperties } from 'react';
import type { Persona } from '../types';
import {
  allocateToCards,
  cardUtilization,
  findPaydownForTarget,
  simulatePersona,
  type OfferEvaluation,
  type SimulatorInput,
} from '../lib/creditEngine';
import { clamp, inr, inrCompact, pct } from '../lib/format';
import { ScoreRing } from '../components/ScoreRing';

interface SimulatorProps {
  persona: Persona;
  input: SimulatorInput;
  onChange: (next: SimulatorInput) => void;
  onOpenOffer: (goal: OfferEvaluation) => void;
  onNavigateToPlan: () => void;
}

export function Simulator({ persona, input, onChange, onOpenOffer, onNavigateToPlan }: SimulatorProps) {
  const sim = useMemo(() => simulatePersona(persona, input), [persona, input]);
  const noInquiry = useMemo(
    () => simulatePersona(persona, { extraPaydown: input.extraPaydown, hardInquiry: false }),
    [persona, input.extraPaydown],
  );
  const targetCards = useMemo(() => findPaydownForTarget(persona), [persona]);

  const maxPaydown = Math.max(25000, Math.ceil(sim.current.totalCardBalance / 10000) * 10000);
  const extra = clamp(Math.round(input.extraPaydown), 0, sim.current.totalCardBalance);
  const sliderPct = maxPaydown > 0 ? (extra / maxPaydown) * 100 : 0;

  const paidCards = persona.accounts
    .filter((a) => a.type === 'credit_card' && a.status === 'open')
    .map((before) => {
      const after = sim.accountsAfter.find((a) => a.id === before.id);
      const paid = before.balance - (after?.balance ?? before.balance);
      return { before, after: after ?? before, paid };
    })
    .filter((row) => row.paid > 0)
    .sort((a, b) => cardUtilization(b.before) - cardUtilization(a.before));

  const inquiryCost = Math.max(0, noInquiry.projected.score - sim.projected.score);
  const delta = sim.scoreGain;
  const tierUpgraded =
    Boolean(sim.goal.offer) &&
    (!sim.beforeGoal.offer || (sim.goal.offer?.apr ?? 0) < sim.beforeGoal.offer.apr);
  const extraLifetime = Math.max(0, sim.goal.lifetimeSavings - sim.beforeGoal.lifetimeSavings);
  const targetGap = sim.targetGap;
  const targetProgress = clamp((sim.projected.score - sim.current.score) / Math.max(1, targetGap + (sim.projected.score - sim.current.score)), 0, 1);

  const setExtra = (value: number) => {
    onChange({ ...input, extraPaydown: clamp(Math.round(value), 0, sim.current.totalCardBalance) });
  };

  const quickChips: Array<{ label: string; value: number; accent?: boolean }> = [
    { label: 'No extra', value: 0 },
    { label: inr(25000), value: Math.min(25000, sim.current.totalCardBalance) },
  ];
  if (targetCards) {
    quickChips.push({
      label: `${inr(targetCards.amount)} → ${targetCards.score}`,
      value: targetCards.amount,
      accent: true,
    });
  }
  const dedupedChips = quickChips.filter(
    (chip, index, arr) => arr.findIndex((c) => c.value === chip.value) === index,
  );

  if (persona.accounts.length === 0) {
    return (
      <div className="page simulator">
        <header className="page-intro">
          <div>
            <span className="eyebrow">WHAT-IF STUDIO</span>
            <h1>
              Move a slider. See what it's <em>worth in rupees.</em>
            </h1>
          </div>
          <p className="page-intro-side">
            A higher score is only useful if it lowers a payment. Every point here is tied to a real offer on your{' '}
            {persona.goal.shortLabel}.
          </p>
        </header>
        <section className="card new-credit-card">
          <span className="mini-label">NEW TO CREDIT</span>
          <h3>Nothing to simulate yet</h3>
          <p>
            You have no active credit accounts, so there is no card balance to pay down and your score stays at 0. Start
            your file first, then come back here to test how a paydown moves your score.
          </p>
          <ol className="starter-steps">
            <li>
              <strong>Get one small card.</strong> A secured card or a low-limit card from your bank is a good start.
            </li>
            <li>
              <strong>Keep use under 30%.</strong> Spend only a small part of the limit each month.
            </li>
            <li>
              <strong>Pay on time, every time.</strong> Six months of on-time payments builds the history lenders check.
            </li>
          </ol>
        </section>
      </div>
    );
  }

  return (
    <div className="page simulator">
      <header className="page-intro">
        <div>
          <span className="eyebrow">WHAT-IF STUDIO</span>
          <h1>
            Move a slider. See what it's <em>worth in rupees.</em>
          </h1>
        </div>
        <p className="page-intro-side">
          A higher score is only useful if it lowers a payment. Every point here is tied to a real offer on your{' '}
          {persona.goal.shortLabel}.
        </p>
      </header>

      <div className="sim-grid">
        <section className="card sim-controls" aria-label="What-if controls">
          <div className="sim-controls-head">
            <div>
              <span className="mini-label">YOUR MOVE</span>
              <h3>Extra card paydown</h3>
            </div>
            <div className="sim-amount">
              <span className="sim-amount-value">{inr(extra)}</span>
              <span>one-time, before statement</span>
            </div>
          </div>

          <div className="range-wrap">
            <input
              className="range"
              type="range"
              min={0}
              max={sim.current.totalCardBalance}
              step={1000}
              value={extra}
              onChange={(event) => setExtra(Number(event.target.value))}
              style={{ '--range-pct': `${sliderPct}%` } as CSSProperties}
              aria-label="Extra card paydown"
              aria-valuetext={`${inr(extra)} extra toward cards`}
            />
            <div className="range-ticks" aria-hidden="true">
              <span>₹0</span>
              <span>{inrCompact(Math.round(maxPaydown / 2))}</span>
              <span>{inrCompact(maxPaydown)}</span>
            </div>
          </div>

          <div className="chip-row" aria-label="Paydown shortcuts">
            {dedupedChips.map((chip) => (
              <button
                key={chip.label}
                type="button"
                className={`chip ${extra === chip.value ? 'chip--active' : ''} ${chip.accent ? 'chip--accent' : ''}`}
                onClick={() => setExtra(chip.value)}
              >
                {chip.accent && <Sparkles size={13} aria-hidden="true" />}
                {chip.label}
              </button>
            ))}
          </div>

          <div className="alloc-preview">
            <div className="alloc-preview-head">
              <span className="mini-label">WHERE IT GOES</span>
              <span>Highest utilisation first</span>
            </div>
            {extra === 0 ? (
              <div className="alloc-empty">
                <span className="alloc-empty-dot" aria-hidden="true" />
                No card payment yet. Move the slider to see the score and offer respond.
              </div>
            ) : (
              <div className="alloc-rows">
                {paidCards.map(({ before, after, paid }) => (
                  <div className="alloc-row" key={before.id}>
                    <span className="alloc-row-name">
                      <strong>{before.lender}</strong> {before.product}
                      <small>XXXX{before.last4}</small>
                    </span>
                    <span className="alloc-row-util">
                      {Math.round(cardUtilization(before))}% <ArrowRight size={12} />{' '}
                      <strong>{Math.round(cardUtilization(after))}%</strong>
                    </span>
                    <span className="alloc-row-amount">{inr(paid)}</span>
                  </div>
                ))}
                {extra > sim.current.totalCardBalance && (
                  <div className="alloc-row alloc-row--buffer">
                    <span>Above your card balance</span>
                    <span>{inr(extra - sim.current.totalCardBalance)}</span>
                  </div>
                )}
              </div>
            )}
          </div>

          <div className="sim-divider" />

          <div className={`toggle-row ${input.hardInquiry ? 'toggle-row--on' : ''}`}>
            <span className="toggle-icon" aria-hidden="true">
              <Search size={18} />
            </span>
            <div className="toggle-copy">
              <span className="mini-label">STRESS TEST</span>
              <strong>Apply for a new loan today</strong>
              <p>
                Adds one hard enquiry. Tests what a new application does to your score and your refinance offer.
              </p>
              {input.hardInquiry && (
                <span className="toggle-live">
                  <TrendingDown size={13} aria-hidden="true" />
                  Costs {inquiryCost} points on your file
                </span>
              )}
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={input.hardInquiry}
              aria-label="Simulate a new loan application"
              className={`switch ${input.hardInquiry ? 'switch--on' : ''}`}
              onClick={() => onChange({ ...input, hardInquiry: !input.hardInquiry })}
            >
              <span />
            </button>
          </div>
        </section>

        <section className="sim-result sim-result--dark" aria-label="Projected score">
          <div className="sim-result-top">
            <span className="mini-label mini-label--onDark">PROJECTED SCORE</span>
            <span className={`delta-pill ${delta >= 0 ? 'delta-pill--good' : 'delta-pill--bad'}`}>
              {delta >= 0 ? <TrendingUp size={14} aria-hidden="true" /> : <TrendingDown size={14} aria-hidden="true" />}
              {delta >= 0 ? '+' : '−'}
              {Math.abs(delta)} pts
            </span>
          </div>

          <ScoreRing
            score={sim.projected.score}
            target={persona.targetScore}
            size={184}
            variant="dark"
            caption="Projected"
          />

          <div className="sim-result-status">
            {sim.targetReached ? (
              <span className="unlock-pill">
                <Sparkles size={14} aria-hidden="true" />
                {sim.goal.offer?.label ?? 'Target'} unlocked at {pct(sim.goal.offerApr, 2)}
              </span>
            ) : tierUpgraded ? (
              <span className="unlock-pill">
                <ArrowUpRight size={14} aria-hidden="true" />
                New tier: {sim.goal.offer?.label} at {pct(sim.goal.offerApr, 2)}
              </span>
            ) : (
              <span className="sim-gap-copy">
                {delta === 0
                  ? `${targetGap} points from your ${persona.targetScore} target`
                  : `${targetGap} po${targetGap === 1 ? 'int' : 'ints'} left to ${persona.targetScore}`}
              </span>
            )}
          </div>

          <div className="sim-progress" aria-hidden="true">
            <span style={{ width: `${sim.targetReached ? 100 : targetProgress * 100}%` }} />
          </div>
          <div className="sim-progress-labels">
            <span>Today {sim.current.score}</span>
            <span>Target {persona.targetScore}</span>
          </div>

          <div className="sim-result-metrics">
            <div>
              <span>Monthly EMI</span>
              <strong>{inr(sim.goal.offerEmi)}</strong>
            </div>
            <div>
              <span>Saving vs now</span>
              <strong>{inr(sim.goal.monthlySavings)}<small>/mo</small></strong>
            </div>
            <div>
              <span>Score move</span>
              <strong>{sim.current.score} → {sim.projected.score}</strong>
            </div>
          </div>
        </section>
      </div>

      <div className="sim-lower">
        <section className="card sim-savings" aria-label="Refinance savings">
          <div className="card-head">
            <div>
              <span className="mini-label">WHAT THIS UNLOCKS</span>
              <h3>
                {sim.goal.offer ? (
                  <>
                    {sim.goal.offer.label} <small>on your {persona.goal.shortLabel}</small>
                  </>
                ) : (
                  <>
                    No refinance tier yet <small>on your {persona.goal.shortLabel}</small>
                  </>
                )}
              </h3>
            </div>
            {tierUpgraded && (
              <span className="pill pill--good">
                <BadgeCheck size={13} aria-hidden="true" />
                Tier upgrade
              </span>
            )}
          </div>

          <div className="sim-rate-row">
            {sim.goal.offer ? (
              <>
                <div className="sim-rate-big">
                  {pct(sim.goal.offerApr, 2)}
                  <small>p.a.</small>
                </div>
                <div className="sim-rate-copy">
                  <strong>
                    {pct(sim.goal.currentApr, 2)} <ArrowRight size={14} aria-hidden="true" />{' '}
                    {pct(sim.goal.offerApr, 2)}
                  </strong>
                  <span>
                    {sim.goal.tenureMonths} months left · EMI {inr(sim.goal.offerEmi)}
                  </span>
                </div>
              </>
            ) : (
              <div className="sim-rate-copy">
                <strong>Keep your current {pct(sim.goal.currentApr, 2)}</strong>
                <span>{targetGap} more points unlock your first tier.</span>
              </div>
            )}
          </div>

          <div className="savings-big">
            <span className="mini-label">LIFETIME INTEREST SAVED</span>
            <strong>{inr(sim.goal.lifetimeSavings)}</strong>
            <small>
              over {sim.goal.tenureMonths} months, compared with staying at {pct(sim.goal.currentApr, 2)}
            </small>
          </div>

          <div className="offer-compare">
            <div className="offer-compare-row offer-compare-row--head">
              <span>Scenario</span>
              <span>Offer</span>
              <span>Rate</span>
              <span>Monthly EMI</span>
              <span>Interest saved</span>
            </div>
            <div className="offer-compare-row">
              <span>Score today ({sim.current.score})</span>
              <span>{sim.beforeGoal.offer?.label ?? 'No tier'}</span>
              <span>{pct(sim.beforeGoal.offerApr, 2)}</span>
              <span>{inr(sim.beforeGoal.offerEmi)}</span>
              <span>{inr(sim.beforeGoal.lifetimeSavings)}</span>
            </div>
            <div className="offer-compare-row offer-compare-row--active">
              <span>With this move ({sim.projected.score})</span>
              <span>{sim.goal.offer?.label ?? 'No tier'}</span>
              <span>{pct(sim.goal.offerApr, 2)}</span>
              <span>{inr(sim.goal.offerEmi)}</span>
              <span>{inr(sim.goal.lifetimeSavings)}</span>
            </div>
          </div>

          {extraLifetime > 0 && (
            <p className="offer-extra">
              <Sparkles size={15} aria-hidden="true" />
              This move adds <strong>{inr(extraLifetime)}</strong> of lifetime saving on top of your current offer.
            </p>
          )}

          <div className="sim-cta-row">
            <button
              type="button"
              className="btn btn--lime"
              disabled={!sim.goal.offer || sim.goal.lifetimeSavings <= 0 || !tierUpgraded}
              onClick={() => onOpenOffer(sim.goal)}
            >
              {sim.goal.offer
                ? tierUpgraded
                  ? `Request ${pct(sim.goal.offerApr, 2)} offer`
                  : 'Current offer already applied'
                : 'Keep improving to unlock'}
              <ArrowRight size={16} />
            </button>
            <button type="button" className="btn btn--ghost" onClick={onNavigateToPlan}>
              Turn this into a paydown plan
            </button>
          </div>
          <p className="fineprint">
            {persona.goal.feeNote} Savings use a reducing-balance EMI over the remaining tenure and exclude fees.
          </p>
        </section>

        <section className="card sim-factors" aria-label="Score factors that moved">
          <div className="card-head">
            <div>
              <span className="mini-label">YOUR SCORE, EXPLAINED</span>
              <h3>What moved, and why</h3>
            </div>
            <span className="pill pill--neutral">Deterministic</span>
          </div>

          <div className="factor-list factor-list--compact">
            {sim.projected.factors.map((factor, index) => {
              const before = sim.current.factors[index];
              const move = factor.points - before.points;
              return (
                <div className="factor-row" key={factor.key}>
                  <div className="factor-top">
                    <span className="factor-name">
                      {factor.label}
                      <small>{Math.round(factor.weight * 100)}% weight</small>
                    </span>
                    <span className="factor-points">
                      {Math.round(factor.points)} <small>/ {Math.round(factor.maxPoints)} pts</small>
                      {Math.abs(move) >= 0.5 && (
                        <em className={move > 0 ? 'move move--up' : 'move move--down'}>
                          {move > 0 ? '+' : '−'}
                          {Math.abs(Math.round(move))}
                        </em>
                      )}
                    </span>
                  </div>
                  <div className="factor-bar" aria-hidden="true">
                    <span
                      className={move < -0.5 ? 'factor-bar-down' : ''}
                      style={{ width: `${clamp(factor.subscore * 100, 2, 100)}%` }}
                    />
                  </div>
                  <span className="factor-detail">{factor.detail}</span>
                </div>
              );
            })}
          </div>

          <div className="sim-factors-note">
            <strong>Read this first:</strong> utilisation carries 30% of the model. Both your overall ratio and your
            highest single card matter, so one maxed card can hold you back even when the other cards are quiet.
          </div>
        </section>
      </div>
    </div>
  );
}

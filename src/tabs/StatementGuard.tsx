import type { CSSProperties } from 'react';
import {
  ArrowRight,
  CalendarClock,
  CheckCircle2,
  CreditCard,
  Info,
  Landmark,
  RotateCcw,
  ShieldCheck,
  Smartphone,
  Zap,
} from 'lucide-react';
import type { Persona } from '../types';
import { evaluateCardGuard } from '../lib/guardEngine';
import { clamp, daysLabel, inr, inrCompact, longDate, shortDate } from '../lib/format';

interface StatementGuardProps {
  persona: Persona;
  today: Date;
  guardPaid: Record<string, number>;
  onPay: (cardId: string, amount: number) => void;
  onReset: (cardId: string) => void;
}

export function StatementGuard({ persona, today, guardPaid, onPay, onReset }: StatementGuardProps) {
  const guards = evaluateCardGuard(persona, today, guardPaid);
  const urgent = guards.filter((g) => g.isUrgent);
  const protectedCards = guards.filter((g) => g.isProtected);
  const toProtect = urgent.reduce((sum, g) => sum + g.amountTo30, 0);
  const nextStatement = guards[0]?.statementDate;

  return (
    <div className="page guard">
      <header className="page-intro">
        <div>
          <span className="eyebrow">PRE-STATEMENT UTILISATION GUARD</span>
          <h1>
            Pay before the <em>statement date,</em> not just the due date.
          </h1>
        </div>
        <p className="page-intro-side">
          Your card can look maxed on the bureau report even after you pay in full. The balance on your statement date
          is the one that usually gets reported.
        </p>
      </header>

      <section className="guard-summary card">
        <div className="guard-summary-main">
          <span className="guard-summary-icon">
            <CalendarClock size={22} />
          </span>
          <div>
            <span className="mini-label">TODAY · {longDate(today).toUpperCase()}</span>
            <h3>
              {urgent.length > 0
                ? `${urgent.length} ${urgent.length === 1 ? 'card needs' : 'cards need'} attention this week`
                : protectedCards.length > 0
                  ? 'Every urgent card is protected for this statement'
                  : 'No urgent statement-date paydown'}
            </h3>
            <p>
              {urgent.length > 0
                ? `${inr(toProtect)} across ${urgent.length === 1 ? 'one card' : `${urgent.length} cards`} brings the reported balance to 30% utilisation.`
                : protectedCards.length > 0
                  ? `${protectedCards.map((g) => g.account.product).join(', ')} ${protectedCards.length === 1 ? 'is' : 'are'} set to report at or below 30%.`
                  : nextStatement
                    ? `Next statement: ${shortDate(nextStatement)}. Keep every card under 30% as that date gets close.`
                    : 'Link a credit card to start tracking.'}
            </p>
          </div>
        </div>
        <div className="guard-summary-stats">
          <div>
            <span>Urgent</span>
            <strong>{urgent.length}</strong>
          </div>
          <div>
            <span>Protected</span>
            <strong>{protectedCards.length}</strong>
          </div>
          <div>
            <span>Cards tracked</span>
            <strong>{guards.length}</strong>
          </div>
        </div>
      </section>

      <div className="guard-principle">
        <Info size={17} aria-hidden="true" />
        <p>
          <strong>The statement-date trap:</strong> a card at 78% on its statement date is reported at 78%, even if you
          clear it in full before the due date 18 days later. Pay 2–3 days before the statement is generated so the
          payment settles in time.
        </p>
      </div>

      <div className="guard-grid">
        {guards.map((g) => {
          const util = Math.round(g.utilizationPct);
          const fillPct = clamp(g.utilizationPct, 0, 100);
          const bufferAdd = Math.max(0, g.bufferTotal - g.paidThisCycle);
          const balance = g.account.balance;
          const daysText = daysLabel(g.daysToStatement);
          const toneClass =
            g.isProtected || util <= 30 ? 'guard-card--safe' : g.isUrgent ? 'guard-card--urgent' : 'guard-card--watch';

          return (
            <article className={`card guard-card ${toneClass}`} key={g.account.id}>
              <div className="guard-head">
                <div className="guard-account">
                  <span className="guard-card-icon">
                    <CreditCard size={19} />
                  </span>
                  <div>
                    <strong>{g.account.lender}</strong>
                    <span>
                      {g.account.product} · XXXX{g.account.last4}
                    </span>
                  </div>
                </div>
                <span
                  className={`pill ${
                    util > 70 ? 'pill--danger' : util > 30 ? 'pill--warn' : 'pill--good'
                  }`}
                >
                  {util}% used
                </span>
              </div>

              <div className="guard-timeline" aria-label={`Statement timeline: today ${shortDate(today)}, statement ${shortDate(g.statementDate)}, due ${shortDate(g.dueDate)}`}>
                <div className="timeline-node">
                  <span className="timeline-dot timeline-dot--today" aria-hidden="true" />
                  <span className="mini-label">TODAY</span>
                  <strong>{shortDate(today)}</strong>
                </div>
                <div className="timeline-track" aria-hidden="true">
                  <span />
                  <small>{daysText}</small>
                </div>
                <div className="timeline-node timeline-node--statement">
                  <span className="timeline-dot" aria-hidden="true" />
                  <span className="mini-label">STATEMENT</span>
                  <strong>{shortDate(g.statementDate)}</strong>
                </div>
                <div className="timeline-track timeline-track--soft" aria-hidden="true">
                  <span />
                  <small>18 days</small>
                </div>
                <div className="timeline-node timeline-node--due">
                  <span className="timeline-dot" aria-hidden="true" />
                  <span className="mini-label">DUE DATE</span>
                  <strong>{shortDate(g.dueDate)}</strong>
                </div>
              </div>

              <div className="util-block">
                <div className="util-top">
                  <span>
                    Limit {inrCompact(g.account.sanctioned)} · Balance{' '}
                    {g.paidThisCycle > 0 ? (
                      <>
                        <s>{inr(balance)}</s> <strong>{inr(g.effectiveBalance)}</strong>
                      </>
                    ) : (
                      <strong>{inr(balance)}</strong>
                    )}
                  </span>
                  <span>{inr(g.effectiveBalance)} used</span>
                </div>
                <div
                  className="util-bar"
                  role="img"
                  aria-label={`${util}% of the limit used. Target is 30%.`}
                >
                  <span className="util-fill" style={{ width: `${fillPct}%` }} />
                  <span className="util-marker" style={{ left: '30%' } as CSSProperties}>
                    <i>30% target</i>
                  </span>
                </div>
              </div>

              {g.isProtected ? (
                <div className="guard-success">
                  <div className="guard-message">
                    <span className="guard-message-icon">
                      <CheckCircle2 size={19} />
                    </span>
                    <div>
                      <strong>Protected for this statement</strong>
                      <p>
                        A simulated {inr(g.paidThisCycle)} paydown brings this card to {util}% (
                        {inr(g.effectiveBalance)}) on {shortDate(g.statementDate)}.
                      </p>
                    </div>
                  </div>
                  <button type="button" className="text-link text-link--quiet" onClick={() => onReset(g.account.id)}>
                    <RotateCcw size={13} aria-hidden="true" />
                    Undo
                  </button>
                </div>
              ) : util <= 30 ? (
                <div className="guard-message guard-message--clear">
                  <span className="guard-message-icon">
                    <CheckCircle2 size={19} />
                  </span>
                  <div>
                    <strong>No action needed</strong>
                    <p>
                      {util}% is already under the 30% target. Its statement closes {daysText}.
                    </p>
                  </div>
                </div>
              ) : (
                <div className={`nudge ${g.isUrgent ? 'nudge--urgent' : ''}`}>
                  <div className="nudge-copy">
                    <span className="nudge-kicker">
                      {g.isUrgent ? (
                        <>
                          <Zap size={13} aria-hidden="true" /> PAY BEFORE THE STATEMENT CLOSES
                        </>
                      ) : (
                        'PLANNED PAYDOWN'
                      )}
                    </span>
                    <strong>
                      Pay {inr(g.amountTo30)} before {shortDate(g.statementDate)}
                    </strong>
                    <p>
                      This locks in 30% utilisation on your bureau report, down from {util}%. Add{' '}
                      {inr(Math.max(0, bufferAdd - g.amountTo30))} more for a 25% buffer.
                    </p>
                  </div>
                  <div className="nudge-actions">
                    <button
                      type="button"
                      className="btn btn--ink btn--sm"
                      onClick={() => onPay(g.account.id, g.amountTo30)}
                    >
                      Simulate {inr(g.amountTo30)} paydown
                      <ArrowRight size={14} />
                    </button>
                    {bufferAdd > 0 && (
                      <button
                        type="button"
                        className="btn btn--ghost btn--sm"
                        onClick={() => onPay(g.account.id, bufferAdd)}
                      >
                        Buffer to 25% ({inr(bufferAdd)})
                      </button>
                    )}
                    <span className="nudge-demo-note">Simulated locally. No money moves.</span>
                  </div>
                </div>
              )}
            </article>
          );
        })}

        {guards.length === 0 && (
          <div className="card guard-empty">
            <span className="guard-empty-icon">
              <ShieldCheck size={26} />
            </span>
            <h3>No credit cards linked</h3>
            <p>Link a card through the Account Aggregator to start tracking its statement date and utilisation.</p>
          </div>
        )}
      </div>

      <section className="card guard-foot">
        <div className="guard-foot-head">
          <span className="mini-label">HOW THIS WORKS IN PRODUCTION</span>
          <h3>From consent to a one-tap UPI paydown</h3>
        </div>
        <div className="guard-foot-grid">
          <div className="guard-foot-item">
            <span className="guard-foot-icon">
              <Landmark size={19} />
            </span>
            <strong>1 · Read the balance</strong>
            <p>Account Aggregator or consented SMS parsing gives card spends and the current outstanding.</p>
          </div>
          <div className="guard-foot-item">
            <span className="guard-foot-icon">
              <CalendarClock size={19} />
            </span>
            <strong>2 · Watch the statement date</strong>
            <p>Each issuer&apos;s statement date is tracked separately. No single &ldquo;15th of the month&rdquo; rule.</p>
          </div>
          <div className="guard-foot-item">
            <span className="guard-foot-icon">
              <Smartphone size={19} />
            </span>
            <strong>3 · Nudge before it closes</strong>
            <p>Three to five days out, a UPI intent lets the user pay the exact amount with one tap.</p>
          </div>
        </div>
        <p className="fineprint guard-foot-note">
          Demo profile: {persona.firstName}&apos;s cards are sample accounts. Statement dates are generated from today so
          the countdown always works. {persona.guardNote}
        </p>
      </section>
    </div>
  );
}

import { useEffect, useState } from 'react';
import { ArrowRight, BadgeCheck, Check, Landmark, X } from 'lucide-react';
import type { OfferEvaluation } from '../lib/creditEngine';
import type { Persona } from '../types';
import { inr, inrCompact, pct } from '../lib/format';
import { LogoMark } from './Logo';

interface OfferModalProps {
  persona: Persona;
  goal: OfferEvaluation;
  onClose: () => void;
}

export function OfferModal({ persona, goal, onClose }: OfferModalProps) {
  const [requested, setRequested] = useState(false);
  const [reference] = useState(
    () => `SURE-${Math.random().toString(36).slice(2, 6).toUpperCase()}${Math.floor(10 + Math.random() * 89)}`,
  );

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKey);
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = previous;
    };
  }, [onClose]);

  if (!goal.offer) return null;
  const account = persona.accounts.find((a) => a.id === persona.goal.accountId);

  return (
    <div className="modal-overlay" onMouseDown={onClose}>
      <div
        className="offer-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="offer-title"
        onMouseDown={(event) => event.stopPropagation()}
      >
        <div className="offer-modal-head">
          <div className="offer-modal-brand">
            <LogoMark size={34} />
            <span>Sure refinance desk</span>
          </div>
          <button className="icon-btn icon-btn--onDark" onClick={onClose} aria-label="Close offer">
            <X size={18} />
          </button>
        </div>

        {!requested ? (
          <>
            <div className="offer-modal-body">
              <span className="eyebrow eyebrow--lime">{goal.offer.label} · unlocked</span>
              <h2 id="offer-title">
                Your {persona.goal.shortLabel}, <em>{pct(goal.offerApr, 2)} p.a.</em>
              </h2>
              <p className="offer-modal-sub">
                {account ? `${account.lender} ${account.product} ending ${account.last4}` : persona.goal.label} ·{' '}
                {goal.tenureMonths} months left
              </p>

              <div className="offer-rate-flow">
                <div className="offer-rate-side">
                  <span className="mini-label">You pay now</span>
                  <strong>{pct(goal.currentApr, 2)}</strong>
                  <span>{inr(goal.currentEmi)}/month</span>
                </div>
                <div className="offer-rate-arrow" aria-hidden="true">
                  <ArrowRight size={20} />
                </div>
                <div className="offer-rate-side offer-rate-side--new">
                  <span className="mini-label">Sure offer</span>
                  <strong>{pct(goal.offerApr, 2)}</strong>
                  <span>{inr(goal.offerEmi)}/month</span>
                </div>
              </div>

              <div className="offer-saving">
                <div>
                  <span className="mini-label">Lifetime interest saved</span>
                  <strong>{inr(goal.lifetimeSavings)}</strong>
                </div>
                <div>
                  <span className="mini-label">Monthly saving</span>
                  <strong>{inr(goal.monthlySavings)}</strong>
                </div>
              </div>

              <div className="offer-fineprint">
                <Landmark size={15} aria-hidden="true" />
                <p>
                  {persona.goal.feeNote} Balance transfer fee and lender charges, if any, are not included in the saving above.
                </p>
              </div>
            </div>

            <div className="offer-modal-foot">
              <button className="btn btn--lime btn--block" onClick={() => setRequested(true)}>
                Request a callback for this offer
                <ArrowRight size={17} />
              </button>
              <p className="demo-note">Prototype: this records the request only in this browser. Nothing is sent.</p>
            </div>
          </>
        ) : (
          <div className="offer-success" role="status">
            <div className="success-orbit">
              <Check size={34} />
            </div>
            <span className="eyebrow eyebrow--lime">Demo request recorded</span>
            <h2 id="offer-title">
              You're in the queue, <em>{persona.firstName}.</em>
            </h2>
            <p>
              Reference <strong>{reference}</strong>. In production, a Sure specialist would call to verify income and
              documents, then start the balance transfer with your consent.
            </p>
            <div className="success-summary">
              <div>
                <span>Rate locked for this demo</span>
                <strong>{pct(goal.offerApr, 2)} p.a.</strong>
              </div>
              <div>
                <span>Lifetime interest saved</span>
                <strong>{inrCompact(goal.lifetimeSavings)}</strong>
              </div>
            </div>
            <button className="btn btn--lime btn--block" onClick={onClose}>
              <BadgeCheck size={17} />
              Back to my plan
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

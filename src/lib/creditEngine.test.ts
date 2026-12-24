import { describe, expect, it } from 'vitest';
import { PERSONAS } from '../data/personas';
import {
  allocatePaydownPlan,
  buildPaydownSteps,
  calculateScore,
  emi,
  findPaydownForTarget,
  findPlanForTarget,
  simulatePersona,
  totalInterest,
} from './creditEngine';
import { evaluateCardGuard } from './guardEngine';
import { buildDisputeLetter, detectAnomalies, parseReport } from './reportAudit';

describe('credit engine', () => {
  it('uses a standard reducing-balance EMI', () => {
    // ₹10L at 9% for 120 months is about ₹12,668 per month.
    const payment = emi(1_000_000, 9, 120);
    expect(payment).toBeGreaterThan(12_600);
    expect(payment).toBeLessThan(12_700);
    expect(totalInterest(1_000_000, 9, 120)).toBeGreaterThan(500_000);
  });

  it('rewards a card paydown and lowers the offer rate at the target', () => {
    const arjun = PERSONAS[0];
    const before = simulatePersona(arjun, { extraPaydown: 0, hardInquiry: false });
    const after = simulatePersona(arjun, { extraPaydown: 25000, hardInquiry: false });
    const target = simulatePersona(arjun, { extraPaydown: 35000, hardInquiry: false });

    console.log('Arjun scores', before.current.score, after.projected.score, target.projected.score);
    console.log('Arjun offers', before.goal.offerApr, after.goal.offerApr, target.goal.offerApr);
    console.log('Arjun target savings', target.goal.lifetimeSavings, target.goal.monthlySavings);
    console.log('Riya', calculateScore(PERSONAS[1].accounts, PERSONAS[1].inquiries).score);
    console.log('Vikram', calculateScore(PERSONAS[2].accounts, PERSONAS[2].inquiries).score);
    console.log('Targets', PERSONAS.map((p) => ({ id: p.id, cards: findPaydownForTarget(p), plan: findPlanForTarget(p) })));
    console.log('Plans', PERSONAS.map((p) => ({
      id: p.id,
      steps: buildPaydownSteps(p.accounts, allocatePaydownPlan(p.accounts, 25000).accounts, 25000),
    })));

    expect(after.projected.score).toBeGreaterThan(before.current.score);
    expect(target.targetReached).toBe(true);
    expect(target.goal.offerApr).toBeLessThan(after.goal.offerApr);
    expect(target.goal.lifetimeSavings).toBeGreaterThan(0);

    const withInquiry = simulatePersona(arjun, { extraPaydown: 25000, hardInquiry: true });
    expect(withInquiry.projected.score).toBeLessThan(after.projected.score);
  });

  it('never recommends more than the cash available', () => {
    const riya = PERSONAS[1];
    const allocation = allocatePaydownPlan(riya.accounts, 15000);
    expect(allocation.allocated + allocation.unallocated).toBe(15000);
    expect(allocation.allocated).toBeLessThanOrEqual(15000);
    // Riya's first rupee must clear the 12 DPD overdue amount.
    const steps = buildPaydownSteps(riya.accounts, allocation.accounts, 15000);
    console.log('Riya 15k steps', steps);
    expect(steps[0].priority).toBe(1);
    expect(steps[0].accountId).toBe('idfc-pl');
    expect(steps[0].amount).toBe(7750);
  });

  it('clears the overdue amount and cures the DPD flag', () => {
    const riya = PERSONAS[1];
    const allocation = allocatePaydownPlan(riya.accounts, 25000);
    const loan = allocation.accounts.find((a) => a.id === 'idfc-pl')!;
    const card = allocation.accounts.find((a) => a.id === 'axis-card')!;
    expect(loan.overdue).toBe(0);
    expect(loan.dpd).toBe(0);
    expect(card.balance).toBeLessThan(46800);
    expect(calculateScore(allocation.accounts, riya.inquiries).score).toBeGreaterThan(700);
  });

  it('shows score 0 for a new-to-credit file with no accounts', () => {
    const empty = calculateScore([], 0);
    expect(empty.score).toBe(0);
    expect(empty.factors.every((f) => f.points === 0 && f.subscore === 0)).toBe(true);
    expect(empty.factors.reduce((sum, f) => sum + f.maxPoints, 0)).toBe(600);
    expect(findPlanForTarget({ ...PERSONAS[0], accounts: [], inquiries: 0 })).toBeNull();
    const newToCredit = { ...PERSONAS[0], accounts: [], inquiries: 0 };
    const sim = simulatePersona(newToCredit, { extraPaydown: 0, hardInquiry: false });
    expect(sim.current.score).toBe(0);
    expect(sim.targetReached).toBe(false);
    expect(sim.goal.offer).toBeNull();
  });
});

describe('statement guard', () => {
  it('flags the card that closes within five days and computes the exact paydown', () => {
    const arjun = PERSONAS[0];
    const today = new Date(2026, 11, 23, 12, 0, 0);
    const guards = evaluateCardGuard(arjun, today, {});
    const urgent = guards.filter((g) => g.isUrgent);
    expect(urgent).toHaveLength(1);
    expect(urgent[0].account.id).toBe('icici-card');
    expect(urgent[0].amountTo30).toBe(11000);
    expect(urgent[0].amountTo25).toBe(18500);

    const afterPay = evaluateCardGuard(arjun, today, { 'icici-card': 11000 });
    const paidCard = afterPay.find((g) => g.account.id === 'icici-card')!;
    expect(paidCard.utilizationPct).toBeCloseTo(30, 5);
    expect(paidCard.isUrgent).toBe(false);
    expect(paidCard.isProtected).toBe(true);
  });
});

describe('report audit', () => {
  it('parses every trade line and finds the planted issues', () => {
    PERSONAS.forEach((persona) => {
      const report = parseReport(persona.reportText);
      expect(report.accounts.length).toBeGreaterThanOrEqual(5);
      const issues = detectAnomalies(report);
      console.log(persona.id, 'report score', report.score, 'issues', issues.map((i) => `${i.category}:${i.points}`));
      expect(issues.length).toBeGreaterThanOrEqual(2);
      expect(issues.some((i) => i.category === 'ghost_loan' || i.category === 'duplicate')).toBe(true);
    });

    const arjunIssues = detectAnomalies(parseReport(PERSONAS[0].reportText));
    expect(arjunIssues.map((i) => i.category).sort()).toEqual(['duplicate', 'ghost_loan', 'late_mark']);
    expect(arjunIssues.reduce((sum, i) => sum + i.points, 0)).toBe(34);
  });

  it('builds a complete dispute letter with the selected issue', () => {
    const arjun = PERSONAS[0];
    const report = parseReport(arjun.reportText);
    const issues = detectAnomalies(report);
    const ghost = issues.find((i) => i.category === 'ghost_loan')!;
    const letter = buildDisputeLetter(report, issues, [ghost.id]);
    expect(letter).toContain('ARJUN MEHTA');
    expect(letter).toContain('Closed loan is still reported as active');
    expect(letter).toContain('Credit Information Companies (Regulation) Act, 2005');
    expect(letter).not.toContain('Late payment mark does not match');
  });
});

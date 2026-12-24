import type { Account, Persona } from '../types';
import { addDays } from './format';
import { cardUtilization } from './creditEngine';

export interface CardGuard {
  account: Account;
  statementDate: Date;
  dueDate: Date;
  daysToStatement: number;
  /** Balance after any simulated paydown for this cycle. */
  effectiveBalance: number;
  paidThisCycle: number;
  utilizationPct: number;
  /** Extra payment needed from the current balance to reach 30%. */
  amountTo30: number;
  /** Extra payment needed from the current balance to reach 25%. */
  amountTo25: number;
  /** The extra payment to reach 25%, including money already simulated. */
  bufferTotal: number;
  isUrgent: boolean;
  isProtected: boolean;
  tone: 'danger' | 'watch' | 'safe';
}

const amountToTarget = (balance: number, limit: number, targetPct: number): number =>
  Math.max(0, Math.ceil(balance - limit * (targetPct / 100)));

/**
 * Evaluate statement-date risk for every open credit card.
 * Bureau utilisation is reported as of the statement date, so the guard works
 * backwards from that date rather than the payment due date.
 */
export const evaluateCardGuard = (
  persona: Persona,
  today: Date,
  paidByCard: Record<string, number>,
): CardGuard[] => {
  return persona.accounts
    .filter((account) => account.status === 'open' && account.type === 'credit_card')
    .map((account) => {
      const statementInDays = account.statementInDays ?? 10;
      const statementDate = addDays(today, statementInDays);
      const dueDate = addDays(statementDate, 18);
      const paidThisCycle = Math.min(account.balance, Math.max(0, paidByCard[account.id] ?? 0));
      const effectiveBalance = Math.max(0, account.balance - paidThisCycle);
      const utilizationPct = account.sanctioned > 0 ? (effectiveBalance / account.sanctioned) * 100 : 0;
      const amountTo30 = amountToTarget(effectiveBalance, account.sanctioned, 30);
      const amountTo25 = amountToTarget(effectiveBalance, account.sanctioned, 25);
      const bufferTotal = amountToTarget(account.balance, account.sanctioned, 25);
      const isUrgent = statementInDays <= 5 && utilizationPct > 30;
      const isProtected = paidThisCycle > 0 && utilizationPct <= 30;
      const tone: CardGuard['tone'] = utilizationPct <= 30 && !isUrgent ? 'safe' : isUrgent ? 'danger' : 'watch';

      return {
        account,
        statementDate,
        dueDate,
        daysToStatement: statementInDays,
        effectiveBalance,
        paidThisCycle,
        utilizationPct,
        amountTo30,
        amountTo25,
        bufferTotal,
        isUrgent,
        isProtected,
        tone,
      };
    })
    .sort((a, b) => Number(b.isUrgent) - Number(a.isUrgent) || a.daysToStatement - b.daysToStatement);
};

export const guardCards = (accounts: Account[]): Account[] =>
  accounts.filter((a) => a.status === 'open' && a.type === 'credit_card');

export const highestUtilizationCard = (accounts: Account[]): Account | null => {
  const cards = guardCards(accounts);
  if (cards.length === 0) return null;
  return [...cards].sort((a, b) => cardUtilization(b) - cardUtilization(a))[0];
};

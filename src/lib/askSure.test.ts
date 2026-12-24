import { describe, expect, it } from 'vitest';
import { PERSONAS } from '../data/personas';
import { answerQuestion, initialAssistantMessage } from './askSure';

describe('Ask Sure grounded answers', () => {
  it('uses the target offer, not the next tier, in the first message', () => {
    const arjun = PERSONAS[0];
    const welcome = initialAssistantMessage(arjun);
    expect(welcome.text).toContain('Sure Prime at 8.55%');
    expect(welcome.text).not.toContain('Sure Saver');
  });

  it('answers the target question with the exact paydown and saving', () => {
    const arjun = PERSONAS[0];
    const answer = answerQuestion('How do I reach 750?', arjun);
    expect(answer.text).toContain('₹32,000');
    expect(answer.text).toContain('719 → 750');
    expect(answer.text).toContain('Sure Prime at 8.55%');
    expect(answer.text).toContain('₹4,09,904');
    expect(answer.cta?.tab).toBe('simulator');
    expect(answer.cta?.extraPaydown).toBe(32000);
  });

  it('puts overdue first for Riya and uses the amount the user asked about', () => {
    const riya = PERSONAS[1];
    const answer = answerQuestion('Where should I put ₹15,000?', riya);
    expect(answer.text).toContain('₹7,750');
    expect(answer.text).toContain('IDFC First Bank Personal Loan');
    expect(answer.text).toContain('₹7,250');
    expect(answer.cta?.cash).toBe(15000);
    expect(answer.text).not.toContain('%%');
  });

  it('quantifies a new hard enquiry without inventing a delay', () => {
    const arjun = PERSONAS[0];
    const answer = answerQuestion('What if I apply for a new loan today?', arjun);
    expect(answer.text).toContain('modelled score from 719 to');
    expect(answer.text).toContain('Target gap: 31 →');
    expect(answer.text).toContain('hard enquiry');
  });

  it('lists report issues and the statement-date move', () => {
    const arjun = PERSONAS[0];
    const report = answerQuestion('What errors are in my report?', arjun);
    expect(report.text).toContain('3 issues');
    expect(report.text).toContain('34 indicative points');
    expect(report.text).toContain('Closed loan is still reported as active');

    const statement = answerQuestion('When should I pay my cards?', arjun);
    expect(statement.text).toContain('statement date');
    expect(statement.text).toContain('₹11,000');
    expect(statement.cta?.tab).toBe('guard');
  });
});

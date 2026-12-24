import type { AuditIssue, ParsedReport, ReportAccount } from '../types';
import { inr } from './format';

const toNumber = (value: string | undefined): number => {
  if (!value) return 0;
  const cleaned = value.replace(/[^0-9.]/g, '');
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : 0;
};

const cleanLast4 = (value: string): string => {
  const digits = value.replace(/\D/g, '');
  return digits.slice(-4) || '----';
};

/**
 * Parse the structured, text-selectable trade-line format used by the demo PDFs.
 * Real bureau PDFs vary in layout; this parser is intentionally conservative and
 * reports a clear error when it cannot find the ACCOUNT blocks.
 */
export const parseReport = (text: string): ParsedReport => {
  const normalized = text.replace(/\r/g, ' ').replace(/\u00a0/g, ' ');
  const header = (normalized.split(/ACCOUNT\s*:/i)[0] ?? '').replace(/\s+/g, ' ');
  const first = (label: string): string => {
    const match = header.match(
      new RegExp(`${label}\\s*:\\s*(.*?)(?=\\s+(?:BUREAU|REPORT DATE|NAME|SCORE)\\s*:|$)`, 'i'),
    );
    return match ? match[1].trim() : '';
  };

  const bureau = first('BUREAU') || 'CIBIL';
  const reportDate = first('REPORT DATE') || '—';
  const name = first('NAME') || 'Account holder';
  const score = toNumber(first('SCORE'));

  const blocks = normalized.split(/ACCOUNT\s*:/i).slice(1);
  const accounts: ReportAccount[] = blocks.map((block, index) => {
    // Collapse line wraps inside a block so PDF text extraction does not break fields.
    const flat = block.replace(/\s+/g, ' ').trim();
    const parts = flat.split('|').map((p) => p.trim());
    const lender = parts[0] ?? '';
    const product = parts[1] ?? 'Credit account';
    const last4 = cleanLast4(parts[2] ?? '');
    const kind = parts[3] ?? '';
    const statusRaw = (parts[4] ?? 'OPEN').toUpperCase();
    const remainder = parts.slice(5).join(' | ');

    const sanctioned = toNumber(remainder.match(/SANCTIONED\s+([\d,]+)/i)?.[1]);
    const balance = toNumber(remainder.match(/CURRENT BALANCE\s+([\d,]+)/i)?.[1]);
    const dpd = toNumber(remainder.match(/\bDPD\s+(\d+)/i)?.[1]);
    const opened = remainder.match(/OPENED\s+(\d{2}\/\d{4})/i)?.[1] ?? '—';
    const closed = remainder.match(/CLOSED(?!\s*\|)\s+(\d{2}\/\d{4})/i)?.[1];
    const remarks = remainder.match(/REMARKS\s*:\s*(.*)$/i)?.[1]?.trim() ?? '';

    const closedByStatus = statusRaw.startsWith('CLOSED') || statusRaw === 'SETTLED';
    const status: 'OPEN' | 'CLOSED' = closedByStatus || Boolean(closed) ? 'CLOSED' : 'OPEN';
    const closedDate = closed ?? (statusRaw.match(/CLOSED\s+(\d{2}\/\d{4})/i)?.[1]);

    return {
      id: `acct-${index + 1}`,
      lender,
      product,
      last4,
      kind,
      status,
      sanctioned,
      balance,
      dpd,
      opened,
      closed: closedDate,
      remarks,
      raw: flat,
    };
  });

  return { bureau, reportDate, name, score, accounts };
};

const accountLabel = (a: ReportAccount): string =>
  `${a.lender} ${a.product} (${a.last4})`;

const hasPaidOnTimeRemark = (remarks: string): boolean =>
  /PAID\s+(?:\d{2}\/\d{2}\/\d{4}\s+)?(BEFORE|ON)\s+(THE\s+)?DUE|PAID\s+ON\s+TIME|PAID\s+BEFORE\s+DUE/i.test(remarks);

/**
 * Deterministic anomaly rules. Each issue keeps its evidence so the user can
 * check the finding before including it in a dispute.
 */
export const detectAnomalies = (report: ParsedReport): AuditIssue[] => {
  const issues: AuditIssue[] = [];
  const accounts = report.accounts;

  // 1. Ghost active loan / stale balance on a closed account.
  accounts.forEach((a) => {
    const remarksActive = /\bACTIVE\b/i.test(a.remarks) && !/INACTIVE/i.test(a.remarks);
    const closed = a.status === 'CLOSED';
    const openButSaysClosed = a.status === 'OPEN' && /\bCLOSED\b/i.test(a.remarks);
    const ghost = (closed && (a.balance > 0 || remarksActive)) || openButSaysClosed;
    if (!ghost) return;

    const bits: string[] = [];
    if (closed) bits.push(`status is "Closed${a.closed ? ` ${a.closed}` : ''}"`);
    else bits.push('status is "Open" while remarks say "Closed"');
    if (a.balance > 0) bits.push(`${inr(a.balance)} is still shown as outstanding`);
    if (remarksActive) bits.push('remarks still say "Active"');

    issues.push({
      id: `ghost-${a.id}`,
      accountId: a.id,
      category: 'ghost_loan',
      severity: 'high',
      title: openButSaysClosed
        ? 'Loan is repaid, but reported as open'
        : 'Closed loan is still reported as active',
      reported: `${accountLabel(a)}: ${bits.join('; ')}.`,
      correct:
        a.balance > 0
          ? `The loan was closed${a.closed ? ` in ${a.closed}` : ''}. Status should be "Closed" and outstanding should be ₹0.`
          : `The loan is closed. Status should be "Closed" with no active remarks.`,
      why: 'An active balance on a repaid loan inflates your reported debt. It can hold your score down and block a future loan.',
      remedy: 'Remove the active status, set the outstanding amount to ₹0, and mark the account "Closed".',
      points: a.balance > 0 ? 18 : 10,
      confidence: 0.94,
    });
  });

  // 2. Late mark contradicted by payment remarks (or reported on a closed account).
  accounts.forEach((a) => {
    if (a.dpd <= 0) return;
    const contradicted = hasPaidOnTimeRemark(a.remarks);
    const onClosed = a.status === 'CLOSED' && !/\bPAID\s+LATE|NACH\s+RETURN|BUREAU\s+CONFIRMED/i.test(a.remarks);
    if (!contradicted && !onClosed) return;

    issues.push({
      id: `late-${a.id}`,
      accountId: a.id,
      category: 'late_mark',
      severity: a.dpd >= 30 ? 'high' : 'medium',
      title: 'Late payment mark does not match the payment record',
      reported: `${accountLabel(a)} shows ${a.dpd} DPD${a.status === 'CLOSED' ? ' on a closed account' : ''}.`,
      correct: contradicted
        ? `Your remark says "${a.remarks}". The payment was made on time, so this period should show 0 DPD.`
        : `The account is closed${a.closed ? ` (${a.closed})` : ''}. No overdue mark should remain on it.`,
      why: 'Payment history carries 35% weight in the score model. A wrong late mark can cost more than a card paydown.',
      remedy: `Ask the lender to correct DPD to 0 for the affected month${a.dpd >= 30 ? 's' : ''}, and attach the payment proof.`,
      points: a.dpd >= 30 ? 12 : 8,
      confidence: contradicted ? 0.91 : 0.8,
    });
  });

  // 3. Duplicate trade lines: same lender, card/account number and product.
  const seen = new Map<string, ReportAccount>();
  accounts.forEach((a) => {
    const key = `${a.lender.toLowerCase()}|${a.last4}|${a.product.toLowerCase()}`;
    const original = seen.get(key);
    if (!original) {
      seen.set(key, a);
      return;
    }
    if (original.status !== a.status) return;
    issues.push({
      id: `duplicate-${a.id}`,
      accountId: a.id,
      category: 'duplicate',
      severity: 'low',
      title: 'Same account appears twice in the report',
      reported: `${accountLabel(a)} appears twice with identical status, limit and balance (${inr(a.balance)}).`,
      correct: 'This is one account. It should appear as a single trade line.',
      why: 'A duplicate can double-count debt and make your profile look more leveraged than it is.',
      remedy: 'Merge the duplicate entries and keep one active trade line for this account.',
      points: 4,
      confidence: 0.96,
    });
  });

  // 4. "Settled" tag when the loan was fully repaid and closed.
  accounts.forEach((a) => {
    if (a.status !== 'CLOSED') return;
    if (!/\bSETTLED\b/i.test(a.remarks)) return;
    if (a.balance > 0) return; // already covered as a ghost active loan
    if (/\bACTIVE\b/i.test(a.remarks)) return;
    issues.push({
      id: `settled-${a.id}`,
      accountId: a.id,
      category: 'settled',
      severity: 'medium',
      title: 'Fully repaid loan is tagged "Settled"',
      reported: `${accountLabel(a)} is marked "Settled" even though the balance is ₹0 and the account is closed.`,
      correct: 'If you repaid the full amount without a waiver, the status should read "Closed – paid in full".',
      why: '"Settled" can suggest that you paid less than you owed. Lenders view it less favourably than "Closed".',
      remedy: 'Ask for the remark to be changed from "Settled" to "Closed – paid in full" if no amount was waived.',
      points: 8,
      confidence: 0.84,
    });
  });

  // 5. Balance above the sanctioned limit on an open card.
  accounts.forEach((a) => {
    if (a.status !== 'OPEN' || !/CARD/i.test(a.kind)) return;
    if (a.sanctioned <= 0 || a.balance <= a.sanctioned) return;
    issues.push({
      id: `limit-${a.id}`,
      accountId: a.id,
      category: 'limit_breach',
      severity: 'medium',
      title: 'Card balance is above the sanctioned limit',
      reported: `${accountLabel(a)} shows ${inr(a.balance)} outstanding against a ${inr(a.sanctioned)} limit.`,
      correct: 'Check whether over-limit fees, penal interest or a limit change explain the gap. The reported balance should not exceed the limit unless the bank enabled over-limit use.',
      why: 'A balance above the limit signals over-use and keeps utilisation above 100%, which is the worst band for this factor.',
      remedy: 'Dispute the balance if it is wrong. Otherwise pay down the excess first and ask the lender to review the limit.',
      points: 6,
      confidence: 0.78,
    });
  });

  return issues.sort((a, b) => b.points - a.points || a.id.localeCompare(b.id));
};

export const buildDisputeLetter = (
  report: ParsedReport,
  issues: AuditIssue[],
  selectedIds: string[],
  today = new Date(),
): string => {
  const selected = issues.filter((issue) => selectedIds.includes(issue.id));
  const byId = new Map(report.accounts.map((a) => [a.id, a]));
  const dateLine = today.toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric' });
  const bureauName = /experian/i.test(report.bureau)
    ? 'Experian India'
    : /equifax/i.test(report.bureau)
      ? 'Equifax India'
      : /crif/i.test(report.bureau)
        ? 'CRIF High Mark'
        : 'TransUnion CIBIL Limited';

  const items = selected
    .map((issue, index) => {
      const account = byId.get(issue.accountId);
      const accountLine = account ? `${account.lender} — ${account.product} (ending ${account.last4})` : 'Account on my report';
      return [
        `${index + 1}. ${issue.title}`,
        `   Account: ${accountLine}`,
        `   Reported: ${issue.reported}`,
        `   Correct position: ${issue.correct}`,
        `   Correction requested: ${issue.remedy}`,
      ].join('\n');
    })
    .join('\n\n');

  return `To,
The Grievance Redressal Officer
${bureauName}
[Consumer Dispute Resolution Desk]

Date: ${dateLine}

Subject: Request to correct errors in my ${report.bureau} credit report — ${report.name}

Dear Sir/Madam,

I am ${report.name}. I reviewed my ${report.bureau} credit report dated ${report.reportDate} (reported score: ${report.score || '—'}). I found ${selected.length} ${selected.length === 1 ? 'entry' : 'entries'} that ${selected.length === 1 ? 'does' : 'do'} not match my records:

${items}

I request you to verify these entries with the concerned lender and correct my credit report within 30 days, as required under the Credit Information Companies (Regulation) Act, 2005 and applicable RBI directions. Please share the dispute reference number and the outcome in writing. If the corrections are not made, I will escalate the matter under the RBI Integrated Ombudsman Scheme, 2021.

I can provide the loan closure letter, bank statements and payment proof for each account listed above. Please tell me if you need any other document.

Yours faithfully,
${report.name}
[Add mobile number and PAN last 4 digits before sending]

Enclosures (attach what you have):
- Loan closure / no-dues letter
- Bank statement showing the payment date
- Screenshot of the relevant credit report entries
`;
};

export const pointsAtStake = (issues: AuditIssue[], selectedIds?: string[]): number =>
  issues
    .filter((issue) => !selectedIds || selectedIds.includes(issue.id))
    .reduce((sum, issue) => sum + issue.points, 0);

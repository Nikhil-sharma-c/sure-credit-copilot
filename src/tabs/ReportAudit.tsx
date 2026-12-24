import { useMemo, useRef, useState } from 'react';
import type { ChangeEvent, DragEvent } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Check,
  ChevronRight,
  Copy,
  Download,
  FileSearch,
  FileText,
  Info,
  RotateCcw,
  ShieldCheck,
  Sparkles,
  Upload,
} from 'lucide-react';
import type { AuditIssue, AuditSession, IssueCategory, Persona } from '../types';
import { buildDisputeLetter, detectAnomalies, parseReport, pointsAtStake } from '../lib/reportAudit';
import { extractPdfText } from '../lib/pdf';
import { api } from '../lib/api';

interface ReportAuditProps {
  persona: Persona;
  session: AuditSession | null;
  onSession: (next: AuditSession | null) => void;
  notify: (message: string) => void;
}

const SCAN_STAGES = [
  'Extracting trade lines from the report',
  'Matching accounts across lenders',
  'Checking closure, DPD and duplicate flags',
  'Scoring the evidence for each finding',
];

const CATEGORY_LABELS: Record<IssueCategory, string> = {
  ghost_loan: 'Ghost loan',
  late_mark: 'Wrong late mark',
  duplicate: 'Duplicate entry',
  settled: 'Settled vs closed',
  limit_breach: 'Over-limit balance',
};

const SEVERITY_LABELS: Record<AuditIssue['severity'], string> = {
  high: 'High priority',
  medium: 'Medium priority',
  low: 'Low priority',
};

const sleep = (ms: number) => new Promise<void>((resolve) => window.setTimeout(resolve, ms));

function legacyCopy(text: string): boolean {
  try {
    const area = document.createElement('textarea');
    area.value = text;
    area.setAttribute('readonly', '');
    area.style.position = 'fixed';
    area.style.opacity = '0';
    document.body.appendChild(area);
    area.select();
    const ok = document.execCommand('copy');
    area.remove();
    return ok;
  } catch {
    return false;
  }
}

async function copyToClipboard(text: string): Promise<boolean> {
  if (navigator.clipboard && window.isSecureContext) {
    // Some embedded browsers never resolve the clipboard prompt. Do not let that
    // leave the button stuck: fall back after a short wait.
    const modern = await Promise.race([
      navigator.clipboard
        .writeText(text)
        .then(() => true)
        .catch(() => false),
      new Promise<boolean>((resolve) => window.setTimeout(() => resolve(false), 650)),
    ]);
    if (modern) return true;
  }
  return legacyCopy(text);
}

export function ReportAudit({ persona, session, onSession, notify }: ReportAuditProps) {
  const [scanning, setScanning] = useState(false);
  const [stage, setStage] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const [pasted, setPasted] = useState('');
  const [copied, setCopied] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const copyTimer = useRef<number | null>(null);

  const samplePdfUrl = `/sample-reports/${persona.reportFileName}`;
  const hasSample = Boolean(persona.reportFileName && persona.reportText);

  const runAudit = async (
    loader: () => Promise<{ text: string; source: string; isSample: boolean }>,
  ) => {
    setError(null);
    setScanning(true);
    setStage(0);
    const stageTimer = window.setInterval(() => {
      setStage((current) => Math.min(SCAN_STAGES.length - 1, current + 1));
    }, 280);
    const started = Date.now();

    try {
      const loaded = await loader();
      const report = parseReport(loaded.text);
      if (report.accounts.length === 0) {
        throw new Error(
          loaded.isSample
            ? 'The sample PDF could not be read. Try the paste option below.'
            : 'No trade lines found. Use a text-selectable bureau PDF, or paste the report text below. Scanned image PDFs need OCR, which this demo does not include.',
        );
      }
      const issues = detectAnomalies(report);
      const remaining = Math.max(0, 1200 - (Date.now() - started));
      if (remaining > 0) await sleep(remaining);
      setStage(SCAN_STAGES.length);
      onSession({
        report,
        issues,
        selectedIds: issues.map((issue) => issue.id),
        source: loaded.source,
        isSample: loaded.isSample,
      });
      api.events.log('report.scanned', {
        profileId: persona.id,
        isSample: loaded.isSample,
        issues: issues.length,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not read this report. Try another file or paste the text.');
    } finally {
      window.clearInterval(stageTimer);
      setScanning(false);
    }
  };

  const scanSample = () =>
    runAudit(async () => {
      let text = '';
      try {
        const response = await fetch(samplePdfUrl);
        if (!response.ok) throw new Error('Sample PDF missing');
        text = await extractPdfText(await response.arrayBuffer());
      } catch {
        text = '';
      }
      // Fallback keeps the demo usable if the PDF worker is blocked by a browser setting.
      if (parseReport(text).accounts.length === 0) text = persona.reportText;
      return { text, source: 'Sample CIBIL PDF', isSample: true };
    });

  const scanFile = (file: File) =>
    runAudit(async () => {
      if (file.size > 10 * 1024 * 1024) {
        throw new Error('That file is larger than 10 MB. Use a smaller bureau PDF or paste the text.');
      }
      const isPdf = file.type === 'application/pdf' || /\.pdf$/i.test(file.name);
      const text = isPdf ? await extractPdfText(await file.arrayBuffer()) : await file.text();
      return { text, source: file.name, isSample: false };
    });

  const scanPasted = () =>
    runAudit(async () => ({ text: pasted, source: 'Pasted report text', isSample: false }));

  const onFileInput = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (file) void scanFile(file);
  };

  const onDrop = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    setDragging(false);
    const file = event.dataTransfer.files?.[0];
    if (file && !scanning) void scanFile(file);
  };

  const letter = useMemo(() => {
    if (!session) return '';
    return buildDisputeLetter(session.report, session.issues, session.selectedIds);
  }, [session]);

  const toggleIssue = (id: string) => {
    if (!session) return;
    const exists = session.selectedIds.includes(id);
    onSession({
      ...session,
      selectedIds: exists ? session.selectedIds.filter((item) => item !== id) : [...session.selectedIds, id],
    });
  };

  const handleCopy = async () => {
    if (!letter || !session) return;
    const ok = await copyToClipboard(letter);
    if (ok) {
      setCopied(true);
      api.events.log('dispute.letter_copied', { profileId: persona.id, selected: session.selectedIds.length });
      notify('Dispute letter copied to clipboard');
      if (copyTimer.current) window.clearTimeout(copyTimer.current);
      copyTimer.current = window.setTimeout(() => setCopied(false), 2000);
    } else {
      notify('Copy failed. Select the letter text and copy it manually.');
    }
  };

  const handleDownload = () => {
    if (!letter) return;
    const blob = new Blob([letter], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = `${persona.id}-dispute-letter.txt`;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    URL.revokeObjectURL(url);
    notify('Dispute letter downloaded');
  };

  return (
    <div className="page audit">
      <header className="page-intro">
        <div>
          <span className="eyebrow">BUREAU REPORT AUDITOR</span>
          <h1>
            Find the errors that are <em>costing you points.</em>
          </h1>
        </div>
        <p className="page-intro-side">
          Upload a bureau PDF or paste its text. Every flag shows its evidence, and the dispute letter writes itself from
          the entries you choose.
        </p>
      </header>

      {!session && !scanning && (
        <>
          {error && (
            <div className="inline-error" role="alert">
              <AlertTriangle size={17} aria-hidden="true" />
              <span>{error}</span>
            </div>
          )}
          <div className="audit-start">
            <section className="card upload-card">
              <div
                className={`dropzone ${dragging ? 'dropzone--over' : ''}`}
                onDragOver={(event) => {
                  event.preventDefault();
                  setDragging(true);
                }}
                onDragLeave={() => setDragging(false)}
                onDrop={onDrop}
                onClick={() => fileInputRef.current?.click()}
                role="button"
                tabIndex={0}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' || event.key === ' ') {
                    event.preventDefault();
                    fileInputRef.current?.click();
                  }
                }}
                aria-label="Upload a bureau report PDF or text file"
              >
                <span className="upload-icon">
                  <Upload size={25} />
                </span>
                <h3>Drop your bureau report here</h3>
                <p>Text-selectable PDF or .txt · up to 10 MB · stays on this device</p>
                <span className="btn btn--ghost btn--sm">
                  <FileText size={15} aria-hidden="true" />
                  Choose a file
                </span>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".pdf,.txt,application/pdf,text/plain"
                  className="sr-only"
                  onChange={onFileInput}
                  tabIndex={-1}
                  aria-hidden="true"
                />
              </div>

              {hasSample && (
                <div className="sample-box">
                  <div className="sample-box-copy">
                    <span className="mini-label">NO REPORT HANDY?</span>
                    <h3>Scan {persona.firstName}&apos;s sample CIBIL PDF</h3>
                    <p>{persona.reportSummary}</p>
                  </div>
                  <button type="button" className="btn btn--ink" onClick={() => void scanSample()}>
                    <Sparkles size={16} aria-hidden="true" />
                    Scan sample PDF
                    <ArrowRight size={16} aria-hidden="true" />
                  </button>
                </div>
              )}

              <details className="paste-box">
                <summary>
                  <span>Or paste report text</span>
                  <ChevronRight size={16} aria-hidden="true" />
                </summary>
                <textarea
                  value={pasted}
                  onChange={(event) => setPasted(event.target.value)}
                  placeholder={`BUREAU: CIBIL\nREPORT DATE: 18 DEC 2026\nNAME: YOUR NAME\nSCORE: 700\n\nACCOUNT: LENDER | PRODUCT | XXXX1234 | CREDIT CARD | OPEN | SANCTIONED 100000 | CURRENT BALANCE 45000 | DPD 0 | OPENED 01/2023 | REMARKS: ACTIVE`}
                  aria-label="Report text"
                  spellCheck={false}
                />
                <button
                  type="button"
                  className="btn btn--ink btn--sm"
                  disabled={!pasted.trim()}
                  onClick={() => void scanPasted()}
                >
                  Scan pasted text
                  <ArrowRight size={15} aria-hidden="true" />
                </button>
              </details>
            </section>

            <aside className="audit-side">
              <div className="card audit-how">
                <span className="mini-label">WHAT WE CHECK</span>
                <h3>Clear rules. Evidence for every flag.</h3>
                <ul className="audit-checks">
                  <li>
                    <span>01</span>
                    <div>
                      <strong>Ghost loans</strong>
                      <p>Closed accounts that still show an active status or a balance.</p>
                    </div>
                  </li>
                  <li>
                    <span>02</span>
                    <div>
                      <strong>Wrong late marks</strong>
                      <p>DPD reported when your own remark says the payment was on time.</p>
                    </div>
                  </li>
                  <li>
                    <span>03</span>
                    <div>
                      <strong>Duplicate trade lines</strong>
                      <p>The same card or loan counted twice.</p>
                    </div>
                  </li>
                  <li>
                    <span>04</span>
                    <div>
                      <strong>Settled vs closed</strong>
                      <p>A fully repaid loan tagged &ldquo;Settled&rdquo; instead of &ldquo;Closed&rdquo;.</p>
                    </div>
                  </li>
                  <li>
                    <span>05</span>
                    <div>
                      <strong>Over-limit balances</strong>
                      <p>A card balance above its sanctioned limit.</p>
                    </div>
                  </li>
                  <li>
                    <span>06</span>
                    <div>
                      <strong>Overdue on closed accounts</strong>
                      <p>A late mark left behind after the account was closed.</p>
                    </div>
                  </li>
                </ul>
                <div className="privacy-strip">
                  <ShieldCheck size={17} aria-hidden="true" />
                  <p>The scan runs in your browser. No PDF text is uploaded or stored.</p>
                </div>
                {hasSample && (
                  <button
                    type="button"
                    className="text-link text-link--inline"
                    onClick={() => window.open(samplePdfUrl, '_blank', 'noopener,noreferrer')}
                  >
                    Preview {persona.firstName}&apos;s sample PDF
                    <ArrowRight size={14} aria-hidden="true" />
                  </button>
                )}
              </div>
            </aside>
          </div>
        </>
      )}

      {scanning && (
        <section className="card scan-card" aria-live="polite">
          <div className="scan-visual" aria-hidden="true">
            <span className="scan-sheet scan-sheet--back" />
            <span className="scan-sheet scan-sheet--mid" />
            <span className="scan-sheet scan-sheet--front">
              <FileText size={38} />
              <i />
              <i />
              <i />
            </span>
            <span className="scan-beam" />
          </div>
          <span className="eyebrow">ON-DEVICE SCAN</span>
          <h2>Reading your trade lines…</h2>
          <p>Matching accounts, closure dates and payment flags. No data leaves this browser.</p>
          <div className="scan-stages">
            {SCAN_STAGES.map((label, index) => (
              <div
                key={label}
                className={`scan-stage ${index < stage ? 'scan-stage--done' : index === stage ? 'scan-stage--active' : ''}`}
              >
                <span>{index < stage ? <Check size={13} aria-hidden="true" /> : index + 1}</span>
                {label}
              </div>
            ))}
          </div>
        </section>
      )}

      {session && !scanning && (
        <AuditResult
          persona={persona}
          session={session}
          letter={letter}
          copied={copied}
          samplePdfUrl={samplePdfUrl}
          onToggle={toggleIssue}
          onCopy={() => void handleCopy()}
          onDownload={handleDownload}
          onReset={() => {
            setError(null);
            onSession(null);
          }}
        />
      )}
    </div>
  );
}

interface AuditResultProps {
  persona: Persona;
  session: AuditSession;
  letter: string;
  copied: boolean;
  samplePdfUrl: string;
  onToggle: (id: string) => void;
  onCopy: () => void;
  onDownload: () => void;
  onReset: () => void;
}

function AuditResult({
  persona,
  session,
  letter,
  copied,
  samplePdfUrl,
  onToggle,
  onCopy,
  onDownload,
  onReset,
}: AuditResultProps) {
  const { report, issues, selectedIds } = session;
  const totalPoints = pointsAtStake(issues);
  const selectedIssues = issues.filter((issue) => selectedIds.includes(issue.id));
  const selectedPoints = pointsAtStake(issues, selectedIds);

  return (
    <>
      <section className="card audit-summary">
        <div className="audit-summary-left">
          <span className="audit-done-icon">
            <Check size={20} />
          </span>
          <div>
            <span className="mini-label">SCAN COMPLETE · {session.source.toUpperCase()}</span>
            <h3>
              {report.name} · {report.bureau} {report.score || '—'} · {report.reportDate}
            </h3>
          </div>
        </div>
        <div className="audit-summary-right">
          <span className="pill pill--danger">{issues.length} issues</span>
          <span className="pill pill--warn">Up to +{totalPoints} pts</span>
          {session.isSample && (
            <button
              type="button"
              className="btn btn--ghost btn--sm"
              onClick={() => window.open(samplePdfUrl, '_blank', 'noopener,noreferrer')}
            >
              <FileText size={14} aria-hidden="true" />
              View PDF
            </button>
          )}
          <button type="button" className="btn btn--ghost btn--sm" onClick={onReset}>
            <RotateCcw size={14} aria-hidden="true" />
            New scan
          </button>
        </div>
      </section>

      <div className="audit-layout">
        <div className="audit-findings">
          <div className="findings-head">
            <div>
              <span className="mini-label">FINDINGS</span>
              <h2>
                {issues.length} {issues.length === 1 ? 'error' : 'errors'} found.{' '}
                <em>Choose what to dispute.</em>
              </h2>
            </div>
            <p>
              Each entry shows what the report says and what it should say. Point recovery is indicative and not
              guaranteed.
            </p>
          </div>

          {issues.length === 0 && (
            <div className="card issue-empty">
              <ShieldCheck size={28} aria-hidden="true" />
              <h3>No rule-based errors found in this report</h3>
              <p>Check the remaining entries manually with your lender if something still looks wrong.</p>
            </div>
          )}

          {issues.map((issue) => {
            const checked = selectedIds.includes(issue.id);
            return (
              <article
                key={issue.id}
                className={`card issue-card issue-card--${issue.severity} ${checked ? '' : 'issue-card--off'}`}
              >
                <div className="issue-top">
                  <label className="issue-check">
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => onToggle(issue.id)}
                      aria-label={`Include "${issue.title}" in the dispute letter`}
                    />
                    <span className="issue-check-box" aria-hidden="true">
                      {checked && <Check size={13} />}
                    </span>
                  </label>
                  <div className="issue-heading">
                    <div className="issue-tags">
                      <span className={`pill pill--${issue.severity}`}>{SEVERITY_LABELS[issue.severity]}</span>
                      <span className="issue-category">{CATEGORY_LABELS[issue.category]}</span>
                      <span className="issue-confidence">{Math.round(issue.confidence * 100)}% rule match</span>
                    </div>
                    <h3>{issue.title}</h3>
                  </div>
                  <div className="issue-points">
                    +{issue.points} pts
                    <small>indicative</small>
                  </div>
                </div>

                <div className="issue-evidence">
                  <div className="evidence-block evidence-block--reported">
                    <span className="mini-label">REPORTED</span>
                    <p>{issue.reported}</p>
                  </div>
                  <span className="evidence-arrow" aria-hidden="true">
                    <ArrowRight size={16} />
                  </span>
                  <div className="evidence-block evidence-block--correct">
                    <span className="mini-label">CORRECT POSITION</span>
                    <p>{issue.correct}</p>
                  </div>
                </div>

                <div className="issue-notes">
                  <p>
                    <strong>Why it matters.</strong> {issue.why}
                  </p>
                  <p>
                    <strong>Ask the bureau for.</strong> {issue.remedy}
                  </p>
                </div>
              </article>
            );
          })}

          <section className="card escalation-card">
            <span className="mini-label">IF THE BUREAU DOES NOT FIX IT</span>
            <div className="escalation-steps">
              <div className="escalation-step">
                <span>1</span>
                <div>
                  <strong>Dispute with the bureau</strong>
                  <small>21 days for the lender, 30 days total · ₹100/day after</small>
                </div>
              </div>
              <ChevronRight size={17} aria-hidden="true" />
              <div className="escalation-step">
                <span>2</span>
                <div>
                  <strong>Get the outcome in writing</strong>
                  <small>Dispute reference and correction status</small>
                </div>
              </div>
              <ChevronRight size={17} aria-hidden="true" />
              <div className="escalation-step">
                <span>3</span>
                <div>
                  <strong>Escalate to the RBI Ombudsman</strong>
                  <small>Under the Integrated Ombudsman Scheme, 2021</small>
                </div>
              </div>
            </div>
          </section>
        </div>

        <aside className="letter-col">
          <div className="card letter-card">
            <div className="letter-head">
              <div>
                <span className="mini-label">DISPUTE DRAFT</span>
                <h3>Ready to submit</h3>
              </div>
              <span className={`pill ${selectedIssues.length > 0 ? 'pill--good' : 'pill--neutral'}`}>
                {selectedIssues.length} of {issues.length} included
              </span>
            </div>
            <div className="letter-toolbar">
              <button
                type="button"
                className="btn btn--ink btn--sm"
                onClick={onCopy}
                disabled={!letter}
              >
                {copied ? <Check size={14} aria-hidden="true" /> : <Copy size={14} aria-hidden="true" />}
                {copied ? 'Copied' : 'Copy letter'}
              </button>
              <button
                type="button"
                className="btn btn--ghost btn--sm"
                onClick={onDownload}
                disabled={!letter}
              >
                <Download size={14} aria-hidden="true" />
                Download .txt
              </button>
              {letter && (
                <span className="letter-points">
                  +{selectedPoints} pts <small>included</small>
                </span>
              )}
            </div>

            {letter ? (
              <pre className="letter-paper" tabIndex={0} aria-label="Dispute letter draft">
                {letter}
              </pre>
            ) : (
              <div className="letter-empty">
                <FileSearch size={26} aria-hidden="true" />
                <p>Select at least one finding to build the dispute letter.</p>
              </div>
            )}

            <div className="letter-foot">
              <Info size={14} aria-hidden="true" />
              <p>
                Template only. Check every fact and attach proof before sending. Add your mobile number and PAN last 4
                digits where marked.
              </p>
            </div>
          </div>
        </aside>
      </div>
    </>
  );
}

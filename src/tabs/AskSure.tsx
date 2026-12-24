import { useEffect, useMemo, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { ArrowRight, ChevronRight, Send, Trash2 } from 'lucide-react';
import type { ChatMessage, Persona, UserQuota } from '../types';
import { answerQuestion, suggestedQuestions } from '../lib/askSure';
import { calculateScore, evaluateGoal } from '../lib/creditEngine';
import { detectAnomalies, parseReport, pointsAtStake } from '../lib/reportAudit';
import { inrCompact } from '../lib/format';
import { ApiError, api } from '../lib/api';
import { LogoMark } from '../components/Logo';

interface AskSureProps {
  persona: Persona;
  messages: ChatMessage[];
  onMessages: (messages: ChatMessage[]) => void;
  onCta: (cta: NonNullable<ChatMessage['cta']>) => void;
  quota: UserQuota;
  onQuota: (quota: UserQuota) => void;
  onClear: () => void;
}

function MessageText({ text }: { text: string }) {
  const lines = text.split('\n');
  return (
    <>
      {lines.map((line, index) => {
        if (!line.trim()) return null;
        if (line.startsWith('• ')) {
          return (
            <div className="chat-bullet" key={index}>
              <span aria-hidden="true" />
              <p>{line.slice(2)}</p>
            </div>
          );
        }
        return <p key={index}>{line}</p>;
      })}
    </>
  );
}

export function AskSure({ persona, messages, onMessages, onCta, quota, onQuota, onClear }: AskSureProps) {
  const [draft, setDraft] = useState('');
  const [pending, setPending] = useState(false);
  const endRef = useRef<HTMLDivElement>(null);

  const current = useMemo(() => calculateScore(persona.accounts, persona.inquiries), [persona]);
  const goal = useMemo(
    () => evaluateGoal(persona.goal, persona.accounts, current.score),
    [persona, current.score],
  );
  const issues = useMemo(() => detectAnomalies(parseReport(persona.reportText)), [persona]);
  const points = pointsAtStake(issues);
  const suggestions = suggestedQuestions(persona);
  const targetTier = persona.goal.tiers.find((tier) => tier.minScore === persona.targetScore);

  useEffect(() => {
    endRef.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }, [messages.length, pending]);

  const send = async (raw: string) => {
    const text = raw.trim();
    if (!text || pending) return;
    const userMessage: ChatMessage = { id: `local-${Date.now()}`, role: 'user', text };
    const base = [...messages, userMessage];
    onMessages(base);
    setDraft('');
    setPending(true);
    try {
      const result = await api.chat.send(persona.id, text);
      onMessages([...base, result.message]);
      onQuota(result.quota);
    } catch (error) {
      // Live AI failed (offline, quota or provider key). Fall back to the same deterministic engine.
      const fallback = answerQuestion(text, persona);
      const detail = error instanceof ApiError ? error.message : 'The AI service did not answer.';
      const quotaReached = error instanceof ApiError && error.code === 'CHAT_QUOTA_EXCEEDED';
      onMessages([
        ...base,
        {
          id: `local-a-${Date.now()}`,
          role: 'assistant',
          text: fallback.text,
          cta: fallback.cta,
          source: 'local',
          note: quotaReached
            ? `${detail} Showing the built-in answer instead.`
            : `Live AI is unavailable: ${detail} Showing the built-in answer from the same deterministic engine instead.`,
        },
      ]);
    } finally {
      setPending(false);
    }
  };

  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    void send(draft);
  };

  return (
    <div className="page ask">
      <header className="page-intro page-intro--ask">
        <div>
          <span className="eyebrow">ASK SURE</span>
          <h1>
            A co-pilot that knows <em>your numbers.</em>
          </h1>
        </div>
        <p className="page-intro-side">
          Powered by Google Gemini and a LangGraph tool agent. Every number comes from the same deterministic engine as
          the simulator, so the AI can explain your options but cannot invent them.
        </p>
      </header>

      <div className="ask-layout">
        <section className="card chat-card" aria-label="Chat with Ask Sure">
          <div className="chat-head">
            <div className="chat-agent">
              <LogoMark size={38} />
              <div>
                <strong>Ask Sure</strong>
                <span>
                  <i aria-hidden="true" />
                  Grounded in {persona.firstName}&apos;s profile · {quota.remaining} of {quota.dailyLimit} AI messages left
                  today
                </span>
              </div>
            </div>
            <div className="chat-head-actions">
              <span className={`pill ${pending ? 'pill--warn' : 'pill--good'}`}>{pending ? 'Thinking…' : 'Gemini · LangGraph'}</span>
              <button
                type="button"
                className="icon-btn chat-clear"
                onClick={onClear}
                disabled={pending || messages.length <= 1}
                aria-label="Clear conversation"
                title="Clear conversation"
              >
                <Trash2 size={16} aria-hidden="true" />
              </button>
            </div>
          </div>

          <div className="chat-scroll" role="log" aria-live="polite" aria-label="Conversation">
            {messages.map((message) => (
              <div className={`chat-row chat-row--${message.role}`} key={message.id}>
                {message.role === 'assistant' && (
                  <span className="chat-avatar" aria-hidden="true">
                    <LogoMark size={28} />
                  </span>
                )}
                <div className={`chat-bubble chat-bubble--${message.role}`}>
                  <div className="chat-text">
                    <MessageText text={message.text} />
                  </div>
                  {message.note && <p className="chat-note">{message.note}</p>}
                  {message.cta && (
                    <button
                      type="button"
                      className="chat-cta"
                      onClick={() => onCta(message.cta!)}
                    >
                      {message.cta.label}
                      <ArrowRight size={14} aria-hidden="true" />
                    </button>
                  )}
                </div>
                {message.role === 'user' && (
                  <span className={`chat-avatar chat-avatar--user avatar--${persona.accent}`} aria-hidden="true">
                    {persona.initials}
                  </span>
                )}
              </div>
            ))}
            {pending && (
              <div className="chat-row chat-row--assistant" aria-label="Ask Sure is thinking">
                <span className="chat-avatar" aria-hidden="true">
                  <LogoMark size={28} />
                </span>
                <div className="chat-bubble chat-bubble--assistant chat-bubble--typing">
                  <span className="typing-dots" aria-hidden="true">
                    <i />
                    <i />
                    <i />
                  </span>
                  Checking your numbers with Gemini…
                </div>
              </div>
            )}
            <div ref={endRef} />
          </div>

          <div className="chat-suggestions" aria-label="Suggested questions">
            {suggestions.map((question) => (
              <button type="button" key={question} onClick={() => void send(question)} disabled={pending}>
                {question}
              </button>
            ))}
          </div>

          <form className="chat-input-row" onSubmit={onSubmit}>
            <input
              type="text"
              value={draft}
              onChange={(event) => setDraft(event.target.value)}
              placeholder={`Ask about your score, cards or ${persona.goal.shortLabel}…`}
              aria-label="Ask Sure a question"
              autoComplete="off"
              maxLength={1000}
            />
            <button
              type="submit"
              className="send-btn"
              disabled={!draft.trim() || pending}
              aria-label="Send question"
            >
              <Send size={18} aria-hidden="true" />
            </button>
          </form>
          <p className="chat-fineprint">
            Questions and a profile snapshot go to Google Gemini through the Sure chatbot service. Your password, PAN,
            email and mobile number are never included. Never share OTPs or full card numbers. Not financial advice.
          </p>
        </section>

        <aside className="ask-side">
          <div className="card context-card">
            <span className="mini-label">WHAT SURE SEES</span>
            <h3>{persona.firstName}&apos;s snapshot</h3>
            <div className="context-row">
              <span>Score</span>
              <strong>
                {current.score} <small>/ 900</small>
              </strong>
            </div>
            <div className="context-row">
              <span>Target</span>
              <strong>
                {persona.targetScore}{' '}
                <small>{targetTier ? `${targetTier.apr}% ${targetTier.label}` : 'Target'}</small>
              </strong>
            </div>
            <div className="context-row">
              <span>Card utilisation</span>
              <strong>
                {Math.round(current.utilizationPct)}% <small>of {inrCompact(current.totalCardLimit)}</small>
              </strong>
            </div>
            <div className="context-row">
              <span>Offer today</span>
              <strong>
                {goal.offer ? `${goal.offerApr}%` : 'No tier'}{' '}
                <small>{goal.offer?.label ?? 'Keep improving'}</small>
              </strong>
            </div>
            <div className="context-row">
              <span>Report issues</span>
              <strong>
                {issues.length} <small>up to +{points} pts</small>
              </strong>
            </div>
            <div className="context-row">
              <span>AI messages left today</span>
              <strong>
                {quota.remaining} <small>of {quota.dailyLimit}</small>
              </strong>
            </div>
            <div className="context-divider" />
            <p className="fineprint">
              Ask Sure reads only this profile&apos;s snapshot. The server sends the question and snapshot to Gemini;
              login credentials and contact details stay in your account.
            </p>
          </div>

          <div className="card ask-tip">
            <span className="mini-label">TRY THESE TOO</span>
            <button type="button" disabled={pending} onClick={() => void send('Why is this score different from a real CIBIL score?')}>
              Why is this score different from CIBIL?
              <ChevronRight size={15} aria-hidden="true" />
            </button>
            <button type="button" disabled={pending} onClick={() => void send('When should I pay my cards?')}>
              When should I pay my cards?
              <ChevronRight size={15} aria-hidden="true" />
            </button>
            <button type="button" disabled={pending} onClick={() => void send('How much can I save on my loan?')}>
              How much can I save on my loan?
              <ChevronRight size={15} aria-hidden="true" />
            </button>
          </div>
        </aside>
      </div>
    </div>
  );
}

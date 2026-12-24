import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  CalendarClock,
  ChevronDown,
  FileSearch,
  LayoutDashboard,
  ListChecks,
  LogOut,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  UserRound,
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import type { AuditSession, ChatMessage, Persona, TabId, User, UserQuota } from './types';
import {
  calculateScore,
  type OfferEvaluation,
  type SimulatorInput,
} from './lib/creditEngine';
import { evaluateCardGuard } from './lib/guardEngine';
import { detectAnomalies, parseReport } from './lib/reportAudit';
import { initialAssistantMessage } from './lib/askSure';
import { longDate } from './lib/format';
import { ApiError, api } from './lib/api';
import { NAV_ITEMS, Sidebar } from './components/Sidebar';
import { Brand, LogoMark } from './components/Logo';
import { OfferModal } from './components/OfferModal';
import { Toast } from './components/Toast';
import { Overview } from './tabs/Overview';
import { Simulator } from './tabs/Simulator';
import { PaydownPlan } from './tabs/PaydownPlan';
import { StatementGuard } from './tabs/StatementGuard';
import { ReportAudit } from './tabs/ReportAudit';
import { AskSure } from './tabs/AskSure';
import { AccountScreen } from './screens/AccountScreen';
import { AdminScreen } from './screens/AdminScreen';

const MOBILE_NAV: Array<{ id: TabId; label: string; icon: LucideIcon }> = [
  { id: 'overview', label: 'Home', icon: LayoutDashboard },
  { id: 'simulator', label: 'What-if', icon: SlidersHorizontal },
  { id: 'paydown', label: 'Plan', icon: ListChecks },
  { id: 'guard', label: 'Guard', icon: CalendarClock },
  { id: 'audit', label: 'Audit', icon: FileSearch },
];

const initialsOf = (fullName: string): string =>
  fullName
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? '')
    .join('') || 'U';

interface WorkspaceProps {
  user: User;
  profiles: Persona[];
  onUserChange: (user: User) => void;
  onSignOut: () => void;
}

export function Workspace({ user, profiles, onUserChange, onSignOut }: WorkspaceProps) {
  const firstProfile = useMemo(() => {
    const own = profiles.find((profile) => profile.slug === user.fullName.split(/\s+/)[0]?.toLowerCase());
    return own ?? profiles[0];
  }, [profiles, user.fullName]);

  const [tab, setTab] = useState<TabId>('overview');
  const [personaId, setPersonaId] = useState(() => firstProfile?.id ?? '');
  const [today] = useState(() => {
    const date = new Date();
    date.setHours(12, 0, 0, 0);
    return date;
  });

  const persona = useMemo(
    () => profiles.find((item) => item.id === personaId) ?? firstProfile,
    [profiles, personaId, firstProfile],
  );

  const [simInput, setSimInput] = useState<SimulatorInput>({ extraPaydown: 0, hardInquiry: false });
  const [paydownCash, setPaydownCash] = useState(25000);
  const [guardPaid, setGuardPaid] = useState<Record<string, number>>({});
  const [audit, setAudit] = useState<AuditSession | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>(() =>
    firstProfile ? [initialAssistantMessage(firstProfile)] : [],
  );
  const [offer, setOffer] = useState<OfferEvaluation | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [personaMenuOpen, setPersonaMenuOpen] = useState(false);
  const [userMenuOpen, setUserMenuOpen] = useState(false);
  const toastTimer = useRef<number | null>(null);

  const isAdmin = user.role === 'admin';
  const effectiveTab: TabId = tab === 'admin' && !isAdmin ? 'overview' : tab;

  useEffect(
    () => () => {
      if (toastTimer.current) window.clearTimeout(toastTimer.current);
    },
    [],
  );

  const notify = useCallback((message: string) => {
    setToast(message);
    if (toastTimer.current) window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToast(null), 3600);
  }, []);

  // Load this profile's saved chat transcript whenever the active scenario changes.
  useEffect(() => {
    if (!persona) return;
    let cancelled = false;
    const greeting = initialAssistantMessage(persona);
    setMessages([greeting]);
    api.chat
      .history(persona.id)
      .then(({ messages: stored }) => {
        if (cancelled) return;
        setMessages(stored.length > 0 ? [greeting, ...stored] : [greeting]);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [persona?.id]);

  const scrollTop = (smooth = true) => {
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    window.scrollTo({ top: 0, behavior: smooth && !reduce ? 'smooth' : 'auto' });
  };

  const handleNavigate = (next: TabId) => {
    setTab(next);
    setPersonaMenuOpen(false);
    setUserMenuOpen(false);
    scrollTop();
  };

  const handleSelectPersona = (id: string) => {
    setPersonaMenuOpen(false);
    if (id === personaId || !persona) return;
    const next = profiles.find((item) => item.id === id);
    if (!next) return;
    setPersonaId(id);
    setSimInput({ extraPaydown: 0, hardInquiry: false });
    setPaydownCash(25000);
    setGuardPaid({});
    setAudit(null);
    setOffer(null);
    setMessages([initialAssistantMessage(next)]);
    notify(`Switched to ${next.firstName}'s scenario`);
    scrollTop();
  };

  const handlePay = (cardId: string, amount: number) => {
    if (!persona) return;
    const account = persona.accounts.find((a) => a.id === cardId);
    if (!account) return;
    const already = guardPaid[cardId] ?? 0;
    const remaining = Math.max(0, account.balance - already);
    const pay = Math.min(Math.round(amount), remaining);
    if (pay <= 0) return;
    setGuardPaid((prev) => ({ ...prev, [cardId]: already + pay }));
    const newBalance = account.balance - already - pay;
    const newUtil = account.sanctioned > 0 ? Math.round((newBalance / account.sanctioned) * 100) : 0;
    notify(`Simulated ${new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 }).format(pay)} paydown. ${account.product} now reports ${newUtil}% utilisation.`);
  };

  const handleResetCard = (cardId: string) => {
    setGuardPaid((prev) => {
      const next = { ...prev };
      delete next[cardId];
      return next;
    });
    notify('Paydown simulation removed');
  };

  const handleChatCta = (cta: NonNullable<ChatMessage['cta']>) => {
    if (cta.cash !== undefined) setPaydownCash(cta.cash);
    if (cta.extraPaydown !== undefined) setSimInput({ extraPaydown: cta.extraPaydown, hardInquiry: false });
    handleNavigate(cta.tab);
  };

  const handleSimToPlan = () => {
    if (!persona) return;
    if (simInput.extraPaydown >= 1000) setPaydownCash(simInput.extraPaydown);
    api.events.log('simulation.run', {
      profileId: persona.id,
      extraPaydown: simInput.extraPaydown,
      hardInquiry: simInput.hardInquiry,
    });
    handleNavigate('paydown');
  };

  const handleOpenOffer = (goal: OfferEvaluation) => {
    if (!persona) return;
    setOffer(goal);
    api.events.log('offer.requested', {
      profileId: persona.id,
      label: goal.offer?.label ?? 'Offer',
      apr: goal.offerApr,
    });
  };

  const handleChatQuota = (quota: UserQuota) => {
    onUserChange({ ...user, quota });
  };

  const handleClearChat = async () => {
    if (!persona) return;
    try {
      await api.chat.clear(persona.id);
      setMessages([initialAssistantMessage(persona)]);
      notify('Conversation cleared');
    } catch (error) {
      notify(error instanceof ApiError ? error.message : 'Could not clear the conversation.');
    }
  };

  const urgentGuardCount = useMemo(
    () => (persona ? evaluateCardGuard(persona, today, guardPaid).filter((g) => g.isUrgent).length : 0),
    [persona, today, guardPaid],
  );
  const sampleAuditCount = useMemo(
    () => (persona ? detectAnomalies(parseReport(persona.reportText)).length : 0),
    [persona],
  );
  const auditBadge = audit ? audit.issues.length : sampleAuditCount;
  const mobileGuardCount = urgentGuardCount;

  if (!persona) {
    return (
      <div className="workspace-empty">
        <LogoMark size={40} />
        <h1>No credit profile found for this account.</h1>
        <p>Sign out and sign in again, or create a new account to get three sample scenarios.</p>
        <button type="button" className="btn btn--ink" onClick={onSignOut}>
          Sign out
        </button>
      </div>
    );
  }

  const activeNav = NAV_ITEMS.find((item) => item.id === effectiveTab);
  const activeLabel =
    activeNav?.label ?? (effectiveTab === 'account' ? 'Account & usage' : effectiveTab === 'admin' ? 'Accounting' : 'Workspace');

  return (
    <div className="app-shell">
      <Sidebar
        activeTab={effectiveTab}
        personaId={persona.id}
        personas={profiles}
        guardCount={urgentGuardCount}
        auditCount={auditBadge}
        isAdmin={isAdmin}
        onNavigate={handleNavigate}
        onSelectPersona={handleSelectPersona}
      />

      <div className="app-column">
        <header className="topbar">
          <div className="topbar-left">
            <div className="topbar-mobile-brand">
              <Brand compact />
            </div>
            <div className="topbar-crumbs">
              <span>Credit Co-Pilot</span>
              <i aria-hidden="true">/</i>
              <strong>
                {activeLabel} · {persona.firstName}&apos;s workspace
              </strong>
            </div>
            <div className="topbar-mobile-date">
              <span>{persona.city}</span>
              <i aria-hidden="true">·</i>
              <strong>{longDate(today)}</strong>
            </div>
          </div>

          <div className="topbar-right">
            <span className="topbar-sync">
              <i aria-hidden="true" />
              Cloud sync · MongoDB Atlas
            </span>

            <div className="persona-menu-wrap">
              <button
                type="button"
                className="persona-trigger"
                onClick={() => {
                  setPersonaMenuOpen((open) => !open);
                  setUserMenuOpen(false);
                }}
                aria-expanded={personaMenuOpen}
                aria-haspopup="menu"
                aria-label="Switch scenario profile"
              >
                <span className={`avatar avatar--${persona.accent} avatar--sm`}>{persona.initials}</span>
                <span>{persona.firstName}</span>
                <ChevronDown size={15} aria-hidden="true" />
              </button>
              {personaMenuOpen && (
                <>
                  <button
                    type="button"
                    className="menu-backdrop"
                    aria-label="Close profile switcher"
                    onClick={() => setPersonaMenuOpen(false)}
                  />
                  <div className="persona-menu" role="menu">
                    <span className="mini-label">SWITCH SCENARIO</span>
                    {profiles.map((item) => {
                      const score = calculateScore(item.accounts, item.inquiries).score;
                      return (
                        <button
                          key={item.id}
                          type="button"
                          role="menuitem"
                          className={`persona-menu-item ${item.id === persona.id ? 'is-active' : ''}`}
                          onClick={() => handleSelectPersona(item.id)}
                        >
                          <span className={`avatar avatar--${item.accent}`}>{item.initials}</span>
                          <span className="persona-menu-copy">
                            <strong>{item.name}</strong>
                            <small>{item.profileTag}</small>
                          </span>
                          <span className="persona-menu-score">{score}</span>
                        </button>
                      );
                    })}
                  </div>
                </>
              )}
            </div>

            <div className="user-menu-wrap">
              <button
                type="button"
                className="user-trigger"
                onClick={() => {
                  setUserMenuOpen((open) => !open);
                  setPersonaMenuOpen(false);
                }}
                aria-expanded={userMenuOpen}
                aria-haspopup="menu"
                aria-label="Account menu"
              >
                <span className="user-avatar">{initialsOf(user.fullName)}</span>
                <ChevronDown size={14} aria-hidden="true" />
              </button>
              {userMenuOpen && (
                <>
                  <button
                    type="button"
                    className="menu-backdrop"
                    aria-label="Close account menu"
                    onClick={() => setUserMenuOpen(false)}
                  />
                  <div className="persona-menu user-menu" role="menu">
                    <div className="user-menu-head">
                      <span className="user-avatar user-avatar--lg">{initialsOf(user.fullName)}</span>
                      <div>
                        <strong>{user.fullName}</strong>
                        <small>{user.email}</small>
                        <span className={`pill ${isAdmin ? 'pill--good' : 'pill--neutral'}`}>
                          {isAdmin ? 'Administrator' : 'Member'}
                        </span>
                      </div>
                    </div>
                    <button
                      type="button"
                      role="menuitem"
                      className={`persona-menu-item ${effectiveTab === 'account' ? 'is-active' : ''}`}
                      onClick={() => handleNavigate('account')}
                    >
                      <UserRound size={17} aria-hidden="true" />
                      <span className="persona-menu-copy">
                        <strong>Account &amp; usage</strong>
                        <small>KYC details, AI quota, security</small>
                      </span>
                    </button>
                    {isAdmin && (
                      <button
                        type="button"
                        role="menuitem"
                        className={`persona-menu-item ${effectiveTab === 'admin' ? 'is-active' : ''}`}
                        onClick={() => handleNavigate('admin')}
                      >
                        <ShieldCheck size={17} aria-hidden="true" />
                        <span className="persona-menu-copy">
                          <strong>Admin &amp; accounting</strong>
                          <small>Users, roles, audit ledger, AI spend</small>
                        </span>
                      </button>
                    )}
                    <div className="user-menu-divider" />
                    <button type="button" role="menuitem" className="persona-menu-item" onClick={onSignOut}>
                      <LogOut size={17} aria-hidden="true" />
                      <span className="persona-menu-copy">
                        <strong>Sign out</strong>
                        <small>End this session</small>
                      </span>
                    </button>
                  </div>
                </>
              )}
            </div>

            <button type="button" className="btn btn--ink btn--sm topbar-ask" onClick={() => handleNavigate('ask')}>
              <Sparkles size={15} aria-hidden="true" />
              Ask Sure
            </button>
          </div>
        </header>

        <main className="app-main">
          <div className="app-main-inner">
            <div className="tab-panel" key={`${persona.id}-${effectiveTab}`}>
              {effectiveTab === 'overview' && (
                <Overview persona={persona} today={today} guardPaid={guardPaid} onNavigate={handleNavigate} />
              )}
              {effectiveTab === 'simulator' && (
                <Simulator
                  persona={persona}
                  input={simInput}
                  onChange={setSimInput}
                  onOpenOffer={handleOpenOffer}
                  onNavigateToPlan={handleSimToPlan}
                />
              )}
              {effectiveTab === 'paydown' && (
                <PaydownPlan
                  persona={persona}
                  cash={paydownCash}
                  onCashChange={setPaydownCash}
                  onOpenOffer={handleOpenOffer}
                />
              )}
              {effectiveTab === 'guard' && (
                <StatementGuard
                  persona={persona}
                  today={today}
                  guardPaid={guardPaid}
                  onPay={handlePay}
                  onReset={handleResetCard}
                />
              )}
              {effectiveTab === 'audit' && (
                <ReportAudit persona={persona} session={audit} onSession={setAudit} notify={notify} />
              )}
              {effectiveTab === 'ask' && (
                <AskSure
                  persona={persona}
                  messages={messages}
                  onMessages={setMessages}
                  onCta={handleChatCta}
                  quota={user.quota}
                  onQuota={handleChatQuota}
                  onClear={() => void handleClearChat()}
                />
              )}
              {effectiveTab === 'account' && (
                <AccountScreen user={user} onUserChange={onUserChange} onSignOut={onSignOut} notify={notify} />
              )}
              {effectiveTab === 'admin' && isAdmin && (
                <AdminScreen notify={notify} currentUserId={user.id} />
              )}
            </div>

            <footer className="app-footer">
              <div className="app-footer-brand">
                <LogoMark size={22} />
                <span>
                  <strong>Sure Credit Co-Pilot</strong> · {isAdmin ? 'Admin workspace' : 'Secure member workspace'}
                </span>
              </div>
              <span>
                Demo scenarios only · No real bureau, lender or payment connection · Signed in as {user.email}
              </span>
            </footer>
          </div>
        </main>
      </div>

      <nav className="mobile-nav" aria-label="Primary">
        {MOBILE_NAV.map((item) => {
          const Icon = item.icon;
          const active = effectiveTab === item.id;
          const badge = item.id === 'guard' && mobileGuardCount > 0 ? mobileGuardCount : null;
          return (
            <button
              key={item.id}
              type="button"
              className={`mobile-nav-item ${active ? 'is-active' : ''}`}
              onClick={() => handleNavigate(item.id)}
              aria-current={active ? 'page' : undefined}
            >
              <span className="mobile-nav-icon">
                <Icon size={20} strokeWidth={1.9} aria-hidden="true" />
                {badge !== null && <i>{badge}</i>}
              </span>
              <span>{item.label}</span>
            </button>
          );
        })}
      </nav>

      {offer && <OfferModal persona={persona} goal={offer} onClose={() => setOffer(null)} />}
      <Toast message={toast} />

      {/* Screen-reader summary for the current statement-guard state. */}
      <span className="sr-only" aria-live="polite">
        {urgentGuardCount > 0
          ? `${urgentGuardCount} card${urgentGuardCount > 1 ? 's' : ''} need a statement-date paydown.`
          : 'No urgent statement-date paydowns.'}
      </span>
    </div>
  );
}

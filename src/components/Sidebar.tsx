import {
  BarChart3,
  CalendarClock,
  FileSearch,
  LayoutDashboard,
  ListChecks,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  UserRound,
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import type { Persona, TabId } from '../types';
import { calculateScore } from '../lib/creditEngine';
import { Brand } from './Logo';

interface NavItem {
  id: TabId;
  label: string;
  icon: LucideIcon;
}

export const NAV_ITEMS: NavItem[] = [
  { id: 'overview', label: 'Overview', icon: LayoutDashboard },
  { id: 'simulator', label: 'What-if Studio', icon: SlidersHorizontal },
  { id: 'paydown', label: 'Paydown Plan', icon: ListChecks },
  { id: 'guard', label: 'Statement Guard', icon: CalendarClock },
  { id: 'audit', label: 'Report Audit', icon: FileSearch },
  { id: 'ask', label: 'Ask Sure', icon: Sparkles },
];

interface SidebarProps {
  activeTab: TabId;
  personaId: string;
  personas: Persona[];
  guardCount: number;
  auditCount: number;
  isAdmin: boolean;
  onNavigate: (tab: TabId) => void;
  onSelectPersona: (id: string) => void;
}

export function Sidebar({
  activeTab,
  personaId,
  personas,
  guardCount,
  auditCount,
  isAdmin,
  onNavigate,
  onSelectPersona,
}: SidebarProps) {
  return (
    <aside className="sidebar">
      <div className="sidebar-glow" aria-hidden="true" />
      <div className="sidebar-top">
        <Brand light />
        <p className="sidebar-tagline">Make your credit worth something.</p>
      </div>

      <nav className="sidebar-nav" aria-label="Workspace">
        <span className="sidebar-label">Workspace</span>
        {NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          const active = activeTab === item.id;
          const badge =
            item.id === 'guard' ? (guardCount > 0 ? guardCount : null) : item.id === 'audit' && auditCount > 0 ? auditCount : null;
          return (
            <button
              key={item.id}
              className={`nav-item ${active ? 'nav-item--active' : ''}`}
              onClick={() => onNavigate(item.id)}
              aria-current={active ? 'page' : undefined}
            >
              <Icon size={18} strokeWidth={1.9} aria-hidden="true" />
              <span>{item.label}</span>
              {badge !== null && <span className="nav-badge">{badge}</span>}
            </button>
          );
        })}
      </nav>

      <div className="sidebar-personas">
        <span className="sidebar-label">Switch scenario</span>
        {personas.map((persona) => {
          const score = calculateScore(persona.accounts, persona.inquiries).score;
          const active = persona.id === personaId;
          return (
            <button
              key={persona.id}
              className={`persona-switch ${active ? 'persona-switch--active' : ''}`}
              onClick={() => onSelectPersona(persona.id)}
              aria-pressed={active}
            >
              <span className={`avatar avatar--${persona.accent}`}>{persona.initials}</span>
              <span className="persona-switch-text">
                <strong>{persona.name}</strong>
                <small>{persona.profileTag}</small>
              </span>
              <span className="persona-switch-score">{score}</span>
            </button>
          );
        })}
      </div>

      <nav className="sidebar-nav sidebar-nav--utility" aria-label="Account">
        <span className="sidebar-label">Account</span>
        <button
          className={`nav-item ${activeTab === 'account' ? 'nav-item--active' : ''}`}
          onClick={() => onNavigate('account')}
          aria-current={activeTab === 'account' ? 'page' : undefined}
        >
          <UserRound size={18} strokeWidth={1.9} aria-hidden="true" />
          <span>Account &amp; usage</span>
        </button>
        {isAdmin && (
          <button
            className={`nav-item ${activeTab === 'admin' ? 'nav-item--active' : ''}`}
            onClick={() => onNavigate('admin')}
            aria-current={activeTab === 'admin' ? 'page' : undefined}
          >
            <BarChart3 size={18} strokeWidth={1.9} aria-hidden="true" />
            <span>Accounting</span>
            <span className="nav-role">Admin</span>
          </button>
        )}
      </nav>

      <div className="sidebar-foot">
        <ShieldCheck size={15} aria-hidden="true" />
        <p>
          <strong>Secure by design.</strong> Your data lives in your protected account. PAN is encrypted; payments and
          bureau links are simulated.
        </p>
      </div>
    </aside>
  );
}

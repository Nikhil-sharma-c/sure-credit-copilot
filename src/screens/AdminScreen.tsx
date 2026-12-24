import { useCallback, useEffect, useMemo, useState } from 'react';
import { RefreshCw, ShieldCheck } from 'lucide-react';
import type { AdminAccounting, AdminEvent } from '../types';
import { ApiError, api } from '../lib/api';

interface AdminScreenProps {
  notify: (message: string) => void;
  currentUserId: string;
}

const CATEGORY_FILTERS = ['all', 'auth', 'security', 'chat', 'simulation', 'report', 'account', 'admin'] as const;

const CATEGORY_TONE: Record<string, string> = {
  auth: 'pill--good',
  account: 'pill--neutral',
  security: 'pill--warn',
  admin: 'pill--medium',
  chat: 'pill--neutral',
  simulation: 'pill--neutral',
  report: 'pill--neutral',
};

const formatDateTime = (value: string | null) =>
  value
    ? new Date(value).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })
    : '—';

const formatDay = (date: string) =>
  new Date(`${date}T00:00:00Z`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', timeZone: 'UTC' });

const usd = (value: number) => `$${value.toFixed(value > 0 && value < 1 ? 4 : 2)}`;

export function AdminScreen({ notify, currentUserId }: AdminScreenProps) {
  const [data, setData] = useState<AdminAccounting | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<(typeof CATEGORY_FILTERS)[number]>('all');
  const [busyId, setBusyId] = useState<string | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      const result = await api.admin.accounting();
      setData(result);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not load the accounting dashboard.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const updateUser = async (id: string, patch: { role?: 'user' | 'admin'; active?: boolean }, label: string) => {
    if (busyId) return;
    setBusyId(id);
    try {
      await api.admin.updateUser(id, patch);
      notify(label);
      await load();
    } catch (err) {
      notify(err instanceof ApiError ? err.message : 'Could not update this user.');
    } finally {
      setBusyId(null);
    }
  };

  const events = useMemo<AdminEvent[]>(
    () => (data?.recentEvents ?? []).filter((event) => filter === 'all' || event.category === filter),
    [data, filter],
  );
  const chartMax = useMemo(() => {
    const values = (data?.daily ?? []).map((day) => Math.max(1, day.chat + day.other));
    return Math.max(1, ...values);
  }, [data]);

  if (loading) {
    return (
      <div className="page admin">
        <header className="page-intro">
          <div>
            <span className="eyebrow">ADMIN · ACCOUNTING</span>
            <h1>
              Reading the ledger, <em>live from Atlas.</em>
            </h1>
          </div>
        </header>
        <div className="card admin-loading">Loading accounting data…</div>
      </div>
    );
  }

  if (!data) {
    return (
      <div className="page admin">
        <header className="page-intro">
          <div>
            <span className="eyebrow">ADMIN · ACCOUNTING</span>
            <h1>
              The ledger could not load. <em>Try again.</em>
            </h1>
          </div>
        </header>
        <div className="inline-error" role="alert">
          {error ?? 'Unknown error.'}
        </div>
        <button type="button" className="btn btn--ink btn--sm" onClick={() => void load()}>
          <RefreshCw size={14} aria-hidden="true" /> Retry
        </button>
      </div>
    );
  }

  const s = data.summary;

  return (
    <div className="page admin">
      <header className="page-intro">
        <div>
          <span className="eyebrow">ADMIN · ACCOUNTING</span>
          <h1>
            Every sign-in, token and rupee, <em>accounted for.</em>
          </h1>
        </div>
        <p className="page-intro-side">
          Authorization: administrator only. This view reads the audit ledger and usage meters for every account. No
          full PAN, password hash or question text is shown.
        </p>
      </header>

      <div className="admin-toolbar">
        <span className="pill pill--good">
          <ShieldCheck size={13} aria-hidden="true" /> Admin role verified
        </span>
        <span className="admin-updated">Updated {formatDateTime(data.generatedAt)}</span>
        <button type="button" className="btn btn--ghost btn--sm" onClick={() => void load()}>
          <RefreshCw size={14} aria-hidden="true" /> Refresh
        </button>
      </div>

      {error && (
        <div className="inline-error" role="alert">
          {error}
        </div>
      )}

      <section className="kpi-grid" aria-label="Accounting summary">
        <div className="kpi">
          <span className="mini-label">ACCOUNTS</span>
          <strong>{s.totalUsers}</strong>
          <small>
            {s.activeUsers} active · {s.adminUsers} admin · {s.demoUsers} demo
          </small>
        </div>
        <div className="kpi">
          <span className="mini-label">AI MESSAGES</span>
          <strong>{s.chatMessagesToday}</strong>
          <small>today · {s.chatMessagesTotal} all time</small>
        </div>
        <div className="kpi">
          <span className="mini-label">TOKENS</span>
          <strong>{s.promptTokens.toLocaleString('en-IN')}</strong>
          <small>in · {s.completionTokens.toLocaleString('en-IN')} out</small>
        </div>
        <div className="kpi kpi--accent">
          <span className="mini-label">ESTIMATED AI COST</span>
          <strong>{usd(s.estimatedCostUsd)}</strong>
          <small>
            at ${s.pricing.inputUsdPerMillion}/M in · ${s.pricing.outputUsdPerMillion}/M out
          </small>
        </div>
        <div className="kpi">
          <span className="mini-label">EVENTS · 24H</span>
          <strong>{s.eventsLast24h}</strong>
          <small>
            {s.loginsLast24h} sign-ins · {s.failedLoginsLast24h} failed · {s.deniedLast24h} denied
          </small>
        </div>
        <div className="kpi">
          <span className="mini-label">PRODUCT USE</span>
          <strong>{s.simulationsRun}</strong>
          <small>what-if runs · {s.reportsScanned} report scans</small>
        </div>
      </section>

      <div className="admin-mid">
        <section className="card admin-chart" aria-label="Activity over the last seven days">
          <div className="card-head">
            <div>
              <span className="mini-label">LAST 7 DAYS</span>
              <h3>Ledger activity</h3>
            </div>
            <span className="pill pill--neutral">{s.totalEvents} events total</span>
          </div>
          <div className="bar-chart" role="img" aria-label="Bar chart of audit events per day for the last seven days">
            {data.daily.map((day) => {
              const total = day.chat + day.other;
              return (
                <div className="bar-col" key={day.date}>
                  <span className="bar-value">{total}</span>
                  <div className="bar-track">
                    <div
                      className="bar-stack"
                      style={{ height: `${Math.max(total > 0 ? 6 : 0, (total / chartMax) * 100)}%` }}
                    >
                      <span className="bar-other" style={{ flex: day.other }} />
                      <span className="bar-chat" style={{ flex: day.chat }} />
                    </div>
                  </div>
                  <span className="bar-label">{formatDay(day.date)}</span>
                </div>
              );
            })}
          </div>
          <div className="bar-legend">
            <span>
              <i className="legend-dot legend-dot--lime" aria-hidden="true" /> AI chat
            </span>
            <span>
              <i className="legend-dot legend-dot--forest" aria-hidden="true" /> Other activity
            </span>
          </div>
          <div className="category-chips">
            {data.categoryBreakdown.map((row) => (
              <span className="category-chip" key={row.category}>
                {row.category} <strong>{row.count}</strong>
              </span>
            ))}
          </div>
        </section>

        <section className="card admin-users" aria-label="Users and limits">
          <div className="card-head">
            <div>
              <span className="mini-label">PEOPLE &amp; LIMITS</span>
              <h3>Accounts and authorization</h3>
            </div>
            <span className="pill pill--neutral">{data.users.length} accounts</span>
          </div>
          <div className="table-scroll">
            <table className="admin-table">
              <thead>
                <tr>
                  <th>Account</th>
                  <th>Role</th>
                  <th>Status</th>
                  <th>AI today</th>
                  <th>All-time AI</th>
                  <th>Tokens in / out</th>
                  <th>Est. cost</th>
                  <th>Last sign-in</th>
                </tr>
              </thead>
              <tbody>
                {data.users.map((row) => {
                  const isSelf = row.id === currentUserId;
                  const active = row.active !== false;
                  return (
                    <tr key={row.id}>
                      <td>
                        <div className="table-user">
                          <strong>{row.fullName}</strong>
                          <small>
                            {row.email}
                            {row.isDemo ? ' · demo' : ''}
                            {isSelf ? ' · you' : ''}
                          </small>
                        </div>
                      </td>
                      <td>
                        <select
                          className="role-select"
                          value={row.role}
                          disabled={isSelf || busyId === row.id}
                          aria-label={`Role for ${row.email}`}
                          onChange={(event) =>
                            void updateUser(
                              row.id,
                              { role: event.target.value as 'user' | 'admin' },
                              `${row.fullName} is now ${event.target.value === 'admin' ? 'an admin' : 'a member'}`,
                            )
                          }
                        >
                          <option value="user">User</option>
                          <option value="admin">Admin</option>
                        </select>
                      </td>
                      <td>
                        <button
                          type="button"
                          className={`status-toggle ${active ? 'is-active' : ''}`}
                          disabled={isSelf || busyId === row.id}
                          onClick={() =>
                            void updateUser(
                              row.id,
                              { active: !active },
                              `${row.fullName} ${active ? 'deactivated' : 'reactivated'}`,
                            )
                          }
                        >
                          {active ? 'Active' : 'Disabled'}
                        </button>
                      </td>
                      <td>
                        {row.usage.chatMessagesToday} / {row.quota.dailyLimit}
                      </td>
                      <td>{row.usage.chatMessagesTotal}</td>
                      <td>
                        {row.usage.promptTokens.toLocaleString('en-IN')} / {row.usage.completionTokens.toLocaleString('en-IN')}
                      </td>
                      <td>{usd(row.usage.estimatedCostUsd)}</td>
                      <td>{formatDateTime(row.lastLoginAt)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>
      </div>

      <section className="card admin-events" aria-label="Recent accounting events">
        <div className="card-head">
          <div>
            <span className="mini-label">AUDIT LEDGER</span>
            <h3>Recent events</h3>
          </div>
          <div className="filter-chips" role="group" aria-label="Filter events by category">
            {CATEGORY_FILTERS.map((category) => (
              <button
                key={category}
                type="button"
                className={`chip ${filter === category ? 'chip--active' : ''}`}
                onClick={() => setFilter(category)}
              >
                {category}
              </button>
            ))}
          </div>
        </div>
        {events.length === 0 ? (
          <p className="fineprint">No events in this category yet.</p>
        ) : (
          <ul className="ledger-list">
            {events.map((event) => (
              <li key={event.id}>
                <span className="ledger-time">{formatDateTime(event.createdAt)}</span>
                <span className={`pill ${CATEGORY_TONE[event.category] ?? 'pill--neutral'}`}>{event.category}</span>
                <div className="ledger-copy">
                  <strong>{event.summary || event.action}</strong>
                  <small>
                    {event.action}
                    {event.actorEmail ? ` · ${event.actorEmail}` : ''}
                    {event.ip ? ` · ${event.ip}` : ''}
                  </small>
                </div>
                <span className={`ledger-status ledger-status--${event.status}`}>{event.status}</span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

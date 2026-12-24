import { useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import { Activity, KeyRound, LogOut, Save, ShieldCheck } from 'lucide-react';
import type { User, UserEvent } from '../types';
import { ApiError, api } from '../lib/api';

interface AccountScreenProps {
  user: User;
  onUserChange: (user: User) => void;
  onSignOut: () => void;
  notify: (message: string) => void;
}

const formatDateTime = (value: string | null) =>
  value
    ? new Date(value).toLocaleString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' })
    : '—';

const usd = (value: number) => `$${value.toFixed(value > 0 && value < 0.01 ? 5 : 4)}`;

const CATEGORY_TONE: Record<string, string> = {
  auth: 'pill--good',
  account: 'pill--neutral',
  security: 'pill--warn',
  admin: 'pill--medium',
  chat: 'pill--neutral',
  simulation: 'pill--neutral',
  report: 'pill--neutral',
  profile: 'pill--neutral',
};

export function AccountScreen({ user, onUserChange, onSignOut, notify }: AccountScreenProps) {
  const [form, setForm] = useState({
    fullName: user.fullName,
    dob: user.dob,
    mobile: user.mobile,
    pan: '',
    addressLine1: user.addressLine1,
    addressLine2: user.addressLine2,
    addressLine3: user.addressLine3,
  });
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const [passwordForm, setPasswordForm] = useState({ currentPassword: '', newPassword: '' });
  const [passwordError, setPasswordError] = useState<string | null>(null);
  const [passwordBusy, setPasswordBusy] = useState(false);

  const [events, setEvents] = useState<UserEvent[]>([]);
  const [eventsLoading, setEventsLoading] = useState(true);

  useEffect(() => {
    setForm({
      fullName: user.fullName,
      dob: user.dob,
      mobile: user.mobile,
      pan: '',
      addressLine1: user.addressLine1,
      addressLine2: user.addressLine2,
      addressLine3: user.addressLine3,
    });
  }, [user.id]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    let active = true;
    api.me
      .activity()
      .then(({ events: list }) => {
        if (active) setEvents(list);
      })
      .catch(() => undefined)
      .finally(() => {
        if (active) setEventsLoading(false);
      });
    return () => {
      active = false;
    };
  }, [user.id]);

  const saveProfile = async (event: FormEvent) => {
    event.preventDefault();
    if (saving) return;
    setFormError(null);
    setFieldErrors({});
    setSaving(true);
    try {
      const payload: Parameters<typeof api.me.update>[0] = {
        fullName: form.fullName,
        dob: form.dob,
        mobile: form.mobile,
        addressLine1: form.addressLine1,
        addressLine2: form.addressLine2,
        addressLine3: form.addressLine3,
      };
      if (form.pan.trim()) payload.pan = form.pan.trim().toUpperCase();
      const { user: updated } = await api.me.update(payload);
      onUserChange(updated);
      setForm((prev) => ({ ...prev, pan: '' }));
      notify('Account details saved');
    } catch (error) {
      if (error instanceof ApiError) {
        setFormError(error.message);
        setFieldErrors(error.fields ?? {});
      } else {
        setFormError('Could not save your details. Try again.');
      }
    } finally {
      setSaving(false);
    }
  };

  const changePassword = async (event: FormEvent) => {
    event.preventDefault();
    if (passwordBusy) return;
    setPasswordError(null);
    setPasswordBusy(true);
    try {
      const result = await api.me.changePassword(passwordForm.currentPassword, passwordForm.newPassword);
      notify(result.message);
      onSignOut();
    } catch (error) {
      setPasswordError(error instanceof ApiError ? error.message : 'Could not change your password. Try again.');
    } finally {
      setPasswordBusy(false);
    }
  };

  const signOutEverywhere = async () => {
    try {
      await api.auth.logoutAll();
    } catch {
      // The local session is cleared either way.
    }
    notify('Signed out from all devices');
    onSignOut();
  };

  const quota = user.quota;
  const quotaPct = quota.dailyLimit > 0 ? Math.min(100, (quota.usedToday / quota.dailyLimit) * 100) : 0;

  return (
    <div className="page account">
      <header className="page-intro">
        <div>
          <span className="eyebrow">ACCOUNT &amp; SECURITY</span>
          <h1>
            Your details, <em>protected.</em>
          </h1>
        </div>
        <p className="page-intro-side">
          Signed in as {user.email}. PAN is encrypted with AES-256-GCM and only ever shown masked. Email is your
          sign-in identity and cannot be changed here.
        </p>
      </header>

      <div className="account-grid">
        <section className="card settings-card" aria-label="Personal details">
          <div className="card-head">
            <div>
              <span className="mini-label">KYC DETAILS</span>
              <h3>Personal information</h3>
            </div>
            <span className={`pill ${user.role === 'admin' ? 'pill--good' : 'pill--neutral'}`}>
              {user.role === 'admin' ? 'Administrator' : 'Member'}
            </span>
          </div>

          {formError && (
            <div className="auth-alert" role="alert">
              {formError}
            </div>
          )}

          <form className="auth-form" onSubmit={(event) => void saveProfile(event)} noValidate>
            <div className="form-grid">
              <label className="field form-span-2">
                <span>
                  Full name <b aria-hidden="true">*</b>
                </span>
                <input
                  className={`auth-input ${fieldErrors.fullName ? 'has-error' : ''}`}
                  type="text"
                  value={form.fullName}
                  onChange={(event) => setForm((prev) => ({ ...prev, fullName: event.target.value }))}
                  required
                />
                {fieldErrors.fullName && <span className="field-error">{fieldErrors.fullName}</span>}
              </label>

              <label className="field form-span-2">
                <span>Email (sign-in identity)</span>
                <input className="auth-input" type="email" value={user.email} readOnly disabled />
              </label>

              <label className="field">
                <span>
                  Date of birth <b aria-hidden="true">*</b>
                </span>
                <input
                  className={`auth-input ${fieldErrors.dob ? 'has-error' : ''}`}
                  type="date"
                  value={form.dob}
                  onChange={(event) => setForm((prev) => ({ ...prev, dob: event.target.value }))}
                  required
                />
                {fieldErrors.dob && <span className="field-error">{fieldErrors.dob}</span>}
              </label>

              <label className="field">
                <span>
                  Mobile number <b aria-hidden="true">*</b>
                </span>
                <input
                  className={`auth-input ${fieldErrors.mobile ? 'has-error' : ''}`}
                  type="tel"
                  inputMode="numeric"
                  value={form.mobile}
                  onChange={(event) => setForm((prev) => ({ ...prev, mobile: event.target.value }))}
                  required
                />
                {fieldErrors.mobile && <span className="field-error">{fieldErrors.mobile}</span>}
              </label>

              <label className="field form-span-2">
                <span>PAN</span>
                <input
                  className={`auth-input auth-input--mono ${fieldErrors.pan ? 'has-error' : ''}`}
                  type="text"
                  placeholder={`Current: ${user.panMasked} — enter a new PAN to replace it`}
                  maxLength={10}
                  value={form.pan}
                  onChange={(event) => setForm((prev) => ({ ...prev, pan: event.target.value.toUpperCase() }))}
                  autoComplete="off"
                />
                {fieldErrors.pan ? (
                  <span className="field-error">{fieldErrors.pan}</span>
                ) : (
                  <small className="field-hint">Leave blank to keep the current PAN. Encrypted before it is stored.</small>
                )}
              </label>

              <label className="field form-span-2">
                <span>
                  Address line 1 <b aria-hidden="true">*</b>
                </span>
                <input
                  className={`auth-input ${fieldErrors.addressLine1 ? 'has-error' : ''}`}
                  type="text"
                  value={form.addressLine1}
                  onChange={(event) => setForm((prev) => ({ ...prev, addressLine1: event.target.value }))}
                  required
                />
                {fieldErrors.addressLine1 && <span className="field-error">{fieldErrors.addressLine1}</span>}
              </label>

              <label className="field">
                <span>Address line 2 (optional)</span>
                <input
                  className={`auth-input ${fieldErrors.addressLine2 ? 'has-error' : ''}`}
                  type="text"
                  value={form.addressLine2}
                  onChange={(event) => setForm((prev) => ({ ...prev, addressLine2: event.target.value }))}
                />
                {fieldErrors.addressLine2 && <span className="field-error">{fieldErrors.addressLine2}</span>}
              </label>

              <label className="field">
                <span>Address line 3 (optional)</span>
                <input
                  className={`auth-input ${fieldErrors.addressLine3 ? 'has-error' : ''}`}
                  type="text"
                  value={form.addressLine3}
                  onChange={(event) => setForm((prev) => ({ ...prev, addressLine3: event.target.value }))}
                />
                {fieldErrors.addressLine3 && <span className="field-error">{fieldErrors.addressLine3}</span>}
              </label>
            </div>

            <button className="btn btn--ink auth-submit" type="submit" disabled={saving}>
              <Save size={15} aria-hidden="true" />
              {saving ? 'Saving…' : 'Save changes'}
            </button>
          </form>
        </section>

        <div className="account-side">
          <section className="card usage-card" aria-label="AI usage and accounting">
            <div className="card-head">
              <div>
                <span className="mini-label">YOUR ACCOUNTING</span>
                <h3>AI usage today</h3>
              </div>
              <span className="pill pill--neutral">
                {quota.usedToday} / {quota.dailyLimit}
              </span>
            </div>
            <div className="quota-bar" aria-hidden="true">
              <span style={{ width: `${quotaPct}%` }} />
            </div>
            <p className="fineprint">
              {quota.remaining} live AI {quota.remaining === 1 ? 'message' : 'messages'} left today. The limit resets at
              00:00 UTC.
            </p>
            <div className="usage-rows">
              <div>
                <span>AI messages (all time)</span>
                <strong>{user.usage.chatMessagesTotal}</strong>
              </div>
              <div>
                <span>Tokens in / out</span>
                <strong>
                  {user.usage.promptTokens.toLocaleString('en-IN')} / {user.usage.completionTokens.toLocaleString('en-IN')}
                </strong>
              </div>
              <div>
                <span>Estimated AI cost</span>
                <strong>{usd(user.usage.estimatedCostUsd)}</strong>
              </div>
              <div>
                <span>What-if simulations</span>
                <strong>{user.usage.simulationsRun}</strong>
              </div>
              <div>
                <span>Report scans</span>
                <strong>{user.usage.reportsScanned}</strong>
              </div>
              <div>
                <span>Member since</span>
                <strong>{formatDateTime(user.createdAt)}</strong>
              </div>
              <div>
                <span>Last sign-in</span>
                <strong>{formatDateTime(user.lastLoginAt)}</strong>
              </div>
            </div>
          </section>

          <section className="card activity-card" aria-label="Recent account activity">
            <div className="card-head">
              <div>
                <span className="mini-label">SECURITY LEDGER</span>
                <h3>Recent activity</h3>
              </div>
              <Activity size={18} aria-hidden="true" />
            </div>
            {eventsLoading ? (
              <p className="fineprint">Loading your activity…</p>
            ) : events.length === 0 ? (
              <p className="fineprint">No activity recorded yet.</p>
            ) : (
              <ul className="event-list">
                {events.map((event) => (
                  <li key={event.id}>
                    <span className={`pill ${CATEGORY_TONE[event.category] ?? 'pill--neutral'}`}>{event.category}</span>
                    <div>
                      <strong>{event.summary || event.action}</strong>
                      <small>
                        {formatDateTime(event.createdAt)}
                        {event.status !== 'success' ? ` · ${event.status}` : ''}
                      </small>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section className="card security-card" aria-label="Password and sessions">
            <div className="card-head">
              <div>
                <span className="mini-label">SESSIONS</span>
                <h3>Password &amp; devices</h3>
              </div>
              <ShieldCheck size={18} aria-hidden="true" />
            </div>
            {passwordError && (
              <div className="auth-alert" role="alert">
                {passwordError}
              </div>
            )}
            <form className="stack-form" onSubmit={(event) => void changePassword(event)} noValidate>
              <label className="field">
                <span>Current password</span>
                <input
                  className="auth-input"
                  type="password"
                  autoComplete="current-password"
                  value={passwordForm.currentPassword}
                  onChange={(event) => setPasswordForm((prev) => ({ ...prev, currentPassword: event.target.value }))}
                  required
                />
              </label>
              <label className="field">
                <span>New password</span>
                <input
                  className="auth-input"
                  type="password"
                  autoComplete="new-password"
                  placeholder="8+ characters, letter and number"
                  value={passwordForm.newPassword}
                  onChange={(event) => setPasswordForm((prev) => ({ ...prev, newPassword: event.target.value }))}
                  required
                />
              </label>
              <button className="btn btn--ghost btn--sm" type="submit" disabled={passwordBusy}>
                <KeyRound size={14} aria-hidden="true" />
                {passwordBusy ? 'Updating…' : 'Change password'}
              </button>
              <p className="fineprint">Changing your password signs out every device, including this one.</p>
            </form>
            <div className="security-divider" />
            <button type="button" className="btn btn--ghost btn--sm" onClick={() => void signOutEverywhere()}>
              <LogOut size={14} aria-hidden="true" />
              Sign out of all devices
            </button>
          </section>
        </div>
      </div>
    </div>
  );
}

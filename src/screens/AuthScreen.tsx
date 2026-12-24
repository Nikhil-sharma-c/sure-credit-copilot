import { useState } from 'react';
import type { FormEvent } from 'react';
import { ArrowRight, Database, ShieldCheck, Sparkles } from 'lucide-react';
import type { RegisterPayload } from '../types';
import { ApiError } from '../lib/api';
import { Brand } from '../components/Logo';

export const DEMO_PASSWORD = 'SureDemo#2026';

const DEMO_ACCOUNTS = [
  { name: 'Arjun Mehta', email: 'arjun@sure.demo', note: '719 → 750 · home loan refinance' },
  { name: 'Riya Kapoor', email: 'riya@sure.demo', note: '642 → 700 · overdue and card fix' },
  { name: 'Vikram Shah', email: 'vikram@sure.demo', note: '758 → 780 · ghost loan audit' },
  { name: 'Meera Nair', email: 'meera@sure.demo', note: '450 · 65 DPD loan and 90% card' },
  { name: 'Rohit Verma', email: 'rohit@sure.demo', note: '500 · 36 DPD loan and maxed card' },
  { name: 'Farhan Ali', email: 'farhan@sure.demo', note: '345 · two charged-off cards' },
  { name: 'Ananya Rao', email: 'ananya@sure.demo', note: 'New to credit · score 0' },
  { name: 'Sure Admin', email: 'admin@sure.demo', note: 'Accounting ledger and user roles' },
];

interface AuthScreenProps {
  onLogin: (email: string, password: string) => Promise<void>;
  onRegister: (payload: RegisterPayload) => Promise<void>;
  notice?: string | null;
}

type Mode = 'login' | 'register';

const EMPTY_REGISTER = {
  fullName: '',
  email: '',
  password: '',
  dob: '',
  mobile: '',
  pan: '',
  addressLine1: '',
  addressLine2: '',
  addressLine3: '',
};

function FieldError({ message }: { message?: string }) {
  if (!message) return null;
  return <span className="field-error">{message}</span>;
}

export function AuthScreen({ onLogin, onRegister, notice }: AuthScreenProps) {
  const [mode, setMode] = useState<Mode>('login');
  const [loginForm, setLoginForm] = useState({ email: '', password: '' });
  const [registerForm, setRegisterForm] = useState(EMPTY_REGISTER);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const switchMode = (next: Mode) => {
    setMode(next);
    setFieldErrors({});
    setFormError(null);
  };

  const handleError = (error: unknown) => {
    if (error instanceof ApiError) {
      setFormError(error.message);
      setFieldErrors(error.fields ?? {});
    } else {
      setFormError('Something went wrong. Try again.');
    }
  };

  const submitLogin = async (email: string, password: string, busyKey = 'form') => {
    if (busy) return;
    setFormError(null);
    setFieldErrors({});
    setBusy(busyKey);
    try {
      await onLogin(email.trim(), password);
    } catch (error) {
      handleError(error);
      if (busyKey !== 'form') setMode('login');
    } finally {
      setBusy(null);
    }
  };

  const onSubmitLogin = (event: FormEvent) => {
    event.preventDefault();
    void submitLogin(loginForm.email, loginForm.password);
  };

  const onSubmitRegister = async (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    setFormError(null);
    setFieldErrors({});
    setBusy('form');
    try {
      await onRegister({
        ...registerForm,
        email: registerForm.email.trim(),
        pan: registerForm.pan.trim().toUpperCase(),
      });
    } catch (error) {
      handleError(error);
    } finally {
      setBusy(null);
    }
  };

  const setRegister = (key: keyof typeof EMPTY_REGISTER, value: string) => {
    setRegisterForm((prev) => ({ ...prev, [key]: value }));
    if (fieldErrors[key]) {
      setFieldErrors((prev) => {
        const next = { ...prev };
        delete next[key];
        return next;
      });
    }
  };

  const loginBusy = busy === 'form';
  const demoBusy = busy !== null && busy !== 'form';

  return (
    <div className="auth-shell">
      <aside className="auth-art">
        <div className="auth-art-glow" aria-hidden="true" />
        <div className="auth-art-top">
          <Brand light />
          <p className="auth-art-tag">Make your credit worth something.</p>
          <h1>
            Your score is only useful if it <em>lowers a payment.</em>
          </h1>
          <p className="auth-art-lede">
            Sure Credit Co-Pilot turns credit improvements into cheaper EMIs, statement-date protection and a cleaner
            bureau report. Sign in to your own protected workspace.
          </p>
          <ul className="auth-points">
            <li>
              <span className="auth-point-icon">
                <ShieldCheck size={17} aria-hidden="true" />
              </span>
              <span>
                <strong>AAA security.</strong> Bcrypt passwords, rotating JWT sessions, AES-256 encrypted PAN and
                role-based access.
              </span>
            </li>
            <li>
              <span className="auth-point-icon">
                <Sparkles size={17} aria-hidden="true" />
              </span>
              <span>
                <strong>Live AI co-pilot.</strong> Gemini with a LangGraph tool agent that reads only your numbers.
              </span>
            </li>
            <li>
              <span className="auth-point-icon">
                <Database size={17} aria-hidden="true" />
              </span>
              <span>
                <strong>Accounting built in.</strong> Every sign-in, AI message, token and rupee of usage is recorded.
              </span>
            </li>
          </ul>
        </div>

        <div className="auth-demo">
          <span className="mini-label">DEMO ACCOUNTS · PASSWORD {DEMO_PASSWORD}</span>
          <div className="auth-demo-grid">
            {DEMO_ACCOUNTS.map((account) => (
              <button
                key={account.email}
                type="button"
                className="auth-demo-card"
                onClick={() => void submitLogin(account.email, DEMO_PASSWORD, account.email)}
                disabled={demoBusy}
              >
                <strong>{demoBusy && busy === account.email ? 'Signing in…' : account.name}</strong>
                <small>{account.email}</small>
                <em>{account.note}</em>
                <ArrowRight size={14} aria-hidden="true" />
              </button>
            ))}
          </div>
        </div>
      </aside>

      <main className="auth-panel">
        <div className={`auth-card ${mode === 'register' ? 'auth-card--wide' : ''}`}>
          <div className="auth-mobile-brand">
            <Brand />
          </div>

          {notice && (
            <div className="auth-notice" role="status">
              {notice}
            </div>
          )}

          <div className="auth-tabs" role="tablist" aria-label="Sign in or create an account">
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'login'}
              className={`auth-tab ${mode === 'login' ? 'is-active' : ''}`}
              onClick={() => switchMode('login')}
            >
              Sign in
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'register'}
              className={`auth-tab ${mode === 'register' ? 'is-active' : ''}`}
              onClick={() => switchMode('register')}
            >
              Create account
            </button>
          </div>

          {formError && (
            <div className="auth-alert" role="alert">
              {formError}
            </div>
          )}

          {mode === 'login' ? (
            <>
              <div className="auth-card-head">
                <h2>
                  Welcome back. <em>Pick up where you left off.</em>
                </h2>
                <p>Use a demo account on the left, or sign in with your own email.</p>
              </div>
              <form className="auth-form" onSubmit={onSubmitLogin} noValidate>
                <label className="field">
                  <span>Email</span>
                  <input
                    className={`auth-input ${fieldErrors.email ? 'has-error' : ''}`}
                    type="email"
                    name="email"
                    autoComplete="email"
                    placeholder="you@example.com"
                    value={loginForm.email}
                    onChange={(event) => setLoginForm((prev) => ({ ...prev, email: event.target.value }))}
                    required
                    aria-invalid={Boolean(fieldErrors.email)}
                  />
                  <FieldError message={fieldErrors.email} />
                </label>
                <label className="field">
                  <span>Password</span>
                  <input
                    className={`auth-input ${fieldErrors.password ? 'has-error' : ''}`}
                    type="password"
                    name="password"
                    autoComplete="current-password"
                    placeholder="Your password"
                    value={loginForm.password}
                    onChange={(event) => setLoginForm((prev) => ({ ...prev, password: event.target.value }))}
                    required
                    aria-invalid={Boolean(fieldErrors.password)}
                  />
                  <FieldError message={fieldErrors.password} />
                </label>
                <button className="btn btn--ink btn--block auth-submit" type="submit" disabled={busy !== null}>
                  {loginBusy ? 'Signing in…' : 'Sign in securely'}
                  {!loginBusy && <ArrowRight size={16} aria-hidden="true" />}
                </button>
              </form>
              <p className="auth-fineprint">
                Protected by an httpOnly refresh cookie, short-lived access tokens and account lockout after five
                failed attempts.
              </p>
            </>
          ) : (
            <>
              <div className="auth-card-head">
                <h2>
                  Open your workspace. <em>Three scenarios included.</em>
                </h2>
                <p>
                  PAN is stored encrypted and shown masked. Email cannot be changed after sign-up. Fields marked *
                  are required.
                </p>
              </div>
              <form className="auth-form" onSubmit={(event) => void onSubmitRegister(event)} noValidate>
                <div className="form-grid">
                  <label className="field form-span-2">
                    <span>
                      Full name <b aria-hidden="true">*</b>
                    </span>
                    <input
                      className={`auth-input ${fieldErrors.fullName ? 'has-error' : ''}`}
                      type="text"
                      name="fullName"
                      autoComplete="name"
                      placeholder="As printed on your PAN"
                      value={registerForm.fullName}
                      onChange={(event) => setRegister('fullName', event.target.value)}
                      required
                      aria-invalid={Boolean(fieldErrors.fullName)}
                    />
                    <FieldError message={fieldErrors.fullName} />
                  </label>

                  <label className="field form-span-2">
                    <span>
                      Email <b aria-hidden="true">*</b>
                    </span>
                    <input
                      className={`auth-input ${fieldErrors.email ? 'has-error' : ''}`}
                      type="email"
                      name="email"
                      autoComplete="email"
                      placeholder="you@example.com"
                      value={registerForm.email}
                      onChange={(event) => setRegister('email', event.target.value)}
                      required
                      aria-invalid={Boolean(fieldErrors.email)}
                    />
                    <FieldError message={fieldErrors.email} />
                  </label>

                  <label className="field form-span-2">
                    <span>
                      Password <b aria-hidden="true">*</b>
                    </span>
                    <input
                      className={`auth-input ${fieldErrors.password ? 'has-error' : ''}`}
                      type="password"
                      name="password"
                      autoComplete="new-password"
                      placeholder="At least 8 characters, with a letter and a number"
                      value={registerForm.password}
                      onChange={(event) => setRegister('password', event.target.value)}
                      required
                      minLength={8}
                      aria-invalid={Boolean(fieldErrors.password)}
                    />
                    <FieldError message={fieldErrors.password} />
                  </label>

                  <label className="field">
                    <span>
                      Date of birth <b aria-hidden="true">*</b>
                    </span>
                    <input
                      className={`auth-input ${fieldErrors.dob ? 'has-error' : ''}`}
                      type="date"
                      name="dob"
                      autoComplete="bday"
                      value={registerForm.dob}
                      onChange={(event) => setRegister('dob', event.target.value)}
                      required
                      aria-invalid={Boolean(fieldErrors.dob)}
                    />
                    <FieldError message={fieldErrors.dob} />
                  </label>

                  <label className="field">
                    <span>
                      Mobile number <b aria-hidden="true">*</b>
                    </span>
                    <input
                      className={`auth-input ${fieldErrors.mobile ? 'has-error' : ''}`}
                      type="tel"
                      name="mobile"
                      autoComplete="tel"
                      inputMode="numeric"
                      placeholder="10-digit Indian mobile"
                      value={registerForm.mobile}
                      onChange={(event) => setRegister('mobile', event.target.value)}
                      required
                      aria-invalid={Boolean(fieldErrors.mobile)}
                    />
                    <FieldError message={fieldErrors.mobile} />
                  </label>

                  <label className="field form-span-2">
                    <span>
                      PAN <b aria-hidden="true">*</b>
                    </span>
                    <input
                      className={`auth-input auth-input--mono ${fieldErrors.pan ? 'has-error' : ''}`}
                      type="text"
                      name="pan"
                      autoComplete="off"
                      placeholder="ABCDE1234F"
                      maxLength={10}
                      value={registerForm.pan}
                      onChange={(event) => setRegister('pan', event.target.value.toUpperCase())}
                      required
                      aria-invalid={Boolean(fieldErrors.pan)}
                    />
                    <FieldError message={fieldErrors.pan} />
                    {!fieldErrors.pan && <small className="field-hint">10 characters. The 4th letter is P for an individual.</small>}
                  </label>

                  <label className="field form-span-2">
                    <span>
                      Address line 1 <b aria-hidden="true">*</b>
                    </span>
                    <input
                      className={`auth-input ${fieldErrors.addressLine1 ? 'has-error' : ''}`}
                      type="text"
                      name="addressLine1"
                      autoComplete="address-line1"
                      placeholder="Flat / house number, building, street"
                      value={registerForm.addressLine1}
                      onChange={(event) => setRegister('addressLine1', event.target.value)}
                      required
                      aria-invalid={Boolean(fieldErrors.addressLine1)}
                    />
                    <FieldError message={fieldErrors.addressLine1} />
                  </label>

                  <label className="field">
                    <span>Address line 2 (optional)</span>
                    <input
                      className={`auth-input ${fieldErrors.addressLine2 ? 'has-error' : ''}`}
                      type="text"
                      name="addressLine2"
                      autoComplete="address-line2"
                      placeholder="Area, landmark"
                      value={registerForm.addressLine2}
                      onChange={(event) => setRegister('addressLine2', event.target.value)}
                    />
                    <FieldError message={fieldErrors.addressLine2} />
                  </label>

                  <label className="field">
                    <span>Address line 3 (optional)</span>
                    <input
                      className={`auth-input ${fieldErrors.addressLine3 ? 'has-error' : ''}`}
                      type="text"
                      name="addressLine3"
                      autoComplete="address-line3"
                      placeholder="City, state, PIN"
                      value={registerForm.addressLine3}
                      onChange={(event) => setRegister('addressLine3', event.target.value)}
                    />
                    <FieldError message={fieldErrors.addressLine3} />
                  </label>
                </div>

                <button className="btn btn--ink btn--block auth-submit" type="submit" disabled={busy !== null}>
                  {busy === 'form' ? 'Creating your workspace…' : 'Create secure account'}
                  {busy !== 'form' && <ArrowRight size={16} aria-hidden="true" />}
                </button>
              </form>
              <p className="auth-fineprint">
                Your account starts with three sample credit scenarios, owned only by you. You can switch between them
                inside the workspace.
              </p>
            </>
          )}
        </div>
        <p className="auth-foot">Demo prototype · No real bureau, lender or payment connection.</p>
      </main>
    </div>
  );
}

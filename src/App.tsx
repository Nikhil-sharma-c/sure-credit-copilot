import { useCallback, useEffect, useState } from 'react';
import type { AuthResponse, Persona, User } from './types';
import { api, refreshSession, setAccessToken, setSessionExpiredHandler } from './lib/api';
import { AuthScreen } from './screens/AuthScreen';
import { Workspace } from './Workspace';
import { LogoMark } from './components/Logo';

type SessionState =
  | { status: 'loading' }
  | { status: 'guest' }
  | { status: 'authed'; user: User; profiles: Persona[] };

export default function App() {
  const [session, setSession] = useState<SessionState>({ status: 'loading' });
  const [notice, setNotice] = useState<string | null>(null);

  // On first load, try the httpOnly refresh cookie. If it works, restore the workspace.
  useEffect(() => {
    let active = true;
    (async () => {
      const refreshed = await refreshSession();
      if (!refreshed) {
        if (active) setSession({ status: 'guest' });
        return;
      }
      try {
        const [{ user }, { profiles }] = await Promise.all([api.me.get(), api.profiles.list()]);
        if (active) setSession({ status: 'authed', user, profiles });
      } catch {
        setAccessToken(null);
        if (active) setSession({ status: 'guest' });
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    setSessionExpiredHandler(() => {
      setSession((previous) => {
        if (previous.status !== 'authed') return previous;
        setNotice('Your session expired. Sign in again.');
        return { status: 'guest' };
      });
    });
    return () => setSessionExpiredHandler(null);
  }, []);

  const handleAuthenticated = useCallback((data: AuthResponse) => {
    setAccessToken(data.accessToken);
    setNotice(null);
    setSession({ status: 'authed', user: data.user, profiles: data.profiles });
  }, []);

  const handleLogin = useCallback(
    async (email: string, password: string) => {
      handleAuthenticated(await api.auth.login(email, password));
    },
    [handleAuthenticated],
  );

  const handleRegister = useCallback(
    async (payload: Parameters<typeof api.auth.register>[0]) => {
      handleAuthenticated(await api.auth.register(payload));
    },
    [handleAuthenticated],
  );

  const handleUserChange = useCallback((user: User) => {
    setSession((previous) => (previous.status === 'authed' ? { ...previous, user } : previous));
  }, []);

  const handleSignOut = useCallback(async () => {
    try {
      await api.auth.logout();
    } catch {
      // The cookie may already be gone; clear the local session either way.
    }
    setAccessToken(null);
    setSession({ status: 'guest' });
    setNotice('You have signed out.');
  }, []);

  if (session.status === 'loading') {
    return (
      <div className="auth-splash" role="status" aria-live="polite">
        <LogoMark size={46} />
        <strong>Sure Credit Co-Pilot</strong>
        <span>Unlocking your secure workspace…</span>
      </div>
    );
  }

  if (session.status === 'guest') {
    return <AuthScreen onLogin={handleLogin} onRegister={handleRegister} notice={notice} />;
  }

  return (
    <Workspace
      user={session.user}
      profiles={session.profiles}
      onUserChange={handleUserChange}
      onSignOut={() => void handleSignOut()}
    />
  );
}

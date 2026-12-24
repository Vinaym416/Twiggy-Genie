import { useEffect, useRef, useState } from 'react';
import { accountApi } from '@/lib/api';

// Presentation controller only: the external Node service verifies every session.
export function useAccountApi({ enabled = true, api = accountApi, onSessionChange } = {}) {
  const [auth, setAuth] = useState({ status: enabled && api.configured ? 'loading' : 'anonymous', user: null });
  const [profile, setProfile] = useState(null);
  const [needsProfile, setNeedsProfile] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const locked = useRef(false);
  const sessionVersion = useRef(0);
  const change = useRef(onSessionChange); change.current = onSessionChange;
  const adopt = session => {
    sessionVersion.current++;
    setAuth({ status: session.user ? 'authenticated' : 'anonymous', user: session.user, needsProfile: session.needsProfile });
    setProfile(session.profile); setNeedsProfile(session.needsProfile);
    change.current?.();
  };
  useEffect(() => {
    if (!enabled || !api.configured) return;
    const controller = new AbortController();
    const version = sessionVersion.current;
    api.session(controller.signal).then(session => {
      if (!controller.signal.aborted && version === sessionVersion.current) {
        setAuth({ status: session.user ? 'authenticated' : 'anonymous', user: session.user, needsProfile: session.needsProfile });
        setProfile(session.profile); setNeedsProfile(session.needsProfile);
      }
    }).catch(err => {
      if (!controller.signal.aborted && version === sessionVersion.current) { setAuth({ status: 'anonymous', user: null }); setError(err.message); }
    });
    return () => controller.abort();
  }, [enabled, api]);
  const run = async operation => {
    if (locked.current) return false;
    locked.current = true; sessionVersion.current++; setBusy(true); setError('');
    try { await operation(); return true; }
    catch (err) {
      if (err.status === 401) adopt({ user: null, profile: null, needsProfile: false });
      setError(err.message); return false;
    }
    finally { locked.current = false; setBusy(false); }
  };
  const enter = (method, details) => run(async () => {
    const session = await api[method](details);
    if (!session.user) throw new Error(method === 'register'
      ? 'Registration was accepted, but no active session was confirmed. Complete any verification required by your service, then sign in.'
      : 'No active session was confirmed. Check that your service sets a session cookie.');
    adopt(session);
  });
  return {
    auth, profile, needsProfile, busy, error,
    actions: {
      login: details => enter('login', details),
      signup: details => enter('register', details),
      logout: () => run(async () => { await api.logout(); adopt({ user: null, profile: null, needsProfile: false }); }),
      saveProfile: next => run(async () => {
        const session = await api.saveProfile(next);
        if (!session.user) { adopt(session); throw new Error('Your session has expired. Please sign in again.'); }
        adopt(session);
      }),
    },
  };
}
import { createContext, useContext, useEffect, useState } from 'react';
import { api, isDemo } from './api.js';

const AuthCtx = createContext(null);

// Admins log in with email/password. Players get an anonymous session when they create their
// account; that session is not a "user" for the admin UI, but its uid marks which account is theirs.
export function AuthProvider({ children }) {
  const [session, setSession] = useState(null);
  const [ready, setReady] = useState(false);

  useEffect(
    () =>
      api.onAuth((u) => {
        setSession(u);
        setReady(true);
      }),
    []
  );

  const user = session && !session.isAnonymous ? session : null;
  let deviceUid = session?.uid || null;
  if (isDemo && !session) {
    // demo mode: a fixed id per browser stands in for the anonymous session
    try {
      deviceUid = localStorage.getItem('eft_demo_device');
      if (!deviceUid) {
        deviceUid = `device-${Math.random().toString(36).slice(2, 10)}`;
        localStorage.setItem('eft_demo_device', deviceUid);
      }
    } catch {
      deviceUid = null;
    }
  }

  const value = {
    user,
    ready,
    deviceUid,
    isAdmin: !!user?.isAdmin,
    login: (username, password) => api.login(username, password),
    logout: () => api.logout(),
  };
  return <AuthCtx.Provider value={value}>{children}</AuthCtx.Provider>;
}

export const useAuth = () => useContext(AuthCtx);

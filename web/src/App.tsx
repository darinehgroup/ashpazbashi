import { useEffect, useRef, useState } from 'react';
import type { SessionInfo } from '../../core/api.ts';
import { type Failure, onUnauthorized, send } from './api.ts';
import { replaceHash, useHash } from './hooks.ts';
import { parseRoute, TAB_PATHS } from './route.ts';
import { Loading } from './screens/Loading.tsx';
import { Setup } from './screens/Setup.tsx';
import { Shell } from './screens/Shell.tsx';
import { type HomeState, SignedOut } from './screens/SignedOut.tsx';

type Session =
  | { kind: 'loading'; failure: Failure | null }
  | { kind: 'out'; home: HomeState; loggedOut: boolean }
  | { kind: 'in'; info: SessionInfo; created: boolean };

export function App() {
  const [session, setSession] = useState<Session>({ kind: 'loading', failure: null });
  const route = parseRoute(useHash());
  // Counts the changes, so that a late answer cannot overwrite a newer state.
  const version = useRef(0);

  function change(next: Session) {
    version.current += 1;
    setSession(next);
  }

  /** Asks the server who this device is. */
  async function load(onFailure: (failure: Failure) => Session) {
    const asked = ++version.current;
    const result = await send<SessionInfo>('/api/session');
    if (asked !== version.current) return;
    if (result.ok) change({ kind: 'in', info: result.data, created: false });
    else if (result.failure.status === 401) {
      change({ kind: 'out', home: result.failure.setupNeeded ? 'none' : 'exists', loggedOut: false });
    } else change(onFailure(result.failure));
  }

  function start() {
    change({ kind: 'loading', failure: null });
    void load((failure) => ({ kind: 'loading', failure }));
  }

  function recheckHome() {
    change({ kind: 'out', home: 'checking', loggedOut: false });
    void load(() => ({ kind: 'out', home: 'unknown', loggedOut: false }));
  }

  useEffect(() => {
    onUnauthorized(recheckHome);
    start();
  }, []);

  // Coming back to the app: the session may have ended in the meantime, e.g. in another tab.
  const signedIn = session.kind === 'in';
  useEffect(() => {
    if (!signedIn) return;
    async function revalidate() {
      if (document.visibilityState !== 'visible') return;
      const asked = version.current;
      const result = await send<SessionInfo>('/api/session');
      if (asked !== version.current) return;
      if (result.ok) setSession((old) => (old.kind === 'in' ? { ...old, info: result.data } : old));
      else if (result.failure.status === 401) {
        change({ kind: 'out', home: result.failure.setupNeeded ? 'none' : 'exists', loggedOut: false });
      }
    }
    document.addEventListener('visibilitychange', revalidate);
    return () => document.removeEventListener('visibilitychange', revalidate);
  }, [signedIn]);

  // The address follows the state, after it: changed first, it would show the wrong screen for a moment.
  // A signed-in device has nothing to do with a setup link, and unknown addresses mean the shopping tab.
  useEffect(() => {
    if (signedIn && (route.name === 'setup' || route.name === 'shop')) replaceHash(TAB_PATHS.shop);
  });

  const loggedOut = session.kind === 'out' && session.loggedOut;
  useEffect(() => {
    if (loggedOut) replaceHash(TAB_PATHS.shop);
  }, [loggedOut]);

  function onHomeLearned(home: HomeState) {
    setSession((old) => (old.kind === 'out' && old.home !== home ? { ...old, home } : old));
  }

  if (session.kind === 'loading') return <Loading failure={session.failure} onRetry={start} />;
  if (session.kind === 'in') {
    const page = route.name === 'setup' ? 'shop' : route.name;
    return <Shell page={page} info={session.info} created={session.created} onLoggedOut={() => change({ kind: 'out', home: 'exists', loggedOut: true })} />;
  }
  if (route.name === 'setup') {
    return (
      <Setup
        key={route.code}
        code={route.code}
        onSignedIn={(info, created) => change({ kind: 'in', info, created })}
        onHomeLearned={onHomeLearned}
      />
    );
  }
  return <SignedOut home={session.home} loggedOut={session.loggedOut} onRetry={recheckHome} />;
}

import { useEffect, useRef, useState } from 'react';
import type { SessionInfo } from '../../core/api.ts';
import { type Failure, onUnauthorized, send } from './api.ts';
import { replaceHash, useHash } from './hooks.ts';
import { parseRoute, TAB_PATHS } from './route.ts';
import { Join } from './screens/Join.tsx';
import { Loading } from './screens/Loading.tsx';
import { Setup } from './screens/Setup.tsx';
import { Shell, type Welcome } from './screens/Shell.tsx';
import { type Farewell, type HomeState, SignedOut } from './screens/SignedOut.tsx';

type Session =
  | { kind: 'loading'; failure: Failure | null }
  | { kind: 'out'; home: HomeState; farewell: Farewell; ended: boolean }
  /** usedInvite: the code this device has just joined with, while it is still in the address. */
  | { kind: 'in'; info: SessionInfo; welcome: Welcome | null; usedInvite: string | null };

// Only whether this device was signed in, so that a later start can tell that its access has ended.
const SIGNED_IN = 'sabad.signedIn';

function remember(signedIn: boolean) {
  try {
    if (signedIn) localStorage.setItem(SIGNED_IN, '1');
    else localStorage.removeItem(SIGNED_IN);
  } catch {
    // Without storage the notice only shows while the app stays open.
  }
}

function wasSignedIn(): boolean {
  try {
    return localStorage.getItem(SIGNED_IN) !== null;
  } catch {
    return false;
  }
}

const signedInAs = (info: SessionInfo, welcome: Welcome | null = null, usedInvite: string | null = null): Session => ({
  kind: 'in',
  info,
  welcome,
  usedInvite,
});

/** The access ended by itself, or there never was any. */
const signedOut = (home: HomeState): Session => ({ kind: 'out', home, farewell: null, ended: wasSignedIn() });

export function App() {
  const [session, setSession] = useState<Session>({ kind: 'loading', failure: null });
  const route = parseRoute(useHash());
  // Counts the changes, so that a late answer cannot overwrite a newer state.
  const version = useRef(0);
  const kind = useRef<Session['kind']>('loading');
  // Counts the sign-outs: what one member left unsent is never sent as the next one.
  const epoch = useRef(0);

  function change(next: Session) {
    version.current += 1;
    if (kind.current === 'in' && next.kind !== 'in') epoch.current += 1;
    kind.current = next.kind;
    if (next.kind === 'in') remember(true);
    setSession(next);
  }

  /** Asks the server who this device is. */
  async function load(onFailure: (failure: Failure) => Session) {
    const asked = ++version.current;
    const result = await send<SessionInfo>('/api/session');
    if (asked !== version.current) return;
    if (result.ok) change(signedInAs(result.data));
    else if (result.failure.status === 401) change(signedOut(result.failure.setupNeeded ? 'none' : 'exists'));
    else change(onFailure(result.failure));
  }

  function start() {
    change({ kind: 'loading', failure: null });
    void load((failure) => ({ kind: 'loading', failure }));
  }

  function recheckHome() {
    change(signedOut('checking'));
    void load(() => signedOut('unknown'));
  }

  useEffect(() => {
    // Only a signed-in device has something to lose; a late 401 after logging out changes nothing.
    onUnauthorized(() => kind.current === 'in' && recheckHome());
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
      else if (result.failure.status === 401) change(signedOut(result.failure.setupNeeded ? 'none' : 'exists'));
    }
    document.addEventListener('visibilitychange', revalidate);
    return () => document.removeEventListener('visibilitychange', revalidate);
  }, [signedIn]);

  // The address follows the state, after it: changed first, it would show the wrong screen for a moment.
  // A signed-in device has nothing to do with a setup link, and unknown addresses mean the shopping tab.
  // Signing out leaves no private page behind in the address.
  const justJoined = session.kind === 'in' && route.name === 'join' && route.code === session.usedInvite;
  useEffect(() => {
    if (signedIn && (route.name === 'setup' || route.name === 'shop' || justJoined)) replaceHash(TAB_PATHS.shop);
    if (session.kind === 'out' && !['shop', 'setup', 'join'].includes(route.name)) replaceHash(TAB_PATHS.shop);
    if (justJoined) setSession((old) => (old.kind === 'in' ? { ...old, usedInvite: null } : old));
  });

  function onHomeLearned(home: HomeState) {
    setSession((old) => (old.kind === 'out' && old.home !== home ? { ...old, home } : old));
  }

  function leave(farewell: Farewell) {
    remember(false);
    change({ kind: 'out', home: 'exists', farewell, ended: false });
  }

  if (session.kind === 'loading') return <Loading failure={session.failure} onRetry={start} />;
  if (route.name === 'join' && !justJoined) {
    return (
      <Join
        key={route.code}
        code={route.code}
        member={session.kind === 'in' ? session.info.member.name : null}
        onSignedIn={(info) => change(signedInAs(info, 'joined', route.code))}
      />
    );
  }
  if (session.kind === 'in') {
    const page = route.name === 'setup' || route.name === 'join' ? { name: 'shop' as const } : route;
    return (
      <Shell
        route={page}
        info={session.info}
        welcome={session.welcome}
        onWelcomeShown={() => setSession((old) => (old.kind === 'in' ? { ...old, welcome: null } : old))}
        epoch={() => epoch.current}
        onLoggedOut={leave}
      />
    );
  }
  if (route.name === 'setup') {
    return (
      <Setup
        key={route.code}
        code={route.code}
        onSignedIn={(info, created) => change(signedInAs(info, created ? 'created' : null))}
        onHomeLearned={onHomeLearned}
      />
    );
  }
  return (
    <SignedOut
      home={session.home}
      farewell={session.farewell}
      ended={session.ended}
      onRetry={recheckHome}
      onSignedIn={(info) => change(signedInAs(info, 'connected'))}
    />
  );
}

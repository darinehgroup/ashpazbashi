import { useEffect, useRef, useState } from 'react';
import type { SessionInfo } from '../../core/api.ts';
import { type Failure, onUnauthorized, send } from './api.ts';
import { replaceHash, useHash } from './hooks.ts';
import { local, type Queued } from './local.ts';
import { dropSubscription } from './push.ts';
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

/** What was still waiting to be sent when the access ended. */
type Lost = { type: Queued['type']; name: string }[];

const described = (queued: Queued) => ({
  type: queued.type,
  name: queued.type === 'add' ? queued.name : queued.itemName,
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
  const [lost, setLost] = useState<Lost>([]);
  /** Who is signed in, to notice when the cookie has become another member's. */
  const member = useRef<number | null>(null);

  function change(next: Session) {
    version.current += 1;
    if (kind.current === 'in' && next.kind !== 'in') epoch.current += 1;
    kind.current = next.kind;
    if (next.kind === 'in') {
      member.current = next.info.member.id;
      remember(true);
    }
    setSession(next);
  }

  /** A 401: what was kept of the member goes, and what was still unsent is named once. */
  function lose(home: HomeState) {
    const unsent = local.readOutbox().queue.map(described);
    if (unsent.length) setLost(unsent);
    local.clear();
    void dropSubscription();
    change(signedOut(home));
  }

  /** A way in was used: nothing of whoever was here before stays. */
  function enter(info: SessionInfo, welcome: Welcome, usedInvite: string | null = null) {
    local.clear();
    // What the browser holds belongs to whoever was here before; the new member's own follows.
    void dropSubscription();
    setLost([]);
    change(signedInAs(info, welcome, usedInvite));
  }

  /** Asks the server who this device is. */
  async function load(onFailure: (failure: Failure) => Session) {
    const asked = ++version.current;
    const result = await send<SessionInfo>('/api/session');
    if (asked !== version.current) return;
    if (result.ok) change(signedInAs(result.data));
    else if (result.failure.status === 401) lose(result.failure.setupNeeded ? 'none' : 'exists');
    else change(onFailure(result.failure));
  }

  /** Asks whether this device is still signed in; without an answer, what is shown stays. */
  async function revalidate() {
    const asked = version.current;
    const result = await send<SessionInfo>('/api/session');
    if (asked !== version.current || kind.current !== 'in') return;
    if (result.ok) {
      if (result.data.member.id !== member.current) {
        local.clear();
        return change(signedInAs(result.data));
      }
      setSession((old) => (old.kind === 'in' ? { ...old, info: result.data } : old));
    } else if (result.failure.status === 401) lose(result.failure.setupNeeded ? 'none' : 'exists');
  }

  function start() {
    // What was saved shows at once, with or without a connection.
    const saved = wasSignedIn() ? local.readState() : null;
    if (saved) {
      change(signedInAs({ member: saved.state.me, home: saved.state.home }));
      return void revalidate();
    }
    change({ kind: 'loading', failure: null });
    void load((failure) => ({ kind: 'loading', failure }));
  }

  function recheckHome() {
    if (kind.current === 'in') lose('checking');
    else change(signedOut('checking'));
    void load(() => signedOut('unknown'));
  }

  useEffect(() => {
    // Only a signed-in device has something to lose; a late 401 after logging out changes nothing.
    onUnauthorized(() => kind.current === 'in' && recheckHome());
    start();
  }, []);

  // Coming back to the app, or to a network: the session may have ended in the meantime, e.g. in another tab.
  const signedIn = session.kind === 'in';
  useEffect(() => {
    if (!signedIn) return;
    const visible = () => document.visibilityState === 'visible' && void revalidate();
    const storage = (event: StorageEvent) => event.key === SIGNED_IN && event.newValue === null && void revalidate();
    document.addEventListener('visibilitychange', visible);
    window.addEventListener('storage', storage);
    return () => {
      document.removeEventListener('visibilitychange', visible);
      window.removeEventListener('storage', storage);
    };
  }, [signedIn]);

  // Without anything saved, a start that found no network is tried again when one is back.
  const failedOffline = session.kind === 'loading' && session.failure?.status === 0;
  useEffect(() => {
    if (!failedOffline) return;
    window.addEventListener('online', start);
    return () => window.removeEventListener('online', start);
  }, [failedOffline]);

  // The address follows the state, after it: changed first, it would show the wrong screen for a moment.
  // A signed-in device has nothing to do with a setup link, and unknown addresses mean the page of today.
  // Signing out leaves no private page behind in the address.
  const justJoined = session.kind === 'in' && route.name === 'join' && route.code === session.usedInvite;
  useEffect(() => {
    if (signedIn && (route.name === 'setup' || route.name === 'today' || justJoined)) replaceHash(TAB_PATHS.today);
    if (session.kind === 'out' && !['today', 'setup', 'join'].includes(route.name)) replaceHash(TAB_PATHS.today);
    if (justJoined) setSession((old) => (old.kind === 'in' ? { ...old, usedInvite: null } : old));
  });

  function onHomeLearned(home: HomeState) {
    setSession((old) => (old.kind === 'out' && old.home !== home ? { ...old, home } : old));
  }

  function leave(farewell: Farewell) {
    remember(false);
    local.clear();
    change({ kind: 'out', home: 'exists', farewell, ended: false });
  }

  if (session.kind === 'loading') return <Loading failure={session.failure} onRetry={start} />;
  if (route.name === 'join' && !justJoined) {
    return (
      <Join
        key={route.code}
        code={route.code}
        member={session.kind === 'in' ? session.info.member.name : null}
        onSignedIn={(info) => enter(info, 'joined', route.code)}
      />
    );
  }
  if (session.kind === 'in') {
    const page = route.name === 'setup' || route.name === 'join' ? { name: 'today' as const } : route;
    return (
      <Shell
        key={session.info.member.id}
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
        onSignedIn={(info, created) => {
          if (created) return enter(info, 'created');
          local.clear();
          change(signedInAs(info));
        }}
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
      lost={lost}
      onCloseLost={() => setLost([])}
      onSignedIn={(info) => enter(info, 'connected')}
    />
  );
}

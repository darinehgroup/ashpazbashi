import { type MouseEvent, type ReactNode, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { SessionInfo } from '../../../core/api.ts';
import { nameKey } from '../../../core/normalize.ts';
import { localDay } from '../../../core/quiet.ts';
import { useActions } from '../actions.tsx';
import { Button } from '../components/Button.tsx';
import { ConnectionBar } from '../components/ConnectionBar.tsx';
import { BackIcon, BasketIcon, BrandMark, HouseIcon, MoreIcon, PotIcon } from '../components/icons.tsx';
import { KeepPlace } from '../components/KeepPlace.tsx';
import { Notice } from '../components/Notice.tsx';
import { RejectedNotice } from '../components/RejectedNotice.tsx';
import { Toast } from '../components/Toast.tsx';
import { replaceHash, useCut, useFocusOnMount, useMediaQuery, useTitle } from '../hooks.ts';
import { local } from '../local.ts';
import { NO_FILTERS } from '../meals.ts';
import { rowStatus } from '../news.ts';
import { MEMBERS_PATH, parseRoute, placeOf, type Route, type Tab, TAB_PATHS, TAB_TITLES } from '../route.ts';
import { createStore } from '../store.ts';
import { useAnnouncedChanges } from '../useAnnouncedChanges.ts';
import { useNews } from '../useNews.ts';
import { forgetReadings } from '../useRead.ts';
import { useSms } from '../useSms.ts';
import { useSync } from '../useSync.ts';
import { Cook } from './Cook.tsx';
import { DeviceCodePage } from './DeviceCode.tsx';
import { History } from './History.tsx';
import { Home } from './Home.tsx';
import { InstallGuide } from './InstallGuide.tsx';
import { ItemPage } from './ItemPage.tsx';
import { KeysPage } from './Keys.tsx';
import { Members } from './Members.tsx';
import { More } from './More.tsx';
import { NotificationsPage } from './Notifications.tsx';
import { EditPlanPage, NewPlanPage } from './PlanEditor.tsx';
import { PlanPage } from './PlanPage.tsx';
import { PutAway } from './PutAway.tsx';
import { RecipeView } from './RecipeView.tsx';
import { Shop } from './Shop.tsx';
import type { Farewell } from './SignedOut.tsx';
import { WriteRecipe } from './WriteRecipe.tsx';

const TABS: { tab: Tab; icon: ReactNode }[] = [
  { tab: 'shop', icon: <BasketIcon /> },
  { tab: 'home', icon: <HouseIcon /> },
  { tab: 'cook', icon: <PotIcon /> },
  { tab: 'more', icon: <MoreIcon /> },
];

/** How this device has just got in. */
export type Welcome = 'created' | 'joined' | 'connected';

const WELCOMES: Record<Welcome, string> = {
  created: 'خانه ساخته شد. شما مدیر خانه هستید.',
  joined: 'به خانه پیوستید.',
  connected: 'این دستگاه وصل شد.',
};

const NEWS_WHEN_BACK = 'تنظیم خبرها با وصل شدن دوباره باز می‌شود.';

const SUBPAGE_TITLES = {
  history: 'تاریخچه',
  members: 'اعضا و دعوت',
  device: 'وصل کردن دستگاه دیگر',
  install: 'راهنمای نصب',
  notifications: 'خبرها',
  keys: 'دسترسی از بیرون',
  'put-away': 'افزودن به انبار',
  item: 'موجودی',
  recipe: 'رسپی',
  'write-recipe': 'رسپی تازه',
  'new-plan': 'برنامه‌ی پخت تازه',
  'edit-plan': 'تغییر برنامه',
  plan: 'برنامه‌ی پخت',
};

/** Pages that are still useful with what was read last, when the server only answers with an error. */
const WITH_STATE = new Set<Route['name']>(['shop', 'home', 'members', 'item']);

type Props = {
  route: Exclude<Route, { name: 'setup' | 'join' }>;
  info: SessionInfo;
  welcome: Welcome | null;
  /** The welcome is said once: a later visit to these screens must not say it again. */
  onWelcomeShown(): void;
  /** Changes when the member signs out. */
  epoch(): number;
  onLoggedOut(farewell: Farewell): void;
};

export function Shell({ route, info, welcome, onWelcomeShown, epoch, onLoggedOut }: Props) {
  const [store] = useState(() => {
    const mine = epoch();
    return createStore(Date.now, () => epoch() === mine, { local });
  });
  const snapshot = useSyncExternalStore(store.subscribe, store.getSnapshot);
  const { state, loadError } = snapshot;
  const actions = useActions(store);
  const news = useNews();
  const sms = useSms(news, () => actions.setToast({ text: 'شماره‌ی همراه تأیید شد.' }));
  const [announcement, setAnnouncement] = useState('');
  const [titleSlot, setTitleSlot] = useState<HTMLElement | null>(null);
  const main = useRef<HTMLElement>(null);
  const heading = useFocusOnMount<HTMLHeadingElement>(welcome !== null);
  const previous = useRef(route);
  const cutOff = useCut();
  const changes = useAnnouncedChanges(snapshot.remote);
  const wide = useMediaQuery('(min-width: 900px)');
  const page = route.name;
  const { tab, back } = placeOf(route);
  const sub = back !== null;
  /** Two pages of the same kind, such as two recipes, are still two pages. */
  const place = 'id' in route ? `${page}/${route.id}` : page;
  /** What a recipe or a plan is called is known only once it has been read. */
  const [named, setNamed] = useState({ place: '', title: '' });
  const [filters, setFilters] = useState(NO_FILTERS);
  const { timezone } = info.home;
  const today = localDay(store.now(), timezone);
  const codeFor = route.name === 'member-code' ? state?.members.find((member) => member.id === route.id) : undefined;
  let title: string;
  if (page === 'member-code') title = `کد ورود برای ${codeFor?.name ?? 'عضو خانه'}`;
  else if (page === 'item') title = state?.items.find(({ id }) => id === route.id)?.name ?? SUBPAGE_TITLES.item;
  else if (named.place === place) title = named.title;
  else title = page in TAB_TITLES ? TAB_TITLES[page as Tab] : SUBPAGE_TITLES[page as keyof typeof SUBPAGE_TITLES];
  useTitle(title);

  // Only the admin gets codes for others, and their own comes from "connect another device".
  const notForThem = page === 'member-code' && state !== null && (state.me.role !== 'admin' || codeFor?.id === state.me.id);
  useEffect(() => {
    if (notForThem) replaceHash(MEMBERS_PATH);
  }, [notForThem]);

  useEffect(() => {
    if (!welcome) return;
    actions.setToast({ text: WELCOMES[welcome] });
    onWelcomeShown();
  }, []);

  // At the start, on every change of others and on every return: see useSync.ts.
  useSync(store);
  // The list could not be fetched and now it was: the server is back, so the news settings are read again.
  // Not on "a request got through again": a reading that fails while others succeed would set that off itself.
  const listFailed = snapshot.loadError !== null;
  const listHadFailed = useRef(false);
  useEffect(() => {
    if (listHadFailed.current && !listFailed) void news.refresh();
    listHadFailed.current = listFailed;
  }, [listFailed]);
  // What happened to the news meanwhile shows on the row under "more"; no change of the home tells it.
  useEffect(() => {
    if (page === 'more') void news.refresh();
  }, [page]);

  // What was read belongs to this member; the next one to sign in starts with nothing.
  useEffect(() => forgetReadings, []);

  // A tap on a notification brings the window here: to the shopping tab, or to the plan it is about (see sw.js).
  const [tapped, setTapped] = useState(0);
  useEffect(() => {
    if (!('serviceWorker' in navigator)) return;
    function open(event: MessageEvent) {
      if (event.data?.type !== 'sabad:open') return;
      const hash = String(event.data.hash ?? '');
      location.hash = parseRoute(hash).name === 'plan' ? hash : TAB_PATHS.shop;
      setTapped((count) => count + 1);
    }
    navigator.serviceWorker.addEventListener('message', open);
    navigator.serviceWorker.startMessages();
    return () => navigator.serviceWorker.removeEventListener('message', open);
  }, []);
  useEffect(() => {
    if (tapped && page === 'shop') heading.current?.focus();
  }, [tapped, page]);

  // Focus stays on the chosen tab; the new title is spoken instead.
  useEffect(() => setAnnouncement(title), [title]);

  const from = previous.current;
  const shownPlace = useRef(place);
  useLayoutEffect(() => {
    previous.current = route;
    if (shownPlace.current === place) return;
    shownPlace.current = place;
    window.scrollTo(0, 0);
    // The link that led here is gone. Coming back from a code page, the focus goes to the member's row instead.
    if (sub && !(page === 'members' && from.name === 'member-code')) heading.current?.focus();
  }, [place]);

  useLayoutEffect(() => {
    if (!actions.focus) return;
    const places = [...document.querySelectorAll<HTMLElement>('[data-focus]')];
    for (const wanted of actions.focus.places) {
      const found = places.find((element) => element.dataset.focus === wanted);
      if (found) return found.focus();
    }
  }, [actions.focus]);

  function skip(event: MouseEvent) {
    // The address belongs to the router.
    event.preventDefault();
    main.current?.focus();
  }

  const retry = () => void store.load();
  const items = { state, loadError, actions, onRetry: retry };

  return (
    <div className="shell">
      <a className="skip-link" href="#content" onClick={skip}>
        رفتن به محتوای صفحه
      </a>

      <nav className="tabs" aria-label="بخش‌های آشپزباشی">
        <p className="brand">
          <BrandMark />
          <span>آشپزباشی</span>
        </p>
        <ul>
          {TABS.map((item) => (
            <li key={item.tab}>
              <a href={TAB_PATHS[item.tab]} aria-current={item.tab === tab ? 'page' : undefined}>
                {item.icon}
                <span>{TAB_TITLES[item.tab]}</span>
              </a>
            </li>
          ))}
        </ul>
      </nav>

      <KeepPlace mark={`${snapshot.remote.seq} ${snapshot.leaving.length} ${snapshot.rejected.length} ${cutOff} ${snapshot.queued > 0}`}>
      <div className="column">
        <header className={page === 'notifications' ? 'topbar topbar-news' : sub ? 'topbar topbar-sub' : 'topbar'}>
          {back && <Back {...back} short={page === 'notifications' ? 'بیشتر' : 'بازگشت'} />}
          <h1 ref={heading} tabIndex={-1}>
            {title}
          </h1>
          {page === 'members' && <div className="title-slot" ref={setTitleSlot} />}
          {/* The pages of members and devices have only the way back and their title. */}
          {(!sub || page === 'history') && (
            <p className="brand brand-small">
              <BrandMark />
              <span>آشپزباشی</span>
            </p>
          )}
        </header>

        <ConnectionBar
          queued={snapshot.queued}
          stuck={snapshot.stuck}
          loads={snapshot.loads}
          loadError={loadError}
          savedAt={snapshot.savedAt}
          now={store.now()}
          timeZone={state?.home.timezone}
          about={page === 'notifications' ? NEWS_WHEN_BACK : undefined}
          onRetry={() => {
            store.flush();
            void store.load();
          }}
        />
        <RejectedNotice
          rejected={snapshot.rejected}
          onClose={() => {
            store.dismissRejected();
            heading.current?.focus();
          }}
        />
        {/* A server that answers with an error; one that does not answer has the bar. */}
        {!cutOff && state && loadError && loadError.status !== 0 && WITH_STATE.has(page) && (
          <Notice
            tone="info"
            action={
              <button type="button" className="button button-quiet" onClick={retry}>
                تلاش دوباره
              </button>
            }
          >
            به‌روزرسانی نشد؛ آخرین اطلاعات دریافت‌شده را می‌بینید.
          </Notice>
        )}

        <main id="content" ref={main} tabIndex={-1}>
          {page === 'shop' && <Shop {...items} sync={snapshot} now={store.now()} />}
          {page === 'home' && <Home {...items} marked={snapshot.marked} today={today} from={from.name === 'item' ? from.id : null} />}
          {page === 'put-away' && (
            <PutAway
              today={today}
              listed={new Set(state?.items.flatMap(({ wanted, name }) => (wanted ? [nameKey(name)] : [])))}
              actions={actions}
              onStored={retry}
            />
          )}
          {page === 'item' && (
            <ItemPage
              key={route.id}
              item={state?.items.find(({ id }) => id === route.id)}
              loading={!state}
              loadError={loadError}
              today={today}
              actions={actions}
              onRetry={retry}
              onChanged={store.load}
            />
          )}
          {page === 'cook' && (
            <Cook
              rev={state?.rev}
              now={store.now()}
              timeZone={timezone}
              filters={filters}
              onFilters={setFilters}
              from={from.name === 'recipe' ? from.id : null}
            />
          )}
          {page === 'recipe' && (
            <RecipeView
              key={route.id}
              id={route.id}
              rev={state?.rev}
              items={state?.items ?? []}
              today={today}
              actions={actions}
              onTitle={(title) => setNamed({ place, title })}
            />
          )}
          {page === 'write-recipe' && <WriteRecipe actions={actions} onStored={retry} />}
          {page === 'new-plan' && (
            <NewPlanPage draft={route.draft} rev={state?.rev} now={store.now} timeZone={timezone} actions={actions} onStored={retry} />
          )}
          {page === 'edit-plan' && (
            <EditPlanPage key={route.id} id={route.id} rev={state?.rev} now={store.now} timeZone={timezone} actions={actions} onStored={retry} />
          )}
          {page === 'plan' && (
            <PlanPage
              key={route.id}
              id={route.id}
              state={state}
              now={store.now}
              timeZone={timezone}
              actions={actions}
              onChanged={retry}
              onTitle={(title) => setNamed({ place, title })}
            />
          )}
          {page === 'keys' && <KeysPage now={store.now} timeZone={timezone} actions={actions} />}
          {page === 'more' && (
            <More
              info={info}
              from={from.name}
              unsent={store.unsent()}
              news={rowStatus(news.settings, news.device)}
              onLeaving={(leaving) => {
                store.setQuiet(leaving);
                news.setLeaving(leaving);
              }}
              onLoggedOut={onLoggedOut}
            />
          )}
          {page === 'history' && <History timeZone={timezone} rev={state?.rev} />}
          {page === 'install' && <InstallGuide wide={wide} onExplain={actions.explain} />}
          {page === 'notifications' && (
            <NotificationsPage
              news={news}
              sms={sms}
              now={store.now}
              timeZone={timezone}
              onToast={actions.setToast}
              onExplain={actions.explain}
            />
          )}
          {page === 'members' && (
            <Members
              state={state}
              loadError={loadError}
              onReload={retry}
              onRemoved={store.memberRemoved}
              onToast={actions.setToast}
              now={store.now}
              wide={wide}
              titleSlot={titleSlot}
              from={from.name === 'member-code' ? from.id : null}
            />
          )}
          {page === 'device' && (
            <DeviceCodePage key="own" owner={null} now={store.now} onReload={retry} onExplain={actions.explain} />
          )}
          {page === 'member-code' && !notForThem && codeFor && (
            <DeviceCodePage
              key={codeFor.id}
              owner={codeFor}
              now={store.now}
              onReload={retry}
              onExplain={actions.explain}
            />
          )}
          {page === 'member-code' && !codeFor && !state && loadError && (
            <div className="device">
              <div className="stack">
                <Notice tone="problem">اعضای خانه دریافت نشدند.</Notice>
                <Button variant="secondary" onClick={retry}>
                  تلاش دوباره
                </Button>
              </div>
            </div>
          )}
          {page === 'member-code' && !codeFor && (state || !loadError) && (
            <p className="device waiting" role="status">
              {state ? 'این عضو دیگر در خانه نیست.' : 'در حال دریافت اعضای خانه…'}
            </p>
          )}
        </main>

        <Toast message={actions.toast} onDone={() => actions.setToast(null)}>
          {actions.problem && (
            <div className="problem">
              <Notice
                tone="problem"
                action={
                  <div className="problem-actions">
                    {actions.problem.retry && (
                      <button type="button" className="button button-quiet" onClick={actions.problem.retry}>
                        تلاش دوباره
                      </button>
                    )}
                    <button type="button" className="button button-quiet" onClick={actions.dismissProblem}>
                      بستن
                    </button>
                  </div>
                }
              >
                {actions.problem.text}
              </Notice>
            </div>
          )}
        </Toast>
        <p className="visually-hidden" aria-live="polite">
          {announcement}
        </p>
        <p className="visually-hidden" role="status">
          {actions.announcement}
        </p>
        <p className="visually-hidden" aria-live="polite">
          {changes}
        </p>
      </div>
      </KeepPlace>
    </div>
  );
}

/** The way back from a page to the one above it; with room, it says where to. */
function Back({ href, label, short }: { href: string; label: string; short: string }) {
  return (
    <a className="back" href={href} aria-label={label}>
      <BackIcon />
      <span className="back-short">{short}</span>
      <span className="back-long">{label}</span>
    </a>
  );
}

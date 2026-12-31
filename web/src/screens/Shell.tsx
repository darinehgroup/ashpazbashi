import { type MouseEvent, type ReactNode, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { flushSync } from 'react-dom';
import type { SessionInfo } from '../../../core/api.ts';
import { nameKey } from '../../../core/normalize.ts';
import { localDay } from '../../../core/quiet.ts';
import { useActions } from '../actions.tsx';
import { Button } from '../components/Button.tsx';
import { ConnectionBar } from '../components/ConnectionBar.tsx';
import { Avatar, Bashi, Wordmark } from '../components/brand.tsx';
import { BashiSheet } from '../components/BashiSheet.tsx';
import { BasketIcon, ChevronBackIcon, FridgeIcon, PlusIcon, PotIcon, TodayIcon } from '../components/icons.tsx';
import { KeepPlace } from '../components/KeepPlace.tsx';
import { Notice } from '../components/Notice.tsx';
import { RejectedNotice } from '../components/RejectedNotice.tsx';
import { Toast } from '../components/Toast.tsx';
import { replaceHash, useCut, useFocusOnMount, useMediaQuery, useTitle } from '../hooks.ts';
import { local } from '../local.ts';
import { NO_FILTERS } from '../meals.ts';
import { rowStatus } from '../news.ts';
import { fa } from '../format.ts';
import { MEMBERS_PATH, MORE_PATH, newPlanPath, parseRoute, placeOf, PUT_AWAY_PATH, type Route, type Tab, TAB_PATHS, TAB_TITLES, WRITE_RECIPE_PATH } from '../route.ts';
import { createStore } from '../store.ts';
import { dropTimers, useTimers } from '../timers.ts';
import { useAnnouncedChanges } from '../useAnnouncedChanges.ts';
import { useNews } from '../useNews.ts';
import { forgetReadings } from '../useRead.ts';
import { useSync } from '../useSync.ts';
import { Cook } from './Cook.tsx';
import { CookPlan, CookRecipe, OtherTimers } from './Cooking.tsx';
import { DeviceCodePage } from './DeviceCode.tsx';
import { History } from './History.tsx';
import { Home } from './Home.tsx';
import { AccountPage } from './Account.tsx';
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
import { SubscriptionPage } from './Subscription.tsx';
import { Today } from './Today.tsx';
import { WriteRecipe } from './WriteRecipe.tsx';

type TabItem = { tab: Tab; label: string; icon: ReactNode };

/** Two on each side of the cook. */
const TABS: [TabItem[], TabItem[]] = [
  [
    { tab: 'today', label: 'امروز', icon: <TodayIcon /> },
    { tab: 'cook', label: 'غذاها', icon: <PotIcon /> },
  ],
  [
    { tab: 'shop', label: 'خرید', icon: <BasketIcon /> },
    { tab: 'home', label: 'آشپزخانه', icon: <FridgeIcon /> },
  ],
];

/** How this device has just got in. */
export type Welcome = 'created' | 'joined' | 'connected' | 'back' | 'moved';

const WELCOMES: Record<Welcome, string> = {
  created: 'خانه ساخته شد. شما مدیر خانه هستید.',
  joined: 'به خانه پیوستید.',
  connected: 'این دستگاه وصل شد.',
  back: 'خوش برگشتید!',
  moved: 'حالا در این خانه هستید.',
};

const NEWS_WHEN_BACK = 'تنظیم خبرها با وصل شدن دوباره باز می‌شود.';

const SUBPAGE_TITLES = {
  more: 'خانه‌ی ما',
  history: 'تاریخچه',
  members: 'اعضا و دعوت',
  device: 'وصل کردن دستگاه دیگر',
  install: 'راهنمای نصب',
  notifications: 'خبرها',
  keys: 'دسترسی از بیرون',
  account: 'حساب من',
  subscription: 'پلن و اشتراک',
  'put-away': 'افزودن به موجودی',
  item: 'موجودی',
  recipe: 'رسپی',
  'write-recipe': 'رسپی تازه',
  'new-plan': 'برنامه‌ی پخت تازه',
  'edit-plan': 'تغییر برنامه',
  plan: 'برنامه‌ی پخت',
  'cook-recipe': 'حالت پخت',
  'cook-plan': 'حالت پخت',
};

/** Pages that are still useful with what was read last, when the server only answers with an error. */
const WITH_STATE = new Set<Route['name']>(['today', 'shop', 'home', 'members', 'item']);

type Props = {
  route: Exclude<Route, { name: 'join' }>;
  info: SessionInfo;
  welcome: Welcome | null;
  /** The welcome is said once: a later visit to these screens must not say it again. */
  onWelcomeShown(): void;
  /** Changes when the member signs out. */
  epoch(): number;
  onLoggedOut(farewell: Farewell): void;
  /** This device goes on in another home of the same account. */
  onMoved(info: SessionInfo, welcome: Welcome): void;
};

export function Shell({ route, info, welcome, onWelcomeShown, epoch, onLoggedOut, onMoved }: Props) {
  const [store] = useState(() => {
    const mine = epoch();
    return createStore(Date.now, () => epoch() === mine, { local });
  });
  const snapshot = useSyncExternalStore(store.subscribe, store.getSnapshot);
  const { state, loadError } = snapshot;
  const actions = useActions(store);
  const news = useNews();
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
  const cooking = page === 'cook-recipe' || page === 'cook-plan';
  /** The pages that bring their own header, with a picture. */
  const bare = cooking || page === 'recipe';
  /** Two pages of the same kind, such as two recipes, are still two pages. */
  const place = 'id' in route ? `${page}/${route.id}` : page;
  /** What a recipe or a plan is called is known only once it has been read. */
  const [named, setNamed] = useState({ place: '', title: '' });
  const [filters, setFilters] = useState(NO_FILTERS);
  const [asking, setAsking] = useState(false);
  /** What the cook in the bar was asked for, on its way to the page of a new plan. */
  const [wish, setWish] = useState('');
  const fab = useRef<HTMLButtonElement>(null);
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
  // What happened to the news meanwhile shows on its row on the page of the home; no change of the home tells it.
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

  // A clock rings wherever the cook is in the app.
  const timers = useTimers();
  const rung = timers.filter((timer) => timer.rung).at(-1);
  useEffect(() => {
    if (rung) actions.setToast({ text: `تایمر «${rung.label}» تمام شد`, duration: 15_000 });
  }, [rung?.id]);
  useEffect(() => () => dropTimers(), []);

  // The sheet leads to a page, and that page starts at its own top.
  useEffect(() => setAsking(false), [place]);
  function closeSheet() {
    // Nothing outside of the sheet takes the focus while it is still open.
    flushSync(() => setAsking(false));
    fab.current?.focus();
  }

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
  const toBuy = state?.items.filter(({ wanted }) => wanted).length ?? 0;
  const items = { state, loadError, actions, onRetry: retry };

  /** While a request that ends this session is on its way, nothing else is asked. */
  function setLeaving(leaving: boolean) {
    store.setQuiet(leaving);
    news.setLeaving(leaving);
  }

  return (
    <div className="shell" data-page={page}>
      <a className="skip-link" href="#content" onClick={skip}>
        رفتن به محتوای صفحه
      </a>

      {!cooking && (
        <nav className="tabs" aria-label="بخش‌های آشپزباشی">
          <a className="rail-brand" href={TAB_PATHS.today} tabIndex={-1} aria-hidden="true">
            <Wordmark />
          </a>
          <ul>
            {TABS[0].map((item) => (
              <TabLink key={item.tab} {...item} current={tab} />
            ))}
            <li className="fab-slot">
              <button type="button" className="fab" ref={fab} aria-haspopup="dialog" onClick={() => setAsking(true)}>
                <Bashi />
                <span>چی بپزیم؟</span>
              </button>
            </li>
            {TABS[1].map((item) => (
              <TabLink key={item.tab} {...item} current={tab} />
            ))}
          </ul>
        </nav>
      )}

      <KeepPlace mark={`${snapshot.remote.seq} ${snapshot.leaving.length} ${snapshot.rejected.length} ${cutOff} ${snapshot.queued > 0}`}>
      <div className="column">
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
        {page === 'today' && (
          <TodayBar>
            <h1 className="visually-hidden" ref={heading} tabIndex={-1}>
              {title}
            </h1>
            <Profile info={info} />
          </TodayBar>
        )}
        {page !== 'today' && !bare && (
          <header className={sub ? 'topbar topbar-sub' : 'topbar'}>
            {back && <Back {...back} />}
            <div className="topbar-title">
              <h1 ref={heading} tabIndex={-1}>
                {title}
              </h1>
              {page === 'shop' && toBuy > 0 && <p>{fa(toBuy)} قلم مانده برای خرید</p>}
            </div>
            {page === 'members' && <div className="title-slot" ref={setTitleSlot} />}
            {page === 'cook' && (
              <a className="button button-primary button-small" href={WRITE_RECIPE_PATH}>
                <PlusIcon />
                <span>رسپی تازه</span>
              </a>
            )}
            {page === 'home' && (
              <a className="button button-primary button-small" href={PUT_AWAY_PATH} aria-label="افزودن به موجودی">
                <PlusIcon />
                <span>افزودن</span>
              </a>
            )}
            {!sub && <Profile info={info} />}
          </header>
        )}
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
          {page === 'today' && (
            <Today
              state={state}
              name={info.member.name}
              now={store.now}
              timeZone={timezone}
              today={today}
              onFind={(filters) => {
                setFilters(filters);
                location.hash = TAB_PATHS.cook;
              }}
            />
          )}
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
              heading={heading}
              back={<Back {...back!} />}
              onTitle={(title) => setNamed({ place, title })}
            />
          )}
          {page === 'cook-recipe' && (
            <CookRecipe
              key={route.id}
              id={route.id}
              servings={route.servings}
              heading={heading}
              onTitle={(title) => setNamed({ place, title })}
            />
          )}
          {page === 'cook-plan' && (
            <CookPlan
              key={route.id}
              id={route.id}
              heading={heading}
              actions={actions}
              onTitle={(title) => setNamed({ place, title })}
              onChanged={retry}
            />
          )}
          {page === 'write-recipe' && <WriteRecipe actions={actions} onStored={retry} />}
          {page === 'new-plan' && (
            <NewPlanPage draft={route.draft} wish={wish} onWishTaken={() => setWish('')} rev={state?.rev} now={store.now} timeZone={timezone} actions={actions} onStored={retry} />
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
          {page === 'subscription' && <SubscriptionPage timeZone={timezone} actions={actions} />}
          {page === 'account' && (
            <AccountPage
              actions={actions}
              onLeaving={setLeaving}
              onMoved={(next) => onMoved(next, 'moved')}
              onLoggedOut={onLoggedOut}
            />
          )}
          {page === 'more' && (
            <More
              info={info}
              members={state?.members.filter(({ removed }) => !removed) ?? []}
              from={from.name}
              unsent={store.unsent()}
              news={rowStatus(news.settings, news.device)}
              onLeaving={setLeaving}
              onLoggedOut={onLoggedOut}
            />
          )}
          {page === 'history' && <History timeZone={timezone} rev={state?.rev} />}
          {page === 'install' && <InstallGuide wide={wide} onExplain={actions.explain} />}
          {page === 'notifications' && (
            <NotificationsPage
              news={news}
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

        {asking && (
          <BashiSheet
            rev={state?.rev}
            onReady={() => {
              setFilters({ ...NO_FILTERS, ready: true });
              setAsking(false);
              location.hash = TAB_PATHS.cook;
            }}
            onWish={(text) => {
              setWish(text);
              setAsking(false);
              location.hash = newPlanPath();
            }}
            onClose={closeSheet}
          />
        )}

        <Toast message={actions.toast} onDone={() => actions.setToast(null)}>
          {!cooking && timers.length > 0 && <OtherTimers timers={timers} linked />}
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

/** The way back from a page to the one above it. */
function Back({ href, label }: { href: string; label: string }) {
  return (
    <a className="round-button" href={href} aria-label={label}>
      <ChevronBackIcon />
    </a>
  );
}

function TabLink({ tab, label, icon, current }: TabItem & { current: Tab | null }) {
  return (
    <li>
      <a href={TAB_PATHS[tab]} aria-current={tab === current ? 'page' : undefined}>
        {icon}
        <span>{label}</span>
      </a>
    </li>
  );
}

function Profile({ info: { member } }: { info: SessionInfo }) {
  return (
    <a className="profile" href={MORE_PATH} aria-label={`خانه‌ی ما و تنظیمات، ${member.name}`}>
      <Avatar id={member.id} name={member.name} />
    </a>
  );
}

/** The header of the first page: the name in large, which gets smaller once the page moves under it. */
function TodayBar({ children }: { children: ReactNode }) {
  const [small, setSmall] = useState(false);
  useEffect(() => {
    // Two marks, so that it does not flutter around one.
    const onScroll = () => setSmall((old) => window.scrollY > (old ? 12 : 48));
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);
  return (
    <header className={small ? 'today-bar today-bar-small' : 'today-bar'}>
      <Wordmark />
      {children}
    </header>
  );
}

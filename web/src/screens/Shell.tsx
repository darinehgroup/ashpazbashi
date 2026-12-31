import { type MouseEvent, type ReactNode, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { flushSync } from 'react-dom';
import { useActions } from '../actions.tsx';
import { Bashi, Wordmark } from '../components/brand.tsx';
import { BashiSheet } from '../components/BashiSheet.tsx';
import { BasketIcon, ChevronBackIcon, FridgeIcon, PlusIcon, PotIcon, SettingsIcon, TodayIcon } from '../components/icons.tsx';
import { Notice } from '../components/Notice.tsx';
import { Toast } from '../components/Toast.tsx';
import { useTitle } from '../hooks.ts';
import type { Kitchen } from '../kitchen/kitchen.ts';
import { NO_FILTERS } from '../meals.ts';
import { fa } from '../format.ts';
import { isApp } from '../native.ts';
import { newPlanPath, placeOf, PUT_AWAY_PATH, type Route, SETTINGS_PATH, type Tab, TAB_PATHS, TAB_TITLES, WRITE_RECIPE_PATH } from '../route.ts';
import { useTimers } from '../timers.ts';
import { AiSettings } from './AiSettings.tsx';
import { BackupPage } from './BackupPage.tsx';
import { Cook } from './Cook.tsx';
import { CookPlan, CookRecipe, OtherTimers } from './Cooking.tsx';
import { History } from './History.tsx';
import { Home } from './Home.tsx';
import { ItemPage } from './ItemPage.tsx';
import { EditPlanPage, NewPlanPage } from './PlanEditor.tsx';
import { PlanPage } from './PlanPage.tsx';
import { PutAway } from './PutAway.tsx';
import { RecipeView } from './RecipeView.tsx';
import { RemindersPage } from './Reminders.tsx';
import { Settings } from './Settings.tsx';
import { Shop } from './Shop.tsx';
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

const SUBPAGE_TITLES = {
  settings: 'تنظیمات',
  ai: 'هوش مصنوعی',
  reminders: isApp ? 'یادآوری و ساعت خواب' : 'ساعت خواب',
  history: 'تاریخچه',
  backup: 'پشتیبان',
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

type Props = {
  route: Route;
  kitchen: Kitchen;
  /** Whether what changes is written to the device. */
  isKept: boolean;
};

/** How often what depends on the clock, such as the next step of a plan, is looked at again. */
const TICK_MS = 60_000;

export function Shell({ route, kitchen, isKept }: Props) {
  useSyncExternalStore(kitchen.subscribe, kitchen.getTables);
  const [, setTick] = useState(0);
  useEffect(() => {
    const tick = () => document.visibilityState === 'visible' && setTick((count) => count + 1);
    const timer = setInterval(tick, TICK_MS);
    document.addEventListener('visibilitychange', tick);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', tick);
    };
  }, []);
  const state = kitchen.getState();
  const actions = useActions(kitchen);
  const [announcement, setAnnouncement] = useState('');
  const main = useRef<HTMLElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const previous = useRef(route);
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
  const onTitle = (title: string) => setNamed({ place, title });
  const [filters, setFilters] = useState(NO_FILTERS);
  const [asking, setAsking] = useState(false);
  /** What the cook in the bar was asked for, on its way to the page of a new plan. */
  const [wish, setWish] = useState('');
  const fab = useRef<HTMLButtonElement>(null);
  let title: string;
  if (page === 'item') title = state.items.find(({ id }) => id === route.id)?.name ?? SUBPAGE_TITLES.item;
  else if (named.place === place) title = named.title;
  else title = page in TAB_TITLES ? TAB_TITLES[page as Tab] : SUBPAGE_TITLES[page as keyof typeof SUBPAGE_TITLES];
  useTitle(title);

  // A clock rings wherever the cook is in the app.
  const timers = useTimers();
  const rung = timers.filter((timer) => timer.rung).at(-1);
  useEffect(() => {
    if (rung) actions.setToast({ text: `تایمر «${rung.label}» تمام شد`, duration: 15_000 });
  }, [rung?.id]);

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
    // The link that led here is gone.
    if (sub) heading.current?.focus();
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

  const toBuy = state.items.filter(({ wanted }) => wanted).length;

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

      <div className="column">
        {page === 'today' && (
          <TodayBar>
            <h1 className="visually-hidden" ref={heading} tabIndex={-1}>
              {title}
            </h1>
            <SettingsLink />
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
            {!sub && <SettingsLink />}
          </header>
        )}
        {!isKept && (
          <Notice tone="problem">
            این مرورگر چیزی نگه نمی‌دارد؛ شاید پنجره‌ی خصوصی است یا دستگاه پر شده. تغییرها با بستن برنامه پاک می‌شوند؛ از «پشتیبان» فایل بگیرید.
          </Notice>
        )}

        <main id="content" ref={main} tabIndex={-1}>
          {page === 'today' && (
            <Today
              kitchen={kitchen}
              onFind={(filters) => {
                setFilters(filters);
                location.hash = TAB_PATHS.cook;
              }}
            />
          )}
          {page === 'shop' && <Shop state={state} actions={actions} now={kitchen.now()} timeZone={kitchen.timezone()} />}
          {page === 'home' && <Home state={state} actions={actions} today={kitchen.today()} from={from.name === 'item' ? from.id : null} />}
          {page === 'put-away' && <PutAway kitchen={kitchen} actions={actions} />}
          {page === 'item' && (
            <ItemPage key={route.id} item={state.items.find(({ id }) => id === route.id)} kitchen={kitchen} actions={actions} />
          )}
          {page === 'cook' && (
            <Cook kitchen={kitchen} filters={filters} onFilters={setFilters} from={from.name === 'recipe' ? from.id : null} />
          )}
          {page === 'recipe' && (
            <RecipeView key={route.id} id={route.id} kitchen={kitchen} actions={actions} heading={heading} back={<Back {...back!} />} onTitle={onTitle} />
          )}
          {page === 'cook-recipe' && (
            <CookRecipe key={route.id} kitchen={kitchen} id={route.id} servings={route.servings} heading={heading} onTitle={onTitle} />
          )}
          {page === 'cook-plan' && (
            <CookPlan key={route.id} kitchen={kitchen} id={route.id} heading={heading} actions={actions} onTitle={onTitle} />
          )}
          {page === 'write-recipe' && <WriteRecipe kitchen={kitchen} actions={actions} />}
          {page === 'new-plan' && (
            <NewPlanPage draft={route.draft} wish={wish} onWishTaken={() => setWish('')} kitchen={kitchen} actions={actions} />
          )}
          {page === 'edit-plan' && <EditPlanPage key={route.id} id={route.id} kitchen={kitchen} actions={actions} />}
          {page === 'plan' && <PlanPage key={route.id} id={route.id} kitchen={kitchen} actions={actions} onTitle={onTitle} />}
          {page === 'settings' && <Settings kitchen={kitchen} from={from.name} />}
          {page === 'ai' && <AiSettings kitchen={kitchen} actions={actions} />}
          {page === 'reminders' && <RemindersPage kitchen={kitchen} />}
          {page === 'history' && <History kitchen={kitchen} />}
          {page === 'backup' && <BackupPage kitchen={kitchen} actions={actions} />}
        </main>

        {asking && (
          <BashiSheet
            kitchen={kitchen}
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
        </Toast>
        <p className="visually-hidden" aria-live="polite">
          {announcement}
        </p>
        <p className="visually-hidden" role="status">
          {actions.announcement}
        </p>
      </div>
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

function SettingsLink() {
  return (
    <a className="round-button" href={SETTINGS_PATH} aria-label="تنظیمات">
      <SettingsIcon />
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

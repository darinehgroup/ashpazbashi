import { type MouseEvent, type ReactNode, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { SessionInfo } from '../../../core/api.ts';
import { useActions } from '../actions.tsx';
import { BackIcon, BasketIcon, BrandMark, HouseIcon, MoreIcon } from '../components/icons.tsx';
import { Notice } from '../components/Notice.tsx';
import { Toast } from '../components/Toast.tsx';
import { useFocusOnMount, useOnline, useTitle } from '../hooks.ts';
import { type Tab, TAB_PATHS, TAB_TITLES } from '../route.ts';
import { createStore } from '../store.ts';
import { History } from './History.tsx';
import { Home } from './Home.tsx';
import { More } from './More.tsx';
import { Shop } from './Shop.tsx';

const TABS: { tab: Tab; icon: ReactNode }[] = [
  { tab: 'shop', icon: <BasketIcon /> },
  { tab: 'home', icon: <HouseIcon /> },
  { tab: 'more', icon: <MoreIcon /> },
];

type Props = {
  page: Tab | 'history';
  info: SessionInfo;
  /** The home was made just now on this device. */
  created: boolean;
  onLoggedOut(): void;
};

export function Shell({ page, info, created, onLoggedOut }: Props) {
  const [store] = useState(() => createStore());
  const { state, loadError } = useSyncExternalStore(store.subscribe, store.getSnapshot);
  const actions = useActions(store);
  const [announcement, setAnnouncement] = useState('');
  const main = useRef<HTMLElement>(null);
  const heading = useFocusOnMount<HTMLHeadingElement>(created);
  const previous = useRef(page);
  const online = useOnline();
  const tab: Tab = page === 'history' ? 'more' : page;
  const title = page === 'history' ? 'تاریخچه' : TAB_TITLES[page];
  useTitle(title);

  useEffect(() => {
    if (created) actions.setToast({ text: 'خانه ساخته شد. شما مدیر خانه هستید.' });
  }, []);

  // At the start, and on every return to the app: others may have changed things meanwhile.
  useEffect(() => {
    void store.load();
    function refresh() {
      if (document.visibilityState === 'visible') void store.load();
    }
    document.addEventListener('visibilitychange', refresh);
    return () => document.removeEventListener('visibilitychange', refresh);
  }, []);

  // Focus stays on the chosen tab; the new title is spoken instead.
  useEffect(() => setAnnouncement(title), [title]);

  const cameFromHistory = previous.current === 'history' && page === 'more';
  useEffect(() => {
    if (previous.current === page) return;
    previous.current = page;
    window.scrollTo(0, 0);
    // The link that led here is gone.
    if (page === 'history') heading.current?.focus();
  }, [page]);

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

      <nav className="tabs" aria-label="بخش‌های سبد خانه">
        <p className="brand">
          <BrandMark />
          <span>سبد خانه</span>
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

      <div className="column">
        <header className="topbar">
          {page === 'history' && (
            <a className="back" href={TAB_PATHS.more} aria-label="بازگشت به بیشتر">
              <BackIcon />
              <span>بازگشت</span>
            </a>
          )}
          <h1 ref={heading} tabIndex={-1}>
            {title}
          </h1>
          <p className="brand brand-small">
            <BrandMark />
            <span>سبد خانه</span>
          </p>
        </header>

        {!online && <Notice tone="info">اینترنت قطع است.</Notice>}
        {online && state && loadError && (page === 'shop' || page === 'home') && (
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
          {page === 'shop' && <Shop {...items} now={store.now()} />}
          {page === 'home' && <Home {...items} />}
          {page === 'more' && <More info={info} fromHistory={cameFromHistory} onLoggedOut={onLoggedOut} />}
          {page === 'history' && <History timeZone={info.home.timezone} />}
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
      </div>
    </div>
  );
}

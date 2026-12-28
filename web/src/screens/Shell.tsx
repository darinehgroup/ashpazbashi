import { type MouseEvent, type ReactNode, useEffect, useRef, useState } from 'react';
import type { SessionInfo } from '../../../core/api.ts';
import { BasketIcon, BrandMark, HouseIcon, MoreIcon } from '../components/icons.tsx';
import { EmptyBasket, EmptyShelf } from '../components/illustrations.tsx';
import { Notice } from '../components/Notice.tsx';
import { Toast, type ToastMessage } from '../components/Toast.tsx';
import { useFocusOnMount, useOnline, useTitle } from '../hooks.ts';
import { type Tab, TAB_PATHS, TAB_TITLES } from '../route.ts';
import { More } from './More.tsx';

const TABS: { tab: Tab; icon: ReactNode }[] = [
  { tab: 'shop', icon: <BasketIcon /> },
  { tab: 'home', icon: <HouseIcon /> },
  { tab: 'more', icon: <MoreIcon /> },
];

type Props = {
  tab: Tab;
  info: SessionInfo;
  /** The home was made just now on this device. */
  created: boolean;
  onLoggedOut(): void;
};

export function Shell({ tab, info, created, onLoggedOut }: Props) {
  const [toast, setToast] = useState<ToastMessage | null>(null);
  const [announcement, setAnnouncement] = useState('');
  const main = useRef<HTMLElement>(null);
  const heading = useFocusOnMount<HTMLHeadingElement>(created);
  const online = useOnline();
  useTitle(TAB_TITLES[tab]);

  useEffect(() => {
    if (created) setToast({ text: 'خانه ساخته شد. شما مدیر خانه هستید.' });
  }, []);

  // Focus stays on the chosen tab; the new title is spoken instead.
  useEffect(() => setAnnouncement(TAB_TITLES[tab]), [tab]);

  function skip(event: MouseEvent) {
    // The address belongs to the router.
    event.preventDefault();
    main.current?.focus();
  }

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
          <h1 ref={heading} tabIndex={-1}>
            {TAB_TITLES[tab]}
          </h1>
          <p className="brand brand-small">
            <BrandMark />
            <span>سبد خانه</span>
          </p>
        </header>

        {!online && <Notice tone="info">اینترنت قطع است.</Notice>}

        <main id="content" ref={main} tabIndex={-1}>
          {tab === 'shop' && <Empty art={<EmptyBasket />} text="فهرست خرید خالی است" />}
          {tab === 'home' && <Empty art={<EmptyShelf />} text="هنوز قلمی در خانه ثبت نشده است" />}
          {tab === 'more' && <More info={info} onLoggedOut={onLoggedOut} />}
        </main>

        <Toast message={toast} onDone={() => setToast(null)} />
        <p className="visually-hidden" aria-live="polite">
          {announcement}
        </p>
      </div>
    </div>
  );
}

function Empty({ art, text }: { art: ReactNode; text: string }) {
  return (
    <div className="empty">
      {art}
      <p>{text}</p>
    </div>
  );
}

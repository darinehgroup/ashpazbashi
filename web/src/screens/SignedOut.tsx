import { useEffect, useState } from 'react';
import { Button } from '../components/Button.tsx';
import { Gate } from '../components/Gate.tsx';
import { GroceryBag, OpenDoorHouse } from '../components/illustrations.tsx';
import { Dots } from '../components/Waiting.tsx';
import { useFocusOnMount, useTitle } from '../hooks.ts';

/** What this device knows about the home. */
export type HomeState = 'none' | 'exists' | 'checking' | 'unknown';

type Props = { home: HomeState; loggedOut: boolean; onRetry(): void };

export function SignedOut({ home, loggedOut, onRetry }: Props) {
  useTitle();
  const heading = useFocusOnMount<HTMLHeadingElement>();
  const [farewell, setFarewell] = useState('');

  useEffect(() => {
    if (!loggedOut) return;
    setFarewell('از این دستگاه خارج شدید.');
    const timer = setTimeout(() => setFarewell(''), 5000);
    return () => clearTimeout(timer);
  }, [loggedOut]);

  const title = {
    none: 'این خانه هنوز راه‌اندازی نشده است.',
    exists: 'برای ورود، از مدیر خانه پیوند دعوت بگیرید.',
    checking: 'در حال بررسی وضعیت خانه…',
    unknown: 'وضعیت خانه مشخص نشد. دوباره امتحان کنید.',
  }[home];

  return (
    <Gate art={home === 'exists' ? <OpenDoorHouse /> : <GroceryBag />}>
      <div className="intro">
        <div role="status">{farewell && <p className="farewell">{farewell}</p>}</div>
        <h1 ref={heading} tabIndex={-1}>
          {title}
        </h1>
        {home === 'none' && <p>پیوند راه‌اندازی را از لاگ سرور باز کنید.</p>}
        {/* The "sign-in code" form of the membership step goes here. */}
      </div>
      {home === 'checking' && <Dots />}
      {home === 'unknown' && (
        <Button variant="secondary" onClick={onRetry}>
          تلاش دوباره
        </Button>
      )}
    </Gate>
  );
}

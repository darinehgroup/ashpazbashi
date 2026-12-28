import type { SessionInfo } from '../../../core/api.ts';
import { useEffect, useState } from 'react';
import { Button } from '../components/Button.tsx';
import { DeviceCodeForm } from '../components/DeviceCodeForm.tsx';
import { Gate } from '../components/Gate.tsx';
import { WarningIcon } from '../components/icons.tsx';
import { LostNotice } from '../components/RejectedNotice.tsx';
import { GroceryBag, InviteHouse } from '../components/illustrations.tsx';
import { Dots } from '../components/Waiting.tsx';
import { useFocusOnMount, useTitle } from '../hooks.ts';

/** What this device knows about the home. */
export type HomeState = 'none' | 'exists' | 'checking' | 'unknown';

/** The member has just signed out here, or everywhere. */
export type Farewell = 'device' | 'all' | null;

const FAREWELLS = { device: 'از این دستگاه خارج شدید.', all: 'از همه‌ی دستگاه‌ها خارج شدید.' };

type Props = {
  home: HomeState;
  farewell: Farewell;
  /** This device was signed in, and its access has ended without its doing. */
  ended: boolean;
  /** What this device had not sent yet when its access ended. */
  lost: { type: 'add' | 'buy'; name: string }[];
  onCloseLost(): void;
  onRetry(): void;
  onSignedIn(info: SessionInfo): void;
};

export function SignedOut({ home, farewell, ended, lost, onCloseLost, onRetry, onSignedIn }: Props) {
  useTitle();
  const heading = useFocusOnMount<HTMLHeadingElement>();
  const [goodbye, setGoodbye] = useState('');

  useEffect(() => {
    if (!farewell) return;
    setGoodbye(FAREWELLS[farewell]);
    const timer = setTimeout(() => setGoodbye(''), 5000);
    return () => clearTimeout(timer);
  }, [farewell]);

  const title = {
    none: 'این خانه هنوز راه‌اندازی نشده است.',
    exists: 'برای ورود، از مدیر خانه پیوند دعوت بگیرید.',
    checking: 'در حال بررسی وضعیت خانه…',
    unknown: 'وضعیت خانه مشخص نشد. دوباره امتحان کنید.',
  }[home];

  return (
    <Gate art={home === 'none' ? <GroceryBag /> : <InviteHouse />} invitation={home !== 'none'}>
      <div className="intro">
        <div role="status">{goodbye && <p className="farewell">{goodbye}</p>}</div>
        {ended && home !== 'none' && (
          <div className="notice notice-problem ended" role="alert">
            <WarningIcon />
            <p className="notice-text">دسترسی شما به این خانه برداشته شده یا نشست تمام شده است</p>
          </div>
        )}
        {lost.length > 0 && (
          <LostNotice
            lost={lost}
            onClose={() => {
              onCloseLost();
              heading.current?.focus();
            }}
          />
        )}
        <h1 ref={heading} tabIndex={-1}>
          {title}
        </h1>
        {home === 'none' && <p>پیوند راه‌اندازی را از لاگ سرور باز کنید.</p>}
      </div>
      {home === 'exists' && <DeviceCodeForm onSignedIn={onSignedIn} />}
      {home === 'checking' && <Dots />}
      {home === 'unknown' && (
        <Button variant="secondary" onClick={onRetry}>
          تلاش دوباره
        </Button>
      )}
    </Gate>
  );
}

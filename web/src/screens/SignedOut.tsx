// The first screen: a new account, or the way back into one.
import { type FormEvent, useEffect, useState } from 'react';
import type { SessionInfo } from '../../../core/api.ts';
import { codeError } from '../code.ts';
import { AccountForm } from '../components/AccountForm.tsx';
import { Button } from '../components/Button.tsx';
import { DeviceCodeForm } from '../components/DeviceCodeForm.tsx';
import { Gate } from '../components/Gate.tsx';
import { WarningIcon } from '../components/icons.tsx';
import { LostNotice } from '../components/RejectedNotice.tsx';
import { TextField } from '../components/TextField.tsx';
import { useFocusOnMount, useTitle } from '../hooks.ts';

/** The member has just signed out here or everywhere, or has deleted the account. */
export type Farewell = 'device' | 'all' | 'deleted' | null;

const FAREWELLS = { device: 'از این دستگاه خارج شدید.', all: 'از همه‌ی دستگاه‌ها خارج شدید.', deleted: 'حساب شما حذف شد.' };

type Way = 'signup' | 'login' | 'code' | 'invite';

const TITLES: Record<Way, string> = {
  signup: 'ساخت حساب',
  login: 'ورود به آشپزباشی',
  code: 'ورود با کد',
  invite: 'پیوستن با کد دعوت',
};

type Props = {
  farewell: Farewell;
  /** This device was signed in, and its access has ended without its doing. */
  ended: boolean;
  /** Somebody was signed in here before, so they have an account. */
  known: boolean;
  /** What this device had not sent yet when its access ended. */
  lost: { type: 'add' | 'buy'; name: string }[];
  onCloseLost(): void;
  onSignedIn(info: SessionInfo, way: 'created' | 'back' | 'connected'): void;
};

export function SignedOut({ farewell, ended, known, lost, onCloseLost, onSignedIn }: Props) {
  useTitle();
  const heading = useFocusOnMount<HTMLHeadingElement>();
  const [goodbye, setGoodbye] = useState('');
  const [way, setWay] = useState<Way>(known && farewell !== 'deleted' ? 'login' : 'signup');

  useEffect(() => {
    if (!farewell) return;
    setGoodbye(FAREWELLS[farewell]);
    const timer = setTimeout(() => setGoodbye(''), 5000);
    return () => clearTimeout(timer);
  }, [farewell]);

  function go(next: Way) {
    setWay(next);
    heading.current?.focus();
  }
  const link = (next: Way, label: string) => (
    <button type="button" className="gate-link" onClick={() => go(next)}>
      {label}
    </button>
  );

  return (
    <Gate>
      <div className="intro">
        <div role="status">{goodbye && <p className="farewell">{goodbye}</p>}</div>
        {ended && (
          <div className="notice notice-problem ended" role="alert">
            <WarningIcon />
            <p className="notice-text">نشست شما تمام شده یا دسترسی‌تان به خانه برداشته شده است. دوباره وارد شوید.</p>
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
        <h1 ref={heading} tabIndex={-1} id="gate-title">
          {TITLES[way]}
        </h1>
        {way === 'signup' && <p>با شماره‌ی همراهتان یک خانه بسازید؛ بعد بقیه‌ی خانواده را دعوت کنید.</p>}
      </div>

      {way === 'signup' && (
        <AccountForm
          key="signup"
          kind="signup"
          labelledBy="gate-title"
          submitLabel="ساختن حساب و خانه"
          busyLabel="در حال ساختن خانه…"
          onSignedIn={(info) => onSignedIn(info, 'created')}
        />
      )}
      {way === 'login' && (
        <AccountForm key="login" kind="login" labelledBy="gate-title" submitLabel="ورود" busyLabel="در حال ورود…" onSignedIn={(info) => onSignedIn(info, 'back')} />
      )}
      {way === 'code' && <DeviceCodeForm onSignedIn={(info) => onSignedIn(info, 'connected')} />}
      {way === 'invite' && <InviteCode />}

      <nav className="gate-links" aria-label="راه‌های دیگر ورود">
        {way !== 'login' && link('login', 'حساب دارم؛ ورود')}
        {way !== 'signup' && link('signup', 'حساب ندارم؛ ساخت حساب')}
        {way !== 'invite' && link('invite', 'کد دعوت دارم')}
        {way !== 'code' && link('code', way === 'login' ? 'رمز یادم نیست' : 'ورود با کد دستگاه دیگر')}
      </nav>
    </Gate>
  );
}

/** An invite that came as a code: in the app from the store no link leads to this page. */
function InviteCode() {
  const [code, setCode] = useState('');
  const [error, setError] = useState('');

  function open(event: FormEvent) {
    event.preventDefault();
    // The whole link may have been pasted.
    const typed = code.trim().split('/').at(-1)!.toUpperCase();
    const found = codeError(typed);
    setError(found);
    if (!found) location.hash = `#/join/${typed}`;
  }

  return (
    <form className="join-form" noValidate onSubmit={open} aria-labelledby="gate-title">
      <TextField
        label="کد دعوت"
        hint="۱۲ نویسه که مدیر خانه برایتان فرستاده است، یا خود پیوند دعوت"
        placeholder="XXXX-XXXX-XXXX"
        dir="ltr"
        autoCapitalize="characters"
        autoComplete="off"
        autoCorrect="off"
        spellCheck={false}
        enterKeyHint="go"
        required
        value={code}
        error={error}
        onChange={(event) => {
          setCode(event.target.value);
          setError('');
        }}
      />
      <Button variant="primary" type="submit" className="button-wide">
        ادامه
      </Button>
    </form>
  );
}

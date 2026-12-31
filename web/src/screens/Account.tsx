// "My account": the number, the password, and the homes this account belongs to.
import { type FormEvent, type ReactNode, useRef, useState } from 'react';
import type { Account, SessionInfo } from '../../../core/api.ts';
import { type Actions, NEEDS_NET } from '../actions.tsx';
import { call, type Failure } from '../api.ts';
import { Button } from '../components/Button.tsx';
import { ConfirmDialog } from '../components/ConfirmDialog.tsx';
import { HomeIcon } from '../components/icons.tsx';
import { Notice } from '../components/Notice.tsx';
import { PasswordField } from '../components/PasswordField.tsx';
import { LoadFailed } from '../components/rows.tsx';
import { TextField } from '../components/TextField.tsx';
import { useCut } from '../hooks.ts';
import { fieldError, nameError } from '../names.ts';
import { dropSubscription, forgetDevice } from '../push.ts';
import { useRead } from '../useRead.ts';
import type { Farewell } from './SignedOut.tsx';

type Props = {
  actions: Actions;
  /** Before a request that ends this session, and again if it fails. */
  onLeaving(leaving: boolean): void;
  /** This device goes on in another home. */
  onMoved(info: SessionInfo): void;
  onLoggedOut(farewell: Farewell): void;
};

const messageOf = ({ status, message }: Failure) => (status === 0 ? 'جوابی نرسید. اتصال اینترنت را بررسی کنید.' : message);

export function AccountPage({ actions, onLeaving, onMoved, onLoggedOut }: Props) {
  const page = useRead<Account>('/api/account', undefined);
  const cutOff = useCut() !== null;
  const offline = cutOff ? () => actions.explain(NEEDS_NET) : undefined;
  const [problem, setProblem] = useState('');
  const [moving, setMoving] = useState(0);
  const [adding, setAdding] = useState(false);
  const [asking, setAsking] = useState<'leave' | 'delete' | null>(null);
  const account = page.data;

  /** A request after which the device is in another home. */
  async function move(path: string, body: object): Promise<string | null> {
    if (offline) {
      offline();
      return '';
    }
    onLeaving(true);
    await forgetDevice();
    const result = await call<SessionInfo>(path, body);
    if (result.ok) {
      onMoved(result.data);
      return null;
    }
    onLeaving(false);
    return messageOf(result.failure);
  }

  async function open(homeId: number) {
    if (moving) return;
    setMoving(homeId);
    setProblem((await move('/api/account/switch', { homeId })) ?? '');
    setMoving(0);
  }

  if (!account) {
    return (
      <div className="page">
        {page.failure ? <LoadFailed title="حساب بار نشد" failure={page.failure} onRetry={page.reload} /> : <p className="hint" role="status">در حال بار شدن…</p>}
      </div>
    );
  }
  if (account.phone === null) return <NewAccount offline={offline} onMade={page.set} />;
  const current = account.homes.find((home) => home.current)!;

  return (
    <div className="page account-page">
      {problem && <Notice tone="problem">{problem}</Notice>}
      <section className="card" aria-labelledby="account-phone">
        <h2 id="account-phone">شماره‌ی من</h2>
        <p className="account-phone">
          <bdi dir="ltr">{account.phone}</bdi>
        </p>
        <p className="hint">با همین شماره و رمزتان در هر دستگاهی وارد می‌شوید. بقیه‌ی اعضا شماره‌ی شما را نمی‌بینند.</p>
      </section>

      <section className="card" aria-labelledby="account-homes">
        <h2 id="account-homes">خانه‌های من</h2>
        <ul className="homes">
          {account.homes.map((home) => (
            <li key={home.id} data-current={home.current || undefined}>
              <HomeIcon />
              <span className="homes-name">
                <bdi dir="auto">{home.name}</bdi>
                <span className="role">{home.role === 'admin' ? 'مدیر' : 'عضو'}</span>
              </span>
              {home.current ? (
                <span className="homes-current">همین‌جا هستید</span>
              ) : (
                <Button variant="secondary" className="button-small" busy={moving === home.id} offline={offline} onClick={() => void open(home.id)}>
                  رفتن<span className="visually-hidden"> به {home.name}</span>
                </Button>
              )}
            </li>
          ))}
        </ul>
        {adding ? (
          <NewHome offline={offline} onCreate={(name) => move('/api/account/homes', { name })} onCancel={() => setAdding(false)} />
        ) : (
          <Button variant="secondary" onClick={() => setAdding(true)}>
            ساختن یک خانه‌ی دیگر
          </Button>
        )}
      </section>

      <NewPassword offline={offline} onDone={() => actions.setToast({ text: 'رمز عوض شد. دستگاه‌های دیگرتان باید دوباره وارد شوند.' })} />

      <section className="card account-end" aria-labelledby="account-end">
        <h2 id="account-end">رفتن</h2>
        <Button variant="secondary" offline={offline} aria-haspopup="dialog" onClick={() => setAsking('leave')}>
          خروج از «{current.name}»
        </Button>
        <Button variant="danger" offline={offline} aria-haspopup="dialog" onClick={() => setAsking('delete')}>
          حذف حساب من
        </Button>
      </section>

      {asking === 'leave' && <Leave home={current.name} onLeave={() => move('/api/account/leave', {})} onClose={() => setAsking(null)} />}
      {asking === 'delete' && (
        <DeleteAccount
          onClose={() => setAsking(null)}
          onLeaving={onLeaving}
          onDeleted={() => {
            void dropSubscription();
            onLoggedOut('deleted');
          }}
        />
      )}
    </div>
  );
}

type Offline = (() => void) | undefined;

/** Somebody who was here before there were accounts. */
function NewAccount({ offline, onMade }: { offline: Offline; onMade(account: Account): void }) {
  const [values, setValues] = useState({ phone: '', password: '' });
  const [errors, setErrors] = useState({ phone: '', password: '' });
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy || offline) return offline?.();
    const found = { phone: fieldError('phone', values.phone), password: fieldError('password', values.password) };
    setErrors(found);
    if (found.phone || found.password) return;
    setBusy(true);
    const result = await call<Account>('/api/account', values);
    setBusy(false);
    if (result.ok) return onMade(result.data);
    const about = result.failure.error === 'weak_password' ? 'password' : 'phone';
    setErrors({ phone: '', password: '', [about]: messageOf(result.failure) });
  }

  const change = (name: 'phone' | 'password') => (event: { target: HTMLInputElement }) => {
    const { value } = event.target;
    setValues((old) => ({ ...old, [name]: value }));
    setErrors((old) => ({ ...old, [name]: '' }));
  };

  return (
    <div className="page account-page">
      <form className="card account-form" noValidate onSubmit={submit} aria-labelledby="new-account">
        <h2 id="new-account">شماره و رمز بگذارید</h2>
        <p>از این به بعد با شماره و رمزتان وارد می‌شوید و اگر گوشی عوض شود، خانه‌تان سر جایش است.</p>
        <TextField
          label="شماره‌ی همراه"
          placeholder="۰۹۱۲۳۴۵۶۷۸۹"
          type="tel"
          dir="ltr"
          className="phone-input"
          inputMode="tel"
          autoComplete="username"
          announce
          value={values.phone}
          error={errors.phone}
          onChange={change('phone')}
        />
        <PasswordField label="رمز" hint="دست‌کم ۸ نویسه" autoComplete="new-password" announce value={values.password} error={errors.password} onChange={change('password')} />
        <Button variant="primary" type="submit" busy={busy}>
          ثبت
        </Button>
      </form>
    </div>
  );
}

function NewHome({ offline, onCreate, onCancel }: { offline: Offline; onCreate(name: string): Promise<string | null>; onCancel(): void }) {
  const [name, setName] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy || offline) return offline?.();
    const found = nameError('homeName', name);
    setError(found);
    if (found) return;
    setBusy(true);
    const refused = await onCreate(name);
    if (refused === null) return;
    setBusy(false);
    setError(refused);
  }

  return (
    <form className="inline-form" noValidate onSubmit={submit}>
      <TextField
        label="نام خانه‌ی تازه"
        placeholder="مثلاً خانه‌ی مامان"
        autoFocus
        announce
        value={name}
        error={error}
        onChange={(event) => {
          setName(event.target.value);
          setError('');
        }}
      />
      <div className="button-pair">
        <Button variant="primary" type="submit" busy={busy}>
          ساختن
        </Button>
        <Button variant="secondary" onClick={onCancel}>
          انصراف
        </Button>
      </div>
    </form>
  );
}

function NewPassword({ offline, onDone }: { offline: Offline; onDone(): void }) {
  const [password, setPassword] = useState('');
  const [next, setNext] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy || offline) return offline?.();
    const found = fieldError('password', next);
    setError(found);
    if (found) return;
    setBusy(true);
    // Right after signing in with a code the old one may be left out: it was forgotten.
    const result = await call('/api/account/password', { ...(password ? { password } : {}), newPassword: next });
    setBusy(false);
    if (!result.ok) return setError(messageOf(result.failure));
    setPassword('');
    setNext('');
    onDone();
  }

  return (
    <form className="card account-form" noValidate onSubmit={submit} aria-labelledby="new-password">
      <h2 id="new-password">عوض کردن رمز</h2>
      <PasswordField label="رمز فعلی" hint="اگر همین الان با کد وارد شده‌اید، خالی بگذارید." autoComplete="current-password" value={password} onChange={(event) => setPassword(event.target.value)} />
      <PasswordField
        label="رمز تازه"
        hint="دست‌کم ۸ نویسه"
        autoComplete="new-password"
        announce
        value={next}
        error={error}
        onChange={(event) => {
          setNext(event.target.value);
          setError('');
        }}
      />
      <Button variant="secondary" type="submit" busy={busy}>
        عوض کن
      </Button>
    </form>
  );
}

/** One question with its own request; it stays open while that runs or when it fails. */
function Question(props: { title: string; text: string; detail?: ReactNode; confirm: string; busyLabel: string; onConfirm(): Promise<string | null>; onClose(): void }) {
  const opener = useRef(document.activeElement as HTMLElement | null);
  const cutOff = useCut() !== null;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function run() {
    if (busy) return;
    setBusy(true);
    const refused = await props.onConfirm();
    if (refused === null) return;
    setBusy(false);
    setError(refused);
  }

  return (
    <ConfirmDialog
      title={props.title}
      text={props.text}
      detail={props.detail}
      safeLabel="می‌مانم"
      confirmLabel={error ? 'تلاش دوباره' : props.confirm}
      busyLabel={props.busyLabel}
      busy={busy}
      error={error}
      offline={cutOff}
      opener={opener}
      onSafe={props.onClose}
      onConfirm={() => void run()}
    />
  );
}

function Leave({ home, onLeave, onClose }: { home: string; onLeave(): Promise<string | null>; onClose(): void }) {
  return (
    <Question
      title={`خروج از «${home}»`}
      text="دیگر این خانه را نمی‌بینید. اگر تنها عضوش باشید، خانه و همه‌ی چیزهایش پاک می‌شود."
      detail="اگر مدیر باشید، قدیمی‌ترین عضو مدیر می‌شود."
      confirm="از این خانه می‌روم"
      busyLabel="در حال خروج…"
      onConfirm={onLeave}
      onClose={onClose}
    />
  );
}

function DeleteAccount({ onClose, onLeaving, onDeleted }: { onClose(): void; onLeaving(leaving: boolean): void; onDeleted(): void }) {
  const [password, setPassword] = useState('');

  async function remove(): Promise<string | null> {
    onLeaving(true);
    const result = await call('/api/account', { password }, 'DELETE');
    if (result.ok) {
      onDeleted();
      return null;
    }
    onLeaving(false);
    return messageOf(result.failure);
  }

  return (
    <Question
      title="حذف حساب"
      text="حساب شما و خانه‌هایی که تنها عضوشان هستید پاک می‌شوند و برنمی‌گردند. اشتراک بازار را جداگانه از خود بازار لغو کنید."
      detail={<PasswordField label="رمزتان را بنویسید" autoComplete="current-password" value={password} onChange={(event) => setPassword(event.target.value)} />}
      confirm="حسابم را حذف کن"
      busyLabel="در حال حذف…"
      onConfirm={remove}
      onClose={onClose}
    />
  );
}

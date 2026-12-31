import { type FormEvent, type ReactNode, useEffect, useState } from 'react';
import type { PanelSession } from '../../../core/panel.ts';
import { Button } from '../components/Button.tsx';
import { Wordmark } from '../components/brand.tsx';
import { Notice } from '../components/Notice.tsx';
import { PasswordField } from '../components/PasswordField.tsx';
import { ask, onSignedOut } from './ask.ts';
import { AccountsPart, HomesPart, LogPart, PurchasesPart } from './Lists.tsx';
import { ReportPart } from './ReportPart.tsx';
import { SettingsPart } from './SettingsPart.tsx';

const PARTS = {
  report: { label: 'گزارش', show: () => <ReportPart /> },
  accounts: { label: 'حساب‌ها', show: () => <AccountsPart /> },
  homes: { label: 'خانه‌ها', show: () => <HomesPart /> },
  purchases: { label: 'خریدها', show: () => <PurchasesPart /> },
  settings: { label: 'تنظیمات', show: () => <SettingsPart /> },
  log: { label: 'کارهای پنل', show: () => <LogPart /> },
} satisfies Record<string, { label: string; show(): ReactNode }>;
type PartName = keyof typeof PARTS;

/** The code of the link that the server has printed, "/panel/#XXXX-XXXX-XXXX"; it leaves the address at once. */
const linkCode = /^#([A-Z2-9]{4}(?:-[A-Z2-9]{4}){2})$/.exec(location.hash)?.[1] ?? null;
if (linkCode) history.replaceState(null, '', location.pathname);

export function Panel() {
  const [session, setSession] = useState<PanelSession | null>(null);
  const [failed, setFailed] = useState('');
  const [code, setCode] = useState(linkCode);
  const [part, setPart] = useState<PartName>('report');

  async function look() {
    setFailed('');
    const result = await ask<PanelSession>('/session');
    if (result.ok) setSession(result.data);
    else setFailed(result.message);
  }
  useEffect(() => {
    onSignedOut(() => setSession((old) => old && { ...old, signedIn: false }));
    void look();
  }, []);

  if (failed) {
    return (
      <Door title="پنل باز نشد">
        <Notice tone="problem">{failed}</Notice>
        <Button variant="secondary" onClick={() => void look()}>
          تلاش دوباره
        </Button>
      </Door>
    );
  }
  if (!session) return <Door title="در حال باز شدن…" />;
  const enter = () => {
    setCode(null);
    setSession({ ready: true, signedIn: true });
  };
  if (code) {
    return (
      <Door title="رمز پنل را بگذارید">
        <PasswordForm label="رمز تازه" hint="دست‌کم ۸ نویسه" submit="ثبت و ورود" isNew send={(password) => ask('/setup', { code, password })} onDone={enter} />
      </Door>
    );
  }
  if (!session.ready) {
    return (
      <Door title="پنل هنوز رمز ندارد">
        <p>
          روی سرور <bdi dir="ltr">npm run panel-link</bdi> را اجرا کنید و پیوندی را که چاپ می‌شود باز کنید.
        </p>
      </Door>
    );
  }
  if (!session.signedIn) {
    return (
      <Door title="ورود به پنل">
        <PasswordForm label="رمز پنل" submit="ورود" send={(password) => ask('/login', { password })} onDone={enter} />
        <p className="hint">
          رمز یادتان رفته؟ روی سرور <bdi dir="ltr">npm run panel-link</bdi> را اجرا کنید.
        </p>
      </Door>
    );
  }

  return (
    <div className="panel">
      <header className="panel-bar">
        <Wordmark />
        <h1>پنل مدیریت</h1>
        <Button
          variant="secondary"
          className="button-small"
          onClick={() => void ask('/logout', {}).then(({ ok }) => ok && setSession({ ready: true, signedIn: false }))}
        >
          خروج
        </Button>
      </header>
      <nav aria-label="بخش‌های پنل">
        <ul className="panel-tabs">
          {(Object.keys(PARTS) as PartName[]).map((name) => (
            <li key={name}>
              <button type="button" aria-current={part === name ? 'page' : undefined} onClick={() => setPart(name)}>
                {PARTS[name].label}
              </button>
            </li>
          ))}
        </ul>
      </nav>
      <main>
        <h2 className="panel-title">{PARTS[part].label}</h2>
        {PARTS[part].show()}
      </main>
    </div>
  );
}

function Door({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <main className="panel-door card">
      <Wordmark />
      <h1>{title}</h1>
      {children}
    </main>
  );
}

type FormProps = {
  label: string;
  hint?: string;
  submit: string;
  isNew?: boolean;
  send(password: string): Promise<{ ok: true } | { ok: false; message: string }>;
  onDone(): void;
};

function PasswordForm({ label, hint, submit, isNew = false, send, onDone }: FormProps) {
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function run(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    const result = await send(password);
    setBusy(false);
    if (result.ok) onDone();
    else setError(result.message);
  }

  return (
    <form className="inline-form" noValidate onSubmit={(event) => void run(event)}>
      <PasswordField
        label={label}
        {...(hint ? { hint } : {})}
        autoFocus
        autoComplete={isNew ? 'new-password' : 'current-password'}
        announce
        value={password}
        error={error}
        onChange={(event) => {
          setPassword(event.target.value);
          setError('');
        }}
      />
      <Button variant="primary" type="submit" busy={busy}>
        {submit}
      </Button>
    </form>
  );
}

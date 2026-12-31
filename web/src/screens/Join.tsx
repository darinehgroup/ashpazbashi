// The page behind an invite: whoever has an account joins with it, the others make one on the way.
import { useEffect, useRef, useState } from 'react';
import type { CodeCheck, CodeStatus, SessionInfo } from '../../../core/api.ts';
import { call, type Failure, send } from '../api.ts';
import { AccountForm } from '../components/AccountForm.tsx';
import { Button } from '../components/Button.tsx';
import { Gate } from '../components/Gate.tsx';
import { Notice } from '../components/Notice.tsx';
import { TextField } from '../components/TextField.tsx';
import { Dots } from '../components/Waiting.tsx';
import { replaceHash, useFocusOnMount, useTitle, useWait } from '../hooks.ts';
import { nameError } from '../names.ts';
import { TAB_PATHS } from '../route.ts';

type Dead = Exclude<CodeStatus, 'valid'>;

type Phase =
  | { name: 'checking' | Dead }
  | { name: 'form'; home: string }
  | { name: 'limited'; seconds: number }
  | { name: 'failed'; message: string };

const DEAD: Record<Dead, { title: string; text: string }> = {
  used: { title: 'این دعوت قبلاً استفاده شده است.', text: 'از مدیر خانه دعوت تازه بخواهید.' },
  expired: { title: 'مهلت ۴۸ ساعته‌ی این دعوت تمام شده است.', text: 'از مدیر خانه دعوت تازه بخواهید.' },
  revoked: { title: 'مدیر خانه این دعوت را لغو کرده است.', text: 'برای پیوستن، از مدیر خانه دعوت تازه بخواهید.' },
  invalid: { title: 'این پیوند دعوت معتبر نیست.', text: 'پیوند را دوباره از مدیر خانه بگیرید.' },
};

/** The errors that mean the invite itself is over. */
const ENDS: Record<string, Dead> = {
  invalid_code: 'invalid',
  code_used: 'used',
  code_expired: 'expired',
  code_revoked: 'revoked',
};

type Props = {
  code: string;
  /** The name of who is signed in on this device already. */
  member: string | null;
  onSignedIn(info: SessionInfo): void;
};

export function Join({ code, member, onSignedIn }: Props) {
  useTitle('پیوستن به خانه');
  const [phase, setPhase] = useState<Phase>({ name: 'checking' });
  const waiting = useWait(phase.name === 'limited' ? phase : null);

  async function check() {
    setPhase({ name: 'checking' });
    const result = await send<CodeCheck>('/api/codes/check', { kind: 'invite', code });
    if (result.ok) {
      const { status, home = '' } = result.data;
      return setPhase(status === 'valid' ? { name: 'form', home } : { name: status });
    }
    const { status, message, retryAfter } = result.failure;
    if (status === 429) setPhase({ name: 'limited', seconds: retryAfter ?? 60 });
    else setPhase({ name: 'failed', message: status === 0 ? 'اتصال اینترنت را بررسی کنید.' : message });
  }

  useEffect(() => void check(), []);

  /** An invite that has ended meanwhile takes the place of the form. */
  function onRefused({ error }: Failure): boolean {
    if (!(error in ENDS)) return false;
    setPhase({ name: ENDS[error]! });
    return true;
  }

  return (
    <Gate>
      {phase.name === 'checking' && (
        <div className="content checking" role="status">
          <p>در حال بررسی پیوند…</p>
          <Dots />
        </div>
      )}
      {phase.name === 'form' &&
        (member === null ? (
          <Newcomer code={code} home={phase.home} onSignedIn={onSignedIn} onRefused={onRefused} />
        ) : (
          <WithAccount code={code} home={phase.home} member={member} onSignedIn={onSignedIn} onRefused={onRefused} canLeave />
        ))}
      {(phase.name === 'failed' || phase.name === 'limited') && (
        <>
          <Heading
            key={phase.name}
            title={phase.name === 'failed' ? 'پیوند بررسی نشد.' : 'تعداد تلاش‌ها زیاد است'}
            text={phase.name === 'failed' ? phase.message : 'چند دقیقه‌ی دیگر دوباره امتحان کنید.'}
          />
          <Button variant="secondary" className="button-wide" inactive={waiting} onClick={check}>
            تلاش دوباره
          </Button>
        </>
      )}
      {phase.name in DEAD && <Heading key={phase.name} {...DEAD[phase.name as Dead]} />}
      {phase.name !== 'form' && phase.name !== 'checking' && member !== null && <Away />}
    </Gate>
  );
}

const Away = () => (
  <button type="button" className="gate-link" onClick={() => replaceHash(TAB_PATHS.today)}>
    برگشت به خانه‌ی خودم
  </button>
);

/** The title of a state; focus reads it out once. */
function Heading({ title, text, id }: { title: React.ReactNode; text?: string; id?: string }) {
  const heading = useFocusOnMount<HTMLHeadingElement>();
  return (
    <div className="intro">
      <h1 ref={heading} tabIndex={-1} id={id}>
        {title}
      </h1>
      {text && <p>{text}</p>}
    </div>
  );
}

const invitedTo = (home: string) => (
  <>
    دعوت به «<bdi dir="auto">{home}</bdi>»
  </>
);

type FormProps = {
  code: string;
  home: string;
  onSignedIn(info: SessionInfo): void;
  onRefused(failure: Failure): boolean;
};

function Newcomer({ code, home, onSignedIn, onRefused }: FormProps) {
  const [hasAccount, setHasAccount] = useState(false);
  const [account, setAccount] = useState<SessionInfo | null>(null);
  if (account) return <WithAccount code={code} home={home} member={account.member.name} onSignedIn={onSignedIn} onRefused={onRefused} atOnce />;
  return (
    <>
      <Heading id="gate-title" title={invitedTo(home)} text={hasAccount ? 'با حسابتان وارد شوید تا به این خانه بپیوندید.' : 'یک حساب بسازید تا به این خانه بپیوندید.'} />
      {hasAccount ? (
        <AccountForm key="login" kind="login" labelledBy="gate-title" submitLabel="ورود و پیوستن" busyLabel="در حال ورود…" onSignedIn={setAccount} />
      ) : (
        <AccountForm
          key="signup"
          kind="signup"
          invite={code}
          labelledBy="gate-title"
          submitLabel="ورود به خانه"
          busyLabel="در حال ورود…"
          onSignedIn={onSignedIn}
          onRefused={onRefused}
        />
      )}
      <nav className="gate-links" aria-label="راه‌های دیگر پیوستن">
        <button type="button" className="gate-link" onClick={() => setHasAccount(!hasAccount)}>
          {hasAccount ? 'حساب ندارم؛ ساخت حساب' : 'حساب دارم؛ ورود'}
        </button>
      </nav>
    </>
  );
}

/** Joins with the account of this device. The own home stays; one can go back and forth. */
function WithAccount({ code, home, member, onSignedIn, onRefused, atOnce = false, canLeave = false }: FormProps & { member: string; atOnce?: boolean; canLeave?: boolean }) {
  const [name, setName] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [problem, setProblem] = useState('');
  const [busy, setBusy] = useState(false);
  const sending = useRef(false);

  async function join() {
    if (sending.current) return;
    if (name !== null) {
      const found = nameError('memberName', name);
      setError(found);
      if (found) return;
    }
    sending.current = true;
    setBusy(true);
    setProblem('');
    const result = await call<SessionInfo>('/api/join', { code, ...(name === null ? {} : { name }) });
    sending.current = false;
    setBusy(false);
    if (result.ok) return onSignedIn(result.data);
    const { failure } = result;
    if (failure.error === 'name_taken' || failure.error === 'invalid_member_name') {
      // Somebody there has the same name; only then is another one asked for.
      setName((old) => old ?? member);
      return setError(failure.message);
    }
    if (!onRefused(failure)) setProblem(failure.status === 0 ? 'پیوستن تأیید نشد. اتصال اینترنت را بررسی کنید.' : failure.message);
  }

  useEffect(() => void (atOnce && join()), []);

  return (
    <>
      <Heading
        title={invitedTo(home)}
        text={atOnce ? undefined : `با نام ${member} می‌پیوندید. خانه‌ی خودتان سر جایش می‌ماند و هر وقت خواستید برمی‌گردید.`}
      />
      {problem && <Notice tone="problem">{problem}</Notice>}
      {name !== null && (
        <TextField
          label="نام شما در این خانه"
          value={name}
          error={error}
          announce
          autoComplete="off"
          onChange={(event) => {
            setName(event.target.value);
            setError('');
          }}
        />
      )}
      <Button variant="primary" className="button-wide" busy={busy} onClick={() => void join()}>
        {busy ? 'در حال ورود…' : 'پیوستن به این خانه'}
      </Button>
      {canLeave && <Away />}
    </>
  );
}

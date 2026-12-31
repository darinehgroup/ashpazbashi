// The page behind an invite link: one name, one button.
import { type FormEvent, useEffect, useRef, useState } from 'react';
import type { CodeCheck, CodeStatus, SessionInfo } from '../../../core/api.ts';
import { type Failure, send } from '../api.ts';
import { Button } from '../components/Button.tsx';
import { Gate } from '../components/Gate.tsx';
import { InviteHouse } from '../components/illustrations.tsx';
import { Notice } from '../components/Notice.tsx';
import { TextField } from '../components/TextField.tsx';
import { Dots } from '../components/Waiting.tsx';
import { replaceHash, useFocusOnMount, useTitle, useWait } from '../hooks.ts';
import { nameError } from '../names.ts';
import { TAB_PATHS } from '../route.ts';

type Dead = Exclude<CodeStatus, 'valid'>;

type Phase =
  | { name: 'checking' | 'form' | Dead }
  | { name: 'limited'; seconds: number }
  | { name: 'failed'; message: string };

const DEAD: Record<Dead, { title: string; text: string }> = {
  used: { title: 'این دعوت قبلاً استفاده شده است.', text: 'از مدیر خانه دعوت تازه بخواهید.' },
  expired: { title: 'مهلت ۴۸ ساعته‌ی این دعوت تمام شده است.', text: 'از مدیر خانه دعوت تازه بخواهید.' },
  revoked: { title: 'مدیر خانه این دعوت را لغو کرده است.', text: 'برای پیوستن، از مدیر خانه دعوت تازه بخواهید.' },
  invalid: { title: 'این پیوند دعوت معتبر نیست.', text: 'پیوند را دوباره از مدیر خانه بگیرید.' },
};

/** The errors of POST /api/join that mean the invite itself is over. */
const ENDS: Record<string, Dead> = {
  invalid_code: 'invalid',
  code_used: 'used',
  code_expired: 'expired',
  code_revoked: 'revoked',
};

type Props = {
  code: string;
  /** The name of who is signed in on this device already; then the invite stays untouched. */
  member: string | null;
  onSignedIn(info: SessionInfo): void;
};

export function Join({ code, member, onSignedIn }: Props) {
  useTitle('پیوستن به خانه');
  return (
    <Gate art={<InviteHouse />} invitation>
      {member === null ? (
        <Invitation code={code} onSignedIn={onSignedIn} />
      ) : (
        <>
          <Heading
            title={
              <>
                شما با نام <bdi dir="auto">{member}</bdi> وارد هستید
              </>
            }
          />
          <Button variant="primary" className="button-wide" onClick={() => replaceHash(TAB_PATHS.shop)}>
            رفتن به فهرست
          </Button>
        </>
      )}
    </Gate>
  );
}

function Invitation({ code, onSignedIn }: { code: string; onSignedIn(info: SessionInfo): void }) {
  const [phase, setPhase] = useState<Phase>({ name: 'checking' });
  const waiting = useWait(phase.name === 'limited' ? phase : null);

  async function check() {
    setPhase({ name: 'checking' });
    const result = await send<CodeCheck>('/api/codes/check', { kind: 'invite', code });
    if (result.ok) return setPhase({ name: result.data.status === 'valid' ? 'form' : result.data.status });
    const { status, message, retryAfter } = result.failure;
    if (status === 429) setPhase({ name: 'limited', seconds: retryAfter ?? 60 });
    else setPhase({ name: 'failed', message: status === 0 ? 'اتصال اینترنت را بررسی کنید.' : message });
  }

  useEffect(() => void check(), []);

  if (phase.name === 'checking') {
    return (
      <div className="content checking" role="status">
        <p>در حال بررسی پیوند…</p>
        <Dots />
      </div>
    );
  }
  if (phase.name === 'form') return <JoinForm code={code} onSignedIn={onSignedIn} onEnd={(name) => setPhase({ name })} />;
  if (phase.name === 'failed' || phase.name === 'limited') {
    return (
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
    );
  }
  return <Heading key={phase.name} {...DEAD[phase.name]} />;
}

/** The title of a state; focus reads it out once. */
function Heading({ title, text }: { title: React.ReactNode; text?: string }) {
  const heading = useFocusOnMount<HTMLHeadingElement>();
  return (
    <div className="intro">
      <h1 ref={heading} tabIndex={-1}>
        {title}
      </h1>
      {text && <p>{text}</p>}
    </div>
  );
}

type FormProps = { code: string; onSignedIn(info: SessionInfo): void; onEnd(state: Dead): void };

type Problem = { kind: 'error'; message: string; uncertain: boolean } | { kind: 'limited'; seconds: number };

function JoinForm({ code, onSignedIn, onEnd }: FormProps) {
  const [name, setName] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<Problem | null>(null);
  const waiting = useWait(problem?.kind === 'limited' ? problem : null);
  const sending = useRef(false);
  const edited = useRef(false);
  const input = useRef<HTMLInputElement>(null);
  // The name of the home is not known before joining.
  const heading = useFocusOnMount<HTMLHeadingElement>();

  function fail({ status, message, retryAfter }: Failure) {
    if (status === 429) return setProblem({ kind: 'limited', seconds: retryAfter ?? 60 });
    // Without a clear answer this device may or may not have joined.
    const uncertain = status === 0 || status >= 500;
    setProblem({ kind: 'error', message: uncertain ? 'ورود تأیید نشد. اتصال اینترنت را بررسی کنید.' : message, uncertain });
    input.current?.focus();
  }

  async function join() {
    if (problem?.kind === 'error' && problem.uncertain) {
      const session = await send<SessionInfo>('/api/session');
      if (session.ok) return onSignedIn(session.data);
      if (session.failure.status !== 401) return fail(session.failure);
    }
    const result = await send<SessionInfo>('/api/join', { code, name });
    if (result.ok) return onSignedIn(result.data);

    const { error: kind, message } = result.failure;
    if (kind in ENDS) return onEnd(ENDS[kind]!);
    if (kind === 'name_taken' || kind === 'invalid_member_name') {
      setProblem(null);
      setError(message);
      input.current?.focus();
    } else fail(result.failure);
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (sending.current || waiting) return;
    const found = nameError('memberName', name);
    setError(found);
    if (found) return input.current?.focus();
    sending.current = true;
    setBusy(true);
    await join();
    sending.current = false;
    setBusy(false);
  }

  return (
    <section className="content" aria-labelledby="welcome-title">
      <h1 ref={heading} tabIndex={-1} id="welcome-title">
        به آشپزباشی خوش آمدید
      </h1>
      <form className="join-form" noValidate onSubmit={submit} aria-labelledby="welcome-title">
        {problem?.kind === 'error' && <Notice tone="problem">{problem.message}</Notice>}
        {problem?.kind === 'limited' && (
          <Notice tone="problem">
            <strong>تعداد تلاش‌ها زیاد است</strong>
            <p>چند دقیقه‌ی دیگر دوباره امتحان کنید.</p>
          </Notice>
        )}
        <TextField
          ref={input}
          label="نام شما"
          placeholder="مثلاً علی"
          name="name"
          dir="auto"
          autoComplete="given-name"
          inputMode="text"
          enterKeyHint="done"
          required
          readOnly={busy}
          value={name}
          error={error}
          onChange={(event) => {
            const value = event.target.value;
            edited.current = true;
            setName(value);
            if (error) setError(nameError('memberName', value));
          }}
          onBlur={() => edited.current && setError((old) => old || nameError('memberName', name))}
        />
        <Button
          variant="primary"
          type="submit"
          className="button-wide"
          busy={busy}
          inactive={waiting}
          // Keeps the focus in the field: a message appearing on blur would move the button away from the finger.
          onMouseDown={(event) => event.preventDefault()}
        >
          {busy ? 'در حال ورود…' : problem?.kind === 'error' ? 'تلاش دوباره' : 'ورود به خانه'}
        </Button>
        <p className="visually-hidden" role="status">
          {busy ? 'در حال ورود…' : ''}
        </p>
      </form>
    </section>
  );
}

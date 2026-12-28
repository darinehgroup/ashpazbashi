import { type FormEvent, type KeyboardEvent, type ReactNode, useEffect, useRef, useState } from 'react';
import type { CodeCheck, SessionInfo } from '../../../core/api.ts';
import { type Failure, send } from '../api.ts';
import { Button } from '../components/Button.tsx';
import { Gate } from '../components/Gate.tsx';
import { ForwardIcon } from '../components/icons.tsx';
import { GroceryBag } from '../components/illustrations.tsx';
import { Notice } from '../components/Notice.tsx';
import { TextField } from '../components/TextField.tsx';
import { Dots } from '../components/Waiting.tsx';
import { useFocusOnMount, useOnline, useTitle } from '../hooks.ts';
import { type NameField, nameError } from '../names.ts';

type Phase =
  | { name: 'checking' | 'form' | 'invalid' | 'built' }
  | { name: 'limited'; seconds: number }
  | { name: 'failed'; message: string };

type Props = {
  code: string;
  /** created: this device has just made the home. */
  onSignedIn(info: SessionInfo, created: boolean): void;
  /** What the server has told this screen about the home. */
  onHomeLearned(home: 'none' | 'exists'): void;
};

const TOO_MANY_TITLE = 'تعداد تلاش‌ها زیاد است';
const TOO_MANY_TEXT = 'چند دقیقه‌ی دیگر دوباره امتحان کنید.';

export function Setup({ code, onSignedIn, onHomeLearned }: Props) {
  const [phase, setPhase] = useState<Phase>({ name: 'checking' });
  useTitle('راه‌اندازی خانه');

  /** Asks whether there is a home by now, and signs in if this device already has a session. */
  async function findOut(created: boolean): Promise<'signed-in' | 'built' | 'new' | Failure> {
    const session = await send<SessionInfo>('/api/session');
    if (session.ok) {
      onSignedIn(session.data, created);
      return 'signed-in';
    }
    if (session.failure.status !== 401) return session.failure;
    return session.failure.setupNeeded ? 'new' : 'built';
  }

  async function check() {
    setPhase({ name: 'checking' });
    const result = await send<CodeCheck>('/api/codes/check', { kind: 'setup', code });
    if (result.ok && result.data.status === 'valid') return setPhase({ name: 'form' });
    let failure: Failure;
    if (result.ok) {
      // "The home already exists" matters more than "the link is not valid".
      const state = await findOut(false);
      if (state === 'signed-in') return;
      if (state === 'built') return setPhase({ name: 'built' });
      if (state === 'new') return setPhase({ name: 'invalid' });
      failure = state;
    } else failure = result.failure;

    if (failure.status === 429) setPhase({ name: 'limited', seconds: failure.retryAfter ?? 60 });
    else if (failure.status === 0) setPhase({ name: 'failed', message: 'پیوند بررسی نشد. اتصال اینترنت را بررسی کنید.' });
    else setPhase({ name: 'failed', message: failure.message });
  }

  // Always asked anew: what the app saw earlier may no longer be true.
  useEffect(() => void check(), []);

  // Every way into these two states rests on an answer of the server; the rest of the app must know it too.
  useEffect(() => {
    if (phase.name === 'built') onHomeLearned('exists');
    if (phase.name === 'invalid') onHomeLearned('none');
  }, [phase.name]);

  const waiting = useCountdown(phase.name === 'limited' ? phase : null);

  if (phase.name === 'invalid') {
    return (
      <Message title="این پیوند دیگر معتبر نیست">
        ممکن است قبلاً از این پیوند استفاده شده باشد. سرور را دوباره راه‌اندازی کنید تا پیوند تازه‌ای در لاگ سرور چاپ شود.
      </Message>
    );
  }
  if (phase.name === 'built') {
    return <Message title="این خانه قبلاً ساخته شده است">برای ورود، از مدیر خانه پیوند دعوت بگیرید.</Message>;
  }
  if (phase.name === 'limited') {
    return (
      <Message
        title={TOO_MANY_TITLE}
        action={
          <Button variant="secondary" inactive={waiting} onClick={check}>
            تلاش دوباره
          </Button>
        }
      >
        {TOO_MANY_TEXT}
      </Message>
    );
  }

  return (
    <Gate art={<GroceryBag />}>
      <Welcome />
      {phase.name === 'checking' && (
        <div className="checking" role="status">
          <p>در حال بررسی پیوند…</p>
          <Dots />
        </div>
      )}
      {phase.name === 'failed' && (
        <div className="stack">
          <Notice tone="problem">{phase.message}</Notice>
          <Button variant="secondary" onClick={check}>
            تلاش دوباره
          </Button>
        </div>
      )}
      {phase.name === 'form' && (
        <SetupForm code={code} findOut={findOut} onSignedIn={onSignedIn} onEnd={(name) => setPhase({ name })} />
      )}
    </Gate>
  );
}

function Welcome() {
  const heading = useFocusOnMount<HTMLHeadingElement>();
  return (
    <div className="intro">
      <h1 ref={heading} tabIndex={-1} id="welcome-title">
        به سبد خانه خوش آمدید
      </h1>
      <p id="welcome-text">شما مدیر این خانه می‌شوید.</p>
    </div>
  );
}

function Message({ title, children, action }: { title: string; children: string; action?: ReactNode }) {
  const heading = useFocusOnMount<HTMLHeadingElement>();
  return (
    <Gate art={<GroceryBag />}>
      <div className="intro">
        <h1 ref={heading} tabIndex={-1}>
          {title}
        </h1>
        <p>{children}</p>
      </div>
      {action}
    </Gate>
  );
}

/** True until the wait that the server asked for has passed; each new limit starts over. */
function useCountdown(limit: { seconds: number } | null): boolean {
  const [done, setDone] = useState<object | null>(null);
  useEffect(() => {
    if (!limit) return;
    const timer = setTimeout(() => setDone(limit), limit.seconds * 1000);
    return () => clearTimeout(timer);
  }, [limit]);
  return limit !== null && done !== limit;
}

type Problem = { kind: 'error'; message: string; uncertain: boolean } | { kind: 'limited'; seconds: number };

type FormProps = {
  code: string;
  findOut(created: boolean): Promise<'signed-in' | 'built' | 'new' | Failure>;
  onSignedIn(info: SessionInfo, created: boolean): void;
  onEnd(phase: 'built' | 'invalid'): void;
};

const EMPTY = { homeName: '', memberName: '' };

function SetupForm({ code, findOut, onSignedIn, onEnd }: FormProps) {
  const [values, setValues] = useState(EMPTY);
  const [errors, setErrors] = useState(EMPTY);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<Problem | null>(null);
  const online = useOnline();
  const sending = useRef(false);
  const edited = useRef({ homeName: false, memberName: false });
  const inputs = {
    homeName: useRef<HTMLInputElement>(null),
    memberName: useRef<HTMLInputElement>(null),
  };
  const waiting = useCountdown(problem?.kind === 'limited' ? problem : null);

  function fail(failure: Failure) {
    if (failure.status === 429) return setProblem({ kind: 'limited', seconds: failure.retryAfter ?? 60 });
    setProblem({
      kind: 'error',
      message: failure.status === 0 ? 'ساختن خانه تأیید نشد. اتصال اینترنت را بررسی کنید.' : failure.message,
      // Without a clear answer the home may or may not have been made.
      uncertain: failure.status === 0 || failure.status >= 500,
    });
  }

  async function create() {
    if (problem?.kind === 'error' && problem.uncertain) {
      const state = await findOut(true);
      if (state === 'signed-in') return;
      if (state === 'built') return onEnd('built');
      if (state !== 'new') return fail(state);
    }
    const result = await send<SessionInfo>('/api/setup', { code, ...values });
    if (result.ok) return onSignedIn(result.data, true);

    const { error, message } = result.failure;
    if (error === 'already_setup') {
      if ((await findOut(false)) !== 'signed-in') onEnd('built');
    } else if (error === 'invalid_code') {
      onEnd('invalid');
    } else if (error === 'invalid_home_name' || error === 'invalid_member_name') {
      const field: NameField = error === 'invalid_home_name' ? 'homeName' : 'memberName';
      setProblem(null);
      setErrors((old) => ({ ...old, [field]: message }));
      inputs[field].current?.focus();
    } else fail(result.failure);
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (sending.current || waiting) return;
    const found = {
      homeName: nameError('homeName', values.homeName),
      memberName: nameError('memberName', values.memberName),
    };
    setErrors(found);
    const first = found.homeName ? 'homeName' : found.memberName ? 'memberName' : null;
    if (first) return inputs[first].current?.focus();

    sending.current = true;
    setBusy(true);
    await create();
    sending.current = false;
    setBusy(false);
  }

  const field = (name: NameField) => ({
    name,
    ref: inputs[name],
    value: values[name],
    error: errors[name],
    readOnly: busy,
    required: true,
    onChange: (event: { target: HTMLInputElement }) => {
      const value = event.target.value;
      edited.current[name] = true;
      setValues((old) => ({ ...old, [name]: value }));
      // A shown message goes away as soon as the value is right.
      if (errors[name]) setErrors((old) => ({ ...old, [name]: nameError(name, value) }));
    },
    onBlur: () => {
      if (edited.current[name]) setErrors((old) => ({ ...old, [name]: nameError(name, values[name]) }));
    },
  });

  // The "next" key of a phone keyboard moves on; once both are filled, Enter sends.
  function nextOnEnter(event: KeyboardEvent) {
    if (event.key !== 'Enter' || values.memberName) return;
    event.preventDefault();
    inputs.memberName.current?.focus();
  }

  return (
    <form className="setup-form" noValidate onSubmit={submit} aria-labelledby="welcome-title" aria-describedby="welcome-text">
      {!online && !problem && <Notice tone="info">اینترنت قطع است. برای ساختن خانه به اینترنت وصل شوید.</Notice>}
      {problem?.kind === 'error' && <Notice tone="problem">{problem.message}</Notice>}
      {problem?.kind === 'limited' && (
        <Notice tone="problem">
          <strong>{TOO_MANY_TITLE}</strong>
          <p>{TOO_MANY_TEXT}</p>
        </Notice>
      )}
      <TextField
        {...field('homeName')}
        label="نام خانه"
        placeholder="مثلاً خانه‌ی ما"
        autoComplete="off"
        inputMode="text"
        enterKeyHint="next"
        onKeyDown={nextOnEnter}
      />
      <TextField
        {...field('memberName')}
        label="نام شما"
        placeholder="مثلاً مریم"
        autoComplete="given-name"
        inputMode="text"
        enterKeyHint="done"
      />
      <Button
        variant="primary"
        type="submit"
        className="button-submit"
        busy={busy}
        inactive={waiting}
        // Keeps the focus in the field: a message appearing on blur would move the button away from the finger.
        onMouseDown={(event) => event.preventDefault()}
      >
        <span>{busy ? 'در حال ساختن خانه…' : problem ? 'تلاش دوباره' : 'ساختن خانه'}</span>
        {!busy && <ForwardIcon />}
      </Button>
      <p className="visually-hidden" role="status">
        {busy ? 'در حال ساختن خانه…' : ''}
      </p>
    </form>
  );
}

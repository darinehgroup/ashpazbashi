// Signing up and signing in: a phone number and a password, and for a new account a name and what the home is called.
import { type FormEvent, type KeyboardEvent, type ReactNode, useRef, useState } from 'react';
import type { SessionInfo } from '../../../core/api.ts';
import { type Failure, send } from '../api.ts';
import { useCut, useWait } from '../hooks.ts';
import { type AccountField, fieldError } from '../names.ts';
import { Button } from './Button.tsx';
import { ForwardIcon } from './icons.tsx';
import { Notice } from './Notice.tsx';
import { PasswordField } from './PasswordField.tsx';
import { TextField } from './TextField.tsx';

/** The errors of the server that belong to one field. */
const ABOUT_FIELD: Record<string, AccountField> = {
  invalid_phone: 'phone',
  phone_taken: 'phone',
  weak_password: 'password',
  wrong_password: 'password',
  invalid_member_name: 'memberName',
  name_taken: 'memberName',
  invalid_home_name: 'homeName',
};

type Problem = { kind: 'error'; message: string; uncertain: boolean } | { kind: 'limited'; seconds: number };

type Props = {
  kind: 'signup' | 'login';
  /** The code of an invite: the new account gets no home of its own. */
  invite?: string;
  labelledBy: string;
  submitLabel: string;
  busyLabel: string;
  onSignedIn(info: SessionInfo): void;
  /** An error that only the page around it can explain; true when it did. */
  onRefused?(failure: Failure): boolean;
  children?: ReactNode;
};

export function AccountForm({ kind, invite, labelledBy, submitLabel, busyLabel, onSignedIn, onRefused, children }: Props) {
  const isNew = kind === 'signup';
  const fields: AccountField[] = isNew ? ['phone', 'password', 'memberName', ...(invite ? [] : (['homeName'] as const))] : ['phone', 'password'];
  const [values, setValues] = useState({ phone: '', password: '', memberName: '', homeName: '' });
  const [errors, setErrors] = useState<Partial<Record<AccountField, string>>>({});
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<Problem | null>(null);
  const waiting = useWait(problem?.kind === 'limited' ? problem : null);
  const online = useCut() !== 'device';
  const sending = useRef(false);
  const edited = useRef(new Set<AccountField>());
  const form = useRef<HTMLFormElement>(null);

  const focus = (field: AccountField) => form.current?.querySelector<HTMLInputElement>(`[name="${field}"]`)?.focus();
  const check = (field: AccountField, value: string) => (isNew || field === 'phone' ? fieldError(field, value) : value ? '' : 'رمز را بنویسید.');

  function fail(failure: Failure) {
    if (onRefused?.(failure)) return;
    const { status, error, message, retryAfter } = failure;
    if (status === 429) return setProblem({ kind: 'limited', seconds: retryAfter ?? 60 });
    const field = ABOUT_FIELD[error];
    if (field) {
      setProblem(null);
      setErrors({ [field]: message });
      return focus(field);
    }
    // Without a clear answer it may or may not have worked.
    const uncertain = status === 0 || status >= 500;
    setProblem({ kind: 'error', message: uncertain ? 'جوابی نرسید. اتصال اینترنت را بررسی کنید.' : message, uncertain });
  }

  async function submitNow() {
    const { phone, password, memberName: name, homeName } = values;
    const wasUncertain = problem?.kind === 'error' && problem.uncertain;
    if (wasUncertain) {
      const session = await send<SessionInfo>('/api/session');
      if (session.ok) return onSignedIn(session.data);
      if (session.failure.status !== 401) return fail(session.failure);
    }
    const login = () => send<SessionInfo>('/api/login', { phone, password });
    let result = isNew
      ? await send<SessionInfo>('/api/signup', { phone, password, name, ...(invite ? { invite } : { homeName }) })
      : await login();
    // The first try had worked after all, and only its answer was lost.
    if (!result.ok && wasUncertain && ['phone_taken', 'code_used'].includes(result.failure.error)) {
      const again = await login();
      if (again.ok) result = again;
    }
    if (result.ok) onSignedIn(result.data);
    else fail(result.failure);
  }

  /** The "next" key of a phone keyboard moves on to what is still empty; once all are filled, Enter sends. */
  function nextOnEnter(event: KeyboardEvent) {
    if (event.key !== 'Enter' || !(event.target instanceof HTMLInputElement)) return;
    const at = fields.indexOf(event.target.name as AccountField);
    const next = fields.slice(at + 1).find((field) => !values[field]);
    if (!next || !values[fields[at]!]) return;
    event.preventDefault();
    focus(next);
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (sending.current || waiting) return;
    const found = Object.fromEntries(fields.map((field) => [field, check(field, values[field])]));
    setErrors(found);
    const first = fields.find((field) => found[field]);
    if (first) return focus(first);
    sending.current = true;
    setBusy(true);
    await submitNow();
    sending.current = false;
    setBusy(false);
  }

  const field = (name: AccountField) => ({
    name,
    value: values[name],
    error: errors[name] ?? '',
    readOnly: busy,
    required: true,
    enterKeyHint: name === fields.at(-1) ? ('done' as const) : ('next' as const),
    onChange: (event: { target: HTMLInputElement }) => {
      const { value } = event.target;
      edited.current.add(name);
      setValues((old) => ({ ...old, [name]: value }));
      // A shown message goes away as soon as the value is right.
      if (errors[name]) setErrors((old) => ({ ...old, [name]: check(name, value) }));
    },
    onBlur: () => {
      if (edited.current.has(name)) setErrors((old) => ({ ...old, [name]: old[name] || check(name, values[name]) }));
    },
  });

  return (
    <form className="account-form" noValidate ref={form} onSubmit={submit} onKeyDown={nextOnEnter} aria-labelledby={labelledBy}>
      {!online && !problem && <Notice tone="info">اینترنت قطع است. اول به اینترنت وصل شوید.</Notice>}
      {problem?.kind === 'error' && <Notice tone="problem">{problem.message}</Notice>}
      {problem?.kind === 'limited' && (
        <Notice tone="problem">
          <strong>تعداد تلاش‌ها زیاد است</strong>
          <p>چند دقیقه‌ی دیگر دوباره امتحان کنید.</p>
        </Notice>
      )}
      <TextField
        {...field('phone')}
        label="شماره‌ی همراه"
        placeholder="۰۹۱۲۳۴۵۶۷۸۹"
        type="tel"
        dir="ltr"
        className="phone-input"
        autoComplete="username"
        inputMode="tel"
      />
      <PasswordField
        {...field('password')}
        label="رمز"
        hint={isNew ? 'دست‌کم ۸ نویسه؛ جایی یادداشتش کنید.' : undefined}
        autoComplete={isNew ? 'new-password' : 'current-password'}
      />
      {isNew && <TextField {...field('memberName')} label="نام شما" placeholder="مثلاً مریم" autoComplete="given-name" inputMode="text" />}
      {isNew && !invite && <TextField {...field('homeName')} label="نام خانه" placeholder="مثلاً خانه‌ی ما" autoComplete="off" inputMode="text" />}
      <Button
        variant="primary"
        type="submit"
        className="button-submit"
        busy={busy}
        inactive={waiting}
        // Keeps the focus in the field: a message appearing on blur would move the button away from the finger.
        onMouseDown={(event) => event.preventDefault()}
      >
        <span>{busy ? busyLabel : problem?.kind === 'error' ? 'تلاش دوباره' : submitLabel}</span>
        {!busy && <ForwardIcon />}
      </Button>
      {children}
      <p className="visually-hidden" role="status">
        {busy ? busyLabel : ''}
      </p>
    </form>
  );
}

// "Do you have another device that is signed in?": signing in with a code from there.
import { type ChangeEvent, type FormEvent, useRef, useState } from 'react';
import type { SessionInfo } from '../../../core/api.ts';
import { type Failure, send } from '../api.ts';
import { codeError, editCode } from '../code.ts';
import { useWait } from '../hooks.ts';
import { Button } from './Button.tsx';
import { Notice } from './Notice.tsx';
import { TextField } from './TextField.tsx';

/** What the server can say about the code itself; other messages of its are shown as they come. */
const ABOUT_CODE: Record<string, string> = {
  invalid_code: 'کد ورود درست نیست. دوباره بررسی کنید.',
  code_expired: 'مهلت این کد تمام شده است. کد تازه بگیرید.',
  code_used: 'این کد قبلاً استفاده شده است. کد تازه بگیرید.',
};

type Problem = { kind: 'error'; message: string; uncertain: boolean } | { kind: 'limited'; seconds: number };

export function DeviceCodeForm({ onSignedIn }: { onSignedIn(info: SessionInfo): void }) {
  const [code, setCode] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<Problem | null>(null);
  const waiting = useWait(problem?.kind === 'limited' ? problem : null);
  const sending = useRef(false);
  const input = useRef<HTMLInputElement>(null);

  // The DOM is written here, so that the cursor stays where the edit was.
  function change(event: ChangeEvent<HTMLInputElement>) {
    const field = event.target;
    const kind = (event.nativeEvent as InputEvent).inputType;
    const deleted = kind === 'deleteContentBackward' ? 'backward' : kind === 'deleteContentForward' ? 'forward' : undefined;
    const next = editCode(code, field.value, field.selectionStart ?? field.value.length, deleted);
    field.value = next.value;
    field.setSelectionRange(next.caret, next.caret);
    setCode(next.value);
    setError('');
  }

  function fail({ status, error: kind, message, retryAfter }: Failure) {
    if (status === 429) return setProblem({ kind: 'limited', seconds: retryAfter ?? 60 });
    if (status === 400 || status === 410) {
      setProblem(null);
      setError(ABOUT_CODE[kind] ?? message);
      return input.current?.focus();
    }
    const uncertain = status === 0 || status >= 500;
    setProblem({ kind: 'error', message: uncertain ? 'ورود تأیید نشد. اتصال اینترنت را بررسی کنید.' : message, uncertain });
  }

  async function signIn() {
    // The code may have signed this device in already, with only the answer lost.
    if (problem?.kind === 'error' && problem.uncertain) {
      const session = await send<SessionInfo>('/api/session');
      if (session.ok) return onSignedIn(session.data);
      if (session.failure.status !== 401) return fail(session.failure);
    }
    const result = await send<SessionInfo>('/api/auth/device', { code });
    if (result.ok) return onSignedIn(result.data);
    fail(result.failure);
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (sending.current || waiting) return;
    const found = codeError(code);
    setError(found);
    if (found) return input.current?.focus();
    sending.current = true;
    setBusy(true);
    await signIn();
    sending.current = false;
    setBusy(false);
  }

  return (
    <section className="code-entry" aria-labelledby="code-entry-title">
      <h2 id="code-entry-title">دستگاه دیگری دارید که وارد است؟</h2>
      <p>در آن دستگاه، از بخش «خانه‌ی ما» گزینه‌ی «وصل کردن دستگاه دیگر» را باز کنید و کد بگیرید.</p>
      <form className="join-form" noValidate onSubmit={submit} aria-labelledby="code-entry-title">
        {problem?.kind === 'error' && <Notice tone="problem">{problem.message}</Notice>}
        {waiting && <Notice tone="problem">تعداد تلاش‌ها زیاد است. چند دقیقه‌ی دیگر دوباره امتحان کنید.</Notice>}
        <TextField
          ref={input}
          label="کد ورود"
          hint="۱۲ نویسه، در سه گروه چهارتایی"
          className="code-input"
          placeholder="──── ──── ────"
          dir="ltr"
          inputMode="text"
          enterKeyHint="go"
          autoCapitalize="characters"
          autoComplete="off"
          autoCorrect="off"
          spellCheck={false}
          required
          readOnly={busy}
          value={code}
          error={error}
          onChange={change}
        />
        <Button variant="primary" type="submit" className="button-wide" busy={busy} inactive={waiting}>
          {busy ? 'در حال ورود…' : problem?.kind === 'error' ? 'تلاش دوباره' : 'ورود'}
        </Button>
        <p className="visually-hidden" role="status">
          {busy ? 'در حال ورود…' : ''}
        </p>
      </form>
    </section>
  );
}

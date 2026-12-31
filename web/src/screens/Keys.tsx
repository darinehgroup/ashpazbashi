// "Access from outside": the keys with which other programs reach this home over MCP.
import { type FormEvent, useRef, useState } from 'react';
import type { AccessKey, AccessKeys, NewAccessKey } from '../../../core/api.ts';
import { type Actions, NEEDS_NET } from '../actions.tsx';
import { call } from '../api.ts';
import { Button } from '../components/Button.tsx';
import { ConfirmDialog } from '../components/ConfirmDialog.tsx';
import { CopyIcon } from '../components/icons.tsx';
import { LoadFailed } from '../components/rows.tsx';
import { TextField } from '../components/TextField.tsx';
import { updatedLabel } from '../format.ts';
import { useCut } from '../hooks.ts';
import { useRead } from '../useRead.ts';

const NAME_MAX = 40;

type Props = { now(): number; timeZone: string; actions: Actions };

export function KeysPage({ now, timeZone, actions }: Props) {
  const page = useRead<AccessKeys>('/api/me/keys', undefined);
  const cutOff = useCut() !== null;
  const [name, setName] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [made, setMade] = useState<NewAccessKey | null>(null);
  const [removing, setRemoving] = useState<AccessKey | null>(null);
  const [removeError, setRemoveError] = useState('');
  const field = useRef<HTMLInputElement>(null);
  const opener = useRef<HTMLElement | null>(null);
  const offline = cutOff ? () => actions.explain(NEEDS_NET) : undefined;

  async function create(event: FormEvent) {
    event.preventDefault();
    if (busy || offline) return offline?.();
    if (!name.trim()) {
      setError('برای کلید نامی بگذارید، مثلاً «Claude گوشی».');
      return field.current?.focus();
    }
    setBusy(true);
    setError('');
    const result = await call<NewAccessKey>('/api/me/keys', { name });
    setBusy(false);
    page.reload();
    if (!result.ok) return setError(result.failure.status === 0 ? 'ساخت کلید تأیید نشد. فهرست کلیدها را نگاه کنید.' : result.failure.message);
    setMade(result.data);
    setName('');
  }

  async function remove() {
    if (!removing || busy) return;
    setBusy(true);
    setRemoveError('');
    const result = await call(`/api/me/keys/${removing.id}`, {}, 'DELETE');
    setBusy(false);
    if (!result.ok && result.failure.status !== 404) {
      return setRemoveError(result.failure.status === 0 ? 'حذف تأیید نشد. اتصال اینترنت را بررسی کنید.' : result.failure.message);
    }
    if (made?.id === removing.id) setMade(null);
    setRemoving(null);
    page.reload();
    actions.setToast({ text: 'کلید حذف شد و دیگر کار نمی‌کند.' });
  }

  const url = page.data?.url ?? '';
  return (
    <div className="device keys">
      <section>
        <p>
          با MCP، برنامه‌هایی مثل Claude می‌توانند به این خانه وصل شوند: بپرسید در یخچال چه هست، چیزی به فهرست خرید اضافه
          کنید یا برنامه‌ی پخت بچینید.
        </p>
        <p className="hint">هر کس کلید شما را داشته باشد می‌تواند به نام شما موجودی، فهرست خرید و برنامه‌ها را ببیند و عوض کند.</p>
      </section>

      {page.failure && <LoadFailed title="کلیدها بار نشدند" failure={page.failure} onRetry={page.reload} />}
      {!page.data && !page.failure && (
        <p className="waiting" role="status">
          در حال دریافت کلیدها…
        </p>
      )}

      {page.data && (
        <>
          {made && <NewKey key={made.id} made={made} onClose={() => setMade(null)} />}
          <form onSubmit={(event) => void create(event)} noValidate className="key-form">
            <TextField
              label="نام کلید تازه"
              hint="برای اینکه بعداً بدانید کدام برنامه با آن وصل است."
              ref={field}
              dir="auto"
              autoComplete="off"
              maxLength={NAME_MAX}
              value={name}
              error={error}
              announce
              onChange={(event) => setName(event.target.value)}
            />
            <Button variant="primary" type="submit" busy={busy && !removing} offline={offline}>
              ساختن کلید
            </Button>
          </form>

          <section aria-labelledby="keys-title">
            <h2 id="keys-title">کلیدهای شما</h2>
            {page.data.keys.length === 0 ? (
              <p className="hint">هنوز کلیدی نساخته‌اید.</p>
            ) : (
              <ul className="member-list">
                {page.data.keys.map((key) => (
                  <li key={key.id} className="member">
                    <span className="key-text">
                      <strong>
                        <bdi dir="auto">{key.name}</bdi>
                      </strong>
                      <span className="meta">
                        {key.lastUsedAt ? `آخرین استفاده: ${updatedLabel(key.lastUsedAt, now(), timeZone)}` : 'هنوز استفاده نشده'}
                      </span>
                    </span>
                    <button
                      type="button"
                      className="text-action text-danger"
                      aria-haspopup="dialog"
                      aria-label={`حذف کلید ${key.name}`}
                      onClick={(event) => {
                        opener.current = event.currentTarget;
                        setRemoving(key);
                      }}
                    >
                      حذف
                    </button>
                  </li>
                ))}
              </ul>
            )}
            <p className="hint">کلیدی که ۹۰ روز استفاده نشود خودش از کار می‌افتد. «خروج از همه‌ی دستگاه‌ها» هم همه‌ی کلیدها را حذف می‌کند.</p>
          </section>

          <section aria-labelledby="connect-title" className="connect">
            <h2 id="connect-title">چطور وصل کنیم</h2>
            <p>نشانی MCP این خانه:</p>
            <Copyable text={url} what="نشانی" />
            <h3>در Claude (وب، دسکتاپ و گوشی)</h3>
            <ol>
              <li>
                در claude.ai به بخش <bdi dir="ltr">Customize › Connectors</bdi> بروید و <bdi dir="ltr">Add custom connector</bdi> را بزنید.
              </li>
              <li>نشانی بالا را بگذارید و ادامه دهید.</li>
              <li>
                برای ورود، <bdi dir="ltr">API key</bdi> را انتخاب کنید و کلیدتان را بگذارید.
              </li>
            </ol>
            <p className="hint">Claude از اینترنت به نشانی بالا وصل می‌شود؛ پس سرور خانه باید از بیرون در دسترس باشد.</p>
            <h3>در Claude Code</h3>
            <Copyable text={`claude mcp add --transport http sabad ${url} --header "Authorization: Bearer ${made?.key ?? 'sabad_…'}"`} what="فرمان" />
          </section>
        </>
      )}

      {removing && (
        <ConfirmDialog
          title="حذف کلید"
          text={
            <>
              «<bdi dir="auto">{removing.name}</bdi>» حذف شود؟ برنامه‌ای که با آن وصل است همان لحظه قطع می‌شود.
            </>
          }
          safeLabel="بماند"
          confirmLabel={removeError ? 'تلاش دوباره' : 'حذف شود'}
          busyLabel="در حال حذف…"
          busy={busy}
          error={removeError}
          offline={cutOff}
          opener={opener}
          onSafe={() => {
            setRemoving(null);
            setRemoveError('');
          }}
          onConfirm={() => void remove()}
        />
      )}
    </div>
  );
}

/** The key lives only in the memory of this card: closed or left, it cannot be had again. */
function NewKey({ made, onClose }: { made: NewAccessKey; onClose(): void }) {
  return (
    <section className="secret" aria-labelledby="new-key-title">
      <h2 id="new-key-title">
        کلید «<bdi dir="auto">{made.name}</bdi>» آماده است
      </h2>
      <p>همین حالا آن را در برنامه‌ی دیگر بگذارید؛ دوباره نشان داده نمی‌شود.</p>
      <Copyable text={made.key} what="کلید" focus />
      <Button variant="quiet" className="secret-close" onClick={onClose}>
        برداشتم، ببند
      </Button>
    </section>
  );
}

function Copyable({ text, what, focus }: { text: string; what: string; focus?: boolean }) {
  const [message, setMessage] = useState('');
  const box = useRef<HTMLParagraphElement>(null);

  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      setMessage(`${what} کپی شد`);
    } catch {
      // Without a clipboard it is at least selected.
      getSelection()?.selectAllChildren(box.current!);
      setMessage('کپی نشد. آن را انتخاب و کپی کنید.');
    }
  }

  return (
    <div className="copyable">
      {/* Focusable, so that it can be selected and copied with the keyboard. */}
      <p className="link" dir="ltr" tabIndex={0} ref={box}>
        {text}
      </p>
      <Button variant={focus ? 'primary' : 'secondary'} autoFocus={focus} onClick={() => void copy()}>
        <CopyIcon />
        <span>کپی {what}</span>
      </Button>
      <p className="copy-result" role="status">
        {message}
      </p>
    </div>
  );
}

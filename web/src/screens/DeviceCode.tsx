// A code that signs another device in: the member's own, or, from the admin, another member's.
import { useEffect, useRef, useState } from 'react';
import type { DeviceCode, Member, State } from '../../../core/api.ts';
import { NEEDS_NET } from '../actions.tsx';
import { call } from '../api.ts';
import { Button } from '../components/Button.tsx';
import { ClockIcon, CopyIcon } from '../components/icons.tsx';
import { Notice } from '../components/Notice.tsx';
import { countdownLabel } from '../format.ts';
import { useCut, useFocusOnMount, useWait } from '../hooks.ts';
import { MEMBERS_PATH, TAB_PATHS } from '../route.ts';
import { useCodeStatus } from '../useCodeStatus.ts';

const CODE_MS = 10 * 60 * 1000;
const GROUP_NAMES = ['گروه اول', 'گروه دوم', 'گروه سوم'];

/** The code, and how long it still lived when this device got it, on both of its clocks. */
type Shown = { code: string; left: number; started: number; startedWall: number };

type Problem = { message: string } | { limited: number };

type Props = {
  /** Null: the member's own code. */
  owner: (Member & { removed: boolean }) | null;
  now(): number;
  onReload(): void;
  /** Says why a button does nothing without a connection. */
  onExplain(text: string): void;
};

export function DeviceCodePage({ owner, now, onReload, onExplain }: Props) {
  const off = useCut() !== null;
  const explain = off ? () => onExplain(NEEDS_NET) : undefined;
  const [shown, setShown] = useState<Shown | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<Problem | null>(null);
  const [memberGone, setMemberGone] = useState(false);
  const waiting = useWait(problem && 'limited' in problem ? { seconds: problem.limited } : null);
  const sending = useRef(false);
  const name = owner && <bdi dir="auto">{owner.name}</bdi>;

  async function get() {
    if (sending.current || waiting) return;
    sending.current = true;
    setBusy(true);
    setProblem(null);
    const path = owner ? `/api/members/${owner.id}/device-code` : '/api/me/device-code';
    const result = await call<DeviceCode>(path, {});
    if (result.ok) {
      // The countdown goes by the server's clock; that of this device may be wrong.
      const state = await call<State>('/api/state');
      const { code, expiresAt } = result.data;
      const left = Math.min(CODE_MS, expiresAt - (state.ok ? state.data.serverTime : now()));
      setShown({ code, left, started: performance.now(), startedWall: Date.now() });
    } else {
      const { status, error, message, retryAfter } = result.failure;
      if (error === 'member_not_found') {
        setMemberGone(true);
        onReload();
      } else if (status === 429) setProblem({ limited: retryAfter ?? 60 });
      else if (status === 0 || status >= 500) setProblem({ message: 'کد ورود دریافت نشد. اتصال اینترنت را بررسی کنید.' });
      else setProblem({ message });
    }
    sending.current = false;
    setBusy(false);
  }

  if (memberGone || owner?.removed) {
    return (
      <div className="device">
        <Result
          title={<>{name ?? 'این عضو'} دیگر عضو این خانه نیست.</>}
          action={
            <a className="button button-secondary button-wide" href={MEMBERS_PATH}>
              بازگشت به اعضا و دعوت
            </a>
          }
        />
      </div>
    );
  }

  const notices = (
    <>
      {problem && 'message' in problem && <Notice tone="problem">{problem.message}</Notice>}
      {waiting && <Notice tone="problem">تعداد تلاش‌ها زیاد است. چند دقیقه‌ی دیگر دوباره امتحان کنید.</Notice>}
    </>
  );

  return (
    <div className="device">
      {shown ? (
        <CodeCard
          key={shown.code}
          shown={shown}
          owner={owner}
          notices={notices}
          busy={busy}
          inactive={waiting}
          offline={explain}
          onNew={get}
          onUsed={onReload}
          onInvalid={onReload}
        />
      ) : (
        <div className="device-start">
          {owner ? (
            <>
              <p>اگر {name} به دستگاه قبلی‌اش دسترسی ندارد، با این کد می‌تواند روی دستگاه تازه وارد شود.</p>
              <p>این کد را فقط به {name} بدهید.</p>
            </>
          ) : (
            <>
              <p>می‌خواهید آشپزباشی را روی گوشی تازه، مرورگر دیگر یا نسخه‌ی نصب‌شده روی آیفون باز کنید؟</p>
              <p>با این کد، همان حساب شما روی آن دستگاه باز می‌شود.</p>
            </>
          )}
          {notices}
          <Button
            variant="primary"
            className="button-wide"
            busy={busy}
            inactive={waiting}
            offline={explain}
            aria-label={owner && !busy && !problem ? `گرفتن کد ورود برای ${owner.name}` : undefined}
            onClick={get}
          >
            {busy ? 'در حال گرفتن کد…' : problem ? 'تلاش دوباره' : 'گرفتن کد'}
          </Button>
          <p className="visually-hidden" role="status">
            {busy ? 'در حال گرفتن کد…' : ''}
          </p>
        </div>
      )}
    </div>
  );
}

type CardProps = {
  shown: Shown;
  owner: Member | null;
  notices: React.ReactNode;
  busy: boolean;
  inactive: boolean;
  offline: (() => void) | undefined;
  onNew(): void;
  onUsed(): void;
  onInvalid(): void;
};

function CodeCard({ shown, owner, notices, busy, inactive, offline, onNew, onUsed, onInvalid }: CardProps) {
  const seconds = useSecondsLeft(shown);
  const { status, unreachable, askNow } = useCodeStatus('device', shown.code);
  const [copied, setCopied] = useState('');
  const groups = useRef<HTMLParagraphElement>(null);
  const name = owner && <bdi dir="auto">{owner.name}</bdi>;

  useEffect(() => {
    if (status === 'used') onUsed();
    // Such as a code that went with its removed member.
    if (status === 'invalid' || status === 'revoked') onInvalid();
  }, [status]);

  const used = status === 'used';
  const expired = !used && (status === 'expired' || seconds === 0);
  const dead = status === 'revoked' || status === 'invalid';

  let announcement = '';
  if (used) announcement = owner ? `دستگاه تازه‌ی ${owner.name} وصل شد.` : 'دستگاه دیگر وصل شد.';
  else if (expired) announcement = 'مهلت کد تمام شد';
  else if (dead) announcement = 'این کد دیگر معتبر نیست.';
  else if (seconds <= 60) announcement = 'یک دقیقه از مهلت کد مانده است';

  async function copy() {
    try {
      await navigator.clipboard.writeText(shown.code);
      setCopied('کپی شد');
    } catch {
      getSelection()?.selectAllChildren(groups.current!);
      setCopied('کد کپی نشد. می‌توانید آن را در دستگاه دیگر بنویسید.');
    }
  }

  const again = (
    <Button variant="primary" className="button-wide" busy={busy} inactive={inactive} offline={offline} onClick={onNew}>
      {busy ? 'در حال گرفتن کد…' : 'کد تازه'}
    </Button>
  );

  return (
    <>
      <p className="visually-hidden" role="status">
        {announcement}
      </p>
      {used ? (
        <Result
          title={owner ? <>دستگاه تازه‌ی {name} وصل شد.</> : 'دستگاه دیگر وصل شد.'}
          text={owner ? undefined : 'حالا می‌توانید با همین حساب از هر دو دستگاه استفاده کنید.'}
          action={
            <a className="button button-secondary button-wide" href={owner ? MEMBERS_PATH : TAB_PATHS.more}>
              {owner ? 'بازگشت به اعضا و دعوت' : 'بازگشت به بیشتر'}
            </a>
          }
        />
      ) : expired || dead ? (
        <Result
          title={expired ? 'مهلت کد تمام شد' : 'این کد دیگر معتبر نیست.'}
          text={expired && !owner ? 'برای وصل کردن دستگاه دیگر، کد تازه بگیرید.' : undefined}
          action={
            <>
              {notices}
              {again}
            </>
          }
        />
      ) : (
        <section className="secret code-card" aria-labelledby="code-title">
          <CodeTitle>{owner ? <>کد ورود {name}</> : 'کد ورود شما'}</CodeTitle>
          {unreachable && (
            <Notice
              tone="problem"
              action={
                <Button variant="quiet" onClick={askNow}>
                  تلاش دوباره
                </Button>
              }
            >
              ارتباط قطع است. وضعیت استفاده از کد هنوز مشخص نیست.
            </Notice>
          )}
          <p className="code-display" dir="ltr" ref={groups}>
            {shown.code.split('-').map((group, index) => (
              <span key={index} aria-hidden="true">
                {group}
              </span>
            ))}
            <span className="visually-hidden">
              {shown.code
                .split('-')
                .map((group, index) => `${GROUP_NAMES[index]}: ${[...group].join(' ')}`)
                .join('، ')}
            </span>
          </p>
          <p className={seconds < 60 ? 'countdown soon' : 'countdown'} role="timer" aria-live="off">
            <ClockIcon />
            <span>{countdownLabel(seconds)} مانده</span>
          </p>
          <Button variant="primary" onClick={copy}>
            <CopyIcon />
            <span>کپی</span>
          </Button>
          <p className="copy-result" role="status">
            {copied}
          </p>
          <p>
            {owner ? (
              <>{name} باید در دستگاه تازه آشپزباشی را باز کند و این کد را در «کد ورود» بنویسد.</>
            ) : (
              'در دستگاه دیگر آشپزباشی را باز کنید و این کد را در «کد ورود» بنویسید.'
            )}
          </p>
          <p className="secret-note">
            {owner ? <>این کد را فقط به {name} بدهید.</> : 'این کد را فقط برای ورود خودتان استفاده کنید.'}
          </p>
        </section>
      )}
    </>
  );
}

function CodeTitle({ children }: { children: React.ReactNode }) {
  const heading = useFocusOnMount<HTMLHeadingElement>();
  return (
    <h2 id="code-title" ref={heading} tabIndex={-1}>
      {children}
    </h2>
  );
}

/** What takes the place of the code. If the code held the focus, it goes to the next step. */
function Result({ title, text, action }: { title: React.ReactNode; text?: string | undefined; action?: React.ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (document.activeElement !== document.body) return;
    (box.current?.querySelector<HTMLElement>('button, a') ?? box.current)?.focus();
  }, []);
  return (
    <div className="device-result" ref={box} tabIndex={-1}>
      <h2>{title}</h2>
      {text && <p>{text}</p>}
      {action}
    </div>
  );
}

/** Never longer than the server gave: a phone asleep or a changed clock must not add time. */
function useSecondsLeft({ left, started, startedWall }: Shown): number {
  const read = () => {
    const passed = Math.max(performance.now() - started, Date.now() - startedWall);
    return Math.max(0, Math.ceil((left - passed) / 1000));
  };
  const [seconds, setSeconds] = useState(read);
  useEffect(() => {
    const update = () => setSeconds(read());
    const timer = setInterval(update, 250);
    document.addEventListener('visibilitychange', update);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', update);
    };
  }, []);
  return seconds;
}

// The SMS part of the "news" page: from no number, over the code, to a verified number. See step-6.md.
import { type ClipboardEvent, type FormEvent, type MouseEvent, type Ref, type RefObject, useEffect, useRef, useState } from 'react';
import type { Notifications, TestResult } from '../../../core/api.ts';
import { NEEDS_NET } from '../actions.tsx';
import { call, SMS_TIMEOUT_MS } from '../api.ts';
import {
  checkNumber,
  CODE_LENGTH,
  codeProblem,
  countdown,
  digitsOnly,
  pastedCode,
  persianDigits,
  secondsLeft,
  shortPhone,
  spokenPhone,
} from '../sms.ts';
import type { News } from '../useNews.ts';
import type { Pending, Sms } from '../useSms.ts';
import { Button } from './Button.tsx';
import { ConfirmDialog } from './ConfirmDialog.tsx';
import { ClockIcon, MailIcon, TickIcon, TrashIcon } from './icons.tsx';
import { NewsPart } from './NewsPart.tsx';
import { TextField } from './TextField.tsx';
import type { ToastMessage } from './Toast.tsx';

export const NOT_SET_UP = 'پیامک روی این نصب راه‌اندازی نشده است. مدیر خانه می‌تواند آن را در تنظیمات سرور روشن کند.';
export const COST = 'دریافت پیامک اختیاری است و برای صاحب خانه هزینه دارد.';
const NEEDS_NET_HERE = `${NEEDS_NET}. برای فرستادن کد و تغییر تنظیمات پیامک به اینترنت وصل شوید.`;
const CAP_REACHED = 'سقف پیامک امروز پر شد؛ فردا دوباره می‌آید';

/** The end of the time of a code is shown in another colour. */
const HURRY_SECONDS = 20;

const fa = (number: number) => number.toLocaleString('fa-IR');

/** Renders again a few times a second while something is being counted down. */
function useTicking(active: boolean) {
  const [, setTick] = useState(0);
  useEffect(() => {
    if (!active) return;
    const again = () => setTick((tick) => tick + 1);
    const timer = setInterval(again, 250);
    // Timers of a hidden page are slow; on return the true time shows at once.
    document.addEventListener('visibilitychange', again);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', again);
    };
  }, [active]);
}

type Common = {
  /** Set while nothing can be sent: says why. */
  explain: (() => void) | undefined;
};

type Props = {
  news: News;
  settings: Notifications;
  sms: Sms;
  off: boolean;
  headingRef: RefObject<HTMLHeadingElement | null>;
  onToast(message: ToastMessage): void;
  onExplain(text: string): void;
};

export function SmsPart({ news, settings, sms, off, headingRef, onToast, onExplain }: Props) {
  const explain = off ? () => onExplain(NEEDS_NET) : undefined;
  const view = !settings.smsConfigured
    ? 'none'
    : settings.phoneVerified && settings.phone
      ? 'verified'
      : sms.pending && !sms.changing
        ? 'code'
        : 'number';

  const numberInput = useRef<HTMLInputElement>(null);
  const codeInput = useRef<HTMLInputElement>(null);
  const smsSwitch = useRef<HTMLInputElement>(null);

  // ---------- Where the focus goes ----------

  const sent = useRef(sms.sent);
  useEffect(() => {
    if (view !== 'code' || sent.current === sms.sent) return;
    sent.current = sms.sent;
    codeInput.current?.focus();
  }, [sms.sent, view]);

  const changing = useRef(sms.changing);
  useEffect(() => {
    if (sms.changing && !changing.current) numberInput.current?.focus();
    changing.current = sms.changing;
  }, [sms.changing]);

  useEffect(() => {
    if (sms.numberError) numberInput.current?.focus();
  }, [sms.numberError]);

  const previous = useRef(view);
  /** Set when the number was deleted here: the title, not the field, so that no keyboard opens. */
  const deleted = useRef(false);
  useEffect(() => {
    const before = previous.current;
    previous.current = view;
    if (before === 'code' && view === 'verified') smsSwitch.current?.focus();
    if (before === 'verified' && view !== 'verified' && deleted.current) {
      deleted.current = false;
      headingRef.current?.focus();
    }
  }, [view]);

  // ---------- The switch ----------

  const [saving, setSaving] = useState(false);
  const [notSaved, setNotSaved] = useState<string | null>(null);

  async function toggle() {
    if (saving) return;
    if (off) return onExplain(NEEDS_NET);
    const on = !settings.notifySms;
    setSaving(true);
    setNotSaved(null);
    const result = await news.save({ notifySms: on });
    setSaving(false);
    if (result.ok) return onToast({ text: on ? 'پیامک روشن شد.' : 'پیامک خاموش شد.' });
    const { status, message } = result.failure;
    setNotSaved(status === 409 ? message : 'تغییر پیامک ذخیره نشد. دوباره امتحان کنید.');
    void news.reread();
  }

  return (
    <NewsPart
      id="news-sms"
      icon={<MailIcon />}
      title="پیامک"
      headingRef={headingRef}
      className="sms"
      toggle={
        view === 'none'
          ? { checked: false, disabled: true, 'aria-describedby': 'sms-not-set-up', onChange: () => {} }
          : view === 'verified'
            ? {
                ref: smsSwitch,
                checked: settings.notifySms,
                'aria-disabled': off || undefined,
                'aria-describedby': 'sms-switch-state',
                onChange: () => void toggle(),
              }
            : undefined
      }
    >
      {view === 'none' && <p id="sms-not-set-up">{NOT_SET_UP}</p>}
      {view !== 'none' && off && <p className="sms-offline">{NEEDS_NET_HERE}</p>}
      {view === 'verified' && (
        <>
          <p className="news-small" id="sms-switch-state" role="status">
            {saving && 'در حال ذخیره…'}
          </p>
          {notSaved && (
            <p className="news-error" role="alert">
              {notSaved}
            </p>
          )}
        </>
      )}
      {view === 'number' && (
        <>
          <p>خبرها را با پیامک هم بگیرید. شماره‌ی شما را فقط خودتان می‌بینید.</p>
          <p className="news-small">{COST}</p>
          <NumberForm sms={sms} input={numberInput} explain={explain} />
        </>
      )}
      {view === 'code' && (
        <>
          <p className="news-small">{COST}</p>
          <CodeForm sms={sms} pending={sms.pending!} input={codeInput} explain={explain} />
        </>
      )}
      {view === 'verified' && (
        <Verified
          news={news}
          settings={settings}
          off={off}
          explain={explain}
          onToast={onToast}
          onDeleted={() => {
            deleted.current = true;
            sms.reset();
          }}
        />
      )}
    </NewsPart>
  );
}

// ---------- The number ----------

/** Persian digits as they are typed. The length stays, so the caret can stay too. */
function showPersian(input: HTMLInputElement) {
  const { selectionStart, selectionEnd, value } = input;
  const shown = persianDigits(value);
  if (shown === value) return;
  input.value = shown;
  input.setSelectionRange(selectionStart, selectionEnd);
}

function NumberForm({ sms, input, explain }: Common & { sms: Sms; input: RefObject<HTMLInputElement | null> }) {
  const limited = sms.limit !== null && Date.now() < sms.limit.until;
  const back = sms.canReturn();
  // The way back ends with time too, and the button must say so.
  useTicking(limited || back);
  const unknown = sms.sendError?.kind === 'unknown';
  const sending = sms.busy === 'send' || sms.busy === 'check';

  function submit(event: FormEvent) {
    event.preventDefault();
    if (explain) return explain();
    // Enter must not send a second SMS while it is not known what became of the first.
    if (unknown) return sms.check();
    if (back) return sms.goBack();
    if (limited) return;
    // Here and not when the message changes: it may be the same as at the last try.
    if ('error' in checkNumber(sms.draft)) input.current?.focus();
    sms.send();
  }

  return (
    <form className="sms-form" noValidate onSubmit={submit}>
      <TextField
        ref={input}
        label="شماره‌ی همراه"
        type="tel"
        inputMode="numeric"
        autoComplete="tel"
        dir="ltr"
        placeholder="۰۹۱۲۱۲۳۴۵۶۷"
        value={sms.draft}
        error={sms.numberError ?? undefined}
        announce
        onChange={(event) => {
          showPersian(event.target);
          sms.type(event.target.value);
        }}
      />
      {sms.sendError && (
        <p className="news-error" role="alert">
          {sms.sendError.text}
        </p>
      )}
      {limited && sms.limit!.text && !back && (
        <p className="news-error" role="alert">
          {sms.limit!.text}
        </p>
      )}
      <Button
        type="submit"
        variant="primary"
        className="news-main"
        busy={sending}
        inactive={limited && !back && !unknown}
        offline={explain}
      >
        {sms.busy === 'send'
          ? 'در حال فرستادن کد…'
          : unknown
            ? 'بررسی دوباره'
            : back
              ? 'برگشتن به کد'
              : sms.sendError
                ? 'تلاش دوباره'
                : 'فرستادن کد'}
      </Button>
      {limited && !sms.limit!.text && !back && (
        <p className="news-small">یک دقیقه‌ی دیگر می‌توانید دوباره امتحان کنید.</p>
      )}
      <p className="news-small">با تأیید شماره، پیامک خودکار روشن نمی‌شود.</p>
    </form>
  );
}

// ---------- The code ----------

type CodeProps = Common & { sms: Sms; pending: Pending; input: RefObject<HTMLInputElement | null> };

function CodeForm({ sms, pending, input, explain }: CodeProps) {
  const now = Date.now();
  const limited = sms.limit !== null && now < sms.limit.until;
  const expired = now >= pending.expiresAt;
  const ended = pending.ended ?? (expired ? 'مهلت این کد تمام شد.' : null);
  const nextAt = Math.max(pending.resendAt, limited ? sms.limit!.until : 0);
  const canResend = now >= nextAt;
  useTicking(!ended || !canResend);
  const left = secondsLeft(pending.expiresAt, now);
  // After a lost answer, looking takes the place of asking: a second request could cost a second SMS.
  const unknown = sms.sendError?.kind === 'unknown';
  const resending = sms.busy === 'resend' || sms.busy === 'check';
  const resendOff = !unknown && !canResend;

  const [said, setSaid] = useState('');
  const fresh = useRef<HTMLButtonElement>(null);
  const before = useRef({ ended, canResend });
  useEffect(() => {
    const was = before.current;
    before.current = { ended, canResend };
    if (ended && !was.ended) {
      if (!pending.ended) setSaid('مهلت این کد تمام شد. کد تازه بگیرید.');
      // The control that had the focus has just gone.
      if (document.activeElement === document.body) fresh.current?.focus();
    } else if (!ended && canResend && !was.canResend) setSaid('اکنون می‌توانید کد را دوباره بگیرید.');
    else if (!ended && !canResend) setSaid('');
  }, [ended, canResend]);

  const resend = () => (explain ? explain() : unknown ? sms.check() : sms.resend());

  const failure = sms.sendError && (
    <p className="news-error" role="alert">
      {sms.sendError.text}
    </p>
  );

  /** Why no new code can be asked for yet. */
  const wait = resendOff && (
    <span className="news-small" id="sms-wait" role={limited && sms.limit!.text ? 'alert' : undefined}>
      {(limited && sms.limit!.text) || `${fa(secondsLeft(nextAt, now))} ثانیه‌ی دیگر`}
    </span>
  );

  return (
    <div className="sms-form">
      <p id="sms-sent">
        {pending.unsure ? (
          'نتیجه‌ی ارسال روشن نیست. اگر پیامک کد رسیده است، همین‌جا بنویسید.'
        ) : pending.phone ? (
          <>
            کد ۵ رقمی به{' '}
            <bdi className="sms-number" dir="ltr" aria-hidden="true">
              {shortPhone(pending.phone)}
            </bdi>
            <span className="visually-hidden">{spokenPhone(pending.phone)}</span> فرستاده شد.
          </>
        ) : (
          'کد ۵ رقمی برایتان فرستاده شد.'
        )}
      </p>
      {/* Kept while empty, so that what appears in it is spoken. */}
      <p className={sms.resent && !ended ? 'news-saved' : 'visually-hidden'} role="status">
        {sms.resent && !ended && 'کد تازه فرستاده شد.'}
      </p>
      <p className="visually-hidden" role="status">
        {said}
      </p>

      {ended ? (
        <>
          <p className="news-error" role={pending.ended ? 'alert' : undefined}>
            {ended}
          </p>
          {failure}
          <Button
            ref={fresh}
            variant="primary"
            className="news-main"
            busy={resending}
            inactive={resendOff}
            offline={explain}
            aria-describedby={resendOff ? 'sms-wait' : undefined}
            onClick={resend}
          >
            {unknown ? 'بررسی دوباره' : resending ? 'در حال فرستادن…' : 'کد تازه بگیرید'}
          </Button>
          {wait}
        </>
      ) : (
        <form
          className="sms-form"
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            if (explain) return explain();
            // The field gets the focus at every try, also when the message stays the same.
            if (codeProblem(sms.code)) input.current?.focus();
            sms.verify();
          }}
        >
          <CodeBox sms={sms} input={input} />
          {sms.codeError && (
            <p className="news-error" id="sms-code-error" role="alert">
              {sms.codeError}
            </p>
          )}
          <p className={left <= HURRY_SECONDS ? 'sms-time is-hurry' : 'sms-time'} id="sms-time">
            <span>
              <ClockIcon />
              زمان باقی‌مانده
            </span>
            <bdi dir="ltr">{countdown(left)}</bdi>
          </p>
          <Button type="submit" variant="primary" className="news-main" busy={sms.busy === 'verify'} offline={explain}>
            {sms.busy === 'verify' ? 'در حال تأیید…' : 'تأیید'}
          </Button>
        </form>
      )}

      {!ended && failure}

      <div className="sms-links">
        {!ended && (
          <div>
            <Button
              variant="quiet"
              className="sms-link"
              busy={resending}
              inactive={resendOff}
              offline={explain}
              aria-describedby={resendOff ? 'sms-wait' : undefined}
              onClick={resend}
            >
              {unknown ? 'بررسی دوباره' : resending ? 'در حال فرستادن…' : 'فرستادن دوباره'}
            </Button>
            {wait}
          </div>
        )}
        <Button variant="quiet" className="sms-link sms-change" onClick={sms.change}>
          تغییر شماره
        </Button>
      </div>
    </div>
  );
}

/**
 * Five places to look at, and one field over them to type into: a screen reader, pasting and the code
 * that the phone offers from the SMS all find an ordinary field.
 */
function CodeBox({ sms, input }: { sms: Sms; input: RefObject<HTMLInputElement | null> }) {
  const [selection, setSelection] = useState<[number, number] | null>(null);
  const { code } = sms;

  const look = () => {
    const field = input.current;
    if (field) setSelection([field.selectionStart ?? 0, field.selectionEnd ?? 0]);
  };
  // What the hook changes, such as after a new code, moves the caret without an event.
  useEffect(() => {
    if (document.activeElement === input.current) look();
  }, [code]);

  // A code that the server refused is selected, to be typed over.
  const wrong = useRef(sms.wrong);
  useEffect(() => {
    if (wrong.current === sms.wrong) return;
    wrong.current = sms.wrong;
    input.current?.focus();
    input.current?.select();
    look();
  }, [sms.wrong]);

  function change(field: HTMLInputElement) {
    const caret = digitsOnly(field.value.slice(0, field.selectionStart ?? field.value.length)).length;
    const shown = digitsOnly(field.value).slice(0, CODE_LENGTH);
    if (shown !== field.value) {
      field.value = shown;
      field.setSelectionRange(caret, caret);
    }
    sms.typeCode(shown);
    look();
  }

  /** A whole message pasted: only its code is taken. */
  function paste(event: ClipboardEvent<HTMLInputElement>) {
    const found = pastedCode(event.clipboardData.getData('text'));
    if (!found) return;
    event.preventDefault();
    event.currentTarget.value = found;
    sms.typeCode(found);
    look();
  }

  /** A tap on a place selects its digit: the places are not where the text of the field is. */
  function pick(event: MouseEvent<HTMLInputElement>) {
    const field = event.currentTarget;
    const box = field.getBoundingClientRect();
    const place = Math.floor(((event.clientX - box.left) / box.width) * CODE_LENGTH);
    const start = Math.max(0, Math.min(place, field.value.length));
    field.setSelectionRange(start, Math.min(start + 1, field.value.length));
    look();
  }

  const [start, end] = selection ?? [-1, -1];
  const current = selection && start === end ? Math.min(start, CODE_LENGTH - 1) : -1;

  return (
    <div className="sms-code-field">
      <label htmlFor="sms-code">کد تأیید</label>
      <div className="sms-code" dir="ltr">
        {Array.from({ length: CODE_LENGTH }, (_, place) => (
          <span
            key={place}
            aria-hidden="true"
            className={[
              code[place] ? '' : 'is-empty',
              place === current ? 'is-current' : '',
              selection && place >= start && place < end ? 'is-selected' : '',
            ].join(' ')}
          >
            {code[place]}
          </span>
        ))}
        <input
          ref={input}
          id="sms-code"
          type="text"
          inputMode="numeric"
          autoComplete="one-time-code"
          maxLength={CODE_LENGTH}
          dir="ltr"
          aria-label="کد تأیید، ۵ رقم"
          aria-invalid={sms.codeError ? true : undefined}
          aria-describedby={sms.codeError ? 'sms-code-error sms-sent sms-time' : 'sms-sent sms-time'}
          value={code}
          onChange={(event) => change(event.target)}
          onPaste={paste}
          onSelect={look}
          onFocus={look}
          onBlur={() => setSelection(null)}
          onClick={pick}
        />
      </div>
    </div>
  );
}

// ---------- A verified number ----------

/** Where one test stands. */
type Test =
  | { step: 'ready' | 'sending' | 'asking' | 'no' }
  | { step: 'failed'; text: string }
  | { step: 'limited'; text: string; until: number }
  /** The answer got lost; how many SMS had gone out before tells later whether this one did. */
  | { step: 'unknown'; before: number };

const NOT_SENT = 'پیامک آزمایشی فرستاده نشد.';

type VerifiedProps = Common & {
  news: News;
  settings: Notifications;
  off: boolean;
  onToast(message: ToastMessage): void;
  onDeleted(): void;
};

function Verified({ news, settings, off, explain, onToast, onDeleted }: VerifiedProps) {
  const phone = settings.phone!;
  const on = settings.notifySms;
  const capped = settings.smsToday >= settings.smsCap;

  const [test, setTest] = useState<Test>({ step: 'ready' });
  const sending = useRef(false);
  const testButton = useRef<HTMLButtonElement>(null);
  const guide = useRef<HTMLHeadingElement>(null);
  const limited = test.step === 'limited';

  // The limit goes, and its message with it, when its time has passed.
  useEffect(() => {
    if (test.step !== 'limited') return;
    const timer = setTimeout(() => setTest({ step: 'ready' }), test.until - Date.now());
    return () => clearTimeout(timer);
  }, [test]);

  useEffect(() => {
    if (!on) setTest({ step: 'ready' });
  }, [on]);
  useEffect(() => {
    if (test.step === 'no') guide.current?.focus();
  }, [test.step]);

  async function sendTest() {
    if (sending.current) return;
    sending.current = true;
    const before = settings.smsToday;
    setTest({ step: 'sending' });
    const result = await call<TestResult>('/api/notify/test', { channel: 'sms' }, undefined, undefined, SMS_TIMEOUT_MS);
    sending.current = false;
    if (result.ok) setTest(result.data.ok ? { step: 'asking' } : { step: 'failed', text: NOT_SENT });
    else {
      const { status, error, message, retryAfter } = result.failure;
      // The cap has its own warning, which the look below brings.
      if (error === 'sms_cap_reached') setTest({ step: 'ready' });
      else if (status === 429) setTest({ step: 'limited', text: message, until: Date.now() + (retryAfter ?? 60) * 1000 });
      else if (status === 0 || status >= 500) setTest({ step: 'unknown', before });
      else setTest({ step: 'failed', text: message });
    }
    void news.reread();
  }

  async function check(before: number) {
    const found = await news.reread();
    if (found) setTest(found.smsToday > before ? { step: 'asking' } : { step: 'failed', text: NOT_SENT });
  }

  function arrived() {
    setTest({ step: 'ready' });
    testButton.current?.focus();
    onToast({ text: 'خیلی خوب، پیامک به دستتان رسید.' });
    void news.reread();
  }

  // ---------- Deleting ----------

  const [asking, setAsking] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [notDeleted, setNotDeleted] = useState(false);
  const deleteButton = useRef<HTMLButtonElement>(null);

  async function remove() {
    if (deleting) return;
    setDeleting(true);
    setNotDeleted(false);
    const result = await news.change(() => call<Notifications>('/api/me/phone', {}, 'DELETE'));
    // A lost answer: the server may have done it.
    if (!result.ok && (await news.reread())?.phone !== null) {
      setDeleting(false);
      return setNotDeleted(true);
    }
    onDeleted();
    onToast({ text: 'شماره‌ی همراه حذف شد.' });
  }

  const noTest = !on || capped;

  return (
    <>
      <p className="news-small">{COST}</p>
      <p className="sms-verified">
        <bdi className="sms-number" dir="ltr">
          {persianDigits(phone)}
        </bdi>
        <span>
          <TickIcon />
          تأیید شد
        </span>
      </p>
      {!on && <p id="sms-turn-on">برای دریافت خبرها، پیامک را روشن کنید.</p>}
      <p className="news-small">
        <span aria-hidden="true">
          امروز {fa(settings.smsToday)} از {fa(settings.smsCap)} پیامک
        </span>
        <span className="visually-hidden">
          امروز، {fa(settings.smsToday)} پیامک از سقف {fa(settings.smsCap)} پیامک
        </span>
      </p>
      {/* The region is always there, so the warning is spoken once when it appears. */}
      <div role="status">
        {capped && (
          <p className="sms-cap" id="sms-cap">
            <ClockIcon />
            <span>{CAP_REACHED}</span>
          </p>
        )}
      </div>
      <p className="news-small">پیامک‌ها هر ۵ دقیقه یک‌جا می‌آیند و حذف از فهرست را خبر نمی‌دهند.</p>

      <p className="news-small" id="sms-test-note">
        این آزمایش یک پیامک می‌فرستد.
      </p>
      <div className="sms-actions">
        {(test.step === 'failed' || test.step === 'limited' || test.step === 'unknown') && (
          <p className="news-error" role="alert">
            {test.step === 'unknown' ? 'نتیجه‌ی درخواست مشخص نشد. اتصال اینترنت را بررسی کنید.' : test.text}
          </p>
        )}
        <Button
          ref={testButton}
          variant="secondary"
          busy={test.step === 'sending'}
          inactive={noTest || limited || test.step === 'asking' || test.step === 'no'}
          offline={explain}
          aria-describedby={!on ? 'sms-turn-on' : capped ? 'sms-cap' : 'sms-test-note'}
          onClick={() => void (test.step === 'unknown' ? check(test.before) : sendTest())}
        >
          {test.step === 'sending' ? 'در حال فرستادن…' : test.step === 'unknown' ? 'بررسی دوباره' : 'پیامک آزمایشی'}
        </Button>
        <div className="sms-result" role="status">
          {test.step === 'asking' && (
            <>
              <p>پیامک آزمایشی فرستاده شد.</p>
              <p className="news-question" id="sms-question">
                رسید؟
              </p>
            </>
          )}
        </div>
        {test.step === 'asking' && (
          <div className="news-pair sms-result" role="group" aria-label="پیامک آزمایشی رسید؟">
            <Button variant="secondary" onClick={arrived}>
              بله، رسید
            </Button>
            <Button variant="secondary" onClick={() => setTest({ step: 'no' })}>
              نه، نرسید
            </Button>
          </div>
        )}
        {test.step === 'no' && (
          <div className="sms-guide sms-result">
            <h3 ref={guide} tabIndex={-1}>
              اگر پیامک نرسید
            </h3>
            <ul>
              <li>شماره‌ی همراهتان را بررسی کنید.</li>
              <li>ممکن است رسیدن پیامک چند دقیقه طول بکشد.</li>
              <li>پوشه‌ی پیامک‌های مسدودشده یا هرزنامه را هم ببینید.</li>
            </ul>
            {capped && <p className="news-error">{CAP_REACHED}</p>}
            <div className="news-pair">
              <Button variant="secondary" inactive={noTest} offline={explain} onClick={() => void sendTest()}>
                دوباره امتحان کنید
              </Button>
              <Button
                variant="quiet"
                onClick={() => {
                  setTest({ step: 'ready' });
                  testButton.current?.focus();
                }}
              >
                بستن راهنما
              </Button>
            </div>
          </div>
        )}
        <Button
          ref={deleteButton}
          variant="quiet"
          className="text-danger sms-delete"
          offline={explain}
          onClick={() => {
            setNotDeleted(false);
            setAsking(true);
          }}
        >
          <TrashIcon />
          حذف شماره
        </Button>
      </div>

      {asking && (
        <ConfirmDialog
          title="حذف شماره‌ی همراه"
          text={
            <>
              شماره‌ی <bdi dir="ltr">{shortPhone(phone)}</bdi> حذف می‌شود و دیگر برایتان پیامک نمی‌فرستیم. برای دریافت
              دوباره‌ی پیامک باید شماره را تأیید کنید.
            </>
          }
          safeLabel="نگه می‌دارم"
          confirmLabel={notDeleted ? 'تلاش دوباره' : 'حذف شماره'}
          busyLabel="در حال حذف…"
          busy={deleting}
          error={notDeleted ? 'شماره حذف نشد. اتصال اینترنت را بررسی کنید.' : ''}
          offline={off}
          opener={deleteButton}
          onSafe={() => setAsking(false)}
          onConfirm={() => void remove()}
        />
      )}
    </>
  );
}

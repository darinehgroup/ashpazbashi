// The "news" page: turning notifications on, a test, SMS, and the quiet hours.
import { type ReactNode, useEffect, useRef, useState } from 'react';
import type { Notifications, NotificationSettings, TestResult } from '../../../core/api.ts';
import { isQuiet } from '../../../core/quiet.ts';
import { NEEDS_NET } from '../actions.tsx';
import { call } from '../api.ts';
import { Button } from '../components/Button.tsx';
import { AppIcon } from '../components/brand.tsx';
import { BellIcon, CheckIcon, MoonIcon, WarningIcon } from '../components/icons.tsx';
import { NewsPart } from '../components/NewsPart.tsx';
import { COST, NOT_SET_UP, SmsPart } from '../components/SmsPart.tsx';
import type { ToastMessage } from '../components/Toast.tsx';
import { useCut } from '../hooks.ts';
import {
  clockLabel,
  failedLabel,
  quietNote,
  reasonText,
  rulerPieces,
  smsOn,
  timeChoices,
  visibleFailure,
} from '../news.ts';
import { pushSupport, type Support } from '../push.ts';
import { INSTALL_PATH } from '../route.ts';
import { smsFailureText } from '../sms.ts';
import type { News, TurnOn } from '../useNews.ts';
import type { Sms } from '../useSms.ts';

const fa = (number: number) => number.toLocaleString('fa-IR');

type Problem = Exclude<TurnOn, 'on' | 'denied'>;

const PROBLEMS: Record<Problem, string> = {
  dismissed: 'اجازه داده نشد. هر وقت خواستید دوباره امتحان کنید.',
  browser: 'این مرورگر نتوانست به سرویس نوتیفیکیشن وصل شود.',
  server: 'نوتیفیکیشن روشن نشد. اتصال اینترنت را بررسی کنید.',
};

/** Why there is no button to turn the notifications on here. */
type Blocked = Exclude<Support, 'yes'> | 'denied';

const BLOCKED: Record<Blocked, string> = {
  denied: 'اجازه‌ی نوتیفیکیشن برای این برنامه بسته است. از تنظیمات مرورگر یا گوشی بازش کنید.',
  install: 'اول برنامه را به صفحه‌ی اصلی اضافه کنید',
  'old-iphone': 'نوتیفیکیشن روی این آیفون کار نمی‌کند. سیستم گوشی را به‌روز کنید.',
  insecure: 'نوتیفیکیشن فقط وقتی کار می‌کند که برنامه با نشانی امن (https) باز شده باشد.',
  no: 'این مرورگر نوتیفیکیشن را پشتیبانی نمی‌کند. با مرورگر دیگری امتحان کنید.',
};

/** Where one test stands; without it the button is ready. */
type Step =
  | { step: 'sending' | 'asking' | 'yes' | 'no' }
  | { step: 'failed'; text: string }
  | { step: 'limited'; text: string; seconds: number };

/** The test stays where it was started, with the warning that was there then. */
type Run = Step & { place: 'card' | 'section'; kept: Notifications['lastFailure'] };

const YES_MS = 5000;
/** How often the page looks again: an SMS goes out, or fails, without any sign to this device. */
const LOOK_AGAIN_MS = 10_000;

type Props = {
  news: News;
  sms: Sms;
  now(): number;
  timeZone: string;
  onToast(message: ToastMessage): void;
  /** Says why a control does nothing without a connection. */
  onExplain(text: string): void;
};

export function NotificationsPage({ news, sms, now, timeZone, onToast, onExplain }: Props) {
  const off = useCut() !== null;
  const explain = off ? () => onExplain(NEEDS_NET) : undefined;
  const { settings, failure, device, permission } = news;

  useEffect(() => void news.refresh(), []);
  useEffect(() => {
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible' && navigator.onLine) void news.reread();
    }, LOOK_AGAIN_MS);
    return () => clearInterval(timer);
  }, []);

  // ---------- On and off ----------

  const [turning, setTurning] = useState(false);
  const [problem, setProblem] = useState<Problem | null>(null);
  const [saving, setSaving] = useState(false);
  const [notOff, setNotOff] = useState(false);
  const [announcement, setAnnouncement] = useState('');
  const mainSwitch = useRef<HTMLInputElement>(null);
  const mainButton = useRef<HTMLButtonElement>(null);
  /** Where the focus goes once the control that had it has been replaced. */
  const focusNext = useRef<'switch' | 'button' | null>(null);

  useEffect(() => {
    if (turning || saving || !focusNext.current) return;
    const target = focusNext.current === 'switch' ? mainSwitch.current : mainButton.current;
    if (!target) return;
    focusNext.current = null;
    target.focus();
  });

  function turnOn() {
    if (turning || !settings) return;
    // Before anything that waits: some browsers only ask within the tap itself.
    const answer = Notification.requestPermission();
    setTurning(true);
    setProblem(null);
    setNotOff(false);
    setAnnouncement('');
    void news.turnOn(answer, settings.pushKey).then((result) => {
      setTurning(false);
      if (result === 'on') {
        focusNext.current = 'switch';
        setAnnouncement('نوتیفیکیشن روشن است');
      } else if (result !== 'denied') setProblem(result);
    });
  }

  async function turnOff() {
    if (saving) return;
    if (off) return onExplain(NEEDS_NET);
    setSaving(true);
    setNotOff(false);
    setProblem(null);
    setAnnouncement('');
    const result = await news.turnOff();
    setSaving(false);
    if (!result.ok) return setNotOff(true);
    setRun(null);
    focusNext.current = 'button';
    onToast({
      text: 'نوتیفیکیشن خاموش شد.',
      action: {
        label: 'برگردان',
        run: () =>
          void news.restore().then((restored) => {
            if (!restored) onToast({ text: 'نوتیفیکیشن روشن نشد. اتصال اینترنت را بررسی کنید.' });
          }),
      },
    });
  }

  // ---------- The test ----------

  const [run, setRun] = useState<Run | null>(null);
  const sending = useRef(false);
  const testButton = useRef<HTMLButtonElement>(null);
  const question = useRef<HTMLParagraphElement>(null);
  const guide = useRef<HTMLHeadingElement>(null);
  const good = useRef<HTMLParagraphElement>(null);
  const previousStep = useRef<Step['step']>(undefined);

  const failed = settings && visibleFailure(settings);
  const pushFailed = failed?.channel === 'push' ? failed : null;
  const smsFailed = failed?.channel === 'sms' ? failed : null;
  const warning = settings?.notifyPush ? (run?.place === 'card' ? run.kept : pushFailed) : null;
  const place = run?.place ?? (warning ? 'card' : 'section');
  const testable = run !== null || device === 'connected';

  async function sendTest() {
    if (sending.current) return;
    sending.current = true;
    const at = { place, kept: run ? run.kept : pushFailed };
    setRun({ step: 'sending', ...at });
    const result = await call<TestResult>('/api/notify/test', { channel: 'push' });
    sending.current = false;
    if (result.ok) {
      if (result.data.ok) return setRun({ step: 'asking', ...at });
      setRun({ step: 'failed', text: reasonText(result.data.reason), ...at });
      if (result.data.reason === 'gone') void news.reconnect();
      return;
    }
    const { status, message, retryAfter } = result.failure;
    if (status === 429) return setRun({ step: 'limited', text: message, seconds: retryAfter ?? 60, ...at });
    const text = status === 0 || status >= 500 ? 'اتصال اینترنت را بررسی کنید.' : message;
    setRun({ step: 'failed', text, ...at });
  }

  function answer(arrived: boolean) {
    setRun((old) => old && { step: arrived ? 'yes' : 'no', place: old.place, kept: old.kept });
    // The warning goes with the next look at the server, which knows the test got through.
    if (arrived) void news.refresh();
  }

  useEffect(() => {
    let wait: number;
    if (run?.step === 'yes') wait = YES_MS;
    else if (run?.step === 'limited') wait = run.seconds * 1000;
    else return;
    const timer = setTimeout(() => setRun(null), wait);
    return () => clearTimeout(timer);
  }, [run]);

  useEffect(() => {
    const before = previousStep.current;
    previousStep.current = run?.step;
    if (run?.step === 'asking') question.current?.focus();
    else if (run?.step === 'no') guide.current?.focus();
    else if (run?.step === 'yes') good.current?.focus();
    // What had the focus has just gone.
    else if (before && !run && document.activeElement === document.body) {
      testButton.current?.focus({ preventScroll: true });
    }
  }, [run?.step]);

  // ---------- The way to SMS ----------

  const smsHeading = useRef<HTMLHeadingElement>(null);

  /** To the title, so that no keyboard opens and nothing is sent by the way. */
  function goToSms() {
    const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
    smsHeading.current?.scrollIntoView({ behavior: calm ? 'instant' : 'smooth', block: 'start' });
    smsHeading.current?.focus({ preventScroll: true });
  }

  const toSms = (
    <Button variant="secondary" onClick={goToSms}>
      رفتن به پیامک
    </Button>
  );

  function test(): ReactNode {
    if (run?.step === 'yes') {
      return (
        <p className="news-good" ref={good} tabIndex={-1} role="status">
          <CheckIcon />
          <span>خوب است. خبرها به این دستگاه می‌رسند.</span>
        </p>
      );
    }
    if (run?.step === 'asking') {
      return (
        <div role="group" aria-labelledby="news-question">
          <p className="news-question" id="news-question" ref={question} tabIndex={-1}>
            خبر آزمایشی فرستاده شد. رسید؟
          </p>
          <p className="news-small">ممکن است چند ثانیه طول بکشد.</p>
          <div className="news-pair">
            <Button variant="secondary" onClick={() => answer(true)}>
              بله، رسید
            </Button>
            <Button variant="secondary" onClick={() => answer(false)}>
              نه، نرسید
            </Button>
          </div>
        </div>
      );
    }
    if (run?.step === 'no') {
      return (
        <div className="news-not">
          <h3 ref={guide} tabIndex={-1}>
            این‌ها را ببینید
          </h3>
          <ul>
            <li>روی آیفون، برنامه باید از صفحه‌ی اصلی باز شده باشد.</li>
            <li>
              در ایران ممکن است نوتیفیکیشن بدون <bdi>VPN</bdi> نرسد.
            </li>
            <li>حالت «مزاحم نشوید» گوشی را ببینید.</li>
          </ul>
          {settings?.smsConfigured ? (
            <div className="news-suggest">
              <p>می‌توانید خبرهای خانه را با پیامک هم بگیرید.</p>
              <p className="news-small">{COST}</p>
              {toSms}
            </div>
          ) : (
            <p className="news-suggest">{NOT_SET_UP}</p>
          )}
          <Button variant="secondary" onClick={() => setRun(null)}>
            دوباره امتحان می‌کنم
          </Button>
        </div>
      );
    }
    return (
      <div className="news-test">
        {run?.step === 'failed' && (
          <p className="news-error" role="alert">
            فرستاده نشد. {run.text}
          </p>
        )}
        {run?.step === 'limited' && (
          <p className="news-error" role="alert">
            {run.text}
          </p>
        )}
        <Button
          ref={testButton}
          variant="secondary"
          busy={run?.step === 'sending'}
          inactive={run?.step === 'limited'}
          offline={explain}
          onClick={() => void sendTest()}
        >
          {run?.step === 'sending' ? 'در حال فرستادن…' : run?.step === 'failed' ? 'تلاش دوباره' : 'خبر آزمایشی'}
        </Button>
      </div>
    );
  }

  // ---------- The page ----------

  const support = pushSupport();
  const blocked: Blocked | null = support !== 'yes' ? support : permission === 'denied' ? 'denied' : null;

  const blockedText = blocked && (
    <div className="news-blocked">
      <p>{BLOCKED[blocked]}</p>
      {blocked === 'install' && <a href={INSTALL_PATH}>راهنمای نصب</a>}
    </div>
  );

  const turnOnButton = (label: string) => (
    <>
      {problem && !turning && (
        <p className="news-error" role="alert">
          {PROBLEMS[problem]}
        </p>
      )}
      <Button
        ref={mainButton}
        variant="primary"
        className="news-main"
        busy={turning}
        offline={explain}
        onClick={turnOn}
      >
        {turning ? 'در حال روشن شدن…' : problem === 'browser' || problem === 'server' ? 'تلاش دوباره' : label}
      </Button>
      {/* Kept while empty: screen readers only announce what appears in a region that is already there. */}
      <p className={turning ? 'news-small news-after' : 'visually-hidden'} role="status">
        {turning && 'اگر گوشی اجازه خواست، قبول کنید.'}
      </p>
    </>
  );

  return (
    <div className="news">
      <p className="visually-hidden" role="status">
        {announcement}
      </p>

      {warning && (
        <section className={run?.step === 'yes' && run.place === 'card' ? 'news-alert news-alert-done' : 'news-alert'} aria-labelledby="news-warning">
          {run?.step === 'yes' && run.place === 'card' ? (
            <>
              <h2 className="visually-hidden" id="news-warning">
                خبر آزمایشی
              </h2>
              {test()}
            </>
          ) : (
            <>
              <div className="news-alert-title">
                <WarningIcon />
                <h2 id="news-warning">آخرین خبر شما فرستاده نشد ({failedLabel(warning.at, now(), timeZone)}).</h2>
              </div>
              <div className="news-alert-body">
                <p className="news-reason">
                  {reasonText(warning.reason)}
                  {device === 'connected' && (!run || run.step === 'sending') && ' با یک خبر آزمایشی ببینید درست شده یا نه.'}
                </p>
                {place === 'card' && testable && test()}
              </div>
            </>
          )}
        </section>
      )}

      {smsFailed && (
        <section className="news-alert" aria-labelledby="news-sms-warning">
          <div className="news-alert-title">
            <WarningIcon />
            <h2 id="news-sms-warning">ارسال نشد</h2>
          </div>
          <div className="news-alert-body">
            <p className="news-reason" role="alert">
              {smsFailureText(smsFailed.reason)}
            </p>
            {toSms}
          </div>
        </section>
      )}

      <p className="news-intro">
        وقتی دیگران چیزی به فهرست اضافه کنند، بردارند یا بخرند خبر می‌گیرید. از کار خودتان خبر نمی‌آید. وقت خرید و وقت
        شروع مرحله‌های برنامه‌ی پخت هم با اعلان همین دستگاه یادآوری می‌شود، نه با پیامک.
      </p>

      {!settings && !off && !failure && (
        <p className="waiting" role="status">
          در حال دریافت تنظیم خبرها…
        </p>
      )}
      {!settings && !off && failure && (
        <div className="news-failed">
          <p role="alert">تنظیم خبرها دریافت نشد.</p>
          <Button variant="secondary" onClick={() => void news.refresh()}>
            تلاش دوباره
          </Button>
        </div>
      )}

      {settings && (
        <div className="news-sheet">
          <NewsPart
            id="news-push"
            icon={<BellIcon />}
            title="نوتیفیکیشن"
            toggle={
              settings.notifyPush
                ? {
                    ref: mainSwitch,
                    checked: !saving,
                    'aria-describedby': 'news-push-state',
                    'aria-disabled': off || undefined,
                    onChange: () => void turnOff(),
                  }
                : undefined
            }
          >
              {settings.notifyPush ? (
                <>
                  <p className="news-label">
                    <b>نوتیفیکیشن روشن است</b>
                    <span className="news-small" id="news-push-state">
                      {saving
                        ? 'در حال ذخیره…'
                        : device === 'connected'
                          ? 'این دستگاه وصل است.'
                          : device === 'missing' && 'این دستگاه هنوز وصل نیست.'}
                    </span>
                  </p>
                  {notOff && (
                    <p className="news-error" role="alert">
                      خاموش نشد. اتصال اینترنت را بررسی کنید.
                    </p>
                  )}
                  {settings.subscriptionCount > 1 && (
                    <p className="news-small">
                      با خاموش کردن، در هر {fa(settings.subscriptionCount)} دستگاه شما خاموش می‌شود.
                    </p>
                  )}
                  {device === 'missing' && (blockedText || turnOnButton('در این دستگاه هم خبرم کن'))}
                  {place === 'section' && testable && test()}
                </>
              ) : (
                <>
                  {blockedText || (
                    <>
                      <figure className="news-sample" aria-label="نمونه‌ی خبر">
                        <figcaption className="news-small">خبرها این شکلی می‌آیند:</figcaption>
                        <div className="news-example">
                          <AppIcon />
                          <div>
                            <p>
                              <b>آشپزباشی · علی</b>
                            </p>
                            <p>لازم: شیر، نان</p>
                            <p>خریده شد: تخم‌مرغ</p>
                          </div>
                        </div>
                      </figure>
                      {turnOnButton('خبرم کن')}
                      {settings.quietEnabled && !turning && (
                        <p className="news-small">
                          شب‌ها از {clockLabel(settings.quietStart)} تا {clockLabel(settings.quietEnd)} خبری نمی‌آید. بعداً
                          می‌توانید ساعتش را عوض کنید.
                        </p>
                      )}
                    </>
                  )}
                </>
              )}
          </NewsPart>

          <SmsPart
            news={news}
            settings={settings}
            sms={sms}
            off={off}
            headingRef={smsHeading}
            onToast={onToast}
            onExplain={onExplain}
          />

          {(settings.notifyPush || smsOn(settings)) && (
            <QuietHours news={news} settings={settings} now={now} timeZone={timeZone} off={off} onExplain={onExplain} />
          )}
        </div>
      )}
    </div>
  );
}

/** A moment, so that going through the list does not send a request for every time on the way. */
const SAVE_AFTER_MS = 600;
const SAVED_MS = 3000;

type Changes = Partial<NotificationSettings>;
type Setting = keyof NotificationSettings;
type Note = 'saved' | 'same' | null;

const settingsIn = (changes: Changes) => Object.keys(changes) as Setting[];

function without(changes: Changes, settings: Setting[]): Changes {
  const rest = { ...changes };
  for (const setting of settings) delete rest[setting];
  return rest;
}

type QuietProps = {
  news: News;
  settings: Notifications;
  now(): number;
  timeZone: string;
  off: boolean;
  onExplain(text: string): void;
};

function QuietHours({ news, settings, now, timeZone, off, onExplain }: QuietProps) {
  /** What is chosen and has no answer yet. */
  const [draft, setDraft] = useState<Changes>({});
  /** What could not be saved and has not been chosen again since: it is kept until it is saved. */
  const [unsaved, setUnsaved] = useState<Changes>({});
  const [note, setNote] = useState<Note>(null);
  const [, setMinute] = useState(0);
  const pending = useRef<Changes>({});
  /** How often each setting has been chosen, so that an answer only speaks for what it was asked. */
  const choices = useRef<Partial<Record<Setting, number>>>({});
  const asking = useRef(0);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const shown = { ...settings, ...draft };
  const { quietEnabled: enabled, quietStart: start, quietEnd: end } = shown;

  async function send() {
    clearTimeout(timer.current);
    const changes = { ...pending.current };
    const held: Changes = {};
    // Equal times are not saved; whatever else was chosen is.
    if ((changes.quietStart ?? settings.quietStart) === (changes.quietEnd ?? settings.quietEnd)) {
      for (const key of ['quietStart', 'quietEnd'] as const) {
        const time = changes[key];
        if (time === undefined) continue;
        held[key] = time;
        delete changes[key];
      }
    }
    const sent = settingsIn(changes);
    if (sent.length === 0) return;
    const numbers = sent.map((setting) => choices.current[setting]);
    pending.current = held;
    asking.current += 1;
    const result = await news.save(changes);
    asking.current -= 1;
    // A newer choice, and what is held back, stay on the screen.
    const answered = sent.filter((setting, index) => choices.current[setting] === numbers[index]);
    setDraft((old) => without(old, answered));
    if (!result.ok) {
      const newer = sent.filter((setting) => !answered.includes(setting));
      setUnsaved((old) => ({ ...old, ...without(changes, newer) }));
    } else if (asking.current === 0 && settingsIn(pending.current).length === 0) {
      setNote('saved');
    }
  }

  function choose(changes: Changes, after: number) {
    const next = { ...shown, ...changes };
    for (const setting of settingsIn(changes)) choices.current[setting] = (choices.current[setting] ?? 0) + 1;
    setDraft((old) => ({ ...old, ...changes }));
    setUnsaved((old) => without(old, settingsIn(changes)));
    pending.current = { ...pending.current, ...changes };
    clearTimeout(timer.current);
    const times = 'quietStart' in changes || 'quietEnd' in changes;
    setNote(times && next.quietStart === next.quietEnd ? 'same' : null);
    timer.current = setTimeout(() => void latest.current(), after);
  }

  function toggle() {
    if (off) return onExplain(NEEDS_NET);
    // Times that cannot be saved are dropped when the switch moves.
    if (start === end && ('quietStart' in draft || 'quietEnd' in draft)) {
      delete pending.current.quietStart;
      delete pending.current.quietEnd;
      setDraft((old) => without(old, ['quietStart', 'quietEnd']));
    }
    choose({ quietEnabled: !enabled }, 0);
  }

  const latest = useRef(send);
  latest.current = send;
  // A choice made just before leaving the page is sent all the same.
  useEffect(() => () => void latest.current(), []);

  useEffect(() => {
    if (note !== 'saved') return;
    const timeout = setTimeout(() => setNote(null), SAVED_MS);
    return () => clearTimeout(timeout);
  }, [note]);

  // "It is quiet now" comes and goes with the clock.
  useEffect(() => {
    const interval = setInterval(() => setMinute((minute) => minute + 1), 15_000);
    return () => clearInterval(interval);
  }, []);

  const failed = settingsIn(unsaved).length > 0;
  // Not while something that was chosen is still not saved.
  const saved = note === 'saved' && !failed;

  const select = (label: string, name: string, key: 'quietStart' | 'quietEnd') => (
    <label>
      {label}
      <span className="news-select">
        <select
          aria-label={name}
          value={shown[key]}
          disabled={off}
          onChange={(event) => choose({ [key]: event.target.value }, SAVE_AFTER_MS)}
        >
          {timeChoices(shown[key]).map((time) => (
            <option key={time} value={time}>
              {clockLabel(time)}
            </option>
          ))}
        </select>
      </span>
    </label>
  );

  return (
    <NewsPart
      id="news-quiet"
      icon={<MoonIcon />}
      title="ساعت سکوت"
      toggle={{
        checked: enabled,
        'aria-describedby': 'news-quiet-note',
        'aria-disabled': off || undefined,
        onChange: toggle,
      }}
    >
        <p id="news-quiet-note">{enabled ? quietNote(end) : 'خبرها در هر ساعتی می‌آیند.'}</p>
        {enabled && (
          <>
            <div className="news-ruler" aria-hidden="true">
              <div className="news-ruler-line">
                {rulerPieces(start, end).map((piece) => (
                  <i key={piece.from} style={{ insetInlineStart: `${piece.from}%`, width: `${piece.size}%` }} />
                ))}
              </div>
              <div className="news-marks">
                <span>ظهر</span>
                <span>نیمه‌شب</span>
                <span>ظهر</span>
              </div>
            </div>
            <div className="news-times">
              {select('از', 'شروع ساعت سکوت', 'quietStart')}
              {select('تا', 'پایان ساعت سکوت', 'quietEnd')}
            </div>
            {isQuiet(now(), timeZone, start, end) && (
              <p className="news-now">الان ساعت سکوت است. خبرها ساعت {clockLabel(end)} می‌رسند.</p>
            )}
          </>
        )}
        <p className={saved ? 'news-saved' : 'visually-hidden'} role="status">
          {saved && 'ذخیره شد'}
        </p>
        {note === 'same' && (
          <p className="news-error" role="alert">
            ساعت شروع و پایان یکی است. یکی را عوض کنید.
          </p>
        )}
        {failed && (
          <div className="news-unsaved">
            <p className="news-error" role="alert">
              {'quietEnabled' in unsaved ? 'ذخیره نشد. تنظیم قبلی سر جایش ماند.' : 'ذخیره نشد. ساعت قبلی سر جایش ماند.'}
            </p>
            <Button
              variant="quiet"
              offline={off ? () => onExplain(NEEDS_NET) : undefined}
              onClick={() => choose(unsaved, 0)}
            >
              تلاش دوباره
            </Button>
          </div>
        )}
    </NewsPart>
  );
}

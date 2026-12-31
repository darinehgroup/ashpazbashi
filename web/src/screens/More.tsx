import { type ReactNode, useEffect, useRef, useState } from 'react';
import type { Member, SessionInfo } from '../../../core/api.ts';
import { call } from '../api.ts';
import { Avatar } from '../components/brand.tsx';
import { ConfirmDialog } from '../components/ConfirmDialog.tsx';
import {
  BellIcon,
  ChevronForwardIcon,
  DeviceIcon,
  DevicesIcon,
  HistoryIcon,
  HomeIcon,
  InstallIcon,
  KeyIcon,
  LogoutAllIcon,
  LogoutIcon,
  MoonIcon,
  PeopleIcon,
  SparkIcon,
  SunIcon,
  WarningIcon,
} from '../components/icons.tsx';
import { fa } from '../format.ts';
import { useCut } from '../hooks.ts';
import type { RowStatus } from '../news.ts';
import { isApp } from '../native.ts';
import { dropSubscription, forgetDevice } from '../push.ts';
import {
  ACCOUNT_PATH,
  DEVICE_PATH,
  HISTORY_PATH,
  INSTALL_PATH,
  KEYS_PATH,
  MEMBERS_PATH,
  NOTIFICATIONS_PATH,
  type Route,
  SUBSCRIPTION_PATH,
} from '../route.ts';
import { setTheme, type Theme, useTheme } from '../theme.ts';
import type { Farewell } from './SignedOut.tsx';

const ROLES = { admin: 'مدیر', member: 'عضو' };

const PAGES = [
  { page: 'account', href: ACCOUNT_PATH, icon: <HomeIcon />, mood: 'polo', label: 'حساب من و خانه‌ها' },
  { page: 'subscription', href: SUBSCRIPTION_PATH, icon: <SparkIcon />, mood: 'feast', label: 'پلن و اشتراک' },
  { page: 'members', href: MEMBERS_PATH, icon: <PeopleIcon />, mood: 'khoresh', label: 'اعضا و دعوت' },
  { page: 'device', href: DEVICE_PATH, icon: <DevicesIcon />, mood: 'salad', label: 'وصل کردن دستگاه دیگر' },
  { page: 'history', href: HISTORY_PATH, icon: <HistoryIcon />, mood: 'polo', label: 'تاریخچه' },
  { page: 'keys', href: KEYS_PATH, icon: <KeyIcon />, mood: 'feast', label: 'دسترسی از بیرون (MCP)' },
  // Who has the app from the store has nothing to install.
  ...(isApp ? [] : [{ page: 'install', href: INSTALL_PATH, icon: <InstallIcon />, mood: 'salad', label: 'راهنمای نصب' } as const]),
] as const;

const OTHERS_SHOWN = 4;

const THEMES: { theme: Theme; label: string; icon: ReactNode }[] = [
  { theme: 'auto', label: 'مثل دستگاه', icon: <DeviceIcon /> },
  { theme: 'light', label: 'روشن', icon: <SunIcon /> },
  { theme: 'dark', label: 'تیره', icon: <MoonIcon /> },
];

type Scope = 'device' | 'all';

const EXITS = {
  device: {
    path: '/api/logout',
    title: 'خروج از حساب',
    text: 'از آشپزباشی در این دستگاه خارج می‌شوید؟',
    confirm: 'خارج می‌شوم',
    failed: 'خروج انجام نشد. اتصال اینترنت را بررسی کنید.',
  },
  all: {
    path: '/api/logout-all',
    title: 'خروج از همه‌ی دستگاه‌ها',
    text: 'از آشپزباشی در این دستگاه و همه‌ی دستگاه‌های دیگرتان خارج می‌شوید؟',
    confirm: 'از همه خارج می‌شوم',
    failed: 'خروج از همه‌ی دستگاه‌ها تأیید نشد. اتصال اینترنت را بررسی کنید.',
  },
};

type Props = {
  info: SessionInfo;
  members: Member[];
  /** The page that was open before; coming back from one of these, the focus goes to its row. */
  from: Route['name'];
  /** How many changes have no answer from the server yet. */
  unsent: number;
  /** The second line of the row of the news. */
  news: RowStatus | null;
  /** Before the request, and again if it fails: nothing else is asked while the session is ending. */
  onLeaving(leaving: boolean): void;
  onLoggedOut(farewell: Farewell): void;
};

export function More({ info, members, from, unsent, news, onLeaving, onLoggedOut }: Props) {
  const offline = useCut() !== null;
  const [asking, setAsking] = useState<Scope | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const opener = useRef<HTMLElement | null>(null);
  const sending = useRef(false);
  const rows = useRef<HTMLUListElement>(null);

  useEffect(() => {
    rows.current?.querySelector<HTMLElement>(`[data-row="${from}"]`)?.focus();
  }, []);

  function ask(scope: Scope, button: HTMLElement) {
    opener.current = button;
    setAsking(scope);
  }

  async function logOut(scope: Scope) {
    if (sending.current) return;
    sending.current = true;
    setBusy(true);
    onLeaving(true);
    // While still signed in: a device that has left must not go on getting the news.
    if (scope === 'device') await forgetDevice();
    const result = await call(EXITS[scope].path, {});
    sending.current = false;
    setBusy(false);
    if (result.ok) {
      void dropSubscription();
      return onLoggedOut(scope);
    }
    onLeaving(false);
    // A 401 has already taken the app to the signed-out screen.
    const { status, message } = result.failure;
    setError(status === 0 ? EXITS[scope].failed : message);
  }

  function close() {
    setAsking(null);
    setError('');
  }

  const exit = asking && EXITS[asking];
  const waiting = unsent > 0 && (
    <strong className="unsent">{unsent.toLocaleString('fa-IR')} کار هنوز فرستاده نشده است و با خروج پاک می‌شود. </strong>
  );

  return (
    <div className="page more">
      <section className="home-card" aria-label="اطلاعات خانه و عضویت">
        <Avatar id={info.member.id} name={info.member.name} className="avatar-large" />
        <div>
          <p className="home-name">
            <bdi>{info.home.name}</bdi>
          </p>
          <p className="home-member">
            <bdi>{info.member.name}</bdi>
            <span className="role">{ROLES[info.member.role]}</span>
          </p>
        </div>
        {members.length > 1 && (
          <p className="home-others">
            {members
              .filter(({ id }) => id !== info.member.id)
              .slice(0, OTHERS_SHOWN)
              .map(({ id, name }) => (
                <Avatar key={id} id={id} name={name} />
              ))}
            <span className="visually-hidden">{fa(members.length)} عضو</span>
          </p>
        )}
      </section>

      <ul className="rows" ref={rows}>
        <li>
          <a
            className="row row-news"
            href={NOTIFICATIONS_PATH}
            data-row="notifications"
            aria-label={news ? `خبرهای آشپزخانه، ${news.text}` : 'خبرهای آشپزخانه'}
          >
            <span className="tile-icon" data-mood="fast">
              <BellIcon />
            </span>
            <span className="row-lines">
              <span>خبرهای آشپزخانه</span>
              {news && (
                <span className={news.warning ? 'row-sub row-warning' : 'row-sub'}>
                  {news.warning && <WarningIcon />}
                  {news.text}
                </span>
              )}
            </span>
            <span className="row-end">
              <ChevronForwardIcon />
            </span>
          </a>
        </li>
        {PAGES.map((row) => (
          <li key={row.page}>
            <a className="row" href={row.href} data-row={row.page}>
              <span className="tile-icon" data-mood={row.mood}>
                {row.icon}
              </span>
              <span>{row.label}</span>
              <span className="row-end">
                <ChevronForwardIcon />
              </span>
            </a>
          </li>
        ))}
      </ul>
      <Appearance />

      <ul className="rows">
        <li>
          <button
            type="button"
            className="row row-danger"
            aria-label="خروج از آشپزباشی در این دستگاه"
            aria-haspopup="dialog"
            onClick={(event) => ask('device', event.currentTarget)}
          >
            <LogoutIcon />
            <span>خروج</span>
          </button>
        </li>
        <li>
          <button
            type="button"
            className="row row-danger"
            aria-haspopup="dialog"
            onClick={(event) => ask('all', event.currentTarget)}
          >
            <LogoutAllIcon />
            <span>خروج از همه‌ی دستگاه‌ها</span>
          </button>
        </li>
      </ul>

      {asking && exit && (
        <ConfirmDialog
          title={exit.title}
          text={exit.text}
          detail={
            asking === 'all' ? (
              <>
                {waiting}
                عضویت شما در خانه می‌ماند. برای ورود دوباره شماره و رمزتان لازم است؛ اگر هنوز نگذاشته‌اید، اول از «حساب من» بگذارید.
              </>
            ) : (
              waiting
            )
          }
          safeLabel={unsent > 0 ? 'ماندن و ارسال کارها' : 'می‌مانم'}
          confirmLabel={error ? 'تلاش دوباره' : exit.confirm}
          busyLabel="در حال خروج…"
          busy={busy}
          error={error}
          offline={offline}
          opener={opener}
          onSafe={close}
          onConfirm={() => logOut(asking)}
        />
      )}
    </div>
  );
}

function Appearance() {
  const theme = useTheme();
  return (
    <fieldset className="appearance">
      <legend>پوسته‌ی ظاهری</legend>
      <div className="zones">
        {THEMES.map((each) => (
          <label key={each.theme} className="zone">
            <input type="radio" name="theme" checked={theme === each.theme} onChange={() => setTheme(each.theme)} />
            {each.icon}
            {each.label}
          </label>
        ))}
      </div>
    </fieldset>
  );
}

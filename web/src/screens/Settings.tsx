import { type ReactNode, useEffect, useRef } from 'react';
import { useAccount } from '../ai/account.ts';
import { BellIcon, ChevronForwardIcon, DeviceIcon, HistoryIcon, MoonIcon, SaveIcon, SparkIcon, SunIcon } from '../components/icons.tsx';
import { clockLabel } from '../format.ts';
import type { Kitchen } from '../kitchen/kitchen.ts';
import { isApp, VERSION } from '../native.ts';
import { AI_PATH, BACKUP_PATH, HISTORY_PATH, REMINDERS_PATH, type Route } from '../route.ts';
import { setTheme, type Theme, useTheme } from '../theme.ts';

const THEMES: { theme: Theme; label: string; icon: ReactNode }[] = [
  { theme: 'auto', label: 'مثل دستگاه', icon: <DeviceIcon /> },
  { theme: 'light', label: 'روشن', icon: <SunIcon /> },
  { theme: 'dark', label: 'تیره', icon: <MoonIcon /> },
];

type Props = {
  kitchen: Kitchen;
  /** The page that was open before; coming back from one of these, the focus goes to its row. */
  from: Route['name'];
};

export function Settings({ kitchen, from }: Props) {
  const account = useAccount();
  const { reminders, night } = kitchen.getSettings();
  const rows = useRef<HTMLUListElement>(null);

  useEffect(() => {
    rows.current?.querySelector<HTMLElement>(`[data-row="${from}"]`)?.focus();
  }, []);

  const nights = night.from === night.to ? 'بدون ساعت خواب' : `خواب از ${clockLabel(night.from)} تا ${clockLabel(night.to)}`;
  return (
    <div className="page settings">
      <ul className="rows" ref={rows}>
        <Row page="ai" href={AI_PATH} mood="feast" icon={<SparkIcon />} label="هوش مصنوعی">
          {account ? (
            <>
              وصل است · <bdi dir="ltr">{account.model}</bdi>
            </>
          ) : (
            'وصل نیست؛ بقیه‌ی برنامه بدون آن کار می‌کند'
          )}
        </Row>
        <Row
          page="reminders"
          href={REMINDERS_PATH}
          mood="fast"
          icon={isApp ? <BellIcon /> : <MoonIcon />}
          label={isApp ? 'یادآوری و ساعت خواب' : 'ساعت خواب'}
        >
          {isApp && (reminders ? 'یادآوری روشن · ' : 'یادآوری خاموش · ')}
          {nights}
        </Row>
        <Row page="backup" href={BACKUP_PATH} mood="salad" icon={<SaveIcon />} label="پشتیبان">
          نگه داشتن اطلاعات در یک فایل
        </Row>
        <Row page="history" href={HISTORY_PATH} mood="polo" icon={<HistoryIcon />} label="تاریخچه">
          خریدها و تغییرهای آشپزخانه
        </Row>
      </ul>

      <Appearance />

      <p className="hint">
        همه‌ی اطلاعات فقط روی همین دستگاه است. نسخه‌ی <bdi dir="ltr">{VERSION}</bdi>
      </p>
    </div>
  );
}

type RowProps = { page: string; href: string; mood: string; icon: ReactNode; label: string; children: ReactNode };

function Row({ page, href, mood, icon, label, children }: RowProps) {
  return (
    <li>
      <a className="row" href={href} data-row={page}>
        <span className="tile-icon" data-mood={mood}>
          {icon}
        </span>
        <span className="row-lines">
          <span>{label}</span>
          <span className="row-sub">
            <span>{children}</span>
          </span>
        </span>
        <span className="row-end">
          <ChevronForwardIcon />
        </span>
      </a>
    </li>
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

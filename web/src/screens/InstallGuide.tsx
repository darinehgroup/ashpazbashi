import type { ReactNode } from 'react';
import { NEEDS_NET } from '../actions.tsx';
import { Button } from '../components/Button.tsx';
import {
  AddToScreenIcon,
  ChromeIcon,
  MenuDotsIcon,
  SafariIcon,
  ShareIcon,
  TickIcon,
} from '../components/icons.tsx';
import { useCut } from '../hooks.ts';
import { install, type InstallState, isApple, isInstalled, useInstall } from '../install.ts';

type Step = { text: ReactNode; icon: ReactNode };

/** The name of a button as an English phone shows it. */
const English = ({ children }: { children: string }) => (
  <bdi lang="en" dir="ltr">
    {children}
  </bdi>
);

const ANDROID: Step[] = [
  { text: 'این صفحه را در Chrome باز کنید.', icon: <ChromeIcon /> },
  { text: 'منوی سه‌نقطه‌ی بالای صفحه را بزنید.', icon: <MenuDotsIcon /> },
  {
    text: (
      <>
        «افزودن به صفحه‌ی اصلی» را بزنید. در گوشی انگلیسی: <English>Add to Home screen</English>
      </>
    ),
    icon: <AddToScreenIcon />,
  },
  { text: 'نصب را تأیید کنید.', icon: <TickIcon /> },
];

const IPHONE: Step[] = [
  { text: 'این صفحه را در Safari باز کنید.', icon: <SafariIcon /> },
  { text: 'دکمه‌ی اشتراک‌گذاری را بزنید. اگر آن را نمی‌بینید، اول دکمه‌ی سه‌نقطه را بزنید.', icon: <ShareIcon /> },
  {
    text: (
      <>
        فهرست را بالا بکشید و «<English>Add to Home Screen</English>» را بزنید.
      </>
    ),
    icon: <AddToScreenIcon />,
  },
  {
    text: (
      <>
        «<English>Add</English>» را بزنید.
      </>
    ),
    icon: <TickIcon />,
  },
];

export function InstallGuide({ wide, onExplain }: { wide: boolean; onExplain(text: string): void }) {
  const installed = isInstalled();
  const state = useInstall();
  const off = useCut() !== null;

  const android = (
    <section key="android" aria-labelledby="install-android">
      <h2 id="install-android">اندروید (Chrome)</h2>
      {!installed && <Offer state={state} offline={off ? () => onExplain(NEEDS_NET) : undefined} />}
      <Steps steps={ANDROID} />
    </section>
  );
  const iphone = (
    <section key="iphone" aria-labelledby="install-iphone">
      <h2 id="install-iphone">آیفون (Safari)</h2>
      <Steps steps={IPHONE} />
      <p className="install-note">
        اگر برنامه‌ی نصب‌شده ورود خواست، در Safari از «خانه‌ی ما»، «وصل کردن دستگاه دیگر» کد بگیرید.
      </p>
    </section>
  );

  return (
    <div className="install">
      {installed && (
        <p className="install-done">
          <TickIcon />
          <span>آشپزباشی روی این دستگاه نصب است</span>
        </p>
      )}
      <p>آشپزباشی را مثل یک برنامه روی صفحه‌ی اصلی گوشی بگذارید.</p>
      {wide && <p className="install-hint">نصب از روی گوشی انجام می‌شود. این صفحه را در گوشی باز کنید.</p>}
      {installed && <p className="install-others">نصب روی گوشی‌های دیگر</p>}
      {/* The part for this phone comes first. */}
      <div className="install-sheet">{isApple() ? [iphone, android] : [android, iphone]}</div>
    </div>
  );
}

/** The button of the browser's own installation, where it offers one. */
function Offer({ state, offline }: { state: InstallState; offline: (() => void) | undefined }) {
  if (state === 'none') return null;
  return (
    <div className="install-offer">
      <p role="status">{state === 'installed' && 'آشپزباشی نصب شد. از صفحه‌ی اصلی گوشی بازش کنید.'}</p>
      {state !== 'installed' && (
        <>
          <Button
            variant="primary"
            className="button-wide"
            busy={state === 'installing'}
            offline={offline}
            onClick={() => void install()}
          >
            {state === 'installing' ? 'در حال نصب…' : 'نصب آشپزباشی'}
          </Button>
          <p>یا خودتان این گام‌ها را بروید:</p>
        </>
      )}
    </div>
  );
}

function Steps({ steps }: { steps: Step[] }) {
  return (
    <ol>
      {steps.map((step, index) => (
        <li key={index}>
          <span className="step-number" aria-hidden="true">
            {(index + 1).toLocaleString('fa-IR')}
          </span>
          <span>{step.text}</span>
          {step.icon}
        </li>
      ))}
    </ol>
  );
}

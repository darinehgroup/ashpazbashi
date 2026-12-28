import { useRef, useState } from 'react';
import type { SessionInfo } from '../../../core/api.ts';
import { call } from '../api.ts';
import { ConfirmDialog } from '../components/ConfirmDialog.tsx';
import { HouseIcon, LogoutIcon } from '../components/icons.tsx';

const ROLES = { admin: 'مدیر', member: 'عضو' };

export function More({ info, onLoggedOut }: { info: SessionInfo; onLoggedOut(): void }) {
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const opener = useRef<HTMLButtonElement>(null);
  const sending = useRef(false);

  async function logOut() {
    if (sending.current) return;
    sending.current = true;
    setBusy(true);
    const result = await call('/api/logout', {});
    sending.current = false;
    setBusy(false);
    if (result.ok) return onLoggedOut();
    // A 401 has already taken the app to the signed-out screen.
    const { status, message } = result.failure;
    setError(status === 0 ? 'خروج انجام نشد. اتصال اینترنت را بررسی کنید.' : message);
  }

  function close() {
    setAsking(false);
    setError('');
  }

  return (
    <div className="more">
      <div className="card" role="group" aria-label="اطلاعات خانه و عضویت">
        <p className="card-home">
          <HouseIcon />
          <bdi>{info.home.name}</bdi>
        </p>
        <p className="card-member">
          <bdi>{info.member.name}</bdi>
          <span className="role">{ROLES[info.member.role]}</span>
        </p>
      </div>

      <ul className="rows">
        <li>
          <button
            type="button"
            className="row row-danger"
            ref={opener}
            aria-label="خروج از سبد خانه در این دستگاه"
            aria-haspopup="dialog"
            onClick={() => setAsking(true)}
          >
            <LogoutIcon />
            <span>خروج</span>
          </button>
        </li>
      </ul>

      {asking && (
        <ConfirmDialog
          title="خروج از حساب"
          text="از سبد خانه در این دستگاه خارج می‌شوید؟"
          safeLabel="می‌مانم"
          confirmLabel={error ? 'تلاش دوباره' : 'خارج می‌شوم'}
          busyLabel="در حال خروج…"
          busy={busy}
          error={error}
          opener={opener}
          onSafe={close}
          onConfirm={logOut}
        />
      )}
    </div>
  );
}

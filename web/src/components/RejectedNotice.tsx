// What the server would not take from the queue. It stays until the member closes it.
import type { Rejected } from '../local.ts';
import { Button } from './Button.tsx';
import { WarningIcon } from './icons.tsx';

const failed = ({ type, name }: Pick<Rejected, 'type' | 'name'>) => (
  <>
    {type === 'add' ? 'افزودن' : 'خرید'} «<bdi dir="auto">{name}</bdi>»
  </>
);

function reason({ type, error }: Rejected): string {
  if (type === 'add') {
    return error === 'invalid_name'
      ? 'نام قلم خیلی بلند است. کوتاه‌ترش را اضافه کنید.'
      : 'این قلم را سرور نپذیرفت. دوباره اضافه‌اش کنید.';
  }
  return error === 'item_not_found'
    ? 'این قلم دیگر در خانه ثبت نیست.'
    : 'این کار را سرور نپذیرفت. دوباره «خریدم» را بزنید.';
}

const title = (count: number) => `${count.toLocaleString('fa-IR')} کار فرستاده نشد`;

export function RejectedNotice({ rejected, onClose }: { rejected: Rejected[]; onClose(): void }) {
  const [first] = rejected;
  if (!first) return null;
  return (
    <div className="notice notice-problem rejected">
      <WarningIcon />
      <div className="notice-text" role="alert">
        {rejected.length === 1 ? (
          <>
            <p className="rejected-title">{failed(first)} فرستاده نشد</p>
            <p>{reason(first)}</p>
          </>
        ) : (
          <>
            <p className="rejected-title">{title(rejected.length)}</p>
            <ul>
              {rejected.map((entry) => (
                <li key={entry.opId}>
                  {failed(entry)}: {reason(entry)}
                </li>
              ))}
            </ul>
          </>
        )}
      </div>
      <Button variant="quiet" onClick={onClose}>
        بستن
      </Button>
    </div>
  );
}

/** For the signed-out screen: what was still waiting when the access ended. */
export function LostNotice({ lost, onClose }: { lost: { type: Rejected['type']; name: string }[]; onClose(): void }) {
  return (
    <div className="notice notice-problem rejected">
      <WarningIcon />
      <div className="notice-text" role="alert">
        <p className="rejected-title">{title(lost.length)}</p>
        <p>این دستگاه دیگر عضو خانه نیست.</p>
        <ul>
          {lost.map((entry, index) => (
            <li key={index}>{failed(entry)}</li>
          ))}
        </ul>
      </div>
      <Button variant="quiet" onClick={onClose}>
        بستن
      </Button>
    </div>
  );
}

import { fa } from '../format.ts';
import { TickIcon, WarningIcon } from './icons.tsx';

/** «همه را داری» or «۲ چیز کم است»: never told by the color alone. */
export function MissingBadge({ missing }: { missing: number }) {
  if (!missing) {
    return (
      <span className="badge badge-have">
        <TickIcon />
        همه را داری
      </span>
    );
  }
  return (
    <span className={missing === 1 ? 'badge badge-low' : 'badge badge-missing'}>
      <WarningIcon />
      {fa(missing)} چیز کم است
    </span>
  );
}

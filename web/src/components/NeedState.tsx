import type { NeedStatus } from '../../../core/plan.ts';
import { BasketIcon, CheckIcon, SearchIcon } from './icons.tsx';

/** Whether an ingredient is at home, told by icon, color and text together. */
export function NeedState({ status, listed }: { status: NeedStatus; listed: boolean }) {
  if (status === 'have') {
    return (
      <span className="badge badge-have">
        <CheckIcon />
        داریم
      </span>
    );
  }
  if (listed) {
    return (
      <span className="badge badge-saffron">
        <BasketIcon />
        در فهرست خرید
      </span>
    );
  }
  return status === 'buy' ? (
    <span className="badge badge-missing">
      <BasketIcon />
      نداریم
    </span>
  ) : (
    <span className="badge badge-low">
      <SearchIcon />
      نگاه کنید
    </span>
  );
}

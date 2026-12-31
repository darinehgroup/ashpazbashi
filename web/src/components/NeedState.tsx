import type { NeedStatus } from '../../../core/plan.ts';
import { BasketIcon, CheckIcon, SearchIcon } from './icons.tsx';

/** Whether an ingredient is at home, told by icon, color and text together. */
export function NeedState({ status, listed }: { status: NeedStatus; listed: boolean }) {
  if (status === 'have') {
    return (
      <span className="fact fact-good">
        <CheckIcon />
        داریم
      </span>
    );
  }
  if (listed) {
    return (
      <span className="fact fact-pen">
        <BasketIcon />
        در فهرست خرید
      </span>
    );
  }
  return status === 'buy' ? (
    <span className="fact fact-out">
      <BasketIcon />
      نداریم
    </span>
  ) : (
    <span className="fact">
      <SearchIcon />
      نگاه کنید
    </span>
  );
}

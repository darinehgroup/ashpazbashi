import type { Stock } from '../../../core/stock.ts';
import { STOCK_LABELS } from '../sentences.ts';

/** The shape that tells the state apart without its color: empty, half or full. */
export function StockIcon({ status }: { status: Stock }) {
  return (
    <svg className="stock-icon" viewBox="0 0 18 18" aria-hidden="true" focusable="false">
      <circle cx="9" cy="9" r="7" fill={status === 'have' ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth="2" />
      {/* The lower half is filled. */}
      {status === 'low' && <path d="M2 9a7 7 0 0 0 14 0Z" fill="currentColor" />}
    </svg>
  );
}

/** The state of an item, told by color, shape and text together. */
export function StatusBadge({ status }: { status: Stock }) {
  return (
    <span className={`status status-${status}`}>
      <StockIcon status={status} />
      {STOCK_LABELS[status]}
    </span>
  );
}

import type { Stock } from '../../../core/stock.ts';
import { STOCK_LABELS } from '../sentences.ts';
import { CrossIcon, TickIcon, WarningIcon } from './icons.tsx';

/** The shape that tells the state apart without its color: a tick, a warning, a cross. */
export function StockIcon({ status }: { status: Stock }) {
  if (status === 'have') return <TickIcon />;
  return status === 'low' ? <WarningIcon /> : <CrossIcon />;
}

const TONES = { have: 'badge-have', low: 'badge-low', out: 'badge-missing' };

/** The state of an item, told by color, shape and text together. */
export function StatusBadge({ status }: { status: Stock }) {
  return (
    <span className={`status badge ${TONES[status]}`}>
      <StockIcon status={status} />
      {STOCK_LABELS[status]}
    </span>
  );
}

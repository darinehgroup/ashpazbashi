export type ItemStatus = 'out' | 'low' | 'have';

const LABELS: Record<ItemStatus, string> = { out: 'تمام شده', low: 'رو به اتمام', have: 'داریم' };

/** The state of an item, told by color, shape and text together. */
export function StatusBadge({ status }: { status: ItemStatus }) {
  return (
    <span className={`status status-${status}`}>
      <svg viewBox="0 0 18 18" aria-hidden="true" focusable="false">
        <circle cx="9" cy="9" r="7" fill={status === 'have' ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth="2" />
        {/* The lower half is filled. */}
        {status === 'low' && <path d="M2 9a7 7 0 0 0 14 0Z" fill="currentColor" />}
      </svg>
      {LABELS[status]}
    </span>
  );
}

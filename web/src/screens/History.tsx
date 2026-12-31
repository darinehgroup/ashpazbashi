import { useEffect, useRef, useState } from 'react';
import type { HistoryEvent } from '../../../core/shapes.ts';
import { Bashi } from '../components/brand.tsx';
import { Button } from '../components/Button.tsx';
import { WarningIcon } from '../components/icons.tsx';
import { StockIcon } from '../components/StatusBadge.tsx';
import { dayLabel, fa, timeLabel } from '../format.ts';
import type { Kitchen } from '../kitchen/kitchen.ts';
import { sentence } from '../sentences.ts';

const FILTERS = [
  { value: 'all', label: 'همه' },
  { value: 'purchases', label: 'خریدها' },
] as const;

type Filter = (typeof FILTERS)[number]['value'];

const STEP = 50;

export function History({ kitchen }: { kitchen: Kitchen }) {
  const [filter, setFilter] = useState<Filter>('all');
  const [shown, setShown] = useState(STEP);
  const [announcement, setAnnouncement] = useState('');
  /** The first event that "show more" added. */
  const [focusId, setFocusId] = useState<number | null>(null);
  const list = useRef<HTMLDivElement>(null);
  const timeZone = kitchen.timezone();
  // One more than is shown tells whether there are others.
  const found = kitchen.getHistory({ limit: shown + 1, onlyPurchases: filter === 'purchases' });
  const events = found.slice(0, shown);

  useEffect(() => {
    if (focusId) list.current?.querySelector<HTMLElement>(`[data-event="${focusId}"]`)?.focus();
  }, [focusId]);

  function choose(next: Filter) {
    setFilter(next);
    setShown(STEP);
    setFocusId(null);
    const { length } = kitchen.getHistory({ limit: STEP, onlyPurchases: next === 'purchases' });
    setAnnouncement(`${fa(length)} رویداد`);
  }

  function showMore() {
    setFocusId(found[shown]!.id);
    setShown(shown + STEP);
  }

  const days: { day: string; events: HistoryEvent[] }[] = [];
  for (const event of events) {
    const day = dayLabel(event.at, timeZone);
    if (days.at(-1)?.day !== day) days.push({ day, events: [] });
    days.at(-1)!.events.push(event);
  }

  return (
    <div className="page history" ref={list}>
      <fieldset className="filter">
        <legend className="visually-hidden">نوع رویداد</legend>
        {FILTERS.map(({ value, label }) => (
          <label key={value}>
            <input type="radio" name="history-filter" checked={filter === value} onChange={() => choose(value)} />
            <span>{label}</span>
          </label>
        ))}
      </fieldset>
      <p className="visually-hidden" role="status">
        {announcement}
      </p>

      {events.length === 0 && (
        <div className="empty-list">
          <Bashi />
          <p className="empty-title">{filter === 'all' ? 'هنوز کاری ثبت نشده است' : 'هنوز خریدی ثبت نشده است'}</p>
        </div>
      )}

      {days.map(({ day, events }) => (
        <section key={day}>
          <h2 className="day">{day}</h2>
          <ul>
            {events.map((event) => (
              <Event key={event.id} event={event} timeZone={timeZone} />
            ))}
          </ul>
        </section>
      ))}

      {found.length > shown && (
        <div className="history-more">
          <Button variant="secondary" onClick={showMore}>
            نمایش بیشتر
          </Button>
        </div>
      )}
    </div>
  );
}

function Event({ event, timeZone }: { event: HistoryEvent; timeZone: string }) {
  return (
    <li className="event" tabIndex={-1} data-event={event.id}>
      <time dateTime={new Date(event.at).toISOString()}>{timeLabel(event.at, timeZone)}</time>
      <div>
        <p className={event.voided ? 'voided' : undefined}>
          {sentence(event).map((part, index) => {
            if (part.kind === 'text') return part.text;
            if (part.kind === 'stock') {
              return (
                <span key={index} className={`event-stock status-${part.stock}`}>
                  <StockIcon status={part.stock} />
                  {part.text}
                </span>
              );
            }
            const name = (
              <bdi key={index} dir="auto">
                {part.text}
              </bdi>
            );
            return part.strong ? <strong key={index}>{name}</strong> : name;
          })}
        </p>
        {event.voided && (
          <p className="voided-by">
            <span className="voided-badge">
              <WarningIcon />
              برگردانده شد
            </span>
          </p>
        )}
      </div>
    </li>
  );
}

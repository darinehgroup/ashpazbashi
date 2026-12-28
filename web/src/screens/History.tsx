import { useEffect, useRef, useState } from 'react';
import type { History as Page, HistoryEvent } from '../../../core/api.ts';
import { call, type Failure } from '../api.ts';
import { Button } from '../components/Button.tsx';
import { WarningIcon } from '../components/icons.tsx';
import { EmptyNote } from '../components/illustrations.tsx';
import { Notice } from '../components/Notice.tsx';
import { LoadFailed, Placeholder } from '../components/rows.tsx';
import { StockIcon } from '../components/StatusBadge.tsx';
import { dayLabel, timeLabel } from '../format.ts';
import { useCut } from '../hooks.ts';
import { sentence } from '../sentences.ts';

const FILTERS = [
  { value: 'all', label: 'همه' },
  { value: 'purchases', label: 'خریدها' },
] as const;

type Filter = (typeof FILTERS)[number]['value'];

type Loaded = { events: HistoryEvent[]; nextBefore: number | null };

/** rev: of the home as last heard of; a newer one brings the newest events. */
export function History({ timeZone, rev }: { timeZone: string; rev: number | undefined }) {
  const [filter, setFilter] = useState<Filter>('all');
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [more, setMore] = useState<'idle' | 'busy' | 'failed'>('idle');
  const [announcement, setAnnouncement] = useState('');
  /** The first event of the page that "show more" added. */
  const [focusId, setFocusId] = useState<number | null>(null);
  // Counts the requests, so that a late answer for another filter is ignored.
  const asked = useRef(0);
  const list = useRef<HTMLDivElement>(null);
  const cutOff = useCut();

  async function load(wanted: Filter, before: number | null) {
    const request = ++asked.current;
    const result = await call<Page>(`/api/history?filter=${wanted}${before ? `&before=${before}` : ''}`);
    if (request !== asked.current) return;
    if (!result.ok) {
      if (before) setMore('failed');
      else setFailure(result.failure);
      return;
    }
    const { events, nextBefore } = result.data;
    setMore('idle');
    setLoaded((old) => ({ events: before && old ? [...old.events, ...events] : events, nextBefore }));
    setFocusId(before ? (events[0]?.id ?? null) : null);
    setAnnouncement(`${events.length.toLocaleString('fa-IR')} رویداد ${before ? 'دیگر ' : ''}دریافت شد`);
  }

  function reload(wanted: Filter) {
    setLoaded(null);
    setFailure(null);
    setMore('idle');
    setAnnouncement('');
    void load(wanted, null);
  }

  useEffect(() => reload(filter), [filter]);

  // Back on a connection, a list that failed is asked again.
  useEffect(() => {
    if (!cutOff && !loaded && failure) reload(filter);
  }, [cutOff]);

  /** Takes over what is new in the first page, and keeps the older pages that were asked for. */
  async function refresh() {
    const request = asked.current;
    const result = await call<Page>(`/api/history?filter=${filter}`);
    if (request !== asked.current || !result.ok) return;
    const { events, nextBefore } = result.data;
    setLoaded((old) => {
      const oldest = events.at(-1)?.id;
      if (!old || oldest === undefined) return old;
      const older = old.events.filter((event) => event.id < oldest);
      return { events: [...events, ...older], nextBefore: older.length ? old.nextBefore : nextBefore };
    });
  }

  const seen = useRef(rev);
  useEffect(() => {
    if (rev === seen.current) return;
    seen.current = rev;
    if (loaded) void refresh();
  }, [rev]);

  useEffect(() => {
    if (focusId) list.current?.querySelector<HTMLElement>(`[data-event="${focusId}"]`)?.focus();
  }, [focusId]);

  function showMore() {
    if (!loaded?.nextBefore) return;
    setMore('busy');
    void load(filter, loaded.nextBefore);
  }

  const days: { day: string; events: HistoryEvent[] }[] = [];
  for (const event of loaded?.events ?? []) {
    const day = dayLabel(event.at, timeZone);
    if (days.at(-1)?.day !== day) days.push({ day, events: [] });
    days.at(-1)!.events.push(event);
  }

  return (
    <div className="paper history" ref={list}>
      <fieldset className="filter">
        <legend className="visually-hidden">نوع رویداد</legend>
        {FILTERS.map(({ value, label }) => (
          <label key={value}>
            <input type="radio" name="history-filter" checked={filter === value} onChange={() => setFilter(value)} />
            <span>{label}</span>
          </label>
        ))}
      </fieldset>
      <p className="visually-hidden" role="status">
        {announcement}
      </p>

      {!loaded && failure && failure.status === 0 && cutOff === 'device' && (
        <p className="history-offline">برای دریافت تاریخچه به اینترنت وصل شوید.</p>
      )}
      {!loaded && failure && <LoadFailed title="تاریخچه بار نشد" failure={failure} onRetry={() => reload(filter)} />}
      {!loaded && !failure && <Placeholder text="در حال دریافت تاریخچه…" shape="history" />}

      {loaded && loaded.events.length === 0 && (
        <div className="empty-list">
          <EmptyNote />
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

      {loaded?.nextBefore && (
        <div className="history-more">
          {more === 'failed' && <Notice tone="problem">ادامه‌ی تاریخچه بار نشد.</Notice>}
          <Button variant="secondary" busy={more === 'busy'} onClick={showMore}>
            {more === 'busy' ? 'در حال دریافت…' : more === 'failed' ? 'تلاش دوباره' : 'نمایش بیشتر'}
          </Button>
        </div>
      )}
    </div>
  );
}

function Event({ event, timeZone }: { event: HistoryEvent; timeZone: string }) {
  const voided = event.type === 'item_bought' && event.detail.voided;
  return (
    <li className="event" tabIndex={-1} data-event={event.id}>
      <time dateTime={new Date(event.at).toISOString()}>{timeLabel(event.at, timeZone)}</time>
      <div>
        <p className={voided ? 'voided' : undefined}>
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
        {voided && (
          <p className="voided-by">
            <span className="voided-badge">
              <WarningIcon />
              باطل شد
            </span>
            {event.detail.voidedByName && (
              <span>
                <span aria-hidden="true">· </span>
                <span className="visually-hidden">توسط </span>
                <bdi dir="auto">{event.detail.voidedByName}</bdi>
              </span>
            )}
          </p>
        )}
      </div>
    </li>
  );
}

// One item of the home: what there is of it, where, and until when.
import { useRef, useState } from 'react';
import type { Item, LotChange, PantryEntry, PantryResult } from '../../../core/api.ts';
import type { Unit } from '../../../core/amounts.ts';
import { foodOf, type Place } from '../../../core/foods.ts';
import { freshness, guessExpiry, type Lot, LOTS_MAX, usualPlace } from '../../../core/pantry.ts';
import { type Actions, NEEDS_NET } from '../actions.tsx';
import { call, type Failure } from '../api.ts';
import { Button } from '../components/Button.tsx';
import { AmountField, DateField, PlaceIcon, PlaceSelect, readNumber, writeNumber } from '../components/fields.tsx';
import { FoodMark } from '../components/FoodMark.tsx';
import { BasketIcon, PlusIcon, WarningIcon } from '../components/icons.tsx';
import { Notice } from '../components/Notice.tsx';
import { LoadFailed, Placeholder } from '../components/rows.tsx';
import { StatusBadge } from '../components/StatusBadge.tsx';
import { useCut } from '../hooks.ts';
import { lotLabel } from '../lots.ts';
import { uuid } from '../store.ts';

type Props = {
  item: Item | undefined;
  loading: boolean;
  loadError: Failure | null;
  today: string;
  actions: Actions;
  onRetry(): void;
  /** Reads the home again and settles when it is on screen. */
  onChanged(): Promise<void>;
};

export function ItemPage({ item, loading, loadError, today, actions, onRetry, onChanged }: Props) {
  const cutOff = useCut() !== null;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  /** The lot whose fields are open; 0 for a new one. */
  const [open, setOpen] = useState<number | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const request = useRef(uuid());
  const offline = cutOff ? () => actions.explain(NEEDS_NET) : undefined;

  if (!item) {
    return (
      <div className="page">
        {loading && !loadError && <Placeholder text="در حال دریافت…" shape="home" />}
        {loading && loadError && <LoadFailed title="اقلام خانه بار نشدند" failure={loadError} onRetry={onRetry} />}
        {!loading && (
          <div className="empty-list">
            <p className="empty-title">این قلم دیگر در خانه نیست.</p>
          </div>
        )}
      </div>
    );
  }
  const { name } = item;
  const lots = item.lots ?? [];

  async function send<T>(path: string, body: unknown, method: 'PATCH' | 'DELETE' | undefined, done: string) {
    if (busy) return;
    setBusy(true);
    setError('');
    const result = await call<T>(path, body, method);
    // Someone else may have taken the lot away: then the page shows that.
    if (result.ok || result.failure.status === 404) await onChanged();
    setBusy(false);
    if (!result.ok) return setError(result.failure.status === 0 ? 'ثبت نشد. اتصال اینترنت را بررسی کنید.' : result.failure.message);
    request.current = uuid();
    setOpen(null);
    actions.setToast({ text: done });
    heading.current?.focus();
  }

  const save = (id: number, change: LotChange) => send(`/api/lots/${id}`, change, 'PATCH', 'عوض شد.');
  const end = (id: number, finished: boolean) =>
    send(`/api/lots/${id}`, { finished }, 'DELETE', finished && lots.length === 1 ? 'تمام شد و به فهرست خرید رفت.' : 'برداشته شد.');
  function add(entry: Omit<PantryEntry, 'name'>) {
    const body = { requestId: request.current, entries: [{ name, ...entry }] };
    return send<PantryResult>('/api/pantry', body, undefined, 'در خانه ثبت شد.');
  }

  return (
    <div className="page">
      <section className="item-head">
        <FoodMark name={name} />
        <p className="item-facts">
          <StatusBadge status={item.stock} />
          {item.wanted && (
            <span className="on-list">
              <BasketIcon />
              <span>در فهرست خرید</span>
            </span>
          )}
        </p>
      </section>

      <section className="part" aria-labelledby="lots-title">
        <h2 id="lots-title" ref={heading} tabIndex={-1}>
          چه مقدار، کجا و تا کی
        </h2>
        {lots.length === 0 && <p className="hint">جا و مقدارش ثبت نشده است. اگر ثبت کنید، برنامه‌ی پخت دقیق‌تر می‌گوید چه چیزی کم است.</p>}
        <ul className="entries">
          {lots.map((lot) => {
            const state = freshness(lot, today);
            return (
              <li className="entry" key={lot.id}>
                <div className="entry-head">
                  <PlaceIcon place={lot.place} />
                  <div className="entry-text">
                    <p className="entry-title">{lotLabel(lot, today)}</p>
                    {state !== null && state !== 'fresh' && (
                      <p className="tag tag-warning">
                        <WarningIcon />
                        {state === 'soon' ? 'زودتر مصرفش کنید' : lot.guessed ? 'شاید خراب شده باشد؛ نگاهش کنید' : 'تاریخش گذشته است'}
                      </p>
                    )}
                  </div>
                </div>
                <div className="lot-actions">
                  <button type="button" className="text-action" aria-expanded={open === lot.id} onClick={() => setOpen(open === lot.id ? null : lot.id)}>
                    {open === lot.id ? 'بستن' : 'اصلاح'}
                  </button>
                  <button type="button" className={`text-action${cutOff ? ' is-off' : ''}`} onClick={() => (offline ? offline() : void end(lot.id, true))}>
                    تمام شد
                  </button>
                  <button type="button" className={`text-action text-danger${cutOff ? ' is-off' : ''}`} onClick={() => (offline ? offline() : void end(lot.id, false))}>
                    اشتباه بود، بردار
                  </button>
                </div>
                {open === lot.id && <LotForm name={name} lot={lot} today={today} busy={busy} offline={offline} onSave={(change) => save(lot.id, change)} />}
              </li>
            );
          })}
        </ul>
        {error && <Notice tone="problem">{error}</Notice>}
        {open === 0 && <LotForm name={name} lot={null} today={today} busy={busy} offline={offline} onSave={add} />}
        {open !== 0 && lots.length < LOTS_MAX && (
          <Button variant="secondary" onClick={() => setOpen(0)}>
            <PlusIcon />
            <span>{lots.length ? 'جای دیگری هم هست' : 'ثبت جا و مقدار'}</span>
          </Button>
        )}
      </section>
    </div>
  );
}

type FormProps = {
  name: string;
  /** Null for a new one. */
  lot: Lot | null;
  today: string;
  busy: boolean;
  offline: (() => void) | undefined;
  onSave(change: LotChange): void;
};

function LotForm({ name, lot, today, busy, offline, onSave }: FormProps) {
  const [place, setPlace] = useState<Place>(lot?.place ?? usualPlace(name));
  const [text, setText] = useState(writeNumber(lot?.amount ?? null));
  const [unit, setUnit] = useState<Unit>(lot?.unit ?? foodOf(name)?.unit ?? 'piece');
  /** Undefined while it is left to the server, which knows the usual time for each place. */
  const [day, setDay] = useState<string | null | undefined>(lot && !lot.guessed ? lot.expiresOn : undefined);
  const amount = readNumber(text);
  const guess = guessExpiry(name, place, today);
  const shown = day !== undefined ? day : lot && place === lot.place ? lot.expiresOn : guess;

  return (
    <form
      className="entry-fields"
      onSubmit={(event) => {
        event.preventDefault();
        if (busy || offline || Number.isNaN(amount)) return offline?.();
        onSave({ place, amount, unit: amount === null ? null : unit, ...(day === undefined ? {} : { expiresOn: day }) });
      }}
    >
      <PlaceSelect value={place} onChange={setPlace} />
      <AmountField
        text={text}
        unit={unit}
        onChange={(change) => {
          if (change.text !== undefined) setText(change.text);
          if (change.unit) setUnit(change.unit);
        }}
      />
      <DateField label={day === undefined && shown ? 'مصرف تا (حدسی)' : 'مصرف تا'} value={shown} today={today} onChange={setDay} />
      <Button variant="primary" type="submit" busy={busy} offline={offline}>
        {busy ? 'در حال ثبت' : 'ثبت'}
      </Button>
    </form>
  );
}

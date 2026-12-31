// One item of the home: what there is of it, where, and until when.
import { useRef, useState } from 'react';
import type { Item, LotChange } from '../../../core/shapes.ts';
import type { Unit } from '../../../core/amounts.ts';
import { foodOf, type Place } from '../../../core/foods.ts';
import { freshness, guessExpiry, type Lot, LOTS_MAX, usualPlace } from '../../../core/pantry.ts';
import type { Actions } from '../actions.tsx';
import { Button } from '../components/Button.tsx';
import { AmountField, DateField, PlaceIcon, PlaceSelect, readNumber, writeNumber } from '../components/fields.tsx';
import { FoodMark } from '../components/FoodMark.tsx';
import { BasketIcon, PlusIcon, WarningIcon } from '../components/icons.tsx';
import { StatusBadge } from '../components/StatusBadge.tsx';
import type { Kitchen } from '../kitchen/kitchen.ts';
import { lotLabel } from '../lots.ts';

type Props = {
  item: Item | undefined;
  kitchen: Kitchen;
  actions: Actions;
};

export function ItemPage({ item, kitchen, actions }: Props) {
  /** The lot whose fields are open; 0 for a new one. */
  const [open, setOpen] = useState<number | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const today = kitchen.today();

  if (!item) {
    return (
      <div className="page">
        <div className="empty-list">
          <p className="empty-title">این قلم دیگر در خانه نیست.</p>
        </div>
      </div>
    );
  }
  const { name, lots } = item;

  function change(work: () => unknown, done: string) {
    if (actions.attempt(() => (work(), true))) {
      setOpen(null);
      actions.setToast({ text: done });
    }
    heading.current?.focus();
  }

  const save = (id: number, part: LotChange) => change(() => kitchen.changeLot(id, part), 'عوض شد.');
  const end = (id: number, finished: boolean) =>
    change(() => kitchen.endLot(id, finished), finished && lots.length === 1 ? 'تمام شد و به فهرست خرید رفت.' : 'برداشته شد.');
  const add = (part: LotChange) => change(() => kitchen.putAway([{ name, ...part }]), 'در خانه ثبت شد.');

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
                  <button type="button" className="text-action" onClick={() => end(lot.id, true)}>
                    تمام شد
                  </button>
                  <button type="button" className="text-action text-danger" onClick={() => end(lot.id, false)}>
                    اشتباه بود، بردار
                  </button>
                </div>
                {open === lot.id && <LotForm name={name} lot={lot} today={today} onSave={(change) => save(lot.id, change)} />}
              </li>
            );
          })}
        </ul>
        {open === 0 && <LotForm name={name} lot={null} today={today} onSave={add} />}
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
  onSave(change: LotChange): void;
};

function LotForm({ name, lot, today, onSave }: FormProps) {
  const [place, setPlace] = useState<Place>(lot?.place ?? usualPlace(name));
  const [text, setText] = useState(writeNumber(lot?.amount ?? null));
  const [unit, setUnit] = useState<Unit>(lot?.unit ?? foodOf(name)?.unit ?? 'piece');
  /** Undefined while it is left to the kitchen, which knows the usual time for each place. */
  const [day, setDay] = useState<string | null | undefined>(lot && !lot.guessed ? lot.expiresOn : undefined);
  const amount = readNumber(text);
  const guess = guessExpiry(name, place, today);
  const shown = day !== undefined ? day : lot && place === lot.place ? lot.expiresOn : guess;

  return (
    <form
      className="entry-fields"
      onSubmit={(event) => {
        event.preventDefault();
        if (Number.isNaN(amount)) return;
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
      <Button variant="primary" type="submit">
        ثبت
      </Button>
    </form>
  );
}

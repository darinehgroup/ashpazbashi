// The fields of the pantry and the kitchen: choices, amounts and dates of the Persian calendar.
import { type ReactNode, useId, useState } from 'react';
import { AMOUNT_MAX, UNIT_LABELS, type Unit, UNITS } from '../../../core/amounts.ts';
import { type Place, PLACE_LABELS, PLACES } from '../../../core/foods.ts';
import { latinDigits } from '../../../core/text.ts';
import { fa, fromPersian, MONTHS, type PersianDate, toPersian } from '../format.ts';
import { CounterIcon, FreezerIcon, FridgeIcon, MinusIcon, PlusIcon, ShelfIcon, StoreroomIcon, WarningIcon } from './icons.tsx';

type SelectProps = {
  label: string;
  /** Only for screen readers, where the text around already says it. */
  hidden?: boolean;
  value: string;
  onChange(value: string): void;
  children: ReactNode;
};

export function Select({ label, hidden, value, onChange, children }: SelectProps) {
  return (
    <label className="choice">
      <span className={hidden ? 'visually-hidden' : 'choice-label'}>{label}</span>
      <span className="choice-box">
        <select value={value} onChange={(event) => onChange(event.target.value)}>
          {children}
        </select>
      </span>
    </label>
  );
}

/** The options of a record of labels, in its order. */
export function options<K extends string>(labels: Record<K, string>): ReactNode {
  return (Object.entries(labels) as [K, string][]).map(([value, label]) => (
    <option key={value} value={value}>
      {label}
    </option>
  ));
}

export function PlaceSelect({ value, onChange }: { value: Place; onChange(place: Place): void }) {
  return (
    <Select label="جا" value={value} onChange={(place) => onChange(place as Place)}>
      {PLACES.map((place) => (
        <option key={place} value={place}>
          {PLACE_LABELS[place]}
        </option>
      ))}
    </Select>
  );
}

const PLACE_ICONS: Record<Place, ReactNode> = {
  fridge: <FridgeIcon />,
  freezer: <FreezerIcon />,
  cabinet: <ShelfIcon />,
  storeroom: <StoreroomIcon />,
  counter: <CounterIcon />,
};

export const PlaceIcon = ({ place }: { place: Place }) => PLACE_ICONS[place];

/** A number as people type it, with Persian digits too. Null for an empty box, NaN for anything else. */
export function readNumber(text: string): number | null {
  const clean = latinDigits(text).replace(/[٫/]/g, '.').trim();
  if (!clean) return null;
  const number = Number(clean);
  return /^\d*\.?\d+$/.test(clean) && number > 0 && number <= AMOUNT_MAX ? number : Number.NaN;
}

export const writeNumber = (number: number | null) =>
  number === null ? '' : number.toLocaleString('fa-IR', { useGrouping: false, maximumFractionDigits: 2 });

type AmountProps = {
  /** As it was typed, so that a half written number stays. */
  text: string;
  unit: Unit;
  onChange(change: { text?: string; unit?: Unit }): void;
};

export function AmountField({ text, unit, onChange }: AmountProps) {
  const id = useId();
  const isWrong = Number.isNaN(readNumber(text));
  return (
    <div className="amount-field">
      <label className="choice">
        <span className="choice-label">مقدار</span>
        <input
          type="text"
          inputMode="decimal"
          autoComplete="off"
          placeholder="نمی‌دانم"
          maxLength={9}
          value={text}
          aria-invalid={isWrong || undefined}
          aria-describedby={isWrong ? id : undefined}
          onChange={(event) => onChange({ text: event.target.value })}
        />
      </label>
      <Select label="واحد" value={unit} onChange={(value) => onChange({ unit: value as Unit })}>
        {UNITS.map((each) => (
          <option key={each} value={each}>
            {UNIT_LABELS[each]}
          </option>
        ))}
      </Select>
      {isWrong && (
        <p className="field-error" id={id}>
          <WarningIcon />
          <span>مقدار را فقط با عدد بنویسید.</span>
        </p>
      )}
    </div>
  );
}

type DateProps = {
  label: string;
  /** '2026-12-26' or null. */
  value: string | null;
  today: string;
  onChange(day: string | null): void;
};

const YEARS_BACK = 1;
const YEARS_AHEAD = 6;

/** Day, month and year of the Persian calendar, as packages have them. Without a day there is no date. */
export function DateField({ label, value, today, onChange }: DateProps) {
  const now = toPersian(today);
  const [parts, setParts] = useState<Partial<PersianDate>>(() => (value ? toPersian(value) : {}));
  // What came from outside meanwhile, such as the guess for another place.
  const [known, setKnown] = useState(value);
  if (value !== known) {
    setKnown(value);
    setParts(value ? toPersian(value) : {});
  }

  function change(part: keyof PersianDate, text: string) {
    const next = { ...parts, [part]: text ? Number(text) : undefined };
    // With the day and the month, it is most likely the next one of these.
    if (part !== 'year' && next.day && next.month && !next.year) {
      next.year = next.month * 100 + next.day < now.month * 100 + now.day ? now.year + 1 : now.year;
    }
    let day: string | null = null;
    if (next.day && next.month && next.year) {
      const { month, year } = next;
      // Months have 29 to 31 days: the last one instead of one that does not exist.
      while (!(day = fromPersian({ year, month, day: next.day! }))) next.day!--;
    }
    setParts(next);
    setKnown(day);
    if (day !== value) onChange(day);
  }

  const first = Math.min(now.year - YEARS_BACK, parts.year ?? now.year);
  const last = Math.max(now.year + YEARS_AHEAD, parts.year ?? now.year);
  const years = Array.from({ length: last - first + 1 }, (_, index) => first + index);
  const pick = (part: keyof PersianDate, name: string, choices: ReactNode) => (
    <span className="choice-box">
      <select aria-label={`${label}، ${name}`} value={parts[part] ?? ''} onChange={(event) => change(part, event.target.value)}>
        <option value="">{name}</option>
        {choices}
      </select>
    </span>
  );
  return (
    <div className="choice" role="group" aria-label={label}>
      <span className="choice-label" aria-hidden="true">
        {label}
      </span>
      <span className="date-field">
        {pick('day', 'روز', Array.from({ length: 31 }, (_, index) => <option key={index} value={index + 1}>{fa(index + 1)}</option>))}
        {pick('month', 'ماه', MONTHS.map((month, index) => <option key={month} value={index + 1}>{month}</option>))}
        {pick('year', 'سال', years.map((year) => <option key={year} value={year}>{year.toLocaleString('fa-IR', { useGrouping: false })}</option>))}
      </span>
    </div>
  );
}

/** A number of people with a button on each side. */
export function Stepper({ label, value, max, onChange }: { label: string; value: number; max: number; onChange(value: number): void }) {
  return (
    <div className="stepper" role="group" aria-label={label}>
      <button type="button" aria-label="یکی کمتر" aria-disabled={value <= 1 || undefined} onClick={() => value > 1 && onChange(value - 1)}>
        <MinusIcon />
      </button>
      <output aria-live="polite">{fa(value)} نفر</output>
      <button type="button" aria-label="یکی بیشتر" aria-disabled={value >= max || undefined} onClick={() => value < max && onChange(value + 1)}>
        <PlusIcon />
      </button>
    </div>
  );
}

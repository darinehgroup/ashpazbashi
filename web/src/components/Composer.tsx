import { type FormEvent, type KeyboardEvent, useId, useRef, useState } from 'react';
import type { Item } from '../../../core/shapes.ts';
import { displayName, isValidItemName } from '../../../core/normalize.ts';
import { ITEM_NAME_MAX, NOTE_MAX, QUANTITY_MAX } from '../../../core/text.ts';
import type { AddInput } from '../actions.tsx';
import { suggestions } from '../lists.ts';
import { ChevronDownIcon, PlusIcon, WarningIcon } from './icons.tsx';
import { StatusBadge } from './StatusBadge.tsx';

/** The box that adds to the shopping list, with suggestions from earlier names. */
export function Composer({ items, onAdd }: { items: Item[]; onAdd(input: AddInput): boolean }) {
  const [name, setName] = useState('');
  const [quantity, setQuantity] = useState('');
  const [note, setNote] = useState('');
  const [tracked, setTracked] = useState(true);
  const [details, setDetails] = useState(false);
  const [listOpen, setListOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const [error, setError] = useState('');
  const input = useRef<HTMLInputElement>(null);
  const id = useId();

  const found = listOpen ? suggestions(items, name) : [];
  const open = found.length > 0;
  const current = active < found.length ? active : -1;
  const summary = [quantity.trim(), note.trim(), tracked ? '' : 'خرید موردی'].filter(Boolean);

  function add(wanted: AddInput) {
    // Refused: what was typed stays.
    if (!onAdd(wanted)) return;
    setName('');
    setQuantity('');
    setNote('');
    setTracked(true);
    setDetails(false);
    setListOpen(false);
    setError('');
    input.current?.focus();
  }

  // An item that was bought once without being tracked stays that way.
  const pick = (item: Item) => add({ name: item.name, quantity, note, tracked: item.tracked });

  function submit(event: FormEvent) {
    event.preventDefault();
    if (!isValidItemName(displayName(name))) {
      setError('نام قلم را بنویسید.');
      input.current?.focus();
      return;
    }
    add({ name, quantity, note, tracked });
  }

  function onKeyDown(event: KeyboardEvent) {
    // Enter that only ends the composing of a word is not ours.
    if (event.nativeEvent.isComposing) return;
    if ((event.key === 'ArrowDown' || event.key === 'ArrowUp') && name) {
      event.preventDefault();
      if (!open) return setListOpen(true);
      const step = event.key === 'ArrowDown' ? 1 : -1;
      setActive(current < 0 && step < 0 ? found.length - 1 : (current + step + found.length) % found.length);
    } else if (event.key === 'Enter' && open && current >= 0) {
      event.preventDefault();
      pick(found[current]!);
    } else if (event.key === 'Escape' && open) {
      event.preventDefault();
      setListOpen(false);
    }
  }

  return (
    <form className={`composer${details ? ' composer-open' : ''}`} onSubmit={submit} noValidate>
      <label className="visually-hidden" htmlFor={`${id}-name`}>
        افزودن به فهرست
      </label>
      <div className="compose-line">
        <div className="combo">
          <input
            id={`${id}-name`}
            ref={input}
            data-focus="composer"
            type="text"
            inputMode="text"
            autoCapitalize="off"
            autoComplete="off"
            enterKeyHint="done"
            dir="auto"
            role="combobox"
            aria-autocomplete="list"
            aria-expanded={open}
            aria-controls={`${id}-list`}
            aria-activedescendant={open && current >= 0 ? `${id}-option-${current}` : undefined}
            aria-invalid={error ? true : undefined}
            aria-describedby={error ? `${id}-error` : undefined}
            placeholder="چی بخریم؟ مثلاً لیمو عمانی"
            maxLength={ITEM_NAME_MAX}
            value={name}
            onChange={(event) => {
              setName(event.target.value);
              setListOpen(true);
              setActive(-1);
              setError('');
            }}
            onKeyDown={onKeyDown}
            onBlur={() => setListOpen(false)}
          />
          <ul className="suggestions" id={`${id}-list`} role="listbox" aria-label="پیشنهاد نام" hidden={!open}>
            {found.map((item, index) => (
              <li
                key={item.id}
                id={`${id}-option-${index}`}
                role="option"
                aria-selected={index === current}
                // The focus stays in the box while the option is pressed.
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => pick(item)}
              >
                <bdi dir="auto">{item.name}</bdi>
                {item.tracked && <StatusBadge status={item.stock} />}
              </li>
            ))}
          </ul>
        </div>
        <button type="submit" className="button button-primary add-button">
          <PlusIcon />
          <span>افزودن</span>
        </button>
      </div>
      {error && (
        <p className="field-error" id={`${id}-error`} role="alert">
          <WarningIcon />
          <span>{error}</span>
        </p>
      )}

      <div className="details-line">
        <button
          type="button"
          className="details-toggle"
          aria-expanded={details}
          aria-controls={`${id}-details`}
          onClick={() => setDetails(!details)}
        >
          <span>جزئیات</span>
          <ChevronDownIcon />
        </button>
        {!details && summary.length > 0 && (
          <span className="details-summary">
            <bdi dir="auto">{summary.join(' · ')}</bdi>
          </span>
        )}
      </div>

      {details && (
        <div className="details" id={`${id}-details`}>
          <div>
            <label className="field-label" htmlFor={`${id}-quantity`}>
              مقدار
            </label>
            <input
              id={`${id}-quantity`}
              type="text"
              dir="auto"
              autoComplete="off"
              placeholder="مثلاً ۲ بطری"
              maxLength={QUANTITY_MAX}
              value={quantity}
              onChange={(event) => setQuantity(event.target.value)}
            />
          </div>
          <div>
            <label className="field-label" htmlFor={`${id}-note`}>
              یادداشت
            </label>
            <textarea
              id={`${id}-note`}
              dir="auto"
              rows={1}
              placeholder="مثلاً کم‌چرب باشد"
              maxLength={NOTE_MAX}
              value={note}
              onChange={(event) => setNote(event.target.value)}
            />
          </div>
          <label className="tracking">
            <span>در خانه پیگیری شود</span>
            <span className="switch">
              <input
                type="checkbox"
                role="switch"
                aria-label="در خانه پیگیری شود"
                checked={tracked}
                onChange={(event) => setTracked(event.target.checked)}
              />
              <span aria-hidden="true">{tracked ? 'روشن' : 'خاموش'}</span>
            </span>
          </label>
          {!tracked && <p className="tracking-note">این خرید موردی است و در خانه ثبت نمی‌شود.</p>}
        </div>
      )}
    </form>
  );
}

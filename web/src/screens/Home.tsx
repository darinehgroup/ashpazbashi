import { useEffect, useRef, useState } from 'react';
import type { Item, State } from '../../../core/api.ts';
import { displayName, isValidItemName, nameKey } from '../../../core/normalize.ts';
import type { Stock } from '../../../core/stock.ts';
import { ITEM_NAME_MAX } from '../../../core/text.ts';
import { type Actions, NEEDS_NET, type Next } from '../actions.tsx';
import type { Failure } from '../api.ts';
import { BasketIcon, SearchIcon } from '../components/icons.tsx';
import { EmptyShelf } from '../components/illustrations.tsx';
import { Jump, LoadFailed, Placeholder, RowMenu, useFlash } from '../components/rows.tsx';
import { StatusBadge, StockIcon } from '../components/StatusBadge.tsx';
import { count } from '../format.ts';
import { useCut } from '../hooks.ts';
import { homeGroups } from '../lists.ts';
import { STOCK_LABELS } from '../sentences.ts';

const BUTTONS: { stock: Stock; label: string }[] = [
  { stock: 'have', label: 'داریم' },
  { stock: 'low', label: 'رو به اتمام' },
  { stock: 'out', label: 'تمام شد' },
];

type Props = {
  state: State | null;
  /** nameKey of the items that others have just changed. */
  marked: ReadonlySet<string>;
  loadError: Failure | null;
  actions: Actions;
  onRetry(): void;
};

export function Home({ state, marked, loadError, actions, onRetry }: Props) {
  const off = useCut() !== null;
  const [query, setQuery] = useState('');
  const [found, setFound] = useState('');
  const search = useRef<HTMLInputElement>(null);
  const empty = state !== null && !state.items.some((item) => item.tracked);
  const groups = homeGroups(state?.items ?? [], query);
  const shown = groups.flatMap((group) => group.items);
  const searching = nameKey(query) !== '';
  const wanted = displayName(query);

  // Spoken after a pause, not at every letter.
  useEffect(() => {
    setFound('');
    if (!searching) return;
    const timer = setTimeout(() => setFound(shown.length ? `${count(shown.length)} پیدا شد` : 'چیزی با این نام نیست'), 700);
    return () => clearTimeout(timer);
  }, [query]);

  function nextAfter(item: Item): Next {
    const next = shown[shown.indexOf(item) + 1];
    if (!next) return { place: 'search', focus: 'search' };
    const key = nameKey(next.name);
    return { place: `home:${key}`, focus: `stock:${key}:${next.stock}` };
  }

  return (
    <div className="paper">
      {!empty && (
        <div className="search">
          <label className="field-label" htmlFor="home-search">
            جست‌وجو در خانه
          </label>
          <div className="search-box">
            <div className="search-input">
              <SearchIcon />
              <input
                id="home-search"
                ref={search}
                data-focus="search"
                type="text"
                inputMode="text"
                autoCapitalize="off"
                autoComplete="off"
                enterKeyHint="search"
                dir="auto"
                placeholder="نام قلم را بنویسید"
                maxLength={ITEM_NAME_MAX}
                value={query}
                onChange={(event) => setQuery(event.target.value)}
              />
            </div>
            {query && (
              <button
                type="button"
                className="clear"
                onClick={() => {
                  setQuery('');
                  search.current?.focus();
                }}
              >
                پاک کردن
              </button>
            )}
          </div>
          <Jump actions={actions} place="search" />
        </div>
      )}
      <p className="visually-hidden" role="status">
        {found}
      </p>

      {!state && loadError && <LoadFailed title="اقلام خانه بار نشدند" failure={loadError} onRetry={onRetry} />}
      {!state && !loadError && <Placeholder text="در حال دریافت اقلام خانه…" shape="home" />}

      {empty && (
        <div className="empty-list">
          <EmptyShelf />
          <p className="empty-title">هنوز قلمی در خانه ثبت نشده است.</p>
          <p>هر چه به فهرست خرید اضافه کنید اینجا هم می‌آید.</p>
          <p className="hint">مگر اینکه پیگیری در خانه را خاموش کنید.</p>
        </div>
      )}

      {!empty && searching && shown.length === 0 && state && (
        <div className="empty-list">
          <p className="empty-title">چیزی با این نام نیست</p>
          {isValidItemName(wanted) && (
            <button
              type="button"
              className="button button-primary no-result-add"
              onClick={(event) => actions.add({ name: wanted }, event.detail === 0 ? 'search' : undefined)}
            >
              <span>
                افزودن «<bdi dir="auto">{wanted}</bdi>» به فهرست خرید
              </span>
            </button>
          )}
        </div>
      )}

      {groups.map((group) => (
        <section key={group.stock} aria-labelledby={`group-${group.stock}`}>
          <h2 className={`group-heading status-${group.stock}`} id={`group-${group.stock}`}>
            <StockIcon status={group.stock} />
            <span>{STOCK_LABELS[group.stock]}</span>
            <span className="visually-hidden">، </span>
            <span className="section-note">{count(group.items.length)}</span>
          </h2>
          <ul className="home-items">
            {group.items.map((item) => (
              <HomeRow
                key={nameKey(item.name)}
                item={item}
                marked={marked.has(nameKey(item.name))}
                off={off}
                actions={actions}
                next={() => nextAfter(item)}
              />
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}

type RowProps = { item: Item; marked: boolean; off: boolean; actions: Actions; next(): Next };

function HomeRow({ item, marked, off, actions, next }: RowProps) {
  const key = nameKey(item.name);
  const ref = useFlash<HTMLLIElement>(actions, key);
  return (
    <li className="home-item" ref={ref} data-marked={marked || undefined}>
      <div className="home-info">
        <div className="home-title">
          <h3>
            <bdi dir="auto">{item.name}</bdi>
            <span className="visually-hidden">، </span>
            <span className="visually-hidden">
              <StatusBadge status={item.stock} />
            </span>
          </h3>
          <RowMenu
            name={item.name}
            label="از خانه بردار"
            off={off}
            onPick={(keyboard) => actions.untrack(item, keyboard, next())}
          />
        </div>
        {item.wanted && (
          <p className="on-list">
            <BasketIcon />
            <span>در فهرست خرید</span>
          </p>
        )}
      </div>
      <div className="stock-buttons">
        <div role="group" aria-label={`وضعیت ${item.name} در خانه`}>
          {BUTTONS.map(({ stock, label }) => {
            // The state the item has stays in full color: it still has to be seen.
            const dimmed = off && item.stock !== stock;
            return (
              <button
                key={stock}
                type="button"
                className={`stock-button stock-${stock}${dimmed ? ' is-off' : ''}`}
                data-focus={`stock:${key}:${stock}`}
                aria-pressed={item.stock === stock}
                aria-label={dimmed ? `${label}، ${item.name}، ${NEEDS_NET}` : undefined}
                aria-disabled={dimmed || undefined}
                onClick={(event) => actions.setStock(item, stock, event.detail === 0)}
              >
                <StockIcon status={stock} />
                <span>{label}</span>
              </button>
            );
          })}
        </div>
        <Jump actions={actions} place={`home:${key}`} />
      </div>
    </li>
  );
}

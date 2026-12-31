import { useEffect, useRef, useState } from 'react';
import type { Item, State } from '../../../core/api.ts';
import { type Place, PLACE_LABELS, PLACES } from '../../../core/foods.ts';
import { displayName, isValidItemName, nameKey } from '../../../core/normalize.ts';
import type { Stock } from '../../../core/stock.ts';
import { ITEM_NAME_MAX } from '../../../core/text.ts';
import { type Actions, NEEDS_NET, type Next } from '../actions.tsx';
import type { Failure } from '../api.ts';
import { PlaceIcon } from '../components/fields.tsx';
import { BasketIcon, CameraIcon, CheckIcon, SearchIcon, WarningIcon } from '../components/icons.tsx';
import { EmptyShelf } from '../components/illustrations.tsx';
import { Jump, LoadFailed, Placeholder, RowMenu, useFlash } from '../components/rows.tsx';
import { StatusBadge, StockIcon } from '../components/StatusBadge.tsx';
import { count, expiryLabel, fa } from '../format.ts';
import { useCut } from '../hooks.ts';
import { homeGroups } from '../lists.ts';
import { expiring, lotLabel, urgency } from '../lots.ts';
import { itemPath, PUT_AWAY_PATH } from '../route.ts';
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
  today: string;
  /** The item whose page was just left; the focus goes back to it. */
  from: number | null;
};

export function Home({ state, marked, loadError, actions, onRetry, today, from }: Props) {
  const off = useCut() !== null;
  const [query, setQuery] = useState('');
  const [place, setPlace] = useState<Place | null>(null);
  const [found, setFound] = useState('');
  const search = useRef<HTMLInputElement>(null);
  const empty = state !== null && !state.items.some((item) => item.tracked);
  const items = state?.items ?? [];
  const places = PLACES.filter((each) => items.some(({ lots }) => lots?.some((lot) => lot.place === each)));
  // The last thing of a place may be gone meanwhile.
  const inPlace = place && places.includes(place) ? place : null;
  const groups = homeGroups(inPlace ? items.filter(({ lots }) => lots?.some((lot) => lot.place === inPlace)) : items, query);
  const shown = groups.flatMap((group) => group.items);
  const searching = nameKey(query) !== '';
  const wanted = displayName(query);
  const first = searching || inPlace ? [] : expiring(items, today);

  useEffect(() => {
    if (from !== null) document.querySelector<HTMLElement>(`[data-item="${from}"]`)?.focus();
  }, []);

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
      {state && (
        <div className="part home-tools">
          <a className="button button-secondary" href={PUT_AWAY_PATH}>
            <CameraIcon />
            <span>افزودن به انبار</span>
          </a>
          {places.length > 1 && (
            <div className="chips" role="group" aria-label="جای نگهداری">
              {places.map((each) => (
                <button key={each} type="button" className="chip" aria-pressed={inPlace === each} onClick={() => setPlace(inPlace === each ? null : each)}>
                  {inPlace === each ? <CheckIcon /> : <PlaceIcon place={each} />}
                  {PLACE_LABELS[each]}
                </button>
              ))}
            </div>
          )}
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
          <p>هر چه به فهرست خرید اضافه کنید اینجا هم می‌آید. چیزهایی را که از قبل دارید با «افزودن به انبار» ثبت کنید.</p>
          <p className="hint">مگر اینکه پیگیری در خانه را خاموش کنید.</p>
        </div>
      )}

      {first.length > 0 && (
        <section aria-labelledby="group-first" className="use-first">
          <h2 className="group-heading status-low" id="group-first">
            <WarningIcon />
            <span>زودتر مصرف کنید</span>
            <span className="visually-hidden">، </span>
            <span className="section-note">{count(first.length)}</span>
          </h2>
          <ul>
            {first.map(({ item, day }) => (
              <li key={item.id}>
                <a href={itemPath(item.id)}>
                  <strong>
                    <bdi dir="auto">{item.name}</bdi>
                  </strong>
                  <span>{expiryLabel(day, today)}</span>
                </a>
              </li>
            ))}
          </ul>
        </section>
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
                today={today}
                next={() => nextAfter(item)}
              />
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}

type RowProps = { item: Item; marked: boolean; off: boolean; actions: Actions; today: string; next(): Next };

/** More of them only make the row long; the page of the item has all. */
const LOTS_SHOWN = 2;

function HomeRow({ item, marked, off, actions, today, next }: RowProps) {
  const { lots = [] } = item;
  const state = urgency(lots, today);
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
        {/* An item that is still on its way to the server has no page yet. */}
        {item.id > 0 && item.stock !== 'out' && (
          <a className="lots" href={itemPath(item.id)} data-item={item.id} data-state={state ?? undefined}>
            {lots.length === 0 && 'ثبت جا و مقدار'}
            {lots.slice(0, LOTS_SHOWN).map((lot) => (
              <span key={lot.id} className="lot">
                <PlaceIcon place={lot.place} />
                {lotLabel(lot, today)}
              </span>
            ))}
            {lots.length > LOTS_SHOWN && <span>و {fa(lots.length - LOTS_SHOWN)} جای دیگر</span>}
            <span className="visually-hidden">، موجودی {item.name}</span>
          </a>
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

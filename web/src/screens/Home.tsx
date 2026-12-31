import { useEffect, useRef, useState } from 'react';
import type { Item, State } from '../../../core/api.ts';
import { FOOD_KIND_LABELS, type Place, PLACE_LABELS, PLACES } from '../../../core/foods.ts';
import { displayName, isValidItemName, nameKey } from '../../../core/normalize.ts';
import type { Stock } from '../../../core/stock.ts';
import { ITEM_NAME_MAX } from '../../../core/text.ts';
import { type Actions, NEEDS_NET, type Next } from '../actions.tsx';
import type { Failure } from '../api.ts';
import { Bashi } from '../components/brand.tsx';
import { PlaceIcon } from '../components/fields.tsx';
import { FoodMark } from '../components/FoodMark.tsx';
import { BasketIcon, CloseIcon, PlusIcon, SearchIcon } from '../components/icons.tsx';
import { Jump, LoadFailed, Placeholder, RowMenu, useFlash } from '../components/rows.tsx';
import { StatusBadge, StockIcon } from '../components/StatusBadge.tsx';
import { count, fa } from '../format.ts';
import { useCut } from '../hooks.ts';
import { byKind, homeItems, placesOf } from '../lists.ts';
import { lotLabel, urgency } from '../lots.ts';
import { itemPath, PUT_AWAY_PATH } from '../route.ts';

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

const ALWAYS: ReadonlySet<Place> = new Set(['fridge', 'freezer', 'cabinet']);

/** Where the member looked last; the page is left and opened again all the time. */
let lastPlace: Place = 'fridge';

export function Home({ state, marked, loadError, actions, onRetry, today, from }: Props) {
  const off = useCut() !== null;
  const [query, setQuery] = useState('');
  const items = state?.items ?? [];
  const [chosen, setChosen] = useState<Place>(() => {
    // Back from the page of an item, to the shelf it was taken from.
    const left = items.find(({ id }) => id === from);
    const places = left ? placesOf(left) : [];
    return places.length && !places.includes(lastPlace) ? places[0]! : lastPlace;
  });
  const [found, setFound] = useState('');
  const search = useRef<HTMLInputElement>(null);
  const all = homeItems(items);
  const empty = state !== null && all.length === 0;
  const inPlace = (each: Place) => all.filter((item) => placesOf(item).includes(each));
  // The three of every kitchen, and the others where there is something in them.
  const places = PLACES.filter((each) => ALWAYS.has(each) || inPlace(each).length > 0);
  const searching = nameKey(query) !== '';
  const place = places.includes(chosen) ? chosen : 'fridge';
  const shelves = byKind(searching ? homeItems(items, query) : inPlace(place));
  const shown = shelves.flatMap((shelf) => shelf.items);
  const wanted = displayName(query);

  function choose(next: Place) {
    lastPlace = next;
    setChosen(next);
  }

  // An item that an undo or another page has just brought back is shown where it is.
  const flash = actions.flash?.key;
  useEffect(() => {
    const item = flash && all.find((each) => nameKey(each.name) === flash);
    if (item && !searching && !placesOf(item).includes(place)) choose(placesOf(item)[0]!);
  }, [flash]);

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
    <div className="page kitchen-page">
      {!empty && (
        <div className="search">
          <label className="visually-hidden" htmlFor="home-search">
            جست‌وجو در خانه
          </label>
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
              placeholder="در همه‌ی آشپزخانه بگرد"
              maxLength={ITEM_NAME_MAX}
              value={query}
              onChange={(event) => setQuery(event.target.value)}
            />
            {query && (
              <button
                type="button"
                className="clear"
                aria-label="پاک کردن"
                onClick={() => {
                  setQuery('');
                  search.current?.focus();
                }}
              >
                <CloseIcon />
              </button>
            )}
          </div>
          <Jump actions={actions} place="search" />
        </div>
      )}
      {state && !empty && !searching && (
        <div className="zones" role="group" aria-label="جای نگهداری">
          {places.map((each) => (
            <button key={each} type="button" className="zone" aria-pressed={place === each} onClick={() => choose(each)}>
              <PlaceIcon place={each} />
              {PLACE_LABELS[each]}
              <span className="zone-count">
                {fa(inPlace(each).length)}
                <span className="visually-hidden"> قلم</span>
              </span>
            </button>
          ))}
        </div>
      )}
      <p className="visually-hidden" role="status">
        {found}
      </p>

      {!state && loadError && <LoadFailed title="اقلام خانه بار نشدند" failure={loadError} onRetry={onRetry} />}
      {!state && !loadError && <Placeholder text="در حال دریافت اقلام خانه…" shape="home" />}

      {empty && (
        <div className="empty-list">
          <Bashi />
          <p className="empty-title">هنوز قلمی در خانه ثبت نشده است.</p>
          <p>هر چه به فهرست خرید اضافه کنید اینجا هم می‌آید، مگر اینکه پیگیری در خانه را خاموش کنید.</p>
          <a className="button button-primary" href={PUT_AWAY_PATH}>
            <PlusIcon />
            <span>ثبت چیزهایی که از قبل داریم</span>
          </a>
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
      {state && !empty && !searching && shown.length === 0 && (
        <div className="empty-list">
          <p className="empty-title">در {PLACE_LABELS[place]} چیزی ثبت نشده است</p>
          <a className="button button-secondary" href={PUT_AWAY_PATH}>
            <PlusIcon />
            <span>افزودن به موجودی</span>
          </a>
        </div>
      )}

      {shelves.map((shelf) => (
        <section key={shelf.kind} aria-labelledby={`shelf-${shelf.kind}`}>
          <h2 className="shelf-title" id={`shelf-${shelf.kind}`}>
            {FOOD_KIND_LABELS[shelf.kind]}
            <span className="visually-hidden">، </span>
            <span className="section-note">{count(shelf.items.length)}</span>
          </h2>
          <ul className="shelf">
            {shelf.items.map((item) => (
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
    <li className="home-item" ref={ref} data-marked={marked || undefined} data-stock={item.stock}>
      <div className="home-top">
        <FoodMark name={item.name} />
        <div className="home-title">
          <h3>
            <bdi dir="auto">{item.name}</bdi>
            <span className="visually-hidden">، </span>
            <span className="visually-hidden">
              <StatusBadge status={item.stock} />
            </span>
          </h3>
          {item.wanted && (
            <p className="on-list">
              <BasketIcon />
              <span>در فهرست خرید</span>
            </p>
          )}
        </div>
        <RowMenu name={item.name} label="از خانه بردار" off={off} onPick={(keyboard) => actions.untrack(item, keyboard, next())} />
      </div>
      {/* An item that is still on its way to the server has no page yet. */}
      {item.id > 0 && item.stock !== 'out' && (
        <a className="lots" href={itemPath(item.id)} data-item={item.id} data-state={state ?? undefined}>
          {lots.length === 0 && 'ثبت جا و مقدار'}
          {lots.slice(0, LOTS_SHOWN).map((lot) => (
            <span key={lot.id} className="lot">
              {lotLabel(lot, today)}
            </span>
          ))}
          {lots.length > LOTS_SHOWN && <span>و {fa(lots.length - LOTS_SHOWN)} جای دیگر</span>}
          <span className="visually-hidden">، موجودی {item.name}</span>
        </a>
      )}
      <div className="stock-buttons" role="group" aria-label={`وضعیت ${item.name} در خانه`}>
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
    </li>
  );
}

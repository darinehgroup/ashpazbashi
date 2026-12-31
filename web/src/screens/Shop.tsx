import type { Item, Purchase, State } from '../../../core/shapes.ts';
import { FOOD_KIND_LABELS } from '../../../core/foods.ts';
import { nameKey } from '../../../core/normalize.ts';
import type { Actions, Next } from '../actions.tsx';
import { Bashi } from '../components/brand.tsx';
import { Composer } from '../components/Composer.tsx';
import { FoodMark } from '../components/FoodMark.tsx';
import { CheckIcon, PlusIcon } from '../components/icons.tsx';
import { Jump, RowMenu, useFlash } from '../components/rows.tsx';
import { StatusBadge } from '../components/StatusBadge.tsx';
import { count, recentLabel } from '../format.ts';
import { byKind, shoppingList } from '../lists.ts';

const STARTERS = ['شیر', 'نان', 'تخم‌مرغ', 'برنج'];
const DAY = 24 * 60 * 60 * 1000;

type Props = {
  state: State;
  actions: Actions;
  now: number;
  timeZone: string;
};

export function Shop({ state, actions, now, timeZone }: Props) {
  const aisles = byKind(shoppingList(state.items));
  // In the order in which it stands on the screen: the next row is the one below.
  const list = aisles.flatMap(({ items }) => items);
  const recent = state.recentPurchases.filter((purchase) => now - purchase.boughtAt <= DAY);

  function nextAfter(index: number): Next {
    const next = list[index + 1];
    if (!next) return { place: 'shop-title', focus: 'shop-title' };
    const key = nameKey(next.name);
    return { place: `row:${key}`, focus: `buy:${key}` };
  }

  return (
    <div className="page shop">
      <Composer items={state.items} onAdd={actions.add} />

      <section aria-labelledby="shopping-title">
        <h2 id="shopping-title" className="visually-hidden" tabIndex={-1} data-focus="shop-title">
          قلم‌های خرید{list.length > 0 && `، ${count(list.length)}`}
        </h2>
        <Jump actions={actions} place="shop-title" />

        {list.length === 0 && (
          <div className="empty-list">
            <Bashi />
            <p className="empty-title">همه‌چی داریم! بریم سراغ قابلمه؟</p>
            <p>فهرست خرید خالی است. اگر چیزی لازم شد، یکی را اضافه کنید.</p>
            <div className="starters">
              {STARTERS.map((name) => (
                <button
                  key={name}
                  type="button"
                  className="button button-secondary"
                  onClick={(event) => actions.add({ name }, event.detail === 0 ? 'composer' : undefined)}
                >
                  <PlusIcon />
                  {name}
                </button>
              ))}
            </div>
          </div>
        )}

        {aisles.map(({ kind, items }) => (
          <div key={kind} className="aisle">
            <h3 className="aisle-title" data-kind={kind} id={`aisle-${kind}`}>
              {FOOD_KIND_LABELS[kind]}
            </h3>
            <ul className="items" aria-labelledby={`aisle-${kind}`}>
              {items.map((item) => (
                <ShopRow key={item.id} item={item} actions={actions} next={() => nextAfter(list.indexOf(item))} />
              ))}
            </ul>
          </div>
        ))}
        {list.length > 0 && <p className="hint">روی هر ردیف بزنید، خریده می‌شود و به آشپزخانه می‌رود.</p>}
      </section>

      {recent.length > 0 && (
        <section className="recent" aria-labelledby="recent-title">
          <div className="section-head">
            <h2 id="recent-title">خریدهای اخیر</h2>
            <span className="section-note">۲۴ ساعت گذشته</span>
          </div>
          <ul className="recent-items">
            {recent.map((purchase) => (
              <RecentRow key={purchase.id} purchase={purchase} time={recentLabel(purchase.boughtAt, now, timeZone)} actions={actions} />
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

type RowProps = { item: Item; actions: Actions; next(): Next };

function ShopRow({ item, actions, next }: RowProps) {
  const key = nameKey(item.name);
  const status = item.tracked && item.stock !== 'have' ? item.stock : null;
  return (
    <li className="item" ref={useFlash<HTMLLIElement>(actions, key)}>
      <button
        type="button"
        // Its area is the whole row; what else can be pressed there lies above it.
        className="buy-button"
        data-focus={`buy:${key}`}
        aria-label={`خریدم، ${item.name}`}
        onClick={(event) => actions.buy(item, event.detail === 0, next())}
      >
        <CheckIcon />
      </button>
      <FoodMark name={item.name} />
      <div className="item-info">
        <div className="item-title">
          <h4>
            <bdi dir="auto">{item.name}</bdi>
          </h4>
          {item.quantity && (
            <span className="amount">
              <bdi dir="auto">{item.quantity}</bdi>
            </span>
          )}
        </div>
        {item.note && (
          <p className="meta">
            <span className="note">
              <bdi dir="auto">{item.note}</bdi>
            </span>
          </p>
        )}
        {status && (
          <p className="item-state">
            <StatusBadge status={status} />
          </p>
        )}
      </div>
      <RowMenu name={item.name} label="از فهرست بردار" onPick={(keyboard) => actions.remove(item, keyboard, next())} />
      <Jump actions={actions} place={`row:${key}`} />
    </li>
  );
}

function RecentRow({ purchase, time, actions }: { purchase: Purchase; time: string; actions: Actions }) {
  return (
    <li className="recent-item" ref={useFlash<HTMLLIElement>(actions, nameKey(purchase.itemName))}>
      <FoodMark name={purchase.itemName} />
      <div className="item-info">
        <h3>
          <bdi dir="auto">{purchase.itemName}</bdi>
        </h3>
        <p className="meta">
          <time dateTime={new Date(purchase.boughtAt).toISOString()}>{time}</time>
        </p>
      </div>
      <button
        type="button"
        className="button button-secondary button-small"
        aria-label={`خرید ${purchase.itemName} را برگردان`}
        onClick={(event) => actions.undoBuy(purchase, event.detail === 0)}
      >
        برگردان
      </button>
    </li>
  );
}

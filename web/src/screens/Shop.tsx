import type { Item, Purchase, State } from '../../../core/api.ts';
import { nameKey } from '../../../core/normalize.ts';
import type { Actions, Next } from '../actions.tsx';
import type { Failure } from '../api.ts';
import { Composer } from '../components/Composer.tsx';
import { CheckIcon, PlusIcon } from '../components/icons.tsx';
import { EmptyBasket } from '../components/illustrations.tsx';
import { Jump, LoadFailed, Placeholder, RowMenu, useFlash } from '../components/rows.tsx';
import { StatusBadge } from '../components/StatusBadge.tsx';
import { count, recentLabel } from '../format.ts';
import { shoppingList } from '../lists.ts';

const STARTERS = ['شیر', 'نان', 'تخم‌مرغ', 'برنج'];
const DAY = 24 * 60 * 60 * 1000;

type Props = {
  state: State | null;
  loadError: Failure | null;
  actions: Actions;
  now: number;
  onRetry(): void;
};

export function Shop({ state, loadError, actions, now, onRetry }: Props) {
  const list = shoppingList(state?.items ?? []);
  const recent = (state?.recentPurchases ?? []).filter((purchase) => now - purchase.boughtAt <= DAY);
  const memberName = (id: number | null) => state?.members.find((member) => member.id === id)?.name;

  function nextAfter(index: number): Next {
    const next = list[index + 1];
    if (!next) return { place: 'shop-title', focus: 'shop-title' };
    const key = nameKey(next.name);
    return { place: `row:${key}`, focus: `buy:${key}` };
  }

  return (
    <div className="paper">
      <Composer items={state?.items ?? []} onAdd={actions.add} />

      <section aria-labelledby="shopping-title">
        <div className="section-heading">
          <h2 id="shopping-title" tabIndex={-1} data-focus="shop-title">
            فهرست خرید
          </h2>
          {list.length > 0 && <span className="section-note">{count(list.length)}</span>}
          <Jump actions={actions} place="shop-title" />
        </div>

        {!state && loadError && <LoadFailed title="فهرست بار نشد" failure={loadError} onRetry={onRetry} />}
        {!state && !loadError && <Placeholder text="در حال دریافت فهرست خرید…" shape="shop" />}

        {state && list.length === 0 && (
          <div className="empty-list">
            <EmptyBasket />
            <p className="empty-title">فهرست خرید خالی است</p>
            <p>برای شروع، یکی را به فهرست اضافه کنید.</p>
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

        {list.length > 0 && (
          <ul className="items">
            {list.map((item, index) => (
              <ShopRow
                key={nameKey(item.name)}
                item={item}
                addedBy={memberName(item.addedBy)}
                actions={actions}
                next={() => nextAfter(index)}
              />
            ))}
          </ul>
        )}
      </section>

      {recent.length > 0 && (
        <section className="recent" aria-labelledby="recent-title">
          <div className="section-heading">
            <h2 id="recent-title">خریدهای اخیر</h2>
            <span className="section-note">۲۴ ساعت گذشته</span>
          </div>
          <ul className="recent-items">
            {recent.map((purchase) => (
              <RecentRow
                key={purchase.id}
                purchase={purchase}
                buyer={memberName(purchase.buyerId)}
                time={recentLabel(purchase.boughtAt, now, state!.home.timezone)}
                actions={actions}
              />
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

type RowProps = { item: Item; addedBy: string | undefined; actions: Actions; next(): Next };

function ShopRow({ item, addedBy, actions, next }: RowProps) {
  const key = nameKey(item.name);
  const ref = useFlash<HTMLLIElement>(actions, key);
  return (
    <li className="item" ref={ref}>
      <div className="item-info">
        <div className="item-title">
          <h3>
            <bdi dir="auto">{item.name}</bdi>
          </h3>
          {item.quantity && (
            <span className="amount">
              <bdi dir="auto">{item.quantity}</bdi>
            </span>
          )}
        </div>
        {item.note && (
          <p className="note">
            <bdi dir="auto">{item.note}</bdi>
          </p>
        )}
        {item.tracked && item.stock !== 'have' && (
          <p className="item-state">
            <StatusBadge status={item.stock} />
          </p>
        )}
        {addedBy && (
          <p className="meta">
            <bdi dir="auto">{addedBy}</bdi> اضافه کرد
          </p>
        )}
      </div>
      <div className="item-actions">
        <button
          type="button"
          className="button button-primary buy-button"
          data-focus={`buy:${key}`}
          aria-label={`خریدم، ${item.name}`}
          onClick={(event) => actions.buy(item, event.detail === 0, next())}
        >
          <CheckIcon />
          <span>خریدم</span>
        </button>
        <RowMenu name={item.name} label="از فهرست بردار" onPick={(keyboard) => actions.remove(item, keyboard, next())} />
        <Jump actions={actions} place={`row:${key}`} />
      </div>
    </li>
  );
}

type RecentProps = { purchase: Purchase; buyer: string | undefined; time: string; actions: Actions };

function RecentRow({ purchase, buyer, time, actions }: RecentProps) {
  return (
    <li className="recent-item">
      <div className="item-info">
        <h3>
          <bdi dir="auto">{purchase.itemName}</bdi>
        </h3>
        <p className="meta">
          <bdi dir="auto">{buyer}</bdi>
          <span aria-hidden="true"> · </span>
          <time dateTime={new Date(purchase.boughtAt).toISOString()}>{time}</time>
        </p>
      </div>
      <button
        type="button"
        className="button button-secondary"
        aria-label={`خرید ${purchase.itemName} را برگردان`}
        onClick={(event) => actions.undoBuy(purchase, event.detail === 0)}
      >
        برگردان
      </button>
    </li>
  );
}

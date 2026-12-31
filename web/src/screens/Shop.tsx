import type { Item, Purchase, State } from '../../../core/api.ts';
import { FOOD_KIND_LABELS } from '../../../core/foods.ts';
import { nameKey } from '../../../core/normalize.ts';
import { type Actions, NEEDS_NET, type Next, SEND_FIRST } from '../actions.tsx';
import type { Failure } from '../api.ts';
import { Bashi } from '../components/brand.tsx';
import { Composer } from '../components/Composer.tsx';
import { FoodMark } from '../components/FoodMark.tsx';
import { CheckIcon, PlusIcon } from '../components/icons.tsx';
import { Jump, LoadFailed, Placeholder, RowMenu, useFlash, Waiting } from '../components/rows.tsx';
import { StatusBadge } from '../components/StatusBadge.tsx';
import { count, recentLabel } from '../format.ts';
import { useCut } from '../hooks.ts';
import { byKind, shoppingList } from '../lists.ts';
import type { Snapshot } from '../store.ts';

const STARTERS = ['شیر', 'نان', 'تخم‌مرغ', 'برنج'];
const DAY = 24 * 60 * 60 * 1000;

type Props = {
  state: State | null;
  /** What waits to be sent, what others have just changed, and what they have just bought. */
  sync: Pick<Snapshot, 'waiting' | 'marked' | 'leaving'>;
  loadError: Failure | null;
  actions: Actions;
  now: number;
  onRetry(): void;
};

export function Shop({ state, sync, loadError, actions, now, onRetry }: Props) {
  const off = useCut() !== null;
  // A row that another member has bought stays in its place for a moment, without its buttons.
  const leaving = new Map(sync.leaving.map((gone) => [nameKey(gone.item.name), gone]));
  const wanted = shoppingList([
    ...(state?.items ?? []).filter((item) => !leaving.has(nameKey(item.name))),
    ...[...leaving.values()].map((gone) => gone.item),
  ]);
  const aisles = byKind(wanted);
  // In the order in which it stands on the screen: the next row is the one below.
  const list = aisles.flatMap(({ items }) => items);
  const waitingFor = list.filter((item) => !leaving.has(nameKey(item.name))).length;
  const recent = (state?.recentPurchases ?? []).filter((purchase) => now - purchase.boughtAt <= DAY);
  const memberName = (id: number | null) => state?.members.find((member) => member.id === id)?.name;

  function nextAfter(index: number): Next {
    const next = list.slice(index + 1).find((item) => !leaving.has(nameKey(item.name)));
    if (!next) return { place: 'shop-title', focus: 'shop-title' };
    const key = nameKey(next.name);
    return { place: `row:${key}`, focus: `buy:${key}` };
  }

  return (
    <div className="page shop">
      <Composer items={state?.items ?? []} onAdd={actions.add} />

      <section aria-labelledby="shopping-title">
        <h2 id="shopping-title" className="visually-hidden" tabIndex={-1} data-focus="shop-title">
          قلم‌های خرید{waitingFor > 0 && `، ${count(waitingFor)}`}
        </h2>
        <Jump actions={actions} place="shop-title" />

        {!state && loadError && <LoadFailed title="فهرست بار نشد" failure={loadError} onRetry={onRetry} />}
        {!state && !loadError && <Placeholder text="در حال دریافت فهرست خرید…" shape="shop" />}

        {state && list.length === 0 && (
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
              {items.map((item) => {
                const key = nameKey(item.name);
                return (
                  <ShopRow
                    key={key}
                    item={item}
                    addedBy={memberName(item.addedBy)}
                    gone={leaving.has(key)}
                    waiting={sync.waiting.items.has(key)}
                    blocked={sync.waiting.blocked.has(key)}
                    marked={sync.marked.has(key)}
                    off={off}
                    actions={actions}
                    next={() => nextAfter(list.indexOf(item))}
                  />
                );
              })}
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
              <RecentRow
                key={purchase.id}
                purchase={purchase}
                buyer={memberName(purchase.buyerId)}
                time={recentLabel(purchase.boughtAt, now, state!.home.timezone)}
                waiting={sync.waiting.purchases.has(purchase.id)}
                marked={sync.marked.has(`purchase:${purchase.id}`)}
                off={off}
                actions={actions}
              />
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

type RowProps = {
  item: Item;
  addedBy: string | undefined;
  /** Another member has just bought it. */
  gone: boolean;
  /** Its "add" has not been sent. */
  waiting: boolean;
  /** And the server has no request of it that could be bought. */
  blocked: boolean;
  marked: boolean;
  off: boolean;
  actions: Actions;
  next(): Next;
};

function ShopRow({ item, addedBy, gone, waiting, blocked, marked, off, actions, next }: RowProps) {
  const key = nameKey(item.name);
  // An item the server does not have yet shows only that it waits: nobody has told its state.
  const status = !gone && item.id > 0 && item.tracked && item.stock !== 'have' ? item.stock : null;
  const ref = useFlash<HTMLLIElement>(actions, key);
  return (
    <li className="item" ref={ref} data-marked={marked || gone || undefined} data-gone={gone || undefined} data-waiting={waiting || undefined}>
      {!gone && (
        <button
          type="button"
          // Its area is the whole row; what else can be pressed there lies above it.
          className={`buy-button${blocked ? ' is-off' : ''}`}
          data-focus={`buy:${key}`}
          aria-label={blocked ? `خریدم، ${item.name}، تا فرستاده شدن غیرفعال است` : `خریدم، ${item.name}`}
          aria-disabled={blocked || undefined}
          onClick={(event) => (blocked ? actions.explain(SEND_FIRST) : actions.buy(item, event.detail === 0, next()))}
        >
          <CheckIcon />
        </button>
      )}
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
        {(item.note || (addedBy && !waiting)) && (
          <p className="meta">
            {addedBy && !waiting && (
              <span>
                <bdi dir="auto">{addedBy}</bdi> اضافه کرد
              </span>
            )}
            {item.note && (
              <span className="note">
                <bdi dir="auto">{item.note}</bdi>
              </span>
            )}
          </p>
        )}
        {(waiting || gone || status) && (
          <p className="item-state">
            {gone && <StatusBadge status="have" />}
            {status && <StatusBadge status={status} />}
            {waiting && <Waiting />}
          </p>
        )}
      </div>
      {!gone && (
        <RowMenu
          name={item.name}
          label="از فهرست بردار"
          off={off || (blocked && item.id < 0)}
          onPick={(keyboard) => actions.remove(item, keyboard, next())}
        />
      )}
      {!gone && <Jump actions={actions} place={`row:${key}`} />}
    </li>
  );
}

type RecentProps = {
  purchase: Purchase;
  buyer: string | undefined;
  time: string;
  waiting: boolean;
  marked: boolean;
  off: boolean;
  actions: Actions;
};

function RecentRow({ purchase, buyer, time, waiting, marked, off, actions }: RecentProps) {
  return (
    <li
      className="recent-item"
      ref={useFlash<HTMLLIElement>(actions, nameKey(purchase.itemName))}
      data-marked={marked || undefined}
      data-waiting={waiting || undefined}
    >
      <FoodMark name={purchase.itemName} />
      <div className="item-info">
        <h3>
          <bdi dir="auto">{purchase.itemName}</bdi>
        </h3>
        {waiting && (
          <p className="item-state">
            <StatusBadge status="have" />
            <Waiting />
          </p>
        )}
        <p className="meta">
          <bdi dir="auto">{buyer}</bdi>
          <span aria-hidden="true"> · </span>
          <time dateTime={new Date(purchase.boughtAt).toISOString()}>{time}</time>
        </p>
      </div>
      {/* A purchase that is not sent yet has nothing to take back on the server. */}
      {!waiting && (
        <button
          type="button"
          className={`button button-secondary button-small${off ? ' is-off' : ''}`}
          aria-label={off ? `برگردان، ${purchase.itemName}، ${NEEDS_NET}` : `خرید ${purchase.itemName} را برگردان`}
          aria-disabled={off || undefined}
          onClick={(event) => actions.undoBuy(purchase, event.detail === 0)}
        >
          برگردان
        </button>
      )}
    </li>
  );
}

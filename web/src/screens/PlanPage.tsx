// A plan while it is being cooked: what is still to buy, and the steps to tick.
import { useEffect, useRef, useState } from 'react';
import type { Plan, State } from '../../../core/api.ts';
import type { PlanNeed } from '../../../core/plan.ts';
import { type Actions, NEEDS_NET } from '../actions.tsx';
import { call } from '../api.ts';
import { Button } from '../components/Button.tsx';
import { ConfirmDialog } from '../components/ConfirmDialog.tsx';
import { DishPhoto } from '../components/DishPhoto.tsx';
import { FoodMark } from '../components/FoodMark.tsx';
import { CalendarIcon, CheckIcon, ChevronDownIcon, ChevronForwardIcon, PlayIcon, PlusIcon, WarningIcon } from '../components/icons.tsx';
import { NeedState } from '../components/NeedState.tsx';
import { LoadFailed, Placeholder } from '../components/rows.tsx';
import { Timeline } from '../components/Timeline.tsx';
import { count, fa, whenLabel } from '../format.ts';
import { useCut } from '../hooks.ts';
import { byLabel, reasonLabel, toBuyLabel } from '../meals.ts';
import { cookPlanPath, editPlanPath, newPlanPath, recipePath, TAB_PATHS } from '../route.ts';
import { dropTimers } from '../timers.ts';
import { useRead } from '../useRead.ts';

/** How often "now" moves on. */
const TICK_MS = 20_000;

type Props = {
  id: number;
  state: State | null;
  now(): number;
  timeZone: string;
  actions: Actions;
  onChanged(): void;
  /** The title of the page is known only here. */
  onTitle(title: string): void;
};

type Ending = 'cooked' | 'cancelled';

const ENDINGS = {
  cooked: {
    title: 'غذا پخته شد؟',
    text: 'هر چه در برنامه بود و مقدارش را می‌دانیم از موجودی خانه کم می‌شود، و خریدهای مانده‌ی این برنامه از فهرست خرید برداشته می‌شوند.',
    safe: 'هنوز نه',
    confirm: 'بله، پخته شد',
    done: 'نوش جان! موجودی خانه به‌روز شد.',
  },
  cancelled: {
    title: 'لغو برنامه',
    text: 'این برنامه لغو شود؟ چیزهایی که فقط برای آن به فهرست خرید رفته بودند از فهرست برداشته می‌شوند.',
    safe: 'بماند',
    confirm: 'لغو شود',
    done: 'برنامه لغو شد.',
  },
};

export function PlanPage({ id, state, now, timeZone, actions, onChanged, onTitle }: Props) {
  const page = useRead<Plan>(`/api/plans/${id}`, state?.rev);
  const cutOff = useCut() !== null;
  /** Ticks on their way to the server, shown already. */
  const [ticks, setTicks] = useState<ReadonlyMap<string, boolean>>(new Map());
  const [ending, setEnding] = useState<Ending | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [, setMinute] = useState(0);
  const opener = useRef<HTMLElement | null>(null);
  const plan = page.data;

  useEffect(() => {
    const timer = setInterval(() => setMinute((count) => count + 1), TICK_MS);
    return () => clearInterval(timer);
  }, []);
  useEffect(() => {
    if (plan) onTitle(plan.title);
  }, [plan?.title]);

  if (!plan) {
    if (page.failure?.status === 404) {
      return (
        <div className="page empty-list">
          <p className="empty-title">این برنامه پیدا نشد.</p>
        </div>
      );
    }
    return (
      <div className="page">
        {page.failure ? (
          <LoadFailed title="برنامه بار نشد" failure={page.failure} onRetry={page.reload} />
        ) : (
          <Placeholder text="در حال دریافت برنامه…" shape="home" />
        )}
      </div>
    );
  }

  const { serveAt, status, dishes, needs, tasks } = plan;
  const at = now();
  const isOpen = status === 'open';
  const isDone = (task: Plan['tasks'][number]) => ticks.get(task.key) ?? task.doneAt !== null;
  const done = tasks.filter(isDone).length;
  const buy = needs.filter((need) => need.status === 'buy').toSorted((a, b) => a.buyBy - b.buyBy);
  const unlisted = buy.filter(({ listed }) => !listed);
  const check = needs.filter((need) => need.status === 'check');
  const have = needs.filter((need) => need.status === 'have');
  const nameOf = (memberId: number | null) => state?.members.find((member) => member.id === memberId)?.name;

  async function tick(key: string, isTicked: boolean) {
    if (cutOff) return actions.explain(NEEDS_NET);
    setTicks((old) => new Map(old).set(key, isTicked));
    const result = await call<Plan>(`/api/plans/${id}/tasks`, { key, done: isTicked });
    setTicks((old) => {
      const next = new Map(old);
      next.delete(key);
      return next;
    });
    if (result.ok) return page.set(result.data);
    actions.explain(result.failure.status === 0 ? 'تیک ثبت نشد. اتصال اینترنت را بررسی کنید.' : result.failure.message);
    page.reload();
  }

  async function end() {
    if (!ending || busy) return;
    setBusy(true);
    setError('');
    const result = await call<Plan>(`/api/plans/${id}/end`, { status: ending });
    setBusy(false);
    if (!result.ok) return setError(result.failure.status === 0 ? 'ثبت تأیید نشد. اتصال اینترنت را بررسی کنید.' : result.failure.message);
    page.set(result.data);
    onChanged();
    actions.setToast({ text: ENDINGS[ending].done });
    setEnding(null);
    dropTimers(`plan/${id} `);
    location.hash = TAB_PATHS.cook;
  }

  const offline = cutOff ? () => actions.explain(NEEDS_NET) : undefined;
  const openEnding = (which: Ending) => {
    opener.current = document.activeElement as HTMLElement;
    setEnding(which);
  };

  const needRow = (need: PlanNeed) => (
    <li key={need.key} className="need">
      <FoodMark name={need.name} />
      <span className="need-text">
        <span className="need-name">{need.name}</span>
        <span className="need-amount">{[toBuyLabel(need), reasonLabel(need)].filter(Boolean).join(' · ')}</span>
        {need.status === 'buy' && (
          <span className={need.buyBy < at ? 'fact fact-warning' : 'fact'}>
            {need.buyBy < at && <WarningIcon />}
            خرید: {byLabel(need.buyBy, at, timeZone)}
          </span>
        )}
      </span>
      <NeedState status={need.status} listed={need.listed} />
    </li>
  );

  return (
    <div className="page plan-page">
      <section className="card plan-head">
        <p className="serve-at">
          <CalendarIcon />
          سر سفره: {whenLabel(serveAt, at, timeZone)}
        </p>
        <ul className="plan-dishes">
          {dishes.map(({ recipeId, name, servings }) => (
            <li key={recipeId}>
              <a className="plan-dish" href={recipePath(recipeId)}>
                <DishPhoto id={recipeId} name={name} size="thumb" />
                <span>
                  <strong>{name}</strong>
                  <span className="meta">برای {fa(servings)} نفر</span>
                </span>
                <ChevronForwardIcon />
              </a>
            </li>
          ))}
        </ul>
        {isOpen ? (
          <a className="button button-primary" href={cookPlanPath(id)}>
            <PlayIcon />
            <span>{done ? 'ادامه‌ی پخت' : 'شروع پخت طبق خط زمانی'}</span>
          </a>
        ) : (
          <>
            <p className={status === 'cooked' ? 'badge badge-have' : 'badge'}>
              {status === 'cooked' && <CheckIcon />}
              {status === 'cooked' ? 'پخته شد' : 'لغو شد'}
            </p>
            <a className="button button-secondary" href={newPlanPath({ dishes: dishes.map(({ recipeId, servings }) => ({ recipeId, servings })) })}>
              دوباره برنامه بریز
            </a>
          </>
        )}
      </section>

      {isOpen && (
        <section aria-labelledby="shopping-title">
          <div className="section-head">
            <h2 id="shopping-title">
              خرید <span className="section-note">{buy.length ? `${count(buy.length)} مانده` : 'همه چیز هست'}</span>
            </h2>
            {buy.length > 0 && (
              <a className="more-link" href={TAB_PATHS.shop}>
                فهرست خرید
                <ChevronForwardIcon />
              </a>
            )}
          </div>
          {buy.length > 0 && (
            <>
              <ul className="needs">{buy.map(needRow)}</ul>
              {unlisted.length > 0 && (
                <Button
                  variant="primary"
                  onClick={() => {
                    for (const need of unlisted) actions.add({ name: need.name, quantity: toBuyLabel(need) });
                    actions.setToast({ text: `${count(unlisted.length)} به فهرست خرید اضافه شد.` });
                  }}
                >
                  <PlusIcon />
                  <span>افزودن {count(unlisted.length)} به فهرست خرید</span>
                </Button>
              )}
            </>
          )}
          {check.length > 0 && (
            <>
              <h3>نگاهی به این‌ها بیندازید</h3>
              <ul className="needs">{check.map(needRow)}</ul>
            </>
          )}
          {have.length > 0 && (
            <details className="more-of">
              <summary>
                <ChevronDownIcon />
                {count(have.length)} در خانه هست
              </summary>
              <p>{have.map(({ name }) => name).join('، ')}</p>
            </details>
          )}
        </section>
      )}

      <section aria-labelledby="timeline-title">
        <h2 id="timeline-title">
          خط زمانی پخت{' '}
          <span className="section-note">
            {fa(done)} از {fa(tasks.length)} انجام شد
          </span>
        </h2>
        <Timeline
          tasks={tasks}
          serveAt={serveAt}
          now={at}
          timeZone={timeZone}
          single={dishes.length === 1}
          stateOf={(task) => {
            if (isDone(task)) return 'done';
            if (!isOpen || task.startsAt > at) return undefined;
            return task.endsAt > at ? 'now' : 'late';
          }}
          wrap={(task, text) => {
            const doer = task.doneAt !== null && isDone(task) ? nameOf(task.doneBy) : undefined;
            if (!isOpen) return <p>{text}</p>;
            return (
              <label className="tick">
                <input type="checkbox" checked={isDone(task)} aria-disabled={cutOff || undefined} onChange={(event) => void tick(task.key, event.target.checked)} />
                <span>
                  {text}
                  {doer && <span className="meta doer">انجام شد، {doer}</span>}
                </span>
              </label>
            );
          }}
        />
        {isOpen && (
          <p className="hint">برای مرحله‌هایی که باید سر وقت شروع شوند، ده دقیقه قبل یادآوری می‌آید؛ اگر خبرها در این دستگاه روشن باشند.</p>
        )}
      </section>

      {isOpen && (
        <div className="plan-actions">
          <Button variant="basil" offline={offline} aria-haspopup="dialog" onClick={() => openEnding('cooked')}>
            <CheckIcon />
            <span>پخته شد</span>
          </Button>
          <a className="button button-secondary" href={editPlanPath(id)}>
            تغییر برنامه
          </a>
          <Button variant="danger" offline={offline} aria-haspopup="dialog" onClick={() => openEnding('cancelled')}>
            لغو برنامه
          </Button>
        </div>
      )}
      {ending && (
        <ConfirmDialog
          title={ENDINGS[ending].title}
          text={ENDINGS[ending].text}
          safeLabel={ENDINGS[ending].safe}
          confirmLabel={error ? 'تلاش دوباره' : ENDINGS[ending].confirm}
          confirmVariant={ending === 'cooked' ? 'secondary' : 'danger-solid'}
          busyLabel="در حال ثبت…"
          busy={busy}
          error={error}
          offline={cutOff}
          opener={opener}
          onSafe={() => {
            setEnding(null);
            setError('');
          }}
          onConfirm={() => void end()}
        />
      )}
    </div>
  );
}

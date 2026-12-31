// A new plan, or a change of one: which dishes, for how many, when; then what to buy and when to start what.
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import type { PlanPreview, PlanRequest, PlanWish, RecipeCard } from '../../../core/shapes.ts';
import { nameKey } from '../../../core/normalize.ts';
import { DISHES_MAX, type PlanNeed } from '../../../core/plan.ts';
import { localDay, localTime } from '../../../core/quiet.ts';
import { RECIPE_LIMITS } from '../../../core/recipes.ts';
import { ITEM_NAME_MAX } from '../../../core/text.ts';
import { addDays, MINUTE } from '../../../core/time.ts';
import type { Actions } from '../actions.tsx';
import { useAi } from '../ai/useAi.ts';
import { AiFailed } from '../components/AiParts.tsx';
import { Button } from '../components/Button.tsx';
import { DishPhoto } from '../components/DishPhoto.tsx';
import { Select, Stepper } from '../components/fields.tsx';
import { ChevronDownIcon, PlusIcon, SearchIcon, SparkIcon, WarningIcon } from '../components/icons.tsx';
import { Notice } from '../components/Notice.tsx';
import { Timeline } from '../components/Timeline.tsx';
import { moodOf } from '../dish.ts';
import { clockLabel, count, dayName, durationLabel, fa, timeChoices, whenLabel } from '../format.ts';
import { replaceHash } from '../hooks.ts';
import type { Kitchen } from '../kitchen/kitchen.ts';
import { Refusal } from '../kitchen/refusal.ts';
import { allowReminders } from '../notify.ts';
import { byLabel, findRecipes, NO_FILTERS, nextMeal, reasonLabel, toBuyLabel } from '../meals.ts';
import { type Draft, newPlanPath, planPath } from '../route.ts';

/** The kitchen plans no further ahead: see kitchen/plans.ts. */
const DAYS_AHEAD = 60;
const FOUND_MAX = 6;
const WISH_MAX = 500;

type Props = {
  kitchen: Kitchen;
  actions: Actions;
};

/** The page of a new plan. */
export function NewPlanPage({ draft, ...props }: Props & { draft: Draft; wish: string; onWishTaken(): void }) {
  return <Editor {...props} draft={draft} replaces={null} />;
}

/** The page that changes a plan: the new one takes its place. */
export function EditPlanPage({ id, ...props }: Props & { id: number }) {
  const plan = props.kitchen.findPlan(id);
  if (!plan) {
    return (
      <div className="page empty-list">
        <p className="empty-title">این برنامه پیدا نشد.</p>
      </div>
    );
  }
  const { dishes, serveAt, status } = plan;
  if (status !== 'open') {
    return (
      <div className="page empty-list">
        <p className="empty-title">این برنامه تمام شده است و دیگر عوض نمی‌شود.</p>
        <a className="button button-secondary" href={newPlanPath({ dishes: dishes.map(({ recipeId, servings }) => ({ recipeId, servings })) })}>
          برنامه‌ی تازه با همین غذاها
        </a>
      </div>
    );
  }
  const draft: Draft = {
    dishes: dishes.map(({ recipeId, servings }) => ({ recipeId, servings })),
    day: localDay(serveAt, props.kitchen.timezone()),
    time: localTime(serveAt, props.kitchen.timezone()),
  };
  return <Editor {...props} draft={draft} replaces={id} />;
}

type EditorProps = Props & {
  draft: Draft;
  replaces: number | null;
  /** What was asked for in the sheet of the cook; it is answered at once. */
  wish?: string;
  onWishTaken?(): void;
};

function Editor({ draft, replaces, kitchen, actions, wish: brought = '', onWishTaken }: EditorProps) {
  const { now } = kitchen;
  const timeZone = kitchen.timezone();
  const ai = useAi(kitchen);
  const [usual] = useState(() => nextMeal(now(), timeZone));
  const [dishes, setDishes] = useState(draft.dishes);
  const [day, setDay] = useState(draft.day ?? usual.day);
  const [time, setTime] = useState(draft.time ?? usual.time);
  const [wish, setWish] = useState('');
  const [answer, setAnswer] = useState<PlanWish | null>(null);
  /** What the user has decided about a need, against the proposal. */
  const [picked, setPicked] = useState<ReadonlyMap<string, boolean>>(new Map());
  const today = localDay(now(), timeZone);

  const cards = kitchen.getRecipes();
  const chosen = dishes.flatMap((dish) => {
    const card = cards.find(({ id }) => id === dish.recipeId);
    return card ? [{ ...dish, card }] : [];
  });
  // A recipe that was deleted meanwhile cannot be planned.
  const valid = chosen.map(({ recipeId, servings }) => ({ recipeId, servings }));
  const wanted: PlanRequest = { dishes: valid, day, time, ...(replaces === null ? {} : { replaces }) };
  const mark = JSON.stringify(wanted);
  const sides = [...new Set(chosen.flatMap(({ card }) => card.with))]
    .filter((id) => !dishes.some(({ recipeId }) => recipeId === id))
    .flatMap((id) => cards.find((card) => card.id === id) ?? [])
    .slice(0, 5);

  // The address keeps the choices: a look at a recipe, or a reload, loses nothing.
  useEffect(() => {
    if (replaces === null) replaceHash(newPlanPath({ dishes, day, time }));
  }, [dishes, day, time]);

  const minute = Math.floor(now() / MINUTE);
  const { preview, problem } = useMemo((): { preview: PlanPreview | null; problem: string } => {
    if (!valid.length) return { preview: null, problem: '' };
    try {
      return { preview: kitchen.previewPlan(wanted), problem: '' };
    } catch (error) {
      if (error instanceof Refusal) return { preview: null, problem: error.message };
      throw error;
    }
  }, [mark, kitchen.getTables(), minute]);

  function add(recipeId: string) {
    if (dishes.length >= DISHES_MAX) return actions.explain(`هر برنامه تا ${fa(DISHES_MAX)} غذا جا دارد.`);
    // Everyone at the table eats from every dish.
    const servings = dishes[0]?.servings ?? cards.find(({ id }) => id === recipeId)?.serves ?? 4;
    setDishes([...dishes, { recipeId, servings }]);
  }

  useEffect(() => {
    if (!brought) return;
    setWish(brought);
    onWishTaken?.();
    void ask(brought);
  }, [brought]);

  async function ask(text: string) {
    if (text.trim().length < 2) return;
    const result = await ai.ask((asking, context) => asking.readWish(context, text));
    if (!result) return;
    setAnswer(result);
    if (result.dishes.length) setDishes(result.dishes.map(({ recipeId, servings }) => ({ recipeId, servings })));
    if (result.day && result.day >= today && result.day <= addDays(today, DAYS_AHEAD)) setDay(result.day);
    if (result.time) setTime(result.time);
  }

  function isPicked({ key, status }: PlanNeed): boolean {
    return picked.get(key) ?? status === 'buy';
  }

  function store() {
    if (!preview) return;
    const buy = preview.needs.filter((need) => need.status !== 'have' && isPicked(need)).map(({ key }) => key);
    const plan = actions.attempt(() => kitchen.savePlan({ ...wanted, buy }));
    if (!plan) return;
    if (kitchen.getSettings().reminders) void allowReminders();
    actions.setToast({ text: buy.length ? `برنامه ثبت شد و ${count(buy.length)} در فهرست خرید است.` : 'برنامه ثبت شد.' });
    // Back leads to where the user was before, not to this form again.
    replaceHash(planPath(plan.id));
  }

  /** The hours of the day in quarters, and the one that was asked for. */
  const times = timeChoices(time);
  const days = Array.from({ length: DAYS_AHEAD }, (_, index) => addDays(today, index));
  if (!days.includes(day)) days.unshift(day);

  return (
    <div className="page">
      {ai.connected && replaces === null && (
        <form
          className="card wish"
          onSubmit={(event) => {
            event.preventDefault();
            void ask(wish);
          }}
        >
          <label className="field-label" htmlFor="wish">
            بنویس چه می‌خواهی:
          </label>
          <textarea
            id="wish"
            rows={2}
            dir="auto"
            maxLength={WISH_MAX}
            placeholder="مثلاً فردا ساعت ۸ شب برای ۶ نفر قورمه‌سبزی و سالاد شیرازی"
            value={wish}
            onChange={(event) => setWish(event.target.value)}
          />
          <Button variant="primary" type="submit" busy={ai.busy}>
            <SparkIcon />
            <span>{ai.busy ? 'باشی دارد فکر می‌کند' : 'بچینیم!'}</span>
          </Button>
          <p className="hint">یا فرم زیر را خودتان پر کنید.</p>
          <div role="status">
            {answer?.note && <p>{answer.note}</p>}
            {answer && answer.unknown.length > 0 && (
              <p>
                در رسپی‌ها پیدا نشد: {answer.unknown.join('، ')}. می‌توانید رسپی‌اش را از صفحه‌ی غذاها اضافه کنید.
              </p>
            )}
            {answer && !answer.dishes.length && !answer.unknown.length && !answer.note && <p>غذایی در این جمله پیدا نشد.</p>}
          </div>
          {ai.problem && <AiFailed problem={ai.problem} />}
        </form>
      )}

      <section className="card" aria-labelledby="dishes-title">
        <h2 id="dishes-title">چه غذایی؟</h2>
        {chosen.length > 0 && (
          <ul className="dishes">
            {chosen.map(({ recipeId, servings, card }) => (
              <li key={recipeId} className="dish">
                <DishPhoto id={recipeId} name={card.name} course={card.course} size="thumb" />
                <span className="dish-name">
                  <strong>{card.name}</strong>
                  <span className="meta">{durationLabel(card.totalMinutes)}</span>
                </span>
                <Stepper
                  label={`${card.name} برای چند نفر`}
                  value={servings}
                  max={RECIPE_LIMITS.servings}
                  onChange={(next) => setDishes(dishes.map((dish) => (dish.recipeId === recipeId ? { recipeId, servings: next } : dish)))}
                />
                <button
                  type="button"
                  className="text-action text-danger"
                  aria-label={`برداشتن ${card.name}`}
                  onClick={() => setDishes(dishes.filter((dish) => dish.recipeId !== recipeId))}
                >
                  برداشتن
                </button>
              </li>
            ))}
          </ul>
        )}
        <DishSearch cards={cards} taken={dishes.map(({ recipeId }) => recipeId)} first={chosen.length === 0} onPick={add} />
        {sides.length > 0 && (
          <>
            <p className="meta">کنارش خوب است:</p>
            <div className="chips">
              {sides.map(({ id, name, course }) => (
                <button key={id} type="button" className="chip" data-mood={moodOf(name, course)} aria-label={`افزودن ${name}`} onClick={() => add(id)}>
                  <PlusIcon />
                  {name}
                </button>
              ))}
            </div>
          </>
        )}
      </section>

      <section className="card" aria-labelledby="when-title">
        <h2 id="when-title">کی سر سفره باشد؟</h2>
        <div className="when">
          <Select label="روز" value={day} onChange={setDay}>
            {days.map((each) => (
              <option key={each} value={each}>
                {dayName(each, today)}
              </option>
            ))}
          </Select>
          <Select label="ساعت" value={time} onChange={setTime}>
            {times.map((each) => (
              <option key={each} value={each}>
                {clockLabel(each)}
              </option>
            ))}
          </Select>
        </div>
      </section>

      {problem && (
        <div className="part">
          <Notice tone="problem">{problem}</Notice>
        </div>
      )}
      {preview && (
        <div className="preview">
          {preview.late && (
            <div className="part">
              <Notice
                tone="problem"
                action={
                  preview.soonest !== null ? (
                    <Button
                      variant="quiet"
                      onClick={() => {
                        setDay(localDay(preview.soonest!, timeZone));
                        setTime(localTime(preview.soonest!, timeZone));
                      }}
                    >
                      بگذار {whenLabel(preview.soonest, now(), timeZone)}
                    </Button>
                  ) : undefined
                }
              >
                تا این ساعت همه چیز آماده نمی‌شود.{' '}
                {preview.soonest !== null
                  ? `زودترین وقتی که می‌رسد ${whenLabel(preview.soonest, now(), timeZone)} است.`
                  : 'روز دیگری را انتخاب کنید.'}
              </Notice>
            </div>
          )}
          <Shopping
            needs={preview.needs}
            now={now()}
            timeZone={timeZone}
            isPicked={isPicked}
            onPick={(key, wanted) => setPicked(new Map(picked).set(key, wanted))}
          />
          <section className="part" aria-labelledby="timeline-title">
            <h2 id="timeline-title">خط زمانی پخت</h2>
            <Timeline tasks={preview.tasks} serveAt={preview.serveAt} now={now()} timeZone={timeZone} single={chosen.length === 1} />
          </section>
          <div className="save-bar">
            <Button variant="primary" className="wide" onClick={store}>
              {saveLabel(preview.needs.filter((need) => need.status !== 'have' && isPicked(need)).length, replaces !== null)}
            </Button>
            <p className="hint">خریدها با وقتشان به فهرست خرید می‌روند. اگر برنامه را لغو کنید از آنجا برداشته می‌شوند.</p>
          </div>
        </div>
      )}
    </div>
  );
}

function saveLabel(toBuy: number, isChange: boolean): string {
  const what = isChange ? 'ثبت تغییر' : 'ثبت برنامه';
  return toBuy ? `${what} و افزودن ${count(toBuy)} به فهرست خرید` : what;
}

type SearchProps = { cards: RecipeCard[]; taken: string[]; first: boolean; onPick(recipeId: string): void };

function DishSearch({ cards, taken, first, onPick }: SearchProps) {
  const [query, setQuery] = useState('');
  const input = useRef<HTMLInputElement>(null);
  const id = useId();
  const found = nameKey(query) ? findRecipes(cards, { ...NO_FILTERS, query }).filter((card) => !taken.includes(card.id)) : [];

  function pick(recipeId: string) {
    onPick(recipeId);
    setQuery('');
    input.current?.focus();
  }

  return (
    <div className="dish-search">
      <label className="choice" htmlFor={id}>
        <span className="choice-label">{first ? 'نام غذا را بنویسید' : 'غذای دیگری هم هست؟'}</span>
      </label>
      <div className="search-input">
        <SearchIcon />
        <input
          id={id}
          ref={input}
          type="text"
          autoComplete="off"
          dir="auto"
          placeholder="مثلاً قورمه‌سبزی"
          maxLength={ITEM_NAME_MAX}
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={(event) => {
            if (event.key !== 'Enter' || event.nativeEvent.isComposing) return;
            event.preventDefault();
            if (found[0]) pick(found[0].id);
          }}
        />
      </div>
      <p className="visually-hidden" role="status">
        {nameKey(query) ? `${fa(found.length)} غذا پیدا شد` : ''}
      </p>
      {nameKey(query) && (
        <ul className="found-dishes">
          {found.slice(0, FOUND_MAX).map((card) => (
            <li key={card.id}>
              <button type="button" onClick={() => pick(card.id)}>
                <DishPhoto id={card.id} name={card.name} course={card.course} size="small" />
                <span>
                  <strong>{card.name}</strong> <span className="meta">{durationLabel(card.totalMinutes)}</span>
                </span>
                <PlusIcon />
              </button>
            </li>
          ))}
          {found.length === 0 && <li className="hint">چنین غذایی در رسپی‌ها نیست.</li>}
        </ul>
      )}
    </div>
  );
}

type ShoppingProps = {
  needs: PlanNeed[];
  now: number;
  timeZone: string;
  isPicked(need: PlanNeed): boolean;
  onPick(key: string, wanted: boolean): void;
};

function Shopping({ needs, now, timeZone, isPicked, onPick }: ShoppingProps) {
  const buy = needs.filter(({ status }) => status === 'buy').toSorted((a, b) => a.buyBy - b.buyBy);
  const check = needs.filter(({ status }) => status === 'check');
  const have = needs.filter(({ status }) => status === 'have');
  const today = localDay(now, timeZone);

  const row = (need: PlanNeed) => (
    <li key={need.key}>
      <label className="buy-row">
        <input type="checkbox" checked={isPicked(need)} onChange={(event) => onPick(need.key, event.target.checked)} />
        <span className="buy-text">
          <span>
            <strong>{need.name}</strong> {toBuyLabel(need)}
          </span>
          <span className="meta">{[reasonLabel(need), need.listed && 'از قبل در فهرست خرید است'].filter(Boolean).join(' · ')}</span>
          {isPicked(need) && (
            <span className={need.buyBy < now ? 'fact fact-warning' : 'fact'}>
              {need.buyBy < now && <WarningIcon />}
              خرید: {byLabel(need.buyBy, now, timeZone)}
              {need.notBefore && need.notBefore > today && need.notBefore <= localDay(need.buyBy, timeZone) && `، نه زودتر از ${dayName(need.notBefore, today)}`}
            </span>
          )}
        </span>
      </label>
    </li>
  );

  return (
    <section className="part" aria-labelledby="shopping-title">
      <h2 id="shopping-title">
        خرید لازم <span className="section-note">{buy.length ? count(buy.length) : 'هیچ'}</span>
      </h2>
      {buy.length > 0 && <ul className="buy-list">{buy.map(row)}</ul>}
      {check.length > 0 && (
        <>
          <h3>نگاهی به این‌ها بیندازید</h3>
          <p className="hint">اگر ندارید تیک بزنید تا به فهرست خرید بروند.</p>
          <ul className="buy-list">{check.map(row)}</ul>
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
  );
}

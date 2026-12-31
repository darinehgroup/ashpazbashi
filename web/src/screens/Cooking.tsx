// Cooking: one step at a time in letters that can be read from a meter away, with big buttons for wet hands,
// the timers, and a screen that stays on. The steps are those of a recipe, or of a plan with several dishes.
import { type ReactNode, type Ref, useEffect, useRef, useState } from 'react';
import { amountLabel } from '../../../core/amounts.ts';
import type { PlanTask } from '../../../core/plan.ts';
import type { Recipe } from '../../../core/recipes.ts';
import { MINUTE } from '../../../core/time.ts';
import type { Actions } from '../actions.tsx';
import { Bashi } from '../components/brand.tsx';
import { Button } from '../components/Button.tsx';
import { CheckIcon, ChevronBackIcon, ChevronForwardIcon, CloseIcon, PauseIcon, PlayIcon, PotIcon, RefreshIcon, TimerIcon } from '../components/icons.tsx';
import { moodOf } from '../dish.ts';
import { countdownLabel, durationLabel, fa } from '../format.ts';
import type { Kitchen } from '../kitchen/kitchen.ts';
import { KIND_LABELS } from '../meals.ts';
import { planPath, recipePath, TAB_PATHS } from '../route.ts';
import { allowReminders, placeOfTimer } from '../notify.ts';
import { dropTimer, dropTimers, leftOf, pauseTimer, startTimer, type Timer, useTimers } from '../timers.ts';

type Step = {
  key: string;
  text: string;
  part: string;
  kind: PlanTask['kind'];
  minutes: number;
  /** What goes in at this step, with its amount: "سبزی قورمه • ۵۰۰ گرم". */
  uses: string[];
};

type Dish = { key: string; name: string; steps: Step[] };

/** Nobody needs a clock to chop an onion. */
const isTimed = ({ kind, minutes }: Step) => (kind === 'heat' || kind === 'rest') && minutes >= 1 && minutes <= 12 * 60;

function usesOf(recipe: Recipe, stepId: string, servings: number): string[] {
  const names = recipe.steps.find(({ id }) => id === stepId)?.uses ?? [];
  return names.map((name) => {
    const need = recipe.needs.find((each) => each.name === name);
    if (!need || need.amount === null || !need.unit) return name;
    return `${name} • ${amountLabel({ amount: (need.amount * servings) / recipe.serves, unit: need.unit })}`;
  });
}

type Common = { kitchen: Kitchen; heading: Ref<HTMLHeadingElement>; actions: Actions; onTitle(title: string): void };

/** Straight from a recipe: nothing is written down but the timers. */
export function CookRecipe({ kitchen, id, servings, heading, onTitle }: Omit<Common, 'actions'> & { id: string; servings: number | null }) {
  const recipe = kitchen.findRecipe(id)?.recipe;
  useEffect(() => {
    if (recipe) onTitle(`پخت ${recipe.name}`);
  }, [recipe?.name]);
  const exit = recipePath(id);
  if (!recipe) {
    return (
      <Nothing heading={heading} exit={exit}>
        <p className="empty-title">این رسپی پیدا نشد؛ شاید حذف شده باشد.</p>
      </Nothing>
    );
  }
  const dish: Dish = {
    key: '0',
    name: recipe.name,
    steps: recipe.steps.map(({ id: step, text, part, kind, minutes }) => ({
      key: `0:${step}`,
      text,
      part,
      kind,
      minutes,
      uses: usesOf(recipe, step, servings ?? recipe.serves),
    })),
  };
  return (
    <Stove
      place={`recipe/${id} `}
      title={recipe.name}
      dishes={[dish]}
      done={null}
      exit={exit}
      heading={heading}
      onDone={null}
      finish={() => <p className="hint">این پخت برنامه‌ای نداشت؛ پس چیزی از موجودی آشپزخانه کم نشد.</p>}
    />
  );
}

/** A plan: every finished step is ticked in it. */
export function CookPlan({ kitchen, id, heading, actions, onTitle }: Common & { id: number }) {
  const plan = kitchen.findPlan(id);
  useEffect(() => {
    if (plan) onTitle(`پخت ${plan.title}`);
  }, [plan?.title]);

  const exit = planPath(id);
  if (!plan || plan.status !== 'open') {
    return (
      <Nothing heading={heading} exit={exit}>
        <p className="empty-title">{plan ? 'این برنامه تمام شده است.' : 'این برنامه پیدا نشد.'}</p>
      </Nothing>
    );
  }

  const dishes = plan.dishes.map(({ recipeId, name, servings }, index): Dish => {
    const recipe = kitchen.findRecipe(recipeId)?.recipe;
    // What thaws comes first; when it serves several dishes, it stands with the first of them.
    const mine = plan.tasks.filter((task) => task.key.startsWith(`${index}:`) || (task.kind === 'thaw' && (task.dish || plan.dishes[0]!.name) === name));
    return {
      key: String(index),
      name,
      steps: mine.map((task) => ({
        key: task.key,
        text: task.text,
        part: task.part,
        kind: task.kind,
        minutes: Math.round((task.endsAt - task.startsAt) / MINUTE),
        uses: recipe ? usesOf(recipe, task.key.slice(task.key.indexOf(':') + 1), servings) : [],
      })),
    };
  });

  function end() {
    if (!actions.attempt(() => kitchen.endPlan(id, 'cooked') ?? true)) return;
    dropTimers(`plan/${id} `);
    actions.setToast({ text: 'نوش جان! موجودی خانه به‌روز شد.' });
    location.hash = TAB_PATHS.today;
  }

  return (
    <Stove
      place={`plan/${id} `}
      title={plan.title}
      dishes={dishes.filter(({ steps }) => steps.length > 0)}
      done={new Set(plan.tasks.flatMap(({ key, doneAt }) => (doneAt === null ? [] : [key])))}
      exit={exit}
      heading={heading}
      onDone={(key) => actions.attempt(() => kitchen.tickTask(id, key, true))}
      finish={() => (
        <Button variant="primary" onClick={end}>
          <CheckIcon />
          <span>پخته شد؛ از موجودی کم کن</span>
        </Button>
      )}
    />
  );
}

function Nothing({ heading, exit, children }: { heading: Ref<HTMLHeadingElement>; exit: string; children: ReactNode }) {
  return (
    <div className="stove">
      <header className="stove-head">
        <h1 className="visually-hidden" ref={heading} tabIndex={-1}>
          حالت پخت
        </h1>
        <Exit href={exit} />
      </header>
      <div className="stove-main">{children}</div>
    </div>
  );
}

function Exit({ href }: { href: string }) {
  return (
    <a className="stove-exit" href={href}>
      <CloseIcon />
      <span>خروج از پخت</span>
    </a>
  );
}

type StoveProps = {
  /** Before the ids of its timers. */
  place: string;
  title: string;
  dishes: Dish[];
  /** What is ticked in the plan; null when nothing is. */
  done: ReadonlySet<string> | null;
  exit: string;
  heading: Ref<HTMLHeadingElement>;
  onDone: ((key: string) => void) | null;
  /** What stands under "نوش جان!". */
  finish(): ReactNode;
};

function Stove({ place, title, dishes, done, exit, heading, onDone, finish }: StoveProps) {
  /** The step on screen of each dish; the first that is not done. */
  const firstOf = (dish: Dish) => {
    const index = dish.steps.findIndex(({ key }) => !done?.has(key));
    return index < 0 ? dish.steps.length - 1 : index;
  };
  const [at, setAt] = useState<Record<string, number>>(() => Object.fromEntries(dishes.map((dish) => [dish.key, firstOf(dish)])));
  const [passed, setPassed] = useState<ReadonlySet<string>>(new Set());
  const isOver = (dish: Dish) => dish.steps.every(({ key }) => passed.has(key) || done?.has(key));
  const [open, setOpen] = useState(() => (dishes.find((dish) => !isOver(dish)) ?? dishes[0])?.key ?? '');
  const [finished, setFinished] = useState(false);
  const text = useRef<HTMLParagraphElement>(null);
  const party = useRef<HTMLHeadingElement>(null);
  const timers = useTimers();
  useWakeLock();

  const dish = dishes.find(({ key }) => key === open) ?? dishes[0];
  const index = dish ? Math.min(at[dish.key] ?? 0, dish.steps.length - 1) : 0;
  const step = dish?.steps[index];
  // Read out, and seen from its beginning, after every move.
  const moved = useRef(false);
  useEffect(() => {
    if (!moved.current) return;
    (finished ? party : text).current?.focus();
    window.scrollTo(0, 0);
  }, [step?.key, finished]);

  if (!dish || !step) return null;
  const others = timers.filter(({ id }) => id !== place + step.key);
  const timer = timers.find(({ id }) => id === place + step.key);
  const isLast = index === dish.steps.length - 1;
  const nextDish = isLast ? dishes.find((other) => other !== dish && !isOver(other)) : undefined;

  function forward() {
    moved.current = true;
    if (!passed.has(step!.key) && !done?.has(step!.key)) onDone?.(step!.key);
    setPassed((old) => new Set(old).add(step!.key));
    // A clock that has rung has done its work.
    if (timer?.rung) dropTimer(timer.id);
    if (!isLast) return setAt({ ...at, [dish!.key]: index + 1 });
    if (nextDish) return setOpen(nextDish.key);
    setFinished(true);
  }

  function back() {
    moved.current = true;
    if (finished) return setFinished(false);
    if (index > 0) setAt({ ...at, [dish!.key]: index - 1 });
  }

  return (
    <div className="stove">
      <header className="stove-head">
        <h1 className="visually-hidden" ref={heading} tabIndex={-1}>
          پخت {title}
        </h1>
        <div className="stove-line">
          <Exit href={exit} />
          {!finished && (
            <span className="badge badge-saffron">
              مرحله‌ی {fa(index + 1)} از {fa(dish.steps.length)}
            </span>
          )}
        </div>
        {dishes.length > 1 && !finished && (
          <div className="stove-dishes" role="group" aria-label="غذاهای این سفره">
            {dishes.map((each) => (
              <button
                key={each.key}
                type="button"
                className="dish-tab"
                data-mood={moodOf(each.name)}
                aria-pressed={each === dish}
                onClick={() => {
                  moved.current = true;
                  setOpen(each.key);
                }}
              >
                {isOver(each) ? <CheckIcon /> : <PotIcon />}
                {each.name}
              </button>
            ))}
          </div>
        )}
      </header>

      {others.length > 0 && <OtherTimers timers={others} />}

      {finished ? (
        <div className="stove-main">
          <div className="party">
            <Bashi mood="celebrate" />
            <h2 ref={party} tabIndex={-1}>
              نوش جان!
            </h2>
            <p>{title} آماده است.</p>
            {finish()}
            <a className="button button-secondary" href={TAB_PATHS.today}>
              برگشت به امروز
            </a>
            <button type="button" className="text-action" onClick={back}>
              مرور دوباره‌ی مرحله‌ها
            </button>
          </div>
        </div>
      ) : (
        <>
          <div className="stove-main">
            <div className="progress" aria-hidden="true">
              <span style={{ inlineSize: `${((index + 1) / dish.steps.length) * 100}%` }} />
            </div>
            {step.part && <p className="step-dish">{step.part}</p>}
            <p className="stove-text" ref={text} tabIndex={-1}>
              {step.text}
            </p>
            <p className="meta">
              {durationLabel(step.minutes)} · {KIND_LABELS[step.kind]}
            </p>
            {step.uses.length > 0 && (
              <div className="stove-uses">
                <h2>مواد همین مرحله:</h2>
                <ul>
                  {step.uses.map((use) => (
                    <li key={use}>{use}</li>
                  ))}
                </ul>
              </div>
            )}
            {isTimed(step) && <Clock id={place + step.key} label={`${dish.name}، مرحله‌ی ${fa(index + 1)}`} total={step.minutes * MINUTE} timer={timer} />}
          </div>
          <footer className="stove-foot">
            <button type="button" className="button button-secondary button-cook" aria-disabled={index === 0 || undefined} onClick={back}>
              <ChevronBackIcon />
              <span>قبلی</span>
            </button>
            <button type="button" className="button button-basil button-cook" onClick={forward}>
              <span>{!isLast ? 'مرحله‌ی بعد' : nextDish ? `حالا ${nextDish.name}` : 'تمام شد!'}</span>
              <ChevronForwardIcon />
            </button>
          </footer>
        </>
      )}
    </div>
  );
}

const RADIUS = 46;
const ROUND = 2 * Math.PI * RADIUS;

const clock = (milliseconds: number) => {
  const seconds = Math.ceil(milliseconds / 1000);
  // Hours and minutes for what takes long; the seconds of three hours tell nothing.
  return seconds >= 3600 ? `${fa(Math.floor(seconds / 3600))}:${countdownLabel(seconds % 3600)}` : countdownLabel(seconds);
};

function Clock({ id, label, total, timer }: { id: string; label: string; total: number; timer: Timer | undefined }) {
  const left = timer ? leftOf(timer) : total;
  const running = timer !== undefined && timer.endsAt !== null && !timer.rung;
  function toggle() {
    if (running) return pauseTimer(id);
    startTimer(id, label, total);
    // So that the phone can ring while the app is closed.
    void allowReminders();
  }
  return (
    <section className="timer" aria-label="تایمر این مرحله" data-state={timer?.rung ? 'rung' : running ? 'running' : undefined}>
      <div className="timer-ring" role="timer" aria-live="off">
        <svg viewBox="0 0 100 100" aria-hidden="true" focusable="false">
          <circle cx="50" cy="50" r={RADIUS} />
          <circle cx="50" cy="50" r={RADIUS} className="timer-left" strokeDasharray={ROUND} strokeDashoffset={ROUND * (1 - left / total)} />
        </svg>
        <span>{clock(left)}</span>
      </div>
      <div className="timer-side">
        <h2>{timer?.rung ? 'وقتش تمام شد!' : 'تایمر این مرحله'}</h2>
        <div className="timer-buttons">
          {timer?.rung ? (
            <Button variant="primary" onClick={() => dropTimer(id)}>
              <CheckIcon />
              <span>دیدم</span>
            </Button>
          ) : (
            <Button variant="primary" onClick={toggle}>
              {running ? <PauseIcon /> : <PlayIcon />}
              <span>{running ? 'نگه‌دار' : timer ? 'ادامه' : 'شروع'}</span>
            </Button>
          )}
          {timer && !timer.rung && (
            <button type="button" className="icon-button" aria-label="از نو" onClick={() => dropTimer(id)}>
              <RefreshIcon />
            </button>
          )}
        </div>
      </div>
    </section>
  );
}

/** The clocks of other steps, always in sight; also shown over the other pages, see Shell.tsx. */
export function OtherTimers({ timers, linked }: { timers: readonly Timer[]; linked?: boolean }) {
  return (
    <ul className="other-timers" aria-label="تایمرهای دیگر">
      {timers.map((timer) => (
        <li key={timer.id} className="mini-timer" data-state={timer.rung ? 'rung' : undefined}>
          <TimerIcon />
          {linked ? <a href={placeOfTimer(timer.id)}>{timer.label}</a> : <span>{timer.label}</span>}
          <strong>{timer.rung ? 'تمام شد' : clock(leftOf(timer))}</strong>
          <button type="button" aria-label={`برداشتن تایمر ${timer.label}`} onClick={() => dropTimer(timer.id)}>
            <CloseIcon />
          </button>
        </li>
      ))}
    </ul>
  );
}

/** Dough on the fingers and a dark screen do not go together. */
function useWakeLock() {
  useEffect(() => {
    let lock: WakeLockSentinel | undefined;
    let gone = false;
    async function hold() {
      if (document.visibilityState !== 'visible') return;
      try {
        lock = await navigator.wakeLock.request('screen');
        if (gone) await lock.release();
      } catch {
        // Not in every browser, and not with an empty battery.
      }
    }
    void hold();
    document.addEventListener('visibilitychange', hold);
    return () => {
      gone = true;
      document.removeEventListener('visibilitychange', hold);
      void lock?.release().catch(() => {});
    };
  }, []);
}

// The first page: the next meal, one good idea, what has to be used first, and the ways into the recipes.
import { type ReactNode, useEffect, useState } from 'react';
import type { Item, PlanCard, Plans, RecipeCard, Recipes, State } from '../../../core/api.ts';
import { nameKey } from '../../../core/normalize.ts';
import { localTime } from '../../../core/quiet.ts';
import { DAY } from '../../../core/time.ts';
import { Bashi } from '../components/brand.tsx';
import { DishPhoto } from '../components/DishPhoto.tsx';
import { FoodMark } from '../components/FoodMark.tsx';
import { CalendarIcon, ChevronForwardIcon, ClockIcon, PlayIcon, PotIcon, RefreshIcon, SparkIcon, TickIcon, WarningIcon } from '../components/icons.tsx';
import { MissingBadge } from '../components/MissingBadge.tsx';
import { LoadFailed, Placeholder } from '../components/rows.tsx';
import { countdownLabel, durationLabel, expiryLabel, fa, whenLabel } from '../format.ts';
import { expiring } from '../lots.ts';
import { type Filters, findRecipes, NO_FILTERS } from '../meals.ts';
import { cookRecipePath, itemPath, newPlanPath, planPath, recipePath, TAB_PATHS } from '../route.ts';
import { useRead } from '../useRead.ts';

const EXPIRING_SHOWN = 3;
/** The ideas of a day are chosen from this many of the best. */
const IDEAS = 12;

type Props = {
  state: State | null;
  /** Of the member who reads it. */
  name: string;
  now(): number;
  timeZone: string;
  today: string;
  /** Opens the recipes with these filters. */
  onFind(filters: Filters): void;
};

export function Today({ state, name, now, timeZone, today, onFind }: Props) {
  const rev = state?.rev;
  const plans = useRead<Plans>('/api/plans', rev);
  const recipes = useRead<Recipes>('/api/recipes', rev);
  const cards = recipes.data?.recipes ?? [];
  const next = plans.data?.plans.find(({ status }) => status === 'open');
  const first = expiring(state?.items ?? [], today).slice(0, EXPIRING_SHOWN);

  return (
    <div className="page today">
      <div className="hello">
        <Bashi />
        <div>
          <p className="hello-title">
            {greeting(Number(localTime(now(), timeZone).slice(0, 2)))} <bdi dir="auto">{name}</bdi>!
          </p>
          <p>{news(next, first[0]?.item, state)}</p>
        </div>
      </div>

      {next && <PlanBanner plan={next} now={now} timeZone={timeZone} />}

      {recipes.failure && <LoadFailed title="غذاها بار نشدند" failure={recipes.failure} onRetry={recipes.reload} />}
      {!recipes.data && !recipes.failure && <Placeholder text="باشی دارد فکر می‌کند چی بپزیم…" shape="dish" />}
      {cards.length > 0 && <Idea cards={cards} today={today} />}

      {first.length > 0 && (
        <section aria-labelledby="first-title" className="use-first">
          <div className="section-head">
            <h2 id="first-title">زودتر مصرف کنید</h2>
            <a className="more-link" href={TAB_PATHS.home}>
              آشپزخانه
              <ChevronForwardIcon />
            </a>
          </div>
          <ul className="expiring">
            {first.map(({ item, day }) => (
              <Expiring key={item.id} item={item} day={day} today={today} cards={cards} />
            ))}
          </ul>
        </section>
      )}

      {cards.length > 0 && <Collections cards={cards} onFind={onFind} />}
    </div>
  );
}

function greeting(hour: number): string {
  if (hour >= 5 && hour < 11) return 'صبح بخیر';
  if (hour >= 11 && hour < 15) return 'ظهر بخیر';
  return hour >= 15 && hour < 19 ? 'عصر بخیر' : 'شب بخیر';
}

/** One line about what matters most today. */
function news(plan: PlanCard | undefined, expiring: Item | undefined, state: State | null): string {
  if (plan && plan.toBuy > 0) return `برای «${plan.title}» هنوز ${fa(plan.toBuy)} خرید مانده است.`;
  if (plan) return `«${plan.title}» در راه است؛ همه چیز آماده است.`;
  if (expiring) return `${expiring.name} منتظر است؛ امروز بپزیمش؟`;
  const toBuy = state?.items.filter(({ wanted }) => wanted).length ?? 0;
  return toBuy ? `${fa(toBuy)} قلم در فهرست خرید مانده؛ امروز چی بپزیم؟` : 'امروز بوی چه غذایی در خانه بپیچد؟';
}

/** How long until the next step, minute by minute. */
function PlanBanner({ plan, now, timeZone }: { plan: PlanCard; now(): number; timeZone: string }) {
  const [, setTick] = useState(0);
  useEffect(() => {
    const timer = setInterval(() => setTick((count) => count + 1), 10_000);
    return () => clearInterval(timer);
  }, []);
  const at = now();
  const { id, title, serveAt, next } = plan;
  const left = next ? next.startsAt - at : 0;
  return (
    <a className="plan-banner" href={planPath(id)}>
      <span className="banner-text">
        <span className="banner-when">
          <CalendarIcon />
          سر سفره: {whenLabel(serveAt, at, timeZone)}
        </span>
        <strong>{title}</strong>
        {next && <span className="banner-next">{next.text}</span>}
      </span>
      {next && (
        <span className="banner-count">
          {left <= 0 ? (
            'وقتش است'
          ) : left < DAY ? (
            <>
              <span>{countdownLabel(Math.ceil(left / 60_000))}</span>
              <small>تا شروع</small>
            </>
          ) : (
            <>
              <span>{fa(Math.floor(left / DAY))} روز</span>
              <small>تا شروع</small>
            </>
          )}
        </span>
      )}
    </a>
  );
}

/** Best first: it saves something from spoiling, then the least shopping. Another one every day. */
function ideasFor(cards: readonly RecipeCard[]): RecipeCard[] {
  const mains = cards.filter(({ course }) => course === 'main' || course === 'soup');
  return (mains.length ? mains : [...cards])
    .toSorted((a, b) => b.rescues.length - a.rescues.length || a.missing - b.missing || a.name.localeCompare(b.name, 'fa'))
    .slice(0, IDEAS);
}

function Idea({ cards, today }: { cards: readonly RecipeCard[]; today: string }) {
  const [skipped, setSkipped] = useState(0);
  const ideas = ideasFor(cards);
  const best = ideas[0]!;
  // As long as something has to be saved, or nothing has to be bought, only such dishes take turns.
  const same = ideas.filter(({ rescues, missing }) => rescues.length === best.rescues.length && missing === best.missing);
  const turn = Math.floor(Date.parse(today) / DAY);
  const pool = skipped ? ideas : same;
  const card = pool[(turn + skipped) % pool.length]!;
  const { id, name, about, course, totalMinutes, rescues } = card;
  return (
    <article className="hero-dish" aria-labelledby="idea-title">
      <a className="hero-photo" href={recipePath(id)} tabIndex={-1} aria-hidden="true">
        <DishPhoto id={id} name={name} course={course} />
      </a>
      <div className="hero-text">
        <p className="badges">
          <MissingBadge missing={card.missing} />
          <span className="badge">
            <ClockIcon />
            {durationLabel(totalMinutes)}
          </span>
          {rescues.length > 0 && (
            <span className="badge badge-low">
              <WarningIcon />
              {rescues.slice(0, 2).join(' و ')} را مصرف می‌کند
            </span>
          )}
        </p>
        <h2 id="idea-title" className="hero-title" aria-live="polite">
          {name}
        </h2>
        {about && <p className="hero-about">{about}</p>}
        <div className="hero-actions">
          <a className="button button-primary" href={cookRecipePath(id)}>
            <PlayIcon />
            <span>بپزیم</span>
          </a>
          <a className="button button-secondary" href={recipePath(id)}>
            دیدن رسپی
          </a>
          <button type="button" className="icon-button" aria-label="یک پیشنهاد دیگر" onClick={() => setSkipped(skipped + 1)}>
            <RefreshIcon />
          </button>
        </div>
      </div>
    </article>
  );
}

function Expiring({ item, day, today, cards }: { item: Item; day: string; today: string; cards: readonly RecipeCard[] }) {
  const key = nameKey(item.name);
  const dish = cards.filter(({ rescues }) => rescues.some((name) => nameKey(name) === key)).toSorted((a, b) => a.missing - b.missing)[0];
  return (
    <li className="expiring-card">
      <FoodMark name={item.name} />
      <span className="expiring-text">
        <a href={itemPath(item.id)}>
          <strong>
            <bdi dir="auto">{item.name}</bdi>
          </strong>
        </a>
        <span>{expiryLabel(day, today)}</span>
        {dish && <span>با آن بپز: {dish.name}</span>}
      </span>
      {dish && (
        <a className="button button-saffron button-small" href={recipePath(dish.id)} aria-label={`دیدن رسپی ${dish.name}`}>
          ببین
        </a>
      )}
    </li>
  );
}

const COLLECTIONS: { title: string; mood: string; icon: ReactNode; filters: Partial<Filters> }[] = [
  { title: 'زیر نیم ساعت', mood: 'fast', icon: <ClockIcon />, filters: { time: '30' } },
  { title: 'بدون خرید', mood: 'khoresh', icon: <TickIcon />, filters: { ready: true } },
  { title: 'مهمانی', mood: 'feast', icon: <SparkIcon />, filters: { group: 'feast' } },
  { title: 'غذای مامان‌پز', mood: 'polo', icon: <PotIcon />, filters: { cuisine: 'iranian', style: 'traditional', course: 'main' } },
];

function Collections({ cards, onFind }: { cards: readonly RecipeCard[]; onFind(filters: Filters): void }) {
  return (
    <section aria-labelledby="collections-title">
      <div className="section-head">
        <h2 id="collections-title">مجموعه‌ها</h2>
        <a className="more-link" href={newPlanPath()}>
          چیدن سفره
          <ChevronForwardIcon />
        </a>
      </div>
      <div className="collections">
        {COLLECTIONS.map(({ title, mood, icon, filters }) => {
          const all = { ...NO_FILTERS, ...filters };
          return (
            <button key={title} type="button" className="collection" data-mood={mood} onClick={() => onFind(all)}>
              {icon}
              <span>
                <strong>{title}</strong>
                <span>{fa(findRecipes(cards, all).length)} غذا</span>
              </span>
            </button>
          );
        })}
      </div>
    </section>
  );
}

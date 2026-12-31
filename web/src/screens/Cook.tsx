// The tab of the dishes: the meals that are planned, and the recipe bank.
import { type ReactNode, useEffect, useRef, useState } from 'react';
import type { PlanCard, Plans, RecipeCard, Recipes } from '../../../core/api.ts';
import {
  COURSE_LABELS,
  CUISINE_LABELS,
  KEEPING_LABELS,
  LEVEL_LABELS,
  PROTEIN_LABELS,
  STYLE_LABELS,
  TASTE_LABELS,
  TIME_LABELS,
} from '../../../core/recipes.ts';
import { ITEM_NAME_MAX } from '../../../core/text.ts';
import { Bashi } from '../components/brand.tsx';
import { DishPhoto } from '../components/DishPhoto.tsx';
import { options, Select } from '../components/fields.tsx';
import {
  BasketIcon,
  CalendarIcon,
  CheckIcon,
  ChevronDownIcon,
  ChevronForwardIcon,
  ClockIcon,
  FilterIcon,
  PotIcon,
  SearchIcon,
  TickIcon,
  WarningIcon,
} from '../components/icons.tsx';
import { MissingBadge } from '../components/MissingBadge.tsx';
import { LoadFailed, Placeholder } from '../components/rows.tsx';
import { moodOf } from '../dish.ts';
import { durationLabel, fa, whenLabel } from '../format.ts';
import { byLabel, filterCount, type Filters, findRecipes, type Group, GROUP_LABELS, NO_FILTERS } from '../meals.ts';
import { newPlanPath, planPath, recipePath } from '../route.ts';
import { useRead } from '../useRead.ts';

type Props = {
  rev: number | undefined;
  now: number;
  timeZone: string;
  /** They outlive this page, so that coming back from a recipe finds the same list. */
  filters: Filters;
  onFilters(filters: Filters): void;
  /** The recipe that was just left; the focus goes back to it. */
  from: string | null;
};

export function Cook({ rev, now, timeZone, filters, onFilters, from }: Props) {
  const plans = useRead<Plans>('/api/plans', rev);
  const recipes = useRead<Recipes>('/api/recipes', rev);
  const all = plans.data?.plans ?? [];
  const open = all.filter(({ status }) => status === 'open');
  const over = all.filter(({ status }) => status !== 'open');

  return (
    <div className="page">
      <section aria-labelledby="plans-title">
        <div className="section-head">
          <h2 id="plans-title">برنامه‌ی پخت</h2>
          <a className="button button-saffron button-small" href={newPlanPath()}>
            <CalendarIcon />
            <span>برنامه‌ی تازه</span>
          </a>
        </div>
        {plans.failure && <LoadFailed title="برنامه‌ها بار نشدند" failure={plans.failure} onRetry={plans.reload} />}
        {plans.data && open.length === 0 && (
          <p className="hint">بگویید چه غذایی را برای چه ساعتی می‌خواهید؛ خرید و وقت شروع هر مرحله حساب می‌شود.</p>
        )}
        {open.length > 0 && (
          <ul className="plans">
            {open.map((plan) => (
              <PlanRow key={plan.id} plan={plan} now={now} timeZone={timeZone} />
            ))}
          </ul>
        )}
        {over.length > 0 && (
          <details className="more-of">
            <summary>
              <ChevronDownIcon />
              برنامه‌های قبلی
            </summary>
            <ul className="plans">
              {over.map((plan) => (
                <PlanRow key={plan.id} plan={plan} now={now} timeZone={timeZone} />
              ))}
            </ul>
          </details>
        )}
      </section>

      <section aria-labelledby="recipes-title">
        <h2 id="recipes-title">رسپی‌ها</h2>
        {recipes.failure && <LoadFailed title="رسپی‌ها بار نشدند" failure={recipes.failure} onRetry={recipes.reload} />}
        {!recipes.data && !recipes.failure && <Placeholder text="در حال دریافت رسپی‌ها…" shape="dish" />}
        {recipes.data && <Bank recipes={recipes.data.recipes} filters={filters} onFilters={onFilters} from={from} />}
      </section>
    </div>
  );
}

const STATUS = { open: '', cooked: 'پخته شد', cancelled: 'لغو شد' };

function PlanRow({ plan, now, timeZone }: { plan: PlanCard; now: number; timeZone: string }) {
  const { id, title, serveAt, status, dishes, toBuy, buyBy, next } = plan;
  const isLate = buyBy !== null && buyBy < now;
  return (
    <li>
      <a className="plan-row" data-status={status} href={planPath(id)}>
        <DishPhoto id={dishes[0]?.recipeId ?? null} name={dishes[0]?.name ?? title} size="thumb" />
        <span className="plan-lines">
          <strong>{title}</strong>
          <span className="meta">
            {whenLabel(serveAt, now, timeZone)}
            {status !== 'open' && ` · ${STATUS[status]}`}
          </span>
          {toBuy > 0 && buyBy !== null && (
            <span className={isLate ? 'fact fact-warning' : 'fact'}>
              {isLate ? <WarningIcon /> : <BasketIcon />}
              {fa(toBuy)} خرید مانده، {isLate ? 'وقتش گذشته' : byLabel(buyBy, now, timeZone)}
            </span>
          )}
          {next && (
            <span className="fact">
              <PotIcon />
              <span>
                {whenLabel(next.startsAt, now, timeZone)}: {next.text}
              </span>
            </span>
          )}
        </span>
        <ChevronForwardIcon />
      </a>
    </li>
  );
}

type BankProps = { recipes: RecipeCard[]; filters: Filters; onFilters(filters: Filters): void; from: string | null };

/** More rows than this at once only make the page slow; the search finds the rest. */
const STEP = 30;

function Bank({ recipes, filters, onFilters, from }: BankProps) {
  const [open, setOpen] = useState(filterCount(filters) > 0);
  const list = useRef<HTMLUListElement>(null);
  const found = findRecipes(recipes, filters);
  // The one that was just left has to be there again.
  const [shown, setShown] = useState(() => Math.max(STEP, found.findIndex(({ id }) => id === from) + 1));
  const [spoken, setSpoken] = useState('');
  const change = (part: Partial<Filters>) => {
    onFilters({ ...filters, ...part });
    setShown(STEP);
  };
  const inUse = filterCount(filters);
  const isFiltered = inUse > 0 || filters.group !== '' || filters.query !== '' || filters.ready || filters.rescue || filters.own;

  useEffect(() => {
    const row = from && list.current?.querySelector<HTMLElement>(`[data-recipe="${from}"]`);
    if (!row) return;
    row.focus({ preventScroll: true });
    row.scrollIntoView({ block: 'center' });
  }, []);

  // Spoken after a pause, not at every letter.
  useEffect(() => {
    if (!isFiltered) return setSpoken('');
    const timer = setTimeout(() => setSpoken(found.length ? `${fa(found.length)} غذا پیدا شد` : 'غذایی با این مشخصات نیست'), 700);
    return () => clearTimeout(timer);
  }, [filters]);

  const select = <K extends keyof Filters>(key: K, label: string, any: string, labels: ReactNode) => (
    <Select label={label} value={String(filters[key])} onChange={(value) => change({ [key]: value })}>
      <option value="">{any}</option>
      {labels}
    </Select>
  );
  const chip = (label: string, isOn: boolean, onClick: () => void, mood?: string, icon?: ReactNode) => (
    <button type="button" className="chip" data-mood={mood} aria-pressed={isOn} onClick={onClick}>
      {isOn ? <CheckIcon /> : icon}
      {label}
    </button>
  );
  const toggle = (key: 'ready' | 'rescue' | 'own', label: string, mood?: string, icon?: ReactNode) =>
    chip(label, filters[key], () => change({ [key]: !filters[key] }), mood, icon);
  const group = (key: Group, mood: string) =>
    chip(GROUP_LABELS[key], filters.group === key, () => change({ group: filters.group === key ? '' : key }), mood);

  return (
    <>
      <label className="visually-hidden" htmlFor="recipe-search">
        جست‌وجو در رسپی‌ها
      </label>
      <div className="search-input">
        <SearchIcon />
        <input
          id="recipe-search"
          type="text"
          autoComplete="off"
          enterKeyHint="search"
          dir="auto"
          placeholder="نام غذا یا ماده، مثلاً بادمجان"
          maxLength={ITEM_NAME_MAX}
          value={filters.query}
          onChange={(event) => change({ query: event.target.value })}
        />
      </div>
      <div className="chip-row" role="group" aria-label="دسته‌ی غذا">
        {toggle('ready', 'همه را داری', 'khoresh', <TickIcon />)}
        {recipes.some(({ rescues }) => rescues.length > 0) && toggle('rescue', 'نزدیک انقضا', 'warning', <WarningIcon />)}
        {group('rice', 'polo')}
        {chip('زیر نیم ساعت', filters.time === '30', () => change({ time: filters.time === '30' ? '' : '30' }), 'fast')}
        {group('fresh', 'salad')}
        {group('feast', 'feast')}
        {recipes.some(({ own }) => own) && toggle('own', 'رسپی‌های خودمان')}
      </div>
      <div className="found-line">
        <button type="button" className="text-action filter-toggle" aria-expanded={open} onClick={() => setOpen(!open)}>
          <FilterIcon />
          فیلترها{inUse > 0 && ` (${fa(inUse)})`}
        </button>
        <p className="section-note">{fa(found.length)} غذا</p>
        {isFiltered && (
          <button type="button" className="text-action" onClick={() => change({ ...NO_FILTERS, sort: filters.sort })}>
            پاک کردن فیلترها
          </button>
        )}
      </div>
      {open && (
        <div className="filters">
          {select('taste', 'ذائقه و طعم', 'هر طعمی', options(TASTE_LABELS))}
          {select('time', 'زمان آماده شدن', 'هر قدر', options(TIME_LABELS))}
          {select('keeping', 'ماندگاری', 'فرقی ندارد', options(KEEPING_LABELS))}
          {select('cuisine', 'آشپزی', 'همه‌جا', options(CUISINE_LABELS))}
          {select('style', 'سبک', 'سنتی و مدرن', options(STYLE_LABELS))}
          {select('course', 'نوع', 'همه', options(COURSE_LABELS))}
          {select('protein', 'گوشت', 'فرقی ندارد', options(PROTEIN_LABELS))}
          {select('level', 'سختی', 'فرقی ندارد', options(LEVEL_LABELS))}
          <Select label="ترتیب" value={filters.sort} onChange={(sort) => change({ sort: sort as Filters['sort'] })}>
            {options({ usual: 'کمترین خرید', quick: 'سریع‌ترین', name: 'نام' })}
          </Select>
        </div>
      )}
      <p className="visually-hidden" role="status">
        {spoken}
      </p>
      {found.length === 0 && (
        <div className="empty-list">
          <Bashi mood="thinking" />
          <p className="empty-title">غذایی با این مشخصات نیست</p>
          <p className="hint">یکی از فیلترها را بردارید، یا رسپی خودتان را اضافه کنید.</p>
        </div>
      )}
      <ul className="recipes" ref={list}>
        {found.slice(0, shown).map((card, index) => (
          <RecipeRow key={card.id} card={card} featured={index === 0} />
        ))}
      </ul>
      {found.length > shown && (
        <button type="button" className="button button-secondary wide" onClick={() => setShown(shown + STEP)}>
          نمایش بیشتر
        </button>
      )}
    </>
  );
}

/** The first one, with the least to buy, is the largest. */
function RecipeRow({ card, featured }: { card: RecipeCard; featured: boolean }) {
  const { id, name, course, totalMinutes, missing, rescues, own } = card;
  return (
    <li className={featured ? 'featured' : undefined}>
      <a className="recipe-row" href={recipePath(id)} data-recipe={id} data-mood={featured ? moodOf(name, course) : undefined}>
        <DishPhoto id={id} name={name} course={course} />
        <span className="recipe-info">
          <strong>{name}</strong>
          <span className="recipe-time">
            <ClockIcon />
            {durationLabel(totalMinutes)}
            {own && ' · رسپی خودمان'}
          </span>
          <MissingBadge missing={missing} />
          {rescues.length > 0 && (
            <span className="badge badge-low badge-wrap">
              <WarningIcon />
              {rescues.slice(0, 2).join('، ')} را مصرف می‌کند
            </span>
          )}
        </span>
      </a>
    </li>
  );
}

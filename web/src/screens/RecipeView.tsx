// One recipe: what goes in and what of it is at home, the steps, and the way to a plan.
import { type ReactNode, type Ref, useEffect, useRef, useState } from 'react';
import type { Item, RecipePage } from '../../../core/shapes.ts';
import { amountLabel } from '../../../core/amounts.ts';
import { stockOf } from '../../../core/plan.ts';
import {
  COURSE_LABELS,
  CUISINE_LABELS,
  LEVEL_LABELS,
  PROTEIN_LABELS,
  type Recipe,
  RECIPE_LIMITS,
  STYLE_LABELS,
  TASTE_LABELS,
} from '../../../core/recipes.ts';
import type { Actions } from '../actions.tsx';
import { Bashi } from '../components/brand.tsx';
import { ConfirmDialog } from '../components/ConfirmDialog.tsx';
import { DishPhoto } from '../components/DishPhoto.tsx';
import { Stepper } from '../components/fields.tsx';
import { FoodMark } from '../components/FoodMark.tsx';
import { CalendarIcon, CheckIcon, ClockIcon, EditIcon, FlameIcon, FreezerIcon, PlayIcon, PlusIcon, TrashIcon } from '../components/icons.tsx';
import { MissingBadge } from '../components/MissingBadge.tsx';
import { NeedState } from '../components/NeedState.tsx';
import { moodOf } from '../dish.ts';
import { durationLabel, fa } from '../format.ts';
import type { Kitchen } from '../kitchen/kitchen.ts';
import { KIND_LABELS } from '../meals.ts';
import { cookRecipePath, newPlanPath, TAB_PATHS } from '../route.ts';

type Props = {
  id: string;
  kitchen: Kitchen;
  actions: Actions;
  /** This page has its own header: the picture, with the way back on it and the title under it. */
  heading: Ref<HTMLHeadingElement>;
  back: ReactNode;
  /** The title of the page is known only here. */
  onTitle(title: string): void;
};

export function RecipeView({ id, kitchen, actions, heading, back, onTitle }: Props) {
  const page = kitchen.findRecipe(id);
  const name = page?.recipe.name;
  useEffect(() => {
    if (name) onTitle(name);
  }, [name]);
  if (!page) {
    return (
      <>
        <header className="topbar topbar-sub">
          {back}
          <div className="topbar-title">
            <h1 ref={heading} tabIndex={-1}>
              رسپی
            </h1>
          </div>
        </header>
        <div className="page">
          <div className="empty-list">
            <Bashi mood="oops" />
            <p className="empty-title">این رسپی پیدا نشد؛ شاید حذف شده باشد.</p>
          </div>
        </div>
      </>
    );
  }
  return <Loaded page={page} kitchen={kitchen} items={kitchen.getState().items} actions={actions} heading={heading} back={back} />;
}

type LoadedProps = Pick<Props, 'kitchen' | 'actions' | 'heading' | 'back'> & { page: RecipePage; items: Item[] };

function Loaded({ page, kitchen, items, actions, heading, back }: LoadedProps) {
  const { recipe, own, handsMinutes, totalMinutes } = page;
  const [servings, setServings] = useState(recipe.serves);
  const [sides, setSides] = useState<string[]>([]);
  const [asking, setAsking] = useState(false);
  const opener = useRef<HTMLButtonElement>(null);

  const needs = recipe.needs.map((need) => ({
    ...need,
    amount: need.amount === null ? null : (need.amount * servings) / recipe.serves,
  }));
  const stock = stockOf({ needs }, items, kitchen.today());
  const dishes = [recipe.id, ...sides].map((recipeId) => ({ recipeId, servings }));

  function remove() {
    kitchen.deleteRecipe(recipe.id);
    actions.setToast({ text: 'رسپی حذف شد.' });
    location.hash = TAB_PATHS.cook;
  }

  const missing = stock.filter(({ status }) => status === 'buy').length;

  return (
    <>
      <header className="recipe-hero">
        <div className="recipe-nav">
          {back}
          {own && (
            <button
              type="button"
              className="round-button"
              ref={opener}
              aria-label="حذف این رسپی"
              aria-haspopup="dialog"
              onClick={() => setAsking(true)}
            >
              <TrashIcon />
            </button>
          )}
        </div>
        <DishPhoto id={recipe.id} name={recipe.name} course={recipe.course} />
      </header>

      <div className="page recipe">
        <section className="recipe-head">
          <p className="badges">
            <MissingBadge missing={missing} />
            {recipe.tastes.length > 0 && <span className="badge">ذائقه: {recipe.tastes.map((taste) => TASTE_LABELS[taste]).join(' و ')}</span>}
          </p>
          <h1 ref={heading} tabIndex={-1}>
            {recipe.name}
          </h1>
          {recipe.about && <p className="recipe-about">{recipe.about}</p>}
          <p className="meta">
            {[
              own ? 'رسپی خودم' : '',
              `${CUISINE_LABELS[recipe.cuisine]} ${STYLE_LABELS[recipe.style]}`,
              COURSE_LABELS[recipe.course],
              PROTEIN_LABELS[recipe.protein],
            ]
              .filter(Boolean)
              .join(' · ')}
          </p>
          <dl className="facts">
            <div>
              <ClockIcon />
              <dt>از شروع تا سفره</dt>
              <dd>{durationLabel(totalMinutes)}</dd>
            </div>
            <div>
              <EditIcon />
              <dt>کار دستی</dt>
              <dd>{durationLabel(handsMinutes)}</dd>
            </div>
            <div>
              <FlameIcon />
              <dt>سختی</dt>
              <dd>{LEVEL_LABELS[recipe.level]}</dd>
            </div>
            <div>
              <FreezerIcon />
              <dt>ماندگاری</dt>
              <dd>{keepsLabel(recipe)}</dd>
            </div>
          </dl>
        </section>

        <section aria-labelledby="needs-title">
          <div className="section-head">
            <h2 id="needs-title">مواد لازم</h2>
            <Stepper label="برای چند نفر" value={servings} max={RECIPE_LIMITS.servings} onChange={setServings} />
          </div>
          <ul className="needs">
            {needs.map(({ name, amount, unit, optional }, index) => (
              <li key={name} className="need">
                <FoodMark name={name} />
                <span className="need-text">
                  <span className="need-name">
                    {name}
                    {optional && <span className="meta"> (دلخواه)</span>}
                  </span>
                  <span className="need-amount">{amount !== null && unit ? amountLabel({ amount, unit }) : 'به دلخواه'}</span>
                </span>
                <NeedState status={stock[index]!.status} listed={stock[index]!.listed} />
              </li>
            ))}
          </ul>
        </section>

        <section aria-labelledby="steps-title">
          <h2 id="steps-title">مراحل پخت</h2>
          <ol className="recipe-steps">
            {recipe.steps.map((step) => (
              <li key={step.id}>
                <div>
                  {step.part && <p className="step-dish">{step.part}</p>}
                  <p className="step-text">{step.text}</p>
                  <p className="meta">
                    {durationLabel(step.minutes)} · {KIND_LABELS[step.kind]}
                  </p>
                </div>
              </li>
            ))}
          </ol>
        </section>

        {page.with.length > 0 && (
          <section aria-labelledby="with-title">
            <h2 id="with-title">کنارش چه بپزیم؟</h2>
            <p className="hint">هر کدام را بزنید، با همین غذا به برنامه می‌رود.</p>
            <div className="chips">
              {page.with.map(({ id, name }) => {
                const isOn = sides.includes(id);
                return (
                  <button
                    key={id}
                    type="button"
                    className="chip"
                    data-mood={moodOf(name, 'side')}
                    aria-pressed={isOn}
                    onClick={() => setSides(isOn ? sides.filter((other) => other !== id) : [...sides, id])}
                  >
                    {isOn ? <CheckIcon /> : <PlusIcon />}
                    {name}
                  </button>
                );
              })}
            </div>
          </section>
        )}
      </div>

      <div className="sticky-actions">
        <a className="button button-primary" href={cookRecipePath(recipe.id, servings === recipe.serves ? undefined : servings)}>
          <PlayIcon />
          <span>شروع پخت</span>
        </a>
        <a className="button button-saffron" href={newPlanPath({ dishes })}>
          <CalendarIcon />
          <span>برای بعد بچین</span>
        </a>
      </div>

      {asking && (
        <ConfirmDialog
          title="حذف رسپی"
          text={`«${recipe.name}» از رسپی‌ها حذف شود؟ برنامه‌هایی که با آن چیده‌اید می‌مانند.`}
          safeLabel="بماند"
          confirmLabel="حذف شود"
          opener={opener}
          onSafe={() => setAsking(false)}
          onConfirm={remove}
        />
      )}
    </>
  );
}

function keepsLabel({ keeps }: Recipe): string {
  const parts = [
    keeps.fridge > 0 && `${fa(keeps.fridge)} روز در یخچال`,
    keeps.freezer > 0 && (keeps.freezer >= 60 ? `${fa(Math.round(keeps.freezer / 30))} ماه در فریزر` : `${fa(keeps.freezer)} روز در فریزر`),
  ].filter(Boolean);
  return parts.length ? parts.join('، ') : 'همان وقت خورده شود';
}

// One recipe: what goes in and what of it is at home, the steps, and the way to a plan.
import { useEffect, useRef, useState } from 'react';
import type { Item, RecipePage } from '../../../core/api.ts';
import { amountLabel } from '../../../core/amounts.ts';
import { type HomeItem, stockOf } from '../../../core/plan.ts';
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
import { type Actions, NEEDS_NET } from '../actions.tsx';
import { call } from '../api.ts';
import { Button } from '../components/Button.tsx';
import { ConfirmDialog } from '../components/ConfirmDialog.tsx';
import { Stepper } from '../components/fields.tsx';
import { CheckIcon, ClockIcon, TrashIcon } from '../components/icons.tsx';
import { NeedState } from '../components/NeedState.tsx';
import { LoadFailed, Placeholder } from '../components/rows.tsx';
import { durationLabel, fa } from '../format.ts';
import { useCut } from '../hooks.ts';
import { KIND_LABELS } from '../meals.ts';
import { newPlanPath, TAB_PATHS } from '../route.ts';
import { useRead } from '../useRead.ts';

type Props = {
  id: string;
  rev: number | undefined;
  items: Item[];
  today: string;
  actions: Actions;
  /** The title of the page is known only here. */
  onTitle(title: string): void;
};

export function RecipeView({ id, rev, items, today, actions, onTitle }: Props) {
  const page = useRead<RecipePage>(`/api/recipes/${id}`, rev);
  const name = page.data?.recipe.name;
  useEffect(() => {
    if (name) onTitle(name);
  }, [name]);
  if (page.failure?.status === 404) {
    return (
      <div className="paper empty-list">
        <p className="empty-title">این رسپی پیدا نشد؛ شاید حذف شده باشد.</p>
      </div>
    );
  }
  if (!page.data) {
    return (
      <div className="paper kitchen">
        {page.failure ? (
          <LoadFailed title="رسپی بار نشد" failure={page.failure} onRetry={page.reload} />
        ) : (
          <Placeholder text="در حال دریافت رسپی…" shape="home" />
        )}
      </div>
    );
  }
  return <Loaded page={page.data} items={items} today={today} actions={actions} />;
}

function Loaded({ page, items, today, actions }: { page: RecipePage; items: Item[]; today: string; actions: Actions }) {
  const { recipe, own, handsMinutes, totalMinutes } = page;
  const cutOff = useCut() !== null;
  const [servings, setServings] = useState(recipe.serves);
  const [sides, setSides] = useState<string[]>([]);
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const opener = useRef<HTMLButtonElement>(null);

  const needs = recipe.needs.map((need) => ({
    ...need,
    amount: need.amount === null ? null : (need.amount * servings) / recipe.serves,
  }));
  const home: HomeItem[] = items.map(({ lots = [], ...item }) => ({ ...item, lots }));
  const stock = stockOf({ needs }, home, today);
  const dishes = [recipe.id, ...sides].map((recipeId) => ({ recipeId, servings }));

  async function remove() {
    setBusy(true);
    setError('');
    const result = await call(`/api/recipes/${recipe.id}`, {}, 'DELETE');
    setBusy(false);
    if (!result.ok) return setError(result.failure.status === 0 ? 'حذف تأیید نشد. اتصال را بررسی کنید.' : result.failure.message);
    actions.setToast({ text: 'رسپی حذف شد.' });
    location.hash = TAB_PATHS.cook;
  }

  return (
    <div className="paper kitchen">
      <section className="part">
        {recipe.about && <p>{recipe.about}</p>}
        <p className="meta">
          {[
            own ? 'رسپی خودمان' : '',
            `${CUISINE_LABELS[recipe.cuisine]} ${STYLE_LABELS[recipe.style]}`,
            COURSE_LABELS[recipe.course],
            PROTEIN_LABELS[recipe.protein],
            ...recipe.tastes.map((taste) => TASTE_LABELS[taste]),
          ]
            .filter(Boolean)
            .join(' · ')}
        </p>
        <dl className="facts">
          <div>
            <dt>از شروع تا سفره</dt>
            <dd>{durationLabel(totalMinutes)}</dd>
          </div>
          <div>
            <dt>کار دستی</dt>
            <dd>{durationLabel(handsMinutes)}</dd>
          </div>
          <div>
            <dt>سختی</dt>
            <dd>{LEVEL_LABELS[recipe.level]}</dd>
          </div>
          <div>
            <dt>ماندگاری</dt>
            <dd>{keepsLabel(recipe)}</dd>
          </div>
        </dl>
      </section>

      <section className="part" aria-labelledby="needs-title">
        <div className="part-head">
          <h2 id="needs-title">مواد لازم</h2>
          <Stepper label="برای چند نفر" value={servings} max={RECIPE_LIMITS.servings} onChange={setServings} />
        </div>
        <ul className="needs">
          {needs.map(({ name, amount, unit, optional }, index) => (
            <li key={name} className="need">
              <span className="need-name">
                {name}
                {optional && <span className="meta"> (دلخواه)</span>}
              </span>
              <span className="need-amount">{amount !== null && unit ? amountLabel({ amount, unit }) : 'به دلخواه'}</span>
              <NeedState status={stock[index]!.status} listed={stock[index]!.listed} />
            </li>
          ))}
        </ul>
      </section>

      <section className="part" aria-labelledby="plan-title">
        <h2 id="plan-title">برای کی؟</h2>
        {page.with.length > 0 && (
          <>
            <p>کنارش این‌ها را هم بپزید:</p>
            <div className="chips">
              {page.with.map(({ id, name }) => {
                const isOn = sides.includes(id);
                return (
                  <button
                    key={id}
                    type="button"
                    className="chip"
                    aria-pressed={isOn}
                    onClick={() => setSides(isOn ? sides.filter((other) => other !== id) : [...sides, id])}
                  >
                    {isOn && <CheckIcon />}
                    {name}
                  </button>
                );
              })}
            </div>
          </>
        )}
        <a className="button button-primary" href={newPlanPath({ dishes })}>
          <ClockIcon />
          <span>برنامه‌ریزی برای روز و ساعت پخت</span>
        </a>
      </section>

      <section className="part" aria-labelledby="steps-title">
        <h2 id="steps-title">طرز تهیه</h2>
        <ol className="recipe-steps">
          {recipe.steps.map((step) => (
            <li key={step.id}>
              <div>
                {step.part && <p className="step-dish">{step.part}</p>}
                <p>{step.text}</p>
                <p className="meta">
                  {durationLabel(step.minutes)} · {KIND_LABELS[step.kind]}
                </p>
              </div>
            </li>
          ))}
        </ol>
      </section>

      {own && (
        <section className="part">
          <Button
            variant="danger"
            ref={opener}
            aria-haspopup="dialog"
            offline={cutOff ? () => actions.explain(NEEDS_NET) : undefined}
            onClick={() => setAsking(true)}
          >
            <TrashIcon />
            <span>حذف این رسپی</span>
          </Button>
        </section>
      )}
      {asking && (
        <ConfirmDialog
          title="حذف رسپی"
          text={`«${recipe.name}» از رسپی‌های خانه حذف شود؟ برنامه‌هایی که با آن چیده‌اید می‌مانند.`}
          safeLabel="بماند"
          confirmLabel={error ? 'تلاش دوباره' : 'حذف شود'}
          busyLabel="در حال حذف…"
          busy={busy}
          error={error}
          offline={cutOff}
          opener={opener}
          onSafe={() => {
            setAsking(false);
            setError('');
          }}
          onConfirm={() => void remove()}
        />
      )}
    </div>
  );
}

function keepsLabel({ keeps }: Recipe): string {
  const parts = [
    keeps.fridge > 0 && `${fa(keeps.fridge)} روز در یخچال`,
    keeps.freezer > 0 && (keeps.freezer >= 60 ? `${fa(Math.round(keeps.freezer / 30))} ماه در فریزر` : `${fa(keeps.freezer)} روز در فریزر`),
  ].filter(Boolean);
  return parts.length ? parts.join('، ') : 'همان وقت خورده شود';
}

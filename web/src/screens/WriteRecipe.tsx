// A recipe of the home: written down by the AI from a wish or a pasted text, or by hand, and always looked at.
import { type FormEvent, useEffect, useRef, useState } from 'react';
import type { RecipeDraft, RecipeInput } from '../../../core/api.ts';
import { foodOf } from '../../../core/foods.ts';
import { displayName, nameKey } from '../../../core/normalize.ts';
import type { Unit } from '../../../core/amounts.ts';
import {
  COURSE_LABELS,
  CUISINE_LABELS,
  LEVEL_LABELS,
  PROTEIN_LABELS,
  RECIPE_LIMITS as LIMITS,
  type StepKind,
  STYLE_LABELS,
  type Taste,
  TASTE_LABELS,
  TASTES,
} from '../../../core/recipes.ts';
import { ITEM_NAME_MAX } from '../../../core/text.ts';
import { type Actions, NEEDS_NET } from '../actions.tsx';
import { call } from '../api.ts';
import { Button } from '../components/Button.tsx';
import { DishPhoto } from '../components/DishPhoto.tsx';
import { ConfirmDialog } from '../components/ConfirmDialog.tsx';
import { AmountField, options, readNumber, Select, Stepper, writeNumber } from '../components/fields.tsx';
import { CheckIcon, PlusIcon, SparkIcon } from '../components/icons.tsx';
import { Notice } from '../components/Notice.tsx';
import { TextField } from '../components/TextField.tsx';
import { fa } from '../format.ts';
import { useCut, useLeaveGuard } from '../hooks.ts';
import { KIND_LABELS } from '../meals.ts';
import { recipePath } from '../route.ts';
import { uuid } from '../store.ts';
import { useAi } from '../useAi.ts';

const WISH_MAX = 6000;

type NeedRow = { id: string; name: string; amount: string; unit: Unit; optional: boolean };
type StepRow = RecipeInput['steps'][number] & { minutesText: string };
type Head = Omit<RecipeInput, 'needs' | 'steps' | 'keeps' | 'waits'> & { about: string; fridge: string; freezer: string; waits: number };

const EMPTY: Head = {
  name: '',
  about: '',
  cuisine: 'iranian',
  style: 'traditional',
  course: 'main',
  tastes: [],
  protein: 'none',
  level: 'easy',
  serves: 4,
  fridge: '۲',
  freezer: '',
  waits: 20,
};

const newNeed = (): NeedRow => ({ id: uuid(), name: '', amount: '', unit: 'g', optional: false });
const newStep = (after: string[]): StepRow => ({ id: uuid().slice(0, 8), kind: 'hands', minutes: 10, minutesText: '۱۰', text: '', after, uses: [] });

/** Every step after the ones it waits for, so that the form can call them the earlier ones. */
function inOrder(steps: RecipeInput['steps']): RecipeInput['steps'] {
  const sorted: RecipeInput['steps'] = [];
  let left = steps;
  while (left.length) {
    const next = left.find(({ after }) => after.every((id) => sorted.some((done) => done.id === id))) ?? left[0]!;
    sorted.push(next);
    left = left.filter((step) => step !== next);
  }
  return sorted;
}

type Props = { actions: Actions; onStored(): void };

export function WriteRecipe({ actions, onStored }: Props) {
  const cutOff = useCut() !== null;
  const ai = useAi();
  const [wish, setWish] = useState('');
  const [head, setHead] = useState(EMPTY);
  const [needs, setNeeds] = useState<NeedRow[]>(() => [newNeed()]);
  const [steps, setSteps] = useState<StepRow[]>(() => [newStep([])]);
  const [written, setWritten] = useState(false);
  const [touched, setTouched] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [stored, setStored] = useState<string | null>(null);
  const [leaving, setLeaving] = useState<(() => void) | null>(null);
  const opener = useRef<HTMLElement | null>(null);
  const review = useRef<HTMLHeadingElement>(null);
  const offline = cutOff ? () => actions.explain(NEEDS_NET) : undefined;

  useLeaveGuard(touched && stored === null, (leave) => {
    opener.current = document.activeElement as HTMLElement;
    setLeaving(() => leave);
  });
  // Only once the guard above is gone.
  useEffect(() => {
    if (stored) location.hash = recipePath(stored);
  }, [stored]);

  const changeHead = (part: Partial<Head>) => {
    setHead({ ...head, ...part });
    setTouched(true);
  };
  const changeNeed = (id: string, part: Partial<NeedRow>) => {
    setNeeds(needs.map((need) => (need.id === id ? { ...need, ...part } : need)));
    setTouched(true);
  };
  const changeStep = (id: string, part: Partial<StepRow>) => {
    setSteps(steps.map((step) => (step.id === id ? { ...step, ...part } : step)));
    setTouched(true);
  };

  async function ask(event: FormEvent) {
    event.preventDefault();
    if (offline) return offline();
    if (wish.trim().length < 2) return;
    const draft = await ai.ask<RecipeDraft>('/api/recipes/write', { text: wish });
    if (!draft) return;
    const { needs, steps, keeps, about = '', ...rest } = draft.recipe;
    setHead({ ...rest, about, fridge: writeNumber(keeps.fridge || null), freezer: writeNumber(keeps.freezer || null) });
    setNeeds(needs.map((need) => ({ id: uuid(), name: need.name, amount: writeNumber(need.amount), unit: need.unit ?? 'g', optional: need.optional })));
    setSteps(inOrder(steps).map((step) => ({ ...step, minutesText: writeNumber(step.minutes) })));
    setWritten(true);
    setTouched(true);
    review.current?.focus();
  }

  function removeStep(gone: StepRow) {
    // What came after it now comes after what was before it.
    const bridge = (after: string[]) => [...new Set(after.flatMap((id) => (id === gone.id ? gone.after : [id])))];
    setSteps(steps.filter((step) => step !== gone).map((step) => ({ ...step, after: bridge(step.after) })));
    setTouched(true);
  }

  /** What is wrong with the form in words, or the recipe to send. */
  function read(): string | RecipeInput {
    const wanted = needs.filter(({ name }) => displayName(name));
    const written = steps.filter(({ text }) => text.trim());
    if (!displayName(head.name)) return 'نام غذا را بنویسید.';
    if (!wanted.length) return 'دست‌کم یک ماده‌ی لازم بنویسید.';
    if (wanted.some(({ amount }) => Number.isNaN(readNumber(amount)))) return 'مقدار بعضی مواد عدد نیست.';
    if (!written.length || written.length < steps.length) return 'متن همه‌ی مرحله‌ها را بنویسید، یا مرحله‌ی خالی را بردارید.';
    const minutes = written.map(({ minutesText }) => Math.round(readNumber(minutesText) ?? Number.NaN));
    if (minutes.some((each) => !(each >= 1 && each <= LIMITS.minutes))) return 'مدت هر مرحله را به دقیقه و با عدد بنویسید.';
    const fridge = readNumber(head.fridge) ?? 0;
    const freezer = readNumber(head.freezer) ?? 0;
    if (!Number.isInteger(fridge) || !Number.isInteger(freezer) || fridge > 60 || freezer > 365) {
      return 'ماندگاری را به روز و با عدد درست بنویسید؛ یخچال تا ۶۰ و فریزر تا ۳۶۵ روز.';
    }
    const seen = new Set<string>();
    const { fridge: _, freezer: __, ...rest } = head;
    return {
      ...rest,
      keeps: { fridge, freezer },
      needs: wanted.map(({ name, amount, unit, optional }) => {
        const number = readNumber(amount);
        return { name: displayName(name), amount: number, unit: number === null ? null : unit, optional };
      }),
      steps: written.map(({ minutesText: _, ...step }, index) => {
        // The step that names an ingredient first is where it has to be there.
        const named = wanted.map(({ name }) => displayName(name)).filter((name) => nameKey(step.text).includes(nameKey(name)));
        const uses = (step.uses.length ? step.uses : named).filter((name) => !seen.has(nameKey(name)));
        for (const name of uses) seen.add(nameKey(name));
        return { ...step, minutes: minutes[index]!, uses };
      }),
    };
  }

  async function store(event: FormEvent) {
    event.preventDefault();
    if (busy || offline) return offline?.();
    const recipe = read();
    if (typeof recipe === 'string') return setError(recipe);
    setBusy(true);
    setError('');
    const result = await call<{ id: string }>('/api/recipes', recipe);
    setBusy(false);
    if (!result.ok) {
      return setError(result.failure.status === 0 ? 'ثبت تأیید نشد. اتصال اینترنت را بررسی کنید.' : result.failure.message);
    }
    onStored();
    actions.setToast({ text: 'رسپی به رسپی‌های خانه اضافه شد.' });
    setStored(result.data.id);
  }

  return (
    <div className="page">
      {ai.configured && (
        <form className="card wish" onSubmit={(event) => void ask(event)}>
          <label className="field-label" htmlFor="recipe-wish">
            نام غذا، توضیح، یا متن یک رسپی
          </label>
          <textarea
            id="recipe-wish"
            rows={4}
            dir="auto"
            maxLength={WISH_MAX}
            placeholder="مثلاً ته‌چین مرغ برای ۴ نفر، یا رسپی‌ای که از جایی کپی کرده‌اید"
            value={wish}
            onChange={(event) => setWish(event.target.value)}
          />
          <Button variant="primary" type="submit" busy={ai.busy} offline={offline} inactive={ai.left === 0}>
            <SparkIcon />
            <span>{ai.busy ? 'در حال نوشتن رسپی' : 'هوش مصنوعی بنویسد'}</span>
          </Button>
          <p className="hint">
            {ai.left === 0
              ? 'سهم امروز خانه از هوش مصنوعی تمام شده است؛ فرم زیر بدون آن هم کار می‌کند.'
              : 'تا دو دقیقه طول می‌کشد. نتیجه در فرم زیر می‌آید و تا نبینید ثبت نمی‌شود.'}
          </p>
          {ai.error && <Notice tone="problem">{ai.error}</Notice>}
        </form>
      )}

      <form className="write-form" onSubmit={(event) => void store(event)} noValidate>
        <section className="card">
          <h2 ref={review} tabIndex={-1}>
            {written ? 'رسپی را ببینید و درست کنید' : 'مشخصات غذا'}
          </h2>
          <div className="write-photo">
            <DishPhoto id={null} name={head.name} course={head.course} />
          </div>
          <TextField label="نام غذا" dir="auto" autoComplete="off" maxLength={ITEM_NAME_MAX} value={head.name} onChange={(event) => changeHead({ name: event.target.value })} />
          <TextField label="توضیح کوتاه" dir="auto" autoComplete="off" maxLength={LIMITS.about} value={head.about} onChange={(event) => changeHead({ about: event.target.value })} />
          <div className="filters">
            <Select label="آشپزی" value={head.cuisine} onChange={(cuisine) => changeHead({ cuisine: cuisine as Head['cuisine'] })}>
              {options(CUISINE_LABELS)}
            </Select>
            <Select label="سبک" value={head.style} onChange={(style) => changeHead({ style: style as Head['style'] })}>
              {options(STYLE_LABELS)}
            </Select>
            <Select label="نوع" value={head.course} onChange={(course) => changeHead({ course: course as Head['course'] })}>
              {options(COURSE_LABELS)}
            </Select>
            <Select label="گوشت" value={head.protein} onChange={(protein) => changeHead({ protein: protein as Head['protein'] })}>
              {options(PROTEIN_LABELS)}
            </Select>
            <Select label="سختی" value={head.level} onChange={(level) => changeHead({ level: level as Head['level'] })}>
              {options(LEVEL_LABELS)}
            </Select>
            <NumberField label="چند روز در یخچال می‌ماند" value={head.fridge} onChange={(fridge) => changeHead({ fridge })} />
            <NumberField label="چند روز در فریزر می‌ماند" value={head.freezer} onChange={(freezer) => changeHead({ freezer })} />
          </div>
          <div role="group" aria-label="ذائقه و طعم">
            <p className="choice-label">ذائقه و طعم</p>
            <div className="chips">
              {TASTES.map((taste: Taste) => {
                const isOn = head.tastes.includes(taste);
                return (
                  <button
                    key={taste}
                    type="button"
                    className="chip"
                    aria-pressed={isOn}
                    onClick={() => changeHead({ tastes: isOn ? head.tastes.filter((other) => other !== taste) : [...head.tastes, taste] })}
                  >
                    {isOn && <CheckIcon />}
                    {TASTE_LABELS[taste]}
                  </button>
                );
              })}
            </div>
          </div>
        </section>

        <section className="part" aria-labelledby="write-needs">
          <div className="part-head">
            <h2 id="write-needs">مواد لازم</h2>
            <Stepper label="این مقدارها برای چند نفر است" value={head.serves} max={LIMITS.servings} onChange={(serves) => changeHead({ serves })} />
          </div>
          <ul className="entries">
            {needs.map((need, index) => (
              <li key={need.id} className="entry entry-fields" role="group" aria-label={`ماده‌ی ${fa(index + 1)}`}>
                <label className="choice">
                  <span className="choice-label">نام</span>
                  <input
                    type="text"
                    dir="auto"
                    autoComplete="off"
                    maxLength={ITEM_NAME_MAX}
                    value={need.name}
                    onChange={(event) => changeNeed(need.id, { name: event.target.value })}
                    onBlur={() => need.amount === '' && need.name && changeNeed(need.id, { unit: foodOf(need.name)?.unit ?? need.unit })}
                  />
                </label>
                <AmountField text={need.amount} unit={need.unit} onChange={({ text = need.amount, unit = need.unit }) => changeNeed(need.id, { amount: text, unit })} />
                <div className="entry-foot">
                  <label className="check">
                    <input type="checkbox" checked={need.optional} onChange={(event) => changeNeed(need.id, { optional: event.target.checked })} />
                    بدون این هم می‌شود
                  </label>
                  {needs.length > 1 && (
                    <button type="button" className="text-action text-danger" aria-label={`برداشتن ماده‌ی ${fa(index + 1)}`} onClick={() => setNeeds(needs.filter((other) => other !== need))}>
                      برداشتن
                    </button>
                  )}
                </div>
              </li>
            ))}
          </ul>
          {needs.length < LIMITS.needs && (
            <Button variant="secondary" onClick={() => setNeeds([...needs, newNeed()])}>
              <PlusIcon />
              <span>ماده‌ی بعدی</span>
            </Button>
          )}
        </section>

        <section className="part" aria-labelledby="write-steps">
          <h2 id="write-steps">مرحله‌ها</h2>
          <p className="hint">مدت و ترتیب مرحله‌ها لازم است تا برنامه‌ی پخت بگوید هر کدام کی شروع شود.</p>
          <ol className="entries">
            {steps.map((step, index) => (
              <li key={step.id} className="entry entry-fields" aria-label={`مرحله‌ی ${fa(index + 1)}`}>
                <label className="choice">
                  <span className="choice-label">مرحله‌ی {fa(index + 1)}</span>
                  <textarea rows={2} dir="auto" maxLength={LIMITS.text} value={step.text} onChange={(event) => changeStep(step.id, { text: event.target.value })} />
                </label>
                <div className="filters">
                  <NumberField label="چند دقیقه" value={step.minutesText} onChange={(minutesText) => changeStep(step.id, { minutesText })} />
                  <Select label="چه جور کاری" value={step.kind} onChange={(kind) => changeStep(step.id, { kind: kind as StepKind })}>
                    {options({ hands: KIND_LABELS.hands, heat: KIND_LABELS.heat, rest: KIND_LABELS.rest })}
                  </Select>
                  <Order step={step} earlier={steps.slice(0, index)} onChange={(after) => changeStep(step.id, { after })} />
                </div>
                {steps.length > 1 && (
                  <button type="button" className="text-action text-danger" aria-label={`برداشتن مرحله‌ی ${fa(index + 1)}`} onClick={() => removeStep(step)}>
                    برداشتن
                  </button>
                )}
              </li>
            ))}
          </ol>
          {steps.length < LIMITS.steps && (
            <Button variant="secondary" onClick={() => setSteps([...steps, newStep([steps.at(-1)!.id])])}>
              <PlusIcon />
              <span>مرحله‌ی بعدی</span>
            </Button>
          )}
        </section>

        <div className="save-bar">
          {error && <Notice tone="problem">{error}</Notice>}
          <Button variant="primary" type="submit" className="wide" busy={busy} offline={offline}>
            {busy ? 'در حال ثبت' : 'ثبت رسپی'}
          </Button>
        </div>
      </form>

      {leaving && (
        <ConfirmDialog
          title="رسپی ثبت نشده است"
          text="اگر بروید، چیزهایی که نوشته‌اید پاک می‌شود."
          safeLabel="می‌مانم"
          confirmLabel="پاک شود"
          busyLabel=""
          busy={false}
          error=""
          opener={opener}
          onSafe={() => setLeaving(null)}
          onConfirm={() => {
            setLeaving(null);
            leaving();
          }}
        />
      )}
    </div>
  );
}

function NumberField({ label, value, onChange }: { label: string; value: string; onChange(value: string): void }) {
  return (
    <label className="choice">
      <span className="choice-label">{label}</span>
      <input type="text" inputMode="numeric" autoComplete="off" maxLength={5} value={value} onChange={(event) => onChange(event.target.value)} />
    </label>
  );
}

/** After which steps this one starts: one of them, all of them, or what the AI has put together. */
function Order({ step, earlier, onChange }: { step: StepRow; earlier: StepRow[]; onChange(after: string[]): void }) {
  const now = step.after.join(' ');
  const choices = new Map([['', 'از همان اول']]);
  earlier.forEach(({ id }, index) => choices.set(id, `بعد از مرحله‌ی ${fa(index + 1)}`));
  if (earlier.length > 1) choices.set(earlier.map(({ id }) => id).join(' '), 'بعد از همه‌ی قبلی‌ها');
  if (!choices.has(now)) {
    const numbers = step.after.map((id) => fa(earlier.findIndex((other) => other.id === id) + 1));
    choices.set(now, `بعد از مرحله‌های ${numbers.join(' و ')}`);
  }
  return (
    <Select label="کی شروع شود" value={now} onChange={(value) => onChange(value ? value.split(' ') : [])}>
      {[...choices].map(([value, label]) => (
        <option key={value} value={value}>
          {label}
        </option>
      ))}
    </Select>
  );
}

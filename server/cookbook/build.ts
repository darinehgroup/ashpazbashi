// A short way to write recipes down. In the text of a step, {name} marks a need that the step touches
// first, and {name|words} shows other words for it.
import type { Unit } from '../../core/amounts.ts';
import type { Course, Cuisine, Level, Need, Protein, Recipe, Step, StepKind, Style, Taste } from '../../core/recipes.ts';

type NeedLine = [name: string, amount?: number, unit?: Unit, optional?: 'optional'];

type StepOptions = {
  /** By default the number of the step. */
  id?: string;
  /** By default the step before it; [] for one that can start at any time. */
  after?: string[];
  part?: string;
  oven?: boolean;
};

type StepLine = StepOptions & { kind: StepKind; minutes: number; line: string };

type Lines = {
  about: string;
  kind: [Cuisine, Style, Course];
  tastes: Taste[];
  protein: Protein;
  level: Level;
  serves: number;
  /** Days in the fridge and in the freezer. */
  keeps: [fridge: number, freezer: number];
  waits: number;
  with?: string[];
  needs: NeedLine[];
  steps: StepLine[];
};

const step = (kind: StepKind) => (minutes: number, line: string, options: StepOptions = {}): StepLine => ({
  kind,
  minutes,
  line,
  ...options,
});

export const hands = step('hands');
export const heat = step('heat');
export const rest = step('rest');

const MARK = /\{([^{}|]+)(?:\|([^{}]+))?\}/g;

export function recipe(id: string, name: string, lines: Lines): Recipe {
  const [cuisine, style, course] = lines.kind;
  const ids = lines.steps.map((line, index) => line.id ?? String(index + 1));
  return {
    id,
    name,
    about: lines.about,
    cuisine,
    style,
    course,
    tastes: lines.tastes,
    protein: lines.protein,
    level: lines.level,
    serves: lines.serves,
    keeps: { fridge: lines.keeps[0], freezer: lines.keeps[1] },
    waits: lines.waits,
    with: lines.with ?? [],
    needs: lines.needs.map(
      ([need, amount, unit, optional]): Need => ({
        name: need,
        amount: amount ?? null,
        unit: unit ?? null,
        optional: optional !== undefined,
      }),
    ),
    steps: lines.steps.map(({ kind, minutes, line, after, part = '', oven = false }, index): Step => {
      const before = ids[index - 1];
      return {
        id: ids[index]!,
        kind,
        minutes,
        text: line.replace(MARK, (_, need: string, words?: string) => words ?? need),
        after: after ?? (before === undefined ? [] : [before]),
        part,
        uses: [...line.matchAll(MARK)].map((match) => match[1]!),
        oven,
      };
    }),
  };
}

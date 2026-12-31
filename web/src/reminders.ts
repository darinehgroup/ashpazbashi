// What the phone has to remind of, and when. No DOM here, so node:test can run it.
import { isQuiet, localDay, localTime } from '../../core/quiet.ts';
import { addDays, fromLocal, HOUR, MINUTE } from '../../core/time.ts';
import type { Settings } from '../../core/shapes.ts';
import type { ItemRow, PlanRow } from './kitchen/db.ts';
import { planPath, TAB_PATHS } from './route.ts';

/** place: what it is about; a newer reminder of the same place takes the place of the old one. */
export type Reminder = { place: string; at: number; title: string; body: string; hash: string };

const STEP_AHEAD = 10 * MINUTE;
const SHOPPING_AHEAD = 2 * HOUR;
/** A phone takes only so many; the later ones follow when the app is opened again. */
const REMINDERS_MAX = 60;
const DISHES_SHOWN = 3;
const STEPS_SHOWN = 3;
const NAMES_SHOWN = 5;

type Input = { plans: readonly PlanRow[]; items: readonly ItemRow[]; settings: Settings; now: number; timezone: string };

const persianDigits = (text: string) => text.replace(/\d/g, (digit) => String.fromCharCode(0x6f0 + Number(digit)));

/** Everything that is still to come, the next one first. */
export function remindersOf({ plans, items, settings, now, timezone }: Input): Reminder[] {
  if (!settings.reminders) return [];
  const clock = (at: number) => persianDigits(localTime(at, timezone));
  const reminders: Reminder[] = [];
  for (const { id, title, status, tasks, shopping } of plans) {
    if (status !== 'open') continue;
    // Whoever planned this cooks at that hour, so these do not wait for the end of the night.
    for (const [startsAt, steps] of Map.groupBy(tasks.filter(({ remind, doneAt }) => remind && doneAt === null), (task) => task.startsAt)) {
      const dishes = [...new Set(steps.map(({ dish }) => dish).filter(Boolean))].slice(0, DISHES_SHOWN);
      reminders.push({
        place: `plan ${id} step ${startsAt}`,
        at: startsAt - STEP_AHEAD,
        title: dishes.length ? `وقت آشپزی · ${dishes.join('، ')}` : 'وقت آشپزی',
        body: steps.slice(0, STEPS_SHOWN).map(({ text }) => `${clock(startsAt)} · ${text}`).join('\n'),
        hash: planPath(id),
      });
    }

    let open = shopping
      .flatMap(({ itemId, wantId, buyBy }) => {
        const item = items.find((each) => each.id === itemId && each.state.wantId === wantId);
        return item ? [{ name: item.name, buyBy }] : [];
      })
      .sort((a, b) => a.buyBy - b.buyBy);
    while (open.length) {
      const { buyBy } = open[0]!;
      // One walk to the shop for what is needed at about the same time.
      const names = open.filter((other) => other.buyBy < buyBy + SHOPPING_AHEAD).map(({ name }) => name);
      const more = names.length - NAMES_SHOWN;
      const rest = more > 0 ? ` و ${more.toLocaleString('fa-IR')} قلم دیگر` : '';
      reminders.push({
        place: `plan ${id} shopping ${buyBy}`,
        at: awake(buyBy - SHOPPING_AHEAD, buyBy, settings, timezone),
        title: `خرید تا ساعت ${clock(buyBy)}`,
        body: `لازم: ${names.slice(0, NAMES_SHOWN).join('، ')}${rest}\nبرای ${title}`,
        hash: TAB_PATHS.shop,
      });
      open = open.slice(names.length);
    }
  }
  return reminders
    .filter(({ at }) => at > now)
    .sort((a, b) => a.at - b.at)
    .slice(0, REMINDERS_MAX);
}

/** In the night it waits for the morning, unless that would be too late. */
function awake(at: number, deadline: number, { night }: Settings, timezone: string): number {
  if (!isQuiet(at, timezone, night.from, night.to)) return at;
  const day = localDay(at, timezone);
  const today = fromLocal(day, night.to, timezone);
  const end = today >= at ? today : fromLocal(addDays(day, 1), night.to, timezone);
  return end < deadline ? end : at;
}

// The steps of a plan, day by day, each at its hour.
import type { ReactNode } from 'react';
import type { PlanTask } from '../../../core/plan.ts';
import { localDay } from '../../../core/quiet.ts';
import { MINUTE } from '../../../core/time.ts';
import { dayName, durationLabel, timeLabel } from '../format.ts';
import { moodOf } from '../dish.ts';
import { byDay, KIND_LABELS } from '../meals.ts';
import { ClockIcon, FlameIcon, FreezerIcon, SparkIcon, WarningIcon } from './icons.tsx';

const ICONS: Record<PlanTask['kind'], ReactNode> = {
  hands: null,
  heat: <FlameIcon />,
  rest: <ClockIcon />,
  thaw: <FreezerIcon />,
};

type Props<T extends PlanTask> = {
  tasks: readonly T[];
  serveAt: number;
  now: number;
  timeZone: string;
  /** With only one dish, its name on every step says nothing. */
  single: boolean;
  /** What stands before the text of a step, such as its checkbox, and gets the text as its label. */
  wrap?(task: T, text: ReactNode): ReactNode;
  stateOf?(task: T): 'done' | 'now' | 'late' | undefined;
};

export function Timeline<T extends PlanTask>({ tasks, serveAt, now, timeZone, single, wrap, stateOf }: Props<T>) {
  const today = localDay(now, timeZone);
  const days = byDay(tasks, timeZone);
  return (
    <div className="timeline">
      {days.map(({ day, tasks: ofDay }) => (
        <section key={day}>
          <h3 className="timeline-day">{dayName(day, today)}</h3>
          <ol>
            {ofDay.map((task) => {
              const state = stateOf?.(task);
              const minutes = Math.round((task.endsAt - task.startsAt) / MINUTE);
              const about = [single ? '' : task.dish, task.part].filter(Boolean).join(' · ');
              const text = <span className="step-text">{task.text}</span>;
              return (
                <li key={task.key} className="step" data-state={state} data-kind={task.kind} data-mood={task.dish ? moodOf(task.dish) : undefined}>
                  <div className="step-line">
                  <time dateTime={new Date(task.startsAt).toISOString()}>{timeLabel(task.startsAt, timeZone)}</time>
                    {about && <p className="step-dish">{about}</p>}
                  </div>
                  <div className="step-body">
                    {wrap ? wrap(task, text) : <p>{text}</p>}
                    <p className="meta step-meta">
                      {ICONS[task.kind]}
                      <span>
                        {durationLabel(minutes)} · {KIND_LABELS[task.kind]}
                      </span>
                    </p>
                    {task.chill && <p className="meta">تا مرحله‌ی بعد خیلی مانده است؛ در یخچال بگذارید.</p>}
                    {state === 'now' && <p className="tag tag-now">الان وقتش است</p>}
                    {state === 'late' && (
                      <p className="tag tag-warning">
                        <WarningIcon />
                        وقتش گذشته است
                      </p>
                    )}
                  </div>
                </li>
              );
            })}
          </ol>
        </section>
      ))}
      <p className="serve">
        <time dateTime={new Date(serveAt).toISOString()}>{timeLabel(serveAt, timeZone)}</time>
        <strong>
          {localDay(serveAt, timeZone) === days.at(-1)?.day ? '' : `${dayName(localDay(serveAt, timeZone), today)} · `}
          سر سفره!
        </strong>
        <SparkIcon />
      </p>
    </div>
  );
}

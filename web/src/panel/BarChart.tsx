// One number for each day. One series, so its title says what the bars are; the table has the same numbers.
import { useId, useState } from 'react';
import { dayText, fa } from './text.ts';

const WIDTH = 600;
const HEIGHT = 120;

/** A round number at or above the highest bar. */
function topOf(values: number[]): number {
  const highest = Math.max(1, ...values);
  const step = 10 ** Math.floor(Math.log10(highest));
  return [1, 2, 5, 10].map((factor) => factor * step).find((top) => top >= highest)!;
}

/** A bar with round corners at its end only. */
function bar(x: number, width: number, height: number): string {
  const r = Math.min(4, width / 2, height);
  const top = HEIGHT - height;
  return `M${x} ${HEIGHT}V${top + r}q0 ${-r} ${r} ${-r}h${width - 2 * r}q${r} 0 ${r} ${r}V${HEIGHT}Z`;
}

type Props = {
  title: string;
  unit: string;
  days: string[];
  values: number[];
  /** The same device counts on every day it is used, so the sum of the days would say nothing. */
  isAverage?: boolean;
};

export function BarChart({ title, unit, days, values, isAverage = false }: Props) {
  const id = useId();
  const [shown, setShown] = useState<number | null>(null);
  const top = topOf(values);
  const slot = WIDTH / values.length;
  const width = Math.min(22, slot - 4);
  const sum = values.reduce((total, value) => total + value, 0);
  const at = shown ?? values.length - 1;

  return (
    <figure className="chart" aria-labelledby={id}>
      <figcaption>
        <h3 id={id}>{title}</h3>
        <p>
          <strong>{fa(isAverage ? sum / days.length : sum, isAverage ? 1 : 0)}</strong> {unit} {isAverage ? 'در روز، میانگین' : 'در'} {fa(days.length)} روز
        </p>
      </figcaption>
      <p className="chart-read" aria-hidden="true">
        {dayText(days[at]!)}: <b>{fa(values[at]!)}</b> {unit}
      </p>
      {/* Time runs from left to right, as in every chart; the page around it does not. */}
      <div className="chart-plot" dir="ltr">
        <span className="chart-top">{fa(top)}</span>
        <svg viewBox={`0 0 ${WIDTH} ${HEIGHT}`} preserveAspectRatio="none" aria-hidden="true" onPointerLeave={() => setShown(null)}>
          <line className="chart-grid" x1="0" x2={WIDTH} y1="0.5" y2="0.5" />
          {values.map((value, index) => (
            <g key={days[index]} data-shown={shown === index || undefined} onPointerEnter={() => setShown(index)} onPointerDown={() => setShown(index)}>
              <rect className="chart-hit" x={index * slot} y="0" width={slot} height={HEIGHT} />
              {value > 0 && <path className="chart-bar" d={bar(index * slot + (slot - width) / 2, width, Math.max(2, (value / top) * HEIGHT))} />}
            </g>
          ))}
          <line className="chart-base" x1="0" x2={WIDTH} y1={HEIGHT} y2={HEIGHT} />
        </svg>
        <span className="chart-ends">
          <bdi dir="rtl">{dayText(days[0]!)}</bdi>
          <bdi dir="rtl">{dayText(days.at(-1)!)}</bdi>
        </span>
      </div>
      <details>
        <summary>جدول</summary>
        <table>
          <thead>
            <tr>
              <th scope="col">روز</th>
              <th scope="col">{unit}</th>
            </tr>
          </thead>
          <tbody>
            {days
              .map((day, index) => (
                <tr key={day}>
                  <th scope="row">{dayText(day)}</th>
                  <td>{fa(values[index]!)}</td>
                </tr>
              ))
              .reverse()}
          </tbody>
        </table>
      </details>
    </figure>
  );
}

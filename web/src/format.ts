// Numbers, dates and times as they are shown: Persian digits, the Persian calendar, local times.
import { addDays, DAY, daysBetween } from '../../core/time.ts';

export const count = (number: number) => `${number.toLocaleString('fa-IR')} قلم`;

/** "دوشنبه ۷ دی ۱۴۰۵" */
export function dayLabel(at: number, timeZone: string): string {
  const format = new Intl.DateTimeFormat('fa-IR-u-ca-persian', {
    timeZone,
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  });
  // Put together by hand: the order of the default pattern differs between browsers.
  const parts = Object.fromEntries(format.formatToParts(at).map((part) => [part.type, part.value]));
  return `${parts.weekday} ${parts.day} ${parts.month} ${parts.year}`;
}

/** "۱۴:۲۵" */
export function timeLabel(at: number, timeZone: string): string {
  return new Intl.DateTimeFormat('fa-IR', { timeZone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(at);
}

/** "امروز، ۱۴:۲۵" */
export function recentLabel(at: number, now: number, timeZone: string): string {
  const day = dayLabel(at, timeZone);
  const name =
    day === dayLabel(now, timeZone) ? 'امروز' : day === dayLabel(now - DAY, timeZone) ? 'دیروز' : day;
  return `${name}، ${timeLabel(at, timeZone)}`;
}

export const fa = (number: number) => number.toLocaleString('fa-IR');

/** "امروز ۱۴:۳۲", "دیروز ۲۱:۰۵", "شنبه ۵ دی، ۱۸:۲۰" or, from an earlier year, "۵ دی ۱۴۰۴، ۱۸:۲۰". */
export function updatedLabel(at: number, now: number, timeZone: string): string {
  const time = timeLabel(at, timeZone);
  const day = dayLabel(at, timeZone);
  if (day === dayLabel(now, timeZone)) return `امروز ${time}`;
  if (day === dayLabel(now - DAY, timeZone)) return `دیروز ${time}`;
  const [weekday, number, month, year] = day.split(' ');
  if (dayLabel(now, timeZone).endsWith(` ${year}`)) return `${weekday} ${number} ${month}، ${time}`;
  return `${number} ${month} ${year}، ${time}`;
}

/** "۴۵ دقیقه", "۱ ساعت و ۲۰ دقیقه", "۲ روز و ۳ ساعت" */
export function durationLabel(minutes: number): string {
  const days = Math.floor(minutes / 1440);
  const hours = Math.floor((minutes % 1440) / 60);
  const parts = [
    days && `${fa(days)} روز`,
    hours && `${fa(hours)} ساعت`,
    // Beside days, minutes say nothing.
    !days && minutes % 60 && `${fa(minutes % 60)} دقیقه`,
  ];
  return parts.filter(Boolean).join(' و ');
}

/** A local day like '2026-12-26' as "امروز", "فردا", "شنبه ۵ دی" or, in another year, "۵ دی ۱۴۰۴". */
export function dayName(day: string, today: string): string {
  const near = { '-1': 'دیروز', 0: 'امروز', 1: 'فردا' }[daysBetween(today, day)];
  if (near) return near;
  const full = (of: string) => dayLabel(Date.parse(`${of}T00:00:00Z`), 'UTC').split(' ');
  const [weekday, number, month, year] = full(day);
  return full(today).at(-1) === year ? `${weekday} ${number} ${month}` : `${number} ${month} ${year}`;
}

/** Until when something is good: "تا امروز", "تا ۵ روز دیگر", "تا ۵ دی ۱۴۰۶", "۲ روز از تاریخش گذشته". */
export function expiryLabel(day: string, today: string): string {
  const left = daysBetween(today, day);
  if (left < 0) return left > -31 ? `${fa(-left)} روز از تاریخش گذشته` : `تاریخش گذشته: ${dayName(day, today)}`;
  if (left <= 1) return `تا ${dayName(day, today)}`;
  return left <= 14 ? `تا ${fa(left)} روز دیگر` : `تا ${dayName(day, today)}`;
}

/** "امروز ۱۴:۳۲", "فردا ۱۰:۰۰", "شنبه ۵ دی، ۱۸:۲۰" */
export function whenLabel(at: number, now: number, timeZone: string): string {
  const tomorrow = dayLabel(at, timeZone) === dayLabel(now + DAY, timeZone);
  return tomorrow ? `فردا ${timeLabel(at, timeZone)}` : updatedLabel(at, now, timeZone);
}

export type PersianDate = { year: number; month: number; day: number };

export const MONTHS = ['فروردین', 'اردیبهشت', 'خرداد', 'تیر', 'مرداد', 'شهریور', 'مهر', 'آبان', 'آذر', 'دی', 'بهمن', 'اسفند'];

const persian = new Intl.DateTimeFormat('en-US-u-ca-persian-nu-latn', {
  timeZone: 'UTC',
  year: 'numeric',
  month: 'numeric',
  day: 'numeric',
});

/** A day like '2026-12-26' in the Persian calendar. */
export function toPersian(day: string): PersianDate {
  const parts = persian.formatToParts(Date.parse(`${day}T00:00:00Z`));
  const read = (type: string) => Number(parts.find((part) => part.type === type)?.value);
  return { year: read('year'), month: read('month'), day: read('day') };
}

/** The other way round; null for a day that the calendar does not have, such as 30 Esfand of most years. */
export function fromPersian({ year, month, day }: PersianDate): string | null {
  const before = month <= 7 ? (month - 1) * 31 : 186 + (month - 7) * 30;
  // The year starts on one of these days of March.
  for (const start of [19, 20, 21, 22]) {
    const found = addDays(`${year + 621}-03-${start}`, before + day - 1);
    const back = toPersian(found);
    if (back.year === year && back.month === month && back.day === day) return found;
  }
  return null;
}

/** "۰۹:۴۲": minutes and seconds. */
export function countdownLabel(seconds: number): string {
  const two = (number: number) => number.toLocaleString('fa-IR', { minimumIntegerDigits: 2 });
  return `${two(Math.floor(seconds / 60))}:${two(seconds % 60)}`;
}

/** "۷:۳۰" for '07:30'. */
export function clockLabel(time: string): string {
  const [hour, minute] = time.split(':').map(Number) as [number, number];
  return `${fa(hour)}:${minute.toLocaleString('fa-IR', { minimumIntegerDigits: 2 })}`;
}

/** Every half hour of the day, and the current time when it is not one of them. */
export function timeChoices(current: string): string[] {
  const halves = Array.from({ length: 48 }, (_, index) => {
    const hour = String(Math.floor(index / 2)).padStart(2, '0');
    return `${hour}:${index % 2 ? '30' : '00'}`;
  });
  return halves.includes(current) ? halves : [...halves, current].sort();
}

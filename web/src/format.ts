// Numbers, dates and times as they are shown: Persian digits, the Persian calendar, the home's time zone.

const DAY = 24 * 60 * 60 * 1000;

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

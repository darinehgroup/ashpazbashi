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

const fa = (number: number) => number.toLocaleString('fa-IR');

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

/** "امروز، ساعت ۱۴:۳۰" or "یکشنبه ۶ دی، ساعت ۱۸:۱۰": when an invite was made. */
export function createdLabel(at: number, now: number, timeZone: string): string {
  const day = dayLabel(at, timeZone);
  // Without the year, which an invite that lives two days does not need.
  const name = day === dayLabel(now, timeZone) ? 'امروز' : day.slice(0, day.lastIndexOf(' '));
  return `${name}، ساعت ${timeLabel(at, timeZone)}`;
}

/** "۴۷ ساعت و ۲۰ دقیقه دیگر"; '' when no time is left. */
export function leftLabel(milliseconds: number): string {
  if (milliseconds <= 0) return '';
  if (milliseconds < 60_000) return 'کمتر از یک دقیقه دیگر';
  const minutes = Math.ceil(milliseconds / 60_000);
  const hours = Math.floor(minutes / 60);
  const parts = [hours && `${fa(hours)} ساعت`, minutes % 60 && `${fa(minutes % 60)} دقیقه`];
  return `${parts.filter(Boolean).join(' و ')} دیگر`;
}

/** "۰۹:۴۲": the minutes and seconds of a code. */
export function countdownLabel(seconds: number): string {
  const two = (number: number) => number.toLocaleString('fa-IR', { minimumIntegerDigits: 2 });
  return `${two(Math.floor(seconds / 60))}:${two(seconds % 60)}`;
}

/** Whether the local time is in the span from start to end ('HH:MM'), which may pass midnight. The end is outside. */
export function isQuiet(now: number, timezone: string, start: string, end: string): boolean {
  const time = localTime(now, timezone);
  // Equal ends are an empty span; a whole day would silence the news for good.
  return start <= end ? start <= time && time < end : start <= time || time < end;
}

// Making a formatter is slow, and planning a meal asks for the local time thousands of times.
const formatters = new Map<string, { time: Intl.DateTimeFormat; day: Intl.DateTimeFormat }>();

function formattersOf(timezone: string) {
  let found = formatters.get(timezone);
  if (!found) {
    found = {
      time: new Intl.DateTimeFormat('en-GB', {
        timeZone: timezone,
        hour: '2-digit',
        minute: '2-digit',
        hourCycle: 'h23',
      }),
      day: new Intl.DateTimeFormat('sv-SE', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit' }),
    };
    formatters.set(timezone, found);
  }
  return found;
}

/** The local time, like '03:30'. */
export function localTime(now: number, timezone: string): string {
  return formattersOf(timezone).time.format(now);
}

/** The local day, like '2026-12-28'. */
export function localDay(now: number, timezone: string): string {
  return formattersOf(timezone).day.format(now);
}

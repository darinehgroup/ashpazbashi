export const TIMEZONE = 'Asia/Tehran';
export const fa = (number: number, digits = 0) => number.toLocaleString('fa-IR', { maximumFractionDigits: digits });

const day = new Intl.DateTimeFormat('fa-IR-u-ca-persian', { day: 'numeric', month: 'long', timeZone: 'UTC' });
/** "۷ دی" for 2026-12-28 */
export const dayText = (iso: string) => day.format(Date.parse(iso));

const moment = new Intl.DateTimeFormat('fa-IR-u-ca-persian', { dateStyle: 'medium', timeStyle: 'short', timeZone: TIMEZONE });
export const momentText = (at: number) => moment.format(at);
const date = new Intl.DateTimeFormat('fa-IR-u-ca-persian', { dateStyle: 'medium', timeZone: TIMEZONE });
export const dateText = (at: number) => date.format(at);

export const PLANS = { free: 'رایگان', base: 'پایه', pro: 'آشپزباشی' };
export const KINDS: Record<string, string> = { scan: 'عکس موجودی', wish: 'چیدن برنامه', recipe: 'نوشتن رسپی' };
export const DEVICES = { android: 'اپ اندروید', pwa: 'نصب از مرورگر', web: 'مرورگر' };
export const FAILURES: Record<string, string> = {
  unreachable: 'سرویس جواب نداد',
  busy: 'سرویس شلوغ بود',
  account: 'کلید، اعتبار یا نام مدل',
  refused: 'مدل نپذیرفت',
  unreadable: 'جواب به‌دردنخور',
  broken: 'خطای خود برنامه',
};

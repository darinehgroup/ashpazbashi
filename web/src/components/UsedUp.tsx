import { SUBSCRIPTION_PATH } from '../route.ts';

/** Said beside a form that also works without the AI. */
export function UsedUp() {
  return (
    <>
      سهم امروز خانه از هوش مصنوعی تمام شده است؛ فرم زیر بدون آن هم کار می‌کند. <a href={SUBSCRIPTION_PATH}>سهم بیشتر</a>
    </>
  );
}

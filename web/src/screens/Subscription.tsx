// "Plan": what the home may use, how much of it is left today, and the way to more.
import { useEffect, useState } from 'react';
import type { Account, PlanOffer } from '../../../core/api.ts';
import type { Actions } from '../actions.tsx';
import { NEEDS_NET } from '../actions.tsx';
import { buy, canBuy, type Purchase, readPrices, restore } from '../billing.ts';
import { Button } from '../components/Button.tsx';
import { CheckIcon, SparkIcon } from '../components/icons.tsx';
import { Notice } from '../components/Notice.tsx';
import { LoadFailed } from '../components/rows.tsx';
import { dayLabel, fa } from '../format.ts';
import { useCut } from '../hooks.ts';
import { useRead } from '../useRead.ts';

type Props = { timeZone: string; actions: Actions };

const RANK = { free: 0, base: 1, pro: 2 };

export function SubscriptionPage({ timeZone, actions }: Props) {
  const page = useRead<Account>('/api/account', undefined);
  const cutOff = useCut() !== null;
  const offline = cutOff ? () => actions.explain(NEEDS_NET) : undefined;
  const [prices, setPrices] = useState(new Map<string, string>());
  const [busy, setBusy] = useState('');
  const [problem, setProblem] = useState('');
  const account = page.data;
  const products = account?.offers.flatMap(({ productId }) => (productId ? [productId] : [])).join(' ') ?? '';

  useEffect(() => {
    if (products && canBuy()) void readPrices(products.split(' ')).then(setPrices);
  }, [products]);

  async function run(name: string, work: () => Promise<Purchase | null>) {
    if (busy) return;
    setBusy(name);
    setProblem('');
    const result = await work();
    setBusy('');
    if (result === null) return setProblem('در حساب بازار این گوشی اشتراک فعالی نبود.');
    if (result.ok) {
      page.set(result.data);
      return actions.setToast({ text: `پلن «${result.data.plan.title}» برای خانه روشن شد. نوش جان!` });
    }
    if ('cancelled' in result) return;
    if ('store' in result) return setProblem(result.store);
    // Bazaar has it; only our server does not know yet.
    setProblem(result.failure.status === 0 ? 'خرید در بازار ثبت شد ولی به ما نرسید. اینترنت که وصل شد «بازیابی خرید» را بزنید.' : result.failure.message);
  }

  if (!account) {
    return (
      <div className="page">
        {page.failure ? <LoadFailed title="پلن بار نشد" failure={page.failure} onRetry={page.reload} /> : <p className="hint" role="status">در حال بار شدن…</p>}
      </div>
    );
  }
  const { plan, offers } = account;
  const used = plan.aiDaily - plan.aiLeft;

  return (
    <div className="page plan-page">
      <section className="card plan-now" aria-labelledby="plan-now">
        <h2 id="plan-now">پلن خانه: {plan.title}</h2>
        <p>
          <SparkIcon />
          امروز {fa(used)} از {fa(plan.aiDaily)} درخواست باشی مصرف شده است.
        </p>
        <progress value={used} max={Math.max(1, plan.aiDaily)} aria-label="مصرف امروز از هوش مصنوعی" />
        {plan.until !== null && (
          <p className="hint">
            {plan.renews ? 'تمدید بعدی: ' : 'تا: '}
            {dayLabel(plan.until, timeZone)}
          </p>
        )}
        <p className="hint">پلن برای همه‌ی اعضای خانه است. فهرست خرید، آشپزخانه، رسپی‌ها و برنامه‌ی پخت در همه‌ی پلن‌ها کامل و بی‌محدودیت‌اند.</p>
      </section>

      {problem && <Notice tone="problem">{problem}</Notice>}

      <ul className="offers">
        {offers.map((offer) => (
          <Offer
            key={offer.id}
            offer={offer}
            price={(offer.productId && prices.get(offer.productId)) || offer.price}
            isCurrent={offer.id === plan.id}
            canBuy={canBuy() && RANK[offer.id] > RANK[plan.id]}
            hasAccount={account.phone !== null}
            busy={busy === offer.id}
            offline={offline}
            onBuy={() => void run(offer.id, () => buy(offer.productId!))}
          />
        ))}
      </ul>

      {canBuy() ? (
        <>
          <Button variant="secondary" busy={busy === 'restore'} offline={offline} onClick={() => void run('restore', restore)}>
            بازیابی خرید
          </Button>
          <p className="hint">پرداخت با کافه‌بازار است و اشتراک خودش تمدید می‌شود؛ هر وقت خواستید از خود بازار لغوش کنید.</p>
        </>
      ) : (
        <p className="hint">خرید اشتراک از داخل اپ اندروید و با کافه‌بازار انجام می‌شود؛ بعد از خرید، پلن در همین‌جا هم روشن است.</p>
      )}
    </div>
  );
}

type OfferProps = {
  offer: PlanOffer;
  price: string;
  isCurrent: boolean;
  canBuy: boolean;
  hasAccount: boolean;
  busy: boolean;
  offline: (() => void) | undefined;
  onBuy(): void;
};

function Offer({ offer, price, isCurrent, canBuy, hasAccount, busy, offline, onBuy }: OfferProps) {
  return (
    <li className="card offer" data-plan={offer.id} aria-current={isCurrent || undefined}>
      <h3>{offer.title}</h3>
      <p className="offer-count">
        <strong>{fa(offer.aiDaily)}</strong> درخواست باشی در روز
      </p>
      {price && <p className="offer-price">{price}</p>}
      {isCurrent && (
        <p className="offer-current">
          <CheckIcon />
          پلن فعلی شما
        </p>
      )}
      {canBuy && offer.productId && hasAccount && (
        <Button variant="primary" busy={busy} offline={offline} onClick={onBuy}>
          {busy ? 'در حال خرید…' : 'خرید از بازار'}
        </Button>
      )}
      {canBuy && !hasAccount && <p className="hint">اول در «حساب من» شماره و رمز بگذارید.</p>}
    </li>
  );
}

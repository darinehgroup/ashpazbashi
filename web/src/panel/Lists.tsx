import { type ReactNode, useState } from 'react';
import type { DeviceCode, PlanId } from '../../../core/api.ts';
import type { PanelAccounts, PanelHomes, PanelLog, PanelPurchases } from '../../../core/panel.ts';
import { Button } from '../components/Button.tsx';
import { Notice } from '../components/Notice.tsx';
import { type Answer, ask } from './ask.ts';
import { dateText, fa, momentText, PLANS } from './text.ts';
import { usePart } from './usePart.ts';

type Search = { q: string; page: number };

function Finder({ search, hasMore, onChange, label }: { search: Search; hasMore: boolean; onChange(search: Search): void; label: string }) {
  return (
    <div className="finder">
      <label>
        <span>{label}</span>
        <input type="search" dir="auto" value={search.q} onChange={(event) => onChange({ q: event.target.value, page: 0 })} />
      </label>
      <Button variant="secondary" className="button-small" inactive={search.page === 0} onClick={() => onChange({ ...search, page: search.page - 1 })}>
        تازه‌ترها
      </Button>
      <Button variant="secondary" className="button-small" inactive={!hasMore} onClick={() => onChange({ ...search, page: search.page + 1 })}>
        قدیمی‌ترها
      </Button>
    </div>
  );
}

function Table({ heads, children, isEmpty }: { heads: string[]; children: ReactNode; isEmpty: boolean }) {
  if (isEmpty) return <p className="hint">چیزی نیست.</p>;
  return (
    <div className="table-scroll">
      <table>
        <thead>
          <tr>
            {heads.map((head) => (
              <th key={head} scope="col">
                {head}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>{children}</tbody>
      </table>
    </div>
  );
}

const query = ({ q, page }: Search) => `?${new URLSearchParams({ q, page: String(page) })}`;

export function AccountsPart() {
  const [search, setSearch] = useState<Search>({ q: '', page: 0 });
  const { data, error, reload } = usePart<PanelAccounts>(`/accounts${query(search)}`);
  const [note, setNote] = useState<ReactNode>(null);
  const [busy, setBusy] = useState(0);

  async function run<T>(id: number, work: () => Promise<Answer<T>>, done: (data: T) => ReactNode) {
    if (busy) return;
    setBusy(id);
    const result = await work();
    setBusy(0);
    setNote(result.ok ? done(result.data) : result.message);
    reload();
  }

  return (
    <div className="panel-part">
      <Finder label="شماره یا نام" search={search} hasMore={data?.hasMore ?? false} onChange={setSearch} />
      <div role="status">{note && <Notice tone="info">{note}</Notice>}</div>
      {error && <Notice tone="problem">{error}</Notice>}
      {data && (
        <Table heads={['شماره', 'نام', 'ساخته شد', 'آخرین ورود', 'خانه', 'دستگاه', 'کار']} isEmpty={data.accounts.length === 0}>
          {data.accounts.map((account) => (
            <tr key={account.id} data-blocked={account.blockedAt !== null || undefined}>
              <th scope="row">
                <bdi dir="ltr">{account.phone}</bdi>
              </th>
              <td>
                <bdi>{account.name}</bdi>
                {account.blockedAt !== null && ' (بسته)'}
              </td>
              <td>{dateText(account.createdAt)}</td>
              <td>{dateText(account.seenAt)}</td>
              <td>{fa(account.homes)}</td>
              <td>{fa(account.devices)}</td>
              <td className="table-actions">
                <Button
                  variant="secondary"
                  className="button-small"
                  busy={busy === account.id}
                  onClick={() =>
                    void run<DeviceCode>(account.id, () => ask(`/accounts/${account.id}/code`, {}), ({ code }) => (
                      <>
                        کد ورود برای <bdi dir="ltr">{account.phone}</bdi>، تا ۱۰ دقیقه: <b dir="ltr">{code}</b>. اول مطمئن شوید خود صاحب شماره است.
                      </>
                    ))
                  }
                >
                  کد ورود
                </Button>
                <Button
                  variant="secondary"
                  className="button-small"
                  busy={busy === account.id}
                  onClick={() => {
                    const blocked = account.blockedAt === null;
                    if (blocked && !confirm(`حساب ${account.phone} بسته شود؟ از همه‌ی دستگاه‌ها بیرون می‌افتد.`)) return;
                    void run(account.id, () => ask(`/accounts/${account.id}/block`, { blocked }), () => (blocked ? 'حساب بسته شد.' : 'حساب باز شد.'));
                  }}
                >
                  {account.blockedAt === null ? 'بستن' : 'باز کردن'}
                </Button>
              </td>
            </tr>
          ))}
        </Table>
      )}
    </div>
  );
}

export function HomesPart() {
  const [search, setSearch] = useState<Search>({ q: '', page: 0 });
  const { data, error, reload } = usePart<PanelHomes>(`/homes${query(search)}`);
  const [note, setNote] = useState('');

  async function setPlan(id: number, plan: PlanId, days: number | null) {
    const result = await ask(`/homes/${id}/plan`, { plan, days });
    setNote(result.ok ? 'پلن عوض شد.' : result.message);
    reload();
  }

  return (
    <div className="panel-part">
      <Finder label="نام خانه یا شماره‌ی عضو" search={search} hasMore={data?.hasMore ?? false} onChange={setSearch} />
      <div role="status">{note && <Notice tone="info">{note}</Notice>}</div>
      {error && <Notice tone="problem">{error}</Notice>}
      {data && (
        <Table heads={['خانه', 'عضوها', 'پلن', 'کار در ۳۰ روز', 'AI در ۳۰ روز', 'ساخته شد', 'هدیه‌ی پلن']} isEmpty={data.homes.length === 0}>
          {data.homes.map((home) => (
            <tr key={home.id}>
              <th scope="row">
                <bdi>{home.name}</bdi> ({fa(home.id)})
              </th>
              <td title={home.phones.join('\n')}>{fa(home.members)}</td>
              <td>
                {PLANS[home.plan]}
                {home.plan !== 'free' && (home.planSource === 'bazaar' ? '، بازار' : '، هدیه')}
                {home.planUntil !== null && ` تا ${dateText(home.planUntil)}`}
              </td>
              <td>{fa(home.changes)}</td>
              <td>{fa(home.ai)}</td>
              <td>{dateText(home.createdAt)}</td>
              <td>
                <Gift key={`${home.plan} ${home.planUntil}`} onGive={(plan, days) => void setPlan(home.id, plan, days)} />
              </td>
            </tr>
          ))}
        </Table>
      )}
    </div>
  );
}

function Gift({ onGive }: { onGive(plan: PlanId, days: number | null): void }) {
  const [choice, setChoice] = useState('');
  return (
    <span className="table-actions">
      <select aria-label="پلن هدیه" value={choice} onChange={(event) => setChoice(event.target.value)}>
        <option value="">انتخاب…</option>
        <option value="free:">رایگان</option>
        <option value="base:30">پایه، ۳۰ روز</option>
        <option value="pro:30">آشپزباشی، ۳۰ روز</option>
        <option value="pro:365">آشپزباشی، یک سال</option>
        <option value="pro:">آشپزباشی، بی‌پایان</option>
      </select>
      <Button
        variant="secondary"
        className="button-small"
        inactive={!choice}
        onClick={() => {
          const [plan, days] = choice.split(':') as [PlanId, string];
          onGive(plan, days ? Number(days) : null);
        }}
      >
        ثبت
      </Button>
    </span>
  );
}

export function PurchasesPart() {
  const { data, error } = usePart<PanelPurchases>('/purchases');
  return (
    <div className="panel-part">
      {error && <Notice tone="problem">{error}</Notice>}
      {data && (
        <Table heads={['محصول', 'خانه', 'خریدار', 'خرید', 'اعتبار تا', 'تمدید خودکار']} isEmpty={data.purchases.length === 0}>
          {data.purchases.map((purchase) => (
            <tr key={`${purchase.homeId} ${purchase.createdAt} ${purchase.product}`}>
              <th scope="row">
                <bdi dir="ltr">{purchase.product}</bdi>
              </th>
              <td>
                <bdi>{purchase.home}</bdi> ({fa(purchase.homeId)})
              </td>
              <td>
                <bdi dir="ltr">{purchase.phone ?? '—'}</bdi>
              </td>
              <td>{momentText(purchase.createdAt)}</td>
              <td>{momentText(purchase.validUntil)}</td>
              <td>{purchase.renews ? 'بله' : 'نه'}</td>
            </tr>
          ))}
        </Table>
      )}
      <p className="hint">مبلغ‌ها و تصفیه‌حساب را در پیشخان بازار ببینید؛ بازار مبلغ هر خرید را به سرور نمی‌گوید.</p>
    </div>
  );
}

export function LogPart() {
  const { data, error } = usePart<PanelLog>('/log');
  return (
    <div className="panel-part">
      {error && <Notice tone="problem">{error}</Notice>}
      {data && (
        <Table heads={['زمان', 'کار']} isEmpty={data.log.length === 0}>
          {data.log.map((entry, index) => (
            <tr key={index}>
              <td>{momentText(entry.at)}</td>
              <td>{entry.text}</td>
            </tr>
          ))}
        </Table>
      )}
    </div>
  );
}

import { useState } from 'react';
import type { Report } from '../../../core/panel.ts';
import { Notice } from '../components/Notice.tsx';
import { BarChart } from './BarChart.tsx';
import { DEVICES, FAILURES, fa, KINDS, momentText, PLANS } from './text.ts';
import { usePart } from './usePart.ts';

function Tile({ label, value, note }: { label: string; value: string; note?: string }) {
  return (
    <li className="tile">
      <span>{label}</span>
      <strong>{value}</strong>
      {note && <small>{note}</small>}
    </li>
  );
}

export function ReportPart() {
  const [length, setLength] = useState(30);
  const { data: report, error } = usePart<Report>(`/report?days=${length}`);
  if (!report) return error ? <Notice tone="problem">{error}</Notice> : <p role="status">در حال شمردن…</p>;
  const { ai, days, server } = report;
  return (
    <div className="panel-part">
      {error && <Notice tone="problem">{error}</Notice>}
      <ul className="tiles">
        <Tile label="نصب اپ اندروید" value={fa(report.installs.android)} note={`و ${fa(report.installs.pwa)} نصب از مرورگر`} />
        <Tile label="دستگاه‌ها" value={fa(report.devices.all)} note={`${fa(report.devices.web)} تا فقط در مرورگر`} />
        <Tile label="دستگاه فعال امروز" value={fa(report.active.day)} note={`۷ روز: ${fa(report.active.week)} · ۳۰ روز: ${fa(report.active.month)}`} />
        <Tile label="حساب‌ها" value={fa(report.accounts)} note={`در ${fa(report.homes)} خانه`} />
        <Tile label="خانه‌ی فعال امروز" value={fa(report.activeHomes.day)} note={`۷ روز: ${fa(report.activeHomes.week)} · ۳۰ روز: ${fa(report.activeHomes.month)}`} />
        <Tile
          label="اشتراک پولی"
          value={fa(report.paying)}
          note={report.plans.map(({ plan, n }) => `${PLANS[plan]}: ${fa(n)}`).join(' · ')}
        />
        <Tile label="درخواست AI امروز" value={fa(ai.today)} note={`از سقف ${fa(ai.dailyCap)} برای همه`} />
        <Tile label="هزینه‌ی AI در ۳۰ روز" value={`≈ ${fa(ai.cost, 2)} دلار`} note={`${fa(ai.tokensIn + ai.tokensOut)} توکن`} />
      </ul>

      <div className="segments" role="group" aria-label="بازه‌ی نمودارها">
        {[7, 30, 90].map((each) => (
          <button key={each} type="button" aria-pressed={length === each} onClick={() => setLength(each)}>
            {fa(each)} روز
          </button>
        ))}
      </div>
      <div className="charts">
        <BarChart title="نصب تازه" unit="نصب" days={days.names} values={days.installs} />
        <BarChart title="حساب تازه" unit="حساب" days={days.names} values={days.signups} />
        <BarChart title="دستگاه فعال" unit="دستگاه" days={days.names} values={days.devices} isAverage />
        <BarChart title="استفاده از برنامه" unit="کار" days={days.names} values={days.changes} />
        <BarChart title="درخواست از هوش مصنوعی" unit="درخواست" days={days.names} values={days.ai} />
      </div>

      <div className="tables">
        <section className="card">
          <h3>هوش مصنوعی در ۳۰ روز</h3>
          <table>
            <thead>
              <tr>
                <th scope="col">کار</th>
                <th scope="col">درخواست</th>
                <th scope="col">ناموفق</th>
                <th scope="col">توکن</th>
              </tr>
            </thead>
            <tbody>
              {ai.kinds.map((row) => (
                <tr key={row.kind}>
                  <th scope="row">{KINDS[row.kind] ?? row.kind}</th>
                  <td>{fa(row.n)}</td>
                  <td>{fa(row.failed)}</td>
                  <td>{fa(row.tokensIn + row.tokensOut)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="hint">میانگین زمان جواب: {fa(ai.averageMs / 1000, 1)} ثانیه</p>
          {ai.failures.length > 0 && <p className="hint">علت ناموفق‌ها: {ai.failures.map(({ failure, n }) => `${FAILURES[failure] ?? failure} (${fa(n)})`).join('، ')}</p>}
        </section>
        <section className="card">
          <h3>پرمصرف‌ترین خانه‌ها از AI</h3>
          <table>
            <thead>
              <tr>
                <th scope="col">خانه</th>
                <th scope="col">درخواست</th>
              </tr>
            </thead>
            <tbody>
              {ai.homes.map((home) => (
                <tr key={home.homeId}>
                  <th scope="row">
                    <bdi>{home.name || 'حذف‌شده'}</bdi> ({fa(home.homeId)})
                  </th>
                  <td>{fa(home.n)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
        <section className="card">
          <h3>نسخه‌ها در ۳۰ روز</h3>
          <table>
            <thead>
              <tr>
                <th scope="col">نوع</th>
                <th scope="col">نسخه</th>
                <th scope="col">دستگاه</th>
              </tr>
            </thead>
            <tbody>
              {report.versions.map((row) => (
                <tr key={`${row.kind} ${row.version}`}>
                  <th scope="row">{DEVICES[row.kind]}</th>
                  <td>
                    <bdi dir="ltr">{row.version}</bdi>
                  </td>
                  <td>{fa(row.n)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
        <section className="card">
          <h3>سرور</h3>
          <ul className="server-facts">
            <li>روشن از {momentText(server.startedAt)}</li>
            <li>فضای خالی دیسک: {fa(server.diskBytes / 1e9, 1)} گیگابایت</li>
            <li>آخرین پشتیبان: {server.lastBackupAt ? momentText(server.lastBackupAt) : 'هنوز نیست'}</li>
            <li>خانه‌های باز در این لحظه: {fa(server.openHomes)}</li>
          </ul>
        </section>
      </div>
    </div>
  );
}

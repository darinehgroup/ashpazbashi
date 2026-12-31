// When the phone reminds of a plan, and the hours when nothing is cooked.
import { useEffect, useState } from 'react';
import { Select } from '../components/fields.tsx';
import { BellIcon, MoonIcon } from '../components/icons.tsx';
import { Notice } from '../components/Notice.tsx';
import { SettingsPart } from '../components/SettingsPart.tsx';
import { clockLabel, timeChoices } from '../format.ts';
import type { Kitchen } from '../kitchen/kitchen.ts';
import { isApp } from '../native.ts';
import { allowReminders, canRemind } from '../notify.ts';

export function RemindersPage({ kitchen }: { kitchen: Kitchen }) {
  const { reminders, night } = kitchen.getSettings();
  const [allowed, setAllowed] = useState(true);

  useEffect(() => {
    if (!isApp) return;
    // Also after a visit to the settings of the phone.
    const look = () => void canRemind().then(setAllowed);
    look();
    document.addEventListener('visibilitychange', look);
    return () => document.removeEventListener('visibilitychange', look);
  }, []);

  function turn(on: boolean) {
    kitchen.setSettings({ reminders: on });
    if (on) void allowReminders().then(setAllowed);
  }

  const time = (label: string, end: 'from' | 'to') => (
    <Select label={label} value={night[end]} onChange={(value) => kitchen.setSettings({ night: { ...night, [end]: value } })}>
      {timeChoices(night[end]).map((each) => (
        <option key={each} value={each}>
          {clockLabel(each)}
        </option>
      ))}
    </Select>
  );

  return (
    <div className="page settings">
      {isApp && (
        <SettingsPart icon={<BellIcon />} title="یادآوری برنامه‌ی پخت" toggle={{ checked: reminders, onChange: (event) => turn(event.target.checked) }}>
          <p>ده دقیقه پیش از مرحله‌هایی که باید سر وقت شروع شوند، و دو ساعت پیش از آخرین وقت خرید، گوشی خبر می‌دهد؛ حتی اگر برنامه بسته باشد.</p>
          {reminders && !allowed && (
            <Notice
              tone="problem"
              action={
                <button type="button" className="button button-quiet" onClick={() => void allowReminders().then(setAllowed)}>
                  اجازه می‌دهم
                </button>
              }
            >
              اجازه‌ی اعلان داده نشده است. اگر گوشی چیزی نپرسید، از تنظیمات گوشی، اعلان‌های آشپزباشی را روشن کنید.
            </Notice>
          )}
        </SettingsPart>
      )}
      <SettingsPart icon={<MoonIcon />} title="ساعت خواب">
        <p>برنامه‌ی پخت، کار دستی را در این ساعت‌ها نمی‌گذارد{isApp && ' و یادآوری خرید تا صبح می‌ماند'}.</p>
        <div className="when">
          {time('از', 'from')}
          {time('تا', 'to')}
        </div>
        <p className="hint" role="status">
          {night.from === night.to && 'هر دو ساعت یکی است؛ پس ساعت خوابی حساب نمی‌شود.'}
        </p>
      </SettingsPart>
    </div>
  );
}

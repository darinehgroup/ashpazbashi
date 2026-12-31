// Taking everything out as one file, and bringing it back, for example on a new phone.
import { useRef, useState } from 'react';
import type { Actions } from '../actions.tsx';
import { Button } from '../components/Button.tsx';
import { ConfirmDialog } from '../components/ConfirmDialog.tsx';
import { PlusIcon, SaveIcon } from '../components/icons.tsx';
import { Notice } from '../components/Notice.tsx';
import { SettingsPart } from '../components/SettingsPart.tsx';
import { fa, updatedLabel } from '../format.ts';
import type { Backup } from '../kitchen/backup.ts';
import type { Kitchen } from '../kitchen/kitchen.ts';
import { handOut } from '../files.ts';
import { Refusal } from '../kitchen/refusal.ts';
import { dropTimers } from '../timers.ts';

export function BackupPage({ kitchen, actions }: { kitchen: Kitchen; actions: Actions }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [found, setFound] = useState<Backup | null>(null);
  const picker = useRef<HTMLInputElement>(null);

  async function save() {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      const { writeBackup } = await import('../kitchen/backup.ts');
      await handOut(`ashpazbashi-${kitchen.today()}.json`, writeBackup(kitchen.getTables(), kitchen.now()));
    } catch (failure) {
      console.error(failure);
      setError('فایل پشتیبان ساخته نشد. جای خالی دستگاه را ببینید و دوباره امتحان کنید.');
    }
    setBusy(false);
  }

  async function open(input: HTMLInputElement) {
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    setError('');
    const { readBackup } = await import('../kitchen/backup.ts');
    try {
      setFound(readBackup(await file.text()));
    } catch (failure) {
      if (!(failure instanceof Refusal)) console.error(failure);
      setError(failure instanceof Refusal ? failure.message : 'این فایل خوانده نشد.');
    }
  }

  function restore() {
    kitchen.restore(found!.tables);
    // They belong to steps that are not there any more.
    dropTimers();
    setFound(null);
    actions.setToast({ text: 'اطلاعات از فایل پشتیبان برگشت.' });
  }

  return (
    <div className="page settings">
      <SettingsPart icon={<SaveIcon />} title="گرفتن پشتیبان">
        <p>موجودی، فهرست خرید، برنامه‌ها، رسپی‌های خودتان و تاریخچه در یک فایل می‌آید. اگر برنامه یا گوشی پاک شود، فقط با این فایل برمی‌گردد.</p>
        <Button variant="primary" busy={busy} onClick={() => void save()}>
          {busy ? 'در حال ساختن فایل' : 'ساختن فایل پشتیبان'}
        </Button>
        <p className="hint">کلید هوش مصنوعی در این فایل نیست.</p>
      </SettingsPart>
      <SettingsPart icon={<PlusIcon />} title="برگرداندن از فایل">
        <p>هر چه الان در برنامه هست، با اطلاعات داخل فایل عوض می‌شود.</p>
        <label className="button button-secondary">
          <span>انتخاب فایل پشتیبان</span>
          <input ref={picker} type="file" className="visually-hidden" onChange={(event) => void open(event.target)} />
        </label>
      </SettingsPart>
      {error && <Notice tone="problem">{error}</Notice>}

      {found && (
        <ConfirmDialog
          title="برگرداندن اطلاعات"
          text={`این پشتیبان مال ${updatedLabel(found.savedAt, kitchen.now(), kitchen.timezone())} است: ${contents(found)}. هر چه الان در برنامه هست پاک می‌شود و این‌ها جایش می‌آید.`}
          safeLabel="نه، بماند"
          confirmLabel="برگردان"
          opener={picker}
          onSafe={() => setFound(null)}
          onConfirm={restore}
        />
      )}
    </div>
  );
}

const contents = ({ tables: { items, plans, recipes } }: Backup) =>
  `${fa(items.length)} قلم، ${fa(plans.length)} برنامه و ${fa(recipes.length)} رسپی خودتان`;

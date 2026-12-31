// "Add to the pantry": from photos or by hand. Nothing is stored before the user has looked at it.
import { type FormEvent, useEffect, useRef, useState } from 'react';
import type { PantryEntry } from '../../../core/shapes.ts';
import type { Unit } from '../../../core/amounts.ts';
import { foodOf, type Place } from '../../../core/foods.ts';
import { displayName, isValidItemName, nameKey } from '../../../core/normalize.ts';
import { guessExpiry, usualPlace } from '../../../core/pantry.ts';
import { ITEM_NAME_MAX } from '../../../core/text.ts';
import type { Actions } from '../actions.tsx';
import { useAi } from '../ai/useAi.ts';
import { AiFailed, AiOffer } from '../components/AiParts.tsx';
import { Button } from '../components/Button.tsx';
import { ConfirmDialog } from '../components/ConfirmDialog.tsx';
import { AmountField, DateField, PlaceSelect, readNumber, writeNumber } from '../components/fields.tsx';
import { FoodMark } from '../components/FoodMark.tsx';
import { BasketIcon, CameraIcon, PlusIcon, SparkIcon, TrashIcon, WarningIcon } from '../components/icons.tsx';
import { Notice } from '../components/Notice.tsx';
import { count, fa } from '../format.ts';
import { useLeaveGuard } from '../hooks.ts';
import type { Kitchen } from '../kitchen/kitchen.ts';
import { lotLabel } from '../lots.ts';
import { type Photo, PHOTOS_MAX, readPhoto } from '../photos.ts';
import { TAB_PATHS } from '../route.ts';
import { uuid } from '../uuid.ts';

/** More than this at once is hard to look through. */
const ENTRIES_MAX = 60;

type Row = {
  id: string;
  name: string;
  place: Place;
  amount: string;
  unit: Unit;
  expiresOn: string | null;
  /** The date is a guess of the program. */
  guessed: boolean;
  unsure: boolean;
  open: boolean;
};

type Props = {
  kitchen: Kitchen;
  actions: Actions;
};

export function PutAway({ kitchen, actions }: Props) {
  const today = kitchen.today();
  // Putting away what is on the shopping list counts as buying it.
  const listed = new Set(kitchen.getState().items.flatMap(({ wanted, name }) => (wanted ? [nameKey(name)] : [])));
  const ai = useAi(kitchen);
  const [photos, setPhotos] = useState<Photo[]>([]);
  const [rows, setRows] = useState<Row[]>([]);
  const [name, setName] = useState('');
  const [nameError, setNameError] = useState('');
  const [photoNote, setPhotoNote] = useState('');
  const [found, setFound] = useState('');
  const [error, setError] = useState('');
  const [leaving, setLeaving] = useState<(() => void) | null>(null);
  const field = useRef<HTMLInputElement>(null);
  const opener = useRef<HTMLElement | null>(null);
  const list = useRef<HTMLHeadingElement>(null);
  const stored = useRef(false);

  useLeaveGuard(rows.length > 0, (leave) => {
    opener.current = document.activeElement as HTMLElement;
    setLeaving(() => leave);
  });

  async function takePhotos(input: HTMLInputElement) {
    const files = [...(input.files ?? [])];
    input.value = '';
    if (!files.length) return;
    const room = PHOTOS_MAX - photos.length;
    const read = await Promise.all(files.slice(0, room).map(readPhoto));
    const good = read.filter((photo) => photo !== null);
    setPhotos((old) => [...old, ...good].slice(0, PHOTOS_MAX));
    if (good.length < read.length) setPhotoNote('یکی از فایل‌ها خوانده نشد؛ عکس دیگری انتخاب کنید.');
    else setPhotoNote(files.length > room ? `هر بار ${fa(PHOTOS_MAX)} عکس فرستاده می‌شود؛ بقیه را بعداً بفرستید.` : '');
  }

  async function scan() {
    setFound('');
    const images = photos.map(({ type, data }) => ({ type, data }));
    const entries = await ai.ask((asking, context) => asking.scan(context, images));
    if (!entries) return;
    const seen = entries.map(
      (entry): Row => ({
        id: uuid(),
        name: entry.name,
        place: entry.place,
        amount: writeNumber(entry.amount),
        unit: entry.unit ?? foodOf(entry.name)?.unit ?? 'piece',
        expiresOn: entry.expiresOn,
        guessed: entry.guessed,
        unsure: entry.unsure,
        open: false,
      }),
    );
    setPhotos([]);
    setRows((old) => [...seen, ...old].slice(0, ENTRIES_MAX));
    setFound(seen.length ? `${count(seen.length)} در عکس‌ها پیدا شد. نگاهی بیندازید و ثبت کنید.` : 'در این عکس‌ها ماده‌ی غذایی پیدا نشد.');
    if (seen.length) list.current?.focus();
  }

  function addByHand(event: FormEvent) {
    event.preventDefault();
    const wanted = displayName(name);
    if (!isValidItemName(wanted)) {
      setNameError('نام ماده‌ی غذایی را بنویسید.');
      return field.current?.focus();
    }
    if (rows.length >= ENTRIES_MAX) return setNameError(`هر بار ${fa(ENTRIES_MAX)} قلم ثبت می‌شود؛ اول این‌ها را ثبت کنید.`);
    const place = usualPlace(wanted);
    const expiresOn = guessExpiry(wanted, place, today);
    const row = { id: uuid(), name: wanted, place, amount: '', unit: foodOf(wanted)?.unit ?? 'piece', expiresOn };
    setRows([{ ...row, guessed: expiresOn !== null, unsure: false, open: true }, ...rows]);
    setName('');
    setNameError('');
    field.current?.focus();
  }

  const change = (id: string, part: Partial<Row>) => setRows((old) => old.map((row) => (row.id === id ? { ...row, ...part } : row)));

  function moveTo(row: Row, place: Place) {
    // A guess belongs to the place: meat lasts days in the fridge and months in the freezer.
    const isGuess = row.guessed || row.expiresOn === null;
    const expiresOn = isGuess ? guessExpiry(row.name, place, today) : row.expiresOn;
    change(row.id, { place, expiresOn, guessed: isGuess && expiresOn !== null });
  }

  const isWrong = (row: Row) => !isValidItemName(displayName(row.name)) || Number.isNaN(readNumber(row.amount));

  function store() {
    if (rows.some(isWrong)) {
      setRows(rows.map((row) => (isWrong(row) ? { ...row, open: true } : row)));
      return setError('نام یا مقدار بعضی قلم‌ها درست نیست؛ آن‌ها باز شده‌اند.');
    }
    const entries = rows.map((row): PantryEntry => {
      const amount = readNumber(row.amount);
      return {
        name: displayName(row.name),
        place: row.place,
        ...(amount === null ? {} : { amount, unit: row.unit }),
        // The kitchen makes the same guess, and then knows that it is one.
        ...(row.guessed ? {} : { expiresOn: row.expiresOn }),
      };
    });
    setError('');
    const result = actions.attempt(() => kitchen.putAway(entries));
    if (!result) return;
    stored.current = true;
    setRows([]);
    const { bought } = result;
    actions.setToast({ text: `${count(entries.length)} در خانه ثبت شد${bought.length ? ` و ${count(bought.length)} خریده شد` : ''}.` });
  }

  // Only once the guard above is gone.
  useEffect(() => {
    if (stored.current && !rows.length) location.hash = TAB_PATHS.home;
  }, [rows]);

  return (
    <div className="page">
      <section className={ai.connected ? 'camera-drop' : 'card'} aria-labelledby="scan-title">
        <CameraIcon />
        <h2 id="scan-title">از یخچال یا خریدها عکس بگیر</h2>
        {!ai.connected && <AiOffer>با هوش مصنوعی، از روی عکس معلوم می‌شود چه دارید؛ بدون آن قلم‌ها را با نام اضافه کنید.</AiOffer>}
        {ai.connected && (
          <>
            <p>از کیسه‌ی خرید، قفسه‌ی یخچال یا رسید فروشگاه عکس بگیرید. تا {fa(PHOTOS_MAX)} عکس با هم فرستاده می‌شود.</p>
            {photos.length < PHOTOS_MAX && !ai.busy && (
              <div className="photo-buttons">
                <label className="button button-primary only-touch">
                  <CameraIcon />
                  <span>عکس گرفتن</span>
                  <input type="file" accept="image/*" capture="environment" onChange={(event) => void takePhotos(event.target)} />
                </label>
                <label className="button button-secondary">
                  <PlusIcon />
                  <span>انتخاب عکس</span>
                  <input type="file" accept="image/*" multiple onChange={(event) => void takePhotos(event.target)} />
                </label>
              </div>
            )}
            {photos.length > 0 && (
              <ul className="photos">
                {photos.map((photo, index) => (
                  <li key={photo.id}>
                    <img src={photo.preview} alt={`عکس ${fa(index + 1)}`} />
                    <button
                      type="button"
                      aria-label={`حذف عکس ${fa(index + 1)}`}
                      onClick={() => !ai.busy && setPhotos(photos.filter((other) => other !== photo))}
                    >
                      <TrashIcon />
                    </button>
                  </li>
                ))}
              </ul>
            )}
            {photos.length > 0 && (
              <Button variant="primary" busy={ai.busy} onClick={() => void scan()}>
                <SparkIcon />
                <span>{ai.busy ? 'در حال نگاه کردن به عکس‌ها' : 'تشخیص بده چه چیزهایی است'}</span>
              </Button>
            )}
            <p className="hint" role="status">
              {photoNote || (ai.busy ? 'معمولاً کمتر از نیم دقیقه طول می‌کشد؛ تا تمام شود همین‌جا بمانید.' : '')}
            </p>
            {ai.problem && <AiFailed problem={ai.problem} />}
            <p className="hint">
              عکس‌ها کوچک می‌شوند و فقط برای تشخیص به سرویس هوش مصنوعی خودتان می‌روند؛ در برنامه نمی‌مانند.
            </p>
          </>
        )}
      </section>

      <form className="card" onSubmit={addByHand} noValidate>
        <label className="field-label" htmlFor="put-away-name">
          یا با نام اضافه کنید
        </label>
        <div className="compose-line">
          <input
            id="put-away-name"
            ref={field}
            type="text"
            autoComplete="off"
            enterKeyHint="done"
            dir="auto"
            placeholder="مثلاً ران مرغ"
            maxLength={ITEM_NAME_MAX}
            value={name}
            aria-invalid={nameError ? true : undefined}
            aria-describedby={nameError ? 'put-away-error' : undefined}
            onChange={(event) => setName(event.target.value)}
          />
          <Button variant="secondary" type="submit" className="add-button">
            <PlusIcon />
            <span>افزودن</span>
          </Button>
        </div>
        {nameError && (
          <p className="field-error" id="put-away-error" role="alert">
            <WarningIcon />
            <span>{nameError}</span>
          </p>
        )}
      </form>

      <section aria-labelledby="entries-title">
        <h2 id="entries-title" ref={list} tabIndex={-1}>
          آماده‌ی ثبت {rows.length > 0 && <span className="section-note">{count(rows.length)}</span>}
        </h2>
        <p role="status">{found}</p>
        {rows.length === 0 && !found && <p className="hint">چیزهایی که اضافه می‌کنید اول اینجا می‌آیند تا جا، مقدار و تاریخشان را ببینید.</p>}
        <ul className="entries">
          {rows.map((row) => (
            <Entry
              key={row.id}
              row={row}
              today={today}
              listed={listed.has(nameKey(row.name))}
              onChange={(part) => change(row.id, part)}
              onMove={(place) => moveTo(row, place)}
              onRemove={() => {
                setRows(rows.filter((other) => other !== row));
                list.current?.focus();
              }}
            />
          ))}
        </ul>
        {error && <Notice tone="problem">{error}</Notice>}
        {rows.length > 0 && (
          <Button variant="basil" className="wide" onClick={store}>
            ثبت {count(rows.length)} در خانه
          </Button>
        )}
      </section>

      {leaving && (
        <ConfirmDialog
          title="ثبت‌نشده می‌ماند"
          text={`${count(rows.length)} هنوز در خانه ثبت نشده است. اگر بروید پاک می‌شود.`}
          safeLabel="می‌مانم"
          confirmLabel="پاک شود"
          opener={opener}
          onSafe={() => setLeaving(null)}
          onConfirm={() => {
            setLeaving(null);
            leaving();
          }}
        />
      )}
    </div>
  );
}

type EntryProps = {
  row: Row;
  today: string;
  listed: boolean;
  onChange(part: Partial<Row>): void;
  onMove(place: Place): void;
  onRemove(): void;
};

function Entry({ row, today, listed, onChange, onMove, onRemove }: EntryProps) {
  const amount = readNumber(row.amount);
  const lot = { ...row, amount: Number.isNaN(amount) ? null : amount };
  return (
    <li className="entry">
      <div className="entry-head">
        <FoodMark name={row.name} />
        <div className="entry-text">
          <h3>
            <bdi dir="auto">{row.name || 'بدون نام'}</bdi>
          </h3>
          <p className="meta">{lotLabel(lot, today)}</p>
          {row.unsure && (
            <p className="tag tag-warning">
              <WarningIcon />
              خوب دیده نشد؛ نگاهی بیندازید
            </p>
          )}
          {listed && (
            <p className="tag">
              <BasketIcon />
              در فهرست خرید است و خریده حساب می‌شود
            </p>
          )}
        </div>
        <div className="entry-actions">
          <button type="button" className="text-action" aria-expanded={row.open} aria-label={`اصلاح ${row.name}`} onClick={() => onChange({ open: !row.open })}>
            {row.open ? 'بستن' : 'اصلاح'}
          </button>
          <button type="button" className="text-action text-danger" aria-label={`برداشتن ${row.name} از این فهرست`} onClick={onRemove}>
            برداشتن
          </button>
        </div>
      </div>
      {row.open && (
        <div className="entry-fields">
          <label className="choice">
            <span className="choice-label">نام</span>
            <input type="text" dir="auto" autoComplete="off" maxLength={ITEM_NAME_MAX} value={row.name} onChange={(event) => onChange({ name: event.target.value, unsure: false })} />
          </label>
          <PlaceSelect value={row.place} onChange={onMove} />
          <AmountField text={row.amount} unit={row.unit} onChange={({ text = row.amount, unit = row.unit }) => onChange({ amount: text, unit, unsure: false })} />
          <DateField
            label={row.guessed ? 'مصرف تا (حدسی)' : 'مصرف تا'}
            value={row.expiresOn}
            today={today}
            onChange={(expiresOn) => onChange({ expiresOn, guessed: false })}
          />
        </div>
      )}
    </li>
  );
}

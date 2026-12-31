// What the cook in the middle of the bar offers: the ways to a meal, from what is at home to a wish.
import { type FormEvent, type KeyboardEvent, type ReactNode, useEffect, useRef, useState } from 'react';
import type { Recipes } from '../../../core/api.ts';
import { fa } from '../format.ts';
import { newPlanPath, PUT_AWAY_PATH, WRITE_RECIPE_PATH } from '../route.ts';
import { useAi } from '../useAi.ts';
import { useRead } from '../useRead.ts';
import { Bashi } from './brand.tsx';
import { Button } from './Button.tsx';
import { CalendarIcon, CameraIcon, CloseIcon, EditIcon, SparkIcon, TickIcon } from './icons.tsx';

/** As long as the server takes it: see WISH_MAX in PlanEditor.tsx. */
const WISH_MAX = 500;

type Props = {
  rev: number | undefined;
  /** Shows the recipes that need no shopping. */
  onReady(): void;
  /** Takes a wish like "فردا ناهار برای ۶ نفر قورمه‌سبزی" to the page of a new plan. */
  onWish(text: string): void;
  onClose(): void;
};

export function BashiSheet({ rev, onReady, onWish, onClose }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const recipes = useRead<Recipes>('/api/recipes', rev);
  const ai = useAi();
  const [wish, setWish] = useState('');
  const ready = recipes.data?.recipes.filter(({ missing }) => missing === 0).length;

  useEffect(() => {
    const element = dialog.current!;
    element.showModal();
    // The title, not the first link: nothing is chosen yet.
    element.querySelector('h2')?.focus();
    return () => element.close();
  }, []);

  function ask(event: FormEvent) {
    event.preventDefault();
    if (wish.trim().length > 1) onWish(wish.trim());
  }

  function onKeyDown(event: KeyboardEvent) {
    if (event.key !== 'Tab') return;
    // A modal dialog still lets Tab leave for the browser's own controls.
    const places = [...dialog.current!.querySelectorAll<HTMLElement>('a, button, textarea')];
    const at = places.indexOf(document.activeElement as HTMLElement);
    if (event.shiftKey ? at > 0 : at < places.length - 1) return;
    event.preventDefault();
    places.at(event.shiftKey ? -1 : 0)?.focus();
  }

  return (
    <dialog
      ref={dialog}
      className="bashi-sheet"
      aria-modal="true"
      aria-labelledby="bashi-title"
      onKeyDown={onKeyDown}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      onClose={() => {
        if (!dialog.current?.open) onClose();
      }}
      // The dialog itself is only hit outside of what is in it.
      onClick={(event) => event.target === dialog.current && onClose()}
    >
      <div className="bashi-inner">
        <span className="sheet-handle" aria-hidden="true" />
        <header className="bashi-head">
          <Bashi mood="thinking" />
          <div>
            <h2 id="bashi-title" tabIndex={-1}>
              چی بپزیم؟
            </h2>
            <p>بگو چه خبر است تا سفره را بچینیم</p>
          </div>
          <button type="button" className="icon-button" aria-label="بستن" onClick={onClose}>
            <CloseIcon />
          </button>
        </header>

        <div className="bashi-choices">
          <button type="button" className="bashi-choice" onClick={onReady}>
            <Choice mood="khoresh" icon={<TickIcon />} title="با چیزهایی که داریم">
              {ready === undefined ? 'غذاهایی که خرید لازم ندارند' : ready ? `${fa(ready)} غذا بدون خرید آماده است` : 'فعلاً هیچ غذایی بدون خرید نمی‌شود'}
            </Choice>
          </button>
          <a className="bashi-choice" href={PUT_AWAY_PATH} onClick={onClose}>
            <Choice mood="polo" icon={<CameraIcon />} title={ai.configured ? 'از یخچال یا خریدها عکس بگیر' : 'بگو چه چیزهایی در خانه هست'}>
              موجودی را ثبت کن تا پیشنهادها دقیق شوند
            </Choice>
          </a>
          {ai.configured ? (
            <form className="bashi-wish" onSubmit={ask}>
              <label htmlFor="bashi-wish">بنویس چه می‌خواهی:</label>
              <textarea
                id="bashi-wish"
                rows={2}
                dir="auto"
                maxLength={WISH_MAX}
                placeholder="مثلاً جمعه ناهار قورمه‌سبزی برای ۶ نفر"
                value={wish}
                onChange={(event) => setWish(event.target.value)}
              />
              <Button variant="primary" type="submit">
                <SparkIcon />
                <span>بچینیم!</span>
              </Button>
            </form>
          ) : (
            <a className="bashi-choice" href={newPlanPath()} onClick={onClose}>
              <Choice mood="feast" icon={<CalendarIcon />} title="یک سفره بچین">
                غذاها و ساعت را بگو؛ خرید و وقت شروع حساب می‌شود
              </Choice>
            </a>
          )}
          <a className="bashi-choice" href={WRITE_RECIPE_PATH} onClick={onClose}>
            <Choice mood="fast" icon={<EditIcon />} title="یک رسپی تازه بساز">
              دستور غذای خودت را برای خانه نگه دار
            </Choice>
          </a>
        </div>
      </div>
    </dialog>
  );
}

function Choice({ mood, icon, title, children }: { mood: string; icon: ReactNode; title: string; children: ReactNode }) {
  return (
    <>
      <span className="tile-icon" data-mood={mood}>
        {icon}
      </span>
      <span className="choice-text">
        <strong>{title}</strong>
        <span>{children}</span>
      </span>
    </>
  );
}

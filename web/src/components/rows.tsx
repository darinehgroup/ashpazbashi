// Parts shared by the rows and lists of the items.
import { type KeyboardEvent, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { type Actions, NEEDS_NET as NOT_NOW } from '../actions.tsx';
import type { Failure } from '../api.ts';
import { Button } from './Button.tsx';
import { Bashi } from './brand.tsx';
import { HourglassIcon, MenuDotsIcon } from './icons.tsx';

/** The small menu of a row, with its one action. */
/** The room a menu leaves at the side of the screen. */
const EDGE = 4;

export function RowMenu({
  name,
  label,
  off,
  onPick,
}: {
  name: string;
  label: string;
  /** The action cannot be done now; pressing it says why. */
  off?: boolean;
  onPick(keyboard: boolean): void;
}) {
  const [open, setOpen] = useState(false);
  const [up, setUp] = useState(false);
  const [shift, setShift] = useState(0);
  const box = useRef<HTMLDivElement>(null);
  const toggle = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    function outside(event: PointerEvent) {
      if (!box.current?.contains(event.target as Node)) setOpen(false);
    }
    document.addEventListener('pointerdown', outside);
    return () => document.removeEventListener('pointerdown', outside);
  }, [open]);

  // Near the end of the screen it opens upwards, and it is moved in from the side it would stick out of.
  useLayoutEffect(() => {
    if (!open) {
      setUp(false);
      return setShift(0);
    }
    const tabs = document.querySelector('.tabs');
    // It floats a little above the end of the screen.
    const bottomBar = tabs && tabs.clientWidth > window.innerWidth / 2 ? window.innerHeight - tabs.getBoundingClientRect().top : 0;
    const { left, right, bottom } = panel.current!.getBoundingClientRect();
    setUp(bottom > window.innerHeight - bottomBar);
    setShift(Math.min(0, document.documentElement.clientWidth - EDGE - right) || Math.max(0, EDGE - left));
  }, [open]);

  function onKeyDown(event: KeyboardEvent) {
    if (event.key !== 'Escape' || !open) return;
    event.preventDefault();
    setOpen(false);
    toggle.current?.focus();
  }

  return (
    <div
      className="row-menu"
      ref={box}
      onKeyDown={onKeyDown}
      // Some browsers do not focus a clicked button; then there is no new focus to judge by.
      onBlur={(event) => event.relatedTarget && !box.current?.contains(event.relatedTarget) && setOpen(false)}
    >
      <button
        type="button"
        className="row-menu-toggle"
        ref={toggle}
        aria-expanded={open}
        aria-label={`گزینه‌های ${name}`}
        onClick={() => setOpen(!open)}
      >
        <MenuDotsIcon />
      </button>
      {open && (
        <div className={`row-menu-panel${up ? ' row-menu-up' : ''}`} ref={panel} style={{ translate: `${shift}px` }}>
          <button
            type="button"
            aria-label={off ? `${label}، ${name}، ${NOT_NOW}` : `${name} را ${label}`}
            aria-disabled={off || undefined}
            onClick={(event) => {
              setOpen(false);
              onPick(event.detail === 0);
            }}
          >
            {label}
          </button>
        </div>
      )}
    </div>
  );
}

/** Hidden until the keyboard reaches it; a short way to the action of the message. */
export function Jump({ actions, place }: { actions: Actions; place: string }) {
  if (actions.jumpAt !== place) return null;
  return (
    <button type="button" className="jump" onClick={() => document.querySelector<HTMLElement>('.toast button')?.focus()}>
      رفتن به پیام اخیر
    </button>
  );
}

/** A thing that has not been sent yet. */
export function Waiting() {
  return (
    <span className="wait">
      <HourglassIcon />
      در انتظار ارسال
    </span>
  );
}

/** A row that lights up for a moment. */
export function useFlash<T extends HTMLElement>(actions: Actions, key: string) {
  const ref = useRef<T>(null);
  const flash = actions.flash?.key === key ? actions.flash : null;
  useEffect(() => {
    if (!flash) return;
    if (flash.scroll) ref.current?.scrollIntoView({ block: 'nearest' });
    // The class goes and comes again, so the next flash starts anew.
    ref.current?.classList.add('flash');
    const timer = setTimeout(actions.endFlash, 1500);
    return () => {
      clearTimeout(timer);
      ref.current?.classList.remove('flash');
    };
  }, [flash]);
  return ref;
}

/** Stand-ins while the first answer is on its way. */
export function Placeholder({ text, shape }: { text: string; shape: 'shop' | 'home' | 'history' | 'dish' }) {
  return (
    <div className="placeholder">
      <Bashi mood="thinking" />
      <p role="status">{text}</p>
      <div aria-hidden="true">
        {[0, 1, 2, 3].map((row) => (
          <div key={row} className={`placeholder-row placeholder-${shape}`}>
            <i />
            <i />
            <i />
          </div>
        ))}
      </div>
    </div>
  );
}

export function LoadFailed({ title, failure, onRetry }: { title: string; failure: Failure; onRetry(): void }) {
  return (
    <div className="load-failed" role="alert">
      <Bashi mood="oops" />
      <p className="load-failed-title">{title}</p>
      <p>{failure.status === 0 ? 'یه چیزی ته گرفت. دوباره امتحان کن.' : failure.message}</p>
      <Button variant="secondary" onClick={onRetry}>
        تلاش دوباره
      </Button>
    </div>
  );
}

import { type KeyboardEvent, type RefObject, useEffect, useId, useRef } from 'react';
import { Button } from './Button.tsx';
import { Notice } from './Notice.tsx';

type Props = {
  title: string;
  text: string;
  safeLabel: string;
  confirmLabel: string;
  busyLabel: string;
  busy: boolean;
  error: string;
  /** Gets the focus back; some browsers do not focus a button when it is clicked. */
  opener: RefObject<HTMLButtonElement | null>;
  onSafe(): void;
  onConfirm(): void;
};

export function ConfirmDialog(props: Props) {
  const { title, text, safeLabel, confirmLabel, busyLabel, busy, error, opener, onSafe, onConfirm } = props;
  const dialog = useRef<HTMLDialogElement>(null);
  const safe = useRef<HTMLButtonElement>(null);
  const id = useId();

  useEffect(() => {
    const element = dialog.current!;
    element.showModal();
    safe.current?.focus();
    return () => {
      element.close();
      opener.current?.focus();
    };
  }, []);

  function onKeyDown(event: KeyboardEvent) {
    if (event.key === 'Escape') {
      event.preventDefault();
      if (!busy) onSafe();
    }
    if (event.key === 'Tab') {
      // A modal dialog still lets Tab leave for the browser's own controls.
      const buttons = [...dialog.current!.querySelectorAll('button')];
      const next = buttons.indexOf(document.activeElement as HTMLButtonElement) + (event.shiftKey ? -1 : 1);
      event.preventDefault();
      buttons.at(next % buttons.length)?.focus();
    }
  }

  return (
    <dialog
      ref={dialog}
      className="dialog"
      aria-modal="true"
      aria-labelledby={`${id}-title`}
      aria-describedby={`${id}-text`}
      onKeyDown={onKeyDown}
      // The back gesture of a phone arrives as cancel, and sometimes only as close.
      onCancel={(event) => {
        event.preventDefault();
        if (!busy) onSafe();
      }}
      onClose={() => {
        if (!dialog.current?.open) onSafe();
      }}
    >
      <h2 id={`${id}-title`}>{title}</h2>
      <p id={`${id}-text`}>{text}</p>
      {error && <Notice tone="problem">{error}</Notice>}
      <div className="dialog-actions">
        <Button variant="secondary" ref={safe} inactive={busy} onClick={onSafe}>
          {safeLabel}
        </Button>
        <Button variant="danger-solid" busy={busy} onClick={onConfirm}>
          {busy ? busyLabel : confirmLabel}
        </Button>
      </div>
      <p className="visually-hidden" role="status">
        {busy ? busyLabel : ''}
      </p>
    </dialog>
  );
}

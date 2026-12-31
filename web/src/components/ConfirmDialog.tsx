import { type KeyboardEvent, type ReactNode, type RefObject, useEffect, useId, useRef } from 'react';
import { Button } from './Button.tsx';

type Props = {
  title: ReactNode;
  text: ReactNode;
  /** A second paragraph under the text. */
  detail?: ReactNode;
  safeLabel: ReactNode;
  confirmLabel: ReactNode;
  /** 'secondary' for a second action that destroys nothing. */
  confirmVariant?: 'danger-solid' | 'secondary';
  /** Gets the focus back; some browsers do not focus a button when it is clicked. */
  opener: RefObject<HTMLElement | null>;
  onSafe(): void;
  onConfirm(): void;
};

export function ConfirmDialog(props: Props) {
  const { title, text, detail, safeLabel, confirmLabel, opener, onSafe, onConfirm } = props;
  const { confirmVariant = 'danger-solid' } = props;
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
      onSafe();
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
        onSafe();
      }}
      onClose={() => {
        if (!dialog.current?.open) onSafe();
      }}
    >
      <h2 id={`${id}-title`}>{title}</h2>
      <div className="dialog-text" id={`${id}-text`}>
        <p>{text}</p>
        {detail && <p>{detail}</p>}
      </div>
      <div className="dialog-actions">
        <Button variant="secondary" ref={safe} onClick={onSafe}>
          <span>{safeLabel}</span>
        </Button>
        <Button variant={confirmVariant} onClick={onConfirm}>
          <span>{confirmLabel}</span>
        </Button>
      </div>
    </dialog>
  );
}

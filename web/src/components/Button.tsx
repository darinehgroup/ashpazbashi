import type { ButtonHTMLAttributes, Ref } from 'react';
import { Dots } from './Waiting.tsx';

type Props = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant: 'primary' | 'basil' | 'secondary' | 'danger' | 'danger-solid' | 'quiet';
  /** A request is running: dots next to the text, further presses do nothing. */
  busy?: boolean;
  inactive?: boolean;
  /** Set while this cannot be done without a connection: it looks so, and a press says why. */
  offline?: (() => void) | undefined;
  ref?: Ref<HTMLButtonElement>;
};

/** Uses aria-disabled, not disabled, so that the button keeps the keyboard focus. */
export function Button({ variant, busy, inactive, offline, onClick, className = '', children, ...props }: Props) {
  const off = busy || inactive || offline;
  return (
    <button
      type="button"
      {...props}
      className={`button button-${variant} ${offline ? 'is-off' : ''} ${className}`}
      aria-disabled={off ? true : undefined}
      onClick={(event) => {
        if (!off) return onClick?.(event);
        event.preventDefault();
        offline?.();
      }}
    >
      {children}
      {busy && <Dots />}
    </button>
  );
}

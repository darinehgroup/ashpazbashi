import type { ButtonHTMLAttributes, Ref } from 'react';
import { Dots } from './Waiting.tsx';

type Props = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant: 'primary' | 'basil' | 'secondary' | 'danger' | 'danger-solid' | 'quiet';
  /** It is being done: dots next to the text, further presses do nothing. */
  busy?: boolean;
  inactive?: boolean;
  ref?: Ref<HTMLButtonElement>;
};

/** Uses aria-disabled, not disabled, so that the button keeps the keyboard focus. */
export function Button({ variant, busy, inactive, onClick, className = '', children, ...props }: Props) {
  const off = busy || inactive;
  return (
    <button
      type="button"
      {...props}
      className={`button button-${variant} ${className}`}
      aria-disabled={off ? true : undefined}
      onClick={(event) => {
        if (!off) return onClick?.(event);
        event.preventDefault();
      }}
    >
      {children}
      {busy && <Dots />}
    </button>
  );
}

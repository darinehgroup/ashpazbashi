import { type InputHTMLAttributes, type Ref, useId } from 'react';
import { WarningIcon } from './icons.tsx';

type Props = InputHTMLAttributes<HTMLInputElement> & {
  label: string;
  error?: string;
  /** A line under the field that says what belongs in it. */
  hint?: string;
  /** The error is spoken when it appears, also while the field does not have the focus. */
  announce?: boolean;
  ref?: Ref<HTMLInputElement>;
};

export function TextField({ label, error, hint, announce, ...props }: Props) {
  const id = useId();
  const errorId = `${id}-error`;
  const hintId = `${id}-hint`;
  const described = [hint && hintId, error && errorId].filter(Boolean).join(' ');
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <input
        type="text"
        {...props}
        id={id}
        aria-invalid={error ? true : undefined}
        aria-describedby={described || undefined}
      />
      {hint && (
        <p className="field-hint" id={hintId}>
          {hint}
        </p>
      )}
      {error && (
        <p className="field-error" id={errorId} role={announce ? 'alert' : undefined}>
          <WarningIcon />
          <span>{error}</span>
        </p>
      )}
    </div>
  );
}

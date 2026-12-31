import { type ComponentProps, useState } from 'react';
import { TextField } from './TextField.tsx';

type Props = Omit<ComponentProps<typeof TextField>, 'type' | 'dir'>;

/** A password that can be looked at: nobody types it twice to be sure. */
export function PasswordField(props: Props) {
  const [shown, setShown] = useState(false);
  return (
    <div className="password">
      <TextField
        {...props}
        type={shown ? 'text' : 'password'}
        dir="ltr"
        autoCapitalize="none"
        autoCorrect="off"
        spellCheck={false}
      />
      <button type="button" className="password-eye" aria-pressed={shown} onClick={() => setShown(!shown)}>
        {shown ? 'پنهان کن' : 'نشان بده'}
        <span className="visually-hidden"> رمز را</span>
      </button>
    </div>
  );
}

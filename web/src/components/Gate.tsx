import type { ReactNode } from 'react';
import { BrandMark } from './icons.tsx';

type Props = {
  art: ReactNode;
  /** The sheet of the invitation and of signing in with a code, as drawn for step 3. */
  invitation?: boolean;
  children: ReactNode;
};

/** The sheet of paper of every screen before signing in. */
export function Gate({ art, invitation, children }: Props) {
  return (
    <main className={invitation ? 'gate gate-invitation' : 'gate'}>
      <div className="sheet">
        <header className="masthead">
          <p className="brand">
            <BrandMark />
            <span>آشپزباشی</span>
          </p>
          {art}
        </header>
        {children}
      </div>
    </main>
  );
}

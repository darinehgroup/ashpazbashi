import type { ReactNode } from 'react';
import { BrandMark } from './icons.tsx';

/** The sheet of paper of every screen before signing in. */
export function Gate({ art, children }: { art: ReactNode; children: ReactNode }) {
  return (
    <main className="gate">
      <div className="sheet">
        <header className="masthead">
          <p className="brand">
            <BrandMark />
            <span>سبد خانه</span>
          </p>
          {art}
        </header>
        {children}
      </div>
    </main>
  );
}

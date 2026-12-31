import type { ReactNode } from 'react';
import { Bashi, type Mood, Wordmark } from './brand.tsx';

/** Every screen before signing in: the name in large, the cook, and one thing to do. */
export function Gate({ mood = 'happy', children }: { mood?: Mood; children: ReactNode }) {
  return (
    <main className="gate">
      <header className="gate-hero">
        <Wordmark />
        <p className="visually-hidden">آشپزباشی</p>
        <Bashi mood={mood} />
        <p>سفره‌ی گرم خانه، بی‌دردسر و با هم</p>
      </header>
      <div className="gate-body">{children}</div>
    </main>
  );
}

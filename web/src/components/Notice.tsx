import type { ReactNode } from 'react';
import { WarningIcon } from './icons.tsx';

type Props = {
  /** 'problem' is a failure that needs the user; it is announced at once. */
  tone: 'info' | 'problem';
  children: ReactNode;
  action?: ReactNode;
};

/** A warning that stays until its cause is gone. */
export function Notice({ tone, children, action }: Props) {
  return (
    <div className={`notice notice-${tone}`} role={tone === 'problem' ? 'alert' : 'status'}>
      {tone === 'problem' && <WarningIcon />}
      <div className="notice-text">{children}</div>
      {action}
    </div>
  );
}

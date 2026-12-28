import { useEffect, useState } from 'react';

export type ToastMessage = { text: string; action?: { label: string; run(): void } };

/**
 * The one transient message; a new one replaces the old. Keep it mounted while empty:
 * screen readers only announce what appears inside a live region that already exists.
 */
export function Toast({ message, onDone }: { message: ToastMessage | null; onDone(): void }) {
  const [focused, setFocused] = useState(false);

  useEffect(() => {
    if (!message || focused) return;
    const timer = setTimeout(onDone, message.action ? 10_000 : 5_000);
    return () => clearTimeout(timer);
  }, [message, focused]);

  return (
    <div className="toast-anchor" role="status">
      {message && (
        <div className="toast" onFocus={() => setFocused(true)} onBlur={() => setFocused(false)}>
          <p>{message.text}</p>
          {message.action && (
            <button
              type="button"
              onClick={() => {
                message.action?.run();
                setFocused(false);
                onDone();
              }}
            >
              {message.action.label}
            </button>
          )}
        </div>
      )}
    </div>
  );
}

import { useEffect, useLayoutEffect, useRef, useState } from 'react';

export type ToastMessage = { text: string; action?: { label: string; run(): void } };

/**
 * The one transient message; a new one replaces the old. Keep it mounted while empty:
 * screen readers only announce what appears inside a live region that already exists.
 */
export function Toast({ message, onDone }: { message: ToastMessage | null; onDone(): void }) {
  const [focused, setFocused] = useState(false);
  const box = useRef<HTMLDivElement>(null);

  // A removed button sends no blur, so after every change ask the document where the focus is.
  // Before the paint: a message is never on screen with the focus state of the one before it.
  useLayoutEffect(() => setFocused(box.current?.contains(document.activeElement) ?? false), [message]);

  useEffect(() => {
    if (!message || focused) return;
    const timer = setTimeout(onDone, message.action ? 10_000 : 5_000);
    return () => clearTimeout(timer);
  }, [message, focused]);

  return (
    <div className="toast-anchor" role="status">
      {message && (
        <div className="toast" ref={box} onFocus={() => setFocused(true)} onBlur={() => setFocused(false)}>
          <p>{message.text}</p>
          {message.action && (
            <button
              type="button"
              onClick={() => {
                // In this order, a message that the action shows is the one that stays.
                onDone();
                message.action?.run();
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

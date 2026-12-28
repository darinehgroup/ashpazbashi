import { type ReactNode, useEffect, useLayoutEffect, useRef, useState } from 'react';

export type ToastMessage = {
  text: ReactNode;
  /** keyboard is true when it was not a pointer that pressed the action. */
  action?: { label: string; run(keyboard: boolean): void };
  /** Milliseconds; without it 10 seconds with an action and 5 without. */
  duration?: number;
};

type Props = {
  message: ToastMessage | null;
  onDone(): void;
  /** Stays above the message, in the same place over the content. */
  children?: ReactNode;
};

/**
 * The one transient message; a new one replaces the old. Keep it mounted while empty:
 * screen readers only announce what appears inside a live region that already exists.
 */
export function Toast({ message, onDone, children }: Props) {
  const [focused, setFocused] = useState(false);
  const [hovered, setHovered] = useState(false);
  const box = useRef<HTMLDivElement>(null);

  // A removed button sends no blur, so after every change ask the document where the focus is.
  // Before the paint: a message is never on screen with the focus state of the one before it.
  useLayoutEffect(() => {
    setFocused(box.current?.contains(document.activeElement) ?? false);
    setHovered(box.current?.matches(':hover') ?? false);
  }, [message]);

  useEffect(() => {
    if (!message || focused || hovered) return;
    const timer = setTimeout(onDone, message.duration ?? (message.action ? 10_000 : 5_000));
    return () => clearTimeout(timer);
  }, [message, focused, hovered]);

  return (
    <div className="toast-anchor">
      <div className="dock">
        {children}
        <div role="status">
          {message && (
            <div
              className="toast"
              ref={box}
              onFocus={() => setFocused(true)}
              onBlur={() => setFocused(false)}
              // A finger does not hover; only a mouse or pen holds the message open.
              onPointerEnter={(event) => event.pointerType !== 'touch' && setHovered(true)}
              onPointerLeave={() => setHovered(false)}
            >
              <p>{message.text}</p>
              {message.action && (
                <button
                  type="button"
                  onClick={(event) => {
                    // In this order, a message that the action shows is the one that stays.
                    onDone();
                    message.action?.run(event.detail === 0);
                  }}
                >
                  {message.action.label}
                </button>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

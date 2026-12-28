// The bar of a lost connection. While all is well there is no sign of the connection at all.
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { updatedLabel } from '../format.ts';
import { useCut } from '../hooks.ts';
import type { Cut } from '../net.ts';
import { NoSignalIcon } from './icons.tsx';
import { Dots } from './Waiting.tsx';

/** "در حال فرستادن…" is not shown for a shorter time than this. */
const SENDING_MS = 600;

const TITLES: Record<Exclude<Cut, null>, string> = {
  device: 'اینترنت قطع است. آخرین فهرست را می‌بینید.',
  server: 'به سبد خانه وصل نمی‌شویم. آخرین فهرست را می‌بینید.',
};

type Props = {
  /** How many "add" and "buy" wait to be sent. */
  queued: number;
  /** How many answers of the server have come; the bar leaves only after a fresh one. */
  loads: number;
  /** Set when the app has not heard from the server since it was opened. */
  savedAt: number | null;
  now: number;
  timeZone: string | undefined;
  onRetry(): void;
};

export function ConnectionBar({ queued, loads, savedAt, now, timeZone, onRetry }: Props) {
  const cut = useCut();
  const [shown, setShown] = useState(cut !== null);
  const [announcement, setAnnouncement] = useState(cut ? TITLES[cut] : '');
  const last = useRef<Exclude<Cut, null>>(cut ?? 'device');
  const loadsWhenCut = useRef(loads);
  const sendingSince = useRef<number | null>(null);
  const bar = useRef<HTMLDivElement>(null);
  if (cut) {
    last.current = cut;
    loadsWhenCut.current = loads;
    sendingSince.current = null;
  }
  const visible = cut !== null || shown;
  const sending = cut === null && shown && queued > 0;

  useEffect(() => {
    if (cut) {
      setShown(true);
      return setAnnouncement(TITLES[cut]);
    }
    if (!shown) return;
    if (queued > 0) {
      sendingSince.current ??= Date.now();
      return;
    }
    // The network alone is not enough: the list on the screen must be fresh.
    if (loads <= loadsWhenCut.current) return;
    const since = sendingSince.current;
    const timer = setTimeout(
      () => {
        setShown(false);
        sendingSince.current = null;
        setAnnouncement('دوباره وصل شدید. همه‌چیز فرستاده شد.');
      },
      since === null ? 0 : Math.max(0, SENDING_MS - (Date.now() - since)),
    );
    return () => clearTimeout(timer);
  }, [cut, queued, loads, shown]);

  // What sticks to the top of the lists stands under the bar. And further down the page, the rows
  // must not move under a finger when the bar comes, goes or changes its height.
  const taken = useRef(0);
  function keepPlace() {
    const element = bar.current;
    const root = document.documentElement.style;
    let next = 0;
    if (element) {
      const style = getComputedStyle(element);
      root.setProperty('--bar-height', style.position === 'sticky' ? `${element.offsetHeight}px` : '0px');
      next = element.offsetHeight + parseFloat(style.marginTop) + parseFloat(style.marginBottom);
    } else root.removeProperty('--bar-height');
    if (next !== taken.current && window.scrollY > 0) {
      window.scrollBy({ top: next - taken.current, behavior: 'instant' });
    }
    taken.current = next;
  }
  // After every render, so that it is done before KeepPlace, further out, looks at where the rows are.
  useLayoutEffect(keepPlace);
  // And for what changes the height without a render, such as turning the phone.
  useLayoutEffect(() => {
    if (!bar.current) return;
    const observer = new ResizeObserver(keepPlace);
    observer.observe(bar.current);
    return () => observer.disconnect();
  }, [visible]);
  useLayoutEffect(() => () => void document.documentElement.style.removeProperty('--bar-height'), []);

  const count = queued > 0 && <span className="net-count">{queued.toLocaleString('fa-IR')} کار در انتظار ارسال</span>;

  return (
    <>
      {/* Said once when the connection goes and once when it is back; the count is not read at every tap. */}
      <p className="visually-hidden" role="status">
        {announcement}
      </p>
      {visible && (
        <div className="net" ref={bar}>
          <NoSignalIcon />
          <div className="net-text">
            {sending ? (
              <p className="net-title">
                در حال فرستادن… <Dots />
              </p>
            ) : (
              <>
                <p className="net-title">{TITLES[last.current]}</p>
                {(count || savedAt !== null || last.current === 'server') && (
                  <div className="net-more">
                    {count}
                    {savedAt !== null && timeZone && <span>آخرین به‌روزرسانی: {updatedLabel(savedAt, now, timeZone)}</span>}
                    {last.current === 'server' && (
                      <button type="button" className="net-retry" onClick={onRetry}>
                        تلاش دوباره
                      </button>
                    )}
                  </div>
                )}
              </>
            )}
          </div>
        </div>
      )}
    </>
  );
}

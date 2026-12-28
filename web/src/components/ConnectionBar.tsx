// The bar of a lost connection. While all is well there is no sign of the connection at all.
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { Failure } from '../api.ts';
import { updatedLabel } from '../format.ts';
import { useCut } from '../hooks.ts';
import { type Cut, isUnreachable } from '../net.ts';
import { NoSignalIcon } from './icons.tsx';
import { Dots } from './Waiting.tsx';

/** "در حال فرستادن…" is not shown for a shorter time than this. */
const SENDING_MS = 600;

const TITLES: Record<Exclude<Cut, null>, string> = {
  device: 'اینترنت قطع است.',
  server: 'به سبد خانه وصل نمی‌شویم.',
};

const ABOUT_THE_LIST = 'آخرین فهرست را می‌بینید.';

type Props = {
  /** How many actions wait to be sent. */
  queued: number;
  /** The server answers, but does not take them now; the rows go on saying that they wait. */
  stuck: boolean;
  /** How many answers of the server have come; the bar leaves only after a fresh one. */
  loads: number;
  /** Why the last load failed. A server that answers with an error is said on the page instead. */
  loadError: Failure | null;
  /** Set when the app has not heard from the server since it was opened. */
  savedAt: number | null;
  now: number;
  timeZone: string | undefined;
  /** What the lost connection means on this page; without it, the text of the lists. */
  about?: string | undefined;
  onRetry(): void;
};

export function ConnectionBar(props: Props) {
  const { queued, stuck, loads, loadError, savedAt, now, timeZone, about, onRetry } = props;
  const cut = useCut();
  const title = (of: Exclude<Cut, null>) => `${TITLES[of]} ${about ?? ABOUT_THE_LIST}`;
  // How old the list is says nothing about a page without it.
  const age = about === undefined ? savedAt : null;
  const [shown, setShown] = useState(cut !== null);
  const [announcement, setAnnouncement] = useState(cut ? title(cut) : '');
  const last = useRef<Exclude<Cut, null>>(cut ?? 'device');
  const loadsWhenCut = useRef(loads);
  const errorWhenCut = useRef(loadError);
  /** Since when "در حال فرستادن…" is shown. It stays until the bar leaves, also with nothing left to send. */
  const [sendingSince, setSendingSince] = useState<number | null>(null);
  const bar = useRef<HTMLDivElement>(null);
  if (cut) {
    last.current = cut;
    loadsWhenCut.current = loads;
    errorWhenCut.current = loadError;
  }
  // Set while rendering, so that no frame in between shows the offline text again.
  const interrupted = cut !== null || stuck;
  if (sendingSince !== null && interrupted) setSendingSince(null);
  if (sendingSince === null && !interrupted && shown && queued > 0) setSendingSince(Date.now());
  // A server that refuses what waits is there: neither text of the bar is true any more.
  const visible = cut !== null || (shown && !stuck);
  const sending = !interrupted && sendingSince !== null;

  useEffect(() => {
    if (cut) {
      setShown(true);
      return setAnnouncement(title(cut));
    }
    if (!shown) return;
    if (stuck) {
      setShown(false);
      return setAnnouncement('دوباره وصل شدید.');
    }
    if (queued > 0) return;
    // The network alone is not enough: the list on the screen must be fresh, or the server must have
    // said why it is not, which the page then tells.
    const fresh = loads > loadsWhenCut.current;
    const refused = loadError !== errorWhenCut.current && Boolean(loadError?.status) && !isUnreachable();
    if (!fresh && !refused) return;
    const timer = setTimeout(
      () => {
        setShown(false);
        setSendingSince(null);
        setAnnouncement(fresh ? 'دوباره وصل شدید. همه‌چیز فرستاده شد.' : 'دوباره وصل شدید.');
      },
      sendingSince === null ? 0 : Math.max(0, SENDING_MS - (Date.now() - sendingSince)),
    );
    return () => clearTimeout(timer);
  }, [cut, queued, stuck, loads, loadError, shown, sendingSince]);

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
                <p className="net-title">{title(last.current)}</p>
                {(count || age !== null || last.current === 'server') && (
                  <div className="net-more">
                    {count}
                    {age !== null && timeZone && <span>آخرین به‌روزرسانی: {updatedLabel(age, now, timeZone)}</span>}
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

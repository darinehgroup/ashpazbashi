// When something changes by itself, what the member is looking at and typing in must not move.
import { Component, type ReactNode } from 'react';

const ROWS = 'li.item, li.recent-item, li.home-item, li.member, li.event';

type Kept = {
  anchors: { element: Element; top: number }[];
  /** The data-focus place that had the focus, and those after it, to go on to if it leaves. */
  focus: string[];
};

/** mark changes whenever something changes that the member has not done: only then is anything moved. */
export class KeepPlace extends Component<{ mark: string; children: ReactNode }> {
  override getSnapshotBeforeUpdate(previous: { mark: string }): Kept | null {
    if (previous.mark === this.props.mark) return null;
    const active = document.activeElement as HTMLElement | null;
    const typing = active?.matches('input, textarea') ?? false;

    // At the very top, new things are meant to be seen.
    let elements: Element[] = [];
    if (window.scrollY > 0) {
      const covered = parseFloat(document.documentElement.style.getPropertyValue('--bar-height')) || 0;
      // A box that sticks under the header stays where it is by itself; then the rows count.
      const composer = active?.closest('.composer');
      const sticks = composer ? getComputedStyle(composer).position === 'sticky' : false;
      elements = typing && !sticks
        ? [active!]
        : [...document.querySelectorAll(ROWS)]
            .filter((row) => {
              const box = row.getBoundingClientRect();
              return box.bottom > covered && box.top < window.innerHeight;
            })
            .slice(0, 4);
    }

    let focus: string[] = [];
    const place = active?.dataset.focus;
    if (place) {
      const kind = place.slice(0, place.indexOf(':') + 1);
      const all = [...document.querySelectorAll<HTMLElement>('[data-focus]')]
        .map((element) => element.dataset.focus!)
        .filter((other) => other.startsWith(kind));
      focus = all.slice(all.indexOf(place));
      focus.push('shop-title', 'search');
    }
    return { anchors: elements.map((element) => ({ element, top: element.getBoundingClientRect().top })), focus };
  }

  override componentDidUpdate(_previous: unknown, _state: unknown, kept: Kept | null) {
    if (!kept) return;
    const anchor = kept.anchors.find(({ element }) => element.isConnected);
    if (anchor) {
      const moved = anchor.element.getBoundingClientRect().top - anchor.top;
      if (Math.abs(moved) >= 1) window.scrollBy({ top: moved, behavior: 'instant' });
    }
    // A row that only moved has lost its focus too, so look for the same place first.
    if (kept.focus.length && (document.activeElement === document.body || !document.activeElement)) {
      const places = [...document.querySelectorAll<HTMLElement>('[data-focus]')];
      for (const wanted of kept.focus) {
        const found = places.find((element) => element.dataset.focus === wanted);
        if (found) return found.focus({ preventScroll: true });
      }
    }
  }

  override render() {
    return this.props.children;
  }
}

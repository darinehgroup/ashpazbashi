// The frame every part of the "news" page shares: its sign and title, and the switch across from them.
import { type InputHTMLAttributes, type ReactNode, type Ref, useId } from 'react';

type Props = {
  /** The id of the heading, which also names the part. */
  id: string;
  icon: ReactNode;
  title: string;
  headingRef?: Ref<HTMLHeadingElement>;
  /** The title is part of the touch target of the switch. */
  toggle?: (InputHTMLAttributes<HTMLInputElement> & { ref?: Ref<HTMLInputElement>; checked: boolean }) | undefined;
  className?: string;
  children: ReactNode;
};

export function NewsPart({ id, icon, title, headingRef, toggle, className = '', children }: Props) {
  const switchId = useId();
  return (
    <section className={`news-part ${className}`} aria-labelledby={id}>
      <div className="news-head">
        <h2 id={id} ref={headingRef} tabIndex={-1}>
          {icon}
          {toggle ? <label htmlFor={switchId}>{title}</label> : <span>{title}</span>}
        </h2>
        {toggle && (
          <label className="news-toggle">
            <span aria-hidden="true">{toggle.checked ? 'روشن' : 'خاموش'}</span>
            <input
              {...toggle}
              id={switchId}
              className="news-switch"
              type="checkbox"
              role="switch"
              aria-label={title}
              // A checkbox answers to Space only; a switch to Enter as well.
              onKeyDown={(event) => {
                if (event.key !== 'Enter') return;
                event.preventDefault();
                if (!event.repeat) event.currentTarget.click();
              }}
            />
          </label>
        )}
      </div>
      <div className="news-controls">{children}</div>
    </section>
  );
}

// The frame of every part of the settings pages: its sign and title, and the switch across from them.
import { type InputHTMLAttributes, type ReactNode, type Ref, useId } from 'react';

type Props = {
  icon: ReactNode;
  title: string;
  /** The title is part of the touch target of the switch. */
  toggle?: InputHTMLAttributes<HTMLInputElement> & { ref?: Ref<HTMLInputElement>; checked: boolean };
  children: ReactNode;
};

export function SettingsPart({ icon, title, toggle, children }: Props) {
  const id = useId();
  const switchId = `${id}-switch`;
  return (
    <section className="settings-part" aria-labelledby={id}>
      <div className="settings-head">
        <h2 id={id}>
          {icon}
          {toggle ? <label htmlFor={switchId}>{title}</label> : <span>{title}</span>}
        </h2>
        {toggle && (
          <label className="switch">
            <input
              {...toggle}
              id={switchId}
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
            <span aria-hidden="true">{toggle.checked ? 'روشن' : 'خاموش'}</span>
          </label>
        )}
      </div>
      <div className="settings-body">{children}</div>
    </section>
  );
}

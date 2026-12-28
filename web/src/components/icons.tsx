import type { ReactNode, SVGProps } from 'react';

function Icon({ children, box = 24, ...props }: SVGProps<SVGSVGElement> & { box?: number; children: ReactNode }) {
  return (
    <svg
      className="icon"
      viewBox={`0 0 ${box} ${box}`}
      fill="none"
      stroke="currentColor"
      strokeWidth="1.9"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
      {...props}
    >
      {children}
    </svg>
  );
}

export function BrandMark() {
  return (
    <Icon box={36} className="brand-mark" strokeWidth="2.15">
      <path d="M4 15.5h28l-3.3 13.1a2.5 2.5 0 0 1-2.4 1.9H9.7a2.5 2.5 0 0 1-2.4-1.9L4 15.5Z" />
      <path d="M9 15.5 15.2 6M27 15.5 20.8 6" />
      <path d="M12 20.5 13 26M18 20.5V26M24 20.5 23 26" />
    </Icon>
  );
}

export function BasketIcon() {
  return (
    <Icon>
      <path d="M3 10h18l-2 9a1.6 1.6 0 0 1-1.6 1.3H6.6A1.6 1.6 0 0 1 5 19Z" />
      <path d="M8 10V8.5a4 4 0 0 1 8 0V10" />
    </Icon>
  );
}

export function HouseIcon() {
  return (
    <Icon>
      <path d="M3 11.5 12 4l9 7.5" />
      <path d="M5.5 10v10h13V10M10 20v-5.5h4V20" />
    </Icon>
  );
}

export function MoreIcon() {
  return (
    <Icon strokeWidth="3.2">
      <path d="M5 12h.01M12 12h.01M19 12h.01" />
    </Icon>
  );
}

export function LogoutIcon() {
  return (
    <Icon>
      <path d="M13 4h5a1.5 1.5 0 0 1 1.5 1.5v13A1.5 1.5 0 0 1 18 20h-5" />
      <path d="M15 12H4m4-4-4 4 4 4" />
    </Icon>
  );
}

export function WarningIcon() {
  return (
    <Icon>
      <path d="M12 4 2.8 19.5h18.4Z" />
      <path d="M12 10v4M12 17h.01" />
    </Icon>
  );
}

export function ForwardIcon() {
  return (
    <Icon>
      <path d="M20 12H4" />
      <path d="m10 6-6 6 6 6" />
    </Icon>
  );
}

export function CheckIcon() {
  return (
    <Icon strokeWidth="2.2">
      <path d="m4.5 12.5 5 5L20 6.5" />
    </Icon>
  );
}

export function ChevronDownIcon() {
  return (
    <Icon>
      <path d="m6 9 6 6 6-6" />
    </Icon>
  );
}

export function ChevronForwardIcon() {
  return (
    <Icon>
      <path d="m15 6-6 6 6 6" />
    </Icon>
  );
}

/** Points to the right, which is back in a right-to-left page. */
export function BackIcon() {
  return (
    <Icon>
      <path d="M4 12h16" />
      <path d="m14 6 6 6-6 6" />
    </Icon>
  );
}

export function PlusIcon() {
  return (
    <Icon>
      <path d="M12 5v14M5 12h14" />
    </Icon>
  );
}

export function SearchIcon() {
  return (
    <Icon>
      <circle cx="11" cy="11" r="6.5" />
      <path d="m16 16 4.5 4.5" />
    </Icon>
  );
}

export function HistoryIcon() {
  return (
    <Icon>
      <path d="M4.5 9A8 8 0 1 1 4 12.5" />
      <path d="M4 4.5V9h4.5M12 8v4.5l3 2" />
    </Icon>
  );
}

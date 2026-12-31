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

export function BellIcon() {
  return (
    <Icon>
      <path d="M6 16.5V11a6 6 0 0 1 12 0v5.500l1.5 2h-15Z" />
      <path d="M10 21h4" />
    </Icon>
  );
}

export function MailIcon() {
  return (
    <Icon>
      <rect x="2.5" y="4.5" width="19" height="15" rx="2.5" />
      <path d="m4 6.5 7 5.6a1.6 1.6 0 0 0 2 0l7-5.6M3.5 18l5.2-5M20.5 18l-5.2-5" />
    </Icon>
  );
}

export function MoonIcon() {
  return (
    <Icon>
      <path d="M20.5 14.7A9 9 0 0 1 9.3 3.5a9 9 0 1 0 11.2 11.2Z" />
    </Icon>
  );
}

export function TrashIcon() {
  return (
    <Icon>
      <path d="M4 7h16M9.5 7V4.5h5V7M6 7l1 12.5a1.5 1.5 0 0 0 1.5 1.4h7a1.5 1.5 0 0 0 1.5-1.4L18 7M10 11v6M14 11v6" />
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

export function PeopleIcon() {
  return (
    <Icon>
      <circle cx="9" cy="8" r="3.2" />
      <path d="M3 19.5c0-3.6 2.7-5.8 6-5.8s6 2.2 6 5.8" />
      <path d="M15.5 5.2a3 3 0 0 1 0 5.6M17.5 14.2c2.2.8 3.5 2.7 3.5 5.3" />
    </Icon>
  );
}

export function DevicesIcon() {
  return (
    <Icon>
      <path d="M14 8V5.5A1.5 1.5 0 0 0 12.500 4h-8A1.5 1.5 0 0 0 3 5.5v13A1.5 1.5 0 0 0 4.5 20H9" />
      <rect x="12" y="10" width="9" height="10" rx="1.5" />
      <path d="M6 17h2M15.500 17.500h2" />
    </Icon>
  );
}

export function LogoutAllIcon() {
  return (
    <Icon>
      <path d="M9 7V4.5A1.5 1.5 0 0 0 7.500 3h-3A1.5 1.5 0 0 0 3 4.5v11A1.5 1.5 0 0 0 4.500 17H6" />
      <path d="M17 9V7.500A1.5 1.5 0 0 0 15.500 6h-5A1.5 1.5 0 0 0 9 7.500v12a1.5 1.5 0 0 0 1.500 1.500h5a1.500 1.500 0 0 0 1.500-1.500V18" />
      <path d="M13 13.500h8m-3-3 3 3-3 3" />
    </Icon>
  );
}

export function CopyIcon() {
  return (
    <Icon>
      <rect x="9" y="9" width="11" height="12" rx="1.5" />
      <path d="M15 5.5A1.5 1.5 0 0 0 13.500 4h-8A1.5 1.5 0 0 0 4 5.500v9A1.5 1.5 0 0 0 5.500 16" />
    </Icon>
  );
}

export function ShareIcon() {
  return (
    <Icon>
      <path d="M8 10H6.500A1.5 1.5 0 0 0 5 11.500v8A1.5 1.5 0 0 0 6.500 21h11a1.5 1.5 0 0 0 1.500-1.500v-8a1.5 1.5 0 0 0-1.500-1.500H16" />
      <path d="M12 15V3m-4 4 4-4 4 4" />
    </Icon>
  );
}

export function ClockIcon() {
  return (
    <Icon>
      <circle cx="12" cy="12" r="8.5" />
      <path d="M12 7.500V12l3 2" />
    </Icon>
  );
}

/** Antenna bars with a stroke through them: no connection. */
export function NoSignalIcon() {
  return (
    <Icon>
      <path d="M5 19v-3M10 19v-6.5M15 19v-3M20 19V5M3.5 4.5l17 17" />
    </Icon>
  );
}

/** Not sent yet. An hourglass: a round clock would look like the circles of an item's state. */
export function HourglassIcon() {
  return (
    <Icon box={18}>
      <path d="M4 2.5h10M4 15.5h10M5.2 2.5c0 3.5 2.3 4.6 3.8 6.5 1.5-1.9 3.8-3 3.8-6.5M5.2 15.5c0-3.5 2.3-4.6 3.8-6.5 1.5 1.9 3.8 3 3.8 6.5" />
    </Icon>
  );
}

export function InstallIcon() {
  return (
    <Icon>
      <rect x="6" y="2.5" width="12" height="19" rx="2.5" />
      <path d="M12 7v8m-3-3 3 3 3-3M10.5 18.5h3" />
    </Icon>
  );
}

export function TickIcon() {
  return (
    <Icon>
      <circle cx="12" cy="12" r="9" />
      <path d="m8 12.5 2.8 2.8L16.5 9.5" />
    </Icon>
  );
}

// The buttons of the phone that the install guide names.

export function ChromeIcon() {
  return (
    <Icon>
      <circle cx="12" cy="12" r="9" />
      <circle cx="12" cy="12" r="3.5" />
      <path d="M12 8.5h8.3M9 13.8 4.8 6.6M15 13.8 10.8 21" />
    </Icon>
  );
}

export function SafariIcon() {
  return (
    <Icon>
      <circle cx="12" cy="12" r="9" />
      <path d="m16 8-2.5 5.5L8 16l2.5-5.5Z" />
    </Icon>
  );
}

export function MenuDotsIcon() {
  return (
    <Icon strokeWidth="3.2">
      <path d="M12 5h.01M12 12h.01M12 19h.01" />
    </Icon>
  );
}

export function AddToScreenIcon() {
  return (
    <Icon>
      <rect x="4" y="4" width="16" height="16" rx="3" />
      <path d="M12 8.5v7M8.5 12h7" />
    </Icon>
  );
}

export function PotIcon() {
  return (
    <Icon>
      <path d="M5 10h14v7.5a2.5 2.5 0 0 1-2.5 2.5h-9A2.5 2.5 0 0 1 5 17.5Z" />
      <path d="M2.5 12.5H5M19 12.5h2.5M9 6.5c-1-1 1-2 0-3M14 6.5c-1-1 1-2 0-3" />
    </Icon>
  );
}

export function CameraIcon() {
  return (
    <Icon>
      <path d="M4.5 7.5h3L9 5h6l1.5 2.5h3A1.5 1.5 0 0 1 21 9v9a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 18V9a1.5 1.5 0 0 1 1.5-1.5Z" />
      <circle cx="12" cy="13" r="3.5" />
    </Icon>
  );
}

export function KeyIcon() {
  return (
    <Icon>
      <circle cx="8" cy="16" r="4.5" />
      <path d="m11.3 12.7 8.2-8.2M15.5 8.5l3 3M18 6l2 2" />
    </Icon>
  );
}

/** For what the AI does. */
export function SparkIcon() {
  return (
    <Icon>
      <path d="M11 4c.8 4.5 2.5 6.2 7 7-4.5.8-6.2 2.5-7 7-.8-4.5-2.5-6.2-7-7 4.5-.8 6.2-2.5 7-7Z" />
      <path d="M18.5 16.5v4M16.5 18.5h4" />
    </Icon>
  );
}

export function FridgeIcon() {
  return (
    <Icon>
      <rect x="6" y="3" width="12" height="17.5" rx="1.5" />
      <path d="M6 9.5h12M9 5.5v1.5M9 12v3" />
    </Icon>
  );
}

export function FreezerIcon() {
  return (
    <Icon>
      <path d="M12 3v18M4.2 7.5l15.6 9M19.8 7.5l-15.6 9" />
      <path d="m9.5 4.5 2.5 2 2.5-2M9.5 19.5l2.5-2 2.5 2" />
    </Icon>
  );
}

/** A closed box, for the cabinet, the storeroom and the counter. */
export function ShelfIcon() {
  return (
    <Icon>
      <rect x="4" y="4" width="16" height="16" rx="1.5" />
      <path d="M12 4v16M9.5 11v2M14.5 11v2" />
    </Icon>
  );
}

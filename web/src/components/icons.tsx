import type { ReactNode, SVGProps } from 'react';

function Icon({ children, box = 24, ...props }: SVGProps<SVGSVGElement> & { box?: number; children: ReactNode }) {
  return (
    <svg
      className="icon"
      viewBox={`0 0 ${box} ${box}`}
      fill="none"
      stroke="currentColor"
      strokeWidth="2.2"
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
      <path d="M6 16.5V11a6 6 0 0 1 12 0v5.5l1.5 2h-15Z" />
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

export function ForwardIcon() {
  return (
    <Icon>
      <path d="M20 12H4" />
      <path d="m10 6-6 6 6 6" />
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

/** Points to the right, which is back in a right-to-left page. */
export function ChevronBackIcon() {
  return (
    <Icon strokeWidth="2.4">
      <path d="m9 6 6 6-6 6" />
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

export function HistoryIcon() {
  return (
    <Icon>
      <path d="M4.5 9A8 8 0 1 1 4 12.5" />
      <path d="M4 4.5V9h4.5M12 8v4.5l3 2" />
    </Icon>
  );
}

export function DevicesIcon() {
  return (
    <Icon>
      <path d="M14 8V5.5A1.5 1.5 0 0 0 12.5 4h-8A1.5 1.5 0 0 0 3 5.5v13A1.5 1.5 0 0 0 4.5 20H9" />
      <rect x="12" y="10" width="9" height="10" rx="1.5" />
      <path d="M6 17h2M15.5 17.5h2" />
    </Icon>
  );
}

export function LogoutAllIcon() {
  return (
    <Icon>
      <path d="M9 7V4.5A1.5 1.5 0 0 0 7.5 3h-3A1.5 1.5 0 0 0 3 4.5v11A1.5 1.5 0 0 0 4.5 17H6" />
      <path d="M17 9V7.5A1.5 1.5 0 0 0 15.5 6h-5A1.5 1.5 0 0 0 9 7.5v12a1.5 1.5 0 0 0 1.5 1.5h5a1.5 1.5 0 0 0 1.5-1.5V18" />
      <path d="M13 13.5h8m-3-3 3 3-3 3" />
    </Icon>
  );
}

export function ShareIcon() {
  return (
    <Icon>
      <path d="M8 10H6.5A1.5 1.5 0 0 0 5 11.5v8A1.5 1.5 0 0 0 6.5 21h11a1.5 1.5 0 0 0 1.5-1.5v-8a1.5 1.5 0 0 0-1.5-1.5H16" />
      <path d="M12 15V3m-4 4 4-4 4 4" />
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

export function KeyIcon() {
  return (
    <Icon>
      <circle cx="8" cy="16" r="4.5" />
      <path d="m11.3 12.7 8.2-8.2M15.5 8.5l3 3M18 6l2 2" />
    </Icon>
  );
}

export function TodayIcon() {
  return (
    <Icon>
      <circle cx="12" cy="12" r="4.5" />
      <path d="M12 2.5v2.2M12 19.3v2.2M4.7 4.7l1.6 1.6M17.7 17.7l1.6 1.6M2.5 12h2.2M19.3 12h2.2M4.7 19.3l1.6-1.6M17.7 6.3l1.6-1.6" />
    </Icon>
  );
}

export function PotIcon() {
  return (
    <Icon>
      <path d="M4 10h16v6a5 5 0 0 1-5 5H9a5 5 0 0 1-5-5v-6Z" />
      <path d="M2 10h20M9 6c0-1.5 1-2.5 1-3.5M14.5 6c0-1.5 1-2.5 1-3.5" />
    </Icon>
  );
}

/** The shopping list: a sheet, not a cart. */
export function BasketIcon() {
  return (
    <Icon>
      <rect x="5" y="4" width="14" height="17" rx="3" />
      <path d="M9 4.5h6M9 10h6M9 14h4" />
    </Icon>
  );
}

export function FridgeIcon() {
  return (
    <Icon>
      <rect x="5" y="3" width="14" height="18" rx="3" />
      <path d="M5 10h14M9 6.5v1.5M9 13v3" />
    </Icon>
  );
}

export function FreezerIcon() {
  return (
    <Icon>
      <path d="M12 3v18M4.5 7.5l15 9M19.5 7.5l-15 9" />
    </Icon>
  );
}

/** The cabinet. */
export function ShelfIcon() {
  return (
    <Icon>
      <rect x="3.5" y="4" width="17" height="16" rx="2.5" />
      <path d="M12 4v16M9 11v2M15 11v2" />
    </Icon>
  );
}

export function StoreroomIcon() {
  return (
    <Icon>
      <path d="M3.5 9 12 4l8.5 5v11h-17Z" />
      <path d="M7.5 20v-7h9v7M7.5 16.5h9" />
    </Icon>
  );
}

export function CounterIcon() {
  return (
    <Icon>
      <path d="M3 11h18M5 11v9M19 11v9" />
      <path d="M8 11a4 4 0 0 1 8 0M12 7V5" />
    </Icon>
  );
}

export function SearchIcon() {
  return (
    <Icon>
      <circle cx="11" cy="11" r="7" />
      <path d="m20 20-3.8-3.8" />
    </Icon>
  );
}

export function PlusIcon() {
  return (
    <Icon strokeWidth="2.4">
      <path d="M12 5v14M5 12h14" />
    </Icon>
  );
}

export function MinusIcon() {
  return (
    <Icon strokeWidth="2.4">
      <path d="M5 12h14" />
    </Icon>
  );
}

export function CheckIcon() {
  return (
    <Icon strokeWidth="2.6">
      <path d="m5 13 4.5 4.5L19 7.5" />
    </Icon>
  );
}

export function TickIcon() {
  return (
    <Icon>
      <circle cx="12" cy="12" r="9" />
      <path d="m8.5 12.2 2.4 2.4 4.8-4.8" />
    </Icon>
  );
}

export function WarningIcon() {
  return (
    <Icon>
      <path d="M12 3.5 21 19a1.2 1.2 0 0 1-1 1.8H4A1.2 1.2 0 0 1 3 19l9-15.5Z" />
      <path d="M12 9.5V14M12 17h.01" />
    </Icon>
  );
}

export function ClockIcon() {
  return (
    <Icon>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 7v5l3.2 2" />
    </Icon>
  );
}

export function TimerIcon() {
  return (
    <Icon>
      <path d="M9.5 3h5M12 13l3-3" />
      <circle cx="12" cy="13.5" r="7.5" />
    </Icon>
  );
}

export function FlameIcon() {
  return (
    <Icon>
      <path d="M12.5 3c.5 4-3 5.5-3 9a3.5 3.5 0 0 0 7 0c0-3-2-5.5-4-9Z" />
      <path d="M9 7.5C6.8 9.6 6 12 6 14a6 6 0 0 0 12 0" />
    </Icon>
  );
}

export function CalendarIcon() {
  return (
    <Icon>
      <rect x="3.5" y="5" width="17" height="15.5" rx="3" />
      <path d="M8 3v4M16 3v4M3.5 10h17" />
    </Icon>
  );
}

export function CameraIcon() {
  return (
    <Icon>
      <path d="M4 8.5A2.5 2.5 0 0 1 6.5 6H8l1.6-2h4.8L16 6h1.5A2.5 2.5 0 0 1 20 8.5v9a2.5 2.5 0 0 1-2.5 2.5h-11A2.5 2.5 0 0 1 4 17.5v-9Z" />
      <circle cx="12" cy="13" r="3.5" />
    </Icon>
  );
}

export function EditIcon() {
  return (
    <Icon>
      <path d="m16.5 4.5 3 3L9 18H6v-3L16.5 4.5Z" />
      <path d="M4 20h16" />
    </Icon>
  );
}

export function TrashIcon() {
  return (
    <Icon>
      <path d="M4 7h16M9 7V4.5h6V7M6.5 7l1 13h9l1-13M10 11v5M14 11v5" />
    </Icon>
  );
}

export function CloseIcon() {
  return (
    <Icon strokeWidth="2.4">
      <path d="m6 6 12 12M18 6 6 18" />
    </Icon>
  );
}

export function PlayIcon() {
  return (
    <Icon fill="currentColor" strokeWidth="1.5">
      <path d="M8 5.5v13l11-6.5-11-6.5Z" />
    </Icon>
  );
}

export function PauseIcon() {
  return (
    <Icon fill="currentColor" stroke="none">
      <rect x="6" y="5" width="4.5" height="14" rx="1.5" />
      <rect x="13.5" y="5" width="4.5" height="14" rx="1.5" />
    </Icon>
  );
}

export function RefreshIcon() {
  return (
    <Icon>
      <path d="M20 12a8 8 0 1 1-2.5-5.8" />
      <path d="M20.5 3.5V8H16" />
    </Icon>
  );
}

/** Waves with a stroke through them: no connection. */
export function NoSignalIcon() {
  return (
    <Icon>
      <path d="m2 2 20 20M8.5 16.5a5 5 0 0 1 7 0M5 13a10 10 0 0 1 5.2-2.6M16.2 11A10 10 0 0 1 19 13M12 20h.01" />
    </Icon>
  );
}

export function PeopleIcon() {
  return (
    <Icon>
      <circle cx="9" cy="8.5" r="3.5" />
      <path d="M3 19.5c0-3.2 2.7-5.5 6-5.5s6 2.3 6 5.5" />
      <circle cx="17" cy="9.5" r="2.5" />
      <path d="M16.5 14.5c2.4.4 4.5 2 4.5 5" />
    </Icon>
  );
}

export function CopyIcon() {
  return (
    <Icon>
      <rect x="8" y="8" width="12" height="12" rx="2.5" />
      <path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2" />
    </Icon>
  );
}

/** For what the AI does. */
export function SparkIcon() {
  return (
    <Icon>
      <path d="m12 3 2.2 6.8L21 12l-6.8 2.2L12 21l-2.2-6.8L3 12l6.8-2.2L12 3Z" />
    </Icon>
  );
}

export function HomeIcon() {
  return (
    <Icon>
      <path d="M4 11 12 4l8 7" />
      <path d="M6 10v9a1 1 0 0 0 1 1h10a1 1 0 0 0 1-1v-9" />
      <path d="M10 20v-5h4v5" />
    </Icon>
  );
}

export function SunIcon() {
  return (
    <Icon>
      <circle cx="12" cy="12" r="4" />
      <path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" />
    </Icon>
  );
}

export function MoonIcon() {
  return (
    <Icon>
      <path d="M20 14.5A8 8 0 1 1 9.5 4 6.5 6.5 0 0 0 20 14.5Z" />
    </Icon>
  );
}

/** As the device has it. */
export function DeviceIcon() {
  return (
    <Icon>
      <rect x="3" y="4" width="18" height="12.5" rx="2.5" />
      <path d="M9 20.5h6M12 16.5v4" />
    </Icon>
  );
}

export function FilterIcon() {
  return (
    <Icon>
      <path d="M4 7h9M17 7h3M4 17h3M11 17h9" />
      <circle cx="15" cy="7" r="2" />
      <circle cx="9" cy="17" r="2" />
    </Icon>
  );
}

export function CrossIcon() {
  return (
    <Icon>
      <circle cx="12" cy="12" r="9" />
      <path d="m9 9 6 6M15 9l-6 6" />
    </Icon>
  );
}

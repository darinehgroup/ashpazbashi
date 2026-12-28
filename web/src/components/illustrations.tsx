import type { ReactNode } from 'react';

// Decorative line drawings; screen readers skip them.
function Drawing({ viewBox, className, children }: { viewBox: string; className: string; children: ReactNode }) {
  return (
    <svg className={className} viewBox={viewBox} fill="none" aria-hidden="true" focusable="false">
      <g strokeLinecap="round" strokeLinejoin="round">{children}</g>
    </svg>
  );
}

/** A cloth shopping basket with bread and greens. */
export function GroceryBag() {
  return (
    <Drawing viewBox="0 0 194 140" className="illustration">
      <path d="M15 127.5h13m7 0h126m6 0h10" stroke="var(--rule)" strokeWidth="1.8" />

      {/* bread */}
      <g transform="rotate(-19 64 60)">
        <path d="M50 91V29C50 16 55 8 64 8s15 8 15 21v62Z" fill="var(--bread-fill)" stroke="var(--bread-line)" strokeWidth="2.1" />
        <path d="M55 28c5-6 11-8 17-8M55 43c5-6 11-8 18-8M55 58c5-6 11-8 18-8" stroke="var(--bread-cut)" strokeWidth="5.5" />
        <path d="M55 27c5-5 11-7 16-7M55 42c5-5 11-7 17-7M55 57c5-5 11-7 17-7" stroke="var(--bread-line)" strokeWidth="1.5" />
      </g>

      {/* milk bottle */}
      <path d="M86 30h18v11c0 4 8 7 8 15v31H78V56c0-8 8-11 8-15Z" fill="var(--bottle-fill)" stroke="var(--pen)" strokeWidth="2" />
      <path d="M86 28h18M87 38h16" stroke="var(--pen)" strokeWidth="1.8" />
      <rect x="84" y="21" width="22" height="10" rx="2.5" fill="var(--bottle-cap)" stroke="var(--pen)" strokeWidth="2" />
      <path d="M89 24v4m5-4v4m5-4v4" stroke="var(--pen)" strokeWidth="1.25" />
      <path d="M84 56c0-4 3-6 5-8" stroke="var(--bread-line)" strokeWidth="1.4" />

      {/* greens */}
      <path d="M125 78c-5-13-6-23-4-35M126 72c2-20 9-35 21-49" stroke="var(--leaf-line)" strokeWidth="2.2" />
      <path d="M134 70c7-18 17-27 30-33" stroke="var(--leaf-line)" strokeWidth="2.1" />
      <g fill="var(--leaf-fill)" stroke="var(--leaf-line)" strokeWidth="1.9">
        <path d="M123 60c-11-1-19-9-18-21 11 1 20 9 18 21Z" />
        <path d="M136 40c-4-11 2-22 16-27 3 12-4 23-16 27Z" />
        <path d="M126 53c-8-9-8-21 1-30 8 8 9 20-1 30Z" />
        <path d="M143 54c1-12 11-20 26-19-2 13-11 21-26 19Z" />
      </g>
      <path d="M121 57c-4-7-8-10-11-13M138 36c3-6 6-11 10-16M126 49V30M146 52c6-5 11-8 17-12" stroke="var(--leaf-line)" strokeWidth="1.4" />

      {/* basket */}
      <path d="M62 74V57a29 29 0 0 1 58 0v17" stroke="var(--pen)" strokeWidth="2.1" />
      <path d="m36 67 11-7h108l-8 10-7 49H48Z" fill="var(--bag-fold)" stroke="var(--pen)" strokeWidth="2.1" />
      <path d="M36 68h111l-6 49a8 8 0 0 1-8 7H52a8 8 0 0 1-8-7Z" fill="var(--bag-fill)" stroke="var(--pen)" strokeWidth="2.2" />
      <path d="M36 68h111l-1 9H37Z" fill="var(--sheet)" stroke="var(--pen)" strokeWidth="2" />
      <path d="M47 72.5h6m6 0h6m6 0h6m6 0h6m6 0h6m6 0h6m6 0h6m6 0h6" stroke="var(--pen)" strokeWidth="1.1" />
      <path d="M61 83c0 17 11 27 30 27s31-10 31-27" stroke="var(--pen)" strokeWidth="2.4" />
      <path d="M57 81h8v7h-8zM118 81h8v7h-8z" fill="var(--sheet)" stroke="var(--pen)" strokeWidth="1.6" />
      <path d="m48 87 3 25m84-25-3 25" stroke="var(--pen)" strokeWidth="1.2" strokeDasharray="3 4" />
      <path d="m45 113 12 10m83-10-11 10" stroke="var(--pen)" strokeWidth="1.5" />
    </Drawing>
  );
}

/** The house of the invitation: its door half open, a flower pot and a mat beside it. */
export function InviteHouse() {
  return (
    <svg
      className="welcome-house"
      viewBox="0 0 168 132"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      <path d="M9 113.5h14m5 0h111m5 0h15"/>
      <path d="M32 119h24m57 0h20"
            strokeWidth="1.4"/>
      <path
        d="M105 35V15h13v31"
        fill="var(--art-wall)"
      />
      <path
        d="M102 15v-4h19v4Z"
        fill="var(--art-wall)"
      />
      <path
        d="M29 54 78 18l49 36v59H29Z"
        fill="var(--art-wall)"
      />
      <path
        d="M20 55 75.5 13.5a4 4 0 0 1 5 0L136 55"
        strokeWidth="2.7"
      />
      <path d="m23 60 55-41 55 41"/>
      <path d="M126.5 55v57.5M29 55v58"/>
      <circle
        cx="78"
        cy="38"
        r="8.5"
        fill="var(--art-window)"
      />
      <path d="M78 30v16M70 38h16"
            strokeWidth="1.5"/>
      <rect
        x="40"
        y="63"
        width="28"
        height="27"
        rx="1.5"
        fill="var(--art-window)"
      />
      <path d="M54 63v27M40 76.5h28"/>
      <path d="M37 93h34"/>
      <path
        d="M43 64v8c4 0 8-3 9-8M65 64v8c-4 0-8-3-9-8"
        strokeWidth="1.25"
      />
      <path
        d="M84 113V62a2 2 0 0 1 2-2h27a2 2 0 0 1 2 2v51Z"
        fill="var(--art-inside)"
      />
      <path d="M80 113h39M82 56h35"/>
      <path
        d="m85 61 19 7v43l-19 2Z"
        fill="var(--art-door)"
      />
      <path
        d="m89 67 11 4v15l-11-1Zm0 23 11 .5v15l-11 1Z"
        strokeWidth="1.35"
      />
      <circle
        cx="101"
        cy="88.5"
        r="1.55"
        fill="currentColor"
        stroke="none"
      />
      <path
        d="M87 113h24l7 8H80Z"
        fill="var(--art-mat)"
        strokeWidth="1.7"
      />
      <path
        d="M89 116h21m-23 2.5h25"
        strokeWidth="1.1"
      />
      <path
        d="M124 100h19l-2.5 11a3 3 0 0 1-3 2.5h-8a3 3 0 0 1-3-2.5Z"
        fill="var(--art-pot)"
      />
      <path
        d="M122.5 96.5h22a1 1 0 0 1 1 1v2a1 1 0 0 1-1 1h-22a1 1 0 0 1-1-1v-2a1 1 0 0 1 1-1Z"
        fill="var(--art-pot)"
      />
      <path
        d="M133 96.5c0-8 1-15 6-23M133 92c-2-6-5-9-10-12M135 87c4-3 7-4 11-4"
        strokeWidth="1.7"
      />
      <path
        d="M133 85c-8-1-12-5-12-11 7 .5 12 4.5 12 11Z"
        fill="var(--art-leaf)"
        strokeWidth="1.6"
      />
      <path
        d="M136 79c-1-7 2-12 8-14 2 7-1 12-8 14Z"
        fill="var(--art-leaf)"
        strokeWidth="1.6"
      />
      <path
        d="M136 90c3-7 8-9 15-7-2 6-8 9-15 7Z"
        fill="var(--art-leaf)"
        strokeWidth="1.6"
      />
      <path
        d="M33 102h10m-5 4h10m22-10h7m-4 5h6"
        strokeWidth="1.35"
      />
      <path
        d="M24 24c3-3 6-3 9 0 3-3 6-3 9 0M36 15c2-2 4-2 6 0 2-2 4-2 6 0"
        strokeWidth="1.6"
      />
    </svg>
  );
}

export function EmptyBasket() {
  return (
    <Drawing viewBox="0 0 136 112" className="empty-art">
      <path d="M38 46V36a30 30 0 0 1 60 0v10" stroke="var(--pen)" strokeWidth="2.2" />
      <path d="M14 46h108l-11 52a8 8 0 0 1-8 6H33a8 8 0 0 1-8-6Z" fill="var(--sheet)" stroke="var(--pen)" strokeWidth="2.4" />
      <path d="M12 46h112v10H12z" fill="var(--bag-fill)" stroke="var(--pen)" strokeWidth="2.2" />
      <path d="m42 66 4 27m22-27v27m26-27-4 27" stroke="var(--pen)" strokeWidth="1.8" />
      <path d="M8 109.5h9m7 0h88m7 0h9" stroke="var(--rule)" strokeWidth="1.8" />
    </Drawing>
  );
}

export function EmptyShelf() {
  return (
    <Drawing viewBox="0 0 136 112" className="empty-art">
      <path d="M22 10h8v96h-8zM106 10h8v96h-8z" fill="var(--bread-fill)" stroke="var(--bread-line)" strokeWidth="2" />
      <path d="M14 46h108v9H14zM14 86h108v9H14z" fill="var(--bread-fill)" stroke="var(--bread-line)" strokeWidth="2.2" />
      <path d="m30 55 10 10m66-10L96 65M30 95l8 8m68-8-8 8" stroke="var(--bread-line)" strokeWidth="1.8" />
      <path d="M8 109.5h6m24 0h60m24 0h6" stroke="var(--rule)" strokeWidth="1.8" />
    </Drawing>
  );
}

/** A sheet of notes with a clock in its corner. */
export function EmptyNote() {
  return (
    <Drawing viewBox="0 0 136 112" className="empty-art">
      <path d="M30 12h62a5 5 0 0 1 5 5v82a5 5 0 0 1-5 5H30a5 5 0 0 1-5-5V17a5 5 0 0 1 5-5Z" fill="var(--sheet)" stroke="var(--pen)" strokeWidth="2.4" />
      <path d="M38 32h46M38 46h46M38 60h30M38 74h24" stroke="var(--rule)" strokeWidth="2.4" />
      <circle cx="96" cy="82" r="20" fill="var(--bag-fill)" stroke="var(--pen)" strokeWidth="2.4" />
      <path d="M96 71v11l8 5" stroke="var(--pen)" strokeWidth="2.2" />
    </Drawing>
  );
}

/** A small envelope, for the empty list of invites. */
export function Envelope() {
  return (
    <Drawing viewBox="0 0 48 36" className="envelope">
      <path d="M5 5h38a2 2 0 0 1 2 2v22a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2Z" stroke="var(--pen)" strokeWidth="2" />
      <path d="m4 7 20 15L44 7M4 30l14-13m26 13L30 17" stroke="var(--pen)" strokeWidth="1.8" />
    </Drawing>
  );
}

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

/** A small house with its door half open. */
export function OpenDoorHouse() {
  return (
    <Drawing viewBox="0 0 194 140" className="illustration">
      <path d="M15 124.5h13m7 0h126m6 0h10" stroke="var(--rule)" strokeWidth="1.8" />
      <path d="M50 62v62h94V62L97 26Z" fill="var(--bag-fill)" stroke="var(--pen)" strokeWidth="2.2" />
      <path d="M124 40V26h12v24" fill="var(--bottle-cap)" stroke="var(--pen)" strokeWidth="2" />
      <path d="M38 68 97 22l59 46" stroke="var(--pen)" strokeWidth="2.6" />
      <path d="M82 124V76h30v48Z" fill="var(--bread-fill)" stroke="var(--pen)" strokeWidth="2" />
      <path d="m82 76 19 7v49l-19-8Z" fill="var(--sheet)" stroke="var(--pen)" strokeWidth="2" />
      <path d="M95 106v3" stroke="var(--pen)" strokeWidth="2.4" />
      <path d="M59 77h13v13H59zM122 77h13v13h-13z" fill="var(--sheet)" stroke="var(--pen)" strokeWidth="1.8" />
      <path d="M160 124c0-14 1-22 6-30" stroke="var(--leaf-line)" strokeWidth="2" />
      <path d="M164 104c-9-1-14-8-13-17 9 1 15 8 13 17Zm1-6c0-10 7-16 17-16-1 10-8 16-17 16Z" fill="var(--leaf-fill)" stroke="var(--leaf-line)" strokeWidth="1.8" />
    </Drawing>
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

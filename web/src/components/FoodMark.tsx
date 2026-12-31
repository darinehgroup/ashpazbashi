import type { ReactNode } from 'react';
import { type FoodKind, foodKind } from '../../../core/foods.ts';

/** One small drawing for each kind of food. */
const MARKS: Record<FoodKind, ReactNode> = {
  produce: (
    <>
      <path d="M8 13.5c0-2 3-3.5 6-2.5s4.5 3 3.5 5-9.5 10-11.5 9-0-9 2-11.5Z" transform="translate(4.5 1)" fill="#f28a2e" stroke="#c76a00" />
      <path d="M19 12c0-4 2-6 5-7M20 12c2-2 5-2.5 7-1M18 11c-1-3 0-5 1-7" stroke="#1b7a43" />
      <path d="m15 17 2.5 1.5M13 21l2 1.2" stroke="#c76a00" />
    </>
  ),
  meat: (
    <>
      <path d="M7 14c0-5 5-8 10-7s8 5 7 9-6 6-10 5l-3 3-3-3c-1-2-1-4-1-7Z" fill="#e2574c" stroke="#9e1628" />
      <path d="m10 22-3 3M6 23.5a2 2 0 1 0 2 2.5" stroke="#9e1628" />
      <path d="M13 12c2-1.5 5-1 6 1" stroke="#fde8eb" />
    </>
  ),
  dairy: (
    <>
      <path d="M12 5h8v4l3 4v13a1.5 1.5 0 0 1-1.5 1.5h-11A1.5 1.5 0 0 1 9 26V13l3-4Z" fill="#fff" stroke="#0e7c73" />
      <path d="M9 16h14v7H9Z" fill="#7fd0c8" stroke="#0e7c73" />
      <path d="M12 8.5h8" stroke="#0e7c73" />
    </>
  ),
  bread: (
    <>
      <path d="M5 16c0-5 5-8 11-8s11 3 11 8-5 8-11 8-11-3-11-8Z" fill="#f0b45c" stroke="#a4601a" />
      <path d="m11 12 2 7M16 11.5l1.5 8M21 12.5l1 6" stroke="#a4601a" />
    </>
  ),
  dry: (
    <>
      <path d="M9 11c-3 4-4 9-2 14 1 2 17 2 18 0 2-5 1-10-2-14Z" fill="#ffd766" stroke="#a4601a" />
      <path d="M9 11c-1-3 1-5 3-5 1-1.5 7-1.5 8 0 2 0 4 2 3 5-4 1.5-10 1.5-14 0Z" fill="#fff0c2" stroke="#a4601a" />
      <path d="M13 18h.01M17 16h.01M19 20h.01M15 22h.01" stroke="#a4601a" strokeWidth="2.6" />
    </>
  ),
  jar: (
    <>
      <path d="M9 12c0-1.5 1.5-2 1.5-3h11c0 1 1.5 1.5 1.5 3v13a2 2 0 0 1-2 2H11a2 2 0 0 1-2-2Z" fill="#f4e8f8" stroke="#7a218a" />
      <path d="M10 5h12v4H10Z" fill="#b45ac7" stroke="#7a218a" />
      <path d="M9 15h14v7H9Z" fill="#fff" stroke="#7a218a" />
    </>
  ),
  spice: (
    <>
      <path d="M10 13h12l1.5 12a2 2 0 0 1-2 2h-11a2 2 0 0 1-2-2Z" fill="#fde8eb" stroke="#9e1628" />
      <path d="M10 13c0-5 2-8 6-8s6 3 6 8Z" fill="#d7263d" stroke="#9e1628" />
      <path d="M14 9h.01M18 9h.01M16 7.5h.01" stroke="#fff" strokeWidth="2.2" />
      <path d="M9.5 20h13" stroke="#9e1628" />
    </>
  ),
  other: (
    <>
      <path d="M6 12h20l-2 13a2 2 0 0 1-2 1.8H10A2 2 0 0 1 8 25Z" fill="#e2d9e8" stroke="#5a4464" />
      <path d="M11 12c0-4 2-6.5 5-6.5s5 2.5 5 6.5" stroke="#5a4464" />
    </>
  ),
};

export function KindMark({ kind }: { kind: FoodKind }) {
  return (
    <span className="food-mark" data-kind={kind} aria-hidden="true">
      <svg viewBox="0 0 32 32" fill="none" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" focusable="false">
        {MARKS[kind]}
      </svg>
    </span>
  );
}

export const FoodMark = ({ name }: { name: string }) => <KindMark kind={foodKind(name)} />;

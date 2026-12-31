// Plates seen from above, drawn for the dishes that have no photo. One drawing per kind of dish, in the color
// of what is in it. The plates are light in both themes, like the ones in the cupboard.
import type { ReactNode } from 'react';
import type { PlateKind, Tint } from '../dish.ts';

type Colors = { deep: string; mid: string; light: string };

const COLORS: Record<Tint, Colors> = {
  green: { deep: '#2f6b32', mid: '#4b8f3f', light: '#8cc152' },
  red: { deep: '#a92a1f', mid: '#d4472f', light: '#f28a5a' },
  brown: { deep: '#5a2f1b', mid: '#83492a', light: '#c08a55' },
  gold: { deep: '#c97e0a', mid: '#f0a91b', light: '#ffd766' },
  cream: { deep: '#d9c08f', mid: '#f3e3bd', light: '#fffaf0' },
};

const LEAF = 'M0 0c3-6 9-8 14-7-1 6-6 10-14 7Z';

function Leaf({ x, y, turn = 0, size = 1, fill = '#4b8f3f' }: { x: number; y: number; turn?: number; size?: number; fill?: string }) {
  return <path d={LEAF} fill={fill} transform={`translate(${x} ${y}) rotate(${turn}) scale(${size})`} />;
}

const dots = (points: [number, number][], r: number, fill: string) => points.map(([x, y]) => <circle key={`${x}-${y}`} cx={x} cy={y} r={r} fill={fill} />);

/** Grains of rice, always the same ones. */
const GRAINS: [number, number, number][] = [
  [33, 38, 20], [41, 31, 70], [52, 33, 130], [62, 37, 40], [30, 49, 100], [40, 44, 10], [50, 43, 60], [60, 47, 150],
  [35, 58, 45], [45, 55, 120], [55, 56, 15], [65, 56, 80], [42, 65, 160], [53, 66, 50], [47, 49, 100], [57, 27, 10],
];
const grains = (fill: string) =>
  GRAINS.map(([x, y, turn]) => <rect key={`${x}-${y}`} x={-3.2} y={-1.2} width="6.4" height="2.4" rx="1.2" fill={fill} transform={`translate(${x} ${y}) rotate(${turn})`} />);

const FOODS: Record<PlateKind, (colors: Colors) => ReactNode> = {
  stew: ({ deep, mid, light }) => (
    <>
      <circle cx="48" cy="48" r="26" fill={deep} />
      <path d="M26 44c5-12 17-18 28-15 12 3 19 13 17 24-3 11-14 18-25 16-12-2-22-13-20-25Z" fill={mid} />
      <path d="M35 40c4-4 11-4 13 1s-2 10-8 9-9-6-5-10ZM54 50c5-3 11 0 11 5s-6 8-10 5-5-7-1-10Z" fill="#7a4327" />
      <path d="M37 41c3-2 6-2 8 0M56 52c2-1 4-1 6 1" stroke="#b87a4e" strokeWidth="1.8" />
      {dots([[52, 36], [60, 41], [34, 56], [45, 62], [52, 45]], 2.6, light)}
      <Leaf x={43} y={58} turn={-20} size={0.6} fill="#8cc152" />
    </>
  ),
  rice: ({ deep, mid }) => (
    <>
      <path d="M22 48c0-15 11-27 26-27s26 12 26 27-11 26-26 26-26-11-26-26Z" fill="#fff6dc" stroke="#ead9ae" strokeWidth="1.5" />
      {grains('#e6cf93')}
      <path d="M34 44c3-9 13-13 21-10 7 3 9 10 6 16-4 7-13 9-20 6-5-2-9-6-7-12Z" fill={mid} />
      {dots([[42, 43], [49, 39], [55, 44], [47, 49], [55, 51], [41, 50]], 2.5, deep)}
      <path d="M40 38c2-2 4-2 6-1M52 47c2 0 4 0 5 1" stroke="#fff6dc" strokeWidth="1.6" />
    </>
  ),
  kebab: () => (
    <>
      <g transform="rotate(-24 48 48)">
        {[34, 47].map((y) => (
          <g key={y}>
            <rect x="22" y={y} width="52" height="10" rx="5" fill="#8a4324" />
            <path d={`M31 ${y + 1.5}v7M39 ${y + 1.5}v7M47 ${y + 1.5}v7M55 ${y + 1.5}v7M63 ${y + 1.5}v7`} stroke="#5a2716" strokeWidth="2" />
          </g>
        ))}
      </g>
      <circle cx="34" cy="67" r="7.5" fill="#d4472f" />
      <path d="M34 61v12M28 67h12" stroke="#f28a5a" strokeWidth="1.8" />
      <circle cx="63" cy="29" r="7" fill="#ffe27a" stroke="#f0a91b" strokeWidth="2" />
      <path d="M63 24v10M58 29h10" stroke="#f0a91b" strokeWidth="1.4" />
      <Leaf x={48} y={72} turn={-15} />
      <Leaf x={40} y={27} turn={200} size={0.8} />
    </>
  ),
  patty: ({ mid }) => (
    <>
      {([[38, 36], [59, 40], [37, 58], [57, 62]] as const).map(([x, y], index) => (
        <g key={x + y} transform={`rotate(${index * 40} ${x} ${y})`}>
          <ellipse cx={x} cy={y} rx="12" ry="9" fill="#a2602c" />
          <ellipse cx={x} cy={y - 1} rx="9" ry="6" fill={mid} opacity="0.75" />
          <path d={`M${x - 5} ${y - 2}h3M${x + 1} ${y + 1}h4M${x - 1} ${y - 4}h2`} stroke="#6a3a18" strokeWidth="1.7" />
        </g>
      ))}
      <Leaf x={45} y={51} turn={-10} />
      <circle cx="73" cy="53" r="4.5" fill="#d4472f" />
    </>
  ),
  soup: ({ deep, mid, light }) => (
    <>
      <circle cx="48" cy="48" r="29" fill={deep} />
      <circle cx="48" cy="48" r="25.5" fill={mid} />
      <path d="M33 45c5-8 15-11 23-6 5 4 4 10-1 11-7 1-9-5-15-2" stroke="#fffaf0" strokeWidth="3.5" />
      {dots([[37, 57], [59, 58], [48, 64], [63, 45], [34, 36]], 2.7, light)}
      <path d="M43 57c3-2 7-2 10 0" stroke="#fff0c2" strokeWidth="2.4" />
      <Leaf x={50} y={35} turn={-30} size={0.8} fill="#8cc152" />
    </>
  ),
  salad: () => (
    <>
      <path d="M24 50c-3-8 4-14 10-13 1-8 10-13 17-9 7-4 16 1 16 9 7 2 9 10 4 15 1 8-6 13-13 11-5 6-14 6-18 0-8 1-15-5-16-13Z" fill="#8cc152" />
      <path d="M31 50c0-6 6-9 11-7 2-6 11-7 15-1 6 0 9 6 6 11-1 6-8 8-12 5-5 4-12 3-14-2-3 0-6-3-6-6Z" fill="#5ca345" />
      {([[38, 41], [58, 52], [45, 61]] as const).map(([x, y]) => (
        <g key={x}>
          <circle cx={x} cy={y} r="6.5" fill="#d4472f" />
          <path d={`M${x} ${y - 4}v8M${x - 4} ${y}h8`} stroke="#f8b09a" strokeWidth="1.5" />
        </g>
      ))}
      {([[53, 36], [34, 55], [66, 44]] as const).map(([x, y]) => (
        <circle key={x} cx={x} cy={y} r="5.5" fill="#e6f5cf" stroke="#4b8f3f" strokeWidth="1.8" />
      ))}
      <circle cx="49" cy="49" r="4" stroke="#7a218a" strokeWidth="1.8" />
    </>
  ),
  dip: ({ deep, mid, light }) => (
    <>
      <circle cx="48" cy="48" r="26" fill={deep} />
      <circle cx="48" cy="48" r="23.5" fill={mid} />
      <path d="M48 32c10 0 16 7 16 15s-7 14-15 14-13-6-13-12 5-10 11-10 9 4 9 8-3 6-7 6" stroke={light} strokeWidth="3.8" />
      {dots([[37, 62], [60, 60], [62, 36]], 2.4, '#d7263d')}
      <Leaf x={40} y={35} turn={-20} size={0.9} />
    </>
  ),
  eggs: ({ mid }) => (
    <>
      <circle cx="48" cy="48" r="26" fill="#3a2a40" />
      <circle cx="48" cy="48" r="23.5" fill={mid === '#f3e3bd' ? '#f0a91b' : mid} />
      <path d="M29 43c1-8 10-11 16-7 5 3 4 10 0 13-5 4-17 3-16-6ZM48 58c0-8 9-11 14-7s5 12-1 15-13-1-13-8Z" fill="#fffaf0" />
      <circle cx="38" cy="43" r="4.8" fill="#ffb800" />
      <circle cx="56" cy="58" r="4.8" fill="#ffb800" />
      <Leaf x={54} y={41} turn={-25} size={0.8} fill="#2f6b32" />
      <Leaf x={32} y={62} turn={-5} size={0.7} fill="#2f6b32" />
    </>
  ),
  pasta: ({ deep, mid }) => (
    <>
      <circle cx="48" cy="48" r="24" fill="#f3c65a" />
      <path
        d="M27 46c6-12 20-17 32-11M30 58c-4-14 10-27 26-22M38 68c-12-8-12-24 2-31M52 70c-16 2-26-12-18-26M66 60c-6 11-22 13-31 4M69 44c5 14-8 27-23 24M58 31c13 5 16 19 7 30"
        stroke="#d99a26"
        strokeWidth="2.4"
      />
      <path d="M36 46c2-8 12-12 19-8 7 3 8 12 2 17s-15 4-19-1c-2-2-3-5-2-8Z" fill={mid} />
      {dots([[43, 45], [52, 43], [50, 52], [42, 52]], 3, deep)}
      <Leaf x={46} y={46} turn={-35} size={0.9} fill="#8cc152" />
    </>
  ),
  bread: () => (
    <>
      <circle cx="48" cy="48" r="26" fill="#d99a4a" />
      <circle cx="48" cy="48" r="21.5" fill="#f7c948" />
      <path d="M48 22v52M25.5 35l45 26M25.5 61l45-26" stroke="#c97e0a" strokeWidth="1.6" />
      {dots([[41, 34], [58, 38], [38, 52], [55, 58], [47, 65], [63, 50]], 4.2, '#c8352a')}
      <Leaf x={42} y={46} turn={-20} size={0.7} />
      <Leaf x={57} y={49} turn={-60} size={0.6} />
      {dots([[34, 43], [51, 31], [62, 61]], 2, '#2a1533')}
    </>
  ),
  roast: () => (
    <>
      <path d="M22 50c7-15 24-20 38-11 2-4 7-7 12-7-2 5-2 9 0 15-4 0-8 0-11-2-12 13-29 15-39 5Z" fill="#e58a5e" stroke="#a4502c" strokeWidth="2" />
      <path d="M35 41c3 5 3 11 0 16M44 38c3 6 3 13 0 19M53 39c2 5 2 11-1 15" stroke="#f9c3a2" strokeWidth="2.2" />
      <circle cx="28" cy="48" r="1.8" fill="#2a1533" />
      <circle cx="41" cy="67" r="6.5" fill="#ffe27a" stroke="#f0a91b" strokeWidth="2" />
      <path d="M41 62v10M36 67h10" stroke="#f0a91b" strokeWidth="1.3" />
      <circle cx="56" cy="66" r="6.5" fill="#ffe27a" stroke="#f0a91b" strokeWidth="2" />
      <path d="M56 61v10M51 66h10" stroke="#f0a91b" strokeWidth="1.3" />
      <Leaf x={40} y={31} turn={-5} />
      <Leaf x={65} y={62} turn={-50} size={0.8} />
    </>
  ),
  sweet: ({ deep, mid, light }) => (
    <>
      <circle cx="48" cy="48" r="25" fill={deep} />
      <circle cx="48" cy="48" r="22.5" fill={mid} />
      {[0, 60, 120, 180, 240, 300].map((turn) => (
        <path key={turn} d="M48 46c-4-5-4-11 0-15 4 4 4 10 0 15Z" fill={light} transform={`rotate(${turn} 48 48)`} />
      ))}
      <circle cx="48" cy="48" r="3.5" fill="#8a4324" />
      {[30, 90, 150, 210, 270, 330].map((turn) => (
        <ellipse key={turn} cx="48" cy="30.5" rx="1.8" ry="3" fill="#7fb34a" transform={`rotate(${turn} 48 48)`} />
      ))}
    </>
  ),
};

export function Plate({ kind, tint }: { kind: PlateKind; tint: Tint }) {
  return (
    <svg className="plate" viewBox="0 0 96 96" fill="none" aria-hidden="true" focusable="false">
      <circle cx="48" cy="50" r="41" fill="#2a1533" opacity="0.14" />
      <circle cx="48" cy="48" r="41" fill="#fff" />
      <circle cx="48" cy="48" r="40" stroke="#2a1533" strokeOpacity="0.18" strokeWidth="2" />
      <circle cx="48" cy="48" r="32.5" fill="#fbf8fc" stroke="#2a1533" strokeOpacity="0.1" strokeWidth="1.5" />
      <g strokeLinecap="round" strokeLinejoin="round">{FOODS[kind](COLORS[tint])}</g>
    </svg>
  );
}

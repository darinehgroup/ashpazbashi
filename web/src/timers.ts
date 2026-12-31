// The kitchen timers. They belong to this device and go on while other pages are open, and after a reload.
import { useEffect, useState, useSyncExternalStore } from 'react';

export type Timer = {
  /** The step it belongs to: "plan/3 0:2". */
  id: string;
  label: string;
  total: number;
  /** When it rings; null while it is paused. */
  endsAt: number | null;
  /** What is left of a paused one. */
  left: number;
  /** It has rung and nobody has stopped it. */
  rung: boolean;
};

const KEY = 'sabad.timers';
/** One that ended this long ago, with the app closed, is no news any more. */
const STALE_MS = 60 * 60 * 1000;

let timers: readonly Timer[] = read();
const listeners = new Set<() => void>();
let audio: AudioContext | null = null;
let alarm: ReturnType<typeof setTimeout> | undefined;

function read(): Timer[] {
  try {
    const kept = JSON.parse(localStorage.getItem(KEY) ?? '[]') as Timer[];
    return kept.filter(({ endsAt }) => endsAt === null || endsAt > Date.now() - STALE_MS);
  } catch {
    return [];
  }
}

function set(next: readonly Timer[]) {
  timers = next;
  try {
    if (next.length) localStorage.setItem(KEY, JSON.stringify(next));
    else localStorage.removeItem(KEY);
  } catch {
    // Without storage they last as long as the page.
  }
  plan();
  for (const listener of listeners) listener();
}

export const leftOf = ({ endsAt, left }: Timer, now = Date.now()) => (endsAt === null ? left : Math.max(0, endsAt - now));

/** Rings at the next end; a phone that slept through it rings as soon as it wakes. */
function plan() {
  clearTimeout(alarm);
  const next = Math.min(...timers.flatMap(({ endsAt, rung }) => (endsAt !== null && !rung ? [endsAt] : [])));
  if (!Number.isFinite(next)) return;
  alarm = setTimeout(
    () => {
      const now = Date.now();
      const due = timers.filter((timer) => timer.endsAt !== null && !timer.rung && timer.endsAt <= now);
      if (!due.length) return plan();
      ring();
      set(timers.map((timer) => (due.includes(timer) ? { ...timer, rung: true } : timer)));
    },
    Math.min(Math.max(0, next - Date.now()), 2 ** 31 - 1),
  );
}

/** Three short tones, and a buzz where there is one. */
function ring() {
  try {
    navigator.vibrate?.([300, 150, 300, 150, 300]);
    // A timer outlives the page that started it. The app may sound by itself then; a browser may stay silent.
    audio ??= new AudioContext();
    void audio.resume();
    for (const [index, pitch] of [880, 1100, 880, 1100, 1320].entries()) {
      const at = audio.currentTime + index * 0.28;
      const tone = audio.createOscillator();
      const volume = audio.createGain();
      tone.frequency.value = pitch;
      volume.gain.setValueAtTime(0.0001, at);
      volume.gain.exponentialRampToValueAtTime(0.3, at + 0.02);
      volume.gain.exponentialRampToValueAtTime(0.0001, at + 0.24);
      tone.connect(volume).connect(audio.destination);
      tone.start(at);
      tone.stop(at + 0.26);
    }
  } catch {
    // Seen on the screen it still is.
  }
}

export function startTimer(id: string, label: string, total: number) {
  // Only a press may open the sound of a page.
  try {
    audio ??= new AudioContext();
    void audio.resume();
  } catch {
    audio = null;
  }
  const old = timers.find((timer) => timer.id === id);
  const left = old && !old.rung ? leftOf(old) : total;
  const timer: Timer = { id, label, total, endsAt: Date.now() + left, left, rung: false };
  set(old ? timers.map((each) => (each === old ? timer : each)) : [...timers, timer]);
}

export function pauseTimer(id: string) {
  set(timers.map((timer) => (timer.id === id ? { ...timer, left: leftOf(timer), endsAt: null } : timer)));
}

export function dropTimer(id: string) {
  set(timers.filter((timer) => timer.id !== id));
}

/** Those of one dish or plan, when it is over; all of them without a prefix. */
export function dropTimers(prefix = '') {
  if (timers.some(({ id }) => id.startsWith(prefix))) set(timers.filter(({ id }) => !id.startsWith(prefix)));
}

export const getTimers = () => timers;

export function subscribeTimers(listener: () => void): () => void {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

/** All timers, drawn again every second while one is running. */
export function useTimers(): readonly Timer[] {
  const list = useSyncExternalStore(subscribeTimers, getTimers);
  const [, setTick] = useState(0);
  const running = list.some(({ endsAt, rung }) => endsAt !== null && !rung);
  useEffect(() => {
    if (!running) return;
    const timer = setInterval(() => setTick((count) => count + 1), 500);
    return () => clearInterval(timer);
  }, [running]);
  return list;
}

plan();

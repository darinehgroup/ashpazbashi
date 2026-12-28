import { latinDigits } from './text.ts';

/** An Iranian mobile number as 09XXXXXXXXX, or null when it is none. Spaces, dashes and invisible marks do not matter. */
export function normalizePhone(text: string): string | null {
  const [, number] = latinDigits(text).replace(/[\s\p{Cf}-]/gu, '').match(/^(?:0|98|\+98|0098)(9\d{9})$/) ?? [];
  return number ? `0${number}` : null;
}

/** For the log: 0912***4567. */
export function maskPhone(phone: string): string {
  return `${phone.slice(0, 4)}***${phone.slice(-4)}`;
}

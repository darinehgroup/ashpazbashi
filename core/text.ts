export const HOME_NAME_MAX = 40;
export const MEMBER_NAME_MAX = 30;
export const ITEM_NAME_MAX = 60;
export const QUANTITY_MAX = 30;
export const NOTE_MAX = 200;

// Control characters other than whitespace, and the bidi embedding, override and isolate controls.
const CONTROLS = /[\u0000-\u0008\u000e-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g;

export function cleanText(text: string): string {
  return text.replace(CONTROLS, '').replace(/\s+/g, ' ').trim();
}

/** Checks an already cleaned text: 1 to max characters, at least one of them visible. */
export function isValidText(text: string, max: number): boolean {
  return [...text].length <= max && /[^\p{Cf}\p{Z}]/u.test(text);
}

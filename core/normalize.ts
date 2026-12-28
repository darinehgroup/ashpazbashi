import { cleanText, isValidText, ITEM_NAME_MAX, MEMBER_NAME_MAX } from './text.ts';

// The lone hamza, the kashida, the Arabic diacritics, whitespace, and everything without a width.
const IGNORED = /[\u0621\u0640\u064b-\u065f\u0670\s\p{Cf}\p{Default_Ignorable_Code_Point}]/gu;

/** The name as it is stored and shown: clean, with Persian instead of Arabic yeh and kaf. */
export function displayName(text: string): string {
  return cleanText(text).replace(/[\u064a\u0649]/g, '\u06cc').replace(/\u0643/g, '\u06a9');
}

/** Two names with the same key are the same item. */
export function nameKey(text: string): string {
  return displayName(text)
    .replace(/\u0629/g, '\u0647') // teh marbuta: heh
    .replace(/[\u0622\u0623\u0625\u0671]/g, '\u0627') // alef with madda, hamza or wasla: alef
    .replace(/\u0624/g, '\u0648') // waw with hamza: waw
    .replace(/\u0626/g, '\u06cc') // yeh with hamza: yeh
    .replace(IGNORED, '')
    .replace(/[\u0660-\u0669\u06f0-\u06f9]/g, (digit) => String(digit.charCodeAt(0) & 0xf))
    .toLowerCase();
}

/** Checks the result of displayName(). */
export function isValidItemName(name: string): boolean {
  return isValidText(name, ITEM_NAME_MAX) && nameKey(name) !== '';
}

/** Checks the result of cleanText(). Without a key, different names would count as the same one. */
export function isValidMemberName(name: string): boolean {
  return isValidText(name, MEMBER_NAME_MAX) && nameKey(name) !== '';
}

// The text of the sign-in code field. No DOM here, so node:test can run it.

export const CODE_LENGTH = 12;

/** Persian and Arabic digits become Latin ones. */
function latinDigits(text: string): string {
  return text.replace(/[۰-۹٠-٩]/g, (digit) => String(digit.charCodeAt(0) & 0xf));
}

/** What of a typed or pasted text belongs to the code: capitals, without spaces, dashes and invisible marks. */
export function codeChars(text: string): string {
  return latinDigits(text)
    .replace(/[\s\p{Pd}\p{Cf}−]/gu, '')
    .toUpperCase();
}

/** XXXX-XXXX-XXXX; what is too long stays in the last group, so that it is seen and refused. */
export function formatCode(chars: string): string {
  return [chars.slice(0, 4), chars.slice(4, 8), chars.slice(8)].filter(Boolean).join('-');
}

/**
 * The field after an edit: the text to show and the place of the cursor in it.
 * typed and caret are what the browser made of the edit, previous is what was shown before.
 */
export function editCode(previous: string, typed: string, caret: number, deleted?: 'backward' | 'forward') {
  let chars = codeChars(typed);
  let before = codeChars(typed.slice(0, caret)).length;
  // Only a dash was deleted, and formatting would put it right back: take the character beside it.
  if (deleted && chars === codeChars(previous)) {
    if (deleted === 'backward' && before > 0) before--;
    chars = chars.slice(0, before) + chars.slice(before + 1);
  }
  const dashes = before === 0 ? 0 : Math.min(2, Math.floor((before - 1) / 4));
  return { value: formatCode(chars), caret: before + dashes };
}

/** The message under the field, or '' when the code is worth sending. */
export function codeError(value: string): string {
  const chars = codeChars(value);
  if (!chars) return 'کد ورود را بنویسید.';
  return /^[A-Z0-9]{12}$/.test(chars) ? '' : 'کد ورود باید ۱۲ نویسه باشد.';
}

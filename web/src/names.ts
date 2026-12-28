import { isValidMemberName } from '../../core/normalize.ts';
import { cleanText, HOME_NAME_MAX, isValidText, MEMBER_NAME_MAX } from '../../core/text.ts';

export type NameField = 'homeName' | 'memberName';

const RULES = {
  homeName: { max: HOME_NAME_MAX, label: 'نام خانه', empty: 'نام خانه را بنویسید.' },
  memberName: { max: MEMBER_NAME_MAX, label: 'نام شما', empty: 'نام خود را بنویسید.' },
};

/** The message under the field, or '' when the server would accept the name. */
export function nameError(field: NameField, value: string): string {
  const { max, label, empty } = RULES[field];
  const text = cleanText(value);
  if (field === 'memberName' ? isValidMemberName(text) : isValidText(text, max)) return '';
  if ([...text].length > max) return `${label} باید ${max.toLocaleString('fa-IR')} نویسه یا کمتر باشد.`;
  return empty;
}

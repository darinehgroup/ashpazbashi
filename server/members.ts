import type { Member, Role } from '../core/api.ts';
import { nameKey } from '../core/normalize.ts';
import { cleanText, isValidText, MEMBER_NAME_MAX } from '../core/text.ts';
import type { AppContext } from './app.ts';
import { HttpError } from './errors.ts';

const MAX_MEMBERS = 20;

/** Creates a member with the name they typed, or refuses it. Call it inside a transaction. */
export function addMember({ db, clock }: AppContext, typedName: string, role: Role): Member {
  if (db.getMembers().filter((member) => !member.removed).length >= MAX_MEMBERS) {
    throw new HttpError(409, 'home_full', 'این خانه ۲۰ عضو دارد و جای عضو تازه نیست.');
  }
  const name = cleanText(typedName);
  if (!isValidText(name, MEMBER_NAME_MAX)) {
    throw new HttpError(400, 'invalid_member_name', 'نام شما باید ۱ تا ۳۰ نویسه باشد.');
  }
  const key = nameKey(name);
  if (db.findMemberByKey(key)) {
    throw new HttpError(409, 'name_taken', 'این نام در خانه هست؛ نام دیگری بنویسید');
  }
  return db.createMember({ name, nameKey: key, role }, clock.now());
}

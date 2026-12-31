import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { HttpError } from './errors.ts';

const MIN = 8;
const MAX = 200;
const COST = 2 ** 15;
const LENGTH = 32;

function derive(password: string, salt: Buffer, cost: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    // The same password typed on another keyboard may come in other code points.
    scrypt(password.normalize('NFKC'), salt, LENGTH, { cost, maxmem: 256 * cost * 8 }, (error, key) => (error ? reject(error) : resolve(key)));
  });
}

export async function hashPassword(password: string): Promise<string> {
  if (password.length < MIN || password.length > MAX) {
    throw new HttpError(400, 'weak_password', 'رمز باید دست‌کم ۸ نویسه باشد.');
  }
  const salt = randomBytes(16);
  return `scrypt$${COST}$${salt.toString('base64')}$${(await derive(password, salt, COST)).toString('base64')}`;
}

/** Stands in for the hash of an account that does not exist: the answer must not come sooner for those. */
const NOBODY = `scrypt$${COST}$${randomBytes(16).toString('base64')}$${randomBytes(LENGTH).toString('base64')}`;

export async function isPassword(password: string, hash = NOBODY): Promise<boolean> {
  if (password.length > MAX) return false;
  const [, cost, salt, key] = hash.split('$');
  return timingSafeEqual(await derive(password, Buffer.from(salt!, 'base64'), Number(cost)), Buffer.from(key!, 'base64'));
}

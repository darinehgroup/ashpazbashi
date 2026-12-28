import { z } from 'zod';

/** An error whose message is Persian and meant for the user. */
export class HttpError extends Error {
  status: number;
  code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

/** The body of a request that has nothing to say. */
export const emptyBody = z.strictObject({});

/** A number inside an address. */
export const digits = z.string().regex(/^\d{1,15}$/).transform(Number);

export function parseBody<T>(schema: z.ZodType<T>, body: unknown): T {
  const result = schema.safeParse(body);
  if (!result.success) throw new HttpError(400, 'invalid_request', 'درخواست نادرست است.');
  return result.data;
}

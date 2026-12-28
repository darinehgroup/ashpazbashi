// Shapes of the JSON the server and the interface exchange.

export type Role = 'admin' | 'member';

export type Member = { id: number; name: string; role: Role };

export type Home = { name: string; timezone: string };

/** GET /api/session and POST /api/setup */
export type SessionInfo = { member: Member; home: Home };

/** Every error response. setupNeeded comes only with the 401 of GET /api/session. */
export type ApiError = { error: string; message: string; setupNeeded?: boolean };

export type CodeStatus = 'valid' | 'used' | 'expired' | 'revoked' | 'invalid';

/** POST /api/codes/check */
export type CodeCheck = { status: CodeStatus };

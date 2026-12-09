// R0xx resolvers, F0xx files, A0xx anchoring. Codes are stable: never reuse a retired one.
// R001 network failure (offline, CORS, CSP), R002 not found, R003 bad response or bad input.
// C0xx citations: C001 item not in the citer, C002 citeproc threw.
type Digit = '0' | '1' | '2' | '3' | '4' | '5' | '6' | '7' | '8' | '9';
export type QErrorCode = `${'R' | 'F' | 'A' | 'C'}0${Digit}${Digit}`;

export interface QError {
  code: QErrorCode;
  detail?: string;
}

export type Result<T> = { ok: true; value: T } | { ok: false; error: QError };

export const ok = <T>(value: T): Result<T> => ({ ok: true, value });
export const err = <T = never>(code: QErrorCode, detail?: string): Result<T> => ({
  ok: false,
  error: detail === undefined ? { code } : { code, detail },
});

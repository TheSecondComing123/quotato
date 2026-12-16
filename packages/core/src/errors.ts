// R0xx resolvers, F0xx files, A0xx anchoring. Codes are stable: never reuse a retired one.
// R001 network failure (offline, CORS, CSP), R002 not found, R003 bad response or bad input.
// C0xx citations: C001 item not in the citer, C002 citeproc threw.
// F0xx backups: F001 not a Quotato backup, F002 damaged, F003 over 300 MB unpacked, F004 doc.yjs over 50 MB,
// F005 over 5,000 entries, F006 unpacks to over 20 times its size, F007 a zip feature we refuse (ZIP64,
// encryption, a compression other than stored or deflate), F008 a name not on the allowlist (traversal,
// absolute, duplicate, unknown), F009 made by a newer Quotato, F010 a file that doesn't match its hash or
// size, F011 project data that can't be read or lacks what it builds on, F012 project data in the wrong
// shape, F013 markup outside citeproc's subset (R4), F014 took too long, F015 couldn't be saved here,
// F016 the project changed before a merge committed, F017 one browser's file from a project folder, which holds no
// PDFs (decision 0018).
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

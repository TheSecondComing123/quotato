// R14: how safe a project is on this device. A backup counts while it's under 50 edits and 24 hours old;
// a quota error outranks it (the device stopped saving), and denied persistence is At risk until one exists, as is
// storage the browser deletes on its own schedule (`evictable`: Safari, until the app is added to the Dock or Home
// Screen, deletes a site's data after 7 days without a visit, whatever persist() answers).
export type Badge = 'device-only' | 'backed-up' | 'at-risk';

export const STALE_EDITS = 50;
export const STALE_MS = 24 * 60 * 60 * 1000;

export interface Backup {
  at: number; // ms since epoch, when the verified download started
  edits: number; // edits since the snapshot it holds
}

export function badge(s: {
  persisted: boolean | undefined;
  quotaError: boolean;
  backup?: Backup | undefined;
  now: number;
  evictable?: boolean;
}): Badge {
  if (s.quotaError) return 'at-risk';
  if (s.backup && s.backup.edits < STALE_EDITS && s.now - s.backup.at < STALE_MS) return 'backed-up';
  return s.persisted === false || s.evictable ? 'at-risk' : 'device-only';
}

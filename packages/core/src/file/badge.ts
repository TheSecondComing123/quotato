// Decision 0018: where a project is, and a warning only for a real risk. In a folder: saved, due (edits the folder
// doesn't have yet, or the browser wants a click before the app writes again) or failed. In the browser: no warning,
// unless the browser stopped saving (a quota error) or deletes data on its own schedule (`evictable`: Safari, until
// the app is added to the Dock or Home Screen, deletes a site's data after 7 days without a visit).
export type Badge = 'folder' | 'folder-due' | 'folder-failed' | 'browser' | 'at-risk';

export function badge(s: {
  folder: 'saved' | 'due' | 'failed' | undefined;
  quotaError: boolean;
  evictable: boolean;
}): Badge {
  if (s.quotaError) return 'at-risk';
  if (s.folder) return s.folder === 'saved' ? 'folder' : s.folder === 'due' ? 'folder-due' : 'folder-failed';
  return s.evictable ? 'at-risk' : 'browser';
}

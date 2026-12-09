// Every UI string lives here (no i18n framework yet).
export const strings = {
  appName: 'Quotato',
  newProject: 'New project',
  untitledProject: 'Untitled project',
  loading: 'Opening…',
  otherTab: 'This project is open in another tab. Use it here?',
  useHere: 'Use it here',
  readOnly: 'read-only',
  sourceTitle: 'Source title',
  addSource: 'Add source',
  noSources: 'No sources yet.',
  saving: 'Saving…',
  saved: 'Saved',
  quotaExceeded:
    "Your browser is out of storage space for Quotato, so the last change wasn't saved. Free up space, then try again.",
} as const;

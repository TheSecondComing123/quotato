// A sheet's text fields show a long answer over several lines, but an answer here is one paragraph: Enter sends the
// form, as it did when they were one line, and the line breaks a paste brings are folded into spaces on save.
export function enterSubmits(e: KeyboardEvent & { currentTarget: HTMLElement }) {
  if (e.key !== 'Enter' || e.isComposing) return;
  e.preventDefault();
  e.currentTarget.closest('form')?.requestSubmit();
}

export const oneLine = (text: string) => text.replace(/\s+/g, ' ').trim();

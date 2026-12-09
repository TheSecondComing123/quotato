import { purify } from './purify.ts';

// S1f: call clipboard.write synchronously inside the click handler and hand it promises the worker
// resolves later, so Safari keeps the user activation.
export function copyCitation(
  rendered: Promise<{ html: string; text: string }>,
): Promise<{ html: string; text: string }> {
  const bytes = rendered.then((r) => ({ html: purify(r.html), text: r.text }));
  return navigator.clipboard
    .write([
      new ClipboardItem({
        'text/html': bytes.then((b) => new Blob([b.html], { type: 'text/html' })),
        'text/plain': bytes.then((b) => new Blob([b.text], { type: 'text/plain' })),
      }),
    ])
    .then(() => bytes);
}

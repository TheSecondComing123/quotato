import DOMPurify from 'dompurify';

// The one gate between cite.worker strings and the DOM or clipboard (R4). DOMPurify needs a DOM,
// so it runs here on the main thread, never in the worker.
export function purify(html: string): string {
  return DOMPurify.sanitize(html, {
    ALLOWED_TAGS: ['i', 'b', 'sup', 'sub', 'span', 'div'],
    ALLOWED_ATTR: ['class'],
    ALLOWED_URI_REGEXP: /^$/,
  });
}

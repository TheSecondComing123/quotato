import type { Attachment } from 'svelte/attachments';

/** Tells whether the element's text is cut by its line clamp, now and as its width changes. */
export const cut =
  (set: (cut: boolean) => void): Attachment<HTMLElement> =>
  (el) => {
    const watch = new ResizeObserver(() => set(el.scrollHeight > el.clientHeight + 1));
    watch.observe(el);
    return () => watch.disconnect();
  };

// After a jump (a problem's row, a letter, a link in a table of contents) the page scrolls the thing to the middle and
// marks it for a moment, so the eye knows where it landed. The mark fades out in CSS ([data-hit]).
const HOLD = 1600;
const timers = new WeakMap<Element, ReturnType<typeof setTimeout>>();

export function reveal(el: Element | null | undefined, block: ScrollLogicalPosition = 'center') {
  if (!el) return;
  const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
  el.scrollIntoView({ block, behavior: calm ? 'auto' : 'smooth' });
  clearTimeout(timers.get(el));
  el.setAttribute('data-hit', '');
  timers.set(
    el,
    setTimeout(() => el.removeAttribute('data-hit'), HOLD),
  );
}

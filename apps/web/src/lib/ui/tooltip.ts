import type { Attachment } from 'svelte/attachments';

// The trigger already has these words as its accessible name, so the tip is aria-hidden: it's for eyes only.
// A manual popover sits in the top layer, above menus and sheets, without closing them.
export function tooltip(text: string, side: 'bottom' | 'right' = 'bottom'): Attachment<HTMLElement> {
  return (trigger) => {
    const tip = document.createElement('div');
    tip.className = 'q-tooltip';
    tip.popover = 'manual';
    tip.setAttribute('aria-hidden', 'true');
    tip.textContent = text;
    document.body.append(tip);

    let timer: ReturnType<typeof setTimeout> | undefined;
    const show = () => {
      if (!trigger.isConnected || tip.matches(':popover-open')) return;
      tip.showPopover();
      const t = trigger.getBoundingClientRect();
      const r = tip.getBoundingClientRect();
      const left = side === 'right' ? t.right + 8 : t.left + t.width / 2 - r.width / 2;
      const top = side === 'right' ? t.top + t.height / 2 - r.height / 2 : t.bottom + 8;
      tip.style.left = `${Math.max(4, Math.min(left, document.documentElement.clientWidth - r.width - 4))}px`;
      tip.style.top = `${top}px`;
    };
    const hide = () => {
      clearTimeout(timer);
      if (tip.matches(':popover-open')) tip.hidePopover();
    };
    const listeners: [string, EventListener][] = [
      ['pointerenter', () => (timer = setTimeout(show, 500))],
      ['pointerleave', hide],
      ['pointerdown', hide],
      // Focus can land here inside the browser's own popover or dialog show and hide (a menu handing focus
      // back to its trigger), where opening another popover throws; so the tip opens once that's done.
      ['focus', () => (timer = setTimeout(() => trigger.matches(':focus-visible') && show()))],
      ['blur', hide],
      ['keydown', (e) => (e as KeyboardEvent).key === 'Escape' && hide()],
    ];
    for (const [type, fn] of listeners) trigger.addEventListener(type, fn);
    return () => {
      hide();
      tip.remove();
      for (const [type, fn] of listeners) trigger.removeEventListener(type, fn);
    };
  };
}

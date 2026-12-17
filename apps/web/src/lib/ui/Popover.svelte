<script lang="ts" module>
export type TriggerProps = {
  popovertarget: string;
  'aria-haspopup': 'menu' | 'dialog';
  'aria-expanded': boolean;
  onclick: (e: MouseEvent) => void;
};
</script>

<script lang="ts">
import type { Snippet } from 'svelte';

type Props = {
  label: string;
  trigger: Snippet<[TriggerProps]>;
  children: Snippet<[close: () => void]>;
  role?: 'dialog' | 'menu';
  /** Draws its content only while it is open (and for its exit): a list with a menu on every row pays for the menus it opens. */
  lazy?: boolean | undefined;
  align?: 'start' | 'end' | undefined;
  side?: 'bottom' | 'top' | undefined;
  onkeydown?: (e: KeyboardEvent & { currentTarget: HTMLDivElement }) => void;
};
let { label, trigger, children, role = 'dialog', lazy = false, align = 'start', side = 'bottom', onkeydown }: Props =
  $props();

// The Popover API gives Esc, light dismiss, the trigger left out of light dismiss, and focus back to the
// trigger on close. This adds the placement and the first focus.
const id = $props.id();
let el: HTMLDivElement;
let open = $state(false);
let byKey = $state(false); // opened by a key: no animation (ui-plan.md, Motion)
let drawn = $state(false);
let undraw: ReturnType<typeof setTimeout> | undefined;

let placed: 'bottom' | 'top' = $state('bottom'); // set by place() before every show
const triggerRect = () => document.querySelector(`[popovertarget="${id}"]`)?.getBoundingClientRect();

// Before it shows, on its own side, no taller than the room there.
function place(to: 'bottom' | 'top') {
  const t = triggerRect();
  if (!t) return;
  const { clientWidth, clientHeight } = document.documentElement;
  placed = to;
  el.style.top = to === 'bottom' ? `${t.bottom + 4}px` : '';
  el.style.bottom = to === 'top' ? `${clientHeight - t.top + 4}px` : '';
  el.style.maxHeight = `${Math.max(0, (to === 'bottom' ? clientHeight - t.bottom : t.top) - 12)}px`;
  el.style.left = align === 'start' ? `${t.left}px` : '';
  el.style.right = align === 'end' ? `${clientWidth - t.right}px` : '';
}

// Its size is known only once it shows: cut short on its side with more room on the other, it flips.
function fit() {
  const t = triggerRect();
  if (!t || el.scrollHeight <= el.clientHeight) return;
  const below = document.documentElement.clientHeight - t.bottom;
  if (placed === 'bottom' ? t.top > below : below > t.top) place(placed === 'bottom' ? 'top' : 'bottom');
}
</script>

{@render trigger({
  popovertarget: id,
  'aria-haspopup': role,
  'aria-expanded': open,
  onclick: (e) => (byKey = e.detail === 0),
})}
<div
  bind:this={el}
  {id}
  popover="auto"
  class="q-pop"
  {role}
  aria-label={label}
  data-side={placed}
  data-align={align}
  data-instant={byKey || undefined}
  onbeforetoggle={(e) => {
    if (e.newState !== 'open') return;
    clearTimeout(undraw);
    drawn = true; // drawn before the toggle event, which looks for the first control to focus
    place(side);
  }}
  ontoggle={(e) => {
    open = e.newState === 'open';
    if (!open && lazy) undraw = setTimeout(() => (drawn = false), 300); // after the exit transition
    if (open) fit();
    if (open) el.querySelector<HTMLElement>('button:not([disabled]), [href], input, [tabindex]')?.focus();
  }}
  {onkeydown}
>
  {#if !lazy || drawn}{@render children(() => el.hidePopover())}{/if}
</div>

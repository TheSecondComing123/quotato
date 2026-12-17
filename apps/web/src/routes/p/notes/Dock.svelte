<script lang="ts">
import { strings } from '#lib/strings.ts';
import Chip from '#lib/ui/Chip.svelte';
import type { Notes } from './ctx.svelte.ts';

// While a card is dragged: a row of places to drop it, one for each question and Unsorted, hanging under the toolbar
// so the page below does not move. The one under the pointer lifts and takes the question's tint. Keyboard and
// screen reader users file with Move to, so this is out of their way.
// A place takes a drop only if its dragenter is cancelled as well as its dragover: WebKit drops nothing otherwise.
let { ctx }: { ctx: Notes } = $props();
let over = $state<ID | 'unsorted'>();
type ID = string;
const key = (id: ID | null) => id ?? 'unsorted';
</script>

<div class="q-dock q-enter" aria-hidden="true">
  {#each [undefined, ...ctx.questions] as q (q?.id ?? 'unsorted')}
    {@const to = q?.id ?? null}
    <div
      class={['q-dock__to', over === key(to) && 'is-over', q && `q-dock__to--q${q.colour}`]}
      role="presentation"
      ondragenter={(e) => e.preventDefault()}
      ondragover={(e) => {
        e.preventDefault();
        over = key(to);
      }}
      ondragleave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node)) over = undefined;
      }}
      ondrop={(e) => {
        e.preventDefault();
        over = undefined;
        ctx.dropOn(to);
      }}
    >
      <Chip colour={q?.colour}>{q ? `Q${q.colour}` : strings.unsorted}</Chip>
      {#if q}<span class="q-dock__text">{q.text}</span>{/if}
    </div>
  {/each}
</div>

<script lang="ts">
import { named, type Part, attention as pick, tierOf } from '../scale.ts';
import { strings } from '../strings.ts';
import Chip from './Chip.svelte';
import Icon from './Icon.svelte';
import type { IconName } from './icons.ts';

// The overview at the top of a list screen. It changes what it answers with the size of what it lists: a handful of
// things get a sentence; more get what needs attention and a bar of how they divide; many get the top three things
// to fix and the five largest parts. Zeros never show, and every number is a way in (it filters the list below).
export type Need = { key: string; text: string; count: number; icon?: IconName };
let {
  total,
  noun,
  needs = [],
  parts = [],
  partsLabel = '',
  also,
  onneed,
  onpart,
}: {
  total: number;
  noun: readonly [one: string, many: string];
  needs?: Need[];
  parts?: Part[];
  /** What the bar divides by, for its text alternative: "Notes by question". Needed with `parts`. */
  partsLabel?: string;
  /** Said after the figure and its noun: "from 115 sources". */
  also?: string;
  onneed?: (key: string) => void;
  onpart?: (key: string) => void;
} = $props();
const tier = $derived(tierOf(total));
const shownNeeds = $derived(pick(needs, tier));
const legend = $derived(tier === 'large' ? named(parts, 5) : { named: parts.filter((p) => p.count > 0), more: 0 });
const sum = $derived(parts.reduce((n, p) => n + p.count, 0));
</script>

{#if total > 0}
  <section class="q-summary" data-tier={tier} aria-label={strings.scopeAll(total, noun)}>
    <p class="q-summary__total"><b>{total}</b> {total === 1 ? noun[0] : noun[1]}{#if also}{' '}{also}{/if}</p>
    {#if shownNeeds.length}
      <ul class="q-summary__needs">
        {#each shownNeeds as n (n.key)}
          <li>
            <button type="button" class="q-need" onclick={() => onneed?.(n.key)}>
              {#if n.icon}<Icon name={n.icon} />{/if}<b>{n.count}</b> {n.text}
            </button>
          </li>
        {/each}
      </ul>
    {/if}
    {#if tier !== 'tiny' && sum > 0}
      <div
        class="q-bar"
        role="img"
        aria-label="{partsLabel}: {legend.named.map((p) => `${p.label} ${p.count}`).join(', ')}"
      >
        {#each parts.filter((p) => p.count > 0) as p (p.key)}
          <span class={['q-bar__seg', p.colour && `q-bar__seg--q${p.colour}`]} style:flex-grow={p.count}></span>
        {/each}
      </div>
      <ul class="q-summary__legend">
        {#each legend.named as p (p.key)}
          <li>
            <button type="button" class="q-need" onclick={() => onpart?.(p.key)}>
              {#if p.colour}<Chip colour={p.colour}>{p.label}</Chip>{:else}{p.label}{/if}
              <b>{p.count}</b>
            </button>
          </li>
        {/each}
        {#if legend.more}<li class="q-summary__more">{strings.moreParts(legend.more)}</li>{/if}
      </ul>
    {/if}
  </section>
{/if}

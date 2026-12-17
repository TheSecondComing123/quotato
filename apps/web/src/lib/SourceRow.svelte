<script lang="ts">
import { strings } from '#lib/strings.ts';
import Chip from '#lib/ui/Chip.svelte';
import Icon from '#lib/ui/Icon.svelte';
import { details, type Info, kindOf, status } from './sourceRow.ts';

// One source in the list: its title over its byline, the questions its notes sit under (three, then "+N"), what it
// still needs, and how many notes it has. A list that is grouped by status, kind or role leaves out what the group
// header already says. A source with a file opens it from the row, without opening the details first.
let {
  info,
  by,
  current,
  read,
  onselect,
}: {
  info: Info;
  by: 'status' | 'kind' | 'role' | 'none';
  current: boolean;
  read?: string | undefined;
  onselect: () => void;
} = $props();
const st = $derived(by === 'status' ? undefined : status(info.s, info.need));
const rest = $derived(info.questions.slice(3));
const what = $derived(details(info.s, by === 'kind' || by === 'role' ? by : undefined));
</script>

<li class={['q-source', current && 'is-current']} data-source={info.s.id}>
  <button type="button" class="q-source__select" aria-current={current} onclick={onselect}>
    <span class="q-source__kind"><Icon name={kindOf(info.s).icon} /></span>
    <span class="q-source__main">
      <span class="q-source__title" title={info.title.length > 70 ? info.title : undefined}>{info.title}</span>
      <span class="q-source__by">
        {#if info.who}<span class="q-source__who">{info.who}</span>{/if}
        {#if what}<span class="q-source__what">{info.who ? ', ' : ''}{what}</span>{/if}
      </span>
    </span>
    <span class="q-source__chips">
      {#each info.questions.slice(0, 3) as q (q.id)}<Chip colour={q.colour}>Q{q.colour}</Chip>{/each}
      {#if rest.length}<span class="q-source__plus" title={strings.alsoIn(rest.map((q) => `Q${q.colour}`).join(', '))}>+{rest.length}</span>{/if}
    </span>
    <span class={['q-status', st?.tone && `q-status--${st.tone}`]}>
      {#if st}<Icon name={st.icon} />{st.text}{/if}
    </span>
    <span class="q-source__n" title={info.notes ? strings.sourceNotes(info.notes) : undefined}>{info.notes || ''}</span>
  </button>
  {#if read}<a class="q-source__read" href={read}>{strings.read}</a>{/if}
</li>

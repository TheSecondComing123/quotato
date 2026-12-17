<script lang="ts">
import type { Source } from '@quotato/core/model/types';
import { type Copy, setSourceFields } from '@quotato/core/model/ydoc';
import Findings from '#lib/Findings.svelte';
import type { fixItems } from '#lib/fixes.ts';
import StaleCopies from '#lib/StaleCopies.svelte';
import { nameWithTitle } from '#lib/sourceRow.ts';
import type { ProjectSession } from '#lib/storage/project.svelte.ts';
import { strings } from '#lib/strings.ts';
import Button from '#lib/ui/Button.svelte';
import Finding from '#lib/ui/Finding.svelte';
import Group from '#lib/ui/Group.svelte';
import Icon from '#lib/ui/Icon.svelte';
import { isOpen, setOpen } from '#lib/ui/prefs.svelte.ts';
import { issueOf, type Kind, kindOf, problemsIn } from './problems.ts';

// The citations that need a fix, one row each: which source, and the first thing wrong with it. A row opens to the
// same fix controls as ever (Fix, Ignore, the role, an annotation); a click also takes the sheet to its entry. A
// handful of problems are all open, since there is room; more, and only the one picked is.
type Item = ReturnType<typeof fixItems>[number];
let {
  session,
  items,
  checking,
  writer,
  recopy,
  active,
  few,
  grouped,
  onpick,
  onannotate,
}: {
  session: ProjectSession;
  items: Item[];
  checking: boolean;
  writer: boolean;
  recopy: (c: Copy) => void;
  active: string | undefined;
  few: boolean;
  grouped: boolean;
  onpick: (id: string) => void;
  onannotate: (s: Source) => void;
} = $props();

const KINDS: Kind[] = ['fix', 'note', 'role', 'annotation', 'stale', 'suggest'];
const kinds = $derived(
  KINDS.map((k) => ({ kind: k, items: items.filter((t) => kindOf(t) === k) })).filter((g) => g.items.length),
);
</script>

{#snippet row(t: Item)}
  {@const name = nameWithTitle(t.s)}
  {@const open = few || active === t.s.id}
  <section class="group" aria-label={name} data-problem={t.s.id}>
    <button type="button" class="problem" aria-expanded={few ? undefined : open} onclick={() => onpick(t.s.id)}>
      <span class="problem__text">
        <span class="problem__name">{name}</span>
        {#if !open}<span class="problem__issue">{issueOf(t)}</span>{/if}
      </span>
      {#if problemsIn(t) > 1}<span class="problem__n" title={strings.bibAndMore(problemsIn(t) - 1)}>+{problemsIn(t) - 1}</span>{/if}
      {#if !few}<Icon name="caret-right" />{/if}
    </button>
    {#if open}
      <div class="problem__body">
        {#if t.empty}<Finding title={strings.printsNothing} />{/if}
        <StaleCopies stale={t.stale} {recopy} />
        <Findings {session} findings={t.findings} {checking} />
        {#each t.notes as x (x.n.id)}
          <p class="quote">“{x.n.evidence?.quote}”</p>
          <Findings {session} findings={x.findings} {checking} />
        {/each}
        {#if t.suggestions.length}<h4 class="q-caption">{strings.suggestionsHeading}</h4>{/if}
        <Findings {session} findings={t.suggestions} {checking} />
        {#if t.role}
          {#snippet roles()}
            {#each ['primary', 'secondary'] as const as role (role)}
              <Button size="sm" onclick={() => session.write((doc) => setSourceFields(doc, t.s.id, { role }))}>{strings.roles[role]}</Button>
            {/each}
          {/snippet}
          <Finding title={strings.noRole} actions={writer ? roles : undefined} />
        {/if}
        {#if t.annotation}
          {#snippet annotate()}
            <Button size="sm" onclick={() => onannotate(t.s)}>{strings.addAnnotation}</Button>
          {/snippet}
          <Finding title={strings.noAnnotation} actions={writer ? annotate : undefined} />
        {/if}
      </div>
    {/if}
  </section>
{/snippet}

{#if grouped && kinds.length > 1}
  {#each kinds as g (g.kind)}
    <Group label={strings.fixKinds[g.kind]} count={g.items.length} open={isOpen('bibliography', `fix-${g.kind}`)} ontoggle={(o) => setOpen('bibliography', [`fix-${g.kind}`], o)}>
      {#each g.items as t (t.s.id)}{@render row(t)}{/each}
    </Group>
  {/each}
{:else}
  {#each items as t (t.s.id)}{@render row(t)}{/each}
{/if}

<style>
  .group { display: grid; border-bottom: 1px solid var(--separator); }
  .problem { all: unset; box-sizing: border-box; display: flex; align-items: center; gap: var(--space-2); min-height: var(--row-2); padding: var(--space-2) var(--space-2); margin: 0 calc(-1 * var(--space-2)); border-radius: var(--radius-sm); cursor: pointer; }
  .problem:hover { background: var(--row-hover); }
  .problem:focus-visible { outline: 2px solid var(--focus); outline-offset: -2px; }
  .problem :global(.q-icon) { flex: none; color: var(--ink-3); transition: transform var(--dur-hover) var(--ease-out); }
  .problem[aria-expanded="true"] :global(.q-icon) { transform: rotate(90deg); }
  @media (prefers-reduced-motion: reduce) { .problem :global(.q-icon) { transition: none; } }
  .problem__text { flex: 1; min-width: 0; display: grid; gap: 2px; }
  .problem__name { font: var(--text-label); color: var(--ink-1); overflow: hidden; display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; line-clamp: 2; overflow-wrap: anywhere; }
  .problem__issue { font: var(--text-caption); color: var(--ink-2); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .problem__n { flex: none; font: var(--text-locator); color: var(--ink-3); }
  .problem__body { display: grid; gap: var(--space-2); padding: 0 0 var(--space-3); }
  .quote { margin: var(--space-2) 0 0; font: var(--text-quote-compact); color: var(--ink-1); display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; line-clamp: 2; overflow: hidden; }
  .problem__body > h4 { margin: var(--space-2) 0 0; }
</style>

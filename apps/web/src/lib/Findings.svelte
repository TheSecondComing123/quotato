<script lang="ts">
import { applyFix, dismiss, type Finding as Found, snapshot } from '@quotato/core/checks/engine';
import { confirmedFix } from '@quotato/core/checks/sentence';
import type { ProjectSession } from './storage/project.svelte.ts';
import { strings } from './strings.ts';
import Button from './ui/Button.svelte';
import Finding from './ui/Finding.svelte';

// R10: a source's or a note's findings, inline. Icon and words, never colour alone (PRD accessibility).
// `checking`: these came from an older version and a newer check is on its way.
let { session, findings, checking }: { session: ProjectSession; findings: Found[]; checking: boolean } = $props();
const writer = $derived(session.mode === 'writer' && !checking);
// A title's capitals are the student's to confirm (VD7): each word the fix would lowercase starts unticked, and the
// ticked ones keep their capital.
let ticked = $state<Record<string, string[]>>({});
const keyOf = (f: Found) => `${f.code}:${f.targetId}`;
const toggle = (f: Found, word: string, on: boolean) => {
  const rest = (ticked[keyOf(f)] ?? []).filter((w) => w !== word);
  ticked[keyOf(f)] = on ? [...rest, word] : rest;
};
const fix = (f: Found) =>
  session.write((doc) => applyFix(doc, f.queue ? confirmedFix(f, ticked[keyOf(f)] ?? []) : (f.fix ?? [])));
const ignore = (f: Found) => session.write((doc) => dismiss(doc, snapshot(doc), f));
</script>

{#if findings.length}
  <ul class="findings">
    {#each findings as f (`${f.code}:${f.field}`)}
      <li data-finding={f.code}>
        <Finding title={strings.finding(f)}>
          {#snippet actions()}
            {#if f.fix}<Button size="sm" disabled={!writer} onclick={() => fix(f)}>{strings.findingFix(f)}</Button>{/if}
            <Button size="sm" variant="ghost" disabled={!writer} onclick={() => ignore(f)}>{strings.findingDismiss}</Button>
          {/snippet}
        </Finding>
        {#if f.queue?.length}
          <fieldset class="queue" disabled={!writer}>
            <legend class="q-caption">{strings.queueHeading}</legend>
            {#each f.queue as word (word)}
              <label class="q-check">
                <input
                  type="checkbox"
                  checked={ticked[keyOf(f)]?.includes(word) ?? false}
                  onchange={(e) => toggle(f, word, e.currentTarget.checked)}
                />{word}
              </label>
            {/each}
          </fieldset>
        {/if}
      </li>
    {/each}
  </ul>
{/if}

<style>
  .findings { list-style: none; margin: 0; padding: 0; display: grid; gap: var(--space-2); }
  .queue { display: flex; flex-wrap: wrap; gap: var(--space-2) var(--space-4); margin: var(--space-2) 0 0; padding: 0; border: 0; min-inline-size: 0; }
  .queue legend { padding: 0; margin-block-end: var(--space-2); }
</style>

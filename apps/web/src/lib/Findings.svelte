<script lang="ts">
import { applyFix, dismiss, type Finding as Found, snapshot } from '@quotato/core/checks/engine';
import type { ProjectSession } from './storage/project.svelte.ts';
import { strings } from './strings.ts';
import Button from './ui/Button.svelte';
import Finding from './ui/Finding.svelte';

// R10: a source's or a note's findings, inline. Icon and words, never colour alone (PRD accessibility).
// `checking`: these came from an older version and a newer check is on its way.
let { session, findings, checking }: { session: ProjectSession; findings: Found[]; checking: boolean } = $props();
const writer = $derived(session.mode === 'writer' && !checking);
const fix = (f: Found) => session.write((doc) => applyFix(doc, f.fix ?? []));
const ignore = (f: Found) => session.write((doc) => dismiss(doc, snapshot(doc), f));
</script>

{#if findings.length}
  <ul class="findings">
    {#each findings as f (`${f.code}:${f.field}`)}
      <li data-finding={f.code}>
        <Finding title={strings.finding(f)}>
          {#snippet actions()}
            {#if f.fix}<Button size="sm" disabled={!writer} onclick={() => fix(f)}>{strings.findingFix(f.code)}</Button>{/if}
            <Button size="sm" variant="ghost" disabled={!writer} onclick={() => ignore(f)}>{strings.findingDismiss}</Button>
          {/snippet}
        </Finding>
      </li>
    {/each}
  </ul>
{/if}

<style>
  .findings { list-style: none; margin: 0; padding: 0; display: grid; gap: var(--space-2); }
</style>

<script lang="ts">
import { applyFix, dismiss, type Finding, snapshot } from '@quotato/core/checks/engine';
import type { ProjectSession } from './storage/project.svelte.ts';
import { strings } from './strings.ts';

// R10: a source's or a note's findings, inline. Icon and words, never colour alone (PRD accessibility).
let { session, findings }: { session: ProjectSession; findings: Finding[] } = $props();
const writer = $derived(session.mode === 'writer');
</script>

{#if findings.length}
  <ul class="findings">
    {#each findings as f (`${f.code}:${f.field}`)}
      <li data-finding={f.code}>
        <span aria-hidden="true">⚠︎</span>
        {strings.finding(f)}
        {#if f.fix}
          <button disabled={!writer} onclick={() => session.write((doc) => applyFix(doc, f.fix ?? []))}>
            {strings.findingFix}
          </button>
        {/if}
        <button disabled={!writer} onclick={() => session.write((doc) => dismiss(doc, snapshot(doc), f))}>
          {strings.findingDismiss}
        </button>
      </li>
    {/each}
  </ul>
{/if}

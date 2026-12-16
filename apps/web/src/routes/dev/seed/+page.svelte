<script lang="ts">
import type { Seeded } from '#lib/dev/seed.ts';
import Button from '#lib/ui/Button.svelte';

// Dev only, with plain copy kept here and not in strings.ts so none of it reaches a build.
let busy = $state(false);
let done = $state<Seeded[]>([]);
let step = $state('');
let failed = $state('');

async function run() {
  busy = true;
  failed = '';
  done = [];
  try {
    if (import.meta.env.DEV) {
      const { seedAll } = await import('#lib/dev/seed.ts');
      done = await seedAll((t) => (step = t));
    }
  } catch (e) {
    failed = e instanceof Error ? e.message : String(e);
  }
  busy = false;
}
</script>

{#if import.meta.env.DEV}
<main>
  <h1>Seed projects</h1>
  <p>Builds a set of sample projects in this browser: a large history one, a science one, edge cases, sources with no questions, and an empty one. Run it again for a second set.</p>
  <Button variant="primary" onclick={run} disabled={busy}>{busy ? `Seeding ${step}` : 'Seed projects'}</Button>
  {#if failed}<p role="alert">That didn’t work: {failed}</p>{/if}
  {#if done.length}
    <ul>
      {#each done as p (p.id)}
        <li><a href="/p/?id={p.id}">{p.title}</a>: {p.sources} sources, {p.notes} notes, {p.questions} questions</li>
      {/each}
    </ul>
    <p><a href="/">Back to Start</a></p>
  {/if}
</main>
{/if}

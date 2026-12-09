<script lang="ts">
import { uuidv7 } from '@quotato/core/model/id';
import { createSource, listSources } from '@quotato/core/model/ydoc';
import { attachBlob } from '#lib/storage/files.ts';
import { ProjectSession } from '#lib/storage/project.svelte.ts';
import { quota, watchQuota } from '#lib/storage/quota.svelte.ts';
import { strings } from '#lib/strings.ts';
import { goto } from '$app/navigation';
import { page } from '$app/state';

// Throwaway PoC screen (PRD: UI is rebuilt in v1); it exists to exercise the model and storage.
watchQuota();
let session: ProjectSession | undefined = $state();
let title = $state('');

$effect(() => {
  const id = page.url.searchParams.get('p');
  if (!id) return;
  const s = new ProjectSession(id);
  session = s;
  s.open();
  // Test hook: e2e drives storage directly through this.
  Object.assign(window, { quotato: { session: s, attachBlob } });
  // Leaving with an uncommitted write would drop it: ask first.
  const guard = (e: BeforeUnloadEvent) => {
    if (s.saving > 0) e.preventDefault();
  };
  addEventListener('beforeunload', guard);
  return () => {
    removeEventListener('beforeunload', guard);
    s.close();
  };
});

const sources = $derived(session && session.version >= 0 ? listSources(session.doc) : []);

function add(e: SubmitEvent) {
  e.preventDefault();
  if (!title.trim()) return;
  session?.write((doc) =>
    createSource(doc, { csl: { type: 'book', title: title.trim() }, provenance: { title: 'typed' } }),
  );
  title = '';
}
</script>

<main>
  {#if quota.exceeded}<p role="alert">{strings.quotaExceeded}</p>{/if}

  {#if !session}
    <h1>{strings.appName}</h1>
    <button onclick={() => goto(`?p=${uuidv7()}`)}>{strings.newProject}</button>
  {:else if session.mode === 'loading'}
    <p>{strings.loading}</p>
  {:else}
    <h1>{session.title} {#if session.mode === 'reader'}<small>({strings.readOnly})</small>{/if}</h1>
    {#if session.mode === 'writer'}<p aria-live="polite">{session.saving > 0 ? strings.saving : strings.saved}</p>{/if}
    {#if session.mode === 'reader'}
      <p role="status">{strings.otherTab} <button onclick={() => session?.takeOver()}>{strings.useHere}</button></p>
    {/if}
    <form onsubmit={add}>
      <input aria-label={strings.sourceTitle} bind:value={title} disabled={session.mode !== 'writer'} />
      <button disabled={session.mode !== 'writer'}>{strings.addSource}</button>
    </form>
    {#if sources.length === 0}<p>{strings.noSources}</p>{/if}
    <ul>
      {#each sources as s (s.id)}<li>{s.csl.title}</li>{/each}
    </ul>
  {/if}
</main>

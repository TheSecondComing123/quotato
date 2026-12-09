<script lang="ts">
import { createSource } from '@quotato/core/model/ydoc';
import { listProjects, newProject } from '#lib/projects.ts';
import Sources from '#lib/Sources.svelte';
import { attachBlob } from '#lib/storage/files.ts';
import { ProjectSession } from '#lib/storage/project.svelte.ts';
import { quota, watchQuota } from '#lib/storage/quota.svelte.ts';
import { strings } from '#lib/strings.ts';
import { goto } from '$app/navigation';
import { page } from '$app/state';

// Throwaway PoC screen (PRD: UI is rebuilt in v1).
watchQuota();
let session: ProjectSession | undefined = $state();
let projects: { id: string; title: string }[] | undefined = $state();
let title = $state('');

$effect(() => {
  const id = page.url.searchParams.get('p');
  if (!id) {
    session = undefined;
    listProjects().then((p) => (projects = p));
    return;
  }
  const s = new ProjectSession(id);
  session = s;
  s.open();
  // Test hook: e2e drives storage directly through this.
  Object.assign(window, { quotato: { session: s, attachBlob, createSource } });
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

async function create(e: SubmitEvent) {
  e.preventDefault();
  goto(`?p=${await newProject(title.trim() || strings.untitledProject)}`);
}
</script>

<main>
  {#if quota.exceeded}<p role="alert">{strings.quotaExceeded}</p>{/if}

  {#if !session}
    <h1>{strings.appName}</h1>
    <form onsubmit={create}>
      <input aria-label={strings.projectTitle} placeholder={strings.projectTitle} bind:value={title} />
      <button>{strings.newProject}</button>
      <!-- R15: always shown, so a wiped browser has a way back; wired up in M5. -->
      <button type="button" disabled>{strings.openBackup}</button>
    </form>
    <h2>{strings.yourProjects}</h2>
    {#if projects?.length === 0}<p>{strings.noProjects}</p>{/if}
    <ul>
      {#each projects ?? [] as p (p.id)}<li><a href="?p={p.id}">{p.title}</a></li>{/each}
    </ul>
    <p><a href="/cite">{strings.quickCite}</a></p>
  {:else if session.mode === 'loading'}
    <p>{strings.loading}</p>
  {:else}
    <p><a href="/">{strings.yourProjects}</a></p>
    <h1>{session.title} {#if session.mode === 'reader'}<small>({strings.readOnly})</small>{/if}</h1>
    {#if session.mode === 'writer'}<p aria-live="polite">{session.saving > 0 ? strings.saving : strings.saved}</p>{/if}
    {#if session.mode === 'reader'}
      <p role="status">{strings.otherTab} <button onclick={() => session?.takeOver()}>{strings.useHere}</button></p>
    {/if}
    <Sources {session} full />
  {/if}
</main>

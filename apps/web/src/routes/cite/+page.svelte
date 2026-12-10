<script lang="ts">
import { uuidv7 } from '@quotato/core/model/id';
import { listSources, tombstone } from '@quotato/core/model/ydoc';
import { newProject, QUICK_CITE_KEY } from '#lib/projects.ts';
import SaveStatus from '#lib/SaveStatus.svelte';
import Sources from '#lib/Sources.svelte';
import { askBeforeLeaving } from '#lib/session.ts';
import { ProjectSession } from '#lib/storage/project.svelte.ts';
import { quota, watchQuota } from '#lib/storage/quota.svelte.ts';
import { strings } from '#lib/strings.ts';
import { goto } from '$app/navigation';

// Throwaway PoC screen (PRD: UI is rebuilt in v1).
watchQuota();

// D11: Quick cite writes to one auto-created project.
const projectId = localStorage.getItem(QUICK_CITE_KEY) ?? uuidv7();
localStorage.setItem(QUICK_CITE_KEY, projectId);
const session = new ProjectSession(projectId, strings.quickCite);
let title = $state('');

$effect(() => {
  session.open();
  Object.assign(window, { quotato: { session } });
  return () => session.close();
});
askBeforeLeaving(
  () => session,
  () => false,
);

// D11: move every source into a new project. The new project is written first, so a failure leaves a
// copy behind rather than losing one.
async function saveAsProject(e: SubmitEvent) {
  e.preventDefault();
  const sources = listSources(session.doc);
  const id = await newProject(title.trim() || strings.untitledProject, sources);
  session.write((doc) => {
    for (const s of sources) tombstone(doc, 'source', s.id);
  });
  await session.settled();
  goto(`/p/?id=${id}`);
}
</script>

<main class="cite">
  {#if quota.exceeded}<p role="alert">{strings.quotaExceeded}</p>{/if}
  <header class="brand">
    <a class="q-mark" href="/" aria-label={strings.appName}>Q</a>
    <h1 class="title">{strings.quickCite}</h1>
  </header>

  {#if session.mode === 'reader'}
    <p role="status">{strings.otherTab} <button onclick={() => session.takeOver()}>{strings.useHere}</button></p>
  {/if}
  <div class="q-card panel">
  <SaveStatus {session} />

  {#if session.mode !== 'loading'}
    <Sources {session} />
    <form onsubmit={saveAsProject}>
      <input aria-label={strings.projectTitle} placeholder={strings.projectTitle} bind:value={title} />
      <button disabled={session.mode !== 'writer' || session.version < 0 || listSources(session.doc).length === 0}>
        {strings.saveAsProject}
      </button>
    </form>
  {/if}
  </div>
</main>

<style>
  /* Start's column until V1 folds Quick cite into Start. */
  .cite { max-width: 720px; margin: 0 auto; padding: var(--space-12) var(--space-6); display: grid; gap: var(--space-4); }
  .brand { display: flex; align-items: center; gap: var(--space-2); }
  .brand .q-mark { text-decoration: none; }
  .title { margin: 0; font: var(--text-title); letter-spacing: var(--tracking-title); }
  .panel { display: grid; gap: var(--space-4); }
  form { display: flex; gap: var(--space-2); }
</style>

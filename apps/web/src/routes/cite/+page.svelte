<script lang="ts">
import { uuidv7 } from '@quotato/core/model/id';
import { listSources, tombstone } from '@quotato/core/model/ydoc';
import { newProject, QUICK_CITE_KEY } from '#lib/projects.ts';
import Sources from '#lib/Sources.svelte';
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

// D11: move every source into a new project. The new project is written first, so a failure leaves a
// copy behind rather than losing one.
async function saveAsProject(e: SubmitEvent) {
  e.preventDefault();
  const sources = listSources(session.doc);
  const id = await newProject(title.trim() || strings.untitledProject, sources);
  session.write((doc) => {
    for (const s of sources) tombstone(doc, 'source', s.id);
  });
  goto(`/?p=${id}`);
}
</script>

<main>
  {#if quota.exceeded}<p role="alert">{strings.quotaExceeded}</p>{/if}
  <h1>{strings.quickCite}</h1>

  {#if session.mode === 'reader'}
    <p role="status">{strings.otherTab} <button onclick={() => session.takeOver()}>{strings.useHere}</button></p>
  {/if}
  {#if session.mode === 'writer'}<p aria-live="polite">{session.saving > 0 ? strings.saving : strings.saved}</p>{/if}

  {#if session.mode !== 'loading'}
    <Sources {session} />
    <form onsubmit={saveAsProject}>
      <input aria-label={strings.projectTitle} placeholder={strings.projectTitle} bind:value={title} />
      <button disabled={session.mode !== 'writer' || session.version < 0 || listSources(session.doc).length === 0}>
        {strings.saveAsProject}
      </button>
    </form>
  {/if}
</main>

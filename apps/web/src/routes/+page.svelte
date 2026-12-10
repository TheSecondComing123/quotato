<script lang="ts">
import { createSource } from '@quotato/core/model/ydoc';
import BackupBadge from '#lib/BackupBadge.svelte';
import { openBackup, summaryOf } from '#lib/backup.ts';
import { listProjects, newProject } from '#lib/projects.ts';
import SaveStatus from '#lib/SaveStatus.svelte';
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
let opening = $state(false);
let picker: HTMLInputElement | undefined = $state();
let opened = $state<string[]>([]);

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
  Object.assign(window, { quotato: { session: s, attachBlob, createSource, summary: () => summaryOf(s) } });
  // Leaving with an uncommitted write would drop it: ask first.
  const guard = (e: BeforeUnloadEvent) => {
    if (s.saving > 0 || s.unsaved) e.preventDefault();
  };
  addEventListener('beforeunload', guard);
  return () => {
    removeEventListener('beforeunload', guard);
    s.close();
  };
});

// R15: the way back for a wiped browser.
async function open(e: Event & { currentTarget: HTMLInputElement }) {
  const file = e.currentTarget.files?.[0];
  e.currentTarget.value = '';
  if (!file) return;
  opening = true;
  opened = [];
  const r = await openBackup(file);
  opening = false;
  if (!r.ok) {
    opened = [strings.backupFailed(r.error.code, strings.backupErrors[r.error.code] ?? '')];
    return;
  }
  projects = await listProjects();
  const title = projects.find((p) => p.id === r.value.projectId)?.title ?? '';
  opened = [r.value.copy ? strings.openedAsCopy(title) : strings.restored(title)];
  if (r.value.missing) opened.push(strings.filesMissing(r.value.missing));
}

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
      <!-- R15: always shown, so a wiped browser has a way back. -->
      <button type="button" disabled={opening} onclick={() => picker?.click()}>
        {opening ? strings.opening : strings.openBackup}
      </button>
      <!-- No accept filter: Safari saves a second download of the same name as "x.quotato-2", which
           it would grey out. The importer checks every file. -->
      <input type="file" hidden bind:this={picker} onchange={open} />
    </form>
    {#each opened as line}<p role="status">{line}</p>{/each}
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
    <SaveStatus {session} />
    {#if session.mode === 'writer'}<BackupBadge {session} />{/if}
    {#if session.mode === 'reader'}
      <p role="status">{strings.otherTab} <button onclick={() => session?.takeOver()}>{strings.useHere}</button></p>
    {/if}
    <Sources {session} full />
  {/if}
</main>
